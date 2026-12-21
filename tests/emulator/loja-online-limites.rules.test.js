'use strict';
// Limites da Loja Online contra o serviço REAL no emulador: muitos pedidos encerrados, mais de 1.000 produtos na
// empresa, mais de 1.000 variações, lista parcial, isolamento e leituras do salvamento. Dados 100% fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), { randomUUID } = require('node:crypto');
if (!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw Error('Only local emulator allowed');
const admin = require('node:module').createRequire(require('node:path').resolve('functions/package.json'));
const { initializeApp, deleteApp } = admin('firebase-admin/app'), { getFirestore, Transaction, Timestamp, GeoPoint } = admin('firebase-admin/firestore');
const Model = require('../../functions/src/shared/online-store');
const { onlineStoreService } = require('../../functions/src/services/online-store-service');
const projectId = process.env.GCLOUD_PROJECT || 'demo-veconi-loja-limites';
const app = initializeApp({ projectId }, 'loja-limites-' + randomUUID().slice(0, 8)), db = getFirestore(app), service = onlineStoreService(db);
test.after(() => deleteApp(app));

const pad = (n, size = 5) => String(n).padStart(size, '0');
async function seed(col, docs) {
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    for (const { id, ...data } of docs.slice(i, i + 400)) batch.set(col.doc(id), data);
    await batch.commit();
  }
}
async function company() {
  const id = randomUUID().slice(0, 8), bid = 'qa-limite-' + id, owner = 'qa-dona-' + id, manager = 'qa-gerente-' + id;
  const a = 'qa-espaco-a-' + id, b = 'qa-espaco-b-' + id, root = db.doc('businesses/' + bid);
  await root.set({ active: true, ownerId: owner, legacyAccessDisabled: true, workspaceGeneration: 0, subscription: { planId: 'internal', status: 'active' } });
  await root.collection('members').doc(owner).set({ status: 'active', role: 'owner', spaceAccess: 'all' });
  // Permissão parcial: edita produtos só no espaço A e não vê vendas.
  await root.collection('members').doc(manager).set({ status: 'active', role: 'manager', spaceAccess: 'selected', allowedSpaceIds: [a], permissions: { 'products.edit': true } });
  for (const space of [a, b]) await db.doc('financialSpaces/' + space).set({ businessId: bid, linkedBusinessId: bid, active: true, capabilities: { products: true, sales: true } });
  const products = root.collection('products'), variants = root.collection('productVariants');
  const only = (space, i, extra = {}) => ({ businessId: bid, workspaceGeneration: 0, nome: 'Produto ' + i, categoria: 'Geral', preco: 10, estoqueAtual: 5, ativo: true, spaceAccessMode: 'single_space', allowedSpaceIds: [space], defaultSpaceId: space, ...extra });
  const req = (data = {}, uid = owner) => ({ auth: { uid }, data: { businessId: bid, spaceId: a, workspaceGeneration: 0, ...data } });
  const settings = { publicName: 'Ateliê Fictício', pickupEnabled: true, paymentMethods: ['pix'] };
  const save = (store, data = {}) => service.save(req({ action: 'save', slug: 'qa-' + id, settings, revision: store?.revision || 0, ...data })).then(r => r.store);
  const publish = (store, data = {}) => save(store, { action: 'publish', confirmed: true, published: true, ...data });
  const live = async store => (await db.doc('publicCatalogs/' + store.publicToken).get()).data();
  return { id, bid, owner, manager, a, b, root, products, variants, only, req, save, publish, live };
}
// Campos de produto que chegaram do Firestore durante a chamada.
async function productFields(fn) {
  const names = new Set(), original = { get: Transaction.prototype.get, getAll: Transaction.prototype.getAll };
  const note = docs => { for (const d of docs) if (d.ref?.parent?.id === 'products' && d.exists) for (const k of Object.keys(d.data())) names.add(k); };
  Transaction.prototype.get = async function (target) { const r = await original.get.call(this, target); note(r.docs || [r]); return r; };
  Transaction.prototype.getAll = async function (...refs) { const r = await original.getAll.apply(this, refs); note(r); return r; };
  try { return { result: await fn(), names }; } finally { Object.assign(Transaction.prototype, original); }
}
// Conta as idas ao servidor e os documentos lidos dentro da transação.
async function reads(fn) {
  const count = { calls: 0, docs: 0 }, original = { get: Transaction.prototype.get, getAll: Transaction.prototype.getAll };
  Transaction.prototype.get = async function (target) { const r = await original.get.call(this, target); count.calls++; count.docs += r.docs ? Math.max(1, r.size) : 1; return r; };
  Transaction.prototype.getAll = async function (...refs) { const r = await original.getAll.apply(this, refs); count.calls++; count.docs += r.length; return r; };
  try { return { ...count, result: await fn(), ...count }; } finally { Object.assign(Transaction.prototype, original); }
}

