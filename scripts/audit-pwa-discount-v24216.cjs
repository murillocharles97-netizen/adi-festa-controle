'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {listen,launch}=require('./performance-lab-helpers.cjs');

const legacyRoot=fs.mkdtempSync(path.join(os.tmpdir(),'veconi-pwa-v24215-'));
const archive=path.join(legacyRoot,'previous.tar');
execFileSync('git',['archive','--format=tar','--output='+archive,'ef1e746']);
execFileSync('tar',['-xf',archive,'-C',legacyRoot]);
const candidateRoot=path.resolve(__dirname,'..');
const styles=new Set(['css/sale-item-discount.css']);
const scripts=new Set(['js/build-info.js','js/utils.js','js/storage.js','js/local-records.js','js/business-cache.js','js/pwa-update.js','js/sale-money.js']);
const publicAssets=['js/checkout.js','js/checkout-mobile.js','js/desktop-sales.js','js/recibos.js','js/terminal-payments.js','js/app.js','js/vendas.js','js/activity-center.js','js/sale-item-discount-ui.js'];
let stage=legacyRoot,disconnected=false;
const references=root=>{
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  return [...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(match=>match[1]);
};
function shell(root){
  const refs=references(root), tags=refs.map(url=>{
    const file=url.split('?')[0];
    return scripts.has(file)?`<script src="./${url}"></script>`:
      styles.has(file)?`<link rel="stylesheet" href="./${url}">`:'';
  }).join('');
  return '<!doctype html><meta charset="utf-8"><title>VECONI QA isolada</title>'+tags+`<script>
    window.qa = (async () => {
      const options={uid:'qa-operator',permissionSignature:'qa-role',workspaceGeneration:2};
      await DB.useBusiness('qa-business',options);
      await PwaUpdate.register();
      return AdiFestaBuild.appVersion;
    })();
  </script>`;
}
const server=http.createServer((request,response)=>{
  if(disconnected)return response.destroy();
  const pathname=new URL(request.url,'http://127.0.0.1').pathname;
  response.setHeader('Cache-Control','no-store');
  if(pathname==='/'||pathname==='/index.html'){
    response.setHeader('Content-Type','text/html; charset=utf-8');
    return response.end(shell(stage));
  }
  const file=path.resolve(stage,'.'+pathname);
  if(!file.startsWith(stage+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return response.writeHead(404).end();
  const mime={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json'};
  response.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');
  fs.createReadStream(file).pipe(response);
});

const snapshot=page=>page.evaluate(async()=>{
  const appVersion=await window.qa;
  const session=await DB.localRecords.read('qa-isolated-session');
  const queue=DB.businessCache.keyValue.getItem('adiFesta:qa-business:qa-operator:qa-role:generation:2:syncQueue');
  return {
    appVersion, creationEnabled:AdiFestaBuild.itemDiscountCreationEnabled===true,
    product:DB.carregar().produtos.find(p=>p.id==='qa-product')?.estoqueAtual,
    parsedQueue:JSON.parse(queue), session:session?.uid, principal:DB.getPrincipal(),
    theme:localStorage.getItem('veconi-theme'),
    draft:JSON.parse(sessionStorage.getItem('veconi:sale-draft:v1:qa-business:qa-space')),
    protectedDraft:JSON.parse(sessionStorage.getItem('veconi:sale-draft:v1:qa-business:qa-space:discount-v2')),
  };
});
const version=()=>new Promise(resolve=>{
  const channel=new MessageChannel();
  channel.port1.onmessage=event=>resolve(event.data);
  navigator.serviceWorker.controller.postMessage('GET_VERSION',[channel.port2]);
});

async function main(){
  const base=await listen(server),browser=await launch();
  try{
    const page=await browser.newPage(),prompts=[];
    page.on('pageerror',error=>console.error(error.message));
    page.on('dialog',dialog=>{prompts.push(dialog.message());void dialog.accept();});
    await page.goto(base,{waitUntil:'domcontentloaded'});
    assert.equal(await page.evaluate(()=>window.qa),'242.15');
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{timeout:45000});
    assert.equal((await page.evaluate(version)).appVersion,'242.15');
    await page.evaluate(async()=>{
      await window.qa;
      DB.alterar(data=>data.produtos.push({id:'qa-product',nome:'Estojo QA',estoqueAtual:17,preco:50}));
      const key='adiFesta:qa-business:qa-operator:qa-role:generation:2:syncQueue';
      const packet={operationId:'qa-preserved-op',status:'pending',payloadVersion:4,syncProtocolVersion:1,
        payload:{eventKind:'sale',writes:[{entityType:'sales',entityId:'qa-sale',data:{valorFinal:50}}]}};
      DB.businessCache.keyValue.setItem(key,JSON.stringify([packet]));
      await DB.localRecords.transaction('readwrite',(store,done)=>{
        store.put({key:'qa-isolated-session',scope:'qa-session',uid:'qa-operator'});done();
      });
      const draftKey='veconi:sale-draft:v1:qa-business:qa-space';
      sessionStorage.setItem(draftKey,JSON.stringify({cart:[{produtoId:'qa-product',quantidade:1}],operationId:'qa-draft-v1'}));
      sessionStorage.setItem(draftKey+':discount-v2',JSON.stringify({cart:[{produtoId:'qa-product',quantidade:2}],operationId:'qa-draft-v2'}));
      localStorage.setItem('veconi-theme','dark');
      await DB.flush();
    });
    const before=await snapshot(page);
    assert.equal(before.product,17);
    assert.equal(before.parsedQueue[0].operationId,'qa-preserved-op');
    assert.equal(before.session,'qa-operator');
    stage=candidateRoot;
    const navigation=page.waitForNavigation({waitUntil:'domcontentloaded',timeout:60000});
    await page.evaluate(async()=>{const registration=await navigator.serviceWorker.ready;await registration.update();});
    await navigation;
    const release=await page.evaluate(version);
    assert.deepEqual(release,{appVersion:'242.16',release:'242',cache:'veconi-v24216-desconto-item-v1'});
    const expected={...before,appVersion:'242.16'};
    assert.deepEqual(await snapshot(page),expected);
    assert.equal(prompts.length,2);

    const refs=references(candidateRoot).filter(file=>[...publicAssets,...scripts,...styles].includes(file.split('?')[0]));
    for(const asset of refs){
      const key=asset.split('?')[0];
      const body=await page.evaluate(async({cache,asset})=>{
        const stored=await (await caches.open(cache)).match(new URL(asset,location.href));
        return stored?stored.text():null;
      },{cache:release.cache,asset});
      assert.equal(body,fs.readFileSync(path.join(candidateRoot,key),'utf8'),asset);
    }
    disconnected=true;
    await page.reload({waitUntil:'domcontentloaded'});
    assert.deepEqual(await snapshot(page),expected);
    console.log(JSON.stringify({from:'242.15',to:release.appVersion,cache:release.cache,
      assets:refs.length,upgradePrompts:prompts.length,offlineReload:true,queueUnchanged:true,sessionMarkerUnchanged:true,draftsUnchanged:true}));
  }finally{await browser.close();server.close();}
}
main().catch(error=>{console.error(error);server.close();process.exitCode=1;});
