'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const root = path.resolve(process.env.VECONI_BENCH_ROOT || process.cwd());
const lab = require(path.join(root, 'scripts', 'performance-lab-helpers.cjs'));
const { routeFixture } = require(path.join(root, 'scripts', 'audit-performance-runtime-c643cc5.cjs'));
const volumes = { small: 25, medium: 400, large: 2000 };
const screens = {
  'mobile-light': { mobile: true, theme: 'light' }, 'mobile-dark': { mobile: true, theme: 'dark' },
  'desktop-light': { mobile: false, theme: 'light' }, 'desktop-dark': { mobile: false, theme: 'dark' }
};
const env = process.env;
const selected = (value, allowed) => (value ? value.split(',') : Object.keys(allowed)).map(key => {
  assert.ok(Object.hasOwn(allowed, key), 'Opção desconhecida: ' + key);
  return key;
});
const rounds = +(env.VECONI_BENCH_ROUNDS || 3);
assert.ok(Number.isInteger(rounds) && rounds > 0);
const baseRoot = env.VECONI_BENCH_BASE && path.resolve(env.VECONI_BENCH_BASE);
const baseRef = env.VECONI_BENCH_BASE_REF;
assert.ok(!baseRoot || !baseRef, 'Escolha diretório ou ref para a base');
const selectedSides = selected(env.VECONI_BENCH_SIDE, baseRoot || baseRef ? { base: 1, candidate: 1 } : { candidate: 1 });
const fixtureRoute = '/tests/v24219-benchmark.html';
const fixture = routeFixture
  .replace('const n = large ? 2000 : 25, salesCount = large ? 5000 : 50, payCount = large ? 1600 : 20;',
    'const medium = new URLSearchParams(location.search).get("volume") === "medium"; const n = large ? 2000 : medium ? 400 : 25, salesCount = large ? 5000 : medium ? 1200 : 50, payCount = large ? 1600 : medium ? 400 : 20;')
  .replace('preco:10+i%80, custo:7, estoque:20, estoqueAtual:20, estoqueMinimo:2,',
    'preco:10+i%80, custo:7, estoque:20, estoqueAtual:20, estoqueMinimo:2, barcode:"7891234"+String(i).padStart(6,"0"), marca:"Marca QA", palavrasChave:"palavra"+i,')
  .replace('data.campanhas = [];', 'window.FirebaseCallable=async()=>{throw Error("Cloud desligada no laboratório")}; data.campanhas = [];');
assert.notEqual(fixture, routeFixture);
assert.ok(fixture.includes('medium ? 400 : 25'));
const grid = ':is(#desktop-sale-products,.pos-page #pos-grid)';
const product = id => grid+' .pos-product[data-add="'+id+'"]:not([hidden])';
const money = n => Math.round(Number(n)*100);

