'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {deviceDiscountCapability}=require('../functions/src/services/device-discount-capability');

test('device policy keeps the pilot in legacy mode and requires independent provisioning when enabled',async()=>{
  const key='VECONI_ITEM_DISCOUNT_SCOPE', before=process.env[key];
  process.env[key]='qa-pilot:0,qa-next:3';
  try {
    let enabled=false, calls=0, time=0, offline=false;
    let policy={itemDiscount:{mode:'compatible',scopes:['qa-pilot:0','qa-without-provision:0']},
      operations:{item_discount:{minVersion:'242.17',deadlineAt:null}}};
    const db={doc(path){
      assert.equal(path,'platformVersionPolicy/current');
      return {async get(){calls++;if(offline)throw Error('offline');return {exists:true,data:()=>({policy})};}};
    }};
    const {decide}=deviceDiscountCapability(db,{now:()=>time,enabled:()=>enabled});
    const pilot={businessId:'qa-pilot',generation:0,operationAllowed:true};
    assert.equal((await decide(pilot)).allowed,true);
    assert.equal(calls,0);
    enabled=true;
    const qualified={...pilot,version:'242.17',capabilities:{item_discount:true}};
    const [ok,legacy,next]=await Promise.all([decide(qualified),decide(pilot),
      decide({...qualified,businessId:'qa-next',generation:3})]);
    assert.equal(ok.allowed,true);
    assert.equal(legacy.allowed,false);
    assert.equal(next.reason,'company_unverified');
    assert.equal(calls,1);
    assert.equal((await decide({...qualified,businessId:'qa-without-provision'})).reason,'server_scope_required');
    assert.equal((await decide({...qualified,generation:1})).reason,'server_scope_required');
    assert.equal((await decide({...qualified,operationAllowed:false})).reason,'permission_denied');
    assert.equal((await decide({...qualified,version:'242.16.2'})).reason,'update_required');
    time=60_001;
    offline=true;
    assert.equal((await decide(qualified)).reason,'policy_unavailable');
    offline=false;
    policy={itemDiscount:{mode:'disabled'}};
    assert.equal((await decide(qualified)).reason,'feature_disabled');
  } finally {
    if(before===undefined)delete process.env[key];else process.env[key]=before;
  }
});
