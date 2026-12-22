// VECONI Loja Online 2.0 — assistente de criação da loja e troca de estrutura (especificação, seções 5 e 6).
// Carregado só quando o lojista cria a loja ou abre "Trocar estrutura". Monta a loja em memória com os dados do
// cadastro (produtos, categorias, fotos, cores e textos) e mostra a prévia real; nada é gravado até a confirmação.
// Não cria preço, promoção, avaliação nem texto comercial: a geração usa só o que a loja já tem.
import '../../functions/src/shared/storefront-theme.js?v=24230-studio';

const T = window.StorefrontTheme;
const SB = () => window.StoreBanners;
(function loadCss() {
  if (document.querySelector('link[data-store-wizard]')) return;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('../../css/store-wizard.css?v=loja2', import.meta.url).href; link.dataset.storeWizard = '1';
  document.head.appendChild(link);
})();

/* ---------- As três estruturas ---------- */
// Imagens: referências aprovadas, com marca fictícia (assets/loja-estruturas). Miniatura ao abrir; as grandes só em "Ampliar".
const KINDS = {
  direto: { file: 'essencial', desc: 'Catálogo direto: busca, categorias, filtro e ordenação numa grade única. Compra rápida em cada produto.', good: ['Muitos produtos parecidos', 'Clientes que já sabem o que querem', 'Lojas com poucas fotos'], size: [720, 384] },
  shopping: { file: 'shopping', desc: 'Como os grandes sites: banners em carrossel, categorias com foto, mais vendidos e uma vitrine por departamento.', good: ['Várias categorias', 'Catálogos médios e grandes', 'Quem faz campanhas'], size: [720, 458] },
  marca: { file: 'vitrine', desc: 'Loja de marca: abertura com foto grande, coleções em destaque, seleção da loja e a sua história.', good: ['Boas fotos dos produtos', 'Identidade de marca forte', 'Catálogos pequenos e médios'], size: [720, 463] }
};
const BIG = { computador: { essencial: [1200, 862], shopping: [1072, 974], vitrine: [1147, 977] }, celular: { essencial: [394, 871], shopping: [394, 974], vitrine: [341, 977] } };
const IDS = Object.keys(KINDS);
const nameOf = id => T.info(id)?.name || 'Loja';
// Modelos anteriores têm nomes parecidos com os novos (o Essencial antigo, por exemplo): ficam marcados.
const label = id => T.isV2(id) ? nameOf(id) : `${nameOf(id)} (modelo anterior)`;
const shot = (id, kind) => new URL(`../../assets/loja-estruturas/${KINDS[id].file}-${kind}.webp`, import.meta.url).href;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const SVG = {
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  zoom: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M11 8.5v5M8.5 11h5"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>'
};

