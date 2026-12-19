'use strict';

const {createHash}=require('node:crypto');
const {FieldValue}=require('firebase-admin/firestore');
const {HttpsError}=require('firebase-functions/v2/https');
const {assertWritable,validId,belongsToWorkspace}=require('./workspace-reset-policy');
const {computeAccess}=require('./subscription-service');
const Model=require('../shared/online-store');
const {stockKey}=require('./online-stock-reservation');
const execute=require('../shared/commercial-commit-engine');
const {validateEngagement}=require('./operational-engagement-validation');
const {manageCustomerDirectory,validateCustomerDirectoryWrites,updateSharedCustomerSaleCounters}=require('./customer-directory-service');
const {operationalId}=require('../shared/operational-id');
const Policy=require('../shared/permission-policy');
const SaleMoney=require('../shared/sale-money');
const SaleUndoWindow=require('../shared/sale-undo-window');
const ItemDiscountRollout=require('./item-discount-rollout');
const {MIN_MANAGED_VERSION,readCompanyGrant,supportsManagedDiscountVersion}=require('./item-discount-company-grants');
const {deviceDiscountCapability}=require('./device-discount-capability');
const {validateFlexibleServices}=require('./flexible-service-validation');
const INSTALLMENT_CREATION_ENABLED = true; // Compatible rollback pauses only new plans.
const HISTORY_ACTIVATION_ENABLED = true; // Containment retains already activated accounts and receipts.
// Etapa 1: false keeps new customers in the traditional chain; customers already
// opened by Space stay as they are.
const NATIVE_SPACE_ACCOUNT_ENABLED = true;
const {paymentConfirmationRead}=require('./payment-confirmation-read');
const {decideReceiptRoute,assertReceiptRoute,RECEIPT_PROOF_VERSION}=require('./fiado-receipt-route');
const Rejection=require('../shared/sync-rejection');
// Same code and message as always (old PWAs unchanged); details.reason/category are additive.
const fail=(message,code='permission-denied')=>{throw new HttpsError(code,message,Rejection.details(message,code));};
const cents=n=>{if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100)))fail('Valor inválido.','invalid-argument');return Math.round(n*100);};
const canonical=v=>JSON.stringify((function sort(x){return Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;})(v));
const digest=v=>createHash('sha256').update(canonical(v)).digest('hex');
const gen=v=>v?.workspaceGeneration??0;
// Etapa 1: a customer never touched by a financial operation, in no per-Space regime yet.
const nativeCandidate=client=>client.fiadoHistoryVersion===undefined&&!client.fiadoOpeningBalance&&!client.fiadoHistoryActivation&&
  client.hasInstallmentFiado!==true&&Number(client.saldo||0)===0&&(client.financialVersion??0)===0&&client.active!==false&&client.ativo!==false&&!client.deletedAt;
const financialFields=['saldo','financialVersion','openBalance','financialRevision','financialReconciledAt'];
const stockFields=['estoqueAtual','estoque','totalStock','stock','onlineReservedStock','onlineOrderFinalizationId','hasAvailableStock'];
const counterFields=['totalComprado','quantidadeVendas','ultimaCompra','legacyBalance','legacyBalanceRemaining','campaignFinanceVersion','fiadoHistoryVersion','fiadoHistoryActivation'];
const envelope=['id','businessId','ownerId','createdAt','updatedAt','updatedByUid','actorUid','actorNameSnapshot','actorRoleSnapshot','schemaVersion','version','workspaceGeneration','workspaceWriteId','operationId','idempotencyKey','action','entityType'];
const permissions={clients:'customers.edit',products:'products.edit',productVariants:'products.edit',settings:'settings.manage',campaigns:'reports.view',campaignProgress:'sales.create',campaignEvents:'sales.create',campaignRedemptions:'sales.create',rewards:'sales.create',customerSubscriptions:'sales.create',customerSubscriptionEvents:'sales.create',customerMetrics:'reports.view',customerMonthlyMetrics:'reports.view',customerSegments:'reports.view',visits:'reports.view',charges:'customers.edit',messageHistory:'customers.edit',messageTemplates:'customers.edit',messageSequences:'customers.edit',clientContacts:'customers.edit',productFinancials:'cost.view',variantFinancials:'cost.view',saleFinancials:'cost.view',stockMovementFinancials:'cost.view'};
const appendOnly=new Set(['stockMovements','balanceEvents','balanceAdjustments','campaignEvents','campaignRedemptions','paymentAllocations','customerSubscriptionEvents']);
const changed=(patch,before,fields)=>fields.filter(k=>Object.hasOwn(patch,k)&&canonical(patch[k])!==canonical(before?.[k]));
const numeric=(n,positive=false)=>typeof n==='number'&&Number.isFinite(n)&&(!positive||n>0);
const same=(a,b)=>Math.abs(Number(a)-Number(b))<0.000001;
const hasVariants=product=>product.productType==='variable'||product.productType==='recurring'&&product.hasVariations===true;
const sameValue=(a,b)=>canonical(a?.toDate?.().toISOString()??a)===canonical(b?.toDate?.().toISOString()??b);

function operationalPermissions(business,user,member,uid){
  const role=member?.role||user.role,owner=member?member.role==='owner':business.ownerId===uid&&role==='owner';
  // Legacy grants in editable profile maps are NOT an authorization source.
  // Only the immutable legacy role/canonical owner retains its previous duties.
  const legacyCashier=Object.fromEntries(['sales.create','customers.view','customers.edit','customers.receiveDebt','products.view','inventory.view'].map(key=>[key,true]));
  const has=p=>owner||(member?Policy.has(member,p):role==='cashier'?Policy.has({permissions:legacyCashier},p):['admin','manager'].includes(role)&&p!=='exportCRM');
  return {role,owner,has};
}

