'use strict';
// V242.37: a counter sale refused only because the cloud stock was short is sent once more on
// its own (the server accepts it from V242.37 on, published first). Same operationId, so no
// duplicate; if it is refused again it stays a refusal. Nothing else changes. Fictitious data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Rejection = require('../functions/src/shared/sync-rejection.js');

const sync = fs.readFileSync('js/firebase/sync.js', 'utf8');
const span = (source, start, end) => {
  const i = source.indexOf(start); assert.ok(i >= 0, start);
  const j = source.indexOf(end, i + start.length); assert.ok(j > i, end);
  return source.slice(i, j);
};
const fn = (source, start) => { const i = source.indexOf(start); assert.ok(i >= 0, start); return source.slice(i, source.indexOf('\n}', i) + 2); };

function load() {
  const c = {
    VeconiSyncRejection: Rejection, localStorage: {getItem: () => null}, recoveryResolutionKey: () => 'chave',
    readPaymentRecoveryReceipt: () => null, readRecoveryResolution: () => null, readQueueArchive: () => null,
    queueManualReviewReason: () => '', queueQuarantineReason: () => '', favoriteWriteWasRejected: () => false,
    canWriteSharedSettings: () => true, queueRetryDelay: () => 0, window: {},
  };
  vm.createContext(c);
  vm.runInContext(fn(sync, 'function brandRejectedItem(') +
    span(sync, 'const definitiveServerRejection =', 'const isFavoriteProductWrite') +
    span(sync, 'function classifyQueueOperation(', 'async function assertCancellationQueueClear(') +
    span(sync, 'const canAttempt =', 'function paymentQueueRequiresReview(') +
    '\nthis.stockShortfallAutoRetry = stockShortfallAutoRetry; this.canAttempt = canAttempt;', c);
  return c;
}
const STOCK = 'Estoque insuficiente ou reservado.';
const refused = (extra = {}, code = 'failed-precondition', message = STOCK) => ({
  queueId: 'fila-ficticia', operationId: 'op-ficticia-1', status: 'error', syncProtocolVersion: 1, attempts: 2,
  lastAttemptAt: '2026-12-19T12:28:23.000Z',
  lastErrorOutcome: 'rejected', lastErrorStage: 'server_operational_commit', lastErrorCode: code, lastErrorMessage: message,
  ...Rejection.queueFields({code, message, details: Rejection.details(message, code)}),
  payload: {eventKind: 'sale', writes: [{entityType: 'sales', operation: 'create', entityId: 'venda-ficticia', data: {}}]}, ...extra,
});

test('a venda recusada por estoque volta a ser enviada uma vez, sozinha', () => {
  const c = load(), item = refused();
  assert.equal(c.stockShortfallAutoRetry(item), true);
  assert.equal(c.canAttempt(item, false, false), true);
  assert.equal(c.canAttempt({...item, lastErrorCode: 'functions/failed-precondition'}, false, false), true);
});

test('depois da tentativa automática, não repete (sem laço de reenvio)', () => {
  const c = load(), item = refused({stockShortfallRetriedAt: '2026-12-19T20:00:00.000Z'});
  assert.equal(c.stockShortfallAutoRetry(item), false);
  assert.equal(c.canAttempt(item, false, false), false);
  assert.equal(c.canAttempt(item, true, true), true, 'o reenvio manual continua disponível');
});

test('outras recusas e outros tipos de operação continuam como estavam', () => {
  const c = load();
  for (const item of [
    refused({}, 'invalid-argument', 'Itens inválidos.'),
    refused({}, 'failed-precondition', 'Venda com revisão/troca/crédito exige fluxo dedicado.'),
    refused({lastErrorOutcome: 'unknown'}),
    refused({lastErrorStage: 'local_validation'}),
    refused({}, 'permission-denied', STOCK),
    refused({payload: {eventKind: 'payment', writes: [{entityType: 'payments', operation: 'create', entityId: 'p', data: {}}]}}),
    refused({payload: {eventKind: 'simple', writes: [{entityType: 'products', operation: 'update', entityId: 'x', data: {}}]}}),
    refused({status: 'pending'}),
  ]) assert.equal(c.stockShortfallAutoRetry(item), false, JSON.stringify([item.lastErrorCode, item.lastErrorMessage, item.lastErrorOutcome, item.lastErrorStage, item.payload.eventKind, item.status]));
});

test('a marca da tentativa é gravada antes do envio e preservada se a recusa voltar', () => {
  const attempt = span(sync, 'const beforeAttempt = live[position];', 'saveQueue(live);');
  assert.match(attempt, /\.\.\.\(stockShortfallAutoRetry\(beforeAttempt\) \? \{stockShortfallRetriedAt: now\(\)\} : \{\}\),\r?\n\s+status: "syncing"/);
  const failure = span(sync, 'failed[failedIndex] = {', 'saveQueue(failed);');
  assert.match(failure, /^failed\[failedIndex\] = \{\r?\n\s+\.\.\.failed\[failedIndex\],/, 'o item gravado com a marca é a base da nova recusa');
});
