'use strict';
// V242.40: auditoria de integridade e sincronização. Dados fictícios com a mesma
// forma do relatório auditado: custos de vendas órfãos, resumo de estoque antigo
// na nuvem, campos derivados preenchidos só no aparelho, operações já resolvidas
// e vendas confirmadas na nuvem sem marcador local. Nenhum dado real.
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
function runtime(extra = {}) {
  const c = {window: {IntegrityAudit: audit}, Date, Map, Set, WeakSet, JSON, Number, String, Boolean, Object, Math, Array,
    sanitizeForFirestore: x => x, activeBusinessId: () => 'f-business', FINANCIAL_AUDIT_NAMES: new Set(['sales', 'payments', 'balanceAdjustments']),
    newestTimestamp: () => '', ...extra};
  vm.createContext(c);
  vm.runInContext(section('const stableComparable =', 'async function indexedDbInventory()'), c);
  return c;
}
const settled = ids => item => ({category: ids.includes(item.operationId) ? 'resolved' : 'pending'});

test('comparador: campos derivados que só o aparelho preenche não viram divergência; valores reais continuam', () => {
  // Venda antiga cancelada: a nuvem não tem os quatro campos que o aparelho deriva.
  const remote = {id: 'f-sale-old', operationId: 'f-op-old', status: 'cancelado', formaPagamento: 'dinheiro', valorTotal: 30, valorFinal: 30, itens: []};
  const local = {...remote, subtotalOriginal: 30, descontoTotal: 0, saldoAnterior: 0, saldoAtual: 0};
  assert.equal(audit.compare('sales', local, remote).equal, true);
  assert.deepEqual(audit.compare('sales', {...local, descontoTotal: 5}, remote).fields, ['descontoTotal']);
  assert.deepEqual(audit.compare('sales', {...local, saldoAtual: -30}, remote).fields, ['saldoAtual']);
  assert.deepEqual(audit.compare('sales', local, {...remote, subtotalOriginal: 31}).fields, ['subtotalOriginal']);
  // Fiado: o aparelho deriva o saldo atual negativo pelo valor final.
  const fiado = {id: 'f-sale-fiado', status: 'fiado', formaPagamento: 'fiado', valorTotal: 12, valorFinal: 12, itens: []};
  assert.equal(audit.compare('sales', {...fiado, subtotalOriginal: 12, descontoTotal: 0, saldoAnterior: 0, saldoAtual: -12}, fiado).equal, true);
  assert.deepEqual(audit.compare('sales', {...fiado, subtotalOriginal: 12, descontoTotal: 0, saldoAnterior: 0, saldoAtual: -10}, fiado).fields, ['saldoAtual']);
});

test('comparador: nome do cliente na venda só é derivado com a lista de clientes do aparelho', () => {
  const remote = {id: 'f-sale-name', status: 'pago', valorTotal: 9, valorFinal: 9, itens: [], subtotalOriginal: 9, descontoTotal: 0, saldoAnterior: 0, saldoAtual: 0};
  const names = id => ({'f-client-1': 'Cliente Fictício'})[id] || '';
  assert.equal(audit.compare('sales', {...remote, clienteNome: 'Venda avulsa'}, remote, {clientName: names}).equal, true);
  assert.equal(audit.compare('sales', {...remote, clienteId: 'f-client-1', clienteNome: 'Cliente Fictício'}, {...remote, clienteId: 'f-client-1'}, {clientName: names}).equal, true);
  assert.deepEqual(audit.compare('sales', {...remote, clienteId: 'f-client-1', clienteNome: 'Outro nome'}, {...remote, clienteId: 'f-client-1'}, {clientName: names}).fields, ['clienteNome']);
  assert.deepEqual(audit.compare('sales', {...remote, clienteNome: 'Venda avulsa'}, remote).fields, ['clienteNome'], 'sem a lista, nada é presumido');
});

test('comparador: telefone vazio e ativo padrão do cliente; valores preenchidos continuam comparados', () => {
  const remote = {id: 'f-client-2', saldo: 0, active: true};
  assert.equal(audit.compare('clients', {...remote, telefone: '', ativo: true}, remote).equal, true);
  assert.deepEqual(audit.compare('clients', {...remote, telefone: '11 90000-0000', ativo: true}, remote).fields, ['telefone']);
  assert.deepEqual(audit.compare('clients', {...remote, telefone: '', ativo: false}, remote).fields, ['ativo']);
});

