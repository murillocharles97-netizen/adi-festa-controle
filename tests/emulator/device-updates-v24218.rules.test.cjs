'use strict';

// V242.18: referência automática pela publicação, relato rápido de troca de versão, atualização
// forçada só no piloto, Todas as empresas, nome do usuário e prontidão do desconto por empresa.
// Usa o critério real do master (empresa interna adi-festa) e um leitor do site falso.
const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const admin = createRequire(resolve('functions/package.json'));
const { initializeApp, deleteApp } = admin('firebase-admin/app');
const { getFirestore, Timestamp } = admin('firebase-admin/firestore');
const {
  deviceManagementService, POLICY_PATH, CHANGE_INTERVAL_MS,
} = require('../../functions/src/services/device-management-service');
const { PUBLISHED_PATH } = require('../../functions/src/services/published-release');

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!/^127\.0\.0\.1:\d+$/.test(host || '')) throw Error('Firestore Emulator em loopback é obrigatório.');
const minute = 60 * 1000, day = 24 * 60 * minute;
const master = 'qa-master-' + randomUUID();
let app, db, service, now = Date.parse('2026-12-01T12:00:00Z'), site = '242.17.1', siteCalls = 0;

async function account({ businessId = 'qa-loja-' + randomUUID(), uid = 'qa-user-' + randomUUID(), role = 'owner',
  owner = true, planId = 'professional', generation = 0, name = '', profileName = '' } = {}) {
  const business = db.doc('businesses/' + businessId);
  const batch = db.batch();
  if (owner) batch.set(business, { active: true, name: 'Loja fictícia ' + businessId.slice(-4), ownerId: uid,
    workspaceGeneration: generation, legacyAccessDisabled: true, subscription: { planId, status: 'active' } }, { merge: true });
  batch.set(db.doc('users/' + uid), { uid, businessId, active: true, role, email: uid + '@exemplo.invalid',
    ...(profileName && { name: profileName }) });
  batch.set(business.collection('members').doc(uid), { uid, role, status: 'active', email: uid + '@exemplo.invalid',
    ...(name && { name }) });
  await batch.commit();
  return { uid, businessId, workspaceGeneration: generation };
}

test.before(async () => {
  process.env.VECONI_ITEM_DISCOUNT_SCOPE = 'adi-festa:0';
  app = initializeApp({ projectId: 'demo-veconi-updates-v24218' }, 'veconi-updates-v24218');
  db = getFirestore(app);
  await account({ businessId: 'adi-festa', uid: master, planId: 'internal', name: 'Master QA' });
  service = deviceManagementService(db, {
    now: () => now, policyEnabled: () => true,
    publishedVersion: async () => { siteCalls++; return site; },
  });
});
test.after(async () => {
  delete process.env.VECONI_ITEM_DISCOUNT_SCOPE;
  if (app) await deleteApp(app);
});

const call = (uid, action, params = {}) => service.admin({ auth: { uid }, data: { action, ...params } });
const reportData = (who, overrides = {}) => ({
  businessId: who.businessId, workspaceGeneration: who.workspaceGeneration ?? 0, installationId: randomUUID(),
  deviceType: 'mobile', appVersion: '242.17.1', updateState: 'current',
  capabilities: { device_management: true, item_discount: true }, ...overrides,
});
const report = (who, overrides = {}) => service.report({ auth: { uid: who.uid }, data: reportData(who, overrides) });

async function savePolicy(changes) {
  const current = await call(master, 'policy_get');
  return call(master, 'policy_save', { policy: { ...current.policy, ...changes }, expectedRevision: current.revision });
}

