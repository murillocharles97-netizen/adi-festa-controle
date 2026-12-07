'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const admin = createRequire(resolve('functions/package.json'));
const { initializeApp, deleteApp } = admin('firebase-admin/app');
const { getFirestore } = admin('firebase-admin/firestore');
const { operationalCommitService } = require('../../functions/src/services/operational-commit-service');
const { MIN_MANAGED_VERSION } = require('../../functions/src/services/item-discount-company-grants');
const Money = require('../../functions/src/shared/sale-money');
const { saleExchangeService } = require('../../functions/src/services/sale-exchange-service');
const { harness, bridge } = require('../helpers/fiado-cancellation-harness.cjs');

if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) {
  throw Error('Firestore Emulator em loopback é obrigatório.');
}

const projectId = 'demo-veconi-v24216-qa';
const primaryProduct = 'qa-product';
const secondaryProduct = 'qa-other-product';
const customerId = 'qa-client';
const batchPaidCustomer = 'qa-batch-paid';
const initialStock = 12;
let app, db;

test.before(() => {
  app = initializeApp({ projectId }, 'sale-item-discount');
  db = getFirestore(app);
});
test.after(async () => deleteApp(app));

async function setup({emptyAccount = false, batchCustomer = false} = {}) {
  const businessId = 'qa-discount-' + randomUUID();
  const spaceId = businessId + '-space', uid = businessId + '-owner';
  process.env.VECONI_ITEM_DISCOUNT_SCOPE=businessId+':0';
  const root = db.doc('businesses/' + businessId);
  const frontend = harness({ businessId, spaceId, uid });
  const data = frontend.data();
  if (batchCustomer) data.clientes.push({
    ...data.clientes[0], id: batchPaidCustomer, nome: 'Cliente de venda paga QA',
    saldo: 0, financialVersion: 0, totalComprado: 0, quantidadeVendas: 0,
  });
  if (emptyAccount) Object.assign(data.clientes[0], {
    saldo:0,financialVersion:0,totalComprado:0,quantidadeVendas:0,workspaceGeneration:0,
    active:true,ativo:true,customerSpaceIds:[spaceId],
  });
  Object.assign(data.produtos[0], {
    preco: 3.3333, custo: 1, estoque: initialStock, estoqueAtual: initialStock, totalStock: initialStock,
  });
  data.produtos.push({
    ...data.produtos[0], id: secondaryProduct, nome: 'Produto QA adicional', preco: 2.04, custo: 1.25,
  });
  const batch = db.batch();
  batch.set(root, {
    businessId, ownerId: uid, workspaceGeneration: 0, legacyAccessDisabled: true,
    active: true, subscription: { planId: 'internal', status: 'active' },
  });
  batch.set(db.doc('users/' + uid), { uid, businessId, active: true, role: 'owner' });
  batch.set(root.collection('members').doc(uid), { uid, status: 'active', role: 'owner', spaceAccess: 'all' });
  batch.set(db.doc('financialSpaces/' + spaceId), {
    id: spaceId, businessId, linkedBusinessId: businessId, active: true, type: 'business',
    ownerUid: uid, capabilities: { sales: true, inventory: true, products: true, finance: false },
  });
  for (const row of data.produtos) batch.set(root.collection('products').doc(row.id), row);
  for (const row of data.clientes) batch.set(root.collection('clients').doc(row.id), row);
  await batch.commit();

  const read = async (collection, id) => (await root.collection(collection).doc(id).get()).data();
  const count = async collection => (await root.collection(collection).count().get()).data().count;
  const commit = (item, service = operationalCommitService(db)) =>
    service.commit({ auth: { uid }, data: { businessId, clientRelease:242, item } });
  return { frontend, businessId, spaceId, uid, read, count, commit };
}

const lines = () => [
  { produtoId: primaryProduct, quantidade: 3, precoBaseUnitario: 3.3333, descontoItem: { type: 'amount', value: 1 } },
  { produtoId: secondaryProduct, quantidade: 2, precoBaseUnitario: 2.04, descontoItem: { type: 'percent', value: 2500 } },
];

