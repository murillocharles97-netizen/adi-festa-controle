// VECONI Studio (Fase 1) — editor da página inicial por blocos.
// Carregado só quando o lojista abre "Layout e categorias" com templates liberados: a loja pública nunca baixa este arquivo.
// Não é um editor livre: a página é uma lista de blocos (seções do template) que se ordenam, escondem e ajustam.
// Reaproveita o que já existe: normalização e salvamento do estúdio (template-studio.js), editor de banners,
// editor de enquadramento de fotos e a própria loja como prévia (catalogo.html?preview=1).
const T = window.StorefrontTheme, B = window.StoreBanners;

const cssReady = (function loadCss() {
  if (document.querySelector('link[data-store-editor]')) return Promise.resolve();
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.dataset.storeEditor = '1';
  link.href = new URL('../../css/store-editor.css?v=24230-studio', import.meta.url).href;
  return new Promise(resolve => { link.onload = link.onerror = () => resolve(); document.head.appendChild(link); });
})();

const KIND = {
  header: ['Cabeçalho', 'panel-top'], footer: ['Rodapé', 'panel-bottom'],
  banners: ['Carrossel de banners', 'gallery-horizontal'], banner: ['Banner', 'image'],
  featured: ['Destaques', 'star'], categories: ['Categorias em blocos', 'layout-grid'],
  collection: ['Categoria', 'tag'], all: ['Todos os produtos', 'grid-3x3'], loyalty: ['Programa de fidelidade', 'gift']
};
// Medidas reais do componente de banner em cada tamanho (css/store-templates.css). A mesma imagem serve aos dois aparelhos.
const SIZES = {
  grande: { name: 'Grande', phone: [16, 9], desk: [3, 1], img: '1920 × 1080 px', tip: 'Deixe o assunto principal no centro: no computador aparece a faixa do meio.' },
  medio: { name: 'Médio', phone: [9, 4], desk: [4, 1], img: '1800 × 800 px', tip: 'Bom para promoções entre as seções. No computador o banner fica mais baixo.' },
  faixa: { name: 'Faixa', phone: [4, 1], desk: [8, 1], img: '1600 × 400 px', tip: 'Recado curto, como frete ou horário. Use pouco texto na imagem.' }
};
const DEFAULT_SECTIONS = [{ id: 's-banners', type: 'banners', title: '', hidden: false }, { id: 's-featured', type: 'featured', title: '', hidden: false }, { id: 's-all', type: 'all', title: '', hidden: false }];
const PRODUCT_SECTIONS = new Set(['featured', 'collection', 'all']);
const isTyping = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function createStoreEditor(api) {
  const { esc, icon } = api, S = api.studio, P = S.parts;
  const ui = { sel: '', pane: 'preview', device: 'phone', undo: [], typed: false, host: null, frame: null, canvas: null, insp: false, drag: null, observer: null, layout: null };
  // Tablet: os ajustes ocupam o lugar da lista, ao lado da prévia (mesma regra do css/store-editor.css).
  const swapsList = () => matchMedia('(min-width: 768px) and (max-width: 1023px), (min-width: 768px) and (max-width: 1199px) and (pointer: coarse)').matches;
  const L = () => api.layout();
  const th = () => L().theme || null;
  const ro = () => !api.owner();
  const dis = () => (ro() ? ' disabled' : '');
  const cols = () => L().collections || [];
  const bannersOf = () => L().banners || [];
  const banner = id => bannersOf().find(b => b.id === id);
  const secs = () => (Array.isArray(L().sections) && L().sections.length ? L().sections : DEFAULT_SECTIONS);
  const find = id => secs().find(s => s.id === id);
  const loyaltyOn = () => api.pilot().onlineLoyalty === true;
  const placed = () => new Set(secs().filter(s => s.type === 'banner').map(s => s.banner));

  /* ---------- Nomes ---------- */
  function nameOf(s) {
    if (!s) return '';
    if (s.type === 'collection') return s.title || cols().find(c => c.id === s.collection)?.name || 'Categoria';
    if (s.type === 'banner') { const b = banner(s.banner); return b?.title || (b ? B.MODELS[b.model]?.name : '') || 'Banner'; }
    if (s.type === 'featured') return s.title || L().home?.featuredTitle || 'Destaques';
    if (s.type === 'banners') return 'Carrossel de banners';
    return s.title || KIND[s.type]?.[0] || 'Bloco';
  }
  function kindOf(s) {
    if (s.type === 'banner') return `Banner ${SIZES[s.size || 'medio'].name.toLowerCase()}`;
    if (s.type === 'collection') return 'Categoria de produtos';
    if (s.type === 'banners') { const n = bannersOf().filter(b => !placed().has(b.id)).length; return n ? `${n} ${n === 1 ? 'banner' : 'banners'}` : 'Sem banners'; }
    if (s.type === 'featured' && L().featured === false) return 'Destaques desligados';
    return KIND[s.type]?.[0] || '';
  }
  const labelOf = id => (id === 'header' ? 'Cabeçalho' : id === 'footer' ? 'Rodapé' : nameOf(find(id)));
  const hiddenOf = s => s.hidden || (s.type === 'featured' && L().featured === false) || (s.type === 'loyalty' && !loyaltyOn());

  /* ---------- Alterações, rascunho e desfazer ---------- */
  const snap = () => JSON.stringify(L());
  function restore(json) { const l = L(), s = JSON.parse(json); for (const k of Object.keys(l)) if (!(k in s)) delete l[k]; Object.assign(l, s); }
  function pushUndo() { ui.undo.push(snap()); if (ui.undo.length > 40) ui.undo.shift(); }
  // Toda alteração passa por aqui: guarda o passo para desfazer, normaliza como o servidor e salva no rascunho.
  function change(fn, { undo = true, keepInspector = false } = {}) {
    if (ro()) return false;
    if (undo) pushUndo();
    if (!Array.isArray(L().sections) || !L().sections.length) L().sections = structuredClone(DEFAULT_SECTIONS);
    fn(L());
    P.save();
    paintTree(); paintBar();
    if (!keepInspector) paintInspector(); else syncLabels();
    return true;
  }
  function undo() {
    const s = ui.undo.pop(); if (!s || ro()) return;
    restore(s); P.save(); P.rerender();
    if (ui.sel && !['header', 'footer'].includes(ui.sel) && !find(ui.sel)) ui.sel = '';
    paint(); api.toast('Alteração desfeita.');
  }
  function setLook(id, key, value) {
    change(() => {
      const s = find(id); if (!s) return;
      const look = { ...(s.look || {}) };
      if (value === '' || value == null) delete look[key]; else look[key] = value;
      if (Object.keys(look).length) s.look = look; else delete s.look;
    });
  }
  function setSec(id, patch, opts) { return change(() => { const s = find(id); if (s) Object.assign(s, patch); }, opts); }

  /* ---------- Blocos: mover, esconder, duplicar, excluir, adicionar ---------- */
  function move(id, to) {
    change(l => { const list = [...l.sections], from = list.findIndex(s => s.id === id); if (from < 0 || to < 0 || to >= list.length || to === from) return; const [x] = list.splice(from, 1); list.splice(to, 0, x); l.sections = list; });
    focusRow(id);
  }
  function toggleHidden(id) {
    const s = find(id); if (!s) return;
    const show = hiddenOf(s);
    change(l => { const x = l.sections.find(y => y.id === id); x.hidden = !show; if (x.type === 'featured' && show) l.featured = true; });
    api.toast(show ? `${nameOf(find(id))} aparece na loja.` : `${nameOf(find(id))} ficou oculto. Nada foi apagado.`);
  }
  const newBannerId = () => 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  function insertAt(section) { const list = L().sections, i = list.findIndex(s => s.id === ui.sel); list.splice(i < 0 ? list.length : i + 1, 0, section); }
  const uid = base => P.uniqueId(base, new Set(secs().map(s => s.id)));
  function duplicate(id) {
    const s = find(id); if (!s || s.type !== 'banner') return;
    if (bannersOf().length >= B.MAX_BANNERS) { api.toast(`A loja comporta até ${B.MAX_BANNERS} banners. Exclua um para duplicar.`, true); return; }
    const copy = { ...structuredClone(banner(s.banner)), id: newBannerId() };
    const sec = { id: uid('s-banner'), type: 'banner', title: '', hidden: false, banner: copy.id, size: s.size };
    change(l => { l.banners = [...(l.banners || []), copy]; insertAt(sec); });
    select(sec.id, { scroll: true }); api.toast('Banner duplicado logo abaixo.');
  }
  function remove(id) {
    const s = find(id); if (!s) return;
    const name = nameOf(s);
    change(l => { l.sections = l.sections.filter(x => x.id !== id); if (s.type === 'banner') l.banners = (l.banners || []).filter(b => b.id !== s.banner); });
    ui.sel = ''; ui.insp = false; paint(); api.toast(`${name} foi excluído. Use Desfazer para recuperar.`);
  }
  function preset(model) {
    const prods = api.products().filter(p => p.image), n = bannersOf().length;
    const feat = prods.length ? prods[n % prods.length] : null, img = p => ({ source: 'product', productId: p.id });
    const pal = id => { const p = B.palettes(th()?.colors.accent || '#0b9c8f').find(x => x.id === id); return p ? { bg: p.bg, fg: p.fg } : undefined; };
    const store = api.settings().publicName || 'loja', clip = (t, m) => String(t || '').slice(0, m);
    const base = { id: newBannerId(), model, active: true, target: { type: 'catalog' }, images: [] };
    if (model === 'split') return { ...base, kicker: 'Destaque', title: clip(feat?.name || 'Novidade na loja', B.LIMITS.title), button: 'Ver produto', ...(feat ? { target: { type: 'product', id: feat.id }, images: [img(feat)] } : {}), colors: pal('claro') };
    if (model === 'spotlight') return { ...base, title: clip(`Conheça a ${store}`, B.LIMITS.title), button: 'Ver catálogo', images: feat ? [img(feat)] : [], colors: pal('escuro') };
    if (model === 'promo') return { ...base, kicker: 'Oferta', title: 'Ofertas da semana', button: 'Ver ofertas', images: prods.slice(n % Math.max(1, prods.length - 1), n % Math.max(1, prods.length - 1) + 2).map(img), colors: pal('marca') };
    return { ...base, title: 'Arte da campanha' };
  }
  function addBlock(kind, opener) {
    if (kind.startsWith('model:')) {
      if (bannersOf().length >= B.MAX_BANNERS) { api.toast(`A loja comporta até ${B.MAX_BANNERS} banners. Exclua um para criar outro.`, true); return; }
      const b = B.normalize(preset(kind.slice(6))), sec = { id: uid('s-banner'), type: 'banner', title: '', hidden: false, banner: b.id, size: 'medio' };
      change(l => { l.banners = [...(l.banners || []), b]; insertAt(sec); });
      select(sec.id, { scroll: true });
      if (B.problem(b, api.bannerCtx())) editBanner(b.id, opener);
      else api.toast('Banner adicionado. Ajuste o texto e a imagem quando quiser.');
      return;
    }
    if (kind.startsWith('use:')) {
      const id = kind.slice(4), sec = { id: uid('s-banner'), type: 'banner', title: '', hidden: false, banner: id, size: 'medio' };
      change(() => insertAt(sec)); select(sec.id, { scroll: true }); api.toast('Banner saiu do carrossel e virou um bloco próprio.'); return;
    }
    const sec = kind.startsWith('c:') ? { id: uid('s-' + kind.slice(2)), type: 'collection', title: '', hidden: false, collection: kind.slice(2) } : { id: uid('s-' + kind), type: kind, title: '', hidden: false };
    change(l => { insertAt(sec); if (kind === 'featured') l.featured = true; });
    select(sec.id, { scroll: true }); api.toast(`${nameOf(find(sec.id))} adicionado.`);
  }
  function addMenu(opener) {
    const have = new Set(secs().map(s => (s.type === 'collection' ? 'c:' + s.collection : s.type)));
    const free = bannersOf().filter(b => !placed().has(b.id) && b.model !== 'loyalty');
    const opt = (v, ic, name, hint) => `<button type="button" class="se-add-opt" data-dlg="add" data-v="${esc(v)}">${icon(ic)}<span><b>${esc(name)}</b><small>${esc(hint)}</small></span></button>`;
    const models = [['split', 'Produto em destaque', 'Foto de um produto ao lado do texto'], ['spotlight', 'Vitrine', 'Foto grande com texto por cima'], ['promo', 'Promoção', 'Duas fotos de produtos e chamada de oferta'], ['art', 'Arte própria', 'Sua imagem pronta, com os textos nela']];
    const groups = [
      ['Banner entre as seções', models.map(([m, n, h]) => opt('model:' + m, 'image-plus', n, h)).join('') + free.map(b => opt('use:' + b.id, 'image', `Usar “${b.title || B.MODELS[b.model].name}”`, 'Tira este banner do carrossel')).join('')],
      ['Produtos', [!have.has('featured') && opt('featured', 'star', 'Destaques', 'Produtos marcados com estrela'), ...cols().filter(c => !have.has('c:' + c.id)).map(c => opt('c:' + c.id, 'tag', c.name, 'Categoria da loja')), !have.has('all') && opt('all', 'grid-3x3', 'Todos os produtos', 'Lista completa, com filtros')].filter(Boolean).join('')],
      ['Outros', [!have.has('banners') && opt('banners', 'gallery-horizontal', 'Carrossel de banners', 'Banners que passam sozinhos'), !have.has('categories') && opt('categories', 'layout-grid', 'Categorias em blocos', 'Atalhos com foto para cada categoria'), loyaltyOn() && !have.has('loyalty') && opt('loyalty', 'gift', 'Programa de fidelidade', 'Convite para usar os pontos')].filter(Boolean).join('')]
    ].filter(([, h]) => h);
    const where = ui.sel && find(ui.sel) ? `Entra logo abaixo de “${esc(nameOf(find(ui.sel)))}”.` : 'Entra no fim da página, antes do rodapé.';
    P.dialog(`<header class="ts-dlg-head"><div><h2>Adicionar bloco</h2><p>${where}</p></div><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header>
      <div class="ts-dlg-body se-add">${groups.map(([t, h]) => `<section><h3>${t}</h3><div class="se-add-grid">${h}</div></section>`).join('')}</div>`,
    (act, d, b) => { if (act === 'add') { d.onclosed = null; addBlock(b.dataset.v, opener); return true; } }, 'se-add-dialog');
  }
  function editBanner(id, opener) {
    pushUndo();
    const d = P.dialog(`<header class="ts-dlg-head"><div><h2>Texto e imagem do banner</h2><p>Os mesmos modelos dos banners da loja. A prévia atualiza enquanto você edita.</p></div><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header><div class="ts-dlg-body se-bev" data-se-bev></div>`, () => false, 'ts-dialog-wide se-bev-dialog');
    api.bannerEditor(d.querySelector('[data-se-bev]'), id);
    d.onclosed = () => { paint(); opener?.focus?.(); };
  }
  function collectionsDialog() {
    const d = P.dialog(`<header class="ts-dlg-head"><div><h2>Categorias da loja</h2><p>As mesmas categorias usadas nos blocos e no menu da loja.</p></div><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header><div class="ts-dlg-body" data-se-cols></div>`, () => false, 'ts-dialog-wide');
    pushUndo(); S.mount(d.querySelector('[data-se-cols]'), 'collections');
    d.onclosed = () => paint();
  }

  /* ---------- Seleção (lista e prévia) ---------- */
  function select(id, { scroll = false, from = 'tree' } = {}) {
    ui.sel = id || '';
    if (ui.sel && from === 'tree') ui.pane = matchMedia('(max-width: 767px)').matches ? 'settings' : ui.pane;
    ui.insp = !!ui.sel;
    paintTree(); paintInspector(); setPane(ui.pane);
    if (ui.sel && from === 'tree' && swapsList()) region('insp')?.querySelector('.se-insp-close')?.focus({ preventScroll: true });
    post({ type: 'veconi-studio-focus', block: ui.sel, scroll });
  }
  function post(msg) { try { ui.frame?.contentWindow?.postMessage(msg, location.origin); } catch { /* prévia fechada */ } }
  function onMessage(event) {
    if (event.origin !== location.origin || !ui.frame || event.source !== ui.frame.contentWindow || event.data?.type !== 'veconi-studio-select') return;
    const id = String(event.data.block || ''); if (!id) return;
    if (event.data.item) {
      const item = api.catalog().items.find(i => i.id === event.data.item || i.productId === event.data.item);
      const pid = item?.productId || item?.id || String(event.data.item);
      S.photo(pid, ui.frame, event.data.place === 'destaque' ? 'destaque' : 'loja');
      return;
    }
    select(id, { from: 'preview' });
    if (matchMedia('(max-width: 767px)').matches) paintChip();
  }
  // Dados que a prévia recebe junto com a loja: nomes dos blocos e o selecionado (sem nada do cadastro).
  function payload() {
    const labels = { header: 'Cabeçalho', footer: 'Rodapé' };
    for (const s of secs()) labels[s.id] = nameOf(s);
    return { labels, select: ui.sel, interactive: true };
  }
  function syncLabels() { const s = find(ui.sel); const row = ui.host?.querySelector(`.se-row[data-id="${CSS.escape(ui.sel)}"] .se-row-name`); if (s && row) row.textContent = nameOf(s); api.schedulePreview(); }

  /* ---------- Desenho ---------- */
  function rowHtml(s, i, n) {
    const [kname, ic] = KIND[s.type] || ['Bloco', 'square'], hidden = hiddenOf(s), on = ui.sel === s.id;
    return `<li class="se-row${on ? ' is-on' : ''}${hidden ? ' is-hidden' : ''}" data-id="${esc(s.id)}" data-movable>
      <span class="se-grip" data-grip aria-hidden="true" title="Arraste para mudar a ordem">${icon('grip-vertical')}</span>
      <button type="button" class="se-row-main" data-se="select" data-v="${esc(s.id)}" aria-current="${on}" aria-label="${esc(`${nameOf(s)}, ${kname}${hidden ? ', oculto' : ''}. Alt + setas para mover.`)}"><span class="se-row-ic">${icon(ic)}</span><span class="se-row-copy"><b class="se-row-name">${esc(nameOf(s))}</b><small>${esc(hidden ? (s.type === 'loyalty' && !loyaltyOn() ? 'Fidelidade desligada' : 'Oculto na loja') : kindOf(s))}</small></span></button>
      <span class="se-row-acts"><button type="button" class="se-ic se-move" data-se="up" data-v="${esc(s.id)}" aria-label="Subir ${esc(nameOf(s))}"${i === 0 || ro() ? ' disabled' : ''}>${icon('arrow-up')}</button><button type="button" class="se-ic se-move" data-se="down" data-v="${esc(s.id)}" aria-label="Descer ${esc(nameOf(s))}"${i === n - 1 || ro() ? ' disabled' : ''}>${icon('arrow-down')}</button><button type="button" class="se-ic" data-se="hide" data-v="${esc(s.id)}" aria-pressed="${hidden}" aria-label="${hidden ? 'Mostrar' : 'Ocultar'} ${esc(nameOf(s))}"${dis()}>${icon(hidden ? 'eye-off' : 'eye')}</button></span></li>`;
  }
  const fixedRow = id => `<li class="se-row se-fixed${ui.sel === id ? ' is-on' : ''}" data-id="${id}"><span class="se-grip is-lock" aria-hidden="true">${icon('lock')}</span><button type="button" class="se-row-main" data-se="select" data-v="${id}" aria-current="${ui.sel === id}"><span class="se-row-ic">${icon(KIND[id][1])}</span><span class="se-row-copy"><b class="se-row-name">${KIND[id][0]}</b><small>${id === 'header' ? 'Logo, busca e menu' : 'Contato e endereço'}</small></span></button></li>`;
  function treeHtml() {
    const list = secs();
    return `<header class="se-pane-head"><h2>Página inicial</h2><p>A ordem da lista é a ordem na loja.<span class="se-hint-desk"> Arraste pelos pontinhos.</span></p></header>
      <ol class="se-blocks" aria-label="Blocos da página inicial">${fixedRow('header')}${list.map((s, i) => rowHtml(s, i, list.length)).join('')}${fixedRow('footer')}</ol>
      <div class="se-tree-acts"><button type="button" class="lo-btn lo-btn-primary se-add-btn" data-se="add"${dis()}>${icon('plus')}<span>Adicionar bloco</span></button><button type="button" class="lo-btn lo-btn-quiet" data-se="cols">${icon('tag')}<span>Categorias da loja</span></button></div>`;
  }
  // Controles do inspetor: "Padrão" deixa a seção seguir o template (nada é gravado).
  function seg(label, key, choices, value, inherit, hint = '') {
    const opts = [['', inherit ? `Padrão` : 'Padrão'], ...Object.entries(choices)];
    return `<div class="se-field"><span class="se-label">${label}${hint ? `<small>${hint}</small>` : ''}</span><div class="ts-seg se-seg" role="radiogroup" aria-label="${esc(label)}">${opts.map(([v, n]) => `<button type="button" role="radio" aria-checked="${String(value ?? '') === String(v)}" data-se="look" data-k="${key}" data-v="${esc(v)}"${v === '' && inherit ? ` title="Do template: ${esc(inherit)}"` : ''}${dis()}>${esc(n)}</button>`).join('')}</div></div>`;
  }
  const group = (title, body, open = true) => `<details class="se-group"${open ? ' open' : ''}><summary><b>${title}</b>${icon('chevron-down')}</summary><div class="se-group-body">${body}</div></details>`;
  const visToggle = s => `<label class="lo-toggle ts-toggle se-vis"><input type="checkbox" data-se-vis="${esc(s.id)}" ${hiddenOf(s) ? '' : 'checked'}${dis()}${s.type === 'loyalty' && !loyaltyOn() ? ' disabled' : ''}><span class="lo-switch" aria-hidden="true"></span><span><b>Mostrar na loja</b><small>${s.type === 'loyalty' && !loyaltyOn() ? 'O programa de fidelidade está desligado nesta loja.' : 'Se ocultar, o bloco continua guardado no rascunho.'}</small></span></label>`;
  const titleInput = (s, ph) => `<label class="se-input"><span class="se-label">Título da seção</span><input data-se-title="${esc(s.id)}" value="${esc(s.title || '')}" placeholder="${esc(ph)}" maxlength="60"${dis()}></label>`;
  function lookGroups(s) {
    const k = s.look || {}, t = th() || {}, prod = PRODUCT_SECTIONS.has(s.type);
    const titleG = group('Título', `${seg('Fonte', 'font', T.CHOICES.font, k.font, T.CHOICES.font[t.font])}${seg('Tamanho', 'tsize', T.LOOK.tsize, k.tsize, 'Médio')}${seg('Peso', 'weight', T.LOOK.weight, k.weight, 'do template')}${seg('Alinhamento', 'align', T.LOOK.align, k.align, 'do template')}`);
    const prodG = prod ? group('Produtos', `${seg('Exibição', 'display', T.LOOK.display, k.display, 'do template')}
      ${seg('Por linha no celular', 'colsM', Object.fromEntries(T.COLS_M.map(n => [n, String(n)])), k.colsM, 'automático')}
      ${seg('Por linha no computador', 'colsD', Object.fromEntries(T.COLS_D.map(n => [n, String(n)])), k.colsD, 'automático', 'Sem escolha, a loja encaixa quantos couberem.')}
      ${seg('Tamanho do card', 'card', T.CHOICES.size, k.card, T.CHOICES.size[t.card?.size])}${seg('Proporção da imagem', 'ratio', T.CHOICES.ratio, k.ratio, T.CHOICES.ratio[t.card?.ratio])}
      <p class="se-note">${icon('crop')}<span>Para ajustar uma foto, selecione esta seção e clique na foto na prévia.</span></p>`) : '';
    const bg = k.bg || '';
    const spaceG = group('Espaço e fundo', `${seg('Espaçamento', 'gap', T.CHOICES.density, k.gap, T.CHOICES.density[t.density])}
      <div class="se-field"><span class="se-label">Cor de fundo<small>O texto se ajusta para continuar legível.</small></span><div class="se-bg"><label class="se-swatch"><input type="color" data-se-bg="${esc(s.id)}" value="${esc(bg || '#f4f7f7')}"${dis()}><span>${bg ? esc(bg) : 'Sem fundo'}</span></label>${bg ? `<button type="button" class="lo-btn lo-btn-quiet lo-btn-sm" data-se="look" data-k="bg" data-v=""${dis()}>Remover fundo</button>` : ''}</div></div>`, false);
    const reset = s.look ? `<button type="button" class="lo-link-btn se-reset" data-se="reset" data-v="${esc(s.id)}"${dis()}>${icon('rotate-ccw')}<span>Voltar ao padrão do template</span></button>` : '';
    return titleG + prodG + spaceG + reset;
  }
  function sizeFrames(size) {
    const z = SIZES[size];
    return `<div class="se-frames" aria-hidden="true"><span style="aspect-ratio:${z.phone[0]}/${z.phone[1]}"><i>Celular ${z.phone[0]}:${z.phone[1]}</i></span><span style="aspect-ratio:${z.desk[0]}/${z.desk[1]}"><i>Computador ${z.desk[0]}:${z.desk[1]}</i></span></div>`;
  }
  function inspectorHtml() {
    const id = ui.sel;
    if (!id) return `<div class="se-empty">${icon('mouse-pointer-click')}<h2>Selecione um bloco</h2><p>Clique num bloco da lista ou direto na prévia para ver os ajustes dele.</p></div>`;
    const head = (title, kind, ic) => `<header class="se-insp-head"><span class="se-row-ic">${icon(ic)}</span><div><small>${esc(kind)}</small><h2>${esc(title)}</h2></div><button type="button" class="se-ic se-insp-close" data-se="close" aria-label="Fechar ajustes">${icon('x')}</button></header>`;
    if (id === 'header') return `${head('Cabeçalho', 'Fixo no topo', 'panel-top')}<div class="se-insp-body"><p class="se-note">${icon('lock')}<span>O cabeçalho fica sempre no topo. Ajuste cores, logo e posição.</span></p><div data-se-studio="header"></div></div>`;
    if (id === 'footer') {
      const s = api.settings(), row = (ic, label, v) => `<li>${icon(ic)}<span><small>${label}</small><b>${v ? esc(v) : 'Não informado'}</b></span></li>`;
      return `${head('Rodapé', 'Fixo no fim', 'panel-bottom')}<div class="se-insp-body"><p class="se-note">${icon('lock')}<span>O rodapé mostra os dados da loja e sempre fecha a página.</span></p><ul class="se-facts">${row('store', 'Nome', s.publicName)}${row('map-pin', 'Endereço', s.address)}${row('clock', 'Horário', s.openingHours)}${row('message-circle', 'WhatsApp', s.contactPhone)}${row('instagram', 'Instagram', s.instagram)}</ul><button type="button" class="lo-btn lo-btn-quiet" data-se="go" data-v="home">${icon('pencil')}<span>Editar dados da loja</span></button></div>`;
    }
    const s = find(id); if (!s) return '';
    const [kname, ic] = KIND[s.type] || ['Bloco', 'square'];
    const actions = `<div class="se-insp-acts">${s.type === 'banner' ? `<button type="button" class="lo-btn lo-btn-quiet lo-btn-sm" data-se="dup" data-v="${esc(s.id)}"${dis()}>${icon('copy')}<span>Duplicar</span></button>` : ''}<button type="button" class="lo-btn lo-btn-quiet lo-btn-sm se-danger" data-se="del" data-v="${esc(s.id)}"${dis()}>${icon('trash-2')}<span>Excluir bloco</span></button></div>`;
    let body = '';
    if (s.type === 'banner') {
      const b = banner(s.banner), size = s.size || 'medio', z = SIZES[size], free = bannersOf().filter(x => x.model !== 'loyalty' && (x.id === s.banner || !placed().has(x.id)));
      const issue = b ? B.problem(b, api.bannerCtx()) : 'Banner não encontrado';
      body = `${issue ? `<p class="lo-warn se-warn">${icon('triangle-alert')}<span>${esc(issue)}. Enquanto isso, o bloco não aparece na loja.</span></p>` : ''}
        <div class="se-field"><span class="se-label">Tamanho</span><div class="ts-seg se-seg" role="radiogroup" aria-label="Tamanho do banner">${Object.entries(SIZES).map(([v, x]) => `<button type="button" role="radio" aria-checked="${size === v}" data-se="size" data-v="${v}"${dis()}>${x.name}</button>`).join('')}</div></div>
        ${sizeFrames(size)}<dl class="se-specs"><div><dt>Imagem recomendada</dt><dd>${z.img}</dd></div><div><dt>Dica</dt><dd>${z.tip}</dd></div></dl>
        <div class="se-stack"><button type="button" class="lo-btn lo-btn-primary" data-se="banner" data-v="${esc(s.banner)}"${dis()}>${icon('pencil')}<span>Editar texto e imagem</span></button><button type="button" class="lo-btn lo-btn-quiet" data-se="prompt" data-v="${esc(b?.model || 'split')}">${icon('copy')}<span>Copiar prompt para IA</span></button></div>
        ${free.length > 1 ? `<label class="se-input"><span class="se-label">Banner exibido</span><select data-se-pick="${esc(s.id)}"${dis()}>${free.map(x => `<option value="${esc(x.id)}" ${x.id === s.banner ? 'selected' : ''}>${esc(x.title || B.MODELS[x.model].name)}</option>`).join('')}</select></label>` : ''}`;
    } else if (s.type === 'banners') {
      const list = bannersOf().filter(b => !placed().has(b.id));
      body = `<p class="se-note">${icon('info')}<span>${list.length ? `${list.length} ${list.length === 1 ? 'banner passa' : 'banners passam'} neste carrossel. Banners colocados em blocos próprios saem dele.` : 'Nenhum banner no carrossel. Crie em Banners ou adicione um banner entre as seções.'}</span></p>
        <dl class="se-specs"><div><dt>Imagem recomendada</dt><dd>1800 × 800 px (celular 9:4, computador 4:1)</dd></div></dl>
        <button type="button" class="lo-btn lo-btn-quiet" data-se="banner" data-v="${esc(list[0]?.id || '')}"${dis()}>${icon('pencil')}<span>Editar banners do carrossel</span></button>`;
    } else if (s.type === 'loyalty') {
      body = `<label class="se-input"><span class="se-label">Título</span><input data-se-field="title" data-id="${esc(s.id)}" value="${esc(s.title || '')}" placeholder="Seus pontos viram produtos" maxlength="60"${dis()}></label>
        <label class="se-input"><span class="se-label">Texto</span><input data-se-field="text" data-id="${esc(s.id)}" value="${esc(s.text || '')}" placeholder="Junte pontos em cada compra e troque por produtos." maxlength="110"${dis()}></label>
        <label class="se-input"><span class="se-label">Botão</span><input data-se-field="button" data-id="${esc(s.id)}" value="${esc(s.button || '')}" placeholder="Ver meus pontos" maxlength="22"${dis()}></label>`;
    } else {
      const ph = s.type === 'collection' ? cols().find(c => c.id === s.collection)?.name || 'Categoria' : s.type === 'featured' ? 'Destaques' : s.type === 'categories' ? 'Categorias' : 'Todos os produtos';
      const extra = s.type === 'collection' ? `<button type="button" class="lo-btn lo-btn-quiet lo-btn-sm" data-se="col" data-v="${esc(s.collection)}"${dis()}>${icon('tag')}<span>Produtos desta categoria</span></button>`
        : s.type === 'featured' ? `<p class="se-note">${icon('star')}<span>Mostra os produtos marcados com estrela em Produtos.</span></p>`
          : s.type === 'categories' ? `<p class="se-note">${icon('layout-grid')}<span>Mostra as categorias marcadas “No menu”.</span></p>` : '';
      body = `${titleInput(s, ph)}${extra}${lookGroups(s)}`;
    }
    return `${head(nameOf(s), kname, ic)}<div class="se-insp-body">${visToggle(s)}${body}${actions}</div>`;
  }
  function barHtml() {
    const info = api.saveInfo();
    const chip = info.readonly ? `<span class="se-chip">${icon('lock')}<span>Somente leitura</span></span>`
      : info.error ? `<span class="se-chip is-error">${icon('cloud-off')}<span>Não salvo</span></span>`
        : info.pending ? `<span class="se-chip is-saving"><span class="lo-spinner" aria-hidden="true"></span><span>Salvando rascunho…</span></span>`
          : info.unpublished ? `<span class="se-chip is-draft">${icon('circle-check')}<span>Rascunho salvo<span class="se-chip-more"> · a loja ainda mostra a versão anterior</span></span></span>`
            : `<span class="se-chip is-ok">${icon(info.published ? 'globe' : 'circle-check')}<span>${info.published ? 'Tudo publicado' : 'Rascunho salvo'}</span></span>`;
    return `<button type="button" class="se-ic se-back" data-se="back" aria-label="Sair do editor">${icon('chevron-left')}</button>
      <div class="se-title"><b>Editor da página</b><span class="se-status" role="status">${chip}</span></div>
      <div class="se-device ts-seg" role="radiogroup" aria-label="Aparelho da prévia"><button type="button" role="radio" aria-checked="${ui.device === 'phone'}" data-se="device" data-v="phone" aria-label="Celular">${icon('smartphone')}</button><button type="button" role="radio" aria-checked="${ui.device === 'desktop'}" data-se="device" data-v="desktop" aria-label="Computador">${icon('monitor')}</button></div>
      <button type="button" class="lo-btn lo-btn-quiet se-undo" data-se="undo" aria-label="Desfazer" title="Desfazer" ${ui.undo.length && !ro() ? '' : 'disabled'}>${icon('undo-2')}<span>Desfazer</span></button>
      <button type="button" class="lo-btn lo-btn-quiet se-save" data-se="save" aria-label="Salvar rascunho" ${info.pending && !ro() ? '' : 'disabled'}>${icon('save')}<span>Salvar rascunho</span></button>
      <button type="button" class="lo-btn lo-btn-primary se-publish" data-act="ask-publish" ${info.unpublished && !ro() && !info.busy ? '' : 'disabled'}>${icon('globe')}<span>Publicar</span></button>`;
  }
  // Falha ao salvar: faixa visível em qualquer tamanho e em qualquer área do editor. Num conflito com outro aparelho,
  // tentar de novo não resolve: o lojista confere a versão atual, e a edição daqui só sai se ele pedir.
  function alertHtml() {
    const info = api.saveInfo(); if (info.readonly || !info.error) return '';
    const gone = Number(info.gone) || 0;
    return `${icon('cloud-off')}<p><b>Não salvo.</b> ${esc(info.reason || 'Suas alterações continuam aqui.')}</p>${info.conflict ? '<button type="button" class="lo-btn lo-btn-primary" data-act="open-current">Descartar meu layout e abrir a versão atual</button>' : gone ? `<button type="button" class="lo-btn lo-btn-primary" data-act="remove-gone">Retirar ${gone} ${gone === 1 ? 'produto' : 'produtos'} da loja</button>` : '<button type="button" class="lo-btn lo-btn-primary" data-act="retry-save">Tentar de novo</button>'}`;
  }
  const navHtml = () => `${[['tree', 'Estrutura', 'list-tree'], ['preview', 'Prévia', 'smartphone'], ['settings', 'Ajustes', 'sliders-horizontal']].map(([v, n, ic]) => `<button type="button" data-se="pane" data-v="${v}" aria-pressed="${ui.pane === v}"><span class="se-nav-ic">${icon(ic)}</span><span>${n}</span></button>`).join('')}`;
  function shellHtml() {
    return `<div class="se" data-device="${ui.device}" data-pane="${ui.pane}" role="region" aria-label="Editor da página inicial">
      <header class="se-bar" data-se-region="bar">${barHtml()}</header>
      <div class="se-alert" data-se-region="alert" role="alert"></div>
      <div class="se-body">
        <aside class="se-tree" data-se-region="tree" aria-label="Estrutura da página">${treeHtml()}</aside>
        <main class="se-canvas" data-se-canvas><div class="se-device-frame"><iframe class="lo-preview-frame se-frame" src="${esc(api.previewSrc())}" title="Prévia da loja (clique num bloco para editar)"></iframe></div><div class="se-chip-sel" data-se-region="chip"></div></main>
        <aside class="se-insp" data-se-region="insp" aria-label="Ajustes do bloco">${inspectorHtml()}</aside>
      </div>
      <nav class="se-nav" data-se-region="nav" aria-label="Áreas do editor">${navHtml()}</nav></div>`;
  }
  const region = name => ui.host?.querySelector(`[data-se-region="${name}"]`);
  function icons(el) { if (el?.querySelector('[data-lucide]')) window.lucide?.createIcons?.(); }
  function paintTree() {
    const el = region('tree'); if (!el) return;
    const a = document.activeElement, key = el.contains(a) && a.dataset.se ? `[data-se="${a.dataset.se}"][data-v="${CSS.escape(a.dataset.v || '')}"]` : '';
    el.innerHTML = treeHtml(); icons(el);
    if (key) el.querySelector(key)?.focus({ preventScroll: true });
  }
  function paintInspector() {
    const el = region('insp'); if (!el) return;
    el.innerHTML = inspectorHtml(); icons(el);
    const st = el.querySelector('[data-se-studio]'); if (st) S.mount(st, st.dataset.seStudio);
    ui.host.querySelector('.se').dataset.insp = ui.insp && ui.sel ? 'open' : 'closed';
  }
  function paintBar() { const el = region('bar'); if (el) { el.innerHTML = barHtml(); icons(el); } paintAlert(); }
  let alerted = '';
  // Só mexe na faixa quando o aviso muda: não repete o anúncio nem tira o foco do botão.
  function paintAlert() { const el = region('alert'), html = alertHtml(); if (!el || (html === alerted && !!el.innerHTML === !!html)) return; alerted = html; el.innerHTML = html; icons(el); }
  function paintChip() {
    const el = region('chip'); if (!el) return;
    el.innerHTML = ui.sel ? `<button type="button" data-se="pane" data-v="settings">${icon((KIND[find(ui.sel)?.type] || KIND[ui.sel] || ['', 'square'])[1])}<span>${esc(labelOf(ui.sel))}</span><b>Ajustar</b>${icon('chevron-right')}</button>` : '';
    icons(el);
  }
  function setPane(p) {
    ui.pane = p; const root = ui.host?.querySelector('.se'); if (!root) return;
    root.dataset.pane = p; root.dataset.insp = ui.insp && ui.sel ? 'open' : 'closed';
    ui.host.querySelectorAll('.se-nav [data-se="pane"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === p)));
    if (p === 'preview') { paintChip(); requestAnimationFrame(() => { fit(); api.sendPreview(); }); }
  }
  function paint() { paintBar(); paintTree(); paintInspector(); paintChip(); post({ type: 'veconi-studio-focus', block: ui.sel, scroll: false }); }

  /* ---------- Prévia: tamanho real do aparelho, ajustado ao espaço ---------- */
  function fit() {
    const c = ui.canvas, f = ui.frame; if (!c || !f || !c.clientWidth) return;
    const pad = c.clientWidth < 520 ? 8 : 24, W = c.clientWidth - pad * 2, H = c.clientHeight - pad * 2;
    if (W < 160 || H < 160) return; // área ainda sem tamanho (CSS carregando): o ResizeObserver chama de novo
    const fw = ui.device === 'desktop' ? 1280 : 390, s = Math.min(1, W / fw), fh = Math.max(480, Math.round(H / s));
    const box = f.parentElement;
    box.style.width = `${Math.round(fw * s)}px`; box.style.height = `${Math.round(fh * s)}px`;
    f.style.width = `${fw}px`; f.style.height = `${fh}px`; f.style.transform = s < 1 ? `scale(${s})` : '';
  }

  /* ---------- Arrastar para reordenar (pointer events: mouse, toque e caneta) ---------- */
  function dragStart(e) {
    const g = e.target.closest('[data-grip]'); if (!g || ro() || e.button > 0) return;
    const row = g.closest('.se-row'), rows = [...row.parentElement.querySelectorAll('.se-row[data-movable]')];
    ui.drag = { id: row.dataset.id, row, rows, y0: e.clientY, from: rows.indexOf(row), to: rows.indexOf(row), on: false };
    g.setPointerCapture(e.pointerId); e.preventDefault();
  }
  function dragMove(e) {
    const d = ui.drag; if (!d) return;
    const dy = e.clientY - d.y0; if (!d.on && Math.abs(dy) < 4) return;
    if (!d.on) { d.on = true; d.rects = d.rows.map(r => r.getBoundingClientRect()); d.row.classList.add('is-dragging'); ui.host.querySelector('.se').classList.add('is-sorting'); }
    const r0 = d.rects[d.from], y = r0.top + r0.height / 2 + dy, h = r0.height + 4;
    d.to = d.rects.filter((r, i) => i !== d.from && r.top + r.height / 2 < y).length;
    d.row.style.transform = `translateY(${dy}px)`;
    d.rows.forEach((r, i) => { if (i === d.from) return; const shift = d.from < d.to && i > d.from && i <= d.to ? -h : d.from > d.to && i >= d.to && i < d.from ? h : 0; r.style.transform = shift ? `translateY(${shift}px)` : ''; });
  }
  function dragEnd(cancel) {
    const d = ui.drag; if (!d) return; ui.drag = null;
    d.rows.forEach(r => { r.style.transform = ''; }); d.row.classList.remove('is-dragging'); ui.host.querySelector('.se')?.classList.remove('is-sorting');
    if (d.on && !cancel && d.to !== d.from) { move(d.id, d.to); api.toast(`${nameOf(find(d.id))} mudou de lugar.`); }
  }
  function focusRow(id) { requestAnimationFrame(() => ui.host?.querySelector(`.se-row[data-id="${CSS.escape(id)}"] .se-row-main`)?.focus({ preventScroll: false })); }

  /* ---------- Eventos ---------- */
  function onClick(e) {
    const b = e.target.closest('[data-se]'); if (!b || b.disabled) return;
    const v = b.dataset.v;
    switch (b.dataset.se) {
      case 'select': select(v, { scroll: true }); return;
      case 'up': case 'down': { const i = secs().findIndex(s => s.id === v); move(v, i + (b.dataset.se === 'up' ? -1 : 1)); return; }
      case 'hide': toggleHidden(v); return;
      case 'add': addMenu(b); return;
      case 'cols': collectionsDialog(); return;
      case 'col': S.parts.editCollection(v, b); return;
      case 'look': setLook(ui.sel, b.dataset.k, b.dataset.k === 'colsM' || b.dataset.k === 'colsD' ? (v ? Number(v) : '') : v); return;
      case 'reset': change(() => { const s = find(v); if (s) delete s.look; }); api.toast('A seção voltou ao padrão do template.'); return;
      case 'size': setSec(ui.sel, { size: v }); return;
      case 'banner': if (v) editBanner(v, b); else api.go('banners'); return;
      case 'prompt': P.copy(P.bannerPrompt(v)); return;
      case 'dup': duplicate(v); return;
      case 'del': remove(v); return;
      case 'close': ui.insp = false; paint(); focusRow(ui.sel); return;
      case 'go': api.go(v); return;
      case 'undo': undo(); return;
      case 'save': api.flush(); return;
      case 'device': ui.device = v === 'desktop' ? 'desktop' : 'phone'; ui.host.querySelector('.se').dataset.device = ui.device; paintBar(); fit(); api.sendPreview(); return;
      case 'pane': setPane(v); return;
      case 'back': api.back(); return;
    }
  }
  let typingTimer = 0;
  function onInput(e) {
    const el = e.target; if (ro()) return;
    const first = !ui.typed; ui.typed = true;
    if (el.dataset.seTitle != null) { change(() => { const s = find(el.dataset.seTitle); if (s) s.title = el.value.slice(0, 60); }, { undo: first, keepInspector: true }); return; }
    if (el.dataset.seField) { const k = el.dataset.seField; change(() => { const s = find(el.dataset.id); if (s) s[k] = el.value; }, { undo: first, keepInspector: true }); return; }
    if (el.dataset.seBg) { clearTimeout(typingTimer); const value = el.value; typingTimer = setTimeout(() => change(() => { const s = find(el.dataset.seBg); if (s) s.look = { ...(s.look || {}), bg: value }; }, { undo: first, keepInspector: true }), 120); }
  }
  function onChange(e) {
    const el = e.target; if (ro()) return;
    if (el.dataset.seVis) { toggleHidden(el.dataset.seVis); return; }
    if (el.dataset.sePick) { setSec(el.dataset.sePick, { banner: el.value }); return; }
    if (el.dataset.seBg) { clearTimeout(typingTimer); change(() => { const s = find(el.dataset.seBg); if (s) s.look = { ...(s.look || {}), bg: el.value }; }, { undo: !ui.typed }); ui.typed = false; }
  }
  function onKey(e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !isTyping(e.target)) { e.preventDefault(); undo(); return; }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const row = e.target.closest?.('.se-row[data-movable]'); if (!row) return;
      e.preventDefault(); const i = secs().findIndex(s => s.id === row.dataset.id); move(row.dataset.id, i + (e.key === 'ArrowUp' ? -1 : 1));
    }
    if (e.key === 'Escape' && ui.drag) dragEnd(true);
  }
  // Os controles do estúdio (cabeçalho) também entram no Desfazer.
  function beforeStudio(e) { if (e.target.closest?.('[data-se-studio] [data-ts], [data-se-studio] input')) { if (e.type === 'click' || !ui.typed) pushUndo(); if (e.type !== 'click') ui.typed = true; queueMicrotask(paintBar); } }

  function mount(host) {
    // Sem template gerado não há blocos: o editor convida a gerar a loja (nada é criado sozinho).
    if (!th()) {
      leave(); host.innerHTML = `<section class="lo-panel se-start"><span class="se-row-ic">${icon('layout-template')}</span><h2>Gere a loja com um template</h2><p>O editor por blocos organiza a página criada pelo template. Escolha um em Templates e aparência; a VECONI monta as seções e as categorias e você ajusta aqui.</p><button type="button" class="lo-btn lo-btn-primary" data-se-start>${icon('palette')}<span>Escolher template</span></button></section>`;
      icons(host); host.querySelector('[data-se-start]').addEventListener('click', () => api.go('design')); return;
    }
    // Versão nova carregada do servidor (conflito, outro espaço): os passos guardados são da versão anterior.
    if (ui.layout !== L()) { ui.layout = L(); ui.undo = []; }
    ui.host = host; host.innerHTML = shellHtml(); icons(host); paintAlert();
    ui.frame = host.querySelector('.se-frame'); ui.canvas = host.querySelector('[data-se-canvas]');
    if (!ui.sel) { ui.sel = secs()[0]?.id || ''; ui.insp = !!ui.sel && !swapsList(); }
    paintInspector(); paintChip();
    if (!host.dataset.seBound) {
      host.dataset.seBound = '1';
      host.addEventListener('click', onClick); host.addEventListener('input', onInput); host.addEventListener('change', onChange);
      host.addEventListener('keydown', onKey); host.addEventListener('pointerdown', dragStart); host.addEventListener('pointermove', dragMove);
      host.addEventListener('pointerup', () => dragEnd(false)); host.addEventListener('pointercancel', () => dragEnd(true));
      host.addEventListener('focusout', () => { ui.typed = false; });
      for (const t of ['click', 'input']) host.addEventListener(t, beforeStudio, true);
    }
    ui.frame.addEventListener('load', () => api.sendPreview());
    ui.observer?.disconnect(); ui.observer = new ResizeObserver(() => fit()); ui.observer.observe(ui.canvas);
    document.documentElement.classList.add('se-open');
    fit(); cssReady.then(() => requestAnimationFrame(fit));
  }
  function leave() { ui.observer?.disconnect(); ui.observer = null; ui.host = null; ui.frame = null; ui.canvas = null; document.documentElement.classList.remove('se-open'); }
  addEventListener('message', onMessage);
  return { mount, leave, payload, status: paintBar, refresh: () => { if (ui.host?.isConnected) { paintTree(); paintInspector(); paintBar(); } } };
}
