// Finance Fase 1: os cenários da validação sobre uma base fictícia completa (3 Espaços, 2 meses).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const context = { console, Date, Intl, Math, Number, String, Set, Map, Object, Array, JSON, structuredClone };
context.window = context; vm.createContext(context); vm.runInContext(fs.readFileSync("js/financial-engine.js", "utf8"), context);
const Engine = context.FinancialEngine, Model = globalThis.PerformanceModel = require("../js/performance-model.js"), Summary = require("../js/financial-summary.js"), base = require("./fixtures/financial-resumo-scenario.js");
const NOW = new Date(base.NOW), KEY = "2026-12", plain = (value) => JSON.parse(JSON.stringify(value)), sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const spaces = base.spaces(), business = spaces.filter((space) => space.type === "business"), entries = (key = KEY) => base.entries().filter((entry) => entry.periodKey === key);
const only = (id, key) => entries(key).filter((entry) => entry.financialSpaceId === id), shop = spaces[0];
const ask = (rows, options = {}) => Engine.indicators({ dashboard: { entries: rows, accounts: rows.filter((entry) => entry.status === "pending"), spaces, financialAccounts: base.accounts(), ...options.dashboard }, key: KEY, now: NOW, ...options });
const period = (options = {}) => Summary.commercialPeriod({ sales: base.sales(), spaceIds: business.map((space) => space.id), key: KEY, now: NOW, model: Model, dayOf: Engine.localIsoDate, spaceOf: (sale) => sale.spaceId, ...options });
const without = (rows, ...ids) => rows.filter((entry) => !ids.includes(entry.id));