test('a referência acompanha a versão conferida no site, nunca a que o aparelho informa', async () => {
  const tenant = await account({ name: 'Ana Teste' });
  const first = await report(tenant, { appVersion: '242.17.1' });
  assert.equal(siteCalls, 1, 'o primeiro relato sem registro confere o site');
  assert.equal(first.update.targetVersion, '242.17.1');
  assert.equal(first.update.status, 'current');
  const behind = await report(tenant, { appVersion: '242.17' });
  assert.equal(siteCalls, 1, 'aparelho atrás da publicação não gera consulta ao site');
  assert.equal(behind.update.status, 'available');
  assert.equal(behind.update.mode, 'optional', 'sem público selecionado ninguém é forçado');

  // Um aparelho que inventa uma versão só provoca uma conferência limitada, e o site decide.
  await report(tenant, { appVersion: '999.1' });
  assert.equal(siteCalls, 1, 'dentro do intervalo de conferência o site não é consultado de novo');
  now += 3 * minute;
  await report(tenant, { appVersion: '999.1' });
  assert.equal(siteCalls, 2);
  assert.equal((await db.doc(PUBLISHED_PATH).get()).data().version, '242.17.1');

  // Nova publicação: o primeiro aparelho que abre a versão nova atualiza a referência.
  site = '242.18';
  now += 3 * minute;
  await report(tenant, { appVersion: '242.18' });
  const stored = (await db.doc(PUBLISHED_PATH).get()).data();
  assert.equal(stored.version, '242.18');
  assert.equal(stored.previousVersion, '242.17.1');
  const listed = await call(master, 'installations', { businessId: tenant.businessId, limit: 50 });
  assert.equal(listed.targetVersion, '242.18');
  assert.equal(listed.referenceSource, 'published');
  const byVersion = Object.fromEntries(listed.installations.map(row => [row.appVersion, row.status]));
  assert.equal(byVersion['242.18'], 'updated');
  assert.equal(byVersion['242.17.1'], 'outdated');
  assert.equal(byVersion['999.1'], 'updated', 'versão à frente nunca vira referência, só fica acima dela');
  assert.ok(listed.installations.every(row => row.userName === 'Ana Teste'));
  assert.ok(!JSON.stringify(listed).includes('@exemplo.invalid'), 'e-mail não sai do servidor');

  const policy = await call(master, 'policy_get');
  assert.equal(policy.published.version, '242.18');
  assert.deepEqual(policy.reference, { version: '242.18', source: 'published' });
  await savePolicy({ targetVersion: '242.17.1' });
  const pinned = await call(master, 'installations', { businessId: tenant.businessId, limit: 50 });
  assert.deepEqual([pinned.targetVersion, pinned.referenceSource], ['242.17.1', 'policy']);
  await savePolicy({ targetVersion: null });
  assert.equal((await db.doc(PUBLISHED_PATH).get()).data().version, '242.18', 'salvar a política preserva a publicação');
});

test('troca de versão chega ao painel em segundos; outras mudanças mantêm o intervalo', async () => {
  const tenant = await account();
  const installationId = randomUUID();
  const record = async () => (await db.collection(`businesses/${tenant.businessId}/deviceInstallations`).get()).docs[0].data();
  await report(tenant, { installationId, appVersion: '242.17.1' });
  now += 40 * 1000;
  await report(tenant, { installationId, appVersion: '242.18' });
  assert.equal((await record()).appVersion, '242.18');
  now += 40 * 1000;
  const stateOnly = await report(tenant, { installationId, appVersion: '242.18', updateState: 'reload_ready' });
  assert.equal((await record()).updateState, 'current');
  assert.equal(stateOnly.nextReportMs, CHANGE_INTERVAL_MS - 40 * 1000);
  now += 10 * 1000;
  await report(tenant, { installationId, appVersion: '242.17.1' });
  assert.equal((await record()).appVersion, '242.18', 'rebaixamento não usa o atalho');
});

test('atualização obrigatória alcança só o piloto; o mínimo do desconto só vale onde ele está liberado', async () => {
  const pilot = { uid: master, businessId: 'adi-festa', workspaceGeneration: 0 };
  const tenant = await account();
  await savePolicy({
    targetVersion: null, updateMode: 'required', updateAudience: 'selected', updateScopes: ['adi-festa:0'],
    operations: { item_discount: { minVersion: '242.18', deadlineAt: new Date(now - day).toISOString() } },
  });
  const pilotDevice = await report(pilot, { appVersion: '242.17.1' });
  assert.equal(pilotDevice.update.mode, 'required');
  assert.equal(pilotDevice.update.status, 'available');
  assert.equal(pilotDevice.update.targetVersion, '242.18');
  assert.equal(pilotDevice.update.operations.item_discount.status, 'required');
  const other = await report(tenant, { appVersion: '242.17.1' });
  assert.equal(other.update.mode, 'optional');
  assert.deepEqual(other.update.operations, {});
  assert.ok(!JSON.stringify(other).includes('updateScopes'));

  await savePolicy({ updateAudience: 'all' });
  const widened = await report(tenant, { appVersion: '242.17.1' });
  assert.equal(widened.update.mode, 'required');
  assert.deepEqual(widened.update.operations, {}, 'empresa sem desconto não é forçada pelo prazo do desconto');
  await savePolicy({ updateMode: 'optional', updateAudience: 'selected', updateScopes: [], operations: {} });
});