function draft(fixture, options = {}) {
  const { frontend, businessId, spaceId, uid } = fixture;
  const before = structuredClone(frontend.data());
  const entry = {
    id: randomUUID(), operationId: randomUUID(), businessId, spaceId, clienteId: customerId,
    status: 'pago', formaPagamento: 'pix', ...options,
  };
  const sale = frontend.c.Vendas.registrar(entry);
  const packet = {
    operationId: sale.operationId, businessId, userId: uid, workspaceGeneration: 0,
    syncProtocolVersion: 1, payloadVersion: 4, createdByAppVersion: MIN_MANAGED_VERSION,
    payload: { eventKind: 'sale', writes: bridge(frontend.c.diffWrites(before, frontend.data())) },
  };
  return { sale, packet };
}

function discounted(fixture, status = 'pago', extra = {}) {
  const source = lines();
  const quote = fixture.frontend.c.SaleMoney.allocateDiscounts(source, { type: 'amount', value: 2 });
  return draft(fixture, {
    monetaryPolicy: quote.policy, discountBreakdown: quote.discountBreakdown, ajusteManual: true,
    subtotalOriginal: quote.discountBreakdown.baseCents / 100,
    descontoTotal: (quote.discountBreakdown.baseCents - quote.totalCents) / 100,
    valorFinal: quote.totalCents / 100, valorTotal: quote.totalCents / 100,
    status, formaPagamento: status === 'fiado' ? 'fiado' : 'pix',...extra,
    itens: source.map((item, index) => {
      const line = quote.lines[index];
      return {
        ...item,
        precoOriginal: item.precoBaseUnitario,
        precoFinalUnitario: line.receiptUnit,
        subtotalOriginal: line.baseCents / 100,
        subtotalFinal: line.totalCents / 100,
        descontoItemCents: line.itemDiscountCents,
        descontoGeralCents: line.generalDiscountCents,
      };
    }),
  });
}

function assertDiscounted(sale) {
  assert.equal(sale.monetaryPolicy, Money.DISCOUNT_POLICY);
  assert.ok(sale.discountBreakdown);
  assert.equal(sale.subtotalOriginal, 14.08);
  assert.equal(sale.descontoTotal, 1.07);
  assert.equal(sale.valorFinal, 13.01);
  assert.deepEqual(Array.from(sale.itens, line => [
    line.subtotalOriginal, line.descontoItemCents, line.descontoGeralCents, line.subtotalFinal,
  ]), [[10, 3, 2, 9.95], [4.08, 102, 0, 3.06]]);
}

test('crediário confirma parcelas pelo líquido e conserva a venda em retentativa',async()=>{
  const fixture=await setup({emptyAccount:true}),svc=operationalCommitService(db);
  const {businessId,uid}=fixture;
  const Plan=require('../../functions/src/shared/installment-plan');
  const {account}=await svc.receipt({auth:{uid},data:{
    businessId,workspaceGeneration:0,kind:'fiado_account',clientId:customerId,fiadoHistoryVersion:1,
  }});
  const {sale,packet}=discounted(fixture,'fiado',{
    installmentTerms:{downPayment:0,count:3,firstDueDate:Plan.month(Plan.today(),1)},
    installmentAccount:account,
  });
  packet.payload.fiadoHistoryVersion=1;
  assert.equal(sale.installmentPlan.totalCents,1301);
  await fixture.commit(packet,svc);
  const remote=await fixture.read('sales',sale.id);
  assertDiscounted(remote);
  assert.equal(remote.installmentPlan.totalCents,1301);
  assert.equal((await fixture.read('clients',customerId)).saldo,-13.01);
  assert.equal((await fixture.commit(packet,svc)).replayed,true);
  assert.equal((await fixture.read('clients',customerId)).saldo,-13.01);
});

