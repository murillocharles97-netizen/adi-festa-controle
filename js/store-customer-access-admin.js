// VECONI — acesso do cliente à Loja Online (painel do lojista).
// O lojista gera o link de primeiro acesso (ou de nova senha), copia e envia pelo WhatsApp do próprio aparelho.
// Nenhuma mensagem é enviada pela VECONI. Só aparece em empresas liberadas no painel master (consumerAccess).
(function () {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const business = () => window.BusinessContext?.getCurrentBusinessId?.() || window.FirebaseSession?.businessId || window.FirebaseSession?.profile?.businessId || '';
  const pilot = { businessId: '', at: 0, value: null, loading: null };
  const when = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às'); };
  const day = iso => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleDateString('pt-BR'); };
  const codeOf = e => String(e?.code || '').replace(/^functions\//, '');
  const friendly = e => ['permission-denied', 'failed-precondition', 'not-found', 'already-exists', 'aborted', 'invalid-argument', 'resource-exhausted'].includes(codeOf(e)) && e.message ? e.message
    : navigator.onLine === false ? 'Sem conexão. Tente de novo quando a internet voltar.' : 'Não foi possível concluir agora. Tente de novo.';
  async function call(data) {
    if (navigator.onLine === false) throw Object.assign(Error('Sem conexão. Tente de novo quando a internet voltar.'), { code: 'unavailable' });
    if (!window.FirebaseCallable) throw Error('A conexão ainda não está pronta. Tente novamente.');
    return (await window.FirebaseCallable('manageStoreCustomerAccess', { businessId: business(), ...data })).data;
  }

  // Liberação da empresa (lida do servidor; o painel master decide). Guardada por 10 minutos.
  function refreshPilot(force = false) {
    const id = business();
    if (!id || !window.FirebaseCallable || !window.FirebaseSession?.user) return Promise.resolve(null);
    if (!force && pilot.businessId === id && Date.now() - pilot.at < 600000) return Promise.resolve(pilot.value);
    if (pilot.loading && pilot.businessId === id) return pilot.loading;
    pilot.businessId = id;
    pilot.loading = call({ action: 'pilot' }).then(r => { if (pilot.businessId === id) { pilot.value = r; pilot.at = Date.now(); } return r; })
      .catch(() => { pilot.at = Date.now() - 540000; return null; }).finally(() => { pilot.loading = null; });
    return pilot.loading;
  }
  const available = () => { const id = business(); if (pilot.businessId !== id || Date.now() - pilot.at > 600000) void refreshPilot(); return pilot.businessId === id && pilot.value?.pilot?.consumerAccess === true; };
  const generation = () => pilot.value?.workspaceGeneration ?? 0;
  // Liberações da empresa no painel master (servidor). Sem resposta ainda: tudo desligado.
  const features = () => { const id = business(); if (pilot.businessId !== id || Date.now() - pilot.at > 600000) void refreshPilot(); return pilot.businessId === id ? pilot.value?.pilot || null : null; };

  /* ---------- Janela do cliente ---------- */
  const S = { clientId: '', client: null, status: null, link: null, busy: false, error: '', copied: false, focus: null };
  const root = () => document.querySelector('#modal');
  function storeUrl(path) { try { return new URL(path, location.href).href; } catch { return ''; } }
  function waText() {
    const l = S.link, first = l.firstName || String(S.client?.nome || '').trim().split(/\s+/)[0] || '';
    const intro = l.purpose === 'reset' ? 'Aqui está o link para criar uma nova senha' : 'Aqui está o seu link de acesso';
    return `Olá${first ? `, ${first}` : ''}! ${intro} na loja online${l.storeName ? ` da ${l.storeName}` : ''}. Com ele você cria sua senha e acompanha seus pontos e pedidos.\n\n${storeUrl(l.path)}\n\nO link vale até ${when(l.expiresAt)} e funciona uma única vez.`;
  }
  function waHref() {
    const phone = String(S.client?.telefone || '').replace(/\D/g, ''), full = phone.length === 10 || phone.length === 11 ? '55' + phone : phone;
    try { return window.StoreKit?.whatsappUrl(full, waText()) || ''; } catch { return ''; }
  }
  function statusHtml() {
    const s = S.status;
    if (!s) return `<p class="sca-muted" role="status">${S.error ? '' : 'Conferindo o acesso deste cliente…'}</p>`;
    const a = s.account, rows = [];
    rows.push(['Telefone', s.phoneValid ? esc(s.maskedPhone) : 'Sem telefone válido. Cadastre o celular com DDD para liberar o acesso.']);
    if (!a) rows.push(['Acesso', 'Ainda não criou a senha.']);
    else if (a.status === 'revoked') rows.push(['Acesso', 'Bloqueado. Gere um novo link para liberar de novo.']);
    else {
      rows.push(['Acesso', `Ativo desde ${day(a.activatedAt)}.`]);
      rows.push(['Última entrada', a.lastLoginAt ? when(a.lastLoginAt) : 'Ainda não entrou de outro aparelho.']);
      if (a.phoneMatches === false) rows.push(['Atenção', 'O telefone do cadastro mudou. Gere um novo link para o cliente entrar com o número atual.']);
    }
    if (s.openLink) rows.push(['Link aberto', `${s.openLink.purpose === 'reset' ? 'Nova senha' : 'Primeiro acesso'}, vale até ${when(s.openLink.expiresAt)}.`]);
    if (s.resetRequestedAt) rows.push(['Pedido do cliente', `Pediu nova senha em ${when(s.resetRequestedAt)}.`]);
    return `<dl class="sca-status">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  }
  function linkHtml() {
    if (!S.link) return '';
    const url = storeUrl(S.link.path), wa = waHref();
    return `<section class="sca-link" aria-labelledby="sca-link-title"><h4 id="sca-link-title">${S.link.purpose === 'reset' ? 'Link para nova senha' : 'Link de primeiro acesso'}</h4>
      <p class="sca-muted">Vale até ${esc(when(S.link.expiresAt))} e funciona uma vez. Ele só aparece agora: se perder, gere outro e o anterior deixa de valer.</p>
      <label class="sca-url"><span class="sca-sr">Link de acesso</span><input type="text" readonly value="${esc(url)}" data-sca-url></label>
      <div class="sca-actions">${wa ? `<a class="btn btn-primary" href="${esc(wa)}" target="_blank" rel="noopener" data-sca-wa>Enviar pelo WhatsApp</a>` : ''}<button type="button" class="btn" data-sca="copy">${S.copied ? 'Copiado' : 'Copiar link'}</button></div>
      ${wa ? '' : '<p class="sca-muted">Sem um celular válido no cadastro, copie o link e envie por onde preferir.</p>'}</section>`;
  }
  function draw() {
    const el = root(); if (!el || !S.clientId) return;
    const a = S.status?.account, active = a && a.status === 'active', canLink = S.status?.phoneValid;
    el.innerHTML = `<div class="modal-bg sca-bg"><section class="modal-box sca-sheet" role="dialog" aria-modal="true" aria-labelledby="sca-title">
      <header class="modal-head"><div><h3 id="sca-title">Acesso à loja online</h3><small>${esc(S.client?.nome || 'Cliente')}</small></div><button type="button" class="icon-btn" data-sca="close" aria-label="Fechar">×</button></header>
      <div class="modal-body"><p class="sca-muted">O cliente entra na loja com o telefone e uma senha dele. Para criar a senha, ele usa um link que você envia.</p>
        ${statusHtml()}${S.error ? `<p class="sca-error" role="alert">${esc(S.error)}</p>` : ''}${linkHtml()}</div>
      <footer class="modal-foot sca-foot">${S.status ? `<button type="button" class="btn btn-primary" data-sca="link" ${S.busy || !canLink ? 'disabled' : ''}>${S.busy === 'link' ? 'Gerando…' : active ? 'Gerar link de nova senha' : a?.status === 'revoked' ? 'Liberar com novo link' : 'Gerar link de acesso'}</button>
        ${active ? `<button type="button" class="btn" data-sca="logoutAll" ${S.busy ? 'disabled' : ''}>Desconectar aparelhos</button><button type="button" class="btn sca-danger" data-sca="revoke" ${S.busy ? 'disabled' : ''}>Bloquear acesso</button>` : ''}` : ''}</footer></section></div>`;
    const focus = S.focus && el.querySelector(S.focus); (focus || el.querySelector('[data-sca="close"].icon-btn'))?.focus(); S.focus = null;
  }
  async function load() {
    S.error = '';
    try { S.status = await call({ action: 'status', workspaceGeneration: generation(), clientId: S.clientId }); }
    catch (e) { S.error = friendly(e); if (codeOf(e) === 'aborted') void refreshPilot(true); }
    draw();
  }
  async function act(kind) {
    if (S.busy) return;
    if (kind === 'revoke' && !confirm('Bloquear o acesso deste cliente à loja? Ele sai de todos os aparelhos e o link aberto deixa de valer.')) return;
    if (kind === 'logoutAll' && !confirm('Desconectar este cliente de todos os aparelhos? A senha continua a mesma.')) return;
    S.busy = kind; S.error = ''; draw();
    try {
      const r = await call({ action: kind === 'link' ? 'issueLink' : kind, workspaceGeneration: generation(), clientId: S.clientId });
      if (kind === 'link') { S.link = r; S.copied = false; S.focus = '[data-sca-wa],[data-sca="copy"]'; }
      else window.Utils?.toast?.(kind === 'revoke' ? 'Acesso bloqueado.' : 'Cliente desconectado de todos os aparelhos.');
      S.busy = false; await load();
    } catch (e) { S.busy = false; S.error = friendly(e); draw(); }
  }
  async function copy() {
    const url = storeUrl(S.link.path);
    try { await navigator.clipboard.writeText(url); S.copied = true; S.focus = '[data-sca="copy"]'; draw(); }
    catch { const input = root().querySelector('[data-sca-url]'); input?.select(); window.Utils?.toast?.('Use a opção Copiar do aparelho para copiar o link selecionado.'); }
  }
  function close() { const el = root(); S.clientId = ''; S.link = null; if (el?.querySelector('.sca-sheet')) el.innerHTML = ''; }
  function open(clientId) {
    const client = window.Clientes?.scopedScreen?.() ? window.Clientes.viewClient(clientId) : window.Clientes?.obter?.(clientId);
    if (!client) return window.Utils?.toast?.('Cliente não encontrado.', true);
    Object.assign(S, { clientId, client, status: null, link: null, busy: false, error: '', copied: false });
    draw(); void load();
  }
  document.addEventListener('click', e => {
    if (e.target.classList?.contains('sca-bg')) return close();
    const b = e.target.closest?.('[data-sca]'); if (!b || !b.closest('#modal')) return;
    const k = b.dataset.sca;
    if (k === 'close') close(); else if (k === 'copy') void copy(); else void act(k);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && root()?.querySelector('.sca-sheet')) close(); });

  /* ---------- Pedidos de nova senha (painel da Loja Online) ---------- */
  async function mountRequests(el) {
    if (!el || el.dataset.loaded === business()) return;
    el.dataset.loaded = business();
    const p = await refreshPilot();
    if (!p?.pilot?.consumerAccess || !el.isConnected) { el.hidden = true; return; }
    let list = [];
    try { list = (await call({ action: 'resetRequests', workspaceGeneration: generation() })).requests || []; } catch { el.hidden = true; return; }
    if (!list.length || !el.isConnected) { el.hidden = true; return; }
    const name = id => { const c = id && (window.Clientes?.obter?.(id)); return c ? c.nome : ''; };
    el.hidden = false;
    el.innerHTML = `<section class="lo-panel sca-requests" aria-labelledby="sca-req-title"><header class="lo-panel-head"><div><h2 id="sca-req-title">Pedidos de nova senha</h2><p>Clientes que pediram um link novo na loja. Gere o link e envie pelo WhatsApp.</p></div></header>
      <ul>${list.map(r => `<li><span><b>${esc(name(r.clientId) || (r.matches > 1 ? 'Telefone usado por mais de um cliente' : 'Telefone sem cadastro'))}</b><small>${esc(r.maskedPhone)}. Pediu em ${esc(when(r.requestedAt))}${r.count > 1 ? ` (${r.count} vezes)` : ''}.</small></span>
        ${r.clientId && name(r.clientId) ? `<button type="button" class="lo-btn lo-btn-quiet" data-sca-open="${esc(r.clientId)}">Gerar link</button>` : '<small>Confira o cadastro pelo telefone.</small>'}</li>`).join('')}</ul></section>`;
    el.querySelectorAll('[data-sca-open]').forEach(b => { b.onclick = () => open(b.dataset.scaOpen); });
  }

  addEventListener('firebase-auth-ready', () => void refreshPilot(true));
  addEventListener('business-context-changed', () => void refreshPilot(true));
  setTimeout(() => void refreshPilot(), 4000);
  window.StoreCustomerAccessAdmin = Object.freeze({ available, features, refreshPilot, open, close, mountRequests });
})();
