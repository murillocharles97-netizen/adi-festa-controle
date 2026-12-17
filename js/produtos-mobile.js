(function () {
  "use strict";
  const mq = matchMedia("(max-width: 767px)"),
    $ = (selector, root = document) => root.querySelector(selector),
    $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem("adiFestaProductMobile") || "{}");
    } catch {
      return {};
    }
  })();
  const initialBatch = 16;
  const state = {
    query: "",
    filter: "todos",
    sort: localStorage.getItem("productSortMode") || saved.sort || "nomeAsc",
    view: localStorage.getItem("productViewMode") || saved.view || "grid",
    category: "todos",
    limit: initialBatch,
    menuId: null,
    filtersOpen: false,
  };
  let dataCache = null,
    observer = null,
    variationMatches = new Map();
  const moreProductsMarkup = `<div class="mobile-product-sentinel" id="mobile-product-sentinel"><i></i>Carregando mais produtos…</div>`;
  const icon = (name) => `<i data-lucide="${name}"></i>`;
  function paintIcons(root) {
    const icons = root?.querySelectorAll("[data-lucide]:not(svg)");
    if (!icons?.length || !window.lucide?.createIcons) return;
    icons.forEach(node => node.setAttribute("data-product-lucide", node.getAttribute("data-lucide")));
    window.lucide.createIcons({ nameAttr: "data-product-lucide" });
    root.querySelectorAll("[data-product-lucide]").forEach(node => node.removeAttribute("data-product-lucide"));
  }
  const esc = (value) =>
    String(value ?? "").replace(
      /[&<>'"]/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          "'": "&#39;",
          '"': "&quot;",
        })[char],
    );
  const norm = (value) =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const money = (value) => currency.format(Number(value || 0));
  const initials = (name) =>
    String(name || "?")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0])
      .join("")
      .toUpperCase();
  function products() {
    if (dataCache) return dataCache;
    const source = DB.carregar(), rows = window.ProductActions?.displayProducts?.(source.produtos) || source.produtos;
    // Only the sales ranking needs the contextual history. The other views
    // use the same authorized catalog and do not project sales.
    const salesView = state.sort === "vendidos" ? window.SpaceContext?.contextualData?.(source) || source : null;
    return dataCache = { produtos: window.SpaceContext?.productsForView?.(rows) || rows,
      variacoesProdutos: source.variacoesProdutos, vendas: salesView?.vendas };
  }
  const status = (product) => getProductStockStatus(product);
  const statusInfo = (product, type = status(product)) =>
    ({
      disponivel: { label: "Em estoque", icon: "circle-check" },
      baixo: { label: "Baixo estoque", icon: "circle-alert" },
      esgotado: { label: "Esgotado", icon: "circle-x" },
      "sem-controle": { label: "Sem controle", icon: "infinity" },
    })[type];
  // The quantity does not need the minimum threshold used to label low stock.
  const productStock = (product) =>
    !(window.productControlsStock?.(product) ?? (status(product) !== "sem-controle"))
      ? 0
      : Number(
          window.ProductVariations?.isVariable(product)
            ? product.totalStock
            : (product.estoqueAtual ?? product.estoque ?? 0),
        );
  const productPrice = (product) =>
    Number(
      window.ProductVariations?.isVariable(product) ? product.minPrice : product.preco,
    );
  const priceLabel = (product) =>
    window.ProductVariations?.isVariable(product) &&
    Number(product.minPrice) !== Number(product.maxPrice)
      ? `${money(product.minPrice)} – ${money(product.maxPrice)}`
      : money(productPrice(product));
  const stockPercent = (product) => {
    if (status(product) === "sem-controle") return 0;
    const current = productStock(product),
      minimum = Number(product.estoqueMinimo || 0),
      reference = Math.max(minimum > 0 ? minimum * 2 : 10, current, 1);
    return Math.min(100, Math.max(0, (current / reference) * 100));
  };
  const saveState = () => {
    localStorage.setItem("productViewMode", state.view);
    localStorage.setItem("productSortMode", state.sort);
    localStorage.setItem(
      "adiFestaProductMobile",
      JSON.stringify({ view: state.view, sort: state.sort }),
    );
  };
  function soldMap(db) {
    const map = new Map();
    (db.vendas || []).forEach((sale) =>
      (sale.itens || []).forEach((item) =>
        map.set(
          item.produtoId,
          (map.get(item.produtoId) || 0) + Number(item.quantidade || 0),
        ),
      ),
    );
    return map;
  }
  function filtered() {
    const db = products(),
      sold = state.sort === "vendidos" ? soldMap(db) : null,
      query = norm(state.query),
      barcode = window.normalizeBarcode?.(state.query) || "";
    variationMatches = new Map((query ? window.ProductVariations?.search(state.query, db) || [] : [])
      .map(item => [item.product.id, item.match]));
    let list = (db.produtos || [])
      .filter((product) => product.ativo !== false)
      .filter((product) => {
        const direct =
            !query ||
            (barcode && product.barcode === barcode) ||
            norm(
              [
                product.nome,
                product.codigo,
                product.barcode,
                product.categoria,
                product.observacao,
                product.observacoes,
                ...(product.variationSearchTokens || []),
              ].join(" "),
            ).includes(query);
        return direct || variationMatches.has(product.id);
      })
      .filter(
        (product) =>
          state.category === "todos" ||
          norm(product.categoria || "Sem categoria") === state.category,
      )
      .filter(
        (product) =>
          state.filter === "todos" ||
          (state.filter === "favoritos" && product.favorito === true) ||
          (state.filter === "disponivel" &&
            (status(product) === "disponivel" ||
              status(product) === "sem-controle")) ||
          (state.filter === "baixo" && status(product) === "baixo") ||
          (state.filter === "esgotado" && status(product) === "esgotado") ||
          (state.filter === "simples" && !window.ProductVariations?.isVariable(product)) ||
          (state.filter === "variacoes" && window.ProductVariations?.isVariable(product)),
      );
    const dates = state.sort === "alteracao"
      ? new Map(list.map(product => [product, new Date(product.atualizadoEm || 0).getTime()])) : null;
    list.sort((a, b) =>
      state.sort === "favoritos"
        ? Number(Boolean(b.favorito)) - Number(Boolean(a.favorito)) ||
          String(a.nome).localeCompare(String(b.nome), "pt-BR")
        : state.sort === "nomeDesc"
          ? String(b.nome).localeCompare(String(a.nome), "pt-BR")
          : state.sort === "menorEstoque"
            ? productStock(a) - productStock(b)
            : state.sort === "maiorEstoque"
              ? productStock(b) - productStock(a)
              : state.sort === "menorPreco"
                ? productPrice(a) - productPrice(b)
                : state.sort === "maiorPreco"
                  ? productPrice(b) - productPrice(a)
                  : state.sort === "alteracao"
                    ? dates.get(b) - dates.get(a)
                    : state.sort === "vendidos"
                      ? (sold.get(b.id) || 0) - (sold.get(a.id) || 0)
                      : String(a.nome).localeCompare(String(b.nome), "pt-BR"),
    );
    return list;
  }
  function counts() {
    const totals = { all: 0, favorites: 0, available: 0, low: 0, out: 0, simple: 0, variable: 0 };
    const stockGroups = { disponivel: "available", "sem-controle": "available", baixo: "low", esgotado: "out" };
    for (const product of products().produtos || []) {
      if (product.ativo === false) continue;
      totals.all++;
      if (product.favorito) totals.favorites++;
      const group = stockGroups[status(product)];
      if (group) totals[group]++;
      totals[window.ProductVariations?.isVariable(product) ? "variable" : "simple"]++;
    }
    return totals;
  }
  function chip(key, label, count, iconName = "") {
    return `<button class="product-filter-chip ${state.filter === key ? "active" : ""}" type="button" data-product-filter="${key}">${iconName ? icon(iconName) : ""}<span>${label}</span><b>${count}</b></button>`;
  }
  function stock(product, type) {
    const service = product.itemKind === "service";
    const recurring = product.productType === "recurring" && type === "sem-controle";
    const text = service ? "Serviço" : recurring ? window.getProductRenewalPeriod?.(product) || "30 dias"
      : type === "sem-controle" ? "Sem controle de estoque"
      : type === "esgotado" ? "Sem estoque"
      : `Estoque: ${productStock(product)}${type === "baixo" ? " · baixo" : ""}`;
    return `<div class="mobile-product-stock mobile-card-stock ${type} ${service ? "service" : recurring ? "recurring" : ""}"><em>${icon(service ? "briefcase-business" : recurring ? "calendar-clock" : "box")}${esc(text)}</em></div>`;
  }
  // Keep only the first batch signature while the list is eligible for the fast append.
  let firstBatchMarkup = "";
  function cards(shown) {
    const html = shown.map(card).join("");
    firstBatchMarkup = shown.length === initialBatch ? html : "";
    return html;
  }
  function card(product, index) {
    const type = status(product),
      color =
        Math.abs(
          [...String(product.nome)].reduce(
            (sum, char) => sum + char.charCodeAt(0),
            0,
          ),
        ) % 6,
      price = priceLabel(product),
      variantMatch = variationMatches.get(product.id),
      variable = window.ProductVariations?.isVariable(product),
      controlsStock = window.productControlsStock?.(product) ?? (!product.semControleEstoque && product.controlaEstoque !== false),
      ariaStatus = product.itemKind === "service"
        ? "Serviço sem estoque físico"
        : product.productType === "recurring" && !controlsStock
        ? `Venda com renovação, ${window.getProductRenewalPeriod?.(product) || "30 dias"}`
        : statusInfo(product, type).label;
    const category = esc(product.categoria) || "Sem categoria";
    const favorite = Produtos.mobileFavoriteValue?.(product) ?? Boolean(product.favorito);
    const detail = variable ? `${category} · ${Number(product.activeVariationCount || 0)} opções`
      : category + (state.view === "list" && product.codigo ? ` · ${esc(product.codigo)}` : "");
    return `<div class="mobile-product-swipe ${type} ${variable ? "variable" : ""} ${state.view === "grid" ? "grid-mode" : ""}" data-product-shell="${product.id}" data-controls-stock="${controlsStock}" style="--delay:${Math.min(index, 14) * 22}ms;--product-color:${color}">${controlsStock ? `<div class="product-swipe-action entry">${icon("package-plus")}<span>Adicionar entrada</span></div>` : ""}<div class="product-swipe-action edit">${icon("pencil")}<span>Editar produto</span></div><article class="mobile-product-card mobile-catalog-card" data-product-card="${product.id}" tabindex="0" aria-label="${esc(product.nome)}, ${price}, ${esc(ariaStatus)}"><div class="mobile-product-avatar mobile-card-media color-${color}">${window.ProductImages?.markup(product,{className:"mobile-product-card-photo"}) || esc(initials(product.nome))}<button class="favorite-dot show mobile-card-favorite ${favorite ? "active" : ""}" type="button" data-product-favorite="${product.id}" aria-label="${favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}" aria-pressed="${favorite}">${icon("star")}</button></div><div class="mobile-product-copy mobile-card-copy"><h3 class="mobile-card-name" title="${esc(product.nome)}">${esc(product.nome)}</h3><p>${detail}</p>${variantMatch ? `<small class="variation-search-match">${esc(variantMatch)}</small>` : ""}<strong class="mobile-card-price">${price}</strong></div>${stock(product, type)}</article></div>`;
  }
  function empty(list) {
    if (list.length) return "";
    if (!(products().produtos || []).some(product => product.ativo !== false))
      return `<div class="mobile-product-empty">${icon("package-open")}<h3>Nenhum produto cadastrado</h3><button data-product-new>Novo produto</button></div>`;
    if (state.filter === "favoritos")
      return `<div class="mobile-product-empty">${icon("star")}<h3>Nenhum produto favorito</h3><p>Toque na estrela de um produto para adicioná-lo aos favoritos.</p><button data-clear-product-filters>Limpar filtros</button></div>`;
    if (state.filter === "baixo")
      return `<div class="mobile-product-empty success">${icon("circle-check-big")}<h3>Tudo certo!</h3><p>Nenhum produto está com estoque baixo.</p><button data-clear-product-filters>Ver todos</button></div>`;
    return `<div class="mobile-product-empty">${icon("search-x")}<h3>Nenhum produto encontrado</h3><button data-clear-product-filters>Limpar filtros</button></div>`;
  }
  function actions() {
    return `<details class="mobile-product-actions-menu"><summary>Ações</summary><div class="mobile-product-actions-panel"><button type="button" data-product-new>${icon("plus")} Novo produto</button><button type="button" data-scan-stock>${icon("package-plus")} Entrada por código</button><button type="button" data-product-spreadsheet>${icon("file-spreadsheet")} Importar / Exportar produtos</button><div data-mobile-product-selection-host></div><button data-product-entry-select hidden></button><button data-product-inventory hidden></button></div></details>`;
  }
  function filtersSheet(c) {
    const categories = [
      ...new Set(
        (products().produtos || [])
          .filter((p) => p.ativo !== false)
          .map((p) => p.categoria || "Sem categoria"),
      ),
    ].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const extraFilters = [["baixo","Baixo estoque",c.low,"circle-alert"],["esgotado","Esgotados",c.out,"circle-x"],["simples","Simples",c.simple,"box"],["variacoes","Com variações",c.variable,"boxes"]];
    return `<div class="product-sheet-overlay ${state.filtersOpen || state.menuId ? "open" : ""}" data-product-sheet-close></div><section class="product-filter-sheet ${state.filtersOpen ? "open" : ""}" ${state.filtersOpen ? "" : "inert"}><div class="sheet-handle"></div><header><div><h3>Filtrar produtos</h3><p>Escolha uma categoria.</p></div><button data-product-sheet-close aria-label="Fechar filtros">${icon("x")}</button></header><div class="product-category-options"><button class="${state.category === "todos" ? "active" : ""}" data-product-category="todos">Todas as categorias</button>${categories.map((category) => `<button class="${state.category === norm(category) ? "active" : ""}" data-product-category="${esc(norm(category))}">${esc(category)}</button>`).join("")}</div><div class="mobile-product-extra-filters">${extraFilters.map(args=>chip(...args)).join("")}</div></section>`;
  }
  const canProductAction = permission => !window.TeamAccess || window.TeamAccess.has(permission);
  function menuSheet() {
    if (!state.menuId) return "";
    const product = products().produtos.find(row => row.id === state.menuId);
    if (!product) return "";
    const controlsStock = window.productControlsStock?.(product) ?? (product.itemKind !== "service" && !product.semControleEstoque && product.controlaEstoque !== false);
    const summary = product.itemKind === "service" ? "Serviço" : product.productType === "recurring" && !controlsStock ? window.getProductRenewalPeriod?.(product) || "30 dias" : statusInfo(product).label;
    const id = esc(product.id);
    return `<section class="product-action-sheet open" role="dialog" aria-modal="true" aria-label="Opções de ${esc(product.nome)}">
      <div class="sheet-handle"></div>
      <header><div class="mobile-product-avatar">${window.ProductImages?.markup(product,{className:"mobile-product-card-photo"}) || esc(initials(product.nome))}</div><div><h3>${esc(product.nome)}</h3><p>${priceLabel(product)} · ${esc(summary)}</p></div><button type="button" data-product-sheet-close aria-label="Fechar menu">${icon("x")}</button></header>
      <div class="product-sheet-actions">
        ${window.SpaceContext?.canReviewProductSpaces?.(product) ? `<button type="button" data-product-review-spaces="${id}">${icon("map-pin")}<span><b>Definir espaços para a equipe</b></span></button>` : ""}
        <button type="button" data-product-details="${id}">${icon("info")}<span><b>Ver detalhes</b></span></button>
        ${controlsStock && canProductAction("inventory.adjust") ? `<button type="button" data-product-entry="${id}">${icon("package-plus")}<span><b>Adicionar entrada</b><small>Somar unidades ao estoque</small></span></button><button type="button" data-product-adjust="${id}">${icon("sliders-horizontal")}<span><b>Ajustar estoque</b><small>Corrigir a quantidade atual</small></span></button>` : ""}
        ${controlsStock && canProductAction("inventory.view") ? `<button type="button" data-product-history="${id}">${icon("history")}<span><b>Histórico</b><small>Ver entradas, saídas e ajustes</small></span></button>` : ""}
        ${canProductAction("products.edit") ? `<button type="button" data-product-edit="${id}">${icon("pencil")}<span><b>Editar item</b><small>Alterar dados, preço e disponibilidade</small></span></button><button type="button" class="danger" data-product-delete="${id}">${icon("trash-2")}<span><b>Excluir item</b><small>Esta ação exige confirmação</small></span></button>` : ""}
      </div>
    </section>`;
  }
  function render() {
    dataCache = null;
    const c = counts(),
      list = filtered(),
      shown = list.slice(0, state.limit);
    return `<section class="products-mobile-page">${window.SpaceContext?.renderBar?.("products")||""}<div class="mobile-product-search"><label>${icon("search")}<input id="mobile-product-search" value="${esc(state.query)}" placeholder="Buscar produto" aria-label="Buscar produto ou serviço por nome, código de barras ou categoria" autocomplete="off"></label><button id="mobile-product-open-filters" aria-label="Filtrar itens">${icon("list-filter")}<span>Filtros</span></button>${actions()}</div><div class="product-filter-scroll">${chip("todos", "Todos", c.all)}${chip("favoritos", "Favoritos", c.favorites, "star")}${chip("disponivel", "Disponíveis", c.available, "package-check")}</div><div class="mobile-product-sort-view"><label><span>Ordenar por</span><select id="mobile-product-sort" aria-label="Ordenar produtos"><option value="favoritos">Favoritos primeiro</option><option value="nomeAsc">Nome A–Z</option><option value="nomeDesc">Nome Z–A</option><option value="menorEstoque">Menor estoque</option><option value="maiorEstoque">Maior estoque</option><option value="menorPreco">Menor preço</option><option value="maiorPreco">Maior preço</option><option value="alteracao">Última alteração</option><option value="vendidos">Mais vendidos</option></select></label><div class="product-view-toggle"><button class="${state.view === "list" ? "active" : ""}" data-product-view="list">${icon("list")} Lista</button><button class="${state.view === "grid" ? "active" : ""}" data-product-view="grid">${icon("grid-2x2")} Grade</button></div></div><div class="mobile-products ${state.view}" id="mobile-products">${cards(shown)}${empty(list)}</div>${shown.length < list.length ? moreProductsMarkup : ""}${filtersSheet(c)}${menuSheet()}<div class="mobile-product-legacy" aria-hidden="true"><button id="new-product"></button><input id="search"><div id="entity-list"></div></div></section>`;
  }
  function refresh(reset = false) {
    dataCache = null;
    if (reset) state.limit = initialBatch;
    const app = $("#app");
    if (!app) return;
    const scroll = scrollY;
    app.innerHTML = render();
    const page = $(".products-mobile-page", app);
    if (page) page.dataset.productsBound = "true";
    bind();
    if (scroll) scrollTo({ top: scroll });
  }
  function modal(title, body, onSave, label = "Salvar") {
    const root = $("#modal");
    root.innerHTML = `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>${title}</h3><button class="icon-btn close" type="button">${icon("x")}</button></header><form><div class="modal-body">${body}</div><footer class="modal-foot"><button type="button" class="btn btn-light close">Cancelar</button><button class="btn btn-primary">${label}</button></footer></form></section></div>`;
    $$(".close", root).forEach((button) => (button.onclick = Modais.fechar));
    $("form", root).onsubmit = async (event) => {
      event.preventDefault();
      const submit = event.submitter || $("button[type='submit'],.btn-primary", event.currentTarget),
        original = submit?.textContent;
      if (submit) submit.disabled = true;
      try {
        await onSave(new FormData(event.target));
        Modais.fechar();
        refresh();
      } catch (error) {
        Utils.toast(error.message || "Não foi possível salvar", true);
        if (submit) {
          submit.disabled = false;
          submit.textContent = original;
        }
      }
    };
    window.lucide?.createIcons();
  }
  function chooseProductType() {
    const root = $("#modal");
    root.innerHTML = `<div class="modal-bg"><section class="modal-box product-type-picker"><header class="modal-head"><h3>O que deseja criar?</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body product-type-options"><button data-product-type="simple">${icon("package")}<b>Produto simples</b><small>Um preço e um estoque.</small></button><button data-product-type="service">${icon("briefcase-business")}<b>Serviço</b><small>Um item vendido sem movimentar estoque.</small></button><button data-product-type="variable">${icon("boxes")}<b>Produto com variações</b><small>Sabores, cores, tamanhos ou combinações.</small></button><button data-product-type="recurring">${icon("calendar-sync")}<b>Venda com renovação</b><small>Produtos ou serviços que vencem após um período e precisam ser renovados.</small></button></div></section></div>`;
    $(".close", root).onclick = Modais.fechar;
    $('[data-product-type="simple"]', root).onclick = () =>
      ProductImages.openForm(null);
    $('[data-product-type="service"]', root).onclick = () =>
      ProductImages.openForm(null, { itemKind: "service", productType: "simple" });
    $('[data-product-type="variable"]', root).onclick = () => variableWizard();
    $('[data-product-type="recurring"]', root).onclick = () => ProductImages.openForm(null, { productType: "recurring" });
    window.lucide?.createIcons();
  }
  function variableWizard() {
    const draft = {
        step: 1,
        product: {
          id: Utils.uuid(),
          nome: "",
          categoria: "",
          observacao: "",
          itemKind: "product",
          spaceAccessMode: "all_spaces",
          allowedSpaceIds: [],
          defaultSpaceId: null,
          spaceScopeVersion: 1,
          semControleEstoque: false,
          controlaEstoque: true,
          ativo: true,
          favorito: false,
        },
        attributes: [{ id: "sabor", name: "Sabor", values: [] }],
        variants: [],
      },
      root = $("#modal"),
      imageDraft = ProductImages.createDraft(null);
    const cleanupSpaceLifecycle = () =>
      removeEventListener("veconi-spaces-ready", syncSpaceFields),
      syncSpaceFields = () => {
        if (!root.querySelector(".variable-wizard")) {
          cleanupSpaceLifecycle();
          return;
        }
        if (draft.step !== 1) return;
        collect();
        paint();
      };
    const syncCombinations = () => {
      const existing = new Map(
        draft.variants.map((item) => [
          JSON.stringify(item.attributeValues),
          item,
        ]),
      );
      draft.variants = ProductVariations.combinations(draft.attributes).map(
        (item) => ({
          ...item,
          ...existing.get(JSON.stringify(item.attributeValues)),
          attributeValues: item.attributeValues,
          displayName: item.displayName,
          price: existing.get(JSON.stringify(item.attributeValues))?.price ?? 0,
          cost: existing.get(JSON.stringify(item.attributeValues))?.cost ?? 0,
          stock: existing.get(JSON.stringify(item.attributeValues))?.stock ?? 0,
          minStock:
            existing.get(JSON.stringify(item.attributeValues))?.minStock ?? 0,
          sku: existing.get(JSON.stringify(item.attributeValues))?.sku || "",
          barcode:
            existing.get(JSON.stringify(item.attributeValues))?.barcode || "",
          active: true,
          catalogVisible: true,
        }),
      );
    };
    const stepBody = () =>
      draft.step === 1
        ? `<div class="field"><label>Nome *</label><input name="nome" value="${esc(draft.product.nome)}" required></div><div class="field"><label>Tipo de item</label><select name="itemKind"><option value="product" ${draft.product.itemKind !== "service" ? "selected" : ""}>Produto</option><option value="service" ${draft.product.itemKind === "service" ? "selected" : ""}>Serviço</option></select></div><div class="field"><label>Categoria</label><input name="categoria" value="${esc(draft.product.categoria)}"></div>${window.ProductBrand?.field?.(draft.product, { isNew: true }) || ""}<div class="field"><label>Descrição</label><textarea name="observacao">${esc(draft.product.observacao)}</textarea></div><label class="check"><input name="favorito" type="checkbox" ${draft.product.favorito ? "checked" : ""}> Favorito</label><label class="check"><input name="controlaEstoque" type="checkbox" ${draft.product.semControleEstoque || draft.product.controlaEstoque === false ? "" : "checked"}> Controlar estoque deste produto</label>${window.SpaceContext?.availabilityFields?.(draft.product) || ""}${ProductImages.editorMarkup(imageDraft)}`
        : draft.step === 2
          ? `<p>Cadastre um ou dois atributos. Separe os valores por vírgula.</p>${draft.attributes.map((attribute, index) => `<section class="wizard-attribute"><div class="field"><label>Atributo ${index + 1}</label><input name="attributeName:${index}" value="${esc(attribute.name)}" placeholder="Ex.: Sabor"></div><div class="field"><label>Valores</label><input name="attributeValues:${index}" value="${esc(attribute.values.join(", "))}" placeholder="Ferrero, Nutella, Prestígio"></div>${index ? `<button type="button" data-remove-attribute="${index}">${icon("trash-2")} Remover atributo</button>` : ""}</section>`).join("")}<button type="button" class="btn btn-light" data-add-attribute ${draft.attributes.length >= 2 ? "disabled" : ""}>${icon("plus")} Adicionar outro atributo</button>`
          : draft.step === 3
            ? `<p><b>${draft.variants.length}</b> combinações geradas.</p><div class="wizard-combinations">${draft.variants.map((variant, index) => `<label><input type="checkbox" name="variantActive:${index}" ${variant.active !== false ? "checked" : ""}><span>${esc(variant.displayName)}</span></label>`).join("") || "<p>Volte e informe pelo menos um valor.</p>"}</div>`
            : draft.step === 4
              ? `<div class="variant-bulk"><b>Aplicar a todas</b><input name="bulkPrice" inputmode="decimal" placeholder="Preço"><input name="bulkCost" inputmode="decimal" placeholder="Custo"><input name="bulkMinStock" inputmode="numeric" placeholder="Estoque mínimo"><button type="button" data-apply-bulk>Aplicar</button></div><div class="wizard-variants">${draft.variants
                  .filter((v) => v.active !== false)
                  .map(
                    (variant, index) =>
                      `<article><h4>${esc(variant.displayName)}</h4><div class="wizard-variant-fields"><label>Preço<input name="price:${index}" inputmode="decimal" value="${variant.price}"></label><label>Custo<input name="cost:${index}" inputmode="decimal" value="${variant.cost ?? ""}"></label>${draft.product.itemKind === "service" ? "" : `<label>Estoque<input name="stock:${index}" inputmode="numeric" value="${variant.stock}"></label><label>Mínimo<input name="minStock:${index}" inputmode="numeric" value="${variant.minStock}"></label>`}<label>SKU<input name="sku:${index}" value="${esc(variant.sku)}"></label><label>Código<input name="barcode:${index}" inputmode="numeric" value="${esc(variant.barcode)}"></label></div></article>`,
                  )
                  .join("")}</div>`
              : `<section class="variable-review"><h3>${esc(draft.product.nome)}</h3><p>${draft.variants.filter((v) => v.active !== false).length} variações</p><div><span>${draft.product.itemKind === "service" ? "Tipo" : "Estoque total"}<b>${draft.product.itemKind === "service" ? "Serviço" : `${draft.variants.filter((v) => v.active !== false).reduce((sum, v) => sum + Number(v.stock || 0), 0)} un.`}</b></span><span>Faixa de preço<b>${money(Math.min(...draft.variants.filter((v) => v.active !== false).map((v) => Number(v.price || 0))))} – ${money(Math.max(...draft.variants.filter((v) => v.active !== false).map((v) => Number(v.price || 0))))}</b></span></div>${draft.variants
                  .filter((v) => v.active !== false)
                  .map(
                    (v) =>
                      `<small>${esc(v.displayName)} · ${money(v.price)} · ${Number(v.stock)} un.</small>`,
                  )
                  .join("")}</section>`;
    const collect = () => {
      const form = $("form", root),
        fd = form ? new FormData(form) : new FormData();
      if (draft.step === 1)
        draft.product = {
          ...draft.product,
          nome: String(fd.get("nome") || "").trim(),
          categoria: String(fd.get("categoria") || "").trim(),
          marca: window.ProductBrand ? window.ProductBrand.text(fd.get("marca")) : String(fd.get("marca") || "").trim(),
          observacao: String(fd.get("observacao") || "").trim(),
          itemKind: fd.get("itemKind") === "service" ? "service" : "product",
          favorito: fd.has("favorito"),
          semControleEstoque: fd.get("itemKind") === "service" || !fd.has("controlaEstoque"),
          controlaEstoque: fd.get("itemKind") !== "service" && fd.has("controlaEstoque"),
          ...(window.SpaceContext?.productAccessFromForm?.(fd, draft.product) || {}),
        };
      if (draft.step === 2) {
        draft.attributes = draft.attributes
          .map((attribute, index) => ({
            ...attribute,
            name: String(fd.get(`attributeName:${index}`) || "").trim(),
            id: norm(
              fd.get(`attributeName:${index}`) || `atributo_${index + 1}`,
            ).replace(/[^a-z0-9]+/g, "_"),
            values: String(fd.get(`attributeValues:${index}`) || "")
              .split(",")
              .map((value) => value.trim())
              .filter(Boolean),
          }))
          .filter((attribute) => attribute.name && attribute.values.length);
        syncCombinations();
      }
      if (draft.step === 3)
        draft.variants.forEach(
          (variant, index) =>
            (variant.active = fd.has(`variantActive:${index}`)),
        );
      if (draft.step === 4)
        draft.variants
          .filter((v) => v.active !== false)
          .forEach((variant, index) => {
            variant.price = Number(
              String(fd.get(`price:${index}`) || 0).replace(",", "."),
            );
            variant.cost = Number(
              String(fd.get(`cost:${index}`) || 0).replace(",", "."),
            );
            variant.stock = Number(fd.get(`stock:${index}`) || 0);
            variant.minStock = Number(fd.get(`minStock:${index}`) || 0);
            variant.sku = String(fd.get(`sku:${index}`) || "").trim();
            variant.barcode = String(fd.get(`barcode:${index}`) || "").trim();
          });
    };
    const paint = () => {
      root.innerHTML = `<div class="modal-bg variable-wizard-bg"><section class="modal-box variable-wizard"><header class="modal-head"><div><small>Novo produto com variações</small><h3>Etapa ${draft.step} de 5</h3></div><button class="icon-btn close">${icon("x")}</button></header><div class="wizard-progress">${[1, 2, 3, 4, 5].map((step) => `<i class="${step <= draft.step ? "active" : ""}">${step}</i>`).join("")}</div><form><div class="modal-body">${stepBody()}</div><footer class="modal-foot">${draft.step > 1 ? '<button type="button" class="btn btn-light" data-wizard-back>Voltar</button>' : '<button type="button" class="btn btn-light close">Cancelar</button>'}<button class="btn btn-primary">${draft.step === 5 ? "Salvar produto" : "Continuar"}</button></footer></form></section></div>`;
      $$(".close", root).forEach((button) =>
        (button.onclick = () => {
          cleanupSpaceLifecycle();
          ProductImages.cleanupDraft(imageDraft);
          Modais.fechar();
        }),
      );
      $("[data-wizard-back]", root)?.addEventListener("click", () => {
        draft.step--;
        paint();
      });
      $("[data-add-attribute]", root)?.addEventListener("click", () => {
        collect();
        draft.attributes.push({
          id: `atributo_${draft.attributes.length + 1}`,
          name: "",
          values: [],
        });
        paint();
      });
      $$("[data-remove-attribute]", root).forEach(
        (button) =>
          (button.onclick = () => {
            draft.attributes.splice(Number(button.dataset.removeAttribute), 1);
            paint();
          }),
      );
      $("[data-apply-bulk]", root)?.addEventListener("click", () => {
        const fd = new FormData($("form", root)),
          price = fd.get("bulkPrice"),
          cost = fd.get("bulkCost"),
          min = fd.get("bulkMinStock");
        draft.variants
          .filter((v) => v.active !== false)
          .forEach((v) => {
            if (price !== "") v.price = Number(String(price).replace(",", "."));
            if (cost !== "") v.cost = Number(String(cost).replace(",", "."));
            if (min !== "") v.minStock = Number(min);
          });
        paint();
      });
      ProductImages.bindEditor(root, imageDraft);
      window.SpaceContext?.bindProductAvailability?.(root);
      $("form", root).onsubmit = async (event) => {
        event.preventDefault();
        const submit = event.submitter,
          original = submit?.textContent;
        try {
          collect();
          if (draft.step === 1 && !draft.product.nome)
            throw Error("Informe o nome do produto.");
          if (draft.step === 1) window.ProductBrand?.assertNew?.(draft.product);
          if (draft.step === 2 && !draft.attributes.length)
            throw Error("Informe pelo menos um atributo e seus valores.");
          if (
            draft.step === 3 &&
            !draft.variants.some((v) => v.active !== false)
          )
            throw Error("Mantenha ao menos uma combinação ativa.");
          if (draft.step < 5) {
            draft.step++;
            paint();
            return;
          }
          if (submit) {
            submit.disabled = true;
            submit.textContent = "Salvando...";
          }
          const imageData = await ProductImages.commit(imageDraft, {
            productId: draft.product.id,
            oldSubject: {},
          });
          ProductVariations.createProduct({
            product: { ...draft.product, ...imageData },
            attributes: draft.attributes,
            variants: draft.variants.filter((v) => v.active !== false),
          });
          cleanupSpaceLifecycle();
          Modais.fechar();
          ProductImages.cleanupDraft(imageDraft);
          refresh(true);
          Utils.toast("Produto com variações criado.");
        } catch (error) {
          Utils.toast(error.message || "Não foi possível continuar", true);
          if (submit) {
            submit.disabled = false;
            submit.textContent = original;
          }
        }
      };
      window.lucide?.createIcons();
    };
    addEventListener("veconi-spaces-ready", syncSpaceFields);
    paint();
  }
  function editVariant(parentId, variantId = null) {
    const product = Produtos.obter(parentId),
      variant = variantId ? ProductVariations.get(variantId) : null,
      resolvedVariantId = variant?.id || Utils.uuid(),
      controlsStock = window.productControlsStock?.(product) ?? (!product.semControleEstoque && product.controlaEstoque !== false),
      imageDraft = ProductImages.createDraft(variant, {
        allowInherit: true,
        inheritedSubject: product,
      });
    modal(
      variant ? "Editar variação" : "Nova variação",
      `<p><b>${esc(product.nome)}</b></p>${ProductImages.editorMarkup(imageDraft,{label:"Foto da variação",description:"Por padrão, a variação usa a foto principal do produto."})}<div class="field"><label>Nome da variação *</label><input name="displayName" value="${esc(variant?.displayName || "")}" required></div><div class="field"><label>Preço *</label><input name="price" inputmode="decimal" value="${variant?.price ?? ""}" required></div><div class="field"><label>Custo</label><input name="cost" inputmode="decimal" value="${variant?.cost ?? ""}"></div>${product.productType === "recurring" ? `<div class="field"><label>Período desta variação</label><input name="durationValue" type="number" inputmode="numeric" min="1" value="${variant?.durationValue ?? product.durationValue ?? 30}"></div><div class="field"><label>Unidade</label><select name="durationUnit"><option value="days" ${(variant?.durationUnit || product.durationUnit) === "days" ? "selected" : ""}>Dias</option><option value="weeks" ${(variant?.durationUnit || product.durationUnit) === "weeks" ? "selected" : ""}>Semanas</option><option value="months" ${(variant?.durationUnit || product.durationUnit) === "months" ? "selected" : ""}>Meses</option><option value="years" ${(variant?.durationUnit || product.durationUnit) === "years" ? "selected" : ""}>Anos</option></select></div>` : ""}${controlsStock ? `<div class="field"><label>Estoque</label><input name="stock" inputmode="numeric" value="${variant?.stock ?? 0}"></div><div class="field"><label>Estoque mínimo</label><input name="minStock" inputmode="numeric" value="${variant?.minStock ?? 0}"></div>` : ""}<div class="field"><label>SKU</label><input name="sku" value="${esc(variant?.sku || "")}"></div><div class="field"><label>Código de barras</label><input name="barcode" inputmode="numeric" value="${esc(variant?.barcode || "")}"></div><label class="check"><input name="catalogVisible" type="checkbox" ${variant?.catalogVisible !== false ? "checked" : ""}> Visível no catálogo</label>`,
      async (form) => {
        const imageData = await ProductImages.commit(imageDraft, {
          productId: parentId,
          variantId: resolvedVariantId,
          oldSubject: variant || {},
        });
        ProductVariations.save({
          id: resolvedVariantId,
          parentProductId: parentId,
          displayName: form.get("displayName"),
          attributeValues: variant?.attributeValues || {
            opcao: form.get("displayName"),
          },
          price: Number(String(form.get("price")).replace(",", ".")),
          cost: form.get("cost"),
          stock: controlsStock ? form.get("stock") : (variant?.stock ?? 0),
          minStock: controlsStock ? form.get("minStock") : (variant?.minStock ?? 0),
          sku: form.get("sku"),
          barcode: form.get("barcode"),
          durationValue: product.productType === "recurring" ? Number(form.get("durationValue") || product.durationValue || 30) : null,
          durationUnit: product.productType === "recurring" ? (form.get("durationUnit") || product.durationUnit || "days") : null,
          active: true,
          catalogVisible: form.has("catalogVisible"),
          ...imageData,
        });
        ProductImages.cleanupDraft(imageDraft);
      },
      variant ? "Salvar variação" : "Adicionar variação",
    );
    const loyaltyMarkup = controlsStock && window.OnlineLoyaltyAdmin?.offerMarkup(variant?.id ? parentId : null, product);
    if (loyaltyMarkup) {
      $("#modal .modal-body")?.insertAdjacentHTML("beforeend", loyaltyMarkup);
      if (variant?.id) window.OnlineLoyaltyAdmin.bindOffer($("#modal"), parentId, variant.id);
    }
    ProductImages.bindEditor($("#modal"), imageDraft, {
      label: "Foto da variação",
      description: "Por padrão, a variação usa a foto principal do produto.",
    });
    $$("#modal .close").forEach((button) =>
      button.addEventListener("click", () => ProductImages.cleanupDraft(imageDraft)),
    );
  }
  async function variableDetails(id) {
    const product = Produtos.obter(id),
      variants = await ProductVariations.ensure(id),
      canEdit = !mq.matches || canProductAction("products.edit"),
      canAdjust = !mq.matches || canProductAction("inventory.adjust"),
      canViewStock = !mq.matches || canProductAction("inventory.view"),
      moves = canViewStock ? Produtos.historico(id) : [],
      controlsStock = window.productControlsStock?.(product) ?? (!product.semControleEstoque && product.controlaEstoque !== false),
      service = product.itemKind === "service",
      recurringNoStock = product.productType === "recurring" && !controlsStock,
      renewalPeriod = window.getProductRenewalPeriod?.(product) || "30 dias",
      operationalLabel = controlsStock ? "Estoque" : service ? "Tipo" : recurringNoStock ? "Renovação" : "Controle",
      operationalValue = controlsStock ? `${Number(product.totalStock || 0)} un.` : service ? "Serviço" : recurringNoStock ? renewalPeriod : "Sem estoque";
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box modal-wide variable-detail-modal"><header class="modal-head"><div><small>${service ? "Serviço" : "Produto"} com variações</small><h3>${esc(product.nome)}</h3></div><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><section class="variable-summary"><span><small>Variações ativas</small><b>${Number(product.activeVariationCount || 0)}</b></span><span><small>${operationalLabel}</small><b>${esc(operationalValue)}</b></span><span><small>Faixa de preço</small><b>${priceLabel(product)}</b></span></section>${canEdit ? `<div class="variable-detail-actions"><button class="btn btn-light" data-edit-parent>${icon("pencil")} Dados principais</button><button class="btn btn-primary" data-add-variant>${icon("plus")} Nova variação</button></div>` : ""}<div class="variable-detail-list">${variants.map((variant) => `<article class="${variant.active === false ? "inactive" : ""}">${ProductImages.markup(product, { variant, className: "variation-row-photo" })}<div><b>${esc(ProductVariations.displayName(variant))}</b><small>${esc(variant.sku) || "Sem SKU"} · ${esc(variant.barcode) || "Sem código"}</small></div><span><b>${money(variant.price)}</b><small>${controlsStock ? `${Number(variant.stock)} un.` : service ? "Serviço" : recurringNoStock ? esc(window.getProductRenewalPeriod?.({...product,durationValue:variant.durationValue ?? product.durationValue,durationUnit:variant.durationUnit || product.durationUnit}) || renewalPeriod) : "Sem estoque"}</small></span>${canEdit ? `<button data-edit-variant="${variant.id}" aria-label="Editar variação">${icon("pencil")}</button>` : ""}${controlsStock && canAdjust ? `<button data-stock-variant="${variant.id}" aria-label="Entrada de estoque">${icon("package-plus")}</button>` : ""}${canEdit ? `<button data-remove-variant="${variant.id}" aria-label="Excluir ou desativar">${icon("trash-2")}</button>` : ""}</article>`).join("") || '<p class="empty">Nenhuma variação cadastrada.</p>'}</div>${controlsStock && canViewStock ? `<p class="muted">${moves.length} movimentação(ões) de estoque no histórico.</p>` : ""}</div></section></div>`;
    $(".close", $("#modal")).onclick = Modais.fechar;
    $("[data-edit-parent]", $("#modal"))?.addEventListener("click", () => ProductImages.openForm(id));
    $("[data-add-variant]", $("#modal"))?.addEventListener("click", () => editVariant(id));
    $$("[data-edit-variant]", $("#modal")).forEach(
      (button) =>
        (button.onclick = () => editVariant(id, button.dataset.editVariant)),
    );
    $$("[data-stock-variant]", $("#modal")).forEach(
      (button) =>
        (button.onclick = () =>
          variantStockEntry(id, button.dataset.stockVariant)),
    );
    $$("[data-remove-variant]", $("#modal")).forEach(
      (button) =>
        (button.onclick = async () => {
          try {
            const variantId = button.dataset.removeVariant,
              variant = ProductVariations.get(variantId),
              sold = DB.carregar().vendas.some((sale) =>
                (sale.itens || []).some((item) => item.variantId === variantId),
              );
            if (!sold && window.getProductDisplayImage(product, variant).own)
              await ProductImageStorage.remove(variant, {
                productId: id,
                variantId,
              });
            const result = ProductVariations.remove(variantId);
            Utils.toast(
              result.deactivated
                ? "Variação desativada porque possui histórico."
                : "Variação e foto excluídas.",
            );
            variableDetails(id);
          } catch (error) {
            Utils.toast(
              error.message || "Não foi possível excluir a variação",
              true,
            );
          }
        }),
    );
    window.lucide?.createIcons();
  }
  function productForm(id) {
    state.menuId = null;
    state.filtersOpen = false;
    const product = id ? Produtos.obter(id) : null;
    if (!id) return chooseProductType();
    if (window.ProductVariations?.isVariable(product)) return variableDetails(id);
    ProductImages.openForm(id, { productType: product?.productType });
  }
  function variantStockEntry(parentId, variantId) {
    const product = Produtos.obter(parentId),
      variant = ProductVariations.get(variantId),
      costField = window.TeamAccess?.has?.("cost.view") ? `<div class="field"><label>Custo unitário</label><input name="custo" inputmode="decimal" value="${variant.cost ?? ""}"></div>` : "";
    modal(
      "Adicionar entrada",
      `<p><b>${esc(product.nome)} — ${esc(ProductVariations.displayName(variant))}</b></p><p>Estoque atual: <b>${Number(variant.stock || 0)} un.</b></p>${window.SpaceContext?.stockMovementFields?.(product) || ""}<div class="field"><label>Quantidade adicionada *</label><input name="quantidade" type="number" inputmode="numeric" min="1" step="1" required></div>${costField}<div class="field"><label>Observação</label><textarea name="observacao" placeholder="Ex.: compra de mercadoria"></textarea></div>`,
      (form) =>
        ProductVariations.stockChange({
          parentProductId: parentId,
          variantId,
          quantity: Number(form.get("quantidade")),
          costUnitario: form.get("custo"),
          observation: form.get("observacao"),
          type: "entrada",
          spaceId: form.get("stockSpaceId"),
        }),
      "Salvar entrada",
    );
  }
  function stockEntry(id) {
    const product = Produtos.obter(id),
      costField = window.TeamAccess?.has?.("cost.view") ? `<div class="field"><label>Custo unitário</label><input name="custo" type="number" inputmode="decimal" min="0" step=".01" value="${product.custo ?? ""}"></div>` : "";
    if (window.ProductVariations?.isVariable(product)) {
      const variants = ProductVariations.active(id);
      $("#modal").innerHTML =
        `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>Escolher variação</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body product-select-list">${variants.map((variant) => `<button data-entry-variant="${variant.id}"><span>${esc(initials(variant.displayName))}</span><b>${esc(variant.displayName)}</b><small>${Number(variant.stock)} un.</small></button>`).join("") || '<p class="empty">Nenhuma variação ativa.</p>'}</div></section></div>`;
      $(".close", $("#modal")).onclick = Modais.fechar;
      $$("[data-entry-variant]", $("#modal")).forEach(
        (button) =>
          (button.onclick = () =>
            variantStockEntry(id, button.dataset.entryVariant)),
      );
      window.lucide?.createIcons();
      return;
    }
    modal(
      "Adicionar entrada",
      `<p><b>${esc(product.nome)}</b></p><p>Estoque atual: <b>${Number(product.estoqueAtual || 0)} un.</b></p>${window.SpaceContext?.stockMovementFields?.(product) || ""}<div class="field"><label>Quantidade adicionada *</label><input name="quantidade" type="number" inputmode="decimal" min="1" step="1" required></div>${costField}<div class="field"><label>Observação</label><textarea name="observacao" placeholder="Ex.: compra de mercadoria"></textarea></div>`,
      (form) =>
        Produtos.entrada(
          id,
          form.get("quantidade"),
          form.get("custo"),
          form.get("observacao"),
          form.get("stockSpaceId"),
        ),
      "Salvar entrada",
    );
  }
  function stockAdjust(id) {
    const product = Produtos.obter(id);
    if (window.ProductVariations?.isVariable(product)) return variableDetails(id);
    modal(
      "Ajustar estoque",
      `<p><b>${esc(product.nome)}</b></p><p>Estoque atual: <b>${Number(product.estoqueAtual || 0)} un.</b></p>${window.SpaceContext?.stockMovementFields?.(product) || ""}<div class="field"><label>Novo estoque *</label><input name="estoque" type="number" inputmode="decimal" step="1" value="${Number(product.estoqueAtual || 0)}" required></div><div class="field"><label>Motivo *</label><textarea name="motivo" required placeholder="Ex.: conferência manual"></textarea></div>`,
      (form) =>
        Produtos.ajustarEstoque(id, form.get("estoque"), form.get("motivo"), form.get("stockSpaceId")),
      "Salvar ajuste",
    );
  }
  function history(id) {
    const product = Produtos.obter(id),
      items = Produtos.historico(id);
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box modal-wide product-history-modal"><header class="modal-head"><h3>Histórico · ${esc(product.nome)}</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body">${items.map((item) => `<div class="product-history-row"><span>${new Date(item.data).toLocaleString("pt-BR")}</span><b>${esc(String(item.tipo).replaceAll("_", " "))}</b><em>${Number(item.estoqueAnterior || 0)} → ${Number(item.estoqueNovo || 0)}</em><small>${esc(item.observacao || "")}</small></div>`).join("") || '<p class="empty">Nenhuma movimentação registrada.</p>'}</div><footer class="modal-foot"><button class="btn btn-primary close">Fechar</button></footer></section></div>`;
    $$("#modal .close").forEach((button) => (button.onclick = Modais.fechar));
    window.lucide?.createIcons();
  }
  function details(id) {
    const product = Produtos.obter(id);
    if (window.ProductVariations?.isVariable(product))
      return variableDetails(id);
    const controlsStock = window.productControlsStock?.(product) ?? (!product.semControleEstoque && product.controlaEstoque !== false),
      service = product.itemKind === "service",
      recurringNoStock = product.productType === "recurring" && !controlsStock,
      canViewStock = canProductAction("inventory.view"),
      moves = canViewStock ? Produtos.historico(id) : [],
      entry = moves.find((m) => m.tipo === "entrada"),
      exit = moves.find((m) => m.tipo === "saida_venda"),
      financial = `<section><h4>Preço</h4><div class="product-detail-grid"><span><small>Preço de venda</small><b>${money(product.preco)}</b></span>${window.TeamAccess?.has?.("cost.view") ? `<span><small>Custo</small><b>${product.custo === null ? "—" : money(product.custo)}</b></span>` : ""}</div></section>`;
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box product-detail-modal"><header class="modal-head"><div><small>Detalhes do ${service ? "serviço" : "produto"}</small><h3>${esc(product.nome)}</h3></div><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><section><h4>Informações</h4><div class="product-detail-grid"><span><small>Categoria</small><b>${esc(product.categoria) || "Sem categoria"}</b></span><span><small>Código</small><b>${esc(product.codigo) || "—"}</b></span><span><small>Status</small><b>${service ? "Serviço" : recurringNoStock ? "Venda com renovação" : statusInfo(product).label}</b></span><span><small>Favorito</small><b>${product.favorito ? "Sim" : "Não"}</b></span></div></section>${service ? `<section><h4>Serviço</h4><div class="product-detail-grid"><span><small>Tipo de item</small><b>Serviço</b></span><span><small>Controle de estoque</small><b>Não utiliza estoque físico</b></span></div></section>` : recurringNoStock ? `<section><h4>Renovação</h4><div class="product-detail-grid"><span><small>Período padrão</small><b>${esc(window.getProductRenewalPeriod?.(product) || "30 dias")}</b></span><span><small>Controle de estoque</small><b>Desativado</b></span></div></section>` : controlsStock ? `<section><h4>Estoque</h4><div class="product-detail-grid"><span><small>Estoque atual</small><b>${Number(product.estoqueAtual || 0)} un.</b></span><span><small>Estoque mínimo</small><b>${Number(product.estoqueMinimo || 0)} un.</b></span>${canViewStock ? `<span><small>Última entrada</small><b>${entry ? new Date(entry.data).toLocaleDateString("pt-BR") : "—"}</b></span><span><small>Última saída</small><b>${exit ? new Date(exit.data).toLocaleDateString("pt-BR") : "—"}</b></span>` : ""}</div></section>` : `<section><h4>Estoque</h4><p>Controle de estoque desativado para este item.</p></section>`}${financial}${canViewStock ? `<section><h4>Histórico</h4><p>${moves.length} movimentação(ões) registrada(s).</p></section>` : ""}</div><footer class="modal-foot">${canViewStock ? `<button class="btn btn-light" data-detail-history="${product.id}">${icon("history")} Histórico</button>` : ""}${canProductAction("products.edit") ? `<button class="btn btn-primary" data-detail-edit="${product.id}">${icon("pencil")} Editar</button>` : ""}</footer></section></div>`;
    $("#modal .close").onclick = Modais.fechar;
    $("[data-detail-history]")?.addEventListener("click", () => { if (canProductAction("inventory.view")) history(id); });
    $("[data-detail-edit]")?.addEventListener("click", () => { if (canProductAction("products.edit")) productForm(id); });
    window.lucide?.createIcons();
  }
  function selectEntry() {
    const list = (products().produtos || []).filter((p) => p.ativo !== false && (window.productControlsStock?.(p) ?? (!p.semControleEstoque && p.controlaEstoque !== false)));
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box product-select-modal"><header class="modal-head"><h3>Selecionar produto</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><label class="product-modal-search">${icon("search")}<input placeholder="Buscar produto…"></label><div class="product-select-list">${list.map((p) => `<button data-select-entry="${p.id}"><span>${esc(initials(p.nome))}</span><b>${esc(p.nome)}</b><small>${Number(p.estoqueAtual || 0)} un.</small></button>`).join("")}</div></div></section></div>`;
    $("#modal .close").onclick = Modais.fechar;
    $("#modal input").oninput = (event) =>
      $$("[data-select-entry]").forEach(
        (button) =>
          (button.hidden = !norm(button.textContent).includes(
            norm(event.target.value),
          )),
      );
    $$("[data-select-entry]").forEach(
      (button) =>
        (button.onclick = () => stockEntry(button.dataset.selectEntry)),
    );
    window.lucide?.createIcons();
  }
  function inventory() {
    const list = (products().produtos || []).filter(
      (p) =>
        p.ativo !== false &&
        (window.productControlsStock?.(p) ?? (!p.semControleEstoque && p.controlaEstoque !== false)) &&
        !window.ProductVariations?.isVariable(p),
    );
    modal(
      "Inventário de estoque",
      `<p>Confira as quantidades e altere somente o que precisar.</p><div class="product-inventory-list">${list.map((p) => `<label><span><b>${esc(p.nome)}</b><small>Atual: ${Number(p.estoqueAtual || 0)} un.</small></span><input name="stock:${p.id}" type="number" inputmode="decimal" step="1" value="${Number(p.estoqueAtual || 0)}"></label>`).join("") || "<p>Nenhum produto com controle de estoque.</p>"}</div>`,
      (form) => {
        list.forEach((p) => {
          const value = Number(form.get(`stock:${p.id}`));
          if (value !== Number(p.estoqueAtual || 0))
            Produtos.ajustarEstoque(p.id, value, "Inventário manual");
        });
      },
      "Salvar inventário",
    );
  }
  function updateFavoriteCards(event) {
    firstBatchMarkup = "";
    const grid = $("#mobile-products");
    if (!grid || !mq.matches || Router.atual() !== "produtos") return;
    dataCache = null;
    const changes = new Map(event.detail.map(change=>[change.id,change]));
    const rows = event.detail.map(change=>Produtos.obter(change.id)).filter(product=>product && product.ativo !== false);
    const visible = window.SpaceContext?.productsForView?.(rows) || rows;
    const count = $('[data-product-filter="favoritos"] b');
    if (count) count.textContent = Number(count.textContent) + visible.reduce((delta,product)=>{
      const change=changes.get(product.id);
      return delta+Number(change.value)-Number(change.previous);
    },0);
    if (state.filter !== "favoritos" && state.sort !== "favoritos") return;

    const list = filtered(), shown = list.slice(0,state.limit);
    const wanted = new Set(shown.map(product=>String(product.id)));
    const existing = new Map();
    for (const node of [...grid.children]) {
      if (wanted.has(node.dataset.productShell)) existing.set(node.dataset.productShell,node);
      else node.remove();
    }
    let added = false;
    shown.forEach((product,index)=>{
      let node = existing.get(String(product.id));
      if (!node) {
        const template = document.createElement("template");
        template.innerHTML = card(product,index);
        node = template.content.firstElementChild;
        bindSwipe(node);
        added = true;
      }
      const current = grid.children[index] || null;
      if (node !== current) grid.insertBefore(node,current);
    });
    if (!shown.length) {
      grid.innerHTML = empty(list);
      $("[data-clear-product-filters]",grid)?.addEventListener("click",clearFilters);
      added = true;
    }
    if (list.length <= state.limit) {
      observer?.disconnect();
      $("#mobile-product-sentinel")?.remove();
    } else if (!$("#mobile-product-sentinel")) {
      grid.insertAdjacentHTML("afterend",moreProductsMarkup);
      bindProductSentinel();
    }
    if (added) paintIcons(grid);
  }
  window.addEventListener("mobile-product-favorites-updated",updateFavoriteCards);
  function bindProductSentinel() {
    observer?.disconnect();
    const sentinel = $("#mobile-product-sentinel");
    if (!sentinel) return;
    observer = new IntersectionObserver(entries=>{
      if (sentinel.isConnected && entries[0].isIntersecting) {
        const grid = $("#mobile-products");
        if (state.limit !== initialBatch || !firstBatchMarkup || !grid) {
          state.limit += 50;
          return refresh();
        }
        dataCache = null;
        const list = filtered();
        state.limit = 50;
        if (list.slice(0, initialBatch).map(card).join("") !== firstBatchMarkup ||
            grid.children.length !== initialBatch) return refresh();
        firstBatchMarkup = "";
        const more = list.slice(initialBatch, state.limit);
        grid.insertAdjacentHTML("beforeend", more.map((product, i) => card(product, i + initialBatch)).join(""));
        Array.from(grid.children).slice(initialBatch).forEach(bindSwipe);
        paintIcons(grid);
        if (list.length <= state.limit) {
          observer.disconnect();
          sentinel.remove();
        } else {
          // A second immediate scroll may skip the non-intersecting frame.
          bindProductSentinel();
        }
      }
    },{rootMargin:"220px"});
    observer.observe(sentinel);
  }
  function clearFilters() {
    state.query = "";
    state.filter = "todos";
    state.category = "todos";
    refresh(true);
  }
  function closeSheet() {
    if (state.menuId && !state.filtersOpen) {
      const id = state.menuId;
      dismissSheets();
      $(`[data-product-card="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
      return;
    }
    state.menuId = null;
    state.filtersOpen = false;
    refresh();
  }
  function dismissSheets() {
    state.menuId = null;
    state.filtersOpen = false;
    $(".product-action-sheet")?.remove();
    $(".product-filter-sheet")?.remove();
    $(".product-sheet-overlay")?.remove();
  }
  function performSwipe(action, id) {
    if (action === "entry" && canProductAction("inventory.adjust")) stockEntry(id);
    if (action === "edit" && canProductAction("products.edit")) productForm(id);
  }
  function bindSwipe(shell) {
    if (state.view !== "list") return;
    const card = $(".mobile-product-card", shell);
    let startX = 0,
      startY = 0,
      delta = 0,
      dragging = false,
      pointer = null,
      horizontal = false,
      swiped = false;
    const reset = () => {
      card.style.transition = "transform .24s ease";
      card.style.transform = "translateX(0)";
      shell.classList.remove("swipe-right", "swipe-left", "ready");
      setTimeout(() => (card.style.transition = ""), 250);
    };
    card.addEventListener("pointerdown", (event) => {
      swiped = false;
      if (window.ProductSelection?.active?.()) return;
      if (event.target.closest("button,input,a,select")) return;
      startX = event.clientX;
      startY = event.clientY;
      pointer = event.pointerId;
      delta = 0;
      horizontal = false;
      dragging = true;
      card.setPointerCapture?.(pointer);
    });
    card.addEventListener("pointermove", (event) => {
      if (window.ProductSelection?.active?.()) { dragging = false; reset(); return; }
      if (!dragging || event.pointerId !== pointer) return;
      const dx = event.clientX - startX,
        dy = event.clientY - startY;
      if (!horizontal && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        dragging = false;
        return;
      }
      if (Math.abs(dx) > 8) horizontal = true;
      if (!horizontal) return;
      if (dx > 0 && shell.dataset.controlsStock !== "true") return;
      delta = Math.max(
        -card.offsetWidth * 0.62,
        Math.min(card.offsetWidth * 0.62, dx),
      );
      card.style.transform = `translateX(${delta}px)`;
      shell.classList.toggle("swipe-right", delta > 0);
      shell.classList.toggle("swipe-left", delta < 0);
      shell.classList.toggle(
        "ready",
        Math.abs(delta) >= card.offsetWidth * 0.4,
      );
    });
    const end = (event) => {
      if (window.ProductSelection?.active?.()) { dragging = false; reset(); return; }
      if (!dragging || event.pointerId !== pointer) return;
      dragging = false;
      if (horizontal && Math.abs(delta) >= card.offsetWidth * 0.4) {
        const action = delta > 0 ? "entry" : "edit";
        swiped = true;
        if (action === "entry" && (shell.dataset.controlsStock !== "true" || !canProductAction("inventory.adjust"))) return reset();
        if (action === "edit" && !canProductAction("products.edit")) return reset();
        card.style.transition = "transform .2s ease";
        card.style.transform = `translateX(${delta > 0 ? card.offsetWidth : -card.offsetWidth}px)`;
        navigator.vibrate?.(30);
        setTimeout(() => {
          performSwipe(action, shell.dataset.productShell);
          reset();
        }, 180);
      } else reset();
    };
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", () => { dragging = false; reset(); });
    card.addEventListener("click", event => {
      if (!swiped || !event.isTrusted || event.detail === 0) return;
      swiped = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }
  function openCardMenu(id) {
    const page = $(".products-mobile-page");
    if (!page) return;
    state.menuId = id;
    const markup = menuSheet();
    if (!markup) { state.menuId = null; return; }
    $(".product-action-sheet", page)?.remove();
    let overlay = $(".product-sheet-overlay", page);
    if (!overlay) {
      page.insertAdjacentHTML("beforeend", '<div class="product-sheet-overlay" data-product-sheet-close></div>');
      overlay = $(".product-sheet-overlay", page);
    }
    overlay.classList.add("open");
    overlay.onclick = closeSheet;
    page.insertAdjacentHTML("beforeend", markup);
    bindMenuSheet();
    const close = $(".product-action-sheet [data-product-sheet-close]", page);
    close.onclick = closeSheet;
    close.focus({preventScroll:true});
    paintIcons($(".product-action-sheet", page));
  }
  function bindMenuSheet() {
    const sheet = $(".product-action-sheet");
    if (!sheet) return;
    sheet.onkeydown = event => { if (event.key === "Escape") closeSheet(); };
    const bindAction = (attribute, permission, action) => {
      const button = sheet.querySelector(`[${attribute}]`);
      if (!button) return;
      button.onclick = () => {
        if (!canProductAction(permission)) return;
        const id = button.getAttribute(attribute);
        dismissSheets();
        action(id);
      };
    };
    bindAction("data-product-details", "products.view", details);
    bindAction("data-product-entry", "inventory.adjust", stockEntry);
    bindAction("data-product-adjust", "inventory.adjust", stockAdjust);
    bindAction("data-product-history", "inventory.view", history);
    bindAction("data-product-edit", "products.edit", productForm);
    bindAction("data-product-review-spaces", "products.edit", id => window.SpaceContext.reviewProductSpaces(id));
    bindAction("data-product-delete", "products.edit", id => window.ProductSelection.open([id], "delete"));
  }
  function bind() {
    window.SpaceContext?.bind?.($("#app"));
    const search = $("#mobile-product-search"),
      sort = $("#mobile-product-sort");
    if (!search) return;
    updateFab();
    sort.value = state.sort;
    let timer;
    search.oninput = (event) => {
      clearTimeout(timer);
      state.query = event.target.value;
      timer = setTimeout(() => refresh(true), 140);
    };
    sort.onchange = (event) => {
      state.sort = event.target.value;
      saveState();
      refresh(true);
    };
    $$("[data-product-filter]").forEach(
      (button) =>
        (button.onclick = () => {
          state.filter = button.dataset.productFilter;
          state.filtersOpen = false;
          if (state.filter === "favoritos" && state.sort === "favoritos")
            state.sort = "nomeAsc";
          refresh(true);
        }),
    );
    $$("[data-product-view]").forEach(
      (button) =>
        (button.onclick = () => {
          state.view = button.dataset.productView;
          saveState();
          refresh(false);
        }),
    );
    $("#mobile-product-open-filters").onclick = () => {
      state.filtersOpen = true;
      refresh();
    };
    $$("[data-product-category]").forEach(
      (button) =>
        (button.onclick = () => {
          state.category = button.dataset.productCategory;
          state.filtersOpen = false;
          refresh(true);
        }),
    );
    $$("[data-product-sheet-close]").forEach(
      (button) => (button.onclick = closeSheet),
    );
    $$("[data-product-new]").forEach(
      (button) => (button.onclick = () => productForm()),
    );
    $("[data-product-entry-select]").onclick = selectEntry;
    $("[data-product-spreadsheet]").onclick = () => window.ProductSpreadsheetUI.open();
    $("[data-product-inventory]").onclick = inventory;
    $$("[data-clear-product-filters]").forEach(button=>button.onclick=clearFilters);
    const actions = $(".mobile-product-actions-menu");
    actions?.addEventListener("click",event=>{if(event.target.closest("button"))actions.open=false;});
    actions?.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&actions.open){actions.open=false;actions.querySelector("summary").focus();}
    });
    $("#mobile-products").onclick = (event) => {
      const favorite = event.target.closest("[data-product-favorite]");
      if (favorite) {
        event.stopPropagation();
        return Produtos.toggleMobileFavorite(favorite.dataset.productFavorite);
      }
      const card = event.target.closest("[data-product-card]");
      if (card) openCardMenu(card.dataset.productCard);
    };
    $("#mobile-products").onkeydown = (event) => {
      if (["Enter", " "].includes(event.key) && event.target.matches("[data-product-card]")) {
        event.preventDefault();
        openCardMenu(event.target.dataset.productCard);
      }
    };
    bindMenuSheet();
    $$("[data-product-shell]").forEach(bindSwipe);
    bindProductSentinel();
    paintIcons(search.closest(".products-mobile-page"));
  }
  function updateFab() {
    window.BarcodePrimaryFab?.update?.({hydrateIcons: false});
    paintIcons($("#mobile-client-fab"));
  }
  const bindProducts = bind,
    openModal = modal,
    openHistory = history;
  bind = function () {
    bindProducts();
    const favorites = $('[data-product-filter="favoritos"]');
    if (favorites)
      favorites.onclick = () => {
        state.filter = "favoritos";
        state.sort = "nomeAsc";
        saveState();
        refresh(true);
      };
  };
  modal = function (...args) {
    state.menuId = null;
    state.filtersOpen = false;
    $(".product-action-sheet")?.remove();
    $(".product-filter-sheet")?.remove();
    $(".product-sheet-overlay")?.remove();
    return openModal(...args);
  };
  history = function (id) {
    state.menuId = null;
    state.filtersOpen = false;
    $(".product-action-sheet")?.remove();
    $(".product-sheet-overlay")?.remove();
    return openHistory(id);
  };
  $("#mobile-client-fab")?.addEventListener("click", (event) => {
    if (
      Router.atual() === "produtos" &&
      event.currentTarget.dataset.primaryAction === "scan-product"
    )
      window.BarcodeWorkflows?.productLookup?.();
  });
  addEventListener("hashchange", updateFab);
  new MutationObserver(() => {
    const page = $("#app .products-mobile-page");
    if (!page) {
      firstBatchMarkup = "";
      observer?.disconnect();
      return;
    }
    if (!page.dataset.productsBound) {
      page.dataset.productsBound = "true";
      queueMicrotask(bind);
    }
  }).observe($("#app"), { childList: true });
  function applyFilter(filter = "todos", sort = "nomeAsc") {
    state.filter = filter;
    state.sort = sort;
    state.query = "";
    state.limit = initialBatch;
    state.menuId = null;
    state.filtersOpen = false;
    dataCache = null;
    saveState();
  }
  function search(query) {
    const root = $("#mobile-products");
    if (!root) return;
    const end = window.VeconiPerformance?.begin("products.search");
    state.query = query;
    state.limit = initialBatch;
    dataCache = null;
    observer?.disconnect();
    $("#mobile-product-sentinel")?.remove();
    const list = filtered(),
      shown = list.slice(0, state.limit);
    root.innerHTML = cards(shown) + empty(list);
    $$("[data-product-shell]", root).forEach(bindSwipe);
    $("[data-clear-product-filters]", root)?.addEventListener("click", clearFilters);
    $("[data-product-new]", root)?.addEventListener("click", () => productForm());
    if (shown.length < list.length) {
      root.insertAdjacentHTML("afterend", moreProductsMarkup);
      bindProductSentinel();
    }
    paintIcons(root);
    end?.();
  }
  window.ProdutosMobile = {
    isMobile: () => mq.matches,
    render,
    bind,
    refresh,
    dismissSheets,
    applyFilter,
    search,
    productForm,
    variableDetails,
    stockEntry,
    stockAdjust,
    history,
    details,
    getProductStockStatus: status,
    stockPercent,
  };
})();
