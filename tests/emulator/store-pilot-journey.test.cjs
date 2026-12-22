'use strict';
// Jornada do piloto da Loja Online no emulador, com dados fictícios: liberação por empresa no painel master,
// banners universais publicados, link de ativação, senha, sessão e resgate em pontos pelo contrato do Codex
// usando a identidade emitida pelo próprio serviço de acesso (sem identidade simulada).
const test = require('node:test'), assert = require('node:assert/strict'), { randomUUID } = require('node:crypto');
if (!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw Error('Only local emulator allowed');
const admin = require('node:module').createRequire(require('node:path').resolve('functions/package.json'));
const { initializeApp, deleteApp } = admin('firebase-admin/app'), { getFirestore } = admin('firebase-admin/firestore');
const { onlineLoyaltyConfig } = require('../../functions/src/services/online-loyalty-config');
const { onlineStoreService } = require('../../functions/src/services/online-store-service');
const { onlineOrderService } = require('../../functions/src/services/online-order-service');
const { storeCustomerAccessService } = require('../../functions/src/services/store-customer-access-service');
const pilotGrants = require('../../functions/src/services/store-pilot-grants');
const Theme = require('../../functions/src/shared/storefront-theme');
const engine = require('../../functions/src/shared/engagement-domain')({}).campaigns;

process.env.GCLOUD_PROJECT ||= 'demo-veconi-store-pilot';
const app = initializeApp({ projectId: 'demo-veconi-store-pilot' }, 'store-pilot'), db = getFirestore(app);
test.after(() => deleteApp(app));
let now = Date.parse('2026-12-06T15:00:00Z');
const clock = () => now;

async function company({ granted = {} } = {}) {
  const id = randomUUID().slice(0, 8), bid = 'qa-loja-' + id, owner = 'qa-dono-' + id, spaceId = 'qa-espaco-' + id;
  const campaignId = 'qa-campanha', clientId = 'qa-cliente', productId = 'qa-produto', root = db.doc('businesses/' + bid);
  const campaign = { id: campaignId, businessId: bid, workspaceGeneration: 0, type: 'points', status: 'active', published: true, startsAt: '2024-01-01', rule: { pointsAmount: 1, pointsAward: 1, pointsExpirationDays: null } };
  const event = { id: engine.eventId(campaignId, clientId, 'sale', 'qa-venda', 'earned'), operationId: 'qa-venda', businessId: bid, workspaceGeneration: 0, campaignId, clientId, engineVersion: 2, schemaVersion: 2,
    sourceType: 'sale', sourceId: 'qa-venda', transition: 'earned', status: 'confirmed', delta: { progress: 0, points: 200, rewards: 0 }, createdAt: new Date(now - 60000).toISOString() };
  const progress = engine.rebuildProgress({ campanhas: [campaign], eventosCampanha: [event], progressosCampanha: [] }, campaignId, clientId, bid);
  progress.workspaceGeneration = 0;
  await Promise.all([
    root.set({ active: true, ownerId: owner, workspaceGeneration: 0, subscription: { planId: 'internal', status: 'active' } }),
    db.doc('users/' + owner).set({ businessId: bid, active: true, role: 'owner' }), root.collection('members').doc(owner).set({ status: 'active', role: 'owner' }),
    db.doc('financialSpaces/' + spaceId).set({ id: spaceId, businessId: bid, linkedBusinessId: bid, active: true, capabilities: { sales: true, inventory: true, products: true } }),
    root.collection('campaigns').doc(campaignId).set(campaign), root.collection('campaignEvents').doc(event.id).set(event), root.collection('campaignProgress').doc(progress.id).set(progress),
    root.collection('clients').doc(clientId).set({ id: clientId, businessId: bid, workspaceGeneration: 0, active: true, nome: 'Marina Teste', normalizedPhone: '5511987650000', customerSpaceIds: [spaceId], saldo: 0 }),
    root.collection('products').doc(productId).set({ id: productId, businessId: bid, workspaceGeneration: 0, itemKind: 'product', productType: 'simple', ativo: true, nome: 'Vela aromática', estoqueAtual: 3, estoque: 3, totalStock: 3, preco: 39.9 })
  ]);
  if (Object.keys(granted).length) await db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: clock, data: { businessId: bid, workspaceGeneration: 0, expectedRevision: 0, features: granted } }));
  const req = (data, uid = owner) => ({ auth: { uid }, data: { businessId: bid, workspaceGeneration: 0, ...data } });
  const store = onlineStoreService(db), loyalty = onlineLoyaltyConfig(db), access = storeCustomerAccessService(db, { now: clock, pepper: 'qa-pepper' });
  const orders = onlineOrderService(db, { clock, consumerIdentity: access.consumerIdentity });
  const params = { spaceId, slug: 'qa-' + id, confirmed: true, productIds: [productId], settings: { publicName: 'Ateliê Fictício', checkoutEnabled: true, pickupEnabled: true } };
  return { bid, owner, spaceId, clientId, productId, root, req, store, loyalty, access, orders, params };
}
const banner = productId => ({ id: 'b1', model: 'split', active: true, kicker: 'Novidade', title: 'Vela aromática da semana', text: '', button: 'Ver produto',
  target: { type: 'product', id: productId }, images: [{ source: 'product', productId, focus: { x: 50, y: 50 }, zoom: 1 }], colors: { bg: '#f3e8eb', fg: '#4d2331' }, options: { side: 'end', frame: 'fill', align: 'start' } });
