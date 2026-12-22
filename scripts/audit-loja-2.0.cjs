// QA da loja pública da Loja Online 2.0 (Essencial, Shopping e Vitrine) com Firebase simulado e dados fictícios.
// Uso: node scripts/audit-loja-2.0.cjs [estruturas, ex. shopping]   (com CHROME_PATH apontando para o Chrome quando só houver puppeteer-core)
// Cobre: carrinho, categoria, busca, filtro, ordenação, "mostrar mais", ficha, carrossel com pausa, movimento reduzido,
// catálogo de 3 e de 400 produtos, sem fotos, nomes longos, uma categoria e contraste no claro e no escuro.
'use strict';
const kit = require('./loja-qa-kit.cjs');
const T = require('../functions/src/shared/storefront-theme.js');
const model = require('../functions/src/shared/online-store.js');
let puppeteer; try { puppeteer = require('puppeteer'); } catch { puppeteer = require('puppeteer-core'); }
const launch = () => process.env.CHROME_PATH ? puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new', args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] }) : kit.launch();
const SEG = {
  doceria: { name: 'Doceria Exemplo', long: 'Doceria e Confeitaria Artesanal Exemplo da Esquina Feliz', color: '#c2185b', welcome: 'Doces feitos no dia, com receita de família. Encomende para a sua festa.',
    cats: { Bolos: ['Bolo de chocolate', 'Bolo de cenoura', 'Bolo red velvet', 'Bolo de limão'], Doces: ['Brigadeiro gourmet', 'Beijinho', 'Cajuzinho', 'Bem-casado'], Tortas: ['Torta de morango', 'Torta de limão', 'Torta holandesa'], Presentes: ['Caixa presente', 'Cesta café da manhã', 'Kit festa'], Bebidas: ['Suco natural', 'Café coado', 'Chá gelado'], Biscoitos: ['Cookie', 'Biscoito amanteigado', 'Alfajor'] } },
  papelaria: { name: 'Papelaria Exemplo', long: 'Papelaria Criativa Exemplo de Bairro para Escola e Escritório', color: '#5b3cc4', welcome: 'Material escolar e de escritório com atendimento rápido.',
    cats: { Cadernos: ['Caderno universitário', 'Caderno de desenho', 'Agenda'], Canetas: ['Caneta gel', 'Marca-texto', 'Lapiseira'], Mochilas: ['Mochila escolar', 'Estojo'], Arte: ['Tinta guache', 'Pincel', 'Massinha'] } },
  moda: { name: 'Moda Exemplo', long: 'Moda Exemplo Roupas e Acessórios para Toda a Família', color: '#1f6f5c', welcome: 'Roupas confortáveis para o dia a dia.',
    cats: { Roupas: ['Camiseta básica', 'Vestido midi', 'Calça jeans'], Acessórios: ['Bolsa de couro', 'Cinto', 'Brinco'], Calçados: ['Tênis casual', 'Sandália'] } }
};
const ART = { Bolos: 'Bolos', Doces: 'Doces', Tortas: 'Tortas', Presentes: 'Presentes', Bebidas: 'Bebidas', Biscoitos: 'Biscoitos' };
function build({ seg = 'doceria', n = 24, photos = 1, longNames = false, longStore = false, structure = 'direto', featured = 4, rank = true, oneCat = false, accepting = false, banners = null, sections = null, prices = null } = {}) {
  const S = SEG[seg], catNames = oneCat ? [Object.keys(S.cats)[0]] : Object.keys(S.cats), raw = [];
  for (let i = 0; i < n; i++) {
    const c = catNames[i % catNames.length], base = S.cats[c][Math.floor(i / catNames.length) % S.cats[c].length];
    const nome = longNames && i % 3 === 0 ? `${base} artesanal com cobertura especial e embalagem para presente tamanho família` : `${base}${i >= catNames.length * S.cats[c].length ? ' ' + (Math.floor(i / catNames.length) + 1) : ''}`;
    const withPhoto = photos >= 1 || (i * 0.37 % 1) < photos;
    raw.push({ id: `p${i}`, nome, categoria: c, preco: prices ? prices[(i + Math.floor(i / catNames.length)) % prices.length] : 8 + (i * 7) % 90 + (i % 2 ? .9 : 0), estoqueAtual: i % 11 === 5 ? 0 : i % 7 === 3 ? 2 : 20, imageUrl: withPhoto ? `https://qa-images.veconi.test/${ART[c] || c}/${i % 5}.svg` : '' });
  }
  const pres = { products: Object.fromEntries(raw.map((p, i) => [p.id, { featured: i < featured, order: i + 1 }])) };
  const items = raw.map(p => model.product(p, [], pres));
  const settings = model.settings({ publicName: longStore ? S.long : S.name, welcomeText: S.welcome, primaryColor: S.color, contactPhone: '11900000000', instagram: 'lojaexemplo', address: 'Rua Exemplo, 100 · Centro', openingHours: 'Seg a sáb, 9h às 18h', pickupEnabled: true, deliveryEnabled: true });
  const categories = catNames.map((c, i) => ({ internalName: c, publicName: c, active: true, order: i + 1 }));
  const g = T.generate(structure, { items, categories, brand: { accent: S.color }, storeName: settings.publicName, welcomeText: S.welcome, banners: banners || [], settings: { pickupEnabled: true, deliveryEnabled: true, whatsapp: '11900000000' } });
  const now = Date.parse('2026-12-20T12:00:00Z'), sales = [];
  if (rank) for (let k = 0; k < 40; k++) sales.push({ at: now - k * 36e5 * 20, items: [{ productId: `p${k % 6}`, quantity: 1 + (k % 3) }] });
  const r = T.bestsellers(sales, { productIds: new Set(items.map(i => i.productId)), now });
  const layout = { version: 2, banners: banners || g.banners || [], featured: true, theme: g.theme, sections: sections || g.sections, collections: g.collections, ...(r.length ? { rank: r } : {}) };
  const token = 'qa_loja2_public_token_' + seg + '_' + structure;
  return { ...settings, publicSettings: settings, schemaVersion: 6, catalogType: 'space_store', catalogToken: token, documentId: token, businessId: 'qa-business', spaceId: 'qa-space', visitId: 'qa-visit', active: true, catalogVisible: true, acceptingOrders: accepting, paymentMethods: ['pix', 'dinheiro', 'cartao'], categories, items, storefrontPilot: { visual: 2 }, storefrontLayout: layout, unplacedLast: true };
}

