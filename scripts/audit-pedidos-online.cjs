'use strict';
// Pedidos online V242.27 no shell real da VECONI, só com dados fictícios e callables simulados (nada sai da máquina).
// Confere temas claro/escuro (contraste mínimo 4,5:1 nos textos), ações no card (confirmar, cancelar com confirmação,
// detalhes), etapas, aviso de pedido novo e contadores do menu, no celular e no computador.
// Uso: node scripts/audit-pedidos-online.cjs [pasta-de-capturas]
const fs = require('node:fs'), path = require('node:path');
const kit = require('./loja-qa-kit.cjs');
const out = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (out) fs.mkdirSync(out, { recursive: true });
const NOW = Date.now(), iso = min => new Date(NOW - min * 60000).toISOString();
const order = (id, status, extra = {}) => ({ id, publicOrderNumber: 'VC-' + id, businessId: 'loja-qa-business', spaceId: 'qa-centro', spaceName: 'Loja Centro', source: 'online_store', schemaVersion: 2, revision: 1, orderStatus: status, customerName: extra.customerName || 'Cliente fictícia', customerPhone: '11900000000', serviceModeType: 'pickup', serviceModeLabel: 'Retirada na loja', paymentPreference: 'pix', paymentStatus: 'pendente', items: [{ name: 'Bolo de pote fictício', productNameSnapshot: 'Bolo de pote fictício', quantity: 2, unitPrice: 12, subtotal: 24 }, { name: 'Brigadeiro fictício', productNameSnapshot: 'Brigadeiro fictício', quantity: 6, unitPrice: 3, subtotal: 18 }], total: 42, createdAt: iso(4), statusHistory: [{ status: 'recebido', at: iso(4) }], ...extra });
const ORDERS = [
  order('A101', 'recebido', { customerName: 'Ana Fictícia', reservationExpiresAt: new Date(NOW + 26 * 60000).toISOString() }),
  order('A102', 'recebido', { customerName: 'Bruno Exemplo', serviceModeType: 'delivery', serviceModeLabel: 'Entrega no bairro', customerLocation: 'Rua Exemplo, 100', createdAt: iso(12), paymentPreference: 'dinheiro' }),
  order('A099', 'preparando', { customerName: 'Carla Teste', createdAt: iso(48) }),
  order('A098', 'separando', { customerName: 'Diego Modelo', serviceModeType: 'delivery', serviceModeLabel: 'Entrega no bairro', customerLocation: 'Av. Fictícia, 20', createdAt: iso(70) }),
  order('A090', 'entregue', { customerName: 'Elisa Demo', paymentStatus: 'pago', paymentMethod: 'pix', deliveredAt: iso(30), createdAt: iso(200) }),
  order('A085', 'cancelado', { customerName: 'Fábio Amostra', createdAt: iso(300) }),
];

function contrastProbe() {
  // Contraste do texto contra o fundo efetivo (primeiro ancestral com fundo opaco).
  const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
  const bg = el => { for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) return c; } return [255, 255, 255]; };
  const rows = [];
  for (const sel of ['.vo-title h1', '.vo-live', '.vo-chip', '.vo-chip b', '.vo-pill', '.vo-customer', '.vo-card-id', '.vo-total', '.vo-facts', '.vo-card-head time', '.vv-order-items', '.vo-note', '.vo-actions .btn-primary', '.vo-actions .vo-cancel', '.vo-link', '.vo-space', '#orders-search']) {
    const el = document.querySelector('#online-orders-v2 ' + sel); if (!el || !el.getClientRects().length) continue;
    const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg(el)), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    rows.push([sel, Math.round(ratio * 100) / 100]);
  }
  return rows;
}

