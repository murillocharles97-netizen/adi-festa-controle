'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const vm = require('node:vm');
const SaleMoney = require('../js/sale-money');
const InstallmentPlan = require('../functions/src/shared/installment-plan');

const readApp = file => fs.readFileSync(new URL('../js/' + file, require('node:url').pathToFileURL(__filename)), 'utf8');
const checkout = readApp('checkout.js');
const start = checkout.indexOf('  function discountSnapshot(');
const end = checkout.indexOf('  const cartCount =', start);
assert.ok(start >= 0 && end > start);
const discountSnapshot = checkout.slice(start, end);
const batchSource = readApp('batch-sales.js');
const clone = value => structuredClone(value);
const discount = (type, value) => ({ type, value });
const item = (key, quantity = 1, adjustment) => ({ key, quantity, discount: adjustment });
const row = (id, items = [item('produto-a')], extras = {}) => ({ clientId: 'cliente-' + id, items, ...extras });

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  const data = {
    produtos: [
      { id: 'produto-a', businessId: 'empresa-qa', nome: 'Produto QA A', preco: 50, custo: 12, estoqueAtual: 100 },
      { id: 'produto-b', businessId: 'empresa-qa', nome: 'Produto QA B', preco: 35, custo: 9, estoqueAtual: 100 },
      { id: 'produto-c', businessId: 'empresa-qa', nome: 'Produto com variante', preco: 50, custo: 12, hasVariations: true },
      { id: 'produto-service', nome: 'Serviço QA', itemKind: 'service', preco: 80 },
      { id: 'produto-another-space', nome: 'Outro Espaço QA', spaceId: 'outro-espaco', preco: 15, estoqueAtual: 100 },
    ],
    variacoesProdutos: [
      { id: 'variante-a', parentProductId: 'produto-c', displayName: 'Modelo A', price: 42, cost: 12, stock: 5, onlineReservedStock: 1 },
      { id: 'variante-b', parentProductId: 'produto-c', displayName: 'Modelo B', price: 45, cost: 12, stock: 3 },
      { id: 'variante-c', parentProductId: 'produto-c', displayName: 'Modelo inativo', active: false, price: 45, stock: 2 },
    ],
  };
  return {
    data, records: new Map(), sales: new Map(), locks: new Set(),
    calls: [], probes: [], writes: [], effects: [], terminalPayments: [],
  };
}

