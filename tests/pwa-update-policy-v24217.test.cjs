'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {harness} = require('./helpers/pwa-update-v24217.cjs');

const settle = () => new Promise(resolve => setTimeout(resolve, 40));
const target = {status: 'available', targetVersion: '242.17'};

test('required policy updates at a safe point without prompting and reloads after flush', async () => {
  const h = harness();
  await h.api.register();
  h.api.setPolicy({...target, mode: 'required'});
  assert.equal(h.api.getMode(), 'required');
  const next = h.worker('242.17');
  h.available(next);
  await settle();
  assert.deepEqual(h.calls, ['GET_VERSION', 'CHECK_UPDATE_WINDOW', 'flush', 'ACTIVATE_UPDATE']);
  h.change(next);
  await settle();
  assert.deepEqual(h.calls.slice(4), ['GET_VERSION', 'CHECK_UPDATE_WINDOW', 'flush', 'CHECK_UPDATE_WINDOW', 'reload']);
});

test('required policy waits while a sale is open and resumes at the next safe point', async () => {
  const h = harness();
  await h.api.register();
  h.setCheckout({items: 2});
  h.api.setPolicy({...target, mode: 'required'});
  h.available(h.worker('242.17'));
  await settle();
  assert.equal(h.calls.includes('ACTIVATE_UPDATE'), false);
  assert.equal(h.calls.includes('flush'), false);
  h.setCheckout({});
  h.window.dispatchEvent(new Event('hashchange'));
  await settle();
  assert.equal(h.calls.at(-1), 'ACTIVATE_UPDATE');
});

test('required policy does not leave the Start screen to update', async () => {
  const h = harness();
  await h.api.register();
  h.setRoute('vendas');
  h.api.setPolicy({...target, mode: 'required'});
  h.available(h.worker('242.17'));
  await settle();
  assert.equal(h.calls.includes('ACTIVATE_UPDATE'), false);
});

test('an operation past its minimum-version deadline makes the update mandatory', () => {
  const h = harness();
  h.api.setPolicy({...target, mode: 'optional', operations: {item_discount: {minVersion: '242.17', status: 'required'}}});
  assert.equal(h.api.getMode(), 'required');
  h.api.setPolicy({...target, mode: 'optional', operations: {item_discount: {minVersion: '242.17', status: 'grace'}}});
  assert.equal(h.api.getMode(), 'optional');
});

test('required policy never installs a worker whose version differs from the target', async () => {
  const h = harness();
  await h.api.register();
  h.api.setPolicy({...target, mode: 'required'});
  h.available(h.worker('242.18'));
  await settle();
  assert.deepEqual(h.calls, ['GET_VERSION']);
});
