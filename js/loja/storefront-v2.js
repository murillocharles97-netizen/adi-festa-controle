// VECONI Loja Online 2.0 — as três estruturas da loja pública: Essencial (direto), Shopping e Vitrine (marca).
// Só carrega quando o layout publicado traz uma estrutura 2.0 (js/loja/storefront-pilot.js decide). Lojas com os
// templates anteriores e lojas sem template não baixam este arquivo.
// Nada inventado: tudo sai do documento público da loja (produtos, categorias, fotos, banners e o ranking de
// mais vendidos calculado na publicação). Filtro, ordem e departamentos são calculados aqui, sem nova leitura.
const BATCH = 36;
const MOTION = { direto: 'a', shopping: 'b', marca: 'c' };
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>`;
const IC = {
  cart: svg('<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3.5h2.6l2.4 11.2a1.6 1.6 0 0 0 1.6 1.3h8.4a1.6 1.6 0 0 0 1.6-1.2l1.6-6.8H6"/>'),
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  right: svg('<path d="m9 6 6 6-6 6"/>'),
  left: svg('<path d="m15 6-6 6 6 6"/>'),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  filter: svg('<path d="M4 6h16M7 12h10M10 18h4"/>'),
  sort: svg('<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/>'),
  check: svg('<path d="m5 12 5 5L20 7"/>'),
  pause: svg('<path d="M9 5v14M15 5v14"/>'),
  play: svg('<path d="M8 5v14l11-7z"/>')
};
// Ícones das categorias (escolhidos pela palavra do nome em functions/src/shared/storefront-theme.js).
const CAT = {
  bolo: svg('<path d="M4 20h16M5 20v-7h14v7M5 15.5c2 1.2 3.5 1.2 5 0 1.5 1.2 3 1.2 4.5 0 1.5 1.2 3 1.2 4.5 0M12 13V9M12 9c-1 0-1.6-.8-1.2-2L12 5l1.2 2c.4 1.2-.2 2-1.2 2z"/>'),
  docinho: svg('<circle cx="12" cy="10" r="5"/><path d="M6.5 13.5 8 20h8l1.5-6.5"/>'),
  torta: svg('<path d="M3 15c0-3 4-6 9-6s9 3 9 6v2H3v-2z"/><path d="M3 17h18M8 9.5 12 15l4-5.5"/>'),
  presente: svg('<rect x="3.5" y="8" width="17" height="4.5" rx="1"/><path d="M5 12.5V20h14v-7.5M12 8v12M12 8c-2.5 0-4.5-1-4.5-2.7S10.5 3.5 12 8zM12 8c2.5 0 4.5-1 4.5-2.7S13.5 3.5 12 8z"/>'),
  xicara: svg('<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9zM16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5v2.5M12 3.5v2.5"/>'),
  copo: svg('<path d="M7 4h10l-1.6 16H8.6L7 4z"/><path d="M7.6 9.5h8.8"/>'),
  caderno: svg('<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M9 3.5v17M12 8h4M12 11h4"/>'),
  caneta: svg('<path d="M15.5 4.5 19.5 8.5 9 19H5v-4L15.5 4.5zM13.5 6.5l4 4"/>'),
  caixa: svg('<path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4v-9z"/><path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9"/>'),
  pincel: svg('<path d="M14 4.5 19.5 10 12 17.5 6.5 12 14 4.5zM6.5 12 4 14.5c-1 1-1 3.5-.5 5 1.5.5 4 .5 5-.5l2.5-2.5"/>'),
  mochila: svg('<path d="M6 9a6 6 0 0 1 12 0v10.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V9z"/><path d="M9.5 3.5h5M8.5 13.5h7v4h-7z"/>'),
  roupa: svg('<path d="M8.5 4 4 6.5 5.6 10 8 9v11h8V9l2.4 1L20 6.5 15.5 4c-.6 1.4-1.9 2.3-3.5 2.3S9.1 5.4 8.5 4z"/>'),
  folha: svg('<path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14z"/><path d="M5 19 13 11"/>'),
  estrela: svg('<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5z"/>'),
  etiqueta: svg('<path d="M3.5 12.5v-8a1 1 0 0 1 1-1h8l8 8-9 9-8-8z"/><circle cx="8" cy="8" r="1.5"/>'),
  sacola: svg('<path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>')
};
const norm = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// p: o piloto da loja (tema, coleções, fotos, banners e conta do cliente); p.api: a loja pública (carrinho, ficha e telas).
export function createStructure(p) {
  const { api, T, B } = p, { esc, I } = api, h = api.helpers;
  // Valor sem quebra entre "R$" e o número.
  const money = v => String(api.money(v)).replace(/\s/g, '\u00a0');
  const st = { sort: 'relevantes', fc: new Set(), price: '', hideOut: false, limit: BATCH, list: false, key: null, dialog: null, cleanups: [] };
  const cat = () => api.catalog();
  const th = () => p.theme().theme;
  const kind = () => th().template;
  const layout = () => p.designed() || {};
  const live = () => cat().items.filter(i => i.active !== false);
  const pid = i => i.productId || i.id;
  const priceOf = i => { if (!h.isVariable(i)) return Number(i.salePrice || 0); const v = h.variantsOf(i).map(x => Number(x.salePrice || 0)); return v.length ? Math.min(...v) : 0; };
  const fromPrice = list => { const v = list.map(priceOf).filter(n => n > 0); return v.length ? Math.min(...v) : 0; };
  const srcOf = (item, place = 'loja') => p.photo(item, place)?.src || item.productImage || '';
  const look = (sec, k) => { const v = sec?.look?.[k]; return v && T.LOOK[k] && Object.hasOwn(T.LOOK[k], v) ? v : ''; };
  const shortName = () => { const n = cat().publicName || 'Loja'; return n.length > 22 ? n.split(/\s+/).slice(0, 3).join(' ') : n; };
  // Menos de 40% dos produtos com foto: grades e trilhos de fotos viram listas.
  const rowsMode = (list = live()) => list.length > 0 && list.filter(i => srcOf(i)).length / list.length < 0.4;

  /* ---------- Categorias: as coleções do layout (menu) ou, sem elas, as categorias do cadastro ---------- */
  function cats() {
    const cols = p.collections().filter(c => c.menu);
    const list = cols.length
      ? cols.map(c => ({ key: `col:${c.id}`, name: c.name, icon: c.icon || T.iconFor(c.name), text: c.text || '', image: c.image || null, items: p.members(c), col: c }))
      : api.sections().map(s => ({ key: s.key, name: s.name, icon: T.iconFor(s.name) || T.iconFor(s.key), text: '', image: null, items: s.items }));
    return list.filter(c => c.items.length);
  }
  function itemsOf(key) {
    if (!key) return sortAll();
    if (key.startsWith('col:')) { const c = p.collections().find(x => `col:${x.id}` === key); return c ? p.members(c) : []; }
    return api.sections().find(s => s.key === key)?.items || [];
  }
  const nameOf = key => cats().find(c => c.key === key)?.name || p.collections().find(x => `col:${x.id}` === key)?.name || h.categoryName(key);
  const sortAll = () => api.sortItems(live());
  // Foto reaproveitada (capa de coleção, "Sobre a loja"): produto da loja ou imagem de um banner do layout.
  function imageOf(ref) {
    if (!ref) return '';
    if (ref.type === 'product') { const i = live().find(x => pid(x) === ref.id); return i ? srcOf(i) : ''; }
    const b = (layout().banners || []).find(x => x.id === ref.id), img = b?.images?.[0];
    if (!img) return '';
    if (img.source === 'product') { const i = live().find(x => pid(x) === img.productId); return i ? srcOf(i) : ''; }
    return B.safeUrl(img.url, api.preview) || '';
  }
  const coverOf = c => imageOf(c.image) || srcOf(c.items.find(i => i.featured && srcOf(i)) || c.items.find(i => srcOf(i)) || {});

  /* ---------- Mais vendidos: ranking calculado na publicação (vendas reais); o lojista só pode remover ---------- */
  function ranked(exclude = []) {
    const out = new Set(exclude), byId = new Map(live().map(i => [pid(i), i]));
    const ids = (Array.isArray(layout().rank) ? layout().rank : []).filter(id => !out.has(id) && byId.has(id));
    return T.rankShows(ids, live().length) ? ids.map(id => byId.get(id)) : [];
  }

  /* ---------- Cartões ---------- */
  function price(item) {
    const label = h.priceLabel(item), from = label.startsWith('a partir de ');
    return `<span class="s2-price">${from ? `<small>a partir de</small> ${esc(label.slice(12))}` : esc(label)}</span>`;
  }
  const lowStock = (item, out) => { const n = h.stockOf(item); return !out && th().card.stockHint !== false && th().card.info.stock !== false && Number.isFinite(n) && n >= 1 && n <= 3 ? n : 0; };
  function addBtn(item, out) {
    // Esgotado já aparece na foto (cartão) ou na linha de detalhes (lista): sem botão e sem texto repetido.
    if (out) return '';
    if (!h.canOrder()) return '';
    const qty = h.qtyForItem(item), btn = th().card.button || 'mais', variable = h.isVariable(item);
    const face = btn === 'texto' ? `<span class="mo-add-ic">${variable ? 'Escolher' : 'Adicionar'}</span>` : `<span class="mo-add-ic">${btn === 'sacola' ? IC.cart : I.plus}</span>`;
    return `<button type="button" class="s2-add mo-add mo-press${qty ? ' has-qty' : ''}" data-btn="${btn}" data-add="${esc(item.id)}" aria-label="${esc(addLabel(item, qty))}">${face}<span class="mo-add-qty" aria-hidden="true">${qty || ''}</span></button>`;
  }
  const addLabel = (item, qty) => h.isVariable(item) ? `Escolher opção de ${item.productName}` : `Adicionar ${item.productName} à sacola${qty ? ` (${qty} na sacola)` : ''}`;
  const openLabel = (item, out) => `${item.productName}, ${h.priceLabel(item)}${out ? ', esgotado' : ''}`;
  const options = item => h.isVariable(item) && th().card.info.options !== false ? h.variantsOf(item).length : 0;
  function card(item, o = {}) {
    const out = h.soldOut(item), low = lowStock(item, out), ph = p.photo(item, o.place || 'loja'), src = ph?.src || item.productImage || '', n = options(item);
    const img = src ? `<img src="${esc(src)}" alt="" ${o.eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : `<span class="s2-noimg" aria-hidden="true">${esc(api.initials(item.productName))}</span>`;
    const flag = out ? '<span class="s2-flag is-out">Esgotado</span>' : low ? `<span class="s2-flag">Últimas ${low}</span>` : '';
    return `<article class="s2-card mo-card${o.cls ? ' ' + o.cls : ''}${out ? ' is-out' : ''}" data-item="${esc(item.id)}"><button type="button" class="s2-open" data-open="${esc(item.id)}" aria-label="${esc(openLabel(item, out))}"></button>`
      + `<span class="s2-img sf-card-img mo-img"${ph ? ` data-fit="${ph.pres.fit}"` : ''} style="${h.imageStyle(ph ? { imagePresentation: ph.pres } : item)}">${img}${flag}${p.cardBadge(item)}</span>`
      + `<span class="s2-body"><span class="s2-cname">${esc(item.productName)}</span>${n ? `<span class="s2-opt">${n} opções</span>` : ''}${p.cardExtra(item)}<span class="s2-foot">${price(item)}${addBtn(item, out)}</span>${p.cardPoints(item)}</span></article>`;
  }
  // Linha sem foto (catálogos com poucas fotos): nome, opções, preço e botão.
  function row(item) {
    const out = h.soldOut(item), low = lowStock(item, out), n = options(item);
    // Cada parte já sai pronta para a tela: o nome da categoria é texto do cadastro e nunca vira marcação.
    const meta = [esc(h.categoryName(item.category)), n ? `${n} opções` : '', out ? '<b>Esgotado</b>' : low ? `Últimas ${low}` : ''].filter(Boolean);
    return `<article class="s2-rowc${out ? ' is-out' : ''}" data-item="${esc(item.id)}"><button type="button" class="s2-open" data-open="${esc(item.id)}" aria-label="${esc(openLabel(item, out))}"></button>`
      + `<span class="s2-rowc-main"><span class="s2-cname">${esc(item.productName)}</span><span class="s2-meta">${meta.join(' · ')}</span></span>${price(item)}${addBtn(item, out)}</article>`;
  }
  // Celular: quando o preço não cabe ao lado do botão, a lista inteira põe o botão embaixo, para os cartões ficarem iguais.
  function stacked(list, dm) {
    const wide = n => list.filter(i => h.priceLabel(i).replace('a partir de ', '').length > n).length;
    return dm === 'carrossel' ? wide(8) > 0 : dm === 'grade' && wide(9) * 4 > list.length;
  }
  // Mesmo bloco de cartões para computador (display) e celular (displayM): o CSS decide a forma em cada tela.
  function items(list, { d = 'grade', dm = 'grade', cls = '', eager = 0, rail = false, style = '' } = {}) {
    if (rowsMode()) return `<div class="s2-rows${cls ? ' ' + cls : ''}">${list.map(row).join('')}</div>`;
    return `<div class="s2-items${rail || d === 'carrossel' ? ' mo-car-rail' : ''}${stacked(list, dm) ? ' is-stack' : ''}${cls ? ' ' + cls : ''}" data-d="${d}" data-dm="${dm}"${style ? ` style="${style}"` : ''}>${list.map((i, k) => card(i, { eager: k < eager, cls: d === 'painel' ? 'is-mini' : '' })).join('')}</div>`;
  }
  const railNav = () => '<div class="s2-railnav" aria-hidden="true"><button type="button" tabindex="-1" data-rail="prev">' + IC.left + '</button><button type="button" tabindex="-1" data-rail="next">' + IC.right + '</button></div>';
  const more = (key, label = 'Ver mais', extra = '') => `<button type="button" class="s2-more mo-press" ${key === null ? 'data-s2="all"' : `data-cat="${esc(key)}"`}${extra}>${esc(label)}${IC.right}</button>`;

  /* ---------- Seções ---------- */
  // Atributos comuns: id do bloco (Studio), ajustes da seção (cores, colunas) e onde aparece (celular, computador).
  function secAttrs(sec, cls) {
    const lk = T.sectionLook(sec, p.theme()), show = look(sec, 'showOn'), full = look(sec, 'width') === 'tela';
    return `class="s2-sec ${cls}${show === 'celular' ? ' s2-m' : show === 'computador' ? ' s2-d' : ''}${full ? ' is-full' : ''}"${sec?.id ? ` data-block="${esc(sec.id)}"` : ''}${lk.attrs}${lk.style ? ` style="${esc(lk.style)}"` : ''}`;
  }
  const titleStyle = sec => { const t = T.sectionLook(sec, p.theme()).title; return t ? ` style="${esc(t)}"` : ''; };
  let uid = 0;
  const hid = () => `s2-h${++uid}`;
  function headed(sec, cls, title, body, right = '') {
    const id = hid();
    return `<section ${secAttrs(sec, cls)} aria-labelledby="${id}"><div class="s2-wrap"><header class="s2-head"><h2 id="${id}"${titleStyle(sec)}>${esc(title)}</h2>${right}</header>${body}</div></section>`;
  }
  function strip(sec) {
    const text = String(sec.text || '').trim() || autoStrip();
    return text ? `<p ${secAttrs(sec, 's2-strip')}>${esc(text)}</p>` : '';
  }
  // Faixa automática só com o que a loja oferece de verdade: formas de receber e como o pedido chega.
  function autoStrip() {
    const modes = h.modes().map(m => m.type === 'delivery' ? 'Entrega' : 'Retirada na loja');
    const order = h.registered() ? 'Pedido pelo site' : h.phoneOk() ? 'Pedido pelo WhatsApp' : '';
    return [...new Set(modes), order].filter(Boolean).join(' · ');
  }
  // Banners do lojista, sem os que ficaram num bloco próprio. Banner de categoria sem texto mostra a quantidade e o menor preço atuais.
  function banners() {
    const ctx = p.bannerContext(), own = new Set((layout().sections || []).filter(s => s.type === 'banner').map(s => s.banner));
    return B.visible(p.layout(), ctx).filter(b => !own.has(b.id)).map(b => {
      if (b.target?.type !== 'category') return b;
      const list = live().filter(i => (i.category || 'Outros') === b.target.id);
      if (!list.length) return null;
      return b.text ? b : { ...b, text: `${plural(list.length, 'produto', 'produtos')} · a partir de ${money(fromPrice(list))}` };
    }).filter(Boolean);
  }
  // A primeira imagem da página não espera: sem "lazy" e com prioridade alta.
  const eagerFirst = html => html.replace(' loading="lazy"', ' fetchpriority="high"');
  function carousel(sec, list, { first = false, cls = '' } = {}) {
    const ctx = p.bannerContext(), n = list.length;
    const slides = list.map((b, k) => `<div class="s2-slide" role="group" aria-roledescription="banner" aria-label="${k + 1} de ${n}: ${esc(b.title || 'Banner da loja')}">${k === 0 && first ? eagerFirst(B.render(b, ctx)) : B.render(b, ctx)}</div>`).join('');
    const ui = n > 1 ? `<div class="s2-car-ui"><button type="button" class="s2-car-arrow" data-car="prev" aria-label="Banner anterior">${IC.left}</button><div class="s2-dots">${list.map((_, k) => `<button type="button" class="mo-dot" data-car="${k}" aria-label="Banner ${k + 1}" aria-current="${k === 0}"></button>`).join('')}</div><button type="button" class="s2-car-play" data-car="play" aria-label="Pausar banners">${IC.pause}</button><button type="button" class="s2-car-arrow" data-car="next" aria-label="Próximo banner">${IC.right}</button></div><p class="mo-car-live mo-sr" aria-live="polite"></p>` : '';
    const height = look(sec, 'height');
    return `<section ${secAttrs(sec, `s2-hero mo-car${cls}`)} aria-roledescription="carrossel" aria-label="Destaques da loja"${height ? ` data-h="${height}"` : ''}><div class="s2-wrap"><div class="s2-hero-track mo-car-track" tabindex="0">${slides}</div>${ui}</div></section>`;
  }
  function bannersSec(sec, first) {
    const list = banners(), k = kind();
    if (k === 'marca') return vitrineHero(sec, list, first);
    if (list.length) return carousel(sec, list, { first, cls: k === 'shopping' ? ' is-auto' : '' });
    if (k !== 'shopping') return '';
    // Shopping sem banner com foto: banner só de texto com o nome e as boas-vindas da loja.
    const c = cat();
    return `<section ${secAttrs(sec, 's2-hero is-text')}><div class="s2-wrap"><div class="s2-textslide"><h2>${esc(c.publicName || 'Nossa loja')}</h2>${c.welcomeText ? `<p>${esc(c.welcomeText)}</p>` : ''}<button type="button" class="s2-btn mo-press" data-s2="all">Ver produtos${IC.right}</button></div></div></section>`;
  }
  // Vitrine: abertura imersiva com o banner do lojista; sem banner, colagem com fotos dos destaques; sem fotos, só texto.
  function vitrineHero(sec, list, first) {
    const c = cat(), title = c.publicName || 'Nossa loja', text = c.welcomeText || '', height = look(sec, 'height');
    const h1 = hid(), extra = height ? ` data-h="${height}"` : '';
    if (list.length) {
      const b = list[0], mt = b.options?.mobileText || 'abaixo', rest = list.slice(1);
      const hero = `<section ${secAttrs(sec, 's2-chero is-banner')} data-mtext="${mt}" aria-label="${esc(b.title || title)}"${extra}><h1 class="sf-sr">${esc(title)}</h1>${first ? eagerFirst(B.render(b, p.bannerContext())) : B.render(b, p.bannerContext())}</section>`;
      return hero + (rest.length ? carousel({ id: '', look: sec.look }, rest) : '');
    }
    const featured = live().filter(i => i.featured && srcOf(i)), pics = (featured.length >= 2 ? featured : live().filter(i => srcOf(i))).slice(0, 3);
    const copy = `<div class="s2-chero-copy mo-hero-copy"><h1 id="${h1}" style="--i:0">${esc(title)}</h1>${text ? `<p style="--i:1">${esc(text)}</p>` : ''}<button type="button" class="s2-btn mo-press" data-s2="all" style="--i:2">${pics.length >= 2 ? 'Explorar a loja' : 'Ver produtos'}${IC.arrow}</button></div>`;
    if (pics.length < 2) return `<section ${secAttrs(sec, 's2-chero is-plain')} aria-labelledby="${h1}"${extra}><div class="s2-wrap">${copy}</div></section>`;
    return `<section ${secAttrs(sec, 's2-chero is-collage')} aria-labelledby="${h1}"${extra}><div class="s2-wrap s2-chero-grid">${copy}<div class="s2-collage" aria-hidden="true">${pics.map((i, k) => `<span class="s2-ph s2-ph-${k} mo-img${k === 0 ? ' mo-hero-media' : ''}"><img src="${esc(srcOf(i))}" alt="" ${k === 0 && first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></span>`).join('')}</div></div></section>`;
  }
  // Categorias ilustradas: foto (capa ou primeiro produto com foto), ícone pela palavra do nome ou iniciais.
  function categories(sec) {
    const list = cats();
    if (list.length < 2) return '';
    const shape = look(sec, 'shape') || (kind() === 'marca' ? 'icones' : kind() === 'shopping' ? 'circulos' : 'blocos');
    const tiles = list.slice(0, 12).map(c => {
      const src = shape === 'icones' ? '' : coverOf(c), face = src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : c.icon && CAT[c.icon] ? CAT[c.icon] : `<span class="s2-ini">${esc(api.initials(c.name))}</span>`;
      return `<button type="button" class="s2-tile mo-press" data-cat="${esc(c.key)}"><span class="s2-tile-img${src ? ' mo-img' : ''}">${face}</span><span class="s2-tile-name">${esc(c.name)}</span></button>`;
    }).join('');
    const title = sec.title ? `<header class="s2-head"><h2${titleStyle(sec)}>${esc(sec.title)}</h2></header>` : '';
    return `<section ${secAttrs(sec, 's2-cats')} data-shape="${shape}" aria-label="${esc(sec.title || 'Categorias')}"><div class="s2-wrap">${title}<div class="s2-tiles">${tiles}</div></div></section>`;
  }
  function productRow(sec, title, list, { max = 12, moreKey = null, moreExtra = '', d = 'carrossel', dm = 'carrossel', cls = '' } = {}) {
    if (!list.length) return '';
    const shown = list.slice(0, max), dd = look(sec, 'display') && look(sec, 'display') !== 'painel' ? look(sec, 'display') : d, mm = look(sec, 'displayM') || dm;
    const right = `<div class="s2-head-r">${dd === 'carrossel' && !rowsMode() ? railNav() : ''}${moreKey !== undefined && list.length > shown.length ? more(moreKey, `Ver tudo (${list.length})`, moreExtra) : ''}</div>`;
    return headed(sec, `s2-prow${cls}`, title, items(shown, { d: dd, dm: mm }), right);
  }
  function bestsellers(sec) {
    const list = ranked(sec.exclude);
    return productRow(sec, sec.title || 'Mais vendidos', list, { moreKey: null, moreExtra: ' data-sort="vendidos"', cls: ' is-rank' });
  }
  function featured(sec, ctx) {
    if (layout().featured === false) return '';
    const title = sec.title || layout().home?.featuredTitle || '', k = kind();
    if (k === 'marca') {
      const has = ctx.featured.length >= 2, list = (has ? ctx.featured : sortAll()).slice(0, 6);
      if (!list.length) return '';
      const body = items(list, { d: look(sec, 'display') || 'grade', dm: look(sec, 'displayM') || 'grade', cls: 's2-picks', style: `--cols:${Math.max(4, Math.min(6, list.length))}` });
      return headed(sec, 's2-prow s2-featured is-picks', title || (has ? `Escolhas da ${shortName()}` : 'Nossos produtos'), body);
    }
    if (ctx.featured.length < (k === 'shopping' ? 2 : 1)) return '';
    return productRow(sec, title || 'Destaques', ctx.featured, { d: k === 'direto' ? 'grade' : 'carrossel', dm: k === 'direto' ? 'grade' : 'carrossel', cls: ' s2-featured', max: k === 'direto' ? 8 : 12 });
  }
  function collection(sec) {
    const c = p.collections().find(x => x.id === sec.collection);
    if (!c) return '';
    const key = `col:${c.id}`, list = p.members(c), k = kind(), title = sec.title || c.name;
    if (!list.length) return '';
    const d = look(sec, 'display') || (k === 'shopping' ? 'painel' : k === 'marca' ? 'carrossel' : 'grade');
    if (d !== 'painel') return productRow(sec, title, list, { max: k === 'marca' ? 12 : 8, moreKey: key, d, dm: look(sec, 'displayM') || (d === 'grade' ? 'grade' : 'carrossel'), cls: k === 'marca' ? ' is-tall' : '' });
    // Departamento (Shopping): nome, quantidade e menor preço reais, "Ver mais" e os primeiros produtos.
    const id = hid(), info = c.text || `${plural(list.length, 'produto', 'produtos')} · a partir de ${money(fromPrice(list))}`;
    return `<section ${secAttrs(sec, 's2-dept')} aria-labelledby="${id}"><div class="s2-wrap"><div class="s2-dept-in"><div class="s2-dept-intro"><h2 id="${id}"${titleStyle(sec)}>${esc(title)}</h2><p>${esc(info)}</p>${more(key)}</div>${items(list.slice(0, rowsMode() ? 4 : 8), { d: 'painel', dm: look(sec, 'displayM') || 'carrossel' })}</div></div></section>`;
  }
  // Coleções em destaque (Vitrine): as escolhidas pelo lojista ou as duas maiores categorias com foto.
  function spotlights(sec) {
    const all = cats(), chosen = (sec.collections || []).map(id => all.find(c => c.col?.id === id)).filter(Boolean);
    const list = chosen.length ? chosen.slice(0, 3) : all.filter(c => coverOf(c)).sort((a, b) => b.items.length - a.items.length).slice(0, 2);
    if (!chosen.length && list.length < 2) return '';
    const split = look(sec, 'split') || 'iguais';
    return `<section ${secAttrs(sec, 's2-spots')} data-split="${split}" aria-label="${esc(sec.title || 'Coleções em destaque')}"><div class="s2-wrap s2-spots-in" data-n="${list.length}">${list.map(c => {
      const src = coverOf(c), text = c.text || `${plural(c.items.length, 'produto', 'produtos')} · a partir de ${money(fromPrice(c.items))}`;
      return `<article class="s2-spot mo-reveal${src ? '' : ' is-text'}"><div class="s2-spot-copy"><h2>${esc(c.name)}</h2><p>${esc(text)}</p><button type="button" class="s2-outline mo-press" data-cat="${esc(c.key)}" aria-label="Ver ${esc(c.name)}"><span class="s2-d">Ver ${esc(c.name.toLowerCase())}</span>${IC.arrow}</button></div>${src ? `<span class="s2-spot-img mo-img"><img src="${esc(src)}" alt="" loading="lazy" decoding="async"></span>` : ''}</article>`;
    }).join('')}</div></section>`;
  }
  // Sobre a loja: só com texto real (o do bloco ou as boas-vindas). Endereço, horário e formas de receber vêm das configurações.
  function story(sec) {
    const c = cat(), text = String(sec.text || c.welcomeText || '').trim();
    if (!text) return '';
    const own = imageOf(sec.image), mosaic = own ? [] : cats().map(x => coverOf(x)).filter(Boolean).slice(0, 3);
    const img = own ? `<span class="s2-story-img mo-img"><img src="${esc(own)}" alt="" loading="lazy" decoding="async"></span>`
      : mosaic.length >= 3 ? `<span class="s2-story-img is-mosaic">${mosaic.map(src => `<span class="mo-img"><img src="${esc(src)}" alt="" loading="lazy" decoding="async"></span>`).join('')}</span>` : '';
    const modes = [...new Set(h.modes().map(m => m.type === 'delivery' ? 'Entrega' : 'Retirada'))];
    const facts = [c.address ? [I.pin, c.address] : null, c.openingHours ? [I.clock, c.openingHours] : null, modes.length ? [I.bag, modes.join(' ou ')] : null].filter(Boolean);
    const wa = sec.button !== 'nenhum' && h.phoneOk() ? `<a class="s2-outline mo-press" href="${esc(window.StoreKit.whatsappChatUrl(h.storePhone()))}" target="_blank" rel="noopener">${I.wa}<span>Falar com a loja</span></a><p class="s2-fine">Abre o WhatsApp da loja. O pedido só é confirmado pela loja.</p>` : '';
    const id = hid();
    return `<section ${secAttrs(sec, `s2-story mo-reveal${img ? '' : ' is-text'}`)} aria-labelledby="${id}"><div class="s2-wrap s2-story-in">${img}<div class="s2-story-copy"><span class="s2-kicker">Sobre a loja</span><h2 id="${id}"${titleStyle(sec)}>${esc(sec.title || c.publicName || 'Nossa loja')}</h2><p>${esc(text)}</p>${facts.length ? `<ul class="s2-facts">${facts.map(([icon, t]) => `<li>${icon}<span>${esc(t)}</span></li>`).join('')}</ul>` : ''}${wa}</div></div></section>`;
  }

  /* ---------- Listagem com filtro e ordenação ---------- */
  const SORTS = () => ({ relevantes: 'Mais relevantes', menor: 'Menor preço', maior: 'Maior preço', nome: 'Nome (A a Z)', ...(ranked().length ? { vendidos: 'Mais vendidos' } : {}) });
  // Três faixas de preço com os preços reais, em valores redondos (múltiplos de 5).
  function bands(base) {
    const v = base.map(priceOf).filter(n => n > 0).sort((a, b) => a - b);
    if (v.length < 6) return [];
    const r = x => Math.max(5, Math.round(x / 5) * 5), a = r(v[Math.floor(v.length / 3)]), b = Math.max(a + 5, r(v[Math.floor(v.length * 2 / 3)]));
    if (a >= v[v.length - 1] || b >= v[v.length - 1]) return [];
    return [{ id: 'ate', label: `Até ${money(a)}`, test: x => x <= a }, { id: 'meio', label: `${money(a)} a ${money(b)}`, test: x => x > a && x <= b }, { id: 'acima', label: `Acima de ${money(b)}`, test: x => x > b }];
  }
  function filtered(base) {
    const terms = norm(api.query()).split(/\s+/).filter(Boolean), band = st.price ? bands(base).find(b => b.id === st.price) : null;
    const groups = st.fc.size ? cats().filter(c => st.fc.has(c.key)).map(c => new Set(c.items.map(i => i.id))) : [];
    let list = base.filter(i => (!groups.length || groups.some(g => g.has(i.id))) && (!st.hideOut || !h.soldOut(i)) && (!band || band.test(priceOf(i)))
      && terms.every(t => norm(`${i.productName} ${h.categoryName(i.category)} ${i.description || ''}`).includes(t)));
    if (st.sort === 'menor') list = [...list].sort((a, b) => priceOf(a) - priceOf(b));
    else if (st.sort === 'maior') list = [...list].sort((a, b) => priceOf(b) - priceOf(a));
    else if (st.sort === 'nome') list = [...list].sort((a, b) => String(a.productName).localeCompare(String(b.productName), 'pt-BR'));
    else if (st.sort === 'vendidos') { const rank = new Map(ranked().map((i, k) => [i.id, k])); list = [...list].sort((a, b) => (rank.get(a.id) ?? 1e6) - (rank.get(b.id) ?? 1e6)); }
    return list;
  }
  function active(base) {
    const b = st.price ? bands(base).find(x => x.id === st.price) : null;
    return [...cats().filter(c => st.fc.has(c.key)).map(c => [`fc:${c.key}`, c.name]), ...(b ? [['preco', b.label]] : []), ...(st.hideOut ? [['disp', 'Sem esgotados']] : [])];
  }
  function listing(title, base, { h1 = false, block = '', eager = 0 } = {}) {
    const q = api.query(), list = filtered(base), shown = list.slice(0, st.limit), f = active(base), tag = h1 ? 'h1' : 'h2';
    const tools = base.length >= 8 ? `<div class="s2-tools"><button type="button" class="s2-tool mo-press" data-s2="filter" aria-haspopup="dialog">${IC.filter}<span>Filtrar${f.length ? ` (${f.length})` : ''}</span>${IC.down}</button><button type="button" class="s2-tool mo-press" data-s2="sort" aria-haspopup="dialog">${IC.sort}<span><span class="s2-d">Ordenar por: </span>${esc(SORTS()[st.sort] || SORTS().relevantes)}</span>${IC.down}</button></div>` : '';
    const chips = f.length ? `<div class="s2-active">${f.map(([k, l]) => `<button type="button" class="mo-press" data-s2="unfilter" data-k="${esc(k)}">${esc(l)}${I.x}<span class="sf-sr">Remover filtro</span></button>`).join('')}<button type="button" class="s2-link" data-s2="unfilter" data-k="todos">Limpar filtros</button></div>` : '';
    const empty = `<div class="s2-empty"><h3>${q ? `Nada encontrado para “${esc(q)}”.` : 'Nenhum produto com esses filtros.'}</h3><p>Tente outra palavra ou tire um filtro.</p><button type="button" class="s2-ghost mo-press" data-s2="reset">Ver todos os produtos</button></div>`;
    const grid = rowsMode(base) ? `<div class="s2-rows">${shown.map(row).join('')}</div>` : `<div class="s2-items s2-grid" data-d="grade" data-dm="grade">${shown.map((i, k) => card(i, { eager: k < eager })).join('')}</div>`;
    const rest = list.length - shown.length;
    return `<section class="s2-catalog"${block ? ` data-block="${esc(block)}"` : ''} aria-labelledby="s2-cat-t"><div class="s2-wrap"><div class="s2-cat-head"><div><${tag} id="s2-cat-t" tabindex="-1">${esc(q ? 'Resultados da busca' : title)}</${tag}><p class="s2-count" role="status">${plural(list.length, 'produto', 'produtos')}</p></div>${tools}</div>${chips}${list.length ? grid : empty}${rest > 0 ? `<div class="s2-more-wrap"><button type="button" class="s2-ghost s2-wide mo-press" data-s2="more">Mostrar mais produtos <span class="s2-muted">(${rest} restantes)</span></button></div>` : ''}</div></section>`;
  }
  function listPage() {
    const key = api.category(), title = key ? nameOf(key) : 'Todos os produtos';
    const crumbs = `<nav class="s2-crumbs s2-wrap" aria-label="Você está em"><button type="button" data-s2="home">Início</button>${IC.right}<span aria-current="page">${esc(api.query() ? 'Busca' : title)}</span></nav>`;
    return crumbs + listing(title, itemsOf(key), { h1: true });
  }

  /* ---------- Página: seções do layout na ordem do lojista ---------- */
  function home(ctx) {
    const key = `${api.category()}|${api.query()}|${st.list}`;
    if (key !== st.key) { if (st.key !== null && st.key.split('|')[0] !== api.category()) st.fc.clear(); st.limit = BATCH; st.key = key; }
    const k = kind(), q = api.query(), category = api.category();
    const secs = p.homeSections();
    if (k === 'direto') {
      // Essencial: faixa e banner continuam; a lista muda com a categoria e a busca.
      if (q || category) return listing(q ? 'Resultados da busca' : nameOf(category), itemsOf(category), { h1: true });
    } else if (q || category || st.list) return listPage();
    // Sem nenhuma seção visível que leve aos produtos (o lojista ocultou tudo), a lista completa entra no fim.
    let first = true, hasAll = false;
    const html = secs.map((s, n) => {
      const isFirst = first; if (s.type !== 'strip') first = false;
      if (s.type === 'strip') return n === 0 ? '' : strip(s);
      if (s.type === 'banners') return bannersSec(s, isFirst);
      if (s.type === 'banner') return `<div class="s2-wrap s2-bannerblock">${p.bannerBlock(s)}</div>`;
      if (s.type === 'loyalty') return `<div class="s2-wrap s2-bannerblock">${p.loyaltyBlock(s)}</div>`;
      if (s.type === 'categories') return categories(s);
      if (s.type === 'bestsellers') return bestsellers(s);
      if (s.type === 'featured') return featured(s, ctx);
      if (s.type === 'collection') return collection(s);
      if (s.type === 'spotlights') return spotlights(s);
      if (s.type === 'story') return story(s);
      if (s.type === 'all') {
        hasAll = true;
        if (k === 'marca') return `<div ${secAttrs(s, 's2-call')}><button type="button" class="s2-btn mo-press" data-s2="all">Ver toda a loja <span class="s2-muted-on">(${plural(live().length, 'produto', 'produtos')})</span>${IC.arrow}</button></div>`;
        return listing(s.title || 'Todos os produtos', sortAll(), { block: s.id, h1: k === 'direto', eager: isFirst || k === 'direto' ? 2 : 0 });
      }
      return '';
    }).join('');
    const sr = k === 'shopping' ? `<h1 class="sf-sr">${esc(cat().publicName || 'Loja')}</h1>` : '';
    const reach = hasAll || /data-item=|data-s2="all"|data-cat="/.test(html);
    return sr + html + (reach ? '' : listing('Todos os produtos', sortAll(), { h1: true }));
  }

  /* ---------- Cabeçalho ---------- */
  function header() {
    const c = cat(), name = c.publicName || 'Loja', n = api.count(), q = api.query(), cur = api.category(), t = th(), k = kind(), list = cats();
    const long = name.length > 22, logo = c.logoUrl ? `<span class="s2-logo"><img src="${esc(c.logoUrl)}" alt="${t.header.name === false ? esc(name) : ''}"></span>` : '';
    const brand = `<button type="button" class="s2-brand${long ? ' is-long' : ''}" data-s2="home" aria-label="${esc(name)}, página inicial">${logo}<span class="s2-name${t.header.name === false && c.logoUrl ? ' sf-sr' : ''}">${esc(name)}</span></button>`;
    const placeholder = k === 'shopping' ? 'Buscar produtos e categorias' : k === 'marca' ? `Buscar em ${shortName()}` : 'Buscar produtos';
    const search = `<label class="s2-search">${I.search}<span class="sf-sr">Buscar produtos</span><input type="search" id="sf-search" value="${esc(q)}" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="search"></label>`;
    const cart = `<button type="button" class="s2-icon s2-cart sf-cart-btn mo-press" data-go="cart" aria-label="${n ? `Ver sacola com ${n} ${n === 1 ? 'item' : 'itens'}` : 'Sacola vazia'}">${k === 'direto' ? I.bag : IC.cart}<span class="sf-cart-n" ${n ? '' : 'hidden'}>${n > 99 ? '99+' : n}</span></button>`;
    const menu = list.length > 1 ? `<button type="button" class="s2-icon s2-menu mo-press" data-s2="menu" aria-haspopup="dialog" aria-label="Abrir categorias">${IC.menu}</button>` : '<span class="s2-menu" aria-hidden="true"></span>';
    const link = x => `<button type="button" data-cat="${esc(x.key)}" aria-pressed="${cur === x.key}">${esc(x.name)}</button>`;
    let nav = '';
    if (list.length > 1) {
      const links = list.map(link).join(''), all = `<button type="button" data-cat="" aria-pressed="${!cur}">Tudo</button>`;
      if (t.header.nav === 'faixa') nav = `<nav class="s2-band" aria-label="Departamentos"><div class="s2-wrap s2-band-in"><button type="button" class="s2-allcats s2-d mo-press" data-s2="menu" aria-haspopup="dialog">${IC.menu}<span>Todas as categorias</span></button><span class="s2-sep s2-d" aria-hidden="true"></span><div class="s2-links">${links}</div></div></nav>`;
      else {
        const shared = t.header.mobileNav === 'texto' || !t.header.mobileNav;
        nav = `<nav class="s2-nav${shared ? '' : ' s2-d'}" aria-label="Categorias"><div class="s2-wrap s2-nav-in"><button type="button" class="s2-catsbtn s2-d mo-press" data-s2="menu" aria-haspopup="dialog">${IC.menu}<span>Categorias</span>${IC.down}</button><div class="s2-links${t.header.nav === 'links' ? ' has-ink' : ''}">${t.header.nav === 'botao' ? all : ''}${links}</div></div></nav>`;
        if (!shared) nav += `<nav class="s2-chips s2-m" data-kind="${t.header.mobileNav}" aria-label="Categorias"><div class="s2-chips-in">${list.map(x => {
          const src = t.header.mobileNav === 'fotos' ? coverOf(x) : '', face = src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : x.icon && CAT[x.icon] ? CAT[x.icon] : `<span class="s2-ini">${esc(api.initials(x.name))}</span>`;
          return `<button type="button" class="mo-press" data-cat="${esc(x.key)}" aria-pressed="${cur === x.key}"><span class="s2-chip-ico">${face}</span><span>${esc(x.name)}</span></button>`;
        }).join('')}</div></nav>`;
      }
    }
    const secs = p.homeSections(), top = secs[0]?.type === 'strip' ? strip(secs[0]) : '';
    return `${top}<header class="s2-hd"><div class="s2-wrap s2-hd-row">${menu}${brand}${search}<div class="s2-actions">${p.accountButtons()}${cart}</div></div>${nav}</header>`;
  }

  /* ---------- Rodapé: só informação real da loja ---------- */
  function footer() {
    const c = cat(), K = window.StoreKit, name = c.publicName || 'Loja', ig = h.instagram();
    const modes = [...new Set(h.modes().map(m => m.type === 'delivery' ? 'Entrega' : 'Retirada'))], pays = h.paymentOptions().map(x => K.PAYMENT_LABELS[x]).filter(Boolean);
    const contact = [h.phoneOk() ? `<li><a href="${esc(K.whatsappChatUrl(h.storePhone()))}" target="_blank" rel="noopener">${I.wa}<span>WhatsApp</span></a></li>` : '', ig ? `<li><a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener">${I.insta}<span>@${esc(ig)}</span></a></li>` : '',
      c.address ? `<li>${I.pin}<span>${esc(c.address)}</span></li>` : '', c.openingHours ? `<li>${I.clock}<span>${esc(c.openingHours)}</span></li>` : ''].filter(Boolean).join('');
    const service = [modes.length ? `<li><span>${esc(modes.join(' · '))}</span></li>` : '', pays.length ? `<li><span>${esc(pays.join(' · '))}</span></li>` : ''].filter(Boolean).join('');
    return `<footer class="s2-ft"><div class="s2-wrap s2-ft-in"><div class="s2-ft-brand"><b>${esc(name)}</b>${c.welcomeText ? `<p>${esc(c.welcomeText)}</p>` : ''}</div>${contact ? `<div><h2>Atendimento</h2><ul>${contact}</ul></div>` : ''}${service ? `<div><h2>Receber e pagar</h2><ul>${service}</ul></div>` : ''}${h.orders() ? '<div><button type="button" class="s2-link" data-go="orders">Meus pedidos</button></div>' : ''}</div><p class="s2-made s2-wrap"><img src="./assets/veconi-symbol.svg" alt="" width="16" height="16"><span>Loja criada com VECONI</span></p></footer>`;
  }

  /* ---------- Gavetas: categorias, filtro e ordem (dialog nativo: foco preso, Esc e fundo inerte) ---------- */
  function sheetHtml(type) {
    const head = (title, sub = '') => `<header class="s2-sh-head"><div><h2 id="s2-sh-t">${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button type="button" class="s2-icon mo-press" data-s2="close" aria-label="Fechar">${I.x}</button></header>`;
    if (type === 'menu') return head('Categorias') + `<div class="s2-sh-body"><ul class="s2-menu-list"><li><button type="button" data-s2="all">Todos os produtos<span>${live().length}</span></button></li>${cats().map(c => `<li><button type="button" data-cat="${esc(c.key)}">${esc(c.name)}<span>${c.items.length}</span></button></li>`).join('')}</ul></div>`;
    if (type === 'sort') return head('Ordenar por') + `<div class="s2-sh-body" role="radiogroup" aria-label="Ordenar por">${Object.entries(SORTS()).map(([k, l]) => `<button type="button" role="radio" class="s2-opt" aria-checked="${st.sort === k}" data-s2="sort-pick" data-v="${k}"><span>${l}</span>${st.sort === k ? IC.check : ''}</button>`).join('')}${ranked().length ? '<p class="s2-fine">“Mais vendidos” usa as vendas registradas pela loja nos últimos 90 dias.</p>' : ''}</div>`;
    const base = listBase(), groups = api.category() ? [] : cats(), b = bands(base);
    return head('Filtrar') + `<div class="s2-sh-body">${groups.length > 1 ? `<fieldset><legend>Categoria</legend>${groups.map(c => `<label class="s2-check"><input type="checkbox" data-f="fc" value="${esc(c.key)}" ${st.fc.has(c.key) ? 'checked' : ''}><span>${esc(c.name)}</span><small>${c.items.length}</small></label>`).join('')}</fieldset>` : ''}
      ${b.length ? `<fieldset><legend>Preço</legend><label class="s2-check"><input type="radio" name="s2-preco" data-f="preco" value="" ${st.price ? '' : 'checked'}><span>Qualquer preço</span></label>${b.map(x => `<label class="s2-check"><input type="radio" name="s2-preco" data-f="preco" value="${x.id}" ${st.price === x.id ? 'checked' : ''}><span>${esc(x.label)}</span></label>`).join('')}</fieldset>` : ''}
      <fieldset><legend>Disponibilidade</legend><label class="s2-check"><input type="checkbox" data-f="disp" ${st.hideOut ? 'checked' : ''}><span>Esconder esgotados</span></label></fieldset></div>
      <footer class="s2-sh-foot"><button type="button" class="s2-ghost mo-press" data-s2="unfilter" data-k="todos">Limpar</button><button type="button" class="s2-btn mo-press" data-s2="close">${seeLabel()}</button></footer>`;
  }
  const listBase = () => itemsOf(api.category());
  const seeLabel = () => { const n = filtered(listBase()).length; return `Ver ${plural(n, 'produto', 'produtos')}`; };
  function openSheet(type, opener) {
    closeSheet(false);
    const d = document.createElement('dialog');
    d.className = `s2-sheet${type === 'menu' ? ' is-side' : ''}`; d.setAttribute('aria-labelledby', 's2-sh-t'); d.innerHTML = sheetHtml(type); d.dataset.type = type;
    d.addEventListener('close', () => { d.remove(); if (st.dialog === d) st.dialog = null; if (!d.dataset.quiet && opener?.isConnected) opener.focus({ preventScroll: true }); });
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('change', e => {
      const f = e.target.dataset.f; if (!f) return;
      if (f === 'fc') { if (e.target.checked) st.fc.add(e.target.value); else st.fc.delete(e.target.value); }
      if (f === 'preco') st.price = e.target.value;
      if (f === 'disp') st.hideOut = e.target.checked;
      st.limit = BATCH; api.paint();
      const see = d.querySelector('.s2-sh-foot [data-s2="close"]'); if (see) see.textContent = seeLabel();
    });
    (api.root.querySelector('.sf') || api.root).append(d); st.dialog = d; d.showModal();
  }
  function closeSheet(focusBack = true) {
    const d = st.dialog; if (!d) return;
    st.dialog = null;
    if (!focusBack) d.dataset.quiet = '1';
    if (d.open) d.close(); else d.remove();
  }

  /* ---------- Navegação: categoria, lista completa e início ---------- */
  function scrollToMain() {
    const main = api.root.querySelector('#sf-main'), hd = api.root.querySelector('.s2-hd');
    if (!main) return;
    const top = main.getBoundingClientRect().top - (hd?.offsetHeight || 0);
    if (top < 0) scrollTo({ top: scrollY + top, behavior: 'instant' });
  }
  function select(key, { list = false, sort = '' } = {}) {
    const main = api.root.querySelector('#sf-main'), cur = api.category(), order = ['', ...cats().map(c => c.key)];
    const dir = Math.sign(order.indexOf(key) - order.indexOf(cur)) || (list ? 1 : 0);
    st.list = list && !key; st.limit = BATCH; if (key !== cur) st.fc.clear();
    if (sort && SORTS()[sort]) st.sort = sort;
    if (api.query()) { api.clearSearch(); const input = api.root.querySelector('#sf-search'); if (input) input.value = ''; }
    scrollToMain();
    const run = () => api.setCategory(key);
    if (window.MO && main) window.MO.swap(main, run, { dir }); else run();
    if (key || st.list) api.root.querySelector('#s2-cat-t')?.focus({ preventScroll: true });
  }
  function goHome() { st.list = false; select(''); scrollTo({ top: 0, behavior: 'instant' }); }
  // Banner "Catálogo" e "Ver produtos": no Essencial a lista já está na página; nas outras, abre a lista completa.
  function showAll() {
    if (kind() !== 'direto') return select('', { list: true });
    if (api.category() || api.query()) select('');
    api.root.querySelector('.s2-catalog')?.scrollIntoView({ block: 'start' });
    api.root.querySelector('#s2-cat-t')?.focus({ preventScroll: true });
  }
  function onClick(event) {
    // A raiz .sf também leva data-s2 (nome da estrutura): só conta o botão de ação.
    const t = event.target, a = t.closest('[data-s2]:not(.sf)');
    if (a) {
      const act = a.dataset.s2;
      if (act === 'menu' || act === 'filter' || act === 'sort') { openSheet(act, a); return true; }
      if (act === 'close') { closeSheet(); return true; }
      if (act === 'home') { closeSheet(false); goHome(); return true; }
      if (act === 'all') { closeSheet(false); if (kind() === 'direto') showAll(); else select('', { list: true, sort: a.dataset.sort || '' }); return true; }
      if (act === 'sort-pick') { st.sort = a.dataset.v; st.limit = BATCH; closeSheet(false); api.paint(); api.root.querySelector('#s2-cat-t')?.focus({ preventScroll: true }); return true; }
      if (act === 'unfilter' || act === 'reset') {
        const k = act === 'reset' ? 'todos' : a.dataset.k;
        if (k === 'todos') { st.fc.clear(); st.price = ''; st.hideOut = false; if (act === 'reset' && api.query()) { api.clearSearch(); const input = api.root.querySelector('#sf-search'); if (input) input.value = ''; } }
        else if (k.startsWith('fc:')) st.fc.delete(k.slice(3)); else if (k === 'preco') st.price = ''; else st.hideOut = false;
        st.limit = BATCH; api.paint();
        if (st.dialog?.dataset.type === 'filter') { st.dialog.innerHTML = sheetHtml('filter'); st.dialog.querySelector('[data-k="todos"]')?.focus(); }
        else api.root.querySelector('#s2-cat-t')?.focus({ preventScroll: true });
        return true;
      }
      if (act === 'more') {
        const shown = api.root.querySelectorAll('#sf-main .s2-catalog [data-item]').length;
        st.limit += BATCH; api.paint();
        const fresh = [...api.root.querySelectorAll('#sf-main .s2-catalog [data-item]')].slice(shown);
        fresh[0]?.querySelector('[data-open]')?.focus({ preventScroll: true });
        const M = window.MO;
        if (M && !M.reduced()) fresh.slice(0, 6).forEach((el, k) => el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: M.ms(200, el), delay: k * 25, easing: M.OUT, fill: 'backwards' }));
        return true;
      }
      return false;
    }
    const c = t.closest('[data-cat]');
    if (c) { closeSheet(false); select(c.dataset.cat); return true; }
    return false;
  }

  /* ---------- Depois de cada desenho: trilhos, carrossel, fotos e categoria ativa ---------- */
  function painted() {
    const root = api.root, M = window.MO, cur = api.category();
    st.cleanups.forEach(fn => { try { fn(); } catch { /* já saiu da página */ } }); st.cleanups = [];
    if (st.dialog && !st.dialog.isConnected) st.dialog = null;
    root.querySelectorAll('.s2-hd [data-cat]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cat === cur)));
    if (!M) return true;
    const ink = root.querySelector('.s2-links.has-ink'), on = ink?.querySelector('[aria-pressed="true"]');
    if (ink) { if (on) M.ink(ink, on); const line = ink.querySelector('.mo-ink'); if (line) line.style.opacity = on ? '1' : '0'; }
    root.querySelectorAll('#sf-main .mo-car').forEach(sec => { if (sec.querySelector('.mo-car-track')?.children.length) st.cleanups.push(M.carousel(sec, { autoplay: sec.classList.contains('is-auto') && !api.preview, interval: 6000 })); });
    root.querySelectorAll('#sf-main .s2-prow').forEach(sec => { if (sec.querySelector('.mo-car-rail [data-item]') && sec.querySelector('[data-rail]')) st.cleanups.push(M.rail(sec)); });
    M.images(root);
    return true;
  }
  function setup() {
    // O voo até a sacola acontece fora da loja (no body): a cor vem da marca.
    document.documentElement.style.setProperty('--mo-ghost-bg', th().colors.accent || '#6d28d9');
    return painted();
  }
  // Carrinho mudou: só o botão dos cartões daquele produto muda (sem redesenhar, a transição "+ vira quantidade" aparece).
  function paintCart(itemId) {
    const n = api.count();
    api.root.querySelector('.s2-hd .s2-cart')?.setAttribute('aria-label', n ? `Ver sacola com ${n} ${n === 1 ? 'item' : 'itens'}` : 'Sacola vazia');
    const sel = itemId ? `#sf-main [data-item="${CSS.escape(itemId)}"]` : '#sf-main [data-item]';
    for (const el of api.root.querySelectorAll(sel)) {
      const item = cat().items.find(i => String(i.id) === el.dataset.item), btn = el.querySelector('.s2-add');
      if (!item || !btn) continue;
      const qty = h.qtyForItem(item);
      btn.classList.toggle('has-qty', qty > 0); btn.querySelector('.mo-add-qty').textContent = qty || '';
      btn.setAttribute('aria-label', addLabel(item, qty));
    }
    return true;
  }
  // Adicionou: o carrinho já mudou; aqui só o aviso e o movimento (A pula, B voa "+1", C voa a foto).
  function added(item, btn, variant) {
    api.toast(`${item.productName}${variant ? ` (${variant.displayName})` : ''} está na sacola.`);
    const M = window.MO, cart = api.root.querySelector('.s2-hd .s2-cart'), badge = cart?.querySelector('.sf-cart-n');
    if (!M || M.reduced() || !cart) return true;
    const arrive = () => { M.bump(cart.querySelector('svg') || cart, 1.15); if (badge && !badge.hidden) badge.animate([{ opacity: 0, scale: .5 }, { opacity: 1, scale: 1 }], { duration: M.ms(200, badge), easing: M.POP }); };
    if (kind() === 'direto' || !btn) { if (btn) M.bump(btn, 1.12); arrive(); return true; }
    const image = kind() === 'marca' ? (btn.closest('[data-item]')?.querySelector('.s2-img img')?.currentSrc || '') : '';
    M.fly(btn, cart, { image, label: '+1' }).then(ok => { if (ok) arrive(); });
    return true;
  }
  function rootAttrs() {
    const v = p.theme(), t = v.theme, info = t.card.info;
    return ` data-s2="${t.template}" data-mo="${MOTION[t.template] || 'b'}" data-card="${t.card.style}" data-size="${t.card.size}" data-ratio="${t.card.ratio}" data-btn="${t.card.button || 'mais'}" data-radius="${t.card.radius || 'suave'}" data-font="${t.font}" data-logo="${t.header.logo}" data-align="${t.header.align}" data-price="${t.price}" data-points="${t.points}" data-dark="${t.dark}"${v.darkPage ? ' data-page="dark"' : ''}${info.stock ? '' : ' data-hide-stock'}${info.options ? '' : ' data-hide-options'}`;
  }
  return { header, home, footer, onClick, setup, painted, paintCart, added, rootAttrs, select, showAll };
}
