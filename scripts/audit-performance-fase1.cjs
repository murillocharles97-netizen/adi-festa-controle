'use strict';

// Local, synthetic comparison. FASE1_REF freezes the pager baseline at a Git ref.
// FASE1_CASE=ablation removes only the two suspected duplicate render passes
// from that baseline in the fixture. It never edits the app on disk.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { routeFixture } = require('./audit-performance-runtime-c643cc5.cjs');
const { assetServer, delta, launch, listen, metrics, save, setup } = require('./performance-lab-helpers.cjs');

const file = 'js/client-cloud-pagination.js';
const ref = process.env.FASE1_REF || 'bfdb023';
const cases = (process.env.FASE1_CASE || 'base,candidate').split(',');
const rounds = Number(process.env.FASE1_ROUNDS || 7);
const profile = process.env.FASE1_PROFILE || 'mobile-dark';
const theme = profile.endsWith('-dark') ? 'dark' : 'light';
const mobile = profile.startsWith('mobile-');
const delayMs = Number(process.env.FASE1_QUERY_DELAY || 80);
const fixtureRoute = '/tests/fase1-pagination.html';
assert.ok(cases.every(value => ['base', 'ablation', 'candidate'].includes(value)));
assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
assert.ok(Number.isFinite(delayMs) && delayMs >= 0);
const base = execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' });
const diff = execFileSync('git', ['diff', '--name-only', '--diff-filter=CMRTUXB', ref, '--', 'js', 'css', 'assets'],
  { encoding: 'utf8' });
const frozen = new Map(diff.split(/\r?\n/).filter(Boolean).map(name =>
  [name, execFileSync('git', ['show', ref + ':' + name], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })]));
const ablation = base
  .replace('if (!(context.mobile && window.ClientesMobile?.patchCards?.(list, controller.items, empty)))',
    'const patched = context.mobile && window.ClientesMobile?.patchCards?.(list, controller.items, empty);\n    if (!patched)')
  .replace('if (context.mobile) list.querySelectorAll(".mobile-swipe-shell")',
    'if (context.mobile && !patched) list.querySelectorAll(".mobile-swipe-shell")')
  .replace('    window.lucide?.createIcons();\n  }\n  function renderError',
    '    if (!patched) window.lucide?.createIcons();\n  }\n  function renderError');
assert.ok(ablation.includes('if (!patched) window.lucide?.createIcons();'));

function serve(kind) {
  return assetServer(url => {
    if (url === fixtureRoute) return routeFixture;
    if (kind === 'candidate') return null;
    const name = url.slice(1);
    if (name === file) return kind === 'ablation' ? ablation : base;
    return frozen.get(name) ?? null;
  });
}

async function readSamples(page, delayMs) {
  return page.evaluate(async delayMs => {
    // Stub only the remote read. Normal page binding, merges and DOM patching run unchanged.
    const clients = DB.carregar().clientes.slice(0, 20).map(client => ({...client}));
    const root = document.querySelector('#app .clients-page');
    const list = root.querySelector('#mobile-client-list,#client-list');
    const search = root.querySelector('#mobile-client-search,#client-search');
    // An incoming page must not move focus away from an active search.
    search.focus({ preventScroll: true });
    let released, requests = 0, icons = 0, bindCalls = 0, iconCalls = 0;
    const globalIconPaint = window.lucide.createIcons;
    window.lucide.createIcons = function (...args) {
      iconCalls++;
      return globalIconPaint.apply(this, args);
    };
    const mobileBind = window.ClientesMobile.bindCard;
    window.ClientesMobile.bindCard = function (...args) {
      bindCalls++;
      return mobileBind.apply(this, args);
    };
    window.SyncFirebase.queryClientsPage = async () => {
      requests++;
      await new Promise(resolve => setTimeout(resolve, delayMs));
      released = performance.now();
      return { items: clients, hasMore: false, cursor: null, documentsRead: clients.length };
    };
    let oldIcon = document.querySelector('#sidebar svg[data-lucide], .topbar svg[data-lucide]');
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.removedNodes)
        if (node.nodeType === 1 && node.matches?.('svg[data-lucide]')) icons++;
    });
    observer.observe(document.body, { subtree: true, childList: true });
    const samples = [];
    try {
      for (const phase of ['first', 'same', 'same']) {
        icons = bindCalls = iconCalls = 0;
        const beforeNodes = new Map([...list.children].map(node => [node.dataset.swipeClient || node.dataset.clientId, node]));
        const started = performance.now();
        await new Promise((resolve, reject) => {
          const end = () => {
            if (root.getAttribute('aria-busy') !== 'false' || released === undefined) return;
            clearTimeout(timer);
            stateObserver.disconnect();
            resolve();
          };
          const stateObserver = new MutationObserver(end);
          const timer = setTimeout(() => { stateObserver.disconnect(); reject(Error('A paginação não concluiu.')); }, 6000);
          stateObserver.observe(root, { attributes: true, attributeFilter: ['aria-busy'] });
          released = undefined;
          window.ClientCloudPagination.activate(true, { fresh: true, reason: 'lab' });
        });
        const rendered = performance.now();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await new Promise(resolve => setTimeout(resolve, 0));
        const painted = performance.now(), long = window.__lab.long.filter(task => task.at >= started && task.at < painted);
        samples.push({ phase, networkAndSchedulingMs: released - started, responseToDomMs: rendered - released,
          responseToPaintMs: painted - released, longTasks: long.length,
          blockedMs: long.reduce((sum, task) => sum + Math.max(task.ms - 50, 0), 0),
          cards: list.children.length,
          reusedCards: [...list.children].filter(node => beforeNodes.get(node.dataset.swipeClient || node.dataset.clientId) === node).length,
          removedExistingSvg: icons, globalIconCalls: iconCalls, fullListBindCalls: bindCalls,
          chromeIconReplaced: oldIcon ? !oldIcon.isConnected : null,
          focusPreserved: document.activeElement === search,
          missingIcons: [...list.querySelectorAll('i[data-lucide]')].map(node => node.dataset.lucide),
          nodes: list.querySelectorAll('*').length });
        oldIcon = document.querySelector('#sidebar svg[data-lucide], .topbar svg[data-lucide]');
      }
    } finally {
      observer.disconnect();
      window.lucide.createIcons = globalIconPaint;
      window.ClientesMobile.bindCard = mobileBind;
    }
    return { requests, samples };
  }, delayMs);
}

