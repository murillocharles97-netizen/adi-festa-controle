// Tutorial da Loja Online (Loja 2.0). Ensina pela própria tela, numa loja de demonstração montada no aparelho.
// Motor: js/tutorial-engine.js (mesmo visual do tutorial inicial). Painel: js/online-store-ui.js (modo demonstração:
// call() recusa qualquer gravação, nada sai do aparelho). Conclusão: users/{uid}.tutorialVersions.catalog e cópia local.
// Progresso (capítulo, passo, capítulos vistos) fica só no aparelho: localStorage['veconi:tutorialProgress:<uid>'].
import { DEMO, demoStore, ORDERS } from './store-demo.js?v=loja2';

const ID = 'catalog', VERSION = 1, TOTAL = 8;
const CHAPTERS = [
  ['Criar a loja', 'Nome, WhatsApp e produtos', '1 min'],
  ['As três estruturas', 'Essencial, Shopping e Vitrine', '1 min'],
  ['Produtos e categorias', 'Destaques, fotos e ordem', '1 min'],
  ['Studio', 'Seções, ordem e cartões', '2 min'],
  ['Banners e coleções', 'Abertura, departamentos e aparelhos', '1 min'],
  ['Prévia e publicação', 'Rascunho, publicar e pausar', '1 min'],
  ['Compartilhar e vender', 'Link, atendimento e pedidos', '1 min'],
  ['Mudar depois', 'Desfazer e rascunho', '1 min'],
];
// Capítulos em que a equipe só observa: criar, mudar a página e publicar são do proprietário (o servidor já exige).
const OWNER_ONLY = new Set([1, 4, 5, 6]);

(function css() {
  if (document.querySelector('link[data-store-tutorial]')) return;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('../../css/store-tutorial.css?v=loja2', import.meta.url).href; link.dataset.storeTutorial = '1';
  document.head.appendChild(link);
})();

