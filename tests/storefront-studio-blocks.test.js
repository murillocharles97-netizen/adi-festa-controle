'use strict';
// VECONI Studio (Fase 1): blocos da página inicial, ajustes por seção e editor sob demanda. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-loja';
const T = require('../functions/src/shared/storefront-theme');
const { readLayout, publicLayout } = require('../functions/src/services/storefront-layout');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const item = (id, name, category) => ({ productId: id, productName: name, category, salePrice: 10, productImage: `https://img.exemplo.test/${id}.webp`, active: true });
const festa = [
  ...['Balão azul', 'Balão rosa', 'Balão dourado'].map((n, i) => item('ba' + i, n, 'Balões')),
  ...['Energético lata', 'Energético tropical'].map((n, i) => item('en' + i, n, 'Energéticos')),
  ...['Pirulito', 'Bala de goma'].map((n, i) => item('do' + i, n, 'Doces'))
];
const all = new Set(festa.map(i => i.productId)), scope = { businessId: 'b1', spaceId: 's1' };
const banner = (id, extra = {}) => ({ id, model: 'split', active: true, kicker: '', title: 'Ofertas da semana', text: '', button: 'Ver', target: { type: 'catalog' }, images: [{ source: 'product', productId: 'ba0' }], colors: { bg: '#fff1cc', fg: '#4a3200' }, ...extra });
const v2 = extra => ({ version: 2, featured: true, banners: [], ...extra });

test('compatível: lojas existentes (sem blocos novos nem ajustes) ficam exatamente iguais', () => {
  const g = T.generate('essencial', { items: festa });
  const once = T.extras(g, { productIds: all });
  assert.deepEqual(once.sections, g.sections, 'seções geradas não mudam');
  for (const s of once.sections) assert.deepEqual(Object.keys(s).sort(), ['hidden', 'id', 'title', 'type', ...(s.type === 'collection' ? ['collection'] : [])].sort(), 'nenhum campo novo é criado sozinho');
  assert.deepEqual(T.extras(once, { productIds: all }), once, 'idempotente');
  assert.deepEqual(T.sectionLook(once.sections[0], T.vars(g.theme)), { attrs: '', style: '', title: '', display: '' }, 'sem ajustes, a seção segue o template');
});

test('blocos de banner: vários entre as seções, cada um com o próprio banner e tamanho', () => {
  const out = T.extras({ banners: [{ id: 'b1' }, { id: 'b2' }], sections: [
    { id: 's-b1', type: 'banner', banner: 'b1', size: 'faixa' }, { id: 's-b1x', type: 'banner', banner: 'b1' }, { id: 's-b9', type: 'banner', banner: 'b9' },
    { id: 's-b2', type: 'banner', banner: 'b2', size: 'gigante' }, { id: 's-loy', type: 'loyalty', title: 'Pontos', text: 'Troque por produtos', button: 'Ver' }, { id: 's-loy2', type: 'loyalty' }] }, { productIds: all });
  assert.deepEqual(out.sections.map(s => [s.id, s.banner, s.size]), [['s-b1', 'b1', 'faixa'], ['s-b2', 'b2', 'medio'], ['s-loy', undefined, undefined]]);
  assert.equal(out.sections[2].text, 'Troque por produtos'); assert.equal(out.sections[2].button, 'Ver');
});

test('ajustes por seção: só valores da lista; "Padrão" não grava nada', () => {
  const [s] = T.sections([{ id: 's-all', type: 'all', look: { font: 'classica', tsize: 'g', weight: 'forte', align: 'centro', card: 'p', ratio: 'retrato', gap: 'arejada', display: 'carrossel', colsM: 3, colsD: 5, bg: '#FFEEDD', cor: 'x', colsX: 9 } }], []);
  assert.deepEqual(s.look, { font: 'classica', tsize: 'g', weight: 'forte', align: 'centro', card: 'p', ratio: 'retrato', gap: 'arejada', display: 'carrossel', colsM: 3, colsD: 5, bg: '#ffeedd' });
  const [bad] = T.sections([{ id: 's-all', type: 'all', look: { colsD: 9, colsM: 0, font: 'comic', bg: 'azul' } }], []);
  assert.equal(bad.look, undefined, 'ajuste inválido some por inteiro');
  const [ban] = T.sections([{ id: 's-b', type: 'banner', banner: 'b1', look: { font: 'classica' } }], [], new Set(['b1']));
  assert.equal(ban.look, undefined, 'banner não usa ajustes de seção de produtos');
});

