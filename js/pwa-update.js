window.PwaUpdate = (() => {
  'use strict';

  const guidance = 'Há uma atualização da VECONI. Conclua a operação e salve o rascunho antes de continuar. As operações pendentes serão mantidas.';
  const otherWindows = 'Conclua vendas e pagamentos, salve os rascunhos e feche as outras janelas da VECONI antes de atualizar.';
  const versionPattern = /^\d+(?:\.\d+){0,2}$/;
  const modes = new Set(['optional', 'automatic', 'required']);
  let policy = {};
  let state = 'unknown';
  let registration, registrationTask, controller, availableWorker, offered;
  let activation, automaticActivation, reloadTask, autoTimer, reloadReady = false, lastInteraction = 0;
  const document = window.document;
  const browser = window.navigator || (typeof navigator === 'object' ? navigator : null);
  const respond = (ok, message) => ({ok, message});
  const scope = () => window.TeamAccess?.captureSession?.();

  function refreshState() {
    const next = reloadReady ? 'reload_ready'
      : activation ? 'preparing'
      : availableWorker || policy.status === 'available' ? 'available'
      : controller ? 'current' : 'unknown';
    if (next === state) return;
    state = next;
    if (typeof window.CustomEvent === 'function')
      window.dispatchEvent(new window.CustomEvent('veconi-pwa-update-state', {detail: {state}}));
  }

  function blocked(automatic) {
    if (document?.visibilityState === 'hidden') return 'Abra a janela ativa da VECONI para atualizar.';
    if (browser?.onLine === false) return 'Conecte-se para preparar a atualização.';
    if (window.WorkspaceRuntime?.isBlocked?.() || window.FirebaseSession?.user && window.DB?.businessCache?.ready?.() === false)
      return 'Aguarde a recuperação dos dados locais antes de atualizar.';
    const checkout = window.Checkout?.state?.();
    if (checkout?.finishing || checkout?.activeOperationId || checkout?.items || window.PriorSales?.active?.() ||
        window.ExchangeCreditCheckout?.hasPending?.())
      return 'Conclua ou feche a venda em andamento antes de atualizar.';
    const terminal = window.TerminalPayments;
    const payment = terminal?.getCurrent?.();
    if (terminal?.updateSafetyBusy?.() || payment && (terminal.ACTIVE_STATUSES?.has?.(payment.status) || payment.status === 'approved'))
      return 'Conclua ou confira o pagamento em andamento antes de atualizar.';
    const sync = window.SyncFirebaseState;
    if (window.SyncFirebase?.updateSafetyBusy?.() || sync?.processing || sync?.preparing || sync?.status === 'syncing')
      return 'Aguarde a operação em processamento na Sincronização.';
    const field = document?.activeElement;
    if (document?.getElementById('modal')?.childElementCount ||
        document?.querySelector('#pos-summary.mobile-open, dialog[open], .sale-sheet-open') ||
        field?.matches?.('input, textarea, select, [contenteditable="true"]'))
      return 'Salve ou feche o formulário em uso antes de atualizar.';
    if (automatic && (window.Router?.atual?.() !== 'inicio' || !window.FirebaseSession?.user ||
        Date.now() - lastInteraction < 1000 || !window.DB?.businessCache?.ready?.() || !window.SyncFirebase?.isReady?.()))
      return 'A atualização automática aguarda a tela Início sem operações em andamento.';
    return '';
  }

  function requestWorker(worker, data) {
    if (!worker || typeof window.MessageChannel !== 'function') return Promise.resolve(null);
    return new Promise(resolve => {
      const channel = new window.MessageChannel();
      const finish = value => {
        window.clearTimeout(timer);
        channel.port1.close();
        resolve(value);
      };
      const timer = window.setTimeout(() => finish(null), 3000);
      channel.port1.onmessage = event => finish(event.data);
      try { worker.postMessage(data, [channel.port2]); }
      catch (_) { finish(null); }
    });
  }

  // "required" uses the same safe-point automation as "automatic": it never
  // interrupts a sale, payment, draft or sync, it only stops waiting for a prompt.
  const automaticMode = () => policy.mode === 'automatic' || policy.mode === 'required';

  function automaticTarget(version) {
    return automaticMode() && policy.status === 'available' &&
      policy.targetVersion === version && version !== window.AdiFestaBuild?.appVersion;
  }

  async function offer(worker, {automatic = false} = {}) {
    if (!worker || activation || reloadReady) return respond(false, 'A atualização ainda não está pronta.');
    const reason = blocked(automatic);
    if (reason) return respond(false, reason);
    const startScope = scope();
    const ticket = {};
    activation = ticket;
    refreshState();
    try {
      const identity = await requestWorker(worker, 'GET_VERSION');
      if (!identity?.cache || !versionPattern.test(identity.appVersion || ''))
        return respond(false, 'Não foi possível confirmar a versão da atualização.');
      if (automatic && !automaticTarget(identity.appVersion))
        return respond(false, 'A versão instalada pelo navegador difere da atualização automática programada.');
      const reasonBeforePrompt = blocked(automatic);
      if (reasonBeforePrompt || startScope !== scope())
        return respond(false, reasonBeforePrompt || 'A sessão mudou. Confira a janela atual antes de atualizar.');
      if (!automatic && !window.confirm(guidance + ' Preparar atualização agora?'))
        return respond(false, 'Atualização adiada.');
      const check = await requestWorker(worker, 'CHECK_UPDATE_WINDOW');
      if (!check?.allowed) return respond(false, otherWindows);
      if (typeof window.DB?.flush !== 'function')
        return respond(false, 'O armazenamento local ainda não está pronto para salvar os dados.');
      await window.DB.flush();
      const reasonAfterFlush = blocked(automatic);
      if (reasonAfterFlush || startScope !== scope() || worker.state === 'redundant' ||
          window.DB.businessCache?.pending?.() || automatic && !automaticTarget(identity.appVersion))
        return respond(false, reasonAfterFlush || 'A sessão, os dados ou a atualização mudaram. Confira antes de tentar novamente.');
      if (automatic) automaticActivation = {identity, scope: startScope};
      const result = await requestWorker(worker, {type: 'ACTIVATE_UPDATE', cache: identity.cache});
      if (!result?.allowed) {
        automaticActivation = null;
        return respond(false, otherWindows);
      }
      return respond(true, 'Atualização preparada.');
    } catch (_) {
      automaticActivation = null;
      const message = 'Não foi possível confirmar a gravação local. Mantenha esta aba aberta e confira as operações antes de atualizar.';
      if (!automatic) window.alert(message);
      return respond(false, message);
    } finally {
      if (activation === ticket) activation = null;
      refreshState();
    }
  }

  async function performReload({automatic}) {
    const reason = blocked(automatic);
    if (reason) return respond(false, reason);
    if (!reloadReady || !controller) return respond(false, 'A atualização ainda está sendo preparada.');
    const next = controller;
    const startScope = scope();
    if (!automatic && !window.confirm('A atualização está pronta. Recarregar agora mantendo as operações pendentes?'))
      return respond(false, 'Atualização adiada.');
    try {
      const check = await requestWorker(next, 'CHECK_UPDATE_WINDOW');
      if (!check?.allowed) return respond(false, otherWindows);
      if (typeof window.DB?.flush !== 'function')
        return respond(false, 'O armazenamento local ainda não está pronto para salvar os dados.');
      await window.DB.flush();
      const confirmation = await requestWorker(next, 'CHECK_UPDATE_WINDOW');
      if (!confirmation?.allowed) return respond(false, otherWindows);
      const reasonAfterFlush = blocked(automatic);
      if (reasonAfterFlush || startScope !== scope() || next !== controller || window.DB.businessCache?.pending?.() ||
          automatic && (!automaticActivation || !automaticTarget(automaticActivation.identity.appVersion)))
        return respond(false, reasonAfterFlush || 'A sessão, os dados ou a atualização mudaram. Confira antes de recarregar.');
      window.location.reload();
      return respond(true, 'Recarregando com os registros locais preservados.');
    } catch (_) {
      const message = 'A gravação local precisa de revisão. Mantenha esta aba aberta.';
      if (!automatic) window.alert(message);
      return respond(false, message);
    }
  }

  function reload(options = {}) {
    if (!reloadTask) reloadTask = performReload(options).finally(() => { reloadTask = null; });
    return reloadTask;
  }

  function scheduleAutomatic() {
    if (!automaticMode() || policy.status !== 'available' || autoTimer) return;
    if (!availableWorker && !(reloadReady && automaticActivation)) return;
    autoTimer = window.setTimeout(async () => {
      autoTimer = null;
      if (!automaticMode() || policy.status !== 'available') return;
      if (reloadReady && automaticActivation) await reload({automatic: true});
      else if (availableWorker && !activation) await offer(availableWorker, {automatic: true});
    }, 1200);
  }

  async function requestUpdate() {
    if (reloadReady) return reload();
    const worker = registration?.waiting || availableWorker;
    if (worker) return offer(worker);
    try { await registration?.update?.(); }
    catch (_) { return respond(false, 'Não foi possível verificar a atualização. Confira a conexão.'); }
    return respond(false, 'A atualização ainda não está pronta. Aguarde e tente novamente.');
  }

  function setPolicy(update = {}) {
    // An operation whose minimum version is past its deadline makes the update mandatory.
    const operationRequired = update?.operations?.item_discount?.status === 'required';
    policy = {
      mode: operationRequired ? 'required' : modes.has(update?.mode) ? update.mode : 'optional',
      status: ['unknown', 'current', 'available'].includes(update?.status) ? update.status : 'unknown',
      targetVersion: typeof update?.targetVersion === 'string' && versionPattern.test(update.targetVersion) ? update.targetVersion : '',
    };
    if (policy.status === 'available' && (!policy.targetVersion || policy.targetVersion === window.AdiFestaBuild?.appVersion))
      policy.status = 'unknown';
    refreshState();
    scheduleAutomatic();
  }

  function consider(worker) {
    if (!registration?.active || !worker || worker.state !== 'installed' || worker === offered) return;
    offered = worker;
    availableWorker = worker;
    worker.addEventListener?.('statechange', () => {
      if (availableWorker === worker && worker.state === 'redundant') {
        availableWorker = null;
        refreshState();
      }
    });
    refreshState();
    if (automaticMode()) scheduleAutomatic();
    else void offer(worker);
  }

  function register() {
    const serviceWorker = browser?.serviceWorker;
    if (!serviceWorker) return Promise.resolve();
    if (registrationTask) return registrationTask;
    controller = serviceWorker.controller;
    refreshState();
    serviceWorker.addEventListener('controllerchange', () => {
      const next = serviceWorker.controller;
      if (!next || next === controller) return;
      const replaced = Boolean(controller);
      controller = next;
      if (replaced) {
        availableWorker = null;
        reloadReady = true;
        const approved = automaticActivation;
        if (approved) {
          void requestWorker(next, 'GET_VERSION').then(identity => {
            if (next !== controller) return;
            if (approved.scope !== scope() || identity?.cache !== approved.identity.cache ||
                identity?.appVersion !== approved.identity.appVersion) {
              automaticActivation = null;
              return;
            }
            scheduleAutomatic();
          });
        } else void reload();
      }
      refreshState();
    });
    const onSafePoint = () => scheduleAutomatic();
    for (const name of ['online', 'hashchange', 'focus', 'firebase-auth-ready', 'firebase-sync-status'])
      window.addEventListener?.(name, onSafePoint);
    document?.addEventListener('visibilitychange', onSafePoint);
    for (const name of ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove'])
      document?.addEventListener(name, () => { lastInteraction = Date.now(); }, {passive: true, capture: true});
    registrationTask = serviceWorker.register('./service-worker.js').then(result => {
      registration = result;
      const watch = () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => consider(worker));
        consider(worker);
      };
      registration.addEventListener('updatefound', watch);
      consider(registration.waiting);
      watch();
    });
    return registrationTask;
  }

  return Object.freeze({offer, reload, register, setPolicy, getState: () => state,
    getMode: () => policy.mode || 'optional', requestUpdate});
})();
