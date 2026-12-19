'use strict';
// V242.37: a counter sale that already happened on a device that still had the unit is not
// refused when the cloud stock no longer covers it. The missing units become an automatic,
// auditable entry right before the sale; stock never goes negative, online reservations stay
// whole and the sale can still be cancelled. Any other exit keeps the old refusal. Fictitious data.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const req=require('node:module').createRequire(require('node:path').resolve('functions/package.json'));
const {initializeApp,deleteApp}=req('firebase-admin/app'),{getFirestore}=req('firebase-admin/firestore');
const {operationalCommitService}=require('../../functions/src/services/operational-commit-service');
const {saleCancellationService}=require('../../functions/src/services/sale-cancellation-service');
const {stockKey}=require('../../functions/src/services/online-stock-reservation');
const {harness}=require('../helpers/fiado-cancellation-harness.cjs');
if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Emulator required; production prohibited');
let env,app,db,service,n=0;
const pid='demo-veconi-shortfall-v24237';
test.before(async()=>{env=await initializeTestEnvironment({projectId:pid,firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});app=initializeApp({projectId:pid},'sale-stock-shortfall');db=getFirestore(app);service=operationalCommitService(db);});
test.after(async()=>{await env?.cleanup();if(app)await deleteApp(app);});
async function setup(){
 const bid='shortfall-qa-'+(++n),space='space-'+bid,owner='owner-'+bid,seller='seller-'+bid,root=db.doc('businesses/'+bid);
 await root.set({active:true,ownerId:owner,workspaceGeneration:0,legacyAccessDisabled:false,subscription:{planId:'internal',status:'active'}});
 for(const [uid,role,permissions]of [[owner,'owner',{}],[seller,'seller',{'sales.create':true,'products.view':true,'inventory.view':true,'customers.view':true}]]){
  await db.doc('users/'+uid).set({uid,businessId:bid,role:role==='seller'?'cashier':role,active:true,email:uid+'@example.test',permissions:{}});
  await root.collection('members').doc(uid).set({uid,role,status:'active',spaceAccess:'selected',allowedSpaceIds:[space],permissions});
 }
 await db.doc('financialSpaces/'+space).set({id:space,type:'business',businessId:bid,linkedBusinessId:bid,ownerUid:owner,active:true,capabilities:{sales:true,products:true,inventory:true,finance:true}});
 const h=harness({businessId:bid,spaceId:space,uid:seller});
 for(const [col,rows]of [['clients',h.data().clientes],['products',h.data().produtos]])for(const row of rows)await root.collection(col).doc(row.id).set(row);
 return{bid,space,owner,seller,root,h,request:item=>({auth:{uid:item.userId},data:{businessId:bid,item}})};
}
const read=async(c,col,id)=>(await c.root.collection(col).doc(id).get()).data();
const moves=async c=>(await c.root.collection('stockMovements').get()).docs.map(d=>({id:d.id,...d.data()}));
const cashSale=c=>c.h.sell({status:'pago',formaPagamento:'dinheiro'});
const cloudStock=(c,stock,extra={})=>c.root.collection('products').doc('qa-product').update({estoqueAtual:stock,estoque:stock,totalStock:stock,...extra});

test('counter sale with the cloud at zero is accepted: automatic entry, never negative, retry adds nothing',async()=>{
 const c=await setup();await cloudStock(c,0);
 const {sale,packet}=cashSale(c),sold=-packet.payload.writes.find(w=>w.entityType==='stockMovements').data.quantidade;
 assert.ok(sold>0);
 await service.commit(c.request(packet));await service.commit(c.request(packet));
 const product=await read(c,'products','qa-product');
 assert.equal(product.estoqueAtual,0);assert.equal(product.estoque,0);assert.equal(product.totalStock,0);
 assert.equal((await read(c,'sales',sale.id)).valorFinal,sale.valorFinal);
 const all=await moves(c),entry=all.find(m=>m.tipo==='ajuste_venda_sem_saldo'),exit=all.find(m=>m.tipo==='saida_venda');
 assert.equal(all.length,2,'one entry and one exit, even after the retry');
 assert.equal(entry.quantidade,sold);assert.equal(entry.estoqueAnterior,0);assert.equal(entry.estoqueNovo,sold);
 assert.equal(entry.relatedSaleId,sale.id);assert.equal(entry.vendaId,undefined,'the entry is not a sale debit');assert.equal(entry.spaceId,c.space);
 assert.equal(exit.estoqueAnterior,sold);assert.equal(exit.estoqueNovo,0);
});

test('partial shortfall only completes the missing units',async()=>{
 const c=await setup();const {packet}=cashSale(c),sold=-packet.payload.writes.find(w=>w.entityType==='stockMovements').data.quantidade;
 await cloudStock(c,sold-1);
 await service.commit(c.request(packet));
 const entry=(await moves(c)).find(m=>m.tipo==='ajuste_venda_sem_saldo');
 assert.equal(entry.quantidade,1);assert.equal((await read(c,'products','qa-product')).estoqueAtual,0);
});

