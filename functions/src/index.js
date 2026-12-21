'use strict';

const crypto=require('node:crypto');
const {initializeApp}=require('firebase-admin/app');
const {getFirestore,FieldValue,Timestamp}=require('firebase-admin/firestore');
const {onCall,onRequest,HttpsError}=require('firebase-functions/v2/https');
const {onSchedule}=require('firebase-functions/v2/scheduler');
const {onDocumentCreated,onDocumentWritten}=require('firebase-functions/v2/firestore');
const {defineSecret,defineString}=require('firebase-functions/params');
const {logger}=require('firebase-functions');
const {mercadoPagoService,billingExternalReference,normalizeDeviceSessionId,providerErrorDiagnostics}=require('./services/mercado-pago-service');
const {normalizeBillingPayerEmail,providerIndicatesPayerEmailMismatch}=require('./services/billing-payer-service');
const {permissionService}=require('./services/permission-service');
const {onlineStoreService}=require('./services/online-store-service');
const {onlineOrderService}=require('./services/online-order-service');
const {storeCustomerAccessService}=require('./services/store-customer-access-service');
const {onlineLoyaltyConfig}=require('./services/online-loyalty-config');
const {productSpreadsheetService}=require('./services/product-spreadsheet-service');
const {legacyPlanTransitionService,assertLegacyCheckoutReady}=require('./services/legacy-plan-transition-service');
const {requirePlan,getPlan,planBilling}=require('./services/plan-service');
const {pendingSubscription,sanitize,computeAccess}=require('./services/subscription-service');
const {firestoreSubscriptionService}=require('./services/firestore-subscription-service');
const {validateWebhookSignature,eventId,eventData,webhookReplayReason,readWebhookResource}=require('./services/webhook-service');
const {CouponError}=require('./services/coupon-service');
const {couponFirestoreService}=require('./services/coupon-firestore-service');
const {onboardingService}=require('./services/onboarding-service');
const {requirePaymentMethod,providerPaymentResult,recurringEntitlementDecision}=require('./services/billing-payment-method-service');
const {resolveSubscriptionIdFromPayment}=require('./services/subscription-payment-link-service');
const {pixBillingService,orderDetails,pixDetails,pendingManualSubscription,pendingPixSubscription,publicAttempt}=require('./services/pix-billing-service');
const {normalizeManualCardPayment}=require('./services/manual-card-service');
const {publicCardPaymentDiagnostic}=require('./services/card-payment-diagnostic-service');
const {attemptStatePatch,isTerminalAttempt}=require('./services/billing-attempt-state-service');
const {billingCheckoutReservation,providerKey,contractId,stopped}=require('./services/billing-checkout-reservation-service');
const {recoverCheckoutProvider,validateCheckoutProvider,verifyStoppedContract,unresolved}=require('./services/billing-checkout-provider-service');
const {financialIncomeService}=require('./services/financial-income-service');
const {customerAccountService}=require('./services/customer-account-service');
const {customerAccountBackfillService}=require('./services/customer-account-backfill-service');
const {customerBalanceAdjustmentService}=require('./services/customer-balance-adjustment-service');
const {customerAccountMigrationService}=require('./services/customer-account-migration-service');
const {customerAccountOpeningService}=require('./services/customer-account-opening-service');
const {customerAccountAuditService}=require('./services/customer-account-audit-service');
const {activityEventService}=require('./services/activity-event-service');
const {teamAccessService}=require('./services/team-access-service');
const {saleCostService}=require('./services/sale-cost-service');
const {projectInWorkspace}=require('./services/workspace-projection');
const {workspaceWriteFence}=require('./services/workspace-write-fence');
const {assertWritable}=require('./services/workspace-reset-policy');
const {getStorage}=require('firebase-admin/storage');
const {workspaceAssetsService}=require('./services/workspace-assets-service');
const {businessResetService}=require('./services/business-reset-service');
const {terminalPaymentService}=require('./terminal-payments/terminal-payment-service');