function filesFor(side) {
  if (side === 'base' && baseRef) {
    const changed = execFileSync('git',['diff','--name-only',baseRef,'--','index.html','css','js','assets','functions/src/shared'],{cwd:root, encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
    const files = new Map(changed.map(file => [file, execFileSync('git',['show',baseRef+':'+file],{cwd:root,maxBuffer:20*1024*1024})]));
    return file => files.get(file) ?? null;
  }
  if (side === 'base') {
    return file => {
      const source = path.resolve(baseRoot, file);
      return source.startsWith(baseRoot + path.sep) && fs.existsSync(source) && fs.statSync(source).isFile() ? fs.readFileSync(source) : null;
    };
  }
  return () => null;
}

async function measure(page, cdp, name, action) {
  const before = await lab.metrics(cdp);
  const started = await page.evaluate(() => performance.now());
  await action();
  const sample = await page.evaluate(async started => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
    const elapsed = performance.now() - started;
    const long = window.__lab.long.filter(entry => entry.at >= started);
    return { ms: +elapsed.toFixed(1), longCount: long.length,
      longMs: long.reduce((sum, entry) => sum + entry.ms, 0),
      blockedMs: long.reduce((sum, entry) => sum + Math.max(0,entry.ms-50),0) };
  }, started);
  return { phase:name, ...sample, ...lab.delta(before,await lab.metrics(cdp)) };
}

const click = (page,selector) => page.$eval(selector, el => el.click());
const wait = (page,selector) => page.waitForSelector(selector, { timeout:10000 });
const find = (page, query) => page.evaluate(query => new Promise((resolve,reject) => {
  const input = document.querySelector('#product-search');
  const done = event => {
    if (event.detail.query !== query.toLowerCase()) return;
    clearTimeout(timer);
    removeEventListener('sale-products-filtered',done);
    resolve(event.detail.visible);
  };
  const timer = setTimeout(() => {removeEventListener('sale-products-filtered',done); reject(Error('Busca de produto não concluiu'));}, 7500);
  addEventListener('sale-products-filtered',done);
  input.value = query;
  input.dispatchEvent(new Event('input',{bubbles:true}));
}), query);
const field = (page, selector, value) => page.$eval(selector, (input,value) => {
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));
  input.blur();
}, value);
const cartTotal = page => page.$eval('#manual-total',input=>Math.round(Number(input.value)*100));

