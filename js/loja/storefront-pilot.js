// VECONI Loja Online — novidades do piloto: visual Vitrine, banners universais, acesso do cliente
// (telefone + senha) e troca de pontos. Só carrega quando a publicação traz storefrontPilot, ou seja,
// em empresas liberadas no painel master. A compra em reais continua no fluxo atual da loja.
// Templates (Essencial, Criativo, Imersivo): só quando o layout publicado traz "theme"; sem ele, o visual Vitrine de antes.
import '../../functions/src/shared/storefront-theme.js?v=24230-studio';
const B = window.StoreBanners;
const T = window.StorefrontTheme;
const TPL_CSS = { base: './css/store-templates.css?v=24230-studio', essencial: './css/store-tpl-essencial.css?v=24228-loja', criativo: './css/store-tpl-criativo.css?v=24228-loja', imersivo: './css/store-tpl-imersivo.css?v=24225-enq' };
// Loja 2.0 (Essencial, Shopping e Vitrine): CSS, movimento e desenho próprios, baixados só por essas lojas.
const V2_CSS = './css/store-v2.css?v=loja2', MOTION_CSS = './css/motion.css?v=loja2';
const cssLoads = new Map();
// Só o CSS do template em uso é baixado. A primeira pintura espera o arquivo (no máximo 1,5 s) para não piscar sem estilo.
function loadCss(href) {
  if (cssLoads.has(href)) return cssLoads.get(href);
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = href;
  const done = new Promise(resolve => { link.onload = link.onerror = resolve; setTimeout(resolve, 1500); });
  document.head.appendChild(link); cssLoads.set(href, done); return done;
}
const svg = path => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const ICON = {
  coin: svg('<circle cx="12" cy="12" r="8.5"/><path d="M14.6 9.4c-.5-.7-1.4-1.1-2.6-1.1-1.5 0-2.5.8-2.5 1.9 0 2.6 5.2 1.3 5.2 3.9 0 1.1-1.1 1.9-2.7 1.9-1.3 0-2.3-.5-2.8-1.3M12 6.8v1.5M12 15.9v1.4"/>'),
  user: svg('<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>'),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>')
};
const pts = n => `${Number(n || 0).toLocaleString('pt-BR')} pts`;
const when = iso => { const d = new Date(iso); if (Number.isNaN(+d)) return ''; return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }).replace('.', ''); };
const hour = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch { /* navegação privada */ } }
};
function deviceId() {
  let id = store.get('veconi:storeDevice');
  if (!/^[a-f0-9]{32}$/.test(id || '')) { id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); store.set('veconi:storeDevice', id); }
  return id;
}
const codeOf = error => String(error?.code || '').replace(/^functions\//, '');
const SAFE = new Set(['unauthenticated', 'failed-precondition', 'resource-exhausted', 'invalid-argument', 'already-exists', 'permission-denied', 'not-found', 'aborted']);
const messageOf = (error, fallback) => SAFE.has(codeOf(error)) && error?.message ? String(error.message).slice(0, 240) : (navigator.onLine === false ? 'Sem conexão. Tente de novo quando a internet voltar.' : fallback);
const offerPoints = row => { const p = row?.onlineLoyaltyOffer?.unitPoints; return Number.isSafeInteger(p) && p > 0 ? p : 0; };
export const itemPoints = item => {
  if (item?.productType !== 'variable') return offerPoints(item);
  const list = (item.variants || []).filter(v => v.active !== false).map(offerPoints).filter(Boolean);
  return list.length ? Math.min(...list) : 0;
};
const STATUS = order => {
  if (order.orderStatus === 'entregue') return ['ok', 'Resgate confirmado.'];
  if (order.orderStatus === 'cancelado') return order.refundStatus === 'completed' ? ['muted', 'Resgate estornado. Os pontos voltaram para o seu saldo.'] : ['muted', 'Solicitação cancelada.'];
  if (order.orderStatus === 'expirado') return ['muted', 'Solicitação encerrada.'];
  if (order.stockHoldState === 'review_required') return ['wait', 'A loja precisa conferir este pedido.'];
  if (order.stockHoldState === 'held') return ['wait', `Aguardando a loja. Produtos separados até ${hour(order.reservationExpiresAt)}. Os pontos só saem quando a loja confirmar.`];
  return ['wait', 'Aguardando a loja. O prazo da reserva terminou, mas a loja ainda pode confirmar se houver estoque e pontos.'];
};
const MOVES = { earned: 'Pontos da compra', redeemed: 'Resgate', expired: 'Pontos vencidos', redemption_reversed: 'Estorno de resgate', adjusted: 'Ajuste da loja' };

export function createPilot(api) {
  const { esc, I, preview } = api;
  const cat = () => api.catalog();
  const flags = () => cat()?.storefrontPilot || {};
  const access = () => flags().consumerAccess === true;
  const loyalty = () => flags().onlineLoyalty === true;
  const key = () => `veconi:storeSession:${cat()?.businessId || ''}`;
  const attemptKey = () => `veconi:pointsAttempt:${api.visitToken}`;
  const s = { session: null, customer: null, wallet: null, walletAt: 0, auth: 'login', activation: '', busy: false, error: '', notice: '',
    tab: 'pontos', statement: null, history: null, quote: null, searchOpen: false, timers: [] };

  const call = async (name, data) => (await api.callable(name, { catalogToken: api.visitToken, ...data })).data;
  const accessCall = (action, data = {}) => call('storeCustomerAccess', { action, device: deviceId(), ...data });
  const pointsCall = (action, data = {}) => call('onlinePointsCheckout', { action, sessionToken: s.session?.token, ...data });
  function keep(result) { s.session = { token: result.sessionToken || s.session?.token, expiresAt: result.expiresAt }; s.customer = result.customer || s.customer; store.set(key(), s.session); }
  function forget() { s.session = null; s.customer = null; s.wallet = null; s.statement = null; s.history = null; s.quote = null; store.set(key(), null); }
  const expired = error => codeOf(error) === 'unauthenticated' && s.session;
  async function guarded(work, fallback) {
    s.busy = true; s.error = ''; api.render();
    try { return await work(); } catch (error) {
      if (expired(error)) { forget(); s.auth = 'login'; s.notice = 'Sua sessão terminou. Entre de novo.'; api.go('login'); }
      else s.error = messageOf(error, fallback);
      return null;
    } finally { s.busy = false; api.render(); }
  }
  async function refreshWallet(force = false) {
    if (!loyalty() || !s.customer || preview || (!force && Date.now() - s.walletAt < 60000)) return;
    s.walletAt = Date.now();
    try { s.wallet = (await pointsCall('wallet')).wallet; api.render(); } catch (error) { if (expired(error)) { forget(); api.render(); } }
  }

  async function init() {
    if (preview || !access()) return;
    const match = location.hash.match(/(?:^#|&)ativar=([A-Za-z0-9_-]{40,64})/);
    if (match) {
      // O código sai da barra de endereço antes de qualquer outra coisa: não fica no histórico nem é compartilhado sem querer.
      s.activation = match[1]; s.auth = 'activate';
      try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* sem histórico */ }
      api.go('login');
    }
    const saved = store.get(key());
    if (saved?.token && Date.parse(saved.expiresAt) > Date.now()) {
      s.session = saved;
      try { keep(await accessCall('session', { sessionToken: saved.token })); api.render(); void refreshWallet(true); }
      catch (error) { if (codeOf(error) === 'unauthenticated') forget(); api.render(); }
    } else if (saved) store.set(key(), null);
  }

  /* ---------- Template da loja ---------- */
  const designed = () => { const l = cat()?.storefrontLayout; return l?.version === 2 && l.theme ? l : null; };
  let look = null;
  function theme() { const l = designed(); if (!l) return null; if (look?.src !== l.theme) look = { src: l.theme, ...T.vars(l.theme) }; return look; }
  const isV2 = () => { const v = theme(); return !!v && T.isV2(v.theme.template); };
  let v2 = null, v2Loading = null;
  // A estrutura 2.0 desenha a página inteira da loja; sem ela (arquivo não chegou), a loja segue com o desenho dos templates.
  const owns = () => !!v2 && isV2();
  function loadV2() {
    v2Loading ||= Promise.all([loadCss(V2_CSS), loadCss(MOTION_CSS), import('./motion.js?v=loja2'), import('./storefront-v2.js?v=loja2')])
      .then(([, , , m]) => { v2 = m.createStructure({ api, T, B, theme, designed, collections, members, homeSections, photo, layout, bannerContext, bannerBlock, loyaltyBlock, cardBadge, cardExtra, cardPoints, accountButtons }); return v2; })
      .catch(error => { console.warn('[Loja 2.0]', error?.message); v2Loading = null; return null; });
    return v2Loading;
  }
  function ready() { const v = theme(); if (!v) return Promise.resolve(); if (isV2()) return loadV2(); return Promise.all([loadCss(TPL_CSS.base), loadCss(TPL_CSS[v.theme.template])]); }
  function rootAttrs() {
    const v = theme(); if (!v) return '';
    if (isV2()) { if (v2) return v2.rootAttrs(); void loadV2().then(m => m && api.render()); return ''; }
    void ready();
    const t = v.theme, info = t.card.info;
    return ` data-tpl="${t.template}" data-card="${t.card.style}" data-size="${t.card.size}" data-font="${t.font}" data-logo="${t.header.logo}" data-align="${t.header.align}" data-price="${t.price}" data-points="${t.points}" data-dark="${t.dark}"${v.darkPage ? ' data-page="dark"' : ''}${info.stock ? '' : ' data-hide-stock'}${info.options ? '' : ' data-hide-options'}`;
  }
  const rootStyle = () => { const v = theme(); return v ? ';' + T.style(v.vars) : ''; };
  const live = () => cat().items.filter(i => i.active !== false);
  // Na prévia o layout chega sem passar pela publicação: seções e categorias ocultas são filtradas aqui também.
  const collections = () => (designed()?.collections || []).filter(c => !c.hidden);
  function homeSections() {
    const l = designed(), cols = new Set(collections().map(c => c.id));
    const list = Array.isArray(l?.sections) ? l.sections : [{ id: 'banners', type: 'banners' }, { id: 'featured', type: 'featured' }, { id: 'all', type: 'all' }];
    return list.filter(s => !s.hidden && (s.type !== 'collection' || cols.has(s.collection)));
  }
  const members = c => T.members(c, live());
  function menu() {
    const cols = collections().filter(c => c.menu).map(c => ({ key: `col:${c.id}`, name: c.name, n: members(c).length })).filter(c => c.n);
    return cols.length ? cols : api.sections();
  }
  // Foto da loja (ou a do cadastro) com o enquadramento do lugar: ctx 'loja' (card) ou 'destaque' (seção Destaques).
  // Foto exclusiva: enquadramentos no layout publicado (o do destaque em featured). Foto do cadastro: os do produto,
  // copiados na publicação (item.imageFrames). Lojas anteriores guardavam um único enquadramento no layout: ele segue
  // valendo como reserva até o lojista ajustar de novo. A foto do cadastro do produto nunca muda.
  function photo(item, ctx = 'loja') {
    const v = theme(), p = designed()?.photos?.[item.productId];
    if (!v && !p) return null;
    const store = p?.source === 'store' && p.url;
    const own = store ? (ctx === 'destaque' && p.featured ? p.featured : p) : item.imageFrames?.[ctx] || p;
    return { src: store ? (p.thumb || p.url) : item.productImage, main: store ? p.url : '',
      pres: { fit: own?.fit || v?.theme.card.fit || 'cover', positionX: own?.positionX ?? 50, positionY: own?.positionY ?? 50, zoom: own?.zoom ?? 1, inset: own?.inset || 0 }, cut: p?.cut === true };
  }
  function cardBadge(item) {
    const p = loyalty() && theme()?.theme.points === 'selo' ? itemPoints(item) : 0;
    return p ? `<span class="tp-pts-badge">${ICON.coin}<span>${pts(p)}</span></span>` : '';
  }
  function cardExtra(item) {
    if (!theme()?.theme.card.info.desc || !item.description) return '';
    const d = String(item.description).replace(/\s+/g, ' ').trim();
    return `<span class="tp-desc">${esc(d.length > 90 ? d.slice(0, 88).trimEnd() + '…' : d)}</span>`;
  }
  const composes = category => !!theme() && (!category || String(category).startsWith('col:'));
  const HOME_LIMIT = 8;
  // Composição de cada template (estrutura, não só cor):
  // Essencial: grades tradicionais em todas as seções. Criativo: destaques em mosaico e categorias que alternam
  // carrossel em faixa colorida com grade de tamanhos variados. Imersivo: primeiro destaque em palco e fileiras em camadas.
  const SHAPE = {
    essencial: { featured: () => 'tp-grade', col: () => 'tp-grade' },
    criativo: { featured: () => 'tp-mosaic', col: n => n % 2 ? 'tp-grade tp-varied' : 'tp-rail tp-band' },
    imersivo: { featured: () => 'tp-spot', col: () => 'tp-rail tp-depth' }
  };
  // VECONI Studio: ajustes da seção (sec.look) entram como variáveis do próprio template; "Grade" ou "Carrossel" troca a forma.
  const sx = sec => T.sectionLook(sec, theme());
  const blockAttr = sec => sec?.id ? ` data-block="${esc(sec.id)}"` : '';
  const headTitle = (tag, id, title, lk) => `<${tag}${id ? ` id="${id}"` : ''} tabindex="-1"${lk.title ? ` style="${esc(lk.title)}"` : ''}>${esc(title)}</${tag}>`;
  function block(kind, title, items, card, more, n = 0, extra = '', sec = null) {
    if (!items.length) return '';
    const lk = sx(sec), base = SHAPE[theme().theme.template]?.[kind === 'featured' ? 'featured' : 'col']?.(n) || '';
    const shape = lk.display === 'carrossel' ? 'tp-rail' : lk.display === 'grade' ? 'tp-grade' : base;
    // Na grade de tamanhos variados o primeiro card ocupa duas colunas: 7 produtos fecham as fileiras.
    const shown = items.slice(0, shape.includes('tp-varied') ? HOME_LIMIT - 1 : HOME_LIMIT), id = `tp-${kind}-${Math.random().toString(36).slice(2, 7)}`;
    return `<section class="sf-section tp-sec tp-${kind} ${shape}${extra}" aria-labelledby="${id}"${blockAttr(sec)}${lk.attrs}${lk.style ? ` style="${esc(lk.style)}"` : ''}><header class="sf-section-head tp-head">${headTitle('h2', id, title, lk)}${more && items.length > shown.length ? `<button type="button" class="tp-more" data-cat="${esc(more)}">Ver todos <span>(${items.length})</span></button>` : ''}</header>
      <div class="tp-row" data-n="${shown.length}">${shown.map((i, k) => card(i, (k === 0 ? 'tp-first' : '') + (kind === 'featured' ? ' tp-feat' : ''))).join('')}</div></section>`;
  }
  function tiles(title, extra = '', sec = null) {
    const list = collections().filter(c => c.menu).map(c => ({ c, items: members(c) })).filter(x => x.items.length), lk = sx(sec);
    if (list.length < 2) return '';
    const img = items => { const i = items.find(x => photo(x)?.src || x.productImage); const src = i ? (photo(i)?.src || i.productImage) : ''; return src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : ''; };
    return `<section class="sf-section tp-sec tp-cats${extra}" aria-label="${esc(title || 'Categorias')}"${blockAttr(sec)}${lk.attrs}${lk.style ? ` style="${esc(lk.style)}"` : ''}>${title ? `<header class="sf-section-head tp-head">${headTitle('h2', '', title, lk)}</header>` : ''}<div class="tp-tiles">${list.map(({ c, items }, n) => `<button type="button" class="tp-tile" data-cat="col:${esc(c.id)}" style="--n:${n % 4}"><span class="tp-tile-img">${img(items)}</span><b>${esc(c.name)}</b><small>${items.length} ${items.length === 1 ? 'produto' : 'produtos'}</small></button>`).join('')}</div></section>`;
  }
  // Página inicial montada pelas seções do template. ctx: card(), visible() (lotes), featured e sortItems da loja.
  function home(ctx) {
    if (owns()) return v2.home(ctx);
    const category = api.category();
    if (category) {
      const c = collections().find(x => `col:${x.id}` === category);
      if (!c) return `<div class="sf-empty"><h2>Categoria indisponível</h2><button type="button" class="sf-btn sf-btn-ghost" data-cat="">Ver todos os produtos</button></div>`;
      const items = members(c);
      return `<section class="sf-section tp-sec tp-colview" aria-labelledby="tp-colview"><header class="sf-section-head tp-head"><h2 id="tp-colview" tabindex="-1">${esc(c.name)}</h2><small>${items.length} ${items.length === 1 ? 'produto' : 'produtos'}</small></header><div class="sf-grid tp-grid">${ctx.visible(items).map(i => ctx.card(i)).join('')}</div></section>`;
    }
    const secs = homeSections(), layout = designed();
    // A primeira seção depois do banner de abertura recebe tp-after-hero (o Imersivo a sobrepõe ao banner).
    let cols = 0; const hero = secs[0]?.type === 'banners' && !!banners('top');
    return secs.map((s, n) => {
      const after = hero && n === 1 ? ' tp-after-hero' : '';
      if (s.type === 'banners') return n === 0 ? '' : banners('main');
      if (s.type === 'banner') return bannerBlock(s, after);
      if (s.type === 'loyalty') return loyaltyBlock(s, after);
      if (s.type === 'featured') return layout.featured === false ? '' : block('featured', s.title || layout.home?.featuredTitle || 'Destaques', ctx.featured, ctx.card, '', 0, after, s);
      if (s.type === 'categories') return tiles(s.title, after, s);
      if (s.type === 'collection') { const c = collections().find(x => x.id === s.collection); return c ? block('col', s.title || c.name, members(c), ctx.card, `col:${c.id}`, cols++, after, s) : ''; }
      if (s.type === 'all') { const items = ctx.sortItems(live()), lk = sx(s); return items.length ? `<section class="sf-section tp-sec tp-all${after}" aria-labelledby="tp-all"${blockAttr(s)}${lk.attrs}${lk.style ? ` style="${esc(lk.style)}"` : ''}><header class="sf-section-head tp-head">${headTitle('h2', 'tp-all', s.title || 'Todos os produtos', lk)}</header><div class="sf-grid tp-grid">${ctx.visible(items).map(i => ctx.card(i)).join('')}</div></section>` : ''; }
      return '';
    }).join('');
  }

  /* ---------- Cabeçalho, banners e cards ---------- */
  // Saldo de pontos e conta do cliente (só com o acesso do cliente ligado). A estrutura 2.0 usa os mesmos botões.
  function accountButtons() {
    const chip = loyalty() && s.customer && Number.isFinite(s.wallet?.availablePoints)
      ? `<button type="button" class="vt-pts" data-pilot="account" data-tab="pontos" aria-label="Seu saldo: ${pts(s.wallet.availablePoints)}">${ICON.coin}<span>${pts(s.wallet.availablePoints)}</span></button>` : '';
    const who = !access() ? '' : s.customer
      ? `<button type="button" class="vt-login" data-pilot="account" aria-label="Minha conta">${ICON.user}<span>${esc(s.customer.firstName || 'Minha conta')}</span></button>`
      : `<button type="button" class="vt-login" data-pilot="login">${ICON.user}<span>Entrar</span></button>`;
    return chip + who;
  }
  function header() {
    if (owns()) return v2.header();
    const c = cat(), name = c.publicName || 'Loja', n = api.count(), secs = theme() ? menu() : api.sections(), q = api.query(), category = api.category();
    const t = theme()?.theme, plain = t && c.logoUrl && t.header.logo === 'livre';
    const logo = c.logoUrl ? `<img src="${esc(c.logoUrl)}" alt="${plain && !t.header.name ? esc(name) : ''}">` : `<span>${esc(api.initials(name))}</span>`;
    const searching = s.searchOpen || !!q;
    return `<header class="vt-top${searching ? ' is-search' : ''}"><div class="vt-wrap"><div class="vt-row">
      <span class="vt-brand"><span class="vt-logo">${logo}</span><span class="vt-name${t && !t.header.name && c.logoUrl ? ' sf-sr' : ''}">${esc(name)}</span></span>
      <label class="vt-search">${I.search}<span class="sf-sr">Buscar produtos</span><input type="search" id="sf-search" value="${esc(q)}" placeholder="Buscar em ${esc(name)}" autocomplete="off" enterkeyhint="search"></label>
      <button type="button" class="vt-icon vt-m" data-pilot="search" aria-label="${searching ? 'Fechar busca' : 'Buscar'}" aria-expanded="${searching}">${searching ? I.x : I.search}</button>
      ${accountButtons()}
      <button type="button" class="vt-icon sf-cart-btn" data-go="cart" aria-label="${n ? `Ver sacola com ${n} ${n === 1 ? 'item' : 'itens'}` : 'Sacola vazia'}">${I.bag}<span class="sf-cart-n" ${n ? '' : 'hidden'}>${n > 99 ? '99+' : n}</span></button>
    </div>${secs.length > 1 ? `<nav class="sf-cats vt-cats" aria-label="Categorias" ${q ? 'hidden' : ''}><button type="button" data-cat="" aria-pressed="${!category}">Tudo</button>${secs.map(x => `<button type="button" data-cat="${esc(x.key)}" aria-pressed="${category === x.key}">${esc(x.name)}</button>`).join('')}</nav>` : ''}</div></header>`;
  }
  function layout() {
    const saved = cat().storefrontLayout;
    if (saved?.version === 2) return saved;
    const v1 = window.StoreKit.storefrontLayout(cat()), first = cat().items.find(i => i.active !== false && i.productImage);
    return B.fromV1({ version: 1, ...v1 }, { pickProduct: () => first?.productId || null });
  }
  function bannerContext() {
    const items = cat().items.filter(i => i.active !== false);
    return {
      products: items.map(i => ({ id: i.productId || i.id, name: i.productName, price: Number(i.salePrice || i.minPrice || 0),
        compare: Number(i.originalPrice) > Number(i.salePrice) ? Number(i.originalPrice) : 0, pts: itemPoints(i), stock: api.available(i), imageUrl: i.productImage || '' })),
      categories: [...new Set(items.map(i => i.category || 'Outros'))],
      loyalty: loyalty(), preview,
      customer: loyalty() && s.customer && Number.isFinite(s.wallet?.availablePoints) ? { first: s.customer.firstName, balance: s.wallet.availablePoints } : null,
      href: t => t.type === 'link' ? (B.safeUrl(t.url) || '#') : `#vt:${t.type}:${encodeURIComponent(t.id || '')}`,
      money: v => api.money(v), points: pts
    };
  }
  // slot "top": acima da vitrine (padrão). Com template, os banners podem ir para outra posição da página ("main").
  function banners(slot = 'top') {
    if (owns()) return '';
    let sec = null;
    if (designed()) { const list = homeSections(), i = list.findIndex(s => s.type === 'banners'); if (i < 0 || (i === 0) !== (slot === 'top')) return ''; sec = list[i]; }
    // Banners colocados em um bloco próprio (entre as seções) saem do carrossel, mesmo com o bloco oculto.
    const l = layout(), own = new Set((designed()?.sections || []).filter(s => s.type === 'banner').map(s => s.banner));
    const html = B.rail(own.size ? { ...l, banners: (l.banners || []).filter(b => !own.has(b.id)) } : l, bannerContext());
    return html ? `<div class="${slot === 'top' ? 'vt-wrap ' : 'tp-sec '}vt-banners"${blockAttr(sec)} ${api.query() || api.category() ? 'hidden' : ''}>${html}</div>` : '';
  }
  // Banner individual entre as seções: o mesmo componente do carrossel, com tamanho próprio (Grande, Médio ou Faixa).
  function bannerBlock(s, after = '') {
    const b = (layout().banners || []).find(x => x.id === s.banner), ctx = bannerContext();
    if (!b || B.problem(B.normalize(b) || b, ctx)) return '';
    return `<div class="tp-sec tp-banner${after}" data-size="${esc(s.size || 'medio')}"${blockAttr(s)} ${api.query() || api.category() ? 'hidden' : ''}>${B.render(b, ctx)}</div>`;
  }
  // Programa de fidelidade: só com a fidelidade ligada na loja. Saldo e produtos resgatáveis vêm do mesmo banner de pontos.
  function loyaltyBlock(s, after = '') {
    if (!loyalty()) return '';
    const pal = B.palettes(theme()?.theme.colors.accent || '#c23b6a').find(p => p.id === 'pontos');
    const html = B.render({ id: 'loy-' + s.id, model: 'loyalty', title: s.title || 'Seus pontos viram produtos', text: s.text || '', button: s.button || 'Ver meus pontos', target: { type: 'loyalty' }, images: [], ...(pal ? { colors: { bg: pal.bg, fg: pal.fg } } : {}) }, bannerContext());
    return html ? `<div class="tp-sec tp-banner tp-loyalty${after}" data-size="medio"${blockAttr(s)} ${api.query() || api.category() ? 'hidden' : ''}>${html}</div>` : '';
  }
  function setupRails() {
    s.timers.forEach(clearInterval); s.timers = [];
    if (owns()) return v2.setup();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    api.root.querySelectorAll('.sb-rail').forEach(rail => {
      const dots = rail.nextElementSibling?.classList.contains('sb-dots') ? rail.nextElementSibling : null;
      const step = () => (rail.firstElementChild?.offsetWidth || 1) + parseFloat(getComputedStyle(rail).columnGap || 10);
      rail.addEventListener('scroll', () => { const i = Math.min(Math.round(rail.scrollLeft / step()), rail.children.length - 1); dots?.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i)); }, { passive: true });
      if (reduce || preview || rail.children.length < 2) return;
      let paused = false; rail.addEventListener('pointerdown', () => { paused = true; });
      s.timers.push(setInterval(() => { if (paused || !rail.isConnected || document.hidden) return; const next = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4 ? 0 : rail.scrollLeft + step(); rail.scrollTo({ left: next, behavior: 'smooth' }); }, 6500));
    });
  }
  function cardPoints(item) {
    const mode = theme()?.theme.points;
    const p = loyalty() && mode !== 'oculto' && mode !== 'selo' ? itemPoints(item) : 0;
    return p ? `<span class="vt-card-pts">${ICON.coin}<em>${item.productType === 'variable' ? 'a partir de' : 'ou'}</em> ${pts(p)}</span>` : '';
  }
  function bannerClick(link) {
    const [, type, raw] = (link.getAttribute('href') || '').split(':'), id = decodeURIComponent(raw || '');
    if (type === 'product') { const item = cat().items.find(i => (i.productId || i.id) === id); if (item) api.openSheet(item.id, link); return; }
    if (type === 'category') return owns() ? v2.select(id) : api.setCategory(id);
    if (type === 'loyalty') { if (s.customer) { s.tab = 'pontos'; api.go('account'); } else if (access()) api.go('login'); return; }
    if (owns()) return v2.showAll();
    api.setCategory('');
    const main = api.root.querySelector('#sf-main'); main?.scrollIntoView({ block: 'start' }); main?.focus({ preventScroll: true });
  }

  /* ---------- Entrar, primeiro acesso e nova senha ---------- */
  const passwordField = (name, label, auto) => `<label class="sf-field"><span>${label}</span><span class="vt-pass"><input name="${name}" type="password" minlength="8" maxlength="72" autocomplete="${auto}" required><button type="button" class="vt-eye" data-pilot="eye" aria-label="Mostrar senha">${ICON.eye}</button></span></label>`;
  const formError = () => s.error ? `<p class="vt-error" role="alert">${esc(s.error)}</p>` : '';
  function loginView() {
    const name = esc(cat().publicName || 'loja');
    const notice = s.notice ? `<p class="vt-note" role="status">${esc(s.notice)}</p>` : '';
    let body;
    if (preview) body = `<p class="sf-muted">Na prévia, o acesso do cliente fica desligado.</p>`;
    else if (s.auth === 'activate') body = `<h1>Crie sua senha</h1><p class="sf-muted">Com ela você entra na ${name} pelo seu telefone, neste e em outros aparelhos.</p>
      <form class="vt-form" data-pilot-form="activate">${passwordField('password', 'Nova senha', 'new-password')}${passwordField('confirm', 'Repita a senha', 'new-password')}
      <p class="vt-hint">Use pelo menos 8 caracteres. Evite o seu telefone e sequências como 12345678.</p>${formError()}
      <button class="sf-btn sf-btn-accent sf-btn-wide" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Salvando…' : 'Criar senha e entrar'}</button></form>`;
    else if (s.auth === 'forgot') body = `<h1>Esqueci minha senha</h1><p class="sf-muted">Informe seu telefone. A loja recebe o pedido e envia um link novo pelo WhatsApp.</p>
      <form class="vt-form" data-pilot-form="forgot"><label class="sf-field"><span>Telefone com DDD</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="(11) 98765-4321"></label>${formError()}
      <button class="sf-btn sf-btn-accent sf-btn-wide" ${s.busy ? 'disabled' : ''}>Pedir link novo</button><button type="button" class="sf-link" data-pilot="auth" data-auth="login">Voltar para entrar</button></form>`;
    else if (s.auth === 'forgot-sent') body = `<h1>Pedido enviado</h1><p>Se este telefone tiver cadastro na ${name}, a loja vai enviar um link novo pelo WhatsApp. O link vale por 24 horas.</p><button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="auth" data-auth="login">Voltar para entrar</button>`;
    else body = `<h1>Entrar</h1><p class="sf-muted">Use o telefone cadastrado na ${name} e a sua senha.</p>
      <form class="vt-form" data-pilot-form="login"><label class="sf-field"><span>Telefone com DDD</span><input name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="(11) 98765-4321"></label>${passwordField('password', 'Senha', 'current-password')}${formError()}
      <button class="sf-btn sf-btn-accent sf-btn-wide" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Entrando…' : 'Entrar'}</button>
      <button type="button" class="sf-link" data-pilot="auth" data-auth="forgot">Esqueci minha senha</button></form>
      <p class="vt-hint">Primeiro acesso? Peça à loja o link de acesso. Ele chega pelo WhatsApp e vale por 24 horas.</p>`;
    return `${api.topbar(s.auth === 'activate' ? 'Primeiro acesso' : 'Minha conta')}<main class="sf-page vt-auth">${notice}${body}</main>`;
  }

  /* ---------- Minha conta ---------- */
  function accountView() {
    if (!s.customer) return loginView();
    const tabs = [...(loyalty() ? [['pontos', 'Pontos'], ['resgates', 'Resgates']] : []), ['conta', 'Acesso']];
    if (!tabs.some(([k]) => k === s.tab)) s.tab = tabs[0][0];
    const body = s.tab === 'pontos' ? pointsTab() : s.tab === 'resgates' ? ordersTab() : securityTab();
    return `${api.topbar('Minha conta')}<main class="sf-page vt-account"><p class="vt-hello">Olá, ${esc(s.customer.firstName || 'cliente')}.</p>
      <div class="vt-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" data-pilot="tab" data-tab="${k}" aria-selected="${s.tab === k}">${l}</button>`).join('')}</div>${formError()}${body}</main>`;
  }
  function pointsTab() {
    if (s.statement == null && !s.loadingStatement) { s.loadingStatement = true; queueMicrotask(() => loadStatement().finally(() => { s.loadingStatement = false; })); }
    const w = s.wallet;
    const balance = w && Number.isFinite(w.availablePoints) ? `<div class="vt-balance"><small>Seu saldo</small><strong>${pts(w.availablePoints)}</strong>${w.pendingPoints ? `<span>${pts(w.pendingPoints)} a confirmar</span>` : ''}<button type="button" class="sf-btn sf-btn-ghost" data-pilot="rewardable">Ver produtos com pontos</button></div>`
      : `<div class="vt-balance"><small>Seu saldo</small><strong>${w ? 'Em conferência' : '…'}</strong>${w ? '<span>A loja está conferindo seus pontos.</span>' : ''}</div>`;
    const rows = s.statement?.events || [];
    const list = !s.statement ? '<p class="sf-muted">Carregando o extrato…</p>' : rows.length
      ? `<ul class="vt-list">${rows.map(e => `<li><span><b>${esc(MOVES[e.transition] || 'Movimento')}</b><small>${when(e.createdAt)}${e.expiresAt && e.points > 0 ? `. Vence em ${when(e.expiresAt)}` : ''}</small></span><b class="${e.points < 0 ? 'neg' : 'pos'}">${e.points > 0 ? '+' : ''}${Number(e.points).toLocaleString('pt-BR')}</b></li>`).join('')}</ul>${s.statement.nextCursor ? '<button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="more-statement">Ver mais</button>' : ''}`
      : '<p class="sf-muted">Seus pontos aparecem aqui depois das compras na loja.</p>';
    return `${balance}<h2 class="vt-h2">Extrato</h2>${list}`;
  }
  function ordersTab() {
    if (s.history == null && !s.loadingHistory) { s.loadingHistory = true; queueMicrotask(() => loadHistory().finally(() => { s.loadingHistory = false; })); }
    const rows = s.history?.orders || [];
    if (!s.history) return '<p class="sf-muted">Carregando seus resgates…</p>';
    if (!rows.length) return '<p class="sf-muted">Você ainda não pediu resgates. Produtos com preço em pontos mostram “ou X pts”.</p>';
    return `<ul class="vt-orders">${rows.map(o => { const [tone, text] = STATUS(o); return `<li class="vt-order is-${tone}"><div><b>${pts(o.pointsTotal)}</b><small>${when(o.createdAt)}</small></div>
      <p>${(o.items || []).map(i => `${i.quantity}× ${esc(i.name || 'Produto')}`).join(', ')}</p><p class="vt-state">${esc(text)}</p>
      ${o.orderStatus === 'recebido' ? `<button type="button" class="sf-link" data-pilot="cancel-order" data-id="${esc(o.id)}" data-rev="${esc(o.revision)}">Cancelar solicitação</button>` : ''}</li>`; }).join('')}</ul>
      ${s.history.nextCursor ? '<button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="more-history">Ver mais</button>' : ''}`;
  }
  function securityTab() {
    return `<section class="sf-panel"><h2 class="vt-h2">Trocar senha</h2><form class="vt-form" data-pilot-form="password">${passwordField('current', 'Senha atual', 'current-password')}${passwordField('next', 'Nova senha', 'new-password')}
      <p class="vt-hint">Ao trocar a senha, os outros aparelhos saem da conta.</p><button class="sf-btn sf-btn-accent sf-btn-wide" ${s.busy ? 'disabled' : ''}>Salvar nova senha</button></form></section>
      <section class="sf-panel"><h2 class="vt-h2">Aparelhos</h2><button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="logout">Sair deste aparelho</button><button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="logout-all">Sair de todos os aparelhos</button></section>`;
  }
  async function loadStatement(more = false) {
    if (!s.customer || preview) return;
    const page = await guarded(() => pointsCall('statement', more && s.statement?.nextCursor ? { cursor: s.statement.nextCursor } : {}), 'Não foi possível carregar o extrato.');
    if (!page) { s.statement ||= { events: [] }; api.render(); return; }
    s.wallet = page.wallet; s.walletAt = Date.now();
    s.statement = { events: [...(more ? s.statement?.events || [] : []), ...page.events], nextCursor: page.nextCursor };
    api.render();
  }
  async function loadHistory(more = false) {
    if (!s.customer || preview) return;
    const page = await guarded(() => pointsCall('history', more && s.history?.nextCursor ? { cursor: s.history.nextCursor } : {}), 'Não foi possível carregar seus resgates.');
    if (!page) { s.history ||= { orders: [] }; api.render(); return; }
    s.history = { orders: [...(more ? s.history?.orders || [] : []), ...page.orders], nextCursor: page.nextCursor };
    api.render();
  }

  /* ---------- Troca de pontos na sacola ---------- */
  const signature = lines => JSON.stringify(lines.map(l => [String(l.key), l.qty]));
  function redeemLines() { return api.cartLines().map(l => ({ line: l, points: offerPoints(l.variant || l.item) })); }
  function cartPanel() {
    if (!loyalty()) return '';
    const rows = redeemLines();
    if (!rows.length) return '';
    if (s.quote && s.quote.signature !== signature(rows.map(r => r.line))) s.quote = null;
    const missing = rows.filter(r => !r.points), total = rows.reduce((sum, r) => sum + r.points * r.line.qty, 0);
    let body;
    if (preview || !access()) body = `<p class="sf-muted">Clientes conectados podem trocar pontos por produtos com preço em pontos.</p>`;
    else if (!s.customer) body = `<p>Tem pontos na ${esc(cat().publicName || 'loja')}? Entre para trocar seus pontos por estes produtos.</p><button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="login">Entrar para usar pontos</button>`;
    else if (missing.length) body = `<p>${missing.length === 1 ? `“${esc(missing[0].line.name)}” não tem` : `${missing.length} itens não têm`} preço em pontos. Para trocar por pontos, deixe na sacola só itens com pontos.</p>`;
    else if (rows.length > 20) body = '<p>A troca por pontos aceita até 20 produtos diferentes por pedido.</p>';
    else {
      const balance = s.wallet?.availablePoints, enough = !Number.isFinite(balance) || balance >= total;
      const status = Number.isFinite(balance) ? `<p class="sf-muted">${enough ? `Seu saldo é de ${pts(balance)}. Depois do resgate, sobram ${pts(balance - total)}.` : `Seu saldo é de ${pts(balance)}. Faltam ${pts(total - balance)} para este resgate.`}</p>` : '';
      body = `<div class="vt-sum"><span>Total em pontos</span><b>${pts(s.quote?.totalPoints ?? total)}</b></div>${status}${s.quote
        ? `<p>A loja confere o pedido e separa os produtos para retirada. Os pontos só saem do seu saldo quando a loja confirmar.</p><button type="button" class="sf-btn sf-btn-accent sf-btn-wide" data-pilot="redeem-submit" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Enviando…' : 'Solicitar resgate'}</button><button type="button" class="sf-btn sf-btn-ghost sf-btn-wide" data-pilot="redeem-back">Voltar</button>`
        : `<button type="button" class="sf-btn sf-btn-wide vt-btn-pts" data-pilot="redeem-preview" ${enough && !s.busy ? '' : 'disabled'}>${ICON.coin}Trocar por pontos</button>`}`;
    }
    return `<section class="sf-panel vt-redeem" aria-labelledby="vt-redeem-title"><h2 id="vt-redeem-title" class="vt-h2">Pagar com pontos</h2>${body}${formError()}</section>`;
  }
  async function redeemPreview() {
    const rows = redeemLines(), items = rows.map(r => ({ catalogItemId: String(r.line.key), quantity: r.line.qty }));
    const quote = await guarded(() => pointsCall('preview', { items }), 'Não foi possível conferir os pontos agora.');
    if (!quote) return;
    if (!quote.eligible) { s.error = 'Este resgate não está disponível agora. Confira o saldo e os produtos.'; api.render(); return; }
    const saved = store.get(attemptKey());
    const operationId = saved?.quoteVersion === quote.quoteVersion ? saved.operationId : crypto.randomUUID();
    s.quote = { ...quote, items, operationId, signature: signature(rows.map(r => r.line)) };
    store.set(attemptKey(), { operationId, quoteVersion: quote.quoteVersion, items });
    api.render();
  }
  async function redeemSubmit() {
    const q = s.quote; if (!q) return;
    const result = await guarded(() => pointsCall('submit', { items: q.items, quoteVersion: q.quoteVersion, operationId: q.operationId }), 'Não foi possível enviar o resgate. Seu pedido continua na sacola.');
    if (!result) { s.quote = null; api.render(); return; }
    store.set(attemptKey(), null); s.quote = null; s.history = null; api.clearCart();
    s.tab = 'resgates'; s.notice = ''; api.go('account'); api.toast('Resgate solicitado. A loja vai confirmar.'); void refreshWallet(true);
  }

  /* ---------- Eventos ---------- */
  function onClick(event) {
    const t = event.target;
    const banner = t.closest('a[data-banner]');
    if (banner) {
      const internal = (banner.getAttribute('href') || '').startsWith('#vt:');
      if (internal || preview) event.preventDefault();
      if (preview) api.toast(internal ? 'Na loja publicada, este banner leva o cliente ao destino escolhido.' : 'Na prévia, links externos não abrem.');
      else if (internal) bannerClick(banner);
      return true;
    }
    if (owns() && v2.onClick(event)) return true;
    const b = t.closest('[data-pilot]'); if (!b) return false;
    const act = b.dataset.pilot;
    if (act === 'search') { s.searchOpen = !(s.searchOpen || api.query()); if (!s.searchOpen) api.clearSearch(); api.render(); if (s.searchOpen) api.root.querySelector('#sf-search')?.focus(); return true; }
    if (act === 'eye') { const input = b.parentElement.querySelector('input'); input.type = input.type === 'password' ? 'text' : 'password'; b.setAttribute('aria-label', input.type === 'password' ? 'Mostrar senha' : 'Esconder senha'); return true; }
    if (preview && act !== 'tab') { api.toast('Na prévia, o acesso do cliente fica desligado.'); return true; }
    s.error = '';
    if (act === 'login') { s.auth = 'login'; s.notice = ''; api.go('login'); return true; }
    if (act === 'auth') { s.auth = b.dataset.auth; s.notice = ''; api.render(); return true; }
    if (act === 'account') { s.tab = b.dataset.tab || s.tab; api.go(s.customer ? 'account' : 'login'); void refreshWallet(); return true; }
    if (act === 'tab') { s.tab = b.dataset.tab; api.render(); return true; }
    if (act === 'rewardable') { api.go('catalog'); return true; }
    if (act === 'more-statement') { void loadStatement(true); return true; }
    if (act === 'more-history') { void loadHistory(true); return true; }
    if (act === 'redeem-preview') { void redeemPreview(); return true; }
    if (act === 'redeem-submit') { void redeemSubmit(); return true; }
    if (act === 'redeem-back') { s.quote = null; api.render(); return true; }
    if (act === 'cancel-order') {
      if (!confirm('Cancelar esta solicitação de resgate? Os produtos voltam para a loja.')) return true;
      void guarded(() => pointsCall('cancel', { id: b.dataset.id, revision: Number(b.dataset.rev) }), 'Não foi possível cancelar agora.').then(r => { if (r) { s.history = null; void refreshWallet(true); api.render(); api.toast('Solicitação cancelada.'); } });
      return true;
    }
    if (act === 'logout' || act === 'logout-all') {
      if (act === 'logout-all' && !confirm('Sair de todos os aparelhos? Você vai precisar entrar de novo em cada um.')) return true;
      const token = s.session?.token;
      void guarded(() => accessCall(act === 'logout' ? 'logout' : 'logoutAll', { sessionToken: token }), 'Não foi possível sair agora.').then(r => { if (r) { forget(); api.go('catalog'); api.toast(act === 'logout' ? 'Você saiu da sua conta.' : 'Todos os aparelhos saíram da conta.'); } });
      return true;
    }
    return false;
  }
  function onSubmit(event) {
    const form = event.target.closest('[data-pilot-form]'); if (!form) return false;
    event.preventDefault(); if (s.busy || preview) return true;
    const data = Object.fromEntries(new FormData(form)), kind = form.dataset.pilotForm;
    if (kind === 'login') void guarded(() => accessCall('login', { phone: data.phone, password: data.password }), 'Não foi possível entrar agora.').then(r => {
      if (!r) return; keep(r); s.notice = ''; api.go(api.cartLines().length ? 'cart' : 'catalog'); api.toast(`Olá, ${r.customer.firstName || 'cliente'}.`); void refreshWallet(true); });
    if (kind === 'activate') {
      if (data.password !== data.confirm) { s.error = 'As duas senhas não são iguais.'; api.render(); return true; }
      void guarded(() => accessCall('activate', { token: s.activation, password: data.password }), 'Não foi possível criar a senha.').then(r => {
        if (!r) return; s.activation = ''; s.auth = 'login'; keep(r); api.go('catalog'); api.toast('Senha criada. Você já está na sua conta.'); void refreshWallet(true); });
    }
    if (kind === 'forgot') void guarded(() => accessCall('requestReset', { phone: data.phone }), 'Não foi possível enviar o pedido agora.').then(r => { if (r) { s.auth = 'forgot-sent'; api.render(); } });
    if (kind === 'password') void guarded(() => accessCall('changePassword', { sessionToken: s.session?.token, current: data.current, next: data.next }), 'Não foi possível trocar a senha.').then(r => { if (r) { keep(r); api.toast('Senha trocada. Os outros aparelhos saíram da conta.'); } });
    return true;
  }
  return { init, header, banners, setupRails, cardPoints, loginView, accountView, cartPanel, onClick, onSubmit, refreshWallet,
    ready, rootAttrs, rootStyle, composes, home, photo, cardBadge, cardExtra,
    // Loja 2.0: a estrutura cuida da página, do rodapé, dos botões de adicionar e do movimento.
    owns, footer: () => owns() ? v2.footer() : '', painted: () => owns() && v2.painted(), paintCart: id => owns() && v2.paintCart(id), added: (item, btn, variant) => owns() && v2.added(item, btn, variant),
    reset: () => { s.auth = 'login'; s.error = ''; } };
}
