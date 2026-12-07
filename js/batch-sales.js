window.BatchSales = (() => {
  "use strict";
  const MAX_CLIENTS = 20;
  const payments = new Set(["pix", "dinheiro", "cartao", "fiado", "crediario"]);
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const copy = value => structuredClone(value);
  const busyKeys = new Set();
  const stale = () => Error("O lote mudou em outra janela. Reabra a tela para conferir o rascunho.");

  function capture() {
    const businessId = DB.getBusinessId();
    const generation = DB.getWorkspaceGeneration();
    const userId = window.FirebaseSession?.user?.uid;
    const principal = DB.getPrincipal();
    const spaceId = SpaceContext.requireSalesSpace();
    const session = TeamAccess.captureSession();
    TeamAccess.assertSession(session);
    if (!businessId || !userId || !principal || !TeamAccess.has("sales.create"))
      throw Error("Sua sessão precisa estar autorizada para registrar vendas neste espaço.");
    const key = "sale-batch:" + JSON.stringify([businessId, generation, userId, spaceId]);
    return { businessId, generation, principal, spaceId, session, view: SpaceContext.viewScope(), key };
  }

  function assertScope(scope) {
    TeamAccess.assertSession(scope.session);
    if (DB.getBusinessId() !== scope.businessId || DB.getWorkspaceGeneration() !== scope.generation ||
        DB.getPrincipal() !== scope.principal || SpaceContext.requireSalesSpace() !== scope.spaceId ||
        SpaceContext.viewScope() !== scope.view || !TeamAccess.has("sales.create"))
      throw Error("A empresa, o espaço ou o acesso mudou. Reabra o lote antes de continuar.");
  }

  const blank = () => ({ id: Utils.uuid(), revision: 0, defaultPayment: "fiado", rows: [] });
  async function write(scope, expected, next) {
    assertScope(scope);
    const draft = { ...copy(next), revision: (expected?.revision || 0) + 1 };
    return DB.localRecords.transaction("readwrite", (store, done, fail) => {
      const read = store.get(scope.key);
      read.onsuccess = () => {
        try {
          assertScope(scope);
          const previous = read.result?.draft;
          if (previous?.id !== expected?.id || previous?.revision !== expected?.revision) throw stale();
          store.put({ key: scope.key, scope: scope.key, draft });
          done(draft);
        } catch (error) { fail(error); }
      };
    });
  }

  async function current(scope) {
    const record = await DB.localRecords.read(scope.key);
    assertScope(scope);
    return record?.draft || write(scope, null, blank());
  }

  function cleanDraft(incoming, previous) {
    if (!payments.has(incoming.defaultPayment) || !Array.isArray(incoming.rows) ||
        incoming.rows.length > MAX_CLIENTS) throw Error("Confira a forma de pagamento e o limite de 20 clientes.");
    const saved = new Map(previous.rows.map(row => [row.clientId, row]));
    const seen = new Set();
    const rows = incoming.rows.map(row => {
      if (!row.clientId || seen.has(row.clientId)) throw Error("Selecione cada cliente apenas uma vez.");
      seen.add(row.clientId);
      if (saved.get(row.clientId)?.operationId) return saved.get(row.clientId);
      if (!Array.isArray(row.items) || row.items.length > 200) throw Error("Confira os produtos deste cliente.");
      return {
        clientId: row.clientId, payment: row.payment || "", discount: row.discount || null,
        items: row.items.map(item => ({ key: item.key, quantity: item.quantity, discount: item.discount || null })),
        ...(row.installmentTerms ? { installmentTerms: row.installmentTerms } : {}),
        ...(Array.isArray(row.campaignIds) ? { campaignIds: [...new Set(row.campaignIds)] } : {}),
      };
    });
    if (previous.rows.some(row => row.operationId && !seen.has(row.clientId)))
      throw Error("Uma venda iniciada precisa permanecer no histórico do lote.");
    return { ...previous, defaultPayment: incoming.defaultPayment, rows };
  }

  async function save(draft) {
    const scope = capture();
    if (busyKeys.has(scope.key)) throw Error("Aguarde o registro das vendas antes de editar.");
    const previous = await current(scope);
    if (previous.id !== draft.id || previous.revision !== draft.revision) throw stale();
    return write(scope, previous, cleanDraft(draft, previous));
  }

  function active(record) {
    return record.active !== false && record.ativo !== false && !record.deletedAt && !record.archivedAt;
  }

  function inventory(scope, keys) {
    const { produtos = [], variacoesProdutos = [] } = DB.readForView();
    const productIds = keys && new Set([...keys].map(key => String(key).split("/")[0]));
    const variants = new Map();
    for (const variant of variacoesProdutos) {
      if (!active(variant)) continue;
      if (!variants.has(variant.parentProductId)) variants.set(variant.parentProductId, []);
      variants.get(variant.parentProductId).push(variant);
    }
    const result = [];
    for (const product of produtos) {
      if (productIds && !productIds.has(encodeURIComponent(product.id))) continue;
      if (!active(product) || (product.businessId && product.businessId !== scope.businessId) ||
          product.itemKind === "service" || product.productType === "recurring" ||
          !SpaceEngine.productAllowsSpace(product, scope.spaceId)) continue;
      const options = variants.get(product.id);
      for (const variant of options || (product.hasVariations ? [] : [null])) {
        if (variant?.businessId && variant.businessId !== scope.businessId) continue;
        const key = encodeURIComponent(product.id) + (variant ? "/" + encodeURIComponent(variant.id) : "");
        if (keys && !keys.has(key)) continue;
        const stock = Number(variant?.stock ?? product.estoqueAtual ?? 0) -
          Number((variant || product).onlineReservedStock || 0);
        const allowNegative = Boolean(variant?.allowNegativeStock || !window.productControlsStock(product));
        const photo = window.getProductDisplayImage?.(product, variant);
        result.push({
          key, productId: product.id, variantId: variant?.id || null, name: product.nome,
          variantName: variant?.displayName || variant?.nome || "", category: product.categoria || "",
          price: Number(variant?.price ?? product.preco), cost: Number(variant?.cost ?? product.custo ?? 0),
          image: photo?.url || "", imagePresentation: photo?.presentation,
          stock, allowNegative, code: [variant?.sku, variant?.barcode, product.codigo, product.barcode].filter(Boolean).join(" "),
        });
      }
    }
    return result;
  }

  function catalog(scope, keys) {
    return {
      clients: Checkout.availableCustomers().map(client => ({
        id: client.id, name: client.nome, phone: client.telefone || "",
        groups: (Array.isArray(client.etiquetas) ? client.etiquetas : [])
          .filter(tag => typeof tag === "string" && tag.trim()).map(tag => tag.trim()),
      })),
      products: inventory(scope, keys),
      ...Checkout.batchCapabilities(),
      canInstallment: !window.AdiFestaBuild?.installmentCreationPaused && !window.OperationalReadPolicy?.restricted?.(),
    };
  }

  function intent(value, general = false) {
    if (!value) return null;
    const number = String(value.value ?? "").trim().replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(number) ||
        !["amount", "percent", ...(general ? ["total"] : [])].includes(value.type))
      throw Error("Informe um desconto válido com até duas casas decimais.");
    const [whole, decimals = ""] = number.split(".");
    const scaled = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
    if (!Number.isSafeInteger(scaled)) throw Error("Desconto fora do limite.");
    return scaled || value.type === "total" ? { type: value.type, value: scaled } : null;
  }

  function quote(row, payment, products, data) {
    if (!payments.has(payment) || (payment === "crediario" && !data.canInstallment))
      throw Error("Pagamento indisponível neste espaço.");
    if (!row.items.length) throw Error("Inclua pelo menos um produto.");
    const seen = new Set();
    const lines = row.items.map(item => {
      const product = products.get(item.key);
      if (!product || seen.has(item.key)) throw Error("Confira o produto ou a variante no catálogo deste espaço.");
      seen.add(item.key);
      const quantidade = Number(item.quantity);
      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 1000000)
        throw Error("Confira a quantidade de cada produto.");
      const discount = intent(item.discount);
      if (discount && !data.canItemDiscount) throw Error("O desconto por produto ainda não está autorizado.");
      return {
        produtoId: product.productId, variantId: product.variantId,
        nome: [product.name, product.variantName].filter(Boolean).join(" — "),
        quantidade, precoOriginal: product.price, precoFinalUnitario: product.price, custoUnitario: product.cost,
        ...(discount ? { descontoItem: discount } : {}),
      };
    });
    const status = ["fiado", "crediario"].includes(payment) ? "fiado" : "pago";
    const general = intent(row.discount, true);
    if (general && !data.canDiscount) throw Error("Seu acesso não permite conceder desconto nesta venda.");
    const itemDiscount = lines.some(line => line.descontoItem);
    const adjustment = general || itemDiscount ? SaleMoney.allocateDiscounts(lines, general) : null;
    const campaignOptions = { status, selectedCampaignIds: !adjustment ? row.campaignIds || [] : [] };
    const selected = adjustment ? [] : window.Campanhas?.resumoCarrinho?.(lines, row.clientId, campaignOptions.selectedCampaignIds, status) || [];
    const campaigns = selected.filter(entry => entry.benefit && entry.requiresSelection);
    const campaignLines = adjustment || !campaigns.length ? lines :
      window.Campanhas?.aplicarBeneficios?.(lines, row.clientId, campaignOptions) || lines;
    const generalLines = general && !itemDiscount ? lines.map((line, index) => ({
      ...line, precoFinalUnitario: adjustment.lines[index].unit4 / 10000,
    })) : lines;
    const cents = itemDiscount ? adjustment.totalCents : SaleMoney.summarize(general ? generalLines : campaignLines).totalCents;
    if ((adjustment && cents !== adjustment.totalCents) || !cents)
      throw Error("Revise o desconto: o total precisa ser positivo e representável em centavos.");
    const total = cents / 100;
    const terms = payment === "crediario" ? row.installmentTerms : null;
    if (payment === "crediario") {
      if (!terms) throw Error("Configure as parcelas do crediário.");
      InstallmentPlan.create({ ...terms, total, saleDate: InstallmentPlan.today() });
    }
    const payload = {
      clienteId: row.clientId, status, formaPagamento: payment === "crediario" ? "fiado" : payment,
      itens: generalLines, ajusteManual: Boolean(adjustment), appliedCampaignIds: campaignOptions.selectedCampaignIds,
      ...(general ? { descontoTipo: { amount: "valor", percent: "percentual", total: "valor_final_manual" }[general.type] } : {}),
      ...(terms ? { installmentTerms: terms } : {}),
      ...(itemDiscount ? Checkout.batchDiscountSnapshot(adjustment, lines) : {}),
    };
    // Compare meaningful pricing and cost inputs again after asynchronous preflight.
    const fingerprint = JSON.stringify([payload, cents, campaignLines.map(line => [line.precoFinalUnitario, line.campaignDiscounts])]);
    return { payload, total, campaigns, fingerprint };
  }

  function plan(draft, data) {
    const products = new Map(data.products.map(item => [item.key, item]));
    const clients = new Set(data.clients.map(client => client.id));
    const counts = new Map();
    const rows = draft.rows.map(row => {
      if (row.operationId && row.status !== "retry") return { clientId: row.clientId, total: row.total || 0, locked: true };
      try {
        if (!clients.has(row.clientId)) throw Error("O cliente não está disponível neste espaço.");
        const pricing = quote(row, row.payment || draft.defaultPayment, products, data);
        if (row.operationId && pricing.fingerprint !== row.fingerprint)
          throw Error("Os dados da tentativa original mudaram. Confira esta operação antes de continuar.");
        for (const item of row.items) counts.set(item.key, (counts.get(item.key) || 0) + Number(item.quantity));
        return { clientId: row.clientId, ...pricing };
      } catch (error) { return { clientId: row.clientId, total: 0, error: error.message }; }
    });
    for (const row of draft.rows) {
      const pricing = rows.find(current => current.clientId === row.clientId);
      if (!pricing || pricing.error || pricing.locked) continue;
      const shortage = row.items.map(item => products.get(item.key)).find(item =>
        item && !item.allowNegative && (!Number.isFinite(item.stock) || item.stock < counts.get(item.key))
      );
      if (shortage) pricing.error = "Estoque insuficiente para a quantidade total de " + shortage.name + " neste lote.";
    }
    return rows;
  }

  function preview(draft, data) {
    const planned = plan(draft, data);
    const rows = planned.map(({ clientId, total, error, campaigns }) => ({ clientId, total, error, campaigns }));
    return { rows, proof: reviewProof(planned),
      total: rows.reduce((sum, row) => sum + Math.round(row.total * 100), 0) / 100 };
  }

  const reviewProof = rows => JSON.stringify(rows.map(row => [row.clientId, row.fingerprint, row.error || null]));

  function saleStatus(scope, draft, row) {
    const attempt = SyncFirebase.inspectCheckoutSaleAttempt({ ...row, spaceId: scope.spaceId });
    if (!attempt || attempt.sale.saleBatchId !== draft.id || attempt.sale.clienteId !== row.clientId)
      return { status: "review", persisted: false, message: "Não foi possível comprovar a venda original. Consulte a Sincronização antes de registrar outra." };
    const message = attempt.status === "confirmed" ? "Confirmada na nuvem." : attempt.status === "pending"
      ? "Gravada neste aparelho. Aguardando confirmação na nuvem."
      : "Gravada neste aparelho. A confirmação precisa de revisão na Sincronização.";
    return { status: attempt.status, persisted: true, message };
  }

  async function reconcile(scope, draft) {
    if (!draft.rows.some(row => row.operationId)) return draft;
    await DB.flush();
    assertScope(scope);
    const rows = [];
    for (const row of draft.rows) {
      if (!row.operationId || row.status === "confirmed") { rows.push(row); continue; }
      try {
        let result = saleStatus(scope, draft, row);
        if (row.fingerprint && ["starting", "review", "retry"].includes(row.status) &&
            result.status === "review" && !SyncFirebase.inspectCheckoutSaleAttempt({ ...row, spaceId: scope.spaceId }) &&
            navigator.onLine !== false) {
          const remote = await SyncFirebase.checkBatchSaleAttempt({ ...row, spaceId: scope.spaceId, batchId: draft.id });
          assertScope(scope);
          if (remote === "absent") result = { status: "retry", message: "Nenhuma gravação encontrada. Revise para retomar com o mesmo identificador." };
          else if (remote === "confirmed") result = { status: "confirmed", message: "Confirmada na nuvem." };
        }
        rows.push({ ...row, ...result });
      } catch (error) { rows.push({ ...row, status: "review", message: error.message }); }
    }
    if (rows.every((row, index) => row.status === draft.rows[index].status &&
        row.persisted === draft.rows[index].persisted && row.message === draft.rows[index].message))
      return draft;
    return write(scope, draft, { ...draft, rows });
  }

  async function exclusive(scope, task) {
    if (!navigator.locks?.request) throw Error("Este navegador não oferece a proteção necessária para registrar vendas em lote.");
    if (busyKeys.has(scope.key)) throw Error("O lote já está sendo processado.");
    busyKeys.add(scope.key);
    try {
      return await navigator.locks.request(scope.key, { ifAvailable: true }, lock => {
        if (!lock) throw Error("Este lote está aberto para processamento em outra janela.");
        return task();
      });
    } finally { busyKeys.delete(scope.key); }
  }

  async function open() {
    const scope = capture();
    const draft = await exclusive(scope, async () => reconcile(scope, await current(scope)));
    await Checkout.refreshBatchDiscountAvailability();
    assertScope(scope);
    return { draft, catalog: catalog(scope) };
  }

  async function newDraft() {
    const scope = capture();
    return exclusive(scope, async () => {
      const draft = await reconcile(scope, await current(scope));
      if (draft.rows.some(row => row.operationId && !row.persisted && ["review", "retry", "starting"].includes(row.status)))
        throw Error("Confira as vendas em revisão antes de iniciar outro lote.");
      return write(scope, draft, blank());
    });
  }

  async function commit(incoming, { onProgress, proof } = {}) {
    const scope = capture();
    const terminal = window.TerminalPayments;
    const payment = terminal?.getCurrent?.();
    if (Checkout.state().finishing || terminal?.updateSafetyBusy?.() ||
        payment && (payment.status === "approved" || terminal.ACTIVE_STATUSES?.has(payment.status)))
      throw Error("Conclua a operação de venda em andamento antes de registrar o lote.");
    return exclusive(scope, async () => {
      let draft = await current(scope);
      if (draft.id !== incoming.id || draft.revision !== incoming.revision) throw stale();
      const editing = cleanDraft(incoming, draft);
      // Keep the exact scope and prices reviewed before a potentially slow network check.
      const keys = new Set(editing.rows.flatMap(row => row.items.map(item => item.key)));
      const checked = catalog(scope, keys);
      const planned = plan(editing, checked);
      if (!proof || proof !== reviewProof(planned))
        throw Error("Os dados do lote mudaram desde a prévia. Reabra o lote e confira os valores novamente.");
      draft = await write(scope, draft, editing);
      const report = () => onProgress?.(copy(draft));
      const change = async (index, patch) => {
        draft = await write(scope, draft, { ...draft, rows: draft.rows.map((row, i) => i === index ? { ...row, ...patch } : row) });
        report();
      };
      if (window.OperationalReadPolicy?.restricted?.()) await window.OperationalReadPolicy.prepareSale();
      assertScope(scope);
      const repository = Repositories.saleRepository();
      for (let index = 0; index < planned.length; index++) {
        await pause();
        assertScope(scope);
        const row = draft.rows[index];
        const pricing = planned[index];
        if (row.operationId && row.status !== "retry") continue;
        if (pricing.error) {
          await change(index, { status: row.operationId ? "review" : "error", message: pricing.error });
          continue;
        }
        const payload = { ...pricing.payload, businessId: scope.businessId, spaceId: scope.spaceId,
          financialSpaceId: scope.spaceId, saleBatchId: draft.id };
        let warning;
        const assertPricing = () => {
          assertScope(scope);
          const actual = inventory(scope, new Set(row.items.map(item => item.key)));
          const fresh = quote(row, row.payment || draft.defaultPayment, new Map(actual.map(p => [p.key, p])),
            { ...checked, ...Checkout.batchCapabilities() });
          if (fresh.fingerprint !== pricing.fingerprint)
            throw Error("O preço, custo ou benefício mudou. Revise os valores antes de tentar novamente.");
          if (Vendas.estoqueInsuficiente(payload.itens).length)
            throw Error("O estoque mudou. Confira as quantidades deste cliente.");
          SyncFirebase.assertSaleQueueDependencies(payload);
        };
        try {
          const affectsDebt = payload.status === "fiado";
          await SyncFirebase.prepareSaleCustomer(row.clientId, { spaceId: scope.spaceId,
            paymentMethod: payload.formaPagamento, affectsDebt });
          assertScope(scope);
          if (affectsDebt) await SyncFirebase.prepareCustomerForSale(row.clientId);
          if (payload.installmentTerms) payload.installmentAccount = await InstallmentCredit.refresh(row.clientId);
          if (affectsDebt && window.FiadoConditions?.canView())
            warning = await window.FiadoConditions.checkoutWarning(row.clientId, Math.round(pricing.total * 100), scope.spaceId);
          if (row.operationId && await SyncFirebase.checkBatchSaleAttempt({ ...row, spaceId: scope.spaceId, batchId: draft.id }) !== "absent")
            throw Error("A situação da venda original mudou. Reabra o lote para conferir.");
          assertPricing();
        } catch (error) {
          await change(index, { status: row.operationId ? "review" : "error", message: error.message });
          continue;
        }
        const id = row.saleId || Utils.uuid(), operationId = row.operationId || Utils.uuid();
        await change(index, { saleId: id, operationId, fingerprint: pricing.fingerprint,
          payment: row.payment || draft.defaultPayment, total: pricing.total, status: "starting",
          message: "Registrando a venda original…" });
        let outcome;
        let invoked = false;
        try {
          assertPricing();
          invoked = true;
          repository.create({ ...payload, id, operationId });
          await DB.flush();
          assertScope(scope);
          outcome = saleStatus(scope, draft, draft.rows[index]);
          if (warning) outcome.message += " " + warning;
        } catch (error) {
          outcome = { status: "review", message: "Resultado ainda não confirmado. Reabra o lote para conferir a venda original." };
          if (!invoked) outcome = { status: row.operationId ? "retry" : "error", message: error.message,
            ...(row.operationId ? {} : { saleId: null, operationId: null, fingerprint: null }) };
          else {
            try {
              await DB.flush();
              assertScope(scope);
              const attempt = SyncFirebase.inspectCheckoutSaleAttempt({ saleId: id, operationId, spaceId: scope.spaceId });
              if (!attempt) outcome = { status: row.operationId ? "retry" : "error", message: error.message,
                ...(row.operationId ? {} : { saleId: null, operationId: null, fingerprint: null }) };
              else outcome = saleStatus(scope, draft, draft.rows[index]);
            } catch { /* Keep the original identifiers when local durability or tracking is uncertain. */ }
          }
        }
        await change(index, outcome);
      }
      return reconcile(scope, draft);
    });
  }

  return Object.freeze({ open, save, preview, commit, newDraft, busy: () => busyKeys.size > 0, MAX_CLIENTS });
})();
