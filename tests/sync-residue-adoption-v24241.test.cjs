'use strict';
// V242.41: sobra de operação já resolvida. Campos que só o aparelho guarda, de uma
// operação que o servidor já decidiu, são trocados pela versão da nuvem na
// comparação, com cópia local antes. Dados fictícios; nenhum dado real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const audit = require('../js/integrity.js');
const F = require('../js/sync-findings.js');

const source = fs.readFileSync('js/firebase/sync.js', 'utf8');
const section = (start, end) => {
  const a = source.indexOf(start); if (a < 0) throw Error('missing ' + start);
  const b = source.indexOf(end, a); if (b < 0) throw Error('missing ' + end);
  return source.slice(a, b);
};
const plain = x => JSON.parse(JSON.stringify(x));
const product = (more = {}) => ({id: 'f-product', businessId: 'f-business', nome: 'Produto fictício', preco: 10, estoqueAtual: 3, controlaEstoque: true, ...more});
const client = (more = {}) => ({id: 'f-client', businessId: 'f-business', nome: 'Cliente fictício', saldo: 0, financialVersion: 4, ...more});
const residueProduct = {spaceAccessMode: 'single_space', allowedSpaceIds: ['f-space'], defaultSpaceId: 'f-space'};
const residueClient = {legacyBalance: 15, legacyBalanceRemaining: 0, campaignFinanceVersion: 2};
const settledOp = (entityType, entityId, operationId) => ({operationId, status: 'resolved', payload: {writes: [{entityType, entityId}]}});

function runtime(queue, data) {
  const store = new Map(), alters = [];
  const c = {window: {IntegrityAudit: audit}, Date, Map, Set, WeakSet, JSON, Number, String, Boolean, Object, Math, Array,
    sanitizeForFirestore: x => x, activeBusinessId: () => 'f-business', FINANCIAL_AUDIT_NAMES: new Set(['sales', 'payments', 'balanceAdjustments']),
    newestTimestamp: () => '', SOURCES: {clients: {key: 'clientes'}, products: {key: 'produtos'}},
    namespace: () => 'f-owner:f-business', now: () => '2027-03-01T10:00:00.000Z', applyingCloud: false,
    readQueue: () => queue,
    classifyQueueOperation: item => ({category: item.status === 'resolved' ? 'resolved' : 'pending'}),
    localStorage: {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { alters.push('log'); store.set(k, String(v)); }},
    DB: {carregar: () => data}, originalAlter: fn => { alters.push(c.applyingCloud ? 'alter-cloud' : 'alter-local'); fn(data); }};
  vm.createContext(c);
  vm.runInContext(section('const stableComparable =', 'async function indexedDbInventory()'), c);
  return {c, store, alters};
}
function compare(c, queue, local, remote) {
  const collections = {
    products: c.classifyCollectionAudit('products', local.produtos, remote.products, queue),
    clients: c.classifyCollectionAudit('clients', local.clientes, remote.clients, queue),
  };
  return {collections, raw: {products: {localItems: local.produtos, remoteItems: remote.products}, clients: {localItems: local.clientes, remoteItems: remote.clients}}};
}

test('motor: sobra de operação resolvida é trocada pela nuvem, com cópia local gravada antes', () => {
  const queue = [settledOp('products', 'f-product', 'f-op-stock'), settledOp('clients', 'f-client', 'f-op-payment')];
  const data = {produtos: [product(residueProduct)], clientes: [client(residueClient)]};
  const remote = {products: [product()], clients: [client()]};
  const {c, store, alters} = runtime(queue, data);
  const {collections, raw} = compare(c, queue, structuredClone(data), remote);
  assert.equal(collections.products.divergent[0].resolvedOperationId, 'f-op-stock');
  const adopted = c.adoptResolvedResidue(collections, raw);
  assert.deepEqual(plain(adopted.map(a => [a.collection, a.documentId, [...a.fields].sort()])),
    [['products', 'f-product', ['allowedSpaceIds', 'defaultSpaceId', 'spaceAccessMode']], ['clients', 'f-client', ['campaignFinanceVersion', 'legacyBalance', 'legacyBalanceRemaining']]]);
  assert.deepEqual(alters, ['log', 'alter-cloud'], 'cópia antes; gravado como dado da nuvem, nada entra na fila');
  const log = JSON.parse(store.get('veconi:residue-adoptions:f-owner:f-business'));
  assert.deepEqual({...log[1].removed}, residueClient, 'valores antigos guardados');
  assert.equal(log[0].operationId, 'f-op-stock');
  for (const k of Object.keys(residueProduct)) assert.equal(k in data.produtos[0], false);
  for (const k of Object.keys(residueClient)) assert.equal(k in data.clientes[0], false);
  assert.deepEqual({...data.produtos[0]}, product(), 'resto do produto intacto');
  assert.deepEqual({...data.clientes[0]}, client(), 'saldo e versão financeira intactos');
  // Depois da troca, a próxima comparação fica igual.
  const after = compare(c, queue, structuredClone(data), remote);
  assert.equal(after.collections.products.divergent.length + after.collections.clients.divergent.length, 0);
  assert.equal(c.adoptResolvedResidue(after.collections, after.raw).length, 0, 'segunda execução não muda nada');
});

