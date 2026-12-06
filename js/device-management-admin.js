(() => {
  "use strict";

  // Página "Dispositivos e versões" (Desenvolvedor). Acesso exclusivo do master da plataforma:
  // o menu, a rota, cada consulta e cada gravação passam por canAdmin() aqui e pelo
  // authorizeAdmin() de manageDeviceVersions no servidor.
  const PAGE_SIZE = 25;
  const VERSION = /^\d{3}(?:\.(?:0|[1-9]\d{0,5})){0,2}$/;
  const classes = {
    updated: { label: "Atualizada", plural: "Atualizadas" },
    outdated: { label: "Desatualizada", plural: "Desatualizadas" },
    unknown: { label: "Desconhecida", plural: "Desconhecidas" },
    inactive: { label: "Sem comunicação recente", plural: "Sem comunicação recente" },
  };
  const deviceTypes = {
    mobile: ["smartphone", "Celular"], tablet: ["tablet", "Tablet"],
    desktop: ["monitor", "Computador"], unknown: ["circle-help", "Tipo desconhecido"],
  };
  const updateStates = {
    current: "Em dia", available: "Disponível", preparing: "Em preparação", reload_ready: "Pronta para recarregar",
    waiting: "Aguardando", deferred: "Adiada", required: "Obrigatória", updating: "Em andamento", unknown: "Desconhecida",
  };
  const grants = {
    enabled: ["ok", "Liberado"],
    server_scope_required: ["off", "Empresa não liberada"],
    outside_selected_scope: ["off", "Fora do escopo da política"],
    feature_disabled: ["off", "Pausado pela política"],
    company_unverified: ["warn", "Empresa não verificada"],
    compatibility_unconfirmed: ["warn", "Compatibilidade pendente"],
    update_required: ["warn", "Exige atualização"],
    permission_denied: ["off", "Sem permissão"],
    policy_unavailable: ["warn", "Política indisponível"],
  };
  // Prontidão do desconto por empresa: evidência para a liberação, nunca a liberação em si.
  const readinessLabels = {
    enabled: ["ok", "Liberado"],
    ready: ["info", "Instalações ativas compatíveis"],
    paused: ["off", "Novas autorizações pausadas"],
    pending: ["warn", "Compatibilidade pendente"],
    no_installations: ["off", "Sem instalações registradas"],
    unconfirmed: ["warn", "Confira as instalações da empresa"],
  };
  const ALL = "*";
  const scopeKinds = {
    discount: {
      set: "scopes", box: "[data-device-scopes]", picker: "[data-device-scope-company]", add: "[data-device-add-scope]",
      list: "[data-device-scope-list]", feedback: "[data-device-scopes-feedback]",
      visible: form => ["pilot", "selected"].includes(form.elements.itemDiscountMode.value),
    },
    update: {
      set: "updateScopes", box: "[data-device-update-scopes]", picker: "[data-device-update-scope-company]",
      add: "[data-device-add-update-scope]", list: "[data-device-update-scope-list]", feedback: "[data-device-update-scopes-feedback]",
      visible: form => form.elements.updateMode.value !== "optional" && form.elements.updateAudience.value === "selected",
    },
  };
  const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const select = (state, query) => state.root.querySelector(query);
  const storagePage = () => ({ rows: [], loaded: false, cursor: null, busy: false });
  const canAdmin = () => window.DeviceManagement?.canAdmin?.() === true;
  const paintIcons = () => window.lucide?.createIcons?.();
  let active;

  function current(state) {
    if (active !== state || !state.root.isConnected) return false;
    if (canAdmin() && state.uid === window.FirebaseSession?.user?.uid) return true;
    active = null;
    state.root.outerHTML = deniedMarkup();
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
    if (code === "aborted") return "Os dados mudaram em outra sessão. Atualize a página e confira antes de tentar novamente.";
    if (["permission-denied", "unauthenticated"].includes(code)) return "Sua sessão não tem acesso à administração da plataforma.";
    if (code === "invalid-argument") return "Confira os campos e os escopos da política.";
    return fallback;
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

  // A referência é a versão fixada na política ou, sem ela, a última versão que o servidor conferiu
  // no site publicado. Sem nenhuma das duas o painel mostra "Sem referência" e nunca promove o
  // aparelho a atualizado.
  function referenceVersion(state) {
    if (state.installations.targetVersion !== undefined) return state.installations.targetVersion;
    return state.reference ? state.reference.version || null : undefined;
  }

  function referenceSource(state) {
    return state.installations.referenceSource ?? state.reference?.source ?? null;
  }

  function newer(left, right) {
    const a = String(left || "").split(".").map(Number), b = String(right || "").split(".").map(Number);
    for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    return false;
  }

  function classOf(state, row) {
    const status = Object.hasOwn(classes, row.status) ? row.status : "unknown";
    if (status === "unknown" && referenceVersion(state) === null && VERSION.test(String(row.appVersion || "")) &&
        Number.isFinite(new Date(row.lastSeenAt).getTime())) return "unreferenced";
    return status;
  }

  function classLabel(key) {
    return key === "unreferenced" ? "Sem referência" : classes[key].label;
  }

  function patchOverview(state) {
    const build = window.AdiFestaBuild?.appVersion || "";
    const updateState = window.PwaUpdate?.getState?.();
    const pending = ["available", "reload_ready"].includes(updateState);
    const site = state.published?.version || "";
    select(state, "[data-device-published]").textContent = site || build || "—";
    // The server reads the public site; only then the panel calls the version "published".
    select(state, "[data-device-published-note]").textContent = site
      ? `${state.published.checkStatus === "failed" ? "Última versão registrada; o site não respondeu na conferência mais recente." : `Conferida no site em ${displayDate(state.published.checkedAt)}.`}${build && newer(site, build) ? ` Este aparelho usa a ${build}: atualize em Configurações.` : ""}`
      : pending ? "Há uma versão mais nova pronta neste aparelho. Atualize em Configurações."
        : updateState === "current" ? "Versão em uso neste aparelho, conferida com a publicação."
          : "Versão em uso neste aparelho.";
    const reference = referenceVersion(state), source = referenceSource(state);
    const mode = { automatic: "automática", required: "obrigatória" }[state.policy?.updateMode] || "";
    const pilots = state.policy?.updateScopes?.length || 0;
    const reach = !mode ? "" : state.policy.updateAudience === "all" ? `, atualização ${mode} para todas as empresas`
      : `, atualização ${mode} para ${pilots} ${pilots === 1 ? "empresa" : "empresas"} do piloto`;
    select(state, "[data-device-reference]").innerHTML = reference === undefined ? "Carregando a política…"
      : reference && source === "policy" ? `Referência fixada na política: <b>${esc(reference)}</b>${reach}.`
        : reference ? `Referência automática: <b>${esc(reference)}</b>, acompanha cada publicação${reach}.`
          : "Sem versão de referência: a versão publicada ainda não foi conferida.";
    const enforced = select(state, "[data-device-enforcement]");
    enforced.hidden = state.policiesEnabled === undefined;
    enforced.dataset.tone = state.policiesEnabled ? "on" : "off";
    enforced.innerHTML = state.policiesEnabled
      ? `${icon("shield-check")} Políticas aplicadas aos aparelhos`
      : `${icon("eye")} Políticas só em observação: nenhum aparelho é obrigado a atualizar`;

    const page = state.installations, total = page.rows.length;
    const counts = { updated: 0, outdated: 0, unknown: 0, inactive: 0 };
    for (const row of page.rows) {
      const key = classOf(state, row);
      counts[key === "unreferenced" ? "unknown" : key]++;
    }
    const bar = select(state, "[data-device-bar]");
    bar.innerHTML = total ? Object.keys(classes).filter(key => counts[key])
      .map(key => `<span data-status="${key}" style="flex-grow:${counts[key]}"></span>`).join("") : "";
    bar.setAttribute("aria-label", total
      ? Object.keys(classes).map(key => `${counts[key]} ${classes[key].plural.toLowerCase()}`).join(", ")
      : "Sem instalações carregadas");
    for (const key of Object.keys(classes))
      select(state, `[data-device-count="${key}"]`).textContent = page.loaded ? counts[key] : "—";
    const company = state.companyId === ALL ? { name: "todas as empresas" }
      : state.companies.rows.find(row => row.businessId === state.companyId);
    select(state, "[data-device-coverage-note]").textContent = !state.companyId ? "Selecione uma empresa para ver as instalações."
      : !page.loaded ? "Carregando instalações…"
        : `${total} ${total === 1 ? "instalação observada" : "instalações observadas"} em ${company?.name || state.companyId}${page.cursor ? ", cobertura parcial" : ""}. Sem comunicação recente: há 30 dias ou mais. Aparelhos sem registro ficam fora da conferência de compatibilidade.`;
  }

  function patchCompanies(state) {
    const page = state.companies;
    for (const key of ["company", "scope-company", "update-scope-company"]) {
      const field = select(state, `[data-device-${key}]`);
      const value = key === "company" ? state.companyId : field.value;
      const picker = key !== "company";
      const rows = picker ? page.rows.filter(company => company.active) : page.rows;
      field.innerHTML = '<option value="">Selecione uma empresa</option>' +
        (!picker && rows.length ? `<option value="${ALL}">Todas as empresas</option>` : "") + rows.map(company =>
        `<option value="${esc(company.businessId)}">${esc(company.name || company.businessId)}${company.active ? "" : " (inativa)"}${picker ? ` · geração ${esc(company.workspaceGeneration)}` : ""}</option>`,
      ).join("");
      field.value = value;
      field.disabled = !rows.length || (picker && state.saving);
    }
    for (const button of state.root.querySelectorAll("[data-device-more-companies]")) {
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
    let preselect = "";
    try {
      const result = await request(state, "companies", { limit: PAGE_SIZE, ...(page.cursor && { cursor: page.cursor }) });
      if (!current(state)) return;
      page.rows = mergeRows(page.rows, result.companies, company => company.businessId);
      page.cursor = result.nextCursor || null;
      page.loaded = true;
      feedback.textContent = page.rows.length ? "" : "Nenhuma empresa disponível.";
      const own = window.BusinessContext?.get?.()?.business?.id;
      if (!state.companyId && page.rows.some(row => row.businessId === own)) preselect = own;
    } catch (error) {
      if (current(state)) feedback.textContent = explain(error, "Não foi possível consultar as empresas. Tente novamente.");
    } finally {
      page.busy = false;
      if (current(state)) {
        patchCompanies(state);
        if (preselect) selectCompany(state, preselect);
      }
    }
  }

  function grantMarkup(row) {
    const decision = row.itemDiscount;
    const [tone, label] = decision && Object.hasOwn(grants, decision.reason) ? grants[decision.reason] : ["off", "Não informada"];
    const allowed = decision?.allowed === true;
    return `<span class="device-admin-chip" data-tone="${allowed ? "ok" : tone}">${icon(allowed ? "badge-check" : "circle-slash")}${label}</span>`;
  }

  function readinessMarkup(summary) {
    const readiness = summary?.itemDiscount?.readiness;
    const [tone, label] = Object.hasOwn(readinessLabels, readiness) ? readinessLabels[readiness] : ["off", "Não informada"];
    const text = readiness === "no_installations" && summary.total ? "Sem instalações ativas" : label;
    return `<span class="device-admin-chip" data-tone="${tone}">${icon(tone === "ok" || tone === "info" ? "badge-check" : "circle-slash")}${text}</span>`;
  }

  // Cobertura por empresa (Todas as empresas). Empresa sem instalação ativa nunca conta como atualizada.
  function companyMarkup(company) {
    const summary = company.summary || {};
    const counted = Number.isSafeInteger(summary.total);
    const active = counted ? `${summary.active} de ${summary.total}${summary.truncated ? "+" : ""}` : "Não informado";
    return `<li class="device-admin-row device-admin-company" data-company-row data-readiness="${esc(summary.itemDiscount?.readiness || "")}">
      <div class="device-admin-device"><span class="device-admin-device-icon">${icon("building-2")}</span>
        <span><strong>${esc(company.name || company.businessId)}</strong><small>${company.active ? "" : "Inativa, "}geração ${esc(company.workspaceGeneration)}</small></span></div>
      <dl class="device-admin-facts">
        <div><dt>Instalações ativas</dt><dd>${active}</dd></div>
        <div><dt>Atualizadas</dt><dd>${counted ? summary.updated : "—"}${counted && summary.outdated ? ` <small class="device-admin-partial">${summary.outdated} desatualizada${summary.outdated === 1 ? "" : "s"}</small>` : ""}</dd></div>
        <div><dt>Compatíveis com desconto</dt><dd>${counted ? summary.compatible : "—"}</dd></div>
        <div class="device-admin-fact-discount"><dt>Desconto por produto</dt><dd>${readinessMarkup(summary)}</dd></div>
      </dl></li>`;
  }

  function patchCoverage(state) {
    const box = select(state, "[data-device-coverage]");
    box.hidden = state.companyId !== ALL;
    if (box.hidden) return;
    const page = state.coverage;
    const list = select(state, "[data-device-coverage-list]");
    list.setAttribute("aria-busy", String(page.busy));
    const missing = page.rows.filter(company => company.summary?.active === 0).length;
    const ready = page.rows.filter(company => company.summary?.itemDiscount?.readiness === "ready").length;
    select(state, "[data-device-coverage-summary]").textContent = !page.loaded ? "Carregando empresas…"
      : `${page.rows.length} ${page.rows.length === 1 ? "empresa" : "empresas"}${page.cursor ? " carregadas" : ""}: ${missing} sem instalações ativas, ${ready} com todas as instalações ativas registradas compatíveis com o desconto por produto.`;
    list.innerHTML = page.loaded && page.rows.length ? `<ul>${page.rows.map(companyMarkup).join("")}</ul>` : "";
    const more = select(state, "[data-device-more-coverage]");
    more.hidden = page.loaded && !page.cursor;
    more.disabled = page.busy;
    more.textContent = page.busy ? "Carregando…" : page.loaded ? "Mais empresas" : "Carregar empresas";
    paintIcons();
  }

  async function loadCoverage(state) {
    const page = state.coverage;
    if (page.busy || (page.loaded && !page.cursor)) return;
    page.busy = true;
    patchCoverage(state);
    const feedback = select(state, "[data-device-coverage-feedback]");
    feedback.textContent = "";
    try {
      const result = await request(state, "companies", { limit: PAGE_SIZE, summary: true, ...(page.cursor && { cursor: page.cursor }) });
      if (!current(state) || state.coverage !== page) return;
      page.rows = mergeRows(page.rows, result.companies, company => company.businessId);
      page.cursor = result.nextCursor || null;
      page.loaded = true;
    } catch (error) {
      if (current(state) && state.coverage === page)
        feedback.textContent = explain(error, "Não foi possível consultar a cobertura das empresas. Tente novamente.");
    } finally {
      page.busy = false;
      if (current(state) && state.coverage === page) patchCoverage(state);
    }
  }

  function rowMarkup(state, row) {
    const key = classOf(state, row), identifier = String(row.installationId || "").slice(-8);
    const [deviceIcon, deviceName] = Object.hasOwn(deviceTypes, row.deviceType) ? deviceTypes[row.deviceType] : deviceTypes.unknown;
    const updateState = Object.hasOwn(updateStates, row.updateState) ? updateStates[row.updateState] : updateStates.unknown;
    const support = row.capabilities?.item_discount;
    return `<li class="device-admin-row" data-device-row data-status="${key}">
      <div class="device-admin-device"><span class="device-admin-device-icon">${icon(deviceIcon)}</span>
        <span><strong>${deviceName}</strong>${state.companyId === ALL ? `<small class="device-admin-row-company">${esc(row.businessName || row.businessId || "Empresa desconhecida")}</small>` : ""}
          <small class="device-admin-user">${row.userName ? esc(row.userName) : "Usuário não identificado"}</small>
          <small>${identifier ? `Instalação …${esc(identifier)}` : "Identificador desconhecido"}</small></span></div>
      <dl class="device-admin-facts">
        <div><dt>Versão em execução</dt><dd><b class="device-admin-version">${esc(row.appVersion || "Não informada")}</b>
          <span class="device-admin-status" data-status="${key}">${classLabel(key)}</span></dd></div>
        <div><dt>Situação da atualização</dt><dd>${updateState}</dd></div>
        <div><dt>Último acesso</dt><dd>${displayDate(row.lastSeenAt)}</dd></div>
        <div class="device-admin-fact-discount"><dt>Desconto por produto</dt><dd>
          <span class="device-admin-pair"><small>Versão</small>${support === true ? "Suporta" : support === false ? "Sem suporte" : "Não informado"}</span>
          <span class="device-admin-pair"><small>Liberação da empresa</small>${grantMarkup(row)}</span></dd></div>
      </dl></li>`;
  }

  function patchInstallations(state) {
    const page = state.installations;
    const button = select(state, "[data-device-more-installations]");
    button.hidden = !state.companyId || (page.loaded && !page.cursor);
    button.disabled = page.busy;
    button.textContent = page.busy ? "Carregando…" : page.loaded ? "Mais instalações" : "Carregar instalações";
    const list = select(state, "[data-device-list]");
    list.setAttribute("aria-busy", String(page.busy));
    patchOverview(state);
    const central = select(state, "[data-device-discount-company]");
    central.hidden = !page.loaded || !page.itemDiscountCentralEnabled;
    if (!central.hidden) {
      const status = page.itemDiscountCompanyGrant?.status;
      select(state, "[data-device-discount-state]").textContent = status === "enabled"
        ? "Escopo da empresa liberado."
        : status === "paused" ? "Novas autorizações pausadas. Sacolinhas já autorizadas mantêm a permissão até a próxima consulta ao servidor. Operações na fila continuam aptas a sincronizar."
          : "Confirme a versão de todos os aparelhos em uso, inclusive os que ainda não aparecem no painel.";
      const grantButton = select(state, "[data-device-discount-action]");
      grantButton.textContent = status === "enabled" ? "Pausar novas autorizações" : "Confirmar aparelhos e liberar";
      const company = state.companies.rows.find(row => row.businessId === state.companyId);
      grantButton.disabled = Boolean(page.changingGrant || !company?.active || company.workspaceGeneration !== page.generation ||
        (status !== "enabled" && !page.itemDiscountMinimumVersion));
    }
    patchStorePilot(state);
    if (!page.loaded) {
      list.innerHTML = `<div class="device-admin-empty">${icon(state.companyId ? "loader-circle" : "building-2")}<p>${state.companyId ? "Carregando instalações…" : "Selecione uma empresa para consultar suas instalações."}</p></div>`;
    } else {
      list.innerHTML = page.rows.length ? `<ul>${page.rows.map(row => rowMarkup(state, row)).join("")}</ul>`
        : `<div class="device-admin-empty">${icon("smartphone")}<p>${state.companyId === ALL ? "Nenhuma instalação registrada nas empresas." : "Nenhuma instalação registrada nesta empresa."} Os aparelhos aparecem aqui depois de abrir a versão 242.17 ou mais nova.</p></div>`;
    }
    paintIcons();
  }

  // Novidades da Loja Online: o lojista só vê o que for liberado aqui para a empresa.
  function patchStorePilot(state) {
    const page = state.installations, pilot = page.storePilot, section = select(state, "[data-device-store-pilot]");
    section.hidden = !page.loaded || !pilot || state.companyId === ALL;
    if (section.hidden) return;
    const draft = page.storePilotDraft ||= { ...pilot.features };
    const changed = Object.keys(pilot.labels).some(key => draft[key] !== pilot.features[key]);
    const on = Object.keys(pilot.labels).filter(key => pilot.features[key]).length;
    select(state, "[data-device-store-pilot-state]").textContent = on
      ? `${on} de ${Object.keys(pilot.labels).length} novidades liberadas para esta empresa.` : "Nenhuma novidade liberada. A loja desta empresa continua como está.";
    select(state, "[data-device-store-pilot-list]").innerHTML = Object.entries(pilot.labels).map(([key, label]) =>
      `<label class="device-admin-pilot"><input type="checkbox" data-device-store-pilot-feature="${key}" ${draft[key] ? "checked" : ""} ${page.changingPilot ? "disabled" : ""}><span>${label}${pilot.requires[key] ? `<small>Exige ${pilot.labels[pilot.requires[key]].toLowerCase()}</small>` : ""}</span></label>`).join("");
    const company = state.companies.rows.find(row => row.businessId === state.companyId);
    select(state, "[data-device-store-pilot-save]").disabled = Boolean(page.changingPilot || !changed || !company?.active || company.workspaceGeneration !== page.generation);
  }

  function toggleStorePilot(state, key, checked) {
    const page = state.installations, pilot = page.storePilot;
    if (!pilot || page.changingPilot) return;
    const draft = page.storePilotDraft ||= { ...pilot.features };
    draft[key] = checked;
    // Ligar uma novidade liga o que ela exige; desligar desliga o que depende dela.
    for (let changed = true; changed;) {
      changed = false;
      for (const [feature, needs] of Object.entries(pilot.requires)) {
        if (checked && draft[feature] && !draft[needs]) { draft[needs] = true; changed = true; }
        if (!checked && draft[feature] && !draft[needs]) { draft[feature] = false; changed = true; }
      }
    }
    patchStorePilot(state);
  }

  async function saveStorePilot(state) {
    const page = state.installations, businessId = state.companyId, pilot = page.storePilot, draft = page.storePilotDraft;
    const company = state.companies.rows.find(row => row.businessId === businessId);
    if (!pilot || !draft || page.changingPilot || !company?.active || company.workspaceGeneration !== page.generation) return;
    const list = Object.keys(pilot.labels).filter(key => draft[key]).map(key => pilot.labels[key]);
    if (!window.confirm(list.length ? `Liberar para ${company.name}: ${list.join(", ")}? As demais empresas não mudam.` : `Desligar as novidades da Loja Online em ${company.name}? A loja volta ao visual atual na próxima publicação.`)) return;
    const feedback = select(state, "[data-device-store-pilot-feedback]");
    page.changingPilot = true;
    patchStorePilot(state);
    try {
      await request(state, "store_pilot_grant", { businessId, workspaceGeneration: page.generation, expectedRevision: pilot.revision, features: draft });
      if (current(state) && state.installations === page) selectCompany(state, businessId);
    } catch (error) {
      if (current(state) && state.installations === page) feedback.textContent = explain(error, "Não foi possível salvar a liberação. Atualize a empresa e confira o estado.");
    } finally {
      page.changingPilot = false;
      if (current(state) && state.installations === page) patchStorePilot(state);
    }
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
      if (Object.hasOwn(result, "targetVersion")) page.targetVersion = result.targetVersion || null;
      if (Object.hasOwn(result, "referenceSource")) page.referenceSource = result.referenceSource || null;
      page.itemDiscountCentralEnabled = result.itemDiscountCentralEnabled === true;
      page.itemDiscountCompanyGrant = result.itemDiscountCompanyGrant;
      page.storePilot = result.storePilot?.features && result.storePilot?.labels ? result.storePilot : null;
      page.storePilotDraft = null;
      page.itemDiscountMinimumVersion = VERSION.test(result.itemDiscountMinimumVersion || '') ? result.itemDiscountMinimumVersion : null;
      page.rows = mergeRows(page.rows, result.installations, row => JSON.stringify([row.businessId, row.installationId, row.uid]));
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
    state.coverage = storagePage();
    select(state, "[data-device-company]").value = businessId;
    select(state, "[data-device-list-feedback]").textContent = "";
    select(state, "[data-device-coverage-feedback]").textContent = "";
    select(state, "[data-device-discount-feedback]").textContent = "";
    select(state, "[data-device-store-pilot-feedback]").textContent = "";
    patchInstallations(state);
    patchCoverage(state);
    if (businessId === ALL) void loadCoverage(state);
    if (businessId) void loadInstallations(state);
  }

  async function updateCompanyDiscount(state) {
    const page = state.installations, businessId = state.companyId, grant = page.itemDiscountCompanyGrant;
    if (!page.itemDiscountCentralEnabled || !grant || page.changingGrant) return;
    const enabling = grant.status !== "enabled";
    const company = state.companies.rows.find(row => row.businessId === businessId);
    if (!company?.active || company.workspaceGeneration !== page.generation || (enabling && !page.itemDiscountMinimumVersion)) return;
    const message = enabling
      ? `Confirma que todos os aparelhos em uso em ${company.name} foram conferidos, inclusive os que não aparecem nesta lista, e executam V${page.itemDiscountMinimumVersion} ou posterior? A confirmação libera o desconto para quem tem permissão de vender.`
      : `Pausar novas autorizações de desconto em ${company.name}? A pausa só vale para novas consultas ao servidor. As operações já autorizadas ou na fila não são canceladas.`;
    if (!window.confirm(message)) return;
    const feedback = select(state, "[data-device-discount-feedback]");
    page.changingGrant = true;
    patchInstallations(state);
    try {
      await request(state, "item_discount_grant", {
        businessId, workspaceGeneration:page.generation, expectedRevision:grant.revision,
        transition:enabling ? "enable" : "pause", compatibilityConfirmed:enabling,
      });
      if (current(state) && state.installations === page) selectCompany(state,businessId);
    } catch (error) {
      if (current(state) && state.installations === page)
        feedback.textContent = explain(error,"Não foi possível confirmar a alteração. Atualize a empresa e confira o estado.");
    } finally {
      page.changingGrant = false;
      if (current(state) && state.installations === page) patchInstallations(state);
    }
  }

  function patchScopes(state) {
    const form = select(state, "form");
    select(state, "[data-device-audience]").hidden = form.elements.updateMode.value === "optional";
    for (const [kind, config] of Object.entries(scopeKinds)) {
      const scopes = state[config.set];
      select(state, config.box).hidden = !config.visible(form);
      const picker = select(state, config.picker);
      const company = state.companies.rows.find(row => row.businessId === picker.value);
      select(state, config.add).disabled = state.saving || !company?.active ||
        !Number.isSafeInteger(company.workspaceGeneration) || company.workspaceGeneration < 0 ||
        scopes.has(`${company.businessId}:${company.workspaceGeneration}`);
      select(state, config.list).innerHTML = scopes.size ? [...scopes].map(scope => {
        const [id, generation] = scope.split(":");
        const listed = state.companies.rows.find(row => row.businessId === id);
        const changed = listed && (!listed.active || listed.workspaceGeneration !== Number(generation));
        const name = listed?.name || id;
        return `<li><span><strong>${esc(name)}</strong> <small>Geração ${esc(generation)}</small>
          ${changed ? '<small class="device-admin-partial">Escopo não vigente</small>' : ""}</span>
          <button type="button" class="btn btn-light" data-device-remove-scope="${esc(scope)}" data-device-scope-kind="${kind}" aria-label="Remover ${esc(name)} da geração ${esc(generation)}"${state.saving ? " disabled" : ""}>Remover</button></li>`;
      }).join("") : '<li class="device-admin-scope-empty">Nenhum escopo selecionado.</li>';
    }
  }

  function fillPolicy(state, result) {
    if (!result?.policy || !Number.isSafeInteger(result.revision) || result.revision < 0)
      throw Error("unavailable");
    const { policy, revision } = result;
    const form = select(state, "form"), operation = policy.operations?.item_discount;
    state.revision = revision;
    state.policy = policy;
    if (typeof result.policiesEnabled === "boolean") state.policiesEnabled = result.policiesEnabled;
    state.originalDeadline = operation?.deadlineAt || null;
    state.scopes = new Set(policy.itemDiscount?.scopes || []);
    state.updateScopes = new Set(policy.updateScopes || []);
    if (result.published) state.published = result.published;
    state.reference = result.reference || (policy.targetVersion ? { version: policy.targetVersion, source: "policy" }
      : { version: state.published?.version || null, source: state.published?.version ? "published" : null });
    form.elements.targetVersion.value = policy.targetVersion || "";
    form.elements.updateMode.value = policy.updateMode || "optional";
    form.elements.updateAudience.value = policy.updateAudience === "all" ? "all" : "selected";
    select(state, "[data-device-reference-hint]").textContent = state.published?.version
      ? `Em branco, a referência acompanha cada publicação (agora ${state.published.version}).`
      : "Em branco, a referência acompanha cada publicação assim que o servidor conferir o site.";
    form.elements.minVersion.value = operation?.minVersion || "";
    form.elements.deadlineAt.value = localDateTime(state.originalDeadline);
    form.elements.itemDiscountMode.value = policy.itemDiscount?.mode || "inherit";
    form.hidden = false;
    select(state, "[data-device-revision]").textContent = `Revisão ${revision}`;
    patchScopes(state);
    patchInstallations(state);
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
      const page = state.installations;
      fillPolicy(state, result);
      if (page.loaded && (page.targetVersion !== state.reference.version ||
          page.referenceSource !== state.reference.source)) selectCompany(state, state.companyId);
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
    const updateMode = fields.updateMode.value, updateAudience = fields.updateAudience.value;
    if (updateMode !== "optional" && updateAudience === "selected" && !state.updateScopes.size)
      throw Error("Adicione ao menos uma empresa do piloto ou escolha Todas as empresas.");
    return {
      targetVersion: targetVersion || null,
      updateMode,
      updateAudience,
      updateScopes: [...state.updateScopes],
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
    // Reaching every company with a forced update is a deliberate decision, never a default.
    if (policy.updateMode !== "optional" && policy.updateAudience === "all" &&
        !window.confirm(`A atualização ${policy.updateMode === "required" ? "obrigatória" : "automática"} vai alcançar todas as empresas. Salvar assim?`)) {
      feedback.textContent = "Política não salva.";
      return;
    }
    const box = select(state, "fieldset.device-admin-form-fields");
    const reload = select(state, "[data-device-reload-policy]");
    state.saving = true;
    box.disabled = reload.disabled = true;
    feedback.textContent = "Salvando política…";
    try {
      const result = await request(state, "policy_save", { policy, expectedRevision: state.revision });
      if (!current(state)) return;
      fillPolicy(state, result);
      feedback.textContent = "Política salva.";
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
    for (const tab of state.root.querySelectorAll("[data-device-tab]")) {
      const selected = tab.dataset.deviceTab === name;
      tab.tabIndex = selected ? 0 : -1;
      tab.setAttribute("aria-selected", String(selected));
      select(state, `[data-device-panel="${tab.dataset.deviceTab}"]`).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    if (name === "policy" && state.revision === null) void loadPolicy(state);
  }

  function deniedMarkup() {
    return `<section class="panel empty-state device-admin-denied" data-device-admin-denied>${icon("shield-x")}<h2>Acesso restrito</h2>
      <p>Somente o administrador master da plataforma VECONI acessa Dispositivos e versões.</p></section>`;
  }

  function render() {
    if (!canAdmin()) return deniedMarkup();
    const metric = key => `<div data-status="${key}"><dt>${classes[key].plural}</dt><dd data-device-count="${key}">—</dd></div>`;
    return `<section class="device-admin" data-device-admin-page aria-labelledby="device-admin-title">
      <header class="device-admin-head">
        <span class="device-admin-head-icon">${icon("monitor-smartphone")}</span>
        <div><h2 id="device-admin-title">Dispositivos e versões</h2>
          <p>Versões em uso nas empresas e política de atualização da plataforma.</p></div>
        <span class="device-admin-badge">${icon("shield-check")} Acesso master</span>
      </header>
      <section class="device-admin-overview" aria-label="Resumo das versões">
        <div class="device-admin-release">
          <span>Versão mais recente publicada</span>
          <strong data-device-published>—</strong>
          <p data-device-published-note></p>
          <p class="device-admin-reference" data-device-reference></p>
          <p class="device-admin-enforcement" data-device-enforcement hidden></p>
        </div>
        <div class="device-admin-distribution">
          <div class="device-admin-bar" data-device-bar role="img"></div>
          <dl class="device-admin-metrics">${Object.keys(classes).map(metric).join("")}</dl>
          <p class="device-admin-note" data-device-coverage-note></p>
        </div>
      </section>
      <div class="device-admin-tabs" role="tablist" aria-label="Administração de dispositivos">
        <button type="button" role="tab" id="device-admin-tab-installations" data-device-tab="installations"
          aria-selected="true" aria-controls="device-admin-installations">${icon("list")} Instalações</button>
        <button type="button" role="tab" id="device-admin-tab-policy" data-device-tab="policy"
          aria-selected="false" aria-controls="device-admin-policy" tabindex="-1">${icon("sliders-horizontal")} Política</button>
      </div>
      <section class="device-admin-panel" id="device-admin-installations" data-device-panel="installations" role="tabpanel" aria-labelledby="device-admin-tab-installations">
        <div class="device-admin-filter">
          <label class="device-admin-select">${icon("building-2")}<select data-device-company aria-label="Empresa" disabled><option value="">Selecione uma empresa</option></select></label>
          <button type="button" class="btn btn-light" data-device-more-companies>Carregar empresas</button>
          <button type="button" class="btn btn-light" data-device-refresh aria-label="Atualizar instalações">${icon("refresh-cw")}<span>Atualizar</span></button>
        </div>
        <p class="device-admin-feedback" data-device-companies-feedback role="status"></p>
        <section class="device-admin-coverage" data-device-coverage aria-labelledby="device-admin-coverage-title" hidden>
          <div class="device-admin-coverage-head"><h3 id="device-admin-coverage-title">Empresas</h3>
            <p data-device-coverage-summary></p></div>
          <div class="device-admin-records" data-device-coverage-list></div>
          <p class="device-admin-feedback" data-device-coverage-feedback role="status"></p>
          <button type="button" class="btn btn-light device-admin-more" data-device-more-coverage hidden>Mais empresas</button>
          <h3 class="device-admin-coverage-installations">Instalações</h3>
        </section>
        <section class="device-admin-policy-head" data-device-discount-company hidden aria-label="Liberação de desconto nesta empresa">
          <div><h3>Desconto por produto</h3><p data-device-discount-state></p></div>
          <button class="btn btn-light" type="button" data-device-discount-action></button>
          <p class="device-admin-feedback" data-device-discount-feedback role="status"></p>
        </section>
        <section class="device-admin-policy-head device-admin-store-pilot" data-device-store-pilot hidden aria-label="Loja Online nesta empresa">
          <div><h3>Loja Online (piloto)</h3><p data-device-store-pilot-state></p><div class="device-admin-pilot-list" data-device-store-pilot-list></div></div>
          <button class="btn btn-light" type="button" data-device-store-pilot-save>Salvar liberação</button>
          <p class="device-admin-feedback" data-device-store-pilot-feedback role="status"></p>
        </section>
        <div class="device-admin-records" data-device-list></div>
        <p class="device-admin-feedback" data-device-list-feedback role="status"></p>
        <button type="button" class="btn btn-light device-admin-more" data-device-more-installations hidden>Mais instalações</button>
      </section>
      <section class="device-admin-panel" id="device-admin-policy" data-device-panel="policy" role="tabpanel" aria-labelledby="device-admin-tab-policy" hidden>
        <div class="device-admin-policy-head"><div><h3>Política de atualização</h3>
          <p>Aplique atualizações automáticas ou obrigatórias ao público escolhido. Cada gravação cria uma nova revisão.</p></div>
          <span class="device-admin-revision" data-device-revision></span>
          <button type="button" class="btn btn-light" data-device-reload-policy>${icon("refresh-cw")} Recarregar</button></div>
        <form hidden>
          <fieldset class="device-admin-form-fields">
            <div class="device-admin-fields">
              <label>Versão de referência<input name="targetVersion" maxlength="17" placeholder="Automática" autocomplete="off" inputmode="decimal"></label>
              <label>Atualização<select name="updateMode"><option value="optional">Opcional</option>
                <option value="automatic">Automática</option><option value="required">Obrigatória</option></select></label>
            </div>
            <p class="device-admin-hint" data-device-reference-hint></p>
            <fieldset class="device-admin-group" data-device-audience hidden><legend>Alcance da atualização</legend>
              <label>Aplicar a<select name="updateAudience"><option value="selected">Empresas do piloto</option>
                <option value="all">Todas as empresas</option></select></label>
              <div class="device-admin-scopes" data-device-update-scopes hidden>
                <div class="device-admin-filter"><label class="device-admin-select">${icon("building-2")}<select data-device-update-scope-company aria-label="Empresa e geração do piloto" disabled></select></label>
                  <button type="button" class="btn btn-light" data-device-add-update-scope disabled>Adicionar</button>
                  <button type="button" class="btn btn-light" data-device-more-companies>Carregar empresas</button></div>
                <p class="device-admin-feedback" data-device-update-scopes-feedback role="status"></p>
                <ul class="device-admin-scope-list" data-device-update-scope-list></ul>
              </div>
            </fieldset>
            <fieldset class="device-admin-group"><legend>Desconto por produto</legend>
              <div class="device-admin-fields">
                <label>Versão mínima<input name="minVersion" maxlength="17" placeholder="242.17" autocomplete="off" inputmode="decimal"></label>
                <label>Prazo (horário local)<input type="datetime-local" name="deadlineAt"></label>
              </div>
              <label>Liberação<select name="itemDiscountMode">
                <option value="inherit">Herdar liberação atual</option><option value="disabled">Pausar</option>
                <option value="pilot">Piloto por empresa</option><option value="selected">Empresas selecionadas</option>
                <option value="compatible">Empresas com compatibilidade confirmada</option><option value="general">Liberação geral com verificação de compatibilidade</option>
              </select></label>
              <div class="device-admin-scopes" data-device-scopes hidden>
                <div class="device-admin-filter"><label class="device-admin-select">${icon("building-2")}<select data-device-scope-company aria-label="Empresa e geração" disabled></select></label>
                  <button type="button" class="btn btn-light" data-device-add-scope disabled>Adicionar</button>
                  <button type="button" class="btn btn-light" data-device-more-companies>Carregar empresas</button></div>
                <p class="device-admin-feedback" data-device-scopes-feedback role="status"></p>
                <ul class="device-admin-scope-list" data-device-scope-list></ul>
              </div>
            </fieldset>
            <div class="device-admin-save"><button type="submit" class="btn btn-primary" data-device-save>${icon("save")} Salvar política</button></div>
          </fieldset>
        </form>
        <p class="device-admin-feedback" data-device-policy-feedback role="status"></p>
      </section>
    </section>`;
  }

  function bind(root = document.querySelector("[data-device-admin-page]")) {
    if (!root || !canAdmin()) return false;
    const state = active = {
      root, uid: window.FirebaseSession?.user?.uid, companyId: "", companies: storagePage(),
      installations: storagePage(), coverage: storagePage(), scopes: new Set(), updateScopes: new Set(),
      revision: null, policy: null, published: null, reference: undefined,
      policiesEnabled: undefined, policyBusy: false, saving: false,
    };
    select(state, "[data-device-company]").onchange = event => selectCompany(state, event.target.value);
    for (const query of ["[data-device-scope-company]", "[data-device-update-scope-company]", "[name=itemDiscountMode]",
      "[name=updateMode]", "[name=updateAudience]"]) select(state, query).onchange = () => patchScopes(state);
    select(state, "[data-device-more-coverage]").onclick = () => void loadCoverage(state);
    select(state, "[data-device-more-installations]").onclick = () => void loadInstallations(state);
    select(state, "[data-device-discount-action]").onclick = () => void updateCompanyDiscount(state);
    select(state, "[data-device-store-pilot-save]").onclick = () => void saveStorePilot(state);
    select(state, "[data-device-store-pilot-list]").onchange = event => {
      const box = event.target.closest("[data-device-store-pilot-feature]");
      if (box) toggleStorePilot(state, box.dataset.deviceStorePilotFeature, box.checked);
    };
    select(state, "[data-device-refresh]").onclick = () => { if (state.companyId) selectCompany(state, state.companyId); };
    for (const button of root.querySelectorAll("[data-device-more-companies]")) button.onclick = () => void loadCompanies(state);
    select(state, "[data-device-reload-policy]").onclick = () => void loadPolicy(state);
    for (const config of Object.values(scopeKinds)) {
      select(state, config.add).onclick = () => {
        const picker = select(state, config.picker);
        const company = state.companies.rows.find(row => row.businessId === picker.value);
        if (!company?.active || !Number.isSafeInteger(company.workspaceGeneration) || company.workspaceGeneration < 0) return;
        const scopes = state[config.set];
        scopes.add(`${company.businessId}:${company.workspaceGeneration}`);
        patchScopes(state);
        picker.focus();
        select(state, config.feedback).textContent = `${scopes.size} ${scopes.size === 1 ? "escopo selecionado" : "escopos selecionados"}.`;
      };
      select(state, config.list).onclick = event => {
        const remove = event.target.closest("[data-device-remove-scope]");
        if (!remove || state.saving) return;
        state[config.set].delete(remove.dataset.deviceRemoveScope);
        patchScopes(state);
        select(state, config.picker).focus();
        select(state, config.feedback).textContent = "Escopo removido.";
      };
    }
    select(state, "form").onsubmit = event => {
      event.preventDefault();
      void savePolicy(state);
    };
    root.onclick = event => {
      const tab = event.target.closest("[data-device-tab]");
      if (tab) showTab(state, tab.dataset.deviceTab);
    };
    root.onkeydown = event => {
      if (!event.target.matches("[data-device-tab]") || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const name = event.key === "Home" ? "installations" : event.key === "End" ? "policy"
        : event.target.dataset.deviceTab === "policy" ? "installations" : "policy";
      showTab(state, name, true);
    };
    patchInstallations(state);
    patchCoverage(state);
    void loadPolicy(state);
    void loadCompanies(state);
    return true;
  }

  // Compatibilidade com chamadas antigas: o painel agora é uma página.
  function open() {
    if (!canAdmin()) return false;
    window.Router?.ir?.("dispositivos");
    return true;
  }

  function syncNavigation() {
    const allowed = canAdmin();
    document.querySelectorAll('[data-route="dispositivos"]').forEach(link => {
      link.hidden = !allowed;
      link.setAttribute("aria-hidden", String(!allowed));
    });
  }

  addEventListener("firebase-session-cleared", () => { active = null; syncNavigation(); });
  addEventListener("business-context-changed", () => { syncNavigation(); if (active) current(active); });
  addEventListener("firebase-auth-ready", syncNavigation);
  addEventListener("veconi-pwa-update-state", () => { if (active && current(active)) patchOverview(active); });
  window.DeviceManagementAdmin = Object.freeze({ render, bind, open, syncNavigation, canAccess: canAdmin });
})();
