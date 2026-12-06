'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const domain = require('../src/shared/engagement-domain');
const {readLoyaltyLedger} = require('../src/services/online-loyalty-ledger');

const businessId = 'merchant-fixture', campaignId = 'campaign-fixture', clientId = 'client-fixture';
const at = '2026-12-06T12:00:00.000Z', earnedAt = '2026-12-01T12:00:00.000Z';
const campaign = {id: campaignId, businessId, type: 'points', rule: {pointsExpirationDays: 30}};
const lookup = {campaign, clientId, at, workspaceGeneration: 0};
const scope = {businessId, campaignId, clientId, engineVersion: 2, schemaVersion: 2};
const item = {
  productId: 'product-fixture', variantId: 'variant-fixture', catalogItemId: 'product-fixture::variant-fixture',
  quantity: 2, unitPoints: 3, pointsCost: 6, offerRevision: 'revision-fixture', name: 'Produto fictício',
};
const intent = {
  orderId: 'order-fixture', operationId: 'online-redemption:order-fixture', spaceId: 'space-fixture',
  actorUid: 'actor-fixture', items: [item], totalPoints: 6, stockMovementIds: ['order-fixture:stock:one'],
};

function fixture({earnings = [{points: 10}], priorSpend = 0, adjust} = {}) {
  const data = {campanhas: [campaign], progressosCampanha: [], eventosCampanha: []};
  const engine = domain(data, {businessId, at: earnedAt}).campaigns;
  const stores = {campaignProgress: {}, campaignEvents: {}, campaignRedemptions: {}};
  for (const [index, input] of earnings.entries()) {
    const sourceId = 'sale-fixture-' + index, id = engine.eventId(campaignId, clientId, 'sale', sourceId, 'earned');
    data.eventosCampanha.push({
      ...scope, id, operationId: sourceId, sourceType: 'sale', sourceId, transition: 'earned',
      status: input.status || 'confirmed', delta: {points: input.points, progress: 0, rewards: 0},
      createdAt: input.createdAt || earnedAt, expiresAt: input.expiresAt || null,
    });
  }
  if (priorSpend) {
    const id = 'old-redemption-fixture', operationId = 'old-operation-fixture';
    stores.campaignRedemptions[id] = {...scope, id, operationId, status: 'redeemed', rewardSnapshot: {pointsCost: priorSpend}};
    data.eventosCampanha.push({
      ...scope, id: engine.eventId(campaignId, clientId, 'redemption', id, 'redeemed'), operationId,
      sourceType: 'redemption', sourceId: id, status: 'confirmed', transition: 'redeemed', createdAt: earnedAt,
      delta: {points: -priorSpend, progress: 0, rewards: -1},
    });
  }
  const next = engine.rebuildProgress(data, campaignId, clientId, businessId);
  stores.campaignProgress[next.id] = next;
  for (const event of data.eventosCampanha) stores.campaignEvents[event.id] = event;
  adjust?.(stores, next, data);
  const writes = [];
  const root = {id: businessId, collection: collection => ({
    doc: id => ({collection, id}),
    where: (field, operator, value) => ({limit: max => ({collection, field, operator, value, max})}),
  })};
  const snap = (id, value) => ({id, exists: value !== undefined, data: () => structuredClone(value)});
  const tx = {
    async get(ref) {
      const collection = stores[ref.collection];
      if (ref.id) return snap(ref.id, collection[ref.id]);
      assert.equal(ref.operator, '==');
      const docs = Object.entries(collection).filter(([, data]) => data[ref.field] === ref.value)
        .slice(0, ref.max).map(([id, row]) => snap(id, row));
      return {docs, size: docs.length};
    },
    create(ref, data) {
      assert.equal(stores[ref.collection][ref.id], undefined);
      writes.push({ref, data});
      stores[ref.collection][ref.id] = structuredClone(data);
    },
    set(ref, data) {
      writes.push({ref, data});
      stores[ref.collection][ref.id] = structuredClone(data);
    },
  };
  return {lookup: args => readLoyaltyLedger(tx, root, args || lookup), stores, writes};
}