test('motor: nada é trocado com operação aberta, campo fora da lista, campo presente na nuvem ou sem operação resolvida', () => {
  const cases = [
    ['operação aberta', [settledOp('products', 'f-product', 'f-op-a'), {operationId: 'f-op-b', status: 'pending', payload: {writes: [{entityType: 'products', entityId: 'f-product'}]}}], {}, {}],
    ['campo fora da lista', [settledOp('products', 'f-product', 'f-op-a')], {preco: 12}, {}],
    ['nuvem tem o campo', [settledOp('products', 'f-product', 'f-op-a')], {}, {spaceAccessMode: 'all_spaces'}],
    ['sem operação resolvida', [], {}, {}],
  ];
  for (const [label, queue, extraLocal, extraRemote] of cases) {
    const data = {produtos: [product({...residueProduct, ...extraLocal})], clientes: []};
    const {c, store, alters} = runtime(queue, data);
    const {collections, raw} = compare(c, queue, structuredClone(data), {products: [product(extraRemote)], clients: []});
    assert.equal(collections.products.divergent.length, 1, label + ': diferença existe');
    assert.deepEqual(plain(c.adoptResolvedResidue(collections, raw)), [], label);
    assert.deepEqual(alters, [], label + ': nada gravado');
    assert.equal(store.size, 0, label);
    assert.equal(data.produtos[0].spaceAccessMode, 'single_space', label + ': registro intacto');
    assert.notEqual(collections.products.divergent[0].adoptedFromCloud, true, label);
  }
});

test('motor: valor mudado entre a leitura e a gravação não é removido', () => {
  const queue = [settledOp('clients', 'f-client', 'f-op-payment')];
  const data = {produtos: [], clientes: [client(residueClient)]};
  const {c} = runtime(queue, data);
  const {collections, raw} = compare(c, queue, structuredClone(data), {products: [], clients: [client()]});
  c.originalAlter = fn => { data.clientes[0].legacyBalanceRemaining = 7; fn(data); };
  assert.deepEqual(plain(c.adoptResolvedResidue(collections, raw)), []);
  assert.equal(data.clientes[0].legacyBalanceRemaining, 7);
  assert.equal(data.clientes[0].legacyBalance, 15);
});

test('comparador e tela: sobra trocada é informativa e explicada, nunca escondida', () => {
  const collections = {clients: {onlyLocal: [], onlyRemote: [], equal: [], divergent: [{documentId: 'f-client', fields: ['legacyBalance'], adoptedFromCloud: true, adoptedFields: ['legacyBalance'], resolvedOperationId: 'f-op'}]},
    products: {onlyLocal: [], onlyRemote: [], equal: [], divergent: [{documentId: 'f-product', fields: ['preco'], resolvedOperationId: 'f-op2'}]}};
  const issues = audit.severity(collections, null).issues || audit.severity(collections, null);
  const list = Array.isArray(issues) ? issues : issues.issues;
  assert.equal(list.find(i => i.documentId === 'f-client').level, 'INFORMATIVO');
  assert.equal(list.find(i => i.documentId === 'f-client').category, 'residue_adopted');
  assert.equal(list.find(i => i.documentId === 'f-product').level, 'ATENCAO', 'sobra não elegível continua exigindo atenção');
  const result = F.build({audit: {generatedAt: '2027-03-01T10:00:00.000Z', collections}, queue: [], retained: [], saleReport: [], remoteById: () => null, localById: () => null});
  const reasons = Object.fromEntries(result.findings.map(f => [f.documentId, [f.kind, f.reason]]));
  assert.deepEqual(reasons['f-client'], ['explained', 'residue_adopted']);
  assert.deepEqual(reasons['f-product'], ['attention', 'resolved_operation_residue']);
});

test('comparação: troca roda depois das projeções e entra no relatório', () => {
  const body = section('async function performDeviceComparison', 'function queueOperationDiagnostic(');
  assert.ok(body.indexOf('markOrphanProjections(collections, raw)') < body.indexOf('adoptResolvedResidue(collections, raw)'));
  assert.ok(body.indexOf('adoptResolvedResidue(collections, raw)') < body.indexOf('integrity: window.IntegrityAudit.severity'));
  assert.match(body, /residueAdopted,\r?\n/);
});
