// QA do painel da Loja Online 2.0: assistente de criação, troca de estrutura, versão anterior e mais vendidos na publicação.
// Backend simulado (tests/fixtures/online-store-v3-backend.js) e dados fictícios; nada sai da máquina.
// Uso: node scripts/audit-loja-2.0-painel.cjs [larguras, ex. 390,1366]   (CHROME_PATH quando só houver puppeteer-core)
//      QA_SHOTS=<pasta> grava as capturas de cada passo.
'use strict';
const path = require('node:path'), fs = require('node:fs');
const kit = require('./loja-qa-kit.cjs');
const T = require('../functions/src/shared/storefront-theme.js');
let puppeteer; try { puppeteer = require('puppeteer'); } catch { puppeteer = require('puppeteer-core'); }
const launch = () => process.env.CHROME_PATH ? puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new', args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] }) : kit.launch();
const shots = process.env.QA_SHOTS || ''; if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async (page, name, full = true) => shots ? kit.calm(page).then(() => page.screenshot({ path: path.join(shots, name + '.png'), fullPage: full })) : null;
const results = []; let fails = 0;
const check = (n, ok, info = '') => { results.push(`${ok ? 'ok  ' : 'FAIL'} ${n}${info ? ' — ' + info : ''}`); if (!ok) fails++; };
// Clique no elemento depois de trazê-lo para a tela (no celular a barra do assistente fica fixa acima da navegação).
const tap = async (page, sel) => { await page.$eval(sel, el => el.scrollIntoView({ block: 'center' })); await kit.sleep(120); await page.click(sel); };
const frameOf = async (page, sel) => { const h = await page.$(sel); return h ? h.contentFrame() : null; };
const saves = page => page.evaluate(() => window.__lojaQA.calls.filter(c => c.name === 'saveOnlineStore' && c.action !== 'layout_previous').length);

async function openAdmin(browser, base, { width = 390, height = 844, scenario = 'new', storefront2 = true, layout = null, engine = false } = {}) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), errors = [];
  page.once('close', () => ctx.close().catch(() => {}));
  page.on('pageerror', e => errors.push(String(e.message).split(/\n/)[0]));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|404|\[BOOT\] app mount failed/.test(m.text())) errors.push(m.text()); });
  await kit.interceptImages(page);
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 768, hasTouch: width < 768 });
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('veconi-theme', 'light'); } catch {} });
  // Dentro da prévia (iframe): guarda o visual da primeira loja desenhada, para provar que o clássico não pisca antes.
  await page.evaluateOnNewDocument(() => { if (window.top === window) return; new MutationObserver((_, o) => { const s = document.querySelector('.sf'); if (s) { window.__firstLook = s.dataset.s2 || 'classica'; o.disconnect(); } }).observe(document, { childList: true, subtree: true }); });
  await page.goto(base + '/tests/desktop-shell-content.fixture.html?visual=inicio');
  await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio', { timeout: 20000 });
  for (const src of ['/functions/src/shared/online-store.js', '/js/loja/store-kit.js']) await page.addScriptTag({ url: base + src });
  await page.evaluate(q => { window.__LOJA_QA__ = q; }, { scenario, count: 24, latency: 60, pilot: true, storefront2 });
  await page.addScriptTag({ url: base + '/tests/fixtures/online-store-v3-backend.js' });
  if (layout) await page.evaluate(l => { window.__lojaQA.stores.get('qa-space-a').presentation.storefrontLayout = l; }, layout);
  for (const src of ['/js/loja/storefront-banners.js', '/js/loja/banner-editor.js']) await page.addScriptTag({ url: base + src }).catch(() => {});
  if (engine) await page.addScriptTag({ url: base + '/js/spaces.js' });
  await page.addScriptTag({ url: base + '/js/online-store-ui.js' });
  await page.evaluate(() => {
    const spaces = window.__lojaQASpaces;
    window.BusinessContext = { ...window.BusinessContext, getCurrentBusinessId: () => 'loja-qa-business', get: () => ({ businessId: 'loja-qa-business', role: 'owner', status: 'active', spaceAccess: 'all', permissions: ['*'] }) };
    window.FirebaseSession = { ...window.FirebaseSession, businessId: 'loja-qa-business', user: { uid: 'loja-qa-owner' } };
    window.SpaceContext = { ...window.SpaceContext, salesSpaces: () => spaces, salesId: () => spaces[0].id, list: () => spaces };
    DB.alterar(d => { d.produtos = window.__lojaQA.raw.map(p => ({ ...p })); d.variacoesProdutos = window.__lojaQA.variants.map(v => ({ ...v })); });
    window.OnlineStorePreviewUrl = '/catalogo.html?preview=1'; window.OnlineStoreAssetBase = '/';
    document.querySelector('#modal').innerHTML = '';
    Router.ir('catalogo');
  });
  await page.waitForSelector('#store-v2 .lo-head, #store-v2 .lo-create, #store-v2 .lo-fatal', { timeout: 20000 });
  await kit.sleep(500);
  return { page, errors };
}
const openDesign = async page => { await page.evaluate(() => document.querySelector('#store-v2 [data-act="view"][data-v="design"]')?.click()); await page.waitForSelector('.ts-templates', { timeout: 10000 }).catch(() => {}); await kit.sleep(400); };

