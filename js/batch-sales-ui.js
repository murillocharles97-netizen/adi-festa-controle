window.BatchSalesUI = (() => {
  'use strict';

  const money = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
  const labels = {fiado: 'Fiado', pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão', crediario: 'Parcelado'};
  const statuses = {
    starting: 'Confirmando resultado',
    saved: 'Salva no aparelho',
    pending: 'Salva · sincronização pendente',
    confirmed: 'Confirmada',
    review: 'Precisa conferência',
    retry: 'Pronta para retomar',
    error: 'Falha',
  };
  const clientLimit = 20;
  const resultPage = 12;
  let active;
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;'}[char]));
  const cash = value => Number.isFinite(value) ? money.format(value) : '—';
  const norm = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const locked = row => Boolean(row.saleId || row.operationId || ['starting','saved','pending','confirmed','review'].includes(row.status));
  const registerable = row => (!locked(row) || row.status === 'retry') && row.items.length > 0;
  const recorded = row => ['saved','pending','confirmed'].includes(row.status);
  const scope = () => JSON.stringify([
    window.Router?.atual?.(), window.TeamAccess?.captureSession?.(), window.DB?.getBusinessId?.(),
    window.DB?.getPrincipal?.(), window.DB?.getWorkspaceGeneration?.(), window.SpaceContext?.viewScope?.(),
  ]);
  const current = view => view === active && view.dialog.isConnected && view.scope === scope();
  const get = (view, selector) => view.dialog.querySelector(selector);
  const name = (view, id) => view.clientById.get(id)?.name || 'Cliente a conferir';
  const quantities = row => row.items.reduce((sum, item) => sum + item.quantity, 0);
  function errorMessage(error, fallback) {
    return window.Utils?.friendlyError?.(error, fallback) || error?.message || fallback;
  }
  function toast(message) {
    if (typeof window.Utils?.toast === 'function' && document.querySelector('#toasts')) window.Utils.toast(message, true);
  }

  function productName(product) {
    return product?.name ? [product.name, product.variantName].filter(Boolean).join(' · ') : 'Produto a conferir';
  }
  function picture(product) {
    const fallback = esc(product?.name?.slice(0, 2).toUpperCase() || '—');
    const original = product?.image;
    const raw = typeof original === 'string' ? original : original?.url;
    const src = /^(?:https:\/\/|blob:|data:image\/(?:png|jpeg|webp|gif|avif);|\/(?!\/)|\.\/)/i.test(raw || '') ? raw : '';
    const frame = window.ProductImages?.presentationStyle?.(product?.imagePresentation) || '';
    return '<span class="batch-picture product-photo-shell" style="' + esc(frame) + '" aria-hidden="true"><span>' + fallback + '</span>' +
      (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>';
  }
  function paymentOptions(view, selected, inherit) {
    const payments = ['fiado','pix','dinheiro','cartao'];
    if (view.catalog.canInstallment || selected === 'crediario') payments.push('crediario');
    return (inherit ? '<option value="">Usar padrão</option>' : '') +
      payments.map(value => '<option value="' + value + '"' + (value === selected ? ' selected' : '') +
        (value === 'crediario' && !view.catalog.canInstallment ? ' disabled' : '') + '>' + labels[value] + '</option>').join('');
  }
  function candidateCount(view) {
    return view.draft.rows.filter(registerable).length;
  }
  function renderOptions(view) {
    const activeClients = new Set(view.draft.rows.map(row => row.clientId));
    const needle = norm(view.clientQuery);
    let found = 0, markup = '';
    for (const entry of view.clientSearch) {
      if (activeClients.has(entry.item.id) || view.group && !entry.groups.includes(view.group) || !entry.text.includes(needle)) continue;
      if (++found > view.clientPage) break;
      markup += '<button type="button" data-action="add-client" data-id="' + esc(entry.item.id) + '"' +
        (activeClients.size >= clientLimit ? ' disabled' : '') + '><b>' + esc(entry.item.name) + '</b>' +
        (entry.item.group ? '<span>' + esc(entry.item.group) + '</span>' : '') + '<span aria-hidden="true">+</span></button>';
    }
    get(view, '[data-client-results]').innerHTML = markup || '<p>Nenhum cliente disponível nesta busca.</p>';
    get(view, '[data-action="more-clients"]').hidden = found <= view.clientPage;
  }
  function renderProductOptions(view) {
    const needle = norm(view.productQuery);
    let found = 0, markup = '';
    for (const entry of view.productSearch) {
      if (!entry.text.includes(needle)) continue;
      if (++found > view.productPage) break;
      const p = entry.item;
      markup += '<button type="button" data-action="pick-product" data-id="' + esc(p.key) + '">' + picture(p) +
        '<span><b>' + esc(productName(p)) + '</b><small>' + cash(p.price) + '</small></span><span aria-hidden="true">+</span></button>';
    }
    get(view, '[data-product-results]').innerHTML = markup || '<p>Nenhum produto disponível nesta busca.</p>';
    get(view, '[data-action="more-products"]').hidden = found <= view.productPage;
  }
  function steppers(row, key, product) {
    const item = row.items.find(entry => entry.key === key);
    const quantity = item?.quantity ?? 0;
    const label = esc(productName(product) + ' para ' + (row.clientName || 'cliente selecionado'));
    const data = ' data-client="' + esc(row.clientId) + '" data-product="' + esc(key) + '"';
    const disabled = locked(row) || !product ? ' disabled' : '';
    return '<div class="batch-stepper"><button type="button" data-action="minus"' + data +
      ' aria-label="Diminuir quantidade de ' + label + '"' + (quantity ? disabled : ' disabled') + '>−</button>' +
      '<input type="number" inputmode="numeric" step="1" min="0" value="' + quantity + '" data-field="quantity"' + data +
      ' aria-label="Quantidade de ' + label + '"' + disabled + '>' +
      '<button type="button" data-action="plus"' + data + ' aria-label="Aumentar quantidade de ' + label + '"' + disabled + '>+</button></div>';
  }
  function renderEditor(view) {
    const layout = view.layout;
    const rows = view.draft.rows;
    if (!rows.some(row => row.clientId === view.activeClient)) view.activeClient = rows[0]?.clientId ?? '';
    const selected = rows.find(row => row.clientId === view.activeClient);
    const items = rows.flatMap(row => row.items.map(item => item.key));
    const keys = [...new Set([view.activeProduct, ...items].filter(Boolean))];
    const p = view.productByKey.get(view.activeProduct);
    const groups = view.groups.length ? '<label>Etiqueta<select data-field="group"><option value="">Todas</option>' +
      view.groups.map(group => '<option value="' + esc(group) + '"' + (group === view.group ? ' selected' : '') + '>' + esc(group) + '</option>').join('') +
      '</select></label>' : '';
    const clientsMarkup = rows.map(row => '<li><button type="button" class="batch-quiet" data-action="focus-client" data-id="' +
      esc(row.clientId) + '">' + esc(name(view, row.clientId)) + '</button>' +
      (!locked(row) ? '<button type="button" class="batch-icon" data-action="remove-client" data-id="' + esc(row.clientId) +
        '" aria-label="Remover ' + esc(name(view, row.clientId)) + ' do lote">×</button>' : '') + '</li>').join('');
    let allocation = '<p>Inclua clientes para distribuir os produtos.</p>';
    if (layout === 'product' && rows.length) {
      allocation = keys.length ? '<label>Produto em distribuição<select data-field="active-product">' + keys.map(key =>
        '<option value="' + esc(key) + '"' + (key === view.activeProduct ? ' selected' : '') + '>' + esc(productName(view.productByKey.get(key))) + '</option>').join('') +
        '</select></label>' : '<p>Escolha um produto para informar quantidades por cliente.</p>';
      if (view.activeProduct) allocation += '<div class="batch-allocation-title" data-allocation-start tabindex="-1">' + picture(p) + '<div><b>' +
        esc(productName(p)) + '</b><small>' + cash(p?.price) + (Number.isFinite(p?.stock) ? ' · Estoque ' + p.stock : '') +
        '</small></div></div><ul class="batch-lines">' + rows.map(row =>
        '<li><div><b>' + esc(name(view, row.clientId)) + '</b><small data-client-total="' + esc(row.clientId) + '">—</small></div>' +
        steppers({...row, clientName: name(view, row.clientId)}, view.activeProduct, p) + '</li>').join('') + '</ul>';
    }
    if (layout === 'client' && selected) {
      allocation = '<label>Cliente em edição<select data-field="active-client">' + rows.map(row =>
        '<option value="' + esc(row.clientId) + '"' + (row.clientId === selected.clientId ? ' selected' : '') + '>' +
        esc(name(view, row.clientId)) + '</option>').join('') + '</select></label><div class="batch-allocation-title" data-allocation-start tabindex="-1">' +
        '<b>' + esc(name(view, selected.clientId)) + '</b><small data-client-total="' + esc(selected.clientId) + '">—</small></div>' +
        (selected.items.length ? '<ul class="batch-lines">' + selected.items.map(item => {
          const product = view.productByKey.get(item.key);
          return '<li><div class="batch-product-caption">' + picture(product) + '<div><b>' + esc(productName(product)) +
            '</b><small>' + cash(product?.price) + '</small></div></div>' + steppers({...selected, clientName: name(view, selected.clientId)}, item.key, product) + '</li>';
        }).join('') + '</ul>' : '<p>Pesquise um produto para incluir no atendimento deste cliente.</p>');
    }
    return '<div class="batch-editor"><section class="batch-entry" aria-label="Clientes e produtos">' +
      '<details data-client-picker' + (view.clientPicker ? ' open' : '') + '><summary>Clientes <span>' + rows.length + ' de ' + clientLimit + '</span></summary>' +
      '<div class="batch-search"><label>Buscar clientes<input type="search" autocomplete="off" data-field="client-query" value="' + esc(view.clientQuery) +
      '" placeholder="Nome do cliente"></label>' + groups + '</div>' +
      '<div data-client-results class="batch-options"></div><button type="button" data-action="more-clients" hidden>Mostrar mais clientes</button></details>' +
      (clientsMarkup ? '<ul class="batch-client-list" aria-label="Clientes selecionados">' + clientsMarkup + '</ul>' : '') +
      '<details data-product-picker' + (view.productPicker ? ' open' : '') + '><summary>Produtos</summary>' +
      '<label>Buscar produtos<input type="search" autocomplete="off" data-field="product-query" value="' + esc(view.productQuery) +
      '" placeholder="Nome, categoria ou código"></label><div data-product-results class="batch-options"></div>' +
      '<button type="button" data-action="more-products" hidden>Mostrar mais produtos</button></details></section>' +
      '<section class="batch-distribution" aria-label="Distribuição de produtos">' + allocation + '</section></div>';
  }
  function discountFields(kind, value, suffix, row, product) {
    const item = kind === 'item';
    const data = ' data-client="' + esc(row.clientId) + '"' + (item ? ' data-product="' + esc(product.key) + '"' : '');
    return '<div class="batch-discount"><label>' + suffix + '<select data-field="' + kind + '-discount-type"' + data + '>' +
      '<option value="">Sem desconto</option><option value="amount"' + (value?.type === 'amount' ? ' selected' : '') +
      '>R$' + (item ? ' por unidade' : '') + '</option><option value="percent"' + (value?.type === 'percent' ? ' selected' : '') +
      '>Percentual</option></select></label>' +
      (value?.type ? '<label>Valor do desconto<input type="number" min="0"' + (value.type === 'percent' ? ' max="100"' : '') +
        ' step="0.01" inputmode="decimal" data-field="' + kind + '-discount-value"' + data + ' value="' + esc(value.value) + '"></label>' : '') + '</div>';
  }
  function installmentFields(row) {
    const terms = row.installmentTerms;
    const id = esc(row.clientId);
    return '<div class="batch-installments"><label>Parcelas<input type="number" min="1" step="1" inputmode="numeric" data-field="count" data-client="' + id +
      '" value="' + esc(terms?.count || '') + '"></label><label>Primeiro vencimento<input type="date" data-field="firstDueDate" data-client="' + id +
      '" value="' + esc(terms?.firstDueDate || '') + '"></label><label>Entrada (R$)<input type="number" min="0" step="0.01" inputmode="decimal" data-field="downPayment" data-client="' + id +
      '" value="' + esc(terms?.downPayment ?? 0) + '"></label><label>Pagamento da entrada<select data-field="downPaymentMethod" data-client="' + id + '">' +
      '<option value="pix">Pix externo</option><option value="cash"' + (terms?.downPaymentMethod === 'cash' ? ' selected' : '') +
      '>Dinheiro</option></select></label></div>';
  }
  function renderReview(view) {
    const rows = view.draft.rows;
    return '<section class="batch-review"><label>Pagamento padrão<select data-field="default-payment">' +
      paymentOptions(view, view.draft.defaultPayment, false) +
      '</select></label><ul class="batch-review-list">' + rows.map(row => {
        const client = esc(row.clientId), state = statuses[row.status];
        const isLocked = locked(row);
        const payment = row.payment || view.draft.defaultPayment;
        const payments = '<label>Pagamento desta venda<select data-field="payment" data-client="' + client + '">' +
          paymentOptions(view, row.payment, true) + '</select></label>';
        const lines = row.items.map(item => {
          const product = view.productByKey.get(item.key) || {key: item.key};
          return '<li><span>' + esc(productName(product)) + ' × ' + item.quantity + '</span>' +
            (!isLocked && (view.catalog.canItemDiscount || item.discount) ?
              discountFields('item',item.discount,'Desconto por produto',row,product) : '') + '</li>';
        }).join('');
        const count = quantities(row);
        return '<li><details data-review-client="' + client + '"' + (view.openReview.has(row.clientId) ? ' open' : '') + '><summary><span><b>' +
          esc(name(view,row.clientId)) + '</b><small>' + count + (count === 1 ? ' item' : ' itens') + ' · ' + esc(labels[payment] || 'Pagamento a conferir') +
          '</small><small class="batch-status" data-client-flag="' + client + '" data-status="' + esc(row.status || 'error') + '"' +
          (state ? '' : ' hidden') + '>' + esc(state || 'Precisa conferir') + '</small></span><strong data-client-total="' + client +
          '">—</strong></summary><div class="batch-review-detail">' +
          (row.message ? '<p class="batch-row-message">' + esc(row.message) + '</p>' : '') +
          '<p class="batch-row-message" data-client-error="' + client + '" hidden></p>' +
          (!isLocked ? payments + (payment === 'crediario' ? installmentFields(row) : '') +
            (view.catalog.canDiscount || row.discount ? discountFields('general',row.discount,'Desconto geral',row) : '') +
            '<div class="batch-campaigns" data-client-campaigns="' + client + '" hidden></div>' : '') +
          (lines ? '<ul class="batch-review-items">' + lines + '</ul>' : '<p>Sem itens nesta venda.</p>') +
          '</div></details></li>';
      }).join('') + '</ul></section>';
  }
  function preview(view) {
    let quote, failure;
    try { quote = window.BatchSales.preview(view.draft, view.catalog); }
    catch (error) { failure = errorMessage(error, 'Confira os itens e as formas de pagamento.'); }
    const rows = new Map((quote?.rows || []).map(row => [row.clientId,row]));
    view.quotes = rows;
    if (view.review && !view.busy) view.proof = quote?.proof;
    view.dialog.querySelectorAll('[data-client-total]').forEach(node => {
      const row = rows.get(node.dataset.clientTotal);
      node.textContent = cash(row?.total);
    });
    view.dialog.querySelectorAll('[data-client-error]').forEach(node => {
      const error = rows.get(node.dataset.clientError)?.error;
      node.textContent = typeof error === 'string' ? error : error?.message || '';
      node.hidden = !node.textContent;
    });
    view.dialog.querySelectorAll('[data-client-flag]').forEach(node => {
      const row = view.draft.rows.find(entry => entry.clientId === node.dataset.clientFlag);
      node.hidden = !statuses[row?.status] && !rows.get(node.dataset.clientFlag)?.error;
    });
    view.dialog.querySelectorAll('[data-client-campaigns]').forEach(node => {
      const id = node.dataset.clientCampaigns;
      const row = view.draft.rows.find(row => row.clientId === id);
      const campaigns = rows.get(id)?.campaigns || [];
      node.hidden = !campaigns.length;
      const markup = campaigns.length ? '<fieldset><legend>Benefícios desta venda</legend>' + campaigns.map(campaign =>
        '<label><input type="checkbox" data-field="campaign" data-client="' + esc(id) +
        '" value="' + esc(campaign.campaignId) + '"' +
        (row.campaignIds?.includes(campaign.campaignId) ? ' checked' : '') + '><span><b>' + esc(campaign.name) +
        '</b>' + (campaign.message ? '<small>' + esc(campaign.message) + '</small>' : '') + '</span></label>').join('') +
        '</fieldset>' : '';
      if (node.dataset.markup !== markup) {node.innerHTML = markup; node.dataset.markup = markup;}
    });
    const unblocked = view.draft.rows.filter(row => registerable(row) && !rows.get(row.clientId)?.error).length;
    const saved = view.draft.rows.filter(recorded).length;
    const completed = saved && saved === view.draft.rows.length;
    get(view, '[data-batch-total]').textContent = cash(quote?.total);
    get(view, '[data-batch-total-label]').textContent = completed ? 'Total registrado' : 'Total previsto do lote';
    get(view, '[data-batch-count]').textContent = view.review
      ? completed ? saved + (saved === 1 ? ' venda registrada' : ' vendas registradas')
        : unblocked + (unblocked === 1 ? ' venda pronta' : ' vendas prontas')
      : view.draft.rows.length + (view.draft.rows.length === 1 ? ' cliente' : ' clientes');
    const primary = get(view, '[data-action="primary"]');
    primary.textContent = view.busy ? 'Aguarde…' : view.review ? 'Registrar vendas' : 'Revisar lote';
    primary.hidden = Boolean(completed && view.review);
    primary.disabled = view.busy || (view.review
      ? Boolean(failure || !unblocked || !view.proof)
      : !candidateCount(view) && !view.draft.rows.some(locked));
    showStatus(view, view.message || failure || '', Boolean(view.message || failure));
  }
  function showStatus(view, message, error = false) {
    const status = get(view, '[data-batch-status]');
    status.textContent = message;
    status.classList.toggle('batch-status-error', error);
  }
  function render(view) {
    const editor = get(view, '[data-batch-content]');
    const openClients = editor.querySelector('[data-client-picker]');
    const openProducts = editor.querySelector('[data-product-picker]');
    if (openClients) view.clientPicker = openClients.open;
    if (openProducts) view.productPicker = openProducts.open;
    if (editor.querySelector('[data-review-client]'))
      view.openReview = new Set([...editor.querySelectorAll('[data-review-client][open]')].map(node => node.dataset.reviewClient));
    const tabs = get(view, '[data-batch-tabs]');
    tabs.hidden = view.review;
    for (const tab of tabs.querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab.dataset.id === view.layout));
    editor.innerHTML = view.review ? renderReview(view) : renderEditor(view);
    if (!view.review) {
      renderOptions(view);
      renderProductOptions(view);
    }
    get(view, '[data-action="back"]').hidden = !view.review;
    get(view, '[data-action="new"]').hidden = !view.review || !view.draft.rows.some(locked);
    get(view, '[data-batch-heading]').textContent = view.review ? 'Revisar venda em lote' : 'Venda em lote';
    preview(view);
  }
  function save(view) {
    if (view.saving) return view.saving;
    const task = (async () => {
      while (current(view) && view.saved !== view.changed) {
        const revision = view.changed;
        const snapshot = structuredClone(view.draft);
        const persisted = await window.BatchSales.save(snapshot);
        if (!current(view)) return false;
        if (view.changed === revision) view.draft = persisted || snapshot;
        else view.draft.revision = (persisted || snapshot).revision;
        view.saved = revision;
      }
      return current(view);
    })();
    view.saving = task.catch(error => {
      if (current(view)) {
        view.message = errorMessage(error,'Não foi possível salvar o rascunho. Tente novamente antes de fechar.');
        showStatus(view,view.message,true);
      }
      return false;
    }).finally(() => {view.saving = null;});
    return view.saving;
  }
  function edited(view, redraw = false) {
    view.changed++;
    view.message = '';
    void save(view);
    if (redraw) render(view);
    else preview(view);
  }
  function changeQuantity(view, row, key, value) {
    const quantity = Number(value);
    if (locked(row) || !view.productByKey.has(key) || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1000000) return false;
    const existing = row.items.find(item => item.key === key);
    if ((existing?.quantity || 0) === quantity) return true;
    if (!quantity) row.items = row.items.filter(item => item.key !== key);
    else if (existing) existing.quantity = quantity;
    else row.items.push({key, quantity, discount: null});
    edited(view);
    return true;
  }
  function updateQtyControl(target, quantity) {
    const host = target.closest('.batch-stepper');
    if (!host) return;
    host.querySelector('input').value = String(quantity);
    host.querySelector('[data-action="minus"]').disabled = !quantity;
  }
  function setField(view, target) {
    const field = target.dataset.field, row = view.draft.rows.find(item => item.clientId === target.dataset.client);
    const value = target.value;
    if (field === 'client-query' || field === 'product-query') return;
    if (field === 'group') {
      view.group = value; view.clientPage = resultPage; renderOptions(view); return;
    }
    if (field === 'active-client' || field === 'active-product') {
      if (field === 'active-client') view.activeClient = value;
      else view.activeProduct = value;
      render(view);
      get(view,'[data-field="' + field + '"]')?.focus({preventScroll:true});
      return;
    }
    if (field === 'default-payment') {
      view.draft.defaultPayment = value; edited(view,true);
      get(view,'[data-field="default-payment"]')?.focus({preventScroll:true});
      return;
    }
    if (!row || locked(row)) return;
    if (field === 'campaign') {
      const campaigns = view.quotes.get(row.clientId)?.campaigns || [];
      const selected = campaigns.find(campaign => campaign.campaignId === value);
      if (!selected) return;
      const ids = new Set(row.campaignIds);
      if (target.checked) {
        if (selected.conflict) for (const other of campaigns) {
          if (other.conflictGroup === selected.conflictGroup) ids.delete(other.campaignId);
        }
        ids.add(value);
      } else ids.delete(value);
      row.campaignIds = [...ids];
      edited(view);
      [...view.dialog.querySelectorAll('[data-field="campaign"]')].find(node =>
        node.value === value && node.dataset.client === row.clientId)?.focus({preventScroll:true});
      return;
    }
    if (field === 'quantity') {
      const key = target.dataset.product;
      if (!target.validity.valid || !changeQuantity(view,row,key,value)) target.reportValidity();
      updateQtyControl(target,row.items.find(item => item.key === key)?.quantity || 0);
      return;
    }
    if (field === 'payment') { row.payment = value; edited(view,true); return; }
    if (['count','firstDueDate','downPayment','downPaymentMethod'].includes(field)) {
      const terms = row.installmentTerms ||= {count:0, firstDueDate:'', downPayment:0, downPaymentMethod:'pix'};
      if (!target.validity.valid) {target.reportValidity(); return;}
      terms[field] = field === 'downPayment' || field === 'count' ? Number(value) : value;
      edited(view);
      return;
    }
    const item = field.startsWith('item-');
    const line = item ? row.items.find(entry => entry.key === target.dataset.product) : row;
    if (!line || !field.includes('-discount-')) return;
    const allowed = item ? view.catalog.canItemDiscount : view.catalog.canDiscount;
    if (!allowed && (value || field.endsWith('-value'))) {
      showStatus(view,'Seu perfil pode remover este desconto, mas não reaplicar um valor.',true);
      render(view);
      return;
    }
    if (field.endsWith('-type')) {
      line.discount = value ? {type: value, value: 0} : null;
      edited(view,true);
      return;
    }
    if (target.validity.valid && line.discount) {
      line.discount = {...line.discount, value: Number(value)};
      edited(view);
    } else target.reportValidity();
  }
  function wire(view) {
    const {dialog, lifetime} = view;
    const options = {signal:lifetime.signal};
    const on = (target, event, listener) => target.addEventListener(event,listener,options);
    on(dialog,'cancel',event=>{event.preventDefault();void close(view);});
    dialog.addEventListener('error',event=>{
      if (event.target.matches?.('.batch-picture img')) event.target.remove();
    },{capture:true,...options});
    on(dialog,'input',event=>{
      if (!current(view) || view.busy) return;
      const field = event.target.dataset.field;
      if (field !== 'client-query' && field !== 'product-query') return;
      const client = field === 'client-query';
      if (client) {view.clientQuery = event.target.value; view.clientPage = resultPage;}
      else {view.productQuery = event.target.value; view.productPage = resultPage;}
      cancelAnimationFrame(view.searchFrame);
      view.searchFrame = requestAnimationFrame(()=>{
        if (!current(view) || view.review) return;
        if (client) renderOptions(view);
        else renderProductOptions(view);
      });
    });
    on(dialog,'change',event=>{if(current(view)&&!view.busy&&event.target.dataset.field) setField(view,event.target);});
    on(dialog,'click',event=>{
      const target = event.target.closest('[data-action]');
      if (!target || !current(view)) return;
      const {action,id,client,product} = target.dataset;
      if (action === 'close') return void close(view);
      if (view.busy || !view.draft) return;
      if (action === 'primary') return void proceed(view);
      if (action === 'back') {view.review=false;render(view);focusView(view);return;}
      if (action === 'new') return void restart(view);
      if (action === 'layout') {view.layout=id;render(view);get(view,'[data-id="'+id+'"]')?.focus();return;}
      if (action === 'more-clients') {view.clientPage+=resultPage;renderOptions(view);return;}
      if (action === 'more-products') {view.productPage+=resultPage;renderProductOptions(view);return;}
      const row = view.draft.rows.find(entry => entry.clientId === (client || id));
      if (action === 'add-client') {
        if (row || !view.clientById.has(id) || view.draft.rows.length >= clientLimit) return;
        view.draft.rows.push({clientId:id,payment:'',items:[],discount:null});
        if (!view.activeClient) view.activeClient=id;
        edited(view,true);
        get(view,'[data-field="client-query"]')?.focus({preventScroll:true});
      } else if (action === 'remove-client' && row && !locked(row)) {
        if (row.items.length && !window.confirm('Remover este cliente e seus itens do rascunho?')) return;
        view.draft.rows = view.draft.rows.filter(entry=>entry!==row);
        edited(view,true);
        get(view,'[data-client-picker] > summary')?.focus({preventScroll:true});
      } else if (action === 'focus-client' && row) {
        view.layout = 'client'; view.activeClient = row.clientId; render(view);
        get(view,'[data-allocation-start]')?.focus();
      } else if (action === 'pick-product') {
        if (!view.productByKey.has(id)) return;
        if (!view.draft.rows.length) {
          showStatus(view,'Inclua pelo menos um cliente antes de adicionar produtos.');
          return;
        }
        if (view.layout === 'product') view.activeProduct=id;
        else {
          const selected=view.draft.rows.find(entry=>entry.clientId===view.activeClient);
          if (!selected || locked(selected)) {
            showStatus(view,'Selecione um cliente com venda em edição.');
            return;
          }
          changeQuantity(view,selected,id,(selected.items.find(item=>item.key===id)?.quantity || 0)+1);
        }
        render(view);
        get(view,'[data-allocation-start]')?.focus();
      } else if ((action === 'plus' || action === 'minus') && row) {
        const previous=row.items.find(item=>item.key===product)?.quantity || 0;
        if (changeQuantity(view,row,product,Math.max(0,previous+(action==='plus'?1:-1))))
          updateQtyControl(target,row.items.find(item=>item.key===product)?.quantity || 0);
      }
    });
    const check=()=>{if(!current(view)) dismiss(view);};
    for (const event of ['hashchange','firebase-session-cleared','business-context-changed',
      'veconi-space-context-changed','veconi-spaces-ready','veconi-space-context-local-ready'])
      on(window,event,check);
    on(window,'beforeunload',event=>{
      if (current(view) && (view.changed !== view.saved || view.busy)) {
        event.preventDefault(); event.returnValue='';
      }
    });
  }
  function focusView(view) {
    get(view,'[data-batch-scroll]').scrollTop=0;
    get(view,'[data-batch-heading]').focus({preventScroll:true});
  }
  function dismiss(view) {
    cancelAnimationFrame(view.searchFrame);
    view.lifetime.abort();
    if (view.dialog.open) view.dialog.close();
    view.dialog.remove();
    if (active===view) active=null;
    if (view.origin?.isConnected && view.scope===scope()) view.origin.focus({preventScroll:true});
  }
  async function close(view) {
    if (!current(view) || view.busy) return;
    if (view.draft && !await save(view)) return;
    if (current(view)) dismiss(view);
  }
  async function proceed(view) {
    if (!view.review) {
      if (!await save(view) || !current(view)) return;
      view.openReview = new Set(view.draft.rows.length ? [view.draft.rows[0].clientId] : []);
      view.review=true; render(view);focusView(view);return;
    }
    const proof = view.proof;
    view.busy=true;
    preview(view);
    showStatus(view,'Registrando cada venda e conferindo a gravação.');
    try {
      if (!await save(view) || !current(view)) return;
      const result = await window.BatchSales.commit(view.draft,{proof,onProgress:draft=>{
        if (!current(view)) return;
        view.draft=draft;render(view);
        showStatus(view,'Registrando cada venda e conferindo a gravação.');
      }});
      if (current(view)) {
        view.draft=result;
        view.message='';
      }
    } catch (error) {
      if (current(view)) view.message=errorMessage(error,'Confira o estado de cada venda antes de tentar novamente.');
    } finally {
      view.busy=false;
      if (current(view)) render(view);
    }
  }
  async function restart(view) {
    if (view.draft.rows.some(row=>!locked(row)&&row.items.length) &&
      !window.confirm('Abrir outro lote? Os itens ainda não registrados deste rascunho serão descartados.')) return;
    view.busy=true;
    preview(view);
    try {
      if (!await save(view) || !current(view)) return;
      const draft=await window.BatchSales.newDraft();
      if (current(view)) {
        view.draft=draft;view.review=false;view.message='';view.activeClient='';view.activeProduct='';
        view.clientPicker=true;view.productPicker=false;view.clientQuery='';view.productQuery='';view.group='';
        view.clientPage=resultPage;view.productPage=resultPage;
        get(view,'[data-batch-content]').replaceChildren();
      }
    } catch (error) {
      if (current(view)) view.message=errorMessage(error,'Confira as vendas deste lote antes de iniciar outro.');
    } finally {
      view.busy=false;
      if (current(view)) {render(view);focusView(view);}
    }
  }
  async function open() {
    if (active && !current(active)) dismiss(active);
    if (active) {get(active,'[data-batch-heading]').focus({preventScroll:true});return true;}
    const root=document.querySelector('#modal');
    if (!root || root.childElementCount || !window.BatchSales) return false;
    const dialog=document.createElement('dialog');
    if (typeof dialog.showModal !== 'function') {
      toast('Atualize o navegador para abrir Venda em lote.');
      return false;
    }
    dialog.className='batch-sales-dialog';
    dialog.setAttribute('aria-labelledby','batch-sale-title');
    dialog.innerHTML='<header class="batch-header"><div><h2 id="batch-sale-title" data-batch-heading tabindex="-1">Venda em lote</h2>' +
      '<p>O lote registra uma venda para cada cliente.</p></div><button type="button" data-action="close" class="batch-icon" aria-label="Fechar venda em lote">×</button></header>' +
      '<div data-batch-scroll class="batch-scroll"><nav class="batch-tabs" data-batch-tabs aria-label="Modo de distribuição" hidden>' +
      '<button type="button" data-action="layout" data-id="product">Por produto</button><button type="button" data-action="layout" data-id="client">Por cliente</button></nav>' +
      '<div data-batch-content><p role="status">Carregando o rascunho…</p></div></div>' +
      '<footer class="batch-footer"><p data-batch-status role="status" aria-live="polite"></p>' +
      '<div class="batch-footer-inner"><div><small data-batch-total-label>Total previsto do lote</small><strong data-batch-total>—</strong><small data-batch-count></small></div>' +
      '<div class="batch-footer-actions"><button type="button" data-action="back" hidden>Voltar</button><button type="button" data-action="new" hidden>Novo lote</button>' +
      '<button type="button" class="batch-primary" data-action="primary" disabled>Revisar lote</button></div></div></footer>';
    const view=active={
      dialog, origin:document.activeElement, scope:scope(), layout:'product', review:false, busy:false, clientPicker:true,
      productPicker:false, clientQuery:'', productQuery:'', group:'', clientPage:resultPage, productPage:resultPage,
      activeClient:'', activeProduct:'', openReview:new Set(), saved:0, changed:0, searchFrame:0, lifetime:new AbortController(),
    };
    root.append(dialog);
    dialog.showModal();
    wire(view);
    focusView(view);
    try {
      const {draft,catalog}=await window.BatchSales.open();
      if (!current(view)) return false;
      view.draft=draft;view.catalog=catalog;
      view.clientById=new Map(catalog.clients.map(client=>[client.id,client]));
      view.productByKey=new Map(catalog.products.map(product=>[product.key,product]));
      view.clientSearch=catalog.clients.map(item=>{
        const groups=item.groups||[item.group].filter(Boolean);
        return {item,groups,text:norm([item.name,...groups,item.phone,item.search].filter(Boolean).join(' '))};
      });
      view.productSearch=catalog.products.map(item=>({item,text:norm([item.name,item.variantName,item.category,item.code,item.barcode,item.search].filter(Boolean).join(' '))}));
      view.groups=[...new Set(view.clientSearch.flatMap(entry=>entry.groups))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
      view.activeProduct=draft.rows.find(row=>row.items.length)?.items[0].key || '';
      view.review=draft.rows.some(locked);
      render(view);
      return true;
    } catch (error) {
      if (current(view)) {
        get(view,'[data-batch-content]').textContent=errorMessage(error,'Não foi possível abrir o rascunho neste Espaço.');
        showStatus(view,'Feche e tente novamente.',true);
      }
      return false;
    }
  }

  return Object.freeze({open});
})();