test('venda paga confirma centavos e estoque uma vez após perda de resposta', async () => {
  const fixture = await setup();
  const { sale, packet } = discounted(fixture);
  assertDiscounted(sale);
  assert.equal(sale.custoTotal, 5.5);
  assert.equal(Math.round(sale.lucro * 100), 751);
  const queued = JSON.stringify(packet);
  await fixture.commit(packet);
  const receipt = await fixture.read('processedOperations', packet.operationId);
  assert.ok(receipt);
  const saved = await fixture.read('sales', sale.id);
  assertDiscounted(saved);
  const replay = await fixture.commit(JSON.parse(queued));
  assert.equal(replay.replayed, true);
  assert.deepEqual(await fixture.read('processedOperations', packet.operationId), receipt);
  assert.deepEqual(await fixture.read('sales', sale.id), saved);
  assert.equal(JSON.stringify(packet), queued);
  assert.equal(await fixture.count('sales'), 1);
  assert.equal(await fixture.count('stockMovements'), 2);
  assert.equal(await fixture.count('balanceEvents'), 0);
  assert.equal((await fixture.read('products', primaryProduct)).estoqueAtual, initialStock - 3);
  assert.equal((await fixture.read('products', secondaryProduct)).estoqueAtual, initialStock - 2);

  const exchanges = saleExchangeService(db), refunds = [];
  for (let index=0; index<3; index++) {
    const request={auth:{uid:fixture.uid},data:{
      businessId:fixture.businessId, workspaceGeneration:0, saleId:sale.id,
      reason:'Troca parcial em fixture QA',
      returns:[{line:0,quantity:1,restock:true}],
      replacements:[{productId:secondaryProduct,quantity:1}], paymentMethod:'pix',
    }};
    const preview=await exchanges.quote(request);
    const confirmation={...request,data:{...request.data,operationId:randomUUID(),fingerprint:preview.fingerprint}};
    await exchanges.confirm(confirmation);
    assert.equal((await exchanges.confirm(confirmation)).replayed,true);
    refunds.push((await fixture.read('saleExchanges',confirmation.data.operationId)).returnCents);
  }
  assert.deepEqual(refunds, [331, 332, 332]);
  assert.equal(refunds.reduce((sum, cents) => sum + cents, 0), 995);
  assert.deepEqual(await fixture.read('sales',sale.id),saved);
  assert.equal(await fixture.count('saleExchanges'),3);
  assert.equal(await fixture.count('stockMovements'),8);
});

test('cancelamento confirma o líquido original, preserva desconto e repõe o estoque uma vez', async () => {
  const fixture = await setup();
  const { sale, packet } = discounted(fixture);
  await fixture.commit(packet);
  const {saleCancellationService} = require('../../functions/src/services/sale-cancellation-service');
  const cancellation = saleCancellationService(db);
  const request = {auth:{uid:fixture.uid},data:{
    businessId:fixture.businessId, spaceId:fixture.spaceId, workspaceGeneration:0, saleId:sale.id,
  }};
  const preview = await cancellation.preview(request);
  assert.equal(preview.amountCents,1301);
  const confirmation = {...request,data:{...request.data,
    operationId:preview.operationId, fingerprint:preview.fingerprint,
    reason:'Cancelamento fictício QA', confirmed:true, refundHandling:'external_refund_confirmed',
  }};
  await cancellation.confirm(confirmation);
  assert.equal((await cancellation.confirm(confirmation)).replayed,true);
  const saved=await fixture.read('sales',sale.id);
  assert.equal(saved.status,'cancelado');
  assertDiscounted(saved);
  assert.equal((await fixture.read('products',primaryProduct)).estoqueAtual,initialStock);
  assert.equal((await fixture.read('products',secondaryProduct)).estoqueAtual,initialStock);
  assert.equal(await fixture.count('stockMovements'),4);
});

test('rollout bloqueia novos descontos fora da empresa e geração e preserva o recibo original',async()=>{
  const fixture=await setup(),{businessId,uid}=fixture,svc=operationalCommitService(db);
  const capabilities={auth:{uid},data:{kind:'sync_protocol',businessId,workspaceGeneration:0}};
  const {packet}=discounted(fixture);
  process.env.VECONI_ITEM_DISCOUNT_SCOPE=businessId+':1';
  assert.equal((await svc.commit(capabilities)).itemDiscountCreationEnabled,false);
  await assert.rejects(fixture.commit(packet,svc),/está pausada/);
  assert.equal(await fixture.count('sales'),0);
  process.env.VECONI_ITEM_DISCOUNT_SCOPE=businessId+':0';
  assert.equal((await svc.commit(capabilities)).itemDiscountCreationEnabled,true);
  await fixture.commit(packet,svc);
  delete process.env.VECONI_ITEM_DISCOUNT_SCOPE;
  assert.equal((await fixture.commit(packet,svc)).replayed,true);
  assert.equal(await fixture.count('sales'),1);
});

