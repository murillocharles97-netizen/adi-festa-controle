'use strict';
// V242.20 — recebimento de Fiado medido no aplicativo real conectado ao Firebase Emulator
// (Auth, Firestore e Functions locais, projeto demo-*). Nada sai da máquina; dados fictícios.
//
// O aplicativo de <pasta> é servido com a configuração apontada para o Emulator. As Functions são as
// que o Emulator carregou (da pasta em que foi iniciado). Para cada cenário: login, venda fiado real
// (cria a dívida pelo servidor), abre "Receber", toca em "Confirmar recebimento" e mede, a partir do
// toque, o registro local, o envio do commit, a aplicação no servidor e o "Pagamento recebido" na tela.
// A rede é limitada pelo Chrome (latência e banda); "instável" varia a latência e derruba a conexão.
//
// Uso (Emulator já iniciado com --project demo-veconi-v24220):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
//   PUPPETEER_MODULE=<caminho do puppeteer-core> node scripts/audit-receipt-emulator-v24220.cjs \
//     --app <pasta> --label <nome> [--cenarios rapida:3,lenta:2,instavel:5,perdida:1,duplo:1,dois-aparelhos:1]
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; };
const PROJECT = 'demo-veconi-v24220';
for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'])
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env[name] || '')) throw Error('Emulator local obrigatório (' + name + '); produção recusada.');
const appRoot = path.resolve(arg('app', '.')), label = String(arg('label', 'qa')).replace(/[^a-z0-9-]/gi, '').toLowerCase();
const plan = String(arg('cenarios', 'rapida:3,lenta:2,instavel:5')).split(',').map(x => x.split(':')).map(([name, n]) => [name, Number(n || 1)]);
// --produto-por-cliente: each client's debt uses its own product (isolates product-footprint holds).
// --com-estoque: every sale uses one stock-controlled product (100 units), checked at the end.
// --venda-apos: after the receipts, a new credit sale for another client with the same product.
const creditOnly = process.argv.includes('--vendas-fase2');
const STOCK = creditOnly || process.argv.includes('--com-estoque'), STOCK_START = 100;
const productFor = id => process.argv.includes('--produto-por-cliente') ? 'qa-servico-' + id : STOCK ? 'qa-produto' : 'qa-servico';
const puppeteer = require(process.env.PUPPETEER_MODULE || 'puppeteer');
const admin = require(path.resolve(__dirname, '../functions/node_modules/firebase-admin'));
admin.initializeApp({projectId: PROJECT});
const db = admin.firestore();
const BID = 'qa-receb-' + label, SPACE = BID + '-loja', EMAIL = `receb-${label}@example.test`, PASSWORD = 'LocalQaReceb24220!';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SALE = 100, PAY = 10;

