'use strict';

const {createHash,randomUUID}=require('node:crypto');
const {HttpsError}=require('firebase-functions/v2/https');
const Campaigns=require('../shared/engagement-domain')({}).campaigns;
const Model=require('../shared/online-store');
const Permissions=require('../shared/permission-policy');
const {assertWritable,belongsToWorkspace,validId}=require('./workspace-reset-policy');
const {readStorePilot}=require('./store-pilot-grants');
const {computeAccess}=require('./subscription-service');

const fail=(code,message)=>{throw new HttpsError(code,message);};
// The settings document itself is never written. These subcollections have
// no browser access and remain in the existing recursive workspace reset.
const loyaltyRoot=root=>root.collection('settings').doc('onlineLoyalty');
const configRef=root=>loyaltyRoot(root).collection('server').doc('config');
const offerKey=(productId,variantId)=>JSON.stringify([productId,variantId??null]);
const offerRef=(root,productId,variantId)=>loyaltyRoot(root).collection('offers')
  .doc(createHash('sha256').update(offerKey(productId,variantId)).digest('hex'));
const validPoints=value=>Number.isSafeInteger(value)&&value>0;
const validRecordId=value=>typeof value==='string'&&/^[-A-Za-z0-9_]{3,128}$/.test(value);
const TABLE_LIMIT=50;

function offerSnapshot(data){
  if(!validPoints(data?.unitPoints)||!validRecordId(data.revision))return null;
  return {unitPoints:data.unitPoints,revision:data.revision};
}

function currentOfferRecord(data,{productId,variantId,workspaceGeneration}){
  if(data?.productId!==productId||data.variantId!==(variantId??null)||data.workspaceGeneration!==workspaceGeneration)return null;
  if(!validRecordId(data.revision)||data.unitPoints!==null&&!validPoints(data.unitPoints))return null;
  return data;
}

function currentOffer(data,target){
  return offerSnapshot(currentOfferRecord(data,target));
}

const recordMatches=(data,{businessId,workspaceGeneration})=>!!data&&
  (data.businessId==null||data.businessId===businessId)&&(data.workspaceGeneration??0)===workspaceGeneration;
const stockProduct=p=>Model.active(p)&&p.itemKind!=='service'&&p.productType!=='recurring'&&
  !p.semControleEstoque&&p.controlaEstoque!==false;
const stockVariant=(variant,productId)=>Model.active(variant)&&variant.parentProductId===productId&&variant.catalogVisible!==false;
function canEditProductScope(product,allSpaces,scopes){
  const ownedSpaces=Array.isArray(product.allowedSpaceIds)?product.allowedSpaceIds:[];
  return allSpaces||(['single_space','selected_spaces'].includes(product.spaceAccessMode)&&ownedSpaces.length>0&&
    (!product.defaultSpaceId||ownedSpaces.includes(product.defaultSpaceId))&&ownedSpaces.every(spaceId=>scopes.includes(spaceId)));
}

function eligibleTarget(product,productId,variant,variantId){
  return stockProduct(product)&&(product.productType==='variable')===(variantId!=null)&&
    (variantId==null||stockVariant(variant,productId));
}

function onlineSalesSpace(space,{businessId,workspaceGeneration}){
  return belongsToWorkspace(space,businessId)&&space.active!==false&&space.status!=='archived'&&
    (space.workspaceGeneration===undefined||space.workspaceGeneration===workspaceGeneration)&&
    space.capabilities?.products===true&&space.capabilities?.sales===true;
}

function loyaltyPlanAllows(business){
  const access=computeAccess(business?.subscription||{});
  return access.canMutate&&(access.unlimited||access.features?.onlineOrders===true&&access.features?.advancedCampaigns===true);
}