async function openOrders(browser, base, { width, theme }) {
  const { page, errors } = await kit.openAdmin(browser, base, { width, height: width < 700 ? 844 : 900, theme });
  for (const src of ['/functions/src/shared/online-order.js', '/js/online-order-finalization.js', '/js/online-orders-ui.js', '/js/online-order-alerts.js']) await page.addScriptTag({ url: base + src });
  await page.evaluate((orders) => {
    window.SpaceContext = { ...window.SpaceContext, salesSpaces: () => [{ id: 'qa-centro', name: 'Loja Centro' }], salesId: () => 'qa-centro' };
    window.TeamAccess = { ...window.TeamAccess, has: () => true };
    window.Visitas = { ...window.Visitas, canReadOrder: () => true };
    window.__calls = [];
    const apply = o => { DB.alterar(d => { d.catalogOrders = (d.catalogOrders || []).filter(x => x.id !== o.id).concat(o); }); dispatchEvent(new CustomEvent('cloud-data-updated', { detail: { collection: 'catalogOrders', count: 1, source: 'cloud' } })); };
    window.SyncFirebase = { ...window.SyncFirebase, applyOnlineOrderResult: apply, refreshOnlineOrderStock: async () => {}, pullCloudCollections: async () => {} };
    window.FirebaseCallable = async (name, data) => {
      window.__calls.push({ name, status: data.status, id: data.id });
      const current = DB.carregar().catalogOrders.find(o => o.id === data.id);
      return { data: { order: { ...current, orderStatus: data.status, revision: current.revision + 1, statusHistory: [...current.statusHistory, { status: data.status, at: new Date().toISOString() }] } } };
    };
    DB.alterar(d => { d.catalogOrders = orders; });
    document.querySelector('#modal').innerHTML = '';
    Router.ir('pedidos');
  }, ORDERS);
  await page.waitForSelector('#online-orders-v2 .vo-card', { timeout: 15000 });
  await kit.sleep(500);
  return { page, errors };
}