async function creation(browser, base, w) {
  const { page, errors } = await openAdmin(browser, base, { width: w, height: w < 768 ? 844 : 900 }), tag = '@' + w;
  const btn = await page.evaluate(() => document.querySelector('#store-v2 form[data-create] button.lo-btn-primary')?.textContent.trim());
  check(`criar${tag}: botão Continuar`, btn === 'Continuar', btn);
  await tap(page, '#store-v2 form[data-create] button.lo-btn-primary');
  await page.waitForSelector('.wz-models', { timeout: 8000 }).catch(() => {}); await kit.sleep(500);
  const s2 = await page.evaluate(() => ({ cards: document.querySelectorAll('.wz-model').length, rec: document.querySelector('.wz-chip')?.closest('.wz-model')?.querySelector('h3')?.textContent, checked: document.querySelector('.wz-pick[aria-checked="true"]')?.dataset.v, sw: document.documentElement.scrollWidth, vw: innerWidth }));
  check(`criar${tag}: 3 estruturas, uma indicada, nada gravado, sem rolagem lateral`, s2.cards === 3 && !!s2.rec && (await saves(page)) === 0 && s2.sw <= s2.vw, JSON.stringify(s2));
  await shot(page, `assistente-1-escolha-${w}`);
  if (w < 768) {
    const foot = await page.evaluate(() => { const f = document.querySelector('.wz-foot').getBoundingClientRect(), n = document.querySelector('.mobile-bottom-nav, .bottom-nav, nav[class*="bottom"]')?.getBoundingClientRect(); return { bottom: Math.round(f.bottom), left: Math.round([...document.querySelectorAll('.wz-foot button')].reduce((m, b) => Math.min(m, b.getBoundingClientRect().left), 999)), nav: n ? Math.round(n.top) : null }; });
    check(`criar${tag}: barra de ações visível acima da navegação do app`, foot.left >= 0 && (foot.nav == null || foot.bottom <= foot.nav), JSON.stringify(foot));
  }
  await page.focus('.wz-pick[aria-checked="true"]'); await page.keyboard.press('ArrowRight'); await kit.sleep(150);
  const moved = await page.evaluate(() => ({ v: document.querySelector('.wz-pick[aria-checked="true"]')?.dataset.v, f: document.activeElement?.dataset?.v }));
  check(`criar${tag}: setas do teclado mudam a escolha`, !!moved.v && moved.v === moved.f && moved.v !== s2.checked, JSON.stringify(moved));
  await tap(page, '.wz-zoom[data-v="shopping"]'); await page.waitForSelector('dialog.wz-viewer[open] img', { timeout: 5000 }); await kit.sleep(700);
  const vw = await page.evaluate(() => { const i = document.querySelector('dialog.wz-viewer img'); return { src: i.getAttribute('src').split('/').pop(), loaded: i.complete && i.naturalWidth > 0, w: Math.round(i.getBoundingClientRect().width) }; });
  check(`criar${tag}: ampliar abre a referência grande`, vw.loaded && /shopping-(computador|celular)\.webp/.test(vw.src), JSON.stringify(vw));
  await shot(page, `assistente-2-ampliar-${w}`, false);
  await page.click('dialog.wz-viewer [data-v="in"]'); await kit.sleep(200);
  const z = await page.evaluate(() => Math.round(document.querySelector('dialog.wz-viewer img').getBoundingClientRect().width));
  check(`criar${tag}: zoom aumenta`, z > vw.w, `${vw.w} → ${z}`);
  await page.keyboard.press('Escape'); await kit.sleep(300);
  check(`criar${tag}: Esc fecha o ampliar`, await page.evaluate(() => !document.querySelector('dialog.wz-viewer')));
  await tap(page, '.wz-pick[data-v="marca"]'); await tap(page, '[data-wz="go"][data-v="previa"]');
  await page.waitForSelector('.wz-frame', { timeout: 5000 });
  const fr = await frameOf(page, '.wz-frame'); await fr.waitForSelector('.sf[data-s2]', { timeout: 15000 }).catch(() => {}); await kit.sleep(800);
  const pv = await fr.evaluate(() => ({ first: window.__firstLook, s2: document.querySelector('.sf')?.dataset.s2, items: document.querySelectorAll('[data-item]').length, fake: /avalia|estrelas|% off|desconto/i.test(document.body.innerText) }));
  const side = await page.evaluate(() => ({ used: document.querySelectorAll('.wz-box')[0]?.querySelectorAll('li').length, adj: document.querySelectorAll('.wz-box')[1]?.querySelectorAll('li').length || 0 }));
  check(`criar${tag}: prévia real na Vitrine, sem gravar e sem conteúdo inventado`, pv.s2 === 'marca' && pv.first === 'marca' && pv.items > 0 && !pv.fake && (await saves(page)) === 0, JSON.stringify({ ...pv, ...side }));
  await shot(page, `assistente-3-previa-${w}`);
  if (w >= 1024) { await tap(page, '[data-wz="device"][data-v="phone"]'); await kit.sleep(600); await shot(page, `assistente-3-previa-${w}-celular`); }
  await tap(page, '[data-wz="create"]'); await page.waitForSelector('.wz-actions', { timeout: 15000 }).catch(() => {});
  const done = await page.evaluate(() => ({ title: document.querySelector('#wz-title')?.textContent, actions: document.querySelectorAll('.wz-actions button').length, tpl: [...window.__lojaQA.stores.values()].pop()?.presentation?.storefrontLayout?.theme?.template }));
  check(`criar${tag}: uma gravação, loja na Vitrine e tela de pronto`, (await saves(page)) === 1 && done.tpl === 'marca' && /montada/.test(done.title || '') && done.actions === 3, JSON.stringify(done));
  await shot(page, `assistente-4-pronto-${w}`);
  await tap(page, '[data-wz="done"][data-v="studio"]'); await kit.sleep(800); await openDesign(page);
  const panel = await page.evaluate(() => ({ cards: document.querySelectorAll('.ts-s2').length, on: document.querySelector('.ts-s2.is-on b')?.textContent, legacy: !!document.querySelector('.ts-legacy'), legacyOpen: document.querySelector('.ts-legacy')?.open }));
  check(`studio${tag}: estrutura em uso e modelos anteriores recolhidos`, panel.cards === 3 && /Vitrine/.test(panel.on || '') && panel.legacy && !panel.legacyOpen, JSON.stringify(panel));
  await page.evaluate(() => document.querySelector('.ts-structures')?.scrollIntoView()); await shot(page, `studio-estruturas-${w}`, false);
  await tap(page, '[data-ts="structure"][data-v="shopping"]'); await page.waitForSelector('dialog.wz-dialog .wz-frame', { timeout: 8000 });
  const f2 = await frameOf(page, 'dialog.wz-dialog .wz-frame'); await f2.waitForSelector('.sf[data-s2="shopping"]', { timeout: 15000 }).catch(() => {}); await kit.sleep(600);
  const nova = await f2.evaluate(() => document.querySelector('.sf')?.dataset.s2);
  await page.click('[data-wz="ver"][data-v="atual"]'); await kit.sleep(1200);
  const atual = await f2.evaluate(() => document.querySelector('.sf')?.dataset.s2);
  check(`troca${tag}: compara atual e nova antes de confirmar, sem gravar`, nova === 'shopping' && atual === 'marca' && (await saves(page)) === 1, `${atual} → ${nova}`);
  await shot(page, `troca-comparar-${w}`, false);
  await page.click('[data-wz="apply"]'); await kit.sleep(1800);
  const after = await page.evaluate(() => ({ notice: document.querySelector('.ts-notice')?.textContent, prev: Object.keys(window.__lojaQAPrevious || {}).length, on: document.querySelector('.ts-s2.is-on b')?.textContent, published: [...window.__lojaQA.stores.values()].pop()?.published }));
  check(`troca${tag}: vai para o rascunho, loja não publica, versão anterior guardada`, /Shopping/.test(after.on || '') && after.prev === 1 && after.published === false && /guardada/.test(after.notice || ''), JSON.stringify(after));
  await tap(page, '[data-ts="previous"]'); await page.waitForSelector('dialog.ts-dialog [data-dlg="apply"]', { timeout: 5000 }).catch(() => {});
  const txt = await page.evaluate(() => document.querySelector('dialog.ts-dialog .ts-dlg-body')?.textContent || '');
  await shot(page, `troca-versao-anterior-${w}`, false);
  await page.click('dialog.ts-dialog [data-dlg="apply"]').catch(() => {}); await kit.sleep(1500);
  const back = await page.evaluate(() => document.querySelector('.ts-s2.is-on b')?.textContent);
  check(`troca${tag}: voltar para a versão anterior`, /Vitrine/.test(txt) && /Vitrine/.test(back || ''), `${txt.slice(0, 60)} | ${back}`);
  if (w >= 1024) {
    // Modelo anterior a partir de uma estrutura 2.0: gera tudo de novo (sem a opção só visual) e guarda a versão atual.
    await page.evaluate(() => { window.__lojaQAPrevious = {}; const d = document.querySelector('.ts-legacy'); if (d) d.open = true; }); await kit.sleep(200);
    await tap(page, '.ts-legacy [data-ts="pick"][data-v="criativo"]'); await kit.sleep(200); await tap(page, '.ts-legacy [data-ts="ask-apply"]');
    await page.waitForSelector('dialog.ts-dialog [data-dlg="apply"]', { timeout: 5000 });
    const opts = await page.evaluate(() => [...document.querySelectorAll('dialog.ts-dialog input[name="mode"]')].map(i => i.value));
    await page.click('dialog.ts-dialog [data-dlg="apply"]'); await kit.sleep(1800);
    const r = await page.evaluate(() => ({ tpl: [...window.__lojaQA.stores.values()].pop()?.presentation?.storefrontLayout?.theme?.template, prev: window.__lojaQAPrevious?.['qa-space-a']?.structure || '' }));
    check(`troca${tag}: estrutura 2.0 para modelo anterior gera tudo e guarda a versão atual`, opts.join() === 'all' && r.tpl === 'criativo' && r.prev === 'marca', JSON.stringify({ opts, ...r }));
  }
  check(`painel${tag}: sem erros no console`, errors.length === 0, errors.join(' / '));
  await page.close();
}