test('o editor abre com 101 e com 250 pedidos cancelados, sem perder nenhum produto', async () => {
  const f = await company();
  await f.products.doc('vela').set(f.only(f.a, 1));
  const cancelled = n => Array.from({ length: n }, (_, i) => ({ id: 'pedido-' + pad(i), businessId: f.bid, spaceId: f.a, workspaceGeneration: 0, source: 'online_store', orderStatus: 'cancelado', total: 1 }));
  for (const n of [101, 250]) {
    await seed(f.root.collection('catalogOrders'), cancelled(n));
    const data = await service.load(f.req());
    assert.deepEqual(data.products.map(p => p.productId), ['vela']);
    assert.equal(data.orders.length, 100, 'a resposta continua curta');
    assert.equal(data.ordersPartial, true, 'e diz que a lista de pedidos é parcial');
  }
});

test('o editor abre com 1.001 produtos quase todos de outro espaço e continua achando cadastro antigo sem espaço', async () => {
  const f = await company();
  await seed(f.products, Array.from({ length: 1000 }, (_, i) => ({ id: 'a-outro-' + pad(i), ...f.only(f.b, i, { ativo: i % 2 === 0 }) })));
  // Os dois do espaço A ficam depois dos mil primeiros na ordem da leitura.
  await f.products.doc('z-novo').set(f.only(f.a, 'novo'));
  await f.products.doc('z-antigo').set({ businessId: f.bid, nome: 'Cadastro antigo, sem spaceAccessMode', preco: 7, estoqueAtual: 2 });
  for (const extra of [{}, { productPages: 1 }]) {
    const data = await service.load(f.req(extra));
    assert.deepEqual(data.products.map(p => p.productId).sort(), ['z-antigo', 'z-novo']);
    assert.equal(data.productsCursor, undefined, 'lista completa não é anunciada como parcial');
  }
  // Isolamento: o espaço B vê os dele e o cadastro sem espaço, nunca o exclusivo do A; a gerente do A não abre o B.
  const other = await service.load(f.req({ spaceId: f.b }));
  assert.equal(other.products.length, 501);
  assert.ok(!other.products.some(p => p.productId === 'z-novo'));
  const partial = await service.load(f.req({}, f.manager));
  assert.equal(partial.owner, false);
  assert.deepEqual(partial.products.map(p => p.productId).sort(), ['z-antigo', 'z-novo']);
  assert.deepEqual(partial.orders, [], 'sem permissão de vendas, nenhum pedido');
  await assert.rejects(service.load(f.req({ spaceId: f.b }, f.manager)), { code: 'permission-denied' });
  const rival = await company();
  await assert.rejects(service.load(f.req({}, rival.owner)), { code: 'permission-denied' });
  await assert.rejects(service.load(f.req({ productPages: 1, productsAfter: 'a-outro-00001' }, rival.owner)), { code: 'permission-denied' });
});

