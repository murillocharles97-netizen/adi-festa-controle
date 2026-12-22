'use strict';
// Loja Online 2.0 no Emulator, com dados fictícios: liberação "storefront2", estrutura nova publicada com mais vendidos,
// app anterior que não apaga nada, troca de estrutura com a versão anterior guardada (uma gravação, uma leitura sob
// pedido), isolamento entre empresas e Espaços e Regras que negam acesso direto do app à versão guardada.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), { randomUUID } = require('node:crypto');
if (!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw Error('Only local emulator allowed');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing'), sdk = require('firebase/firestore');
const req = require('node:module').createRequire(require('node:path').resolve('functions/package.json'));
const { initializeApp, deleteApp } = req('firebase-admin/app'), { getFirestore } = req('firebase-admin/firestore');
const { onlineStoreService, storeId } = require('../../functions/src/services/online-store-service');
const pilotGrants = require('../../functions/src/services/store-pilot-grants');
const T = require('../../functions/src/shared/storefront-theme');

const projectId = process.env.GCLOUD_PROJECT || 'adi-festa-variations-test';
let env, app, db, store;
test.before(async () => {
  env = await initializeTestEnvironment({ projectId, firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') } });
  app = initializeApp({ projectId }, 'loja2-' + Date.now()); db = getFirestore(app); store = onlineStoreService(db);
});
test.after(async () => { await env?.cleanup(); if (app) await deleteApp(app); });

const NAMES = { bolos: ['Bolo de cenoura', 'Bolo de fubá', 'Bolo red velvet'], doces: ['Brigadeiro', 'Beijinho', 'Bombom'], tortas: ['Torta de limão', 'Torta holandesa'], cafes: ['Café coado'] };
async function company(features) {
  const id = randomUUID().slice(0, 8), bid = 'qa-loja2-' + id, owner = 'qa-dona-' + id, manager = 'qa-gerente-' + id, spaceId = 'qa-espaco-' + id, root = db.doc('businesses/' + bid);
  const products = Object.entries(NAMES).flatMap(([cat, names]) => names.map((nome, i) => ({ id: `qa-${cat}-${i}`, nome, categoria: cat[0].toUpperCase() + cat.slice(1), preco: 12 + i, imageUrl: i < 2 ? `https://img.exemplo.test/${cat}-${i}.webp` : '' })));
  await Promise.all([
    root.set({ active: true, ownerId: owner, workspaceGeneration: 0, subscription: { planId: 'internal', status: 'active' }, legacyAccessDisabled: true }),
    db.doc('users/' + owner).set({ businessId: bid, active: true, role: 'owner' }), root.collection('members').doc(owner).set({ status: 'active', role: 'owner' }),
    db.doc('users/' + manager).set({ businessId: bid, active: true, role: 'manager' }),
    root.collection('members').doc(manager).set({ status: 'active', role: 'manager', spaceAccess: 'all', permissions: { 'products.edit': true, 'products.view': true } }),
    db.doc('financialSpaces/' + spaceId).set({ id: spaceId, businessId: bid, linkedBusinessId: bid, active: true, capabilities: { sales: true, inventory: true, products: true } }),
    ...products.map(p => root.collection('products').doc(p.id).set({ ...p, businessId: bid, workspaceGeneration: 0, itemKind: 'product', productType: 'simple', ativo: true, estoqueAtual: 5, spaceAccessMode: 'all_spaces' }))
  ]);
  if (features) await db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: () => Date.now(), data: { businessId: bid, workspaceGeneration: 0, expectedRevision: 0, features } }));
  const request = (data, uid = owner) => ({ auth: { uid }, data: { businessId: bid, workspaceGeneration: 0, spaceId, ...data } });
  const ids = products.map(p => p.id);
  const items = products.map(p => ({ productId: p.id, category: p.categoria, productImage: p.imageUrl, active: true, featured: p.id === 'qa-bolos-0' }));
  const params = { slug: 'qa-' + id, productIds: ids, settings: { publicName: 'Doceria Exemplo', welcomeText: 'Doces feitos em casa.', checkoutEnabled: false, pickupEnabled: true } };
  return { bid, owner, manager, spaceId, root, request, ids, items, params, ref: root.collection('onlineStores').doc(storeId(spaceId)) };
}
const ALL = { storefront: true, bannerEditor: true, consumerAccess: false, onlineLoyalty: false, templates: true, storefront2: true };
const layoutFor = (f, id, extra = {}) => {
  const g = T.generate(id, { items: f.items, storeName: 'Doceria Exemplo', welcomeText: 'Doces feitos em casa.', banners: [], settings: { pickupEnabled: true } });
  return { version: 2, featured: true, banners: g.banners || [], theme: g.theme, sections: g.sections, collections: g.collections, photos: {}, ...extra };
};
async function created(f, layout, extra = {}) {
  const a = await store.save(f.request({ ...f.params, action: 'activate', confirmed: true }));
  return store.save(f.request({ ...f.params, action: 'save', revision: a.store.revision, layoutBlocks: 2, presentation: { storefrontLayout: layout }, ...extra }));
}
const previousDoc = f => f.ref.collection('layoutVersions').doc('anterior').get();

