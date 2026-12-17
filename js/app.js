(() => {
  "use strict";
  const $ = (s, e = document) => e.querySelector(s),
    $$ = (s, e = document) => [...e.querySelectorAll(s)],
    { dinheiro, dataHora, escapar, telefoneWhatsApp, toast } = Utils;
  let carrinho = [];
  const desktopProductState = { query: "", filter: "todos", limit: 40 };
  const activeSalesSpaceId = () => {
      if (!window.SpaceContext) throw Error("O contexto de espaços ainda não foi carregado.");
      return window.SpaceContext.requireSalesSpace();
    },
    availableForCurrentSale = (product) => {
      const spaceId = String(window.SpaceContext?.salesId?.() || "").trim();
      return Boolean(spaceId) &&
        window.SpaceContext?.productAllowsSpace?.(product, spaceId) !== false;
    };
  const icon = (n) => `<i data-lucide="${n}"></i>`,
    cartKey = (item) =>
      window.ProductVariations?.itemKey?.(item) ||
      String(item?.produtoId || ""),
    cabecalho = (titulo, sub, acoes = "") =>
      `<div class="page-head"><div><h2>${titulo}</h2><p>${sub}</p></div>${acoes ? `<div class="head-actions">${acoes}</div>` : ""}</div>`,
    vazio = (texto) =>
      `<div class="empty">${icon("inbox")}<div>${texto}</div></div>`,
    metric = (titulo, valor, sub, ico) =>
      `<article class="metric-card"><div class="metric-top"><span>${titulo}</span><span class="metric-icon">${icon(ico)}</span></div><strong>${valor}</strong><small>${sub}</small></article>`;
  function aplicarInputModes(root = document) {
    $$('input[type="number"]', root).forEach((i) =>
      i.setAttribute("inputmode", "decimal"),
    );
    $$('input[name*="telefone"],input[type="tel"]', root).forEach((i) =>
      i.setAttribute("inputmode", "tel"),
    );
  }
  function abrirFormulario(titulo, conteudo, salvar, label = "Salvar") {
    const root = $("#modal");
    root.innerHTML = `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>${titulo}</h3><button class="icon-btn close">${icon("x")}</button></header><form><div class="modal-body">${conteudo}</div><footer class="modal-foot"><button type="button" class="btn btn-light cancel">Cancelar</button><button class="btn btn-primary">${label}</button></footer></form></section></div>`;
    root
      .querySelectorAll(".close,.cancel")
      .forEach((b) => (b.onclick = Modais.fechar));
    root.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      if (form.dataset.saving) return;
      form.dataset.saving = "1";
      try {
        await salvar(new FormData(form));
        await DB.flush?.();
        Modais.fechar();
        mountRoute(Router.atual());
      } catch (err) {
        toast(err.message, true);
      } finally { delete form.dataset.saving; }
    };
    aplicarInputModes(root);
    window.lucide?.createIcons();
  }
  function abrirResolucaoCancelamento(error, saleId = "") {
    const conflitos = error?.conflicts || [];
    abrirFormulario(
      "Benefícios já utilizados",
      `<section class="campaign-cancellation-warning">${icon("triangle-alert")}<div><h4>Esta venda gerou benefícios que já foram utilizados.</h4><p>O cancelamento será registrado sem apagar o histórico. O saldo utilizado ficará como dívida de pontos ou recompensa no progresso do cliente.</p></div></section><div class="campaign-cancellation-impact">${conflitos.map((item) => `<article><b>${escapar(item.campaignName || "Campanha")}</b><span>${item.pointsDebt ? `${Number(item.pointsDebt)} ponto(s) utilizados` : ""}${item.pointsDebt && item.rewardDebt ? " · " : ""}${item.rewardDebt ? `${Number(item.rewardDebt)} recompensa(s) utilizada(s)` : ""}</span></article>`).join("")}</div><div class="field"><label>Motivo da resolução administrativa</label><textarea name="campaignResolutionReason" required minlength="8" placeholder="Ex.: Venda cancelada após devolução do pedido"></textarea><small>Esta justificativa ficará registrada no histórico da campanha.</small></div><label class="campaign-resolution-consent"><input type="checkbox" name="confirmBenefitDebt" required> Entendo que o benefício já entregue será registrado como pendência no progresso do cliente.</label>`,
      async (form) => {
        const reason = String(form.get("campaignResolutionReason") || "").trim();
        if (reason.length < 8) throw Error("Informe um motivo com pelo menos 8 caracteres.");
        if (!form.get("confirmBenefitDebt")) throw Error("Confirme o registro da pendência de benefício.");
        const removed = Vendas.desfazerUltima({
          saleId,
          administrativeResolution: {
            mode: "record_benefit_debt",
            reason,
            actorId: window.FirebaseSession?.profile?.uid || null,
          },
        });
        await window.SyncFirebase?.confirmSaleUndo?.(removed);
        toast("Venda cancelada com ajuste de campanha registrado");
      },
      "Cancelar e registrar ajuste",
    );
  }
  async function requestSafeSaleUndo(saleId = "") {
    const latest = Vendas.ultima?.();
    if (latest?.monetaryPolicy === window.SaleMoney?.DISCOUNT_POLICY && latest?.monetaryPolicy &&
        (!saleId || String(latest.id) === String(saleId))) {
      try { await window.SaleCancellation.open(latest.id); }
      catch(error) { toast(error.message,true); }
      return;
    }
    if (!latest || (saleId && String(latest.id) !== String(saleId))) {
      toast("Somente a venda mais recente pode ser desfeita com segurança", true);
      return;
    }
    const origin = JSON.stringify([window.FirebaseSession?.user?.uid, DB.getBusinessId?.(), DB.getWorkspaceGeneration?.()]);
    const verify = async () => {
      if (origin !== JSON.stringify([window.FirebaseSession?.user?.uid, DB.getBusinessId?.(), DB.getWorkspaceGeneration?.()])) throw Error('A sessão mudou. Reabra a venda na conta correta.');
      if (navigator.onLine === false || !window.FirebaseCallable) throw Error('Conecte-se para verificar trocas e cancelar esta venda com segurança.');
      const result = await window.FirebaseCallable('checkSaleExchangeUndo', {businessId:DB.getBusinessId(),workspaceGeneration:DB.getWorkspaceGeneration(),saleId:latest.id});
      if (origin !== JSON.stringify([window.FirebaseSession?.user?.uid, DB.getBusinessId?.(), DB.getWorkspaceGeneration?.()])) throw Error('A sessão mudou. Nenhuma alteração local foi aplicada.');
      if (!(result.data ?? result).allowed) throw Error('Esta venda possui troca vinculada. A venda original é preservada e não pode ser desfeita.');
    };
    if (latest.source !== 'exchange_credit_checkout') {
      try { await verify(); } catch (error) { toast(error.message,true); return; }
    }
    abrirFormulario(
      "Desfazer última venda",
      latest.source === 'exchange_credit_checkout'
        ? '<p>O estoque será restaurado e exatamente o crédito de troca utilizado voltará ao cliente. Somente o pagamento complementar será revertido. Requer conexão.</p>'
        : "<p>O estoque, o saldo do cliente, as campanhas e as renovações vinculadas serão restaurados pelo fluxo seguro.</p>",
      async () => {
        try {
          if (latest.source === 'exchange_credit_checkout') {
            await window.ExchangeCreditCheckout.cancel(latest);
            toast('Venda cancelada. Crédito e estoque restaurados uma única vez.');
            return;
          }
          await verify();
          if ((latest.formaPagamento === "fiado" || latest.status === "fiado") &&
            typeof window.SyncFirebase?.confirmSaleUndo !== "function")
            throw Error("A confirmação financeira não está pronta. Aguarde a inicialização antes de cancelar.");
          const removed = Vendas.desfazerUltima({saleId:latest.id});
          await window.SyncFirebase?.confirmSaleUndo?.(removed);
          toast("Venda desfeita com sucesso");
        } catch (error) {
          if (error?.code !== "campaign-redemption-conflict") throw error;
          setTimeout(() => abrirResolucaoCancelamento(error, latest.id), 0);
        }
      },
      "Desfazer venda",
    );
  }
  window.requestSafeSaleUndo = requestSafeSaleUndo;
  function resumoFechamento() {
    const base = (DB.readForView?.()||DB.carregar()),
      d = window.SpaceContext?.contextualData?.(base, "home") || base,
      vendas = d.vendas.filter((v) => Utils.hoje(v.data) && window.PerformanceModel?.validSale?.(v)!==false),
      pagamentos = d.pagamentos.filter((p) => Utils.hoje(p.data)),
      exchangeRows=(window.ExchangeEconomics?.forData?.(d)||[]).filter(row=>Utils.hoje(row.createdAt)),
      exchangeAdjustment=exchangeRows.reduce((sum,row)=>sum+row.differenceCents,0)/100,
      vendido = vendas.reduce(
        (s, v) => s + Number(v.valorFinal ?? v.valorTotal),
        0,
      )+exchangeAdjustment,
      recebido = pagamentos.reduce((s, p) => s + Number(p.valor), 0),
      fiado = vendas
        .filter((v) => v.status === "fiado")
        .reduce((s, v) => s + Number(v.valorFinal ?? v.valorTotal), 0),
      { valor: lucro, aviso: avisoLucro } = lucroDoDia(vendas, exchangeRows),
      clientes = new Set(vendas.map((v) => v.clienteId).filter(Boolean)).size;
    return {
      vendido,
      exchangeAdjustment,
      recebido,
      fiado,
      lucro,
      avisoLucro,
      vendas: vendas.length,
      clientes,
      crm: () =>
        window.OperationMode?.enabled?.("crm") !== false &&
        window.OperationMode?.can?.("viewCRM") !== false
          ? CRMDashboard.render()
          : `<section class="panel empty-state"><h2>CRM indisponível</h2><p>O módulo está desativado ou seu perfil não possui permissão para visualizar dados de relacionamento.</p><button class="btn btn-primary" data-go="clientes">Voltar para Clientes</button></section>`,
      texto: [
        `Fechamento do dia - ${new Date().toLocaleDateString("pt-BR")}`,
        `Total vendido: ${dinheiro(vendido)}`,
        window.TeamAccess?.has?.("financial.view") ? `Total recebido: ${dinheiro(recebido)}` : null,
        window.TeamAccess?.has?.("financial.view") ? `Total fiado: ${dinheiro(fiado)}` : null,
        window.TeamAccess?.has?.("profit.view") ? `Lucro estimado: ${lucro===null?`Não disponível — ${avisoLucro||'custos em revisão'}`:dinheiro(lucro)+(avisoLucro?` (${avisoLucro})`:'')}` : null,
        `Vendas: ${vendas.length}`,
        `Clientes atendidos: ${clientes}`,
      ].filter(Boolean).join("\n"),
    };
  }
  // Lucro do dia em reais pelo cálculo único (PerformanceModel); null = em revisão.
  function lucroDoDia(vendas, ajustesDeTroca) {
    if (ajustesDeTroca.length || Boolean(window.ExchangeEconomics) && window.ExchangeEconomics.state?.().ready !== true)
      return { valor: null, aviso: "custos da troca em revisão" };
    const total = window.PerformanceModel?.commercial?.(vendas, { cached: true }),
      aviso = window.PerformanceModel?.costNotice?.(total) || "";
    return { valor: !total || total.profitCents === null ? null : total.profitCents / 100, aviso: aviso.toLowerCase() };
  }
  function resumoEstoque() {
    const base = (DB.readForView?.()||DB.carregar()),
      d = window.SpaceContext?.contextualData?.(base, "home") || base,
      produtos = d.produtos.filter((p) => p.ativo !== false),
      esgotados = produtos.filter(
        (p) => getProductStockStatus(p) === "esgotado",
      ),
      baixos = produtos.filter((p) => getProductStockStatus(p) === "baixo"),
      vendidos = new Map();
    d.vendas
      .filter((v) => Utils.hoje(v.data))
      .forEach((v) =>
        v.itens.forEach((i) =>
          vendidos.set(i.produtoId, {
            nome: i.nome,
            quantidade:
              (vendidos.get(i.produtoId)?.quantidade || 0) +
              Number(i.quantidade || 0),
          }),
        ),
      );
    const maisVendidos = [...vendidos.values()]
        .sort((a, b) => b.quantidade - a.quantidade)
        .slice(0, 3),
      reposicao = [...esgotados, ...baixos].slice(0, 4);
    return { esgotados, baixos, maisVendidos, reposicao };
  }
  function blocoAlertasEstoque() {
    const e = resumoEstoque();
    return `<section class="panel stock-alerts"><div class="panel-head"><h3>Alertas de estoque</h3><button class="btn btn-light btn-sm" data-go="produtos">${icon("package")} Ver produtos</button></div><div class="stock-alert-grid"><div class="stock-alert danger"><b>${e.esgotados.length}</b><span>Produtos esgotados</span></div><div class="stock-alert warning"><b>${e.baixos.length}</b><span>Abaixo do mínimo</span></div><div><h4>Mais vendidos hoje</h4>${e.maisVendidos.length ? e.maisVendidos.map((p) => `<p>${escapar(p.nome)} <b>${p.quantidade} un.</b></p>`).join("") : '<p class="muted">Nenhuma venda hoje</p>'}</div><div><h4>Sugestão de reposição</h4>${e.reposicao.length ? e.reposicao.map((p) => `<p>${escapar(p.nome)} <b>${Number(p.estoqueAtual || 0)} un.</b></p>`).join("") : '<p class="muted">Estoque tranquilo por enquanto</p>'}</div></div></section>`;
  }
  function inicio() {
    if((window.PerformanceAccess?.restricted() || window.TeamAccess?.requiresDailyDashboard?.()))return window.PerformanceAccess?.render?.() || '<section role="status">Não foi possível carregar os indicadores. Reabra o aplicativo sem limpar os dados.</section>';
    const base = (DB.readForView?.()||DB.carregar()),
      d = window.SpaceContext?.contextualData?.(base, "home") || base,
      hoje = d.vendas.filter((v) => Utils.hoje(v.data) && window.PerformanceModel?.validSale?.(v)!==false),
      exchangeRows=(window.ExchangeEconomics?.forData?.(d)||[]).filter(row=>Utils.hoje(row.createdAt)),
      valorHoje = hoje.reduce(
        (s, v) => s + Number(v.valorFinal ?? v.valorTotal),
        0,
      )+exchangeRows.reduce((sum,row)=>sum+row.differenceCents,0)/100,
      { valor: lucroHoje, aviso: avisoLucroHoje } = lucroDoDia(hoje, exchangeRows),
      fiado = d.clientes.reduce(
        (s, c) => s + (window.Clientes?.financialStatus?.(c).debt??Math.abs(Math.min(0,c.saldo))),
        0,
      ),
      recebido = d.pagamentos
        .filter((p) => Utils.mesAtual(p.data))
        .reduce((s, p) => s + p.valor, 0),
      f = resumoFechamento(),
      ultima = Vendas.ultima(),
      profitMetrics = window.TeamAccess?.has?.("profit.view") ? metric("Lucro hoje", lucroHoje===null?'Não disponível':dinheiro(lucroHoje), avisoLucroHoje || "privado", "trending-up") : "",
      financialMetrics = window.TeamAccess?.has?.("financial.view") ? `${metric("Fiado em aberto", dinheiro(fiado), "saldo de clientes", "hand-coins")}${metric("Recebido no mês", dinheiro(recebido), "pagamentos", "wallet-cards")}` : "",
      closingFinancial = window.TeamAccess?.has?.("financial.view") ? `${metric("Recebido", dinheiro(f.recebido), "pagamentos", "wallet-cards")}${metric("Fiado", dinheiro(f.fiado), "novas contas", "hand-coins")}` : "",
      closingProfit = window.TeamAccess?.has?.("profit.view") ? metric("Lucro estimado", f.lucro===null?'Não disponível':dinheiro(f.lucro), f.avisoLucro || "privado", "trending-up") : "";
    return (
      cabecalho("Olá! Vamos vender?", "Seu resumo rápido do seu negócio.") +
      `<section class="metrics">${metric("Vendas hoje", hoje.length, "registros", "shopping-cart")}${metric("Vendido hoje", dinheiro(valorHoje), "valor final", "circle-dollar-sign")}${profitMetrics}${financialMetrics}${metric("Clientes", d.clientes.length, "cadastrados", "users")}${metric("Produtos", d.produtos.length, "cadastrados", "candy")}</section><section class="quick-actions"><button class="quick-card" data-go="vender"><span>${icon("plus")}</span><span><strong>Registrar venda</strong><small>Venda paga ou fiado</small></span></button>${window.TeamAccess?.has?.("customers.receiveDebt") ? `<button class="quick-card" data-go="fiados"><span>${icon("banknote-arrow-down")}</span><span><strong>Receber pagamento</strong><small>Baixar saldo do cliente</small></span></button>` : ""}</section>${blocoAlertasEstoque()}<section class="panel closing-panel"><div class="panel-head"><h3>Fechamento do dia</h3></div><div class="modal-body"><div class="closing-grid">${metric("Vendido", dinheiro(f.vendido), "hoje", "circle-dollar-sign")}${closingFinancial}${closingProfit}${metric("Vendas", f.vendas, "realizadas", "shopping-cart")}${metric("Clientes", f.clientes, "atendidos", "users")}</div><div class="closing-actions"><button class="btn btn-light" data-copy-closing>${icon("copy")} Copiar resumo</button><button class="btn btn-whatsapp" data-share-closing>${icon("message-circle")} Compartilhar no WhatsApp</button>${ultima && window.TeamAccess?.has?.("sales.cancel") ? `<button class="btn btn-danger undo-sale" data-undo-sale ${Vendas.podeDesfazer() ? "" : "disabled"}>${icon("undo-2")} Desfazer última venda</button>` : ""}</div></div></section>${historicoTabela([...d.vendas].reverse().slice(0, 5), "Vendas recentes")}`
    );
  }
  function clienteCard(c) {
    const tel = Utils.somenteNumeros(c.telefone),
      saldo = Number(c.saldo || 0),
      classe = saldo < 0 ? "debit" : saldo > 0 ? "credit" : "zero",
      rotulo =
        saldo < 0 ? "Débito" : saldo > 0 ? "Crédito" : "Sem saldo em aberto";
    return `<article class="entity-card"><div class="entity-head"><div><h3>${escapar(c.nome)}</h3><p>${escapar(c.telefone) || "Sem telefone"}</p></div><span class="badge balance-badge ${classe}">${rotulo}</span></div><div class="entity-stats"><div class="entity-stat"><small>Última compra</small><strong>${c.ultimaCompra ? new Date(c.ultimaCompra).toLocaleDateString("pt-BR") : "—"}</strong></div><div class="entity-stat"><small>Total comprado</small><strong>${dinheiro(c.totalComprado)}</strong></div><div class="entity-stat"><small>Saldo</small><strong>${saldo === 0 ? "Zerado" : dinheiro(Math.abs(saldo))}</strong></div></div><div class="balance ${classe}"><span>${rotulo}</span><b class="${classe}">${saldo === 0 ? "—" : dinheiro(Math.abs(saldo))}</b></div><div class="actions"><button class="btn btn-whatsapp btn-sm" data-client-whatsapp="${c.id}" ${tel.length < 10 ? "disabled" : ""}>${icon("message-circle")} WhatsApp</button><button class="btn btn-light btn-sm" data-client-charges="${c.id}">${icon("history")} Cobranças</button><button class="btn btn-dark btn-sm" data-adjust-client="${c.id}">${icon("scale")} Ajustar saldo</button><button class="btn btn-light btn-sm" data-edit-client="${c.id}">${icon("pencil")} Editar</button><button class="btn btn-danger btn-sm" data-delete-client="${c.id}">${icon("trash-2")} Excluir</button></div></article>`;
  }
  function clientes() {
    if (window.ClientesPage) return ClientesPage.render();
    const lista = Clientes.listar(),
      debito = lista.reduce((s, c) => s + (window.Clientes?.financialStatus?.(c).debt??Math.abs(Math.min(0,c.saldo))), 0),
      credito = lista.reduce((s, c) => s + Math.max(0, c.saldo), 0);
    return (
      cabecalho(
        "Clientes",
        "Contas, compras e contato em um só lugar.",
        `<button class="btn btn-dark" data-go="cobrancas">${icon("send")} Cobrança em lote</button><button class="btn btn-light" id="import-csv">${icon("file-up")} Importar CSV</button><button class="btn btn-primary" id="new-client">${icon("user-plus")} Novo cliente</button>`,
      ) +
      `<div class="toolbar"><input class="search" id="search" placeholder="Buscar por nome ou telefone..."></div><section class="entity-grid" id="entity-list">${lista.map(clienteCard).join("") || vazio("Nenhum cliente cadastrado")}</section><div class="fixed-totals"><span>Débitos: <b>${dinheiro(debito)}</b></span><span>Créditos: <b>${dinheiro(credito)}</b></span></div>`
    );
  }
  function produtoCard(p) {
    const st = Produtos.status(p),
      rotulo = {
        disponivel: "Disponível",
        baixo: "Baixo estoque",
        esgotado: "Esgotado",
        "sem-controle": "Sem controle",
      }[st],
      variable = p.productType === "variable",
      controlsStock = !p.semControleEstoque && p.controlaEstoque !== false,
      estoque = Number(variable ? p.totalStock : p.estoqueAtual || 0),
      stockTone = window.getProductStockTone?.(p) || "neutral",
      stockToneClass = `stock-${stockTone}`,
      preco =
        variable && Number(p.minPrice) !== Number(p.maxPrice)
          ? `${dinheiro(p.minPrice)} – ${dinheiro(p.maxPrice)}`
          : dinheiro(variable ? p.minPrice : p.preco);
    return `<article class="desktop-product-card ${st}" data-product-card="${p.id}"><div class="desktop-product-card-media">${window.ProductImages?.markup(p, { className: "desktop-product-card-photo" }) || `<span class="desktop-product-card-photo product-photo-shell is-fallback"><span class="product-photo-fallback">${escapar(String(p.nome || "?").slice(0, 2).toUpperCase())}</span></span>`}<button class="desktop-product-favorite ${p.favorito ? "active" : ""}" data-product-favorite="${p.id}" aria-label="${p.favorito ? "Remover dos favoritos" : "Adicionar aos favoritos"}" aria-pressed="${Boolean(p.favorito)}">${icon("star")}</button></div><div class="desktop-product-card-body"><header class="desktop-product-card-head"><div class="desktop-product-card-title"><h3 title="${escapar(p.nome)}">${escapar(p.nome)}</h3><p>${escapar(p.categoria) || "Sem categoria"}${variable ? ` · ${Number(p.activeVariationCount || 0)} variações` : p.codigo ? ` · ${escapar(p.codigo)}` : ""}</p>${p._variationMatch ? `<small class="variation-search-match">Encontrado em ${escapar(p._variationMatch)}</small>` : ""}</div><span class="desktop-product-status ${st} ${st === "baixo" ? stockTone === "warning" ? "stock-at-minimum" : "stock-below-minimum" : ""}">${rotulo}</span></header><section class="desktop-product-metrics"><div class="desktop-product-metric"><small>Preço</small><strong>${preco}</strong></div><div class="desktop-product-metric ${stockToneClass}"><small>Estoque</small><strong>${controlsStock ? `${estoque} un.` : "—"}</strong></div><div class="desktop-product-metric"><small>Variações</small><strong>${variable ? Number(p.activeVariationCount || 0) : "—"}</strong></div></section><footer class="desktop-product-card-actions">${controlsStock ? `<button class="btn btn-primary btn-sm" data-stock-entry="${p.id}">${icon("plus")} Adicionar entrada</button>` : ""}<button class="btn btn-light btn-sm" data-stock-history="${p.id}">${icon("history")} Histórico</button>${variable ? `<button class="btn btn-light btn-sm" data-edit-product="${p.id}">${icon("tags")} Variações</button>` : ""}<details class="desktop-product-more"><summary aria-label="Mais ações de ${escapar(p.nome)}">${icon("ellipsis-vertical")}</summary><div class="desktop-product-more-menu">${window.SpaceContext?.canReviewProductSpaces?.(p) ? `<button data-product-review-spaces="${escapar(p.id)}">${icon("map-pin")} Definir espaços para a equipe</button>` : ""}<button data-edit-main-product="${p.id}">${icon("pencil")} Editar produto</button>${controlsStock && !variable ? `<button data-stock-adjust="${p.id}">${icon("sliders-horizontal")} Ajustar estoque</button>` : ""}<button class="danger" data-delete-product="${p.id}">${icon("trash-2")} Excluir produto</button></div></details></footer></div></article>`;
  }
  function productsInActiveSpace() {
    const products = window.ProductActions?.displayProducts?.(Produtos.listar()) || Produtos.listar();
    return window.SpaceContext?.productsForView?.(products) || products;
  }
  function desktopProductRows() {
    const query = desktopProductState.query.trim().toLowerCase(),
      variationMatches = new Map(
        (window.ProductVariations?.search(desktopProductState.query) || []).map(
          (match) => [match.product.id, match.match],
        ),
      );
    return productsInActiveSpace()
      .filter((product) => product.ativo !== false)
      .filter((product) => {
        if (!query) return true;
        return (
          `${product.nome} ${product.codigo || ""} ${product.barcode || ""} ${product.categoria || ""}`
            .toLowerCase()
            .includes(query) || variationMatches.has(product.id)
        );
      })
      .filter((product) => {
        if (desktopProductState.filter === "todos") return true;
        return Produtos.status(product) === desktopProductState.filter;
      })
      .map((product) => ({
        ...product,
        _variationMatch: variationMatches.get(product.id),
      }))
      .sort(
        (a, b) =>
          Number(Boolean(b.favorito)) - Number(Boolean(a.favorito)) ||
          String(a.nome).localeCompare(String(b.nome), "pt-BR"),
      );
  }
  function desktopProductCounts() {
    const products = productsInActiveSpace().filter((product) => product.ativo !== false);
    return {
      todos: products.length,
      disponivel: products.filter((product) => Produtos.status(product) === "disponivel").length,
      baixo: products.filter((product) => Produtos.status(product) === "baixo").length,
      esgotado: products.filter((product) => Produtos.status(product) === "esgotado").length,
      "sem-controle": products.filter((product) => Produtos.status(product) === "sem-controle").length,
    };
  }
  function desktopProductGrid() {
    const rows = desktopProductRows(),
      shown = rows.slice(0, desktopProductState.limit);
    return `${shown.map(produtoCard).join("") || `<div class="desktop-product-empty">${vazio(desktopProductState.query ? "Nenhum produto encontrado" : "Nenhum produto cadastrado")}</div>`}${shown.length < rows.length ? `<button class="desktop-product-load-more" data-product-load-more>Carregar mais ${Math.min(40, rows.length - shown.length)} produtos</button>` : ""}`;
  }
  function desktopProductFilter(label, value, count, dot = true) {
    return `<button class="desktop-product-filter ${desktopProductState.filter === value ? "active" : ""}" data-product-filter="${value}">${dot ? "<i></i>" : ""}${label}<b>${count}</b></button>`;
  }
  function refreshDesktopProducts() {
    const grid = $("#desktop-product-grid"),
      counts = desktopProductCounts();
    if (!grid) return;
    grid.innerHTML = desktopProductGrid();
    $$("[data-product-filter]", $(".desktop-products-page")).forEach((button) => {
      button.classList.toggle("active", button.dataset.productFilter === desktopProductState.filter);
      const count = button.querySelector("b");
      if (count) count.textContent = counts[button.dataset.productFilter] ?? 0;
    });
    window.lucide?.createIcons();
  }
  function produtos() {
    if (window.ProdutosMobile?.isMobile()) return ProdutosMobile.render();
    const counts = desktopProductCounts();
    return (
      cabecalho(
        "Produtos",
        window.TeamAccess?.has?.("cost.view") ? "Produtos, serviços, preços e custos do espaço ativo." : "Produtos, serviços e preços do espaço ativo.",
        `<button class="btn btn-primary" id="new-product">${icon("plus")} Novo produto</button><button class="btn btn-light" data-product-spreadsheet>${icon("file-spreadsheet")} Importar / Exportar produtos</button>`,
      ) +
      (window.SpaceContext?.renderBar?.("products") || "") +
      `<section class="desktop-products-page"><div class="desktop-product-toolbar"><input class="search" id="search" value="${escapar(desktopProductState.query)}" placeholder="Buscar produto por nome ou código..."><button class="desktop-product-filter-toggle" data-focus-product-filters aria-label="Ir para filtros">${icon("sliders-horizontal")}</button><button class="btn btn-light" data-scan-stock>${icon("package-plus")} Entrada por código</button></div><div class="desktop-product-filters" id="desktop-product-filters">${desktopProductFilter("Todos", "todos", counts.todos, false)}${desktopProductFilter("Em estoque", "disponivel", counts.disponivel)}${desktopProductFilter("Estoque baixo", "baixo", counts.baixo)}${desktopProductFilter("Esgotados", "esgotado", counts.esgotado)}${desktopProductFilter("Sem controle", "sem-controle", counts["sem-controle"])}</div><section class="desktop-product-grid" id="desktop-product-grid">${desktopProductGrid()}</section></section>`
    );
  }
  const totaisCarrinho = (items = carrinho) => {
      const subtotalOriginal = items.reduce(
          (s, i) => s + i.quantidade * i.precoOriginal,
          0,
        ),
        valorFinal = items.reduce(
          (s, i) => s + i.quantidade * i.precoFinalUnitario,
          0,
        ),
        custoTotal = items.reduce(
          (s, i) => s + i.quantidade * i.custoUnitario,
          0,
        );
      return {
        subtotalOriginal,
        valorFinal,
        descontoTotal: subtotalOriginal - valorFinal,
        custoTotal,
        lucro: valorFinal - custoTotal,
      };
    },
    carrinhoHTML = () =>
      window.DesktopSales?.isDesktop?.()
        ? window.DesktopSales.cartHTML(carrinho)
        : carrinho.length
          ? carrinho
              .map(
                (i) =>
                  `<div class="cart-item editable-cart"><div><b>${escapar(i.nome)}</b><br><small>Original: ${dinheiro(i.precoOriginal)}${window.TeamAccess?.has?.("cost.view") ? ` · Custo: ${dinheiro(i.custoUnitario)}` : ""}</small></div><label>Qtd.<input data-item-qty="${escapar(cartKey(i))}" type="number" min="1" step="1" value="${i.quantidade}"></label><label>Preço final<input data-item-price="${escapar(cartKey(i))}" type="number" min="0" step=".01" value="${i.precoFinalUnitario.toFixed(2)}"></label><button class="icon-btn" data-remove="${escapar(cartKey(i))}">${icon("trash-2")}</button></div>`,
              )
              .join("")
          : vazio("Adicione produtos");
  function vender() {
    return window.Checkout?.view?.() || "";
  }
  function fiadoCard(c) {
    const tel = Utils.somenteNumeros(c.telefone), unverified=Clientes.financialStatus(c).status==='unverified';
    return `<article class="entity-card fiado-card" data-name="${escapar(c.nome.toLowerCase())}"><div class="entity-head"><div><h3>${escapar(c.nome)}</h3><p>${escapar(c.telefone) || "Sem telefone"}</p></div>${unverified&&window.InstallmentCredit?.available?.()?`<button type="button" class="badge balance-badge debit" data-fiado-lookup="${escapar(c.id)}">Consultar saldo</button>`:`<span class="badge balance-badge debit">${unverified?"A conferir":"Débito"}</span>`}</div><div class="balance debit"><span>Saldo em aberto</span><b class="debit">${unverified?"Exigível a conferir":dinheiro(Clientes.financialStatus(c).debt)}</b></div>${window.InstallmentCredit?.button(c.id)||''}<div class="fiado-tools"><button class="btn btn-primary btn-sm" data-receive="${c.id}">${icon("banknote-arrow-down")} Receber</button><button class="btn btn-whatsapp btn-sm" data-charge-whatsapp="${c.id}" ${unverified||tel.length < 10 ? "disabled" : ""}>${icon("message-circle")} WhatsApp</button><button class="btn btn-light btn-sm" data-copy-charge="${c.id}" ${unverified?"disabled":""}>${icon("copy")} Copiar</button></div></article>`;
  }
  function fiados() {
    const lista = Fiados.listar().sort((a, b) => Clientes.financialStatus(a).saldo - Clientes.financialStatus(b).saldo),
      total = lista.reduce((s, c) => s + (window.Clientes?.financialStatus?.(c).debt??Math.abs(c.saldo)), 0);
    return (
      cabecalho("Fiados e pendências", "Do maior débito para o menor.") +
      `<section class="metrics" style="margin-bottom:18px">${metric("Total em aberto", dinheiro(total), `${lista.length} cliente(s)`, "hand-coins")}</section><div class="toolbar"><input class="search" id="fiado-search" placeholder="Buscar cliente...">${window.InstallmentCredit?.available()?'<button class="btn btn-light" data-installment-client="">Todos os crediários / quitados</button>':''}</div><section class="entity-grid" id="fiados-list">${lista.map(fiadoCard).join("") || vazio("Nenhuma pendência. Tudo em dia!")}</section>`
    );
  }
  function historicoTabela(lista, titulo = "Histórico") {
    if(window.PerformanceAccess)lista=window.PerformanceAccess.filter(lista);
    return `<section class="panel"><div class="panel-head"><h3>${titulo}</h3></div>${lista.length ? `<div class="table-wrap"><table><thead><tr><th>Data</th><th>Cliente</th><th>Status</th><th>Valor</th></tr></thead><tbody>${lista.map((v) => `<tr><td>${dataHora(v.data)}</td><td>${escapar(v.clienteNome || "Venda avulsa")}</td><td><span class="badge ${v.status === "pago" ? "badge-paid" : "badge-debt"}">${v.status}</span></td><td><b>${dinheiro(v.valorTotal)}</b></td></tr>`).join("")}</tbody></table></div>` : vazio("Nenhuma venda registrada")}</section>`;
  }
  function historico() {
    return window.ActivityCenter?.render?.() || vazio("Histórico indisponível");
  }
  function relatorios() {
    return window.PerformanceDashboard?.render?.() || vazio("Desempenho indisponível");
  }
  const chargePageSize = 24;
  let chargeView;
  const chargeScope = () => JSON.stringify([
    location.hash, DB.getBusinessId?.(), DB.getPrincipal?.(), DB.getWorkspaceGeneration?.(), window.SpaceContext?.viewScope?.(),
  ]);

  function cobrancaCard({ cliente: c, ultima, status }) {
    const tel = Utils.somenteNumeros(c.telefone);
    return `<article class="entity-card charge-card"><div class="entity-head"><div><h3>${escapar(c.nome)}</h3><p>${escapar(c.telefone) || "Sem telefone"}</p></div><span class="badge ${status === "enviado hoje" ? "badge-paid" : "badge-debt"}">${status}</span></div><div class="entity-stats"><div class="entity-stat"><small>Valor em aberto</small><strong>${dinheiro(window.Clientes?.financialStatus?.(c).debt??Math.abs(c.saldo))}</strong></div><div class="entity-stat"><small>Última compra</small><strong>${c.ultimaCompra ? new Date(c.ultimaCompra).toLocaleDateString("pt-BR") : "—"}</strong></div><div class="entity-stat"><small>Última cobrança</small><strong>${ultima ? dataHora(ultima.data) : "Nunca"}</strong></div></div><div class="actions"><button class="btn btn-whatsapp btn-sm" data-batch-whatsapp="${c.id}" ${tel.length < 10 ? "disabled" : ""}>${icon("message-circle")} Enviar cobrança</button><button class="btn btn-light btn-sm" data-copy-batch="${c.id}">${icon("copy")} Copiar mensagem</button><button class="btn btn-light btn-sm" data-ignore-charge="${c.id}">${icon("ban")} Ignorar hoje</button></div></article>`;
  }
  function renderChargePage(view) {
    const start = view.page * chargePageSize;
    return view.rows.slice(start, start + chargePageSize).map(cobrancaCard).join("") ||
      vazio("Nenhum cliente neste filtro");
  }
  function cobrancas() {
    const filtro = new URLSearchParams(location.hash.split("?")[1] || "").get("filtro") || "naoHoje";
    const scope = chargeScope();
    const rows = Cobrancas.preparar(filtro);
    const pages = Math.max(1, Math.ceil(rows.length / chargePageSize));
    const page = chargeView?.scope === scope ? Math.min(chargeView.page, pages - 1) : 0;
    chargeView = { scope, rows, page, pages };
    const total = rows.reduce((sum, { cliente }) => sum + Math.abs(Number(cliente.saldo || 0)), 0);
    return (
      cabecalho(
        "Cobrança em lote",
        "Fluxo manual e seguro para cobrar clientes pelo WhatsApp.",
        `<button class="btn btn-primary" id="send-next">${icon("send")} Enviar próximo</button><button class="btn btn-light" data-go="clientes">${icon("arrow-left")} Clientes</button>`,
      ) +
      `<section class="panel warning-panel"><div class="modal-body"><b>Use com cuidado.</b> O WhatsApp pode bloquear contas que enviam mensagens repetidas em excesso. Este app apenas abre uma conversa por vez; você confirma manualmente cada cobrança.</div></section><section class="metrics" style="margin:16px 0">${metric("Clientes na fila", rows.length, "com débito", "users")}${metric("Total listado", dinheiro(total), "em aberto", "hand-coins")}</section><div class="toolbar charge-filters"><button class="btn btn-light btn-sm" data-charge-filter="todos">Todos com débito</button><button class="btn btn-light btn-sm" data-charge-filter="nunca">Nunca cobrados</button><button class="btn btn-light btn-sm" data-charge-filter="naoHoje">Não cobrados hoje</button><button class="btn btn-light btn-sm" data-charge-filter="acima10">Acima de R$ 10</button><button class="btn btn-light btn-sm" data-charge-filter="acima50">Acima de R$ 50</button><button class="btn btn-light btn-sm" data-charge-filter="semTelefone">Sem telefone</button></div><section class="entity-grid" id="charge-list" tabindex="-1" aria-label="Clientes para cobrança">${renderChargePage(chargeView)}</section>` +
      (pages > 1 ? `<nav class="toolbar" aria-label="Páginas de cobranças">
        <button type="button" class="btn btn-light" id="charge-previous"${page === 0 ? " disabled" : ""}>Anterior</button>
        <span id="charge-page" aria-live="polite">Página ${page + 1} de ${pages}</span>
        <button type="button" class="btn btn-light" id="charge-next"${page === pages - 1 ? " disabled" : ""}>Próxima</button>
      </nav>` : "")
    );
  }
  function mostrarCobrancasCliente(id) {
    const c = Clientes.obter(id),
      lista = Cobrancas.historicoCliente(id);
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box modal-wide"><header class="modal-head"><h3>Cobranças - ${escapar(c.nome)}</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><p>Saldo atual: <b>${dinheiro(Math.abs(Number(c.saldo || 0)))}</b></p><div class="table-wrap"><table><thead><tr><th>Data</th><th>Status</th><th>Valor</th><th>Mensagem</th></tr></thead><tbody>${lista.map((x) => `<tr><td>${dataHora(x.data)}</td><td>${escapar(x.status)}</td><td>${dinheiro(x.valorCobrado)}</td><td>${escapar(x.mensagem)}</td></tr>`).join("") || '<tr><td colspan="4">Nenhuma cobrança registrada</td></tr>'}</tbody></table></div></div><footer class="modal-foot"><button class="btn btn-primary close">Fechar</button></footer></section></div>`;
    $$("#modal .close").forEach((b) => (b.onclick = Modais.fechar));
    window.lucide?.createIcons();
  }
  function configuracoes() {
    if (window.ConfiguracoesMobile?.render)
      return ConfiguracoesMobile.render();
    if (window.DesktopSettings?.isDesktop?.()) return DesktopSettings.render();
    const session = window.FirebaseSession || {},
      business = session.business || {},
      subscription = session.subscription || {},
      access = session.access || {},
      plan =
        window.BusinessContext?.get?.().business?.subscription?.planId ||
        subscription.planId ||
        "trial",
      data = (DB.readForView?.()||DB.carregar()),
      limits = access.limits || business.limits || {};
    return (
      cabecalho(
        "Configurações",
        "Conta, backup e armazenamento deste aparelho.",
      ) +
      `<section class="panel settings"><div class="setting tenant-summary"><div><b>${escapar(business.name || data.config.nome)}</b><br><small class="muted">Empresa: ${escapar(session.businessId || DB.getBusinessId())} · Perfil: ${escapar(session.profile?.role || "")}</small></div><span class="badge badge-paid">${escapar(plan)}${subscription.status === "trial" && access.daysRemaining !== null ? ` · ${access.daysRemaining} dia(s)` : ""}</span></div><div class="setting"><div><b>Plano e assinatura</b><br><small class="muted">${plan === "internal" ? "Todos os recursos liberados" : subscription.status === "trial" ? `Teste grátis · ${access.daysRemaining ?? 0} dia(s) restante(s)` : `Status: ${subscription.status || "não informado"}`} · Produtos: ${data.produtos.length} de ${limits.products ?? "—"} · Clientes: ${data.clientes.length} de ${limits.clients ?? "—"}</small></div><button class="btn btn-primary" data-go="planos">${icon("gem")} ${plan === "internal" ? "Plano interno" : "Ver planos"}</button></div><div class="setting"><div><b>Nome do negócio</b><br><small class="muted">Usado nos recibos e na identidade do catálogo</small></div><input class="search" id="store-name" style="max-width:250px" value="${escapar(data.config.nome)}"></div><div class="setting"><div><b>Backup e restauração desta empresa</b><br><small class="muted">O JSON inclui somente os dados de ${escapar(business.name || data.config.nome)} e não pode ser restaurado em outra empresa.</small></div><div class="actions"><button class="btn btn-dark" id="export">${icon("download")} Exportar backup</button><label class="btn btn-light">${icon("upload")} Importar backup<input type="file" id="import" accept="application/json" hidden></label></div></div><div class="setting"><div><b>Armazenamento deste aparelho</b><br><small class="muted">Remove somente o cache local desta empresa. A nuvem não será apagada e voltará após sincronizar.</small></div><button class="btn btn-danger" id="clear-device">Limpar dados deste aparelho</button></div></section>${window.OperationMode?.renderSettings?.() || ""}`
    );
  }
  function planos() {
    return window.PlansUI.render();
  }
  function cupons() {
    return window.CouponsAdmin?.render?.() || vazio("Área administrativa indisponível");
  }
  function dispositivos() {
    return window.DeviceManagementAdmin?.render?.() || vazio("Área administrativa indisponível");
  }
  const inicioCompleto = () =>
    window.MobileHome?.isMobile()
      ? MobileHome.render()
      : window.DesktopDashboard?.render?.() || inicio();
  const views = {
      inicio: inicioCompleto,
      vender,
      clientes,
      renovacoes: () => window.RenovacoesUI?.render?.() || vazio("Renovações indisponíveis"),
      crm: () => CRMDashboard.render(),
      cobrancas,
      fiados,
      produtos,
      equipe: () => window.TeamPage?.render?.() || vazio("Equipe indisponível"),
      campanhas: () => CampanhasUI.render(),
      financeiro: () => FinanceiroUI.render(),
      catalogo: () => CatalogoUI.render(),
      pedidos: () => VisitasUI.renderOrdersPage(),
      historico,
      relatorios,
      configuracoes,
      consignados: () => window.Consignments.shell(),
      planos,
      cupons,
      dispositivos,
      performance: () => window.VeconiPerformance?.render?.() || vazio("Diagnóstico indisponível"),
    },
    titles = {
      inicio: "Início",
      vender: "Vender",
      clientes: "Clientes",
      renovacoes: "Renovações",
      crm: "CRM e Relacionamento",
      cobrancas: "Cobranças",
      fiados: "Fiados",
      produtos: "Produtos",
      equipe: "Equipe",
      campanhas: "Campanhas",
      financeiro: "Financeiro",
      catalogo: "Catálogo online",
      pedidos: "Pedidos online",
      historico: "Histórico",
      relatorios: "Desempenho",
      configuracoes: "Configurações",
      consignados: "Consignados",
      planos: "Planos e assinatura",
      cupons: "Cupons de desconto",
      dispositivos: "Dispositivos e versões",
      performance: "VECONI Performance",
    };
  function formularioCliente(id) {
    return window.ClientesPage?.clientForm(id);
  }
  function formularioProduto(id) {
    window.ProdutosMobile?.productForm(id);
  }
  function formularioEntradaEstoque(id) {
    const p = Produtos.obter(id),
      costField = window.TeamAccess?.has?.("cost.view") ? `<div class="field"><label>Custo unitário opcional</label><input name="custo" type="number" min="0" step=".01" value="${p.custo ?? ""}"></div>` : "";
    if (p?.productType === "variable") return ProdutosMobile.stockEntry(id);
    abrirFormulario(
      "Adicionar entrada",
      `<p><b>${escapar(p.nome)}</b></p><p>Estoque atual: <b>${Number(p.estoqueAtual || 0)}</b></p>${window.SpaceContext?.stockMovementFields?.(p) || ""}<div class="field"><label>Quantidade adicionada *</label><input name="quantidade" type="number" min="1" step="1" required></div>${costField}<div class="field"><label>Observação</label><textarea name="observacao" placeholder="Ex.: compra de mercadoria"></textarea></div>`,
      (f) => {
        Produtos.entrada(
          id,
          f.get("quantidade"),
          f.get("custo"),
          f.get("observacao"),
          f.get("stockSpaceId"),
        );
        toast("Entrada registrada");
      },
      "Salvar entrada",
    );
  }
  function formularioAjusteEstoque(id) {
    const p = Produtos.obter(id);
    abrirFormulario(
      "Ajustar estoque",
      `<p><b>${escapar(p.nome)}</b></p><p>Estoque atual: <b>${Number(p.estoqueAtual || 0)}</b></p>${window.SpaceContext?.stockMovementFields?.(p) || ""}<div class="field"><label>Novo estoque *</label><input name="estoque" type="number" step="1" value="${Number(p.estoqueAtual || 0)}" required></div><div class="field"><label>Motivo do ajuste *</label><textarea name="motivo" required placeholder="Ex.: conferência manual"></textarea></div>`,
      (f) => {
        Produtos.ajustarEstoque(id, f.get("estoque"), f.get("motivo"), f.get("stockSpaceId"));
        toast("Estoque ajustado");
      },
      "Salvar ajuste",
    );
  }
  function mostrarHistoricoEstoque(id) {
    const p = Produtos.obter(id),
      lista = Produtos.historico(id);
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box modal-wide"><header class="modal-head"><h3>Histórico de estoque - ${escapar(p.nome)}</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><div class="table-wrap"><table><thead><tr><th>Data</th><th>Tipo</th><th>Qtd.</th><th>Anterior</th><th>Novo</th><th>Observação</th></tr></thead><tbody>${lista.map((m) => `<tr><td>${dataHora(m.data)}</td><td>${escapar(m.tipo.replaceAll("_", " "))}</td><td><b>${Number(m.quantidade || 0)}</b></td><td>${Number(m.estoqueAnterior || 0)}</td><td>${Number(m.estoqueNovo || 0)}</td><td>${escapar(m.observacao || "—")}</td></tr>`).join("") || '<tr><td colspan="6">Nenhuma movimentação registrada</td></tr>'}</tbody></table></div></div><footer class="modal-foot"><button class="btn btn-primary close">Fechar</button></footer></section></div>`;
    $$("#modal .close").forEach((b) => (b.onclick = Modais.fechar));
    window.lucide?.createIcons();
  }
  function importarCSV() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,text/csv";
    input.onchange = () => {
      const arquivo = input.files[0];
      if (!arquivo) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const resultado = CSVImport.ler(reader.result),
            registros = CSVImport.semDuplicados(resultado.clientes),
            duplicados = resultado.clientes.length - registros.length,
            resumo = CSVImport.resumir(registros),
            avisoSaldo = resultado.possuiSaldo
              ? `<span class="badge badge-paid">Saldo reconhecido</span> O sinal será preservado: negativo é débito e positivo é crédito.`
              : `<span class="badge badge-debt">Sem coluna de saldo</span> Somente clientes novos deste arquivo serão criados com saldo zero.`;
          $("#modal").innerHTML =
            `<div class="modal-bg"><section class="modal-box modal-wide"><header class="modal-head"><h3>Prévia da migração do Kyte</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><div class="csv-summary"><b>${registros.length} clientes encontrados</b>${duplicados ? ` · ${duplicados} linha(s) duplicada(s) ignorada(s)` : ""}<br><small>${avisoSaldo}</small></div><div class="import-stats"><div><small>Telefones</small><b>${resumo.telefones}</b></div><div><small>Devedores</small><b>${resumo.devedores}</b></div><div><small>Total em aberto</small><b>${dinheiro(resumo.totalEmAberto)}</b></div></div><div class="csv-preview"><table><thead><tr><th>Nome</th><th>Telefone / WhatsApp</th><th>Saldo atual</th><th>Observações</th></tr></thead><tbody>${registros.map((c) => `<tr><td>${escapar(c.nome)}</td><td>${escapar(c.telefone) || "—"}</td><td class="${c.saldo < 0 ? "import-debt" : c.saldo > 0 ? "import-credit" : ""}">${dinheiro(c.saldo)}</td><td>${escapar(c.observacoes) || "—"}</td></tr>`).join("")}</tbody></table></div></div><footer class="modal-foot"><button class="btn btn-light cancel">Cancelar</button><button class="btn btn-primary confirm" ${!registros.length ? "disabled" : ""}>Importar ${registros.length} clientes</button></footer></section></div>`;
          $$("#modal .close,#modal .cancel").forEach(
            (b) => (b.onclick = Modais.fechar),
          );
          $("#modal .confirm").onclick = () => {
            Clientes.importar(registros, {
              possuiSaldo: resultado.possuiSaldo,
            });
            const r = CSVImport.resumir(registros);
            $("#modal").innerHTML =
              `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>Importação concluída</h3></header><div class="modal-body import-result"><div class="confirm-icon import-success">${icon("check")}</div><h2>${r.clientes} clientes importados</h2><p>${r.telefones} telefones importados</p><p>${r.devedores} clientes com saldo devedor</p><div class="import-total"><small>Total em aberto</small><strong>${dinheiro(r.totalEmAberto)}</strong></div>${r.creditores ? `<p>${r.creditores} clientes com crédito</p>` : ""}</div><footer class="modal-foot"><button class="btn btn-primary done">Concluir</button></footer></section></div>`;
            $("#modal .done").onclick = () => {
              Modais.fechar();
              mountRoute("clientes");
            };
            window.lucide?.createIcons();
          };
          window.lucide?.createIcons();
        } catch (e) {
          toast(e.message || "CSV inválido", true);
        }
      };
      reader.readAsText(arquivo, "UTF-8");
    };
    input.click();
  }
  function abrirWhatsCobranca(c, confirmar = true) {
    window.open(
      `https://wa.me/${telefoneWhatsApp(c.telefone)}?text=${encodeURIComponent(Cobrancas.mensagem(c))}`,
      "_blank",
    );
    if (confirmar)
      setTimeout(
        () =>
          abrirFormulario(
            "Marcar cobrança como enviada?",
            `<p>Você abriu o WhatsApp de <b>${escapar(c.nome)}</b>.</p><p>Deseja marcar esta cobrança como enviada hoje?</p>`,
            () => {
              Cobrancas.registrar(c.id, "enviado");
              toast("Cobrança marcada como enviada");
            },
            "Marcar enviada",
          ),
        500,
      );
  }
  function bindCobrancas() {
    const list = $("#charge-list"), view = chargeView;
    if (!list || !view) return;
    const previous = $("#charge-previous"), next = $("#charge-next"), pageLabel = $("#charge-page");
    if (previous && next && pageLabel) {
      const changePage = (step) => {
        if (chargeView !== view || chargeScope() !== view.scope) return;
        view.page += step;
        list.innerHTML = renderChargePage(view);
        pageLabel.textContent = `Página ${view.page + 1} de ${view.pages}`;
        previous.disabled = view.page === 0;
        next.disabled = view.page === view.pages - 1;
        window.lucide?.createIcons();
        list.focus();
        list.scrollIntoView({ block: "start" });
      };
      previous.onclick = () => changePage(-1);
      next.onclick = () => changePage(1);
    }
    $$("[data-charge-filter]").forEach(
      (b) =>
        (b.onclick = () =>
          Router.ir(`cobrancas?filtro=${b.dataset.chargeFilter}`)),
    );
    $("#send-next").onclick = () => {
      const c = Cobrancas.proximo();
      if (!c)
        return toast("Nenhum próximo cliente com débito e telefone", true);
      abrirWhatsCobranca(c, true);
    };
    list.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.copyBatch) {
        const c = Clientes.obter(b.dataset.copyBatch);
        copiarTexto(Cobrancas.mensagem(c));
      }
      if (b.dataset.batchWhatsapp) {
        const c = Clientes.obter(b.dataset.batchWhatsapp);
        abrirWhatsCobranca(c, true);
      }
      if (b.dataset.ignoreCharge) {
        Cobrancas.registrar(b.dataset.ignoreCharge, "ignorado");
        toast("Cobrança ignorada por hoje");
        mountRoute("cobrancas");
      }
    };
  }
  function bind(route) {
    $$("[data-go]").forEach((b) => (b.onclick = () => Router.ir(b.dataset.go)));
    if (route === "inicio" && !window.MobileHome?.isMobile())
      window.DesktopDashboard?.bind?.();
    if (route === "clientes") {
      $("#new-client").onclick = () => formularioCliente();
      $("#import-csv").onclick = importarCSV;
      $("#search").oninput = (e) => {
        $("#entity-list").innerHTML =
          Clientes.listar()
            .filter((c) =>
              (c.nome + c.telefone)
                .toLowerCase()
                .includes(e.target.value.toLowerCase()),
            )
            .map(clienteCard)
            .join("") || vazio("Nenhum cliente encontrado");
        window.lucide?.createIcons();
      };
      $("#entity-list").onclick = (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.dataset.editClient) formularioCliente(b.dataset.editClient);
        if (b.dataset.clientCharges)
          mostrarCobrancasCliente(b.dataset.clientCharges);
        if (b.dataset.adjustClient) {
          const c = Clientes.obter(b.dataset.adjustClient);
          abrirFormulario(
            "Ajustar saldo",
            `<p><b>${escapar(c.nome)}</b></p><p>Saldo atual: <b>${dinheiro(c.saldo)}</b></p><div class="balance-help">Use valor <b>negativo para débito</b>, positivo para crédito e zero para quitar.</div><div class="field"><label>Novo saldo *</label><input name="saldo" type="number" step=".01" value="${Number(c.saldo).toFixed(2)}" required></div><div class="field"><label>Motivo do ajuste *</label><textarea name="motivo" required placeholder="Ex.: correção do saldo do Kyte"></textarea></div>`,
            (f) => {
              Clientes.ajustarSaldo(
                c.id,
                Number(f.get("saldo")),
                f.get("motivo"),
              );
              toast("Saldo ajustado e salvo no histórico");
            },
            "Salvar ajuste",
          );
        }
        if (b.dataset.deleteClient)
          Modais.confirmar("cliente", () => {
            Clientes.excluir(b.dataset.deleteClient);
            toast("Cliente excluído");
            mountRoute(route);
          });
        if (b.dataset.clientWhatsapp) {
          const c = Clientes.obter(b.dataset.clientWhatsapp),
            businessName = String(
              window.BusinessContext?.get?.().business?.name ||
                (window.DB?.readForView?.()||window.DB?.carregar?.()).config?.nome ||
                "seu estabelecimento",
            ).trim(),
            businessReference =
              businessName === "seu estabelecimento"
                ? "no seu estabelecimento"
                : `em ${businessName}`,
            texto =
              c.saldo < 0
                ? `sua conta atual ${businessReference} está em ${dinheiro(window.Clientes?.financialStatus?.(c).debt??Math.abs(c.saldo))}`
                : c.saldo > 0
                  ? `você possui um crédito de ${dinheiro(c.saldo)} ${businessReference}`
                  : `sua conta ${businessReference} está zerada`,
            msg = `Olá, tudo bem? Passando para avisar que ${texto}. Obrigado!`;
          window.open(
            `https://wa.me/${telefoneWhatsApp(c.telefone)}?text=${encodeURIComponent(msg)}`,
            "_blank",
          );
        }
      };
    }
    if (route === "crm") window.CRMDashboard?.bind?.();
    if (route === "produtos") {
      if (window.ProdutosMobile?.isMobile()) return;
      $("#new-product").onclick = () => formularioProduto();
      $("[data-product-spreadsheet]").onclick = () => window.ProductSpreadsheetUI.open();
      $("#search").oninput = (e) => {
        desktopProductState.query = e.target.value;
        desktopProductState.limit = 40;
        refreshDesktopProducts();
      };
      $("[data-focus-product-filters]").onclick = () =>
        $("#desktop-product-filters")?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      $("#desktop-product-filters").onclick = (e) => {
        const button = e.target.closest("[data-product-filter]");
        if (!button) return;
        desktopProductState.filter = button.dataset.productFilter;
        desktopProductState.limit = 40;
        refreshDesktopProducts();
      };
      $("#desktop-product-grid").onclick = (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.dataset.productReviewSpaces) window.SpaceContext?.reviewProductSpaces?.(b.dataset.productReviewSpaces);
        if (b.dataset.editProduct) formularioProduto(b.dataset.editProduct);
        if (b.dataset.editMainProduct)
          window.ProductImages?.openForm?.(b.dataset.editMainProduct);
        if (b.dataset.stockEntry)
          formularioEntradaEstoque(b.dataset.stockEntry);
        if (b.dataset.stockAdjust)
          formularioAjusteEstoque(b.dataset.stockAdjust);
        if (b.dataset.stockHistory)
          mostrarHistoricoEstoque(b.dataset.stockHistory);
        if (b.dataset.productFavorite) {
          const product = Produtos.obter(b.dataset.productFavorite),
            next = !Boolean(product?.favorito);
          Produtos.favoritar(product.id, next);
          refreshDesktopProducts();
          toast(next ? "Produto adicionado aos favoritos" : "Produto removido dos favoritos");
        }
        if (b.dataset.productLoadMore) {
          desktopProductState.limit += 40;
          refreshDesktopProducts();
        }
        if (b.dataset.deleteProduct)
          window.ProductSelection.open([b.dataset.deleteProduct], 'delete');
      };
    }
    if (route === "cobrancas") bindCobrancas();
    if (route === "vender") {
      window.Checkout?.bind?.();
      if (window.DesktopSales?.isDesktop?.()) window.DesktopSales?.bind?.();
    }
    if (route === "fiados")
      $$("[data-receive]").forEach(
        (b) =>
          (b.onclick = () => {
            Fiados.openReceive(b.dataset.receive,{onRecorded:(payment,client)=>ReceiptMessageUI.open(payment,client)});
          }),
      );
    if (route === "configuracoes") {
      bindConfig();
      window.DesktopSettings?.bind?.();
    }
  }
  function confirmarEstoqueInsuficiente(faltas, acao) {
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>Estoque insuficiente</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><p>Alguns produtos não têm estoque suficiente.</p><ul>${faltas.map((f) => `<li><b>${escapar(f.produto.nome)}</b>: falta ${f.falta} un.</li>`).join("")}</ul><p>Deseja continuar mesmo assim?</p></div><footer class="modal-foot"><button class="btn btn-light cancel">Cancelar</button><button class="btn btn-primary yes">Continuar venda</button></footer></section></div>`;
    $$("#modal .close,#modal .cancel").forEach(
      (b) => (b.onclick = Modais.fechar),
    );
    $("#modal .yes").onclick = () => {
      Modais.fechar();
      acao();
    };
    window.lucide?.createIcons();
  }
  function bindVenda() {
    let ajusteManual = false,
      descontoTipo = null,
      appliedCampaignIds = new Set();

    const desenharCampanhas = () => {
      const totalsHost = $("#sale-totals");
      if (!totalsHost) return;
      let host = $("#campaign-benefits");
      if (!host) {
        totalsHost.insertAdjacentHTML("beforebegin", '<section id="campaign-benefits" class="campaign-cart-benefits"></section>');
        host = $("#campaign-benefits");
      }
      const clientId = $("#sale-client")?.value || null,
        saleStatus = $("#sale-status")?.value || "pago",
        summaries = window.Campanhas?.resumoCarrinho?.(carrinho, clientId, [...appliedCampaignIds], saleStatus) || [],
        visible = summaries;
      host.innerHTML = !clientId || !visible.length ? "" : `<h4>Benefícios desta compra</h4>${visible.map((item) => `<article class="${item.selected ? "selected" : ""}"><div><b>${escapar(item.name)}</b><small>${escapar(item.message)}</small></div>${item.requiresSelection ? `<button type="button" data-apply-campaign="${escapar(item.campaignId)}">${item.selected ? "Campanha escolhida" : item.benefit ? "Aplicar benefício" : "Escolher campanha"}</button>` : '<span>Automático</span>'}</article>`).join("")}`;
      host.onclick = (event) => {
        const button = event.target.closest("[data-apply-campaign]");
        if (!button) return;
        const id = button.dataset.applyCampaign;
        if (appliedCampaignIds.has(id)) appliedCampaignIds.delete(id);
        else {
          const selectedSummary = summaries.find((item) => item.campaignId === id);
          if (selectedSummary?.conflict) {
            summaries.filter((item) => item.conflictGroup === selectedSummary.conflictGroup).forEach((item) => appliedCampaignIds.delete(item.campaignId));
          }
          appliedCampaignIds.add(id);
        }
        redesenhar();
      };
    };
    const distribuir = (valor) => {
      const t = totaisCarrinho(),
        alvo = Math.max(0, Number(valor) || 0),
        fator = t.subtotalOriginal ? alvo / t.subtotalOriginal : 0;
      carrinho.forEach(
        (i) =>
          (i.precoFinalUnitario = Number((i.precoOriginal * fator).toFixed(4))),
      );
    };
    const redesenhar = () => {
      const clientId = $("#sale-client")?.value || null,
        displayItems = !ajusteManual && clientId
          ? (window.Campanhas?.aplicarBeneficios?.(carrinho, clientId, {
              selectedCampaignIds: [...appliedCampaignIds],
              status: $("#sale-status")?.value || "pago",
            }) || carrinho)
          : carrinho,
        t = totaisCarrinho(displayItems);
      $("#cart").innerHTML = carrinhoHTML();
      $("#sale-totals").innerHTML =
        `<div class="summary-row"><span>Subtotal original</span><b>${dinheiro(t.subtotalOriginal)}</b></div><div class="summary-row discount"><span>Desconto total</span><b>${dinheiro(t.descontoTotal)}</b></div><div class="summary-row total-row"><span>Valor final</span><b>${dinheiro(t.valorFinal)}</b></div><div class="summary-row private-value"><span>Custo total</span><b>${dinheiro(t.custoTotal)}</b></div><div class="summary-row private-value"><span>Lucro estimado</span><b>${dinheiro(t.lucro)}</b></div>`;
      $("#manual-total").value = t.valorFinal.toFixed(2);
      const desktopDiscount = $("#desktop-discount-preview"),
        desktopCount = $("#desktop-cart-count");
      if (desktopDiscount)
        desktopDiscount.textContent = dinheiro(t.descontoTotal);
      if (desktopCount)
        desktopCount.textContent = `${carrinho.reduce((sum, item) => sum + Number(item.quantidade || 0), 0)} itens`;
      desenharCampanhas();
      const c = Clientes.obter($("#sale-client").value),
        fiado = $("#sale-status").value === "fiado";
      $("#debt-preview").innerHTML =
        fiado && c
          ? `<div class="debt-preview"><div><span>Saldo anterior</span><b>${dinheiro((window.Clientes?.financialStatus?.(c).debt??Math.abs(Math.min(0,c.saldo))))}</b></div><div><span>Valor desta venda</span><b>${dinheiro(t.valorFinal)}</b></div><div><span>Novo total em aberto</span><b>${dinheiro(Math.abs(Math.min(0, c.saldo - t.valorFinal)))}</b></div></div>`
          : "";
      $$("[data-item-qty]").forEach(
        (x) =>
          (x.onchange = () => {
            const i = carrinho.find((y) => cartKey(y) === x.dataset.itemQty);
            i.quantidade = Math.max(1, Number(x.value) || 1);
            redesenhar();
          }),
      );
      $$("[data-item-price]").forEach(
        (x) =>
          (x.onchange = () => {
            const i = carrinho.find((y) => cartKey(y) === x.dataset.itemPrice);
            i.precoFinalUnitario = Math.max(0, Number(x.value) || 0);
            ajusteManual = true;
            appliedCampaignIds.clear();
            descontoTipo = "item";
            redesenhar();
          }),
      );
      $$("[data-remove]").forEach(
        (x) =>
          (x.onclick = () => {
            carrinho = carrinho.filter((i) => cartKey(i) !== x.dataset.remove);
            redesenhar();
          }),
      );
      $$("[data-cart-step]").forEach(
        (button) =>
          (button.onclick = () => {
            const item = carrinho.find(
              (entry) => cartKey(entry) === button.dataset.cartKey,
            );
            if (!item) return;
            item.quantidade = Math.max(
              1,
              Number(item.quantidade || 1) + Number(button.dataset.cartStep),
            );
            redesenhar();
          }),
      );
      window.lucide?.createIcons();
    };
    const addDesktopItem = (item) => {
      const current = carrinho.find(
        (entry) => cartKey(entry) === cartKey(item),
      );
      if (current) current.quantidade += Number(item.quantidade || 1);
      else carrinho.push(item);
      redesenhar();
    };
    const chooseDesktopVariant = async (product) => {
      const variants = await ProductVariations.ensure(product.id);
      if (!variants.length)
        return toast("Este produto não possui variações disponíveis", true);
      $("#modal").innerHTML =
        `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>${escapar(product.nome)}</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><p>Escolha a variação para adicionar:</p><div class="desktop-variation-picker">${variants.map((variant) => `<button class="btn btn-light" data-desktop-variant="${variant.id}" ${!variant.allowNegativeStock && Number(variant.stock) <= 0 ? "disabled" : ""}><span>${escapar(ProductVariations.displayName(variant))}</span><b>${dinheiro(variant.price)}</b><small>${Number(variant.stock)} un.</small></button>`).join("")}</div></div></section></div>`;
      $("#modal .close").onclick = Modais.fechar;
      $$("[data-desktop-variant]", $("#modal")).forEach(
        (button) =>
          (button.onclick = () => {
            const variant = ProductVariations.get(
              button.dataset.desktopVariant,
            );
            addDesktopItem(ProductVariations.saleItem(product, variant, 1));
            Modais.fechar();
          }),
      );
      window.lucide?.createIcons();
    };
    const productPicker = $(".product-picker");
    if (productPicker)
      productPicker.onclick = async (event) => {
        const button = event.target.closest("[data-add]");
        if (!button) return;
        const product = Produtos.obter(button.dataset.add);
        if (ProductVariations.isVariable(product))
          return chooseDesktopVariant(product);
        addDesktopItem(ProductVariations.saleItem(product, null, 1));
      };
    $("#discount-value").onchange = (e) => {
      const t = totaisCarrinho();
      distribuir(t.subtotalOriginal - Math.max(0, Number(e.target.value) || 0));
      descontoTipo = "valor";
      ajusteManual = false;
      appliedCampaignIds.clear();
      $("#discount-percent").value = "0";
      redesenhar();
    };
    $("#discount-percent").onchange = (e) => {
      const t = totaisCarrinho(),
        pct = Math.min(100, Math.max(0, Number(e.target.value) || 0));
      distribuir(t.subtotalOriginal * (1 - pct / 100));
      descontoTipo = "percentual";
      ajusteManual = false;
      appliedCampaignIds.clear();
      $("#discount-value").value = "0";
      redesenhar();
    };
    $("#manual-total").onchange = (e) => {
      distribuir(e.target.value);
      descontoTipo = "valor_final_manual";
      ajusteManual = true;
      appliedCampaignIds.clear();
      redesenhar();
    };
    $("#sale-client").onchange = () => {
      appliedCampaignIds.clear();
      redesenhar();
    };
    $("#sale-status").onchange = redesenhar;
    if (!window.DesktopSales?.isDesktop?.())
      $("#product-search").oninput = (e) =>
        $$(".pick-product").forEach(
          (p) =>
            (p.hidden =
              !`${p.textContent} ${Produtos.obter(p.dataset.add)?.barcode || ""}`
                .toLowerCase()
                .includes(e.target.value.toLowerCase())),
        );
    $("#desktop-clear-cart")?.addEventListener("click", () => {
      if (!carrinho.length) return;
      if (confirm("Limpar todos os itens do carrinho?")) {
        carrinho = [];
        redesenhar();
      }
    });
    $("#finish-sale").onclick = () => {
      if (!carrinho.length) return toast("Adicione ao menos um produto", true);
      const clienteId = $("#sale-client").value || null,
        status = $("#sale-status").value;
      if (status === "fiado" && !clienteId)
        return toast("Selecione um cliente para vender fiado", true);
      const cliente = clienteId ? Clientes.obter(clienteId) : null,
        seguir = async () => {
          try {
          const venda = Vendas.registrar({
            spaceId: activeSalesSpaceId(),
            clienteId,
            status,
            observacao: $("#sale-note").value,
            itens: carrinho,
            ajusteManual,
            descontoTipo,
            appliedCampaignIds: [...appliedCampaignIds],
          });
          await DB.flush?.();
          carrinho = [];
          Recibos.mostrar(venda, cliente);
          } catch(error) { toast(error.message, true); }
        },
        faltas = Vendas.estoqueInsuficiente(carrinho);
      if (faltas.length) return confirmarEstoqueInsuficiente(faltas, seguir);
      seguir();
    };
    redesenhar();
  }
  function baixarBackup(prefixo = "backup") {
    if(window.TeamAccess && (!window.TeamAccess.has('settings.manage') || !window.TeamAccess.has('performance.history'))){toast('Seu acesso não permite exportar o histórico comercial desta empresa.',true);return;}
    const backup = DB.criarBackup(),
      slug = (backup.businessName || backup.businessId || "empresa")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    const filename = `${prefixo}-${slug}-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.json`;
    if (window.VeconiExport?.download) {
      const result = window.VeconiExport.download(backup, filename);
      toast(result.message, !result.ok);
      return result;
    }
    const a = document.createElement("a"),
      url = URL.createObjectURL(
        new Blob([JSON.stringify(backup, null, 2)], {
          type: "application/json",
        }),
      );
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function mostrarResultadoRestauracao(relatorio) {
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>Restauração concluída</h3></header><div class="modal-body import-result"><div class="confirm-icon import-success">${icon("check")}</div><p><b>${relatorio.counts.clientes}</b> clientes · <b>${relatorio.counts.produtos}</b> produtos · <b>${relatorio.counts.vendas}</b> vendas</p><p>${relatorio.updated} existentes atualizados · ${relatorio.added} novos adicionados</p><p>${relatorio.duplicates} duplicação(ões) detectada(s) após a conferência</p><div class="import-total"><small>Total em aberto</small><strong>${dinheiro(relatorio.totals.fiado)}</strong></div>${relatorio.cloudTotals ? `<p>Fiado local: <b>${dinheiro(relatorio.totals.fiado)}</b><br>Fiado na nuvem: <b>${dinheiro(relatorio.cloudTotals.fiado)}</b></p><p>${relatorio.matches ? "Contagens e totais conferidos." : "A conferência ainda encontrou diferenças."}</p>` : ""}<p>${relatorio.pending ? `${relatorio.pending} trabalho(s) aguardando sincronização.` : "Restauração idempotente finalizada."}</p></div><footer class="modal-foot"><button class="btn btn-primary done">Concluir</button></footer></section></div>`;
    $("#modal .done").onclick = () => {
      Modais.fechar();
      mountRoute("configuracoes");
    };
    window.lucide?.createIcons();
  }
  function mostrarPreviaBackup(prepared) {
    const p = BackupManager.preview(prepared, (DB.readForView?.()||DB.carregar()));
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box modal-wide"><header class="modal-head"><h3>Prévia do backup</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><div class="import-stats"><div><small>Clientes</small><b>${p.clientes}</b></div><div><small>Produtos</small><b>${p.produtos}</b></div><div><small>Vendas</small><b>${p.vendas}</b></div><div><small>Pagamentos</small><b>${p.pagamentos}</b></div><div><small>Campanhas</small><b>${p.campanhas}</b></div><div><small>Mov. estoque</small><b>${p.movimentosEstoque}</b></div><div><small>Total do fiado</small><b>${dinheiro(p.totals.fiado)}</b></div></div><p>Data: <b>${prepared.exportedAt ? dataHora(prepared.exportedAt) : "Backup antigo"}</b> · Schema ${prepared.schemaVersion} · Negócio ${escapar(prepared.businessId)}</p><p>${p.validos} registro(s) válido(s) · ${p.duplicates} duplicado(s) no arquivo que serão mesclados · ${p.novos} novo(s) · ${p.atualizados} existente(s) serão atualizados.</p><label class="backup-mode"><input type="radio" name="backup-mode" value="merge" checked> <b>Mesclar com os dados atuais</b><small>Atualiza IDs existentes e adiciona apenas registros novos.</small></label><label class="backup-mode"><input type="radio" name="backup-mode" value="replace"> <b>Substituir os dados deste negócio</b><small>Substitui aparelho e nuvem. Um backup de segurança será criado.</small></label><div id="replace-confirm" hidden><div class="backup-warning"><b>Atenção:</b> digite SUBSTITUIR para confirmar a substituição completa.</div><input class="search" id="replace-word" autocomplete="off" placeholder="SUBSTITUIR"></div></div><footer class="modal-foot"><button class="btn btn-light cancel">Cancelar</button><button class="btn btn-primary confirm">Mesclar backup</button></footer></section></div>`;
    $$("#modal .close,#modal .cancel").forEach(
      (button) => (button.onclick = Modais.fechar),
    );
    $$('input[name="backup-mode"]', $("#modal")).forEach(
      (input) =>
        (input.onchange = () => {
          const replace = input.value === "replace" && input.checked;
          $("#replace-confirm").hidden = !replace;
          $("#modal .confirm").textContent = replace
            ? "Substituir dados"
            : "Mesclar backup";
        }),
    );
    $("#modal .confirm").onclick = async () => {
      const mode = $('input[name="backup-mode"]:checked', $("#modal")).value;
      if (
        mode === "replace" &&
        $("#replace-word").value.trim() !== "SUBSTITUIR"
      )
        return toast("Digite SUBSTITUIR para confirmar.", true);
      baixarBackup("veconi-backup-automatico");
      const button = $("#modal .confirm");
      button.disabled = true;
      button.textContent = "Restaurando…";
      try {
        const report = await SyncFirebase.restoreBackupData(prepared, mode);
        mostrarResultadoRestauracao(report);
      } catch (error) {
        button.disabled = false;
        button.textContent =
          mode === "replace" ? "Substituir dados" : "Mesclar backup";
        toast(error.message || "Não foi possível restaurar o backup.", true);
      }
    };
    window.lucide?.createIcons();
  }
  function limparDadosAparelho() {
    const pending = SyncFirebase.getFirebaseDiagnostic().pendingOperations;
    $("#modal").innerHTML =
      `<div class="modal-bg"><section class="modal-box"><header class="modal-head"><h3>Limpar os dados deste aparelho?</h3><button class="icon-btn close">${icon("x")}</button></header><div class="modal-body"><p>Os dados da nuvem permanecerão intactos. Ao entrar ou sincronizar novamente, eles serão baixados para este dispositivo.</p><p>Esta ação também remove operações locais que ainda não foram sincronizadas.</p>${pending ? `<div class="backup-warning"><b>Existem ${pending} alterações ainda não sincronizadas.</b></div>` : ""}</div><footer class="modal-foot"><button class="btn btn-light cancel">Cancelar</button>${pending ? '<button class="btn btn-primary sync-first">Sincronizar antes de limpar</button><button class="btn btn-danger discard">Descartar alterações locais e limpar</button>' : '<button class="btn btn-danger clear-now">Limpar este aparelho</button>'}</footer></section></div>`;
    $$("#modal .close,#modal .cancel").forEach(
      (button) => (button.onclick = Modais.fechar),
    );
    const finish = async (discard) => {
      try {
        await SyncFirebase.clearLocalDevice({ discard });
        Modais.fechar();
        toast("Dados locais limpos. A nuvem permanece intacta.");
        mountRoute("configuracoes");
      } catch (error) {
        toast(error.message || "Não foi possível limpar este aparelho.", true);
      }
    };
    if (pending) {
      $("#modal .sync-first").onclick = async () => {
        const button = $("#modal .sync-first");
        button.disabled = true;
        button.textContent = "Sincronizando…";
        try {
          await SyncFirebase.synchronizeNow();
          if (SyncFirebase.getFirebaseDiagnostic().pendingOperations)
            return toast(
              "Ainda existem alterações pendentes. Tente novamente.",
              true,
            );
          await finish(false);
        } finally {
          button.disabled = false;
          button.textContent = "Sincronizar antes de limpar";
        }
      };
      $("#modal .discard").onclick = () => {
        if (
          confirm(
            "Descartar definitivamente as alterações locais ainda não sincronizadas?",
          )
        )
          finish(true);
      };
    } else $("#modal .clear-now").onclick = () => finish(false);
    window.lucide?.createIcons();
  }
  function bindConfig() {
    const store = $("#store-name"),
      exportButton = $("#export"),
      importInput = $("#import"),
      clearButton = $("#clear-device");
    if (store)
      store.onchange = (e) =>
        DB.alterar(
          (d) =>
            (d.config.nome =
              e.target.value.trim() ||
              window.FirebaseSession?.business?.name ||
              "Meu negócio"),
        );
    if (exportButton) exportButton.onclick = () => baixarBackup();
    if (importInput)
      importInput.onchange = (e) => {
        const arquivo = e.target.files[0];
        if (!arquivo) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const raw = JSON.parse(reader.result),
              businessId = DB.getBusinessId(),
              prepared = BackupManager.normalizeBackup(raw, businessId);
            mostrarPreviaBackup(prepared);
          } catch (error) {
            toast(error.message || "Backup inválido", true);
          } finally {
            e.target.value = "";
          }
        };
        reader.readAsText(arquivo);
      };
    if (clearButton) clearButton.onclick = limparDadosAparelho;
    window.ConfiguracoesMobile?.bind?.();
  }
  async function copiarTexto(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      toast("Mensagem copiada");
    } catch {
      const t = document.createElement("textarea");
      t.value = texto;
      document.body.append(t);
      t.select();
      document.execCommand("copy");
      t.remove();
      toast("Mensagem copiada");
    }
  }
  const mensagemCobranca = (c) =>
    `Olá, ${c.nome}. Passando para avisar que sua conta atual na ${(DB.readForView?.()||DB.carregar()).config.nome || "nossa loja"} está em ${dinheiro(window.Clientes?.financialStatus?.(c).debt??Math.abs(c.saldo))}. Obrigado!`;
  function syncResponsiveNavigation() {
    const mobile = !window.TeamAccess?.canRoute?.("relatorios"),
      link = $('[data-route="relatorios"]');
    if (!link) return;
    link.hidden = mobile;
    link.setAttribute("aria-hidden", String(mobile));
    mobile
      ? link.setAttribute("tabindex", "-1")
      : link.removeAttribute("tabindex");
  }
  function leavePage(root, route) {
    if (route !== "cobrancas") chargeView = null;
    if (root.dataset.route === "clientes") {
      clearTimeout(clientSearchTimer);
      if (clientSpaceFrame !== null) cancelAnimationFrame(clientSpaceFrame);
      clientSpaceFrame = null;
      window.ClientesMobile?.cancelPending?.();
      if (route !== "clientes") window.ClientCloudPagination?.leave?.();
    }
    if (root.dataset.route === "produtos") clearTimeout(stableSearchTimer);
    if (root.dataset.route === "vender") window.Checkout?.captureCatalogView?.();
    if (root.dataset.route === "financeiro" && route !== "financeiro") window.FinanceiroUI?.destroy();
  }
  function updateRouteChrome(route) {
    syncResponsiveNavigation();
    document.querySelector(".topbar")?.classList.toggle("settings-topbar", route === "configuracoes");
    const mobileTitle = matchMedia("(max-width:767px)").matches
      ? { crm: "CRM", catalogo: "Catálogo", pedidos: "Pedidos" }[route]
      : "";
    $("#title").textContent = mobileTitle || titles[route];
    $("#date").textContent =
      route === "crm" && matchMedia("(max-width:767px)").matches
        ? "Relacionamento que gera vendas."
        : route === "clientes"
        ? "Contas, compras e contato em um só lugar."
        : route === "produtos" && matchMedia("(max-width:767px)").matches
          ? (window.TeamAccess?.has?.("cost.view") ? "Produtos, serviços, preços e custos do espaço ativo." : "Produtos, serviços e preços do espaço ativo.")
          : route === "campanhas"
            ? "Fidelização, pontos e recompensas."
            : route === "financeiro"
              ? "Organize hoje um futuro mais tranquilo."
            : route === "catalogo"
              ? (matchMedia("(max-width:767px)").matches ? "Seu catálogo online." : "Link permanente, produtos e disponibilidade.")
              : route === "pedidos"
                ? (matchMedia("(max-width:767px)").matches ? "Gerencie os pedidos online." : "Gestão dos pedidos recebidos pelo catálogo.")
                : route === "relatorios"
                  ? "Análises detalhadas do seu negócio."
                  : route === "configuracoes"
                    ? "Ajustes essenciais do seu negócio"
                    : ["dispositivos", "performance"].includes(route)
                    ? "Área do desenvolvedor"
                    : route === "planos"
                      ? "Escolha o plano ideal para o seu negócio."
                      : new Date().toLocaleDateString("pt-BR", {
                          weekday: "long",
                          day: "2-digit",
                          month: "long",
                        });
    $$("#sidebar [data-route], [data-mobile-route]").forEach((link) => {
      const current = (link.dataset.mobileRoute || link.dataset.route) === route;
      link.classList.toggle("active", current);
      if (current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    window.MobileNavigation?.syncActiveGroup?.(route);
    fecharMenu();
  }
  function renderNewIcons() {
    if (!window.lucide?.createIcons) return;
    const icons = $$("[data-lucide]:not(svg)");
    if (!icons.length) return;
    icons.forEach(icon => icon.setAttribute("data-route-icon", icon.getAttribute("data-lucide")));
    window.lucide.createIcons({ nameAttr: "data-route-icon" });
    $$("[data-route-icon]").forEach(icon => icon.removeAttribute("data-route-icon"));
  }
  function advancePageInstance(root) {
    root.dataset.pageInstance = String(Number(root.dataset.pageInstance || "0") + 1);
  }
  function render(route) {
    window.AppBootDiagnostics?.count?.("routeRenderCount", { route });
    const renderStartedAt = performance.now();
    const deniedRoute = typeof window.TeamAccess?.canRoute === "function" && !window.TeamAccess.canRoute(route);
    if (window.PlansUI && !window.PlansUI.guardRoute(route)) route = "inicio";
    // Renovações uses the customerSubscriptions plan feature (same gate as the checkout renewal).
    if (route === "renovacoes" && window.PlanLimitService?.canUseFeature?.("customerSubscriptions")?.ok === false) {
      window.PlansUI?.openProModal?.("customerSubscriptions", window.PlanLimitService.canUseFeature("customerSubscriptions"));
      route = "inicio";
    }
    const root = $("#app"), prepared = root.dataset.loadingRoute === route;
    if (!root.dataset.loadingRoute) {
      leavePage(root, route);
      advancePageInstance(root);
    }
    if (deniedRoute) chargeView = null;
    if (!prepared) updateRouteChrome(route);
    delete root.dataset.loadingRoute;
    root.removeAttribute("aria-busy");
    root.dataset.route = route;
    window.SyncFirebase?.setScreen?.(route);
    const markup = deniedRoute ? window.TeamAccess.deniedMarkup() : views[route]() +
      (route === 'configuracoes' ? window.Consignments.entry() : route === 'inicio' ? '<section class="panel consignment-entry" data-consignment-daily hidden></section>' : '');
    const applied = route === "clientes" && !deniedRoute ? window.VeconiPerformance?.begin("clients.dom") : null;
    root.innerHTML = markup;
    applied?.();
    root.dataset.spaceViewScope = window.SpaceContext?.viewScope?.() || "";
    window.SpaceContext?.bind?.(root);
    window.MobileNavigation?.update?.(route);
    window.BarcodePrimaryFab?.update?.({ hydrateIcons: false });
    if (deniedRoute) {
      window.PlansUI?.syncNavigation?.();
      window.TeamAccess?.syncNavigation?.();
      renderNewIcons();
      return;
    }
    aplicarInputModes($("#app"));
    bind(route);
    if (route === "consignados" && !deniedRoute) window.Consignments.mount(root);
    if (route === "inicio") window.Consignments.mountHome(root.querySelector("[data-consignment-daily]"));
    if (route === "equipe" && !deniedRoute) window.TeamPage?.bind?.();
    if (route === "relatorios" && !deniedRoute) window.PerformanceDashboard?.bind?.();
    if (route === "catalogo") CatalogoUI.bind();
    if (route === "pedidos") VisitasUI.bindOrdersPage();
    if (route === "campanhas") CampanhasUI.bind();
    if (route === "financeiro") FinanceiroUI.bind();
    if (route === "historico") window.ActivityCenter?.bind?.();
    if (route === "renovacoes" && !deniedRoute) window.RenovacoesUI?.bind?.();
    if (route === "planos") window.PlansUI.bind($("#app"));
    if (route === "cupons") window.CouponsAdmin?.bind?.();
    if (route === "dispositivos") window.DeviceManagementAdmin?.bind?.();
    if (route === "performance") window.VeconiPerformance?.bind?.();
    if (route === "configuracoes") window.DeviceManagement?.bindSettings?.();
    window.PlansUI?.syncNavigation?.();
    window.TeamAccess?.syncNavigation?.();
    renderNewIcons();
    window.AppBootDiagnostics?.phase?.("route rendered", {
      route,
      durationMs: Math.round(performance.now() - renderStartedAt),
    });
  }
  const sidebar = $("#sidebar"),
    overlay = $("#overlay"),
    fecharMenu = () => {
      if (window.MobileNavigation && matchMedia("(max-width:767px)").matches) {
        window.MobileNavigation.close({ consumeHistory: false });
        return;
      }
      sidebar.classList.remove("open");
      overlay.classList.remove("show");
    };
  $("#menu").onclick = () => {
    if (window.MobileNavigation) {
      window.MobileNavigation.toggle();
      return;
    }
    sidebar.classList.toggle("open");
    overlay.classList.toggle("show");
  };
  overlay.onclick = () => {
    if (window.MobileNavigation) window.MobileNavigation.close();
    else fecharMenu();
  };
  $("#date").textContent = new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
  });
  syncResponsiveNavigation();
  matchMedia("(max-width:767px)").addEventListener(
    "change",
    syncResponsiveNavigation,
  );
  document.addEventListener("input", (e) => {
    if (e.target.id === "fiado-search") {
      const q = e.target.value.trim().toLowerCase();
      $$(".fiado-card").forEach(
        (c) => (c.hidden = !c.dataset.name.includes(q)),
      );
    }
  });
  document.addEventListener("focusin", (e) => {
    if (e.target.matches('input[type="number"]'))
      e.target.inputMode = "decimal";
    if (e.target.matches('input[name*="telefone"],input[type="tel"]'))
      e.target.inputMode = "tel";
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.copyCharge) {
      const c = Clientes.obter(b.dataset.copyCharge);
      copiarTexto(mensagemCobranca(c));
    }
    if (b.dataset.chargeWhatsapp) {
      const c = Clientes.obter(b.dataset.chargeWhatsapp);
      window.open(
        `https://wa.me/${telefoneWhatsApp(c.telefone)}?text=${encodeURIComponent(mensagemCobranca(c))}`,
        "_blank",
      );
    }
    if (b.hasAttribute("data-copy-closing"))
      copiarTexto(resumoFechamento().texto);
    if (b.hasAttribute("data-share-closing"))
      window.open(
        `https://wa.me/?text=${encodeURIComponent(resumoFechamento().texto)}`,
        "_blank",
      );
    if (b.hasAttribute("data-undo-sale"))
      requestSafeSaleUndo();
  });
  addEventListener("load", () => window.lucide?.createIcons());
  let cloudRenderTimer = null,
    cloudRenderPending = false;
  function scheduleCloudRender() {
    window.AppBootDiagnostics?.count?.("dataChangedCount", {
      route: Router.atual(),
    });
    // Clientes e Consignados atualizam seus próprios dados sem remontar formulários.
    if (navigation || ["clientes", "consignados"].includes(Router.atual())) return;
    const hash = location.hash;
    cloudRenderPending = true;
    clearTimeout(cloudRenderTimer);
    cloudRenderTimer = setTimeout(() => {
      if (hash !== location.hash || navigation) {
        cloudRenderPending = false;
        return;
      }
      const active = document.activeElement,
        editing =
          active &&
          active.closest?.("#app") &&
          active.matches('input,textarea,select,[contenteditable="true"]');
      if (
        editing ||
        document.querySelector("#modal")?.children.length ||
        document.querySelector(".message-center-page")
      )
        return;
      if (Router.atual() === "vender") {
        if (window.DesktopSales?.isDesktop?.()) {
          window.DesktopSales.refreshProducts?.();
          window.DesktopSales.refreshClients?.();
        } else {
          window.Checkout?.refreshProducts?.();
          window.Checkout?.refreshClients?.();
        }
        cloudRenderPending = false;
        return;
      }
      cloudRenderPending = false;
      try {
        mountRoute(Router.atual());
      } catch (error) {
        showAppMountError(error);
      }
    }, 220);
  }
  addEventListener("cloud-data-updated", scheduleCloudRender);
  addEventListener("financial-state-updated", () => {
    if (Router.atual() === "clientes") {
      if (window.ClientCloudPagination?.dataChanged)
        window.ClientCloudPagination.dataChanged({ financial: true });
      else if (!document.querySelector("#modal")?.children.length)
        window.ClientesPage?.refresh?.();
      return;
    }
    scheduleCloudRender();
  });
  const financialModal = document.querySelector("#modal");
  if (financialModal)
    new MutationObserver(() => {
      if (!financialModal.children.length) window.ClientCloudPagination?.flushDataChanged?.();
      if (cloudRenderPending && !financialModal.children.length)
        scheduleCloudRender();
    }).observe(financialModal, { childList: true });
  let clientSpaceFrame = null;
  function remountSpaceRoute(route) {
    window.ClientCloudPagination?.clear?.();
    if (route === 'vender') window.Checkout?.retireSpaceDraft?.();
    if (document.querySelector('#modal')?.children.length) window.Modais?.fechar?.();
    try { mountRoute(route); } catch (error) { showAppMountError(error); }
  }
  function refreshSpaceRoute() {
    const root = document.querySelector('#app'), route = Router.atual();
    if (!root || root.dataset.route !== route || !['inicio','clientes','produtos','vender','consignados','historico'].includes(route)) return;
    const scopeChanged = root.dataset.spaceViewScope !== window.SpaceContext?.viewScope?.();
    if (!scopeChanged) return;
    if (route === 'clientes') {
      if (clientSpaceFrame === null) clientSpaceFrame = requestAnimationFrame(() => {
        clientSpaceFrame = null;
        if (Router.atual() === route && root.dataset.route === route &&
          root.dataset.spaceViewScope !== window.SpaceContext?.viewScope?.()) remountSpaceRoute(route);
      });
      return;
    }
    remountSpaceRoute(route);
  }
  for (const event of ['veconi-spaces-ready','veconi-space-context-changed','veconi-space-context-local-ready'])
    addEventListener(event, refreshSpaceRoute);
  document.addEventListener("focusout", () => {
    if (cloudRenderPending) setTimeout(scheduleCloudRender, 80);
  });
  let stableSearchTimer = null, clientSearchTimer = null;
  const localSearchDelay = 75;
  document.addEventListener(
    "input",
    (event) => {
      const client = event.target.id === "mobile-client-search",
        product = event.target.id === "mobile-product-search";
      if (!client && !product) return;
      event.stopImmediatePropagation();
      const input = event.target, value = input.value;
      if (client) {
        clearTimeout(clientSearchTimer);
        window.ClientesMobile?.setSearchTerm?.(value);
        window.ClientCloudPagination?.cancel?.();
        const search = () => {
          if (input.isConnected && input.value === value && Router.atual() === "clientes") window.ClientesMobile?.search(value);
        };
        const cloudSearchAvailable = () => navigator.onLine && window.SyncFirebase?.queryClientsPage;
        // Retain the cloud debounce, even if the connection returns during the local delay.
        const cloudDelay = 300;
        clientSearchTimer = cloudSearchAvailable() ? setTimeout(search, cloudDelay) : setTimeout(() => {
          if (cloudSearchAvailable()) clientSearchTimer = setTimeout(search, cloudDelay - localSearchDelay);
          else search();
        }, localSearchDelay);
      } else {
        clearTimeout(stableSearchTimer);
        stableSearchTimer = setTimeout(() => {
          if (input.isConnected && input.value === value && Router.atual() === "produtos") window.ProdutosMobile?.search(value);
        }, localSearchDelay);
      }
    },
    true,
  );
  if (
    "serviceWorker" in navigator &&
    location.protocol.startsWith("http") &&
    !["localhost", "127.0.0.1"].includes(location.hostname)
  )
    window.PwaUpdate.register().catch(error => console.error("[Service worker registration]", error));
  let appRouterStarted = false,
    pageRuntime = null,
    navigation = null,
    financialModulePromise = null,
    financialMountToken = 0;
  function showAppMountError(error) {
    console.error("[BOOT] app mount failed", {
      code: String(error?.code || "UI_MOUNT_FAILED"),
      message: error?.message || "Falha ao montar a interface",
    });
    const root = $("#app");
    delete root.dataset.loadingRoute;
    root.removeAttribute("aria-busy");
    root.innerHTML = `<section class="empty-state boot-recovery"><i data-lucide="triangle-alert"></i><h2>Não conseguimos abrir o aplicativo.</h2><p>Seu login e seus dados continuam preservados.</p><div class="actions"><button class="btn btn-primary" data-retry-app-mount>Tentar novamente</button><button class="btn btn-light" data-logout-app-mount>Sair da conta</button></div></section>`;
    root.querySelector("[data-retry-app-mount]").onclick = () => {
      appRouterStarted ? mountRoute(Router.atual()) : Router.iniciar(navigateRoute);
      appRouterStarted = true;
    };
    root.querySelector("[data-logout-app-mount]").onclick = () =>
      window.FirebaseAuthActions?.signOut?.();
    window.lucide?.createIcons();
  }
  function mountRoute(route) {
    if (navigation) return false;
    const mountToken = ++financialMountToken;
    if (window.PlansUI && !window.PlansUI.guardRoute(route)) route = "inicio";
    if (route === "financeiro" && (!window.FinanceiroUI || !window.FinancialSpaceService)) {
      const root = $("#app");
      root.innerHTML = `<section class="financial-page" aria-live="polite"><div class="financial-loading-card"><i data-lucide="loader-circle"></i><b>Carregando seu financeiro…</b></div></section>`;
      window.lucide?.createIcons();
      if (!financialModulePromise) {
        const loadScript = (src) => new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = src;
          script.async = false;
          script.onload = resolve;
          script.onerror = () => { script.remove(); reject(new Error(`Falha ao carregar ${src}`)); };
          document.head.append(script);
        });
        financialModulePromise = (async () => {
          // Baixa tudo em paralelo; async=false mantém a ordem de execução.
          const service = document.createElement("link");
          service.rel = "modulepreload"; service.href = "./js/firebase/financial-space-service.js?v=24235-financeiro";
          const style = new Promise((resolve) => {
            if (document.querySelector("link[data-financial-summary]")) return resolve();
            const link = document.createElement("link");
            link.rel = "stylesheet"; link.href = "./css/financial-summary.css?v=24235-financeiro"; link.dataset.financialSummary = "";
            link.onload = link.onerror = resolve;
            document.head.append(link);
          });
          document.head.append(service);
          await Promise.all([
            style,
            // Um motor antigo já carregado (cache de outra versão) não tem os indicadores: carrega o atual.
            window.FinancialEngine?.indicators || loadScript("./js/financial-engine.js?v=24235-financeiro"),
            window.FinancialAccountsCarousel || loadScript("./js/financial-accounts-carousel.js?v=24235-financeiro"),
            window.FinancialSummary || loadScript("./js/financial-summary.js?v=24235-financeiro"),
            window.FinanceiroUI || loadScript("./js/financial-ui.js?v=24235-financeiro"),
          ]);
          if (!window.FinancialSpaceService) await import("./firebase/financial-space-service.js?v=24235-financeiro");
        })().catch((error) => {
          financialModulePromise = null;
          throw error;
        });
      }
      financialModulePromise.then(() => {
        if (mountToken === financialMountToken && Router.atual() === "financeiro" && window.FirebaseSession?.user) pageRuntime.mount("financeiro");
      }).catch((error) => {
        if (mountToken === financialMountToken && Router.atual() === "financeiro" && window.FirebaseSession?.user) showAppMountError(error);
      });
      return false;
    }
    return pageRuntime?.mount(route) ?? false;
  }
  function cancelNavigation() {
    if (!navigation) return;
    cancelAnimationFrame(navigation.frame);
    clearTimeout(navigation.timer);
    navigation = null;
  }
  function navigateRoute(route) {
    cancelNavigation();
    financialMountToken++;
    clearTimeout(cloudRenderTimer);
    cloudRenderPending = false;
    const root = $("#app");
    if (root.dataset.route === route || window.TeamAccess?.canRoute?.(route) === false)
      return mountRoute(route);
    const timing = window.AppBootDiagnostics?.beginNavigation?.(route);
    const measured = window.VeconiPerformance?.navigation?.(route);
    const spaceScope = window.SpaceContext?.viewScope?.();
    leavePage(root, route);
    advancePageInstance(root);
    delete root.dataset.route;
    delete root.dataset.spaceViewScope;
    root.dataset.loadingRoute = route;
    root.setAttribute("aria-busy", "true");
    updateRouteChrome(route);
    const grid = ["vender", "produtos", "inicio"].includes(route);
    root.innerHTML = `<section class="route-skeleton${grid ? ' route-skeleton-grid' : ''}" aria-hidden="true"><div class="route-skeleton-toolbar"></div><div class="route-skeleton-content"><div></div><div></div><div></div><div></div></div></section>`;
    const hash = location.hash, user = window.FirebaseSession?.user?.uid,
      business = DB.getBusinessId?.(), principal = DB.getPrincipal?.(), generation = DB.getWorkspaceGeneration?.();
    const task = navigation = {};
    // Give the destination chrome a frame before running the synchronous view.
    const afterShell = () => {
      task.timer = setTimeout(() => {
        if (task !== navigation) return;
        navigation = null;
        if (hash !== location.hash || user !== window.FirebaseSession?.user?.uid ||
            business !== DB.getBusinessId?.() || principal !== DB.getPrincipal?.() ||
            generation !== DB.getWorkspaceGeneration?.()) {
          delete root.dataset.loadingRoute;
          root.removeAttribute("aria-busy");
          root.replaceChildren();
          return;
        }
        // A change of Espaço can occur while the shell is visible. The mount reads the current view.
        timing?.shell();
        measured?.shell();
        if (route === "vender" && spaceScope !== window.SpaceContext?.viewScope?.())
          remountSpaceRoute(route);
        else if (mountRoute(route)) { timing?.useful(); measured?.useful(); }
      }, 0);
    };
    task.frame = requestAnimationFrame(() => {
      task.frame = requestAnimationFrame(afterShell);
    });
  }
  pageRuntime = window.PageRuntime.create({
    render,
    snapshot: () => ({
      pageInstanceId: $("#app")?.dataset.pageInstance || "",
      renderedChildren: $("#app")?.children.length || 0,
    }),
    onReady: (route, detail) =>
      window.AppBootDiagnostics?.phase?.("page ready", { route, ...detail }),
    onError: (error, route) => {
      window.AppBootDiagnostics?.phase?.("page failed", {
        route,
        code: error?.code || "PAGE_MOUNT_FAILED",
        message: error?.message || "Falha ao montar a página.",
      });
      showAppMountError(error);
    },
  });
  addEventListener("firebase-auth-ready", () => {
    if (!appRouterStarted) {
      appRouterStarted = true;
      Router.iniciar(navigateRoute);
    } else navigateRoute(Router.atual());
  });
  addEventListener("firebase-session-cleared", () => {
    cancelNavigation();
    financialMountToken++;
    clearTimeout(cloudRenderTimer);
    cloudRenderPending = false;
    const root = $("#app");
    if (root.dataset.loadingRoute) {
      delete root.dataset.loadingRoute;
      root.removeAttribute("aria-busy");
      root.replaceChildren();
    }
    carrinho = [];
    $("#modal").innerHTML = "";
    document.body.classList.remove("sale-sheet-open");
  });
  addEventListener('sale-exchange-metrics-updated',()=>{
    if(Router.atual()==='inicio'&&!window.MobileHome&&!window.DesktopDashboard)mountRoute('inicio');
  });
  addEventListener("clientes-import-csv", importarCSV);
  window.AppPageRuntime = Object.freeze({
    mount: (route) => navigation || Router.atual() !== route ? false : pageRuntime.mount(route),
    snapshot: pageRuntime.snapshot,
  });
})();
