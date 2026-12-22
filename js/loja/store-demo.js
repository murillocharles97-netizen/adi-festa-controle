// Loja de demonstração do tutorial da Loja Online: "Doceria Exemplo".
// Dados fixos e fictícios que acompanham o app. Nada aqui é lido do Firebase nem gravado:
// a loja existe só na memória enquanto o tutorial está aberto (js/online-store-ui.js, modo demonstração).
export const DEMO = Object.freeze({
  name: 'Doceria Exemplo',
  phone: '(11) 90000-0000',
  slug: 'doceria-exemplo',
  // Domínio reservado para exemplos (.test): o link da demonstração nunca abre uma loja de verdade.
  url: 'https://loja.exemplo.test/doceria-exemplo',
  structure: 'shopping',
});

// Ilustrações em SVG (sem rede). Cada categoria tem um fundo e um desenho simples.
const ART = {
  doce: c => `<circle cx="50" cy="56" r="23" fill="${c}"/><g fill="#fff" opacity=".6"><circle cx="42" cy="46" r="2.4"/><circle cx="52" cy="41" r="2"/><circle cx="59" cy="50" r="2.4"/><circle cx="46" cy="57" r="2"/><circle cx="56" cy="60" r="2"/></g><path d="M25 74h50l-6 9H31z" fill="#fff" opacity=".75"/>`,
  bolo: c => `<rect x="21" y="44" width="58" height="34" rx="6" fill="${c}"/><path d="M21 52c8 6 12-4 19 2s12-4 19 2 12-4 20 0v-8H21z" fill="#fff" opacity=".85"/><rect x="47" y="27" width="6" height="15" rx="3" fill="#f6d36b"/><ellipse cx="50" cy="24" rx="3" ry="5" fill="#f08a3c"/>`,
  pote: c => `<rect x="31" y="34" width="38" height="46" rx="8" fill="#fff" opacity=".9"/><rect x="34" y="48" width="32" height="12" fill="${c}"/><rect x="34" y="62" width="32" height="14" rx="4" fill="#6b4532"/><rect x="29" y="26" width="42" height="9" rx="4" fill="${c}"/>`,
  torta: c => `<path d="M18 68 50 32l32 36z" fill="${c}"/><path d="M18 68h64v9H18z" fill="#d9a066"/><circle cx="50" cy="48" r="4" fill="#fff" opacity=".8"/>`,
  caixa: c => `<rect x="22" y="42" width="56" height="36" rx="4" fill="${c}"/><rect x="46" y="42" width="8" height="36" fill="#fff" opacity=".85"/><path d="M50 42c-9-14-21-7-11 0m11 0c9-14 21-7 11 0" stroke="#fff" stroke-width="4" fill="none"/>`,
  cesta: c => `<path d="M20 50h60l-7 30H27z" fill="${c}"/><path d="M30 50a20 20 0 0 1 40 0" stroke="${c}" stroke-width="5" fill="none"/><circle cx="40" cy="47" r="6" fill="#e9b949"/><circle cx="56" cy="45" r="7" fill="#d65a5a"/>`,
  xicara: c => `<path d="M26 42h40v16a20 20 0 0 1-40 0z" fill="${c}"/><path d="M66 47h5a8 8 0 0 1 0 16h-5" stroke="${c}" stroke-width="5" fill="none"/><path d="M39 22c-4 6 4 8 0 14M51 20c-4 6 4 8 0 14" stroke="#fff" stroke-width="3" fill="none" opacity=".75"/>`,
};
const BG = { Docinhos: '#fbe3ea', Bolos: '#fdebd3', Tortas: '#f2f5d9', Presentes: '#dff1ee', Bebidas: '#efe4dc' };
const picture = (cat, art, color) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${BG[cat]}"/>${ART[art](color)}</svg>`);

// [id, nome, categoria, preço, estoque (null = sem controle), desenho, cor, destaque]
const PRODUCTS = [
  ['brigadeiro', 'Brigadeiro tradicional', 'Docinhos', 3.5, 40, 'doce', '#5b3a29', true],
  ['beijinho', 'Beijinho de coco', 'Docinhos', 3.5, 32, 'doce', '#f1e6cf'],
  ['pistache', 'Brigadeiro de pistache', 'Docinhos', 5, 18, 'doce', '#9bbf6a'],
  ['bicho-de-pe', 'Bicho de pé', 'Docinhos', 3.5, 0, 'doce', '#e98aa0'],
  ['bolo-cenoura', 'Bolo de cenoura com cobertura de chocolate', 'Bolos', 45, 4, 'bolo', '#e58a3a', true],
  ['bolo-chocolate', 'Bolo de chocolate', 'Bolos', 52, 3, 'bolo', '#5b3a29'],
  ['bolo-pote', 'Bolo de pote', 'Bolos', 14, 12, 'pote', '#d77a8c'],
  ['torta-limao', 'Torta de limão', 'Tortas', 60, 2, 'torta', '#e3dc6c'],
  ['cheesecake', 'Cheesecake de frutas vermelhas', 'Tortas', 68, 2, 'torta', '#c23a4e'],
  ['caixa-12', 'Caixa com 12 docinhos', 'Presentes', 38, 9, 'caixa', '#2f8f86', true],
  ['cesta-cafe', 'Cesta de café da manhã', 'Presentes', 120, 3, 'cesta', '#c98a4b'],
  ['kit-festa', 'Kit festa com 50 docinhos', 'Presentes', 150, null, '', ''],
  ['cafe', 'Café coado', 'Bebidas', 6, null, 'xicara', '#4a2c20'],
  ['chocolate-quente', 'Chocolate quente', 'Bebidas', 9, null, 'xicara', '#7a4a33'],
];
const ids = () => PRODUCTS.map(p => 'demo-' + p[0]);