test('com a liberação: a Vitrine é guardada e publicada com mais vendidos só da loja', async () => {
  const f = await company(ALL);
  const layout = layoutFor(f, 'marca', { rank: ['qa-bolos-0', 'qa-doces-1', 'qa-outra-empresa', 'qa-tortas-0', 'qa-bolos-1'] });
  layout.sections.push({ id: 's-mv', type: 'bestsellers', exclude: ['qa-tortas-0'] });
  const saved = await created(f, layout);
  const draft = saved.store.presentation.storefrontLayout;
  assert.equal(draft.theme.template, 'marca');
  assert.deepEqual(draft.sections.map(s => s.type), layout.sections.map(s => s.type));
  assert.deepEqual(draft.rank, ['qa-bolos-0', 'qa-doces-1', 'qa-tortas-0', 'qa-bolos-1'], 'id fora da loja é podado');
  const pub = await store.save(f.request({ ...f.params, action: 'publish', confirmed: true, published: true, revision: saved.store.revision, layoutBlocks: 2 }));
  const live = (await db.doc('publicCatalogs/' + pub.store.publicToken).get()).data();
  assert.equal(live.storefrontLayout.theme.template, 'marca');
  assert.ok(live.storefrontLayout.sections.some(s => s.type === 'story'));
  assert.deepEqual(live.storefrontLayout.rank, ['qa-bolos-0', 'qa-doces-1', 'qa-bolos-1'], 'o público só recebe o que a loja mostra');
  assert.equal((await previousDoc(f)).exists, false, 'criar a loja não guarda versão anterior');
});

test('app anterior (layoutBlocks 1) salva por cima sem apagar a estrutura, as seções novas e o ranking', async () => {
  const f = await company(ALL), saved = await created(f, layoutFor(f, 'shopping', { rank: ['qa-bolos-0', 'qa-doces-0', 'qa-tortas-0', 'qa-cafes-0'] }));
  const draft = saved.store.presentation.storefrontLayout;
  const old = { ...draft, theme: { ...draft.theme, template: 'essencial', colors: { ...draft.theme.colors, accent: '#336699' } }, sections: draft.sections.filter(s => !T.V2_SECTIONS.includes(s.type)) };
  delete old.rank; delete old.theme.header.nav; delete old.theme.card.button;
  const again = await store.save(f.request({ ...f.params, action: 'save', revision: saved.store.revision, layoutBlocks: 1, presentation: { storefrontLayout: old } }));
  const kept = again.store.presentation.storefrontLayout;
  assert.equal(kept.theme.template, 'shopping'); assert.equal(kept.theme.colors.accent, '#336699'); assert.equal(kept.theme.header.nav, 'faixa');
  assert.ok(kept.sections.some(s => s.type === 'bestsellers')); assert.deepEqual(kept.rank, draft.rank);
  // App antes da V242.30 (sem marca nenhuma) também não apaga.
  const older = await store.save(f.request({ ...f.params, action: 'save', revision: again.store.revision, presentation: { storefrontLayout: old } }));
  assert.equal(older.store.presentation.storefrontLayout.theme.template, 'shopping');
});