test('Todas as empresas lista a geração vigente com empresa e usuário; a cobertura não presume aparelhos', async () => {
  const ready = await account({ name: 'Carla Teste' });
  await report(ready, { appVersion: '242.18' });
  await report(ready, { appVersion: '242.18', deviceType: 'desktop' });
  const pending = await account({ profileName: 'Bruno Teste' });
  await report(pending, { appVersion: '242.16.2', capabilities: { device_management: true, item_discount: false } });
  const empty = await account();
  const renewed = await account({ generation: 1 });
  await db.collection(`businesses/${renewed.businessId}/deviceInstallations`).doc('a'.repeat(64)).set({
    businessId: renewed.businessId, workspaceGeneration: 0, installationId: 'old-generation-device-01', uid: renewed.uid,
    deviceType: 'mobile', appVersion: '242.18', updateState: 'current', capabilities: { item_discount: true }, lastSeenAt: Timestamp.fromMillis(now),
  });
  const dormant = await account();
  now -= 31 * day;
  await report(dormant, { appVersion: '242.18' });
  now += 31 * day;

  const all = await call(master, 'installations', { businessId: '*', limit: 50 });
  assert.equal(all.businessId, '*');
  const rows = all.installations;
  assert.ok(rows.every(row => row.businessId && row.businessName));
  assert.equal(rows.filter(row => row.businessId === ready.businessId).length, 2);
  assert.ok(rows.filter(row => row.businessId === ready.businessId).every(row => row.userName === 'Carla Teste'));
  assert.equal(rows.find(row => row.businessId === pending.businessId).userName, 'Bruno Teste');
  assert.ok(!rows.some(row => row.businessId === renewed.businessId), 'geração antiga fica fora');
  assert.ok(!JSON.stringify(all).includes('@exemplo.invalid'));

  const firstPage = await call(master, 'installations', { businessId: '*', limit: 1 });
  assert.match(firstPage.nextCursor, /^businesses\/[-\w]+\/deviceInstallations\/[a-f0-9]{64}$/);
  const secondPage = await call(master, 'installations', { businessId: '*', limit: 1, cursor: firstPage.nextCursor });
  assert.notEqual(JSON.stringify(secondPage.installations), JSON.stringify(firstPage.installations));
  await assert.rejects(call(master, 'installations', { businessId: '*', cursor: 'businesses/x/../y' }), { code: 'invalid-argument' });

  const { companies } = await call(master, 'companies', { limit: 50, summary: true });
  const summary = id => companies.find(company => company.businessId === id)?.summary;
  assert.equal(summary(ready.businessId).itemDiscount.readiness, 'ready');
  assert.equal(summary(ready.businessId).itemDiscount.scope, ready.businessId + ':0');
  assert.equal(summary(ready.businessId).updated, 2);
  assert.equal(summary(pending.businessId).itemDiscount.readiness, 'pending');
  assert.equal(summary(pending.businessId).outdated, 1);
  assert.equal(summary(empty.businessId).itemDiscount.readiness, 'no_installations');
  assert.equal(summary(empty.businessId).total, 0);
  assert.equal(summary(renewed.businessId).itemDiscount.readiness, 'no_installations');
  assert.equal(summary(dormant.businessId).total, 1);
  assert.equal(summary(dormant.businessId).itemDiscount.readiness, 'no_installations', 'aparelho inativo não confirma nada');
  assert.equal(summary('adi-festa').itemDiscount.readiness, 'enabled');
  assert.equal(summary('adi-festa').itemDiscount.enabled, true);
  assert.equal(summary(ready.businessId).itemDiscount.enabled, false, 'prontidão não libera o desconto');
});

test('somente o master consulta Todas as empresas e a cobertura', async () => {
  const owner = await account();
  const employee = await account({ businessId: 'adi-festa', role: 'seller', owner: false });
  for (const uid of [owner.uid, employee.uid]) {
    await assert.rejects(call(uid, 'installations', { businessId: '*' }), { code: 'permission-denied' });
    await assert.rejects(call(uid, 'companies', { summary: true }), { code: 'permission-denied' });
    await assert.rejects(call(uid, 'policy_get'), { code: 'permission-denied' });
  }
  const before = (await db.doc(POLICY_PATH).get()).data().revision;
  await assert.rejects(call(owner.uid, 'policy_save', { policy: { updateMode: 'required', updateAudience: 'all' }, expectedRevision: before }),
    { code: 'permission-denied' });
  assert.equal((await db.doc(POLICY_PATH).get()).data().revision, before);
  // Assinantes continuam registrando a versão.
  assert.equal((await report(owner)).businessId, owner.businessId);
});