test('debita pontos confirmados, preserva pendentes e grava formatos lidos pelo motor anterior', async () => {
  const h = fixture({earnings: [{points: 10}, {points: 4, status: 'pending'}]});
  const {wallet, planDebit} = await h.lookup();
  assert.deepEqual(wallet, {availablePoints: 10, pendingPoints: 4, asOf: at});
  const second = {...item, productId: 'product-second', variantId: null, catalogItemId: 'product-second', quantity: 1,
    unitPoints: 2, pointsCost: 2};
  const plan = planDebit({...intent, items: [item, second], totalPoints: 8, stockMovementIds: [...intent.stockMovementIds, 'second-stock-fixture']});
  assert.equal(h.writes.length, 0);
  assert.equal(plan.redemption.rewardSnapshot.pointsCost, 8);
  assert.deepEqual(plan.redemption.items, [item, second]);
  assert.equal(plan.redemption.stockMovementId, null);
  plan.commit();
  assert.deepEqual(h.writes.map(write => write.ref.collection), ['campaignEvents', 'campaignRedemptions', 'campaignProgress']);
  assert.equal(h.writes[0].data.delta.points, -8);
  const reread = await h.lookup();
  assert.deepEqual(reread.wallet, {availablePoints: 2, pendingPoints: 4, asOf: at});
  assert.throws(() => plan.commit(), {code: 'already-exists'});
  assert.equal(h.writes.length, 3);
});

test('simula vencimento sem gravação e efetiva expiração antes do débito', async () => {
  const h = fixture({earnings: [{points: 3, expiresAt: '2026-12-05T12:00:00.000Z'}, {points: 10}]});
  const ledger = await h.lookup();
  assert.equal(ledger.wallet.availablePoints, 10);
  assert.equal(h.writes.length, 0);
  const plan = ledger.planDebit(intent);
  assert.equal(h.writes.length, 0);
  plan.commit();
  assert.deepEqual(h.writes.map(write => write.data.transition).filter(Boolean), ['expired', 'redeemed']);
  assert.equal((await h.lookup()).wallet.availablePoints, 4);
});

test('recusa expiração parcial ambígua e não debita pontos pendentes', async () => {
  const h = fixture({earnings: [{points: 7, expiresAt: '2026-12-05T12:00:00.000Z'}, {points: 7}], priorSpend: 2});
  await assert.rejects(h.lookup(), {code: 'failed-precondition'});
  assert.equal(h.writes.length, 0);
  const pending = fixture({earnings: [{points: 2}, {points: 9, status: 'pending'}]});
  const ledger = await pending.lookup();
  assert.deepEqual(ledger.wallet, {availablePoints: 2, pendingPoints: 9, asOf: at});
  assert.throws(() => ledger.planDebit(intent), {code: 'failed-precondition'});
  assert.equal(pending.writes.length, 0);
});

test('recusa divergência, baseline sem origem, resgate sem evento ou geração incompatível', async () => {
  const scenarios = [
    {adjust: (stores, progress) => { progress.availablePoints += 1; }},
    {adjust: (stores, progress) => { progress.ledgerBaseline = {availablePoints: 4}; }},
    {adjust: stores => { delete stores.campaignRedemptions['old-redemption-fixture']; }, priorSpend: 2},
    {adjust: stores => { delete stores.campaignProgress[Object.keys(stores.campaignProgress)[0]]; }},
    {adjust: stores => { Object.values(stores.campaignEvents)[0].workspaceGeneration = 1; }},
    {adjust: (stores, progress) => { stores.campaignProgress['legacy-id'] = {...progress, id: 'legacy-id'}; }},
  ];
  for (const scenario of scenarios) {
    const h = fixture(scenario);
    await assert.rejects(h.lookup(), {code: 'failed-precondition'});
    assert.equal(h.writes.length, 0);
  }
});

test('preserva o limite de eventos do gravador antigo para o cliente inteiro', async () => {
  const h = fixture({adjust(stores) {
    for (let i = 0; i < 299; i++)
      stores.campaignEvents['other-' + i] = {campaignId: 'other-campaign', clientId};
  }});
  const ledger = await h.lookup();
  assert.equal(ledger.wallet.availablePoints, 10);
  assert.throws(() => ledger.planDebit(intent), {code: 'resource-exhausted'});
  assert.equal(h.writes.length, 0);
});
