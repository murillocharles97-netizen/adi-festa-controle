// VECONI Loja Online — estúdio do lojista: templates, personalização, seções, categorias da loja, fotos e guias.
// Carregado só quando a área abre (js/online-store-ui.js). Tudo fica no rascunho do layout V2 até "Publicar".
// Aparência nunca muda preço, estoque, pontos ou regras de fidelidade: só como a loja mostra esses dados.
import '../../functions/src/shared/storefront-theme.js?v=243-tpl';

const T = window.StorefrontTheme;
const B = window.StoreBanners;
const INK = '#15171c';
(function loadCss() {
  if (document.querySelector('link[data-store-studio]')) return;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('../../css/store-studio.css?v=243-tpl', import.meta.url).href; link.dataset.storeStudio = '1';
  document.head.appendChild(link);
})();

/* ---------- Guias de imagem (dimensões reais do layout implementado) ---------- */
// Fotos não dependem do template: qualquer imagem funciona em qualquer um. O guia traz sugestões, não regras.
// "bg" é o fundo pedido no prompt (o lojista escolhe); foto sem fundo é opcional.
const PHOTO_BG = {
  claro: { name: 'Fundo claro', prompt: 'fundo liso claro (branco, cinza-claro ou creme), com uma sombra suave logo abaixo do produto' },
  recorte: { name: 'Sem fundo', prompt: 'sem fundo: PNG com fundo transparente, só o produto recortado, sem sombra no recorte' },
  cor: { name: 'Fundo colorido', prompt: 'fundo liso em uma cor que combine com a embalagem, sem outros objetos' }
};
const GUIDE = { light: 'luz suave e uniforme, sem reflexos fortes', place: 'produto de frente, inteiro e centralizado, ocupando cerca de 70% da foto', format: 'JPG, WebP ou PNG (PNG sem fundo é opcional)',
  bg: 'qualquer fundo funciona. Fundo liso claro costuma ficar mais limpo; sem fundo (PNG) o produto pode sair do card no Imersivo' };
const BANNER_GUIDE = {
  split: { w: 1200, h: 1200, ratio: '1:1', about: 'Foto ao lado do texto. O banner mostra a parte central da foto e corta um pouco as bordas.', place: 'produto centralizado, com margem de 15% em volta' },
  spotlight: { w: 1200, h: 533, ratio: '9:4', about: 'A foto ocupa o banner inteiro e o texto fica por cima, do lado esquerdo.', place: 'produto no terço direito da imagem e o lado esquerdo mais limpo, para o texto' },
  promo: { w: 1200, h: 1200, ratio: '1:1', about: 'Uma ou duas fotos quadradas de produto ao lado da chamada.', place: 'produto centralizado, com margem de 10% em volta' },
  loyalty: { w: 900, h: 1200, ratio: '3:4', about: 'Fotos verticais dos produtos que podem ser trocados por pontos.', place: 'produto centralizado, de corpo inteiro' },
  art: { w: 1200, h: 533, ratio: '9:4', about: 'Arte pronta, enviada por você. Com um único banner no computador, ele fica mais largo (4:1).', place: 'textos e produtos na faixa central, ocupando no máximo 60% da altura' }
};
const PRESERVE = 'Preserve fielmente o produto: formato, cores, embalagem, logotipo, rótulos, textos e proporções. Não invente detalhes, não troque cores, não adicione outros produtos, pessoas, preços, textos ou marcas d’água.';
function productPrompt({ product, store, ratio, bg = 'claro' }) {
  const g = GUIDE, r = T.RATIOS[ratio] || T.RATIOS.quadrado;
  return [`Edite a foto anexada${product ? ` do produto "${product}"` : ''} para a loja online ${store}.`,
    `Formato final: ${r.w} × ${r.h} px (proporção ${r.label}), ${bg === 'recorte' ? 'PNG' : 'JPG ou WebP'}.`,
    `Fundo: ${(PHOTO_BG[bg] || PHOTO_BG.claro).prompt}.`,
    `Enquadramento: ${g.place}. Deixe pelo menos 8% de margem livre em cada lado e nada importante no canto inferior direito (ali fica o botão de adicionar).`,
    `Luz: ${g.light}.`, PRESERVE, 'Entregue somente a imagem final, sem moldura.'].join('\n');
}
function bannerPrompt({ model, store, product }) {
  const b = BANNER_GUIDE[model], g = GUIDE;
  return [`Crie uma imagem para um banner da loja online ${store}${product ? ` usando a foto anexada do produto "${product}"` : ''}.`,
    `Formato final: ${b.w} × ${b.h} px (proporção ${b.ratio}), JPG ou WebP.`,
    `Composição: ${b.place}.`, `Estilo: fundo simples e limpo, que combine com as cores da loja; ${g.light}.`,
    model === 'art' ? 'Se a arte tiver textos, use letras grandes e legíveis, dentro da faixa central.' : 'Não escreva textos na imagem: o título e o botão do banner são colocados pela VECONI.',
    product ? PRESERVE : 'Não invente produtos, preços, descontos ou marcas.', 'Entregue somente a imagem final.'].join('\n');
}
// Ilustração do enquadramento sugerido (sem foto real): fundo escolhido, produto, margem segura e o canto do botão.
function exampleSvg(ratio = 'quadrado', bg = 'claro') {
  const r = T.RATIOS[ratio] || T.RATIOS.quadrado, w = 120, h = Math.round(120 * r.n), cx = w / 2, cy = h / 2, ph = h * .56;
  const back = bg === 'recorte' ? '<defs><pattern id="ck" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#e6e6e6"/><rect x="5" y="5" width="5" height="5" fill="#e6e6e6"/></pattern></defs><rect width="100%" height="100%" fill="#fff"/><rect width="100%" height="100%" fill="url(#ck)"/>'
    : `<rect width="100%" height="100%" fill="${bg === 'cor' ? '#ffd6e4' : '#f4f4f2'}"/><ellipse cx="${cx}" cy="${cy + ph / 2 + 3}" rx="28" ry="4.5" fill="#000" opacity=".12"/>`;
  return `<svg class="ts-example" viewBox="0 0 ${w} ${h}" role="img" aria-label="Exemplo de enquadramento: produto centralizado com margem livre">${back}
    <rect x="${cx - 22}" y="${cy - ph / 2}" width="44" height="${ph}" rx="10" fill="#3d7b5b"/><rect x="${cx - 14}" y="${cy - ph / 2 + 8}" width="28" height="10" rx="3" fill="#fff" opacity=".8"/>
    <rect x="${w * .08}" y="${h * .08}" width="${w * .84}" height="${h * .84}" fill="none" stroke="#1d4ed8" stroke-width="1" stroke-dasharray="3 3"/>
    <circle cx="${w - 14}" cy="${h - 14}" r="9" fill="none" stroke="#b42318" stroke-width="1.2" stroke-dasharray="2 2"/></svg>`;
}

/* ---------- Cores da logo (amostra pequena, sem processamento pesado) ---------- */
function sampleLogo(url) {
  return new Promise(resolve => {
    const img = new Image(); img.crossOrigin = 'anonymous'; img.decoding = 'async';
    img.onload = () => {
      try {
        const n = 40, c = document.createElement('canvas'); c.width = c.height = n;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, n, n);
        const d = g.getImageData(0, 0, n, n).data, edge = new Map(), body = new Map(); let border = 0, opaqueBorder = 0;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
          const k = (y * n + x) * 4, rim = x < 3 || y < 3 || x >= n - 3 || y >= n - 3; if (rim) border++;
          if (d[k + 3] < 160) continue; if (rim) opaqueBorder++;
          const key = (d[k] >> 4) + ',' + (d[k + 1] >> 4) + ',' + (d[k + 2] >> 4), m = rim ? edge : body, e = m.get(key) || { n: 0, r: 0, g: 0, b: 0 };
          e.n++; e.r += d[k]; e.g += d[k + 1]; e.b += d[k + 2]; m.set(key, e);
        }
        const hexOf = e => '#' + [e.r, e.g, e.b].map(v => Math.round(v / e.n).toString(16).padStart(2, '0')).join('');
        const top = (m, ok) => { let best = null; for (const e of m.values()) { const h = hexOf(e); if (ok && !ok(h)) continue; if (!best || e.n > best.n) best = { n: e.n, h }; } return best; };
        const e = top(edge), edgeHex = e && opaqueBorder > border * .6 && e.n > opaqueBorder * .45 ? e.h : '';
        const main = top(body, h => T.saturation(h) > .32 && (!edgeHex || T.contrast(h, edgeHex) > 1.5));
        resolve({ edge: edgeHex, main: main?.h || '' });
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null); img.src = url;
  });
}

