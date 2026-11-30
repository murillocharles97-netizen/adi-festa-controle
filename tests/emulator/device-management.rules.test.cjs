'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const client = require('firebase/firestore');
const admin = createRequire(resolve('functions/package.json'));
const { initializeApp, deleteApp } = admin('firebase-admin/app');
const { getFirestore } = admin('firebase-admin/firestore');
const {
  deviceManagementService, POLICY_PATH, REPORT_INTERVAL_MS, CHANGE_INTERVAL_MS,
} = require('../../functions/src/services/device-management-service');

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!/^127\.0\.0\.1:\d+$/.test(host || '')) throw Error('Firestore Emulator em loopback é obrigatório.');
const projectId = 'demo-veconi-device-qa';
const internalBusiness = 'qa-platform-business';
const internalOwner = 'qa-platform-owner';
const hour = 60 * 60 * 1000;
const day = 24 * hour;
const start = Date.parse('2026-11-30T12:00:00Z');
let app, db, env, now, service;

test.before(async () => {
  app = initializeApp({ projectId }, 'veconi-device-qa');
  db = getFirestore(app);
  const [hostname, port] = host.split(':');
  env = await initializeTestEnvironment({
    projectId,
    firestore: { host: hostname, port: +port, rules: readFileSync('firestore.rules', 'utf8') },
  });
  await seed({ businessId: internalBusiness, uid: internalOwner, planId: 'internal' });
  service = deviceManagementService(db, {
    now: () => now,
    policyEnabled: () => true,
    assertPlatformOwner: context => {
      assert.equal(context.business.id, internalBusiness);
      assert.equal(context.business.subscription.planId, 'internal');
      assert.equal(context.business.subscription.status, 'active');
      assert.equal(context.business.ownerId, context.uid);
      assert.equal(context.profile.role, 'owner');
    },
  });
});
test.after(async () => {
  await env?.cleanup();
  if (app) await deleteApp(app);
});
test.beforeEach(() => { now = start; });

async function seed({ businessId = 'qa-company-' + randomUUID(), uid = 'qa-user-' + randomUUID(),
  role = 'owner', status = 'active', generation = 0, planId = 'professional' } = {}) {
  const business = db.doc('businesses/' + businessId);
  const batch = db.batch();
  batch.set(business, { active: true, name: 'Empresa fictícia', ownerId: uid, workspaceGeneration: generation,
    legacyAccessDisabled: true, subscription: { planId, status: 'active' } });
  batch.set(db.doc('users/' + uid), { uid, businessId, active: true, role });
  batch.set(business.collection('members').doc(uid), { uid, role, status });
  await batch.commit();
  return { uid, businessId, workspaceGeneration: generation, business };
}

function reportData(account, overrides = {}) {
  return {
    businessId: account.businessId,
    workspaceGeneration: account.workspaceGeneration,
    installationId: randomUUID(),
    deviceType: 'mobile',
    appVersion: '242.17',
    updateState: 'current',
    capabilities: { device_management: true, item_discount: true },
    ...overrides,
  };
}
const report = (account, data) => service.report({ auth: { uid: account.uid }, data });
const callAdmin = (action, params = {}, uid = internalOwner) => service.admin({ auth: { uid }, data: { action, ...params } });

test('registra a identidade autenticada e a última comunicação sem duplicar retentativas', async () => {
  const tenant = await seed({ generation: 1 });
  const data = reportData(tenant);
  const registered = await report(tenant, { ...data, serverOnlyRole: 'fake-admin', capabilities: {
    ...data.capabilities, rawUserAgent: 'não armazenar',
  } });
  assert.equal(registered.workspaceGeneration, 1);
  assert.equal(registered.nextReportMs, REPORT_INTERVAL_MS);
  assert.deepEqual(registered.policy.itemDiscount, { mode: 'inherit' });
  now += 60_000;
  await Promise.all([report(tenant, data), report(tenant, data)]);
  const collection = tenant.business.collection('deviceInstallations');
  const initial = await collection.get();
  assert.equal(initial.size, 1);
  const item = initial.docs[0].data();
  assert.equal(item.uid, tenant.uid);
  assert.equal(item.lastSeenAt.toMillis(), start);
  assert.equal(item.serverOnlyRole, undefined);
  assert.deepEqual(item.capabilities, data.capabilities);
  assert.equal((await report(tenant, { ...data, updateState: 'preparing' })).nextReportMs, CHANGE_INTERVAL_MS - 60_000);
  now += CHANGE_INTERVAL_MS;
  await report(tenant, { ...data, updateState: 'preparing' });
  assert.equal((await initial.docs[0].ref.get()).data().updateState, 'preparing');
  now += REPORT_INTERVAL_MS;
  await report(tenant, { ...data, updateState: 'reload_ready' });
  assert.equal((await initial.docs[0].ref.get()).data().lastSeenAt.toMillis(), now);
});