test('ajustes por seção: viram variáveis do template e o texto continua legível sobre o fundo escolhido', () => {
  const v = T.vars({ template: 'criativo' });
  for (const bg of ['#ffeedd', '#111827', '#16cdbb', '#ffff00']) {
    const lk = T.sectionLook({ look: { bg, card: 'g', colsD: 3, font: 'marcante', align: 'centro' } }, v);
    const css = Object.fromEntries(lk.style.split(';').map(x => x.split(':')));
    assert.ok(T.contrast(css['--t-text'], bg) >= 4.5, `texto sobre ${bg}`);
    assert.ok(T.contrast(css['--t-accent-text'], bg) >= 4.5, `destaque sobre ${bg}`);
    assert.match(lk.attrs, /data-cs="g"/); assert.match(lk.attrs, /data-cd/); assert.match(lk.attrs, /data-ta="centro"/);
    assert.match(lk.title, /font-family/);
  }
  assert.equal(T.sectionLook({ look: { display: 'grade' } }, v).display, 'grade');
});

test('servidor: guarda blocos e ajustes no rascunho; salvar de novo não muda nada', () => {
  const g = T.generate('essencial', { items: festa });
  const sections = [...g.sections.slice(0, 2), { id: 's-b1', type: 'banner', banner: 'b1', size: 'faixa', title: '', hidden: false }, { ...g.sections[2], look: { card: 'g', font: 'classica' } }, ...g.sections.slice(3)];
  const saved = readLayout(v2({ ...g, banners: [banner('b1')], sections }), scope, new Set(), { productIds: all });
  assert.deepEqual(saved.sections.find(s => s.id === 's-b1'), { id: 's-b1', type: 'banner', title: '', hidden: false, banner: 'b1', size: 'faixa' });
  assert.deepEqual(saved.sections[3].look, { card: 'g', font: 'classica' });
  assert.deepEqual(readLayout(saved, scope, new Set(), { productIds: all }), saved);
  const orphan = readLayout(v2({ ...g, banners: [], sections }), scope, new Set(), { productIds: all });
  assert.ok(!orphan.sections.some(s => s.type === 'banner'), 'bloco cujo banner foi apagado sai junto');
});

test('loja pública: bloco oculto não vai ao ar e o banner dele não volta para o carrossel', () => {
  const layout = v2({ banners: [banner('b1'), banner('b2'), banner('b3')], sections: [
    { id: 's-banners', type: 'banners', title: '', hidden: false }, { id: 's-b1', type: 'banner', banner: 'b1', size: 'medio', title: '', hidden: false },
    { id: 's-b2', type: 'banner', banner: 'b2', size: 'faixa', title: '', hidden: true }, { id: 's-all', type: 'all', title: '', hidden: false }] });
  const pub = publicLayout(layout);
  assert.deepEqual(pub.sections.map(s => s.id), ['s-banners', 's-b1', 's-all']);
  assert.deepEqual(pub.banners.map(b => b.id), ['b1', 'b3'], 'b1 fica no bloco; b2 (oculto) sai; b3 segue no carrossel');
});

