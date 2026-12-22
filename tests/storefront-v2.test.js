'use strict';
// Loja Online 2.0 (etapa 1): estruturas Essencial, Shopping e Vitrine no motor de templates, seções e campos novos,
// mais vendidos com vendas reais e proteção contra o app anterior. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-loja';
const T = require('../functions/src/shared/storefront-theme');
const { readLayout, publicLayout, visibleBanners, keepStudioBlocks, keepStorefront2, withoutStorefront2 } = require('../functions/src/services/storefront-layout');
const grants = require('../functions/src/services/store-pilot-grants');

const item = (id, name, category, photo = true, extra = {}) => ({ productId: id, productName: name, category, salePrice: 10, productImage: photo ? `https://img.exemplo.test/${id}.webp` : '', active: true, ...extra });
const doceria = [
  ...['Bolo de cenoura', 'Bolo de fubá', 'Bolo red velvet', 'Bolo de laranja'].map((n, i) => item('bo' + i, n, 'Bolos', true, { featured: i === 0 })),
  ...['Brigadeiro', 'Beijinho', 'Bombom de morango'].map((n, i) => item('do' + i, n, 'Doces')),
  ...['Torta de limão', 'Torta holandesa'].map((n, i) => item('to' + i, n, 'Tortas', i === 0)),
  ...['Café coado', 'Chá gelado'].map((n, i) => item('be' + i, n, 'Cafés', false))
];
const all = new Set(doceria.map(i => i.productId)), scope = { businessId: 'b1', spaceId: 's1' };
const ctx = extra => ({ items: doceria, categories: [], brand: { accent: '#b4436c' }, storeName: 'Doceria Exemplo', welcomeText: 'Doces feitos em casa, por encomenda.', banners: [], settings: { pickupEnabled: true }, ...extra });
const banner = (id, extra = {}) => ({ id, model: 'split', active: true, kicker: '', title: 'Novidades', text: '', button: 'Ver', target: { type: 'catalog' }, images: [{ source: 'product', productId: 'bo0' }], colors: { bg: '#fff1cc', fg: '#4a2a00' }, ...extra });
const PROMO = /%|desconto|oferta|promo|mais vendid|grátis|R\$|avalia|estrela|últimas/i;

test('estruturas: ids novos, nomes da tela e fora da escolha de templates anterior', () => {
  assert.deepEqual(T.V2_IDS, ['direto', 'shopping', 'marca']);
  assert.deepEqual(Object.keys(T.TEMPLATES), ['essencial', 'criativo', 'imersivo'], 'a escolha anterior continua com os três de antes');
  assert.deepEqual(T.V2_IDS.map(id => T.info(id).name), ['Essencial', 'Shopping', 'Vitrine']);
  for (const id of T.V2_IDS) {
    const t = T.theme({ template: id });
    assert.equal(t.template, id, 'o servidor não rebaixa a estrutura para o Essencial anterior');
    assert.deepEqual(Object.keys(t.header), ['logo', 'name', 'align', 'nav', 'mobileNav']);
    assert.deepEqual(Object.keys(t.card), ['size', 'style', 'ratio', 'fit', 'info', 'button', 'radius', 'stockHint']);
    assert.deepEqual(T.theme(t), t, 'idempotente');
  }
  const legacy = T.theme({ template: 'criativo', header: { nav: 'faixa' }, card: { button: 'texto', radius: 'reto', stockHint: false }, colors: { soft: '#eeeeee' } });
  assert.deepEqual(Object.keys(legacy.header), ['logo', 'name', 'align'], 'template anterior não ganha campos novos');
  assert.deepEqual(Object.keys(legacy.card), ['size', 'style', 'ratio', 'fit', 'info']);
  assert.equal(legacy.colors.soft, undefined);
  const custom = T.theme({ template: 'shopping', header: { nav: 'botao', mobileNav: 'xx' }, card: { button: 'texto', radius: 'oval', stockHint: false }, colors: { soft: '#FFEEDD' } });
  assert.equal(custom.header.nav, 'botao'); assert.equal(custom.header.mobileNav, 'fotos', 'valor desconhecido volta ao padrão da estrutura');
  assert.equal(custom.card.button, 'texto'); assert.equal(custom.card.radius, 'suave'); assert.equal(custom.card.stockHint, false); assert.equal(custom.colors.soft, '#ffeedd');
});

