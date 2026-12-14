'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const file = 'js/activity-center.js';
const baseRef = process.env.VECONI_HISTORY_BASE || 'e4384c2';
const sources = {
  base: execFileSync('git', ['show', baseRef + ':' + file], { encoding: 'utf8' }),
  candidate: readFileSync(file, 'utf8'),
};
const receipts = readFileSync('js/receipt-messages.js', 'utf8');
const date = '2026-10-24T14:00:00.000Z';
const later = '2026-10-24T15:00:00.000Z';

function event(id, type = 'payment', details = {}) {
  return {
    eventId: id,
    entityId: id,
    operationId: 'op-' + id,
    type,
    businessId: 'qa-empresa',
    spaceId: 'qa-a',
    actorUid: 'qa-user',
    status: 'confirmed',
    createdAt: date,
    summary: { customerId: 'qa-cliente', customerName: 'Cliente QA', amount: 20, paymentMethod: 'pix' },
    ...details,
  };
}

function fixture(source, data, events, pending = []) {
  const state = {
    context: {
      businessId: 'qa-empresa',
      role: 'seller',
      spaceAccess: 'selected',
      allowedSpaceIds: ['qa-a', 'qa-b'],
      access: { features: { basicSales: true } },
    },
    spaceId: 'all_spaces',
    allActors: false,
  };
  let contextReads = 0;
  const sandbox = {
    addEventListener() {},
    DB: { readForView: () => data, getWorkspaceGeneration: () => 0 },
    BusinessContext: {
      get() {
        contextReads++;
        return {
          ...state.context,
          allowedSpaceIds: [...state.context.allowedSpaceIds],
        };
      },
    },
    SpaceContext: {
      homeId: () => state.spaceId,
      salesSpaces: () => state.context.allowedSpaceIds.map(id => ({ id })),
    },
    TeamAccess: {
      has: permission => permission === 'sales.viewAll' && state.allActors,
      canReadOperationalSales: () => true,
      operationalReadScopeKey: () => JSON.stringify([state.context, state.spaceId]),
    },
    PerformanceAccess: { recordAllowed: row => row.available !== false },
    FirebaseSession: { user: { uid: 'qa-user' } },
    SyncFirebase: { pendingActivityEvents: () => pending.map(row => ({ ...row })) },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(receipts, sandbox, { filename: 'js/receipt-messages.js' });
  vm.runInContext(source, sandbox, { filename: file });
  return {
    run: () => sandbox.ActivityCenter.events(events),
    reads: () => contextReads,
    state,
  };
}

function verify() {
  const paid = { id: 'paid', status: 'applied', financialAppliedAt: date, data: date };
  const data = {
    vendas: [],
    pagamentos: [
      paid,
      { id: 'paid', status: 'pending', data: later },
      { id: 'pending', status: 'pending', data: date },
      { id: 'review', status: 'conflict', data: date },
      { id: 'local', status: 'pending', data: later, actorUid: 'qa-user', businessId: 'qa-empresa', spaceId: 'qa-a' },
      { id: 7, status: 'applied', financialAppliedAt: date, data: date },
    ],
  };
  const events = [
    event('filtered-before-dedup', 'payment', { businessId: 'qa-separada' }),
    event('ok', 'payment', { entityId: '', sourceDocumentId: 'paid', operationId: 'op-comum', createdAt: later }),
    event('duplicate-operation', 'payment', { operationId: 'op-comum' }),
    event('ok', 'payment', { operationId: 'different-id-collision' }),
    event('pending', 'payment', { spaceId: 'qa-b' }),
    event('review'),
    event('filtered-before-dedup'),
    event('unknown', 'payment', { entityId: '7' }),
    event('hidden-space', 'payment', { spaceId: 'qa-c' }),
    event('hidden-actor', 'payment', { actorUid: 'colaborador-qa' }),
    event('sale', 'sale', { actorUid: 'colaborador-qa', operationId: 'op-comum' }),
    event('hidden-sale', 'sale', { available: false }),
  ];
  const pending = [{ eventId: 'payment:local', operationId: 'op-local', status: 'pending' }];
  const inputs = JSON.stringify({ data, events, pending });
  const labs = Object.values(sources).map(source => fixture(source, data, events, pending));
  const summarize = run => JSON.parse(JSON.stringify(run()));
  const pair = () => {
    const [base, candidate] = labs.map(lab => summarize(lab.run));
    assert.deepEqual(candidate, base);
    return candidate;
  };
  const ids = rows => rows.map(row => row.id);

  const rows = pair();
  assert.deepEqual(ids(rows), ['ok', 'payment:local', 'pending', 'review', 'filtered-before-dedup', 'unknown', 'sale']);
  assert.equal(rows[0].paymentId, 'paid');
  assert.equal(rows[0].status, 'Concluído');
  assert.equal(rows[1].status, 'Aguardando sincronização');
  assert.equal(rows[2].status, 'Aguardando confirmação');
  assert.equal(rows[3].status, 'Requer revisão');
  assert.equal(rows[5].status, 'Registrado — confirmação não verificada');

  for (const lab of labs) lab.state.spaceId = 'qa-b';
  assert.deepEqual(ids(pair()), ['pending']);
  for (const lab of labs) lab.state.context.allowedSpaceIds = ['qa-a'];
  assert.deepEqual(ids(pair()), []);
  for (const lab of labs) lab.state.context.businessId = 'qa-separada';
  for (const lab of labs) lab.state.spaceId = 'qa-a';
  assert.deepEqual(ids(pair()), ['filtered-before-dedup']);

  for (const lab of labs) {
    lab.state.context.businessId = 'qa-empresa';
    lab.state.context.role = 'owner';
    lab.state.allActors = true;
  }
  assert.ok(ids(pair()).includes('hidden-actor'));

  paid.applicationStatus = 'reversed';
  assert.equal(pair()[0].status, 'Requer revisão', 'index must use the current snapshot');
  delete paid.applicationStatus;
  assert.equal(JSON.stringify({ data, events, pending }), inputs);
}

function workload(paymentCount, cloudPaymentCount, saleCount) {
  const data = {
    vendas: [],
    pagamentos: Array.from({ length: paymentCount }, (_, i) => ({
      id: 'payment-' + i,
      data: new Date(Date.UTC(2026, 9, 24, 0, i)).toISOString(),
      status: i % 3 === 0 ? 'applied' : 'pending',
      financialAppliedAt: i % 3 === 0 ? date : undefined,
    })),
  };
  const events = [
    ...Array.from({ length: cloudPaymentCount }, (_, i) => event('cloud-payment-' + i, 'payment', {
      entityId: 'payment-' + (paymentCount - 1 - i),
      spaceId: i % 2 ? 'qa-a' : 'qa-b',
    })),
    ...Array.from({ length: saleCount }, (_, i) => event('cloud-sale-' + i, 'sale')),
  ];
  return { data, events };
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const rounded = value => Number(value.toFixed(3));
  return {
    median: rounded(sorted[SAMPLES >> 1]),
    min: rounded(sorted[0]),
    max: rounded(sorted.at(-1)),
  };
}

const SAMPLES = 9;
const ROLES = ['base', 'candidate'];
for (const [payments, cloudPayments, cloudSales, iterations] of [
  [100, 20, 20, 35],
  [5000, 120, 120, 12],
  [5000, 1, 30, 12],
]) {
  const { data, events } = workload(payments, cloudPayments, cloudSales);
  const labs = Object.fromEntries(ROLES.map(side => [side, fixture(sources[side], data, events)]));
  assert.equal(JSON.stringify(labs.base.run()), JSON.stringify(labs.candidate.run()));
  const contextReads = {};
  const timings = Object.fromEntries(ROLES.map(side => [side, []]));
  for (const side of ROLES) {
    const start = labs[side].reads();
    labs[side].run();
    contextReads[side] = labs[side].reads() - start;
    for (let i = 0; i < 6; i++) labs[side].run();
  }
  assert.equal(contextReads.candidate, 1);
  for (let run = 0; run < SAMPLES; run++) {
    for (const side of run % 2 ? [...ROLES].reverse() : ROLES) {
      const start = performance.now();
      for (let i = 0; i < iterations; i++) labs[side].run();
      timings[side].push((performance.now() - start) / iterations);
    }
  }
  const base = stats(timings.base), candidate = stats(timings.candidate);
  const medianVariation = Number(((candidate.median / base.median - 1) * 100).toFixed(1));
  console.log(JSON.stringify({ payments, cloudPayments, cloudSales, samples: SAMPLES, iterations, contextReads, base, candidate, medianVariation }));
}

verify();
console.log('Histórico validado nas duas versões com dados fictícios.');