function runtime(state = fixture()) {
  const identity = { business: 'empresa-qa', generation: 0, user: 'operador-qa', space: 'espaco-qa', canSell: true };
  const flags = { online: true, canItemDiscount: true, canDiscount: true, remote: 'review', pending: false };
  const hooks = {};
  const principal = () => JSON.stringify([identity.user, identity.generation]);
  const scope = () => JSON.stringify([identity.business, identity.space, principal()]);
  const productRecord = line => line.variantId
    ? state.data.variacoesProdutos.find(variant => variant.id === line.variantId)
    : state.data.produtos.find(product => product.id === line.produtoId);
  const stockField = line => line.variantId ? 'stock' : 'estoqueAtual';
  const stockShortages = lines => lines.filter(line => {
    const record = productRecord(line);
    return !record || record[stockField(line)] - (record.onlineReservedStock ?? 0) < line.quantidade;
  });
  const db = {
    getBusinessId: () => identity.business,
    getWorkspaceGeneration: () => identity.generation,
    getPrincipal: principal,
    readForView: () => clone(state.data),
    flush: async () => hooks.flush?.(),
    localRecords: {
      read: async key => clone(state.records.get(key)),
      transaction(mode, callback) {
        assert.equal(mode, 'readwrite');
        return new Promise((resolve, reject) => {
          let staged;
          const store = {
            get(key) {
              const request = { result: clone(state.records.get(key)) };
              queueMicrotask(() => request.onsuccess());
              return request;
            },
            put(value) { staged = clone(value); },
          };
          callback(store, result => {
            assert.ok(staged, 'a revisão e o conteúdo são gravados juntos');
            state.records.set(staged.key, staged);
            state.writes.push(clone(staged));
            resolve(result);
          }, reject);
        });
      },
    },
  };
  const clients = Array.from({ length: 21 }, (_, index) => ({ id: 'cliente-' + index, nome: 'Cliente QA ' + index }));
  const window = {
    get FirebaseSession() { return { user: { uid: identity.user } }; },
    AdiFestaBuild: {},
    productControlsStock: () => true,
  };
  const checkoutApi = {
    availableCustomers: () => clients,
    refreshBatchDiscountAvailability: async () => {},
    batchCapabilities: () => ({ canDiscount: flags.canDiscount, canItemDiscount: flags.canItemDiscount }),
    state: () => ({ finishing: flags.pending }),
  };
  const context = vm.createContext({
    window, SaleMoney, InstallmentPlan, DB: db, Checkout: checkoutApi, Utils: { uuid: randomUUID },
    InstallmentCredit: { refresh: async id => ({ clientId: id, asOf: InstallmentPlan.today() }) },
    structuredClone, setTimeout,
    navigator: {
      get onLine() { return flags.online; },
      locks: {
        async request(key, { ifAvailable }, callback) {
          assert.equal(ifAvailable, true);
          if (state.locks.has(key)) return callback(null);
          state.locks.add(key);
          try { return await callback({ name: key }); }
          finally { state.locks.delete(key); }
        },
      },
    },
    SpaceEngine: { productAllowsSpace: (product, spaceId) => !product.spaceId || product.spaceId === spaceId },
    SpaceContext: { requireSalesSpace: () => identity.space, viewScope: scope },
    TeamAccess: {
      captureSession: () => identity.user,
      assertSession: user => { if (user !== identity.user) throw Error('Sessão mudou QA.'); },
      has: permission => permission === 'sales.create' && identity.canSell,
    },
    SyncFirebase: {
      prepareSaleCustomer: async (clientId, options) => hooks.prepare?.(clientId, options),
      prepareCustomerForSale: async () => {},
      assertSaleQueueDependencies: payload => hooks.dependencies?.(payload),
      inspectCheckoutSaleAttempt({ saleId, operationId }) {
        const sale = state.sales.get(saleId);
        if (!sale || sale.operationId !== operationId) return null;
        return { sale: clone(sale), status: flags.hold ? 'review' : flags.online ? 'confirmed' : 'pending' };
      },
      async checkBatchSaleAttempt(attempt) {
        assert.equal(attempt.spaceId, identity.space);
        state.probes.push(clone(attempt));
        return hooks.remote ? hooks.remote(attempt) : flags.remote;
      },
    },
    Repositories: {
      saleRepository: () => ({
        create(payload) {
          const starting = state.writes.at(-1).draft.rows.find(entry => entry.clientId === payload.clienteId);
          assert.equal(starting.status, 'starting');
          assert.equal(starting.saleId, payload.id);
          assert.equal(starting.operationId, payload.operationId);
          assert.equal(payload.saleBatchId, state.writes.at(-1).draft.id);
          state.calls.push(clone(payload));
          hooks.create?.(payload);
          assert.ok(!state.sales.has(payload.id), 'nenhuma venda pode ser gravada duas vezes');
          assert.ok(![...state.sales.values()].some(entry => entry.operationId === payload.operationId));
          assert.deepEqual(stockShortages(payload.itens), []);
          const sale = clone(payload);
          for (const line of payload.itens) {
            const stock = productRecord(line);
            stock[stockField(line)] -= line.quantidade;
            state.effects.push({ operationId: payload.operationId, variantId: line.variantId, quantity: line.quantidade });
          }
          state.sales.set(sale.id, sale);
          hooks.afterCreate?.(sale);
          return sale;
        },
      }),
    },
    Vendas: { estoqueInsuficiente: stockShortages },
  });
  vm.runInContext(discountSnapshot + '\nCheckout.batchDiscountSnapshot = discountSnapshot;', context);
  vm.runInContext(batchSource, context);
  const api = window.BatchSales;
  const open = async rows => {
    const { draft, catalog } = await api.open();
    return { draft: rows ? { ...draft, defaultPayment: 'pix', rows } : draft, catalog };
  };
  const submit = (draft, catalog, options) => api.commit(draft, { proof: api.preview(draft, catalog).proof, ...options });
  return { api, open, submit, state, flags, hooks, identity, window };
}

