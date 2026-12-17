// Finance Fase 1: cálculo único e gráfico do Resumo, só com dados fictícios.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const context = { console, Date, Intl, Math, Number, String, Set, Map, Object, Array, structuredClone };
context.window = context; vm.createContext(context); vm.runInContext(fs.readFileSync("js/financial-engine.js", "utf8"), context);
const Engine = context.FinancialEngine, Model = require("../js/performance-model.js"), Summary = require("../js/financial-summary.js");
const NOW = new Date("2026-12-17T14:00:00"), at = new Date("2026-12-17T11:00:00").toISOString(), space = { id: "qa", type: "business" };
const sale = { id: "v1", data: at, valorFinal: 650, custoTotal: 138.75, lucro: 511.25, status: "pago", itens: [] };
const entry = (id, direction, amountCents, extra = {}) => ({ id, direction, amountCents, status: "paid", occurredAt: at, paidAt: at, dueAt: at, financialSpaceId: "qa", ...extra });
const fuel = { categoryId: "default_business_transport", subcategoryId: "default_business_transport_fuel" };
const entries = [entry("e1", "in", 65000, { sourceType: "sale_receipt", categoryId: "default_business_sales" }), entry("e2", "out", 17000, fuel)];
const indicators = (commercial, rows = entries) => Engine.indicators({ dashboard: { entries: rows, accounts: [], spaces: [space], financialAccounts: [] }, commercial, key: "2026-12", now: NOW });

test("R$ 650 vendidos, R$ 511,25 de lucro bruto e R$ 170 de despesa resultam em R$ 480 de caixa", () => {
  const commercial = Model.commercial([sale], { cached: true }), result = indicators(commercial);
  assert.equal(commercial.revenueCents, 65000); assert.equal(commercial.profitCents, 51125);
  assert.equal(result.cash.resultCents, 48000); assert.equal(result.operating.resultCents, 34125);
});
test("combustível que já está no custo do serviço não é descontado de novo", () => {
  const result = indicators({ ...Model.commercial([sale], { cached: true }), fuelCents: 13875 });
  assert.equal(result.operating.fuelInServiceCostCents, 13875); assert.equal(result.operating.resultCents, 48000); assert.equal(result.cash.resultCents, 48000);
});
test("transferência, compra de estoque e pagamento de fatura não viram despesa operacional", () => {
  const extra = [entry("t1", "out", 9000, { sourceType: "transfer" }), entry("t2", "in", 9000, { sourceType: "transfer" }), entry("s1", "out", 20000, { categoryId: "default_business_inventory", subcategoryId: "default_business_inventory_merchandise" }),
    entry("f1", "out", 5000, { sourceType: "credit_card_invoice_payment", expenseRecognized: false })], result = indicators(Model.commercial([sale], { cached: true }), [...entries, ...extra]);
  assert.equal(result.operating.expensesCents, 17000); assert.equal(result.cash.resultCents, 48000 - 20000 - 5000);
});
test("gráfico fecha com o total do mês e mantém realizado e previsto separados", () => {
  const days = Engine.dailyFlow(entries, "2026-12", { now: NOW }), forecast = { days: [{ key: "2026-12-20", inCents: 0, outCents: 8000, netCents: -8000, count: 1 }] }, series = Summary.chartSeries({ days, forecast, key: "2026-12" });
  assert.equal(series.length, 31); assert.equal(series[16].accumulatedCents, 48000); assert.equal(series[16].kind, "real"); assert.equal(series[19].kind, "forecast"); assert.equal(series[19].accumulatedCents, 40000);
  for (const mode of ["result", "flow", "balance"]) {
    const geometry = Summary.chartGeometry({ series, mode, width: 360, height: 312 });
    for (const point of geometry.points) for (const value of [point.x, point.up, point.down]) assert.ok(Number.isFinite(value) && value >= 0);
    assert.equal(Summary.nearestDay(geometry, geometry.points[16].x), 16);
  }
});
test("sem todas as vendas do mês no aparelho, o período é marcado como parcial", () => {
  const many = Array.from({ length: 200 }, (_, index) => ({ ...sale, id: `v${index}` })), read = (sales) => Summary.commercialPeriod({ sales, spaceIds: ["qa"], key: "2026-12", now: NOW, model: Model, dayOf: Engine.localIsoDate, spaceOf: () => "qa" });
  assert.equal(read(many).complete, false); assert.equal(read([sale]).complete, true); assert.equal(read([sale]).revenueCents, 65000);
});