/* ---------- Geração (mesma conta do Studio) ---------- */
// data: { items, categories, settings, brand, banners } do painel. base: layout atual (troca). mode: 'manter' | 'padrao'.
export function plan(id, data, { base = null, mode = 'padrao' } = {}) {
  const st = data.settings || {}, items = (data.items || []).filter(i => i && i.active !== false);
  const own = Array.isArray(data.banners) ? data.banners : [];
  const g = T.generate(id, { items, categories: data.categories || [], brand: data.brand || {}, storeName: st.publicName, welcomeText: st.welcomeText, banners: own,
    settings: { pickupEnabled: st.pickupEnabled === true, deliveryEnabled: st.deliveryEnabled === true, whatsapp: st.contactPhone || '' } });
  const picked = mode === 'manter' && base ? T.carry(base, g) : g;
  const banners = own.length ? own : (g.banners || []);
  const layout = SB().layout({ ...(base || {}), version: 2, featured: base ? base.featured !== false : true, banners, theme: picked.theme, sections: picked.sections, collections: picked.collections });
  // Mesma normalização do servidor (produtos da loja, referências e limites): o que a prévia mostra é o que será gravado.
  Object.assign(layout, T.extras(layout, { productIds: new Set(items.map(i => i.productId || i.id)) }));
  return { layout, notes: notes(id, data, items, layout) };
}
// O que a VECONI usou e o que a estrutura adaptou por falta de conteúdo: sempre verdadeiro, nunca promessa.
function notes(id, data, items, layout) {
  const st = data.settings || {}, n = items.length, photos = items.filter(i => i.productImage).length, featured = items.filter(i => i.featured).length;
  const cats = new Set(items.map(i => i.category || 'Outros')).size, secs = layout.sections || [], has = t => secs.some(s => s.type === t && !s.hidden);
  const used = [`${plural(n, 'produto', 'produtos')} e ${plural(cats, 'categoria', 'categorias')} do cadastro`];
  if (photos) used.push(`${plural(photos, 'foto', 'fotos')} dos produtos, sem alterar o cadastro`);
  used.push([st.logoUrl ? 'logo' : '', 'cor da marca', String(st.welcomeText || '').trim() ? 'texto de boas-vindas' : ''].filter(Boolean).join(', ').replace(/^./, c => c.toUpperCase()));
  if (featured) used.push(`${plural(featured, 'destaque marcado', 'destaques marcados')} com estrela`);
  const modes = [st.pickupEnabled ? 'retirada' : '', st.deliveryEnabled ? 'entrega' : ''].filter(Boolean);
  if (modes.length) used.push(`Formas de receber: ${modes.join(' e ')}`);
  const adjust = [];
  if (!n) adjust.push('A loja ainda não tem produtos. A página se completa quando você escolher os produtos.');
  else {
    if (photos / n < 0.4) adjust.push('Com poucas fotos, os produtos aparecem em lista, com nome e preço em destaque.');
    if (id === 'direto' && cats < 2) adjust.push('Com uma categoria só, a loja fica com busca e grade, sem menu de categorias.');
    if (id === 'shopping') {
      if (!has('categories')) adjust.push('Com menos de 8 produtos ou uma categoria só, o Shopping mostra destaques e a lista completa, sem departamentos.');
      if (!(layout.banners || []).length) adjust.push('Sem fotos dos produtos, o carrossel de banners fica de fora até você criar um.');
      if (featured < 2) adjust.push('Com menos de 2 destaques com estrela, a seção Destaques fica de fora.');
      if (has('bestsellers')) adjust.push('Mais vendidos só aparece com vendas reais: 3 vendas ou mais por produto nos últimos 90 dias.');
    }
    if (id === 'marca') {
      if (!(layout.banners || []).length) adjust.push(photos ? 'Sem foto de ambiente, a abertura usa as fotos dos seus produtos.' : 'Sem fotos, a abertura mostra o nome e o texto da loja.');
      if (!has('spotlights')) adjust.push('Sem fotos em duas categorias, as coleções em destaque ficam de fora.');
      if (!has('story')) adjust.push('Sem texto de boas-vindas, a seção Sobre a loja fica de fora.');
      if (!featured) adjust.push('Sem destaques com estrela, a seleção da loja mostra os primeiros produtos, com o título "Nossos produtos".');
    }
  }
  if (!String(st.contactPhone || '').trim()) adjust.push('Sem WhatsApp, o cliente vê a loja, mas ainda não consegue enviar o pedido.');
  return { used, adjust };
}