// Foto sem fundo: a borda da imagem é transparente (amostra de 24 × 24 px, sem biblioteca). null = não deu para ler.
function detectCut(url) {
  return new Promise(resolve => {
    if (!url) { resolve(null); return; }
    const img = new Image(), timer = setTimeout(() => done(null), 4000);
    function done(v) { clearTimeout(timer); img.onload = img.onerror = null; resolve(v); }
    if (!/^(blob|data):/.test(url)) img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const n = 24, c = document.createElement('canvas'); c.width = c.height = n;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, n, n);
        const d = g.getImageData(0, 0, n, n).data; let rim = 0, clear = 0;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (x > 1 && y > 1 && x < n - 2 && y < n - 2) continue; rim++; if (d[(y * n + x) * 4 + 3] < 40) clear++; }
        done(clear > rim * .6);
      } catch { done(null); }
    };
    img.onerror = () => done(null); img.src = url;
  });
}

export function createStudio(api) {
  const { esc, icon } = api;
  const ui = { group: 'header', pick: '', undo: null, notice: '', logo: { url: '', sample: undefined }, model: 'split', els: new Set() };
  const L = () => api.layout();
  const th = () => L().theme || null;
  const ro = () => !api.owner();
  const dis = () => ro() ? 'disabled' : '';
  const live = () => api.catalog().items.filter(i => i.active !== false);
  const store = () => api.settings().publicName || 'sua loja';
  const clone = v => JSON.parse(JSON.stringify(v ?? null));
  // Normaliza como o servidor (mesma função) e salva o layout inteiro no rascunho.
  function save() {
    const l = L(); Object.assign(l, T.extras(l, { productIds: new Set(api.products().map(p => p.id)) }));
    api.commit();
  }
  let timer = 0;
  const saveSoon = () => { clearTimeout(timer); timer = setTimeout(save, 260); };
  function rerender() {
    for (const el of ui.els) {
      if (!el.isConnected) { ui.els.delete(el); continue; }
      const active = document.activeElement, key = el.contains(active) ? focusKey(active) : '';
      el.innerHTML = html(el.dataset.studio); window.lucide?.createIcons?.();
      if (key) el.querySelector(key)?.focus({ preventScroll: true });
    }
  }
  const focusKey = a => a?.dataset?.ts ? `[data-ts="${CSS.escape(a.dataset.ts)}"]${a.dataset.v != null ? `[data-v="${CSS.escape(a.dataset.v)}"]` : ''}${a.dataset.path ? `[data-path="${CSS.escape(a.dataset.path)}"]` : ''}` : '';

  /* ---------- Controles ---------- */
  const get = path => path.split('.').reduce((o, k) => o?.[k], th());
  function setPath(path, value) { const keys = path.split('.'), last = keys.pop(); let o = th(); for (const k of keys) o = o[k] ||= {}; o[last] = value; }
  const seg = (label, path, choices, opts = {}) => `<div class="ts-field"><span class="ts-label">${label}${opts.hint ? `<small>${opts.hint}</small>` : ''}</span><div class="ts-seg" role="radiogroup" aria-label="${esc(label)}">${Object.entries(choices).map(([v, name]) =>
    `<button type="button" role="radio" aria-checked="${get(path) === v}" data-ts="set" data-path="${path}" data-v="${v}" ${opts.disabled || ro() ? 'disabled' : ''}${opts.style ? ` style="${opts.style(v)}"` : ''}>${name}</button>`).join('')}</div></div>`;
  const color = (label, path, hint) => `<label class="ts-color"><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span><input type="color" data-ts-color="${path}" value="${esc(get(path))}" ${dis()}></label>`;
  const toggle = (label, path, checked, hint, attr = 'data-ts-bool') => `<label class="lo-toggle ts-toggle"><input type="checkbox" ${attr}="${path}" ${checked ? 'checked' : ''} ${dis()}><span class="lo-switch" aria-hidden="true"></span><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span></label>`;
  const group = (id, title, summary, body) => `<details class="ts-group" name="ts-groups" data-group="${id}" ${ui.group === id ? 'open' : ''}><summary><span><b>${title}</b><small>${summary}</small></span>${icon('chevron-down')}</summary><div class="ts-group-body">${body}</div></details>`;
  const ratio = (a, b) => T.contrast(a, b).toFixed(1).replace('.', ',');

  /* ---------- Templates e aparência ---------- */
  // Capturas reais de cada template (loja fictícia de bebidas, logo depois de gerar, sem ajustes). Só carregam aqui.
  const shot = (id, kind) => new URL(`../../assets/loja-templates/${id}-${kind}.webp`, import.meta.url).href;
  const thumb = id => `<img class="ts-shot" src="${shot(id, 'celular')}" width="360" height="720" alt="" loading="lazy" decoding="async">`;
  function example(id) {
    const x = T.TEMPLATES[id], current = th()?.template;
    dialog(`<header class="ts-dlg-head"><div><h2>Exemplo do ${x.name}</h2><p>Loja fictícia de bebidas e lanches, logo depois de gerar, sem ajustes. Qualquer foto funciona em qualquer template.</p></div><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header>
      <div class="ts-dlg-body ts-shots"><figure><img src="${shot(id, 'exemplo-computador')}" width="960" height="1125" alt="Página inicial no computador com o template ${x.name}" decoding="async"><figcaption>Computador</figcaption></figure><figure><img src="${shot(id, 'exemplo-celular')}" width="390" height="2000" alt="Página inicial no celular com o template ${x.name}" decoding="async"><figcaption>Celular</figcaption></figure></div>
      <footer class="ts-dlg-foot"><button type="button" class="lo-btn lo-btn-quiet" data-dlg="close">Fechar</button>${current === id || ro() ? '' : `<button type="button" class="lo-btn lo-btn-primary" data-dlg="choose">Escolher o ${x.name}</button>`}</footer>`,
      act => { if (act === 'choose') { ui.pick = id; rerender(); return true; } }, 'ts-dialog-wide');
  }
  function templatesPanel() {
    const t = th(), current = t?.template || '', pick = ui.pick || current || 'essencial', name = T.TEMPLATES[pick].name;
    const actions = !t
      ? `<button type="button" class="lo-btn lo-btn-primary" data-ts="generate" ${dis()}>${icon('wand-sparkles')}<span>Gerar minha loja com o ${name}</span></button><small>Usa seus produtos, categorias, fotos e cores. Você confere na prévia antes de publicar.</small>`
      : pick !== current ? `<button type="button" class="lo-btn lo-btn-primary" data-ts="ask-apply" ${dis()}>${icon('wand-sparkles')}<span>Usar o ${name}</span></button><small>Você escolhe o que manter antes de aplicar.</small>`
        : `<button type="button" class="lo-btn lo-btn-quiet" data-ts="ask-apply" data-v="regen" ${dis()}>${icon('refresh-cw')}<span>Gerar de novo</span></button><small>Em uso. Ajuste os detalhes abaixo.</small>`;
    return `<section class="lo-panel ts-templates" aria-labelledby="ts-tpl-title"><header class="lo-panel-head"><div><h2 id="ts-tpl-title">Template da loja</h2><p>${t ? 'A loja pública segue o template. O painel continua com a cara da VECONI.' : 'Escolha um ponto de partida. A VECONI monta a loja com o que você já cadastrou.'}</p></div></header>
      <div class="ts-tpl-grid" role="radiogroup" aria-label="Templates">${Object.values(T.TEMPLATES).map(x => `<button type="button" class="ts-tpl" role="radio" aria-checked="${pick === x.id}" data-ts="pick" data-v="${x.id}">${thumb(x.id)}<span class="ts-tpl-copy"><b>${x.name}${current === x.id ? '<span class="ts-badge">Em uso</span>' : ''}</b><small>${x.about}</small></span></button>`).join('')}</div>
      <button type="button" class="lo-link-btn ts-example-btn" data-ts="example" data-v="${pick}">${icon('maximize-2')}<span>Ver o ${name} em tamanho maior</span></button>
      <div class="ts-tpl-actions">${actions}</div>${ui.notice ? `<p class="ts-notice" role="status">${icon('circle-check')}<span>${esc(ui.notice)}</span>${ui.undo ? `<button type="button" class="lo-link-btn" data-ts="undo">Desfazer</button>` : ''}</p>` : ''}</section>`;
  }
  function suggestions() {
    const s = ui.logo.sample, t = th(), brand = T.hex(api.settings().primaryColor) || '#0f9f94', page = t.colors.page;
    const key = s?.main || s?.edge || brand, out = [];
    if (s?.edge) out.push({ name: 'Cabeçalho na cor da logo', logo: 'livre', colors: { header: s.edge, page, accent: T.ensure(s.main && T.contrast(s.main, s.edge) > 1.4 ? s.main : brand, page, 3) } });
    out.push({ name: 'Cabeçalho claro', logo: s?.edge ? 'quadrado' : 'livre', colors: { header: '#ffffff', page: T.isDark(page) ? '#ffffff' : page, accent: T.ensure(key, '#ffffff', 3) } });
    const soft = T.mix(s?.edge || key, '#ffffff', .92);
    out.push({ name: 'Tons da marca', logo: s?.edge ? 'livre' : 'circulo', colors: { header: s?.edge || key, page: soft, accent: T.ensure(s?.main || T.mix(key, INK, .3), soft, 3) } });
    return out;
  }
  function headerGroup() {
    const t = th(), logo = api.settings().logoUrl, v = T.vars(t).vars, low = T.contrast(v['--tl-onHeader'], v['--tl-header']) < 4.5;
    if (logo && ui.logo.url !== logo) { ui.logo = { url: logo, sample: undefined }; sampleLogo(logo).then(sample => { if (ui.logo.url === logo) { ui.logo.sample = sample; rerender(); } }); }
    const sugg = !logo ? '<p class="ts-hint">Envie a logo em Dados da loja para receber sugestões de cores.</p>'
      : ui.logo.sample === undefined ? '<p class="ts-hint">Lendo as cores da logo…</p>'
        : `${ui.logo.sample === null ? '<p class="ts-hint">Não foi possível ler as cores da logo. As sugestões usam as cores da loja.</p>' : ''}<div class="ts-suggs">${suggestions().map((x, i) => {
          const on = T.readable(x.colors.header); return `<button type="button" class="ts-sugg" data-ts="sugg" data-v="${i}" ${dis()}><span class="ts-sugg-bar" style="background:${x.colors.header};color:${on}"><span class="ts-sugg-logo is-${x.logo}"><img src="${esc(logo)}" alt=""></span><b>${esc(store())}</b><i style="background:${x.colors.accent}"></i></span><span class="ts-sugg-page" style="background:${x.colors.page}"></span><small>${x.name}</small></button>`;
        }).join('')}</div>`;
    return `<div class="ts-sub"><h3>Sugestões a partir da logo</h3>${sugg}</div>
      ${color('Cor do cabeçalho', 'colors.header', 'Use a cor do fundo da logo para ela não parecer um quadrado solto.')}
      ${ui.logo.sample?.edge && ui.logo.sample.edge !== t.colors.header ? `<button type="button" class="lo-link-btn" data-ts="logo-bg" ${dis()}><span class="ts-dot" style="background:${ui.logo.sample.edge}"></span><span>Usar a cor de fundo da logo</span></button>` : ''}
      ${seg('Moldura da logo', 'header.logo', T.CHOICES.logo)}${toggle('Mostrar o nome ao lado da logo', 'header.name', t.header.name)}${seg('Posição no computador', 'header.align', T.CHOICES.align)}
      ${low ? `<p class="lo-warn ts-warn">${icon('triangle-alert')}<span>O texto do cabeçalho fica com contraste ${ratio(v['--tl-onHeader'], v['--tl-header'])}:1, um pouco abaixo do ideal (4,5:1). Um tom um pouco mais escuro ou mais claro melhora a leitura.</span><button type="button" class="lo-link-btn" data-ts="fix-header" ${dis()}>Ajustar o tom</button></p>` : ''}`;
  }
  function colorsGroup() {
    const t = th(), v = T.vars(t).vars;
    const row = (label, a, b) => `<li><span>${label}</span><b class="${T.contrast(a, b) >= 4.5 ? 'is-ok' : 'is-low'}">${ratio(a, b)}:1</b></li>`;
    return `${color('Fundo da página', 'colors.page')}${color('Botões e destaques', 'colors.accent', 'O texto do botão escolhe sozinho preto ou branco.')}${color('Textos', 'colors.text')}
      <ul class="ts-contrast" aria-label="Contraste calculado">${row('Textos', v['--tl-text'], v['--tl-page'])}${row('Botões', v['--tl-onAccent'], v['--tl-accent'])}${row('Cabeçalho', v['--tl-onHeader'], v['--tl-header'])}</ul>
      <p class="ts-hint">Tons que ficariam ilegíveis são ajustados automaticamente na loja.</p>
      ${toggle('Acompanhar o modo escuro do celular', 'dark', t.dark === 'auto', 'Com fundo claro, a loja escurece sozinha à noite para quem usa o modo escuro.', 'data-ts-dark')}`;
  }
  function cardsGroup() {
    const t = th(), r = T.RATIOS[t.card.ratio];
    return `${seg('Tamanho', 'card.size', T.CHOICES.size, { hint: 'No celular: 3, 2 ou 1 por linha.' })}${seg('Estilo', 'card.style', T.CHOICES.style)}
      ${seg('Formato da foto', 'card.ratio', T.CHOICES.ratio, { hint: `Fotos ideais: ${r.w} × ${r.h} px.` })}${seg('Encaixe da foto', 'card.fit', T.CHOICES.fit, { hint: 'Cada produto pode ter um ajuste próprio em Produtos.' })}
      <div class="ts-sub"><h3>Informações no card</h3>${toggle('Aviso de últimas unidades', 'card.info.stock', t.card.info.stock)}${toggle('Número de opções', 'card.info.options', t.card.info.options)}${toggle('Descrição curta', 'card.info.desc', t.card.info.desc)}</div>`;
  }
  function pricesGroup() {
    const loyal = api.pilot().onlineLoyalty === true;
    return `${seg('Preço', 'price', T.CHOICES.price)}${seg('Preço em pontos', 'points', T.CHOICES.points, { disabled: !loyal })}
      <p class="ts-hint">${loyal ? 'Os pontos aparecem só nos produtos com preço em pontos na campanha ativa, para clientes que podem resgatar. Aqui muda apenas a aparência: preços, saldos e regras continuam os mesmos.' : 'Os pontos aparecem quando a loja tiver resgates em pontos liberados e uma campanha ativa.'}</p>`;
  }
  const bgSeg = attr => `<div class="ts-seg" role="radiogroup" aria-label="Fundo pedido no prompt">${Object.entries(PHOTO_BG).map(([id, x]) => `<button type="button" role="radio" aria-checked="${(ui.photoBg || 'claro') === id}" ${attr}="photo-bg" data-v="${id}">${x.name}</button>`).join('')}</div>`;
  function guidePanel() {
    const t = th(), g = GUIDE, r = T.RATIOS[t.card.ratio], first = api.products()[0], bg = ui.photoBg || 'claro';
    return `<section class="lo-panel ts-guide" aria-labelledby="ts-guide-title"><header class="lo-panel-head"><div><h2 id="ts-guide-title">Fotos dos produtos</h2><p>Qualquer foto funciona em qualquer template e trocar de template não muda suas fotos. Estas são só sugestões.</p></div></header>
      <div class="ts-guide-body">${exampleSvg(t.card.ratio, bg)}<dl class="ts-specs"><div><dt>Tamanho</dt><dd>${r.w} × ${r.h} px (${r.label}), como o card atual</dd></div><div><dt>Arquivo</dt><dd>${g.format}, até 10 MB</dd></div><div><dt>Fundo</dt><dd>${g.bg}</dd></div><div><dt>Posição</dt><dd>${g.place}</dd></div><div><dt>Margem segura</dt><dd>8% livre em cada lado (linha tracejada). O canto inferior direito fica para o botão de adicionar.</dd></div></dl></div>
      <div class="ts-field"><span class="ts-label">Fundo pedido no prompt</span>${bgSeg('data-ts')}</div>
      <div class="ts-guide-actions"><button type="button" class="lo-btn lo-btn-quiet" data-ts="copy-prompt" data-v="${esc(first?.id || '')}">${icon('copy')}<span>Copiar prompt para IA</span></button><small>Cole no ChatGPT ou na IA que preferir, junto com a foto original. Depois envie a imagem pronta em Produtos › Foto na loja.</small></div></section>`;
  }
  function designHtml() {
    const t = th();
    if (!t) return templatesPanel();
    return `${templatesPanel()}<section class="lo-panel ts-custom" aria-labelledby="ts-custom-title"><header class="lo-panel-head"><div><h2 id="ts-custom-title">Personalizar</h2><p>Ajustes simples. A prévia ao lado mostra o resultado.</p></div></header>
      ${group('header', 'Cabeçalho e logo', `${T.CHOICES.logo[t.header.logo]}, ${T.CHOICES.align[t.header.align].toLowerCase()}`, headerGroup())}
      ${group('colors', 'Cores', 'Fundo, botões e textos', colorsGroup())}
      ${group('type', 'Tipografia e espaçamento', `${T.CHOICES.font[t.font]}, ${T.CHOICES.density[t.density].toLowerCase()}`, `${seg('Tipografia dos títulos', 'font', T.CHOICES.font, { style: v => `font-family:${v === 'classica' ? 'Georgia,serif' : 'inherit'};font-weight:${v === 'marcante' ? 850 : v === 'classica' ? 600 : 650}` })}${seg('Espaçamento', 'density', T.CHOICES.density)}`)}
      ${group('cards', 'Cards dos produtos', `${T.CHOICES.size[t.card.size]}, ${T.CHOICES.style[t.card.style].toLowerCase()}`, cardsGroup())}
      ${group('prices', 'Preços e pontos', `${T.CHOICES.price[t.price]}; pontos: ${T.CHOICES.points[t.points].toLowerCase()}`, pricesGroup())}</section>${guidePanel()}`;
  }

  /* ---------- Layout e categorias ---------- */
  const cols = () => L().collections || [];
  const secs = () => L().sections || [];
  const members = c => T.members(c, live());
  const secTitle = s => s.type === 'collection' ? cols().find(c => c.id === s.collection)?.name || 'Categoria' : s.type === 'featured' ? (L().home?.featuredTitle || 'Destaques') : s.type === 'all' ? 'Todos os produtos' : s.type === 'categories' ? 'Categorias' : 'Banners';
  const arrows = (kind, id, i, n) => `<button type="button" class="lo-icon-btn" data-ts="${kind}-move" data-v="${esc(id)}" data-dir="-1" aria-label="Subir" ${i === 0 || ro() ? 'disabled' : ''}>${icon('arrow-up')}</button><button type="button" class="lo-icon-btn" data-ts="${kind}-move" data-v="${esc(id)}" data-dir="1" aria-label="Descer" ${i === n - 1 || ro() ? 'disabled' : ''}>${icon('arrow-down')}</button>`;
  function sectionsPanel() {
    const list = secs(), have = new Set(list.map(s => s.type === 'collection' ? 'c:' + s.collection : s.type));
    const add = [['banners', 'Banners'], ['featured', 'Destaques'], ['categories', 'Categorias em blocos'], ['all', 'Todos os produtos']].filter(([k]) => !have.has(k))
      .concat(cols().filter(c => !have.has('c:' + c.id)).map(c => ['c:' + c.id, `Categoria: ${c.name}`]));
    return `<section class="lo-panel ts-sections" aria-labelledby="ts-sec-title"><header class="lo-panel-head"><div><h2 id="ts-sec-title">Seções da página inicial</h2><p>A ordem aqui é a ordem na loja. Seções ocultas ficam guardadas.</p></div></header>
      ${list.length ? `<ol class="ts-list">${list.map((s, i) => `<li class="ts-row ${s.hidden ? 'is-hidden' : ''}"><span class="ts-row-type">${esc(T.SECTION_TYPES[s.type])}</span>
        ${s.type === 'banners' ? `<span class="ts-row-name">Carrossel de banners <button type="button" class="lo-link-btn" data-ts="go" data-v="banners">Editar banners</button></span>` : `<input class="ts-title" data-ts-title="${esc(s.id)}" value="${esc(s.title)}" placeholder="${esc(secTitle(s))}" maxlength="60" aria-label="Título da seção ${esc(secTitle(s))}" ${dis()}>`}
        <span class="ts-row-actions">${arrows('sec', s.id, i, list.length)}<button type="button" class="lo-icon-btn" data-ts="sec-hide" data-v="${esc(s.id)}" aria-pressed="${s.hidden}" aria-label="${s.hidden ? 'Mostrar' : 'Ocultar'} seção" ${dis()}>${icon(s.hidden ? 'eye-off' : 'eye')}</button><button type="button" class="lo-icon-btn" data-ts="sec-del" data-v="${esc(s.id)}" aria-label="Remover seção" ${dis()}>${icon('x')}</button></span></li>`).join('')}</ol>` : '<p class="ts-hint">Nenhuma seção. Adicione abaixo.</p>'}
      ${add.length ? `<label class="lo-select ts-add"><span class="lo-sr">Adicionar seção</span><select data-ts-add ${dis()}><option value="">Adicionar seção…</option>${add.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select></label>` : ''}</section>`;
  }
  function collectionsPanel() {
    const list = cols();
    return `<section class="lo-panel ts-cols" aria-labelledby="ts-col-title"><header class="lo-panel-head"><div><h2 id="ts-col-title">Categorias da loja</h2><p>Um produto pode estar em várias categorias sem duplicar cadastro nem estoque. As marcadas com “No menu” aparecem no topo da loja, nesta ordem.</p></div></header>
      ${list.length ? `<ul class="ts-list">${list.map((c, i) => { const n = members(c).length; return `<li class="ts-row ts-col ${c.hidden ? 'is-hidden' : ''}"><span class="ts-col-copy"><b>${esc(c.name)}</b><small>${c.mode === 'auto' ? `Automática: cadastro “${esc(c.category)}”${c.include.length || c.exclude.length ? ' com ajustes' : ''}` : 'Escolhida por você'} · ${n} ${n === 1 ? 'produto' : 'produtos'}</small></span>
        <span class="ts-row-actions"><label class="ts-chip-toggle"><input type="checkbox" data-ts-menu="${esc(c.id)}" ${c.menu ? 'checked' : ''} ${dis()}><span>No menu</span></label>${arrows('col', c.id, i, list.length)}<button type="button" class="lo-btn lo-btn-quiet lo-btn-sm" data-ts="col-edit" data-v="${esc(c.id)}">Editar</button></span></li>`; }).join('')}</ul>` : '<p class="ts-hint">Nenhuma categoria ainda.</p>'}
      <div class="ts-actions"><button type="button" class="lo-btn lo-btn-quiet" data-ts="col-edit" data-v="" ${dis()}>${icon('plus')}<span>Nova categoria</span></button><button type="button" class="lo-btn lo-btn-quiet" data-ts="col-sync" ${dis()}>${icon('refresh-cw')}<span>Trazer categorias novas do cadastro</span></button></div></section>`;
  }
  function layoutHtml() {
    if (!th()) return `<section class="lo-panel ts-empty"><h2>Organize a página com um template</h2><p>Gere a loja em Templates e aparência. A VECONI cria as seções e as categorias a partir do cadastro e você ajusta aqui.</p><button type="button" class="lo-btn lo-btn-primary" data-ts="go" data-v="design">Escolher um template</button></section>`;
    return sectionsPanel() + collectionsPanel();
  }

  /* ---------- Banners: guia de imagens ---------- */
  function bannersHtml() {
    const b = BANNER_GUIDE[ui.model];
    return `<section class="lo-panel ts-guide" aria-labelledby="ts-bguide-title"><header class="lo-panel-head"><div><h2 id="ts-bguide-title">Imagens para os banners</h2><p>Tamanhos certos para os quatro modelos e para a arte própria.</p></div></header>
      <div class="ts-chips" role="tablist" aria-label="Modelo de banner">${Object.entries(B.MODELS).map(([id, m]) => `<button type="button" role="tab" aria-selected="${ui.model === id}" data-ts="model" data-v="${id}">${esc(m.name)}</button>`).join('')}</div>
      <div class="ts-guide-body"><span class="ts-bframe" style="aspect-ratio:${b.w}/${b.h}"><i></i></span><dl class="ts-specs"><div><dt>Tamanho</dt><dd>${b.w} × ${b.h} px (${b.ratio})</dd></div><div><dt>Como aparece</dt><dd>${b.about}</dd></div><div><dt>Posição</dt><dd>${b.place}</dd></div><div><dt>Arquivo</dt><dd>JPG, PNG ou WebP até 10 MB</dd></div></dl></div>
      <div class="ts-guide-actions"><button type="button" class="lo-btn lo-btn-quiet" data-ts="copy-banner" data-v="${ui.model}">${icon('copy')}<span>Copiar prompt para IA</span></button><small>Sugestão para qualquer template. ${ui.model === 'art' ? 'Na arte própria, os textos fazem parte da imagem.' : 'A IA não precisa escrever textos: o banner já tem título e botão.'}</small></div></section>`;
  }

  function html(area) { return area === 'design' ? designHtml() : area === 'layout' ? layoutHtml() : bannersHtml(); }

  /* ---------- Gerar, trocar e desfazer ---------- */
  const KEYS = ['theme', 'sections', 'collections', 'banners', 'photos'];
  const snapshot = () => Object.fromEntries(KEYS.map(k => [k, clone(L()[k])]));
  function restore(s) { const l = L(); for (const k of KEYS) { if (s[k] == null) delete l[k]; else l[k] = s[k]; } }
  function brand() {
    const st = api.settings(), s = ui.logo.sample;
    return { accent: s?.main || st.primaryColor, header: s?.edge || st.secondaryColor };
  }
  // Fotos do cadastro sem fundo (até 80, destaques primeiro). Marca só o que o lojista ainda não decidiu.
  async function cutouts() {
    const l = L(), list = live().filter(i => i.productImage).sort((a, b) => (b.featured === true) - (a.featured === true)).slice(0, 80), found = [];
    for (let i = 0; i < list.length; i += 8) {
      await Promise.all(list.slice(i, i + 8).map(async it => { const p = l.photos?.[it.productId]; if (p?.source === 'store' || typeof p?.cut === 'boolean') { if (p?.cut) found.push(it.productId); return; } if (await detectCut(it.productImage) === true) found.push(it.productId); }));
    }
    return found;
  }
  async function run(mode) {
    if (ui.running) return; ui.running = true;
    const id = ui.pick || th()?.template || 'essencial', l = L(), before = snapshot();
    let cut = []; try { cut = await cutouts(); } catch { cut = []; } finally { ui.running = false; }
    const g = T.generate(id, { items: live(), categories: api.categories(), brand: brand(), storeName: store(), welcomeText: api.settings().welcomeText, banners: l.banners, cutouts: cut });
    for (const pid of cut) { const p = l.photos?.[pid]; if (p?.source === 'store' || typeof p?.cut === 'boolean') continue; l.photos = { ...(l.photos || {}), [pid]: { source: 'catalog', fit: '', positionX: 50, positionY: 50, zoom: 1, ...p, cut: true } }; }
    l.theme = g.theme;
    if (mode !== 'style' || !Array.isArray(l.sections)) { l.sections = g.sections; l.collections = g.collections; }
    if (g.banners?.length && !l.banners.length) l.banners = g.banners.map(b => B.normalize(b)).filter(Boolean);
    ui.undo = before; ui.pick = id;
    ui.notice = mode === 'style' ? `Visual ${T.TEMPLATES[id].name} aplicado ao rascunho. Seções, categorias, banners e fotos foram mantidos.` : `Rascunho criado com o template ${T.TEMPLATES[id].name}. Confira na prévia e publique quando estiver pronto.`;
    save(); rerender();
  }
  function askApply(regen) {
    const id = ui.pick || th().template, name = T.TEMPLATES[id].name;
    dialog(`<header class="ts-dlg-head"><h2>${regen ? 'Gerar a loja de novo?' : `Usar o ${name}?`}</h2><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header>
      <div class="ts-dlg-body"><fieldset class="ts-choice"><legend class="lo-sr">O que aplicar</legend>
      ${regen ? '' : `<label><input type="radio" name="mode" value="style" checked><span><b>Trocar o visual e manter minha organização</b><small>Muda cores, tipografia, cabeçalho e cards para o ${name}. Seções, categorias, banners e fotos ficam como estão.</small></span></label>`}
      <label><input type="radio" name="mode" value="all" ${regen ? 'checked' : ''}><span><b>Gerar tudo de novo pelo cadastro</b><small>Recria cores, seções e categorias da loja a partir dos produtos. Suas categorias e seções personalizadas serão substituídas. Banners e fotos são mantidos.</small></span></label></fieldset>
      <p class="ts-hint">Fica tudo no rascunho: a loja publicada não muda até você publicar. Dá para desfazer em seguida.</p></div>
      <footer class="ts-dlg-foot"><button type="button" class="lo-btn lo-btn-quiet" data-dlg="close">Cancelar</button><button type="button" class="lo-btn lo-btn-primary" data-dlg="apply">Aplicar no rascunho</button></footer>`,
      (act, d) => { if (act === 'apply') { run(d.querySelector('input[name="mode"]:checked')?.value || 'style'); return true; } });
  }

  /* ---------- Diálogo (nativo: foco preso e Esc) ---------- */
  function dialog(content, onAct, cls = '') {
    document.querySelector('dialog.ts-dialog')?.remove();
    const d = document.createElement('dialog'); d.className = `ts-dialog ${cls}`; d.innerHTML = content; document.body.appendChild(d);
    window.lucide?.createIcons?.();
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-dlg]'); if (e.target === d) { d.close(); return; }
      if (!b || b.disabled) return;
      if (b.dataset.dlg === 'close') { d.close(); return; }
      if (onAct(b.dataset.dlg, d, b, e)) d.close();
    });
    d.addEventListener('close', () => { d.remove(); d.onclosed?.(); });
    d.showModal(); return d;
  }

  /* ---------- Editor de categoria ---------- */
  function editCollection(id, opener) {
    const existing = cols().find(c => c.id === id), products = api.products(), cats = [...new Set(products.map(p => p.category))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const w = existing ? { ...clone(existing), include: new Set(existing.include), exclude: new Set(existing.exclude) } : { id: '', name: '', mode: 'manual', category: cats[0] || '', include: new Set(), exclude: new Set(), order: [], menu: true, hidden: false };
    let q = '', confirmDelete = false;
    const isIn = p => w.mode === 'auto' ? (p.category === w.category && !w.exclude.has(p.id)) || w.include.has(p.id) : w.include.has(p.id);
    const chosen = () => { const list = products.filter(isIn), rank = new Map(w.order.map((x, n) => [x, n])); return rank.size ? list.map((p, n) => [p, rank.has(p.id) ? rank.get(p.id) : 1e4 + n]).sort((a, b) => a[1] - b[1]).map(x => x[0]) : list; };
    const body = () => {
      const list = products.filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase())), sel = chosen();
      return `<header class="ts-dlg-head"><h2>${existing ? 'Editar categoria' : 'Nova categoria'}</h2><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header>
      <div class="ts-dlg-body"><label class="lo-field"><span>Nome na loja</span><input data-col="name" maxlength="40" value="${esc(w.name)}" placeholder="Ex.: Aniversário infantil" ${dis()}></label>
      <fieldset class="ts-choice ts-choice-inline"><legend>Como escolher os produtos</legend><label><input type="radio" name="colmode" value="auto" ${w.mode === 'auto' ? 'checked' : ''} ${dis()}><span><b>Pela categoria do cadastro</b><small>Produtos novos dessa categoria entram sozinhos. Você pode incluir ou tirar produtos.</small></span></label><label><input type="radio" name="colmode" value="manual" ${w.mode === 'manual' ? 'checked' : ''} ${dis()}><span><b>Escolher um por um</b><small>Só os produtos marcados.</small></span></label></fieldset>
      ${w.mode === 'auto' ? `<label class="lo-field"><span>Categoria do cadastro</span><select data-col="category" ${dis()}>${cats.map(c => `<option ${c === w.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}
      <div class="ts-picker"><div class="ts-picker-head"><b data-col-count>${sel.length} ${sel.length === 1 ? 'produto' : 'produtos'}</b><label class="lo-search"><span class="lo-sr">Buscar produto</span><input type="search" data-col="q" value="${esc(q)}" placeholder="Buscar produto"></label></div>
      <ul class="ts-picker-list">${list.map(p => `<li><label><input type="checkbox" data-col-pick="${esc(p.id)}" ${isIn(p) ? 'checked' : ''} ${dis()}><span class="ts-thumb">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : ''}</span><span><b>${esc(p.name)}</b><small>${esc(p.category)}${w.mode === 'auto' && p.category === w.category ? '' : ''}</small></span></label></li>`).join('') || '<li class="ts-hint">Nenhum produto encontrado.</li>'}</ul></div>
      ${sel.length > 1 ? `<details class="ts-order"><summary>Ordem dos produtos nesta categoria</summary><ol>${sel.slice(0, 80).map((p, i) => `<li><span>${esc(p.name)}</span><span class="ts-row-actions"><button type="button" class="lo-icon-btn" data-dlg="order" data-v="${esc(p.id)}" data-dir="-1" aria-label="Subir ${esc(p.name)}" ${i === 0 || ro() ? 'disabled' : ''}>${icon('arrow-up')}</button><button type="button" class="lo-icon-btn" data-dlg="order" data-v="${esc(p.id)}" data-dir="1" aria-label="Descer ${esc(p.name)}" ${i === sel.length - 1 || ro() ? 'disabled' : ''}>${icon('arrow-down')}</button></span></li>`).join('')}</ol></details>` : ''}
      ${existing ? toggleRow() : ''}</div>
      <footer class="ts-dlg-foot">${existing ? `<button type="button" class="lo-btn lo-btn-danger-quiet" data-dlg="delete" ${dis()}>${confirmDelete ? 'Confirmar exclusão' : 'Excluir categoria'}</button>` : ''}<span class="ts-grow"></span><button type="button" class="lo-btn lo-btn-quiet" data-dlg="close">Cancelar</button><button type="button" class="lo-btn lo-btn-primary" data-dlg="save" ${dis()}>Salvar</button></footer>`;
    };
    const toggleRow = () => `<label class="lo-toggle ts-toggle"><input type="checkbox" data-col="hidden" ${w.hidden ? 'checked' : ''} ${dis()}><span class="lo-switch" aria-hidden="true"></span><span><b>Ocultar da loja</b><small>Fica guardada para usar depois.</small></span></label>`;
    const d = dialog(body(), (act, dlg, b) => {
      if (act === 'order') { const sel = chosen().map(p => p.id), i = sel.indexOf(b.dataset.v), j = i + Number(b.dataset.dir); if (j < 0 || j >= sel.length) return; [sel[i], sel[j]] = [sel[j], sel[i]]; w.order = sel; paint(`[data-dlg="order"][data-v="${CSS.escape(b.dataset.v)}"][data-dir="${b.dataset.dir}"]`); return; }
      if (act === 'delete') { if (!confirmDelete) { confirmDelete = true; paint('[data-dlg="delete"]'); return; } const l = L(); l.collections = cols().filter(c => c.id !== id); l.sections = secs().filter(s => s.collection !== id); save(); rerender(); api.toast('Categoria excluída do rascunho.'); return true; }
      if (act === 'save') {
        const name = w.name.trim(); if (!name) { dlg.querySelector('[data-col="name"]')?.focus(); api.toast('Dê um nome para a categoria.', true); return; }
        const l = L(), used = new Set(cols().map(c => c.id));
        const value = { id: w.id || uniqueId(name, used), name, mode: w.mode, category: w.mode === 'auto' ? w.category : '', include: [...w.include], exclude: w.mode === 'auto' ? [...w.exclude] : [], order: w.order, menu: w.menu, hidden: w.hidden };
        if (existing) l.collections = cols().map(c => c.id === id ? value : c);
        else { l.collections = [...cols(), value]; l.sections = [...secs(), { id: uniqueId('s-' + value.id, new Set(secs().map(s => s.id))), type: 'collection', title: '', hidden: false, collection: value.id }]; }
        save(); rerender(); api.toast(existing ? 'Categoria salva no rascunho.' : 'Categoria criada e adicionada à página inicial.'); return true;
      }
    }, 'ts-dialog-wide');
    d.onclosed = () => opener?.isConnected && opener.focus();
    function paint(focusSel) { const y = d.querySelector('.ts-picker-list')?.scrollTop || 0; d.innerHTML = body(); window.lucide?.createIcons?.(); const list = d.querySelector('.ts-picker-list'); if (list) list.scrollTop = y; if (focusSel) d.querySelector(focusSel)?.focus(); }
    d.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset.col === 'name') w.name = el.value;
      if (el.dataset.col === 'q') { q = el.value; const pos = el.selectionStart; paint(); const s = d.querySelector('[data-col="q"]'); s?.focus(); s?.setSelectionRange(pos, pos); }
    });
    d.addEventListener('change', e => {
      const el = e.target;
      if (el.name === 'colmode') { w.mode = el.value; if (w.mode === 'manual') { for (const p of products) if (p.category === w.category && !w.exclude.has(p.id)) w.include.add(p.id); w.exclude.clear(); } paint(`input[name="colmode"][value="${w.mode}"]`); }
      else if (el.dataset.col === 'category') { w.category = el.value; w.exclude.clear(); paint('[data-col="category"]'); }
      else if (el.dataset.col === 'hidden') w.hidden = el.checked;
      else if (el.dataset.colPick) {
        const p = products.find(x => x.id === el.dataset.colPick), auto = w.mode === 'auto' && p.category === w.category;
        if (auto) { el.checked ? w.exclude.delete(p.id) : w.exclude.add(p.id); w.include.delete(p.id); } else el.checked ? w.include.add(p.id) : w.include.delete(p.id);
        const n = chosen().length, c = d.querySelector('[data-col-count]'); if (c) c.textContent = `${n} ${n === 1 ? 'produto' : 'produtos'}`;
      }
    });
  }
  function uniqueId(text, used) {
    const base = String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'c';
    let id = base.startsWith('s-') || base.startsWith('c-') ? base : 'c-' + base, n = 2; while (used.has(id)) id = `${base}-${n++}`.slice(0, 40); return id;
  }

  /* ---------- Foto do produto na loja ---------- */
  function photo(productId, opener) {
    const p = api.products().find(x => x.id === productId), t = th();
    if (!p) { api.toast('Coloque o produto na loja para ajustar a foto.', true); return; }
    if (!t) { api.toast('Gere a loja com um template para ajustar as fotos.', true); api.go('design'); return; }
    const saved = L().photos?.[productId], w = { source: 'catalog', url: '', thumb: '', fit: '', positionX: 50, positionY: 50, zoom: 1, ...clone(saved) };
    let busy = false, err = '';
    const r = T.RATIOS[t.card.ratio], well = T.vars(t).vars['--tl-well'];
    const src = () => w.source === 'store' && w.url ? w.url : p.image;
    const fit = () => w.fit || t.card.fit;
    const stage = () => `<div class="ts-ph-stage" data-ph-stage style="aspect-ratio:${r.css};background:${well}">${src() ? `<img src="${esc(src())}" alt="" draggable="false" style="object-fit:${fit()};object-position:${w.positionX}% ${w.positionY}%;transform:scale(${w.zoom});transform-origin:${w.positionX}% ${w.positionY}%;${fit() === 'contain' ? 'padding:7%;' : ''}">` : '<span class="ts-hint">Sem foto</span>'}<span class="ts-ph-add" aria-hidden="true"></span></div>`;
    const g = GUIDE;
    const body = () => `<header class="ts-dlg-head"><div><h2>Foto na loja</h2><p>${esc(p.name)}</p></div><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header>
      <div class="ts-dlg-body ts-ph"><div class="ts-ph-view">${stage()}<small>Arraste a foto para mudar a posição. Como no card do ${T.TEMPLATES[t.template].name} (${r.label}).</small></div>
      <div class="ts-ph-controls"><div class="ts-field"><span class="ts-label">Foto usada na loja</span><div class="ts-seg" role="radiogroup" aria-label="Foto usada na loja"><button type="button" role="radio" aria-checked="${w.source === 'catalog'}" data-dlg="source" data-v="catalog" ${ro() ? 'disabled' : ''}>Do cadastro</button><button type="button" role="radio" aria-checked="${w.source === 'store'}" data-dlg="source" data-v="store" ${ro() ? 'disabled' : ''}>Só da loja online</button></div></div>
      ${w.source === 'store' ? `<div class="ts-upload"><label class="lo-btn lo-btn-quiet lo-btn-sm ${ro() || busy ? 'is-disabled' : ''}">${icon('upload')}<span>${busy ? 'Enviando…' : w.url ? 'Trocar foto' : 'Enviar foto'}</span><input type="file" accept="image/jpeg,image/png,image/webp" data-ph-file class="lo-sr" ${ro() || busy ? 'disabled' : ''}></label>${w.url ? `<button type="button" class="lo-link-btn" data-dlg="restore" ${dis()}>Restaurar a foto do cadastro</button>` : ''}</div>${err ? `<p class="lo-error" role="alert">${esc(err)}</p>` : ''}` : ''}
      <label class="lo-toggle ts-toggle"><input type="checkbox" data-ph-cut ${w.cut ? 'checked' : ''} ${dis()}><span class="lo-switch" aria-hidden="true"></span><span><b>Foto sem fundo</b><small>Com fundo transparente, o produto pode sair um pouco do card no Imersivo. A VECONI marca sozinha quando percebe.</small></span></label>
      <div class="ts-field"><span class="ts-label">Encaixe</span><div class="ts-seg" role="radiogroup" aria-label="Encaixe"><button type="button" role="radio" aria-checked="${!w.fit}" data-dlg="fit" data-v="" ${dis()}>Padrão</button><button type="button" role="radio" aria-checked="${w.fit === 'cover'}" data-dlg="fit" data-v="cover" ${dis()}>Preencher</button><button type="button" role="radio" aria-checked="${w.fit === 'contain'}" data-dlg="fit" data-v="contain" ${dis()}>Imagem inteira</button></div></div>
      <label class="ts-range"><span>Zoom <output>${Math.round(w.zoom * 100)}%</output></span><input type="range" min="1" max="3" step="0.05" value="${w.zoom}" data-ph="zoom" ${dis()}></label>
      <label class="ts-range"><span>Posição horizontal</span><input type="range" min="0" max="100" step="1" value="${w.positionX}" data-ph="positionX" ${dis()}></label>
      <label class="ts-range"><span>Posição vertical</span><input type="range" min="0" max="100" step="1" value="${w.positionY}" data-ph="positionY" ${dis()}></label>
      <button type="button" class="lo-link-btn" data-dlg="reset" ${dis()}>Voltar ao enquadramento padrão</button>
      <p class="ts-hint">A foto do cadastro do produto não muda: este ajuste vale só para a loja online.</p></div>
      <details class="ts-ph-guide"><summary>Sugestões para uma foto melhor</summary><div class="ts-guide-body">${exampleSvg(t.card.ratio, ui.photoBg || 'claro')}<dl class="ts-specs"><div><dt>Tamanho</dt><dd>${r.w} × ${r.h} px (${r.label})</dd></div><div><dt>Arquivo</dt><dd>${g.format}, até 10 MB</dd></div><div><dt>Fundo</dt><dd>${g.bg}</dd></div><div><dt>Posição</dt><dd>${g.place}; margem livre de 8% em cada lado</dd></div></dl></div>
      <div class="ts-field"><span class="ts-label">Fundo pedido no prompt</span>${bgSeg('data-dlg')}</div>
      <div class="ts-guide-actions"><button type="button" class="lo-btn lo-btn-quiet lo-btn-sm" data-dlg="prompt">${icon('copy')}<span>Copiar prompt para IA</span></button><small>Use com a foto original no ChatGPT ou na IA que preferir e envie aqui a imagem pronta.</small></div></details></div>
      <footer class="ts-dlg-foot"><button type="button" class="lo-btn lo-btn-quiet" data-dlg="close">Cancelar</button><button type="button" class="lo-btn lo-btn-primary" data-dlg="apply" ${dis()} ${busy || (w.source === 'store' && !w.url) ? 'disabled' : ''}>Aplicar na loja</button></footer>`;
    const d = dialog(body(), (act, dlg, b) => {
      if (act === 'source') { w.source = b.dataset.v; paint(`[data-dlg="source"][data-v="${w.source}"]`); return; }
      if (act === 'fit') { w.fit = b.dataset.v; paint(`[data-dlg="fit"][data-v="${w.fit}"]`); return; }
      if (act === 'restore') { w.source = 'catalog'; w.url = ''; w.thumb = ''; w.cutSet = false; delete w.cut; paint(); detectCut(p.image).then(v => { if (v != null && !w.cutSet) { w.cut = v; if (d.open) paint(); } }); return; }
      if (act === 'reset') { Object.assign(w, { fit: '', positionX: 50, positionY: 50, zoom: 1 }); paint(); return; }
      if (act === 'prompt') { copy(productPrompt({ product: p.name, store: store(), ratio: t.card.ratio, bg: ui.photoBg })); return; }
      if (act === 'photo-bg') { ui.photoBg = b.dataset.v; paint(`[data-dlg="photo-bg"][data-v="${ui.photoBg}"]`); const g2 = d.querySelector('.ts-ph-guide'); if (g2) g2.open = true; return; }
      if (act === 'apply') {
        const l = L(), value = { source: w.source, ...(w.source === 'store' ? { url: w.url, thumb: w.thumb } : {}), fit: w.fit, positionX: w.positionX, positionY: w.positionY, zoom: w.zoom, ...(w.cut === true || w.cutSet ? { cut: w.cut === true } : {}) };
        const plain = value.source === 'catalog' && !value.fit && value.positionX === 50 && value.positionY === 50 && value.zoom === 1 && !('cut' in value);
        l.photos = { ...(l.photos || {}) }; if (plain) delete l.photos[productId]; else l.photos[productId] = value;
        save(); api.repaint(); api.toast('Foto da loja salva no rascunho.'); return true;
      }
    }, 'ts-dialog-wide');
    d.onclosed = () => opener?.isConnected && opener.focus();
    function paint(focusSel) { d.innerHTML = body(); window.lucide?.createIcons?.(); if (focusSel) d.querySelector(focusSel)?.focus(); }
    function view() { const img = d.querySelector('[data-ph-stage] img'); if (img) { img.style.objectPosition = `${w.positionX}% ${w.positionY}%`; img.style.transform = `scale(${w.zoom})`; img.style.transformOrigin = `${w.positionX}% ${w.positionY}%`; } const o = d.querySelector('.ts-range output'); if (o) o.textContent = `${Math.round(w.zoom * 100)}%`; }
    d.addEventListener('input', e => { const k = e.target.dataset.ph; if (!k) return; w[k] = Number(e.target.value); view(); });
    if (typeof w.cut !== 'boolean' && w.source === 'catalog') detectCut(p.image).then(v => { if (v != null && !w.cutSet) { w.cut = v; const c = d.querySelector('[data-ph-cut]'); if (c) c.checked = v; } });
    d.addEventListener('change', async e => {
      if (e.target.matches('[data-ph-cut]')) { w.cut = e.target.checked; w.cutSet = true; return; }
      if (!e.target.matches('[data-ph-file]')) return;
      const file = e.target.files?.[0]; if (!file) return;
      if (file.size > 10 * 1024 * 1024) { err = 'A imagem passa de 10 MB. Escolha uma imagem menor; ela é reduzida antes do envio.'; paint(); return; }
      busy = true; err = ''; paint();
      const local = URL.createObjectURL(file), cut = detectCut(local).finally(() => URL.revokeObjectURL(local));
      try { const r2 = await api.upload(file); Object.assign(w, { source: 'store', url: r2.url, thumb: r2.thumb }); const v = await cut; if (v != null && !w.cutSet) w.cut = v; }
      catch (error) { err = error?.message || 'Não foi possível enviar a foto. Tente de novo.'; }
      finally { busy = false; if (d.open) paint(); }
    });
    // Arrastar a foto ajusta a posição (ponteiro: mouse, toque e caneta).
    d.addEventListener('pointerdown', e => {
      const st = e.target.closest('[data-ph-stage]'); if (!st || ro()) return;
      const box = st.getBoundingClientRect(), start = { x: e.clientX, y: e.clientY, px: w.positionX, py: w.positionY };
      st.setPointerCapture(e.pointerId);
      const move = ev => { w.positionX = Math.round(Math.min(100, Math.max(0, start.px - (ev.clientX - start.x) / box.width * 100 / w.zoom))); w.positionY = Math.round(Math.min(100, Math.max(0, start.py - (ev.clientY - start.y) / box.height * 100 / w.zoom))); view(); };
      const up = () => { st.removeEventListener('pointermove', move); st.removeEventListener('pointerup', up); st.removeEventListener('pointercancel', up); d.querySelector('[data-ph="positionX"]').value = w.positionX; d.querySelector('[data-ph="positionY"]').value = w.positionY; };
      st.addEventListener('pointermove', move); st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
    });
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); api.toast('Prompt copiado. Cole na IA junto com a foto original.'); }
    catch { dialog(`<header class="ts-dlg-head"><h2>Copie o prompt</h2><button type="button" class="lo-icon-btn" data-dlg="close" aria-label="Fechar">${icon('x')}</button></header><div class="ts-dlg-body"><textarea class="ts-prompt" rows="10" readonly>${esc(text)}</textarea></div>`, () => {}); document.querySelector('.ts-prompt')?.select(); }
  }

  /* ---------- Eventos ---------- */
  function onClick(e) {
    const b = e.target.closest('[data-ts]'); if (!b || b.disabled) return;
    const v = b.dataset.v, l = L();
    switch (b.dataset.ts) {
      case 'pick': ui.pick = v; ui.notice = ''; rerender(); return;
      case 'generate': if (!ro()) run('all'); return;
      case 'example': example(v); return;
      case 'ask-apply': if (!ro()) askApply(v === 'regen'); return;
      case 'undo': if (ui.undo) { restore(ui.undo); ui.undo = null; ui.pick = th()?.template || ''; ui.notice = 'Alteração desfeita.'; save(); rerender(); } return;
      case 'set': if (ro()) return; setPath(b.dataset.path, v); save(); rerender(); return;
      case 'sugg': { if (ro()) return; const x = suggestions()[Number(v)]; Object.assign(l.theme.colors, x.colors); l.theme.header.logo = x.logo; save(); rerender(); api.toast('Cores aplicadas ao rascunho.'); return; }
      case 'fix-header': if (ro()) return; l.theme.colors.header = T.legible(l.theme.colors.header); save(); rerender(); api.toast('Tom do cabeçalho ajustado para leitura.'); return;
      case 'logo-bg': if (ro()) return; l.theme.colors.header = ui.logo.sample.edge; l.theme.header.logo = 'livre'; save(); rerender(); return;
      case 'copy-prompt': { const p = api.products().find(x => x.id === v); copy(productPrompt({ product: p?.name || '', store: store(), ratio: th().card.ratio, bg: ui.photoBg })); return; }
      case 'photo-bg': ui.photoBg = v; rerender(); return;
      case 'copy-banner': copy(bannerPrompt({ model: v, store: store() })); return;
      case 'model': ui.model = v; rerender(); return;
      case 'go': api.go(v); return;
      case 'sec-move': case 'col-move': {
        const key = b.dataset.ts === 'sec-move' ? 'sections' : 'collections', list = [...(l[key] || [])], i = list.findIndex(x => x.id === v), j = i + Number(b.dataset.dir);
        if (i < 0 || j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; l[key] = list; save(); rerender(); return;
      }
      case 'sec-hide': l.sections = secs().map(s => s.id === v ? { ...s, hidden: !s.hidden } : s); save(); rerender(); return;
      case 'sec-del': l.sections = secs().filter(s => s.id !== v); save(); rerender(); api.toast('Seção removida. Você pode adicioná-la de novo pela lista.'); return;
      case 'col-edit': editCollection(v, b); return;
      case 'col-sync': {
        const have = new Set(cols().filter(c => c.mode === 'auto').map(c => c.category)), used = new Set(cols().map(c => c.id)), fresh = [];
        for (const name of new Set(live().map(i => i.category || 'Outros'))) if (!have.has(name)) fresh.push({ id: uniqueId(name, used), name: String(name).slice(0, 40), mode: 'auto', category: name, include: [], exclude: [], order: [], menu: true, hidden: false });
        if (!fresh.length) { api.toast('Todas as categorias do cadastro já estão na loja.'); return; }
        l.collections = [...cols(), ...fresh]; save(); rerender(); api.toast(`${fresh.length} ${fresh.length === 1 ? 'categoria nova adicionada' : 'categorias novas adicionadas'}. Nada foi apagado.`); return;
      }
    }
  }
  let colorTimer = 0;
  function onInput(e) {
    const el = e.target, l = L();
    if (el.dataset.tsColor && !ro()) { setPath(el.dataset.tsColor, el.value.toLowerCase()); clearTimeout(colorTimer); colorTimer = setTimeout(save, 260); return; }
    if (el.dataset.tsTitle && !ro()) { l.sections = secs().map(s => s.id === el.dataset.tsTitle ? { ...s, title: el.value.slice(0, 60) } : s); saveSoon(); }
  }
  function onChange(e) {
    const el = e.target, l = L(); if (ro()) return;
    if (el.dataset.tsColor) { clearTimeout(colorTimer); save(); rerender(); return; }
    if (el.dataset.tsBool) { setPath(el.dataset.tsBool, el.checked); save(); rerender(); return; }
    if (el.dataset.tsDark) { l.theme.dark = el.checked ? 'auto' : 'claro'; save(); return; }
    if (el.dataset.tsMenu) { l.collections = cols().map(c => c.id === el.dataset.tsMenu ? { ...c, menu: el.checked } : c); save(); return; }
    if (el.matches('[data-ts-add]') && el.value) {
      const v = el.value, used = new Set(secs().map(s => s.id));
      const s = v.startsWith('c:') ? { id: uniqueId('s-' + v.slice(2), used), type: 'collection', title: '', hidden: false, collection: v.slice(2) } : { id: uniqueId('s-' + v, used), type: v, title: '', hidden: false };
      l.sections = [...secs(), s]; save(); rerender(); api.toast('Seção adicionada ao final da página.');
    }
  }
  function onToggle(e) { const g = e.target.closest?.('.ts-group'); if (g?.open) ui.group = g.dataset.group; }

  function mount(el, area) {
    ui.els.add(el); el.dataset.studio = area;
    el.innerHTML = html(area); window.lucide?.createIcons?.();
    if (!el.dataset.tsBound) {
      el.dataset.tsBound = '1';
      el.addEventListener('click', onClick); el.addEventListener('input', onInput); el.addEventListener('change', onChange); el.addEventListener('toggle', onToggle, true);
    }
  }
  return { mount, photo, prompts: { productPrompt, bannerPrompt } };
}
