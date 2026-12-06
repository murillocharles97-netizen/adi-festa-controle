'use strict';

const {createHash}=require('node:crypto');
const {FieldPath}=require('firebase-admin/firestore');
const {HttpsError}=require('firebase-functions/v2/https');
const {assertWritable,validId}=require('./workspace-reset-policy');
const {configuredCampaign,loyaltyPlanAllows,offerSnapshot}=require('./online-loyalty-config');
const {readLoyaltyLedger}=require('./online-loyalty-ledger');
const {prepareReservation,stockKey}=require('./online-stock-reservation');
const {RESERVATION_MS,prepareExpiry}=require('./online-order-expiry');
const {writeOnlineSignal}=require('../shared/online-order-signal');
const {Timestamp,millis,serialize}=require('../shared/online-time');
const Model=require('../shared/online-store');
const engagement=require('../shared/engagement-domain');

const POINTS_ORDER='points_redemption';
const MAX_LINES=20;
const REFUND_ACTIONS=new Set(['refundPreview','refund']);
const PAGE_SIZE=30;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=(code,message)=>{throw new HttpsError(code,message);};
const orderRef=(root,id)=>root.collection('catalogOrders').doc(id);
const scopeOf=c=>({businessId:c.root.id,spaceId:c.binding.spaceId,storeId:c.binding.storeId,workspaceGeneration:c.business.workspaceGeneration??0});
const matchesScope=(row,s)=>row.businessId===s.businessId&&row.spaceId===s.spaceId&&row.storeId===s.storeId&&row.workspaceGeneration===s.workspaceGeneration;
const tenant=(row,s)=>row&&(!row.businessId||row.businessId===s.businessId)&&(row.workspaceGeneration??0)===s.workspaceGeneration;
const isRedeemable=p=>p?.itemKind!=='service'&&p?.productType!=='recurring'&&!p?.semControleEstoque&&p?.controlaEstoque!==false;
const orderItems=items=>items.map(({productId,variantId,catalogItemId,name,quantity,unitPoints,offerRevision})=>
  ({productId,variantId,catalogItemId,name,quantity,unitPoints,pointsCost:unitPoints*quantity,offerRevision}));
function stockHoldState(o,now){
  if(o.expiryEligibility==='review_required')return 'review_required';
  if(o.reservationStatus==='released')return 'released';
  if(o.reservationStatus==='consumed')return 'consumed';
  return millis(o.reservationExpiresAt)<=now?'elapsed':'held';
}
const shopperOrder=(o,now)=>serialize({id:o.id,kind:o.kind,orderStatus:o.orderStatus,revision:o.revision,
  stockHoldState:stockHoldState(o,now),reservationReleasedAt:o.reservationReleasedAt||null,
  items:o.items,pointsTotal:o.pointsTotal,createdAt:o.createdAt,reservationExpiresAt:o.reservationExpiresAt,
  confirmedAt:o.confirmedAt||null,campaignId:o.loyaltyCampaignId,
  refundStatus:o.refundStatus||null,refundedAt:o.refundedAt||null});
const adminOrder=(o,now)=>serialize({...shopperOrder(o,now),businessId:o.businessId,workspaceGeneration:o.workspaceGeneration,
  spaceId:o.spaceId,spaceName:o.spaceName,storeId:o.storeId,source:o.source,schemaVersion:o.schemaVersion,
  publicOrderNumber:o.publicOrderNumber,customerName:o.customerName,reservationStatus:o.reservationStatus,expiryEligibility:o.expiryEligibility,
  serviceModeType:o.serviceModeType,finalizationStatus:o.finalizationStatus,
  paymentStatus:o.paymentStatus,refundEligibility:o.refundEligibility||null,refundReceiptId:o.refundReceiptId||null,deliveredAt:o.deliveredAt||null,statusHistory:o.statusHistory,updatedAt:o.updatedAt});
const safeWallet=({availablePoints,pendingPoints,asOf})=>({status:'confirmed',availablePoints,pendingPoints,asOf});

function assertCatalog(c,s,accepting){
  if(c.binding.status!=='completed'||c.catalog.catalogType!=='space_store'||c.catalog.legacyStoreRetired||
     c.catalog.catalogToken!==c.store.publicToken||c.catalog.visitId!==s.storeId||
     c.store.businessId!==s.businessId||c.store.spaceId!==s.spaceId||
     [c.store,c.catalog,c.binding].some(record=>(record.workspaceGeneration??0)!==s.workspaceGeneration))
    fail('failed-precondition','A publicação desta loja não pôde ser verificada.');
  if(!accepting)return;
  if(!loyaltyPlanAllows(c.business)||
     !['internal','trial','professional','premium'].includes(c.business.subscription?.planId)||
     c.store.v2Enabled!==true||!c.store.published||!c.store.checkoutEnabled||
     c.catalog.active!==true||c.catalog.catalogVisible===false||c.catalog.acceptingOrders!==true||
     c.space.capabilities?.inventory!==true||c.catalog.publicSettings?.pickupEnabled===false)
    fail('failed-precondition','A loja não está recebendo resgates para retirada.');
}

