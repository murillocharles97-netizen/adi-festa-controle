const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const auth = fs.readFileSync("js/firebase/auth.js", "utf8");
const index = fs.readFileSync("index.html", "utf8");
const app = fs.readFileSync("js/app.js", "utf8");
const storage = fs.readFileSync("js/storage.js", "utf8");
const sync = fs.readFileSync("js/firebase/sync.js", "utf8");

test("bootstrap é single-flight, tem timeout e encerra o loading", () => {
  assert.match(auth, /if\(bootstrapRun\?\.uid===user\.uid\)return bootstrapRun\.promise/);
  assert.match(auth, /BOOTSTRAP_TIMEOUT_MS=15000/);
  assert.match(auth, /\.finally\(\(\)=>\{/);
  assert.match(auth, /document\.querySelector\('\.auth-loading'\)\?\.classList\.remove/);
});

test("interface pesada é montada depois de liberar a tela de validação", () => {
  const allowed = auth.slice(
    auth.indexOf("function allowed"),
    auth.indexOf("async function updateBusinessDetails"),
  );
  const hideGate = allowed.indexOf("gate.hidden=true");
  const deferredReady = allowed.indexOf("setTimeout(()=>{");
  const readyEvent = allowed.indexOf("new CustomEvent('firebase-auth-ready'");
  assert.ok(hideGate >= 0);
  assert.ok(deferredReady > hideGate);
  assert.ok(readyEvent > deferredReady);
  assert.match(auth, /\[BOOT\] \$\{message\} \+\$\{elapsedMs\}ms/);
  assert.match(auth, /firebase-ui-mounted/);
});

test("falha de montagem oferece retry e logout sem perder a sessão", () => {
  assert.match(app, /function showAppMountError\(error\)/);
  assert.match(app, /data-retry-app-mount/);
  assert.match(app, /data-logout-app-mount/);
  assert.match(app, /FirebaseAuthActions\?\.signOut/);
});

test("falha no módulo de autenticação encerra a splash sem liberar o app", () => {
  const code = index.match(/id="firebase-auth-entry"[^>]*><\/script>\s*<script>([\s\S]*?)<\/script>/)[1];
  const events = new Map(), status = {}, buttons = [];
  let spinnerRemoved = false, reloads = 0, timeout;
  const loading = {
    isConnected: true,
    querySelector(selector) {
      if (selector === "[data-auth-startup-retry]") return buttons[0];
      if (selector === ".auth-loading-spinner") return { remove: () => { spinnerRemoved = true; } };
      return status;
    },
    classList: { remove() {} },
    append: button => buttons.push(button),
  };
  vm.runInNewContext(code, {
    document: {
      getElementById: () => ({ addEventListener: (name, handler) => events.set(name, handler) }),
      querySelector: () => loading,
      createElement: () => ({ dataset: {} }),
    },
    navigator: { onLine: false },
    location: { reload: () => { reloads++; } },
    setTimeout: callback => { timeout = callback; },
    clearTimeout() {},
  });
  assert.equal(buttons.length, 0);
  events.get("error")();
  timeout();
  assert.equal(spinnerRemoved, true);
  assert.match(status.textContent, /Sem conexão para validar o acesso/);
  assert.equal(buttons.length, 1);
  buttons[0].onclick();
  assert.equal(reloads, 1);
  loading.isConnected = false;
  buttons.pop();
  timeout();
  assert.equal(buttons.length, 0);
});

test("reabertura offline exige conexão antes das verificações de acesso", () => {
  assert.match(auth, /async function bootstrapCore\(user,token,mode\)\{\s*if\(navigator\.onLine===false\)throw[^\n]*bootstrap\/offline/);
  assert.match(auth, /if\(code==='bootstrap\/offline'\)\{\s*return bootstrapErrorScreen\(user,'network_error'/);
});

test("leituras locais não migram nem gravam toda a base repetidamente", () => {
  const loadFunction = storage.slice(
    storage.indexOf("const carregar="),
    storage.indexOf("const useBusiness="),
  );
  assert.match(storage, /memoryData&&memoryStorageKey===key/);
  assert.doesNotMatch(loadFunction, /localStorage\.setItem/);
  assert.match(storage, /DB\.businessCache\.stage/);
  assert.doesNotMatch(loadFunction, /return salvar\(dados\)/);
});

test("pull inicial aplica coleções em um único lote local", () => {
  assert.match(sync, /function applyCloudCollectionBatch\(entries\)/);
  assert.match(sync, /pendingApplications\.push\(/);
  assert.match(sync, /syncStep\("persisting_cloud_snapshot", async \(\) => \{ const result = applyCloudCollectionBatch\(pendingApplications\); await DB\.flush/);
});
