"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

const script = readFileSync("js/performance-monitor.js", "utf8");
function harness() {
  let admin = true, time = 0;
  const events = new EventTarget(), observers = new Map(), timers = new Map();
  const sandbox = {
    DeviceManagement: { canAdmin: () => admin },
    AdiFestaBuild: { appVersion: "242.26.1", commit: "identificador-privado" },
    performance: { now: () => time, memory: { usedJSHeapSize: 1024 },
      getEntriesByType: () => [{ name: "url-privada", responseStart: 12, domContentLoadedEventEnd: 42 }] },
    navigator: { onLine: true },
    document: { querySelector: () => null, getElementById: () => ({ dataset: { route: "clientes" } }) },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    setTimeout(fn, delay) { timers.set(delay, fn); return delay; },
    clearTimeout: key => timers.delete(key),
    setInterval(fn, delay) { timers.set(delay, fn); return delay; },
    clearInterval: key => timers.delete(key),
    PerformanceObserver: class {
      static supportedEntryTypes = ["longtask", "long-animation-frame", "event", "resource"];
      constructor(callback) { this.callback = callback; }
      observe({ type }) { this.type = type; observers.set(type, this.callback); }
      disconnect() { observers.delete(this.type); }
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(script, sandbox);
  return {
    monitor: sandbox.VeconiPerformance, timers, observers, sandbox,
    setAdmin(value) { admin = value; },
    step(ms) { time += ms; },
    emit(type, detail) { events.dispatchEvent(new CustomEvent(type, { detail })); },
    entries(type, entries) { observers.get(type)({ getEntries: () => entries }); },
  };
}

test("starts disabled and clears collections and export when the admin scope is lost", () => {
  const lab = harness(), { monitor } = lab;
  assert.equal(monitor.active(), false);
  assert.equal(lab.observers.size, 0);
  lab.setAdmin(false);
  assert.equal(monitor.start(), false);
  assert.equal(monitor.render(), "");
  lab.setAdmin(true);
  assert.equal(monitor.start(), true);
  assert.equal(monitor.start(), false);
  assert.equal(lab.observers.size, 4);
  const end = monitor.begin("sale.local");
  lab.step(25);
  end();
  lab.step(10);
  end();
  assert.equal(monitor.stop(), true);
  assert.equal(lab.observers.size, 0);
  assert.equal(lab.timers.size, 0);
  const { series } = JSON.parse(monitor.exportReport());
  assert.deepEqual(series["sale.local:clientes"], { count: 1, sampled: 1, median: 25, p95: 25, max: 25 });
  lab.emit("firebase-session-cleared");
  assert.equal(monitor.exportReport(), "");
  monitor.start();
  lab.setAdmin(false);
  lab.emit("business-context-changed");
  assert.equal(monitor.active(), false);
  assert.equal(monitor.exportReport(), "");
});

test("exports allowlisted numeric summaries with capped samples and no identifiers", () => {
  const lab = harness(), { monitor } = lab;
  monitor.start();
  const span = monitor.begin("sale.local");
  for (let i = 1; i <= 200; i++) monitor.record("idb.read", i, "cliente-privado");
  monitor.record("nome-privado", 30, "clientes");
  monitor.record("server.call", "telefone-privado", "clientes");
  lab.entries("longtask", [{ duration: 60, name: "script-privado" }]);
  lab.entries("long-animation-frame", [{ startTime: 10, duration: 88, blockingDuration: 34, renderStart: 74,
    scripts: [{ sourceURL: "script-privado", duration: 80 }] }]);
  monitor.record("cache.rows-written", 2);
  lab.entries("event", [{ duration: 24, interactionId: 991 }, { duration: 32, interactionId: 991 }]);
  lab.entries("resource", [{ duration: 42, transferSize: 256, name: "url-privada", initiatorType: "img" }]);
  lab.emit("firebase-sync-status", { status: "waiting", pending: 4, businessId: "empresa-privada", queue: ["envelope-privado"] });
  lab.sandbox.navigator.onLine = false;
  lab.emit("offline");
  lab.step(41);
  lab.timers.get(600000)();
  assert.equal(monitor.active(), false);
  assert.equal(lab.observers.size, 0);
  const json = monitor.exportReport(), { queue, connection, series, documentNavigationMs } = JSON.parse(json);
  assert.doesNotMatch(json, /privad[oa]|991/);
  assert.deepEqual(connection, { online: 1, offline: 1 });
  assert.deepEqual(queue, { pending: { last: 4, peak: 4 }, status: "waiting" });
  assert.deepEqual(documentNavigationMs, { responseStart: 12, domContentLoadedEventEnd: 42 });
  assert.deepEqual(series["idb.read:other"], { count: 200, sampled: 120, median: 140.5, p95: 194, max: 200 });
  assert.equal(series["browser.interaction:other"].median, 32);
  assert.equal(series["cache.rows-written:clientes"].median, 2);
  assert.equal(series["browser.blocking:clientes"].median, 34);
  assert.equal(series["browser.render-step:clientes"].median, 24);
  assert.equal(series["resource.image:clientes"].median, 42);
  monitor.start();
  span();
  monitor.stop();
  assert.equal(JSON.parse(monitor.exportReport()).series["sale.local:clientes"], undefined);
});
