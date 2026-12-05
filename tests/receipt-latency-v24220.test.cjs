'use strict';
// V242.20 — recebimento de Fiado mais rápido, sem confirmação falsa. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const {scenario} = require('../scripts/audit-receipt-latency-v24220.cjs');
const source = fs.readFileSync('js/firebase/sync.js', 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

// The screen may only say "Pagamento recebido" after the server applied the payment.
function assertTruthful(result) {
  assert.ok(result.paymentsApplied <= 1 && result.localPayments <= 1, 'um único pagamento');
  if (result.screen === 'confirmado') {
    assert.equal(result.paymentsApplied, 1);
    assert.ok(result.tapToConfirmedOnScreen >= result.tapToServerApplied, 'confirmação nunca antes do servidor');
  } else assert.equal(result.tapToConfirmedOnScreen, null);
}

test('internet rápida e lenta: rota relida no toque, um commit e o recibo do servidor na mesma resposta', async () => {
  for (const profile of ['rapida', 'lenta']) {
    const r = await scenario({name: profile, profile});
    assertTruthful(r);
    assert.equal(r.screen, 'confirmado');
    assert.equal(r.callsBeforeCommit, 1, 'só a rota é relida; a versão do servidor é reaproveitada');
    assert.deepEqual(r.byKind, {fiado_receipt_route: 1, commit: 1}, 'sem leitura separada do recibo');
    assert.equal(r.openCalls, 2);
  }
});

test('clique duplo grava e envia um único recebimento', async () => {
  const r = await scenario({name: 'duplo', profile: 'lenta', doubleTap: true});
  assertTruthful(r);
  assert.equal(r.paymentsApplied, 1);
  assert.equal(r.byKind.commit, 1);
});

test('resposta perdida: só confirma depois de ler o servidor, sem reenviar o pagamento', async () => {
  const r = await scenario({name: 'perdida', lostCommitResponse: true});
  assertTruthful(r);
  assert.equal(r.screen, 'confirmado');
  assert.equal(r.commitBodiesApplied, 1, 'aplicado uma vez');
  assert.ok(r.tapToConfirmedOnScreen >= 4000, 'espera o prazo do envio antes de ler');
});

test('sem conexão depois do toque: mostra "registrado neste aparelho" e confirma após reconectar', async () => {
  const r = await scenario({name: 'reconexão', offlineAfterRecordMs: 8000});
  assertTruthful(r);
  assert.equal(r.stages[0], 'offline');
  assert.equal(r.screen, 'confirmado');
  assert.ok(r.tapToCommitSent >= 8000);
  assert.deepEqual(r.errors, []);
});

test('recebimento salvo durante uma sincronização é enviado logo depois dela', async () => {
  const r = await scenario({name: 'em andamento', busyPullAtTap: true});
  assertTruthful(r);
  assert.equal(r.screen, 'confirmado');
  assert.ok(r.tapToCommitSent < 2500);
  assert.equal(r.stages[0], 'queued');
});

test('rota antiga ou saldo local alterado: a rota é lida de novo antes de gravar', async () => {
  const slow = await scenario({name: 'digitação longa', profile: 'lenta', typingMs: 20000});
  assertTruthful(slow);
  assert.equal(slow.byKind.fiado_receipt_route, 1);
  const updated = await scenario({name: 'aparelho atualizado', routeChangedAfterOpen: true, localUpdatedAfterOpen: true});
  assert.equal(updated.localPayments, 0, 'nada gravado');
  assert.equal(updated.screen, 'erro');
  assert.match(updated.errors.join(' '), /saldo ou a origem mudou/);
});

test('saldo alterado em outro aparelho depois de abrir: recusado no toque, nada gravado nem pendente', async () => {
  const r = await scenario({name: 'mudou no servidor', routeChangedAfterOpen: true});
  assertTruthful(r);
  assert.equal(r.localPayments, 0);
  assert.equal(r.byKind.commit, undefined);
  assert.equal(r.screen, 'erro');
  assert.match(r.errors.join(' '), /saldo ou a origem mudou/);
});

test('servidor anterior (sem recibo no commit): o app lê o recibo como antes', async () => {
  const {execFileSync} = require('node:child_process');
  const out = execFileSync(process.execPath, ['scripts/audit-receipt-latency-v24220.cjs', '.', '--servidor-antigo', '--json'], {encoding: 'utf8'});
  const fast = JSON.parse(out)[0];
  assertTruthful(fast);
  assert.equal(fast.screen, 'confirmado');
  assert.deepEqual(fast.byKind, {fiado_receipt_route: 1, commit: 1, payment_confirmation: 1});
});

test('internet instável: nunca duplica nem confirma sem o servidor', async () => {
  for (let seed = 1; seed <= 15; seed++) {
    const r = await scenario({name: 'instável', profile: 'lenta', unstable: true, seed});
    assertTruthful(r);
    assert.equal(r.commitBodiesApplied, r.paymentsApplied);
  }
});

function writerFixture() {
  const calls = [];
  const c = {navigator: {onLine: true}, Date, JSON, Number, String, Error, Object, Promise,
    currentUser: {uid: 'qa-dono'}, auth: {currentUser: {uid: 'qa-dono'}}, AdiFestaBuild: {release: 242},
    assertSyncProtocolBundle() {},
    FirebaseCallable: async (name, data) => { calls.push(data); return {data: {businessId: data.businessId, workspaceGeneration: data.workspaceGeneration,
      fiadoReceiptRouteVersion: 1, fiadoScopedReceiptVersion: 1, fiadoReceiptProofVersion: 2}}; }};
  c.window = c; vm.createContext(c);
  vm.runInContext(section('const FIADO_WRITER_REUSE_MS', 'function saleQueueRequiresReview('), c);
  return {c, calls};
}

test('versão do servidor: reaproveitada por 60 s só para o mesmo usuário, empresa, geração e versão', async () => {
  const {c, calls} = writerFixture(), realNow = Date.now;
  try {
    let t = 1_000_000; c.Date = {now: () => t}; Date.now = () => t;
    await c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true});
    await c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true});
    assert.equal(calls.length, 1, 'reaproveitada');
    await c.assertFiadoReceiptWriter('qa-empresa', 0, 1);
    assert.equal(calls.length, 2, 'sem reuse sempre consulta');
    await c.assertFiadoReceiptWriter('qa-outra', 0, 1, {reuse: true});
    await c.assertFiadoReceiptWriter('qa-empresa', 1, 1, {reuse: true});
    assert.equal(calls.length, 4, 'outra empresa ou geração consulta');
    c.currentUser.uid = 'qa-outra-pessoa';
    await c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true});
    assert.equal(calls.length, 5, 'outra pessoa consulta');
    c.currentUser.uid = 'qa-dono';
    t += 60_001;
    await c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true});
    assert.equal(calls.length, 6, 'vencida consulta');
    await Promise.all([c.assertFiadoReceiptWriter('qa-empresa', 2, 1), c.assertFiadoReceiptWriter('qa-empresa', 2, 1)]);
    assert.equal(calls.length, 7, 'chamadas simultâneas compartilham a mesma consulta');
  } finally { Date.now = realNow; }
});

