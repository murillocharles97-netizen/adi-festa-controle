'use strict';

const {createHash,randomUUID}=require('node:crypto');
const {HttpsError}=require('firebase-functions/v2/https');
const Campaigns=require('../shared/engagement-domain')({}).campaigns;
const Model=require('../shared/online-store');
const Permissions=require('../shared/permission-policy');
const {assertWritable,belongsToWorkspace,validId}=require('./workspace-reset-policy');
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

function offerSnapshot(data){
  if(!validPoints(data?.unitPoints)||!validRecordId(data.revision))return null;
  return {unitPoints:data.unitPoints,revision:data.revision};
}

function currentOffer(data,{productId,variantId,workspaceGeneration}){
  if(data?.productId!==productId||data.variantId!==(variantId??null)||data.workspaceGeneration!==workspaceGeneration)return null;
  return offerSnapshot(data);
}

const recordMatches=(data,{businessId,workspaceGeneration})=>!!data&&
  (data.businessId==null||data.businessId===businessId)&&(data.workspaceGeneration??0)===workspaceGeneration;
const stockProduct=p=>Model.active(p)&&p.itemKind!=='service'&&p.productType!=='recurring'&&
  !p.semControleEstoque&&p.controlaEstoque!==false;
const stockVariant=(variant,productId)=>Model.active(variant)&&variant.parentProductId===productId&&variant.catalogVisible!==false;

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

function onlineLoyaltyConfig(db){
  async function manage(request){
    const uid=request.auth?.uid;
    if(!uid)fail('unauthenticated','Entre na sua conta para gerenciar resgates.');
    const {action,businessId,workspaceGeneration=0,productId,variantId,campaignId,unitPoints}=request.data||{};
    validId(businessId,'Empresa');
    if(!['get','setCampaign','setOffer'].includes(action))fail('invalid-argument','Ação de resgate inválida.');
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
      const canManage=owner||!!member&&Permissions.has(member,'settings.manage');
      const canEditProduct=owner||!!member&&Permissions.has(member,'products.edit');
      if((action==='setCampaign'||action==='get'&&!withProduct)&&(!canManage||!allSpaces)||
        withProduct&&!canEditProduct){
        fail('permission-denied','Seu perfil não pode gerenciar estes resgates.');
      }
      if(action!=='get'&&!loyaltyPlanAllows(business))fail('permission-denied','O resgate na Loja Online requer um plano ativo com Pedidos Online e Campanhas Avançadas.');
      const settingsRef=configRef(root),settings=(await tx.get(settingsRef)).data();
      const savedCampaign=settings?.workspaceGeneration===workspaceGeneration&&validRecordId(settings.campaignId)?settings.campaignId:null;
      const c={businessId,workspaceGeneration};
      if(action==='setCampaign'){
        if(campaignId!==null){
          const campaign=await activeCampaign(tx,root,c,campaignId);
          if(!campaign)fail('failed-precondition','Selecione uma campanha de pontos ativa e publicada.');
          if(campaign.data.spaceId){
            const space=(await tx.get(db.doc(`financialSpaces/${campaign.data.spaceId}`))).data();
            if(!belongsToWorkspace(space,businessId)||space.active===false||
              space.workspaceGeneration!==undefined&&space.workspaceGeneration!==workspaceGeneration||space.capabilities?.products!==true||
              space.capabilities?.sales!==true)fail('failed-precondition','O espaço da campanha não pode receber pedidos.');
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
      const ownedSpaces=Array.isArray(product.allowedSpaceIds)?product.allowedSpaceIds:[];
      const scopes=Array.isArray(member?.allowedSpaceIds)?member.allowedSpaceIds:[];
      if(!allSpaces&&(!['single_space','selected_spaces'].includes(product.spaceAccessMode)||!ownedSpaces.length||
        product.defaultSpaceId&&!ownedSpaces.includes(product.defaultSpaceId)||ownedSpaces.some(spaceId=>!scopes.includes(spaceId)))){
        fail('permission-denied','É necessário acesso a todos os espaços deste produto.');
      }
      const variant=variantDoc?.data();
      if(variantId!=null&&(!recordMatches(variant,c)||variant.parentProductId!==productId)){
        fail('not-found','Variação indisponível no produto atual.');
      }
      const eligible=stockProduct(product)&&(product.productType==='variable')===(variantId!=null)&&
        (variantId==null||stockVariant(variant,productId));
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
