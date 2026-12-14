'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeRouting,routingApplies,accountAllows,methodKeyFor}=require('../src/services/income-routing');

test('income routing stays off without an explicit, server-written cut-off',()=>{
  assert.equal(normalizeRouting(undefined),null);
  assert.equal(routingApplies(normalizeRouting({enabled:true}),{},'2026-12-14T12:00:00.000Z'),false);
  assert.equal(routingApplies(normalizeRouting({enabled:false,effectiveAt:'2026-12-01T00:00:00.000Z'}),{},'2026-12-14T12:00:00.000Z'),false);
});
test('income routing applies only to operations at or after the cut-off; retroactive sales use the registration instant',()=>{
  const r=normalizeRouting({enabled:true,effectiveAt:'2026-12-14T12:00:00.000Z',byMethod:{cash:{accountId:'cofre'},bogus:{accountId:'x'}}});
  assert.deepEqual(Object.keys(r.byMethod),['cash','pix','debit_card','credit_card','transfer','other']);
  assert.equal(r.byMethod.cash.accountId,'cofre');
  assert.equal(routingApplies(r,{},'2026-12-14T11:59:59.999Z'),false);
  assert.equal(routingApplies(r,{},'2026-12-14T12:00:00.000Z'),true);
  assert.equal(routingApplies(r,{recordingMode:'prior_sale',registeredAt:'2026-12-14T13:00:00.000Z'},'2026-12-01T10:00:00.000Z'),true);
  assert.equal(routingApplies(r,{recordingMode:'prior_sale',registeredAt:'2026-12-14T11:00:00.000Z'},'2026-12-14T13:00:00.000Z'),false);
});
test('income routing maps instruments to method keys and checks account access like the projector',()=>{
  assert.equal(methodKeyFor('cash',{kind:'cash'}),'cash');
  assert.equal(methodKeyFor('card',{kind:'card',cardKind:'debit'}),'debit_card');
  assert.equal(methodKeyFor('card',{kind:'card',cardKind:'unknown'}),'other');
  assert.equal(methodKeyFor('transfer',null),'transfer');
  const space={id:'s1',ownerUid:'u1'};
  assert.equal(accountAllows({ownerUid:'u1',accessMode:'single_space',defaultFinancialSpaceId:'s1'},'s1',space),true);
  assert.equal(accountAllows({ownerUid:'u1',active:false,accessMode:'all_spaces'},'s1',space),false);
  assert.equal(accountAllows({ownerUid:'u2',accessMode:'all_spaces'},'s1',space),false);
  assert.equal(accountAllows({ownerUid:'u1',accessMode:'selected_spaces',allowedFinancialSpaceIds:['s2']},'s2',space),false);
});
