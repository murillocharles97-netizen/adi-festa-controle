'use strict';

// V242.17.1: "Dispositivos e versões" belongs to the VECONI platform master only. This suite
// uses the production check (coupon internal owner), not a stub, and proves that subscriber
// owners, employees and unrelated users are refused by every administrative action, while
// their devices still register. It also covers the fields that keep the installed version
// apart from the server grant for item discount.
const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const admin = createRequire(resolve('functions/package.json'));
const { initializeApp, deleteApp } = admin('firebase-admin/app');
const { getFirestore } = admin('firebase-admin/firestore');
const { deviceManagementService } = require('../../functions/src/services/device-management-service');

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!/^127\.0\.0\.1:\d+$/.test(host || '')) throw Error('Firestore Emulator em loopback é obrigatório.');
const master = 'qa-master-' + randomUUID();
let app, db, service;

async function account({ businessId, uid = 'qa-user-' + randomUUID(), role = 'owner', owner = true, planId = 'professional' }) {
  const business = db.doc('businesses/' + businessId);
  const batch = db.batch();
  if (owner) batch.set(business, { active: true, name: 'Empresa fictícia', ownerId: uid, workspaceGeneration: 0,
    legacyAccessDisabled: true, subscription: { planId, status: 'active' } }, { merge: true });
  batch.set(db.doc('users/' + uid), { uid, businessId, active: true, role });
  batch.set(business.collection('members').doc(uid), { uid, role, status: 'active' });
  await batch.commit();
  return { uid, businessId };
}

test.before(async () => {
  process.env.VECONI_ITEM_DISCOUNT_SCOPE = 'adi-festa:0';
  app = initializeApp({ projectId: 'demo-veconi-device-master' }, 'veconi-device-master');
  db = getFirestore(app);
  await account({ businessId: 'adi-festa', uid: master, planId: 'internal' });
  service = deviceManagementService(db, { policyEnabled: () => false });
});
test.after(async () => {
  delete process.env.VECONI_ITEM_DISCOUNT_SCOPE;
  if (app) await deleteApp(app);
});

const call = (uid, action, params = {}) => service.admin({ auth: { uid }, data: { action, ...params } });
const report = (who, overrides = {}) => service.report({ auth: { uid: who.uid }, data: {
  businessId: who.businessId, workspaceGeneration: 0, installationId: randomUUID(), deviceType: 'mobile',
  appVersion: '242.17', updateState: 'current', capabilities: { device_management: true, item_discount: true }, ...overrides,
} });

test('somente o master da plataforma acessa consultas e políticas', async () => {
  const subscriberOwner = await account({ businessId: 'qa-loja-' + randomUUID() });
  const internalEmployee = await account({ businessId: 'adi-festa', role: 'seller', owner: false });
  const internalManager = await account({ businessId: 'adi-festa', role: 'owner', owner: false });
  const stranger = { uid: 'qa-stranger-' + randomUUID() };
  const policy = await call(master, 'policy_get');
  for (const who of [subscriberOwner, internalEmployee, internalManager, stranger]) {
    for (const [action, params] of [
      ['companies', {}],
      ['installations', { businessId: 'adi-festa' }],
      ['policy_get', {}],
      ['policy_save', { policy: { ...policy.policy, updateMode: 'required' }, expectedRevision: policy.revision }],
    ]) await assert.rejects(call(who.uid, action, params), { code: 'permission-denied' }, `${action} liberado indevidamente`);
  }
  await assert.rejects(service.admin({ data: { action: 'companies' } }), { code: 'unauthenticated' });
  assert.equal((await call(master, 'policy_get')).revision, policy.revision, 'política alterada por quem não é master');

  // Subscriber devices keep registering automatically without any panel access.
  const registered = await report(subscriberOwner);
  assert.equal(registered.businessId, subscriberOwner.businessId);
  assert.equal((await db.collection(`businesses/${subscriberOwner.businessId}/deviceInstallations`).get()).size, 1);
});

test('separa a versão instalada da autorização do desconto e informa a referência', async () => {
  const seller = await account({ businessId: 'adi-festa', role: 'seller', owner: false });
  const subscriberOwner = await account({ businessId: 'qa-loja-' + randomUUID() });
  await report(seller);
  await report(subscriberOwner);

  const policy = await call(master, 'policy_get');
  assert.equal(policy.policiesEnabled, false);
  const own = await call(master, 'installations', { businessId: 'adi-festa' });
  // Without a target version the server cannot classify: the panel shows "Sem referência", never "updated".
  assert.equal(own.targetVersion, null);
  assert.ok(own.installations.every(row => row.status === 'unknown'));
  assert.ok(own.installations.every(row => row.itemDiscount.allowed === true && row.itemDiscount.reason === 'enabled'));
  const other = await call(master, 'installations', { businessId: subscriberOwner.businessId });
  assert.deepEqual(other.installations.map(row => [row.capabilities.item_discount, row.itemDiscount]),
    [[true, { allowed: false, reason: 'server_scope_required' }]]);

  await call(master, 'policy_save', { policy: { ...policy.policy, targetVersion: '242.17' }, expectedRevision: policy.revision });
  const classified = await call(master, 'installations', { businessId: 'adi-festa' });
  assert.equal(classified.targetVersion, '242.17');
  assert.ok(classified.installations.every(row => row.status === 'updated'));
});

test('somente a autoridade master padrão libera e pausa o desconto de outra empresa', async () => {
  const subscriber = await account({ businessId: 'qa-loja-' + randomUUID() });
  const employee = await account({ businessId: 'adi-festa', role: 'seller', owner: false });
  const ownerRoleWithoutOwnership = await account({ businessId: 'adi-festa', role: 'owner', owner: false });
  const flag = 'VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED', previous = process.env[flag];
  const params = {
    businessId: subscriber.businessId, workspaceGeneration: 0, expectedRevision: 0,
    transition: 'enable', compatibilityConfirmed: true,
  };
  const change = (uid, overrides = {}) => call(uid, 'item_discount_grant', { ...params, ...overrides });
  try {
    delete process.env[flag];
    await assert.rejects(change(master), { code: 'failed-precondition' });
    process.env[flag] = 'true';
    await assert.rejects(service.admin({ data: { action: 'item_discount_grant', ...params } }), { code: 'unauthenticated' });
    const otherAccounts = [subscriber.uid, employee.uid, ownerRoleWithoutOwnership.uid, 'qa-unrelated'];
    for (const uid of otherAccounts) await assert.rejects(change(uid), { code: 'permission-denied' });
    assert.deepEqual(await change(master), { status: 'enabled', revision: 1 });
    const pause = { transition: 'pause', expectedRevision: 1 };
    for (const uid of otherAccounts) await assert.rejects(change(uid, pause), { code: 'permission-denied' });
    assert.deepEqual(await change(master, pause), { status: 'paused', revision: 2 });
    const pilot = await call(master, 'installations', { businessId: 'adi-festa' });
    assert.equal(pilot.itemDiscountCentralEnabled, false);
    assert.ok(pilot.installations.every(row => row.itemDiscount.allowed === true));
  } finally {
    if (previous === undefined) delete process.env[flag]; else process.env[flag] = previous;
  }
});
