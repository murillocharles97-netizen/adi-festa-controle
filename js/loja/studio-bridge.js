// VECONI Studio — ponte da prévia do editor por blocos.
// Carregada só dentro da prévia do painel (catalogo.html?preview=1, quando o editor pede): a loja pública nunca baixa este arquivo.
// Clique num bloco ou numa foto seleciona o bloco no editor; o editor devolve qual bloco destacar.
export function createStudioBridge({ root, post }) {
  let selected = '', labels = {}, on = true, pending = '';
  const style = document.createElement('style');
  style.textContent = `
    [data-vs-on] [data-block]{cursor:pointer;scroll-margin:72px}
    [data-vs-on] [data-block]:hover{outline:2px dashed #0b9c8f;outline-offset:-2px}
    [data-vs-on] [data-block][data-vs-sel]{outline:2px solid #0b9c8f;outline-offset:-2px;position:relative}
    [data-vs-on] [data-block][data-vs-sel]::before{content:attr(data-vs-label);position:absolute;z-index:30;top:6px;left:6px;max-width:calc(100% - 12px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:4px 9px;border-radius:7px;background:#0b2730;color:#fff;box-shadow:inset 3px 0 0 #16cdbb;font:650 12px/1.3 Inter,system-ui,sans-serif;pointer-events:none}
    [data-vs-on] [data-vs-sel] .sf-card-img{cursor:zoom-in}
    [data-vs-on] [data-vs-sel] .sf-card-img:hover{outline:2px solid #16cdbb;outline-offset:-2px}
    @media (prefers-reduced-motion: reduce){[data-vs-on] *{scroll-behavior:auto!important}}`;
  document.head.appendChild(style);
  root.dataset.vsOn = '';

  // Cabeçalho e rodapé são estruturais: marcados aqui, sem mudar o HTML da loja publicada.
  function tag() {
    root.querySelector('header.vt-top, header.s2-hd')?.setAttribute('data-block', 'header');
    root.querySelector('footer.sf-footer, footer.s2-ft')?.setAttribute('data-block', 'footer');
    root.querySelectorAll('[data-block]').forEach(el => {
      const id = el.dataset.block;
      if (id === selected) { el.setAttribute('data-vs-sel', ''); el.setAttribute('data-vs-label', labels[id] || ''); }
      else el.removeAttribute('data-vs-sel');
    });
  }
  // Rola só a prévia (scrollIntoView também rolaria a página do painel que contém o iframe), parando abaixo do cabeçalho fixo.
  function reveal(el) {
    const r = el.getBoundingClientRect(), top = (root.querySelector('header.vt-top, header.s2-hd')?.offsetHeight || 0) + 12;
    // Salto direto: uma rolagem suave seria interrompida pela próxima atualização da prévia.
    scrollTo({ top: Math.max(0, scrollY + r.top - Math.max(top, (innerHeight - r.height) / 2)), behavior: 'instant' });
  }
  function focus(id, scroll) {
    selected = id || '';
    tag();
    const el = scroll && selected ? root.querySelector(`[data-block="${CSS.escape(selected)}"]`) : null;
    // Bloco recém-criado ainda não está na prévia: rola quando a próxima renderização chegar.
    if (el) { pending = ''; reveal(el); } else if (scroll) pending = selected;
  }
  root.addEventListener('click', event => {
    if (!on) return;
    const block = event.target.closest('[data-block]');
    if (!block) return;
    event.preventDefault(); event.stopPropagation();
    // Foto: com o bloco já selecionado, o clique abre o editor de enquadramento; antes disso, só seleciona o bloco.
    const img = block.dataset.block === selected ? event.target.closest('.sf-card-img') : null, card = img?.closest('[data-item]');
    const place = card && block.matches('.tp-featured, .s2-featured') ? 'destaque' : 'loja';
    post({ type: 'veconi-studio-select', block: block.dataset.block, ...(card ? { item: card.dataset.item, place } : {}) });
  }, true);
  return {
    // Depois de cada nova renderização da prévia.
    apply(msg) {
      if (msg && typeof msg === 'object') { if (msg.labels && typeof msg.labels === 'object') labels = msg.labels; if (typeof msg.select === 'string') selected = msg.select; if (typeof msg.interactive === 'boolean') on = msg.interactive; }
      if (on) root.dataset.vsOn = ''; else delete root.dataset.vsOn;
      tag();
      const el = pending ? root.querySelector(`[data-block="${CSS.escape(pending)}"]`) : null;
      if (el) { pending = ''; requestAnimationFrame(() => reveal(el)); }
    },
    focus
  };
}
