'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const ref = process.env.PERF2_REF || '038d5bc';
const files = ['js/firebase/sync.js', 'js/firebase/usage-monitor.js'];
const sources = {
  base: files.map(file => execFileSync('git', ['show', ref + ':' + file], {encoding:'utf8'})),
  candidate: files.map(file => readFileSync(file, 'utf8')),
};
const extract = (text, first, last) => text.slice(text.indexOf(first), text.indexOf(last));
function fixture([sync, usage], rows) {
  let snapshot, reads = 0;
  const queue = JSON.stringify(rows);
  const window = {};
  const state = { userProfile: {}, syncFailureHistory: [], sessionTrace: [], cloudCounts: {}, cloudFinancial: {} };
  const sandbox = {
    window, state, auth: {}, localStorage:{getItem:()=>null}, location:{hostname:'test.invalid'}, structuredClone,
    readQueueStrict:()=>{reads++;return JSON.parse(queue);},
    classifyQueueOperation:item=>({category:item.status,sendable:item.status==='pending'}),
    needsQueuedReceipt:()=>false, saleIntegrityDiagnostics:()=>({count:0}), paymentIntegrityDiagnostics:()=>({count:0}),
    localSummary:()=>({clientes:2000,produtos:1200,vendas:8000,pagamentos:500,fiado:0}), queueDiagnostics:()=>[],
    PROJECT_ID:'demo-perf2', cloudPaused:false, autoTimer:0, quickTimer:0, currentPath:'', lastErrorCode:'', lastError:'',
    deviceId:()=>null, subscribers:[value=>snapshot=value], CustomEvent, dispatchEvent:()=>{},
  };
  vm.createContext(sandbox);
  vm.runInContext('const {usageSnapshot,usageCounters,recordFirestoreOperation}=(()=>{'+usage.replace(/^export /gm,'') +
    '\nreturn {usageSnapshot,recordFirestoreOperation'+(usage.includes('function usageCounters(')?',usageCounters':'')+'};})();\n' +
    extract(sync,'function queueStateFields(', 'const knownOrphanKey') +
    extract(sync,'const diagnostic = ', 'function retireResolvedQueueFailure(') +
    '\nthis.run=()=>emit({status:"syncing"}); this.seed=()=>{for(let i=0;i<250;i++) recordFirestoreOperation("read",{documents:1,durationMs:120});};',sandbox);
  sandbox.seed();
  return { run:sandbox.run, read:()=>reads, snapshot:()=>JSON.parse(JSON.stringify(snapshot)) };
}
const groups = ['pending','quarantined','error','processing','resolved','archived','preparing','manual_review'];
const percentile = (values, p) => values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
for (const size of [0, 80]) {
  const rows=Array.from({length:size},(_,i)=>({status:groups[i%groups.length],payload:{writes:[]}}));
  const labs=Object.fromEntries(Object.entries(sources).map(([key,value])=>[key,fixture(value,rows)]));
  labs.base.run();
  labs.candidate.run();
  assert.deepEqual(labs.candidate.snapshot(),labs.base.snapshot());
  assert.equal(labs.base.read(),2);
  assert.equal(labs.candidate.read(),1);
  const times={base:[],candidate:[]};
  for(let run=0;run<25;run++)for(const side of run%2?['candidate','base']:['base','candidate']){
    const start=performance.now();
    for(let sample=0;sample<60;sample++)labs[side].run();
    times[side].push((performance.now()-start)/60);
  }
  for(const [side, values] of Object.entries(times))
    console.log(JSON.stringify({queue:size,side,queueReads:side==='base'?2:1,p50:+percentile(values,.5).toFixed(4),p95:+percentile(values,.95).toFixed(4)}));
}