test('separa empresa, geração e identidade e mantém o painel restrito ao administrador', async () => {
  const owner = await seed({ generation: 1 }), outsider = await seed();
  const incoming = reportData(owner);
  await assert.rejects(service.report({ data: incoming }), { code: 'unauthenticated' });
  await assert.rejects(report(outsider, incoming), { code: 'permission-denied' });
  await assert.rejects(report(owner, { ...incoming, workspaceGeneration: 0 }),
    { code: 'failed-precondition' });
  await report(owner, incoming);
  const latest = await callAdmin('installations', { businessId: owner.businessId, limit: 1 });
  assert.equal(latest.installations.length, 1);
  assert.equal(latest.installations[0].uid, owner.uid);
  assert.equal(latest.installations[0].status, 'unknown');
  await assert.rejects(callAdmin('installations', { businessId: owner.businessId }, owner.uid),
    { code: 'permission-denied' });
  await assert.rejects(callAdmin('companies', {}, owner.uid), { code: 'permission-denied' });

  const browserDb = env.authenticatedContext(owner.uid).firestore();
  const dataPath = (await owner.business.collection('deviceInstallations').get()).docs[0].ref.path;
  await assertFails(client.getDoc(client.doc(browserDb, dataPath)));
  await assertFails(client.getDocs(client.collection(browserDb, 'businesses', owner.businessId, 'deviceInstallations')));
  await assertFails(client.getDoc(client.doc(browserDb, POLICY_PATH)));
  await assertFails(client.setDoc(client.doc(browserDb, POLICY_PATH), { revision: 33 }));
  await assertFails(client.setDoc(client.doc(browserDb, dataPath), { appVersion: '999' }));
  await owner.business.update({ workspaceGeneration: 2 });
  assert.equal((await callAdmin('installations', { businessId: owner.businessId })).installations.length, 0);
  await report(owner, { ...incoming, workspaceGeneration: 2 });
  assert.equal((await callAdmin('installations', { businessId: owner.businessId })).installations.length, 1);
  assert.equal((await owner.business.collection('deviceInstallations').get()).size, 2);
});

test('controle de tráfego limita instalações novas por usuário e preserva as registradas', async () => {
  const owner = await seed(), incoming = reportData(owner);
  await report(owner, incoming);
  for (let i = 0; i < 19; i++) await report(owner, reportData(owner));
  await assert.rejects(report(owner, reportData(owner)), { code: 'resource-exhausted' });
  assert.equal((await owner.business.collection('deviceInstallations').count().get()).data().count, 20);
  now += hour;
  await report(owner, incoming);
  now += day;
  await report(owner, reportData(owner));
  assert.equal((await owner.business.collection('deviceInstallations').count().get()).data().count, 21);
});

test('admin pagina empresas e instalações e classifica atualizadas, antigas, inativas e desconhecidas', async () => {
  const tenant = await seed(), firstCompanyPage = await callAdmin('companies', { limit: 1 });
  assert.equal(firstCompanyPage.companies.length, 1);
  const nextCompanyPage = await callAdmin('companies', { limit: 1, cursor: firstCompanyPage.nextCursor });
  assert.notEqual(nextCompanyPage.companies[0].businessId, firstCompanyPage.companies[0].businessId);
  const first = await callAdmin('policy_get');
  const input = {
    ...first.policy,
    targetVersion: '242.17',
    updateMode: 'automatic',
    // V242.18: forced modes reach only the selected audience.
    updateScopes: [tenant.businessId + ':0'],
    operations: { item_discount: { minVersion: '242.17', deadlineAt: new Date(start + day).toISOString() } },
    itemDiscount: { mode: 'selected', scopes: [tenant.businessId + ':0'] },
  };
  const saved = await callAdmin('policy_save', { policy: input, expectedRevision: first.revision });
  assert.equal(saved.revision, first.revision + 1);
  assert.deepEqual((await callAdmin('policy_get')).policy, input);
  await assert.rejects(callAdmin('policy_save', { policy: first.policy, expectedRevision: first.revision }),
    { code: 'aborted' });
  await assert.rejects(callAdmin('policy_save', { policy: { targetVersion: 'later' }, expectedRevision: saved.revision }),
    { code: 'invalid-argument' });
  assert.equal((await db.doc(POLICY_PATH).collection('revisions').get()).size, 1);

  // The discount minimum binds only companies whose discount is enabled on the server.
  process.env.VECONI_ITEM_DISCOUNT_SCOPE = tenant.businessId + ':0';
  now -= 31 * day;
  await report(tenant, reportData(tenant, { appVersion: '242.17' }));
  now = start;
  await report(tenant, reportData(tenant, { appVersion: '242.17' }));
  const old = await report(tenant, reportData(tenant, { appVersion: '242.16.2', updateState: 'available' }));
  assert.equal(old.update.operations.item_discount.status, 'grace');
  assert.equal(old.policy.updateMode, 'automatic');
  assert.deepEqual(old.policy.itemDiscount, { mode: 'selected' });
  assert.ok(!JSON.stringify(old).includes('scopes'));
  delete process.env.VECONI_ITEM_DISCOUNT_SCOPE;
  const observationService = deviceManagementService(db, { now: () => now, policyEnabled: () => false });
  const observation = await observationService.report({ auth: { uid: tenant.uid },
    data: reportData(tenant, { appVersion: '242.16.2', updateState: 'available' }) });
  assert.equal(observation.policy.targetVersion, '242.17');
  assert.equal(observation.policy.updateMode, 'optional');
  assert.deepEqual(observation.policy.operations, {});
  assert.deepEqual(observation.policy.itemDiscount, { mode: 'inherit' });
  await report(tenant, reportData(tenant, { appVersion: null, updateState: 'unknown' }));

  const filters = { businessId: tenant.businessId, limit: 2 };
  const firstInstallations = await callAdmin('installations', filters);
  const secondInstallations = await callAdmin('installations', { ...filters, cursor: firstInstallations.nextCursor });
  assert.equal(firstInstallations.installations.length, 2);
  assert.equal(secondInstallations.installations.length, 2);
  const finalInstallations = await callAdmin('installations', { ...filters, cursor: secondInstallations.nextCursor });
  assert.equal(finalInstallations.nextCursor, null);
  assert.deepEqual([...firstInstallations.installations, ...secondInstallations.installations, ...finalInstallations.installations]
    .map(row => row.status).sort(), ['inactive', 'outdated', 'outdated', 'unknown', 'updated']);
});