// The caller supplies an intent/old offline envelope, NEVER an Admin write plan.
// The existing transaction arithmetic is buffered; these independent guards
// validate every actual read/write before ANY Admin write is flushed.
function operationalCommitService(db,{now=()=>new Date(),nativeAccountScope=undefined}={}){
 const discountCapability=deviceDiscountCapability(db,{now:()=>Number(now())});
 const ref=(bid,col,id)=>db.doc(`businesses/${bid}/${col}/${id}`);
 async function context(tx,request,item,{readOnly=false}={}){
  const uid=request.auth?.uid;if(!uid)fail('Entre na sua conta.','unauthenticated');
  const bid=validId(request.data?.businessId,'Empresa');
  if(item.businessId!==bid||item.userId!==uid)fail('Origem da operação não autorizada.');
  const [bs,us,ms]=await Promise.all([tx.get(db.doc(`businesses/${bid}`)),tx.get(db.doc(`users/${uid}`)),tx.get(ref(bid,'members',uid))]);
  const business=bs.data(),user=us.data(),member=ms.data();
  if(business?.active!==true||user?.active!==true||user.businessId!==bid||ms.exists&&member.status!=='active')fail('Vínculo ativo obrigatório.');
  if(!ms.exists&&business.legacyAccessDisabled===true)fail('Vínculo empresarial obrigatório.');
  assertWritable(business,item.workspaceGeneration??0);
  const access=computeAccess(business.subscription||{});
  if(gen(business)!==gen(item)||!readOnly&&!access.canMutate)fail('Plano ou geração sem acesso de escrita.');
  const {role,owner,has}=operationalPermissions(business,user,member,uid);
  const c={uid,bid,business,user,member,owner,role,has,access};
  c.space=async id=>{
   validId(id,'Espaço');const value=(await tx.get(db.doc(`financialSpaces/${id}`))).data();
   if(!value||!belongsToWorkspace(value,bid)||value.active===false||!owner&&member&&member.spaceAccess!=='all'&&!member.allowedSpaceIds?.includes(id))fail('Espaço não autorizado.');
   return value;
  };
  return c;
 }
 async function readAppliedQueuePayment(tx,c,paymentId,operationId){
  if(!c.has('customers.receiveDebt')||!c.has('customers.view'))fail('Sem acesso ao comprovante do recebimento.');
  const [payment,event]=await Promise.all([tx.get(ref(c.bid,'payments',paymentId)),tx.get(ref(c.bid,'balanceEvents','payment_received:'+paymentId))]);
  const p=payment.data(),e=event.data(),workspaceGeneration=gen(c.business);
  if(!p||p.businessId!==c.bid||gen(p)!==workspaceGeneration||p.operationId!==operationId||
    (p.actorUid||p.ownerId)!==c.uid||p.status!=='applied'||p.applicationStatus!=='applied'||!p.financialAppliedAt||p.reversedAt||p.financialReversedAt||
    p.financialOperationId!=='payment_received:'+paymentId||e?.status!=='applied'||e.businessId!==c.bid||gen(e)!==workspaceGeneration||
    e.type!=='payment_received'||e.operationId!==operationId||e.sourceCollection!=='payments'||e.sourceDocumentId!==paymentId||
    e.customerId!==(p.clienteId||p.clientId||p.customerId)||!numeric(p.valor,true)||!numeric(e.balanceDelta,true)||cents(e.balanceDelta)!==cents(p.valor))return null;
  await c.space(p.spaceId);
  return p;
 }
 async function commit(request,{priorSale=null,paymentRecovery=null,brandRecovery=null}={}){
  if(request.data?.kind==='message_space_template_save')return db.runTransaction(async tx=>{
   const d=request.data,c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0});
   return require('./message-space-template-service').handle({tx,c,ref,d,now:now(),write:true});
  });
  if(request.data?.kind==='fiado_space_regularization')return db.runTransaction(async tx=>{
   const d=request.data,c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0});
   return require('./fiado-space-regularization').handler({tx,c,ref,d,now:now(),write:true});
  });
  if(request.data?.kind==='fiado_conditions')return db.runTransaction(async tx=>{
   const d=request.data,c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0});
   return require('./fiado-conditions-service').handler({tx,c,ref,d,now:now(),write:true});
  });
  if(request.data?.kind==='customer_directory')return db.runTransaction(async tx=>{
   const d=request.data,c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0});
   return manageCustomerDirectory({db,tx,c,request:d});
  });
  if(!paymentRecovery&&['payment_recovery_review','payment_recovery_apply'].includes(request.data?.kind)){
   const d=request.data,original=d.item;
   if(!original?.payload||Number(d.clientRelease)<227||d.originalPayloadHash!==digest(original?.payload)||!['permission-denied','failed-precondition','invalid-argument','already-exists'].includes(String(original?.lastErrorCode||'').replace(/^(?:functions|firestore)\//,'')))fail('Original rejeitado completo e versão compatível são obrigatórios.','failed-precondition');
   if(d.kind==='payment_recovery_apply'&&(d.confirmed!==true||!/^[a-f0-9]{64}$/.test(d.reviewHash||'')))fail('Confirme explicitamente a revisão atual antes de recuperar.','failed-precondition');
   require('./payment-recovery-policy').shape(original);
   return commit(request,{paymentRecovery:{dryRun:d.kind==='payment_recovery_review',originalHash:d.originalPayloadHash,expectedReviewHash:d.reviewHash||null}});
  }
  // Regra de Marca POR EMPRESA: lida e alterada somente pelo servidor (estado confirmado, sem sucesso local otimista).
  if(request.data?.kind==='product_rules')return db.runTransaction(async tx=>{
   const d=request.data,set=Object.hasOwn(d,'brandRequired'),attemptId=d.attemptId;
   if(set&&typeof d.brandRequired!=='boolean')fail('Valor da regra inválido.','invalid-argument');
   // V242.7: tentativa identificada pelo cliente. O recibo é o próprio audit log (id determinístico),
   // criado na MESMA transação da gravação: presente = gravada; reenvio da mesma tentativa não regrava.
   if(attemptId!==undefined&&(typeof attemptId!=='string'||!/^[A-Za-z0-9_-]{16,64}$/.test(attemptId)))fail('Identificador de tentativa inválido.','invalid-argument');
   const c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0},{readOnly:!set});
   const sref=ref(c.bid,'settings','default'),current=(await tx.get(sref)).data()?.productRules||{};
   const aref=attemptId?ref(c.bid,'auditLogs','product_rules_attempt_'+attemptId):null,asnap=aref?await tx.get(aref):null;
   const applied=Boolean(asnap?.exists&&asnap.data()?.type==='product_rules_changed'&&asnap.data()?.attemptId===attemptId);
   const out=(brandRequired,updatedAt,extra={})=>({version:1,businessId:c.bid,workspaceGeneration:gen(c.business),brandRequired,updatedAt:updatedAt||null,confirmed:true,
    ...(attemptId?{attemptId,attempt:applied||extra.applied?'applied':'absent'}:{}),...(extra.replayed?{replayed:true}:{})});
   if(!set)return out(current.brandRequired===true,current.updatedAt);
   if(!c.has('settings.manage'))fail('Seu perfil não pode alterar as regras de produtos.');
   if(applied)return out(current.brandRequired===true,current.updatedAt,{replayed:true});
   const updatedAt=now().toISOString(),revision='server:product_rules:'+updatedAt;
   tx.set(sref,{businessId:c.bid,productRules:{brandRequired:d.brandRequired,updatedAt,updatedBy:c.uid}},{merge:true});
   tx.set(db.doc('businesses/'+c.bid+'/syncMetadata/last-sync'),{businessId:c.bid,workspaceGeneration:gen(c.business),publisher:'operational_server',sourceSessionId:revision,
    ownerId:c.uid,actorUid:c.uid,sourceUid:c.uid,sourceDeviceId:FieldValue.delete(),revision,updatedAt:FieldValue.serverTimestamp(),changedCollections:['settings'],collectionVersions:{settings:revision}},{merge:true});
   tx.create(aref||ref(c.bid,'auditLogs','product_rules_'+updatedAt.replace(/[^0-9]/g,'')+'_'+c.uid.slice(0,20)),{type:'product_rules_changed',businessId:c.bid,workspaceGeneration:gen(c.business),
    actorUid:c.uid,brandRequired:d.brandRequired,previousBrandRequired:current.brandRequired===true,...(attemptId?{attemptId}:{}),createdAt:FieldValue.serverTimestamp()});
   return out(d.brandRequired,updatedAt,{applied:true});
  });
  // Recuperação explícita de cadastro offline recusado por falta de Marca. Usa a MESMA operação e o
  // hash do original: recibo já existente é reconhecido antes (sem duplicar); senão aplica com a marca e audita.
  if(!brandRecovery&&request.data?.kind==='brand_recovery_apply'){
   const d=request.data,original=d.item,writes=original?.payload?.writes,brands=d.brands;
   if(d.confirmed!==true||!Array.isArray(writes)||String(original?.lastErrorCode||'').replace(/^(?:functions|firestore)\//,'')!=='failed-precondition')fail('Confirme a recuperação de um cadastro recusado por falta de Marca.','failed-precondition');
   if(!brands||typeof brands!=='object'||Array.isArray(brands))fail('Informe a marca de cada produto.','invalid-argument');
   const pending=writes.filter(w=>w?.entityType==='products'&&w.operation==='create'&&w.data&&typeof w.data==='object'&&(w.data.itemKind??'product')!=='service'&&!String(w.data.marca??'').trim()),ids=Object.keys(brands);
   if(!pending.length||ids.length!==pending.length||pending.some(w=>!Object.hasOwn(brands,w.entityId)))fail('A recuperação só completa a Marca dos produtos novos sem marca desta operação.','invalid-argument');
   const clean={};for(const id of ids){const v=typeof brands[id]==='string'?brands[id].trim().replace(/\s+/g,' '):'';if(!v||v.length>80)fail('Marca inválida (texto de até 80 caracteres).','invalid-argument');clean[id]=v;}
   return commit(request,{brandRecovery:{brands:clean}});
  }
  if(request.data?.kind==='sync_protocol')return db.runTransaction(async tx=>{
   const d=request.data,c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0},{readOnly:true});
   const feature=await discountCapability.decide({businessId:c.bid,generation:gen(c.business),
    operationAllowed:c.has('sales.create')&&c.access.canMutate,version:d.appVersion,capabilities:d.deviceCapabilities,transaction:tx});
   return {businessId:c.bid,workspaceGeneration:gen(c.business),protocolVersion:1,fiadoHistoryWriteVersion:1,
    fiadoReceiptRouteVersion:1,fiadoScopedReceiptVersion:1,fiadoReceiptProofVersion:RECEIPT_PROOF_VERSION,
    paymentRecoveryVersion:1,historyActivationEnabled:HISTORY_ACTIVATION_ENABLED,newInstallmentsEnabled:INSTALLMENT_CREATION_ENABLED,
    itemDiscountCreationEnabled:feature.allowed,itemDiscountAvailabilityReason:feature.reason,itemDiscountMinimumVersion:MIN_MANAGED_VERSION};
  });
  const item=JSON.parse(JSON.stringify(request.data?.item||{}));
  if(Buffer.byteLength(JSON.stringify(item))>750*1024)fail('Operação excede o limite seguro.','invalid-argument');
  operationalId(item.operationId,'Operação');
  if(['quarantined','manual_review','archived','resolved'].includes(item.status)||item.quarantined||item.quarantine||item.resolution)fail('Operação preservada para revisão; replay bloqueado.','failed-precondition');
  const writes=item.payload?.writes;
  if(!Array.isArray(writes)||!writes.length||writes.length>350)fail('Envelope de operação inválido.','invalid-argument');
  if(writes.some(w=>w.entityType==='sales'&&w.operation==='create'&&(w.data?.recordingMode==='prior_sale'||w.data?.priorSale))&&!priorSale)fail('Venda anterior exige revisão online e confirmação do proprietário.');
  const keys=new Set();
  for(const w of writes){
   operationalId(w.entityId,'Documento');
   if(typeof w.entityType!=='string'||!/^[A-Za-z]+$/.test(w.entityType)||!['create','update'].includes(w.operation)||!w.data||typeof w.data!=='object'||Array.isArray(w.data))fail('Gravação inválida.','invalid-argument');
   const key=w.entityType+':'+w.entityId;if(keys.has(key))fail('Documento repetido.','invalid-argument');keys.add(key);
   if(w.data.businessId&&w.data.businessId!==item.businessId||w.before?.businessId&&w.before.businessId!==item.businessId||w.data.workspaceGeneration!==undefined&&w.data.workspaceGeneration!==gen(item))fail('Documento de outra empresa/geração.');
   if(['processedOperations','balanceEvents','syncIncidentArchives','saleRecoveryReviews','saleExchanges','exchangeCredits','exchangeCreditEvents','saleExchangeSummaries','financialIncomeRoutes'].includes(w.entityType))fail('Documento canônico não pode ser fornecido pelo cliente.');
  }
  for(const w of writes.filter(w=>w.entityType==='payments'&&w.data.installmentSaleId)){
   const p=w.data,allocations=writes.filter(a=>a.entityType==='paymentAllocations');
   if(!numeric(p.valor,true)||!same(p.valor,p.requestedAmount)||!same(p.valor,p.effectiveAmount)||p.paymentMode!=='partial'||!['pix','cash'].includes(p.paymentMethod)||allocations.length!==1||allocations[0].data.saleId!==p.installmentSaleId||!same(allocations[0].data.amount,p.valor))fail('Envelope de recebimento parcelado inconsistente.','invalid-argument');
  }
  const originalPayload=JSON.stringify(item.payload),requestHash=digest(item.payload);
  const committed=await db.runTransaction(async tx=>{
   // Firestore can retry this callback. Derived canonical/concurrency fields
   // from an earlier attempt must never change the original request hash.
   item.payload=JSON.parse(originalPayload);
   const attemptWrites=item.payload.writes;
   const c=await context(tx,request,item),root=db.doc(`businesses/${c.bid}`),op=ref(c.bid,'processedOperations',item.operationId),hash=requestHash;
   if(priorSale)await priorSale.authorize(tx,c,item);
   for(const w of attemptWrites)if(w.operation==='create'&&w.data.actorUid&&w.data.actorUid!==c.uid)fail('Autoria de um evento novo deve corresponder à sessão autenticada.');
   const [prior,archive,review]=await Promise.all([tx.get(op),tx.get(ref(c.bid,'syncIncidentArchives',item.operationId)),tx.get(ref(c.bid,'saleRecoveryOperations',item.operationId))]);
   if(archive.exists||review.exists||prior.data()?.status==='archived_without_effects')fail('Operação arquivada/em revisão; replay bloqueado.','failed-precondition');
   if(prior.exists){
    const p=prior.data();
    if(p.ownerId!==c.uid&&p.actorUid!==c.uid||p.businessId!==c.bid||gen(p)!==gen(c.business)||p.requestHash&&p.requestHash!==hash)fail('Recibo de outra origem ou conteúdo.','already-exists');
    const payment=attemptWrites.find(w=>w.entityType==='payments'&&w.operation==='create');
    if(payment){
     const applied=p.requestHash===hash&&p.status==='processed'&&await readAppliedQueuePayment(tx,c,payment.entityId,item.operationId);
     // Older PWAs treat a successful replay without an outcome as confirmation of their original amount.
     if(!applied||!numeric(payment.data.valor,true)||cents(applied.valor)!==cents(payment.data.valor))
      fail('O recebimento anterior precisa ser conferido. O original foi preservado.','failed-precondition');
    }
    // Old receipts have no hash: do not trust them without the actual primary
    // event. No receipt/backfill is created by this check.
    if(!p.requestHash){const primary=writes.find(w=>['sales','payments','stockMovements','balanceAdjustments'].includes(w.entityType)&&w.operation==='create');const event=primary&&(await tx.get(ref(c.bid,primary.entityType,primary.entityId))).data();if(!event||event.operationId!==item.operationId)fail('Recibo legado exige revisão; nenhum efeito foi reaplicado.','failed-precondition');}
    return{replayed:true,operationId:item.operationId,outcome:null};
   }
   // An absent marker cannot distinguish a lost unapplied payment outcome
   // from a request that did not reach the server. Never retry that write here.
   if(request.data?.queueRecoveryVersion===1){
    const payment=attemptWrites.find(w=>w.entityType==='payments'&&w.operation==='create');
    if(payment)
     fail('O recebimento anterior precisa ser conferido antes de outra tentativa.','failed-precondition');
   }
   if(paymentRecovery&&(!c.has('customers.receiveDebt')||!c.has('customers.view')))fail('Sem autorização para revisar este recebimento.');
   // Recuperação de Marca: só depois do recibo (acima). Acrescenta a marca informada aos produtos novos do original.
   if(brandRecovery){if(!c.has('products.edit'))fail('Sem permissão para editar produto.');for(const w of attemptWrites)if(w.entityType==='products'&&w.operation==='create'&&Object.hasOwn(brandRecovery.brands,w.entityId))w.data.marca=brandRecovery.brands[w.entityId];}
   const priorFailure=String(item.lastErrorCode||'').replace(/^(?:functions|firestore)\//,'');
   if(priorFailure==='failed-precondition'&&String(item.lastErrorMessage||'').includes('Configuração original de custo indisponível')&&attemptWrites.some(w=>w.entityType==='sales'&&w.operation==='create'))
    fail('Esta venda original aguarda revisão de configuração; não será reenviada ou recalculada.','failed-precondition');
   const protectedFinancialIntent=attemptWrites.some(w=>w.operation==='create'&&(w.entityType==='payments'||w.entityType==='sales'&&w.data.installmentPlan));
   if(!paymentRecovery&&protectedFinancialIntent&&['permission-denied','failed-precondition','invalid-argument','already-exists'].includes(priorFailure))fail('Operação com rejeição permanente exige revisão explícita; o envelope original foi preservado.','failed-precondition');
   const incomingPlan=attemptWrites.find(w=>w.entityType==='sales'&&w.operation==='create'&&w.data.installmentPlan);
   const capability=!!paymentRecovery||item.payload.fiadoHistoryVersion===1&&Number(request.data?.clientRelease)>=227;
   let historyAccount=null;
   if(incomingPlan){historyAccount=await require('./fiado-account-service').loadFiadoAccount({tx,c,ref,clientId:validId(incomingPlan.data.clienteId,'Cliente'),now:now(),checkPermission:false,includeTraditional:true,historyProofVersion:capability?1:0});}
   if(incomingPlan&&historyAccount?.creditCents>0)fail('Cliente com crédito exige apuração específica antes do parcelamento.','failed-precondition');
   if(incomingPlan&&historyAccount?.version===2&&!HISTORY_ACTIVATION_ENABLED){const client=(await tx.get(ref(c.bid,'clients',incomingPlan.data.clienteId))).data();if(client.fiadoHistoryVersion!==1)fail('Novas ativações do histórico estão pausadas.','failed-precondition');}
   const adjustment=attemptWrites.find(w=>w.entityType==='balanceAdjustments'&&w.operation==='create'),cancellation=attemptWrites.find(w=>w.entityType==='sales'&&w.operation==='update'&&(w.data.active===false||w.data.deletedAt));
   if(adjustment||cancellation){
    const sale=cancellation?(await tx.get(ref(c.bid,'sales',cancellation.entityId))).data():null,cid=adjustment?.data.clienteId||adjustment?.data.clientId||adjustment?.data.customerId||
     (sale?.formaPagamento==='fiado'||sale?.status==='fiado'?sale?.clienteId:null);
    if(cid){const client=(await tx.get(ref(c.bid,'clients',cid))).data();
     if(adjustment&&client?.fiadoHistoryActivation?.spaceRegularization?.version===1)fail('Use Regularizar saldo no espaço. O ajuste antigo foi preservado sem efeito.','failed-precondition');
     if(client?.fiadoOpeningBalance&&(adjustment||sale?.fiadoOpeningHash!==client.fiadoOpeningBalance.hash))
      fail('Operação anterior ao corte não pode alterar a conta nova.','failed-precondition');
     if(client?.fiadoHistoryVersion===1){
     if(!capability)fail('Atualize o aplicativo antes de alterar uma conta com histórico comprovado. A operação foi preservada.','failed-precondition');
     historyAccount=await require('./fiado-account-service').loadFiadoAccount({tx,c,ref,clientId:cid,now:now(),checkPermission:false,includeTraditional:true,historyProofVersion:1});
     if(adjustment){const delta=cents(adjustment.data.saldoNovo)-cents(client.saldo),historical=historyAccount.entries.filter(e=>!e.saleId).reduce((n,e)=>n+e.remainingCents,0);if(delta>historical||require('../shared/fiado-account').commercialDay(adjustment.data)>historyAccount.asOf)fail('Ajuste não pode quitar parcelas contratuais ou criar obrigação futura sem prova.','failed-precondition');}
     if(cancellation&&!sale.installmentPlan){const remaining=historyAccount.entries.find(e=>e.historyEventId==='credit_sale:'+cancellation.entityId)?.remainingCents||0;if(remaining!==cents(sale.valorFinal))fail('Venda histórica já recebida exige revisão individual.','failed-precondition');}
    }}
   }
   const incomingPayment=attemptWrites.find(w=>w.entityType==='payments'&&w.operation==='create');
   let scopedReceiptAccount=null;
   if(item.payload.fiadoReceiptRoute!==undefined){
    const payments=attemptWrites.filter(w=>w.entityType==='payments'&&w.operation==='create');
    if(item.payload.eventKind!=='payment'||payments.length!==1||paymentRecovery)fail('Recebimento roteado inválido.','failed-precondition');
    scopedReceiptAccount=await assertReceiptRoute({intent:item.payload.fiadoReceiptRoute,payment:incomingPayment.data,writes:attemptWrites,tx,c,ref,now:now()});
   }
   let recoveryFacts=null,recoveryHash=null,recoveryAudit=null;
   if(incomingPayment){
    const p=incomingPayment.data,id=validId(p.clienteId||p.clientId,'Cliente');
    const requiresScopedReceipt=(await tx.get(ref(c.bid,'clients',id))).data();
    if(!scopedReceiptAccount&&(requiresScopedReceipt?.fiadoOpeningBalance||requiresScopedReceipt?.fiadoHistoryActivation?.spaceRegularization?.version===1))
     fail('Use o recebimento verificado do espaço para esta conta. A operação original foi preservada.','failed-precondition');
    const account=scopedReceiptAccount||await require('./fiado-account-service').loadFiadoAccount({tx,c,ref,clientId:id,now:now(),checkPermission:false,includeTraditional:!!paymentRecovery||capability&&p.fiadoSchedule?.version===2,historyProofVersion:capability?1:0});
    if(paymentRecovery){
     const client=(await tx.get(ref(c.bid,'clients',p.clienteId||p.clientId))).data();recoveryFacts=require('./payment-recovery-policy').prepare({item,client,account,day:require('../shared/installment-plan').today(now())});
     recoveryHash=digest({originalHash:hash,facts:recoveryFacts,effectivePayloadHash:digest(item.payload)});if(!paymentRecovery.dryRun&&recoveryHash!==paymentRecovery.expectedReviewHash)fail('A revisão mudou. Consulte novamente; nenhum recebimento foi reaplicado.','failed-precondition');
     recoveryAudit=ref(c.bid,'auditLogs','payment_recovery_'+item.operationId);if((await tx.get(recoveryAudit)).exists)fail('Existe evidência de recuperação sem recibo canônico completo; revisão individual obrigatória.','failed-precondition');
    }
    historyAccount=account;
    // Space-scoped receipt rules apply only to accounts with a confirmed opening
    // (scopedReceiptAccount). Other accounts keep the pre-cutoff receipt contract.
    if(account?.version===2&&!HISTORY_ACTIVATION_ENABLED){const client=(await tx.get(ref(c.bid,'clients',p.clienteId||p.clientId))).data();if(client.fiadoHistoryVersion!==1)fail('Novas ativações do histórico estão pausadas.','failed-precondition');}
    if(account){
     if(account.version===2&&p.fiadoSchedule?.version!==2)fail('Atualize o contrato de recebimento histórico. A operação original foi preservada.','failed-precondition');
     if(!p.fiadoSchedule||p.installmentSaleId||p.paymentMode!=='partial'||!['pix','cash'].includes(p.paymentMethod)||!same(p.valor,p.requestedAmount)||!same(p.valor,p.effectiveAmount)||(!/^\d{4}-\d{2}-\d{2}$/.test(p.fiadoSchedule.asOf)||p.fiadoSchedule.asOf>account.asOf)||Number(p.expectedFinancialVersion)!==account.financialVersion)fail('Atualize o saldo exigível e preserve o recebimento original para revisão.','failed-precondition');
     let rows;try{require('../shared/installment-plan').date(p.fiadoSchedule.asOf);const originalDay={...account,asOf:p.fiadoSchedule.asOf,dueCents:account.entries.filter(e=>e.dueDate<=p.fiadoSchedule.asOf).reduce((n,e)=>n+e.remainingCents,0)};rows=require('../shared/fiado-account').allocate(originalDay,cents(p.valor),{advance:p.fiadoSchedule.advance===true});}catch(e){fail(e.message,'failed-precondition');}
     if(canonical(rows)!==canonical(p.fiadoSchedule.rows))fail('Ordem/alocação de vencimentos divergente.');
     if(account.version===2||scopedReceiptAccount)account.validatedPaymentRows=rows;
     const expected=new Map();for(const row of rows)if(row.saleId)expected.set(row.saleId,(expected.get(row.saleId)||0)+row.amountCents);
     const allocations=attemptWrites.filter(w=>w.entityType==='paymentAllocations');
     if(allocations.length!==expected.size||allocations.some(a=>expected.get(a.data.saleId)!==cents(a.data.amount)||canonical(a.data.scheduleRows)!==canonical(rows.filter(r=>r.saleId===a.data.saleId)))||!same(p.legacyAmount,rows.filter(r=>!r.saleId).reduce((n,r)=>n+r.amountCents,0)/100))fail('Alocação contábil não corresponde ao exigível.');
    }else if(p.fiadoSchedule)fail('Conta parcelada não encontrada.');
   }
   const before=new Map(),get=async reference=>{
    if(!reference.path.startsWith(`businesses/${c.bid}/`))fail('Leitura fora da empresa.');
    if(!before.has(reference.path))before.set(reference.path,await tx.get(reference));
    const s=before.get(reference.path);return{exists:()=>s.exists,data:()=>s.data(),id:s.id};
   };
   // Read current versions, including non-delta entities, before preparing writes.
   for(const w of writes){const s=await get(ref(c.bid,w.entityType,w.entityId));if(s.exists()&&(s.data().businessId&&s.data().businessId!==c.bid||gen(s.data())!==gen(c.business)))fail('Documento atual de outra origem.');}
   const plan=new Map(),buffer={get,set(reference,data){
    if(!reference.path.startsWith(`businesses/${c.bid}/`))fail('Gravação fora da empresa.');
    plan.set(reference.path,{ref:reference,data:{...(plan.get(reference.path)?.data||{}),...data}});
   }};
   const outcome=await execute({db,item,transaction:buffer,currentUser:{uid:c.uid},FieldValue,has:c.has,actor:{actorUid:c.uid,actorRoleSnapshot:c.role,actorNameSnapshot:c.member?.name||c.user.name||null}});
   await validate(tx,c,item,attemptWrites,plan,get,writes,historyAccount);
   await validateFlexibleServices({c,writes:attemptWrites,plan,get,ref,FieldValue});
   await validateCustomerDirectoryWrites({db,tx,c,writes:attemptWrites,plan,old:async reference=>(await get(reference)).data()});
   await updateSharedCustomerSaleCounters({tx,c,root,writes:attemptWrites,plan,old:async reference=>(await get(reference)).data()});
   const newPlan=attemptWrites.find(w=>w.entityType==='sales'&&w.operation==='create'&&w.data.installmentPlan);if(newPlan){const entry=plan.get(ref(c.bid,'clients',newPlan.data.clienteId).path);if(entry){entry.data.hasInstallmentFiado=true;if(historyAccount?.version===2)entry.data.fiadoHistoryVersion=1;}}
   if(incomingPayment&&historyAccount?.version===2){const entry=plan.get(ref(c.bid,'clients',incomingPayment.data.clienteId||incomingPayment.data.clientId).path);if(entry)entry.data.fiadoHistoryVersion=1;}
   if(priorSale)await priorSale.finalize(tx,c,item,plan,get);
   if(paymentRecovery?.dryRun)return{status:'ready_for_explicit_confirmation',reviewHash:recoveryHash,originalPayloadHash:hash,operationId:item.operationId,...recoveryFacts,writesApplied:0};
   if(!plan.size)return{operationId:item.operationId,outcome,replayed:false};
   const marker=plan.get(op.path);
   if(marker)Object.assign(marker.data,{requestHash:hash,actorUid:c.uid,workspaceGeneration:gen(c.business),authorizationVersion:1,
    queueRecoveryVersion:1,queueRecoveryApplied:!outcome&&!paymentRecovery&&marker.data.status==='processed',
    ...(incomingPayment?{queueRecoveryPaymentId:incomingPayment.entityId}:{})});
   if(scopedReceiptAccount){
    if(!marker)fail('Marcador canônico ausente.','failed-precondition');
    marker.data.fiadoReceiptScope={version:1,spaceId:incomingPayment.data.spaceId};
   }
   const financialClients=new Set(attemptWrites.filter(w=>w.entityType==='clients').map(w=>w.entityId));
   let openingHash=null;
   for(const id of financialClients){
    const client=(await tx.get(ref(c.bid,'clients',id))).data();
    if(!client?.fiadoOpeningBalance)continue;
    if(openingHash&&openingHash!==client.fiadoOpeningBalance.hash)fail('Operação financeira deve pertencer a uma única conta.','failed-precondition');
    openingHash=client.fiadoOpeningBalance.hash;
    const sale=attemptWrites.find(w=>w.entityType==='sales'&&w.operation==='create'&&w.data.formaPagamento==='fiado');
    const change=attemptWrites.find(w=>w.entityType==='clients'&&w.entityId===id);
    if(sale){
     const opening=(await tx.get(ref(c.bid,'fiadoOpeningBalances',id))).data();
     const occurredAt=Date.parse(sale.data.occurredAt||sale.data.data||''),cutAt=Date.parse(opening?.at||'');
     if(opening?.hash!==openingHash||!Number.isFinite(cutAt)||!Number.isFinite(occurredAt)||occurredAt<cutAt)
      fail('Venda anterior ao corte não pode ser lançada na conta nova.','failed-precondition');
     const previous=change?.before, version=previous?.financialVersion;
     if(Number(version)!==Number(client.financialVersion)){
      // The commit engine has already recalculated the sale delta and stock on
      // this transaction's snapshots. Rebase only traditional sales from the
      // same opening epoch. Old queues and installment sales keep their fence.
      const openingVersion=opening.plan?.financialVersion;
      const sameEpoch=!sale.data.installmentPlan&&previous?.fiadoOpeningBalance?.version===1&&
       previous.fiadoOpeningBalance.hash===openingHash&&opening.clientId===id&&opening.businessId===c.bid&&
       opening.workspaceGeneration===gen(c.business)&&opening.type==='fiado_confirmed_opening'&&
       Number.isSafeInteger(openingVersion)&&Number.isSafeInteger(version)&&Number.isSafeInteger(client.financialVersion)&&
       version>=openingVersion+1&&version<client.financialVersion;
      if(!sameEpoch)fail('A venda pertence a uma versão anterior da conta. Atualize antes de criar novo Fiado.','failed-precondition');
     }
    }
   }
   // Etapa 1: an untouched customer's first Fiado sale opens the per-Space account (the same
   // regime a regularization sets), in this transaction, so a new customer never enters the
   // traditional chain. Any prior source or a sale without Space keeps the customer as before;
   // the migration (Etapa 2) handles existing customers. Installment sales open it too (Etapa 3).
   const nativeInScope=nativeAccountScope===undefined||nativeAccountScope===c.bid+':'+gen(c.business);
   const firstFiado=NATIVE_SPACE_ACCOUNT_ENABLED&&nativeInScope&&!paymentRecovery&&!brandRecovery&&attemptWrites.find(w=>w.entityType==='sales'&&w.operation==='create'&&
    (w.data.formaPagamento==='fiado'||w.data.status==='fiado'));
   if(firstFiado){
    const id=firstFiado.data.clienteId||firstFiado.data.clientId,space=firstFiado.data.spaceId||null;
    const entry=typeof id==='string'&&id&&!id.includes('/')?plan.get(ref(c.bid,'clients',id).path):null;
    const client=entry?(await tx.get(ref(c.bid,'clients',id))).data():null;
    if(client&&nativeCandidate(client)&&space&&(!firstFiado.data.financialSpaceId||firstFiado.data.financialSpaceId===space)){
     let input=null;
     try{input=await require('./fiado-history-service').readHistoryInput({tx,c:{bid:c.bid,business:c.business,owner:true,has:()=>true,member:null,space:async()=>({})},
      ref,clientId:id,client,checkRowAccess:false});}catch{input=null;}
     if(input&&!input.opening&&['payments','balanceAdjustments','balanceEvents','paymentAllocations'].every(k=>!input.collections[k].length)&&
      input.collections.sales.every(s=>s.formaPagamento!=='fiado'&&s.status!=='fiado')){
      entry.data.fiadoHistoryVersion=1;
      entry.data.fiadoHistoryActivation={...(client.fiadoHistoryActivation||{}),spaceRegularization:{version:1,operationId:item.operationId,at:new Date(now()).toISOString(),origin:'native'}};
      if(marker)marker.data.nativeSpaceAccount={version:1,clientId:id,spaceId:space};
     }
    }
   }
   // Etapa 5 (reads end here): the per-Space account follows this operation in the same transaction.
   const accountWriters=[];
   {const Account=require('../shared/customer-account'),events=[...plan.values()].filter(p=>p.ref.parent.id==='balanceEvents').map(p=>({...p.data,id:p.ref.id})),byClient=new Map();
    for(const e of events){const id=Account.clientOf(e);if(!byClient.has(id))byClient.set(id,[]);byClient.get(id).push(e);}
    const after=(col,id)=>{if(typeof col!=='string'||typeof id!=='string'||!id||id.includes('/'))return null;const path=ref(c.bid,col,id).path,b=before.get(path);return {...(b?.exists?b.data():{}),...(plan.get(path)?.data||{}),id};};
    for(const [cid,list] of byClient){
     if(!cid||cid.includes('/'))continue;
     const path=ref(c.bid,'clients',cid).path,b=before.get(path),versionBefore=Number((b?.exists?b.data():{}).financialVersion||0),versionAfter=Number(plan.get(path)?.data?.financialVersion);
     const changes=list.sort((x,y)=>String(x.id).localeCompare(String(y.id))).map(e=>({event:e,source:after(e.sourceCollection,e.sourceDocumentId),
      allocations:e.sourceCollection==='payments'?[...plan.values()].filter(p=>p.ref.parent.id==='paymentAllocations'&&p.data.paymentId===e.sourceDocumentId).map(p=>p.data):[]}));
     const native=plan.get(path)?.data?.fiadoHistoryActivation?.spaceRegularization?.origin==='native'&&!(b?.exists?b.data():{}).fiadoHistoryActivation;
     const w=await require('./customer-account-ledger-service').prepare({tx,ref,businessId:c.bid,generation:gen(c.business),clientId:cid,versionBefore,versionAfter,changes,at:new Date(now()).toISOString(),create:native});
     if(w)accountWriters.push(w);
    }}
   if(paymentRecovery){
    if(!marker)fail('Marcador canônico ausente.','failed-precondition');
    marker.data.paymentRecovery={version:1,originalPayloadHash:hash,effectivePayloadHash:digest(item.payload),auditId:recoveryAudit.id};
    tx.create(recoveryAudit,{type:'original_payment_recovery',businessId:c.bid,workspaceGeneration:gen(c.business),actorUid:c.uid,operationId:item.operationId,originalPayloadHash:hash,effectivePayloadHash:digest(item.payload),reviewHash:recoveryHash,...recoveryFacts,originalFailure:priorFailure,createdAt:FieldValue.serverTimestamp()});
   }
   if(brandRecovery){
    if(!marker)fail('Marcador canônico ausente.','failed-precondition');
    const audit=ref(c.bid,'auditLogs','brand_recovery_'+item.operationId);
    marker.data.brandRecovery={version:1,auditId:audit.id,productIds:Object.keys(brandRecovery.brands)};
    tx.create(audit,{type:'brand_required_recovery',businessId:c.bid,workspaceGeneration:gen(c.business),actorUid:c.uid,operationId:item.operationId,originalPayloadHash:hash,brands:brandRecovery.brands,originalFailure:priorFailure,createdAt:FieldValue.serverTimestamp()});
   }
   for(const p of plan.values()){
    // The browser cannot opt an archived financial source into the new epoch.
    if(['sales','payments','balanceAdjustments','balanceEvents','paymentAllocations'].includes(p.ref.parent.id)){
     delete p.data.fiadoOpeningHash;
     if(openingHash)p.data.fiadoOpeningHash=openingHash;
    }
    tx.set(p.ref,{...p.data,workspaceGeneration:gen(c.business)},{merge:true});
   }
   for(const write of accountWriters)write(tx);
   const names=[...new Set([...plan.values()].map(p=>p.ref.parent.id).filter(n=>n!=='processedOperations'&&n!=='customerPhoneKeys'))];
   if(names.length){
    const revision='server:'+item.operationId;
    // Never inherit a browser's source identity through merge. Older V202/V203
    // receivers must also see this authorized server commit as an external signal.
    tx.set(root.collection('syncMetadata').doc('last-sync'),{businessId:c.bid,workspaceGeneration:gen(c.business),
     publisher:'operational_server',sourceSessionId:'server:'+item.operationId,sourceOperationId:item.operationId,
     ownerId:c.uid,actorUid:c.uid,sourceUid:c.uid,sourceDeviceId:FieldValue.delete(),
     revision,updatedAt:FieldValue.serverTimestamp(),changedCollections:names,
     collectionVersions:Object.fromEntries(names.map(n=>[n,revision]))},{merge:true});
   }
   return{operationId:item.operationId,outcome,replayed:false};
  });
  return paymentRecovery||brandRecovery||priorSale?committed:withPaymentConfirmation(request,item,committed);
 }
 // V242.20: a client that sends paymentConfirmationVersion:1 gets the receipt of the payment it just
 // committed in the same reply, so it does not need another round trip. The receipt comes from the
 // same read-only payment_confirmation read (its own transaction, after the commit, with the same
 // session, permission and financial checks); it is never part of the commit. A read that fails or
 // does not confirm leaves the reply unchanged and the client reads the receipt as before. Older
 // clients do not send the field and get the reply unchanged.
 async function withPaymentConfirmation(request,item,reply){
  if(request.data?.paymentConfirmationVersion!==1||!reply||typeof reply!=='object'||reply.operationId!==item.operationId)return reply;
  const payments=(item.payload?.writes||[]).filter(w=>w?.entityType==='payments'&&w.operation==='create');
  const payment=payments.length===1?payments[0]:null,clientId=payment?.data?.clienteId||payment?.data?.customerId;
  if(!payment||typeof clientId!=='string')return reply;
  try{
   const confirmation=await receipt({auth:request.auth,data:{kind:'payment_confirmation',businessId:request.data.businessId,
    workspaceGeneration:gen(item),paymentId:payment.entityId,operationId:item.operationId,clientId,fiadoHistoryVersion:1}});
   return confirmation?.confirmed===true?{...reply,paymentConfirmationVersion:1,paymentConfirmation:confirmation}:reply;
  }catch{return reply;}
 }
 async function validate(tx,c,item,writes,plan,get,originalWrites,historyAccount){
  const planned=(col,id)=>plan.get(ref(c.bid,col,id).path)?.data;
  const old=async(col,id)=>(await get(ref(c.bid,col,id))).data();
  const effective=async(col,id)=>({...await old(col,id),...planned(col,id)});
  const variantTotals=new Map(),variantAvailability=new Map();let variantBudget=350;
  async function variantTotal(pid){
   if(variantTotals.has(pid))return variantTotals.get(pid);
   const rows=await tx.get(ref(c.bid,'productVariants','__none__').parent.where('parentProductId','==',pid).limit(variantBudget+1));if(rows.size>variantBudget)fail('Limite seguro de variações excedido.','failed-precondition');variantBudget-=rows.size;
   const values=new Map(rows.docs.map(d=>[d.id,{...d.data(),...planned('productVariants',d.id)}]));
   for(const p of plan.values())if(p.ref.parent.id==='productVariants'&&p.data.parentProductId===pid&&!values.has(p.ref.id))values.set(p.ref.id,p.data);
   let total=0,available=false;for(const v of values.values())if(Model.active(v)){if(!numeric(v.stock)||v.stock<0&&!v.allowNegativeStock)fail('Estoque de variação inválido.');total+=v.stock;available=available||v.allowNegativeStock===true||v.stock>0;}
   variantAvailability.set(pid,available);
   variantTotals.set(pid,total);return total;
  }
  const events=writes.filter(w=>w.entityType==='sales'),createSales=events.filter(w=>w.operation==='create'),cancels=events.filter(w=>w.operation!=='create'&&(w.data.active===false||w.data.deletedAt));
  const payment=writes.find(w=>w.entityType==='payments'&&w.operation==='create'),adjust=writes.find(w=>w.entityType==='balanceAdjustments'&&w.operation==='create');
  if(events.length&&!createSales.length&&!cancels.length&&!payment)fail('Venda histórica é imutável; não existe ação comercial autorizada.');
  const requiredKind=createSales.length?'sale':cancels.length?'sale_undo':payment?'payment':adjust?'balance_adjustment':null;
  if(requiredKind&&item.payload.eventKind!==requiredKind)fail('Tipo da operação não corresponde ao efeito comercial.');
  if(!requiredKind&&['sale','sale_undo','payment','balance_adjustment','credit_sale'].includes(item.payload.eventKind))fail('Um recibo comercial exige o evento comercial correspondente.');
  if(createSales.length>1||cancels.length>1||[createSales.length>0,cancels.length>0,!!payment,!!adjust].filter(Boolean).length>1)fail('Mais de um efeito primário na operação.');
  let primary=createSales[0]||cancels[0]||payment||adjust,spaceId=primary?.data.spaceId||primary?.before?.spaceId||null;
  const deltas=new Map(),expectedClient=new Map();
  const add=(productId,variantId,delta)=>{const key=productId+':'+(variantId||'');deltas.set(key,(deltas.get(key)||0)+delta);};
  let sale=null,total=0,credit=false,original=null;
  if(createSales.length||cancels.length){
   sale=primary.data;original=cancels.length?await old('sales',primary.entityId):null;
   if(!c.has(cancels.length?'sales.cancel':'sales.create'))fail('Permissão de venda/cancelamento ausente.');
   if(original)sale={...original,...sale};
   spaceId=validId(sale.spaceId,'Espaço');const space=await c.space(spaceId);
   if(space.capabilities?.sales!==true||sale.financialSpaceId&&sale.financialSpaceId!==spaceId)fail('Vendas não habilitadas neste espaço.');
   const [review,summary,resolution]=await Promise.all([tx.get(ref(c.bid,'saleRecoveryReviews',primary.entityId)),tx.get(ref(c.bid,'saleExchangeSummaries',primary.entityId)),tx.get(ref(c.bid,'balanceAdjustments','legacy_reconciliation:'+primary.entityId))]);
   if(review.exists||summary.exists||resolution.data()?.resolutionStatus==='resolved_by_reconciliation'||sale.source==='exchange_credit_checkout'||Number(sale.exchangeCreditUsedCents||0)>0)fail('Venda com revisão/troca/crédito exige fluxo dedicado.','failed-precondition');
   if(cancels.length){
    if(original?.monetaryPolicy===SaleMoney.DISCOUNT_POLICY)fail('Use o cancelamento do Histórico para esta venda com desconto por produto.','failed-precondition');
    if(!original||original.active===false||original.deletedAt||original.cancelledAt||original.cancellationMode==='canonical_transaction')fail('Venda já cancelada.','failed-precondition');
    // Exact allowlist: cancel permission is never an edit permission.
    if(changed(primary.data,original,Object.keys(primary.data)).some(k=>!envelope.includes(k)&&!['deletedAt','active','status','desfeita','cancelledAt','cancelOperationId','financialReversedAt','financialReversalEventId'].includes(k)))fail('Cancelamento não pode reescrever a venda.');
    if(sale.active!==false||!sale.deletedAt||sale.onlineOrderId||sale.paymentIntentId)fail('Transição de cancelamento inválida.');
    const occurred=original.data?.toMillis?.()??Date.parse(original.data||original.createdAt||'');
    // The 5 minutes count until the person undid the sale on the device, not until an unstable
    // connection delivered it (shared/sale-undo-window.js).
    const undoWindow=SaleUndoWindow.decide({occurred,requested:SaleUndoWindow.millis(primary.data.deletedAt),received:Date.now(),sameActor:original.actorUid===c.uid});
    if(!undoWindow.allowed)fail('Use o cancelamento canônico com motivo para vendas antigas.','failed-precondition');
    if(undoWindow.delayed){const marker=plan.get(ref(c.bid,'processedOperations',item.operationId).path);if(marker)marker.data.delayedUndo={version:1,saleAt:new Date(occurred).toISOString(),requestedAt:new Date(SaleUndoWindow.millis(primary.data.deletedAt)).toISOString()};}
    // Needs the composite index sales (spaceId ASC, data DESC) declared in firestore.indexes.json.
    const latest=await tx.get(ref(c.bid,'sales','__none__').parent.where('spaceId','==',spaceId).orderBy('data','desc').limit(undoWindow.delayed?SaleUndoWindow.LATER_SALES_LIMIT:1));
    if(!SaleUndoWindow.lastSaleWhenUndone({saleId:primary.entityId,delayed:undoWindow.delayed,requested:SaleUndoWindow.millis(primary.data.deletedAt),docs:latest.docs.map(d=>({id:d.id,at:SaleUndoWindow.millis(d.data().data)}))}))fail('Atalho restrito à última venda. Use o cancelamento canônico.','failed-precondition');
    Object.assign(planned('sales',primary.entityId),{status:'cancelado',active:false,operationId:original.operationId,idempotencyKey:original.idempotencyKey||original.operationId,actorUid:original.actorUid,cancelOperationId:item.operationId,cancelledByUid:c.uid});
    if(original.actorUid!==c.uid&&primary.data.actorUid&&primary.data.actorUid!==original.actorUid)fail('Autoria original deve ser preservada.');
    const alloc=await tx.get(ref(c.bid,'paymentAllocations','__none__').parent.where('saleId','==',primary.entityId).limit(1));
    if(!alloc.empty||Number(original.creditPaidAmount||0)>0||original.creditSettled)fail('Venda já recebeu pagamento; use conciliação.','failed-precondition');
   }else{
    if(await old('sales',primary.entityId))fail('Venda existente não pode ser sobrescrita.','already-exists');
    if(sale.actorUid!==c.uid||sale.operationId!==item.operationId||sale.active===false||sale.deletedAt||!['pago','fiado'].includes(sale.status))fail('Autoria ou status da venda inválidos.');
    if(sale.installmentPlan&&!INSTALLMENT_CREATION_ENABLED)fail('Novos crediários estão pausados.','failed-precondition');
    try{require('../shared/installment-plan').assertSale(sale);}catch(e){fail(e.message,'invalid-argument');}
    if(sale.status==='fiado'&&sale.formaPagamento!=='fiado'||sale.formaPagamento==='fiado'&&sale.status!=='fiado')fail('Modalidade Fiado inconsistente.');
    if(['cancelOperationId','cancelledAt','reversedAt','financialReversalEventId','cancellationMode'].some(k=>sale[k]!=null)||Number(sale.creditPaidAmount||0)!==0||sale.creditSettled===true)fail('Venda nova não pode forjar cancelamento ou recebimento anterior.');
   }
   credit=(original||sale).formaPagamento==='fiado';
   if(!Array.isArray(sale.itens)||!sale.itens.length||sale.itens.length>100)fail('Itens inválidos.','invalid-argument');
   const lineDiscounts=sale.monetaryPolicy===SaleMoney.DISCOUNT_POLICY;
   if(lineDiscounts&&!sale.paymentIntentId&&!ItemDiscountRollout.enabledFor(c.bid,gen(c.business))){
    const grant=await readCompanyGrant(db,c.bid,gen(c.business),tx);
    // Pausing negotiation preserves the writer for originals already queued.
    if(!['enabled','paused'].includes(grant.status))
     fail('A criação de vendas com desconto por produto está pausada. Preserve o original para conferência.','failed-precondition');
    // The envelope retains its original creator version even when a newer app replays it.
    if(!supportsManagedDiscountVersion(item.createdByAppVersion))
     fail('Versão original incompatível com a liberação central do desconto por produto. Preserve o original para conferência.','failed-precondition');
   }
   if(!lineDiscounts && (sale.discountBreakdown!==undefined||sale.itens.some(i=>i.descontoItem!==undefined||i.descontoItemCents!==undefined||i.descontoGeralCents!==undefined)))
    fail('Política de desconto por produto ausente.','invalid-argument');
   if(lineDiscounts && (sale.onlineOrderId||sale.ajusteManual!==true||sale.appliedCampaignIds?.length||sale.itens.some(i=>i.campaignDiscounts?.length)))
    fail('Desconto por produto incompatível com o contexto da venda.','invalid-argument');
   let monetary=null;
   if(sale.monetaryPolicy!==undefined){
    try{monetary=SaleMoney.assertSale(sale,{requireReceiptUnit:lineDiscounts});}catch(error){fail(error.message,'invalid-argument');}
   }
   for(const i of sale.itens){
    const productId=validId(i.produtoId||i.productId,'Produto'),variantId=i.variantId?validId(i.variantId,'Variação'):null,q=i.quantidade??i.quantity;
    if(!numeric(q,true)||q>1000000)fail('Quantidade inválida.','invalid-argument');
    const unit=i.precoFinalUnitario??i.precoUnitario??i.unitPriceSnapshot,price=cents(unit);if(price<0)fail('Preço negativo.');if(!monetary)total+=Math.round(q*price);
    const p=await old('products',productId);await scopeProduct(c,p,spaceId);
    if(variantId){const v=await old('productVariants',variantId);if(!v||v.parentProductId!==productId||!Model.active(v))fail('Variação inválida.');}
    if(hasVariants(p)&&!variantId)fail('Variação obrigatória.');
    if(p.itemKind!=='service'&&!p.semControleEstoque&&p.controlaEstoque!==false)add(productId,variantId,(cancels.length?1:-1)*q);
   }
   if(monetary)total=monetary.totalCents;
   if(total!==cents(sale.valorFinal??sale.valorTotal)||total<0)fail('Total não corresponde aos itens.','invalid-argument');
   if(sale.onlineOrderId){
    const order=await old('catalogOrders',sale.onlineOrderId);
    const signature=items=>items.map(i=>[i.produtoId||i.productId,i.variantId||null,Number(i.quantidade??i.quantity),cents(i.precoFinalUnitario??i.precoUnitario??i.unitPrice)]).sort((a,b)=>canonical(a).localeCompare(canonical(b)));
    if(!order||order.finalizationActorUid!==c.uid||order.finalizationOperationId!==item.operationId||order.saleId!==primary.entityId||order.spaceId!==spaceId||order.finalizationStatus!=='pending'||cents(order.total??order.valorFinal)!==total||order.saleStatus!==sale.status||order.paymentMethod!==sale.formaPagamento||(order.clientId||null)!==(sale.clienteId||sale.customerId||null)||canonical(signature(order.items))!==canonical(signature(sale.itens)))fail('Pedido online não autorizado ou itens/modalidade diferentes da conclusão canônica.');
   }
   if(sale.paymentIntentId){
    const intent=await old('paymentIntents',sale.paymentIntentId);
    if(!intent||intent.status!=='approved'||intent.createdByUid!==c.uid||intent.spaceId!==spaceId||intent.saleId!==primary.entityId||intent.finalizationOperationId!==item.operationId||intent.amountCents!==total)fail('Pagamento integrado não confirmado.');
    if(!ItemDiscountRollout.matchesTerminalDraft(sale,intent.saleDraft))fail('A venda não corresponde ao desconto da cobrança aprovada. Não cobre novamente.','failed-precondition');
   }
   const cid=sale.clienteId||sale.customerId;
   if(cid){const client=await old('clients',cid);if(!client)fail('Cliente não confirmado.');expectedClient.set(cid,{balance:(credit?(cancels.length?1:-1)*total:0)/100,amount:(cancels.length?-1:1)*total/100,count:cancels.length?-1:1});}
   else if(credit)fail('Fiado exige cliente.');
   if(cancels.length){
    await require('./operational-sale-access').assertOperationalSaleAccess(tx,db,c,{...original,id:primary.entityId},{purpose:'cancel',grantId:item.payload.operationalGrantId,operationId:item.operationId});
    const moves=await tx.get(ref(c.bid,'stockMovements','__none__').parent.where('vendaId','==',primary.entityId).limit(351)),originalDeltas=new Map();
    for(const s of moves.docs){const m=s.data();if(m.tipo!=='saida_venda'||m.operationId!==original.operationId)fail('Venda já possui devolução/movimento divergente.');const k=m.produtoId+':'+(m.variantId||'');originalDeltas.set(k,(originalDeltas.get(k)||0)-m.quantidade);}
    if(canonical([...originalDeltas].sort())!==canonical([...deltas].sort()))fail('Baixas originais não comprovadas.');
   }
  }
  if(payment||adjust){
   if(!c.has(payment?'customers.receiveDebt':'customers.adjustBalance'))fail('Permissão financeira operacional ausente.');
   const source=planned(primary.entityType,primary.entityId)||primary.data,cid=validId(source.clienteId||source.customerId,'Cliente'),client=await old('clients',cid);
   if(!client)fail('Cliente não confirmado.');
   const scopedReceipt=historyAccount?.scopedReceiptVersion===1;
   if(scopedReceipt&&payment&&(!spaceId||source.financialSpaceId&&source.financialSpaceId!==spaceId))fail('Origem ou caixa do recebimento inválido.');
   if(spaceId)await c.space(spaceId);else if(!c.owner&&c.member?.spaceAccess!=='all')fail('Recebimento sem espaço exige revisão; não presumir o espaço atual.','failed-precondition');
   const delta=payment?Number(source.valor??source.amount):Number(source.saldoNovo)-Number(source.saldoAnterior);
   if(!numeric(delta)||payment&&delta<=0||adjust&&(!String(source.motivo||'').trim()||!same(source.saldoAnterior,client.saldo)||Number(source.expectedFinancialVersion)!==Number(client.financialVersion||0)))fail('Recebimento/ajuste inconsistente.','failed-precondition');
   if(source.status!=='conflict')expectedClient.set(cid,{balance:delta,amount:0,count:0});
   // Payment allocations can only advance real open sales, never rewrite totals,
   // payment method, actor, scope or historical items.
   for(const w of events){
    const s=await old('sales',w.entityId);if(!payment||!s||s.clienteId!==cid||s.formaPagamento!=='fiado'||s.active===false||s.deletedAt)fail('Alocação de recebimento inválida.');
    // Settlement must not replace the sale's original receipt identity with
    // an auto-enriched saleId or the receiving employee's identity.
    const settlement=planned('sales',w.entityId);
    for(const key of ['operationId','idempotencyKey','actorUid','actorNameSnapshot','actorRoleSnapshot','ownerId','createdAt','financialAppliedAt','financialOperationId','applicationStatus']){
     const oldEnvelopeAlias=['operationId','idempotencyKey'].includes(key)&&w.data[key]===w.entityId;
     const receivingEnvelope=['actorUid','ownerId'].includes(key)&&w.data[key]===c.uid||key==='actorRoleSnapshot'&&w.data[key]===c.role||key==='actorNameSnapshot'&&w.data.actorUid===c.uid;
     if(Object.hasOwn(w.data,key)&&s[key]!==undefined&&!sameValue(w.data[key],s[key])&&!oldEnvelopeAlias&&!receivingEnvelope)fail('Recebimento não pode reescrever a origem da venda ('+key+').');
     if(s[key]===undefined)delete settlement[key];else settlement[key]=s[key];
    }
    const origin=s.spaceId||s.financialSpaceId;
    if(scopedReceipt&&origin){
     if(origin!==spaceId||s.spaceId&&s.financialSpaceId&&s.spaceId!==s.financialSpaceId)fail('Recebimento não pode alocar venda de outro espaço.');
     await c.space(origin);
    }else if(s.spaceId)await c.space(s.spaceId);
    // The historical document and client have already been read from this
    // business. Only an authenticated active owner may settle a legacy sale
    // with no space; keep its history unchanged rather than inventing a scope.
    else if(!c.owner||!spaceId)fail('Venda Fiado histórica sem espaço exige recebimento pelo proprietário em um espaço válido.');
    const allowed=['creditOriginalAmount','creditPaidAmount','creditRemainingAmount','creditSettled','creditSettledAt'];
    if(changed(w.data,s,Object.keys(w.data)).some(k=>!envelope.includes(k)&&!allowed.includes(k)))fail('Recebimento não pode editar a venda.');
    // Sync supplies a delta: false/zero settlement fields that did not change
    // can be absent. Validate their resulting canonical value, not undefined.
    const next={...s,...w.data},a=writes.find(a=>a.entityType==='paymentAllocations'&&a.data.saleId===w.entityId);if(!a||a.data.paymentId!==payment.entityId||a.data.clientId!==cid||a.entityId!==payment.entityId+'__'+w.entityId||!numeric(a.data.amount,true)||!same(next.creditPaidAmount,Number(s.creditPaidAmount||0)+a.data.amount)||!same(next.creditRemainingAmount,Number(s.creditOriginalAmount??s.valorFinal)-Number(next.creditPaidAmount))||next.creditRemainingAmount<0||Object.hasOwn(w.data,'creditOriginalAmount')&&!same(w.data.creditOriginalAmount,s.creditOriginalAmount??s.valorFinal)||next.creditSettled!==(next.creditRemainingAmount===0))fail('Delta de alocação inválido.');
   }
   if(payment){
    if(source.installmentSaleId&&!same(payment.data.valor,source.valor))fail('Valor do recebimento parcelado divergente.');
    if(source.installmentSaleId){const target=await old('sales',validId(source.installmentSaleId,'Venda'));const allocations=writes.filter(w=>w.entityType==='paymentAllocations');if(!target?.installmentPlan||target.clienteId!==cid||target.spaceId!==spaceId||target.deletedAt||target.active===false||!['pix','cash'].includes(source.paymentMethod)||allocations.length!==1||allocations[0].data.saleId!==source.installmentSaleId||!same(allocations[0].data.amount,delta))fail('Recebimento parcelado exige alocação exata à venda autorizada.');}
    const allocated=writes.filter(w=>w.entityType==='paymentAllocations').reduce((n,w)=>n+cents(w.data.amount),0);if(allocated>cents(delta)||writes.some(w=>w.entityType==='paymentAllocations'&&!events.some(s=>s.entityId===w.data.saleId)))fail('Recebimento aloca mais que o valor confirmado.');
    if(source.status!=='conflict'){
     const verifiedSchedule=historyAccount?.version===2||historyAccount?.scopedReceiptVersion===1;
     let legacyRemaining=verifiedSchedule?historyAccount.entries.filter(e=>!e.saleId).reduce((n,e)=>n+e.remainingCents,0)/100:Number(client.legacyBalanceRemaining);
     if(!Number.isFinite(legacyRemaining)){
      const tracked=await tx.get(ref(c.bid,'sales','__none__').parent.where('clienteId','==',cid).limit(351));if(tracked.size>350)fail('Histórico de Fiado excede limite da transação.','failed-precondition');
      const open=tracked.docs.map(s=>s.data()).filter(s=>s.formaPagamento==='fiado'&&s.active!==false&&!s.deletedAt).reduce((n,s)=>n+Math.max(0,Number(s.creditRemainingAmount??s.valorFinal??0)),0);
      legacyRemaining=Math.max(0,Math.abs(Math.min(0,Number(client.saldo)))-open);
     }
     const legacyAmount=verifiedSchedule?historyAccount.validatedPaymentRows.filter(r=>!r.saleId).reduce((n,r)=>n+r.amountCents,0)/100:source.installmentSaleId?0:Math.min(delta,legacyRemaining),clientPatch=planned('clients',cid);
     if(source.legacyAmount!==undefined&&!same(source.legacyAmount,legacyAmount))fail('Parcela histórica do recebimento divergente.');
     if(clientPatch&&verifiedSchedule){for(const key of ['legacyBalance','legacyBalanceRemaining','campaignFinanceVersion']){if(Object.hasOwn(clientPatch,key)&&!same(clientPatch[key],client[key]))fail('Projeções históricas devem permanecer preservadas.');delete clientPatch[key];}}
     else if(clientPatch){clientPatch.legacyBalance=client.legacyBalance??legacyRemaining;clientPatch.legacyBalanceRemaining=Math.max(0,legacyRemaining-legacyAmount);clientPatch.campaignFinanceVersion=2;}
     source.legacyAmount=legacyAmount;source.allocatedAmount=allocated/100;
    }
   }
  }
  let engagement;
  try{engagement=await validateEngagement({db,tx,c,item,writes,plan,old,effective});}
  catch(error){if(error instanceof HttpsError)throw error;fail('A campanha ou renovação mudou; revise a operação preservada antes de continuar.','failed-precondition');}
  if(engagement.redemption){
   if(requiredKind||item.payload.eventKind!=='campaign_redemption'||writes.filter(w=>w.entityType==='campaignRedemptions').length!==1||engagement.redemption.operationId!==item.operationId)fail('Resgate exige operação própria e identificador original.');
   const reward=engagement.redemption.rewardSnapshot;
   if(engagement.redemption.stockMovementId)add(reward.productId,reward.variantId,-Number(reward.quantity));
  }
  const movements=writes.filter(w=>w.entityType==='stockMovements'),byMovement=new Map(),saleMovements=new Map();
  for(const w of movements){const m=planned('stockMovements',w.entityId)||w.data,k=m.produtoId+':'+(m.variantId||'');
   if(w.operation!=='create'||await old('stockMovements',w.entityId)||m.operationId!==item.operationId||!numeric(m.quantidade)||m.quantidade===0||!same(m.estoqueNovo-m.estoqueAnterior,m.quantidade))fail('Movimento de estoque inválido.');
   const movementSpace=await c.space(m.spaceId);if(!createSales.length&&!cancels.length&&movementSpace.capabilities?.inventory!==true)fail('Estoque não habilitado neste espaço.');await scopeProduct(c,await old('products',m.produtoId),m.spaceId);
   if(createSales.length||cancels.length){
    if(m.vendaId!==primary.entityId||m.spaceId!==spaceId||m.tipo!==(cancels.length?'venda_desfeita':'saida_venda')||
       (cancels.length?m.quantidade<=0:m.quantidade>=0))fail('Movimento incompatível com a venda.');
    if(!saleMovements.has(k))saleMovements.set(k,[]);
    saleMovements.get(k).push(m);
   }
   else if(engagement.redemption){if(w.entityId!==engagement.redemption.stockMovementId||m.tipo!=='saida_resgate_campanha'||m.redemptionId!==engagement.redemption.id||m.campaignId!==engagement.redemption.campaignId)fail('Movimento não corresponde ao resgate autorizado.');}
   else{if(!c.has('inventory.adjust')||!['entrada','ajuste','saida'].includes(m.tipo))fail('Ajuste de estoque não autorizado.');add(m.produtoId,m.variantId,m.quantidade);}
   byMovement.set(k,(byMovement.get(k)||0)+m.quantidade);
  }
  if(canonical([...byMovement].sort())!==canonical([...deltas].sort()))fail('Movimentos não correspondem integralmente à operação.');
  const counterSale=requiredKind==='sale'&&createSales.length===1&&!cancels.length&&!sale?.onlineOrderId&&!engagement?.redemption,variantParents=new Set();
  for(const [key,delta]of deltas){
   const [pid,vid]=key.split(':'),col=vid?'productVariants':'products',id=vid||pid,value=await old(col,id),patch=planned(col,id),field=vid?'stock':'estoqueAtual';
   if(!value||!patch||!numeric(value[field])||!numeric(patch[field])||!same(patch[field]-value[field],delta))fail('Estoque deve ser alterado pelo delta autorizado.');
   if(!vid){
    const original=writes.find(w=>w.entityType===col&&w.entityId===id);
    for(const alias of ['estoque','totalStock']){
     // Validate a declared alias in the device snapshot that produced it. The
     // engine rebases each field separately, so an old derived alias in the
     // server document must not become another independent stock delta.
     if(Object.hasOwn(original.data,alias)){
      const declared=original.data[alias],unchanged=original.before?.[alias]??value[alias],
       localEnd=original.data[field]??patch[field];
      if(!numeric(declared)||!same(declared,unchanged)&&!same(declared,localEnd))
       fail('Alias de estoque divergente.');
     }
     // The authoritative stock delta was verified above against the sale and
     // its movements. Derived aliases may never change that quantity.
     if(Object.hasOwn(value,alias)||Object.hasOwn(patch,alias))patch[alias]=patch[field];
    }
   }
   const held=(await tx.get(ref(c.bid,'onlineStockReservations',stockKey({productId:pid,variantId:vid||null})))).data(),reserved=Number(held?.quantity||0),claim=sale?.onlineOrderId?await old('catalogOrders',sale.onlineOrderId):null,own=Number(claim?.reservedQuantities?.[vid?'v_'+vid:'p_'+pid]||0);
   const parent=await old('products',pid);if(vid&&value.parentProductId!==pid)fail('Variação de outro produto.');
   if(!same(reserved,Number(value.onlineReservedStock||0)))fail('Estoque insuficiente ou reservado.','failed-precondition');
   // V242.37: a counter sale already happened on a device that still had the
   // unit. When the cloud no longer covers it, the money is not refused: the
   // missing units become an automatic, auditable entry right before the sale.
   // Stock never goes negative and online reservations stay whole. Anything
   // other than the sale's own exit keeps the refusal.
   const missing=value.allowNegativeStock?0:Math.max(0,reserved-own-patch[field]),
    soldHere=(saleMovements.get(key)||[]).reduce((n,m)=>n+m.quantidade,0);
   if(missing>0.000001&&!(counterSale&&delta<0&&missing<=-delta+0.000001&&same(soldHere,delta)))fail('Estoque insuficiente ou reservado.','failed-precondition');
   if(missing>0.000001){
    patch[field]+=missing;
    if(!vid){for(const alias of ['estoque','totalStock'])if(Object.hasOwn(patch,alias))patch[alias]=patch[field];}
    else{const parentPatch=planned('products',pid);if(!parentPatch)fail('Agregado das variações divergente.');for(const f of ['estoqueAtual','estoque','totalStock'])if(numeric(parentPatch[f]))parentPatch[f]+=missing;}
    const mid='shortfall_'+digest([item.operationId,col,id]).slice(0,40),mref=ref(c.bid,'stockMovements',mid);
    if((await get(mref)).exists())fail('Ajuste da venda já existe.');
    plan.set(mref.path,{ref:mref,data:{id:mid,businessId:c.bid,spaceId,workspaceGeneration:gen(c.business),operationId:item.operationId,
     produtoId:pid,variantId:vid||null,produtoNome:String(parent?.nome||value.nome||''),tipo:'ajuste_venda_sem_saldo',quantidade:missing,
     estoqueAnterior:value[field],estoqueNovo:value[field]+missing,relatedSaleId:primary.entityId,
     observacao:'Venda registrada sem saldo suficiente na nuvem. Confira o estoque deste produto.',
     data:String((saleMovements.get(key)||[])[0]?.data||new Date().toISOString()),actorUid:c.uid,
     createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()}});
   }
   // The request expresses a delta against the device's stock. Record the
   // before/after values against the same server snapshot used for the write.
   let running=value[field]+missing;
   for(const movement of saleMovements.get(key)||[]){
    movement.estoqueAnterior=running;
    running+=movement.quantidade;
    movement.estoqueNovo=running;
   }
   if(hasVariants(parent))variantParents.add(pid);
  }
  // Checked after every line so one parent sees all of its adjusted variants.
  for(const pid of variantParents){
   const sum=await variantTotal(pid),parentPatch=planned('products',pid);
   if(!parentPatch||!same(parentPatch.totalStock??parentPatch.estoqueAtual,sum))fail('Agregado das variações divergente.');
  }
  const expectedEvent=credit?'credit_sale'+(cancels.length?'_reversal':''):payment?'payment_received':adjust?'balance_adjustment':null;
  for(const p of plan.values()){
   const col=p.ref.parent.id,id=p.ref.id,before=await old(col,id),patch=p.data;
   if(col==='processedOperations'||col==='productImportIdentifiers')continue;
   if(patch.businessId&&patch.businessId!==c.bid)fail('Destino de outra empresa.');
   if(appendOnly.has(col)&&before)fail('Evento canônico é imutável.');
   if(col==='balanceEvents'){
    if(!expectedEvent||id!==expectedEvent+':'+primary.entityId||patch.type!==expectedEvent||patch.operationId!==item.operationId||patch.sourceCollection!==primary.entityType||patch.sourceDocumentId!==primary.entityId||!expectedClient.has(patch.customerId)||!same(patch.balanceDelta,expectedClient.get(patch.customerId).balance))fail('Evento financeiro não corresponde ao efeito autorizado.');
    patch.spaceId=spaceId;continue;
   }
   if(col==='clients'){
    const expected=expectedClient.get(id),balanceDelta=Number(patch.saldo??before?.saldo??0)-Number(before?.saldo||0);
    if(before&&changed(patch,before,financialFields).length){if(!expected||expected.balance===0||!same(balanceDelta,expected.balance)||Number(patch.financialVersion)!==Number(before?.financialVersion||0)+1)fail('Saldo/versão não correspondem a um efeito financeiro autorizado.');}
    if(expected&&expected.balance!==0){const e=planned('balanceEvents',expectedEvent+':'+primary.entityId);if(!e)fail('Evento financeiro obrigatório ausente.');}
    if(expected&&expected.balance!==0){patch.openBalance=Math.abs(Math.min(0,Number(before.saldo)+expected.balance));patch.financialRevision=item.operationId;}
    if(!expected&&!before&&(Number(patch.saldo||0)!==0||Number(patch.financialVersion||0)!==0))fail('Cadastro não pode criar saldo.');
    if(!expected&&!before&&[...financialFields,...counterFields].some(key=>!['saldo','financialVersion'].includes(key)&&patch[key]!=null&&patch[key]!==0))fail('Cadastro não pode criar projeções comerciais ou financeiras.');
    if(expected){for(const [field,delta]of [['totalComprado',expected.amount],['quantidadeVendas',expected.count]])if(Object.hasOwn(patch,field)&&!same(Number(patch[field])-Number(before?.[field]||0),delta))fail('Contador não corresponde à venda.');}
    if(Object.hasOwn(patch,'fiadoHistoryVersion')&&patch.fiadoHistoryVersion!==before?.fiadoHistoryVersion)fail('Versão do histórico é exclusiva do servidor.');
    if(Object.hasOwn(patch,'fiadoOpeningBalance')&&canonical(patch.fiadoOpeningBalance)!==canonical(before?.fiadoOpeningBalance))
     fail('A confirmação do saldo é exclusiva da Central.');
    if(Object.hasOwn(patch,'fiadoHistoryActivation')&&canonical(patch.fiadoHistoryActivation)!==canonical(before?.fiadoHistoryActivation))fail('Ativação do histórico é exclusiva do servidor.');
    if(expected&&createSales.length&&credit){const legacy=before.legacyBalance??Math.abs(Math.min(0,Number(before.saldo))),newInstallment=createSales.some(w=>w.data.installmentPlan),oldInitializer=newInstallment&&before.legacyBalance===undefined&&same(patch.legacyBalance,legacy);
     if(Object.hasOwn(patch,'legacyBalance')&&!same(patch.legacyBalance,legacy)||Object.hasOwn(patch,'legacyBalanceRemaining')&&!same(patch.legacyBalanceRemaining,before.legacyBalanceRemaining??legacy)&&!(oldInitializer&&same(patch.legacyBalanceRemaining,legacy)))fail('Saldo histórico não pode ser reescrito pela venda.');
     if(newInstallment){
      // Initialize only ABSENT fields during the new sale. Publishing the
      // canonical values also replaces old clients' temporary cached defaults.
      const initial=historyAccount?.entries.filter(e=>!e.saleId).reduce((n,e)=>n+e.remainingCents,0)/100;
      for(const key of ['legacyBalance','legacyBalanceRemaining']){
       if(before[key]===undefined){if(historyAccount?.version===1)patch[key]=initial;else delete patch[key];}
       else if(oldInitializer&&key==='legacyBalanceRemaining')delete patch[key];
      }
      if(before.campaignFinanceVersion===undefined){if(historyAccount?.version===1)patch.campaignFinanceVersion=2;else delete patch.campaignFinanceVersion;}
     }
    }
    if(!expected&&before&&changed(patch,before,counterFields).length)fail('Cadastro não pode alterar projeções comerciais.');
    const metadata=changed(patch,before,Object.keys(patch)).filter(k=>!envelope.includes(k)&&!financialFields.includes(k)&&!counterFields.includes(k)&&!['atualizadoEm'].includes(k));
    const statusFields=['active','ativo','deletedAt'],statusChanged=metadata.some(k=>statusFields.includes(k));
    if(!before&&!c.has('customers.create')||before&&statusChanged&&!c.has('customers.archive')||before&&metadata.some(k=>!statusFields.includes(k))&&!c.has('customers.edit'))fail(Policy.MESSAGE);
    continue;
   }
   if(col==='products'||col==='productVariants'){
    const parent=col==='products'?{...before,...patch}:await effective('products',patch.parentProductId||before?.parentProductId);await scopeProduct(c,parent,null);
    const metadata=changed(patch,before,Object.keys(patch)).filter(k=>!envelope.includes(k)&&!stockFields.includes(k)&&!['atualizadoEm','custo','cost'].includes(k));
    if((metadata.length||!before)&&!c.has('products.edit'))fail('Sem permissão para editar produto.');
    // Marca: atributo opcional. Regra POR EMPRESA (settings/default.productRules.brandRequired) só para produto físico NOVO; serviços não exigem.
    // Retentativas já confirmadas retornam antes, pelo recibo em processedOperations.
    if(col==='products'&&Object.hasOwn(patch,'marca')&&(typeof patch.marca!=='string'||patch.marca.length>80))fail('Marca inválida (texto de até 80 caracteres).','invalid-argument');
    if(col==='products'&&!before&&(patch.itemKind??'product')!=='service'&&!String(patch.marca??'').trim()&&(await tx.get(ref(c.bid,'settings','default'))).data()?.productRules?.brandRequired===true)fail('Esta empresa exige Marca ao cadastrar produtos. Informe a marca; cadastros criados sem conexão são concluídos em Configurações → Produtos.','failed-precondition');
    if(col==='productVariants'&&before&&patch.parentProductId&&patch.parentProductId!==before.parentProductId)fail('Variação não pode mudar de produto.');
    if(col==='products'&&(!before||changed(patch,before,['spaceAccessMode','allowedSpaceIds','defaultSpaceId']).length)){
     const scoped={...before,...patch},ids=scoped.allowedSpaceIds;
     if(!c.owner&&c.member?.spaceAccess!=='all'&&(scoped.spaceAccessMode==='all_spaces'||!Array.isArray(ids)||!ids.length||ids.some(id=>!c.member?.allowedSpaceIds?.includes(id))))fail('Não é permitido ampliar o vínculo do produto para espaços não autorizados.');
     if(!['single_space','selected_spaces','all_spaces'].includes(scoped.spaceAccessMode)||!Array.isArray(ids)||ids.length>30||scoped.spaceAccessMode!=='all_spaces'&&!ids.length||scoped.spaceAccessMode==='single_space'&&(ids.length!==1||ids[0]!==scoped.defaultSpaceId))fail('Vínculo de espaço inválido.');
     for(const sid of ids)await c.space(sid);
     if(scoped.defaultSpaceId)await c.space(scoped.defaultSpaceId);
    }
    const idKey=col==='products'?id+':':(patch.parentProductId||before?.parentProductId)+':'+id;
    const variableSummary=col==='products'&&hasVariants(parent);
    if(variableSummary){const total=await variantTotal(id);for(const f of ['estoqueAtual','estoque','totalStock'])if(Object.hasOwn(patch,f)&&!same(patch[f],total))fail('Resumo do produto não corresponde às variações.');
     const controlsStock=parent.itemKind!=='service'&&!parent.semControleEstoque&&parent.controlaEstoque!==false;
     if(changed(patch,before,['hasAvailableStock']).length&&!c.has('products.edit')&&![...deltas.keys()].some(key=>key.startsWith(id+':')))fail('Disponibilidade exige o movimento autorizado do produto.');
     if(Object.hasOwn(patch,'hasAvailableStock')&&patch.hasAvailableStock!==(!controlsStock||variantAvailability.get(id)))fail('Disponibilidade não corresponde às variações canônicas.');
    }
    if(before&&changed(patch,before,stockFields).length&&!deltas.has(idKey)&&!variableSummary)fail('Estoque sem movimento autorizado.');
    if(!before&&!variableSummary&&stockFields.some(f=>numeric(patch[f])&&patch[f]!==0)){
     if(item.source==='recovery_local_orphan'||patch.source==='recovery_local_orphan')fail('Estoque histórico ausente exige revisão de origem; nenhuma entrada inicial será inventada.','failed-precondition');
     // Catalog creation retains its existing products.edit permission, but its
     // initial stock is now auditable rather than an untracked overwrite.
     const field=col==='products'?'estoqueAtual':'stock',quantity=Number(patch[field]||0);
     if(!numeric(quantity)||quantity<0||Number(patch.onlineReservedStock||0)!==0)fail('Estoque inicial inválido.');
     const initialSpace=writes.find(w=>w.entityType===col&&w.entityId===id)?.initialStockSpaceId||parent.defaultSpaceId||(parent.allowedSpaceIds?.length===1?parent.allowedSpaceIds[0]:null);
     if(!initialSpace)fail('Selecione o espaço para registrar a entrada inicial.','failed-precondition');
     const initialOrigin=await c.space(initialSpace);if(initialOrigin.capabilities?.inventory!==true||initialOrigin.capabilities?.products!==true)fail('Origem inicial sem estoque/produtos habilitados.');await scopeProduct(c,parent,initialSpace);
     if(col==='products'&&['estoque','totalStock'].some(f=>Object.hasOwn(patch,f)&&!same(patch[f],quantity)))fail('Aliases do estoque inicial divergentes.');
     const mid='initial_'+digest([item.operationId,col,id]).slice(0,40),mref=ref(c.bid,'stockMovements',mid);
     if((await get(mref)).exists())fail('Entrada inicial já existe.');
     plan.set(mref.path,{ref:mref,data:{id:mid,businessId:c.bid,spaceId:initialSpace,workspaceGeneration:gen(c.business),operationId:item.operationId,produtoId:col==='products'?id:patch.parentProductId,variantId:col==='productVariants'?id:null,tipo:'entrada_inicial',quantidade:quantity,estoqueAnterior:0,estoqueNovo:quantity,actorUid:c.uid,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()}});
    }
    continue;
   }
   if(col==='sales'){if(!events.some(w=>w.entityId===id))fail('Venda auxiliar não autorizada.');continue;}
   if(col==='payments'&&before&&id!==payment?.entityId){
    const resolving=payment?.data.confirmedConflictId===id;
    const fields=resolving?['status','applicationStatus','resolvedAt','resolutionOperationId','confirmedPaymentId','updatedAt']:['status','applicationStatus','cancelledAt','resolutionOperationId','updatedAt'];
    const supplied=originalWrites.find(w=>w.entityType==='payments'&&w.entityId===id)?.data||{};
    if(['operationId','idempotencyKey','actorUid','spaceId','clienteId','clientId','valor','amount'].some(k=>Object.hasOwn(supplied,k)&&canonical(supplied[k])!==canonical(before[k])))fail('A resolução preserva a origem do recebimento.');
    for(const k of ['operationId','idempotencyKey','actorUid','actorNameSnapshot','actorRoleSnapshot'])if(before[k]!==undefined)patch[k]=before[k];
    if(!c.has('customers.receiveDebt')||before.status!=='conflict'||before.financialAppliedAt||await old('balanceEvents','payment_received:'+id)||changed(patch,before,Object.keys(patch)).some(k=>!fields.includes(k)&&!envelope.includes(k)))fail('Um recebimento aplicado nunca pode ser reescrito por resolução de conflito.');
    if(before.spaceId)await c.space(before.spaceId);
    else if(!c.owner&&c.member?.spaceAccess!=='all')fail('Conflito sem espaço exige revisão administrativa.');
    if(resolving){if(patch.status!=='confirmed'||patch.applicationStatus!=='superseded_by_confirmation'||patch.resolutionOperationId!==item.operationId||patch.confirmedPaymentId!==payment.entityId||String(before.clienteId||before.clientId)!==String(payment.data.clienteId||payment.data.clientId))fail('Confirmação de conflito não corresponde ao novo recebimento.');}
    else if(primary||writes.length!==1||patch.status!=='cancelled'||patch.applicationStatus!=='not_applied'||patch.resolutionOperationId!=='payment-conflict-cancel:'+id)fail('Somente o conflito não aplicado pode ser encerrado sem efeitos.');
    continue;
   }
   if(col==='payments'||col==='balanceAdjustments'){if(!primary||col!==primary.entityType||id!==primary.entityId||before&&before.status!=='conflict')fail('Evento financeiro existente não pode ser reescrito.');patch.spaceId=spaceId;continue;}
   if(col==='stockMovements'||col==='paymentAllocations'){patch.spaceId=spaceId||patch.spaceId;continue;}
   const permission=permissions[col];
   const derivedTransition=['campaignProgress','campaignEvents','customerSubscriptions','customerSubscriptionEvents'].includes(col)&&((cancels.length&&c.has('sales.cancel'))||(payment&&c.has('customers.receiveDebt')));
   if(!permission||!c.has(permission)&&!derivedTransition)fail('Coleção/ação não autorizada: '+col);
   if(['campaignProgress','campaignRedemptions','rewards','customerSubscriptions','customerSubscriptionEvents','customerSegments','visits'].includes(col)&&!['internal','trial','professional','premium'].includes(c.business.subscription?.planId))fail('Recurso não incluído no plano.');
   if(col==='productFinancials')await scopeProduct(c,await effective('products',patch.productId||id),null);
   if(col==='variantFinancials'){const v=await effective('productVariants',patch.variantId||id);await scopeProduct(c,v&&await effective('products',v.parentProductId),null);}
   if(col==='saleFinancials'){const s=planned('sales',patch.saleId||id)||await old('sales',patch.saleId||id);if(!s)fail('Venda financeira ausente.');await c.space(s.spaceId);}
   if(col==='stockMovementFinancials'){const m=planned('stockMovements',patch.stockMovementId||id)||await old('stockMovements',patch.stockMovementId||id);if(!m)fail('Movimento financeiro ausente.');await c.space(m.spaceId);}
  }
 }
 async function scopeProduct(c,p,spaceId){
  if(!p||p.businessId!==c.bid||gen(p)!==gen(c.business))fail('Produto de outra empresa/geração.');
  if(!c.owner&&c.member?.spaceAccess!=='all'&&!c.member?.allowedSpaceIds?.length)fail('Nenhum espaço autorizado para este produto.');
  if(spaceId){if(!Model.allows(p,spaceId)||p.spaceAccessMode==='single_space'&&(p.defaultSpaceId!==spaceId||p.allowedSpaceIds?.length!==1||p.allowedSpaceIds[0]!==spaceId||p.spaceId&&p.spaceId!==spaceId))fail('Produto de outro espaço ou com vínculo ambíguo.');}
  else if(!c.owner&&c.member?.spaceAccess!=='all'&&p.spaceAccessMode!=='all_spaces'&&!(p.allowedSpaceIds||[]).some(id=>c.member?.allowedSpaceIds?.includes(id)))fail('Produto fora dos espaços autorizados.');
 }
 async function receipt(request){
  return db.runTransaction(async tx=>{
   const d=request.data||{},c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0},{readOnly:true});
   // Read-only session handshake. No sale/financial data or persistent marker.
   if(d.kind==='service_configuration'){
    if(!c.has('sales.create')||!c.has('products.view'))fail('Sem autorização para conferir o serviço.');
    const spaceId=validId(d.spaceId,'Espaço'),space=await c.space(spaceId);
    if(space.capabilities?.sales!==true)fail('Este espaço não permite vendas.');
    if(!Array.isArray(d.items)||!d.items.length||d.items.length>50)fail('Serviços inválidos.','invalid-argument');
    const M=require('../shared/flexible-service');
    for(const item of d.items){
     const pid=validId(item.productId,'Produto'),cid=validId(item.configurationId,'Configuração');
     const p=(await tx.get(ref(c.bid,'products',pid))).data();await scopeProduct(c,p,spaceId);
     if(!M.enabled(p)||p.active===false||p.ativo===false||p.deletedAt)fail('Serviço indisponível.','failed-precondition');
     const metadata=(await tx.get(ref(c.bid,'productFinancials',pid))).data(),config=metadata?.serviceCostConfigs?.[cid];
     if(!config)fail('A configuração do serviço ainda não foi confirmada. Aguarde a sincronização do cadastro; se persistir, abra o serviço e salve uma nova configuração. O carrinho foi preservado.','failed-precondition');
     if(item.pricingSnapshot&&(item.pricingSnapshot.model!==config.pricingModel||Number(item.pricingSnapshot.rate)!==Number(config.priceRate)))fail('A tarifa original diverge da configuração confirmada. O carrinho foi preservado.','failed-precondition');
     if(item.costConfiguration){
      if(!c.has('cost.view'))fail('Sem autorização para consultar custos.');
      if(canonical(M.costConfig(item.costConfiguration))!==canonical(M.costConfig(config)))fail('O custo original diverge da configuração confirmada. O carrinho foi preservado.','failed-precondition');
     }
    }
    return{confirmed:true,businessId:c.bid,actorUid:c.uid,workspaceGeneration:gen(c.business),spaceId,request:d.items};
   }
   if(d.kind==='sync_protocol')return{operationalReadPolicyVersion:1,protocolVersion:1,permissionsVersion:2,fiadoHistoryReadVersion:1,paymentRecoveryReadVersion:1,queueRecoveryVersion:1,minClientRelease:require('../shared/operational-privacy-policy').restricted(c.member)?224:202,channel:'commitOperationalSync',businessId:c.bid,workspaceGeneration:gen(c.business)};
   if(d.kind==='queued_operation_status'){
    const operationId=operationalId(d.operationId,'Operação'),workspaceGeneration=gen(c.business);
    if(typeof d.payloadHash!=='string'||!/^[a-f0-9]{64}$/.test(d.payloadHash))fail('Identificação do conteúdo inválida.','invalid-argument');
    const [marker,archive,review]=await Promise.all(['processedOperations','syncIncidentArchives','saleRecoveryOperations'].map(col=>tx.get(ref(c.bid,col,operationId))));
    const result=status=>({version:1,status,operationId,businessId:c.bid,workspaceGeneration});
    if(archive.exists||review.exists||marker.data()?.status==='archived_without_effects')return result('review');
    if(!marker.exists)return result('absent');
    const data=marker.data();
    if((data.actorUid||data.ownerId)!==c.uid||data.businessId!==c.bid||gen(data)!==workspaceGeneration)
     fail('Comprovante fora da sessão autorizada.');
    if(data.requestHash!==d.payloadHash||data.authorizationVersion!==1||data.status!=='processed')return result('review');
    const applied=data.queueRecoveryVersion===1?data.queueRecoveryApplied===true:
      ['simple','stock_entry','stock_adjustment','sale'].includes(data.eventKind);
    if(applied&&data.queueRecoveryPaymentId){
     const paymentId=operationalId(data.queueRecoveryPaymentId,'Recebimento');
     if(!await readAppliedQueuePayment(tx,c,paymentId,operationId))return result('review');
    }
    return result(applied?'applied':'review');
   }
   if(d.kind==='message_space_templates')return require('./message-space-template-service').handle({tx,c,ref,d,now:now()});
   if(['fiado_conditions','fiado_conditions_list'].includes(d.kind))
    return require('./fiado-conditions-service').handler({tx,c,ref,d,now:now()});
   if(['fiado_space_regularization_preview','fiado_space_regularization_status'].includes(d.kind))
    return require('./fiado-space-regularization').handler({tx,c,ref,d,now:now()});
   if(d.kind==='fiado_account')return {businessId:c.bid,workspaceGeneration:gen(c.business),account:await require('./fiado-account-service').loadFiadoAccount({tx,c,ref,clientId:validId(d.clientId,'Cliente'),now:now(),includeTraditional:d.fiadoHistoryVersion===1,historyProofVersion:d.fiadoHistoryVersion===1?1:0})};
   if(d.kind==='fiado_receipt_route')return decideReceiptRoute({tx,c,ref,clientId:validId(d.clientId,'Cliente'),spaceId:validId(d.spaceId,'Espaço'),now:now(),scopedReceiptVersion:d.scopedReceiptVersion,receiptProofVersion:d.receiptProofVersion,useAccount:true});
   if(d.kind==='payment_confirmation')return paymentConfirmationRead({tx,c,d,ref,now:now()});
   if(d.kind==='payment_recovery_status')return require('./payment-recovery-policy').status({tx,c,d:{...d,operationId:operationalId(d.operationId,'Operação'),paymentId:operationalId(d.paymentId,'Recebimento'),clientId:validId(d.clientId,'Cliente')},ref});
   if(!c.has('sales.create')&&!c.has('sales.cancel'))fail('Sem acesso operacional.');
   const sid=validId(d.saleId,'Venda'),op=operationalId(d.operationId,'Operação'),s=(await tx.get(ref(c.bid,'sales',sid))).data();
   const reversal=d.kind==='sale_undo';
   if(!s||(reversal?s.cancelOperationId!==op:s.operationId!==op)||s.spaceId!==d.spaceId||gen(s)!==gen(c.business))fail('Venda de outra operação.');
   await c.space(s.spaceId);
   const marker=(await tx.get(ref(c.bid,'processedOperations',op))).data(),e=(await tx.get(ref(c.bid,'balanceEvents',(reversal?'credit_sale_reversal:':'credit_sale:')+sid))).data();
   return{confirmed:!!marker&&!!e&&(reversal?s.active===false&&s.financialReversalEventId:s.financialAppliedAt)!=null&&e.operationId===op&&e.customerId===(s.clienteId||s.customerId)&&e.sourceDocumentId===sid&&cents(e.balanceDelta)===(reversal?1:-1)*cents(s.valorFinal??s.valorTotal)};
  },['fiado_receipt_route','payment_confirmation','queued_operation_status','message_space_templates','fiado_conditions','fiado_conditions_list','fiado_space_regularization_preview','fiado_space_regularization_status'].includes(request.data?.kind)?{readOnly:true}:undefined);
 }
 async function recognizePreservedPayment(request) {
  const d=request.data||{};
  return db.runTransaction(async tx=>{
   const c=await context(tx,request,{businessId:d.businessId,userId:request.auth?.uid,workspaceGeneration:d.workspaceGeneration??0},{readOnly:true});
   return require('./preserved-payment-recognition').recognizePreservedPayment({tx,c,d,ref});
  },{readOnly:true});
 }
 // Internal authorization shared by typed maintenance commands, not a callable.
 return{commit,receipt,recognizePreservedPayment,authorize:context};
}
// Exported read-only so typed maintenance commands honor the same containment switch.
module.exports={operationalCommitService,operationalPermissions,HISTORY_ACTIVATION_ENABLED};
