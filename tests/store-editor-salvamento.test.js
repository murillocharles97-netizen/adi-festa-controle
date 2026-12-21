'use strict';
// VECONI Studio com DOM real (jsdom): falha ao salvar visível no celular, conflito, desfazer e ajustes no tablet. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const T = require('../functions/src/shared/storefront-theme');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const items = ['Balão azul', 'Balão rosa', 'Balão dourado'].map((n, i) => ({ productId: 'ba' + i, productName: n, category: 'Balões', salePrice: 10, active: true }));
const layoutOf = () => ({ version: 2, featured: true, banners: [], ...T.generate('essencial', { items }) });

function studio({ width = 390, info = {} } = {}) {
  const dom = new JSDOM('<div id="store-v2"><div data-store-editor></div></div>', { url: 'http://127.0.0.1/', pretendToBeVisual: true, runScripts: 'outside-only' }), w = dom.window;
  // Só as consultas de largura usadas pelo editor; o aparelho de toque vale para celular e tablet.
  const matches = q => q.split(',').some(part => [...part.matchAll(/\((min|max)-width:\s*(\d+)px\)/g)].every(([, k, n]) => (k === 'min' ? width >= n : width <= n)) && (!/pointer:\s*coarse/.test(part) || width < 1200));
  w.matchMedia = q => ({ matches: matches(q), addEventListener() {}, removeEventListener() {} });
  w.ResizeObserver = class { observe() {} disconnect() {} };
  w.CSS = { escape: s => String(s).replace(/["\\]/g, '\\$&') }; w.structuredClone = structuredClone;
  w.eval(read('functions/src/shared/storefront-theme.js')); w.eval(read('js/loja/storefront-banners.js'));
  w.eval(read('js/loja/store-editor.js').replace(/import\.meta\.url/g, "'http://127.0.0.1/js/loja/store-editor.js'").replace('export function createStoreEditor', 'window.createStoreEditor = createStoreEditor; function createStoreEditor'));
  const state = { layout: layoutOf(), info: { readonly: false, busy: false, error: false, pending: false, unpublished: false, published: true, ...info }, saves: 0 };
  const api = {
    esc: s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), icon: n => `<i data-lucide="${n}"></i>`,
    toast() {}, owner: () => true, layout: () => state.layout, pilot: () => ({}), settings: () => ({ publicName: 'Loja QA' }), products: () => [], bannerCtx: () => ({}),
    catalog: () => ({ items }), previewSrc: () => 'about:blank', sendPreview() {}, schedulePreview() {}, flush() {}, go() {}, back() {}, saveInfo: () => state.info,
    studio: { parts: { save: () => { state.saves++; }, rerender() {}, uniqueId: b => b }, mount() {}, photo() {} }
  };
  const editor = w.createStoreEditor(api), host = w.document.querySelector('[data-store-editor]');
  editor.mount(host);
  return { w, state, editor, host, $: s => host.querySelector(s), set: info => { Object.assign(state.info, info); editor.status(); } };
}
const selected = p => p.$('.se-row.is-on')?.dataset.id;

test('falha ao salvar: "Não salvo", o motivo e "Tentar de novo" ficam numa faixa própria, sem perder o bloco selecionado', () => {
  const p = studio(); const row = p.host.querySelectorAll('.se-row[data-movable]')[1].dataset.id;
  p.$(`.se-row[data-id="${row}"] .se-row-main`).click();
  const alert = p.$('[data-se-region="alert"]');
  assert.equal(alert.getAttribute('role'), 'alert', 'a faixa já existe antes da falha, para o leitor de tela anunciar');
  assert.equal(alert.innerHTML, '', 'sem falha, nada aparece');
  p.set({ pending: true }); assert.match(p.$('.se-status').textContent, /Salvando/); assert.doesNotMatch(p.$('.se-status').textContent, /Rascunho salvo|Tudo publicado/);
  p.set({ error: true, reason: 'Sem conexão com o servidor. <b>Suas alterações continuam aqui</b>' });
  assert.match(p.$('.se-status').textContent, /Não salvo/); assert.doesNotMatch(p.$('.se-status').textContent, /Rascunho salvo|Tudo publicado/);
  assert.match(alert.textContent, /Não salvo\. Sem conexão com o servidor\. <b>Suas/, 'o motivo entra como texto');
  assert.equal(alert.querySelector('[data-act="retry-save"]').textContent.trim(), 'Tentar de novo');
  assert.equal(p.host.querySelectorAll('[data-act="retry-save"]').length, 1);
  assert.equal(selected(p), row); assert.equal(p.$('.se').dataset.pane, 'settings');
  p.set({ error: false, pending: false, unpublished: true });
  assert.equal(alert.innerHTML, ''); assert.match(p.$('.se-status').textContent, /Rascunho salvo/); assert.equal(selected(p), row);
});
test('conflito: pede conferência em vez de tentar de novo; depois de abrir a versão atual, desfazer não traz a antiga', () => {
  const p = studio(), ids = () => [...p.host.querySelectorAll('.se-row[data-movable]')].map(r => r.dataset.id), before = ids();
  p.$(`[data-se="down"][data-v="${before[0]}"]`).click(); assert.notDeepEqual(ids(), before);
  p.set({ error: true, conflict: true, reason: 'O layout mudou em outro aparelho.' });
  const alert = p.$('[data-se-region="alert"]');
  assert.equal(alert.querySelector('[data-act="retry-save"]'), null);
  assert.match(alert.querySelector('[data-act="open-current"]').textContent, /Descartar meu layout e abrir a versão atual/);
  assert.equal(p.$('[data-se="undo"]').disabled, false);
  p.state.layout = layoutOf(); p.set({ error: false, conflict: false }); p.editor.mount(p.host);
  assert.equal(p.$('[data-se="undo"]').disabled, true);
});
test('produto indisponível trava o salvamento: o Studio oferece retirar sem sair do editor', () => {
  const p = studio(), alert = p.$('[data-se-region="alert"]');
  p.set({ error: true, reason: 'Há produto indisponível.', gone: 2 });
  assert.equal(alert.querySelector('[data-act="remove-gone"]').textContent.trim(), 'Retirar 2 produtos da loja');
  assert.equal(alert.querySelector('[data-act="retry-save"]'), null, 'tentar de novo não resolve enquanto eles estiverem na loja');
  p.set({ gone: 1 }); assert.equal(alert.querySelector('[data-act="remove-gone"]').textContent.trim(), 'Retirar 1 produto da loja');
  p.set({ conflict: true }); assert.ok(alert.querySelector('[data-act="open-current"]')); assert.equal(alert.querySelector('[data-act="remove-gone"]'), null, 'primeiro o conflito');
  p.set({ error: false, conflict: false, gone: 0 }); assert.equal(alert.innerHTML, '');
});
test('botões da barra têm nome mesmo quando o texto some em telas menores', () => {
  const p = studio();
  assert.equal(p.$('[data-se="undo"]').getAttribute('aria-label'), 'Desfazer');
  assert.equal(p.$('[data-se="save"]').getAttribute('aria-label'), 'Salvar rascunho');
});
test('tablet: começa na lista; os ajustes trocam de lugar com ela e voltam para o mesmo bloco', () => {
  for (const width of [768, 1100]) {
    const p = studio({ width }), root = p.$('.se');
    assert.equal(root.dataset.insp, 'closed'); const row = p.host.querySelectorAll('.se-row[data-movable]')[1].dataset.id;
    p.$(`.se-row[data-id="${row}"] .se-row-main`).click();
    assert.equal(root.dataset.insp, 'open'); assert.ok(p.w.document.activeElement.classList.contains('se-insp-close'), 'o foco vai para os ajustes');
    p.w.document.activeElement.click();
    assert.equal(root.dataset.insp, 'closed'); assert.equal(selected(p), row, 'o bloco continua marcado');
    p.$(`.se-row[data-id="${row}"] .se-row-main`).click(); p.$('[data-se="del"]').click();
    assert.equal(root.dataset.insp, 'closed', 'sem bloco, a lista volta');
  }
});
test('computador: os ajustes já abrem ao lado da prévia', () => {
  assert.equal(studio({ width: 1366 }).$('.se').dataset.insp, 'open');
});
test('CSS do editor: ajustes nunca por cima da prévia, faixa de erro em todos os tamanhos e toque de 44 px', () => {
  const css = read('css/store-editor.css');
  assert.doesNotMatch(css, /\.se-insp \{[^}]*position: absolute/);
  assert.doesNotMatch(css, /\.se-alert[^{]*\{[^}]*display: none/);
  const coarse = css.slice(css.indexOf('@media (pointer: coarse)'));
  assert.match(coarse.slice(0, 600), /\.se-row-acts \.se-ic \{ width: 44px; height: 44px; \}/);
  assert.match(css, /\.se-alert \.lo-btn \{[^}]*min-height: 44px/);
});
