// VECONI — motor único de enquadramento de fotos. Carregado só quando o editor abre (js/product-images.js).
// Contexto = lugar onde a foto aparece (PDV, card da loja, destaque da loja). Cada um guarda só
// { fit, positionX, positionY, zoom, inset }; a foto original nunca muda. O mesmo CSS vale no editor e nos cards:
// object-fit + object-position + scale a partir do ponto escolhido + margem interna (padding) só no modo Encaixar.
(function () {
  "use strict";
  if (window.ImageFraming) return;
  const PG = window.PhotoGuide;
  const MIN_ZOOM = 1, MAX_ZOOM = 3, MAX_INSET = 20;
  const SELF = document.currentScript?.src || "";
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // Mesma normalização e mesmo CSS dos cards do app (js/product-images.js). No editor, os valores ficam inteiros.
  const PI = window.ProductImages;
  function normalize(value, allowDefault = false) {
    const v = PI.normalizeFraming(value, allowDefault);
    return { fit: v.fit, positionX: Math.round(v.positionX), positionY: Math.round(v.positionY), zoom: Math.round(v.zoom * 100) / 100, inset: Math.round(v.inset || 0) };
  }
  const blank = (allowDefault) => normalize({}, allowDefault);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const vars = (v, fitDefault = "cover") => PI.framingStyle(v, fitDefault);
  let cssReady = null;
  function loadCss() {
    if (cssReady) return cssReady;
    if (document.querySelector("link[data-image-framing]")) return (cssReady = Promise.resolve());
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.dataset.imageFraming = "1";
    link.href = new URL("../css/image-framing.css?v=24225-enq", SELF || document.baseURI).href;
    cssReady = new Promise((resolve) => {
      link.onload = link.onerror = () => resolve();
      setTimeout(resolve, 1500);
    });
    document.head.append(link);
    return cssReady;
  }
  const toast = (m, e) => window.Utils?.toast?.(m, e) || window.OnlineStoreToast?.(m, e);

  /**
   * Abre o editor. options:
   *  src            foto do cadastro (prévia)
   *  productName    nome para o prompt
   *  contexts       [{ key: 'pdv'|'loja'|'destaque', value, frames?, fitDefault?, insetDefault?, ratio?, background? }]
   *  active         contexto aberto primeiro
   *  store          só na Loja Online: { source: 'catalog'|'store', url, thumb, cut, upload(file) → {url, thumb}, detectCut?(url) }
   *  readOnly       mostra sem permitir alterar
   * Resolve null (cancelado) ou { values: {key: valor}, changed: {key: bool}, store }.
   */
  async function open(options = {}) {
    await loadCss();
    const contexts = (options.contexts || []).filter((c) => PG.CONTEXTS[c.key]).map((c) => {
      const allowDefault = c.key !== "pdv";
      const frames = (c.frames || PG.FRAMES[c.key]).map((f) => ({ ...f }));
      const value = normalize(c.value, allowDefault);
      return { ...c, allowDefault, frames, value, initial: { ...value }, frame: 0 };
    });
    if (!contexts.length || !options.src && !options.store?.url) return null;
    const store = options.store ? { ...options.store, initial: { source: options.store.source, url: options.store.url, thumb: options.store.thumb, cut: options.store.cut } } : null;
    let active = Math.max(0, contexts.findIndex((c) => c.key === options.active));
    let busy = false, error = "";
    const ro = options.readOnly === true;
    const opener = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "ifr-overlay";
    const ctx = () => contexts[active];
    const srcOf = (c) => (c.key !== "pdv" && store?.source === "store" && store.url ? store.url : options.src || "");
    const frameFit = (c, f) => c.value.fit || f.fit || c.fitDefault || "cover";
    const img = (c) => {
      const src = srcOf(c);
      return src ? `<img src="${esc(src)}" alt="" draggable="false">` : `<span class="ifr-empty">Sem foto</span>`;
    };
    // Fundo do quadro: o da loja (cor do card do template) quando conhecido.
    // Sem margem escolhida, o quadro mostra a margem do próprio template (insetDefault), como na loja.
    const autoInset = (c, f) => (!c.value.inset && c.insetDefault && frameFit(c, f) === "contain" ? `;--product-image-inset:${c.insetDefault}` : "");
    const box = (c, f) => `aspect-ratio:${f.w}/${f.h};--ifr-r:${Math.round((f.w / f.h) * 1000) / 1000};${vars(c.value, frameFit(c, f))}${autoInset(c, f)}${c.background ? `;background:${c.background}` : ""}`;
    const insetText = (c) => (c.value.inset ? `${c.value.inset}%` : c.insetDefault ? `do template (${c.insetDefault}%)` : "0%");
    const state = (c) => same(c.value, blank(c.allowDefault)) ? "Automático" : "Ajustado";
    function tabs() {
      if (contexts.length < 2) return "";
      return `<div class="ifr-tabs" role="tablist" aria-label="Onde a foto aparece">${contexts.map((c, i) => `<button type="button" role="tab" id="ifr-tab-${c.key}" aria-selected="${i === active}" aria-controls="ifr-panel" data-ifr-tab="${i}">
        <span class="ifr-mini product-photo-shell" data-ifr-mini="${i}" style="${box(c, c.frames[0])}">${img(c)}</span>
        <span><b>${esc(PG.CONTEXTS[c.key].label)}</b><small data-ifr-state="${i}">${state(c)}</small></span></button>`).join("")}</div>`;
    }
    function storeControls(c) {
      if (!store || c.key === "pdv") return "";
      const dis = ro || busy ? "disabled" : "";
      return `<div class="ifr-field"><span class="ifr-label">Foto usada na loja</span><div class="ifr-seg" role="radiogroup" aria-label="Foto usada na loja">
          <button type="button" role="radio" aria-checked="${store.source !== "store"}" data-ifr="source" data-v="catalog" ${dis}>Do cadastro</button>
          <button type="button" role="radio" aria-checked="${store.source === "store"}" data-ifr="source" data-v="store" ${dis}>Exclusiva da loja</button></div>
        ${store.source === "store" ? `<label class="ifr-upload ${dis ? "is-disabled" : ""}"><input type="file" accept="image/jpeg,image/png,image/webp" data-ifr-file ${dis}><span>${busy ? "Enviando…" : store.url ? "Trocar foto exclusiva" : "Enviar foto exclusiva"}</span></label>` : ""}
        ${error ? `<p class="ifr-error" role="alert">${esc(error)}</p>` : ""}
        <label class="ifr-check"><input type="checkbox" data-ifr-cut ${store.cut ? "checked" : ""} ${dis}><span><b>Foto sem fundo</b><small>No Imersivo, o produto pode sair um pouco do card.</small></span></label></div>`;
    }
    function controls(c) {
      const dis = ro ? "disabled" : "", fit = c.value.fit, contain = (fit || c.frames[c.frame].fit || c.fitDefault || "cover") === "contain";
      const fits = [...(c.allowDefault ? [["", "Padrão do template"]] : []), ["cover", "Preencher"], ["contain", "Encaixar"]];
      return `${storeControls(c)}
        <div class="ifr-field"><span class="ifr-label">Encaixe</span><div class="ifr-seg" role="radiogroup" aria-label="Encaixe">${fits.map(([v, n]) => `<button type="button" role="radio" aria-checked="${fit === v}" data-ifr="fit" data-v="${v}" ${dis}>${n}</button>`).join("")}</div></div>
        <label class="ifr-range"><span>Zoom <output data-ifr-out="zoom">${Math.round(c.value.zoom * 100)}%</output></span><input type="range" min="${MIN_ZOOM}" max="${MAX_ZOOM}" step="0.05" value="${c.value.zoom}" data-ifr-range="zoom" ${dis}></label>
        <label class="ifr-range"><span>Posição horizontal <output data-ifr-out="positionX">${c.value.positionX}%</output></span><input type="range" min="0" max="100" step="1" value="${c.value.positionX}" data-ifr-range="positionX" ${dis}></label>
        <label class="ifr-range"><span>Posição vertical <output data-ifr-out="positionY">${c.value.positionY}%</output></span><input type="range" min="0" max="100" step="1" value="${c.value.positionY}" data-ifr-range="positionY" ${dis}></label>
        <label class="ifr-range ${contain ? "" : "is-off"}"><span>Margem interna <output data-ifr-out="inset">${insetText(c)}</output></span><input type="range" min="0" max="${MAX_INSET}" step="1" value="${c.value.inset}" data-ifr-range="inset" ${dis || !contain ? "disabled" : ""}><small>${contain ? "Espaço livre entre a foto e a borda do card." : "Disponível no modo Encaixar."}</small></label>
        <div class="ifr-row"><button type="button" data-ifr="center" ${dis}>Centralizar</button><button type="button" data-ifr="reset" ${dis}>Restaurar padrão</button></div>
        <p class="ifr-note">${esc(PG.CONTEXTS[c.key].note)} Os outros lugares não mudam.</p>
        ${PG.guideHtml(PG.spec(c.key, { ratio: c.ratio || null }))}`;
    }
    function panel() {
      const c = ctx(), f = c.frames[c.frame];
      return `<div class="ifr-view">
          <div class="ifr-stage product-photo-shell" data-ifr-stage style="${box(c, f)}">${img(c)}</div>
          <p class="ifr-tip">${ro ? "Somente visualização." : "Arraste a foto para posicionar. No celular, use dois dedos para aproximar."}</p>
          <div class="ifr-frames" role="radiogroup" aria-label="Prévia nos cards">${c.frames.map((fr, i) => `<button type="button" role="radio" aria-checked="${i === c.frame}" data-ifr-frame="${i}">
            <span class="ifr-frame product-photo-shell" data-ifr-preview="${i}" style="${box(c, fr)}">${img(c)}</span><small>${esc(fr.label)}<span>${esc(fr.size)}</span></small></button>`).join("")}</div>
        </div><div class="ifr-controls">${controls(c)}</div>`;
    }
    function render(focusSel) {
      overlay.innerHTML = `<section class="ifr" role="dialog" aria-modal="true" aria-labelledby="ifr-title">
        <header class="ifr-head"><div><small>Foto do produto</small><h3 id="ifr-title">${esc(options.title || "Apresentação da foto")}</h3>${options.productName ? `<p>${esc(options.productName)}</p>` : ""}</div><button type="button" class="ifr-close" data-ifr="cancel" aria-label="Fechar">×</button></header>
        ${tabs()}
        <div class="ifr-body" id="ifr-panel" role="tabpanel" aria-labelledby="ifr-tab-${ctx().key}">${panel()}</div>
        <footer class="ifr-foot"><button type="button" class="btn btn-light" data-ifr="cancel">Cancelar</button><button type="button" class="btn btn-primary" data-ifr="apply" ${ro || busy || (store?.source === "store" && !store.url) ? "disabled" : ""}>Aplicar</button></footer></section>`;
      window.lucide?.createIcons?.();
      (focusSel && overlay.querySelector(focusSel))?.focus({ preventScroll: true });
    }
    // Atualiza só as variáveis (sem redesenhar) durante arrastos e controles deslizantes.
    function paint() {
      const c = ctx();
      overlay.querySelector("[data-ifr-stage]")?.setAttribute("style", box(c, c.frames[c.frame]));
      overlay.querySelectorAll("[data-ifr-preview]").forEach((el) => {
        const f = c.frames[Number(el.dataset.ifrPreview)];
        el.setAttribute("style", box(c, f));
      });
      const mini = overlay.querySelector(`[data-ifr-mini="${active}"]`);
      if (mini) mini.setAttribute("style", box(c, c.frames[0]));
      const st = overlay.querySelector(`[data-ifr-state="${active}"]`);
      if (st) st.textContent = state(c);
      for (const k of ["zoom", "positionX", "positionY", "inset"]) {
        const input = overlay.querySelector(`[data-ifr-range="${k}"]`), out = overlay.querySelector(`[data-ifr-out="${k}"]`);
        if (input && document.activeElement !== input) input.value = String(c.value[k]);
        if (out) out.textContent = k === "zoom" ? `${Math.round(c.value.zoom * 100)}%` : k === "inset" ? insetText(c) : `${c.value[k]}%`;
      }
    }
    const set = (patch) => {
      const c = ctx();
      c.value = normalize({ ...c.value, ...patch }, c.allowDefault);
      paint();
    };
    render();
    document.body.append(overlay);
    document.body.classList.add("product-image-adjust-open");
    overlay.querySelector("[data-ifr-tab][aria-selected=true], [data-ifr=apply]")?.focus({ preventScroll: true });

    // Arrastar (um dedo ou mouse) posiciona; dois dedos aproximam.
    const pointers = new Map();
    let drag = null, pinch = null;
    overlay.addEventListener("pointerdown", (e) => {
      const stage = e.target.closest("[data-ifr-stage]");
      if (!stage || ro) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture?.(e.pointerId);
      const c = ctx();
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, px: c.value.positionX, py: c.value.positionY, box: stage.getBoundingClientRect() };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: c.value.zoom };
      }
    });
    overlay.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size >= 2 && pinch) {
        const [a, b] = [...pointers.values()];
        set({ zoom: pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d)) });
        return;
      }
      if (!drag) return;
      const z = ctx().value.zoom;
      set({ positionX: drag.px - ((e.clientX - drag.x) / Math.max(1, drag.box.width)) * 100 / z, positionY: drag.py - ((e.clientY - drag.y) / Math.max(1, drag.box.height)) * 100 / z });
    });
    const endPointer = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) drag = null;
    };
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((n) => overlay.addEventListener(n, endPointer));
    overlay.addEventListener("input", (e) => {
      const k = e.target.dataset.ifrRange;
      if (k) set({ [k]: Number(e.target.value) });
    });
    overlay.addEventListener("change", async (e) => {
      if (e.target.matches("[data-ifr-cut]")) { store.cut = e.target.checked; return; }
      if (!e.target.matches("[data-ifr-file]")) return;
      const file = e.target.files?.[0];
      if (!file || !store?.upload) return;
      if (file.size > 10 * 1024 * 1024) { error = "A imagem passa de 10 MB. Escolha uma imagem menor; ela é reduzida antes do envio."; render(); return; }
      busy = true; error = ""; render();
      // "Sem fundo" lido do arquivo escolhido, sem depender do servidor de imagens. O lojista pode desmarcar.
      const local = store.detectCut ? URL.createObjectURL(file) : "",
        cutting = local ? Promise.resolve(store.detectCut(local)).catch(() => null).finally(() => URL.revokeObjectURL(local)) : null;
      try {
        const r = await store.upload(file);
        Object.assign(store, { source: "store", url: r.url, thumb: r.thumb || "" });
        const cut = await cutting;
        if (typeof cut === "boolean") store.cut = cut;
      } catch (err) {
        error = err?.message || "Não foi possível enviar a foto. Tente de novo.";
      } finally {
        busy = false;
        if (overlay.isConnected) render();
      }
    });

    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey);
        document.body.classList.remove("product-image-adjust-open");
        overlay.remove();
        if (opener?.isConnected) opener.focus?.({ preventScroll: true });
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === "Escape") finish(null);
      };
      document.addEventListener("keydown", onKey);
      overlay.addEventListener("click", async (e) => {
        if (e.target === overlay) return finish(null);
        const tab = e.target.closest("[data-ifr-tab]");
        if (tab) { active = Number(tab.dataset.ifrTab); error = ""; render(`[data-ifr-tab="${active}"]`); return; }
        const fr = e.target.closest("[data-ifr-frame]");
        if (fr) { ctx().frame = Number(fr.dataset.ifrFrame); render(`[data-ifr-frame="${ctx().frame}"]`); return; }
        const promptBtn = e.target.closest("[data-photo-prompt]");
        if (promptBtn) {
          e.preventDefault();
          const ok = await PG.copyText(PG.promptFor(PG.spec(ctx().key, { ratio: ctx().ratio || null }), options.productName || ""));
          toast(ok ? "Prompt copiado. Cole na IA junto com a foto original." : "Não foi possível copiar o prompt neste aparelho.", !ok);
          return;
        }
        const b = e.target.closest("[data-ifr]");
        if (!b || b.disabled) return;
        const act = b.dataset.ifr, c = ctx();
        if (act === "cancel") return finish(null);
        if (act === "fit") { c.value = normalize({ ...c.value, fit: b.dataset.v }, c.allowDefault); render(`[data-ifr="fit"][data-v="${b.dataset.v}"]`); return; }
        if (act === "center") { set({ positionX: 50, positionY: 50 }); return; }
        if (act === "reset") { c.value = blank(c.allowDefault); render('[data-ifr="reset"]'); return; }
        if (act === "source") { store.source = b.dataset.v; error = ""; render(`[data-ifr="source"][data-v="${store.source}"]`); return; }
        if (act === "apply") {
          const values = {}, changed = {};
          for (const x of contexts) { values[x.key] = x.value; changed[x.key] = !same(x.value, x.initial); }
          finish({ values, changed, store: store ? { source: store.source, url: store.url || "", thumb: store.thumb || "", cut: store.cut, changed: !same({ source: store.source, url: store.url, thumb: store.thumb, cut: store.cut }, store.initial) } : null });
        }
      });
    });
  }

  window.ImageFraming = Object.freeze({ open, normalize, vars, MAX_INSET });
})();
