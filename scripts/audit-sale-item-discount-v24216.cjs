'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {routeFixture} = require('./audit-performance-runtime-c643cc5.cjs');
const {assetServer, listen, launch, setup, out} = require('./performance-lab-helpers.cjs');

const urlPath = '/tests/sale-item-discount-shop.html';
const fixture = routeFixture.replace('data.campanhas = [];', `
  for (const [id, nome, preco, custo] of [
    ["qa-item-a", "Caneca azul", 50, 20],
    ["qa-item-b", "Estojo de lona", 35, 12],
  ]) {
    if (id === 'qa-item-b' && sessionStorage.getItem('qa-hide-product')) continue;
    data.produtos.push({id, nome, preco, custo, estoque: 20, estoqueAtual: 20, ativo: true});
  }
  window.FirebaseCallable = async (name, data) => {
    if (name === 'commitOperationalSync' && data.kind === 'sync_protocol') return {data:{
      businessId:data.businessId, workspaceGeneration:data.workspaceGeneration, itemDiscountCreationEnabled:true,
    }};
    throw Error('Rede bloqueada no laboratório');
  };
  data.campanhas = [];
`);
const enabledBuild=fs.readFileSync(path.join(__dirname,'../js/build-info.js'),'utf8')
  .replace('itemDiscountCreationEnabled: false','itemDiscountCreationEnabled: true');
const server = assetServer(file => file === urlPath ? fixture : file === '/js/build-info.js' ? enabledBuild : null);
const legacyReceipt=execFileSync('git',['show','ef1e746:js/recibos.js'],{encoding:'utf8'});

async function setInput(page, selector, value, event = 'change') {
  await page.$eval(selector, (node, {value,event}) => {
    node.value = value;
    node.dispatchEvent(new Event(event,{bubbles:true}));
  }, {value,event});
}
const row = id => `#cart [data-cart-line="${id}"]`;
const editor = '[data-item-discount-editor]';
const total = page => page.$eval('#manual-total', node => Number(node.value));

async function checkCardLayout(page,id) {
  const layout = await page.$eval(row(id), card => {
    const rect = selector => card.querySelector(selector).getBoundingClientRect();
    const photo=rect('.sale-cart-photo'), name=rect('.sale-cart-name'), quantity=rect('.sale-cart-stepper'),
      discount=rect('[data-item-discount-toggle]'), remove=rect('[data-remove]');
    return {
      columns:photo.right<=name.left && name.right<=quantity.left,
      controlOrder:quantity.bottom<=discount.top && discount.right<=remove.left && discount.top===remove.top,
      touchTargets:[discount.width,discount.height,remove.width,remove.height].every(size=>size>=44),
    };
  });
  assert.deepEqual(layout,{columns:true,controlOrder:true,touchTargets:true});
}

async function discount(page, id, type, value) {
  await page.locator(row(id)+' [data-item-discount-toggle]').click();
  await page.waitForSelector(editor,{visible:true});
  await page.select(editor+' select',type);
  await setInput(page,editor+' input',value,'input');
  const duration=await page.$eval('[data-item-discount-apply]',node=>{
    const started=performance.now();node.click();return performance.now()-started;
  });
  await page.waitForSelector(editor,{hidden:true});
  return duration;
}
async function navigate(page, route) {
  await page.evaluate(route=>Router.ir(route),route);
  await page.waitForSelector(`#app[data-route="${route}"]`);
}
async function openCart(page) {
  await page.waitForFunction(()=>typeof document.querySelector('#open-sale-summary')?.onclick==='function');
  await page.$eval('#open-sale-summary',node=>node.click());
  await page.waitForSelector(row('qa-item-a'),{visible:true,timeout:6000}).catch(async error=>{
    const state=await page.evaluate(()=>({
      desktop:DesktopSales.isDesktop(), width:innerWidth,
      rows:[...document.querySelectorAll('#cart [data-cart-line]')].map(node=>node.dataset.cartLine),
      cartHidden:document.querySelector('#pos-summary')?.hidden,
    }));
    throw Error(JSON.stringify(state),{cause:error});
  });
}

