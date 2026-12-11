'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { routeFixture } = require('./audit-performance-runtime-c643cc5.cjs');
const { assetServer, launch, listen, save, setup } = require('./performance-lab-helpers.cjs');

const ref = process.env.FASE1_SEARCH_REF || '20ee80f';
const rounds = Number(process.env.FASE1_ROUNDS || 7);
const file = '/js/app.js', fixture = '/tests/fase1-search.html';
const before = execFileSync('git', ['show', ref + ':' + file.slice(1)], { encoding: 'utf8' });
const servers = ['base', 'candidate'].map(side => assetServer(name =>
  name === fixture ? routeFixture : side === 'base' && name === file ? before : null));

async function perform(page, online) {
  return page.evaluate(async online => {
    const field = document.querySelector('#mobile-client-search'), list = document.querySelector('#mobile-client-list');
    if (navigator.onLine !== online) throw Error('O estado de rede ainda não foi aplicado.');
    field.focus();
    let queries = 0;
    SyncFirebase.queryClientsPage = async () => {
      queries++;
      return { items: [], documentsRead: 0, hasMore: false, cursor: null };
    };
    const write = value => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    async function paint(first, last, expected) {
      const start = performance.now();
      write(first);
      write(last);
      const limit = start + 2500;
      while (!expected() && performance.now() < limit)
        await new Promise(resolve => requestAnimationFrame(resolve));
      if (!expected()) throw Error('A lista não aplicou o texto mais recente.');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return performance.now() - start;
    }

    if (online) {
      const searchMs = await paint('consulta antiga QA', 'consulta remota QA', () => queries === 1);
      return { searchMs, queries, focus: document.activeElement === field };
    }
    const searchMs = await paint('sem retorno QA', 'Cliente QA 01999', () => list.textContent.includes('Cliente QA 01999'));
    const emptyMs = await paint('Cliente QA 00010', 'sem retorno QA', () => !list.querySelector('[data-swipe-client]'));
    document.querySelector('.mobile-search-clear').click();
    if (!list.querySelector('[data-swipe-client]')) throw Error('Limpar a busca deve restaurar os cartões.');
    return { searchMs, emptyMs, queries, focus: document.activeElement === field };
  }, online);
}

async function main() {
  const [base, candidate] = await Promise.all(servers.map(listen)), browser = await launch(), rows = [];
  try {
    for (let run = 0; run < rounds; run++) for (const side of run % 2 ? ['candidate', 'base'] : ['base', 'candidate']) {
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage(), origin = side === 'base' ? base : candidate, errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await setup(page, { mobile: true, theme: 'dark', allowed: [origin] });
        await page.evaluateOnNewDocument(() => localStorage.setItem('veconi-theme', 'dark'));
        await page.goto(origin + fixture + '?visual=inicio&volume=large', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio');
        await page.evaluate(() => Router.ir('clientes'));
        await page.waitForSelector('#mobile-client-search');
        await page.setOfflineMode(true);
        await page.waitForFunction(() => navigator.onLine === false);
        const offline = await perform(page, false);
        await page.setOfflineMode(false);
        await page.waitForFunction(() => navigator.onLine === true);
        const online = await perform(page, true);
        assert.equal(offline.queries, 0);
        assert.equal(online.queries, 1);
        assert.ok(online.searchMs >= 300 && offline.focus && online.focus);
        assert.deepEqual(errors, []);
        rows.push({ run, side, offline, online });
        console.log(JSON.stringify(rows.at(-1)));
        save('fase1-search.json', { ref, rows });
      } finally { await context.close(); }
    }
  } finally {
    await browser.close();
    servers.forEach(server => server.close());
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
