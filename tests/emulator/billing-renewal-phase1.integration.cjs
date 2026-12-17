'use strict';
// Real candidate handlers and real firestore.rules against the Firestore Emulator.
// Mercado Pago is a local fake: any other external address fails the test, so no
// real charge can exist. Every company, person and value here is fictitious.
// Run: npm run test:billing-emulator
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const project='demo-v224-blockers',SECRET='qa-hmac-only';
Object.assign(process.env,{GCLOUD_PROJECT:project,GOOGLE_CLOUD_PROJECT:project,FIREBASE_CONFIG:JSON.stringify({projectId:project,storageBucket:project+'.appspot.com'}),FIRESTORE_EMULATOR_HOST:'127.0.0.1:8188',MERCADO_PAGO_ENV:'test',MERCADO_PAGO_ACCESS_TOKEN:'qa-not-a-real-token',MERCADO_PAGO_ACCESS_TOKEN_TEST:'qa-not-a-real-token',MERCADO_PAGO_WEBHOOK_SECRET:SECRET,MERCADO_PAGO_PUBLIC_KEY:'TEST-'+'a'.repeat(24),ADI_FESTA_APP_URL:'http://127.0.0.1/qa',MERCADO_PAGO_WEBHOOK_URL:'https://example.invalid/qa-webhook',BILLING_NEW_AUTOMATIC_CHECKOUTS_ENABLED:'true'});
const runtime=path.resolve(process.env.BILLING_TEST_RUNTIME||'functions'),fromRuntime=p=>require(path.join(runtime,p));
const req=require('node:module').createRequire(path.join(runtime,'package.json')),{getFirestore,Timestamp}=req('firebase-admin/firestore');
const sdk=require('firebase/firestore'),{initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {computeAccess}=fromRuntime('src/services/subscription-service');
const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR,iso=offset=>new Date(Date.now()+offset).toISOString(),PRICE=119.9;
const orders=new Map(),contracts=new Map(),calls=[],originalFetch=global.fetch;
let db,env,functions,loseCreationReply=false,networkDown=false;
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
global.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url||String(input)),method=options.method||'GET',id=url.pathname.split('/').pop();
  if(url.host!=='api.mercadopago.com'){assert.ok(['127.0.0.1','localhost'].includes(url.hostname),'no real external address is allowed: '+url.host);return originalFetch(input,options);}
  calls.push({method,path:url.pathname});
  if(networkDown)throw Error('QA network down');
  if(url.pathname==='/v1/orders'&&method==='POST'){
    const body=JSON.parse(options.body),payment=body.transactions.payments[0],orderId='ORD01QA'+crypto.randomBytes(11).toString('hex').toUpperCase(),at=new Date().toISOString();
    const order={...body,id:orderId,currency:'BRL',created_date:at,last_updated_date:at,status:'action_required',status_detail:'waiting_transfer',transactions:{payments:[{...payment,id:'PAY'+orderId,status:'action_required',payment_method:{...payment.payment_method,qr_code:'qa-only-qr',qr_code_base64:'cWE=',ticket_url:'https://example.invalid/qa'}}]}};
    orders.set(orderId,order);if(loseCreationReply){loseCreationReply=false;throw Error('QA reply lost after the order was stored');}
    return json(order,201);
  }
  if(url.pathname==='/v1/orders'){const rows=[...orders.values()].filter(o=>o.external_reference===url.searchParams.get('external_reference'));return json({data:rows,paging:{total:String(rows.length)}});}
  if(url.pathname.startsWith('/v1/orders/'))return orders.has(id)?json(orders.get(id)):json({message:'not found'},404);
  if(url.pathname==='/preapproval'&&method==='POST'){const contractId='qacontract'+crypto.randomBytes(8).toString('hex'),value={...JSON.parse(options.body),id:contractId,init_point:'https://example.invalid/qa/'+contractId};contracts.set(contractId,value);return json(value,201);}
  if(url.pathname.startsWith('/preapproval/'))return contracts.has(id)?json(contracts.get(id)):json({message:'not found'},404);
  if(url.pathname==='/authorized_payments/search')return json({results:[],paging:{offset:0,limit:10,total:0}});
  throw Error('Unmapped fake route '+method+' '+url.pathname);
};
test.before(async()=>{functions=fromRuntime('src/index.js');db=getFirestore();env=await initializeTestEnvironment({projectId:project,firestore:{host:'127.0.0.1',port:8188,rules:fs.readFileSync('firestore.rules','utf8')}});});
test.after(async()=>{global.fetch=originalFetch;await env?.cleanup();const {getApps,deleteApp}=req('firebase-admin/app');await Promise.all(getApps().map(deleteApp));});

