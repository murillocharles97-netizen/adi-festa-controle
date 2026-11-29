(() => {
  "use strict";

  const desktopMedia = matchMedia("(min-width:768px)"),
    icon = (name) => `<i data-lucide="${name}"></i>`,
    esc = (value) => Utils.escapar(value ?? ""),
    money = (value) => Utils.dinheiro(Number(value || 0)),
    number = (value) => Number(value || 0),
    normalize = (value) =>
      String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim(),
    itemKey = (item) => window.FlexibleService?.itemKey(item) ||
      (item?.productType === "recurring"
        ? `${item.produtoId}::${item.variantId || "base"}::${item.recurringActivation?.subscriptionId || item.recurringActivation?.draftId || "new"}`
        : window.ProductVariations?.itemKey?.(item) ||
          String(item?.produtoId || "")),
    controlsStock = (product) =>
      window.productControlsStock?.(product) ??
      (!product?.semControleEstoque && product?.controlaEstoque !== false),
    stockValue = (product) =>
      number(
        window.ProductVariations?.isVariable?.(product)
          ? product.totalStock
          : product.estoqueAtual,
      ),
    productImage = (product, className, variant = null) =>
      window.ProductImages?.markup?.(product, { className, variant }) ||
      `<span class="${className} desktop-product-fallback">${esc(
        String(product?.nome || "P").slice(0, 2).toUpperCase(),
      )}</span>`;

  let shortcutHandler = null,
    filteredListener = null;

  function priceLabel(product) {
    const serviceLabel=window.FlexibleServiceUI?.priceLabel(product);if(serviceLabel)return serviceLabel;
    if (window.ProductVariations?.isVariable?.(product)) {
      const minimum = number(product.minPrice),
        maximum = number(product.maxPrice);
      return minimum === maximum
        ? money(minimum)
        : `${money(minimum)} – ${money(maximum)}`;
    }
    return money(product.preco);
  }

  function productMeta(product) {
    const service = product.itemKind === "service",
      recurring = product.productType === "recurring",
      variable = window.ProductVariations?.isVariable?.(product),
      stock = stockValue(product),
      status = window.getProductStockStatus?.(product) || "disponivel";
    if (service)
      return {
        className: "service",
        icon: "briefcase-business",
        text: "Serviço · sem estoque físico",
        disabled: false,
      };
    if (recurring && !controlsStock(product))
      return {
        className: "renewal",
        icon: "calendar-clock",
        text:
          window.getProductRenewalPeriod?.(product) ||
          `${number(product.durationValue || 30)} dias`,
        disabled: false,
      };
    if (variable)
      return {
        className: status === "esgotado" ? "out" : "variable",
        icon: status === "esgotado" ? "circle-x" : "layers-3",
        text: `${number(product.activeVariationCount || 0)} opções · ${stock} un.`,
        disabled: status === "esgotado" && !product.allowNegativeStock,
      };
    if (status === "esgotado")
      return {
        className: "out",
        icon: "circle-x",
        text: "Esgotado",
        disabled: !product.allowNegativeStock,
      };
    if (status === "baixo")
      return {
        className: "low",
        icon: "triangle-alert",
        text: `Estoque baixo · ${stock} un.`,
        disabled: false,
      };
    return {
      className: "available",
      icon: "package-check",
      text: `Estoque: ${stock} un.`,
      disabled: false,
    };
  }

  function productSearch(product, variants) {
    return normalize([
      product.nome, product.codigo, product.barcode, product.categoria,
      product.marca || product.brand || "", product.palavrasChave,
      ...variants.flatMap(variant => [
        variant.displayName, variant.sku, variant.barcode, ...Object.values(variant.attributeValues || {}),
      ]),
    ].join(" "));
  }
  function productCard(product, options = {}) {
    const addAttribute = options.consignment ? "data-delivery-product" : "data-add",
      qtyAttribute = options.consignment ? "data-delivery-qty" : "data-pos-qty",
      favoriteAttribute = options.consignment ? "data-delivery-favorite" : "data-fav",
      meta = productMeta(product),
      brand = product.marca || product.brand || "",
      variants = options.variants ?? (window.ProductVariations?.list?.(product.id) || []),
      search = productSearch(product, variants);
    return `<article class="desktop-sale-product pos-product stock-${esc(meta.className)}" ${addAttribute}="${esc(product.id)}" data-search="${esc(search)}" data-category="${esc(normalize(product.categoria))}" data-brand="${esc(normalize(brand))}" data-price="${number(product.preco || product.minPrice)}" data-stock="${stockValue(product)}" title="${esc(product.nome)}">
      <button class="desktop-sale-product-main" type="button" ${addAttribute}="${esc(product.id)}" aria-label="Adicionar ${esc(product.nome)}">
        ${productImage(product, "desktop-sale-product-image")}
        <span class="desktop-sale-product-copy">
          <strong>${esc(product.nome)}</strong>
          <small>${esc(product.categoria || "Sem categoria")}${brand ? ` · ${esc(brand)}` : ""}</small>
          <b>${window.ProductVariations?.isVariable?.(product) ? "A partir de " : ""}${priceLabel(product)}</b>
          <em class="${esc(meta.className)}">${icon(meta.icon)} ${esc(meta.text)}</em>
        </span>
      </button>
      <button class="desktop-sale-favorite-toggle ${product.favorito ? "active" : ""}" type="button" ${favoriteAttribute}="${esc(product.id)}" aria-label="${product.favorito ? "Remover dos" : "Adicionar aos"} favoritos" aria-pressed="${product.favorito ? "true" : "false"}">${icon("star")}</button>
      ${options.consignment ? "" : `<button class="sale-product-actions" type="button" data-sale-product-menu aria-haspopup="dialog" aria-label="Opções de ${esc(product.nome)}">${icon("ellipsis-vertical")}</button>`}
      <button class="desktop-sale-add" type="button" ${addAttribute}="${esc(product.id)}" aria-label="Adicionar ${esc(product.nome)}" ${meta.disabled ? "disabled" : ""}>${icon(meta.disabled ? "ban" : "plus")}</button>
      <span class="desktop-sale-product-qty" ${qtyAttribute}="${esc(product.id)}" hidden>0</span>
    </article>`;
  }

  function recentCard(product) {
    return `<button type="button" class="desktop-recent-product" data-add="${esc(product.id)}" aria-label="Adicionar ${esc(product.nome)}">
      ${productImage(product, "desktop-recent-product-image")}
      <span><strong>${esc(product.nome)}</strong><small>${esc(product.categoria || "Sem categoria")}</small><b>${priceLabel(product)}</b></span>
    </button>`;
  }

  function emptyCatalog(filtered) {
    return `<div class="desktop-sale-empty">${icon("package-open")}${
      filtered ? '<b>Nenhum produto encontrado</b>' : '<b>Nenhum produto cadastrado</b><small>Cadastre um produto para começar a vender.</small>'
    }</div>`;
  }
  const recentHTML = products => products.length ? `<section class="desktop-recent-products"><header><h3>Últimos vendidos</h3></header><div>${products.map(recentCard).join("")}</div></section>` : "";


  function cartHTML(cart,quote,allowDiscount=false,displayAllocation) {
    if (!cart.length)
      return `<div class="desktop-sale-empty desktop-cart-empty">${icon("shopping-bag")}<span><b>Seu carrinho está vazio</b><small>Selecione produtos à esquerda.</small></span></div>`;
    const allocation=displayAllocation || quote || window.SaleMoney?.summarize(cart);
    return cart
      .map((item,index) => {
        const key = itemKey(item),
          product = window.Produtos?.obter?.(item.produtoId) || item,
          variant = item.variantId
            ? window.ProductVariations?.get?.(item.variantId)
            : null,
          line = allocation?.lines[index],
          total = quote ? (line.baseCents-line.itemDiscountCents)/100 :
            line ? line.totalCents/100 : number(item.quantidade) * number(item.precoFinalUnitario),
          variation =
            item.variationName ||
            item.variacaoNome ||
            (variant && window.ProductVariations?.displayName?.(variant)) ||
            (item.productType === "recurring"
              ? item.recurringActivation?.label || "Venda com renovação"
              : item.categoria || "");
        return `<article class="desktop-cart-item editable-cart ${item.serviceExecution?"service-cart-item":""}" data-cart-line="${esc(key)}">
          <div class="desktop-cart-product">${productImage(product, "desktop-cart-product-image", variant)}<div><b>${esc(item.nome)}</b><small>${esc(variation)}</small>${window.FlexibleServiceUI?.summary(item)||""}${window.SaleItemDiscountUI?.markup(item,key,quote?.lines[index],allowDiscount)||""}</div></div>
          <div class="desktop-cart-quantity" aria-label="Quantidade de ${esc(item.nome)}"><button type="button" data-cart-step="-1" data-cart-key="${esc(key)}" aria-label="Diminuir quantidade">−</button><input data-item-qty="${esc(key)}" type="number" min="1" step="1" value="${number(item.quantidade)}" aria-label="Quantidade"><button type="button" data-cart-step="1" data-cart-key="${esc(key)}" aria-label="Aumentar quantidade">+</button></div>
          <label class="desktop-cart-unit"><span>Valor unitário</span><input data-item-price="${esc(key)}" type="number" inputmode="decimal" min="0" step=".0001" value="${Number(number(item.precoBaseUnitario??item.precoFinalUnitario).toFixed(4))}" aria-label="Valor unitário de ${esc(item.nome)}"></label>
          <b class="desktop-cart-total" data-sale-item-total>${money(total)}</b>
          <button type="button" class="desktop-cart-remove" data-remove="${esc(key)}" aria-label="Remover ${esc(item.nome)}">${icon("x")}</button>
        </article>`;
      })
      .join("");
  }

  function options(values, label, normalizeValues = false) {
    return `<option value="">${label}</option>${[
      ...new Set(values.filter(Boolean)),
    ]
      .sort((a, b) => a.localeCompare(b, "pt-BR"))
      .map(
        (value) =>
          `<option value="${esc(normalizeValues ? normalize(value) : value)}">${esc(value)}</option>`,
      )
      .join("")}`;
  }

  function render({ products, clients, cart = [], totals = {}, recentProducts = [], gridHTML }) {
    const categories = products.map((product) => product.categoria || ""),
      brands = products.map(
        (product) => product.marca || product.brand || "",
      ),
      total = number(totals.final ?? totals.valorFinal),
      itemCount = cart.reduce(
        (sum, item) => sum + number(item.quantidade),
        0,
      );
    return `<section class="desktop-sales" data-desktop-sales>
      <header class="desktop-sales-title"><h2>Nova venda</h2><p>Adicione produtos ao carrinho para iniciar uma venda.</p></header>
      <div class="prior-sale-entry" data-prior-entry>${window.PriorSales?.actionMarkup?.()||''}</div>
      <div class="desktop-sales-toolbar">
        <label class="desktop-sales-search">${icon("search")}<input id="product-search" placeholder="Buscar produto, código de barras ou categoria..." autocomplete="off"><button type="button" id="clear-product-search" aria-label="Limpar busca">${icon("x")}</button></label>
        <button class="desktop-barcode-button" type="button" data-scan-sale aria-label="Ler código de barras" title="Ler código de barras">${icon("scan-barcode")}</button>
        <label class="desktop-sales-select"><span>Categoria</span><select id="pos-category">${options(categories, "Todas", true)}</select></label>
        <label class="desktop-sales-select"><span>Marca</span><select id="desktop-sale-brand">${options(brands, "Todas", true)}</select></label>
        <label class="desktop-sales-select"><span>Ordenar por</span><select id="pos-sort"><option value="vendidos">Mais vendidos</option><option value="nome">Nome A–Z</option><option value="preco">Menor preço</option><option value="categoria">Categoria</option></select></label>
        <input id="pos-filter" value="todos" hidden>
        <button class="desktop-sales-favorite" type="button" id="desktop-sale-favorites" aria-pressed="false">${icon("star")} Favoritos</button>
      </div>
      <div class="desktop-sales-layout">
        <section class="desktop-sales-products" id="pos-grid">
          ${recentHTML(recentProducts)}
          <section class="desktop-sales-catalog">
            <header><h3>Produtos <span id="desktop-sale-count">${products.length} itens</span></h3><span>${icon("layout-grid")} Grade</span></header>
            <div class="desktop-sales-product-grid" id="desktop-sale-products">${gridHTML ?? (products.map(product => productCard(product)).join("") || emptyCatalog(false))}</div>
          </section>
        </section>
        <div class="desktop-sales-cart-overlay" data-sale-cart-overlay hidden></div>
        <aside class="desktop-sales-cart sale-summary" id="pos-summary" role="dialog" aria-modal="true" aria-labelledby="desktop-cart-title" aria-hidden="true" hidden>
          <header><div><h3 id="desktop-cart-title">Carrinho <span id="desktop-cart-count">${itemCount} ${itemCount === 1 ? "item" : "itens"}</span></h3><small>Revise a venda e conclua o pagamento.</small></div><div><button type="button" id="desktop-clear-cart">${icon("trash-2")} Limpar</button><button type="button" class="desktop-close-cart" id="close-sale-summary" aria-label="Fechar carrinho">${icon("x")}</button></div></header>
          <section class="desktop-client-area">
            <div class="pos-client-card" id="selected-client-card"></div>
            <select id="sale-client" class="visually-hidden"><option value="">Venda avulsa</option>${clients.map((client) => `<option value="${esc(client.id)}">${esc(client.nome)}</option>`).join("")}</select>
            <button type="button" class="desktop-client-select pos-client-select" id="open-client-picker">${icon("user-round-plus")}<span>Selecionar cliente ou venda avulsa</span>${icon("chevron-right")}</button>
          </section>
          <div id="cart" class="desktop-cart-list">${cartHTML(cart)}</div>
          <section class="desktop-discount">
            <button type="button" class="desktop-discount-trigger" id="desktop-discount-trigger" aria-expanded="false">${icon("tag")}<span>Desconto geral</span><b id="desktop-discount-preview">${money(totals.generalDiscount ?? totals.discount ?? totals.descontoTotal)}</b>${icon("chevron-down")}</button>
            <div class="desktop-discount-fields" id="desktop-discount-fields" hidden><label><span>Desconto em R$</span><input id="discount-value" type="number" inputmode="decimal" min="0" step=".01" value="0"></label><label><span>Desconto em %</span><input id="discount-percent" type="number" inputmode="decimal" min="0" max="100" step=".01" value="0"></label></div>
          </section>
          <input id="manual-total" type="number" inputmode="decimal" min="0" step=".01" value="${total.toFixed(2)}" hidden>
          <div id="sale-totals" class="desktop-sale-totals"></div>
          <button type="button" class="desktop-continue-sale" id="desktop-continue-sale"><span>Continuar venda <b id="desktop-cta-total">• ${money(total)}</b></span>${icon("chevron-right")}</button>
          <section class="desktop-checkout-fields" id="desktop-checkout-fields" hidden>
            <button class="desktop-back-to-cart" id="desktop-back-to-cart" type="button">${icon("arrow-left")} Voltar ao carrinho</button>
            <div class="field"><label>Forma de pagamento</label><select id="sale-payment-method"><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="cartao">Cartão</option><option value="cartao_presencial" hidden disabled>Maquininha integrada</option><option value="fiado">Fiado</option><option value="crediario">Parcelado</option></select></div>
            <select id="sale-status" hidden aria-hidden="true" tabindex="-1"><option value="pago">Pago agora</option><option value="fiado">Fiado</option></select>
            ${window.InstallmentCredit?.fields?.() || ""}
            <div id="debt-preview"></div>
            <div class="field"><label>Observação</label><textarea id="sale-note" placeholder="Observação opcional"></textarea></div>
            <div class="sale-submit-feedback" id="sale-submit-feedback" role="status" aria-live="polite" hidden></div>
            <button class="btn btn-primary" id="finish-sale" type="button">${icon("check")} Concluir venda <span id="desktop-finish-total">• ${money(total)}</span></button>
          </section>
        </aside>
      </div>
      <button type="button" class="desktop-cart-fab pos-bag" id="open-sale-summary" aria-controls="pos-summary" aria-expanded="false"><span class="desktop-cart-fab-icon">${icon("shopping-bag")}<em data-desktop-cart-badge>${itemCount > 99 ? "99+" : itemCount}</em></span><span id="pos-bag-label">${itemCount ? `${itemCount} ${itemCount === 1 ? "item" : "itens"}` : "Carrinho vazio"}</span><b id="pos-bag-total">${money(total)}</b>${icon("chevron-up")}</button>
    </section>`;
  }

  function updateCount(event) {
    const count = document.querySelector("#desktop-sale-count"),
      visible = number(event.detail?.visible);
    if (count) count.textContent = `${visible} ${visible === 1 ? "item" : "itens"}`;
  }

  function keyboardShortcut(event) {
    if (!desktopMedia.matches || !document.querySelector("[data-desktop-sales]"))
      return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName);
    if (event.key === "Escape") {
      if (document.querySelector(".desktop-sales-cart.is-open")) {
        closeCart();
        return;
      }
      document.querySelector("#modal .close")?.click();
      return;
    }
    if (typing) return;
    if (event.key === "/") {
      event.preventDefault();
      document.querySelector("#product-search")?.focus();
    } else if (event.key === "F2") {
      event.preventDefault();
      document.querySelector("#open-client-picker")?.click();
    } else if (event.key === "F4") {
      event.preventDefault();
      document.querySelector("#desktop-discount-trigger")?.click();
    } else if (event.key === "F8") {
      event.preventDefault();
      const fields = document.querySelector("#desktop-checkout-fields");
      if (!document.querySelector(".desktop-sales-cart.is-open")) {
        openCart();
        return;
      }
      (fields?.hidden
        ? document.querySelector("#desktop-continue-sale")
        : document.querySelector("#finish-sale"))?.click();
    }
  }

  let closeTimer = null;
  function openCart() {
    if(!window.PriorSales?.active?.())void window.TerminalPayments?.refreshAvailability?.(window.SpaceContext?.salesId?.());
    const cart = document.querySelector(".desktop-sales-cart"),
      overlay = document.querySelector(".desktop-sales-cart-overlay"),
      trigger = document.querySelector("#open-sale-summary");
    if (!cart || !desktopMedia.matches) return false;
    clearTimeout(closeTimer);
    cart.hidden = false;
    overlay && (overlay.hidden = false);
    requestAnimationFrame(() => {
      cart.classList.add("is-open");
      overlay?.classList.add("is-open");
    });
    cart.setAttribute("aria-hidden", "false");
    trigger?.setAttribute("aria-expanded", "true");
    document.body.classList.add("sales-cart-open");
    setTimeout(() => cart.querySelector("#close-sale-summary")?.focus(), 0);
    return true;
  }

  function closeCart({ immediate = false } = {}) {
    const cart = document.querySelector(".desktop-sales-cart"),
      overlay = document.querySelector(".desktop-sales-cart-overlay"),
      trigger = document.querySelector("#open-sale-summary");
    if (!cart) return false;
    clearTimeout(closeTimer);
    cart.classList.remove("is-open");
    overlay?.classList.remove("is-open");
    cart.setAttribute("aria-hidden", "true");
    trigger?.setAttribute("aria-expanded", "false");
    document.body.classList.remove("sales-cart-open");
    const finish = () => {
      if (cart.classList.contains("is-open")) return;
      cart.hidden = true;
      if (overlay) overlay.hidden = true;
    };
    if (immediate) finish();
    else closeTimer = setTimeout(finish, 220);
    trigger?.focus({ preventScroll: true });
    return true;
  }

  function bind() {
    const root = document.querySelector("[data-desktop-sales]");
    if (!root) return;
    const favorite = root.querySelector("#desktop-sale-favorites"),
      filter = root.querySelector("#pos-filter"),
      brand = root.querySelector("#desktop-sale-brand"),
      discountTrigger = root.querySelector("#desktop-discount-trigger"),
      discountFields = root.querySelector("#desktop-discount-fields"),
      checkoutFields = root.querySelector("#desktop-checkout-fields");
    const openCartButton = root.querySelector("#open-sale-summary"),
      closeCartButton = root.querySelector("#close-sale-summary");
    if (openCartButton) openCartButton.onclick = openCart;
    if (closeCartButton) closeCartButton.onclick = () => closeCart();
    root.querySelector("[data-sale-cart-overlay]")?.addEventListener("click", () => closeCart());
    favorite?.addEventListener("click", () => {
      const active = favorite.getAttribute("aria-pressed") !== "true";
      favorite.setAttribute("aria-pressed", String(active));
      filter.value = active ? "favoritos" : "todos";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    brand?.addEventListener("change", () => window.Checkout?.filterProducts?.());
    discountTrigger?.addEventListener("click", () => {
      const open = discountTrigger.getAttribute("aria-expanded") === "true";
      discountTrigger.setAttribute("aria-expanded", String(!open));
      discountFields.hidden = open;
      if (!open) discountFields.querySelector("input")?.focus();
    });
    root.querySelector("#desktop-continue-sale")?.addEventListener("click", () => {
      if (!window.Checkout?.cartCount?.()) {
        Utils.toast("Adicione ao menos um produto", true);
        return;
      }
      checkoutFields.hidden = false;
      root.querySelector("#desktop-continue-sale").hidden = true;
      checkoutFields.scrollIntoView({ behavior: "smooth", block: "nearest" });
      checkoutFields.querySelector("#sale-payment-method")?.focus({ preventScroll: true });
    });
    root.querySelector("#desktop-back-to-cart")?.addEventListener("click", () => {
      checkoutFields.hidden = true;
      root.querySelector("#desktop-continue-sale").hidden = false;
    });
    filteredListener && removeEventListener("sale-products-filtered", filteredListener);
    filteredListener = updateCount;
    addEventListener("sale-products-filtered", filteredListener);
    shortcutHandler && removeEventListener("keydown", shortcutHandler);
    shortcutHandler = keyboardShortcut;
    addEventListener("keydown", shortcutHandler);
  }

  function refreshCatalogControls(products, recent) {
    const grid = document.querySelector("#pos-grid");
    const oldRecent = grid?.querySelector(".desktop-recent-products");
    if (oldRecent) oldRecent.outerHTML = recentHTML(recent);
    else grid?.insertAdjacentHTML("afterbegin", recentHTML(recent));
    const category = document.getElementById("pos-category"), brand = document.getElementById("desktop-sale-brand");
    for (const [select, values] of [
      [category, products.map(p => p.categoria || "")],
      [brand, products.map(p => p.marca || p.brand || "")],
    ]) {
      const selected = select.value, html = options(values, "Todas", true);
      select.innerHTML = html;
      if ([...select.options].some(option => option.value === selected)) select.value = selected;
    }
  }
  function refreshProducts() {
    return window.Checkout?.refreshProducts?.() || false;
  }

  function refreshClients() {
    if (!document.querySelector("[data-desktop-sales]")) return false;
    const select = document.querySelector("#sale-client"),
      selected = select?.value || "";
    if (!select) return false;
    select.innerHTML = `<option value="">Venda avulsa</option>${(window.Checkout?.availableCustomers?.() || [])
      .filter((client) => client.ativo !== false)
      .map(
        (client) =>
          `<option value="${esc(client.id)}">${esc(client.nome)}</option>`,
      )
      .join("")}`;
    if ([...select.options].some((option) => option.value === selected))
      select.value = selected;
    return true;
  }

  window.DesktopSales = {
    catalogCard: productCard,
    productSearch,
    emptyCatalog,
    refreshCatalogControls,
    isDesktop: () => desktopMedia.matches,
    render,
    bind,
    openCart,
    closeCart,
    cartHTML,
    refreshProducts,
    refreshClients,
  };
  addEventListener("hashchange", () => {
    if (document.querySelector(".desktop-sales-cart")) closeCart({ immediate: true });
    else document.body.classList.remove("sales-cart-open");
  });
})();