function percentiles(values) {
  const sorted = values.slice().sort((left, right) => left - right);
  const rank = value => +sorted[Math.ceil(value * sorted.length) - 1].toFixed(2);
  return { p50: rank(.50), p95: rank(.95) };
}

async function main() {
  const servers = Object.fromEntries(cases.map(kind => [kind, serve(kind)]));
  const origins = Object.fromEntries(await Promise.all(cases.map(async kind => [kind, await listen(servers[kind])])));
  const browser = await launch(), rows = [];
  try {
    for (let round = 0; round < rounds; round++) for (const kind of round % 2 ? cases.slice().reverse() : cases) {
      const origin = origins[kind], context = await browser.createBrowserContext();
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const cdp = await setup(page, { mobile, theme, allowed: [origin] });
        // Match the PDV laboratory. Exclude static fixture download from the benchmark.
        if (mobile) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await page.evaluateOnNewDocument(theme => localStorage.setItem('veconi-theme', theme), theme);
        await page.goto(origin + fixtureRoute + '?visual=inicio&volume=large', {waitUntil: 'domcontentloaded', timeout: 55000});
        await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio', {timeout: 25000});
        await page.evaluate(() => Router.ir('clientes'));
        await page.waitForSelector('#app[data-route="clientes"] :is(#mobile-client-list,#client-list)', { timeout: 15000 });
        const before = await metrics(cdp);
        const samples = await readSamples(page, delayMs);
        const after = await metrics(cdp);
        assert.equal(samples.requests, 3);
        assert.deepEqual(errors, []);
        assert.ok(samples.samples.every(row => row.cards === 20 && row.focusPreserved &&
          (mobile ? row.missingIcons.length === 0 : true)),
          JSON.stringify(samples));
        if (mobile && kind !== 'base') assert.ok(samples.samples.every(row =>
          row.fullListBindCalls === 0 && row.globalIconCalls === 0 && row.chromeIconReplaced !== true));
        rows.push({ kind, round, ...samples, ...delta(before, after) });
        save(process.env.FASE1_OUTPUT || 'fase1-pagination.json', { ref, profile, delayMs, rows });
        console.log(JSON.stringify({ kind, round, response: samples.samples.map(row => row.responseToDomMs.toFixed(1)) }));
      } finally { await context.close(); }
    }
    const summary = cases.map(kind => {
      const runs = rows.filter(row => row.kind === kind), samples = runs.flatMap(row => row.samples);
      const metricsByPhase = Object.fromEntries(['first', 'same'].map(phase => {
        const group = samples.filter(row => row.phase === phase);
        return [phase, Object.fromEntries(['responseToDomMs','responseToPaintMs','blockedMs','removedExistingSvg','fullListBindCalls','globalIconCalls','nodes'].map(metric =>
          [metric, percentiles(group.map(row => row[metric]))]))];
      }));
      return { kind, rounds: runs.length, ...metricsByPhase, heapUsedMB: percentiles(runs.map(row => row.heapUsedMB)),
        scriptMs: percentiles(runs.map(row => row.ScriptDurationMs)) };
    });
    save(process.env.FASE1_OUTPUT || 'fase1-pagination.json', { ref, profile, delayMs, rows, summary });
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
