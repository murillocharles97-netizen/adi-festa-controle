// VECONI Controle de Caixa: matemática do modelo, integração com o PDV e contenção.
// Dados fictícios. Nenhuma credencial, nenhuma empresa real.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const Model = require("../functions/src/shared/cash-register");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const R = reais => Math.round(reais * 100);
const config = Model.normalizeConfig({
  mode: "optional",
  registers: [{ id: "caixa-1", name: "Caixa 1", cashAccount: { id: "carteira-loja", homeSpaceId: "espaco-demo", name: "Gaveta da loja" } }],
  terminals: [{ id: "maq-azul", name: "Maquininha Azul" }, { id: "maq-verde", name: "Maquininha Verde", debit: false }],
  pixDestinations: [{ id: "pix-banco", name: "Banco Demo" }],
  justificationAboveCents: 0, approvalAboveCents: 500,
});
const session = { id: "cs_demo", spaceId: "espaco-demo", registerId: "caixa-1", opening: { countedCents: R(140) } };
const ctx = extra => ({ sessionId: "cs_demo", registerId: "caixa-1", ...extra });
const sale = (id, valorFinal, formaPagamento, extra = {}) => ({ id, spaceId: "espaco-demo", status: formaPagamento === "fiado" ? "fiado" : "pago", valorFinal, formaPagamento, cashRegister: ctx(extra.cashRegister), ...extra, ...(extra.cashRegister ? { cashRegister: ctx(extra.cashRegister) } : {}) });

test("troco: entrada financeira continua sendo o valor devido", () => {
  assert.deepEqual(Model.change(R(37.5), R(50)), { dueCents: 3750, receivedCents: 5000, changeCents: 1250, missingCents: 0, sufficient: true, informed: true });
  assert.equal(Model.change(R(37.5), R(30)).sufficient, false);
  assert.equal(Model.change(R(37.5), R(30)).missingCents, 750);
  assert.equal(Model.change(R(10), null).informed, false);
  assert.deepEqual(Model.suggestions(R(37.5)), [R(38), R(40), R(50), R(100)]);
  assert.deepEqual(Model.suggestions(0), []);
  assert.throws(() => Model.change(-1, 0));
});

test("valores em reais: vírgula, milhar e vazio", () => {
  assert.equal(Model.parseMoney("1.250,50"), 125050);
  assert.equal(Model.parseMoney("R$ 25"), 2500);
  assert.equal(Model.parseMoney("50,5"), 5050);
  assert.equal(Model.parseMoney("12.5"), 1250);
  assert.equal(Model.parseMoney(""), null);
  assert.throws(() => Model.parseMoney("abc"));
  assert.throws(() => Model.parseMoney("-5"));
});

test("contagem por cédulas soma em centavos e rejeita cédula inexistente", () => {
  assert.equal(Model.denominationTotal({ 10000: 1, 2000: 2, 500: 1, 25: 4 }), R(146));
  assert.throws(() => Model.denominationTotal({ 300: 1 }));
  assert.throws(() => Model.denominationTotal({ 100: -1 }));
});

test("configuração: modo, caixa obrigatório quando ativo e identificadores únicos", () => {
  assert.equal(Model.normalizeConfig({}).mode, "off");
  assert.throws(() => Model.normalizeConfig({ mode: "required", registers: [] }), /caixa ativo/);
  assert.throws(() => Model.normalizeConfig({ mode: "optional", registers: [{ id: "caixa-1", name: "A" }, { id: "caixa-1", name: "B" }] }), /repetidos/);
  assert.equal(config.terminals[1].debit, false);
  assert.equal(config.registers[0].cashAccount.name, "Gaveta da loja");
});

test("forma de pagamento, maquininha e destino são instrumentos separados", () => {
  assert.equal(Model.saleInstrument({ formaPagamento: "dinheiro" }).key, "cash");
  assert.equal(Model.saleInstrument({ formaPagamento: "pix", cashRegister: { pixDestinationId: "pix-banco" } }).key, "pix:pix-banco");
  assert.equal(Model.saleInstrument({ formaPagamento: "pix" }).key, "pix:default");
  assert.equal(Model.saleInstrument({ formaPagamento: "cartao", cashRegister: { terminalId: "maq-azul", cardKind: "credit" } }).key, "card:maq-azul:credit");
  assert.equal(Model.saleInstrument({ formaPagamento: "cartao" }).key, "card:none:unknown");
  assert.equal(Model.saleInstrument({ formaPagamento: "cartao_presencial" }).key, "card:integrated:unknown");
  assert.equal(Model.saleInstrument({ formaPagamento: "fiado", status: "fiado" }).key, "fiado");
  assert.equal(Model.paymentInstrument({ paymentMethod: "debit_card", cashRegister: { terminalId: "maq-azul" } }).key, "card:maq-azul:debit");
  assert.equal(Model.instrumentLabel("card:maq-verde:credit", config), "Crédito — Maquininha Verde");
  assert.equal(Model.instrumentLabel("pix:pix-banco", config), "Pix — Banco Demo");
});

