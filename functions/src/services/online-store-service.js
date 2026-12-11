'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {HttpsError}=require('firebase-functions/v2/https');
const {assertWritable,validId}=require('./workspace-reset-policy');
const {computeAccess}=require('./subscription-service');
const Model=require('../shared/online-store');
const {readLayout,publicLayout,keepStudioBlocks}=require('./storefront-layout');
const {readStorePilot}=require('./store-pilot-grants');
const {loyaltyPlanAllows,projectPublishedOffers}=require('./online-loyalty-config');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail=(code,message)=>{throw new HttpsError(code,message)};
const storeId=spaceId=>`store_${hash(spaceId).slice(0,32)}`;
const serial=s=>s?.exists?{...s.data(),id:s.id}:null;
// Novo visual, acesso do consumidor e pontos só aparecem na loja de empresas liberadas, a partir da próxima publicação.
// Sem liberação, a loja publicada fica idêntica à atual (layout 1 ou nenhum).
// Template, seções, categorias da loja e fotos (motor de templates): só com a liberação "templates".
const TEMPLATE_KEYS=['theme','sections','collections','photos'];
const withoutTemplate=layout=>{const out={...layout};for(const k of TEMPLATE_KEYS)delete out[k];return out;};
function publicStorefront(layout,pilot,loyaltyCampaignId){
  const loyalty=pilot.onlineLoyalty===true&&!!loyaltyCampaignId;
  if(!pilot.storefront)return layout&&layout.version!==2?{storefrontLayout:publicLayout(layout)}:{};
  // Sem a liberação, a loja publica os banners universais de sempre; o template guardado volta quando religar.
  if(layout?.version===2&&pilot.templates!==true)layout=withoutTemplate(layout);
  return {...(layout?{storefrontLayout:publicLayout(layout,{loyalty})}:{}),
    storefrontPilot:{visual:2,consumerAccess:pilot.consumerAccess===true,onlineLoyalty:loyalty}};
}
function onlineStoreService(db){
  const liveMatches=(c,store,catalog)=>!!store&&!!catalog&&store.kind==='space_store'&&
    store.businessId===c.businessId&&store.spaceId===c.spaceId&&store.workspaceGeneration===c.workspaceGeneration&&
    catalog.schemaVersion===6&&catalog.catalogType==='space_store'&&
    catalog.businessId===c.businessId&&catalog.spaceId===c.spaceId&&
    catalog.workspaceGeneration===c.workspaceGeneration;
  const bindingMatches=(c,binding)=>binding?.businessId===c.businessId&&binding.spaceId===c.spaceId&&
    binding.storeId===c.ref.id&&binding.workspaceGeneration===c.workspaceGeneration&&binding.status==='completed';

  async function updateAvailability(tx,c,existing,catalogRef,catalog,active){
    const binding=(await tx.get(db.doc(`catalogStoreBindings/${existing.publicToken}`))).data();
    if(!liveMatches(c,existing,catalog)||!bindingMatches(c,binding)||existing.v2Enabled!==true||
      catalog.legacyStoreRetired||!Array.isArray(catalog.items)||
      catalog.visitId!==c.ref.id||catalog.catalogToken!==existing.publicToken)
      fail('failed-precondition','Não foi possível verificar a última publicação desta loja.');
    const acceptingOrders=active&&existing.checkoutEnabled===true&&catalog.checkoutEnabled===true;
    if(existing.published===active&&catalog.active===active&&catalog.catalogVisible===active&&catalog.acceptingOrders===acceptingOrders)
      return {store:existing,replayed:true};
    const updatedAt=new Date().toISOString(),revision=(existing.revision||0)+1;
    const state={published:active,revision,updatedAt,actorUid:c.uid};
    tx.update(c.ref,state);
    tx.update(catalogRef,{active,catalogVisible:active,acceptingOrders,revision,updatedAt});
    return {store:{...existing,...state},replayed:false};
  }
  function reception(c,store,catalog){
    const settings=catalog?.publicSettings||catalog;
    const published=store?.v2Enabled===true&&store?.published===true,
      valid=liveMatches(c,store,catalog)&&catalog.active===true&&catalog.catalogVisible===true,
      delivery=settings?.pickupEnabled===true||settings?.deliveryEnabled===true,
      payments=Array.isArray(settings?.paymentMethods)&&settings.paymentMethods.length>0,
      sales=c.space.capabilities?.sales===true,
      enabled=published&&valid&&sales&&delivery&&payments&&store.checkoutEnabled===true&&catalog.acceptingOrders===true;
    return {enabled,canEnable:published&&valid&&sales&&delivery&&payments,
      reason:!published?'not_published':!valid?'publication_required':!sales?'sales_disabled':
        !delivery?'delivery_required':!payments?'payment_required':enabled?'receiving':'paused'};
  }
  async function context(tx,request,{write=false,ownerOnly=false}={}){
    const {businessId,spaceId,workspaceGeneration=0}=request.data||{},uid=request.auth?.uid;
    if(!uid)fail('unauthenticated','Entre na sua conta.');validId(businessId,'Empresa');validId(spaceId,'Espaço');
    if(['all','all_spaces'].includes(spaceId))fail('invalid-argument','Escolha um espaço específico.');
    const root=db.doc(`businesses/${businessId}`),[b,m,p,s]=await Promise.all([tx.get(root),tx.get(root.collection('members').doc(uid)),tx.get(db.doc(`users/${uid}`)),tx.get(db.doc(`financialSpaces/${spaceId}`))]);
    const business=b.data(),space=s.data(),profile=p.data(),member=m.data()||(!business?.legacyAccessDisabled&&profile?.businessId===businessId&&profile?.active?{...profile,status:'active',spaceAccess:'all'}:null);
    if(!business?.active||member?.status!=='active'||ownerOnly&&member.role!=='owner')fail('permission-denied','Somente o proprietário pode configurar esta loja.');
    if(member.role!=='owner'&&(!member.permissions?.['products.edit']||member.spaceAccess!=='all'&&!(member.allowedSpaceIds||[]).includes(spaceId)))fail('permission-denied','Sem acesso à loja deste espaço.');
    if(!space||space.active===false||(space.businessId||space.linkedBusinessId)!==businessId||space.businessId&&space.linkedBusinessId&&space.businessId!==space.linkedBusinessId||space.capabilities?.products!==true)fail('permission-denied','Espaço não autorizado para catálogo.');
    if(write){assertWritable(business,workspaceGeneration);const access=computeAccess(business.subscription||{});if(!access.canMutate||!access.unlimited&&!access.features?.onlineOrders)fail('permission-denied','Loja online exige plano Gestão ativo.');}
    return {businessId,spaceId,uid,root,business,space,member,workspaceGeneration,ref:root.collection('onlineStores').doc(storeId(spaceId))};
  }
  async function load(request){
    return db.runTransaction(async tx=>{
      const c=await context(tx,request),store=serial(await tx.get(c.ref));
      const productDocs=await tx.get(c.root.collection('products').limit(1001));
      if(productDocs.size>1000)fail('resource-exhausted','Este catálogo exige paginação antes de editar; nenhum produto foi omitido.');
      const products=productDocs.docs.map(serial).filter(p=>Model.allows(p,c.spaceId)).map(p=>Model.product(p));
      let orders=[];
      if(c.member.role==='owner'||c.member.permissions?.['sales.viewAll']===true){const current=await tx.get(c.root.collection('catalogOrders').where('spaceId','==',c.spaceId).limit(101));if(current.size>100)fail('resource-exhausted','Paginação de pedidos necessária.');orders.push(...current.docs.map(serial).filter(o=>o.source==='online_store').map(orderSummary));}
      const catalog=store?.publicToken?(await tx.get(db.doc(`publicCatalogs/${store.publicToken}`))).data():null;
      const pilot=(await readStorePilot(db,c.businessId,c.business.workspaceGeneration??0,tx)).features;
      return {store,products,orders,owner:c.member.role==='owner',phase:2,pilot,checkoutEnabled:store?.checkoutEnabled===true,orderReception:reception(c,store,catalog)};
    });
  }
  const orderSummary=o=>({id:o.id,publicOrderNumber:o.publicOrderNumber||'',total:Number(o.total||0),orderStatus:o.orderStatus||'',spaceId:o.spaceId||null});
  async function save(request){
    const input=request.data||{},action=input.action||'save';
    if(action==='layout_support')return db.runTransaction(async tx=>{
      const c=await context(tx,request,{ownerOnly:true});
      // Empresas liberadas no painel master usam os banners universais (layout 2); as demais seguem no 1.
      const pilot=(await readStorePilot(db,c.businessId,c.business.workspaceGeneration??0,tx)).features;
      return {storefrontLayoutVersion:pilot.bannerEditor?2:1};
    });
    if(!['save','publish','activate','set_order_reception'].includes(action))fail('invalid-argument','Ação inválida.');
    const token=randomBytes(24).toString('hex');
    return db.runTransaction(async tx=>{
      const c=await context(tx,request,{write:true,ownerOnly:true}),existing=serial(await tx.get(c.ref));
      const pilot=(await readStorePilot(db,c.businessId,c.workspaceGeneration,tx)).features;
      if(action==='set_order_reception'){
        if(input.confirmed!==true||typeof input.enabled!=='boolean')fail('failed-precondition','Confirme o recebimento de pedidos somente neste espaço.');
        if(!existing?.publicToken)fail('failed-precondition','Publique a loja deste espaço antes de receber pedidos.');
        const catalogRef=db.doc(`publicCatalogs/${existing.publicToken}`),bindingRef=db.doc(`catalogStoreBindings/${existing.publicToken}`),
          [publicDoc,bindingDoc]=await Promise.all([tx.get(catalogRef),tx.get(bindingRef)]),catalog=publicDoc.data(),binding=bindingDoc.data(),
          current=reception(c,existing,catalog),enabled=input.enabled;
        if(!liveMatches(c,existing,catalog)||!bindingMatches(c,binding))
          fail('failed-precondition','Atualize a publicação deste espaço antes de alterar os pedidos.');
        if(enabled&&!current.canEnable)fail('failed-precondition',{
          not_published:'Publique a loja deste espaço antes de receber pedidos.',
          publication_required:'Atualize a publicação deste espaço antes de receber pedidos.',
          sales_disabled:'Este espaço não está habilitado para vendas.',
          delivery_required:'Ative entrega ou retirada antes de receber pedidos.',
          payment_required:'Configure uma preferência de pagamento antes de receber pedidos.'
        }[current.reason]||'A loja não pode receber pedidos agora.');
        // A lost response / double click replays the same desired state. An old
        // request cannot reactivate a store paused later: revision still fences it.
        const coherent=existing.checkoutEnabled===enabled&&existing.catalogSettings?.checkoutEnabled===enabled&&
          catalog.acceptingOrders===enabled&&catalog.checkoutEnabled===enabled&&
          catalog.publicSettings?.checkoutEnabled===enabled&&catalog.status===(enabled?'active':'paused');
        if(coherent)return {store:existing,orderReception:current,replayed:true};
        if((existing.revision||0)!==Number(input.revision))fail('aborted','A loja foi alterada em outro aparelho. Recarregue antes de alterar os pedidos.');
        const timestamp=new Date().toISOString(),revision=(existing.revision||0)+1,
          store={...existing,checkoutEnabled:enabled,catalogSettings:{...existing.catalogSettings,checkoutEnabled:enabled},
            checkoutUpdatedAt:timestamp,checkoutUpdatedByUid:c.uid,revision,actorUid:c.uid,updatedAt:timestamp};
        tx.update(c.ref,{checkoutEnabled:enabled,'catalogSettings.checkoutEnabled':enabled,
          checkoutUpdatedAt:timestamp,checkoutUpdatedByUid:c.uid,revision,actorUid:c.uid,updatedAt:timestamp});
        // Do not republish a draft or touch products, prices, stock, reservations,
        // orders, aliases or any other store. These two updates commit atomically.
        tx.update(catalogRef,{acceptingOrders:enabled,checkoutEnabled:enabled,
          'publicSettings.checkoutEnabled':enabled,status:enabled?'active':'paused',revision,updatedAt:timestamp});
        return {store,orderReception:reception(c,store,{...catalog,acceptingOrders:enabled}),replayed:false};
      }
      if(['activate','publish'].includes(action)&&input.confirmed!==true)fail('failed-precondition','Confirme a ativação da Loja Online V2 neste espaço.');
      if(!existing&&!['save','activate'].includes(action))fail('failed-precondition','O proprietário deve ativar a Loja Online V2 explicitamente neste espaço.');
      if(existing&&existing.v2Enabled!==true&&!['save','activate','publish'].includes(action))fail('failed-precondition','Loja Online V2 não ativada neste espaço.');
      if((existing?.revision||0)!==Number(input.revision||0))fail('aborted','A loja foi alterada em outro aparelho. Recarregue antes de salvar.');
      if(action==='publish'&&(input.published===false||existing.published!==true)){
        // Both panels send publish:true when reopening a paused store. A first
        // publication has no snapshot, while a resume reuses the bound snapshot.
        const catalogRef=existing.publicToken?db.doc(`publicCatalogs/${existing.publicToken}`):null;
        const catalog=catalogRef?(await tx.get(catalogRef)).data():null;
        const wasPublished=Array.isArray(existing.publishedProductIds)||
          (catalogRef&&!catalog&&(await tx.get(db.doc(`catalogStoreBindings/${existing.publicToken}`))).exists);
        if(input.published===false||catalog||wasPublished){
          if(!catalogRef||!catalog)fail('failed-precondition','Não foi possível verificar a última publicação desta loja.');
          return updateAvailability(tx,c,existing,catalogRef,catalog,input.published!==false);
        }
      }
      let settings,slug;
      try{settings=Model.settings(input.settings||existing?.catalogSettings);slug=Model.slug(input.slug||existing?.slug);}catch(e){fail('invalid-argument',e.message);}
      if(!settings.publicName)fail('invalid-argument','Informe o nome público da loja.');
      if(settings.checkoutEnabled&&!settings.pickupEnabled&&!settings.deliveryEnabled)fail('invalid-argument','Ative entrega ou retirada antes de receber pedidos.');
      if(action==='save'&&existing&&settings.checkoutEnabled!==existing.checkoutEnabled)
        fail('failed-precondition','Use o controle de recebimento de pedidos ou confirme uma nova publicação.');
      const slugRef=db.doc(`publicCatalogSlugs/${slug}`),slugDoc=await tx.get(slugRef);
      if(slugDoc.exists&&(slugDoc.data().businessId!==c.businessId||slugDoc.data().storeId!==c.ref.id))fail('already-exists','Esse link já pertence a outra loja.');
      let ids=input.productIds||existing?.selectedProductIds||[];
      if(!Array.isArray(ids)||ids.length>400||new Set(ids).size!==ids.length)fail('invalid-argument','Seleção inválida ou acima de 400 itens.');
      const products=[];for(const id of ids){validId(id,'Produto');const p=serial(await tx.get(c.root.collection('products').doc(id)));if(!Model.allows(p,c.spaceId))fail('failed-precondition','Há produto publicado fora do espaço escolhido ou indisponível. Revise a seleção deste espaço.');products.push(p);}
      const variantDocs=await tx.get(c.root.collection('productVariants').limit(1001));if(variantDocs.size>1000)fail('resource-exhausted','Variações exigem paginação antes de publicar.');
      const variants=variantDocs.docs.map(serial),timestamp=new Date().toISOString();
      const presentation=existing?.presentation||{products:{},categories:[],banners:[]};
      if(Object.hasOwn(input.presentation||{},'storefrontLayout')){
        const legacyImages=new Set((presentation.banners||[]).map(b=>b.imageUrl).filter(Boolean));
        if(existing?.catalogSettings?.bannerUrl)legacyImages.add(existing.catalogSettings.bannerUrl);
        const prior=presentation.storefrontLayout;
        let next=readLayout(input.presentation.storefrontLayout,c,legacyImages,{productIds:new Set(ids)});
        // App anterior à V242.30 (sem a marca layoutBlocks): não apaga blocos e ajustes do editor por blocos.
        if(input.layoutBlocks!==1)next=keepStudioBlocks(prior,next,{productIds:new Set(ids)});
        // Sem a liberação de templates, o painel de antes não mexe no template guardado: ele fica como estava.
        if(next.version===2&&pilot.templates!==true){
          const kept=prior?.version===2?prior:presentation.storefrontLayoutV2||{};
          next=withoutTemplate(next);for(const k of TEMPLATE_KEYS)if(kept[k]!==undefined)next[k]=kept[k];
        }
        // Sem o editor novo liberado (tela antiga ou piloto desligado), banners universais ficam só guardados, nunca na loja.
        if(next.version===2&&!pilot.bannerEditor)presentation.storefrontLayoutV2=next;
        else {
          // Trocar de versão guarda a anterior: desligar o piloto volta ao visual de antes e religar recupera os banners novos.
          if(prior&&prior.version!==next.version)presentation[prior.version===2?'storefrontLayoutV2':'storefrontLayoutV1']=prior;
          presentation.storefrontLayout=next;
        }
      }
      if(input.presentation){for(const id of ids){const p=input.presentation.products?.[id]||{};presentation.products[id]={...presentation.products[id],featured:p.featured===true,bestseller:p.bestseller===true,order:Math.max(0,Number(p.order)||0),category:String(p.category||'').slice(0,100)};}}
      if(Array.isArray(input.presentation?.categories)){
        const previous=new Map((presentation.categories||[]).map(c=>[c.internalName,c]));
        for(const category of input.presentation.categories.slice(0,100)){const name=String(category.internalName||'').trim().slice(0,100);if(name)previous.set(name,{...previous.get(name),internalName:name,publicName:String(category.publicName||name).slice(0,100),active:category.active!==false,order:Math.max(0,Number(category.order)||0)});}
        presentation.categories=[...previous.values()];
      }
      const store={...existing,v2Enabled:existing?.v2Enabled===true||action==='activate'||action==='publish',activation:existing?.activation||((action==='activate'||action==='publish')?{confirmedBy:c.uid,confirmedAt:timestamp,mode:'manual_space_activation'}:null),id:c.ref.id,kind:'space_store',schemaVersion:2,businessId:c.businessId,spaceId:c.spaceId,publicToken:existing?.publicToken||token,slug,catalogSettings:settings,presentation,selectedProductIds:ids,revision:(existing?.revision||0)+1,workspaceGeneration:c.workspaceGeneration,actorUid:c.uid,createdAt:existing?.createdAt||timestamp,updatedAt:timestamp,published:existing?.published||false,checkoutEnabled:settings.checkoutEnabled};
      // Keep the LIVE selection independent of an unpublished draft. Compatibility
      // reads are scoped to this existing V2 public token, never to legacy catalogs.
      if(action==='publish')store.publishedProductIds=ids;
      else if(existing?.publicToken&&!Array.isArray(existing.publishedProductIds)){
        const live=(await tx.get(db.doc(`publicCatalogs/${existing.publicToken}`))).data();
        if(liveMatches(c,existing,live)&&Array.isArray(live.items))
          store.publishedProductIds=[...new Set(live.items.map(item=>item.productId))];
      }
      if(action==='publish')store.published=input.published!==false;
      if(Buffer.byteLength(JSON.stringify(store),'utf8')>850000)fail('resource-exhausted','Esta loja excede o limite seguro de configuração. Nada foi truncado; reduza a publicação ou use paginação.');
      const items=action==='publish'?products.map(p=>Model.product(p,variants,presentation)).sort((a,b)=>a.displayOrder-b.displayOrder):null;
      // Preço em pontos só vai para a loja de empresa com os resgates liberados no painel master.
      const loyaltyCampaignId=items&&pilot.onlineLoyalty===true&&c.space.capabilities?.sales===true&&loyaltyPlanAllows(c.business)
        ?await projectPublishedOffers(tx,c.root,c,items,products,variants):null;
      // All reads precede writes. Only V2 aliases are retained.
      tx.set(c.ref,store);
      tx.set(slugRef,{businessId:c.businessId,storeId:c.ref.id,catalogToken:store.publicToken,workspaceGeneration:c.workspaceGeneration});
      if(action==='publish'){
        tx.set(db.doc(`catalogStoreBindings/${store.publicToken}`),{businessId:c.businessId,spaceId:c.spaceId,storeId:c.ref.id,workspaceGeneration:c.workspaceGeneration,status:'completed'},{merge:true});
        // Layout publicado: novo visual com editor liberado prefere os banners universais; sem o novo visual, o layout 1
        // guardado (ou nenhum, e os banners antigos voltam). Nada guardado é apagado.
        const saved=presentation.storefrontLayout;
        const live=pilot.storefront?(pilot.bannerEditor&&saved?.version!==2&&presentation.storefrontLayoutV2||saved||null)
          :(saved?.version===2?presentation.storefrontLayoutV1||null:saved||null);
        const publicPresentation=Model.publicPresentation(presentation);
        if(live)publicPresentation.banners=[];
        else if(settings.bannerUrl)publicPresentation.banners.unshift({id:'store-brand-banner',title:settings.publicName,subtitle:settings.welcomeText,imageUrl:settings.bannerUrl,active:true,order:-1});
        tx.set(db.doc(`publicCatalogs/${store.publicToken}`),{catalogToken:store.publicToken,documentId:store.publicToken,schemaVersion:6,catalogType:'space_store',businessId:c.businessId,spaceId:c.spaceId,visitId:store.id,publicName:settings.publicName,...settings,publicSettings:settings,items,...publicPresentation,...(loyaltyCampaignId?{loyaltyCampaignId}:{}),...publicStorefront(live,pilot,loyaltyCampaignId),active:store.published,catalogVisible:store.published,acceptingOrders:store.published&&store.checkoutEnabled,serviceModes:[...(settings.pickupEnabled?[{id:'pickup',type:'pickup',label:'Retirada',active:true}]:[]),...(settings.deliveryEnabled?[{id:'delivery',type:'delivery',label:'Entrega',active:true}]:[])],closedBehavior:'view_only',status:store.checkoutEnabled?'active':'paused',workspaceGeneration:c.workspaceGeneration,revision:store.revision,updatedAt:timestamp});
      }
      return {store,replayed:false};
    });
  }
  return {load,save};
}
module.exports={onlineStoreService,storeId};