const SEL = ['.s2-name', '.s2-price', '.s2-cname', '.s2-add', '.s2-btn', '.s2-strip', '.s2-band button', '.s2-links button', '.s2-more', '.s2-outline', '.s2-sh h2', '#s2-cat-t', '.s2-count', '.s2-ft a', '.s2-ft p', '.s2-flag', '.s2-tile-name', '.s2-dept h2', '.s2-spot h2', '.s2-spot p', '.s2-story p', '.s2-chero-copy h1', '.s2-chero-copy p', '.s2-chips button', '.s2-catsbtn', '.s2-allcats', '.s2-tool', '.sf-cart-n', '.s2-textslide h2', '.s2-textslide p', '.s2-chero-copy .s2-btn'];
const results = []; let fails = 0;
const check = (name, ok, info = '') => { results.push(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fails++; };
// Uma estrutura por processo (ex.: shopping) para rodar as três em paralelo; sem argumento, roda todas.
const ONLY = process.argv[2] ? process.argv[2].split(',') : ['direto', 'shopping', 'marca'];
(async () => {
  const { server, base } = await kit.serve();
  const browser = await launch();
  const open = async (data, o = {}) => { const r = await kit.openStore(browser, base, { width: o.w || 390, height: o.h || 844, slug: 'qa-' + (data.structure || 'x'), doc: o.doc || build(data) }); if (o.reduced) await r.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); await r.page.waitForSelector('.sf[data-s2], .sf-card', { timeout: 8000 }).catch(() => {}); await kit.sleep(500); return r; };
  const q = (page, fn, ...a) => page.evaluate(fn, ...a);
  try {
    for (const structure of ONLY) for (const w of [390, 1366]) {
      const tag = `${structure}@${w}`;
      const { page, errors } = await open({ structure, n: 40 }, { w });
      check(`${tag} raiz 2.0`, await q(page, () => document.querySelector('.sf')?.dataset.s2) === structure);
      check(`${tag} sem rolagem lateral`, await q(page, () => document.documentElement.scrollWidth <= innerWidth));
      check(`${tag} um h1`, await q(page, () => document.querySelectorAll('h1').length) === 1, String(await q(page, () => [...document.querySelectorAll('h1')].map(h => h.textContent).join('|'))));
      // carrinho
      const before = await q(page, () => document.querySelector('.sf-cart-n')?.textContent);
      await page.evaluate(() => document.querySelector('.s2-add[data-add]')?.scrollIntoView({ block: 'center' }));
      await page.click('.s2-add[data-add]'); await kit.sleep(900);
      const after = await q(page, () => ({ n: document.querySelector('.sf-cart-n')?.textContent, toast: document.querySelector('.sf-toast')?.textContent, has: document.querySelectorAll('.s2-add.has-qty').length, ghost: document.querySelectorAll('.mo-ghost,[class*="mo-fly"]').length }));
      check(`${tag} adicionar`, before === '0' && after.n === '1' && /na sacola/.test(after.toast) && after.has >= 1, JSON.stringify(after));
      // categoria
      const cat = await q(page, () => { const b = [...document.querySelectorAll('[data-cat]')].find(x => x.dataset.cat && x.offsetParent); b?.click(); return b?.dataset.cat; });
      await kit.sleep(700);
      const listed = await q(page, () => ({ t: document.querySelector('#s2-cat-t')?.textContent, n: document.querySelectorAll('#sf-main [data-item]').length, focus: document.activeElement?.id, cats: [...new Set([...document.querySelectorAll('#sf-main [data-item]')].map(e => e.dataset.item))].length }));
      check(`${tag} categoria ${cat}`, !!listed.t && listed.n > 0 && listed.focus === 's2-cat-t', JSON.stringify(listed));
      // volta ao início
      await q(page, () => document.querySelector('[data-s2="home"]')?.click()); await kit.sleep(600);
      const home = await q(page, () => ({ cat: !!document.querySelector('#s2-cat-t'), secs: document.querySelectorAll('#sf-main .s2-sec').length }));
      check(`${tag} início`, structure === 'direto' ? home.cat : home.secs > 0, JSON.stringify(home));
      // busca
      await page.evaluate(() => { const i = document.querySelector('#sf-search'); i.scrollIntoView({ block: 'center' }); });
      await page.type('#sf-search', 'bolo'); await kit.sleep(700);
      const found = await q(page, () => ({ n: document.querySelectorAll('#sf-main [data-item]').length, names: [...document.querySelectorAll('#sf-main .s2-cname')].slice(0, 30).map(e => e.textContent) }));
      check(`${tag} busca`, found.n > 0 && found.names.every(n => /bolo/i.test(n)), `${found.n} itens`);
      await page.evaluate(() => { const i = document.querySelector('#sf-search'); i.value = 'xyzsemresultado'; i.dispatchEvent(new Event('input', { bubbles: true })); }); await kit.sleep(600);
      check(`${tag} busca vazia`, await q(page, () => /Nada encontrado/.test(document.querySelector('.s2-empty')?.textContent || '')));
      await page.evaluate(() => { const i = document.querySelector('#sf-search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); }); await kit.sleep(500);
      // listagem completa com filtro, ordenação e "mostrar mais"
      await q(page, () => (document.querySelector('[data-s2="all"]') || document.querySelector('[data-cat=""]'))?.click()); await kit.sleep(700);
      const tools = await q(page, () => !!document.querySelector('[data-s2="filter"]'));
      if (structure !== 'direto' && !tools) { await q(page, () => document.querySelector('[data-s2="menu"]')?.click()); await kit.sleep(500); await q(page, () => document.querySelector('dialog [data-s2="all"]')?.click()); await kit.sleep(700); }
      check(`${tag} ferramentas da lista`, await q(page, () => !!document.querySelector('[data-s2="filter"]') && !!document.querySelector('[data-s2="sort"]')));
      await q(page, () => document.querySelector('[data-s2="sort"]').click()); await kit.sleep(500);
      const sortOpen = await q(page, () => document.querySelector('dialog.s2-sheet')?.open);
      await q(page, () => [...document.querySelectorAll('dialog [data-s2="sort-pick"]')].find(b => /menor/i.test(b.textContent))?.click()); await kit.sleep(700);
      const prices = await q(page, () => [...document.querySelectorAll('.s2-catalog .s2-price')].slice(0, 12).map(e => Number(e.textContent.replace(/[^\d,]/g, '').replace(',', '.'))));
      check(`${tag} ordenar menor preço`, sortOpen && prices.length > 3 && prices.every((v, i) => !i || v >= prices[i - 1]), prices.slice(0, 6).join(','));
      check(`${tag} sheet fechou`, await q(page, () => !document.querySelector('dialog.s2-sheet[open]')));
      await q(page, () => document.querySelector('[data-s2="filter"]').click()); await kit.sleep(500);
      const filt = await q(page, async () => { const d = document.querySelector('dialog.s2-sheet'); const box = d?.querySelector('input[type="checkbox"]'); if (!box) return { ok: false, html: d?.innerHTML.slice(0, 200) }; box.click(); box.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 200)); const label = d.querySelector('.s2-sh-foot [data-s2="close"]')?.textContent; d.querySelector('.s2-sh-foot [data-s2="close"]')?.click(); await new Promise(r => setTimeout(r, 600)); return { ok: true, label, chips: document.querySelectorAll('.s2-active button').length, n: document.querySelectorAll('.s2-catalog [data-item]').length }; });
      check(`${tag} filtro`, filt.ok && filt.chips >= 1 && /Ver \d+ produto/.test(filt.label || '') && filt.n > 0, JSON.stringify(filt));
      await q(page, () => document.querySelector('.s2-active [data-s2="unfilter"]')?.click()); await kit.sleep(500);
      const more = await q(page, async () => { const b = document.querySelector('[data-s2="more"]'); if (!b) return { none: true, n: document.querySelectorAll('.s2-catalog [data-item]').length }; const n0 = document.querySelectorAll('.s2-catalog [data-item]').length; b.click(); await new Promise(r => setTimeout(r, 700)); return { n0, n1: document.querySelectorAll('.s2-catalog [data-item]').length, focus: document.activeElement?.closest('[data-item]') ? 'card' : document.activeElement?.className }; });
      check(`${tag} mostrar mais`, more.n0 === 36 && more.n1 === 40, JSON.stringify(more));
      // ficha do produto
      await q(page, () => document.querySelector('.s2-catalog .s2-open')?.click()); await kit.sleep(600);
      check(`${tag} ficha do produto`, await q(page, () => !!document.querySelector('.sf-sheet, .sf-product, [role="dialog"]:not(dialog)')));
      check(`${tag} sem erros`, errors.length === 0, errors.join(' / '));
      await page.close();
    }
    // Shopping: nos banners montados sozinhos, o texto não encosta na foto do produto.
    if (ONLY.includes('shopping')) for (const w of [320, 390, 1366]) {
      const { page } = await open({ structure: 'shopping', n: 24, longNames: true }, { w });
      const over = await q(page, () => [...document.querySelectorAll('.s2-hero .sb[data-banner^="b-auto"]')].filter(b => { const t = b.querySelector('.sb-text').getBoundingClientRect(), m = b.querySelector('.sb-media').getBoundingClientRect(); return t.right > m.left + 1 && m.right > t.left + 1; }).length);
      const total = await q(page, () => document.querySelectorAll('.s2-hero .sb[data-banner^="b-auto"]').length);
      check(`shopping@${w} texto do banner automático fora da foto`, total === 3 && over === 0, `${over} de ${total}`);
      await page.close();
    }
    // Vitrine com banner do lojista na abertura: título grande e botão visível em toda largura e altura.
    if (ONLY.includes('marca')) {
      const own = build({ structure: 'shopping', n: 24 }).storefrontLayout.banners, gen = build({ structure: 'marca', n: 24 }).storefrontLayout.sections;
      for (const [w, height] of [[390, ''], [768, ''], [1024, ''], [1366, 'baixa'], [1366, ''], [1920, 'alta']]) {
        const { page } = await open({ structure: 'marca', n: 24, banners: own, sections: gen.map(s => s.type === 'banners' && height ? { ...s, look: { height } } : s) }, { w });
        const hero = await q(page, () => { const h = document.querySelector('.s2-chero.is-banner'), t = h?.querySelector('.sb-title'), b = h?.querySelector('.sb-btn'); return { title: t ? parseFloat(getComputedStyle(t).fontSize) : 0, btn: !!b?.offsetParent && b.getBoundingClientRect().bottom <= h.getBoundingClientRect().bottom, h: Math.round(h?.getBoundingClientRect().height || 0) }; });
        check(`marca@${w} abertura com banner ${height || 'padrão'}: título e botão legíveis`, hero.title >= (w < 1024 ? 24 : 34) && hero.btn, JSON.stringify(hero));
        await page.close();
      }
    }
    // Shopping: carrossel automático, pausa e movimento reduzido
    if (ONLY.includes('shopping')) {
      const { page } = await open({ structure: 'shopping', banners: null }, { w: 1366 });
      const car = await q(page, () => ({ auto: !!document.querySelector('.s2-hero.is-auto'), dots: document.querySelectorAll('.s2-hero .mo-dot').length, play: !!document.querySelector('.s2-hero [data-car="play"], .s2-hero .mo-car-play, .s2-hero [aria-label*="ausar"]') }));
      check('shopping carrossel automático com pausa', car.auto && car.dots >= 2 && car.play, JSON.stringify(car));
      await page.close();
      const r = await open({ structure: 'shopping' }, { w: 1366, reduced: true });
      await r.page.reload({ waitUntil: 'domcontentloaded' }); await r.page.waitForSelector('.sf[data-s2]'); await kit.sleep(4500);
      const idx = await q(r.page, () => ({ reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, x: document.querySelector('.s2-hero .mo-car-track')?.scrollLeft }));
      check('shopping movimento reduzido não gira sozinho', idx.reduced && idx.x === 0, JSON.stringify(idx));
      await r.page.close();
    }
    // Catálogo pequeno, sem fotos, nomes longos, loja de nome longo, 400 produtos
    for (const structure of ONLY) {
      for (const [label, data] of [['3 produtos', { n: 3, featured: 1, rank: false }], ['sem fotos', { n: 18, photos: 0, rank: false }], ['nomes longos', { n: 20, longNames: true, longStore: true }], ['uma categoria', { n: 10, oneCat: true, rank: false }]]) {
        for (const w of [360, 1366]) {
          const { page, errors } = await open({ structure, ...data }, { w });
          const info = await q(page, () => ({ s2: document.querySelector('.sf')?.dataset.s2, over: document.documentElement.scrollWidth - innerWidth, items: new Set([...document.querySelectorAll('#sf-main [data-item]')].map(e => e.dataset.item)).size, rows: document.querySelectorAll('.s2-rowc').length, empty: [...document.querySelectorAll('#sf-main .s2-sec')].filter(s => !s.textContent.trim()).length, brandOver: (() => { const b = document.querySelector('.s2-brand'); return b ? b.scrollWidth - b.clientWidth : 0; })() }));
          const want = data.n;
          check(`${structure}@${w} ${label}`, info.s2 === structure && info.over <= 0 && info.empty === 0 && info.brandOver <= 1 && (label === 'sem fotos' ? info.rows > 0 : true) && errors.length === 0, JSON.stringify(info) + (errors.length ? ' ' + errors.join(' / ') : ''));
          await page.close();
        }
      }
      // Celular: na mesma fileira, o botão fica sempre no mesmo lugar (todos ao lado do preço ou todos embaixo).
      for (const prices of [null, [8, 15.9, 99.9, 7.5], [89.9, 249.9, 1299.9, 45]]) for (const w of [360, 390]) {
        const { page } = await open({ structure, n: 24, prices }, { w });
        const mixed = await q(page, () => [...document.querySelectorAll('#sf-main .s2-items[data-dm="carrossel"], #sf-main .s2-items.is-stack')].filter(l => l.offsetParent).map(l => [...new Set([...l.querySelectorAll('.s2-foot')].filter(f => f.querySelector('.s2-add')).map(f => f.querySelector('.s2-add').getBoundingClientRect().top >= f.querySelector('.s2-price').getBoundingClientRect().bottom))].length).filter(n => n > 1).length);
        check(`${structure}@${w} botão no mesmo lugar em cada fileira (${prices ? prices.join('/') : 'padrão'})`, mixed === 0, `${mixed} fileira(s) misturada(s)`);
        await page.close();
      }
      // Preços do varejo: o preço e o botão da sacola cabem inteiros no cartão, sem corte e sem sobreposição.
      for (const w of [320, 390, 1024, 1366]) {
        const { page } = await open({ structure, n: 24, prices: [1299.9, 249.9, 12999.9, 89.9] }, { w });
        const fit = await q(page, () => { let total = 0; const bad = []; for (const c of document.querySelectorAll('#sf-main [data-item]')) { const b = c.querySelector('.s2-add'), p = c.querySelector('.s2-price'); if (!b || !p || !c.offsetParent) continue; total++; const C = c.getBoundingClientRect(), B = b.getBoundingClientRect(), P = p.getBoundingClientRect(); if (B.right > C.right || P.right > C.right || (P.right > B.left && P.bottom > B.top && P.top < B.bottom)) bad.push(p.textContent.trim()); } return { total, bad: bad.slice(0, 4) }; });
        check(`${structure}@${w} preços altos cabem no cartão`, fit.total > 0 && !fit.bad.length, JSON.stringify(fit));
        await page.close();
      }
      const t0 = Date.now(); const { page, errors } = await open({ structure, n: 400 }, { w: 390 });
      const big = await q(page, () => ({ cards: document.querySelectorAll('#sf-main [data-item]').length, dom: document.querySelectorAll('*').length }));
      check(`${structure} 400 produtos`, big.cards > 0 && big.cards <= 200 && errors.length === 0, JSON.stringify(big) + ` ${Date.now() - t0}ms`);
      await page.close();
    }
    // Categoria com marcação HTML no nome: aparece como texto, com e sem fotos (a lista sem foto tem outro desenho).
    for (const structure of ONLY) for (const photos of [0, 1]) {
      const evil = '<b><img src=x onerror=window.__pwn=1>', data = build({ structure, n: 12, photos, rank: false });
      const was = data.categories[0].internalName;
      data.items.forEach(i => { if (i.category === was) i.category = evil; }); data.categories.forEach(c => { if (c.internalName === was) { c.internalName = evil; c.publicName = evil; } });
      const { page } = await open({ structure }, { w: 390, doc: data }); await kit.sleep(500);
      const r = await q(page, () => ({ ran: window.__pwn || 0, img: document.querySelectorAll('.s2-meta img, .s2-tile-name img, h2 img, .s2-links img').length, cards: document.querySelectorAll('#sf-main [data-item]').length }));
      check(`${structure} categoria com HTML ${photos ? 'com' : 'sem'} fotos vira texto`, r.ran === 0 && r.img === 0 && r.cards > 0, JSON.stringify(r));
      await page.close();
    }
    for (const seg of ['doceria', 'papelaria', 'moda']) for (const structure of ONLY) for (const dark of [false, true]) {
      const { page } = await kit.openStore(browser, base, { width: 1366, slug: 'qa-contraste', doc: build({ seg, structure }) });
      await page.evaluate(d => { if (d) document.documentElement.dataset.storeTheme = 'dark'; }, dark);
      await kit.sleep(600);
      const r = await page.evaluate(SEL => {
        const parse = c => { const m = (c.match(/[\d.]+/g) || []).map(Number); if (c.startsWith("color(srgb")) { const [r, g, b, a = 1] = m; return [r * 255, g * 255, b * 255, a]; } return m.length ? m : [0, 0, 0, 0]; };
        const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
        const bgOf = el => { let stack = []; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e), c = parse(cs.backgroundColor); if (cs.backgroundImage !== 'none' && !/gradient/.test(cs.backgroundImage)) return null; if ((c[3] ?? 1) > 0) { stack.push(c); if ((c[3] ?? 1) >= 1) break; } } let out = [255, 255, 255]; for (const c of stack.reverse()) { const a = c[3] ?? 1; out = out.map((v, i) => v * (1 - a) + c[i] * a); } return out; };
        const res = [];
        for (const s of SEL) { const el = [...document.querySelectorAll(s)].find(e => e.offsetParent && e.textContent.trim()); if (!el) continue; const cs = getComputedStyle(el), fg = parse(cs.color), bg = bgOf(el); if (!bg) continue; const a = fg[3] ?? 1, f = fg.slice(0, 3).map((v, i) => v * a + bg[i] * (1 - a)); const L1 = lum(f), L2 = lum(bg), ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05); const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.6 && +cs.fontWeight >= 700); res.push({ s, ratio: +ratio.toFixed(2), need: big ? 3 : 4.5 }); }
        return res;
      }, SEL);
      const low = r.filter(x => x.ratio < x.need).map(x => `${x.s} ${x.ratio}`);
      check(`contraste ${seg}/${structure}/${dark ? 'escuro' : 'claro'}`, !low.length, low.join(', '));
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
  console.log(results.join('\n')); console.log(fails ? `${fails} falha(s)` : 'tudo ok'); if (fails) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
