(() => {
  "use strict";

  const interval = 30 * 60_000;
  const retryInterval = 5 * 60_000;
  // A new version, update state or capability is reported within a minute instead of waiting
  // for the regular interval; the server keeps its own floor per installation.
  const changeInterval = 60_000;
  const minimumDelay = 15_000;
  let lastKey = "", lastSent = "", lastReport = 0, nextReport = interval, timer, pending;
  let lastPolicy = null, discountStatus = null, discountCheck = 0;

  function origin() {
    try {
      const scope = window.WorkspaceRuntime?.capture?.();
      return scope?.uid && scope.uid === window.FirebaseSession?.user?.uid ? scope : null;
    } catch { return null; }
  }

  function installationId() {
    try {
      return window.SyncFirebase?.getInstallationId?.() || "";
    } catch { return ""; }
  }

  function deviceType() {
    if (!matchMedia("(pointer: coarse)").matches) return "desktop";
    return matchMedia("(max-width: 767px)").matches ? "mobile" : "tablet";
  }

  function canAdmin() {
    const scope = origin(), context = window.BusinessContext?.get?.();
    const business = context?.business;
    return Boolean(scope && business?.id === "adi-festa" &&
      business.ownerId === scope.uid && context.userProfile?.role === "owner" &&
      business.subscription?.planId === "internal" &&
      ["active", "internal"].includes(business.subscription?.status));
  }

  function notify() {
    dispatchEvent(new Event("veconi-device-management-changed"));
  }

  async function report() {
    if (pending || document.hidden || !navigator.onLine || typeof window.FirebaseCallable !== "function") return;
    const scope = origin();
    if (!scope) return;
    const key = JSON.stringify([scope.businessId,scope.workspaceGeneration,scope.uid]);
    const elapsed = Date.now() - lastReport, changed = signature() !== lastSent;
    if (lastKey === key && elapsed < nextReport && (!changed || elapsed < changeInterval)) {
      schedule((changed ? Math.min(nextReport, changeInterval) : nextReport) - elapsed);
      return;
    }
    const installation = installationId(), appVersion = window.AdiFestaBuild?.appVersion;
    if (!installation || !appVersion) return;
    lastReport = Date.now();
    lastKey = key;
    lastSent = signature();
    nextReport = retryInterval;
    const payload = {
      businessId:scope.businessId, workspaceGeneration:scope.workspaceGeneration, installationId:installation,
      deviceType:deviceType(), appVersion, updateState:window.PwaUpdate?.getState?.() || "unknown",
      capabilities:{device_management:true,item_discount:window.AdiFestaBuild?.itemDiscountCreationEnabled === true},
    };
    const check = ++discountCheck;
    const send = Promise.resolve().then(() => {
      if (origin() !== scope) return null;
      return window.FirebaseCallable("reportDeviceVersion", payload);
    });
    pending = send;
    try {
      const data = (await send)?.data;
      if (origin() !== scope || data?.businessId !== scope.businessId || data.workspaceGeneration !== scope.workspaceGeneration) return;
      nextReport = Math.max(minimumDelay, Number(data.nextReportMs) || interval);
      lastPolicy = data.update || null;
      if (check === discountCheck && typeof data.itemDiscountCreationEnabled === "boolean")
        discountStatus = {scope, reason:data.itemDiscountAvailabilityReason || ""};
      window.PwaUpdate?.setPolicy?.(lastPolicy);
      notify();
    } catch {
      // Telemetria não participa da inicialização, da fila ou da autoridade financeira.
    } finally {
      if (pending === send) pending = null;
      schedule(origin() === scope ? nextReport : 2000);
    }
  }

  function signature() {
    return JSON.stringify([window.AdiFestaBuild?.appVersion || "", window.PwaUpdate?.getState?.() || "unknown",
      window.AdiFestaBuild?.itemDiscountCreationEnabled === true]);
  }

  function schedule(delay = 2000) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void report(); }, delay);
  }

  addEventListener("firebase-auth-ready", () => schedule());
  addEventListener("online", () => schedule());
  addEventListener("veconi-pwa-update-state", () => schedule());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) schedule(); });
  addEventListener("firebase-session-cleared", () => {
    if (timer) clearTimeout(timer);
    timer = null;
    lastKey = lastSent = "";
    lastPolicy = discountStatus = null;
    discountCheck++;
    window.PwaUpdate?.setPolicy?.(null);
    notify();
  });

  const discountReasons = {
    feature_disabled:"Desconto por produto pausado pela administração.",
    outside_selected_scope:"Desconto por produto ainda não liberado para esta empresa.",
    company_unverified:"A compatibilidade dos aparelhos desta empresa ainda precisa ser confirmada.",
    compatibility_unconfirmed:"Esta versão ainda não confirmou suporte ao desconto por produto.",
    server_scope_required:"Desconto por produto ainda não liberado para esta empresa.",
    update_required:"Atualize a VECONI antes de criar descontos por produto.",
    permission_denied:"O desconto por produto requer acesso à venda.",
    policy_unavailable:"Não foi possível confirmar a política de desconto por produto.",
  };

  // Configurações mostram só a versão e a atualização deste aparelho. A administração dos
  // demais aparelhos fica na página Desenvolvedor > Dispositivos e versões (master).
  function settingsMarkup() {
    return `<div class="settings-app-update" data-device-settings aria-live="polite">
      <span class="settings-row-icon" aria-hidden="true"><i data-lucide="smartphone"></i></span>
      <span class="settings-row-copy"><b data-device-update-title>Versão em uso</b><small data-device-update-state></small>
        <small class="settings-app-update-reason" data-device-feature-reason hidden></small></span>
      <button class="btn btn-primary" type="button" data-device-update-button hidden><i data-lucide="download"></i> Atualizar</button></div>`;
  }

  const localStates = {
    current: "Aplicativo atualizado neste aparelho.",
    preparing: "Preparando a atualização…",
    updating: "Atualizando…",
    waiting: "A atualização será aplicada na tela Início, sem venda ou pagamento em andamento.",
    deferred: "A atualização será aplicada na tela Início, sem venda ou pagamento em andamento.",
  };

  function paintSettings() {
    const root = document.querySelector("[data-device-settings]");
    if (!root) return;
    const state = window.PwaUpdate?.getState?.();
    const ready = ["available","reload_ready"].includes(state);
    const discountUpdate = lastPolicy?.operations?.item_discount;
    const required = window.PwaUpdate?.getMode?.() === "required" && lastPolicy?.status === "available";
    root.querySelector("[data-device-update-state]").textContent = discountUpdate?.status === "required"
      ? "Atualização necessária para criar descontos por produto. Ela será aplicada na tela Início, sem venda ou pagamento em andamento."
      : required ? "Atualização obrigatória. Ela será aplicada na tela Início, sem venda ou pagamento em andamento."
      : discountUpdate?.status === "grace" && discountUpdate.deadlineAt
        ? "Atualize para manter o desconto por produto após " + new Date(discountUpdate.deadlineAt).toLocaleDateString("pt-BR") + "."
      : ready ? "Há uma nova versão disponível." : localStates[state] || "Versão instalada neste aparelho.";
    root.querySelector("[data-device-update-title]").textContent = "Versão em uso: " + (window.AdiFestaBuild?.appVersion || "desconhecida");
    root.querySelector("[data-device-update-button]").hidden = !ready;
    const reason = root.querySelector("[data-device-feature-reason]");
    const latestReason = discountStatus?.scope === origin() ? discountStatus.reason : "";
    reason.textContent = discountReasons[latestReason] || "";
    reason.hidden = !reason.textContent;
  }

  function bindSettings() {
    const root = document.querySelector("[data-device-settings]");
    if (!root) return;
    paintSettings();
    root.querySelector("[data-device-update-button]")?.addEventListener("click", async () => {
      const result = await window.PwaUpdate?.requestUpdate?.();
      if (result?.message) window.Utils?.toast?.(result.message,!result.ok);
    });
  }

  addEventListener("veconi-device-management-changed",paintSettings);
  addEventListener("veconi-pwa-update-state",paintSettings);

  window.DeviceManagement = Object.freeze({
    canAdmin,
    settingsMarkup, bindSettings,
    setDiscountReason(reason) {
      const scope = origin();
      discountCheck++;
      if (discountStatus?.scope === scope && discountStatus.reason === reason) return;
      discountStatus = {scope, reason:reason || ""};
      notify();
    },
  });
})();
