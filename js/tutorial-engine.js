(() => {
  "use strict";

  const tutorials = new Map();
  let active = null;
  let previousFocus = null;
  let historyEntry = false;
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);

  function visibleTarget(names) {
    if (typeof names === "function") names = names();
    for (const name of [names].flat().filter(Boolean)) {
      const element = document.querySelector(`[data-tour="${CSS.escape(name)}"]`);
      if (!element) continue;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (style.visibility !== "hidden" && style.display !== "none" && rect.width && rect.height) return element;
    }
    return null;
  }

  function place() {
    if (!active) return;
    const { step, root } = active;
    const card = root.querySelector(".veconi-tour-card");
    const spotlight = root.querySelector(".veconi-tour-spotlight");
    const target = step.target ? visibleTarget(step.target) : null;
    const interceptor = root.querySelector(".veconi-tour-interceptor");
    if (interceptor) interceptor.style.clipPath = "";
    if (!target) {
      root.classList.add("is-centered");
      spotlight.hidden = true;
      card.style.left = "";
      card.style.top = "";
      return;
    }
    root.classList.remove("is-centered");
    const safeTop = 12;
    const safeBottom = 12;
    let rect = target.getBoundingClientRect();
    // Margens próprias (ex.: Loja Online, com barras fixas no celular): o alvo precisa ficar inteiro e longe das bordas.
    const margins = active.tutorial.margins;
    if (margins ? rect.top < margins.top || rect.bottom > innerHeight - margins.bottom : rect.bottom < safeTop || rect.top > innerHeight - safeBottom) {
      target.scrollIntoView({ block: "center", behavior: reduceMotion() ? "instant" : "smooth" });
      rect = target.getBoundingClientRect();
    }
    // A faixa de aviso desce para o rodapé quando o alvo está no topo da tela.
    root.querySelector(".veconi-tour-banner")?.classList.toggle("is-bottom", rect.top < 56);
    const pad = 7;
    spotlight.hidden = false;
    spotlight.style.left = `${Math.max(0, rect.left - pad)}px`;
    spotlight.style.top = `${Math.max(0, rect.top - pad)}px`;
    spotlight.style.width = `${Math.min(innerWidth, rect.width + pad * 2)}px`;
    spotlight.style.height = `${Math.min(innerHeight, rect.height + pad * 2)}px`;
    // "Sua vez": só o alvo recebe toque; o resto da tela continua bloqueado.
    if (interceptor && step.tryIt && !active.tried) {
      const x = Math.max(0, rect.left - pad), y = Math.max(0, rect.top - pad), w = Math.min(innerWidth, rect.width + pad * 2), h = Math.min(innerHeight, rect.height + pad * 2);
      interceptor.style.clipPath = `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${x} ${y}H${x + w}V${y + h}H${x}Z")`;
    }

    const gap = 16;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const bounds = {
      top: rect.top - gap,
      bottom: innerHeight - rect.bottom - gap,
      left: rect.left - gap,
      right: innerWidth - rect.right - gap,
    };
    const preferred = step.position || "bottom";
    const fits = (side) => bounds[side] >= ((side === "top" || side === "bottom") ? height : width);
    const side = [preferred, "bottom", "top", "right", "left"].find(fits)
      || Object.keys(bounds).sort((a, b) => bounds[b] - bounds[a])[0];
    const clamp = (value, maximum) => Math.max(12, Math.min(value, Math.max(12, maximum - 12)));
    let left = rect.left + rect.width / 2 - width / 2;
    let top = rect.bottom + gap;
    if (side === "top") top = rect.top - height - gap;
    if (side === "left") { left = rect.left - width - gap; top = rect.top + rect.height / 2 - height / 2; }
    if (side === "right") { left = rect.right + gap; top = rect.top + rect.height / 2 - height / 2; }
    card.style.left = `${clamp(left, innerWidth - width)}px`;
    card.style.top = `${clamp(top, innerHeight - height)}px`;
    card.dataset.position = side;
  }

  // Ações próprias de um passo (ex.: "Ver capítulos", "Continuar de onde parei"): [rótulo, ação, principal?, desligado?].
  const actionButton = ([label, action, primary, disabled]) => `<button type="button" class="${primary ? "veconi-tour-primary" : "veconi-tour-secondary"}" data-tour-action="${escapeHtml(action)}"${disabled ? " disabled" : ""}>${escapeHtml(label)}</button>`;
  function render() {
    if (!active) return;
    const { tutorial, index, root } = active;
    const step = tutorial.steps[index];
    active.step = step;
    const first = index === 0;
    const last = index === tutorial.steps.length - 1;
    const done = step.kind === "complete";
    const pausable = typeof tutorial.onPause === "function";
    const waiting = Boolean(step.tryIt) && !active.tried;
    const resolve = (value) => typeof value === "function" ? value(active.options) : value;
    const progress = step.chapter
      ? `<div class="tour-meta"><span class="veconi-tour-progress">${escapeHtml(step.chapter)}</span>${Array.isArray(step.of) ? `<span class="tour-steps" role="img" aria-label="Passo ${step.of[0]} de ${step.of[1]}">${Array.from({ length: step.of[1] }, (_, i) => `<i class="${i < step.of[0] ? "on" : ""}"></i>`).join("")}</span>` : ""}</div>`
      : `<span class="veconi-tour-progress">${escapeHtml(resolve(step.progress) ?? (done ? "Tudo pronto" : `${index + 1} de ${tutorial.steps.filter(item => item.kind !== "complete").length}`))}</span>`;
    const custom = resolve(step.actions);
    root.innerHTML = `${tutorial.banner ? `<div class="veconi-tour-banner" role="note"><span>${escapeHtml(tutorial.banner)}</span></div>` : ""}<div class="veconi-tour-interceptor"></div><div class="veconi-tour-spotlight${step.tryIt ? " is-try" : ""}" aria-hidden="true"></div>
      <section class="veconi-tour-card${step.wide ? " is-wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="veconi-tour-title" aria-describedby="veconi-tour-description" tabindex="-1">
        <button class="veconi-tour-close" type="button" data-tour-action="skip" aria-label="${pausable && !done ? "Fechar e continuar depois" : "Fechar tutorial"}">×</button>
        ${step.kind === "welcome" ? `<div class="veconi-tour-brand"><img src="./assets/veconi-symbol.svg" alt=""><span>VECONI</span></div>` : ""}
        ${step.tryIt ? `<span class="tour-try">${active.tried ? "Feito" : "Sua vez"}</span>` : ""}
        ${progress}
        <h2 id="veconi-tour-title">${escapeHtml(resolve(step.title))}</h2>
        <p id="veconi-tour-description">${escapeHtml(resolve(step.description))}</p>
        ${step.note ? `<p class="veconi-tour-note">${escapeHtml(resolve(step.note))}</p>` : ""}
        ${step.tryIt && active.tried && step.tryIt.done ? `<p class="veconi-tour-note tour-done" role="status">${escapeHtml(step.tryIt.done)}</p>` : ""}
        ${step.html ? resolve(step.html) : ""}
        ${step.demo ? `<div class="tour-demo"><span>${escapeHtml(step.demoText || (step.tryIt ? "Quer ver como faz?" : "A VECONI fez por você"))}</span><button type="button" data-tour-action="demo">${escapeHtml(step.demoLabel || (step.tryIt ? "Mostrar como" : "Ver de novo"))}</button></div>` : ""}
        <div class="veconi-tour-actions">
        ${Array.isArray(custom) ? custom.map(actionButton).join("") : `
          ${!first && !done ? `<button type="button" class="veconi-tour-secondary" data-tour-action="back">Voltar</button>` : ""}
          ${first ? `<button type="button" class="veconi-tour-secondary" data-tour-action="skip">Pular por enquanto</button>` : ""}
          <button type="button" class="veconi-tour-primary" data-tour-action="${done ? "close" : last || index === tutorial.steps.length - 2 ? "finish" : "next"}"${waiting ? " disabled" : ""}>${done ? "Começar a usar" : first ? "Começar" : index === tutorial.steps.length - 2 ? "Finalizar" : "Próximo"}</button>
`}
        </div>
      </section>`;
    root.querySelectorAll("[data-tour-action], [data-tour-goto]").forEach(button => button.addEventListener("click", () => {
      if (button.dataset.tourGoto != null) { goto(Number(button.dataset.tourGoto)); return; }
      const action = button.dataset.tourAction;
      if (action === "next") next();
      if (action === "back") back();
      if (action === "skip") close(pausable && !done ? "paused" : "skipped");
      if (action === "finish") finish();
      if (action === "close") close("completed");
      if (action === "demo") runDemo();
      if (step.handlers?.[action]) step.handlers[action](active.options);
    }));
    tutorial.onStep?.(index, step, active.options);
    requestAnimationFrame(() => {
      if (!active || active.root !== root) return;
      place();
      root.querySelector(".veconi-tour-card")?.focus({ preventScroll: true });
      if (step.demo && !step.tryIt && step.autoDemo !== false && active.demoed !== index) { active.demoed = index; runDemo(); }
    });
  }
  // Demonstração: um toque aparece sobre o alvo e a própria tela faz a ação (na loja de demonstração).
  function runDemo() {
    if (!active?.step.demo) return;
    const { step, root } = active, target = step.target ? visibleTarget(step.target) : null, ticket = active.ticket;
    const act = () => { if (!active || active.ticket !== ticket) return; Promise.resolve(step.demo(active.options)).catch(error => console.warn("[Tutorial]", error?.message)).then(() => requestAnimationFrame(place)); };
    if (!target || reduceMotion()) { act(); return; }
    const rect = target.getBoundingClientRect(), ghost = document.createElement("span");
    ghost.className = "veconi-tour-ghost"; ghost.setAttribute("aria-hidden", "true");
    ghost.style.left = `${rect.left + rect.width / 2}px`; ghost.style.top = `${rect.top + rect.height / 2}px`;
    root.appendChild(ghost);
    setTimeout(act, 420); setTimeout(() => ghost.remove(), 900);
  }
  // "Sua vez": o toque no alvo acende o Próximo quando a tela confirma que a ação aconteceu.
  function onTry(event) {
    if (!active?.step.tryIt || active.tried) return;
    const target = visibleTarget(active.step.target);
    if (!target || !target.contains(event.target)) return;
    const ticket = active.ticket;
    setTimeout(() => {
      if (!active || active.ticket !== ticket || active.tried) return;
      const ok = active.step.tryIt.check ? active.step.tryIt.check(active.options) : true;
      if (ok) { active.tried = true; render(); }
    }, 260);
  }
  // Troca de passo: "leave" do anterior, "enter" do novo (pode esperar a tela ficar pronta) e só então desenha.
  function go(index, first = false) {
    if (!active) return;
    const previous = first ? null : active.step, ticket = (active.ticket || 0) + 1;
    active.ticket = ticket; active.tried = false; active.demoed = -1;
    try { previous?.leave?.(active.options); } catch (error) { console.warn("[Tutorial]", error?.message); }
    active.index = index; active.step = active.tutorial.steps[index];
    const enter = active.step.enter;
    if (!enter) { render(); return; }
    active.root.classList.add("is-busy");
    let entered;
    try { entered = enter(active.options); } catch (error) { console.warn("[Tutorial]", error?.message); }
    Promise.resolve(entered).catch(error => console.warn("[Tutorial]", error?.message)).then(() => {
      if (!active || active.ticket !== ticket) return;
      active.root.classList.remove("is-busy"); render();
    });
  }
  function goto(index) {
    if (!active || !Number.isInteger(index) || index < 0 || index >= active.tutorial.steps.length) return;
    go(index);
  }

  function onKeydown(event) {
    if (!active) return;
    if (event.key === "Escape") { event.preventDefault(); close(typeof active.tutorial.onPause === "function" && active.step.kind !== "complete" ? "paused" : "skipped"); return; }
    if (event.key !== "Tab") return;
    const controls = [...active.root.querySelectorAll("button:not([disabled])")];
    if (!controls.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    // O toque no alvo ("Sua vez") leva o foco para a tela: o Tab volta para o cartão, sem passear pelo app por trás.
    if (!active.root.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); return; }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === active.root.querySelector(".veconi-tour-card"))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }

  function onPopstate() {
    if (!active) return;
    historyEntry = false;
    close(typeof active.tutorial.onPause === "function" ? "paused" : "skipped", true);
  }

  function open(id, options = {}) {
    const tutorial = tutorials.get(id);
    if (!tutorial || active || !tutorial.steps.length) return false;
    previousFocus = document.activeElement;
    const root = document.createElement("div");
    root.className = "veconi-tour-root is-centered";
    root.dataset.tutorial = id;
    document.body.appendChild(root);
    const at = typeof options.at === "string" ? tutorial.steps.findIndex(step => step.id === options.at) : Number(options.at);
    const start = Number.isInteger(at) && at > 0 && at < tutorial.steps.length ? at : 0;
    active = { tutorial, index: start, step: tutorial.steps[start], root, options, ticket: 0, tried: false, demoed: -1 };
    addEventListener("keydown", onKeydown, true);
    addEventListener("click", onTry, true);
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    addEventListener("popstate", onPopstate);
    try {
      history.pushState({ ...history.state, veconiTutorial: id }, "", location.href);
      historyEntry = true;
    } catch { historyEntry = false; }
    tutorial.onStart?.(options);
    go(start, true);
    return true;
  }

  function next() {
    if (!active) return;
    if (active.step.tryIt && !active.tried) return;
    if (active.index < active.tutorial.steps.length - 1) go(active.index + 1);
    else finish();
  }
  function back() {
    if (active?.index > 0) go(active.index - 1);
  }
  function finish() {
    if (!active) return;
    active.tutorial.onComplete?.(active.options);
    const completeIndex = active.tutorial.steps.findIndex(step => step.kind === "complete");
    if (completeIndex >= 0 && active.index !== completeIndex) go(completeIndex);
    else close("completed");
  }
  function close(reason = "skipped", fromHistory = false) {
    if (!active) return;
    const { tutorial, root, options, step, index } = active;
    try { step.leave?.(options); } catch (error) { console.warn("[Tutorial]", error?.message); }
    active = null;
    root.remove();
    removeEventListener("keydown", onKeydown, true);
    removeEventListener("click", onTry, true);
    removeEventListener("resize", place);
    removeEventListener("scroll", place, true);
    removeEventListener("popstate", onPopstate);
    if (reason === "paused") tutorial.onPause?.(options, index);
    else if (reason === "skipped") tutorial.onSkip?.(options);
    if (reason !== "paused") tutorial.onClose?.(options, reason);
    if (!fromHistory && historyEntry && history.state?.veconiTutorial === tutorial.id) history.back();
    historyEntry = false;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    previousFocus = null;
    return step.id;
  }

  function register(tutorial) {
    if (!tutorial?.id || !Number.isInteger(tutorial.version) || !Array.isArray(tutorial.steps)) throw Error("Tutorial inválido.");
    tutorials.set(tutorial.id, tutorial);
  }

  window.VeconiTutorialManager = Object.freeze({ register, open, next, back, finish, close, goto, place: () => place(), isOpen: () => Boolean(active), getState: () => active ? { id: active.tutorial.id, stepId: active.step.id, index: active.index } : null });
})();