initializeApp();
const db=getFirestore(),REGION='southamerica-east1';
const saleRecoveries=require('./services/sale-recovery-service').saleRecoveryService(db,{FieldValue});
const RECOVERY_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:60,maxInstances:3};
exports.readOperationalWorkspace=onCall(RECOVERY_OPTIONS,request=>require('./services/operational-read-service').operationalReadService(db).read(request));
exports.authorizeOperationalSaleRead=onCall(RECOVERY_OPTIONS,request=>require('./services/operational-read-service').operationalReadService(db).authorize(request));
const nativeAccountScope=process.env.VECONI_ACCOUNT_NATIVE_SCOPE ?? null;
const operationalCommits=require('./services/operational-commit-service').operationalCommitService(db,{nativeAccountScope});
const priorSales=require('./services/prior-sale-service').priorSaleService(db,{enabled:process.env.PRIOR_SALES_ENABLED!=='false',nativeAccountScope});
exports.previewPriorSale=onCall(RECOVERY_OPTIONS,request=>priorSales.preview(request));
exports.confirmPriorSale=onCall(RECOVERY_OPTIONS,request=>priorSales.confirm(request));
const {operationalCallable}=require('./shared/operational-callable');
exports.commitOperationalSync=onCall(RECOVERY_OPTIONS,operationalCallable(request=>operationalCommits.commit(request),{requireProtocol:true}));
exports.getOperationalSyncReceipt=onCall(RECOVERY_OPTIONS,request=>operationalCommits.receipt(request));
const deviceManagement=require('./services/device-management-service').deviceManagementService(db,{publishedVersion:()=>require('./services/published-release').fetchPublishedVersion()});
exports.reportDeviceVersion=onCall(RECOVERY_OPTIONS,request=>deviceManagement.report(request));
exports.manageDeviceVersions=onCall(RECOVERY_OPTIONS,request=>deviceManagement.admin(request));
exports.getPreservedPaymentRecognition=onCall(RECOVERY_OPTIONS,request=>operationalCommits.recognizePreservedPayment(request));
const financialMaintenance=require('./services/financial-maintenance-service').financialMaintenanceService(db);
exports.commitFinancialMaintenance=onCall(RECOVERY_OPTIONS,request=>financialMaintenance.commit(request));
// Conta por Espaço: carga auditada (Fase 2) e comando único de ajuste de saldo (Fase 3).
exports.manageCustomerAccounts=onCall({region:REGION,memory:'512MiB',timeoutSeconds:300,maxInstances:4},request=>{
 const kind=request.data?.kind,adjustments=customerBalanceAdjustmentService(db);
 if(kind==='customer_balance_adjustment_preview')return adjustments.preview(request);
 if(kind==='customer_balance_adjustment_history')return adjustments.history(request);
 if(kind==='customer_balance_adjustment')return adjustments.commit(request);
 if(kind==='customer_account_migration_preview')return customerAccountMigrationService(db).preview(request);
 if(kind==='customer_account_migration')return customerAccountMigrationService(db).commit(request);
 if(kind==='customer_account_opening_preview')return customerAccountOpeningService(db).preview(request);
 if(kind==='customer_account_opening')return customerAccountOpeningService(db).commit(request);
 if(kind==='customer_account_audit')return customerAccountAuditService(db).audit(request);
 if(kind==='customer_account_reconcile')return customerAccountAuditService(db).reconcile(request);
 if(kind==='customer_account_readiness')return customerAccountAuditService(db).readiness(request);
 return customerAccountBackfillService(db).handle(request);
});
const saleCancellations=require('./services/sale-cancellation-service').saleCancellationService(db,{allowNewCancellations:true,projectFinancial:(businessId,saleId,sale)=>financialIncomeService(db).projectSale(businessId,saleId,sale)});
exports.previewSaleCancellation=onCall(RECOVERY_OPTIONS,request=>saleCancellations.preview(request));
// Controle de Caixa: camada de sessão sobre vendas, recebimentos e Financeiro existentes.
const cashRegister=require('./services/cash-register-service').cashRegisterService(db,{bucket:()=>getStorage().bucket()});
exports.cashRegisterCommand=onCall({region:REGION,memory:'256MiB',timeoutSeconds:60,maxInstances:5},request=>cashRegister.command(request));
exports.confirmSaleCancellation=onCall(RECOVERY_OPTIONS,request=>saleCancellations.confirm(request));
const manageConsignment = require('./services/consignment-service').consignmentService(db);
exports.manageConsignment = onCall(RECOVERY_OPTIONS, manageConsignment);
const exchanges=require('./services/sale-exchange-service').saleExchangeService(db);
exports.quoteSaleExchange=onCall(RECOVERY_OPTIONS,request=>exchanges.quote(request));
exports.confirmSaleExchange=onCall(RECOVERY_OPTIONS,request=>exchanges.confirm(request));
exports.listSaleExchanges=onCall(RECOVERY_OPTIONS,request=>exchanges.list(request));
exports.lookupSaleExchange=onCall(RECOVERY_OPTIONS,request=>exchanges.lookup(request));
exports.listSaleExchangeAdjustments=onCall(RECOVERY_OPTIONS,request=>exchanges.adjustments(request));
exports.checkSaleExchangeUndo=onCall(RECOVERY_OPTIONS,request=>exchanges.checkUndo(request));
const exchangeCredit=require('./services/exchange-credit-service').creditService(db);
exports.getExchangeCreditBalance=onCall(RECOVERY_OPTIONS,request=>exchangeCredit.available(request));
exports.quoteExchangeCreditSale=onCall(RECOVERY_OPTIONS,request=>exchangeCredit.quote(request));
exports.confirmExchangeCreditSale=onCall(RECOVERY_OPTIONS,request=>exchangeCredit.confirm(request));
exports.getExchangeCreditSaleStatus=onCall(RECOVERY_OPTIONS,request=>exchangeCredit.status(request));
exports.cancelExchangeCreditSale=onCall(RECOVERY_OPTIONS,request=>exchangeCredit.cancel(request));
exports.projectExchangeIncome=onDocumentCreated({document:'businesses/{businessId}/saleExchanges/{exchangeId}',region:REGION,retry:true},event=>financialIncomeService(db).projectExchange(event.params.businessId,event.params.exchangeId,event.data.data()));
exports.submitSaleRecovery=onCall(RECOVERY_OPTIONS,request=>saleRecoveries.submit(request));
exports.listSaleRecoveryReviews=onCall(RECOVERY_OPTIONS,request=>saleRecoveries.list(request));
exports.getSaleRecoveryOriginal=onCall(RECOVERY_OPTIONS,request=>saleRecoveries.original(request));
exports.decideSaleRecovery=onCall(RECOVERY_OPTIONS,request=>saleRecoveries.decide(request));
const syncIncidents=require('./services/sync-incident-service').syncIncidentService(db,{FieldValue});
exports.archiveSyncIncident=onCall(RECOVERY_OPTIONS,request=>syncIncidents.archive(request));
exports.getSyncIncidentArchive=onCall(RECOVERY_OPTIONS,request=>syncIncidents.get(request));
exports.createSpreadsheetProducts=onCall({region:REGION,memory:'512MiB',timeoutSeconds:120,maxInstances:5},request=>productSpreadsheetService(db,{FieldValue}).createProducts(request));
exports.correctSpreadsheetIdentifiers=onCall({region:REGION,memory:'512MiB',timeoutSeconds:120,maxInstances:5},request=>productSpreadsheetService(db,{FieldValue}).correctIdentifiers(request));
const financialSpaceAutomation=()=>require('./services/financial-space-automation-service').financialSpaceAutomationService(db);
exports.configureFinancialSpaceAutomation=onCall(RECOVERY_OPTIONS,request=>financialSpaceAutomation().configure(request));
exports.readFinancialSpaceAutomation=onCall(RECOVERY_OPTIONS,request=>financialSpaceAutomation().read(request));
exports.financialIncomeRoutingCommand=onCall(RECOVERY_OPTIONS,request=>financialSpaceAutomation().routingCommand(request));
const MP_TOKEN=defineSecret('MERCADO_PAGO_ACCESS_TOKEN');
const MP_TEST_TOKEN=defineSecret('MERCADO_PAGO_ACCESS_TOKEN_TEST');
const MP_WEBHOOK_SECRET=defineSecret('MERCADO_PAGO_WEBHOOK_SECRET');
const MP_ENV=defineString('MERCADO_PAGO_ENV',{default:'production'});
// Production remains disabled until the complete reset release is validated.
const MP_PUBLIC_KEY=defineString('MERCADO_PAGO_PUBLIC_KEY',{default:''});
const APP_URL=defineString('ADI_FESTA_APP_URL',{default:'https://veconi.app.br'});
const MP_WEBHOOK_URL=defineString('MERCADO_PAGO_WEBHOOK_URL',{default:'https://southamerica-east1-adi-festa-controle.cloudfunctions.net/receiveWebhook?source_news=webhooks'});
const FUNCTION_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:20,secrets:[MP_TOKEN,MP_TEST_TOKEN]};
const TERMINAL_PAYMENT_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:20};
exports.getPerformancePage=onCall({region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:10},request=>require('./services/performance-read-service').performanceReadService(db).page(request));
exports.deleteWorkspaceAsset=onCall({region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:10},request=>workspaceAssetsService(db,getStorage().bucket()).remove(request));
function resetEnabled(){return process.env.FUNCTIONS_EMULATOR==='true'||process.env.VECONI_WORKSPACE_RESET_ENABLED==='true';}
function resetService(){return businessResetService(db,{bucket:getStorage().bucket(),autoDispatch:true,assertInfrastructureReady:()=>{if(!resetEnabled())throw new HttpsError('failed-precondition','A restauração está indisponível enquanto a validação de segurança é concluída.');}});}
const RESET_OPTIONS={region:REGION,memory:'512MiB',timeoutSeconds:120,maxInstances:5};
exports.getBusinessResetCapability=onCall(RESET_OPTIONS,async request=>{
  const context=await permissions().authenticatedContext(request,request.data?.businessId);
  return{enabled:resetEnabled(),businessId:context.business.id,workspaceReset:context.business.workspaceReset||null,realIntegratedPayments:context.business.workspaceHasRealIntegratedPayments===true};
});
exports.requestBusinessReset=onCall(RESET_OPTIONS,request=>resetService().request(request));
exports.retryBusinessReset=onCall(RESET_OPTIONS,request=>resetService().retry(request));
exports.processBusinessReset=onDocumentWritten({region:REGION,memory:'512MiB',timeoutSeconds:540,maxInstances:3,retry:true,document:'businesses/{businessId}/workspaceResetJobs/{operationId}'},async event=>{
  const after=event.data?.after.data(),before=event.data?.before.data();
  if(!after||after.autoDispatch!==true||after.status==='COMPLETED'||before&&before.requestEpoch===after.requestEpoch)return;
  try{await resetService().run(event.params.businessId,event.params.operationId);}
  catch(error){
    logger.error('[BUSINESS RESET WORKER]',{businessId:event.params.businessId,operationId:event.params.operationId,code:error.code||'reset-failed'});
    // An execution that already persisted FAILED waits for explicit owner retry.
    // Lease contention must retry later (including after a killed worker).
    const job=await db.doc(`businesses/${event.params.businessId}/workspaceResetJobs/${event.params.operationId}`).get();
    if(!['FAILED','COMPLETED'].includes(job.data()?.status))throw error;
  }
});
const CATALOG_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:20,maxInstances:30};
const onlineStores=onlineStoreService(db);
const publicStock=require('./services/online-store-stock-projection').onlineStoreStockProjection(db);
const PUBLIC_STOCK_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:120,maxInstances:5,retry:true};
const projectPublicStock=kind=>async event=>{
  const result=await publicStock.handle({businessId:event.params.businessId,documentId:event.params.documentId,kind,
    before:event.data?.before.exists?event.data.before.data():null,after:event.data?.after.exists?event.data.after.data():null});
  if(!result.skipped)logger.info('[ONLINE_STORE_AVAILABILITY]',{businessId:event.params.businessId,documentId:event.params.documentId,kind,...result});
  return result;
};
exports.projectOnlineProductAvailability=onDocumentWritten({...PUBLIC_STOCK_OPTIONS,document:'businesses/{businessId}/products/{documentId}'},projectPublicStock('product'));
exports.projectOnlineVariantAvailability=onDocumentWritten({...PUBLIC_STOCK_OPTIONS,document:'businesses/{businessId}/productVariants/{documentId}'},projectPublicStock('variant'));
const {auditOnline}=require('./shared/online-audit');
// O editor percorre até 3.000 produtos por abertura: mais memória e menos aberturas juntas por instância, só aqui.
const STORE_EDITOR_OPTIONS={...CATALOG_OPTIONS,memory:'512MiB',concurrency:10};
exports.getOnlineStore=onCall(STORE_EDITOR_OPTIONS,request=>onlineStores.load(request));
exports.saveOnlineStore=onCall(CATALOG_OPTIONS,request=>auditOnline('STORE_CONFIGURATION',request,()=>onlineStores.save(request)));
// Acesso do consumidor (telefone + senha) e resgates em pontos na loja: só em empresas liberadas no painel master.
const STORE_AUTH_PEPPER=defineSecret('STORE_AUTH_PEPPER');
const STORE_ACCESS_OPTIONS={...CATALOG_OPTIONS,secrets:[STORE_AUTH_PEPPER]};
let storeAccessInstance=null;
const storeAccess=()=>storeAccessInstance||=storeCustomerAccessService(db,{pepper:STORE_AUTH_PEPPER.value()});
exports.storeCustomerAccess=onCall(STORE_ACCESS_OPTIONS,request=>storeAccess().consumer(request));
exports.manageStoreCustomerAccess=onCall(STORE_ACCESS_OPTIONS,request=>storeAccess().manage(request));
const consumerIdentity={resolve:(...args)=>storeAccess().consumerIdentity.resolve(...args),revalidate:(...args)=>storeAccess().consumerIdentity.revalidate(...args)};
const onlineOrders=onlineOrderService(db,{consumerIdentity,refundsEnabled:process.env.VECONI_ONLINE_POINTS_REFUNDS_ENABLED==='true'});
// A liberação é conferida de novo dentro da transação do resgate (consumerIdentity.resolve). Pausado, o cliente ainda
// consulta saldo, extrato e pedidos e cancela o que pediu; só não pede nada novo.
exports.onlinePointsCheckout=onCall(STORE_ACCESS_OPTIONS,async request=>{
  const store=await storeAccess().storeContext(request.data?.catalogToken);
  if(!store.loyalty&&['offers','preview','submit'].includes(request.data?.action))throw new HttpsError('failed-precondition','Os resgates em pontos estão pausados nesta loja. Seus pedidos continuam na sua conta.');
  return onlineOrders.loyalty.consumer(request);
});
const loyaltyConfig=onlineLoyaltyConfig(db);
exports.manageOnlineLoyaltyConfig=onCall(CATALOG_OPTIONS,request=>loyaltyConfig.manage(request));
// A confirmação pelo lojista revalida o vínculo do consumidor: precisa da mesma chave do acesso.
exports.manageOnlinePointsOrder=onCall(STORE_ACCESS_OPTIONS,request=>onlineOrders.loyalty.manage(request));
exports.getOnlineOrderStatus=onCall(CATALOG_OPTIONS,request=>onlineOrders.status(request));
exports.changeOnlineOrderStatus=onCall(CATALOG_OPTIONS,request=>auditOnline('ORDER_STATUS',request,()=>onlineOrders.change(request)));
exports.claimOnlineOrderFinalization=onCall(CATALOG_OPTIONS,request=>auditOnline('SALE_CLAIM',request,()=>onlineOrders.claim(request)));
exports.acknowledgeOnlineOrderFinalization=onCall(CATALOG_OPTIONS,request=>auditOnline('SALE_COMPLETED',request,()=>onlineOrders.acknowledge(request)));
exports.expireOnlineOrderReservations=onSchedule({region:REGION,schedule:'every 1 minutes',memory:'256MiB',timeoutSeconds:120,maxInstances:1},async()=>{
  const result=await require('./services/online-order-expiry').onlineOrderExpiry(db).sweep();
  logger.info('[ONLINE_ORDER_EXPIRY_FINISHED]',result);
});
const ONBOARDING_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:20,maxInstances:20};
const validCatalogToken=value=>/^[A-Za-z0-9_-]{20,128}$/.test(String(value||''));
const normalizePhone=value=>{let digits=String(value||'').replace(/\D/g,'');digits=digits.replace(/^0+/,'');if(digits.length===10||digits.length===11)digits=`55${digits}`;return digits};
const validPhone=value=>/^55\d{10,11}$/.test(value);
const sha=value=>crypto.createHash('sha256').update(String(value||'')).digest('hex');
async function requireBusinessFeature(businessId,feature,featureKey){const snapshot=await db.doc(`businesses/${businessId}`).get(),business=snapshot.data()||{},access=computeAccess(business.subscription||{}),plan=getPlan(access.planId);if(!snapshot.exists||business.active===false||!access.canMutate||(!access.unlimited&&access.features?.[feature]!==true))throw new HttpsError('failed-precondition','Uma assinatura ativa é necessária para concluir esta ação.',{code:'subscription_feature_required',feature:featureKey,requiredPlan:'professional'});return{business,access}}
async function requireFinancialSpaceFeature(uid,space){
  const scope=space.businessId||space.linkedBusinessId||(await db.doc(`users/${uid}`).get()).data()?.businessId;
  if(!scope)throw new HttpsError('failed-precondition','Empresa necessária para acessar o Financeiro.');
  return requireBusinessFeature(scope,'financeAdvanced','finance.view');
}
const maskPublicPhone=value=>{const phone=normalizePhone(value),tail=phone.slice(-5);return tail?`•••••-${tail}`:''};
const maskPublicName=value=>{const parts=String(value||'Cliente').trim().split(/\s+/);return parts.length>1?`${parts[0]} ${parts.at(-1).slice(0,1)}.`:parts[0]};
const INVALID_CRM_SALE_STATUSES=new Set(['cancelado','cancelada','cancelled','canceled','desfeito','desfeita','venda_desfeita','estornado','estornada','refunded']);
const effectiveSale=snapshot=>{
  if(!snapshot?.exists)return null;
  const sale=snapshot.data()||{},clientId=String(sale.clienteId||sale.clientId||sale.customerId||''),status=String(sale.status||sale.saleStatus||sale.tipo||'').trim().toLowerCase(),rawDate=sale.data||sale.createdAt||sale.criadoEm,date=typeof rawDate?.toDate==='function'?rawDate.toDate().toISOString():String(rawDate||'');
  if(sale.deletedAt||sale.active===false||sale.ativo===false||INVALID_CRM_SALE_STATUSES.has(status)||!clientId||!date)return null;
  return{clientId,value:Number(sale.valorFinal??sale.valorTotal??sale.total??sale.amount??0),items:(sale.itens||sale.items||[]).reduce((sum,item)=>sum+Number(item.quantidade??item.quantity??0),0),date,...(sale.recordingMode==='prior_sale'?{month:require('./shared/prior-sale-policy').day(date).slice(0,7)}:{})};
};
async function enforcePublicRateLimit(request,catalogToken,action,limit){const ip=String(request.rawRequest?.ip||request.rawRequest?.headers?.['x-forwarded-for']||'unknown').split(',')[0].trim(),bucket=Math.floor(Date.now()/(15*60*1000)),ref=db.doc(`publicRateLimits/${sha(`${action}:${catalogToken}:${ip}:${bucket}`)}`);await db.runTransaction(async transaction=>{const snapshot=await transaction.get(ref),count=Number(snapshot.data()?.count||0);if(count>=limit)throw new HttpsError('resource-exhausted','Muitas tentativas. Aguarde alguns minutos.');transaction.set(ref,{action,catalogHash:sha(catalogToken).slice(0,16),count:count+1,expiresAt:Timestamp.fromMillis(Date.now()+30*60*1000),updatedAt:FieldValue.serverTimestamp()},{merge:true})})}
async function publicCatalog(request){const catalogToken=String(request.data?.catalogToken||'').trim();if(!validCatalogToken(catalogToken))throw new HttpsError('invalid-argument','Catálogo inválido.');const ref=db.doc(`publicCatalogs/${catalogToken}`),snapshot=await ref.get();if(!snapshot.exists)throw new HttpsError('not-found','Catálogo não encontrado.');const catalog=snapshot.data()||{};if(catalog.legacyStoreRetired||catalog.schemaVersion<6||catalog.catalogType!=='space_store'||!catalog.spaceId)throw new HttpsError('failed-precondition','A loja antiga foi desativada. Use o novo link da loja por espaço.');if(catalog.active!==true||catalog.catalogVisible===false)throw new HttpsError('failed-precondition','Catálogo indisponível.');return{catalogToken,ref,catalog}}
function withinCatalogHours(catalog,date=new Date()){if(catalog.acceptOutsideHours||catalog.scheduleMode!=='weekly')return true;const timezone=catalog.timezone||'America/Sao_Paulo',parts=new Intl.DateTimeFormat('en-US',{timeZone:timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date),part=type=>parts.find(item=>item.type===type)?.value||'',day=part('weekday').toLowerCase(),entry=catalog.weeklyHours?.[day];if(!entry||entry.closed===true||!entry.open||!entry.close)return false;const current=`${part('hour')}:${part('minute')}`;return current>=entry.open&&current<=entry.close}

async function catalogWrite(context,request,action){
  const businessId=context.catalog.businessId,workspaceGeneration=request.data?.workspaceGeneration??0;
  return workspaceWriteFence(db,{businessId,workspaceGeneration}).runTransaction(async transaction=>{
    const current=await transaction.get(context.ref);
    if(!current.exists||current.data().businessId!==businessId||(current.data().workspaceGeneration??0)!==workspaceGeneration)
      throw new HttpsError('failed-precondition','Este catálogo mudou. Abra o link atualizado.');
    return action(transaction,workspaceGeneration);
  });
}
async function financialResourceWrite(request,spaceRef,expectedResource,patch=null){
  return db.runTransaction(async transaction=>{
    const spaceSnapshot=await transaction.get(spaceRef),space=spaceSnapshot.data(),current=await transaction.get(expectedResource.ref);
    if(!space||space.ownerUid!==request.auth?.uid||!current.exists||!current.updateTime.isEqual(expectedResource.updateTime))
      throw new HttpsError('failed-precondition','Os dados financeiros mudaram. Atualize antes de continuar.');
    const businessId=space.businessId||space.linkedBusinessId;
    if(businessId){
      if(space.businessId&&space.linkedBusinessId&&space.businessId!==space.linkedBusinessId)throw new HttpsError('failed-precondition','Vínculo financeiro divergente.');
      const business=await transaction.get(db.doc(`businesses/${businessId}`));
      assertWritable(business.data(),request.data?.workspaceGeneration??0);
    }
    if(patch)transaction.update(expectedResource.ref,patch);
    else transaction.delete(expectedResource.ref);
  });
}

const token=()=>MP_ENV.value()==='test'?MP_TEST_TOKEN.value():MP_TOKEN.value();
const mp=()=>mercadoPagoService({accessToken:token()});
const permissions=()=>permissionService(db);
const providerStore=()=>firestoreSubscriptionService(db);
const coupons=()=>couponFirestoreService(db);
const pixBilling=()=>pixBillingService(db);
const financialIncome=()=>financialIncomeService(db);
const activityEvents=()=>activityEventService(db,{FieldValue,Timestamp});
const teamAccess=()=>teamAccessService(db,{FieldValue,Timestamp,appUrl:APP_URL.value()});
const saleCosts=()=>saleCostService(db,{FieldValue});
const terminalPayments=()=>terminalPaymentService(db,{permissionService,simulatorEnabled:()=>process.env.TERMINAL_PAYMENT_SIMULATOR_ENABLED==='true'});
const iso=()=>new Date().toISOString();
async function finishLegacyMigration(result){
  if(result?.subscription?.legacyMigration?.status!=='cancellation_pending')return;
  try{await legacyPlanTransitionService(db,mp()).process(result.businessId);}catch(error){logger.error('[LEGACY_CANCEL_RETRY_REQUIRED]',{businessId:result.businessId,code:String(error.code||'provider-error'),newPlanActive:true});}
}
async function latestCardPaymentDiagnostic(subscriptionId){
  const search=await mp().searchAuthorizedPayments(subscriptionId,{limit:10}),rows=Array.isArray(search?.results)?search.results:[];
  if(!rows.length)return null;
  const authorized=[...rows].sort((a,b)=>new Date(b.last_modified||b.date_created||0)-new Date(a.last_modified||a.date_created||0))[0],paymentId=String(authorized?.payment?.id||'').trim();
  const payment=paymentId?await mp().getPayment(paymentId):{};
  return publicCardPaymentDiagnostic(payment,authorized);
}
function terminalCardCheckoutDiagnostic(provider){
  const status=String(provider?.status||'').trim().toLowerCase();
  if(!['cancelled','canceled','expired'].includes(status))return null;
  return{paymentId:null,authorizedPaymentId:null,status:'not_created',statusDetail:null,paymentMethodId:null,paymentTypeId:null,issuerId:null,transactionAmount:Number(provider?.auto_recurring?.transaction_amount)||null,dateCreated:provider?.date_created||null,dateLastUpdated:provider?.last_modified||null,rejected:true,message:'O checkout foi encerrado antes da aprovação. Tente outro cartão ou pague por Pix.'};
}
async function reconcileCardBillingAttempt({subscriptionId,source='provider_reconciliation',expectedBusinessId=null,cancelIfAbandoned=false,verifiedProvider=null,eventId=null}){
  const store=providerStore(),index=await store.resolveIndex(subscriptionId);
  if(!index?.businessId)throw Object.assign(Error('Assinatura sem índice interno.'),{code:'subscription-index-not-found'});
  if(expectedBusinessId&&index.businessId!==expectedBusinessId)throw Object.assign(Error('Empresa divergente na reconciliação.'),{code:'subscription-business-mismatch'});
  let provider;
  try{provider=verifiedProvider||await mp().getSubscription(subscriptionId)}catch(error){
    if(error?.status!==404||source==='webhook')throw error;
    const now=iso(),attemptId=String(index.internalSubscriptionId||''),patch=attemptStatePatch({currentStatus:index.status,providerStatus:'not_found',paymentStatus:null,statusDetail:null,now,source});patch.status='provider_not_found';patch.closedAt=now;patch.closeReason='provider_not_found';
    const batch=db.batch();batch.set(db.doc(`subscriptionIndex/${subscriptionId}`),patch,{merge:true});batch.set(db.doc(`businesses/${index.businessId}/subscriptionIntents/${subscriptionId}`),patch,{merge:true});if(/^[a-zA-Z0-9_-]{16,100}$/.test(attemptId))batch.set(db.doc(`businesses/${index.businessId}/billingCheckoutAttempts/${attemptId}`),patch,{merge:true});await batch.commit();
    logger.warn('[BILLING_ATTEMPT_CLOSED]',{businessId:index.businessId,subscriptionId,attemptId,reason:'provider_not_found',source});return{index,provider:null,payment:null,attempt:patch,providerNotFound:true};
  }
  let payment=null;try{payment=await latestCardPaymentDiagnostic(subscriptionId)}catch(error){logger.warn('[BILLING_PROVIDER_STATUS]',{businessId:index.businessId,subscriptionId,source,status:String(provider?.status||''),diagnosticUnavailable:true,code:error?.code||'unknown'})}
  payment=payment||terminalCardCheckoutDiagnostic(provider);
  const providerStatus=String(provider?.status||'').toLowerCase();
  if(cancelIfAbandoned&&providerStatus==='pending'&&!payment){provider=await mp().cancelSubscription(subscriptionId);}
  const activation=recurringEntitlementDecision({providerStatus:provider?.status,paymentStatus:payment?.status,activationPolicy:index.activationPolicy||'initial_payment_required',dateApproved:payment?.dateApproved||null}),result=await store.applyProviderSubscription(provider,{source,eventId,activation:{...activation,paymentId:payment?.paymentId||null}}),now=iso(),attemptId=String(index.internalSubscriptionId||''),attemptRef=/^[a-zA-Z0-9_-]{16,100}$/.test(attemptId)?db.doc(`businesses/${index.businessId}/billingCheckoutAttempts/${attemptId}`):null,attemptSnapshot=attemptRef?await attemptRef.get():null,currentStatus=attemptSnapshot?.data()?.status||index.status,patch=attemptStatePatch({currentStatus,providerStatus:String(provider?.status||''),paymentStatus:payment?.status,statusDetail:payment?.statusDetail,activationApproved:activation.active,now,source});
  if(result.closedCheckout)return{index,provider,payment,attempt:{status:result.requiresReview?'payment_review_required':currentStatus},result};
  if(result.awaitingWebhook){logger.warn('[LEGACY_MIGRATION_AWAITING_WEBHOOK]',{businessId:index.businessId,subscriptionId,attemptId,source,legacyPreserved:true});return{index,provider,payment,attempt:{status:currentStatus||'pending_payment'},result};}
  if(cancelIfAbandoned&&patch.status==='cancelled'){patch.status='abandoned';patch.closeReason='checkout_abandoned_after_24h';}
  if(payment?.paymentId){const paymentEventId=`payment_${payment.paymentId}`,paymentResult={...payment,successful:payment.status==='approved'},record=await store.recordPaymentEvent(subscriptionId,paymentEventId,paymentResult);if(record.reason==='closed-checkout')return{index,provider,payment,attempt:{status:'payment_review_required'},result};if(paymentResult.successful){const cycle=await store.recordDiscountPayment(subscriptionId,paymentEventId);if(cycle.restoreAmount){await mp().updateSubscriptionAmount(subscriptionId,cycle.restoreAmount);await store.completeDiscountRestoration(subscriptionId,paymentEventId)}}}
  const shared={...patch,lastPaymentProviderId:payment?.paymentId||null,lastAuthorizedPaymentId:payment?.authorizedPaymentId||null},batch=db.batch();batch.set(db.doc(`subscriptionIndex/${subscriptionId}`),shared,{merge:true});batch.set(db.doc(`businesses/${index.businessId}/subscriptionIntents/${subscriptionId}`),shared,{merge:true});if(attemptRef)batch.set(attemptRef,shared,{merge:true});await batch.commit();
  logger.info('[BILLING_PROVIDER_STATUS]',{businessId:index.businessId,subscriptionId,attemptId,source,status:String(provider?.status||''),paymentStatus:payment?.status||null,statusDetail:payment?.statusDetail||null});
  logger.info('[BILLING_ATTEMPT_RECONCILED]',{businessId:index.businessId,subscriptionId,attemptId,source,status:patch.status});
  if(payment?.rejected)logger.warn('[BILLING_PAYMENT_REJECTED]',{businessId:index.businessId,subscriptionId,attemptId,paymentId:payment.paymentId||null,statusDetail:payment.statusDetail||null});
  if(result.couponReleased)logger.info('[BILLING_COUPON_RELEASED]',{businessId:index.businessId,subscriptionId,attemptId,redemptionId:result.redemptionId||null,reason:patch.closeReason||patch.status});
  if(isTerminalAttempt(patch.status))logger.info('[BILLING_ATTEMPT_CLOSED]',{businessId:index.businessId,subscriptionId,attemptId,status:patch.status,reason:patch.closeReason||null,source});
  if(patch.status==='approved')logger.info('[BILLING_ENTITLEMENT_ACTIVATED]',{businessId:index.businessId,subscriptionId,attemptId,planId:index.planId||null,source});
  if(source!=='webhook')await finishLegacyMigration(result);
  return{index,provider,payment,attempt:patch,result};
}
const operationId=(raw,businessId,planId,uid)=>{
  const supplied=String(raw||'').trim();
  if(/^[a-zA-Z0-9_-]{16,100}$/.test(supplied))return supplied;
  const minute=Math.floor(Date.now()/60000);
  return crypto.createHash('sha256').update(`${businessId}:${planId}:${uid}:${minute}`).digest('hex');
};
function existingCheckoutResponse(data){
  if(data.paymentMethodType==='pix_monthly'&&data.providerOrderId)
    return{paymentMethodType:'pix_monthly',pix:publicAttempt(data),reused:true};
  if(data.paymentMethodType==='card_monthly'&&data.providerOrderId)
    return{paymentMethodType:'card_monthly',card:publicAttempt(data),reused:true};
  if(data.checkoutUrl&&data.status==='pending_payment')
    return{paymentMethodType:'card',checkoutUrl:data.checkoutUrl,operationId:data.operationId,reused:true};
  throw stopped('Confira o estado desta tentativa antes de iniciar outro pagamento.','checkout_closed');
}
function stoppedContractProof(businessId,subscriptionId,subscription){
  return {
    paidThrough:subscription?.currentPeriodEnd||subscription?.expiresAt,
    recordedPayment:async paymentId=>{
      const receipt=(await db.doc(`subscriptionPaymentEvents/payment_${paymentId}`).get()).data();
      return receipt?.businessId===businessId&&receipt.subscriptionId===subscriptionId&&receipt.paymentId===paymentId&&receipt.successful===true&&receipt.reviewRequired!==true;
    }
  };
}
async function reconcileReservedCheckout(gate,claim,context){
  const {businessId,providerId,operationId}=claim,ref=context.businessRef.collection('billingCheckoutAttempts').doc(operationId);
  if(claim.terms.paymentMethodType==='card'){
    const provider=await mp().getSubscription(providerId),result=await reconcileCardBillingAttempt({subscriptionId:providerId,expectedBusinessId:businessId,verifiedProvider:provider,source:'checkout_resume'});
    if(['cancelled','canceled','expired'].includes(String(provider.status||''))
      &&await verifyStoppedContract(mp(),providerId,claim.dispatchTerms.externalReference,stoppedContractProof(businessId,providerId,result.result?.subscription))){
      if(await gate.close(claim,{outcome:'provider_closed',providerId}))return{paymentMethodType:'card',closed:true,operationId};
    }
    if(provider.status!=='pending')throw stopped('A contratação ainda precisa ser conferida antes de abrir outro pagamento.','checkout_in_progress');
    return existingCheckoutResponse(await ref.get().then(snapshot=>snapshot.data()||{}));
  }
  const order=await mp().getOrder(providerId),applied=await pixBilling().applyOrder(order,{source:'owner_reconciliation',authorization:{uid:context.uid,businessId}});
  await finishLegacyMigration(applied);
  return claim.terms.paymentMethodType==='pix_monthly'
    ?{paymentMethodType:'pix_monthly',pix:applied.attempt,reused:true}
    :{paymentMethodType:'card_monthly',card:applied.attempt,reused:true};
}
function callableError(error){
  if(error instanceof HttpsError)return error;
  if(String(error?.code||'').startsWith('legacy-'))return new HttpsError('failed-precondition',error.message,{billingCode:error.code});
  if(String(error?.code||'').startsWith('migration-recovery-'))return new HttpsError('failed-precondition',error.message,{billingCode:error.code});
  if(error?.code==='permission-denied')return new HttpsError('permission-denied',error.message);
  if(error instanceof CouponError){const code=error.code==='permission_denied'?'permission-denied':error.code==='duplicate_code'?'already-exists':'failed-precondition';return new HttpsError(code,error.message,{couponCode:error.publicCode})}
  logger.error('[Subscriptions]',{code:error?.code||'unknown',status:error?.status||null,message:String(error?.message||error).slice(0,240)});
  if(error?.code==='invalid-plan')return new HttpsError('invalid-argument','Plano inválido.');
  if(error?.code==='invalid-billing-cycle')return new HttpsError('invalid-argument','Periodicidade inválida.');
  if(error?.code==='invalid-payment-method')return new HttpsError('invalid-argument','Forma de pagamento inválida.');
  if(['invalid-device-session-id','invalid-card-payment-data'].includes(error?.code))return new HttpsError('invalid-argument',error.message);
  if(error?.code==='invalid-billing-payer-email')return new HttpsError('invalid-argument',error.message,{billingCode:'invalid_billing_payer_email'});
  if(['mercado-pago-error','mercado-pago-network-error','mercado-pago-invalid-response'].includes(error?.code)){
    const diagnostic=providerErrorDiagnostics(error),text=`${diagnostic.providerErrorCode||''} ${diagnostic.providerMessage||''} ${diagnostic.providerCauses.map(item=>item.message||'').join(' ')}`.toLowerCase();
    if(providerIndicatesPayerEmailMismatch(diagnostic))return new HttpsError('failed-precondition','O e-mail usado no Mercado Pago é diferente do e-mail informado para cobrança.',{billingCode:'billing_payer_email_mismatch',action:'change_billing_payer_email'});
    if(/pix/.test(text)&&/(?:not available|not enabled|not configured|chave|indispon)/.test(text))return new HttpsError('failed-precondition','O recebimento por Pix ainda não está disponível na conta Mercado Pago vinculada.',{billingCode:'pix_not_available'});
    if(error?.code!=='mercado-pago-error'||diagnostic.httpStatus>=500||[408,425,429].includes(diagnostic.httpStatus))return new HttpsError('unavailable','O Mercado Pago está temporariamente indisponível. Tente novamente em instantes.',{billingCode:'provider_unavailable'});
    return new HttpsError('failed-precondition','O Mercado Pago recusou esta tentativa de pagamento. Confira os dados antes de tentar novamente.',{billingCode:'provider_rejected'});
  }
  return new HttpsError('internal','Não foi possível concluir a operação de assinatura.');
}
function requestedBusinessId(request){return String(request.data?.companyId||request.data?.businessId||'').trim()}

exports.getTerminalPaymentSetup=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().getSetup(request));
exports.savePaymentTerminal=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().saveTerminal(request));
exports.archivePaymentTerminal=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().archiveTerminal(request));
exports.createTerminalPayment=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().createPayment(request));
exports.dispatchTerminalPayment=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().dispatchPayment(request));
exports.getTerminalPaymentStatus=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().getPaymentStatus(request));
exports.cancelTerminalPayment=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().cancelPayment(request));
exports.refundTerminalPayment=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().refundPayment(request));
exports.claimTerminalPaymentFinalization=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().claimFinalization(request));
exports.acknowledgeTerminalPaymentSale=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().acknowledgeFinalization(request));
exports.getActiveTerminalPayment=onCall(TERMINAL_PAYMENT_OPTIONS,request=>terminalPayments().activePayment(request));