test('cores: tons suaves e faixa da marca sempre legíveis, no claro e no escuro', () => {
  for (const accent of ['#b4436c', '#ffe600', '#0f9f94', '#111111', '#f5f5f5']) for (const id of T.V2_IDS) {
    const v = T.vars({ template: id, colors: { accent } }).vars;
    for (const m of ['tl', 'td']) {
      assert.ok(T.contrast(v[`--${m}-softInk`], v[`--${m}-soft`]) >= 4.5, `${id} ${accent} ${m}: texto sobre o tom suave`);
      assert.ok(T.contrast(v[`--${m}-onBand`], v[`--${m}-band`]) >= 4.5, `${id} ${accent} ${m}: texto sobre a faixa`);
      assert.ok(T.contrast(v[`--${m}-text`], v[`--${m}-page`]) >= 4.5, `${id} ${accent} ${m}: texto da página`);
    }
  }
  assert.equal(T.vars({ template: 'essencial' }).vars['--tl-soft'], undefined, 'template anterior: mesmas variáveis de antes');
});

test('seções novas: faixa, mais vendidos, coleções em destaque e "Sobre a loja", normalizadas e podadas', () => {
  const cols = [{ id: 'c-bolos', name: 'Bolos', category: 'Bolos' }, { id: 'c-doces', name: 'Doces', category: 'Doces' }];
  const out = T.extras({ banners: [{ id: 'b1' }], collections: cols, sections: [
    { id: 's-strip', type: 'strip', text: 'x'.repeat(120), look: { showOn: 'celular', font: 'marcante', colsM: 1 } },
    { id: 's-strip2', type: 'strip' },
    { id: 's-best', type: 'bestsellers', title: 'Mais pedidos', exclude: ['bo1', 'fora', 'bo1'] },
    { id: 's-spot', type: 'spotlights', collections: ['c-bolos', 'c-x', 'c-doces'], look: { split: 'destaque', height: 'alta', width: 'tela' } },
    { id: 's-story', type: 'story', title: 'Nossa história', text: 'y'.repeat(500), button: 'nada', image: { type: 'product', id: 'fora' } },
    { id: 's-all', type: 'all', look: { display: 'painel', displayM: 'lista', showOn: 'computador', shape: 'circulos', split: 'iguais' } }
  ] }, { productIds: all });
  const by = Object.fromEntries(out.sections.map(s => [s.id, s]));
  assert.deepEqual(Object.keys(by), ['s-strip', 's-best', 's-spot', 's-story', 's-all'], 'uma de cada tipo');
  assert.equal(by['s-strip'].text.length, 90);
  assert.deepEqual(by['s-strip'].look, { showOn: 'celular' }, 'faixa não usa ajustes de seção de produtos');
  assert.deepEqual(by['s-best'].exclude, ['bo1'], 'só produtos da loja');
  assert.deepEqual(by['s-spot'].collections, ['c-bolos', 'c-doces']);
  assert.deepEqual(by['s-spot'].look, { width: 'tela', height: 'alta', split: 'destaque' });
  assert.equal(by['s-story'].text.length, 400); assert.equal(by['s-story'].button, 'whatsapp'); assert.equal(by['s-story'].image, undefined, 'foto de produto fora da loja é podada');
  assert.deepEqual(by['s-all'].look, { display: 'painel', displayM: 'lista', shape: 'circulos', showOn: 'computador', split: 'iguais' });
  assert.deepEqual(T.extras(out, { productIds: all }), out, 'idempotente');
  const story = T.extras({ banners: [{ id: 'b1' }], sections: [{ id: 's', type: 'story', image: { type: 'banner', id: 'b1' } }] }).sections[0];
  assert.deepEqual(story.image, { type: 'banner', id: 'b1' }, 'pode reaproveitar a foto de um banner');
  assert.equal(T.extras({ banners: [], sections: [{ id: 's', type: 'story', image: { type: 'banner', id: 'b1' } }] }).sections[0].image, undefined, 'banner apagado leva a referência junto');
});

