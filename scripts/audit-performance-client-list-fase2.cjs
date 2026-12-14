'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { routeFixture } = require('./audit-performance-runtime-c643cc5.cjs');
const { assetServer, delta, launch, listen, metrics, profiler, save, setup } = require('./performance-lab-helpers.cjs');

const ref = process.env.PERF_CLIENTS_REF || '038d5bc';
const rounds = Number(process.env.PERF_CLIENTS_ROUNDS || 5);
const cases = (process.env.PERF_CLIENTS_CASES || 'base,candidate').split(',');
const profile = process.env.PERF_CLIENTS_PROFILE || 'mobile-dark';
const mobile = profile.startsWith('mobile-');
const theme = profile.endsWith('-dark') ? 'dark' : 'light';
const width = Number(process.env.PERF_CLIENTS_WIDTH || (mobile ? 390 : 1440));
const volume = process.env.PERF_CLIENTS_VOLUME || 'large';
const scoped = process.env.PERF_CLIENTS_SCOPED !== '0';
const closedFiado = process.env.PERF_CLIENTS_CLOSED === '1';
const profileCpu = process.env.PERF_CLIENTS_CPU_PROFILE === '1';
const output = process.env.PERF_CLIENTS_OUTPUT || 'fase2-clientes.json';
const fixturePath = '/tests/performance-fase2-clientes.html';
const files = ['/js/clientes.js', '/js/clientes-mobile.js'];
assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
assert.ok(cases.every(kind => ['base', 'candidate'].includes(kind)));

const originals = new Map(files.map(name => [name, execFileSync('git', ['show', ref + ':' + name.slice(1)], { encoding: 'utf8' })]));
const fixture = routeFixture.replace('    window.__fixtureReady =', '    window.__clientesRealSpace = window.SpaceContext;\n    window.__fixtureReady =');
assert.ok(fixture.includes('window.__clientesRealSpace'));
function makeServer(kind) {
  return assetServer(name => {
    if (name === fixturePath) return fixture;
    if (kind === 'base') return originals.get(name) ?? null;
    return null;
  });
}

async function prepare(page) {
  return page.evaluate(async ({ scoped, closedFiado }) => {
    const lab = window.__clientLab = { times: [], withSecondSpace: scoped };
    const monitor = window.VeconiPerformance;
    window.VeconiPerformance = {
      ...monitor,
      begin(name) {
        const start = performance.now();
        return () => { if (name.startsWith('clients.')) lab.times.push({ name, start, ms: performance.now() - start }); };
      }
    };
    if (!scoped) return;
    const data = structuredClone(DB.carregar());
    // Synthetic activation of the existing closed-history code path. The
    // benchmark origin is isolated, and never uses production credentials.
    const mainSpace = closedFiado ? 'business_adi-festa' : 'fixture-space';
    if (closedFiado) {
      const businessId = 'adi-festa', context = BusinessContext.get();
      window.BusinessContext.get = () => ({ ...context, businessId,
        business: { name: 'QA', fiadoLegacyClosed: { version: 1, state: 'complete' } } });
      await DB.useBusiness(businessId);
    }
    window.SpaceContext = window.__clientesRealSpace;
    const space = (id, name) => ({ id, name, type: 'business', businessId: DB.getBusinessId(),
      capabilities: { finance: true, sales: true, products: true, inventory: true, goals: true } });
    SpaceContext.setSpaces([space(mainSpace, 'Espaço A'), space('fixture-second', 'Espaço B')]);
    SpaceContext.selectActive(mainSpace);
    if (!SpaceContext.scopesCustomers()) throw Error('A fixture não ativou o escopo de Clientes.');
    const today = new Date().toISOString();
    data.clientes.forEach((client, index) => {
      client.spaceId = index === 1 ? 'fixture-second' : mainSpace;
      if (closedFiado) client.fiadoOpeningBalance = { version: 1, hash: 'qa-open-' + client.id };
      client.customerSpaceIds = [client.spaceId];
      if (index > 2 && index % 5 === 0) {
        client.saldo = -50;
        data.vendas.push({ id: 'bench-credit-sale-' + index, clienteId: client.id, data: today,
          valorFinal: 50, formaPagamento: 'fiado', status: 'fiado', spaceId: mainSpace });
      }
    });
    data.vendas = data.vendas.map(sale => sale.clienteId === 'bench-c0'
      ? { ...sale, spaceId: 'fixture-second', financialSpaceId: 'fixture-second' } : sale);
    data.cobrancas = [{ id: 'bench-charge-1', clienteId: 'bench-c1', data: today, spaceId: 'fixture-space' }];
    DB.salvar(data);
    await DB.flush();
  }, { scoped, closedFiado });
}