test('pagamento padrão e substituições mantêm regras de Fiado, cartão e entrada no crediário', async () => {
  const h = runtime();
  const installmentTerms = {
    count: 3, firstDueDate: InstallmentPlan.month(InstallmentPlan.today(), 1),
    downPayment: 10, downPaymentMethod: 'cash',
  };
  const { draft, catalog } = await h.open([
    row(0), row(1, undefined, { payment: 'cartao' }),
    row(2, undefined, { payment: 'crediario', installmentTerms }),
  ]);
  const result = await h.submit({ ...draft, defaultPayment: 'fiado' }, catalog);
  assert.equal(result.rows.filter(row => row.status === 'confirmed').length, 3);
  assert.deepEqual(h.state.calls.map(call => [call.status, call.formaPagamento]),
    [['fiado','fiado'], ['pago','cartao'], ['fiado','fiado']]);
  assert.deepEqual(h.state.calls[2].installmentTerms, installmentTerms);
  assert.equal(h.state.calls[2].installmentAccount.clientId, 'cliente-2');
});

for (const count of [2, 5, 10, 20]) {
  test('lote de ' + count + ' clientes mantém uma venda e uma operação por cliente', async () => {
    const h = runtime();
    const { draft, catalog } = await h.open(Array.from({ length: count }, (_, index) => row(index)));
    const preview = h.api.preview(draft, catalog);
    assert.equal(preview.total, count * 50);
    assert.ok(preview.rows.every(entry => entry.total === 50 && !entry.error));
    const result = await h.submit(draft, catalog);
    assert.ok(result.rows.every(entry => entry.status === 'confirmed'));
    assert.equal(new Set(result.rows.map(entry => entry.saleId)).size, count);
    assert.equal(new Set(result.rows.map(entry => entry.operationId)).size, count);
    assert.equal(h.state.sales.size, count);
    assert.equal(h.state.calls.length, count);
    assert.equal(h.state.effects.length, count);
    assert.equal(h.state.data.produtos[0].estoqueAtual, 100 - count);
    const reopened = await h.open();
    const retry = await h.submit(reopened.draft, reopened.catalog);
    assert.deepEqual(clone(retry.rows.map(entry => entry.saleId)), clone(result.rows.map(entry => entry.saleId)));
    assert.equal(h.state.calls.length, count);
  });
}

test('confere desconto por produto e geral em centavos, com desconto isolado mantendo formato comum', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([
    row(0, [item('produto-a', 2, discount('percent', '10')), item('produto-b')], { discount: discount('amount', '5,00') }),
    row(1, [item('produto-b')], { discount: discount('amount', '5') }),
  ]);
  const preview = h.api.preview(draft, catalog);
  assert.deepEqual(clone(preview.rows.map(entry => entry.total)), [120, 30]);
  await h.submit(draft, catalog);
  const [mixed, general] = h.state.calls;
  assert.equal(mixed.monetaryPolicy, SaleMoney.DISCOUNT_POLICY);
  assert.equal(SaleMoney.assertSale(mixed, { requireReceiptUnit: true }).totalCents, 12000);
  assert.deepEqual(mixed.itens.map(line => [line.descontoItemCents, line.descontoGeralCents]), [[1000, 360], [0, 140]]);
  assert.equal(general.discountBreakdown, undefined);
  assert.equal(SaleMoney.summarize(general.itens).totalCents, 3000);
});

test('reserva online e estoque agregado bloqueiam só a variante insuficiente', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([
    row(0, [item('produto-c/variante-a', 3)]),
    row(1, [item('produto-c/variante-a', 2)]),
    row(2, [item('produto-c/variante-b', 2)]),
  ]);
  const preview = h.api.preview(draft, catalog);
  assert.match(preview.rows[0].error, /Estoque insuficiente/);
  assert.match(preview.rows[1].error, /Estoque insuficiente/);
  assert.ok(!preview.rows[2].error);
  const result = await h.submit(draft, catalog);
  assert.deepEqual(clone(result.rows.map(entry => entry.status)), ['error', 'error', 'confirmed']);
  assert.deepEqual(h.state.data.variacoesProdutos.map(variant => variant.stock), [5, 1, 2]);
  assert.equal(h.state.calls[0].itens[0].variantId, 'variante-b');
  assert.ok(!catalog.products.some(product => ['produto-service', 'produto-another-space'].includes(product.productId)));
});

test('falha parcial de cliente mantém vendas anteriores e continua nas demais', async () => {
  const h = runtime();
  h.hooks.prepare = clientId => { if (clientId === 'cliente-1') throw Error('Cliente QA precisa de revisão.'); };
  const { draft, catalog } = await h.open([row(0), row(1), row(2)]);
  const result = await h.submit(draft, catalog);
  assert.deepEqual(clone(result.rows.map(entry => entry.status)), ['confirmed', 'error', 'confirmed']);
  assert.match(result.rows[1].message, /precisa de revisão/);
  assert.deepEqual(h.state.calls.map(entry => entry.clienteId), ['cliente-0', 'cliente-2']);
  assert.equal(h.state.effects.length, 2);
});

