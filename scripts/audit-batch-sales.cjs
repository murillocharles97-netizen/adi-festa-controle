'use strict';

// Execute no worktree candidato. Com os valores padrão, são três rodadas
// alternadas em mobile escuro e desktop claro, com resultados apenas em TEMP.
// BATCH_BENCH_MODE=individual roda somente o controle de Vender da revisão base.
// O IndexedDB é real. As validações de rede e a fila da fixture são simuladas.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lab = require('./performance-lab-helpers.cjs');
const { routeFixture } = require('./audit-performance-runtime-c643cc5.cjs');

const env = process.env;
const route = '/tests/batch-sales-benchmark.html';
const baseRef = env.BATCH_BENCH_BASE_REF || '233a318';
const rounds = Number(env.BATCH_BENCH_ROUNDS || 3);
const modes = (env.BATCH_BENCH_MODE || 'individual,batch').split(',');
const profiles = (env.BATCH_BENCH_PROFILE || 'mobile-dark,desktop-light').split(',');
const output = env.BATCH_BENCH_OUTPUT || path.join(os.tmpdir(), 'veconi-batch-sales-benchmark.json');
const offline = env.BATCH_BENCH_OFFLINE === '1';
const quantitiesA = [1, 1, 2, 1, 1, 2];
const quantitiesB = [1, 0, 0, 1, 1, 0];
const customers = quantitiesA.map((quantityA, index) => ({
  id: 'bench-c' + (394 + index),
  name: 'Cliente QA ' + String(394 + index).padStart(5, '0'),
  quantityA,
  quantityB: quantitiesB[index],
  totalCents: (quantityA + quantitiesB[index]) * 1200,
}));
assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
assert.ok(modes.every(mode => ['individual', 'batch'].includes(mode)));
assert.ok(profiles.every(profile => /^(mobile|desktop)-(dark|light)$/.test(profile)));
assert.ok(!offline || modes.every(mode => mode === 'batch'), 'Use somente batch no cenário offline');

const withSalesFixture = html => html
  .replace('const n = large ? 2000 : 25, salesCount = large ? 5000 : 50, payCount = large ? 1600 : 20;',
    'const n = 400, salesCount = 1200, payCount = 400;')
  .replace('data.campanhas = [];', 'data.variacoesProdutos.find(row => row.id === "v2").stock = 10; data.campanhas = [];')
  .replace('window.FirebaseAuthActions =', `
    window.SpaceContext.viewScope = () => 'fixture-space-scope';
    window.FirebaseSession.profile.uid = window.FirebaseSession.user.uid;
    window.FirebaseSession.business.ownerId = window.FirebaseSession.user.uid;
    const fixtureContext = window.BusinessContext.get;
    window.BusinessContext.get = () => ({ ...fixtureContext(), userProfile: window.FirebaseSession.profile,
      business: window.FirebaseSession.business, access: window.FirebaseSession.access });
    const assertFixtureCustomer = id => {
      if (!DB.carregar().clientes.some(client => client.id === id)) throw Error('Cliente fora da fixture');
    };
    window.SyncFirebase.prepareSaleCustomer = async id => assertFixtureCustomer(id);
    window.SyncFirebase.prepareCustomerForSale = async id => assertFixtureCustomer(id);
    window.SyncFirebase.assertCustomerForSale = assertFixtureCustomer;
    window.SyncFirebase.assertSaleQueueDependencies = () => {};
    window.SyncFirebase.inspectCheckoutSaleAttempt = ({saleId,operationId}) => {
      const sale = DB.carregar().vendas.find(row => row.id === saleId || row.operationId === operationId);
      return sale ? {sale,status:window.__batchQaAck ? 'confirmed' : 'pending'} : null;
    };
    window.SyncFirebase.isSalePending = () => true;
    window.FirebaseAuthActions =`);
const fixture = withSalesFixture(routeFixture);
assert.ok(fixture.includes('const n = 400, salesCount = 1200, payCount = 400;'));