async function visit(page) {
  return page.evaluate(async () => {
    const root = document.querySelector('#app'), old = root.dataset.pageInstance;
    const title = document.querySelector('#title'), start = performance.now();
    const prevTitle = title.textContent;
    let shellMs = null;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { observer.disconnect(); reject(Error('Clientes não abriu.')); }, 15000);
      const observer = new MutationObserver(() => {
        if (shellMs === null && title.textContent !== prevTitle) shellMs = performance.now() - start;
        if (root.dataset.route !== 'clientes' || root.dataset.pageInstance === old || !root.querySelector('.clients-page')) return;
        clearTimeout(timer); observer.disconnect(); resolve();
      });
      observer.observe(root, { attributes: true, childList: true });
      observer.observe(title, { childList: true, subtree: true, characterData: true });
      Router.ir('clientes');
    });
    const domMs = performance.now() - start;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));
    const end = performance.now();
    const tasks = window.__lab.long.filter(entry => entry.at >= start && entry.at < end);
    const list = root.querySelector('#mobile-client-list, #client-list');
    const normalize = el => el?.textContent.replace(/\s+/g, ' ').trim() || '';
    return {
      shellMs, domMs, paintMs: end - start, cards: list.children.length, listNodes: list.querySelectorAll('*').length,
      rootNodes: root.querySelectorAll('*').length, longTasks: tasks.length,
      blockedMs: tasks.reduce((sum, task) => sum + Math.max(0, task.ms - 50), 0),
      listText: normalize(list), indicators: [...root.querySelectorAll('.mobile-client-kpis, .mobile-filter-chip, .mobile-sort-row > small')].map(normalize),
      timings: window.__clientLab.times.filter(entry => entry.start >= start && entry.start < end)
    };
  });
}

