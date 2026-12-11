'use strict';
// "Clientes e acessos" da Loja Online (V242.27) no shell real, com clientes fictícios e o servidor simulado.
// Confere: aba só com a liberação, situação de cada cliente, busca, filtros, link de primeiro acesso com WhatsApp e
// cópia, releitura depois de gerar o link, aviso sem permissão, contraste nos dois temas e celular sem rolagem lateral.
// Uso: node scripts/audit-clientes-acessos.cjs [pasta-de-capturas]
const fs = require('node:fs'), path = require('node:path');
const kit = require('./loja-qa-kit.cjs');
const out = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (out) fs.mkdirSync(out, { recursive: true });
const NOW = Date.now(), at = min => new Date(NOW + min * 60000).toISOString();
const CLIENTS = [
  { id: 'qa-ana', nome: 'Ana Fictícia', telefone: '(11) 90000-0001' },
  { id: 'qa-bruno', nome: 'Bruno Exemplo', telefone: '(11) 90000-0002' },
  { id: 'qa-carla', nome: 'Carla Teste', telefone: '(11) 90000-0003' },
  { id: 'qa-diego', nome: 'Diego Modelo', telefone: '(11) 90000-0004' },
  { id: 'qa-elisa', nome: 'Elisa Demo', telefone: '(11) 90000-0005' },
  { id: 'qa-fabio', nome: 'Fábio Amostra', telefone: '' },
];
const ROWS = [
  { clientId: 'qa-bruno', access: 'none', openLink: { purpose: 'activate', expiresAt: at(60 * 20) }, resetRequestedAt: null },
  { clientId: 'qa-carla', access: 'active', activatedAt: at(-60 * 24 * 9), lastLoginAt: at(-90), openLink: null, resetRequestedAt: null },
  { clientId: 'qa-diego', access: 'active', activatedAt: at(-60 * 24 * 30), lastLoginAt: null, openLink: null, resetRequestedAt: at(-25) },
  { clientId: 'qa-elisa', access: 'blocked', activatedAt: at(-60 * 24 * 60), openLink: null, resetRequestedAt: null },
];

function contrast(scope) {
  const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
  const bg = el => { for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > .9)) return c; } return [255, 255, 255]; };
  const rows = [];
  for (const sel of ['h2', '.lo-panel-head p', '.sca-search input', '.sca-chip', '.sca-chip[aria-pressed="true"]', '.sca-chip b', '.sca-person-main b', '.sca-person-main small', '.sca-person-note', '.sca-pill[data-tone="pos"]', '.sca-pill[data-tone="info"]', '.sca-pill[data-tone="warn"]', '.sca-pill[data-tone="neg"]', '.sca-pill[data-tone="muted"]', '.sca-person .lo-btn-primary', '.sca-person .lo-btn-quiet']) {
    const el = document.querySelector(scope + ' ' + sel); if (!el || !el.getClientRects().length) continue;
    const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg(el)), r = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    rows.push([sel, Math.round(r * 100) / 100]);
  }
  return rows;
}