function createServer(mode) {
  if (mode === 'batch') return lab.assetServer(file => file === route ? fixture : null);
  const git = args => execFileSync('git', args, { cwd: lab.root, maxBuffer: 64 * 1024 * 1024 });
  const paths = ['index.html', 'js', 'css', 'assets', 'functions/src/shared'];
  const tracked = new Set(git(['ls-tree', '-r', '--name-only', baseRef, '--', ...paths])
    .toString().trim().split(/\r?\n/));
  const changed = git(['diff', '--name-only', baseRef, '--', ...paths])
    .toString().trim().split(/\r?\n/).filter(file => tracked.has(file));
  const baseFiles = new Map(changed.map(file => [file, git(['show', baseRef + ':' + file])]));
  const baseFixture = fixture.replace(/<(?:script|link)\b[^>]*(?:src|href)="\/(js|css)\/([^"?]+)(?:\?[^"]*)?"[^>]*>(?:<\/script>)?/g,
    (tag, directory, file) => tracked.has(directory + '/' + file) ? tag : '');
  return lab.assetServer(file => file === route ? baseFixture : baseFiles.get(file.slice(1)) ?? null);
}

const gestures = new WeakMap();
const action = page => gestures.set(page, (gestures.get(page) || 0) + 1);
function tap(page, selector) {
  action(page);
  return page.$eval(selector, node => node.click());
}
const wait = (page, selector) => page.waitForSelector(selector, { timeout: 15000 });
function fill(page, selector, value) {
  action(page);
  return page.$eval(selector, (node, value) => {
    node.value = value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}
function select(page, selector, value) {
  action(page);
  return page.$eval(selector, (node, value) => {
    node.value = value;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}
const mark = page => page.evaluate(() => performance.now());
const paint = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const ready = page => page.waitForFunction(() => typeof document.querySelector('#open-sale-summary')?.onclick === 'function',
  { timeout: 15000, polling: 'raf' });
const product = id => ':is(#desktop-sale-products,.pos-page #pos-grid) .pos-product[data-add="' + id + '"]:not([hidden])';

function productSearch(page, name) {
  action(page);
  return page.evaluate(name => new Promise((resolve, reject) => {
    const done = event => {
      if (event.detail.query !== name) return;
      clearTimeout(timer);
      removeEventListener('sale-products-filtered', done);
      resolve(event.detail.visible);
    };
    const timer = setTimeout(() => {
      removeEventListener('sale-products-filtered', done);
      reject(new Error('Busca do catálogo não concluiu.'));
    }, 7500);
    addEventListener('sale-products-filtered', done);
    const input = document.querySelector('#product-search');
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }), name);
}

async function individual(page, profile, times) {
  for (const [index, customer] of customers.entries()) {
    assert.equal(await productSearch(page, 'cone recheado'), 1);
    for (let quantity = 0; quantity < customer.quantityA; quantity++) await tap(page, product('p1'));
    if (customer.quantityB) {
      assert.equal(await productSearch(page, 'brownie'), 1);
      await tap(page, product('p2'));
      await wait(page, '[data-variant-inc="v2"]');
      await tap(page, '[data-variant-inc="v2"]');
      await tap(page, '[data-add-variants]');
    }
    await tap(page, '#open-sale-summary');
    await wait(page, '#pos-summary:not([hidden])');
    await tap(page, '#open-client-picker');
    await wait(page, '#client-picker-search');
    await fill(page, '#client-picker-search', customer.name.toLowerCase());
    await wait(page, '#client-result-list [data-choose-client="' + customer.id + '"]');
    await tap(page, '#client-result-list [data-choose-client="' + customer.id + '"]');
    assert.equal(await page.$eval('#sale-client', node => node.value), customer.id);
    if (profile.mobile) await tap(page, '.mobile-payment-chips [data-payment="dinheiro"]');
    else {
      await tap(page, '#desktop-continue-sale');
      await select(page, '#sale-payment-method', 'dinheiro');
    }
    assert.equal(await page.$eval('#manual-total', node => Math.round(Number(node.value) * 100)), customer.totalCents);
    const confirm = await mark(page);
    await tap(page, '#finish-sale');
    await wait(page, '.sale-receipt-paper').catch(async error => {
      const feedback = await page.$eval('#sale-submit-feedback', node => node.textContent);
      throw new Error(feedback || error.message, { cause: error });
    });
    await paint(page);
    times.confirmations.push({ confirm, visible: await mark(page) });
    if (index === customers.length - 1) continue;
    const next = await page.$('[data-sale-next="new"]') ? '[data-sale-next="new"]' : '[data-sale-close]';
    await tap(page, next);
    await page.waitForFunction(() => !document.querySelector('.sale-receipt-paper') && Router.atual() === 'vender', { timeout: 15000 });
    await ready(page);
  }
}

async function batch(page, _profile, times) {
  await tap(page, '#app [data-open-batch-sales]');
  const dialog = '.batch-sales-dialog[open]';
  const clientSearch = dialog + ' [data-field="client-query"]';
  const opened = await page.waitForFunction(({dialog, clientSearch}) => {
    if (document.querySelector(clientSearch)) return { ok: true };
    if (document.querySelector(dialog + ' .batch-status-error'))
      return { ok: false, error: document.querySelector(dialog + ' [data-batch-content]')?.textContent };
    return false;
  }, { timeout: 15000, polling: 'raf' }, { dialog, clientSearch });
  const openedResult = await opened.jsonValue();
  await opened.dispose();
  assert.ok(openedResult.ok, openedResult.error);
  for (const customer of customers) {
    await fill(page, clientSearch, customer.name.toLowerCase());
    const result = dialog + ' [data-action="add-client"][data-id="' + customer.id + '"]';
    await wait(page, result);
    await tap(page, result);
  }
  await tap(page, dialog + ' [data-product-picker] > summary');
  const productSearch = dialog + ' [data-field="product-query"]';
  for (const [query, quantityKey] of [['cone recheado', 'quantityA'], ['ninho', 'quantityB']]) {
    await fill(page, productSearch, query);
    const key = await page.waitForFunction(({dialog, query}) => {
      const choices = [...document.querySelectorAll(dialog + ' [data-action="pick-product"]')];
      return choices.length === 1 && choices[0].textContent.toLowerCase().includes(query) ? choices[0].dataset.id : false;
    }, { timeout: 15000, polling: 'raf' }, { dialog, query });
    const value = await key.jsonValue();
    await key.dispose();
    await tap(page, dialog + ' [data-action="pick-product"][data-id="' + value + '"]');
    for (const customer of customers)
      for (let count = 0; count < customer[quantityKey]; count++)
        await tap(page, dialog + ' [data-action="plus"][data-client="' + customer.id + '"][data-product="' + value + '"]');
  }
  const primary = dialog + ' [data-action="primary"]';
  await tap(page, primary);
  await wait(page, dialog + ' [data-field="default-payment"]');
  if (!offline) await select(page, dialog + ' [data-field="default-payment"]', 'dinheiro');
  const aggregate = customers.reduce((sum, customer) => sum + customer.totalCents, 0);
  const total = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(aggregate / 100);
  assert.equal(await page.$eval(dialog + ' [data-batch-total]', node => node.textContent), total);
  const confirm = await mark(page);
  await tap(page, primary);
  await page.waitForFunction(dialog => {
    const rows = document.querySelectorAll(dialog + ' [data-status]');
    return rows.length === 6 &&
      [...rows].every(row => ['saved', 'pending', 'confirmed'].includes(row.dataset.status)) &&
      !document.querySelector(dialog + ' [data-batch-status]')?.textContent.includes('Registrando');
  }, { timeout: 30000, polling: 'raf' }, dialog);
  await paint(page);
  times.confirmations.push({ confirm, visible: await mark(page) });
}

async function readOutcome(page, initialSales) {
  return page.evaluate(async initialSales => {
    const db = DB.carregar(), sales = db.vendas.slice(initialSales);
    // Somente leitura. Os estados medidos vêm antes desta varredura de auditoria.
    const prefix = 'business-cache:v156:adiFestaDB_v1:' + DB.getBusinessId();
    const persisted = await DB.localRecords.transaction('readonly', (store, done, fail) => {
      const matches = new Set(), ids = new Set(sales.map(sale => sale.id));
      const scan = store.index('scope').openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      scan.onerror = () => fail(scan.error);
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return done([...matches]);
        const row = cursor.value;
        if (row.kind === 'item' && row.field === 'vendas' && ids.has(row.value?.id)) {
          const sale = sales.find(sale => sale.id === row.value.id);
          if (row.value.operationId === sale.operationId && row.value.valorFinal === sale.valorFinal &&
              row.value.saleBatchId === sale.saleBatchId) matches.add(sale.id);
          if (matches.size === sales.length) return done([...matches]);
        }
        cursor.continue();
      };
    });
    return {
      sales: sales.map(sale => ({
        id: sale.id, operationId: sale.operationId, customerId: sale.clienteId,
        totalCents: Math.round(sale.valorFinal * 100),
        method: sale.formaPagamento, spaceId: sale.spaceId, batchId: sale.saleBatchId || null,
        items: sale.itens.map(item => [item.produtoId, item.variantId || null, Number(item.quantidade)]),
      })),
      persisted,
      stockA: db.produtos.find(row => row.id === 'p1').estoqueAtual,
      stockB: db.variacoesProdutos.find(row => row.id === 'v2').stock,
    };
  }, initialSales);
}

function verifyOutcome(outcome, mode) {
  assert.equal(outcome.sales.length, customers.length);
  assert.equal(new Set(outcome.sales.map(sale => sale.id)).size, customers.length);
  assert.equal(new Set(outcome.sales.map(sale => sale.operationId)).size, customers.length);
  if (mode === 'batch') {
    assert.ok(outcome.sales[0].batchId);
    assert.equal(new Set(outcome.sales.map(sale => sale.batchId)).size, 1);
  } else assert.ok(outcome.sales.every(sale => sale.batchId === null));
  assert.equal(outcome.persisted.length, customers.length);
  assert.equal(outcome.stockA, 18 - quantitiesA.reduce((sum, qty) => sum + qty, 0));
  assert.equal(outcome.stockB, 10 - quantitiesB.reduce((sum, qty) => sum + qty, 0));
  for (const customer of customers) {
    const sale = outcome.sales.find(sale => sale.customerId === customer.id);
    assert.ok(sale, customer.id);
    assert.ok(sale.id && sale.operationId);
    assert.equal(sale.totalCents, customer.totalCents);
    assert.equal(sale.method, offline ? 'fiado' : 'dinheiro');
    assert.equal(sale.spaceId, 'fixture-space');
    assert.deepEqual(sale.items.slice().sort((a, b) => a[0].localeCompare(b[0])),
      [['p1', null, customer.quantityA], ...(customer.quantityB ? [['p2', 'v2', customer.quantityB]] : [])]);
  }
}

async function run(browser, origin, mode, name, round) {
  const profile = { mobile: name.startsWith('mobile'), theme: name.split('-')[1] };
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage(), errors = [];
  try {
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.dismiss().catch(() => {}));
    const cdp = await lab.setup(page, { ...profile, allowed: [origin] });
    await page.evaluateOnNewDocument(theme => localStorage.setItem('veconi-theme', theme), profile.theme);
    // Igual ao laboratório V242.19, o tempo da transferência inicial fica fora da medição.
    if (profile.mobile)
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.goto(origin + route + '?visual=inicio', { waitUntil: 'domcontentloaded', timeout: 55000 });
    await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio', { timeout: 25000, polling: 100 });
    if (profile.mobile)
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 80, downloadThroughput: 200000, uploadThroughput: 93750 });
    const initialSales = await page.evaluate(() => DB.carregar().vendas.length);
    assert.equal(initialSales, 1201);
    const before = await lab.metrics(cdp);
    const start = await mark(page);
    action(page);
    await page.evaluate(() => Router.ir('vender'));
    await ready(page);
    if (offline) await page.setOfflineMode(true);
    const times = { confirmations: [] };
    await (mode === 'individual' ? individual : batch)(page, profile, times);
    const observed = await page.evaluate(start => {
      const end = performance.now();
      const work = window.__lab.long.filter(task => task.at >= start && task.at < end);
      return { end, longCount: work.length,
        blockedMs: work.reduce((sum, task) => sum + Math.max(0, task.ms - 50), 0) };
    }, start);
    const after = await lab.metrics(cdp);
    const outcome = await readOutcome(page, initialSales);
    verifyOutcome(outcome, mode);
    if (offline) {
      const pending = await page.evaluate(() => BatchSales.open().then(({draft}) => draft.rows));
      assert.ok(pending.every(row => row.status === 'pending'));
      await page.setOfflineMode(false);
      await page.evaluate(() => { window.__batchQaAck = true; });
      const confirmed = await page.evaluate(() => BatchSales.open().then(({draft}) => draft.rows));
      assert.ok(confirmed.every(row => row.status === 'confirmed'));
      assert.deepEqual(confirmed.map(row => row.operationId), pending.map(row => row.operationId));
      assert.deepEqual(await readOutcome(page, initialSales), outcome);
    }
    assert.deepEqual(errors, []);
    const confirmationMs = times.confirmations.map(({confirm, visible}) => visible - confirm);
    const confirmationTotalMs = confirmationMs.reduce((sum, duration) => sum + duration, 0);
    return {
      mode, profile: name, round, ms: observed.end - start, actions: gestures.get(page),
      confirmationMs, confirmationTotalMs,
      preparationAndNavigationMs: observed.end - start - confirmationTotalMs,
      longCount: observed.longCount, blockedMs: observed.blockedMs, ...lab.delta(before, after),
      independentlyPersistedSales: 6,
    };
  } catch (error) {
    const view = await page.evaluate(() => ({
      route: document.querySelector('#app')?.dataset.route,
      batch: document.querySelector('[data-batch-status]')?.textContent,
      batchEditor: document.querySelector('.batch-status-error') ?
        document.querySelector('[data-batch-content]')?.textContent.slice(0, 170) : undefined,
      checkout: document.querySelector('#sale-submit-feedback')?.textContent,
      rows: [...document.querySelectorAll('.batch-sales-dialog [data-status]')]
        .map(node => ({ state: node.dataset.status, detail: node.nextElementSibling?.textContent })),
    })).catch(() => null);
    console.error(JSON.stringify({ mode, profile: name, round, view, errors }));
    throw error;
  } finally { await ctx.close(); }
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function main() {
  const servers = Object.fromEntries(modes.map(mode => [mode, createServer(mode)]));
  const urls = Object.fromEntries(await Promise.all(modes.map(async mode => [mode, await lab.listen(servers[mode])])));
  const browser = await lab.launch(), rows = [];
  try {
    for (const profile of profiles) for (let round = 0; round < rounds; round++) {
      for (const mode of round % 2 ? modes.slice().reverse() : modes) {
        const row = await run(browser, urls[mode], mode, profile, round);
        rows.push(row);
        console.log(mode, profile, round + 1, Math.round(row.ms) + ' ms', row.actions + ' ações');
        fs.writeFileSync(output, JSON.stringify({ baseRef, rows }, null, 2));
      }
    }
    const summary = profiles.flatMap(profile => modes.map(mode => {
      const samples = rows.filter(row => row.profile === profile && row.mode === mode);
      const durations = samples.map(row => row.ms);
      return { mode, profile, runs: samples.length, medianMs: median(durations), minMs: Math.min(...durations), maxMs: Math.max(...durations),
        medianActions: median(samples.map(row => row.actions)),
        medianConfirmationMs: median(samples.map(row => row.confirmationTotalMs)),
        medianPreparationAndNavigationMs: median(samples.map(row => row.preparationAndNavigationMs)),
        medianBlockedMs: median(samples.map(row => row.blockedMs)) };
    }));
    fs.writeFileSync(output, JSON.stringify({ baseRef, rows, summary }, null, 2));
    console.log(JSON.stringify(summary));
  } finally {
    await browser.close();
    await Promise.all(Object.values(servers).map(server => {
      server.closeAllConnections?.();
      return new Promise(resolve => server.close(resolve));
    }));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
