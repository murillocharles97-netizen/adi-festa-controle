// QA do tutorial da Loja Online (Loja 2.0): roteiro inteiro, "Sua vez", pausa e retomada, conclusão,
// permissões da equipe e a garantia de que nenhuma Function é chamada durante a demonstração.
// Backend simulado (tests/fixtures/online-store-v3-backend.js) e dados fictícios; nada sai da máquina.
// Uso: node scripts/audit-loja-2.0-tutorial.cjs [larguras, ex. 390,1366]   (CHROME_PATH quando só houver puppeteer-core)
//      QA_SHOTS=<pasta> grava uma captura de cada passo.
'use strict';
const path = require('node:path'), fs = require('node:fs');
const kit = require('./loja-qa-kit.cjs');
let puppeteer; try { puppeteer = require('puppeteer'); } catch { puppeteer = require('puppeteer-core'); }
const launch = () => process.env.CHROME_PATH ? puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new', args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] }) : kit.launch();
const shots = process.env.QA_SHOTS || ''; if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async (page, name) => shots ? kit.calm(page).then(() => page.screenshot({ path: path.join(shots, name + '.png') })) : null;
const results = []; let fails = 0;
const check = (n, ok, info = '') => { results.push(`${ok ? 'ok  ' : 'FAIL'} ${n}${info ? ' — ' + info : ''}`); if (!ok) fails++; };
const UID = 'loja-qa-owner';

async function open(browser, base, { width, height, team = false, versions = { appIntro: 1 } }) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), errors = [];
  page.once('close', () => ctx.close().catch(() => {}));
  page.on('pageerror', e => errors.push(String(e.message).split(/\n/)[0]));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|404|\[BOOT\] app mount failed/.test(m.text())) errors.push(m.text()); });
  await kit.interceptImages(page);
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 768, hasTouch: width < 768 });
  // Só na página principal e uma vez: a prévia (iframe) também é um documento novo e não pode apagar o que o tutorial gravou.
  await page.evaluateOnNewDocument((uid, v) => { if (window.top !== window) return; try { localStorage.setItem('veconi-theme', 'light'); if (!sessionStorage.getItem('qa-seeded')) { sessionStorage.setItem('qa-seeded', '1'); localStorage.setItem('veconi:tutorialVersions:' + uid, JSON.stringify(v)); } } catch {} }, UID, versions);
  await page.goto(base + '/tests/desktop-shell-content.fixture.html?visual=inicio');
  await page.waitForFunction(() => document.body.dataset.visualReady === 'inicio', { timeout: 20000 });
  await page.addStyleTag({ url: base + '/css/tutorial.css' });
  for (const src of ['/js/tutorial-engine.js', '/functions/src/shared/online-store.js', '/js/loja/store-kit.js']) await page.addScriptTag({ url: base + src });
  await page.evaluate(q => { window.__LOJA_QA__ = q; }, { scenario: team ? 'readonly' : 'published', count: 24, latency: 40, pilot: true, storefront2: true });
  await page.addScriptTag({ url: base + '/tests/fixtures/online-store-v3-backend.js' });
  for (const src of ['/js/loja/storefront-banners.js', '/js/loja/banner-editor.js']) await page.addScriptTag({ url: base + src }).catch(() => {});
  await page.addScriptTag({ url: base + '/js/online-store-ui.js' });
  await page.evaluate((uid, team) => {
    const spaces = window.__lojaQASpaces;
    window.__tutorialWrites = [];
    window.BusinessContext = { ...window.BusinessContext, getCurrentBusinessId: () => 'loja-qa-business', get: () => team
      ? { businessId: 'loja-qa-business', role: 'manager', status: 'active', spaceAccess: 'all', permissions: ['products.view', 'products.edit', 'sales.viewAll'] }
      : { businessId: 'loja-qa-business', role: 'owner', status: 'active', spaceAccess: 'all', permissions: ['*'] } };
    window.FirebaseSession = { ...window.FirebaseSession, businessId: 'loja-qa-business', user: { uid }, profile: { uid, tutorialVersions: { appIntro: 1 } } };
    window.FirebaseAuthActions = { ...window.FirebaseAuthActions, updateTutorialVersion: async (id, v) => { window.__tutorialWrites.push([id, v]); return true; } };
    window.SpaceContext = { ...window.SpaceContext, salesSpaces: () => spaces, salesId: () => spaces[0].id, list: () => spaces };
    DB.alterar(d => { d.produtos = window.__lojaQA.raw.map(p => ({ ...p })); d.variacoesProdutos = window.__lojaQA.variants.map(v => ({ ...v })); });
    window.OnlineStorePreviewUrl = '/catalogo.html?preview=1'; window.OnlineStoreAssetBase = '/';
    document.querySelector('#modal').innerHTML = '';
    const callable = window.FirebaseCallable; window.__tourCalls = [];
    window.FirebaseCallable = (name, data) => { if (window.VeconiTutorialManager?.isOpen()) window.__tourCalls.push(name + (data?.action ? ':' + data.action : '')); return callable(name, data); };
    window.__realBefore = JSON.stringify([...window.__lojaQA.stores.entries()]) + JSON.stringify([...window.__lojaQA.publicDocs.entries()]);
    Router.ir('catalogo');
  }, UID, team);
  return { page, errors };
}
const state = page => page.evaluate(() => window.VeconiTutorialManager.getState());
const title = page => page.$eval('#veconi-tour-title', el => el.textContent).catch(() => '');
const act = (page, a) => page.$eval(`.veconi-tour-card [data-tour-action="${a}"]`, b => b.click());
async function settle(page, ms = 450) { await kit.sleep(ms); await page.waitForFunction(() => !document.querySelector('.veconi-tour-root.is-busy'), { timeout: 15000 }).catch(() => {}); await kit.sleep(250); }
// Situação do passo: alvo encontrado (recorte aceso) ou cartão no centro.
const spot = page => page.evaluate(() => { const r = document.querySelector('.veconi-tour-root'), s = r?.querySelector('.veconi-tour-spotlight'); return { centered: r?.classList.contains('is-centered'), lit: !!s && !s.hidden }; });

