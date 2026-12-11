// VECONI — aviso de pedido novo da Loja Online (V242.27).
// Não abre listener nem faz leitura própria no Firebase: o servidor já grava o sinal syncMetadata/last-sync a cada pedido,
// o Sync baixa os pedidos e dispara "cloud-data-updated". Aqui só se compara o que chegou com o que já se conhecia:
// contador no menu (celular e computador), aviso dentro do app com acesso ao pedido, contador no ícone do app instalado
// e a marca de "não visto" (guardada só neste aparelho).
(function () {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  // Sem login não há empresa ativa: getCurrentBusinessId lança erro, então tratamos como vazio.
  const currentBusiness = () => { try { return window.BusinessContext?.getCurrentBusinessId?.() || ''; } catch { return ''; } };
  const business = () => currentBusiness() || window.FirebaseSession?.businessId || window.FirebaseSession?.profile?.businessId || window.DB?.getBusinessId?.() || '';
  const user = () => window.FirebaseSession?.user?.uid || 'local';
  const isV2 = o => window.OnlineOrderModel?.isV2?.(o) === true;
  const TERMINAL = ['entregue', 'cancelado', 'expirado'];
  let scope = '', known = null, seen = null, baseTitle = '', hideTimer = 0, lastCount = -1;

  function orders() {
    const data = window.DB?.readForView?.() || window.DB?.carregar?.() || {}, id = business();
    return (data.catalogOrders || []).filter(o => isV2(o) && !o.deletedAt && (!o.businessId || o.businessId === id) && window.Visitas?.canReadOrder?.(o) !== false);
  }
  const fresh = () => orders().filter(o => o.orderStatus === 'recebido');
  const storageKey = () => `veconi:ordersSeen:v1:${business()}:${user()}`;
  // "Visto" = aberto ou atendido neste aparelho. Pedidos anteriores ao primeiro uso contam como vistos (sem enxurrada de avisos).
  function loadSeen() {
    if (seen && seen.key === storageKey()) return seen;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(storageKey()) || 'null'); } catch { saved = null; }
    seen = { key: storageKey(), since: saved?.since || new Date().toISOString(), ids: new Set(Array.isArray(saved?.ids) ? saved.ids : []) };
    if (!saved) persist();
    return seen;
  }
  function persist() { try { localStorage.setItem(seen.key, JSON.stringify({ since: seen.since, ids: [...seen.ids].slice(-300) })); } catch { /* armazenamento cheio: a marca vale até fechar o app */ } }
  function isUnseen(o) {
    if (!o || TERMINAL.includes(o.orderStatus)) return false;
    const s = loadSeen();
    return !s.ids.has(o.id) && String(o.createdAt || '') >= s.since;
  }
  function markSeen(id) {
    if (!id) return;
    const s = loadSeen();
    if (s.ids.has(id)) return;
    s.ids.add(id); persist();
  }

  /* ---------- Contadores ---------- */
  function badges(count) {
    const text = count > 99 ? '99+' : String(count);
    document.querySelectorAll('[data-mobile-orders-count]').forEach(el => { el.hidden = count < 1; el.textContent = text; });
    document.querySelectorAll('a[data-route="pedidos"]').forEach(link => {
      if (link.querySelector('[data-mobile-orders-count]')) return;
      let el = link.querySelector('[data-vo-nav-count]');
      if (!el) { el = document.createElement('span'); el.className = 'vo-nav-count'; el.dataset.voNavCount = ''; link.append(el); }
      el.hidden = count < 1; el.textContent = text;
      el.setAttribute('aria-label', `${count} ${count === 1 ? 'pedido novo' : 'pedidos novos'}`);
    });
    document.querySelectorAll('.topbar .menu-btn').forEach(button => { if (count > 0) button.dataset.voDot = ''; else delete button.dataset.voDot; });
    if (!baseTitle) baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
    document.title = count > 0 ? `(${text}) ${baseTitle}` : baseTitle;
    // Contador no ícone do app instalado (PWA). Gratuito e local; navegadores sem suporte ignoram.
    try { if (count > 0) navigator.setAppBadge?.(count)?.catch?.(() => {}); else navigator.clearAppBadge?.()?.catch?.(() => {}); } catch { /* sem suporte */ }
  }

  /* ---------- Aviso dentro do app ---------- */
  function host() {
    let el = document.querySelector('#vo-alert');
    if (!el) { el = document.createElement('div'); el.id = 'vo-alert'; el.className = 'vo-alert'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.append(el); }
    return el;
  }
  function hide() { clearTimeout(hideTimer); const el = document.querySelector('#vo-alert'); if (el) { el.hidden = true; el.innerHTML = ''; } }
  function announce(list) {
    if (!list.length) return;
    const one = list.length === 1 ? list[0] : null, el = host();
    const title = one ? 'Novo pedido na loja' : `${list.length} pedidos novos na loja`;
    const line = one ? `${esc(one.customerName || 'Cliente')} · ${esc(one.publicOrderNumber || '')} · ${one.kind === 'points_redemption' ? 'resgate em pontos' : money(one.total)}` : 'Aguardando confirmação.';
    el.hidden = false;
    el.innerHTML = `<span class="vo-alert-icon" aria-hidden="true"><i data-lucide="bell-ring"></i></span><div><b>${title}</b><span>${line}</span></div>
      <button type="button" class="vo-alert-open" data-vo-alert-open="${one ? esc(one.id) : ''}">${one ? 'Ver pedido' : 'Ver pedidos'}</button><button type="button" class="vo-alert-close" data-vo-alert-close aria-label="Fechar aviso">×</button>`;
    window.lucide?.createIcons?.();
    clearTimeout(hideTimer); hideTimer = setTimeout(hide, 20000);
    try { if (document.visibilityState === 'visible') navigator.vibrate?.(120); } catch { /* sem suporte */ }
  }
  function route() { return document.getElementById('app')?.dataset.route || String(location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0]; }
  function open(id) {
    hide();
    const go = () => { if (id) window.OnlineOrdersUI?.openOrder?.(id); };
    if (route() === 'pedidos') return go();
    if (window.Router?.ir) window.Router.ir('pedidos'); else location.hash = '#/pedidos';
    setTimeout(go, 160);
  }
  document.addEventListener('click', event => {
    const target = event.target.closest?.('[data-vo-alert-open],[data-vo-alert-close]');
    if (!target) return;
    if (target.hasAttribute('data-vo-alert-close')) hide(); else open(target.dataset.voAlertOpen);
  });

  /* ---------- Atualização ---------- */
  function update() {
    const id = business();
    if (!id || !window.DB) return;
    const key = `${id}:${user()}`;
    if (key !== scope) { scope = key; known = null; seen = null; hide(); }
    const list = fresh(), count = list.length;
    if (count !== lastCount) { lastCount = count; badges(count); }
    const s = loadSeen();
    if (known === null) {
      // Primeira leitura desta sessão: um resumo só do que chegou e ainda não foi visto.
      known = new Set(list.map(o => o.id));
      const waiting = list.filter(isUnseen), flag = `veconi:ordersAnnounced:${key}`;
      try { if (waiting.length && !sessionStorage.getItem(flag)) { sessionStorage.setItem(flag, '1'); announce(waiting); } } catch { /* sessão sem armazenamento */ }
      return;
    }
    const arrived = list.filter(o => !known.has(o.id) && !s.ids.has(o.id));
    known = new Set(list.map(o => o.id));
    if (arrived.length) announce(arrived);
  }
  let pending = 0;
  const schedule = () => { clearTimeout(pending); pending = setTimeout(update, 80); };
  addEventListener('cloud-data-updated', event => { const name = event.detail?.collection; if (!name || name === 'catalogOrders' || name === 'all') schedule(); });
  for (const name of ['firebase-auth-ready', 'business-context-changed', 'hashchange', 'veconi-spaces-ready']) addEventListener(name, schedule);
  addEventListener('firebase-session-cleared', () => { scope = ''; known = null; seen = null; lastCount = -1; hide(); badges(0); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(update, 1500)); else setTimeout(update, 1500);

  window.OnlineOrderAlerts = Object.freeze({ isUnseen, markSeen, update, count: () => fresh().length });
})();