/* ---------- Peças comuns ---------- */
function cards(esc, { pick, current, rec, why }) {
  return `<div class="wz-models" role="radiogroup" aria-label="Estruturas da loja" data-tour="structure-cards">${IDS.map(id => {
    const k = KINDS[id], on = pick === id, [w, h] = k.size;
    return `<article class="wz-model${on ? ' is-on' : ''}"><button type="button" class="wz-pick" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-wz="pick" data-v="${id}" aria-label="${esc(nameOf(id))}. ${esc(k.desc)}"></button>
      <div class="wz-shot"><img src="${shot(id, 'miniatura')}" width="${w}" height="${h}" alt="" loading="lazy" decoding="async"><button type="button" class="wz-zoom" data-wz="zoom" data-v="${id}" data-tour="structure-zoom" aria-label="Ampliar o exemplo da estrutura ${esc(nameOf(id))}">${SVG.zoom}<span>Ampliar</span></button></div>
      <div class="wz-model-body"><div class="wz-model-title"><h3>${esc(nameOf(id))}</h3>${current === id ? '<span class="wz-chip is-quiet">Em uso</span>' : rec === id ? '<span class="wz-chip">Indicada para você</span>' : ''}<span class="wz-radio" aria-hidden="true">${on ? SVG.check : ''}</span></div>
      <p>${esc(k.desc)}</p>${rec === id && current !== id && why ? `<p class="wz-why">${esc(why)}</p>` : ''}<ul aria-label="Funciona bem para">${k.good.map(g => `<li>${esc(g)}</li>`).join('')}</ul></div></article>`;
  }).join('')}</div><p class="wz-note">${SVG.info}<span>As imagens são exemplos com uma marca fictícia. A sua loja usa só os seus produtos, preços e fotos.</span></p>`;
}
function why(r) {
  if (!r.products) return '';
  if (r.id === 'marca') return `A loja tem ${plural(r.products, 'produto', 'produtos')}${r.photos === r.products ? ', todos com foto' : `, ${r.photos} com foto`}.`;
  if (r.id === 'shopping') return `A loja tem ${plural(r.categories, 'categoria', 'categorias')} e ${plural(r.products, 'produto', 'produtos')}.`;
  return r.photos / r.products < 0.4 ? 'A loja tem poucas fotos: a grade única ajuda o cliente a achar pelo nome.' : `A loja tem ${plural(r.products, 'produto', 'produtos')}: busca e filtro ajudam o cliente a achar rápido.`;
}
// Setas do teclado no grupo de rádio (foco itinerante, como o padrão do sistema).
function arrows(e, root, onPick) {
  const r = e.target.closest?.('[role="radio"][data-wz="pick"]'); if (!r) return;
  const all = [...root.querySelectorAll('[role="radio"][data-wz="pick"]')], i = all.indexOf(r);
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
  e.preventDefault(); const next = all[(i + d + all.length) % all.length]; onPick(next.dataset.v, true);
}

// Prévia real (catalogo.html?preview=1), montada em memória. A loja responde "pronta" e recebe o documento.
function stage(esc, src, device, title) {
  return `<div class="lo-stage wz-stage is-${device}" data-wz-stage><div class="lo-device"><iframe class="wz-frame" src="${esc(src)}" title="${esc(title)}"></iframe></div></div>`;
}
function bindStage(root, getDoc) {
  const st = root.querySelector('[data-wz-stage]'), frame = st?.querySelector('iframe'); if (!frame) return () => {};
  const send = () => { try { frame.contentWindow?.postMessage({ type: 'veconi-store-preview', catalog: getDoc() }, location.origin); } catch { /* prévia fechada */ } };
  const onMsg = e => { if (e.origin === location.origin && e.source === frame.contentWindow && e.data?.type === 'veconi-store-preview-ready') send(); };
  addEventListener('message', onMsg); frame.addEventListener('load', send);
  const fit = () => { const w = st.clientWidth, base = st.classList.contains('is-desktop') ? 1280 : 390; if (w) st.style.setProperty('--scale', String(Math.min(1, (w - 28) / base))); };
  fit(); const ro = 'ResizeObserver' in window ? new ResizeObserver(fit) : null; ro?.observe(st);
  return Object.assign(() => { removeEventListener('message', onMsg); ro?.disconnect(); }, { send, fit });
}
const seg = (esc, name, items, cur, act) => `<div class="wz-seg" role="group" aria-label="${esc(name)}">${items.map(([v, l]) => `<button type="button" data-wz="${act}" data-v="${v}" aria-pressed="${cur === v}">${esc(l)}</button>`).join('')}</div>`;
function notesHtml(esc, n) {
  return `<section class="wz-box"><h3>O que a VECONI usou</h3><ul class="wz-list is-ok">${n.used.map(x => `<li>${SVG.check}<span>${esc(x)}</span></li>`).join('')}</ul></section>
    ${n.adjust.length ? `<section class="wz-box"><h3>Ajustes automáticos</h3><ul class="wz-list">${n.adjust.map(x => `<li>${SVG.info}<span>${esc(x)}</span></li>`).join('')}</ul></section>` : ''}
    <p class="wz-honest">Nada foi inventado. Preço riscado, promoção e avaliação só aparecem se você criar.</p>`;
}

