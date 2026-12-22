/* VECONI Loja 2.0 — movimento sem biblioteca: CSS, Web Animations API e View Transitions.
   Nenhuma função segura dados: o estado muda antes e a animação só acompanha. */
(() => {
  'use strict';
  const doc = document, root = doc.documentElement;
  root.classList.add('mo-js');
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mq.matches || root.classList.contains('mo-reduce');
  // O multiplicador é lido uma vez por estrutura (evita recalcular estilo a cada animação).
  const kCache = new WeakMap();
  const kOf = el => {
    const host = el?.closest?.('[data-mo]') || root;
    if (!kCache.has(host)) { const v = parseFloat(getComputedStyle(host).getPropertyValue('--mo-k')); kCache.set(host, Number.isFinite(v) && v > 0 ? v : 1); }
    return kCache.get(host);
  };
  const ms = (base, el) => (reduced() ? 0 : Math.round(base * kOf(el)));
  const OUT = 'cubic-bezier(.2,.8,.2,1)', IN = 'cubic-bezier(.4,0,1,1)', MOVE = 'cubic-bezier(.4,0,.2,1)', POP = 'cubic-bezier(.34,1.56,.64,1)';
  const done = a => a.finished.catch(() => {});

  // iOS só aplica :active quando a página tem algum ouvinte de toque.
  doc.addEventListener('touchstart', () => {}, { passive: true });

  /* Imagens: um ouvinte em captura para a página toda, sem ouvinte por foto. */
  doc.addEventListener('load', e => { if (e.target.tagName === 'IMG') e.target.classList.add('is-ready'); }, true);
  doc.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.classList.add('is-failed'); }, true);
  function images(scope = doc) {
    for (const img of scope.querySelectorAll('.mo-img > img:not(.is-ready)')) if (img.complete && img.naturalWidth) img.classList.add('is-ready');
  }

  /* Pulo curto (contador do carrinho, selo). */
  function bump(el, to = 1.2) {
    const d = ms(240, el);
    if (!d || !el) return;
    el.animate([{ scale: 1 }, { scale: to, offset: .4 }, { scale: 1 }], { duration: d, easing: 'cubic-bezier(.3,0,.3,1)' });
  }
  function count(badge, n) {
    const changed = badge.textContent !== String(n);
    badge.textContent = n; badge.hidden = !n;
    if (!changed || !n) return;
    const d = ms(200, badge);
    if (d) badge.animate([{ opacity: 0, scale: .5 }, { opacity: 1, scale: 1 }], { duration: d, easing: POP });
  }

  /* Produto "voa" até o carrinho. Decorativo: o carrinho já mudou antes. Máximo de 3 no ar. */
  let flying = 0;
  function fly(from, to, { image = '', label = '+1', size = 34 } = {}) {
    const d = ms(300, from);
    if (!d || !from || !to || flying >= 3) return Promise.resolve(false);
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!b.width || b.bottom < 0 || b.top > innerHeight) return Promise.resolve(false);
    const g = doc.createElement('span'), i = doc.createElement('i');
    g.className = 'mo-ghost'; g.setAttribute('aria-hidden', 'true');
    if (image) i.style.backgroundImage = `url("${image}")`; else i.textContent = label;
    g.append(i); doc.body.append(g); flying++;
    const h = size / 2, x0 = a.left + a.width / 2 - h, y0 = a.top + a.height / 2 - h, x1 = b.left + b.width / 2 - h, y1 = b.top + b.height / 2 - h;
    // Eixos com curvas diferentes desenham um arco sem calcular caminho.
    g.animate([{ transform: `translateX(${x0}px)` }, { transform: `translateX(${x1}px)` }], { duration: d, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'both' });
    const ay = i.animate([
      { transform: `translateY(${y0}px) scale(.7)`, opacity: 0 },
      { transform: `translateY(${y0 - 8}px) scale(1)`, opacity: 1, offset: .18 },
      { transform: `translateY(${y1}px) scale(.45)`, opacity: .85 }
    ], { duration: d, easing: 'cubic-bezier(.5,0,.8,.5)', fill: 'both' });
    return done(ay).then(() => true).finally(() => { g.remove(); flying--; });
  }

  /* Troca de conteúdo. Padrão: troca o DOM e anima só o bloco novo, que já aceita toque.
     vt: true usa View Transitions (onde houver) — o bloco fica intocável até o fim, então só em prévias.
     A altura fica travada durante a troca para a página não "pular". */
  function swap(box, update, { dir = 0, vt = false } = {}) {
    const d = ms(220, box);
    if (!d) { update(); return Promise.resolve(); }
    const dx = dir * (parseFloat(getComputedStyle(box).getPropertyValue('--mo-shift')) || 0);
    box.style.minHeight = box.offsetHeight + 'px';
    const token = (box.moSwap = (box.moSwap || 0) + 1); // dois toques seguidos: só a última troca destrava
    const release = () => { if (box.moSwap !== token) return; box.style.minHeight = ''; box.style.viewTransitionName = ''; root.classList.remove('mo-vt-scope'); };
    if (vt && doc.startViewTransition) {
      root.style.setProperty('--mo-dx', dx + 'px');
      root.classList.add('mo-vt-scope'); box.style.viewTransitionName = 'mo-swap';
      const vt = doc.startViewTransition(update);
      return vt.finished.catch(() => {}).finally(release);
    }
    update();
    return done(box.animate([{ opacity: 0, transform: `translate(${dx}px,6px)` }, { opacity: 1, transform: 'none' }], { duration: d, easing: OUT })).finally(release);
  }

  /* Marcador da aba ativa: uma barra só, movida por transform. */
  function ink(bar, active) {
    let line = bar.querySelector(':scope > .mo-ink');
    if (!line) { line = doc.createElement('span'); line.className = 'mo-ink'; line.setAttribute('aria-hidden', 'true'); bar.append(line); }
    line.style.transform = `translateX(${active.offsetLeft}px) scaleX(${active.offsetWidth / 100})`;
  }

  /* FLIP: mede, muda o DOM, anima de onde estava até onde ficou. */
  function flip(els, mutate, base = 180) {
    const list = [...els], before = new Map(list.map(el => [el, el.getBoundingClientRect()]));
    mutate();
    const d = ms(base, list[0]);
    if (!d) return;
    for (const el of list) {
      if (!el.isConnected) continue;
      const a = before.get(el), b = el.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: d, easing: MOVE });
    }
  }

  /* Ampliar: a miniatura cresce até o tamanho final; a versão grande entra quando já está decodificada. */
  function zoom(thumb, dialog, img, fullSrc) {
    img.src = thumb.currentSrc || thumb.src;
    dialog.showModal();
    if (fullSrc) { const hi = new Image(); hi.src = fullSrc; hi.decode().then(() => { if (dialog.open) img.src = fullSrc; }).catch(() => {}); }
    const d = ms(260, dialog);
    if (!d) return;
    const a = thumb.getBoundingClientRect(), b = img.getBoundingClientRect();
    if (!b.width) return;
    img.animate([
      { transformOrigin: '0 0', transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})` },
      { transformOrigin: '0 0', transform: 'none' }
    ], { duration: d, easing: OUT });
  }
  function unzoom(dialog, img) {
    const d = ms(160, dialog);
    if (!d) { dialog.close(); return; }
    done(img.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.97)' }], { duration: d, easing: IN, fill: 'forwards' }))
      .then(a => { dialog.close(); img.getAnimations().forEach(x => x.cancel()); });
  }

  /* Troca entre duas vistas empilhadas (prévia computador/celular). */
  function crossfade(outEl, inEl) {
    const d = ms(220, inEl);
    inEl.hidden = false;
    if (!d) { if (outEl && outEl !== inEl) outEl.hidden = true; return; }
    inEl.animate([{ opacity: 0, transform: 'scale(1.02)' }, { opacity: 1, transform: 'none' }], { duration: d, easing: OUT });
    if (outEl && outEl !== inEl) done(outEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d * .6, easing: IN })).then(() => { outEl.hidden = true; });
  }

  /* Carrossel com rolagem nativa. Rotação automática: uma volta e para; pausa com mouse em cima,
     foco dentro, fora da tela, aba oculta e movimento reduzido; para de vez quando a pessoa mexe. */
  function carousel(sec, { autoplay = false, interval = 6000 } = {}) {
    const track = sec.querySelector('.mo-car-track'), slides = [...track.children];
    const dots = [...sec.querySelectorAll('.mo-dot')], live = sec.querySelector('.mo-car-live'), play = sec.querySelector('[data-car="play"]');
    let index = -1, timer = 0, started = 0, left = interval, visible = true, held = false, moves = 0;
    let stopped = !autoplay || slides.length < 2 || reduced();
    sec.style.setProperty('--mo-interval', interval + 'ms');
    const setIndex = (i, say) => {
      if (i === index && !say) return;
      index = i; left = interval;
      dots.forEach((d, k) => d.setAttribute('aria-current', String(k === i)));
      if (say && live) live.textContent = `${slides[i].getAttribute('aria-label') || ''}`;
      schedule();
    };
    const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) setIndex(slides.indexOf(e.target)); }, { root: track, threshold: .6 });
    slides.forEach(s => io.observe(s));
    const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; schedule(); });
    seen.observe(sec);
    function go(i, say) {
      i = (i + slides.length) % slides.length;
      track.scrollTo({ left: slides[i].offsetLeft, behavior: reduced() ? 'instant' : 'smooth' });
      if (say) setIndex(i, true);
    }
    function tick() { moves++; go(index + 1); if (moves >= slides.length) stop(); }
    function schedule() {
      if (timer) { clearTimeout(timer); timer = 0; left = Math.max(0, left - (performance.now() - started)); }
      const run = !stopped && visible && !held && !doc.hidden;
      sec.classList.toggle('is-playing', !stopped);
      sec.classList.toggle('is-held', !stopped && !run);
      if (run) { started = performance.now(); timer = setTimeout(() => { timer = 0; tick(); }, left); }
    }
    function stop() { stopped = true; clearTimeout(timer); timer = 0; label(); schedule(); }
    function label() { if (!play) return; play.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="${stopped ? 'M8 5v14l11-7z' : 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z'}"/></svg>`; play.setAttribute('aria-label', stopped ? 'Reproduzir banners' : 'Pausar banners'); }
    const byUser = () => { if (!stopped) stop(); };
    sec.addEventListener('click', e => {
      const b = e.target.closest('[data-car]'); if (!b) return;
      const a = b.dataset.car;
      if (a === 'play') { stopped = !stopped; moves = 0; left = interval; label(); schedule(); return; }
      byUser();
      if (a === 'prev') go(index - 1, true); else if (a === 'next') go(index + 1, true); else go(Number(a), true);
    });
    track.addEventListener('pointerdown', byUser, { passive: true });
    track.addEventListener('wheel', e => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) byUser(); }, { passive: true });
    track.addEventListener('keydown', e => {
      const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: slides.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); byUser(); go(to, true);
    });
    const hold = v => () => { held = v; schedule(); };
    sec.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hold(true)(); });
    sec.addEventListener('pointerleave', hold(false));
    track.addEventListener('focusin', hold(true)); // foco nos botões de navegação não segura: eles já param a rotação
    track.addEventListener('focusout', e => { if (!track.contains(e.relatedTarget)) hold(false)(); });
    doc.addEventListener('visibilitychange', schedule);
    const onPref = () => { if (reduced()) stop(); };
    mq.addEventListener('change', onPref);
    label(); setIndex(0); schedule();
    return () => { clearTimeout(timer); io.disconnect(); seen.disconnect(); doc.removeEventListener('visibilitychange', schedule); mq.removeEventListener('change', onPref); };
  }

  /* Trilho de produtos: só setas no computador; desliga a seta da ponta sem ouvir a rolagem. */
  function rail(sec) {
    const track = sec.querySelector('.mo-car-rail'), prev = sec.querySelector('[data-rail="prev"]'), next = sec.querySelector('[data-rail="next"]');
    if (!track || !track.children.length) return () => {};
    const io = new IntersectionObserver(es => { for (const e of es) (e.target === track.firstElementChild ? prev : next).disabled = e.intersectionRatio > .95; }, { root: track, threshold: [0, .95, 1] });
    io.observe(track.firstElementChild); io.observe(track.lastElementChild);
    sec.addEventListener('click', e => {
      const b = e.target.closest('[data-rail]'); if (!b) return;
      track.scrollBy({ left: (b.dataset.rail === 'next' ? 1 : -1) * track.clientWidth * .9, behavior: reduced() ? 'instant' : 'smooth' });
    });
    return () => io.disconnect();
  }

  window.MO = { reduced, ms, images, bump, count, fly, swap, ink, flip, zoom, unzoom, crossfade, carousel, rail, OUT, IN, MOVE, POP };
})();
