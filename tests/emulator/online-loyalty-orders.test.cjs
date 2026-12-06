'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createRequire}=require('node:module');
const admin=createRequire(require('node:path').resolve('functions/package.json'));
const {initializeApp,deleteApp}=admin('firebase-admin/app');
const {getFirestore}=admin('firebase-admin/firestore');
const {onlineOrderService}=require('../../functions/src/services/online-order-service');
const {onlineOrderExpiry,RESERVATION_MS}=require('../../functions/src/services/online-order-expiry');
const engine=require('../../functions/src/shared/engagement-domain')({}).campaigns;

if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Emulator required');
const app=initializeApp({projectId:'demo-veconi-loyalty-orders'},'loyalty-orders');
const db=getFirestore(app);
test.after(()=>deleteApp(app));

async function fixture({balance=100,stock=3,expiryDays=null,legacy=false,variable=false,spaceRestricted=false}={}){
  const id=randomUUID(),bid='qa-company-'+id,shopper='qa-shopper-'+id,owner='qa-owner-'+id;
  const spaceId='qa-space-'+id,storeId='qa-store',campaignId='qa-campaign',clientId='qa-client';
  const productId='qa-product',variantId=variable?'qa-variant':null;
  const itemId='catalog-'+productId+(variantId?'::'+variantId:'');
  const token=id.replaceAll('-','')+'qa',bindingId='qa-binding',root=db.doc('businesses/'+bid);
  const get=(collection,key)=>root.collection(collection).doc(key);
  const read=async(collection,key)=>(await get(collection,key).get()).data();
  const set=(collection,key,value)=>get(collection,key).set(value);
  const campaign={id:campaignId,businessId:bid,workspaceGeneration:0,type:'points',status:'active',published:true,
    startsAt:'2024-01-01',rule:{pointsAmount:1,pointsAward:1,pointsExpirationDays:expiryDays}};
  const offer={unitPoints:60,revision:'qa-revision-001'};
  const projected={id:'catalog-'+productId,productId,productName:'Produto de teste',productType:variable?'variable':'simple',active:true,
    ...(variable?{variants:[{variantId,displayName:'Variante de teste',onlineLoyaltyOffer:offer}]}:{onlineLoyaltyOffer:offer})};
  const catalog={schemaVersion:6,businessId:bid,spaceId,visitId:storeId,catalogToken:token,
    workspaceGeneration:0,catalogType:'space_store',active:true,acceptingOrders:true,publicSettings:{pickupEnabled:true},loyaltyCampaignId:campaignId,items:[projected]};
  const business={active:true,ownerId:owner,workspaceGeneration:0,subscription:{planId:'internal',status:'active'}};
  const identity={subject:shopper,bindingId,businessId:bid,clientId,workspaceGeneration:0,spaceIds:spaceRestricted?['qa-other-space']:[spaceId]};
  let now=Date.now(), revoked=false;
  const createdAt=new Date(now-60000).toISOString();
  const event={id:engine.eventId(campaignId,clientId,'sale','qa-sale','earned'),operationId:'qa-sale',
    businessId:bid,workspaceGeneration:0,campaignId,clientId,engineVersion:2,schemaVersion:2,sourceType:'sale',
    sourceId:'qa-sale',transition:'earned',status:'confirmed',delta:{progress:0,points:balance,rewards:0},createdAt,
    ...(expiryDays?{expiresAt:new Date(now+1000).toISOString()}:{})};
  const progress=engine.rebuildProgress({campanhas:[campaign],eventosCampanha:[event],progressosCampanha:[]},campaignId,clientId,bid);
  progress.workspaceGeneration=0;
  if(legacy)progress.ledgerBaseline={availablePoints:balance};
  const writes=[
    root.set(business),set('members',owner,{status:'active',role:'owner'}),
    db.doc('financialSpaces/'+spaceId).set({id:spaceId,businessId:bid,active:true,capabilities:{sales:true,inventory:true,products:true}}),
    db.doc('catalogStoreBindings/'+token).set({businessId:bid,spaceId,storeId,status:'completed',workspaceGeneration:0}),
    db.doc('publicCatalogs/'+token).set(catalog),
    set('onlineStores',storeId,{id:storeId,businessId:bid,spaceId,publicToken:token,workspaceGeneration:0,v2Enabled:true,published:true,checkoutEnabled:true}),
    root.collection('settings').doc('onlineLoyalty').collection('server').doc('config').set({businessId:bid,campaignId,workspaceGeneration:0}),
    set('campaigns',campaignId,campaign),
    set('clients',clientId,{id:clientId,businessId:bid,workspaceGeneration:0,active:true,nome:'Cliente de teste',customerSpaceIds:[spaceId],saldo:-19}),
    set('products',productId,{id:productId,businessId:bid,workspaceGeneration:0,itemKind:'product',
      productType:variable?'variable':'simple',estoqueAtual:stock,estoque:stock,totalStock:stock,preco:15}),
    set('campaignProgress',progress.id,progress),
  ];
  if(!legacy)writes.push(set('campaignEvents',event.id,event));
  if(variable)writes.push(set('productVariants',variantId,{id:variantId,parentProductId:productId,businessId:bid,workspaceGeneration:0,active:true,stock,price:16}));
  await Promise.all(writes);
  const consumerIdentity={
    async resolve(_tx,request){return !revoked&&request.auth?.uid===shopper?identity:null;},
    async revalidate(_tx,key){return !revoked&&key===bindingId?identity:null;},
  };
  const api=onlineOrderService(db,{clock:()=>now,consumerIdentity});
  const shopperCall=(action,data={},uid=shopper)=>api.loyalty.consumer({auth:{uid},data:{...data,catalogToken:token,action}});
  const merchantRequest=(order,action,uid=owner)=>({auth:{uid},data:{businessId:bid,workspaceGeneration:0,id:order.id,revision:order.revision,action}});
  const manage=(order,action,uid)=>api.loyalty.manage(merchantRequest(order,action,uid));
  const items=[{catalogItemId:itemId,quantity:1}];
  const preview=()=>shopperCall('preview',{items});
  const submit=async (p=null,input=items,operationId=randomUUID())=>{
    const quote=p??await preview();
    return shopperCall('submit',{items:input,quoteVersion:quote.quoteVersion,operationId});
  };
  const quantity=async()=>variable?(await read('productVariants',variantId)).stock:(await read('products',productId)).estoqueAtual;
  return {api,root,token,bid,spaceId,productId,variantId,clientId,progressId:progress.id,projected,catalog,event,
    get,read,set,shopperCall,manage,merchantRequest,items,preview,submit,quantity,clock:()=>now,
    advance:ms=>{now+=ms;},revoke:()=>{revoked=true;}};
}

