// VECONI — guia de fotos compartilhado: estúdio da Loja Online e cadastro de produtos internos.
// Só textos, prompt para IA e uma ilustração em SVG. Não processa imagens nem depende de outros arquivos.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.PhotoGuide = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // "bg" é o fundo pedido no prompt (o lojista escolhe); foto sem fundo é opcional.
  const BG = Object.freeze({
    claro: { name: "Fundo claro", prompt: "fundo liso claro (branco, cinza-claro ou creme), com uma sombra suave logo abaixo do produto" },
    recorte: { name: "Sem fundo", prompt: "sem fundo: PNG com fundo transparente, só o produto recortado, sem sombra no recorte" },
    cor: { name: "Fundo colorido", prompt: "fundo liso em uma cor que combine com a embalagem, sem outros objetos" },
  });
  const GUIDE = Object.freeze({
    light: "luz suave e uniforme, sem reflexos fortes",
    place: "produto de frente, inteiro e centralizado, ocupando cerca de 70% da foto",
    format: "JPG, WebP ou PNG (PNG sem fundo é opcional)",
    bg: "qualquer fundo funciona. Fundo liso claro costuma ficar mais limpo; sem fundo (PNG) o produto pode sair do card no Imersivo",
  });
  const PRESERVE =
    "Preserve fielmente o produto: formato, cores, embalagem, logotipo, rótulos, textos e proporções. Não invente detalhes, não troque cores, não adicione outros produtos, pessoas, preços, textos ou marcas d’água.";

  // Prompt de foto de produto. "where" diz para onde vai a foto; "framing" traz posição e margem do destino.
  function productPrompt({ product, where, w, h, label, bg = "claro", framing }) {
    return [
      `Edite a foto anexada${product ? ` do produto "${product}"` : ""} para ${where}.`,
      `Formato final: ${w} × ${h} px (proporção ${label}), ${bg === "recorte" ? "PNG" : "JPG ou WebP"}.`,
      `Fundo: ${(BG[bg] || BG.claro).prompt}.`,
      `Enquadramento: ${framing}.`,
      `Luz: ${GUIDE.light}.`,
      PRESERVE,
      "Entregue somente a imagem final, sem moldura.",
    ].join("\n");
  }

  // Ilustração do enquadramento (sem foto real): fundo, produto, margem segura tracejada e, se pedido, o canto do botão.
  // n = altura / largura; margin = fração livre em cada lado (marginX/marginY, se diferentes).
  function exampleSvg({ n = 1, bg = "claro", margin = 0.08, marginX = margin, marginY = margin, corner = true, className = "ts-example" } = {}) {
    const w = 120, h = Math.round(120 * n), cx = w / 2, cy = h / 2, ph = h * 0.56;
    const q = (v) => Math.round(v * 10) / 10;
    const back =
      bg === "recorte"
        ? '<defs><pattern id="ck" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#e6e6e6"/><rect x="5" y="5" width="5" height="5" fill="#e6e6e6"/></pattern></defs><rect width="100%" height="100%" fill="#fff"/><rect width="100%" height="100%" fill="url(#ck)"/>'
        : `<rect width="100%" height="100%" fill="${bg === "cor" ? "#ffd6e4" : "#f4f4f2"}"/><ellipse cx="${cx}" cy="${cy + ph / 2 + 3}" rx="28" ry="4.5" fill="#000" opacity=".12"/>`;
    return `<svg class="${className}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Exemplo de enquadramento: produto centralizado com margem livre">${back}
    <rect x="${cx - 22}" y="${cy - ph / 2}" width="44" height="${ph}" rx="10" fill="#3d7b5b"/><rect x="${cx - 14}" y="${cy - ph / 2 + 8}" width="28" height="10" rx="3" fill="#fff" opacity=".8"/>
    <rect x="${q(w * marginX)}" y="${q(h * marginY)}" width="${q(w * (1 - 2 * marginX))}" height="${q(h * (1 - 2 * marginY))}" fill="none" stroke="#1d4ed8" stroke-width="1" stroke-dasharray="3 3"/>${
      corner ? `
    <circle cx="${w - 14}" cy="${h - 14}" r="9" fill="none" stroke="#b42318" stroke-width="1.2" stroke-dasharray="2 2"/>` : ""
    }</svg>`;
  }

  /* ---------- Contextos de apresentação (motor de enquadramento) ---------- */
  // Quadros reais onde a foto aparece, medidos no CSS: PDV em css/desktop-sales.css (86 × 104) e css/checkout-mobile.css
  // (1,45:1); Produtos em css/produtos-desktop.css (133 × 181) e css/produtos-mobile.css (3:2); loja em
  // StorefrontTheme.RATIOS e nos destaques de css/store-tpl-criativo.css (8:5 e 4:5) e css/store-tpl-imersivo.css (1:1).
  // w/h valem só como proporção. "fit" é o encaixe padrão do template (o lojista pode trocar).
  const FRAMES = Object.freeze({
    pdv: Object.freeze([
      { id: "vender-pc", label: "Vender no computador", w: 86, h: 104, size: "86 × 104 px" },
      { id: "vender-cel", label: "Vender no celular", w: 1.45, h: 1, size: "1,45:1" },
      { id: "produtos-pc", label: "Produtos no computador", w: 133, h: 181, size: "133 × 181 px" },
      { id: "produtos-cel", label: "Produtos no celular", w: 3, h: 2, size: "3:2" },
    ]),
    loja: Object.freeze([
      { id: "quadrado", label: "Card quadrado (Essencial e Imersivo)", w: 1, h: 1, size: "1:1", fit: "contain" },
      { id: "retrato", label: "Card vertical (Criativo)", w: 4, h: 5, size: "4:5", fit: "cover" },
      { id: "paisagem", label: "Card horizontal", w: 4, h: 3, size: "4:3", fit: "cover" },
    ]),
    destaque: Object.freeze([
      { id: "criativo-cel", label: "1º destaque do Criativo no celular", w: 8, h: 5, size: "8:5", fit: "cover" },
      { id: "criativo-pc", label: "1º destaque do Criativo no computador", w: 4, h: 5, size: "4:5", fit: "cover" },
      { id: "imersivo", label: "1º destaque do Imersivo", w: 1, h: 1, size: "1:1", fit: "contain" },
    ]),
  });
  const CONTEXTS = Object.freeze({
    pdv: { label: "Vender (PDV)", note: "Vale também na lista de Produtos e no carrinho. É salvo junto com o produto." },
    loja: { label: "Loja: card", note: "Aparece na loja depois de publicar." },
    destaque: { label: "Loja: destaque", note: "Vale nos cards da seção Destaques. Aparece na loja depois de publicar." },
  });
  const STORED = 1200; // maior lado guardado (js/product-images.js MAIN_MAX_DIMENSION)
  // Margem que cada quadro corta de uma foto quadrada preenchida (cover): horizontais cortam em cima e embaixo; verticais, nas laterais.
  function safeMargins(frames) {
    let x = 0, y = 0;
    for (const f of frames) {
      const r = f.w / f.h;
      if (r > 1) y = Math.max(y, (1 - 1 / r) / 2);
      else x = Math.max(x, (1 - r) / 2);
    }
    return { x: Math.ceil(x * 100), y: Math.ceil(y * 100) };
  }
  // Orientação de um contexto ("all" = a mesma foto para todos). ratio = proporção do card da loja já conhecida.
  function spec(key, { ratio = null } = {}) {
    const frames = key === "all" ? [...FRAMES.pdv, ...FRAMES.loja, ...FRAMES.destaque] : FRAMES[key] || FRAMES.pdv;
    if (key === "loja" && ratio)
      return { key, w: ratio.w, h: ratio.h, label: ratio.label, marginX: 8, marginY: 8, corner: true,
        where: "o card da loja online",
        framing: `${GUIDE.place}. Deixe pelo menos 8% de margem livre em cada lado e nada importante no canto inferior direito (ali fica o botão de adicionar)`,
        frames: [{ label: "Card da sua loja", size: ratio.label }] };
    const m = safeMargins(frames);
    const where = { all: "o cadastro de produtos e a loja online", pdv: "a tela de vendas", loja: "os cards da loja online", destaque: "os destaques da loja online" }[key] || "o cadastro de produtos";
    return { key, w: STORED, h: STORED, label: "1:1", marginX: m.x, marginY: m.y, corner: false, where, frames,
      framing: `produto de frente, inteiro e centralizado. Deixe pelo menos ${m.x}% de margem livre nas laterais e ${m.y}% em cima e embaixo: os cards cortam as bordas da foto para preencher o quadro` };
  }
  const promptFor = (s, product) => productPrompt({ product, where: s.where, w: s.w, h: s.h, label: s.label, framing: s.framing });
  const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // Copia o texto (clipboard; sem permissão, cai no método antigo). true = copiado.
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    try {
      const area = document.createElement("textarea");
      area.value = text; area.setAttribute("readonly", ""); area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      document.body.append(area); area.select();
      const ok = document.execCommand?.("copy"); area.remove(); return Boolean(ok);
    } catch { return false; }
  }
  // Bloco de orientação (antes de escolher a foto e dentro do editor). Botão: [data-photo-prompt].
  function guideHtml(s, { open = false } = {}) {
    const where = s.key === "all"
      ? "Vender e Produtos: vertical no computador (86 × 104 e 133 × 181 px) e horizontal no celular (1,45:1 e 3:2). Loja: card 1:1, 4:5 ou 4:3; 1º destaque 8:5, 4:5 ou 1:1."
      : s.frames.map((f) => `${f.label} (${f.size})`).join("; ") + ".";
    return `<details class="product-photo-guide" ${open ? "open" : ""}><summary><span><b>Foto ideal: ${s.w} × ${s.h} px (${s.label}), JPG, PNG ou WebP até 10 MB</b><small>Produto centralizado, com ${s.marginX}% livre nas laterais e ${s.marginY}% em cima e embaixo. Abra para ver o exemplo e copiar um prompt para IA.</small></span></summary>
      <div class="product-photo-guide-body">${exampleSvg({ n: s.h / s.w, marginX: s.marginX / 100, marginY: s.marginY / 100, corner: s.corner, className: "product-photo-guide-example" })}<dl>
        <div><dt>Tamanho</dt><dd>${s.w} × ${s.h} px (${s.label}). O app guarda até ${STORED} px no maior lado.</dd></div>
        <div><dt>Onde aparece</dt><dd>${escHtml(where)} Cada quadro corta as bordas para se preencher.</dd></div>
        <div><dt>Arquivo</dt><dd>JPG, PNG ou WebP, até 10 MB.</dd></div>
        <div><dt>Posição</dt><dd>Produto de frente, inteiro e centralizado, com luz suave.</dd></div>
        <div><dt>Margem segura</dt><dd>${s.marginX}% livre nas laterais e ${s.marginY}% em cima e embaixo (linha tracejada)${s.corner ? "; o canto inferior direito fica para o botão de adicionar" : ""}.</dd></div>
      </dl></div>
      <div class="product-photo-guide-actions"><button type="button" data-photo-prompt="${s.key}">Copiar prompt para IA</button><small>Cole no ChatGPT ou na IA que preferir, junto com a foto original. São sugestões: qualquer foto funciona.</small></div></details>`;
  }

  return Object.freeze({ BG, GUIDE, PRESERVE, FRAMES, CONTEXTS, STORED, productPrompt, exampleSvg, safeMargins, spec, promptFor, guideHtml, copyText });
});
