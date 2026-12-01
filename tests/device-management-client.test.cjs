'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const src=fs.readFileSync('js/device-management.js','utf8');

test('heartbeat waits for identity, reuses the installation and discards a reply from a prior session',async()=>{
  const events=new Map(), timers=new Map(), calls=[], policies=[];
  let cursor=0, origin, reply;
  const ctx={
    Date, Event:class {constructor(type){this.type=type;}},
    console, navigator:{onLine:true}, document:{hidden:false,addEventListener(){},querySelector:()=>null},
    matchMedia:()=>({matches:true}), SyncFirebase:{getInstallationId:()=> 'qa-installation-existing'},
    setTimeout:callback=>{timers.set(++cursor,callback);return cursor;},clearTimeout:id=>timers.delete(id),
    addEventListener:(type,callback)=>{events.set(type,[...(events.get(type)||[]),callback]);},
    dispatchEvent:event=>events.get(event.type)?.forEach(fn=>fn(event)),
    WorkspaceRuntime:{capture(){if(!origin)throw Error('waiting');return origin;}},
    AdiFestaBuild:{appVersion:'242.17',itemDiscountCreationEnabled:true},
    PwaUpdate:{setPolicy:value=>policies.push(value),getState:()=> 'current'},
    FirebaseSession:{user:{uid:'qa-user'}},FirebaseCallable:(name,data)=>{
      calls.push({name,data});
      return new Promise(resolve=>{reply=resolve;});
    },
  };
  ctx.window=ctx;
  vm.runInNewContext(src,ctx);
  async function runTimer(){
    const first=timers.entries().next().value;
    if(first){timers.delete(first[0]);first[1]();}
    await new Promise(setImmediate);
  }
  ctx.dispatchEvent({type:'online'});
  await runTimer();
  assert.equal(calls.length,0);
  origin={uid:'qa-user',businessId:'qa-company',workspaceGeneration:2};
  ctx.dispatchEvent({type:'firebase-auth-ready'});
  await runTimer();
  assert.equal(calls[0].name,'reportDeviceVersion');
  assert.equal(calls[0].data.installationId,'qa-installation-existing');
  assert.equal(calls[0].data.appVersion,'242.17');
  assert.equal(calls[0].data.deviceType,'mobile');
  ctx.dispatchEvent({type:'online'});
  await runTimer();
  assert.equal(calls.length,1);
  origin=null;
  ctx.dispatchEvent({type:'firebase-session-cleared'});
  reply({data:{businessId:'qa-company',workspaceGeneration:2,update:{mode:'automatic'},nextReportMs:60000}});
  await new Promise(setImmediate);
  assert.deepEqual(policies,[null]);
});

test('the heartbeat explains discount availability and ignores a reply older than checkout verification',async()=>{
  const fields=new Map(), listeners=new Map();
  const node=key=>{if(!fields.has(key))fields.set(key,{});return fields.get(key);};
  const scope={uid:'qa-user',businessId:'qa-company',workspaceGeneration:0};
  let timer, resolveReport;
  const ctx={
    Date, Event:class {constructor(type){this.type=type;}},
    navigator:{onLine:true}, document:{hidden:false,addEventListener(){},querySelector:()=>({querySelector:node})},
    matchMedia:()=>({matches:false}), SyncFirebase:{getInstallationId:()=> 'qa-device-installation'},
    setTimeout:callback=>{timer=callback;return 1;},clearTimeout:()=>{timer=null;},
    addEventListener:(type,callback)=>listeners.set(type,[...(listeners.get(type)||[]),callback]),
    dispatchEvent:event=>listeners.get(event.type)?.forEach(fn=>fn(event)),
    WorkspaceRuntime:{capture:()=>scope}, FirebaseSession:{user:{uid:scope.uid}},
    AdiFestaBuild:{appVersion:'242.18.1',itemDiscountCreationEnabled:true},
    FirebaseCallable:()=>new Promise(resolve=>{resolveReport=resolve;}),
  };
  ctx.window=ctx;
  vm.runInNewContext(src,ctx);
  const response=(enabled,reason)=>({data:{businessId:scope.businessId,workspaceGeneration:0,
    itemDiscountCreationEnabled:enabled,itemDiscountAvailabilityReason:reason}});
  ctx.dispatchEvent({type:'firebase-auth-ready'});
  timer();
  await new Promise(setImmediate);
  resolveReport(response(false,'feature_disabled'));
  await new Promise(setImmediate);
  const reason=node('[data-device-feature-reason]');
  assert.match(reason.textContent,/pausado/);
  ctx.dispatchEvent({type:'firebase-session-cleared'});
  assert.equal(reason.hidden,true);
  ctx.dispatchEvent({type:'firebase-auth-ready'});
  timer();
  await new Promise(setImmediate);
  ctx.DeviceManagement.setDiscountReason('enabled');
  resolveReport(response(false,'feature_disabled'));
  await new Promise(setImmediate);
  assert.equal(reason.hidden,true);
});
