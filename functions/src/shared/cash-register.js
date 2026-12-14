/* VECONI Controle de Caixa: modelo puro, sem credenciais nem dados reais.
 * Compartilhado pelo aplicativo (window.CashRegisterModel) e pelas Functions.
 * O caixa NÃO é um segundo sistema financeiro: vendas, recebimentos e lançamentos
 * continuam nas suas fontes de verdade. Este módulo só classifica, soma e confere. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CashRegisterModel = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const VERSION = 1;
  const MODES = Object.freeze(['off', 'optional', 'required']);
  const MOVEMENTS = Object.freeze({
    suprimento: Object.freeze({ direction: 'in', label: 'Suprimento' }),
    sangria: Object.freeze({ direction: 'out', label: 'Sangria' }),
    despesa: Object.freeze({ direction: 'out', label: 'Despesa paga com a gaveta' }),
    devolucao: Object.freeze({ direction: 'out', label: 'Devolução em dinheiro' }),
  });
  // Cédulas e moedas do Real, em centavos.
  const DENOMINATIONS = Object.freeze([20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 25, 10, 5]);
  const INVALID = new Set(['cancelado', 'cancelada', 'cancelled', 'canceled', 'desfeito', 'desfeita', 'venda_desfeita', 'estornado', 'estornada', 'reversed', 'refunded', 'conflict']);
  const APPLIED = new Set(['applied', 'confirmed', 'paid', 'approved', 'completed']);
  const MAX_CENTS = 100000000000; // R$ 1 bilhão: limite defensivo.
  const fail = (message, code = 'invalid-argument') => { throw Object.assign(new Error(message), { code }); };
  const text = value => String(value ?? '').trim();
  const lower = value => text(value).toLocaleLowerCase('pt-BR');

  function cents(value, label = 'valor') {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CENTS) fail(`Informe um ${label} válido.`);
    return value;
  }
  function reaisToCents(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return 0;
    return Math.round(Math.abs(amount) * 100);
  }
  // Aceita "50", "50,00", "1.250,50", "R$ 25". Vazio vira null (não informado).
  function parseMoney(value) {
    const raw = text(value).replace(/\s/g, '').replace(/^R\$/i, '');
    if (!raw) return null;
    const normalized = raw.includes(',') ? raw.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.') : raw;
    if (!/^\d+(\.\d{1,2})?$/.test(normalized)) fail('Informe um valor em reais, por exemplo 50,00.');
    return cents(Math.round(Number(normalized) * 100));
  }
  function formatMoney(value) {
    const amount = Number(value || 0) / 100;
    return amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  // Troco: o valor recebido nunca altera a entrada financeira, que segue sendo o valor devido.
  function change(dueCents, receivedCents) {
    cents(dueCents, 'valor devido');
    if (receivedCents === null || receivedCents === undefined) return { dueCents, receivedCents: null, changeCents: 0, missingCents: 0, sufficient: true, informed: false };
    cents(receivedCents, 'valor recebido');
    const delta = receivedCents - dueCents;
    return { dueCents, receivedCents, changeCents: Math.max(0, delta), missingCents: Math.max(0, -delta), sufficient: delta >= 0, informed: true };
  }
  // Sugestões de cédulas: próximos valores "redondos" acima do devido.
  function suggestions(dueCents, limit = 4) {
    cents(dueCents, 'valor devido');
    if (!dueCents) return [];
    const out = new Set();
    for (const step of [200, 500, 1000, 2000, 5000, 10000, 20000]) {
      const next = Math.ceil(dueCents / step) * step;
      if (next > dueCents) out.add(next);
      if (out.size >= limit) break;
    }
    return [...out].sort((a, b) => a - b).slice(0, limit);
  }
  function denominationTotal(counts = {}) {
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) fail('Contagem inválida.');
    let total = 0;
    for (const [key, quantity] of Object.entries(counts)) {
      const value = Number(key);
      if (!DENOMINATIONS.includes(value)) fail('Cédula ou moeda desconhecida.');
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100000) fail('Quantidade de cédulas inválida.');
      total += value * quantity;
    }
    return cents(total, 'total contado');
  }

  // --- Configuração -------------------------------------------------------
  function slug(value, label) {
    const id = text(value);
    if (!/^[-A-Za-z0-9_]{3,64}$/.test(id)) fail(`${label} inválido.`);
    return id;
  }
  function accountRef(value) {
    if (!value) return null;
    const id = slug(value.id, 'Conta'), homeSpaceId = slug(value.homeSpaceId, 'Espaço da conta');
    return { id, homeSpaceId, name: text(value.name).slice(0, 80) || 'Conta' };
  }
  function normalizeConfig(input = {}) {
    const mode = MODES.includes(input.mode) ? input.mode : 'off';
    const terminals = (Array.isArray(input.terminals) ? input.terminals : []).slice(0, 20).map(item => ({
      id: slug(item.id, 'Maquininha'),
      name: text(item.name).slice(0, 40) || fail('Informe o nome da maquininha.'),
      active: item.active !== false,
      credit: item.credit !== false,
      debit: item.debit !== false,
      account: accountRef(item.account),
    }));
    const pixDestinations = (Array.isArray(input.pixDestinations) ? input.pixDestinations : []).slice(0, 10).map(item => ({
      id: slug(item.id, 'Destino Pix'),
      name: text(item.name).slice(0, 40) || fail('Informe o nome do destino Pix.'),
      active: item.active !== false,
      account: accountRef(item.account),
    }));
    const registers = (Array.isArray(input.registers) ? input.registers : []).slice(0, 10).map(item => ({
      id: slug(item.id, 'Caixa'),
      name: text(item.name).slice(0, 40) || fail('Informe o nome do caixa.'),
      active: item.active !== false,
      cashAccount: accountRef(item.cashAccount),
    }));
    if (mode !== 'off' && !registers.some(item => item.active)) fail('Cadastre ao menos um caixa ativo.');
    const unique = list => new Set(list.map(item => item.id)).size === list.length || fail('Identificadores repetidos na configuração.');
    unique(terminals); unique(pixDestinations); unique(registers);
    const threshold = value => value === null || value === undefined || value === '' ? 0 : cents(Number(value), 'limite');
    return {
      version: VERSION, mode, terminals, pixDestinations, registers,
      blindClose: input.blindClose === true,
      justificationAboveCents: threshold(input.justificationAboveCents),
      approvalAboveCents: threshold(input.approvalAboveCents),
    };
  }

  // --- Classificação por instrumento ---------------------------------------
  // Forma de pagamento, maquininha e destino financeiro são coisas diferentes.
  // A linha de conferência é o instrumento (gaveta, destino Pix, maquininha+modalidade),
  // que é o que o funcionário confere no extrato ou no relatório da maquininha.
  const cardKind = value => ['credit', 'debit'].includes(value) ? value : 'unknown';
  function saleInstrument(sale = {}) {
    const method = lower(sale.formaPagamento || sale.paymentMethod), ctx = sale.cashRegister || {};
    if (lower(sale.status) === 'fiado' || method === 'fiado') return { key: 'fiado', kind: 'fiado' };
    if (method === 'dinheiro' || method === 'cash') return { key: 'cash', kind: 'cash' };
    if (method === 'pix') return { key: `pix:${text(ctx.pixDestinationId) || 'default'}`, kind: 'pix', destinationId: text(ctx.pixDestinationId) || null };
    if (method === 'cartao_presencial' || sale.paymentMetadata?.channel === 'card_present') return { key: 'card:integrated:unknown', kind: 'card', terminalId: 'integrated', cardKind: 'unknown' };
    if (method === 'cartao' || method === 'credit_card' || method === 'debit_card') {
      const kind = method === 'credit_card' ? 'credit' : method === 'debit_card' ? 'debit' : cardKind(ctx.cardKind);
      const terminalId = text(ctx.terminalId) || 'none';
      return { key: `card:${terminalId}:${kind}`, kind: 'card', terminalId, cardKind: kind };
    }
    return { key: `other:${method || 'other'}`, kind: 'other', method: method || 'other' };
  }
  function paymentInstrument(payment = {}) {
    const method = lower(payment.paymentMethod || payment.formaPagamento), ctx = payment.cashRegister || {};
    if (method === 'cash' || method === 'dinheiro') return { key: 'cash', kind: 'cash' };
    if (method === 'pix') return { key: `pix:${text(ctx.pixDestinationId) || 'default'}`, kind: 'pix', destinationId: text(ctx.pixDestinationId) || null };
    if (method === 'credit_card' || method === 'debit_card') {
      const terminalId = text(ctx.terminalId) || 'none', kind = method === 'credit_card' ? 'credit' : 'debit';
      return { key: `card:${terminalId}:${kind}`, kind: 'card', terminalId, cardKind: kind };
    }
    return { key: `other:${method || 'other'}`, kind: 'other', method: method || 'other' };
  }
  function instrumentLabel(key, config = {}) {
    const [kind, a, b] = String(key).split(':');
    if (kind === 'cash') return 'Dinheiro (gaveta)';
    if (kind === 'fiado') return 'Fiado (a receber)';
    if (kind === 'pix') {
      const destination = (config.pixDestinations || []).find(item => item.id === a);
      return `Pix — ${destination?.name || (a === 'default' ? 'destino padrão' : 'destino removido')}`;
    }
    if (kind === 'card') {
      const modality = b === 'credit' ? 'Crédito' : b === 'debit' ? 'Débito' : 'Cartão';
      if (a === 'integrated') return `${modality} — maquininha integrada`;
      const terminal = (config.terminals || []).find(item => item.id === a);
      return `${modality} — ${terminal?.name || (a === 'none' ? 'maquininha não informada' : 'maquininha removida')}`;
    }
    const names = { transfer: 'Transferência', other: 'Outra forma', pago: 'Pago (forma não informada)' };
    return names[a] || `Outra forma (${a || 'não informada'})`;
  }
  const order = key => key === 'cash' ? 0 : key.startsWith('pix:') ? 1 : key.startsWith('card:') ? 2 : key === 'fiado' ? 9 : 5;

  const saleCents = sale => reaisToCents(sale.valorFinal ?? sale.valorTotal ?? sale.total ?? 0);
  const isCancelledSale = sale => Boolean(sale.active === false || sale.ativo === false || sale.deletedAt || sale.cancelOperationId || sale.cancelledAt || sale.reversedAt || INVALID.has(lower(sale.status)));
  const isReversedPayment = payment => Boolean(payment.reversedAt || payment.cancelledAt || payment.deletedAt || INVALID.has(lower(payment.applicationStatus || payment.status)));
  const isAppliedPayment = payment => APPLIED.has(lower(payment.applicationStatus)) || APPLIED.has(lower(payment.status));
  const paymentCents = payment => reaisToCents(payment.effectiveAmount ?? payment.valor ?? payment.amount ?? 0);
  // Pagamento misto ainda não existe no PDV. Se existir, só a parcela em dinheiro gera troco.
  function tenderIssue(sale) {
    const ctx = sale.cashRegister || {};
    if (ctx.receivedCents === undefined || ctx.receivedCents === null) return null;
    const due = Number.isSafeInteger(ctx.cashPortionCents) ? ctx.cashPortionCents : saleCents(sale);
    if (!Number.isSafeInteger(ctx.receivedCents) || !Number.isSafeInteger(ctx.changeCents)) return 'tender-invalid';
    if (ctx.receivedCents < due || ctx.changeCents !== ctx.receivedCents - due) return 'tender-mismatch';
    return null;
  }

  // Resumo da sessão a partir das fontes de verdade. Nunca cria valor: só soma o que existe.
  function summarize({ session = {}, sales = [], payments = [], movements = [], config = {}, pendingLocal = {} } = {}) {
    const lines = new Map(), issues = [], seenSales = new Set(), seenPayments = new Set(), seenMovements = new Set();
    const line = (key, extra = {}) => {
      if (!lines.has(key)) lines.set(key, { key, label: instrumentLabel(key, config), salesCents: 0, salesCount: 0, receiptsCents: 0, receiptsCount: 0, ...extra });
      return lines.get(key);
    };
    const result = {
      version: VERSION, sessionId: session.id || null, spaceId: session.spaceId || null, registerId: session.registerId || null,
      openingCents: Number(session.opening?.countedCents || 0),
      salesCount: 0, revenueCents: 0, paidSalesCents: 0, fiadoCents: 0, fiadoCount: 0,
      receiptsCents: 0, receiptsCount: 0, pendingReceiptsCount: 0, pendingReceiptsCents: 0,
      exchangeCreditCents: 0,
      cancellations: [], cancelledCents: 0, reversedReceipts: [], reversedReceiptsCents: 0,
      movements: { suprimento: 0, sangria: 0, despesa: 0, devolucao: 0 }, movementCount: 0,
      expectedCashCents: 0, cashSalesCents: 0, cashReceiptsCents: 0,
      lines: [], saleIds: [], paymentIds: [], movementIds: [], issues,
      pendingLocalSales: Number(pendingLocal.sales || 0), pendingLocalReceipts: Number(pendingLocal.receipts || 0),
    };
    line('cash');
    for (const sale of sales) {
      if (!sale || seenSales.has(sale.id)) continue;
      seenSales.add(sale.id);
      if (session.spaceId && sale.spaceId !== session.spaceId) { issues.push({ type: 'sale-foreign-space', id: sale.id }); continue; }
      if (session.id && sale.cashRegister?.sessionId !== session.id) { issues.push({ type: 'sale-other-session', id: sale.id }); continue; }
      const amount = saleCents(sale), instrument = saleInstrument(sale);
      result.saleIds.push(sale.id);
      if (isCancelledSale(sale)) {
        result.cancellations.push({ id: sale.id, cents: amount, key: instrument.key, label: instrumentLabel(instrument.key, config), at: sale.cancelledAt || sale.deletedAt || null });
        result.cancelledCents += amount;
        continue;
      }
      result.salesCount += 1; result.revenueCents += amount;
      if (instrument.kind === 'fiado') { result.fiadoCents += amount; result.fiadoCount += 1; line('fiado').salesCents += amount; line('fiado').salesCount += 1; continue; }
      result.paidSalesCents += amount;
      let moneyCents = amount;
      if (sale.source === 'exchange_credit_checkout' && Number.isSafeInteger(sale.cashReceivedCents)) {
        moneyCents = sale.cashReceivedCents; result.exchangeCreditCents += amount - moneyCents;
      }
      const target = line(instrument.key); target.salesCents += moneyCents; target.salesCount += 1;
      const issue = tenderIssue(sale); if (issue) issues.push({ type: issue, id: sale.id });
      if (sale.syncState === 'pending' || sale.status === 'pending_sync') issues.push({ type: 'sale-pending-sync', id: sale.id });
    }
    for (const payment of payments) {
      if (!payment || seenPayments.has(payment.id)) continue;
      seenPayments.add(payment.id);
      if (session.spaceId && payment.spaceId !== session.spaceId) { issues.push({ type: 'payment-foreign-space', id: payment.id }); continue; }
      if (session.id && payment.cashRegister?.sessionId !== session.id) { issues.push({ type: 'payment-other-session', id: payment.id }); continue; }
      const amount = paymentCents(payment), instrument = paymentInstrument(payment);
      result.paymentIds.push(payment.id);
      if (isReversedPayment(payment)) { result.reversedReceipts.push({ id: payment.id, cents: amount, key: instrument.key }); result.reversedReceiptsCents += amount; continue; }
      if (!isAppliedPayment(payment)) { result.pendingReceiptsCount += 1; result.pendingReceiptsCents += amount; continue; }
      result.receiptsCents += amount; result.receiptsCount += 1;
      const target = line(instrument.key); target.receiptsCents += amount; target.receiptsCount += 1;
    }
    for (const movement of movements) {
      if (!movement || seenMovements.has(movement.id) || !MOVEMENTS[movement.movementType]) continue;
      if (movement.status === 'voided') continue;
      seenMovements.add(movement.id);
      result.movementIds.push(movement.id);
      result.movements[movement.movementType] += Number(movement.amountCents || 0);
      result.movementCount += 1;
    }
    const cash = line('cash');
    result.cashSalesCents = cash.salesCents; result.cashReceiptsCents = cash.receiptsCents;
    const m = result.movements;
    result.expectedCashCents = result.openingCents + cash.salesCents + cash.receiptsCents + m.suprimento - m.sangria - m.despesa - m.devolucao;
    if (result.expectedCashCents < 0) issues.push({ type: 'expected-cash-negative', cents: result.expectedCashCents });
    for (const item of lines.values()) {
      item.expectedCents = item.key === 'cash' ? result.expectedCashCents : item.salesCents + item.receiptsCents;
      item.conferable = item.key !== 'fiado';
    }
    result.lines = [...lines.values()].sort((a, b) => order(a.key) - order(b.key) || a.key.localeCompare(b.key));
    result.saleIds.sort(); result.paymentIds.sort(); result.movementIds.sort();
    return result;
  }

  // Conferência: valores informados nunca são alterados; a diferença é só registrada.
  function conference(summary, declared = {}, config = {}) {
    const values = declared.lines || {};
    const lines = summary.lines.filter(item => item.conferable).map(item => {
      const raw = values[item.key] || {}, informed = Number.isSafeInteger(raw.declaredCents);
      if (informed) cents(raw.declaredCents, 'valor conferido');
      const diff = informed ? raw.declaredCents - item.expectedCents : null;
      return {
        key: item.key, label: item.label, expectedCents: item.expectedCents,
        declaredCents: informed ? raw.declaredCents : null, differenceCents: diff,
        status: !informed ? (item.expectedCents === 0 ? 'sem_movimento' : 'nao_conferido') : diff === 0 ? 'ok' : diff > 0 ? 'sobra' : 'falta',
        note: text(raw.note).slice(0, 300),
      };
    });
    const divergent = lines.filter(item => item.differenceCents);
    const largest = divergent.reduce((max, item) => Math.max(max, Math.abs(item.differenceCents)), 0);
    const missing = lines.filter(item => item.status === 'nao_conferido');
    return {
      lines, divergenceCount: divergent.length, largestDivergenceCents: largest,
      netDivergenceCents: divergent.reduce((sum, item) => sum + item.differenceCents, 0),
      unconferredCount: missing.length,
      requiresJustification: divergent.some(item => Math.abs(item.differenceCents) > Number(config.justificationAboveCents || 0)),
      requiresApproval: divergent.some(item => Math.abs(item.differenceCents) > Number(config.approvalAboveCents || 0)) || missing.length > 0,
    };
  }

  function openingCheck({ previousLeftCents = null, countedCents, firstOpening = false }) {
    cents(countedCents, 'valor contado');
    if (firstOpening || previousLeftCents === null) return { expectedCents: null, differenceCents: 0, status: 'primeira_abertura' };
    const differenceCents = countedCents - previousLeftCents;
    return { expectedCents: previousLeftCents, differenceCents, status: differenceCents === 0 ? 'ok' : differenceCents > 0 ? 'sobra' : 'falta' };
  }

  // Retirada no fechamento: o que fica + o que sai = contado. Nunca inventa dinheiro.
  function closingSplit(countedCents, leaveCents) {
    cents(countedCents, 'valor contado'); cents(leaveCents, 'valor que fica');
    if (leaveCents > countedCents) fail('O valor que fica na gaveta não pode superar o dinheiro contado.');
    return { leaveCents, withdrawCents: countedCents - leaveCents };
  }

  const STATUS_LABEL = { ok: 'Conferido', sobra: 'Sobra', falta: 'Falta', nao_conferido: 'Não conferido', sem_movimento: 'Sem movimento', em_revisao: 'Enviado ao responsável' };
  function reportText(report = {}) {
    const s = report.summary || {}, c = report.conference || {}, money = formatMoney, when = value => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';
    const rows = [
      `*Fechamento de caixa — ${report.registerName || 'Caixa'}*`,
      `${report.businessName || 'Empresa'} · ${report.spaceName || 'Espaço'}`,
      `Operador: ${report.openedByName || '—'}${report.closedByName && report.closedByName !== report.openedByName ? ` · Fechado por ${report.closedByName}` : ''}`,
      `Abertura: ${when(report.openedAt)}`, `Fechamento: ${when(report.closedAt)}`, '',
      `Saldo inicial: ${money(s.openingCents)}`,
      `Vendas: ${s.salesCount || 0} · Faturamento: ${money(s.revenueCents)}`,
      `Fiado (a receber): ${money(s.fiadoCents)}`,
      `Recebimentos de fiado: ${money(s.receiptsCents)}`,
      `Suprimentos: ${money(s.movements?.suprimento)} · Sangrias: ${money(s.movements?.sangria)}`,
      `Despesas da gaveta: ${money(s.movements?.despesa)} · Devoluções: ${money(s.movements?.devolucao)}`,
      `Cancelamentos: ${(s.cancellations || []).length} (${money(s.cancelledCents)})`, '',
      '*Conferência*',
      ...(c.lines || []).map(item => `• ${item.label}: sistema ${report.hideExpected ? '—' : money(item.expectedCents)} · informado ${item.declaredCents === null ? '—' : money(item.declaredCents)}${item.differenceCents ? ` · diferença ${money(item.differenceCents)}` : ''} (${STATUS_LABEL[item.status] || item.status})`),
      '', `Dinheiro esperado: ${report.hideExpected ? '—' : money(s.expectedCashCents)} · Contado: ${money(report.cashCountedCents)}`,
      `Fica para a próxima abertura: ${money(report.leaveCents)} · Retirado: ${money(report.withdrawCents)}`,
    ];
    if (report.justification) rows.push(`Justificativa: ${report.justification}`);
    if (report.reviewStatus) rows.push(`Situação: ${report.reviewStatus === 'approved' ? `Aprovado por ${report.reviewedByName || 'responsável'}` : report.reviewStatus === 'pending' ? 'Aguardando aprovação do responsável' : 'Sem divergências'}`);
    if (report.provisional) rows.push('⚠️ Fechamento provisório: havia operações pendentes de sincronização.');
    if (report.lateOperations) rows.push(`⚠️ ${report.lateOperations} operação(ões) chegaram após o fechamento e estão listadas à parte.`);
    return rows.join('\n');
  }

  return Object.freeze({
    VERSION, MODES, MOVEMENTS, DENOMINATIONS, STATUS_LABEL,
    cents, reaisToCents, parseMoney, formatMoney, change, suggestions, denominationTotal,
    normalizeConfig, saleInstrument, paymentInstrument, instrumentLabel,
    isCancelledSale, isReversedPayment, isAppliedPayment, saleCents, paymentCents, tenderIssue,
    summarize, conference, openingCheck, closingSplit, reportText,
  });
});