exports.completeBusinessOnboarding=onCall(ONBOARDING_OPTIONS,async request=>{
  const uid=request.auth?.uid,email=String(request.auth?.token?.email||'').trim().toLowerCase();
  if(!uid)throw new HttpsError('unauthenticated','Entre na sua conta para concluir o cadastro.');
  try{
    const result=await onboardingService(db,{Timestamp,FieldValue,professionalLimits:getPlan('professional').limits}).complete({uid,email,input:request.data||{}});
    logger.info('[Onboarding] completed',{uidHash:sha(uid).slice(0,12),businessId:result.businessId,created:result.created,trialPreserved:result.trial.preserved});
    return result;
  }catch(error){
    logger.warn('[Onboarding] failed',{uidHash:sha(uid).slice(0,12),code:error?.code||'unknown'});
    if(error instanceof HttpsError)throw error;
    throw new HttpsError('internal','Não foi possível concluir a empresa agora. Seus dados foram preservados.');
  }
});

async function internalCouponContext(request){const businessId=requestedBusinessId(request)||'adi-festa',context=await permissions().authenticatedContext(request,businessId);coupons().assertInternal(context);return context}
const newAutomaticCheckoutsEnabled=()=>process.env.BILLING_NEW_AUTOMATIC_CHECKOUTS_ENABLED==='true';

exports.validateCoupon=onCall(FUNCTION_OPTIONS,async request=>{
  try{const businessId=requestedBusinessId(request),context=await permissions().authenticatedContext(request,businessId),result=await coupons().validateAndQuote({context,code:request.data?.couponCode,planId:request.data?.planId,billingCycle:String(request.data?.billingCycle||'monthly')});logger.info('[Coupons] quote created',{businessId,planId:result.planId,billingCycle:result.billingCycle});return result}catch(error){throw callableError(error)}
});