test('acima de uma resposta, a lista vem parcial, avisa e traz sempre os produtos já escolhidos', async () => {
  const f = await company();
  await seed(f.products, Array.from({ length: 3100 }, (_, i) => ({ id: 'p-' + pad(i), ...f.only(i % 2 ? f.b : f.a, i) })));
  const chosen = ['p-00000', 'p-03098'];
  const store = await f.save(null, { productIds: chosen });
  const first = await service.load(f.req({ productPages: 1 }));
  assert.equal(first.productsCursor, 'p-02999');
  assert.equal(first.products.length, 1501, '1.500 da primeira parte e o escolhido que ficou fora dela');
  assert.ok(first.products.some(p => p.productId === 'p-03098'));
  const rest = await service.load(f.req({ productPages: 1, productsAfter: first.productsCursor }));
  assert.equal(rest.productsCursor, undefined);
  assert.equal(rest.products.length, 50);
  assert.equal(new Set([...first.products, ...rest.products].map(p => p.productId)).size, 1550, 'as partes juntas têm todos os produtos do espaço');
  // App anterior não sabe mostrar lista parcial: em vez de esconder produtos, o servidor recusa como hoje.
  await assert.rejects(service.load(f.req()), e => e.code === 'resource-exhausted' && /este catálogo exige paginação/i.test(e.message));
  await assert.rejects(service.load(f.req({ productPages: 1, productsAfter: 'a/b' })), { code: 'invalid-argument' });
  // Rascunho e publicação seguem com a seleção inteira.
  const live = await f.publish(await f.save(store, { productIds: chosen }), { productIds: chosen });
  assert.deepEqual((await f.live(live)).items.map(i => i.productId), chosen);
});

test('mais de 1.000 variações na empresa: salva, publica e só leva as variações dos produtos escolhidos', async () => {
  const f = await company();
  await f.products.doc('camiseta').set(f.only(f.a, 'camiseta', { productType: 'variable' }));
  await f.products.doc('vela').set(f.only(f.a, 'vela'));
  await f.products.doc('caneca-b').set(f.only(f.b, 'caneca', { productType: 'variable' }));
  const variant = (id, parentProductId, extra = {}) => ({ id, businessId: f.bid, workspaceGeneration: 0, parentProductId, displayName: id, attributeValues: { Tamanho: id }, price: 20, stock: 3, active: true, catalogVisible: true, ...extra });
  await seed(f.variants, [...Array.from({ length: 1001 }, (_, i) => variant('a-caneca-' + pad(i), 'caneca-b')), variant('z-camiseta-p', 'camiseta'), variant('z-camiseta-m', 'camiseta'), variant('z-camiseta-g', 'camiseta', { active: false })]);
  const draft = await f.save(null, { productIds: ['camiseta', 'vela'] });
  assert.deepEqual(draft.selectedProductIds, ['camiseta', 'vela']);
  const items = (await f.live(await f.publish(draft, { productIds: ['camiseta', 'vela'] }))).items;
  assert.deepEqual(items.find(i => i.productId === 'camiseta').variants.map(v => v.id), ['z-camiseta-m', 'z-camiseta-p'], 'mesma ordem de sempre, por ID, sem a inativa');
  assert.deepEqual(items.find(i => i.productId === 'vela').variants, []);
});

test('limites que protegem o servidor continuam: 400 escolhidos, variações demais e vitrine grande demais', async () => {
  const f = await company();
  await f.products.doc('grade').set(f.only(f.a, 'grade', { productType: 'variable' }));
  await assert.rejects(f.save(null, { productIds: Array.from({ length: 401 }, (_, i) => 'x-' + pad(i)) }), { code: 'invalid-argument' });
  const big = (i, name) => ({ id: 'v-' + pad(i), businessId: f.bid, workspaceGeneration: 0, parentProductId: 'grade', displayName: name, attributeValues: { Tipo: name }, price: 1, stock: 1, active: true, catalogVisible: true });
  await seed(f.variants, Array.from({ length: 2600 }, (_, i) => big(i, 'Variação fictícia com nome comprido para ocupar espaço '.repeat(2) + i)));
  const draft = await f.save(null, { productIds: ['grade'] });
  await assert.rejects(f.publish(draft, { productIds: ['grade'] }), e => e.code === 'resource-exhausted' && /tamanho/.test(e.message));
  assert.equal(await f.live(draft), undefined, 'nada é publicado pela metade');
  assert.equal((await service.load(f.req())).store.revision, draft.revision, 'e o rascunho fica como estava');
  await seed(f.variants, Array.from({ length: 401 }, (_, i) => big(2600 + i, 'Mais uma ' + i)));
  await assert.rejects(f.publish(draft, { productIds: ['grade'] }), e => e.code === 'resource-exhausted' && /3\.000 variações/.test(e.message));
});

