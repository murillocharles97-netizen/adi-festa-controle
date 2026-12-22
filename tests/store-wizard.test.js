'use strict';
// Loja Online 2.0 (etapa 3): assistente de criação, troca de estrutura com versão anterior e mais vendidos na publicação.
// Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const T = require('../functions/src/shared/storefront-theme');
const K = require('../js/loja/store-kit.js');

const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const item = (id, name, category, photo = true) => ({ productId: id, productName: name, category, salePrice: 10, productImage: photo ? `https://img.example.test/${id}.webp` : '', active: true });
const items = [
  ...['cenoura', 'fubá', 'laranja', 'limão'].map((n, i) => item('bo' + i, 'Bolo de ' + n, 'Bolos')),
  ...['Brigadeiro', 'Beijinho', 'Cajuzinho'].map((n, i) => item('do' + i, n, 'Doces')),
  ...['Torta de limão', 'Torta holandesa'].map((n, i) => item('to' + i, n, 'Tortas', i === 0))
];
const ids = new Set(items.map(i => i.productId));
const ctx = { items, categories: [], brand: { accent: '#b4436c' }, storeName: 'Doceria Exemplo', welcomeText: 'Doces feitos em casa.', banners: [], settings: { pickupEnabled: true, whatsapp: '11900000000' } };
const layoutOf = g => ({ version: 2, featured: true, banners: [], theme: g.theme, sections: g.sections, collections: g.collections });

// Vitrine "personalizada pelo lojista": cores, textos, seção escondida, coleção renomeada e uma coleção manual.
function customized() {
  const g = T.generate('marca', ctx);
  const l = JSON.parse(JSON.stringify(layoutOf(g)));
  l.theme.colors = { ...l.theme.colors, accent: '#7a2e8f', page: '#fffaf5' };
  l.collections = l.collections.map(c => c.category === 'Bolos' ? { ...c, name: 'Bolos da casa' } : c);
  l.collections.push({ id: 'c-natal', name: 'Natal', mode: 'manual', category: '', include: ['bo0', 'to1'], exclude: [], order: [], menu: true, hidden: false });
  l.sections = l.sections.map(s => s.type === 'featured' ? { ...s, title: 'Escolhas da casa' } : s.type === 'spotlights' ? { ...s, hidden: true } : s.type === 'story' ? { ...s, text: 'Receita de família desde 1990.' } : s);
  l.sections.splice(l.sections.length - 1, 0, { id: 's-natal', type: 'collection', title: '', hidden: false, collection: 'c-natal' });
  return l;
}

test('troca mantendo ajustes: cores, títulos, textos, coleções e blocos do lojista seguem para a estrutura nova', () => {
  const prev = customized(), gen = T.generate('shopping', ctx), c = T.carry(prev, gen);
  assert.equal(c.theme.template, 'shopping', 'a estrutura é a nova');
  assert.equal(c.theme.colors.accent, '#7a2e8f');
  assert.equal(c.theme.colors.page, '#fffaf5');
  const bolos = c.collections.find(x => x.category === 'Bolos');
  assert.equal(bolos.name, 'Bolos da casa', 'nome dado pelo lojista');
  assert.equal(bolos.id, prev.collections.find(x => x.category === 'Bolos').id, 'mesmo id: links e seções continuam apontando para ela');
  assert.ok(c.collections.some(x => x.id === 'c-natal' && x.mode === 'manual'), 'coleção manual não se perde');
  assert.ok(c.sections.some(s => s.type === 'collection' && s.collection === 'c-natal'), 'a seção da coleção manual continua na página');
  assert.equal(c.sections.find(s => s.type === 'featured').title, 'Escolhas da casa');
  for (const s of c.sections) if (s.type === 'collection') assert.ok(c.collections.some(x => x.id === s.collection), `seção ${s.id} aponta para coleção que existe`);
  assert.equal(new Set(c.sections.map(s => s.id)).size, c.sections.length, 'ids de seção únicos');
  assert.equal(new Set(c.collections.map(s => s.id)).size, c.collections.length, 'ids de coleção únicos');
  // O servidor aceita tudo do jeito que está (nada é descartado na normalização).
  const norm = T.extras(layoutOf(c), { productIds: ids });
  assert.equal(norm.sections.length, c.sections.length);
  assert.equal(norm.collections.length, c.collections.length);
});

test('troca mantendo ajustes: história e textos próprios entram mesmo quando a estrutura nova não tem o bloco', () => {
  const prev = customized(), c = T.carry(prev, T.generate('direto', ctx));
  const story = c.sections.find(s => s.type === 'story');
  assert.ok(story && story.text === 'Receita de família desde 1990.', 'texto escrito pelo lojista é preservado');
  assert.ok(c.sections.findIndex(s => s.type === 'story') < c.sections.findIndex(s => s.type === 'all'), 'blocos do lojista ficam antes da lista completa');
});

test('começar do padrão: não carrega nada do lojista, só a estrutura gerada do cadastro', () => {
  const gen = T.generate('shopping', ctx);
  assert.notEqual(gen.theme.colors.accent, '#7a2e8f');
  assert.ok(!gen.collections.some(x => x.id === 'c-natal'));
  assert.ok(!gen.sections.some(s => s.title === 'Escolhas da casa'));
});

test('troca sem layout anterior (loja nova) devolve a estrutura gerada', () => {
  const gen = T.generate('direto', ctx), c = T.carry({}, gen);
  assert.deepEqual(c.collections, gen.collections);
  assert.deepEqual(c.sections.map(s => s.id), gen.sections.map(s => s.id));
});