async function activeCampaign(tx,root,context,id){
  if(!validRecordId(id))return null;
  const data=(await tx.get(root.collection('campaigns').doc(id))).data();
  if(!recordMatches(data,context)||!Model.active(data)||data.spaceId!=null&&
    (!validRecordId(data.spaceId)||context.spaceId&&context.spaceId!==data.spaceId))return null;
  try{
    const campaign=Campaigns.normalizeCampaign(data);
    if(campaign.type!=='points'||campaign.published!==true||Campaigns.campaignStatus(campaign)!=='active')return null;
  }catch{
    return null;
  }
  return {id,data};
}

async function configuredCampaign(tx,root,context){
  const config=(await tx.get(configRef(root))).data();
  if(config?.workspaceGeneration!==context.workspaceGeneration)return null;
  return activeCampaign(tx,root,context,config.campaignId);
}

async function projectPublishedOffers(tx,root,context,items,products,variants){
  const campaign=await configuredCampaign(tx,root,context);
  if(!campaign)return null;
  const byProduct=new Map(products.map(product=>[product.id,product]));
  const byVariant=new Map(variants.map(variant=>[variant.id,variant]));
  const targets=[];
  for(const item of items){
    const product=byProduct.get(item.productId);
    if(item.active!==true||!recordMatches(product,context)||!stockProduct(product))continue;
    if(item.productType==='variable'){
      for(const variant of item.variants){
        const source=byVariant.get(variant.variantId);
        if(recordMatches(source,context)&&stockVariant(source,product.id)){
          targets.push({item:variant,productId:product.id,variantId:variant.variantId});
        }
      }
    }else{
      targets.push({item,productId:product.id,variantId:null});
    }
  }
  // The caller already bounds the number of selected products and variants.
  // Read only offers for products that will actually be published.
  for(let offset=0;offset<targets.length;offset+=200){
    const page=targets.slice(offset,offset+200);
    const docs=await tx.getAll(...page.map(({productId,variantId})=>offerRef(root,productId,variantId)));
    for(const [index,{item,productId,variantId}] of page.entries()){
      const offer=currentOffer(docs[index].data(),{productId,variantId,workspaceGeneration:context.workspaceGeneration});
      if(offer)item.onlineLoyaltyOffer=offer;
    }
  }
  return campaign.id;
}

function tableTargets(items,write){
  if(!Array.isArray(items)||!items.length||items.length>TABLE_LIMIT)
    fail('invalid-argument',`Envie de 1 a ${TABLE_LIMIT} produtos ou variações por vez.`);
  const seen=new Set();
  return items.map(row=>{
    const productId=validId(row?.productId,'Produto');
    const variantId=row.variantId==null?null:validId(row.variantId,'Variação');
    const key=offerKey(productId,variantId);
    if(seen.has(key))fail('invalid-argument','O lote contém produto ou variação repetida.');
    seen.add(key);
    const {unitPoints,expectedRevision}=row;
    if(write){
      if(unitPoints!==null&&!validPoints(unitPoints))fail('invalid-argument','Informe pontos inteiros positivos ou deixe o preço em branco.');
      if(expectedRevision!==null)validId(expectedRevision,'Revisão do preço em pontos');
    }
    return {productId,variantId,unitPoints,expectedRevision};
  });
}

