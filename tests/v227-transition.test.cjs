'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {harness} = require('./helpers/owner-receipt-v219.cjs');
const {harness: updateRuntime, tick} = require('./helpers/pwa-update-v24217.cjs');

for (const role of ['owner', 'seller']) {
  test(role + ' incomplete calendar blocks new receipt with existing queue intact', () => {
    const h = harness({role, grants: {'customers.receiveDebt': true}});
    try {
      h.rows().clientes[0].hasInstallmentFiado = true;
      const before = JSON.stringify(h.rows());
      assert.throws(() => h.w.Fiados.receber('qa-client', 50, '', {spaceId: 'qa-space'}), /calend.rio completo/);
      assert.equal(JSON.stringify(h.rows()), before);
      assert.equal(h.commits(), 0);
    } finally { h.close(); }
  });
}

test('worker activation waits for durable local flush', async () => {
  const {api,worker,calls} = updateRuntime();
  assert.equal((await api.offer(worker('242.17'))).ok, true);
  assert.deepEqual(calls, ['GET_VERSION','offer','CHECK_UPDATE_WINDOW','flush','ACTIVATE_UPDATE']);
});
test('cancelled update leaves current session running', async () => {
  const {api,worker,calls,change} = updateRuntime({answer:false});
  await api.register();
  assert.equal((await api.offer(worker('242.17'))).ok, false);
  change(worker('242.17'));
  await tick();
  assert.deepEqual(calls, ['GET_VERSION','offer','reload-prompt']);
});
test('failed flush prevents activation and reload', async () => {
  const {api,worker,calls,change} = updateRuntime({flushFails:true});
  await api.register();
  assert.equal((await api.offer(worker('242.17'))).ok, false);
  change(worker('242.17'));
  await tick();
  assert.equal(calls.includes('ACTIVATE_UPDATE'),false);
  assert.equal(calls.includes('reload'),false);
  assert.equal(calls.filter(c => c === 'alert').length,2);
});
test('confirmed reload flushes without replaying operations', async () => {
  const {api,worker,calls,change} = updateRuntime();
  await api.register();
  change(worker('242.17'));
  await tick();
  assert.deepEqual(calls,['reload-prompt','CHECK_UPDATE_WINDOW','flush','CHECK_UPDATE_WINDOW','reload']);
});
