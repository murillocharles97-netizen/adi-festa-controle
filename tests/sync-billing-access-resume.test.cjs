'use strict';
// The access of the company can end or return while the app is open. Runs the REAL
// queue code of js/firebase/sync.js against an idempotent fake server.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {queueRuntime,fakeServer,packet,section}=require('./helpers/sync-queue-runtime.cjs');
const store=(...rows)=>new Map([['qa-owner:qa-shop',JSON.stringify(rows)]]);
const sent=h=>h.calls.filter(call=>call.name==='commitOperationalSync').map(call=>call.request.item.operationId);
function setup(rows,{readOnly=false,server=fakeServer()}={}){
  const h=queueRuntime(store(...rows),{server});
  h.context.readOnlyMode=readOnly;h.scheduled=0;
  h.context.scheduleImmediate=()=>{h.scheduled++;h.pass=h.context.processSyncQueue();};
  vm.runInContext(section('function followBillingAccess(',"addEventListener('business-context-changed',event=>followBillingAccess"),h.context);
  h.server=server;
  h.follow=(readOnlyNow,extra={})=>h.context.followBillingAccess({businessId:'qa-shop',userProfile:{uid:'qa-owner'},loading:false,error:null,access:{readOnly:readOnlyNow},...extra});
  return h;
}
test('payment confirmed with the app open: the queue resumes by itself and sends each operation once',async()=>{
  const sale=packet('sale-1'),payment=packet('payment-1',{entityType:'payments'}),h=setup([sale,payment],{readOnly:true});
  await h.run();assert.deepEqual(sent(h),[]);assert.equal(h.queue().length,2,'nothing is lost while read-only');
  h.follow(false);await h.pass;
  assert.deepEqual(sent(h),['sale-1','payment-1']);assert.deepEqual(h.queue(),[]);
  h.follow(false);h.follow(false);assert.equal(h.scheduled,1,'repeated notifications do not send again');
  assert.equal(h.server.effects.length,2);
});
test('access ends with the app open: pending work waits untouched instead of being refused',async()=>{
  const rows=[packet('sale-1'),packet('sale-2')],h=setup(rows);
  h.follow(true);await h.run();
  assert.deepEqual(sent(h),[]);assert.deepEqual(h.queue(),rows,'same IDs, same content, no attempt spent');
  h.follow(false);await h.pass;assert.deepEqual(sent(h),['sale-1','sale-2']);assert.equal(h.server.effects.length,2);
});
test('access ends in the middle of a pass: the remaining operations stay queued',async()=>{
  const base=fakeServer(),h=setup([packet('sale-1'),packet('sale-2'),packet('sale-3')],{server:async(...args)=>{const result=await base(...args);h.follow(true);return result;}});
  await h.run();assert.deepEqual(sent(h),['sale-1']);assert.deepEqual(h.queue().map(x=>x.operationId),['sale-2','sale-3']);assert.ok(h.queue().every(x=>x.status==='pending'));
});
test('a lost reply before the access ended is checked by its receipt and never applied twice',async()=>{
  const h=setup([packet('sale-1')]);h.server.loseNextResponses(1);await h.run();assert.equal(h.queue().length,1);
  h.follow(true);await h.run();h.follow(false);await h.pass;while(h.queue().length)await h.advance();
  assert.deepEqual(h.server.effects,['sales:sale-1:sale-1']);
});
test('operations held for review are not resent when the access returns',async()=>{
  const held=packet('sale-held',{extra:{status:'error',attempts:1,requiresManualReview:true,lastErrorCode:'sale_recovery_review_required'}}),h=setup([held],{readOnly:true});
  h.follow(false);await h.pass;assert.deepEqual(sent(h),[]);assert.equal(h.queue()[0].status,'error');
});
test('another company, another person, a loading or a failed context never changes the queue',()=>{
  const h=setup([packet('sale-1')],{readOnly:true});
  for(const extra of [{businessId:'qa-other'},{userProfile:{uid:'qa-other'}},{userProfile:null},{loading:true},{error:'x'},{access:null}])h.follow(false,extra);
  h.context.currentUser=null;h.follow(false);assert.equal(h.context.readOnlyMode,true);assert.equal(h.scheduled,0);
});
