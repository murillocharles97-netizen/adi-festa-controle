'use strict';
// V242.18: homologação do modo automático (o obrigatório usa a mesma automação). Cada bloqueio
// mantém a versão atual sem gravar nada; a atualização só acontece no ponto seguro seguinte.
const test = require('node:test');
const assert = require('node:assert/strict');
const {harness} = require('./helpers/pwa-update-v24217.cjs');

const settle = () => new Promise(resolve => setTimeout(resolve, 40));
const policy = {status: 'available', targetVersion: '242.17', mode: 'automatic'};

async function started(configure) {
  const h = harness();
  await h.api.register();
  configure?.(h);
  h.api.setPolicy(policy);
  h.available(h.worker('242.17'));
  await settle();
  return h;
}

const resume = async h => {
  h.window.dispatchEvent(new Event('hashchange'));
  await settle();
};

test('automatic mode activates at the Start screen without prompting and reloads after saving', async () => {
  const h = await started();
  assert.deepEqual(h.calls, ['GET_VERSION', 'CHECK_UPDATE_WINDOW', 'flush', 'ACTIVATE_UPDATE']);
  h.change(h.registration.waiting);
  await settle();
  assert.equal(h.calls.at(-1), 'reload');
  assert.ok(!h.calls.includes('offer') && !h.calls.includes('reload-prompt'));
});

test('a payment in progress holds the update until it is settled', async () => {
  const h = await started(h => h.setTerminal({status: 'pending_confirmation'}));
  assert.ok(!h.calls.includes('ACTIVATE_UPDATE') && !h.calls.includes('flush'));
  h.setTerminal({status: 'approved'});
  await resume(h);
  assert.ok(!h.calls.includes('ACTIVATE_UPDATE'), 'an approved payment still needs to be checked');
  h.setTerminal(null);
  await resume(h);
  assert.equal(h.calls.at(-1), 'ACTIVATE_UPDATE');
});

test('an open draft or form holds the update', async () => {
  let open = true;
  const h = await started(h => {
    h.window.document.getElementById = () => ({childElementCount: open ? 1 : 0});
  });
  assert.ok(!h.calls.includes('ACTIVATE_UPDATE'));
  open = false;
  await resume(h);
  assert.equal(h.calls.at(-1), 'ACTIVATE_UPDATE');
});

test('sync in progress, an offline device or unfinished local recovery hold the update', async () => {
  for (const [name, block, release] of [
    ['sync', h => { h.window.SyncFirebaseState.processing = true; }, h => { h.window.SyncFirebaseState.processing = false; }],
    ['offline', h => { h.window.navigator.onLine = false; }, h => { h.window.navigator.onLine = true; }],
    ['recovery', h => { h.window.DB.businessCache.ready = () => false; }, h => { h.window.DB.businessCache.ready = () => true; }],
    ['sync-not-ready', h => { h.window.SyncFirebase.isReady = () => false; }, h => { h.window.SyncFirebase.isReady = () => true; }],
  ]) {
    const h = await started(block);
    assert.ok(!h.calls.includes('ACTIVATE_UPDATE'), name);
    release(h);
    await resume(h);
    assert.equal(h.calls.at(-1), 'ACTIVATE_UPDATE', name);
  }
});

test('a queue write that appears after saving cancels the activation; the next safe point retries', async () => {
  let pending = false, flushes = 0;
  const h = harness({prepare: () => { pending = ++flushes === 1; }});
  await h.api.register();
  h.window.DB.businessCache.pending = () => pending;
  h.api.setPolicy(policy);
  h.available(h.worker('242.17'));
  await settle();
  assert.deepEqual(h.calls, ['GET_VERSION', 'CHECK_UPDATE_WINDOW', 'flush']);
  pending = false;
  await resume(h);
  assert.equal(h.calls.at(-1), 'ACTIVATE_UPDATE');
});

test('a session change between activation and reload keeps the page and the queue', async () => {
  const h = await started();
  h.setSession('scope-b');
  h.change(h.registration.waiting);
  await settle();
  assert.ok(!h.calls.includes('reload'));
});

test('optional mode never activates on its own', async () => {
  const h = harness({answer: false});
  await h.api.register();
  h.api.setPolicy({...policy, mode: 'optional'});
  h.available(h.worker('242.17'));
  await settle();
  assert.ok(h.calls.includes('offer'), 'the user is asked');
  assert.ok(!h.calls.includes('ACTIVATE_UPDATE'));
});
