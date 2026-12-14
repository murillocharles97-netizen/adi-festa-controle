'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { harness } = require('./helpers/cache-lifecycle-harness.cjs');

test('staging shares only detached equal values and preserves queue, order and duplicate IDs', async () => {
  const lab = harness(), tab = lab.runtime();
  await tab.open('owner');
  const initial = {
    config: { dashboard: { period: 'today' } },
    clientes: [{ id: 'client', preferences: { tags: ['initial'] } }],
    produtos: [{ id: 'dup', stock: 5 }, { id: 'dup', stock: 7 }, { stock: 2 }],
    vendas: [{ id: 'sale', items: [{ quantity: 2 }] }],
  };
  tab.cache.stage(initial, tab.key('owner'));
  await tab.cache.flush();
  const pending = [{ queueId: 'qa-entry', operationId: 'qa-op', status: 'pending', payload: { writes: [] } }];
  const next = structuredClone(initial);
  next.config.dashboard.period = 'week';
  next.produtos[0].stock = 4;
  [next.produtos[1], next.produtos[2]] = [next.produtos[2], next.produtos[1]];
  const expected = structuredClone(next);
  tab.cache.stage(next, tab.key('owner'));
  tab.cache.keyValue.setItem(tab.queue('owner'), JSON.stringify(pending));
  next.produtos[0].stock = 1;
  next.vendas[0].items[0].quantity = 9;
  next.clientes[0].preferences.tags.push('out-of-band');
  await tab.cache.flush();
  await tab.cache.release();

  assert.deepEqual(await tab.open('owner'), expected);
  assert.deepEqual(JSON.parse(tab.cache.keyValue.getItem(tab.queue('owner'))), pending);
});

test('later staging survives an in-flight commit and equivalent data leaves the durable revision intact', async () => {
  const lab = harness(), tab = lab.runtime(), key = tab.key('owner');
  await tab.open('owner');
  const d = { config: {}, vendas: [{ id: 'sale', total: 20 }], produtos: [{ id: 'p', stock: 3 }] };
  const revision = () => [...lab.rows.values()].find(row => row.kind === 'meta').revision;
  tab.cache.stage(d, key);
  await tab.cache.flush();
  const previous = revision();
  tab.cache.stage(structuredClone(d), key);
  await tab.cache.flush();
  assert.equal(revision(), previous);

  d.produtos[0].stock = 2;
  tab.cache.stage(d, key);
  const saving = tab.cache.flush();
  d.vendas.push({ id: 'sale-2', total: 30 });
  tab.cache.stage(d, key);
  await saving;
  await tab.cache.flush();
  await tab.cache.release();

  assert.deepEqual(await tab.open('owner'), d);
  assert.equal(revision(), previous + 2);
});
