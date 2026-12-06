(() => {
  "use strict";

  const has = permission => window.TeamAccess?.has?.(permission) === true;
  const owner = () => window.BusinessContext?.get?.().role === "owner";
  // Preços e campanha de resgate só aparecem para empresa com os resgates liberados no painel master (o servidor confere de novo).
  const granted = () => window.StoreCustomerAccessAdmin?.features?.()?.onlineLoyalty === true;
  const canSetCampaign = () => granted() && (owner() || has("settings.manage") && window.BusinessContext?.get?.().spaceAccess === "all");
  const canSetOffer = () => granted() && (owner() || has("products.edit"));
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

  const OFFER_LIMIT = 50;
  const OFFER_PAGE = 25;
  const offerKey = ({productId, variantId}) => JSON.stringify([productId, variantId ?? null]);
  const normalize = text => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const currency = new Intl.NumberFormat("pt-BR", {style: "currency", currency: "BRL"});
  const pointsLabel = value => value === null ? "Sem resgate" : `${value.toLocaleString("pt-BR")} ${value === 1 ? "ponto" : "pontos"}`;
  const canSetBulkOffers = () => canSetOffer();

  function confirmedRows(data, requested) {
    if (!Array.isArray(data?.items) || data.items.length !== requested.length)
      throw Error("O servidor não confirmou todas as ofertas.");
    const entries = new Map(data.items.map(row => [offerKey(row), row]));
    for (const item of requested) {
      const row = entries.get(offerKey(item));
      if (!row || typeof row.editable !== "boolean" ||
          !(row.revision === null || typeof row.revision === "string" && row.revision) ||
          !(row.offer === null || Number.isSafeInteger(row.offer?.unitPoints) && row.offer.unitPoints > 0))
        throw Error("O servidor retornou uma oferta incompleta.");
    }
    return entries;
  }

  function openBulkOffers({root, trigger, spaceId, spaceName, offers, current, onSaved}) {
    if (!root?.isConnected || !spaceId || !canSetBulkOffers() || root.querySelector("[data-loyalty-bulk-dialog]")) return;
    const origin = capture();
    const rows = offers.map((row, index) => ({...row, id: index, key: offerKey(row), search: normalize([row.name,row.variant,row.category,row.search].join(" "))}));
    const categories = [...new Set(rows.map(row => row.category))].sort((a,b) => a.localeCompare(b,"pt-BR"));
    const values = new Map(), selected = new Set(), edits = new Map();
    let page = 0, command = "", preview = null, retryPage = false, retrySave = null, load = 0;
    const dialog = document.createElement("dialog");
    dialog.className = "lo-points-dialog";
    dialog.dataset.loyaltyBulkDialog = "";
    dialog.setAttribute("aria-labelledby","lo-points-title");
    dialog.innerHTML = `
      <header class="lo-points-head">
        <div><p class="lo-points-space">${esc(spaceName)}</p><h2 id="lo-points-title">Preços em pontos</h2></div>
        <button type="button" class="lo-icon-btn" data-points-bulk="close" aria-label="Fechar" autofocus>×</button>
      </header>
      <div class="lo-points-body">
        <div class="lo-points-edit">
          <p>O preço em pontos acompanha o item nos espaços em que ele é compartilhado. Cada vitrine muda ao ser publicada.</p>
          <div class="lo-points-filters">
            <label>Buscar item<input type="search" data-points-search placeholder="Produto, código ou variação" autocomplete="off"></label>
            <label>Categoria<select data-points-category><option value="">Todas as categorias</option>${categories.map(value=>`<option>${esc(value)}</option>`).join("")}</select></label>
          </div>
          <div class="lo-points-tools">
            <div class="lo-points-selection">
              <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="select">Selecionar página</button>
              <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="clear">Limpar seleção</button>
            </div>
            <label for="lo-points-multiplier">Pontos por R$ 1<input id="lo-points-multiplier" data-points-multiplier type="text" inputmode="decimal" placeholder="Ex.: 10" maxlength="12"></label>
            <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="suggest">Sugerir preços</button>
            <small>Arredondamento para cima. Confira os valores antes de salvar.</small>
          </div>
          <div class="lo-points-lines" data-points-lines></div>
          <div class="lo-points-pagination">
            <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="previous">Anterior</button>
            <span data-points-page aria-live="polite"></span>
            <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="next">Próxima</button>
          </div>
        </div>
        <section class="lo-points-review" data-points-review hidden></section>
      </div>
      <footer class="lo-points-foot">
        <p role="status" data-points-status></p>
        <div class="lo-points-footer-actions">
          <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="retry" hidden>Consultar novamente</button>
          <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="discard" hidden>Descartar e fechar</button>
          <button type="button" class="lo-btn lo-btn-quiet" data-points-bulk="back" hidden>Voltar à edição</button>
          <button type="button" class="lo-btn lo-btn-primary" data-points-bulk="review" disabled>Revisar alterações</button>
          <button type="button" class="lo-btn lo-btn-primary" data-points-bulk="save" hidden>Salvar preços no rascunho</button>
        </div>
      </footer>`;
    const get = selector => dialog.querySelector(selector);
    const action = key => get(`[data-points-bulk="${key}"]`);
    const status = get("[data-points-status]"), lines = get("[data-points-lines]"), search = get("[data-points-search]");
    const category = get("[data-points-category]"), review = get("[data-points-review]");
    const valid = () => {
      if (!dialog.isConnected) return false;
      try { assertCurrent(origin); return current() && canSetBulkOffers(); } catch { return false; }
    };
    const filtered = () => {
      const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
      return rows.filter(row => (!category.value || row.category === category.value) && terms.every(term => row.search.includes(term)));
    };
    const pageRows = () => filtered().slice(page * OFFER_PAGE, (page + 1) * OFFER_PAGE);
    const message = text => { status.textContent = text; };
    const valueOf = row => values.get(row.key)?.offer?.unitPoints ?? null;
    const displayName = row => row.variant ? `${row.name} · ${row.variant}` : row.name;
    const reference = ({productId,variantId}) => ({productId,variantId:variantId ?? null});

    function refreshControls() {
      const total = filtered().length;
      get("[data-points-page]").textContent = total ? `${page * OFFER_PAGE + 1}–${Math.min((page + 1) * OFFER_PAGE,total)} de ${total}` : "Nenhum item";
      action("previous").disabled = page === 0;
      action("next").disabled = (page + 1) * OFFER_PAGE >= total;
      action("clear").disabled = selected.size === 0 || Boolean(command);
      const visible = pageRows();
      action("select").disabled = selected.size >= OFFER_LIMIT || !visible.some(row => values.get(row.key)?.editable && !selected.has(row.key)) || Boolean(command);
      action("suggest").disabled = selected.size === 0 || Boolean(command);
      action("review").hidden = Boolean(preview);
      action("review").disabled = !edits.size || Boolean(command) || Boolean(retrySave);
      action("retry").hidden = !retryPage && !retrySave;
      action("retry").disabled = Boolean(command);
      action("back").hidden = !preview;
      action("back").disabled = Boolean(command) || Boolean(retrySave);
      action("save").hidden = !preview;
      action("save").disabled = Boolean(command) || Boolean(retrySave) || !preview?.length;
      action("close").disabled = command === "save";
      action("discard").disabled = command === "save";
      action("review").textContent = edits.size ? `Revisar ${edits.size} ${edits.size === 1 ? "alteração" : "alterações"}` : "Revisar alterações";
      action("clear").textContent = selected.size ? `Limpar seleção (${selected.size})` : "Limpar seleção";
    }

    function paintRows() {
      const visible = pageRows();
      if (!visible.length) lines.innerHTML = '<p class="lo-points-empty">Nenhum produto físico com controle de estoque nestes filtros.</p>';
      else lines.innerHTML = `<ul role="list">${visible.map(row => {
        const confirmed = values.get(row.key);
        const editable = confirmed?.editable === true && !command;
        const checking = !confirmed;
        const points = edits.has(row.key) ? edits.get(row.key).raw : valueOf(row) ?? "";
        const rowLabel = esc(displayName(row));
        return `<li class="lo-points-line">
          <label class="lo-points-item">
            <input type="checkbox" aria-label="Selecionar ${rowLabel}" data-points-pick="${row.id}" ${selected.has(row.key) ? "checked" : ""} ${editable ? "" : "disabled"}>
            <span><strong>${esc(row.name)}</strong><small>${esc([row.variant,row.category].filter(Boolean).join(" · "))}</small><small>${row.selected ? "Na vitrine do rascunho" : "Fora da vitrine do rascunho"}</small></span>
          </label>
          <span class="lo-points-money"><small>Em reais</small><b>${Number.isFinite(row.price) ? currency.format(row.price) : "A conferir"}</b></span>
          <label class="lo-points-unit"><small>Pontos por unidade</small><input type="text" inputmode="numeric" maxlength="16" data-points-price="${row.id}" aria-label="Pontos por unidade de ${rowLabel}" aria-invalid="${edits.has(row.key) && edits.get(row.key).value === undefined}" value="${esc(points)}" placeholder="${checking ? "Consultando" : "Sem resgate"}" ${editable ? "" : "disabled"}>${confirmed && !confirmed.editable ? '<small>Disponível somente para consulta</small>' : ""}</label>
        </li>`;
      }).join("")}</ul><p class="lo-note">Um campo em branco desativa o resgate deste item.</p>`;
      refreshControls();
    }

    function setEdit(row, raw) {
      if (!values.get(row.key)?.editable) return false;
      const value = raw === "" ? null : Number(raw);
      if (value === null || /^\d+$/.test(raw) && Number.isSafeInteger(value) && value > 0) {
        if (value === valueOf(row)) edits.delete(row.key);
        else if (edits.has(row.key) || edits.size < OFFER_LIMIT) edits.set(row.key,{raw,value});
        else return false;
      } else if (edits.has(row.key) || edits.size < OFFER_LIMIT) edits.set(row.key,{raw});
      else return false;
      return true;
    }

    async function fetchRows(items) {
      const requested = items.map(reference);
      const data = await call(origin,"manageOnlineLoyaltyConfig",{action:"listOffers",spaceId,items:requested});
      return confirmedRows(data, requested);
    }

    async function showPage() {
      if (!valid()) return close(true);
      const ticket = ++load, missing = pageRows().filter(row => !values.has(row.key));
      retryPage = false;
      paintRows();
      if (!missing.length) { message(""); return; }
      message("Consultando os preços em pontos…");
      try {
        const confirmed = await fetchRows(missing);
        if (ticket !== load) return;
        if (!valid()) return close(true);
        confirmed.forEach((value,key) => values.set(key,value));
        message("");
      } catch (error) {
        if (ticket !== load) return;
        if (!valid()) return close(true);
        retryPage = true;
        message(error?.message || "Não foi possível consultar estes preços.");
      }
      paintRows();
    }

    function showReview() {
      if (!valid()) return close(true);
      if (!edits.size || retrySave) return;
      if ([...edits.values()].some(edit => edit.value === undefined)) {
        message("Use um número inteiro positivo ou deixe o preço em branco.");
        return;
      }
      load++;
      preview = rows.filter(row => edits.has(row.key)).map(row => {
        const entry = values.get(row.key);
        return {row, previous: entry.offer?.unitPoints ?? null, unitPoints: edits.get(row.key).value, expectedRevision: entry.revision};
      });
      review.innerHTML = `<h3 tabindex="-1">Revise os preços antes de salvar</h3><p>Esta ação salva o rascunho. A publicação da Loja Online é uma etapa separada.</p>
        <ul role="list">${preview.map(({row,previous,unitPoints})=>`<li><strong>${esc(displayName(row))}</strong><span>${pointsLabel(previous)} → <b>${pointsLabel(unitPoints)}</b></span></li>`).join("")}</ul>`;
      get(".lo-points-edit").hidden = true;
      review.hidden = false;
      review.querySelector("h3").focus();
      message("");
      refreshControls();
    }

    function hideReview() {
      preview = null;
      get(".lo-points-edit").hidden = false;
      review.hidden = true;
      paintRows();
      search.focus();
    }

    async function reconcile(attempt) {
      if (!valid()) return close(true);
      command = "read";
      message("Conferindo os valores registrados no servidor…");
      refreshControls();
      try {
        const confirmed = await fetchRows(attempt.map(({row}) => row));
        if (!valid()) return close(true);
        let removed = 0;
        for (const {row,unitPoints} of attempt) {
          const entry = confirmed.get(row.key);
          values.set(row.key,entry);
          if (!entry.editable) { edits.delete(row.key); selected.delete(row.key); removed++; }
          else if (valueOf(row) === unitPoints) edits.delete(row.key);
        }
        retrySave = null;
        hideReview();
        if (removed) message(`${removed} ${removed === 1 ? "item deixou" : "itens deixaram"} de permitir edição. Revise as alterações restantes.`);
        else if (edits.size) message("Preços atuais consultados. Revise novamente antes de salvar.");
        else { onSaved?.(); message("Os preços escolhidos estão confirmados. Publique a loja para atualizar a vitrine."); }
      } catch (error) {
        if (valid()) message(error?.message || "Ainda não foi possível conferir os preços.");
      } finally {
        command = "";
        if (valid()) paintRows();
      }
    }

    async function save() {
      if (!valid()) return close(true);
      if (!preview || command || retrySave) return;
      const attempt = preview;
      const items = attempt.map(({row,unitPoints,expectedRevision})=>({...reference(row),unitPoints,expectedRevision}));
      command = "save";
      message("Aguardando confirmação dos preços…");
      refreshControls();
      try {
        const data = await call(origin,"manageOnlineLoyaltyConfig",{action:"setOffers",spaceId,items});
        if (!valid()) return close(true);
        const confirmed = confirmedRows(data,items);
        if (items.some(item => (confirmed.get(offerKey(item)).offer?.unitPoints ?? null) !== item.unitPoints || !confirmed.get(offerKey(item)).editable))
          throw Error("O servidor não confirmou o lote completo.");
        confirmed.forEach((value,key) => { values.set(key,value); edits.delete(key); selected.delete(key); });
        hideReview();
        onSaved?.();
        message("Preços confirmados no rascunho. Publique a loja para atualizar a vitrine.");
      } catch (error) {
        if (!valid()) return close(true);
        retrySave = attempt;
        message(error?.message ? `${error.message} Consulte os preços antes de tentar novamente.` : "Sem confirmação do lote. Consulte novamente antes de salvar.");
      } finally {
        command = "";
        if (valid()) paintRows();
      }
    }

    function suggest() {
      const raw = get("[data-points-multiplier]").value.trim();
      if (!/^\d+(?:[,.]\d{1,6})?$/.test(raw)) { message("Informe quantos pontos valem R$ 1."); return; }
      const [integer,fraction=""] = raw.replace(",",".").split(".");
      const denominator = 100n * (10n ** BigInt(fraction.length));
      const numerator = BigInt(integer+fraction);
      if (!numerator) { message("Use um multiplicador maior que zero."); return; }
      const candidates = rows.filter(row => selected.has(row.key) && values.get(row.key)?.editable);
      const suggested = candidates.map(row => {
        const cents = Math.round(row.price*100);
        if (!Number.isSafeInteger(cents) || cents <= 0) return null;
        const value = Number((BigInt(cents)*numerator+denominator-1n)/denominator);
        return Number.isSafeInteger(value) && value > 0 ? value : null;
      });
      if (suggested.some(value => value === null)) { message("Há preços em reais indisponíveis ou sugestões fora do limite. Revise a seleção."); return; }
      const changes = new Set([...edits.keys(),...candidates.filter((row,i)=>suggested[i]!==valueOf(row)).map(row=>row.key)]);
      if (changes.size > OFFER_LIMIT) { message("Revise e salve até 50 alterações por lote."); return; }
      candidates.forEach((row,i)=>setEdit(row,String(suggested[i])));
      paintRows();
      message("Sugestões preenchidas. Confira os preços e revise as alterações.");
    }

    function close(force = false) {
      if (command === "save" && !force) return;
      if (edits.size && !force) {
        action("discard").hidden = false;
        message("Você tem preços que ainda não foram confirmados.");
        action("discard").focus();
        return;
      }
      lifecycle.abort();
      if (dialog.open) dialog.close();
      dialog.remove();
      if (trigger?.isConnected) trigger.focus();
    }
    function changePage(next) {
      page = next;
      get(".lo-points-body").scrollTop = 0;
      void showPage();
    }
    search.addEventListener("input",() => changePage(0));
    category.addEventListener("change",() => changePage(0));
    dialog.addEventListener("input",event=>{
      const field = event.target;
      if (!field.matches("[data-points-price]")) return;
      const row = rows[Number(field.dataset.pointsPrice)];
      if (!setEdit(row,field.value)) {
        field.value = edits.get(row.key)?.raw ?? valueOf(row) ?? "";
        message("Revise e salve até 50 alterações por lote.");
      }
      field.setAttribute("aria-invalid",String(edits.has(row.key) && edits.get(row.key).value === undefined));
      refreshControls();
    });
    dialog.addEventListener("change",event=>{
      const input = event.target;
      if (!input.matches("[data-points-pick]")) return;
      const row = rows[Number(input.dataset.pointsPick)];
      if (!input.checked) selected.delete(row.key);
      else if (selected.size < OFFER_LIMIT) selected.add(row.key);
      else { input.checked = false; message("Selecione até 50 itens por vez."); }
      refreshControls();
    });
    dialog.addEventListener("cancel",event=>{ event.preventDefault(); close(); });
    action("close").onclick = () => close();
    action("discard").onclick = () => close(true);
    action("review").onclick = showReview;
    action("back").onclick = hideReview;
    action("save").onclick = () => void save();
    action("retry").onclick = () => { void (retrySave ? reconcile(retrySave) : showPage()); };
    action("suggest").onclick = suggest;
    action("clear").onclick = () => { selected.clear(); paintRows(); };
    action("select").onclick = () => {
      for (const row of pageRows()) if (values.get(row.key)?.editable && selected.size < OFFER_LIMIT) selected.add(row.key);
      paintRows();
    };
    action("previous").onclick = () => changePage(page-1);
    action("next").onclick = () => changePage(page+1);
    const lifecycle = new AbortController();
    root.append(dialog);
    dialog.showModal();
    const cancelIfStale = () => { if (!valid()) close(true); };
    window.addEventListener("hashchange",()=>close(true),{signal:lifecycle.signal});
    window.addEventListener("business-context-changed",cancelIfStale,{signal:lifecycle.signal});
    window.addEventListener("beforeunload",event=>{
      if(dialog.isConnected && (edits.size || command==="save")) {
        event.preventDefault();
        event.returnValue = "";
      }
    },{signal:lifecycle.signal});
    void showPage();
  }

  window.OnlineLoyaltyAdmin = Object.freeze({
    capture, assertCurrent, call, canSetCampaign, canManageOrder, canCancelOrder, openCampaign, offerMarkup, bindOffer,
    canSetBulkOffers, openBulkOffers,
  });
})();
