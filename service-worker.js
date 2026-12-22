const CACHE='veconi-v24244-loja2-v1';
// Trocas V1: retain compatible server fences and ledgers when rolling back the UI.
// Shared entitlement catalog (same source consumed by Cloud Functions).
const ARQUIVOS=['./js/pwa-update.js','./functions/src/shared/fiado-account.js','./functions/src/shared/installment-plan.js','./js/installment-credit.js','./functions/src/shared/prior-sale-policy.js','./js/prior-sales.js','./css/prior-sales.css','./js/online-checkout-attempts.js','./js/online-order-finalization.js','./js/online-orders-ui.js','./functions/src/shared/online-order.js','./css/online-orders.css','./','./index.html','./catalogo.html','./404.html','./manifest.json','./css/style.css','./css/finance.css','./css/mobile.css','./css/import.css','./css/visual.css','./css/firebase.css','./css/firebase-audit.css','./css/backup.css','./css/clientes-page.css','./css/clientes-mobile.css','./css/produtos-mobile.css','./css/product-images.css','./css/produtos-desktop.css','./css/home-mobile.css','./css/checkout-mobile.css','./css/mobile-fixes.css','./css/mensagens-mobile.css','./css/visitas.css','./css/campanhas.css','./css/catalogo.css','./assets/veconi-icon-v133.svg','./assets/veconi-icon-192-v133.png','./assets/veconi-icon-512-v133.png','./assets/lucide.min.js','./js/utils.js','./js/storage.js','./js/backup.js','./js/financial-concurrency.js','./js/clientes.js','./js/product-brand.js','./js/produtos.js','./js/product-images.js','./js/campanhas.js','./js/campanhas-ui.js','./js/vendas.js','./js/fiados.js','./js/fiado-conditions.js','./js/fiado-space-regularization.js','./js/cobrancas.js','./js/mensagens.js','./js/visitas.js','./js/router.js','./js/csvImport.js','./js/recibos.js','./js/repositories.js','./js/checkout.js','./js/checkout-mobile.js','./js/clientes-page.js','./js/mensagens-mobile.js','./js/message-center-v2.js','./js/clientes-mobile.js','./js/produtos-mobile.js','./js/home-mobile.js','./js/visual-ui.js','./js/app.js','./js/catalog-portal.js','./js/catalogo-publico.js','./js/firebase/firebase-config.js','./js/firebase/business-context.js','./js/firebase/firestore-utils.js','./js/firebase/firestore-repository.js','./js/firebase/usage-monitor.js','./js/firebase/sync.js','./js/firebase/auth.js','./js/firebase/firebase-ui.js','./js/firebase/catalog-bridge.js','./js/firebase/product-image-storage.js'];
ARQUIVOS.push('./js/campaign-engine-v2.js','./js/phone.js','./css/campanhas-mobile.css','./js/campanhas-mobile.js','./css/configuracoes-mobile.css','./js/configuracoes-mobile.js','./css/barcode.css','./js/barcode.js','./assets/zxing-browser.min.js','./css/plans.css','./js/plans.js','./css/sale-completion.css','./js/firebase/legacy-migration.js','./js/firebase/profile-validation.js','./js/firebase/session-lifecycle.js','./css/crm.css','./js/crm.js','./js/crm-ui.js','./css/catalogo-admin.css','./js/catalogo-admin.js','./assets/qrcode.min.js');
ARQUIVOS.push('./functions/src/shared/flexible-service.js','./js/flexible-service-ui.js','./css/flexible-service.css');
// VECONI Fluxo V1 (visual): tema e Início. A versão do cache (CACHE) é decidida na publicação.
ARQUIVOS.push('./js/veconi-fluxo.js','./css/veconi-fluxo.css');
ARQUIVOS.push('./js/batch-sales.js', './js/batch-sales-ui.js', './css/batch-sales.css');
ARQUIVOS.push('./functions/src/shared/plan-catalog.js','./functions/src/shared/permission-policy.js','./functions/src/shared/sync-rejection.js','./js/permission-mutations.js');
ARQUIVOS.push('./js/product-variations.js','./css/product-variations.css');
ARQUIVOS.push('./js/product-spreadsheet.js','./js/product-spreadsheet-ui.js','./js/product-spreadsheet-worker.js','./js/firebase/product-spreadsheet-service.js','./css/product-spreadsheet.css','./assets/xlsx-0.20.3.full.min.js');
ARQUIVOS.push('./js/customer-subscriptions.js','./js/renewal-messages.js','./js/renovacoes.js','./css/renovacoes.css');
ARQUIVOS.push('./js/operation-mode.js','./js/customer-metrics.js','./js/crm-dashboard.js','./js/client-smart-mode.js','./js/runtime-access.js','./js/firebase/operation-settings.js?v=187','./css/crm-dashboard.css','./css/runtime-access.css');
ARQUIVOS.push('./js/desktop-dashboard.js','./js/desktop-dashboard.js?v=24235-financeiro','./css/desktop-dashboard.css');
ARQUIVOS.push('./js/desktop-sales.js','./css/desktop-sales.css','./js/desktop-settings.js','./css/desktop-settings.css');
ARQUIVOS.push('./js/build-info.js','./js/business-cache.js','./js/local-records.js','./js/message-sequence.js','./js/message-sequence-ui.js','./js/integrity.js');
ARQUIVOS.push('./js/sync-findings.js?v=24241-sobras','./js/export-center.js?v=24210-estab');
ARQUIVOS.push('./js/workspace-generation.js','./js/workspace-runtime.js');
ARQUIVOS.push('./js/workspace-writer.js','./js/firebase/workspace-firestore.js');
ARQUIVOS.push('./js/workspace-callables.js');
ARQUIVOS.push('./js/firebase/workspace-storage.js');
ARQUIVOS.push('./js/business-reset-ui.js','./css/business-reset.css');
ARQUIVOS.push('./js/sale-recovery-client.js','./js/sale-recovery-ui.js','./css/sale-recovery.css');
ARQUIVOS.push('./js/sale-monetary-analysis-client.js','./js/sale-monetary-analysis-ui.js','./css/sale-monetary-analysis.css');
ARQUIVOS.push('./js/performance-model.js','./js/performance-dashboard.js','./css/performance-dashboard.css');
ARQUIVOS.push('./js/financial-accounts-carousel.js','./css/financial-accounts-carousel.css','./js/financial-summary.js','./css/financial-summary.css');
ARQUIVOS.push('./js/tutorial-engine.js','./js/app-intro-tutorial.js','./css/tutorial.css');
ARQUIVOS.push('./css/settings-redesign.css');
ARQUIVOS.push('./js/runtime-diagnostics.js','./js/performance-monitor.js');
ARQUIVOS.push('./css/terminal-payments.css','./js/terminal-payments.js');
ARQUIVOS.push('./js/lifecycle-manager.js');
ARQUIVOS.push('./js/page-runtime.js');
ARQUIVOS.push('./js/client-filter-rules.js');
ARQUIVOS.push('./css/coupons.css','./js/coupons-admin.js');
ARQUIVOS.push('./css/mobile-navigation.css','./js/mobile-navigation-gesture.js','./js/mobile-navigation.js');
ARQUIVOS.push('./js/client-actions.js','./js/client-cloud-pagination.js');
ARQUIVOS.push('./js/product-actions.js','./js/product-selection.js','./css/product-selection.css');
ARQUIVOS.push('./css/crm-mobile.css','./js/crm-mobile.js');
ARQUIVOS.push('./css/design-system/tokens.css','./css/design-system/desktop.css');
ARQUIVOS.push('./css/engagement-operations.css','./js/engagement-segments.js','./js/catalog-presentation.js','./js/firebase/catalog-image-storage.js');
ARQUIVOS.push('./css/mobile-components.css');
ARQUIVOS.push('./css/activity-center.css','./js/activity-center.js');
ARQUIVOS.push('./css/crm-segment-builder.css','./js/crm-segment-engine-v2.js','./js/crm-segment-builder.js');
ARQUIVOS.push('./css/financial.css','./css/financial-credit-v2.css','./css/financial-refinement.css','./css/financial-home-v2.css','./js/financial-engine.js','./js/financial-ui.js','./js/firebase/financial-space-service.js');
ARQUIVOS.push('./css/spaces.css','./js/spaces.js','./js/firebase/space-service.js');
ARQUIVOS.push('./css/team.css','./js/team-access.js','./js/team-page.js','./js/firebase/team-service.js');
ARQUIVOS.push('./js/performance-access.js','./css/performance-access.css');
ARQUIVOS.push('./css/team-permissions.css','./js/team-permission-model.js','./js/team-permission-editor.js');
ARQUIVOS.push('./css/design-system/veconi-theme.css','./js/veconi-brand.js','./assets/veconi-symbol.svg','./assets/veconi-maskable-192-v133.png','./assets/veconi-maskable-512-v133.png','./assets/veconi-apple-touch-icon-180-v133.png','./assets/veconi-favicon-16-v133.png','./assets/veconi-favicon-32-v133.png','./assets/veconi-favicon-48-v133.png','./assets/veconi-favicon-v133.ico');
ARQUIVOS.push('./functions/src/shared/product-model.js','./functions/src/shared/product-spreadsheet.js');
ARQUIVOS.push('./js/firebase/product-import-fence.js');
ARQUIVOS.push('./functions/src/shared/online-store.js','./js/online-store-ui.js','./css/online-store.css','./css/online-store-public.css','./js/loja/store-kit.js');
ARQUIVOS.push('./js/sale-exchanges.js','./css/sale-exchanges.css','./js/exchange-credit-checkout.js','./css/exchange-credit-checkout.css','./js/exchange-economics.js');
ARQUIVOS.push('./js/sale-cancellation.js');
ARQUIVOS.push('./js/receipt-messages.js','./js/receipt-message-ui.js','./js/receipt-messages.js?v=24220-recebimentos','./js/receipt-message-ui.js?v=24220-recebimentos','./css/receipt-messages.css');
// Retired resources must not be served from the network or any older cache.
const RETIRED_STATIC_FILES = new Set([
  'kytedata.js', 'kytebalances.js', 'kytebootstrap.js',
  'saldocorrecoes.js', 'cleanupdemo.js', 'financemigration.js',
  'central-fiado.html', 'fiado-central.css', 'fiado-central-entry.js', 'fiado-central.js',
]);
function isRetiredStaticFile(url) {
  let pathname = url.pathname;
  try { pathname = decodeURIComponent(pathname); } catch (_) { /* Invalid URLs are not decoded. */ }
  return RETIRED_STATIC_FILES.has(pathname.replace(/\/+$/, '').split('/').pop().toLowerCase());
}
async function currentCacheMatch(request, options) {
  return (await caches.open(CACHE)).match(request, options);
}
let releaseAssets;
function getReleaseAsset(url) {
  if (!releaseAssets) {
    releaseAssets = new Map();
    for (const file of ARQUIVOS) {
      const entry = new URL(file, location.href);
      if (!/\.(?:js|css)$/.test(entry.pathname)) continue;
      const asset = releaseAssets.get(entry.pathname) || {variants: new Set(), unversioned: ''};
      asset.variants.add(entry.href);
      if (!entry.search) asset.unversioned = entry.href;
      releaseAssets.set(entry.pathname, asset);
    }
  }
  const asset = releaseAssets.get(url.pathname);
  if (!asset) return null;
  if (asset.variants.has(url.href)) return {cacheKey: url.href};
  // Some legacy tags include a query on a resource declared only without one.
  if (asset.unversioned && asset.variants.size === 1) return {cacheKey: asset.unversioned};
  return {cacheKey: ''};
}
async function onlyWindow(source) {
  if (!source?.id) return false;
  const scope = self.registration.scope;
  const matches = (await self.clients.matchAll({type: 'window', includeUncontrolled: true}))
    .filter(client => client.url.startsWith(scope));
  return matches.length === 1 && matches[0].id === source.id;
}
ARQUIVOS.push('./css/space-branding.css','./js/space-branding.js');
ARQUIVOS.push('./css/consignments.css','./js/consignment-ui.js','./js/consignment-pdf.js');
self.addEventListener('install', event => event.waitUntil(
  caches.open(CACHE).then(cache => cache.addAll(ARQUIVOS.map(file => new Request(file, {cache: 'reload'}))))
));
// Do not erase previous storage: namespaces, queues and even old static caches stay intact.
// Only this release's cache is eligible for fallback. Old static caches cannot serve retired data.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data === 'GET_VERSION') event.ports?.[0]?.postMessage({cache: CACHE, release: '242', appVersion: '242.44'});
  // Older pages cannot prove they are safe to replace. Finish any sale/payment,
  // save the draft, then close all VECONI windows so normal activation can run.
  if (event.data === 'CHECK_UPDATE_WINDOW' && event.ports?.[0]) {
    const port = event.ports[0];
    event.waitUntil(onlyWindow(event.source).then(allowed => port.postMessage({allowed}), () => port.postMessage({allowed: false})));
  }
  if (event.data?.type === 'ACTIVATE_UPDATE' && event.data.cache === CACHE && event.ports?.[0]) {
    const port = event.ports[0];
    event.waitUntil(onlyWindow(event.source).then(async allowed => {
      if (allowed) await self.skipWaiting();
      port.postMessage({allowed});
    }).catch(() => port.postMessage({allowed: false})));
  }
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  if (isRetiredStaticFile(url)) {
    event.respondWith(Promise.resolve(new Response('', {status: 404, headers: {'Cache-Control': 'no-store'}})));
    return;
  }
  if (event.request.method !== 'GET') return;
  const asset = getReleaseAsset(url);
  if (asset) {
    event.respondWith(asset.cacheKey ? currentCacheMatch(asset.cacheKey).then(
      cached => cached || Response.error(), () => Response.error()) : Promise.resolve(Response.error()));
    return;
  }
  const shell = event.request.mode === 'navigate' && {
    '/': './index.html',
    '/index.html': './index.html',
  }[url.pathname];
  if (shell) {
    event.respondWith(currentCacheMatch(shell).then(cached => cached || Response.error(), () => Response.error()));
    return;
  }
  const networkFirst = event.request.mode === 'navigate' || ['script', 'style'].includes(event.request.destination);
  if (networkFirst) {
    event.respondWith(fetch(event.request, {cache: 'no-store'}).then(async response => {
      if (response.ok) await caches.open(CACHE).then(cache => cache.put(event.request, response.clone()));
      return response;
    }).catch(async () => {
      const cached = await currentCacheMatch(event.request, {ignoreSearch: true});
      if (cached) return cached;
      if (event.request.mode === 'navigate') {
        const page = url.pathname.includes('/catalogo/') || url.pathname.endsWith('/catalogo.html') ? './catalogo.html' : './index.html';
        return (await currentCacheMatch(page)) || Response.error();
      }
      return Response.error();
    }));
    return;
  }
  event.respondWith(currentCacheMatch(event.request).then(cached => cached || fetch(event.request).then(async response => {
    if (response.ok) await caches.open(CACHE).then(cache => cache.put(event.request, response.clone()));
    return response;
  }).catch(() => Response.error())));
});

