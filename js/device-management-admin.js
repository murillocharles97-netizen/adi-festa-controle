(() => {
  "use strict";

  const PAGE_SIZE = 25;
  const VERSION = /^\d{3}(?:\.(?:0|[1-9]\d{0,5})){0,2}$/;
  const statuses = {
    updated: "Atualizadas", outdated: "Desatualizadas", unknown: "Desconhecidas", inactive: "Inativas",
  };
  const deviceTypes = { mobile: "Celular", tablet: "Tablet", desktop: "Computador", unknown: "Tipo desconhecido" };
  const updateStates = {
    current: "Em dia", available: "Disponível", preparing: "Em preparação", reload_ready: "Pronta para recarregar",
    waiting: "Aguardando", deferred: "Adiada", required: "Obrigatória", updating: "Em andamento", unknown: "Desconhecida",
  };
  const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const select = (state, query) => state.dialog.querySelector(query);
  const storagePage = () => ({ rows: [], loaded: false, cursor: null, busy: false });
  const canAdmin = () => window.DeviceManagement?.canAdmin?.() === true;
  let active;

  function close(state, restoreFocus = true) {
    if (active !== state) return;
    active = null;
    state.dialog.parentElement?.remove();
    if (restoreFocus && state.trigger?.isConnected) state.trigger.focus();
  }

  function current(state) {
    if (active !== state || !state.dialog.isConnected) return false;
    if (canAdmin() && state.uid === window.FirebaseSession?.user?.uid) return true;
    close(state, false);
    return false;
  }

  async function request(state, action, payload = {}) {
    if (!current(state)) throw Error("permission-denied");
    if (typeof window.FirebaseCallable !== "function") throw Error("unavailable");
    const response = await window.FirebaseCallable("manageDeviceVersions", { action, ...payload });
    return response?.data ?? response;
  }

  function explain(error, fallback) {
    const code = String(error?.code || error?.message || "").split("/").pop();
    if (code === "aborted") return "Os dados mudaram em outra sessão. Atualize o painel e confira antes de tentar novamente.";
    if (["permission-denied", "unauthenticated"].includes(code)) return "Sua sessão não tem acesso à administração da plataforma.";
    if (code === "invalid-argument") return "Confira os campos e os escopos da política.";
    return fallback;
  }

  function statusOf(row) {
    return Object.hasOwn(statuses, row.status) ? row.status : "unknown";
  }

  function displayDate(value) {
    const date = new Date(value);
    return value && Number.isFinite(date.getTime()) ? dateTime.format(date) : "Desconhecido";
  }

  function localDateTime(value) {
    const date = new Date(value);
    return value && Number.isFinite(date.getTime())
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";
  }

  function patchCompanies(state) {
    const page = state.companies;
    for (const key of ["company", "scope-company"]) {
      const field = select(state, `[data-device-${key}]`);
      const value = key === "company" ? state.companyId : field.value;
      const rows = key === "scope-company" ? page.rows.filter(company => company.active) : page.rows;
      field.innerHTML = '<option value="">Selecione uma empresa</option>' + rows.map(company =>
        `<option value="${esc(company.businessId)}">${esc(company.name || company.businessId)}${company.active ? "" : " (inativa)"}${key === "scope-company" ? ` · geração ${esc(company.workspaceGeneration)}` : ""}</option>`,
      ).join("");
      field.value = value;
      field.disabled = !rows.length || (key === "scope-company" && state.saving);
    }
    for (const button of state.dialog.querySelectorAll("[data-device-more-companies]")) {
      button.hidden = !page.cursor && page.loaded;
      button.disabled = page.busy || (button.closest("form") && state.saving);
      button.textContent = page.busy ? "Carregando…" : page.loaded ? "Mais empresas" : "Carregar empresas";
    }
    if (state.revision !== null) patchScopes(state);
  }

  function mergeRows(existing, incoming, identify) {
    return [...new Map([...existing, ...incoming].map(row => [identify(row), row])).values()];
  }

  async function loadCompanies(state) {
    const page = state.companies;
    if (page.busy || (page.loaded && !page.cursor)) return;
    page.busy = true;
    patchCompanies(state);
    const feedback = select(state, "[data-device-companies-feedback]");
    feedback.textContent = "";
    try {
      const result = await request(state, "companies", { limit: PAGE_SIZE, ...(page.cursor && { cursor: page.cursor }) });
      if (!current(state)) return;
      page.rows = mergeRows(page.rows, result.companies, company => company.businessId);
      page.cursor = result.nextCursor || null;
      page.loaded = true;
      feedback.textContent = page.rows.length ? "" : "Nenhuma empresa disponível.";
    } catch (error) {
      if (current(state)) feedback.textContent = explain(error, "Não foi possível consultar as empresas. Tente novamente.");
    } finally {
      page.busy = false;
      if (current(state)) patchCompanies(state);
    }
  }

  function patchInstallations(state) {
    const page = state.installations, coverage = select(state, "[data-device-coverage]");
    const button = select(state, "[data-device-more-installations]");
    button.hidden = !state.companyId || (page.loaded && !page.cursor);
    button.disabled = page.busy;
    button.textContent = page.busy ? "Carregando…" : page.loaded ? "Mais instalações" : "Carregar instalações";
    coverage.hidden = !page.loaded;
    const list = select(state, "[data-device-list]");
    list.setAttribute("aria-busy", String(page.busy));
    if (!page.loaded) {
      list.textContent = state.companyId ? "" : "Selecione uma empresa para consultar suas instalações.";
      return;
    }
    const counts = { updated: 0, outdated: 0, unknown: 0, inactive: 0 };
    for (const row of page.rows) counts[statusOf(row)]++;
    const summary = `${page.rows.length} ${page.rows.length === 1 ? "instalação observada" : "instalações observadas"}`;
    coverage.innerHTML = `<p><strong>${summary}</strong>${page.cursor ? ' <span class="device-admin-partial">Cobertura parcial</span>' : ""}</p>
      <dl class="device-admin-metrics">${Object.entries(statuses).map(([key, label]) =>
        `<div><dt>${label}</dt><dd>${counts[key]}</dd></div>`).join("")}</dl>
      <p class="device-admin-muted">A contagem inclui os sinais recebidos. Aparelhos sem registro não entram na lista.</p>`;
    list.innerHTML = page.rows.length ? `<ul>${page.rows.map(row => {
      const status = statusOf(row), identifier = String(row.installationId || "").slice(-8);
      const version = row.appVersion || "Desconhecida";
      const deviceType = Object.hasOwn(deviceTypes, row.deviceType) ? deviceTypes[row.deviceType] : deviceTypes.unknown;
      const updateState = Object.hasOwn(updateStates, row.updateState) ? updateStates[row.updateState] : updateStates.unknown;
      const features = row.capabilities || {};
      const flag = value => value === true ? "Sim" : value === false ? "Não" : "Desconhecido";
      return `<li><div class="device-admin-record-title"><strong>${deviceType}</strong>
        <span class="device-admin-device-state" data-status="${status}">${{
          updated: "Atualizada", outdated: "Desatualizada", unknown: "Desconhecida", inactive: "Inativa",
        }[status]}</span></div>
        <span class="device-admin-muted">${identifier ? `Instalação …${esc(identifier)}` : "Identificador desconhecido"}</span>
        <dl class="device-admin-record-meta"><div><dt>Versão</dt><dd>${esc(version)}</dd></div>
          <div><dt>Situação da atualização</dt><dd>${updateState}</dd></div>
          <div><dt>Último sinal</dt><dd>${displayDate(row.lastSeenAt)}</dd></div>
          <div><dt>Desconto por produto</dt><dd>${flag(features.item_discount)}</dd></div></dl></li>`;
    }).join("")}</ul>` : "Nenhuma instalação registrada nesta empresa.";
  }

  async function loadInstallations(state) {
    const page = state.installations, businessId = state.companyId;
    if (!businessId || page.busy || (page.loaded && !page.cursor)) return;
    page.busy = true;
    patchInstallations(state);
    const feedback = select(state, "[data-device-list-feedback]");
    feedback.textContent = "";
    try {
      const result = await request(state, "installations", {
        businessId, limit: PAGE_SIZE, ...(page.cursor && { cursor: page.cursor }),
      });
      if (!current(state) || state.installations !== page) return;
      if (page.loaded && Number.isSafeInteger(result.workspaceGeneration) &&
          Number.isSafeInteger(page.generation) && page.generation !== result.workspaceGeneration) {
        state.installations = storagePage();
        patchInstallations(state);
        feedback.textContent = "A geração da empresa mudou. Carregue as instalações novamente.";
        return;
      }
      page.generation = result.workspaceGeneration;
      page.rows = mergeRows(page.rows, result.installations, row => JSON.stringify([row.installationId, row.uid]));
      page.cursor = result.nextCursor || null;
      page.loaded = true;
    } catch (error) {
      if (current(state) && state.installations === page)
        feedback.textContent = explain(error, "Não foi possível consultar as instalações. Tente novamente.");
    } finally {
      page.busy = false;
      if (current(state) && state.installations === page) patchInstallations(state);
    }
  }

  function selectCompany(state, businessId) {
    state.companyId = businessId;
    state.installations = storagePage();
    select(state, "[data-device-list-feedback]").textContent = "";
    patchInstallations(state);
    if (businessId) void loadInstallations(state);
  }

  function patchScopes(state) {
    const form = select(state, "form");
    const container = select(state, "[data-device-scopes]");
    container.hidden = !["pilot", "selected"].includes(form.elements.itemDiscountMode.value);
    const picker = select(state, "[data-device-scope-company]");
    const company = state.companies.rows.find(row => row.businessId === picker.value);
    select(state, "[data-device-add-scope]").disabled = state.saving || !company?.active ||
      !Number.isSafeInteger(company.workspaceGeneration) || company.workspaceGeneration < 0 ||
      state.scopes.has(`${company.businessId}:${company.workspaceGeneration}`);
    const list = select(state, "[data-device-scope-list]");
    list.innerHTML = state.scopes.size ? [...state.scopes].map(scope => {
      const [id, generation] = scope.split(":");
      const listed = state.companies.rows.find(row => row.businessId === id);
      const changed = listed && (!listed.active || listed.workspaceGeneration !== Number(generation));
      const name = listed?.name || id;
      return `<li><span><strong>${esc(name)}</strong> <span class="device-admin-muted">Geração ${esc(generation)}</span>
        ${changed ? '<small class="device-admin-partial">Escopo não vigente</small>' : ""}</span>
        <button type="button" class="device-admin-button" data-device-remove-scope="${esc(scope)}" aria-label="Remover ${esc(name)} da geração ${esc(generation)}"${state.saving ? " disabled" : ""}>Remover</button></li>`;
    }).join("") : "<li>Nenhum escopo selecionado.</li>";
  }

  function fillPolicy(state, result) {
    if (!result?.policy || !Number.isSafeInteger(result.revision) || result.revision < 0)
      throw Error("unavailable");
    const { policy, revision } = result;
    const form = select(state, "form"), operation = policy.operations?.item_discount;
    state.revision = revision;
    state.originalDeadline = operation?.deadlineAt || null;
    state.scopes = new Set(policy.itemDiscount?.scopes || []);
    form.elements.targetVersion.value = policy.targetVersion || "";
    form.elements.updateMode.value = policy.updateMode || "optional";
    form.elements.minVersion.value = operation?.minVersion || "";
    form.elements.deadlineAt.value = localDateTime(state.originalDeadline);
    form.elements.itemDiscountMode.value = policy.itemDiscount?.mode || "inherit";
    form.hidden = false;
    select(state, "[data-device-revision]").textContent = `Revisão ${revision}`;
    patchScopes(state);
  }

  async function loadPolicy(state) {
    if (state.policyBusy || state.saving) return;
    const feedback = select(state, "[data-device-policy-feedback]");
    const button = select(state, "[data-device-reload-policy]");
    const box = select(state, "fieldset.device-admin-form-fields");
    state.policyBusy = true;
    button.disabled = box.disabled = true;
    feedback.textContent = "Carregando política…";
    try {
      const result = await request(state, "policy_get");
      if (!current(state)) return;
      fillPolicy(state, result);
      feedback.textContent = "";
    } catch (error) {
      if (current(state)) feedback.textContent = explain(error, "Não foi possível carregar a política. Tente novamente.");
    } finally {
      state.policyBusy = false;
      if (current(state)) {
        button.disabled = box.disabled = false;
        select(state, "[data-device-save]").disabled = state.revision === null;
      }
    }
  }

  function readPolicy(state) {
    const fields = select(state, "form").elements;
    const targetVersion = fields.targetVersion.value.trim(), minVersion = fields.minVersion.value.trim();
    const local = fields.deadlineAt.value;
    if ([targetVersion, minVersion].some(version => version && !VERSION.test(version)))
      throw Error("Informe uma versão como 242.17.");
    if (local && !minVersion) throw Error("Informe a versão mínima para definir um prazo.");
    const operations = {};
    if (minVersion) {
      const deadlineAt = !local ? null : local === localDateTime(state.originalDeadline)
        ? state.originalDeadline : new Date(local).toISOString();
      operations.item_discount = { minVersion, deadlineAt };
    }
    return {
      targetVersion: targetVersion || null,
      updateMode: fields.updateMode.value,
      operations,
      itemDiscount: { mode: fields.itemDiscountMode.value, scopes: [...state.scopes] },
    };
  }

  async function savePolicy(state) {
    if (state.saving || state.policyBusy || state.revision === null) return;
    const feedback = select(state, "[data-device-policy-feedback]");
    let policy;
    try { policy = readPolicy(state); }
    catch (error) { feedback.textContent = error.message; return; }
    const box = select(state, "fieldset.device-admin-form-fields");
    const reload = select(state, "[data-device-reload-policy]");
    state.saving = true;
    box.disabled = reload.disabled = true;
    feedback.textContent = "Salvando política…";
    try {
      const result = await request(state, "policy_save", { policy, expectedRevision: state.revision });
      if (!current(state)) return;
      fillPolicy(state, result);
      feedback.textContent = "Política atualizada.";
      if (state.companyId) selectCompany(state, state.companyId);
    } catch (error) {
      if (current(state)) feedback.textContent = explain(error, "Não foi possível salvar a política. Suas alterações continuam no formulário.");
    } finally {
      state.saving = false;
      if (current(state)) {
        box.disabled = reload.disabled = false;
        patchCompanies(state);
      }
    }
  }

  function showTab(state, name, focus = false) {
    for (const tab of state.dialog.querySelectorAll("[data-device-tab]")) {
      const selected = tab.dataset.deviceTab === name;
      tab.tabIndex = selected ? 0 : -1;
      tab.setAttribute("aria-selected", String(selected));
      select(state, `[data-device-panel="${tab.dataset.deviceTab}"]`).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    if (name === "policy" && state.revision === null) void loadPolicy(state);
  }

  function open(trigger) {
    if (!canAdmin()) return false;
    const root = document.querySelector("#modal");
    if (!root) return false;
    if (active?.dialog.isConnected) {
      active.dialog.focus();
      return true;
    }
    root.innerHTML = `<div class="modal-bg viewport-modal"><section class="modal-box viewport-dialog device-admin-dialog"
      role="dialog" aria-modal="true" aria-labelledby="device-admin-title" tabindex="-1">
      <header class="device-admin-header"><h2 id="device-admin-title">Dispositivos e versões</h2>
        <button type="button" class="device-admin-button device-admin-close" data-device-close aria-label="Fechar">×</button></header>
      <div class="device-admin-tabs" role="tablist" aria-label="Administração de dispositivos">
        <button type="button" role="tab" id="device-admin-tab-installations" data-device-tab="installations"
          aria-selected="true" aria-controls="device-admin-installations">Instalações</button>
        <button type="button" role="tab" id="device-admin-tab-policy" data-device-tab="policy"
          aria-selected="false" aria-controls="device-admin-policy" tabindex="-1">Política</button>
      </div>
      <div class="viewport-scroll device-admin-body">
        <section id="device-admin-installations" data-device-panel="installations" role="tabpanel" aria-labelledby="device-admin-tab-installations">
          <div class="device-admin-picker"><label>Empresa<select data-device-company disabled><option value="">Selecione uma empresa</option></select></label>
            <button type="button" class="device-admin-button" data-device-more-companies>Carregar empresas</button></div>
          <p class="device-admin-feedback" data-device-companies-feedback role="status"></p>
          <div class="device-admin-coverage" data-device-coverage hidden></div>
          <div class="device-admin-records" data-device-list></div>
          <p class="device-admin-feedback" data-device-list-feedback role="status"></p>
          <button type="button" class="device-admin-button" data-device-more-installations hidden>Mais instalações</button>
        </section>
        <section id="device-admin-policy" data-device-panel="policy" role="tabpanel" aria-labelledby="device-admin-tab-policy" hidden>
          <div class="device-admin-policy-head"><span class="device-admin-muted" data-device-revision></span>
            <button type="button" class="device-admin-button" data-device-reload-policy>Atualizar política</button></div>
          <form hidden>
            <fieldset class="device-admin-form-fields">
              <div class="device-admin-fields">
                <label>Versão de destino<input name="targetVersion" maxlength="17" placeholder="242.17" autocomplete="off"></label>
                <label>Atualização<select name="updateMode"><option value="optional">Opcional</option>
                  <option value="automatic">Automática</option><option value="required">Obrigatória</option></select></label>
              </div>
              <fieldset class="device-admin-group"><legend>Desconto por produto</legend>
                <div class="device-admin-fields">
                  <label>Versão mínima<input name="minVersion" maxlength="17" placeholder="242.17" autocomplete="off"></label>
                  <label>Prazo (horário local)<input type="datetime-local" name="deadlineAt"></label>
                </div>
                <label>Liberação<select name="itemDiscountMode">
                  <option value="inherit">Herdar liberação atual</option><option value="disabled">Pausar</option>
                  <option value="pilot">Piloto por empresa</option><option value="selected">Empresas selecionadas</option>
                  <option value="compatible">Empresas com compatibilidade confirmada</option><option value="general">Liberação geral com verificação de compatibilidade</option>
                </select></label>
                <div class="device-admin-scopes" data-device-scopes hidden>
                  <div class="device-admin-picker"><label>Empresa e geração<select data-device-scope-company disabled></select></label>
                    <button type="button" class="device-admin-button" data-device-add-scope disabled>Adicionar</button></div>
                  <button type="button" class="device-admin-button" data-device-more-companies>Carregar empresas</button>
                  <p class="device-admin-feedback" data-device-scopes-feedback role="status"></p>
                  <ul data-device-scope-list></ul>
                </div>
              </fieldset>
              <div class="device-admin-save"><button type="submit" class="device-admin-button device-admin-primary" data-device-save>Salvar política</button></div>
            </fieldset>
          </form>
          <p class="device-admin-feedback" data-device-policy-feedback role="status"></p>
        </section>
      </div>
    </section></div>`;
    const dialog = root.querySelector(".device-admin-dialog");
    const state = active = {
      dialog, trigger: trigger?.currentTarget || trigger || document.activeElement,
      uid: window.FirebaseSession?.user?.uid, companyId: "", companies: storagePage(),
      installations: storagePage(), scopes: new Set(), revision: null, policyBusy: false, saving: false,
    };
    select(state, "[data-device-close]").onclick = () => close(state);
    select(state, "[data-device-company]").onchange = event => selectCompany(state, event.target.value);
    select(state, "[data-device-scope-company]").onchange = () => patchScopes(state);
    select(state, "[name=itemDiscountMode]").onchange = () => patchScopes(state);
    select(state, "[data-device-more-installations]").onclick = () => void loadInstallations(state);
    for (const button of dialog.querySelectorAll("[data-device-more-companies]")) button.onclick = () => void loadCompanies(state);
    select(state, "[data-device-reload-policy]").onclick = () => void loadPolicy(state);
    select(state, "[data-device-add-scope]").onclick = () => {
      const picker = select(state, "[data-device-scope-company]");
      const company = state.companies.rows.find(row => row.businessId === picker.value);
      if (!company?.active || !Number.isSafeInteger(company.workspaceGeneration) || company.workspaceGeneration < 0) return;
      state.scopes.add(`${company.businessId}:${company.workspaceGeneration}`);
      patchScopes(state);
      picker.focus();
      select(state, "[data-device-scopes-feedback]").textContent = `${state.scopes.size} ${state.scopes.size === 1 ? "escopo selecionado" : "escopos selecionados"}.`;
    };
    select(state, "[data-device-scope-list]").onclick = event => {
      const remove = event.target.closest("[data-device-remove-scope]");
      if (!remove || state.saving) return;
      state.scopes.delete(remove.dataset.deviceRemoveScope);
      patchScopes(state);
      select(state, "[data-device-scope-company]").focus();
      select(state, "[data-device-scopes-feedback]").textContent = "Escopo removido.";
    };
    select(state, "form").onsubmit = event => {
      event.preventDefault();
      void savePolicy(state);
    };
    dialog.onclick = event => {
      const tab = event.target.closest("[data-device-tab]");
      if (tab) showTab(state, tab.dataset.deviceTab);
    };
    dialog.onkeydown = event => {
      if (event.target.matches("[data-device-tab]") && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const name = event.key === "Home" ? "installations" : event.key === "End" ? "policy"
          : event.target.dataset.deviceTab === "policy" ? "installations" : "policy";
        showTab(state, name, true);
        return;
      }
      if (event.key !== "Tab") return;
      const controls = [...dialog.querySelectorAll("button,input,select")].filter(node =>
        node.tabIndex >= 0 && !node.matches(":disabled") && !node.closest("[hidden]") && node.getClientRects().length,
      );
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (document.activeElement === dialog || document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
      }
    };
    window.Modais?.layout?.(dialog);
    dialog.focus();
    patchInstallations(state);
    void loadCompanies(state);
    return true;
  }

  document.addEventListener("keydown", event => {
    if (!active?.dialog.isConnected) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(active);
    } else if (event.key === "Tab" && !active.dialog.contains(document.activeElement)) {
      event.preventDefault();
      select(active, "[data-device-close]").focus();
    }
  }, true);
  addEventListener("firebase-session-cleared", () => { if (active) close(active, false); });
  addEventListener("business-context-changed", () => { if (active) current(active); });
  window.DeviceManagementAdmin = Object.freeze({ open });
})();
