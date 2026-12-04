'use strict';
// V242.20 — medição do recebimento de Fiado (tela de conta por Espaço), antes e depois.
//
// Executa, num relógio virtual, o código real do aplicativo que decide as chamadas ao servidor:
//   - js/fiados.js inteiro: abertura (rota + versão do servidor) e toque em "Confirmar recebimento";
//   - js/firebase/sync.js: assertFiadoReceiptWriter, verifyOperationalProtocol, commitQueueItem,
//     automaticSync/scheduleImmediate e, quando existir, receiptDeliveryState;
//   - js/receipt-messages.js inteiro: a espera pela confirmação mostrada na tela.
// O que é modelado, igual nas duas versões:
//   - o registro local (createPayment) vira um registro equivalente na fila, sem rede;
//   - a passada da fila chama o commitQueueItem real, item a item, e a leitura de dados depois dela
//     custa PULL_MS (2,2 s, como a sincronização de 03/12);
//   - a rede: atraso de ida e volta por perfil e tempo de servidor por tipo de chamada.
// Dados fictícios. Uso:
//   node scripts/audit-receipt-latency-v24220.cjs <pasta-do-repositório | git:<commit>> [--servidor-antigo] [--json]
// --servidor-antigo: a Function não devolve o recibo junto do commit (como na V242.19).
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const target = process.argv[2] || '.';
const read = file => target.startsWith('git:')
  ? execFileSync('git', ['show', `${target.slice(4)}:${file}`], {encoding: 'utf8', maxBuffer: 64 << 20})
  : fs.readFileSync(path.join(target, file), 'utf8');
// --servidor-antigo: the server does not return the receipt with the commit (V242.19 Function).
const serverCarries = !process.argv.includes('--servidor-antigo');
const syncSource = read('js/firebase/sync.js'), fiadosSource = read('js/fiados.js'), messagesSource = read('js/receipt-messages.js');
const section = (start, end) => {
  const i = syncSource.indexOf(start), j = syncSource.indexOf(end, i);
  if (i < 0 || j < 0) throw Error('Trecho não encontrado: ' + start);
  return syncSource.slice(i, j);
};
const RECORD = 'payment=receber(clientId,value,note,{...options,operationId,receiptRoute});';
if (!fiadosSource.includes(RECORD)) throw Error('Ponto do registro local mudou em js/fiados.js.');

const PULL_MS = 2200, LOCAL_SAVE_MS = 30, EPOCH = Date.parse('2026-12-04T12:00:00.000Z');
const SERVER_MS = {fiado_receipt_route: 150, sync_protocol_read: 60, sync_protocol: 60, commit: 330, payment_confirmation: 50, queued_operation_status: 40};
const PROFILES = {
  rapida: () => ({up: 40, down: 40}),
  lenta: () => ({up: 750, down: 750}),
};

function seeded(seed) { return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; }

