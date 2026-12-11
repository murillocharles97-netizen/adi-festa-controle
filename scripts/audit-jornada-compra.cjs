'use strict';
// Jornada de compra da Loja Online (V242.27) com servidor simulado e dados fictícios:
// pedido com entrega e Pix, tela de pedido recebido (etapas, entrega e pagamento claros, WhatsApp só como opção),
// acompanhamento em "Meus pedidos", e envio que falha seguido de correção do nome sem pedido duplicado.
// Uso: node scripts/audit-jornada-compra.cjs [pasta-de-capturas]
const fs = require('node:fs'), path = require('node:path');
const kit = require('./loja-qa-kit.cjs');
const out = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (out) fs.mkdirSync(out, { recursive: true });

async function publishedDoc(browser, base) {
  const { page } = await kit.openAdmin(browser, base, { width: 1366, height: 900 });
  const doc = await page.evaluate(() => { const s = window.__lojaQA.stores.get('qa-space-a'); return window.__lojaQA.publicDocs.get(s.publicToken); });
  await page.close();
  return { ...doc, acceptingOrders: true, paymentMethods: ['pix', 'dinheiro'], pickupAddress: 'Rua Exemplo, 100 - Centro', openingHours: 'Seg a sáb, 9h às 18h',
    serviceModes: [{ id: 'pickup', type: 'pickup', label: 'Retirada', active: true }, { id: 'delivery', type: 'delivery', label: 'Entrega', active: true }] };
}

// Servidor simulado: registra o pedido como o real (nome digitado, itens, total) e responde à consulta de situação.
function server(items) {
  window.__orders = {}; window.__submits = []; window.__failNext = null;
  window.__QA_CALL__ = async (name, data) => {
    await new Promise(r => setTimeout(r, 80));
    if (name === 'submitCatalogOrder') {
      const order = { id: data.id, publicOrderNumber: data.publicOrderNumber, orderStatus: 'recebido', customerName: data.customerName, customerPhone: data.customerPhone, customerLocation: data.customerLocation,
        items: data.items.map(i => { const p = items.find(x => String(x.id) === String(i.catalogItemId).split(':')[0]) || {}; return { name: p.name || p.nome || 'Produto', productNameSnapshot: p.name || p.nome || 'Produto', quantity: i.quantity, unitPrice: data.total / data.items.length / i.quantity, subtotal: data.total / data.items.length }; }),
        total: data.total, paymentPreference: data.paymentPreference, paymentStatus: 'pendente', serviceModeType: data.serviceModeId === 'delivery' ? 'delivery' : 'pickup', createdAt: new Date().toISOString(), reservationExpiresAt: new Date(Date.now() + 30 * 60000).toISOString() };
      const fail = window.__failNext; window.__failNext = null;
      if (fail === 'commit-then-drop') { window.__orders[order.id] = order; window.__submits.push(order.customerName); throw Object.assign(Error('rede'), { code: 'functions/unavailable' }); }
      if (fail) throw Object.assign(Error('rede'), { code: 'functions/' + fail });
      if (window.__orders[order.id]) return { data: { order: window.__orders[order.id] } };
      window.__orders[order.id] = order; window.__submits.push(order.customerName);
      return { data: { order } };
    }
    if (name === 'getOnlineOrderStatus') { const o = window.__orders[data.id]; if (!o) throw Object.assign(Error('não encontrado'), { code: 'functions/not-found' }); return { data: { order: structuredClone(o) } }; }
    throw Object.assign(Error('sem backend'), { code: 'functions/unavailable' });
  };
}

