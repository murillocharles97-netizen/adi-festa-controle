'use strict';
// Loja Online 2.0 (etapa 5): tutorial da Loja Online com loja de demonstração. Dados fictícios.
// O teste no navegador (scripts/audit-loja-2.0-tutorial.cjs) percorre o roteiro inteiro; aqui ficam as regras.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const M = require('../functions/src/shared/online-store.js');

const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const ui = read('js/online-store-ui.js'), engine = read('js/tutorial-engine.js');
const tutorialSrc = read('js/loja/store-tutorial.js'), demoSrc = read('js/loja/store-demo.js');

// Roteiro montado sem tela: o motor falso só guarda o que o tutorial registra.
async function build({ owner = true, permissions = null, width = 390 } = {}) {
  let registered = null, opened = null;
  Object.assign(globalThis, { window: globalThis, innerWidth: width, document: { querySelector: () => ({}) }, matchMedia: () => ({ matches: false }) });
  globalThis.VeconiTutorialManager = { isOpen: () => false, register: t => { registered = t; }, open: (id, o) => { opened = { id, ...o }; return true; }, goto() {} };
  globalThis.TeamAccess = permissions ? { has: p => permissions.includes(p) } : undefined;
  globalThis.FirebaseSession = { user: { uid: 'qa-tutorial' } };
  const mod = await import(pathToFileURL(path.join(root, 'js/loja/store-tutorial.js')).href + '?t=' + Math.random());
  const api = { M, DEMO_TEXT: 'Modo demonstração: nada aqui é salvo, publicado ou enviado.', esc: s => String(s), context: () => ({ owner, spaceId: 'qa-space', businessId: 'qa-business', spaceName: 'Espaço QA' }) };
  mod.startStoreTutorial(api, {});
  return { tutorial: registered, opened, steps: registered.steps };
}