ARQUIVOS.push("./js/sale-money.js");

ARQUIVOS.push("./js/sale-monetary-recovery-ui.js");

ARQUIVOS.push("./js/auth-loading.js","./js/google-registration-ui.js","./js/firebase/google-auth.js","./js/google-identity-picker.js","./js/google-registration-client.js","./js/google-registration-release.js","./js/google-registration-dialog.js","./css/auth-loading.css","./css/google-auth.css","./assets/google-g.svg");

ARQUIVOS.push('./functions/src/shared/operational-privacy-policy.js','./js/operational-read-policy.js');
ARQUIVOS.push('./assets/fonts/inter-latin-wght-normal.woff2');
ARQUIVOS.push('./js/clientes-mobile.js?v=24229-perf','./js/customer-metrics.js?v=2422','./js/crm-segment-engine-v2.js?v=2422');
ARQUIVOS.push('./js/business-cache.js?v=24233-perf','./js/product-brand.js?v=2427-marca','./js/produtos.js?v=2427-marca','./js/product-images.js?v=24221-loja','./js/produtos-mobile.js?v=24233-perf','./js/configuracoes-mobile.js?v=242171-painel','./js/product-variations.js?v=2427-marca','./js/product-spreadsheet-ui.js?v=2427-marca','./js/firebase/auth.js?v=24241-sobras','./js/firebase/firebase-ui.js?v=24241-sobras','./js/firebase/sync.js?v=24241-sobras','./js/firebase/product-spreadsheet-service.js?v=2426-export','./js/barcode.js?v=24215-perf','./css/checkout-mobile.css?v=242162-carrinho');
ARQUIVOS.push('./js/clientes.js?v=24232-perf','./js/clientes-page.js?v=24213-conta','./css/clientes-page.css?v=2428-fluidez','./css/clientes-mobile.css?v=24212-saldo','./js/client-cloud-pagination.js?v=24227-perf','./js/client-smart-mode.js?v=2428-fluidez','./js/installment-credit.js?v=24213-conta','./js/fiados.js?v=24231-caixa');
ARQUIVOS.push('./css/firebase.css?v=24241-sobras','./js/fiado-space-regularization.js?v=2429-sync','./js/mobile-navigation.js?v=242171-painel','./js/sale-recovery-ui.js?v=24210-estab');
ARQUIVOS.push('./js/customer-space-accounts.js?v=24213-conta','./js/firebase/customer-accounts-reader.js?v=24213-conta');
ARQUIVOS.push('./css/storefront-art.css?v=2425','./assets/storefront-courier.webp','./assets/storefront-models.webp');
ARQUIVOS.push('./css/online-store.css?v=24221-loja','./css/catalogo.css?v=2425','./js/loja/store-kit.js?v=2425','./js/online-store-ui.js?v=24221-loja','./js/firebase/catalog-bridge.js?v=300','./js/catalogo-publico.js?v=24221-loja');
// Loja piloto (Vitrine, banners universais, conta do cliente e pontos): só aparece em lojas liberadas no painel master.
// A loja pública importa o módulo do novo visual com a etiqueta 2426: sem ela no cache, o service worker recusava
// o módulo e quem já tinha o app instalado via a loja antiga (V242.21).
ARQUIVOS.push('./css/storefront-banners.css?v=24221-loja','./css/storefront-vitrine.css?v=24221-loja','./js/loja/storefront-banners.js?v=24221-loja','./js/loja/storefront-pilot.js?v=24221-loja','./js/loja/storefront-pilot.js?v=2426','./css/storefront-banner-editor.css?v=24221-loja','./js/loja/banner-editor.js?v=24221-loja','./js/store-customer-access-admin.js?v=24221-loja');