test('comparador: duração nula da variação equivale à ausência; duração real não', () => {
  const remote = {id: 'f-variant-1', productId: 'f-product-var', stock: 3, price: 10};
  assert.equal(audit.compare('productVariants', {...remote, durationValue: null, durationUnit: null}, remote).equal, true);
  assert.deepEqual(audit.compare('productVariants', {...remote, durationValue: 30, durationUnit: 'days'}, remote).fields, ['durationUnit', 'durationValue']);
});

test('comparador: resumo de estoque antigo na nuvem continua sendo diferença real', () => {
  const remote = {id: 'f-product-simple', productType: 'simple', estoque: 9, estoqueAtual: 9, totalStock: 0, preco: 5};
  assert.deepEqual(audit.compare('products', {...remote, totalStock: 9}, remote).fields, ['totalStock']);
});

test('motor: operação já resolvida não conta como alteração aguardando envio', () => {
  const c = runtime({classifyQueueOperation: settled(['f-op-resolved'])});
  const queue = [{operationId: 'f-op-resolved', status: 'error', payload: {writes: [{entityType: 'clients', entityId: 'f-client-3'}]}}];
  const local = [{id: 'f-client-3', saldo: 0, legacyBalance: 81, legacyBalanceRemaining: 0}], remote = [{id: 'f-client-3', saldo: 0}];
  const row = c.classifyCollectionAudit('clients', local, remote, queue).divergent[0];
  assert.equal(row.hasPendingLocal, false);
  assert.equal(row.resolvedOperationId, 'f-op-resolved');
  const pending = c.classifyCollectionAudit('clients', local, remote, [...queue, {operationId: 'f-op-active', status: 'pending', payload: {writes: [{entityType: 'clients', entityId: 'f-client-3'}]}}]).divergent[0];
  assert.equal(pending.hasPendingLocal, true, 'um envio ativo continua explicando a diferença');
  assert.equal(pending.resolvedOperationId, '');
});

test('motor: custo de venda só no aparelho leva o registro principal e é marcado órfão só sem ele dos dois lados', () => {
  const c = runtime();
  const localFin = [{id: 'f-fin-orphan', saleId: 'f-sale-gone'}, {id: 'f-fin-cloud', saleId: 'f-sale-cloud'}, {id: 'f-fin-local', saleId: 'f-sale-local'}];
  const col = c.classifyCollectionAudit('saleFinancials', localFin, [], []);
  assert.deepEqual([...col.onlyLocal.map(r => r.parentId)], ['f-sale-gone', 'f-sale-cloud', 'f-sale-local']);
  const collections = {saleFinancials: col}, raw = {sales: {localItems: [{id: 'f-sale-local'}], remoteItems: [{id: 'f-sale-cloud'}]}};
  c.markOrphanProjections(collections, raw);
  assert.deepEqual([...col.onlyLocal.map(r => Boolean(r.orphanProjection))], [true, false, false]);
  // Sem a coleção principal comparada, nada é presumido órfão.
  const col2 = c.classifyCollectionAudit('saleFinancials', localFin, [], []);
  c.markOrphanProjections({saleFinancials: col2}, {});
  assert.equal(col2.onlyLocal.some(r => r.orphanProjection), false);
  const levels = audit.severity(collections, null).issues.filter(i => i.entityType === 'saleFinancials').map(i => i.level + ':' + i.category);
  assert.deepEqual(levels, ['INFORMATIVO:orphan_projection', 'CRITICO:local_only', 'CRITICO:local_only']);
});