// Mulberry32: neighbouring seeds give unrelated sequences.
function seeded(seed) { let x = seed >>> 0; return () => { x = (x + 0x6D2B79F5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- App server: the app of <pasta>, pointed at the local emulators ----------------------------
function serve() {
  const mime = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'};
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname), file = path.resolve(appRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (pathname.startsWith('/qa-firebase/')) {
      const sdkDir = process.env.VECONI_QA_FIREBASE_SDK;
      const module = pathname.split('/').at(-1);
      if (!sdkDir || !/^firebase-[a-z-]+\.js$/.test(module)) return res.writeHead(404).end();
      res.setHeader('Content-Type','text/javascript; charset=utf-8');
      const source = path.join(sdkDir,module);
      if (!fs.existsSync(source)) return res.writeHead(404).end();
      return res.end(fs.readFileSync(source,'utf8').replaceAll('https://www.gstatic.com/firebasejs/10.13.2/','/qa-firebase/'));
    }
    if (!file.startsWith(appRoot + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type', (mime[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (pathname === '/service-worker.js') return res.end("self.addEventListener('install',()=>self.skipWaiting());");
    if (pathname === '/js/firebase/firebase-config.js') {
      const source = fs.readFileSync(file, 'utf8').replaceAll('adi-festa-controle', PROJECT)
        .replace('getAuth, setPersistence', 'connectAuthEmulator, getAuth, setPersistence')
        .replace('initializeFirestore, memoryLocalCache', 'connectFirestoreEmulator, initializeFirestore, memoryLocalCache')
        .replace('getFunctions, httpsCallable', 'connectFunctionsEmulator, getFunctions, httpsCallable')
        .replace('export const auth=getAuth(app);', "export const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});")
        .replace('export const db=initializeFirestore(app,{localCache:memoryLocalCache()});', "export const db=initializeFirestore(app,{localCache:memoryLocalCache()});connectFirestoreEmulator(db,'127.0.0.1',8080);")
        .replace("export const functions=getFunctions(app,'southamerica-east1');", "export const functions=getFunctions(app,'southamerica-east1');connectFunctionsEmulator(functions,'127.0.0.1',5001);");
      if (!source.includes('connectFunctionsEmulator(functions')) throw Error('firebase-config.js mudou: emulador não conectado.');
      return res.end(creditOnly && process.env.VECONI_QA_FIREBASE_SDK
        ? source.replaceAll('https://www.gstatic.com/firebasejs/10.13.2/','/qa-firebase/') : source);
    }
    if (pathname === '/js/firebase/sync.js') {
      const source = fs.readFileSync(file,'utf8').replaceAll('adi-festa-controle', PROJECT);
      return res.end(creditOnly && process.env.VECONI_QA_FIREBASE_SDK
        ? source.replaceAll('https://www.gstatic.com/firebasejs/10.13.2/','/qa-firebase/') : source);
    }
    if (creditOnly && process.env.VECONI_QA_FIREBASE_SDK && /\.(js|html)$/.test(file))
      return res.end(fs.readFileSync(file,'utf8').replaceAll('https://www.gstatic.com/firebasejs/10.13.2/','/qa-firebase/'));
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---- Fictitious business ------------------------------------------------------------------------
async function seed(clients) {
  let user;
  try { user = await admin.auth().getUserByEmail(EMAIL); } catch { user = await admin.auth().createUser({email: EMAIL, password: PASSWORD, emailVerified: true}); }
  const uid = user.uid, at = new Date().toISOString(), batch = db.batch();
  batch.set(db.doc(`users/${uid}`), {uid, name: 'Dono QA', email: EMAIL, businessId: BID, active: true, role: 'owner', tutorialVersionSeen: 999, permissions: {}});
  batch.set(db.doc(`businesses/${BID}`), {id: BID, name: 'Loja QA Recebimentos', ownerId: uid, active: true, workspaceGeneration: 0, legacyAccessDisabled: false,
    sensitiveDataVersion: 1, subscription: {planId: 'internal', status: 'active'}});
  batch.set(db.doc(`businesses/${BID}/settings/default`), {id: 'default', nome: 'Loja QA Recebimentos', businessId: BID, updatedAt: at,
    operation: {operationMode: 'physical_store', creditMode: 'enabled', operationOnboardingCompleted: true, modules: {inventory: true, crm: true, creditSales: true}}});
  batch.set(db.doc(`financialSpaces/${SPACE}`), {id: SPACE, name: 'Loja QA', type: 'business', operationalType: 'unit', businessId: BID, linkedBusinessId: BID,
    ownerUid: uid, active: true, status: 'active', capabilities: {sales: true, products: true, inventory: true, finance: true}});
  batch.set(db.doc(`businesses/${BID}/products/qa-servico`), {id: 'qa-servico', businessId: BID, nome: 'Serviço QA', preco: SALE, custo: 0, ativo: true, active: true,
    itemKind: 'service', semControleEstoque: true, controlaEstoque: false, estoqueAtual: 0, spaceAccessMode: 'all_spaces', allowedSpaceIds: [], defaultSpaceId: null});
  if (STOCK) batch.set(db.doc(`businesses/${BID}/products/qa-produto`), {id: 'qa-produto', businessId: BID, nome: 'Produto QA', preco: SALE, custo: 0, ativo: true, active: true,
    estoqueAtual: STOCK_START, estoque: STOCK_START, totalStock: STOCK_START, spaceAccessMode: 'selected_spaces', allowedSpaceIds: [SPACE], defaultSpaceId: SPACE, spaceScopeVersion: 1});
  for (const id of clients) if (!['qa-servico', 'qa-produto'].includes(productFor(id))) batch.set(db.doc(`businesses/${BID}/products/${productFor(id)}`), {id: productFor(id), businessId: BID, nome: 'Serviço QA ' + id.slice(-3), preco: SALE, custo: 0, ativo: true, active: true,
    itemKind: 'service', semControleEstoque: true, controlaEstoque: false, estoqueAtual: 0, spaceAccessMode: 'all_spaces', allowedSpaceIds: [], defaultSpaceId: null});
  for (const id of clients) batch.set(db.doc(`businesses/${BID}/clients/${id}`), {id, businessId: BID, nome: 'Pessoa QA ' + id.slice(-3), nomeNormalizado: 'pessoa qa',
    telefone: '11900000000', saldo: 0, financialVersion: 1, ativo: true, active: true, customerSpaceIds: [SPACE], spaceId: SPACE, createdAt: at, updatedAt: at});
  await batch.commit();
  return uid;
}

// ---- Network profiles (Chrome DevTools throttling) ---------------------------------------------
const PROFILES = {
  rapida: {latency: 60, downloadThroughput: -1, uploadThroughput: -1},
  lenta: {latency: 1500, downloadThroughput: 50 * 1024, uploadThroughput: 25 * 1024},
  base_instavel: {latency: 300, downloadThroughput: 80 * 1024, uploadThroughput: 40 * 1024},
};
// Unstable link on the Functions calls: each request and each reply waits 150–1500 ms, and each
// direction fails 10% of the time (a failed reply = the server applied it but the device never knew).
// Chrome throttling keeps a 300 ms base latency for everything else.
function unstable(cdp, seed) {
  const random = seeded(seed), log = [];
  const onPaused = async event => {
    const reply = event.responseStatusCode !== undefined || event.responseErrorReason !== undefined;
    const delay = Math.round(150 + random() * 1350), fail = random() < 0.10;
    await sleep(delay);
    log.push((reply ? 'volta' : 'ida') + (fail ? ' falhou' : ' +' + delay));
    if (fail) return cdp.send('Fetch.failRequest', {requestId: event.requestId, errorReason: 'ConnectionReset'}).catch(() => {});
    if (reply) return cdp.send('Fetch.continueResponse', {requestId: event.requestId}).catch(() => cdp.send('Fetch.continueRequest', {requestId: event.requestId}).catch(() => {}));
    return cdp.send('Fetch.continueRequest', {requestId: event.requestId}).catch(() => {});
  };
  cdp.on('Fetch.requestPaused', onPaused);
  const ready = cdp.send('Fetch.enable', {patterns: [{urlPattern: 'http://127.0.0.1:5001/*', requestStage: 'Request'}, {urlPattern: 'http://127.0.0.1:5001/*', requestStage: 'Response'}]});
  const stop = async () => { cdp.off('Fetch.requestPaused', onPaused); await cdp.send('Fetch.disable').catch(() => {}); };
  stop.log = log; stop.ready = ready;
  return stop;
}

async function main() {
  const counts = Object.fromEntries(plan), total = plan.reduce((n, [, k]) => n + k, 0) + (counts['dois-aparelhos'] || 0);
  const clients = Array.from({length: total + 1}, (_, i) => `qa-r${String(i).padStart(3, '0')}`);
  const uid = await seed(clients), server = await serve(), base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await puppeteer.launch({executablePath: CHROME, headless: true, args: ['--no-first-run',
    ...(creditOnly ? ['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] : [])]});
  const results = [], pageErrors = [];
  try {
    async function device() {
      const context = await browser.createBrowserContext(), page = await context.newPage();
      await page.setViewport({width: 390, height: 844, isMobile: true, hasTouch: true});
      page.on('pageerror', e => pageErrors.push(e.message));
      await page.evaluateOnNewDocument(() => { window.open = () => ({opener: null}); });
      const cdp = await page.createCDPSession(); await cdp.send('Network.enable');
      await page.goto(base, {waitUntil: 'domcontentloaded'});
      await page.waitForSelector('#login-form', {timeout: 60000});
      await page.type('#login-form [name=email]', EMAIL); await page.type('#login-form [name=password]', PASSWORD);
      await page.$eval('#login-form .btn-primary', button => button.click());
      await page.waitForFunction(() => window.FirebaseBootstrap?.state === 'authorized', {timeout: 90000, polling: 250});
      await page.waitForFunction(() => window.SpaceContext?.list?.().length > 0, {timeout: 30000, polling: 250});
      await page.evaluate(space => { document.querySelector('#modal').innerHTML = ''; window.SpaceContext?.select?.('sales', space); window.SpaceContext?.selectActive?.(space); }, SPACE);
      await page.evaluate(() => SyncFirebase.synchronizeNow());
      return {page, cdp, context};
    }
    const a = await device();
    const version = await a.page.evaluate(() => window.AdiFestaBuild?.appVersion);
    if (creditOnly) {
      const metrics = ['sale.prepare','sale.local','sale.remote','sale.queue.pass','sale.queue.persist',
        'sale.queue.commit','sale.queue.verify','sale.server.write','sale.server.receipt','sale.read.sale','sale.read.client',
        'cache.stage','cache.diff','cache.scope-read','cache.revision-read','cache.enqueue','cache.settle',
        'cache.rows-written','cache.flush','idb.write'];
      await a.cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
      await a.page.evaluate(() => {
        // The laboratory owner is not the production master.
        window.DeviceManagement = {...window.DeviceManagement,canAdmin:()=>true};
        Router.ir('vender');
      });
      await a.page.waitForSelector('#app[data-route="vender"]');
      const sales = [];
      let clientIndex = 0;
      for(const [kind, runs] of plan) for(let run=0;run<runs;run++){
        const latency = kind==='lenta'?450:60, offline = kind==='offline';
        await a.cdp.send('Network.emulateNetworkConditions',{offline,latency,downloadThroughput:-1,uploadThroughput:-1});
        await a.page.waitForFunction(value=>navigator.onLine!==value,{},offline);
        const id=clients[clientIndex++];
        const timing=await a.page.evaluate(async ({id, space, sale, metrics})=>{
          VeconiPerformance.start();
          const start=performance.now(), prepare=VeconiPerformance.begin('sale.prepare');
          await SyncFirebase.prepareCustomerForSale(id);
          prepare?.();
          const prepared=performance.now(), local=VeconiPerformance.begin('sale.local');
          const original=Vendas.registrar({id:'qa-venda-'+id,operationId:'qa-venda-op-'+id,spaceId:space,
            clienteId:id,status:'fiado',formaPagamento:'fiado',itens:[{produtoId:'qa-produto',quantidade:1,precoOriginal:sale,precoFinalUnitario:sale}]});
          await DB.flush();
          local?.();
          const durable=performance.now(), remote=VeconiPerformance.begin('sale.remote');
          const result=await SyncFirebase.confirmCreditSale(original);
          remote?.();
          const finished=performance.now(), pending=SyncFirebase.isSalePending(result);
          VeconiPerformance.stop();
          const report=JSON.parse(VeconiPerformance.exportReport());
          return {prepareMs:prepared-start,localMs:durable-prepared,remoteMs:finished-durable,
            confirmed:!!result.financialAppliedAt,pending,series:Object.fromEntries(Object.entries(report.series)
              .filter(([key])=>metrics.includes(key.split(':')[0])))};
        },{id,space:SPACE,sale:SALE,metrics});
        assert.equal(timing.confirmed,!offline);
        assert.equal(timing.pending,offline);
        if(offline){
          assert.equal((await db.doc(`businesses/${BID}/clients/${id}`).get()).data().saldo,0);
          await a.cdp.send('Network.emulateNetworkConditions',{offline:false,latency:60,downloadThroughput:-1,uploadThroughput:-1});
          await a.page.waitForFunction(()=>navigator.onLine);
        }
        await a.page.evaluate(()=>SyncFirebase.synchronizeNow());
        assert.equal((await db.doc(`businesses/${BID}/clients/${id}`).get()).data().saldo,-SALE);
        sales.push({kind,...timing});
        console.log(JSON.stringify(sales.at(-1)));
      }
      const count=async name=>(await db.collection(`businesses/${BID}/${name}`).get()).size;
      assert.equal(await count('sales'),sales.length);
      assert.equal(await count('stockMovements'),sales.length);
      const product=(await db.doc(`businesses/${BID}/products/qa-produto`).get()).data();
      assert.equal(product.estoqueAtual,STOCK_START-sales.length);
      console.log(JSON.stringify({creditOnly:true,label,sales:sales.length,parity:true}));
      return;
    }
    let next = 0;
    // Debt created by the real credit sale path (server commit), without throttling.
    async function creditSale(page, id) {
      const queue = await page.evaluate(() => { try { return SyncFirebase.exportLocalDiagnostic?.().queueCounts; } catch (error) { return error.message; } });
      if (queue && Object.values(queue).some(Boolean)) console.error('fila antes da venda de ' + id + ': ' + JSON.stringify(queue));
      const t = Date.now();
      const local = await page.evaluate(async ({id, space, sale, product}) => {
        try {
          await SyncFirebase.prepareCustomerForSale(id);
          const s = Vendas.registrar({id: 'qa-venda-' + id, operationId: 'qa-venda-op-' + id, spaceId: space, clienteId: id, status: 'fiado', formaPagamento: 'fiado',
            itens: [{produtoId: product, quantidade: 1, precoOriginal: sale, precoFinalUnitario: sale}]});
          await DB.flush(); await SyncFirebase.confirmCreditSale(s); await SyncFirebase.synchronizeNow();
          return {ok: true};
        } catch (error) { return {ok: false, erro: String(error?.message || error).slice(0, 300)}; }
      }, {id, space: SPACE, sale: SALE, product: productFor(id)});
      const server = (await db.doc(`businesses/${BID}/clients/${id}`).get()).data();
      return {...local, ms: Date.now() - t, saldoServidor: server.saldo, saldoEsperado: -SALE};
    }
    async function debt(page, id) {
      const result = await creditSale(page, id);
      assert.equal(result.saldoServidor, -SALE, 'dívida criada pelo servidor: ' + JSON.stringify(result));
    }
    async function openClients(page) {
      await page.evaluate(() => { document.querySelector('#modal').innerHTML = ''; Router.ir('clientes'); });
      await page.waitForFunction(() => document.querySelector('#app')?.dataset.route === 'clientes', {polling: 100});
    }
    async function openReceive(page, id) {
      await openClients(page);
      await page.waitForSelector(`[data-mobile-receive="${id}"]`, {timeout: 20000}).catch(async error => {
        console.error(await page.evaluate(id => JSON.stringify({client: Clientes.obter(id), scoped: Clientes.scopedScreen?.(), app: document.querySelector('#app')?.innerText.slice(0, 900), modal: document.querySelector('#modal')?.innerText.slice(0, 300), list: document.querySelector('#client-list')?.innerText.slice(0, 1200), buttons: [...document.querySelectorAll('#client-list button')].slice(0, 12).map(b => Object.keys(b.dataset).join('|') + ':' + b.textContent.trim())}), id));
        throw error;
      });
      // The list may re-render while it loads; click again until the form opens.
      let t;
      for (let attempt = 0; attempt < 4; attempt++) {
        await page.waitForSelector(`[data-mobile-receive="${id}"]`, {timeout: 20000});
        t = Date.now();
        await page.$eval(`[data-mobile-receive="${id}"]`, button => button.click());
        if (await page.waitForFunction(() => document.querySelector('[data-receive-confirm], [data-receive-feedback]'), {timeout: 8000, polling: 25}).then(() => true, () => false)) break;
      }
      await page.waitForFunction(() => { const b = document.querySelector('[data-receive-confirm]'); return b && !b.disabled; }, {timeout: 60000, polling: 25})
        .catch(async error => { console.error('formulário de recebimento:', await page.evaluate(id => JSON.stringify({modal: document.querySelector('#modal')?.innerText?.slice(0, 300), disabled: document.querySelector(`[data-mobile-receive="${id}"]`)?.disabled, saldo: Clientes.obter(id)?.saldo, status: Clientes.financialStatus?.(Clientes.obter(id))?.status, toasts: [...document.querySelectorAll('.toast, [role=alert]')].map(x => x.innerText).join(' / ').slice(0, 300)}), id)); throw error; });
      const openMs = Date.now() - t;
      await page.$eval('[name=valor]', (input, value) => { input.value = value; input.dispatchEvent(new Event('input', {bubbles: true})); }, String(PAY));
      return openMs;
    }
    async function serverPayments(id) {
      const snap = await db.collection(`businesses/${BID}/payments`).where('clienteId', '==', id).get();
      return snap.docs.map(d => d.data());
    }
    async function receipt(kind, run) {
      const id = clients[next++], {page, cdp} = a, calls = [], timeline = {};
      let stopNet = () => {};
      const onRequest = request => {
        const url = request.url(), fn = /\/(commitOperationalSync|getOperationalSyncReceipt)$/.exec(url)?.[1];
        if (!fn || !timeline.tap || request.method() !== 'POST') return;   // CORS preflights are not calls
        let data = {}; try { data = JSON.parse(request.postData() || '{}').data || {}; } catch {}
        const payment = fn === 'commitOperationalSync' && JSON.stringify(data.item?.payload?.writes || []).includes('"entityType":"payments"');
        const detail = data.kind ? '' : fn === 'commitOperationalSync' ? [...new Set((data.item?.payload?.writes || []).map(w => w.entityType))].join('+') : Object.keys(data).slice(0, 4).join('+');
        calls.push({fn, kind: data.kind || (payment ? 'commit_payment' : fn === 'commitOperationalSync' ? 'commit' : 'read'), detail, at: Date.now() - timeline.tap});
        if (payment) timeline.commitSent ??= Date.now() - timeline.tap;
      };
      let carried = null;
      const onResponse = async response => {
        if (!/\/commitOperationalSync$/.test(response.url()) || !timeline.tap) return;
        try { const body = await response.json(); if (body?.result?.operationId) carried ??= body.result.paymentConfirmation ? 'sim' : 'não'; } catch {}
      };
      page.on('request', onRequest); page.on('response', onResponse);
      // Lost response: the server processes the commit, the device never gets the reply.
      let lostOnce = false;
      const onPaused = async event => {
        if (!lostOnce && event.request.method === 'POST' && /commitOperationalSync$/.test(event.request.url) && /"entityType":"payments"/.test(event.request.postData || '')) {
          lostOnce = true; return cdp.send('Fetch.failRequest', {requestId: event.requestId, errorReason: 'ConnectionReset'}).catch(() => {});
        }
        cdp.send('Fetch.continueRequest', {requestId: event.requestId}).catch(() => {});
      };
      if (kind === 'perdida' || kind === 'ida-perdida') { cdp.on('Fetch.requestPaused', onPaused); await cdp.send('Fetch.enable', {patterns: [{urlPattern: '*commitOperationalSync*', requestStage: kind === 'perdida' ? 'Response' : 'Request'}]}); }
      const profile = kind === 'lenta' ? 'lenta' : kind === 'instavel' ? 'base_instavel' : 'rapida';
      await cdp.send('Network.emulateNetworkConditions', {offline: false, ...PROFILES[profile]});
      // Second device: records a payment for the same client after this one opened the form.
      const openMs = await openReceive(page, id);
      if (kind === 'dois-aparelhos') {
        const b = await device();
        await openReceive(b.page, id); await b.page.$eval('[data-receive-confirm]', button => button.click());
        await b.page.waitForFunction(() => document.querySelector('.receipt-confirmed-check'), {timeout: 60000, polling: 100})
          .catch(async error => { console.error('segundo aparelho:', await b.page.evaluate(() => document.querySelector('#modal')?.innerText.slice(0, 600))); throw error; });
        await b.context.close();
      }
      if (kind === 'instavel') { stopNet = unstable(cdp, 1000 + run); await stopNet.ready; }
      await page.evaluate(() => {
        const t = window.__qaRun = {stages: [], recorded: null, confirmed: null, error: null, title: ''}, before = new Set((DB.carregar().pagamentos || []).map(p => p.id));
        const look = () => {
          const now = Date.now(), title = document.querySelector('#receipt-message-title')?.textContent?.trim() || '';
          const stage = document.querySelector('[data-receipt-stage]')?.textContent?.trim() || '';
          // A payment recorded by this device (one synced from another device arrives already applied).
          if ((DB.carregar().pagamentos || []).some(p => !before.has(p.id) && p.applicationStatus !== 'applied')) t.recorded ??= now;
          if (title && title !== t.title) { t.title = title; t.stages.push(title); }
          if (stage && t.stages.at(-1) !== stage) t.stages.push(stage);
          if (document.querySelector('.receipt-confirmed-check')) t.confirmed ??= now;
          const feedback = document.querySelector('[data-receive-feedback]')?.textContent?.trim();
          if (feedback) t.error ??= feedback;
        };
        t.timer = setInterval(look, 20); new MutationObserver(look).observe(document.body, {subtree: true, childList: true, characterData: true});
      });
      timeline.tap = Date.now();
      await page.$eval('[data-receive-confirm]', button => button.click());
      if (kind === 'duplo') await page.$eval('[data-receive-confirm]', button => button.click()).catch(() => {});
      const deadline = Date.now() + Number(arg('prazo', 90000));
      let state;
      for (;;) {
        state = await page.evaluate(() => ({...window.__qaRun, timer: undefined}));
        if (!timeline.serverApplied && (await serverPayments(id)).some(p => p.applicationStatus === 'applied')) timeline.serverApplied = Date.now() - timeline.tap;
        // No confirmation and no Functions call for 20 s: the receipt is held for review (existing rule).
        const quiet = Date.now() - timeline.tap - (calls.at(-1)?.at || 0) > Number(arg('quieto', 20000));
        if (state.confirmed || state.error && !state.recorded || quiet || Date.now() > deadline) break;
        await sleep(50);
      }
      await stopNet();
      await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
      if (kind === 'perdida' || kind === 'ida-perdida') { await cdp.send('Fetch.disable'); cdp.off('Fetch.requestPaused', onPaused); }
      page.off('request', onRequest); page.off('response', onResponse);
      await page.evaluate(() => clearInterval(window.__qaRun.timer));
      const telaFinal = await page.evaluate(() => (document.querySelector('#modal')?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 500));
      // Settle: the queue drains without throttling, then the server is the reference.
      await page.evaluate(() => SyncFirebase.synchronizeNow()).catch(() => {});
      const payments = await serverPayments(id), client = (await db.doc(`businesses/${BID}/clients/${id}`).get()).data();
      const applied = payments.filter(p => p.applicationStatus === 'applied');
      const expected = -SALE + PAY * applied.length, byKind = {};
      for (const c of calls) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
      const resultado = state.confirmed ? 'confirmado' : state.error && !state.recorded ? 'recusado no toque' : 'sem confirmação (conferência/revisão)';
      const row = {cenario: kind, execucao: run + 1, resultado, openMs, tapToRecorded: state.recorded ? state.recorded - timeline.tap : null, tapToCommitSent: timeline.commitSent ?? null,
        tapToServerApplied: timeline.serverApplied ?? null, tapToConfirmedOnScreen: state.confirmed ? state.confirmed - timeline.tap : null,
        chamadasAposToque: calls.length, porTipo: byKind, sequencia: calls.map(c => c.kind + (c.detail ? '(' + c.detail + ')' : '') + '@' + c.at), reciboNoCommit: carried, telas: state.stages, erro: state.error, telaFinal,
        ...(stopNet.log ? {rede: stopNet.log.filter(x => x.includes('falhou')).length + ' falhas em ' + stopNet.log.length} : {}), pagamentosNoServidor: payments.length, aplicados: applied.length, saldoServidor: client.saldo, saldoEsperado: expected};
      // Never a confirmation without the server, never two payments, balance always consistent.
      if (row.tapToConfirmedOnScreen !== null) assert.ok(applied.length === 1 && row.tapToServerApplied !== null && row.tapToConfirmedOnScreen >= row.tapToServerApplied - 60, 'confirmação sem o servidor: ' + JSON.stringify(row));
      assert.ok(applied.length <= 1 + (kind === 'dois-aparelhos' ? 1 : 0), 'pagamento duplicado: ' + JSON.stringify(row));
      assert.equal(client.saldo, kind === 'dois-aparelhos' ? -SALE + PAY * applied.length : expected, 'saldo divergente: ' + JSON.stringify(row));
      results.push(row);
      console.log(JSON.stringify(row));
      await page.evaluate(() => { document.querySelector('#modal').innerHTML = ''; });
    }
    const first = Number(arg("primeira", 0));
    // Every debt is created first (real credit sale through the server), so a receipt held for review in
    // one run cannot affect the sale of the next one.
    for (const id of clients.slice(0, total)) await debt(a.page, id);
    for (const [kind, n] of plan) for (let run = first; run < first + n; run++) await receipt(kind, run);
    let vendaApos = null;
    if (process.argv.includes('--venda-apos')) { vendaApos = await creditSale(a.page, clients[total]); console.log(JSON.stringify({vendaApos})); }
    // Integrity against the server: one payment per operation, balances = sales − applied payments, stock = start − sales.
    const integridade = {};
    {
      const all = async name => (await db.collection(`businesses/${BID}/${name}`).get()).docs.map(d => ({id: d.id, ...d.data()}));
      const pays = await all('payments'), sales = (await all('sales')).filter(s => s.active !== false), ops = pays.map(p => p.operationId || p.id);
      integridade.pagamentos = pays.length; integridade.pagamentosDuplicados = ops.length - new Set(ops).size;
      integridade.vendas = sales.length;
      const wrong = [];
      for (const id of clients) {
        const c = (await db.doc(`businesses/${BID}/clients/${id}`).get()).data();
        const expected = -SALE * sales.filter(s => s.clienteId === id).length + PAY * pays.filter(p => p.clienteId === id && p.applicationStatus === 'applied').length;
        if (c.saldo !== expected) wrong.push({id, saldo: c.saldo, esperado: expected});
      }
      integridade.saldosDivergentes = wrong;
      if (STOCK) {
        const product = (await db.doc(`businesses/${BID}/products/qa-produto`).get()).data();
        const moves = (await all('stockMovements')).filter(m => m.produtoId === 'qa-produto'), bySale = moves.map(m => m.vendaId).filter(Boolean);
        integridade.estoque = {inicial: STOCK_START, atual: product.estoqueAtual, esperado: STOCK_START - sales.length, movimentos: moves.length,
          movimentosDuplicados: bySale.length - new Set(bySale).size};
      }
      integridade.filaLocal = await a.page.evaluate(() => { try { return SyncFirebase.exportLocalDiagnostic?.().queueCounts; } catch (error) { return error.message; } });
      integridade.pagamentosLocais = await a.page.evaluate(() => (DB.carregar().pagamentos || []).reduce((acc, p) => { const k = p.applicationStatus || p.status || 'sem_status'; acc[k] = (acc[k] || 0) + 1; return acc; }, {}));
      console.log(JSON.stringify({integridade}));
    }
    const median = xs => { const v = xs.filter(x => x !== null).sort((x, y) => x - y); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
    const summary = {};
    for (const [kind] of plan) {
      const rows = results.filter(r => r.cenario === kind);
      summary[kind] = {execucoes: rows.length, confirmadas: rows.filter(r => r.tapToConfirmedOnScreen !== null).length,
        recusadasNoToque: rows.filter(r => r.resultado === 'recusado no toque').length, semConfirmacao: rows.filter(r => r.resultado.startsWith('sem')).length,
        registroMediana: median(rows.map(r => r.tapToRecorded)),
        aberturaMediana: median(rows.map(r => r.openMs)), commitMediana: median(rows.map(r => r.tapToCommitSent)), servidorMediana: median(rows.map(r => r.tapToServerApplied)),
        confirmadoMediana: median(rows.map(r => r.tapToConfirmedOnScreen)), chamadasMediana: median(rows.map(r => r.chamadasAposToque)),
        reciboNoCommit: [...new Set(rows.map(r => r.reciboNoCommit))].join('/')};
    }
    console.log(JSON.stringify({label, appVersion: version, resumo: summary, errosDePagina: [...new Set(pageErrors)].slice(0, 5)}));
  } finally { await browser.close(); server.close(); await admin.app().delete(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