test('roteiro: abertura, 8 capítulos com alvo em todo passo, fim; mesmo id já aceito pelas regras (catalog)', async () => {
  const { tutorial, steps, opened } = await build();
  assert.equal(tutorial.id, 'catalog'); assert.equal(tutorial.version, 1); assert.equal(opened.id, 'catalog'); assert.equal(opened.at, 0);
  assert.match(tutorial.banner, /nada aqui é salvo, publicado ou enviado/);
  assert.equal(steps[0].id, 'abertura'); assert.equal(steps[1].id, 'capitulos'); assert.equal(steps.at(-1).kind, 'complete');
  const chapters = steps.filter(s => s.ch);
  assert.deepEqual([...new Set(chapters.map(s => s.ch))], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(chapters.length >= 27, `${chapters.length} passos`);
  for (const s of chapters) {
    assert.ok(s.target, `${s.id} sem alvo`); assert.match(s.chapter, /^Capítulo \d · /); assert.equal(s.of.length, 2);
    assert.equal(typeof s.enter, 'function', `${s.id} precisa montar a própria tela (capítulos podem ser abertos fora de ordem)`);
  }
  // As ids de alvo do roteiro aprovado (especificação 8.3) que existem como atributo fixo na tela.
  for (const id of ['store-create-name', 'store-create-whatsapp', 'store-create-products', 'structure-cards', 'structure-zoom', 'structure-preview', 'store-products-tab', 'store-categories', 'pause-store', 'store-share', 'store-settings', 'orders-list', 'order-actions', 'undo', 'demo-chip'])
    assert.ok(chapters.some(s => s.target === id) || tutorialSrc.includes(`'${id}'`), id);
  assert.ok(read('js/online-store-ui.js').includes("tour:'store-create-name'") && read('js/loja/store-wizard.js').includes('data-tour="structure-cards"') && read('js/loja/store-editor.js').includes('data-tour="demo-chip"'));
});

test('"Sua vez" só em ações seguras na demonstração e só para o proprietário', async () => {
  const own = await build();
  assert.deepEqual(own.steps.filter(s => s.tryIt).map(s => s.id), ['c3-estrela', 'c4-subir']);
  const team = await build({ owner: false, permissions: ['products.edit', 'sales.viewAll', 'sales.cancel'] });
  assert.deepEqual(team.steps.filter(s => s.tryIt).map(s => s.id), []);
  for (const ch of [1, 4, 5, 6]) assert.ok(team.steps.filter(s => s.ch === ch).every(s => /proprietário/.test(typeof s.note === 'function' ? s.note() : s.note)), `capítulo ${ch}`);
});

test('permissões de pedidos: sem ver pedidos não há passos de pedidos; sem cancelar, só "Confirmar"', async () => {
  const none = await build({ owner: false, permissions: ['products.edit'] });
  assert.ok(!none.steps.some(s => /^c7-(pedidos|acoes)$/.test(s.id)));
  assert.ok(none.steps.some(s => s.id === 'c7-compartilhar'));
  const view = await build({ owner: false, permissions: ['products.edit', 'sales.viewAll'] });
  const acts = view.steps.find(s => s.id === 'c7-acoes');
  assert.equal(acts.title, 'Confirme os pedidos');
  const full = await build();
  assert.equal(full.steps.find(s => s.id === 'c7-acoes').title, 'Confirmar ou cancelar é com você');
});

test('progresso no aparelho por usuário e conclusão mesclada com o tutorial inicial', async () => {
  const store = new Map(), writes = [];
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  store.set('veconi:tutorialVersions:qa-tutorial', JSON.stringify({ appIntro: 1 }));
  const { tutorial, steps } = await build();
  globalThis.FirebaseAuthActions = { updateTutorialVersion: async (id, v) => writes.push([id, v]) };
  const last3 = steps.filter(s => s.ch === 3).at(-1), first4 = steps.find(s => s.ch === 4);
  tutorial.onStep(steps.indexOf(last3), last3); tutorial.onStep(steps.indexOf(first4), first4);
  const p = JSON.parse(store.get('veconi:tutorialProgress:qa-tutorial')).catalog;
  assert.equal(p.v, 1); assert.equal(p.chapter, 4); assert.equal(p.step, first4.id); assert.deepEqual(p.seen, [3]); assert.ok(Date.parse(p.at));
  tutorial.onComplete();
  assert.deepEqual(JSON.parse(store.get('veconi:tutorialVersions:qa-tutorial')), { appIntro: 1, catalog: 1 });
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(writes, [['catalog', 1]]);
  assert.deepEqual(JSON.parse(store.get('veconi:tutorialProgress:qa-tutorial')).catalog.seen, [1, 2, 3, 4, 5, 6, 7, 8]);
  // A regra do Firestore e o auth.js já aceitam "catalog": nenhuma mudança de regra.
  assert.match(read('js/firebase/auth.js'), /'catalog'/);
});

test('modo demonstração: call() responde só leituras locais e recusa toda gravação, sem chamar o servidor', () => {
  assert.match(ui, /async function call\(name,data\)\{if\(demo\)return demoCall\(name,data\);/);
  const pick = re => ui.match(re)[0];
  const src = [pick(/const DEMO_TEXT=[^;]+;/), pick(/const demoRefusal=[^;]+;/), pick(/function demoCall\(name,data\)\{[\s\S]*?\n {2}\}/)].join('\n');
  let server = 0;
  const ctx = { window: { FirebaseCallable: () => { server++; } }, structuredClone, demo: { data: { store: { id: 'demo-store' } } } };
  vm.runInNewContext(`${src}\nthis.demoCall=demoCall;`, ctx);
  assert.equal(ctx.demoCall('getOnlineStore', {}).store.id, 'demo-store');
  assert.equal(ctx.demoCall('saveOnlineStore', { action: 'layout_support' }).storefrontLayoutVersion, 2);
  assert.equal(ctx.demoCall('saveOnlineStore', { action: 'layout_previous' }).layout, null);
  for (const [name, action] of [['saveOnlineStore', 'save'], ['saveOnlineStore', 'publish'], ['saveOnlineStore', 'set_order_reception'], ['manageStoreCustomerAccess', 'approve'], ['createOnlineOrder', '']])
    assert.throws(() => ctx.demoCall(name, { action }), /Modo demonstração: nada aqui é salvo, publicado ou enviado/);
  assert.equal(server, 0);
  // Envio de imagem, enquadramento no cadastro e acessos de clientes também ficam de fora.
  assert.equal((ui.match(/CatalogImageStorage\.upload\(/g) || []).length, 1);
  assert.match(ui, /const uploadAsset=\(\.\.\.args\)=>\{if\(demo\)throw demoRefusal\(\);/);
  assert.match(ui, /if\(!demo\)\{\r?\n {4}window\.StoreCustomerAccessAdmin\?\.mountRequests/);
  assert.match(read('js/loja/template-studio.js'), /if \(api\.demo\?\.\(\)\) \{ api\.toast\('Na demonstração, o enquadramento não é salvo\.'\); return; \}/);
  assert.match(ui, /async function readLive\(\)\{\r?\n {4}if\(demo\)return;/);
  // Na demonstração a fila não agenda gravação: aplica na memória e descarta ao sair.
  assert.match(ui, /if\(demo\)\{state\.base=K\.applyOps\(state\.base,state\.ops\.splice\(0\)\);/);
  for (const src2 of [tutorialSrc, demoSrc]) assert.doesNotMatch(src2, /FirebaseCallable|httpsCallable|fetch\(|getDoc|setDoc|DB\.alterar|DB\.salvar/);
});

test('loja de demonstração: dados fictícios, sem rede e sem dados do lojista', async () => {
  const { demoStore, DEMO, ORDERS } = await import(pathToFileURL(path.join(root, 'js/loja/store-demo.js')).href);
  const d = demoStore({ M, businessId: 'qa-business', spaceId: 'qa-space', stage: 'store', layout: { version: 2 } });
  assert.equal(d.data.store.catalogSettings.publicName, 'Doceria Exemplo');
  assert.equal(DEMO.phone, '(11) 90000-0000');
  assert.match(d.url, /^https:\/\/loja\.exemplo\.test\//);
  assert.ok(d.data.products.length >= 12 && d.data.products.every(p => p.productId.startsWith('demo-')));
  assert.ok(d.data.products.filter(p => p.productImage).every(p => p.productImage.startsWith('data:image/svg+xml,')));
  assert.ok(d.data.products.some(p => !p.productImage), 'um produto sem foto mostra as iniciais');
  assert.equal(d.data.pilot.storefront2, true); assert.equal(d.data.owner, true);
  assert.equal(demoStore({ M, businessId: 'b', spaceId: 's', stage: 'new' }).data.store, null);
  assert.ok(ORDERS.every(o => /Exemplo$/.test(o.who)));
  assert.doesNotMatch(demoSrc, /https?:\/\/(?!loja\.exemplo\.test|www\.w3\.org)/);
  assert.ok(Buffer.byteLength(demoSrc) < 16000, `${Buffer.byteLength(demoSrc)} bytes`);
});

test('motor: tutorial inicial sem mudança visível; extensões só quando o passo pede', () => {
  // Sem capítulo, o progresso continua "N de M"; o X só vira pausa quando o tutorial tem onPause.
  assert.match(engine, /step\.chapter\s*\n?\s*\? `<div class="tour-meta">/);
  assert.match(engine, /`\$\{index \+ 1\} de \$\{tutorial\.steps\.filter\(item => item\.kind !== "complete"\)\.length\}`/);
  assert.match(engine, /const pausable = typeof tutorial\.onPause === "function";/);
  assert.match(engine, /if \(action === "skip"\) close\(pausable && !done \? "paused" : "skipped"\);/);
  assert.match(engine, /aria-label="\$\{pausable && !done \? "Fechar e continuar depois" : "Fechar tutorial"\}"/);
  // "Sua vez": o Próximo fica desligado até o toque; a demonstração automática não faz a ação pela pessoa.
  assert.match(engine, /if \(active\.step\.tryIt && !active\.tried\) return;/);
  assert.match(engine, /step\.demo && !step\.tryIt && step\.autoDemo !== false/);
  assert.match(engine, /interceptor\.style\.clipPath = `path\(evenodd/);
  // Começar num passo e avisar cada passo.
  assert.match(engine, /const start = Number\.isInteger\(at\) && at > 0/);
  assert.match(engine, /tutorial\.onStep\?\.\(index, step, active\.options\);/);
  // Movimento reduzido: sem o círculo de toque.
  assert.match(engine, /if \(!target \|\| reduceMotion\(\)\) \{ act\(\); return; \}/);
  assert.match(read('css/tutorial.css'), /@media \(prefers-reduced-motion: reduce\) \{ \.veconi-tour-ghost/);
});

test('aparece sozinho só na primeira vez, com a Loja 2.0 liberada, e pode ser revisto em Configurações', () => {
  assert.match(ui, /if\(!s2On\(\)\|\|demo\|\|!state\.data\)return;/);
  assert.match(ui, /if\(!asked&&\(info\.done\|\|!info\.profile\)\)return;/);
  assert.match(ui, /void maybeTutorial\(\);/);
  // Sair (pausa ou fim) devolve a loja real sem nova leitura.
  assert.doesNotMatch(ui.match(/function exitDemo\(\)\{[\s\S]*?\n {2}\}/)[0], /fetchStore|call\(/);
  const mobile = read('js/configuracoes-mobile.js'), desk = read('js/desktop-settings.js');
  assert.match(mobile, /window\.OnlineStoreUI\?\.tutorialEntry\?\.\(\)/); assert.match(mobile, /data-settings-review-intro/);
  assert.match(desk, /data-open-store-tutorial/); assert.match(desk, /data-open-app-intro/);
  assert.match(ui, /summary:`Loja Online · \$\{n\} de 8 capítulos`/);
  // Arquivos novos no cache do app e na publicação.
  const sw = read('service-worker.js'), manifest = read('public-site.manifest.json');
  for (const f of ['js/loja/store-tutorial.js', 'js/loja/store-demo.js', 'css/store-tutorial.css']) { assert.ok(sw.includes(`./${f}?v=loja2`), f); assert.ok(manifest.includes(`"${f}"`), f); }
});
