'use strict';
// Loja Online 2.0 (etapa 4): Studio com controles das estruturas novas e modo rápido no celular. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const T = require('../functions/src/shared/storefront-theme');
const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const editor = read('js/loja/store-editor.js'), studio = read('js/loja/template-studio.js');

test('tudo o que o editor grava nas seções novas é aceito pelo servidor (sem perda na confirmação do rascunho)', () => {
  const theme = T.generate('marca', { items: [{ productId: 'p1', productName: 'Bolo de cenoura', category: 'Bolos', salePrice: 30, productImage: 'https://img.example.test/p1.webp' }], categories: [], brand: {}, storeName: 'Doceria Exemplo' }).theme;
  const sections = [
    { id: 's1', type: 'spotlights', title: '', hidden: false, collections: ['c-bolos'], look: { height: 'alta', width: 'tela', split: 'destaque', showOn: 'computador' } },
    { id: 's2', type: 'categories', title: '', hidden: false, look: { shape: 'icones', showOn: 'celular', displayM: 'lista' } },
    { id: 's3', type: 'bestsellers', title: 'Os queridinhos', hidden: false, exclude: ['p2'], look: { displayM: 'carrossel', showOn: 'todos' } },
    { id: 's4', type: 'strip', title: '', hidden: false, text: 'Encomendas com 2 dias de antecedência', look: { width: 'tela' } },
    { id: 's5', type: 'story', title: 'Nossa história', hidden: false, text: 'Receitas de família.', button: 'nenhum', image: { type: 'product', id: 'p1' }, look: { height: 'baixa' } },
    { id: 's6', type: 'collection', title: '', hidden: false, collection: 'c-bolos', look: { display: 'painel', displayM: 'lista' } },
    { id: 's7', type: 'banners', title: '', hidden: false, look: { height: 'alta', showOn: 'celular' } }
  ];
  const collections = [{ id: 'c-bolos', name: 'Bolos', mode: 'auto', category: 'Bolos', include: [], exclude: [], order: [], menu: true, hidden: false, text: 'Feitos no dia', icon: 'presente' }];
  const out = T.extras({ version: 2, banners: [], theme, sections, collections }, { productIds: new Set(['p1', 'p2']) });
  assert.deepEqual(out.sections, sections);
  assert.deepEqual(out.collections, collections);
});

test('seções de página só oferecem os campos que o servidor aceita nelas', () => {
  assert.match(editor, /const LAYOUT_LOOK = new Set\(\['banners', 'banner', 'strip', 'spotlights', 'story'\]\);/);
  const theme = T.generate('direto', { items: [], categories: [], brand: {}, storeName: 'X' }).theme;
  const out = T.extras({ version: 2, banners: [], theme, collections: [], sections: [{ id: 's', type: 'strip', title: '', hidden: false, text: '', look: { displayM: 'lista', colsM: 2, font: 'classica', width: 'tela' } }] }, { productIds: new Set() });
  assert.deepEqual(out.sections[0].look, { width: 'tela' }, 'campos de produtos não valem em seção de página');
});

test('editor: tipos novos, modo rápido só nas estruturas 2.0 e loja antiga igual', () => {
  for (const k of ['strip', 'bestsellers', 'spotlights', 'story']) assert.match(editor, new RegExp(`\\b${k}: \\['`), `${k} tem nome e ícone`);
  assert.match(editor, /const QUICK = \[\['colors', 'Cores e logo'.*\['opening', 'Abertura'.*\['sections', 'Seções'.*\['cards', 'Cartões'.*\['cats', 'Categorias'.*\['devices', 'Celular e computador'/);
  assert.match(editor, /\.\.\.\(v2\(\) \? \[\['quick', 'Rápido', 'zap'\]\] : \[\]\)/, 'aba Rápido só com estrutura 2.0');
  assert.match(editor, /\$\{v2\(\) \? `<section class="se-quick"/, 'atalhos só com estrutura 2.0');
  assert.match(editor, /return titleG \+ prodG \+ spaceG \+ \(v2\(\) \? v2Look\(s\) : ''\) \+ reset;/, 'controles novos não aparecem para templates anteriores');
  assert.match(editor, /Não dá para incluir produto: o título “Mais vendidos” precisa ser verdadeiro\./);
  assert.doesNotMatch(editor, /data-se="rank-add"/, 'mais vendidos: só tirar, nunca incluir');
});

test('categorias: texto e ícone da Loja 2.0 e nada se perde ao salvar o diálogo', () => {
  assert.match(studio, /const keep = existing \? Object\.fromEntries\(Object\.entries\(existing\)\.filter\(\(\[k\]\) => \['text', 'icon', 'image'\]\.includes\(k\)\)\) : \{\};/);
  assert.match(studio, /const value = \{ \.\.\.extra, id:/);
  assert.match(studio, /data-col="text" maxlength="110"/);
  assert.match(studio, /Object\.entries\(T\.ICONS\)/);
});

test('movimento: gaveta, atalhos e reordenação respeitam movimento reduzido', () => {
  const css = read('css/store-editor.css');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.se-q-btn, \.se\[data-pane="quick"\] \.se-drawer:not\(\[hidden\]\) \{ transition: none !important; \} \}/);
  assert.match(editor, /const still = matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/);
  assert.match(read('css/store-wizard.css'), /prefers-reduced-motion: reduce/);
});