async function scenario({name, profile = 'rapida', unstable = false, seed = 4242, lostCommitResponse = false, doubleTap = false,
  offlineAfterRecordMs = 0, busyPullAtTap = false, typingMs = 3000, routeChangedAfterOpen = false, localUpdatedAfterOpen = false, horizonMs = 120000}) {
  // ---- Virtual clock -------------------------------------------------------------------------
  let now = 0, seq = 0, timers = [];
  const setTimeout_ = (fn, ms = 0, ...args) => { const id = ++seq; timers.push({id, at: now + Math.max(0, Number(ms) || 0), fn: () => fn(...args)}); return id; };
  const clearTimeout_ = id => { timers = timers.filter(t => t.id !== id); };
  const sleep = ms => new Promise(resolve => setTimeout_(resolve, ms));
  // Drives the virtual clock until the promise settles.
  const drive = async promise => {
    let done = false; promise.then(() => { done = true; }, () => { done = true; });
    while (!done) { await settle(); if (done) break; timers.sort((a, b) => a.at - b.at || a.id - b.id); const t = timers.shift(); if (!t) break; now = t.at; t.fn(); }
    await settle();
    return promise.catch(() => {});
  };
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };
  class VDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(EPOCH + now); }
    static now() { return EPOCH + now; }
  }
  // ---- Fake server and network --------------------------------------------------------------
  const random = seeded(seed), calls = [], applied = new Map(), errors = [];
  let lastRoute = null;
  let online = true, commitBodies = 0, tapped = false, serverRejected = 0;
  const errorCodeOf = error => String(error?.code || '').replace(/^functions[/]/, '');
  const kindOf = (name, data) => name === 'commitOperationalSync' ? (data.kind === 'sync_protocol' ? 'sync_protocol' : 'commit')
    : data.kind === 'sync_protocol' ? 'sync_protocol_read' : data.kind;
  function respond(kind, data) {
    if (kind === 'fiado_receipt_route') return routeReply(tapped && routeChangedAfterOpen);
    if (kind === 'sync_protocol') return {businessId: BID, workspaceGeneration: 0, fiadoReceiptRouteVersion: 1, fiadoScopedReceiptVersion: 1, fiadoReceiptProofVersion: 2};
    if (kind === 'sync_protocol_read') return {protocolVersion: 1, channel: 'commitOperationalSync', businessId: BID, workspaceGeneration: 0, minClientRelease: 202, permissionsVersion: 2, queueRecoveryVersion: 1};
    if (kind === 'queued_operation_status') return {version: 1, operationId: data.operationId, businessId: BID, workspaceGeneration: 0, status: applied.has(data.operationId) ? 'applied' : 'absent'};
    if (kind === 'payment_confirmation') {
      const done = applied.get(data.operationId);
      return done ? {confirmed: true, businessId: BID, workspaceGeneration: 0, paymentId: data.paymentId, operationId: data.operationId, clientId: data.clientId,
        amount: done.amount, balance: 0, businessName: 'Loja QA', clientName: 'Pessoa QA', paymentDate: new VDate().toISOString(), paymentMethod: 'pix'}
        : {confirmed: false, status: 'awaiting_confirmation'};
    }
    if (kind === 'commit') {
      const item = data.item, replayed = applied.has(item.operationId);
      if (routeChangedAfterOpen && !replayed) throw Object.assign(Error('A conta ou a origem do recebimento mudou.'), {code: 'functions/failed-precondition'});
      if (!replayed) { applied.set(item.operationId, {at: now, amount: item.payload.writes[0].data.valor}); commitBodies++; }
      const reply = {operationId: item.operationId, replayed, outcome: {status: 'financial_payment_applied'}};
      // V242.20 server: the receipt read after the commit comes in the same reply when the client asks.
      if (data.paymentConfirmationVersion === 1 && serverCarries) {
        const write = item.payload.writes.find(w => w.entityType === 'payments'), receipt = respond('payment_confirmation', {operationId: item.operationId, paymentId: write.entityId, clientId: write.data.clienteId});
        if (receipt.confirmed) Object.assign(reply, {paymentConfirmationVersion: 1, paymentConfirmation: receipt});
      }
      return reply;
    }
    throw Error('Chamada inesperada: ' + kind);
  }
  function FirebaseCallable(name, data) {
    const kind = kindOf(name, data), record = {kind, start: now, end: null, ok: null};
    calls.push(record);
    const net = PROFILES[profile](), jitter = unstable ? () => Math.round(150 + random() * 1350) : () => 0;
    const up = net.up + jitter(), down = net.down + jitter(), fails = unstable && tapped && random() < 0.15;
    return new Promise((resolve, reject) => {
      if (!online) { record.end = now; record.ok = false; return reject(Object.assign(Error('offline'), {code: 'functions/unavailable'})); }
      setTimeout_(() => {
        if (fails && kind !== 'commit') { record.end = now; record.ok = false; return reject(Object.assign(Error('unavailable'), {code: 'functions/unavailable'})); }
        let reply; try { reply = respond(kind, data); } catch (error) { record.end = now; record.ok = false; return reject(error); }
        const lost = kind === 'commit' && (lostCommitResponse && !record.retry || fails);
        if (lost) return setTimeout_(() => { record.end = now; record.ok = false; reject(Object.assign(Error('deadline'), {code: 'functions/deadline-exceeded'})); }, lostCommitResponse ? 70000 : 2000);
        setTimeout_(() => {
          record.end = now; record.ok = online;
          if (!online) return reject(Object.assign(Error('offline'), {code: 'functions/unavailable'}));
          const payload = structuredClone(reply);
          if (kind === 'fiado_receipt_route') lastRoute = payload;   // the object the screen keeps
          resolve({data: payload});
        }, down);
      }, up + (SERVER_MS[kind] || 50) + (kind === 'commit' && data.paymentConfirmationVersion === 1 && serverCarries ? SERVER_MS.payment_confirmation : 0));
    });
  }
  // ---- Device state ---------------------------------------------------------------------------
  const BID = 'qa-empresa', CLIENT = 'qa-cliente', SPACE = 'qa-espaco';
  const client = {id: CLIENT, nome: 'Pessoa QA', saldo: -14, financialVersion: 5, ativo: true, businessId: BID, workspaceGeneration: 0};
  const data = {clientes: [client], pagamentos: [], vendas: []}, queue = [];
  // changed: another device received from this client after the form opened (this device not updated yet).
  const routeReply = (changed = false) => {
    const version = changed ? 6 : 5, due = changed ? 400 : 1400;
    const account = {clientId: CLIENT, scopedReceiptVersion: 1, version: 1, financialVersion: version, creditCents: 0, asOf: '2026-12-04',
      dueCents: due, futureCents: 0, totalCents: due, entries: [{spaceId: SPACE, saleId: 'qa-venda', remainingCents: due}]};
    return {receiptRouteVersion: 1, businessId: BID, workspaceGeneration: 0, clientId: CLIENT, spaceId: SPACE, mode: 'space',
      quoteHash: (changed ? 'b' : 'a').repeat(64), financialVersion: version, receiptProofVersion: 2, scopedReceiptVersion: 1, asOf: account.asOf,
      dueCents: due, futureCents: 0, totalCents: due, scopedAccount: account};
  };
  const events = new EventTarget();
  const ctx = {
    console, structuredClone, JSON, Math, Number, String, Array, Object, Promise, Error, Set, Map, WeakMap, Symbol, RegExp, Boolean,
    setTimeout: setTimeout_, clearTimeout: clearTimeout_, Date: VDate, CustomEvent, Event,
    addEventListener: (...a) => events.addEventListener(...a), removeEventListener: (...a) => events.removeEventListener(...a),
    dispatchEvent: event => events.dispatchEvent(event),
    navigator: {get onLine() { return online; }},
    document: {querySelector: () => null, visibilityState: 'visible'},
    AdiFestaBuild: {release: 242, appVersion: '242.x'},
    PermissionMutations: {assertWrites() {}}, VeconiPermissionPolicy: {VERSION: 2},
    Utils: {uuid: (() => { let n = 0; return () => 'qa-id-' + (++n); })(), toast: (message, error) => { if (error) errors.push('toast: ' + message); }, escapar: v => String(v), dinheiro: v => String(v)},
    TeamAccess: {assert() {}, has: () => true, captureSession: () => 'qa-sessao', assertSession() {}, operationalReadScopeKey: () => 'qa'},
    FirebaseSession: {user: {uid: 'qa-dono'}},
    SpaceContext: {viewScope: () => SPACE, requireSalesSpace: id => { if (id && id !== SPACE) throw Error('espaço'); return SPACE; }, homeId: () => SPACE, recordSpace: () => SPACE, homeSpaces: () => []},
    Router: {atual: () => 'clientes'}, Clientes: {legacyFiadoClosed: () => true, scopedScreen: () => true},
    InstallmentCredit: {has: () => false}, OperationalReadPolicy: {restricted: () => false},
    WorkspaceRuntime: {capture() {}},
    DB: {getBusinessId: () => BID, getWorkspaceGeneration: () => 0, carregar: () => data, flush: () => sleep(LOCAL_SAVE_MS)},
    FirebaseCallable,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // Sync globals used by the extracted sections; harmless where a version does not use them.
  vm.runInContext(`var currentUser={uid:'qa-dono'},auth={currentUser:{uid:'qa-dono'}},syncSessionGeneration=0,state={},cloudPaused=false,
    automaticSyncPromise=null,processingPromise=null,manualSyncPromise=null,quickTimer=null,queueWriteSequence=0;
    var activeBusinessId=()=>'${BID}',queuePreflight=()=>({ok:true}),canWriteSharedSettings=()=>true,stableLegacyOperationId=i=>i.operationId,
    errorCode=e=>String(e.code||'').replace(/^functions\\//,''),unknownSyncOutcome=e=>['unavailable','deadline-exceeded'].includes(errorCode(e)),
    retryBudget=()=>7,classifyQueueOperation=()=>({replayBlocked:false}),now=()=>new Date().toISOString();`, ctx);
  vm.runInContext(section("let verifiedProtocolSession=''", 'const queuedReceiptReview'), ctx);
  vm.runInContext(section('function financialDiagnosticFields(', 'function saleQueueRequiresReview('), ctx);
  vm.runInContext(section('async function commitQueueItem(', 'async function verifySaleQueueCommit('), ctx);
  vm.runInContext(section('function automaticSync() {', 'function startAutoSync() {'), ctx);
  const tracksDelivery = syncSource.includes('function receiptDeliveryState(');
  if (tracksDelivery) vm.runInContext(section('function operationStateHint(', 'function markLocalPaymentConfirmed('), ctx);
  vm.runInContext(`var queuedReceiptReview=()=>Object.assign(Error('review'),{code:'sync-receipt-review-required'});
    var readQueuedOperationStatus=async item=>(await FirebaseCallable('getOperationalSyncReceipt',{kind:'queued_operation_status',operationId:item.operationId,businessId:item.businessId,workspaceGeneration:0})).data.status;
    var readQueueStrict=()=>__queue;`, Object.assign(ctx, {__queue: queue}));
  ctx.SyncFirebase = {
    assertFiadoReceiptQueueClear(id) { if (queue.some(item => item.clientId === id && item.status !== 'done')) throw Object.assign(Error('pendente'), {code: 'fiado-local-pending'}); },
    assertFiadoReceiptWriter: (...args) => ctx.assertFiadoReceiptWriter(...args),
    assertPaymentTracked() {}, assertCustomerPaymentReview() {},
    ...(tracksDelivery ? {receiptDeliveryState: id => ctx.receiptDeliveryState(id)} : {}),
    ...(typeof ctx.takePaymentConfirmation === 'function' ? {takePaymentConfirmation: id => ctx.takePaymentConfirmation(id)} : {}),
  };
  // Queue pass (model): commitQueueItem real, then the pull; same for both versions.
  const timeline = {};
  const hint = id => { if (typeof ctx.operationStateHint === 'function') ctx.operationStateHint(id); };
  const status = () => events.dispatchEvent(new CustomEvent('firebase-sync-status'));
  ctx.runAutomaticSync = async () => {
    ctx.quickTimer = null;
    if (!online || ctx.processingPromise) return;
    const pass = (async () => {
      for (const item of queue.filter(row => row.status === 'pending')) {
        Object.assign(item, {status: 'syncing', lastAttemptAt: new VDate().toISOString()});
        hint(item.operationId); status();
        timeline.commitRequested ??= now;
        try {
          await ctx.commitQueueItem(item, {checkingPreviousAttempt: item.attempts > 0});
          const payment = data.pagamentos.find(p => p.operationId === item.operationId);
          Object.assign(payment, {status: 'applied', applicationStatus: 'applied', syncConfirmedAt: new VDate().toISOString()});
          item.status = 'done'; queue.splice(queue.indexOf(item), 1);
          timeline.commitAnswered ??= now; hint(item.operationId);
        } catch (error) {
          // A receipt whose earlier send is absent on the server goes to review (real rule, both versions).
          if (error.code === 'sync-receipt-review-required') { item.status = 'manual_review'; continue; }
          // Typed server refusal: preserved for review, never resent (both versions).
          if (errorCodeOf(error) === 'failed-precondition') {
            item.status = 'error';
            Object.assign(data.pagamentos.find(p => p.operationId === item.operationId), {status: 'error', applicationStatus: 'not_applied'});
            serverRejected++; continue;
          }
          Object.assign(item, {status: 'pending', attempts: item.attempts + 1, lastErrorCode: error.code});
          // Retry of an unknown outcome after the running pass, like scheduleQueueRetry (same for both).
          setTimeout_(async () => { try { await ctx.automaticSyncPromise; } catch { /* reported by the pass */ } ctx.automaticSync(); }, 2000);
        }
      }
    })();
    ctx.processingPromise = pass;
    try { await pass; } finally { ctx.processingPromise = null; }
    await sleep(PULL_MS); status();
  };
  ctx.__record = (clientId, value, note, options) => {
    const payment = {id: options.operationId, operationId: options.operationId, clienteId: clientId, valor: value, status: 'pending_sync', applicationStatus: 'pending', businessId: BID, workspaceGeneration: 0};
    data.pagamentos.push(payment);
    queue.push({operationId: options.operationId, clientId, businessId: BID, userId: 'qa-dono', workspaceGeneration: 0, syncProtocolVersion: 1,
      status: 'pending', attempts: 0, lastAttemptAt: null,
      payload: {eventKind: 'payment', fiadoReceiptRoute: {version: 1, scopedReceiptVersion: 1}, writes: [{entityType: 'payments', operation: 'create', entityId: options.operationId, data: payment}]}});
    timeline.recorded ??= now;
    if (offlineAfterRecordMs && online) { online = false; setTimeout_(() => { online = true; ctx.scheduleImmediate(); }, offlineAfterRecordMs); }
    // queueWrites: the version's own scheduling of a payment.
    // The version's own scheduling of a promoted receipt (resumePreparedSales).
    if (syncSource.includes('scheduleImmediate(paymentPromoted ? 0 : undefined)')) ctx.scheduleImmediate(0); else ctx.scheduleImmediate();
    return payment;
  };
  vm.runInContext(fiadosSource.replace(RECORD, 'payment=window.__record(clientId,value,note,{...options,operationId,receiptRoute});'), ctx);
  vm.runInContext(messagesSource, ctx);

  // ---- Script ----------------------------------------------------------------------------------
  let screen = 'aberto', confirmedAt = null, stages = [];
  const t0 = now;
  // The app verified the sync protocol when it started (startup sync): same for both versions.
  await drive(ctx.verifyOperationalProtocol());
  calls.length = 0;
  const callsBeforeOpen = calls.length;
  const opening = ctx.Fiados.openCardReceive(CLIENT, {});
  await drive(opening);
  const openMs = now - t0, openCalls = calls.length - callsBeforeOpen;
  // The tap uses an attempt built like openReceive builds it, with the route object read at opening.
  const typing = typingMs;   // the person types and taps this long after the form opens
  const tapAt = now + typing;
  let tapCalls = 0;
  if (busyPullAtTap) setTimeout_(() => { ctx.automaticSync(); }, typing - 300);   // a pass whose pull is running at the tap
  setTimeout_(async () => {
    tapCalls = calls.length; tapped = true;
    if (localUpdatedAfterOpen) client.financialVersion = 6;   // this device already pulled the other receipt
    timeline.tap = now;
    const attempt = ctx.Fiados.receiptAttempt(CLIENT, {spaceScope: SPACE, receiptRoute: lastRoute});
    const options = {paymentMode: 'total', paymentMethod: 'pix', spaceId: SPACE};
    const confirms = [attempt.confirm(14, '', options)];
    if (doubleTap) confirms.push(new Promise(resolve => setTimeout_(() => resolve(attempt.confirm(14, '', options)), 80)));
    let payment;
    try { payment = (await Promise.all(confirms))[0]; } catch (error) { errors.push(error.code || error.message); screen = 'erro'; return; }
    screen = 'aguardando';
    const identity = {paymentId: payment.id, operationId: payment.operationId, clientId: CLIENT};
    const check = async () => {
      try {
        const result = await ctx.ReceiptMessages.confirm(identity, {onStage: stage => { if (stages.at(-1) !== stage) stages.push(stage); }});
        if (result.confirmed) { screen = 'confirmado'; confirmedAt ??= now; return true; }
        if (result.status === 'saved_locally') screen = 'registrado neste aparelho';
        else if (result.status === 'requires_review') screen = 'requer revisão';
      } catch (error) { errors.push(error.code); }
      return false;
    };
    if (!await check()) {
      // receipt-message-ui: one late, matching sync transition reads again.
      let late = false;
      ctx.ReceiptMessages.observeConfirmation(identity, () => { if (!late) { late = true; check(); } });
    }
  }, typing);
  while (now < tapAt + horizonMs) {
    await settle();
    timers.sort((a, b) => a.at - b.at || a.id - b.id);
    const t = timers.shift();
    if (!t || t.at > tapAt + horizonMs) break;
    now = t.at; t.fn();
  }
  await settle();
  const afterTap = calls.filter((c, i) => i >= tapCalls);
  const commitIndex = afterTap.findIndex(c => c.kind === 'commit');
  const beforeCommit = commitIndex < 0 ? afterTap : afterTap.slice(0, commitIndex);
  const count = list => list.reduce((acc, c) => (acc[c.kind] = (acc[c.kind] || 0) + 1, acc), {});
  const rel = at => at == null ? null : Math.round(at - tapAt);
  const firstCommit = calls.find(c => c.kind === 'commit');
  return {name, openMs, openCalls, tapToRecorded: rel(timeline.recorded), tapToCommitSent: rel(firstCommit?.start),
    tapToServerApplied: rel([...applied.values()][0]?.at), tapToConfirmedOnScreen: rel(confirmedAt), screen,
    callsAfterTap: afterTap.length, callsBeforeCommit: beforeCommit.length, byKind: count(afterTap),
    paymentsApplied: applied.size, commitBodiesApplied: commitBodies, serverRejected, manualReview: queue.filter(i => i.status === 'manual_review').length, localPayments: data.pagamentos.length, stages, errors};
}