async function processTable(tx,root,c,{targets,write,planAllows,allSpaces,scopes}){
  const entries=targets.map(target=>({
    ...target,
    productRef:root.collection('products').doc(target.productId),
    variantRef:target.variantId?root.collection('productVariants').doc(target.variantId):null,
    ref:offerRef(root,target.productId,target.variantId)
  }));
  const refs=new Map();
  for(const entry of entries)for(const ref of [entry.productRef,entry.variantRef,entry.ref]){
    if(ref)refs.set(ref.path,ref);
  }
  const byPath=new Map((await tx.getAll(...refs.values())).map(snapshot=>[snapshot.ref.path,snapshot.data()]));
  const updates=[];
  const result=entries.map(entry=>{
    const {productId,variantId,unitPoints,expectedRevision,productRef,variantRef,ref}=entry;
    const product=byPath.get(productRef.path),variant=byPath.get(variantRef?.path);
    const visible=recordMatches(product,c)&&Model.allows(product,c.spaceId)&&
      (!variantRef||recordMatches(variant,c)&&variant.parentProductId===productId);
    const eligible=visible&&eligibleTarget(product,productId,variant,variantId);
    const scoped=visible&&canEditProductScope(product,allSpaces,scopes);
    if(write&&!visible)fail('failed-precondition','Um produto ou variação deixou de estar disponível neste Espaço. Atualize a lista.');
    if(write&&!scoped)fail('permission-denied','É necessário acesso a todos os Espaços do produto compartilhado.');
    if(!eligible){
      if(write)fail('failed-precondition','Um item já não é um produto físico com estoque ou uma variação resgatável. Atualize a lista.');
      return {productId,variantId,offer:null,revision:null,editable:false};
    }
    const previous=currentOfferRecord(byPath.get(ref.path),{...c,productId,variantId});
    if(write&&(previous?.revision??null)!==expectedRevision)
      fail('aborted','O preço em pontos mudou em outro aparelho. Atualize a lista e revise os valores antes de salvar.');
    let saved=previous;
    if(write&&(previous?.unitPoints??null)!==unitPoints){
      saved={productId,variantId,workspaceGeneration:c.workspaceGeneration,unitPoints,revision:randomUUID()};
      updates.push({ref,saved});
    }
    return {productId,variantId,offer:offerSnapshot(saved),revision:saved?.revision??null,editable:scoped&&planAllows};
  });
  for(const {ref,saved} of updates)tx.set(ref,saved);
  return result;
}