function parseItems(input){
  if(!Array.isArray(input)||!input.length||input.length>MAX_LINES)fail('invalid-argument','Itens inválidos para resgate.');
  const rows=input.map(row=>{
    const id=row?.catalogItemId,quantity=row?.quantity;
    if(typeof id!=='string'||!id||id.length>260||!Number.isSafeInteger(quantity)||quantity<1||quantity>999)
      fail('invalid-argument','Item ou quantidade de resgate inválidos.');
    return {catalogItemId:id,quantity};
  }).sort((a,b)=>a.catalogItemId.localeCompare(b.catalogItemId));
  if(new Set(rows.map(row=>row.catalogItemId)).size!==rows.length)fail('invalid-argument','Itens repetidos.');
  return rows;
}

function pointsKey(catalogItemId){
  const parts=catalogItemId.split('::');
  if(parts.length>2||parts.some(part=>!part))fail('invalid-argument','Referência de produto inválida.');
  return [parts[0],parts[1]||null];
}

async function resolveItems(tx,c,s,rows,{forReservation=false}={}){
  const published=new Map((c.catalog.items||[]).filter(Model.active).map(row=>[row.id,row]));
  const result=[];
  for(const row of rows){
    const [id,variantId]=pointsKey(row.catalogItemId),item=published.get(id);
    const projected=variantId?(item?.variants||[]).find(v=>(v.variantId||v.id)===variantId&&Model.active(v)&&v.catalogVisible!==false):item;
    const offer=offerSnapshot(projected?.onlineLoyaltyOffer);
    if(!item||!offer)fail('failed-precondition','Este item não está publicado para resgate.');
    const productId=validId(item.productId,'Produto');
    const productRef=c.root.collection('products').doc(productId);
    const product=(await tx.get(productRef)).data();
    if(!tenant(product,s)||!Model.allows(product,s.spaceId)||!isRedeemable(product)||
       Boolean(variantId)!==(product.productType==='variable'||product.hasVariations===true))
      fail('failed-precondition','Produto indisponível para resgate neste Espaço.');
    const ref=variantId?c.root.collection('productVariants').doc(validId(variantId,'Variação')):productRef;
    const source=variantId?(await tx.get(ref)).data():product;
    if(!tenant(source,s)||!Model.active(source)||variantId&&(source.parentProductId!==productId||source.catalogVisible===false))
      fail('failed-precondition','Variação indisponível para resgate.');
    const before=Number(variantId?source.stock:source.estoqueAtual??source.estoque);
    const reserved=Number(source.onlineReservedStock??0);
    if(!Number.isFinite(before)||!Number.isSafeInteger(reserved)||reserved<0)
      fail('failed-precondition','Estoque precisa de conferência.');
    const quantityAvailable=Math.max(0,Math.floor(before-reserved));
    if(forReservation&&quantityAvailable<row.quantity)fail('failed-precondition','Estoque disponível insuficiente.');
    const name=String(variantId?(projected.displayName||'Variação'):item.productName||'Produto');
    result.push({...row,productId,variantId,unitPoints:offer.unitPoints,offerRevision:offer.revision,
      name:variantId?(String(item.productName||'Produto')+' — '+name):name,quantityAvailable,ref,before,reserved});
  }
  if(new Set(result.map(stockKey)).size!==result.length)fail('invalid-argument','Itens repetidos.');
  return result;
}

