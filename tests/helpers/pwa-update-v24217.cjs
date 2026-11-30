'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/pwa-update.js', 'utf8');

const tick = () => new Promise(setImmediate);
function harness({answer = true, flushFails = false, prepare} = {}) {
  const calls = [];
  const events = new EventTarget(), workers = new EventTarget(), registration = new EventTarget();
  const document = new EventTarget();
  document.visibilityState = 'visible';
  document.getElementById = () => ({childElementCount: 0});
  document.querySelector = () => null;
  let route = 'inicio', session = 'scope-a', terminal = null, checkout = {}, isSingle = true;
  function worker(appVersion) {
    const instance = new EventTarget(), cache = 'cache-' + appVersion;
    instance.postMessage = (data, [port]) => {
      calls.push(typeof data === 'string' ? data : data.type);
      if (data === 'GET_VERSION') port.postMessage({appVersion, cache});
      else if (data === 'CHECK_UPDATE_WINDOW' || data.cache === cache) port.postMessage({allowed: isSingle});
      else assert.fail('unknown worker message');
    };
    return instance;
  }
  workers.controller = registration.active = worker('242.16.2');
  workers.register = async () => registration;
  const window = {
    confirm: message => { calls.push(message.startsWith('Há') ? 'offer' : 'reload-prompt'); return answer; },
    alert: () => calls.push('alert'),
    DB: {
      flush: async () => { calls.push('flush'); if (flushFails) throw Error('disk'); await prepare?.(window); },
      businessCache: {ready: () => true, pending: () => false},
    },
    AdiFestaBuild: {appVersion: '242.16.2'},
    FirebaseSession: {user: {}},
    SyncFirebase: {isReady: () => true},
    SyncFirebaseState: {},
    Checkout: {state: () => checkout},
    TerminalPayments: {ACTIVE_STATUSES: new Set(['pending_confirmation']), getCurrent: () => terminal},
    TeamAccess: {captureSession: () => session},
    Router: {atual: () => route},
    location: {reload: () => calls.push('reload')},
    document, navigator: {serviceWorker: workers, onLine: true},
    CustomEvent, dispatchEvent: event => events.dispatchEvent(event),
    addEventListener: (...args) => events.addEventListener(...args),
    setTimeout: (action, delay) => setTimeout(action, delay === 1200 ? 5 : delay),
    clearTimeout,
    MessageChannel: class {
      constructor() {
        this.port1 = {close() {}};
        this.port2 = {postMessage: data => queueMicrotask(() => this.port1.onmessage({data}))};
      }
    },
  };
  vm.runInNewContext(source, {window});

  return {
    window, calls, workers, registration, api: window.PwaUpdate, worker,
    onState: callback => events.addEventListener('veconi-pwa-update-state', e => callback(e.detail.state)),
    change: value => {
      workers.controller = registration.active = value;
      workers.dispatchEvent(new Event('controllerchange'));
    },
    available: value => {
      registration.waiting = registration.installing = value;
      registration.dispatchEvent(new Event('updatefound'));
      value.state = 'installed';
      value.dispatchEvent(new Event('statechange'));
    },
    setRoute: value => { route = value; },
    setSession: value => { session = value; },
    setTerminal: value => { terminal = value; },
    setCheckout: value => { checkout = value; },
    setSingle: value => { isSingle = value; },
  };
}

module.exports = {harness, tick};