// Expediente fictício completo: a matemática que o servidor usa no fechamento.
function expediente() {
  const sales = [
    sale("v1-dinheiro", 37.5, "dinheiro", { cashRegister: { receivedCents: R(50), changeCents: R(12.5), cashPortionCents: R(37.5) } }),
    sale("v2-pix", 80, "pix", { cashRegister: { pixDestinationId: "pix-banco" } }),
    sale("v3-credito-azul", 120, "cartao", { cashRegister: { terminalId: "maq-azul", cardKind: "credit" } }),
    sale("v4-debito-azul", 45, "cartao", { cashRegister: { terminalId: "maq-azul", cardKind: "debit" } }),
    sale("v5-credito-verde", 60, "cartao", { cashRegister: { terminalId: "maq-verde", cardKind: "credit" } }),
    // Crédito de troca + dinheiro: só a parcela em dinheiro entra na gaveta.
    { ...sale("v6-troca-dinheiro", 50, "dinheiro"), source: "exchange_credit_checkout", cashReceivedCents: R(20), exchangeCreditUsedCents: R(30) },
    sale("v7-fiado", 90, "fiado"),
    { ...sale("v8-cancelada", 25, "dinheiro"), status: "cancelado", cancelledAt: "2026-12-14T15:00:00.000Z" },
    { ...sale("v9-outro-espaco", 999, "dinheiro"), spaceId: "outro-espaco" },
    { ...sale("v10-outra-sessao", 999, "dinheiro"), cashRegister: { sessionId: "cs_outra" } },
  ];
  const payments = [
    { id: "r1-dinheiro", spaceId: "espaco-demo", paymentMethod: "cash", valor: 40, effectiveAmount: 40, status: "applied", applicationStatus: "applied", cashRegister: ctx() },
    { id: "r2-pix", spaceId: "espaco-demo", paymentMethod: "pix", valor: 30, effectiveAmount: 30, status: "applied", applicationStatus: "applied", cashRegister: ctx({ pixDestinationId: "pix-banco" }) },
    { id: "r3-pendente", spaceId: "espaco-demo", paymentMethod: "cash", valor: 15, status: "pending_sync", applicationStatus: "pending", cashRegister: ctx() },
    { id: "r4-desfeito", spaceId: "espaco-demo", paymentMethod: "cash", valor: 10, status: "reversed", applicationStatus: "reversed", reversedAt: "2026-12-14T16:00:00.000Z", cashRegister: ctx() },
  ];
  const movements = [
    { id: "m1", movementType: "suprimento", amountCents: R(50) },
    { id: "m2", movementType: "sangria", amountCents: R(100) },
    { id: "m3", movementType: "despesa", amountCents: R(12) },
    { id: "m4", movementType: "devolucao", amountCents: R(5) },
    { id: "m1", movementType: "suprimento", amountCents: R(50) }, // reenvio duplicado: ignorado
  ];
  return Model.summarize({ session, sales: [...sales, sales[1]], payments, movements, config });
}

test("expediente: Fiado, Pix e cartão não aumentam o dinheiro da gaveta", () => {
  const s = expediente();
  assert.equal(s.salesCount, 7);
  assert.equal(s.revenueCents, R(37.5 + 80 + 120 + 45 + 60 + 50 + 90));
  assert.equal(s.fiadoCents, R(90));
  assert.equal(s.cashSalesCents, R(37.5 + 20));
  assert.equal(s.exchangeCreditCents, R(30));
  assert.equal(s.cashReceiptsCents, R(40));
  assert.equal(s.receiptsCents, R(70));
  assert.equal(s.pendingReceiptsCount, 1);
  assert.equal(s.reversedReceiptsCents, R(10));
  assert.equal(s.cancelledCents, R(25));
  assert.deepEqual(s.movements, { suprimento: R(50), sangria: R(100), despesa: R(12), devolucao: R(5) });
  // 140 + 57,50 + 40 + 50 − 100 − 12 − 5 = 170,50
  assert.equal(s.expectedCashCents, R(170.5));
  const byKey = Object.fromEntries(s.lines.map(l => [l.key, l]));
  assert.equal(byKey["pix:pix-banco"].expectedCents, R(110));
  assert.equal(byKey["card:maq-azul:credit"].expectedCents, R(120));
  assert.equal(byKey["card:maq-azul:debit"].expectedCents, R(45));
  assert.equal(byKey["card:maq-verde:credit"].expectedCents, R(60));
  assert.equal(byKey.fiado.conferable, false);
  assert.deepEqual(s.issues.map(i => i.type).sort(), ["sale-foreign-space", "sale-other-session"]);
  assert.equal(s.saleIds.includes("v9-outro-espaco"), false);
  assert.equal(s.lines[0].key, "cash");
});