async function planStock(tx,c,s,order,resolved,release,at,uid,{restoring=false}={}){
  const quantityAfterRelease=new Map((release?.changes||[]).map(entry=>[stockKey(entry.row),entry.quantity]));
  if(!release){
    const refs=resolved.map(row=>c.root.collection('onlineStockReservations').doc(stockKey(row)));
    const counters=await tx.getAll(...refs);
    for(const [index,doc] of counters.entries()){
      const row=resolved[index],counter=doc.data();
      if((counter?.quantity??0)!==row.reserved||counter&&(!tenant(counter,s)||
        counter.productId!==row.productId||(counter.variantId??null)!==row.variantId))
        fail('failed-precondition','Reserva de estoque precisa de conferência.');
      quantityAfterRelease.set(stockKey(row),row.reserved);
    }
  }
  const variantsByProduct=new Map();
  const changes=resolved.map(row=>{
    const changeQuantity=restoring?row.quantity:-row.quantity;
    const next=row.before+changeQuantity,remaining=quantityAfterRelease.get(stockKey(row));
    if(!Number.isSafeInteger(remaining)||next<remaining||next<0)fail('failed-precondition','Estoque reservado insuficiente.');
    if(row.variantId){
      if(!variantsByProduct.has(row.productId))variantsByProduct.set(row.productId,new Map());
      variantsByProduct.get(row.productId).set(row.variantId,next);
    }
    const id=(restoring?'points-stock-refund-':'points-stock-')+hash([order.id,row.productId,row.variantId]);
    const patch=row.variantId?{stock:next}:{estoqueAtual:next,estoque:next,totalStock:next,hasAvailableStock:next>0};
    const movement={id,businessId:s.businessId,spaceId:s.spaceId,workspaceGeneration:s.workspaceGeneration,
      produtoId:row.productId,variantId:row.variantId,tipo:restoring?'entrada_estorno_resgate_campanha':'saida_resgate_campanha',quantidade:changeQuantity,
      estoqueAnterior:row.before,estoqueNovo:next,data:at.toDate().toISOString(),createdAt:at,actorUid:uid,
      campaignId:order.loyaltyCampaignId,orderId:order.id,
      ...(restoring?{reversesStockMovementId:row.originalMovementId}:{})};
    return {ref:row.ref,patch,movement};
  });
  const parents=[];
  for(const [id,updates] of variantsByProduct){
    const collection=c.root.collection('productVariants');
    const snapshot=await tx.get(collection.where('parentProductId','==',id).limit(201));
    if(snapshot.size>200)fail('failed-precondition','Estoque das variantes precisa de conferência.');
    const active=snapshot.docs.filter(d=>Model.active(d.data())&&tenant(d.data(),s));
    if([...updates.keys()].some(key=>!active.some(doc=>doc.id===key)))fail('failed-precondition','Variação indisponível.');
    const quantities=active.map(d=>({stock:updates.get(d.id)??Number(d.data().stock),negative:d.data().allowNegativeStock===true}));
    if(quantities.some(row=>!Number.isFinite(row.stock)))fail('failed-precondition','Estoque das variantes precisa de conferência.');
    const total=quantities.reduce((sum,row)=>sum+row.stock,0);
    parents.push({ref:c.root.collection('products').doc(id),patch:{estoqueAtual:total,estoque:total,totalStock:total,
      hasAvailableStock:quantities.some(row=>row.stock>0||row.negative),updatedAt:at}});
  }
  return {ids:changes.map(change=>change.movement.id),
    signature:changes.map(change=>[change.movement.estoqueAnterior,change.movement.reversesStockMovementId]),
    commit(operationId,redemptionId){
    for(const change of changes){
      tx.update(change.ref,{...change.patch,updatedAt:at});
      const movement={...change.movement,operationId,redemptionId};
      tx.create(c.root.collection('stockMovements').doc(movement.id),movement);
    }
    for(const parent of parents)tx.update(parent.ref,parent.patch);
  }};
}

async function readReturnedStock(tx,root,scope,order,originalOperationId,expectedMovements){
  const review=()=>fail('failed-precondition','O estoque original precisa de conferência. Nenhuma devolução foi registrada.');
  const parsed=parseItems(order.items);
  if(!Array.isArray(expectedMovements)||expectedMovements.length!==parsed.length||
    new Set(expectedMovements).size!==parsed.length)review();
  const items=new Map(order.items.map(item=>[item.catalogItemId,item]));
  const rows=[];
  for(const parsedItem of parsed){
    const item=items.get(parsedItem.catalogItemId);
    const productId=validId(item.productId,'Produto'),variantId=item.variantId??null;
    if(variantId)validId(variantId,'Variação');
    const originalMovementId='points-stock-'+hash([order.id,productId,variantId]);
    if(!expectedMovements.includes(originalMovementId))review();
    const productRef=root.collection('products').doc(productId);
    const ref=variantId?root.collection('productVariants').doc(variantId):productRef;
    const movementRef=root.collection('stockMovements').doc(originalMovementId);
    const [productDoc,movementDoc,variantDoc]=await tx.getAll(productRef,movementRef,...(variantId?[ref]:[]));
    const product=productDoc.data(),movement=movementDoc.data(),source=variantId?variantDoc.data():product;
    if(!tenant(product,scope)||!Model.allows(product,scope.spaceId)||!isRedeemable(product)||
      Boolean(variantId)!==(product.productType==='variable'||product.hasVariations===true)||
      !tenant(source,scope)||!Model.active(source)||variantId&&source.parentProductId!==productId||
      !tenant(movement,scope)||movement.id!==originalMovementId||movement.spaceId!==scope.spaceId||
      movement.orderId!==order.id||movement.campaignId!==order.loyaltyCampaignId||movement.operationId!==originalOperationId||
      movement.redemptionId!==order.redemptionId||movement.produtoId!==productId||(movement.variantId??null)!==variantId||
      movement.tipo!=='saida_resgate_campanha'||movement.quantidade!==-item.quantity||
      movement.estoqueAnterior-movement.estoqueNovo!==item.quantity)review();
    const before=Number(variantId?source.stock:source.estoqueAtual??source.estoque);
    const reserved=Number(source.onlineReservedStock??0);
    if(!Number.isFinite(before)||!Number.isSafeInteger(reserved)||reserved<0)review();
    rows.push({productId,variantId,quantity:item.quantity,ref,before,reserved,originalMovementId});
  }
  if(new Set(rows.map(stockKey)).size!==rows.length)review();
  return rows;
}

