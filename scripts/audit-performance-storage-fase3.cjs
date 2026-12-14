'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { assetServer, launch, listen, setup, save, metrics, delta } = require('./performance-lab-helpers.cjs');

const ref = process.env.PERF_STORAGE_REF || 'e4384c2';
const runs = Number(process.env.PERF_STORAGE_ROUNDS || 7);
const file = '/js/business-cache.js', fixture = '/tests/perf-storage-fase3.html';
const original = execFileSync('git', ['show', ref + ':' + file.slice(1)], { encoding:'utf8' });
const html = `<!doctype html><meta charset="utf-8"><main id="app" data-route="inicio"></main>
<script>window.DB = {}; window.DeviceManagement = {canAdmin:()=>true};</script>
<script src="/js/performance-monitor.js"></script><script src="/js/local-records.js"></script><script src="${file}"></script>`;
const servers = ['base','candidate'].map(side => assetServer(url =>
  url === fixture ? html : side === 'base' && url === file ? original : null));

async function measure(page, cdp) {
  await page.evaluate(async () => {
    const id = i => 'row-' + i;
    window.fixtureData = {
      config: {nome:'Empresa QA', dashboard:{goal:4}},
      clientes: Array.from({length:2000},(_,i)=>({id:id(i),nome:'Pessoa QA '+i,saldo:0,telefone:'',etiquetas:[],meta:{createdAt:1}})),
      produtos: Array.from({length:2000},(_,i)=>({id:id(i),nome:'Produto QA '+i,preco:5,estoque:20,tags:[],image:{url:'/img.svg',frame:{scale:1,x:0,y:0}}})),
      vendas: Array.from({length:5000},(_,i)=>({id:id(i),total:50,itens:[{produtoId:id(i%2000),quantidade:10,preco:5}]})),
      pagamentos: Array.from({length:1600},(_,i)=>({id:id(i),clienteId:id(i%2000),valor:10,tags:[]})),
      movimentacoesEstoque: Array.from({length:36},(_,i)=>({id:id(i),estoque:10})),
    };
    window.fixtureKey = 'adiFestaDB_v1:qa-business:qa-user:owner';
    await DB.businessCache.open(fixtureKey,[],()=>({}));
    DB.businessCache.stage(fixtureData,fixtureKey);
    await DB.flush();
  });
  const result = {};
  for(const kind of ['unchanged','one','mixed','bulk']){
    const before=await metrics(cdp);
    const row=await page.evaluate(async kind=>{
      const input=fixtureData;
      if(kind==='one') input.produtos[0].estoque=23;
      if(kind==='mixed'){
        input.vendas.push({id:'venda-qa-nova',total:10,itens:[]});
        input.clientes[1].saldo=-10;
        input.produtos[1].estoque=19;
      }
      if(kind==='bulk') for(const product of input.produtos) product.preco+=1;
      VeconiPerformance.start();
      const start=performance.now();
      DB.businessCache.stage(input,fixtureKey);
      const staged=performance.now();
      await DB.flush();
      const durable=performance.now();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const diagnostic=await DB.businessCache.diagnostic();
      VeconiPerformance.stop();
      const series=JSON.parse(VeconiPerformance.exportReport()).series;
      const tasks=window.__lab.long.filter(task=>task.at>=start&&task.at<durable);
      return {total:durable-start,stage:staged-start,commit:durable-staged,
        diff:series['cache.diff:inicio']?.median,tx:series['idb.write:inicio']?.median,
        written:diagnostic.lastCommit?.written??null,revision:diagnostic.revision,
        blocked:tasks.reduce((n,t)=>n+Math.max(0,t.ms-50),0)};
    },kind);
    result[kind]={...row,...delta(before,await metrics(cdp))};
  }
  await page.evaluate(async () => {
    await DB.businessCache.release();
    const persisted=await DB.businessCache.open(fixtureKey,[],()=>({}));
    if(JSON.stringify(persisted.produtos)!==JSON.stringify(fixtureData.produtos)||
       JSON.stringify(persisted.vendas)!==JSON.stringify(fixtureData.vendas)||
       JSON.stringify(persisted.clientes)!==JSON.stringify(fixtureData.clientes))
      throw Error('Conteudo divergente na reabertura');
  });
  return result;
}

async function main() {
  const [base,candidate]=await Promise.all(servers.map(listen)),browser=await launch(),rows=[];
  try {
    for(let run=0;run<runs;run++)for(const side of run%2?['candidate','base']:['base','candidate']){
      const origin=side==='base'?base:candidate,ctx=await browser.createBrowserContext();
      try {
        const page=await ctx.newPage(),errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        const cdp=await setup(page,{mobile:true,theme:'dark',allowed:[origin]});
        await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
        await page.goto(origin+fixture,{waitUntil:'domcontentloaded'});
        const values=await measure(page,cdp);
        assert.deepEqual(errors,[]);
        assert.equal(values.one.written,1);
        assert.equal(values.mixed.written,3);
        assert.equal(values.bulk.written,2000);
        rows.push({side,run,values});
        console.log(JSON.stringify({side,run,ms:Object.fromEntries(Object.entries(values).map(([key,m])=>[key,Math.round(m.total)]))}));
        save('fase3-storage.json',{ref,rows});
      }finally{await ctx.close();}
    }
  }finally{
    await browser.close();
    servers.forEach(server=>{server.closeAllConnections();server.close();});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