async function open(browser, base, { width, theme, canEdit = true }) {
  const { page, errors } = await kit.openAdmin(browser, base, { width, height: width < 700 ? 844 : 900, theme });
  await page.evaluate((clients, rows, canEdit) => {
    window.Clientes = { ...(window.Clientes || {}), listar: () => clients, obter: id => clients.find(c => c.id === id), scopedScreen: () => false, canEdit: () => canEdit };
    const state = new Map(rows.map(r => [r.clientId, structuredClone(r)])), base = window.FirebaseCallable;
    window.__access = [];
    window.FirebaseCallable = async (name, data) => {
      if (name !== 'manageStoreCustomerAccess') return base(name, data);
      window.__access.push(data.action + (data.clientId ? ':' + data.clientId : ''));
      await new Promise(r => setTimeout(r, 60));
      if (data.action === 'pilot') return { data: { pilot: { storefront: true, consumerAccess: true }, workspaceGeneration: 0 } };
      if (data.action === 'overview') return { data: { clients: [...state.values()], truncated: false } };
      if (data.action === 'resetRequests') return { data: { requests: [] } };
      const c = clients.find(x => x.id === data.clientId), r = state.get(data.clientId);
      if (data.action === 'status') return { data: { maskedPhone: '(11) •••••-' + String(c.telefone).slice(-4), phoneValid: !!c.telefone, account: r && r.access !== 'none' ? { status: r.access === 'blocked' ? 'revoked' : 'active', activatedAt: r.activatedAt, lastLoginAt: r.lastLoginAt || null, phoneMatches: true } : null, openLink: r?.openLink || null, resetRequestedAt: r?.resetRequestedAt || null } };
      if (data.action === 'issueLink') {
        const purpose = r && r.access !== 'none' ? 'reset' : 'activate', expiresAt = new Date(Date.now() + 86400000).toISOString();
        state.set(data.clientId, { ...(r || { clientId: data.clientId, access: 'none', resetRequestedAt: null }), openLink: { purpose, expiresAt }, resetRequestedAt: null });
        return { data: { token: 'qa-token', purpose, expiresAt, path: 'catalogo.html?loja=qa-loja#ativar=qa-token-ficticio', firstName: c.nome.split(' ')[0], storeName: 'Doceria Aurora' } };
      }
      return { data: { ok: true } };
    };
  }, CLIENTS, ROWS, canEdit);
  await page.addScriptTag({ url: base + '/js/store-customer-access-admin.js' });
  // Troca de aba redesenha a vista: é quando o painel confere a liberação e mostra a aba.
  await page.click('#store-v2 .lo-tabs [data-v="design"]');
  await page.waitForSelector('#store-v2 [data-store-customers-tab]:not([hidden])', { timeout: 8000 });
  await page.click('#store-v2 [data-store-customers-tab]');
  await page.waitForSelector('#store-v2 .sca-person, #store-v2 .sca-people .sca-muted', { timeout: 8000 });
  await kit.sleep(300);
  return { page, errors };
}

