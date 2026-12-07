// VECONI Loja Online — editor de banners universais (layout V2) no painel da loja.
// Só aparece para empresas liberadas no painel master (bannerEditor). Usa o mesmo módulo que desenha a loja
// (js/loja/storefront-banners.js), então o que o lojista vê aqui é o que o cliente vê.
// O layout editado é o rascunho da loja: o painel salva e o botão Publicar leva para a loja.
(function () {
  'use strict';
  const B = window.StoreBanners;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (d, w = 18) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    up: svg('<path d="m18 15-6-6-6 6"/>'), down: svg('<path d="m6 9 6 6 6-6"/>'), plus: svg('<path d="M12 5v14M5 12h14"/>'),
    ok: svg('<path d="M20 6 9 17l-5-5"/>', 16), info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', 16),
    warn: svg('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>', 16)
  };
  const BTN_IDEAS = { split: ['Ver produto', 'Comprar agora'], spotlight: ['Ver catálogo', 'Ver coleção'], promo: ['Ver ofertas', 'Aproveitar'], loyalty: ['Ver resgatáveis', 'Ver meus pontos'], art: [] };
  const MODEL_PAL = { split: 'claro', spotlight: 'escuro', promo: 'marca', loyalty: 'pontos' };
  const WHY = { product: 'o produto está esgotado ou saiu da loja', category: 'a categoria não está na loja', loyalty: 'a fidelidade está desligada', offers: 'não há produto com preço promocional', link: 'o link não é válido' };
  const clip = (v, n) => String(v || '').slice(0, n);

  function create(opts) {
    const E = { sel: 0, picker: false, mview: 'celular', tab: {}, dims: {}, sampled: {}, busy: false };
    let host = null;
    const L = () => opts.layout(), list = () => L().banners, cur = () => list()[E.sel];
    const ro = () => opts.readOnly();
    const data = () => opts.ctx();
    const ctx = () => { const d = data(); return { ...d, preview: true, href: () => '#', money: d.money, points: d.points }; };
    const pal = id => { const p = B.palettes(data().accent).find(x => x.id === id) || B.palettes(data().accent)[0]; return { bg: p.bg, fg: p.fg }; };
    const inStock = () => data().products.filter(p => p.stock !== 0);
    const productUrl = id => data().products.find(p => p.id === id)?.imageUrl || '';
    const newId = () => 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

    /* ---------- Sugestões com os produtos da loja ---------- */
    function suggest(model) {
      const d = data(), prods = inStock().filter(p => p.imageUrl), feat = prods[0];
      const offers = prods.filter(p => p.compare > p.price), off = offers.length ? Math.max(...offers.map(p => Math.round((1 - p.price / p.compare) * 100))) : 0;
      const base = { id: newId(), model, active: true, target: { type: 'catalog' }, images: [] };
      const img = p => ({ source: 'product', productId: p.id });
      if (model === 'split') return { ...base, kicker: 'Destaque', title: clip(feat?.name || 'Novidade na loja', B.LIMITS.title), button: 'Ver produto', ...(feat ? { target: { type: 'product', id: feat.id }, images: [img(feat)] } : {}), colors: pal('claro') };
      if (model === 'spotlight') return { ...base, kicker: '', title: clip(`Conheça a ${d.storeName || 'loja'}`, B.LIMITS.title), button: 'Ver catálogo', images: feat ? [img(feat)] : [], colors: pal('escuro') };
      if (model === 'promo') { const two = (offers.length ? offers : prods).slice(0, 2); return { ...base, kicker: off ? `Até ${off}% off` : 'Oferta', title: 'Ofertas da semana', button: 'Ver ofertas', target: { type: offers.length ? 'offers' : 'catalog' }, images: two.map(img), colors: pal('marca') }; }
      if (model === 'loyalty') return { ...base, title: 'Seus pontos viram produtos', button: 'Ver resgatáveis', target: { type: 'loyalty' }, colors: pal('pontos') };
      return { ...base, title: 'Arte da campanha' };
    }
    const ideas = b => ({
      split: [b.images[0]?.productId && data().products.find(p => p.id === b.images[0].productId)?.name, 'Chegou novidade', 'Mais vendido da semana'],
      spotlight: ['Nova coleção', 'Entrega no bairro', `Conheça a ${data().storeName || 'loja'}`],
      promo: ['Ofertas da semana', 'Leve 3, pague 2'], loyalty: ['Seus pontos viram produtos', 'Junte pontos a cada compra'], art: []
    }[b.model] || []).filter(Boolean).map(x => clip(x, B.LIMITS.title)).filter(x => x !== b.title).slice(0, 3);

    /* ---------- Verificações (o mesmo CSS da loja mede o que cabe) ---------- */
    function measure(b) {
      let box = document.getElementById('bev-measure');
      if (!box) { box = document.createElement('div'); box.id = 'bev-measure'; box.className = 'bev-measure'; box.setAttribute('aria-hidden', 'true'); document.body.append(box); }
      const c = ctx(), single = B.visible(L(), c).length === 1;
      const sizes = [['celular', 343], ['computador', 580], ...(single ? [['unico', 1176]] : [])];
      box.innerHTML = sizes.map(([k, w]) => `<div data-k="${k}" style="width:${w}px">${B.render({ ...b, active: true }, c)}</div>`).join('');
      box.querySelector('[data-k="unico"] .sb')?.style.setProperty('aspect-ratio', '4 / 1');
      const out = {}; box.querySelectorAll('[data-k]').forEach(el => { out[el.dataset.k] = B.fitIssues(el); }); return out;
    }
    function checks(b) {
      const c = ctx(), out = [], m = measure(b), prob = B.problem(b, c), num = n => n.toFixed(1).replace('.', ',');
      if (prob) out.push(['bad', prob === 'Desativado' ? 'Desligado: este banner não aparece na loja.' : prob + '.']);
      if (b.model !== 'art') {
        const k = B.ensureContrast(b.colors.bg, b.colors.fg), r = num(B.contrast(b.colors.bg, b.colors.fg));
        out.push(k.adjusted ? ['warn', `Pouco contraste (${r}:1). Na loja o texto sai em ${k.fg === '#ffffff' ? 'branco' : 'preto'} para continuar legível.`, 'fix'] : ['ok', `Texto legível sobre o fundo (contraste ${r}:1).`]);
      } else if (!b.title.trim()) out.push(['bad', 'Descreva o que a arte diz. O texto é lido para quem usa leitor de tela.']);
      const cut = ['celular', 'computador', 'unico'].filter(k => m[k]?.some(i => i.field === 'title'));
      if (cut.length) out.push(['warn', `O título não coube ${cut[0] === 'celular' ? 'no celular' : 'no computador'} e aparece cortado. Tente até ${Math.max(18, Math.floor(b.title.length * 0.75))} caracteres.`]);
      else if (b.model !== 'art' && b.title) out.push(['ok', 'O título cabe inteiro no celular e no computador.']);
      if (b.text && m.celular?.some(i => i.field === 'text-hidden')) out.push(['info', 'No celular a descrição fica oculta para o banner continuar baixo. No computador ela aparece.']);
      if (m.computador?.some(i => i.field === 'text')) out.push(['warn', 'A descrição ficou longa para o computador. Encurte para caber em duas linhas.']);
      b.images.forEach((img, i) => { const d = img.source === 'upload' && E.dims[img.url]; if (d && d.w < 1000) out.push(['warn', `${b.images.length > 1 ? `A ${i + 1}ª imagem` : 'A imagem'} tem ${d.w} px de largura e pode ficar borrada no computador. Envie uma foto maior.`]); });
      const t = B.resolveTarget(b.target, c);
      if (t.type !== b.target.type) out.push(['warn', `O botão leva ao catálogo porque ${WHY[b.target.type]}.`]);
      return out;
    }
    const checksHtml = b => b ? `<ul class="ed-checks">${checks(b).map(([k, t, act]) => `<li class="ed-ck ed-ck-${k}">${k === 'ok' ? ICON.ok : k === 'info' ? ICON.info : ICON.warn}<span>${esc(t)}${act === 'fix' && !ro() ? ' <button type="button" class="ed-link" data-e="fix">Corrigir</button>' : ''}</span></li>`).join('')}</ul>` : '';

    /* ---------- Partes da tela ---------- */
    const thumb = (b, c) => `<span class="ed-thumb" aria-hidden="true"><span class="ed-thumb-in">${B.render({ ...b, active: true }, c).replace(/^<a /, '<span ').replace(/<\/a>$/, '</span>').replace(/ href="[^"]*"/, '').replace(/ target="_blank" rel="noopener noreferrer"/, '')}</span></span>`;
    const seg = (name, value, list_) => `<div class="ed-seg" role="radiogroup">${list_.map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === value}" data-e="opt" data-k="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
    function previewBox(b) {
      if (!b) return '';
      return `<section class="ed-card ed-mprev" aria-label="Prévia do banner selecionado"><div class="ed-head"><div><h2>Prévia do banner</h2><p>A loja inteira aparece na prévia ao lado.</p></div>${seg('mview', E.mview, [['celular', 'Celular'], ['computador', 'Computador']])}</div>
        <div class="ed-mstage" data-mv="${E.mview}"><div class="ed-mbox">${B.render({ ...b, active: true }, ctx())}</div></div>${checksHtml(b)}</section>`;
    }
    function listBox() {
      const c = ctx(), n = list().length, loyalty = data().loyalty;
      const rows = list().map((b, i) => {
        const prob = B.problem(b, c), name = B.MODELS[b.model].name;
        return `<li class="ed-row${i === E.sel ? ' on' : ''}${prob ? ' is-hidden' : ''}">
          <button type="button" class="ed-row-main" data-e="sel" data-i="${i}" aria-current="${i === E.sel}">${thumb(b, c)}<span class="ed-row-t"><b>${esc(b.title || name)}</b><small>${esc(name)}${prob ? `. ${esc(prob)}` : ''}</small></span></button>
          <label class="ed-switch" title="Exibir na loja"><input type="checkbox" data-e="active" data-i="${i}"${b.active ? ' checked' : ''}${ro() ? ' disabled' : ''}><span class="ed-sr">Exibir ${esc(b.title || name)} na loja</span><i></i></label>
          <span class="ed-order"><button type="button" data-e="up" data-i="${i}" aria-label="Mover para cima"${i && !ro() ? '' : ' disabled'}>${ICON.up}</button><button type="button" data-e="down" data-i="${i}" aria-label="Mover para baixo"${i < n - 1 && !ro() ? '' : ' disabled'}>${ICON.down}</button></span></li>`;
      }).join('');
      const picker = E.picker ? `<div class="ed-picker"><div class="ed-picker-head"><b>Escolha um modelo</b><small>Já vem preenchido com produtos e cores da sua loja. Depois é só ajustar.</small></div>
        <div class="ed-models">${Object.entries(B.MODELS).map(([k, m]) => { const off = m.requires === 'loyalty' && !loyalty; return `<button type="button" class="ed-model" data-e="add" data-m="${k}"${off ? ' disabled' : ''}>${thumb(B.normalize(suggest(k)), c)}<b>${m.name}</b><small>${off ? 'Disponível quando os resgates em pontos estiverem ligados' : m.about}</small></button>`; }).join('')}</div>
        <button type="button" class="ed-link" data-e="picker">Cancelar</button></div>` : '';
      return `<section class="ed-card"><header class="ed-head"><div><h2>Banners da loja</h2><p>${n} de ${B.MAX_BANNERS}. Aparecem nesta ordem. Desligue os que não quer mostrar agora.</p></div></header>
        ${n ? `<ol class="ed-list">${rows}</ol>` : '<p class="ed-hint">Nenhum banner ainda. A loja mostra os produtos direto.</p>'}${picker || (ro() ? '' : `<button type="button" class="ed-btn ed-btn-line ed-add" data-e="picker"${n >= B.MAX_BANNERS ? ' disabled' : ''}>${ICON.plus}Adicionar banner</button>`)}
        <label class="ed-check"><input type="checkbox" data-e="featured"${L().featured !== false ? ' checked' : ''}${ro() ? ' disabled' : ''}> Mostrar a seção de destaques abaixo dos banners</label></section>`;
    }
    const field = (k, label, max, optional, b) => `<label class="ed-f"><span>${label}${optional ? ' <em>(opcional)</em>' : ''}<small data-count="${k}">${(b[k] || '').length}/${max}</small></span><input type="text" data-t="${k}" maxlength="${max}" value="${esc(b[k])}"></label>`;
    const asp = b => b.model === 'promo' ? 1 : b.model === 'loyalty' ? 0.75 : b.model === 'split' ? (b.options.frame === 'card' ? 1.14 : 1.06) : 2.25;
    function cropBox(ai, ab, f, z) {
      let vw = 1, vh = 1; if (ai > ab) vw = ab / ai; else vh = ai / ab;
      let x0 = (1 - vw) * f.x / 100, y0 = (1 - vh) * f.y / 100;
      const ox = x0 + vw * f.x / 100, oy = y0 + vh * f.y / 100; vw /= z; vh /= z; x0 = ox - vw * f.x / 100; y0 = oy - vh * f.y / 100;
      return `left:${x0 * 100}%;top:${y0 * 100}%;width:${vw * 100}%;height:${vh * 100}%`;
    }
    const imgUrl = img => img.source === 'upload' ? img.url : productUrl(img.productId);
    const imgAsp = img => img.source === 'product' ? 1 : (E.dims[img.url] ? E.dims[img.url].w / E.dims[img.url].h : 0);
    function framing(b, i) {
      const img = b.images[i], url = imgUrl(img), ai = imgAsp(img);
      if (!url) return '';
      if (!ai) { dimsOf(img.url); return '<p class="ed-hint">Carregando a imagem…</p>'; }
      const single = B.visible(L(), ctx()).length === 1 && ['spotlight', 'art'].includes(b.model);
      return `<div class="ed-frame-tool"><div class="ed-focus" data-focus="${i}" style="aspect-ratio:${ai}"><img src="${esc(url)}" alt="" draggable="false">
        <i class="ed-crop" data-crop="${i}" style="${cropBox(ai, asp(b), img.focus, img.zoom)}"></i>${single ? `<i class="ed-crop ed-crop-alt" data-crop-alt="${i}" style="${cropBox(ai, 4, img.focus, img.zoom)}"></i>` : ''}<span class="ed-dot" data-dot="${i}" style="left:${img.focus.x}%;top:${img.focus.y}%"></span></div>
        <p class="ed-hint">Toque na foto para escolher o ponto que nunca é cortado. A área clara é o que aparece no celular e no computador${single ? '. A linha tracejada mostra o computador quando há um banner só' : ''}.</p>
        <div class="ed-zoom"><span>Aproximar</span><input type="range" min="100" max="200" step="5" data-zoom="${i}" value="${Math.round(img.zoom * 100)}" aria-label="Aproximar a imagem"><button type="button" class="ed-link" data-e="center" data-i="${i}">Centralizar</button></div></div>`;
    }
    function slot(b, i) {
      const img = b.images[i] || { source: b.model === 'art' ? 'upload' : 'product' };
      const tab = b.model === 'art' ? 'upload' : E.tab[b.id + ':' + i] || img.source;
      const src = b.model === 'art' ? '' : seg('src' + i, tab, [['product', 'Foto de produto'], ['upload', 'Enviar foto']]);
      const prods = data().products.filter(p => p.imageUrl);
      const pick = tab === 'product' ? (prods.length ? `<div class="ed-prods" role="listbox" aria-label="Produtos da loja">${prods.map(p => `<button type="button" role="option" class="ed-prod${p.id === img.productId ? ' on' : ''}" aria-selected="${p.id === img.productId}" data-e="prod" data-i="${i}" data-id="${esc(p.id)}" title="${esc(p.name)}"><img src="${esc(p.imageUrl)}" alt="${esc(p.name)}" loading="lazy">${p.stock === 0 ? '<small>Esgotado</small>' : ''}</button>`).join('')}</div>` : '<p class="ed-hint">Os produtos da loja ainda não têm foto. Envie uma imagem.</p>')
        : `<label class="ed-upload"><input type="file" accept="image/jpeg,image/png,image/webp" data-upload="${i}"${E.busy ? ' disabled' : ''}><span>${E.busy ? 'Enviando a imagem…' : img.url ? 'Trocar imagem' : 'Escolher imagem do aparelho'}</span><small>JPG, PNG ou WebP de até 10 MB. Ideal: 1800 × 800 px.</small></label>`;
      return `<div class="ed-slot">${b.images.length > 1 || i > 0 ? `<div class="ed-slot-head"><b>${i + 1}ª foto</b>${i > 0 ? `<button type="button" class="ed-link" data-e="rmimg" data-i="${i}">Remover</button>` : ''}</div>` : ''}${src}${pick}${b.images[i] && tab === img.source ? framing(b, i) : ''}</div>`;
    }
    function form(b) {
      const d = data(), c = ctx(), tt = b.target.type;
      const models = `<div class="ed-models-row">${Object.entries(B.MODELS).map(([k, mm]) => `<button type="button" class="ed-chip${k === b.model ? ' on' : ''}" aria-pressed="${k === b.model}" data-e="model" data-m="${k}"${mm.requires === 'loyalty' && !d.loyalty ? ' disabled' : ''}>${mm.name}</button>`).join('')}</div>`;
      const imgs = b.model === 'loyalty'
        ? `<div class="ed-sec"><h3>Fotos</h3>${seg('auto', b.images.length ? 'pick' : 'auto', [['auto', 'Automático'], ['pick', 'Escolher produtos']])}${b.images.length ? b.images.map((_, i) => slot(b, i)).join('') + (b.images.length < 2 ? '<button type="button" class="ed-link" data-e="addimg">Adicionar segunda foto</button>' : '') : '<p class="ed-hint">Mostra sozinho os produtos que o cliente já pode trocar com o saldo dele.</p>'}</div>`
        : `<div class="ed-sec"><h3>${b.model === 'art' ? 'Arte' : b.model === 'promo' ? 'Fotos' : 'Imagem'}</h3>${b.model === 'art' ? '<p class="ed-hint">Envie a arte pronta. Deixe os textos longe das bordas: o celular e o computador mostram a mesma área.</p>' : ''}${(b.images.length ? b.images : [null]).map((_, i) => slot(b, i)).join('')}${b.model === 'promo' && b.images.length === 1 ? '<button type="button" class="ed-link" data-e="addimg">Adicionar segunda foto</button>' : ''}</div>`;
      const idea = ideas(b), btns = (BTN_IDEAS[b.model] || []).filter(x => x !== b.button);
      const texts = b.model === 'art' ? `<div class="ed-sec"><h3>Texto</h3>${field('title', 'O que a arte diz (lido para quem usa leitor de tela)', B.LIMITS.title, false, b)}</div>`
        : `<div class="ed-sec"><h3>Textos</h3>${field('kicker', 'Texto superior', B.LIMITS.kicker, true, b)}${field('title', 'Título', B.LIMITS.title, false, b)}${idea.length ? `<div class="ed-ideas">${idea.map(x => `<button type="button" class="ed-idea" data-e="idea" data-k="title" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
          ${field('text', 'Descrição', B.LIMITS.text, true, b)}${field('button', 'Texto do botão', B.LIMITS.button, true, b)}${btns.length ? `<div class="ed-ideas">${btns.map(x => `<button type="button" class="ed-idea" data-e="idea" data-k="button" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}</div>`;
      const tOpts = Object.entries(B.TARGETS).map(([k, l]) => `<option value="${k}"${k === tt ? ' selected' : ''}${k === 'loyalty' && !d.loyalty ? ' disabled' : ''}>${l}${k === 'loyalty' && !d.loyalty ? ' (desligada)' : ''}</option>`).join('');
      const sub = tt === 'product' ? `<select data-e="tid" aria-label="Produto">${d.products.map(p => `<option value="${esc(p.id)}"${p.id === b.target.id ? ' selected' : ''}>${esc(p.name)}${p.stock === 0 ? ' (esgotado)' : ''}</option>`).join('')}</select>`
        : tt === 'category' ? `<select data-e="tid" aria-label="Categoria">${d.categories.map(x => `<option value="${esc(x)}"${x === b.target.id ? ' selected' : ''}>${esc(d.categoryName(x))}</option>`).join('')}</select>`
        : tt === 'link' ? `<input type="url" data-t="url" maxlength="2000" placeholder="https://" value="${esc(b.target.url || '')}" aria-label="Endereço do link">` : '';
      const dest = `<div class="ed-sec"><h3>${b.model === 'art' ? 'Ao tocar na arte' : 'O botão leva para'}</h3><div class="ed-dest"><select data-e="ttype" aria-label="Destino">${tOpts}</select>${sub}</div>${tt === 'link' ? '<p class="ed-hint">Use um endereço que comece com https://. Ele abre em outra aba.</p>' : ''}</div>`;
      let colors = '';
      if (b.model !== 'art') {
        const url = b.images[0] && imgUrl(b.images[0]), sp = url && E.sampled[url];
        if (url && E.sampled[url] === undefined) sample(url);
        const all = [...B.palettes(d.accent), ...(sp ? [{ id: 'foto', name: 'Da foto', ...sp }] : [])];
        const k = B.ensureContrast(b.colors.bg, b.colors.fg);
        colors = `<div class="ed-sec"><h3>Cores</h3><div class="ed-pals">${all.map(p => `<button type="button" class="ed-pal${p.bg === b.colors.bg && p.fg === b.colors.fg ? ' on' : ''}" data-e="pal" data-bg="${p.bg}" data-fg="${p.fg}" style="background:${p.bg};color:${p.fg}" title="${esc(p.name)}"><b>Aa</b><small>${esc(p.name)}</small></button>`).join('')}</div>
          <div class="ed-custom"><label><input type="color" data-c="bg" value="${b.colors.bg}"><span>${b.model === 'spotlight' ? 'Sombra sob o texto' : 'Fundo'}</span></label><label><input type="color" data-c="fg" value="${b.colors.fg}"><span>Texto</span></label></div>
          ${k.adjusted ? `<p class="ed-warn">${ICON.warn}<span>Essas cores ficam difíceis de ler. Na loja usamos ${k.fg === '#ffffff' ? 'branco' : 'preto'} no texto. <button type="button" class="ed-link" data-e="fix">Usar a cor sugerida</button></span></p>` : ''}</div>`;
      }
      const arrange = b.model === 'split' ? `<div class="ed-sec"><h3>Arrumação</h3><div class="ed-two"><div class="ed-f"><span>Foto do lado</span>${seg('side', b.options.side, [['end', 'Direito'], ['start', 'Esquerdo']])}</div><div class="ed-f"><span>Enquadramento</span>${seg('frame', b.options.frame, [['fill', 'Até a borda'], ['card', 'Com margem']])}</div></div></div>`
        : b.model === 'spotlight' ? `<div class="ed-sec"><h3>Arrumação</h3><div class="ed-f"><span>Posição do texto</span>${seg('align', b.options.align, [['start', 'À esquerda'], ['center', 'No centro'], ['bottom', 'Embaixo']])}</div></div>` : '';
      return `<section class="ed-card ed-form" aria-label="Editar banner"><header class="ed-head"><div><h2>Editar banner</h2><p>${esc(B.MODELS[b.model].about)}</p></div>
        <label class="ed-switch ed-switch-l"><input type="checkbox" data-e="active" data-i="${E.sel}"${b.active ? ' checked' : ''}><span>Exibir</span><i></i></label></header>
        <fieldset class="ed-fs"${ro() ? ' disabled' : ''}><div class="ed-sec"><h3>Modelo</h3>${models}</div>${imgs}${texts}${dest}${colors}${arrange}
        <footer class="ed-form-foot"><button type="button" class="ed-btn ed-btn-line" data-e="dup"${list().length >= B.MAX_BANNERS ? ' disabled' : ''}>Duplicar</button><button type="button" class="ed-btn ed-btn-line ed-danger" data-e="del">Excluir</button></footer></fieldset></section>`;
    }

    /* ---------- Desenho ---------- */
    function draw() {
      if (!host?.isConnected) return;
      if (E.sel >= list().length) E.sel = Math.max(0, list().length - 1);
      const b = cur(), y = host.scrollTop;
      host.innerHTML = `<div class="bev">${ro() ? '<p class="ed-note">Só o proprietário da empresa altera os banners.</p>' : ''}${previewBox(b)}${listBox()}${b ? form(b) : ''}
        <div class="ed-actions"><button type="button" class="ed-btn ed-btn-line" data-act="fullpreview">Ver a loja como o cliente</button>${ro() ? '' : '<button type="button" class="ed-btn ed-btn-dark" data-e="save">Salvar rascunho</button>'}</div></div>`;
      host.scrollTop = y; fitM();
    }
    function fitM() {
      const mb = host?.querySelector('.ed-mstage[data-mv="computador"] .ed-mbox'); if (!mb) return;
      const k = Math.min(1, mb.parentElement.clientWidth / 580); mb.style.transform = `scale(${k})`; mb.parentElement.style.height = Math.ceil(580 * 4 / 9 * k) + 'px';
    }
    // Atualização leve enquanto digita: não redesenha o formulário (o cursor fica onde está).
    function light() {
      const b = cur(); if (!b || !host) return;
      const c = ctx(), row = host.querySelector('.ed-row.on');
      if (row) { row.querySelector('.ed-thumb').outerHTML = thumb(b, c); row.querySelector('.ed-row-t b').textContent = b.title || B.MODELS[b.model].name; }
      const mb = host.querySelector('.ed-mbox'); if (mb) { mb.innerHTML = B.render({ ...b, active: true }, c); fitM(); }
      const ck = host.querySelector('.ed-mprev .ed-checks'); if (ck) ck.outerHTML = checksHtml(b);
      host.querySelectorAll('[data-count]').forEach(el => { el.textContent = `${(b[el.dataset.count] || '').length}/${B.LIMITS[el.dataset.count]}`; });
      opts.changed();
    }
    function commit() { Object.assign(L(), B.layout(L())); draw(); opts.changed(); }

    /* ---------- Imagens ---------- */
    function dimsOf(url) {
      if (E.dims[url] !== undefined) return; E.dims[url] = 0;
      const i = new Image(); i.onload = () => { E.dims[url] = { w: i.naturalWidth, h: i.naturalHeight }; draw(); }; i.onerror = () => { E.dims[url] = { w: 1200, h: 533 }; draw(); }; i.src = url;
    }
    function sample(url) {
      E.sampled[url] = null;
      const i = new Image(); i.crossOrigin = 'anonymous';
      i.onload = () => { try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 24; const g = cv.getContext('2d'); g.drawImage(i, 0, 0, 24, 24);
        const px = g.getImageData(0, 0, 24, 24).data; let r = 0, gg = 0, bb = 0; for (let k = 0; k < px.length; k += 4) { r += px[k]; gg += px[k + 1]; bb += px[k + 2]; }
        const n = px.length / 4, avg = '#' + [r, gg, bb].map(v => Math.round(v / n).toString(16).padStart(2, '0')).join('');
        const bg = B.contrast(avg, '#ffffff') < 3 ? B.mix(avg, '#ffffff', 0.55) : B.mix(avg, '#0d0e10', 0.35);
        E.sampled[url] = { bg, fg: B.readableOn(bg) }; draw();
      } catch { E.sampled[url] = false; } };
      i.onerror = () => { E.sampled[url] = false; }; i.src = url;
    }
    function setFocus(el, e) {
      const i = Number(el.dataset.focus), b = cur(), img = b.images[i], r = el.getBoundingClientRect();
      img.focus = { x: Math.round(Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100))), y: Math.round(Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100))) };
      el.querySelector('[data-dot]').style.cssText = `left:${img.focus.x}%;top:${img.focus.y}%`;
      el.querySelector('[data-crop]').style.cssText = cropBox(imgAsp(img), asp(b), img.focus, img.zoom);
      const alt = el.querySelector('[data-crop-alt]'); if (alt) alt.style.cssText = cropBox(imgAsp(img), 4, img.focus, img.zoom);
      light();
    }

    /* ---------- Eventos ---------- */
    function onClick(e) {
      const el = e.target.closest('[data-e]'); if (!el || el.disabled) return;
      const a = el.dataset.e, i = Number(el.dataset.i), b = cur();
      if (a === 'sel') { E.sel = i; E.picker = false; draw(); host.querySelector('.ed-row.on .ed-row-main')?.focus(); return; }
      if (a === 'opt' && el.dataset.k === 'mview') { E.mview = el.dataset.v; draw(); return; }
      if (a === 'opt' && el.dataset.k.startsWith('src')) { E.tab[b.id + ':' + el.dataset.k.slice(3)] = el.dataset.v; draw(); return; }
      if (ro()) return;
      if (a === 'save') return opts.save();
      if (a === 'up' || a === 'down') { const j = a === 'up' ? i - 1 : i + 1, l = list(); [l[i], l[j]] = [l[j], l[i]]; E.sel = j; commit(); host.querySelector(`[data-e="${a}"][data-i="${j}"]:not(:disabled)`)?.focus(); }
      else if (a === 'picker') { E.picker = !E.picker; draw(); host.querySelector(E.picker ? '.ed-model' : '.ed-add')?.focus(); }
      else if (a === 'add') { list().push(suggest(el.dataset.m)); E.sel = list().length - 1; E.picker = false; commit(); opts.toast(`${B.MODELS[el.dataset.m].name} adicionado no fim da lista.`); }
      else if (a === 'model') {
        const m = el.dataset.m; let imgs = m === 'loyalty' ? [] : m === 'art' ? b.images.filter(x => x.source === 'upload') : b.images;
        if (!imgs.length && m !== 'loyalty' && m !== 'art') imgs = suggest(m).images;
        b.model = m; b.images = imgs.slice(0, B.MODELS[m].images[1]); if (MODEL_PAL[m]) b.colors = pal(MODEL_PAL[m]); if (m === 'loyalty') b.target = { type: 'loyalty' }; commit();
      }
      else if (a === 'opt') {
        const k = el.dataset.k, v = el.dataset.v;
        if (k === 'auto') b.images = v === 'auto' ? [] : inStock().filter(p => p.pts && p.imageUrl).slice(0, 2).map(p => ({ source: 'product', productId: p.id }));
        else b.options[k] = v;
        commit();
      }
      else if (a === 'prod') { const n = Number(el.dataset.i), id = el.dataset.id; b.images[n] = { source: 'product', productId: id, focus: { x: 50, y: 50 }, zoom: 1 }; if (b.target.type === 'catalog' && b.model === 'split') b.target = { type: 'product', id }; commit(); }
      else if (a === 'addimg') { const used = new Set(b.images.map(x => x.productId)); const p = inStock().find(x => x.imageUrl && !used.has(x.id) && (b.model !== 'loyalty' || x.pts)); if (p) { b.images.push({ source: 'product', productId: p.id }); commit(); } else opts.toast('Não há outro produto com foto para usar.', true); }
      else if (a === 'rmimg') { b.images.splice(i, 1); commit(); }
      else if (a === 'center') { b.images[i].focus = { x: 50, y: 50 }; b.images[i].zoom = 1; commit(); }
      else if (a === 'idea') { b[el.dataset.k] = el.dataset.v; commit(); }
      else if (a === 'pal') { b.colors = { bg: el.dataset.bg, fg: el.dataset.fg }; commit(); }
      else if (a === 'fix') { b.colors.fg = B.readableOn(b.colors.bg); commit(); }
      else if (a === 'dup') { const copy = JSON.parse(JSON.stringify(b)); copy.id = newId(); copy.active = false; list().splice(E.sel + 1, 0, copy); E.sel += 1; commit(); opts.toast('Cópia criada desligada, logo abaixo do original.'); }
      else if (a === 'del') { const name = b.title || B.MODELS[b.model].name; if (!confirm(`Excluir o banner “${name}” do rascunho?`)) return; list().splice(E.sel, 1); E.sel = Math.max(0, E.sel - 1); commit(); opts.toast(`“${name}” foi excluído do rascunho.`); }
    }
    async function onChange(e) {
      const el = e.target, b = cur(), a = el.dataset.e;
      if (ro()) return;
      if (a === 'active') { list()[Number(el.dataset.i)].active = el.checked; commit(); }
      else if (a === 'featured') { L().featured = el.checked; opts.changed(); }
      else if (a === 'ttype') { const d = data(); b.target = { type: el.value, ...(el.value === 'product' ? { id: b.images.find(x => x.productId)?.productId || d.products[0]?.id || '' } : el.value === 'category' ? { id: d.categories[0] || '' } : el.value === 'link' ? { url: '' } : {}) }; commit(); }
      else if (a === 'tid') { b.target.id = el.value; commit(); }
      else if (el.dataset.c) { b.colors[el.dataset.c] = el.value; commit(); }
      else if (el.dataset.t === 'url') { const v = el.value.trim(); el.setCustomValidity(!v || /^https:\/\/[^\s"'<>]{3,2000}$/i.test(v) ? '' : 'Use um endereço que comece com https://'); el.reportValidity(); b.target.url = v; commit(); }
      else if (el.dataset.upload !== undefined) {
        const n = Number(el.dataset.upload), file = el.files?.[0]; if (!file) return;
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) { opts.toast(file.size > 10 * 1024 * 1024 ? 'A imagem passa de 10 MB. Escolha uma imagem menor.' : 'Formato não suportado. Escolha uma imagem JPG, PNG ou WebP.', true); return; }
        const id = b.id; E.busy = true; draw();
        try {
          const url = await opts.upload(file);
          const target = list().find(x => x.id === id);
          if (target && url) { target.images[n] = { source: 'upload', url, focus: { x: 50, y: 50 }, zoom: 1 }; E.busy = false; commit(); }
        } catch (error) { opts.toast(error?.message || 'Não foi possível enviar a imagem.', true); }
        finally { E.busy = false; draw(); }
      }
    }
    function onInput(e) {
      const el = e.target, b = cur(); if (!b || ro()) return;
      if (el.dataset.t && el.dataset.t !== 'url') { b[el.dataset.t] = el.value; light(); }
      else if (el.dataset.zoom !== undefined) { const i = Number(el.dataset.zoom); b.images[i].zoom = Number(el.value) / 100; el.closest('.ed-frame-tool').querySelector('[data-crop]').style.cssText = cropBox(imgAsp(b.images[i]), asp(b), b.images[i].focus, b.images[i].zoom); light(); }
    }
    let dragging = null;
    function mount(el) {
      host = el;
      if (!el.dataset.bevBound) {
        el.dataset.bevBound = '1';
        el.addEventListener('click', onClick); el.addEventListener('change', onChange); el.addEventListener('input', onInput);
        el.addEventListener('pointerdown', e => { const f = e.target.closest('[data-focus]'); if (!f || ro()) return; dragging = f; f.setPointerCapture(e.pointerId); setFocus(f, e); });
        el.addEventListener('pointermove', e => { if (dragging) setFocus(dragging, e); });
        el.addEventListener('pointerup', () => { if (dragging) { dragging = null; commit(); } });
        el.addEventListener('focusout', e => { if (e.target.dataset?.t && e.target.dataset.t !== 'url') { const b = cur(); if (b) { Object.assign(L(), B.layout(L())); } } });
      }
      draw();
    }
    addEventListener('resize', fitM);
    return { mount, refresh: draw, select: id => { const i = list().findIndex(b => b.id === id); if (i >= 0) E.sel = i; } };
  }
  window.StoreBannerEditor = Object.freeze({ create });
})();
