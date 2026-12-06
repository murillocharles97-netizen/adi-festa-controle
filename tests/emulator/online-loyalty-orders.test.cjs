'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createRequire}=require('node:module');
const admin=createRequire(require('node:path').resolve('functions/package.json'));
const {initializeApp,deleteApp}=admin('firebase-admin/app');
const {getFirestore}=admin('firebase-admin/firestore');
const {onlineLoyaltyConfig}=require('../../functions/src/services/online-loyalty-config');
const {onlineStoreService}=require('../../functions/src/services/online-store-service');
const {onlineOrderService}=require('../../functions/src/services/online-order-service');
const {onlineOrderExpiry,RESERVATION_MS}=require('../../functions/src/services/online-order-expiry');
const engine=require('../../functions/src/shared/engagement-domain')({}).campaigns;

if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Emulator required');
const app=initializeApp({projectId:'demo-veconi-loyalty-orders'},'loyalty-orders');
const db=getFirestore(app);
test.after(()=>deleteApp(app));

async function fixture({balance=100,stock=3,expiryDays=null,expiryDelay=1000,legacy=false,variable=false,spaceRestricted=false,publishThroughApp=false,refundsEnabled=false}={}){
  const id=randomUUID(),bid='qa-company-'+id,shopper='qa-shopper-'+id,owner='qa-owner-'+id;
  const spaceId='qa-space-'+id,storeId='qa-store',campaignId='qa-campaign',clientId='qa-client';
  const productId='qa-product',variantId=variable?'qa-variant':null;
  let itemId='catalog-'+productId+(variantId?'::'+variantId:'');
  let token=id.replaceAll('-','')+'qa';
  const bindingId='qa-binding',root=db.doc('businesses/'+bid);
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
    ...(expiryDays?{expiresAt:new Date(now+expiryDelay).toISOString()}:{})};
  const progress=engine.rebuildProgress({campanhas:[campaign],eventosCampanha:[event],progressosCampanha:[]},campaignId,clientId,bid);
  progress.workspaceGeneration=0;
  if(legacy)progress.ledgerBaseline={availablePoints:balance};
  const writes=[
    root.set(business),db.doc('users/'+owner).set({businessId:bid,active:true,role:'owner'}),
    // Empresa liberada no painel master para os resgates online (piloto).
    db.doc('platformVersionPolicy/current/storePilotGrants/'+bid).set({businessId:bid,workspaceGeneration:0,revision:1,features:{storefront:true,bannerEditor:false,consumerAccess:true,onlineLoyalty:true}}),set('members',owner,{status:'active',role:'owner'}),
    db.doc('financialSpaces/'+spaceId).set({id:spaceId,businessId:bid,linkedBusinessId:bid,active:true,capabilities:{sales:true,inventory:true,products:true}}),
    ...(!publishThroughApp? [db.doc('catalogStoreBindings/'+token).set({businessId:bid,spaceId,storeId,status:'completed',workspaceGeneration:0}),
    db.doc('publicCatalogs/'+token).set(catalog),
    set('onlineStores',storeId,{id:storeId,businessId:bid,spaceId,publicToken:token,workspaceGeneration:0,v2Enabled:true,published:true,checkoutEnabled:true}),
    root.collection('settings').doc('onlineLoyalty').collection('server').doc('config').set({businessId:bid,campaignId,workspaceGeneration:0})]:[]),
    set('campaigns',campaignId,campaign),
    set('clients',clientId,{id:clientId,businessId:bid,workspaceGeneration:0,active:true,nome:'Cliente de teste',customerSpaceIds:[spaceId],saldo:-19}),
    set('products',productId,{id:productId,businessId:bid,workspaceGeneration:0,itemKind:'product',
      productType:variable?'variable':'simple',ativo:true,nome:'Produto de teste',estoqueAtual:stock,estoque:stock,totalStock:stock,preco:15}),
    set('campaignProgress',progress.id,progress),
  ];
  if(!legacy)writes.push(set('campaignEvents',event.id,event));
  if(variable)writes.push(set('productVariants',variantId,{id:variantId,parentProductId:productId,businessId:bid,workspaceGeneration:0,active:true,stock,price:16}));
  await Promise.all(writes);
  if(publishThroughApp){
    const req=data=>({auth:{uid:owner},data:{businessId:bid,workspaceGeneration:0,...data}});
    const config=onlineLoyaltyConfig(db),store=onlineStoreService(db);
    await config.manage(req({action:'setCampaign',campaignId}));
    await config.manage(req({action:'setOffer',productId,variantId,unitPoints:60}));
    const params={spaceId,slug:'qa-'+id.slice(0,12),confirmed:true,productIds:[productId],
      settings:{publicName:'Loja fictícia',checkoutEnabled:true,pickupEnabled:true}};
    const activated=await store.save(req({...params,action:'activate'}));
    token=activated.store.publicToken;
    assert.equal((await db.doc('publicCatalogs/'+token).get()).exists,false);
    await store.save(req({...params,action:'publish',published:true,revision:activated.store.revision}));
    const live=(await db.doc('publicCatalogs/'+token).get()).data();
    itemId=live.items[0].id+(variantId?'::'+variantId:'');
  }
  const consumerIdentity={
    async resolve(_tx,request){return !revoked&&request.auth?.uid===shopper?identity:null;},
    async revalidate(_tx,key){return !revoked&&key===bindingId?identity:null;},
  };
  const api=onlineOrderService(db,{clock:()=>now,consumerIdentity,refundsEnabled});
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
  const f=await fixture({variable:true,publishThroughApp:true});
  assert.equal((await f.shopperCall('context')).spaceId,f.spaceId);
  assert.equal((await f.shopperCall('wallet')).wallet.availablePoints,100);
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
  assert.equal((await f.read('catalogOrders',order.id)).orderStatus,'entregue');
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
  const {order:released}=await f.shopperCall('status',{id:second.id});
  assert.equal(released.orderStatus,'recebido');
  assert.equal(released.stockHoldState,'released');
  await assert.rejects(f.manage(second,'confirm'),{code:'aborted'});
  assert.equal((await f.manage(released,'cancel')).order.orderStatus,'cancelado');
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,0);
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