test('o salvamento confere os produtos em grupo, com as mesmas recusas por produto', async () => {
  const f = await company(), ids = Array.from({ length: 120 }, (_, i) => 'p-' + pad(i));
  await seed(f.products, ids.map((id, i) => ({ id, ...f.only(f.a, i) })));
  await seed(f.variants, Array.from({ length: 300 }, (_, i) => ({ id: 'v-' + pad(i), businessId: f.bid, parentProductId: 'fora-da-loja', displayName: 'x', price: 1, stock: 1, active: true })));
  await f.products.doc('do-b').set(f.only(f.b, 'b')); await f.products.doc('inativo').set(f.only(f.a, 'i', { ativo: false }));
  const save = await reads(() => f.save(null, { productIds: ids }));
  assert.deepEqual(save.result.selectedProductIds, ids, 'a ordem da seleção é a que o painel mandou');
  assert.ok(save.calls <= 12, `idas ao servidor ao salvar o rascunho: ${save.calls}`);
  assert.ok(save.docs <= ids.length + 10, `documentos lidos ao salvar o rascunho: ${save.docs}`);
  const publish = await reads(() => f.publish(save.result, { productIds: ids }));
  assert.ok(publish.docs <= ids.length + 20, `documentos lidos ao publicar: ${publish.docs}`);
  for (const [id, code] of [['do-b', 'failed-precondition'], ['inativo', 'failed-precondition'], ['nao-existe', 'failed-precondition'], ['a/b', 'invalid-argument'], ['', 'invalid-argument']])
    await assert.rejects(f.save(publish.result, { productIds: [ids[0], id] }), { code }, `produto recusado: ${id || '(vazio)'}`);
  assert.deepEqual((await f.save(publish.result, { productIds: [] })).selectedProductIds, [], 'loja sem produtos continua salvando');
});

test('dois aparelhos: o segundo salvamento com revisão antiga é recusado e não apaga o primeiro', async () => {
  const f = await company();
  await f.products.doc('vela').set(f.only(f.a, 1)); await f.products.doc('sache').set(f.only(f.a, 2));
  const store = await f.save(null, { productIds: ['vela'] });
  const [one, two] = await Promise.allSettled([f.save(store, { productIds: ['vela', 'sache'] }), f.save(store, { productIds: [] })]);
  const ok = [one, two].filter(r => r.status === 'fulfilled'), refused = [one, two].filter(r => r.status === 'rejected');
  assert.equal(ok.length, 1); assert.equal(refused[0].reason.code, 'aborted');
  assert.deepEqual((await service.load(f.req())).store.selectedProductIds, ok[0].value.selectedProductIds);
});

test('ordem publicada: posição manual, empate e sem posição no fim, como em Organizar a vitrine', async () => {
  const f = await company(), ids = ['c-1', 'a-2', 'd-0', 'b-1', 'e-0'];
  await seed(f.products, ids.map(id => ({ id, ...f.only(f.a, id) })));
  const order = { 'c-1': 1, 'a-2': 2, 'b-1': 1 };
  const presentation = { products: Object.fromEntries(ids.map(id => [id, { order: order[id] || 0 }])), categories: [] };
  const draft = await f.save(null, { productIds: ids, presentation });
  const live = await f.live(await f.publish(draft, { productIds: ids, presentation }));
  // Sem posição vai para o fim; empates mantêm a ordem em que os produtos entraram na loja.
  assert.deepEqual(live.items.map(i => i.productId), ['c-1', 'b-1', 'a-2', 'd-0', 'e-0']);
  assert.equal(live.unplacedLast, true, 'a loja pública sabe que foi publicada com a regra nova');
});