async function run() {
  const list = [
    {name: 'Internet rápida', profile: 'rapida'},
    {name: 'Internet lenta (1,5 s ida e volta)', profile: 'lenta'},
    {name: 'Resposta do commit perdida', profile: 'rapida', lostCommitResponse: true},
    {name: 'Clique duplo', profile: 'lenta', doubleTap: true},
    {name: 'Queda e reconexão (8 s)', profile: 'rapida', offlineAfterRecordMs: 8000},
    {name: 'Sincronização em andamento', profile: 'rapida', busyPullAtTap: true},
    {name: 'Digitação demorada (20 s, internet lenta)', profile: 'lenta', typingMs: 20000},
    {name: 'Saldo mudou em outro aparelho após abrir', profile: 'rapida', routeChangedAfterOpen: true},
  ];
  const results = [];
  for (const item of list) results.push(await scenario(item));
  // Unstable link: jitter 150–1500 ms per leg, 15% of the calls after the tap fail; 15 seeds.
  const runs = [];
  for (let seed = 1; seed <= 15; seed++) runs.push(await scenario({name: 'Internet instável', profile: 'lenta', unstable: true, seed}));
  const pick = key => runs.map(r => r[key]).filter(Number.isFinite).sort((a, b) => a - b);
  const median = list => list.length ? list[Math.floor(list.length / 2)] : null;
  results.push({name: 'Internet instável (15 sementes)', tapToServerAppliedMedian: median(pick('tapToServerApplied')), tapToServerAppliedMax: pick('tapToServerApplied').at(-1) ?? null,
    tapToConfirmedMedian: median(pick('tapToConfirmedOnScreen')), tapToConfirmedMax: pick('tapToConfirmedOnScreen').at(-1) ?? null,
    confirmedRuns: runs.filter(r => r.screen === 'confirmado').length, tapErrorRuns: runs.filter(r => r.screen === 'erro').length,
    manualReviewRuns: runs.filter(r => r.manualReview > 0).length,
    callsAfterTapMedian: median(pick('callsAfterTap')), maxPaymentsApplied: Math.max(...runs.map(r => r.paymentsApplied)),
    maxLocalPayments: Math.max(...runs.map(r => r.localPayments)), screens: [...new Set(runs.map(r => r.screen))]});
  return results;
}
module.exports = {scenario, run};
if (require.main === module) run().then(results => {
  if (process.argv.includes('--json')) return console.log(JSON.stringify(results, null, 1));
  for (const r of results) console.log(JSON.stringify(r));
}).catch(error => { console.error(error); process.exitCode = 1; });