/* ---------- Ampliar a referência ---------- */
function viewer(esc, id, { onChoose, chooseLabel } = {}) {
  const d = document.createElement('dialog'); d.className = 'wz-viewer'; d.setAttribute('aria-labelledby', 'wz-vw-t');
  let tab = innerWidth >= 768 ? 'computador' : 'celular', zoom = 1;
  const paint = () => {
    const file = KINDS[id].file, [w, h] = BIG[tab][file];
    d.innerHTML = `<header><h2 id="wz-vw-t">${esc(nameOf(id))} · exemplo</h2><button type="button" class="wz-icon" data-v="close" aria-label="Fechar">${SVG.x}</button></header>
      <div class="wz-vw-bar">${seg(esc, 'Aparelho', [['computador', 'Computador'], ['celular', 'Celular']], tab, 'tab')}</div>
      <div class="wz-vw-img" tabindex="0" aria-label="Imagem de exemplo. Arraste para mover."><img src="${shot(id, tab)}" width="${w}" height="${h}" alt="Exemplo da estrutura ${esc(nameOf(id))} no ${tab}, com uma marca fictícia" decoding="async" style="--z:${zoom};--nat:${w}px"></div>
      <footer><div class="wz-zoom-ctl"><button type="button" data-v="out" aria-label="Diminuir" ${zoom <= 1 ? 'disabled' : ''}>−</button><span aria-live="polite">${Math.round(zoom * 100)}%</span><button type="button" data-v="in" aria-label="Aumentar" ${zoom >= 2.5 ? 'disabled' : ''}>+</button></div>
      <p>Exemplo com uma marca fictícia. A sua loja usa só os seus produtos, preços e fotos.</p>${onChoose ? `<button type="button" class="lo-btn lo-btn-primary" data-v="choose">${esc(chooseLabel || `Escolher ${nameOf(id)}`)}</button>` : ''}</footer>`;
  };
  paint();
  d.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const v = b.dataset.v;
    if (b.dataset.wz === 'tab') { tab = v; zoom = 1; paint(); d.querySelector(`[data-wz="tab"][data-v="${v}"]`)?.focus(); return; }
    if (v === 'close') { d.close(); return; }
    if (v === 'in' || v === 'out') { zoom = Math.min(2.5, Math.max(1, zoom + (v === 'in' ? 0.25 : -0.25))); d.querySelector('.wz-vw-img img').style.setProperty('--z', String(zoom)); d.querySelector('[aria-live]').textContent = Math.round(zoom * 100) + '%'; d.querySelector('[data-v="out"]').disabled = zoom <= 1; d.querySelector('[data-v="in"]').disabled = zoom >= 2.5; return; }
    if (v === 'choose') { d.close(); onChoose?.(id); }
  });
  // Arrastar para mover (mouse e caneta; no toque a rolagem nativa já faz isso).
  let drag = null;
  d.addEventListener('pointerdown', e => { const box = e.target.closest('.wz-vw-img'); if (!box || e.pointerType === 'touch') return; drag = { box, x: e.clientX, y: e.clientY, l: box.scrollLeft, t: box.scrollTop }; box.setPointerCapture(e.pointerId); box.classList.add('is-drag'); });
  d.addEventListener('pointermove', e => { if (!drag) return; drag.box.scrollLeft = drag.l - (e.clientX - drag.x); drag.box.scrollTop = drag.t - (e.clientY - drag.y); });
  const stop = () => { drag?.box.classList.remove('is-drag'); drag = null; };
  d.addEventListener('pointerup', stop); d.addEventListener('pointercancel', stop);
  d.addEventListener('close', () => d.remove());
  document.body.appendChild(d); d.showModal();
  return d;
}

