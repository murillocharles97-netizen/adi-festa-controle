'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { routeFixture } = require('./audit-performance-runtime-c643cc5.cjs');
const { assetServer, delta, launch, listen, metrics, profiler, save, setup } = require('./performance-lab-helpers.cjs');

const ref = process.env.PERF_PRODUCTS_REF || 'e4384c2';
const rounds = Number(process.env.PERF_PRODUCTS_ROUNDS || 5);
const cases = (process.env.PERF_PRODUCTS_CASES || 'base,candidate').split(',');
const theme = process.env.PERF_PRODUCTS_THEME || 'dark';
const width = Number(process.env.PERF_PRODUCTS_WIDTH || 390);
const profile = process.env.PERF_PRODUCTS_CPU_PROFILE === '1';
const output = process.env.PERF_PRODUCTS_OUTPUT || 'fase3-produtos.json';
const volume = process.env.PERF_PRODUCTS_VOLUME || 'large';
const fixturePath = '/tests/performance-fase3-produtos.html';
const modulePath = '/js/produtos-mobile.js';
const base = execFileSync('git', ['show', ref + ':' + modulePath.slice(1)], {encoding:'utf8'});
const inputTiming = process.env.PERF_PRODUCTS_INPUT === '1';
const checkScroll = process.env.PERF_PRODUCTS_SCROLL === '1';
const baseApp = inputTiming ? execFileSync('git', ['show', ref + ':js/app.js'], {encoding:'utf8'}) : null;
const fixture = routeFixture.replace('    window.__fixtureReady =', '    window.__labRealSpace = window.SpaceContext;\n    window.__fixtureReady =');
assert.ok(Number.isInteger(rounds) && rounds > 0 && cases.every(kind => ['base', 'candidate'].includes(kind)));
const servers = Object.fromEntries(cases.map(kind => [kind, assetServer(name => {
  if (name === fixturePath) return fixture;
  if (kind === 'base' && name === modulePath) return base;
  if (kind === 'base' && name === '/js/app.js') return baseApp;
  return null;
})]));
const percentiles = values => {
  const sorted = values.slice().sort((a,b) => a - b);
  return { min: sorted[0], p50: +(sorted[Math.ceil(.5 * sorted.length) - 1]).toFixed(1),
    p95: +(sorted[Math.ceil(.95 * sorted.length) - 1]).toFixed(1) };
};

async function prepare(page) {
  return page.evaluate(async checkScroll => {
    window.SpaceContext = window.__labRealSpace;
    const space = (id, name) => ({ id, name, type: 'business', businessId: DB.getBusinessId(),
      capabilities: { finance: true, sales: true, products: true, inventory: true, goals: true } });
    SpaceContext.setSpaces([space('fixture-space', 'Espaço A'), space('fixture-second', 'Espaço B')]);
    SpaceContext.selectActive('fixture-space');
    const data = structuredClone(DB.carregar()), date = new Date().toISOString();
    for (const [i, p] of data.produtos.entries()) {
      p.atualizadoEm = i % 2 ? date : new Date(Date.parse(date) - i * 60000).toISOString();
      if (!p.id.startsWith('bench-p')) continue;
      const n = Number(p.id.slice(7));
      if (n !== 0 && n % 4 === 0) {
        Object.assign(p, { productType: 'variable', activeVariationCount: 3, estoqueAtual: n % 11, totalStock: n % 11,
          minPrice: 10 + n % 15, maxPrice: 20 + n % 15 });
        for (let v = 0; v < 3; v++) data.variacoesProdutos.push({
          id: 'qa-product-variant-' + n + '-' + v, parentProductId: p.id, displayName: 'Opção QA ' + n + ' ' + v,
          sku: 'VARIANT-' + n + '-SKU-' + v, attributeValues: { cor: ['azul', 'verde', 'cinza'][v] }, active: true,
          stock: v < 2 ? 1 : Math.max(0, n % 11 - 2), minStock: v > 0 ? 1 : 0, price: 10 + n % 15 + v * 5
        });
      } else p.estoqueAtual = p.estoque = n % 11;
    }
    Object.assign(data.produtos.find(p => p.id === 'bench-p1'), { spaceAccessMode: 'selected_spaces', allowedSpaceIds: ['fixture-second'] });
    DB.salvar(data);
    await DB.flush();
    window.__productsLab = {
      chrome() { return document.querySelector('#mobile-product-open-filters svg[data-lucide]'); },
      dom() {
        const app = document.querySelector('#app'), list = app.querySelector('#mobile-products');
        return { cards: Array.from(list.querySelectorAll('[data-product-card]'), card => [
          card.dataset.productCard, card.querySelector('h3').textContent, card.querySelector('.variation-search-match')?.textContent || '',
          card.querySelector('.mobile-card-stock').textContent, card.querySelector('.mobile-card-price').textContent,
          card.querySelector('img')?.getAttribute('src')?.replace(location.origin, '') || '', card.querySelector('[data-product-favorite]')?.getAttribute('aria-pressed') || '',
        ]), nodes: list.querySelectorAll('*').length,
        counts: [...app.querySelectorAll('[data-product-filter] b')].map(node => node.textContent),
        empty: list.querySelector('.mobile-product-empty h3')?.textContent || '' };
      },
      async run(action, value) {
        const chrome = this.chrome(), oldCard = document.querySelector('[data-product-card]');
        const search = document.querySelector('#mobile-product-search');
        const start = performance.now();
        if (action === 'open') {
          const root = document.querySelector('#app'), instance = root.dataset.pageInstance;
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => { changes.disconnect(); reject(Error('Produtos não montou.')); }, 12000);
            const changes = new MutationObserver(() => {
              if (root.dataset.route !== 'produtos' || root.dataset.pageInstance === instance || !root.querySelector('#mobile-products')) return;
              clearTimeout(timeout); changes.disconnect(); resolve();
            });
            changes.observe(root, { attributes:true, childList:true });
            Router.ir('produtos');
          });
        } else if (action === 'order') {
          const select = document.querySelector('#mobile-product-sort');
          select.value = value;
          select.dispatchEvent(new Event('change', { bubbles:true }));
        } else if (action === 'input') {
          const list = document.querySelector('#mobile-products');
          search.focus();
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => { changes.disconnect(); reject(Error('A digitação não atualizou a lista.')); }, 5000);
            const changes = new MutationObserver(() => { clearTimeout(timeout); changes.disconnect(); resolve(); });
            changes.observe(list, {childList:true});
            search.value = value;
            search.dispatchEvent(new Event('input', {bubbles:true}));
          });
        } else {
          search.value = value;
          ProdutosMobile.search(value);
        }
        const domMs = performance.now() - start;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
        const end = performance.now();
        const long = __lab.long.filter(task => task.at < end && task.at + task.ms > start);
        return { domMs, paintMs: end - start, blockedMs: long.reduce((sum, task) =>
          sum + Math.max(0, Math.min(end, task.at + task.ms) - Math.max(start, task.at + 50)), 0),
          longTasks: long.length, chromePreserved: chrome?.isConnected ?? null, firstCardPreserved: !oldCard || oldCard.isConnected,
          view: this.dom() };
      }
    };
    // Exercise the actual list renderer without viewport intersection adding batches
    // at nondeterministic times during the measurements.
    if (!checkScroll) window.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
  }, checkScroll);
}