test("conferência: divergência registrada sem alterar valores informados", () => {
  const s = expediente();
  const declared = { lines: { cash: { declaredCents: R(165.5), note: "Contagem do turno" }, "pix:pix-banco": { declaredCents: R(110) }, "card:maq-azul:credit": { declaredCents: R(120) }, "card:maq-azul:debit": { declaredCents: R(45) } } };
  const c = Model.conference(s, declared, config);
  const cash = c.lines.find(l => l.key === "cash"), verde = c.lines.find(l => l.key === "card:maq-verde:credit");
  assert.equal(cash.differenceCents, -R(5));
  assert.equal(cash.status, "falta");
  assert.equal(cash.declaredCents, R(165.5));
  assert.equal(verde.status, "nao_conferido");
  assert.equal(c.divergenceCount, 1);
  assert.equal(c.netDivergenceCents, -R(5));
  assert.equal(c.requiresJustification, true);
  assert.equal(c.requiresApproval, true, "linha não conferida exige revisão");
  assert.equal(c.lines.some(l => l.key === "fiado"), false);
  const ok = Model.conference(s, { lines: Object.fromEntries(s.lines.filter(l => l.conferable).map(l => [l.key, { declaredCents: l.expectedCents }])) }, config);
  assert.equal(ok.divergenceCount, 0);
  assert.equal(ok.requiresApproval, false);
  const over = Model.conference(s, { lines: { ...Object.fromEntries(s.lines.filter(l => l.conferable).map(l => [l.key, { declaredCents: l.expectedCents }])), cash: { declaredCents: R(176.5) } } }, config);
  assert.equal(over.lines[0].status, "sobra");
  assert.equal(over.requiresApproval, true, "acima de R$ 5,00 pede aprovação");
});

test("abertura: 150 deixados e 140 contados geram diferença de 10", () => {
  assert.deepEqual(Model.openingCheck({ previousLeftCents: R(150), countedCents: R(140) }), { expectedCents: R(150), differenceCents: -R(10), status: "falta" });
  assert.equal(Model.openingCheck({ previousLeftCents: null, countedCents: R(80), firstOpening: true }).status, "primeira_abertura");
});

test("fechamento: o que fica mais o que sai é o contado", () => {
  assert.deepEqual(Model.closingSplit(R(165.5), R(150)), { leaveCents: R(150), withdrawCents: R(15.5) });
  assert.throws(() => Model.closingSplit(R(100), R(101)), /não pode superar/);
});

test("troco incoerente na venda vira ponto de conferência", () => {
  const s = Model.summarize({ session, config, sales: [sale("t1", 30, "dinheiro", { cashRegister: { receivedCents: R(50), changeCents: R(10), cashPortionCents: R(30) } })] });
  assert.deepEqual(s.issues.map(i => i.type), ["tender-mismatch"]);
});

test("resumo para WhatsApp oculta o esperado no fechamento cego", () => {
  const s = expediente(), conference = Model.conference(s, { lines: { cash: { declaredCents: R(165.5) } } }, config);
  const base = { registerName: "Caixa 1", businessName: "Loja Demo", spaceName: "Espaço Demo", openedByName: "Operador Demo", summary: s, conference, cashCountedCents: R(165.5), leaveCents: R(150), withdrawCents: R(15.5), reviewStatus: "pending" };
  const visible = Model.reportText(base), blind = Model.reportText({ ...base, hideExpected: true });
  assert.match(visible, /Dinheiro esperado: R\$\s170,50/);
  assert.match(blind, /Dinheiro esperado: —/);
  assert.match(visible, /Aguardando aprovação/);
});

