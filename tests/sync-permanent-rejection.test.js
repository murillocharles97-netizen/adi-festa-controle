'use strict';
// V242.36: uma recusa definitiva do servidor (HTTP 400: conteúdo inválido ou condição do
// servidor, como estoque) aparece como "Recusada pelo servidor", com o motivo gravado no
// aparelho, e nunca como "Falha temporária de envio". As regras da fila não mudam: nada é
// reenviado sozinho, o original fica no aparelho e outras vendas seguem normalmente.
// Dados fictícios.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Rejection = require('../functions/src/shared/sync-rejection.js');
const F = require('../js/sync-findings.js');

const sync = fs.readFileSync('js/firebase/sync.js', 'utf8');
const ui = fs.readFileSync('js/firebase/firebase-ui.js', 'utf8');
const span = (source, start, end) => {
  const i = source.indexOf(start); assert.ok(i >= 0, start);
  const j = source.indexOf(end, i + start.length); assert.ok(j > i, end);
  return source.slice(i, j);
};
const line = (source, start) => { const i = source.indexOf(start); assert.ok(i >= 0, start); return source.slice(i, source.indexOf('\n', i) + 1); };
const fn = (source, start) => { const i = source.indexOf(start); assert.ok(i >= 0, start); return source.slice(i, source.indexOf('\n}', i) + 2); };

function loadQueueRules() {
  const c = {
    VeconiSyncRejection: Rejection, localStorage: {getItem: () => null}, recoveryResolutionKey: () => 'chave',
    readPaymentRecoveryReceipt: () => null, readRecoveryResolution: () => null, readQueueArchive: () => null,
    queueManualReviewReason: () => '', queueQuarantineReason: () => '', favoriteWriteWasRejected: () => false,
  };
  vm.createContext(c);
  vm.runInContext(fn(sync, 'function brandRejectedItem(') +
    span(sync, 'const definitiveServerRejection =', 'const isFavoriteProductWrite') +
    span(sync, 'function classifyQueueOperation(', 'async function assertCancellationQueueClear(') +
    '\nthis.permanentServerRejection = permanentServerRejection;', c);
  return c;
}
const STOCK = 'Estoque insuficiente ou reservado.';
const refused = (code = 'failed-precondition', message = STOCK, extra = {}) => ({
  operationId: 'op-ficticia-1', status: 'error', syncProtocolVersion: 1, attempts: 2,
  lastErrorOutcome: 'rejected', lastErrorStage: 'server_operational_commit', lastErrorCode: code, lastErrorMessage: message,
  ...Rejection.queueFields({code, message, details: Rejection.details(message, code)}),
  payload: {writes: [{entityType: 'sales', operation: 'create', entityId: 'venda-ficticia', data: {}}]}, ...extra,
});
// Same shape getQueueDiagnostics gives the findings.
const row = (item, rules) => ({operationId: item.operationId, collection: 'sales', documentId: 'venda-ficticia',
  createdAt: '2026-12-18T19:29:00.000Z', errorCode: item.lastErrorCode, errorMessage: item.lastErrorMessage,
  permanentServerRejection: rules.permanentServerRejection(item), ...rules.classifyQueueOperation(item)});

test('reprodução: venda recusada por estoque (400) aparecia como falha temporária "Reenviar"', () => {
  const rules = loadQueueRules(), item = refused();
  const before = F.build({queue: [{...row(item, rules), permanentServerRejection: undefined}]});
  assert.equal(before.findings[0].reason, 'retry_temporary');
  assert.equal(before.findings[0].action, 'retry');
});

test('recusa de estoque vira "Recusada pelo servidor" com o motivo; sai de Recuperáveis', () => {
  const rules = loadQueueRules(), item = refused();
  assert.equal(rules.permanentServerRejection(item), true);
  const result = F.build({queue: [row(item, rules)]}), [finding] = result.findings;
  assert.equal(finding.reason, 'server_rejected');
  assert.equal(finding.kind, 'blocked');
  assert.equal(finding.title, 'Recusada pelo servidor');
  assert.equal(finding.action, 'open_blocked');
  assert.equal(finding.serverMessage, STOCK);
  assert.equal(result.counts.recoverable, 0);
  assert.equal(result.counts.blocked, 1);
});