async function verify(page) {
  return page.evaluate(async checkScroll => {
    const root = () => document.querySelector('#mobile-products');
    const search = text => {
      const input = document.querySelector('#mobile-product-search');
      input.value = text;
      ProdutosMobile.search(text);
      return window.__productsLab.dom();
    };
    const waitFor = async (label, test) => {
      const deadline = performance.now() + 8000;
      while (!test()) {
        if (performance.now() > deadline) throw Error('Produtos: ' + label);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const variant = search('VARIANT-4-SKU-1');
    if (variant.cards.length !== 1 || !variant.cards[0][2].includes('Opção QA 4 1')) throw Error('Variação ausente');
    const scoped = search('Produto QA 00001');
    if (scoped.cards.length) throw Error('Produto de outro Espaço apareceu na busca');
    SpaceContext.selectActive('fixture-second');
    await waitFor('troca de Espaço', () => root()?.querySelector('[data-product-card="bench-p1"]'));
    const other = window.__productsLab.dom();
    if (other.cards.length !== 1 || other.cards[0][0] !== 'bench-p1') throw Error('Busca no Espaço ativo incorreta');
    SpaceContext.selectActive('fixture-space');
    await waitFor('retorno ao Espaço', () => !!root() && !root().querySelector('[data-product-card="bench-p1"]'));
    const photoBefore = search('Produto QA 00000');
    if (photoBefore.cards.length !== 1 || !photoBefore.cards[0][5]) throw Error('Imagem fixture ausente');
    DB.alterar(data => {
      const p = data.produtos.find(p => p.id === 'bench-p0');
      p.nome = 'Produto QA 00000 editado';
      p.estoque = p.estoqueAtual = 23;
      p.image = { url: '/tests/fixtures/sample-product.svg?qaPhoto=2', thumbnailUrl: '/tests/fixtures/sample-product.svg?qaPhoto=2' };
    });
    const edited = search('Produto QA 00000');
    if (!edited.cards[0]?.[1].includes('editado') || !edited.cards[0]?.[3].includes('23') || !edited.cards[0]?.[5].includes('qaPhoto=2'))
      throw Error('Cartão não refletiu a edição');
    const card = root().querySelector('[data-product-card="bench-p0"]');
    card.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', bubbles:true }));
    if (!document.querySelector('.product-action-sheet [data-product-details="bench-p0"]')) throw Error('Menu via teclado não abriu');
    document.querySelector('.product-action-sheet [data-product-sheet-close]').click();
    const reopen = search('Produto QA 00000');
    if (checkScroll) {
      search('sem coincidencia qa');
      if (document.querySelector('#mobile-product-sentinel')) throw Error('Estado vazio manteve a rolagem incremental');
      search('');
      const sentinel = document.querySelector('#mobile-product-sentinel');
      if (!sentinel) throw Error('A limpeza da busca perdeu a rolagem incremental');
      const initial = window.__productsLab.dom().cards;
      sentinel.scrollIntoView({block:'end'});
      if (initial.length === 16) {
        await waitFor('lote de 50', () => root().querySelectorAll('[data-product-card]').length === 50);
        assertBatch(window.__productsLab.dom().cards);
        sentinel.scrollIntoView({block:'end'});
      }
      function assertBatch(batch) {
        if (new Set(batch.map(card => card[0])).size !== batch.length ||
            JSON.stringify(batch.slice(0,initial.length)) !== JSON.stringify(initial)) throw Error('Lote inconsistente');
      }
      await waitFor('rolagem após limpar a busca', () => root().querySelectorAll('[data-product-card]').length > 50);
      assertBatch(window.__productsLab.dom().cards);
    }
    return { variant, scoped, other, edited, reopen };
  }, checkScroll);
}

async function main() {
  const origins = Object.fromEntries(await Promise.all(cases.map(async kind => [kind, await listen(servers[kind])])));
  const browser = await launch(), rows = [];
  const journey = [
    ['open', ''], ['search', 'produto'], ['searchSame', 'produto'],
    ['searchVariant', 'VARIANT-4-SKU-1'], ['searchMissing', 'sem coincidencia qa'],
    ['searchClear', ''], ['order', 'menorEstoque'], ['order', 'alteracao'], ['order', 'vendidos']
  ];
  if (inputTiming) journey.push(['input', 'VARIANT-4-SKU-1']);
  try {
    for (let round = 0; round < rounds; round++) for (const kind of round % 2 ? [...cases].reverse() : cases) {
      const context = await browser.createBrowserContext(), origin = origins[kind];
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const cdp = await setup(page, { mobile: true, theme, allowed: [origin] });
        await page.setViewport({width, height:844, isMobile:true, hasTouch:true});
        await cdp.send('Network.emulateNetworkConditions', {offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
        await page.evaluateOnNewDocument(theme => localStorage.setItem('veconi-theme', theme), theme);
        await page.goto(origin + fixturePath + '?visual=inicio&volume=' + volume, {waitUntil:'domcontentloaded',timeout:55000});
        await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio');
        await prepare(page);
        const phases = {};
        for (const [action,value] of journey) {
          const name = action === 'order' ? value : action;
          if (profile) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
          const before = await metrics(cdp);
          const step = { ...(await page.evaluate(([action,value]) => window.__productsLab.run(action,value), [action,value])),
            ...delta(before, await metrics(cdp)) };
          if (profile) step.cpu = profiler((await cdp.send('Profiler.stop')).profile);
          phases[name] = step;
        }
        const smoke = round === 0 && process.env.PERF_PRODUCTS_VERIFY !== '0' ? await verify(page) : null;
        assert.deepEqual(errors, []);
        rows.push({ kind, round, phases, smoke });
        save(output, { ref, volume, theme, width, rounds, rows });
        console.log(JSON.stringify({kind,round,phases:Object.fromEntries(Object.entries(phases).map(([key,row]) =>
          [key,profile ? {paint:row.paintMs,js:row.ScriptDurationMs,cpu:row.cpu.slice(0,10)} : Math.round(row.paintMs)]))}));
      } finally { await context.close(); }
      if (cases.length === 2 && rows.length % 2 === 0) {
        const [left,right] = rows.slice(-2);
        for (const name of Object.keys(left.phases)) {
          if (process.env.PERF_PRODUCTS_PROGRESSIVE !== '0') {
            const a = rows.slice(-2).find(r => r.kind === 'base').phases[name].view;
            const b = rows.slice(-2).find(r => r.kind === 'candidate').phases[name].view;
            assert.deepEqual(b.cards, a.cards.slice(0,16), name);
            assert.deepEqual(b.counts,a.counts);
            assert.equal(b.empty,a.empty);
          } else assert.deepEqual(left.phases[name].view, right.phases[name].view, name);
        }
        assert.deepEqual(left.smoke, right.smoke);
      }
    }
    const measures = ['domMs','paintMs','blockedMs','longTasks','ScriptDurationMs','LayoutDurationMs','RecalcStyleDurationMs','heapUsedMB','domNodes'];
    const summary = Object.fromEntries(cases.map(kind => {
      const group = rows.filter(row => row.kind === kind);
      return [kind, Object.fromEntries(Object.keys(group[0].phases).map(name =>
        [name,Object.fromEntries(measures.map(metric => [metric,percentiles(group.map(row => row.phases[name][metric]))]))]))];
    }));
    save(output, { ref, volume, theme, width, rounds, rows, summary });
  } finally {
    await browser.close();
    await Promise.all(Object.values(servers).map(server => {
      server.closeAllConnections?.();
      return new Promise(resolve => server.close(resolve));
    }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