test('produto tirado da loja sai também de mais vendidos, exclusões e capas (app igual ao servidor)', () => {
  const layout = { version: 2, banners: [], rank: ['bo0', 'bo1', 'x9'],
    collections: [{ id: 'c-bolos', name: 'Bolos', mode: 'auto', category: 'Bolos', include: [], exclude: ['x9'], order: [], menu: true, hidden: false, image: { type: 'product', id: 'x9' } }],
    sections: [{ id: 's-b', type: 'bestsellers', title: '', hidden: false, exclude: ['x9', 'bo1'] }, { id: 's-s', type: 'story', title: '', hidden: false, text: 'Oi', button: 'whatsapp', image: { type: 'product', id: 'x9' } }],
    photos: { x9: { source: 'catalog' } } };
  const draft = { slug: 'doceria-exemplo', settings: {}, productIds: ['bo0', 'bo1'], presentation: { products: {}, categories: [], storefrontLayout: layout } };
  const app = K.savePayload(draft).presentation.storefrontLayout, server = T.extras(layout, { productIds: new Set(['bo0', 'bo1']) });
  assert.deepEqual(app.rank, ['bo0', 'bo1']);
  assert.deepEqual(app.sections[0].exclude, ['bo1']);
  assert.equal(app.collections[0].image, undefined);
  assert.equal(app.sections[1].image, undefined);
  assert.deepEqual(app.rank, server.rank);
  assert.deepEqual(app.sections[0].exclude, server.sections[0].exclude);
  assert.equal(server.collections[0].image, undefined);
  assert.equal(server.sections[1].image, undefined);
});

test('mais vendidos na publicação: vendas locais do espaço, sem leitura no Firebase e só para estrutura 2.0', () => {
  const ui = read('js/online-store-ui.js'), fn = ui.slice(ui.indexOf('async function localRank('), ui.indexOf('async function publish('));
  assert.ok(fn.length > 100, 'localRank existe antes de publish');
  assert.doesNotMatch(fn, /\bcall\(|getDoc|getDocs|firestore|fetch\(/i, 'sem consulta remota');
  assert.match(fn, /deletedAt/); assert.match(fn, /active!==false/); assert.match(fn, /saleBelongsTo/); assert.match(fn, /isValidSale/);
  assert.match(fn, /T\.bestsellers\(/);
  const pub = ui.slice(ui.indexOf('async function publish('), ui.indexOf('async function publish(') + 1600);
  assert.match(pub, /explicit&&s2On\(\)&&lay\?\.version===2/, 'só publicação explícita de loja 2.0 recalcula');
  assert.match(pub, /if\(rank\)lay\.rank=rank/, 'falha no cálculo mantém o ranking anterior');
});

test('troca e "voltar para a versão anterior" pedem ao servidor para guardar a versão atual', () => {
  const ui = read('js/online-store-ui.js'), st = read('js/loja/template-studio.js');
  assert.match(ui, /changedLayout\(opts=\{\}\)/);
  assert.match(ui, /keepPrevious/);
  assert.match(ui, /action:'layout_previous'/);
  assert.equal((st.match(/save\(\{ keepPrevious: true \}\)/g) || []).length, 2, 'troca e restauração guardam a anterior');
  assert.match(st, /save\(fromV2 \? \{ keepPrevious: true \}/, 'de estrutura 2.0 para modelo anterior também guarda a versão atual');
  assert.doesNotMatch(st, /T\.TEMPLATES\[ui\.pick \|\|/, 'nomes do modelo anterior não quebram com estrutura 2.0 em uso');
  assert.match(st, /if \(s2\(\)\) return structuresPanel\(\);/, 'painel novo só com a Loja 2.0 liberada');
});

test('assistente só com a Loja 2.0 liberada; sem ela a criação continua igual', () => {
  const ui = read('js/online-store-ui.js');
  assert.match(ui, /const s2On=\(\)=>tplOn\(\)&&state\.data\?\.pilot\?\.storefront2===true;/);
  assert.match(ui, /if\(s2On\(\)\)\{state\.wizard=/);
  assert.match(ui, /import\(wizardUrl\)|import\(new URL\(wizardUrl|wizardUrl/);
});

test('arquivos novos: assistente no cache do app, imagens de referência fora do cache e no site público, CRLF', () => {
  const sw = read('service-worker.js'), man = JSON.parse(read('public-site.manifest.json'));
  const list = JSON.stringify(man);
  for (const f of ['js/loja/store-wizard.js', 'css/store-wizard.css']) {
    assert.ok(sw.includes(`'./${f}?v=loja2'`), `${f} no precache`);
    assert.ok(list.includes(`"${f}"`), `${f} no site público`);
    assert.doesNotMatch(read(f), /[^\r]\n/, `${f} em CRLF`);
  }
  for (const k of ['essencial', 'shopping', 'vitrine']) for (const v of ['miniatura', 'computador', 'celular']) {
    const f = `assets/loja-estruturas/${k}-${v}.webp`;
    assert.ok(list.includes(`"${f}"`), `${f} no site público`);
    assert.ok(!sw.includes(f), `${f} fora do precache (baixa só quando aparece)`);
    const buf = fs.readFileSync(path.join(root, f));
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF'); assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
    assert.ok(!buf.includes('EXIF') && !buf.includes('XMP '), `${f} sem metadados`);
    assert.ok(buf.length < 160 * 1024, `${f} otimizada (${Math.round(buf.length / 1024)} KB)`);
  }
  assert.match(read('js/loja/store-wizard.js'), /\?v=loja2/);
});
