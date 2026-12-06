/* Protótipo "Vitrine" V3 — loja online VECONI. Mesma estrutura para qualquer loja; banners do módulo js/loja/storefront-banners.js. Dados e fotos fictícios. */
'use strict';
(() => {
  const IMG = (id, w = 640, h = w) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&h=${h}&q=70`;
  const brl = n => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const pts = n => `${n.toLocaleString('pt-BR')} pts`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const I = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.4-3.7 4.2-5.5 7.5-5.5s6.1 1.8 7.5 5.5"/></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 8h14l-1.1 12.1H6.1L5 8Z"/><path d="M9 10V6.5a3 3 0 0 1 6 0V10"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-7 7 7 7"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    coin: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.2" fill="currentColor" opacity=".22"/><circle cx="8" cy="8" r="4.3" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    store: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5c0 1.4 1.1 2.5 2.7 2.5s2.6-1.1 2.6-2.5c0 1.4 1.1 2.5 2.7 2.5s2.7-1.1 2.7-2.5c0 1.4 1 2.5 2.6 2.5S20 10.9 20 9.5"/><path d="M5.5 12v8h13v-8M10 20v-5h4v5"/></svg>',
    truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 6h11v10H3zM14 9.5h4l3 3.2V16h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17.5" cy="17.5" r="1.8"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 17.5h2"/></svg>',
    laptop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="4.5" y="5" width="15" height="10" rx="1.5"/><path d="M2.5 18.5h19"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    wa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 20l1.2-3.6A8.2 8.2 0 1 1 8 19.1L4 20Z"/><path d="M9.2 8.6c.2-.5.6-.5.9-.5l.6.1 1 2.1-.6.9c.5 1 1.3 1.8 2.3 2.3l.9-.6 2.1 1-.1.6c-.2.6-.9 1.2-1.6 1.2-2.9-.2-5.6-2.9-5.8-5.8 0-.5.1-.9.3-1.3Z"/></svg>',
    sort: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M7 12h10M10 17h4"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>',
    gift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3 9h18M12 9v11M12 9S10.5 4.5 8 5s-1 4 4 4c5 0 6.5-3.5 4-4s-4 4-4 4"/></svg>',
  };

  // [id, nome, categoria, preço, preço antigo, pontos, estoque, novo, foto, opções]
  const STORES = {
    cosmeticos: {
      name: 'Lume Beleza', seg: 'Cosméticos', accent: '#9c3d5a', tint: '#f8eef1', deep: '#3a1b26',
      welcome: 'Skincare, maquiagem e perfumes escolhidos a dedo, com entrega no bairro.', hours: 'Seg a sáb, 9h às 19h', area: 'Entrega em Pinheiros e região', address: 'Rua das Acácias, 120 (fictício)',
      cover: '1770048792339-d8f8d8d2dbeb', feature: 'p1', cats: ['Skincare', 'Maquiagem', 'Corpo', 'Kits'],
      items: [
        ['p1', 'Sérum facial vitamina C 30 ml', 'Skincare', 89.9, 0, 1200, 14, 0, '1781346325200-61cef7b29d76'],
        ['p2', 'Óleo facial de rosa mosqueta 30 ml', 'Skincare', 64.9, 79.9, 900, 9, 0, '1781344116880-029945a42b75'],
        ['p3', 'Creme hidratante facial 50 g', 'Skincare', 72, 0, 1000, 11, 1, '1763503839418-2b45c3d7a3c3'],
        ['p4', 'Batom matte, três tons', 'Maquiagem', 39.9, 0, 550, 30, 0, '1773372238338-f26460145162', { label: 'Tom', values: ['Rosa queimado', 'Terracota', 'Nude'] }],
        ['p5', 'Batom cremoso vermelho clássico', 'Maquiagem', 34.9, 42.9, 0, 18, 0, '1625093742435-6fa192b6fb10'],
        ['p6', 'Kit de pincéis para maquiagem, 8 peças', 'Maquiagem', 119.9, 0, 1600, 6, 1, '1596462502278-27bfdc403348'],
        ['p7', 'Kit skincare completo, 5 itens', 'Kits', 229.9, 0, 2200, 7, 1, '1785581778868-79100f7fe56c'],
        ['p8', 'Tônico facial calmante 120 ml', 'Skincare', 49.9, 0, 0, 2, 0, '1597931752949-98c74b5b159f'],
        ['p9', 'Loção corporal hidratante 200 ml', 'Corpo', 45.9, 0, 650, 20, 0, '1623143445418-40c192fa3d11'],
        ['p10', 'Creme nutritivo noturno 50 g', 'Skincare', 84.9, 0, 0, 8, 1, '1772191530787-b9546da02fbc'],
        ['p11', 'Necessaire com 4 itens de cuidado', 'Kits', 99.9, 129.9, 1400, 5, 0, '1583209814683-c023dd293cc6'],
        ['p12', 'Sérum hidratante com ácido hialurônico', 'Skincare', 69.9, 0, 950, 0, 0, '1576426863848-c21f53c60b19'],
      ],
    },
    roupas: {
      name: 'Casa Linho', seg: 'Roupas', accent: '#2e4a3f', tint: '#eef2ef', deep: '#18261f',
      welcome: 'Básicos de algodão e linho para o dia a dia, feitos em pequenos lotes.', hours: 'Seg a sex, 10h às 18h', area: 'Envio para todo o bairro', address: 'Av. Central, 455 (fictício)',
      cover: '1490481651871-ab68de25d43d', feature: 'p5', cats: ['Camisetas', 'Camisas', 'Jaquetas', 'Calças'],
      items: [
        ['p1', 'Camiseta básica de algodão branca', 'Camisetas', 59.9, 0, 800, 22, 0, '1651761179569-4ba2aa054997', { label: 'Tamanho', values: ['P', 'M', 'G', 'GG'] }],
        ['p2', 'Kit 2 camisetas de algodão orgânico', 'Camisetas', 109.9, 129.9, 1500, 10, 1, '1759572095384-1a7e646d0d4f', { label: 'Tamanho', values: ['P', 'M', 'G', 'GG'] }],
        ['p3', 'Camiseta verde-sálvia', 'Camisetas', 64.9, 0, 900, 12, 0, '1759572095329-1dcf9522762b', { label: 'Tamanho', values: ['P', 'M', 'G'] }],
        ['p4', 'Camiseta colorida, seis cores', 'Camisetas', 49.9, 0, 0, 40, 0, '1562157873-818bc0726f68'],
        ['p5', 'Jaqueta bomber caramelo', 'Jaquetas', 249.9, 0, 3500, 4, 1, '1591047139829-d91aecb6caea', { label: 'Tamanho', values: ['P', 'M', 'G'] }],
        ['p6', 'Calça jeans reta azul-escura', 'Calças', 189.9, 229.9, 0, 6, 0, '1714143164072-7646ef5cb24d', { label: 'Tamanho', values: ['36', '38', '40', '42', '44'] }],
        ['p7', 'Camisa de linho listrada', 'Camisas', 219.9, 0, 3300, 3, 0, '1713881842156-3d9ef36418cc'],
        ['p8', 'Camiseta cinza estonada', 'Camisetas', 69.9, 0, 950, 15, 1, '1564584217132-2271feaeb3c5'],
      ],
    },
    papelaria: {
      name: 'Traço Papelaria', seg: 'Papelaria', accent: '#2c55c9', tint: '#edf1fc', deep: '#13234f',
      welcome: 'Cadernos, canetas e cores para estudar, trabalhar e presentear.', hours: 'Seg a sáb, 8h às 18h', area: 'Retirada na loja ou entrega no centro', address: 'Rua do Comércio, 88 (fictício)',
      cover: '1531346878377-a5be20888e57', feature: 'p6', cats: ['Cadernos', 'Escrita', 'Lápis e cores'],
      items: [
        ['p1', 'Caderno espiral pontilhado A5', 'Cadernos', 34.9, 0, 500, 25, 0, '1623697899811-f2403f50685e'],
        ['p2', 'Caderno capa dura rosa', 'Cadernos', 42.9, 0, 600, 14, 1, '1647559709189-a257be60e147'],
        ['p3', 'Caderno capa azul, 96 folhas', 'Cadernos', 39.9, 46.9, 0, 18, 0, '1647559709298-c0e3dcb47092'],
        ['p4', 'Caderno sem pauta com caneta', 'Escrita', 29.9, 0, 420, 30, 0, '1591195852468-03a01d1375d6'],
        ['p5', 'Canetas pretas, kit com 10', 'Escrita', 24.9, 0, 350, 50, 0, '1605641987825-c1664626d79f'],
        ['p6', 'Lápis de cor, 24 cores', 'Lápis e cores', 54.9, 0, 750, 12, 1, '1609881532802-493ca789f868'],
        ['p7', 'Lápis grafite HB, 12 unidades', 'Lápis e cores', 18.9, 22.9, 0, 60, 0, '1698365902200-360ea4eea247'],
        ['p8', 'Kit caderno e caneta para presente', 'Cadernos', 59.9, 0, 850, 8, 0, '1501618669935-18b6ecb13d6d'],
      ],
    },
    alimentacao: {
      name: 'Doceria Aurora', seg: 'Alimentação', accent: '#b23a5e', tint: '#fbeff2', deep: '#3a1622',
      welcome: 'Bolos e doces feitos no dia, para a mesa de casa e para as festas.', hours: 'Ter a sáb, 9h às 19h', area: 'Entrega no bairro em até 2 horas', address: 'Rua Fictícia, 100',
      cover: '1558961363-fa8fdf82db35', feature: 'p2', cats: ['Bolos', 'Doces', 'Café'],
      items: [
        ['p1', 'Fatia de bolo de morango', 'Bolos', 16.9, 0, 250, 12, 0, '1551879400-111a9087cd86'],
        ['p2', 'Bolo de festa rosa, 1 kg', 'Bolos', 129.9, 0, 1800, 3, 1, '1621303837174-89787a7d4729'],
        ['p3', 'Bolo em camadas de baunilha', 'Bolos', 89.9, 0, 0, 4, 0, '1571115177098-24ec42ed204d'],
        ['p4', 'Fatia de bolo com frutas vermelhas', 'Bolos', 18.9, 0, 280, 10, 1, '1778447964490-8e52582f081c'],
        ['p5', 'Cupcakes de chocolate, 4 unidades', 'Doces', 32, 38, 450, 9, 0, '1630953899906-d16511a72558'],
        ['p6', 'Cookies com gotas de chocolate, 6 unidades', 'Doces', 24.9, 0, 350, 20, 0, '1499636136210-6f4ee915583e'],
        ['p7', 'Bolinho de chocolate com cobertura', 'Doces', 14.9, 17.9, 0, 2, 0, '1630953899650-0ee223bb29d6'],
        ['p8', 'Café com fatia de bolo', 'Café', 22, 0, 300, 15, 0, '1643064207161-bca640dfde4c'],
      ],
    },
    acessorios: {
      name: 'Órbita Acessórios', seg: 'Acessórios', accent: '#8b5e34', tint: '#f4eee8', deep: '#221b15',
      welcome: 'Bolsas, relógios, óculos e joias para completar o visual.', hours: 'Seg a sáb, 10h às 20h', area: 'Retirada no shopping ou entrega', address: 'Shopping Fictício, loja 12',
      cover: '1764181106586-1ca290a3a395', feature: 'p1', cats: ['Bolsas', 'Óculos', 'Joias'],
      items: [
        ['p1', 'Bolsa de couro cinza com fivelas', 'Bolsas', 289.9, 0, 4000, 4, 1, '1605733513597-a8f8341084e6'],
        ['p2', 'Bolsa preta estruturada', 'Bolsas', 249.9, 299.9, 0, 6, 0, '1705909237050-7a7625b47fac'],
        ['p3', 'Bolsa caramelo transversal', 'Bolsas', 219.9, 0, 3000, 5, 0, '1691480150204-66dd1eb77391'],
        ['p4', 'Par de mini argolas douradas', 'Joias', 119.9, 0, 1700, 7, 0, '1608508644127-ba99d7732fee'],
        ['p5', 'Óculos de sol tartaruga', 'Óculos', 179.9, 0, 0, 3, 0, '1785672021160-29cccd65500d'],
        ['p6', 'Óculos de sol redondo dourado', 'Óculos', 149.9, 0, 2100, 9, 1, '1511499767150-a48a237f0083'],
        ['p7', 'Óculos de sol preto', 'Óculos', 129.9, 159.9, 1800, 11, 0, '1584036553516-bf83210aa16c'],
        ['p8', 'Argolas douradas grandes', 'Joias', 89.9, 0, 1150, 14, 0, '1617038220319-276d3cfab638'],
        ['p9', 'Brincos de concha dourados', 'Joias', 69.9, 0, 950, 10, 1, '1778182553300-7593326ca29d'],
      ],
    },
    variedades: {
      name: 'Bazar Miúdo', seg: 'Variedades', accent: '#0e7469', tint: '#e8f3f1', deep: '#0d2b28',
      welcome: 'Casa, plantas e presentes pequenos com preço de bairro.', hours: 'Todos os dias, 9h às 21h', area: 'Entrega na vizinhança', address: 'Praça da Matriz, 7 (fictício)',
      cover: '1463320898484-cdee8141c787', feature: 'p1', cats: ['Casa', 'Plantas', 'Cozinha'],
      items: [
        ['p1', 'Vela aromática em pote de vidro', 'Casa', 49.9, 0, 700, 16, 1, '1612293905607-b003de9e54fb'],
        ['p2', 'Vela artesanal texturizada', 'Casa', 39.9, 0, 0, 12, 0, '1758077223826-74f8ec22ebfd'],
        ['p3', 'Caneca de cerâmica branca', 'Cozinha', 34.9, 0, 500, 24, 0, '1616241673111-508b4662c707'],
        ['p4', 'Xícara de cerâmica verde', 'Cozinha', 42.9, 49.9, 600, 9, 1, '1782351076283-73aa35f76058'],
        ['p5', 'Babosa em vaso branco', 'Plantas', 39.9, 0, 0, 7, 0, '1509423350716-97f9360b4e09'],
        ['p6', 'Suculenta em vaso de cerâmica', 'Plantas', 29.9, 0, 420, 18, 0, '1485955900006-10f4d324d411'],
        ['p7', 'Par de vasos de cerâmica', 'Casa', 79.9, 94.9, 1100, 5, 0, '1765261221630-70f10fc301fa'],
        ['p8', 'Cacto em vaso de barro', 'Plantas', 24.9, 0, 350, 20, 1, '1459411552884-841db9b3cc2a'],
      ],
    },
  };
  for (const st of Object.values(STORES)) {
    st.products = st.items.map(([id, name, cat, price, compare, ptsPrice, stock, isNew, img, option]) => ({ id, name, cat, price, compare, pts: ptsPrice, stock, isNew: !!isNew, img, option }));
    st.initial = st.name.trim()[0];
  }
  /* ---------- Banners (layout V2) ---------- */
  const B = window.StoreBanners;
  const nm = (seg, id) => STORES[seg].items.find(i => i[0] === id)[1];
  const prodImg = id => ({ source: 'product', productId: id });
  const photo = (id, x = 50, y = 50) => ({ source: 'upload', url: IMG(id, 1800, 800), focus: { x, y } });
  const pal = (seg, id) => { const p = B.palettes(STORES[seg].accent).find(x => x.id === id); return { bg: p.bg, fg: p.fg }; };
  const LAYOUTS = {
    cosmeticos: [
      { id: 'cos1', model: 'split', kicker: 'Novidade', title: 'Sérum vitamina C para usar todo dia', text: 'Textura leve, absorve rápido e não pesa na pele.', button: 'Conhecer', target: { type: 'product', id: 'p1' }, images: [prodImg('p1')], colors: pal('cosmeticos', 'claro') },
      { id: 'cos2', model: 'promo', kicker: 'Até 25% off', title: 'Semana do autocuidado', button: 'Ver ofertas', target: { type: 'offers' }, images: [prodImg('p2'), prodImg('p11')], colors: pal('cosmeticos', 'marca') },
      { id: 'cos3', model: 'loyalty', title: 'Seus pontos viram produtos', button: 'Ver resgatáveis', target: { type: 'loyalty' } },
      { id: 'cos4', model: 'spotlight', kicker: 'Entrega no bairro', title: 'Pedido feito até 14h chega hoje', button: 'Ver catálogo', target: { type: 'catalog' }, images: [photo('1770048792339-d8f8d8d2dbeb')], colors: pal('cosmeticos', 'escuro') },
    ],
    roupas: [
      { id: 'rou1', model: 'spotlight', kicker: 'Nova coleção', title: 'Linho e algodão para o calor', text: 'Peças leves, feitas em pequenos lotes.', button: 'Ver coleção', target: { type: 'category', id: 'Camisas' }, images: [photo('1490481651871-ab68de25d43d', 50, 35)], colors: pal('roupas', 'escuro'), options: { align: 'bottom' } },
      { id: 'rou2', model: 'promo', kicker: 'Leve 2', title: 'Básicos com desconto', button: 'Ver ofertas', target: { type: 'offers' }, images: [prodImg('p2'), prodImg('p6')], colors: pal('roupas', 'claro') },
      { id: 'rou3', model: 'split', kicker: 'Mais vendida', title: nm('roupas', 'p5'), button: 'Ver peça', target: { type: 'product', id: 'p5' }, images: [prodImg('p5')], colors: pal('roupas', 'neutro'), options: { side: 'start', frame: 'card' } },
    ],
    papelaria: [
      { id: 'pap1', model: 'promo', kicker: 'Volta às aulas', title: 'Lista escolar com até 20% off', button: 'Ver ofertas', target: { type: 'offers' }, images: [prodImg('p3'), prodImg('p7')], colors: pal('papelaria', 'marca') },
      { id: 'pap2', model: 'split', kicker: 'Chegou', title: nm('papelaria', 'p6'), text: 'Para planejar o ano inteiro.', button: 'Ver produto', target: { type: 'product', id: 'p6' }, images: [prodImg('p6')], colors: pal('papelaria', 'claro'), options: { frame: 'card' } },
      { id: 'pap3', model: 'loyalty', title: 'Junte pontos a cada compra', button: 'Ver resgatáveis', target: { type: 'loyalty' } },
    ],
    alimentacao: [
      { id: 'ali1', model: 'spotlight', kicker: 'Pedidos até 20/12', title: 'Encomendas de fim de ano', text: 'Bolos e doces por encomenda, com retirada na loja.', button: 'Encomendar', target: { type: 'category', id: 'Bolos' }, images: [photo('1558961363-fa8fdf82db35')], colors: pal('alimentacao', 'escuro') },
      { id: 'ali2', model: 'loyalty', title: 'Seus pontos viram doces', button: 'Ver resgatáveis', target: { type: 'loyalty' } },
      { id: 'ali3', model: 'split', kicker: 'Da vitrine', title: nm('alimentacao', 'p2'), button: 'Pedir agora', target: { type: 'product', id: 'p2' }, images: [prodImg('p2')], colors: pal('alimentacao', 'neutro') },
    ],
    acessorios: [
      { id: 'ace1', model: 'art', title: 'Black Friday: até 40% off em óculos e bolsas', target: { type: 'offers' }, images: [window.ARTE_EXEMPLO ? { source: 'upload', url: window.ARTE_EXEMPLO } : photo('1764181106586-1ca290a3a395')] },
      { id: 'ace2', model: 'split', kicker: 'Presentes', title: 'Presentes que brilham', text: 'Peças escolhidas para dar de presente.', button: 'Ver joias', target: { type: 'category', id: 'Joias' }, images: [prodImg('p1')], colors: pal('acessorios', 'claro') },
      { id: 'ace3', model: 'promo', kicker: 'Só esta semana', title: 'Bolsas e óculos em oferta', button: 'Ver ofertas', target: { type: 'offers' }, images: [prodImg('p2'), prodImg('p7')], colors: pal('acessorios', 'marca') },
    ],
    variedades: [
      { id: 'var1', model: 'spotlight', kicker: 'Sábado, 13/12, das 9h às 13h', title: 'Feira de plantas na loja', button: 'Ver plantas', target: { type: 'category', id: 'Plantas' }, images: [photo('1463320898484-cdee8141c787')], colors: pal('variedades', 'escuro'), options: { align: 'center' } },
      { id: 'var2', model: 'promo', kicker: 'Até 20% off', title: 'Cerâmicas da semana', button: 'Ver ofertas', target: { type: 'offers' }, images: [prodImg('p4'), prodImg('p7')], colors: pal('variedades', 'claro') },
      { id: 'var3', model: 'split', kicker: 'Novidade', title: nm('variedades', 'p8'), button: 'Ver produto', target: { type: 'product', id: 'p8' }, images: [prodImg('p8')], colors: pal('variedades', 'neutro'), options: { side: 'start', frame: 'card' } },
    ],
  };
  const CUSTOMER = { name: 'Ana Ribeiro', first: 'Ana', phone: '(11) 9••••-4821', balance: 1240, pending: 120 };

  const P = new URLSearchParams(location.search);
  const S = {
    seg: STORES[P.get('seg')] ? P.get('seg') : 'cosmeticos',
    loyalty: P.get('pontos') !== '0',
    logged: P.get('login') !== '0',
    clean: P.get('limpo') === '1',
    cat: 'Tudo', q: '', searchOpen: false,
    filter: P.get('filtro') || '',
    payWith: P.get('pagar') === 'pontos' ? 'pontos' : 'reais',
    deliver: 'retirar', payMethod: 'pix',
    option: {}, qty: 1, linkMade: P.get('link') === '1', showPass: false,
    cart: [], draft: null, embed: P.get('embed') === '1',
  };
  if (S.embed) S.clean = true;
  try { const saved = !S.embed && JSON.parse(localStorage.getItem('vitrine-v3:' + S.seg) || 'null'); if (saved) S.draft = saved; } catch {}
  const draftFor = seg => S.draft && S.draft.seg === seg ? S.draft : null;
  const store = () => ({ ...STORES[S.seg], ...(draftFor(S.seg)?.brand || {}) });
  const prod = id => store().products.find(p => p.id === id);
  function resetCart() {
    const st = store(), mode = P.get('sacola');
    if (mode === 'vazia') S.cart = [];
    else if (mode === 'pontos') S.cart = [{ id: affordable(st)[0]?.id || 'p1', qty: 1 }];
    else S.cart = [{ id: st.feature, qty: 1 }, { id: st.products.find(p => p.id !== st.feature && p.stock > 0 && p.option)?.id || 'p2', qty: 1 }];
    S.cart.forEach(l => { const p = prod(l.id); if (p?.option) l.option = p.option.values[0]; });
  }
  const affordable = st => st.products.filter(p => p.pts && p.pts <= CUSTOMER.balance && p.stock > 0).sort((a, b) => b.pts - a.pts);
  const lines = () => S.cart.map(l => ({ ...l, p: prod(l.id) })).filter(l => l.p);
  const cartCount = () => S.cart.reduce((a, l) => a + l.qty, 0);
  const cartTotal = () => lines().reduce((a, l) => a + l.p.price * l.qty, 0);

  function ptsState() {
    const ls = lines(), total = ls.reduce((a, l) => a + (l.p.pts || 0) * l.qty, 0);
    if (!S.loyalty || !ls.length) return { show: false, total };
    const missing = ls.filter(l => !l.p.pts);
    if (missing.length) return { show: true, ok: false, total, why: `${missing.length === 1 ? `"${missing[0].p.name}" não tem` : `${missing.length} itens não têm`} preço em pontos. Para resgatar, deixe na sacola só itens com pontos.` };
    if (!S.logged) return { show: true, ok: false, total, login: true, why: 'Entre na sua conta para usar seus pontos.' };
    if (total > CUSTOMER.balance) return { show: true, ok: false, total, why: `Este resgate custa ${pts(total)}. Faltam ${pts(total - CUSTOMER.balance)} no seu saldo.` };
    return { show: true, ok: true, total };
  }

  /* ---------- Banners ---------- */
  function frameImg(p, w = 520) { return `<img src="${IMG(p.img, w)}" alt="${esc(p.name)}" loading="lazy">`; }
  function bctx() {
    const st = store();
    return { products: st.products.map(p => ({ ...p, category: p.cat, image: w => IMG(p.img, w, w) })), categories: st.cats, loyalty: S.loyalty,
      customer: S.loyalty && S.logged ? CUSTOMER : null, preview: true, money: brl, points: pts,
      href: t => t.type === 'product' ? '#/produto/' + t.id : t.type === 'category' ? '#/?cat=' + encodeURIComponent(t.id) : t.type === 'offers' ? '#/?filtro=ofertas' : t.type === 'loyalty' ? '#/?filtro=resgataveis' : t.type === 'link' ? t.url : '#/' };
  }
  const currentLayout = () => draftFor(S.seg)?.layout || { version: 2, banners: LAYOUTS[S.seg] };

  /* ---------- Partes comuns ---------- */
  const coinPts = (n, cls = 'card-pts') => `<span class="${cls}">${I.coin}<em>ou</em> ${pts(n)}</span>`;
  function demoStrip() {
    if (S.clean) return '';
    const opt = (v, l, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`;
    const screens = [['#/', 'Início'], ['#/produto/' + store().feature, 'Produto'], ['#/sacola', 'Sacola'], ['#/checkout', 'Finalizar'], ['#/conta/pontos', 'Minha conta'], ['#/entrar', 'Entrar'], ['#/ativar', 'Primeiro acesso'], ['#/esqueci', 'Esqueci a senha'], ['#/lojista', 'Painel do lojista']];
    return `<div class="demo"><div class="wrap"><b>Protótipo, dados fictícios</b>
      <label>Loja de exemplo <select data-demo="seg">${Object.entries(STORES).map(([k, v]) => opt(k, v.seg, S.seg)).join('')}</select></label>
      <label>Fidelidade <select data-demo="loyalty">${opt('1', 'Ligada', S.loyalty ? '1' : '0')}${opt('0', 'Desligada', S.loyalty ? '1' : '0')}</select></label>
      <label>Cliente <select data-demo="logged">${opt('1', 'Conectada', S.logged ? '1' : '0')}${opt('0', 'Visitante', S.logged ? '1' : '0')}</select></label>
      <label>Tela <select data-demo="screen">${screens.map(([h, l]) => opt(h, l, location.hash || '#/')).join('')}</select></label>
      <a class="link" style="color:#fff" href="editor.html?seg=${S.seg}">Editar banners</a></div></div>`;
  }
  function header(opts = {}) {
    const st = store(), n = cartCount(), logged = S.logged && !opts.guest;
    const ptsChip = S.loyalty && logged ? `<a class="pts-chip" href="#/conta/pontos" aria-label="Seus pontos">${I.coin}${CUSTOMER.balance.toLocaleString('pt-BR')} pts</a>` : '';
    const acct = logged ? `<a class="top-login" href="#/conta/pontos">${I.user}${CUSTOMER.first}</a>` : `<a class="top-login" href="#/entrar">${I.user}Entrar</a>`;
    const cats = ['Tudo', ...st.cats].map(c => `<a href="#/" data-act="cat" data-cat="${esc(c)}"${S.cat === c ? ' aria-current="page"' : ''}>${esc(c)}</a>`).join('');
    return `<header class="top"><div class="wrap">
      <div class="top-row">
        <a class="brand" href="#/"><span class="logo">${esc(st.initial)}</span><span class="brand-name">${esc(st.name)}</span></a>
        <label class="top-search"><span class="sr">Buscar</span>${I.search}<input class="input" data-act="q" placeholder="Buscar em ${esc(st.name)}" value="${esc(S.q)}"></label>
        <button class="icon-btn m-only" data-act="search" aria-label="Buscar">${I.search}</button>
        ${ptsChip}
        ${S.loyalty && logged ? '' : `<a class="icon-btn m-only" href="#/entrar" aria-label="Entrar">${I.user}</a>`}
        ${acct}
        <a class="icon-btn" href="#/sacola" aria-label="Sacola">${I.bag}<span class="badge"${n ? '' : ' hidden'}>${n}</span></a>
      </div>
      ${opts.noCats ? '' : S.searchOpen ? `<div class="searchrow m-only"><input class="input" data-act="q" placeholder="Buscar produtos" value="${esc(S.q)}" autofocus><button class="icon-btn" data-act="search" aria-label="Fechar busca">${I.close}</button></div>` : `<nav class="cats" aria-label="Categorias">${cats}</nav>`}
    </div></header>`;
  }
  function bagbar() {
    const n = cartCount();
    if (!n) return '';
    return `<a class="bagbar" href="#/sacola"><span class="t"><b>${brl(cartTotal())}</b><small>${n} ${n === 1 ? 'item' : 'itens'} na sacola</small></span><span class="go">Ver sacola</span></a>`;
  }
  function footer() {
    const st = store();
    return `<footer class="wrap"><div class="foot"><h2>${esc(st.name)}</h2><div class="foot-grid">
      <div><b>Sobre a loja</b>${esc(st.welcome)}</div><div><b>Horário</b>${esc(st.hours)}</div>
      <div><b>Retirada</b>${esc(st.address)}</div><div><b>Entrega</b>${esc(st.area)}</div></div>
      <small>Loja online feita com VECONI. Protótipo com dados e fotos fictícios.</small></div></footer>`;
  }
  function card(p) {
    const sold = p.stock <= 0, off = p.compare > p.price ? Math.round((1 - p.price / p.compare) * 100) : 0;
    const tag = sold ? '<span class="tag">Esgotado</span>' : off ? `<span class="tag tag-off">-${off}%</span>` : p.isNew ? '<span class="tag">Novo</span>' : p.stock <= 2 ? `<span class="tag tag-last">Últimas ${p.stock}</span>` : '';
    let gap = '';
    if (S.loyalty && S.logged && p.pts && !sold && (S.filter === 'resgataveis' || S.filter === 'alcanco')) {
      gap = p.pts <= CUSTOMER.balance ? '<span class="card-gap ok">Dá para resgatar</span>' : `<span class="card-gap">Faltam ${pts(p.pts - CUSTOMER.balance)}</span>`;
    }
    return `<article class="card${sold ? ' sold' : ''}">
      <div class="card-top"><a class="card-media" href="#/produto/${p.id}">${frameImg(p, 480)}${tag}</a>
      ${sold ? '' : `<button class="quick" data-act="quick" data-id="${p.id}" aria-label="Adicionar ${esc(p.name)} à sacola">${I.plus}</button>`}</div>
      <a class="card-name" href="#/produto/${p.id}">${esc(p.name)}</a>
      <span class="price">${brl(p.price)}${off ? `<s>${brl(p.compare)}</s>` : ''}</span>
      ${S.loyalty && p.pts ? coinPts(p.pts) : ''}${gap}</article>`;
  }

  /* ---------- Telas ---------- */
  function home() {
    const st = store();
    let list = st.products.filter(p => (S.cat === 'Tudo' || p.cat === S.cat) && (!S.q || p.name.toLowerCase().includes(S.q.toLowerCase())));
    if (S.loyalty && S.filter === 'resgataveis') list = list.filter(p => p.pts);
    if (S.loyalty && S.filter === 'alcanco') list = list.filter(p => p.pts && p.pts <= CUSTOMER.balance);
    if (S.filter === 'ofertas') list = list.filter(p => p.compare > p.price);
    else if (S.filter) list = [...list].sort((a, b) => (a.pts || 1e9) - (b.pts || 1e9));
    const railHtml = B.rail(currentLayout(), bctx());
    const showBanners = S.cat === 'Tudo' && !S.q && !S.filter;
    const chips = S.filter ? `<button class="chip" data-act="clear">${I.close}Limpar</button>` : S.loyalty ? `<button class="chip" data-act="filter" data-f="resgataveis" aria-pressed="false">${I.coin}Resgatáveis</button>` : '';
    const nAll = st.products.filter(p => p.pts).length, nFit = st.products.filter(p => p.pts && p.pts <= CUSTOMER.balance && p.stock > 0).length;
    const sub = S.loyalty && S.filter && S.filter !== 'ofertas' && S.logged ? `<div class="subchips"><button class="chip chip-ink" data-act="filter" data-f="resgataveis" aria-pressed="${S.filter === 'resgataveis'}">Todos com pontos (${nAll})</button><button class="chip chip-ink" data-act="filter" data-f="alcanco" aria-pressed="${S.filter === 'alcanco'}">Cabem no meu saldo (${nFit})</button></div>` : '';
    const title = S.filter === 'ofertas' ? 'Ofertas' : S.filter ? 'Resgatáveis' : S.q ? `Busca: ${esc(S.q)}` : esc(S.cat);
    return `${header()}<main>
      ${showBanners && railHtml ? `<div class="wrap sb-wrap" data-hero>${railHtml}</div>` : ''}
      <section class="wrap"><div class="listbar"><h1>${title} <span>${list.length} ${list.length === 1 ? 'produto' : 'produtos'}</span></h1>${chips}<button class="chip" aria-label="Ordenar">${I.sort}<span class="d-only">Ordenar</span></button></div>${sub}
      ${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : `<div class="empty"><b>Nenhum produto encontrado</b><span>Tente outra categoria ou limpe a busca.</span><button class="btn btn-line" data-act="clear">Ver todos os produtos</button></div>`}
      </section></main>${footer()}${bagbar()}`;
  }

  function ptsBox(p) {
    if (!S.loyalty || !p.pts) return '';
    if (!S.logged) return `<div class="pts-box"><div class="pts-head">${I.coin}ou ${pts(p.pts)}</div><p>Clientes da loja podem trocar pontos por este produto. <a class="link" href="#/entrar">Entre para ver seu saldo</a>.</p></div>`;
    const ok = p.pts <= CUSTOMER.balance, pct = Math.min(100, Math.round(CUSTOMER.balance / p.pts * 100));
    return `<div class="pts-box"><div class="pts-head">${I.coin}ou ${pts(p.pts)}</div>
      ${ok ? `<p>Seus ${pts(CUSTOMER.balance)} cobrem este produto. Depois do resgate, sobram ${pts(CUSTOMER.balance - p.pts)}.</p>`
      : `<div class="meter" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div><p>Você tem ${pts(CUSTOMER.balance)}. Faltam <b>${pts(p.pts - CUSTOMER.balance)}</b> para resgatar.</p>`}</div>`;
  }
  function pdp(id) {
    const st = store(), p = prod(id) || st.products[0];
    const off = p.compare > p.price ? Math.round((1 - p.price / p.compare) * 100) : 0;
    const chosen = S.option[p.id] || p.option?.values[0];
    const canRedeem = S.loyalty && S.logged && p.pts && p.pts <= CUSTOMER.balance && p.stock > 0;
    const related = st.products.filter(x => x.id !== p.id && x.cat === p.cat).concat(st.products.filter(x => x.cat !== p.cat)).slice(0, 4);
    return `${header({ noCats: true })}<main class="wrap">
      <nav class="crumb"><a href="#/">Início</a><span>/</span><a href="#/">${esc(p.cat)}</a></nav>
      <div class="pdp"><div class="pdp-media">${frameImg(p, 1000)}<a class="icon-btn pdp-back" href="#/" aria-label="Voltar">${I.back}</a></div>
      <div class="pdp-info">
        <div><span class="pdp-cat">${esc(p.cat)}</span><h1>${esc(p.name)}</h1></div>
        <div class="pdp-price"><b>${brl(p.price)}</b>${off ? `<s>${brl(p.compare)}</s><span class="save">Economize ${brl(p.compare - p.price)}</span>` : ''}</div>
        ${ptsBox(p)}
        ${p.option ? `<div><div class="opt-label">${esc(p.option.label)}: ${esc(chosen)}</div><div class="opts">${p.option.values.map((v, i) => `<button class="opt" data-act="opt" data-id="${p.id}" data-v="${esc(v)}" aria-pressed="${v === chosen}"${p.option.label === 'Tamanho' && i === p.option.values.length - 1 ? ' disabled' : ''}>${esc(v)}</button>`).join('')}</div></div>` : ''}
        ${p.stock <= 0 ? '<div class="stock low"><i></i>Esgotado no momento</div>' : `<div class="stock${p.stock <= 3 ? ' low' : ''}"><i></i>${p.stock <= 3 ? `Últimas ${p.stock} unidades` : 'Em estoque'}</div>`}
        <div class="buybar">
          ${p.stock > 0 ? `<div class="stepper"><button data-act="qty" data-d="-1" aria-label="Menos">${I.minus}</button><span>${S.qty}</span><button data-act="qty" data-d="1" aria-label="Mais">${I.plus}</button></div>
          <button class="btn btn-primary" data-act="add" data-id="${p.id}">Adicionar à sacola</button>` : '<button class="btn btn-line btn-block" disabled>Avise-me quando chegar</button>'}
        </div>
        ${canRedeem ? `<button class="btn btn-pts btn-block" data-act="redeem" data-id="${p.id}">${I.coin}Resgatar com ${pts(p.pts)}</button>` : ''}
        <p class="desc">Produto fictício usado no protótipo da loja. Aqui aparece a descrição que o lojista cadastrou: composição, medidas, cuidados e o que vem na embalagem.</p>
        <div class="facts"><div>${I.store}<span><b>Retirada na loja, grátis</b>${esc(st.address)}</span></div><div>${I.truck}<span><b>Entrega: R$ 8,00</b>${esc(st.area)}</span></div><div>${I.clock}<span><b>Reserva por 30 minutos</b>Ao enviar o pedido, a loja segura o estoque enquanto confirma.</span></div></div>
      </div></div>
      <section class="related"><h2>Você também pode gostar</h2><div class="grid">${related.map(card).join('')}</div></section></main>${footer()}`;
  }

  function cartDrawer() {
    const ls = lines(), ps = ptsState();
    if (S.payWith === 'pontos' && !ps.ok) S.payWith = 'reais';
    const usePts = S.payWith === 'pontos';
    const body = ls.length ? ls.map(l => `<div class="line">${frameImg(l.p, 160)}<div><div class="line-name">${esc(l.p.name)}</div>${l.option ? `<div class="line-var">${esc(l.p.option.label)}: ${esc(l.option)}</div>` : ''}
        <div class="stepper"><button data-act="cqty" data-id="${l.id}" data-d="-1" aria-label="Menos">${I.minus}</button><span>${l.qty}</span><button data-act="cqty" data-id="${l.id}" data-d="1" aria-label="Mais">${I.plus}</button></div></div>
        <div class="line-price">${usePts ? `<span style="color:var(--pts)">${pts(l.p.pts * l.qty)}</span><small style="color:var(--ink-3);font-weight:450">${brl(l.p.price * l.qty)}</small>` : brl(l.p.price * l.qty)}${!usePts && S.loyalty ? (l.p.pts ? `<small>ou ${pts(l.p.pts * l.qty)}</small>` : '<small style="color:var(--ink-3);font-weight:450">sem pontos</small>') : ''}</div></div>`).join('')
      : `<div class="empty"><b>Sua sacola está vazia</b><span>Os produtos que você adicionar aparecem aqui.</span><a class="btn btn-line" href="#/">Ver produtos</a></div>`;
    const pay = ps.show ? `<div class="paywith"><span class="paywith-label">Pagar com</span><div class="seg" role="group">
        <button data-act="pay" data-v="reais" aria-pressed="${!usePts}">Reais</button>
        <button class="is-pts" data-act="pay" data-v="pontos" aria-pressed="${usePts}"${ps.ok ? '' : ' disabled'}>${I.coin}Pontos</button></div>
        ${ps.ok ? (usePts ? `<div class="hint">O resgate usa só pontos. Não dá para misturar pontos e reais no mesmo pedido.</div>` : '') : `<div class="hint">${esc(ps.why)}${ps.login ? ' <a class="link" href="#/entrar">Entrar</a>' : ''}</div>`}</div>` : '';
    const foot = ls.length ? `<div class="drawer-foot"><div class="sum">${usePts ? `<div><span>Seu saldo</span><span class="num">${pts(CUSTOMER.balance)}</span></div><div class="total pts"><span>Total do resgate</span><span class="num">${pts(ps.total)}</span></div>`
        : `<div><span>Subtotal</span><span class="num">${brl(cartTotal())}</span></div><div class="muted"><span>Entrega</span><span>Calculada na próxima etapa</span></div><div class="total"><span>Total</span><span class="num">${brl(cartTotal())}</span></div>`}</div>
        <a class="btn ${usePts ? 'btn-dark' : 'btn-primary'} btn-block" href="#/checkout">${usePts ? 'Continuar o resgate' : 'Continuar'}</a></div>` : '';
    return `<div class="scrim" data-act="close-cart"></div><aside class="drawer" role="dialog" aria-label="Sacola"><div class="drawer-head"><h2>Sacola${ls.length ? ` (${cartCount()})` : ''}</h2><button class="icon-btn" data-act="close-cart" aria-label="Fechar">${I.close}</button></div>
      <div class="drawer-body">${ls.length ? pay : ''}${body}</div>${foot}</aside>`;
  }

  function checkout() {
    const st = store(), ls = lines(), ps = ptsState();
    if (S.payWith === 'pontos' && !ps.ok) S.payWith = 'reais';
    const usePts = S.payWith === 'pontos', fee = S.deliver === 'entregar' && !usePts ? 8 : 0;
    if (!ls.length) return `${header({ noCats: true })}<main class="wrap"><div class="empty"><b>Sua sacola está vazia</b><a class="btn btn-line" href="#/">Ver produtos</a></div></main>`;
    const radio = (key, val, title, sub, end = '') => `<div class="radio" role="radio" tabindex="0" data-act="radio" data-k="${key}" data-v="${val}" aria-checked="${S[key] === val}"><span class="dot"></span><span><b>${title}</b><span>${sub}</span></span>${end ? `<span class="end">${end}</span>` : ''}</div>`;
    const who = S.logged ? `<div class="who"><span class="avatar">A</span><div style="flex:1"><b>${CUSTOMER.name}</b><div class="muted num" style="font-size:13px">${CUSTOMER.phone}</div></div><a class="link" href="#/" data-act="logout">Não é você?</a></div>`
      : `<div class="field"><label for="n">Nome</label><input id="n" class="input" placeholder="Seu nome"></div><div class="field"><label for="t">WhatsApp com DDD</label><input id="t" class="input" inputmode="tel" placeholder="(11) 90000-0000"></div><p class="hint">Já tem conta? <a class="link" href="#/entrar">Entre</a> para usar seus pontos e acompanhar pedidos.</p>`;
    const payment = usePts ? `<div class="redeem-note"><b>${pts(ps.total)}</b><span>serão reservados do seu saldo de ${pts(CUSTOMER.balance)}.</span><span><b style="font-size:14px">Saldo depois do resgate: ${pts(CUSTOMER.balance - ps.total)}</b></span><span>Se a loja cancelar o resgate, os pontos voltam para você.</span></div>`
      : `<div class="pay3">${radio('payMethod', 'pix', 'Pix', 'na confirmação')}${radio('payMethod', 'cartao', 'Cartão', 'na entrega')}${radio('payMethod', 'dinheiro', 'Dinheiro', 'na entrega')}</div>`;
    const summary = `<div class="co-aside"><h2 style="font-size:16px;font-weight:650">Resumo</h2>${ls.map(l => `<div style="display:flex;gap:10px;align-items:center;font-size:14px">${frameImg(l.p, 120).replace('<img', '<img style="width:48px;height:48px;border-radius:9px;object-fit:cover"')}<span style="flex:1">${l.qty} × ${esc(l.p.name)}</span><b class="num">${usePts ? pts(l.p.pts * l.qty) : brl(l.p.price * l.qty)}</b></div>`).join('')}
      <div class="sum" style="border-top:1px solid var(--line);padding-top:12px">${usePts ? `<div class="total pts"><span>Total</span><span>${pts(ps.total)}</span></div>` : `<div><span>Produtos</span><span class="num">${brl(cartTotal())}</span></div><div><span>Entrega</span><span class="num">${fee ? brl(fee) : 'Grátis'}</span></div><div class="total"><span>Total</span><span class="num">${brl(cartTotal() + fee)}</span></div>`}</div>
      <a class="btn ${usePts ? 'btn-dark' : 'btn-primary'} btn-block" href="#/pedido/${usePts ? 'resgate' : 'enviado'}">${usePts ? `Confirmar resgate de ${pts(ps.total)}` : 'Enviar pedido'}</a>
      <p class="hint">${usePts ? 'A loja confirma pelo WhatsApp quando o resgate estiver separado.' : 'A loja recebe o pedido, reserva os itens por 30 minutos e confirma pelo WhatsApp.'}</p></div>`;
    return `${header({ noCats: true })}<main class="wrap"><div class="co"><h1>${usePts ? 'Finalizar resgate' : 'Finalizar pedido'}</h1><div class="co-main">
      <section class="co-sec"><h2>Seus dados</h2>${who}</section>
      <section class="co-sec"><h2>Como receber</h2>${radio('deliver', 'retirar', 'Retirar na loja', esc(st.address), usePts ? 'Sem custo' : 'Grátis')}${radio('deliver', 'entregar', 'Receber em casa', esc(st.area), usePts ? 'Sem custo' : brl(8))}</section>
      <section class="co-sec"><h2>${usePts ? 'Pagamento com pontos' : 'Pagamento'}${S.loyalty ? `<a class="link" href="#/sacola">${usePts ? 'Pagar em reais' : ''}</a>` : ''}</h2>${payment}</section></div>${summary}</div></main>`;
  }

  function done(kind) {
    const st = store(), ps = ptsState(), redeem = kind === 'resgate';
    const steps = redeem ? [['Pontos reservados', 'agora', 'on'], ['Loja confirma o resgate', '', 'now'], ['Produto separado', ''], ['Entregue', '']]
      : [['Pedido recebido', 'agora', 'on'], ['Loja confirma pelo WhatsApp', '', 'now'], ['Separando os itens', ''], ['Pronto para retirar', '']];
    return `${header({ noCats: true })}<main><div class="done">
      <span class="done-icon${redeem ? ' pts' : ''}">${redeem ? I.gift : I.check}</span>
      <div><h1>${redeem ? 'Resgate solicitado' : 'Pedido enviado'}</h1><p>${redeem ? `Reservamos ${pts(ps.total || 1200)} do seu saldo. A ${esc(st.name)} vai separar o produto e avisar você.` : `A ${esc(st.name)} recebeu o pedido #1051 e reservou os itens por 30 minutos.`}</p></div>
      <div class="track">${steps.map(([t, s, c]) => `<div class="${c || ''}"><i></i><span>${t}</span><small>${s}</small></div>`).join('')}</div>
      ${redeem ? '<div class="alert alert-info">Se a loja cancelar, os pontos voltam para o seu saldo na hora.</div>' : ''}
      <div class="actions"><a class="btn btn-dark" href="#/conta/${redeem ? 'resgates' : 'pedidos'}">${redeem ? 'Acompanhar resgate' : 'Acompanhar pedido'}</a><a class="btn btn-line" href="#/">Voltar à loja</a></div></div></main>`;
  }

  function account(tab) {
    if (!S.logged) return login();
    const st = store();
    const tabs = [['pontos', 'Pontos'], ['campanhas', 'Campanhas'], ['pedidos', 'Pedidos'], ['resgates', 'Resgates'], ['seguranca', 'Dados e segurança']].filter(([k]) => S.loyalty || !['pontos', 'campanhas', 'resgates'].includes(k));
    if (!tabs.some(([k]) => k === tab)) tab = tabs[0][0];
    const P2 = st.products, can = affordable(st), near = P2.filter(p => p.pts > CUSTOMER.balance).sort((a, b) => a.pts - b.pts).slice(0, 4);
    let main = '';
    if (tab === 'pontos') main = `<div class="balance"><small>Seu saldo na ${esc(st.name)}</small><strong class="num">${CUSTOMER.balance.toLocaleString('pt-BR')}<span>pts</span></strong>
        <span class="pending">+${CUSTOMER.pending} pts a confirmar, do pedido #1050</span><a class="btn" href="#/?filtro=resgataveis" data-act="filter-redeem">Ver ${can.length} produtos que você já pode resgatar</a></div>
      <section style="display:grid;gap:12px"><h2>Perto de resgatar</h2><div class="near">${(near.length ? near : can).map(p => `<a href="#/produto/${p.id}">${frameImg(p, 300)}<b>${esc(p.name)}</b><span class="${p.pts <= CUSTOMER.balance ? 'ok' : ''}">${p.pts <= CUSTOMER.balance ? 'Dá para resgatar' : `Faltam ${pts(p.pts - CUSTOMER.balance)}`}</span></a>`).join('')}</div></section>
      <section style="display:grid;gap:8px"><h2>Extrato</h2><div class="rows">
        <div><b>Pedido #1050</b><small>02/12, aguardando a loja confirmar</small><span class="amt wait">+120 pts</span></div>
        <div><b>Pedido #1042</b><small>28/11, compra de ${brl(140)}</small><span class="amt plus">+140 pts</span></div>
        <div><b>Resgate: ${esc(P2[1].name)}</b><small>12/11</small><span class="amt">−900 pts</span></div>
        <div><b>Pedido #1011</b><small>05/11, compra de ${brl(105)}</small><span class="amt plus">+1.050 pts</span></div>
        <div><b>Boas-vindas ao clube</b><small>15/10</small><span class="amt plus">+300 pts</span></div>
        <div><b>Pedido #0987</b><small>10/10, compra de ${brl(65)}</small><span class="amt plus">+650 pts</span></div></div>
        <p class="hint">As regras de pontos vêm das campanhas que a loja criou na VECONI.</p></section>`;
    if (tab === 'campanhas') main = `<h2>Campanhas ativas</h2>
      <div class="camp"><h3>Clube ${esc(st.name.split(' ')[0])}</h3><p>Cada compra soma pontos, que você troca por produtos da loja.</p><div class="camp-foot"><span>Desde 10/10</span><b>${pts(CUSTOMER.balance)} disponíveis</b></div></div>
      <div class="camp"><h3>Compre 3 vezes em dezembro</h3><p>Na terceira compra do mês, você ganha 300 pts extras.</p><div class="meter"><i style="width:66%"></i></div><div class="camp-foot"><span>Termina em 31/12</span><b>2 de 3 compras</b></div></div>
      <div class="camp"><h3>Indique uma amiga</h3><p>Quando a pessoa indicada fizer a primeira compra, vocês duas ganham 200 pts.</p><div class="meter"><i style="width:0%"></i></div><div class="camp-foot"><span>Sem prazo</span><b>0 de 1 indicação</b></div></div>`;
    if (tab === 'pedidos') main = `<h2>Pedidos</h2>
      <div class="order"><div class="order-top"><b>#1050</b><span class="status wait">Aguardando a loja</span></div><div class="order-items">${[P2[2], P2[0]].map(p => frameImg(p, 100)).join('')}</div><div class="order-meta"><span>02/12, retirar na loja</span><b class="num">${brl(161.9)}</b></div></div>
      <div class="order"><div class="order-top"><b>#1042</b><span class="status ok">Entregue</span></div><div class="order-items">${[P2[3]].map(p => frameImg(p, 100)).join('')}</div><div class="order-meta"><span>28/11, entrega</span><b class="num">${brl(140)}</b></div></div>`;
    if (tab === 'resgates') main = `<h2>Resgates</h2>
      <div class="order"><div class="order-top"><b>${esc(can[0]?.name || P2[0].name)}</b><span class="status pts">Separando</span></div><div class="steps"><i class="on"></i><i class="on"></i><i></i><i></i></div><div class="order-meta"><span>Pontos reservados, loja confirmou</span><b class="num" style="color:var(--pts)">${pts(can[0]?.pts || 1200)}</b></div></div>
      <div class="order"><div class="order-top"><b>${esc(P2[1].name)}</b><span class="status ok">Entregue</span></div><div class="steps"><i class="on"></i><i class="on"></i><i class="on"></i><i class="on"></i></div><div class="order-meta"><span>12/11, retirado na loja</span><b class="num">${pts(900)}</b></div></div>
      <div class="order"><div class="order-top"><b>${esc(P2[5].name)}</b><span class="status">Cancelado</span></div><div class="order-meta"><span>03/11, a loja estava sem estoque. Pontos devolvidos.</span><b class="num muted">${pts(1600)}</b></div></div>`;
    if (tab === 'seguranca') main = `<h2>Dados e segurança</h2>
      <div class="sec-card"><div>${I.user}<span class="grow"><b>${CUSTOMER.name}</b><small>Nome do seu cadastro na loja</small></span></div>
        <div>${I.phone}<span class="grow"><b class="num">${CUSTOMER.phone}</b><small>Para trocar o telefone, fale com a loja</small></span></div>
        <div>${I.lock}<span class="grow"><b>Senha</b><small>Alterada em 15/10</small></span><button class="small-btn">Alterar</button></div></div>
      <h2>Aparelhos conectados</h2>
      <div class="sec-card"><div>${I.phone}<span class="grow"><b>Este celular</b><small>Ativo agora. A sessão vale até 90 dias sem uso.</small></span></div>
        <div>${I.laptop}<span class="grow"><b>Computador</b><small>Último acesso em 28/11</small></span><button class="small-btn">Desconectar</button></div></div>
      <button class="btn btn-line danger">Sair de todos os aparelhos</button>`;
    return `${header({ noCats: true })}<main class="wrap"><div class="acct">
      <div class="acct-hello"><span class="avatar">A</span><div><h1>Olá, ${CUSTOMER.first}</h1><p>Sua conta na ${esc(st.name)}</p></div></div>
      <nav class="acct-nav">${tabs.map(([k, l]) => `<a href="#/conta/${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
      <div class="acct-main">${main}</div></div></main>`;
  }

  function authShell(inner) { return `${header({ noCats: true, guest: true })}<main><div class="auth">${inner}</div></main>`; }
  function login(state) {
    const st = store();
    return authShell(`<div><h1>Entrar na sua conta</h1><p class="lead">Veja seus pontos e acompanhe pedidos na ${esc(st.name)}.</p></div>
      ${state === 'erro' ? `<div class="alert alert-bad">${I.alert}<span>Telefone ou senha não conferem. Confira e tente de novo.</span></div>` : ''}
      ${state === 'bloqueado' ? `<div class="alert alert-bad">${I.alert}<span>Muitas tentativas neste aparelho. Tente de novo em 15 minutos ou peça um link novo à loja. Sua conta continua liberada nos seus outros aparelhos.</span></div>` : ''}
      <form data-act="login"><div class="field"><label for="tel">Telefone com DDD</label><input id="tel" class="input" inputmode="tel" autocomplete="username" placeholder="(11) 90000-0000" value="${state ? '(11) 98765-4821' : ''}"></div>
      <div class="field"><label for="pw">Senha</label><div class="input-wrap"><input id="pw" class="input" type="password" autocomplete="current-password" placeholder="Sua senha"${state ? ' value="senhaerrada"' : ''}><button type="button" class="icon-btn" aria-label="Mostrar senha">${I.eye}</button></div></div>
      <button class="btn btn-primary btn-block"${state === 'bloqueado' ? ' disabled' : ''}>Entrar</button><a class="link" href="#/esqueci" style="justify-self:center;font-size:14px">Esqueci minha senha</a></form>
      <div class="or">primeiro acesso</div>
      <div class="first"><b>Ainda não criou sua senha?</b><p>A loja envia um link para você criar a senha. Ele vale por 24 horas e só funciona uma vez.</p><a class="btn ${state === 'bloqueado' ? 'btn-primary' : 'btn-line'}" href="#/ativar">${I.wa}Pedir o link à loja</a></div>`);
  }
  function activate(state) {
    const st = store();
    if (state === 'expirado') return authShell(`<div><h1>Este link não vale mais</h1><p class="lead">Ele expirou ou já foi usado. Por segurança, cada link de acesso funciona uma vez só.</p></div>
      <div class="alert alert-info">${I.alert}<span>Peça um link novo à ${esc(st.name)}. Ela gera outro no painel e envia pelo WhatsApp.</span></div><a class="btn btn-primary" href="#/entrar">${I.wa}Pedir link novo</a>`);
    return authShell(`<div><h1>Olá, ${CUSTOMER.first}! Crie sua senha</h1><p class="lead">Com ela você entra na ${esc(st.name)} para ver seus pontos e pedidos.</p></div>
      <span class="phone-tag">${I.check}Conta do telefone <b>${CUSTOMER.phone}</b></span>
      <p class="expire">Este link expira <b>amanhã, 07/12, às 14h</b>, e só funciona uma vez.</p>
      <form data-act="activate"><div class="field"><label for="np">Nova senha</label><div class="input-wrap"><input id="np" class="input" type="password" autocomplete="new-password" value="lume-2026"><button type="button" class="icon-btn" aria-label="Mostrar senha">${I.eye}</button></div>
      <div class="rules"><span class="ok">${I.check}Pelo menos 8 caracteres</span><span class="ok">${I.check}Não é o seu telefone nem uma sequência</span></div></div>
      <div class="field"><label for="np2">Repita a senha</label><input id="np2" class="input" type="password" autocomplete="new-password" value="lume-2026"></div>
      <a class="btn btn-primary btn-block" href="#/conta/pontos" data-act="do-login">Criar senha e entrar</a></form>
      <p class="hint">Ao criar a senha, links anteriores deixam de valer e os aparelhos conectados saem da conta. Se não foi você que pediu este link, ignore a mensagem e avise a loja.</p>`);
  }
  function forgot(state) {
    const st = store();
    if (state === 'enviado') return authShell(`<div><h1>Pedido de nova senha enviado</h1><p class="lead">Se houver uma conta com esse telefone, a ${esc(st.name)} envia um link novo pelo WhatsApp, no horário de atendimento da loja.</p></div>
      <div class="first"><b>Quer agilizar?</b><p>Mande uma mensagem para a loja. O link chega pelo WhatsApp da própria loja, nunca por outro número.</p><a class="btn btn-wa" href="#/esqueci/enviado">${I.wa}Avisar a loja no WhatsApp</a></div>
      <a class="link" href="#/entrar" style="justify-self:center">Voltar para entrar</a>`);
    return authShell(`<div><h1>Esqueceu a senha?</h1><p class="lead">Informe seu telefone. A loja confere o cadastro e envia um link para você criar uma senha nova.</p></div>
      <form><div class="field"><label for="ft">Telefone com DDD</label><input id="ft" class="input" inputmode="tel" placeholder="(11) 90000-0000" value="(11) 98765-4821"></div>
      <a class="btn btn-primary btn-block" href="#/esqueci/enviado">Pedir link novo</a></form>
      <p class="hint">Para sua segurança, a resposta é a mesma para qualquer telefone, e a senha antiga continua valendo até você criar outra.</p>`);
  }
  function merchant() {
    const st = store();
    return `<div class="panel"><div class="panel-top"><div class="wrap"><span class="logo" style="background:#24262b">V</span>Painel VECONI<span class="muted" style="font-weight:500;margin-left:auto;font-size:13px">Prévia, dados fictícios</span></div></div>
      <div class="panel-body"><div class="panel-crumb">Clientes / ${CUSTOMER.name}</div>
      <div class="pcard"><div style="display:flex;gap:12px;align-items:center"><span class="avatar">A</span><div style="flex:1"><b>${CUSTOMER.name}</b><div class="muted num" style="font-size:13px">(11) 98765-4821</div></div><span class="status ${S.linkMade ? 'wait' : ''}">${S.linkMade ? 'Link enviado' : 'Conta não ativada'}</span></div></div>
      <div class="pcard"><h2>Acesso à loja online</h2><p>Gere um link para ${CUSTOMER.first} criar a senha. O link abre só a conta dela, vale por 24 horas e funciona uma vez. Gerar outro cancela o anterior.</p>
      ${S.linkMade ? `<div class="linkbox">…/loja/${st.name.toLowerCase().split(' ')[0]}/ativar#Qm7x-2kLp-9vRt-…</div><div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-wa" href="#/lojista">${I.wa}Enviar pelo WhatsApp</a><button class="btn btn-line">Copiar link</button></div><p class="hint">A mensagem sai do WhatsApp da loja, já com o texto pronto. Nenhum custo por envio.</p>`
      : `<button class="btn btn-dark" data-act="make-link">Gerar link de acesso</button>`}</div>
      <div class="pcard"><h2>Pedidos de nova senha</h2><div class="prow"><span class="grow">(11) 9••••-4821<small>pediu um link novo há 5 minutos</small></span><button class="small-btn" data-act="make-link">Gerar link</button></div>
      <div class="prow"><span class="grow">(11) 9••••-1190<small>telefone sem cadastro: nenhuma conta foi criada</small></span><button class="small-btn">Cadastrar cliente</button></div></div>
      <div class="pcard"><h2>Telefone repetido</h2><p>Este telefone também está no cadastro de <b>Bruno Ribeiro</b>. A conta da loja fica com um cliente só. Escolha quem vai usar este telefone para entrar.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="small-btn">Ana Ribeiro</button><button class="small-btn">Bruno Ribeiro</button></div></div>
      <div class="pcard"><h2>Segurança da conta</h2><div class="prow"><span class="grow">2 aparelhos conectados<small>Último acesso hoje às 10h12</small></span><button class="small-btn">Desconectar todos</button></div></div>
      <a class="link" href="#/" style="justify-self:start">Voltar à loja</a></div></div>`;
  }

  /* ---------- Roteamento e eventos ---------- */
  const app = document.getElementById('app');
  let timers = [];
  function route() {
    const [r, a, b] = (location.hash.replace(/^#\/?/, '').split('?')[0] || '').split('/');
    const hq = new URLSearchParams((location.hash.split('?')[1]) || '');
    if (hq.get('filtro')) S.filter = hq.get('filtro');
    if (hq.get('cat') && store().cats.includes(hq.get('cat'))) { S.cat = hq.get('cat'); S.filter = ''; }
    document.documentElement.style.setProperty('--accent', store().accent);
    document.documentElement.style.setProperty('--accent-ink', B.readableOn(store().accent));
    document.title = `${store().name}, protótipo da loja`;
    let html = '';
    if (r === 'produto') html = pdp(a);
    else if (r === 'sacola') html = home() + cartDrawer();
    else if (r === 'checkout') html = checkout();
    else if (r === 'pedido') html = done(a);
    else if (r === 'conta') html = account(a || 'pontos');
    else if (r === 'entrar') html = login(a);
    else if (r === 'ativar') html = activate(a);
    else if (r === 'esqueci') html = forgot(a);
    else if (r === 'lojista') html = merchant();
    else html = home();
    timers.forEach(clearInterval); timers = [];
    app.innerHTML = demoStrip() + html;
    if (r !== 'sacola') window.scrollTo(0, 0);
    setupRails(); afterRender();
    document.querySelector('.acct-nav [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  function setupRails() {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelectorAll('.sb-rail').forEach(rail => {
      const dots = rail.nextElementSibling?.classList.contains('sb-dots') ? rail.nextElementSibling : null;
      const step = () => (rail.firstElementChild?.offsetWidth || 1) + parseFloat(getComputedStyle(rail).columnGap || 10);
      rail.addEventListener('scroll', () => { const i = Math.min(Math.round(rail.scrollLeft / step()), rail.children.length - 1); dots?.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i)); }, { passive: true });
      if (reduce || S.clean || rail.children.length < 2) return;
      let paused = false; rail.addEventListener('pointerdown', () => { paused = true; });
      timers.push(setInterval(() => { if (paused || !rail.offsetParent) return; const next = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4 ? 0 : rail.scrollLeft + step(); rail.scrollTo({ left: next, behavior: 'smooth' }); }, 6000));
    });
  }
  // Prévia dentro do editor: mostra o banner em edição e conta ao editor o que não coube.
  function afterRender() {
    if (!S.embed) return;
    const rail = document.querySelector('.sb-rail'), el = S.draft?.focus && rail?.querySelector('.sb[data-banner="' + S.draft.focus + '"]');
    if (rail && el) rail.scrollLeft = el.offsetLeft - rail.offsetLeft - parseFloat(getComputedStyle(rail).paddingLeft || 0);
    const report = () => parent.postMessage({ type: 'vitrine:fit', width: innerWidth, issues: B.fitIssues(document) }, '*');
    (document.fonts?.ready || Promise.resolve()).then(() => requestAnimationFrame(report));
  }
  function updateHero() {
    const hero = document.querySelector('[data-hero]');
    if (!hero || !/^#?\/?$/.test(location.hash.split('?')[0])) return route();
    const html = B.rail(currentLayout(), bctx());
    if (!html) return route();
    hero.innerHTML = html; afterRender();
  }
  addEventListener('message', e => {
    const d = e.data; if (!S.embed || !d || d.type !== 'vitrine:draft' || !STORES[d.seg]) return;
    const full = d.full || d.seg !== S.seg || d.loyalty !== S.loyalty || d.logged !== S.logged || JSON.stringify(d.brand) !== JSON.stringify(S.draft?.brand);
    S.draft = d; if (d.seg !== S.seg) { S.seg = d.seg; S.cat = 'Tudo'; resetCart(); }
    S.loyalty = d.loyalty; S.logged = d.logged;
    full ? route() : updateHero();
  });
  function refreshBag() {
    document.querySelectorAll('.badge').forEach(b => { const n = cartCount(); b.hidden = !n; b.textContent = n; b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); });
    const old = document.querySelector('.bagbar'), html = bagbar();
    if (old) old.outerHTML = html || ''; else if (html) app.insertAdjacentHTML('beforeend', html);
  }
  function add(id, qty = 1) {
    const p = prod(id), option = S.option[id] || p.option?.values[0];
    const hit = S.cart.find(l => l.id === id && l.option === option);
    if (hit) hit.qty += qty; else S.cart.push({ id, qty, option });
  }
  if (app) app.addEventListener('click', e => {
    if (S.embed && e.target.closest('.sb')) { e.preventDefault(); return; }
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'quick') { e.preventDefault(); add(el.dataset.id); el.classList.add('done'); el.innerHTML = I.check; setTimeout(() => { el.classList.remove('done'); el.innerHTML = I.plus; }, 1200); refreshBag(); }
    else if (act === 'add') { add(el.dataset.id, S.qty); S.qty = 1; location.hash = '#/sacola'; }
    else if (act === 'redeem') { S.cart = [{ id: el.dataset.id, qty: 1, option: S.option[el.dataset.id] }]; S.payWith = 'pontos'; location.hash = '#/checkout'; }
    else if (act === 'cat') { e.preventDefault(); S.cat = el.dataset.cat; S.filter = ''; route(); }
    else if (act === 'filter') { S.filter = el.dataset.f; S.cat = 'Tudo'; route(); }
    else if (act === 'filter-redeem') { e.preventDefault(); S.filter = 'resgataveis'; S.cat = 'Tudo'; if (location.hash === '#/' || !location.hash) route(); else location.hash = '#/'; }
    else if (act === 'clear') { S.filter = ''; S.cat = 'Tudo'; S.q = ''; route(); }
    else if (act === 'search') { S.searchOpen = !S.searchOpen; if (!S.searchOpen) S.q = ''; route(); }
    else if (act === 'opt') { S.option[el.dataset.id] = el.dataset.v; route(); }
    else if (act === 'qty') { S.qty = Math.max(1, S.qty + Number(el.dataset.d)); route(); }
    else if (act === 'cqty') { const l = S.cart.find(x => x.id === el.dataset.id); l.qty += Number(el.dataset.d); if (l.qty <= 0) S.cart = S.cart.filter(x => x !== l); route(); }
    else if (act === 'pay') { S.payWith = el.dataset.v; route(); }
    else if (act === 'radio') { S[el.dataset.k] = el.dataset.v; route(); }
    else if (act === 'close-cart') { history.length > 1 ? history.back() : (location.hash = '#/'); }
    else if (act === 'logout') { e.preventDefault(); S.logged = false; route(); }
    else if (act === 'do-login') { S.logged = true; }
    else if (act === 'make-link') { S.linkMade = true; route(); }
  });
  if (app) app.addEventListener('submit', e => { e.preventDefault(); if (e.target.dataset.act === 'login') location.hash = '#/entrar/erro'; });
  if (app) app.addEventListener('input', e => { if (e.target.dataset.act === 'q') { S.q = e.target.value; clearTimeout(window.__qt); window.__qt = setTimeout(() => { const pos = e.target.selectionStart; route(); const inp = [...document.querySelectorAll('[data-act="q"]')].find(x => x.offsetParent); if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); } }, 250); } });
  if (app) app.addEventListener('change', e => {
    const d = e.target.dataset.demo; if (!d) return;
    if (d === 'screen') { location.hash = e.target.value; return; }
    if (d === 'seg') { S.seg = e.target.value; try { S.draft = JSON.parse(localStorage.getItem('vitrine-v3:' + S.seg) || 'null'); } catch { S.draft = null; } S.cat = 'Tudo'; S.option = {}; resetCart(); }
    if (d === 'loyalty') S.loyalty = e.target.value === '1';
    if (d === 'logged') S.logged = e.target.value === '1';
    route();
  });
  if (app) addEventListener('hashchange', route);

  window.VITRINE = { STORES, LAYOUTS, CUSTOMER, S, IMG, brl, pts, esc, I, store, bctx };
  if (app) { resetCart(); route(); }
})();