async function owner(browser, base, w) {
  const tag = '@' + w, { page, errors } = await open(browser, base, { width: w, height: w < 768 ? 844 : 900 });
  await page.waitForSelector('.veconi-tour-root', { timeout: 20000 }).catch(() => {});
  await settle(page, 600);
  check(`${tag} abre sozinho na primeira vez`, /Conheça a nova Loja Online/.test(await title(page)), await title(page));
  const banner = await page.$eval('.veconi-tour-banner', el => el.textContent).catch(() => '');
  check(`${tag} faixa do modo demonstração`, /nada aqui é salvo, publicado ou enviado/.test(banner), banner);
  await page.evaluate(() => { window.__lojaDemoCalls = []; });
  await shot(page, `tutorial-1-abertura-${w}`);
  await act(page, 'chapters'); await settle(page);
  check(`${tag} lista os 8 capítulos`, await page.$$eval('.tour-chapters li', l => l.length) === 8);
  await shot(page, `tutorial-2-capitulos-${w}`);
  await act(page, 'go'); await settle(page, 700);
  const seen = [], missing = [];
  let paused = false;
  for (let guard = 0; guard < 45; guard++) {
    const st = await state(page); if (!st) break;
    if (st.stepId === 'fim') break;
    const sp = await spot(page); seen.push(st.stepId); if (!sp.lit) missing.push(st.stepId);
    await shot(page, `passo-${String(seen.length).padStart(2, '0')}-${st.stepId}-${w}`);
    // "Sua vez": o Próximo só acende depois do toque no alvo (o toque passa pelo recorte).
    const waiting = await page.$eval('.veconi-tour-card [data-tour-action="next"], .veconi-tour-card [data-tour-action="finish"]', b => b.disabled).catch(() => false);
    if (waiting) {
      const sel = st.stepId === 'c3-estrela' ? '[data-tour="product-star"]' : '[data-tour="up-section"]';
      // No computador o alvo é a linha: o mouse passa por ela e a seta aparece.
      let box = await (await page.$(sel))?.boundingBox();
      if (box && await page.$eval(sel, el => el.classList.contains('se-row'))) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await kit.sleep(150); box = await (await page.$(sel + ' [data-se="up"]'))?.boundingBox(); }
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await kit.sleep(700);
      const on = await page.$eval('.veconi-tour-card [data-tour-action="next"]', b => !b.disabled).catch(() => false);
      check(`${tag} sua vez: ${st.stepId} acende o Próximo depois do toque`, on);
      if (st.stepId === 'c4-subir') await shot(page, `tutorial-4-sua-vez-${w}`);
    }
    if (st.stepId === 'c4-ocultar') await shot(page, `tutorial-3-demonstracao-${w}`);
    // Pausa no meio (X) e retomada na próxima abertura do módulo.
    if (st.stepId === 'c5-abertura' && !paused) {
      paused = true;
      await page.$eval('.veconi-tour-close', b => b.click()); await kit.sleep(700);
      const after = await page.evaluate(uid => ({ open: window.VeconiTutorialManager.isOpen(), name: document.querySelector('#store-v2 .lo-identity-name strong')?.textContent || '', progress: JSON.parse(localStorage.getItem('veconi:tutorialProgress:' + uid) || '{}').catalog }), UID);
      check(`${tag} fechar pausa e devolve a loja real`, !after.open && !/Doceria Exemplo/.test(after.name) && after.progress?.step === 'c5-abertura' && after.progress?.chapter === 5, JSON.stringify(after));
      await page.evaluate(() => Router.ir('inicio')); await kit.sleep(400); await page.evaluate(() => Router.ir('catalogo'));
      await page.waitForSelector('.veconi-tour-root', { timeout: 15000 }).catch(() => {}); await settle(page, 600);
      check(`${tag} volta com "Continue de onde parou"`, /Continue de onde parou/.test(await title(page)), await title(page));
      await act(page, 'resume'); await settle(page, 800);
      check(`${tag} retoma no mesmo passo`, (await state(page))?.stepId === 'c5-abertura');
      continue;
    }
    const a = await page.$('.veconi-tour-card [data-tour-action="finish"]') ? 'finish' : 'next';
    await act(page, a); await settle(page);
  }
  check(`${tag} roteiro completo (${seen.length} passos)`, seen.length >= 27, seen.join(','));
  check(`${tag} todo passo acende o alvo`, missing.length === 0, missing.join(', '));
  check(`${tag} chega ao fim`, /Você concluiu o tutorial da Loja Online/.test(await title(page)));
  await shot(page, `tutorial-6-fim-${w}`);
  const during = await page.evaluate(() => ({ calls: window.__tourCalls, demo: window.__lojaDemoCalls.map(c => c.name + (c.action ? ':' + c.action : '')) }));
  check(`${tag} nenhuma Function chamada durante o tutorial`, during.calls.length === 0, `ao servidor: ${during.calls.join(', ') || 'nenhuma'}; respondidas na demonstração: ${[...new Set(during.demo)].join(', ') || 'nenhuma'}`);
  await act(page, 'close'); await kit.sleep(600);
  const end = await page.evaluate(uid => ({ open: window.VeconiTutorialManager.isOpen(), versions: JSON.parse(localStorage.getItem('veconi:tutorialVersions:' + uid) || '{}'), writes: window.__tutorialWrites,
    real: JSON.stringify([...window.__lojaQA.stores.entries()]) + JSON.stringify([...window.__lojaQA.publicDocs.entries()]) === window.__realBefore,
    db: (DB.carregar().produtos || []).some(p => String(p.id).startsWith('demo-')), name: document.querySelector('#store-v2 .lo-identity-name strong')?.textContent || '' }), UID);
  check(`${tag} conclusão gravada (local mesclado e perfil)`, !end.open && end.versions.catalog === 1 && end.versions.appIntro === 1 && JSON.stringify(end.writes) === '[["catalog",1]]', JSON.stringify(end));
  check(`${tag} loja real e cadastro intactos`, end.real && !end.db && !/Doceria Exemplo/.test(end.name), end.name);
  await page.evaluate(() => Router.ir('inicio')); await kit.sleep(400); await page.evaluate(() => Router.ir('catalogo')); await kit.sleep(1500);
  check(`${tag} não repete depois de concluir`, !(await page.evaluate(() => window.VeconiTutorialManager.isOpen())));
  // Configurações › Ajuda e tutoriais: "Rever tutorial" abre de novo na abertura.
  const entry = await page.evaluate(() => window.OnlineStoreUI.tutorialEntry());
  check(`${tag} Configurações mostra a Loja Online concluída`, entry?.summary === 'Loja Online · 8 de 8 capítulos' && entry.actions[0][0] === 'Rever tutorial', JSON.stringify(entry));
  check(`${tag} sem erros no console`, errors.length === 0, errors.join(' / '));
  await page.close();
}

