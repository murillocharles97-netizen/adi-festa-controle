'use strict';
// Auth and Firestore on loopback. Real onCall HTTP handlers served only on a local ephemeral port.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'),req=createRequire(root+'/package.json'),adminReq=createRequire(root+'/functions/package.json');
const pid='demo-veconi-v202-authenticated',bid='qa-v204-read-hydration',sid='qa-v204-space',other='qa-v204-other';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8197');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9097');
assert.equal(process.env.GCLOUD_PROJECT,pid);
const appSdk=req('firebase/app'),authSdk=req('firebase/auth'),sdk=req('firebase/firestore');sdk.setLogLevel('silent');
const {initializeApp,deleteApp}=adminReq('firebase-admin/app'),{getFirestore}=adminReq('firebase-admin/firestore');
const admin=initializeApp({projectId:pid},'read-v204'),db=getFirestore(admin),actors=[];
const {harness}=req('./tests/helpers/fiado-cancellation-harness.cjs');
const minimal={'sales.create':true,'customers.view':true,'products.view':true,'inventory.view':true,'financial.view':false,'cost.view':false,'profit.view':false,'settings.manage':false};
const plain=x=>JSON.parse(JSON.stringify(x)),child=(col,id)=>db.doc(`businesses/${bid}/${col}/${id}`),read=async(col,id)=>(await child(col,id).get()).data();
async function actor(role){
 const app=appSdk.initializeApp({apiKey:'emulator-key',projectId:pid},'v204-'+role),auth=authSdk.getAuth(app),clientDb=sdk.getFirestore(app);
 authSdk.connectAuthEmulator(auth,'http://127.0.0.1:9097',{disableWarnings:true});sdk.connectFirestoreEmulator(clientDb,'127.0.0.1',8197);
 const password=crypto.randomBytes(20).toString('hex')+'!a2Z',email=`v204-${role}@example.test`,credential=await authSdk.createUserWithEmailAndPassword(auth,email,password),uid=credential.user.uid;
 const functions=req('firebase/functions'), client=functions.getFunctions(app,'southamerica-east1');
 const express=adminReq('express'),router=express(),handlers=require('../../functions');
 router.use(express.json());
 for(const name of ['commitOperationalSync','getOperationalSyncReceipt'])router.post('/'+name,handlers[name]);
 const http=router.listen(0,'127.0.0.1');
 await require('node:events').once(http,'listening');
 const call=(name,data)=>functions.httpsCallableFromURL(client,'http://127.0.0.1:'+http.address().port+'/'+name)(plain(data));
 const a={clientDb,call,role,uid};actors.push(a);return a;
}
async function fixture(a,kind){
 const h=harness({businessId:bid,spaceId:sid,uid:a.uid}),suffix=a.role+'-'+kind,productId='qa-product-'+suffix,clientId='qa-client-'+suffix;
 h.data().produtos[0].id=productId;h.data().clientes[0].id=clientId;
 await child('products',productId).set(plain(h.data().produtos[0]));await child('clients',clientId).set(plain(h.data().clientes[0]));
 const before=structuredClone(h.data()),sale=h.c.Vendas.registrar({id:'qa-sale-'+suffix,operationId:crypto.randomUUID(),businessId:bid,spaceId:sid,clienteId:clientId,status:kind==='fiado'?'fiado':'pago',formaPagamento:kind==='fiado'?'fiado':'dinheiro',itens:[{produtoId:productId,nome:'Produto fictício QA',quantidade:1,precoOriginal:14,precoFinalUnitario:14}]}),packet={operationId:sale.operationId,businessId:bid,userId:a.uid,workspaceGeneration:0,syncProtocolVersion:1,clientRelease:204,status:'pending',attempts:0,payloadVersion:4,payload:plain({eventKind:'sale',writes:h.c.diffWrites(before,h.data())})};
 packet.checksum=crypto.createHash('sha256').update(JSON.stringify(packet.payload)).digest('hex');return{packet,sale,productId,clientId};
}
async function main(){
 const owner=await actor('owner');
 await db.doc('businesses/'+bid).set({active:true,ownerId:owner.uid,workspaceGeneration:0,legacyAccessDisabled:true,subscription:{planId:'internal',status:'active'}});
 for(const a of actors){await db.doc('users/'+a.uid).set({uid:a.uid,businessId:bid,role:a.role,active:true});await child('members',a.uid).set({uid:a.uid,role:a.role,status:'active',permissions:a.role==='seller'?minimal:{},spaceAccess:a.role==='seller'?'selected':'all',allowedSpaceIds:a.role==='seller'?[sid]:[]});}
 for(const id of [sid,other])await db.doc('financialSpaces/'+id).set({id,businessId:bid,linkedBusinessId:bid,ownerUid:owner.uid,active:true,type:'business',capabilities:{sales:true,products:true,inventory:true,finance:false}});
 const {queueRuntime,section}=require('../helpers/sync-queue-runtime.cjs');
 for(const kind of ['pago','fiado']){
   const f=await fixture(owner,kind),item={...f.packet,clientRelease:242,queueId:f.packet.operationId,source:'sale-write-ahead',status:'error',attempts:8,exhaustedRenewals:1,renewalAttemptsFloor:6,saleRetryCause:'unavailable',lastErrorCode:'sync-retry-exhausted',syncConfirmationPending:true,lastAttemptAt:new Date().toISOString()};
   const stores=new Map([[owner.uid+':'+bid,JSON.stringify([item])]]);
   const h=queueRuntime(stores,{uid:owner.uid,businessId:bid,start:Date.now(),server:async(name,data)=>owner.call(name,data)}),c=h.context;
   Object.assign(c.window,{TeamAccess:{has:()=>true},BusinessContext:{canAccessSpace:()=>true},SpaceContext:{salesId:()=>sid}});
   c.safePublishSyncSignal=async()=>{};
   c.readOperationalDocument=(col,id)=>sdk.getDocFromServer(sdk.doc(owner.clientDb,'businesses',bid,col,id));
   vm.runInContext(section('async function verifySaleQueueCommit(', 'function rollbackPaymentConflict('),c);
   if(kind==='fiado')await owner.call('commitOperationalSync',{businessId:bid,syncProtocolVersion:1,clientRelease:242,appVersion:'242.38',item:f.packet});
   const [row]=c.saleAssistance();
   assert.equal(row.reason,'retry');
   const status=await row.retry();
   console.log('QA',kind,status,h.calls.map(c=>c.name),h.queue().map(x=>[x.lastErrorCode,x.lastErrorMessage]));
   assert.equal(status,'confirmed');
   assert.equal(h.calls.filter(c=>c.name==='commitOperationalSync').length,kind==='fiado'?0:1);
   assert.equal(await row.retry(),'review');
   assert.equal((await read('products',f.productId)).estoqueAtual,2);
   assert.equal((await read('clients',f.clientId)).saldo,kind==='fiado'?-26:-12);
   assert.equal((await db.collection('businesses/'+bid+'/stockMovements').where('operationId','==',item.operationId).get()).size,1);
   assert.equal((await child('processedOperations',item.operationId).get()).exists,true);
   console.log('PASS',kind);
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e.stack);process.exit(1)});