test('as regras da fila não mudam: nada novo bloqueia outras vendas, o original fica preservado', () => {
  const rules = loadQueueRules(), state = rules.classifyQueueOperation(refused());
  // replayBlocked false: a sale of the same product is not held (sale-dependency guard) and the
  // deliberate manual resend stays available once the cause is corrected.
  assert.equal(state.category, 'error');
  assert.equal(state.replayBlocked, false);
  assert.equal(state.canRetry, true);
  assert.equal(state.reviewReason, null);
  // V242.37: the only automatic exception is one resend of a stock refusal (sync-stock-shortfall-retry).
  assert.ok(sync.includes('(manualRetry || item.status !== "error" || stockShortfallAutoRetry(item))'), 'erro só é reenviado em ação manual');
});

test('outras recusas continuam no caminho que já tinham', () => {
  const rules = loadQueueRules(), is = item => rules.permanentServerRejection(item);
  assert.equal(is(refused('functions/invalid-argument', 'Quantidade inválida.')), true);
  assert.equal(is(refused('internal', 'internal', {lastErrorOutcome: 'unknown'})), false, 'resultado desconhecido');
  assert.equal(is(refused('unavailable', 'offline', {lastErrorOutcome: 'unknown'})), false, 'conexão');
  assert.equal(is(refused('permission-denied', 'Plano ou geração sem acesso de escrita.')), false, 'plano e permissão');
  assert.equal(is(refused('failed-precondition', 'Atualize a VECONI antes de sincronizar. A fila original foi preservada.')), false, 'versão');
  assert.equal(is(refused('failed-precondition', 'Produto novo exige Marca.')), false, 'fluxo da Marca');
  assert.equal(is(refused('failed-precondition', STOCK, {lastErrorOutcome: undefined})), false, 'pacote antigo sem desfecho');
  assert.equal(is(refused('failed-precondition', STOCK, {lastErrorStage: 'local_preflight'})), false, 'verificação local');
  assert.equal(is(refused('sync-retry-exhausted', 'x')), false);
});

test('motivo específico de revisão vence; falha de conexão continua recuperável', () => {
  const rules = loadQueueRules();
  const monetary = {...row(refused('invalid-argument', 'Total não corresponde aos itens.'), rules), canRetry: false, replayBlocked: true, reviewReason: 'monetary_recovery_required'};
  assert.equal(monetary.permanentServerRejection, true);
  const transient = {operationId: 'op-ficticia-2', category: 'error', canRetry: true, replayBlocked: false, collection: 'products', errorCode: 'unavailable', permanentServerRejection: false};
  const result = F.build({queue: [monetary, transient]}), reason = id => result.findings.find(f => f.operationId === id).reason;
  assert.equal(reason('op-ficticia-1'), 'monetary_recovery_required');
  assert.equal(reason('op-ficticia-2'), 'retry_temporary');
});

test('venda só no aparelho ligada à operação recusada também mostra a recusa e o motivo', () => {
  const rules = loadQueueRules(), item = refused();
  const audit = {generatedAt: '2026-12-19T12:30:00.000Z', collections: {sales: {localTotal: 1, remoteTotal: 0, equal: [], divergent: [], onlyRemote: [],
    onlyLocal: [{documentId: 'venda-ficticia', operationId: 'op-ficticia-1', classification: 'A', queueOperationId: 'op-ficticia-1', category: 'local_only'}]}}};
  const [finding] = F.build({audit, queue: [row(item, rules)]}).findings;
  assert.equal(finding.reason, 'server_rejected');
  assert.equal(finding.serverMessage, STOCK);
});

test('a fila entrega a marcação ao painel e a linha mostra o motivo, sem botão Reenviar', () => {
  assert.ok(sync.includes('permanentServerRejection: permanentServerRejection(item),'));
  const c = {window: {}};
  vm.createContext(c);
  vm.runInContext([line(ui, 'const escape='), line(ui, 'const money='), line(ui, 'const shortTime='), line(ui, 'const balanceText='),
    span(ui, 'const FINDING_ACTION_LABEL=', 'function findingGroupHtml(')].join('\n') + '\nthis.findingRowHtml = findingRowHtml;', c);
  const rules = loadQueueRules(), [finding] = F.build({queue: [row(refused(), rules)]}).findings;
  const html = c.findingRowHtml(finding);
  assert.match(html, /Motivo informado pelo servidor: Estoque insuficiente ou reservado\./);
  assert.match(html, /data-open-blocked>Ver detalhes</);
  assert.doesNotMatch(html, /Reenviar|data-finding-recover/);
  const xss = c.findingRowHtml({...finding, serverMessage: '<img src=x onerror=alert(1)>'});
  assert.doesNotMatch(xss, /<img/);
});