function findings(extra = {}) {
  const rec = (id, more = {}) => ({documentId: id, operationId: '', ...more});
  const remoteDocs = {
    sales: {'f-sale-cloud': {id: 'f-sale-cloud'}},
    products: {'f-product-simple': {id: 'f-product-simple', productType: 'simple', estoque: 9, estoqueAtual: 9, totalStock: 0},
      'f-product-moved': {id: 'f-product-moved', productType: 'simple', estoqueAtual: 4, totalStock: 0},
      'f-product-var': {id: 'f-product-var', productType: 'variable', hasVariations: true, totalStock: 2}},
  };
  const localDocs = {
    sales: {'f-sale-local': {id: 'f-sale-local'}},
    products: {'f-product-simple': {id: 'f-product-simple', productType: 'simple', estoque: 9, estoqueAtual: 9, totalStock: 9},
      'f-product-moved': {id: 'f-product-moved', productType: 'simple', estoqueAtual: 3, totalStock: 3},
      'f-product-var': {id: 'f-product-var', productType: 'variable', hasVariations: true, totalStock: 3}},
  };
  const collections = {
    saleFinancials: {onlyLocal: [
      rec('f-fin-orphan', {classification: 'B', category: 'local_only', parentId: 'f-sale-gone', orphanProjection: true}),
      rec('f-fin-cloud', {classification: 'B', category: 'local_only', parentId: 'f-sale-cloud'}),
      rec('f-fin-local', {classification: 'B', category: 'local_only', parentId: 'f-sale-local'}),
    ], onlyRemote: [], divergent: [], equal: []},
    products: {onlyLocal: [rec('f-product-new', {classification: 'B', category: 'local_only'})], onlyRemote: [], equal: [], divergent: [
      {documentId: 'f-product-simple', hasPendingLocal: false, resolvedOperationId: '', fields: ['totalStock']},
      {documentId: 'f-product-moved', hasPendingLocal: false, resolvedOperationId: '', fields: ['estoqueAtual', 'totalStock']},
      {documentId: 'f-product-var', hasPendingLocal: false, resolvedOperationId: '', fields: ['totalStock']},
      {documentId: 'f-product-edit', hasPendingLocal: false, resolvedOperationId: 'f-op-closed', fields: ['allowedSpaceIds.0', 'defaultSpaceId', 'spaceAccessMode']},
    ]},
    clients: {onlyLocal: [], onlyRemote: [], equal: [], divergent: [
      {documentId: 'f-client-residue', hasPendingLocal: false, resolvedOperationId: 'f-op-reconciled', fields: ['legacyBalance', 'legacyBalanceRemaining']},
      {documentId: 'f-client-waiting', hasPendingLocal: true, resolvedOperationId: '', fields: ['telefone']},
    ]},
    stockMovements: {onlyLocal: [rec('f-move-1', {classification: 'B', category: 'local_only'})], onlyRemote: [], divergent: [], equal: []},
  };
  return F.build({audit: {generatedAt: '2027-03-01T10:00:00.000Z', collections}, queue: [], retained: [], saleReport: [],
    remoteById: (name, id) => remoteDocs[name]?.[id] || null, localById: (name, id) => localDocs[name]?.[id] || null, ...extra});
}
const byDoc = (result, id) => result.findings.find(f => f.documentId === id);

test('apresentação: custo de venda nunca é "recuperável" e segue o registro principal', () => {
  const r = findings();
  assert.equal(byDoc(r, 'f-fin-orphan').reason, 'orphan_projection');
  assert.equal(byDoc(r, 'f-fin-orphan').kind, 'explained');
  assert.equal(byDoc(r, 'f-fin-orphan').action, null);
  assert.equal(byDoc(r, 'f-fin-cloud').reason, 'projection_missing_remote');
  assert.equal(byDoc(r, 'f-fin-cloud').kind, 'attention');
  assert.equal(byDoc(r, 'f-fin-local').reason, 'projection_of_local_record');
  assert.equal(r.findings.some(f => f.entity === 'saleFinancials' && f.action === 'recover_local'), false);
  // Só produtos, variações e clientes são publicáveis pela recuperação local.
  assert.equal(byDoc(r, 'f-product-new').reason, 'recover_local');
  assert.equal(byDoc(r, 'f-move-1').reason, 'local_only_unqueued');
});

test('apresentação: sobra de operação resolvida não aparece como "aguardando envio"', () => {
  const r = findings();
  assert.equal(byDoc(r, 'f-client-residue').reason, 'resolved_operation_residue');
  assert.equal(byDoc(r, 'f-client-residue').kind, 'attention');
  assert.equal(byDoc(r, 'f-client-residue').resolvedOperationId, 'f-op-reconciled');
  assert.equal(byDoc(r, 'f-product-edit').reason, 'resolved_operation_residue');
  assert.equal(byDoc(r, 'f-client-waiting').reason, 'local_change_waiting');
});

test('apresentação: resumo de estoque antigo é nomeado só quando a quantidade confere', () => {
  const r = findings();
  const stale = byDoc(r, 'f-product-simple');
  assert.equal(stale.reason, 'stock_summary_stale');
  assert.equal(stale.kind, 'attention');
  assert.equal(stale.stock, 9);
  assert.equal(stale.cloudSummary, 0);
  assert.equal(byDoc(r, 'f-product-moved').reason, 'divergent', 'quantidade diferente continua divergência');
  assert.equal(byDoc(r, 'f-product-var').reason, 'divergent', 'produto com variações não usa esta regra');
});