/* ---------- Criação: passos 2 a 4 (o passo 1 é o formulário do painel) ---------- */
// api: { esc, toast, ui, data(), previewSrc(), previewDoc(layout), create(layout, id) → Promise, done(action), back() }
// ui (opcional) guarda o passo: se o painel redesenhar, o assistente volta onde estava.
export function mountCreator(el, api) {
  const { esc } = api, data = api.data(), r = T.recommend({ items: data.items });
  const ui = api.ui || {};
  if (!ui.step) Object.assign(ui, { step: 'escolha', pick: r.products ? r.id : 'direto', device: innerWidth >= 1024 ? 'desktop' : 'phone', plan: null, result: null, busy: false, built: 0 });
  let unbind = () => {};
  const head = (n, kicker, title, text) => `<div class="wz-progress" aria-hidden="true">${[1, 2, 3, 4].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>
    <div class="wz-head"><span class="wz-step">Passo ${n} de 4 · ${esc(kicker)}</span><h2 id="wz-title" tabindex="-1">${esc(title)}</h2>${text ? `<p>${text}</p>` : ''}</div>`;
  const plan_ = () => (ui.plan?.id === ui.pick ? ui.plan : (ui.plan = { id: ui.pick, ...plan(ui.pick, data) }));
  function html() {
    if (ui.step === 'escolha') return `${head(2, 'Estrutura da loja', 'Como a sua loja vai se organizar?', 'As três usam os seus produtos, fotos, categorias e cores. Você vê a prévia antes de escolher e pode trocar depois.')}
      ${cards(esc, { pick: ui.pick, rec: r.products ? r.id : '', why: why(r) })}
      <footer class="wz-foot"><button type="button" class="lo-btn lo-btn-quiet" data-wz="back">${SVG.left}<span>Voltar</span></button><button type="button" class="lo-btn lo-btn-primary" data-wz="go" data-v="previa"><span>Ver prévia com meus produtos</span>${SVG.right}</button></footer>`;
    if (ui.step === 'previa') {
      const p = plan_();
      return `${head(3, 'Prévia', `Sua loja na estrutura ${nameOf(ui.pick)}`, 'Ainda não foi salvo nada. Confira no celular e no computador.')}
        <div class="wz-pv"><div><div class="wz-pv-bar" data-tour="structure-preview">${seg(esc, 'Aparelho', [['phone', 'Celular'], ['desktop', 'Computador']], ui.device, 'device')}</div>${stage(esc, api.previewSrc(), ui.device, `Prévia da loja na estrutura ${nameOf(ui.pick)}`)}</div>
        <aside class="wz-side">${notesHtml(esc, p.notes)}</aside></div>
        <footer class="wz-foot"><button type="button" class="lo-btn lo-btn-quiet" data-wz="go" data-v="escolha">${SVG.left}<span>Voltar</span></button><button type="button" class="lo-btn lo-btn-primary" data-wz="create">${SVG.check}<span>Usar a ${esc(nameOf(ui.pick))}</span></button></footer>`;
    }
    if (ui.step === 'montando') return `${head(4, 'Montando', `Montando a loja na estrutura ${nameOf(ui.pick)}`, '')}
      <ol class="wz-build" role="status" aria-live="polite">${build()}</ol>`;
    const res = ui.result || {};
    return `${head(4, 'Pronto', `A ${res.name || 'loja'} está montada`, `Estrutura ${esc(nameOf(ui.pick))}, com ${plural(res.products || 0, 'produto', 'produtos')}. <b>Ninguém vê a loja até você publicar.</b>`)}
      <ul class="wz-list is-ok wz-done-list">${[`Nome${res.phone ? ', endereço e WhatsApp' : ' e endereço'} configurados`, `${plural(res.products || 0, 'produto', 'produtos')} e ${plural(res.categories || 0, 'categoria', 'categorias')}`].map(x => `<li>${SVG.check}<span>${esc(x)}</span></li>`).join('')}
      ${res.phone ? '' : `<li class="is-todo">${SVG.info}<span>Falta o WhatsApp que recebe os pedidos. Sem ele, o cliente vê a loja, mas não envia o pedido.</span></li>`}
      <li class="is-todo">${SVG.info}<span>Pedidos com reserva de estoque estão desligados. Os pedidos chegam pelo WhatsApp. Você liga em Visão geral, quando quiser.</span></li></ul>
      <div class="wz-actions"><button type="button" class="lo-btn lo-btn-primary" data-wz="done" data-v="publish">Revisar e publicar</button><button type="button" class="lo-btn lo-btn-quiet" data-wz="done" data-v="studio">Personalizar no Studio</button><button type="button" class="lo-btn lo-btn-quiet" data-wz="done" data-v="preview">Ver como cliente</button></div>`;
  }
  function build() { return ['Identidade da loja', 'Categorias', 'Produtos', 'Página inicial', 'Fotos'].map((t, i) => `<li class="${i < ui.built ? 'is-done' : i === ui.built ? 'is-now' : ''}">${i < ui.built ? SVG.check : '<span class="wz-spin" aria-hidden="true"></span>'}<b>${t}</b></li>`).join(''); }
  function paint(focus = true) {
    unbind(); el.innerHTML = `<section class="lo-panel wz" aria-labelledby="wz-title">${html()}</section>`;
    if (ui.step === 'previa') unbind = bindStage(el, () => api.previewDoc(plan_().layout));
    if (focus) el.querySelector(ui.step === 'escolha' ? '[role="radio"][aria-checked="true"]' : '#wz-title')?.focus({ preventScroll: false });
  }
  function pickTo(id, focus) {
    ui.pick = id;
    el.querySelectorAll('.wz-model').forEach(m => { const b = m.querySelector('[data-wz="pick"]'), on = b.dataset.v === id; m.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; m.querySelector('.wz-radio').innerHTML = on ? SVG.check : ''; if (on && focus) b.focus(); });
  }
  async function create() {
    if (ui.busy) return; ui.busy = true; ui.step = 'montando'; ui.built = 0; paint();
    const p = plan_(), step = () => { const list = el.querySelector('.wz-build'); if (list) list.innerHTML = build(); }, tick = setInterval(() => { if (ui.built < 4) { ui.built++; step(); } }, 320);
    try {
      ui.result = await api.create(p.layout, ui.pick);
      clearInterval(tick); ui.built = 5; step();
      await new Promise(res => setTimeout(res, 260));
      ui.step = 'pronto'; paint();
    } catch (e) {
      clearInterval(tick); ui.step = 'previa'; paint();
      if (e?.handled !== true) api.toast(e?.message || 'Não foi possível criar a loja. Tente de novo.', true);
    } finally { ui.busy = false; }
  }
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-wz]'); if (!b || !el.contains(b) || b.disabled) return;
    const a = b.dataset.wz, v = b.dataset.v;
    if (a === 'pick') pickTo(v);
    else if (a === 'zoom') viewer(esc, v, { onChoose: id => { pickTo(id, true); }, chooseLabel: `Escolher ${nameOf(v)}` });
    else if (a === 'go') { ui.step = v; paint(); }
    else if (a === 'device') { ui.device = v; const st = el.querySelector('[data-wz-stage]'); st?.classList.toggle('is-phone', v === 'phone'); st?.classList.toggle('is-desktop', v === 'desktop'); el.querySelectorAll('[data-wz="device"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === v))); unbind.fit?.(); }
    else if (a === 'create') void create();
    else if (a === 'back') { unbind(); api.back(); }
    else if (a === 'done') { unbind(); api.done(v); }
  });
  el.addEventListener('keydown', e => arrows(e, el, pickTo));
  paint(false);
  return { leave: () => unbind(), step: () => ui.step };
}

