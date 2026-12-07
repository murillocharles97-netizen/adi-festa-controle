'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const lab=require('../performance-lab-helpers.cjs');
const {server,clients,pathname}=require('./batch-sales-local.cjs');

const output=path.resolve(__dirname,'../../qa-artifacts/venda-em-lote');
const dialog='.batch-sales-dialog[open]';
const control=(field,selector='')=>dialog+' [data-field="'+field+'"]'+selector;
const action=(name,selector='')=>dialog+' [data-action="'+name+'"]'+selector;
const pick=(action, key)=>'[data-action="'+action+'"][data-id="'+key+'"]';
const wait=(page,s)=>page.waitForSelector(s,{timeout:12000});
async function click(page,s){await wait(page,s);await page.$eval(s,n=>n.click());}
async function set(page,s,value,type='change'){
  await wait(page,s);
  await page.$eval(s,(n,{value,type})=>{n.value=value;n.dispatchEvent(new Event(type,{bubbles:true}));},{value,type});
}
const frames=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const stats=page=>page.evaluate(()=>{const d=DB.carregar();return{
  sales:d.vendas.map(s=>({id:s.id,op:s.operationId,client:s.clienteId,total:s.valorFinal,status:s.status,method:s.formaPagamento,batch:s.saleBatchId})),
  points:d.progressosCampanha.map(p=>({client:p.clientId,available:p.availablePoints,pending:p.pendingPoints})),
  moves:d.movimentacoesEstoque.length, energetic:d.produtos.find(p=>p.id==='qa-energetico').estoqueAtual,
  lunch:d.produtos.find(p=>p.id==='qa-lanche').estoqueAtual,
};});
async function completed(page,count){
  await page.waitForFunction(({dialog,count})=>document.querySelectorAll(dialog+' [data-status]:is([data-status="confirmed"],[data-status="pending"])').length===count &&
    !document.querySelector(dialog+' [data-batch-status]')?.textContent.includes('Registrando'),{timeout:12000},{dialog,count});
}
async function capture(page,prefix,index,name){
  await frames(page);
  await page.screenshot({path:path.join(output,prefix+'-'+index+'-'+name+'.png')});
}
async function prepare(page){
  await click(page,'[data-open-batch-sales]');
  for(const [id] of clients)await click(page,dialog+' '+pick('add-client',id));
  await click(page,dialog+' [data-product-picker] > summary');
  for (const [key,index] of [['qa-energetico',2],['qa-lanche',3]]) {
    await click(page,dialog+' '+pick('pick-product',key));
    for (const client of clients) if (client[index])
      await set(page,control('quantity','[data-client="'+client[0]+'"][data-product="'+key+'"]'),client[index]);
  }
  assert.match(await page.$eval(dialog+' [data-batch-total]',n=>n.textContent),/90,00/);
}
async function visit(browser,origin,{mobile,theme,partial}){
  const prefix=mobile?'celular':'desktop';
  const ctx=await browser.createBrowserContext();
  const page=await ctx.newPage();
  try {
    await lab.setup(page,{mobile,theme,allowed:[origin],intercept:false});
    page.on('pageerror',error=>console.error(prefix,error.message));
    await page.evaluateOnNewDocument(theme=>localStorage.setItem('veconi-theme',theme),theme);
    await page.goto(origin+pathname,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.visualReady==='vender',{timeout:20000});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{timeout:15000});
    await page.evaluate(flag=>localStorage.setItem('lote-qa-partial',flag?'1':'0'),partial);
    const permissions=await page.evaluate(async()=>{
      const {draft,catalog}=await BatchSales.open();
      const source={...draft,rows:[{clientId:'qa-pablo',items:[{key:'qa-energetico',quantity:1,discount:{type:'amount',value:2}}]}]};
      const denied=BatchSales.preview(source,catalog).rows[0];
      localStorage.setItem('lote-qa-discount','1');
      const enabled=(await BatchSales.open()).catalog;
      localStorage.removeItem('lote-qa-discount');
      const permitted=BatchSales.preview(source,enabled).rows[0];
      const shared={...draft,rows:['qa-pablo','qa-daniel'].map(clientId=>({clientId,items:[{key:'qa-energetico',quantity:3}]}))};
      const shortage=BatchSales.preview(shared,catalog).rows;
      return {denied,permitted,shortage};
    });
    assert.match(permissions.denied.error,/ainda não está autorizado/);
    assert.equal(permissions.permitted.total,10);
    assert.ok(permissions.shortage.every(row=>/Estoque insuficiente/.test(row.error)));
    assert.equal((await stats(page)).sales.length,0);
    await prepare(page);
    await set(page,control('active-product'),'qa-energetico');
    await page.$eval(dialog+' [data-allocation-start]',n=>n.scrollIntoView({block:'start'}));
    await capture(page,prefix,'01','por-produto');
    await click(page,action('layout','[data-id="client"]'));
    await page.$eval(dialog+' [data-allocation-start]',n=>n.scrollIntoView({block:'start'}));
    await capture(page,prefix,'02','por-cliente');

    // Reopen the same origin with Chromium offline after the service worker has control.
    if(partial){
      await click(page,action('close'));
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
      await page.setOfflineMode(true);
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.body.dataset.visualReady==='vender',{timeout:20000});
      await click(page,'[data-open-batch-sales]');
      await page.waitForFunction(()=>document.querySelector('.batch-sales-dialog [data-batch-total]')?.textContent.includes('90,00'));
      assert.equal((await stats(page)).sales.length,0);
      await page.setOfflineMode(false);
    }
    await click(page,action('primary'));
    await wait(page,control('default-payment'));
    for (const [id,payment] of [['qa-pablo','pix'],['qa-daniel','dinheiro'],['qa-natalia','cartao']]) {
      const row=dialog+' [data-review-client="'+id+'"]';
      await page.$eval(row,n=>{n.open=true;});
      await set(page,control('payment','[data-client="'+id+'"]'),payment);
    }
    await page.$$eval(dialog+' [data-review-client]',rows=>rows.forEach(row=>{row.open=row.dataset.reviewClient==='qa-pablo';}));
    await page.$eval(dialog+' [data-batch-scroll]',n=>{n.scrollTop=0;});
    await capture(page,prefix,'03','pagamentos-e-conferencia');
    await page.$eval(action('primary'),n=>{n.click();n.click();});
    await completed(page,partial?3:4);
    let savedBeforeRetry=[];
    if(partial){
      savedBeforeRetry=(await stats(page)).sales;
      assert.equal(savedBeforeRetry.length,3);
      await capture(page,prefix,'04a','falha-parcial');
      await page.evaluate(()=>localStorage.removeItem('lote-qa-partial'));
      await click(page,action('close'));
      await page.waitForFunction(()=>!document.querySelector('.batch-sales-dialog[open]'));
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.body.dataset.visualReady==='vender',{timeout:20000});
      await click(page,'[data-open-batch-sales]');
      await wait(page,control('default-payment'));
      await click(page,action('primary'));
      await completed(page,4);
    }
    const final=await stats(page);
    assert.equal(final.sales.length,4);
    assert.equal(new Set(final.sales.map(s=>s.op)).size,4);
    for(const sale of savedBeforeRetry)assert.deepEqual(final.sales.find(row=>row.op===sale.op),sale);
    assert.equal(new Set(final.sales.map(s=>s.batch)).size,1);
    assert.equal(final.energetic,0);
    assert.equal(final.lunch,2);
    assert.equal(final.moves,6);
    assert.equal(final.sales.reduce((sum,s)=>sum+s.total,0),90);
    assert.equal(final.points.reduce((sum,p)=>sum+p.available,0),66);
    assert.equal(final.points.reduce((sum,p)=>sum+p.pending,0),24);
    await page.$$eval(dialog+' [data-review-client]',rows=>rows.forEach(row=>{row.open=false;}));
    await page.$eval(dialog+' [data-batch-scroll]',n=>n.scrollTop=0);
    await capture(page,prefix,'04','lote-finalizado');
    await click(page,action('close'));
    await page.waitForFunction(()=>!document.querySelector('.batch-sales-dialog[open]'));
    await page.evaluate(()=>Router.ir('historico'));
    await page.waitForFunction(()=>document.querySelectorAll('[data-activity-id]').length===4,{timeout:12000});
    await capture(page,prefix,'05','historico');
    await click(page,'[data-history-toggle-receipts]');
    const checkboxes='[data-history-pick-receipt]';
    await page.waitForFunction(s=>document.querySelectorAll(s).length===4,{timeout:12000},checkboxes);
    await page.$$eval(checkboxes,boxes=>boxes.forEach(n=>n.click()));
    await capture(page,prefix,'06','selecionar-comprovantes');
    await click(page,'[data-history-queue-receipts]');
    await wait(page,'[data-v2-sale-receipts]');
    await page.waitForFunction(()=>document.querySelector('[data-v2-sale-receipts]')?.textContent.includes('Stephanie'));
    await capture(page,prefix,'07','central-de-mensagens');
    const queued=await page.evaluate(()=>Mensagens.saleReceipts.list().then(rows=>rows.map(row=>row.status)));
    assert.deepEqual(queued,Array(4).fill('prepared'));
    return {prefix,final,queued};
  } finally {await ctx.close();}
}

(async()=>{
  fs.mkdirSync(output,{recursive:true});
  const host=server(), origin=await lab.listen(host), browser=await lab.launch();
  try{
    const data=[];
    for(const profile of [{mobile:true,theme:'dark',partial:true},{mobile:false,theme:'light',partial:false}])
      data.push(await visit(browser,origin,profile));
    fs.writeFileSync(path.join(output,'verificacao.json'),JSON.stringify(data,null,2));
    console.log('Capturas e verificações gravadas em '+output);
  } catch(error){
    console.error(error);
    process.exitCode=1;
  } finally {await browser.close();host.close();}
})();