test('coleções: texto, ícone do conjunto fixo e capa reaproveitada; ícone sugerido pela palavra', () => {
  const [c] = T.collections([{ id: 'c1', name: 'Bolos', category: 'Bolos', text: 'z'.repeat(200), icon: 'foguete', image: { type: 'product', id: 'bo2' } }], all, new Set());
  assert.equal(c.text.length, 110); assert.equal(c.icon, undefined); assert.deepEqual(c.image, { type: 'product', id: 'bo2' });
  assert.equal(T.collections([{ id: 'c1', name: 'Bolos', category: 'Bolos', icon: 'bolo' }])[0].icon, 'bolo');
  const old = T.collections([{ id: 'c1', name: 'Bolos', category: 'Bolos' }])[0];
  assert.deepEqual(Object.keys(old), ['id', 'name', 'mode', 'category', 'include', 'exclude', 'order', 'menu', 'hidden'], 'coleção antiga fica igual');
  for (const [name, icon] of [['Bolos caseiros', 'bolo'], ['Brigadeiros gourmet', 'docinho'], ['Tortas', 'torta'], ['Kits de presente', 'presente'], ['Cafés', 'xicara'],
    ['Bebidas geladas', 'copo'], ['Cadernos', 'caderno'], ['Lápis e canetas', 'caneta'], ['Embalagens', 'caixa'], ['Tintas e pincéis', 'pincel'], ['Mochilas', 'mochila'], ['Chaveiros', ''], ['Diversos', 'etiqueta']])
    assert.equal(T.iconFor(name), icon, name);
  for (const id of Object.keys(T.ICONS)) assert.match(id, /^[a-z]+$/);
});

test('mais vendidos: só vendas reais do período, 3 vendas ou mais, até 12, sem inventar', () => {
  const now = Date.UTC(2026, 11, 21), day = 864e5, sale = (daysAgo, ...items) => ({ at: now - daysAgo * day, items: items.map(([productId, quantity]) => ({ productId, quantity })) });
  const sales = [
    sale(1, ['bo0', 1], ['do0', 2]), sale(2, ['bo0', 1]), sale(3, ['bo0', 1], ['bo0', 4]), sale(5, ['do0', 1]), sale(6, ['do0', 1]),
    sale(7, ['to0', 50]), sale(8, ['to0', 1]),
    sale(100, ['be0', 1]), sale(101, ['be0', 1]), sale(102, ['be0', 1]),
    sale(1, ['fora', 1]), sale(2, ['fora', 1]), sale(3, ['fora', 1]),
    sale(1, ['do1', 0]), sale(1, ['do1', -2]), sale(1, ['do1', 'x'])
  ];
  assert.deepEqual(T.bestsellers(sales, { productIds: all, now }), ['bo0', 'do0'], 'empate em vendas: mais unidades primeiro; uma venda grande sozinha não entra');
  assert.deepEqual(T.bestsellers(sales, { productIds: all, now, exclude: ['do0'] }), ['bo0'], 'o lojista só pode tirar produtos');
  assert.deepEqual(T.bestsellers([], { now }), []);
  const many = [...Array(20)].flatMap((_, i) => [1, 2, 3].map(d => sale(d, ['p' + i, 1])));
  assert.equal(T.bestsellers(many, { now }).length, 12);
  assert.equal(T.rankShows(['a', 'b', 'c'], 20), false, 'menos de 4 no ranking');
  assert.equal(T.rankShows(['a', 'b', 'c', 'd'], 7), false, 'menos de 8 produtos na loja');
  assert.equal(T.rankShows(['a', 'b', 'c', 'd'], 8), true);
  const lay = T.extras({ rank: ['bo0', 'fora', 'bo0', 'do0', ...[...Array(20)].map((_, i) => 'x' + i)] }, { productIds: all });
  assert.deepEqual(lay.rank, ['bo0', 'do0'], 'o servidor só aceita ids que estão na loja');
  assert.equal(T.extras({ rank: [...Array(20)].map((_, i) => 'x' + i) }).rank.length, 12);
});

