'use strict';
// Motor único de enquadramento (V242.25, rascunho): PDV, card e destaque da loja com a mesma regra. Dados fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const T = require('../functions/src/shared/storefront-theme');
const M = require('../functions/src/shared/online-store');
const K = require('../js/loja/store-kit');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function images() {
  const context = { console, URL, Blob, Date, location: { href: 'https://app.exemplo.test/index.html' }, navigator: { onLine: true },
    document: { documentElement: {}, querySelector: () => null, createElement: () => ({ innerHTML: '', firstElementChild: null }) },
    MutationObserver: class { observe() {} }, addEventListener() {}, queueMicrotask() {}, localStorage: { getItem: () => null } };
  context.window = context; vm.createContext(context);
  vm.runInContext(read('js/product-images.js'), context);
  return context;
}
const plain = v => JSON.parse(JSON.stringify(v));

test('compatível: enquadramento antigo continua igual e a margem interna é opcional', () => {
  const { ProductImages: P } = images();
  const old = { fit: 'contain', positionX: 30, positionY: 60, zoom: 1.4 };
  assert.deepEqual(plain(P.normalizeFraming(old)), old, 'produto antigo não ganha campo novo');
  assert.deepEqual(plain(P.normalizeFraming({ ...old, inset: 0 })), old);
  assert.equal(P.normalizeFraming({ ...old, inset: 99 }).inset, 20, 'margem limitada a 20%');
  assert.deepEqual(plain(P.normalizeFraming(null)), { fit: 'cover', positionX: 50, positionY: 50, zoom: 1 });
  assert.equal(P.normalizeFraming({}, true).fit, '', 'contexto da loja pode seguir o padrão do template');
  // A margem interna só vale no modo Encaixar (no Preencher a foto cobre o quadro).
  assert.match(P.framingStyle({ fit: 'contain', inset: 6 }), /--product-image-fit:contain;.*--product-image-inset:6$/);
  assert.match(P.framingStyle({ fit: 'cover', inset: 6 }), /--product-image-inset:0$/);
  assert.match(P.framingStyle({ fit: '', inset: 6 }, 'contain'), /--product-image-fit:contain;.*--product-image-inset:6$/);
});

test('contextos da loja: guarda só o que foge do automático, sem duplicar arquivo', async () => {
  const ctx = images(), P = ctx.ProductImages;
  assert.deepEqual(plain(P.normalizeFrames({ loja: { fit: '', positionX: 50, positionY: 50, zoom: 1 }, destaque: { zoom: 1.5 }, pdv: { zoom: 2 }, x: 1 })),
    { destaque: { fit: '', positionX: 50, positionY: 50, zoom: 1.5 } });
  const subject = { id: 'p1', nome: 'Caneca azul', image: { url: 'https://img.exemplo.test/p1.webp', storagePath: 'businesses/b/products/p1/main.webp', thumbnailUrl: 'https://img.exemplo.test/p1-t.webp', presentation: { fit: 'cover', positionX: 50, positionY: 50, zoom: 1 } } };
  const draft = P.createDraft(subject);
  draft.frames = { loja: { fit: 'contain', positionX: 40, positionY: 50, zoom: 1.2, inset: 5 } }; draft.framesDirty = true;
  const result = await P.commit(draft, { productId: 'p1', oldSubject: subject });
  assert.equal(result.image.url, subject.image.url, 'mesma foto: nenhum envio novo');
  assert.equal(result.image.storagePath, subject.image.storagePath);
  assert.deepEqual(plain(result.image.frames), { loja: { fit: 'contain', positionX: 40, positionY: 50, zoom: 1.2, inset: 5 } });
  assert.deepEqual(plain(result.image.presentation), subject.image.presentation, 'PDV não muda junto');
  // Só o PDV mudou: os enquadramentos da loja já salvos ficam.
  const saved = { ...subject, image: result.image }, pdv = P.createDraft(saved);
  pdv.presentation = { fit: 'contain', positionX: 50, positionY: 50, zoom: 1 }; pdv.presentationDirty = true;
  const next = await P.commit(pdv, { productId: 'p1', oldSubject: saved });
  assert.deepEqual(plain(next.image.frames), plain(result.image.frames));
  assert.equal(next.image.presentation.fit, 'contain');
  // Pela Loja Online: grava no produto pelo caminho normal do cadastro (offline também) e não publica nada.
  let stored = null; ctx.Produtos = { obter: () => saved, salvar: p => (stored = p) };
  P.saveFrames('p1', { destaque: { fit: 'cover', positionX: 50, positionY: 20, zoom: 1 } });
  assert.deepEqual(plain(stored.image.frames), { destaque: { fit: 'cover', positionX: 50, positionY: 20, zoom: 1 } });
  assert.deepEqual(plain(stored.image.presentation), plain(saved.image.presentation));
  stored = null; P.saveFrames('p1', result.image.frames); assert.equal(stored, null, 'sem mudança, sem gravação');
});