test('liberação central exige frota confirmada e escoa a fila original após pausa', async () => {
  const {deviceManagementService}=require('../../functions/src/services/device-management-service');
  const master=await setup(), selected=await setup(), other=await setup();
  delete process.env.VECONI_ITEM_DISCOUNT_SCOPE;
  const flag='VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED', priorFlag=process.env[flag];
  process.env[flag]='true';
  try {
    let now=Date.now();
    const devices=deviceManagementService(db,{now:()=>now,assertPlatformOwner:context=>{
      if(context.uid!==master.uid)throw Error('Somente administrador de teste');
    }});
    const writer=operationalCommitService(db);
    const proof=(fixture,version='242.17.1')=>writer.commit({auth:{uid:fixture.uid},data:{
      kind:'sync_protocol',businessId:fixture.businessId,workspaceGeneration:0,appVersion:version,
      deviceCapabilities:{item_discount:true},
    }});
    const change=(uid, fields={})=>devices.admin({auth:{uid},data:{
      action:'item_discount_grant',businessId:selected.businessId,workspaceGeneration:0,
      expectedRevision:0,transition:'enable',compatibilityConfirmed:true,...fields,
    }});
    let appVersion='242.16.2';
    const installationId=randomUUID();
    const heartbeat=(fixture,capabilities={device_management:true,item_discount:true})=>devices.report({
      auth:{uid:fixture.uid}, data:{businessId:fixture.businessId,workspaceGeneration:0,installationId,
        deviceType:'mobile',appVersion,updateState:'current',capabilities},
    });
    const list=()=>devices.admin({auth:{uid:master.uid},data:{action:'installations',businessId:selected.businessId}});
    const assertSameDecision=async (fixture, expected, reason) => {
      const [reported, verified]=await Promise.all([heartbeat(fixture),proof(fixture,appVersion)]);
      for(const response of [reported,verified]){
        assert.equal(response.itemDiscountCreationEnabled,expected);
        assert.equal(response.itemDiscountAvailabilityReason,reason);
        assert.equal(response.itemDiscountMinimumVersion,MIN_MANAGED_VERSION);
      }
    };
    await assertSameDecision(selected,false,'server_scope_required');
    await assert.rejects(change(selected.uid),{code:'permission-denied'});
    await assert.rejects(change(master.uid,{compatibilityConfirmed:false}),{code:'failed-precondition'});
    await assert.rejects(change(master.uid,{workspaceGeneration:1}),{code:'failed-precondition'});
    assert.deepEqual(await change(master.uid),{status:'enabled',revision:1});
    await assertSameDecision(selected,false,'compatibility_unconfirmed');
    now+=31_000;
    appVersion=MIN_MANAGED_VERSION;
    await assertSameDecision(selected,true,'enabled');
    const upgraded=(await list()).installations.find(row=>row.installationId===installationId);
    assert.equal(upgraded.appVersion,MIN_MANAGED_VERSION);
    assert.deepEqual(upgraded.itemDiscount,{allowed:true,reason:'enabled'});

    const employeeUid='qa-reader-'+randomUUID();
    await db.doc('users/'+employeeUid).set({
      active:true,businessId:selected.businessId,role:'seller',
    });
    await db.doc('businesses/'+selected.businessId+'/members/'+employeeUid).set({
      uid:employeeUid,status:'active',role:'seller',permissions:{'sales.create':false},
    });
    await assertSameDecision({...selected,uid:employeeUid},false,'permission_denied');
    assert.equal((await heartbeat(selected,{device_management:true})).itemDiscountAvailabilityReason,'compatibility_unconfirmed');
    assert.equal((await list()).itemDiscountMinimumVersion,MIN_MANAGED_VERSION);
    await assertSameDecision(other,false,'server_scope_required');
    delete process.env[flag];
    await assertSameDecision(selected,false,'server_scope_required');
    assert.equal((await list()).itemDiscountCentralEnabled,false);
    process.env[flag]='true';

    const {sale,packet}=discounted(selected);
    const queued=JSON.parse(JSON.stringify(packet));
    await assert.rejects(selected.commit({...queued,createdByAppVersion:'242.16.2'},writer),/Versão original incompatível/);
    assert.equal(await selected.count('sales'),0);
    assert.equal(await selected.count('stockMovements'),0);
    assert.equal(await selected.count('processedOperations'),0);
    assert.deepEqual(await change(master.uid,{expectedRevision:1,transition:'pause'}),{status:'paused',revision:2});
    await assert.rejects(change(master.uid),{code:'aborted'});
    appVersion='242.18.1';
    await assertSameDecision(selected,false,'feature_disabled');
    await selected.commit(queued,writer);
    assert.equal((await selected.commit(queued,writer)).replayed,true);
    assertDiscounted(await selected.read('sales',sale.id));
    assert.equal(await selected.count('processedOperations'),1);
    assert.equal(await selected.count('sales'),1);
    assert.equal(await selected.count('stockMovements'),2);
    assert.equal(await other.count('sales'),0);
  } finally {
    if(priorFlag===undefined)delete process.env[flag];else process.env[flag]=priorFlag;
  }
});