(async () => {
  const { server, base } = await kit.serve(), browser = await kit.launch();
  const results = [], ok = (name, pass, info = '') => { results.push(pass); console.log(`${pass ? 'OK   ' : 'FALHA'} ${name}${info ? '  ' + info : ''}`); };
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const label = `${width < 700 ? 'celular' : 'computador'} · ${theme === 'dark' ? 'escuro' : 'claro'}`;
      const { page, errors } = await open(browser, base, { width, theme });
      const view = await page.evaluate(() => ({
        rows: [...document.querySelectorAll('#store-v2 .sca-person')].map(li => li.querySelector('b').textContent + ' = ' + li.querySelector('.sca-pill').textContent + ' / ' + li.querySelector('.lo-btn').textContent),
        chips: Object.fromEntries([...document.querySelectorAll('#store-v2 .sca-chip')].map(b => [b.dataset.scaFilter, +b.querySelector('b').textContent])),
        overflow: document.documentElement.scrollWidth > innerWidth + 1, calls: window.__access.filter(a => a === 'overview').length,
      }));
      ok(`${label} · situação de cada cliente, quem precisa de ação primeiro`, view.rows.join('|') === ['Diego Modelo = Pediu nova senha / Gerar link de nova senha', 'Ana Fictícia = Sem acesso / Gerar link de acesso', 'Fábio Amostra = Sem celular / Ver acesso', 'Bruno Exemplo = Convite enviado / Reenviar link', 'Elisa Demo = Bloqueado / Liberar acesso', 'Carla Teste = Acesso ativo / Gerenciar'].join('|'), JSON.stringify(view.rows));
      ok(`${label} · filtros com contagem`, JSON.stringify(view.chips) === JSON.stringify({ all: 6, none: 2, invited: 1, active: 1, reset: 1, blocked: 1 }), JSON.stringify(view.chips));
      ok(`${label} · uma única leitura da situação`, view.calls === 1, `overview: ${view.calls}`);
      ok(`${label} · sem rolagem lateral`, !view.overflow);
      const low = (await page.evaluate(contrast, '#store-v2 .sca-people')).filter(([, r]) => r < 4.5);
      ok(`${label} · contraste ≥ 4,5:1`, !low.length, JSON.stringify(low));
      if (out) await page.screenshot({ path: path.join(out, `clientes-acessos-${width}-${theme}.png`) });
      if (theme === 'dark' || width === 1280) {
        await page.type('#store-v2 [data-sca-q]', 'brú');
        await kit.sleep(350);
        const found = await page.evaluate(() => [...document.querySelectorAll('#store-v2 .sca-person b')].map(b => b.textContent));
        await page.click('#store-v2 [data-sca-q]', { clickCount: 3 }); await page.keyboard.press('Backspace');
        await page.type('#store-v2 [data-sca-q]', '0003');
        await kit.sleep(350);
        const byPhone = await page.evaluate(() => [...document.querySelectorAll('#store-v2 .sca-person b')].map(b => b.textContent));
        ok(`${label} · busca por nome (sem acento) e por telefone`, found.join() === 'Bruno Exemplo' && byPhone.join() === 'Carla Teste', JSON.stringify({ found, byPhone }));
        await page.click('#store-v2 [data-sca-q]', { clickCount: 3 }); await page.keyboard.press('Backspace');
        await kit.sleep(300);
        await page.click('#store-v2 [data-sca-filter="invited"]');
        const invited = await page.evaluate(() => [...document.querySelectorAll('#store-v2 .sca-person b')].map(b => b.textContent));
        await page.click('#store-v2 [data-sca-filter="all"]');
        ok(`${label} · filtro "Convite enviado"`, invited.join() === 'Bruno Exemplo', JSON.stringify(invited));
        // Primeiro acesso da Ana: janela de sempre, link com WhatsApp e cópia; o painel relê sozinho.
        await page.click('#store-v2 [data-sca-open="qa-ana"]');
        await page.waitForSelector('#modal .sca-sheet [data-sca="link"]:not([disabled])', { timeout: 5000 });
        await page.click('#modal [data-sca="link"]');
        await page.waitForSelector('#modal [data-sca-url]', { timeout: 5000 });
        const link = await page.evaluate(() => ({ wa: document.querySelector('#modal [data-sca-wa]')?.href || '', url: document.querySelector('#modal [data-sca-url]')?.value, copy: !!document.querySelector('#modal [data-sca="copy"]'), title: document.querySelector('#modal #sca-link-title')?.textContent }));
        ok(`${label} · link de primeiro acesso com WhatsApp e cópia`, /(wa\.me\/|phone=)5511900000001/.test(link.wa) && /ativar=qa-token-ficticio/.test(link.url) && link.copy && link.title === 'Link de primeiro acesso', JSON.stringify({ ...link, wa: link.wa.slice(0, 40) }));
        if (out) await page.screenshot({ path: path.join(out, `clientes-acessos-${width}-${theme}-link.png`) });
        await page.click('#modal [data-sca="close"].icon-btn');
        await kit.sleep(400);
        const after = await page.evaluate(() => ({ ana: [...document.querySelectorAll('#store-v2 .sca-person')].find(li => li.textContent.includes('Ana Fictícia'))?.querySelector('.sca-pill')?.textContent, calls: window.__access.filter(a => a === 'overview').length }));
        ok(`${label} · depois do link, Ana aparece como "Convite enviado"`, after.ana === 'Convite enviado' && after.calls === 2, JSON.stringify(after));
      }
      ok(`${label} · sem erros na página`, !errors.length, errors.slice(0, 2).join(' / '));
      await page.close();
    }
    const { page, errors } = await open(browser, base, { width: 390, theme: 'light', canEdit: false });
    const msg = await page.evaluate(() => document.querySelector('#store-v2 .sca-people')?.textContent || '');
    ok('sem permissão de editar clientes · explica e não lista ninguém', /peça ao dono/.test(msg) && !/Ana Fictícia/.test(msg));
    ok('sem permissão · sem erros', !errors.length, errors.join(' / '));
    await page.close();
  } finally { await browser.close(); server.close(); }
  const fails = results.filter(r => !r).length;
  console.log(fails ? `${fails} falha(s)` : 'Tudo certo em Clientes e acessos.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