test('publicação: o enquadramento da foto do cadastro vai para a loja só ao publicar', () => {
  const base = { id: 'p1', nome: 'Caneca azul', categoria: 'Cozinha', preco: 30, estoque: 3, catalogVisible: true, active: true,
    image: { url: 'https://img.exemplo.test/p1.webp', presentation: { fit: 'cover', positionX: 50, positionY: 50, zoom: 1 } } };
  assert.equal(M.product(base).imageFrames, undefined, 'sem ajuste: nada a mais no documento público');
  const framed = M.product({ ...base, image: { ...base.image, frames: { loja: { fit: 'contain', positionX: 50, positionY: 50, zoom: 1, inset: 4 }, destaque: { zoom: 9 }, pdv: { zoom: 2 } } } });
  assert.deepEqual(framed.imageFrames, { loja: { fit: 'contain', positionX: 50, positionY: 50, zoom: 1, inset: 4 }, destaque: { fit: '', positionX: 50, positionY: 50, zoom: 3 } });
  // O painel avisa que há enquadramento esperando publicação.
  const draft = { settings: {}, productIds: ['p1'], presentation: { products: { p1: {} }, categories: [] } };
  const live = { items: [{ productId: 'p1', displayOrder: 0 }], categories: [] };
  assert.ok(!(K.publishedDiff(draft, live, () => '', () => ({})) || []).some(c => /enquadramento/.test(c)));
  assert.ok(K.publishedDiff(draft, live, () => '', () => framed.imageFrames).includes('enquadramento de 1 foto'));
});

test('foto exclusiva da loja: card e destaque independentes, margem interna e recorte preservados', () => {
  const out = T.photos({
    p1: { source: 'store', url: 'https://img.exemplo.test/loja.png', thumb: 'https://img.exemplo.test/loja-t.png', fit: 'contain', positionX: 50, positionY: 40, zoom: 1.1, inset: 8,
      featured: { fit: 'cover', positionX: 50, positionY: 30, zoom: 1.6 }, cut: true },
    p2: { source: 'catalog', fit: 'cover', positionX: 20, featured: { zoom: 2 } }
  });
  assert.deepEqual(out.p1, { source: 'store', url: 'https://img.exemplo.test/loja.png', thumb: 'https://img.exemplo.test/loja-t.png', fit: 'contain', positionX: 50, positionY: 40, zoom: 1.1, inset: 8,
    featured: { fit: 'cover', positionX: 50, positionY: 30, zoom: 1.6 }, cut: true });
  assert.equal(out.p2.featured, undefined, 'foto do cadastro usa image.frames do produto');
  assert.equal(out.p2.inset, undefined);
});

test('vitrine: mesma regra de desenho do cadastro e precedência por contexto', () => {
  const css = read('css/catalogo.css'), pub = read('js/catalogo-publico.js'), pilot = read('js/loja/storefront-pilot.js');
  assert.match(css, /transform-origin: var\(--catalog-image-x, 50%\) var\(--catalog-image-y, 50%\)/, 'zoom a partir do ponto escolhido, como no editor');
  // Margem interna: só existe quando o lojista escolhe; sem ela, cada template mantém a sua.
  assert.match(css, /padding: var\(--catalog-image-pad, 0\);/);
  assert.match(pub, /\$\{inset\?`;--catalog-image-pad:\$\{inset\}%`:''\}/);
  assert.match(read('css/store-templates.css'), /\[data-fit="contain"\] img \{ padding: var\(--catalog-image-pad, 7%\); \}/);
  assert.match(read('css/store-tpl-essencial.css'), /\[data-fit="contain"\] img \{ padding: var\(--catalog-image-pad, 9%\); \}/);
  const imersivo = read('css/store-tpl-imersivo.css');
  assert.match(imersivo, /padding: var\(--catalog-image-pad, 0 6% 12%\)/);
  assert.match(imersivo, /\[data-cut\] \{ overflow: visible; background: none; min-width: 0; \}/, 'margem em % não zera nos carrosséis');
  assert.match(read('js/loja/template-studio.js'), /pad = t\.template === 'essencial' \? 9 : 7/, 'editor mostra a mesma margem do template');
  for (const f of ['store-templates', 'store-tpl-essencial', 'store-tpl-imersivo']) assert.match(pilot, new RegExp(`${f}\\.css\\?v=(?:24225-enq|24228-loja|24230-studio)`));
  assert.match(pub, /pilot\.photo\(item,\/\\btp-feat\\b\/\.test\(size\)\?'destaque':'loja'\)/);
  assert.match(pilot, /const own = store \? \(ctx === 'destaque' && p\.featured \? p\.featured : p\) : item\.imageFrames\?\.\[ctx\] \|\| p;/);
  assert.match(pilot, /kind === 'featured' \? ' tp-feat' : ''/);
  assert.match(read('css/product-images.css'), /\.product-photo-shell>img\{box-sizing:border-box;padding:calc\(var\(--product-image-inset,0\) \* 1%\)\}/);
});