// Motor de templates da loja (V243, rascunho): tema compartilhado, CSS base e só o template em uso; o estúdio do painel
// carrega sob demanda. As etiquetas precisam bater exatamente com os imports, senão o service worker recusa o módulo.
ARQUIVOS.push('./functions/src/shared/storefront-theme.js?v=243-tpl','./css/store-templates.css?v=243-tpl','./css/store-tpl-essencial.css?v=243-tpl','./css/store-tpl-criativo.css?v=243-tpl','./css/store-tpl-imersivo.css?v=243-tpl','./js/loja/template-studio.js?v=243-tpl','./css/store-studio.css?v=243-tpl');

// V242.23: templates da loja com liberação própria no painel master. Arquivos alterados ganham a etiqueta nova.
ARQUIVOS.push('./css/online-store.css?v=24223-loja','./js/online-store-ui.js?v=24223-loja','./js/loja/store-kit.js?v=24223-loja','./js/loja/storefront-banners.js?v=24223-loja','./js/firebase/catalog-image-storage.js?v=24223-loja','./js/catalogo-publico.js?v=24223-loja','./js/loja/storefront-pilot.js?v=24223-loja');

// V242.24: envio de imagens da loja (regra com 2 documentos, PNG transparente e mensagens por causa).
ARQUIVOS.push('./js/product-images.js?v=24224-loja','./js/firebase/catalog-image-storage.js?v=24224-loja','./js/loja/banner-editor.js?v=24224-loja','./js/online-store-ui.js?v=24224-loja','./js/loja/template-studio.js?v=24224-loja','./js/photo-guide.js?v=24224-loja','./css/product-images.css?v=24224-loja');

