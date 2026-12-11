(() => {
  "use strict";
  const routes = new Set("inicio vender clientes renovacoes crm cobrancas fiados produtos equipe campanhas financeiro catalogo pedidos historico relatorios configuracoes consignados planos cupons dispositivos performance".split(" "));
  const metrics = new Set([
    "touch.shell", "route.shell", "route.useful", "view.render", "dashboard.aggregate",
    "clients.stats", "clients.filter", "clients.cards", "clients.bind", "clients.dom",
    "clients.search", "products.search", "customer.detail", "customer.actions", "cart.open", "cart.render",
    "idb.read", "idb.write", "cache.flush", "sale.local", "sale.remote", "payment.local", "payment.remote",
    "cache.stage", "cache.diff", "cache.scope-read", "cache.revision-read", "cache.enqueue", "cache.settle",
    "cache.rows-written", "cache.rows-removed", "idb.lookup",
    "sale.prepare", "sale.repo", "sale.queue.stage", "sale.queue.age", "sale.queue.pass", "sale.queue.persist",
    "sale.queue.commit", "sale.queue.verify", "sale.server.write", "sale.server.receipt", "sale.read.sale",
    "sale.read.client", "sale.ui",
    "server.call", "firestore.read", "firestore.listen", "firestore.write", "firestore.documents",
    "firestore.listeners", "sync.queue", "sync.pull", "sync.apply", "sync.hydrate", "sync.emit", "sync.diagnostic", "sync.notify",
    "browser.interaction", "browser.longtask", "browser.longframe", "browser.blocking", "browser.render-step", "browser.heap",
    "resource.image", "resource.script", "resource.link", "resource.transfer",
  ]);
  const queueKeys = ["pending", "processing", "errors", "manualReviewPending", "preservedOccurrences"];
  const limit = 120, seriesLimit = 160, lifetime = 10 * 60 * 1000;
  let session, report;
  const allowed = () => window.DeviceManagement?.canAdmin?.() === true;
  const active = () => Boolean(session);
  const elapsed = start => performance.now() - start;
  const supports = type => window.PerformanceObserver?.supportedEntryTypes?.includes(type) === true;
  const numeric = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const round = value => Math.round(value * 10) / 10;
  const currentRoute = () => document.getElementById("app")?.dataset.route;
  const safeRoute = route => routes.has(route) ? route : "other";

  function record(metric, value, route) {
    if (!session || !metrics.has(metric) || !numeric(value)) return;
    const key = metric + ":" + safeRoute(route ?? currentRoute());
    let series = session.series.get(key);
    if (!series) {
      if (session.series.size === seriesLimit) { session.untrackedSamples++; return; }
      series = { count: 0, samples: [] };
      session.series.set(key, series);
    }
    series.samples[series.count++ % limit] = round(value);
  }

  function begin(metric) {
    if (!session) return;
    const owner = session, start = performance.now(), route = currentRoute();
    let completed = false;
    return () => {
      if (completed || session !== owner) return;
      completed = true;
      record(metric, elapsed(start), route);
    };
  }

  function connected() {
    if (session) session.connection[navigator.onLine === false ? "offline" : "online"]++;
  }

  function queue(event) {
    if (!session) return;
    const counts = event.detail;
    for (const key of queueKeys) {
      if (!numeric(counts?.[key])) continue;
      const previous = session.queue[key];
      session.queue[key] = { last: counts[key], peak: Math.max(counts[key], previous?.peak || 0) };
    }
    if (["idle", "offline", "waiting", "syncing", "success", "error"].includes(counts?.status))
      session.queue.status = counts.status;
    if (numeric(counts?.pending)) record("sync.queue", counts.pending);
  }

  function pointer(event) {
    const link = event.target.closest?.("[data-mobile-route], [data-route][href]");
    if (link) session.tap = { route: safeRoute(link.dataset.mobileRoute || link.dataset.route), at: event.timeStamp };
  }

  function navigation(route) {
    if (!session) return;
    const owner = session, start = performance.now(), tap = owner.tap;
    owner.tap = null;
    const measure = (metric, from = start) => {
      if (owner === session) record(metric, elapsed(from), route);
    };
    return {
      shell() {
        measure("route.shell");
        if (tap?.route === route && start - tap.at >= 0 && start - tap.at < 800) measure("touch.shell", tap.at);
      },
      useful() { measure("route.useful"); },
    };
  }

  function observe(owner, type, consume, options = {}) {
    if (!supports(type)) return;
    try {
      const observer = new PerformanceObserver(list => {
        if (session === owner) list.getEntries().forEach(consume);
      });
      observer.observe({ type, ...options });
      owner.observers.push(observer);
      owner.support.push(type);
    } catch {}
  }

  function heap() {
    const used = performance.memory?.usedJSHeapSize;
    if (numeric(used)) record("browser.heap", used);
  }

  function handleScopeChange() {
    if ((session || report) && !allowed()) clear();
  }

  function start() {
    if (session || !allowed()) return false;
    report = null;
    const owner = session = {
      start: performance.now(), series: new Map(), interactions: new Map(), queue: {},
      support: [], observers: [], untrackedSamples: 0, connection: { online: 0, offline: 0 },
    };
    observe(owner, "event", entry => {
      if (!entry.interactionId || !numeric(entry.duration)) return;
      owner.interactions.set(entry.interactionId, Math.max(entry.duration, owner.interactions.get(entry.interactionId) || 0));
      if (owner.interactions.size > limit) {
        const oldest = owner.interactions.keys().next().value;
        record("browser.interaction", owner.interactions.get(oldest), "other");
        owner.interactions.delete(oldest);
      }
    }, { durationThreshold: 16 });
    observe(owner, "longtask", entry => record("browser.longtask", entry.duration));
    observe(owner, "long-animation-frame", entry => {
      record("browser.longframe", entry.duration);
      record("browser.blocking", entry.blockingDuration);
      if (entry.renderStart > 0)
        record("browser.render-step", entry.startTime + entry.duration - entry.renderStart);
    });
    observe(owner, "resource", entry => {
      const kind = { img: "image", script: "script", css: "link", link: "link" }[entry.initiatorType];
      if (kind) record("resource." + kind, entry.duration);
      record("resource.transfer", entry.transferSize);
    });
    addEventListener("pointerdown", pointer, { capture: true, passive: true });
    addEventListener("online", connected);
    addEventListener("offline", connected);
    addEventListener("firebase-sync-status", queue);
    owner.timer = setTimeout(stop, lifetime);
    owner.heapTimer = setInterval(heap, 15000);
    connected();
    heap();
    queue({ detail: window.SyncFirebaseState });
    refresh();
    return true;
  }

  function summary({ count, samples }) {
    const sorted = [...samples].sort((a, b) => a - b), n = sorted.length;
    return {
      count, sampled: n, median: round((sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2),
      p95: sorted[Math.ceil(n * 0.95) - 1], max: sorted[n - 1],
    };
  }

  function finish() {
    const owner = session;
    session = null;
    if (!owner) return;
    clearTimeout(owner.timer);
    clearInterval(owner.heapTimer);
    owner.observers.forEach(observer => observer.disconnect());
    removeEventListener("pointerdown", pointer, true);
    removeEventListener("online", connected);
    removeEventListener("offline", connected);
    removeEventListener("firebase-sync-status", queue);
    return owner;
  }

  function stop() {
    if (!session) return false;
    if (!allowed()) { clear(); return false; }
    heap();
    for (const value of session.interactions.values()) record("browser.interaction", value, "other");
    const owner = finish();
    const version = window.AdiFestaBuild?.appVersion;
    const nav = performance.getEntriesByType?.("navigation")?.[0];
    report = {
      schema: 1, appVersion: /^[0-9]+(?:\.[0-9]+){0,3}$/.test(version) ? version : "unknown",
      sessionMs: round(elapsed(owner.start)), untrackedSamples: owner.untrackedSamples, connection: owner.connection, supportedEntries: owner.support,
      documentNavigationMs: Object.fromEntries(["responseStart", "domContentLoadedEventEnd", "loadEventEnd"]
        .filter(key => numeric(nav?.[key]) && nav[key] > 0).map(key => [key, round(nav[key])])),
      queue: owner.queue, series: Object.fromEntries([...owner.series].map(([key, data]) => [key, summary(data)])),
    };
    refresh();
    return true;
  }

  function clear() {
    finish();
    report = null;
    refresh();
  }
  function exportReport() { return allowed() && report ? JSON.stringify(report, null, 2) : ""; }

  function render() {
    if (!allowed()) return "";
    return `<section class="panel settings">
      <h2>Sessão de diagnóstico</h2>
      <p>Registre até 10 minutos de uso e exporte um relatório técnico com tempos e contagens. A coleta fica desligada por padrão e dura enquanto esta aba estiver aberta.</p>
      <p data-perf-status role="status"></p>
      <div class="actions">
        <button type="button" class="btn btn-primary" data-perf-start>Iniciar diagnóstico</button>
        <button type="button" class="btn btn-light" data-perf-stop>Encerrar diagnóstico</button>
        <button type="button" class="btn btn-light" data-perf-export>Baixar relatório JSON</button>
      </div>
    </section>`;
  }

  function refresh() {
    const status = document.querySelector("[data-perf-status]");
    if (!status) return;
    status.textContent = session ? "Coletando nesta aba. Use o aplicativo e volte aqui para encerrar." :
      report ? "Diagnóstico encerrado. Relatório disponível para download." : "Coleta desligada.";
    document.querySelector("[data-perf-start]").disabled = !!session;
    document.querySelector("[data-perf-stop]").disabled = !session;
    document.querySelector("[data-perf-export]").disabled = !report;
  }

  function bind() {
    if (!allowed()) return;
    document.querySelector("[data-perf-start]")?.addEventListener("click", start);
    document.querySelector("[data-perf-stop]")?.addEventListener("click", stop);
    document.querySelector("[data-perf-export]")?.addEventListener("click", () => {
      const json = exportReport();
      if (!json) return;
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "veconi-performance.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    refresh();
  }

  addEventListener("firebase-session-cleared", clear);
  addEventListener("business-context-changed", handleScopeChange);
  window.VeconiPerformance = Object.freeze({ active, record, begin, navigation, start, stop, exportReport, render, bind });
})();
