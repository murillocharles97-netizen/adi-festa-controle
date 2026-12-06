(function(){
  'use strict';
  const O=window.OnlineOrderModel,esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  let selectedSpace='',filter='all',query='',busy=false,feedbackMessage='';
  const bid=()=>window.BusinessContext?.getCurrentBusinessId?.()||window.FirebaseSession?.businessId||window.FirebaseSession?.profile?.businessId||DB.getBusinessId?.();
  const spaces=()=>window.SpaceContext?.salesSpaces?.()||[];
  const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
  const terminalStatuses=['entregue','cancelado','expirado'];
  const ongoingStatuses=['confirmado','preparando','separando','deslocamento'];
  const isPointsOrder=order=>order.kind==='points_redemption';
  const pointsLabel=value=>Number.isSafeInteger(value)&&value>0
    ? `${value.toLocaleString('pt-BR')} ${value===1?'ponto':'pontos'}` : 'A conferir';
  const orderStatusLabel=order=>isPointsOrder(order)
    ? (order.refundStatus==='completed'?'Resgate estornado':{recebido:'Aguardando confirmação',entregue:'Resgate confirmado',cancelado:'Cancelado',expirado:'Expirado'}[order.orderStatus] || 'A conferir')
    : (O.labels[order.orderStatus]||order.orderStatus);
  const dateLabel=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'Data não informada':d.toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});};
  const completedToday=o=>{const at=o.deliveredAt||o.completedAt||[...(o.statusHistory||[])].reverse().find(e=>e.status==='entregue')?.at,d=new Date(at),today=new Date();return o.orderStatus==='entregue'&&!Number.isNaN(d.getTime())&&d.toDateString()===today.toDateString();};
  const canCancel=()=>window.TeamAccess?.has?.('sales.cancel')===true;
  const reservationInfo=o=>o.expiryEligibility==='review_required'?'<p class="online-v2-recovery">Reserva preservada: verifique o pagamento ou a conclusão pendente antes de liberar estoque.</p>':o.orderStatus==='expirado'?`<p class="online-v2-recovery">Reserva liberada automaticamente após 30 minutos sem confirmação. Motivo: prazo de reserva encerrado. ${o.expiredAt?esc(new Date(o.expiredAt).toLocaleString('pt-BR')):''}</p>`:o.orderStatus==='recebido'&&o.reservationExpiresAt?`<p>Reserva aguardando confirmação até ${esc(new Date(o.reservationExpiresAt).toLocaleTimeString('pt-BR'))}.</p>`:'';
  const all=()=> ((DB.readForView?.()||DB.carregar()).catalogOrders||[]).filter(o=>!o.deletedAt&&(!o.businessId||o.businessId===bid())&&window.Visitas.canReadOrder(o));
  const scopedOrders=()=>all().filter(o=>O.isV2(o)&&o.spaceId===selectedSpace);
  const list=()=>scopedOrders().filter(o=>(filter==='all'||filter==='points'&&isPointsOrder(o)||filter==='ongoing'&&ongoingStatuses.includes(o.orderStatus)||filter==='today'&&completedToday(o)||o.orderStatus===filter)&&`${o.customerName||''} ${o.customerPhone||''} ${o.publicOrderNumber||''}`.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR'))).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  async function call(name,data){if(!navigator.onLine)throw Error('Conecte-se à internet para atualizar pedidos.');const businessId=data.businessId||bid(),result=await window.FirebaseCallable(name,{...data,businessId,workspaceGeneration:window.WorkspaceRuntime?.capture?.().workspaceGeneration??DB.getWorkspaceGeneration?.()??0});if(businessId!==bid())throw Error('A empresa ativa mudou.');return result.data;}
  const save=o=>window.SyncFirebase.applyOnlineOrderResult(o);
  const finalize=window.OnlineOrderFinalization.create({call,save,actorUid:()=>window.FirebaseSession?.user?.uid,readSale:(...args)=>window.SyncFirebase.readOnlineOrderSale(...args),refreshStock:o=>window.SyncFirebase.refreshOnlineOrderStock(o),confirmCustomer:(id,o)=>window.SyncFirebase.prepareSaleCustomer(id,{spaceId:o.spaceId}),confirmBalance:async id=>{await window.SyncFirebase.prepareCustomerForSale(id);},prepareSale:()=>window.OperationalReadPolicy?.prepareSale?.(),registerSale:d=>window.Vendas.registrar(d)});
  function orderItemsPreview(order) {
    const items = order.items || [];
    if (!items.length) return '';
    const preview = items.slice(0,2).map(item => {
      const name = item.productNameSnapshot || item.name;
      const variant = item.variantNameSnapshot;
      return `<li><b>${esc(item.quantity)}×</b> ${esc(name)}${variant ? ' · '+esc(variant) : ''}</li>`;
    }).join('');
    return `<ul class="vv-order-items" aria-label="Itens do pedido">${preview}${items.length>2?`<li>+ ${items.length-2} outros itens</li>`:''}</ul>`;
  }
  function card(o){const count=(o.items||[]).reduce((n,i)=>n+Number(i.quantity||0),0),terminal=terminalStatuses.includes(o.orderStatus),points=isPointsOrder(o),pending=!points&&o.finalizationStatus==='pending';return `<article class="store-panel online-v2-order" data-status="${esc(o.orderStatus)}"><header><div><small class="online-v2-origin">${points?'Resgate em pontos':'Loja Online'} · ${esc(o.spaceName||spaces().find(s=>s.id===o.spaceId)?.name||o.spaceId)}</small><h3 class="online-v2-number">${esc(o.publicOrderNumber||o.id)}</h3></div><span class="store-badge online-v2-status"><span aria-hidden="true"></span>${esc(orderStatusLabel(o))}</span></header><h3 class="online-v2-customer">${esc(o.customerName||'Cliente não informado')}</h3><div class="online-v2-meta">${points?'':`<span>${icon('phone')}${esc(o.customerPhone||'Telefone não informado')}</span>`}<span>${icon(o.serviceModeType==='delivery'?'truck':'shopping-bag')}${esc(o.serviceModeLabel||(o.serviceModeType==='delivery'?'Entrega':'Retirada'))}</span></div>${orderItemsPreview(o)}<div class="online-v2-totals"><span>${icon('package')}${count} ${count===1?'item':'itens'}</span><strong>${points?pointsLabel(o.pointsTotal):money(o.total)}</strong></div>${points?'':reservationInfo(o)}${pending?'<p class="online-v2-recovery">Conclusão em andamento. Retome a mesma operação, sem registrar outra venda.</p>':''}<footer class="online-v2-card-footer"><time datetime="${esc(o.createdAt||'')}">${dateLabel(o.createdAt)}</time><button type="button" class="btn ${terminal?'btn-light':'btn-primary'}" data-order="${esc(o.id)}" aria-label="${pending?'Retomar conclusão':terminal?'Ver detalhes':points?'Revisar resgate':'Atender pedido'} ${esc(o.publicOrderNumber||o.id)}">${icon(terminal?'eye':pending?'rotate-cw':'arrow-right')}${pending?'Retomar conclusão':terminal?'Ver detalhes':points?'Revisar resgate':'Atender pedido'}</button></footer></article>`;}
  function summary(){const orders=scopedOrders(),metrics=[['recebido','Novos','clipboard-list',orders.filter(o=>o.orderStatus==='recebido').length],['ongoing','Em andamento','cooking-pot',orders.filter(o=>ongoingStatuses.includes(o.orderStatus)).length],['today','Concluídos hoje','circle-check',orders.filter(completedToday).length],['cancelado','Cancelados','circle-x',orders.filter(o=>o.orderStatus==='cancelado').length]];return `<div class="online-v2-summary" aria-label="Resumo dos pedidos deste espaço">${metrics.map(([id,label,name,n])=>`<button type="button" class="online-v2-summary-card" data-orders-filter="${id}" aria-pressed="${filter===id}"><span class="online-v2-summary-icon">${icon(name)}</span><b>${n}</b><span>${label}</span></button>`).join('')}</div>`;}
  function empty(){return `<div class="store-panel online-v2-empty">${icon('shopping-bag')}<h3>${query||filter!=='all'?'Nenhum pedido encontrado':'Tudo pronto para receber pedidos'}</h3><p>${query||filter!=='all'?'Tente outro termo ou limpe os filtros para ver os pedidos deste espaço.':'Os pedidos desta loja aparecerão aqui, separados por espaço.'}</p></div>`;}
  function render(){if(!spaces().some(s=>s.id===selectedSpace))selectedSpace=spaces().find(s=>s.id===window.SpaceContext?.salesId?.())?.id||spaces()[0]?.id||'';return `<section id="online-orders-v2" class="store-v2"><header class="store-heading online-v2-heading"><div><h1>Pedidos online</h1></div><span class="online-v2-space-label">${icon('store')}${esc(spaces().find(s=>s.id===selectedSpace)?.name||'Selecione um espaço')}</span></header>${summary()}<div class="store-panel online-v2-filters"><div class="store-fields"><label>Espaço<select id="orders-space">${spaces().map(s=>`<option value="${esc(s.id)}" ${s.id===selectedSpace?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label><label>Status<select id="orders-status"><option value="all">Todos os status</option>${[['ongoing','Em andamento'],['today','Concluídos hoje'],['points','Resgates em pontos'],...Object.entries(O.labels)].map(([id,label])=>`<option value="${id}" ${filter===id?'selected':''}>${label}</option>`).join('')}</select></label><label class="online-v2-search">Buscar pedido<span>${icon('search')}<input type="search" id="orders-search" placeholder="Pedido, cliente ou telefone" value="${esc(query)}" autocomplete="off"></span></label></div><div class="online-v2-filter-actions"><button type="button" class="btn btn-light" data-orders-refresh>${icon('refresh-cw')}Atualizar pedidos</button><button type="button" class="online-v2-clear" data-orders-clear ${!query&&filter==='all'?'hidden':''}>Limpar filtros</button></div></div><p role="status" id="orders-feedback">${esc(feedbackMessage)}</p><div class="online-v2-list-heading"><h2>Pedidos <span id="orders-result-count" aria-live="polite">(${list().length})</span></h2><span>${icon('arrow-down-wide-narrow')}Mais recentes</span></div><div class="online-v2-grid">${list().map(card).join('')||empty()}</div>${all().some(o=>!O.isV2(o))?`<aside class="store-panel online-v2-history"><span class="online-v2-history-icon">${icon('archive')}</span><div><h3>Histórico da loja anterior</h3><p>Somente consulta. Estes pedidos não alteram estoque ou vendas.</p></div><button type="button" class="btn btn-light" data-orders-history>${icon('history')}Ver histórico</button></aside>`:''}</section>`;}
  function redraw(){const root=document.querySelector('#online-orders-v2');if(root){root.outerHTML=render();bind();}}
  function feedback(message){feedbackMessage=message;const el=document.querySelector('#orders-feedback');if(el)el.textContent=message;}
  async function work(action){if(busy)return;busy=true;document.querySelectorAll('#modal button,#online-orders-v2 button').forEach(b=>b.disabled=true);try{await action();}catch(e){Utils.toast(e.message||'Não foi possível atualizar o pedido.',true);feedback(e.message);const modal=document.querySelector('#modal');if(modal)modal.innerHTML='';}finally{busy=false;redraw();document.querySelectorAll('#modal button').forEach(b=>b.disabled=false);}}
  function pointsDetail(o,modal){
    const admin=window.OnlineLoyaltyAdmin, trigger=document.activeElement;
    const review=o.expiryEligibility==='review_required';
    const released=o.orderStatus==='recebido'&&o.reservationStatus==='released';
    const elapsed=o.orderStatus==='recebido'&&o.reservationExpiresAt&&Date.parse(o.reservationExpiresAt)<=Date.now();
    const pending=!review&&o.orderStatus==='recebido'&&Number.isSafeInteger(o.revision)&&o.revision>0;
    const canRefund=()=>admin?.canCancelOrder()&&(window.BusinessContext?.get?.()?.role==='owner'||window.TeamAccess?.has?.('inventory.adjust')===true);
    const refundable=o.orderStatus==='entregue'&&o.refundEligibility==='full_return'&&canRefund();
    const knownCost=Number.isSafeInteger(o.pointsTotal)&&o.pointsTotal>0;
    const items=(o.items||[]).map(item=>`<li>${esc(item.quantity)}× ${esc(item.name||item.productNameSnapshot||'Produto')}${Number.isSafeInteger(item.unitPoints)&&item.unitPoints>0? ` · ${pointsLabel(item.unitPoints)} por unidade`:''}</li>`).join('');
    modal.innerHTML=`<div class="modal-bg"><section class="modal-box mobile-modal online-v2-detail" data-points-order-detail role="dialog" aria-modal="true" aria-labelledby="order-title">
      <header class="modal-head"><div><h3 id="order-title">${esc(o.publicOrderNumber||o.id)} · Resgate em pontos</h3><small>${esc(o.spaceName||spaces().find(space=>space.id===o.spaceId)?.name||'Espaço')}</small></div><button type="button" class="icon-btn" data-close-order aria-label="Fechar">×</button></header>
      <div class="modal-body"><h3>${esc(o.customerName||'Cliente identificado')}</h3><p>${esc(o.serviceModeLabel||'Retirada')}</p><ul>${items}</ul><p><strong>${pointsLabel(o.pointsTotal)}</strong> · ${orderStatusLabel(o)}</p>
      ${review?'<p class="online-v2-recovery">Reserva preservada. Este pedido precisa de conferência.</p>':released||elapsed?'<p class="online-v2-recovery">O prazo da reserva terminou. O pedido continua aguardando confirmação. Estoque, pontos e preço serão conferidos novamente.</p>':pending&&o.reservationExpiresAt?`<p>Reserva até ${dateLabel(o.reservationExpiresAt)}.</p>`:''}
      ${pending&&admin?.canManageOrder() ? '<p>Ao confirmar, a Loja registra o resgate, debita os pontos e dá baixa no estoque.</p>':''}
      ${refundable?'<details><summary>Estorno integral</summary><p>Confira todos os produtos listados neste pedido. Devoluções parciais, itens sem condição de revenda e pontos vencidos precisam de revisão.</p><label><input type="checkbox" data-refund-reusable> Todos os itens foram devolvidos e podem voltar ao estoque</label><label>Motivo do estorno <textarea data-refund-reason maxlength="200" rows="2"></textarea></label><button type="button" class="btn btn-light" data-points-action="refundPreview">Revisar estorno</button></details>':''}
      <p class="muted" role="status" data-points-order-feedback></p></div>
      <footer class="modal-foot">${pending&&admin?.canManageOrder()&&knownCost?'<button type="button" class="btn btn-primary" data-points-action="confirm">Confirmar resgate</button>':''}${pending&&admin?.canCancelOrder()?'<button type="button" class="btn btn-light danger" data-points-action="cancel">Cancelar solicitação</button>':''}<button type="button" class="btn btn-light" data-points-reload hidden>Consultar pedido novamente</button></footer>
    </section></div>`;
    const dialog=modal.querySelector('[data-points-order-detail]'),status=dialog.querySelector('[data-points-order-feedback]');
    const actions=[...dialog.querySelectorAll('[data-points-action]')], reload=dialog.querySelector('[data-points-reload]');
    let refundVersion=null;
    const close=()=>{modal.innerHTML='';trigger?.focus();};
    const stay=()=>dialog.isConnected;
    const allow=action=>action.startsWith('refund')?canRefund():action==='cancel'?admin.canCancelOrder():admin.canManageOrder();
    dialog.querySelector('[data-close-order]').onclick=close;
    dialog.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();close();}});
    dialog.querySelector('[data-close-order]').focus();
    actions.forEach(button=>button.onclick=async()=>{
      if(busy||!allow(button.dataset.pointsAction))return;
      const action=button.dataset.pointsAction;
      if(action==='cancel'&&!button.hasAttribute('data-confirm-cancel')){
        button.setAttribute('data-confirm-cancel','');
        button.textContent='Confirmar cancelamento';
        status.textContent='Confirme para encerrar esta solicitação.';
        return;
      }
      const refundData=action.startsWith('refund')?{allItemsReturnedReusable:dialog.querySelector('[data-refund-reusable]')?.checked===true}:{};
      if(action.startsWith('refund')&&!refundData.allItemsReturnedReusable){status.textContent='Confirme a devolução de todos os itens para continuar.';return;}
      if(action==='refund'){
        refundData.previewVersion=refundVersion;
        refundData.reason=dialog.querySelector('[data-refund-reason]').value.trim();
        if(!refundVersion||!refundData.reason){status.textContent='Informe o motivo do estorno.';return;}
      }
      busy=true;
      actions.forEach(button=>button.disabled=true);
      status.textContent='Aguardando confirmação da loja…';
      try{
        const origin=admin.capture();
        if(o.businessId!==origin.businessId||o.workspaceGeneration!==origin.workspaceGeneration||o.spaceId!==selectedSpace||!window.Visitas.canReadOrder(o))
          throw Error('O acesso ao pedido mudou. Consulte novamente.');
        const data=await admin.call(origin,'manageOnlinePointsOrder',{id:o.id,revision:o.revision,action,...refundData});
        const updated=data?.order;
        if(updated?.id!==o.id||updated.businessId!==origin.businessId||updated.workspaceGeneration!==origin.workspaceGeneration||
          updated.spaceId!==o.spaceId||!isPointsOrder(updated)||!Number.isSafeInteger(updated.revision)||updated.revision<o.revision)
          throw Error('A loja não confirmou o estado do pedido.');
        if(!allow(action)||!window.Visitas.canReadOrder(updated))throw Error('O acesso ao pedido mudou. Consulte novamente.');
        if(action==='refundPreview'){
          if(!stay())return;
          if(!/^[a-f0-9]{64}$/.test(data.previewVersion||'')||data.pointsTotal!==o.pointsTotal||data.order.orderStatus!=='entregue'||
             data.itemCount!==(o.items||[]).reduce((sum,item)=>sum+Number(item.quantity),0))throw Error('A loja não confirmou a prévia do estorno.');
          refundVersion=data.previewVersion;
          button.dataset.pointsAction='refund';
          button.textContent='Confirmar estorno integral';
          actions.forEach(actionButton=>actionButton.disabled=false);
          status.textContent=pointsLabel(data.pointsTotal)+' serão devolvidos. '+data.itemCount+' unidade(s) voltarão ao estoque.';
          button.focus();
          return;
        }
        if(action==='refund'&&updated.refundStatus!=='completed')throw Error('A loja ainda não confirmou o estorno.');
        const latest=data.review?{...updated,expiryEligibility:'review_required'}:updated;
        const reservationExpired=data.reservationExpired===true&&latest.orderStatus==='recebido'&&latest.reservationStatus==='released';
        if(!terminalStatuses.includes(latest.orderStatus)&&!data.review&&!reservationExpired)throw Error('A loja não confirmou o estado do pedido.');
        save(latest);
        if(reservationExpired){
          if(stay()){
            pointsDetail(latest,modal);
            modal.querySelector('[data-points-order-feedback]').textContent='Reserva liberada. Revise o pedido e confirme a ação novamente.';
          }
          return;
        }
        if(stay()){
          close();
          feedback(latest.refundStatus==='completed'?'Estorno integral confirmado.':data.review?'O pedido precisa de conferência.':latest.orderStatus==='cancelado'?'Solicitação cancelada.':latest.orderStatus==='expirado'?'A solicitação expirou.':'Resgate confirmado.');
        }
        if(latest.orderStatus==='entregue'||latest.refundStatus==='completed')window.SyncFirebase.refreshOnlineOrderStock?.(latest)?.catch(()=>{});
      }catch(error){
        if(!stay())return;
        status.textContent=`${error?.message||'Não foi possível confirmar.'} Consulte o pedido antes de tentar novamente.`;
        reload.hidden=false;
      }finally{
        busy=false;
        if(!stay())redraw();
      }
    });
    reload.onclick=async()=>{
      if(busy)return;
      busy=true;
      reload.disabled=true;
      status.textContent='Consultando pedido…';
      try{
        const origin=admin.capture();
        if(!navigator.onLine)throw Error('Conecte-se à internet para consultar.');
        await window.SyncFirebase.pullCloudCollections({names:['catalogOrders'],force:true});
        admin.assertCurrent(origin);
        const latest=scopedOrders().find(item=>item.id===o.id&&item.kind===o.kind);
        if(stay()){
          if(!latest)throw Error('O pedido não está mais nesta lista. Atualize a tela.');
          pointsDetail(latest,modal);
        }
        redraw();
      }catch(error){
        if(stay())status.textContent=error?.message||'Não foi possível consultar o pedido.';
      }finally{
        busy=false;
        if(stay())reload.disabled=false;
      }
    };
  }
  function detail(id){const o=list().find(o=>o.id===id);if(!o)return;const modal=document.querySelector('#modal');if(isPointsOrder(o))return pointsDetail(o,modal);const terminal=['entregue','cancelado','expirado'].includes(o.orderStatus),pending=o.finalizationStatus==='pending';modal.innerHTML=`<div class="modal-bg"><section class="modal-box mobile-modal online-v2-detail" role="dialog" aria-modal="true" aria-labelledby="order-title"><header class="modal-head"><div><h3 id="order-title">${esc(o.publicOrderNumber)} · ${O.labels[o.orderStatus]}</h3><small>Loja Online · ${esc(o.spaceName||o.spaceId)}</small></div><button class="icon-btn" data-close-order aria-label="Fechar">×</button></header><div class="modal-body"><h3>${esc(o.customerName)}</h3><p>${esc(o.customerPhone)}</p><p><b>${esc(o.serviceModeLabel)}</b>${o.customerLocation?` · ${esc(o.customerLocation)}`:''}</p><ul>${o.items.map(i=>`<li>${i.quantity}× ${esc(i.name)} <b>${money(i.subtotal)}</b></li>`).join('')}</ul>${o.note?`<p><b>Observação</b><br>${esc(o.note)}</p>`:''}<p>Total <strong>${money(o.total)}</strong></p><p>Preferência: ${esc(o.paymentPreference)} · ${o.paymentStatus==='pago'?'Recebido':o.paymentStatus==='fiado'?'Fiado':'Ainda não recebido'}</p>${!terminal&&(pending||O.next(o.orderStatus,o.serviceModeType).includes('entregue'))?`<section class="store-fields"><label>Recebimento<select id="order-method" ${pending?'disabled':''}>${[['dinheiro','Dinheiro recebido'],['pix','Pix recebido manualmente'],['cartao','Cartão recebido manualmente'],['fiado','Fiado no cliente selecionado']].map(([v,t])=>`<option value="${v}" ${o.paymentMethod===v?'selected':''}>${t}</option>`).join('')}</select></label><label>Cliente (obrigatório para fiado)<select id="order-client" ${pending?'disabled':''}><option value="">Venda avulsa</option>${(DB.readForView?.()||DB.carregar()).clientes.filter(c=>c.ativo!==false&&!c.deleted).map(c=>`<option value="${esc(c.id)}" ${c.id===o.clientId?'selected':''}>${esc(c.nome)}</option>`).join('')}</select></label></section><p>Confirme o recebimento antes de concluir. A venda será registrada uma única vez.</p>`:''}${reservationInfo(o)}<h4>Histórico de mudanças</h4><ol>${o.statusHistory.map(e=>`<li>${O.labels[e.status]||esc(e.status)} · ${new Date(e.at).toLocaleString('pt-BR')}</li>`).join('')}</ol></div><footer class="modal-foot">${!terminal?(pending?'<button class="btn btn-primary" data-finalize-order>Retomar conclusão</button>':O.next(o.orderStatus,o.serviceModeType).map(s=>`<button class="btn ${s==='entregue'?'btn-primary':'btn-light'}" ${s==='entregue'?'data-finalize-order':`data-order-status="${s}"`}>${s==='entregue'?'Concluir e registrar venda':O.labels[s]}</button>`).join('')):''}${!terminal&&!pending&&canCancel()?'<button class="btn btn-light danger" data-order-status="cancelado">Cancelar pedido e liberar reserva</button>':''}</footer></section></div>`;modal.querySelector('[data-close-order]').onclick=()=>modal.innerHTML='';modal.querySelectorAll('[data-order-status]').forEach(b=>b.onclick=()=>{if(b.dataset.orderStatus==='cancelado'&&b.dataset.confirmCancel!=='true'){b.dataset.confirmCancel='true';b.textContent='Confirmar cancelamento e liberar reserva';const warning=document.createElement('p');warning.setAttribute('role','alert');warning.textContent='Confirme para cancelar este pedido. Nenhuma venda será criada; a reserva será liberada.';b.before(warning);return;}work(async()=>{const r=await call('changeOnlineOrderStatus',{id:o.id,revision:o.revision,status:b.dataset.orderStatus});save(r.order);await window.SyncFirebase.refreshOnlineOrderStock(r.order);modal.innerHTML='';});});modal.querySelector('[data-finalize-order]')?.addEventListener('click',()=>{const method=modal.querySelector('#order-method')?.value||o.paymentMethod,clientId=modal.querySelector('#order-client')?.value||o.clientId||null;work(async()=>{await finalize(o,{saleStatus:method==='fiado'?'fiado':'pago',paymentMethod:method,clientId});modal.innerHTML='';Utils.toast('Pedido concluído e venda confirmada.');});});modal.querySelector('[data-close-order]').focus();modal.onkeydown=e=>{if(e.key==='Escape'&&!busy)modal.innerHTML='';};}
  function bind(){const root=document.querySelector('#online-orders-v2');if(!root)return;root.querySelector('#orders-space').onchange=e=>{selectedSpace=e.target.value;redraw();document.querySelector('#orders-space')?.focus?.();};root.querySelector('#orders-status').onchange=e=>{filter=e.target.value;redraw();document.querySelector('#orders-status')?.focus?.();};root.querySelector('#orders-search').oninput=e=>{query=e.target.value;const grid=root.querySelector('.online-v2-grid');const rows=list();grid.innerHTML=rows.map(card).join('')||empty();const counter=root.querySelector('#orders-result-count'),clear=root.querySelector('[data-orders-clear]');if(counter)counter.textContent=`(${rows.length})`;if(clear)clear.hidden=!query&&filter==='all';window.lucide?.createIcons?.();};root.onclick=e=>{const button=e.target.closest('button');if(!button||busy)return;if(button.dataset.ordersFilter){filter=filter===button.dataset.ordersFilter?'all':button.dataset.ordersFilter;redraw();document.querySelector(`[data-orders-filter="${button.dataset.ordersFilter}"]`)?.focus?.();}if(button.hasAttribute('data-orders-clear')){filter='all';query='';redraw();document.querySelector('#orders-search')?.focus?.();}if(button.dataset.order)detail(button.dataset.order);if(button.hasAttribute('data-orders-history'))history();if(button.hasAttribute('data-orders-refresh'))work(async()=>{await window.SyncFirebase.pullCloudCollections({names:['catalogOrders','products'],force:true});feedback('Pedidos atualizados.');});};window.lucide?.createIcons?.();}
  function history(visitId){
    const orders=all().filter(o=>!O.isV2(o)&&(!visitId||o.visitId===visitId)).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const modal=document.querySelector('#modal');if(!modal)return;
    modal.innerHTML='<div class="modal-bg"><section class="modal-box mobile-modal online-v2-detail" role="dialog" aria-modal="true" aria-labelledby="history-title"><header class="modal-head"><div><h3 id="history-title">Histórico da loja anterior</h3><small>Somente consulta · atendimento desativado</small></div><button class="icon-btn" data-close-history aria-label="Fechar">×</button></header><div class="modal-body"><p>Os registros originais foram preservados. Não podem alterar estoque, clientes ou vendas.</p>'+orders.map(o=>'<article class="store-panel"><h3>'+esc(o.customerName||'Cliente')+' · #'+esc(o.publicOrderNumber||o.id)+'</h3><p>'+esc(o.customerPhone||'')+' · '+(o.spaceId?esc(o.spaceName||o.spaceId):'Sem espaço definido')+'</p><p>Status original: '+esc(O.labels[o.orderStatus]||o.orderStatus||'Não informado')+' · '+esc(new Date(o.createdAt).toLocaleString('pt-BR'))+'</p><ul>'+(o.items||[]).map(i=>'<li>'+Number(i.quantity||0)+'× '+esc(i.name)+' · '+money(i.subtotal)+'</li>').join('')+'</ul>'+(o.note?'<p>'+esc(o.note)+'</p>':'')+'<p>Total <strong>'+money(o.total)+'</strong></p></article>').join('')+'</div><footer class="modal-foot"><button class="btn btn-light" data-close-history>Fechar histórico</button></footer></section></div>';
    modal.querySelectorAll('[data-close-history]').forEach(b=>b.onclick=()=>modal.innerHTML='');
    modal.querySelector('[data-close-history]').focus();
    modal.onkeydown=e=>{if(e.key==='Escape')modal.innerHTML='';};
  }
  window.OnlineOrdersUI={render,bind,history};
  addEventListener('cloud-data-updated',e=>{if(e.detail?.collection==='catalogOrders'&&!busy)redraw();});
})();
