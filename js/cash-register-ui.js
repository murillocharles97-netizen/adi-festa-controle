/* VECONI Controle de Caixa — área completa (carregada sob demanda).
 * Abertura, caixa em tempo real, movimentações, fechamento com conferência de todas as
 * formas de pagamento, relatório (copiar, compartilhar, WhatsApp, imprimir), histórico e
 * configuração. Todo valor vem do servidor (cashRegisterCommand) ou das fontes locais
 * pendentes deste aparelho, sempre rotuladas como pendentes. */
(function () {
  'use strict';
  const Model = window.CashRegisterModel, CR = window.CashRegister;
  if (!Model || !CR) return;
  const money = Model.formatMoney;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const when = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  const uuid = () => (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const toast = (message, error = false) => window.Utils?.toast?.(message, error);
  const toCents = value => { try { return Model.parseMoney(value); } catch { return NaN; } };
  const ui = { spaceId: '', view: 'panel', info: null, data: null, report: null, ops: new Map(), busy: false, history: null, filters: {} };
  const MOVE_ICON = { suprimento: 'arrow-down-to-line', sangria: 'arrow-up-from-line', despesa: 'receipt', devolucao: 'undo-2' };
  const STATUS = { ok: ['Conferido', 'is-ok'], sobra: ['Sobra', 'is-warn'], falta: ['Falta', 'is-bad'], nao_conferido: ['Não conferido', 'is-warn'], sem_movimento: ['Sem movimento', 'is-muted'], em_revisao: ['Enviado ao responsável', 'is-muted'] };
  // Um identificador por intenção: reenviar a mesma ação nunca duplica (o servidor devolve o original).
  const opFor = key => { if (!ui.ops.has(key)) ui.ops.set(key, `cash-${uuid()}`); return ui.ops.get(key); };
  const doneOp = key => ui.ops.delete(key);

  function root() {
    let el = document.querySelector('#cash-register-root');
    if (!el) { el = document.createElement('div'); el.id = 'cash-register-root'; document.body.append(el); }
    return el;
  }
  function frame(title, subtitle, body, actions = '') {
    root().innerHTML = `<div class="cash-overlay" role="dialog" aria-modal="true" aria-labelledby="cash-title"><div class="cash-shell">
      <header class="cash-top"><button type="button" class="icon-btn" data-cash-close aria-label="Fechar">${icon('x')}</button><div><h2 id="cash-title">${esc(title)}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div><div class="cash-top-actions">${actions}</div></header>
      <nav class="cash-tabs" aria-label="Controle de Caixa">${[['panel', 'Caixa'], ['history', 'Histórico'], ...(ui.info?.caps?.financial ? [['finance', 'Financeiro']] : []), ...(ui.info?.caps?.configure ? [['config', 'Configurar']] : [])].map(([id, label]) => `<button type="button" data-cash-tab="${id}" class="${ui.view === id ? 'is-active' : ''}" aria-current="${ui.view === id ? 'page' : 'false'}">${label}</button>`).join('')}</nav>
      <main class="cash-body">${body}</main></div></div>`;
    document.body.classList.add('cash-open');
    window.lucide?.createIcons?.();
    bind();
  }
  function close() { root().innerHTML = ''; document.body.classList.remove('cash-open'); CR.renderTender(); }
  function sheet(html) {
    const el = document.createElement('div');
    el.className = 'cash-sheet-bg'; el.innerHTML = `<section class="cash-sheet" role="dialog" aria-modal="true">${html}</section>`;
    root().querySelector('.cash-overlay')?.append(el); window.lucide?.createIcons?.();
    el.addEventListener('click', event => { if (event.target === el || event.target.closest('[data-cash-sheet-close]')) el.remove(); });
    return el;
  }
  const spaceLabel = () => esc(ui.info?.spaceName || window.SpaceContext?.list?.().find(s => s.id === ui.spaceId)?.name || 'Espaço');
  const registerSelector = () => {
    const registers = (ui.info?.registers || []).filter(r => r.active), selected = CR.status(ui.spaceId).register;
    if (registers.length < 2) return `<span class="cash-pill">${esc(selected?.name || 'Caixa')}</span>`;
    return `<label class="cash-select"><span class="visually-hidden">Caixa</span><select data-cash-register>${registers.map(r => `<option value="${esc(r.id)}" ${r.id === selected?.id ? 'selected' : ''}>${esc(r.name)}${r.openSessionId ? ' · aberto' : ''}</option>`).join('')}</select></label>`;
  };
  async function call(kind, data, { refresh = false } = {}) {
    if (ui.busy) throw Error('Aguarde a operação anterior.');
    ui.busy = true;
    try { const result = await CR.call(kind, data); if (refresh) ui.info = await CR.overview(ui.spaceId, { force: true }); return result; }
    catch (error) { throw Object.assign(Error(error?.message || 'Não foi possível concluir.'), { code: error?.details?.reason || error?.code, details: error?.details }); }
    finally { ui.busy = false; }
  }
  function loading(message = 'Carregando…') { frame('Controle de Caixa', spaceLabel(), `<div class="cash-loading">${icon('loader-circle')}<b>${esc(message)}</b></div>`); }
  function failure(error) { frame('Controle de Caixa', spaceLabel(), `<div class="cash-empty">${icon('cloud-off')}<b>${esc(error.message || 'Não foi possível carregar.')}</b><p>O Controle de Caixa precisa de conexão para abrir, fechar e consultar sessões. As vendas continuam no PDV.</p><button class="btn btn-light" data-cash-retry>Tentar novamente</button></div>`); }

  // Pendências deste aparelho ainda não confirmadas pelo servidor.
  function localPending(sessionId) {
    const data = window.DB?.carregar?.() || {}, sync = window.SyncFirebase;
    const sales = (data.vendas || []).filter(s => s.cashRegister?.sessionId === sessionId && (sync?.isSalePending?.(s) ?? s.syncState === 'pending'));
    const receipts = (data.pagamentos || []).filter(p => p.cashRegister?.sessionId === sessionId && (p.status === 'pending_sync' || p.applicationStatus === 'pending'));
    return { sales, receipts, count: sales.length + receipts.length, cents: sales.reduce((n, s) => n + Model.saleCents(s), 0) + receipts.reduce((n, p) => n + Model.paymentCents(p), 0) };
  }

  // --- Caixa: abertura ou painel em tempo real --------------------------------
  async function renderPanel({ force = false } = {}) {
    if (!ui.info || force) { loading(); ui.info = await CR.overview(ui.spaceId, { force: true }); }
    const st = CR.status(ui.spaceId);
    if (!st.active) return frame('Controle de Caixa', spaceLabel(), `<div class="cash-empty">${icon('calculator')}<b>Controle de Caixa desligado neste Espaço</b><p>O PDV funciona normalmente. ${ui.info?.caps?.configure ? 'Ative em Configurar para abrir e fechar caixas com conferência.' : 'Peça ao responsável para ativar em Configurar.'}</p>${ui.info?.caps?.configure ? '<button class="btn btn-primary" data-cash-tab="config">Configurar</button>' : ''}</div>`);
    if (!st.open) return renderOpening(st);
    loading('Atualizando o caixa…');
    ui.data = await call('summary', { sessionId: st.sessionId });
    renderLive(st);
  }
  function renderOpening(st) {
    const reg = st.register, first = !reg.lastClosedSessionId;
    const prev = first ? `<div class="cash-note">${icon('sparkles')}<span><b>Primeira abertura deste caixa.</b> Informe o dinheiro que já está na gaveta. Dinheiro novo trazido de outra conta entra depois como suprimento, para não duplicar saldo.</span></div>`
      : `<div class="cash-kv"><span>Último fechamento</span><b>${when(reg.lastClosedAt)}${reg.lastClosedByName ? ` · ${esc(reg.lastClosedByName)}` : ''}</b></div><div class="cash-kv"><span>Deixado para esta abertura</span><b>${money(reg.lastLeftCents || 0)}</b></div>`;
    frame('Abrir caixa', `${spaceLabel()} · ${esc(reg.name)}`, `<section class="cash-card cash-open-card"><div class="cash-status is-closed">${icon('lock')} Caixa fechado</div>
      <div class="cash-kv"><span>Empresa · Espaço</span><b>${esc(window.FirebaseSession?.business?.name || window.BusinessContext?.get?.()?.businessName || 'Empresa')} · ${spaceLabel()}</b></div>
      <div class="cash-kv"><span>Caixa</span>${registerSelector()}</div>
      <div class="cash-kv"><span>Operador</span><b>${esc(window.FirebaseSession?.profile?.name || 'Você')}</b></div>
      <div class="cash-kv"><span>Data e horário</span><b>${when(new Date())}</b></div>${prev}
      <form data-cash-open-form class="cash-form">${countFields('open')}
        <div class="cash-diff" data-cash-open-diff aria-live="polite"></div>
        <label class="field" data-cash-justify hidden>Justificativa da diferença<textarea name="justification" maxlength="300" placeholder="Ex.: troco entregue ao entregador antes da abertura"></textarea></label>
        <button class="btn btn-primary cash-wide" type="submit">${icon('unlock')} Abrir caixa</button></form></section>`);
    const form = root().querySelector('[data-cash-open-form]'), diffBox = form.querySelector('[data-cash-open-diff]'), justify = form.querySelector('[data-cash-justify]');
    const update = () => {
      const counted = readCount(form, 'open');
      if (!Number.isSafeInteger(counted) || first) { diffBox.innerHTML = ''; justify.hidden = true; return; }
      const check = Model.openingCheck({ previousLeftCents: reg.lastLeftCents || 0, countedCents: counted });
      diffBox.innerHTML = check.differenceCents ? `<div class="cash-alert ${check.differenceCents < 0 ? 'is-bad' : 'is-warn'}">${icon('triangle-alert')}<span>Diferença de <b>${money(check.differenceCents)}</b> em relação ao fechamento anterior (${money(reg.lastLeftCents || 0)}). Ela fica registrada antes da abertura.</span></div>` : `<div class="cash-alert is-ok">${icon('circle-check')}<span>Contagem confere com o fechamento anterior.</span></div>`;
      justify.hidden = !check.differenceCents;
    };
    bindCount(form, 'open', update); update();
    form.onsubmit = async event => {
      event.preventDefault();
      const counted = readCount(form, 'open');
      if (!Number.isSafeInteger(counted)) return toast('Informe o valor contado na gaveta.', true);
      const button = form.querySelector('[type=submit]'); button.disabled = true;
      try {
        await call('open', { spaceId: ui.spaceId, registerId: reg.id, operationId: opFor(`open:${reg.id}`), countedCents: counted, denominations: readDenominations(form, 'open'), justification: form.elements.justification.value }, { refresh: true });
        doneOp(`open:${reg.id}`); toast('Caixa aberto. As vendas deste aparelho entram nesta sessão.'); renderPanel();
      } catch (error) {
        if (error.code === 'cash-already-open') { toast(error.message, true); ui.info = await CR.overview(ui.spaceId, { force: true }); return renderPanel(); }
        if (error.code === 'cash-justification-required') { justify.hidden = false; form.elements.justification.focus(); }
        toast(error.message, true); button.disabled = false;
      }
    };
  }
  // Contagem simples (total) ou detalhada por cédulas e moedas.
  function countFields(prefix) {
    return `<div class="cash-count" data-cash-count="${prefix}"><div class="cash-count-head"><label class="field">Valor contado na gaveta<input name="${prefix}Total" inputmode="decimal" autocomplete="off" placeholder="R$ 0,00" required></label><button type="button" class="btn btn-light btn-sm" data-cash-detail="${prefix}">${icon('list')} Contar por cédulas</button></div>
      <div class="cash-denoms" data-cash-denoms="${prefix}" hidden>${Model.DENOMINATIONS.map(v => `<label><span>${money(v)}</span><input type="number" inputmode="numeric" min="0" step="1" name="${prefix}D${v}" placeholder="0"></label>`).join('')}<p class="cash-denoms-total">Total: <b data-cash-denom-total="${prefix}">${money(0)}</b></p></div></div>`;
  }
  function readDenominations(form, prefix) {
    const box = form.querySelector(`[data-cash-denoms="${prefix}"]`);
    if (!box || box.hidden) return null;
    const counts = {};
    for (const v of Model.DENOMINATIONS) { const n = Number(form.elements[`${prefix}D${v}`]?.value || 0); if (n) counts[v] = Math.trunc(n); }
    return counts;
  }
  function readCount(form, prefix) {
    const denoms = readDenominations(form, prefix);
    if (denoms) { try { return Model.denominationTotal(denoms); } catch { return NaN; } }
    const raw = form.elements[`${prefix}Total`]?.value;
    const value = toCents(raw); return value === null ? NaN : value;
  }
  function bindCount(form, prefix, update) {
    const box = form.querySelector(`[data-cash-denoms="${prefix}"]`), total = form.elements[`${prefix}Total`];
    form.querySelector(`[data-cash-detail="${prefix}"]`).onclick = () => { box.hidden = !box.hidden; total.readOnly = !box.hidden; total.required = box.hidden; update(); };
    form.addEventListener('input', () => {
      if (!box.hidden) { const sum = readCount(form, prefix); form.querySelector(`[data-cash-denom-total="${prefix}"]`).textContent = Number.isSafeInteger(sum) ? money(sum) : 'inválido'; if (Number.isSafeInteger(sum)) total.value = (sum / 100).toFixed(2).replace('.', ','); }
      update();
    });
  }

  function card(label, value, hint = '', tone = '') { return `<article class="cash-metric ${tone}"><small>${esc(label)}</small><strong>${value === null || value === undefined ? '—' : money(value)}</strong>${hint ? `<span>${hint}</span>` : ''}</article>`; }
  function renderLive(st) {
    const { session, summary: s, movements = [], blind } = ui.data, pending = localPending(session.id), caps = ui.data.caps || {};
    const lines = s.lines.filter(l => l.conferable && (l.salesCount || l.receiptsCount || l.key === 'cash'));
    frame('Caixa em tempo real', `${spaceLabel()} · ${esc(session.registerName)}`, `
      <section class="cash-hero"><div class="cash-status is-open">${icon('lock-open')} Caixa aberto</div><p>Aberto por <b>${esc(session.openedByName)}</b> em ${when(session.openedAt)} ${registerSelector()}</p>
        ${blind ? `<div class="cash-note">${icon('eye-off')}<span>Fechamento cego: os valores esperados ficam ocultos até a conferência do responsável.</span></div>` : ''}
        ${session.opening?.differenceCents ? `<div class="cash-alert is-warn">${icon('triangle-alert')}<span>Diferença na abertura: <b>${money(session.opening.differenceCents)}</b>${session.opening.justification ? ` — ${esc(session.opening.justification)}` : ''}${session.opening.review === 'pending' ? ' · aguarda aprovação' : ''}</span></div>` : ''}
        ${pending.count ? `<div class="cash-alert is-warn">${icon('cloud-upload')}<span><b>${pending.count}</b> operação(ões) deste aparelho aguardando sincronização (${money(pending.cents)}). Ainda não entram nos totais do servidor.</span></div>` : ''}</section>
      <section class="cash-metrics">${card('Saldo inicial', s.openingCents)}${card('Dinheiro esperado na gaveta', s.expectedCashCents, 'Movimentações efetivas deste caixa', 'is-primary')}${card('Vendas', s.revenueCents, `${s.salesCount} venda(s)`)}${card('Fiado (a receber)', s.fiadoCents, 'Não entra na gaveta')}${card('Recebimentos de fiado', s.receiptsCents, `${s.receiptsCount} recebimento(s)`)}${card('Suprimentos', s.movements.suprimento)}${card('Sangrias', s.movements.sangria)}${card('Despesas da gaveta', s.movements.despesa)}${card('Cancelamentos', s.cancelledCents, `${s.cancellations.length} venda(s)`)}</section>
      <section class="cash-card"><header class="cash-card-head"><h3>Por forma de pagamento e maquininha</h3><small>Pix e cartão não aumentam o dinheiro físico.</small></header>
        <div class="cash-table" role="table">${lines.map(l => `<div role="row"><span role="cell">${esc(l.label)}</span><span role="cell">${l.salesCount} venda(s)${l.receiptsCount ? ` · ${l.receiptsCount} receb.` : ''}</span><b role="cell">${blind || l.expectedCents === null ? '—' : money(l.key === 'cash' ? l.salesCents + l.receiptsCents : l.expectedCents)}</b></div>`).join('') || '<p class="cash-muted">Nenhuma venda nesta sessão ainda.</p>'}</div>
        ${s.issues.length ? `<p class="cash-muted">${icon('info')} ${s.issues.length} ponto(s) para conferência: ${esc([...new Set(s.issues.map(i => i.type))].join(', '))}.</p>` : ''}</section>
      <section class="cash-card"><header class="cash-card-head"><h3>Movimentações</h3></header><div class="cash-actions">${Object.entries(Model.MOVEMENTS).map(([type, m]) => `<button type="button" class="btn btn-light" data-cash-move="${type}">${icon(MOVE_ICON[type])} ${esc(m.label)}</button>`).join('')}</div>
        <ul class="cash-list">${movements.map(m => `<li><span>${icon(MOVE_ICON[m.movementType])}<b>${esc(Model.MOVEMENTS[m.movementType]?.label)}</b> · ${esc(m.reason)}<small>${esc(m.actorName)} · ${when(m.createdAt)}${postingLabel(m.financialPosting)}</small></span><b class="${Model.MOVEMENTS[m.movementType]?.direction === 'out' ? 'is-out' : 'is-in'}">${Model.MOVEMENTS[m.movementType]?.direction === 'out' ? '−' : '+'}${money(m.amountCents)}</b>${m.financialPosting?.status === 'pending' && caps.financial ? `<button type="button" class="btn btn-sm btn-light" data-cash-post="${esc(m.id)}">Lançar no Financeiro</button>` : ''}</li>`).join('') || '<li class="cash-muted">Nenhuma movimentação manual.</li>'}</ul></section>
      <div class="cash-footer-actions"><button type="button" class="btn btn-light" data-cash-refresh>${icon('refresh-cw')} Atualizar</button><button type="button" class="btn btn-light" data-cash-partial>${icon('file-text')} Relatório parcial</button><button type="button" class="btn btn-primary" data-cash-close-session>${icon('lock')} Fechar caixa</button></div>`);
  }
  const postingLabel = p => !p || p.status === 'not_applicable' ? '' : p.status === 'posted' ? ' · lançado no Financeiro' : ' · aguardando lançamento no Financeiro';

  function destinationAccounts() {
    const config = ui.info?.config || {}, seen = new Map();
    for (const item of [...(config.pixDestinations || []), ...(config.terminals || [])]) if (item.account && item.active) seen.set(`${item.account.homeSpaceId}:${item.account.id}`, item.account);
    const cash = CR.status(ui.spaceId).register?.cashAccount;
    if (cash) seen.delete(`${cash.homeSpaceId}:${cash.id}`);
    return [...seen.values()];
  }
  function openMovement(type) {
    const m = Model.MOVEMENTS[type], accounts = destinationAccounts(), cash = CR.status(ui.spaceId).register?.cashAccount, transferable = ['sangria', 'suprimento'].includes(type);
    const el = sheet(`<header class="cash-sheet-head"><h3>${icon(MOVE_ICON[type])} ${esc(m.label)}</h3><button class="icon-btn" data-cash-sheet-close aria-label="Fechar">${icon('x')}</button></header>
      <form class="cash-form" data-cash-move-form><label class="field">Valor<input name="amount" inputmode="decimal" required placeholder="R$ 0,00" autocomplete="off"></label>
      <label class="field">Motivo<input name="reason" required minlength="3" maxlength="200" placeholder="${type === 'sangria' ? 'Ex.: excesso de dinheiro na gaveta' : type === 'suprimento' ? 'Ex.: troco para o turno' : type === 'despesa' ? 'Ex.: pagamento do entregador' : 'Ex.: devolução da venda 123'}"></label>
      ${transferable ? `<fieldset class="cash-fieldset"><legend>${type === 'sangria' ? 'Para onde vai o dinheiro' : 'De onde vem o dinheiro'}</legend><label><input type="radio" name="counterparty" value="same_wallet" checked> Cofre ou gerência (continua na carteira física${cash ? ` "${esc(cash.name)}"` : ''})</label>${accounts.map(a => `<label><input type="radio" name="counterparty" value="${esc(a.homeSpaceId)}:${esc(a.id)}"> ${type === 'sangria' ? 'Depósito em' : 'Saque de'} ${esc(a.name)}</label>`).join('')}${cash ? '' : '<small>Vincule uma carteira física ao caixa para registrar transferências no Financeiro.</small>'}</fieldset>` : ''}
      ${type === 'despesa' ? `<p class="cash-muted">${cash ? `Vira uma despesa paga com a carteira "${esc(cash.name)}" no Financeiro (lançamento único).` : 'Sem carteira física vinculada: fica só no caixa.'}</p>` : ''}
      ${type === 'devolucao' ? '<p class="cash-muted">Use para dinheiro devolvido ao cliente fora do cancelamento da venda. O estorno financeiro de uma venda cancelada já é automático.</p>' : ''}
      <button class="btn btn-primary cash-wide" type="submit">Registrar ${esc(m.label.toLowerCase())}</button></form>`);
    const form = el.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const amount = toCents(form.elements.amount.value), choice = form.elements.counterparty?.value || 'none', key = `move:${ui.data.session.id}:${type}:${form.elements.amount.value}:${form.elements.reason.value}:${choice}`;
      if (!Number.isSafeInteger(amount) || !amount) return toast('Informe um valor válido.', true);
      const account = choice.includes(':') ? accounts.find(a => `${a.homeSpaceId}:${a.id}` === choice) : null;
      const button = form.querySelector('[type=submit]'); button.disabled = true;
      try {
        const result = await call('movement', { sessionId: ui.data.session.id, operationId: opFor(key), movementType: type, amountCents: amount, reason: form.elements.reason.value, counterparty: account ? { kind: 'account', account } : { kind: choice === 'same_wallet' ? 'same_wallet' : 'none' } });
        doneOp(key); el.remove(); toast(`${m.label} registrada${result.replayed ? ' (já existia)' : ''}.`);
        if (result.movement?.financialPosting?.status === 'pending' && ui.info?.caps?.financial) await postToFinance(result.movement).catch(error => toast(`Movimento registrado. Lançamento no Financeiro pendente: ${error.message}`, true));
        renderPanel();
      } catch (error) { toast(error.message, true); button.disabled = false; }
    };
  }

  // Lançamento no Financeiro existente, com identificador determinístico (uma única vez).
  async function financeService() {
    if (window.FinancialSpaceService) return window.FinancialSpaceService;
    const load = src => new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(Error(`Falha ao carregar ${src}`)); document.head.append(s); });
    if (!window.FinancialEngine?.indicators) await load('./js/financial-engine.js?v=24235-financeiro');
    await import('./firebase/financial-space-service.js?v=24235-financeiro');
    return window.FinancialSpaceService;
  }
  async function postToFinance(movement) {
    const p = movement.financialPosting, svc = await financeService(), spaceId = movement.spaceId || ui.spaceId;
    await svc.listSpaces({ cacheOnly: false });
    const label = Model.MOVEMENTS[movement.movementType]?.label || 'Retirada do caixa', at = movement.createdAt || new Date().toISOString();
    if (p.kind === 'transfer') await svc.createTransfer(spaceId, spaceId, { transferId: p.financialId, fromFinancialAccountId: p.from.id, fromFinancialAccountHomeSpaceId: p.from.homeSpaceId, toFinancialAccountId: p.to.id, toFinancialAccountHomeSpaceId: p.to.homeSpaceId, amountCents: movement.amountCents, occurredAt: at, description: `${label} do caixa · ${movement.reason}`.slice(0, 160) });
    else if (p.kind === 'adjustment') await svc.createEntry(spaceId, { id: p.financialId, operationId: p.financialId, direction: p.direction, entryType: p.direction === 'in' ? 'manual_income' : 'expense', amountCents: movement.amountCents, description: `${p.direction === 'in' ? 'Sobra de caixa' : 'Quebra de caixa'} · ${movement.reason}`.slice(0, 160), status: 'paid', paidNow: true, paidAt: at, paymentMethod: 'cash', financialAccountId: p.account.id, financialAccountHomeSpaceId: p.account.homeSpaceId, categoryId: 'default_business_other', categoryName: 'Outros', categoryIcon: 'shapes', sourceType: p.direction === 'in' ? 'income' : 'expense', sourceId: movement.id, notes: 'Regularização autorizada no Controle de Caixa' });
    else await svc.createEntry(spaceId, { id: p.financialId, operationId: p.financialId, direction: 'out', entryType: 'expense', amountCents: movement.amountCents, description: `Despesa do caixa · ${movement.reason}`.slice(0, 160), status: 'paid', paidNow: true, paidAt: at, paymentMethod: 'cash', financialAccountId: p.cashAccount.id, financialAccountHomeSpaceId: p.cashAccount.homeSpaceId, categoryId: 'default_business_other', categoryName: 'Outros', categoryIcon: 'shapes', sourceType: 'expense', sourceId: movement.id, notes: 'Lançado pelo Controle de Caixa' });
    await CR.call('posting_confirm', { eventId: movement.id });
    toast('Lançado no Financeiro uma única vez.');
  }

  // --- Fechamento ---------------------------------------------------------------
  async function renderClosing() {
    loading('Preparando a conferência…');
    const st = CR.status(ui.spaceId);
    ui.data = await call('summary', { sessionId: st.sessionId });
    const { session, summary: s, blind } = ui.data, config = ui.data.config || {}, pending = localPending(session.id);
    const lines = s.lines.filter(l => l.conferable && l.key !== 'cash');
    frame('Fechar caixa', `${spaceLabel()} · ${esc(session.registerName)}`, `<form class="cash-form" data-cash-close-form>
      ${pending.count ? `<div class="cash-alert is-bad">${icon('cloud-alert')}<span><b>${pending.count}</b> operação(ões) deste aparelho ainda não foram confirmadas pelo servidor. Sincronize antes de fechar; se fechar agora, o fechamento fica <b>provisório</b> até a revisão do responsável.</span></div>` : ''}
      <section class="cash-card"><header class="cash-card-head"><h3>1. Dinheiro na gaveta</h3>${blind ? '<small>Fechamento cego: informe o que contou.</small>' : `<small>Esperado: <b>${money(s.expectedCashCents)}</b> = inicial ${money(s.openingCents)} + vendas ${money(s.cashSalesCents)} + recebimentos ${money(s.cashReceiptsCents)} + suprimentos ${money(s.movements.suprimento)} − sangrias ${money(s.movements.sangria)} − despesas ${money(s.movements.despesa)} − devoluções ${money(s.movements.devolucao)}</small>`}</header>
        ${countFields('close')}<div data-cash-line-result="cash"></div><label class="field">Observação<input name="note_cash" maxlength="300"></label>${attachButton('cash')}</section>
      <section class="cash-card"><header class="cash-card-head"><h3>2. Pix, cartões e outras formas</h3><small>Compare com o extrato ou o relatório de vendas da maquininha (valor bruto da venda, sem taxas ou antecipações).</small></header>
        ${lines.length ? lines.map(l => `<div class="cash-conf" data-line="${esc(l.key)}"><div class="cash-conf-head"><b>${esc(l.label)}</b><small>${l.salesCount} venda(s)${l.receiptsCount ? ` · ${l.receiptsCount} recebimento(s)` : ''}${blind ? '' : ` · sistema <b>${money(l.expectedCents)}</b>`}</small></div>
          <div class="cash-conf-grid"><label class="field">Valor conferido<input name="declared_${esc(l.key)}" inputmode="decimal" autocomplete="off" placeholder="${blind ? 'R$ 0,00' : esc(money(l.expectedCents))}"></label><label class="field">Observação<input name="note_${esc(l.key)}" maxlength="300"></label></div><div data-cash-line-result="${esc(l.key)}"></div>${attachButton(l.key)}</div>`).join('') : '<p class="cash-muted">Nenhuma venda em Pix ou cartão nesta sessão.</p>'}</section>
      <section class="cash-card"><header class="cash-card-head"><h3>3. Fiado e recebimentos</h3></header><div class="cash-kv"><span>Fiado vendido (a receber, não conferido na gaveta)</span><b>${blind ? '—' : money(s.fiadoCents)}</b></div><div class="cash-kv"><span>Recebimentos de dívidas anteriores</span><b>${blind ? `${s.receiptsCount} recebimento(s)` : money(s.receiptsCents)}</b></div>${s.pendingReceiptsCount ? `<div class="cash-alert is-warn">${icon('clock')}<span>${s.pendingReceiptsCount} recebimento(s) ainda sem confirmação do servidor.</span></div>` : ''}</section>
      <section class="cash-card"><header class="cash-card-head"><h3>4. Próximo turno</h3></header><label class="field">Fica na gaveta para a próxima abertura<input name="leave" inputmode="decimal" required placeholder="R$ 0,00" autocomplete="off"></label><p class="cash-muted" data-cash-withdraw></p>
        <fieldset class="cash-fieldset" data-cash-withdraw-dest hidden><legend>Destino da retirada</legend><label><input type="radio" name="withdraw" value="same_wallet" checked> Cofre ou gerência (continua na carteira física)</label>${destinationAccounts().map(a => `<label><input type="radio" name="withdraw" value="${esc(a.homeSpaceId)}:${esc(a.id)}"> Depósito em ${esc(a.name)}</label>`).join('')}</fieldset></section>
      <section class="cash-card" data-cash-justify-box ${blind ? '' : 'hidden'}><label class="field">${blind ? 'Observações da contagem (opcional)' : 'Justificativa das divergências'}<textarea name="justification" maxlength="500" placeholder="${blind ? 'Se notou algo diferente na contagem, explique aqui' : 'Explique as diferenças encontradas'}"></textarea></label></section>
      <div class="cash-summary-bar" data-cash-close-summary aria-live="polite"></div>
      <div class="cash-footer-actions"><button type="button" class="btn btn-light" data-cash-tab="panel">Voltar</button><button type="submit" class="btn btn-primary">${icon('lock')} Confirmar fechamento</button></div></form>`);
    const form = root().querySelector('[data-cash-close-form]');
    const declared = () => {
      const out = { lines: {} };
      for (const l of lines) { const v = toCents(form.elements[`declared_${l.key}`].value); out.lines[l.key] = { declaredCents: Number.isSafeInteger(v) ? v : null, note: form.elements[`note_${l.key}`].value }; }
      out.lines.cash = { declaredCents: readCount(form, 'close'), note: form.elements.note_cash.value };
      return out;
    };
    const update = () => {
      const counted = readCount(form, 'close'), leave = toCents(form.elements.leave.value), d = declared();
      const withdraw = Number.isSafeInteger(counted) && Number.isSafeInteger(leave) ? counted - leave : null;
      form.querySelector('[data-cash-withdraw]').textContent = withdraw === null ? '' : withdraw < 0 ? 'O valor que fica não pode superar o contado.' : `Retirada no fechamento: ${money(withdraw)}`;
      form.querySelector('[data-cash-withdraw-dest]').hidden = !(withdraw > 0);
      if (blind) return;
      const conf = Model.conference(s, { lines: { ...d.lines, cash: { declaredCents: Number.isSafeInteger(counted) ? counted : null } } }, config);
      for (const line of conf.lines) {
        const box = form.querySelector(`[data-cash-line-result="${CSS.escape(line.key)}"]`); if (!box) continue;
        const [label, tone] = STATUS[line.status] || [line.status, ''];
        box.innerHTML = line.declaredCents === null ? '' : `<span class="cash-badge ${tone}">${label}${line.differenceCents ? ` ${money(line.differenceCents)}` : ''}</span>`;
      }
      form.querySelector('[data-cash-justify-box]').hidden = !conf.requiresJustification;
      form.querySelector('[data-cash-close-summary]').innerHTML = conf.divergenceCount ? `${icon('triangle-alert')} ${conf.divergenceCount} divergência(s) · saldo líquido ${money(conf.netDivergenceCents)}. Os valores informados serão preservados; nenhum lançamento fictício é criado.` : conf.unconferredCount ? `${icon('info')} ${conf.unconferredCount} forma(s) sem valor conferido ficarão como "não conferido".` : `${icon('circle-check')} Tudo confere.`;
    };
    bindCount(form, 'close', update); update();
    bindAttachments(form, session.id);
    form.onsubmit = async event => {
      event.preventDefault();
      const counted = readCount(form, 'close'), leave = toCents(form.elements.leave.value);
      if (!Number.isSafeInteger(counted)) return toast('Informe o dinheiro contado.', true);
      if (!Number.isSafeInteger(leave) || leave > counted) return toast('Informe quanto fica na gaveta (até o valor contado).', true);
      if (pending.count && !confirm(`Há ${pending.count} operação(ões) pendentes neste aparelho. Fechar como provisório?`)) return;
      const choice = form.elements.withdraw?.value || 'same_wallet', account = choice.includes(':') ? destinationAccounts().find(a => `${a.homeSpaceId}:${a.id}` === choice) : null;
      const d = declared(), key = `close:${session.id}`, button = form.querySelector('[type=submit]'); button.disabled = true;
      try {
        const result = await call('close', { sessionId: session.id, operationId: opFor(key), expectedVersion: session.version, cashCountedCents: counted, denominations: readDenominations(form, 'close'), declared: d, leaveCents: leave, withdrawal: account ? { kind: 'account', account, reason: 'Retirada no fechamento' } : { kind: 'same_wallet' }, justification: form.elements.justification.value, pendingLocal: { sales: pending.sales.length, receipts: pending.receipts.length } }, { refresh: true });
        doneOp(key); toast(result.session.reviewStatus === 'pending' ? 'Caixa fechado. Divergências aguardam aprovação do responsável.' : 'Caixa fechado e conferido.');
        if (result.session.closure?.withdrawalPosting?.status === 'pending' && ui.info?.caps?.financial) {
          const report = await CR.call('report', { sessionId: session.id }), withdrawal = report.movements.find(m => m.type === 'closing_withdrawal');
          if (withdrawal) await postToFinance({ ...withdrawal, movementType: 'sangria', reason: 'Retirada no fechamento', spaceId: session.spaceId }).catch(error => toast(`Fechamento salvo. Lançamento pendente: ${error.message}`, true));
        }
        openReport(session.id);
      } catch (error) {
        if (error.code === 'cash-justification-required') { form.querySelector('[data-cash-justify-box]').hidden = false; form.elements.justification.focus(); }
        if (error.code === 'cash-session-changed') { toast(error.message, true); return renderClosing(); }
        toast(error.message, true); button.disabled = false;
      }
    };
  }
  const attachButton = key => `<div class="cash-attach"><label class="btn btn-light btn-sm">${icon('paperclip')} Anexar comprovante<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" data-cash-attach="${esc(key)}" hidden></label><small data-cash-attach-status="${esc(key)}"></small></div>`;
  // Fotos são reduzidas no aparelho (até 1600 px, JPEG) antes do envio. Limite do servidor: 1,5 MB.
  async function shrink(file) {
    if (file.type === 'application/pdf' || !file.type.startsWith('image/')) return file;
    const bitmap = await createImageBitmap(file), scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return new Promise(resolve => canvas.toBlob(blob => resolve(new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.8));
  }
  function bindAttachments(container, sessionId) {
    container.querySelectorAll('[data-cash-attach]').forEach(input => input.onchange = async () => {
      const file = input.files?.[0], key = input.dataset.cashAttach, status = container.querySelector(`[data-cash-attach-status="${CSS.escape(key)}"]`);
      if (!file) return;
      status.textContent = 'Enviando…';
      try {
        const small = await shrink(file), base64 = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = reject; r.readAsDataURL(small); });
        await CR.call('attach', { sessionId, lineKey: key, operationId: `cash-${uuid()}`, mimeType: small.type, dataBase64: base64, name: small.name });
        status.textContent = `Anexado: ${small.name}`;
      } catch (error) { status.textContent = error.message || 'Falha ao anexar.'; }
      input.value = '';
    });
  }

  // --- Relatório ------------------------------------------------------------------
  function reportPayload(r) {
    const s = r.session, c = s.closure || {};
    return { registerName: s.registerName, businessName: r.businessName, spaceName: s.spaceName, openedByName: s.openedByName, closedByName: s.closedByName, openedAt: s.openedAt, closedAt: s.closedAt, summary: c.summary || r.live || {}, conference: c.conference || { lines: [] }, cashCountedCents: c.cashCountedCents, leaveCents: c.leaveCents, withdrawCents: c.withdrawCents, justification: c.justification, reviewStatus: s.reviewStatus, reviewedByName: s.reviewedByName, provisional: c.provisional, lateOperations: (r.late || []).length, hideExpected: r.blind };
  }
  async function openReport(sessionId) {
    ui.view = 'report'; loading('Montando o relatório…');
    try { ui.report = await CR.call('report', { sessionId }); } catch (error) { return failure(error); }
    const r = ui.report, s = r.session, c = s.closure, sum = c?.summary || r.live || {}, caps = r.caps || {};
    const conf = c?.conference?.lines || [];
    frame(c ? 'Relatório de fechamento' : 'Relatório parcial', `${esc(s.spaceName)} · ${esc(s.registerName)}`, `<div class="cash-report-actions cash-no-print"><button type="button" class="btn btn-light" data-cash-copy>${icon('copy')} Copiar resumo</button>${navigator.share ? `<button type="button" class="btn btn-light" data-cash-share>${icon('share-2')} Compartilhar</button>` : ''}<button type="button" class="btn btn-whatsapp" data-cash-whatsapp>${icon('message-circle')} WhatsApp</button><button type="button" class="btn btn-light" data-cash-print>${icon('printer')} Imprimir / PDF</button>
      ${c && caps.approve && s.reviewStatus === 'pending' ? `<button type="button" class="btn btn-primary" data-cash-review="approve">${icon('badge-check')} Aprovar divergências</button>` : ''}${c && (caps.approve || r.session.openedByUid === window.FirebaseSession?.user?.uid) ? `<button type="button" class="btn btn-light" data-cash-review="note">${icon('pencil-line')} Anotar correção</button>` : ''}
      ${c ? `<label class="btn btn-light">${icon('paperclip')} Anexar<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" data-cash-attach="cash" hidden></label><small data-cash-attach-status="cash"></small>` : ''}</div>
    <article class="cash-report" id="cash-report-print">
      <header class="cash-report-head"><div><h3>${esc(r.businessName || 'Empresa')} · ${esc(s.spaceName)}</h3><p>${esc(s.registerName)} · Operador: ${esc(s.openedByName)}${s.closedByName && s.closedByName !== s.openedByName ? ` · Fechado por ${esc(s.closedByName)}` : ''}</p><p>Abertura: ${when(s.openedAt)} · Fechamento: ${when(s.closedAt)}</p></div>
        <span class="cash-badge ${s.reviewStatus === 'pending' ? 'is-warn' : s.status === 'open' ? 'is-muted' : 'is-ok'}">${s.status === 'open' ? 'Aberto' : s.reviewStatus === 'pending' ? 'Aguardando aprovação' : s.reviewStatus === 'approved' ? `Aprovado por ${esc(s.reviewedByName || 'responsável')}` : 'Conferido'}</span></header>
      ${c?.provisional ? `<div class="cash-alert is-warn">${icon('cloud-alert')}<span>Fechamento provisório: havia operações pendentes de sincronização no fechamento.</span></div>` : ''}
      <section class="cash-metrics">${card('Saldo inicial', sum.openingCents)}${card('Faturamento', sum.revenueCents, `${sum.salesCount ?? 0} venda(s)`)}${card('Fiado (a receber)', sum.fiadoCents)}${card('Recebimentos de fiado', sum.receiptsCents)}${card('Suprimentos', sum.movements?.suprimento)}${card('Sangrias', sum.movements?.sangria)}${card('Despesas', sum.movements?.despesa)}${card('Cancelamentos', sum.cancelledCents, `${(sum.cancellations || []).length} venda(s)`)}${card('Dinheiro esperado', sum.expectedCashCents, '', 'is-primary')}${c ? card('Dinheiro contado', c.cashCountedCents) : ''}${c ? card('Fica para a próxima abertura', c.leaveCents) : ''}${c ? card('Retirado no fechamento', c.withdrawCents) : ''}</section>
      ${c ? `<section class="cash-card"><header class="cash-card-head"><h3>Conferência por forma de pagamento</h3></header><div class="cash-table cash-table-conf" role="table"><div role="row" class="is-head"><span role="columnheader">Forma</span><span role="columnheader">Sistema</span><span role="columnheader">Informado</span><span role="columnheader">Diferença</span><span role="columnheader">Situação</span></div>${conf.map(l => { const [label, tone] = STATUS[l.status] || [l.status, '']; return `<div role="row"><span role="cell">${esc(l.label)}${l.note ? `<small>${esc(l.note)}</small>` : ''}</span><span role="cell">${l.expectedCents === undefined || l.expectedCents === null ? '—' : money(l.expectedCents)}</span><span role="cell">${l.declaredCents === null ? '—' : money(l.declaredCents)}</span><span role="cell">${l.differenceCents ? money(l.differenceCents) : '—'}</span><span role="cell"><span class="cash-badge ${tone}">${label}</span></span></div>`; }).join('')}</div>${c.justification ? `<p><b>Justificativa:</b> ${esc(c.justification)}</p>` : ''}</section>` : ''}
      ${s.opening?.differenceCents ? `<p class="cash-muted">Abertura: contado ${money(s.opening.countedCents)} frente a ${money(s.opening.previousLeftCents)} deixados (diferença ${money(s.opening.differenceCents)})${s.opening.justification ? ` — ${esc(s.opening.justification)}` : ''}.</p>` : ''}
      <section class="cash-card"><header class="cash-card-head"><h3>Movimentações</h3></header><ul class="cash-list">${(r.movements || []).map(m => `<li><span><b>${m.type === 'closing_withdrawal' ? 'Retirada no fechamento' : esc(Model.MOVEMENTS[m.movementType]?.label)}</b>${m.type === 'closing_withdrawal' && m.reason === 'Retirada no fechamento' ? '' : ` · ${esc(m.reason)}`}<small>${esc(m.actorName)} · ${when(m.createdAt)}${postingLabel(m.financialPosting)}${(r.movementFlags || []).some(x => x.id === m.id) ? ' · <b>acima do esperado no momento do registro</b>' : ''}</small></span><b>${money(m.amountCents)}</b>${m.financialPosting?.status === 'pending' && caps.financial ? `<button type="button" class="btn btn-sm btn-light" data-cash-post-report="${esc(m.id)}">Lançar no Financeiro</button>` : ''}</li>`).join('') || '<li class="cash-muted">Sem movimentações.</li>'}</ul></section>
      ${regularizationSection(r)}
      ${(sum.cancellations || []).length ? `<section class="cash-card"><header class="cash-card-head"><h3>Cancelamentos e estornos</h3></header><ul class="cash-list">${sum.cancellations.map(x => `<li><span>${esc(x.label)}<small>Venda ${esc(String(x.id).slice(0, 8))}</small></span><b>${money(x.cents)}</b></li>`).join('')}</ul></section>` : ''}
      ${(r.late || []).length ? `<section class="cash-card is-warn"><header class="cash-card-head"><h3>Chegaram depois do fechamento</h3><small>Não alteram o fechamento registrado. Revise com o responsável.</small></header><ul class="cash-list">${r.late.map(x => `<li><span>${esc({ sale: 'Venda', payment: 'Recebimento', sale_cancelled_after_close: 'Venda cancelada após o fechamento', payment_reversed_after_close: 'Recebimento desfeito após o fechamento' }[x.kind] || x.kind)} · ${esc(x.label || '')}<small>${when(x.at)}</small></span><b>${money(x.cents)}</b></li>`).join('')}</ul></section>` : ''}
      ${(r.unattributed || []).length ? `<section class="cash-card is-warn"><header class="cash-card-head"><h3>Vendas do Espaço sem sessão de caixa no período</h3><small>Aparelho desatualizado, outro caixa ou venda sem caixa aberto.</small></header><ul class="cash-list">${r.unattributed.slice(0, 30).map(x => `<li><span>${esc(x.label)}<small>${when(x.at)}</small></span><b>${money(x.cents)}</b></li>`).join('')}</ul></section>` : ''}
      ${(r.attachments || []).length ? `<section class="cash-card"><header class="cash-card-head"><h3>Comprovantes anexados</h3></header><ul class="cash-list">${r.attachments.map(a => `<li><span>${esc(a.name)}<small>${esc(Model.instrumentLabel(a.lineKey || 'cash', r.config))} · ${esc(a.actorName)}</small></span><button type="button" class="btn btn-sm btn-light" data-cash-attachment="${esc(a.id)}">Ver</button></li>`).join('')}</ul></section>` : ''}
      ${[...(s.reviews || []), ...(s.corrections || [])].length ? `<section class="cash-card"><header class="cash-card-head"><h3>Aprovações e correções (trilha)</h3></header><ul class="cash-list">${[...(s.reviews || []), ...(s.corrections || [])].sort((a, b) => String(a.at).localeCompare(String(b.at))).map(x => `<li><span><b>${x.decision === 'approve' ? 'Aprovação' : 'Anotação'}</b> · ${esc(x.note)}<small>${esc(x.byName)} · ${when(x.at)}</small></span></li>`).join('')}</ul></section>` : ''}
    </article>
`);
    bindAttachments(root(), s.id);
  }
  function reportText() { return Model.reportText(reportPayload(ui.report)); }
  // Regularização: opcional, só depois da aprovação, uma por diferença (abertura e fechamento). A divergência continua registrada.
  function regularizationSection(r) {
    const s = r.session, c = s.closure, caps = r.caps || {};
    if (!c || !caps.approve) return '';
    const cash = (c.conference?.lines || []).find(l => l.key === 'cash')?.differenceCents || 0, opening = s.opening?.differenceCents || 0, done = r.regularizations || [];
    if (!cash && !opening) return '';
    const item = (component, diff) => {
      if (!diff) return '';
      const reg = done.find(x => x.component === component);
      const action = reg ? (reg.financialPosting?.status === 'pending' && caps.financial ? `<button type="button" class="btn btn-sm btn-light" data-cash-post-adj="${esc(reg.id)}">Lançar no Financeiro</button>` : '') : s.reviewStatus === 'pending' ? '<span class="cash-badge is-warn">Aprove antes</span>' : `<button type="button" class="btn btn-sm btn-light" data-cash-regularize="${component}">Regularizar</button>`;
      return `<li><span><b>${component === 'opening' ? 'Diferença da abertura' : 'Diferença do dinheiro no fechamento'}</b><small>${diff < 0 ? 'Falta' : 'Sobra'} de ${money(Math.abs(diff))}${reg ? ` · ${reg.direction === 'out' ? 'Quebra de caixa' : 'Sobra de caixa'} em "${esc(reg.financialPosting?.account?.name || 'conta')}" por ${esc(reg.actorName)}${postingLabel(reg.financialPosting)}` : ' · sem regularização'}</small></span>${action}</li>`;
    };
    return `<section class="cash-card cash-no-print"><header class="cash-card-head"><h3>Regularização financeira</h3><small>Opcional, depois da aprovação. A divergência continua registrada; a regularização cria um único lançamento ("Quebra de caixa" ou "Sobra de caixa") na conta escolhida.</small></header><ul class="cash-list">${item('opening', opening)}${item('closing', cash)}</ul></section>`;
  }
  async function regularize(component) {
    const s = ui.report.session, diff = component === 'opening' ? s.opening.differenceCents : s.closure.conference.lines.find(l => l.key === 'cash').differenceCents;
    let accounts = []; try { accounts = await accountChoices(s.spaceId); } catch { accounts = []; }
    const cash = s.cashAccount, same = a => cash && a.id === cash.id && a.homeSpaceId === cash.homeSpaceId, list = cash && !accounts.some(same) ? [cash, ...accounts] : [...accounts].sort((a, b) => Number(same(b)) - Number(same(a)));
    if (!list.length) return toast('Nenhuma conta do Financeiro disponível para este Espaço.', true);
    const el = sheet(`<header class="cash-sheet-head"><h3>Regularizar ${diff < 0 ? 'falta' : 'sobra'} de ${money(Math.abs(diff))}</h3><button class="icon-btn" data-cash-sheet-close aria-label="Fechar">${icon('x')}</button></header><form class="cash-form"><p class="cash-muted">Será lançada uma ${diff < 0 ? 'despesa "Quebra de caixa"' : 'receita "Sobra de caixa"'} de ${money(Math.abs(diff))}, uma única vez, com seu nome. Vendas, fechamento e divergência não mudam.</p><label class="field">Conta<select name="account" required>${list.map(a => `<option value="${esc(a.homeSpaceId)}:${esc(a.id)}" ${same(a) ? 'selected' : ''}>${esc(a.name)}${same(a) ? ' (carteira do caixa)' : ''}</option>`).join('')}</select></label><label class="field">Motivo<textarea name="reason" required minlength="3" maxlength="200"></textarea></label><button class="btn btn-primary cash-wide" type="submit">Registrar regularização</button></form>`);
    const form = el.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const account = list.find(a => `${a.homeSpaceId}:${a.id}` === form.elements.account.value), button = form.querySelector('[type=submit]'); button.disabled = true;
      try {
        const result = await call('regularize', { sessionId: s.id, component, account: { id: account.id, homeSpaceId: account.homeSpaceId, name: account.name }, reason: form.elements.reason.value });
        el.remove();
        if (ui.report.caps?.financial) await postToFinance({ ...result.regularization, spaceId: s.spaceId }).catch(error => toast(`Regularização registrada. Lançamento pendente: ${error.message}`, true));
        openReport(s.id);
      } catch (error) { toast(error.message, true); button.disabled = false; }
    };
  }
  function review(decision) {
    const el = sheet(`<header class="cash-sheet-head"><h3>${decision === 'approve' ? 'Aprovar divergências' : 'Anotar correção'}</h3><button class="icon-btn" data-cash-sheet-close aria-label="Fechar">${icon('x')}</button></header><form class="cash-form"><p class="cash-muted">Os valores informados no fechamento continuam preservados. ${decision === 'approve' ? 'A aprovação fica registrada com seu nome e horário.' : 'A anotação entra na trilha de auditoria; nada é recalculado.'}</p><label class="field">Observação<textarea name="note" required minlength="3" maxlength="500"></textarea></label><button class="btn btn-primary cash-wide" type="submit">Registrar</button></form>`);
    const form = el.querySelector('form'), key = `review:${ui.report.session.id}:${decision}`;
    form.onsubmit = async event => {
      event.preventDefault();
      try { await call('review', { sessionId: ui.report.session.id, operationId: opFor(key), decision, note: form.elements.note.value }); doneOp(key); el.remove(); toast('Registrado na trilha do caixa.'); openReport(ui.report.session.id); }
      catch (error) { toast(error.message, true); }
    };
  }

  // --- Histórico e visão do Financeiro ----------------------------------------------
  async function renderHistory() {
    const spaces = (window.SpaceContext?.list?.() || []).filter(s => s.capabilities?.sales !== false && s.status !== 'archived');
    const f = ui.filters, today = new Date().toISOString().slice(0, 10);
    frame('Histórico de caixas', 'Aberturas, fechamentos e divergências', `<form class="cash-filters" data-cash-filters>
      <label class="field">Espaço<select name="spaceId"><option value="">Todos que você acessa</option>${spaces.map(s => `<option value="${esc(s.id)}" ${f.spaceId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field">De<input type="date" name="from" value="${esc(f.from || '')}" max="${today}"></label><label class="field">Até<input type="date" name="to" value="${esc(f.to || '')}" max="${today}"></label>
      <label class="cash-check"><input type="checkbox" name="onlyDivergent" ${f.onlyDivergent ? 'checked' : ''}> Só com divergência</label><button class="btn btn-light" type="submit">${icon('filter')} Filtrar</button></form><div data-cash-history class="cash-loading">${icon('loader-circle')}<b>Carregando…</b></div>`);
    root().querySelector('[data-cash-filters]').onsubmit = event => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.target)); ui.filters = { ...data, onlyDivergent: data.onlyDivergent === 'on' }; renderHistory(); };
    const box = root().querySelector('[data-cash-history]');
    try {
      const result = await CR.call('history', { spaceId: f.spaceId || undefined, from: f.from || undefined, to: f.to || undefined, onlyDivergent: !!f.onlyDivergent, limit: 40 });
      box.className = '';
      box.innerHTML = result.sessions.length ? `<ul class="cash-history">${result.sessions.map(x => `<li><button type="button" data-cash-report="${esc(x.id)}"><span><b>${esc(x.spaceName)} · ${esc(x.registerName)}</b><small>${when(x.openedAt)} → ${x.closedAt ? when(x.closedAt) : 'aberto'} · ${esc(x.openedByName)}</small></span><span class="cash-history-meta">${x.revenueCents !== null && x.revenueCents !== undefined ? `<b>${money(x.revenueCents)}</b>` : ''}${x.status === 'open' ? '<span class="cash-badge is-muted">Aberto</span>' : x.divergenceCount || x.openingDifferenceCents ? `<span class="cash-badge is-warn">${x.netDivergenceCents !== null ? `Divergência ${money(x.netDivergenceCents)}` : 'Divergência'}</span>` : '<span class="cash-badge is-ok">Conferido</span>'}${x.reviewStatus === 'pending' ? '<span class="cash-badge is-warn">Aguarda aprovação</span>' : ''}${x.provisional ? '<span class="cash-badge is-warn">Provisório</span>' : ''}</span></button></li>`).join('')}</ul>` : `<div class="cash-empty">${icon('inbox')}<b>Nenhuma sessão no período.</b></div>`;
      window.lucide?.createIcons?.();
    } catch (error) { box.className = 'cash-empty'; box.textContent = error.message; }
  }
  const PERIODS = [['today', 'Hoje'], ['7d', '7 dias'], ['month', 'Este mês']];
  function periodStart(period = 'today') {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (period === '7d') d.setDate(d.getDate() - 6);
    else if (period === 'month') d.setDate(1);
    return d;
  }
  // Vendas e recebimentos já sincronizados neste aparelho, classificados pelo mesmo modelo do caixa e com a
  // mesma regra do Financeiro: Fiado e cartão na maquininha integrada são "a receber", não entrada.
  function localTotals(f) {
    const d = window.DB?.carregar?.() || {}, start = periodStart(f.period).getTime();
    const keep = x => (!f.spaceId || x.spaceId === f.spaceId) && Date.parse(x.data || x.createdAt || 0) >= start;
    const s = Model.summarize({ sales: (d.vendas || []).filter(keep), payments: (d.pagamentos || []).filter(keep).map(p => ({ ...p, applicationStatus: p.applicationStatus || p.status || 'applied' })), config: ui.info?.config || {} });
    const integrated = l => l.key.startsWith('card:integrated');
    const terminalCents = s.lines.filter(integrated).reduce((t, l) => t + l.salesCents, 0);
    const receivedCents = s.lines.filter(l => l.key !== 'fiado' && !integrated(l)).reduce((t, l) => t + l.salesCents + l.receiptsCents, 0);
    const fiadoOpenCents = (d.clientes || []).filter(c => c.ativo !== false).reduce((t, c) => t + Math.round(Math.abs(Math.min(0, Number(c.saldo || 0))) * 100), 0);
    return { s, terminalCents, receivedCents, receivableCents: s.fiadoCents + terminalCents, fiadoOpenCents };
  }
  // Visão integrada: lê as fontes que já existem (vendas, recebimentos, contas do Financeiro e sessões de caixa).
  // Não grava nada, não soma o dinheiro da gaveta de novo e não cria outro saldo.
  async function renderFinance() {
    const f = ui.finFilters = { period: 'today', spaceId: '', ...(ui.finFilters || {}) };
    const spaces = (window.SpaceContext?.list?.() || []).filter(s => s.capabilities?.sales !== false && s.status !== 'archived'), scope = f.spaceId ? spaces.filter(s => s.id === f.spaceId) : spaces;
    frame('Financeiro e caixas', 'Vendas, recebimentos, contas e caixas a partir das fontes existentes', `<div class="cash-filters cash-fin-filters"><div class="cash-chips" role="group" aria-label="Período">${PERIODS.map(([id, label]) => `<button type="button" class="cash-chip ${f.period === id ? 'is-active' : ''}" aria-pressed="${f.period === id}" data-cash-fin-period="${id}">${label}</button>`).join('')}</div><label class="field">Espaço<select data-cash-fin-space><option value="">Todos que você acessa</option>${spaces.map(s => `<option value="${esc(s.id)}" ${f.spaceId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label></div><div data-cash-fin class="cash-loading">${icon('loader-circle')}<b>Consultando os Espaços…</b></div>`);
    const box = root().querySelector('[data-cash-fin]');
    try {
      const t = localTotals(f), open = [], wallets = new Map(), defaults = new Map(), accounts = new Map(), routes = new Map();
      for (const space of scope) {
        const info = await CR.overview(space.id, { force: true }).catch(() => null);
        if (!info || info.config.mode === 'off') continue;
        for (const r of info.registers) if (r.cashAccount) { const key = `${r.cashAccount.homeSpaceId}:${r.cashAccount.id}`, w = wallets.get(key) || { registers: [], expectedCents: 0, open: 0, spaceIds: [] }; w.registers.push(`${space.name} · ${r.name}`); w.spaceIds.push(space.id); wallets.set(key, w); }
        for (const s of info.openSessions) {
          const data = await CR.call('summary', { sessionId: s.id }).catch(() => null), register = info.registers.find(r => r.id === s.registerId), expected = data?.summary?.expectedCashCents ?? null;
          open.push({ space, open: s, register, expected });
          const w = register?.cashAccount && wallets.get(`${register.cashAccount.homeSpaceId}:${register.cashAccount.id}`);
          if (w && expected !== null) { w.expectedCents += expected; w.open += 1; }
        }
      }
      try {
        const svc = await financeService(), listed = await svc.listSpaces({});
        for (const space of scope) {
          const doc = (Array.isArray(listed) ? listed : []).find(x => x.id === space.id), id = doc?.automation?.defaultIncomeFinancialAccountId;
          if (id) defaults.set(space.id, `${doc.automation.defaultIncomeFinancialAccountHomeSpaceId || space.id}:${id}`);
          routes.set(space.id, { automation: doc?.automation?.enabled === true, routing: doc?.automation?.incomeRouting || null, defaultKey: id ? `${doc.automation.defaultIncomeFinancialAccountHomeSpaceId || space.id}:${id}` : '' });
          for (const a of await svc.listFinancialAccounts(space.id)) if (a.active !== false) accounts.set(`${a.accountHomeSpaceId || a.financialSpaceId || space.id}:${a.id}`, a);
        }
      } catch { accounts.clear(); }
      const divergences = await CR.call('divergences', { from: periodStart(f.period).toISOString(), spaceId: f.spaceId || undefined }).catch(() => null);
      const pending = await CR.call('pending_postings', {}).catch(() => ({ events: [] }));
      const balance = a => Number(window.FinancialEngine?.financialAccountBalance?.(a) ?? a.currentBalanceCents ?? 0), total = [...accounts.values()].reduce((sum, a) => sum + balance(a), 0);
      const incomeInWallet = key => [...defaults.values()].includes(key) || (wallets.get(key)?.spaceIds || []).every(id => routingActive(routes.get(id)?.routing));
      const line = l => `<div class="cash-kv"><span>${esc(l.label)}${l.key.startsWith('card:') ? ' <small>(bruto, sem liquidação)</small>' : ''}</span><b>${money(l.salesCents + l.receiptsCents)}</b></div>`;
      box.className = '';
      box.innerHTML = `<section class="cash-metrics">${card('Vendido', t.s.revenueCents, `${t.s.salesCount} venda(s), inclui Fiado`)}${card('Recebido', t.receivedCents, 'dinheiro, Pix, cartão e recebimentos', 'is-primary')}${card('A receber do período', t.receivableCents, `Fiado ${money(t.s.fiadoCents)} · maquininha integrada ${money(t.terminalCents)}`)}${card('Fiado em aberto', t.fiadoOpenCents, 'todos os clientes e Espaços')}</section>
        <section class="cash-card"><header class="cash-card-head"><h3>Por forma de pagamento</h3><small>Vendas e recebimentos sincronizados neste aparelho. Cancelamentos ficam fora: ${money(t.s.cancelledCents)}.</small></header>${t.s.lines.filter(l => l.salesCents + l.receiptsCents).map(line).join('') || '<p class="cash-muted">Nada no período.</p>'}</section>
        <section class="cash-card"><header class="cash-card-head"><h3>Contas e carteiras</h3><small>Saldos do Financeiro. O dinheiro dos caixas abertos já está dentro desses saldos e não é somado de novo.</small></header>${accounts.size ? `${[...accounts.entries()].map(([key, a]) => { const w = wallets.get(key); return `<div class="cash-kv"><span><b>${esc(a.name)}</b>${w ? `<small> · carteira de ${esc(w.registers.join(', '))}${w.open ? ` · gaveta esperada agora ${money(w.expectedCents)}` : ''}</small>` : ''}${w && !incomeInWallet(key) ? `<small> · a receita em dinheiro ainda é lançada na conta padrão do Espaço, por isso este saldo não acompanha a gaveta</small>` : ''}</span><b>${money(balance(a))}</b></div>`; }).join('')}<div class="cash-kv"><span><b>Saldo consolidado</b> (cada conta uma vez)</span><b>${money(total)}</b></div>` : '<p class="cash-muted">Contas do Financeiro indisponíveis neste aparelho agora.</p>'}</section>
        ${routingSection(scope, routes, accounts)}
        <section class="cash-card"><header class="cash-card-head"><h3>Dinheiro físico em caixas abertos</h3><small>Quanto deveria haver em cada gaveta agora. Informativo: já contido nas contas acima.</small></header>${open.length ? `<ul class="cash-list">${open.map(x => `<li><span><b>${esc(x.space.name)} · ${esc(x.register?.name || x.open.registerId)}</b><small>Aberto por ${esc(x.open.openedByName)} · ${when(x.open.openedAt)}${x.register?.cashAccount ? ` · carteira "${esc(x.register.cashAccount.name)}"` : ' · sem carteira física vinculada'}</small></span><b>${x.expected === null ? '—' : money(x.expected)}</b></li>`).join('')}</ul>` : '<p class="cash-muted">Nenhum caixa aberto agora.</p>'}</section>
        <section class="cash-card"><header class="cash-card-head"><h3>Divergências por operador e Espaço</h3><small>Dos fechamentos do período. Os valores informados ficam preservados.</small></header>${divergences?.rows?.length ? `<ul class="cash-list">${divergences.rows.map(x => `<li><span><b>${esc(x.operatorName || 'Operador')}</b><small>${esc(x.spaceName || 'Espaço')} · ${x.sessions} sessão(ões)${x.divergentSessions ? ` · ${x.divergentSessions} com divergência` : ''}${x.pendingReview ? ` · ${x.pendingReview} aguardando aprovação` : ''}${x.openingDiffCents ? ` · abertura ${money(x.openingDiffCents)}` : ''}${x.otherNetCents ? ` · Pix/cartão ${money(x.otherNetCents)}` : ''}</small></span><span class="cash-history-meta">${x.shortCents ? `<span class="cash-badge is-bad">Falta ${money(x.shortCents)}</span>` : ''}${x.overCents ? `<span class="cash-badge is-warn">Sobra ${money(x.overCents)}</span>` : ''}${!x.shortCents && !x.overCents ? '<span class="cash-badge is-ok">Sem diferença no dinheiro</span>' : ''}</span></li>`).join('')}</ul><button type="button" class="btn btn-light btn-sm" data-cash-fin-history>${icon('history')} Ver fechamentos com divergência</button>` : `<p class="cash-muted">${divergences ? 'Nenhum fechamento no período.' : 'Não foi possível consultar os fechamentos agora.'}</p>`}</section>
        <section class="cash-card"><header class="cash-card-head"><h3>Aguardando lançamento no Financeiro</h3><small>Sangrias, suprimentos, despesas da gaveta e regularizações registrados por quem não acessa o Financeiro.</small></header>${pending.events.length ? `<ul class="cash-list">${pending.events.map(e => `<li><span><b>${esc(e.type === 'regularization' ? (e.direction === 'out' ? 'Quebra de caixa' : 'Sobra de caixa') : e.type === 'closing_withdrawal' ? 'Retirada no fechamento' : Model.MOVEMENTS[e.movementType]?.label)}</b> · ${esc(e.reason)}<small>${esc(spaces.find(s => s.id === e.spaceId)?.name || 'Espaço')} · ${esc(e.actorName)} · ${when(e.createdAt)}</small></span><b>${money(e.amountCents)}</b><button type="button" class="btn btn-sm btn-primary" data-cash-post-pending="${esc(e.id)}">Lançar</button></li>`).join('')}</ul>` : '<p class="cash-muted">Nada pendente.</p>'}</section>
        <section class="cash-card"><header class="cash-card-head"><h3>De onde vêm os números</h3></header><ul class="cash-explain"><li><b>Vendido</b>: vendas não canceladas, inclusive Fiado (fonte: vendas).</li><li><b>Recebido</b>: dinheiro, Pix, cartão lançado como recebido e recebimentos de Fiado. Mesmo critério da receita automática do Financeiro.</li><li><b>A receber</b>: Fiado e cartão na maquininha integrada. Não entram na gaveta nem no saldo até o recebimento.</li><li><b>Contas</b>: saldo de cada conta do Financeiro, contado uma única vez.</li><li><b>Caixas</b>: o esperado na gaveta é informativo; diferenças ficam registradas no fechamento e só viram lançamento por regularização autorizada.</li></ul></section>`;
      ui.pendingEvents = pending.events;
      window.lucide?.createIcons?.();
      bind();
    } catch (error) { box.className = 'cash-empty'; box.textContent = error.message; }
  }

  // --- Destino das receitas por forma de pagamento (fase 2) -------------------------
  const ROUTING_METHODS = [['cash', 'Dinheiro'], ['pix', 'Pix'], ['debit_card', 'Cartão de débito'], ['credit_card', 'Cartão de crédito'], ['transfer', 'Transferência'], ['other', 'Outras formas']];
  const routingActive = r => r?.enabled === true && !!r.effectiveAt && Date.parse(r.effectiveAt) <= Date.now();
  const routingCall = async (kind, spaceId, data = {}) => { const response = await window.FirebaseCallable('financialIncomeRoutingCommand', { kind, businessId: window.DB?.getBusinessId?.() || window.FirebaseSession?.businessId || '', spaceId, ...data }); return response?.data ?? response; };
  function routingStatus(route, accounts) {
    const name = key => esc(accounts.get(key)?.name || 'conta padrão');
    if (!route?.automation) return 'Receita automática desligada neste Espaço.';
    const r = route.routing;
    if (!r?.enabled) return `Desligado: todas as receitas automáticas vão para "${name(route.defaultKey)}".`;
    if (!routingActive(r)) return `Agendado para ${when(r.effectiveAt)}. Até lá, tudo continua em "${name(route.defaultKey)}".`;
    return `Ativo desde ${when(r.effectiveAt)}: dinheiro do caixa na carteira do caixa, Pix no destino escolhido, cartão na conta da maquininha.`;
  }
  function routingSection(scope, routes, accounts) {
    if (!scope.some(s => routes.has(s.id))) return '';
    const manage = ui.info?.caps?.configure;
    return `<section class="cash-card"><header class="cash-card-head"><h3>Destino das receitas automáticas</h3><small>Por forma de pagamento e por Espaço. Vale só para receitas novas: nada já lançado é movido.</small></header><ul class="cash-list">${scope.filter(s => routes.has(s.id)).map(s => `<li><span><b>${esc(s.name)}</b><small>${routingStatus(routes.get(s.id), accounts)}</small></span>${manage && routes.get(s.id).automation ? `<button type="button" class="btn btn-sm btn-light" data-cash-routing="${esc(s.id)}">Destinos</button>` : ''}</li>`).join('')}</ul></section>`;
  }
  function routingPreview(p, names) {
    const label = id => id ? esc(names.get(id) || id) : 'sem conta';
    const reasons = { 'retroactive-not-in-drawer': 'venda retroativa (nunca na gaveta)', 'session-missing': 'sessão de caixa não encontrada', 'session-mismatch': 'sessão de outro Espaço', 'session-without-wallet': 'caixa sem carteira', 'pix-destination-missing': 'destino Pix removido', 'pix-destination-inactive': 'destino Pix desativado', 'pix-destination-without-account': 'destino Pix sem conta', 'terminal-missing': 'maquininha removida', 'terminal-inactive': 'maquininha desativada', 'terminal-without-account': 'maquininha sem conta', 'method-default-missing': 'forma sem conta escolhida (vai para a padrão)' };
    const changed = p.rows.filter(r => r.changes).length, fall = Object.entries(p.fallbacks || {});
    return `<section class="cash-card"><header class="cash-card-head"><h3>Simulação · ${p.count} receita(s) desde ${when(p.from)}</h3><small>${esc(p.note)}</small></header>
      ${p.byAccount.length ? `<div class="cash-table" role="table"><div role="row" class="is-head"><span role="columnheader">Conta</span><span role="columnheader">Hoje</span><span role="columnheader">Com os destinos</span></div>${p.byAccount.map(a => `<div role="row"><span role="cell">${label(a.accountId)}</span><span role="cell">${money(a.currentCents)}</span><span role="cell"><b>${money(a.wouldCents)}</b></span></div>`).join('')}</div>` : '<p class="cash-muted">Nenhuma receita automática no período.</p>'}
      <p class="cash-muted">${changed} de ${p.count} mudariam de conta${p.truncated ? ' · mostrando as 200 mais recentes' : ''}.</p>
      ${fall.length ? `<ul class="cash-explain">${fall.map(([k, n]) => `<li>${n}× ${esc(reasons[k] || (k.endsWith('account-unavailable') ? 'conta indisponível, usado o próximo destino' : k))}</li>`).join('')}</ul>` : ''}</section>`;
  }
  async function openRouting(spaceId) {
    const space = (window.SpaceContext?.list?.() || []).find(s => s.id === spaceId);
    let current, list = [];
    try { [current, list] = await Promise.all([routingCall('read', spaceId), accountChoices(spaceId)]); } catch (error) { return toast(error.message, true); }
    const r = current.automation?.incomeRouting || { enabled: false, revision: 0, byMethod: {} }, names = new Map(list.map(a => [a.id, a.name]));
    const defaultName = names.get(current.automation?.defaultIncomeFinancialAccountId) || 'conta padrão do Espaço';
    const select = ([key, label]) => { const sel = r.byMethod?.[key]; return `<label class="field">${label}<select name="m_${key}"><option value="">Conta padrão ("${esc(defaultName)}")</option>${list.map(a => `<option value="${esc(a.homeSpaceId)}:${esc(a.id)}" ${sel && sel.accountId === a.id && (sel.homeSpaceId || spaceId) === a.homeSpaceId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`; };
    const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const el = sheet(`<header class="cash-sheet-head"><h3>Destino das receitas · ${esc(space?.name || 'Espaço')}</h3><button class="icon-btn" data-cash-sheet-close aria-label="Fechar">${icon('x')}</button></header><form class="cash-form">
      <p class="cash-muted">Vale só para receitas criadas a partir da data de início. Receitas já lançadas, saldos e estornos continuam na conta onde foram lançados.</p>
      <ul class="cash-explain"><li><b>Dinheiro</b> com caixa aberto: carteira do caixa.</li><li><b>Pix</b> com destino escolhido na venda: conta do destino.</li><li><b>Cartão</b> com maquininha: conta da maquininha.</li><li>Sem essa informação (venda retroativa, aparelho antigo, destino removido ou desativado): a conta escolhida abaixo e, se ela não servir, "${esc(defaultName)}".</li><li>Fiado e maquininha integrada continuam a receber.</li></ul>
      ${ROUTING_METHODS.map(select).join('')}
      ${r.enabled ? `<label class="cash-check"><input type="checkbox" name="enabled" checked> Ativo desde ${when(r.effectiveAt)}</label>` : `<label class="cash-check"><input type="checkbox" name="enabled"> Ativar destino por forma de pagamento</label><label class="field">Início<input type="datetime-local" name="effectiveAt" value="${local}" min="${local}"></label>`}
      <div data-cash-routing-preview></div>
      <div class="cash-footer-actions"><button type="button" class="btn btn-light" data-cash-routing-simulate>${icon('flask-conical')} Simular últimos 7 dias</button><button type="submit" class="btn btn-primary">${icon('save')} Salvar</button></div></form>`);
    const form = el.querySelector('form'), box = form.querySelector('[data-cash-routing-preview]');
    const byMethod = () => Object.fromEntries(ROUTING_METHODS.map(([key]) => { const v = form.elements[`m_${key}`].value; if (!v) return [key, null]; const [homeSpaceId, accountId] = v.split(':'); return [key, { accountId, homeSpaceId }]; }));
    form.querySelector('[data-cash-routing-simulate]').onclick = async event => {
      event.target.disabled = true; box.innerHTML = `<p class="cash-muted">Simulando…</p>`;
      try { box.innerHTML = routingPreview(await routingCall('preview', spaceId, { byMethod: byMethod() }), names); } catch (error) { box.innerHTML = `<p class="cash-muted">${esc(error.message)}</p>`; }
      event.target.disabled = false;
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('[type=submit]'), start = form.elements.effectiveAt?.value; button.disabled = true;
      try {
        const result = await routingCall('configure', spaceId, { operationId: `routing-${uuid()}`, enabled: form.elements.enabled.checked, effectiveAt: start ? new Date(start).toISOString() : undefined, expectedRoutingRevision: r.revision || 0, byMethod: byMethod() });
        el.remove();
        toast(result.routing.enabled ? `Destinos salvos. Valem a partir de ${when(result.routing.effectiveAt)}.${result.openRegisters ? ` Há ${result.openRegisters} caixa(s) aberto(s): o dinheiro anterior ao início continua na conta padrão.` : ''}` : 'Destinos salvos. Receitas novas vão para a conta padrão.');
        renderFinance();
      } catch (error) { toast(error.message, true); button.disabled = false; }
    };
    window.lucide?.createIcons?.();
  }

  // --- Configuração ---------------------------------------------------------------
  async function renderConfig() {
    loading('Carregando configuração…');
    ui.info = await CR.overview(ui.spaceId, { force: true });
    const config = ui.info.config, accounts = await accountChoices().catch(() => []);
    const opt = (selected, filter = () => true) => `<option value="">Não vincular</option>${accounts.filter(filter).map(a => `<option value="${esc(a.homeSpaceId)}:${esc(a.id)}" ${selected && selected.id === a.id && selected.homeSpaceId === a.homeSpaceId ? 'selected' : ''}>${esc(a.name)}${a.type === 'cash_wallet' ? ' (carteira física)' : ''}</option>`).join('')}`;
    const registers = config.registers.length ? config.registers : [{ id: 'caixa-1', name: 'Caixa 1', active: true, cashAccount: null }];
    frame('Configurar Controle de Caixa', spaceLabel(), `<form class="cash-form" data-cash-config>
      <section class="cash-card"><header class="cash-card-head"><h3>Modo neste Espaço</h3><small>Ativar não muda vendas já registradas nem outros Espaços.</small></header>
        ${[['off', 'Desativado', 'O PDV funciona como hoje.'], ['optional', 'Opcional', 'Vendas entram no caixa quando ele estiver aberto.'], ['required', 'Obrigatório', 'Sem caixa aberto, o PDV pede a abertura antes de vender (offline, a venda segue e fica marcada para conferência).']].map(([v, l, h]) => `<label class="cash-radio"><input type="radio" name="mode" value="${v}" ${config.mode === v ? 'checked' : ''}><span><b>${l}</b><small>${h}</small></span></label>`).join('')}
        <label class="cash-check"><input type="checkbox" name="blindClose" ${config.blindClose ? 'checked' : ''}> Fechamento cego (operador não vê os valores esperados)</label>
        <div class="cash-conf-grid"><label class="field">Exigir justificativa acima de<input name="justificationAbove" inputmode="decimal" value="${(config.justificationAboveCents / 100).toFixed(2).replace('.', ',')}"></label><label class="field">Exigir aprovação acima de<input name="approvalAbove" inputmode="decimal" value="${(config.approvalAboveCents / 100).toFixed(2).replace('.', ',')}"></label></div></section>
      <section class="cash-card"><header class="cash-card-head"><h3>Caixas</h3><small>Um caixa = uma gaveta. A carteira física pode ser maior que a gaveta (cofre).</small></header><div data-cash-rows="registers">${registers.map((r, i) => `<div class="cash-row" data-row><input type="hidden" name="register_id" value="${esc(r.id)}"><label class="field">Nome<input name="register_name" value="${esc(r.name)}" maxlength="40" required></label><label class="field">Carteira física<select name="register_account">${opt(r.cashAccount, a => a.type === 'cash_wallet')}</select></label><label class="cash-check"><input type="checkbox" name="register_active_${i}" ${r.active ? 'checked' : ''}> Ativo</label></div>`).join('')}</div><button type="button" class="btn btn-light btn-sm" data-cash-add="registers">${icon('plus')} Adicionar caixa</button></section>
      <section class="cash-card"><header class="cash-card-head"><h3>Maquininhas</h3><small>Forma de pagamento, maquininha e destino financeiro são separados: duas maquininhas podem cair na mesma conta.</small></header><div data-cash-rows="terminals">${config.terminals.map((t, i) => `<div class="cash-row" data-row><input type="hidden" name="terminal_id" value="${esc(t.id)}"><label class="field">Nome<input name="terminal_name" value="${esc(t.name)}" maxlength="40"></label><label class="field">Conta de liquidação<select name="terminal_account">${opt(t.account)}</select></label><label class="cash-check"><input type="checkbox" name="terminal_credit_${i}" ${t.credit ? 'checked' : ''}> Crédito</label><label class="cash-check"><input type="checkbox" name="terminal_debit_${i}" ${t.debit ? 'checked' : ''}> Débito</label></div>`).join('')}</div><button type="button" class="btn btn-light btn-sm" data-cash-add="terminals">${icon('plus')} Adicionar maquininha</button></section>
      <section class="cash-card"><header class="cash-card-head"><h3>Destinos Pix</h3><small>Com mais de um destino, o PDV pergunta qual foi usado.</small></header><div data-cash-rows="pix">${config.pixDestinations.map(p => `<div class="cash-row" data-row><input type="hidden" name="pix_id" value="${esc(p.id)}"><label class="field">Nome<input name="pix_name" value="${esc(p.name)}" maxlength="40"></label><label class="field">Conta<select name="pix_account">${opt(p.account)}</select></label></div>`).join('')}</div><button type="button" class="btn btn-light btn-sm" data-cash-add="pix">${icon('plus')} Adicionar destino Pix</button></section>
      ${accounts.length ? '' : `<p class="cash-muted">${icon('info')} As contas aparecem para quem acessa o Financeiro. Sem vínculo, o caixa confere valores mas não lança transferências.</p>`}
      <div class="cash-footer-actions"><button type="submit" class="btn btn-primary">${icon('save')} Salvar configuração</button></div></form>`);
    const form = root().querySelector('[data-cash-config]');
    form.querySelectorAll('[data-cash-add]').forEach(button => button.onclick = () => {
      const kind = button.dataset.cashAdd, host = form.querySelector(`[data-cash-rows="${kind}"]`), i = host.children.length, id = `${kind === 'registers' ? 'caixa' : kind === 'terminals' ? 'maq' : 'pix'}-${uuid().slice(0, 8)}`;
      host.insertAdjacentHTML('beforeend', kind === 'registers' ? `<div class="cash-row" data-row><input type="hidden" name="register_id" value="${id}"><label class="field">Nome<input name="register_name" value="Caixa ${i + 1}" maxlength="40" required></label><label class="field">Carteira física<select name="register_account">${opt(null, a => a.type === 'cash_wallet')}</select></label><label class="cash-check"><input type="checkbox" name="register_active_${i}" checked> Ativo</label></div>`
        : kind === 'terminals' ? `<div class="cash-row" data-row><input type="hidden" name="terminal_id" value="${id}"><label class="field">Nome<input name="terminal_name" placeholder="Ex.: Stone" maxlength="40"></label><label class="field">Conta de liquidação<select name="terminal_account">${opt(null)}</select></label><label class="cash-check"><input type="checkbox" name="terminal_credit_${i}" checked> Crédito</label><label class="cash-check"><input type="checkbox" name="terminal_debit_${i}" checked> Débito</label></div>`
        : `<div class="cash-row" data-row><input type="hidden" name="pix_id" value="${id}"><label class="field">Nome<input name="pix_name" placeholder="Ex.: Banco Inter" maxlength="40"></label><label class="field">Conta<select name="pix_account">${opt(null)}</select></label></div>`);
    });
    form.onsubmit = async event => {
      event.preventDefault();
      const all = name => [...form.querySelectorAll(`[name="${name}"]`)].map(x => x.value), acc = value => { const a = accounts.find(x => `${x.homeSpaceId}:${x.id}` === value); return a ? { id: a.id, homeSpaceId: a.homeSpaceId, name: a.name } : null; };
      const next = {
        mode: form.elements.mode.value, blindClose: form.elements.blindClose.checked,
        justificationAboveCents: toCents(form.elements.justificationAbove.value) || 0, approvalAboveCents: toCents(form.elements.approvalAbove.value) || 0,
        registers: all('register_id').map((id, i) => ({ id, name: all('register_name')[i], active: form.querySelector(`[name="register_active_${i}"]`)?.checked !== false, cashAccount: accounts.length ? acc(all('register_account')[i]) : registers[i]?.cashAccount || null })),
        terminals: all('terminal_id').map((id, i) => ({ id, name: all('terminal_name')[i], credit: form.querySelector(`[name="terminal_credit_${i}"]`)?.checked, debit: form.querySelector(`[name="terminal_debit_${i}"]`)?.checked, account: accounts.length ? acc(all('terminal_account')[i]) : config.terminals[i]?.account || null })).filter(t => t.name.trim()),
        pixDestinations: all('pix_id').map((id, i) => ({ id, name: all('pix_name')[i], account: accounts.length ? acc(all('pix_account')[i]) : config.pixDestinations[i]?.account || null })).filter(p => p.name.trim()),
      };
      try { await call('save_config', { spaceId: ui.spaceId, config: next, expectedRevision: config.revision }, { refresh: true }); toast('Configuração salva. Nada mudou nas vendas já registradas.'); ui.view = 'panel'; renderPanel(); }
      catch (error) { toast(error.message, true); }
    };
  }
  async function accountChoices(spaceId = ui.spaceId) {
    if (!ui.info?.caps?.financial) return [];
    const svc = await financeService(); await svc.listSpaces({});
    return (await svc.listFinancialAccounts(spaceId)).filter(a => a.active !== false).map(a => ({ id: a.id, homeSpaceId: a.accountHomeSpaceId || a.financialSpaceId || spaceId, name: a.name, type: window.FinancialEngine?.normalizeFinancialAccountType?.(a.type) || a.type }));
  }

  // --- Eventos ----------------------------------------------------------------------
  function bind() {
    const r = root();
    r.querySelectorAll('[data-cash-close]').forEach(b => b.onclick = close);
    r.querySelectorAll('[data-cash-tab]').forEach(b => b.onclick = () => go(b.dataset.cashTab));
    r.querySelector('[data-cash-retry]')?.addEventListener('click', () => go(ui.view));
    r.querySelector('[data-cash-register]')?.addEventListener('change', event => { CR.selectRegister(ui.spaceId, event.target.value); renderPanel(); });
    r.querySelectorAll('[data-cash-move]').forEach(b => b.onclick = () => openMovement(b.dataset.cashMove));
    r.querySelector('[data-cash-refresh]')?.addEventListener('click', () => renderPanel({ force: true }).catch(failure));
    r.querySelector('[data-cash-close-session]')?.addEventListener('click', () => { ui.view = 'closing'; renderClosing().catch(failure); });
    r.querySelector('[data-cash-partial]')?.addEventListener('click', () => openReport(ui.data.session.id));
    r.querySelectorAll('[data-cash-report]').forEach(b => b.onclick = () => openReport(b.dataset.cashReport));
    r.querySelectorAll('[data-cash-post]').forEach(b => b.onclick = async () => { const m = ui.data.movements.find(x => x.id === b.dataset.cashPost); b.disabled = true; try { await postToFinance({ ...m, spaceId: ui.data.session.spaceId }); renderPanel(); } catch (error) { toast(error.message, true); b.disabled = false; } });
    r.querySelectorAll('[data-cash-post-report]').forEach(b => b.onclick = async () => { const m = ui.report.movements.find(x => x.id === b.dataset.cashPostReport); b.disabled = true; try { await postToFinance({ ...m, movementType: m.type === 'closing_withdrawal' ? 'sangria' : m.movementType, spaceId: ui.report.session.spaceId }); openReport(ui.report.session.id); } catch (error) { toast(error.message, true); b.disabled = false; } });
    r.querySelectorAll('[data-cash-post-pending]').forEach(b => b.onclick = async () => { const e = ui.pendingEvents.find(x => x.id === b.dataset.cashPostPending); b.disabled = true; try { await postToFinance({ ...e, movementType: e.type === 'closing_withdrawal' ? 'sangria' : e.movementType }); renderFinance(); } catch (error) { toast(error.message, true); b.disabled = false; } });
    r.querySelector('[data-cash-copy]')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(reportText()); toast('Resumo copiado.'); } catch { toast('Não foi possível copiar.', true); } });
    r.querySelector('[data-cash-share]')?.addEventListener('click', () => navigator.share({ title: 'Fechamento de caixa', text: reportText() }).catch(() => null));
    r.querySelector('[data-cash-whatsapp]')?.addEventListener('click', () => window.open(`https://wa.me/?text=${encodeURIComponent(reportText())}`, '_blank', 'noopener'));
    r.querySelector('[data-cash-print]')?.addEventListener('click', () => { document.body.classList.add('cash-printing'); window.print(); setTimeout(() => document.body.classList.remove('cash-printing'), 500); });
    r.querySelectorAll('[data-cash-review]').forEach(b => b.onclick = () => review(b.dataset.cashReview));
    r.querySelectorAll('[data-cash-regularize]').forEach(b => b.onclick = () => regularize(b.dataset.cashRegularize));
    r.querySelectorAll('[data-cash-post-adj]').forEach(b => b.onclick = async () => { const m = ui.report.regularizations.find(x => x.id === b.dataset.cashPostAdj); b.disabled = true; try { await postToFinance({ ...m, spaceId: ui.report.session.spaceId }); openReport(ui.report.session.id); } catch (error) { toast(error.message, true); b.disabled = false; } });
    r.querySelectorAll('[data-cash-routing]').forEach(b => b.onclick = () => openRouting(b.dataset.cashRouting));
    r.querySelectorAll('[data-cash-fin-period]').forEach(b => b.onclick = () => { ui.finFilters = { ...ui.finFilters, period: b.dataset.cashFinPeriod }; renderFinance().catch(failure); });
    const finSpace = r.querySelector('[data-cash-fin-space]'); if (finSpace) finSpace.onchange = event => { ui.finFilters = { ...ui.finFilters, spaceId: event.target.value }; renderFinance().catch(failure); };
    const finHistory = r.querySelector('[data-cash-fin-history]'); if (finHistory) finHistory.onclick = () => { ui.filters = { ...ui.filters, spaceId: ui.finFilters?.spaceId || '', from: periodStart(ui.finFilters?.period).toISOString().slice(0, 10), onlyDivergent: true }; go('history'); };
    r.querySelectorAll('[data-cash-attachment]').forEach(b => b.onclick = async () => {
      try { const a = await CR.call('attachment_get', { eventId: b.dataset.cashAttachment }), url = URL.createObjectURL(new Blob([Uint8Array.from(atob(a.dataBase64), c => c.charCodeAt(0))], { type: a.mimeType })); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000); }
      catch (error) { toast(error.message, true); }
    });
  }
  function go(view) {
    ui.view = view;
    const run = { panel: () => renderPanel(), history: renderHistory, finance: renderFinance, config: renderConfig, closing: renderClosing }[view] || renderPanel;
    Promise.resolve().then(run).catch(failure);
  }
  addEventListener('keydown', event => { if (event.key === 'Escape' && document.body.classList.contains('cash-open') && !root().querySelector('.cash-sheet-bg')) close(); });

  window.CashRegisterUI = Object.freeze({
    async open({ spaceId, view = 'panel' } = {}) {
      ui.spaceId = spaceId || CR.currentSpace() || window.SpaceContext?.list?.()[0]?.id || '';
      if (!ui.spaceId) throw Error('Escolha um Espaço para usar o Controle de Caixa.');
      ui.info = null; ui.view = view; loading();
      try { ui.info = await CR.overview(ui.spaceId, { force: true }); } catch (error) { return failure(error); }
      go(view);
    },
    close, openReport,
  });
})();