(async () => {
  const { server, base } = await kit.serve(), browser = await kit.launch();
  const results = [], ok = (name, pass, info = '') => { results.push(pass); console.log(`${pass ? 'OK   ' : 'FALHA'} ${name}${info ? '  ' + info : ''}`); };
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const label = `${width < 700 ? 'celular' : 'computador'} · ${theme === 'dark' ? 'escuro' : 'claro'}`;
      const { page, errors } = await openOrders(browser, base, { width, theme });
      const view = await page.evaluate(() => ({
        cards: [...document.querySelectorAll('#online-orders-v2 .vo-card')].map(c => c.querySelector('.vo-customer').textContent),
        firstCardTop: Math.round(document.querySelector('#online-orders-v2 .vo-card').getBoundingClientRect().top),
        area: document.documentElement.classList.contains('vf-area-1c'), dark: document.documentElement.classList.contains('vf-dark-1c'),
        actions: [...document.querySelectorAll('#online-orders-v2 .vo-card')][0].querySelector('.vo-actions').textContent.replace(/\s+/g, ' ').trim(),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
      }));
      ok(`${label} · abre em "A atender" (novos primeiro)`, view.cards.length === 4 && view.cards[0] === 'Ana Fictícia', JSON.stringify(view.cards));
      ok(`${label} · design system aplicado na rota`, view.area && view.dark === (theme === 'dark'));
      ok(`${label} · card novo com Confirmar, Cancelar e Detalhes`, /Confirmar pedido.*Cancelar.*Detalhes/.test(view.actions), view.actions);
      ok(`${label} · primeiro pedido visível sem rolar`, view.firstCardTop < (width < 700 ? 330 : 300), `topo do 1º card: ${view.firstCardTop}px`);
      ok(`${label} · sem rolagem lateral`, !view.overflow);
      const low = (await page.evaluate(contrastProbe)).filter(([, r]) => r < 4.5);
      ok(`${label} · contraste dos textos ≥ 4,5:1`, !low.length, JSON.stringify(low));
      if (out) await page.screenshot({ path: path.join(out, `pedidos-${width}-${theme}.png`) });
      if (theme === 'dark' || width === 1280) {
        // Confirmar direto no card: chama o mesmo callable da janela de detalhes.
        await page.click('#online-orders-v2 [data-card-action="status"][data-id="A101"]');
        await kit.sleep(400);
        const confirmed = await page.evaluate(() => ({ call: window.__calls.at(-1), pill: [...document.querySelectorAll('#online-orders-v2 .vo-card')].find(c => c.textContent.includes('Ana Fictícia'))?.querySelector('.vo-pill')?.textContent, next: document.querySelector('#online-orders-v2 [data-card-action="status"][data-id="A101"]')?.textContent }));
        ok(`${label} · Confirmar pedido no card`, confirmed.call?.name === 'changeOnlineOrderStatus' && confirmed.call.status === 'confirmado' && /Confirmado/.test(confirmed.pill || '') && /Iniciar preparo/.test(confirmed.next || ''), JSON.stringify(confirmed));
        // Cancelar no card: abre os detalhes já pedindo confirmação; nada é chamado antes do segundo toque.
        const before = await page.evaluate(() => window.__calls.length);
        await page.click('#online-orders-v2 [data-card-action="cancel"][data-id="A102"]');
        await kit.sleep(300);
        const armed = await page.evaluate(() => ({ text: document.querySelector('[data-order-status="cancelado"]')?.textContent, warning: document.querySelector('.vo-confirm-warning')?.textContent, steps: document.querySelectorAll('.vo-steps li').length, calls: window.__calls.length }));
        ok(`${label} · Cancelar pede confirmação`, /Confirmar cancelamento/.test(armed.text || '') && /Nenhuma venda/.test(armed.warning || '') && armed.calls === before && armed.steps === 6, JSON.stringify(armed));
        if (out) await page.screenshot({ path: path.join(out, `pedidos-${width}-${theme}-cancelar.png`) });
        await page.click('[data-order-status="cancelado"]');
        await kit.sleep(400);
        const cancelled = await page.evaluate(() => ({ call: window.__calls.at(-1), feedback: document.querySelector('#orders-feedback')?.textContent }));
        ok(`${label} · cancelamento confirmado libera a reserva`, cancelled.call?.status === 'cancelado' && /cancelado/.test(cancelled.feedback || ''), JSON.stringify(cancelled));
        // Concluir: o card de pronto leva à janela, com o recebimento separado do atendimento.
        await page.click('#online-orders-v2 [data-orders-filter="ongoing"]');
        await kit.sleep(200);
        await page.click('#online-orders-v2 [data-order="A098"]');
        await kit.sleep(300);
        const detail = await page.evaluate(() => ({ foot: document.querySelector('.vo-detail .modal-foot')?.textContent.replace(/\s+/g, ' ').trim(), pay: document.querySelector('.vo-detail')?.textContent.includes('Ainda não recebido'), current: document.querySelector('.vo-steps [aria-current]')?.textContent }));
        ok(`${label} · detalhes: etapas, pagamento e conclusão separados`, /Saiu para entrega/.test(detail.foot) && /Concluir e registrar venda/.test(detail.foot) && detail.pay && detail.current === 'Pronto para entrega', JSON.stringify(detail));
        if (out) await page.screenshot({ path: path.join(out, `pedidos-${width}-${theme}-detalhes.png`) });
        await page.evaluate(() => { document.querySelector('#modal').innerHTML = ''; });
        // Pedido novo chegando pela atualização automática (o mesmo evento que o Sync dispara). A101 já foi confirmado e
        // A102 cancelado acima: o único pedido novo passa a ser o que chegou.
        await page.evaluate(() => { Router.ir('catalogo'); });
        await kit.sleep(400);
        await page.evaluate(o => { DB.alterar(d => { d.catalogOrders.push(o); }); dispatchEvent(new CustomEvent('cloud-data-updated', { detail: { collection: 'catalogOrders', count: 1, source: 'cloud' } })); }, order('A110', 'recebido', { customerName: 'Gabi Nova', createdAt: new Date().toISOString() }));
        await kit.sleep(400);
        const alert = await page.evaluate(() => ({ text: document.querySelector('#vo-alert:not([hidden])')?.textContent.replace(/\s+/g, ' ').trim(), nav: [...document.querySelectorAll('[data-vo-nav-count]:not([hidden]),[data-mobile-orders-count]:not([hidden])')].map(n => n.textContent), title: document.title }));
        ok(`${label} · aviso de pedido novo e contadores`, /Novo pedido/.test(alert.text || '') && /Gabi Nova/.test(alert.text || '') && alert.nav.includes('1') && /^\(1\)/.test(alert.title), JSON.stringify(alert));
        if (out) await page.screenshot({ path: path.join(out, `pedidos-${width}-${theme}-aviso.png`) });
        await page.click('[data-vo-alert-open]');
        await kit.sleep(600);
        const opened = await page.evaluate(() => ({ route: document.getElementById('app')?.dataset.route, title: document.querySelector('#order-title')?.textContent, unseen: !!document.querySelector('.vo-card[data-unseen]') }));
        ok(`${label} · "Ver pedido" abre o pedido`, opened.route === 'pedidos' && /VC-A110/.test(opened.title || ''), JSON.stringify(opened));
      }
      ok(`${label} · sem erros na página`, !errors.length, errors.slice(0, 2).join(' / '));
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
  const fails = results.filter(r => !r).length;
  console.log(fails ? `${fails} falha(s)` : 'Tudo certo nos Pedidos online.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
