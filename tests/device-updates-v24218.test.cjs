'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { normalizePolicy, updateModeFor } = require('../functions/src/services/device-release-policy');
const { parseBuildInfo, fetchPublishedVersion, effectiveReference } = require('../functions/src/services/published-release');

test('forced update modes reach only the selected audience unless the master picks all companies', () => {
  const pilot = normalizePolicy({ updateMode: 'required', updateScopes: ['adi-festa:1'] }, { strict: true });
  assert.equal(pilot.updateAudience, 'selected');
  assert.equal(updateModeFor(pilot, 'adi-festa', 1), 'required');
  assert.equal(updateModeFor(pilot, 'adi-festa', 2), 'optional', 'a new generation is a new scope');
  assert.equal(updateModeFor(pilot, 'qa-loja', 0), 'optional');
  // No audience at all means nobody is forced: a missing selection never widens the reach.
  assert.equal(updateModeFor(normalizePolicy({ updateMode: 'automatic' }), 'qa-loja', 0), 'optional');
  const all = normalizePolicy({ updateMode: 'automatic', updateAudience: 'all' }, { strict: true });
  assert.equal(updateModeFor(all, 'qa-loja', 0), 'automatic');
  assert.equal(updateModeFor(normalizePolicy({ updateAudience: 'all' }), 'qa-loja', 0), 'optional');
  for (const raw of [{ updateAudience: 'everyone' }, { updateScopes: ['adi-festa'] }, { updateScopes: 'adi-festa:1' }])
    assert.throws(() => normalizePolicy(raw, { strict: true }), RangeError);
});

test('the reference follows the published site unless the policy pins a version', () => {
  assert.deepEqual(effectiveReference({ targetVersion: null }, { version: '242.18' }), { version: '242.18', source: 'published' });
  assert.deepEqual(effectiveReference({ targetVersion: '242.17' }, { version: '242.18' }), { version: '242.17', source: 'policy' });
  assert.deepEqual(effectiveReference({ targetVersion: null }, null), { version: null, source: null });
});

test('the site reader accepts only the build identity over HTTPS and never follows redirects', async () => {
  assert.equal(parseBuildInfo('const APP_VERSION = "242.18";'), '242.18');
  assert.equal(parseBuildInfo('const APP_VERSION = "242.x";'), null);
  assert.equal(parseBuildInfo('<html>APP_VERSION</html>'), null);
  let seen;
  const fetchImpl = async (url, options) => {
    seen = { url: String(url), options };
    return { ok: true, text: async () => 'const APP_VERSION = "242.18";' };
  };
  assert.equal(await fetchPublishedVersion({ baseUrl: 'https://veconi.app.br', fetchImpl, now: () => 7 }), '242.18');
  assert.equal(seen.url, 'https://veconi.app.br/js/build-info.js?release-check=7');
  assert.equal(seen.options.redirect, 'error');
  assert.equal(seen.options.cache, 'no-store');
  await assert.rejects(fetchPublishedVersion({ baseUrl: 'http://veconi.app.br', fetchImpl }));
  await assert.rejects(fetchPublishedVersion({ baseUrl: 'https://veconi.app.br',
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => '' }) }));
  await assert.rejects(fetchPublishedVersion({ baseUrl: 'https://veconi.app.br',
    fetchImpl: async () => ({ ok: true, text: async () => 'x'.repeat(70 * 1024) }) }));
});

test('the client reports a new version or update state within a minute without polling', async () => {
  const listeners = {}, timers = new Map(), calls = [];
  let cursor = 0, clock = 1_000_000, state = 'current', version = '242.17.1';
  const window = {
    addEventListener: (name, callback) => { (listeners[name] ||= []).push(callback); },
    dispatchEvent() {},
    matchMedia: () => ({ matches: false }),
    setTimeout: (callback, delay) => { timers.set(++cursor, { callback, delay }); return cursor; },
    clearTimeout: id => timers.delete(id),
    navigator: { onLine: true },
    FirebaseSession: { user: { uid: 'qa-user' } },
    WorkspaceRuntime: { capture: () => scope },
    SyncFirebase: { getInstallationId: () => 'qa-installation-0000000001' },
    PwaUpdate: { getState: () => state, setPolicy() {}, getMode: () => 'optional' },
    FirebaseCallable: async (name, payload) => {
      calls.push(payload);
      return { data: { businessId: payload.businessId, workspaceGeneration: payload.workspaceGeneration, update: null, nextReportMs: 30 * 60_000 } };
    },
  };
  const scope = { uid: 'qa-user', businessId: 'qa-company', workspaceGeneration: 0 };
  Object.defineProperty(window, 'AdiFestaBuild', { get: () => ({ appVersion: version, itemDiscountCreationEnabled: true }) });
  const context = vm.createContext({ window, document: { hidden: false, addEventListener() {}, querySelector: () => null },
    navigator: window.navigator, matchMedia: window.matchMedia, setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    addEventListener: window.addEventListener, dispatchEvent: () => true, Event: class {}, Date: { now: () => clock } });
  vm.runInContext(fs.readFileSync('js/device-management.js', 'utf8'), context);
  const emit = name => listeners[name].forEach(callback => callback());
  const runLatest = async () => {
    const [id, timer] = [...timers].at(-1);
    timers.delete(id);
    timer.callback();
    await new Promise(resolve => setImmediate(resolve));
    return timer.delay;
  };
  emit('firebase-auth-ready');
  await runLatest();
  assert.equal(calls.length, 1);
  // Nothing changed: the next report waits for the regular interval.
  emit('veconi-pwa-update-state');
  clock += 10_000;
  await runLatest();
  assert.equal(calls.length, 1);
  assert.ok([...timers.values()].at(-1).delay > 25 * 60_000, JSON.stringify([...timers.values()].map(t => t.delay)));
  // The update state changed: it goes out after the one-minute floor, not after 30 minutes.
  state = 'reload_ready';
  emit('veconi-pwa-update-state');
  const wait = await runLatest();
  assert.equal(calls.length, 1);
  assert.equal([...timers.values()].at(-1).delay, 60_000 - 10_000);
  assert.ok(wait <= 2000);
  clock += 50_000;
  await runLatest();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].updateState, 'reload_ready');
  assert.equal(calls[1].appVersion, '242.17.1');
});
