(() => {
  "use strict";

  const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2, useGrouping: false });
  const unitAmount = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  const money = cents => currency.format(cents / 100);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
  const bindings = new WeakMap();
  let editorSequence = 0;

  const itemNet = line => (line.baseCents ?? line.totalCents) - (line.itemDiscountCents ?? 0);

  function summary(item, line, showPrice = false) {
    if (!line) return "";
    const liquid = money(itemNet(line));
    if (!item?.descontoItem || line.itemDiscountCents <= 0) return showPrice ? `<strong>${liquid}</strong>` : "";
    return `<s aria-label="Original: ${money(line.baseCents)}">${money(line.baseCents)}</s>`
      + `<span class="sale-item-discount-saving" aria-label="Desconto do item: ${money(line.itemDiscountCents)}">−${money(line.itemDiscountCents)}</span>`
      + (showPrice ? `<strong aria-label="Após desconto do item: ${liquid}">${liquid}</strong>` : "");
  }

  const triggerLabel = item => `${item.descontoItem ? "Editar" : "Adicionar"} desconto de ${item.nome || "produto"}`;
  const inputLabel = type => type === "amount" ? "Desconto em reais por unidade" : "Desconto em porcentagem";

  function markup(item, key, line, allowEdit, showPrice = false) {
    const label = escape(triggerLabel(item));
    const trigger = allowEdit
      ? `<button type="button" class="sale-item-discount-trigger" data-item-discount-toggle="${escape(key)}" aria-expanded="false" aria-label="${label}" title="${label}"${item.descontoItem ? " data-item-discount-active" : ""}><i data-lucide="tag" aria-hidden="true"></i></button>`
      : "";
    return `<span class="sale-item-discount-slot">${trigger}<span class="sale-item-discount-values" data-item-discount-values${showPrice ? ' data-show-item-price' : ''}>${summary(item, line, showPrice)}</span></span>`;
  }

  function parseDiscount(type, input) {
    const text = input.trim().replace(",", ".");
    if (!text) throw Error("Informe o valor do desconto.");
    if (text.startsWith("-")) throw Error("O desconto não pode ser negativo.");
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text))
      throw Error("Use um número com até duas casas decimais.");
    const [whole, fraction = ""] = text.split(".");
    const value = Number(whole || 0) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(value)) throw Error("Informe um valor de desconto válido.");
    if (type === "percent" && value > 10000) throw Error("O desconto deve ser de até 100%.");
    return value > 0 ? { type, value } : null;
  }

  function bind(host, api) {
    if (!host) return;
    if (bindings.has(host)) {
      bindings.get(host).api = api;
      return;
    }
    const state = { api, editor: null, trigger: null, key: null };
    bindings.set(host, state);

    function close(focus = true) {
      const trigger = state.trigger;
      state.editor?.remove();
      state.editor = state.trigger = state.key = null;
      trigger?.setAttribute("aria-expanded", "false");
      trigger?.removeAttribute("aria-controls");
      if (focus && trigger?.isConnected) trigger.focus();
    }

    function feedback(message, line = null) {
      const error = state.editor.querySelector("[data-item-discount-error]");
      const preview = state.editor.querySelector("[data-item-discount-preview]");
      const input = state.editor.querySelector("input");
      error.textContent = message;
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
      preview.textContent = line ? `Original ${money(line.baseCents ?? line.totalCents)} · Após desconto do item ${money(itemNet(line))}` : "";
    }

    function currentSpec() {
      const type = state.editor.querySelector("select").value;
      const input = state.editor.querySelector("input");
      return parseDiscount(type, input.value);
    }

    function refreshPreview() {
      try {
        const input = state.editor.querySelector("input");
        const line = input.value.trim()
          ? state.api.preview(state.key, currentSpec())
          : state.api.read(state.key)?.line;
        feedback("", line);
      } catch (error) {
        feedback(error.message || "Confira o valor do desconto.");
      }
    }

    function open(trigger) {
      if (state.trigger === trigger && state.editor?.isConnected) return close();
      close(false);
      const key = trigger.dataset.itemDiscountToggle;
      const current = state.api.read(key);
      const row = trigger.closest(".editable-cart");
      if (!current?.allowEdit || !row) return;
      const spec = current.item.descontoItem;
      const editor = document.createElement("fieldset");
      editor.className = "sale-item-discount-editor";
      editor.dataset.itemDiscountEditor = "";
      editor.id = `sale-item-discount-editor-${++editorSequence}`;
      editor.innerHTML = `<legend>Desconto do item</legend>
        <div class="sale-item-discount-fields">
          <select aria-label="Unidade do desconto">
            <option value="percent">Porcentagem (%)</option>
            <option value="amount">R$ por unidade</option>
          </select>
          <input type="text" inputmode="decimal" autocomplete="off" placeholder="0,00"
            maxlength="15" aria-label="Valor do desconto"
            aria-describedby="${editor.id}-preview ${editor.id}-error">
        </div>
        <p class="sale-item-discount-preview" data-item-discount-preview id="${editor.id}-preview" aria-live="polite"></p>
        <p class="sale-item-discount-error" data-item-discount-error id="${editor.id}-error" role="status"></p>
        <div class="sale-item-discount-actions">
          ${spec ? '<button type="button" class="sale-item-discount-remove" data-item-discount-remove>Remover</button>' : ""}
          <button type="button" class="sale-item-discount-apply" data-item-discount-apply>Aplicar</button>
        </div>`;
      state.key = key;
      state.editor = editor;
      state.trigger = trigger;
      editor.querySelector("select").value = spec?.type || "percent";
      const input = editor.querySelector("input");
      input.value = spec ? (spec.type === "amount" ? unitAmount : decimal).format(spec.value / 100) : "";
      input.setAttribute("aria-label", inputLabel(spec?.type));
      trigger.setAttribute("aria-expanded", "true");
      trigger.setAttribute("aria-controls", editor.id);
      row.append(editor);
      feedback("", current.line);
      input.focus();
    }

    function commit(remove) {
      try {
        const current = state.api.read(state.key);
        if (!current?.allowEdit) throw Error("Este item não está disponível para alterar o desconto.");
        state.api.apply(state.key, remove ? null : currentSpec());
        const updated = state.api.read(state.key);
        if (updated && state.trigger?.isConnected) {
          const label = triggerLabel(updated.item);
          state.trigger.setAttribute("aria-label", label);
          state.trigger.title = label;
          state.trigger.toggleAttribute("data-item-discount-active", Boolean(updated.item.descontoItem));
        }
        close();
      } catch (error) {
        feedback(error.message || "Não foi possível alterar o desconto.");
        state.editor.querySelector("input").focus();
      }
    }

    host.addEventListener("click", event => {
      const toggle = event.target.closest?.("[data-item-discount-toggle]");
      if (toggle) return open(toggle);
      if (!state.editor?.contains(event.target)) return;
      if (event.target.closest("[data-item-discount-apply]")) commit(false);
      else if (event.target.closest("[data-item-discount-remove]")) commit(true);
    });
    host.addEventListener("input", event => {
      if (state.editor?.contains(event.target) && event.target.matches("input")) refreshPreview();
    });
    host.addEventListener("change", event => {
      if (!state.editor?.contains(event.target)) return;
      event.stopPropagation();
      if (event.target.matches("select")) {
        const input = state.editor.querySelector("input");
        input.setAttribute("aria-label", inputLabel(event.target.value));
        refreshPreview();
      }
    }, true);
    host.addEventListener("keydown", event => {
      if (!state.editor?.isConnected || (!state.editor.contains(event.target) && event.target !== state.trigger)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Enter" && event.target.matches("input")) {
        event.preventDefault();
        commit(false);
      }
    });
  }

  window.SaleItemDiscountUI = Object.freeze({ markup, summary, bind });
})();