test('versão do servidor: falha não fica guardada e resposta incompatível continua recusada', async () => {
  const {c, calls} = writerFixture();
  const ok = c.FirebaseCallable;
  c.FirebaseCallable = async () => { throw Object.assign(Error('rede'), {code: 'functions/unavailable'}); };
  await assert.rejects(c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true}), /rede/);
  c.FirebaseCallable = async () => ({data: {businessId: 'qa-empresa', workspaceGeneration: 0, fiadoReceiptRouteVersion: 1}});
  await assert.rejects(c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true}), {code: 'fiado-writer-unavailable'});
  await assert.rejects(c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true}), {code: 'fiado-writer-unavailable'}, 'reaproveitada continua validada');
  c.FirebaseCallable = ok;
  c.navigator.onLine = false;
  await assert.rejects(c.assertFiadoReceiptWriter('qa-empresa', 0, 1, {reuse: true}), /Conecte-se/);
  assert.equal(calls.length, 0);
});

test('fila: recebimento sai sem a espera de 500 ms e a verificação da fila reaproveita a versão recente', () => {
  assert.match(source, /scheduleImmediate\(eventKind === "payment" \? 0 : undefined\)/);
  // The real receipt path queues as local_preparing and is promoted here.
  assert.match(section('function resumePreparedSales(', 'function createPaymentOperation('),
    /paymentPromoted = true;[\s\S]*scheduleImmediate\(paymentPromoted \? 0 : undefined\)/);
  assert.match(section('async function commitQueueItem(', 'async function verifySaleQueueCommit('),
    /some\(write=>write\?\.entityType==='payments'&&write\.operation==='create'\)\?\{paymentConfirmationVersion:1\}:\{\}/, 'só recebimentos pedem o recibo');
  assert.match(section('async function commitQueueItem(', 'async function verifySaleQueueCommit('),
    /assertFiadoReceiptWriter\(item\.businessId,item\.workspaceGeneration\?\?0,item\.payload\.fiadoReceiptRoute\?\.scopedReceiptVersion,\{reuse:true\}\)/);
});

