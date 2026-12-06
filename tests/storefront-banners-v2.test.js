'use strict';
// Banners universais (layout V2): módulo da loja/editor e validação do servidor. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-loja';
const B = require('../js/loja/storefront-banners');
const { readLayout, publicLayout } = require('../functions/src/services/storefront-layout');

const products = [
  { id: 'p1', name: 'Sérum facial', price: 89.9, compare: 0, pts: 1200, stock: 4, imageUrl: 'https://img.exemplo.test/p1.webp' },
  { id: 'p2', name: 'Óleo de rosa', price: 64.9, compare: 79.9, pts: 900, stock: 2, imageUrl: 'https://img.exemplo.test/p2.webp' },
  { id: 'p3', name: 'Batom', price: 34.9, compare: 0, pts: 0, stock: 0, imageUrl: 'https://img.exemplo.test/p3.webp' }
];
const ctx = (extra = {}) => ({ products, categories: ['Skincare'], loyalty: true, customer: { first: 'Ana', balance: 1000 }, href: t => '#' + t.type + (t.id ? '/' + t.id : ''), ...extra });
const split = (over = {}) => ({ id: 'b1', model: 'split', title: 'Novidade da semana', button: 'Ver', target: { type: 'product', id: 'p1' }, images: [{ source: 'product', productId: 'p1' }], colors: { bg: '#f3e8eb', fg: '#4d2331' }, ...over });

