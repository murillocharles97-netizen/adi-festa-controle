const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const actions = fs.readFileSync("js/client-actions.js", "utf8");
const mobile = fs.readFileSync("js/clientes-mobile.js", "utf8");
const pager = fs.readFileSync("js/client-cloud-pagination.js", "utf8");
const sync = fs.readFileSync("js/firebase/sync.js", "utf8");
const repository = fs.readFileSync("js/firebase/firestore-repository.js", "utf8");
const app = fs.readFileSync("js/app.js", "utf8").replace(/\r\n/g, "\n");

test("bottom sheet mobile compartilha todas as ações operacionais", () => {
  for (const label of ["Ver perfil", "Nova venda", "Registrar contato", "Receber pagamento", "Ajustar saldo", "Registrar cobrança", "Promessa de pagamento", "Histórico", "Editar cliente", "Desativar cliente"])
    assert.match(actions, new RegExp(label));
  assert.match(actions, /CRMClienteUI\?\.contactForm/);
  assert.match(actions, /Clientes\.setActive\(client\.id, enabled\)/);
  assert.match(mobile, /ClientActions\?\.openSheet/);
});

test("clientes usam páginas reais de 20 e busca normalizada", () => {
  assert.match(pager, /PAGE_SIZE = 20/);
  assert.match(pager, /queryClientsPage/);
  assert.match(sync, /nomeNormalizado/);
  assert.match(sync, /telefoneNormalizado/);
  assert.match(repository, /startAfter\(options\.cursor\)/);
  assert.match(repository, /limit\(max\)/);
  assert.doesNotMatch(sync, /registerRealtimeCollection\("clients"\)/);
});

test("paginação separa modo padrão e busca e descarta resposta antiga", () => {
  assert.match(pager, /mode: search \? "search" : "default"/);
  assert.match(pager, /requestId === activeRequest/);
  assert.match(pager, /keyOf\(live\) === key/);
  assert.match(pager, /live\.page\.dataset\.clientCloudMode = live\.mode/);
});

test("busca mobile usa debounce de 300 ms e aciona paginação cloud", () => {
  const start = app.indexOf("  let stableSearchTimer");
  const end = app.indexOf('  if (\n    "serviceWorker"', start);
  assert.ok(start >= 0 && end > start);
  let onInput, route = "clientes", elapsed = 0;
  const timers = new Map(), searches = [];
  const input = { id: "mobile-client-search", isConnected: true, value: "" };
  const context = {
    navigator: { onLine: true },
    Router: { atual: () => route },
    document: { addEventListener: (name, listener, capture) => {
      assert.equal(name, "input");
      assert.equal(capture, true);
      onInput = listener;
    } },
    setTimeout(callback, delay) {
      const id = Symbol();
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    window: {
      SyncFirebase: { queryClientsPage() {} },
      ClientesMobile: { search: query => searches.push(["clientes", query, elapsed]) },
      ProdutosMobile: { search: query => searches.push(["produtos", query, elapsed]) },
    },
  };
  vm.runInNewContext(app.slice(start, end), context);
  const type = value => {
    input.value = value;
    onInput({ target: input, stopImmediatePropagation() {} });
  };
  const runTimer = () => {
    assert.equal(timers.size, 1);
    const [id, timer] = [...timers][0];
    timers.delete(id);
    elapsed += timer.delay;
    timer.callback();
  };

  type("antigo");
  type("atual");
  runTimer();
  assert.deepEqual(searches, [["clientes", "atual", 300]]);

  context.navigator.onLine = false;
  type("reconectou");
  context.navigator.onLine = true;
  runTimer();
  assert.equal(elapsed, 375);
  assert.equal(searches.length, 1);
  runTimer();
  assert.deepEqual(searches[1], ["clientes", "reconectou", 600]);

  context.navigator.onLine = false;
  type("local");
  runTimer();
  assert.deepEqual(searches[2], ["clientes", "local", 675]);

  route = "produtos";
  input.id = "mobile-product-search";
  type("produto");
  runTimer();
  assert.deepEqual(searches[3], ["produtos", "produto", 750]);
  type("tarefa antiga");
  route = "inicio";
  runTimer();
  assert.equal(searches.length, 4);

  assert.match(mobile, /searchTimer=setTimeout\(\(\)=>\{[^}]*search\.isConnected[^}]*searchClients\(state\.query\)\},300\)/);
  assert.match(mobile, /ClientCloudPagination\?\.refresh\?\.\(\)/);
  assert.match(app, /ClientCloudPagination\?\.cancel\?\.\(\)/);
  assert.match(sync, /queryAllClientsForAction/);
});