test('geração: cada estrutura monta a própria página só com dados reais', () => {
  const kinds = {};
  for (const id of T.V2_IDS) {
    const g = T.generate(id, ctx());
    kinds[id] = g.sections.map(s => s.type);
    assert.equal(g.theme.template, id);
    assert.doesNotMatch(JSON.stringify(g), PROMO, `${id}: sem promoção, avaliação ou urgência inventadas`);
    assert.deepEqual(T.extras(g, { productIds: all }).sections, g.sections, 'saída já normalizada');
    assert.deepEqual(T.extras(g, { productIds: all }).collections, g.collections);
    assert.deepEqual(g.collections.map(c => c.category), ['Bolos', 'Doces', 'Cafés', 'Tortas'], 'maiores categorias primeiro, todas no menu');
    assert.deepEqual(g.collections.map(c => c.icon), ['bolo', 'docinho', 'xicara', 'torta']);
  }
  assert.deepEqual(kinds.direto, ['strip', 'banners', 'all'], 'Essencial: faixa (há retirada), banner opcional e a grade');
  assert.deepEqual(kinds.shopping, ['banners', 'categories', 'bestsellers', 'featured', 'collection', 'collection', 'collection', 'collection'], 'Shopping: carrossel, categorias, mais vendidos, destaques e departamentos');
  assert.deepEqual(kinds.marca, ['banners', 'spotlights', 'featured', 'story', 'collection', 'collection', 'collection', 'collection', 'all'], 'Vitrine: abertura, coleções, escolhas, sobre e trilhos');
  assert.equal(new Set(Object.values(kinds).map(String)).size, 3, 'as três estruturas são realmente diferentes');
  // Banners: só o Shopping cria sozinho, com fotos reais; Essencial e Vitrine não.
  assert.equal(T.generate('direto', ctx()).banners, undefined);
  assert.equal(T.generate('marca', ctx()).banners, undefined);
  const shop = T.generate('shopping', ctx());
  assert.deepEqual(shop.banners.map(b => [b.model, b.target.type, b.target.id || '']), [['split', 'catalog', ''], ['split', 'category', 'Bolos'], ['split', 'category', 'Doces']], 'texto nunca fica sobre a foto do produto');
  assert.match(shop.banners[0].title, /Doceria Exemplo/);
  for (const b of shop.banners) { assert.ok(b.images.every(i => all.has(i.productId) && doceria.find(x => x.productId === i.productId).productImage), 'só fotos reais do cadastro'); assert.equal(b.button.length <= 22, true); }
  assert.equal(shop.banners[1].text, '', 'quantidade e preço vêm da loja na hora de mostrar, nunca gravados');
  assert.equal(T.generate('shopping', ctx({ banners: [banner('b1')] })).banners, undefined, 'banners existentes nunca são trocados');
});

test('geração: adapta quando falta conteúdo (sem foto, sem categoria, catálogo pequeno, sem serviço, sem boas-vindas)', () => {
  const semFoto = doceria.map(i => ({ ...i, productImage: '' }));
  assert.equal(T.generate('shopping', ctx({ items: semFoto })).banners.length, 0, 'sem foto nenhuma: nenhum banner inventado');
  assert.ok(!T.generate('marca', ctx({ items: semFoto })).sections.some(s => s.type === 'spotlights'), 'sem 2 categorias com foto: sem coleções em destaque');
  const umaCategoria = doceria.map(i => ({ ...i, category: 'Doces' }));
  for (const id of T.V2_IDS) assert.deepEqual(T.generate(id, ctx({ items: umaCategoria })).collections, [], `${id}: uma categoria só não vira menu`);
  assert.deepEqual(T.generate('shopping', ctx({ items: doceria.slice(0, 3) })).sections.map(s => s.type), ['banners', 'featured', 'all'], 'Shopping com 3 produtos: grade simples');
  assert.equal(T.generate('shopping', ctx({ items: doceria.slice(0, 3) })).banners.length, 1, 'um slide só');
  assert.deepEqual(T.generate('direto', ctx({ settings: {} })).sections.map(s => s.type), ['banners', 'all'], 'sem retirada, entrega ou WhatsApp: sem faixa');
  assert.ok(T.generate('direto', ctx({ settings: { whatsapp: '5511999990000' } })).sections.some(s => s.type === 'strip'));
  assert.ok(!T.generate('marca', ctx({ welcomeText: '' })).sections.some(s => s.type === 'story'), 'sem boas-vindas: sem "Sobre a loja"');
  const longo = 'Doceria e Confeitaria Artesanal da Família Exemplo com Nome Muito Comprido';
  assert.ok(T.generate('shopping', ctx({ storeName: longo })).banners[0].title.length <= 60);
});