// V242.25: motor único de enquadramento. O editor carrega sob demanda, mas fica no cache para o cadastro funcionar offline.
ARQUIVOS.push('./css/product-images.css?v=24225-enq','./js/photo-guide.js?v=24225-enq','./js/product-images.js?v=24225-enq','./js/image-framing.js?v=24225-enq','./css/image-framing.css?v=24225-enq','./js/online-store-ui.js?v=24225-enq','./js/loja/store-kit.js?v=24225-enq','./functions/src/shared/online-store.js?v=24225-enq','./css/catalogo.css?v=24225-enq','./js/catalogo-publico.js?v=24225-enq','./js/loja/storefront-pilot.js?v=24225-enq','./js/loja/template-studio.js?v=24225-enq','./functions/src/shared/storefront-theme.js?v=24225-enq','./css/store-templates.css?v=24225-enq','./css/store-tpl-essencial.css?v=24225-enq','./css/store-tpl-imersivo.css?v=24225-enq');

ARQUIVOS.push('./css/online-orders.css?v=24221-loja','./js/online-orders-ui.js?v=24221-loja');
ARQUIVOS.push('./js/online-loyalty-admin.js','./js/online-loyalty-admin.js?v=24221-loja');

ARQUIVOS.push('./js/client-actions.js?v=24227-perf');

