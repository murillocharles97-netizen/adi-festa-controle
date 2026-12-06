/* Editor de banners V3 (protótipo). Usa o mesmo módulo js/loja/storefront-banners.js que desenha a loja.
   O rascunho fica só neste navegador. Nada é publicado. Lojas, produtos e clientes fictícios. */
'use strict';
(() => {
  const B = window.StoreBanners, V = window.VITRINE, { STORES, LAYOUTS, IMG, esc } = V;
  const P = new URLSearchParams(location.search), root = document.getElementById('ed');
  const E = { seg: STORES[P.get('seg')] ? P.get('seg') : 'cosmeticos', loyalty: P.get('pontos') !== '0', logged: P.get('cliente') !== 'visitante',
    sel: Number(P.get('sel') || 0), picker: P.get('novo') === '1', view: P.get('vista') || 'ambos', mview: P.get('mvista') || 'celular',
    dims: {}, sampled: {}, tab: {}, toast: '', saved: true };
  const KEY = seg => 'vitrine-v3:' + seg;
  const fresh = seg => { const s = STORES[seg]; return { type: 'vitrine:draft', seg, brand: { name: s.name, initial: s.initial, accent: s.accent }, layout: B.layout({ banners: LAYOUTS[seg] }) }; };
  function load(seg) {
    if (P.get('limpo') !== '1') try { const d = JSON.parse(localStorage.getItem(KEY(seg)) || 'null'); if (d?.layout?.version === 2) return d; } catch {}
    return fresh(seg);
  }
  let D = load(E.seg);
  const list = () => D.layout.banners, cur = () => list()[E.sel];
  const st = () => ({ ...STORES[E.seg], ...D.brand });
  function ctx() { Object.assign(V.S, { seg: E.seg, loyalty: E.loyalty, logged: E.logged, draft: D }); return V.bctx(); }
  function save() { try { localStorage.setItem(KEY(E.seg), JSON.stringify(D)); E.saved = true; } catch { E.saved = false; } }
  const pal = id => { const p = B.palettes(st().accent).find(x => x.id === id); return { bg: p.bg, fg: p.fg }; };
  const ICON = {
    up: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    more: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    ok: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>',
    info: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
    ext: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>'
  };

  /* ---------- Sugestões a partir dos dados da loja ---------- */
  function suggest(model) {
    const s = st(), prods = s.products.filter(p => p.stock > 0), feat = prods.find(p => p.id === s.feature) || prods[0];
    const offers = prods.filter(p => p.compare > p.price), off = Math.max(0, ...offers.map(p => Math.round((1 - p.price / p.compare) * 100)));
    const base = { id: 'n' + Date.now().toString(36), model, active: true };
    if (model === 'split') return { ...base, kicker: 'Destaque', title: feat.name, button: 'Ver produto', target: { type: 'product', id: feat.id }, images: [{ source: 'product', productId: feat.id }], colors: pal('claro') };
    if (model === 'spotlight') return { ...base, kicker: s.seg, title: `Conheça a ${s.name}`, button: 'Ver catálogo', target: { type: 'catalog' }, images: [{ source: 'upload', url: IMG(s.cover, 1800, 800) }], colors: pal('escuro') };
    if (model === 'promo') { const two = (offers.length ? offers : prods).slice(0, 2); return { ...base, kicker: off ? `Até ${off}% off` : 'Oferta', title: 'Ofertas da semana', button: 'Ver ofertas', target: { type: offers.length ? 'offers' : 'catalog' }, images: two.map(p => ({ source: 'product', productId: p.id })), colors: pal('marca') }; }
    if (model === 'loyalty') return { ...base, title: 'Seus pontos viram produtos', button: 'Ver resgatáveis', target: { type: 'loyalty' }, colors: pal('pontos') };
    return { ...base, title: 'Arte da campanha', target: { type: 'catalog' }, images: E.seg === 'acessorios' && window.ARTE_EXEMPLO ? [{ source: 'upload', url: window.ARTE_EXEMPLO }] : [] };
  }
  const IDEAS = {
    split: () => [cur()?.images[0]?.productId && st().products.find(p => p.id === cur().images[0].productId)?.name, 'Chegou novidade', 'Mais vendido da semana'].filter(Boolean),
    spotlight: () => ['Nova coleção', 'Entrega no bairro', `Conheça a ${st().name}`],
    promo: () => ['Ofertas da semana', 'Leve 3, pague 2', 'Frete grátis acima de R$ 99'],
    loyalty: () => ['Seus pontos viram produtos', 'Junte pontos a cada compra'], art: () => []
  };
  const BTN_IDEAS = { split: ['Ver produto', 'Comprar agora'], spotlight: ['Ver catálogo', 'Ver coleção'], promo: ['Ver ofertas', 'Aproveitar'], loyalty: ['Ver resgatáveis', 'Ver meus pontos'], art: [] };
  const MODEL_PAL = { split: 'claro', spotlight: 'escuro', promo: 'marca', loyalty: 'pontos' };

  /* ---------- Medidas: o que cabe em cada tela (mesmo CSS da loja) ---------- */
  function measure(b) {
    let box = document.getElementById('ed-measure');
    if (!box) { box = document.createElement('div'); box.id = 'ed-measure'; box.className = 'ed-measure'; box.setAttribute('aria-hidden', 'true'); document.body.append(box); }
    const c = ctx(), single = B.visible(D.layout, c).length === 1;
    const sizes = [['celular', 343], ['computador', 580], ...(single ? [['unico', 1176]] : [])];
    box.innerHTML = sizes.map(([k, w]) => `<div data-k="${k}" style="width:${w}px">${B.render({ ...b, active: true }, c)}</div>`).join('');
    box.querySelector('[data-k="unico"] .sb')?.style.setProperty('aspect-ratio', '4 / 1');
    const out = {}; box.querySelectorAll('[data-k]').forEach(el => { out[el.dataset.k] = B.fitIssues(el); }); return out;
  }
  const WHY = { product: 'o produto está esgotado ou fora da loja', category: 'a categoria não está na loja', loyalty: 'a fidelidade está desligada', offers: 'não há produto em oferta', link: 'o link não é válido' };
  function checks(b) {
    const c = ctx(), out = [], m = measure(b), prob = B.problem(b, c), num = n => n.toFixed(1).replace('.', ',');
    if (prob) out.push(['bad', prob === 'Desativado' ? 'Desativado: este banner não aparece na loja.' : prob + '.']);
    if (b.model !== 'art') {
      const k = B.ensureContrast(b.colors.bg, b.colors.fg), r = num(B.contrast(b.colors.bg, b.colors.fg));
      out.push(k.adjusted ? ['warn', `Pouco contraste (${r}:1). Na loja o texto sai em ${k.fg === '#ffffff' ? 'branco' : 'preto'} para continuar legível.`, 'fix'] : ['ok', `Texto legível sobre o fundo (contraste ${r}:1).`]);
    }
    const cut = ['celular', 'computador', 'unico'].filter(k => m[k]?.some(i => i.field === 'title'));
    if (cut.length) out.push(['warn', `O título não coube ${cut[0] === 'celular' ? 'no celular' : 'no computador'} e aparece cortado. Tente até ${Math.max(18, Math.floor(b.title.length * 0.75))} caracteres.`]);
    else if (b.model !== 'art' && b.title) out.push(['ok', 'O título cabe inteiro no celular e no computador.']);
    if (b.text && m.celular?.some(i => i.field === 'text-hidden')) out.push(['info', 'No celular a descrição fica oculta para o banner continuar baixo. No computador ela aparece.']);
    if (m.computador?.some(i => i.field === 'text')) out.push(['warn', 'A descrição ficou longa para o computador. Encurte para caber em duas linhas.']);
    b.images.forEach((img, i) => { const d = img.source === 'upload' && E.dims[img.url]; if (d && d.w < 1200) out.push(['warn', `${b.images.length > 1 ? `A ${i + 1}ª imagem` : 'A imagem'} tem ${d.w} px de largura e pode ficar borrada no computador. Use pelo menos 1600 px.`]); });
    if (b.images.length) out.push(['ok', 'Imagem recortada sem deformar, com o mesmo enquadramento no celular e no computador.']);
    const t = B.resolveTarget(b.target, c);
    if (t.type !== b.target.type) out.push(['warn', `O botão leva ao catálogo porque ${WHY[b.target.type]}.`]);
    return out;
  }

  /* ---------- Partes da tela ---------- */
  const thumb = (b, c) => `<span class="ed-thumb" aria-hidden="true"><span class="ed-thumb-in">${B.render({ ...b, active: true }, c).replace(/^<a /, '<span ').replace(/<\/a>$/, '</span>').replace(/ href="[^"]*"/, '')}</span></span>`;
  function topbar() {
    const opt = (v, l, on) => `<option value="${v}"${on ? ' selected' : ''}>${l}</option>`;
    return `<div class="ed-top-in"><span class="ed-logo">V</span><div class="ed-crumb"><b>Loja online</b><span>Banners</span></div>
      <label class="ed-pick"><span>Loja de exemplo</span><select data-e="seg">${Object.entries(STORES).map(([k, v]) => opt(k, `${v.name} (${v.seg})`, k === E.seg)).join('')}</select></label>
      <label class="ed-pick"><span>Fidelidade</span><select data-e="loyalty">${opt('1', 'Ligada', E.loyalty)}${opt('0', 'Desligada', !E.loyalty)}</select></label>
      <span class="ed-saved">${E.saved ? 'Rascunho salvo neste navegador' : 'Rascunho só nesta aba'}</span>
      <a class="ed-btn ed-btn-line" href="index.html?seg=${E.seg}&pontos=${E.loyalty ? 1 : 0}" target="_blank" rel="noopener">${ICON.ext}Ver loja</a>
      <button class="ed-btn ed-btn-dark" data-e="publish">Publicar</button></div>`;
  }
  function brandBox() {
    const s = st(), sw = ['#9c3d5a', '#2e4a3f', '#2c55c9', '#b23a5e', '#8b5e34', '#0e7469', '#1b1d22'];
    return `<details class="ed-card ed-brand"${P.get('marca') === '1' ? ' open' : ''}><summary><span class="logo" style="background:${esc(s.accent)};color:${B.readableOn(s.accent)}">${esc(s.initial)}</span><span><b>Marca da loja</b><small>Nome, logo e cor usados na loja e nos banners</small></span></summary>
      <div class="ed-fields"><label class="ed-f"><span>Nome da loja</span><input data-brand="name" maxlength="40" value="${esc(s.name)}"></label>
      <div class="ed-f"><span>Cor da marca</span><div class="ed-swatches">${sw.map(c => `<button class="ed-sw${c === s.accent ? ' on' : ''}" data-e="accent" data-v="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('')}<label class="ed-sw ed-sw-custom" aria-label="Outra cor"><input type="color" data-brand="accent" value="${esc(s.accent)}"></label></div></div></div></details>`;
  }
  function listBox() {
    const c = ctx(), n = list().length;
    const rows = list().map((b, i) => {
      const prob = B.problem(b, c), name = B.MODELS[b.model].name;
      return `<li class="ed-row${i === E.sel ? ' on' : ''}${prob ? ' is-hidden' : ''}">
        <button class="ed-row-main" data-e="sel" data-i="${i}" aria-current="${i === E.sel}">${thumb(b, c)}<span class="ed-row-t"><b>${esc(b.title || name)}</b><small>${esc(name)}${prob ? ` · ${esc(prob)}` : ''}</small></span></button>
        <label class="ed-switch" title="Exibir na loja"><input type="checkbox" data-e="active" data-i="${i}"${b.active ? ' checked' : ''}><span class="sr">Exibir ${esc(b.title || name)} na loja</span><i></i></label>
        <span class="ed-order"><button data-e="up" data-i="${i}" aria-label="Mover para cima"${i ? '' : ' disabled'}>${ICON.up}</button><button data-e="down" data-i="${i}" aria-label="Mover para baixo"${i < n - 1 ? '' : ' disabled'}>${ICON.down}</button></span></li>`;
    }).join('');
    const picker = E.picker ? `<div class="ed-picker"><div class="ed-picker-head"><b>Escolha um modelo</b><small>Já vem preenchido com produtos e cores da sua loja. Depois é só ajustar.</small></div>
      <div class="ed-models">${Object.entries(B.MODELS).map(([k, m]) => { const off = m.requires === 'loyalty' && !E.loyalty; return `<button class="ed-model" data-e="add" data-m="${k}"${off ? ' disabled' : ''}>${thumb(B.normalize(suggest(k)), c)}<b>${m.name}</b><small>${off ? 'Ligue a fidelidade para usar' : m.about}</small></button>`; }).join('')}</div>
      <button class="ed-link" data-e="picker">Cancelar</button></div>` : '';
    return `<section class="ed-card"><header class="ed-head"><div><h2>Banners da loja</h2><p>${n} de ${B.MAX_BANNERS}. Aparecem nesta ordem; desligue os que não quer mostrar agora.</p></div></header>
      <ol class="ed-list">${rows}</ol>${picker || `<button class="ed-btn ed-btn-line ed-add" data-e="picker"${n >= B.MAX_BANNERS ? ' disabled' : ''}>${ICON.plus}Adicionar banner</button>`}
      <button class="ed-link ed-reset" data-e="reset">Voltar aos banners de exemplo</button></section>`;
  }
  const seg = (name, value, opts) => `<div class="ed-seg" role="radiogroup">${opts.map(([v, l]) => `<button role="radio" aria-checked="${v === value}" data-e="opt" data-k="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const field = (k, label, max, opt, b) => `<label class="ed-f"><span>${label}${opt ? ' <em>(opcional)</em>' : ''}<small data-count="${k}">${(b[k] || '').length}/${max}</small></span><input data-t="${k}" maxlength="${max}" value="${esc(b[k])}"></label>`;
  const asp = (b, i) => b.model === 'promo' ? 1 : b.model === 'loyalty' ? 0.75 : b.model === 'split' ? (b.options.frame === 'card' ? 1.14 : 1.06) : 2.25;
  function cropBox(ai, ab, f, z) {
    let vw = 1, vh = 1; if (ai > ab) vw = ab / ai; else vh = ai / ab;
    let x0 = (1 - vw) * f.x / 100, y0 = (1 - vh) * f.y / 100;
    const ox = x0 + vw * f.x / 100, oy = y0 + vh * f.y / 100; vw /= z; vh /= z; x0 = ox - vw * f.x / 100; y0 = oy - vh * f.y / 100;
    return `left:${x0 * 100}%;top:${y0 * 100}%;width:${vw * 100}%;height:${vh * 100}%`;
  }
  function imgUrl(img) { if (img.source === 'upload') return img.url; const p = st().products.find(x => x.id === img.productId); return p ? IMG(p.img, 600, 600) : ''; }
  function imgAsp(img) { if (img.source === 'product') return 1; const d = E.dims[img.url]; return d ? d.w / d.h : 0; }
  function framing(b, i) {
    const img = b.images[i], url = imgUrl(img), ai = imgAsp(img);
    if (!url) return '';
    if (!ai) { dimsOf(img.url); return '<p class="ed-hint">Carregando a imagem…</p>'; }
    const single = B.visible(D.layout, ctx()).length === 1 && ['spotlight', 'art'].includes(b.model);
    return `<div class="ed-frame-tool"><div class="ed-focus" data-focus="${i}" style="aspect-ratio:${ai}"><img src="${esc(url)}" alt="" draggable="false">
      <i class="ed-crop" data-crop="${i}" style="${cropBox(ai, asp(b, i), img.focus, img.zoom)}"></i>${single ? `<i class="ed-crop ed-crop-alt" data-crop-alt="${i}" style="${cropBox(ai, 4, img.focus, img.zoom)}"></i>` : ''}<span class="ed-dot" data-dot="${i}" style="left:${img.focus.x}%;top:${img.focus.y}%"></span></div>
      <p class="ed-hint">Toque na foto para escolher o ponto que nunca é cortado. A área clara é o que aparece no celular e no computador${single ? '; a linha tracejada, no computador com um banner só' : ''}.</p>
      <div class="ed-zoom"><span>Aproximar</span><input type="range" min="100" max="200" step="5" data-zoom="${i}" value="${Math.round(img.zoom * 100)}" aria-label="Aproximar a imagem"><button class="ed-link" data-e="center" data-i="${i}">Centralizar</button></div></div>`;
  }
  function slot(b, i) {
    const img = b.images[i] || { source: b.model === 'art' || b.model === 'spotlight' ? 'upload' : 'product' }, s = st();
    const tab = b.model === 'art' ? 'upload' : E.tab[b.id + ':' + i] || img.source;
    const src = b.model === 'art' ? '' : seg('src' + i, tab, [['product', 'Foto de produto'], ['upload', 'Enviar foto']]);
    const pick = tab === 'product' ? `<div class="ed-prods" role="listbox" aria-label="Produtos">${s.products.map(p => `<button role="option" class="ed-prod${p.id === img.productId ? ' on' : ''}" aria-selected="${p.id === img.productId}" data-e="prod" data-i="${i}" data-id="${p.id}" title="${esc(p.name)}"><img src="${IMG(p.img, 160, 160)}" alt="${esc(p.name)}" loading="lazy">${p.stock <= 0 ? '<small>Esgotado</small>' : ''}</button>`).join('')}</div>`
      : `<label class="ed-upload"><input type="file" accept="image/jpeg,image/png,image/webp" data-upload="${i}"><span>${img.url ? 'Trocar imagem' : 'Escolher imagem do aparelho'}</span><small>JPG, PNG ou WebP. Ideal: 1800 × 800 px.</small></label>`;
    return `<div class="ed-slot">${b.images.length > 1 || i > 0 ? `<div class="ed-slot-head"><b>${i + 1}ª foto</b>${i > 0 ? `<button class="ed-link" data-e="rmimg" data-i="${i}">Remover</button>` : ''}</div>` : ''}${src}${pick}${b.images[i] && (tab === img.source) ? framing(b, i) : ''}</div>`;
  }
  function form(b) {
    const c = ctx(), s = st(), m = B.MODELS[b.model], tt = b.target.type;
    const models = `<div class="ed-models-row">${Object.entries(B.MODELS).map(([k, mm]) => `<button class="ed-chip${k === b.model ? ' on' : ''}" aria-pressed="${k === b.model}" data-e="model" data-m="${k}"${mm.requires === 'loyalty' && !E.loyalty ? ' disabled' : ''}>${mm.name}</button>`).join('')}</div>`;
    let imgs = '';
    if (b.model === 'loyalty') imgs = `<div class="ed-sec"><h3>Fotos</h3>${seg('auto', b.images.length ? 'pick' : 'auto', [['auto', 'Automático'], ['pick', 'Escolher produtos']])}${b.images.length ? b.images.map((_, i) => slot(b, i)).join('') + (b.images.length < 2 ? `<button class="ed-link" data-e="addimg">Adicionar segunda foto</button>` : '') : '<p class="ed-hint">Mostra sozinho os produtos que o cliente já pode resgatar com o saldo dele.</p>'}</div>`;
    else imgs = `<div class="ed-sec"><h3>${b.model === 'art' ? 'Arte' : b.model === 'promo' ? 'Fotos' : 'Imagem'}</h3>${b.model === 'art' ? '<p class="ed-hint">Envie a arte pronta. Deixe os textos longe das bordas: o celular e o computador mostram a mesma área.</p>' : ''}${(b.images.length ? b.images : [null]).map((_, i) => slot(b, i)).join('')}${b.model === 'promo' && b.images.length === 1 ? `<button class="ed-link" data-e="addimg">Adicionar segunda foto</button>` : ''}</div>`;
    const ideas = IDEAS[b.model]().filter(x => x !== b.title).slice(0, 3);
    const texts = b.model === 'art' ? `<div class="ed-sec"><h3>Texto</h3>${field('title', 'O que a arte diz (para quem usa leitor de tela)', B.LIMITS.title, false, b)}</div>`
      : `<div class="ed-sec"><h3>Textos</h3>${field('kicker', 'Texto superior', B.LIMITS.kicker, true, b)}${field('title', 'Título', B.LIMITS.title, false, b)}${ideas.length ? `<div class="ed-ideas">${ideas.map(x => `<button class="ed-idea" data-e="idea" data-k="title" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
        ${field('text', 'Descrição', B.LIMITS.text, true, b)}${field('button', 'Texto do botão', B.LIMITS.button, true, b)}<div class="ed-ideas">${BTN_IDEAS[b.model].filter(x => x !== b.button).map(x => `<button class="ed-idea" data-e="idea" data-k="button" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`;
    const tOpts = Object.entries(B.TARGETS).filter(([k]) => k !== 'link' || tt === 'link').map(([k, l]) => `<option value="${k}"${k === tt ? ' selected' : ''}${k === 'loyalty' && !E.loyalty ? ' disabled' : ''}>${l}${k === 'loyalty' && !E.loyalty ? ' (desligada)' : ''}</option>`).join('');
    const sub = tt === 'product' ? `<select data-e="tid" aria-label="Produto">${s.products.map(p => `<option value="${p.id}"${p.id === b.target.id ? ' selected' : ''}>${esc(p.name)}${p.stock <= 0 ? ' (esgotado)' : ''}</option>`).join('')}</select>`
      : tt === 'category' ? `<select data-e="tid" aria-label="Categoria">${s.cats.map(x => `<option${x === b.target.id ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>` : tt === 'link' ? `<input data-t="url" value="${esc(b.target.url || '')}" aria-label="Endereço do link">` : '';
    const dest = `<div class="ed-sec"><h3>${b.model === 'art' ? 'Ao tocar na arte' : 'O botão leva para'}</h3><div class="ed-dest"><select data-e="ttype" aria-label="Destino">${tOpts}</select>${sub}</div></div>`;
    let colors = '';
    if (b.model !== 'art') {
      const pals = B.palettes(s.accent), url = b.images[0] && imgUrl(b.images[0]), sp = url && E.sampled[url];
      if (url && !sp) sample(url);
      const all = [...pals, ...(sp ? [{ id: 'foto', name: 'Da foto', ...sp }] : [])];
      const k = B.ensureContrast(b.colors.bg, b.colors.fg);
      colors = `<div class="ed-sec"><h3>Cores</h3><div class="ed-pals">${all.map(p => `<button class="ed-pal${p.bg === b.colors.bg && p.fg === b.colors.fg ? ' on' : ''}" data-e="pal" data-bg="${p.bg}" data-fg="${p.fg}" style="background:${p.bg};color:${p.fg}" title="${esc(p.name)}"><b>Aa</b><small>${esc(p.name)}</small></button>`).join('')}</div>
        <div class="ed-custom"><label><input type="color" data-c="bg" value="${b.colors.bg}"><span>${b.model === 'spotlight' ? 'Sombra sob o texto' : 'Fundo'}</span></label><label><input type="color" data-c="fg" value="${b.colors.fg}"><span>Texto</span></label></div>
        ${k.adjusted ? `<p class="ed-warn">${ICON.warn}<span>Essas cores ficam difíceis de ler. Na loja usamos ${k.fg === '#ffffff' ? 'branco' : 'preto'} no texto. <button class="ed-link" data-e="fix">Usar a cor sugerida</button></span></p>` : ''}</div>`;
    }
    const layout = b.model === 'split' ? `<div class="ed-sec"><h3>Arrumação</h3><div class="ed-two"><div class="ed-f"><span>Foto do lado</span>${seg('side', b.options.side, [['end', 'Direito'], ['start', 'Esquerdo']])}</div><div class="ed-f"><span>Enquadramento</span>${seg('frame', b.options.frame, [['fill', 'Até a borda'], ['card', 'Com margem']])}</div></div></div>`
      : b.model === 'spotlight' ? `<div class="ed-sec"><h3>Arrumação</h3><div class="ed-f"><span>Posição do texto</span>${seg('align', b.options.align, [['start', 'À esquerda'], ['center', 'No centro'], ['bottom', 'Embaixo']])}</div></div>` : '';
    return `<section class="ed-card ed-form" aria-label="Editar banner"><header class="ed-head"><div><h2>Editar banner</h2><p>${esc(m.about)}</p></div>
      <label class="ed-switch ed-switch-l"><input type="checkbox" data-e="active" data-i="${E.sel}"${b.active ? ' checked' : ''}><span>Exibir</span><i></i></label></header>
      <div class="ed-sec"><h3>Modelo</h3>${models}</div>${imgs}${texts}${dest}${colors}${layout}
      <footer class="ed-form-foot"><button class="ed-btn ed-btn-line" data-e="dup">Duplicar</button><button class="ed-btn ed-btn-line ed-danger" data-e="del">Excluir</button></footer></section>`;
  }
  function checksHtml(b, compact) {
    if (!b) return '';
    let all = checks(b); if (compact) { all = all.filter(c => c[0] !== 'ok'); if (!all.length) all = [['ok', 'Tudo certo neste banner: legível e sem cortes.']]; }
    return `<ul class="ed-checks">${all.map(([k, t, act]) => `<li class="ed-ck ed-ck-${k}">${k === 'ok' ? ICON.ok : k === 'info' ? ICON.info : ICON.warn}<span>${esc(t)}${act === 'fix' ? ' <button class="ed-link" data-e="fix">Corrigir</button>' : ''}</span></li>`).join('')}</ul>`;
  }
  function mobilePreview(b) {
    if (!b) return '';
    const c = ctx(), html = B.render({ ...b, active: true }, c);
    return `<section class="ed-mprev" aria-label="Prévia do banner">${seg('mview', E.mview, [['celular', 'Celular'], ['computador', 'Computador']])}
      <div class="ed-mstage" data-mv="${E.mview}"><div class="ed-mbox">${html}</div></div>${checksHtml(b, true)}</section>`;
  }
  function previewShell() {
    const q = `&seg=${E.seg}&pontos=${E.loyalty ? 1 : 0}&login=${E.logged ? 1 : 0}&sacola=vazia`;
    return `<div class="ed-prev-head"><div><h2>Prévia da loja</h2><p>Muda enquanto você edita. Um banner só, ajustado sozinho ao celular e ao computador.</p></div>
      <div class="ed-prev-tools">${seg('view', E.view, [['ambos', 'Os dois'], ['celular', 'Celular'], ['computador', 'Computador']])}
      <label class="ed-pick ed-pick-l"><span>Cliente</span><select data-e="logged"><option value="1"${E.logged ? ' selected' : ''}>Conectada</option><option value="0"${E.logged ? '' : ' selected'}>Visitante</option></select></label></div></div>
      <div class="ed-stage" data-view="${E.view}"><figure class="ed-dev ed-phone"><div class="ed-scr"><iframe title="Prévia no celular" src="index.html?embed=1${q}" width="390" height="844"></iframe></div><figcaption>Celular</figcaption></figure>
      <div class="ed-col2"><figure class="ed-dev ed-desk"><div class="ed-scr"><iframe title="Prévia no computador" src="index.html?embed=1${q}" width="1280" height="800"></iframe></div><figcaption>Computador</figcaption></figure>
      <div class="ed-checks-wrap"><h3>Verificação do banner selecionado</h3><div id="ed-checks"></div></div></div></div>`;
  }

  /* ---------- Desenho e sincronia ---------- */
  function renderSide() {
    if (E.sel >= list().length) E.sel = Math.max(0, list().length - 1);
    const b = cur(), side = document.getElementById('ed-side');
    document.getElementById('ed-top').innerHTML = topbar();
    const y = side.scrollTop;
    side.innerHTML = mobilePreview(b) + brandBox() + listBox() + (b ? form(b) : '<section class="ed-card"><p class="ed-hint">Nenhum banner. Use Adicionar banner para criar o primeiro.</p></section>');
    side.scrollTop = y;
    document.getElementById('ed-checks').innerHTML = checksHtml(b);
    fitM();
    document.getElementById('ed-toast').innerHTML = E.toast ? `<div class="ed-toast" role="status">${esc(E.toast)}</div>` : '';
  }
  function fitM() {
    const mb = document.querySelector('.ed-mstage[data-mv="computador"] .ed-mbox'); if (!mb) return;
    const k = Math.min(1, mb.parentElement.clientWidth / 580); mb.style.transform = `scale(${k})`; mb.parentElement.style.height = Math.ceil(580 * 4 / 9 * k) + 'px';
  }
  let syncT;
  function sync(full = false) {
    save(); clearTimeout(syncT);
    syncT = setTimeout(() => {
      const msg = { ...D, type: 'vitrine:draft', seg: E.seg, loyalty: E.loyalty, logged: E.logged, focus: cur()?.id, full };
      document.querySelectorAll('.ed-stage iframe').forEach(f => f.contentWindow?.postMessage(msg, '*'));
    }, 60);
  }
  function light() {
    const b = cur(); if (!b) return;
    const c = ctx(), row = document.querySelector('.ed-row.on');
    if (row) { row.querySelector('.ed-thumb').outerHTML = thumb(b, c); row.querySelector('.ed-row-t b').textContent = b.title || B.MODELS[b.model].name; }
    const mb = document.querySelector('.ed-mbox'); if (mb) { mb.innerHTML = B.render({ ...b, active: true }, c); fitM(); }
    const ck = checksHtml(b); document.getElementById('ed-checks').innerHTML = ck;
    const mc = document.querySelector('.ed-mprev .ed-checks'); if (mc) mc.outerHTML = checksHtml(b, true);
    document.querySelectorAll('[data-count]').forEach(el => { el.textContent = `${(b[el.dataset.count] || '').length}/${B.LIMITS[el.dataset.count]}`; });
    sync();
  }
  function commit(full = false) { D.layout = B.layout(D.layout); renderSide(); sync(full); }
  function fit() {
    const stage = document.querySelector('.ed-stage'); if (!stage || !stage.offsetParent) return;
    const W = stage.clientWidth, H = innerHeight - stage.getBoundingClientRect().top - 24, gap = 24;
    let sp = Math.min(0.82, Math.max(0.5, H / 844)), sd = (W - 390 * sp - gap) / 1280;
    if (E.view === 'celular') { sp = Math.min(1, Math.max(0.6, H / 844)); }
    if (E.view === 'computador') sd = W / 1280;
    const set = (sel, w, h, s) => { const el = stage.querySelector(sel + ' .ed-scr'); if (!el) return; el.style.width = w * s + 'px'; el.style.height = h * s + 'px'; el.firstElementChild.style.transform = `scale(${s})`; };
    set('.ed-phone', 390, 844, sp); set('.ed-desk', 1280, 800, Math.max(0.3, sd));
  }

  /* ---------- Imagens: tamanho, envio e cor média ---------- */
  function dimsOf(url) {
    if (E.dims[url] || E.dims[url] === 0) return; E.dims[url] = 0;
    const i = new Image(); i.onload = () => { E.dims[url] = { w: i.naturalWidth, h: i.naturalHeight }; renderSide(); }; i.src = url;
  }
  function sample(url) {
    if (E.sampled[url] !== undefined) return; E.sampled[url] = null;
    const i = new Image(); i.crossOrigin = 'anonymous';
    i.onload = () => { try {
      const cv = document.createElement('canvas'); cv.width = cv.height = 24; const g = cv.getContext('2d'); g.drawImage(i, 0, 0, 24, 24);
      const d = g.getImageData(0, 0, 24, 24).data; let r = 0, gg = 0, bb = 0; for (let k = 0; k < d.length; k += 4) { r += d[k]; gg += d[k + 1]; bb += d[k + 2]; }
      const n = d.length / 4, avg = '#' + [r, gg, bb].map(v => Math.round(v / n).toString(16).padStart(2, '0')).join('');
      const bg = B.contrast(avg, '#ffffff') < 3 ? B.mix(avg, '#ffffff', 0.55) : B.mix(avg, '#0d0e10', 0.35);
      E.sampled[url] = { bg, fg: B.readableOn(bg) }; renderSide();
    } catch { E.sampled[url] = false; } };
    i.onerror = () => { E.sampled[url] = false; }; i.src = url;
  }
  async function readUpload(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error('Use uma imagem JPG, PNG ou WebP.');
    if (file.size > 15e6) throw Error('A imagem passa de 15 MB. Escolha uma menor.');
    const src = URL.createObjectURL(file);
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error('Não foi possível abrir essa imagem.')); i.src = src; });
    const s = Math.min(1, 1800 / img.naturalWidth), w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(src);
    const data = cv.toDataURL('image/webp', 0.86); E.dims[data] = { w: img.naturalWidth, h: img.naturalHeight, ratio: w / h }; return data;
  }
  function setFocusFromPointer(el, e) {
    const i = Number(el.dataset.focus), b = cur(), img = b.images[i], r = el.getBoundingClientRect();
    img.focus = { x: Math.round(Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100))), y: Math.round(Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100))) };
    el.querySelector('[data-dot]').style.cssText = `left:${img.focus.x}%;top:${img.focus.y}%`;
    el.querySelector('[data-crop]').style.cssText = cropBox(imgAsp(img), asp(b, i), img.focus, img.zoom);
    const alt = el.querySelector('[data-crop-alt]'); if (alt) alt.style.cssText = cropBox(imgAsp(img), 4, img.focus, img.zoom);
    light();
  }

  /* ---------- Eventos ---------- */
  function say(t) { E.toast = t; renderSide(); clearTimeout(say.t); say.t = setTimeout(() => { E.toast = ''; document.getElementById('ed-toast').innerHTML = ''; }, 3200); }
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-e]'); if (!el || el.disabled) return;
    const a = el.dataset.e, i = Number(el.dataset.i), b = cur();
    if (a === 'sel') { E.sel = i; E.picker = false; renderSide(); sync(); }
    else if (a === 'up' || a === 'down') { const j = a === 'up' ? i - 1 : i + 1, l = list(); [l[i], l[j]] = [l[j], l[i]]; E.sel = j; commit(); }
    else if (a === 'picker') { E.picker = !E.picker; renderSide(); }
    else if (a === 'add') { list().push(suggest(el.dataset.m)); E.sel = list().length - 1; E.picker = false; commit(); say(`${B.MODELS[el.dataset.m].name} adicionado no fim da lista.`); }
    else if (a === 'model') { const m = el.dataset.m; let imgs = m === 'loyalty' ? [] : m === 'art' ? b.images.filter(x => x.source === 'upload') : b.images; if (!imgs.length && m !== 'loyalty' && m !== 'art') imgs = suggest(m).images; b.model = m; b.images = imgs.slice(0, B.MODELS[m].images[1]); if (MODEL_PAL[m]) b.colors = pal(MODEL_PAL[m]); if (m === 'loyalty') b.target = { type: 'loyalty' }; commit(); }
    else if (a === 'opt') {
      const k = el.dataset.k, v = el.dataset.v;
      if (k === 'view') { E.view = v; document.querySelector('.ed-stage').dataset.view = v; document.querySelectorAll('[data-k="view"]').forEach(x => x.setAttribute('aria-checked', x.dataset.v === v)); fit(); return; }
      if (k === 'mview') { E.mview = v; renderSide(); return; }
      if (k.startsWith('src')) { E.tab[b.id + ':' + k.slice(3)] = v; renderSide(); return; }
      if (k === 'auto') b.images = v === 'auto' ? [] : st().products.filter(p => p.pts && p.stock > 0).slice(0, 2).map(p => ({ source: 'product', productId: p.id }));
      else b.options[k] = v;
      commit();
    }
    else if (a === 'prod') { const n = Number(el.dataset.i), id = el.dataset.id; b.images[n] = { source: 'product', productId: id, focus: { x: 50, y: 50 }, zoom: 1 }; if (b.target.type === 'catalog' && b.model === 'split') b.target = { type: 'product', id }; commit(); }
    else if (a === 'addimg') { const used = new Set(b.images.map(x => x.productId)); const p = st().products.find(x => !used.has(x.id) && x.stock > 0 && (b.model !== 'loyalty' || x.pts)); if (p) { b.images.push({ source: 'product', productId: p.id }); commit(); } }
    else if (a === 'rmimg') { b.images.splice(i, 1); commit(); }
    else if (a === 'center') { b.images[i].focus = { x: 50, y: 50 }; b.images[i].zoom = 1; commit(); }
    else if (a === 'idea') { b[el.dataset.k] = el.dataset.v; commit(); }
    else if (a === 'pal') { b.colors = { bg: el.dataset.bg, fg: el.dataset.fg }; commit(); }
    else if (a === 'fix') { b.colors.fg = B.readableOn(b.colors.bg); commit(); }
    else if (a === 'accent') { D.brand.accent = el.dataset.v; commit(true); }
    else if (a === 'dup') { const copy = JSON.parse(JSON.stringify(b)); copy.id = 'n' + Date.now().toString(36); copy.active = false; list().splice(E.sel + 1, 0, copy); E.sel += 1; commit(); say('Cópia criada desligada, logo abaixo do original.'); }
    else if (a === 'del') { const name = b.title || B.MODELS[b.model].name; list().splice(E.sel, 1); E.sel = Math.max(0, E.sel - 1); commit(); say(`“${name}” foi excluído do rascunho.`); }
    else if (a === 'reset') { localStorage.removeItem(KEY(E.seg)); D = fresh(E.seg); E.sel = 0; commit(true); say('Banners de exemplo restaurados.'); }
    else if (a === 'publish') say('Protótipo: nada foi publicado. Na versão real, Publicar atualiza a loja com estes banners.');
  });
  root.addEventListener('change', e => {
    const el = e.target, b = cur(), a = el.dataset.e;
    if (a === 'active') { list()[Number(el.dataset.i)].active = el.checked; commit(); }
    else if (a === 'seg') { E.seg = el.value; D = load(E.seg); E.sel = 0; E.picker = false; commit(true); }
    else if (a === 'loyalty') { E.loyalty = el.value === '1'; commit(true); }
    else if (a === 'logged') { E.logged = el.value === '1'; commit(true); }
    else if (a === 'ttype') { b.target = { type: el.value, ...(el.value === 'product' ? { id: b.images.find(x => x.productId)?.productId || st().products[0].id } : el.value === 'category' ? { id: st().cats[0] } : {}) }; commit(); }
    else if (a === 'tid') { b.target.id = el.value; commit(); }
    else if (el.dataset.upload !== undefined) {
      const n = Number(el.dataset.upload), file = el.files[0]; if (!file) return;
      readUpload(file).then(url => { b.images[n] = { source: 'upload', url, focus: { x: 50, y: 50 }, zoom: 1 }; commit(); }).catch(err => say(err.message));
    }
    else if (el.dataset.c) { b.colors[el.dataset.c] = el.value; commit(); }
    else if (el.dataset.brand === 'accent') { D.brand.accent = el.value; commit(true); }
  });
  root.addEventListener('input', e => {
    const el = e.target, b = cur();
    if (el.dataset.t && b) { if (el.dataset.t === 'url') b.target.url = el.value.trim(); else b[el.dataset.t] = el.value; light(); }
    else if (el.dataset.zoom !== undefined) { const i = Number(el.dataset.zoom); b.images[i].zoom = Number(el.value) / 100; const f = el.closest('.ed-frame-tool').querySelector('.ed-focus'); f.querySelector('[data-crop]').style.cssText = cropBox(imgAsp(b.images[i]), asp(b, i), b.images[i].focus, b.images[i].zoom); light(); }
    else if (el.dataset.brand === 'name') { D.brand.name = el.value.slice(0, 40); D.brand.initial = (el.value.trim()[0] || 'L').toUpperCase(); sync(true); }
  });
  let dragging = null;
  root.addEventListener('pointerdown', e => { const f = e.target.closest('[data-focus]'); if (!f) return; dragging = f; f.setPointerCapture(e.pointerId); setFocusFromPointer(f, e); });
  root.addEventListener('pointermove', e => { if (dragging) setFocusFromPointer(dragging, e); });
  root.addEventListener('pointerup', () => { if (dragging) { dragging = null; commit(); } });
  addEventListener('resize', fit);

  root.innerHTML = `<header class="ed-top" id="ed-top"></header><div class="ed-grid"><div class="ed-side" id="ed-side"></div><section class="ed-preview" aria-label="Prévia da loja">${previewShell()}</section></div><div id="ed-toast"></div>`;
  document.querySelectorAll('.ed-stage iframe').forEach(f => f.addEventListener('load', () => sync(true)));
  // Estados para as capturas do relatório (só no protótipo).
  if (P.get('demo') === 'avisos' && cur()) { cur().title = 'Sérum facial de vitamina C com ácido hialurônico para todos os tipos'; cur().colors = { bg: '#d9c7cc', fg: '#ffffff' }; }
  D.layout = B.layout(D.layout); renderSide(); fit();
  if (window.ARTE_EXEMPLO) dimsOf(window.ARTE_EXEMPLO);
  window.EDITOR = { E, get D() { return D; } };
})();
