'use strict';
// Mede a abertura do Financeiro com carregamento sob demanda igual ao de produção, em cache frio e quente.
// QA_REF=<commit> mede a versão daquele commit. QA_OUT=<arquivo> grava o resultado em qa-artifacts/performance.
const { createLab, openLab } = require('./financial-resumo-lab.cjs');
const { launch, metrics, delta, save } = require('./performance-lab-helpers.cjs');
const rounds = Number(process.env.QA_ROUNDS || 7), ref = process.env.QA_REF || '';
const median = values => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? +sorted[Math.floor(sorted.length / 2)].toFixed(1) : null; };
async function open(page) {
  return page.evaluate(async () => {
    const start = performance.now(), app = document.querySelector('#app'), before = { ...window.__qaReads, log: undefined }, result = {}, longBefore = window.__lab.long.length;
    const useful = () => app.dataset.route === 'financeiro' && /R\$\s?[\d.]+,\d\d/.test(app.textContent);
    const complete = () => useful() && app.querySelector('[class*="vac-card"]');
    await new Promise(resolve => {
      const check = () => {
        if (!result.shell && (app.dataset.route === 'financeiro' || app.dataset.loadingRoute === 'financeiro' || app.querySelector('.financial-page'))) result.shell = performance.now() - start;
        if (!result.useful && useful()) result.useful = performance.now() - start;
        if (complete()) { result.complete = performance.now() - start; resolve(); }
        else if (performance.now() - start > 8000) resolve(); else requestAnimationFrame(check);
      };
      Router.ir('financeiro'); check();
    });
    await new Promise(resolve => setTimeout(resolve, 400));
    const reads = window.__qaReads || {}, long = window.__lab.long.slice(longBefore).map(item => item.ms);
    return { ...result, queries: (reads.queries || 0) - (before.queries || 0), gets: (reads.gets || 0) - (before.gets || 0), documents: (reads.documents || 0) - (before.documents || 0),
      longTasks: long.length, longestTask: Math.max(0, ...long), nodes: app.querySelectorAll('*').length,
      bytes: performance.getEntriesByType('resource').filter(item => /financial|performance-model/.test(item.name) && item.startTime >= start).reduce((sum, item) => sum + item.encodedBodySize, 0) };
  });
}
async function main() {
  const lab = await createLab({ ref }), browser = await launch(), summary = {};
  try {
    for (const mobile of [false, true]) {
      const rows = { first: [], again: [] };
      for (let round = 0; round < rounds; round++) {
        const session = await openLab(browser, lab, { mobile, theme: mobile ? 'dark' : 'light' });
        try {
          for (const visit of ['first', 'again']) {
            const start = await metrics(session.cdp), result = await open(session.page);
            rows[visit].push({ ...result, ...delta(start, await metrics(session.cdp)) });
            await session.page.evaluate(() => Router.ir('inicio')); await new Promise(resolve => setTimeout(resolve, 900));
          }
          if (session.errors.length) throw new Error(session.errors.join(' | '));
        } finally { await session.context.close(); }
      }
      for (const visit of ['first', 'again']) {
        const keys = [...new Set(rows[visit].flatMap(Object.keys))];
        summary[`${mobile ? 'celular' : 'computador'}-${visit === 'first' ? 'primeira' : 'retorno'}`] = Object.fromEntries(keys.map(key => [key, median(rows[visit].map(row => row[key]))]));
      }
    }
  } finally { await browser.close(); lab.server.close(); }
  if (process.env.QA_OUT) save(process.env.QA_OUT, { ref: ref || 'worktree', rounds, medians: summary });
  console.table(summary);
}
main().catch(error => { console.error(error); process.exit(1); });