test('indicação do assistente: só com o cadastro', () => {
  const n = (count, { photo = 1, cats = 1 } = {}) => [...Array(count)].map((_, i) => item('p' + i, 'Produto ' + i, 'Cat ' + (i % cats), i < count * photo));
  assert.equal(T.recommend({ items: n(16) }).id, 'marca');
  assert.equal(T.recommend({ items: n(61) }).id, 'direto', 'acima de 60 produtos não indica a Vitrine');
  assert.equal(T.recommend({ items: n(120, { photo: 0.5, cats: 5 }) }).id, 'shopping');
  assert.equal(T.recommend({ items: n(29, { photo: 0.5, cats: 5 }) }).id, 'direto');
  assert.equal(T.recommend({ items: n(40, { photo: 0.2, cats: 2 }) }).id, 'direto');
  assert.equal(T.recommend({ items: [] }).id, 'direto');
  assert.deepEqual(T.recommend({ items: n(10, { photo: 0.5, cats: 2 }) }), { id: 'direto', products: 10, photos: 5, categories: 2 });
});

test('servidor: banner aceita o texto no celular (sobre ou abaixo da foto); valor desconhecido é ignorado', () => {
  const lay = readLayout({ version: 2, featured: true, banners: [banner('b1', { options: { mobileText: 'abaixo' } }), banner('b2', { options: { mobileText: 'lado' } })] }, scope, new Set(), { productIds: all });
  assert.equal(lay.banners[0].options.mobileText, 'abaixo');
  assert.equal(lay.banners[1].options.mobileText, undefined);
  assert.deepEqual(Object.keys(readLayout({ version: 2, featured: true, banners: [banner('b1')] }, scope, new Set()).banners[0].options), ['side', 'frame', 'align'], 'banner antigo fica igual');
});

// Rascunho de uma loja na Vitrine com tudo o que a Loja 2.0 acrescenta.
function vitrine() {
  const g = T.generate('marca', ctx());
  const sections = g.sections.map(s => s.type === 'featured' ? { ...s, look: { colsD: 5, showOn: 'computador', displayM: 'carrossel' } } : s.type === 'banners' ? { ...s, look: { height: 'alta' } } : s);
  const collections = g.collections.map((c, i) => i === 0 ? { ...c, text: 'Feitos no dia', image: { type: 'product', id: 'bo1' } } : c);
  return readLayout({ version: 2, featured: true, banners: [banner('b1', { options: { mobileText: 'abaixo' } })], theme: { ...g.theme, header: { ...g.theme.header, nav: 'faixa' }, colors: { ...g.theme.colors, soft: '#fbeef3' } },
    sections, collections, rank: ['bo0', 'do0', 'to0', 'bo1'] }, scope, new Set(), { productIds: all });
}
// O que o app anterior manda depois de editar a loja: normaliza com o motor antigo (sem nada da Loja 2.0).
function oldApp(layout, edit = x => x) {
  const v1Look = l => { if (!l) return null; const o = { ...l }; for (const k of T.LOOK_V2_KEYS) delete o[k]; if (o.display === 'painel') delete o.display; return Object.keys(o).length ? o : null; };
  const theme = { ...layout.theme, template: T.isV2(layout.theme.template) ? 'essencial' : layout.theme.template, colors: { ...layout.theme.colors }, header: { ...layout.theme.header }, card: { ...layout.theme.card } };
  delete theme.colors.soft; delete theme.header.nav; delete theme.header.mobileNav; for (const k of ['button', 'radius', 'stockHint']) delete theme.card[k];
  const next = { version: 2, featured: layout.featured, banners: layout.banners.map(b => { const { mobileText, ...options } = b.options; return { ...b, options }; }), theme,
    sections: layout.sections.filter(s => !T.V2_SECTIONS.includes(s.type)).map(s => { const { look, ...rest } = s, lk = T.LOOK_SECTIONS_V1.has(s.type) ? v1Look(look) : null; return lk ? { ...rest, look: lk } : rest; }),
    collections: layout.collections.map(({ text, icon, image, ...c }) => c), photos: layout.photos || {} };
  return readLayout(edit(next), scope, new Set(), { productIds: all });
}