async function addAndCheckout(page) {
  await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const add = [...document.querySelectorAll('[data-add]')].find(b => !b.disabled); add.click(); await wait(400);
    if (document.querySelector('[data-sheet-add]')) { document.querySelector('[data-pick]:not([disabled])')?.click(); await wait(150); document.querySelector('[data-sheet-add]').click(); await wait(300); }
  });
  await page.evaluate(() => { const b = document.querySelector('[data-viva-target="cart"],[data-go="cart"]'); b?.click(); });
  await kit.sleep(500);
  await page.evaluate(() => document.querySelector('[data-go="checkout"]')?.click());
  await page.waitForSelector('#sf-checkout input[name="name"]', { timeout: 5000 });
}
async function fill(page, { name, mode = 'delivery', pay = 'pix' }) {
  await page.evaluate(m => { const b = document.querySelector(`[data-mode="${m}"]`); if (b && b.getAttribute('aria-checked') !== 'true') b.click(); }, mode); await kit.sleep(250);
  const set = async (sel, v) => { await page.click(sel, { clickCount: 3 }); await page.keyboard.press('Backspace'); await page.type(sel, v); };
  await set('#sf-checkout input[name="name"]', name);
  if (await page.$('#sf-checkout input[name="phone"]')) await set('#sf-checkout input[name="phone"]', '11900000001');
  if (await page.$('#sf-checkout textarea[name="address"]')) await set('#sf-checkout textarea[name="address"]', 'Rua Fictícia, 20 - Jardim');
  await page.evaluate(p => { const b = document.querySelector(`[data-pay="${p}"]`); if (b && b.getAttribute('aria-checked') !== 'true') b.click(); }, pay); await kit.sleep(200);
}
async function backToStore(page) {
  for (let i = 0; i < 3 && !(await page.$('[data-add]:not([disabled])')); i++) { await page.evaluate(() => (document.querySelector('.sf-page [data-go="catalog"]') || document.querySelector('[data-back]'))?.click()); await kit.sleep(500); }
}
const submit = page => page.evaluate(() => document.querySelector('#sf-checkout button[type="submit"]').click());