test('clique duplo e segunda aba não iniciam operações enquanto o lote possui a trava', async () => {
  const h = runtime();
  const other = runtime(h.state);
  const entered = deferred(), release = deferred();
  h.hooks.prepare = async () => { entered.resolve(); await release.promise; };
  const { draft, catalog } = await h.open([row(0), row(1)]);
  const original = h.submit(draft, catalog);
  await entered.promise;
  try {
    await assert.rejects(h.submit(draft, catalog), /já está sendo processado/);
    await assert.rejects(other.submit(draft, catalog), /outra janela/);
    assert.equal(h.state.calls.length, 0);
  } finally { release.resolve(); }
  await original;
  assert.equal(h.state.calls.length, 2);
});

test('a interrupção após gravar starting preserva IDs e precisa de ausência remota para retentar', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([row(0)]);
  await assert.rejects(h.submit(draft, catalog, {
    onProgress: progress => { if (progress.rows[0].status === 'starting') throw Error('Interrupção QA.'); },
  }), /Interrupção QA/);
  const original = h.state.writes.at(-1).draft.rows[0];
  assert.equal(original.status, 'starting');
  assert.ok(original.saleId && original.operationId);
  assert.equal(h.state.calls.length, 0);
  const restarted = runtime(h.state);
  restarted.flags.online = false;
  const offline = await restarted.open();
  assert.equal(offline.draft.rows[0].status, 'review');
  assert.equal(h.state.probes.length, 0);
  assert.equal((await restarted.submit(offline.draft, offline.catalog)).rows[0].status, 'review');
  assert.equal(h.state.calls.length, 0);
  restarted.flags.online = true;
  restarted.flags.remote = 'absent';
  const online = await restarted.open();
  assert.equal(online.draft.rows[0].status, 'retry');
  const result = await restarted.submit(online.draft, online.catalog);
  assert.equal(result.rows[0].status, 'confirmed');
  assert.equal(h.state.calls.length, 1);
  assert.equal(h.state.calls[0].id, original.saleId);
  assert.equal(h.state.calls[0].operationId, original.operationId);
  assert.equal(h.state.probes.length, 2);
  assert.ok(h.state.probes.every(entry => entry.saleId === original.saleId && entry.operationId === original.operationId));
});

test('um resultado remoto confirmado não dá origem a outro registro ou efeito', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([row(0)]);
  await assert.rejects(h.submit(draft, catalog, { onProgress: () => { throw Error('Interrupção QA.'); } }), /Interrupção QA/);
  const started = h.state.writes.at(-1).draft.rows[0];
  assert.equal(started.status, 'starting');
  const restarted = runtime(h.state);
  restarted.flags.remote = 'confirmed';
  const confirmed = await restarted.open();
  assert.equal(confirmed.draft.rows[0].status, 'confirmed');
  assert.equal(confirmed.draft.rows[0].saleId, started.saleId);
  assert.equal(confirmed.draft.rows[0].operationId, started.operationId);
  await restarted.submit(confirmed.draft, confirmed.catalog);
  assert.equal(h.state.calls.length, 0);
  assert.equal(h.state.effects.length, 0);
});

test('mudança de preço antes da revisão e durante a preparação exige conferir a venda', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([row(0)]);
  h.state.data.produtos[0].preco = 51;
  await assert.rejects(h.submit(draft, catalog), /desde a prévia/);
  const next = await h.open();
  h.hooks.prepare = () => { h.state.data.produtos[0].preco = 52; };
  const result = await h.submit({ ...next.draft, rows: draft.rows, defaultPayment: 'pix' }, next.catalog);
  assert.equal(result.rows[0].status, 'error');
  assert.match(result.rows[0].message, /preço, custo ou benefício mudou/);
  assert.equal(h.state.calls.length, 0);
});