test('sem a liberação "storefront2": nada da Loja 2.0 é criado nem publicado', async () => {
  const f = await company({ ...ALL, storefront2: false });
  const saved = await created(f, layoutFor(f, 'marca', { rank: ['qa-bolos-0'] }), { keepPrevious: true });
  const draft = saved.store.presentation.storefrontLayout;
  assert.equal(draft.theme, undefined, 'a estrutura nova não entra');
  assert.ok(!draft.sections.some(s => T.V2_SECTIONS.includes(s.type)));
  assert.equal(draft.rank, undefined);
  await assert.rejects(store.save(f.request({ action: 'layout_previous' })), { code: 'permission-denied' });
  const pub = await store.save(f.request({ ...f.params, action: 'publish', confirmed: true, published: true, revision: saved.store.revision, layoutBlocks: 2 }));
  const live = (await db.doc('publicCatalogs/' + pub.store.publicToken).get()).data();
  assert.doesNotMatch(JSON.stringify(live.storefrontLayout || {}), /"(strip|bestsellers|spotlights|story)"|"rank"/);
  assert.equal((await previousDoc(f)).exists, false);
});

test('liberação desligada depois: a próxima publicação não traz de volta o banner de um bloco oculto', async () => {
  const f = await company(ALL), image = { source: 'product', productId: 'qa-bolos-0' };
  const banner = (id, title) => ({ id, model: 'split', active: true, kicker: '', title, text: '', button: 'Ver', target: { type: 'catalog' }, images: [image], colors: { bg: '#fff1cc', fg: '#4a2a00' } });
  const layout = layoutFor(f, 'shopping', { banners: [banner('b-ok', 'À mostra'), banner('b-oculto', 'Guardado')] });
  layout.sections.push({ id: 's-guardado', type: 'banner', banner: 'b-oculto', hidden: true });
  const saved = await created(f, layout);
  const publish = revision => store.save(f.request({ ...f.params, action: 'publish', confirmed: true, published: true, revision, layoutBlocks: 2 }));
  const titles = async token => (await db.doc('publicCatalogs/' + token).get()).data().storefrontLayout.banners.map(b => b.title);
  const on = await publish(saved.store.revision);
  assert.deepEqual(await titles(on.store.publicToken), ['À mostra']);
  await db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: () => Date.now(), data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision: 1, features: { ...ALL, storefront2: false } } }));
  const off = await publish(on.store.revision);
  assert.deepEqual(await titles(off.store.publicToken), ['À mostra']);
  // Com "templates" também desligado, salvar o texto da loja não apaga o banner guardado: ele só não vai para a loja.
  await db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: () => Date.now(), data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision: 2, features: { ...ALL, templates: false, storefront2: false } } }));
  const text = await store.save(f.request({ ...f.params, action: 'save', revision: off.store.revision, layoutBlocks: 2, settings: { ...f.params.settings, welcomeText: 'Texto novo' }, presentation: { storefrontLayout: off.store.presentation.storefrontLayout } }));
  const draft = text.store.presentation.storefrontLayout;
  assert.deepEqual(draft.banners.map(b => b.title), ['À mostra', 'Guardado'], 'o rascunho mantém o banner guardado');
  assert.ok(draft.sections.some(s => s.banner === 'b-oculto' && s.hidden));
  const last = await publish(text.store.revision);
  assert.deepEqual(await titles(last.store.publicToken), ['À mostra']);
});