const loyaltyBanner = { id: 'b2', model: 'loyalty', active: true, kicker: '', title: 'Seus pontos viram produtos', text: '', button: 'Ver resgatáveis', target: { type: 'loyalty' }, images: [], colors: { bg: '#fdf3d7', fg: '#5c3d00' }, options: {} };

async function publishPilot(f) {
  await f.loyalty.manage(f.req({ action: 'setCampaign', campaignId: 'qa-campanha' }));
  await f.loyalty.manage(f.req({ action: 'setOffer', productId: f.productId, variantId: null, unitPoints: 60 }));
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' }));
  const saved = await f.store.save(f.req({ ...f.params, action: 'save', revision: activated.store.revision, presentation: { storefrontLayout: { version: 2, featured: true, banners: [banner(f.productId), loyaltyBanner] } } }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: saved.store.revision }));
  return activated.store.publicToken;
}

test('empresa liberada: banners universais, link de ativação, senha e resgate em pontos com a identidade real', async () => {
  const f = await company({ granted: { storefront: true, bannerEditor: true, consumerAccess: true, onlineLoyalty: true } });
  assert.equal((await f.store.save(f.req({ spaceId: f.spaceId, action: 'layout_support' }))).storefrontLayoutVersion, 2);
  const token = await publishPilot(f);
  const live = (await db.doc('publicCatalogs/' + token).get()).data();
  assert.deepEqual(live.storefrontPilot, { visual: 2, consumerAccess: true, onlineLoyalty: true });
  assert.deepEqual(live.storefrontLayout.banners.map(b => b.model), ['split', 'loyalty']);
  assert.equal((await f.store.load(f.req({ spaceId: f.spaceId }))).pilot.bannerEditor, true);

  const link = await f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId }));
  assert.match(link.path, new RegExp(`^catalogo\\.html\\?loja=qa-[a-z0-9]+#ativar=[A-Za-z0-9_-]{43}$`));
  assert.equal(link.firstName, 'Marina');
  const ativar = link.path.split('#ativar=')[1], device = 'qa-device-celular-0001';
  const shop = (action, data = {}) => f.access.consumer({ data: { catalogToken: token, action, device, ...data }, rawRequest: { ip: '10.0.0.1', headers: {} } });
  const first = await shop('activate', { token: ativar, password: 'marina-2026' });
  assert.equal(first.customer.firstName, 'Marina'); assert.equal(first.customer.loyalty, true); assert.equal(first.clientId, undefined, 'a loja nunca recebe o id interno');
  assert.equal((await shop('session', { sessionToken: first.sessionToken })).customer.firstName, 'Marina');
  const login = await shop('login', { phone: '(11) 98765-0000', password: 'marina-2026' });

  const points = (action, data = {}) => f.orders.loyalty.consumer({ data: { catalogToken: token, action, sessionToken: login.sessionToken, ...data } });
  assert.equal((await points('wallet')).wallet.availablePoints, 200);
  const { offers } = await points('offers');
  assert.equal(offers[0].unitPoints, 60);
  const items = [{ catalogItemId: offers[0].catalogItemId, quantity: 1 }], quote = await points('preview', { items });
  const { order } = await points('submit', { items, quoteVersion: quote.quoteVersion, operationId: randomUUID() });
  assert.equal(order.orderStatus, 'recebido');
  const confirmed = await f.orders.loyalty.manage(f.req({ id: order.id, revision: order.revision, action: 'confirm' }));
  assert.equal(confirmed.order.orderStatus, 'entregue');
  assert.equal((await points('wallet')).wallet.availablePoints, 140);
  assert.equal((await points('history')).orders[0].id, order.id);

  // Bloqueio pelo lojista: a loja deixa de reconhecer a sessão e um pedido pendente não é confirmado.
  const pending = (await points('submit', { items, quoteVersion: (await points('preview', { items })).quoteVersion, operationId: randomUUID() })).order;
  await f.access.manage(f.req({ action: 'revoke', clientId: f.clientId }));
  await assert.rejects(points('wallet'), { code: 'unauthenticated' });
  await assert.rejects(f.orders.loyalty.manage(f.req({ id: pending.id, revision: pending.revision, action: 'confirm' })));
  assert.equal((await f.access.manage(f.req({ action: 'status', clientId: f.clientId }))).account.status, 'revoked');
  // Novo link reativa o mesmo vínculo: o histórico continua o mesmo.
  const again = await f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId }));
  const back = await shop('activate', { token: again.path.split('#ativar=')[1], password: 'marina-nova-7' });
  const history = await f.orders.loyalty.consumer({ data: { catalogToken: token, action: 'history', sessionToken: back.sessionToken } });
  assert.ok(history.orders.some(o => o.id === order.id));
});

