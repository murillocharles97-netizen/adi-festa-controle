'use strict';
// Abertura do editor da Loja Online: campos lidos, tamanho do documento, foto insegura e opções da Function. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { Timestamp, GeoPoint, getFirestore } = require('firebase-admin/firestore'), { initializeApp, deleteApp } = require('firebase-admin/app');
const { PRODUCT_FIELDS, documentBytes } = require('../src/services/online-store-service'), Model = require('../src/shared/online-store');

test('todo campo que o modelo da loja lê do produto está na leitura do editor, e nenhum a mais', () => {
  const used = new Set();
  // Registra cada campo consultado; "vazio" obriga o modelo a passar também pelas alternativas (a || b, a ?? b).
  const spy = (data, prefix = '') => new Proxy(data, { get(target, key) {
    if (typeof key !== 'string' || (!prefix && key === 'id')) return target[key];
    const value = target[key];
    if (value && typeof value === 'object' && !Array.isArray(value) && prefix + key === 'image') return spy(value, 'image.');
    used.add(prefix + key); return value;
  } });
  const empty = { id: 'p' }, full = { ...empty, spaceAccessMode: 'single_space', allowedSpaceIds: ['a'], image: { frames: { loja: { fit: 'contain' } } }, imageThumbUrl: 'https://imagens.veconi.test/p.webp', imageUrl: 'https://imagens.veconi.test/g.webp' };
  for (const data of [empty, full, { ...full, productType: 'variable' }, { ...full, productType: 'recurring' }, { ...full, itemKind: 'service' }]) {
    Model.allows(spy(data), 'a'); Model.product(spy(data));
  }
  used.delete('image');
  assert.deepEqual([...used].sort(), [...PRODUCT_FIELDS].sort());
});

test('tamanho do documento: valores especiais do Firestore contam como um valor só', async () => {
  const app = initializeApp({ projectId: 'demo-veconi-tamanho' }, 'tamanho'), ref = getFirestore(app).doc('businesses/qa/products/vela');
  try {
    assert.equal(documentBytes({ nome: 'olá', n: 1, ok: true, vazio: null, lista: ['a', 2] }), 5 + 5 + 2 + 8 + 3 + 1 + 6 + 1 + 6 + 2 + 8);
    assert.equal(documentBytes(Buffer.alloc(5000)), 5000); assert.equal(documentBytes(new Uint8Array(70)), 70);
    for (const v of [Timestamp.now(), new Date(), new GeoPoint(-23.5, -46.6)]) assert.ok(documentBytes(v) <= 16);
    assert.equal(documentBytes({ ref }), 4 + Buffer.byteLength(ref.path) + 1);
    const loop = new (class Especial { constructor() { this.eu = this; } })(); assert.ok(documentBytes({ loop }) < 100, 'objeto que aponta para si mesmo termina');
  } finally { await deleteApp(app); }
});

test('foto insegura some do produto; imagens da própria loja continuam recusadas', () => {
  const good = 'https://imagens.veconi.test/a.webp';
  for (const bad of ['http://imagens.veconi.test/a.jpg', 'foto.jpg', 'data:image/png;base64,AAAA', 'https://usuario:senha@imagens.veconi.test/a.jpg', 'javascript:alert(1)']) {
    const p = Model.product({ id: 'p', nome: 'Vela', imageUrl: bad, imageThumbUrl: bad });
    assert.deepEqual([p.productName, p.productImage, p.productMainImage], ['Vela', '', '']);
    assert.equal(Model.product({ id: 'p', imageUrl: good, imageThumbUrl: bad }).productImage, good, 'usa a outra foto do cadastro, se ela for segura');
    assert.throws(() => Model.settings({ logoUrl: bad })); assert.throws(() => Model.publicPresentation({ banners: [{ imageUrl: bad }] }));
  }
});

test('só a abertura do editor tem memória e concorrência próprias', () => {
  const index = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
  assert.match(index, /const CATALOG_OPTIONS=\{region:REGION,memory:'256MiB',timeoutSeconds:20,maxInstances:30\};/);
  assert.match(index, /const STORE_EDITOR_OPTIONS=\{\.\.\.CATALOG_OPTIONS,memory:'512MiB',concurrency:10\};/);
  assert.equal(index.split('STORE_EDITOR_OPTIONS').length - 1, 2, 'declarada e usada uma única vez');
  assert.match(index, /exports\.getOnlineStore=onCall\(STORE_EDITOR_OPTIONS,/);
  assert.match(index, /exports\.saveOnlineStore=onCall\(CATALOG_OPTIONS,/);
});
