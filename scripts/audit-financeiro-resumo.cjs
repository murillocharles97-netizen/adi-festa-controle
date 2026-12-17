'use strict';
// Valida o Resumo do Financeiro no navegador com dados fictícios: larguras, temas, abas, gráfico,
// teclado, toque, troca de Espaço e de mês, movimento reduzido e offline. QA_SHOTS=<pasta> grava capturas.
const fs = require('node:fs'), path = require('node:path');
const { createLab, openLab } = require('./financial-resumo-lab.cjs'), { launch } = require('./performance-lab-helpers.cjs');
const shots = process.env.QA_SHOTS ? path.resolve(process.env.QA_SHOTS) : '', results = [], pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'ok  ' : 'ERRO'} ${name}${ok || !detail ? '' : `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const ready = page => page.waitForFunction(() => document.querySelector('#app')?.dataset.route === 'financeiro' && document.querySelector('.fsum .vac-card') && !document.querySelector('.fsum .is-loading'), { timeout: 12000, polling: 60 });
const finance = async page => { await page.evaluate(() => Router.ir('financeiro')); await ready(page); await pause(1300); };
const value = (page, id) => page.evaluate(key => document.querySelector(`.fsum [data-value="${key}"]`)?.textContent.trim() || '', id);
const clean = page => page.evaluate(() => document.querySelectorAll('.toast,[class*=toast]').forEach(item => item.remove()));
async function shot(session, name, width) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true }); await clean(session.page);
  const height = await session.page.evaluate(() => Math.ceil(document.querySelector('.financial-page, .fsum')?.getBoundingClientRect().bottom + scrollY + 24));
  await session.page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 768, hasTouch: width < 1024 }); await pause(500);
  await session.page.screenshot({ path: path.join(shots, `${name}.png`) });
}
// Medidas feitas na página: estouro lateral, alvos de toque, tamanho e contraste do texto.
const inspect = page => page.evaluate(() => {
  const root = document.querySelector('.fsum'), shown = element => { const box = element.getBoundingClientRect(), style = getComputedStyle(element); return box.width > 0 && box.height > 0 && style.visibility !== 'hidden'; };
  const label = element => (element.getAttribute('aria-label') || element.textContent || element.className).trim().replace(/\s+/g, ' ').slice(0, 40);
  const channel = value => { const c = value / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }, light = ([r, g, b]) => .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b);
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), rgba = color => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = (top, below) => top.slice(0, 3).map((v, i) => v * top[3] + below[i] * (1 - top[3])), back = element => { const layers = []; for (let node = element; node; node = node.parentElement) { const color = rgba(getComputedStyle(node).backgroundColor); if (color[3]) layers.push(color); if (color[3] === 1) break; } return layers.reverse().reduce((below, layer) => over(layer, below), [255, 255, 255]); };
  const texts = [...root.querySelectorAll('*')].filter(element => !element.closest('.vac-card, svg, [hidden]') && shown(element) && [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())), weak = [], small = [];
  for (const element of texts) {
    const style = getComputedStyle(element), size = parseFloat(style.fontSize), bg = back(element), fg = over(rgba(style.color), bg), [a, b] = [light(fg), light(bg)].sort((x, y) => y - x), ratio = (a + .05) / (b + .05), large = size >= 24 || size >= 18.66 && Number(style.fontWeight) >= 700;
    if (ratio < (large ? 3 : 4.5)) weak.push(`${label(element)} ${ratio.toFixed(2)}`); if (size && size < 12) small.push(`${label(element)} ${size}px`);
  }
  const wide = [...root.querySelectorAll('*')].filter(element => !element.closest('.vac-track, svg') && shown(element) && element.getBoundingClientRect().right > innerWidth + 1).map(label);
  const cut = [...root.querySelectorAll('b, strong, h2, small, span')].filter(element => !element.closest('.vac-card') && shown(element) && element.scrollWidth > element.clientWidth + 1 && /ellipsis/.test(getComputedStyle(element).textOverflow)).map(label);
  const targets = [...root.querySelectorAll('button, summary, [role=button]')].filter(element => !element.closest('.vac-card, .veconi-accounts-carousel') && shown(element)).map(element => ({ name: label(element), w: Math.round(element.getBoundingClientRect().width), h: Math.round(element.getBoundingClientRect().height) })).filter(item => item.h < 44 || item.w < 40);
  return { page: document.documentElement.scrollWidth - innerWidth, wide, weak: [...new Set(weak)], small: [...new Set(small)], cut: [...new Set(cut)], targets };
});
async function layouts(browser, lab) {
  for (const width of [320, 360, 390, 412, 768, 1024, 1440]) for (const theme of ['light', 'dark']) {
    const session = await openLab(browser, lab, { mobile: width < 768, theme, throttle: false, width, height: width < 768 ? 844 : 900 }), tag = `${width} ${theme === 'light' ? 'claro' : 'escuro'}`;
    try {
      await finance(session.page); await clean(session.page);
      const found = await inspect(session.page);
      check(`${tag}: sem estouro lateral`, found.page <= 0 && !found.wide.length, found.wide.length ? found.wide : found.page);
      check(`${tag}: contraste do texto`, !found.weak.length, found.weak); check(`${tag}: texto de 12 px ou mais`, !found.small.length, found.small);
      if (width < 1024) check(`${tag}: alvos de toque`, !found.targets.length, found.targets);
      if (found.cut.length) console.log(`      cortado com reticências: ${found.cut.join(' | ')}`);
      check(`${tag}: console sem erros`, !session.errors.length, session.errors);
      if ([390, 768, 1440].includes(width)) await shot(session, `resumo-${width}-${theme === 'light' ? 'claro' : 'escuro'}`, width);
    } finally { await session.context.close(); }
  }
}
async function desktop(browser, lab) {
  const session = await openLab(browser, lab, { theme: 'light', width: 1440, height: 950 }), { page } = session;
  try {
    await finance(page);
    check('valores do cenário', /^\+\s*R\$\s4\.333,70$/.test(await value(page, 'flow')), await value(page, 'flow'));
    const box = await page.$eval('.fsum-chart', element => { const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height }; });
    for (const mode of ['flow', 'balance', 'result']) {
      await page.click(`[data-fsum-mode="${mode}"]`); await pause(480);
      const state = await page.evaluate(() => ({ pressed: [...document.querySelectorAll('[data-fsum-mode][aria-pressed=true]')].map(item => item.dataset.fsumMode), invalid: /NaN|undefined|Infinity/.test(document.querySelector('.fsum-chart svg').outerHTML) }));
      check(`gráfico em ${mode}`, state.pressed.join() === mode && !state.invalid, state);
      if (mode === 'flow') { await page.mouse.move(box.x + box.width * .42, box.y + 160); await pause(120); await shotView(page, 'grafico-entradas-saidas-1440'); }
    }
    await page.mouse.move(box.x + box.width * .4, box.y + 120); await pause(150);
    const tip = await page.$eval('.fsum-tip', element => ({ open: element.classList.contains('is-open'), text: element.textContent })); check('marcador mostra entradas e saídas do dia', tip.open && /Entradas/.test(tip.text) && /Saídas/.test(tip.text), tip);
    await page.mouse.click(box.x + box.width * .4, box.y + 120); await page.mouse.move(5, 5); await pause(200);
    const picked = await page.$eval('[data-part=day] h2', element => element.textContent); check('clicar num dia troca a lista de movimentações', /Movimentações de \d/.test(picked), picked);
    await page.focus('.fsum-chart'); for (const key of ['Home', 'ArrowRight', 'PageUp']) await page.keyboard.press(key);
    check('gráfico funciona pelo teclado', await page.$eval('.fsum-chart', element => element.getAttribute('aria-valuenow')) === '9'); await page.keyboard.press('End'); await pause(100);
    check('dia previsto é anunciado como previsto', /previsto|sem valores/.test(await page.$eval('.fsum-chart', element => element.getAttribute('aria-valuetext'))));
    await page.evaluate(() => document.querySelector('.fsum-table summary').click()); await pause(100); check('tabela de valores por dia', await page.$$eval('.fsum-table tbody tr', rows => rows.length) >= 17);
    await page.click('[data-fsum-menu]'); await pause(150); await shotView(page, 'menu-lancamento-1440');
    check('menu + Lançamento abre', await page.$eval('.fsum-menu', menu => !menu.hidden && menu.querySelectorAll('button').length >= 4)); await page.keyboard.press('Escape'); check('Esc fecha o menu', await page.$eval('.fsum-menu', menu => menu.hidden));
    for (const selector of ['[data-financial-new="income"]', '[data-financial-new="expense"]', '[data-financial-register-payment]', '[data-financial-transfer]']) {
      await page.click('[data-fsum-menu]'); await page.evaluate(query => document.querySelector(`.fsum-menu ${query}`).click(), selector); await pause(350);
      const opened = await page.evaluate(() => Boolean(document.querySelector('.financial-sheet, .modal-box'))); check(`atalho ${selector.replace(/[[\]"]/g, '')} abre o formulário`, opened);
      await page.evaluate(() => document.querySelector('[data-financial-close], .modal-bg .icon-btn')?.click()); await pause(120);
    }
    const before = await page.evaluate(() => window.__qaReads.queries), node = await page.evaluateHandle(() => document.querySelector('.fsum-chart svg'));
    await page.click('[data-fsum-mode="flow"]'); await page.click('[data-fsum-mode="result"]'); check('animar não consulta o servidor', await page.evaluate(() => window.__qaReads.queries) === before);
    await page.evaluate(() => [...document.querySelectorAll('.veconi-accounts-carousel button')].find(item => /próxim/i.test(item.getAttribute('aria-label') || ''))?.click()); await pause(700);
    check('carrossel avança', /2 de 3/.test(await page.$eval('.veconi-accounts-carousel', element => element.textContent)));
    const views = ['cashflow', 'entries', 'categories', 'institutions', 'cards', 'wallets', 'accounts', 'dashboard'];
    for (const view of views) {
      await page.evaluate(name => document.querySelector(`[data-financial-view="${name}"]`).click(), view); await pause(380);
      const state = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('.financial-tabs-nav button')].map(item => item.textContent.trim()), active: document.querySelector('.financial-tabs-nav [aria-current]')?.textContent.trim(), text: document.querySelector('#app').textContent.trim().length, over: document.documentElement.scrollWidth - innerWidth }));
      check(`aba ${view}`, state.tabs.join() === 'Resumo,Fluxo,Contas,Agenda' && state.active && state.text > 120 && state.over <= 0, state);
    }
    check('voltar ao Resumo mantém o gráfico', await page.$eval('.fsum-chart svg', svg => svg.querySelectorAll('path').length > 30)); await node.dispose();
    // Troca de Espaço e de mês.
    await page.click('.fsum-context [data-financial-open-spaces]'); await pause(250); await page.evaluate(() => document.querySelector('[data-financial-select-view*="quiosque"]').click()); await pause(1400);
    const kiosk = { flow: await value(page, 'flow'), sold: await value(page, 'sold'), name: await page.$eval('.fsum-context', element => element.textContent) };
    check('trocar de Espaço mostra só aquele Espaço', /355,00/.test(kiosk.flow) && /475,00/.test(kiosk.sold) && /Quiosque/.test(kiosk.name), kiosk);
    await page.evaluate(() => document.querySelector('.fsum-context [data-financial-open-spaces]').click()); await pause(250); await page.evaluate(() => document.querySelector('[data-financial-select-view*="casa"]').click()); await pause(1400);
    const home = await page.$eval('.fsum-kpis', element => element.textContent); check('Espaço pessoal não mostra vendas nem lucro', /Entradas/.test(home) && !/Vendido|Lucro/.test(home), home); await shotView(page, 'espaco-pessoal-1440');
    await page.evaluate(() => document.querySelector('.fsum-context [data-financial-open-spaces]').click()); await pause(250); await page.evaluate(() => document.querySelector('[data-financial-select-view="all_spaces"]').click()); await pause(1400);
    for (const [month, empty] of [['2026-11', false], ['2026-03', true]]) {
      await page.evaluate(() => document.querySelector('.fsum-context [data-financial-open-period]').click()); await pause(200);
      await page.evaluate(key => { const form = document.querySelector('[data-financial-period-form]'); form.period.value = key; form.requestSubmit(); }, month); await pause(1500);
      const state = await page.evaluate(() => ({ flow: document.querySelector('.fsum [data-value=flow]')?.textContent, invalid: /NaN|undefined|Infinity|Invalid/.test(document.querySelector('.fsum').innerHTML), ahead: document.querySelector('.fsum-dots').getAttribute('d'), sold: document.querySelector('.fsum [data-value=sold]')?.textContent }));
      check(`mês ${month} ${empty ? 'sem movimento' : 'fechado'}`, !state.invalid && !state.ahead && (empty ? /0,00/.test(state.flow) : !/^R\$\s0,00/.test(state.flow)), state); if (empty) await shotView(page, 'mes-sem-movimento-1440');
    }
    check('computador: console sem erros', !session.errors.length, session.errors);
  } finally { await session.context.close(); }
}
async function shotView(page, name) { if (!shots) return; fs.mkdirSync(shots, { recursive: true }); await clean(page); await page.screenshot({ path: path.join(shots, `${name}.png`) }); }
async function touch(browser, lab) {
  const session = await openLab(browser, lab, { mobile: true, theme: 'dark', throttle: false, width: 390, height: 844 }), { page, cdp } = session;
  try {
    await finance(page);
    const box = await page.$eval('.fsum-chart', element => { const { x, y, width } = element.getBoundingClientRect(); return { x, y, width }; }), send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }), day = () => page.$eval('.fsum-chart', element => Number(element.getAttribute('aria-valuenow')));
    await send('touchStart', box.x + 90, box.y + 120); await send('touchEnd'); await pause(120); const first = await day();
    await send('touchStart', box.x + 90, box.y + 120); for (let x = 90; x <= 230; x += 20) await send('touchMove', box.x + x, box.y + 121); const last = await day(); await send('touchEnd'); await pause(150);
    check('toque escolhe o dia e arrastar percorre os dias', first < 8 && last > first + 8, { first, last }); await shotView(page, 'toque-no-grafico-390');
    const top = await page.evaluate(() => scrollY); await cdp.send('Input.synthesizeScrollGesture', { x: 200, y: Math.round(box.y + 200), yDistance: -260, speed: 1600 }); await pause(200); check('rolar a página sobre o gráfico funciona', await page.evaluate(() => scrollY) > top + 120);
    await page.evaluate(() => document.querySelector('.veconi-accounts-carousel').scrollIntoView({ block: 'center' })); await pause(250);
    const card = await page.$eval('.vac-track', element => { const { x, y, width, height } = element.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; });
    await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(card.x), y: Math.round(card.y), xDistance: -230, speed: 900 }); await pause(900);
    const state = await page.$eval('.veconi-accounts-carousel', element => ({ text: element.querySelector('[class*=count], [class*=position]')?.textContent || element.textContent.match(/\d de \d/)?.[0], depth: element.classList.contains('has-depth'), p: [...element.querySelectorAll('.vac-card')].map(item => getComputedStyle(item).transform).filter(value => value !== 'none').length }));
    check('carrossel desliza com profundidade', state.depth && /[23] de 3/.test(state.text) && state.p > 1, state); await shotView(page, 'carrossel-390');
    await page.evaluate(() => document.querySelector('.fsum-actions [data-cash-open-panel]').click()); await pause(900); check('atalho Caixas abre no celular', await page.evaluate(() => Boolean(document.querySelector('[class*=cash-panel], [class*=cash-card], .cash-sheet, [role=dialog]'))));
    check('celular: console sem erros', !session.errors.length, session.errors);
  } finally { await session.context.close(); }
}
async function calm(browser, lab) {
  const session = await openLab(browser, lab, { mobile: true, theme: 'light', throttle: false, width: 390, height: 844, reducedMotion: true }), { page } = session;
  try {
    await page.evaluate(() => Router.ir('financeiro')); await ready(page);
    const state = await page.evaluate(() => ({ entering: document.querySelectorAll('.is-entering').length, depth: document.querySelectorAll('.has-depth').length, running: document.querySelector('.fsum').getAnimations({ subtree: true }).filter(item => item.playState === 'running' && item.effect.getComputedTiming().duration > 20).length }));
    check('movimento reduzido: nada anima', !state.entering && !state.depth && !state.running, state); await page.evaluate(() => document.querySelector('[data-fsum-mode=flow]').click()); check('movimento reduzido: troca de vista imediata', await page.$eval('.fsum-bars', element => element.style.opacity) === '1');
  } finally { await session.context.close(); }
}
async function offline(browser, lab) {
  const session = await openLab(browser, lab, { mobile: true, theme: 'light', throttle: false, width: 390, height: 844 }), { page } = session;
  try {
    await finance(page); const before = await value(page, 'flow');
    await page.evaluate(() => Router.ir('inicio')); await pause(500); await page.evaluate(() => { window.__QA_OFFLINE__ = true; Router.ir('financeiro'); }); await pause(1800);
    const state = await page.evaluate(() => ({ flow: document.querySelector('.fsum [data-value=flow]')?.textContent.trim(), alert: document.querySelector('[data-part=alert]')?.textContent || '', writes: window.__qaReads.writes }));
    check('offline: mantém os últimos valores e avisa', state.flow === before && /Não foi possível atualizar/.test(state.alert), state); await shotView(page, 'offline-390');
    await page.evaluate(() => { window.__QA_OFFLINE__ = false; document.querySelector('[data-part=alert] button').click(); }); await pause(1500); check('voltar a ter conexão remove o aviso', !await page.$eval('[data-part=alert]', element => element.textContent.trim()));
    await page.evaluate(() => { dispatchEvent(new CustomEvent('firebase-session-cleared')); Router.ir('inicio'); window.__QA_OFFLINE__ = true; }); await pause(400); await page.evaluate(() => Router.ir('financeiro')); await pause(1500);
    check('depois de sair da conta nada antigo aparece', !(await page.$eval('#app', element => element.textContent)).includes(before));
  } finally { await session.context.close(); }
}
async function main() {
  const lab = await createLab(), browser = await launch();
  try { for (const step of [layouts, desktop, touch, calm, offline]) if (!process.env.QA_ONLY || process.env.QA_ONLY.split(',').includes(step.name)) await step(browser, lab).catch(error => check(step.name, false, error.message)); }
  finally { await browser.close(); lab.server.close(); }
  const failed = results.filter(item => !item.ok); console.log(`\n${results.length - failed.length} de ${results.length} verificações passaram.`); if (failed.length) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exit(1); });