function onlineLoyaltyConfig(db){
  async function manage(request){
    const uid=request.auth?.uid;
    if(!uid)fail('unauthenticated','Entre na sua conta para gerenciar resgates.');
    const {action,businessId,workspaceGeneration=0,productId,variantId,campaignId,unitPoints,spaceId,items}=request.data||{};
    validId(businessId,'Empresa');
    if(!['get','setCampaign','setOffer','listOffers','setOffers'].includes(action))fail('invalid-argument','Ação de resgate inválida.');
    const tableAction=action==='listOffers'||action==='setOffers';
    const tableWrite=action==='setOffers';
    const targets=tableAction?tableTargets(items,tableWrite):null;
    if(tableAction){
      validId(spaceId,'Espaço');
      if(['all','all_spaces'].includes(spaceId))fail('invalid-argument','Escolha um Espaço para conferir os preços em pontos.');
    }
    const withProduct=action==='setOffer'||productId!=null;
    if(withProduct)validId(productId,'Produto');
    if(variantId!=null){
      if(!withProduct)fail('invalid-argument','Informe o produto da variação.');
      validId(variantId,'Variação');
    }
    if(action==='setCampaign'&&campaignId!==null)validId(campaignId,'Campanha');
    if(action==='setOffer'&&unitPoints!==null&&!validPoints(unitPoints))fail('invalid-argument','Informe um número inteiro positivo de pontos.');
    const root=db.doc(`businesses/${businessId}`);
    return db.runTransaction(async tx=>{
      const [businessDoc,profileDoc,memberDoc]=await Promise.all([
        tx.get(root),tx.get(db.doc(`users/${uid}`)),tx.get(root.collection('members').doc(uid))
      ]);
      const business=businessDoc.data(),profile=profileDoc.data(),member=memberDoc.data();
      if(profile?.active!==true||profile.businessId!==businessId||member&&member.status!=='active'||
        !member&&business?.legacyAccessDisabled===true)fail('permission-denied','Vínculo ativo com a empresa é obrigatório.');
      assertWritable(business,workspaceGeneration);
      const owner=business.ownerId===uid&&(member?.role??profile.role)==='owner';
      if(member?.role==='owner'&&!owner)fail('permission-denied','Vínculo do proprietário não confirmado.');
      const allSpaces=owner||member?.spaceAccess==='all';
      const scopes=Array.isArray(member?.allowedSpaceIds)?member.allowedSpaceIds:[];
      const canManage=owner||!!member&&Permissions.has(member,'settings.manage');
      const canEditProduct=owner||!!member&&Permissions.has(member,'products.edit');
      if((action==='setCampaign'||action==='get'&&!withProduct)&&(!canManage||!allSpaces)||
        (withProduct||tableAction)&&!canEditProduct){
        fail('permission-denied','Seu perfil não pode gerenciar estes resgates.');
      }
      // Preços e campanha de resgate só com os resgates liberados no painel master, na geração atual.
      if(!(await readStorePilot(db,businessId,workspaceGeneration,tx)).features.onlineLoyalty)
        fail('failed-precondition','Os resgates em pontos não estão liberados para esta empresa.');
      const planAllows=loyaltyPlanAllows(business);
      if(!['get','listOffers'].includes(action)&&!planAllows)fail('permission-denied','O resgate na Loja Online requer um plano ativo com Pedidos Online e Campanhas Avançadas.');
      const settingsRef=configRef(root),settings=(await tx.get(settingsRef)).data();
      const savedCampaign=settings?.workspaceGeneration===workspaceGeneration&&validRecordId(settings.campaignId)?settings.campaignId:null;
      const c={businessId,workspaceGeneration};
      if(tableAction){
        const space=(await tx.get(db.doc(`financialSpaces/${spaceId}`))).data();
        if(!onlineSalesSpace(space,c)||!allSpaces&&!scopes.includes(spaceId))
          fail('permission-denied','Este Espaço não está disponível para gerenciar preços em pontos.');
        return {
          campaignId:allSpaces?savedCampaign:null,
          items:await processTable(tx,root,{...c,spaceId},{targets,write:tableWrite,planAllows,allSpaces,scopes})
        };
      }
      if(action==='setCampaign'){
        if(campaignId!==null){
          const campaign=await activeCampaign(tx,root,c,campaignId);
          if(!campaign)fail('failed-precondition','Selecione uma campanha de pontos ativa e publicada.');
          if(campaign.data.spaceId){
            const space=(await tx.get(db.doc(`financialSpaces/${campaign.data.spaceId}`))).data();
            if(!onlineSalesSpace(space,c))fail('failed-precondition','O espaço da campanha não pode receber pedidos.');
          }
        }
        if(savedCampaign!==campaignId)tx.set(settingsRef,{campaignId,workspaceGeneration});
        return {campaignId,offer:null};
      }
      if(!withProduct)return {campaignId:savedCampaign,offer:null};
      const refs=[root.collection('products').doc(productId),offerRef(root,productId,variantId)];
      if(variantId!=null)refs.push(root.collection('productVariants').doc(variantId));
      const [productDoc,offerDoc,variantDoc]=await Promise.all(refs.map(ref=>tx.get(ref)));
      const product=productDoc.data();
      if(!recordMatches(product,c))fail('not-found','Produto indisponível na empresa atual.');
      if(!canEditProductScope(product,allSpaces,scopes)){
        fail('permission-denied','É necessário acesso a todos os espaços deste produto.');
      }
      const variant=variantDoc?.data();
      if(variantId!=null&&(!recordMatches(variant,c)||variant.parentProductId!==productId)){
        fail('not-found','Variação indisponível no produto atual.');
      }
      const eligible=eligibleTarget(product,productId,variant,variantId);
      if(!eligible&&action==='setOffer'&&unitPoints!==null)fail('failed-precondition','Escolha um produto físico com controle de estoque ou uma variação ativa.');
      const visibleCampaign=allSpaces?savedCampaign:null;
      const previous=currentOffer(offerDoc.data(),{...c,productId,variantId});
      if(action==='get'||(previous?.unitPoints??null)===unitPoints)return {campaignId:visibleCampaign,offer:previous};
      const revision=randomUUID();
      tx.set(refs[1],{productId,variantId:variantId??null,workspaceGeneration,unitPoints,revision});
      return {campaignId:visibleCampaign,offer:offerSnapshot({unitPoints,revision})};
    });
  }
  return {manage};
}

module.exports={onlineLoyaltyConfig,configuredCampaign,loyaltyPlanAllows,offerSnapshot,projectPublishedOffers};
