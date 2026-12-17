'use strict';
// Laboratório do Financeiro: casca real do app (index.html), serviço financeiro real e Firestore em memória
// com dados fictícios. Nenhuma origem externa é acessada. QA_REF=<commit> serve os arquivos daquele commit.
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const { root, assetServer, listen, setup } = require('./performance-lab-helpers.cjs');
const scenario = require('../tests/fixtures/financial-resumo-scenario.js');
const QA_FILES = /^\/tests\/fixtures\/(financial-resumo-scenario|memory-firestore)\.js$/;
const STUBS = {
  '/js/firebase/workspace-firestore.js': `export * from '/tests/fixtures/memory-firestore.js';`,
  '/js/firebase/workspace-storage.js': `export const getStorage=()=>({}),ref=()=>({}),getDownloadURL=async()=>'',uploadBytes=async()=>({});`,
  '/js/firebase/firebase-config.js': `export const app={},db={},functions={},auth={currentUser:{uid:'${scenario.OWNER}'}};`,
};
function frozen(ref) {
  const cache = new Map();
  return location => {
    if (!cache.has(location)) {
      try { cache.set(location, execFileSync('git', ['show', `${ref}:${location.slice(1)}`], { cwd: root, maxBuffer: 64 * 1048576, stdio: ['ignore', 'pipe', 'ignore'] })); }
      catch { cache.set(location, null); }
    }
    return cache.get(location);
  };
}
const boot = `
<script src="/tests/fixtures/financial-resumo-scenario.js"></script>
<script>
(() => {
  const S = FinancialResumoScenario, options = window.__QA_OPTIONS__ || {}, business = { id: S.BUSINESS, name: 'Ateliê Modelo', ownerId: S.OWNER, active: true },
    profile = { uid: S.OWNER, role: 'owner', active: true, businessId: S.BUSINESS, name: 'Titular Exemplo' };
  window.__QA_DOCS__ = { ...S.documents(), ...(options.documents || {}) };
  window.FirebaseSession = { user: { uid: S.OWNER, email: 'titular@exemplo.local' }, profile, businessId: S.BUSINESS, business, access: { planId: 'internal', readOnly: false, limits: {} } };
  const context = { businessId: S.BUSINESS, business, userProfile: profile, member: { uid: S.OWNER, role: 'owner', status: 'active' }, role: 'owner', permissions: ['*'], allowedSpaceIds: [], spaceAccess: 'all', loading: false, error: null, access: { canAccessApp: true, features: { basicSales: true } } };
  window.BusinessContext = { get: () => context, hasPermission: () => true, subscribe: () => () => {} };
  window.FirebaseAuthActions = { signOut() {} };
  window.__qaCallables = [];
  window.FirebaseCallable = async name => { window.__qaCallables.push(name); if (name === 'listSaleExchangeAdjustments') return { data: { businessId: S.BUSINESS, workspaceGeneration: 0, items: options.exchanges || [], nextCursor: null } }; throw Object.assign(new Error('Servidor indisponível no laboratório.'), { code: 'unavailable' }); };
  window.SyncFirebase = { isReady: () => true, setScreen() {}, subscribe() { return () => {}; }, createSaleOperation(_before, after) { DB.salvar(after); }, assertSaleTracked() {} };
  window.__qaReady = (async () => {
    await DB.useBusiness(S.BUSINESS);
    DB.alterar(data => {
      data.config.nome = 'Ateliê Modelo';
      data.config.operation = { operationMode: 'physical_store', creditMode: 'enabled', operationOnboardingCompleted: true, modules: { inventory: true, crm: true, creditSales: true } };
      data.produtos = S.products(); data.clientes = S.clients(); data.vendas = options.sales || S.sales(); data.pagamentos = []; data.campanhas = []; data.catalogOrders = [];
    });
    DB.__firebaseSyncWrapped = true;
    await DB.flush();
    SpaceContext.setSpaces(S.spaces());
    document.documentElement.classList.remove('auth-pending');
    document.querySelector('#auth-gate')?.replaceChildren();
    dispatchEvent(new CustomEvent('firebase-auth-ready', { detail: { uid: S.OWNER, businessId: S.BUSINESS } }));
    await new Promise(resolve => setTimeout(resolve, 250));
    document.body.dataset.qaReady = '1';
  })().catch(error => { document.body.dataset.qaError = error.message; });
})();
</script>`;
function page(source) {
  return String(source)
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
    .replace(/\s*<script type="module"[^>]*><\/script>/g, '')
    .replace(/<script>\s*\(\(\) => \{\s*const entry = document\.getElementById\('firebase-auth-entry'\)[\s\S]*?<\/script>/, '')
    .replace('<head>', '<head><base href="/">')
    .replace('</body>', () => `${boot}</body>`);
}
async function createLab({ ref = '' } = {}) {
  const base = ref ? frozen(ref) : null;
  const server = assetServer(location => {
    if (STUBS[location]) return STUBS[location];
    if (QA_FILES.test(location)) return null;
    if (location === '/lab.html') return page(base ? base('/index.html') : fs.readFileSync(path.join(root, 'index.html')));
    return base ? base(location) ?? '' : null;
  });
  return { server, url: await listen(server) };
}
async function openLab(browser, lab, { mobile = false, theme = 'light', width, height, throttle = true, latency = 60, options = {}, now = scenario.NOW, reducedMotion = false } = {}) {
  const context = await browser.createBrowserContext(), tab = await context.newPage(), errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  tab.on('console', message => { if (message.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(message.text())) errors.push(`console: ${message.text()}`); });
  tab.on('dialog', dialog => dialog.dismiss().catch(() => {}));
  await tab.emulateTimezone('America/Sao_Paulo');
  const cdp = await setup(tab, { mobile, theme, allowed: [lab.url] });
  if (!throttle && mobile) { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); }
  if (width) await tab.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 768, hasTouch: width < 1024 });
  if (reducedMotion) await tab.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await tab.evaluateOnNewDocument((themeName, nowText, latencyMs, labOptions) => {
    localStorage.setItem('veconi-theme', themeName);
    window.__QA_LATENCY__ = latencyMs; window.__QA_OPTIONS__ = labOptions;
    const RealDate = Date, offset = new RealDate(nowText).getTime() - RealDate.now();
    window.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); } static now() { return RealDate.now() + offset; } };
  }, theme, now, latency, options);
  await tab.goto(`${lab.url}/lab.html#/inicio`, { waitUntil: 'load', timeout: 60000 });
  await tab.waitForFunction(() => document.body.dataset.qaReady === '1' || document.body.dataset.qaError, { timeout: 30000, polling: 100 });
  const failure = await tab.evaluate(() => document.body.dataset.qaError);
  if (failure) throw new Error(failure);
  return { context, page: tab, cdp, errors };
}
module.exports = { createLab, openLab, scenario };