test('apresentação: relatório de divergências traz nomes de campos e o registro ligado, nunca valores', () => {
  const r = findings(), report = F.divergenceReport(r, {businessId: 'f-business', generatedAt: '2027-03-01T10:00:00.000Z'});
  const residue = report.findings.find(f => f.documentId === 'f-client-residue');
  assert.deepEqual(residue.fields, ['legacyBalance', 'legacyBalanceRemaining']);
  assert.equal(residue.resolvedOperationId, 'f-op-reconciled');
  assert.equal(report.findings.find(f => f.documentId === 'f-fin-orphan').parentId, 'f-sale-gone');
  assert.equal(report.findings.find(f => f.documentId === 'f-product-simple').cloudSummary, 0);
  assert.equal(JSON.stringify(report).includes('Cliente Fictício'), false);
});

test('motor: a recuperação em lote não diz que publicou o que não publica', () => {
  const batch = section('async function runSafeRecoveryBatch(', 'async function exportLocalDiagnostic(');
  assert.match(batch, /publishable = new Set\(\["products", "productVariants", "clients"\]\)/);
  assert.match(batch, /"not_publishable"/);
  assert.match(fs.readFileSync('js/firebase/firebase-ui.js', 'utf8'), /not_publishable:'Não enviada: este tipo não é publicado aqui'/);
});

test('motor: prova da comparação vira marcador local só para venda idêntica na nuvem', () => {
  const c = runtime();
  vm.runInContext(section('function diagnosticOperationEvidence(', 'function saleIntegrityDiagnostics()'), c);
  const sale = (id, more = {}) => ({id, operationId: 'op-' + id, businessId: 'f-business', syncPipelineVersion: 2, status: 'pago', formaPagamento: 'pix', valorFinal: 10, itens: [], ...more});
  const local = [sale('f-same'), sale('f-diff'), sale('f-fiado', {status: 'fiado', formaPagamento: 'fiado'}), sale('f-queued'), sale('f-receipt', {syncConfirmedAt: '2027-02-01T00:00:00.000Z'})];
  const remote = [sale('f-same'), sale('f-diff', {valorFinal: 11}), sale('f-fiado', {status: 'fiado', formaPagamento: 'fiado'}), sale('f-queued'), sale('f-receipt')];
  const data = {vendas: structuredClone(local)}, alters = [];
  Object.assign(c, {currentUser: {uid: 'f-owner'}, applyingCloud: false,
    state: {dataAudit: {businessId: 'f-business', generatedAt: '2027-03-01T10:00:00.000Z', collections: {sales: c.classifyCollectionAudit('sales', local, remote, [])}}},
    readQueue: () => [{operationId: 'op-f-queued', payload: {writes: [{entityType: 'sales', entityId: 'f-queued'}]}}],
    DB: {carregar: () => data}, now: () => '2027-03-01T11:00:00.000Z',
    originalAlter: fn => { alters.push(c.applyingCloud); fn(data); }});
  assert.equal(c.persistRemoteSaleConfirmations(), 1);
  assert.deepEqual(alters, [true], 'grava como dado vindo da nuvem: nada entra na fila');
  const marked = Object.fromEntries(data.vendas.map(s => [s.id, s.syncConfirmedAt || null]));
  assert.deepEqual(marked, {'f-same': '2027-03-01T10:00:00.000Z', 'f-diff': null, 'f-fiado': null, 'f-queued': null, 'f-receipt': '2027-02-01T00:00:00.000Z'});
  assert.equal(c.persistRemoteSaleConfirmations(), 0, 'segunda execução não altera nada');
  c.state.dataAudit.businessId = 'outra-empresa';
  data.vendas.find(s => s.id === 'f-diff').valorFinal = 11;
  assert.equal(c.persistRemoteSaleConfirmations(), 0, 'comparação de outra empresa nunca prova nada');
});

test('apresentação: arquivos de suporte levam a versão do app', () => {
  const exportFn = section('async function supportExport(', 'if (kind === "summary")');
  assert.match(exportFn, /globalThis\.AdiFestaBuild\?\.appVersion/);
  assert.match(fs.readFileSync('js/build-info.js', 'utf8'), /window\.AdiFestaBuild = Object\.freeze/);
});