const ALL = { storefront: true, bannerEditor: true, consumerAccess: true, onlineLoyalty: true };
const TPL = { ...ALL, templates: true };
const DAY = 24 * 60 * 60 * 1000;
const grant = (f, features, expectedRevision) => db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: clock, data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision, features } }));
// A Function devolve HttpsError: é o código que a vitrine usa para pedir novo login (INTERNAL faria a loja perder o rumo).
const https = code => error => error?.constructor?.name === 'HttpsError' && error.code === code;
function shopper(f, token, device = 'qa-device-celular-0002') {
  const shop = (action, data = {}, dev = device) => f.access.consumer({ data: { catalogToken: token, action, device: dev, ...data }, rawRequest: { ip: '10.0.0.2', headers: {} } });
  const points = (sessionToken, action, data = {}) => f.orders.loyalty.consumer({ data: { catalogToken: token, action, sessionToken, ...data } });
  const login = () => shop('login', { phone: '11987650000', password: 'marina-2026' }).then(r => r.sessionToken);
  return { shop, points, login };
}
async function activate(f, shop) {
  const link = await f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId }));
  return (await shop('activate', { token: link.path.split('#ativar=')[1], password: 'marina-2026' })).sessionToken;
}

test('resgate: sessão encerrada, vencida ou ilegível devolve UNAUTHENTICATED; vínculo de outra geração ou sem Espaço não vale', async () => {
  const f = await company({ granted: ALL });
  const token = await publishPilot(f), start = now, { shop, points, login } = shopper(f, token);
  const a = await activate(f, shop), b = (await shop('login', { phone: '11987650000', password: 'marina-2026' }, 'qa-device-notebook-0002')).sessionToken;
  await shop('logoutAll', { sessionToken: b });
  for (const old of [a, b]) await assert.rejects(points(old, 'wallet'), https('unauthenticated'));
  let c = await login();
  const sessionRef = f.root.collection('storeCustomerSessions').doc(require('node:crypto').createHash('sha256').update(c).digest('hex'));
  await sessionRef.update({ expiresAt: 'sem-data' });
  await assert.rejects(points(c, 'wallet'), https('unauthenticated'));
  await assert.rejects(shop('session', { sessionToken: c }), https('unauthenticated'));
  c = await login();
  now = start + 91 * DAY;
  try { await assert.rejects(points(c, 'wallet'), https('unauthenticated')); } finally { now = start; }
  // O vínculo vale só na geração da empresa em que a senha foi criada.
  const account = f.root.collection('storeCustomerAccounts').doc(f.clientId);
  await account.update({ workspaceGeneration: 7 });
  await assert.rejects(points(c, 'wallet'), https('unauthenticated'));
  await assert.rejects(login(), https('unauthenticated'));
  await account.update({ workspaceGeneration: 0 });
  // Cadastro sem Espaço: só o Espaço da loja do link emitido pelo lojista; sem ele, nenhum (nunca o Espaço da vitrine).
  assert.equal((await account.get()).data().spaceId, f.spaceId);
  await f.root.collection('clients').doc(f.clientId).update({ customerSpaceIds: [] });
  assert.equal((await points(c, 'wallet')).wallet.availablePoints, 200);
  await account.update({ spaceId: null });
  await assert.rejects(points(c, 'wallet'), https('permission-denied'));
});

test('pausa no painel master vale dentro da transação: nada novo, o cliente acompanha e cancela, o lojista atende o pendente', async () => {
  const f = await company({ granted: ALL });
  const token = await publishPilot(f), { shop, points } = shopper(f, token), c = await activate(f, shop);
  const items = [{ catalogItemId: (await points(c, 'offers')).offers[0].catalogItemId, quantity: 1 }];
  const ask = async () => (await points(c, 'submit', { items, quoteVersion: (await points(c, 'preview', { items })).quoteVersion, operationId: randomUUID() })).order;
  const first = await ask(), second = await ask();
  // Cliente passou para outro Espaço: nem a loja nem a confirmação do lojista aceitam o vínculo antigo.
  await f.root.collection('clients').doc(f.clientId).update({ customerSpaceIds: ['qa-espaco-outro'] });
  await assert.rejects(points(c, 'wallet'), https('permission-denied'));
  await assert.rejects(f.orders.loyalty.manage(f.req({ id: first.id, revision: first.revision, action: 'confirm' })));
  await f.root.collection('clients').doc(f.clientId).update({ customerSpaceIds: [f.spaceId] });
  // Resgates pausados: a sessão já aberta não consulta ofertas nem pede nada novo.
  const paused = await grant(f, { storefront: true, bannerEditor: true, consumerAccess: true }, 1);
  for (const action of ['offers', 'preview', 'submit']) await assert.rejects(points(c, action, { items, quoteVersion: 'qa', operationId: randomUUID() }), https('failed-precondition'));
  assert.ok((await points(c, 'history')).orders.some(o => o.id === first.id));
  assert.equal((await points(c, 'cancel', { id: first.id, revision: first.revision })).order.orderStatus, 'cancelado');
  assert.equal((await f.orders.loyalty.manage(f.req({ id: second.id, revision: second.revision, action: 'confirm' }))).order.orderStatus, 'entregue');
  // Acesso de clientes desligado: não entra e a sessão aberta para de valer.
  await grant(f, { storefront: true }, paused.revision);
  await assert.rejects(shop('login', { phone: '11987650000', password: 'marina-2026' }), { code: 'failed-precondition' });
  await assert.rejects(points(c, 'wallet'), https('failed-precondition'));
});

