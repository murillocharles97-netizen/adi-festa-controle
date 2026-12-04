'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../service-worker.js'), 'utf8');
const origin = 'https://veconi.invalid';
const expectedCache=source.match(/const CACHE='([^']+)'/)[1];
const startupPath = source.match(/'\.(\/js\/business-cache\.js\?v=[^']+)'/)[1];
const expectedRelease=fs.readFileSync(require('node:path').join(__dirname,'../js/build-info.js'),'utf8').match(/release:\s*"(\d+)"/)[1];
function harness({offline = false, unavailable = false, stall = false, windows = [{id:'active', url:origin+'/'}]} = {}) {
  const events = {}, calls = [], cache = new Map();
  let claims = 0, skipped = 0;
  const cacheApi = {
    addAll: async requests => { calls.push(['addAll', requests]); },
    match: async (request, options) => {
      const key = typeof request === 'string' ? request : request.url;
      // Like the Cache API, every match returns a fresh Response.
      if (cache.has(key) || !options?.ignoreSearch) return cache.get(key)?.clone();
      return Array.from(cache).find(([url]) => url.split('?')[0] === key.split('?')[0])?.[1]?.clone();
    },
    put: async (request, response) => cache.set(request.url, response),
  };
  const context = {
    URL, Response, AbortController, clearTimeout,
    setTimeout: callback => setTimeout(callback, 15),
    Request: class extends Request { constructor(input, init) { super(new URL(input, origin), init); } },
    location: {origin, href: origin + '/service-worker.js'},
    self: {addEventListener: (name, handler) => { events[name] = handler; },
      registration: {scope:origin+'/'}, clients: {claim: async () => { claims++; }, matchAll: async () => windows}, skipWaiting: () => { skipped++; }},
    caches: {
      open: async name => { calls.push(['open', name]); return cacheApi; },
      match: async () => { throw Error('Must never search older caches'); },
      delete: async () => { throw Error('Must not delete user storage'); },
      keys: async () => { throw Error('Must not enumerate or erase previous caches'); },
    },
    fetch: async (request, options) => {
      calls.push(['fetch', request.url]);
      if (offline) throw Error('offline');
      if (unavailable) return new Response('', {status: 503});
      if (stall) return new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal.reason), {once: true});
      });
      return new Response('CURRENT_PUBLIC_RESOURCE');
    },
  };
  vm.runInNewContext(source, context);
  return {
    events, calls, cache,
    get claims() { return claims; }, get skipped() { return skipped; },
    async message(data, source = {id:'active'}) {
      let result, task;
      events.message({data, source, ports:[{postMessage: value => { result = value; }}], waitUntil: promise => { task = promise; }});
      await task;
      return result;
    },
    async request(path, extra = {}) {
      let result;
      events.fetch({request: {url: new URL(path, origin).href, method: 'GET', destination: 'script', mode: 'cors', ...extra}, respondWith: promise => { result = promise; }});
      return result && await result;
    },
  };
}
for (const path of ['/js/kyteData.js', '/js/kyteBalances.js', '/js/saldoCorrecoes.js', '/js/kyteBootstrap.js', '/js/cleanupDemo.js', '/js/financeMigration.js', '/js/kyteData.js?old=1', '/js/kyte%44ata.js', '/js/KYTEDATA.JS', '/js/kyteData.js/', '/central-fiado.html', '/css/fiado-central.css', '/js/fiado-central-entry.js', '/js/fiado-central.js']) {
  test('retired URL cannot serve old cached data, even offline: ' + path, async () => {
    const h = harness({offline: true});
    const response = await h.request(path);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
    assert.deepEqual(h.calls, []);
  });
}
test('retired data is blocked online without a network request, including navigation', async () => {
  const h = harness();
  assert.equal((await h.request('/js/kyteData.js', {mode: 'navigate'})).status, 404);
  assert.deepEqual(h.calls, []);
});
test('installation caches only current operational resources and bypasses browser HTTP cache', async () => {
  const h = harness(); let done;
  h.events.install({waitUntil: promise => { done = promise; }}); await done;
  const requests = h.calls.find(call => call[0] === 'addAll')[1];
  assert.ok(requests.length > 150);
  assert.ok(requests.every(request => request.cache === 'reload'));
  assert.ok(requests.every(request => !/kyte|cleanupDemo|saldoCorrecoes|financeMigration/i.test(request.url)));
});
test('activation does not delete caches, IndexedDB, queues, localStorage or sessions', async () => {
  const h = harness(); let done;
  h.events.activate({waitUntil: promise => { done = promise; }}); await done;
  assert.equal(h.claims, 1); assert.deepEqual(h.calls, []);
  assert.doesNotMatch(source, /indexedDB|localStorage|sessionStorage|caches\.delete|caches\.keys|signOut/);
});
test('new cache never falls back to any older cache during offline reload', async () => {
  const h = harness({offline: true});
  h.cache.set('./index.html', new Response('CURRENT_SAFE_INDEX'));
  const response = await h.request('/new-route', {mode: 'navigate'});
  assert.equal(await response.text(), 'CURRENT_SAFE_INDEX');
  assert.ok(h.calls.filter(call => call[0] === 'open').every(call => call[1]===expectedCache));
});
test('catalog route keeps its current offline fallback', async () => {
  const h = harness({offline: true});
  h.cache.set('./catalogo.html', new Response('CURRENT_CATALOG'));
  assert.equal(await (await h.request('/catalogo/store', {mode: 'navigate'})).text(), 'CURRENT_CATALOG');
});
test('normal script requests still use network and cache the current response', async () => {
  const h = harness();
  assert.equal(await (await h.request('/js/unlisted-qa-script.js')).text(), 'CURRENT_PUBLIC_RESOURCE');
  assert.ok(h.cache.has(origin + '/js/unlisted-qa-script.js'));
});
test('a stalled startup script falls back to the exact pinned copy', {timeout: 1000}, async () => {
  const h = harness({stall: true});
  const path = startupPath;
  h.cache.set(origin + path, new Response('PINNED_STARTUP'));
  assert.equal(await (await h.request(path)).text(), 'PINNED_STARTUP');
});
test('an unavailable pinned script uses its exact cached copy', async () => {
  const h = harness({unavailable: true});
  const path = startupPath;
  h.cache.set(origin + path, new Response('PINNED_STARTUP'));
  assert.equal(await (await h.request(path)).text(), 'PINNED_STARTUP');
});
test('a pinned script does not replace its exact precache with a newer network build', async () => {
  const h = harness();
  const path = startupPath;
  h.cache.set(origin + path, new Response('PINNED_STARTUP'));
  assert.equal(await (await h.request(path)).text(), 'PINNED_STARTUP');
  assert.equal(h.calls.some(call => call[0] === 'fetch'), false);
});
test('a missing script pin never borrows the cache entry for another pin', async () => {
  const h = harness({offline: true});
  h.cache.set(origin + '/js/business-cache.js?v=older', new Response('DIFFERENT_PIN'));
  assert.equal((await h.request(startupPath)).type, 'error');
});
test('future asset pin and new app shell cannot be mixed into an installed worker', async () => {
  const h = harness();
  h.cache.set('./index.html', new Response('OWN_SHELL'));
  h.cache.set(origin + startupPath, new Response('OWN_PIN'));
  assert.equal((await h.request('/js/business-cache.js?v=future')).type, 'error');
  assert.equal(await (await h.request('/',{mode:'navigate'})).text(), 'OWN_SHELL');
  assert.equal(h.calls.some(call => call[0] === 'fetch'), false);
});
test('older scripts with an unversioned precache entry still open offline', async () => {
  const h = harness({offline: true});
  h.cache.set(origin + '/js/utils.js', new Response('LEGACY_PRECACHE'));
  assert.equal(await (await h.request('/js/utils.js?v=2311-ds2')).text(), 'LEGACY_PRECACHE');
});
test('declared unversioned script and legacy alias are served from the installed release even online', async () => {
  const h = harness();
  h.cache.set(origin + '/js/utils.js', new Response('INSTALLED_SCRIPT'));
  assert.equal(await (await h.request('/js/utils.js')).text(), 'INSTALLED_SCRIPT');
  assert.equal(await (await h.request('/js/utils.js?v=2311-ds2')).text(), 'INSTALLED_SCRIPT');
  assert.equal(h.calls.some(call => call[0] === 'fetch'), false);
});
test('versioned storage serves its release pin and refuses the previous one', async () => {
  const h = harness({offline: true});
  const storagePath = '/js/storage.js?v=24219-venda';
  h.cache.set(origin + storagePath, new Response('RELEASE_STORAGE'));
  assert.equal(await (await h.request(storagePath)).text(), 'RELEASE_STORAGE');
  assert.equal((await h.request('/js/storage.js?v=234')).type, 'error');
  assert.equal(h.calls.some(call => call[0] === 'fetch'), false);
});
test('missing installed shell and static resources fail without borrowing a newer version', async () => {
  const h = harness();
  assert.equal((await h.request('/', {mode:'navigate'})).type, 'error');
  assert.equal((await h.request('/js/storage.js')).type, 'error');
  assert.equal((await h.request(startupPath, {destination:''})).type, 'error');
  assert.equal(h.calls.some(call => call[0] === 'fetch'), false);
});
test('normal images keep current-cache-first behavior', async () => {
  const h = harness();
  h.cache.set(origin + '/assets/icon.png', new Response('SAFE_ICON'));
  assert.equal(await (await h.request('/assets/icon.png', {destination: 'image'})).text(), 'SAFE_ICON');
  assert.equal(h.calls.some(call => call[0] === 'fetch'), false);
});
test('cross-origin Firestore/Auth requests and non-GET mutations are not intercepted', async () => {
  const h = harness();
  assert.equal(await h.request('https://firestore.googleapis.com/v1/test'), undefined);
  assert.equal(await h.request('/operation', {method: 'POST'}), undefined);
  assert.deepEqual(h.calls, []);
});
test('worker reports the prepared release and only activates for an exact cache and a single eligible window', async () => {
  const h = harness(); let version;
  h.events.message({data: 'GET_VERSION', ports: [{postMessage: value => { version = value; }}]});
  assert.equal(version.release, expectedRelease);
  await h.message('SKIP_WAITING');
  assert.equal(h.skipped, 0);
  assert.equal((await h.message('CHECK_UPDATE_WINDOW')).allowed, true);
  await h.message({type:'ACTIVATE_UPDATE',cache:'other'});
  assert.equal(h.skipped, 0);
  assert.equal((await h.message({type:'ACTIVATE_UPDATE',cache:version.cache},{id:'other'})).allowed, false);
  assert.equal((await h.message({type:'ACTIVATE_UPDATE',cache:version.cache})).allowed, true);
  assert.equal(h.skipped, 1);
});

test('worker waits while two same-scope windows are open', async () => {
  const h = harness({windows:[{id:'active',url:origin+'/'},{id:'other',url:origin+'/#/vender'}]});
  assert.equal((await h.message('CHECK_UPDATE_WINDOW')).allowed, false);
  assert.equal((await h.message({type:'ACTIVATE_UPDATE',cache:expectedCache})).allowed, false);
  assert.equal(h.skipped, 0);
});

test('worker GET_VERSION agrees with the shipped frontend release', () => {
  const h=harness();let version;h.events.message({data:'GET_VERSION',ports:[{postMessage:value=>{version=value;}}]});
  const frontend=fs.readFileSync(require('node:path').join(__dirname,'../js/build-info.js'),'utf8').match(/release:\s*"(\d+)"/)[1];
  assert.equal(version.release,frontend);
  assert.equal(version.cache,expectedCache);
});