test('published quote, variant reservation and durable approval affect stock and loyalty once',async()=>{
  const f=await fixture({variable:true});
  const {offers}=await f.shopperCall('offers');
  assert.equal(offers[0].quantityAvailable,3);
  assert.equal(offers[0].unitPoints,60);
  const p=await f.preview();
  const operationId='qa-retry-operation';
  const submitted=await f.submit(p,f.items,operationId);
  const {order}=submitted;
  assert.equal(order.orderStatus,'recebido');
  assert.equal(order.pointsTotal,60);
  assert.equal((await f.submit(p,f.items,operationId)).order.id,order.id);
  await assert.rejects(f.submit(p,[{...f.items[0],quantity:2}],operationId),{code:'already-exists'});
  assert.equal(await f.quantity(),3);
  assert.equal((await f.read('productVariants',f.variantId)).onlineReservedStock,1);
  assert.equal((await f.shopperCall('wallet')).wallet.availablePoints,100);
  await assert.rejects(f.api.claim(f.merchantRequest(order,'confirm')),{code:'failed-precondition'});
  const [a,b]=await Promise.all([f.manage(order,'confirm'),f.manage(order,'confirm')]);
  assert.equal(a.order.orderStatus,'entregue');
  assert.equal(b.order.orderStatus,'entregue');
  assert.equal(Number(a.replayed)+Number(b.replayed),1);
  assert.equal(await f.quantity(),2);
  assert.equal((await f.read('products',f.productId)).estoqueAtual,2);
  assert.equal((await f.read('productVariants',f.variantId)).onlineReservedStock,0);
  assert.equal((await f.read('campaignProgress',f.progressId)).availablePoints,40);
  assert.equal((await f.root.collection('stockMovements').get()).size,1);
  assert.equal((await f.root.collection('campaignRedemptions').get()).size,1);
  assert.equal((await f.root.collection('processedOperations').get()).size,1);
  assert.equal((await f.root.collection('sales').get()).size,0);
  assert.equal((await f.root.collection('payments').get()).size,0);
  assert.equal((await f.root.collection('balanceEvents').get()).size,0);
  assert.equal((await f.read('clients',f.clientId)).saldo,-19);
  assert.equal((await f.shopperCall('statement')).events.filter(e=>e.transition==='redeemed').length,1);
  assert.equal((await f.shopperCall('history')).orders[0].id,order.id);
  await assert.rejects(f.manage(order,'cancel'),{code:'failed-precondition'});
});

