(() => {
  "use strict";

  const has = permission => window.TeamAccess?.has?.(permission) === true;
  const owner = () => window.BusinessContext?.get?.().role === "owner";
  const canSetCampaign = () => owner() || has("settings.manage") && window.BusinessContext?.get?.().spaceAccess === "all";
  const canSetOffer = () => owner() || has("products.edit");
  const canManageOrder = () => owner() || has("sales.create") && has("sales.viewAll");
  const canCancelOrder = () => canManageOrder() && (owner() || has("sales.cancel"));
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);

  function capture() {
    const origin = window.WorkspaceRuntime?.capture?.();
    const session = window.FirebaseSession;
    if (!origin?.businessId || !session?.user?.uid || session.user.uid !== origin.uid || session.businessId !== origin.businessId)
      throw Error("Aguarde a confirmação da sessão da empresa.");
    return origin;
  }

  function assertCurrent(origin) {
    if (capture() !== origin) throw Error("A sessão da empresa mudou. Abra novamente para continuar.");
  }

  async function call(origin, name, params) {
    assertCurrent(origin);
    if (!navigator.onLine) throw Error("Conecte-se à internet para consultar ou salvar o resgate.");
    if (typeof window.FirebaseCallable !== "function") throw Error("Serviço de resgates indisponível. Tente novamente.");
    const result = await window.FirebaseCallable(name, {
      ...params,
      businessId: origin.businessId,
      workspaceGeneration: origin.workspaceGeneration,
    });
    assertCurrent(origin);
    return result?.data;
  }

  function configFields(kind, inputHtml) {
    const campaign = kind === "campaign";
    return `<div class="field">
      <label>${campaign ? "Campanha de pontos" : "Pontos por unidade"}${inputHtml}</label>
      <small>${campaign ? "Selecione um programa de pontos ativo para aceitar resgates na Loja Online." : "Deixe em branco para desativar o resgate deste item. Publique a loja para atualizar a oferta na vitrine."}</small>
    </div>
    <div class="actions">
      <button type="button" class="btn btn-primary" data-loyalty-save disabled>${campaign ? "Salvar campanha da loja" : "Salvar preço em pontos"}</button>
      <button type="button" class="btn btn-light" data-loyalty-retry hidden>Consultar novamente</button>
    </div>
    <p class="muted" role="status" data-loyalty-status></p>`;
  }

  function bindConfig(section, action, subject, readValue, writeValue) {
    const allowed = action === "setCampaign" ? canSetCampaign : canSetOffer;
    const input = section.querySelector("[data-loyalty-value]");
    const save = section.querySelector("[data-loyalty-save]");
    const retry = section.querySelector("[data-loyalty-retry]");
    const status = section.querySelector("[data-loyalty-status]");
    let origin, busy = false, confirmed = false;

    function update() {
      input.disabled = busy || !confirmed;
      save.disabled = busy || !confirmed;
      retry.hidden = busy || confirmed;
    }

    async function request(op, value) {
      if (!section.isConnected || busy) return;
      busy = true;
      if (op === "get") confirmed = false;
      status.textContent = op === "get" ? "Consultando configuração da loja…" : "Aguardando confirmação da loja…";
      update();
      try {
        if (!allowed()) throw Error("Seu acesso à configuração mudou.");
        origin ||= capture();
        const data = await call(origin, "manageOnlineLoyaltyConfig", {
          ...subject,
          action: op,
          ...(op === "setCampaign" ? {campaignId: value} : op === "setOffer" ? {unitPoints: value} : {}),
        });
        if (!section.isConnected) return;
        if (!allowed()) throw Error("Seu acesso à configuração mudou.");
        const confirmedValue = readValue(data);
        if (op !== "get" && confirmedValue !== value) throw Error("O servidor não confirmou a alteração.");
        writeValue(input, confirmedValue);
        confirmed = true;
        status.textContent = op === "get" ? "Configuração atual da loja." : action === "setOffer"
          ? "Preço em pontos confirmado. Publique a loja para atualizar a vitrine."
          : "Alteração confirmada.";
      } catch (error) {
        if (!section.isConnected) return;
        confirmed = false;
        status.textContent = op === "get"
          ? (error?.message || "Não foi possível consultar a configuração.")
          : "Alteração sem confirmação. Consulte a configuração antes de tentar novamente.";
      } finally {
        busy = false;
        if (section.isConnected) update();
      }
    }

    save.addEventListener("click", () => {
      const raw = input.value;
      const value = action === "setCampaign" ? raw || null : raw === "" ? null : Number(raw);
      if (value !== null && action === "setOffer" && (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1)) {
        status.textContent = "Informe um número inteiro positivo de pontos ou deixe em branco.";
        input.focus();
        return;
      }
      void request(action, value);
    });
    retry.addEventListener("click", () => void request("get"));
    input.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (!save.disabled) save.click();
    });
    return () => void request("get");
  }

  function readCampaign(data) {
    if (!data || !(data.campaignId === null || typeof data.campaignId === "string"))
      throw Error("A loja não confirmou a campanha atual.");
    return data.campaignId;
  }

  function openCampaign(trigger) {
    if (!canSetCampaign()) return;
    const modal = document.querySelector("#modal");
    if (!modal) return;
    const campaigns = window.Campanhas?.listar?.() || [];
    const eligible = campaigns.filter(c => c.type === "points" && c.published === true && window.Campanhas.status(c) === "ativa");
    modal.innerHTML = `<div class="modal-bg">
      <section class="modal-box online-loyalty-config" role="dialog" aria-modal="true" aria-labelledby="online-loyalty-title">
        <header class="modal-head"><h3 id="online-loyalty-title">Resgate na Loja Online</h3><button type="button" class="icon-btn close" aria-label="Fechar">×</button></header>
        <div class="modal-body">${configFields("campaign", `<select data-loyalty-value disabled><option value="">Sem campanha vinculada</option>${eligible.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select>`)}</div>
      </section></div>`;
    const dialog = modal.querySelector("section");
    const close = dialog.querySelector(".close");
    close.onclick = () => { modal.innerHTML = ""; trigger?.focus(); };
    dialog.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.stopPropagation(); close.click(); }
    });
    close.focus();
    const load = bindConfig(dialog, "setCampaign", {}, readCampaign, (select, value) => {
      select.querySelector("[data-current-campaign]")?.remove();
      if (value && !Array.from(select.options).some(option => option.value === value)) {
        const current = campaigns.find(c => c.id === value);
        const option = new Option(current ? `${current.name} · indisponível` : "Campanha vinculada · indisponível", value);
        option.dataset.currentCampaign = "true";
        option.disabled = true;
        select.add(option);
      }
      select.value = value || "";
    });
    load();
  }

  function offerMarkup(productId, product) {
    if (product.itemKind === "service" || product.productType === "recurring" || !canSetOffer()) return "";
    if (!productId) return '<p class="muted">Após cadastrar o item, reabra a edição para definir o preço em pontos da Loja Online.</p>';
    return `<details class="product-form-section online-loyalty-config" data-loyalty-offer>
      <summary>Preço em pontos na Loja Online</summary>
      ${configFields("offer", '<input data-loyalty-value type="text" inputmode="numeric" disabled>')}
    </details>`;
  }

  function bindOffer(root, productId, variantId) {
    const details = root.querySelector("[data-loyalty-offer]");
    if (!details || !productId) return;
    const load = bindConfig(details, "setOffer", {productId, ...(variantId ? {variantId} : {})}, data => {
      if (data?.offer === null) return null;
      if (!Number.isSafeInteger(data?.offer?.unitPoints) || data.offer.unitPoints < 1)
        throw Error("A loja não confirmou o preço em pontos.");
      return data.offer.unitPoints;
    }, (input, value) => { input.value = value ?? ""; });
    details.addEventListener("toggle", () => { if (details.open) load(); });
  }

  window.OnlineLoyaltyAdmin = Object.freeze({
    capture, assertCurrent, call, canSetCampaign, canManageOrder, canCancelOrder, openCampaign, offerMarkup, bindOffer,
  });
})();