test('app anterior: editar a loja não apaga nem rebaixa nada da Loja 2.0', () => {
  const prior = vitrine();
  const next = oldApp(prior, l => ({ ...l, theme: { ...l.theme, colors: { ...l.theme.colors, accent: '#336699' } },
    sections: [...l.sections].reverse().map(s => s.type === 'all' ? { ...s, title: 'Toda a doceria' } : s), banners: [...l.banners, banner('b2')] }));
  const kept = keepStorefront2(prior, keepStudioBlocks(prior, next, { productIds: all }), { productIds: all });
  assert.equal(kept.theme.template, 'marca', 'a estrutura continua');
  assert.equal(kept.theme.colors.accent, '#336699', 'a cor nova vale');
  assert.equal(kept.theme.colors.soft, '#fbeef3'); assert.equal(kept.theme.header.nav, 'faixa'); assert.equal(kept.theme.card.button, 'sacola');
  for (const type of T.V2_SECTIONS.filter(t => prior.sections.some(s => s.type === t))) assert.ok(kept.sections.some(s => s.type === type), `seção ${type} volta`);
  assert.equal(kept.sections.find(s => s.type === 'all').title, 'Toda a doceria', 'título novo vale');
  assert.deepEqual(kept.sections.find(s => s.type === 'featured').look, { colsD: 5, displayM: 'carrossel', showOn: 'computador' }, 'ajuste antigo e ajustes novos juntos');
  assert.deepEqual(kept.sections.find(s => s.type === 'banners').look, { height: 'alta' });
  assert.equal(kept.collections[0].text, 'Feitos no dia'); assert.deepEqual(kept.collections[0].image, { type: 'product', id: 'bo1' }); assert.equal(kept.collections[0].icon, 'bolo');
  assert.equal(kept.banners.find(b => b.id === 'b1').options.mobileText, 'abaixo'); assert.equal(kept.banners.length, 2, 'banner novo do app anterior entra');
  assert.deepEqual(kept.rank, ['bo0', 'do0', 'to0', 'bo1']);
  // Seções novas voltam perto de onde estavam (depois da vizinha anterior que continua na lista).
  const order = kept.sections.map(s => s.type);
  assert.equal(order.indexOf('story'), order.indexOf('featured') + 1, '"Sobre a loja" volta logo depois das escolhas da loja');
  assert.deepEqual(keepStorefront2(prior, kept, { productIds: all }), kept, 'salvar de novo pelo app anterior não muda nada');
  // O app anterior escolhe um template anterior (Criativo): vale, e o que é da Loja 2.0 fica guardado.
  const criativo = keepStorefront2(prior, oldApp(prior, l => ({ ...l, theme: { ...T.theme({ template: 'criativo' }) } })), { productIds: all });
  assert.equal(criativo.theme.template, 'criativo'); assert.ok(criativo.sections.some(s => s.type === 'story'));
});

test('app anterior e lojas sem a Loja 2.0: nada muda', () => {
  const g = T.generate('criativo', ctx());
  const prior = readLayout({ version: 2, featured: true, banners: [banner('b1')], ...g, sections: [...g.sections, { id: 's-b1', type: 'banner', banner: 'b1', size: 'faixa' }] }, scope, new Set(), { productIds: all });
  const next = readLayout({ ...prior, sections: [...prior.sections].reverse() }, scope, new Set(), { productIds: all });
  assert.deepEqual(keepStorefront2(prior, next, { productIds: all }), next, 'loja de template anterior: o pedido passa igual');
  assert.deepEqual(keepStorefront2(undefined, next, { productIds: all }), next, 'loja nova sem rascunho anterior');
  assert.equal(keepStorefront2(prior, { version: 1, slides: [] }).version, 1, 'layout 1 não é tocado');
});

test('sem a liberação "storefront2": o pedido não cria estrutura, seção nem ajuste da Loja 2.0', () => {
  const g = T.generate('essencial', ctx());
  const prior = readLayout({ version: 2, featured: true, banners: [], ...g }, scope, new Set(), { productIds: all });
  const tried = readLayout({ ...vitrine(), banners: [] }, scope, new Set(), { productIds: all });
  const out = keepStorefront2(prior, tried, { productIds: all });
  assert.equal(out.theme.template, 'essencial', 'a estrutura nova não entra');
  assert.ok(!out.sections.some(s => T.V2_SECTIONS.includes(s.type)));
  assert.ok(!out.sections.some(s => s.look && T.LOOK_V2_KEYS.some(k => k in s.look)));
  assert.ok(!out.collections.some(c => c.text || c.image || c.icon));
  assert.equal(out.rank, undefined);
  assert.equal(keepStorefront2(undefined, tried, { productIds: all }).theme, undefined, 'sem tema anterior, fica sem tema');
});