(async () => {
  const { server: http, base } = await kit.serve(), browser = await kit.launch();
  const results = [], ok = (name, pass, info = '') => { results.push(pass); console.log(`${pass ? 'OK   ' : 'FALHA'} ${name}${info ? '  ' + info : ''}`); };
  try {
    const doc = await publishedDoc(browser, base);
    for (const scheme of ['light', 'dark']) {
      const tag = scheme === 'dark' ? 'escuro' : 'claro';
      const { page, errors } = await kit.openStore(browser, base, { width: 390, height: 844, doc });
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await page.evaluate(server, doc.items);
      // 1) Pedido com entrega e Pix.
      await addAndCheckout(page);
      await fill(page, { name: 'Ana Fictícia' });
      if (out) await page.screenshot({ path: path.join(out, `compra-finalizar-${tag}.png`), fullPage: true });
      await submit(page);
      await page.waitForSelector('.sf-receipt', { timeout: 8000 });
      const receipt = await page.evaluate(() => ({ title: document.querySelector('.sf-receipt h2')?.textContent, who: document.querySelector('.sf-receipt > p')?.textContent, steps: [...document.querySelectorAll('.sf-receipt .sf-track li')].map(li => li.textContent), now: document.querySelector('.sf-receipt .sf-track [aria-current]')?.textContent,
        facts: document.querySelector('.sf-receipt .sf-facts')?.textContent.replace(/\s+/g, ' ').trim(), bigWa: !!document.querySelector('.sf-receipt .sf-btn-wa'), waLink: !!document.querySelector('.sf-receipt .sf-wa-link'), primary: document.querySelector('.sf-receipt .sf-btn-accent')?.textContent, sent: window.__submits.slice() }));
      ok(`${tag} · pedido recebido com o nome digitado`, receipt.title === 'Pedido recebido pela loja' && /Ana Fictícia/.test(receipt.who) && receipt.sent.join() === 'Ana Fictícia', JSON.stringify({ who: receipt.who, sent: receipt.sent }));
      ok(`${tag} · etapas do pedido (entrega)`, receipt.steps.join('>') === 'Recebido>Confirmado>Em preparação>Pronto para entrega>Saiu para entrega>Concluído' && receipt.now === 'Recebido', receipt.steps.join('>'));
      ok(`${tag} · entrega e pagamento claros`, /Entrega em Rua Fictícia, 20/.test(receipt.facts) && /Pix, pago na entrega/.test(receipt.facts) && /Nada foi cobrado/.test(receipt.facts), receipt.facts);
      ok(`${tag} · WhatsApp só como opção`, !receipt.bigWa && receipt.waLink && receipt.primary === 'Acompanhar pedido', JSON.stringify({ bigWa: receipt.bigWa, waLink: receipt.waLink, primary: receipt.primary }));
      if (out) await page.screenshot({ path: path.join(out, `compra-recebido-${tag}.png`), fullPage: true });
      // 2) A loja avança o pedido; "Meus pedidos" mostra a etapa com o mesmo nome do painel.
      await page.evaluate(() => { const o = Object.values(window.__orders)[0]; o.orderStatus = 'preparando'; });
      await page.evaluate(() => document.querySelector('[data-go="orders"]').click());
      await kit.sleep(700);
      const list = await page.evaluate(() => ({ pill: document.querySelector('.sf-order .sf-pill')?.textContent, now: document.querySelector('.sf-order .sf-track [aria-current]')?.textContent, updated: /Atualizado às/.test(document.querySelector('.sf-page > .sf-muted')?.textContent || '') }));
      ok(`${tag} · acompanhamento atualiza a etapa`, list.pill === 'Em preparação' && list.now === 'Em preparação' && list.updated, JSON.stringify(list));
      if (out) await page.screenshot({ path: path.join(out, `compra-acompanhar-${tag}.png`), fullPage: true });
      // 3) Envio falha; a cliente corrige o nome: nada é reenviado com o nome antigo e não sai pedido duplicado.
      await backToStore(page);
      await page.waitForSelector('[data-add]:not([disabled])', { timeout: 8000 });
      await addAndCheckout(page);
      await fill(page, { name: 'Bruno Teste', mode: 'pickup', pay: 'dinheiro' });
      await page.evaluate(() => { window.__failNext = 'unavailable'; });
      await submit(page); await kit.sleep(700);
      const pending = await page.evaluate(() => ({ text: document.querySelector('#sf-checkout')?.textContent.replace(/\s+/g, ' '), edit: !!document.querySelector('[data-pending-edit]') }));
      ok(`${tag} · envio pendente mostra o que será enviado`, /Bruno Teste/.test(pending.text) && pending.edit, pending.text?.slice(0, 120));
      if (out) await page.screenshot({ path: path.join(out, `compra-pendente-${tag}.png`), fullPage: true });
      await page.click('[data-pending-edit]'); await kit.sleep(600);
      await page.waitForSelector('#sf-checkout input[name="name"]', { timeout: 5000 });
      await fill(page, { name: 'Bruno Exemplo', mode: 'pickup', pay: 'dinheiro' });
      await submit(page);
      await page.waitForSelector('.sf-receipt', { timeout: 8000 });
      const fixed = await page.evaluate(() => ({ sent: window.__submits.slice(), who: document.querySelector('.sf-receipt > p')?.textContent, facts: document.querySelector('.sf-receipt .sf-facts')?.textContent.replace(/\s+/g, ' ') }));
      ok(`${tag} · nome corrigido chega à loja, sem duplicar`, fixed.sent.join() === 'Ana Fictícia,Bruno Exemplo' && /Bruno Exemplo/.test(fixed.who) && /Retirada em Rua Exemplo, 100/.test(fixed.facts) && /Dinheiro, pago na retirada/.test(fixed.facts), JSON.stringify(fixed));
      // 4) O envio chegou à loja, mas a resposta se perdeu: corrigir mostra o pedido que já existe (não cria outro).
      await backToStore(page);
      await page.waitForSelector('[data-add]:not([disabled])', { timeout: 8000 });
      await addAndCheckout(page);
      await fill(page, { name: 'Carla Teste', mode: 'pickup', pay: 'pix' });
      await page.evaluate(() => { window.__failNext = 'commit-then-drop'; });
      await submit(page); await kit.sleep(700);
      await page.click('[data-pending-edit]'); await kit.sleep(700);
      const kept = await page.evaluate(() => ({ receipt: !!document.querySelector('.sf-receipt'), who: document.querySelector('.sf-receipt > p')?.textContent, sent: window.__submits.slice() }));
      ok(`${tag} · envio que já tinha chegado não é duplicado`, kept.receipt && /Carla Teste/.test(kept.who || '') && kept.sent.filter(n => n === 'Carla Teste').length === 1, JSON.stringify(kept));
      // As falhas de rede deste roteiro são de propósito: o registro "[Catalog Order] create failed" é esperado.
      const real = errors.filter(e => !/\[Catalog Order\] create failed/.test(e));
      ok(`${tag} · sem erros na página`, !real.length, real.slice(0, 2).join(' / '));
      await page.close();
    }
  } finally { await browser.close(); http.close(); }
  const fails = results.filter(r => !r).length;
  console.log(fails ? `${fails} falha(s)` : 'Tudo certo na jornada de compra.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