test('desligar o piloto e publicar volta ao visual anterior; nada guardado é apagado e religar recupera os banners', async () => {
  const f = await company();
  const slide = (template, active) => ({ template, title: 'Ofertas da semana', description: '', button: 'Ver', target: 'catalog', active, imageUrl: '' });
  const v1 = { version: 1, featured: true, slides: [slide('offers', true)], secondary: slide('easy', false) };
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' })), token = activated.store.publicToken;
  const live = async () => (await db.doc('publicCatalogs/' + token).get()).data(), revision = async () => (await f.store.load(f.req({ spaceId: f.spaceId }))).store.revision;
  await f.store.save(f.req({ ...f.params, action: 'save', revision: activated.store.revision, presentation: { storefrontLayout: v1 } }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const before = await live();
  assert.equal(before.storefrontLayout.version, 1);
  // Sem liberação, o servidor recusa preço em pontos.
  await assert.rejects(f.loyalty.manage(f.req({ action: 'setCampaign', campaignId: 'qa-campanha' })), { code: 'failed-precondition' });
  const on = await grant(f, ALL, 0);
  await f.loyalty.manage(f.req({ action: 'setCampaign', campaignId: 'qa-campanha' }));
  await f.loyalty.manage(f.req({ action: 'setOffer', productId: f.productId, variantId: null, unitPoints: 60 }));
  const v2 = { version: 2, featured: true, banners: [banner(f.productId)] };
  await f.store.save(f.req({ ...f.params, action: 'save', revision: await revision(), presentation: { storefrontLayout: v2 } }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const pilot = await live();
  assert.equal(pilot.storefrontLayout.version, 2); assert.equal(pilot.loyaltyCampaignId, 'qa-campanha'); assert.equal(pilot.items[0].onlineLoyaltyOffer.unitPoints, 60);
  // Desliga tudo; uma tela antiga ainda manda o layout novo ao publicar.
  const off = await grant(f, {}, on.revision);
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision(), presentation: { storefrontLayout: v2 } }));
  const back = await live();
  assert.deepEqual(back.storefrontLayout, before.storefrontLayout);
  assert.equal(back.storefrontPilot, undefined); assert.equal(back.loyaltyCampaignId, undefined);
  assert.ok(back.items.every(item => !item.onlineLoyaltyOffer));
  const kept = (await f.store.load(f.req({ spaceId: f.spaceId }))).store.presentation;
  assert.equal(kept.storefrontLayout.version, 2); assert.equal(kept.storefrontLayoutV1.version, 1); assert.equal(kept.storefrontLayoutV2.banners[0].id, 'b1');
  await grant(f, ALL, off.revision);
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const again = await live();
  assert.deepEqual(again.storefrontLayout.banners.map(b => b.id), ['b1']); assert.equal(again.items[0].onlineLoyaltyOffer.unitPoints, 60);
});

test('template da loja: rascunho não muda a loja no ar; publicar leva o tema; desligar volta ao anterior e religar recupera', async () => {
  const f = await company();
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' })), token = activated.store.publicToken;
  const live = async () => (await db.doc('publicCatalogs/' + token).get()).data(), revision = async () => (await f.store.load(f.req({ spaceId: f.spaceId }))).store.revision;
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: activated.store.revision }));
  const before = await live();
  const on = await grant(f, TPL, 0);
  const g = Theme.generate('criativo', { items: [{ productId: f.productId, category: 'Velas', productImage: '' }] });
  g.collections.push({ id: 'c-aniversario', name: 'Aniversário', mode: 'manual', category: '', include: [f.productId], exclude: [], order: [], menu: true, hidden: false });
  const draft = { ...g, version: 2, featured: true, banners: [banner(f.productId)], photos: { [f.productId]: { source: 'catalog', fit: 'contain', positionX: 50, positionY: 40, zoom: 1.2 } } };
  await f.store.save(f.req({ ...f.params, action: 'save', revision: await revision(), presentation: { storefrontLayout: draft } }));
  assert.deepEqual(await live(), before, 'rascunho não aparece na loja');
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const pub = await live();
  assert.equal(pub.storefrontLayout.theme.template, 'criativo');
  assert.deepEqual(pub.storefrontLayout.collections.map(c => c.id), g.collections.map(c => c.id));
  assert.equal(pub.storefrontLayout.photos[f.productId].zoom, 1.2);
  assert.equal(pub.items.length, before.items.length, 'mesmos produtos'); assert.equal(pub.items[0].salePrice, before.items[0].salePrice, 'aparência não muda preço');
  const changed = { ...draft, theme: { ...draft.theme, template: 'imersivo' } };
  await f.store.save(f.req({ ...f.params, action: 'save', revision: await revision(), presentation: { storefrontLayout: changed } }));
  assert.equal((await live()).storefrontLayout.theme.template, 'criativo', 'troca de template fica no rascunho');
  const off = await grant(f, {}, on.revision);
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const back = await live();
  assert.deepEqual(back.storefrontLayout, before.storefrontLayout); assert.equal(back.storefrontPilot, undefined);
  assert.equal((await f.store.load(f.req({ spaceId: f.spaceId }))).store.presentation.storefrontLayout.theme.template, 'imersivo', 'nada é apagado');
  await grant(f, TPL, off.revision);
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  assert.equal((await live()).storefrontLayout.theme.template, 'imersivo');
});

