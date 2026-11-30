'use strict';

// V242.17.1: the "Dispositivos e versões" page answers only to the platform master.
// Subscriber owners and employees get no link, no route, no markup and no administrative call.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const deviceSource = fs.readFileSync('js/device-management.js', 'utf8');
const adminSource = fs.readFileSync('js/device-management-admin.js', 'utf8');

function context({ businessId, ownerId, role, planId = 'internal', uid = 'qa-uid' }) {
  const calls = [], links = [{ hidden: true, setAttribute() {} }];
  const business = { id: businessId, ownerId, subscription: { planId, status: 'active' } };
  const ctx = {
    console, Date, Intl, Error, Promise, JSON, Object, Number, String, Set, Map,
    Event: class { constructor(type) { this.type = type; } },
    navigator: { onLine: true },
    document: { hidden: true, addEventListener() {}, querySelector: () => null, querySelectorAll: () => links },
    matchMedia: () => ({ matches: false }),
    setTimeout: () => 0, clearTimeout() {}, addEventListener() {}, dispatchEvent() {},
    WorkspaceRuntime: { capture: () => ({ uid, businessId, workspaceGeneration: 0 }) },
    BusinessContext: { get: () => ({ business, userProfile: { role } }) },
    FirebaseSession: { user: { uid } },
    FirebaseCallable: (name, data) => { calls.push([name, data?.action]); return Promise.resolve({ data: {} }); },
    AdiFestaBuild: { appVersion: '242.17' },
  };
  ctx.window = ctx;
  vm.runInNewContext(deviceSource, ctx);
  vm.runInNewContext(adminSource, ctx);
  return { ctx, calls, links };
}

test('assinantes, funcionários e donos de outras empresas não acessam a página', () => {
  const cases = [
    { businessId: 'qa-loja', ownerId: 'qa-uid', role: 'owner', planId: 'professional' },
    { businessId: 'adi-festa', ownerId: 'qa-master', role: 'seller' },
    { businessId: 'adi-festa', ownerId: 'qa-master', role: 'owner' },
  ];
  for (const input of cases) {
    const { ctx, calls, links } = context(input);
    assert.equal(ctx.DeviceManagement.canAdmin(), false);
    assert.match(ctx.DeviceManagementAdmin.render(), /Acesso restrito/);
    assert.doesNotMatch(ctx.DeviceManagementAdmin.render(), /data-device-admin-page/);
    assert.equal(ctx.DeviceManagementAdmin.bind({ querySelector: () => null }), false);
    assert.equal(ctx.DeviceManagementAdmin.open(), false);
    ctx.DeviceManagementAdmin.syncNavigation();
    assert.equal(links[0].hidden, true);
    assert.doesNotMatch(ctx.DeviceManagement.settingsMarkup(), /data-device-admin|Versões e dispositivos/);
    assert.deepEqual(calls, []);
  }
});

test('o master da plataforma vê o link e a página', () => {
  const { ctx, links } = context({ businessId: 'adi-festa', ownerId: 'qa-uid', role: 'owner' });
  assert.equal(ctx.DeviceManagement.canAdmin(), true);
  ctx.DeviceManagementAdmin.syncNavigation();
  assert.equal(links[0].hidden, false);
  assert.match(ctx.DeviceManagementAdmin.render(), /data-device-admin-page/);
  assert.doesNotMatch(ctx.DeviceManagement.settingsMarkup(), /data-device-admin/);
});

test('a rota exige o master mesmo quando o menu é ignorado', () => {
  const source = fs.readFileSync('js/team-access.js', 'utf8');
  assert.match(source, /if \(route === "dispositivos"\) return window\.DeviceManagement\?\.canAdmin\?\.\(\) === true;/);
  assert.match(fs.readFileSync('js/router.js', 'utf8'), /'dispositivos'/);
  assert.match(fs.readFileSync('js/app.js', 'utf8'), /if \(route === "dispositivos"\) window\.DeviceManagementAdmin\?\.bind\?\.\(\);/);
});
