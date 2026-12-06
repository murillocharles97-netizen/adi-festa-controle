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

test('resgate recusa sessão encerrada ou vencida, troca de Espaço e chave desligada no painel master', async () => {
  const f = await company({ granted: { storefront: true, bannerEditor: true, consumerAccess: true, onlineLoyalty: true } });
  const token = await publishPilot(f), start = now;
  const shop = (action, data = {}, device = 'qa-device-celular-0002') => f.access.consumer({ data: { catalogToken: token, action, device, ...data }, rawRequest: { ip: '10.0.0.2', headers: {} } });
  // Igual à Function onlinePointsCheckout: a liberação é lida ao vivo antes do serviço do Codex.
  const checkout = async (sessionToken, action, data = {}) => {
    if (!(await f.access.storeContext(token)).loyalty) throw Object.assign(Error('sem liberação'), { code: 'failed-precondition' });
    return f.orders.loyalty.consumer({ data: { catalogToken: token, action, sessionToken, ...data } });
  };
  const link = await f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId }));
  const a = (await shop('activate', { token: link.path.split('#ativar=')[1], password: 'marina-2026' })).sessionToken;
  const b = (await shop('login', { phone: '11987650000', password: 'marina-2026' }, 'qa-device-notebook-0002')).sessionToken;
  const items = [{ catalogItemId: (await checkout(a, 'offers')).offers[0].catalogItemId, quantity: 1 }];
  const pending = (await checkout(a, 'submit', { items, quoteVersion: (await checkout(a, 'preview', { items })).quoteVersion, operationId: randomUUID() })).order;
  try {
    // Sair de todos os aparelhos: as duas sessões caem dentro da transação do resgate.
    await shop('logoutAll', { sessionToken: b });
    for (const old of [a, b]) await assert.rejects(checkout(old, 'wallet'), { code: 'unauthenticated' });
    const c = (await shop('login', { phone: '11987650000', password: 'marina-2026' })).sessionToken;
    assert.equal((await checkout(c, 'wallet')).wallet.availablePoints, 200);
    // Cliente passou para outro Espaço: nem a loja nem a confirmação do lojista aceitam o vínculo antigo.
    await f.root.collection('clients').doc(f.clientId).update({ customerSpaceIds: ['qa-espaco-outro'] });
    await assert.rejects(checkout(c, 'wallet'), { code: 'permission-denied' });
    await assert.rejects(f.orders.loyalty.manage(f.req({ id: pending.id, revision: pending.revision, action: 'confirm' })));
    await f.root.collection('clients').doc(f.clientId).update({ customerSpaceIds: [f.spaceId] });
    assert.equal((await checkout(c, 'wallet')).wallet.availablePoints, 200);
    // Painel master desliga os resgates: a loja para na hora e o lojista ainda cancela o que estava pendente.
    const off = await db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: clock, data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision: 1, features: { storefront: true, bannerEditor: true, consumerAccess: true, onlineLoyalty: false } } }));
    await assert.rejects(checkout(c, 'wallet'), { code: 'failed-precondition' });
    assert.equal((await f.orders.loyalty.manage(f.req({ id: pending.id, revision: pending.revision, action: 'cancel' }))).order.orderStatus, 'cancelado');
    // Desligar o acesso de clientes fecha a entrada.
    await db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: clock, data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision: off.revision, features: { storefront: true } } }));
    await assert.rejects(shop('login', { phone: '11987650000', password: 'marina-2026' }), { code: 'failed-precondition' });
    // Sessão vencida (mais de 90 dias): recusada também no caminho do resgate.
    now = start + 91 * 24 * 60 * 60 * 1000;
    await assert.rejects(f.orders.loyalty.consumer({ data: { catalogToken: token, action: 'wallet', sessionToken: c } }), { code: 'unauthenticated' });
  } finally { now = start; }
});

test('empresa sem liberação: loja e painel continuam como estão', async () => {
  const f = await company();
  assert.equal((await f.store.save(f.req({ spaceId: f.spaceId, action: 'layout_support' }))).storefrontLayoutVersion, 1);
  const activated = await f.store.save(f.req({ ...f.params, action: 'activate' }));
  await assert.rejects(f.store.save(f.req({ ...f.params, action: 'save', revision: activated.store.revision, presentation: { storefrontLayout: { version: 2, banners: [banner(f.productId)] } } })), { code: 'failed-precondition' });
  await f.store.save(f.req({ ...f.params, action: 'publish', published: true, revision: activated.store.revision }));
  const live = (await db.doc('publicCatalogs/' + activated.store.publicToken).get()).data();
  assert.equal(live.storefrontPilot, undefined); assert.equal(live.storefrontLayout, undefined);
  await assert.rejects(f.access.consumer({ data: { catalogToken: activated.store.publicToken, action: 'login', phone: '11987650000', password: 'qualquer-1' } }), { code: 'failed-precondition' });
  await assert.rejects(f.access.manage(f.req({ action: 'issueLink', clientId: f.clientId })), { code: 'failed-precondition' });
  assert.deepEqual((await f.access.manage(f.req({ action: 'pilot' }))).pilot, { storefront: false, bannerEditor: false, consumerAccess: false, onlineLoyalty: false });
});

test('painel master: dependências, revisão e pausa da liberação', async () => {
  const f = await company();
  const set = (features, expectedRevision) => db.runTransaction(tx => pilotGrants.setStorePilot({ db, tx, uid: 'qa-master', now: clock, data: { businessId: f.bid, workspaceGeneration: 0, expectedRevision, features } }));
  await assert.rejects(set({ onlineLoyalty: true }, 0), { code: 'failed-precondition' });
  const on = await set({ storefront: true, consumerAccess: true }, 0);
  assert.equal(on.revision, 1);
  await assert.rejects(set({ storefront: true }, 0), { code: 'aborted' });
  const off = await set({ storefront: true }, 1);
  assert.deepEqual(off.features, { storefront: true, bannerEditor: false, consumerAccess: false, onlineLoyalty: false });
  assert.equal((await db.collection(`platformVersionPolicy/current/storePilotGrants/${f.bid}/revisions`).get()).size, 2);
  await f.root.update({ workspaceGeneration: 1 });
  assert.equal((await pilotGrants.readStorePilot(db, f.bid, 1)).features.storefront, false, 'outra geração começa desligada');
});