async function drive(page, cdp, profile, volume) {
  const samples = [];
  const take = async (name,action) => samples.push(await measure(page,cdp,name,action));
  const last = volumes[volume]-1, lastName = String(last).padStart(5,'0');
  await take('abrir-vender',async () => {
    await page.evaluate(()=>Router.ir('vender'));
    await page.waitForFunction(()=>typeof document.querySelector('#open-sale-summary')?.onclick==='function',{timeout:15000,polling:'raf'});
  });
  await take('busca-produto-nome',async () => {
    assert.equal(await find(page,'produto qa '+lastName),1);
    await wait(page,product('bench-p'+last));
  });
  await take('busca-produto-inexistente',async () => assert.equal(await find(page,'produto inexistente qa'),0));
  await take('busca-produto-ean',async () => {
    assert.equal(await find(page,'7891234'+String(last).padStart(6,'0')),1);
    await wait(page,product('bench-p'+last));
  });
  // Reference item has a known unit price and stock on all three fixture sizes.
  await find(page,'cone recheado');
  await take('adicionar-produto', () => click(page,product('p1')));
  assert.equal(await page.evaluate(()=>Checkout.cartCount()),1);
  await take('abrir-sacola',async () => {
    await click(page,'#open-sale-summary');
    await wait(page,'#pos-summary:not([hidden]) [data-cart-line="p1"]');
  });
  await take('quantidade-mais', () => click(page,'#cart [data-cart-control="plus"]'));
  assert.equal(await page.evaluate(()=>Checkout.cartCount()),2);
  const desktop = !profile.mobile;
  await click(page,desktop?'#desktop-discount-trigger':'.mobile-discount-toggle');
  await wait(page,'#discount-value');
  await take('desconto-geral',async () => {
    await field(page,'#discount-value','2');
    await page.waitForFunction(()=>Number(document.querySelector('#manual-total')?.value)===22,{timeout:8500,polling:'raf'});
  });
  assert.equal(await cartTotal(page),2200);
  await take('quantidade-com-desconto', () => click(page,'#cart [data-cart-control="plus"]'));
  assert.equal(await cartTotal(page),3400);
  const client = '[data-choose-client="bench-c'+last+'"]';
  await take('abrir-seletor-cliente',async () => {
    await click(page,'#open-client-picker');
    await wait(page,'#client-picker-search');
  });
  await take('buscar-cliente-final',async () => {
    await field(page,'#client-picker-search','cliente qa '+lastName);
    await page.waitForFunction(selector=>document.querySelectorAll('#client-result-list [data-choose-client]').length===1 && document.querySelector('#client-result-list '+selector),{timeout:8500,polling:'raf'},client);
    assert.equal(await page.$$eval('#client-result-list [data-choose-client]',nodes=>nodes.length),1);
  });
  await click(page,'.client-picker .close');
  await take('etapa-pagamento', async () => {
    if(desktop) await click(page,'#desktop-continue-sale');
    const chip = await page.$('.mobile-payment-chips [data-payment="dinheiro"]');
    if(chip) await chip.evaluate(el=>el.click());
    else await field(page,'#sale-payment-method','dinheiro');
  });
  const prior = await page.evaluate(()=>DB.carregar().vendas.length);
  await take('concluir-ate-recibo',async () => {
    await click(page,'#finish-sale');
    await wait(page,'.sale-receipt-paper').catch(async error => {
      const feedback = await page.$eval('#sale-submit-feedback',node=>node.textContent);
      throw Error(feedback || error.message,{cause:error});
    });
  });
  await take('flush-apos-recibo', () => page.evaluate(()=>DB.flush()));
  const sale = await page.evaluate(() => {
    const db = DB.carregar(), sale = db.vendas.at(-1);
    return { id:sale.id, operationId:sale.operationId, count:db.vendas.length, value:sale.valorFinal,
      method:sale.formaPagamento, space:sale.financialSpaceId, stock:Produtos.obter('p1').estoqueAtual, cart:Checkout.cartCount() };
  });
  assert.equal(sale.count,prior+1);
  assert.equal(money(sale.value),3400);
  assert.equal(sale.method,'dinheiro');
  assert.equal(sale.space,'fixture-space');
  assert.equal(sale.stock,15);
  assert.equal(sale.cart,0);

  // Measure storage through a direct read of the exact sale from the real fixture IndexedDB.
  // Its operational queue is a fixture stub with in-memory tracking, so this cannot certify cloud or durable queue.
  const persisted = await page.evaluate(({id,operationId}) => DB.localRecords.transaction('readonly',(store,done,fail)=>{
    // A sale stores its key in the row itself, under the business-cache namespace.
    const prefix = 'business-cache:v156:adiFestaDB_v1:' + DB.getBusinessId();
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
    const scan = store.index('scope').openCursor(range);
    scan.onerror = () => fail(scan.error);
    scan.onsuccess = () => {
      const cursor = scan.result;
      if(!cursor) return done(false);
      const row = cursor.value;
      if(row.kind==='item' && row.field==='vendas' && row.value?.id===id)
        return done(row.value.operationId===operationId && Math.round(row.value.valorFinal*100)===3400);
      cursor.continue();
    };
  }),sale);
  assert.equal(persisted,true,'documento da venda deve existir no IndexedDB após o recibo');

  const next = await page.$('[data-sale-next="new"]') ? '[data-sale-next="new"]' : '[data-sale-close]';
  await take('proxima-venda',async () => {
    await click(page,next);
    await page.waitForFunction(()=>!document.querySelector('.sale-receipt-paper'),{timeout:10000,polling:'raf'});
    if (desktop && next === '[data-sale-close]') await page.evaluate(()=>Router.ir('vender'));
    await page.waitForFunction(()=>typeof document.querySelector('#open-sale-summary')?.onclick==='function'&&Checkout.cartCount()===0,{timeout:10000,polling:'raf'});
    await find(page,'cone recheado');
    await click(page,product('p1'));
    assert.equal(await page.evaluate(()=>Checkout.cartCount()),1);
  });

  await click(page,'#open-sale-summary');
  await page.waitForFunction(() => document.querySelector('#pos-summary')?.getAttribute('aria-hidden') === 'false');
  await click(page,desktop?'#desktop-discount-trigger':'.mobile-discount-toggle');
  await field(page,'#discount-value','2');
  assert.equal(await cartTotal(page),1000);
  await take('remover-desconto',async () => {
    await field(page,'#discount-value','0');
    assert.equal(await cartTotal(page),1200);
  });
  await click(page,'#open-client-picker');
  await field(page,'#client-picker-search','cliente qa '+lastName);
  await page.waitForFunction(selector=>document.querySelectorAll('#client-result-list [data-choose-client]').length===1 &&
    document.querySelector('#client-result-list '+selector),{timeout:8500,polling:'raf'},client);
  await take('selecionar-cliente',async () => {
    await click(page,'#client-result-list '+client);
    assert.equal(await page.$eval('#sale-client',select=>select.value),'bench-c'+last);
  });
  await page.$eval('#sale-client',select=>{
    select.value='';
    select.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await take('fechar-sacola',async () => {
    await click(page,'#close-sale-summary');
    await page.waitForFunction(() => document.querySelector('#pos-summary')?.getAttribute('aria-hidden') === 'true',
      {timeout:3000,polling:'raf'});
  });
  return { samples,persisted,oneSale: true };
}

const output = env.VECONI_BENCH_OUTPUT || path.join(os.tmpdir(), 'veconi-v24219-benchmark.json');

async function verifyEdges(page, cdp, profile) {
  await click(page, '#open-sale-summary');
  await page.waitForFunction(() => document.querySelector('#pos-summary')?.getAttribute('aria-hidden') === 'false');
  await click(page, '#close-sale-summary');
  await click(page, '#open-sale-summary');
  if (profile.mobile) {
    await page.waitForFunction(() => document.activeElement?.id === 'close-sale-summary');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('#pos-summary')?.hidden);
    await click(page, '#open-sale-summary');
  } else await click(page, '#desktop-continue-sale');
  await cdp.send('Network.emulateNetworkConditions', {
    offline:true, latency:0, downloadThroughput:-1, uploadThroughput:-1
  });
  await page.waitForFunction(() => !navigator.onLine);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const before = await page.evaluate(() => {
    const flush = DB.flush;
    const count = DB.carregar().vendas.length;
    DB.flush = () => {
      DB.flush = flush;
      return new Promise((resolve, reject) => {
        window.releaseFixtureFlush = () => flush.call(DB).then(resolve, reject);
      });
    };
    document.getElementById('finish-sale').click();
    document.getElementById('finish-sale').click();
    return count;
  });
  await page.waitForFunction(() => typeof window.releaseFixtureFlush === 'function');
  assert.equal(await page.$('.sale-receipt-paper'), null);
  assert.equal(await page.$eval('#finish-sale', button => button.disabled), true);
  await page.evaluate(() => window.releaseFixtureFlush());
  await wait(page, '.sale-receipt-paper');
  assert.equal(await page.evaluate(() => DB.carregar().vendas.length), before + 1);
  const pending = await page.evaluate(() => document.querySelector('.sale-completion-bg')?.textContent.includes('aguardando sincronização') ||
    document.querySelector('#sale-submit-feedback')?.textContent.includes('aguardando sincronização'));
  assert.ok(pending, 'A venda offline deve aguardar sincronização mesmo após o recibo');
  assert.equal(await page.$eval('#sale-completion-title', node => node.textContent), 'Venda salva neste aparelho');
  if (profile.mobile) {
    await click(page, '[data-sale-next="repeat"]');
    await page.waitForFunction(() => Checkout.cartCount() === 1 && !document.querySelector('.sale-receipt-paper'));
    await click(page, '#open-sale-summary');
    assert.equal(await cartTotal(page), 1200);
    await click(page, '#open-client-picker');
    await page.evaluate(() => {
      const picker = document.querySelector('#client-picker-search');
      picker.value = 'Cliente obsoleto QA';
      picker.dispatchEvent(new Event('input', { bubbles:true }));
      Router.ir('clientes');
    });
    await page.waitForFunction(() => Router.atual() === 'clientes' && !document.querySelector('#client-picker-search'));
  }
  return true;
}

const rows = [];
const summary = () => {
  const groups = new Map();
  for (const row of rows) for (const sample of row.samples || []) {
    const key = [row.side,row.profile,row.volume,sample.phase].join('|');
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(sample);
  }
  const range = (values) => {
    const sorted = values.slice().sort((a,b)=>a-b), count = sorted.length, middle=Math.floor(count/2);
    return { n:count, median:count%2 ? sorted[middle] : +(0.5*(sorted[middle-1]+sorted[middle])).toFixed(2),
      min:sorted[0], max:sorted.at(-1) };
  };
  return Object.fromEntries([...groups].map(([key, samples])=>[key,
    Object.fromEntries(['ms','ScriptDurationMs','TaskDurationMs','LayoutDurationMs','RecalcStyleDurationMs','heapUsedMB','blockedMs'].map(metric=>[metric,range(samples.map(sample=>sample[metric]))]))]));
};
const write = () => fs.writeFileSync(output,JSON.stringify({ rows, summary:summary() },null,2));
(async () => {
  const resolvers = Object.fromEntries(selectedSides.map(side=>[side,filesFor(side)]));
  const servers = Object.fromEntries(selectedSides.map(side=>[side,lab.assetServer(file=>file===fixtureRoute ? fixture : resolvers[side](file.slice(1)))]));
  const available = Object.fromEntries(await Promise.all(Object.entries(servers).map(async ([side,server])=>[side,await lab.listen(server)])));
  const browser = await lab.launch();
  try {
    for(const profileName of selected(env.VECONI_BENCH_PROFILE,screens))
      for(const volume of selected(env.VECONI_BENCH_VOLUME,volumes))
        for(let run=0;run<rounds;run++)
          for(const side of (run%2 ? selectedSides.slice().reverse():selectedSides)) {
            const profile=screens[profileName], base=available[side];
            const context=await browser.createBrowserContext(), page=await context.newPage(), errors=[];
            try {
              page.on('pageerror',error=>errors.push(error.message));
              page.on('dialog',dialog=>dialog.dismiss().catch(()=>{}));
              const cdp=await lab.setup(page,{...profile,allowed:[base]});
              if (env.VECONI_BENCH_WIDTH) await page.setViewport({
                ...page.viewport(), width:Number(env.VECONI_BENCH_WIDTH),
              });
              if(profile.mobile) await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
              await page.evaluateOnNewDocument(theme=>localStorage.setItem('veconi-theme',theme),profile.theme);
              await page.goto(base+fixtureRoute+'?visual=inicio&volume='+volume,{waitUntil:'domcontentloaded',timeout:55000});
              await page.waitForFunction(()=>document.body.dataset.visualReady==='inicio',{timeout:25000,polling:100});
              assert.equal(await page.evaluate(()=>window.__fixtureLengths.clients),volumes[volume]+1);
              if(profile.mobile) await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:80,downloadThroughput:200000,uploadThroughput:93750});
              const observation=await drive(page,cdp,profile,volume);
              if (env.VECONI_BENCH_EDGES === "1") observation.edges = await verifyEdges(page,cdp,profile);
              assert.deepEqual(errors,[]);
              rows.push({side,profile:profileName,volume,run,...observation});
              process.stdout.write(JSON.stringify({side,profile:profileName,volume,run,passed:true})+'\n');
            } catch(error) {
              rows.push({side,profile:profileName,volume,run,error:error.stack||String(error),errors});
              console.error(side,profileName,volume,run,error.message,errors[0]||'');
              if(env.VECONI_BENCH_STOP_ON_ERROR==='1') throw error;
              process.exitCode=1;
            } finally {
              await context.close();
              write();
            }
          }
  } finally {
    await browser.close();
    Object.values(servers).forEach(server=>server.closeAllConnections?.());
    await Promise.all(Object.values(servers).map(server=>new Promise(resolve=>server.close(resolve))));
  }
})().catch(error=>{ console.error(error); process.exitCode=1; });