async function company(subscription={}){
  const bid='biz_qa_'+crypto.randomBytes(8).toString('hex'),uid='qa-owner-'+crypto.randomBytes(8).toString('hex'),root=db.doc('businesses/'+bid),history=db.doc('billingPaymentEvents/pix_QA_OLD_'+bid);
  const due=subscription.currentPeriodEnd||iso(-20*HOUR),paidAt=iso(-31*DAY);
  const data={planId:'premium',billingCycle:'monthly',catalogVersion:2,legacyPlan:false,legacyTransition:null,hasPaidSubscription:true,paymentMethodType:'pix_monthly',billingStrategy:'guest_pix_manual',status:'active',subscriptionStatus:'active',currentPeriodStart:paidAt,currentPeriodEnd:due,nextBillingDate:due,expiresAt:due,lastPaymentDate:paidAt,lastPaymentStatus:'approved',latestPayment:{paymentMethod:'pix',orderId:'QA_OLD',amount:PRICE,paidAt},...subscription};
  for(const key of Object.keys(data))if(data[key]===undefined)delete data[key];
  await root.set({id:bid,name:'Loja Fictícia QA',ownerId:uid,active:true,workspaceGeneration:0,limits:{users:99},subscription:data});
  await db.doc('users/'+uid).set({uid,email:uid+'@example.invalid',businessId:bid,role:'owner',active:true});
  await root.collection('members').doc(uid).set({uid,role:'owner',status:'active',spaceAccess:'all',permissions:{}});
  await history.set({businessId:bid,amount:PRICE,status:'approved',approvedAt:paidAt});
  return{bid,uid,root,history,historyBefore:(await history.get()).data(),before:data};
}
// The audited situation: due date passed, access extended by an administrative grant.
const tolerance=()=>company({currentPeriodEnd:iso(-20*HOUR),expiresAt:iso(52*HOUR),administrativeAccess:{id:'qa_tolerance',financialConfirmation:false,paymentCreated:false,endsAt:iso(52*HOUR)}});
const expired=()=>company({currentPeriodEnd:iso(-3*DAY),status:'expired'});
const invoke=(name,c,data={})=>functions[name].run({auth:{uid:c.uid,token:{uid:c.uid,email:c.uid+'@example.invalid',email_verified:true}},data:{companyId:c.bid,...data}});
async function checkout(c,paymentMethodType='pix_monthly',extra={}){
  const operationId=crypto.randomUUID(),card=paymentMethodType==='card_monthly'?{billingPayerEmail:'pagador@example.invalid',deviceSessionId:'armor.'+'a'.repeat(225),cardPayment:{token:'qa_card_token_not_real_12345',payment_method_id:'visa',installments:1}}:paymentMethodType==='card'?{billingPayerEmail:'pagador@example.invalid',deviceSessionId:'armor.'+'a'.repeat(225)}:{};
  const result=await invoke('createSubscription',c,{catalogVersion:2,planId:'premium',billingCycle:'monthly',operationId,paymentMethodType,...card,...extra});
  return{operationId,result,orderId:result.pix?.orderId||result.card?.orderId||null};
}
function settle(orderId,status,detail=status){const order=orders.get(orderId);order.status=status;order.status_detail=detail;order.transactions.payments[0].status=status;order.last_updated_date=new Date().toISOString();return order;}
const approve=orderId=>settle(orderId,'processed','accredited');
async function notify(orderId,{requestId=crypto.randomUUID(),signedId=orderId.toLowerCase(),expected=200,type='order',action='order.processed'}={}){
  const ts=String(Math.floor(Date.now()/1000)),v1=crypto.createHmac('sha256',SECRET).update(`id:${signedId};request-id:${requestId};ts:${ts};`).digest('hex'),headers={'x-request-id':requestId,'x-signature':`ts=${ts},v1=${v1}`};
  let status,body;const response={on(){},status(code){status=code;return this},send(value){body=value;return this}};
  await functions.receiveWebhook({method:'POST',query:{type,'data.id':orderId},body:{type,action,data:{id:orderId}},headers,get:key=>headers[key]},response);
  assert.equal(status,expected,String(body));return body;
}
// Pretends the order was created some minutes ago, so the scheduler considers it.
const age=(orderId,ms=10*MINUTE)=>db.doc('billingOrderIndex/'+orderId).update({createdAt:iso(-ms)});
const reconcile=()=>functions.reconcilePendingPayments.run({});
const sub=async c=>(await c.root.get()).data().subscription;
const receipts=async c=>(await db.collection('billingPaymentEvents').where('businessId','==',c.bid).get()).docs.filter(d=>d.id!==c.history.id);
const posts=()=>calls.filter(x=>x.method==='POST').length;
async function canWrite(c){
  const backend=computeAccess(await sub(c)).canMutate;let rules=true;
  try{await sdk.setDoc(sdk.doc(env.authenticatedContext(c.uid).firestore(),'businesses',c.bid,'messageTemplates','qa'),{id:'qa',businessId:c.bid,name:'Modelo',updatedAt:new Date().toISOString()});}catch(error){assert.equal(error.code,'permission-denied');rules=false;}
  assert.equal(backend,rules,'server and Rules must agree');return rules;
}
async function oldHistoryIntact(c){assert.deepEqual((await c.history.get()).data(),c.historyBefore,'the previous payment record never changes');}
const days=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/DAY);

