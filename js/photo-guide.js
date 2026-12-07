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
  // n = altura / largura; margin = fração livre em cada lado.
  function exampleSvg({ n = 1, bg = "claro", margin = 0.08, corner = true, className = "ts-example" } = {}) {
    const w = 120, h = Math.round(120 * n), cx = w / 2, cy = h / 2, ph = h * 0.56;
    const q = (v) => Math.round(v * 10) / 10;
    const back =
      bg === "recorte"
        ? '<defs><pattern id="ck" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#e6e6e6"/><rect x="5" y="5" width="5" height="5" fill="#e6e6e6"/></pattern></defs><rect width="100%" height="100%" fill="#fff"/><rect width="100%" height="100%" fill="url(#ck)"/>'
        : `<rect width="100%" height="100%" fill="${bg === "cor" ? "#ffd6e4" : "#f4f4f2"}"/><ellipse cx="${cx}" cy="${cy + ph / 2 + 3}" rx="28" ry="4.5" fill="#000" opacity=".12"/>`;
    return `<svg class="${className}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Exemplo de enquadramento: produto centralizado com margem livre">${back}
    <rect x="${cx - 22}" y="${cy - ph / 2}" width="44" height="${ph}" rx="10" fill="#3d7b5b"/><rect x="${cx - 14}" y="${cy - ph / 2 + 8}" width="28" height="10" rx="3" fill="#fff" opacity=".8"/>
    <rect x="${q(w * margin)}" y="${q(h * margin)}" width="${q(w * (1 - 2 * margin))}" height="${q(h * (1 - 2 * margin))}" fill="none" stroke="#1d4ed8" stroke-width="1" stroke-dasharray="3 3"/>${
      corner ? `
    <circle cx="${w - 14}" cy="${h - 14}" r="9" fill="none" stroke="#b42318" stroke-width="1.2" stroke-dasharray="2 2"/>` : ""
    }</svg>`;
  }

  return Object.freeze({ BG, GUIDE, PRESERVE, productPrompt, exampleSvg });
});