const sleep = ms => new Promise(r => setTimeout(r, ms));
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const money = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const readObj = key => { try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const PKEY = uid => `veconi:tutorialProgress:${uid}`, VKEY = uid => `veconi:tutorialVersions:${uid}`;
// Alvo que muda a cada pintura: marca o elemento na hora em que o motor procura (o nome nunca fica em dois lugares).
function tag(el, name) {
  if (!el) return '';
  $$(`[data-tour="${name}"]`).forEach(x => { if (x !== el) x.removeAttribute('data-tour'); });
  el.setAttribute('data-tour', name); return name;
}

export function progressOf(uid) {
  const p = readObj(PKEY(uid)).catalog || {};
  return { chapter: Number(p.chapter) || 0, step: String(p.step || ''), seen: Array.isArray(p.seen) ? p.seen.filter(n => Number.isInteger(n) && n >= 1 && n <= TOTAL) : [] };
}
function saveProgress(uid, patch) {
  if (!uid) return;
  const all = readObj(PKEY(uid)), cur = all.catalog || {};
  all.catalog = { v: 1, chapter: 0, step: '', seen: [], ...cur, ...patch, at: new Date().toISOString() };
  try { localStorage.setItem(PKEY(uid), JSON.stringify(all)); } catch { /* o progresso é só uma conveniência */ }
}
// Conclusão: cópia local mesclada (sem apagar o tutorial inicial) e o perfil, quando houver conexão.
function markDone(uid) {
  if (!uid) return;
  const all = readObj(VKEY(uid)); all.catalog = Math.max(Number(all.catalog) || 0, VERSION);
  try { localStorage.setItem(VKEY(uid), JSON.stringify(all)); } catch { /* a sincronização tenta de novo na próxima abertura */ }
  const action = window.FirebaseAuthActions?.updateTutorialVersion;
  if (action && navigator.onLine !== false) Promise.resolve(action(ID, VERSION)).catch(e => console.warn('[Tutorial da loja] Sincroniza depois.', e?.code || e?.message));
}

export function startStoreTutorial(api, opts = {}) {
  const T = window.VeconiTutorialManager;
  if (!T || T.isOpen()) return false;
  const uid = window.FirebaseSession?.user?.uid || '', real = api.context();
  const can = p => real.owner || !window.TeamAccess?.has || window.TeamAccess.has(p);
  const owner = real.owner === true, orders = can('sales.viewAll'), cancel = can('sales.cancel');
  let alive = true, stage = '', layout = null, starId = '', upBefore = -1;
  const live = () => { if (!alive) throw Error('tutorial encerrado'); };
  const until = async (fn, ms = 5000) => { const t = Date.now(); while (alive && Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(60); } return null; };

  /* ---------- Loja de demonstração ---------- */
  const base = () => ({ M: api.M, businessId: real.businessId, spaceId: real.spaceId });
  async function toNew() {
    live(); if (stage === 'new') return;
    api.enter(demoStore({ ...base(), stage: 'new' })); stage = 'new';
    await until(() => $('#store-v2 .lo-create, #store-v2 [data-store-wizard]'));
  }
  async function toStore() {
    live(); if (stage === 'store') return;
    if (!layout) {
      await toNew();
      const W = await import('./store-wizard.js?v=loja2'); live();
      layout = W.plan(DEMO.structure, api.newStoreData({ name: DEMO.name, phone: DEMO.phone, all: true })).layout;
    }
    live(); api.enter(demoStore({ ...base(), stage: 'store', layout: structuredClone(layout) })); stage = 'store';
    await until(() => $('#store-v2 .lo-head'));
  }
  async function view(v) { await toStore(); live(); api.view(v); await sleep(60); }
  async function wizardAt(step) {
    await toNew(); live();
    if (!$('#store-v2 .wz')) { api.wizard({ name: DEMO.name, slug: DEMO.slug, phone: DEMO.phone, all: true }); await until(() => $('#store-v2 .wz-models')); }
    if (step === 'previa' && !$('#store-v2 .wz-pv-bar')) { $('#store-v2 [data-wz="go"][data-v="previa"]')?.click(); await until(() => $('#store-v2 .wz-pv-bar')); }
    if (step === 'escolha' && !$('#store-v2 .wz-models')) { $('#store-v2 [data-wz="go"][data-v="escolha"]')?.click(); await until(() => $('#store-v2 .wz-models')); }
  }
  // Studio: no celular o editor mostra uma área por vez (Rápido, Estrutura, Prévia, Ajustes); no computador, tudo junto.
  const panes = () => { const n = $('#store-v2 .se-nav'); return !!n && getComputedStyle(n).display !== 'none'; };
  async function editor() { await view('layout'); await until(() => $('#store-v2 .se [data-se-region="tree"]')); await sleep(120); }
  async function pane(p) { if (!panes()) return; const b = $(`#store-v2 .se-nav [data-se="pane"][data-v="${p}"]`); if (b && b.getAttribute('aria-pressed') !== 'true') { b.click(); await sleep(120); } }
  async function drawer(kind) {
    const openBtn = $('#store-v2 .se-q-btn[aria-expanded="true"]');
    if (openBtn && openBtn.dataset.v !== kind) { $('#store-v2 [data-se="drawer-close"]')?.click(); await sleep(80); }
    if (!kind || !panes()) return;
    await pane('quick');
    const tile = () => $(`#store-v2 .se-q-btn[data-v="${kind}"]`);
    // A tela pode ter sido refeita com a gaveta marcada como aberta, mas fechada: fecha e abre de novo.
    if (tile()?.getAttribute('aria-expanded') === 'true' && !drawerEl()) { tile().click(); await sleep(60); }
    if (tile() && tile().getAttribute('aria-expanded') !== 'true') tile().click();
    await until(() => $('#store-v2 .se-drawer.is-open')); await sleep(reduce() ? 40 : 280);
  }
  const drawerEl = () => $('#store-v2 .se-drawer.is-open');
  const sections = () => api.state().draft?.presentation?.storefrontLayout?.sections || [];
  const rowIn = id => { const scope = panes() ? drawerEl() : $('#store-v2 .se-tree'); return scope?.querySelector(`.se-row[data-id="${CSS.escape(id)}"]`) || null; };
  const nameOf = id => rowIn(id)?.querySelector('.se-row-name')?.textContent?.trim() || '';
  async function sectionsList() { await editor(); if (panes()) await drawer('sections'); else await drawer(''); }
  // Capítulo 8 aberto direto (ou depois de retomar): faz uma mudança na demonstração para haver o que desfazer e o rascunho aparecer.
  async function draftChange() {
    const undo = $('#store-v2 [data-tour="undo"]'); if (undo && !undo.disabled) return;
    await sectionsList(); const s = pickSection('collection', 's-c-bebidas'), row = s && rowIn(s.id);
    row?.querySelector('[data-se="hide"]')?.click(); await sleep(150);
  }
  const pickSection = (type, prefer) => sections().find(s => s.id === prefer) || [...sections()].reverse().find(s => s.type === type) || sections()[sections().length - 1];

  /* ---------- Demonstrações (a tela da própria VECONI faz o toque) ---------- */
  async function typeInto(sel, text) {
    const el = $(sel); if (!el) return;
    el.value = '';
    if (reduce()) { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); return; }
    for (const ch of text) { if (!alive) return; el.value += ch; el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(45); }
  }
  async function flipDevice(sel) {
    const other = $(`${sel} [aria-checked="false"], ${sel} [aria-pressed="false"]`), first = $(`${sel} [aria-checked="true"], ${sel} [aria-pressed="true"]`);
    other?.click(); await sleep(reduce() ? 600 : 1400); first?.click();
  }
  function ordersPanel(open) {
    $('#store-v2 [data-demo-orders]')?.remove();
    const host = $('#store-v2 [data-region="main"]'); if (!host) return;
    const total = o => o.items.reduce((s, [, q, p]) => s + q * p, 0), esc = api.esc;
    host.insertAdjacentHTML('afterbegin', `<section class="lo-panel lo-demo-orders" data-demo-orders aria-labelledby="lo-demo-orders-t"><header class="lo-panel-head"><div><h2 id="lo-demo-orders-t">Pedidos da loja</h2><p>Na sua conta, os pedidos ficam em Pedidos, no menu do app.</p></div></header>
      <ul class="lo-demo-list" data-tour="orders-list">${ORDERS.map((o, i) => `<li class="lo-demo-order${open && i === 0 ? ' is-open' : ''}"><div class="lo-demo-row"><b>#${esc(o.code)} · ${esc(o.who)}</b><span class="lo-demo-st" data-st="${esc(o.status)}">${esc(o.status)}</span></div><small>${esc(o.when)} · ${esc(o.mode)} · ${money(total(o))}</small>
        ${open && i === 0 ? `<ul class="lo-demo-items">${o.items.map(([n, q, p]) => `<li><span>${q} × ${esc(n)}</span><b>${money(q * p)}</b></li>`).join('')}</ul>
        <div class="lo-demo-acts" data-tour="order-actions"><button type="button" class="lo-btn lo-btn-primary" disabled>Confirmar pedido</button>${cancel ? '<button type="button" class="lo-btn lo-btn-quiet" disabled>Cancelar</button>' : ''}<p class="lo-note">Na demonstração, nenhum pedido é criado ou alterado.</p></div>` : ''}</li>`).join('')}</ul></section>`);
  }

  /* ---------- Roteiro ---------- */
  const lookOnly = ch => !owner && OWNER_ONLY.has(ch);
  const ONLY = 'Só para ver: quem faz é o proprietário.';
  const steps = [];
  const chapter = (ch, list) => list.filter(Boolean).forEach((s, i, all) => steps.push({ ...s, ch, chapter: `Capítulo ${ch} · ${CHAPTERS[ch - 1][0]}`, of: [i + 1, all.length], note: s.note || (lookOnly(ch) ? ONLY : undefined), tryIt: lookOnly(ch) ? undefined : s.tryIt, last: i === all.length - 1 }));

  chapter(1, [
    { id: 'c1-nome', enter: toNew, target: 'store-create-name', title: 'O nome e o link da loja', description: 'É o nome que o cliente vê. O endereço da loja nasce dele e dá para trocar depois.', demo: () => typeInto('#lo-createName', DEMO.name), demoText: 'A VECONI preencheu por você' },
    { id: 'c1-whatsapp', enter: toNew, target: 'store-create-whatsapp', title: 'O WhatsApp recebe os pedidos', description: 'O cliente monta o pedido na loja e envia para este número. Sem ele, o cliente só consegue olhar.', note: lookOnly(1) ? undefined : 'Na demonstração, o número é fictício.', demo: () => typeInto('#lo-createPhone', DEMO.phone), demoText: 'A VECONI preencheu por você' },
    { id: 'c1-produtos', enter: toNew, target: 'store-create-products', title: 'Comece com todos os produtos', description: 'A loja já nasce com os produtos deste Espaço. Você tira o que quiser depois, sem mudar o cadastro.' },
  ]);
  chapter(2, [
    { id: 'c2-estruturas', enter: () => wizardAt('escolha'), target: 'structure-cards', title: 'Três jeitos de organizar a loja', description: 'Essencial é um catálogo direto. Shopping traz banners, departamentos e destaques. Vitrine valoriza a marca, com imagens grandes e coleções.' },
    { id: 'c2-ampliar', enter: () => wizardAt('escolha'), target: 'structure-zoom', title: 'Veja o exemplo maior', description: 'Ampliar mostra cada estrutura no computador e no celular, com uma marca fictícia.', autoDemo: false, demoText: 'A VECONI abre e fecha por você', demoLabel: 'Ampliar',
      demo: async () => { $('#store-v2 [data-tour="structure-zoom"]')?.click(); const d = await until(() => $('dialog.wz-viewer[open]'), 2000); await sleep(reduce() ? 1200 : 2400); if (d?.open) d.querySelector('[data-v="close"]')?.click(); } },
    { id: 'c2-previa', enter: () => wizardAt('previa'), target: 'structure-preview', title: 'Prévia com os seus produtos', description: 'Antes de escolher, você vê a loja montada com os seus produtos e fotos, no celular e no computador. Nada é salvo até você confirmar.', demo: () => flipDevice('#store-v2 .wz-pv-bar'), demoText: 'A VECONI trocou o aparelho por você' },
  ]);
  chapter(3, [
    { id: 'c3-aba', enter: () => view('home'), target: 'store-products-tab', title: 'Os produtos da loja', description: 'Aqui você escolhe quais produtos aparecem e em que ordem. O cadastro de produtos continua igual.', demo: async () => { $('#store-v2 [data-tour="store-products-tab"]')?.click(); await until(() => $('#store-v2 .lo-pcard')); }, demoText: 'A VECONI abriu a aba por você' },
    { id: 'c3-estrela', enter: async () => { await view('products'); await until(() => $('#store-v2 .lo-star')); starId = $('#store-v2 .lo-star[aria-pressed="false"]')?.dataset.id || $('#store-v2 .lo-star')?.dataset.id || ''; },
      target: () => tag($(`#store-v2 .lo-star[data-id="${CSS.escape(starId)}"]`), 'product-star'),
      title: () => owner ? 'Sua vez: destaque um produto' : 'A estrela leva aos destaques',
      description: () => `${owner ? 'Toque na estrela' : 'A estrela'} de “${api.index()?.byId.get(starId)?.name || 'um produto'}”. ${owner ? 'Ele' : 'O produto'} passa a aparecer nos destaques da loja.`,
      // Destacar também é alteração da loja: só o proprietário faz (o servidor recusa os demais).
      tryIt: owner ? { check: () => api.featured(starId), done: 'Pronto: o produto foi para os destaques.' } : undefined,
      demo: () => { if (!api.featured(starId)) $(`#store-v2 .lo-star[data-id="${CSS.escape(starId)}"]`)?.click(); } },
    { id: 'c3-foto', enter: () => view('products'), target: () => tag($$('#store-v2 .lo-pcard-media').find(shown), 'product-photo'), title: 'Fotos do celular servem', description: 'A VECONI enquadra cada foto no formato da loja, sem mexer no cadastro. Produto sem foto aparece com as iniciais até você enviar uma.' },
    { id: 'c3-categorias', enter: async () => { await view('products'); api.sheet('organize'); await until(() => $('[data-tour="store-categories"]')); }, leave: () => api.closeSheet(),
      target: 'store-categories', title: 'Categorias viram o menu', description: 'As categorias do cadastro viram o menu e os departamentos da loja. A primeira da lista aparece primeiro.',
      demo: () => { $$('[data-tour="store-categories"] [data-act="move"][data-dir="-1"]:not([disabled])')[0]?.click(); }, demoText: 'A VECONI subiu uma categoria por você' },
  ]);
  chapter(4, [
    { id: 'c4-modo', enter: async () => { await editor(); await drawer(''); await pane('quick'); }, target: () => panes() ? 'mode' : 'editor-tree', title: 'O Studio',
      description: () => panes() ? 'No celular, Rápido reúne os ajustes mais usados. Estrutura, Prévia e Ajustes completos ficam nas abas de baixo.' : 'No computador, a lista de seções, a prévia e os ajustes ficam lado a lado. No celular, o modo Rápido reúne os ajustes mais usados.' },
    { id: 'c4-secoes', enter: sectionsList, target: () => panes() ? tag(drawerEl(), 'sections-list') : 'editor-tree', title: 'A ordem da lista é a ordem da loja', description: 'Cada linha é uma seção da página. Toque no nome para todos os ajustes daquela seção.' },
    { id: 'c4-ocultar', enter: sectionsList, target: () => tag(rowIn(pickSection('collection', 's-c-bebidas')?.id || '')?.querySelector('[data-se="hide"]'), 'eye-section'), title: 'Esconda sem apagar',
      description: () => `O olho tira a seção da loja e guarda tudo no rascunho. Veja: “${nameOf(pickSection('collection', 's-c-bebidas')?.id || '') || 'a seção'}” saiu da prévia.`,
      demo: () => { const s = pickSection('collection', 's-c-bebidas'), row = s && rowIn(s.id); if (row && !row.classList.contains('is-hidden')) row.querySelector('[data-se="hide"]')?.click(); }, demoText: 'A VECONI tocou no olho por você' },
    { id: 'c4-subir', enter: async () => { await sectionsList(); upBefore = sections().findIndex(s => s.id === pickSection('collection', 's-c-docinhos')?.id); },
      // No computador o recorte fica na linha inteira. As setas só aparecem com o mouse na linha: neste passo as duas ficam à mostra,
      // para a pessoa achar onde tocar e para nada mudar de lugar quando o mouse chega.
      target: () => { const row = rowIn(pickSection('collection', 's-c-docinhos')?.id || ''), up = row?.querySelector('[data-se="up"]'); if (panes()) return tag(shown(up) ? up : row, 'up-section'); row?.querySelectorAll('.se-move').forEach(b => { b.style.display = 'grid'; }); return tag(row, 'up-section'); },
      title: () => `${owner ? 'Sua vez: suba' : 'Para subir'} “${nameOf(pickSection('collection', 's-c-docinhos')?.id || '') || 'a seção'}” uma posição`,
      description: 'Toque na seta para cima ao lado da seção. A prévia muda na hora.', note: () => lookOnly(4) ? ONLY : 'É uma loja de demonstração: nada é salvo.',
      tryIt: { check: () => sections().findIndex(s => s.id === pickSection('collection', 's-c-docinhos')?.id) < upBefore, done: 'Isso. A seção subiu e a prévia já mostra a nova ordem.' },
      demo: () => rowIn(pickSection('collection', 's-c-docinhos')?.id || '')?.querySelector('[data-se="up"]:not([disabled])')?.click() },
    { id: 'c4-cartoes', enter: async () => { await editor(); if (panes()) await drawer('cards'); }, target: () => panes() ? tag(drawerEl(), 'tile-cartoes') : 'store-design-tab', title: 'Cartões e cores valem para a loja toda',
      description: () => `Formato da foto, tamanho dos cartões, cores e fontes. O contraste é conferido sozinho, para o texto continuar legível.${panes() ? '' : ' No computador, esses ajustes ficam em Aparência.'}`,
      demo: () => { if (panes()) $('#store-v2 .se-drawer [data-ts="set"][data-path="card.ratio"][aria-checked="false"]')?.click(); }, demoText: 'A VECONI trocou o formato da foto' },
  ]);
  chapter(5, [
    { id: 'c5-abertura', enter: async () => { await editor(); if (panes()) await drawer('opening'); }, target: () => panes() ? tag(drawerEl(), 'tile-abertura') : tag($('#store-v2 .se-tree .se-row[data-id="s-banners"]') || $('#store-v2 .se-tree .se-row'), 'tile-abertura'),
      title: 'A abertura da loja', description: 'Os banners e a faixa de aviso do topo. Sem banner próprio, a VECONI monta a abertura com os seus produtos e fotos.' },
    { id: 'c5-colecoes', enter: async () => { await editor(); if (panes()) await drawer('cats'); }, target: () => panes() ? tag(drawerEl(), 'collections') : tag($('#store-v2 .se-tree [data-se="cols"]'), 'collections'),
      title: 'Departamentos e coleções', description: 'Cada categoria vira um departamento com os seus produtos. Em Categorias da loja você muda nome, ícone e texto. Na estrutura Vitrine, você escolhe até 3 coleções em destaque.' },
    { id: 'c5-aparelhos', enter: async () => { await editor(); if (panes()) await drawer('devices'); else { const s = pickSection('collection', 's-c-bolos'); $(`#store-v2 .se-tree .se-row[data-id="${CSS.escape(s?.id || '')}"] [data-se="select"]`)?.click(); await sleep(200); } },
      target: () => panes() ? tag(drawerEl(), 'devices') : tag($$('#store-v2 .se-insp .se-group').find(g => /Celular e computador/.test(g.querySelector('summary')?.textContent || '')) || $('#store-v2 .se-insp'), 'devices'),
      title: 'Celular e computador', description: 'Cada seção pode aparecer nos dois, só no celular ou só no computador. Assim a loja fica enxuta na tela pequena.' },
  ]);
  chapter(6, [
    { id: 'c6-previa', enter: async () => { await editor(); await drawer(''); await pane('preview'); }, target: () => shown($('#store-v2 [data-tour="preview"]')) ? 'preview' : tag($('#store-v2 .se-nav [data-v="preview"]'), 'preview-tab'),
      title: 'A prévia mostra o rascunho', description: 'Veja a loja no celular e no computador antes de publicar. Mexer na prévia não muda a loja.',
      // No celular a prévia ocupa a tela toda e não tem troca de aparelho: lá o passo só mostra onde ela fica.
      ...(innerWidth >= 768 ? { demo: () => flipDevice('#store-v2 [data-tour="preview"]'), demoText: 'A VECONI trocou o aparelho por você' } : {}) },
    { id: 'c6-publicar', enter: async () => { await editor(); await drawer(''); }, target: () => shown($('#store-v2 [data-tour="editor-publish"]')) ? 'editor-publish' : 'publish', title: 'A loja só muda quando você publica', description: 'Tudo o que você ajusta fica no rascunho. Publicar abre uma conferência com o que vai mudar e só então a loja do cliente é atualizada.',
      note: () => owner ? 'Na demonstração, publicar fica desligado.' : 'Na demonstração, publicar fica desligado. Na sua conta, publicar é com o proprietário.' },
    { id: 'c6-pausar', enter: async () => { await view('home'); const d = await until(() => $('#store-v2 details.lo-more')); if (d) d.open = true; await until(() => $('[data-tour="pause-store"]')); }, target: 'pause-store', title: 'Pausar quando precisar', description: 'O link continua existindo, mas mostra que a loja está indisponível. Produtos e configurações ficam guardados para quando você retomar.' },
  ]);
  chapter(7, [
    { id: 'c7-compartilhar', enter: async () => { await view('home'); api.sheet('share'); await until(() => $('[data-tour="store-share"]')); }, leave: () => api.closeSheet(), target: 'store-share', title: 'Envie o link da loja', description: 'Copie o link ou envie pelo WhatsApp com uma mensagem pronta. Vale pôr na bio do Instagram e no status.', note: 'Na demonstração, o link é fictício.' },
    { id: 'c7-atendimento', enter: async () => { await view('design'); await until(() => $('[data-tour="store-settings"]')); }, target: 'store-settings', title: 'Atendimento e pagamentos', description: 'Retirada, entrega, formas de pagamento e o WhatsApp que recebe os pedidos ficam aqui e valem para a loja inteira.' },
    orders && { id: 'c7-pedidos', enter: async () => { await view('home'); ordersPanel(false); }, leave: () => $('#store-v2 [data-demo-orders]')?.remove(), target: 'orders-list', title: 'Os pedidos chegam aqui', description: 'Cada pedido da loja aparece em Pedidos, no menu do app, e também chega pelo WhatsApp.', note: 'Pedidos fictícios, só para ver.',
      demo: () => ordersPanel(true), demoText: 'A VECONI abriu um pedido por você' },
    orders && { id: 'c7-acoes', enter: async () => { await view('home'); ordersPanel(true); }, leave: () => $('#store-v2 [data-demo-orders]')?.remove(), target: 'order-actions', title: cancel ? 'Confirmar ou cancelar é com você' : 'Confirme os pedidos',
      description: cancel ? 'Confirme quando aceitar o pedido. Se cancelar, a reserva de estoque volta para o produto.' : 'Confirme quando aceitar o pedido. Cancelar fica com quem tem essa permissão na equipe.', note: 'Na demonstração, nenhum pedido é criado ou alterado.' },
  ]);
  chapter(8, [
    { id: 'c8-desfazer', enter: async () => { await editor(); await draftChange(); await drawer(''); }, target: 'undo', title: 'Desfazer e versões anteriores', description: 'Desfazer volta a última mudança feita no Studio. Ao trocar de estrutura, a VECONI guarda a versão anterior em Aparência › Versões anteriores.',
      demo: () => { const b = $('#store-v2 [data-tour="undo"]'); if (b && !b.disabled) b.click(); }, demoText: 'A VECONI desfez a última mudança' },
    { id: 'c8-rascunho', enter: async () => { await editor(); await drawer(''); }, target: 'demo-chip', title: 'Mudou depois de publicar?', description: 'A mudança fica no rascunho e a loja continua com a versão publicada até você publicar de novo. Seus clientes nunca veem uma loja pela metade.' },
  ]);

  const firstOf = ch => steps.findIndex(s => s.ch === ch);
  const progress = () => progressOf(uid);
  const resumeIndex = () => { const p = progress(), i = steps.findIndex(s => s.id === p.step); return i >= 0 ? i + 2 : -1; };
  function chaptersHtml() {
    const p = progress(), now = p.chapter || 0, esc = api.esc, check = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return `<ol class="tour-chapters">${CHAPTERS.map(([t, s, d], i) => {
      const n = i + 1, done = p.seen.includes(n), cur = n === now && !done, at = firstOf(n) + 2;
      const sub = lookOnly(n) ? 'Só para ver: quem faz é o proprietário' : cur && p.step ? `Parou no passo ${(steps.find(x => x.id === p.step)?.of || [1])[0]} de ${(steps.find(x => x.id === p.step)?.of || [0, 1])[1]}` : s;
      return `<li class="${done ? 'done' : ''}${cur ? ' now' : ''}${lookOnly(n) ? ' lock' : ''}"><button type="button" data-tour-goto="${at}" aria-label="Capítulo ${n}: ${esc(t)}${done ? ', visto' : ''}"><span class="n">${done ? check : n}</span><span><b>${esc(t)}</b><small>${esc(sub)}</small></span><span class="t">${esc(d)}</span></button></li>`;
    }).join('')}</ol>`;
  }
  const resumeLabel = () => { const p = progress(); return p.chapter ? `Continuar capítulo ${p.chapter}` : 'Começar'; };
  const opening = {
    id: 'abertura', kind: 'welcome', enter: () => toStore().catch(() => {}), progress: 'Novidade na Loja Online',
    title: () => resumeIndex() > 0 ? 'Continue de onde parou' : 'Conheça a nova Loja Online',
    description: () => resumeIndex() > 0 ? `Você parou no capítulo ${progress().chapter}, ${CHAPTERS[(progress().chapter || 1) - 1][0]}. Tudo continua numa loja de demonstração.` : 'Em 8 capítulos curtos você vê como criar, personalizar, publicar e cuidar dos pedidos. Tudo numa loja de demonstração.',
    note: 'Cerca de 8 minutos. Pode parar quando quiser: a VECONI continua de onde você parou.',
    actions: () => resumeIndex() > 0 ? [['Ver capítulos', 'chapters'], ['Do início', 'restart'], ['Continuar de onde parei', 'resume', true]] : [['Ver capítulos', 'chapters'], ['Começar', 'restart', true]],
    handlers: { chapters: () => T.goto(1), restart: () => T.goto(2), resume: () => T.goto(Math.max(2, resumeIndex())) },
  };
  const list = {
    id: 'capitulos', wide: true, enter: () => toStore().catch(() => {}), progress: () => `Tutorial da Loja Online · ${progress().seen.length} de ${TOTAL}`, title: 'Capítulos',
    description: () => owner ? 'Toque em um capítulo para ir direto a ele.' : 'Você vê como tudo funciona. Criar, publicar e mudar a página da loja é com o proprietário.',
    html: () => chaptersHtml(),
    actions: () => [['Continuar depois', 'skip'], [resumeLabel(), 'go', true]],
    handlers: { go: () => T.goto(resumeIndex() > 0 ? resumeIndex() : 2) },
  };
  const done = { id: 'fim', kind: 'complete', progress: 'Tudo pronto', title: 'Você concluiu o tutorial da Loja Online', description: 'Para rever um capítulo, vá em Configurações › Ajuda e tutoriais.', note: 'A loja de demonstração some agora. A sua loja não foi alterada.', actions: [['Voltar para a minha loja', 'close', true]] };
  const all = [opening, list, ...steps, done];

  function end() { alive = false; try { api.exit(); } catch (e) { console.warn('[Tutorial da loja]', e?.message); } }
  T.register({
    id: ID, version: VERSION, banner: api.DEMO_TEXT, steps: all, margins: { top: 64, bottom: innerWidth < 768 ? 110 : 24 },
    onStep: (index, step) => {
      if (!step.ch) return;
      const p = progress(), seen = new Set(p.seen); if (step.last) seen.add(step.ch);
      saveProgress(uid, { chapter: step.ch, step: step.id, seen: [...seen].sort((a, b) => a - b) });
    },
    onComplete: () => { saveProgress(uid, { chapter: TOTAL, step: '', seen: CHAPTERS.map((_, i) => i + 1) }); markDone(uid); },
    onPause: end,
    onClose: end,
  });
  let at = 0;
  if (opts.chapters) at = 1;
  else if (opts.at) { const i = all.findIndex(s => s.id === opts.at); if (i > 1) at = i; }
  return T.open(ID, { at });
}