exports.getBillingCheckoutConfig=onCall(FUNCTION_OPTIONS,async request=>{
  try{
    const businessId=requestedBusinessId(request),context=await permissions().authenticatedContext(request,businessId);
    const migrationReservation=await require('./services/legacy-checkout-recovery-service').legacyCheckoutRecoveryService(db,null).summary({businessId,uid:context.uid});
    const migrationEligibility=request.data?.checkMigrationEligibility===true?await require('./services/billing-migration-status-service').billingMigrationStatus(db,mp(),{businessId,uid:context.uid}):undefined;
    const newAutomaticCheckoutEnabled=newAutomaticCheckoutsEnabled();
    if(request.data?.catalogOnly===true)return{catalogVersion:2,newAutomaticCheckoutEnabled,migrationReservation,...(migrationEligibility?{migrationEligibility}:{})};
    const publicKey=String(MP_PUBLIC_KEY.value()||'').trim();
    if(!/^(?:APP_USR|TEST)-[A-Za-z0-9_-]{16,}$/.test(publicKey))throw new HttpsError('failed-precondition','O checkout mensal com cartão ainda não está configurado.');
    return{catalogVersion:2,newAutomaticCheckoutEnabled,publicKey,environment:MP_ENV.value(),deviceIdRequired:true,threeDsMode:'on_fraud_risk',migrationReservation};
  }catch(error){throw callableError(error)}
});

exports.listAdminCoupons=onCall(FUNCTION_OPTIONS,async request=>{try{const context=await internalCouponContext(request);return await coupons().listCoupons({context,limit:request.data?.limit,cursor:request.data?.cursor})}catch(error){throw callableError(error)}});
exports.getAdminCoupon=onCall(FUNCTION_OPTIONS,async request=>{try{const context=await internalCouponContext(request);return await coupons().couponDetails({context,couponId:String(request.data?.couponId||'')})}catch(error){throw callableError(error)}});
exports.saveAdminCoupon=onCall(FUNCTION_OPTIONS,async request=>{try{const context=await internalCouponContext(request),coupon=await coupons().saveCoupon({context,input:request.data?.coupon||{},couponId:String(request.data?.couponId||'')||null});logger.info('[Coupons] saved',{couponId:coupon.id,actorUid:context.uid,version:coupon.version});return{coupon}}catch(error){throw callableError(error)}});
exports.actionAdminCoupon=onCall(FUNCTION_OPTIONS,async request=>{try{const context=await internalCouponContext(request),coupon=await coupons().actionCoupon({context,couponId:String(request.data?.couponId||''),action:String(request.data?.action||'')});logger.info('[Coupons] status changed',{couponId:coupon.id,action:request.data?.action});return{coupon}}catch(error){throw callableError(error)}});
exports.duplicateAdminCoupon=onCall(FUNCTION_OPTIONS,async request=>{try{const context=await internalCouponContext(request),coupon=await coupons().duplicateCoupon({context,couponId:String(request.data?.couponId||''),code:request.data?.code});return{coupon}}catch(error){throw callableError(error)}});