// Produtos no formato do cadastro local (o painel lê daqui na demonstração, nunca do IndexedDB).
function rawProducts() {
  return PRODUCTS.map(([id, nome, categoria, preco, estoque, art, color]) => ({
    id: 'demo-' + id, nome, categoria, preco, custo: 0, ativo: true, itemKind: 'product', spaceAccessMode: 'all_spaces',
    controlaEstoque: estoque !== null, ...(estoque === null ? { semControleEstoque: true } : { estoqueAtual: estoque }),
    descricao: 'Produto da loja de demonstração.', ...(art ? { demoImage: picture(categoria, art, color) } : {}),
  }));
}
export const SETTINGS = Object.freeze({
  publicName: DEMO.name, contactPhone: DEMO.phone, welcomeText: 'Doces feitos à mão para festas e para o dia a dia.',
  primaryColor: '#c2416b', secondaryColor: '#3b1f2b', address: 'Rua Exemplo, 100 · Centro', openingHours: 'Terça a sábado, das 9h às 18h',
  pickupEnabled: true, deliveryEnabled: true, deliveryInstructions: 'Entregas no bairro com taxa combinada pelo WhatsApp.', paymentMethods: ['pix', 'dinheiro', 'cartao'],
});

// Monta a resposta que o painel receberia do servidor, só com dados da demonstração.
// stage 'new': loja ainda não criada (capítulos 1 e 2). stage 'store': loja criada e publicada, com o layout pronto.
export function demoStore({ M, businessId, spaceId, stage = 'store', layout = null }) {
  const raw = rawProducts(), local = { products: new Map(raw.map(p => [p.id, p])), variants: [] };
  const products = raw.map(p => ({ ...M.product(p), productImage: p.demoImage || '' }));
  const all = ids(), featured = new Set(PRODUCTS.filter(p => p[7]).map(p => 'demo-' + p[0]));
  const store = stage === 'new' ? null : {
    id: 'demo-store', kind: 'space_store', schemaVersion: 2, businessId, spaceId, publicToken: 'demo-token', slug: DEMO.slug, revision: 3, workspaceGeneration: 0, v2Enabled: true,
    catalogSettings: M.settings(SETTINGS),
    presentation: { products: Object.fromEntries(all.map((id, i) => [id, { order: i + 1, ...(featured.has(id) ? { featured: true } : {}) }])), categories: [], banners: [], ...(layout ? { storefrontLayout: layout } : {}) },
    selectedProductIds: all, publishedProductIds: all, published: true, checkoutEnabled: false, activation: { confirmedAt: '2026-01-01T12:00:00.000Z' },
  };
  return {
    url: DEMO.url, spaceName: DEMO.name, brand: {}, local, stage,
    data: {
      storefrontLayoutVersion: 2, owner: true, phase: 2, store, products, orders: [], checkoutEnabled: false,
      pilot: { storefront: true, bannerEditor: true, templates: true, storefront2: true, consumerAccess: false, onlineLoyalty: false },
      orderReception: { enabled: false, canEnable: true, reason: 'paused' },
    },
  };
}

// Pedidos fictícios, só para leitura no capítulo de pedidos.
export const ORDERS = Object.freeze([
  { code: '1042', who: 'Marina Exemplo', when: 'Hoje, 10:42', mode: 'Retirada', status: 'Novo', items: [['Caixa com 12 docinhos', 1, 38], ['Brigadeiro tradicional', 10, 3.5]] },
  { code: '1041', who: 'Paulo Exemplo', when: 'Hoje, 09:15', mode: 'Entrega', status: 'Confirmado', items: [['Bolo de cenoura com cobertura de chocolate', 1, 45]] },
  { code: '1039', who: 'Clara Exemplo', when: 'Ontem, 17:30', mode: 'Retirada', status: 'Entregue', items: [['Torta de limão', 1, 60], ['Café coado', 2, 6]] },
]);