/* ---------- Troca de estrutura (rascunho) ---------- */
// api: { esc, current, data(), layout(), previewSrc(), previewDoc(layout), apply(id, mode, layout), pick }
export function openSwitch(api) {
  const { esc } = api, data = api.data(), current = api.current || '', r = T.recommend({ items: data.items });
  const ui = { step: api.pick && api.pick !== current ? 'comparar' : 'escolha', pick: api.pick || (IDS.includes(current) ? current : r.id), mode: 'manter', ver: 'nova', device: innerWidth >= 1024 ? 'desktop' : 'phone' };
  let unbind = () => {}, cache = null;
  const base = () => JSON.parse(JSON.stringify(api.layout()));
  const next = () => (cache?.key === ui.pick + ui.mode ? cache : (cache = { key: ui.pick + ui.mode, ...plan(ui.pick, data, { base: base(), mode: ui.mode }) }));
  const d = document.createElement('dialog'); d.className = 'wz-dialog'; d.setAttribute('aria-labelledby', 'wz-sw-t');
  const fresh = !T.info(current);
  function html() {
    const top = `<header class="wz-dlg-head"><h2 id="wz-sw-t" tabindex="-1">${ui.step === 'escolha' ? (fresh ? 'Escolha a estrutura da loja' : 'Trocar a estrutura') : fresh ? `Montar a loja na estrutura ${esc(nameOf(ui.pick))}` : `De ${esc(label(current))} para ${esc(nameOf(ui.pick))}`}</h2><button type="button" class="wz-icon" data-wz="close" aria-label="Fechar">${SVG.x}</button></header>`;
    if (ui.step === 'escolha') return `${top}<div class="wz-dlg-body"><p class="wz-lead">${fresh ? 'A VECONI monta a página com os seus produtos, fotos, categorias e cores.' : 'A troca vai para o rascunho. A loja publicada continua igual até você publicar.'}</p>${cards(esc, { pick: ui.pick, current, rec: r.products ? r.id : '', why: why(r) })}</div>
      <footer class="wz-dlg-foot"><button type="button" class="lo-btn lo-btn-quiet" data-wz="close">Cancelar</button><button type="button" class="lo-btn lo-btn-primary" data-wz="compare" ${ui.pick === current ? 'disabled' : ''}><span>${fresh ? 'Ver prévia' : 'Comparar'}</span>${SVG.right}</button></footer>`;
    const p = next();
    const keep = fresh ? '' : `<fieldset class="wz-choice"><legend>Suas personalizações</legend>
        <label><input type="radio" name="wz-mode" value="manter" ${ui.mode === 'manter' ? 'checked' : ''}><span><b>Manter meus ajustes</b><small>Seções escondidas, títulos, textos, coleções, banners e cores seguem, adaptados à ${esc(nameOf(ui.pick))}.</small></span></label>
        <label><input type="radio" name="wz-mode" value="padrao" ${ui.mode === 'padrao' ? 'checked' : ''}><span><b>Começar do padrão da ${esc(nameOf(ui.pick))}</b><small>Gera a página de novo com o cadastro. Banners e fotos ficam guardados.</small></span></label></fieldset>`;
    return `${top}<div class="wz-dlg-body"><p class="wz-lead">${fresh ? 'Ainda não foi salvo nada. Confira no celular e no computador.' : 'A troca vai para o rascunho. A loja publicada continua igual até você publicar.'}</p>
      <div class="wz-pv"><div><div class="wz-pv-bar" data-tour="structure-preview">${fresh ? '' : seg(esc, 'Versão', [['atual', `Atual · ${label(current)}`], ['nova', `Nova · ${nameOf(ui.pick)}`]], ui.ver, 'ver')}${seg(esc, 'Aparelho', [['phone', 'Celular'], ['desktop', 'Computador']], ui.device, 'device')}</div>${stage(esc, api.previewSrc(), ui.device, 'Prévia da loja')}</div>
      <aside class="wz-side">${fresh ? notesHtml(esc, p.notes) : `<section class="wz-box"><h3>Fica igual</h3><ul class="wz-list is-ok">${['Produtos, preços, estoque e opções', 'Pedidos, pagamentos e clientes', 'Link, logo, cores e fotos', 'Categorias, coleções e banners'].map(x => `<li>${SVG.check}<span>${x}</span></li>`).join('')}</ul></section>
        <section class="wz-box"><h3>Muda</h3><ul class="wz-list">${['Organização da página inicial e do cabeçalho', 'Formato dos cartões e tamanho dos blocos'].map(x => `<li>${SVG.info}<span>${x}</span></li>`).join('')}</ul></section>${keep}
        <p class="wz-honest">A versão atual fica guardada. Dá para voltar em Templates e aparência › Versões anteriores.</p>`}</aside></div></div>
      <footer class="wz-dlg-foot"><button type="button" class="lo-btn lo-btn-quiet" data-wz="${api.pick && api.pick !== current ? 'close' : 'back'}">${api.pick && api.pick !== current ? 'Cancelar' : 'Voltar'}</button><button type="button" class="lo-btn lo-btn-primary" data-wz="apply">Aplicar no rascunho</button></footer>`;
  }
  function paint(focus = true) {
    unbind(); d.innerHTML = html();
    if (ui.step === 'comparar') unbind = bindStage(d, () => api.previewDoc(ui.ver === 'atual' ? api.layout() : next().layout));
    if (focus) d.querySelector(ui.step === 'escolha' ? '[role="radio"][aria-checked="true"]' : '#wz-sw-t')?.focus();
  }
  const pickTo = (id, focus) => { ui.pick = id; paint(false); if (focus) d.querySelector(`[data-wz="pick"][data-v="${id}"]`)?.focus(); };
  d.addEventListener('click', e => {
    if (e.target === d) return;
    const b = e.target.closest('[data-wz]'); if (!b || b.disabled) return;
    const a = b.dataset.wz, v = b.dataset.v;
    if (a === 'close') d.close();
    else if (a === 'pick') pickTo(v);
    else if (a === 'zoom') viewer(esc, v, { onChoose: id => pickTo(id, true) });
    else if (a === 'compare') { ui.step = 'comparar'; ui.ver = 'nova'; paint(); }
    else if (a === 'back') { ui.step = 'escolha'; paint(); }
    else if (a === 'ver') { ui.ver = v; d.querySelectorAll('[data-wz="ver"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === v))); unbind.send?.(); }
    else if (a === 'device') { ui.device = v; const st = d.querySelector('[data-wz-stage]'); st?.classList.toggle('is-phone', v === 'phone'); st?.classList.toggle('is-desktop', v === 'desktop'); d.querySelectorAll('[data-wz="device"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === v))); unbind.fit?.(); }
    else if (a === 'apply') { const p = next(); d.close(); api.apply(ui.pick, fresh ? 'padrao' : ui.mode, p.layout); }
  });
  d.addEventListener('change', e => { if (e.target.name === 'wz-mode') { ui.mode = e.target.value; ui.ver = 'nova'; d.querySelectorAll('[data-wz="ver"]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.v === 'nova'))); unbind.send?.(); } });
  d.addEventListener('keydown', e => arrows(e, d, pickTo));
  d.addEventListener('close', () => { unbind(); d.remove(); api.closed?.(); });
  document.body.appendChild(d); paint(false); d.showModal();
  d.querySelector(ui.step === 'escolha' ? '[role="radio"][aria-checked="true"]' : '#wz-sw-t')?.focus();
  return d;
}
export { viewer as openReference, KINDS, label };