for(const method of ['pix_monthly','card_monthly'])test(`renewal during the tolerance (${method}): a pending payment keeps access and the original due date`,async()=>{
  const c=await tolerance();assert.equal(await canWrite(c),true);
  const x=await checkout(c,method),pending=await sub(c);
  assert.equal(await canWrite(c),true);assert.equal(pending.status,'active');
  for(const key of ['currentPeriodEnd','nextBillingDate','expiresAt','lastPaymentDate','latestPayment','planId','administrativeAccess'])assert.deepEqual(pending[key],c.before[key],key);
  assert.equal(pending.pendingCheckoutAttemptId,x.operationId);assert.equal((await receipts(c)).length,0);
  approve(x.orderId);await notify(x.orderId);
  const paid=await sub(c),[receipt]=await receipts(c);
  assert.equal(await canWrite(c),true);assert.equal(paid.pendingCheckoutAttemptId,null);assert.equal(paid.administrativeAccess.status,'superseded_by_paid_migration');
  assert.ok(days(paid.expiresAt,new Date().toISOString())>=28,'the period starts at the payment, not at the tolerance');
  assert.equal(receipt.data().amount,PRICE);assert.equal(receipt.data().previousPeriodEnd,c.before.currentPeriodEnd);await oldHistoryIntact(c);
});
for(const [status,detail] of [['canceled','canceled'],['expired','expired'],['failed','rejected']]){
  test(`tolerance: a Pix that ends as ${status} does not end the access and allows another attempt`,async()=>{
    const c=await tolerance(),x=await checkout(c);settle(x.orderId,status,detail);await notify(x.orderId,{action:'order.'+status});
    const after=await sub(c);assert.equal(await canWrite(c),true);assert.equal(after.status,'active');assert.equal(after.pendingCheckoutAttemptId,undefined);
    for(const key of ['currentPeriodEnd','nextBillingDate','expiresAt','lastPaymentDate'])assert.equal(after[key],c.before[key],key);
    assert.equal((await receipts(c)).length,0);
    const y=await checkout(c);assert.notEqual(y.orderId,x.orderId);assert.equal(await canWrite(c),true);await oldHistoryIntact(c);
  });
  test(`expired company: a Pix that ends as ${status} gives no access and returns to its own status`,async()=>{
    const c=await expired();assert.equal(await canWrite(c),false);
    const x=await checkout(c);assert.equal(await canWrite(c),false,'starting a payment gives no access');
    settle(x.orderId,status,detail);await notify(x.orderId,{action:'order.'+status});
    const after=await sub(c);assert.equal(await canWrite(c),false);assert.equal(after.status,'expired');assert.equal(after.statusBeforeAttempt,undefined);
  });
}
test('expired company: access returns only after the confirmed payment',async()=>{
  const c=await expired(),x=await checkout(c);assert.equal((await sub(c)).status,'payment_pending');
  await notify(x.orderId,{action:'order.action_required'});assert.equal(await canWrite(c),false,'a pending notification is not a payment');
  approve(x.orderId);await notify(x.orderId);const paid=await sub(c);
  assert.equal(await canWrite(c),true);assert.equal(paid.status,'active');assert.equal(paid.statusBeforeAttempt,undefined);assert.equal((await receipts(c)).length,1);await oldHistoryIntact(c);
});
test('new company: access only after the confirmed payment; a valid trial stays a trial',async()=>{
  const blank=Object.fromEntries(['hasPaidSubscription','paymentMethodType','billingStrategy','currentPeriodStart','currentPeriodEnd','nextBillingDate','expiresAt','lastPaymentDate','lastPaymentStatus','latestPayment'].map(key=>[key,undefined]));
  const c=await company({...blank,status:'inactive',subscriptionStatus:'inactive',planId:'essential'}),x=await checkout(c);assert.equal(await canWrite(c),false);approve(x.orderId);await notify(x.orderId);assert.equal(await canWrite(c),true);
  const t=await company({...blank,status:'trialing',subscriptionStatus:'trialing',planId:'trial',trialEndsAt:Timestamp.fromMillis(Date.now()+3*DAY)});await checkout(t);const trial=await sub(t);
  assert.equal(await canWrite(t),true);assert.equal(trial.status,'trialing');assert.equal(trial.planId,'trial');
});
test('early renewal: opens 7 days before the due date and adds the month after the current period',async()=>{
  const c=await company({currentPeriodEnd:iso(3*DAY)}),x=await checkout(c);assert.equal(await canWrite(c),true);assert.equal((await sub(c)).currentPeriodEnd,c.before.currentPeriodEnd);
  approve(x.orderId);await notify(x.orderId);const paid=await sub(c),[receipt]=await receipts(c);
  assert.equal(paid.currentPeriodStart,c.before.currentPeriodEnd,'no paid day is lost');assert.ok(days(paid.currentPeriodEnd,c.before.currentPeriodEnd)>=28);
  assert.ok(Math.abs(Date.parse(paid.lastPaymentDate)-Date.now())<MINUTE,'the payment date is the real one, never a future date');
  assert.ok(Math.abs(Date.parse(receipt.data().approvedAt)-Date.now())<MINUTE);assert.equal(receipt.data().periodStart,c.before.currentPeriodEnd);await oldHistoryIntact(c);
  const before=posts();await assert.rejects(checkout(c),error=>error.details?.billingCode==='paid_period_active');assert.equal(posts(),before,'a second early renewal creates no charge');
});
test('early renewal stays closed too soon and for another plan',async()=>{
  const before=posts(),far=await company({currentPeriodEnd:iso(20*DAY)}),near=await company({currentPeriodEnd:iso(3*DAY)});
  await assert.rejects(checkout(far),error=>error.details?.billingCode==='paid_period_active');
  await assert.rejects(checkout(near,'pix_monthly',{planId:'essential'}),error=>error.details?.billingCode==='paid_period_active');
  assert.equal(posts(),before);assert.equal(await canWrite(far),true);assert.equal(await canWrite(near),true);
});
test('lost webhook: the scheduler confirms the approved Pix once; repeated runs and a late webhook add nothing',async()=>{
  const c=await expired(),x=await checkout(c);approve(x.orderId);
  await reconcile();assert.equal((await sub(c)).status,'payment_pending','the first minutes belong to the webhook');
  await age(x.orderId);await reconcile();
  const paid=await sub(c);assert.equal(paid.status,'active');assert.equal(await canWrite(c),true);
  const [receipt]=await receipts(c);assert.equal(receipt.data().source,'scheduled_reconciliation');assert.equal(receipt.data().planId,'premium');
  await age(x.orderId);await reconcile();await notify(x.orderId);await notify(x.orderId);
  await invoke('getPixCheckoutStatus',c,{operationId:x.operationId,reconcileProvider:true});
  assert.equal((await sub(c)).currentPeriodEnd,paid.currentPeriodEnd);assert.equal((await receipts(c)).length,1);await oldHistoryIntact(c);
});
test('lost webhook: an expired or canceled Pix is closed by the scheduler without touching the access',async()=>{
  const c=await tolerance(),x=await checkout(c);settle(x.orderId,'expired');await age(x.orderId,25*HOUR);await reconcile();
  assert.equal((await db.doc('billingOrderIndex/'+x.orderId).get()).data().status,'expired');assert.equal(await canWrite(c),true);assert.equal((await receipts(c)).length,0);
});
test('an order left pending for months is never settled alone, even if the provider says it was paid',async()=>{
  const c=await expired(),x=await checkout(c);approve(x.orderId);await age(x.orderId,100*DAY);const reads=calls.length,index=(await db.doc('billingOrderIndex/'+x.orderId).get()).data();
  await reconcile();assert.equal(calls.slice(reads).some(call=>call.path.endsWith(x.orderId)),false);
  assert.deepEqual((await db.doc('billingOrderIndex/'+x.orderId).get()).data(),index);assert.equal(await canWrite(c),false);assert.equal((await receipts(c)).length,0);
});
test('duplicate and simultaneous notifications create one payment and one period',async()=>{
  const c=await expired(),x=await checkout(c);approve(x.orderId);await age(x.orderId);const requestId=crypto.randomUUID();
  await Promise.allSettled([notify(x.orderId,{requestId}),notify(x.orderId,{requestId}),notify(x.orderId),notify(x.orderId),reconcile()]);
  const first=(await sub(c)).currentPeriodEnd;
  assert.equal(await notify(x.orderId,{requestId}),'already-processing-or-processed');await notify(x.orderId);await reconcile();
  const paid=await sub(c);assert.equal(paid.status,'active');assert.equal(paid.currentPeriodEnd,first);assert.ok(days(first,new Date().toISOString())<=31);assert.equal((await receipts(c)).length,1);
});
test('only the lowercase signature of Mercado Pago is accepted',async()=>{
  const c=await expired(),x=await checkout(c);approve(x.orderId);const before=calls.length;
  await notify(x.orderId,{signedId:x.orderId,expected:401});await notify(x.orderId,{signedId:'ord01qaoutropedido',expected:401});
  assert.equal(calls.length,before,'a refused notification reads nothing');assert.equal((await sub(c)).status,'payment_pending');
  await notify(x.orderId);assert.equal((await sub(c)).status,'active');
});
test('the scheduler refuses a different amount, reference, plan or company and leaves the access alone',async()=>{
  const cases=[['provider-price-mismatch',order=>{order.transactions.payments[0].amount='1.00'}],['provider-reference-mismatch',order=>{order.external_reference='billing_'+'0'.repeat(56)}],
    ['billing-attempt-plan-mismatch',null,{planId:'essential'}],['billing-attempt-mismatch',null,{businessId:'biz_qa_outra_empresa'}]];
  for(const [code,change,attemptPatch] of cases){
    const c=await expired(),x=await checkout(c),order=approve(x.orderId);change?.(order);if(attemptPatch)await c.root.collection('billingCheckoutAttempts').doc(x.operationId).update(attemptPatch);
    await age(x.orderId);await reconcile();const index=(await db.doc('billingOrderIndex/'+x.orderId).get()).data();
    assert.equal(index.lastReconciliationError,code);assert.equal(await canWrite(c),false,code);assert.equal((await receipts(c)).length,0,code);
  }
});
test('network failure: a lost creation reply creates one charge, and the scheduler tries again later',async()=>{
  const c=await tolerance();loseCreationReply=true;const before=posts();
  await assert.rejects(checkout(c));assert.equal(posts(),before+1);assert.equal(await canWrite(c),true);
  const resumed=await invoke('createSubscription',c,{catalogVersion:2,action:'resume_checkout'}),orderId=resumed.pix.orderId;
  assert.equal(posts(),before+1,'resuming creates no second charge');assert.equal(await canWrite(c),true);
  approve(orderId);await age(orderId);networkDown=true;try{await reconcile();}finally{networkDown=false;}
  assert.equal((await db.doc('billingOrderIndex/'+orderId).get()).data().lastReconciliationError,'mercado-pago-network-error');assert.equal(await canWrite(c),true);assert.equal((await receipts(c)).length,0);
  await reconcile();assert.equal((await receipts(c)).length,1);assert.equal((await db.doc('billingOrderIndex/'+orderId).get()).data().lastReconciliationError,null);
});
test('the daily job still ends the tolerance on its date, with or without a pending payment',async()=>{
  const c=await tolerance(),running=await tolerance();await checkout(c);await checkout(running);await c.root.update({'subscription.expiresAt':iso(-MINUTE)});
  await functions.expireSubscriptionsDaily.run({});
  assert.equal((await sub(c)).status,'expired');assert.equal(await canWrite(c),false);assert.equal(await canWrite(running),true);
});
test('automatic card attempt: pending or canceled changes neither plan, limits nor paid period',async()=>{
  const c=await company({planId:'essential',currentPeriodEnd:iso(-20*HOUR),expiresAt:iso(52*HOUR)});await checkout(c,'card');
  const id=(await sub(c)).mercadoPago.subscriptionId,check=async()=>{const s=await sub(c);for(const key of ['planId','status','currentPeriodEnd','nextBillingDate','expiresAt','paymentMethodType'])assert.equal(s[key],c.before[key],key);assert.deepEqual((await c.root.get()).data().limits,{users:99});assert.equal(await canWrite(c),true);return s;};
  await check();await notify(id,{type:'subscription_preapproval',action:'updated'});assert.equal((await check()).pendingPaymentMethodType,'card','the attempt stays visible');
  contracts.get(id).status='cancelled';await notify(id,{type:'subscription_preapproval',action:'updated'});await notify(id,{type:'subscription_preapproval',action:'updated'});
  const closed=await check();assert.notEqual(closed.cancelAtPeriodEnd,true);assert.equal(closed.pendingPaymentMethodType,null);
});
