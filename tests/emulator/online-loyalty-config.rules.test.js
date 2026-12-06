'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const test=require('node:test');
const {createRequire}=require('node:module');
const {resolve}=require('node:path');
const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
const {doc,getDoc}=require('firebase/firestore');
const admin=createRequire(resolve('functions/package.json'));
const {initializeApp,deleteApp}=admin('firebase-admin/app');
const {getFirestore}=admin('firebase-admin/firestore');
const {onlineLoyaltyConfig}=require('../../functions/src/services/online-loyalty-config');
const {onlineStoreService}=require('../../functions/src/services/online-store-service');

if(!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Only local emulator allowed');

const projectId=process.env.GCLOUD_PROJECT||'demo-veconi-loyalty-config';
const businessId='qa-company',owner='qa-owner',manager='qa-manager',seller='qa-seller',other='qa-other';
const spaceA='qa-space-a',spaceB='qa-space-b';
const campaign='qa-campaign',scopedCampaign='qa-scoped',simple='qa-simple',variable='qa-variable',variant='qa-variant',service='qa-service';
const workspaceGeneration=2;
let env,app,db,root,manage,save;
const request=(data,uid=owner)=>({auth:{uid},data:{businessId,workspaceGeneration,...data}});
const get=(data={},uid)=>manage(request({action:'get',...data},uid));
const setCampaign=(campaignId,uid)=>manage(request({action:'setCampaign',campaignId},uid));
const setOffer=(productId,unitPoints,options={},uid)=>manage(request({action:'setOffer',productId,unitPoints,...options},uid));
const table=(action,items,options={},uid)=>manage(request({action,spaceId:spaceA,items,...options},uid));
const simpleKey={productId:simple};
const variantKey={productId:variable,variantId:variant};

test.before(async()=>{
  env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  app=initializeApp({projectId},'qa-loyalty-config');
  db=getFirestore(app);
  root=db.doc(`businesses/${businessId}`);
  ({manage}=onlineLoyaltyConfig(db));
  ({save}=onlineStoreService(db));
  const batch=db.batch();
  batch.set(root,{ownerId:owner,active:true,legacyAccessDisabled:true,workspaceGeneration,subscription:{planId:'internal',status:'active'}});
  // Empresa liberada no painel master para os resgates online (piloto).
  batch.set(db.doc(`platformVersionPolicy/current/storePilotGrants/${businessId}`),{businessId,workspaceGeneration,revision:1,features:{storefront:true,bannerEditor:false,consumerAccess:true,onlineLoyalty:true}});
  for(const [uid,role,spaceAccess,permissions] of [
    [owner,'owner','all',{}],
    [manager,'manager','selected',{'settings.manage':true,'products.edit':true}],
    [seller,'seller','selected',{'products.view':true}]
  ]){
    batch.set(db.doc(`users/${uid}`),{active:true,role,businessId});
    batch.set(root.collection('members').doc(uid),{role,status:'active',spaceAccess,allowedSpaceIds:[spaceA],permissions});
  }
  batch.set(db.doc(`users/${other}`),{active:true,role:'owner',businessId:'qa-other-company'});
  for(const spaceId of [spaceA,spaceB])batch.set(db.doc(`financialSpaces/${spaceId}`),{
    businessId,linkedBusinessId:businessId,active:true,capabilities:{products:true,sales:true}
  });
  for(const [id,spaceId] of [[campaign,null],[scopedCampaign,spaceA]]){
    batch.set(root.collection('campaigns').doc(id),{businessId,workspaceGeneration,type:'points',active:true,published:true,spaceId});
  }
  batch.set(root.collection('campaigns').doc('qa-draft'),{businessId,workspaceGeneration,type:'points',published:false});
  for(const [id,fields] of [
    [simple,{productType:'simple',spaceAccessMode:'single_space',allowedSpaceIds:[spaceA],defaultSpaceId:spaceA}],
    [variable,{productType:'variable',spaceAccessMode:'all_spaces'}],
    [service,{itemKind:'service',spaceAccessMode:'all_spaces'}]
  ]){
    batch.set(root.collection('products').doc(id),{businessId,workspaceGeneration,nome:'Produto fictício',ativo:true,preco:15,estoqueAtual:6,...fields});
  }
  batch.set(root.collection('productVariants').doc(variant),{
    businessId,workspaceGeneration,parentProductId:variable,displayName:'Azul',price:15,stock:6,active:true
  });
  await batch.commit();
});

test.after(async()=>{
  await env?.cleanup();
  if(app)await deleteApp(app);
});

test('vínculo da campanha exige o plano, a empresa, a geração e a abrangência autorizados',async()=>{
  assert.deepEqual(await get(),{campaignId:null,offer:null});
  await assert.rejects(setCampaign(campaign,manager),{code:'permission-denied'});
  await assert.rejects(get({},seller),{code:'permission-denied'});
  await assert.rejects(setCampaign(campaign,other),{code:'permission-denied'});
  await assert.rejects(setCampaign('qa-draft'),{code:'failed-precondition'});
  await assert.rejects(manage(request({action:'get',workspaceGeneration:0})),{code:'failed-precondition'});
  await root.update({subscription:{planId:'internal',status:'inactive'}});
  await assert.rejects(setCampaign(campaign),{code:'permission-denied'});
  await root.update({subscription:{planId:'internal',status:'active'}});
  const grant=db.doc(`platformVersionPolicy/current/storePilotGrants/${businessId}`);
  await grant.update({'features.onlineLoyalty':false});
  await assert.rejects(setCampaign(campaign),{code:'failed-precondition'});
  await grant.update({'features.onlineLoyalty':true});
  assert.deepEqual(await setCampaign(campaign),{campaignId:campaign,offer:null});
  assert.deepEqual(await get(),{campaignId:campaign,offer:null});
  assert.equal((await root.collection('settings').doc('onlineLoyalty').get()).exists,false);
  const client=env.authenticatedContext(owner).firestore();
  await assertFails(getDoc(doc(client,`businesses/${businessId}/settings/onlineLoyalty/server/config`)));
});

test('preço em pontos mantém a identidade em retentativas, exige estoque e respeita o alcance do produto',async()=>{
  const initial=(await setOffer(simple,10,{},manager)).offer;
  assert.equal(initial.unitPoints,10);
  assert.deepEqual((await setOffer(simple,10)).offer,initial);
  await assert.rejects(setOffer(variable,12),{code:'failed-precondition'});
  await assert.rejects(setOffer(variable,12,{variantId:variant},manager),{code:'permission-denied'});
  await assert.rejects(setOffer(simple,12,{},seller),{code:'permission-denied'});
  await assert.rejects(setOffer(service,12),{code:'failed-precondition'});
  await assert.rejects(setOffer(simple,1.5),{code:'invalid-argument'});
  await assert.rejects(setOffer(simple,12,{variantId:variant}),{code:'not-found'});
  const variantOffer=(await setOffer(variable,25,{variantId:variant})).offer;
  assert.equal(variantOffer.unitPoints,25);
  assert.deepEqual((await get({productId:variable,variantId:variant})).offer,variantOffer);
  assert.equal((await setOffer(simple,null)).offer,null);
  assert.equal((await get({productId:simple})).offer,null);
  assert.notEqual((await setOffer(simple,10)).offer.revision,initial.revision);
  const product=(await root.collection('products').doc(simple).get()).data();
  assert.equal(product.preco,15);
  assert.equal(product.estoqueAtual,6);
  assert.equal(Object.hasOwn(product,'onlineLoyaltyOffer'),false);
});

test('a projeção só publica o preço do espaço autorizado e mantém o último conteúdo ao pausar e retomar',async()=>{
  await setCampaign(scopedCampaign);
  await setOffer(simple,10);
  await setOffer(variable,25,{variantId:variant});
  const params={spaceId:spaceA,slug:'qa-loyalty-space-a',settings:{publicName:'Loja fictícia A'},productIds:[simple,variable,service]};
  let result=await save(request({...params,action:'activate',confirmed:true}));
  const token=result.store.publicToken;
  const snapshot=db.doc(`publicCatalogs/${token}`);
  assert.equal((await snapshot.get()).exists,false);
  const publish=async(published=true)=>{
    result=await save(request({...params,revision:result.store.revision,action:'publish',confirmed:true,published}));
    return (await snapshot.get()).data();
  };
  const initial=await publish();
  const [simpleItem,variableItem,serviceItem]=initial.items;
  assert.equal(initial.loyaltyCampaignId,scopedCampaign);
  assert.equal(simpleItem.onlineLoyaltyOffer.unitPoints,10);
  assert.deepEqual(Object.keys(simpleItem.onlineLoyaltyOffer).sort(),['revision','unitPoints']);
  assert.equal(variableItem.onlineLoyaltyOffer,undefined);
  assert.equal(variableItem.variants[0].onlineLoyaltyOffer.unitPoints,25);
  assert.equal(serviceItem.onlineLoyaltyOffer,undefined);
  await setOffer(simple,20);
  result=await save(request({...params,revision:result.store.revision,action:'save'}));
  assert.deepEqual((await snapshot.get()).data().items,initial.items);
  assert.deepEqual((await publish(false)).items,initial.items);
  assert.deepEqual((await publish()).items,initial.items);
  assert.equal((await publish()).items[0].onlineLoyaltyOffer.unitPoints,20);
  const outside={...params,spaceId:spaceB,slug:'qa-loyalty-space-b',productIds:[variable,service]};
  const draft=await save(request({...outside,action:'activate',confirmed:true}));
  await save(request({...outside,revision:draft.store.revision,action:'publish',confirmed:true}));
  const catalog=(await db.doc(`publicCatalogs/${draft.store.publicToken}`).get()).data();
  assert.equal(catalog.loyaltyCampaignId,undefined);
  assert.equal(catalog.items[0].variants[0].onlineLoyaltyOffer,undefined);
});

test('a tabela consulta referências autorizadas e informa ofertas inelegíveis e compartilhadas sem edição',async()=>{
  await setOffer(simple,20);
  await setOffer(variable,25,{variantId:variant});
  const {items}=await table('listOffers',[simpleKey,variantKey,{productId:service}],{},manager);
  assert.deepEqual(items.map(row=>[row.productId,row.variantId,row.editable,row.offer?.unitPoints??null]),[
    [simple,null,true,20],[variable,variant,false,25],[service,null,false,null]
  ]);
  await assert.rejects(table('listOffers',[simpleKey],{spaceId:spaceB},manager),{code:'permission-denied'});
  await assert.rejects(table('listOffers',[simpleKey],{},seller),{code:'permission-denied'});
  await assert.rejects(table('listOffers',[simpleKey],{},other),{code:'permission-denied'});
  await assert.rejects(table('listOffers',[simpleKey],{workspaceGeneration:0}),{code:'failed-precondition'});
  await assert.rejects(table('listOffers',[simpleKey,simpleKey]),{code:'invalid-argument'});
  await assert.rejects(table('listOffers',Array.from({length:51},(_,index)=>({productId:`qa-row-${index}`}))),{code:'invalid-argument'});
  const outside=(await table('listOffers',[simpleKey],{spaceId:spaceB})).items[0];
  assert.deepEqual(outside,{productId:simple,variantId:null,offer:null,revision:null,editable:false});
  await root.update({subscription:{planId:'internal',status:'inactive'}});
  try{
    const expired=(await table('listOffers',[simpleKey])).items[0];
    assert.equal(expired.offer.unitPoints,20);
    assert.equal(expired.editable,false);
    await assert.rejects(table('setOffers',[{...simpleKey,unitPoints:21,expectedRevision:expired.revision}]),{code:'permission-denied'});
  }finally{
    await root.update({subscription:{planId:'internal',status:'active'}});
  }
});

test('gravação da tabela é atômica, exige revisões e mantém a publicação em vigor',async()=>{
  await setOffer(simple,20);
  await setOffer(variable,25,{variantId:variant});
  const {items:before}=await table('listOffers',[variantKey,simpleKey]);
  const changed=before.map(row=>({
    productId:row.productId,variantId:row.variantId,unitPoints:row.offer.unitPoints+5,expectedRevision:row.revision
  }));
  const liveRef=db.collection('publicCatalogs').doc('qa-live-prices');
  const live={businessId,spaceId:spaceA,workspaceGeneration,items:[
    {productId:simple,onlineLoyaltyOffer:before[1].offer},
    {productId:variable,variants:[{variantId:variant,onlineLoyaltyOffer:before[0].offer}]}
  ]};
  await liveRef.set(live);
  await assert.rejects(table('setOffers',changed,{},manager),{code:'permission-denied'});
  await assert.rejects(table('setOffers',[changed[0],{...changed[1],expectedRevision:null}]),{code:'aborted'});
  await assert.rejects(table('setOffers',[changed[0],{...changed[1],expectedRevision:undefined}]),{code:'invalid-argument'});
  assert.deepEqual((await table('listOffers',[variantKey,simpleKey])).items,before);

  const {items:saved}=await table('setOffers',changed);
  assert.deepEqual(saved.map(row=>row.offer.unitPoints),[30,25]);
  assert.notEqual(saved[0].revision,before[0].revision);
  assert.notEqual(saved[1].revision,before[1].revision);
  assert.deepEqual((await liveRef.get()).data(),live);
  assert.equal((await root.collection('products').doc(simple).get()).data().estoqueAtual,6);
});

test('edições concorrentes e uma remoção de preço invalidam prévias antigas sem perder a revisão de retirada',async()=>{
  await setOffer(simple,20);
  const old=(await table('listOffers',[simpleKey])).items[0];
  const results=await Promise.allSettled([31,32].map(unitPoints=>table('setOffers',[
    {...simpleKey,unitPoints,expectedRevision:old.revision}
  ])));
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.find(result=>result.status==='rejected').reason.code,'aborted');
  const price=(await table('listOffers',[simpleKey])).items[0];
  const removed=(await table('setOffers',[{...simpleKey,unitPoints:null,expectedRevision:price.revision}])).items[0];
  assert.equal(removed.offer,null);
  assert.notEqual(removed.revision,price.revision);
  assert.deepEqual((await table('listOffers',[simpleKey])).items[0],removed);
  for(const expectedRevision of [null,price.revision]){
    await assert.rejects(table('setOffers',[{...simpleKey,unitPoints:41,expectedRevision}]),{code:'aborted'});
  }
  const restored=(await table('setOffers',[{...simpleKey,unitPoints:41,expectedRevision:removed.revision}])).items[0];
  assert.equal(restored.offer.unitPoints,41);
  assert.notEqual(restored.revision,removed.revision);
});
