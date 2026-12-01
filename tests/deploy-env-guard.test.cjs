
'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { FUNCTIONS, CENTRAL, planEnvironment, revisionRecord, fingerprint, verifyDeployment } =
  require('../scripts/deploy-env-guard.cjs');

test('preserve and enable-central keep all environment values for each of the three Functions', () => {
  const tracked = { SHARED_CONFIG: 'qa' };
  for (const [index, name] of FUNCTIONS.entries()) {
    const deployed = {
      ...tracked, FIREBASE_CONFIG: 'auto-managed',
      VECONI_ITEM_DISCOUNT_SCOPE: 'qa-company:0', VECONI_ACCOUNT_NATIVE_SCOPE: 'qa-company:0',
      VECONI_DEVICE_POLICIES_ENABLED: 'false', QA_UNRELATED: name + '=' + index,
    };
    const custom = { ...deployed };
    delete custom.FIREBASE_CONFIG;
    assert.deepEqual(planEnvironment({ deployed, tracked, phase:'preserve' }).expected, custom);
    const active = planEnvironment({ deployed, tracked, phase:'enable-central' });
    assert.deepEqual(active.expected, { ...custom, [CENTRAL]:'true' });
    assert.equal(active.overlay[CENTRAL], 'true');
    assert.equal(active.overlay.QA_UNRELATED, deployed.QA_UNRELATED);
    assert.equal(Object.hasOwn(active.expected, 'VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE'), false);
    assert.deepEqual(planEnvironment({ deployed:active.expected, tracked, phase:'preserve' }), active);
  }
  assert.throws(() => planEnvironment({ deployed:{}, tracked, phase:'preserve' }), /diverge/);
  assert.throws(() => planEnvironment({ deployed:{}, tracked:{[CENTRAL]:'true'}, phase:'preserve' }), /fora/);
});

test('guard validates the target revision, preserved environment and traffic in three selective stages', () => {
  let live = Object.fromEntries(FUNCTIONS.map((name,index) => [name, {
    env:{ QA_DIFFERENT_PER_FUNCTION:String(index), [CENTRAL]:'false' },
    config:'configuration-' + index, state:'ACTIVE', latestTraffic:true,
    updateTime:'before', revision:'revision-before-' + index,
  }]));
  for (const [index,target] of FUNCTIONS.entries()) {
    const base = live[target];
    const { expected } = planEnvironment({ deployed:base.env, tracked:{}, phase:'enable-central' });
    const saved = {
      target, expected:fingerprint(expected),
      before:Object.fromEntries(FUNCTIONS.map(name => [name,revisionRecord(live[name])])),
    };
    const after = { ...base, env:expected, updateTime:'after', revision:'revision-after-' + index };
    const updated = { ...live, [target]:after };
    assert.equal(verifyDeployment(saved, updated), true);
    assert.equal(verifyDeployment(saved, { ...updated, [target]:{...after,env:base.env} }), false);
    assert.equal(verifyDeployment(saved, { ...updated, [target]:{...after,config:'changed'} }), false);
    assert.equal(verifyDeployment(saved, { ...updated, [target]:{...after,latestTraffic:false} }), false);
    const other = FUNCTIONS.find(name=>name!==target);
    assert.equal(verifyDeployment(saved, {
      ...updated, [other]:{...updated[other],env:{ ...updated[other].env,[CENTRAL]:'unexpected' }},
    }), false);
    live = updated;
  }
  assert.ok(FUNCTIONS.every(name=>live[name].env[CENTRAL]==='true'));
});