test('concurrent confirmations compete for the same confirmed points',async()=>{
  const f=await fixture();
  const a=(await f.submit()).order,b=(await f.submit()).order;
  const results=await Promise.allSettled([f.manage(a,'confirm'),f.manage(b,'confirm')]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  const rejection=results.find(result=>result.status==='rejected').reason;
  assert.equal(rejection.code,'failed-precondition',rejection.message);
  assert.equal(await f.quantity(),2);
  assert.equal((await f.read('campaignProgress',f.progressId)).availablePoints,40);
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,1);
});

test('last available unit is reserved once, cancellation is idempotent and expiry frees a hold',async()=>{
  const f=await fixture({stock:1});
  const preview=await f.preview();
  const results=await Promise.allSettled([f.submit(preview),f.submit(preview)]);
  const order=results.find(x=>x.status==='fulfilled').value.order;
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(await f.quantity(),1);
  const cancelled=await f.shopperCall('cancel',{id:order.id,revision:order.revision});
  assert.equal(cancelled.order.orderStatus,'cancelado');
  assert.equal((await f.shopperCall('cancel',{id:order.id,revision:order.revision})).replayed,true);
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,0);
  const second=(await f.submit()).order;
  f.advance(RESERVATION_MS+1);
  const expired=await onlineOrderExpiry(db,{clock:f.clock}).expire(f.bid,second.id);
  assert.equal(expired.expired,true);
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,0);
  assert.equal((await f.manage(second,'confirm')).order.orderStatus,'expirado');
  assert.equal((await f.root.collection('stockMovements').get()).size,0);
});

test('changed publication, expired points and revoked identity leave originals intact',async()=>{
  const f=await fixture({expiryDays:1});
  const {order}=await f.submit();
  const ref=db.doc('publicCatalogs/'+f.token);
  const changed={...f.projected,onlineLoyaltyOffer:{revision:'qa-revision-002',unitPoints:20}};
  await ref.update({items:[changed]});
  await assert.rejects(f.manage(order,'confirm'),{code:'aborted'});
  await ref.update({items:[f.projected]});
  await f.root.update({subscription:{planId:'professional',status:'active',legacyPlan:true,
    legacyTransition:{features:{onlineOrders:true,advancedCampaigns:false}}}});
  await assert.rejects(f.manage(order,'confirm'),{code:'failed-precondition'});
  await f.root.update({subscription:{planId:'internal',status:'active'}});
  f.advance(1100);
  await assert.rejects(f.manage(order,'confirm'),{code:'failed-precondition'});
  await f.get('campaigns','qa-campaign').update({status:'ended'});
  await assert.rejects(f.manage(order,'confirm'),{code:'failed-precondition'});
  await f.get('campaigns','qa-campaign').update({status:'active'});
  f.revoke();
  await assert.rejects(f.manage(order,'confirm'),{code:'permission-denied'});
  assert.equal((await f.read('campaignProgress',f.progressId)).availablePoints,100);
  assert.equal(await f.quantity(),3);
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,1);
  assert.equal((await f.manage(order,'cancel')).order.orderStatus,'cancelado');
});

test('legacy balance, foreign consumer and foreign merchant cannot authorize redemption',async()=>{
  const legacy=await fixture({legacy:true});
  await assert.rejects(legacy.preview(),{code:'failed-precondition'});
  const {wallet}=await legacy.shopperCall('wallet');
  assert.equal(wallet.status,'review_required');
  assert.equal(wallet.availablePoints,null);
  const scoped=await fixture({spaceRestricted:true});
  await assert.rejects(scoped.shopperCall('wallet'),{code:'permission-denied'});
  const f=await fixture(),another=await fixture();
  const {order}=await f.submit();
  await assert.rejects(another.shopperCall('status',{id:order.id}),{code:'not-found'});
  await assert.rejects(f.manage(order,'confirm','qa-foreign-merchant'),{code:'permission-denied'});
  await assert.rejects(f.shopperCall('wallet',{},'qa-foreign-customer'),{code:'permission-denied'});
  await assert.rejects(f.shopperCall('preview',{items:f.items,expectedTotal:1}),{code:'invalid-argument'});
  const unbound=onlineOrderService(db);
  await assert.rejects(unbound.loyalty.consumer({data:{action:'wallet',catalogToken:f.token}}),{code:'failed-precondition'});
});