test("venda não é recebimento: Fiado aparece no Vendido e só o que entrou conta no caixa", () => {
  const month = period(), sales = base.sales().filter((sale) => sale.data.startsWith(KEY) && sale.status !== "cancelada"), sold = Math.round(sum(sales, "valorFinal") * 100), received = Math.round(sum(sales, "valorPago") * 100);
  assert.equal(month.revenueCents, sold); assert.ok(received < sold, "o cenário precisa ter Fiado");
  const receipts = entries().filter((entry) => entry.sourceType === "sale_receipt" && entry.sourceId !== "venda-cancelada");
  assert.equal(ask(receipts).cash.inCents, received);
});
test("recebimento de venda antiga entra no caixa do mês em que foi pago, sem virar venda nova", () => {
  const rows = entries(), before = ask(without(rows, "fiado-antigo")), after = ask(rows);
  assert.equal(after.cash.inCents - before.cash.inCents, 18000); assert.equal(Engine.classifyEntry(rows.find((entry) => entry.id === "fiado-antigo"), "business"), "revenue");
  assert.equal(period().count, base.sales().filter((sale) => sale.data.startsWith(KEY) && sale.status !== "cancelada").length);
});
test("compra de estoque sai do caixa e não vira despesa operacional; compra de outro mês não aparece", () => {
  const rows = entries(), before = ask(without(rows, "compra-dez")), after = ask(rows);
  assert.equal(before.cash.outCents + 124000, after.cash.outCents); assert.equal(before.operating.expensesCents, after.operating.expensesCents);
  assert.equal(after.operating.totals.inventory, 124000); assert.ok(!rows.some((entry) => entry.id === "compra-nov"));
});
test("cartão: a compra conta uma vez como despesa e o pagamento da fatura só movimenta o caixa", () => {
  const rows = entries(), all = ask(rows), noPurchase = ask(without(rows, "cartao-anuncios")), noPayment = ask(without(rows, "fatura-nov-paga"));
  assert.equal(all.operating.expensesCents - noPurchase.operating.expensesCents, 26000); assert.equal(all.cash.outCents, noPurchase.cash.outCents);
  assert.equal(all.operating.expensesCents, noPayment.operating.expensesCents); assert.equal(all.cash.outCents - noPayment.cash.outCents, 61290);
});
test("transferência interna não cria receita nem despesa", () => {
  const rows = entries(), all = ask(rows), none = ask(without(rows, "transf-saida", "transf-entrada"));
  assert.deepEqual(plain(all.cash), plain(none.cash)); assert.equal(all.operating.expensesCents, none.operating.expensesCents);
});
test("cancelamento com estorno se anula no caixa, some do Vendido e não é despesa", () => {
  const rows = entries(), all = ask(rows), none = ask(without(rows, "receb-venda-cancelada", "estorno-venda-cancelada")), refund = rows.find((entry) => entry.id === "estorno-venda-cancelada");
  assert.equal(all.cash.resultCents, none.cash.resultCents); assert.equal(all.operating.expensesCents, none.operating.expensesCents);
  assert.equal(Engine.classifyEntry(refund, "business"), "reversal");
  const restored = base.sales().map((sale) => sale.id === "venda-cancelada" ? { ...sale, status: "pago", cancelledAt: null } : sale);
  assert.equal(period({ sales: restored }).revenueCents - period().revenueCents, 14500);
});
test("estorno pago em outro mês reduz o caixa desse mês sem mexer na despesa operacional", () => {
  const refund = base.entry(base.SHOP, "estorno-tardio", "Estorno de venda de novembro", 100, "out", "2026-12-16", { entryType: "automatic_reversal", reversesEntryId: "x", sourceType: "sale_reversal" }), rows = entries();
  assert.equal(ask([...rows, refund]).cash.resultCents, ask(rows).cash.resultCents - 10000); assert.equal(ask([...rows, refund]).operating.expensesCents, ask(rows).operating.expensesCents);
});
test("categoria ambígua fica em conferência; gasto pessoal não entra no resultado do negócio", () => {
  const before = plain(entries()), result = ask(entries());
  assert.equal(result.operating.reviewCents, 9600); assert.equal(result.operating.reviewCount, 1); assert.ok(!("personal" in result.operating.totals));
  const unknown = base.entry(base.SHOP, "livre", "Categoria criada pelo cliente", 50, "out", "2026-12-16", { categoryId: "minha-categoria" });
  assert.equal(Engine.classifyEntry(unknown, "business"), "review"); assert.equal(Engine.classifyEntry({ ...unknown, categoryId: "default_business_finance" }, "business"), "review");
  assert.deepEqual(before, plain(entries()), "classificar não altera lançamentos");
});
test("consolidado é a soma dos Espaços e nenhum recebimento muda de Espaço", () => {
  const all = ask(entries()), parts = spaces.map((space) => Engine.indicators({ dashboard: { entries: only(space.id), accounts: [], spaces: [space] }, key: KEY, now: NOW }));
  assert.equal(all.cash.resultCents, parts.reduce((total, part) => total + part.cash.resultCents, 0)); assert.equal(parts[2].operating, null, "Espaço pessoal não tem resultado operacional");
  assert.equal(all.operating.expensesCents, parts[0].operating.expensesCents + parts[1].operating.expensesCents);
  assert.equal(period({ spaceIds: [base.SHOP] }).revenueCents + period({ spaceIds: [base.KIOSK] }).revenueCents, period().revenueCents);
});
test("disponível não soma limite de cartão, valores a receber nem investimento", () => {
  const accounts = base.accounts(), total = accounts.reduce((value, account) => value + account.currentBalanceCents, 0), invested = { ...accounts[0], id: "inv", type: "investment_account", includeInAvailableBalance: false, currentBalanceCents: 900000 };
  assert.equal(ask(entries()).availableCents, total); assert.equal(ask(entries(), { dashboard: { financialAccounts: [...accounts, invested] }, receivable: { dueCents: 5000, futureCents: 7000 } }).availableCents, total);
  assert.equal(ask([], { receivable: { dueCents: 5000, futureCents: 7000 } }).receivable.totalCents, 12000);
  const drawer = accounts.filter((account) => account.type === "cash_wallet"); assert.equal(drawer.length, 1); assert.equal(Engine.availableBalance(drawer), 38650);
});
test("previsão usa só compromissos com data, some sem base confiável e nunca altera o realizado", () => {
  const rows = entries(), result = ask(rows), forecast = result.forecast;
  assert.equal(forecast.startCents, result.availableCents); assert.equal(forecast.endCents, forecast.startCents + forecast.inCents - forecast.outCents);
  assert.equal(forecast.days[0].key, "2026-12-18"); assert.equal(forecast.overdueCents, 11990); assert.equal(forecast.days.at(-1).key, "2026-12-31");
  assert.equal(ask(rows, { dashboard: { creditLoadError: "x" } }).forecast, null); assert.equal(ask(rows, { dashboard: { truncated: true } }).forecast, null);
  assert.equal(ask(rows, { dashboard: { financialAccounts: [] } }).forecast, null); assert.equal(ask(rows.filter((entry) => entry.status === "paid")).forecast, null);
  assert.equal(Engine.projectBalance({ accounts: rows, financialAccounts: base.accounts(), key: "2026-11", now: NOW }), null, "mês fechado não tem previsão");
  const late = base.entry(base.SHOP, "receber-atrasado", "Recebimento atrasado", 999, "in", "2026-12-02", { status: "pending", sourceType: "manual_income" });
  assert.equal(ask([...rows, late]).forecast.endCents, forecast.endCents);
});
test("fluxo diário fecha com o total do mês, inclusive venda lançada com data de outro mês", () => {
  const rows = entries(), days = Engine.dailyFlow(rows, KEY, { now: NOW }), cash = ask(rows).cash;
  assert.equal(days.length, 17); assert.equal(sum(days, "inCents"), cash.inCents); assert.equal(sum(days, "outCents"), cash.outCents); assert.equal(days.at(-1).accumulatedCents, cash.resultCents);
  assert.equal(days.at(-1).netCents, 48000, "17 de dezembro: 650 recebidos menos 170 de combustível");
  const retro = { ...rows[0], id: "retroativa", amountCents: 1000, occurredAt: base.at("2026-11-28") };
  assert.equal(Engine.dailyFlow([retro], KEY, { now: NOW })[0].inCents, 1000); assert.equal(Engine.dailyFlow(rows, "2027-01", { now: NOW }).length > 0, true);
});
test("trocas mudam o Vendido pela diferença e deixam o lucro em revisão", () => {
  const row = { spaceId: base.SHOP, createdAt: base.at("2026-12-10"), differenceCents: 2500 }, plainMonth = period(), month = period({ exchanges: [row, { ...row, spaceId: "outro" }] });
  assert.equal(month.revenueCents - plainMonth.revenueCents, 2500); assert.equal(month.profitCents, null); assert.equal(period({ exchangesReady: false }).profitCents, null);
});
test("venda antiga sem Espaço só conta quando existe um único Espaço", () => {
  const sale = { ...base.sales()[0], id: "sem-espaco", spaceId: "", financialSpaceId: "" }, sales = [...base.sales(), sale];
  assert.equal(period({ sales }).unassigned, 1); assert.equal(period({ sales }).revenueCents, period().revenueCents); assert.equal(period({ sales, includeUnassigned: true }).revenueCents, period().revenueCents + 32000);
  assert.equal(period({ sales: [...base.sales(), base.sales()[0]] }).revenueCents, period().revenueCents, "venda repetida no aparelho conta uma vez");
});
test("cartões do Resumo respeitam permissão, dados parciais e fatura ainda não lida", () => {
  const data = { entries: entries(), accounts: entries().filter((entry) => entry.status === "pending"), financialAccounts: base.accounts(), spaces }, view = (options) => Summary.model({ data, key: KEY, now: NOW, engine: Engine, commercial: period(), canProfit: true, ...options });
  const ids = (options) => view(options).cards.map((card) => card.id), card = (options, id) => view(options).cards.find((item) => item.id === id);
  assert.deepEqual(ids({}), ["sold", "gross", "operating", "flow"]); assert.deepEqual(ids({ canProfit: false }), ["sold", "flow"]); assert.deepEqual(ids({ commercial: { denied: true } }), ["sold", "flow"]);
  assert.equal(card({ commercial: { denied: true } }, "sold").cents, null); assert.deepEqual(ids({ commercial: null, spaces: [spaces[2]] }), ["in", "out", "spent", "flow"]);
  const partial = { ...period(), complete: false }; assert.equal(card({ commercial: partial }, "operating").cents, null); assert.match(card({ commercial: partial }, "sold").note, /Parcial/);
  assert.equal(view({ creditPending: true }).forecast, null); assert.ok(view({}).forecast);
  const trend = card({}, "operating").trend.current; assert.equal(trend.at(-1), card({}, "operating").cents, "a linha termina no valor mostrado");
});
test("compromissos vêm em ordem de data e o vencido fica marcado", () => {
  const rows = Summary.commitments({ accounts: entries().filter((entry) => entry.status === "pending") }, Engine, NOW);
  assert.deepEqual(plain(rows.map((row) => row.entry.id)), ["pend-internet", "pend-fornecedor", "pend-encomenda", "pend-contador"]); assert.equal(rows[0].overdue, true); assert.equal(rows[0].inDays, -2);
  assert.deepEqual(plain(Summary.dayMovements({ entries: entries() }, KEY, "2026-12-11", Engine).map((row) => row.realized)).sort(), [false, false, true, true], "transferência aparece no dia, marcada fora do caixa");
});
test("nomes e descrições digitados pelo cliente não viram HTML", () => {
  const attack = "<img src=x onerror=alert(1)>", rows = entries().map((entry) => ({ ...entry, description: attack, categoryName: attack, financialSpaceName: attack }));
  const view = Summary.model({ data: { entries: rows, accounts: rows.filter((entry) => entry.status === "pending"), financialAccounts: base.accounts(), spaces: spaces.map((space) => ({ ...space, name: attack })) }, key: KEY, now: NOW, engine: Engine, commercial: period(), canProfit: true, consolidated: true });
  for (const html of [Summary.movementsMarkup(view, view.defaultDay), Summary.commitmentsMarkup(view), Summary.kpisMarkup(view), Summary.positionMarkup(view)]) assert.doesNotMatch(String(html), /<img/);
});