test('liberação própria dos templates: com só o editor de banners, o painel de antes não publica nem apaga o template', async () => {
  const f = await company();
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' })), token = activated.store.publicToken;
  const live = async () => (await db.doc('publicCatalogs/' + token).get()).data(), saved = async () => (await f.store.load(f.req({ spaceId: f.spaceId }))).store;
  const g = Theme.generate('essencial', { items: [{ productId: f.productId, category: 'Velas', productImage: '' }] });
  const themed = { ...g, version: 2, featured: true, banners: [banner(f.productId)] };
  // Só o editor de banners: o template enviado é ignorado; nada vai para a loja.
  const r1 = await grant(f, ALL, 0);
  assert.equal(r1.features.templates, false);
  await f.store.save(f.req({ ...f.params, action: 'save', revision: (await saved()).revision, presentation: { storefrontLayout: themed } }));
  assert.equal((await saved()).presentation.storefrontLayout.theme, undefined, 'sem liberação não grava template');
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: (await saved()).revision }));
  assert.equal((await live()).storefrontLayout.theme, undefined);
  assert.deepEqual((await live()).storefrontLayout.banners.map(b => b.id), ['b1'], 'banners universais seguem');
  // Liga templates, grava e publica.
  const r2 = await grant(f, TPL, r1.revision);
  await f.store.save(f.req({ ...f.params, action: 'save', revision: (await saved()).revision, presentation: { storefrontLayout: themed } }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: (await saved()).revision }));
  assert.equal((await live()).storefrontLayout.theme.template, 'essencial');
  // Desliga só templates; o painel de antes salva banners sem os extras: o template guardado continua, a loja sai sem ele.
  const r3 = await grant(f, ALL, r2.revision);
  const plain = { version: 2, featured: true, banners: [banner(f.productId)] };
  await f.store.save(f.req({ ...f.params, action: 'save', revision: (await saved()).revision, presentation: { storefrontLayout: plain } }));
  assert.equal((await saved()).presentation.storefrontLayout.theme.template, 'essencial', 'template guardado não é apagado');
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: (await saved()).revision }));
  const off = await live();
  assert.equal(off.storefrontLayout.theme, undefined); assert.equal(off.storefrontLayout.sections, undefined);
  assert.equal(off.storefrontPilot.visual, 2, 'novo visual continua');
  // Religa: volta igual.
  await grant(f, TPL, r3.revision);
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: (await saved()).revision }));
  assert.equal((await live()).storefrontLayout.theme.template, 'essencial');
});

test('V242.30 editor por blocos: grava no rascunho, publica separado, app anterior não apaga e outra empresa não mexe', async () => {
  const f = await company({ granted: TPL }), other = await company({ granted: TPL });
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' })), token = activated.store.publicToken;
  const live = async () => (await db.doc('publicCatalogs/' + token).get()).data(), saved = async () => (await f.store.load(f.req({ spaceId: f.spaceId }))).store;
  const save = (layout, extra = { layoutBlocks: 1 }) => saved().then(s => f.store.save(f.req({ ...f.params, action: 'save', revision: s.revision, ...extra, presentation: { storefrontLayout: layout } })));
  const publish = () => saved().then(s => f.store.save(f.req({ ...f.params, action: 'publish', published: true, layoutBlocks: 1, revision: s.revision })));
  const g = Theme.generate('essencial', { items: [{ productId: f.productId, category: 'Velas', productImage: '' }] });
  const b3 = { ...banner(f.productId), id: 'b3', title: 'Faixa guardada' };
  const plain = { ...g, version: 2, featured: true, banners: [banner(f.productId), b3] };
  await save(plain); await publish();
  const before = await live();
  assert.ok(!before.storefrontLayout.sections.some(s => s.type === 'banner'));
  // Rascunho com banner entre as seções, banner oculto, fidelidade e ajustes de título e cards.
  const [first, ...rest] = g.sections;
  const blocks = { ...plain, sections: [first, { id: 's-b1', type: 'banner', banner: 'b1', size: 'faixa', title: '', hidden: false },
    { ...rest[0], look: { font: 'classica', card: 'g', colsM: 1 } }, { id: 's-b3', type: 'banner', banner: 'b3', size: 'medio', title: '', hidden: true },
    { id: 's-loy', type: 'loyalty', title: 'Pontos', text: 'Troque por produtos', button: 'Ver', hidden: false }, ...rest.slice(1)] };
  await save(blocks);
  const draft = (await saved()).presentation.storefrontLayout;
  assert.deepEqual(draft.sections.map(s => s.id), blocks.sections.map(s => s.id), 'blocos gravados no servidor, na ordem');
  assert.deepEqual(draft.sections[2].look, { font: 'classica', card: 'g', colsM: 1 });
  assert.deepEqual(await live(), before, 'loja publicada não muda antes de publicar');
  await publish();
  const pub = (await live()).storefrontLayout;
  assert.deepEqual(pub.sections.filter(s => ['banner', 'loyalty'].includes(s.type)).map(s => s.id), ['s-b1', 's-loy'], 'bloco oculto não vai ao ar');
  assert.deepEqual(pub.banners.map(b => b.id), ['b1'], 'banner do bloco oculto não volta para o carrossel');
  // App anterior à V242.30: manda o layout sem blocos novos nem ajustes; o servidor mantém os dois.
  const oldApp = { ...plain, sections: g.sections };
  await save(oldApp, {});
  const kept = (await saved()).presentation.storefrontLayout;
  assert.deepEqual(kept.sections.map(s => s.id), blocks.sections.map(s => s.id), 'app anterior não apaga blocos');
  assert.deepEqual(kept.sections[2].look, { font: 'classica', card: 'g', colsM: 1 }, 'app anterior não apaga ajustes');
  // App anterior apagando um banner: o bloco dele sai junto.
  await save({ ...oldApp, banners: [banner(f.productId)] }, {});
  assert.ok(!(await saved()).presentation.storefrontLayout.sections.some(s => s.id === 's-b3'));
  // App novo removendo os blocos de propósito: vale o que foi enviado.
  await save({ ...plain, sections: g.sections });
  const cleared = (await saved()).presentation.storefrontLayout;
  assert.ok(!cleared.sections.some(s => ['banner', 'loyalty'].includes(s.type) || s.look));
  // Outra empresa não grava nesta loja, nem com o próprio usuário.
  await assert.rejects(f.store.save(f.req({ ...f.params, action: 'save', layoutBlocks: 1, revision: (await saved()).revision, presentation: { storefrontLayout: blocks } }, other.owner)));
  assert.deepEqual((await saved()).presentation.storefrontLayout, cleared);
});