test('the shortfall sale can still be cancelled and the stock comes back',async()=>{
 const c=await setup();await cloudStock(c,0);const {sale,packet}=cashSale(c),sold=-packet.payload.writes.find(w=>w.entityType==='stockMovements').data.quantidade;
 await service.commit(c.request(packet));
 const svc=saleCancellationService(db),base={auth:{uid:c.owner},data:{businessId:c.bid,spaceId:c.space,saleId:sale.id,workspaceGeneration:0}},p=await svc.preview(base);
 await svc.confirm({...base,data:{...base.data,operationId:p.operationId,fingerprint:p.fingerprint,reason:'Cancelamento fictício QA',confirmed:true,refundHandling:'not_due'}});
 assert.equal((await read(c,'products','qa-product')).estoqueAtual,sold);assert.equal((await read(c,'sales',sale.id)).status,'cancelado');
});

test('units reserved for online orders are not taken: the existing refusal stays and nothing changes',async()=>{
 const c=await setup();const {packet}=cashSale(c),sold=-packet.payload.writes.find(w=>w.entityType==='stockMovements').data.quantidade;
 await cloudStock(c,sold,{onlineReservedStock:1});
 await c.root.collection('onlineStockReservations').doc(stockKey({productId:'qa-product',variantId:null})).set({businessId:c.bid,productId:'qa-product',variantId:null,quantity:1,workspaceGeneration:0});
 await assert.rejects(service.commit(c.request(packet)),/reservado para pedidos online/);
 assert.equal((await read(c,'products','qa-product')).estoqueAtual,sold);assert.equal((await moves(c)).length,0);
});

test('reservation mismatch and a non-sale exit keep the refusal and change nothing',async()=>{
 const c=await setup();await cloudStock(c,0,{onlineReservedStock:1});
 const {packet}=cashSale(c);
 await assert.rejects(service.commit(c.request(packet)),/reservado/);
 assert.equal((await read(c,'products','qa-product')).estoqueAtual,0);assert.equal((await moves(c)).length,0);
 const d=await setup();await cloudStock(d,0);
 const local=d.h.data().produtos.find(p=>p.id==='qa-product'),operationId=crypto.randomUUID();
 const item={businessId:d.bid,userId:d.owner,operationId,workspaceGeneration:0,payload:{eventKind:'simple',writes:[
  {entityType:'products',entityId:'qa-product',operation:'update',before:local,data:{estoqueAtual:local.estoqueAtual-1,estoque:local.estoqueAtual-1,totalStock:local.estoqueAtual-1}},
  {entityType:'stockMovements',entityId:'qa-exit',operation:'create',data:{id:'qa-exit',operationId,businessId:d.bid,spaceId:d.space,actorUid:d.owner,produtoId:'qa-product',variantId:null,tipo:'saida',quantidade:-1,estoqueAnterior:local.estoqueAtual,estoqueNovo:local.estoqueAtual-1,data:new Date().toISOString()}},
 ]}};
 // A manual exit is never completed automatically: it stays refused by the stock rules (unchanged path).
 await assert.rejects(service.commit({auth:{uid:d.owner},data:{businessId:d.bid,item}}),/Estoque/);
 assert.equal((await read(d,'products','qa-product')).estoqueAtual,0);assert.equal((await moves(d)).length,0);
});

test('variant sale with the cloud at zero completes the variant and its parent together',async()=>{
 const c=await setup(),before={...await read(c,'products','qa-product'),productType:'variable',estoqueAtual:6,estoque:6,totalStock:6};
 await c.root.collection('products').doc('qa-product').set({...before,estoqueAtual:4,estoque:4,totalStock:4});
 const variant={id:'variant',parentProductId:'qa-product',businessId:c.bid,stock:2,price:10,active:true,displayName:'QA azul',attributeValues:{Cor:'Azul'}};
 await c.root.collection('productVariants').doc('variant').set({...variant,stock:0});await c.root.collection('productVariants').doc('other-variant').set({...variant,id:'other-variant',stock:4});
 const operationId=crypto.randomUUID(),item={businessId:c.bid,userId:c.seller,operationId,workspaceGeneration:0,payload:{eventKind:'sale',writes:[
  {entityType:'sales',entityId:'variant-sale',operation:'create',data:{id:'variant-sale',businessId:c.bid,spaceId:c.space,actorUid:c.seller,operationId,status:'pago',formaPagamento:'dinheiro',valorFinal:10,itens:[{produtoId:'qa-product',variantId:'variant',quantidade:1,precoFinalUnitario:10}],data:new Date().toISOString()}},
  {entityType:'products',entityId:'qa-product',operation:'update',before,data:{estoqueAtual:5,estoque:5,totalStock:5}},
  {entityType:'productVariants',entityId:'variant',operation:'update',before:variant,data:{stock:1}},
  {entityType:'stockMovements',entityId:'variant-move',operation:'create',data:{operationId,businessId:c.bid,spaceId:c.space,produtoId:'qa-product',variantId:'variant',vendaId:'variant-sale',tipo:'saida_venda',quantidade:-1,estoqueAnterior:2,estoqueNovo:1}},
 ]}};
 await service.commit(c.request(item));await service.commit(c.request(item));
 assert.equal((await read(c,'productVariants','variant')).stock,0);assert.equal((await read(c,'productVariants','other-variant')).stock,4);
 const parent=await read(c,'products','qa-product');assert.equal(parent.totalStock,4);assert.equal(parent.estoqueAtual,4);
 const entry=(await moves(c)).filter(m=>m.tipo==='ajuste_venda_sem_saldo');assert.equal(entry.length,1);assert.equal(entry[0].variantId,'variant');assert.equal(entry[0].quantidade,1);
});