exports.createSubscription=onCall(FUNCTION_OPTIONS,async request=>{
  let gate,claim,redemption=null,providerDispatched=false,billingLog={paymentMethodType:null,businessId:null,operationIdHash:null};
  try{
    const businessId=requestedBusinessId(request);
    if(!/^[a-zA-Z0-9_-]{1,128}$/.test(businessId))throw new HttpsError('invalid-argument','Empresa inválida.');
    const context=await permissions().authenticatedContext(request,businessId);
    if(request.data?.userId&&request.data.userId!==context.uid)throw new HttpsError('permission-denied','Usuário divergente.');
    gate=billingCheckoutReservation(db,businessId);
    const action=request.data?.action,resumeOnly=action==='resume_checkout';
    if(action==='recover_failed_migration'){
      // Separate, explicit action. Returns before any quote, reservation or POST.
      return await require('./services/legacy-checkout-recovery-service').legacyCheckoutRecoveryService(db,mp()).recover({businessId,uid:context.uid,operationId:request.data.operationId,confirmed:request.data.confirmed});
    }
    if(action&&!resumeOnly)throw new HttpsError('invalid-argument','Ação de contratação inválida.');
    if(resumeOnly){
      claim=await gate.claim({context,resumeOnly:true});
      if(claim.stage==='linked')return await reconcileReservedCheckout(gate,claim,context);
    }
    if(!resumeOnly&&process.env.BILLING_NEW_CHECKOUTS_ENABLED==='false')throw new HttpsError('unavailable','Novas contratações estão temporariamente pausadas. Seu acesso atual e a consulta de pagamentos foram preservados.');
    if(request.data?.catalogVersion!==2)throw new HttpsError('failed-precondition','Atualize a tela de planos antes de iniciar uma nova cobrança.',{code:'billing_catalog_mismatch'});
    const input=claim?.terms||request.data,plan=requirePlan(input.planId),billingCycle=String(input.billingCycle||'monthly'),officialBilling=planBilling(plan,billingCycle),paymentMethod=requirePaymentMethod(input.paymentMethodType);
    billingLog={...billingLog,paymentMethodType:paymentMethod.id,businessId};
    const subscriptionBefore=context.business.subscription||{},migrating=claim?.terms.legacyMigration??assertLegacyCheckoutReady(subscriptionBefore,new Date(),{explicitMigration:input.legacyMigration===true});
    if(subscriptionBefore.legacyMigration?.activatedAt&&subscriptionBefore.legacyMigration.status!=='completed')throw new HttpsError('failed-precondition','Estamos encerrando a recorrência anterior. Aguarde antes de contratar outra assinatura.');
    if(!context.email)throw new HttpsError('failed-precondition','A conta precisa possuir um e-mail válido.');
    if(subscriptionBefore.planId==='internal')throw new HttpsError('failed-precondition','A conta interna não utiliza cobrança.');
    const quoteId=String(input.quoteId||''),couponCode=String(input.couponCode||'').trim().toUpperCase(),previousAttemptId=String(input.previousCheckoutAttemptId||'').trim(),usesPayerEmail=['card','card_monthly'].includes(paymentMethod.id),billingPayerEmail=usesPayerEmail?normalizeBillingPayerEmail(input.billingPayerEmail):null;
    const terms={planId:plan.id,billingCycle,paymentMethodType:paymentMethod.id,billingPayerEmail,quoteId,couponCode,previousCheckoutAttemptId:previousAttemptId,legacyMigration:migrating};
    const requestedOp=operationId(request.data?.operationId,businessId,plan.id,context.uid),hash=sha(JSON.stringify({catalogVersion:2,legacyMigration:migrating,businessId,uid:context.uid,planId:plan.id,billingCycle,quoteId,couponCode,paymentMethodType:paymentMethod.id,billingPayerEmail}));
    let checkedContractId='';
    const priorContract=contractId(subscriptionBefore);
    const allowNewCheckout=paymentMethod.id!=='card'||newAutomaticCheckoutsEnabled();
    const historicalContracts=!claim&&allowNewCheckout?await gate.verifyHistoricalContracts({
      excludedId:migrating?priorContract:'',
      verify:(id,index)=>verifyStoppedContract(mp(),id,index.expectedExternalReference,{
        ...stoppedContractProof(businessId,id,id===priorContract?subscriptionBefore:index),historical:true,
      }),
    }):new Map();
    if(!migrating&&!claim&&allowNewCheckout&&priorContract&&!historicalContracts.has(priorContract)&&['cancelled','canceled','expired'].includes(String(subscriptionBefore.mercadoPago?.providerStatus||subscriptionBefore.status||'').toLowerCase())){
      const prior=(await db.doc(`subscriptionIndex/${priorContract}`).get()).data();
      if(prior?.businessId===businessId&&await verifyStoppedContract(mp(),priorContract,prior.expectedExternalReference,stoppedContractProof(businessId,priorContract,subscriptionBefore)))checkedContractId=priorContract;
    }
    claim=claim||await gate.claim({context,operationId:requestedOp,requestHash:hash,terms,migrating,checkedContractId,historicalContracts,allowNewCheckout});
    if(claim.existingAttempt)return existingCheckoutResponse(claim.existingAttempt);
    if(claim.stage==='linked')return await reconcileReservedCheckout(gate,claim,context);
    const opId=claim.operationId,requestHash=claim.requestHash,recovering=claim.stage==='dispatching';
    billingLog.operationIdHash=sha(opId).slice(0,12);
    const attemptRef=context.businessRef.collection('billingCheckoutAttempts').doc(opId),deviceSessionId=recovering?null:normalizeDeviceSessionId(request.data?.deviceSessionId);
    const manualCard=paymentMethod.id!=='card_monthly'?null:recovering?{paymentMethodId:claim.dispatchTerms.paymentMethodId,installments:claim.dispatchTerms.installments}:normalizeManualCardPayment(request.data?.cardPayment||{});
    if(paymentMethod.id==='card_monthly'&&!recovering&&!deviceSessionId)throw new HttpsError('failed-precondition','A verificação segura do dispositivo é necessária para pagar com cartão. Tente novamente ou escolha Pix.');
    const sourceBillingCheck=migrating&&!recovering?await legacyPlanTransitionService(db,mp()).verifySourceForCheckout({businessId,actorUid:context.uid}):null;
    const requireStoppedSource=check=>{
      if(check?.recurring&&check.contractStatus==='authorized')
        throw stopped('A renovação automática do plano anterior ainda está ativa. Confira seu encerramento antes de abrir outra cobrança.','recurring_contract_exists');
    };
    requireStoppedSource(sourceBillingCheck);
    const recheckSourceBeforeProviderWrite=async()=>{
      if(!migrating||recovering)return;
      const fresh=await permissions().authenticatedContext(request,businessId);
      if(fresh.uid!==context.uid)throw new HttpsError('permission-denied','A identidade da contratação mudou.');
      requireStoppedSource(await legacyPlanTransitionService(db,mp()).verifySourceForCheckout({businessId,actorUid:context.uid,expectedSubscriptionId:sourceBillingCheck.subscriptionId}));
    };
    const migration=recovering?claim.dispatchTerms.migration:migrating?await legacyPlanTransitionService(db,mp()).reserve({businessId,operationId:opId,requestHash,planId:plan.id,billingCycle,paymentMethodType:paymentMethod.id,actorUid:context.uid,sourceBillingCheck}):null;
    logger.info('[BILLING_ATTEMPT_CREATED]',{businessId,planId:plan.id,billingCycle,paymentMethodType:paymentMethod.id,attemptId:opId,operationIdHash:sha(opId).slice(0,12)});
    logger.info('[Billing] payment_method_selected',{businessId,paymentMethodType:paymentMethod.id,operationIdHash:sha(opId).slice(0,12)});
    let replacement=null;
    if(['pix_monthly','card_monthly'].includes(paymentMethod.id)&&previousAttemptId){
      if(!/^[a-zA-Z0-9_-]{16,100}$/.test(previousAttemptId)||previousAttemptId===opId)throw new HttpsError('invalid-argument','Tentativa anterior inválida.');
      const previousRef=context.businessRef.collection('billingCheckoutAttempts').doc(previousAttemptId),previousSnapshot=await previousRef.get(),previous=previousSnapshot.data()||{};
      if(!previousSnapshot.exists||previous.requestedBy!==context.uid||previous.paymentMethodType!==paymentMethod.id||!['expired','canceled','failed'].includes(String(previous.status||'')))throw new HttpsError('failed-precondition','O pagamento anterior ainda não pode ser substituído.');
      replacement={ref:previousRef,data:previous};
    }
    redemption=recovering?claim.dispatchTerms.redemption:(quoteId||couponCode)?await coupons().reserveCheckoutCoupon({quoteId,couponCode,context,planId:plan.id,billingCycle}):null;
    if(redemption)logger.info('[Billing] coupon_applied',{businessId,planId:plan.id,couponId:redemption.couponId,redemptionId:redemption.id});
    const effectiveQuoteId=redemption?.quoteId||quoteId||null,billing=recovering?claim.dispatchTerms.billing:{...officialBilling,amount:redemption?Number(redemption.discountedPrice):officialBilling.amount},coupon=redemption?{couponId:redemption.couponId,redemptionId:redemption.id,quoteId:effectiveQuoteId}:null,backUrl=new URL('#/planos',APP_URL.value()).href,now=iso();
    const dispatchTerms=recovering?claim.dispatchTerms:{
      externalReference:billingExternalReference(businessId,opId),billing,officialPrice:officialBilling.amount,
      paymentMethodId:manualCard?.paymentMethodId||null,installments:manualCard?.installments||null,
      migration:migration?{subscriptionId:migration.subscriptionId||null}:null,
      redemption:redemption?{id:redemption.id,couponId:redemption.couponId,quoteId:effectiveQuoteId,discountSnapshot:redemption.discountSnapshot||null,discountedPrice:redemption.discountedPrice}:null,
    };
    const key=providerKey(businessId,opId);
    let recoveredProvider=null;
    if(recovering){
      recoveredProvider=await recoverCheckoutProvider(mp(),claim);
      if(!recoveredProvider&&resumeOnly){
        const resolution=(await db.doc(`billingCheckoutProviderResolutions/${dispatchTerms.externalReference}`).get()).data();
        if(resolution?.outcome==='provider_resource_found'&&resolution.businessId===businessId&&resolution.operationId===opId
          &&resolution.generation===claim.generation&&/^[a-zA-Z0-9_-]{1,128}$/.test(resolution.providerId||'')){
          recoveredProvider=paymentMethod.id==='card'?await mp().getSubscription(resolution.providerId):await mp().getOrder(resolution.providerId);
        }
        const verifiedAbsence=resolution?.outcome==='provider_confirmed_no_resource';
        const legacyProof=!recoveredProvider&&verifiedAbsence&&migration
          ?await legacyPlanTransitionService(db,mp()).verifySourceForCheckout({businessId,actorUid:context.uid,expectedSubscriptionId:migration.subscriptionId})
          :null;
        if(!recoveredProvider&&verifiedAbsence&&await gate.close(claim,{outcome:'provider_confirmed_no_resource',legacyProof})){
          if(redemption)await coupons().releaseReservation(redemption.id,'provider_confirmed_no_resource').catch(()=>{});
          return{paymentMethodType:paymentMethod.id,closed:true,operationId:opId};
        }
      }
      if(!recoveredProvider)throw unresolved();
    }
    const obtainProvider=async create=>{
      if(recovering)return recoveredProvider;
      await recheckSourceBeforeProviderWrite();
      await gate.dispatch(claim,dispatchTerms);
      providerDispatched=true;
      return create();
    };
    const originalPrice=dispatchTerms.officialPrice;
    if(paymentMethod.id==='card_monthly'){
      logger.info('[BILLING_CARD_MONTHLY_STARTED]',{businessId,planId:plan.id,billingCycle,operationIdHash:sha(opId).slice(0,12),deviceSessionPresent:Boolean(deviceSessionId)});
      const order=await obtainProvider(()=>mp().createCardOrder({businessId,email:billingPayerEmail,plan,billing,operationId:opId,payment:manualCard,notificationUrl:MP_WEBHOOK_URL.value(),deviceSessionId,providerKey:key})),details=orderDetails(order,'card_monthly'),expectedExternalReference=dispatchTerms.externalReference;
      validateCheckoutProvider(order,terms,dispatchTerms);
      if(!details.orderId)throw new HttpsError('unavailable','O Mercado Pago não devolveu a Order do cartão.');
      if(details.status==='challenge'&&!details.challengeUrl)throw new HttpsError('unavailable','O Mercado Pago solicitou 3DS sem devolver a URL de autenticação.');
      const discountSnapshot=redemption?.discountSnapshot||null,initialStatus=details.status==='challenge'?'payment_challenge':'payment_pending',attemptData={businessId,requestedBy:context.uid,operationId:opId,requestHash,planId:plan.id,billingCycle,paymentMethodType:'card_monthly',provider:'mercado_pago',providerOrderId:details.orderId,providerPaymentId:details.paymentId,status:initialStatus,providerStatus:details.providerStatus,statusDetail:details.statusDetail,officialPrice:originalPrice,originalAmount:originalPrice,discountAmount:Number((originalPrice-billing.amount).toFixed(2)),chargedPrice:billing.amount,finalAmount:billing.amount,expectedExternalReference,quoteId:effectiveQuoteId,couponRedemptionId:redemption?.id||null,couponSnapshot:discountSnapshot,challengeUrl:details.challengeUrl,transactionSecurityStatus:details.transactionSecurityStatus,paymentMethodId:manualCard.paymentMethodId,installments:manualCard.installments,deviceSessionPresent:Boolean(deviceSessionId),replacesOperationId:replacement?previousAttemptId:null,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),leaseUntil:FieldValue.delete()},index={legacyMigrationOperationId:migration?opId:null,catalogVersion:2,businessId,ownerId:context.uid,operationId:opId,planId:plan.id,billingCycle,paymentMethodType:'card_monthly',providerOrderId:details.orderId,providerPaymentId:details.paymentId,paymentMethodId:manualCard.paymentMethodId,officialPrice:originalPrice,chargedPrice:billing.amount,expectedExternalReference,quoteId:effectiveQuoteId,couponRedemptionId:redemption?.id||null,discountSnapshot,internalSubscriptionId:opId,replacesOperationId:replacement?previousAttemptId:null,status:initialStatus,createdAt:now,updatedAt:now};
      await gate.link(claim,details.orderId,async(batch,freshBusiness)=>{
      const subscription=pendingManualSubscription(freshBusiness.subscription||{},{planId:plan.id,billingCycle,paymentMethodType:'card_monthly',operationId:opId,providerOrderId:details.orderId,providerPaymentId:details.paymentId,providerStatus:details.providerStatus,discount:discountSnapshot},now);
      if(migration){legacyPlanTransitionService(db,null).bind({businessId,operationId:opId,replacementId:details.orderId,sourceSubscriptionId:migration.subscriptionId,writer:batch});batch.update(context.businessRef,{'subscription.pendingPlanId':plan.id,'subscription.pendingPaymentMethodType':paymentMethod.id,'subscription.pendingCheckoutAttemptId':opId,'subscription.mercadoPago.pendingOrderId':details.orderId});}else batch.update(context.businessRef,{subscription,updatedAt:FieldValue.serverTimestamp()});batch.set(attemptRef,attemptData,{merge:true});batch.set(db.doc(`billingOrderIndex/${details.orderId}`),index);
      if(replacement){batch.set(replacement.ref,{replacementOperationId:opId,replacedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});if(replacement.data.providerOrderId)batch.set(db.doc(`billingOrderIndex/${replacement.data.providerOrderId}`),{supersededByOperationId:opId,supersededAt:now,updatedAt:now},{merge:true})}
      if(redemption)await coupons().markCheckout({redemptionId:redemption.id,internalSubscriptionId:opId,providerOrderId:details.orderId,providerPaymentId:details.paymentId,writer:batch});
      });
      const applied=await pixBilling().applyOrder(order,recovering?{source:'owner_reconciliation',authorization:{uid:context.uid,businessId}}:{source:'provider_response'});
      await finishLegacyMigration(applied);
      logger.info('[BILLING_CARD_MONTHLY_PROVIDER_RESULT]',{businessId,planId:plan.id,orderId:details.orderId,paymentId:details.paymentId||null,status:applied.status,statusDetail:details.statusDetail,threeDs:details.status==='challenge'});
      return{paymentMethodType:'card_monthly',card:applied.attempt,reused:recovering};
    }
    if(paymentMethod.id==='pix_monthly'){
      logger.info('[Billing] pix_order_started',{businessId,planId:plan.id,billingCycle,operationIdHash:sha(opId).slice(0,12)});
      const order=await obtainProvider(()=>mp().createPixOrder({businessId,email:context.email,plan,billing,operationId:opId,notificationUrl:MP_WEBHOOK_URL.value(),providerKey:key})),details=pixDetails(order),expectedExternalReference=dispatchTerms.externalReference;
      validateCheckoutProvider(order,terms,dispatchTerms);
      if(!details.orderId||details.status==='pending'&&(!details.qrCode||!details.qrCodeBase64))throw new HttpsError('unavailable','O Mercado Pago não devolveu o QR Code do Pix.');
      const discountSnapshot=redemption?.discountSnapshot||null,attemptData={businessId,requestedBy:context.uid,operationId:opId,requestHash,planId:plan.id,billingCycle,paymentMethodType:'pix_monthly',provider:'mercado_pago',providerOrderId:details.orderId,providerPaymentId:details.paymentId,status:'payment_pending',providerStatus:details.providerStatus,statusDetail:details.statusDetail,officialPrice:originalPrice,originalAmount:originalPrice,discountAmount:Number((originalPrice-billing.amount).toFixed(2)),chargedPrice:billing.amount,finalAmount:billing.amount,expectedExternalReference,quoteId:effectiveQuoteId,couponRedemptionId:redemption?.id||null,couponSnapshot:discountSnapshot,qrCode:details.qrCode,qrCodeBase64:details.qrCodeBase64,ticketUrl:details.ticketUrl,expiresAt:details.expiresAt,replacesOperationId:replacement?previousAttemptId:null,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),leaseUntil:FieldValue.delete()},index={legacyMigrationOperationId:migration?opId:null,catalogVersion:2,businessId,ownerId:context.uid,operationId:opId,planId:plan.id,billingCycle,paymentMethodType:'pix_monthly',providerOrderId:details.orderId,providerPaymentId:details.paymentId,officialPrice:originalPrice,chargedPrice:billing.amount,expectedExternalReference,quoteId:effectiveQuoteId,couponRedemptionId:redemption?.id||null,discountSnapshot,internalSubscriptionId:opId,replacesOperationId:replacement?previousAttemptId:null,status:'payment_pending',createdAt:now,updatedAt:now};
      await gate.link(claim,details.orderId,async(batch,freshBusiness)=>{
      const subscription=pendingPixSubscription(freshBusiness.subscription||{},{planId:plan.id,billingCycle,operationId:opId,providerOrderId:details.orderId,providerPaymentId:details.paymentId,providerStatus:details.providerStatus,discount:discountSnapshot},now);
      if(migration){legacyPlanTransitionService(db,null).bind({businessId,operationId:opId,replacementId:details.orderId,sourceSubscriptionId:migration.subscriptionId,writer:batch});batch.update(context.businessRef,{'subscription.pendingPlanId':plan.id,'subscription.pendingPaymentMethodType':paymentMethod.id,'subscription.pendingCheckoutAttemptId':opId,'subscription.mercadoPago.pendingOrderId':details.orderId});}else batch.update(context.businessRef,{subscription,updatedAt:FieldValue.serverTimestamp()});
      batch.set(attemptRef,attemptData,{merge:true});
      batch.set(db.doc(`billingOrderIndex/${details.orderId}`),index);
      if(replacement){
        batch.set(replacement.ref,{replacementOperationId:opId,replacedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});
        if(replacement.data.providerOrderId)batch.set(db.doc(`billingOrderIndex/${replacement.data.providerOrderId}`),{supersededByOperationId:opId,supersededAt:now,updatedAt:now},{merge:true});
      }
      if(redemption)await coupons().markCheckout({redemptionId:redemption.id,internalSubscriptionId:opId,providerOrderId:details.orderId,providerPaymentId:details.paymentId,writer:batch});
      });
      logger.info('[Billing] pix_waiting_payment',{businessId,planId:plan.id,orderId:details.orderId,hasCoupon:Boolean(redemption),couponQuoteRefreshed:redemption?.quoteRefreshed===true,replacesOperationId:replacement?previousAttemptId:null,environment:MP_ENV.value()});
      if(details.status!=='pending'){
        const applied=await pixBilling().applyOrder(order,{source:'owner_reconciliation',authorization:{uid:context.uid,businessId}});
        await finishLegacyMigration(applied);
        return{paymentMethodType:'pix_monthly',pix:applied.attempt,reused:recovering};
      }
      return{paymentMethodType:'pix_monthly',pix:publicAttempt((await attemptRef.get()).data()),reused:recovering};
    }
    const provider=await obtainProvider(()=>mp().createSubscription({businessId,userId:context.uid,billingPayerEmail,plan,billing,backUrl,operationId:opId,coupon,paymentMethodType:paymentMethod.id,notificationUrl:MP_WEBHOOK_URL.value(),deviceSessionId,providerKey:key}));
    validateCheckoutProvider(provider,terms,dispatchTerms);
    if(!provider?.id||provider.status==='pending'&&!provider?.init_point)throw new HttpsError('unavailable','O checkout não foi criado pelo Mercado Pago.');
    const expectedExternalReference=billingExternalReference(businessId,opId),intentRef=db.doc(`businesses/${businessId}/subscriptionIntents/${provider.id}`),baseIndex={legacyMigrationOperationId:migration?opId:null,catalogVersion:2,businessId,ownerId:context.uid,planId:plan.id,billingCycle,paymentMethodType:paymentMethod.id,billingPayerEmail,officialPrice:originalPrice,chargedPrice:billing.amount,expectedExternalReference,activationPolicy:'initial_payment_required',quoteId:effectiveQuoteId,couponRedemptionId:redemption?.id||null,discountSnapshot:redemption?.discountSnapshot||null,internalSubscriptionId:opId,replacesSubscriptionId:checkedContractId||null,reconciliationVersion:2,status:'pending_payment',createdAt:now,updatedAt:now};
    await gate.link(claim,String(provider.id),async(batch,freshBusiness)=>{
    const subscription=pendingSubscription({existing:freshBusiness.subscription||{},plan,provider,now,billingCycle,discount:redemption?.discountSnapshot||null,paymentMethodType:paymentMethod.id,billingPayerEmail});
    if(migration){legacyPlanTransitionService(db,null).bind({businessId,operationId:opId,replacementId:String(provider.id),sourceSubscriptionId:migration.subscriptionId,writer:batch});batch.update(context.businessRef,{'subscription.pendingPlanId':plan.id,'subscription.pendingBillingCycle':billingCycle,'subscription.pendingPaymentMethodType':paymentMethod.id,'subscription.pendingCheckoutAttemptId':opId});}else batch.update(context.businessRef,{subscription,updatedAt:FieldValue.serverTimestamp()});
    batch.set(intentRef,{...baseIndex,requestedBy:context.uid,operationId:opId,providerStatus:String(provider.status||'pending'),subscriptionId:String(provider.id),providerPlanId:null,customerId:provider.payer_id==null?null:String(provider.payer_id),checkoutUrl:String(provider.init_point||'')});
    batch.set(db.doc(`subscriptionIndex/${provider.id}`),{...baseIndex,subscriptionId:String(provider.id)});
    if(redemption)await coupons().markCheckout({redemptionId:redemption.id,subscriptionId:String(provider.id),internalSubscriptionId:opId,writer:batch});
    batch.set(attemptRef,{checkoutUrl:String(provider.init_point||''),subscriptionId:String(provider.id),quoteId:effectiveQuoteId,billingPayerEmail,status:'pending_payment',updatedAt:FieldValue.serverTimestamp()},{merge:true});
    });
    logger.info('[BILLING_PROVIDER_REDIRECT]',{businessId,planId:plan.id,subscriptionId:String(provider.id),attemptId:opId,providerStatus:String(provider.status||'pending'),deviceSessionPresent:Boolean(deviceSessionId)});
    logger.info('[Subscriptions] checkout created',{businessId,planId:plan.id,billingCycle,paymentMethodType:paymentMethod.id,coupon:Boolean(redemption),environment:MP_ENV.value()});
    logger.info('[Billing] subscription_created',{businessId,planId:plan.id,paymentMethodType:paymentMethod.id,subscriptionId:String(provider.id)});
    if(provider.status!=='pending')return await reconcileReservedCheckout(gate,{...claim,stage:'linked',providerId:String(provider.id),dispatchTerms},context);
    return{checkoutUrl:String(provider.init_point),paymentMethodType:paymentMethod.id,operationId:opId,reused:recovering};
  }catch(error){
    logger.error('[Billing] billing_error',{stage:'create_subscription',code:error?.code||'unknown',status:error?.status||null});
    if(billingLog.paymentMethodType==='pix_monthly')logger.error('[BILLING_PIX_ERROR]',{...billingLog,...providerErrorDiagnostics(error)});
    if(billingLog.paymentMethodType==='card_monthly')logger.error('[BILLING_CARD_MONTHLY_ERROR]',{...billingLog,...providerErrorDiagnostics(error)});
    const diagnostic=providerErrorDiagnostics(error),definitive=error?.code==='mercado-pago-error'&&error.status===400&&error.endpoint==='/v1/orders'&&diagnostic.providerCauses.some(c=>c.code==='unsupported_properties');
    if(claim?.stage==='preparing'&&(!providerDispatched||definitive)){
      const closed=await gate.close(claim,{outcome:providerDispatched?'rejected_before_creation':'not_dispatched',errorCode:String(error?.code||'unknown').slice(0,80)}).catch(()=>false);
      if(closed&&redemption)await coupons().releaseReservation(redemption.id,'provider_checkout_failed').catch(()=>{});
    }
    throw callableError(error);
  }
});

exports.getPixCheckoutStatus=onCall(FUNCTION_OPTIONS,async request=>{
  try{
    const businessId=requestedBusinessId(request),operationIdValue=String(request.data?.operationId||'').trim(),reconcileProvider=request.data?.reconcileProvider===true,context=await permissions().authenticatedContext(request,businessId);
    if(!/^[a-zA-Z0-9_-]{16,100}$/.test(operationIdValue))throw new HttpsError('invalid-argument','Tentativa Pix inválida.');
    const ref=context.businessRef.collection('billingCheckoutAttempts').doc(operationIdValue),snapshot=await ref.get();
    if(!snapshot.exists||snapshot.data()?.requestedBy!==context.uid||snapshot.data()?.paymentMethodType!=='pix_monthly')throw new HttpsError('not-found','Tentativa Pix não encontrada.');
    let data=snapshot.data();
    if(reconcileProvider&&data.providerOrderId&&data.status==='payment_pending'){
      const lastCheck=data.lastManualProviderCheckAt?.toMillis?.()||0;if(lastCheck&&Date.now()-lastCheck<60000)throw new HttpsError('resource-exhausted','A conferência manual pode ser feita uma vez por minuto.');
      await ref.set({lastManualProviderCheckAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});
      const order=await mp().getOrder(data.providerOrderId),result=await pixBilling().applyOrder(order,{source:'owner_reconciliation',authorization:{uid:context.uid,businessId}});await finishLegacyMigration(result);data=result.attempt;
    }
    return{pix:publicAttempt(data),source:reconcileProvider?'mercado_pago':'firestore'};
  }catch(error){throw callableError(error)}
});