test('sincronização automática pedida durante outra passada roda logo em seguida, uma vez', async () => {
  const scheduled = [];
  let release;
  const c = {automaticSyncPromise: null, quickTimer: null, currentUser: {uid: 'qa'}, cloudPaused: false,
    setTimeout: (fn, ms) => { scheduled.push(ms); return 1; }, clearTimeout() {},
    runAutomaticSync: () => new Promise(resolve => { release = resolve; })};
  vm.createContext(c);
  vm.runInContext(section('function automaticSync() {', 'function startAutoSync() {'), c);
  const first = c.automaticSync();
  c.automaticSync(); c.automaticSync();
  release(); await first; await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(scheduled, [0], 'uma nova passada imediata');
  c.runAutomaticSync = async () => {};
  scheduled.length = 0;
  await c.automaticSync();
  assert.deepEqual(scheduled, [], 'sem pedido novo, sem passada extra');
});

test('estado de envio vem da fila e do registro local, sem afirmar confirmação', () => {
  const queue = [], payments = [];
  const c = {currentUser: {uid: 'qa'}, navigator: {onLine: true}, String, Date, JSON,
    activeBusinessId: () => 'qa-empresa', readQueueStrict: () => queue, classifyQueueOperation: item => ({replayBlocked: item.blocked === true}),
    DB: {carregar: () => ({pagamentos: payments})}, dispatchEvent() {}, CustomEvent: class {}};
  vm.createContext(c);
  vm.runInContext(section('function operationStateHint(', 'function markLocalPaymentConfirmed('), c);
  const state = id => c.receiptDeliveryState(id).stage;
  const item = {operationId: 'op', businessId: 'qa-empresa', userId: 'qa', status: 'pending', lastAttemptAt: null};
  queue.push(item);
  assert.equal(state('op'), 'queued');
  c.navigator.onLine = false; assert.equal(state('op'), 'offline'); c.navigator.onLine = true;
  item.lastAttemptAt = '2026-12-04T12:00:00.000Z'; assert.equal(state('op'), 'retrying');
  item.status = 'syncing'; assert.equal(state('op'), 'sending');
  item.status = 'manual_review'; assert.equal(state('op'), 'review');
  item.status = 'pending'; item.blocked = true; assert.equal(state('op'), 'review');
  queue.length = 0;
  payments.push({operationId: 'op', status: 'pending_sync'});
  assert.equal(state('op'), 'unknown', 'fora da fila sem aplicação: não afirma nada');
  payments[0].status = 'applied'; assert.equal(state('op'), 'server_accepted');
  payments[0].status = 'error'; assert.equal(state('op'), 'review');
  queue.push({operationId: 'op', businessId: 'outra', userId: 'qa', status: 'syncing'});
  assert.equal(state('op'), 'review', 'item de outra empresa é ignorado');
});

