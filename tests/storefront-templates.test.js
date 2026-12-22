'use strict';
// Motor de templates da loja (V243): tema compartilhado, geração automática, validação do servidor e cache. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-loja';
const T = require('../functions/src/shared/storefront-theme');
const B = require('../js/loja/storefront-banners');
const K = require('../js/loja/store-kit');
const { readLayout, publicLayout } = require('../functions/src/services/storefront-layout');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const item = (id, name, category, extra = {}) => ({ productId: id, productName: name, category, salePrice: 10, productImage: `https://img.exemplo.test/${id}.webp`, active: true, ...extra });
const festa = [
  ...['Balão azul', 'Balão rosa', 'Balão dourado', 'Balão metalizado', 'Balão número'].map((n, i) => item('ba' + i, n, 'Balões')),
  ...['Vela 1', 'Vela 2', 'Vela estrela', 'Vela faísca'].map((n, i) => item('ve' + i, n, 'Velas')),
  ...['Prato', 'Copo', 'Guardanapo', 'Toalha', 'Talher'].map((n, i) => item('de' + i, n, 'Descartáveis')),
  item('em0', 'Embalagem kraft', 'Embalagens', { featured: true })
];
const doces = [item('d1', 'Brigadeiro', 'Doces'), item('d2', 'Beijinho', 'Doces'), item('d3', 'Bolo de pote', 'Doces')];
const all = new Set([...festa, ...doces].map(i => i.productId));