// Sem a Loja 2.0 liberada: criação e templates exatamente como antes. Com ela, loja antiga não muda sozinha.
async function compatibility(browser, base) {
  {
    const { page, errors } = await openAdmin(browser, base, { width: 1366, height: 900, storefront2: false });
    const btn = await page.evaluate(() => document.querySelector('#store-v2 form[data-create] button.lo-btn-primary')?.textContent.trim());
    await tap(page, '#store-v2 form[data-create] button.lo-btn-primary'); await kit.sleep(1500);
    const r = await page.evaluate(() => ({ wz: !!document.querySelector('.wz'), tpl: [...window.__lojaQA.stores.values()].pop()?.presentation?.storefrontLayout?.theme?.template || null }));
    check('sem 2.0: criação direta como antes, sem assistente', btn !== 'Continuar' && !r.wz && (await saves(page)) === 1, JSON.stringify({ btn, ...r }));
    check('sem 2.0: sem erros', errors.length === 0, errors.join(' / '));
    await page.close();
  }
  const g = T.generate('essencial', { items: [], categories: [], brand: { accent: '#c23b6a' }, storeName: 'Doceria Aurora' });
  const legacy = { version: 2, featured: true, banners: [], theme: g.theme, sections: g.sections, collections: g.collections };
  for (const s2 of [false, true]) {
    const { page, errors } = await openAdmin(browser, base, { width: 1366, height: 900, scenario: 'published', storefront2: s2, layout: legacy });
    await openDesign(page); await kit.sleep(600);
    const r = await page.evaluate(() => ({ s2panel: !!document.querySelector('.ts-structures'), legacyTitle: document.querySelector('#ts-tpl-title')?.textContent || '', legacyOpen: document.querySelector('.ts-legacy')?.open ?? null, inUse: document.querySelector('.ts-tpl[aria-checked="true"] b, .ts-legacy .ts-badge')?.textContent || '', tpl: window.__lojaQA.stores.get('qa-space-a').presentation.storefrontLayout.theme.template }));
    const n = await saves(page);
    if (s2) check('loja antiga com 2.0 liberada: nada muda sozinho, modelos anteriores abertos', r.s2panel && r.legacyOpen === true && r.tpl === 'essencial' && n === 0, JSON.stringify({ ...r, saves: n }));
    else check('loja antiga sem 2.0: painel de templates de antes', !r.s2panel && /Template da loja/.test(r.legacyTitle) && r.tpl === 'essencial' && n === 0, JSON.stringify({ ...r, saves: n }));
    if (s2) await shot(page, 'studio-loja-antiga-1366', false);
    if (s2) {
      await page.setViewport({ width: 390, height: 844 }); await kit.sleep(600); await page.evaluate(() => document.querySelector('#store-v2 [data-act="view"][data-v="layout"]')?.click());
      await page.waitForSelector('.se', { timeout: 15000 }).catch(() => {}); await kit.sleep(1200);
      const e = await page.evaluate(() => ({ pane: document.querySelector('.se')?.dataset.pane, quick: !!document.querySelector('.se-quick'), nav: document.querySelectorAll('.se-nav button').length }));
      check('loja antiga com 2.0 liberada: editor sem modo rápido (igual ao de antes)', e.pane && e.pane !== 'quick' && !e.quick && e.nav === 3, JSON.stringify(e));
    }
    check(`loja antiga (${s2 ? 'com' : 'sem'} 2.0): sem erros`, errors.length === 0, errors.join(' / '));
    await page.close();
  }
}

