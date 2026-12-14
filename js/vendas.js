window.Vendas = (() => {
  // Compatible emergency rollback pauses only NEW fractional-price intake.
  // Server validation/receipts and queued operations retain the new policy.
  const FOUR_DECIMAL_INTAKE_PAUSED = false;
  const listar = () => DB.carregar().vendas;
  const cents = (value) => Math.round(Number(value || 0) * 100);
  const getCurrentCustomerBalance = (customerId, data = DB.carregar()) => {
    const client = data.clientes.find((item) => item.id === customerId);
    if (!client) throw Error("Cliente não encontrado para a venda fiado.");
    const clientTime = Math.max(
      Date.parse(client.updatedAt || "") || 0,
      Date.parse(client.atualizadoEm || "") || 0,
    );
    const latestSale = (data.vendas || [])
      .filter((sale) => sale.clienteId === customerId && !sale.deletedAt && sale.active !== false &&
        (sale.formaPagamento === "fiado" || sale.status === "fiado") &&
        Number.isFinite(Number(sale.saldoAtual)))
      .sort((left, right) => String(right.data || right.createdAt || "").localeCompare(String(left.data || left.createdAt || "")))[0];
    const saleTime = Date.parse(latestSale?.data || latestSale?.createdAt || "") || 0;
    if (latestSale && saleTime > clientTime &&
      (cents(latestSale.saldoAtual) !== cents(client.saldo) ||
        Number(latestSale.financialVersionAnterior || 0) + 1 > Number(client.financialVersion || 0)))
      throw Error("O saldo local voltou para antes da última venda fiado. Compare este aparelho com a nuvem antes de outra venda; a venda anterior foi preservada.");
    return { saldo: Number(client.saldo || 0), financialVersion: Math.max(0, Number(client.financialVersion || 0)) };
  };
  const requiredSalesSpace = (requestedId = "") => {
    if (window.SpaceContext?.requireSalesSpace)
      return window.SpaceContext.requireSalesSpace(requestedId);
    const explicit = String(requestedId || "").trim();
    if (explicit && !["all", "all_spaces"].includes(explicit)) return explicit;
    if (["all", "all_spaces"].includes(explicit))
      throw Error("Selecione o espaço desta venda.");
    // Compatibilidade restrita aos testes legados executados em VM, sem DOM.
    if (typeof document === "undefined") {
      const businessId = String(DB.getBusinessId?.() || "").trim();
      if (businessId) return `business_${businessId}`;
    }
    throw Error("Selecione o espaço desta venda.");
  };
  const estoqueInsuficiente = (itens) =>
    itens
      .map((i) => {
        const p = Produtos.obter(i.produtoId),
          v = i.variantId ? ProductVariations?.get(i.variantId) : null,
          q = Number(i.quantidade || 0),
          stock = Number(v?.stock ?? p?.estoqueAtual ?? 0) - Number((v || p)?.onlineReservedStock || 0),
          allow = Boolean(
            v?.allowNegativeStock ||
              !p ||
              (window.productControlsStock
                ? !window.productControlsStock(p)
                : p.itemKind === "service" ||
                  p.semControleEstoque ||
                  p.controlaEstoque === false),
          );
        return p && !allow && stock < q
          ? { produto: p, variacao: v, quantidade: q, falta: q - stock }
          : null;
      })
      .filter(Boolean);
  const registrar = (d) => {
    if (window.TeamAccess && !window.TeamAccess.has("sales.create")) throw window.VeconiPermissionPolicy?.denied("sales.create")||Error("Você não tem permissão para criar vendas.");
    const explicitSpaceId = String(d.spaceId || "").trim();
    if (!explicitSpaceId && typeof document !== "undefined")
      throw Error("Informe explicitamente o espaço desta venda.");
    const businessId = String(d.businessId || DB.getBusinessId?.() || "").trim();
    if (!businessId) throw Error("Não foi possível identificar a empresa desta venda.");
    const operationId = d.operationId || Utils.uuid(),
      existente = DB.carregar().vendas.find(
        (v) => v.operationId === operationId,
      );
    if (existente) {
      if(d.installmentTerms){const t=d.installmentTerms,p=existente.installmentPlan;if(!p||p.count!==Number(t.count)||p.downPaymentCents!==window.InstallmentPlan.cents(t.downPayment||0)||p.firstDueDate!==t.firstDueDate||p.downPaymentMethod!==(t.downPaymentMethod||"pix"))throw Error("Esta operação já possui outro parcelamento. Consulte a venda existente.");}

      if (
        explicitSpaceId &&
        existente.spaceId &&
        String(existente.spaceId) !== explicitSpaceId
      )
        throw Error("Esta operação já pertence a outro espaço.");
      window.SyncFirebase?.assertSaleTracked?.(existente);
      return existente;
    }
    const currentData = DB.carregar(),
      spaceId = requiredSalesSpace(explicitSpaceId),
      requestedFinancialSpaceId = String(d.financialSpaceId || "").trim(),
      financialSpaceId = spaceId,
      hasRecurringItem = (d.itens || []).some((item) => item.productType === "recurring" || item.recurringActivation || currentData.produtos.some((product) => product.id === item.produtoId && product.productType === "recurring"));
    if ((window.SyncFirebase || window.FirebaseSession?.user) &&
      (!window.SyncFirebase?.isReady?.() || DB.__firebaseSyncWrapped !== true))
      throw Error("A sincronização ainda não está pronta. Aguarde e tente a venda novamente.");
    if (d.clienteId) {
      if (window.SyncFirebase?.assertCustomerForSale) window.SyncFirebase.assertCustomerForSale(d.clienteId,{affectsDebt:d.status==="fiado"||d.formaPagamento==="fiado"||!!d.installmentTerms});
      else if (window.FirebaseSession?.user && Number(window.AdiFestaBuild?.release) >= 205)
        throw Error('Atualize o aplicativo para confirmar o cliente. Nenhuma venda foi registrada.');
    }
    if(d.installmentTerms){
      if(window.OperationalReadPolicy?.restricted?.())throw Error('Crediário indisponível neste contexto restritivo. Nenhuma venda foi registrada.');
      if(window.AdiFestaBuild?.installmentCreationPaused)throw Error('Novos crediários estão pausados. As parcelas existentes foram preservadas.');
      if(!d.clienteId||d.status!=='fiado'||d.formaPagamento!=='fiado'||d.onlineOrderId)throw Error('Crediário exige cliente identificado e venda Fiado no caixa.');
      const client=currentData.clientes.find(c=>c.id===d.clienteId),account=d.installmentAccount;
      if(!account||account.asOf!==window.InstallmentPlan.today())
        throw Object.assign(Error('Confira o saldo no servidor antes de registrar o Crediário.'),{code:'installment-history-incompatible'});
      window.InstallmentCredit.assertAccount(client,account);
      if(account.creditCents)throw Error('Cliente com crédito exige apuração específica.');
    }
    const serviceBeneficiaryName = d.serviceBeneficiaryName == null || d.serviceBeneficiaryName === '' ? '' : window.FlexibleService.beneficiaryName(d.serviceBeneficiaryName);
    if (serviceBeneficiaryName && !(d.itens || []).some(item => item.serviceExecution))
      throw Error('Cliente atendido separado exige uma execução de serviço.');
    const customerBalance = d.status === "fiado"
      ? getCurrentCustomerBalance(d.clienteId, currentData) : null;
    if (requestedFinancialSpaceId && requestedFinancialSpaceId !== spaceId)
      throw Error("O espaço financeiro legado deve corresponder ao espaço da venda.");
    const unavailableItem = (d.itens || []).find((item) => {
      const product = currentData.produtos.find((entry) => entry.id === (item.produtoId || item.productId));
      return !product || (window.SpaceEngine?.productAllowsSpace && !window.SpaceEngine.productAllowsSpace(product, spaceId));
    });
    if (unavailableItem)
      throw Error("Um item da venda não está disponível no espaço selecionado.");
    if (hasRecurringItem && !d.clienteId)
      throw Error("Venda com renovação exige um cliente selecionado.");
    if (window.PlanLimitService)
      PlanLimitService.assert(
        PlanLimitService.canCreateSale(),
        "registrar novas vendas",
      );
    const individual = typeof window.SaleMoney?.DISCOUNT_POLICY === 'string' &&
      d.monetaryPolicy === window.SaleMoney.DISCOUNT_POLICY;
    if ((d.discountBreakdown !== undefined || d.itens?.some(item => item.descontoItem !== undefined)) && !individual)
      throw Error('Atualize o aplicativo para salvar o desconto por produto. O carrinho foi preservado.');
    const discountQuote = individual ? window.SaleMoney.assertSale(d,{requireReceiptUnit:true}) : null;
    if (individual && (d.onlineOrderId || !d.ajusteManual || d.appliedCampaignIds?.length))
      throw Error('Revise os descontos antes de registrar a venda.');
    let criada;
    const nextData = typeof structuredClone === "function"
      ? structuredClone(currentData)
      : JSON.parse(JSON.stringify(currentData));
    ((db) => {
      const cliente = db.clientes.find((c) => c.id === d.clienteId),
        data = new Date().toISOString(), actor = window.TeamAccess?.actor?.() || {};
      const itensComCampanha = d.onlineOrderId || individual ? d.itens :
        window.Campanhas?.aplicarBeneficios?.(d.itens, d.clienteId, {
          manualAdjustment: Boolean(d.ajusteManual),
          selectedCampaignIds: d.appliedCampaignIds || [],
          status: d.status,
        }) || d.itens;
      const frozenOnlineItems = d.onlineOrderId ? window.OnlineOrderModel?.saleItems(d.onlineOrderItems || []) : null;
      if (d.onlineOrderId && (!frozenOnlineItems || frozenOnlineItems.length !== itensComCampanha.length))
        throw Error('O pedido online precisa do resumo confirmado no backend.');
      if (!d.onlineOrderId && !window.SaleMoney) throw Error('Atualize o aplicativo para conferir os valores. O carrinho foi preservado.');
      const itens = itensComCampanha.map((i, itemIndex) => {
        const produto = db.produtos.find((p) => p.id === i.produtoId),
          variacao = i.variantId
            ? (db.variacoesProdutos || []).find((v) => v.id === i.variantId)
            : null,
          quantidade = Number(i.quantidade),
          precoOriginal = Number(
            i.precoOriginal ??
              i.precoUnitario ??
              variacao?.price ??
              produto?.preco,
          ),
          precoFinalUnitario = Number(i.precoFinalUnitario ?? precoOriginal),
          custoUnitario = Number(
            i.custoUnitario ?? variacao?.cost ?? produto?.custo ?? 0,
          ),
          subtotalOriginal = quantidade * precoOriginal,
          subtotalFinal = quantidade * precoFinalUnitario,
          custoTotal = quantidade * custoUnitario;
        if (frozenOnlineItems) return {...frozenOnlineItems[itemIndex], custoUnitario, custoTotal, lucro:subtotalFinal-custoTotal, costSnapshot:custoUnitario};
        return {
          produtoId: i.produtoId,
          productId: i.produtoId,
          variantId: variacao?.id || null,
          nome:
            i.nome ||
            [produto?.nome, variacao?.displayName].filter(Boolean).join(" — "),
          productNameSnapshot:
            i.productNameSnapshot || produto?.nome || i.nome || "Produto",
          variantNameSnapshot:
            i.variantNameSnapshot || variacao?.displayName || null,
          attributesSnapshot:
            i.attributesSnapshot ||
            structuredClone(variacao?.attributeValues || {}),
          sku: i.sku || variacao?.sku || produto?.codigo || "",
          barcode: i.barcode || variacao?.barcode || produto?.barcode || "",
          productImage:
            i.productImage ||
            i.imageThumbUrl ||
            window.getProductDisplayImage?.(produto, variacao)?.url ||
            variacao?.imageUrl ||
            produto?.imageThumbUrl ||
            produto?.imageUrl ||
            produto?.imagem ||
            "",
          productMainImage:
            i.productMainImage ||
            i.imageUrl ||
            window.getProductDisplayImage?.(produto, variacao, {
              preferMain: true,
            })?.url ||
            produto?.imageUrl ||
            produto?.imagem ||
            "",
          imageUpdatedAt: i.imageUpdatedAt || produto?.imageUpdatedAt || null,
          categoryId:
            i.categoryId || i.categoriaId || produto?.categoryId || produto?.categoriaId || null,
          categoryNameSnapshot:
            i.categoryNameSnapshot || i.categoria || produto?.categoria || "Sem categoria",
          quantidade,
          quantity: quantidade,
          precoOriginal,
          ...(individual ? {
            precoBaseUnitario: i.precoBaseUnitario ?? precoOriginal,
            ...(i.descontoItem ? {descontoItem: {...i.descontoItem}} : {}),
            descontoItemCents: discountQuote.lines[itemIndex].itemDiscountCents,
            descontoGeralCents: discountQuote.lines[itemIndex].generalDiscountCents,
          } : {}),
          precoFinalUnitario,
          custoUnitario,
          subtotalOriginal: individual ? discountQuote.lines[itemIndex].baseCents / 100 : subtotalOriginal,
          subtotalFinal,
          custoTotal,
          lucro: subtotalFinal - custoTotal,
          precoUnitario: precoFinalUnitario,
          unitPriceSnapshot: precoFinalUnitario,
          costSnapshot: custoUnitario,
          campaignDiscounts: i.campaignDiscounts || [],
          productType: i.productType || produto?.productType || "simple",
          itemKind: i.itemKind || produto?.itemKind || "product",
          ...(i.serviceExecution?{serviceExecution:window.FlexibleService.execution(i.serviceExecution),
            ...(i.serviceCostSnapshot?{serviceCostSnapshot:window.FlexibleService.estimate(i.serviceCostSnapshot.configuration,i.serviceExecution,precoFinalUnitario,i.serviceCostSnapshot.additionalCosts)}:{})}:{}),
          recurringActivation: i.recurringActivation ? structuredClone(i.recurringActivation) : null,
        };
      });
      for(const item of itens)if(item.serviceExecution){
        if(item.quantidade!==1)throw Error('Cada execução de serviço deve ter quantidade 1.');
        if(item.serviceCostSnapshot){item.custoUnitario=item.costSnapshot=item.serviceCostSnapshot.estimatedCost;item.custoTotal=item.custoUnitario;item.lucro=item.subtotalFinal-item.custoTotal;}
      }
      const monetary = d.onlineOrderId ? null : discountQuote || window.SaleMoney.summarize(itens);
      if (FOUR_DECIMAL_INTAKE_PAUSED && monetary?.lines.some(line=>line.unit4%100!==0))
        throw Error('Novas vendas com preço fracionado estão temporariamente pausadas. Revise os preços em centavos; seu carrinho foi preservado.');
      if (monetary) itens.forEach((item,index)=>{
        item.subtotalFinal=monetary.lines[index].totalCents/100;
        item.lucro=item.subtotalFinal-item.custoTotal;
      });
      const subtotalOriginal = individual ? discountQuote.discountBreakdown.baseCents / 100 : itens.reduce(
          (s, i) => s + i.subtotalOriginal,
          0,
        ),
        valorFinal = monetary ? monetary.totalCents / 100 : itens.reduce((s, i) => s + i.subtotalFinal, 0),
        descontoTotal = monetary ? (cents(subtotalOriginal) - monetary.totalCents) / 100 : subtotalOriginal - valorFinal,
        custoTotal = itens.reduce((s, i) => s + i.custoTotal, 0),
        lucro = valorFinal - custoTotal,
        saldoAnterior = customerBalance?.saldo ?? (cliente ? Number(cliente.saldo || 0) : 0),
        financialVersionAnterior = customerBalance?.financialVersion ??
          (cliente ? Math.max(0, Number(cliente.financialVersion || 0)) : 0),
        saldoAtual =
          d.status === "fiado" ? (cents(saldoAnterior) - cents(valorFinal)) / 100 : saldoAnterior;
      if (cliente && d.status === "fiado" && !d.installmentTerms && cliente.fiadoHistoryVersion!==1 && cliente.legacyBalance === undefined) {
        cliente.legacyBalance = Math.abs(Math.min(0, saldoAnterior));
        cliente.legacyBalanceRemaining = cliente.legacyBalance;
        cliente.campaignFinanceVersion = 2;
      }
      criada = {
        id: d.id || Utils.uuid(),
        operationId,
        idempotencyKey: operationId,
        syncPipelineVersion: 2,
        ...(typeof d.saleBatchId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(d.saleBatchId)
          ? { saleBatchId: d.saleBatchId, workspaceGeneration: DB.getWorkspaceGeneration?.() ?? 0 } : {}),
        ...(monetary ? {monetaryPolicy: individual ? discountQuote.policy : window.SaleMoney.POLICY} : {}),
        ...(individual ? {discountBreakdown: discountQuote.discountBreakdown} : {}),
        clienteId: d.clienteId || null,
        clientId: d.clienteId || null,
        customerId: d.clienteId || null,
        ...(serviceBeneficiaryName ? {serviceBeneficiaryName} : {}),
        businessId,
        spaceId,
        financialSpaceId,
        ...actor,
        sellerUid: actor.actorUid || null,
        sellerNameSnapshot: actor.actorNameSnapshot || null,
        terminalId: d.terminalId || null,
        // Controle de Caixa (opcional): sessão, maquininha, troco. valorRecebido/troco já são exibidos no recibo.
        ...(d.cashRegister && window.CashRegister ? window.CashRegister.saleFields(d.cashRegister, cents(valorFinal)) : {}),
        onlineOrderId: d.onlineOrderId || null,
        source: d.onlineOrderId ? 'online_store' : (d.source || null),
        clienteNome: cliente?.nome || "Venda avulsa",
        itens,
        subtotalOriginal,
        descontoTotal,
        valorFinal,
        valorTotal: valorFinal,
        custoTotal,
        lucro,
        status: d.status,
        formaPagamento:
          d.formaPagamento ||
          window.CheckoutPaymentMethod ||
          (d.status === "fiado" ? "fiado" : "pago"),
        paymentIntentId: d.paymentIntentId || null,
        paymentState: d.paymentState || (d.status === "fiado" ? null : "paid"),
        receivableStatus: d.receivableStatus || null,
        paymentMetadata: d.paymentMetadata
          ? structuredClone(d.paymentMetadata)
          : null,
        data,
        createdAt: data,
        observacao: d.observacao || "",
        saldoAnterior,
        saldoAtual,
        financialVersionAnterior,
        ajusteManual: Boolean(d.ajusteManual),
        descontoTipo: d.descontoTipo || null,
        campaignEngineVersion: 2,
        appliedCampaignIds: [...new Set(d.appliedCampaignIds || [])],
        ...(d.status === "fiado"
          ? {
              creditOriginalAmount: valorFinal,
              creditPaidAmount: 0,
              creditRemainingAmount: valorFinal,
              creditSettled: false,
              creditSettledAt: null,
            }
          : {}),
      };
      if(d.installmentTerms){
        criada.installmentPlan=window.InstallmentPlan.create({...d.installmentTerms,total:valorFinal,saleDate:window.InstallmentPlan.today(new Date(data))});
        window.InstallmentPlan.assertSale(criada);
      }
      db.vendas.push(criada);
      itens.forEach((i) => {
        const p = db.produtos.find((x) => x.id === i.produtoId);
        if (!p) return;
        if (
          window.productControlsStock
            ? !window.productControlsStock(p)
            : p.itemKind === "service" ||
              p.semControleEstoque ||
              p.controlaEstoque === false
        )
          return;
        if (i.variantId) {
          const v = (db.variacoesProdutos || []).find(
            (x) => x.id === i.variantId,
          );
          if (!v) return;
          const anterior = Number(v.stock || 0),
            novo = anterior - Number(i.quantidade);
          if (novo < 0 && !v.allowNegativeStock)
            throw Error(
              `Estoque insuficiente para ${p.nome} — ${v.displayName}.`,
            );
          v.stock = novo;
          v.updatedAt = data;
          db.movimentacoesEstoque.push({
            id: Utils.uuid(),
            operationId,
            businessId,
            spaceId,
            produtoId: p.id,
            parentProductId: p.id,
            variantId: v.id,
            produtoNome: p.nome,
            variantName: v.displayName,
            tipo: "saida_venda",
            vendaId: criada.id,
            quantidade: -Number(i.quantidade),
            estoqueAnterior: anterior,
            estoqueNovo: novo,
            observacao: `Venda para ${criada.clienteNome}`,
            data,
            ...actor,
          });
          ProductVariations.recomputeInData(db, p.id, {stockOnly:true});
          return;
        }
        const anterior = Number(p.estoqueAtual || 0),
          novo = anterior - Number(i.quantidade);
        p.estoqueAtual = novo;
        p.estoque = novo;
        if (Object.hasOwn(p, "totalStock")) p.totalStock = novo; // D4: alias of a product without variations
        p.updatedAt = data;
        db.movimentacoesEstoque.push({
          id: Utils.uuid(),
          operationId,
          businessId,
          spaceId,
          produtoId: p.id,
          produtoNome: p.nome,
          tipo: "saida_venda",
          vendaId: criada.id,
          quantidade: -Number(i.quantidade),
          estoqueAnterior: anterior,
          estoqueNovo: novo,
          observacao: `Venda para ${criada.clienteNome}`,
          data,
          ...actor,
        });
      });
      if (cliente && !cliente.customerDirectoryOnly) {
        cliente.totalComprado = Number(cliente.totalComprado || 0) + valorFinal;
        cliente.quantidadeVendas = Number(cliente.quantidadeVendas || 0) + 1;
        cliente.ultimaCompra = criada.data;
        if (d.status === "fiado") {
          cliente.saldo = saldoAtual;
          cliente.financialVersion = financialVersionAnterior + 1;
        }
        cliente.atualizadoEm = criada.data;
      }
      db.movimentacoes.push({
        id: Utils.uuid(),
        clienteId: d.clienteId || null,
        clienteNome: criada.clienteNome,
        tipo: "venda",
        vendaId: criada.id,
        valor: valorFinal,
        status: d.status,
        data: criada.data,
        ...actor,
      });
      if (descontoTotal !== 0)
        db.movimentacoes.push({
          id: Utils.uuid(),
          clienteId: d.clienteId || null,
          clienteNome: criada.clienteNome,
          tipo: "desconto",
          vendaId: criada.id,
          valor: descontoTotal,
          data: criada.data,
        });
      if (d.ajusteManual)
        db.movimentacoes.push({
          id: Utils.uuid(),
          clienteId: d.clienteId || null,
          clienteNome: criada.clienteNome,
          tipo: "ajuste_valor_venda",
          vendaId: criada.id,
          subtotalOriginal,
          valorFinal,
          data: criada.data,
        });
      criada.subscriptionUpdates =
        window.CustomerSubscriptions?.applySaleInData?.(db, criada) || [];
      criada.campaignUpdates =
        window.Campanhas?.aplicarVendaNoBanco(db, criada) || [];
    })(nextData);
    // A operação canônica prepara a fila antes de publicar a projeção local.
    // O fallback sem DOM existe apenas para os testes legados em VM.
    if (window.SyncFirebase?.createSaleOperation)
      window.SyncFirebase.createSaleOperation(currentData, nextData, criada);
    else if (typeof document !== "undefined")
      throw Error("O pipeline de vendas não está pronto. Nenhuma venda foi salva.");
    else DB.alterar((db) => {
      for (const key of Object.keys(db)) delete db[key];
      Object.assign(db, nextData);
    });
    window.SyncFirebase?.assertSaleTracked?.(criada);
    window.OperationalReadPolicy?.consumeSaleCapacity?.();
    return criada;
  };
  const ultima = () => {
    const vendas = listar();
    return vendas[vendas.length - 1] || null;
  };
  const podeDesfazer = () => {
    const v = ultima();
    return Boolean(
      v && Date.now() - new Date(v.data).getTime() <= 5 * 60 * 1000,
    );
  };
  const desfazerUltima = (options = {}) => {
    if (window.TeamAccess && !window.TeamAccess.has("sales.cancel")) throw window.VeconiPermissionPolicy?.denied("sales.cancel")||Error("Você não tem permissão para cancelar vendas.");
    if (ultima()?.source === 'exchange_credit_checkout') throw Error('Esta venda usou crédito de troca. Cancele pelo fluxo online que restaura o crédito, uma única vez.');
    if (ultima()?.monetaryPolicy&&ultima().monetaryPolicy===window.SaleMoney?.DISCOUNT_POLICY)
      throw Error('Use o cancelamento do Histórico para esta venda com desconto por produto.');
    let removida;
    const operationId = Utils.uuid();
    DB.alterar((db) => {
      const venda = db.vendas[db.vendas.length - 1], actor = window.TeamAccess?.actor?.() || {};
      if (!venda) throw Error("Nenhuma venda para desfazer");
      if (options.saleId && String(options.saleId) !== String(venda.id))
        throw Error("A venda já foi cancelada ou não é mais a venda mais recente.");
      if (venda.deletedAt || venda.active === false)
        throw Error("Esta venda já foi cancelada.");
      if (venda.onlineOrderId)
        throw Error("Venda de pedido online concluído exige devolução específica. Não é possível desfazer por este atalho.");
      if (venda.paymentIntentId || venda.formaPagamento === "cartao_presencial")
        throw Error("Pagamento integrado requer estorno. Estorno não disponível nesta V1.");
      if (Date.now() - new Date(venda.data).getTime() > 5 * 60 * 1000)
        throw Error("O prazo de 5 minutos para desfazer terminou");
      const businessId = String(venda.businessId || DB.getBusinessId?.() || '');
      const spaceId = requiredSalesSpace(venda.spaceId || '');
      const isCredit = venda.formaPagamento === "fiado" || venda.status === "fiado",
        cliente = db.clientes.find((c) => c.id === venda.clienteId),
        reversalAmount = Number(venda.valorFinal ?? venda.valorTotal);
      if (isCredit) {
        const allocated = (db.alocacoesPagamento || []).some((entry) =>
          String(entry.saleId || entry.vendaId || "") === String(venda.id) && Number(entry.amount || entry.valor || 0) > 0);
        if (Number(venda.creditPaidAmount || 0) > 0 || venda.creditSettled === true || allocated)
          throw Error("Esta venda Fiado já possui recebimento. O cancelamento exige conciliação; nenhum pagamento será estornado por este atalho.");
        if (!cliente || !Number.isFinite(reversalAmount) || reversalAmount <= 0 ||
          Number(cliente.financialVersion || 0) !== Number(venda.financialVersionAnterior || 0) + 1 ||
          cents(cliente.saldo) !== cents(venda.saldoAtual))
          throw Error("O saldo do cliente foi alterado após esta venda ou não pôde ser confirmado. Faça a conciliação antes de cancelar; os lançamentos foram preservados.");
      }
      if (!options.administrativeResolution)
        window.Campanhas?.validarReversaoVendaNoBanco?.(db, venda);
      removida = { ...venda, cancelOperationId: operationId };
      db.vendas.pop();
      const agora = new Date().toISOString();
      venda.itens.forEach((i) => {
        const p = db.produtos.find((x) => x.id === i.produtoId);
        if (!p) return;
        if (
          window.productControlsStock
            ? !window.productControlsStock(p)
            : p.itemKind === "service" ||
              p.semControleEstoque ||
              p.controlaEstoque === false
        )
          return;
        if (i.variantId) {
          const v = (db.variacoesProdutos || []).find(
            (x) => x.id === i.variantId,
          );
          if (!v) return;
          const anterior = Number(v.stock || 0),
            novo = anterior + Number(i.quantidade);
          v.stock = novo;
          v.updatedAt = agora;
          db.movimentacoesEstoque.push({
            id: Utils.uuid(),
            operationId,
            businessId,
            spaceId,
            produtoId: p.id,
            parentProductId: p.id,
            variantId: v.id,
            produtoNome: p.nome,
            variantName: v.displayName,
            tipo: "venda_desfeita",
            vendaId: venda.id,
            quantidade: Number(i.quantidade),
            estoqueAnterior: anterior,
            estoqueNovo: novo,
            observacao: "Estoque da variação restaurado ao desfazer venda",
            data: agora,
            ...actor,
          });
          ProductVariations.recomputeInData(db, p.id, {stockOnly:true});
          return;
        }
        const anterior = Number(p.estoqueAtual || 0),
          novo = anterior + Number(i.quantidade);
        p.estoqueAtual = novo;
        p.estoque = novo;
        if (Object.hasOwn(p, "totalStock")) p.totalStock = novo; // D4: alias of a product without variations
        p.updatedAt = agora;
        db.movimentacoesEstoque.push({
          id: Utils.uuid(),
          operationId,
          businessId,
          spaceId,
          produtoId: p.id,
          produtoNome: p.nome,
          tipo: "venda_desfeita",
          vendaId: venda.id,
          quantidade: Number(i.quantidade),
          estoqueAnterior: anterior,
          estoqueNovo: novo,
          observacao: "Estoque restaurado ao desfazer venda",
          data: agora,
          ...actor,
        });
      });
      if (cliente) {
        if (isCredit) {
          cliente.saldo = (cents(cliente.saldo) + cents(reversalAmount)) / 100;
          cliente.financialVersion =
            Math.max(0, Number(cliente.financialVersion || 0)) + 1;
        }
        cliente.totalComprado = Math.max(
          0,
          Number(cliente.totalComprado || 0) -
            Number(venda.valorFinal ?? venda.valorTotal),
        );
        cliente.quantidadeVendas = Math.max(
          0,
          Number(cliente.quantidadeVendas || 0) - 1,
        );
        const anteriores = db.vendas.filter((v) =>
          window.CustomerMetricsService
            ? CustomerMetricsService.saleClientId(v) === cliente.id &&
              CustomerMetricsService.isValidSale(v, {
                businessId: DB.getBusinessId?.() || "",
              })
            : v.clienteId === cliente.id,
        );
        cliente.ultimaCompra = anteriores.length
          ? anteriores[anteriores.length - 1].data
          : null;
        cliente.atualizadoEm = agora;
      }
      db.movimentacoes = db.movimentacoes.filter((m) => m.vendaId !== venda.id);
      db.movimentacoes.push({
        id: operationId,
        operationId,
        clienteId: venda.clienteId,
        clienteNome: venda.clienteNome,
        tipo: "venda_desfeita",
        vendaId: venda.id,
        valor: Number(venda.valorFinal ?? venda.valorTotal),
        data: agora,
        ...actor,
      });
      const campaignReversal = window.Campanhas?.reverterVendaNoBanco(db, venda, options);
      window.CustomerSubscriptions?.reverseSaleInData?.(db, venda);
      if (campaignReversal?.administrativeResolution) {
        db.movimentacoes.push({
          id: `${operationId}:campaign-resolution`,
          operationId,
          clienteId: venda.clienteId,
          clienteNome: venda.clienteNome,
          tipo: "ajuste_administrativo_campanha",
          vendaId: venda.id,
          motivo: options.administrativeResolution.reason,
          conflitos: campaignReversal.administrativeResolution.conflicts,
          data: agora,
        });
      }
    });
    return removida;
  };
  return {
    listar,
    registrar,
    getCurrentCustomerBalance,
    ultima,
    podeDesfazer,
    desfazerUltima,
    estoqueInsuficiente,
  };
})();