test('renderizador: carrossel não repete banners colocados em blocos; cada seção marca o próprio bloco', () => {
  const pilot = read('js/loja/storefront-pilot.js');
  assert.match(pilot, /own = new Set\(\(designed\(\)\?\.sections \|\| \[\]\)\.filter\(s => s\.type === 'banner'\)/);
  assert.match(pilot, /if \(s\.type === 'banner'\) return bannerBlock\(s, after\)/);
  assert.match(pilot, /if \(s\.type === 'loyalty'\) return loyaltyBlock\(s, after\)/);
  assert.match(pilot, /if \(!loyalty\(\)\) return ''/, 'fidelidade só com o programa ligado');
  for (const kind of ['block(', 'tiles(', 'tp-all']) assert.ok(pilot.includes(kind));
  assert.equal((pilot.match(/\$\{blockAttr\((sec|s)\)\}/g) || []).length >= 5, true, 'data-block em todas as seções');
});

test('sob demanda: editor e ponte da prévia não entram na loja publicada nem no carregamento do app', () => {
  const html = read('index.html') + read('catalogo.html');
  assert.doesNotMatch(html, /store-editor|studio-bridge/);
  const pub = read('js/catalogo-publico.js');
  assert.doesNotMatch(pub, /^import .*studio-bridge/m, 'sem import estático');
  assert.match(pub, /import\('\.\/loja\/studio-bridge\.js\?v=24244-loja2'\)/, 'import dinâmico');
  assert.match(pub, /if\(event\.data\?\.type==='veconi-studio-focus'\)/, 'só reage a mensagens da prévia');
  const ui = read('js/online-store-ui.js');
  assert.match(ui, /js\/loja\/store-editor\.js\?v=24244-loja2/);
  assert.match(ui, /if\(studioOn\(\)\)return `<div class="se-host" data-store-editor>/, 'editor só com templates liberados');
});

test('cache: arquivos do Studio com a etiqueta em uso estão na lista do service worker', () => {
  const ctx = vm.createContext({ self: { addEventListener() {} } });
  vm.runInContext(read('service-worker.js'), ctx);
  const list = vm.runInContext('ARQUIVOS', ctx).map(f => f.replace(/^\.\//, '')), set = new Set(list);
  assert.equal(set.size, list.length, 'sem itens repetidos (addAll falharia)');
  // [quem referencia, como aparece no código, caminho servido]
  const refs = [['catalogo.html', 'js/catalogo-publico.js?v=24243-ordem'], ['index.html', 'js/online-store-ui.js?v=24244-loja2'],
    ['js/catalogo-publico.js', 'loja/storefront-pilot.js?v=24244-loja2', 'js/loja/storefront-pilot.js?v=24244-loja2'],
    ['js/catalogo-publico.js', 'loja/studio-bridge.js?v=24244-loja2', 'js/loja/studio-bridge.js?v=24244-loja2'],
    ['js/loja/storefront-pilot.js', 'functions/src/shared/storefront-theme.js?v=24244-loja2'], ['js/loja/template-studio.js', 'functions/src/shared/storefront-theme.js?v=24244-loja2'],
    ['js/loja/storefront-pilot.js', 'css/store-templates.css?v=24230-studio'], ['js/online-store-ui.js', 'js/loja/template-studio.js?v=24244-loja2'],
    ['js/online-store-ui.js', 'js/loja/store-editor.js?v=24244-loja2'], ['js/loja/store-editor.js', 'css/store-editor.css?v=24244-loja2']];
  for (const [file, text, served = text] of refs) {
    assert.ok(read(file).includes(text), `${file} referencia ${text}`);
    assert.ok(set.has(served), `faltando no cache: ${served}`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', served.split('?')[0])), `arquivo ausente: ${served}`);
  }
});

test('página pública da loja: toda etiqueta pedida por catalogo.html está no cache da versão', () => {
  const ctx = vm.createContext({ self: { addEventListener() {} } });
  vm.runInContext(read('service-worker.js'), ctx);
  const set = new Set(vm.runInContext('ARQUIVOS', ctx)), all = [...set];
  for (const [, url] of read('catalogo.html').matchAll(/(?:src|href)="(\.\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)) {
    const file = url.split('?')[0], variants = all.filter(f => f.split('?')[0] === file);
    if (!variants.length) continue; // fora do cache: vem da rede
    assert.ok(set.has(url) || (variants.length === 1 && variants[0] === file), `service worker recusaria ${url}`);
  }
});
