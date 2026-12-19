(function () {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector),
    $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) =>
    window.Utils?.escapar?.(String(value ?? "")) ?? String(value ?? "");
  const icon = (name) => `<i data-lucide="${name}"></i>`;
  const money = (value) =>
    Number(value || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  const PAGE_SIZE = 20,
    SOURCE_LIMIT = 240;
  const state = {
    query: "",
    quick: "todos",
    sort: "recentes",
    page: 1,
    filters: {
      start: "",
      end: "",
      min: "",
      max: "",
      status: "todos",
      types: [],
    },
  };
  const receiptSelection={key:null,active:false,busy:false,ids:new Set(),states:new Map()};
  const receipts=()=>window.Mensagens?.saleReceipts;
  const receiptScopeKey=(scope)=>scope?JSON.stringify([scope.key,scope.session]):null;
  function resetReceiptSelection(key=null){
    Object.assign(receiptSelection,{key,active:false,busy:false,ids:new Set(),states:new Map()});
  }
  const batchId=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)?value:'';
  const batchLabel=id=>'Lote '+id.slice(0,8).toUpperCase();
  const consignmentView = () => window.Consignments?.owner() &&
    new URLSearchParams(location.hash.split('?')[1] || '').has('consignados');
  let consignmentHistoryHash = '';
  let cloudEvents = [],
    cloudHasMore = false,
    cloudLoading = false,
    cloudBusinessId = "",
    stopCloudSubscription = null;
  const historyScopeKey = (context) => window.TeamAccess?.operationalReadScopeKey?.() ||
    JSON.stringify([(context || window.BusinessContext?.get?.())?.businessId || "", window.FirebaseSession?.user?.uid || ""]);
  // Presentation-only confirmation. Never hydrate DB or enqueue a commercial write.
  // Deleted sales are intentionally absent from DB.vendas, so absence is NOT cancellation.
  const cancelledSaleStatuses = new Set([
    "cancelado", "cancelada", "cancelled", "canceled", "desfeito", "desfeita",
    "venda_desfeita", "estornado", "estornada", "refunded", "source_deleted",
  ]);
  const saleCancelled = (sale = {}) => Boolean(
    sale.active === false || sale.deletedAt || sale.cancelledAt || sale.canceledAt ||
    [sale.status, sale.applicationStatus].some((value) =>
      cancelledSaleStatuses.has(String(value || "").toLowerCase())),
  );
  const saleStatusScopeKey = (context = window.BusinessContext?.get?.() || {}, selectedSpace = window.SpaceContext?.homeId?.()) => JSON.stringify([
    historyScopeKey(context), window.FirebaseSession?.user?.uid || "",
    context.businessId || "",
    selectedSpace || "", window.DB?.getWorkspaceGeneration?.() ?? 0,
    context.access?.features?.basicSales,
    window.SpaceContext?.salesSpaces?.().map((space) => space.id).sort(),
  ]);
  let saleStatusReads = null;
  function clearSaleStatuses() { saleStatusReads = null; }
  function currentSaleStatuses(context, selectedSpace) {
    const key = saleStatusScopeKey(context, selectedSpace);
    if (!saleStatusReads || saleStatusReads.key !== key)
      saleStatusReads = { key, records: new Map(), jobs: [], active: 0 };
    return saleStatusReads;
  }
  const currentStatusRead = (reads) =>
    reads === saleStatusReads && reads.key === saleStatusScopeKey();
  const saleStatusRevision = (event) => JSON.stringify([
    event.sourceUpdatedAt || "", event.updatedAt || "", event.status || "",
  ]);
  function presentSaleStatus(item, event, records) {
    const record = records.get(String(item.resourceId));
    if (saleCancelled(event) || record?.cancelled === true) {
      item.status = "Cancelada";
      item.statusTone = "danger";
      item.subtitle = item.subtitle.replace(/^Venda registrada no fiado|^Venda concluída/, "Venda cancelada");
    } else if (record && record.revision === saleStatusRevision(event) && record.state !== "confirmed") {
      item.status = record.state === "pending" ? "Verificando status…" : "Status não confirmado";
      item.statusTone = "info";
    }
    return item;
  }
  function readSaleStatuses() {
    const repository = window.FirestoreRepositories?.sales,
      context = window.BusinessContext?.get?.() || {},
      uid = window.FirebaseSession?.user?.uid;
    if (!uid || !context.businessId || window.TeamAccess?.canReadOperationalSales?.() === false) return;
    const reads = currentSaleStatuses(), cloudIds = new Set(cloudEvents.map((event) => event.eventId || event.id));
    const eligibleSpaces = window.SpaceContext?.salesSpaces?.();
    let changed = false;
    // Reuse the existing History visibility filters before issuing any source read.
    for (const item of events()) {
      if (item.type !== "sale" || !cloudIds.has(item.id) || saleCancelled(item.raw)) continue;
      const id = String(item.resourceId || ""), revision = saleStatusRevision(item.raw);
      if (!id || id.includes("/") || reads.records.get(id)?.revision === revision) continue;
      const record = { revision, state: "pending", cancelled: false };
      reads.records.set(id, record);
      changed = true;
      if (typeof repository?.getSaleStatusFromServer !== "function" || context.access?.features?.basicSales === false || eligibleSpaces &&
          !eligibleSpaces.some((space) => space.id === (item.raw.spaceId || item.raw.financialSpaceId))) {
        record.state = "unconfirmed";
        continue;
      }
      reads.jobs.push({ id, record, event: item.raw });
    }
    const drain = () => {
      if (!currentStatusRead(reads)) return;
      while (reads.active < 4 && reads.jobs.length) {
        const { id, record, event } = reads.jobs.shift();
        reads.active++;
        Promise.resolve().then(() => {
          if (!currentStatusRead(reads)) return null;
          return repository.getSaleStatusFromServer(id);
        }).then((sale) => {
          if (!currentStatusRead(reads) || reads.records.get(id) !== record) return;
          const spaceId = event.spaceId || event.financialSpaceId || "";
          if (!sale || String(sale.id) !== id || sale.businessId !== context.businessId ||
              String(sale.spaceId || sale.financialSpaceId || "") !== spaceId ||
              (sale.workspaceGeneration ?? 0) !== (event.workspaceGeneration ?? 0))
            throw Object.assign(Error("History source scope mismatch"), { code: "history-source-mismatch" });
          // Keep only the status bit, not the customer's data, prices or financial fields.
          record.cancelled = saleCancelled(sale);
          record.state = "confirmed";
        }).catch((error) => {
          if (!currentStatusRead(reads) || reads.records.get(id) !== record) return;
          record.state = "unconfirmed";
          console.warn("[History sale status]", { code: error?.code || "unknown" });
        }).finally(() => {
          reads.active--;
          if (!currentStatusRead(reads)) return;
          drain();
          rerender();
        });
      }
    };
    drain();
    if (changed) rerender();
  }
  const TYPE_META = {
    sale: { label: "Venda", icon: "shopping-cart", tone: "green" },
    payment: { label: "Pagamento", icon: "wallet-cards", tone: "green" },
    balance: {
      label: "Ajuste de saldo",
      icon: "arrow-up-down",
      tone: "orange",
    },
    stock: { label: "Estoque", icon: "package", tone: "blue" },
    campaign: { label: "Campanha", icon: "megaphone", tone: "purple" },
    renewal: { label: "Renovação", icon: "calendar-sync", tone: "purple" },
    order: { label: "Pedido", icon: "clipboard-list", tone: "blue" },
    system: { label: "Sistema", icon: "settings-2", tone: "slate" },
    consignment_delivery: { label: "Consignação", icon: "package-open", tone: "blue" },
    consignment_replenishment: { label: "Reposição", icon: "package-plus", tone: "blue" },
    consignment_conference: { label: "Conferência", icon: "clipboard-check", tone: "purple" },
    consignment_settlement: { label: "Acerto", icon: "wallet-cards", tone: "green" },
  };
  const at = (value) => {
    const date = new Date(value || 0);
    return Number.isNaN(date.getTime()) ? new Date(0) : date;
  };
  const recent = (list) =>
    [...(list || [])]
      .sort(
        (a, b) =>
          at(b.data || b.createdAt || b.updatedAt) -
          at(a.data || a.createdAt || a.updatedAt),
      )
      .slice(0, SOURCE_LIMIT);
  const clientName = (db, id, fallback = "") =>
    fallback ||
    db.clientes?.find((item) => String(item.id) === String(id))?.nome ||
    "";
  const productName = (db, id, fallback = "") =>
    fallback ||
    db.produtos?.find((item) => String(item.id) === String(id))?.nome ||
    "";
  const campaignName = (db, id, fallback = "") =>
    fallback ||
    db.campanhas?.find((item) => String(item.id) === String(id))?.nome ||
    "Campanha";
  const valueOf = (item) =>
    Number(
      item.value ??
        item.raw?.valor ??
        item.raw?.total ??
        item.raw?.valorFinal ??
        item.raw?.valorTotal ??
        0,
    );
  function movementEvent(db, item) {
    const type = String(item.tipo || "");
    if (["desconto", "ajuste_valor_venda"].includes(type)) return null;
    if (type === "venda")
      return {
        id: `movement:${item.id}`,
        type: "sale",
        date: item.data,
        title: `Venda para ${item.clienteNome || "cliente avulso"}`,
        subtitle:
          item.status === "fiado"
            ? "Venda registrada no fiado"
            : "Venda concluída",
        value: item.valor,
        status: item.status === "fiado" ? "Pendente" : "Concluída",
        statusTone: item.status === "fiado" ? "warning" : "success",
        resource: "sale",
        resourceId: item.vendaId,
        clientId: item.clienteId,
        search: `${item.clienteNome || ""} ${item.vendaId || ""}`,
        raw: item,
      };
    if (type === "pagamento") {
      const payment=(db.pagamentos||[]).find(p=>p.id===item.id||p.id===item.paymentId||p.id===item.pagamentoId||item.operationId&&p.operationId===item.operationId)||item;
      const state=window.ReceiptMessages?.paymentState?.(payment)||{label:'Registrado — confirmação não verificada',tone:'info'};
      return {
        id: `movement:${item.id}`,
        type: "payment",
        date: item.data || item.createdAt,
        title: `${state.tone==='success'?'Pagamento recebido':'Recebimento registrado'} de ${item.clienteNome || "cliente"}`,
        subtitle: item.observacao || "Saldo atualizado",
        value: item.valor,
        status: state.label,
        statusTone: state.tone,
        resource: "client",
        resourceId: item.clienteId,
        clientId: item.clienteId,
        paymentId: payment.id,
        operationId: payment.operationId || item.operationId || '',
        search: item.clienteNome || "",
        raw: item,
      };
    }
    if (type === "ajuste_saldo")
      return {
        id: `movement:${item.id}`,
        type: "balance",
        date: item.data,
        title: "Ajuste de saldo realizado",
        subtitle: `${item.clienteNome || "Cliente"}${item.motivo ? ` · ${item.motivo}` : ""}`,
        value: Number(item.saldoNovo) - Number(item.saldoAnterior),
        status:
          Number(item.saldoNovo) - Number(item.saldoAnterior) < 0
            ? "Débito"
            : "Ajustado",
        statusTone:
          Number(item.saldoNovo) - Number(item.saldoAnterior) < 0
            ? "danger"
            : "success",
        resource: "client",
        resourceId: item.clienteId,
        clientId: item.clienteId,
        search: `${item.clienteNome || ""} ${item.motivo || ""}`,
        raw: item,
      };
    if (type === "venda_desfeita")
      return {
        id: `movement:${item.id}`,
        type: "sale",
        date: item.data,
        title: "Venda cancelada",
        subtitle: item.clienteNome || "Venda avulsa",
        value: -Math.abs(Number(item.valor || 0)),
        status: "Cancelada",
        statusTone: "danger",
        resource: "sale",
        resourceId: item.vendaId,
        clientId: item.clienteId,
        search: item.clienteNome || "",
        raw: item,
      };
    if (type === "ajuste_administrativo_campanha")
      return {
        id: `movement:${item.id}`,
        type: "campaign",
        date: item.data,
        title: "Ajuste administrativo de campanha",
        subtitle: item.motivo || "Resolução registrada",
        status: "Resolvido",
        statusTone: "warning",
        resource: "campaign",
        resourceId: item.campaignId,
        clientId: item.clienteId,
        search: `${item.clienteNome || ""} ${item.motivo || ""}`,
        raw: item,
      };
    return null;
  }
  function stockEvent(db, item) {
    if (["saida_venda", "venda_desfeita"].includes(item.tipo)) return null;
    const labels = {
        entrada: "Entrada de estoque",
        ajuste: "Estoque ajustado",
        saida_resgate_campanha: "Resgate retirado do estoque",
        entrada_estorno_resgate_campanha: "Devolução de resgate ao estoque",
        entrada_manual: "Entrada de estoque",
        ajuste_manual: "Estoque ajustado",
        ajuste_venda_sem_saldo: "Estoque completado por venda sem saldo na nuvem — confira",
      },
      title =
        labels[item.tipo] ||
        String(item.tipo || "Movimentação de estoque").replaceAll("_", " "),
      name = productName(db, item.produtoId, item.produtoNome);
    return {
      id: `stock:${item.id}`,
      type: "stock",
      date: item.data || item.createdAt,
      title,
      subtitle: `${name || "Produto"}${item.variantName ? ` · ${item.variantName}` : ""}`,
      value: null,
      status: `${Number(item.quantidade || 0) > 0 ? "+" : ""}${Number(item.quantidade || 0)} un.`,
      statusTone: Number(item.quantidade || 0) < 0 ? "warning" : "info",
      resource: "product",
      resourceId: item.produtoId,
      search: `${name} ${item.variantName || ""} ${item.observacao || ""}`,
      raw: item,
    };
  }
  function campaignEvent(db, item) {
    const labels = {
        earned: "Benefício acumulado",
        confirmed: "Benefício confirmado",
        redeemed: "Recompensa resgatada",
        reversed: "Benefício revertido",
        expired: "Benefício expirado",
      },
      transition = String(item.transition || item.status || "atualizado"),
      name = campaignName(db, item.campaignId, item.campaignName),
      client = clientName(db, item.clientId);
    return {
      id: `campaign:${item.id}`,
      type: "campaign",
      date: item.createdAt,
      title: labels[transition] || "Campanha atualizada",
      subtitle: `${name}${client ? ` · ${client}` : ""}`,
      status:
        transition === "reversed"
          ? "Revertido"
          : transition === "redeemed"
            ? "Resgatado"
            : transition === "expired"
              ? "Expirado"
              : "Registrado",
      statusTone: ["reversed", "expired"].includes(transition)
        ? "danger"
        : transition === "redeemed"
          ? "success"
          : "info",
      resource: "campaign",
      resourceId: item.campaignId,
      clientId: item.clientId,
      search: `${name} ${client} ${transition}`,
      raw: item,
    };
  }
  function renewalEvent(db, item) {
    const labels = {
        activation: "Renovação ativada",
        renewal: "Renovação registrada",
        price_changed: "Preço da renovação alterado",
        plan_changed: "Plano da renovação alterado",
        paused: "Renovação pausada",
        cancelled: "Renovação cancelada",
        expired: "Renovação expirada",
        reactivated: "Renovação reativada",
        sale_reversed: "Renovação revertida",
        expiry_customized: "Vencimento personalizado",
      },
      client = clientName(db, item.clientId),
      product = productName(
        db,
        item.productId,
        item.productName || item.next?.label || item.previous?.label || "",
      );
    return {
      id: `renewal:${item.id}`,
      type: "renewal",
      date: item.createdAt,
      title: labels[item.transition] || "Renovação atualizada",
      subtitle:
        [client, product].filter(Boolean).join(" · ") || "Registro recorrente",
      status: ["cancelled", "expired", "sale_reversed"].includes(
        item.transition,
      )
        ? "Encerrada"
        : "Atualizada",
      statusTone: ["cancelled", "expired", "sale_reversed"].includes(
        item.transition,
      )
        ? "danger"
        : "success",
      resource: "client",
      resourceId: item.clientId,
      clientId: item.clientId,
      search: `${client} ${product} ${item.transition || ""}`,
      raw: item,
    };
  }
  function orderEvent(item) {
    const labels = {
        recebido: "Pedido recebido",
        confirmado: "Pedido confirmado",
        separando: "Pedido em preparo",
        deslocamento: "Pedido em deslocamento",
        entregue: "Pedido entregue",
        cancelado: "Pedido cancelado",
      },
      status = item.orderStatus || "recebido";
    return {
      id: `order:${item.id}`,
      type: "order",
      date: item.updatedAt || item.createdAt,
      title: labels[status] || "Pedido atualizado",
      subtitle: `#${item.publicOrderNumber || String(item.id || "").slice(0, 8)} · ${item.customerName || "Cliente"}`,
      value: item.total,
      status:
        status === "cancelado"
          ? "Cancelado"
          : status === "entregue"
            ? "Concluído"
            : "Em andamento",
      statusTone:
        status === "cancelado"
          ? "danger"
          : status === "entregue"
            ? "success"
            : "info",
      resource: "order",
      resourceId: item.id,
      clientId: item.clientId,
      search: `${item.publicOrderNumber || ""} ${item.customerName || ""} ${item.customerPhone || ""}`,
      raw: item,
    };
  }
  function saleEvent(item) {
    const event=movementEvent({}, {
      ...item,
      id: item.id,
      tipo: "venda",
      vendaId: item.id,
      clienteId: item.clienteId || item.clientId,
      clienteNome: item.clienteNome || item.clientName || item.customerName,
      valor: item.valorFinal ?? item.valorTotal ?? item.total ?? item.amount,
      status:
        item.status === "fiado" || item.formaPagamento === "fiado"
          ? "fiado"
          : item.status,
      data: item.data || item.createdAt,
    });
    event.saleBatchId=batchId(item.saleBatchId);
    return event;
  }
  function paymentEvent(item) {
    return movementEvent({}, {
      ...item,
      id: item.id,
      tipo: "pagamento",
      clienteId: item.clienteId || item.clientId,
      clienteNome: item.clienteNome || item.clientName || item.customerName,
      valor: item.valor ?? item.total ?? item.amount,
      data: item.data || item.createdAt,
    });
  }
  function canonicalEvent(db, event, paymentsById) {
    const summary = event.summary || {},
      base = {
        id: event.entityId || event.sourceDocumentId,
        operationId: event.operationId,
        clienteId: summary.customerId,
        clientId: summary.customerId,
        clienteNome: summary.customerName,
        customerName: summary.customerName,
        createdAt: event.createdAt,
        data: event.createdAt,
        status: event.status,
        formaPagamento: summary.paymentMethod,
        paymentMethod: summary.paymentMethod,
        amount: summary.amount,
        saleBatchId:summary.saleBatchId,
        actorUid: event.actorUid || null,
        actorNameSnapshot: event.actorNameSnapshot || null,
        actorRoleSnapshot: event.actorRoleSnapshot || null,
      };
    let item = null;
    if (event.type === "sale") item = saleEvent(base);
    if (event.type === "payment") {
      const payment = paymentsById.get(base.id);
      item = paymentEvent({
        ...base,
        ...(payment && payment.id === base.id && {
          status: payment.status,
          applicationStatus: payment.applicationStatus,
          financialAppliedAt: payment.financialAppliedAt,
        }),
        observacao: summary.paymentMethod
          ? `Recebido via ${summary.paymentMethod}`
          : "Saldo atualizado",
      });
    }
    if (event.type === "balance")
      item = movementEvent(db, {
        ...base,
        tipo: "ajuste_saldo",
        saldoAnterior: summary.balanceBefore,
        saldoNovo: summary.balanceAfter,
        motivo: summary.reason,
      });
    if (event.type === "stock")
      item = stockEvent(db, {
        ...base,
        tipo: event.subtype,
        produtoId: summary.productId,
        produtoNome: summary.productName,
        variantName: summary.variantName,
        quantidade: summary.quantity,
        observacao: summary.note,
      });
    if (event.type === "campaign")
      item = campaignEvent(db, {
        ...base,
        campaignId: summary.campaignId,
        campaignName: summary.campaignName,
        transition: summary.transition || event.subtype,
      });
    if (event.type === "renewal")
      item = renewalEvent(db, {
        ...base,
        subscriptionId: summary.subscriptionId,
        productId: summary.productId,
        productName: summary.productName,
        transition: summary.transition || event.subtype,
      });
    if (event.type === "order")
      item = orderEvent({
        ...base,
        publicOrderNumber: summary.publicOrderNumber,
        orderStatus: summary.orderStatus || event.subtype,
        total: summary.amount,
      });
    if (!item) return null;
    item.id = event.eventId || event.id;
    if(event.type==='payment')item.paymentId=base.id;
    item.operationId = event.operationId || "";
    item.date = event.createdAt;
    item.raw = event;
    item.actorUid = event.actorUid || null;
    item.actorNameSnapshot = event.actorNameSnapshot || null;
    if (event.actorNameSnapshot)
      item.subtitle = `${item.subtitle || ""}${item.subtitle ? " · " : ""}${event.type === "sale" ? "Realizada" : "Registrado"} por ${event.actorNameSnapshot}`;
    if (event.status === "cancelled" || event.status === "source_deleted") {
      item.status = "Cancelada";
      item.statusTone = "danger";
    }
    return item;
  }
  function pendingLocalEvents(db, cloudIds) {
    const pending = new Map(
        (window.SyncFirebase?.pendingActivityEvents?.() || []).map((item) => [
          item.eventId,
          item,
        ]),
      ),
      bridgeDeadline = Date.now() - 10 * 60 * 1000,
      bridge = (item) =>
        !cloudIds.has(item.eventId) &&
        item.confirmedAt &&
        at(item.confirmedAt).getTime() >= bridgeDeadline,
      withStatus = (item, queue) => {
        if (!item) return null;
        item.id = queue.eventId;
        item.operationId = queue.operationId || item.operationId || "";
        item.status =
          queue.status === "error"
            ? "Erro de sincronização"
            : queue.status === "confirming"
              ? "Confirmando histórico"
              : "Aguardando sincronização";
        item.statusTone = queue.status === "error" ? "danger" : "warning";
        return item;
      },
      local = [];
    const add = (eventId, factory, operationId, confirmedAt = "") => {
      const queue = pending.get(eventId),
        state = queue ||
          (confirmedAt
            ? { eventId, operationId, status: "confirming", confirmedAt }
            : null);
      if (!state || cloudIds.has(eventId)) return;
      state.confirmedAt = confirmedAt;
      if (!queue && !bridge(state)) return;
      const item = withStatus(factory(), state);
      if (item) local.push(item);
    };
    recent(db.vendas).forEach((item) =>
      add(
        `sale:${item.id}`,
        () => saleEvent(item),
        item.operationId,
        item.syncConfirmedAt,
      ),
    );
    recent(db.pagamentos).forEach((item) =>
      add(
        `payment:${item.id}`,
        () => paymentEvent(item),
        item.operationId,
        item.syncConfirmedAt,
      ),
    );
    recent(db.movimentacoes)
      .filter((item) => item.tipo === "ajuste_saldo")
      .forEach((item) =>
        add(`balance:${item.id}`, () => movementEvent(db, item), item.operationId),
      );
    recent(db.movimentacoesEstoque).forEach((item) =>
      add(`stock:${item.id}`, () => stockEvent(db, item), item.operationId),
    );
    recent(db.eventosCampanha).forEach((item) =>
      add(
        `campaign:${item.id}`,
        () => campaignEvent(db, item),
        item.operationId,
      ),
    );
    recent(db.customerSubscriptionEvents).forEach((item) =>
      add(
        `renewal:${item.id}`,
        () => renewalEvent(db, item),
        item.operationId,
      ),
    );
    recent(db.catalogOrders)
      .filter((item) => !item.deletedAt)
      .forEach((item) =>
        add(`order:${item.id}`, () => orderEvent(item), item.operationId),
      );
    return local;
  }
  addEventListener('business-context-changed',()=>{
    if(window.PerformanceAccess?.restricted() && document.querySelector('.activity-detail-modal [data-history-receipt]')) {
      const modal=document.querySelector('#modal');if(modal)modal.innerHTML='';
    }
  });
  function events(cloudOverride = cloudEvents) {
    const db = (window.DB?.readForView?.() || window.DB?.carregar?.()) || {},
      cloud = cloudOverride || [],
      context = window.BusinessContext?.get?.() || {},
      selectedSpace = window.SpaceContext?.homeId?.() || "",
      paymentIds = new Set(cloud.filter(item => item.type === "payment").map(item => item.entityId || item.sourceDocumentId)),
      paymentsById = new Map();
    // Keep the first local occurrence and index only payments in this feed.
    if (paymentIds.size) {
      for (const payment of db.pagamentos || []) {
        if (!paymentIds.delete(payment.id)) continue;
        paymentsById.set(payment.id, payment);
        if (!paymentIds.size) break;
      }
    }
    let saleStatusRecords;
    const batches = new Map((db.vendas || []).filter(sale => batchId(sale.saleBatchId)).map(sale => [sale.id, sale.saleBatchId])),
      canonical = cloud
        .map((item) => {
          const event = canonicalEvent(db, item, paymentsById);
          if (event?.type !== "sale") return event;
          if (!event.saleBatchId) event.saleBatchId = batches.get(event.resourceId) || "";
          saleStatusRecords ??= currentSaleStatuses(context, selectedSpace).records;
          return presentSaleStatus(event, item, saleStatusRecords);
        })
        .filter(Boolean),
      cloudIds = new Set(canonical.map((item) => item.id)),
      merged = [...canonical, ...pendingLocalEvents(db, cloudIds), ...(window.Consignments?.historyEvents() || [])],
      canViewAll = window.TeamAccess?.has?.("sales.viewAll") ?? true,
      operational = window.TeamAccess?.canReadOperationalSales?.() === true,
      actorUid = window.FirebaseSession?.user?.uid || "",
      restrictSpaces = context.role && context.role !== "owner" && context.spaceAccess !== "all",
      allowedSpaceIds = context.allowedSpaceIds || [],
      seenIds = new Set(),
      seenOperations = new Set();
    return merged
      .filter(item => item.type!=='sale' || (window.PerformanceAccess ? window.PerformanceAccess.recordAllowed({...item.raw,data:item.date}) : !window.TeamAccess?.requiresDailyDashboard?.()))
      .filter((item) => canViewAll || operational&&item.type==='sale' || String(item.actorUid || item.raw?.actorUid || "") === actorUid)
      .filter((item) => {
        const raw = item.raw || {}, spaceId = raw.spaceId || raw.financialSpaceId || "";
        if (raw.businessId && context.businessId && raw.businessId !== context.businessId) return false;
        if (restrictSpaces && !allowedSpaceIds.includes(spaceId)) return false;
        return !selectedSpace || selectedSpace === "all_spaces" || spaceId === selectedSpace;
      })
      .filter((item) => {
        const operationKey = item.operationId
          ? `${item.type}:${item.operationId}`
          : "";
        if (
          seenIds.has(item.id) ||
          (operationKey && seenOperations.has(operationKey))
        )
          return false;
        seenIds.add(item.id);
        if (operationKey) seenOperations.add(operationKey);
        return true;
      })
      .sort((a, b) => at(b.date) - at(a.date));
  }
  function matches(item) {
    const query = state.query.trim().toLowerCase(),
      f = state.filters,
      value = Math.abs(valueOf(item));
    if (state.quick !== "todos" && item.type !== state.quick) return false;
    if (f.types.length && !f.types.includes(item.type)) return false;
    if (f.status !== "todos" && item.statusTone !== f.status) return false;
    if (f.start && at(item.date) < new Date(`${f.start}T00:00:00`))
      return false;
    if (f.end && at(item.date) > new Date(`${f.end}T23:59:59.999`))
      return false;
    if (f.min !== "" && value < Number(f.min)) return false;
    if (f.max !== "" && value > Number(f.max)) return false;
    return (
      !query ||
      `${item.title} ${item.subtitle} ${item.search || ""} ${item.status || ""} ${item.saleBatchId||""}`
        .toLowerCase()
        .includes(query)
    );
  }
  function filtered() {
    const focused = consignmentView();
    const list = events().filter(item => (!focused || item.type.startsWith('consignment_')) && matches(item));
    return state.sort === "antigos" ? list.reverse() : list;
  }
  function dayLabel(value) {
    const date = at(value),
      today = new Date(),
      yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (key(date) === key(today)) return "Hoje";
    if (key(date) === key(yesterday)) return "Ontem";
    return date.toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "2-digit",
      month: "long",
    });
  }
  const when = (value) =>
    at(value).toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  function card(item,sales,scope) {
    const meta = TYPE_META[item.type] || TYPE_META.system,
      value =
        item.value !== null && item.value !== undefined
          ? `<strong class="activity-value ${Number(item.value) < 0 ? "negative" : ""}">${money(item.value)}</strong>`
          : "";
    const id=item.resourceId,sale=sales?.get(id),batch=item.type==='sale'&&(item.saleBatchId||batchId(sale?.saleBatchId));
    const receiptState=receiptSelection.active&&receiptSelection.states.get(id);
    const receiptLabel={prepared:'Na Central de Mensagens',opened:'WhatsApp aberto',sent_confirmed:'Envio confirmado pelo operador'}[receiptState];
    const selectable=receiptSelection.active&&item.type==='sale'&&item.status!=='Cancelada'&&!receiptState&&receipts()?.eligible(sale,scope);
    const detail=`<button class="activity-card tone-${meta.tone}" type="button" data-activity-id="${esc(item.id)}"><span class="activity-icon">${icon(meta.icon)}</span><span class="activity-copy"><em>${esc(meta.label)}</em><b>${esc(item.title)}</b><small>${esc(item.subtitle || "")}</small>${batch?`<small>${esc(batchLabel(batch))}</small>`:''}${receiptLabel?`<small>${receiptLabel}</small>`:''}</span><span class="activity-end"><time>${when(item.date)}</time>${value}<i class="activity-status ${esc(item.statusTone || "info")}">${esc(item.status || "")}</i></span>${icon("chevron-right")}</button>`;
    return selectable?`<div class="activity-receipt-select"><label><input type="checkbox" data-history-pick-receipt="${esc(id)}" aria-label="${esc('Selecionar comprovante de '+item.title)}" ${receiptSelection.ids.has(id)?'checked':''} ${receiptSelection.busy?'disabled':''}></label>${detail}</div>`:detail;
  }
  function groups(list,sales,scope) {
    const map = new Map();
    list.forEach((item) => {
      const label = dayLabel(item.date);
      if (!map.has(label)) map.set(label, []);
      map.get(label).push(item);
    });
    return [...map]
      .map(
        ([label, items]) =>
          `<section class="activity-day"><h2>${esc(label)}</h2><div>${items.map(item=>card(item,sales,scope)).join("")}</div></section>`,
      )
      .join("");
  }
  const activeFilterCount = () =>
    Object.entries(state.filters).reduce(
      (sum, [key, value]) =>
        sum +
        (key === "types"
          ? value.length
          : Number(value !== "" && value !== "todos")),
      0,
    );
  function render() {
    const hash = consignmentView() ? location.hash : '';
    if (hash !== consignmentHistoryHash) {
      consignmentHistoryHash = hash;
      state.page = 1;
      state.quick = 'todos';
      state.query = '';
      state.filters = { start:"", end:"", min:"", max:"", status:"todos", types:[] };
    }
    const scope=receipts()?.scope(),key=receiptScopeKey(scope);
    if (key!==receiptSelection.key)resetReceiptSelection(key);
    const sales=scope&&receiptSelection.active?new Map(((window.DB?.readForView?.()||window.DB?.carregar?.())?.vendas||[]).map(sale=>[sale.id,sale])):null;
    const receiptTools=scope&&!hash?`<div class="activity-receipt-tools actions">${receiptSelection.active?
      `<button class="btn btn-light" type="button" data-history-toggle-receipts ${receiptSelection.busy?'disabled':''}>Sair da seleção</button><button class="btn btn-primary" type="button" data-history-queue-receipts ${receiptSelection.busy||!receiptSelection.ids.size?'disabled':''}>Preparar ${receiptSelection.ids.size} comprovante(s)</button>`:
      `<button class="btn btn-light" type="button" data-history-toggle-receipts>${icon('receipt-text')} Selecionar comprovantes</button>`}</div>`:'';
    const list = filtered(),
      shown = list.slice(0, state.page * PAGE_SIZE),
      count = activeFilterCount();
    return `<section class="activity-page" data-activity-root><header class="activity-heading"><h1>Histórico</h1>${window.OperationalReadPolicy?.restricted?.()?'<button class="btn btn-light" type="button" data-operational-case-open>Atendimento de venda</button>':''}<p>${consignmentView() ? 'Consignados · <a href="#/historico">Ver todo o histórico</a>' : 'Acompanhe vendas, ajustes e ações do sistema.'}</p></header><div class="activity-search-row"><label>${icon("search")}<input id="activity-search" value="${esc(state.query)}" placeholder="Buscar ação, cliente, produto..." autocomplete="off">${state.query ? `<button type="button" data-history-clear aria-label="Limpar busca">${icon("x")}</button>` : ""}</label><button type="button" data-history-filters>${icon("sliders-horizontal")}<span>Filtrar</span>${count ? `<b>${count}</b>` : ""}</button></div><div class="activity-chips">${[
      ["todos", "Todos"],
      ["sale", "Vendas"],
      ["payment", "Pagamentos"],
      ["balance", "Ajustes"],
      ["stock", "Estoque"],
      ["campaign", "Campanhas"],
      ["renewal", "Renovações"],
      ["order", "Pedidos"],
      ...(window.Consignments?.owner() ? [["consignment_delivery","Consignação"],["consignment_replenishment","Reposição"],
        ["consignment_conference","Conferência"],["consignment_settlement","Acerto"]] : []),
    ]
      .filter(([key]) => !consignmentView() || key === 'todos' || key.startsWith('consignment_'))
      .map(
        ([key, label]) =>
          `<button type="button" class="${state.quick === key ? "active" : ""}" data-history-quick="${key}">${label}</button>`,
      )
      .join(
        "",
      )}</div>${receiptTools}<div class="activity-sort"><span>${list.length} ${list.length === 1 ? "ação" : "ações"}</span><label>Ordenar por <select id="activity-sort"><option value="recentes" ${state.sort === "recentes" ? "selected" : ""}>Mais recentes</option><option value="antigos" ${state.sort === "antigos" ? "selected" : ""}>Mais antigos</option></select></label></div><div class="activity-list">${shown.length ? groups(shown,sales,scope) : `<div class="activity-empty">${icon("history")}<h2>Nenhuma atividade encontrada</h2><p>Tente mudar a busca ou os filtros. O histórico só mostra registros reais já sincronizados.</p></div>`}</div>${shown.length < list.length || (!consignmentView() && cloudHasMore) || window.Consignments?.hasMoreHistory() ? `<button class="activity-load-more" type="button" data-history-more ${cloudLoading ? "disabled" : ""}>${cloudLoading ? "Carregando…" : `Carregar mais ${shown.length < list.length ? `${Math.min(PAGE_SIZE, list.length - shown.length)} ações` : "ações"}`}</button>` : ""}</section>`;
  }
  function closeCloudSubscription() {
    clearSaleStatuses();
    stopCloudSubscription?.();
    stopCloudSubscription = null;
    cloudBusinessId = "";
    cloudEvents = [];
    cloudHasMore = false;
    cloudLoading = false;
  }
  function mergeCloudEvents(items) {
    const seen = new Set(),
      operations = new Set();
    cloudEvents = [...(items || []), ...cloudEvents].filter((item) => {
      const id = String(item.eventId || item.id || ""),
        operation = item.operationId
          ? `${item.type}:${item.operationId}`
          : "";
      if (!id || seen.has(id) || (operation && operations.has(operation)))
        return false;
      seen.add(id);
      if (operation) operations.add(operation);
      return true;
    });
  }
  function ensureCloudSubscription() {
    const scopeKey=historyScopeKey();
    const businessId = String(
      window.BusinessContext?.get?.().businessId ||
        window.FirebaseSession?.profile?.businessId ||
        "",
    );
    if (
      !businessId ||
      typeof window.SyncFirebase?.subscribeRecentActivityEvents !== "function"
    )
      return;
    if (stopCloudSubscription && cloudBusinessId === scopeKey) return;
    closeCloudSubscription();
    cloudBusinessId = scopeKey;
    stopCloudSubscription = window.SyncFirebase.subscribeRecentActivityEvents(
      (items, _metadata, page) => {
        if (cloudBusinessId !== scopeKey || historyScopeKey()!==scopeKey) return;
        mergeCloudEvents(items);
        cloudHasMore = Boolean(page?.hasMore);
        rerender();
      },
      (error) => {
        if(cloudBusinessId!==scopeKey||historyScopeKey()!==scopeKey)return;
        console.warn("[Activity history listener]", {
          code: error?.code || "unknown",
        });
        cloudHasMore = false;
        rerender();
      },
      100,
    );
  }
  function rerender() {
    const root = $("[data-activity-root]");
    if (!root) return;
    root.outerHTML = render();
    bind();
    window.lucide?.createIcons();
  }
  function openFilters() {
    const root = $("#modal"),
      f = state.filters;
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal activity-filter-modal" role="dialog" aria-modal="true"><header class="modal-head"><div><h3>Filtros avançados</h3><small>Combine período, tipo, status e valor.</small></div><button class="icon-btn mobile-icon-button" data-activity-close aria-label="Fechar">${icon("x")}</button></header><form id="activity-filter-form"><div class="modal-body"><fieldset><legend>Período</legend><div class="activity-filter-grid"><label>De<input type="date" name="start" value="${esc(f.start)}"></label><label>Até<input type="date" name="end" value="${esc(f.end)}"></label></div></fieldset><fieldset><legend>Tipos de atividade</legend><div class="activity-check-grid">${Object.entries(
      Object.fromEntries(Object.entries(TYPE_META).filter(([kind]) => consignmentView() ? kind.startsWith('consignment_') : !kind.startsWith('consignment_') || window.Consignments?.owner())),
    )
      .filter(([key]) => key !== "system")
      .map(
        ([key, meta]) =>
          `<label class="mobile-check"><input type="checkbox" name="types" value="${key}" ${f.types.includes(key) ? "checked" : ""}><span>${icon(meta.icon)}</span>${esc(meta.label)}</label>`,
      )
      .join(
        "",
      )}</div></fieldset><fieldset><legend>Status</legend><select name="status"><option value="todos">Todos os status</option><option value="success" ${f.status === "success" ? "selected" : ""}>Concluídos</option><option value="warning" ${f.status === "warning" ? "selected" : ""}>Pendentes</option><option value="danger" ${f.status === "danger" ? "selected" : ""}>Cancelados ou encerrados</option><option value="info" ${f.status === "info" ? "selected" : ""}>Em andamento</option></select></fieldset><fieldset><legend>Faixa de valor</legend><div class="activity-filter-grid"><label>Mínimo<input type="number" inputmode="decimal" min="0" step="0.01" name="min" value="${esc(f.min)}" placeholder="R$ 0,00"></label><label>Máximo<input type="number" inputmode="decimal" min="0" step="0.01" name="max" value="${esc(f.max)}" placeholder="Sem limite"></label></div></fieldset></div><footer class="modal-foot"><button class="btn btn-light mobile-button" type="button" data-activity-clear>Limpar</button><button class="btn btn-primary mobile-button primary">Aplicar filtros</button></footer></form></section></div>`;
    $$("[data-activity-close]", root).forEach(
      (button) => (button.onclick = () => (root.innerHTML = "")),
    );
    $("[data-activity-clear]", root).onclick = () => {
      state.filters = {
        start: "",
        end: "",
        min: "",
        max: "",
        status: "todos",
        types: [],
      };
      root.innerHTML = "";
      state.page = 1;
      rerender();
    };
    $("#activity-filter-form", root).onsubmit = (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      state.filters = {
        start: data.get("start") || "",
        end: data.get("end") || "",
        min: data.get("min") || "",
        max: data.get("max") || "",
        status: data.get("status") || "todos",
        types: data.getAll("types"),
      };
      root.innerHTML = "";
      state.page = 1;
      rerender();
    };
    window.lucide?.createIcons();
  }
  function saleDetail(item, db) {
    if (item.status === "Cancelada")
      return `<div class="activity-detail-empty">${icon("circle-alert")}<p>Esta venda foi cancelada. O registro permanece no histórico para consulta.</p></div>`;
    let sale = db.vendas?.find(
      (entry) => String(entry.id) === String(item.resourceId),
    );
    if (sale && saleCancelled(sale))
      return `<div class="activity-detail-empty">${icon("circle-alert")}<p>Esta venda foi cancelada. O registro permanece no histórico para consulta.</p></div>`;
    if (!sale)
      return `<div class="activity-detail-empty">${icon("circle-alert")}<p>Esta venda foi cancelada ou não está mais disponível. O evento permanece no histórico.</p></div>`;
    if (
      sale.formaPagamento === "cartao_presencial" ||
      sale.paymentMetadata?.channel === "card_present"
    ) {
      const metadata = sale.paymentMetadata || {};
      const provider =
        {
          cielo: "Cielo",
          mercado_pago: "Mercado Pago",
          pagbank: "PagBank",
          simulator: "Simulador VECONI",
          mock: "Terminal de teste VECONI — SIMULADOR",
        }[metadata.provider] || "Maquininha";
      const method =
        (metadata.method || metadata.paymentMethod) === "debit"
          ? "Débito"
          : "Crédito";
      const installments = Number(metadata.installments || 1);
      sale = {
        ...sale,
        formaPagamento: `Cartão presencial · ${provider}${metadata.terminalNickname ? ` · ${metadata.terminalNickname}` : ""} · ${method}${installments > 1 ? ` ${installments}x` : ""}`,
      };
    }
    const statusConfirmed = !window.FirebaseSession?.user?.uid || !window.BusinessContext?.get?.().businessId ||
        currentSaleStatuses().records.get(String(sale.id))?.state === "confirmed",
      canUndo = statusConfirmed && window.TeamAccess?.has?.('sales.cancel') === true &&
        window.Vendas?.ultima?.()?.id === sale.id &&
        window.Vendas?.podeDesfazer?.(),
      canCancel = statusConfirmed && window.TeamAccess?.has?.('sales.cancel') === true,
      items = sale.itens || [];
    return `<section class="activity-sale-summary"><div><span>${sale.serviceBeneficiaryName?'Responsável pelo pagamento':'Cliente'}</span><b>${esc(sale.clienteNome || "Venda avulsa")}</b></div>${sale.serviceBeneficiaryName?'<div><span>Cliente atendido</span><b>'+esc(sale.serviceBeneficiaryName)+'</b></div>':''}<div><span>Pagamento</span><b>${esc(sale.formaPagamento || sale.status || "Não informado")}</b></div><div><span>Data</span><b>${at(sale.data).toLocaleString("pt-BR")}</b></div></section><ul class="activity-sale-items">${items.map((entry) => `<li><span>${Number(entry.quantidade || 0)}× ${esc(entry.nome || entry.produtoNome || "Produto")}${window.FlexibleServiceUI?.summary(entry)||""}${window.FlexibleServiceUI?.privateSummary(entry)||""}${entry.variantName ? ` <small>${esc(entry.variantName)}</small>` : ""}</span><b>${money((sale.monetaryPolicy === "line-discounts-cent-v2" && Number.isFinite(entry.subtotalFinal)) ? entry.subtotalFinal : Number(entry.precoFinalUnitario ?? entry.precoUnitario ?? 0) * Number(entry.quantidade || 0))}</b></li>`).join("")}</ul>${sale.descontoTotal ? `<p class="activity-detail-line"><span>Desconto</span><b>− ${money(sale.descontoTotal)}</b></p>` : ""}<p class="activity-detail-total"><span>Total</span><b>${money(sale.valorFinal ?? sale.valorTotal)}</b></p>${sale.observacao ? `<p class="activity-detail-note"><b>Observação</b><br>${esc(sale.observacao)}</p>` : ""}
      ${window.BusinessContext?.get?.().role==='owner'?`<button class="btn btn-light" type="button" data-authorize-sale-task="${esc(sale.id)}">Autorizar atendimento pontual</button>`:''}<div class="activity-detail-actions"><button class="btn btn-primary mobile-button primary" type="button" data-history-receipt="${esc(sale.id)}">${icon("receipt-text")} Ver ou reenviar recibo</button><button class="btn btn-light mobile-button danger" type="button" data-history-cancel-sale="${esc(sale.id)}" ${canCancel ? "" : "disabled"}>${icon("ban")} Cancelar venda</button></div>
      <small class="activity-cancel-note">${!statusConfirmed ? "Cancelamento indisponível até confirmar o estado desta venda. Feche e abra o detalhe após reconectar para consultar novamente." : !window.TeamAccess?.has?.('sales.cancel') ? "Seu perfil não tem permissão para cancelar vendas." : "Cancelar venda não tem limite de 5 minutos: exige conexão, motivo e conferência das dependências. Reembolso não é automático."}</small>
      <button class="btn btn-light mobile-button" type="button" data-history-undo-sale="${esc(sale.id)}" ${canUndo ? "" : "disabled"}>${icon("undo-2")} Desfazer (atalho de 5 minutos)</button><small class="activity-cancel-note">O atalho rápido continua restrito à venda mais recente. Para vendas antigas, use Cancelar venda.</small>`;
  }
  function genericDetail(item) {
    const rows = Object.entries(item.raw || {})
      .filter(
        ([key, value]) =>
          ["string", "number"].includes(typeof value) &&
          !["id", "operationId", "businessId"].includes(key),
      )
      .slice(0, 10);
    return `<dl class="activity-detail-fields">${rows.map(([key, value]) => `<div><dt>${esc(key.replaceAll("_", " "))}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl><button class="btn btn-primary mobile-button primary" type="button" data-history-resource="${esc(item.resource || "")}" data-history-resource-id="${esc(item.resourceId || "")}">${icon("arrow-up-right")} Abrir ${esc(TYPE_META[item.type]?.label?.toLowerCase() || "recurso")}</button>`;
  }
  function paymentDetail(item){
    return `<p class="activity-detail-total"><span>Valor registrado</span><b>${money(item.value)}</b></p><p>${esc(item.status)}</p><p class="muted">Consulte o recibo para conferir a aplicação e o saldo atual na nuvem. Esta ação não registra outro pagamento.</p><button class="btn btn-primary mobile-button primary" type="button" data-history-payment-receipt ${window.ReceiptMessages?.canUse()?'':'disabled'}>Ver recebimento</button>`;
  }
  function openDetail(id, provided = null) {
    const item = provided || events().find((entry) => entry.id === id);
    if (!item) return;
    const meta = TYPE_META[item.type] || TYPE_META.system,
      db = (window.DB?.readForView?.()||window.DB?.carregar?.()) || {},
      root = $("#modal");
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal activity-detail-modal" role="dialog" aria-modal="true"><header class="modal-head"><div class="activity-detail-title tone-${meta.tone}"><span>${icon(meta.icon)}</span><div><small>${esc(meta.label)} · ${at(item.date).toLocaleString("pt-BR")}</small><h3>${esc(item.title)}</h3></div></div><button class="icon-btn mobile-icon-button" data-activity-close aria-label="Fechar">${icon("x")}</button></header><div class="modal-body">${item.type === "sale" ? saleDetail(item, db) : item.type==='payment'?paymentDetail(item):genericDetail(item)}</div></section></div>`;
    root.querySelector("[data-activity-close]").onclick = () =>
      (root.innerHTML = "");
    root.querySelector('[data-history-payment-receipt]')?.addEventListener('click',()=>{try{window.ReceiptMessageUI.openExisting(item.paymentId,item.clientId,{operationId:item.operationId,onClose:()=>openDetail(id)});}catch(error){Utils.toast(error.message,true);}});
    root.querySelector('[data-authorize-sale-task]')?.addEventListener('click',()=>window.OperationalReadPolicy.authorize(db.vendas.find(s=>s.id===root.querySelector('[data-authorize-sale-task]').dataset.authorizeSaleTask)).catch(e=>Utils.toast(e.message,true)));
    const exchangeSaleId=root.querySelector('[data-history-receipt]')?.dataset.historyReceipt;
    const batch=item.type==='sale'&&item.saleBatchId;
    if(batch){
      const action=document.createElement('button');
      action.type='button';
      action.className='btn btn-light';
      action.textContent='Ver vendas do '+batchLabel(batch).toLowerCase();
      action.onclick=()=>{
        state.query=batch;
        state.quick='sale';
        state.page=1;
        state.filters={start:'',end:'',min:'',max:'',status:'todos',types:[]};
        root.innerHTML='';
        rerender();
      };
      root.querySelector('.modal-body')?.prepend(action);
    }
    const creditSale=db.vendas?.find(s=>s.id===exchangeSaleId&&s.source==='exchange_credit_checkout');
    if(creditSale)root.querySelector('.activity-detail-total')?.insertAdjacentHTML('afterend',`<section class="exchange-credit-card"><b>Pagamento com crédito de troca</b><p>Crédito utilizado: ${money(Number(creditSale.exchangeCreditUsedCents||0)/100)}</p><p>Complemento recebido: ${money(Number(creditSale.cashReceivedCents||0)/100)}</p><small>Crédito separado do Fiado e do novo recebimento.</small></section>`);
    if(exchangeSaleId)window.SaleExchanges?.attach(root,db.vendas?.find(s=>s.id===exchangeSaleId));
    root
      .querySelector("[data-history-receipt]")
      ?.addEventListener("click", (event) => {
        const sale = db.vendas?.find(
            (entry) => entry.id === event.currentTarget.dataset.historyReceipt,
          ),
          client = db.clientes?.find(
            (entry) => entry.id === (sale?.clienteId || sale?.clientId),
          );
        if (sale) window.Recibos?.mostrar?.(sale, client);
      });
    root
      .querySelector("[data-history-undo-sale]")
      ?.addEventListener("click", (event) =>
        window.requestSafeSaleUndo?.(
          event.currentTarget.dataset.historyUndoSale,
        ),
      );
    root.querySelector('[data-history-cancel-sale]')?.addEventListener('click', event => {
      window.SaleCancellation?.open(event.currentTarget.dataset.historyCancelSale).catch(error => window.Utils?.toast?.(error.message, true));
    });
    root
      .querySelector("[data-history-resource]")
      ?.addEventListener("click", (event) => {
        if (event.currentTarget.dataset.historyResource === 'consignments') {
          root.innerHTML = "";
          window.Consignments?.openRecord(item.raw.spaceId,item.resourceId);
          return;
        }
        const route = {
          client: "clientes",
          product: "produtos",
          campaign: "campanhas",
          order: "pedidos",
          renewal: "clientes",
        }[event.currentTarget.dataset.historyResource];
        root.innerHTML = "";
        if (route) window.Router?.ir?.(route);
      });
    window.lucide?.createIcons();
  }
  function bind() {
    const root = $("[data-activity-root]");
    if (!root) return;
    ensureCloudSubscription();
    readSaleStatuses();
    window.Consignments?.historyPage().then(changed => { if (changed && root.isConnected) rerender(); });
    let timer;
    $('[data-history-toggle-receipts]',root)?.addEventListener('click',async()=>{
      const scope=receipts()?.scope(),key=receiptScopeKey(scope);
      if(!key||receiptSelection.busy)return;
      if(receiptSelection.active){resetReceiptSelection(key);rerender();return;}
      receiptSelection.active=true;
      state.quick='sale';
      state.page=1;
      rerender();
      try{
        const rows=await receipts().list();
        if(receiptSelection.active&&key===receiptScopeKey(receipts().scope())){
          receiptSelection.states=new Map(rows.map(row=>[row.saleId,row.status]));
          for(const id of receiptSelection.states.keys())receiptSelection.ids.delete(id);
          rerender();
        }
      }catch(error){if(key===receiptScopeKey(receipts().scope()))window.Utils?.toast?.(error.message,true);}
    });
    const queueButton=$('[data-history-queue-receipts]',root);
    $$('[data-history-pick-receipt]',root).forEach(box=>box.addEventListener('change',()=>{
      const id=box.dataset.historyPickReceipt;
      if(box.checked&&receiptSelection.ids.size>=receipts().limit){
        box.checked=false;
        return window.Utils?.toast?.('Selecione até '+receipts().limit+' vendas por vez.',true);
      }
      if(box.checked)receiptSelection.ids.add(id);
      else receiptSelection.ids.delete(id);
      queueButton.disabled=!receiptSelection.ids.size;
      queueButton.textContent='Preparar '+receiptSelection.ids.size+' comprovante(s)';
    }));
    queueButton?.addEventListener('click',async()=>{
      const key=receiptScopeKey(receipts()?.scope());
      if(!key||receiptSelection.busy||!receiptSelection.ids.size)return;
      receiptSelection.busy=true;
      rerender();
      try{
        const result=await receipts().queue(receiptSelection.ids);
        if(key!==receiptScopeKey(receipts().scope())||!$('[data-activity-root]'))return;
        resetReceiptSelection(key);
        if(result.existing)window.Utils?.toast?.('Os comprovantes já preparados foram mantidos na Central.');
        await window.MobileMessages?.openCenter?.({section:'sale-receipts',returnRoute:'historico'});
      }catch(error){
        if(key===receiptScopeKey(receipts().scope()))window.Utils?.toast?.(error.message,true);
      }finally{if(key===receiptSelection.key){receiptSelection.busy=false;rerender();}}
    });
    $("#activity-search", root)?.addEventListener("input", (event) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.query = event.target.value;
        state.page = 1;
        rerender();
      }, 180);
    });
    $("[data-history-clear]", root)?.addEventListener("click", () => {
      state.query = "";
      state.page = 1;
      rerender();
    });
    $("[data-history-filters]", root)?.addEventListener("click", openFilters);
    $$("[data-history-quick]", root).forEach(
      (button) =>
        (button.onclick = () => {
          state.quick = button.dataset.historyQuick;
          state.page = 1;
          rerender();
        }),
    );
    $("#activity-sort", root)?.addEventListener("change", (event) => {
      state.sort = event.target.value;
      state.page = 1;
      rerender();
    });
    $("[data-history-more]", root)?.addEventListener("click", async () => {
      const loaded = filtered(),
        visible = state.page * PAGE_SIZE;
      if (visible < loaded.length) {
        state.page++;
        rerender();
        return;
      }
      if (window.Consignments?.hasMoreHistory()) {
        await window.Consignments.historyPage({more:true});
        state.page++;
        rerender();
        return;
      }
      if (!cloudHasMore || cloudLoading || !stopCloudSubscription?.loadMore)
        return;
      cloudLoading = true;
      rerender();
      try {
        const page = await stopCloudSubscription.loadMore(50);
        mergeCloudEvents(page.items);
        cloudHasMore = Boolean(page.hasMore);
        state.page++;
      } catch (error) {
        console.warn("[Activity history pagination]", {
          code: error?.code || "unknown",
        });
      } finally {
        cloudLoading = false;
        rerender();
      }
    });
    $$("[data-activity-id]", root).forEach(
      (button) =>
        (button.onclick = () => openDetail(button.dataset.activityId)),
    );
  }
  window.addEventListener?.("hashchange", () =>
    setTimeout(() => {
      if (!$("[data-activity-root]")) closeCloudSubscription();
    }),
  );
  window.addEventListener?.("business-context-changed", (event) => {
    if (!event.detail?.businessId || cloudBusinessId && cloudBusinessId!==historyScopeKey()) closeCloudSubscription();
  });
  window.addEventListener?.('firebase-session-cleared',closeCloudSubscription);
  window.addEventListener?.("cloud-data-updated", (event) => {
    if (event.detail?.collection === "payments") { rerender(); return; }
    if (["sales", "userProfile", "businessProfile"].includes(event.detail?.collection)) {
      clearSaleStatuses();
      rerender();
    }
  });
  window.addEventListener?.("online", () => {
    clearSaleStatuses();
    rerender();
  });
  for (const name of ["veconi-spaces-ready", "veconi-space-context-changed", "veconi-space-data-changed"])
    window.addEventListener?.(name, () => {
      clearSaleStatuses();
      rerender();
    });
  function openOperationalSale(sale) {
    if(!sale||!window.OperationalReadPolicy?.grantFor?.(sale.id,'consult'))return;
    currentSaleStatuses().records.set(String(sale.id),{state:'confirmed',status:sale.status,record:sale});
    openDetail('operational:'+sale.id,saleEvent(sale));
    const root=$('#modal');root.dataset.operationalSale=sale.id;
    const check=()=>{if(root.dataset.operationalSale!==sale.id||!root.querySelector('.activity-detail-modal'))return;if(!window.OperationalReadPolicy?.grantFor?.(sale.id,'consult')){root.innerHTML='';delete root.dataset.operationalSale;window.Utils?.toast?.('A autorização de atendimento expirou. Solicite nova autorização ao proprietário.');return;}setTimeout(check,1000);};setTimeout(check,1000);
  }
  window.ActivityCenter = { render, bind, events, state, openOperationalSale };
})();