test('more than two hours later the original order can be confirmed once with available points and stock',async()=>{
  const f=await fixture({stock:1});
  const {order}=await f.submit();
  f.advance(2*60*60*1000);
  const elapsed=(await f.shopperCall('status',{id:order.id})).order;
  assert.equal(elapsed.orderStatus,'recebido');
  assert.equal(elapsed.stockHoldState,'elapsed');
  const release=await f.manage(order,'confirm');
  assert.equal(release.reservationExpired,true);
  assert.equal(release.order.orderStatus,'recebido');
  assert.equal(release.order.stockHoldState,'released');
  assert.equal((await f.root.collection('processedOperations').get()).size,0);
  const results=await Promise.all([f.manage(release.order,'confirm'),f.manage(release.order,'confirm')]);
  assert.ok(results.every(response=>response.order.stockHoldState==='consumed'));
  assert.equal(results.filter(response=>response.replayed).length,1);
  assert.equal((await f.shopperCall('history')).orders[0].orderStatus,'entregue');
  assert.equal((await f.read('campaignProgress',f.progressId)).availablePoints,40);
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,0);
  assert.equal(await f.quantity(),0);
  assert.equal((await f.root.collection('stockMovements').get()).size,1);
});

test('confirmation after expiry respects new reservations, balance and published price',async()=>{
  const f=await fixture({stock:1});
  const {order:original}=await f.submit();
  f.advance(RESERVATION_MS+1);
  await onlineOrderExpiry(db,{clock:f.clock}).expire(f.bid,original.id);
  const {order:released}=await f.shopperCall('status',{id:original.id});
  const second=(await f.submit()).order;
  await assert.rejects(f.manage(released,'confirm'),{code:'failed-precondition'});
  await f.manage(second,'confirm');
  await f.get('products',f.productId).update({estoqueAtual:1,estoque:1,totalStock:1});
  await assert.rejects(f.manage(released,'confirm'),{code:'failed-precondition'});
  const quote=await f.preview();
  assert.equal(quote.eligible,false);
  await assert.rejects(f.submit(quote),{code:'failed-precondition'});
  await db.doc('publicCatalogs/'+f.token).update({items:[{...f.projected,onlineLoyaltyOffer:{revision:'qa-new-offer',unitPoints:40}}]});
  await assert.rejects(f.manage(released,'confirm'),{code:'aborted'});
  assert.equal((await f.read('catalogOrders',original.id)).orderStatus,'recebido');
  assert.equal((await f.root.collection('stockMovements').get()).size,1);
});