// ---------- Serviço: leituras compartilhadas e totais ----------
const service = fs.readFileSync("js/firebase/financial-space-service.js", "utf8").replace(/\r\n/g, "\n"), cut = (from, to) => { const start = service.indexOf(from), end = service.indexOf(to, start + 1); assert.ok(start >= 0 && end > start, from); return service.slice(start, end); };
test("consolidado soma todas as contas do mês, não só as 20 da lista, e entrega a prévia antes dos cartões", async () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ ...entries().find((entry) => entry.id === "pend-contador"), id: `conta-${index}`, amountCents: 1000 })), calls = [], cores = [];
  const scope = { ...context, Engine, console, state: {}, now: () => NOW.toISOString(), setConsolidatedIds: (ids) => ids, selectedConsolidatedIds: () => [], loadDashboard: async (id, key, options) => {
    const rows = id === base.SHOP ? many : [], dashboard = { space: spaces.find((space) => space.id === id), entries: [], accounts: rows, payables: rows.slice(0, 20), financialAccounts: [], creditCards: [], creditCardInvoices: [], creditCardPurchases: [], truncated: id === base.KIOSK, summary: Engine.summarize([], { now: NOW }) };
    calls.push(options.shared); options.onCore?.(dashboard); return dashboard;
  } };
  vm.createContext(scope); vm.runInContext(`const MAX_MONTH_ENTRIES=500,MAX_FINANCIAL_ACCOUNTS=50,MAX_CREDIT_CARDS=50,MAX_CREDIT_INVOICES=200,MAX_CREDIT_PURCHASES=200;${cut("function composeConsolidated(", "\nasync function loadConsolidated(")}\n${cut("async function loadConsolidated(", "\n}\n")}\n}`, scope);
  const result = await scope.loadConsolidated([base.SHOP, base.KIOSK], KEY, { onCore: (value) => cores.push(value) });
  assert.equal(result.summary.pendingPayablesCents, 30000); assert.equal(result.truncated, true); assert.equal(cores.length, 1); assert.equal(calls.length, 2); assert.equal(calls[0], calls[1], "os Espaços dividem a mesma leitura");
});
test("leitura compartilhada busca uma vez por abertura e não guarda erro para a próxima", async () => {
  const scope = { Map, Promise }; vm.createContext(scope); vm.runInContext(`${cut("const sharedRead =", "\n};")}\n};this.sharedRead=sharedRead;`, scope);
  let reads = 0; const shared = new Map(), load = async () => { reads++; return ["ok"]; };
  await Promise.all([scope.sharedRead(shared, "a", load), scope.sharedRead(shared, "a", load), scope.sharedRead(shared, "b", load)]); assert.equal(reads, 2);
  await scope.sharedRead(undefined, "a", load); await scope.sharedRead(new Map(), "a", load); assert.equal(reads, 4);
});