// --- Integração com o PDV (módulo real js/cash-register.js em VM) ---------------
function device({ mode = "optional", open = true, online = true, terminals = config.terminals, pix = [{ id: "pix-a", name: "Pix A", active: true }, { id: "pix-b", name: "Pix B", active: true }] } = {}) {
  const store = new Map(), listeners = {};
  const info = { spaceId: "espaco-demo", cachedAt: Date.now(), config: { mode, terminals, pixDestinations: pix, registers: [{ id: "caixa-1", name: "Caixa 1", active: true }] }, registers: [{ id: "caixa-1", name: "Caixa 1", active: true, openSessionId: open ? "cs_demo" : null }] };
  store.set("veconi:cash:v1:uid-demo:empresa-demo:espaco-demo", JSON.stringify(info));
  const doc = { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, querySelector: () => null, querySelectorAll: () => [], activeElement: null, createElement: () => ({}) };
  const window = { CashRegisterModel: Model, FirebaseSession: { user: { uid: "uid-demo" }, businessId: "empresa-demo" }, DB: { getBusinessId: () => "empresa-demo" }, SpaceContext: { salesId: () => "espaco-demo" }, localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, navigator: { onLine: online }, document: doc, addEventListener() {}, dispatchEvent() {}, CustomEvent: function () {}, requestAnimationFrame: fn => fn(), Date, JSON, Math, Number, String, Object, Array, Map, Set, Error, Promise, console };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(read("js/cash-register.js"), window);
  return { CR: window.CashRegister, listeners, window };
}

test("PDV com controle desligado: venda segue como antes, troco opcional", () => {
  const { CR } = device({ mode: "off" });
  assert.equal(CR.status().active, false);
  assert.equal(CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "pix", status: "pago", totalCents: R(10) }), null);
  assert.equal(CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "cartao", status: "pago", totalCents: R(10) }), null, "sem escolha de maquininha");
});

test("PDV obrigatório sem caixa aberto: bloqueia online e marca offline", () => {
  assert.throws(() => device({ mode: "required", open: false }).CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "pix", status: "pago", totalCents: R(10) }), /Abra o caixa/);
  const offline = device({ mode: "required", open: false, online: false }).CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "pix", status: "pago", totalCents: R(10) });
  assert.equal(offline.offlineWithoutSession, true);
  assert.equal(offline.sessionId, null);
  assert.equal(device({ mode: "optional", open: false }).CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "pix", status: "pago", totalCents: R(10) }), null);
});

test("PDV com caixa aberto: maquininha e modalidade obrigatórias no cartão", () => {
  const { CR, listeners } = device();
  assert.throws(() => CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "cartao", status: "pago", totalCents: R(10) }), /maquininha/);
  const click = (name, value) => listeners.click[0]({ target: { closest: () => ({ matches: sel => sel === "[data-cash-choice]" ? true : false, dataset: { cashChoice: name, value } }) } });
  click("terminalId", "maq-azul"); click("cardKind", "debit");
  const fields = CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "cartao", status: "pago", totalCents: R(10) });
  assert.equal(fields.sessionId, "cs_demo");
  assert.equal(fields.terminalId, "maq-azul");
  assert.equal(fields.cardKind, "debit");
  const pix = CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "pix", status: "pago", totalCents: R(10) });
  assert.equal(pix.sessionId, "cs_demo");
});

test("PDV: valor recebido menor que o devido bloqueia; troco vai para a venda sem mudar o valor", () => {
  const { CR, listeners } = device();
  listeners.click[0]({ target: { closest: () => ({ matches: sel => sel === "[data-cash-received]", dataset: { cashReceived: String(R(20)) } }) } });
  assert.throws(() => CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "dinheiro", status: "pago", totalCents: R(37.5) }), /menor que o devido/);
  listeners.click[0]({ target: { closest: () => ({ matches: sel => sel === "[data-cash-received]", dataset: { cashReceived: String(R(50)) } }) } });
  const fields = CR.checkoutFields({ spaceId: "espaco-demo", paymentMethod: "dinheiro", status: "pago", totalCents: R(37.5) });
  assert.equal(fields.changeCents, R(12.5));
  const out = CR.saleFields({ ...fields, unexpected: "removido" }, R(37.5));
  assert.equal(out.valorRecebido, 50);
  assert.equal(out.troco, 12.5);
  assert.equal(out.cashRegister.unexpected, undefined);
  assert.throws(() => CR.saleFields({ receivedCents: R(30) }, R(37.5)), /menor que o total/);
});

