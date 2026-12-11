// VECONI — acesso do cliente à Loja Online (painel do lojista).
// O lojista gera o link de primeiro acesso (ou de nova senha), copia e envia pelo WhatsApp do próprio aparelho.
// Nenhuma mensagem é enviada pela VECONI. Só aparece em empresas liberadas no painel master (consumerAccess).
(function () {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Sem login não há empresa ativa: getCurrentBusinessId lança erro, então tratamos como vazio.
  const currentBusiness = () => { try { return window.BusinessContext?.getCurrentBusinessId?.() || ''; } catch { return ''; } };
  const business = () => currentBusiness() || window.FirebaseSession?.businessId || window.FirebaseSession?.profile?.businessId || '';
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
      S.busy = false; people.at = 0; dispatchEvent(new CustomEvent('store-customer-access-changed', { detail: { clientId: S.clientId, action: kind } })); await load();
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

  /* ---------- Clientes e acessos (painel da Loja Online) ---------- */
  // Uma leitura (action "overview") traz a situação de todos; nomes e telefones vêm dos clientes que o app já tem.
  // A janela de cada cliente (open) continua sendo o único lugar que gera link, copia, envia e bloqueia.
  const people = { businessId: '', at: 0, rows: null, loading: null, truncated: false, error: '', q: '', filter: 'all', limit: 40 };
  const PEOPLE_TTL = 60000;
  // Quem precisa de uma ação vem primeiro: pediu nova senha, sem acesso, convite aberto, bloqueado, ativo.
  const RANK = ['reset', 'none', 'invited', 'blocked', 'active'];
  const FILTERS = [['all', 'Todos'], ['none', 'Sem acesso'], ['invited', 'Convite enviado'], ['active', 'Acesso ativo'], ['reset', 'Pediram nova senha'], ['blocked', 'Bloqueados']];
  const digits = v => String(v || '').replace(/\D/g, '');
  const phoneOk = v => { const d = digits(v).replace(/^55(?=\d{10,11}$)/, ''); return d.length === 10 || d.length === 11; };
  const fold = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function loadPeople(force = false) {
    const id = business();
    if (!force && people.businessId === id && people.rows && Date.now() - people.at < PEOPLE_TTL) return Promise.resolve(people.rows);
    if (people.loading && people.businessId === id) return people.loading;
    if (people.businessId !== id) Object.assign(people, { rows: null, at: 0 });
    people.businessId = id; people.error = '';
    people.loading = call({ action: 'overview', workspaceGeneration: generation() })
      .then(r => { if (people.businessId === id) { people.rows = new Map((r.clients || []).map(x => [x.clientId, x])); people.truncated = !!r.truncated; people.at = Date.now(); } return people.rows; })
      .catch(e => { people.error = friendly(e); if (codeOf(e) === 'aborted') void refreshPilot(true); return null; })
      .finally(() => { people.loading = null; });
    return people.loading;
  }
  // Situação mostrada ao lojista, em palavras de quem atende.
  function stateOf(client, row) {
    if (!phoneOk(client.telefone)) return { key: 'none', tone: 'muted', label: 'Sem celular', note: 'Cadastre o celular com DDD para liberar o acesso.', action: 'Ver acesso' };
    if (row?.access === 'blocked') return { key: 'blocked', tone: 'neg', label: 'Bloqueado', note: 'Gere um novo link para liberar de novo.', action: 'Liberar acesso' };
    if (row?.access === 'active') {
      if (row.resetRequestedAt) return { key: 'reset', tone: 'warn', label: 'Pediu nova senha', note: `Pediu em ${when(row.resetRequestedAt)}.`, action: 'Gerar link de nova senha', primary: true };
      if (row.openLink) return { key: 'active', tone: 'pos', label: 'Acesso ativo', note: `Link de nova senha vale até ${when(row.openLink.expiresAt)}.`, action: 'Gerenciar' };
      return { key: 'active', tone: 'pos', label: 'Acesso ativo', note: row.lastLoginAt ? `Última entrada ${when(row.lastLoginAt)}.` : `Ativo desde ${day(row.activatedAt)}.`, action: 'Gerenciar' };
    }
    if (row?.openLink) return { key: 'invited', tone: 'info', label: 'Convite enviado', note: `O link vale até ${when(row.openLink.expiresAt)}. Ainda não criou a senha.`, action: 'Reenviar link' };
    return { key: 'none', tone: 'muted', label: 'Sem acesso', note: 'Ainda não recebeu o link de primeiro acesso.', action: 'Gerar link de acesso', primary: true };
  }
  function localClients() {
    let list = []; try { list = window.Clientes?.listar?.() || []; } catch { list = []; }
    return list.filter(c => c && c.id && c.deleted !== true && c.ativo !== false && c.active !== false);
  }
  function peopleHtml() {
    const editable = window.Clientes?.canEdit ? window.Clientes.canEdit() : true;
    const head = `<header class="lo-panel-head"><div><h2 id="sca-people-title">Clientes e acessos</h2><p>Gere o link de primeiro acesso ou de nova senha e envie pelo WhatsApp do seu aparelho. Cada link funciona uma vez.</p></div>
      <button type="button" class="lo-btn lo-btn-quiet" data-sca-people="refresh" ${people.loading ? 'disabled' : ''} aria-label="Atualizar situação dos acessos">Atualizar</button></header>`;
    if (!editable) return `${head}<p class="sca-muted">Para liberar o acesso de clientes, peça ao dono da empresa a permissão de editar clientes.</p>`;
    if (people.error && !people.rows) return `${head}<p class="sca-error" role="alert">${esc(people.error)}</p>`;
    if (!people.rows) return `${head}<p class="sca-muted" role="status">Conferindo os acessos…</p>`;
    const all = localClients().map(c => ({ c, st: stateOf(c, people.rows.get(c.id)), row: people.rows.get(c.id) }));
    const count = k => k === 'all' ? all.length : all.filter(x => x.st.key === k).length;
    const q = fold(people.q).trim(), qd = digits(people.q);
    const shown = all.filter(x => people.filter === 'all' || x.st.key === people.filter)
      .filter(x => !q || fold(x.c.nome).includes(q) || (qd.length >= 3 && digits(x.c.telefone).includes(qd)))
      .sort((a, b) => RANK.indexOf(a.st.key) - RANK.indexOf(b.st.key) || fold(a.c.nome).localeCompare(fold(b.c.nome)));
    const chips = FILTERS.filter(([k]) => k === 'all' || k === 'none' || k === 'invited' || k === 'active' || count(k) > 0)
      .map(([k, label]) => `<button type="button" class="sca-chip" data-sca-filter="${k}" aria-pressed="${people.filter === k}">${label}<b>${count(k)}</b></button>`).join('');
    const rows = shown.slice(0, people.limit).map(({ c, st }) => `<li class="sca-person" data-tone="${st.tone}">
        <span class="sca-avatar" aria-hidden="true">${esc((String(c.nome || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase())}</span>
        <span class="sca-person-main"><b>${esc(c.nome || 'Cliente')}</b><small>${esc(c.telefone || 'Sem telefone')}</small><small class="sca-person-note">${esc(st.note)}</small></span>
        <span class="sca-pill" data-tone="${st.tone}">${st.label}</span>
        <button type="button" class="lo-btn ${st.primary ? 'lo-btn-primary' : 'lo-btn-quiet'}" data-sca-open="${esc(c.id)}">${st.action}</button></li>`).join('');
    const more = shown.length > people.limit ? `<button type="button" class="lo-btn lo-btn-quiet sca-more" data-sca-people="more">Mostrar mais ${Math.min(40, shown.length - people.limit)} de ${shown.length - people.limit}</button>` : '';
    const empty = !all.length ? 'Cadastre seus clientes em Clientes para liberar o acesso à loja.' : 'Nenhum cliente encontrado com esse filtro.';
    return `${head}<label class="sca-search"><span class="sca-sr">Buscar cliente</span><input type="search" data-sca-q value="${esc(people.q)}" placeholder="Buscar por nome ou telefone" autocomplete="off"></label>
      <div class="sca-chips" role="group" aria-label="Filtrar por situação">${chips}</div>
      ${people.error ? `<p class="sca-error" role="alert">${esc(people.error)}</p>` : ''}${people.truncated ? '<p class="sca-muted">Mostrando a situação dos primeiros 1.500 acessos.</p>' : ''}
      ${rows ? `<ul class="sca-people-list">${rows}</ul>${more}` : `<p class="sca-muted sca-empty">${empty}</p>`}`;
  }
  function paintPeople(el, keepFocus) {
    if (!el?.isConnected) return;
    const active = document.activeElement, wasSearch = active?.matches?.('[data-sca-q]'), pos = wasSearch ? active.selectionStart : null;
    el.innerHTML = `<section class="lo-panel sca-people" aria-labelledby="sca-people-title">${peopleHtml()}</section>`;
    if (wasSearch || keepFocus === 'search') { const i = el.querySelector('[data-sca-q]'); i?.focus(); if (pos != null) i?.setSelectionRange?.(pos, pos); }
    else if (keepFocus) el.querySelector(keepFocus)?.focus();
  }
  async function mountCustomers(el) {
    if (!el) return;
    if (!el.dataset.scaBound) {
      el.dataset.scaBound = '1';
      el.addEventListener('click', e => {
        const open1 = e.target.closest('[data-sca-open]'); if (open1) return open(open1.dataset.scaOpen);
        const f = e.target.closest('[data-sca-filter]'); if (f) { people.filter = f.dataset.scaFilter; people.limit = 40; return paintPeople(el, `[data-sca-filter="${f.dataset.scaFilter}"]`); }
        const b = e.target.closest('[data-sca-people]'); if (!b) return;
        if (b.dataset.scaPeople === 'more') { people.limit += 40; paintPeople(el); }
        else { paintPeople(el); void loadPeople(true).then(() => paintPeople(el, '[data-sca-people="refresh"]')); }
      });
      el.addEventListener('input', e => { if (!e.target.matches('[data-sca-q]')) return; people.q = e.target.value; people.limit = 40; clearTimeout(el._scaT); el._scaT = setTimeout(() => paintPeople(el, 'search'), 160); });
    }
    const p = await refreshPilot();
    if (!el.isConnected) return;
    if (!p?.pilot?.consumerAccess) { el.innerHTML = '<section class="lo-panel sca-people"><h2>Clientes e acessos</h2><p class="sca-muted">O acesso de clientes à loja ainda não foi liberado para sua empresa.</p></section>'; return; }
    paintPeople(el); await loadPeople(); paintPeople(el);
  }
  addEventListener('store-customer-access-changed', () => { const el = document.querySelector('[data-store-customers]'); if (el?.isConnected) void loadPeople(true).then(() => paintPeople(el)); });
  addEventListener('cloud-data-updated', e => { if (['clientes', 'clients', 'all'].includes(e.detail?.collection)) { const el = document.querySelector('[data-store-customers]'); if (el?.isConnected && people.rows) paintPeople(el); } });

  addEventListener('firebase-auth-ready', () => void refreshPilot(true));
  addEventListener('business-context-changed', () => void refreshPilot(true));
  setTimeout(() => void refreshPilot(), 4000);
  window.StoreCustomerAccessAdmin = Object.freeze({ available, features, refreshPilot, open, close, mountRequests, mountCustomers });
})();
