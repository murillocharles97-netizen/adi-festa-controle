/* Pure read vocabulary. Shared by the gateway and the application; no data or credentials. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./permission-policy'):root.VeconiPermissionPolicy);if(typeof module==='object'&&module.exports)module.exports=api;else root.OperationalPrivacyPolicy=api;})(typeof window==='undefined'?globalThis:window,function(P){
  'use strict';
  const VERSION=1;
  const protectedCollections=Object.freeze(['clients','sales','payments','balanceEvents','balanceAdjustments','stockMovements','activityEvents','processedOperations','saleFinancials','stockMovementFinancials','campaigns','campaignProgress','campaignEvents','campaignRedemptions','rewards','customerSubscriptions','customerSubscriptionEvents','paymentAllocations','catalogOrders','customerMetrics','customerMonthlyMetrics','customerSegments','visits','charges','messageHistory','messageSequences','clientContacts','settings']);
  const restricted=member=>member?.role!=='owner'&&!!member&&(member.permissionsVersion||1)>=3&&!P.has(member,'performance.history');
  const scopeFields=['id','businessId','spaceId','financialSpaceId','workspaceGeneration','operationId','idempotencyKey','actorUid','actorNameSnapshot','actorRoleSnapshot','createdAt','updatedAt','data','schemaVersion','version','active','ativo','deletedAt','status','applicationStatus'];
  const iso=v=>v?.toDate?v.toDate().toISOString():v;
  const pick=(v,fields)=>Object.fromEntries([...new Set(fields)].filter(k=>Object.hasOwn(v||{},k)).map(k=>[k,iso(v[k])]));
  const clientFields=['nome','nomeNormalizado','apelido','telefone','telefone2','normalizedPhone','email','endereco','bairro','cidade','estado','complemento','documento','origemCadastro','observacao','observacoes','etiquetas','promessaPagamento','marketingConsent','marketingConsentAt','marketingConsentSource','marketingConsentRevokedAt','aniversario','saldo','financialVersion','legacyBalance','legacyBalanceRemaining','campaignFinanceVersion','criadoEm','atualizadoEm'];
  const saleFields=['serviceBeneficiaryName','clienteId','customerId','clientId','clienteNome','formaPagamento','valorFinal','valorTotal','subtotal','subtotalOriginal','desconto','descontoTotal','descontoGeral','discountBreakdown','monetaryPolicy','monetaryVersion','subtotalCents','totalCents','discountCents','observacao','cancelledAt','canceledAt','cancelOperationId','desfeita','creditOriginalAmount','creditPaidAmount','creditRemainingAmount','creditSettled','creditSettledAt','financialAppliedAt','financialOperationId','financialReversalEventId','onlineOrderId','saleBatchId','source','paymentIntentId','exchangeCreditUsedCents','exchangeCreditRestoredCents','cashReceivedCents','tender'];
  const itemFields=['produtoId','productId','variantId','nome','productNameSnapshot','variantNameSnapshot','quantidade','quantity','precoOriginal','precoBaseUnitario','precoUnitario','precoFinalUnitario','descontoItem','descontoItemCents','descontoGeralCents','unitPriceSnapshot','subtotalOriginal','subtotalFinal','valorTotal','discountCents','subtotalCents','finalCents','itemKind','productType','categoryId','categoryNameSnapshot','attributesSnapshot','attributeValues','campaignDiscounts','recurringActivation','serviceExecution'];
  function sale(v){
    const out=pick(v,[...scopeFields,...saleFields]);
    if(typeof out.saleBatchId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(out.saleBatchId))delete out.saleBatchId;
    out.itens=(v.itens||[]).map(i=>pick(i,itemFields));return out;
  }
  function sanitize(collection,v){
    if(collection==='clients')return pick(v,[...scopeFields,...clientFields]);
    if(collection==='sales')return sale(v);
    if(collection==='stockMovements')return pick(v,[...scopeFields,'produtoId','productId','variantId','produtoNome','tipo','quantidade','estoqueAnterior','estoqueNovo','vendaId','reason']);
    if(collection==='payments')return pick(v,[...scopeFields,'clienteId','clientId','customerId','clienteNome','valor','paymentMode','paymentMethod','effectiveAmount','requestedAmount','financialVersionAfter','financialAppliedAt','financialOperationId','sourceDeviceId','observacao']);
    if(collection==='settings')return pick(v,['id','businessId','nome','businessName','receiptName','telefone','currency','timezone','receiptMessageTemplates','categorias','formasPagamento','operation','catalogEnabled','allowNegativeStock','defaultPaymentMethod']);
    if(collection==='campaigns')return pick(v,[...scopeFields,'nome','name','type','tipo','startsAt','endsAt','startDate','endDate','published','publica','productIds','variantIds','categoryIds','produtoId','rule','rules','regras','qualification','eligibility','stacking','rewards','conflictPolicy','priority','stackable','message','description']);
    if(collection==='catalogOrders'){const out=pick(v,[...scopeFields,'revision','serviceModeType','serviceModeLabel','spaceName','paymentStatus','reservationExpiresAt','expiredAt','expirationReason','expiryEligibility','finalizationStartedAt','reservedQuantities','saleItems','publicOrderNumber','source','schemaVersion','storeId','catalogToken','customerName','customerPhone','customerLocation','clientId','customerId','serviceModeId','paymentPreference','paymentMethod','saleStatus','orderStatus','reservationStatus','expiresAt','items','total','finalizationStatus','finalizationOperationId','finalizationActorUid','saleId','saleOperationId','deliveredAt','cancelledAt','serviceMode','deliveryAddress','note']);out.statusHistory=(v.statusHistory||[]).map(e=>pick(e,['status','at']));return out;}
    if(collection==='activityEvents'){const out=pick(v,[...scopeFields,'eventId','type','entityId','entityType','subtype']);out.summary=pick(v.summary||{},['amount','clientId','clientName','customerId','paymentId','saleId','paymentMethod','status','quantity','productId','productName']);return out;}
    return null;
  }
  const accessShape=m=>JSON.stringify([m?.role,m?.status,m?.permissionsVersion,m?.permissions,m?.spaceAccess,[...(m?.allowedSpaceIds||[])].sort()]);
  const incompatibleGrants=m=>restricted(m)?['financial.view','profit.view','cost.view','reports.view','settings.manage'].filter(k=>P.has(m,k)):[];
  return Object.freeze({VERSION,protectedCollections,restricted,sanitize,pick,scopeFields,accessShape,incompatibleGrants});
});
