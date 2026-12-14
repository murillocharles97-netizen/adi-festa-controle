/* VECONI Controle de Caixa — integração leve com o PDV.
 * Sem listeners do Firestore e sem consultas recorrentes: o estado do caixa vem da
 * callable cashRegisterCommand quando o PDV abre (no máximo a cada 60 s) e após cada ação.
 * Com o controle desligado, o PDV funciona exatamente como antes; o troco fica disponível
 * como cálculo opcional e recolhido, sem etapa nova. */
(function () {
  'use strict';
  const Model = window.CashRegisterModel;
  if (!Model) return;
  const TTL = 60000, state = { overview: new Map(), loading: new Map(), tender: { receivedCents: null, open: false }, choice: { terminalId: '', cardKind: '', pixDestinationId: '' } };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const money = Model.formatMoney;
  const businessId = () => window.DB?.getBusinessId?.() || window.FirebaseSession?.businessId || '';
  const uid = () => window.FirebaseSession?.user?.uid || '';
  const cacheKey = spaceId => `veconi:cash:v1:${uid()}:${businessId()}:${spaceId}`;
  const registerKey = spaceId => `veconi:cash-register:v1:${uid()}:${businessId()}:${spaceId}`;
  // Mesmo Espaço de vendas que o checkout usa (SpaceContext.salesId).
  const currentSpace = () => String(window.SpaceContext?.salesId?.() || '').trim();

  async function call(kind, data = {}) {
    if (!window.FirebaseCallable) throw Error('Conecte-se para usar o Controle de Caixa.');
    const result = await window.FirebaseCallable('cashRegisterCommand', { kind, businessId: businessId(), ...data });
    return result.data;
  }
  function readCache(spaceId) {
    if (state.overview.has(spaceId)) return state.overview.get(spaceId);
    try { const value = JSON.parse(localStorage.getItem(cacheKey(spaceId)) || 'null'); if (value?.spaceId === spaceId) { state.overview.set(spaceId, value); return value; } } catch {}
    return null;
  }
  function remember(value) {
    const stored = { ...value, cachedAt: Date.now() };
    state.overview.set(value.spaceId, stored);
    try { localStorage.setItem(cacheKey(value.spaceId), JSON.stringify(stored)); } catch {}
    dispatchEvent(new CustomEvent('cash-register-changed', { detail: { spaceId: value.spaceId } }));
    return stored;
  }
  async function overview(spaceId = currentSpace(), { force = false } = {}) {
    if (!spaceId) return null;
    const cached = readCache(spaceId);
    if (!force && cached && Date.now() - cached.cachedAt < TTL) return cached;
    if (navigator.onLine === false) return cached;
    if (state.loading.has(spaceId)) return state.loading.get(spaceId);
    const promise = call('overview', { spaceId }).then(remember).catch(error => { if (cached) return cached; throw error; }).finally(() => state.loading.delete(spaceId));
    state.loading.set(spaceId, promise);
    return promise;
  }
  function selectedRegister(info) {
    const registers = (info?.registers || []).filter(item => item.active);
    if (!registers.length) return null;
    let id = '';
    try { id = localStorage.getItem(registerKey(info.spaceId)) || ''; } catch {}
    return registers.find(item => item.id === id) || registers.find(item => item.openSessionId) || registers[0];
  }
  function selectRegister(spaceId, registerId) { try { localStorage.setItem(registerKey(spaceId), registerId); } catch {} dispatchEvent(new CustomEvent('cash-register-changed', { detail: { spaceId } })); }
  function status(spaceId = currentSpace()) {
    const info = readCache(spaceId), mode = info?.config?.mode || 'off';
    if (!info || mode === 'off') return { active: false, mode: 'off', info };
    const register = selectedRegister(info);
    return { active: true, mode, info, register, sessionId: register?.openSessionId || null, open: Boolean(register?.openSessionId) };
  }

  // --- Troco e instrumento no carrinho -------------------------------------
  const dueCents = () => Math.round(Number(document.querySelector('#manual-total')?.value || 0) * 100);
  const method = () => document.querySelector('#sale-payment-method')?.value || window.CheckoutPaymentMethod || 'pix';
  function chips(name, options, selected) {
    return `<div class="cash-chips" role="group" aria-label="${esc(name)}">${options.map(([value, label]) => `<button type="button" class="cash-chip${value === selected ? ' is-active' : ''}" data-cash-choice="${esc(name)}" data-value="${esc(value)}" aria-pressed="${value === selected}">${esc(label)}</button>`).join('')}</div>`;
  }
  function tenderMarkup() {
    const st = status(), m = method(), due = dueCents(), config = st.info?.config || {};
    if (m === 'dinheiro') {
      const expanded = st.active || state.tender.open, calc = Model.change(due, state.tender.receivedCents);
      if (!expanded) return `<button type="button" class="cash-tender-toggle" data-cash-tender-open>Calcular troco</button>`;
      const notes = Model.suggestions(due);
      return `<div class="cash-tender" aria-live="polite"><div class="cash-tender-row"><label for="cash-received">Valor recebido</label><input id="cash-received" inputmode="decimal" autocomplete="off" placeholder="${esc(money(due))}" value="${calc.informed ? esc((calc.receivedCents / 100).toFixed(2).replace('.', ',')) : ''}"></div>
        <div class="cash-chips" role="group" aria-label="Atalhos de valor"><button type="button" class="cash-chip" data-cash-received="${due}">Valor exato</button>${notes.map(v => `<button type="button" class="cash-chip" data-cash-received="${v}">${esc(money(v))}</button>`).join('')}</div>
        <div class="cash-tender-result ${calc.sufficient ? '' : 'is-short'}">${!calc.informed ? `<span>Devido</span><b>${esc(money(due))}</b>` : calc.sufficient ? `<span>Troco a devolver</span><b>${esc(money(calc.changeCents))}</b>` : `<span>Faltam</span><b>${esc(money(calc.missingCents))}</b>`}</div>
        ${calc.informed && !calc.sufficient ? '<p class="cash-tender-warning" role="alert">Valor recebido menor que o devido.</p>' : ''}</div>`;
    }
    if (!st.active) return '';
    if (m === 'cartao') {
      const terminals = (config.terminals || []).filter(t => t.active);
      if (!terminals.length) return `<div class="cash-tender">${chips('cardKind', [['credit', 'Crédito'], ['debit', 'Débito']], state.choice.cardKind)}</div>`;
      if (!terminals.some(t => t.id === state.choice.terminalId)) state.choice.terminalId = terminals.length === 1 ? terminals[0].id : '';
      const terminal = terminals.find(t => t.id === state.choice.terminalId), kinds = terminal ? [terminal.credit && ['credit', 'Crédito'], terminal.debit && ['debit', 'Débito']].filter(Boolean) : [['credit', 'Crédito'], ['debit', 'Débito']];
      return `<div class="cash-tender">${terminals.length > 1 ? chips('terminalId', terminals.map(t => [t.id, t.name]), state.choice.terminalId) : `<small class="cash-tender-hint">Maquininha: ${esc(terminals[0].name)}</small>`}${chips('cardKind', kinds, state.choice.cardKind)}</div>`;
    }
    if (m === 'pix') {
      const destinations = (config.pixDestinations || []).filter(p => p.active);
      if (destinations.length > 1) {
        if (!destinations.some(p => p.id === state.choice.pixDestinationId)) state.choice.pixDestinationId = destinations[0].id;
        return `<div class="cash-tender">${chips('pixDestinationId', destinations.map(p => [p.id, p.name]), state.choice.pixDestinationId)}</div>`;
      }
    }
    return '';
  }
  const failed = new Map();
  function ensureOverview(spaceId) {
    if (!spaceId || readCache(spaceId) || state.loading.has(spaceId) || navigator.onLine === false || !uid()) return;
    if (Date.now() - (failed.get(spaceId) || 0) < 300000) return;
    overview(spaceId).catch(() => failed.set(spaceId, Date.now()));
  }
  function renderTender() {
    ensureOverview(currentSpace());
    document.querySelectorAll('[data-cash-tender-slot]').forEach(slot => {
      const html = tenderMarkup(), focused = document.activeElement?.id === 'cash-received' && slot.contains(document.activeElement);
      if (focused) { // Não troca o campo enquanto o usuário digita; só atualiza o resultado.
        const temp = document.createElement('div'); temp.innerHTML = html;
        const next = temp.querySelector('.cash-tender-result'), current = slot.querySelector('.cash-tender-result');
        if (next && current) current.replaceWith(next);
        slot.querySelector('.cash-tender-warning')?.remove();
        const warning = temp.querySelector('.cash-tender-warning'); if (warning) slot.querySelector('.cash-tender')?.append(warning);
        return;
      }
      slot.innerHTML = html; slot.hidden = !html;
    });
    document.querySelectorAll('[data-cash-entry]').forEach(el => { el.outerHTML = entryMarkup(); });
  }
  function resetTender() { state.tender = { receivedCents: null, open: false }; state.choice.cardKind = ''; renderTender(); }

  // Com um único destino Pix ativo, ele é o destino; com vários, vale a escolha feita no carrinho.
  function pixDestination(st) {
    const destinations = (st.info?.config?.pixDestinations || []).filter(p => p.active);
    if (destinations.length === 1) return destinations[0].id;
    return destinations.some(p => p.id === state.choice.pixDestinationId) ? state.choice.pixDestinationId : destinations[0]?.id || '';
  }
  // Campos gravados na venda. Lança erro (validação) quando a venda não pode seguir.
  function checkoutFields({ spaceId, paymentMethod, status: saleStatus, totalCents }) {
    const st = status(spaceId), fields = {};
    if (paymentMethod === 'dinheiro' && state.tender.receivedCents !== null) {
      const calc = Model.change(totalCents, state.tender.receivedCents);
      if (!calc.sufficient) throw Error(`Valor recebido menor que o devido. Faltam ${money(calc.missingCents)}.`);
      Object.assign(fields, { receivedCents: calc.receivedCents, changeCents: calc.changeCents, cashPortionCents: totalCents });
    }
    if (st.active) {
      if (!st.open) {
        if (st.mode === 'required' && saleStatus !== 'prior') {
          if (navigator.onLine !== false) throw Object.assign(Error('Abra o caixa antes de registrar vendas neste Espaço. O carrinho foi preservado.'), { code: 'cash-closed' });
          Object.assign(fields, { sessionId: null, offlineWithoutSession: true });
        }
      } else Object.assign(fields, { sessionId: st.sessionId, registerId: st.register.id, deviceRegisterSelection: true });
      if (fields.sessionId && paymentMethod === 'cartao') {
        const terminals = (st.info.config.terminals || []).filter(t => t.active);
        const terminalId = terminals.length === 1 ? terminals[0].id : terminals.some(t => t.id === state.choice.terminalId) ? state.choice.terminalId : '';
        if (terminals.length && !terminalId) throw Error('Escolha a maquininha usada no pagamento.');
        if (!state.choice.cardKind) throw Error('Escolha crédito ou débito.');
        Object.assign(fields, { terminalId: terminalId || null, cardKind: state.choice.cardKind });
      }
      if (fields.sessionId && paymentMethod === 'pix') { const id = pixDestination(st); if (id) fields.pixDestinationId = id; }
    }
    return Object.keys(fields).length ? { version: Model.VERSION, ...fields } : null;
  }
  // Normaliza o contexto dentro de Vendas.registrar: o total canônico confere o troco de novo.
  function saleFields(context, totalCents) {
    if (!context || typeof context !== 'object') return {};
    const allowed = ['version', 'sessionId', 'registerId', 'terminalId', 'cardKind', 'pixDestinationId', 'receivedCents', 'changeCents', 'cashPortionCents', 'offlineWithoutSession', 'deviceRegisterSelection'];
    const clean = Object.fromEntries(allowed.filter(key => context[key] !== undefined && context[key] !== null && context[key] !== '').map(key => [key, context[key]]));
    const out = { cashRegister: clean };
    if (Number.isSafeInteger(clean.receivedCents)) {
      const calc = Model.change(totalCents, clean.receivedCents);
      if (!calc.sufficient) throw Error('Valor recebido menor que o total da venda. Nenhuma venda foi registrada.');
      clean.changeCents = calc.changeCents; clean.cashPortionCents = totalCents;
      out.valorRecebido = clean.receivedCents / 100; out.troco = calc.changeCents / 100;
    }
    return out;
  }
  // Recebimento de Fiado: mesma sessão; troco só sobre o valor em dinheiro.
  function receiptFields({ spaceId, paymentMethod, amountCents, deliveredCents = null }) {
    const st = status(spaceId), fields = {};
    if (paymentMethod === 'cash' && Number.isSafeInteger(deliveredCents)) {
      const calc = Model.change(amountCents, deliveredCents);
      if (!calc.sufficient) throw Error(`Valor entregue menor que o recebido. Faltam ${money(calc.missingCents)}.`);
      Object.assign(fields, { receivedCents: deliveredCents, changeCents: calc.changeCents, cashPortionCents: amountCents });
    }
    if (st.active && st.open) {
      Object.assign(fields, { sessionId: st.sessionId, registerId: st.register.id });
      if (paymentMethod === 'pix') { const id = pixDestination(st); if (id) fields.pixDestinationId = id; }
    } else if (st.active && st.mode === 'required') {
      if (navigator.onLine !== false) throw Object.assign(Error('Abra o caixa antes de receber neste Espaço.'), { code: 'cash-closed' });
      Object.assign(fields, { sessionId: null, offlineWithoutSession: true });
    }
    return Object.keys(fields).length ? { version: Model.VERSION, ...fields } : null;
  }

  function entryMarkup() {
    const st = status();
    if (!st.active) return '<span data-cash-entry hidden></span>';
    const label = st.open ? `Caixa aberto · ${st.register?.name || ''}` : st.mode === 'required' ? 'Caixa fechado · abrir' : 'Caixa fechado';
    return `<button type="button" class="cash-entry ${st.open ? 'is-open' : 'is-closed'}" data-cash-entry data-cash-open-panel aria-label="${esc(label)}"><span class="cash-entry-dot" aria-hidden="true"></span><span>${esc(label)}</span></button>`;
  }

  // --- Carregamento sob demanda da área completa ------------------------------
  let uiPromise = null;
  const loadAsset = (tag, attrs) => new Promise((resolve, reject) => { const el = document.createElement(tag); Object.assign(el, attrs); el.onload = resolve; el.onerror = () => { el.remove(); reject(Error('Falha ao carregar o Controle de Caixa.')); }; document.head.append(el); });
  function loadUI() {
    if (window.CashRegisterUI) return Promise.resolve(window.CashRegisterUI);
    if (!uiPromise) uiPromise = Promise.all([
      loadAsset('script', { src: './js/cash-register-ui.js?v=24231-caixa' }),
    ]).then(() => window.CashRegisterUI).catch(error => { uiPromise = null; throw error; });
    return uiPromise;
  }
  async function openPanel(options = {}) {
    const ui = await loadUI();
    return ui.open({ spaceId: options.spaceId || currentSpace(), view: options.view || 'panel', ...options });
  }

  document.addEventListener('click', event => {
    const target = event.target.closest?.('[data-cash-received],[data-cash-choice],[data-cash-tender-open],[data-cash-open-panel]');
    if (!target) return;
    if (target.matches('[data-cash-open-panel]')) { event.preventDefault(); openPanel({ view: target.dataset.cashView || 'panel' }).catch(error => window.Utils?.toast?.(error.message, true)); return; }
    if (target.matches('[data-cash-tender-open]')) { state.tender.open = true; renderTender(); document.querySelector('#cash-received')?.focus(); return; }
    if (target.matches('[data-cash-received]')) { state.tender.receivedCents = Number(target.dataset.cashReceived); renderTender(); return; }
    state.choice[target.dataset.cashChoice] = target.dataset.value; renderTender();
  });
  document.addEventListener('input', event => {
    if (event.target.id !== 'cash-received') return;
    try { state.tender.receivedCents = Model.parseMoney(event.target.value); event.target.removeAttribute('aria-invalid'); }
    catch { state.tender.receivedCents = null; event.target.setAttribute('aria-invalid', 'true'); }
    renderTender();
  });
  document.addEventListener('change', event => { if (event.target.id === 'sale-payment-method') renderTender(); });
  document.addEventListener('click', event => { if (event.target.closest?.('[data-payment]')) requestAnimationFrame(renderTender); }, true);
  addEventListener('sale-cart-rendered', () => {
    const cached = readCache(currentSpace());
    if (cached && Date.now() - cached.cachedAt > 600000) overview(currentSpace()).catch(() => null);
    renderTender();
  });
  addEventListener('cash-register-changed', () => renderTender());
  addEventListener('firebase-session-cleared', () => { state.overview.clear(); resetTender(); });
  addEventListener('hashchange', () => { if (location.hash.startsWith('#/vender')) overview(currentSpace()).catch(() => null); });

  // Recebimento de Fiado em dinheiro: campo opcional "valor entregue" com troco, sem nova etapa.
  function mountReceiptTender(form) {
    const select = form?.elements?.paymentMethod;
    if (!select || form.querySelector('[data-cash-delivered]')) return;
    const box = document.createElement('div');
    box.className = 'cash-receipt-tender'; box.dataset.cashDelivered = '1'; box.hidden = true;
    box.innerHTML = '<label class="field">Valor entregue pelo cliente <small>(opcional, para calcular o troco)</small><input name="cashDelivered" inputmode="decimal" autocomplete="off" placeholder="Ex.: 50,00"></label><p class="cash-receipt-change" aria-live="polite"></p>';
    select.closest('label')?.after(box);
    const out = box.querySelector('.cash-receipt-change'), input = box.querySelector('input');
    const update = () => {
      box.hidden = select.value !== 'cash';
      const amount = Math.round(Number(form.elements.valor?.value || 0) * 100);
      let delivered = null; try { delivered = Model.parseMoney(input.value); } catch { out.textContent = 'Valor inválido.'; return; }
      if (delivered === null || box.hidden) { out.textContent = ''; return; }
      const calc = Model.change(amount, delivered);
      out.textContent = calc.sufficient ? `Troco a devolver: ${money(calc.changeCents)}` : `Faltam ${money(calc.missingCents)}`;
      out.classList.toggle('is-short', !calc.sufficient);
    };
    select.addEventListener('change', update); input.addEventListener('input', update); form.elements.valor?.addEventListener('input', update); update();
  }
  function deliveredCents(form) {
    if (form?.elements?.paymentMethod?.value !== 'cash') return null;
    return Model.parseMoney(form.elements.cashDelivered?.value || '');
  }

  window.CashRegister = Object.freeze({
    mountReceiptTender, deliveredCents, readCache,
    call, overview, status, selectRegister, checkoutFields, saleFields, receiptFields, entryMarkup, renderTender, resetTender, openPanel, loadUI,
    tenderSlot: () => '<div class="cash-tender-slot" data-cash-tender-slot hidden></div>',
    currentSpace,
  });
})();
