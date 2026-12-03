'use strict';
// Incidente "Desfazer venda" + vendas presas (V242.18.2), com dados fictícios e o código real da fila.
// 1. Com internet instável, o Desfazer gastou os 6 envios; o recibo do servidor dizia "ausente"
//    (nada aplicado), mas a fila o marcou como esgotado e nunca mais o reenviou.
// 2. As vendas seguintes do mesmo produto ficaram retidas atrás dele (retryCount 0) e "Sincronizar"
//    terminou com sent 0.
// Agora: renovação de um único envio (Sincronizar, conexão recuperada ou pausa), sempre depois de
// ler o recibo de novo e com o mesmo operationId; a ordem é preservada e nada é duplicado.
const test = require('node:test'), assert = require('node:assert/strict');
const {queueRuntime, fakeServer} = require('./helpers/sync-queue-runtime.cjs');

const uid = 'qa-owner', businessId = 'qa-shop', MIN = 60 * 1000;
const base = {businessId, userId: uid, workspaceGeneration: 0, syncProtocolVersion: 1, payloadVersion: 4, status: 'pending'};
const undo = id => ({...base, queueId: id, operationId: id, payload: {eventKind: 'sale_undo', fiadoHistoryVersion: 1, writes: [
  {entityType: 'sales', entityId: 'venda-errada', operation: 'update', before: {id: 'venda-errada', clienteId: 'cliente-a', formaPagamento: 'fiado', status: 'fiado', itens: [{produtoId: 'produto-qa', quantidade: 1}]},
    data: {active: false, deletedAt: '2026-11-16T11:59:00.000Z'}},
  {entityType: 'clients', entityId: 'cliente-a', operation: 'update', before: {saldo: -24, financialVersion: 2}, data: {saldo: -12, financialVersion: 3}},
  {entityType: 'stockMovements', entityId: 'mov-' + id, operation: 'create', data: {operationId: id, produtoId: 'produto-qa', tipo: 'venda_desfeita', quantidade: 1}},
]}});
const sale = (id, client) => ({...base, queueId: id, operationId: id, payload: {eventKind: 'sale', writes: [
  {entityType: 'sales', entityId: 'venda-' + id, operation: 'create', data: {operationId: id, clienteId: client, status: 'pago', formaPagamento: 'dinheiro', itens: [{produtoId: 'produto-qa', quantidade: 1}]}},
  {entityType: 'stockMovements', entityId: 'mov-' + id, operation: 'create', data: {operationId: id, produtoId: 'produto-qa', tipo: 'saida_venda', quantidade: -1}},
]}});
const laterSales = () => Array.from({length: 6}, (_, i) => sale('venda-posterior-' + (i + 1), 'cliente-' + (i + 1)));

// Reads answer, commits fail: the instability seen in the incident.
function flakyServer() {
  const server = fakeServer();let commitsDown = true;
  const handler = async (name, request, context) => {
    if (commitsDown && name === 'commitOperationalSync') throw Object.assign(Error('Service Unavailable'), {code: 'functions/unavailable'});
    return server(name, request, context);
  };
  return Object.assign(handler, {server, up() { commitsDown = false; }});
}
const commits = (h, id) => h.calls.filter(call => call.name === 'commitOperationalSync' && (!id || call.request.item.operationId === id));

async function exhausted() {
  const server = flakyServer();
  const h = queueRuntime(new Map([[uid + ':' + businessId, JSON.stringify([undo('desfazer-qa'), ...laterSales()])]]), {server});
  await h.run();
  for (let i = 0; i < 6; i++) await h.advance();
  const [head, ...rest] = h.queue();
  assert.equal(head.lastErrorCode, 'sync-retry-exhausted', 'reprodução: Desfazer esgotado com recibo ausente');
  assert.equal(commits(h, 'desfazer-qa').length, 6);
  assert.equal(rest.length, 6);
  assert.ok(rest.every(item => !item.lastAttemptAt && !item.attempts), 'reprodução: vendas posteriores nunca tentadas');
  assert.equal(h.timers.size, 0, 'sem laço automático depois de esgotar');
  return {h, server};
}