test('tema: normaliza valores desconhecidos e é idempotente', () => {
  const raw = { template: 'robot', colors: { page: 'azul', accent: '#ZZZ', header: '#1f8a4c' }, font: 'x', density: 'y', card: { size: 'gg', ratio: 'oval', info: { stock: 'sim' } }, price: 1, points: null, dark: 'talvez', extra: 'fora' };
  const t = T.theme(raw);
  assert.equal(t.template, 'essencial');
  assert.equal(t.colors.header, '#1f8a4c');
  assert.match(t.colors.page, /^#[0-9a-f]{6}$/); assert.match(t.colors.accent, /^#[0-9a-f]{6}$/);
  assert.ok(Object.hasOwn(T.RATIOS, t.card.ratio)); assert.equal(typeof t.card.info.stock, 'boolean');
  assert.equal(t.extra, undefined);
  const layout = { theme: raw, sections: [{ id: 's-a', type: 'all' }, { id: 's-a', type: 'all' }, { id: 's-x', type: 'robot' }], collections: [{ id: 'c-a', name: ' A ', mode: 'auto', category: 'Balões', include: ['ba0', 'zz'], exclude: ['ba1'] }], photos: { ba0: { source: 'catalog', zoom: 9, positionX: -4 }, zz: { source: 'catalog' } } };
  const once = T.extras(layout, { productIds: all }), twice = T.extras(once, { productIds: all });
  assert.deepEqual(twice, once);
  assert.deepEqual(once.sections.map(s => s.id), ['s-a'], 'seção repetida ou de tipo desconhecido sai');
  assert.deepEqual(once.collections[0].include, ['ba0'], 'produto fora da loja sai da categoria');
  assert.deepEqual(Object.keys(once.photos), ['ba0']); assert.equal(once.photos.ba0.zoom, 3); assert.equal(once.photos.ba0.positionX, 0);
});

test('contraste: textos, botões e cabeçalho continuam legíveis mesmo com cores ruins', () => {
  for (const colors of [{ page: '#ffffff', text: '#f0f0f0', accent: '#fff59d', header: '#ffff00' }, { page: '#101010', text: '#151515', accent: '#0a0a0a', header: '#1f8a4c' }]) {
    const v = T.vars({ template: 'criativo', colors }).vars;
    assert.ok(T.contrast(v['--tl-text'], v['--tl-page']) >= 4.5, 'texto');
    assert.ok(T.contrast(v['--tl-onAccent'], v['--tl-accent']) >= 4.5, 'botão');
    assert.ok(T.contrast(v['--tl-onHeader'], v['--tl-header']) >= 4.3, 'cabeçalho');
  }
  const auto = T.vars({ template: 'essencial', colors: { page: '#ffffff' }, dark: 'auto' });
  assert.ok(!auto.darkPage && T.isDark(auto.vars['--td-page']), 'fundo claro com modo automático ganha versão escura');
});

test('geração: só dados reais, sem ofertas, descontos ou popularidade inventados', () => {
  for (const id of Object.keys(T.TEMPLATES)) {
    const g = T.generate(id, { items: festa, categories: [{ internalName: 'Balões', publicName: 'Balões e arcos', order: 0 }], brand: { accent: '#1f8a4c', header: '#1f8a4c' }, storeName: 'Festa Fictícia', welcomeText: 'Tudo para sua festa.', banners: [] });
    assert.equal(g.theme.template, id);
    assert.deepEqual(g.collections.map(c => c.category).sort(), ['Balões', 'Descartáveis', 'Embalagens', 'Velas']);
    assert.equal(g.collections.find(c => c.category === 'Balões').name, 'Balões e arcos', 'usa o nome público da categoria');
    for (const c of g.collections) assert.equal(T.members(c, festa).length, festa.filter(i => i.category === c.category).length);
    const text = JSON.stringify(g.banners);
    assert.doesNotMatch(text, /%|desconto|oferta|promo|mais vendid|grátis|R\$/i);
    assert.match(text, /Festa Fictícia/); assert.match(text, /Tudo para sua festa\./);
    for (const b of g.banners) { assert.ok(B.normalize(b), 'banner gerado é um dos modelos aprovados'); for (const img of b.images) assert.ok(all.has(img.productId)); }
    const spot = g.banners.find(b => b.model === 'spotlight');
    if (spot) assert.equal(spot.text, `${festa.filter(i => i.category === spot.target.id).length} produtos nesta categoria`);
    assert.deepEqual(T.extras(g, { productIds: all }).sections, g.sections, 'saída já normalizada');
  }
  const kinds = Object.keys(T.TEMPLATES).map(id => T.generate(id, { items: festa }).sections.map(s => s.type).join());
  assert.ok(new Set(kinds).size >= 2, 'o Criativo abre com as categorias em blocos');
  assert.equal(T.generate('imersivo', { items: festa }).sections[0].type, 'banners', 'o Imersivo abre com o banner de impacto');
  const small = T.generate('criativo', { items: doces });
  assert.deepEqual(small.sections.map(s => s.type), ['banners', 'featured', 'all'], 'catálogo pequeno fica simples');
  assert.equal(T.generate('essencial', { items: festa, banners: [{ id: 'b1' }] }).banners, undefined, 'banners existentes nunca são trocados');
});

test('composição: cada template monta a página com estruturas próprias, não só com cores', () => {
  const pilot = read('js/loja/storefront-pilot.js'), shape = pilot.slice(pilot.indexOf('const SHAPE = {'), pilot.indexOf('function block('));
  const want = { essencial: ['tp-grade'], criativo: ['tp-mosaic', 'tp-band', 'tp-varied', 'tp-tiles'], imersivo: ['tp-spot', 'tp-depth', 'tp-after-hero'] };
  const uses = (css, c) => new RegExp(`\\.${c}(?![\\w-])`).test(css);
  for (const [id, classes] of Object.entries(want)) {
    const css = read(`css/store-tpl-${id}.css`);
    for (const c of classes) { assert.ok(uses(css, c), `${id} estiliza ${c}`); if (c !== 'tp-tiles' && c !== 'tp-after-hero') assert.match(shape, new RegExp(c), `${c} sai da composição`); }
    for (const [other, list] of Object.entries(want)) if (other !== id) for (const c of list.filter(x => x !== 'tp-tiles')) assert.ok(!uses(css, c), `${id} não reaproveita a estrutura ${c} do ${other}`);
  }
  assert.match(read('css/store-tpl-imersivo.css'), /prefers-reduced-motion: no-preference/, 'movimento só sem "reduzir movimento"');
  assert.doesNotMatch(read('css/store-tpl-essencial.css'), /animation|@keyframes/, 'Essencial quase sem movimento');
});

test('fotos: independentes do template; "sem fundo" é só uma marca da foto na loja', () => {
  const once = T.extras({ photos: { ba0: { source: 'catalog', cut: true }, ba1: { source: 'catalog', cut: 'sim' }, ba2: { source: 'catalog', cut: false } } });
  assert.equal(once.photos.ba0.cut, true); assert.equal('cut' in once.photos.ba1, false); assert.equal(once.photos.ba2.cut, false);
  const lead = festa.find(i => i.featured), frame = cut => T.generate('imersivo', { items: festa, cutouts: cut }).banners[0].options.frame;
  assert.equal(frame([lead.productId]), 'fill', 'produto sem fundo ocupa a metade do banner'); assert.equal(frame([]), 'card', 'foto com fundo vira um quadro');
  for (const id of Object.keys(T.TEMPLATES)) assert.equal(T.generate(id, { items: festa }).photos, undefined, 'gerar ou trocar de template não cria nem apaga fotos');
  const studio = read('js/loja/template-studio.js');
  assert.doesNotMatch(studio, /(?<!\w)GUIDE\[/, 'guia de fotos não depende do template');
  assert.match(studio, /Qualquer foto funciona em qualquer template/); assert.match(read('js/photo-guide.js'), /PNG sem fundo é opcional/);
  assert.match(studio, /function productPrompt\(\{ product, store, ratio, bg/, 'prompt para IA externa continua');
  for (const t of Object.keys(T.TEMPLATES)) for (const kind of ['celular', 'exemplo-celular', 'exemplo-computador']) {
    const f = path.join(__dirname, '..', 'assets', 'loja-templates', `${t}-${kind}.webp`);
    assert.ok(fs.existsSync(f), `captura ${t}-${kind}`); assert.ok(fs.statSync(f).size < 80 * 1024, `captura ${t}-${kind} otimizada`);
  }
});

test('categoria da loja: automática com inclusão e exclusão, ordem própria e sem duplicar produto', () => {
  const col = { id: 'c-x', name: 'Mesa', mode: 'auto', category: 'Descartáveis', include: ['ve2', 'de0'], exclude: ['de4'], order: ['ve2', 'de3'] };
  assert.deepEqual(T.members(col, festa).map(i => i.productId), ['ve2', 'de3', 'de0', 'de1', 'de2']);
  assert.deepEqual(T.members({ ...col, mode: 'manual' }, festa).map(i => i.productId), ['ve2', 'de0']);
});

test('rascunho: categorias e fotos só guardam produtos que continuam na loja', () => {
  const layout = { version: 2, featured: true, banners: [], collections: [{ id: 'c-a', name: 'A', mode: 'manual', category: '', include: ['ba0', 'ba1'], exclude: [], order: ['ba1'] }], photos: { ba0: { source: 'catalog', zoom: 2 }, ba1: { source: 'catalog', zoom: 2 } } };
  const out = K.savePayload({ slug: 'festa', settings: {}, productIds: new Set(['ba0']), presentation: { storefrontLayout: layout, products: {}, categories: [] } }).presentation.storefrontLayout;
  assert.deepEqual(out.collections[0].include, ['ba0']); assert.deepEqual(out.collections[0].order, []); assert.deepEqual(Object.keys(out.photos), ['ba0']);
  assert.deepEqual(layout.collections[0].include, ['ba0', 'ba1'], 'o rascunho em memória não é alterado');
});

const bucket = 'demo-loja.appspot.com', scope = { businessId: 'b1', spaceId: 's1' };
const fileUrl = obj => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(obj)}?alt=media`;
const productPhoto = n => fileUrl(`businesses/b1/catalog/spaces/s1/product/main-${n}.webp`);
const v2 = extra => ({ version: 2, featured: true, banners: [], ...extra });

test('servidor: guarda tema, seções, categorias e fotos da loja normalizados e podados', () => {
  const g = T.generate('imersivo', { items: festa });
  const saved = readLayout(v2({ ...g, banners: [], photos: { ba0: { source: 'store', url: productPhoto('x1'), thumb: fileUrl('businesses/b1/catalog/spaces/s1/product/thumb-x1.webp'), zoom: 1.4 }, ve0: { source: 'catalog', fit: 'contain' }, fora: { source: 'catalog' } } }), scope, new Set(), { productIds: all });
  assert.equal(saved.theme.template, 'imersivo');
  assert.deepEqual(saved.sections, g.sections); assert.deepEqual(saved.collections, g.collections);
  assert.deepEqual(Object.keys(saved.photos).sort(), ['ba0', 've0']);
  assert.deepEqual(readLayout(saved, scope, new Set(), { productIds: all }), saved, 'salvar de novo não muda nada');
});

test('servidor: foto só da loja precisa estar na pasta de produtos desta loja', () => {
  const bad = [fileUrl('businesses/b2/catalog/spaces/s1/product/main-x.webp'), fileUrl('businesses/b1/catalog/spaces/s9/product/main-x.webp'), fileUrl('businesses/b1/catalog/spaces/s1/banner/main-x.webp'), 'https://outro.test/foto.webp'];
  for (const url of bad) assert.throws(() => readLayout(v2({ photos: { ba0: { source: 'store', url } } }), scope, new Set(), { productIds: all }), /loja|imagem|Imagem|HTTPS|inválid/);
});

test('loja pública: seções e categorias ocultas não vão ao ar; layout V1 continua igual', () => {
  const g = T.generate('essencial', { items: festa });
  g.collections[0].hidden = true; g.sections[0].hidden = true;
  const pub = publicLayout(readLayout(v2({ ...g, banners: [] }), scope, new Set(), { productIds: all }));
  assert.ok(pub.collections.every(c => !c.hidden)); assert.ok(pub.sections.every(s => !s.hidden));
  assert.ok(!pub.sections.some(s => s.collection === g.collections[0].id), 'seção de categoria oculta sai junto');
  assert.doesNotThrow(() => publicLayout({ version: 2, featured: true, banners: [], sections: [{ id: 's-a', type: 'all', title: '', hidden: false }] }));
  const v1 = readLayout({ version: 1, featured: true, slides: [], secondary: { template: 'easy', title: '', description: '', button: '', target: 'catalog', active: false, imageUrl: '' } }, scope);
  assert.equal(v1.theme, undefined); assert.equal(v1.sections, undefined);
});

test('cache: todo arquivo novo com etiqueta 243-tpl está na lista do service worker', () => {
  const ctx = vm.createContext({ self: { addEventListener() {} } });
  vm.runInContext(read('service-worker.js'), ctx);
  const list = new Set(vm.runInContext('ARQUIVOS', ctx).map(f => f.replace(/^\.\//, '')));
  const refs = new Set();
  for (const file of ['js/loja/storefront-pilot.js', 'js/loja/template-studio.js', 'js/online-store-ui.js']) {
    for (const m of read(file).matchAll(/(?<=['"`}])([./a-z0-9_-]+\.(?:js|css)\?v=(?:243-tpl|24224-loja|24225-enq|24228-loja|24230-studio|24244-loja2))['"`]/gi)) refs.add(path.posix.normalize(path.posix.join(m[1].startsWith('../') ? path.posix.dirname(file) : '.', m[1])).replace(/^\.\//, ''));
  }
  assert.ok(refs.size >= 7, 'acha as referências');
  for (const ref of refs) { assert.ok(list.has(ref), `faltando no cache: ${ref}`); assert.ok(fs.existsSync(path.join(__dirname, '..', ref.split('?')[0])), `arquivo ausente: ${ref}`); }
  assert.doesNotMatch(read('index.html') + read('catalogo.html'), /store-tpl-|template-studio|store-studio/, 'templates e estúdio só carregam sob demanda');
});

