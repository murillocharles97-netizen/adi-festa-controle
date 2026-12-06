'use strict';
// Loja piloto (Vitrine, banners universais, conta do cliente e pontos): só entra em lojas liberadas no painel master.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('a loja pública só carrega o piloto quando a publicação traz storefrontPilot', () => {
  const html = read('catalogo.html'), js = read('js/catalogo-publico.js');
  assert.ok(html.indexOf('js/loja/storefront-banners.js') < html.indexOf('js/catalogo-publico.js'), 'banners antes do módulo da loja');
  assert.match(html, /css\/storefront-vitrine\.css/);
  assert.match(js, /if\(pilot\|\|catalog\?\.storefrontPilot\?\.visual!==2\|\|!window\.StoreBanners\)return Promise\.resolve\(pilot\);/);
  assert.match(js, /const vitrine=\(\)=>!!pilot&&catalog\?\.storefrontPilot\?\.visual===2;/);
  // Lojas atuais: mesmo cabeçalho, mesmos banners, sem chamada nova.
  assert.match(js, /\$\{vitrine\(\)\?pilot\.header\(\)\+pilot\.banners\(\):band\(\)\+hero\(\)\+tools\(\)\}/);
});

test('o código de ativação sai da barra de endereço e nada de conta funciona na prévia', () => {
  const js = read('js/loja/storefront-pilot.js');
  assert.match(js, /history\.replaceState\(history\.state, '', location\.pathname \+ location\.search\)/);
  assert.match(js, /async function init\(\) \{\r?\n    if \(preview \|\| !access\(\)\) return;/);
  assert.doesNotMatch(js, /clientId/, 'a loja nunca lida com o id interno do cliente');
});

test('preço em pontos: produto simples e menor valor das variações ativas', async () => {
  globalThis.window = { StoreBanners: {} };
  const { itemPoints } = await import(path.join(__dirname, '..', 'js/loja/storefront-pilot.js').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:'));
  assert.equal(itemPoints({ productType: 'simple', onlineLoyaltyOffer: { unitPoints: 900 } }), 900);
  assert.equal(itemPoints({ productType: 'simple' }), 0);
  assert.equal(itemPoints({ productType: 'simple', onlineLoyaltyOffer: { unitPoints: 1.5 } }), 0);
  assert.equal(itemPoints({ productType: 'variable', variants: [{ active: true, onlineLoyaltyOffer: { unitPoints: 700 } }, { active: false, onlineLoyaltyOffer: { unitPoints: 100 } }, { onlineLoyaltyOffer: { unitPoints: 500 } }] }), 500);
});

test('painel: editor novo e acesso do cliente só com a liberação da empresa', () => {
  const ui = read('js/online-store-ui.js'), actions = read('js/client-actions.js'), index = read('index.html');
  assert.match(ui, /const v2Layout = \(\) => state\.data\?\.pilot\?\.bannerEditor===true/);
  assert.match(ui, /if\(v2Layout\(\)\)return '<section class="lo-panel lo-banners lo-banners-v2"/);
  assert.match(actions, /action\.id !== "store-access" \|\| \(window\.StoreCustomerAccessAdmin\?\.available\?\.\(\) === true/);
  for (const file of ['js/loja/storefront-banners.js', 'js/loja/banner-editor.js', 'js/store-customer-access-admin.js', 'css/storefront-banner-editor.css']) assert.ok(index.includes(file), file);
  assert.doesNotMatch(read('js/store-customer-access-admin.js'), /fetch\(|sendMessage|twilio|zenvia/i, 'sem serviço pago de mensagens: o lojista envia do próprio WhatsApp');
});

test('arquivos novos entram no pacote público e no cache offline', () => {
  const manifest = JSON.parse(read('public-site.manifest.json')).files, sw = read('service-worker.js');
  for (const file of ['css/storefront-banners.css', 'css/storefront-vitrine.css', 'css/storefront-banner-editor.css', 'js/loja/storefront-banners.js', 'js/loja/storefront-pilot.js', 'js/loja/banner-editor.js', 'js/store-customer-access-admin.js']) {
    assert.ok(manifest.includes(file), file);
    assert.ok(sw.includes('./' + file), file);
  }
});