test('maquininha simulada cobra o líquido, bloqueia finalizador antigo e conclui uma vez',async()=>{
  const fixture=await setup(),{businessId,spaceId,uid}=fixture;
  const {terminalPaymentService}=require('../../functions/src/terminal-payments/terminal-payment-service');
  const {ProviderRegistry}=require('../../functions/src/terminal-payments/provider-registry');
  const {SimulatorProvider,SIMULATOR_CAPABILITIES}=require('../../functions/src/terminal-payments/providers/simulator-provider');
  const {permissionService}=require('../../functions/src/services/permission-service');
  const provider=new SimulatorProvider(),charges=[];
  const create=provider.createPayment.bind(provider);
  provider.createPayment=options=>{charges.push(options.intent.amountCents);return create(options);};
  await db.doc('businesses/'+businessId).update({'paymentFeatures.integratedPaymentsV1':true,'paymentFeatures.mock':true});
  await db.doc('businesses/'+businessId+'/paymentTerminals/qa-terminal').set({
    businessId, provider:'simulator', status:'connected', nickname:'Terminal fictício QA',
    capabilities:{...SIMULATOR_CAPABILITIES}, allowedSpaceIds:[spaceId],
  });
  const terminal=terminalPaymentService(db,{permissionService,registry:new ProviderRegistry([provider])});
  const call=(name,data)=>terminal[name]({auth:{uid},data:{businessId,workspaceGeneration:0,...data}});
  const before=structuredClone(fixture.frontend.data()),{sale:format}=discounted(fixture);
  fixture.frontend.replace(before);
  const createRequest={idempotencyKey:randomUUID(),terminalId:'qa-terminal',saleDraft:format,amountCents:1301,paymentMethod:'credit'};
  await assert.rejects(call('createPayment',{...createRequest,amountCents:1408}),/Total da cobrança/);
  await assert.rejects(call('createPayment',createRequest),/não está disponível para pagamento na maquininha/);
  process.env.VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE=businessId+':0';
  assert.deepEqual(charges,[]);
  const {intent}=await call('createPayment',createRequest);
  assert.equal(intent.amountCents,1301);
  assert.equal((await call('createPayment',createRequest)).reused,true);
  assert.deepEqual(charges,[1301]);
  delete process.env.VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE;
  const approved=await call('dispatchPayment',{intentId:intent.id,simulatorScenario:'approved'});
  assert.equal(approved.intent.status,'approved');
  const request={intentId:intent.id,claimToken:randomUUID()};
  await assert.rejects(call('claimFinalization',request),/Atualize o aplicativo/);
  await call('claimFinalization',{...request,itemDiscountReceiptVersion:2});
  const current=await call('getPaymentStatus',{intentId:intent.id});
  const {saleDraft}=current.intent;
  const {sale,packet}=draft(fixture,{
    ...saleDraft,id:intent.saleId,operationId:intent.finalizationOperationId,
    formaPagamento:'cartao_presencial',paymentIntentId:intent.id,terminalId:intent.terminalId,
  });
  const incompatible=structuredClone(packet),write=incompatible.payload.writes.find(w=>w.entityType==='sales');
  write.data.monetaryPolicy=Money.POLICY;
  delete write.data.discountBreakdown;
  for(const item of write.data.itens){
    delete item.descontoItem;
    delete item.descontoItemCents;
    delete item.descontoGeralCents;
    item.precoFinalUnitario=Number(item.precoFinalUnitario.toFixed(4));
  }
  await assert.rejects(fixture.commit(incompatible),/não corresponde ao desconto da cobrança aprovada/);
  delete process.env.VECONI_ITEM_DISCOUNT_SCOPE;
  await fixture.commit(packet);
  assert.equal((await fixture.commit(packet)).replayed,true);
  await call('acknowledgeFinalization',{...request,saleId:sale.id});
  await call('acknowledgeFinalization',{...request,saleId:sale.id});
  assertDiscounted(await fixture.read('sales',sale.id));
  assert.equal(await fixture.count('sales'),1);
  assert.equal(await fixture.count('paymentReceivables'),1);
  assert.equal((await fixture.read('paymentReceivables',intent.id)).grossAmountCents,1301);
  assert.deepEqual(charges,[1301]);
});

