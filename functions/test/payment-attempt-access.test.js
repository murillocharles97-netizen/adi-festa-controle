'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {computeAccess,attemptAccess,pendingSubscription}=require('../src/services/subscription-service');
const {pendingPixSubscription,pendingManualSubscription}=require('../src/services/pix-billing-service');
const {checkInterval,isDue,manualPaymentReconciliation}=require('../src/services/manual-payment-reconciliation-service');
const now='2026-12-17T12:00:00.000Z',past='2026-12-16T12:30:00.000Z',future='2026-12-19T12:30:00.000Z',later='2027-01-10T12:00:00.000Z';
const data={planId:'premium',billingCycle:'monthly',operationId:'operation-attempt-0001',providerOrderId:'order_1'};
const builders={
  pix:s=>pendingPixSubscription(s,data,now),
  'monthly card':s=>pendingManualSubscription(s,{...data,paymentMethodType:'card_monthly'},now),
  'automatic card':s=>pendingSubscription({existing:s,plan:{id:'premium'},provider:{id:'sub_1',status:'pending'},now}),
};
const paid={planId:'essential',catalogVersion:2,legacyPlan:false,hasPaidSubscription:true,status:'active',subscriptionStatus:'active',billingStrategy:'guest_pix_manual'};
const withAccess={
  'paid period still running':{...paid,currentPeriodEnd:later,expiresAt:later},
  'administrative tolerance after the due date':{...paid,currentPeriodEnd:past,nextBillingDate:past,expiresAt:future},
  'due date passed, daily job not run yet':{...paid,currentPeriodEnd:past,expiresAt:past},
  'grace period':{...paid,status:'grace_period',subscriptionStatus:'grace_period',currentPeriodEnd:past,expiresAt:future},
  'valid trial':{planId:'trial',status:'trialing',subscriptionStatus:'trialing',trialEndsAt:future},
};
const withoutAccess={
  expired:{...paid,status:'expired',subscriptionStatus:'active',currentPeriodEnd:past,expiresAt:past},
  canceled:{...paid,status:'cancelled',currentPeriodEnd:past},
  'finished trial':{planId:'trial',status:'trialing',trialEndsAt:past},
  'new company':{},
};
for(const [method,build] of Object.entries(builders)){
  for(const [name,subscription] of Object.entries(withAccess))test(`${method}: starting a payment keeps the access of ${name}`,()=>{
    const before=structuredClone(subscription),next=build(subscription);
    assert.equal(computeAccess(subscription,new Date(now)).canMutate,true);
    assert.equal(computeAccess(next,new Date(now)).canMutate,true);
    for(const key of ['status','planId','currentPeriodEnd','expiresAt','nextBillingDate','trialEndsAt'])assert.equal(next[key],before[key],key);
    assert.equal(next.pendingPlanId,'premium');assert.equal(next.statusBeforeAttempt,undefined);
    assert.deepEqual(subscription,before,'the stored subscription is not mutated');
  });
  for(const [name,subscription] of Object.entries(withoutAccess))test(`${method}: starting a payment gives no access to ${name}`,()=>{
    assert.equal(computeAccess(subscription,new Date(now)).canMutate,false);
    assert.equal(computeAccess(build(subscription),new Date(now)).canMutate,false);
  });
}
test('a manual attempt remembers the real status of a company without access',()=>{
  const first=builders.pix(withoutAccess.expired);assert.equal(first.status,'payment_pending');assert.equal(first.statusBeforeAttempt,'expired');
  assert.equal(builders.pix(first).statusBeforeAttempt,'expired','a second attempt keeps the original status');
});
test('attemptAccess never turns a missing entitlement into access',()=>{
  for(const status of ['payment_pending','pending','past_due','paused','inactive','expired',''])assert.equal(attemptAccess({...paid,status,subscriptionStatus:'active'},now).granted,status==='',status||'(legacy alias only)');
});
test('reconciliation leaves the first minutes to the webhook and slows down for abandoned orders',()=>{
  const minute=60000,hour=60*minute,at=Date.parse(now),index=(age,last)=>({createdAt:new Date(at-age).toISOString(),...(last==null?{}:{lastReconciledAt:new Date(at-last).toISOString()})});
  assert.equal(checkInterval(minute),null);assert.equal(isDue(index(minute),at),false);
  assert.equal(isDue(index(10*minute,10*minute),at),true);
  assert.equal(isDue(index(5*hour,10*minute),at),false);assert.equal(isDue(index(5*hour,31*minute),at),true);
  assert.equal(isDue(index(72*hour,hour),at),false);assert.equal(isDue(index(72*hour,7*hour),at),true);
  assert.equal(isDue(index(9*24*hour),at),true);
  assert.equal(isDue(index(11*24*hour),at),false,'an old order waits for a person');assert.equal(isDue({},at),false,'without a trustworthy date nothing is settled alone');
});
test('one failing order does not stop the others and is retried later without any business write',async()=>{
  const at=Date.parse(now),writes=[],applied=[],logs=[],created=new Date(at-600000).toISOString();
  const row=id=>({id,data:()=>({businessId:'biz_'+id,createdAt:created}),ref:{set:async patch=>writes.push({id,...patch})}});
  const query={where:()=>query,limit:()=>query,get:async()=>({size:3,docs:[row('a'),row('b'),row('c')]})};
  const result=await manualPaymentReconciliation({collection:()=>query},{now:()=>at,logger:{warn:(m,d)=>logs.push([m,d]),error:(m,d)=>logs.push([m,d])},
    provider:{getOrder:async id=>{if(id==='a')throw Object.assign(Error('network'),{code:'mercado-pago-network-error'});return{id:id==='c'?'other':id}}},
    billing:{applyOrder:async(order,options)=>{applied.push([order.id,options.source]);return{businessId:'biz_b',status:'payment_approved'}}}}).run();
  assert.deepEqual(applied,[['b','scheduled_reconciliation']]);
  assert.deepEqual({checked:result.checked,approved:result.approved,failed:result.failed},{checked:3,approved:1,failed:2});
  assert.deepEqual(writes.map(w=>w.lastReconciliationError),['mercado-pago-network-error',null,'provider-order-mismatch']);
  assert.ok(logs.some(([m])=>m==='[BILLING_LOST_WEBHOOK_RECOVERED]'));
});
