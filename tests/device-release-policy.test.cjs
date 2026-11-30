'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  normalizePolicy, normalizeVersion, compareVersions, normalizeCapabilities,
  evaluateUpdate, featureDecision, classifyDevice,
} = require('../functions/src/services/device-release-policy');

const deadline = '2026-12-01T13:00:00.000Z';
const now = Date.parse(deadline);
const grant = {
  businessId: 'qa-business', generation: 2, version: '242.17',
  existingAllowed: true, operationAllowed: true, compatibleCompany: true,
  capabilities: {item_discount: true}, now,
};

test('numeric version comparison keeps releases and patches ordered', () => {
  assert.equal(normalizeVersion('176'), '176');
  assert.equal(normalizeVersion('242.16.2'), '242.16.2');
  for (const invalid of ['v242.17', '242.017', '242.-1', '242.17.1.1', 242, ''])
    assert.equal(normalizeVersion(invalid), null);
  assert.equal(compareVersions('242.16.2', '242.17'), -1);
  assert.equal(compareVersions('242.18', '242.9.9'), 1);
  assert.equal(compareVersions('242', '242.0.0'), 0);
  assert.equal(compareVersions(null, '242.17'), null);
});

test('policy defaults apply no minimum and strict administrative input rejects invalid settings', () => {
  assert.deepEqual(normalizePolicy(), {
    targetVersion: null, updateMode: 'optional', updateAudience: 'selected', updateScopes: [],
    operations: {}, itemDiscount: {mode: 'inherit', scopes: []},
  });
  for (const raw of [
    {targetVersion: 'future'}, {updateMode: 'force-reload'},
    {operations: {item_discount: {minVersion: '242.x'}}},
    {operations: {item_discount: {minVersion: '242.17', deadlineAt: '2026-11-31T13:00:00Z'}}},
    {operations: {other: {minVersion: '242.17'}}},
    {itemDiscount: {mode: 'unexpected'}},
    {itemDiscount: {mode: 'selected', scopes: ['qa-business:*']}},
    {itemDiscount: {scopes: ['qa-business:9007199254740992']}},
  ]) assert.throws(() => normalizePolicy(raw, {strict: true}), RangeError);
  const valid = normalizePolicy({
    operations: {item_discount: {minVersion: '242.17', deadlineAt: '2026-12-01T13:00:00Z'}},
    itemDiscount: {mode: 'selected', scopes: ['qa-business:2','qa-business:2','qa-other:0']},
  }, {strict: true});
  assert.equal(valid.operations.item_discount.deadlineAt, deadline);
  assert.deepEqual(valid.itemDiscount.scopes, ['qa-business:2','qa-other:0']);
  assert.deepEqual(normalizeCapabilities({item_discount: true, device_management: 1, other: true}),
    {item_discount: true, device_management: false});
});

test('upgrade mode and minimum requirement are evaluated independently of pending operations', () => {
  const policy = normalizePolicy({
    targetVersion: '242.17', updateMode: 'automatic',
    operations: {item_discount: {minVersion: '242.17', deadlineAt: deadline}},
  });
  const before = evaluateUpdate(policy, '242.16.2', now - 1);
  assert.equal(before.mode, 'automatic');
  assert.equal(before.status, 'available');
  assert.equal(before.operations.item_discount.status, 'grace');
  assert.equal(evaluateUpdate(policy, '242.16.2', now).operations.item_discount.status, 'required');
  assert.equal(evaluateUpdate(policy, '242.17.1', now).operations.item_discount.status, 'supported');
  assert.equal(evaluateUpdate(policy, '242.17', now).status, 'current');
  assert.equal(evaluateUpdate(policy, null, now).operations.item_discount.status, 'unknown');
  assert.equal(evaluateUpdate(normalizePolicy(), '242.17', now).status, 'unknown');
  assert.equal(evaluateUpdate(normalizePolicy({updateMode:'required'}), '242.17', now).mode, 'required');
});

test('installation coverage distinguishes active, inactive and unknown reports', () => {
  const options = {targetVersion: '242.17', now, inactiveAfterMs: 60_000};
  const device = {version: '242.17', lastSeenAt: {toMillis: () => now - 500}};
  assert.equal(classifyDevice(device, options), 'updated');
  assert.equal(classifyDevice({...device, version: '242.16.2'}, options), 'outdated');
  assert.equal(classifyDevice({...device, lastSeenAt: now - 60_000}, options), 'inactive');
  assert.equal(classifyDevice({...device, lastSeenAt: now + 1}, options), 'unknown');
  assert.equal(classifyDevice({lastSeenAt: now - 500}, options), 'unknown');
  assert.equal(classifyDevice(device, {...options, targetVersion: null}), 'unknown');
  assert.equal(classifyDevice({version: '242.17'}, options), 'unknown');
});

test('feature modes only narrow server provisioning and respect exact company generation', () => {
  const decision = (mode, changes = {}) => featureDecision(normalizePolicy({
    itemDiscount: {mode, scopes: ['qa-business:2']},
  }), {...grant, ...changes});
  assert.equal(decision('inherit', {version: null, capabilities: null}).allowed, true);
  assert.equal(decision('disabled').reason, 'feature_disabled');
  for (const mode of ['pilot', 'selected']) {
    assert.equal(decision(mode).allowed, true);
    assert.equal(decision(mode, {generation: 1}).reason, 'outside_selected_scope');
    assert.equal(decision(mode, {businessId: 'qa-other'}).reason, 'outside_selected_scope');
    assert.equal(decision(mode, {capabilities: {item_discount: false}}).reason, 'compatibility_unconfirmed');
  }
  for (const mode of ['inherit', 'pilot', 'selected', 'compatible', 'general']) {
    assert.equal(decision(mode, {existingAllowed: false}).reason, 'server_scope_required');
    assert.equal(decision(mode, {operationAllowed: false}).reason, 'permission_denied');
  }
  for (const mode of ['compatible', 'general']) {
    assert.equal(decision(mode).allowed, true);
    assert.equal(decision(mode, {compatibleCompany: false}).reason, 'company_unverified');
  }
});

test('minimum blocks new feature negotiation after its deadline but never assumes an unknown build', () => {
  const policy = normalizePolicy({operations: {item_discount: {minVersion: '242.17', deadlineAt: deadline}}});
  assert.equal(featureDecision(policy, {...grant, version: '242.16.2', now: now - 1}).allowed, true);
  assert.equal(featureDecision(policy, {...grant, version: '242.16.2'}).reason, 'update_required');
  assert.equal(featureDecision(policy, {...grant, version: null}).reason, 'compatibility_unconfirmed');
  assert.equal(featureDecision(policy, grant).allowed, true);
});