test('loja pública: sem a liberação, partes da Loja 2.0 ficam só guardadas', () => {
  const lay = vitrine(), pub = withoutStorefront2(publicLayout(lay));
  assert.ok(!pub.sections.some(s => T.V2_SECTIONS.includes(s.type)));
  assert.equal(pub.rank, undefined); assert.ok(!pub.collections.some(c => c.text || c.image));
  assert.equal(pub.banners[0].options.mobileText, undefined);
  assert.deepEqual(pub.sections.find(s => s.type === 'featured').look, { colsD: 5 }, 'ajuste anterior continua');
  assert.equal(publicLayout(lay).rank, undefined, 'sem a seção "Mais vendidos", o ranking não vai para o documento público');
  const withRank = extra => ({ ...lay, sections: [...lay.sections, { id: 's-mv', type: 'bestsellers', exclude: [], ...extra }] });
  assert.deepEqual(publicLayout(withRank()).rank, lay.rank, 'com a seção visível, o ranking vai para a loja');
  assert.equal(publicLayout(withRank({ hidden: true })).rank, undefined, 'seção oculta não expõe o ranking');
  assert.deepEqual(publicLayout(withRank({ exclude: ['do0'] })).rank, ['bo0', 'to0', 'bo1'], 'produto retirado pelo lojista fica de fora');
  assert.deepEqual(publicLayout(withRank(), { productIds: new Set(['bo0', 'bo1']) }).rank, ['bo0', 'bo1'], 'só produtos publicados');
});

test('segurança: banner de bloco oculto não volta ao público e texto malformado é recusado sem erro interno', () => {
  const lay = readLayout({ version: 2, featured: true, banners: [banner('b1'), banner('b2')], theme: T.theme({ template: 'shopping' }),
    sections: [{ id: 's-b', type: 'banner', banner: 'b2', hidden: true }, { id: 's-t', type: 'all' }] }, scope, new Set(), { productIds: all });
  assert.deepEqual(visibleBanners(lay).map(b => b.id), ['b1']);
  assert.deepEqual(publicLayout(lay).banners.map(b => b.id), ['b1']);
  // Objeto no lugar do texto: vira vazio ou é recusado como pedido inválido, nunca derruba a Function.
  const odd = { toString: null, valueOf: null };
  for (const section of [{ id: 's-x', type: 'strip', text: odd }, { id: odd, type: 'all' }, { id: 's-x', type: 'story', text: odd }, { id: 's-x', type: 'collection', collection: odd }]) {
    try { readLayout({ version: 2, featured: true, banners: [], theme: T.theme({ template: 'shopping' }), sections: [section] }, scope, new Set(), { productIds: all }); }
    catch (e) { assert.equal(e.code, 'invalid-argument', JSON.stringify(section)); }
  }
});