// Bug V242.25: o ajuste "Vender (PDV)" ficava salvo, mas o card não mudava. A foto do card ficava na altura natural
// (o grid da caixa cresce com a foto), passava do quadro e era cortada embaixo; Encaixar, posição e zoom não apareciam.
// O editor já desenhava a foto preenchendo o quadro. Teste no navegador: scripts/audit-pdv-framing-cards.cjs.
test('PDV: a foto do card preenche o quadro como no editor, em qualquer proporção de foto', () => {
  const rules = (css, selector) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(m => m[1].split(',').map(s => s.trim()).includes(selector)).map(m => m[2]).join(';');
  const card = rules(read('css/product-images.css'), '.product-photo-shell>img'), editor = rules(read('css/image-framing.css'), '.ifr-stage>img');
  for (const decl of ['position:absolute', 'inset:0']) {
    assert.ok(editor.includes(decl), 'editor: ' + decl);
    assert.ok(card.includes(decl), 'card do PDV igual ao editor: ' + decl);
  }
  assert.match(rules(read('css/product-images.css'), '.product-photo-shell'), /position:relative/, 'a caixa é a referência da foto');
});

test('PDV: cards de Produtos e Vender usam o ajuste salvo; sem ajuste ou ao restaurar, automático', () => {
  // Mapa: todos desenham a foto por ProductImages.markup (mesmo ajuste, image.presentation); muda só a proporção da caixa.
  const renderers = {
    'js/app.js': 'desktop-product-card-photo', // Produtos no computador (133 × 181)
    'js/produtos-mobile.js': 'mobile-product-card-photo', // Produtos no celular (lista 48 × 70, grade 3:2)
    'js/desktop-sales.js': 'ProductImages?.markup?.(product, { className, variant })', // Vender no computador (86 × 104, recentes, carrinho)
    'js/checkout.js': 'sale-product-photo', // Vender no celular (1,45:1) e carrinho (sale-cart-photo)
  };
  for (const [file, marker] of Object.entries(renderers)) {
    const source = read(file);
    assert.ok(source.includes(marker), file + ': ' + marker);
    assert.match(source, /ProductImages\??\.markup/, file + ' usa o desenho único da foto');
  }
  const { ProductImages: P } = images(), photo = { url: 'https://img.exemplo.test/bolo.webp', thumbnailUrl: 'https://img.exemplo.test/bolo-thumb.webp' };
  const style = product => P.markup(product, { className: 'sale-product-photo' }).match(/style="([^"]*)"/)[1];
  const automatic = '--product-image-fit:cover;--product-image-position-x:50%;--product-image-position-y:50%;--product-image-zoom:1;--product-image-inset:0';
  assert.equal(style({ id: 'p1', nome: 'Bolo fictício', image: photo }), automatic, 'sem ajuste: automático');
  assert.equal(style({ id: 'p1', nome: 'Bolo fictício', image: { ...photo, presentation: { fit: 'contain', positionX: 20, positionY: 30, zoom: 1.6 } } }),
    '--product-image-fit:contain;--product-image-position-x:20%;--product-image-position-y:30%;--product-image-zoom:1.6;--product-image-inset:0', 'com ajuste: o ajuste');
  assert.equal(style({ id: 'p1', nome: 'Bolo fictício', image: { ...photo, presentation: { fit: 'cover', positionX: 50, positionY: 50, zoom: 1 } } }), automatic, 'Restaurar padrão: automático');
});

test('PDV só exibe: nenhum controle de edição nos cards de venda e o editor carrega sob demanda', () => {
  for (const file of ['js/vendas.js', 'js/checkout.js', 'js/checkout-mobile.js', 'js/home-mobile.js'])
    assert.doesNotMatch(read(file), /ImageFraming|openFraming|data-framing-open|image-framing/, file);
  const html = read('index.html') + read('catalogo.html');
  assert.doesNotMatch(html, /image-framing\.(js|css)/, 'editor não entra no carregamento inicial');
  const sw = read('service-worker.js');
  for (const f of ['./js/image-framing.js?v=24225-enq', './css/image-framing.css?v=24225-enq', './js/product-images.js?v=24225-enq', './functions/src/shared/online-store.js?v=24225-enq'])
    assert.ok(sw.includes(`'${f}'`), 'cache offline: ' + f);
  assert.match(read('js/image-framing.js'), /image-framing\.css\?v=24225-enq/);
  const files = JSON.parse(read('public-site.manifest.json')).files;
  assert.ok(files.includes('js/image-framing.js') && files.includes('css/image-framing.css'));
});