test('recibo do commit: só em memória, uso único, 60 s, mesma pessoa, empresa e geração', () => {
  let t = 1_000_000;
  const c = {JSON, String, Map, Date: {now: () => t}, currentUser: {uid: 'qa-dono'}, activeBusinessId: () => 'qa-empresa', DB: {getWorkspaceGeneration: () => 0}};
  vm.createContext(c);
  vm.runInContext(section('const PAYMENT_CONFIRMATION_TTL_MS', 'function markLocalPaymentConfirmed('), c);
  const item = {operationId: 'op', businessId: 'qa-empresa', workspaceGeneration: 0};
  const receipt = {confirmed: true, operationId: 'op', businessId: 'qa-empresa', workspaceGeneration: 0, amount: 10};
  const keep = reply => c.keepPaymentConfirmation(item, reply), take = () => c.takePaymentConfirmation('op');
  keep({paymentConfirmation: receipt}); assert.equal(take(), null, 'sem versão');
  for (const wrong of [{confirmed: false}, {operationId: 'outra'}, {businessId: 'outra'}, {workspaceGeneration: 1}]) {
    keep({paymentConfirmationVersion: 1, paymentConfirmation: {...receipt, ...wrong}});
    assert.equal(take(), null, JSON.stringify(wrong));
  }
  keep({paymentConfirmationVersion: 1, paymentConfirmation: receipt});
  assert.equal(JSON.stringify(take()), JSON.stringify(receipt));
  assert.equal(take(), null, 'uso único');
  keep({paymentConfirmationVersion: 1, paymentConfirmation: receipt}); t += 60_001;
  assert.equal(take(), null, 'vencido');
  keep({paymentConfirmationVersion: 1, paymentConfirmation: receipt}); c.currentUser.uid = 'qa-outra';
  assert.equal(take(), null, 'outra pessoa'); c.currentUser.uid = 'qa-dono';
  keep({paymentConfirmationVersion: 1, paymentConfirmation: receipt}); c.activeBusinessId = () => 'qa-outra';
  assert.equal(take(), null, 'outra empresa');
});

test('tela: o recibo do commit confirma sem nova leitura; compartilhar e recibo divergente leem o servidor', async () => {
  const {harness} = require('./helpers/receipt-messages-v220.cjs');
  const h = harness({confirmed: true});
  try {
    const identity = {paymentId: 'qa-payment', operationId: 'qa-operation', clientId: 'qa-client'};
    let held = null;
    h.w.SyncFirebase = {...(h.w.SyncFirebase || {}), takePaymentConfirmation: id => { const r = id === identity.operationId ? held : null; held = null; return r; }};
    const reads = h.calls();
    held = structuredClone(h.source);
    const confirmed = await h.w.ReceiptMessages.confirm(identity, {onStage() {}});
    assert.equal(confirmed.confirmed, true);
    assert.equal(h.calls(), reads, 'confirmado pelo recibo do commit, sem leitura');
    held = structuredClone(h.source);
    await h.w.ReceiptMessages.confirm(identity);
    assert.equal(h.calls(), reads + 1, 'compartilhar sempre relê o servidor');
    for (const wrong of [{clientId: 'outro'}, {businessId: 'outra'}, {workspaceGeneration: 1}, {paymentId: 'outro'}, {confirmed: false}]) {
      held = {...structuredClone(h.source), ...wrong};
      const before = h.calls();
      await h.w.ReceiptMessages.confirm(identity, {onStage() {}});
      assert.equal(h.calls(), before + 1, 'recibo divergente é ignorado: ' + JSON.stringify(wrong));
    }
  } finally { h.close(); }
});