test('troca de estrutura: guarda uma versão anterior, lida só pelo proprietário e só quando ele pede', async () => {
  const f = await company(ALL), first = await created(f, layoutFor(f, 'marca'));
  const before = first.store.presentation.storefrontLayout;
  assert.deepEqual(await store.save(f.request({ action: 'layout_previous' })), { layout: null }, 'sem troca, nada guardado');
  const switched = await store.save(f.request({ ...f.params, action: 'save', revision: first.store.revision, layoutBlocks: 2, keepPrevious: true, presentation: { storefrontLayout: layoutFor(f, 'shopping') } }));
  assert.equal(switched.store.presentation.storefrontLayout.theme.template, 'shopping');
  const doc = (await previousDoc(f)).data();
  assert.deepEqual(doc.layout, before, 'cópia exata do rascunho anterior');
  assert.equal(doc.structure, 'marca'); assert.equal(doc.businessId, f.bid); assert.equal(doc.spaceId, f.spaceId); assert.equal(doc.workspaceGeneration, 0);
  const back = await store.save(f.request({ action: 'layout_previous' }));
  assert.deepEqual(back.layout, before); assert.equal(back.structure, 'marca');
  // Salvar sem trocar de estrutura não regrava a cópia.
  const plain = await store.save(f.request({ ...f.params, action: 'save', revision: switched.store.revision, layoutBlocks: 2, presentation: { storefrontLayout: switched.store.presentation.storefrontLayout } }));
  assert.equal((await previousDoc(f)).data().structure, 'marca');
  assert.ok(plain.store.revision > switched.store.revision);
  // Gerente com permissão de produtos não lê a versão guardada (só o proprietário configura a loja).
  await assert.rejects(store.save(f.request({ action: 'layout_previous' }, f.manager)), { code: 'permission-denied' });
  // Outra empresa: o mesmo dono de outra empresa não alcança esta loja.
  const g = await company(ALL);
  await assert.rejects(store.save(g.request({ action: 'layout_previous', businessId: f.bid })), { code: 'permission-denied' });
  // Outro Espaço da mesma empresa: loja diferente, nada guardado.
  const other = 'qa-espaco-2-' + f.bid.slice(-8);
  await db.doc('financialSpaces/' + other).set({ id: other, businessId: f.bid, linkedBusinessId: f.bid, active: true, capabilities: { sales: true, products: true } });
  assert.deepEqual(await store.save(f.request({ action: 'layout_previous', spaceId: other })), { layout: null });
  // Regras: nem o proprietário lê ou grava direto pelo app; a liberação continua só do servidor.
  const owner = env.authenticatedContext(f.owner).firestore();
  await assertFails(sdk.getDoc(sdk.doc(owner, `businesses/${f.bid}/onlineStores/${storeId(f.spaceId)}/layoutVersions/anterior`)));
  await assertFails(sdk.setDoc(sdk.doc(owner, `businesses/${f.bid}/onlineStores/${storeId(f.spaceId)}/layoutVersions/anterior`), { layout: {} }));
  await assertFails(sdk.setDoc(sdk.doc(owner, `platformVersionPolicy/current/storePilotGrants/${f.bid}`), { features: ALL, revision: 9, workspaceGeneration: 0 }));
});

test('versão guardada de outra geração (empresa zerada) não volta', async () => {
  const f = await company(ALL), first = await created(f, layoutFor(f, 'direto'));
  await store.save(f.request({ ...f.params, action: 'save', revision: first.store.revision, layoutBlocks: 2, keepPrevious: true, presentation: { storefrontLayout: layoutFor(f, 'marca') } }));
  await f.ref.collection('layoutVersions').doc('anterior').update({ workspaceGeneration: 7 });
  assert.deepEqual(await store.save(f.request({ action: 'layout_previous' })), { layout: null });
});