test('normaliza: corta textos no limite, recusa modelo desconhecido e limita foco e zoom', () => {
  const b = B.normalize(split({ title: 'x'.repeat(200), kicker: 'k'.repeat(50), images: [{ source: 'product', productId: 'p1', focus: { x: 300, y: -5 }, zoom: 9 }, { source: 'product', productId: 'p2' }], colors: { bg: 'azul', fg: '#FFF' } }));
  assert.equal(b.title.length, B.LIMITS.title); assert.equal(b.kicker.length, B.LIMITS.kicker);
  assert.deepEqual(b.images[0].focus, { x: 100, y: 0 }); assert.equal(b.images[0].zoom, 2);
  assert.equal(b.images.length, 1, 'texto e imagem aceita uma foto');
  assert.equal(b.colors.fg, '#ffffff'); assert.match(b.colors.bg, /^#[0-9a-f]{6}$/);
  assert.equal(B.normalize({ model: 'robot', title: 'x' }), null);
  assert.equal(B.layout({ banners: Array.from({ length: 12 }, (_, i) => split({ id: 'b' + i })) }).banners.length, B.MAX_BANNERS);
});

test('contraste: cor ilegível é trocada por branco ou preto; as paletas prontas sempre passam', () => {
  const k = B.ensureContrast('#d9c7cc', '#ffffff');
  assert.equal(k.adjusted, true); assert.ok(k.ratio >= B.MIN_CONTRAST);
  for (const accent of ['#9c3d5a', '#2e4a3f', '#f5d000', '#ffffff', '#000000', '#7fd1c7'])
    for (const p of B.palettes(accent)) assert.ok(B.contrast(p.bg, p.fg) >= B.MIN_CONTRAST, `${accent}/${p.id}`);
  const html = B.render(split({ colors: { bg: '#d9c7cc', fg: '#ffffff' } }), ctx());
  assert.match(html, /--sb-fg:#16181d/);
});

test('desenho seguro: escapa textos, ignora opções estranhas e só aceita imagem https', () => {
  const html = B.render(split({ title: '<img src=x onerror=alert(1)>', options: { side: '"><script>' } }), ctx());
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>'));
  assert.match(html, /data-side="end"/);
  assert.equal(B.render({ id: 'a', model: 'art', title: 'Arte', images: [{ source: 'upload', url: 'javascript:alert(1)' }] }, ctx()), '');
  assert.equal(B.render({ id: 'a', model: 'art', title: 'Arte', images: [{ source: 'upload', url: 'http://inseguro.test/a.jpg' }] }, ctx()), '');
  const data = 'data:image/webp;base64,AAAA';
  assert.equal(B.render({ id: 'a', model: 'art', title: 'Arte', images: [{ source: 'upload', url: data }] }, ctx()), '', 'arquivo local só na prévia');
  assert.match(B.render({ id: 'a', model: 'art', title: 'Arte', images: [{ source: 'upload', url: data }] }, ctx({ preview: true })), /aria-label="Arte"/);
});

test('destino: produto esgotado, fidelidade desligada ou sem ofertas levam ao catálogo', () => {
  assert.deepEqual(B.resolveTarget({ type: 'product', id: 'p3' }, ctx()), { type: 'catalog' });
  assert.deepEqual(B.resolveTarget({ type: 'loyalty' }, ctx({ loyalty: false })), { type: 'catalog' });
  assert.deepEqual(B.resolveTarget({ type: 'offers' }, ctx({ products: products.filter(p => !p.compare) })), { type: 'catalog' });
  assert.deepEqual(B.resolveTarget({ type: 'category', id: 'Skincare' }, ctx()), { type: 'category', id: 'Skincare' });
});

test('na loja: desligados, sem imagem e fidelidade sem programa não aparecem', () => {
  const layout = { banners: [split(), split({ id: 'b2', active: false }), split({ id: 'b3', images: [] }), { id: 'b4', model: 'loyalty', title: 'Pontos', target: { type: 'loyalty' } }] };
  assert.deepEqual(B.visible(layout, ctx()).map(b => b.id), ['b1', 'b4']);
  assert.deepEqual(B.visible(layout, ctx({ loyalty: false })).map(b => b.id), ['b1']);
  assert.equal(B.problem(B.normalize(layout.banners[3]), ctx({ loyalty: false })), 'Fica oculto: a fidelidade está desligada');
  const rail = B.rail(layout, ctx());
  assert.match(rail, /1\.000 pts/); assert.match(rail, /1 produto já cabe no seu saldo/);
});

test('migração do layout V1: arte própria preservada, modelos antigos viram texto e imagem', () => {
  const v2 = B.fromV1({ version: 1, featured: true, slides: [
    { template: 'robot', title: 'Monte seu carrinho.', description: '', button: 'Ver catálogo', target: 'catalog', active: true, imageUrl: '' },
    { template: 'offers', title: 'Ofertas', description: '', button: 'Ver', target: 'https://exemplo.test/promo', active: false, imageUrl: 'https://img.exemplo.test/arte.webp' }
  ], secondary: { template: 'easy', active: false } }, { pickProduct: () => 'p1' });
  assert.deepEqual(v2.banners.map(b => [b.model, b.target.type, b.active]), [['split', 'catalog', true], ['art', 'link', false]]);
  assert.equal(v2.banners[1].images[0].url, 'https://img.exemplo.test/arte.webp');
});

const bucket = 'demo-loja.appspot.com', scope = { businessId: 'b1', spaceId: 's1' };
const upload = name => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(`businesses/b1/catalog/spaces/s1/banner/main-${name}.webp`)}?alt=media`;
const server = (banners, extra = {}) => ({ version: 2, featured: true, banners, ...extra });
const valid = () => [
  B.normalize(split()),
  B.normalize({ id: 'b2', model: 'spotlight', title: 'Coleção nova', target: { type: 'category', id: 'Skincare' }, images: [{ source: 'upload', url: upload('capa') }], colors: { bg: '#121418', fg: '#ffffff' } }),
  B.normalize({ id: 'b3', model: 'loyalty', title: 'Seus pontos', target: { type: 'loyalty' } })
];

test('servidor aceita o layout V2 do editor e guarda só campos conhecidos', () => {
  const saved = readLayout(server(valid()), scope, new Set(), { productIds: new Set(['p1', 'p2']) });
  assert.equal(saved.version, 2); assert.equal(saved.banners.length, 3);
  assert.deepEqual(Object.keys(saved.banners[0]).sort(), ['active', 'button', 'colors', 'id', 'images', 'kicker', 'model', 'options', 'target', 'text', 'title']);
  assert.equal(saved.banners[1].images[0].url, upload('capa'));
});

test('servidor recusa layout V2 fora das regras', () => {
  const bad = [
    [server(Array.from({ length: 9 }, (_, i) => ({ ...valid()[0], id: 'x' + i }))), /até 8/],
    [server([{ ...valid()[0], model: 'robot' }]), /Modelo/],
    [server([{ ...valid()[0], colors: { bg: 'red', fg: '#ffffff' } }]), /Cor/],
    [server([{ ...valid()[0], target: { type: 'link', url: 'http://inseguro.test' } }]), /HTTPS/],
    [server([valid()[0], valid()[0]]), /identificação/],
    [server([{ ...valid()[0], images: [] }]), /imagem/],
    [server([{ ...valid()[0], title: '   ' }]), /título/],
    [server([{ ...valid()[1], images: [{ source: 'upload', url: 'https://outro.test/arte.webp' }] }]), /banners desta loja/],
    [server([{ ...valid()[0], images: [{ source: 'product', productId: 'p1', zoom: 5 }] }]), /Enquadramento/]
  ];
  for (const [input, message] of bad) assert.throws(() => readLayout(input, scope, new Set(), { productIds: new Set(['p1']) }), message);
  assert.throws(() => readLayout(server([B.normalize(split({ target: { type: 'product', id: 'p9' }, images: [{ source: 'product', productId: 'p9' }] }))]), scope, new Set(), { productIds: new Set(['p1']) }), /não está na loja/);
});

test('loja pública: só banners ligados; fidelidade some sem programa e o destino vira o catálogo', () => {
  const saved = readLayout(server([...valid(), { ...valid()[0], id: 'b4', active: false }, { ...valid()[0], id: 'b5', target: { type: 'loyalty' } }]), scope, new Set());
  assert.deepEqual(publicLayout(saved, { loyalty: true }).banners.map(b => b.id), ['b1', 'b2', 'b3', 'b5']);
  const off = publicLayout(saved);
  assert.deepEqual(off.banners.map(b => b.id), ['b1', 'b2', 'b5']);
  assert.deepEqual(off.banners.at(-1).target, { type: 'catalog' });
});

test('layout V1 continua igual', () => {
  const v1 = { version: 1, featured: true, slides: [{ template: 'offers', title: 'Ofertas', description: '', button: 'Ver', target: 'catalog', active: true, imageUrl: '' }], secondary: { template: 'easy', title: '', description: '', button: '', target: 'catalog', active: false, imageUrl: '' } };
  assert.equal(readLayout(v1, scope).version, 1);
  assert.equal(publicLayout(readLayout(v1, scope)).slides.length, 1);
});