test('Fiado usa o líquido para saldo e recibo sem repetir o débito', async () => {
  const fixture = await setup();
  const { sale, packet } = discounted(fixture, 'fiado');
  await fixture.commit(packet);
  assert.equal((await fixture.commit(structuredClone(packet))).replayed, true);
  const saved = await fixture.read('sales', sale.id);
  assertDiscounted(saved);
  assert.equal(saved.creditOriginalAmount, 13.01);
  assert.equal(saved.creditRemainingAmount, 13.01);
  assert.equal((await fixture.read('clients', customerId)).saldo, -25.01);
  assert.equal((await fixture.read('clients', customerId)).financialVersion, 13);
  assert.equal(await fixture.count('balanceEvents'), 1);
  assert.equal(await fixture.count('processedOperations'), 1);
  assert.equal(await fixture.count('stockMovements'), 2);
  const receipt = await operationalCommitService(db).receipt({
    auth: { uid: fixture.uid },
    data: { businessId: fixture.businessId, spaceId: fixture.spaceId, saleId: sale.id, operationId: sale.operationId },
  });
  assert.equal(receipt.confirmed, true);
});

test('lote preserva vendas independentes e cancela uma sem reverter a outra', async () => {
  const fixture = await setup({batchCustomer:true});
  const saleBatchId = randomUUID();
  const paid = discounted(fixture, 'pago', { saleBatchId, clienteId: batchPaidCustomer });
  const credit = discounted(fixture, 'fiado', { saleBatchId });
  assert.notEqual(paid.sale.id, credit.sale.id);
  assert.notEqual(paid.packet.operationId, credit.packet.operationId);
  await fixture.commit(paid.packet);
  await fixture.commit(credit.packet);
  for (const entry of [paid, credit]) {
    assert.equal((await fixture.commit(structuredClone(entry.packet))).replayed, true);
    const saved = await fixture.read('sales', entry.sale.id);
    assert.equal(saved.saleBatchId, saleBatchId);
    assert.equal(saved.spaceId, fixture.spaceId);
    assert.equal(saved.clienteId, entry.sale.clienteId);
    assertDiscounted(saved);
  }
  assert.equal(await fixture.count('sales'), 2);
  assert.equal(await fixture.count('processedOperations'), 2);
  assert.equal(await fixture.count('stockMovements'), 4);
  assert.equal((await fixture.read('clients', batchPaidCustomer)).saldo, 0);
  assert.equal((await fixture.read('clients', customerId)).saldo, -25.01);
  const {saleCancellationService} = require('../../functions/src/services/sale-cancellation-service');
  const cancellation = saleCancellationService(db);
  const request = {auth:{uid:fixture.uid}, data:{
    businessId:fixture.businessId, spaceId:fixture.spaceId, workspaceGeneration:0, saleId:paid.sale.id,
  }};
  const preview = await cancellation.preview(request);
  const confirmation = {...request,data:{...request.data, operationId:preview.operationId,
    fingerprint:preview.fingerprint, reason:'Cancelamento fictício QA do lote', confirmed:true,
    refundHandling:'external_refund_confirmed',
  }};
  await cancellation.confirm(confirmation);
  assert.equal((await cancellation.confirm(confirmation)).replayed, true);
  assert.equal((await fixture.read('sales', paid.sale.id)).status, 'cancelado');
  assert.equal((await fixture.read('sales', credit.sale.id)).status, 'fiado');
  assert.equal((await fixture.read('clients', customerId)).saldo, -25.01);
  assert.equal((await fixture.read('products', primaryProduct)).estoqueAtual, initialStock - 3);
  assert.equal(await fixture.count('stockMovements'), 6);
});