exports.getCardCheckoutStatus=onCall(FUNCTION_OPTIONS,async request=>{
  try{
    const businessId=requestedBusinessId(request),operationIdValue=String(request.data?.operationId||'').trim(),reconcileProvider=request.data?.reconcileProvider===true,context=await permissions().authenticatedContext(request,businessId);
    if(!/^[a-zA-Z0-9_-]{16,100}$/.test(operationIdValue))throw new HttpsError('invalid-argument','Tentativa de cartão inválida.');
    const ref=context.businessRef.collection('billingCheckoutAttempts').doc(operationIdValue),snapshot=await ref.get();
    if(!snapshot.exists||snapshot.data()?.requestedBy!==context.uid||snapshot.data()?.paymentMethodType!=='card_monthly')throw new HttpsError('not-found','Tentativa de cartão não encontrada.');
    let data=snapshot.data();
    if(reconcileProvider&&data.providerOrderId&&['payment_pending','payment_challenge'].includes(data.status)){
      const lastCheck=data.lastManualProviderCheckAt?.toMillis?.()||0;if(lastCheck&&Date.now()-lastCheck<5000)throw new HttpsError('resource-exhausted','Aguarde alguns segundos antes de conferir novamente.');
      await ref.set({lastManualProviderCheckAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});
      const order=await mp().getOrder(data.providerOrderId),result=await pixBilling().applyOrder(order,{source:'owner_reconciliation',authorization:{uid:context.uid,businessId}});await finishLegacyMigration(result);data=result.attempt;
    }
    return{card:publicAttempt(data),source:reconcileProvider?'mercado_pago':'firestore'};
  }catch(error){throw callableError(error)}
});

exports.cancelSubscription=onCall(FUNCTION_OPTIONS,async request=>{
  try{
    const businessId=requestedBusinessId(request),context=await permissions().authenticatedContext(request,businessId),subscriptionId=context.business.subscription?.mercadoPago?.subscriptionId;
    if(context.business.subscription?.legacyMigration&&!['completed','attempt_closed'].includes(context.business.subscription.legacyMigration.status))throw new HttpsError('failed-precondition','Conclua ou cancele a tentativa de troca antes de cancelar a assinatura.');
    if(!subscriptionId)throw new HttpsError('failed-precondition','Esta empresa não possui assinatura recorrente.');
    const provider=await mp().cancelSubscription(subscriptionId),result=await providerStore().applyProviderSubscription(provider,{source:'cancel_callable'});
    logger.info('[Subscriptions] cancellation requested',{businessId,status:result.subscription.status});return{status:result.subscription.status};
  }catch(error){throw callableError(error)}
});

exports.syncSubscription=onCall(FUNCTION_OPTIONS,async request=>{
  try{
    const businessId=requestedBusinessId(request),reconcileProvider=request.data?.reconcileProvider===true,context=await permissions().authenticatedContext(request,businessId,{ownerOnly:reconcileProvider});
    if(!reconcileProvider)return{subscription:sanitize(context.business.subscription||{}),source:'firestore'};
    const subscription=context.business.subscription||{},pixOrderId=subscription.mercadoPago?.pendingOrderId,checkoutReturn=request.data?.checkoutReturn===true;
    const lastSync=new Date(context.business.subscription?.mercadoPago?.lastManualSyncAt||0).getTime(),minimumInterval=checkoutReturn?30000:15*60*1000;if(lastSync&&Date.now()-lastSync<minimumInterval)throw new HttpsError('resource-exhausted',checkoutReturn?'A cobrança acabou de ser conferida. Aguarde alguns segundos.':'A reconciliação manual pode ser feita a cada 15 minutos.');
    if(pixOrderId&&['pix_monthly','card_monthly'].includes(subscription.pendingPaymentMethodType)){
      const order=await mp().getOrder(pixOrderId),result=await pixBilling().applyOrder(order,{source:'owner_reconciliation',authorization:{uid:context.uid,businessId}}),now=iso();await finishLegacyMigration(result);await context.businessRef.update({'subscription.mercadoPago.lastManualSyncAt':now,updatedAt:FieldValue.serverTimestamp()});
      logger.info('[Subscriptions] manual order reconciliation',{businessId,paymentMethodType:subscription.pendingPaymentMethodType,status:result.status});return{subscription:sanitize(result.subscription),...(subscription.pendingPaymentMethodType==='card_monthly'?{card:result.attempt}:{pix:result.attempt}),source:'mercado_pago'};
    }
    const subscriptionId=subscription.legacyMigration?.status==='awaiting_payment'&&subscription.pendingPaymentMethodType==='card'?subscription.legacyMigration.replacementId:subscription.mercadoPago?.subscriptionId;if(!subscriptionId)throw new HttpsError('failed-precondition','Cobrança do Mercado Pago não encontrada.');
    logger.info('[BILLING_RETURN_RECEIVED]',{businessId,subscriptionId,checkoutReturn});
    const reconciliation=await reconcileCardBillingAttempt({subscriptionId,source:checkoutReturn?'checkout_return':'manual_reconciliation',expectedBusinessId:businessId}),index=reconciliation.index,payment=reconciliation.payment,result=reconciliation.result,now=iso(),attemptId=String(index?.internalSubscriptionId||'');
    await context.businessRef.update({'subscription.mercadoPago.lastManualSyncAt':now,updatedAt:FieldValue.serverTimestamp()});
    const retryContext={planId:index?.planId||subscription.pendingPlanId||subscription.planId||null,billingCycle:index?.billingCycle||subscription.pendingBillingCycle||subscription.billingCycle||'monthly',billingPayerEmail:index?.billingPayerEmail||subscription.pendingBillingPayerEmail||null,couponCode:index?.discountSnapshot?.couponCodeSnapshot||null,officialPrice:index?.officialPrice??null,chargedPrice:index?.chargedPrice??null,previousCheckoutAttemptId:attemptId||null};
    logger.info('[Subscriptions] card reconciliation',{businessId,status:result.subscription.status,paymentStatus:payment?.status||null,statusDetail:payment?.statusDetail||null});return{subscription:sanitize(result.subscription),payment,retryContext,source:'mercado_pago'};
  }catch(error){throw callableError(error)}
});

exports.receiveWebhook=onRequest({region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:30,secrets:[MP_TOKEN,MP_TEST_TOKEN,MP_WEBHOOK_SECRET]},async(req,res)=>{
  if(req.method!=='POST'){res.status(405).send('method-not-allowed');return}
  const event=eventData(req);
  const authentication=validateWebhookSignature({secret:MP_WEBHOOK_SECRET.value(),xSignature:event.xSignature,xRequestId:event.requestId,dataId:event.dataId,identifierIssue:event.identifierIssue,headerIssue:event.headerIssue});
  if(!authentication.valid){const type=['order','orders','payment','subscription_preapproval','subscription_authorized_payment','subscription_preapproval_plan'].includes(event.type)?event.type:'unknown';logger.warn('[Webhook] invalid signature',{type,stage:'signature-authentication',httpStatus:401,signatureValid:false,...authentication});res.status(401).send('invalid-signature');return}
  logger.info('[BILLING_WEBHOOK_RECEIVED]',{eventType:event.type,action:event.action,providerResourceId:event.dataId||null,signatureValid:true,bodyType:String(req.body?.type||'').slice(0,80),queryType:String(req.query?.type||'').slice(0,80),entity:String(req.body?.entity||'').slice(0,80)});
  const id=eventId(event),eventRef=db.doc(`webhookEvents/${id}`);
  let acquired=false,stage='provider-resource-lookup';
  try{
  const lookup=await readWebhookResource(event,mp());
  if(lookup.reason){logger.info('[BILLING_WEBHOOK_SKIPPED]',{eventId:id,eventType:event.type,providerResourceId:event.dataId,signatureValid:true,stage,reason:lookup.reason,httpStatus:lookup.httpStatus,providerHttpStatus:lookup.providerHttpStatus||null,endpoint:lookup.endpoint||null});res.status(lookup.httpStatus).send(lookup.reason);return}
  stage='event-lease';
  const lease=await db.runTransaction(async transaction=>{
    const existing=await transaction.get(eventRef),data=existing.data()||{};
    const replayReason=webhookReplayReason(data);
    if(replayReason)return{acquired:false,replayReason};
    transaction.set(eventRef,{id,type:event.type,action:event.action,dataId:event.dataId,status:'processing',receivedAt:data.receivedAt||FieldValue.serverTimestamp(),leaseUntil:Timestamp.fromMillis(Date.now()+60000),updatedAt:FieldValue.serverTimestamp()},{merge:true});
    return{acquired:true,replayReason:null};
  });
  acquired=lease.acquired;
  if(!acquired){logger.info('[BILLING_WEBHOOK_REPLAY_BLOCKED]',{eventId:id,reason:lease.replayReason,stage:'event-lease',signatureValid:true,httpStatus:200});res.status(200).send('already-processing-or-processed');return}
    stage='business-reconciliation';
    const applyManualOrder=async(order,{providerPaymentId=null}={})=>{
      const method=order?.transactions?.payments?.[0]?.payment_method||{},paymentMethodType=String(method.id||'').toLowerCase()==='pix'?'pix_monthly':'card_monthly',details=orderDetails(order,paymentMethodType);
      logger.info('[BILLING_PROVIDER_VERIFIED]',{eventType:event.type,orderId:details.orderId,paymentId:providerPaymentId||details.paymentId||null,externalReference:String(order.external_reference||'').slice(0,80)||null,status:details.providerStatus,statusDetail:details.statusDetail,amount:details.amount});
      const result=await pixBilling().applyOrder(order,{source:'webhook',eventId:id});
      if(result.status==='payment_approved')logger.info('[BILLING_ENTITLEMENT_ACTIVATED]',{businessId:result.businessId,planId:result.subscription?.planId||null,periodEnd:result.subscription?.currentPeriodEnd||null,idempotent:result.idempotent===true});
      await eventRef.update({status:'processed',businessId:result.businessId,subscriptionStatus:result.subscription?.status||null,paymentStatus:result.status,providerOrderId:details.orderId,providerPaymentId:providerPaymentId||details.paymentId||null,processedAt:FieldValue.serverTimestamp(),leaseUntil:FieldValue.delete(),updatedAt:FieldValue.serverTimestamp()});
      await finishLegacyMigration(result);
      return result;
    };
    if(['order','orders'].includes(event.type)){
      const order=lookup.resource,result=await applyManualOrder(order);
      logger.info('[Webhook] manual order processed',{businessId:result.businessId,paymentMethodType:result.attempt?.paymentMethodType||null,status:result.status});res.status(200).send('ok');return;
    }
    let subscriptionId=event.dataId,paymentResult=null;
    if(event.type==='subscription_authorized_payment'){const payment=lookup.resource;subscriptionId=String(payment.preapproval_id||payment.subscription_id||'');paymentResult=providerPaymentResult(event.type,payment)}
    if(event.type==='payment'){
      const payment=lookup.resource,pixOrder=await pixBilling().resolvePaymentOrder(payment);
      if(pixOrder){const order=await mp().getOrder(pixOrder.orderId),result=await applyManualOrder(order,{providerPaymentId:String(payment.id||event.dataId)});logger.info('[Webhook] payment normalized to order',{businessId:result.businessId,paymentMethodType:result.attempt?.paymentMethodType||null,status:result.status});res.status(200).send('ok');return}
      subscriptionId=String(await resolveSubscriptionIdFromPayment(db,payment)||'');paymentResult=providerPaymentResult(event.type,payment);
    }
    if(!subscriptionId){logger.info('[BILLING_WEBHOOK_SKIPPED]',{eventType:event.type,reason:'subscription-id-missing'});await eventRef.update({status:'ignored',reason:'subscription-id-missing',updatedAt:FieldValue.serverTimestamp()});res.status(200).send('ignored');return}
    let verifiedApproval=paymentResult?.successful&&paymentResult.paymentId
      ? { ...paymentResult, externalReference:event.type==='payment'?lookup.resource.external_reference:null } : null;
    if(verifiedApproval&&event.type==='subscription_authorized_payment'&&!verifiedApproval.dateApproved){
      const exact=await mp().getPayment(verifiedApproval.paymentId);
      verifiedApproval=String(exact.id)===verifiedApproval.paymentId&&exact.status==='approved'
        ? {...verifiedApproval,dateApproved:exact.date_approved||null,externalReference:exact.external_reference||null} : null;
    }
    const store=providerStore();
    let historicalReview=verifiedApproval?await store.reviewClosedContractApproval(subscriptionId,verifiedApproval):null;
    const result=historicalReview||(await reconcileCardBillingAttempt({subscriptionId,source:'webhook',eventId:id,verifiedProvider:event.type==='subscription_preapproval'?lookup.resource:null})).result;
    if(!historicalReview&&result.closedCheckout&&verifiedApproval)historicalReview=await store.reviewClosedContractApproval(subscriptionId,verifiedApproval);
    if(paymentResult){
      if(paymentResult.successful)logger.info('[Billing] payment_approved',{businessId:result.businessId,subscriptionId,paymentId:paymentResult.paymentId||null});
    }
    if(historicalReview?.requiresReview)logger.warn('[BILLING_LATE_APPROVAL_REVIEW]',{businessId:result.businessId,subscriptionId,paymentId:verifiedApproval.paymentId});
    if(!result.closedCheckout&&result.subscription.status==='active')logger.info('[Billing] subscription_activated',{businessId:result.businessId,subscriptionId,paymentMethodType:result.subscription.paymentMethodType||'card'});
    if(['cancelled','canceled','expired'].includes(result.subscription.status))logger.info('[Billing] checkout_cancelled',{businessId:result.businessId,subscriptionId,status:result.subscription.status});
    await eventRef.update({status:'processed',businessId:result.businessId,subscriptionStatus:result.subscription.status,paymentStatus:paymentResult?.status||null,paymentSuccessful:paymentResult?.successful??null,processedAt:FieldValue.serverTimestamp(),leaseUntil:FieldValue.delete(),updatedAt:FieldValue.serverTimestamp()});
    if(!result.closedCheckout)await finishLegacyMigration(result);
    logger.info('[Webhook] processed',{type:event.type,businessId:result.businessId,status:result.subscription.status});res.status(200).send('ok');
  }catch(error){
    logger.error('[Webhook] failed',{eventId:id,type:event.type,stage,signatureValid:true,httpStatus:500,code:error?.code||'unknown',...providerErrorDiagnostics(error)});
    if(acquired){try{await eventRef.set({status:'failed',errorCode:error?.code||'unknown',updatedAt:FieldValue.serverTimestamp()},{merge:true})}catch(persistenceError){logger.error('[Webhook] failure persistence failed',{eventId:id,stage:'failure-persistence',code:persistenceError?.code||'unknown'})}}
    res.status(500).send('retry');
  }
});

