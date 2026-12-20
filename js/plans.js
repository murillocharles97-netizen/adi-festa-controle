(function () {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector),
    $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) =>
      window.Utils?.escapar?.(String(value ?? "")) ?? String(value ?? ""),
    icon = (name) => `<i data-lucide="${name}"></i>`,
    money = (value) =>
      Number(value || 0).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      });
  const DAY = 86400000,
    routeFeatures = {
      campanhas: "campaigns",
      visitas: "onlineCatalog",
      catalogo: "onlineCatalog",
      pedidos: "onlineOrders",
    };
  let pixUnsubscribe=null,cardBrickController=null,cardChallengeListener=null;
  const featureLabels = {
    ...(globalThis.VeconiPlanCatalog?.labels || {}),
    products: "Produtos e estoque",
    stock: "Controle de estoque",
    sales: "Vendas e pagamentos",
    clients: "Clientes e fiado",
    creditAccounts: "Contas a receber",
    payments: "Pagamentos",
    barcode: "Código de barras",
    cloudBackup: "Sincronização em nuvem",
    recentHistory: "Histórico recente",
    reports: "Relatórios",
    receipts: "Recibos",
    campaigns: "Campanhas e fidelidade",
    crm: "CRM e segmentos",
    crmExport: "Exportação de CRM",
    onlineCatalog: "Catálogo online",
    onlineOrders: "Pedidos online",
    bulkMessages: "Mensagens e cobranças",
    loyalty: "Benefícios de fidelidade",
    advancedStock: "Estoque avançado",
    dataImport: "Importação de dados",
    advancedReports: "Relatórios avançados",
    multipleUsers: "Usuários adicionais",
    rolesPermissions: "Perfis e permissões",
    advancedExports: "Exportações avançadas",
    automations: "Automações",
    prioritySupport: "Suporte prioritário",
  };
  const proDetails = {
    campaigns: {
      title: "Campanhas fazem parte do Plano Profissional",
      text: "Crie promoções, programas de fidelidade e recompensas para seus clientes.",
      benefits: [
        "Compre X e ganhe Y",
        "Acúmulo de pontos",
        "Controle de resgates",
      ],
    },
    onlineCatalog: {
      title: "Catálogo online faz parte do Plano Profissional",
      text: "Compartilhe seus produtos e receba pedidos pelo celular.",
      benefits: [
        "Catálogo público",
        "Carrinho do cliente",
        "Link para compartilhar",
      ],
    },
    onlineOrders: {
      title: "Pedidos online fazem parte do Plano Profissional",
      text: "Receba e acompanhe pedidos enviados pelo catálogo.",
      benefits: ["Fila de pedidos", "Status do pedido", "Conversão em venda"],
    },
    "sales.create": {
      title: "Novas vendas precisam de uma assinatura ativa",
      text: "Suas vendas e os demais dados continuam disponíveis para consulta.",
      benefits: [
        "Registrar novas vendas",
        "Atualizar estoque",
        "Gerar recibos",
      ],
    },
    "customers.create": {
      title: "Cadastro de clientes",
      text: "Seus clientes atuais continuam visíveis. Escolha um plano para cadastrar novos clientes.",
      benefits: [
        "Novos cadastros",
        "Histórico de relacionamento",
        "Dados preservados",
      ],
    },
    "products.create": {
      title: "Cadastro de produtos",
      text: "Seus produtos continuam visíveis. Escolha um plano para adicionar novos itens.",
      benefits: [
        "Novos produtos",
        "Variações e estoque",
        "Uso no ponto de venda",
      ],
    },
  };
  let options = {},
    couponQuote = null;
  function context() {
    const state = window.BusinessContext?.get?.() || {},
      session = window.FirebaseSession || {},
      subscription = state.subscription || session.subscription || {},
      access = state.access || session.access || {},
      business = state.business || session.business || {},
      status = String(
        (globalThis.VeconiPlanCatalog?.legacyState?.(subscription)?.legacy ? (globalThis.VeconiPlanCatalog.legacyState(subscription).active?'active':'expired') : null) || subscription.status ||
          subscription.subscriptionStatus ||
          access.status ||
          "inactive",
      )
        .toLowerCase()
        .replace("cancelled", "canceled");
    return {
      state,
      session,
      subscription,
      access,
      business,
      status,
      internal:
        access.internal === true ||
        (subscription.planId === "internal" &&
          ["active", "internal"].includes(status)),
    };
  }
  function billingPayerEmailPrefill() {
    const ctx = context();
    return String(
      ctx.subscription?.pendingBillingPayerEmail ||
        ctx.business?.billingProfile?.billingPayerEmail ||
        ctx.session?.user?.email ||
        ctx.session?.profile?.email ||
        "",
    )
      .trim()
      .toLowerCase();
  }
  const newCheckoutOperationId = () =>
    globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const CARD_CHECKOUT_RETURN_KEY = "adiFesta:billing:card-checkout-return";
  let cardReturnReconciling = false;
  function saveCardCheckoutReturn(value) {
    try {
      sessionStorage.setItem(
        CARD_CHECKOUT_RETURN_KEY,
        JSON.stringify({ ...value, startedAt: Date.now() }),
      );
    } catch {}
  }
  function readCardCheckoutReturn() {
    try {
      const value = JSON.parse(
        sessionStorage.getItem(CARD_CHECKOUT_RETURN_KEY) || "null",
      );
      if (!value || Date.now() - Number(value.startedAt || 0) > 2 * 60 * 60 * 1000) {
        sessionStorage.removeItem(CARD_CHECKOUT_RETURN_KEY);
        return null;
      }
      return value;
    } catch {
      return null;
    }
  }
  function clearCardCheckoutReturn() {
    try {
      sessionStorage.removeItem(CARD_CHECKOUT_RETURN_KEY);
    } catch {}
  }
  function pendingCardCheckoutContext() {
    const subscription = context().subscription || {},
      startedAt = new Date(
        subscription.mercadoPago?.checkoutCreatedAt || 0,
      ).getTime();
    if (
      subscription.pendingPaymentMethodType !== "card" ||
      !subscription.pendingPlanId ||
      !subscription.mercadoPago?.subscriptionId ||
      !startedAt ||
      Date.now() - startedAt > 24 * 60 * 60 * 1000
    )
      return null;
    return {
      planId: subscription.pendingPlanId,
      billingCycle: subscription.pendingBillingCycle || "monthly",
      billingPayerEmail: subscription.pendingBillingPayerEmail || null,
      couponCode: subscription.pendingDiscount?.couponCodeSnapshot || null,
      startedAt,
    };
  }
  function consumePayerMismatchReturn() {
    let href;
    try {
      href = decodeURIComponent(location.href).toLowerCase();
    } catch {
      href = String(location.href || "").toLowerCase();
    }
    if (
      !/subscription[-_ ]invalid[-_ ]user|billing_payer_email_mismatch/.test(
        href,
      )
    )
      return false;
    const key = `adiFesta:billing:payer-return:${href}`;
    try {
      if (sessionStorage.getItem(key)) return false;
      sessionStorage.setItem(key, new Date().toISOString());
    } catch {}
    return true;
  }
  function openCardDeclineModal(payment, retryContext = {}, local = {}) {
    const root = $("#modal");
    if (!root) return;
    const planId = retryContext.planId || local.planId,
      billingCycle = retryContext.billingCycle || local.billingCycle || "monthly",
      couponCode = retryContext.couponCode || local.couponCode || null,
      billingPayerEmail =
        retryContext.billingPayerEmail || local.billingPayerEmail || null,
      chargedPrice = Number(
        retryContext.chargedPrice ?? local.quote?.discountedPrice,
      ),
      officialPrice = Number(
        retryContext.officialPrice ?? local.quote?.originalPrice,
      ),
      quote =
        couponCode && Number.isFinite(chargedPrice)
          ? {
              code: couponCode,
              quoteId: null,
              discountedPrice: chargedPrice,
              originalPrice: Number.isFinite(officialPrice)
                ? officialPrice
                : chargedPrice,
            }
          : null;
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal plan-card-decline" aria-labelledby="card-decline-title"><header>${icon("circle-x")}<h3 id="card-decline-title">Cobrança automática não aprovada</h3><p>${esc(payment?.message || "O cartão não foi aprovado para a cobrança automática. Nenhum plano foi ativado.")}</p></header>${couponCode ? `<small>O cupom ${esc(couponCode)} não foi consumido e será validado novamente.</small>` : ""}<div class="plan-card-decline-actions"><button type="button" class="btn btn-primary mobile-button primary" data-card-fallback-monthly>Pagar este mês com cartão</button><button type="button" class="btn btn-light mobile-button" data-retry-card hidden style="display:none">Tentar cobrança automática novamente</button><button type="button" class="btn btn-light mobile-button" data-card-fallback-pix>Pagar por Pix</button><button type="button" class="btn btn-light mobile-button" data-close-card-decline>Agora não</button></div></section></div>`;
    const openRetry = (initialPaymentMethod) => {
      root.innerHTML = "";
      openPaymentMethodModal({
        planId,
        billingCycle,
        quote,
        couponCode,
        initialPaymentMethod,
        initialBillingPayerEmail: billingPayerEmail,
      });
    };
    const retryCard = $("[data-retry-card]", root);
    if (window.SubscriptionService?.getBillingCheckoutConfig) {
      void window.SubscriptionService.getBillingCheckoutConfig({catalogOnly:true}).then(config => {
        if (config?.newAutomaticCheckoutEnabled !== true || !retryCard?.isConnected) return;
        retryCard.hidden = false;
        retryCard.style.removeProperty("display");
      }).catch(() => {});
    }
    retryCard?.addEventListener("click", () =>
      openRetry("card"),
    );
    $("[data-card-fallback-monthly]", root)?.addEventListener("click", () =>
      openRetry("card_monthly"),
    );
    $("[data-card-fallback-pix]", root)?.addEventListener("click", () =>
      openRetry("pix_monthly"),
    );
    $("[data-close-card-decline]", root)?.addEventListener("click", () => {
      root.innerHTML = "";
    });
    window.lucide?.createIcons();
  }
  async function reconcileCardCheckoutReturn() {
    const local = readCardCheckoutReturn() || pendingCardCheckoutContext();
    if (!local || cardReturnReconciling) return;
    cardReturnReconciling = true;
    try {
      const result = await window.SubscriptionService.syncSubscriptionStatus({
        reconcileProvider: true,
        checkoutReturn: true,
      });
      if (result?.payment?.rejected) {
        clearCardCheckoutReturn();
        openCardDeclineModal(result.payment, result.retryContext, local);
      } else if (["active", "authorized"].includes(String(result?.subscription?.status || ""))) {
        clearCardCheckoutReturn();
        window.Utils?.toast?.("Pagamento confirmado. Seu plano está ativo.");
        window.Router?.render?.();
      }
    } catch (error) {
      if (!String(error?.code || "").includes("resource-exhausted"))
        console.warn("[Billing card return]", {
          code: error?.code || "unknown",
        });
    } finally {
      cardReturnReconciling = false;
    }
  }
  function plans() {
    return (
      window.SubscriptionService?.getPlans?.() ||
      window.SubscriptionService?.plans?.() ||
      []
    ).filter(
      (plan) =>
        plan &&
        plan.active !== false &&
        plan.hidden !== true &&
        !["internal", "trial"].includes(plan.id),
    );
  }
  function toDate(value) {
    if (!value) return null;
    const date =
      typeof value.toDate === "function" ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  // V242.38: the same plan paid by hand (Pix or monthly card) can be renewed from 7 days before
  // the due date. The server opens the same window (EARLY_RENEWAL_MS) and starts the new period
  // at the due date. During an administrative tolerance the due date has passed but access
  // remains, so payment stays open until the access ends.
  const RENEWAL_WINDOW_DAYS = 7,
    spDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
    renewalDate = (ms, withTime = false) => new Date(ms).toLocaleString("pt-BR", withTime
      ? { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }
      : { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });
  function renewalState(subscription, nowMs = Date.now()) {
    const s = subscription || {}, method = s.paymentMethodType;
    if (!["pix_monthly", "card_monthly"].includes(method) || s.hasPaidSubscription !== true || s.cancelAtPeriodEnd ||
      String(s.status || s.subscriptionStatus || "").toLowerCase() !== "active" ||
      globalThis.VeconiPlanCatalog?.legacyState?.(s)?.legacy || !plans().some((plan) => plan.id === s.planId)) return null;
    const due = toDate(s.currentPeriodEnd || s.expiresAt)?.getTime(), accessEnd = toDate(s.expiresAt)?.getTime();
    if (!Number.isFinite(due)) return null;
    const base = { planId: s.planId, billingCycle: s.billingCycle || "monthly", method, due,
      pending: Boolean(s.pendingCheckoutAttemptId || s.pendingPaymentMethodType) };
    if (due > nowMs) {
      const opensAt = due - RENEWAL_WINDOW_DAYS * DAY;
      return { ...base, phase: nowMs >= opensAt ? "due_soon" : "scheduled", opensAt,
        days: Math.round((Date.parse(spDay(due)) - Date.parse(spDay(nowMs))) / DAY) };
    }
    return Number.isFinite(accessEnd) && accessEnd > nowMs ? { ...base, phase: "tolerance", accessEnd } : null;
  }
  const renewalOpen = (renewal) => renewal?.phase === "due_soon" || renewal?.phase === "tolerance",
    renewalDueLabel = (renewal) => renewal.days <= 0 ? "vence hoje" : renewal.days === 1 ? "vence amanhã" : `vence em ${renewal.days} dias`,
    renewalButton = (renewal) => renewalOpen(renewal)
      ? `<button type="button" class="plan-manage-button plan-verify-payment plan-renew-button" data-renew-now>${icon(renewal.pending ? "qr-code" : "refresh-cw")} ${renewal.pending ? "Ver pagamento pendente" : "Pagar agora"}</button>`
      : "";
  // Opens the usual payment sheet; nothing is charged until the owner confirms it there.
  function startRenewal() {
    const renewal = renewalState(context().subscription);
    if (!renewalOpen(renewal)) return window.Utils?.toast?.("A renovação antecipada abre 7 dias antes do vencimento.", true);
    if (renewal.pending) return manageSubscription();
    openPaymentMethodModal({ planId: renewal.planId, billingCycle: renewal.billingCycle, quote: null, initialPaymentMethod: renewal.method });
  }
  const dateLabel = (value) =>
    toDate(value)?.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }) || "";
  function verifyPaymentButton(subscription={}) {
    const attemptId=["pix_monthly","card_monthly"].includes(subscription.pendingPaymentMethodType)?subscription.pendingCheckoutAttemptId:null;
    if(attemptId)return `<button type="button" class="plan-manage-button plan-verify-payment" ${subscription.pendingPaymentMethodType==="card_monthly"?'data-verify-monthly-card data-card-attempt-id':'data-verify-pix-payment data-pix-attempt-id'}="${esc(attemptId)}">${icon("refresh-cw")} Verificar pagamento</button>`;
    return subscription.pendingPaymentMethodType==="card"&&subscription.pendingPlanId?`<button type="button" class="plan-manage-button plan-verify-payment" data-verify-card-payment>${icon("refresh-cw")} Verificar assinatura</button><button type="button" class="plan-manage-button plan-cancel-pending" data-cancel-pending-card>${icon("x-circle")} Cancelar tentativa</button>`:"";
  }
  function changePayerEmailButton(subscription = {}) {
    return subscription.pendingPaymentMethodType === "card" &&
      subscription.pendingPlanId
      ? `<button type="button" class="plan-manage-button plan-change-payer" data-change-payer-email>${icon("mail")} Alterar e-mail do pagador</button>`
      : "";
  }
  function usage(ctx) {
    const db = window.DB?.carregar?.() || {},
      month = new Date().toISOString().slice(0, 7),
      limits = ctx.access.limits || ctx.business.limits || {};
    return [
      {
        label: "Produtos",
        value: (db.produtos || []).filter((item) => item.ativo !== false)
          .length,
        limit: limits.products,
      },
      {
        label: "Clientes",
        value: (db.clientes || []).filter((item) => item.ativo !== false)
          .length,
        limit: limits.clients,
      },
      {
        label: "Vendas no mês",
        value: (db.vendas || []).filter(
          (item) =>
            String(item.data || item.createdAt || "").slice(0, 7) === month,
        ).length,
        limit: limits.monthlySales,
      },
    ];
  }
  function usageMarkup(ctx) {
    if (!ctx.subscription.planId) return "";
    return `<section class="plan-usage"><h2>Uso atual</h2><div>${usage(ctx)
      .map((item) => {
        const finite = Number.isFinite(Number(item.limit)),
          percent = finite
            ? Math.min(
                100,
                (item.value / Math.max(1, Number(item.limit))) * 100,
              )
            : 0;
        return `<article><span><b>${esc(item.label)}</b><em>${item.value}${finite ? ` de ${Number(item.limit).toLocaleString("pt-BR")}` : " · ilimitado"}</em></span>${finite ? `<i><u style="--usage:${percent}%"></u></i>` : ""}</article>`;
      })
      .join("")}</div></section>`;
  }
  function stateHero(ctx, publicMode) {
    const legacy=globalThis.VeconiPlanCatalog?.legacyState?.(ctx.subscription);
    if(!publicMode&&legacy?.legacy){
      const name={essential:'Essencial anterior',professional:'Profissional anterior',premium:'Premium anterior'}[ctx.subscription.planId]||'Plano anterior';
      return `<section class="plan-state-hero ${legacy.active?'state-active':'state-expired'}"><span class="plan-state-badge">${legacy.active?'Período contratado preservado':'Período anterior encerrado'}</span><div class="plan-state-main"><div><h2>${esc(name)}</h2><p>${legacy.active?'Recursos anteriores mantidos até '+(dateLabel(legacy.paidThrough)||'a confirmação da data paga')+'.':'Seus dados continuam disponíveis para consulta.'}</p></div></div>${verifyPaymentButton(ctx.subscription)}<button type="button" class="plan-manage-button" data-manage-plan>Gerenciar assinatura</button></section>`;
    }
    if (publicMode || !ctx.subscription.planId)
      return `<section class="plan-state-hero state-trial"><span class="plan-state-badge">${icon("sparkles")} Teste grátis</span><div class="plan-state-main"><i>${icon("party-popper")}</i><div><h2>Comece com 7 dias para conhecer o app</h2><p>O teste é ativado na criação da empresa e não exige cartão.</p></div></div><div class="plan-state-note">${icon("info")} Depois do teste, seus dados ficam preservados no modo leitura até você escolher um plano.</div></section>`;
    if (ctx.internal)
      return `<section class="plan-state-hero state-internal"><span class="plan-state-badge">${icon("shield-check")} Conta interna</span><div class="plan-state-main"><i>${icon("crown")}</i><div><h2>Todos os recursos estão liberados</h2><p>Conta isenta de cobrança, sem vencimento e sem preço comercial associado.</p></div></div><div class="plan-state-note">${icon("circle-check")} Acesso interno confirmado pelo contexto da empresa.</div></section>`;
    const s = ctx.subscription,
      start = toDate(s.trialStartedAt || s.startedAt),
      end = toDate(s.trialEndsAt),
      trial = ["trial", "trialing"].includes(ctx.status),
      remaining = end
        ? Math.max(0, Math.ceil((end - Date.now()) / DAY))
        : Math.max(0, Number(ctx.access.daysRemaining || 0)),
      total =
        start && end
          ? Math.max(1, Math.ceil((end - start) / DAY))
          : Number(s.trialDays || 7),
      used = Math.max(0, total - remaining),
      percent = Math.min(100, (used / Math.max(1, total)) * 100);
    if (trial && remaining > 0)
      return `<section class="plan-state-hero state-trial"><span class="plan-state-badge">${icon("star")} Teste grátis ativo</span><div class="plan-state-main"><i>${icon("party-popper")}</i><div><h2>${remaining === 1 ? "Último dia do seu teste" : "Você está no período de teste"}</h2><p>Recursos do plano ${esc(ctx.access.effectivePlan?.name || "Profissional")} liberados até ${dateLabel(end) || "o fim do período"}.</p></div></div><div class="trial-facts"><span>${icon("gift")}<b>${total} dias grátis</b></span><span>${icon("clock-3")}<b>Faltam ${remaining} ${remaining === 1 ? "dia" : "dias"}</b></span></div><div class="trial-progress"><i><u style="--usage:${percent}%"></u></i><small>${used} de ${total} dias utilizados</small></div>${s.pendingPaymentMethodType?`<div class="plan-state-note warning">${icon("clock-3")} ${s.pendingPaymentMethodType==="pix_monthly"?"Aguardando confirmação do pagamento via Pix.":"Aguardando conclusão do checkout no Mercado Pago."}</div>${verifyPaymentButton(s)}${changePayerEmailButton(s)}`:`<div class="plan-state-note">${icon("info")} Após o teste, o app continua em <b>modo leitura</b> até você escolher um plano.</div>`}</section>`;
    const current = plans().find((plan) => plan.id === s.planId),
      period = dateLabel(
        s.currentPeriodEnd || s.nextBillingDate || s.nextPaymentDate,
      ),
      statusLabel =
        {
          active: "Assinatura ativa",
          payment_pending: "Pagamento via Pix pendente",
          past_due: "Pagamento pendente",
          grace_period: "Período de regularização",
          pending: "Pagamento em processamento",
          canceled: "Assinatura cancelada",
          expired: "Teste ou assinatura expirados",
          inactive: "Assinatura inativa",
          paused: "Assinatura pausada",
          suspended: "Assinatura suspensa",
        }[ctx.status] || "Status da assinatura",
      danger = [
        "past_due",
        "payment_pending",
        "canceled",
        "expired",
        "inactive",
        "paused",
        "suspended",
      ].includes(ctx.status),
      tone =
        ctx.status === "active"
          ? "state-active"
          : danger
            ? "state-expired"
            : "state-pending";
    const paymentMethod=s.paymentMethodType||s.pendingPaymentMethodType,
      paymentLabel=paymentMethod==="pix_monthly"?"Pix mensal":paymentMethod==="card_monthly"?"Cartão mensal":paymentMethod==="card"?"Cartão automático":"Mercado Pago";
    const renewal=ctx.status==="active"?renewalState(s):null,
      overdue=renewal?.phase==="tolerance",
      planName=esc(current?.name || s.planId || "Plano"),
      heroTitle=overdue?`${planName} venceu em ${esc(renewalDate(renewal.due))}`:renewal?.phase==="due_soon"?`${planName} ${renewalDueLabel(renewal)}`:`${planName} está ativo`,
      heroText=overdue?`Acesso liberado até ${esc(renewalDate(renewal.accessEnd,true))}. Pague agora para o app não ser bloqueado.`
        :renewal?.phase==="due_soon"?`Pague agora e o novo período começa em ${esc(renewalDate(renewal.due))}, sem perder nenhum dia.`
        :period?`Próximo período em ${period}.${renewal?.phase==="scheduled"?` Renovação antecipada a partir de ${esc(renewalDate(renewal.opensAt))}.`:""}`:"O acesso está liberado conforme o status confirmado no Firebase.";
    return `<section class="plan-state-hero ${overdue?"state-pending":tone}"><span class="plan-state-badge">${icon(overdue ? "clock-3" : ctx.status === "active" ? "badge-check" : danger ? "circle-alert" : "clock-3")} ${esc(overdue?"Pagamento em atraso":renewal?.phase==="due_soon"?"Renovação aberta":statusLabel)}</span><div class="plan-state-main"><i>${icon(ctx.status === "active" ? "gem" : danger ? "lock-keyhole" : "credit-card")}</i><div><h2>${ctx.status === "active" ? heroTitle : esc(statusLabel)}</h2><p>${ctx.status === "active" ? heroText : paymentMethod==="pix_monthly"?"Estamos aguardando a confirmação oficial do Mercado Pago.":"Seus dados permanecem preservados e disponíveis para consulta."}</p>${paymentMethod?`<small class="plan-payment-method">Pagamento: <b>${esc(paymentLabel)}</b></small>`:""}</div></div>${s.cancelAtPeriodEnd && period ? `<div class="plan-state-note warning">${icon("calendar-x")} Cancelamento agendado para ${period}.</div>` : ctx.access.readOnly ? `<div class="plan-state-note warning">${icon("eye")} O app está em modo leitura. Regularize ou escolha um plano para voltar a criar dados.</div>` : ctx.status==="pending" ? `<div class="plan-state-note warning">${icon("clock-3")} Confirme o pagamento ou cancele esta tentativa antes de iniciar outra.</div>` : `<div class="plan-state-note">${icon("circle-check")} Status confirmado pela assinatura da empresa.</div>`}${renewalButton(renewal)}${verifyPaymentButton(s)}${changePayerEmailButton(s)}<button type="button" class="plan-manage-button" data-manage-plan>${icon("settings-2")} Gerenciar assinatura</button></section>`;
  }
  let billingPeriod = 'monthly';
  const priceFrames = new WeakMap();
  function planFeatures(plan) {
    const catalog=globalThis.VeconiPlanCatalog;
    const keys=catalog?.tiers[plan.id]||Object.keys(plan.features||{});
    return (plan.id==='professional'?'<li class="plan-inherits">Tudo do Essencial, mais:</li>':plan.id==='premium'?'<li class="plan-inherits">Tudo do Gestão, mais:</li>':'')+keys.map(key=>'<li>'+icon('circle-check')+' '+esc(catalog?.labels[key]||featureLabels[key]||key)+'</li>').join('')+(plan.id==='essential'?'<li class="plan-exclusion">Sem acesso ao módulo Financeiro. Disponível no Gestão e Pro.</li>':'');
  }
  function planCard(plan, ctx, publicMode) {
    const current=ctx.status==='active'&&ctx.subscription.planId===plan.id&&!globalThis.VeconiPlanCatalog?.legacyState?.(ctx.subscription)?.legacy,
      renew=current&&!publicMode&&!ctx.internal&&renewalOpen(renewalState(ctx.subscription));
    const value=billingPeriod==='yearly'?plan.yearlyPrice/12:plan.monthlyPrice;
    return `<article class="plan-offer ${current?'is-current':''} ${plan.recommended?'is-popular':''}" data-plan-card="${esc(plan.id)}" aria-label="${esc(plan.name)}">${plan.recommended?'<span class="plan-popular">Mais escolhido</span>':''}<header><i>${icon(plan.id==='essential'?'store':plan.id==='professional'?'gem':'crown')}</i><div><h2>${esc(plan.name)}</h2><p>${esc(plan.summary)}</p></div></header><div class="plan-offer-price"><small>R$</small><b data-price-value data-value="${value}">${value.toFixed(2).replace('.',',')}</b><span>/mês</span></div><small class="plan-year-price" data-period-note>${billingPeriod==='yearly'?'Cobrado '+money(plan.yearlyPrice)+'/ano':'Cobrança mensal'}</small>${current?'<em class="plan-current">Plano atual · preço contratado preservado</em>':''}<ul>${planFeatures(plan)}</ul>${plan.id==='premium'?'<p class="plan-future-note">Terminal de teste disponível em ambientes autorizados. Cielo e emissão fiscal/SEFAZ: em breve, não incluídas como serviço já ativo.</p>':''}<button type="button" class="plan-select ${plan.recommended?'primary':''}" ${ctx.internal?'disabled':renew?'data-renew-now':current?'data-manage-plan':'data-plan-cta="'+esc(plan.id)+'"'}>${ctx.internal?'Conta isenta de cobrança':publicMode?'Criar minha conta':renew?'Renovar agora':current?'Gerenciar assinatura':'Escolher '+esc(plan.name)}</button></article>`;
  }
  function setBillingPeriod(period, scope) {
    billingPeriod=period==='yearly'?'yearly':'monthly';couponQuote=null;
    const feedback=$('[data-coupon-feedback]',scope);if(feedback)feedback.innerHTML='';
    const cycle=$('[data-coupon-cycle]',scope);if(cycle)cycle.value=billingPeriod;
    $$('[data-billing-period]',scope).forEach(button=>{const selected=button.dataset.billingPeriod===billingPeriod;button.setAttribute('aria-pressed',String(selected));button.classList.toggle('active',selected);});
    for(const plan of plans()){
      const card=$('[data-plan-card="'+plan.id+'"]',scope);if(!card)continue;
      const el=$('[data-price-value]',card),to=billingPeriod==='yearly'?plan.yearlyPrice/12:plan.monthlyPrice,from=Number(el.dataset.value),started=performance.now();
      cancelAnimationFrame(priceFrames.get(el));
      const draw=now=>{const t=matchMedia('(prefers-reduced-motion: reduce)').matches?1:Math.min(1,(now-started)/360),value=from+(to-from)*(1-Math.pow(1-t,3));el.dataset.value=value;el.textContent=value.toFixed(2).replace('.',',');if(t<1&&el.isConnected)priceFrames.set(el,requestAnimationFrame(draw));};
      priceFrames.set(el,requestAnimationFrame(draw));
      $('[data-period-note]',card).textContent=billingPeriod==='yearly'?'Cobrado '+money(plan.yearlyPrice)+'/ano':'Cobrança mensal';
    }
  }
  function couponBox(available, ctx, publicMode) {
    if (publicMode || ctx.internal) return "";
    return `<details class="plan-coupon" ${couponQuote ? "open" : ""}><summary>${icon("ticket-percent")}<span><b>Possui um cupom?</b><small>Validação segura no servidor.</small></span>${icon("chevron-down")}</summary><div><label>Código<input data-coupon-code maxlength="40" autocomplete="off" value="${esc(couponQuote?.code || "")}" placeholder="DIGITE O CÓDIGO"></label><label>Plano<select data-coupon-plan>${available.map((plan) => `<option value="${esc(plan.id)}" ${couponQuote?.planId === plan.id ? "selected" : ""}>${esc(plan.name)}</option>`).join("")}</select></label><label>Periodicidade<select data-coupon-cycle><option value="monthly">Mensal</option><option value="yearly" ${couponQuote?.billingCycle === "yearly" ? "selected" : ""}>Anual</option></select></label><button type="button" data-apply-coupon>Aplicar cupom</button><div data-coupon-feedback>${couponQuote ? couponSummary(couponQuote) : ""}</div></div></details>`;
  }
  function couponSummary(quote) {
    return `<section class="coupon-applied">${icon("badge-check")}<div><b>${esc(quote.code)} aplicado</b><p>De <s>${money(quote.originalPrice)}</s> por <strong>${money(quote.discountedPrice)}</strong></p><small>${esc(quote.durationLabel || "Condição validada")}</small></div><button type="button" data-remove-coupon>Remover</button></section>`;
  }
  function render(renderOptions = {}) {
    options = renderOptions;
    const ctx = context(),
      publicMode = Boolean(renderOptions.publicMode),
      available = plans(),
      showBack = publicMode || renderOptions.authMode;
    return `<section class="plans-page-v2 ${publicMode ? "public-plans-page" : ""}" data-plans-root><header class="plans-page-heading">${showBack ? `<button type="button" data-plans-back aria-label="Voltar">${icon("arrow-left")}</button>` : ""}<div><h1>Planos</h1><p>Escolha o plano ideal para continuar usando o app.</p></div></header>${stateHero(ctx, publicMode)}${usageMarkup(ctx)}<div class="plan-billing-switch" role="group" aria-label="Periodicidade da cobrança"><button type="button" data-billing-period="monthly" aria-pressed="${billingPeriod==='monthly'}" class="${billingPeriod==='monthly'?'active':''}">Mensal</button><button type="button" data-billing-period="yearly" aria-pressed="${billingPeriod==='yearly'}" class="${billingPeriod==='yearly'?'active':''}">Anual <span>Economize 20%</span></button></div><section class="plan-offers" data-plans-carousel role="region" aria-label="Planos disponíveis">${available.map((plan) => planCard(plan, ctx, publicMode)).join("")}</section><div class="plan-indicators" role="group" aria-label="Navegar entre planos">${available.map((plan, index) => `<button type="button" data-plan-indicator="${index}" aria-label="Mostrar ${esc(plan.name)}"></button>`).join("")}</div><button class="plan-compare-button" type="button" data-full-comparison>${icon("list-checks")} Comparar todos os recursos</button>${couponBox(available, ctx, publicMode)}<section class="plan-faq"><h2>${icon("circle-help")} Dúvidas frequentes</h2>${[
      [
        "O que acontece quando o teste acaba?",
        "Seus dados são preservados e o app passa para modo leitura até a contratação.",
      ],
      [
        "Posso trocar depois?",
        "A mudança depende das opções disponíveis na assinatura e mantém os dados da empresa.",
      ],
      [
        "Como o pagamento é confirmado?",
        "O Mercado Pago processa a cobrança e o Firebase recebe o status oficial pelo backend.",
      ],
    ]
      .map(
        ([q, a]) =>
          `<details><summary>${esc(q)}${icon("chevron-down")}</summary><p>${esc(a)}</p></details>`,
      )
      .join(
        "",
      )}</section><p class="plan-payment-note">${icon("shield-check")} Pagamento processado com segurança pelo Mercado Pago. O aplicativo usa o status oficial do Firebase.</p>${publicMode ? '<div class="public-plan-actions"><button data-public-register>Começar teste grátis</button><button data-public-login>Entrar na minha conta</button></div>' : ""}</section>`;
  }
  function fullComparison() {
    const legacy=globalThis.VeconiPlanCatalog?.legacyState?.(context().subscription);
    const available = [...(legacy?.legacy?[{id:'legacy',name:'Seu plano anterior',features:legacy.features}]:[]),...plans()],
      features = Object.keys(globalThis.VeconiPlanCatalog?.labels || featureLabels).filter(key=>!globalThis.VeconiPlanCatalog?.aliases[key]),
      root = $("#modal");
    if (!root) return;
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal plan-comparison-sheet"><header class="modal-head"><div><h3>Comparação completa</h3><small>Recursos conforme a configuração atual.</small></div><button class="icon-btn mobile-icon-button" data-close-comparison>${icon("x")}</button></header><div class="modal-body"><div class="plan-comparison-table comparison-limit-row ${legacy?.legacy?'has-legacy':''}"><header><b>Recurso</b>${available.map((plan) => `<b>${esc(plan.name)}</b>`).join("")}</header>${features.map((feature) => `<p><span>${esc(globalThis.VeconiPlanCatalog?.labels[feature]||featureLabels[feature]||feature)}</span>${available.map((plan) => `<i>${plan.features?.[feature] ? icon("check") : "—"}</i>`).join("")}</p>`).join("")}</div></div></section></div>`;
    $("[data-close-comparison]", root).onclick = () => (root.innerHTML = "");
    window.lucide?.createIcons();
  }
  function openProModal(feature, decision = {}) {
    const required=globalThis.VeconiPlanCatalog?.requiredPlan(feature),name=globalThis.VeconiPlanCatalog?.plans[required]?.name;
    const detail = name ? {title:(globalThis.VeconiPlanCatalog.labels[globalThis.VeconiPlanCatalog.normalizeFeature(feature)]||"Este recurso")+" está no plano "+name,text:"Conheça o plano "+name+" para usar este recurso. Seus dados continuam preservados.",benefits:["Disponível a partir do "+name,"Sem apagar os dados da empresa"]} : proDetails[feature] || {
        title: "Recurso disponível em outro plano",
        text: "Seus dados existentes continuam preservados.",
        benefits: ["Mais recursos", "Dados preservados", "Consulta liberada"],
      },
      root = $("#modal");
    if (!root) return;
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal pro-feature-modal"><header class="modal-head"><div><h3>${esc(detail.title)}</h3><small>Seu acesso atual não inclui esta ação.</small></div><button class="icon-btn mobile-icon-button" data-close-pro>${icon("x")}</button></header><div class="modal-body"><p>${esc(detail.text)}</p>${decision.kind === "limit" ? `<p>Limite atual: <b>${esc(decision.limit)}</b>. Uso: <b>${esc(decision.current || 0)}</b>.</p>` : ""}<ul>${detail.benefits.map((item) => `<li>${icon("circle-check")} ${esc(item)}</li>`).join("")}</ul></div><footer class="modal-foot"><button class="btn btn-light mobile-button" data-close-pro>Agora não</button><button class="btn btn-primary mobile-button primary" data-pro-plans>Ver planos</button></footer></section></div>`;
    $$("[data-close-pro]", root).forEach(
      (button) => (button.onclick = () => (root.innerHTML = "")),
    );
    $("[data-pro-plans]", root).onclick = () => {
      root.innerHTML = "";
      window.Router?.ir?.("planos");
    };
    window.lucide?.createIcons();
  }
  function manageSubscription() {
    const ctx = context(),
      subscription=ctx.subscription||{},
      renewal=ctx.status==="active"?renewalState(subscription):null,
      pendingPixId=subscription.pendingPaymentMethodType==="pix_monthly"?subscription.pendingCheckoutAttemptId:null,
      root = $("#modal");
    if (!root) return;
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal plan-manage-sheet"><header class="modal-head"><div><h3>Gerenciar assinatura</h3><small>Status: ${esc(ctx.status)}</small></div><button class="icon-btn mobile-icon-button" data-close-billing>${icon("x")}</button></header><div class="modal-body">${pendingPixId?`<button type="button" data-view-pending-pix>${icon("qr-code")} Ver Pix aguardando pagamento</button>`:""}${subscription.pendingPaymentMethodType==="card"&&subscription.pendingPlanId?`<button type="button" data-manage-change-payer>${icon("mail")} Alterar e-mail do pagador</button><button type="button" data-cancel-pending-card>${icon("x-circle")} Cancelar tentativa de cartão</button>`:""}${renewalOpen(renewal)&&!renewal.pending?`<button type="button" data-renew-pix>${icon("refresh-cw")} Renovar agora por ${renewal.method==="card_monthly"?"cartão":"Pix"}</button>`:renewal?.phase==="scheduled"?`<p class="plan-renewal-hint">${icon("calendar-clock")} Renovação antecipada a partir de ${esc(renewalDate(renewal.opensAt))}.</p>`:""}<button type="button" data-resume-checkout>${icon("credit-card")} Retomar pagamento</button><button type="button" data-refresh-subscription>${icon("refresh-cw")} Atualizar do Firebase</button><button type="button" data-reconcile-subscription>${icon("cloud-cog")} Conferir com Mercado Pago</button>${!ctx.internal && ctx.status === "active"&&subscription.paymentMethodType==="card" ? `<button type="button" class="danger" data-cancel-subscription>${icon("calendar-x")} Solicitar cancelamento</button>` : ""}</div></section></div>`;
    $$("[data-close-billing]", root).forEach(
      (button) => (button.onclick = () => (root.innerHTML = "")),
    );
    $("[data-resume-checkout]", root).onclick = async (event) => {
      const button=event.currentTarget;
      button.disabled=true;
      try {
        const result=await window.SubscriptionService.resumeCheckout();
        if(!button.isConnected)return;
        const payment=result?.pix||result?.card;
        const plan=payment&&window.SubscriptionService.getPlans().find(item=>item.id===payment.planId);
        if(plan&&result.pix)return openPixModal({pix:result.pix,plan,billingCycle:payment.billingCycle,quote:null});
        if(plan&&result.card)return openCardStatusModal({card:result.card,plan,billingCycle:payment.billingCycle,quote:null});
        if(result?.checkoutUrl)return location.assign(result.checkoutUrl);
        if(result?.closed)return window.Utils?.toast?.("O pagamento anterior foi encerrado. Você pode escolher como pagar novamente.");
        throw Error("Nenhum pagamento disponível para retomar.");
      } catch(error) {
        if(button.isConnected)window.Utils?.toast?.(error.message||"Não foi possível retomar o pagamento agora.",true);
      } finally {
        if(button.isConnected)button.disabled=false;
      }
    };
    $("[data-refresh-subscription]", root).onclick = (event) =>
      runSubscriptionAction(
        event.currentTarget,
        () => window.SubscriptionService.syncSubscriptionStatus(),
        "Assinatura atualizada pelo Firebase.",
        root,
      );
    $("[data-reconcile-subscription]", root).onclick = (event) =>
      runSubscriptionAction(
        event.currentTarget,
        () =>
          window.SubscriptionService.syncSubscriptionStatus({
            reconcileProvider: true,
          }),
        "Conferência concluída.",
        root,
      );
    $("[data-cancel-subscription]", root)?.addEventListener("click", () =>
      confirmCancellation(root),
    );
    $('[data-renew-pix]',root)?.addEventListener('click',()=>{root.innerHTML="";startRenewal();});
    $('[data-manage-change-payer]',root)?.addEventListener('click',()=>changePendingPayerEmail());
    $('[data-cancel-pending-card]',root)?.addEventListener('click',event=>runSubscriptionAction(event.currentTarget,()=>window.SubscriptionService.cancelPendingBillingAttempt(),'Tentativa cancelada com segurança.',root));
    const panel=root.querySelector('.plan-manage-sheet'),origin=window.TeamAccess?.captureSession?.();
    void window.SubscriptionService.getBillingCheckoutConfig({catalogOnly:true}).then(config=>{
      if(!panel?.isConnected||origin!==window.TeamAccess?.captureSession?.())return;
      const pending=config.migrationReservation;if(!pending?.requiresVerification)return;
      const note=document.createElement('section');note.className='plan-state-note warning';
      note.innerHTML='<div><b>Contratação anterior interrompida</b><p>Verifique a tentativa antes de contratar novamente. Esta verificação não cria pagamento nem cancela seu contrato.</p><button type="button" class="btn btn-light mobile-button" data-recover-migration>Verificar tentativa interrompida</button><p data-recovery-result role="status"></p></div>';
      panel.querySelector('.modal-body')?.prepend(note);
      const button=note.querySelector('[data-recover-migration]'),status=note.querySelector('[data-recovery-result]');
      button.onclick=async()=>{
        if(!window.confirm('Verificar no provedor se a tentativa anterior falhou sem criar cobrança? Nenhum pagamento será iniciado.'))return;
        button.disabled=true;button.textContent='Verificando…';status.textContent='Consultando a tentativa anterior.';
        try{
          if(origin!==window.TeamAccess?.captureSession?.())throw Error('Sua conta ou empresa mudou. Reabra a assinatura.');
          const result=await window.FirebaseCallable('createSubscription',{companyId:ctx.businessId||window.BusinessContext?.get?.().businessId,catalogVersion:2,action:'recover_failed_migration',operationId:pending.operationId,confirmed:true});
          if(!panel.isConnected||origin!==window.TeamAccess?.captureSession?.())return;
          if((result.data??result).status!=='reservation_released')throw Error('A verificação não liberou uma nova tentativa. Preserve os dados e procure o suporte.');
          status.textContent='Tentativa anterior verificada e preservada. Você pode fechar esta janela, escolher o plano e conferir o novo valor antes de pagar. Nenhuma cobrança foi criada.';button.textContent='Verificação concluída';
        }catch(error){if(panel.isConnected&&origin===window.TeamAccess?.captureSession?.()){status.textContent=error.message||'Não foi possível verificar agora. Nenhuma nova cobrança foi criada.';status.setAttribute('role','alert');button.disabled=false;button.textContent='Verificar novamente';}}
      };
    }).catch(error=>{if(panel?.isConnected&&origin===window.TeamAccess?.captureSession?.()){const note=document.createElement('p');note.setAttribute('role','status');note.textContent='Não foi possível consultar tentativas anteriores. Reabra Gerenciar assinatura para tentar novamente.';panel.querySelector('.modal-body')?.prepend(note);}});
    $('[data-view-pending-pix]',root)?.addEventListener('click',async event=>{event.currentTarget.disabled=true;try{const result=await window.SubscriptionService.checkPixCheckout(pendingPixId),plan=plans().find(item=>item.id===(subscription.pendingPlanId||subscription.planId));if(!plan)throw Error('Plano da cobrança não encontrado.');openPixModal({pix:result.pix,plan,billingCycle:subscription.pendingBillingCycle||'monthly',quote:null})}catch(error){window.Utils?.toast?.(error.message||'Não foi possível abrir o Pix.',true);event.currentTarget.disabled=false}});
    window.lucide?.createIcons();
  }
  function changePendingPayerEmail(initialPayerError = null) {
    const ctx = context(),
      subscription = ctx.subscription || {},
      planId = subscription.pendingPlanId;
    if (!planId) return;
    const root = $("#modal");
    if (root) root.innerHTML = "";
    openPaymentMethodModal({
      planId,
      billingCycle: subscription.pendingBillingCycle || "monthly",
      quote: null,
      couponCode: subscription.pendingDiscount?.couponCodeSnapshot || null,
      initialPaymentMethod: "card",
      initialBillingPayerEmail:
        subscription.pendingBillingPayerEmail || null,
      initialPayerError,
    });
  }
  async function runSubscriptionAction(button, action, message, root) {
    button.disabled = true;
    try {
      await action();
      window.Utils?.toast?.(message);
      root.innerHTML = "";
      window.Router?.render?.();
      dispatchEvent(new HashChangeEvent("hashchange"));
    } catch (error) {
      window.Utils?.toast?.(
        error.message || "Não foi possível concluir.",
        true,
      );
    } finally {
      button.disabled = false;
    }
  }
  async function verifyPendingPix(button) {
    const operationId=String(button?.dataset?.pixAttemptId||"");
    if(!operationId)return;
    button.disabled=true;
    try{
      const result=await window.SubscriptionService.checkPixCheckout(operationId,{reconcileProvider:true}),approved=result?.pix?.status==="payment_approved";
      window.Utils?.toast?.(approved?"Pagamento confirmado. Plano atualizado.":"O Mercado Pago ainda não confirmou este Pix.");
      window.Router?.render?.();
      dispatchEvent(new HashChangeEvent("hashchange"));
    }catch(error){window.Utils?.toast?.(error.message||"Não foi possível verificar o pagamento agora.",true)}finally{if(button.isConnected)button.disabled=false}
  }
  async function verifyPendingMonthlyCard(button){
    const operationId=String(button?.dataset?.cardAttemptId||'');if(!operationId)return;button.disabled=true;
    try{const result=await window.SubscriptionService.checkCardCheckout(operationId,{reconcileProvider:true}),card=result?.card,approved=card?.status==='payment_approved';if(approved){window.Utils?.toast?.('Pagamento confirmado. Plano atualizado.');window.Router?.render?.();dispatchEvent(new HashChangeEvent('hashchange'))}else{const plan=plans().find(item=>item.id===card?.planId);if(plan)openCardStatusModal({card,plan,billingCycle:card.billingCycle||'monthly',quote:null,billingPayerEmail:null,couponCode:card.couponSnapshot?.couponCodeSnapshot||null})}}
    catch(error){window.Utils?.toast?.(error.message||'Não foi possível verificar o pagamento agora.',true)}finally{if(button.isConnected)button.disabled=false}
  }
  function confirmCancellation(root) {
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal plan-confirm-cancel"><header class="modal-head"><h3>Solicitar cancelamento?</h3></header><div class="modal-body"><p>O acesso seguirá o status devolvido pelo Mercado Pago. Seus dados não serão apagados.</p></div><footer class="modal-foot"><button class="btn btn-light mobile-button" data-cancel-no>Voltar</button><button class="btn btn-danger mobile-button" data-cancel-yes>Confirmar</button></footer></section></div>`;
    $("[data-cancel-no]", root).onclick = manageSubscription;
    $("[data-cancel-yes]", root).onclick = (event) =>
      runSubscriptionAction(
        event.currentTarget,
        () => window.SubscriptionService.requestCancellation(),
        "Cancelamento solicitado.",
        root,
      );
  }
  let disposePlanCarousel = () => {};
  function bindPlanCarousel(scope) {
    disposePlanCarousel();
    const carousel = $("[data-plans-carousel]", scope),
      cards = $$("[data-plan-card]", scope),
      dots = $$("[data-plan-indicator]", scope);
    if (!carousel || !cards.length) return;
    let selected = Math.max(0, cards.findIndex(card => card.classList.contains("is-popular"))),
      frame = 0, disposed = false;
    const mobile = () => getComputedStyle(carousel).display === "flex";
    const mark = index => {
      selected = index;
      dots.forEach((dot, i) => {
        dot.classList.toggle("active", i === index);
        if (i === index) dot.setAttribute("aria-current", "true");
        else dot.removeAttribute("aria-current");
      });
    };
    const select = (index, immediate = false) => {
      index = Math.max(0, Math.min(cards.length - 1, index));
      if (!mobile()) return;
      mark(index);
      const viewport = carousel.getBoundingClientRect(), card = cards[index].getBoundingClientRect();
      carousel.scrollTo({
        left: carousel.scrollLeft + card.left + card.width / 2 - viewport.left - carousel.clientWidth / 2,
        behavior: immediate || matchMedia('(prefers-reduced-motion: reduce)').matches ? "instant" : "smooth",
      });
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!carousel.isConnected || !mobile()) return;
        const viewport = carousel.getBoundingClientRect(), center = viewport.left + carousel.clientWidth / 2;
        mark(cards.reduce((best, card, i) => {
          const rect = card.getBoundingClientRect(), distance = Math.abs(rect.left + rect.width / 2 - center);
          return distance < best.distance ? {i, distance} : best;
        }, {i: 0, distance: Infinity}).i);
      });
    };
    const onKey = event => {
      if (!mobile() || (event.target !== carousel && !event.target.matches('[data-plan-indicator]'))) return;
      const next = {ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: cards.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(next);
      if (event.target !== carousel) dots[selected]?.focus({preventScroll: true});
    };
    const onFocus = event => {
      const card = event.target.closest('[data-plan-card]');
      if (card) select(cards.indexOf(card));
    };
    const layout = () => {
      if (disposed) return;
      if (!carousel.isConnected) { dispose(); return; }
      carousel.tabIndex = mobile() ? 0 : -1;
      if (mobile()) { carousel.setAttribute('aria-roledescription', 'carrossel'); select(selected, true); }
      else { carousel.removeAttribute('aria-roledescription'); carousel.scrollLeft = 0; }
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(layout) : null;
    const dispose = () => {
      disposed = true; observer?.disconnect(); cancelAnimationFrame(frame);
      carousel.removeEventListener('scroll', onScroll);
      carousel.removeEventListener('focusin', onFocus);
      scope.removeEventListener('keydown', onKey);
    };
    disposePlanCarousel = dispose;
    carousel.addEventListener('scroll', onScroll, {passive: true});
    carousel.addEventListener('focusin', onFocus);
    scope.addEventListener('keydown', onKey);
    dots.forEach((dot, index) => { dot.onclick = () => select(index); });
    mark(selected);
    observer?.observe(carousel);
    requestAnimationFrame(layout);
  }
  function bind(root = document, bindOptions = {}) {
    options = { ...options, ...bindOptions };
    const scope = $("[data-plans-root]", root) || root;
    $$("[data-billing-period]",scope).forEach(button=>button.onclick=()=>setBillingPeriod(button.dataset.billingPeriod,scope));
    $("[data-coupon-cycle]",scope)?.addEventListener("change",event=>setBillingPeriod(event.target.value,scope));
    if (scope.dataset?.plansBound) return;
    scope.dataset.plansBound = "true";
    bindPlanCarousel(scope);
    $("[data-full-comparison]", scope)?.addEventListener(
      "click",
      fullComparison,
    );
    $$("[data-plan-cta]", scope).forEach(
      (button) => (button.onclick = () => selectPlan(button, scope)),
    );
    $$("[data-manage-plan]", scope).forEach(
      (button) => (button.onclick = manageSubscription),
    );
    $$("[data-renew-now]", scope).forEach((button) => (button.onclick = startRenewal));
    $$("[data-change-payer-email]", scope).forEach(
      (button) => (button.onclick = () => changePendingPayerEmail()),
    );
    $("[data-verify-pix-payment]",scope)?.addEventListener("click",event=>verifyPendingPix(event.currentTarget));
    $("[data-verify-monthly-card]",scope)?.addEventListener("click",event=>verifyPendingMonthlyCard(event.currentTarget));
    $("[data-verify-card-payment]",scope)?.addEventListener("click",event=>runSubscriptionAction(event.currentTarget,()=>window.SubscriptionService.syncSubscriptionStatus({reconcileProvider:true}),'Conferência concluída.',$("#modal")||scope));
    $("[data-cancel-pending-card]",scope)?.addEventListener("click",event=>runSubscriptionAction(event.currentTarget,()=>window.SubscriptionService.cancelPendingBillingAttempt(),'Tentativa cancelada com segurança.',$("#modal")||scope));
    $("[data-apply-coupon]", scope)?.addEventListener("click", (event) =>
      applyCoupon(event.currentTarget, scope),
    );
    bindCouponRemoval(scope);
    const payerMismatchReturn = consumePayerMismatchReturn();
    if (payerMismatchReturn)
      queueMicrotask(() =>
        changePendingPayerEmail(
          "O e-mail usado no Mercado Pago é diferente do e-mail informado para cobrança.",
        ),
      );
    else queueMicrotask(() => void reconcileCardCheckoutReturn());
    $("[data-plans-back]", scope)?.addEventListener("click", () =>
      options.onBack?.(),
    );
    $("[data-public-register]", scope)?.addEventListener("click", () =>
      options.onRegister?.(),
    );
    $("[data-public-login]", scope)?.addEventListener("click", () =>
      options.onLogin?.(),
    );
    window.lucide?.createIcons();
  }
  async function selectPlan(button, scope) {
    const legacy=globalThis.VeconiPlanCatalog?.legacyState?.(context().subscription);
    if(legacy?.needsReview){window.Utils?.toast?.('Precisamos confirmar a data do seu período pago antes da troca.',true);return;}
    if(legacy?.legacy){
      const consent=document.createElement('div');consent.className='modal';
      consent.innerHTML='<div class="modal-bg"><section class="modal-box mobile-modal"><header class="modal-head"><h3>Trocar para um novo plano?</h3></header><div class="modal-body"><p>Sua assinatura atual permanece ativa enquanto o novo pagamento estiver pendente. Após a confirmação, o novo plano e seus recursos entram em vigor; só então encerraremos a recorrência antiga.</p><p>Uma nova cobrança será feita pelo plano escolhido. O período já pago não gera crédito automático. Se houver atraso no cancelamento, informaremos a pendência.</p><button type="button" class="btn btn-light" data-cancel>Cancelar</button><button type="button" class="btn btn-primary" data-accept>Escolher pagamento</button></div></section></div>';
      document.body.appendChild(consent);
      const accepted=await new Promise(resolve=>{consent.querySelector('[data-cancel]').onclick=()=>resolve(false);consent.querySelector('[data-accept]').onclick=()=>resolve(true);});
      consent.remove();if(!accepted)return;
    }
    if (options.publicMode) return options.onRegister?.();
    const planId=button.dataset.planCta,
      billingCycle=billingPeriod,
      quote=couponQuote?.planId===planId&&couponQuote?.billingCycle===billingCycle?couponQuote:null;
    openPaymentMethodModal({planId,billingCycle,quote});
  }
  function closePixWatcher(){pixUnsubscribe?.();pixUnsubscribe=null}
  function removeCardChallengeListener(){if(cardChallengeListener)window.removeEventListener('message',cardChallengeListener);cardChallengeListener=null}
  async function destroyCardBrick(){removeCardChallengeListener();const controller=cardBrickController;cardBrickController=null;if(controller?.unmount)await controller.unmount().catch(()=>{})}
  function loadScript(id,src,attributes={}){
    const existing=document.getElementById(id);if(existing)return existing.dataset.loaded==='true'?Promise.resolve(existing):new Promise((resolve,reject)=>{existing.addEventListener('load',()=>resolve(existing),{once:true});existing.addEventListener('error',reject,{once:true})});
    return new Promise((resolve,reject)=>{const script=document.createElement('script');script.id=id;script.src=src;script.async=true;Object.entries(attributes).forEach(([key,value])=>script.setAttribute(key,value));script.onload=()=>{script.dataset.loaded='true';resolve(script)};script.onerror=()=>reject(Error('Não foi possível carregar o checkout seguro do Mercado Pago.'));document.head.appendChild(script)});
  }
  async function mercadoPagoDeviceId({required=false}={}){
    let timeout;
    try{
      if(!window.MP_DEVICE_SESSION_ID)await Promise.race([
        loadScript('mercado-pago-security','https://www.mercadopago.com/v2/security.js',{view:'checkout'}),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('A verificação segura do dispositivo demorou. Tente novamente ou escolha Pix.')),8000)})
      ]);
      for(let attempt=0;attempt<30&&!window.MP_DEVICE_SESSION_ID;attempt+=1)await new Promise(resolve=>setTimeout(resolve,100));
      const id=window.MP_DEVICE_SESSION_ID;
      if(id==null||id===''){if(required)throw Error('A verificação segura do dispositivo não foi concluída. Tente novamente ou escolha Pix.');return null;}
      if(typeof id!=='string'||id.length<8||id.length>2048||!/^[\x21-\x7e]+$/.test(id))throw Error('A verificação segura do dispositivo é inválida. Tente novamente ou escolha Pix.');
      return id;
    }finally{clearTimeout(timeout);}
  }
  async function mercadoPagoBrick(publicKey){
    if(!window.MercadoPago)await loadScript('mercado-pago-sdk','https://sdk.mercadopago.com/js/v2');
    if(!window.MercadoPago)throw Error('O checkout seguro do Mercado Pago não foi carregado.');
    return new window.MercadoPago(publicKey,{locale:'pt-BR'}).bricks();
  }
  function pixImage(value){if(!value)return"";return value.startsWith("data:")?value:`data:image/png;base64,${value}`}
  function pixStatusView(pix,plan,billingCycle,quote){
    const status=String(pix?.status||"payment_pending"),approved=status==="payment_approved",expired=status==="expired",failed=["canceled","failed"].includes(status),review=status==="payment_review_required",expires=pix?.expiresAt?new Date(pix.expiresAt):null,expiresLabel=expires&&!Number.isNaN(expires.getTime())?expires.toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):"",couponCode=quote?.code||pix?.couponSnapshot?.couponCodeSnapshot||"";
    if(approved)return `<div class="modal-bg"><section class="modal-box mobile-modal plan-pix-sheet plan-pix-result success"><header>${icon("circle-check-big")}<h3>Pagamento confirmado</h3><p>Seu plano ${esc(plan.name)} está ativo.</p></header><button class="btn btn-primary mobile-button primary" data-pix-finish>Começar a usar</button></section></div>`;
    if(review)return `<div class="modal-bg"><section class="modal-box mobile-modal plan-pix-sheet plan-pix-result expired"><header>${icon("shield-alert")}<h3>Pagamento em análise</h3><p>Uma cobrança anterior substituída foi paga. Não renovamos duas vezes automaticamente; o suporte fará a conferência segura.</p></header><button class="btn btn-light mobile-button" data-pix-close>Fechar</button></section></div>`;
    if(expired||failed)return `<div class="modal-bg"><section class="modal-box mobile-modal plan-pix-sheet plan-pix-result expired"><header>${icon(expired?"clock-alert":"circle-alert")}<h3>${expired?"Pix expirado":"Não foi possível gerar o Pix"}</h3><p>${expired?"Esta cobrança não pode mais ser paga. Gere um novo Pix seguro.":"A cobrança anterior falhou e não ativou o plano. Você pode tentar novamente com segurança."}</p>${couponCode?`<small>O cupom ${esc(couponCode)} será validado novamente.</small>`:""}</header><button class="btn btn-primary mobile-button primary" data-pix-regenerate>Gerar novo Pix</button><button class="btn btn-light mobile-button" data-pix-close>Agora não</button></section></div>`;
    return `<div class="modal-bg"><section class="modal-box mobile-modal plan-pix-sheet" aria-labelledby="pix-title"><header class="modal-head"><div><h3 id="pix-title">Pagar com Pix</h3><small>${esc(plan.name)} · ${billingCycle==="yearly"?"renovação anual":"pagamento mensal"}</small></div><button class="icon-btn mobile-icon-button" data-pix-close aria-label="Fechar">${icon("x")}</button></header><div class="modal-body"><section class="plan-payment-summary"><span>Preço original</span><b>${money(pix.originalAmount)}</b>${couponCode?`<small>Cupom ${esc(couponCode)} · desconto de ${money(pix.discountAmount)}</small>`:""}<strong>Total ${money(pix.finalAmount)}</strong></section><div class="plan-pix-qr"><img src="${esc(pixImage(pix.qrCodeBase64))}" alt="QR Code Pix gerado pelo Mercado Pago"><p>Escaneie pelo aplicativo do seu banco</p></div><button class="btn btn-primary mobile-button primary plan-pix-copy" data-copy-pix>${icon("copy")} Copiar código Pix</button>${pix.ticketUrl?`<a class="plan-pix-ticket" href="${esc(pix.ticketUrl)}" target="_blank" rel="noopener noreferrer">Abrir página de pagamento ${icon("external-link")}</a>`:""}<div class="plan-pix-waiting"><i></i><span><b>Aguardando pagamento…</b><small>O plano será ativado após a confirmação oficial.</small></span></div>${expiresLabel?`<p class="plan-pix-expiration">Válido até ${esc(expiresLabel)}</p>`:""}<p class="plan-payment-disclaimer">${icon("shield-check")} Você não precisa ter uma conta Mercado Pago. Pague pelo app de qualquer banco compatível com Pix.</p></div><footer class="modal-foot"><button class="btn btn-light mobile-button" data-check-pix>Já paguei · verificar</button></footer></section></div>`;
  }
  function openPixModal({pix,plan,billingCycle,quote}){
    const root=$("#modal");if(!root)return;closePixWatcher();
    let entitlementRefresh=null;
    const render=current=>{
      root.innerHTML=pixStatusView(current,plan,billingCycle,quote);window.lucide?.createIcons();
      $$('[data-pix-close]',root).forEach(button=>button.onclick=()=>{closePixWatcher();root.innerHTML=""});
      $('[data-copy-pix]',root)?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(current.qrCode);window.Utils?.toast?.('Código Pix copiado.')}catch{window.Utils?.toast?.('Não foi possível copiar o código Pix.',true)}});
      $('[data-check-pix]',root)?.addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;try{const result=await window.SubscriptionService.checkPixCheckout(current.id,{reconcileProvider:true});render(result.pix)}catch(error){window.Utils?.toast?.(error.message||'Não foi possível conferir agora.',true)}finally{if(button.isConnected)button.disabled=false}});
      $('[data-pix-finish]',root)?.addEventListener('click',async()=>{closePixWatcher();await window.SubscriptionService.syncSubscriptionStatus().catch(()=>{});root.innerHTML="";window.Router?.render?.()});
      $('[data-pix-regenerate]',root)?.addEventListener('click',()=>{const couponCode=quote?.code||current?.couponSnapshot?.couponCodeSnapshot||null;closePixWatcher();root.innerHTML="";openPaymentMethodModal({planId:plan.id,billingCycle,quote,couponCode,previousCheckoutAttemptId:current.id,initialPaymentMethod:'pix_monthly'})});
      if(current?.status==='payment_approved'&&!entitlementRefresh)entitlementRefresh=window.SubscriptionService.syncSubscriptionStatus().then(()=>window.Router?.render?.()).catch(error=>console.warn('[Billing Pix entitlement refresh]',{code:error?.code||'unknown'}));
    };
    render(pix);
    pixUnsubscribe=window.SubscriptionService.watchPixCheckout(pix.id,data=>{if(data?.status&&data.status!==pix.status){pix={...pix,...data};render(pix)}},error=>console.warn('[Billing Pix listener]',{code:error?.code||'unknown'}));
  }
  function cardStatusCopy(card){
    const detail=String(card?.statusDetail||'').toLowerCase();
    if(detail==='cc_rejected_high_risk')return'O cartão não foi aprovado pela análise de segurança. Nenhum plano foi ativado e o cupom continua disponível para uma nova tentativa.';
    if(detail==='cc_rejected_3ds_challenge')return'A autenticação do banco não foi concluída ou não foi aprovada. Nenhum plano foi ativado.';
    return'O Mercado Pago ou o banco emissor não aprovou este pagamento. Nenhum plano foi ativado.';
  }
  function cardStatusView(card,plan,billingCycle,quote){
    const status=String(card?.status||'payment_pending'),approved=status==='payment_approved',challenge=status==='payment_challenge',pending=status==='payment_pending',couponCode=quote?.code||card?.couponSnapshot?.couponCodeSnapshot||'';
    if(status==='payment_review_required')return `<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet plan-pix-result"><header>${icon('shield-alert')}<h3>Pagamento em conferência</h3><p>Foi identificado pagamento de uma tentativa anterior encerrada. Não inicie outro pagamento. O suporte precisa conferir as cobranças; não acrescentamos dois períodos automaticamente.</p></header><button class="btn btn-light mobile-button" data-card-close>Fechar</button></section></div>`;
    if(approved)return `<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet plan-pix-result success"><header>${icon('circle-check-big')}<h3>Pagamento confirmado</h3><p>Seu plano ${esc(plan.name)} está ativo por ${billingCycle==='yearly'?'um ano':'um mês'}.</p></header><button class="btn btn-primary mobile-button primary" data-card-finish>Começar a usar</button></section></div>`;
    if(challenge)return `<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet" aria-labelledby="card-challenge-title"><header class="modal-head"><div><h3 id="card-challenge-title">Confirme com seu banco</h3><small>Autenticação segura 3DS</small></div><button class="icon-btn mobile-icon-button" data-card-close aria-label="Fechar">${icon('x')}</button></header><div class="modal-body"><p class="plan-card-challenge-help">Conclua a verificação do banco abaixo. Esta etapa não significa que o pagamento já foi aprovado.</p><iframe class="plan-card-challenge-frame" data-card-challenge title="Autenticação do cartão" src="${esc(card.challengeUrl)}" sandbox="allow-forms allow-scripts allow-same-origin allow-popups" referrerpolicy="strict-origin"></iframe><button class="btn btn-light mobile-button" data-check-card>Já concluí · verificar</button></div></section></div>`;
    if(pending)return `<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet plan-pix-result"><header>${icon('clock-3')}<h3>Pagamento em processamento</h3><p>Estamos aguardando a confirmação oficial do Mercado Pago.</p></header><button class="btn btn-light mobile-button" data-check-card>Verificar agora</button><button class="btn btn-light mobile-button" data-card-close>Fechar</button></section></div>`;
    return `<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet plan-pix-result expired"><header>${icon('circle-alert')}<h3>Cartão não aprovado</h3><p>${esc(cardStatusCopy(card))}</p>${couponCode?`<small>O cupom ${esc(couponCode)} não foi consumido e será validado novamente.</small>`:''}</header><button class="btn btn-primary mobile-button primary" data-card-retry-monthly>Tentar cartão mensal novamente</button><button class="btn btn-light mobile-button" data-card-fallback-pix>Pagar por Pix</button><button class="btn btn-light mobile-button" data-card-close>Agora não</button></section></div>`;
  }
  function openCardStatusModal({card,plan,billingCycle,quote,billingPayerEmail,couponCode}){
    const root=$('#modal');if(!root)return;removeCardChallengeListener();
    const render=current=>{
      card=current;root.innerHTML=cardStatusView(current,plan,billingCycle,quote);window.lucide?.createIcons();
      $$('[data-card-close]',root).forEach(button=>button.onclick=async()=>{await destroyCardBrick();root.innerHTML=''});
      $('[data-card-finish]',root)?.addEventListener('click',async()=>{await window.SubscriptionService.syncSubscriptionStatus().catch(()=>{});await destroyCardBrick();root.innerHTML='';window.Router?.render?.()});
      const check=async button=>{button.disabled=true;try{const result=await window.SubscriptionService.checkCardCheckout(current.id,{reconcileProvider:true});render(result.card)}catch(error){if(!String(error?.code||'').includes('resource-exhausted'))window.Utils?.toast?.(error.message||'Não foi possível conferir agora.',true)}finally{if(button.isConnected)button.disabled=false}};
      $('[data-check-card]',root)?.addEventListener('click',event=>check(event.currentTarget));
      $('[data-card-retry-monthly]',root)?.addEventListener('click',()=>{root.innerHTML='';openPaymentMethodModal({planId:plan.id,billingCycle,quote,couponCode:couponCode||quote?.code||null,initialPaymentMethod:'card_monthly',initialBillingPayerEmail:billingPayerEmail,previousCheckoutAttemptId:current.id})});
      $('[data-card-fallback-pix]',root)?.addEventListener('click',()=>{root.innerHTML='';openPaymentMethodModal({planId:plan.id,billingCycle,quote,couponCode:couponCode||quote?.code||null,initialPaymentMethod:'pix_monthly'})});
      if(current.status==='payment_challenge'&&current.challengeUrl){const expectedOrigin=(()=>{try{return new URL(current.challengeUrl).origin}catch{return''}})();cardChallengeListener=event=>{if(event.origin!==expectedOrigin||event.data?.status!=='COMPLETE')return;removeCardChallengeListener();const button=$('[data-check-card]',root);if(button)check(button)};window.addEventListener('message',cardChallengeListener)}
    };
    render(card);
  }
  async function openMonthlyCardModal({plan,billingCycle,quote,couponCode,billingPayerEmail,previousCheckoutAttemptId=null}){
    const root=$('#modal'),origin=window.TeamAccess?.captureSession?.();if(!root)return;await destroyCardBrick();if(origin!==window.TeamAccess?.captureSession?.())return;
    const finalPrice=quote?.discountedPrice??(billingCycle==='yearly'?plan.yearlyPrice:plan.monthlyPrice),operationId=newCheckoutOperationId();
    root.innerHTML=`<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet" aria-labelledby="card-monthly-title"><header class="modal-head"><div><h3 id="card-monthly-title">Pagar este período com cartão</h3><small>${esc(plan.name)} · sem cobrança automática</small></div><button class="icon-btn mobile-icon-button" data-card-close aria-label="Fechar">${icon('x')}</button></header><div class="modal-body"><section class="plan-payment-summary"><span>Total</span><b>${money(finalPrice)}</b>${quote||couponCode?`<small>Cupom ${esc(quote?.code||couponCode)} será validado novamente no servidor.</small>`:''}</section><p class="plan-card-monthly-explainer">Os dados do cartão são tokenizados pelo Mercado Pago. Se o banco solicitar, a autenticação 3DS aparecerá nesta tela.</p><div class="plan-card-brick-loading" data-card-brick-loading>Carregando checkout seguro…</div><div id="cardPaymentBrick_container"></div><p class="plan-payment-disclaimer">${icon('shield-check')} Este pagamento ativa apenas ${billingCycle==='yearly'?'o período anual':'um mês'} e não cria cobrança recorrente.</p></div></section></div>`;
    const sheet=root.querySelector('.plan-card-monthly-sheet'),isCurrent=()=>sheet?.isConnected&&origin===window.TeamAccess?.captureSession?.();
    $('[data-card-close]',root)?.addEventListener('click',async()=>{await destroyCardBrick();if(isCurrent())root.innerHTML=''});window.lucide?.createIcons();
    try{
      const [config]=await Promise.all([window.SubscriptionService.getBillingCheckoutConfig(),mercadoPagoDeviceId({required:true})]);if(!isCurrent())return;const bricks=await mercadoPagoBrick(config.publicKey);if(!isCurrent())return;const settings={initialization:{amount:Number(finalPrice),payer:{email:billingPayerEmail}},customization:{visual:{style:{theme:'default'}},paymentMethods:{maxInstallments:1}},callbacks:{onReady:()=>{if(isCurrent())$('[data-card-brick-loading]',root)?.remove()},onError:error=>{console.warn('[BILLING_CARD_BRICK_ERROR]',{type:error?.type||'unknown'});if(isCurrent())window.Utils?.toast?.('Não foi possível carregar os dados do cartão.',true)},onSubmit:formData=>new Promise(async(resolve,reject)=>{try{const deviceSessionId=await mercadoPagoDeviceId({required:true});if(!isCurrent())throw Error('Sua conta ou empresa mudou. Nenhuma nova cobrança foi iniciada.');const result=await window.SubscriptionService.requestUpgrade(plan.id,{billingCycle,quoteId:quote?.quoteId||null,couponCode:couponCode||quote?.code||null,paymentMethodType:'card_monthly',billingPayerEmail,operationId,previousCheckoutAttemptId,deviceSessionId,cardPayment:formData});if(!isCurrent()){resolve();return;}await destroyCardBrick();if(!isCurrent()){resolve();return;}openCardStatusModal({card:result.card,plan,billingCycle,quote,billingPayerEmail,couponCode});resolve()}catch(error){console.warn('[BILLING_CARD_MONTHLY_ERROR]',{code:error?.code||'unknown'});if(isCurrent())window.Utils?.toast?.(error.message||'Não foi possível processar o cartão.',true);reject(error)}})}};
      const controller=await bricks.create('cardPayment','cardPaymentBrick_container',settings);if(!isCurrent()){await controller?.unmount?.();return;}cardBrickController=controller;
    }catch(error){if(!isCurrent())return;console.warn('[BILLING_CARD_BRICK_LOAD_ERROR]',{code:error?.code||'unknown'});root.innerHTML=`<div class="modal-bg"><section class="modal-box mobile-modal plan-card-monthly-sheet plan-pix-result expired"><header>${icon('circle-alert')}<h3>Checkout indisponível</h3><p>${esc(error.message||'Não foi possível carregar o checkout seguro.')}</p></header><button class="btn btn-light mobile-button" data-card-close>Fechar</button></section></div>`;$('[data-card-close]',root)?.addEventListener('click',()=>{root.innerHTML=''});window.lucide?.createIcons()}
  }
  function openPaymentMethodModal({
    planId,
    billingCycle,
    quote,
    couponCode = null,
    previousCheckoutAttemptId = null,
    initialPaymentMethod = "card",
    initialBillingPayerEmail = null,
    initialPayerError = null,
  }) {
    const plan = plans().find((item) => item.id === planId),
      root = $("#modal");
    if (!root || !plan) return;
    const finalPrice =
        quote?.discountedPrice ??
        (billingCycle === "yearly" ? plan.yearlyPrice : plan.monthlyPrice),
      cycleLabel = billingCycle === "yearly" ? "anual" : "mensal",
      payerEmail =
        initialBillingPayerEmail || billingPayerEmailPrefill();
    let selected = initialPaymentMethod === "card" ? "pix_monthly" : initialPaymentMethod,
      checkoutOperationId = newCheckoutOperationId(),
      submittedSignature = null;
    root.innerHTML = `<div class="modal-bg"><section class="modal-box mobile-modal plan-payment-sheet" aria-labelledby="payment-method-title"><header class="modal-head"><div><h3 id="payment-method-title">Como deseja pagar?</h3><small>${esc(plan.name)} · cobrança ${cycleLabel}</small></div><button class="icon-btn mobile-icon-button" data-close-payment aria-label="Fechar">${icon("x")}</button></header><div class="modal-body"><section class="plan-payment-summary"><span>Valor no checkout</span><b>${money(finalPrice)}</b>${quote || couponCode ? `<small>Cupom ${esc(quote?.code || couponCode)} aplicado e será validado novamente no servidor.</small>` : ""}</section><div class="plan-payment-options" role="radiogroup" aria-label="Forma de pagamento"><button type="button" data-payment-option="card_monthly" role="radio" aria-checked="false"><i>${icon("credit-card")}</i><span><b>Cartão mensal</b><small>Pague apenas este período. Autenticação 3DS quando solicitada pelo banco.</small></span><em>${icon("circle")}</em></button><button type="button" data-payment-option="pix_monthly" role="radio" aria-checked="false"><i>${icon("qr-code")}</i><span><b>${billingCycle === "yearly" ? "Pix por período" : "Pix mensal"}</b><small>Sem cartão nem conta Mercado Pago. Pagamento manual a cada renovação; uma nova cobrança pode exigir confirmação a cada mês.</small></span><em>${icon("circle")}</em></button></div><section class="plan-payer-email" data-card-payer><label for="billing-payer-email"><b>E-mail do pagador</b><span>${selected === "card_monthly" ? "Informe o e-mail de quem fará o pagamento." : "Use o e-mail da conta Mercado Pago que fará o pagamento."}</span></label><input id="billing-payer-email" data-billing-payer-email type="email" inputmode="email" autocomplete="email" maxlength="254" required value="${esc(payerEmail)}" placeholder="email@exemplo.com"><small>Ele pode ser diferente do e-mail da sua empresa na VECONI e não altera o login nem o proprietário da empresa.</small><div class="plan-payer-error" data-payer-error hidden></div></section><p class="plan-payment-disclaimer">${icon("shield-check")} O plano só é ativado após confirmação oficial do Mercado Pago.</p></div><footer class="modal-foot"><button class="btn btn-light mobile-button" data-close-payment>Cancelar</button><button class="btn btn-primary mobile-button primary" data-start-checkout>Continuar com cartão</button></footer></section></div>`;
    const emailInput = $("[data-billing-payer-email]", root),
      payerSection = $("[data-card-payer]", root),
      payerError = $("[data-payer-error]", root),
      showPayerError = (message) => {
        if (!payerError) return;
        payerError.hidden = false;
        payerError.innerHTML = `<span>${esc(message)}</span><button type="button" data-focus-payer-email>Alterar e-mail do pagador</button>`;
        $("[data-focus-payer-email]", payerError)?.addEventListener(
          "click",
          () => {
            emailInput?.focus();
            emailInput?.select();
          },
        );
      },
      clearPayerError = () => {
        if (!payerError) return;
        payerError.hidden = true;
        payerError.innerHTML = "";
      },
      syncSelection = () => {
        $$("[data-payment-option]", root).forEach((option) => {
          const active = option.dataset.paymentOption === selected;
          option.classList.toggle("active", active);
          option.setAttribute("aria-checked", String(active));
          const marker = $("em", option);
          if (marker)
            marker.innerHTML = icon(active ? "circle-check" : "circle");
        });
        if (payerSection) payerSection.hidden = !["card","card_monthly"].includes(selected);
        if (emailInput) emailInput.required = ["card","card_monthly"].includes(selected);
        const submit = $("[data-start-checkout]", root);
        if (submit)
          submit.textContent = selected === "pix_monthly" ? "Continuar com Pix" : selected === "card_monthly" ? "Preencher cartão" : "Continuar com cartão automático";
        window.lucide?.createIcons();
      };
    syncSelection();
    if (initialPayerError) {
      showPayerError(initialPayerError);
      emailInput?.focus();
    }
    emailInput?.addEventListener("input", clearPayerError);
    const bindPaymentOption = (option) => option.addEventListener("click", () => {
      selected = option.dataset.paymentOption;
      clearPayerError();
      syncSelection();
    });
    $$("[data-payment-option]", root).forEach(bindPaymentOption);
    const paymentOptions = $(".plan-payment-options", root);
    if (window.SubscriptionService?.getBillingCheckoutConfig) {
      void window.SubscriptionService.getBillingCheckoutConfig({catalogOnly:true}).then(config => {
        if (config?.newAutomaticCheckoutEnabled !== true || !paymentOptions?.isConnected) return;
        paymentOptions.insertAdjacentHTML("afterbegin", `<button type="button" data-payment-option="card" role="radio" aria-checked="false"><i>${icon("refresh-cw")}</i><span><b>Cartão automático</b><small>Cobrança automática ${cycleLabel} pelo Mercado Pago.</small></span><em>${icon("circle-check")}</em></button>`);
        bindPaymentOption(paymentOptions.firstElementChild);
        syncSelection();
      }).catch(() => {});
    }
    $$("[data-close-payment]", root).forEach((button) =>
      button.addEventListener("click", () => {
        root.innerHTML = "";
      }),
    );
    $("[data-start-checkout]", root)?.addEventListener(
      "click",
      async (event) => {
        const submit = event.currentTarget,
          billingPayerEmail =
            ["card","card_monthly"].includes(selected)
              ? String(emailInput?.value || "")
                  .trim()
                  .toLowerCase()
              : null;
        if (
          ["card","card_monthly"].includes(selected) &&
          (!billingPayerEmail || !emailInput?.checkValidity())
        ) {
          showPayerError(
            "Informe um e-mail válido da pessoa que fará o pagamento.",
          );
          emailInput?.reportValidity();
          emailInput?.focus();
          return;
        }
        const signature = `${selected}:${billingPayerEmail || ""}`;
        if (submittedSignature && submittedSignature !== signature)
          checkoutOperationId = newCheckoutOperationId();
        submittedSignature = signature;
        submit.disabled = true;
        submit.textContent = selected === "card_monthly" ? "Abrindo formulário seguro…" : "Abrindo checkout…";
        clearPayerError();
        try {
          if(selected === "card_monthly"){
            await openMonthlyCardModal({plan,billingCycle,quote,couponCode:couponCode||quote?.code||null,billingPayerEmail,previousCheckoutAttemptId});
            return;
          }
          const deviceSessionId=selected === "card" ? await mercadoPagoDeviceId() : null;
          const result = await window.SubscriptionService.requestUpgrade(
            planId,
            {
              billingCycle,
              quoteId: quote?.quoteId || null,
              couponCode: couponCode || quote?.code || null,
              paymentMethodType: selected,
              billingPayerEmail,
              deviceSessionId,
              operationId: checkoutOperationId,
              previousCheckoutAttemptId:
                selected === "pix_monthly"
                  ? previousCheckoutAttemptId
                  : null,
            },
          );
          if (result?.pix)
            return openPixModal({ pix: result.pix, plan, billingCycle, quote });
          if (result?.checkoutUrl) {
            if (selected === "card")
              saveCardCheckoutReturn({
                planId,
                billingCycle,
                quote: quote
                  ? {
                      code: quote.code || couponCode || null,
                      originalPrice: quote.originalPrice,
                      discountedPrice: quote.discountedPrice,
                    }
                  : null,
                couponCode: couponCode || quote?.code || null,
                billingPayerEmail,
                operationId: result.operationId || checkoutOperationId,
              });
            return location.assign(result.checkoutUrl);
          }
          throw Error("Não foi possível abrir o checkout.");
        } catch (error) {
          const billingCode = error?.details?.billingCode || null;
          if (selected === "pix_monthly")
            console.warn("[BILLING_PIX_ERROR]", {
              code: error?.code || "unknown",
              billingCode,
            });
          if (
            [
              "invalid_billing_payer_email",
              "billing_payer_email_mismatch",
            ].includes(billingCode)
          ) {
            showPayerError(
              billingCode === "billing_payer_email_mismatch"
                ? "O e-mail usado no Mercado Pago é diferente do e-mail informado para cobrança."
                : error.message ||
                    "Informe um e-mail válido da pessoa que fará o pagamento.",
            );
            emailInput?.focus();
          } else
            window.Utils?.toast?.(
              error.message ||
                `Não foi possível iniciar o pagamento ${selected === "pix_monthly" ? "via Pix" : ""}.`,
              true,
            );
          submit.disabled = false;
          syncSelection();
        }
      },
    );
    window.lucide?.createIcons();
  }
  function bindCouponRemoval(root) {
    $("[data-remove-coupon]", root)?.addEventListener("click", () => {
      couponQuote = null;
      const feedback = $("[data-coupon-feedback]", root);
      if (feedback) feedback.innerHTML = "";
      const input = $("[data-coupon-code]", root);
      if (input) input.value = "";
    });
  }
  async function applyCoupon(button, scope) {
    const code = $("[data-coupon-code]", scope)?.value.trim().toUpperCase(),
      planId = $("[data-coupon-plan]", scope)?.value,
      billingCycle = $("[data-coupon-cycle]", scope)?.value,
      feedback = $("[data-coupon-feedback]", scope);
    if (!code) {
      feedback.textContent = "Digite um código de cupom.";
      return;
    }
    button.disabled = true;
    button.textContent = "Validando…";
    try {
      couponQuote = await window.SubscriptionService.validateCoupon({
        couponCode: code,
        planId,
        billingCycle,
      });
      feedback.innerHTML = couponSummary(couponQuote);
      bindCouponRemoval(feedback);
    } catch (error) {
      couponQuote = null;
      feedback.innerHTML = `<p class="coupon-error">${icon("circle-alert")} ${esc(error.message || "Não foi possível validar o cupom.")}</p>`;
    } finally {
      button.disabled = false;
      button.textContent = "Aplicar cupom";
      window.lucide?.createIcons();
    }
  }
  function canUse(feature) {
    return window.PlanLimitService?.canUseFeature?.(feature)?.ok !== false;
  }
  function legacyNotice(force=false) {
    const current=context(),stateContext=current.state,uid=current.session.user?.uid,member=stateContext.member;
    if(!uid||stateContext.loading||stateContext.error||stateContext.role!=='owner'||current.business.ownerId!==uid||stateContext.userProfile?.uid!==uid||stateContext.userProfile?.active!==true||stateContext.userProfile?.businessId!==stateContext.businessId||member&&(member.role!=='owner'||member.status!=='active'))return '';
    const subscription=current.subscription,migration=subscription?.legacyMigration;
    if(migration?.activatedAt&&migration.status==='cancellation_pending')return '<section class="plan-legacy-notice" role="status"><h3>Novo plano ativo</h3><p>Seu acesso ao novo plano já está liberado. O encerramento da recorrência anterior ainda está pendente; não contrate outra assinatura. Estamos tentando concluir esta etapa.</p><button type="button" class="btn btn-primary" data-legacy-plans>Ver assinatura</button></section>';
    // On Planos the page itself shows the renewal; elsewhere the owner gets this reminder.
    const dueRenewal=renewalState(subscription);
    if(renewalOpen(dueRenewal))return force?'':renewalNotice(dueRenewal);
    const grant=subscription?.administrativeAccess,end=globalThis.VeconiPlanCatalog?.dateMs?.(grant?.endsAt);
    if(grant?.financialConfirmation===false&&Number.isFinite(end)&&end>Date.now()&&grant.status!=='superseded_by_paid_migration')return '<section class="plan-legacy-notice" role="status"><h3>Regularize seu plano com o acesso preservado</h3><p>Liberação administrativa até '+esc(new Date(end).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}))+'. A assinatura continua pendente; esta tolerância não é pagamento. Tentativas pendentes ou recusadas não encerram essa liberação antes do prazo.</p><p>Confira a situação da contratação anterior. Depois, escolha o Pro, revise a cotação oficial e confirme Pix ou cartão no checkout. Nenhuma cobrança será criada por este aviso.</p><button type="button" class="plan-manage-button" data-legacy-plans>Ver planos e assinatura</button><button type="button" class="plan-manage-button" data-check-migration>Consultar migração</button><p data-migration-status role="status"></p></section>';
    const state=globalThis.VeconiPlanCatalog?.legacyState?.(subscription);
    if(!state)return '';
    if(!state.legacy||(!force&&!state.showNotice))return '';
    const date=state.paidThrough?new Date(state.paidThrough).toLocaleDateString('pt-BR'):'data em verificação';
    const title=state.expired?'Escolha seu novo plano':'Os planos da VECONI mudaram';
    const message=state.expired?'Sua assinatura anterior chegou ao fim. Selecione um dos novos planos da VECONI para continuar usando os recursos contratados. Seus dados foram preservados.':
      'Seu período atual está pago até '+date+'. Você pode escolher um novo plano agora. Enquanto o novo pagamento estiver pendente, o acesso atual permanece. A troca só entra em vigor após a confirmação do novo pagamento. Nenhuma contratação será feita automaticamente.';
    const renewal=state.renewalStopped?'A renovação automática anterior está desativada.':state.needsReview?'A data do período pago está em verificação. Nenhuma nova cobrança pode ser iniciada.':'A recorrência anterior só será encerrada depois da ativação do novo plano.';
    return '<section class="plan-legacy-notice" role="status"><h3>'+title+'</h3><p>'+esc(message)+'</p><p>'+esc(renewal)+'</p><button type="button" class="btn btn-primary" data-legacy-plans>Conhecer novos planos</button></section>';
  }
  function renewalNotice(renewal){
    const name=plans().find(plan=>plan.id===renewal.planId)?.name||'Seu plano',overdue=renewal.phase==='tolerance';
    const title=overdue?'Sua assinatura venceu em '+renewalDate(renewal.due):'Sua assinatura '+renewalDueLabel(renewal);
    const text=renewal.pending?'Já existe um pagamento aguardando confirmação. Abra-o para concluir; não é preciso gerar outro.'
      :overdue?'O acesso ao '+name+' está liberado até '+renewalDate(renewal.accessEnd,true)+'. Pague agora para o app não ser bloqueado.'
      :'Pague agora o '+name+' por '+(renewal.method==='card_monthly'?'cartão':'Pix')+'. O novo período começa em '+renewalDate(renewal.due)+', sem perder nenhum dia.';
    return '<section class="plan-legacy-notice plan-renewal-notice'+(overdue?' is-overdue':'')+'" role="status"><h3>'+esc(title)+'</h3><p>'+esc(text)+'</p>'+renewalButton(renewal)+'<button type="button" class="plan-manage-button" data-legacy-plans>Ver assinatura</button></section>';
  }
  let legacyNoticeTimer=null;
  function syncLegacyNotice(){
    clearTimeout(legacyNoticeTimer);
    const current=context(),scope=()=>JSON.stringify([window.TeamAccess?.captureSession?.(),window.FirebaseSession?.user?.uid,window.BusinessContext?.get?.().businessId]);
    const legacy=globalThis.VeconiPlanCatalog?.legacyState?.(current.subscription);
    if(legacy?.legacy&&legacy.paidThrough&&!legacy.expired){
      const end=Date.parse(legacy.paidThrough),boundary=legacy.showNotice?end:end-7*86400000;
      legacyNoticeTimer=setTimeout(()=>{const state=window.BusinessContext?.get?.();if(state?.business&&state?.userProfile)window.BusinessContext.set({business:state.business,userProfile:state.userProfile,member:state.member});syncLegacyNotice();},Math.max(1000,Math.min(86400000,boundary-Date.now()+50)));
    }else{
      // Re-check when the renewal window opens, at the due date and when access ends; the day count refreshes within 6 hours.
      const renewal=renewalState(current.subscription),next=[renewal?.opensAt,renewal?.due,renewal?.accessEnd].filter(at=>Number.isFinite(at)&&at>Date.now());
      if(renewal)legacyNoticeTimer=setTimeout(syncLegacyNotice,Math.max(1000,Math.min(6*3600000,...next.map(at=>at-Date.now()+50))));
    }
    document.getElementById('legacy-plan-notice')?.remove();
    const markup=legacyNotice(window.Router?.atual?.()==='planos');
    const app=document.getElementById('app');if(!markup||!app)return;
    const notice=document.createElement('div');notice.id='legacy-plan-notice';notice.innerHTML=markup;
    notice.querySelector('[data-legacy-plans]').onclick=()=>{if(window.Router?.ir)window.Router.ir('planos');else location.hash='#/planos';};
    notice.querySelector('[data-renew-now]')?.addEventListener('click',startRenewal);
    const check=notice.querySelector('[data-check-migration]');
    if(check)check.onclick=async()=>{
      if(check.disabled)return;const origin=scope(),status=notice.querySelector('[data-migration-status]');check.disabled=true;notice.querySelector('[data-migration-offer]')?.remove();status.textContent='Consultando a contratação anterior. Nenhuma cobrança será criada.';
      try{
        const response=await window.FirebaseCallable('getBillingCheckoutConfig',{companyId:current.state.businessId,catalogOnly:true,checkMigrationEligibility:true});
        if(!notice.isConnected||origin!==scope())return;const result=(response.data??response).migrationEligibility;
        if(!result)throw Error('A consulta ainda não está disponível nesta versão do servidor. Nenhuma cobrança foi criada.');
        status.textContent=result.status==='blocked'?result.message:result.status==='reservation_review_required'?'A tentativa interrompida precisa de verificação autorizada em Planos → Gerenciar assinatura. Nenhuma cobrança foi criada.':result.status==='payment_pending'?'Existe uma contratação aguardando confirmação. Consulte o pagamento existente; não inicie outro.':result.status==='ready_for_quote'?'Conferência concluída. Abra Planos, escolha o Pro e revise o valor final antes de confirmar uma contratação.':'A situação da assinatura foi atualizada. Confira Planos e assinatura.';
        const oldOffer=notice.querySelector('[data-migration-offer]');oldOffer?.remove();const offer=result.offer;
        if(offer?.catalogVersion===2&&offer.planId==='premium'&&offer.billingCycle==='monthly'&&offer.currency==='BRL'&&Number.isFinite(offer.amount)&&offer.amount>0&&offer.requiresCheckoutConfirmation===true&&Number.isFinite(Date.parse(offer.quotedAt))&&Date.parse(offer.quotedAt)<=Date.now()+60000&&Date.parse(offer.expiresAt)>Date.now()&&Date.parse(offer.expiresAt)<=Date.parse(offer.quotedAt)+300000){const line=document.createElement('p');line.dataset.migrationOffer='';line.textContent='Pro: '+money(offer.amount)+'/mês, consultado no servidor. Sem desconto aplicado. Confira a cotação final e eventuais cupons no checkout antes de confirmar.';status.after(line);setTimeout(()=>line.remove(),Date.parse(offer.expiresAt)-Date.now());}
      }catch(error){if(notice.isConnected&&origin===scope())status.textContent=error.message||'Não foi possível consultar agora. Nenhuma cobrança foi criada.';}
      finally{if(notice.isConnected&&origin===scope())check.disabled=false;}
    };
    app.prepend(notice);
  }
  function syncNavigation() {
    syncLegacyNotice();
    for(const link of $$('[data-route]')){const feature=globalThis.VeconiPlanCatalog?.routes[link.dataset.route];if(feature)link.dataset.planFeature=feature;}
    $$("[data-plan-feature]").forEach((link) => {
      const allowed = canUse(link.dataset.planFeature);
      // Finance is absent from Essencial navigation; direct routes still show upgrade.
      if(link.dataset.route==='financeiro')link.hidden=!allowed;
      link.classList.toggle("plan-locked", !allowed);
      let badge = $(".plan-pro-badge", link);
      if (!allowed && !badge) {
        badge = document.createElement("span");
        badge.className = "plan-pro-badge";
        const required=globalThis.VeconiPlanCatalog?.requiredPlan(link.dataset.planFeature);badge.textContent = "◇ "+(globalThis.VeconiPlanCatalog?.plans[required]?.name||"Plano");
        link.append(badge);
      }
      if (allowed) badge?.remove();
    });
    const label = $('[data-route="planos"] [data-plan-link-label]'),
      ctx = context();
    if (label)
      label.textContent =
        ["trial", "trialing"].includes(ctx.status) &&
        ctx.access.daysRemaining !== null
          ? `Planos · ${ctx.access.daysRemaining} dias`
          : "Planos";
  }
  function guardRoute(route) {
    const feature=globalThis.VeconiPlanCatalog?.routes[route];
    if(!feature)return true;
    const decision=window.PlanLimitService?.canUseFeature?.(feature);
    if(decision?.ok===false){openProModal(feature,decision);return false;}
    return true;
  }
  document.addEventListener(
    "click",
    (event) => {
      const action = event.target.closest("[data-requires-feature-action]");
      if (!action) return;
      const decision = window.PlanLimitService?.canUseAction?.(
        action.dataset.requiresFeatureAction,
      );
      if (decision?.ok !== false) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      openProModal(action.dataset.requiresFeatureAction, decision);
    },
    true,
  );
  let renderedSubscriptionSignature='';
  addEventListener("business-context-changed",event=>{
    syncNavigation();
    const subscription=event.detail?.subscription||{},signature=JSON.stringify([subscription.status,subscription.planId,subscription.currentPeriodEnd,subscription.nextBillingDate,subscription.mercadoPago?.providerStatus]);
    if(window.Router?.atual?.()==='planos'&&renderedSubscriptionSignature&&signature!==renderedSubscriptionSignature)window.AppPageRuntime?.mount?.('planos');
    renderedSubscriptionSignature=signature;
  });
  addEventListener("firebase-auth-ready", syncNavigation);
  addEventListener("pageshow",syncLegacyNotice);
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")syncLegacyNotice();});
  window.PlansUI = {
    render,
    bind,
    fullComparison,
    openProModal,
    openUpgradeRequiredModal: openProModal,
    syncNavigation,
    syncLegacyNotice,
    renewalState,
    guardRoute,
    routeFeatures,
    canUseFeature: canUse,
  };
})();
