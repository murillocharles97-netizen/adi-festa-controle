// Cenário fictício do Resumo financeiro. Usado pelos testes Node e pelo laboratório de navegador.
// Nenhum nome, valor ou identificador daqui pertence a um cliente real.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FinancialResumoScenario = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const NOW = '2026-12-17T14:00:00';
  const OWNER = 'qa-owner', BUSINESS = 'qa-business', SHOP = 'qa-atelie', KIOSK = 'qa-quiosque', HOME = 'qa-casa';
  const at = (key, hour = 11) => new Date(`${key}T${String(hour).padStart(2, '0')}:00:00`).toISOString();
  const money = value => Math.round(value * 100);
  const caps = sales => ({ finance: true, sales, products: sales, inventory: sales, goals: sales });
  const auto = enabled => ({ enabled, linkedBusinessId: BUSINESS, activatedAt: at('2026-01-05'), defaultIncomeFinancialAccountId: 'acc-inter',
    defaultIncomeFinancialAccountHomeSpaceId: SHOP, autoIncome: { sales: true, customerPayments: true, onlineOrders: true } });
  const spaces = () => [
    { id: SHOP, name: 'Ateliê Modelo', type: 'business', legacyFinancialType: 'business', operationalType: 'unit', businessId: BUSINESS,
      linkedBusinessId: BUSINESS, ownerUid: OWNER, isDefault: true, active: true, status: 'active', icon: 'store', capabilities: caps(true), automation: auto(true) },
    { id: KIOSK, name: 'Quiosque Praça', type: 'business', legacyFinancialType: 'business', operationalType: 'operation', businessId: BUSINESS,
      linkedBusinessId: BUSINESS, ownerUid: OWNER, active: true, status: 'active', icon: 'briefcase-business', capabilities: caps(true), automation: auto(true) },
    { id: HOME, name: 'Casa', type: 'personal', legacyFinancialType: 'personal', operationalType: 'personal', ownerUid: OWNER,
      active: true, status: 'active', icon: 'home', capabilities: caps(false), automation: { enabled: false } },
  ];
  // [dia, valor, custo, recebido na hora]
  const december = [[1, 320, 118, 320], [2, 410, 160, 410], [3, 275, 96, 175], [4, 590, 214, 590], [5, 720, 280, 720], [7, 260, 90, 260], [8, 385, 150, 385],
    [9, 455, 170, 255], [10, 510, 196, 510], [11, 640, 230, 640], [12, 815, 310, 815], [14, 330, 124, 330], [15, 470, 180, 470], [16, 560, 205, 380], [17, 650, 138.75, 650]];
  const november = [[2, 290, 112, 290], [4, 365, 150, 365], [5, 480, 190, 480], [6, 530, 205, 430], [7, 690, 270, 690], [9, 240, 88, 240], [11, 395, 160, 395],
    [12, 450, 172, 450], [13, 520, 208, 520], [14, 610, 240, 610], [16, 310, 120, 310], [17, 415, 160, 415], [19, 505, 190, 505], [21, 780, 300, 780], [24, 350, 130, 350], [27, 620, 236, 620], [30, 430, 170, 430]];
  const kiosk = [['2026-11-08', 180, 70, 180], ['2026-11-15', 220, 84, 220], ['2026-12-06', 210, 80, 210], ['2026-12-13', 265, 98, 265]];
  function sales() {
    const build = (spaceId, key, [total, cost, paid], index) => ({
      id: `venda-${spaceId}-${key}-${index}`, businessId: BUSINESS, spaceId, financialSpaceId: spaceId, clienteId: 'cliente-1', clienteNome: 'Cliente Exemplo',
      data: at(key, 10 + index % 8), createdAt: at(key, 10 + index % 8), valorTotal: total, valorFinal: total, valorPago: paid, custoTotal: cost, lucro: +(total - cost).toFixed(2),
      status: paid < total ? 'parcial' : 'pago', formaPagamento: 'pix',
      itens: [{ produtoId: 'produto-1', nome: 'Produto Exemplo', quantidade: 1, subtotalFinal: total, custoUnitario: cost, custoTotal: cost, lucro: +(total - cost).toFixed(2) }],
    });
    const day = (month, number) => `${month}-${String(number).padStart(2, '0')}`;
    return [
      ...december.map(([number, ...values], index) => build(SHOP, day('2026-12', number), values, index)),
      ...november.map(([number, ...values], index) => build(SHOP, day('2026-11', number), values, index)),
      ...kiosk.map(([key, ...values], index) => build(KIOSK, key, values, index)),
      { ...build(SHOP, '2026-12-10', [145, 60, 145], 90), id: 'venda-cancelada', status: 'cancelada', cancelledAt: at('2026-12-11', 9) },
    ];
  }
  const entry = (spaceId, id, description, amount, direction, key, extra = {}) => {
    const paid = extra.status !== 'pending', when = at(key, extra.hour || 12);
    return { id, operationId: id, idempotencyKey: id, financialSpaceId: spaceId, ownerUid: OWNER, description, amountCents: money(amount), direction,
      status: 'paid', occurredAt: paid ? when : null, paidAt: paid ? when : null, dueAt: when, sortAt: when, periodKey: when.slice(0, 7), categorySchemaVersion: 2, paymentMethod: 'pix', ...extra };
  };
  const category = (root, sub, name, subName) => ({ categoryId: `default_business_${root}`, categoryName: name, subcategoryId: `default_business_${root}_${sub}`, subcategoryName: subName });
  const rent = category('structure', 'rent', 'Estrutura', 'Aluguel'), energy = category('structure', 'energy', 'Estrutura', 'Energia'), ads = category('marketing', 'ads', 'Marketing', 'Anúncios'),
    stock = category('inventory', 'merchandise', 'Estoque e mercadorias', 'Mercadorias'), supplies = category('inventory', 'supplies', 'Estoque e mercadorias', 'Insumos'),
    fuel = category('transport', 'fuel', 'Transporte', 'Combustível'), systems = category('systems', 'software', 'Sistemas e assinaturas', 'Software'), draw = { categoryId: 'default_business_withdrawals', categoryName: 'Retiradas' };
  function entries() {
    const rows = [];
    for (const sale of sales()) {
      const key = sale.data.slice(0, 10);
      rows.push(entry(sale.spaceId, `receb-${sale.id}`, 'Recebimento de venda', sale.valorPago, 'in', key, { sourceType: 'sale_receipt', sourceId: sale.id, autoGenerated: true,
        financialAccountId: 'acc-inter', categoryId: 'default_business_sales', categoryName: 'Vendas', ...(sale.id === 'venda-cancelada' ? { reversedByEntryId: 'estorno-venda-cancelada' } : {}) }));
    }
    rows.push(entry(SHOP, 'estorno-venda-cancelada', 'Estorno de venda cancelada', 145, 'out', '2026-12-11', { entryType: 'automatic_reversal', reversesEntryId: 'receb-venda-cancelada', sourceType: 'sale_reversal', financialAccountId: 'acc-inter' }));
    const shop = (...args) => rows.push(entry(SHOP, ...args)), account = { financialAccountId: 'acc-inter' };
    shop('fiado-antigo', 'Fiado de outubro recebido', 180, 'in', '2026-12-09', { sourceType: 'customer_payment', autoGenerated: true, ...account });
    shop('aluguel-nov', 'Aluguel da loja', 780, 'out', '2026-11-05', { ...rent, ...account }); shop('energia-nov', 'Energia elétrica', 196, 'out', '2026-11-10', { ...energy, ...account });
    shop('anuncios-nov', 'Anúncios do mês', 240, 'out', '2026-11-18', { ...ads, ...account }); shop('compra-nov', 'Reposição de mercadorias', 1150, 'out', '2026-11-03', { ...stock, ...account });
    shop('aluguel-dez', 'Aluguel da loja', 780, 'out', '2026-12-05', { ...rent, ...account }); shop('energia-dez', 'Energia elétrica', 212.4, 'out', '2026-12-10', { ...energy, ...account });
    shop('compra-dez', 'Reposição de mercadorias', 1240, 'out', '2026-12-08', { ...stock, ...account }); shop('insumos-dez', 'Embalagens e insumos', 96, 'out', '2026-12-14', { ...supplies, ...account });
    shop('combustivel-dez', 'Combustível das entregas', 170, 'out', '2026-12-17', { ...fuel, ...account, hour: 15 });
    shop('retirada-dez', 'Retirada do titular', 600, 'out', '2026-12-15', { ...draw, ...account });
    shop('fatura-nov-paga', 'Pagamento da fatura Inter', 612.9, 'out', '2026-12-04', { sourceType: 'credit_card_invoice_payment', expenseRecognized: false, creditCardId: 'card-inter', categoryId: 'credit_card_invoice', categoryName: 'Faturas', ...account });
    shop('cartao-sistema', 'Assinatura do sistema', 89.9, 'out', '2026-12-06', { ...systems, sourceType: 'credit_card_purchase', cashFlowEffect: false, paymentMethod: 'credit_card', creditCardId: 'card-inter', creditCardInvoiceId: 'card-inter_2026-12' });
    shop('cartao-anuncios', 'Anúncios no cartão', 260, 'out', '2026-12-12', { ...ads, sourceType: 'credit_card_purchase', cashFlowEffect: false, paymentMethod: 'credit_card', creditCardId: 'card-inter', creditCardInvoiceId: 'card-inter_2026-12' });
    shop('transf-saida', 'Transferência para reserva', 300, 'out', '2026-12-11', { sourceType: 'transfer', cashFlowEffect: false, expenseRecognized: false, transferId: 'transf-1', ...account });
    shop('transf-entrada', 'Transferência para reserva', 300, 'in', '2026-12-11', { sourceType: 'transfer', cashFlowEffect: false, expenseRecognized: false, transferId: 'transf-1', financialAccountId: 'acc-reserva' });
    const pending = { status: 'pending' };
    shop('pend-internet', 'Internet da loja', 119.9, 'out', '2026-12-15', { ...systems, ...pending }); shop('pend-fornecedor', 'Fornecedor de tecidos', 540, 'out', '2026-12-21', { ...stock, ...pending });
    shop('pend-contador', 'Contador', 280, 'out', '2026-12-28', { categoryId: 'default_business_services', categoryName: 'Serviços', ...pending });
    shop('pend-encomenda', 'Encomenda aprovada', 450, 'in', '2026-12-23', { sourceType: 'manual_income', categoryId: 'default_business_sales', categoryName: 'Vendas', ...pending });
    rows.push(entry(KIOSK, 'taxa-nov', 'Taxa do ponto', 120, 'out', '2026-11-08', { ...rent, ...account }), entry(KIOSK, 'taxa-dez', 'Taxa do ponto', 120, 'out', '2026-12-06', { ...rent, ...account }));
    rows.push(entry(HOME, 'mercado-dez', 'Mercado', 318.7, 'out', '2026-12-13', { categoryId: 'default_personal_food', categoryName: 'Alimentação', sourceType: 'credit_card_purchase', cashFlowEffect: false, paymentMethod: 'credit_card', creditCardId: 'card-nubank', creditCardInvoiceId: 'card-nubank_2026-12' }),
      entry(HOME, 'salario-dez', 'Pró-labore', 600, 'in', '2026-12-15', { sourceType: 'manual_income', categoryId: 'default_personal_income', categoryName: 'Receitas', financialAccountId: 'acc-casa' }));
    return rows;
  }
  const account = (id, home, name, type, institution, balance, extra = {}) => ({ id, financialSpaceId: home, accountHomeSpaceId: home, ownerUid: OWNER, name, type, institution, institutionKey: extra.institutionKey || 'sem_instituicao',
    initialBalanceCents: 0, currentBalanceCents: money(balance), includeInAvailableBalance: true, active: true, accessMode: 'single_space', allowedFinancialSpaceIds: [home], defaultFinancialSpaceId: home, schemaVersion: 5, ...extra });
  const accounts = () => [account('acc-inter', SHOP, 'Inter', 'bank_account', 'Banco Inter', 3260.4, { institutionKey: 'banco_inter', accessMode: 'all_spaces', allowedFinancialSpaceIds: [] }),
    account('acc-reserva', SHOP, 'Reserva', 'savings', 'Banco Inter', 1200, { institutionKey: 'banco_inter' }), account('acc-gaveta', SHOP, 'Dinheiro da loja', 'cash_wallet', null, 386.5), account('acc-casa', HOME, 'Conta da casa', 'bank_account', 'Nubank', 742.1, { institutionKey: 'nubank' })];
  const card = (id, home, name, institution, last4, limitCents, closingDay, dueDay) => ({ id, financialSpaceId: home, cardHomeSpaceId: home, ownerUid: OWNER, name, institution, last4, limitCents, closingDay, dueDay, paymentAccountId: 'acc-inter',
    accessMode: 'all_spaces', allowedFinancialSpaceIds: [], defaultFinancialSpaceId: home, active: true, schemaVersion: 3 });
  const cards = () => [card('card-inter', SHOP, 'Inter Gold', 'Banco Inter', '4821', 520000, 14, 22), card('card-nubank', HOME, 'Nubank', 'Nubank', '9073', 380000, 20, 28)];
  const invoice = (cardValue, referenceKey, dueDate, total, spaceTotals) => ({ id: `${cardValue.id}_${referenceKey}`, financialSpaceId: cardValue.cardHomeSpaceId, ownerUid: OWNER, creditCardId: cardValue.id, cardHomeSpaceId: cardValue.cardHomeSpaceId,
    cardName: cardValue.name, cardLast4: cardValue.last4, referenceKey, referenceYear: 2026, referenceMonth: Number(referenceKey.slice(5)), dueDate: at(dueDate), purchasesTotalCents: money(total), adjustmentsTotalCents: 0, paidTotalCents: 0,
    amountDueCents: money(total), remainingCents: money(total), status: 'open', spaceTotals, categoryTotals: {}, spacesUsedIds: Object.keys(spaceTotals), projectionVersion: 1 });
  const invoices = () => { const [inter, nubank] = cards(); return [invoice(inter, '2026-12', '2026-12-22', 349.9, { [SHOP]: 34990 }), invoice(nubank, '2026-12', '2026-12-28', 318.7, { [HOME]: 31870 }), invoice(inter, '2027-01', '2027-01-22', 120, { [SHOP]: 12000 })]; };
  function documents() {
    const result = {}, put = (home, collection, rows) => { for (const row of rows) result[`financialSpaces/${home(row)}/${collection}/${row.id}`] = row; };
    put(row => row.financialSpaceId, 'entries', entries()); put(row => row.accountHomeSpaceId, 'financialAccounts', accounts());
    put(row => row.cardHomeSpaceId, 'creditCards', cards()); put(row => row.cardHomeSpaceId, 'creditCardInvoices', invoices());
    return result;
  }
  const products = () => [{ id: 'produto-1', businessId: BUSINESS, nome: 'Produto Exemplo', categoria: 'Geral', preco: 120, custo: 45, estoqueAtual: 20, estoqueMinimo: 3, ativo: true }];
  const clients = () => [{ id: 'cliente-1', businessId: BUSINESS, nome: 'Cliente Exemplo', telefone: '11900000000', ativo: true, saldo: -480, spaceId: SHOP, customerSpaceIds: [SHOP], criadoEm: at('2026-09-01') }];
  return { NOW, OWNER, BUSINESS, SHOP, KIOSK, HOME, at, spaces, sales, entries, entry, accounts, cards, invoices, documents, products, clients };
});
