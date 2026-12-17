const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const read = (file) => fs.readFileSync(file, "utf8"), service = read("js/firebase/financial-space-service.js"), backend = read("functions/src/services/financial-income-service.js"), functionsIndex = read("functions/src/index.js"), app = read("js/app.js"), html = read("index.html"), sw = read("service-worker.js");

test("Financeiro está no router, shell e usa um único renderer responsivo", () => {
  assert.match(read("js/router.js"), /'financeiro'/);
  assert.match(html, /data-route="financeiro"/);
  assert.match(app, /financeiro:\s*\(\) => FinanceiroUI\.render\(\)/);
  assert.doesNotMatch(app, /FinanceiroDesktop|FinanceiroMobile/);
  assert.doesNotMatch(html, /<script[^>]+financial-space-service\.js/);
  assert.match(app, /import\("\.\/firebase\/financial-space-service\.js\?v=24235-financeiro"\)/);
  assert.match(read("js/financial-ui.js"), /financial-service-ready/);
});

test("persistência usa espaços isolados, centavos e consultas mensais limitadas", () => {
  assert.match(service, /financialSpaces/);
  assert.match(service, /where\("periodKey", "==", selectedPeriod\)/);
  assert.match(service, /MAX_MONTH_ENTRIES = 500/);
  assert.match(service, /amountCents/);
  assert.doesNotMatch(service, /onSnapshot/);
});

test("dashboard separa competência realizada de vencimentos do período", () => {
  assert.match(service, /where\("periodKey", "==", selectedPeriod\)/);
  assert.match(service, /where\("dueAt", ">=", start\.toISOString\(\)\)/);
  assert.match(service, /where\("dueAt", "<", endExclusive\.toISOString\(\)\)/);
  assert.doesNotMatch(service, /async function pendingEntries/);
  assert.match(read("js/financial-ui.js"), /data\.accounts/);
});

test("contas abrem detalhes e diferenciam ocorrência, série e desfazer pagamento", () => {
  const ui = read("js/financial-ui.js");
  assert.match(ui, /Detalhes da conta/);
  assert.match(ui, /Somente esta conta/);
  assert.match(ui, /Esta e as próximas/);
  assert.match(ui, /Gerenciar recorrência/);
  assert.match(ui, /Desfazer pagamento/);
  assert.match(ui, /não representa dinheiro recebido/);
  assert.match(service, /overrideOccurrenceKeys: arrayUnion/);
  assert.match(service, /skippedOccurrenceKeys: arrayUnion/);
  assert.match(service, /async function updateRecurrenceFrom/);
  assert.match(service, /async function cancelRecurrenceFrom/);
});

test("listagem inicial reutiliza o catálogo global autorizado e filtra finance", () => {
  const listBody = service.slice(service.indexOf("async function listSpaces"), service.indexOf("function selectedSpaceId"));
  assert.match(listBody, /window\.SpaceService\.load/);
  assert.match(listBody, /canonicalFinancialSpaces\(\)/);
  assert.doesNotMatch(listBody, /getDocs|collection\(db, "financialSpaces"\)/);
  assert.match(service, /space\.capabilities\?\.finance === true/);
  assert.match(read("js/financial-ui.js"), /Não foi possível acessar este espaço financeiro\./);
  assert.doesNotMatch(read("js/financial-ui.js"), /state\.error = error\.message/);
});

test("venda, pagamento e estorno usam projeção server-side sem dupla fonte", () => {
  assert.doesNotMatch(read("js/vendas.js"), /recordSale\?\.\(criada\)/);
  assert.doesNotMatch(read("js/fiados.js"), /recordCreditPayment\?\.\(pagamento\)/);
  assert.match(functionsIndex, /projectSaleFinancialIncome/);
  assert.match(functionsIndex, /projectCustomerPaymentFinancialIncome/);
  assert.match(backend, /credit-sale-not-realized/);
  assert.match(backend, /payment\.effectiveAmount\?\?payment\.valor/);
  assert.match(backend, /legacyAmount/);
  assert.match(backend, /automatic_income_reversed/);
});