test("Recebimento de Fiado em dinheiro: troco só sobre o valor recebido", () => {
  const { CR } = device();
  const fields = CR.receiptFields({ spaceId: "espaco-demo", paymentMethod: "cash", amountCents: R(40), deliveredCents: R(50) });
  assert.equal(fields.changeCents, R(10));
  assert.equal(fields.sessionId, "cs_demo");
  assert.throws(() => CR.receiptFields({ spaceId: "espaco-demo", paymentMethod: "cash", amountCents: R(40), deliveredCents: R(30) }), /menor/);
});

test("Vendas.registrar grava troco e sessão sem alterar o valor final", () => {
  const { CR } = device();
  const productId = "produto-demo", data = { produtos: [{ id: productId, nome: "Produto demo", preco: 37.5, custo: 10, estoqueAtual: 3, estoque: 3, ativo: true }], variacoesProdutos: [], clientes: [], vendas: [], movimentacoes: [], movimentacoesEstoque: [] };
  const ctx2 = { console, Date, structuredClone, Utils: { uuid: randomUUID }, CashRegister: CR, DB: { getBusinessId: () => "empresa-demo", carregar: () => data, alterar: fn => fn(data) }, TeamAccess: { has: () => true, actor: () => ({ actorUid: "uid-demo" }) }, SpaceContext: { requireSalesSpace: () => "espaco-demo" }, Campanhas: { aplicarBeneficios: items => items, aplicarVendaNoBanco: () => [] }, dispatchEvent() {}, CustomEvent: function () {} };
  ctx2.window = ctx2; vm.createContext(ctx2);
  for (const file of ["js/sale-money.js", "js/product-variations.js", "js/vendas.js"]) vm.runInContext(read(file), ctx2);
  const sale1 = ctx2.Vendas.registrar({ id: "venda-demo", operationId: "op-venda-demo", spaceId: "espaco-demo", status: "pago", formaPagamento: "dinheiro", cashRegister: { version: 1, sessionId: "cs_demo", registerId: "caixa-1", receivedCents: R(50) }, itens: [{ produtoId: productId, quantidade: 1, precoOriginal: 37.5, precoFinalUnitario: 37.5 }] });
  assert.equal(sale1.valorFinal, 37.5);
  assert.equal(sale1.valorRecebido, 50);
  assert.equal(sale1.troco, 12.5);
  assert.equal(sale1.cashRegister.sessionId, "cs_demo");
  assert.equal(sale1.cashRegister.changeCents, R(12.5));
  const plain = ctx2.Vendas.registrar({ id: "venda-sem-caixa", operationId: "op-venda-sem-caixa", spaceId: "espaco-demo", status: "pago", formaPagamento: "pix", itens: [{ produtoId: productId, quantidade: 1, precoOriginal: 37.5, precoFinalUnitario: 37.5 }] });
  assert.equal(plain.cashRegister, undefined, "sem controle, a venda não ganha campo novo");
  assert.equal(plain.troco, undefined);
});

// --- Contenção: arquivos publicados, cache offline, reset e Rules --------------
test("Caixa publicado no app, no cache offline e no manifesto público", () => {
  const html = read("index.html"), sw = read("service-worker.js"), manifest = read("public-site.manifest.json");
  assert.ok(html.indexOf("functions/src/shared/cash-register.js") < html.indexOf("js/cash-register.js"));
  assert.ok(html.indexOf("js/cash-register.js") < html.indexOf("js/checkout.js"));
  assert.ok(html.includes("css/cash-register.css"));
  assert.equal(html.includes("js/cash-register-ui.js"), false, "área completa carregada sob demanda");
  for (const file of ["css/cash-register.css", "functions/src/shared/cash-register.js", "js/cash-register.js", "js/cash-register-ui.js"]) {
    assert.ok(sw.includes(file), `service worker: ${file}`);
    assert.ok(manifest.includes(file), `manifesto: ${file}`);
  }
});

test("Coleções do Caixa: reset classificado, Rules sem acesso direto e callable operacional", () => {
  const policy = require("../functions/src/services/workspace-reset-policy");
  const text = read("functions/src/services/workspace-reset-policy.js");
  for (const name of ["cashSettings", "cashRegisterStates", "cashSessions", "cashSessionEvents"]) {
    assert.ok(text.includes(`'${name}'`), `reset: ${name}`);
    assert.equal(read("firestore.rules").includes(name), false, `Rules não abrem ${name} ao cliente`);
  }
  assert.ok(policy);
  assert.match(read("functions/src/index.js"), /exports\.cashRegisterCommand=onCall\(/);
  assert.match(read("js/workspace-callables.js"), /'cashRegisterCommand'/);
  assert.equal(read("storage.rules").includes("cashSessions"), false, "anexos só pelo servidor");
});