test('lote permite Desfazer da última venda comum sem remover a primeira', async () => {
  const fixture = await setup({batchCustomer:true});
  const saleBatchId = randomUUID();
  const itens = [{ produtoId: primaryProduct, quantidade: 1, precoOriginal: 3.3333, precoFinalUnitario: 3.3333 }];
  const first = draft(fixture, {saleBatchId, clienteId:batchPaidCustomer, itens});
  const last = draft(fixture, {saleBatchId, itens});
  await fixture.commit(first.packet);
  await fixture.commit(last.packet);
  const {packet} = fixture.frontend.undo(last.sale.id);
  await fixture.commit({...packet, workspaceGeneration:0, syncProtocolVersion:1, createdByAppVersion:MIN_MANAGED_VERSION});
  assert.equal((await fixture.read('sales', first.sale.id)).status, 'pago');
  assert.equal((await fixture.read('sales', last.sale.id)).status, 'cancelado');
  assert.equal((await fixture.read('products', primaryProduct)).estoqueAtual, initialStock - 1);
  assert.equal(await fixture.count('sales'), 2);
  assert.equal(await fixture.count('stockMovements'), 3);
});

test('desconto ou subtotal incoerente é rejeitado sem efeitos comerciais', async () => {
  const fixture = await setup();
  const { packet } = discounted(fixture, 'fiado');
  const stock = await fixture.read('products', primaryProduct);
  const client = await fixture.read('clients', customerId);
  for (const change of [
    sale => { sale.itens[0].descontoItem.value += 1; },
    sale => { sale.itens[0].subtotalFinal += 0.01; },
    sale => { sale.itens[0].descontoGeralCents += 1; },
    sale => { delete sale.monetaryPolicy; },
  ]) {
    const invalid = structuredClone(packet);
    const sale = invalid.payload.writes.find(write => write.entityType === 'sales').data;
    change(sale);
    await assert.rejects(fixture.commit(invalid), { code: 'invalid-argument' });
    assert.deepEqual(await fixture.read('products', primaryProduct), stock);
    assert.deepEqual(await fixture.read('clients', customerId), client);
    for (const collection of ['sales', 'stockMovements', 'balanceEvents', 'processedOperations']) {
      assert.equal(await fixture.count(collection), 0);
    }
  }
});

test('pacote legado sem metadados confirma os valores originais', async () => {
  const fixture = await setup();
  const { sale, packet } = draft(fixture, {
    itens: [{ produtoId: primaryProduct, quantidade: 2, precoOriginal: 3.25, precoFinalUnitario: 3.25 }],
  });
  const old = packet.payload.writes.find(write => write.entityType === 'sales').data;
  delete old.monetaryPolicy;
  assert.equal(old.discountBreakdown, undefined);
  await fixture.commit(packet);
  assert.equal((await fixture.commit(structuredClone(packet))).replayed, true);
  const saved = await fixture.read('sales', sale.id);
  assert.equal(saved.valorFinal, 6.5);
  assert.equal(saved.discountBreakdown, undefined);
  assert.equal((await fixture.read('products', primaryProduct)).estoqueAtual, initialStock - 2);
  assert.equal(await fixture.count('processedOperations'), 1);
});
