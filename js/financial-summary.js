// Resumo do Financeiro: monta os indicadores, desenha o gráfico em SVG e atualiza só o que mudou.
// Carregado sob demanda com o Financeiro. Não grava, não consulta o servidor e não calcula saldo:
// as regras ficam em FinancialEngine (caixa e despesas) e PerformanceModel (vendas e lucro).
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FinancialSummary = api;
})(typeof window === "undefined" ? globalThis : window, function (root) {
  "use strict";
  const LOCAL_SALES_LIMIT = 200, DAY = 86_400_000, DRAW_MS = 320, VALUE_MS = 420;
  const MODES = Object.freeze([["result", "Resultado", ""], ["flow", "Entradas e saídas", ""], ["balance", "Saldo", " acumulado"]]);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const money = (cents) => (Number(cents || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const signed = (cents) => cents ? `${cents > 0 ? "+" : "−"} ${money(Math.abs(cents))}` : money(0);
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const pad = (value) => String(value).padStart(2, "0");
  const daysInMonth = (key) => { const [year, month] = key.split("-").map(Number); return new Date(year, month, 0).getDate(); };
  const dayKey = (key, index) => `${key}-${pad(index + 1)}`;
  const dateOf = (day) => { const [year, month, date] = day.split("-").map(Number); return new Date(year, month - 1, date); };
  const previousKey = (key) => { const [year, month] = key.split("-").map(Number); return month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`; };
  const shortMonth = (key) => dateOf(`${key}-01`).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  const shortDay = (day) => `${Number(day.slice(8))} ${shortMonth(day.slice(0, 7))}`;
  const longDay = (day) => dateOf(day).toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
  const monthTitle = (key) => dateOf(`${key}-01`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }).replace(/^./, (letter) => letter.toUpperCase());

  // ---------- Vendas do período (dados já carregados no aparelho, sem consulta) ----------
  function commercialPeriod({ sales = [], spaceIds = [], key, now = new Date(), model, dayOf, spaceOf, includeUnassigned = false, exchanges = [], exchangesReady = true } = {}) {
    const ids = new Set(spaceIds), today = dayOf(now), month = today.slice(0, 7), before = previousKey(key), count = daysInMonth(key);
    if (key > month) return null;
    const last = key === month ? Number(today.slice(8)) : count, previousLast = key === month ? Math.min(last, daysInMonth(before)) : daysInMonth(before);
    const build = (monthId, days) => ({ rows: [], days: Array.from({ length: days }, (_, index) => ({ key: dayKey(monthId, index), revenueCents: 0, profitCents: 0 })) }),
      current = build(key, last), previous = build(before, previousLast), seen = new Set();
    let oldest = "", local = 0, unassigned = 0;
    for (const sale of sales) {
      const day = dayOf(sale.data || sale.createdAt);
      if (!day) continue;
      local++;
      if (!oldest || day < oldest) oldest = day;
      const bucket = day.startsWith(key) ? current : day.startsWith(before) ? previous : null;
      if (!bucket || !model.validSale(sale) || sale.desfeita || sale.cancelledAt || seen.has(String(sale.id))) continue;
      const space = spaceOf(sale);
      if (space ? !ids.has(space) : !includeUnassigned) { if (!space && bucket === current) unassigned++; continue; }
      const slot = bucket.days[Number(day.slice(8)) - 1];
      if (!slot) continue;
      seen.add(String(sale.id)); bucket.rows.push(sale);
      const result = model.saleResult(sale, { cached: true });
      slot.revenueCents += result.revenueCents; slot.profitCents += result.profitCents ?? 0;
    }
    const adjusted = (bucket, monthId) => {
      const total = model.commercial(bucket.rows, { cached: true }), rows = exchanges.filter((row) => ids.has(row.spaceId) && bucket.days.some((item) => item.key === dayOf(row.createdAt)));
      for (const row of rows) bucket.days.find((item) => item.key === dayOf(row.createdAt)).revenueCents += row.differenceCents;
      return { ...total, month: monthId, exchanges: rows.length, revenueCents: total.revenueCents + rows.reduce((sum, row) => sum + row.differenceCents, 0), profitCents: rows.length || !exchangesReady ? null : total.profitCents, days: bucket.days };
    };
    const complete = local < LOCAL_SALES_LIMIT || Boolean(oldest) && oldest < `${key}-01`, previousComplete = local < LOCAL_SALES_LIMIT || Boolean(oldest) && oldest < `${before}-01`,
      result = adjusted(current, key), past = adjusted(previous, before);
    return { ...result, complete, unassigned, exchangesReady, previous: previousComplete && past.count ? past : null, lastDay: last, previousLastDay: previousLast };
  }
  function readCommercial({ spaces = [], key, now = new Date(), engine }) {
    const business = spaces.filter((space) => space?.type === "business"), model = root.PerformanceModel, context = root.SpaceContext;
    if (!business.length || !model?.commercial) return null;
    if (root.OperationalReadPolicy?.restricted?.() || root.TeamAccess?.canViewHistoricalPerformance?.() === false) return { denied: true };
    let db;
    try { db = root.DB.readForView?.() || root.DB.carregar(); } catch { return { denied: true }; }
    const ids = business.map((space) => space.id), homes = context?.homeSpaces?.() || [], sellers = context?.customerSpaces?.() || [],
      exchanges = root.ExchangeEconomics ? ids.flatMap((spaceId) => root.ExchangeEconomics.forData(db, { spaceId })) : [];
    return commercialPeriod({
      sales: db.vendas || [], spaceIds: ids, key, now, model, exchanges, dayOf: engine.localIsoDate,
      spaceOf: (sale) => context?.recordSpace?.(sale) || String(sale.spaceId || sale.financialSpaceId || ""),
      // Mesma regra do Início: venda antiga sem Espaço só conta quando existe um único Espaço.
      includeUnassigned: homes.length === 1 && sellers.length === 1,
      exchangesReady: !root.ExchangeEconomics || root.ExchangeEconomics.state?.().ready === true,
    });
  }
  function readReceivable(spaces = []) {
    const parts = spaces.filter((space) => space?.type === "business").map((space) => root.Clientes?.spaceReceivable?.(space.id)).filter(Boolean);
    return parts.length ? { dueCents: parts.reduce((sum, part) => sum + part.dueCents, 0), futureCents: parts.reduce((sum, part) => sum + part.futureCents, 0), partial: parts.some((part) => part.partial) } : null;
  }

  // ---------- Modelo da tela ----------
  const cumulative = (values) => { let total = 0; return values.map((value) => total += value); };
  function profitNote(commercial) {
    if (!commercial.exchangesReady) return "Ajustes de troca ainda não confirmados";
    if (commercial.exchanges) return "Custos das trocas em revisão";
    return root.PerformanceModel?.costNotice?.(commercial) || "";
  }
  function salesComparison(commercial) {
    const before = commercial.previous;
    if (!commercial.complete || !before || before.revenueCents <= 0) return null;
    return { percent: Math.round((commercial.revenueCents - before.revenueCents) / before.revenueCents * 100), label: commercial.lastDay < daysInMonth(commercial.month) ? `1 a ${commercial.previousLastDay} de ${shortMonth(before.month)}` : shortMonth(before.month) };
  }
  // Ritmo do resultado operacional dentro do mês: lucro bruto menos despesas, dia a dia.
  function operatingTrend({ data, key, commercial, engine, spaces }) {
    const daily = new Map(), types = spaces.filter((space) => space.type === "business"), ids = new Set(types.map((space) => String(space.id)));
    for (const entry of data.entries || []) if (spaces.length === 1 || ids.has(String(entry.financialSpaceId || ""))) {
      const day = engine.flowDay(entry, key), rows = daily.get(day) || [];
      rows.push(entry); daily.set(day, rows);
    }
    let profit = 0, expenses = 0, fuel = 0;
    return commercial.days.map((day) => {
      const groups = engine.expenseGroups(daily.get(day.key) || [], types);
      profit += day.profitCents; expenses += groups.operatingCents; fuel += groups.fuelCents;
      return profit - expenses + Math.min(fuel, commercial.fuelCents || 0);
    });
  }
  function indicatorCards({ indicators, commercial, canProfit, days, data = {}, key = "", engine = null, spaces = [] }) {
    const flowNote = `Entrou ${money(indicators.cash.inCents)}, saiu ${money(indicators.cash.outCents)}`, flowTrend = { current: days.map((day) => day.accumulatedCents) },
      flow = { id: "flow", label: "Fluxo de caixa realizado", cents: indicators.cash.resultCents, signed: true, note: flowNote, trend: flowTrend };
    if (!commercial) return [
      { id: "in", label: "Entradas", cents: indicators.cash.inCents, note: "Dinheiro que entrou no mês", trend: { current: cumulative(days.map((day) => day.inCents)) } },
      { id: "out", label: "Saídas", cents: indicators.cash.outCents, note: "Dinheiro que saiu no mês", trend: { current: cumulative(days.map((day) => day.outCents)) } },
      { id: "spent", label: "Gastos assumidos", cents: indicators.cash.expensesCents, note: "Inclui compras no cartão" },
      { ...flow, note: "Entradas menos saídas" },
    ];
    if (commercial.denied) return [{ id: "sold", label: "Vendido", cents: null, text: "Sem acesso", note: "Seu perfil não consulta vendas de outros dias" }, flow];
    const comparison = salesComparison(commercial), partial = !commercial.complete, operating = indicators.operating || {},
      profit = canProfit ? commercial.profitCents : null, notice = profitNote(commercial), trend = (field) => ({
        current: cumulative(commercial.days.map((day) => day[field])),
        previous: commercial.previous && !partial ? cumulative(commercial.previous.days.map((day) => day[field])) : null,
      }),
      review = operating.reviewCents ? `${money(operating.reviewCents)} em categorias a conferir` : "",
      fuel = commercial.services && commercial.servicesWithFuel < commercial.services && operating.fuelCents ? "Combustível dos serviços a conferir" : "",
      overlap = operating.fuelInServiceCostCents ? `${money(operating.fuelInServiceCostCents)} de combustível já estão no custo` : "";
    return [
      { id: "sold", label: "Vendido", cents: commercial.revenueCents, comparison, note: partial ? "Parcial: só as vendas salvas neste aparelho" : commercial.exchangesReady ? commercial.count ? plural(commercial.count, "venda", "vendas") : "Nenhuma venda no período" : "Sem os ajustes de troca", warn: partial, trend: trend("revenueCents") },
      ...(canProfit ? [
        { id: "gross", label: "Lucro bruto", cents: profit, text: "Em revisão", note: partial ? "Parcial, como o vendido" : notice || (!commercial.count ? "Nenhuma venda no período" : profit === null ? "Custos em revisão" : `${Math.round(commercial.margin || 0)}% do vendido`), warn: partial || Boolean(notice), trend: profit === null ? null : trend("profitCents") },
        { id: "operating", label: "Resultado operacional estimado", cents: operating.resultCents ?? null, signed: true, text: "Em revisão", warn: Boolean(review || fuel) || operating.resultCents == null,
          trend: engine && operating.resultCents != null ? { current: operatingTrend({ data, key, commercial, engine, spaces }) } : null,
          note: operating.resultCents == null ? (partial ? "Faltam vendas do mês neste aparelho" : "Depende do lucro bruto") : fuel || review || overlap || `Após ${money(operating.expensesCents)} em despesas` },
      ] : []),
      flow,
    ];
  }
  function dayMovements(data, key, day, engine) {
    return (data.entries || []).filter((entry) => entry.status === "paid" && engine.flowDay(entry, key) === day)
      .map((entry) => ({ entry, realized: engine.isRealized(entry) }))
      .sort((left, right) => Number(right.realized) - Number(left.realized) || String(right.entry.occurredAt || "").localeCompare(String(left.entry.occurredAt || "")));
  }
  function commitments(data, engine, now = new Date()) {
    const today = engine.localIsoDate(now), day = (entry) => engine.localIsoDate(entry.dueAt);
    return (data.accounts || []).filter((entry) => entry.dueAt && ["pending", "overdue"].includes(engine.effectiveStatus(entry, now)))
      .map((entry) => ({ entry, day: day(entry), overdue: engine.effectiveStatus(entry, now) === "overdue", inDays: Math.round((dateOf(day(entry)) - dateOf(today)) / DAY) }))
      .sort((left, right) => left.day.localeCompare(right.day));
  }
  function model({ data = {}, key, now = new Date(), engine, spaces = data.spaces || (data.space ? [data.space] : []), canProfit = false, commercial = null, receivable = null, creditPending = false, consolidated = false, staleSince = 0 } = {}) {
    const usable = commercial && !commercial.denied ? { ...commercial, profitCents: commercial.complete ? commercial.profitCents : null } : null,
      indicators = engine.indicators({ dashboard: { ...data, spaces }, commercial: usable, receivable, key, now }), days = engine.dailyFlow(data.entries || [], key, { now }),
      today = engine.localIsoDate(now), moved = days.filter((day) => day.count), selected = key === today.slice(0, 7) ? today : moved.at(-1)?.key || days.at(-1)?.key || `${key}-01`;
    return {
      data, key, today, now, engine, spaces, consolidated, creditPending, staleSince, indicators, days, commercial, defaultDay: selected,
      forecast: creditPending ? null : indicators.forecast, cards: indicatorCards({ indicators, commercial, canProfit, days, data, key, engine, spaces }), commitments: commitments(data, engine, now),
      others: (data.financialAccounts || []).filter((account) => account.active !== false && !engine.financialAccountIsLiquid(account)),
    };
  }

  // ---------- Geometria do gráfico (pura: testada sem navegador) ----------
  function niceScale(values, count = 3) {
    const low = Math.min(0, ...values), high = Math.max(0, ...values), span = high - low || 10_000, raw = span / count, power = 10 ** Math.floor(Math.log10(raw)),
      step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((value) => value >= raw - 1e-9), margin = span * .06, ticks = [];
    for (let value = Math.ceil(low / step) * step; value <= high + step * .001; value += step) ticks.push(Math.round(value));
    if (ticks.at(-1) < high && high - ticks.at(-1) > step * .55) ticks.push(Math.round(ticks.at(-1) + step));
    return { low: low < 0 ? low - margin : 0, high: Math.max(high + margin, ticks.at(-1)), ticks };
  }
  const axisLabel = (cents) => {
    const value = Math.abs(cents) / 100, text = value >= 1e6 ? `${(value / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : value >= 1e3 ? `${(value / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : value.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
    return cents < 0 ? `−${text}` : text;
  };
  function chartSeries({ days = [], forecast = null, key }) {
    const total = daysInMonth(key), real = new Map(days.map((day) => [Number(day.key.slice(8)) - 1, day])), future = new Map((forecast?.days || []).map((day) => [Number(day.key.slice(8)) - 1, day])),
      lastReal = days.length ? Number(days.at(-1).key.slice(8)) - 1 : -1;
    let accumulated = days.at(-1)?.accumulatedCents || 0;
    return Array.from({ length: total }, (_, index) => {
      const key_ = dayKey(key, index), row = real.get(index), ahead = future.get(index);
      if (ahead) accumulated += ahead.netCents;
      if (row) return { key: key_, kind: "real", inCents: row.inCents, outCents: row.outCents, netCents: row.netCents, accumulatedCents: row.accumulatedCents, count: row.count };
      if (ahead && index > lastReal) return { key: key_, kind: "forecast", inCents: ahead.inCents, outCents: ahead.outCents, netCents: ahead.netCents, accumulatedCents: accumulated, count: ahead.count };
      return { key: key_, kind: "empty", inCents: 0, outCents: 0, netCents: 0, accumulatedCents: null, count: 0 };
    });
  }
  function chartGeometry({ series, mode = "result", width = 720, height = 320 }) {
    const compact = width < 520, left = compact ? 42 : 54, right = compact ? 6 : 14, top = 54, bottom = height - 24, total = series.length, slot = (width - left - right) / total,
      barWidth = Math.max(2, Math.min(24, slot - 2, slot * .66)), gap = compact ? 34 : 38, split = top + (bottom - top - gap) * .56,
      panels = mode === "result" ? { line: [top, split], bars: [split + gap, bottom] } : mode === "flow" ? { line: [top, split], bars: [top, bottom] } : { line: [top, bottom], bars: [bottom, bottom] },
      accumulated = series.filter((day) => day.accumulatedCents !== null).map((day) => day.accumulatedCents),
      lineScale = niceScale(accumulated, mode === "balance" ? 4 : 3), barScale = niceScale(mode === "flow" ? series.flatMap((day) => [day.inCents, -day.outCents]) : series.map((day) => day.netCents), mode === "flow" ? 5 : 2),
      at = (scale, [from, to]) => (value) => to - (value - scale.low) / (scale.high - scale.low) * (to - from), yLine = at(lineScale, panels.line), yBar = at(barScale, panels.bars), zero = yBar(0),
      tall = (value) => value ? Math.max(1.5, Math.abs(yBar(value) - zero)) : 0;
    const points = series.map((day, index) => {
      const up = mode === "flow" ? day.inCents : Math.max(0, day.netCents), down = mode === "flow" ? day.outCents : Math.max(0, -day.netCents), shown = mode !== "balance";
      return { key: day.key, kind: day.kind, x: left + slot * (index + .5), line: day.accumulatedCents === null ? null : yLine(day.accumulatedCents), up: shown ? tall(up) : 0, down: shown ? tall(down) : 0 };
    });
    return {
      width, height, left, right, top, bottom, slot, barWidth, compact, mode, zero, zeroLine: yLine(0), panels, points,
      lineOpacity: mode === "flow" ? 0 : 1, barOpacity: mode === "balance" ? 0 : 1,
      lineTicks: mode === "flow" ? [] : lineScale.ticks.map((value) => ({ value, y: yLine(value), text: axisLabel(value) })), barTicks: mode === "balance" ? [] : barScale.ticks.map((value) => ({ value, y: yBar(value), text: axisLabel(value) })),
    };
  }
  const round = (value) => Math.round(value * 100) / 100;
  // Barra com a ponta arredondada e a base reta, encostada no zero.
  function barPath(x, width, base, size, direction) {
    if (size < .5) return "";
    const radius = Math.min(4, width / 2, size), end = base + direction * size, left = round(x - width / 2), right = round(x + width / 2), turn = round(end - direction * radius);
    return `M${left} ${round(base)}V${turn}Q${left} ${round(end)} ${round(left + radius)} ${round(end)}H${round(right - radius)}Q${right} ${round(end)} ${right} ${turn}V${round(base)}Z`;
  }
  const linePath = (points) => points.map((point, index) => `${index ? "L" : "M"}${round(point.x)} ${round(point.line)}`).join("");
  function nearestDay(geometry, x) {
    return Math.max(0, Math.min(geometry.points.length - 1, Math.floor((x - geometry.left) / geometry.slot)));
  }

  // ---------- Partes em HTML ----------
  function sparkline(trend) {
    const current = trend?.current || [], previous = trend?.previous || [];
    if (current.length < 2 || !current.some(Boolean)) return "";
    const all = [...current, ...previous, 0], low = Math.min(...all), span = Math.max(...all) - low || 1, length = Math.max(current.length, previous.length) - 1,
      path = (values) => values.map((value, index) => `${index ? "L" : "M"}${round(index / length * 100)} ${round(26 - (value - low) / span * 24)}`).join("");
    return `<svg class="fsum-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">${previous.length ? `<path class="is-before" d="${path(previous)}"/>` : ""}<path d="${path(current)}"/></svg>`;
  }
  const valueMarkup = (id, cents, text, options = {}) => cents === null || cents === undefined
    ? `<strong class="fsum-value is-text">${esc(text)}</strong>`
    : `<strong class="fsum-value${options.signed && cents < 0 ? " is-negative" : ""}" data-value="${esc(id)}" data-cents="${cents}"${options.signed ? " data-signed" : ""}>${options.signed ? signed(cents) : money(cents)}</strong>`;
  function kpisMarkup(view) {
    return view.cards.map((card) => `<article class="fsum-kpi" data-kpi="${card.id}">
      <h3>${esc(card.label)}</h3>${valueMarkup(card.id, card.cents, card.text, card)}
      <p class="${card.warn ? "is-warn" : ""}">${card.comparison ? `<b class="${card.comparison.percent < 0 ? "is-down" : "is-up"}">${card.comparison.percent > 0 ? "+" : card.comparison.percent < 0 ? "−" : ""}${Math.abs(card.comparison.percent)}%</b> sobre ${esc(card.comparison.label)}` : esc(card.note)}</p>${sparkline(card.trend)}
    </article>`).join("");
  }
  function flowHeadMarkup(view) {
    const { cash } = view.indicators;
    return `<div><h2>${view.key === view.today.slice(0, 7) ? "Fluxo do mês" : `Fluxo de ${monthTitle(view.key).toLowerCase()}`}</h2>${valueMarkup("total", cash.resultCents, "", { signed: true })}</div>
      <dl><div><dt><i class="fsum-key is-in"></i>Entradas</dt><dd>${money(cash.inCents)}</dd></div><div><dt><i class="fsum-key is-out"></i>Saídas</dt><dd>${money(cash.outCents)}</dd></div></dl>`;
  }
  function legendMarkup(view, mode) {
    const forecast = view.forecast, item = (key, text) => `<span><i class="fsum-key ${key}"></i>${text}</span>`;
    return [
      ...(mode === "result" ? [item("is-in", "Dia positivo"), item("is-out", "Dia negativo")] : mode === "flow" ? [item("is-in", "Entradas do dia"), item("is-out", "Saídas do dia")] : []),
      ...(mode === "flow" ? [] : [item("is-line", "Saldo acumulado no mês")]),
      ...(forecast ? [item(mode === "flow" ? "is-ahead" : "is-dots", "Previsto com data marcada")] : []),
    ].join("");
  }
  function chartNote(view) {
    if (!view.days.some((day) => day.count) && !view.forecast) return "Nenhum dinheiro entrou ou saiu neste período.";
    if (view.creditPending) return "Calculando a previsão com as faturas…";
    if (view.data.truncated) return "Este mês passou do limite de lançamentos por consulta. Os totais podem estar incompletos e a previsão fica desligada.";
    if (view.data.creditLoadError) return "Sem as faturas dos cartões, a previsão fica desligada.";
    if (view.forecast) return "A previsão soma só contas, faturas e recebimentos com data até o fim do mês. Fiado sem data e recebimento atrasado ficam de fora.";
    return "O saldo acumulado começa em zero no dia 1º. Ele mostra o movimento do mês, não o saldo das contas.";
  }
  function positionMarkup(view) {
    const { availableCents, hasAccounts, payable, receivable } = view.indicators, pending = view.creditPending, parts = [];
    if (receivable.creditCents) parts.push(`Fiado ${money(receivable.creditCents)}`);
    if (receivable.entriesCents) parts.push(`lançado ${money(receivable.entriesCents)}`);
    const receivableNote = receivable.partial ? "Há contas de clientes a conferir" : parts.length > 1 ? parts.join(", ") : receivable.creditCents ? "Fiado dos clientes" : receivable.entriesCents ? "Recebimentos lançados" : receivable.creditCents === null && view.commercial ? "Fiado sem acesso neste perfil" : "Nada em aberto",
      payableNote = pending ? "Somando as faturas…" : view.data.creditLoadError ? "Sem as faturas dos cartões" : payable.overdueCents ? `${money(payable.overdueCents)} já venceu` : payable.invoiceCents ? `${money(payable.invoiceCents)} em faturas` : payable.count ? `Com vencimento em ${shortMonth(view.key)}` : "Nada vence neste mês",
      end = dayKey(view.key, daysInMonth(view.key) - 1), row = (id, label, cents, note, options = {}) => `<div class="fsum-row"><dt>${label}<small class="${options.warn ? "is-warn" : ""}">${esc(note)}</small></dt><dd>${options.pending ? `<span class="fsum-wait" aria-label="Calculando"></span>` : valueMarkup(id, cents, "", options)}</dd></div>`;
    return `<h2>Disponível agora</h2>
      ${hasAccounts ? `${valueMarkup("available", availableCents, "")}<p>Contas e carteiras. Não inclui limite de cartão nem valores a receber.</p>` : `<p>Cadastre uma conta ou carteira para acompanhar o dinheiro disponível.</p><button class="fsum-link" type="button" data-financial-add-product>${icon("plus")} Adicionar conta</button>`}
      <dl>${row("receivable", "A receber", receivable.totalCents, receivableNote, { warn: receivable.partial })}${row("payable", "A pagar", payable.totalCents, payableNote, { warn: !pending && payable.overdueCents > 0, pending })}${view.forecast ? row("forecast", `Saldo previsto em ${shortDay(end)}`, view.forecast.endCents, `Após ${plural(view.forecast.count, "compromisso com data", "compromissos com data")}`) : ""}</dl>`;
  }
  const spaceLabel = (view, entry) => view.consolidated ? view.spaces.find((space) => space.id === String(entry.financialSpaceId || ""))?.name || entry.financialSpaceName || "" : "";
  function movementsMarkup(view, day) {
    const date = longDay(day), ahead = day > view.today, title = day === view.today ? "Movimentações de hoje" : `Movimentações de ${shortDay(day).replace(" ", " de ")}`;
    if (ahead) {
      const due = view.commitments.filter((item) => item.day === day);
      return `<header><h2>Previsto para ${esc(date)}</h2></header>${due.length ? `<ul class="fsum-list">${due.map((item) => commitmentMarkup(view, item)).join("")}</ul>` : `<p class="fsum-empty">Nada marcado para este dia.</p>`}`;
    }
    const rows = dayMovements(view.data, view.key, day, view.engine), total = view.days.find((item) => item.key === day)?.netCents || 0;
    return `<header><h2>${esc(title)}</h2>${rows.some((row) => row.realized) ? `<b class="${total < 0 ? "is-negative" : ""}">${signed(total)}</b>` : ""}</header>
      ${rows.length ? `<ul class="fsum-list">${rows.slice(0, 5).map(({ entry, realized }) => {
        const incoming = entry.direction === "in", transfer = entry.sourceType === "transfer", meta = [entry.categoryName, spaceLabel(view, entry)].filter(Boolean).join(", ");
        return `<li><button type="button" data-financial-entry-id="${esc(entry.id)}"><span class="fsum-mark ${realized ? incoming ? "is-in" : "is-out" : ""}">${icon(transfer ? "arrow-left-right" : incoming ? "arrow-down-left" : entry.cashFlowEffect === false ? "credit-card" : "arrow-up-right")}</span><span><b>${esc(entry.description)}</b><small>${esc(transfer ? "Transferência entre contas" : entry.cashFlowEffect === false ? `No crédito, não saiu do caixa${meta ? `. ${meta}` : ""}` : meta || "Sem categoria")}</small></span><em>${realized ? `${incoming ? "+" : "−"} ` : ""}${money(entry.amountCents)}</em></button></li>`;
      }).join("")}</ul>${rows.length > 5 ? `<button class="fsum-link" type="button" data-financial-view="entries">Ver mais ${plural(rows.length - 5, "lançamento", "lançamentos")}</button>` : ""}` : `<p class="fsum-empty">Sem movimento neste dia. Toque em outro dia do gráfico.</p>`}`;
  }
  function commitmentMarkup(view, { entry, day, overdue, inDays }) {
    const invoice = entry.entityType === "credit_card_invoice", incoming = entry.direction === "in", when = inDays === 0 ? "Vence hoje" : overdue ? `Venceu há ${plural(-inDays, "dia", "dias")}` : inDays === 1 ? "Vence amanhã" : `Vence em ${inDays} dias`,
      target = invoice ? `data-financial-invoice-id="${esc(entry.creditCardInvoiceId)}" data-financial-invoice-home="${esc(entry.cardHomeSpaceId || entry.financialSpaceId || "")}" data-financial-target-space="${esc(entry.financialSpaceId || "")}"` : `data-financial-entry-id="${esc(entry.id)}"`,
      place = spaceLabel(view, invoice ? { ...entry, financialSpaceId: entry.cardHomeSpaceId || entry.financialSpaceId } : entry);
    return `<li><button type="button" ${target}><time datetime="${day}"><b>${Number(day.slice(8))}</b><small>${shortMonth(day.slice(0, 7))}</small></time><span><b>${esc(entry.description)}</b><small class="${overdue ? "is-warn" : ""}">${overdue ? icon("triangle-alert") : ""}${esc(incoming ? when.replace("Vence ", "Entra ").replace("Venceu", "Atrasado") : when)}${place ? `, ${esc(place)}` : ""}</small></span><em>${incoming ? "+ " : ""}${money(entry.amountCents)}</em></button></li>`;
  }
  function commitmentsMarkup(view) {
    const items = view.commitments, shown = items.slice(0, 5);
    return `<header><h2>Próximos compromissos</h2><button class="fsum-link" type="button" data-financial-view="accounts">Ver agenda</button></header>
      ${shown.length ? `<ul class="fsum-list">${shown.map((item) => commitmentMarkup(view, item)).join("")}</ul>` : `<p class="fsum-empty">${view.creditPending ? "Buscando as faturas dos cartões…" : `Nenhuma conta em aberto com vencimento em ${esc(monthTitle(view.key).toLowerCase())}.`}</p>`}`;
  }
  function othersMarkup(view) {
    return view.others.length ? `<h2>Outros saldos</h2><dl>${view.others.slice(0, 4).map((account) => `<div class="fsum-row"><dt>${esc(account.name || account.institution || "Conta")}<small>Fora do disponível</small></dt><dd>${money(view.engine.financialAccountBalance(account))}</dd></div>`).join("")}</dl>` : "";
  }
  function spacesMarkup(view) {
    const items = view.data.spaceSummaries || [];
    return view.consolidated && items.length > 1 ? `<header><h2>Caixa por Espaço</h2><button class="fsum-link" type="button" data-financial-open-spaces>Gerenciar visões</button></header><div>${items.map((item) => `<button type="button" data-financial-space-detail="${esc(item.financialSpaceId)}">${icon(item.financialSpaceIcon || "wallet")}<span><b>${esc(item.financialSpaceName)}</b><small class="${item.resultCents < 0 ? "is-negative" : ""}">${signed(item.resultCents || 0)} no mês</small></span></button>`).join("")}</div>` : "";
  }
  function alertMarkup(view) {
    if (view.staleSince) return `<p role="status">${icon("wifi-off")}<span>Não foi possível atualizar. Estes valores são das ${esc(new Date(view.staleSince).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }))}. Pagamentos e recebimentos precisam de conexão.</span><button class="fsum-link" type="button" data-financial-retry>Tentar de novo</button></p>`;
    return view.data.creditLoadError ? `<p role="status">${icon("triangle-alert")}<span>Não foi possível carregar os cartões. Entradas, saídas e contas estão atualizadas.</span><button class="fsum-link" type="button" data-financial-retry-cards>Tentar de novo</button></p>` : "";
  }
  const ACTIONS = [["income", "plus", "Entrada"], ["expense", "minus", "Despesa"], ["payment", "receipt-text", "Pagar conta"], ["transfer", "arrow-left-right", "Transferir"]];
  const actionAttribute = { income: 'data-financial-new="income"', expense: 'data-financial-new="expense"', payment: "data-financial-register-payment", transfer: "data-financial-transfer" };
  function shellMarkup({ nav = "", context = "", cashRegister = false } = {}) {
    const menu = [["income", "plus", "Nova entrada"], ["expense", "minus", "Nova despesa"], ["payment", "receipt-text", "Pagar conta"], ["transfer", "arrow-left-right", "Transferir"]];
    return `<div class="fsum" aria-live="off">
      <div class="fsum-bar"><div class="fsum-nav" data-part="nav">${nav}</div><div class="fsum-context" data-part="context" data-tour="financial-spaces">${context}</div>
        <div class="fsum-new"><button type="button" class="fsum-new-button" data-fsum-menu aria-haspopup="true" aria-expanded="false">${icon("plus")}<span>Lançamento</span></button><div class="fsum-menu" role="menu" hidden>${menu.map(([id, symbol, label]) => `<button type="button" role="menuitem" ${actionAttribute[id]}>${icon(symbol)}${label}</button>`).join("")}${cashRegister ? `<button type="button" role="menuitem" data-cash-open-panel data-cash-view="finance">${icon("calculator")}Caixas</button>` : ""}<button type="button" role="menuitem" data-financial-save-view>${icon("bookmark")}Salvar esta visão</button></div></div></div>
      <div class="fsum-alert" data-part="alert"></div>
      <section class="fsum-kpis" data-part="kpis" aria-label="Resultados do período" data-tour="finance-summary"></section>
      <div class="fsum-body"><div class="fsum-main">
      <section class="fsum-flow" aria-label="Movimentação financeira">
        <header data-part="flow"></header>
        <div class="fsum-modes" role="group" aria-label="O que mostrar no gráfico">${MODES.map(([id, label, rest]) => `<button type="button" data-fsum-mode="${id}" aria-pressed="false">${label}${rest ? `<span>${rest}</span>` : ""}</button>`).join("")}</div>
        <div class="fsum-chart" tabindex="0" role="slider" aria-label="Dia do gráfico" aria-valuemin="1"><svg aria-hidden="true" focusable="false"></svg><div class="fsum-tip" hidden></div></div>
        <div class="fsum-legend" data-part="legend"></div>
        <p class="fsum-note" data-part="note"></p>
        <details class="fsum-table"><summary>Ver valores por dia</summary><div></div></details>
      </section>
      <nav class="fsum-actions" aria-label="Lançar">${ACTIONS.map(([id, symbol, label]) => `<button type="button" ${actionAttribute[id]}>${icon(symbol)}<span>${label}</span></button>`).join("")}${cashRegister ? `<button type="button" class="is-wide" data-cash-open-panel data-cash-view="finance">${icon("calculator")}<span>Caixas</span></button>` : ""}</nav>
      <div class="fsum-lists"><section class="fsum-day" data-part="day" aria-label="Movimentações do dia"></section><section class="fsum-due" data-part="due" aria-label="Próximos compromissos"></section></div>
      <section class="fsum-spaces" data-part="spaces" aria-label="Espaços"></section>
      </div><div class="fsum-side">
      <section class="fsum-position" data-part="position" aria-label="Posição financeira"></section>
      <div class="fsum-cards" data-part="cards"></div>
      <section class="fsum-others" data-part="others" aria-label="Outros saldos"></section>
      </div></div>
    </div>`;
  }

  // ---------- Montagem e atualização ----------
  let current = null;
  const reduced = () => root.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const SVG = "http://www.w3.org/2000/svg";
  const node = (name, attributes = {}, text) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  function tweenValues(host, before) {
    if (reduced()) return;
    for (const element of host.querySelectorAll("[data-value]")) {
      const from = before.get(element.dataset.value), to = Number(element.dataset.cents);
      if (from === undefined || from === to) continue;
      const format = element.hasAttribute("data-signed") ? signed : money, start = performance.now();
      const step = (time) => {
        const progress = Math.min(1, (time - start) / VALUE_MS), eased = 1 - (1 - progress) ** 3;
        if (!element.isConnected) return;
        element.textContent = format(progress < 1 ? Math.round(from + (to - from) * eased) : to);
        if (progress < 1) requestAnimationFrame(step);
      };
      element.classList.add("is-changed");
      requestAnimationFrame(step);
    }
  }
  function patch(name, html) {
    const host = current.hosts[name];
    if (!host || current.html[name] === html) return null;
    const before = new Map([...host.querySelectorAll("[data-value]")].map((element) => [element.dataset.value, Number(element.dataset.cents)]));
    host.innerHTML = html;
    current.html[name] = html;
    if (before.size) tweenValues(host, before);
    return host;
  }
  function mount(page, options = {}) {
    destroy();
    page.innerHTML = shellMarkup(options);
    const shell = page.querySelector(".fsum"), chart = shell.querySelector(".fsum-chart"), abort = new AbortController(), signal = abort.signal;
    current = { page, shell, chart, svg: chart.querySelector("svg"), tip: chart.querySelector(".fsum-tip"), abort, html: { nav: options.nav || "", context: options.context || "" }, hosts: {}, mode: current?.mode || memory.mode, day: "", hover: -1, geometry: null, shown: null, onChange: options.onChange || (() => {}) };
    for (const host of shell.querySelectorAll("[data-part]")) current.hosts[host.dataset.part] = host;
    const closeMenu = (focus = false) => {
      const button = shell.querySelector("[data-fsum-menu]"), menu = shell.querySelector(".fsum-menu");
      if (menu.hidden) return;
      menu.hidden = true; button.setAttribute("aria-expanded", "false");
      if (focus) button.focus();
    };
    shell.addEventListener("click", (event) => {
      const mode = event.target.closest("[data-fsum-mode]"), toggle = event.target.closest("[data-fsum-menu]");
      if (mode) return setMode(mode.dataset.fsumMode);
      if (toggle) {
        const menu = shell.querySelector(".fsum-menu"), open = menu.hidden;
        menu.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
        if (open && event.detail === 0) menu.querySelector("button").focus();
      } else closeMenu();
    }, { signal });
    shell.addEventListener("keydown", (event) => {
      const menu = event.target.closest(".fsum-menu");
      if (event.key === "Escape") closeMenu(true);
      else if (menu && ["ArrowDown", "ArrowUp"].includes(event.key)) {
        const items = [...menu.querySelectorAll("button")], index = items.indexOf(document.activeElement);
        event.preventDefault(); items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
    }, { signal });
    document.addEventListener("pointerdown", (event) => { if (!event.target.closest?.(".fsum-new")) closeMenu(); }, { signal });
    shell.querySelector(".fsum-table").addEventListener("toggle", tableDetails, { signal });
    bindChart(chart, signal);
    // O tamanho vem do observador, depois do layout do navegador: abrir e atualizar não forçam medição.
    current.observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width), height = Math.round(entry.contentRect.height);
      if (!current?.view || !width || width === current.size?.width && height === current.size.height) return;
      const first = !current.size;
      current.size = { width, height };
      drawChart({ enter: first && current.enterPending });
    });
    current.observer.observe(chart);
    return current;
  }
  const memory = { mode: "result", entered: "" };
  function mounted(page) { return Boolean(current && current.page === page && current.shell.isConnected); }
  function update(view, { nav, context, cards = "", scope = "" } = {}) {
    if (!current) return [];
    const changed = [], entering = `${scope}|${view.key}`, fresh = current.entered !== entering, put = (name, html) => { const host = patch(name, html); if (host) changed.push(host); };
    current.view = view; current.entered = entering;
    if (fresh || !current.day.startsWith(view.key)) current.day = view.defaultDay;
    if (nav !== undefined) put("nav", nav);
    if (context !== undefined) put("context", context);
    put("alert", alertMarkup(view)); put("kpis", kpisMarkup(view)); put("flow", flowHeadMarkup(view)); put("legend", legendMarkup(view, current.mode)); put("note", esc(chartNote(view)));
    // Na abertura, gráfico e indicadores aparecem primeiro; saldos, cartões e listas entram no quadro seguinte.
    const rest = () => {
      const owner = current, parts = [], add = (name, html) => { const host = patch(name, html); if (host) parts.push(host); };
      cancelAnimationFrame(owner.fillFrame); clearTimeout(owner.fillTimer); owner.filled = true; owner.fill = null;
      add("position", positionMarkup(view)); add("cards", cards); add("day", movementsMarkup(view, owner.day)); add("due", commitmentsMarkup(view)); add("others", othersMarkup(view)); add("spaces", spacesMarkup(view));
      return parts;
    };
    if (current.filled) changed.push(...rest());
    else {
      const owner = current, fill = owner.fill = () => { if (current === owner && owner.fill === fill) owner.onChange(rest()); };
      cancelAnimationFrame(owner.fillFrame); clearTimeout(owner.fillTimer);
      owner.fillFrame = requestAnimationFrame(() => { owner.fillTimer = setTimeout(() => owner.fill?.(), 0); });
    }
    current.hosts.kpis.dataset.count = view.cards.length;
    current.shell.classList.toggle("is-calm", !view.days.some((day) => day.count) && !view.forecast);
    const signature = JSON.stringify([view.key, view.days.map((day) => [day.inCents, day.outCents]), view.forecast?.days.map((day) => day.netCents), view.forecast?.startCents]);
    if (signature !== current.signature) { current.signature = signature; current.series = chartSeries(view); current.enterPending = fresh; drawChart({ animate: !fresh, enter: fresh }); tableDetails(); }
    return changed;
  }
  function setMode(mode) {
    if (!current || mode === current.mode) return;
    current.mode = memory.mode = mode;
    patch("legend", legendMarkup(current.view, mode));
    drawChart({ animate: true });
  }
  // Interpola posições entre duas vistas do mesmo mês. Dura 320 ms e nunca bloqueia toque ou clique.
  function drawChart({ animate = false, enter = false } = {}) {
    const { chart, view, mode, svg } = current;
    current.shell.querySelectorAll("[data-fsum-mode]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.fsumMode === mode)));
    current.shell.querySelector(".fsum-modes").dataset.active = mode;
    if (!current.size) return;
    const { width, height } = current.size;
    const series = chartSeries(view), geometry = chartGeometry({ series, mode, width, height }), from = current.shown;
    current.series = series; current.geometry = geometry;
    const same = from && from.points.length === geometry.points.length && from.width === geometry.width && from.height === geometry.height && current.drawnKey === view.key;
    if (!same || !current.layers || enter) buildLayers(svg, geometry, view);
    current.drawnKey = view.key;
    paintForecast(geometry, view);
    paintFrame(geometry, animate && same && !reduced() ? { ...geometry, ...pick(from) } : geometry);
    paintAxes(geometry); paintSelection();
    cancelAnimationFrame(current.frame);
    if (animate && same && !reduced()) {
      const start = performance.now(), begin = pick(from), step = (time) => {
        if (!current || current.geometry !== geometry) return;
        const progress = Math.min(1, (time - start) / DRAW_MS), eased = 1 - (1 - progress) ** 3;
        paintFrame(geometry, progress < 1 ? mix(begin, geometry, eased) : geometry);
        if (progress < 1) current.frame = requestAnimationFrame(step);
      };
      current.frame = requestAnimationFrame(step);
    }
    if (enter && !reduced()) {
      chart.classList.add("is-entering");
      clearTimeout(current.enterTimer); current.enterTimer = setTimeout(() => chart.classList.remove("is-entering"), 1000);
    }
  }
  const pick = (shape) => ({ zero: shape.zero, points: shape.points, lineOpacity: shape.lineOpacity, barOpacity: shape.barOpacity, zeroLine: shape.zeroLine });
  const lerp = (from, to, ratio) => from === null || to === null ? to : from + (to - from) * ratio;
  const mix = (from, to, ratio) => ({
    zero: lerp(from.zero, to.zero, ratio), zeroLine: lerp(from.zeroLine, to.zeroLine, ratio), lineOpacity: lerp(from.lineOpacity, to.lineOpacity, ratio), barOpacity: lerp(from.barOpacity, to.barOpacity, ratio),
    points: to.points.map((point, index) => ({ ...point, line: lerp(from.points[index].line, point.line, ratio), up: lerp(from.points[index].up, point.up, ratio), down: lerp(from.points[index].down, point.down, ratio) })),
  });
  function buildLayers(svg, geometry, view) {
    const { width, height, points, slot, top, bottom } = geometry, layers = {};
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`); svg.replaceChildren();
    const add = (name, element, parent = svg) => { layers[name] = element; parent.append(element); return element; };
    add("future", node("rect", { class: "fsum-ahead", y: top - 6, height: bottom - top + 6, rx: 6 }));
    add("axes", node("g", { class: "fsum-axes" }));
    add("guide", node("line", { class: "fsum-guide", y1: top - 8, y2: bottom }));
    const bars = add("bars", node("g", { class: "fsum-bars" }));
    layers.up = []; layers.down = [];
    points.forEach((point, index) => {
      const group = node("g", { style: `--i:${index}` });
      layers.up.push(node("path", { class: "is-in" })); layers.down.push(node("path", { class: "is-out" }));
      group.append(layers.up[index], layers.down[index]); bars.append(group);
    });
    const line = add("line", node("g", { class: "fsum-line" }));
    add("area", node("path", { class: "fsum-area" }), line); add("real", node("path", { class: "fsum-real", pathLength: 1 }), line); add("ahead", node("path", { class: "fsum-dots" }), line); add("dot", node("circle", { class: "fsum-dot", r: 5 }), line);
    const days = node("g", { class: "fsum-days" }), every = width < 420 ? 7 : width < 760 ? 5 : 3, currentDay = points.findIndex((point) => point.key === view.today);
    points.forEach((point, index) => {
      const isToday = index === currentDay;
      if (!isToday && (index % every || currentDay >= 0 && Math.abs(index - currentDay) * slot < 34)) return;
      days.append(node("text", { x: round(point.x), y: height - 6, class: isToday ? "is-today" : "" }, isToday ? "hoje" : index + 1));
    });
    svg.append(days); current.layers = layers;
  }
  // A previsão pode chegar depois do realizado (faturas): só muda o estilo dos dias à frente.
  function paintForecast({ points, slot, left }, view) {
    const { layers } = current, first = view.forecast ? points.findIndex((point) => point.kind === "forecast") : -1;
    layers.future.style.display = first < 0 ? "none" : "";
    if (first >= 0) { layers.future.setAttribute("x", round(left + slot * first)); layers.future.setAttribute("width", round(slot * (points.length - first))); }
    points.forEach((point, index) => layers.bars.childNodes[index].classList.toggle("is-ahead", point.kind === "forecast"));
  }
  function paintFrame(geometry, shape) {
    const { layers, series } = current, real = shape.points.filter((point) => point.kind === "real"), lastReal = real.at(-1), ahead = shape.points.filter((point) => point.kind === "forecast");
    shape.points.forEach((point, index) => {
      layers.up[index].setAttribute("d", barPath(point.x, geometry.barWidth, shape.zero, point.up, -1));
      layers.down[index].setAttribute("d", barPath(point.x, geometry.barWidth, shape.zero, point.down, 1));
    });
    const path = linePath(real);
    layers.real.setAttribute("d", path);
    layers.area.setAttribute("d", real.length ? `${path}L${round(lastReal.x)} ${round(shape.zeroLine)}L${round(real[0].x)} ${round(shape.zeroLine)}Z` : "");
    layers.ahead.setAttribute("d", ahead.length && lastReal ? linePath([lastReal, ...ahead]) : linePath(ahead));
    layers.line.style.opacity = shape.lineOpacity; layers.bars.style.opacity = shape.barOpacity;
    current.shown = { width: geometry.width, height: geometry.height, ...pick(shape) };
    if (series) placeDot(shape);
  }
  function placeDot(shape = current.shown) {
    const { layers } = current, point = shape.points[activeIndex()];
    layers.dot.style.display = point && point.line !== null ? "" : "none";
    if (point && point.line !== null) { layers.dot.setAttribute("cx", round(point.x)); layers.dot.setAttribute("cy", round(point.line)); layers.dot.classList.toggle("is-ahead", point.kind === "forecast"); }
  }
  function paintAxes(geometry) {
    const { axes } = current.layers, { width, right, panels, mode } = geometry, rows = [];
    const draw = (ticks) => ticks.forEach((tick) => rows.push(node("line", { x1: geometry.left, x2: width - right, y1: round(tick.y), y2: round(tick.y), class: tick.value === 0 ? "is-zero" : "" }), node("text", { x: geometry.left - 8, y: round(tick.y + 4) }, tick.text)));
    draw(geometry.lineTicks); draw(geometry.barTicks);
    const title = (text, y) => rows.push(node("text", { x: geometry.left, y: round(y), class: "fsum-axis-title" }, text));
    // O título do primeiro painel fica no topo; a faixa abaixo dele é do marcador do dia.
    if (mode !== "flow") title("Saldo acumulado no mês (R$)", 12);
    if (mode !== "balance") title(mode === "flow" ? "Entradas acima e saídas abaixo do zero (R$)" : "Resultado de cada dia (R$)", mode === "flow" ? 12 : panels.bars[0] - 12);
    axes.replaceChildren(...rows);
  }
  const selectedIndex = () => Number(current.day.slice(8)) - 1;
  const activeIndex = () => current.hover >= 0 ? current.hover : selectedIndex();
  function dayText(day) {
    const ahead = day.kind === "forecast";
    return { title: `${longDay(day.key)}${ahead ? ", previsto" : ""}`, rows: day.kind === "empty" ? [] : [[ahead ? "Resultado previsto" : "Resultado do dia", signed(day.netCents), day.netCents < 0 ? "is-out" : "is-in"], ["Entradas", money(day.inCents), "is-in"], ["Saídas", money(day.outCents), "is-out"], [ahead ? "Acumulado previsto" : "Acumulado no mês", money(day.accumulatedCents), ahead ? "is-dots" : "is-line"]] };
  }
  function paintSelection() {
    const { chart, tip, layers, geometry, series } = current, index = activeIndex(), day = series[index], point = geometry?.points[index], open = current.hover >= 0 || current.reading === true;
    if (!day || !layers) return;
    layers.guide.setAttribute("x1", round(point.x)); layers.guide.setAttribute("x2", round(point.x));
    layers.bars.childNodes.forEach((group, item) => group.classList.toggle("is-active", item === index));
    placeDot();
    const text = dayText(day);
    tip.hidden = false; tip.classList.toggle("is-open", open);
    const head = document.createElement("b"); head.textContent = open ? text.title : shortDay(day.key);
    const body = open ? text.rows.map(([label, value, key]) => {
      const row = document.createElement("span"), mark = document.createElement("i"), strong = document.createElement("strong"), small = document.createElement("small");
      mark.className = `fsum-key ${key}`; strong.textContent = value; small.textContent = label; row.append(mark, small, strong); return row;
    }) : (() => { const strong = document.createElement("strong"); strong.textContent = day.count ? signed(day.netCents) : day.kind === "real" ? "sem movimento" : "nada previsto"; return [strong]; })();
    if (open && !text.rows.length) { const empty = document.createElement("small"); empty.textContent = "Nada previsto com data marcada"; body.push(empty); }
    tip.replaceChildren(head, ...body);
    // Aberto, o marcador fica ao lado do dia escolhido e deixa a guia e o ponto à vista.
    // A porcentagem é a largura do próprio marcador: o CSS posiciona sem medir a página.
    const at = Math.round(point.x), x = !open ? `${at}px - 50%` : at > geometry.width / 2 ? `${at - 12}px - 100%` : `${at + 12}px`;
    tip.style.transform = `translateX(max(2px, min(${geometry.width - 2}px - 100%, ${x})))`;
    chart.setAttribute("aria-valuemax", series.length); chart.setAttribute("aria-valuenow", index + 1);
    chart.setAttribute("aria-valuetext", [text.title, ...(text.rows.length ? text.rows.map(([label, value]) => `${label} ${value}`) : ["sem valores"])].join(", "));
  }
  function selectDay(index) {
    const day = current.series?.[Math.max(0, Math.min(current.series.length - 1, index))]?.key;
    if (!day || day === current.day) return paintSelection();
    current.day = day; paintSelection();
    const host = patch("day", movementsMarkup(current.view, day));
    if (host) { host.classList.add("is-swapped"); current.onChange([host]); }
  }
  function bindChart(chart, signal) {
    const indexAt = (event) => nearestDay(current.geometry, event.clientX - chart.getBoundingClientRect().left);
    let scrubbing = false, queued = 0;
    const hover = (index) => { if (index === current.hover) return; current.hover = index; cancelAnimationFrame(queued); queued = requestAnimationFrame(() => current?.series && paintSelection()); };
    chart.addEventListener("pointerdown", (event) => { if (!current.geometry || event.button > 0) return; scrubbing = event.pointerType !== "mouse"; current.reading = true; selectDay(indexAt(event)); }, { signal });
    chart.addEventListener("pointermove", (event) => {
      if (!current.geometry) return;
      if (event.pointerType === "mouse") hover(indexAt(event)); else if (scrubbing) selectDay(indexAt(event));
    }, { signal });
    const leave = () => { scrubbing = false; current.reading = document.activeElement === chart && chart.matches(":focus-visible"); if (current.hover >= 0) hover(-1); else if (current.series) paintSelection(); };
    chart.addEventListener("pointerleave", (event) => { if (event.pointerType === "mouse") leave(); }, { signal });
    chart.addEventListener("pointercancel", leave, { signal });
    chart.addEventListener("focus", () => { if (chart.matches(":focus-visible")) { current.reading = true; if (current.series) paintSelection(); } }, { signal });
    chart.addEventListener("blur", () => { current.reading = false; if (current.series) paintSelection(); }, { signal });
    chart.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -7, PageUp: 7 }[event.key], index = event.key === "Home" ? 0 : event.key === "End" ? current.series.length - 1 : step ? selectedIndex() + step : null;
      if (index === null) return;
      event.preventDefault(); current.hover = -1; current.reading = true; selectDay(index);
    }, { signal });
  }
  function tableDetails() {
    const details = current?.shell.querySelector(".fsum-table");
    if (!details?.open || !current.series) return;
    const rows = current.series.filter((day) => day.count);
    details.lastElementChild.innerHTML = rows.length ? `<table><thead><tr><th scope="col">Dia</th><th scope="col">Entradas</th><th scope="col">Saídas</th><th scope="col">Resultado</th><th scope="col">Acumulado</th></tr></thead><tbody>${rows.map((day) => `<tr class="${day.kind === "forecast" ? "is-ahead" : ""}"><th scope="row">${shortDay(day.key)}${day.kind === "forecast" ? " (previsto)" : ""}</th><td>${money(day.inCents)}</td><td>${money(day.outCents)}</td><td>${signed(day.netCents)}</td><td>${money(day.accumulatedCents)}</td></tr>`).join("")}</tbody></table>` : `<p class="fsum-empty">Nenhum dia com valores.</p>`;
  }
  function destroy() {
    if (!current) return;
    current.abort.abort(); current.observer?.disconnect(); cancelAnimationFrame(current.frame); clearTimeout(current.enterTimer); cancelAnimationFrame(current.fillFrame); clearTimeout(current.fillTimer);
    current = null;
  }
  return {
    commercialPeriod, readCommercial, readReceivable, model, indicatorCards, dayMovements, commitments, niceScale, axisLabel, chartSeries, chartGeometry, barPath, linePath, nearestDay,
    shellMarkup, kpisMarkup, positionMarkup, movementsMarkup, commitmentsMarkup, spacesMarkup, legendMarkup, chartNote, mount, mounted, update, setMode, destroy,
  };
});