test('pedidos de nova senha: quem cuida de parte dos Espaços só vê os pedidos dos seus clientes', async () => {
  const f = await company({ granted: { storefront: true, consumerAccess: true } });
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: activated.store.revision }));
  const { shop } = shopper(f, activated.store.publicToken), seller = 'qa-vendedora-' + f.bid.slice(-8);
  await Promise.all([db.doc('users/' + seller).set({ businessId: f.bid, active: true, role: 'seller' }),
    f.root.collection('members').doc(seller).set({ status: 'active', role: 'seller', spaceAccess: 'selected', allowedSpaceIds: ['qa-espaco-outro'], permissions: { 'customers.edit': true } })]);
  await shop('requestReset', { phone: '11987650000' });
  const list = uid => f.access.manage(f.req({ action: 'resetRequests' }, uid)).then(r => r.requests.length);
  assert.equal(await list(f.owner), 1);
  assert.equal(await list(seller), 0);
  await f.root.collection('members').doc(seller).update({ allowedSpaceIds: [f.spaceId] });
  assert.equal(await list(seller), 1);
});

test('clientes e acessos: situação de todos numa leitura, sem telefone nem senha, e só dos clientes de quem cuida do Espaço', async () => {
  const f = await company({ granted: { storefront: true, consumerAccess: true } });
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' }));
  const pub = await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: activated.store.revision }));
  const other = 'qa-cliente-outro', outside = 'qa-cliente-fora', seller = 'qa-vendedora-' + f.bid.slice(-8);
  await Promise.all([
    f.root.collection('clients').doc(other).set({ id: other, businessId: f.bid, workspaceGeneration: 0, active: true, nome: 'Bia Exemplo', normalizedPhone: '5511987651111', customerSpaceIds: [f.spaceId] }),
    f.root.collection('clients').doc(outside).set({ id: outside, businessId: f.bid, workspaceGeneration: 0, active: true, nome: 'Caio Fictício', normalizedPhone: '5511987652222', customerSpaceIds: ['qa-espaco-outro'] }),
    db.doc('users/' + seller).set({ businessId: f.bid, active: true, role: 'seller' }),
    f.root.collection('members').doc(seller).set({ status: 'active', role: 'seller', spaceAccess: 'selected', allowedSpaceIds: [f.spaceId], permissions: { 'customers.edit': true } })]);
  const { shop } = shopper(f, pub.store.publicToken);
  // Marina: ativa. Bia: convite pendente. Caio (outro Espaço): convite pendente.
  const link = await f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId }));
  await shop('activate', { token: link.path.split('#ativar=')[1], password: 'marina-2026' });
  await f.access.manage(f.req({ action: 'issueLink', clientId: other }));
  await f.access.manage(f.req({ action: 'issueLink', clientId: outside }));
  await shop('requestReset', { phone: '11987650000' });
  const view = uid => f.access.manage(f.req({ action: 'overview' }, uid)).then(r => Object.fromEntries(r.clients.map(c => [c.clientId, c])));
  const all = await view(f.owner);
  assert.deepEqual(Object.keys(all).sort(), [outside, other, f.clientId].sort());
  assert.equal(all[f.clientId].access, 'active'); assert.equal(all[f.clientId].openLink, null); assert.ok(all[f.clientId].resetRequestedAt);
  assert.equal(all[other].access, 'none'); assert.equal(all[other].openLink.purpose, 'activate');
  assert.doesNotMatch(JSON.stringify(all), /phone|hash|salt|token|987650000/i, 'nada de telefone, senha ou token');
  const mine = await view(seller);
  assert.deepEqual(Object.keys(mine).sort(), [other, f.clientId].sort(), 'cliente de outro Espaço fica de fora');
  await f.root.collection('members').doc(seller).update({ permissions: {} });
  await assert.rejects(view(seller), { code: 'permission-denied' });
  // Bloquear muda a situação; um link usado não aparece mais como aberto.
  await f.access.manage(f.req({ action: 'revoke', clientId: f.clientId }));
  assert.equal((await view(f.owner))[f.clientId].access, 'blocked');
});