ARQUIVOS.push('./js/cobrancas.js?v=24214-perf');
ARQUIVOS.push('./css/style.css?v=24215-perf','./js/client-filter-rules.js?v=24215-perf','./js/router.js?v=24227-perf','./js/runtime-diagnostics.js?v=24227-perf');
ARQUIVOS.push("./js/sale-item-discount-ui.js","./css/sale-item-discount.css");
ARQUIVOS.push('./css/sale-item-discount.css?v=24233-perf','./functions/src/shared/operational-privacy-policy.js?v=24226-lote','./js/activity-center.js?v=24238-renovacao','./js/app.js?v=24235-financeiro','./js/build-info.js?v=24244-loja2','./js/storage.js?v=24219-venda','./js/checkout-mobile.js?v=24219-venda','./js/checkout.js?v=24231-caixa','./js/desktop-sales.js?v=24231-caixa','./css/desktop-sales.css?v=242182-desconto-geral','./js/recibos.js?v=24231-caixa','./js/sale-item-discount-ui.js?v=24233-perf','./js/sale-money.js?v=24216-desconto-item','./js/terminal-payments.js?v=24217-dispositivos','./js/vendas.js?v=24231-caixa');
ARQUIVOS.push('./js/device-management.js?v=242181-atualizacoes-descontos','./js/device-management-admin.js?v=24221-loja','./css/device-management-admin.css?v=24221-loja','./js/desktop-settings.js?v=24217-dispositivos','./js/pwa-update.js?v=24217-dispositivos');
ARQUIVOS.push('./css/settings-system.css','./css/settings-system.css?v=242171-painel','./js/team-access.js?v=24227-perf','./js/coupons-admin.js?v=242171-painel','./js/veconi-fluxo.js?v=242171-painel');