// Equipe (gerente, sem ser proprietário, sem cancelar pedidos): capítulos "Só para ver", sem "Sua vez", só "Confirmar".
async function team(browser, base) {
  const { page, errors } = await open(browser, base, { width: 390, height: 844, team: true });
  await page.waitForSelector('.veconi-tour-root', { timeout: 20000 }).catch(() => {}); await settle(page, 600);
  await act(page, 'chapters'); await settle(page);
  const locks = await page.$$eval('.tour-chapters li.lock', l => l.length);
  check('equipe: 4 capítulos "Só para ver"', locks === 4, String(locks));
  await shot(page, 'tutorial-2-capitulos-equipe-390');
  // Vai direto ao capítulo 3 e ao 4: o passo da estrela e o da seta não esperam toque.
  await page.$eval('.tour-chapters li:nth-child(3) button', b => b.click()); await settle(page, 800);
  await act(page, 'next'); await settle(page, 700);
  const star = await page.evaluate(() => ({ id: window.VeconiTutorialManager.getState()?.stepId, tryIt: !!document.querySelector('.veconi-tour-card .tour-try'), note: document.querySelector('.veconi-tour-card')?.textContent || '' }));
  check('equipe: estrela sem "Sua vez"', star.id === 'c3-estrela' && !star.tryIt, JSON.stringify(star).slice(0, 160));
  await page.$eval('.veconi-tour-close', b => b.click()); await kit.sleep(500);
  await page.evaluate(() => window.OnlineStoreUI.openTutorial({ at: 'c7-acoes' })); await page.waitForSelector('.veconi-tour-root', { timeout: 15000 }).catch(() => {}); await settle(page, 900);
  const acts = await page.evaluate(() => ({ id: window.VeconiTutorialManager.getState()?.stepId, buttons: [...document.querySelectorAll('[data-tour="order-actions"] button')].map(b => b.textContent + (b.disabled ? ':off' : ':on')) }));
  check('equipe sem cancelar: só "Confirmar", desligado', acts.id === 'c7-acoes' && acts.buttons.join() === 'Confirmar pedido:off', JSON.stringify(acts));
  await shot(page, 'tutorial-pedidos-equipe-390');
  await page.$eval('.veconi-tour-close', b => b.click()); await kit.sleep(400);
  check('equipe: sem erros no console', errors.length === 0, errors.join(' / '));
  await page.close();
}