test('empresa sem liberação: loja e painel continuam como estão', async () => {
  const f = await company();
  assert.equal((await f.store.save(f.req({ spaceId: f.spaceId, action: 'layout_support' }))).storefrontLayoutVersion, 1);
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' }));
  // Banners universais de uma tela antiga ficam só guardados: não substituem nada nem vão para a loja.
  const kept = await f.store.save(f.req({ ...f.params, action: 'save', revision: activated.store.revision, presentation: { storefrontLayout: { version: 2, featured: true, banners: [banner(f.productId)] } } }));
  assert.equal(kept.store.presentation.storefrontLayout, undefined); assert.equal(kept.store.presentation.storefrontLayoutV2.version, 2);
  await assert.rejects(f.loyalty.manage(f.req({ action: 'setOffer', productId: f.productId, variantId: null, unitPoints: 60 })), { code: 'failed-precondition' });
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: kept.store.revision }));
  const live = (await db.doc('publicCatalogs/' + activated.store.publicToken).get()).data();
  assert.equal(live.storefrontPilot, undefined); assert.equal(live.storefrontLayout, undefined);
  await assert.rejects(f.access.consumer({ data: { catalogToken: activated.store.publicToken, action: 'login', phone: '11987650000', password: 'qualquer-1' } }), { code: 'failed-precondition' });
  await assert.rejects(f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId })), { code: 'failed-precondition' });
  assert.deepEqual((await f.access.manage(f.req({ action: 'pilot' }))).pilot, { storefront: false, bannerEditor: false, consumerAccess: false, onlineLoyalty: false, templates: false, storefront2: false });
});

test('painel master: dependências, revisão e pausa da liberação', async () => {
  const f = await company();
  const set = (features, expectedRevision) => db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: clock, data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision, features } }));
  await assert.rejects(set({ onlineLoyalty: true }, 0), { code: 'failed-precondition' });
  const on = await set({ storefront: true, consumerAccess: true }, 0);
  assert.equal(on.revision, 1);
  await assert.rejects(set({ storefront: true }, 0), { code: 'aborted' });
  const off = await set({ storefront: true }, 1);
  assert.deepEqual(off.features, { storefront: true, bannerEditor: false, consumerAccess: false, onlineLoyalty: false, templates: false, storefront2: false });
  assert.equal((await db.collection(`platformVersionPolicy/current/storePilotGrants/${f.bid}/revisions`).get()).size, 2);
  await f.root.update({ workspaceGeneration: 1 });
  assert.equal((await pilotGrants.readStorePilot(db, f.bid, 1)).features.storefront, false, 'outra geração começa desligada');
});