test('incidente: com a internet de volta, Sincronizar reenvia o mesmo Desfazer e libera as 6 vendas na ordem', async () => {
  const {h, server} = await exhausted();
  server.up();
  const result = await h.context.processSyncQueue({force: true, manualRetry: true});
  assert.equal(result.sent, 7, 'antes: sent 0');
  assert.deepEqual(h.queue(), []);
  const order = commits(h).slice(6).map(call => call.request.item.operationId);
  assert.deepEqual(order, ['desfazer-qa', ...laterSales().map(item => item.operationId)], 'Desfazer primeiro, depois as vendas');
  assert.equal(server.server.applied.size, 7, 'cada operação aplicada uma única vez');
  const receiptBeforeResend = h.calls.findLastIndex(call => call.name === 'getOperationalSyncReceipt' && call.request.operationId === 'desfazer-qa');
  assert.ok(receiptBeforeResend >= 0 && receiptBeforeResend < h.calls.findIndex((call, i) => i > 11 && call.name === 'commitOperationalSync'), 'recibo lido antes do reenvio');
});

test('sem ação da pessoa: depois da pausa, a próxima sincronização automática recupera sozinha', async () => {
  const {h, server} = await exhausted();
  server.up();
  h.tick(5 * MIN);
  await h.run();
  assert.equal(commits(h).length, 6, 'antes da pausa nada é reenviado');
  h.tick(10 * MIN);
  await h.run();
  assert.deepEqual(h.queue(), []);
  assert.equal(server.server.applied.size, 7);
});

test('conexão recuperada: a renovação não espera a pausa', async () => {
  const {h, server} = await exhausted();
  server.up();
  h.tick(6 * MIN);
  h.context.__d3.setRestored(h.clock());
  await h.run();
  assert.deepEqual(h.queue(), []);
  assert.equal(server.server.applied.size, 7);
});

test('servidor ainda fora: cada renovação custa um único envio e volta a esgotar, sem laço', async () => {
  const {h} = await exhausted();
  await h.context.processSyncQueue({force: true, manualRetry: true});
  assert.equal(commits(h, 'desfazer-qa').length, 7);
  for (let i = 0; i < 3 && h.timers.size; i++) await h.advance();
  assert.equal(commits(h, 'desfazer-qa').length, 7, 'nenhum envio extra antes da próxima renovação');
  assert.equal(h.queue()[0].lastErrorCode, 'sync-retry-exhausted');
  assert.equal(h.queue()[0].exhaustedRenewals, 1);
  assert.equal(h.timers.size, 0);
  assert.ok(h.queue().slice(1).every(item => !item.lastAttemptAt), 'ordem preservada: vendas continuam esperando');
});

test('recebimento esgotado nunca é renovado', async () => {
  const payment = {...base, queueId: 'pagamento-qa', operationId: 'pagamento-qa', status: 'error', lastErrorCode: 'sync-retry-exhausted', syncConfirmationPending: true,
    attempts: 7, lastAttemptAt: '2026-11-16T10:00:00.000Z', payload: {eventKind: 'payment', writes: [{entityType: 'payments', entityId: 'pagamento-qa', operation: 'create', data: {operationId: 'pagamento-qa', clienteId: 'cliente-a', valor: 12}}]}};
  const server = fakeServer(), h = queueRuntime(new Map([[uid + ':' + businessId, JSON.stringify([payment])]]), {server});
  await h.context.processSyncQueue({force: true, manualRetry: true});
  assert.equal(commits(h).length, 0);
  assert.equal(h.queue()[0].status, 'error');
});

test('recusa definitiva do servidor é resultado conhecido: não retém as vendas seguintes', async () => {
  const server = flakyServer();
  const h = queueRuntime(new Map([[uid + ':' + businessId, JSON.stringify([undo('desfazer-qa'), ...laterSales()])]]), {server});
  await h.run();                                               // 1º envio sem resposta
  server.up();
  server.server.reject('failed-precondition', 'Atalho restrito à última venda. Use o cancelamento canônico.', {reason: 'last_sale_shortcut_only'});
  await h.advance();                                           // recibo ausente, reenvio recusado
  assert.equal(h.queue()[0].lastErrorOutcome, 'rejected');
  await h.run();
  assert.equal(h.queue().length, 1, 'só o Desfazer recusado fica para revisão');
  assert.equal(server.server.applied.size, 6);
});
