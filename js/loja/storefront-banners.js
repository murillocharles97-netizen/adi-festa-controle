// VECONI Loja Online — banners universais (layout versão 2).
// Puro: sem rede, sem Firebase. O mesmo código desenha a loja pública, a prévia do editor e o protótipo.
// Quatro modelos (texto e imagem, imagem em destaque, promoção, fidelidade) e a arte própria.
(function (root, factory) { const api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else root.StoreBanners = api; })(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';

  const MODELS = Object.freeze({
    split: { name: 'Texto e imagem', about: 'Texto de um lado, foto do outro.', images: [1, 1] },
    spotlight: { name: 'Imagem em destaque', about: 'A foto ocupa o banner e o texto fica por cima.', images: [1, 1] },
    promo: { name: 'Promoção', about: 'Chamada grande com uma ou duas fotos de produto.', images: [1, 2] },
    loyalty: { name: 'Fidelidade', about: 'Mostra o saldo do cliente e o que já dá para resgatar.', images: [0, 2], requires: 'loyalty' },
    art: { name: 'Arte própria', about: 'Uma imagem pronta, enviada por você.', images: [1, 1] }
  });
  const LIMITS = Object.freeze({ kicker: 28, title: 60, text: 110, button: 22 });
  const TARGETS = Object.freeze({ catalog: 'Catálogo', product: 'Produto', category: 'Categoria', offers: 'Ofertas', loyalty: 'Fidelidade', link: 'Link externo' });
  const MAX_BANNERS = 8, MIN_CONTRAST = 4.5;
  const DEFAULT_COLORS = { split: ['#f2f3f5', '#1b1d22'], spotlight: ['#121418', '#ffffff'], promo: ['#1b1d22', '#ffffff'], loyalty: ['#fff1cc', '#4a3200'], art: ['#f2f3f5', '#1b1d22'] };

  /* ---------- texto ---------- */
  const clip = (v, max) => v.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
  const line = (v, max) => clip(String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(), max);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (n, lo, hi, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

  /* ---------- cor e contraste (WCAG 2.x) ---------- */
  function hex(value) {
    const m = String(value || '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return '';
    const h = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
    return '#' + h.toLowerCase();
  }
  function luminance(h) {
    const n = parseInt(hex(h).slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
  const readableOn = bg => contrast(bg, '#ffffff') >= contrast(bg, '#16181d') ? '#ffffff' : '#16181d';
  // Nunca publica texto ilegível: se a cor escolhida não alcança 4,5:1, usa branco ou quase preto.
  function ensureContrast(bg, fg) {
    const b = hex(bg) || '#f2f3f5', f = hex(fg);
    if (f && contrast(b, f) >= MIN_CONTRAST) return { fg: f, adjusted: false, ratio: contrast(b, f) };
    const auto = readableOn(b);
    return { fg: auto, adjusted: Boolean(f), ratio: contrast(b, auto) };
  }
  function mix(a, b, t) {
    const p = parseInt(hex(a).slice(1), 16), q = parseInt(hex(b).slice(1), 16);
    const c = [16, 8, 0].map(s => Math.round(((p >> s) & 255) * (1 - t) + ((q >> s) & 255) * t));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  // Combinações prontas a partir da cor da marca. Todas passam no contraste.
  function palettes(accent) {
    const a = hex(accent) || '#1b1d22';
    const list = [
      { id: 'marca', name: 'Cor da marca', bg: a },
      { id: 'claro', name: 'Claro', bg: mix(a, '#ffffff', 0.88) },
      { id: 'escuro', name: 'Escuro', bg: mix(a, '#0d0e10', 0.72) },
      { id: 'neutro', name: 'Neutro', bg: '#f2f3f5' },
      { id: 'pontos', name: 'Pontos', bg: '#fff1cc', fg: '#4a3200' }
    ];
    return list.map(p => ({ ...p, fg: p.fg || (p.id === 'claro' ? (contrast(p.bg, mix(a, '#0d0e10', 0.55)) >= MIN_CONTRAST ? mix(a, '#0d0e10', 0.55) : readableOn(p.bg)) : readableOn(p.bg)) }));
  }

  /* ---------- dados ---------- */
  let seq = 0;
  const newId = () => 'b' + Date.now().toString(36) + (seq++).toString(36);
  function safeUrl(url, preview) {
    const u = String(url || '');
    if (/^https:\/\/[^\s"'<>]+$/i.test(u)) return u;
    if (preview && (/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(u) || /^blob:/.test(u))) return u;
    return '';
  }
  function image(value) {
    if (!value || typeof value !== 'object') return null;
    const source = value.source === 'product' ? 'product' : 'upload';
    const out = { source, focus: { x: clamp(value.focus?.x, 0, 100, 50), y: clamp(value.focus?.y, 0, 100, 50) }, zoom: clamp(value.zoom, 1, 2, 1) };
    if (source === 'product') out.productId = line(value.productId, 100); else out.url = String(value.url || '').slice(0, 2_800_000);
    return (source === 'product' ? out.productId : out.url) ? out : null;
  }
  function normalize(input) {
    if (!input || !Object.hasOwn(MODELS, input.model)) return null;
    const model = input.model, [lo, hi] = MODELS[model].images, [dbg, dfg] = DEFAULT_COLORS[model];
    const t = input.target || {}, type = Object.hasOwn(TARGETS, t.type) ? t.type : 'catalog';
    const target = { type };
    if (type === 'product' || type === 'category') target.id = line(t.id, 100);
    if (type === 'link') target.url = /^https:\/\/[^\s"'<>]{3,2000}$/i.test(t.url || '') ? t.url : '';
    const o = input.options || {};
    return {
      id: /^[a-z0-9_-]{1,40}$/i.test(input.id || '') ? input.id : newId(), model, active: input.active !== false,
      kicker: line(input.kicker, LIMITS.kicker), title: line(input.title, LIMITS.title), text: line(input.text, LIMITS.text), button: line(input.button, LIMITS.button),
      target, images: (Array.isArray(input.images) ? input.images : []).map(image).filter(Boolean).slice(0, hi),
      colors: { bg: hex(input.colors?.bg) || dbg, fg: hex(input.colors?.fg) || dfg },
      options: { side: o.side === 'start' ? 'start' : 'end', frame: o.frame === 'card' ? 'card' : 'fill', align: ['center', 'bottom'].includes(o.align) ? o.align : 'start', ...(['sobre', 'abaixo'].includes(o.mobileText) ? { mobileText: o.mobileText } : {}) },
      _minImages: lo
    };
  }
  const strip = b => { const { _minImages, ...rest } = b; return rest; };
  function layout(input) {
    const banners = (Array.isArray(input?.banners) ? input.banners : []).map(normalize).filter(Boolean).slice(0, MAX_BANNERS).map(strip);
    // Template, seções, categorias da loja, fotos e mais vendidos (Loja 2.0) seguem junto (functions/src/shared/storefront-theme.js).
    const extra = {}; for (const k of ['theme', 'sections', 'collections', 'photos', 'rank']) if (input?.[k]) extra[k] = input[k];
    return { version: 2, banners, featured: input?.featured !== false, ...(input?.home ? { home: input.home } : {}), ...extra };
  }

  // Layout V1 (modelos com robô, cesta etc.) vira V2 sem perder a arte própria nem o destino.
  function fromV1(v1, ctx = {}) {
    if (!v1 || v1.version !== 1) return layout({});
    const pick = ctx.pickProduct ? ctx.pickProduct() : '';
    const slides = [...(v1.slides || []), ...(v1.secondary?.active ? [v1.secondary] : [])];
    const banners = slides.map(s => {
      const target = /^https:\/\//i.test(s.target || '') ? { type: 'link', url: s.target } : s.target === 'featured' ? { type: 'offers' } : { type: 'catalog' };
      const base = { active: s.active !== false, title: s.title, text: s.description, button: s.button, target };
      if (s.imageUrl) return { ...base, model: 'art', images: [{ source: 'upload', url: s.imageUrl }] };
      if (!pick) return null;
      return { ...base, model: 'split', images: [{ source: 'product', productId: pick }] };
    }).filter(Boolean);
    return layout({ banners, featured: v1.featured, home: v1.home });
  }

  /* ---------- montagem para a loja ---------- */
  // ctx: { products:[{id,name,price,compare,pts,stock,category,image(w)}], categories:[..], loyalty:bool,
  //        customer:{first,balance}|null, preview:bool, href(target)->string, money(n), points(n), accent }
  function productOf(ctx, id) { return (ctx.products || []).find(p => p.id === id) || null; }
  function resolveTarget(target, ctx) {
    const has = id => (ctx.products || []).some(p => p.id === id && p.stock !== 0);
    if (target.type === 'product' && !has(target.id)) return { type: 'catalog' };
    if (target.type === 'category' && !(ctx.categories || []).includes(target.id)) return { type: 'catalog' };
    if (target.type === 'loyalty' && !ctx.loyalty) return { type: 'catalog' };
    if (target.type === 'offers' && !(ctx.products || []).some(p => p.compare > p.price)) return { type: 'catalog' };
    if (target.type === 'link' && !target.url) return { type: 'catalog' };
    return target;
  }
  function resolveImages(b, ctx, w) {
    return b.images.map(img => {
      if (img.source === 'product') {
        const p = productOf(ctx, img.productId);
        const url = p && safeUrl(p.image?.(w) || p.imageUrl, ctx.preview);
        return url ? { ...img, url, product: p } : null;
      }
      const url = safeUrl(img.url, ctx.preview);
      return url ? { ...img, url } : null;
    }).filter(Boolean);
  }
  function loyaltyPicks(ctx) {
    const bal = ctx.customer?.balance || 0;
    return (ctx.products || []).filter(p => p.pts && p.stock !== 0).sort((a, b) => (a.pts <= bal ? 0 : 1) - (b.pts <= bal ? 0 : 1) || b.pts - a.pts).slice(0, 2);
  }
  // Por que um banner não aparece na loja (para o editor explicar).
  function problem(b, ctx) {
    if (!b.active) return 'Desativado';
    if (b.model === 'loyalty' && !ctx.loyalty) return 'Fica oculto: a fidelidade está desligada';
    if (resolveImages(b, ctx, 400).length < MODELS[b.model].images[0]) return 'Escolha uma imagem';
    if (b.model !== 'art' && !b.title) return 'Escreva um título';
    return '';
  }
  function visible(input, ctx) { return layout(input).banners.filter(b => !problem(b, ctx)); }

  function imgTag(img, w, alt = '') {
    const pos = `${img.focus.x}% ${img.focus.y}%`;
    const zoom = img.zoom > 1 ? `;transform:scale(${img.zoom});transform-origin:${pos}` : '';
    return `<img src="${esc(img.url)}" alt="${esc(alt)}" loading="lazy" decoding="async" style="object-position:${pos}${zoom}">`;
  }
  // Títulos longos ganham letra menor (e até 3 linhas) antes de qualquer corte. A promoção usa letra maior.
  const STEPS = { promo: [16, 26], split: [22, 36], loyalty: [22, 36] };
  const lenStep = (t, model) => { const [a, b] = STEPS[model] || [30, 44]; return t.length > b ? 3 : t.length > a ? 2 : 1; };
  function render(input, ctx = {}) {
    const b = normalize(input); // sempre saneia, mesmo vindo do editor
    if (!b) return '';
    const target = resolveTarget(b.target, ctx), href = ctx.href ? ctx.href(target) : '#';
    const external = target.type === 'link';
    const attrs = `class="sb sb-${b.model}" href="${esc(href)}" data-banner="${esc(b.id)}" data-target="${esc(target.type)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}`;
    const imgs = resolveImages(b, ctx, b.model === 'promo' || b.model === 'loyalty' ? 420 : 1200);
    if (b.model === 'art') {
      if (!imgs[0]) return '';
      return `<a ${attrs} aria-label="${esc(b.title || 'Banner da loja')}">${imgTag(imgs[0], 1800)}</a>`;
    }
    const c = ensureContrast(b.colors.bg, b.colors.fg);
    const style = `--sb-bg:${b.colors.bg};--sb-fg:${c.fg}`;
    const money = ctx.money || (n => 'R$ ' + Number(n).toFixed(2).replace('.', ','));
    const points = ctx.points || (n => Number(n).toLocaleString('pt-BR') + ' pts');
    let kicker = b.kicker, extra = '', media = '';
    if (b.model === 'loyalty') {
      const picks = imgs.length ? imgs.map(i => ({ img: i, p: i.product })) : loyaltyPicks(ctx).map(p => ({ img: { url: safeUrl(p.image?.(420) || p.imageUrl, ctx.preview), focus: { x: 50, y: 50 }, zoom: 1 }, p }));
      const bal = ctx.customer?.balance, fit = (ctx.products || []).filter(p => p.pts && p.pts <= (bal || 0) && p.stock !== 0).length;
      extra = ctx.customer ? `<span class="sb-balance"><b>${esc(points(bal))}</b>${fit ? `<span>${fit} ${fit === 1 ? 'produto já cabe' : 'produtos já cabem'} no seu saldo</span>` : ''}</span>` : '';
      if (ctx.customer && !kicker) kicker = `Olá, ${ctx.customer.first}`;
      media = picks.filter(x => x.img.url).map(x => `<figure>${imgTag(x.img, 420, x.p?.name || '')}${x.p?.pts ? `<figcaption>${esc(points(x.p.pts))}</figcaption>` : ''}</figure>`).join('');
    } else if (b.model === 'promo') {
      media = imgs.map(i => { const p = i.product, off = p && p.compare > p.price ? Math.round((1 - p.price / p.compare) * 100) : 0; return `<figure>${imgTag(i, 420, p?.name || '')}${off ? `<span class="sb-off">-${off}%</span>` : ''}</figure>`; }).join('');
    } else if (imgs[0]) media = imgTag(imgs[0], 1200, imgs[0].product?.name || '');
    const text = `<span class="sb-text">${kicker ? `<span class="sb-kicker">${esc(kicker)}</span>` : ''}<strong class="sb-title" data-len="${lenStep(b.title, b.model)}">${esc(b.title)}</strong>${extra}${b.text ? `<span class="sb-desc">${esc(b.text)}</span>` : ''}${b.button ? `<span class="sb-btn">${esc(b.button)}</span>` : ''}</span>`;
    const opts = b.model === 'split' ? ` data-side="${b.options.side}" data-frame="${b.options.frame}"` : b.model === 'spotlight' ? ` data-align="${b.options.align}"` : '';
    return `<a ${attrs}${opts} style="${style}">${text}<span class="sb-media" aria-hidden="${b.model === 'spotlight' ? 'true' : 'false'}">${media}</span></a>`;
  }
  function rail(input, ctx = {}) {
    const list = visible(input, ctx);
    if (!list.length) return '';
    return `<div class="sb-rail" data-count="${list.length}" role="region" aria-label="Destaques da loja">${list.map(b => render(b, ctx)).join('')}</div>${list.length > 1 ? `<div class="sb-dots" aria-hidden="true">${list.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</div>` : ''}`;
  }

  // No navegador: textos que não couberam no tamanho atual (título cortado ou descrição oculta).
  // Conta as linhas de verdade (a altura da linha < 1 faz sobrar alguns pixels sem ter corte).
  function clipped(el) {
    const cs = getComputedStyle(el), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
    const max = parseInt(cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp'), 10) || 99;
    return Math.round(el.scrollHeight / lh) > max;
  }
  function fitIssues(rootEl) {
    const out = [];
    rootEl.querySelectorAll('.sb[data-banner]').forEach(el => {
      const id = el.dataset.banner, t = el.querySelector('.sb-title'), d = el.querySelector('.sb-desc');
      if (t && clipped(t)) out.push({ id, field: 'title' });
      if (d && getComputedStyle(d).display === 'none') out.push({ id, field: 'text-hidden' });
      else if (d && clipped(d)) out.push({ id, field: 'text' });
    });
    return out;
  }

  return Object.freeze({ MODELS, LIMITS, TARGETS, MAX_BANNERS, MIN_CONTRAST, hex, contrast, readableOn, ensureContrast, mix, palettes,
    normalize: b => { const n = normalize(b); return n && strip(n); }, layout, fromV1, problem, visible, render, rail, fitIssues, resolveTarget, safeUrl, esc });
});