test('o editor lê só os campos usados e a resposta é idêntica à do cadastro completo', async () => {
  const f = await company(), img = n => 'https://imagens.veconi.test/' + n + '.webp';
  const heavy = { observacaoInterna: 'x'.repeat(2000), custo: 4, historicoPrecos: Array.from({ length: 30 }, (_, i) => ({ preco: i })) };
  const docs = {
    antigo: { nome: '  Cadastro antigo  ', preco: 7, estoqueAtual: 2 },
    'antigo-excluido': { nome: 'Excluído', deletedAt: '2026-01-01', preco: 1 },
    completo: f.only(f.a, 'completo', { descricao: 'Feito à mão', imageUrl: img('g'), imageThumbUrl: img('p'), onlineReservedStock: 2, allowNegativeStock: true, controlaEstoque: true, image: { frames: { loja: { fit: 'contain', zoom: 2 }, destaque: { positionX: 10 } }, original: 'x'.repeat(500) } }),
    grade: f.only(f.a, 'grade', { productType: 'variable', preco: undefined, minPrice: 12 }),
    inativo: f.only(f.a, 'inativo', { ativo: false }), 'inativo-2': f.only(f.a, 'inativo', { active: false }), excluido: f.only(f.a, 'excluido', { deleted: true }),
    mensal: f.only(f.a, 'mensal', { productType: 'recurring', billingCycle: 'anual' }), 'mensal-2': f.only(f.a, 'mensal', { productType: 'recurring', recurrenceCycle: 'semanal' }),
    'outro-espaco': f.only(f.b, 'b'), servico: f.only(f.a, 'servico', { itemKind: 'service', durationMinutes: 45 }), 'sem-controle': f.only(f.a, 'sem', { semControleEstoque: true }), 'todos-espacos': f.only(f.b, 't', { spaceAccessMode: 'all_spaces', categoria: '' }),
    'foto-texto': f.only(f.a, 'foto', { image: 'texto antigo' })
  };
  const clean = v => Object.fromEntries(Object.entries({ ...heavy, ...v }).filter(([, x]) => x !== undefined));
  await seed(f.products, Object.entries(docs).map(([id, v]) => ({ id, ...clean(v) })));
  // Um cadastro depois das 3.000 primeiras leituras: vem pela busca direta dos já escolhidos.
  const whole = async ids => (await Promise.all(ids.map(id => f.products.doc(id).get()))).map(d => ({ ...d.data(), id: d.id })).filter(p => Model.allows(p, f.a)).map(p => Model.product(p));
  const { result, names } = await productFields(() => service.load(f.req()));
  assert.deepEqual(result.products, await whole(Object.keys(docs).sort()));
  assert.ok(result.products.some(p => p.productId === 'antigo'), 'cadastro antigo sem spaceAccessMode continua na lista');
  for (const field of ['observacaoInterna', 'custo', 'historicoPrecos']) assert.ok(!names.has(field), 'campo lido sem uso: ' + field);

  await seed(f.products, Array.from({ length: 3001 }, (_, i) => ({ id: 'b-' + pad(i), ...clean(f.only(f.b, i)) })));
  const chosen = ['completo', 'servico', 'antigo', 'todos-espacos'];
  await f.save(null, { productIds: chosen });
  const partial = await productFields(() => service.load(f.req({ productPages: 1 })));
  assert.equal(partial.result.productsCursor, 'b-02997');
  const expected = new Map((await whole(Object.keys(docs))).map(p => [p.productId, p]));
  for (const id of chosen) assert.deepEqual(partial.result.products.find(p => p.productId === id), expected.get(id), id);
  assert.ok(!partial.names.has('observacaoInterna'), 'a busca dos escolhidos também lê só os campos usados');
});

test('continuação inválida é recusada na hora, sem prender a chamada', async () => {
  const f = await company(); await f.products.doc('vela').set(f.only(f.a, 1));
  for (const productsAfter of ['.', '..', '__x__', '____', 'a/b', '', 7, 'é'.repeat(800)]) {
    const started = Date.now();
    await assert.rejects(service.load(f.req({ productPages: 1, productsAfter })), { code: 'invalid-argument' }, String(productsAfter));
    assert.ok(Date.now() - started < 1500, 'recusa imediata: ' + productsAfter);
  }
  assert.deepEqual((await service.load(f.req({ productPages: 1, productsAfter: '__x' }))).products.map(p => p.productId), ['vela'], 'ID comum continua valendo');
});