function onlineLoyaltyOrders(db,{catalogContext,actorContext,consumerIdentity,clock,refundsEnabled=false}){
  async function runTransaction(work){
    try{return await db.runTransaction(work);}
    catch(error){
      // The Firestore Emulator can report a closed transaction as INVALID_ARGUMENT after contention.
      // Both mutations use stable receipts, so one new transaction can safely read the winning state.
      if(error.code!==3||!String(error.message).includes('Transaction is invalid or closed.'))throw error;
      return db.runTransaction(work);
    }
  }
  function identityBridge(){
    if(typeof consumerIdentity?.resolve!=='function'||typeof consumerIdentity?.revalidate!=='function')
      fail('failed-precondition','A identificação segura para resgates ainda não está disponível.');
    return consumerIdentity;
  }
  async function authorizeCustomer(tx,c,s,identity){
    if(!identity||identity.businessId!==s.businessId||identity.workspaceGeneration!==s.workspaceGeneration||
       typeof identity.subject!=='string'||!identity.subject||identity.subject.length>200||
       !Array.isArray(identity.spaceIds)||!identity.spaceIds.includes(s.spaceId))
      fail('permission-denied','Cliente sem acesso a esta loja.');
    const clientId=validId(identity.clientId,'Cliente'),bindingId=validId(identity.bindingId,'Vínculo');
    const client=(await tx.get(c.root.collection('clients').doc(clientId))).data();
    if(!tenant(client,s)||!Model.active(client))fail('permission-denied','Cliente indisponível para esta loja.');
    const links=Array.isArray(client.customerSpaceIds)&&client.customerSpaceIds.length
      ?client.customerSpaceIds.filter(Boolean):[client.spaceId].filter(Boolean);
    if(links.length&&!links.includes(s.spaceId))fail('permission-denied','Cliente sem vínculo com este Espaço.');
    return {clientId,bindingId,client:{...client,id:clientId},principalKey:hash([s,clientId,bindingId,identity.subject])};
  }
  async function program(tx,c,s,customer,at){
    const selected=await configuredCampaign(tx,c.root,s);
    if(!selected||selected.id!==c.catalog.loyaltyCampaignId)fail('failed-precondition','Campanha indisponível na publicação atual.');
    const campaign={...selected.data,id:selected.id};
    const engine=engagement({},{businessId:s.businessId,at}).campaigns;
    if(engine.campaignStatus(campaign,at)!=='active'||!engine.eligible(campaign,customer.client))
      fail('failed-precondition','Cliente ou campanha indisponível para resgate.');
    return campaign;
  }
  function quote(s,customer,programData,resolved){
    const items=orderItems(resolved);
    const totalPoints=items.reduce((sum,row)=>sum+row.pointsCost,0);
    if(!Number.isSafeInteger(totalPoints)||totalPoints<=0)fail('invalid-argument','Total em pontos inválido.');
    const version=hash([s,customer.principalKey,programData.id,items.map(row=>[row.catalogItemId,row.quantity,row.productId,row.variantId,row.unitPoints,row.offerRevision])]);
    return {items,totalPoints,version};
  }
  const ledger=(tx,c,s,customer,campaign,at)=>readLoyaltyLedger(tx,c.root,{campaign,clientId:customer.clientId,at,workspaceGeneration:s.workspaceGeneration});

  function cancelPending(tx,c,s,order,at,release,marker,uid){
    const next={...order,orderStatus:'cancelado',expiryEligibility:'cancelled',reservationStatus:'released',
      revision:order.revision+1,updatedAt:at,statusHistory:[...order.statusHistory,{status:'cancelado',at,actorUid:uid}]};
    if(release){
      release.commit(tx,s.workspaceGeneration);
      tx.update(marker,{status:'released',releasedAt:at,releaseReason:'points_order_cancelled'});
    }
    tx.set(orderRef(c.root,order.id),next);
    writeOnlineSignal(tx,c.root,at,{stock:!!release,collections:release?['productVariants']:[]});
    return next;
  }
  async function reserved(tx,c,s,order){
    const marker=c.root.collection('onlineOrderReservations').doc(order.id),hold=(await tx.get(marker)).data();
    if(!hold||!matchesScope(hold,s)||hold.status!==order.reservationStatus||
       hold.operationId!==order.operationId||!Array.isArray(hold.items)||hold.items.length!==order.items.length)
      fail('failed-precondition','Reserva de estoque precisa de conferência.');
    const expected=new Map(order.items.map(row=>[stockKey(row),row.quantity]));
    if(new Set(hold.items.map(stockKey)).size!==expected.size||hold.items.some(row=>expected.get(stockKey(row))!==row.quantity))
      fail('failed-precondition','Itens da reserva precisam de conferência.');
    if(hold.status==='released'&&order.expiryEligibility==='expired'&&hold.releaseReason==='reservation_timeout'&&
       order.reservationReleasedAt&&hold.expirationOperationId===order.expirationOperationId)
      return {marker,release:null};
    if(hold.status!=='reserved'||order.expiryEligibility!=='automatic')
      fail('failed-precondition','Reserva de estoque precisa de conferência.');
    return {marker,release:await prepareReservation(tx,c.root,{spaceId:s.spaceId},hold.items,{release:true})};
  }
  const scopeMatchesOrder=(order,s)=>order?.kind===POINTS_ORDER&&matchesScope(order,s);
  function assertRevision(data,order){
    if(data.revision!==order.revision)fail('aborted','O pedido mudou. Atualize antes de agir.');
  }

  async function consumer(request){
    const bridge=identityBridge(),data=request.data||{},action=data.action;
    return runTransaction(async tx=>{
      const now=clock(),at=new Date(now).toISOString(),timestamp=Timestamp.fromMillis(now);
      const c=await catalogContext(tx,data),s=scopeOf(c);
      assertCatalog(c,s,false);
      const customer=await authorizeCustomer(tx,c,s,await bridge.resolve(tx,request,s));
      if(action==='context')return {customerRef:customer.principalKey,...s};
      if(action==='history'){
        let query=c.root.collection('catalogOrders').where('loyaltyPrincipalKey','==',customer.principalKey).orderBy(FieldPath.documentId());
        if(data.cursor)query=query.startAfter(validId(data.cursor,'Cursor'));
        const result=await tx.get(query.limit(PAGE_SIZE+1));
        const page=result.docs.slice(0,PAGE_SIZE);
        if(page.some(d=>!scopeMatchesOrder(d.data(),s)))fail('failed-precondition','Histórico precisa de conferência.');
        return {orders:page.map(d=>shopperOrder(d.data(),now)),nextCursor:result.size>PAGE_SIZE?page.at(-1).id:null};
      }
      if(action==='status'||action==='cancel'){
        const order=(await tx.get(orderRef(c.root,validId(data.id,'Pedido')))).data();
        if(!scopeMatchesOrder(order,s)||order.loyaltyPrincipalKey!==customer.principalKey)fail('not-found','Pedido indisponível.');
        if(action==='status')return {order:shopperOrder(order,now)};
        if(['cancelado','expirado'].includes(order.orderStatus))return {order:shopperOrder(order,now),replayed:true};
        if(order.orderStatus!=='recebido')fail('failed-precondition','Resgate confirmado exige revisão do lojista.');
        assertWritable(c.business,s.workspaceGeneration);
        const expiry=await prepareExpiry(tx,c.root,c.business,order,{now});
        if(expiry){expiry.commit();return {order:shopperOrder(expiry.order,now),reservationExpired:!expiry.review,review:!!expiry.review};}
        assertRevision(data,order);
        const {marker,release}=await reserved(tx,c,s,order);
        return {order:shopperOrder(cancelPending(tx,c,s,order,timestamp,release,marker,null),now),replayed:false};
      }
      if(!['offers','wallet','statement','preview','submit'].includes(action))fail('invalid-argument','Ação de resgate inválida.');
      let ref,fingerprint,rows,operationId;
      if(action==='preview'||action==='submit'){
        if(['paymentPreference','paymentMethod','cashAmount','expectedTotal','total'].some(key=>Object.hasOwn(data,key)))
          fail('invalid-argument','O pedido de resgate usa exclusivamente pontos.');
        rows=parseItems(data.items);
      }
      if(action==='submit'){
        operationId=validId(data.operationId,'Operação');
        if(!/^[a-f0-9]{64}$/.test(data.quoteVersion||''))fail('invalid-argument','Revise a prévia do resgate.');
        ref=orderRef(c.root,'points-'+hash([customer.principalKey,operationId]));
        fingerprint=hash([rows,data.quoteVersion]);
        const previous=(await tx.get(ref)).data();
        if(previous){
          if(!scopeMatchesOrder(previous,s)||previous.loyaltyPrincipalKey!==customer.principalKey||previous.requestFingerprint!==fingerprint)
            fail('already-exists','Esta tentativa pertence a outro pedido.');
          return {order:shopperOrder(previous,now),replayed:true};
        }
      }
      if(['offers','preview','submit'].includes(action))assertCatalog(c,s,true);
      const campaign=await program(tx,c,s,customer,at);
      if(action==='offers'){
        const candidates=(c.catalog.items||[]).filter(Model.active).flatMap(item=>
          item.productType==='variable'?(item.variants||[]).filter(v=>offerSnapshot(v.onlineLoyaltyOffer))
            .map(v=>item.id+'::'+(v.variantId||v.id)):offerSnapshot(item.onlineLoyaltyOffer)?[item.id]:[]).sort();
        if(data.cursor!=null&&(typeof data.cursor!=='string'||data.cursor.length>260))fail('invalid-argument','Cursor inválido.');
        const index=data.cursor?candidates.findIndex(id=>id>data.cursor):0;
        const page=index<0?[]:candidates.slice(index,index+PAGE_SIZE);
        const offers=[];
        for(const catalogItemId of page){
          try{
            const [row]=await resolveItems(tx,c,s,[{catalogItemId,quantity:1}]);
            offers.push({catalogItemId,name:row.name,unitPoints:row.unitPoints,offerRevision:row.offerRevision,quantityAvailable:row.quantityAvailable});
          }catch(error){if(error.code!=='failed-precondition')throw error;}
        }
        return {campaignId:campaign.id,offers,nextCursor:index>=0&&index+PAGE_SIZE<candidates.length?page.at(-1):null};
      }
      let account;
      try{account=await ledger(tx,c,s,customer,campaign,at);}
      catch(error){
        if(!['wallet','statement'].includes(action)||!['failed-precondition','resource-exhausted'].includes(error.code))throw error;
        return {campaignId:campaign.id,wallet:{status:'review_required',availablePoints:null,pendingPoints:null,asOf:at},events:[],nextCursor:null};
      }
      if(action==='wallet')return {campaignId:campaign.id,wallet:safeWallet(account.wallet)};
      if(action==='statement'){
        const sorted=account.events.slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))||a.id.localeCompare(b.id));
        const start=data.cursor?sorted.findIndex(row=>row.id===data.cursor)+1:0;
        if(data.cursor&&!start)fail('invalid-argument','Cursor inválido.');
        const page=sorted.slice(start,start+PAGE_SIZE);
        return {campaignId:campaign.id,wallet:safeWallet(account.wallet),events:page.map(row=>
          ({id:row.id,transition:row.transition,status:row.status,points:row.delta?.points??0,createdAt:row.createdAt,expiresAt:row.expiresAt??null})),
          nextCursor:start+PAGE_SIZE<sorted.length?page.at(-1).id:null};
      }
      const preview=quote(s,customer,campaign,await resolveItems(tx,c,s,rows,{forReservation:true}));
      if(action==='preview')return {campaignId:campaign.id,items:preview.items,totalPoints:preview.totalPoints,quoteVersion:preview.version,
        eligible:account.wallet.availablePoints>=preview.totalPoints};
      assertWritable(c.business,s.workspaceGeneration);
      if(preview.version!==data.quoteVersion)fail('aborted','Oferta alterada. Revise novamente o resgate.');
      if(account.wallet.availablePoints<preview.totalPoints)fail('failed-precondition','Pontos disponíveis insuficientes.');
      const reservation=await prepareReservation(tx,c.root,c.store,preview.items,{publishedProductIds:new Set(preview.items.map(item=>item.productId))});
      if(reservation.changes.length!==preview.items.length)fail('failed-precondition','Não foi possível reservar todo o estoque.');
      const order={...s,id:ref.id,kind:POINTS_ORDER,source:'online_store',schemaVersion:2,
        operationId:ref.id,catalogToken:data.catalogToken,spaceName:c.space.name||c.space.nome||'Espaço',
        loyaltyCampaignId:campaign.id,loyaltyPrincipalKey:customer.principalKey,loyaltyBindingId:customer.bindingId,
        clientId:customer.clientId,customerName:String(customer.client.nome||customer.client.name||'Cliente').slice(0,120),
        items:preview.items,pointsTotal:preview.totalPoints,quoteVersion:preview.version,requestFingerprint:fingerprint,
        orderStatus:'recebido',finalizationStatus:'none',paymentStatus:'not_applicable',serviceModeType:'pickup',
        reservationStatus:'reserved',expiryEligibility:'automatic',reservationExpiresAt:Timestamp.fromMillis(now+RESERVATION_MS),
        revision:1,createdAt:timestamp,updatedAt:timestamp,statusHistory:[{status:'recebido',at:timestamp,actorUid:null}],
        publicOrderNumber:ref.id.slice(-8).toUpperCase()};
      reservation.commit(tx,s.workspaceGeneration);
      tx.create(c.root.collection('onlineOrderReservations').doc(order.id),{...s,operationId:order.operationId,status:'reserved',
        items:reservation.changes.map(change=>change.row),createdAt:timestamp});
      tx.create(ref,order);
      writeOnlineSignal(tx,c.root,timestamp,{stock:true,collections:['productVariants']});
      return {order:shopperOrder(order,now),replayed:false};
    });
  }

  async function refundOrder(tx,actor,originalOperationId,originalReceipt,now,timestamp,at){
    const {data,order,root,business,role,member,uid}=actor;
    const blocked=message=>fail('failed-precondition',message||'Este resgate precisa de conferência administrativa.');
    if(role!=='owner'&&(!member?.permissions?.['sales.cancel']||!member.permissions['inventory.adjust']))
      fail('permission-denied','Sem permissão para estornar resgates e reintegrar estoque.');
    const operationId='points-refund-'+hash(order.id);
    const receiptRef=root.collection('processedOperations').doc(operationId);
    const prior=(await tx.get(receiptRef)).data();
    if(prior){
      if(prior.orderId!==order.id||prior.redemptionId!==order.redemptionId||prior.businessId!==root.id||
         prior.workspaceGeneration!==order.workspaceGeneration||order.refundReceiptId!==operationId||order.refundStatus!=='completed')blocked();
      return {order:adminOrder(order,now),replayed:true};
    }
    if(!refundsEnabled||order.refundEligibility!=='full_return'||order.orderStatus!=='entregue'||
      order.reservationStatus!=='consumed'||order.finalizationStatus!=='completed'||!order.redemptionId||
      !originalReceipt||originalReceipt.id!==originalOperationId||originalReceipt.orderId!==order.id||
      originalReceipt.redemptionId!==order.redemptionId||originalReceipt.businessId!==root.id||
      originalReceipt.eventKind!=='campaign_redemption'||originalReceipt.workspaceGeneration!==order.workspaceGeneration)blocked();
    assertRevision(data,order);
    if(data.allItemsReturnedReusable!==true)blocked('Confirme que todos os itens foram devolvidos em condição de revenda. Devoluções parciais precisam de conferência.');
    const scope={businessId:root.id,spaceId:order.spaceId,workspaceGeneration:order.workspaceGeneration,storeId:order.storeId};
    const marker=(await tx.get(root.collection('onlineOrderReservations').doc(order.id))).data();
    if(!marker||!matchesScope(marker,scope)||marker.status!=='consumed'||marker.redemptionId!==order.redemptionId||
      marker.operationId!==order.operationId)blocked();
    const campaignRow=(await tx.get(root.collection('campaigns').doc(order.loyaltyCampaignId))).data();
    const campaign=campaignRow&&{...campaignRow,id:order.loyaltyCampaignId};
    const engine=engagement({},{businessId:root.id,at}).campaigns;
    if(!tenant(campaign,scope)||!Model.active(campaign)||campaign.published!==true||engine.campaignStatus(campaign,at)!=='active'||
      campaign.spaceId&&campaign.spaceId!==scope.spaceId||!loyaltyPlanAllows(business))
      blocked('Campanha indisponível ou encerrada. O estorno precisa de conferência administrativa.');
    const account=await readLoyaltyLedger(tx,root,{campaign,clientId:order.clientId,at,workspaceGeneration:scope.workspaceGeneration});
    const credit=account.planRefund({orderId:order.id,redemptionId:order.redemptionId,operationId,spaceId:scope.spaceId,
      totalPoints:order.pointsTotal,items:order.items,actorUid:uid});
    const resolved=await readReturnedStock(tx,root,scope,order,originalOperationId,credit.redemption.stockMovementIds);
    const stock=await planStock(tx,actor,scope,order,resolved,null,timestamp,uid,{restoring:true});
    const previewVersion=hash([scope,order.id,order.revision,credit.signature,stock.signature]);
    if(data.action==='refundPreview')return {previewVersion,order:adminOrder(order,now),pointsTotal:order.pointsTotal,
      itemCount:resolved.reduce((sum,item)=>sum+item.quantity,0)};
    if(data.previewVersion!==previewVersion)fail('aborted','Os dados mudaram. Abra uma nova prévia do estorno.');
    const reason=typeof data.reason==='string'?data.reason.trim():'';
    if(!reason||reason.length>200)fail('invalid-argument','Informe o motivo do estorno em até 200 caracteres.');
    stock.commit(operationId,order.redemptionId);
    credit.commit();
    const next={...order,orderStatus:'cancelado',refundStatus:'completed',refundedAt:timestamp,refundReceiptId:operationId,
      refundPoints:order.pointsTotal,revision:order.revision+1,updatedAt:timestamp,
      statusHistory:[...order.statusHistory,{status:'cancelado',at:timestamp,actorUid:uid,reason:'loyalty_refund',operationId}]};
    tx.set(actor.orderRef,next);
    tx.create(receiptRef,{id:operationId,operationId,businessId:root.id,workspaceGeneration:scope.workspaceGeneration,
      spaceId:scope.spaceId,userId:uid,eventKind:'campaign_redemption_refund',schemaVersion:2,orderId:order.id,
      redemptionId:order.redemptionId,originalOperationId,creditEventId:credit.eventId,pointsTotal:order.pointsTotal,
      stockMovementIds:stock.ids,reason,processedAt:timestamp});
    writeOnlineSignal(tx,root,timestamp,{stock:true,collections:['productVariants','stockMovements','campaignProgress','campaignEvents']});
    return {order:adminOrder(next,now),replayed:false};
  }

  async function manage(request){
    return runTransaction(async tx=>{
      const actor=await actorContext(tx,request),{order,data,uid,root,business}=actor;
      if(order.kind!==POINTS_ORDER)fail('invalid-argument','O pedido não é um resgate.');
      if(data.action==='cancel'&&actor.role!=='owner'&&!actor.member?.permissions?.['sales.cancel'])
        fail('permission-denied','Sem permissão para cancelar pedidos.');
      if(!['confirm','cancel'].includes(data.action)&&!REFUND_ACTIONS.has(data.action))fail('invalid-argument','Ação de resgate inválida.');
      const now=clock(),timestamp=Timestamp.fromMillis(now),at=new Date(now).toISOString();
      const operationId='points-confirm-'+hash(order.id);
      const receipt=root.collection('processedOperations').doc(operationId);
      const prior=(await tx.get(receipt)).data();
      if(REFUND_ACTIONS.has(data.action))return refundOrder(tx,actor,operationId,prior,now,timestamp,at);
      if(order.refundStatus==='completed')return {order:adminOrder(order,now),replayed:true};
      if(order.orderStatus==='entregue'){
        if(data.action==='cancel')fail('failed-precondition','Estorno de resgate confirmado exige revisão.');
        if(prior?.redemptionId!==order.redemptionId||!order.redemptionId||prior.orderId!==order.id||
           prior.businessId!==root.id||prior.workspaceGeneration!==order.workspaceGeneration)fail('failed-precondition','Confirmação precisa de conferência.');
        return {order:adminOrder(order,now),replayed:true};
      }
      if(prior)fail('failed-precondition','Confirmação precisa de conferência.');
      if(['cancelado','expirado'].includes(order.orderStatus))return {order:adminOrder(order,now),replayed:true};
      if(order.orderStatus!=='recebido')fail('failed-precondition','Pedido indisponível para confirmação.');
      const expiry=await prepareExpiry(tx,root,business,order,{now});
      if(expiry){expiry.commit();return {order:adminOrder(expiry.order,now),reservationExpired:!expiry.review,review:!!expiry.review};}
      assertRevision(data,order);
      const orderScope={businessId:root.id,spaceId:order.spaceId,storeId:order.storeId,workspaceGeneration:order.workspaceGeneration};
      const {marker,release}=await reserved(tx,actor,orderScope,order);
      if(data.action==='cancel')
        return {order:adminOrder(cancelPending(tx,actor,orderScope,order,timestamp,release,marker,uid),now),replayed:false};
      const bridge=identityBridge(),c=await catalogContext(tx,{catalogToken:order.catalogToken}),s=scopeOf(c);
      if(!matchesScope(order,s))fail('failed-precondition','A loja do pedido mudou.');
      assertCatalog(c,s,true);
      const identity=await bridge.revalidate(tx,order.loyaltyBindingId,s);
      const customer=await authorizeCustomer(tx,c,s,identity);
      if(customer.clientId!==order.clientId||customer.principalKey!==order.loyaltyPrincipalKey)
        fail('permission-denied','O vínculo autenticado deste resgate mudou.');
      const campaign=await program(tx,c,s,customer,at),rows=parseItems(order.items);
      const resolved=await resolveItems(tx,c,s,rows);
      const preview=quote(s,customer,campaign,resolved);
      if(campaign.id!==order.loyaltyCampaignId||preview.version!==order.quoteVersion||preview.totalPoints!==order.pointsTotal)
        fail('aborted','A oferta mudou. Solicite uma nova prévia.');
      const account=await ledger(tx,c,s,customer,campaign,at);
      const stock=await planStock(tx,c,s,order,resolved,release,timestamp,uid);
      const debit=account.planDebit({orderId:order.id,operationId,spaceId:s.spaceId,items:order.items,
        totalPoints:order.pointsTotal,stockMovementIds:stock.ids,actorUid:uid});
      const redemptionId=debit.redemption.id;
      const next={...order,orderStatus:'entregue',...(refundsEnabled?{refundEligibility:'full_return'}:{}),finalizationStatus:'completed',reservationStatus:'consumed',expiryEligibility:'completed',
        redemptionId,confirmedAt:timestamp,deliveredAt:timestamp,updatedAt:timestamp,revision:order.revision+1,
        statusHistory:[...order.statusHistory,{status:'entregue',at:timestamp,actorUid:uid}]};
      release?.commit(tx,s.workspaceGeneration);
      stock.commit(operationId,redemptionId);
      debit.commit();
      tx.update(marker,{status:'consumed',redemptionId,consumedAt:timestamp});
      tx.set(orderRef(root,order.id),next);
      tx.create(receipt,{id:operationId,operationId,businessId:root.id,userId:uid,workspaceGeneration:s.workspaceGeneration,
        eventKind:'campaign_redemption',schemaVersion:2,processedAt:timestamp,redemptionId,orderId:order.id});
      writeOnlineSignal(tx,root,timestamp,{stock:true,collections:['productVariants','stockMovements','campaignProgress','campaignEvents','campaignRedemptions']});
      return {order:adminOrder(next,now),replayed:false};
    });
  }
  return {consumer,manage};
}
module.exports={onlineLoyaltyOrders,POINTS_ORDER};
