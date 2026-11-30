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