exports.retryLegacyPlanMigrations=onSchedule({region:REGION,schedule:'every 5 minutes',timeZone:'America/Sao_Paulo',memory:'256MiB',timeoutSeconds:300,maxInstances:1,secrets:[MP_TOKEN,MP_TEST_TOKEN]},async()=>{
  const result=await legacyPlanTransitionService(db,mp()).run();logger.info('[LEGACY_MIGRATION_RETRY_BATCH]',result);
});

exports.expireSubscriptionsDaily=onSchedule({region:REGION,schedule:'15 3 * * *',timeZone:'America/Sao_Paulo',memory:'256MiB',timeoutSeconds:300,maxInstances:1},async()=>{
  const now=Timestamp.now(),queries=[db.collection('businesses').where('subscription.status','==','trial').where('subscription.trialEndsAt','<=',now).limit(450),db.collection('businesses').where('subscription.status','in',['active','grace_period']).where('subscription.expiresAt','<=',now.toDate().toISOString()).limit(450)];
  let changed=0;for(const query of queries){const snapshot=await query.get();if(snapshot.empty)continue;const batch=db.batch();snapshot.docs.forEach(doc=>{batch.update(doc.ref,{'subscription.status':'expired','subscription.expiredAt':now,updatedAt:now});changed++});await batch.commit()}
  let discountsRestored=0;const discounts=await db.collection('businesses').where('subscription.discount.restoreDueAt','<=',now.toDate().toISOString()).limit(100).get();for(const business of discounts.docs){const subscription=business.data().subscription||{},subscriptionId=subscription.mercadoPago?.subscriptionId,discount=subscription.discount||{};if(subscription.legacyPlan===true||subscription.status!=='active'||discount.durationType!=='until_date'||!subscriptionId)continue;try{await mp().updateSubscriptionAmount(subscriptionId,Number(discount.originalPrice));await providerStore().completeDiscountRestoration(subscriptionId,`coupon-expiry:${business.id}:${discount.endsAt}`);discountsRestored++}catch(error){logger.error('[Subscriptions] coupon restoration failed',{businessId:business.id,code:error?.code||'unknown'})}}
  logger.info('[Subscriptions] daily expiration completed',{changed,discountsRestored});
});

const billingTime=value=>typeof value?.toMillis==='function'?value.toMillis():new Date(value||0).getTime();
exports.reconcileStaleBillingAttempts=onSchedule({region:REGION,schedule:'every 6 hours',timeZone:'America/Sao_Paulo',memory:'256MiB',timeoutSeconds:300,maxInstances:1},async()=>{
  const snapshot=await db.collection('subscriptionIndex').where('status','==','pending_payment').limit(100).get(),now=Date.now(),reconcileAfter=30*60*1000,abandonAfter=24*60*60*1000;let checked=0,closed=0,failed=0;
  for(const row of snapshot.docs){const index=row.data()||{};if(index.reconciliationVersion!==2)continue;const age=now-billingTime(index.createdAt||index.updatedAt);if(!Number.isFinite(age)||age<reconcileAfter)continue;try{const result=await reconcileCardBillingAttempt({subscriptionId:row.id,source:'stale_reconciliation',cancelIfAbandoned:age>=abandonAfter});checked++;if(isTerminalAttempt(result.attempt?.status))closed++}catch(error){failed++;logger.error('[BILLING_STALE_RECONCILIATION_FAILED]',{subscriptionId:row.id,businessId:index.businessId||null,code:error?.code||'unknown'})}}
  logger.info('[BILLING_STALE_RECONCILIATION_FINISHED]',{candidates:snapshot.size,checked,closed,failed,reconcileAfterMinutes:30,abandonAfterHours:24});
});

exports.reconcilePendingPayments=onSchedule({region:REGION,schedule:'every 10 minutes',timeZone:'America/Sao_Paulo',memory:'256MiB',timeoutSeconds:300,maxInstances:1,secrets:[MP_TOKEN,MP_TEST_TOKEN]},async()=>{
  const result=await require('./services/manual-payment-reconciliation-service').manualPaymentReconciliation(db,{provider:mp(),billing:pixBilling(),finish:finishLegacyMigration,logger}).run();
  if(result.pending)logger.info('[BILLING_PENDING_RECONCILIATION_FINISHED]',result);
});

exports.cancelPendingBillingAttempt=onCall(FUNCTION_OPTIONS,async request=>{
  try{const businessId=requestedBusinessId(request),context=await permissions().authenticatedContext(request,businessId,{ownerOnly:true}),subscription=context.business.subscription||{},subscriptionId=String(subscription.legacyMigration?.status==='awaiting_payment'?subscription.legacyMigration.replacementId:subscription.mercadoPago?.subscriptionId||'');if(!subscriptionId||subscription.pendingPaymentMethodType!=='card')throw new HttpsError('failed-precondition','Não há checkout de cartão pendente para cancelar.');const provider=await mp().getSubscription(subscriptionId),status=String(provider?.status||'').toLowerCase();const rejectedReplacement=subscription.legacyMigration?.status==='awaiting_payment'&&subscription.legacyMigration.replacementId===subscriptionId&&status==='authorized'&&(await latestCardPaymentDiagnostic(subscriptionId))?.status==='rejected';if(status==='authorized'&&!rejectedReplacement)throw new HttpsError('failed-precondition','O pagamento já foi autorizado ou está em análise. Atualize o plano antes de tentar novamente.');if(status==='pending'||rejectedReplacement)await mp().cancelSubscription(subscriptionId);const result=await reconcileCardBillingAttempt({subscriptionId,source:'owner_cancel_pending',expectedBusinessId:businessId});return{status:result.attempt.status,subscription:sanitize(result.result?.subscription||subscription)}}catch(error){throw callableError(error)}
});

exports.reconcileBillingRequest=onDocumentCreated({document:'billingReconciliationRequests/{requestId}',region:REGION,memory:'256MiB',timeoutSeconds:120,maxInstances:1,secrets:[MP_TOKEN,MP_TEST_TOKEN]},async event=>{
  const snapshot=event.data;if(!snapshot)return;const request=snapshot.data()||{},businessId=String(request.businessId||''),subscriptionId=String(request.subscriptionId||''),action=String(request.action||'reconcile');
  if(!/^biz_[A-Za-z0-9_-]{10,100}$/.test(businessId)||!/^[A-Za-z0-9_-]{16,100}$/.test(subscriptionId)||!['reconcile','cancel_abandoned'].includes(action)){await snapshot.ref.set({status:'failed',errorCode:'invalid_request',finishedAt:FieldValue.serverTimestamp()},{merge:true});return}
  const acquired=await db.runTransaction(async transaction=>{const current=await transaction.get(snapshot.ref),data=current.data()||{};if(['processing','completed'].includes(data.status))return false;transaction.set(snapshot.ref,{status:'processing',startedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});return true});if(!acquired)return;
  try{const result=await reconcileCardBillingAttempt({subscriptionId,source:'admin_reconciliation_request',expectedBusinessId:businessId,cancelIfAbandoned:action==='cancel_abandoned'});await snapshot.ref.set({status:'completed',resultStatus:result.attempt?.status||null,providerStatus:String(result.provider?.status||'')||null,paymentStatus:result.payment?.status||null,finishedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true})}catch(error){logger.error('[BILLING_ADMIN_RECONCILIATION_FAILED]',{requestId:event.params.requestId,businessId,subscriptionId,code:error?.code||'unknown'});await snapshot.ref.set({status:'failed',errorCode:String(error?.code||'unknown').slice(0,80),finishedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});throw error}
});

exports.initializeBusinessTrial=onDocumentCreated({document:'businesses/{businessId}',region:REGION},async event=>{
  const snapshot=event.data;if(!snapshot)return;
  const now=Timestamp.now(),trialEndsAt=Timestamp.fromMillis(now.toMillis()+7*24*60*60*1000),initialized=await db.runTransaction(async transaction=>{const current=await transaction.get(snapshot.ref);if(!current.exists||current.data()?.subscription)return false;transaction.update(snapshot.ref,{subscription:{status:'trialing',subscriptionStatus:'trialing',planId:'trial',trialStartedAt:now,trialEndsAt,startedAt:now,expiresAt:trialEndsAt,nextBillingDate:null,lastPaymentDate:null,mercadoPago:{subscriptionId:null,customerId:null,preapprovalId:null,lastWebhook:null}},updatedAt:now});return true});
  if(initialized)logger.info('[Subscriptions] trial initialized',{businessId:event.params.businessId});
});

// Um evento de venda atualiza apenas o cliente e o mês afetados. O marcador do
// eventId torna reentregas do Firestore idempotentes e evita contagem duplicada.
exports.aggregateCustomerSaleMetrics=onDocumentWritten({document:'businesses/{businessId}/sales/{saleId}',region:REGION,memory:'256MiB',timeoutSeconds:20,maxInstances:20},async event=>{
  const before=effectiveSale(event.data?.before),after=effectiveSale(event.data?.after),businessId=event.params.businessId,eventId=event.id;
  if(!before&&!after)return;
  const targets=new Map();for(const [sale,sign] of [[before,-1],[after,1]])if(sale){const month=sale.month||sale.date.slice(0,7),key=`${sale.clientId}:${month}`,row=targets.get(key)||{clientId:sale.clientId,month,spent:0,purchases:0,items:0,lastPurchaseAt:null};row.spent+=sign*sale.value;row.purchases+=sign;row.items+=sign*sale.items;if(sign>0)row.lastPurchaseAt=sale.date;targets.set(key,row)}
  const source=event.data?.after?.exists?event.data.after.data():event.data?.before?.data?.();
  await projectInWorkspace(db,businessId,source,async transaction=>{
    const marker=db.doc(`businesses/${businessId}/metricEvents/${eventId}`),seen=await transaction.get(marker);if(seen.exists)return;
    const metricDates=await require('./services/prior-sale-metric-dates').priorSaleMetricDates(transaction,db,businessId,targets,source);
    for(const row of targets.values()){
      const metric=db.doc(`businesses/${businessId}/customerMetrics/${row.clientId}`),monthly=db.doc(`businesses/${businessId}/customerMonthlyMetrics/${row.clientId}__${row.month}`),metricData={id:row.clientId,businessId,totalSpent:FieldValue.increment(row.spent),purchaseCount:FieldValue.increment(row.purchases),updatedAt:FieldValue.serverTimestamp(),schemaVersion:2},monthlyData={id:`${row.clientId}__${row.month}`,businessId,clientId:row.clientId,month:row.month,spent:FieldValue.increment(row.spent),purchaseCount:FieldValue.increment(row.purchases),itemsCount:FieldValue.increment(row.items),updatedAt:FieldValue.serverTimestamp(),schemaVersion:2};
      if(row.lastPurchaseAt){metricData.lastPurchaseAt=row.lastPurchaseAt;metricData.lastPurchaseAtNeedsRebuild=false;monthlyData.lastPurchaseAt=row.lastPurchaseAt;monthlyData.lastPurchaseAtNeedsRebuild=false}else if(row.purchases<0){metricData.lastPurchaseAtNeedsRebuild=true;monthlyData.lastPurchaseAtNeedsRebuild=true}
      const previous=metricDates.get(`${row.clientId}:${row.month}`),keep=require('./services/prior-sale-metric-dates').keepNewestPurchase;transaction.set(metric,{...(previous?keep(metricData,previous.global):metricData),workspaceGeneration:source?.workspaceGeneration??0},{merge:true});transaction.set(monthly,{...(previous?keep(monthlyData,previous.monthly):monthlyData),workspaceGeneration:source?.workspaceGeneration??0},{merge:true});
    }
    transaction.create(marker,{businessId,eventId,type:'sale_metrics_v2',workspaceGeneration:source?.workspaceGeneration??0,createdAt:FieldValue.serverTimestamp()});
  });
});

exports.projectSaleFinancialIncome=onDocumentWritten({document:'businesses/{businessId}/sales/{saleId}',region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:20,retry:true},async event=>{
  const source=event.data?.after?.exists?event.data.after.data():{...(event.data?.before?.data?.()||{}),deletedAt:new Date().toISOString()};
  const [incomeResult,costResult]=await Promise.all([
    financialIncome().projectSale(event.params.businessId,event.params.saleId,source,{before:event.data?.before?.exists?event.data.before.data():null}),
    event.data?.after?.exists?saleCosts().project(event.params.businessId,event.params.saleId,source):Promise.resolve({created:false,skipped:'source-deleted'}),
  ]);
  logger.info('[FINANCIAL_INCOME_SALE]',{businessId:event.params.businessId,spaceId:source.spaceId||null,financialSpaceId:incomeResult?.entry?.financialSpaceId||null,saleId:event.params.saleId,created:incomeResult?.created===true,skipped:incomeResult?.skipped||null,costSnapshotCreated:costResult?.created===true,costSnapshotSkipped:costResult?.skipped||null});
  return{income:incomeResult,cost:costResult};
});

exports.projectCustomerPaymentFinancialIncome=onDocumentWritten({document:'businesses/{businessId}/payments/{paymentId}',region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:20,retry:true},async event=>{
  const source=event.data?.after?.exists?event.data.after.data():{...(event.data?.before?.data?.()||{}),cancelledAt:new Date().toISOString()};
  const result=await financialIncome().projectPayment(event.params.businessId,event.params.paymentId,source,{before:event.data?.before?.exists?event.data.before.data():null});
  logger.info('[FINANCIAL_INCOME_PAYMENT]',{businessId:event.params.businessId,spaceId:source.spaceId||null,financialSpaceId:result?.entry?.financialSpaceId||null,paymentId:event.params.paymentId,created:result?.created===true,skipped:result?.skipped||null});
  return result;
});

exports.ensureCurrentMembership=onCall(ONBOARDING_OPTIONS,request=>teamAccess().ensureCurrentMembership(request));
exports.getTeamInvitePreview=onCall(ONBOARDING_OPTIONS,request=>teamAccess().invitePreview(request));
exports.createTeamInvite=onCall(ONBOARDING_OPTIONS,request=>teamAccess().createInvite(request));
exports.acceptTeamInvite=onCall(ONBOARDING_OPTIONS,request=>teamAccess().acceptInvite(request));
exports.updateTeamMember=onCall(ONBOARDING_OPTIONS,request=>teamAccess().updateMember(request));
exports.migrateSensitiveTeamData=onCall({region:REGION,memory:'512MiB',timeoutSeconds:120,maxInstances:2},request=>teamAccess().migrateSensitiveData(request));

const ACTIVITY_TRIGGER_OPTIONS={region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:20};
const projectActivity=(sourceCollection,idParam)=>async event=>{
  const result=await activityEvents().project({businessId:event.params.businessId,sourceCollection,sourceDocumentId:event.params[idParam],before:event.data?.before,after:event.data?.after});
  logger.info('[BUSINESS_ACTIVITY_PROJECTED]',{businessId:event.params.businessId,sourceCollection,sourceDocumentId:event.params[idParam],eventId:result?.eventId||null,skipped:Boolean(result?.skipped),reason:typeof result?.skipped==='string'?result.skipped:null});
  return result;
};