// Studio (editor da página) na Loja 2.0: modo rápido no celular e controles novos no computador.
const savedLayout = page => page.evaluate(() => [...window.__lojaQA.stores.values()].pop()?.presentation?.storefrontLayout);
async function createAndEdit(browser, base, w, structure) {
  const r = await openAdmin(browser, base, { width: w, height: w < 768 ? 844 : 900 }), page = r.page;
  await tap(page, '#store-v2 form[data-create] button.lo-btn-primary'); await page.waitForSelector(`.wz-pick[data-v="${structure}"]`);
  await tap(page, `.wz-pick[data-v="${structure}"]`); await tap(page, '[data-wz="go"][data-v="previa"]'); await page.waitForSelector('[data-wz="create"]'); await kit.sleep(300);
  await tap(page, '[data-wz="create"]'); await page.waitForSelector('.wz-actions', { timeout: 15000 });
  await tap(page, '[data-wz="done"][data-v="studio"]'); await page.waitForSelector('.se', { timeout: 15000 }); await kit.sleep(1500);
  return r;
}
async function studioEditor(browser, base) {
  { // celular: modo rápido
    const { page, errors } = await createAndEdit(browser, base, 390, 'shopping');
    const st = await page.evaluate(() => ({ pane: document.querySelector('.se')?.dataset.pane, nav: [...document.querySelectorAll('.se-nav button')].map(b => b.textContent.trim()).join('/'), quick: document.querySelectorAll('.se-q-btn').length }));
    check('studio@390: abre no modo rápido com 6 atalhos', st.pane === 'quick' && st.quick === 6 && st.nav.startsWith('Rápido/'), JSON.stringify(st));
    await shot(page, 'studio-rapido-390', false);
    let worst = 999, opened = 0;
    for (const d of ['colors', 'opening', 'sections', 'cards', 'cats', 'devices']) {
      await page.click(`.se-q-btn[data-v="${d}"]`); await kit.sleep(450);
      const g = await page.evaluate(() => { const dr = document.querySelector('.se-drawer'), c = document.querySelector('.se-canvas').getBoundingClientRect(); return { open: !dr.hidden, top: dr.getBoundingClientRect().top, ctop: c.top }; });
      if (g.open) opened++; worst = Math.min(worst, Math.round(g.top - g.ctop));
      await shot(page, `studio-rapido-${d}-390`, false);
      await page.keyboard.press('Escape'); await kit.sleep(250);
    }
    check('studio@390: as 6 gavetas abrem, deixam a prévia visível e fecham com Esc', opened === 6 && worst >= 280 && await page.evaluate(() => document.querySelector('.se-drawer').hidden), `prévia livre mínima ${worst}px`);
    const before = (await savedLayout(page)).sections.map(x => x.id);
    await page.click('.se-q-btn[data-v="sections"]'); await kit.sleep(400);
    await page.click(`.se-drawer [data-se="down"][data-v="${before[0]}"]`); await kit.sleep(300);
    await page.click('.se-drawer [data-se="drawer-close"]'); await kit.sleep(200);
    await page.evaluate(() => document.querySelector('.se-nav [data-v="preview"]')?.click()); await kit.sleep(1800);
    const after = (await savedLayout(page)).sections.map(x => x.id);
    check('studio@390: subir/descer pela gaveta muda a ordem no rascunho', after[1] === before[0] && after[0] === before[1], `${before.slice(0, 2)} → ${after.slice(0, 2)}`);
    check('studio@390: sem erros', errors.length === 0, errors.join(' / '));
    await page.close();
  }
  { // computador: seções novas
    const { page, errors } = await createAndEdit(browser, base, 1366, 'marca');
    const save = async () => { await page.click('[data-se="save"]').catch(() => {}); await kit.sleep(1800); };
    await page.click('.se-tree .se-row[data-id="s-spotlights"] .se-row-main'); await kit.sleep(400);
    for (const [k, v] of [['split', 'destaque'], ['height', 'alta'], ['showOn', 'computador']]) { await tap(page, `.se-insp [data-se="look"][data-k="${k}"][data-v="${v}"]`); await kit.sleep(150); }
    await tap(page, '.se-insp [data-se="spot"][data-v="c-bolos"]'); await kit.sleep(150);
    await shot(page, 'studio-inspetor-colecoes-1366', false);
    await save();
    let l = await savedLayout(page); const sp = l.sections.find(x => x.id === 's-spotlights');
    check('studio@1366: coleções em destaque (proporção, altura, aparelho e coleções)', sp.look?.split === 'destaque' && sp.look?.height === 'alta' && sp.look?.showOn === 'computador' && sp.collections?.join() === 'c-bolos', JSON.stringify({ look: sp.look, c: sp.collections }));
    await page.click('[data-se="add"]'); await page.waitForSelector('.se-add-dialog'); await kit.sleep(200);
    await page.click('.se-add-opt[data-v="story"]'); await kit.sleep(500);
    const sid = await page.evaluate(() => document.querySelector('.se-row.is-on')?.dataset.id);
    await page.type('.se-insp textarea[data-se-field="text"]', 'Receitas de família, feitas no dia.');
    const pid = await page.evaluate(() => document.querySelector('.se-insp select[data-se-img] option:nth-child(2)')?.value || '');
    if (pid) await page.select('.se-insp select[data-se-img]', pid);
    await tap(page, '.se-insp [data-se="set"][data-k="button"][data-v="nenhum"]'); await kit.sleep(200);
    await shot(page, 'studio-inspetor-sobre-1366', false);
    await save();
    l = await savedLayout(page); const story = l.sections.find(x => x.id === sid);
    check('studio@1366: "Sobre a loja" com texto, foto de produto e botão', story?.text === 'Receitas de família, feitas no dia.' && story.button === 'nenhum' && story.image?.id === pid, JSON.stringify(story));
    await page.click('.se-tree .se-row[data-id="s-c-bolos"] .se-row-main'); await kit.sleep(300);
    await tap(page, '.se-insp [data-se="col"]'); await page.waitForSelector('dialog.ts-dialog [data-col="text"]');
    await page.type('dialog.ts-dialog [data-col="text"]', 'Bolos caseiros do dia');
    await page.click('dialog.ts-dialog [data-dlg="icon"][data-v="presente"]'); await kit.sleep(150);
    await page.click('dialog.ts-dialog [data-dlg="save"]'); await kit.sleep(300); await save();
    l = await savedLayout(page); const col = l.collections.find(c => c.id === 'c-bolos');
    check('studio@1366: categoria com texto e ícone', col?.text === 'Bolos caseiros do dia' && col.icon === 'presente', JSON.stringify(col));
    const add = await page.evaluate(() => { document.querySelector('[data-se="add"]').click(); return new Promise(r => setTimeout(() => r([...document.querySelectorAll('.se-add-opt b')].map(b => b.textContent)), 300)); });
    check('studio@1366: adicionar bloco oferece as seções da estrutura que faltam', add.includes('Mais vendidos') && add.includes('Faixa de aviso') && !add.includes('Sobre a loja'), add.join('/'));
    check('studio@1366: sem erros', errors.length === 0, errors.join(' / '));
    await page.close();
  }
}