test('recebimento retido segura só o mesmo cliente, a mesma venda e o estoque; produto em comum não prende outros clientes', () => {
  const context = {needsQueuedReceipt: item => item.syncConfirmationPending === true, definitiveServerRejection: () => false,
    isFavoriteOnlyPacket: () => false, classifyQueueOperation: () => ({category: 'error'})};
  vm.createContext(context);
  vm.runInContext(section('function queuedProductIds(item){', 'function stockQueueDependsOnRejection') +
    section('// A receipt marks the sales it pays', 'const canAttempt'), context);
  const base = {businessId: 'qa-empresa', userId: 'qa-usuario', workspaceGeneration: 0};
  const receipt = (id, client, extra = {}) => ({...base, queueId: id, payload: {writes: [
    {entityType: 'clients', entityId: client, operation: 'update', data: {saldo: 0}},
    {entityType: 'sales', entityId: 'venda-' + client, operation: 'update', data: {status: 'pago', ...extra},
      before: {clienteId: client, itens: [{produtoId: 'qa-produto', quantidade: 1}]}},
    {entityType: 'payments', entityId: 'pag-' + id, operation: 'create', data: {clienteId: client}},
    {entityType: 'paymentAllocations', entityId: 'aloc-' + id, operation: 'create', data: {clienteId: client}}]}});
  const sale = (id, client) => ({...base, queueId: id, payload: {writes: [
    {entityType: 'sales', entityId: 'venda-' + id, operation: 'create', data: {clienteId: client, itens: [{produtoId: 'qa-produto', quantidade: 1}]}}]}});
  const held = {...receipt('q1', 'qa-a'), status: 'error', lastErrorCode: 'sync-receipt-review-required', syncConfirmationPending: true};
  const blocked = item => context.hasUnconfirmedPredecessor(item, [held, item]);
  assert.equal(blocked(receipt('q2', 'qa-b')), false, 'recebimento de outro cliente com o mesmo produto segue');
  assert.equal(blocked(sale('q3', 'qa-b')), false, 'venda de outro cliente com o mesmo produto segue');
  assert.equal(blocked(receipt('q4', 'qa-a')), true, 'mesmo cliente continua esperando');
  const creditSale = sale('q5', 'qa-a');
  creditSale.payload.writes.push({entityType: 'clients', entityId: 'qa-a', operation: 'update', data: {saldo: -90}});
  assert.equal(blocked(creditSale), true, 'venda fiado do mesmo cliente continua esperando');
  assert.equal(blocked({...sale('q6', 'qa-c'), payload: {writes: [{entityType: 'sales', entityId: 'venda-qa-a', operation: 'update', data: {active: false}}]}}), true,
    'a mesma venda continua esperando');
  const heldItems = {...receipt('q7', 'qa-a', {itens: [{produtoId: 'qa-produto', quantidade: 2}]}), status: 'error', syncConfirmationPending: true};
  assert.equal(context.hasUnconfirmedPredecessor(sale('q8', 'qa-b'), [heldItems, sale('q8', 'qa-b')]), true, 'itens alterados ainda contam o produto');
  const heldSale = {...sale('q9', 'qa-a'), status: 'syncing'};
  assert.equal(context.hasUnconfirmedPredecessor(sale('q10', 'qa-b'), [heldSale, sale('q10', 'qa-b')]), true, 'ordem de estoque entre vendas preservada');
});

test('recusa no toque por conexão: orientação clara quando nada foi gravado; mensagens do servidor preservadas', () => {
  const fiados = fs.readFileSync('js/fiados.js', 'utf8'), start = fiados.indexOf('  // V242.20: a connection lost while');
  const context = {window: {DB: {carregar: () => ({pagamentos: [{operationId: 'qa-op-gravada'}]})}}};
  vm.createContext(context);
  vm.runInContext(fiados.slice(start, fiados.indexOf('  function receiptAttempt(', start)) + ';this.receiptTapMessage=receiptTapMessage;', context);
  const message = context.receiptTapMessage;
  for (const code of ['functions/internal', 'functions/unavailable', 'functions/deadline-exceeded'])
    assert.match(message(Object.assign(Error('internal'), {code}), 'qa-op-nova'), /Nada foi registrado\. Verifique a conexão/);
  assert.equal(message(Object.assign(Error('internal'), {code: 'functions/internal'}), 'qa-op-gravada'), 'internal', 'gravado: não afirma que nada foi registrado');
  assert.equal(message(Object.assign(Error('O saldo ou a origem mudou. Reabra a conta antes de confirmar.'), {code: 'functions/failed-precondition'}), 'qa-op-nova'),
    'O saldo ou a origem mudou. Reabra a conta antes de confirmar.');
  assert.equal(message(Object.assign(Error('Motivo do servidor'), {code: 'functions/internal', details: {reason: 'qa'}}), 'qa-op-nova'), 'Motivo do servidor');
});