// O tutorial não pode custar trabalho da loja real: edição pendente, Desfazer da demonstração e foco do teclado.
async function safety(browser, base) {
  const T = require('../functions/src/shared/storefront-theme.js'), g = T.generate('marca', { items: [], categories: [], brand: { accent: '#1f6f5c' }, storeName: 'Doceria Aurora' });
  const layout = { version: 2, featured: true, banners: [], theme: g.theme, sections: g.sections, collections: g.collections };
  const go = async (page, v) => { await page.evaluate(v => document.querySelector(`#store-v2 [data-act="view"][data-v="${v}"]`)?.click(), v); await kit.sleep(900); };
  const start = async () => {
    const r = await open(browser, base, { width: 1366, height: 900, versions: { appIntro: 1, catalog: 1 } }), { page } = r;
    await page.waitForSelector('#store-v2 .lo-head', { timeout: 20000 });
    await page.evaluate(l => { window.__lojaQA.stores.get('qa-space-a').presentation.storefrontLayout = l; Router.ir('inicio'); }, layout); await kit.sleep(400);
    await page.evaluate(() => Router.ir('catalogo')); await page.waitForSelector('#store-v2 .lo-head', { timeout: 20000 }); await kit.sleep(900);
    return r;
  };
  { // conflito de layout e texto esperando para salvar: o tutorial automático espera o próximo acesso
    const { page } = await start(); await go(page, 'layout');
    await page.evaluate(() => { window.__lojaQA.conflictNext = true; document.querySelector('#store-v2 .se-tree [data-se="hide"]')?.click(); }); await kit.sleep(400); await go(page, 'design');
    await page.evaluate(() => { const i = document.querySelector('#store-v2 [data-field="welcomeText"]'); i.value = 'TEXTO PENDENTE'; i.dispatchEvent(new Event('input', { bubbles: true })); }); await kit.sleep(2300);
    await page.evaluate(uid => { localStorage.setItem('veconi:tutorialVersions:' + uid, JSON.stringify({ appIntro: 1 })); Router.ir('inicio'); }, UID); await kit.sleep(400);
    await page.evaluate(() => Router.ir('catalogo')); await kit.sleep(2300); await go(page, 'design');
    const r = await page.evaluate(() => ({ open: window.VeconiTutorialManager.isOpen(), text: document.querySelector('#store-v2 [data-field="welcomeText"]')?.value, save: /outro aparelho/.test(document.querySelector('#store-v2 [data-region="save"]')?.textContent || '') }));
    check('tutorial automático não descarta edição pendente', !r.open && r.text === 'TEXTO PENDENTE' && r.save, JSON.stringify(r));
    await page.close();
  }
  { // Tab depois do toque no alvo volta ao cartão; Desfazer da demonstração não aparece na loja real
    const { page } = await start(); await go(page, 'design');
    await page.evaluate(() => window.OnlineStoreUI.openTutorial({ at: 'c4-subir' })); await page.waitForSelector('.veconi-tour-root', { timeout: 15000 }); await settle(page, 1200);
    const focus = [];
    for (const shift of [false, true]) {
      await page.evaluate(() => document.querySelector('#store-v2 .se-row-main')?.focus());
      if (shift) await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); if (shift) await page.keyboard.up('Shift');
      focus.push(await page.evaluate(() => !!document.activeElement?.closest('.veconi-tour-root')));
    }
    check('tutorial: Tab fora do cartão volta para ele', focus.every(Boolean), JSON.stringify(focus));
    await go(page, 'design'); await page.evaluate(() => document.querySelector('#store-v2 [data-ts="structure"]')?.click());
    await page.waitForSelector('[data-wz="apply"]', { timeout: 10000 }).catch(() => {}); await kit.sleep(600); await page.evaluate(() => document.querySelector('[data-wz="apply"]')?.click()); await kit.sleep(1200);
    const demo = await page.evaluate(() => !!document.querySelector('[data-ts="undo"]'));
    await page.$eval('.veconi-tour-close', b => b.click()); await kit.sleep(1200); await go(page, 'design');
    const real = await page.evaluate(() => ({ undo: !!document.querySelector('[data-ts="undo"]'), notice: document.querySelector('.ts-notice')?.textContent || '', tpl: window.__lojaQA.stores.get('qa-space-a').presentation.storefrontLayout.theme.template }));
    check('tutorial: Desfazer da demonstração não chega à loja real', demo && !real.undo && !real.notice && real.tpl === 'marca', JSON.stringify({ demo, ...real }));
    await page.close();
  }
  { // janela de comparar aberta na demonstração: fecha ao sair, sem levar o layout fictício para a loja real
    const { page } = await start(); await go(page, 'design');
    await page.evaluate(() => window.OnlineStoreUI.openTutorial({ at: 'c4-subir' })); await page.waitForSelector('.veconi-tour-root', { timeout: 15000 }); await settle(page, 1200);
    await go(page, 'design'); await page.evaluate(() => document.querySelector('#store-v2 [data-ts="structure"]')?.click());
    const opened = !!await page.waitForSelector('dialog.wz-dialog [data-wz="apply"]', { timeout: 10000 }).catch(() => null); await kit.sleep(500);
    const before = await page.evaluate(() => { window.__apply = document.querySelector('dialog.wz-dialog [data-wz="apply"]'); return JSON.stringify(window.__lojaQA.stores.get('qa-space-a').presentation.storefrontLayout); });
    await page.$eval('.veconi-tour-close', b => b.click()); await kit.sleep(900);
    const left = await page.evaluate(() => document.querySelectorAll('dialog.wz-dialog, dialog.wz-viewer, dialog.ts-dialog').length); await kit.sleep(1500);
    const same = await page.evaluate(b => JSON.stringify(window.__lojaQA.stores.get('qa-space-a').presentation.storefrontLayout) === b, before);
    check('tutorial: janela aberta na demonstração fecha ao sair', opened && left === 0 && same, JSON.stringify({ opened, left, same }));
    await page.close();
  }
}

(async () => {
  const { server, base } = await kit.serve(), browser = await launch();
  try {
    for (const w of (process.argv[2] || '390,1366').split(',').map(Number)) await owner(browser, base, w);
    await team(browser, base);
    await safety(browser, base);
  } catch (e) { check('execução', false, String(e.message).split(/\n/)[0]); } finally { await browser.close(); server.close(); }
  console.log(results.join('\n')); console.log(fails ? `${fails} falha(s)` : 'tudo ok');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