test('operações offline preservam ID e estado pendente no repositório local', async () => {
  const h = runtime();
  h.flags.online = false;
  const { draft, catalog } = await h.open([row(0)]);
  const first = await h.submit(draft, catalog);
  assert.equal(first.rows[0].status, 'pending');
  assert.match(first.rows[0].message, /aguardando confirmação na nuvem/i);
  const reopened = await h.open();
  assert.equal(reopened.draft.rows[0].operationId, first.rows[0].operationId);
  assert.equal(reopened.draft.rows[0].status, 'pending');
  assert.equal(h.state.calls.length, 1);
  assert.equal(h.state.probes.length, 0);
  h.flags.online = true;
  const online = await h.open();
  assert.equal(online.draft.rows[0].operationId, first.rows[0].operationId);
  assert.equal(online.draft.rows[0].status, 'confirmed');
  assert.equal(h.state.calls.length, 1);
});

test('aguarda a leitura lenta sem registrar nem confirmar uma venda antecipadamente', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([row(0)]);
  let release, reached;
  const entered = new Promise(resolve => { reached = resolve; });
  h.hooks.prepare = () => new Promise(resolve => { release = resolve; reached(); });
  const result = h.submit(draft, catalog);
  await entered;
  assert.equal(h.state.calls.length, 0);
  assert.equal(h.state.effects.length, 0);
  release();
  assert.equal((await result).rows[0].status, 'confirmed');
  assert.equal(h.state.calls.length, 1);
});

test('venda gravada em revisão conserva a identidade e permite começar outro lote', async () => {
  const h = runtime();
  h.flags.hold = true;
  const { draft, catalog } = await h.open([row(0)]);
  const result = await h.submit(draft, catalog);
  assert.equal(result.rows[0].status, 'review');
  assert.equal(result.rows[0].persisted, true);
  const next = await h.api.newDraft();
  assert.notEqual(next.id, draft.id);
  assert.equal(h.state.sales.get(result.rows[0].saleId).operationId, result.rows[0].operationId);
  assert.equal(h.state.calls.length, 1);
});

for (const [label, change] of [
  ['sessão', identity => { identity.user = 'operador-outro'; }],
  ['Espaço', identity => { identity.space = 'espaco-outro'; }],
]) {
  test('mudança de ' + label + ' durante a preparação impede gravar em outro contexto', async () => {
    const h = runtime();
    h.hooks.prepare = () => change(h.identity);
    const { draft, catalog } = await h.open([row(0)]);
    await assert.rejects(h.submit(draft, catalog), /mudou/);
    assert.equal(h.state.calls.length, 0);
    const reopened = await runtime(h.state).open();
    assert.equal(reopened.draft.id, draft.id);
    assert.equal(reopened.draft.rows[0].clientId, 'cliente-0');
  });
}



test('confirmação concorrente invalida a segunda prova de ausência e mantém a venda original', async () => {
  const h = runtime();
  const { draft, catalog } = await h.open([row(0)]);
  await assert.rejects(h.submit(draft, catalog, {
    onProgress: () => { throw Error('Interrupção QA.'); },
  }), /Interrupção QA/);
  const original = h.state.writes.at(-1).draft.rows[0];
  const restarted = runtime(h.state);
  restarted.hooks.remote = () => h.state.probes.length === 1 ? 'absent' : 'confirmed';
  const firstProof = await restarted.open();
  assert.equal(firstProof.draft.rows[0].status, 'retry');
  const repaired = await restarted.submit(firstProof.draft, firstProof.catalog);
  assert.equal(repaired.rows[0].status, 'confirmed');
  assert.equal(repaired.rows[0].saleId, original.saleId);
  assert.equal(repaired.rows[0].operationId, original.operationId);
  assert.ok(h.state.probes.length >= 2);
  assert.equal(h.state.calls.length, 0);
  assert.equal(h.state.effects.length, 0);
});

test('erro após gravar a venda encontra a operação original e não duplica o estoque', async () => {
  const h = runtime();
  h.hooks.afterCreate = () => { throw Error('Resposta perdida QA.'); };
  const { draft, catalog } = await h.open([row(0)]);
  const registered = await h.submit(draft, catalog);
  assert.equal(registered.rows[0].status, 'confirmed');
  assert.ok(registered.rows[0].operationId);
  const restarted = runtime(h.state);
  const reopened = await restarted.open();
  const replayed = await restarted.submit(reopened.draft, reopened.catalog);
  assert.equal(replayed.rows[0].saleId, registered.rows[0].saleId);
  assert.equal(replayed.rows[0].operationId, registered.rows[0].operationId);
  assert.equal(h.state.calls.length, 1);
  assert.equal(h.state.effects.length, 1);
  assert.equal(h.state.data.produtos[0].estoqueAtual, 99);
});