// Nome de categoria, de seção e de banner com marcação HTML: nenhuma gaveta do modo rápido executa o texto.
async function hostile(browser, base) {
  const T = require('../functions/src/shared/storefront-theme.js'), evil = '<img src=x onerror=window.__pwn2=1>';
  const items = Array.from({ length: 12 }, (_, i) => ({ productId: 'qa-000' + i, category: i % 2 ? evil : 'Doces', productImage: 'https://qa-images.veconi.test/Doces/1.svg', active: true }));
  const g = T.generate('shopping', { items, categories: [], brand: { accent: '#1f6f5c' }, storeName: 'Doceria Aurora' });
  const sections = g.sections.map((s, i) => i === 1 ? { ...s, title: evil } : s);
  const { page } = await openAdmin(browser, base, { width: 390, scenario: 'published', layout: { version: 2, featured: true, banners: [], theme: g.theme, sections, collections: g.collections } });
  await page.evaluate(() => document.querySelector('#store-v2 [data-act="view"][data-v="layout"]')?.click()); await page.waitForSelector('.se-q-btn', { timeout: 15000 }); await kit.sleep(900);
  const opened = [];
  for (const d of ['colors', 'opening', 'sections', 'cards', 'cats', 'devices']) {
    await page.$eval(`.se-q-btn[data-v="${d}"]`, b => b.click()); await kit.sleep(300);
    if (await page.evaluate(() => !document.querySelector('.se-drawer').hidden)) opened.push(d);
    await page.evaluate(() => document.querySelector('#store-v2 [data-se="drawer-close"]')?.click()); await kit.sleep(120);
  }
  const r = await page.evaluate(() => ({ ran: window.__pwn2 || 0, preview: [...document.querySelectorAll('iframe')].map(f => f.contentWindow?.__pwn2 || 0) }));
  check('studio@390: nomes com HTML não executam em nenhuma gaveta nem na prévia', g.collections.some(c => c.name === evil) && opened.length === 6 && r.ran === 0 && r.preview.every(n => !n), JSON.stringify({ opened, ...r }));
  await page.close();
}