ARQUIVOS.push('./css/activity-center.css?v=24226-lote','./css/batch-sales.css?v=24226-lote','./js/batch-sales.js?v=24226-lote','./js/batch-sales-ui.js?v=24226-lote','./js/firebase/firestore-repository.js?v=24226-lote','./js/mensagens-mobile.js?v=24226-lote','./js/mensagens.js?v=24226-lote','./js/message-center-v2.js?v=24226-lote','./js/message-sequence.js?v=24226-lote');
// V242.26.1: a foto dos cards de Produtos e Vender ocupa o quadro inteiro, para o ajuste "Vender (PDV)" aparecer.
ARQUIVOS.push('./css/product-images.css?v=242261-pdv');
ARQUIVOS.push('./js/crm-ui.js?v=24227-perf');
ARQUIVOS.push('./js/local-records.js?v=24229-perf');
ARQUIVOS.push('./js/performance-monitor.js?v=24229-perf');
// V242.31 (Controle de Caixa): abertura, troco, fechamento e destino da receita por forma de pagamento. Tudo desligado por padrão; a área do Caixa carrega sob demanda.
ARQUIVOS.push('./functions/src/shared/cash-register.js?v=24231-caixa','./js/cash-register.js?v=24231-caixa','./js/cash-register-ui.js?v=24231-caixa','./css/cash-register.css?v=24231-caixa');
// V242.30 (VECONI Studio fase 1): editor da página por blocos. Editor, ponte da prévia e estilos só carregam sob demanda.
ARQUIVOS.push('./js/catalogo-publico.js?v=24230-studio','./js/online-store-ui.js?v=24230-studio','./js/loja/storefront-pilot.js?v=24230-studio','./functions/src/shared/storefront-theme.js?v=24230-studio','./css/store-templates.css?v=24230-studio','./js/loja/template-studio.js?v=24230-studio','./js/loja/store-editor.js?v=24230-studio','./css/store-editor.css?v=24230-studio','./js/loja/studio-bridge.js?v=24230-studio');
// V242.28 (Loja Online): pedidos, avisos de pedido novo, clientes e acessos, jornada de compra e templates.
ARQUIVOS.push('./css/online-orders.css?v=24228-loja','./js/online-orders-ui.js?v=24228-loja','./js/online-order-alerts.js','./js/online-order-alerts.js?v=242281-loja','./js/veconi-fluxo.js?v=24228-loja','./css/veconi-fluxo.css?v=24228-loja','./css/online-store.css?v=24228-loja','./js/store-customer-access-admin.js?v=242281-loja','./js/online-store-ui.js?v=24228-loja','./functions/src/shared/online-order.js?v=24228-loja','./css/catalogo.css?v=24228-loja','./js/catalogo-publico.js?v=24228-loja','./js/loja/storefront-pilot.js?v=24228-loja','./css/store-templates.css?v=24228-loja','./css/store-tpl-essencial.css?v=24228-loja','./css/store-tpl-criativo.css?v=24228-loja');
// V242.42 (correções da loja online): editor abre com muitos pedidos e produtos, conflito de layout, produtos indisponíveis.
ARQUIVOS.push('./functions/src/shared/online-store.js?v=24242-loja','./js/online-store-ui.js?v=24242-loja','./css/online-store.css?v=24242-loja','./js/loja/template-studio.js?v=24242-loja','./js/loja/store-editor.js?v=24242-loja','./css/store-editor.css?v=24242-loja');
// V242.43 (loja online): produto sem posição vai para o fim da vitrine, na loja pública, na prévia e na publicação.
ARQUIVOS.push('./functions/src/shared/online-store.js?v=24243-ordem','./js/online-store-ui.js?v=24243-ordem','./js/catalogo-publico.js?v=24243-ordem');
// Loja Online 2.0: estruturas Essencial, Shopping e Vitrine e o movimento delas (a loja só baixa quando usa uma estrutura 2.0).
ARQUIVOS.push('./css/store-v2.css?v=loja2','./css/motion.css?v=loja2','./js/loja/motion.js?v=loja2','./js/loja/storefront-v2.js?v=loja2');
// Loja Online 2.0: assistente de criação e troca de estrutura (as imagens de referência ficam fora: só cache ao usar).
ARQUIVOS.push('./js/loja/store-wizard.js?v=loja2','./css/store-wizard.css?v=loja2');
// Tutorial da Loja Online: roteiro, loja de demonstração (dados e ilustrações no próprio arquivo) e estilos dos pedidos fictícios.
ARQUIVOS.push('./js/loja/store-tutorial.js?v=loja2','./js/loja/store-demo.js?v=loja2','./css/store-tutorial.css?v=loja2');
// V242.44 (Loja Online 2.0): arquivos da loja, do painel e do tutorial que mudaram. A 2.0 só aparece em empresa liberada no painel master.
ARQUIVOS.push('./js/online-store-ui.js?v=24244-loja2','./js/loja/store-kit.js?v=24244-loja2','./js/loja/storefront-banners.js?v=24244-loja2','./js/loja/storefront-pilot.js?v=24244-loja2','./js/loja/studio-bridge.js?v=24244-loja2','./js/loja/template-studio.js?v=24244-loja2','./js/loja/store-editor.js?v=24244-loja2','./functions/src/shared/storefront-theme.js?v=24244-loja2','./css/store-editor.css?v=24244-loja2','./css/store-studio.css?v=24244-loja2','./js/tutorial-engine.js?v=24244-loja2','./js/app-intro-tutorial.js?v=24244-loja2','./css/tutorial.css?v=24244-loja2','./js/configuracoes-mobile.js?v=24244-loja2','./js/desktop-settings.js?v=24244-loja2');
// A página pública (catalogo.html) vem da rede: os programas da loja mantêm nela as etiquetas anteriores, já listadas acima. Assim
// quem ainda tem o service worker antigo abre a loja na versão que já tinha, em vez de ter os arquivos novos recusados na 1ª visita.