test('scheduled release and consumer cancellation preserve one release',async()=>{
  const f=await fixture({stock:1});
  const {order}=await f.submit();
  f.advance(RESERVATION_MS+1);
  const job=onlineOrderExpiry(db,{clock:f.clock});
  await Promise.allSettled([job.expire(f.bid,order.id),f.shopperCall('cancel',{id:order.id,revision:order.revision})]);
  const {order:released}=await f.shopperCall('status',{id:order.id});
  assert.equal(released.stockHoldState,'released');
  assert.equal(released.orderStatus,'recebido');
  const cancelled=await f.shopperCall('cancel',{id:order.id,revision:released.revision});
  assert.equal(cancelled.order.orderStatus,'cancelado');
  assert.equal((await job.expire(f.bid,order.id)).expired,false);
  assert.equal((await f.read('products',f.productId)).onlineReservedStock,0);
  assert.equal(await f.quantity(),1);
  assert.equal((await f.root.collection('stockMovements').get()).size,0);
});


const refundRequest=(fixture,order,action,fields)=>{
  const request=fixture.merchantRequest(order,action);
  Object.assign(request.data,{allItemsReturnedReusable:true,reason:'Todos os itens devolvidos',...fields});
  return fixture.api.loyalty.manage(request);
};

test('an integral refund compensates the original once and preserves expiring lots', async()=>{
  const f=await fixture({variable:true,refundsEnabled:true,expiryDays:1,expiryDelay:60000});
  const {order:pending}=await f.submit();
  const {order}=await f.manage(pending,'confirm');
  assert.equal(order.refundEligibility,'full_return');
  f.advance(2000);
  const stockBefore=await f.quantity();
  const originalRedemption=(await f.root.collection('campaignRedemptions').get()).docs[0];
  const originalMovement=(await f.root.collection('stockMovements').get()).docs[0];
  const {previewVersion}=await refundRequest(f,order,'refundPreview');
  assert.equal((await f.shopperCall('wallet')).wallet.availablePoints,40);
  assert.equal(await f.quantity(),stockBefore);
  assert.equal((await f.root.collection('processedOperations').get()).size,1);
  const [a,b]=await Promise.all([refundRequest(f,order,'refund',{previewVersion}),refundRequest(f,order,'refund',{previewVersion})]);
  assert.equal([a,b].filter(result=>result.replayed).length,1);
  assert.ok([a,b].every(result=>result.order.refundStatus==='completed'));
  assert.equal((await f.shopperCall('history')).orders[0].refundStatus,'completed');
  assert.equal((await f.shopperCall('wallet')).wallet.availablePoints,100);
  assert.equal((await f.read('products',f.productId)).estoqueAtual,3);
  assert.equal(await f.quantity(),3);
  const movements=(await f.root.collection('stockMovements').get()).docs.map(doc=>doc.data());
  const restock=movements.find(row=>row.tipo==='entrada_estorno_resgate_campanha');
  assert.equal(restock.reversesStockMovementId,originalMovement.id);
  assert.equal(restock.quantidade,1);
  assert.equal(movements.length,2);
  assert.deepEqual((await originalRedemption.ref.get()).data(),originalRedemption.data());
  assert.deepEqual((await originalMovement.ref.get()).data(),originalMovement.data());
  const receipts=(await f.root.collection('processedOperations').get()).docs.map(doc=>doc.data());
  assert.equal(receipts.length,2);
  assert.equal(receipts.find(row=>row.eventKind==='campaign_redemption_refund').creditEventId,
    (await f.shopperCall('statement')).events.find(row=>row.transition==='redemption_reversed').id);
  for(const name of ['sales','payments','balanceEvents'])assert.equal((await f.root.collection(name).get()).size,0);
  f.advance(60000);
  assert.equal((await f.shopperCall('wallet')).wallet.availablePoints,0,'the original expiry still applies');
});

test('expired points, closed campaign, partial return and stale refund preview need review', async()=>{
  const f=await fixture({refundsEnabled:true,expiryDays:1,expiryDelay:5000});
  const {order}=await f.manage((await f.submit()).order,'confirm');
  await assert.rejects(refundRequest(f,order,'refundPreview',{allItemsReturnedReusable:false}),{code:'failed-precondition'});
  await f.get('campaigns','qa-campaign').update({status:'ended'});
  await assert.rejects(refundRequest(f,order,'refundPreview'),{code:'failed-precondition'});
  await f.get('campaigns','qa-campaign').update({status:'active'});
  const {previewVersion}=await refundRequest(f,order,'refundPreview');
  await f.get('products',f.productId).update({estoqueAtual:4,estoque:4,totalStock:4});
  await assert.rejects(refundRequest(f,order,'refund',{previewVersion}),{code:'aborted'});
  f.advance(5001);
  await assert.rejects(refundRequest(f,order,'refundPreview'),{code:'failed-precondition'});
  assert.equal((await f.root.collection('stockMovements').get()).size,1);
  assert.equal((await f.root.collection('processedOperations').get()).size,1);
  assert.equal((await f.read('campaignProgress',f.progressId)).availablePoints,40);
});