async function scenario(context, base, {mobile,theme}) {
  const page = await context.newPage(), errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept().catch(()=>{}));
  await setup(page,{mobile,theme,allowed:[base]});
  await page.evaluateOnNewDocument(theme=>localStorage.setItem('veconi-theme',theme),theme);
  await page.goto(base+urlPath+'?visual=inicio&volume=small',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.visualReady==='inicio');
  await navigate(page,'vender');
  assert.ok(await page.evaluate(()=>Checkout.selectCatalogProduct('qa-item-a')));
  assert.ok(await page.evaluate(()=>Checkout.selectCatalogProduct('qa-item-a')));
  assert.ok(await page.evaluate(()=>Checkout.selectCatalogProduct('qa-item-b')));
  await openCart(page);
  await checkCardLayout(page,'qa-item-a');
  assert.equal(await total(page),135);
  const itemPrice=mobile ? '[data-item-discount-values] strong' : '[data-sale-item-total]';
  const linePrice=id=>page.$eval(row(id)+' '+itemPrice,node=>node.textContent);
  assert.match(await linePrice('qa-item-a'),/100,00/);
  assert.match(await linePrice('qa-item-b'),/35,00/);
  const generalBeforeItem = mobile ? 0 : 5;
  if (generalBeforeItem) {
    await setInput(page,'#discount-value',String(generalBeforeItem));
    assert.equal(await total(page),130);
  }
  await page.$eval(row('qa-item-b'),element=>{window.__qaOriginalRow=element;});
  const applyMs=await discount(page,'qa-item-a','percent','10');
  assert.equal(await total(page),125-generalBeforeItem);
  assert.ok(await page.$eval(row('qa-item-b'),element=>window.__qaOriginalRow===element));
  await discount(page,'qa-item-b','amount','5,00');
  assert.equal(await total(page),120-generalBeforeItem);
  await page.click(row('qa-item-b')+' [data-item-discount-toggle]');
  await page.click('[data-item-discount-remove]');
  assert.equal(await total(page),125-generalBeforeItem);
  await setInput(page,'#discount-value','5');
  assert.equal(await total(page),120);
  assert.match(await linePrice('qa-item-a'),/90,00/);
  assert.match(await linePrice('qa-item-b'),/35,00/);
  assert.match(await page.$eval('#sale-totals',node=>node.textContent),/Subtotal após descontos por produto\s*R\$\s*125,00\s*Desconto geral\s*R\$\s*5,00/);
  await setInput(page,row('qa-item-a')+' [data-item-qty]','3');
  assert.equal(await total(page),165);
  assert.ok(await page.$eval(row('qa-item-b'),element=>window.__qaOriginalRow===element));
  await setInput(page,row('qa-item-a')+' [data-item-qty]','2');
  assert.equal(await total(page),120);
  if(!mobile) {
    await setInput(page,row('qa-item-a')+' [data-item-price]','60');
    assert.equal(await total(page),138);
    await setInput(page,row('qa-item-a')+' [data-item-price]','50');
    assert.equal(await total(page),120);
  }

  // Retained totals and form state on an ordinary failed validation.
  await page.click(row('qa-item-a')+' [data-item-discount-toggle]');
  await page.select(editor+' select','amount');
  await setInput(page,editor+' input','50,01','input');
  await page.click('[data-item-discount-apply]');
  assert.match(await page.$eval('[data-item-discount-error]',node=>node.textContent),/supera o preço/);
  assert.equal(await total(page),120);
  await page.keyboard.press('Escape');
  await page.waitForSelector(editor,{hidden:true});

  // Capture a real checkout, with the inline editor in context.
  await page.click(row('qa-item-a')+' [data-item-discount-toggle]');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
  assert.match(await page.$eval('[data-item-discount-preview]',node=>node.textContent),/Original R\$\s*100,00 · Após desconto do item R\$\s*90,00/);
  const overflows = await page.$eval(editor,node=>node.scrollWidth>node.clientWidth+1);
  assert.equal(overflows,false);
  const viewport=page.viewport();
  for(const width of mobile ? [360,412] : [768]) {
    await page.setViewport({...viewport,width});
    await page.waitForFunction(width=>innerWidth===width,{},width);
    await checkCardLayout(page,'qa-item-a');
    const layout=await page.$eval(editor,node=>({
      fits:node.scrollWidth<=node.clientWidth+1,
      target:node.querySelector('[data-item-discount-apply]').getBoundingClientRect().height,
    }));
    assert.equal(layout.fits,true);
    assert.ok(layout.target>=44);
  }
  await page.setViewport(viewport);
  await page.waitForSelector('#toasts .toast',{hidden:true});
  const profile = `${mobile?'mobile':'desktop'}-${theme}`;
  const screenshot = path.join(out,`v24216-editor-${profile}.png`);
  // Keep the final applied totals visible while also showing the alternate editor mode.
  if (theme==='light') {
    await page.select(editor+' select','amount');
    await setInput(page,editor+' input','5,00','input');
  }
  await page.screenshot({path:screenshot});
  await page.keyboard.press('Escape');

  if (mobile && theme==='light') {
    await page.evaluate(()=>sessionStorage.setItem('qa-hide-product','1'));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.visualReady==='inicio');
    await navigate(page,'vender');
    await openCart(page);
    assert.equal(await total(page),120);
    assert.ok(await page.$(row('qa-item-b')));
    const existingSales=await page.evaluate(()=>DB.carregar().vendas.length);
    await page.$eval('#finish-sale',node=>node.click());
    await page.waitForFunction(()=>document.querySelector('#sale-submit-feedback')?.textContent.includes('deixou de estar disponível'));
    assert.equal(await page.evaluate(()=>DB.carregar().vendas.length),existingSales);
    await page.evaluate(()=>sessionStorage.removeItem('qa-hide-product'));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.body.dataset.visualReady==='inicio');
    await navigate(page,'vender');
  }

  await page.setOfflineMode(true);
  await navigate(page,'inicio');
  await navigate(page,'vender');
  await openCart(page);
  assert.equal(await total(page),120);
  assert.ok(await page.$(row('qa-item-a')+' [data-item-discount-active]'));
  if(!mobile) {
    const needsContinue=await page.$eval('#desktop-checkout-fields',node=>node.hidden);
    if(needsContinue) await page.$eval('#desktop-continue-sale',node=>node.click());
  }
  const payment = mobile ? (theme==='dark' ? 'dinheiro' : 'pix') : 'cartao';
  if(mobile) await page.$eval(`[data-payment="${payment}"]`,node=>node.click());
  else await page.select('#sale-payment-method',payment);
  await page.waitForSelector('#finish-sale',{visible:true,timeout:5000});
  await page.$eval('#finish-sale',node=>node.click());
  await page.waitForSelector('.sale-receipt-paper',{visible:true,timeout:8000}).catch(async error=>{
    const state=await page.evaluate(()=>({
      feedback:document.querySelector('#sale-submit-feedback')?.textContent,
      toast:document.querySelector('#toast')?.textContent,
      finish:document.querySelector('#finish-sale')?.outerHTML,
      sales:DB.carregar().vendas.length,
    }));
    throw Error(JSON.stringify(state),{cause:error});
  });
  const receiptScreenshot=path.join(out,`v24216-recibo-${profile}.png`);
  await page.locator('.sale-receipt-paper').wait();
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,350)));
  await page.screenshot({path:receiptScreenshot});
  const closed = await page.evaluate(async()=>{
    const data=DB.carregar(),sale=data.vendas.at(-1);
    const receipt=document.querySelector('.sale-receipt-paper').innerText;
    const snapshot=JSON.stringify(sale);
    const canvasText=[], fillText=CanvasRenderingContext2D.prototype.fillText;
    let blob;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){
      canvasText.push(String(text));
      return fillText.call(this,text,...args);
    };
    try { blob=await Recibos.generateSaleReceiptBlob({sale,business:{name:'Loja QA'}}); }
    finally { CanvasRenderingContext2D.prototype.fillText=fillText; }
    return {total:sale.valorFinal,discount:sale.descontoTotal,subtotal:sale.subtotalOriginal,payment:sale.formaPagamento,
      itemCents:sale.itens[0].descontoItemCents,price:data.produtos.find(p=>p.id==='qa-item-a').preco,
      stock:data.produtos.find(p=>p.id==='qa-item-a').estoqueAtual,receipt,
      image:blob?.type,canvasText:canvasText.join('\n'),
      rateio:sale.itens.map(item=>item.subtotalFinal),valid:SaleMoney.assertSale(sale).totalCents,
      whatsapp:Recibos.buildSaleShareMessage({business:{name:'Loja QA'},sale}),
      unchanged:snapshot===JSON.stringify(sale)};
  });
  assert.equal(closed.total,120);
  assert.equal(closed.payment,payment);
  assert.equal(closed.discount,15);
  assert.equal(closed.subtotal,135);
  assert.equal(closed.itemCents,1000);
  assert.equal(closed.price,50);
  assert.equal(closed.stock,18);
  assert.equal(closed.image,'image/png');
  assert.deepEqual(closed.rateio,[86.4,33.6]);
  assert.equal(closed.valid,12000);
  assert.equal(closed.unchanged,true);
  for(const shown of [closed.receipt,closed.whatsapp,closed.canvasText]){
    assert.match(shown,/Desconto do item:\s*-R\$\s*10,00/);
    assert.match(shown,/Subtotal após descontos por produto:?\s*R\$\s*125,00/);
    assert.match(shown,/Desconto geral:?\s*-R\$\s*5,00/);
    assert.match(shown,/Economia total:\s*R\$\s*15,00/);
    assert.match(shown,/90,00/);
    assert.match(shown,/35,00/);
    assert.doesNotMatch(shown,/86,40|33,60/);
    assert.match(shown,/120,00/);
  }
  if(mobile&&theme==='light'){
    const olderSale=await page.evaluate(()=>{
      const source={produtoId:'qa-item-a',nome:'Caneca QA',precoBaseUnitario:0.5,quantidade:201,descontoItem:{type:'amount',value:1}};
      const quote=SaleMoney.allocateDiscounts([source],{type:'amount',value:1});
      const line=quote.lines[0];
      return {id:'qa-compat-receipt',monetaryPolicy:quote.policy,discountBreakdown:quote.discountBreakdown,
        status:'pago',formaPagamento:'pix',data:new Date().toISOString(),
        subtotalOriginal:line.baseCents/100,descontoTotal:(line.baseCents-line.totalCents)/100,valorFinal:quote.totalCents/100,
        itens:[{...source,precoFinalUnitario:line.receiptUnit,precoOriginal:source.precoBaseUnitario,
          subtotalOriginal:line.baseCents/100,subtotalFinal:line.totalCents/100,descontoItemCents:line.itemDiscountCents,descontoGeralCents:line.generalDiscountCents}]};
    });
    for(const script of [null,legacyReceipt]){
      if(script) await page.addScriptTag({content:script});
      await page.evaluate(sale=>Recibos.mostrar(sale,null),olderSale);
      assert.match(await page.$eval('.sale-receipt-item strong',node=>node.textContent),script?/98,48/:/98,49/);
      assert.match(await page.$eval('.sale-receipt-paper .total strong',node=>node.textContent),/98,48/);
    }
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({theme,mobile,payment,applyMs,total:closed.total,stock:closed.stock,screenshot,receiptScreenshot}));
}

(async()=>{
  const base=await listen(server),browser=await launch();
  try{
    for(const mobile of [true,false])for(const theme of ['light','dark']){
      const filter=process.env.DISCOUNT_QA_PROFILE;
      if(filter && filter!==`${mobile?'mobile':'desktop'}-${theme}`)continue;
      const context=await browser.createBrowserContext();
      try{await scenario(context,base,{mobile,theme});}finally{await context.close();}
    }
  }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