test('variação com data, ponto no mapa, referência ou bytes não impede publicar', async () => {
  const f = await company();
  await f.products.doc('grade').set(f.only(f.a, 'grade', { productType: 'variable' }));
  const special = { Feito: Timestamp.fromMillis(1700000000000), Dia: new Date(1700000000000), Local: new GeoPoint(-23.5, -46.6), Origem: f.products.doc('grade'), Selo: Buffer.alloc(200000, 1), Lista: [{ Em: Timestamp.fromMillis(0) }] };
  await seed(f.variants, [{ id: 'v-1', businessId: f.bid, parentProductId: 'grade', displayName: 'P', attributeValues: special, price: 1, stock: 1, active: true, catalogVisible: true }]);
  const live = await f.live(await f.publish(await f.save(null, { productIds: ['grade'] }), { productIds: ['grade'] }));
  const saved = live.items[0].variants[0].attributeValues;
  assert.equal(saved.Feito.toMillis(), 1700000000000); assert.equal(saved.Local.latitude, -23.5); assert.equal(saved.Origem.path, f.products.doc('grade').path); assert.equal(saved.Selo.length, 200000);
});

test('foto com endereço inseguro em um produto: a loja abre, o produto vem sem foto e o endereço nunca é publicado', async () => {
  const f = await company(), good = 'https://imagens.veconi.test/boa.webp', bad = 'http://imagens.veconi.test/ruim.jpg';
  await seed(f.products, [{ id: 'boa', ...f.only(f.a, 'boa', { imageUrl: good }) }, { id: 'ruim', ...f.only(f.a, 'ruim', { imageUrl: bad, imageThumbUrl: bad }) }, { id: 'quebrada', ...f.only(f.a, 'quebrada', { imageUrl: 'foto.jpg' }) },
    { id: 'miniatura', ...f.only(f.a, 'miniatura', { imageUrl: good, imageThumbUrl: bad }) }, { id: 'grade', ...f.only(f.a, 'grade', { productType: 'variable', imageUrl: good }) }]);
  await seed(f.variants, [{ id: 'v-1', businessId: f.bid, parentProductId: 'grade', displayName: 'P', imageUrl: bad, price: 1, stock: 1, active: true, catalogVisible: true }]);
  const byId = list => Object.fromEntries(list.map(p => [p.productId, [p.productImage, p.productMainImage]]));
  const expected = { boa: [good, good], grade: [good, good], miniatura: [good, good], quebrada: ['', ''], ruim: ['', ''] };
  assert.deepEqual(byId((await service.load(f.req())).products), expected);
  const ids = Object.keys(expected), live = await f.live(await f.publish(await f.save(null, { productIds: ids }), { productIds: ids }));
  assert.deepEqual(byId(live.items), expected);
  assert.equal(live.items.find(i => i.productId === 'grade').variants[0].imageUrl, '');
  assert.ok(!JSON.stringify(live).includes('http://'), 'nenhum endereço inseguro na loja pública');
  // Imagem escolhida na própria loja (logo, capa) continua recusada, com o motivo.
  await assert.rejects(f.save(null, { productIds: ids, settings: { publicName: 'Ateliê', logoUrl: bad } }), { code: 'aborted' });
  const store = (await service.load(f.req())).store;
  await assert.rejects(f.save(store, { productIds: ids, settings: { publicName: 'Ateliê', logoUrl: bad } }), e => e.code === 'invalid-argument' && /HTTPS/.test(e.message));
});

test('produto da loja que ficou indisponível: a recusa diz quais são, sem retirar nada', async () => {
  const f = await company(), ids = ['fica', 'desativado', 'apagado', 'sumiu', 'mudou'];
  await seed(f.products, ids.map(id => ({ id, ...f.only(f.a, id) })));
  const store = await f.save(null, { productIds: ids });
  await f.products.doc('desativado').update({ ativo: false }); await f.products.doc('apagado').update({ deleted: true });
  await f.products.doc('sumiu').delete(); await f.products.doc('mudou').update({ allowedSpaceIds: [f.b] });
  const data = await service.load(f.req());
  assert.deepEqual(data.store.selectedProductIds, ids, 'nada sai da loja sozinho');
  assert.deepEqual(data.products.map(p => p.productId), ['fica']);
  await assert.rejects(f.save(store, { productIds: ids }), e => {
    assert.equal(e.code, 'failed-precondition');
    assert.deepEqual(e.details, { unavailableProductIds: ['desativado', 'apagado', 'sumiu', 'mudou'] });
    return true;
  });
  assert.deepEqual((await f.save(store, { productIds: ['fica'] })).selectedProductIds, ['fica']);
});