test("operações automáticas e transferências têm IDs determinísticos", () => {
  assert.match(backend, /projectInWorkspace\(db,businessId,source,async transaction/);
  assert.match(fs.readFileSync('functions/src/services/workspace-projection.js','utf8'), /\.runTransaction\(action\)/);
  assert.match(backend, /existing\.exists/);
  assert.match(backend, /`sale_\$\{saleId\}`/);
  assert.match(backend, /`credit_payment_\$\{paymentId\}`/);
  assert.match(service, /`reversal_\$\{entry\.id\}`/);
  assert.match(service, /`\$\{transferId\}_out`/);
  assert.match(service, /`\$\{transferId\}_in`/);
});

test("automação é explícita por espaço e não reprocessa histórico ao abrir Financeiro", () => {
  assert.match(service, /automationState/);
  assert.match(service, /historical-reconciliation-requires-authorization/);
  assert.match(backend, /historical-reconciliation-requires-authorization/);
  assert.match(backend, /spaceRoutingIssue/);
  assert.match(backend, /source-route-conflict/);
  assert.doesNotMatch(backend, /where\('data','>=',activationIso\)/);
  assert.match(read("js/financial-ui.js"), /Automação financeira/);
  assert.match(read("js/financial-ui.js"), /Automático/);
});

test("comprovantes aceitam somente imagens/PDF e ficam no lançamento", () => {
  assert.match(service, /image\/jpeg/);
  assert.match(service, /application\/pdf/);
  assert.match(service, /10 \* 1024 \* 1024/);
  assert.match(service, /financialSpaces\/\$\{space\.id\}\/entries\/\$\{entryId\}/);
});

test("categorias V2 separam macro, subcategoria e customização por espaço", () => {
  const engine = read("js/financial-engine.js"), ui = read("js/financial-ui.js");
  assert.match(engine, /defaultCategoryTree/);
  assert.match(engine, /parentCategoryId/);
  assert.match(engine, /categorySchemaVersion/);
  assert.match(service, /childRef\(spaceId, "categories", id\)/);
  assert.match(service, /parentCategoryId/);
  assert.match(service, /migrateLegacyCategories/);
  assert.match(ui, /Passo \$\{draft\.step\} de 4/);
  assert.match(ui, /Subcategoria <small>\(opcional\)<\/small>/);
  assert.match(ui, /Criar categoria/);
  assert.match(ui, /Criar subcategoria/);
  assert.doesNotMatch(ui, /data-financial-entry-form/);
});

test("release 136 mantém recursos financeiros globais no cache PWA", () => {
  assert.match(read("js/build-info.js"), /release: "173"/);
  assert.match(sw, /veconi-v173-session-team-hotfix/);
  for (const asset of ["css/financial.css", "css/financial-credit-v2.css", "js/financial-engine.js", "js/financial-ui.js", "js/firebase/financial-space-service.js"])
    assert.match(sw, new RegExp(asset.replaceAll("/", "\\/")));
});

test("serviço financeiro é sintaticamente válido como módulo ESM", () => {
  const parsed = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: service, encoding: "utf8" });
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.equal((service.match(/const ownedSpaces/g) || []).length, 1);
  assert.equal((service.match(/const normalizeCreditCard/g) || []).length, 1);
  assert.equal((service.match(/const cardCanBeUsedInSpace/g) || []).length, 1);
});

test("inicialização progressiva nunca prende o dashboard ao módulo de cartões", () => {
  const ui = read("js/financial-ui.js");
  assert.match(ui, /waitForFinancialService/);
  assert.match(ui, /FINANCE_INIT_TIMEOUT_MS = 12_000/);
  assert.match(ui, /onCore = \(core\) =>/);
  assert.match(ui, /loadConsolidated\(state\.activeSpaceIds, state\.period, \{ onCore \}\)/);
  assert.match(service, /Promise\.race\(\[/);
  assert.match(service, /FINANCE_CREDIT_ERROR/);
  assert.match(ui, /Não foi possível carregar cartões\./);
  assert.match(ui, /FINANCE_INIT_DONE/);
  assert.match(ui, /FINANCE_INIT_ERROR/);
  assert.doesNotMatch(ui, /await service\.reconcileBusinessIncome/);
});