// A prova em navegador fica em scripts/audit-loja-2.0.cjs e audit-loja-2.0-painel.cjs; aqui, a trava contra a volta do trecho.
test('segurança: nome de categoria, seção e controle nunca entra na tela sem escape', () => {
  const v2 = read('js/loja/storefront-v2.js');
  assert.match(v2, /const meta = \[esc\(h\.categoryName\(item\.category\)\)/);
  assert.doesNotMatch(v2, /startsWith\('<b>'\)/, 'nada decide o escape pelo começo do texto');
  assert.match(read('js/loja/store-editor.js'), /class="se-label">\$\{esc\(label\)\}/);
  assert.match(read('js/loja/template-studio.js'), /class="ts-label">\$\{esc\(label\)\}/);
});

test('liberação: "Loja Online 2.0" exige templates e começa desligada', () => {
  assert.equal(grants.REQUIRES.storefront2, 'templates');
  assert.ok(grants.FEATURES.storefront2);
  assert.equal(grants.grantState(null, 0).features.storefront2, false);
  const on = { storefront: true, bannerEditor: true, consumerAccess: false, onlineLoyalty: false, templates: true, storefront2: true };
  assert.equal(grants.grantState({ workspaceGeneration: 0, revision: 1, features: on }, 0).features.storefront2, true);
  assert.equal(grants.grantState({ workspaceGeneration: 0, revision: 1, features: { ...on, templates: false } }, 0).features.storefront2, false, 'sem templates, desliga');
  assert.throws(() => grants.normalizeFeatures({ ...on, templates: false }), /exige/);
  assert.deepEqual(grants.normalizeFeatures({ storefront: true }), { storefront: true, bannerEditor: false, consumerAccess: false, onlineLoyalty: false, templates: false, storefront2: false }, 'painel anterior (sem a chave nova) continua aceito');
});

/* ---------- Etapa 2: loja pública das três estruturas ---------- */
const fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const NEW_FILES = ['css/store-v2.css', 'css/motion.css', 'js/loja/motion.js', 'js/loja/storefront-v2.js'];

test('loja pública: só a loja com estrutura 2.0 baixa o código novo, e o pedido bate com o cache do app', () => {
  const pilot = read('js/loja/storefront-pilot.js'), sw = read('service-worker.js');
  const loads = [...pilot.matchAll(/import\('\.\/(motion|storefront-v2)\.js\?v=([\w-]+)'\)/g)];
  assert.equal(loads.length, 2, 'dois módulos carregados sob demanda');
  assert.match(pilot, /function ready\(\) \{[^\n]*if \(isV2\(\)\) return loadV2\(\);/, 'só a estrutura 2.0 chama loadV2');
  assert.match(pilot, /const isV2 = \(\) => \{ const v = theme\(\); return !!v && T\.isV2\(v\.theme\.template\); \};/);
  assert.equal((pilot.match(/(?<!function )loadV2\(\)/g) || []).length, 2, 'loadV2 só em ready() e rootAttrs() da loja 2.0');
  const css = [...pilot.matchAll(/'\.\/(css\/(?:store-v2|motion)\.css\?v=[\w-]+)'/g)].map(m => m[1]);
  const wanted = [...css, ...loads.map(m => `js/loja/${m[1]}.js?v=${m[2]}`)];
  for (const url of wanted) assert.ok(sw.includes(`'./${url}'`), `cache do app com ${url}`);
  assert.equal(wanted.length, 4);
  const manifest = JSON.parse(read('public-site.manifest.json'));
  const listed = JSON.stringify(manifest);
  for (const file of NEW_FILES) assert.ok(listed.includes(`"${file}"`), `site público com ${file}`);
});

test('loja pública: as entradas da estrutura 2.0 ficam atrás de vitrine() e pilot.owns()', () => {
  const pub = read('js/catalogo-publico.js');
  assert.match(pub, /else if\(vitrine\(\)&&pilot\.owns\(\)\)body=pilot\.home\(/, 'página inicial da estrutura');
  assert.match(pub, /if\(vitrine\(\)&&pilot\.owns\(\)\)return pilot\.footer\(\);/, 'rodapé da estrutura');
  for (const call of ['pilot.painted(', 'pilot.paintCart(', 'pilot.added(']) {
    const lines = pub.split(/\r?\n/).filter(l => l.includes(call));
    assert.ok(lines.length, call);
    for (const line of lines) assert.ok(line.split(call).slice(0, -1).every(part => /vitrine\(\)(&&|\))\s*(!?\(?)\s*$/.test(part.slice(-30))), `${call} protegido: ${line.trim().slice(0, 120)}`);
  }
  const v2 = read('js/loja/storefront-v2.js');
  assert.match(v2, /closest\('\[data-s2\]:not\(\.sf\)'\)/, 'a raiz .sf[data-s2] não conta como botão de ação');
  assert.doesNotMatch(v2, /startViewTransition/, 'sem View Transitions na loja (toques se perdem)');
  for (const file of NEW_FILES) assert.doesNotMatch(read(file), /[^\r]\n/, `${file} em CRLF`);
});

test('cores 2.0 no escuro: preço e links legíveis no fundo, nos cartões e nas faixas suaves; templates anteriores iguais', () => {
  for (const accent of ['#b4436c', '#c2185b', '#5b3cc4', '#1f6f5c', '#ffe600', '#0f9f94', '#111111', '#f5f5f5']) {
    for (const id of T.V2_IDS) {
      const v = T.vars({ template: id, colors: { accent } }).vars;
      for (const bg of ['page', 'surface', 'soft']) assert.ok(T.contrast(v['--td-accentText'], v[`--td-${bg}`]) >= 4.5, `${id} ${accent}: destaque sobre ${bg} no escuro`);
    }
    for (const id of Object.keys(T.TEMPLATES)) {
      const v = T.vars({ template: id, colors: { accent } }).vars;
      if (v['--td-page'] !== v['--tl-page']) assert.equal(v['--td-accentText'], T.ensure(accent, v['--td-page'], 4.5), `${id} ${accent}: mesma conta de antes`);
    }
  }
});