async function checkInteractions(page) {
  return page.evaluate(async ({ mobile, scoped, volume, closedFiado }) => {
    const waitFor = async (step, check) => {
      const end = performance.now() + 8000;
      while (!check()) {
        if (performance.now() > end) throw Error('A atualização de Clientes não foi refletida: ' + step);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const list = () => document.querySelector('#mobile-client-list, #client-list');
    const search = () => document.querySelector('#mobile-client-search, #client-search');
    const lookup = volume === 'large' ? 1999 : 24, id = 'bench-c' + lookup, term = String(lookup).padStart(5, '0');
    const type = value => {
      const field = search();
      field.focus();
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    type('Cliente QA ' + term);
    await waitFor('search', () => list().textContent.includes(term));
    const found = list().textContent.replace(/\s+/g, ' ').trim();
    if (document.activeElement !== search()) throw Error('A busca perdeu o foco.');
    const updated = 'Cliente QA ' + term + ' Editado';
    DB.alterar(data => { data.clientes.find(client => client.id === id).nome = updated; });
    ClientesPage.refresh();
    await waitFor('edit', () => list().textContent.includes(updated));
    const edit = list().textContent.includes(updated);
    const fromSync = 'Cliente QA ' + term + ' Atualizado';
    const data = structuredClone(DB.carregar());
    data.clientes.find(client => client.id === id).nome = fromSync;
    DB.salvar(data);
    dispatchEvent(new CustomEvent('cloud-data-updated', { detail: { collection: 'clients' } }));
    if (!scoped) ClientesPage.refresh();
    await waitFor('sync', () => list().textContent.includes(fromSync));
    if (document.activeElement !== search()) throw Error('A atualização da nuvem retirou o foco.');
    let isolation = null, totals = null;
    if (scoped) {
      SpaceContext.selectActive('fixture-second');
      await waitFor('switch scope', () => !list().textContent.includes(fromSync));
      type('Cliente QA 00000');
      await waitFor('search in second scope', () => list().textContent.includes('Cliente QA 00000'));
      isolation = !list().textContent.includes(fromSync);
      SpaceContext.selectActive(closedFiado ? 'business_adi-festa' : 'fixture-space');
      type('');
      await waitFor('return to first scope', () => mobile ? +document.querySelector('[data-mobile-filter="todos"] b').textContent > 1 :
        !list().textContent.includes('Cliente QA 00000'));
      totals = document.querySelector('.mobile-client-kpis')?.textContent.replace(/\s+/g, ' ').trim() || null;
    }
    return { found, edit, synced: true, isolation, totals };
  }, { mobile, scoped, volume, closedFiado });
}

const summarize = values => {
  const sorted = values.slice().sort((left, right) => left - right);
  if (!sorted.length) return null;
  return Object.fromEntries([['min', sorted[0]], ['p50', sorted[Math.ceil(sorted.length * .50) - 1]],
    ['p95', sorted[Math.ceil(sorted.length * .95) - 1]], ['max', sorted.at(-1)]].map(([key, value]) => [key, +value.toFixed(2)]));
};
async function waitInitial(page) {
  await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio', { timeout: 24000 });
}
async function main() {
  const servers = Object.fromEntries(cases.map(kind => [kind, makeServer(kind)]));
  const origins = Object.fromEntries(await Promise.all(cases.map(async kind => [kind, await listen(servers[kind])])));
  const browser = await launch(), rows = [];
  try {
    for (let round = 0; round < rounds; round++) for (const kind of round % 2 ? cases.slice().reverse() : cases) {
      const origin = origins[kind], context = await browser.createBrowserContext();
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const cdp = await setup(page, { mobile, theme, allowed: [origin] });
        await page.setViewport({ width, height: mobile ? 844 : 950, isMobile: mobile, hasTouch: mobile });
        if (mobile) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await page.evaluateOnNewDocument(theme => localStorage.setItem('veconi-theme', theme), theme);
        await page.goto(origin + fixturePath + '?visual=inicio&volume=' + volume, { waitUntil: 'domcontentloaded', timeout: 55000 });
        await waitInitial(page);
        await prepare(page);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        if (profileCpu) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
        let before = await metrics(cdp);
        const first = { ...await visit(page), ...delta(before, await metrics(cdp)) };
        if (profileCpu) first.cpu = profiler((await cdp.send('Profiler.stop')).profile);
        await page.evaluate(() => Router.ir('inicio'));
        await page.waitForSelector('#app[data-route="inicio"]:not([aria-busy="true"])');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        before = await metrics(cdp);
        const revisit = { ...await visit(page), ...delta(before, await metrics(cdp)) };
        assert.deepEqual(first.indicators, revisit.indicators);
        assert.equal(first.listText, revisit.listText);
        const interactions = round === 0 && process.env.PERF_CLIENTS_VERIFY !== '0' ? await checkInteractions(page) : null;
        assert.deepEqual(errors, []);
        rows.push({ kind, round, first, revisit, interactions });
        save(output, { ref, mobile, theme, width, scoped, closedFiado, volume, rows });
        console.log(JSON.stringify({ kind, round, first: first.paintMs, revisit: revisit.paintMs, timings: first.timings, cpu: first.cpu }));
      } finally { await context.close(); }
      if (cases.length === 2 && rows.length % 2 === 0) {
        const [left, right] = rows.slice(-2);
        for (const phase of ['first', 'revisit']) for (const key of ['cards', 'listNodes', 'listText', 'indicators']) assert.deepEqual(left[phase][key], right[phase][key]);
        assert.deepEqual(left.interactions, right.interactions);
      }
    }
    const summary = cases.map(kind => {
      const runs = rows.filter(row => row.kind === kind);
      return [kind, Object.fromEntries(['first', 'revisit'].map(phase => [phase,
        Object.fromEntries(['shellMs', 'domMs', 'paintMs', 'blockedMs', 'longTasks', 'heapUsedMB', 'rootNodes', 'listNodes',
          'LayoutDurationMs', 'ScriptDurationMs', 'TaskDurationMs', 'RecalcStyleDurationMs'].map(key =>
          [key, summarize(runs.map(row => row[phase][key]).filter(Number.isFinite))]))]))];
    });
    save(output, { ref, rounds, mobile, theme, width, scoped, closedFiado, volume, rows, summary: Object.fromEntries(summary) });
    console.log(JSON.stringify(Object.fromEntries(summary)));
  } finally {
    await browser.close();
    await Promise.all(Object.values(servers).map(server => {
      server.closeAllConnections?.();
      return new Promise(resolve => server.close(resolve));
    }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