test('a liberação central e o público de atualização permanecem independentes', async () => {
  const tenant = await account({ generation: 2, name: 'Vendedor QA' });
  const pilot = { uid: master, businessId: 'adi-festa', workspaceGeneration: 0 };
  const scope = { businessId: tenant.businessId, workspaceGeneration: tenant.workspaceGeneration };
  const change = (transition, expectedRevision) => call(master, 'item_discount_grant', {
    ...scope, transition, expectedRevision, compatibilityConfirmed: true,
  });
  const installations = () => call(master, 'installations', { businessId: tenant.businessId });
  const summary = async () => (await call(master, 'companies', { summary: true, limit: 50 })).companies
    .find(company => company.businessId === tenant.businessId).summary;
  const operation = { minVersion: '242.18', deadlineAt: new Date(now - day).toISOString() };

  process.env.VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED = 'true';
  try {
    now += 3 * minute;
    await savePolicy({
      updateMode: 'required', updateAudience: 'selected', updateScopes: ['adi-festa:0'],
      operations: { item_discount: operation },
    });
    await report(tenant, { appVersion: '242.18' });
    assert.equal((await summary()).itemDiscount.readiness, 'ready');

    // A record without a real last contact cannot close the compatibility check.
    const unchecked = db.collection('businesses/' + tenant.businessId + '/deviceInstallations').doc('f'.repeat(64));
    await unchecked.set({ ...scope, installationId: randomUUID(), uid: tenant.uid, appVersion: '242.18',
      capabilities: { item_discount: true } });
    assert.equal((await summary()).itemDiscount.readiness, 'pending');
    await unchecked.delete();

    assert.deepEqual(await change('enable', 0), { status: 'enabled', revision: 1 });
    const all = (await call(master, 'companies', { summary: true, limit: 50 })).companies;
    for (const businessId of ['adi-festa', tenant.businessId]) {
      const provision = all.find(company => company.businessId === businessId).summary.itemDiscount;
      assert.equal(provision.enabled, true);
      assert.equal(provision.readiness, 'enabled');
    }
    const listed = await installations();
    assert.deepEqual(listed.itemDiscountCompanyGrant, { status: 'enabled', revision: 1 });
    assert.equal(listed.itemDiscountCentralEnabled, true);
    assert.equal(listed.installations[0].userName, 'Vendedor QA');
    assert.equal(listed.installations[0].itemDiscount.allowed, true);
    assert.equal(listed.referenceSource, 'published');

    const outside = await report(tenant, { appVersion: '242.17.1' });
    assert.equal(outside.update.mode, 'optional');
    assert.deepEqual(outside.update.operations, {}, 'a liberação central não amplia o público de atualização');
    await savePolicy({ updateAudience: 'all', updateMode: 'optional' });
    const optional = await report(tenant, { appVersion: '242.17.1' });
    assert.equal(optional.update.mode, 'optional');
    assert.deepEqual(optional.update.operations, {}, 'alcance anterior não força atualização no modo opcional');
    await savePolicy({ updateAudience: 'selected', updateScopes: ['adi-festa:0', tenant.businessId + ':2'], updateMode: 'automatic' });
    const inside = await report(tenant, { appVersion: '242.17.1' });
    assert.equal(inside.update.mode, 'automatic');
    assert.equal(inside.update.operations.item_discount.status, 'required');

    assert.deepEqual(await change('pause', 1), { status: 'paused', revision: 2 });
    assert.equal((await summary()).itemDiscount.readiness, 'paused');
    assert.equal((await installations()).installations[0].itemDiscount.allowed, false);
    const paused = await report(tenant, { appVersion: '242.17.1' });
    assert.equal(paused.update.mode, 'automatic', 'a política de atualização é independente da pausa');
    assert.deepEqual(paused.update.operations, {});
    assert.equal((await report(pilot)).update.operations.item_discount.status, 'required');
  } finally {
    delete process.env.VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED;
    await savePolicy({ updateMode: 'optional', updateAudience: 'selected', updateScopes: [], operations: {} });
  }
});

test('relato fora da empresa ou da geração não inicia uma conferência global da versão', async () => {
  const tenant = await account({ generation: 3 });
  const before = siteCalls;
  now += 3 * minute;
  await assert.rejects(report(tenant, { businessId: 'adi-festa', appVersion: '999.1' }), { code: 'permission-denied' });
  await assert.rejects(report(tenant, { workspaceGeneration: 2, appVersion: '999.1' }));
  assert.equal(siteCalls, before);
});
