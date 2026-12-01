
'use strict';
const assert=require('node:assert/strict');
const {routeFixture}=require('./audit-performance-runtime-c643cc5.cjs');
const {assetServer,listen,launch,setup}=require('./performance-lab-helpers.cjs');
const route='/tests/qa-general-discount.html';
const fixture=routeFixture.replace('data.campanhas = [];', [
  "for(const [id,nome,preco] of [['qa-line-a','Peça QA',109.8],['qa-line-b','Acessório QA',67.5]])",
  "  data.produtos.push({id,nome,preco,custo:10,estoque:20,estoqueAtual:20,ativo:true});",
  "window.FirebaseCallable=async(name,data)=>{if(name==='commitOperationalSync'&&data.kind==='sync_protocol')return {data:{businessId:data.businessId,workspaceGeneration:data.workspaceGeneration,itemDiscountCreationEnabled:window.__qaItemDiscountEnabled}};throw Error('Offline QA');};",
  "data.campanhas = [];",
].join('\n'));
const server=assetServer(file=>file===route?fixture:null);
const row='#cart [data-cart-line="qa-line-a"]';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function edit(page,selector,value){
  await page.locator(selector).fill(value);
  await page.keyboard.press('Tab');
  await delay(230);
}
async function inspect(page,label,logs){
 const values=await page.evaluate(()=>Object.fromEntries(['discount-value','discount-percent','manual-total'].map(id=>[id,document.getElementById(id).value])));
 logs.push([label,Number(values['manual-total']),values['discount-value'],values['discount-percent']]);
 return Number(values['manual-total']);
}
async function run(browser,base,mobile,theme,scenario){
 const context=await browser.createBrowserContext();
 const logs=[];
 try{
  const page=await context.newPage();
  page.on('dialog',dialog=>dialog.accept().catch(()=>{}));
  await setup(page,{mobile,theme,allowed:[base]});
  await page.evaluateOnNewDocument(({theme,enabled})=>{
    localStorage.setItem('veconi-theme',theme);
    window.__qaItemDiscountEnabled=enabled;
  },{theme,enabled:scenario==='mixed'});
  await page.goto(base+route+'?visual=inicio&volume=small',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.visualReady==='inicio');
  await page.evaluate(()=>Router.ir('vender'));
  await page.waitForFunction(()=>typeof document.querySelector('#open-sale-summary')?.onclick==='function');
  await page.evaluate(()=>{Checkout.selectCatalogProduct('qa-line-a');Checkout.selectCatalogProduct('qa-line-b');});
  await page.$eval('#open-sale-summary',node=>node.click());
  await page.waitForSelector(row,{visible:true});
  const link=mobile?'.mobile-discount-toggle':'#desktop-discount-trigger';
  await page.$eval(link,node=>node.click());
  await page.waitForSelector('#discount-value',{visible:true});
  await inspect(page,'start',logs);
  if(scenario==='mixed'){
    await edit(page,'#discount-value','4');
    const trigger=row+' [data-item-discount-toggle]';
    await page.waitForSelector(trigger);
    await page.$eval(trigger,node=>node.click());
    await page.select('[data-item-discount-editor] select','percent');
    await page.locator('[data-item-discount-editor] input').fill('5');
    await page.$eval('[data-item-discount-apply]',node=>node.click());
    await inspect(page,'individual 5%',logs);
    assert.equal(await page.$eval(row+' [data-item-price]',node=>Number(node.value)),109.8,'editor conserva o preço antes do desconto geral');
  }
  await edit(page,'#discount-value','4');
  assert.equal(await inspect(page,'R$4',logs),scenario==='mixed'?167.81:173.3);
  if(!mobile){
    await page.$eval(row+' .sale-cart-unit-price summary',element=>element.click());
    await edit(page,row+' [data-item-price]','110.00');
    assert.equal(await inspect(page,'edit unit price while fixing general discount',logs),scenario==='mixed'?168:173.5);
    await edit(page,row+' [data-item-price]','109.80');
    assert.equal(await inspect(page,'reset unit price',logs),scenario==='mixed'?167.81:173.3);
  }
  await edit(page,'#discount-value','6.25');
  await inspect(page,'R$6.25',logs);
  await page.$eval(row+' [data-cart-control="plus"]',node=>node.click());
  assert.equal(await inspect(page,'qty+ R$6.25',logs),scenario==='mixed'?269.87:280.85);
  await page.$eval(row+' [data-cart-control="minus"]',node=>node.click());
  await edit(page,'#discount-percent','10');
  assert.equal(await inspect(page,'10%',logs),scenario==='mixed'?154.63:159.57);
  await page.$eval(row+' [data-cart-control="plus"]',node=>node.click());
  assert.equal(await inspect(page,'qty+ 10%',logs),scenario==='mixed'?248.51:258.39);
  await page.$eval(row+' [data-cart-control="minus"]',node=>node.click());
  await page.waitForSelector('#manual-total',{visible:true});
  await edit(page,'#manual-total','160.00');
  assert.equal(await inspect(page,'manual 160',logs),160);
  assert.deepEqual(logs.at(-1).slice(2),['0','0'],'total manual substitui o desconto mostrado');
  await page.$eval(row+' [data-cart-control="plus"]',node=>node.click());
  assert.equal(await inspect(page,'qty+ manual 160',logs),160);
  await page.$eval(row+' [data-cart-control="minus"]',node=>node.click());
  await edit(page,'#discount-percent','0');
  assert.equal(await inspect(page,'remove general',logs),scenario==='mixed'?171.81:177.3);
  if(scenario==='mixed'){
    const trigger=row+' [data-item-discount-toggle]';
    await edit(page,'#discount-value','4');
    await page.evaluate(()=>{
      window.__qaItemDiscountEnabled=false;
      dispatchEvent(new Event('online'));
    });
    await page.waitForSelector('#cart [data-cart-line="qa-line-b"] [data-item-discount-toggle]',{hidden:true});
    await page.$eval(trigger,node=>node.click());
    assert.equal(await page.$('[data-item-discount-apply]'),null,'pausa só permite retirar o desconto');
    await page.$eval('[data-item-discount-remove]',node=>node.click());
    assert.equal(await inspect(page,'remove individual',logs),173.3);
    assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.endsWith(':discount-v2'))),false);

    await page.$eval('#cart [data-cart-line="qa-line-b"] [data-remove]',node=>node.click());
    await page.$eval(row+' [data-remove]',node=>node.click());
    assert.equal(await page.evaluate(()=>Checkout.cartCount()),0);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.visualReady==='inicio');
    await page.evaluate(()=>Router.ir('vender'));
    await page.waitForFunction(()=>typeof document.querySelector('#open-sale-summary')?.onclick==='function');
    assert.equal(await page.evaluate(()=>Checkout.cartCount()),0,'retirar o último item limpa o rascunho antigo');
    await page.evaluate(()=>{Checkout.selectCatalogProduct('qa-line-a');Checkout.selectCatalogProduct('qa-line-b');});
    await page.$eval('#open-sale-summary',node=>node.click());
    await page.waitForSelector(row,{visible:true});
    await page.$eval(link,node=>node.click());
    await page.waitForSelector(trigger);
    await page.$eval(trigger,node=>node.click());
    await page.select('[data-item-discount-editor] select','percent');
    await page.locator('[data-item-discount-editor] input').fill('5');
    await page.$eval('[data-item-discount-apply]',node=>node.click());
  }
  const finalMode=process.env.GENERAL_QA_FINAL||'amount';
  const modes={
    amount:{selector:'#discount-value',input:'4',amount:173.3,mixed:167.81,cents:400},
    percent:{selector:'#discount-percent',input:'10',amount:159.57,mixed:154.63,cents:1718},
    total:{selector:'#manual-total',input:'160.00',amount:160,mixed:160,cents:1181},
  };
  const {selector,input,amount,mixed,cents}=modes[finalMode];
  await edit(page,selector,input);
  const expected=scenario==='mixed'?mixed:amount;
  assert.equal(await inspect(page,'final '+finalMode,logs),expected);
  if(!mobile) await page.locator('#desktop-continue-sale').click();
  const revenueBefore=await page.evaluate(()=>DesktopDashboard.aggregate(DB.carregar(),'today').revenue);
  await page.$eval('#finish-sale',node=>node.click());
  await page.waitForSelector('.sale-receipt-paper',{visible:true});
  const receipt=await page.evaluate(()=>{
    const data=DB.carregar(), sale=data.vendas.at(-1);
    const events=ActivityCenter.events([{type:'sale',entityId:sale.id,status:sale.status,createdAt:sale.data,
      operationId:sale.operationId,summary:{amount:sale.valorFinal,paymentMethod:sale.formaPagamento}}]);
    return {total:sale.valorFinal,discount:sale.descontoTotal,policy:sale.monetaryPolicy||null,
      history:events.find(event=>event.resourceId===sale.id)?.value, revenue:DesktopDashboard.aggregate(data,'today').revenue,
      receipt:document.querySelector('.sale-receipt-paper .total strong').textContent,
      whatsapp:Recibos.buildSaleShareMessage({sale}), generalCents:sale.discountBreakdown?.generalCents,
      itemCents:sale.discountBreakdown?.itemCents, receiptText:document.querySelector('.sale-receipt-paper').innerText};
  });
  const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(expected);
  assert.equal(receipt.total,expected);
  assert.equal(receipt.history,expected);
  assert.equal(Math.round((receipt.revenue-revenueBefore)*100),Math.round(expected*100));
  assert.equal(receipt.receipt,money);
  assert.ok(receipt.whatsapp.includes(money));
  if(scenario==='mixed'){
    assert.equal(receipt.generalCents,cents);
    assert.equal(receipt.itemCents,549);
    for(const message of [receipt.receiptText,receipt.whatsapp]){
      assert.equal((message.match(/Desconto geral/g)||[]).length,1);
      assert.match(message,/R\$\s*171,81/);
    }
  } else {
    assert.equal(Math.round(receipt.discount*100),17730-Math.round(expected*100));
    assert.equal(receipt.policy,'unit4-total-cent-v1');
  }
  console.log(JSON.stringify({mobile,theme,scenario,finalMode,total:receipt.total,policy:receipt.policy}));
 }catch(error){console.log(JSON.stringify({mobile,theme,scenario,logs,error:error.message}));throw error;}
 finally{await context.close();}
}
(async()=>{
 const base=await listen(server),browser=await launch();
 try{
   const requested=process.env.GENERAL_QA_MOBILE;
   const layouts=requested===undefined?[false,true]:[requested==='true'];
   for(const mobile of layouts)for(const scenario of ['alone','mixed'])
     await run(browser,base,mobile,process.env.GENERAL_QA_THEME||'light',scenario);
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