exports.projectSaleActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/sales/{saleId}'},projectActivity('sales','saleId'));
exports.projectPaymentActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/payments/{paymentId}'},projectActivity('payments','paymentId'));
exports.projectBalanceAdjustmentActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/balanceAdjustments/{adjustmentId}'},projectActivity('balanceAdjustments','adjustmentId'));
// Conta por Espaço, Fase 1 (modo sombra): projeta cada evento do razão e confere com o histórico. Nada lê esta conta ainda.
exports.projectCustomerAccount=onDocumentCreated({document:'businesses/{businessId}/balanceEvents/{eventId}',region:REGION,memory:'256MiB',timeoutSeconds:60,maxInstances:10,retry:true},event=>customerAccountService(db).applyEvent(event.params.businessId,event.params.eventId,event.data.data()));
exports.projectStockMovementActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/stockMovements/{movementId}'},projectActivity('stockMovements','movementId'));
exports.projectCampaignActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/campaignEvents/{eventId}'},projectActivity('campaignEvents','eventId'));
exports.projectCustomerSubscriptionActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/customerSubscriptionEvents/{eventId}'},projectActivity('customerSubscriptionEvents','eventId'));
exports.projectCatalogOrderActivity=onDocumentWritten({...ACTIVITY_TRIGGER_OPTIONS,document:'businesses/{businessId}/catalogOrders/{orderId}'},projectActivity('catalogOrders','orderId'));

exports.reconcileBusinessActivityEvents=onCall({region:REGION,memory:'256MiB',timeoutSeconds:120,maxInstances:2},async request=>{
  const businessId=requestedBusinessId(request),context=await permissions().authenticatedContext(request,businessId,{ownerOnly:false});
  if(!['owner','admin'].includes(String(context.profile?.role||'')))throw new HttpsError('permission-denied','Somente proprietário ou administrador pode reconciliar o histórico.');
  try{
    const result=await activityEvents().reconcileBusiness(businessId,{limit:request.data?.limit});
    logger.info('[BUSINESS_ACTIVITY_RECONCILED]',{actorUid:context.uid,...result});
    return result;
  }catch(error){
    logger.error('[BUSINESS_ACTIVITY_RECONCILIATION_FAILED]',{businessId,actorUid:context.uid,code:error?.code||'unknown'});
    throw new HttpsError('internal','Não foi possível reconciliar o histórico agora.');
  }
});

exports.reconcileBusinessFinancialIncome=onCall({region:REGION,memory:'256MiB',timeoutSeconds:60,maxInstances:10},async request=>{
  const businessId=requestedBusinessId(request);
  await permissions().authenticatedContext(request,businessId,{ownerOnly:false});
  await requireBusinessFeature(businessId,'financeAdvanced','finance.view');
  try{
    const result=await financialIncome().reconcileBusiness(businessId,{limit:request.data?.limit});
    logger.info('[FINANCIAL_INCOME_RECONCILED]',{businessId,...result});
    return result;
  }catch(error){
    logger.error('[FINANCIAL_INCOME_RECONCILIATION_FAILED]',{businessId,code:error?.code||'unknown'});
    throw new HttpsError('internal','Não foi possível reconciliar os recebimentos agora.');
  }
});

exports.deleteUnusedFinancialAccount=onCall({region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:10},async request=>{
  const uid=request.auth?.uid,homeSpaceId=String(request.data?.homeSpaceId||'').trim(),accountId=String(request.data?.accountId||'').trim();
  if(!uid)throw new HttpsError('unauthenticated','Entre na sua conta para gerenciar a conta financeira.');
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(homeSpaceId)||!/^[A-Za-z0-9_-]{1,120}$/.test(accountId))throw new HttpsError('invalid-argument','Conta financeira inválida.');
  const spaceRef=db.doc(`financialSpaces/${homeSpaceId}`),accountRef=spaceRef.collection('financialAccounts').doc(accountId),[spaceSnapshot,accountSnapshot]=await Promise.all([spaceRef.get(),accountRef.get()]);
  if(!spaceSnapshot.exists||!accountSnapshot.exists)throw new HttpsError('not-found','Conta financeira não encontrada.');
  const space=spaceSnapshot.data()||{},account=accountSnapshot.data()||{};
  if(String(space.ownerUid||'')!==uid||String(account.ownerUid||'')!==uid)throw new HttpsError('permission-denied','Somente o proprietário pode remover esta conta.');
  await requireFinancialSpaceFeature(uid,space);
  const accountBalance=Number.isInteger(account.currentBalanceCents)?account.currentBalanceCents:Number(account.initialBalanceCents||0);
  const ownerSpaces=await db.collection('financialSpaces').where('ownerUid','==',uid).get(),businessIds=[...new Set(ownerSpaces.docs.map(doc=>String(doc.data()?.linkedBusinessId||'')).filter(Boolean))],
    spaceQueries=[['entries','financialAccountId'],['creditCardInvoicePayments','financialAccountId'],['creditCards','paymentAccountId'],['recurrences','financialAccountId']],
    businessQueries=[['payments','financialAccountId'],['payments','destinationAccountId'],['payments','sourceAccountId'],['income','destinationAccountId'],['expenses','sourceAccountId']],
    queryDescriptors=[
      ...ownerSpaces.docs.flatMap(spaceDoc=>spaceQueries.map(([collection,field])=>({kind:'space',legacyHomeSpaceId:spaceDoc.id,promise:spaceDoc.ref.collection(collection).where(field,'==',accountId).get()}))),
      ...businessIds.flatMap(businessId=>businessQueries.map(([collection,field])=>({kind:'business',businessId,promise:db.collection(`businesses/${businessId}/${collection}`).where(field,'==',accountId).get()}))),
      {kind:'transfer',promise:db.collection('financialTransfers').where('fromFinancialAccountId','==',accountId).get()},
      {kind:'transfer',promise:db.collection('financialTransfers').where('toFinancialAccountId','==',accountId).get()},
    ],snapshots=await Promise.all(queryDescriptors.map(descriptor=>descriptor.promise));
  const belongsToAccount=(doc,descriptor)=>{
    const data=doc.data()||{},homes=[data.financialAccountHomeSpaceId,data.paymentAccountHomeSpaceId,data.fromFinancialAccountHomeSpaceId,data.toFinancialAccountHomeSpaceId].map(value=>String(value||'')).filter(Boolean);
    if(homes.length)return homes.includes(homeSpaceId);
    if(descriptor.kind==='space')return descriptor.legacyHomeSpaceId===homeSpaceId;
    if(descriptor.kind==='business')return true;
    return String(data.ownerUid||data.ownerId||data.createdBy||'')===uid;
  };
  const automationReferences=ownerSpaces.docs.filter(doc=>String(doc.data()?.automation?.defaultIncomeFinancialAccountId||'')===accountId&&String(doc.data()?.automation?.defaultIncomeFinancialAccountHomeSpaceId||doc.id)===homeSpaceId).length,
    references=automationReferences+snapshots.reduce((sum,snapshot,index)=>sum+snapshot.docs.filter(doc=>belongsToAccount(doc,queryDescriptors[index])).length,0);
  if(references>0){
    await financialResourceWrite(request,spaceRef,accountSnapshot,{active:false,archivedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),schemaVersion:4});
    logger.info('[FINANCIAL_ACCOUNT_ARCHIVED]',{uidHash:sha(uid).slice(0,12),homeSpaceId,accountId,references});
    return{deleted:false,archived:true,references};
  }
  if(accountBalance!==0)throw new HttpsError('failed-precondition','Zere ou transfira o saldo antes de excluir esta conta.');
  await financialResourceWrite(request,spaceRef,accountSnapshot);
  logger.info('[FINANCIAL_ACCOUNT_DELETED]',{uidHash:sha(uid).slice(0,12),homeSpaceId,accountId,references:0});
  return{deleted:true,archived:false,references:0};
});

exports.deleteUnusedCreditCard=onCall({region:REGION,memory:'256MiB',timeoutSeconds:30,maxInstances:10},async request=>{
  const uid=request.auth?.uid,homeSpaceId=String(request.data?.homeSpaceId||'').trim(),cardId=String(request.data?.cardId||'').trim();
  if(!uid)throw new HttpsError('unauthenticated','Entre na sua conta para gerenciar o cartão.');
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(homeSpaceId)||!/^[A-Za-z0-9_-]{1,120}$/.test(cardId))throw new HttpsError('invalid-argument','Cartão inválido.');
  const spaceRef=db.doc(`financialSpaces/${homeSpaceId}`),cardRef=spaceRef.collection('creditCards').doc(cardId),[spaceSnapshot,cardSnapshot]=await Promise.all([spaceRef.get(),cardRef.get()]);
  if(!spaceSnapshot.exists||!cardSnapshot.exists)throw new HttpsError('not-found','Cartão não encontrado.');
  const space=spaceSnapshot.data()||{},card=cardSnapshot.data()||{};
  if(String(space.ownerUid||'')!==uid||String(card.ownerUid||'')!==uid)throw new HttpsError('permission-denied','Somente o proprietário pode remover este cartão.');
  await requireFinancialSpaceFeature(uid,space);
  const ownerSpaces=await db.collection('financialSpaces').where('ownerUid','==',uid).get(),spaceQueries=[
    ['entries','creditCardId'],['events','creditCardId'],['creditCardPurchases','creditCardId'],['recurrences','creditCardId'],
  ],homeQueries=[
    ['creditCardInvoices','creditCardId'],['creditCardAdjustments','creditCardId'],['creditCardInvoicePayments','creditCardId'],
  ],descriptors=[
    ...ownerSpaces.docs.flatMap(spaceDoc=>spaceQueries.map(([collection,field])=>({homeSpaceId:spaceDoc.id,promise:spaceDoc.ref.collection(collection).where(field,'==',cardId).get()}))),
    ...homeQueries.map(([collection,field])=>({homeSpaceId,promise:spaceRef.collection(collection).where(field,'==',cardId).get()})),
  ],snapshots=await Promise.all(descriptors.map(descriptor=>descriptor.promise));
  const belongsToCard=(doc,descriptor)=>{
    const data=doc.data()||{},explicitHome=String(data.cardHomeSpaceId||'').trim();
    return explicitHome?explicitHome===homeSpaceId:descriptor.homeSpaceId===homeSpaceId;
  },references=snapshots.reduce((sum,snapshot,index)=>sum+snapshot.docs.filter(doc=>belongsToCard(doc,descriptors[index])).length,0),committedCents=Number(card.committedCents||0);
  if(references>0||committedCents!==0){
    await financialResourceWrite(request,spaceRef,cardSnapshot,{active:false,archivedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),schemaVersion:4});
    logger.info('[FINANCIAL_CREDIT_CARD_ARCHIVED]',{uidHash:sha(uid).slice(0,12),homeSpaceId,cardId,references,committedCents});
    return{deleted:false,archived:true,references};
  }
  await financialResourceWrite(request,spaceRef,cardSnapshot);
  logger.info('[FINANCIAL_CREDIT_CARD_DELETED]',{uidHash:sha(uid).slice(0,12),homeSpaceId,cardId,references:0});
  return{deleted:true,archived:false,references:0};
});

exports.identifyCatalogCustomer=onCall(CATALOG_OPTIONS,async request=>{
  const started=Date.now();
  try{
    const context=await publicCatalog(request),phone=normalizePhone(request.data?.phone);
    if(context.catalog.schemaVersion>=6||(await db.doc(`catalogStoreBindings/${context.catalogToken}`).get()).exists)
      throw new HttpsError('failed-precondition','O portal de clientes desta loja será habilitado após a validação do isolamento por espaço.');
    if(!validPhone(phone))throw new HttpsError('invalid-argument','Informe um telefone com DDD.');
    await enforcePublicRateLimit(request,context.catalogToken,'identify',12);
    const clients=await db.collection(`businesses/${context.catalog.businessId}/clients`).where('normalizedPhone','==',phone).limit(2).get();
    if(clients.size!==1){await new Promise(resolve=>setTimeout(resolve,Math.max(0,350-(Date.now()-started))));return{found:false,conflict:clients.size>1}}
    const clientDoc=clients.docs[0],client=clientDoc.data();if(client.active===false||client.ativo===false)return{found:false};
    let clientRefToken=String(client.portalRefToken||'');if(!/^[A-Za-z0-9_-]{20,128}$/.test(clientRefToken)){clientRefToken=crypto.randomBytes(24).toString('hex');await catalogWrite(context,request,(transaction,workspaceGeneration)=>transaction.update(clientDoc.ref,{portalRefToken:clientRefToken,workspaceGeneration,updatedAt:FieldValue.serverTimestamp()}))}
    const sessionToken=crypto.randomBytes(32).toString('hex'),sessionHash=sha(sessionToken),expiresAt=new Date(Date.now()+30*864e5).toISOString(),profileRef=context.ref.collection('portalProfiles').doc(clientRefToken),profileSnapshot=await profileRef.get(),existing=profileSnapshot.data()||{},firstName=String(existing.displayName||client.name||client.nome||'Cliente').trim().split(/\s+/)[0],profile={displayName:firstName,maskedPhone:maskPublicPhone(phone),campaigns:Array.isArray(existing.campaigns)?existing.campaigns:[],orders:Array.isArray(existing.orders)?existing.orders:[],active:true};
    await catalogWrite(context,request,(transaction,workspaceGeneration)=>transaction.set(context.ref.collection('portalSessions').doc(sessionHash),{clientRefToken,businessId:context.catalog.businessId,workspaceGeneration,visitId:context.catalog.visitId||'catalog-universal',active:true,permissions:['view_campaign_progress','view_rewards','view_public_orders'],createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),lastAccessAt:FieldValue.serverTimestamp(),expiresAt}));
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,350-(Date.now()-started))));
    return{found:true,maskedName:maskPublicName(profile.displayName),maskedPhone:profile.maskedPhone,clientRefToken,sessionToken,sessionHash,expiresAt,profile};
  }catch(error){if(error instanceof HttpsError)throw error;logger.error('[Catalog identify]',{code:error?.code||'unknown'});throw new HttpsError('unavailable','Não foi possível identificar o cliente agora.')}
});

exports.submitCatalogOrder=onCall(CATALOG_OPTIONS,async request=>{
  try{
    const context=await publicCatalog(request),data=request.data||{};
    await enforcePublicRateLimit(request,context.catalogToken,'order',24);
    return auditOnline('ORDER_SUBMITTED',request,()=>onlineOrders.submit(request));
  }catch(error){if(error instanceof HttpsError)throw error;logger.error('[Catalog order]',{code:error?.code||'unknown'});throw new HttpsError('unavailable','Não foi possível registrar o pedido agora.')}
});