// Mais vendidos calculados na publicação com as vendas deste espaço (vendas apagadas, antigas e de outro espaço não contam).
async function ranking(browser, base) {
  for (const [variant, engine] of [['com-vendas', true], ['poucas-vendas', true], ['outro-espaco', true], ['outro-espaco', false]]) {
    const { page, errors } = await openAdmin(browser, base, { width: 1366, height: 900, engine });
    if (engine) await page.evaluate(() => { const sp = window.__lojaQASpaces; window.SpaceContext = { ...window.SpaceContext, salesSpaces: () => sp, salesId: () => sp[0].id, list: () => sp }; });
    const sales = await page.evaluate(variant => {
      const ids = window.__lojaQA.raw.map(p => p.id), sp = window.SpaceContext.list()[0].id, now = Date.now(), day = 864e5, v = [];
      const mk = (i, pid, q, extra = {}) => v.push({ id: 'v' + i, data: new Date(now - (i % 30) * day).toISOString(), spaceId: variant === 'outro-espaco' ? 'qa-space-b' : sp, itens: [{ produtoId: pid, quantidade: q }], total: 10 * q, ...extra });
      if (variant === 'poucas-vendas') { mk(1, ids[0], 1); mk(2, ids[1], 1); }
      else { ids.slice(0, 6).forEach((pid, k) => { for (let j = 0; j < 6 - k; j++) mk(k * 10 + j, pid, 1); }); mk(99, ids[7], 50, { deletedAt: new Date().toISOString() }); mk(98, ids[8], 50, { data: new Date(now - 200 * day).toISOString() }); }
      DB.alterar(d => { d.vendas = v; });
      return { top: ids.slice(0, 4), cancelled: ids[7], old: ids[8] };
    }, variant);
    await tap(page, '#store-v2 form[data-create] button.lo-btn-primary');
    await page.waitForSelector('.wz-pick[data-v="shopping"]'); await tap(page, '.wz-pick[data-v="shopping"]');
    await tap(page, '[data-wz="go"][data-v="previa"]'); await page.waitForSelector('[data-wz="create"]'); await kit.sleep(400);
    await tap(page, '[data-wz="create"]'); await page.waitForSelector('.wz-actions', { timeout: 15000 });
    await tap(page, '[data-wz="done"][data-v="publish"]'); await page.waitForSelector('[data-act="do-publish"]', { timeout: 8000 }); await kit.sleep(300);
    await page.$eval('[data-act="do-publish"]', b => b.click()); await kit.sleep(2500);
    const r = await page.evaluate(() => { const s = [...window.__lojaQA.stores.values()].pop(); return { published: s.published, rank: s.presentation?.storefrontLayout?.rank || [] }; });
    const ok = variant === 'com-vendas' ? r.published && r.rank.join() === sales.top.join() && !r.rank.includes(sales.cancelled) && !r.rank.includes(sales.old) : r.published && r.rank.length === 0;
    check(`mais vendidos: ${variant}${engine ? '' : ' (sem SpaceEngine)'}`, ok && errors.length === 0, JSON.stringify(r) + (errors.length ? ' ' + errors.join(' / ') : ''));
    await page.close();
  }
}

(async () => {
  const { server, base } = await kit.serve(), browser = await launch();
  try {
    for (const w of (process.argv[2] || '390,1366').split(',').map(Number)) await creation(browser, base, w);
    await compatibility(browser, base);
    await studioEditor(browser, base);
    await hostile(browser, base);
    await ranking(browser, base);
  } finally { await browser.close(); server.close(); }
  console.log(results.join('\n')); console.log(fails ? `${fails} falha(s)` : 'tudo ok');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