test('rollback na ordem corrigida: pausa, liquida com a publicação vigente, só então desliga e republica; contenção se a liquidação falhar', async () => {
  const start = now;
  try {
    const f = await company({ granted: ALL });
    const token = await publishPilot(f), { shop, points } = shopper(f, token), c = await activate(f, shop);
    const live = async () => (await db.doc('publicCatalogs/' + token).get()).data(), revision = async () => (await f.store.load(f.req({ spaceId: f.spaceId }))).store.revision;
    const items = [{ catalogItemId: (await points(c, 'offers')).offers[0].catalogItemId, quantity: 1 }];
    const ask = async () => (await points(c, 'submit', { items, quoteVersion: (await points(c, 'preview', { items })).quoteVersion, operationId: randomUUID() })).order;
    const a = await ask(), b = await ask(), stuck = await ask();
    const manage = (order, action) => f.orders.loyalty.manage(f.req({ id: order.id, revision: order.revision, action }));
    const hold = async order => (await f.root.collection('onlineOrderReservations').doc(order.id).get()).data().status;
    // 1. Pausa só os resgates: nada novo, a conta do cliente segue aberta e a publicação vigente não muda.
    const paused = await grant(f, { storefront: true, bannerEditor: true, consumerAccess: true }, 1);
    await assert.rejects(points(c, 'submit', { items, quoteVersion: 'qa', operationId: randomUUID() }), https('failed-precondition'));
    assert.ok((await points(c, 'history')).orders.some(o => o.id === stuck.id));
    assert.equal((await live()).loyaltyCampaignId, 'qa-campanha');
    // 2. Liquida os pendentes com essa publicação: confirma um e cancela outro.
    assert.equal((await manage(a, 'confirm')).order.orderStatus, 'entregue');
    assert.equal((await manage(b, 'cancel')).order.orderStatus, 'cancelado');
    // 3. Só então desliga as demais chaves e republica: visual anterior, sem pontos, nada apagado.
    await grant(f, {}, paused.revision);
    await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
    const back = await live();
    assert.equal(back.loyaltyCampaignId, undefined); assert.ok(back.items.every(item => !item.onlineLoyaltyOffer));
    assert.equal((await f.store.load(f.req({ spaceId: f.spaceId }))).store.presentation.storefrontLayout.banners.length, 2, 'os banners novos ficam guardados');
    assert.ok((await f.root.collection('storeCustomerAccounts').doc(f.clientId).get()).exists, 'a conta do cliente fica guardada');
    // Contenção: um pendente que ficou para trás não confirma mais (a campanha saiu da publicação), mas não prende nada.
    await assert.rejects(manage(stuck, 'confirm'), { code: 'failed-precondition', message: /Campanha indisponível/ });
    now += 31 * 60 * 1000;
    await require('../../functions/src/services/online-order-expiry').onlineOrderExpiry(db, { clock }).sweep();
    const expired = (await f.root.collection('catalogOrders').doc(stuck.id).get()).data();
    assert.equal(expired.reservationStatus, 'released'); assert.equal(await hold(stuck), 'released');
    assert.equal((await manage(expired, 'cancel')).order.orderStatus, 'cancelado', 'cancelar não depende da campanha publicada');
    // Só o pedido confirmado debitou pontos e consumiu estoque.
    assert.deepEqual([await hold(a), await hold(b)], ['consumed', 'released']);
    assert.equal((await f.root.collection('campaignRedemptions').get()).size, 1);
    assert.equal((await f.root.collection('catalogOrders').get()).size, 3);
  } finally { now = start; }
});

// Cenário da empresa piloto na V242.21: loja publicada antes da liberação (layout 1 com o banner Cesta), liberação das
// quatro novidades, editor novo salva só o banner de pontos, ainda sem programa de pontos escolhido, e publica.
test('loja já publicada antes da liberação: mesmo endereço e mesmos produtos, novo visual só ao publicar e volta possível', async () => {
  const f = await company();
  const slide = (template, active) => ({ template, title: 'Compre com facilidade', description: '', button: 'Escolher produtos', target: 'catalog', active, imageUrl: '' });
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' })), token = activated.store.publicToken;
  const live = async () => (await db.doc('publicCatalogs/' + token).get()).data(), revision = async () => (await f.store.load(f.req({ spaceId: f.spaceId }))).store.revision;
  await f.store.save(f.req({ ...f.params, action: 'save', revision: activated.store.revision, presentation: { storefrontLayout: { version: 1, featured: true, slides: [slide('easy', true)], secondary: slide('easy', false) } } }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const before = await live();
  assert.equal(before.storefrontLayout.version, 1); assert.equal(before.storefrontPilot, undefined);
  // Liberação no painel master: o painel passa para o editor novo e a loja só muda na próxima publicação.
  const on = await grant(f, ALL, 0);
  assert.equal((await f.store.save(f.req({ spaceId: f.spaceId, action: 'layout_support' }))).storefrontLayoutVersion, 2);
  await f.store.save(f.req({ ...f.params, action: 'save', revision: await revision(), presentation: { storefrontLayout: { version: 2, featured: true, banners: [loyaltyBanner] } } }));
  assert.deepEqual(await live(), before, 'liberar e salvar o rascunho não mexe na loja publicada');
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const pilot = await live();
  assert.deepEqual(pilot.storefrontPilot, { visual: 2, consumerAccess: true, onlineLoyalty: false });
  assert.equal(pilot.storefrontLayout.version, 2);
  assert.deepEqual(pilot.storefrontLayout.banners, [], 'sem programa de pontos escolhido, o banner de pontos fica guardado');
  assert.equal(pilot.catalogToken, token); assert.equal((await db.doc('publicCatalogSlugs/' + f.params.slug).get()).data().catalogToken, token);
  assert.deepEqual(pilot.items, before.items, 'mesmos produtos, preços e estoque');
  // Com o programa de pontos escolhido, a próxima publicação mostra o banner de pontos e os preços em pontos.
  await f.loyalty.manage(f.req({ action: 'setCampaign', campaignId: 'qa-campanha' }));
  await f.loyalty.manage(f.req({ action: 'setOffer', productId: f.productId, variantId: null, unitPoints: 60 }));
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const loyal = await live();
  assert.deepEqual(loyal.storefrontLayout.banners.map(b => b.id), ['b2']); assert.equal(loyal.storefrontPilot.onlineLoyalty, true);
  // O layout anterior continua guardado: desligar o novo visual e publicar devolve a loja de antes.
  assert.equal((await f.store.load(f.req({ spaceId: f.spaceId }))).store.presentation.storefrontLayoutV1.slides[0].template, 'easy');
  await grant(f, {}, on.revision);
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: await revision() }));
  const back = await live();
  assert.deepEqual(back.storefrontLayout, before.storefrontLayout); assert.equal(back.storefrontPilot, undefined); assert.equal(back.catalogToken, token);
});