test('liberação própria: "templates" no painel master exige o editor de banners e começa desligada', () => {
  const G = require('../functions/src/services/store-pilot-grants');
  assert.equal(G.REQUIRES.templates, 'bannerEditor');
  assert.match(G.FEATURES.templates, /Templates/);
  const old = { workspaceGeneration: 0, revision: 3, features: { storefront: true, bannerEditor: true, consumerAccess: true, onlineLoyalty: true } };
  assert.equal(G.grantState(old, 0).features.templates, false, 'liberação já existente não liga templates sozinha');
  assert.equal(G.grantState({ ...old, features: { storefront: true, templates: true } }, 0).features.templates, false, 'sem o editor de banners, desliga');
  assert.throws(() => G.normalizeFeatures({ storefront: true, templates: true }), /exige/);
  const ui = read('js/online-store-ui.js');
  assert.match(ui, /const tplOn=\(\)=>v2Layout\(\)&&state\.data\?\.pilot\?\.templates===true/);
  assert.match(ui, /const studioOn=\(\)=>tplOn\(\)&&/);
  assert.match(ui, /if\(!tplOn\(\)\)return `<nav class="lo-tabs"/, 'sem liberação, as quatro áreas de antes');
  const svc = read('functions/src/services/online-store-service.js');
  assert.match(svc, /pilot\.templates!==true\)layout=withoutTemplate\(layout\)/, 'loja pública sem template quando desligado');
});

// O Storage em produção nega a verificação que lê mais de 2 documentos do Firestore; o Emulator não aplica o limite.
function storageDocReads(rules, matchHeader) {
  const start = rules.indexOf(matchHeader);
  assert.ok(start >= 0, 'bloco não encontrado: ' + matchHeader);
  let depth = 0, end = start;
  for (let i = start + matchHeader.length - 1; i < rules.length; i++) { if (rules[i] === '{') depth++; else if (rules[i] === '}' && --depth === 0) { end = i; break; } }
  const block = rules.slice(start, end), defs = new Map();
  for (const m of rules.matchAll(/function\s+(\w+)\s*\([^)]*\)\s*\{/g)) {
    let d = 0, j = m.index + m[0].length - 1;
    for (; j < rules.length; j++) { if (rules[j] === '{') d++; else if (rules[j] === '}' && --d === 0) break; }
    defs.set(m[1], rules.slice(m.index + m[0].length, j));
  }
  const docs = new Set(), seen = new Set();
  const walk = text => {
    for (const m of text.matchAll(/firestore\.(?:get|exists)\(\/databases\/\(default\)\/documents\/((?:\w+\/\$\([\w.]+\)\/?)+)\)/g)) docs.add(m[1]);
    for (const m of text.matchAll(/\b(\w+)\s*\(/g)) if (defs.has(m[1]) && !seen.has(m[1])) { seen.add(m[1]); walk(defs.get(m[1])); }
  };
  walk(block.replace(/function\s+\w+\s*\([^)]*\)\s*\{[\s\S]*?\n\s{6}\}/g, ''));
  return [...docs];
}

test('imagens da loja: a regra do Storage lê no máximo 2 documentos (empresa e Espaço) e aceita PNG', () => {
  const rules = read('storage.rules').replace(/\r\n/g, '\n');
  const docs = storageDocReads(rules, 'match /businesses/{businessId}/catalog/spaces/{spaceId}/{slot}/{fileName} {');
  assert.ok(docs.length <= 2, 'documentos lidos: ' + docs.join(' | '));
  assert.deepEqual(docs.sort(), ['businesses/$(businessId)', 'financialSpaces/$(spaceId)']);
  // O verificador enxerga o problema da regra anterior (empresa, membro e Espaço = 3 documentos).
  const withMember = rules.replace("let data=business(businessId);\n        return signedIn()", "let data=business(businessId);\n        return member(businessId).role == 'owner' && signedIn()");
  assert.notEqual(withMember, rules);
  assert.equal(storageDocReads(withMember, 'match /businesses/{businessId}/catalog/spaces/{spaceId}/{slot}/{fileName} {').length, 3);
  assert.match(rules, /data\.get\('ownerId',''\) == request\.auth\.uid/);
  assert.match(rules, /\(webp\|jpg\|png\)\$'\)\n\s+&& request\.resource\.size < 3 \* 1024 \* 1024\n\s+&& request\.resource\.contentType\.matches\('image\/\(webp\|jpeg\|png\)'\)/);
  // Servidor aceita o mesmo formato nos banners e fotos do layout.
  assert.equal((read('functions/src/services/storefront-layout.js').match(/\{1,80\}\\\.\(webp\|jpg\|png\)\$\//g) || []).length, 2);
});

test('imagens da loja: transparência preservada e mensagens por causa (formato, tamanho, conexão, permissão)', () => {
  const ui = read('js/online-store-ui.js'), pi = read('js/product-images.js'), st = read('js/firebase/catalog-image-storage.js');
  assert.equal((ui.match(/ProductImages\.processImage\(file,\{keepAlpha:true\}\)/g) || []).length, 4, 'logo, capa, banners e fotos da loja');
  assert.match(pi, /getContext\("2d", \{ alpha: keepAlpha \}\)/);
  assert.match(pi, /contentType = "image\/png"/);
  assert.match(pi, /Formato não suportado/); assert.match(pi, /menor que 10 MB/);
  for (const msg of ['Somente a conta proprietária', 'Sua sessão expirou', 'A conexão caiu durante o envio', 'Não foi possível enviar a imagem. Tente de novo'])
    assert.ok(st.includes(msg), msg);
  for (const f of ['js/loja/banner-editor.js', 'js/online-store-ui.js', 'js/loja/template-studio.js'])
    assert.doesNotMatch(read(f), /até (3|4|12) MB|> (4|12) \* 1024 \* 1024|>(4|12)\*1024\*1024/, f + ': limite único de 10 MB');
});

test('guia de fotos: Loja Online e produtos internos usam o mesmo guia, com medidas reais dos cards', () => {
  const PG = require('../js/photo-guide');
  const loja = PG.productPrompt({ product: 'Balão azul', where: 'a loja online Festa Exemplo', w: 1200, h: 1200, label: '1:1', framing: PG.GUIDE.place });
  assert.match(loja, /^Edite a foto anexada do produto "Balão azul" para a loja online Festa Exemplo\.\nFormato final: 1200 × 1200 px \(proporção 1:1\), JPG ou WebP\./);
  assert.ok(loja.includes(PG.PRESERVE));
  assert.match(PG.productPrompt({ w: 960, h: 1200, label: '4:5', bg: 'recorte', where: 'x', framing: 'y' }), /960 × 1200 px \(proporção 4:5\), PNG/);
  const svg = PG.exampleSvg({ n: 1, margin: 0.17, corner: false });
  assert.match(svg, /x="20.4" y="20.4" width="79.2" height="79.2"/);
  assert.doesNotMatch(svg, /<circle/);
  const studio = read('js/loja/template-studio.js'), images = read('js/product-images.js'), editor = read('js/image-framing.js');
  assert.match(studio, /import '\.\.\/photo-guide\.js\?v=24225-enq'/);
  for (const dup of ['Preserve fielmente o produto', 'fundo liso claro (branco', 'stroke-dasharray="3 3"'])
    assert.ok(![studio, images, editor].some(s => s.includes(dup)), 'sem cópia do guia: ' + dup);
  // Medidas de onde a orientação sai: foto guardada com até 1200 px e quadros reais dos cards (CSS).
  assert.match(images, /MAIN_MAX_DIMENSION = 1200/);
  assert.equal(PG.STORED, 1200);
  for (const [file, re] of [['css/produtos-mobile.css', /aspect-ratio: 3 \/ 2/], ['css/checkout-mobile.css', /aspect-ratio: 1\.45 \/ 1/],
    ['css/desktop-sales.css', /height: 104px;[\s\S]{0,80}width: 86px;/], ['css/produtos-desktop.css', /min-height: 181px/], ['css/product-images.css', /aspect-ratio:145\/205/],
    ['css/store-tpl-criativo.css', /\.tp-first \.sf-card-img \{ aspect-ratio: 8 \/ 5; \}[\s\S]*\.tp-first \.sf-card-img \{ aspect-ratio: 4 \/ 5; \}/], ['css/store-tpl-imersivo.css', /\.tp-spot \.tp-first \.sf-card-img \{ aspect-ratio: 1; \}/]])
    assert.match(read(file), re, file);
  const size = id => Object.values(PG.FRAMES).flat().find(f => f.id === id);
  assert.deepEqual([size('vender-pc').w, size('vender-pc').h, size('vender-cel').w, size('produtos-pc').h, size('produtos-cel').w], [86, 104, 1.45, 181, 3]);
  assert.deepEqual(PG.FRAMES.loja.map(f => f.w / f.h), ['quadrado', 'retrato', 'paisagem'].map(k => 1 / T.RATIOS[k].n), 'cards da loja = proporções do tema');
  // Margem segura calculada dos quadros reais (o corte de cada um numa foto quadrada).
  const m = k => { const s = PG.spec(k); return [s.marginX, s.marginY]; };
  assert.deepEqual([m('all'), m('pdv'), m('loja'), m('destaque')], [[14, 19], [14, 17], [10, 13], [10, 19]]);
  const card = PG.spec('loja', { ratio: T.RATIOS.retrato });
  assert.deepEqual([card.w, card.h, card.marginX, card.corner], [960, 1200, 8, true]);
  assert.match(PG.promptFor(PG.spec('destaque'), 'Balão azul'), /"Balão azul" para os destaques da loja online\.\nFormato final: 1200 × 1200 px/);
  assert.match(PG.guideHtml(PG.spec('pdv')), /data-photo-prompt="pdv"/);
  const html = read('index.html'), at = html.indexOf('js/photo-guide.js?v=24225-enq');
  assert.ok(at > 0 && at < html.indexOf('js/product-images.js?v=24225-enq'), 'guia carrega antes do cadastro');
  assert.ok(read('service-worker.js').includes("'./js/photo-guide.js?v=24225-enq'"));
  assert.ok(JSON.parse(read('public-site.manifest.json')).files.includes('js/photo-guide.js'));
});
