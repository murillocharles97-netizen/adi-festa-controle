'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const vm = require('node:vm');

const file = 'js/desktop-dashboard.js';
const base = process.env.PERF_DASHBOARD_REF || 'e4384c2';
const sources = [
  execFileSync('git', ['show', base + ':' + file], { encoding: 'utf8' }),
  readFileSync(file, 'utf8'),
];
const now = new Date().toISOString();
const makeRows = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const data = {
  clientes: makeRows(2000, i => ({ id: 'c' + i, nome: 'Cliente ' + i, saldo: -10 })),
  produtos: makeRows(2000, i => ({ id: 'p' + i, nome: 'Produto ' + i, estoqueAtual: 20 })),
  vendas: makeRows(5000, i => ({ id: 's' + i, data: now, status: 'pago', valorFinal: 25,
    valorPago: 25, clienteNome: 'Cliente ' + i % 2000, itens: [] })),
  pagamentos: makeRows(1600, i => ({ id: 'p' + i, data: now, valor: 20 })),
  config: { nome: 'Empresa QA' },
};
function fixture(source) {
  let projections = 0, reads = 0;
  const reviewed = [];
  const root = { querySelector: () => ({}), querySelectorAll: () => [] };
  const sandbox = {
    DB: { carregar: () => { reads++; return data; } },
    SpaceContext: { homeId: () => 'qa-space', contextualData: db => {
      projections++;
      return { ...db, spaceSelectionId: 'qa-space' };
    } },
    Clientes: { spaceReceivable: id => {
      assert.equal(id, 'qa-space');
      return { dueCents: 8000, futureCents: 1000, unknown: 1, unknownIds: ['qa-client'] };
    } },
    InstallmentCredit: { async refresh(id) { reviewed.push(id); } },
    Utils: { hoje: () => true, dinheiro: String, escapar: String },
    OperationMode: { enabled: () => true },
    document: { querySelector: selector => selector === '[data-desktop-dashboard]' ? root : null },
    navigator: { onLine: true },
    getProductStockStatus: () => 'disponivel',
    performance,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  const started = performance.now();
  const html = sandbox.DesktopDashboard.render();
  sandbox.DesktopDashboard.bind();
  return { html, reviewed, reads, projections, ms: performance.now() - started };
}
const runs = [[], []];
for (let round = 0; round <= 11; round++) {
  const order = round % 2 ? [1, 0] : [0, 1];
  const results = order.map(index => fixture(sources[index]));
  assert.equal(results[0].html, results[1].html);
  assert.deepEqual(results[0].reviewed, ['qa-client']);
  assert.deepEqual(results[0].reviewed, results[1].reviewed);
  if (round > 0) results.forEach(({ ms, reads, projections }, i) => runs[order[i]].push({ ms, reads, projections }));
}
const summarize = values => {
  const sorted = values.map(row => row.ms).sort((a, b) => a - b);
  const at = p => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2);
  return { p50: at(0.5), p95: at(0.95), reads: values[0].reads, projections: values[0].projections };
};
console.log(JSON.stringify({ base, rounds: runs[0].length, before: summarize(runs[0]), after: summarize(runs[1]) }));
