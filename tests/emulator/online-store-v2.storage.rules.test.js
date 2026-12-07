const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {doc,setDoc}=require('firebase/firestore'),{ref,uploadBytes,getMetadata,getDownloadURL}=require('firebase/storage');
if(!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Local emulator only');
// Imagens da loja online (logo, capa, banners com uma ou duas imagens, arte própria e fotos exclusivas dos produtos).
// O Storage em produção aceita no máximo 2 documentos do Firestore por verificação: a regra lê só a empresa e o Espaço.
// O Emulator não aplica esse limite; o teste estático em tests/storefront-templates.test.js cobre essa parte.
let env;const business='qa-store-image',space='qa-image-a',other='qa-image-b',noProducts='qa-image-c',inactive='qa-image-d',foreign='qa-image-x',otherBusiness='qa-store-image-2';
test.before(async()=>{
 env=await initializeTestEnvironment({projectId:process.env.VECONI_EMULATOR_PROJECT_ID||'adi-festa-variations-test',firestore:{rules:fs.readFileSync('firestore.rules','utf8')},storage:{rules:fs.readFileSync('storage.rules','utf8')}});
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();
  await setDoc(doc(db,'businesses',business),{active:true,legacyAccessDisabled:true,ownerId:'qa-img-owner'});
  await setDoc(doc(db,'businesses',otherBusiness),{active:true,legacyAccessDisabled:true,ownerId:'qa-img-owner-2'});
  for(const id of ['qa-img-owner','qa-img-manager'])await setDoc(doc(db,'businesses',business,'members',id),{status:'active',role:id.endsWith('owner')?'owner':'manager',spaceAccess:'selected',allowedSpaceIds:[space],permissions:{'products.edit':true}});
  await setDoc(doc(db,'businesses',otherBusiness,'members','qa-img-owner-2'),{status:'active',role:'owner'});
  for(const id of [space,other])await setDoc(doc(db,'financialSpaces',id),{businessId:business,linkedBusinessId:business,active:true,capabilities:{products:true}});
  await setDoc(doc(db,'financialSpaces',noProducts),{businessId:business,linkedBusinessId:business,active:true,capabilities:{products:false}});
  await setDoc(doc(db,'financialSpaces',inactive),{businessId:business,linkedBusinessId:business,active:false,capabilities:{products:true}});
  await setDoc(doc(db,'financialSpaces',foreign),{businessId:otherBusiness,linkedBusinessId:otherBusiness,active:true,capabilities:{products:true}});
 });
});
test.after(async()=>env?.cleanup());
const n=()=>`${Date.now()}${Math.random().toString(36).slice(2,8)}`;
const path=(id,slot='banner',ext='webp',b=business)=>`businesses/${b}/catalog/spaces/${id}/${slot}/main-${n()}.${ext}`;
const meta=(id,slot='banner',type='image/webp',b=business)=>({contentType:type,customMetadata:{businessId:b,spaceId:id,slot,entityType:'onlineStoreImage'}});
const bytes=new Uint8Array([1,2,3]);

test('proprietária envia logo, capa, banners e fotos da loja em WebP, JPG ou PNG e lê o link',async()=>{
 const owner=env.authenticatedContext('qa-img-owner').storage();
 for(const slot of ['logo','cover','banner','product'])for(const [ext,type] of [['webp','image/webp'],['jpg','image/jpeg'],['png','image/png']]){
  const asset=ref(owner,path(space,slot,ext));await assertSucceeds(uploadBytes(asset,bytes,meta(space,slot,type)));
  assert.equal((await getMetadata(asset)).customMetadata.slot,slot);
 }
 // Banner com duas imagens: dois envios seguidos; o outro Espaço da empresa também é dela.
 await assertSucceeds(uploadBytes(ref(owner,path(space)),bytes,meta(space)));
 await assertSucceeds(uploadBytes(ref(owner,path(other)),bytes,meta(other)));
 const asset=ref(owner,path(space));await uploadBytes(asset,bytes,meta(space));
 assert.match(await getDownloadURL(asset),/^http/);
});

test('imagens da loja: sem sobrescrever, só imagem, só metadados certos, só Espaço da empresa com produtos',async()=>{
 const owner=env.authenticatedContext('qa-img-owner').storage();
 const asset=ref(owner,path(space));await assertSucceeds(uploadBytes(asset,bytes,meta(space)));
 await assertFails(uploadBytes(asset,new Uint8Array([9]),meta(space)));
 await assertFails(uploadBytes(ref(owner,path(space,'banner','svg')),bytes,meta(space,'banner','image/svg+xml')));
 await assertFails(uploadBytes(ref(owner,path(space,'banner','gif')),bytes,meta(space,'banner','image/gif')));
 await assertFails(uploadBytes(ref(owner,path(space,'banner','webp')),new Uint8Array(3*1024*1024),meta(space)));
 await assertFails(uploadBytes(ref(owner,path(space,'banner')),bytes,meta(space,'logo')));
 await assertFails(uploadBytes(ref(owner,path(space,'produto')),bytes,meta(space,'produto')));
 await assertFails(uploadBytes(ref(owner,path(other)),bytes,meta(space)));
 await assertFails(uploadBytes(ref(owner,path(noProducts)),bytes,meta(noProducts)));
 await assertFails(uploadBytes(ref(owner,path(inactive)),bytes,meta(inactive)));
 await assertFails(uploadBytes(ref(owner,path(foreign)),bytes,meta(foreign)),'Espaço de outra empresa');
});

test('isolamento: equipe, outra empresa e visitantes não enviam nem leem imagens da loja',async()=>{
 const owner=env.authenticatedContext('qa-img-owner').storage();
 const asset=ref(owner,path(space));await assertSucceeds(uploadBytes(asset,bytes,meta(space)));
 const manager=env.authenticatedContext('qa-img-manager').storage(),stranger=env.authenticatedContext('qa-img-owner-2').storage();
 await assertFails(uploadBytes(ref(manager,path(space)),bytes,meta(space)),'a loja é configurada só pela proprietária');
 await assertFails(getMetadata(ref(manager,asset.fullPath)));
 await assertFails(uploadBytes(ref(stranger,path(space)),bytes,meta(space)),'dona de outra empresa');
 await assertFails(uploadBytes(ref(stranger,path(foreign,'banner','webp',business)),bytes,meta(foreign)));
 await assertFails(getMetadata(ref(stranger,asset.fullPath)));
 await assertFails(uploadBytes(ref(env.unauthenticatedContext().storage(),path(space)),bytes,meta(space)));
 await assertFails(getMetadata(ref(env.unauthenticatedContext().storage(),asset.fullPath)));
});

test('empresa inativa ou em reinício bloqueia o envio',async()=>{
 const owner=env.authenticatedContext('qa-img-owner').storage();
 await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'businesses',business),{active:false,legacyAccessDisabled:true,ownerId:'qa-img-owner'});});
 await assertFails(uploadBytes(ref(owner,path(space)),bytes,meta(space)));
 await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'businesses',business),{active:true,legacyAccessDisabled:true,ownerId:'qa-img-owner',workspaceReset:{status:'RUNNING'}});});
 await assertFails(uploadBytes(ref(owner,path(space)),bytes,meta(space)));
 await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'businesses',business),{active:true,legacyAccessDisabled:true,ownerId:'qa-img-owner'});});
 await assertSucceeds(uploadBytes(ref(owner,path(space)),bytes,meta(space)));
});
