(function(){
  'use strict';
  const O=window.OnlineOrderModel,esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  // Abre em "A atender": os pedidos que ainda pedem ação vêm antes dos números.
  let selectedSpace='',filter='active',query='',busy=false,feedbackMessage='',updatedAt=Date.now();
  const bid=()=>window.BusinessContext?.getCurrentBusinessId?.()||window.FirebaseSession?.businessId||window.FirebaseSession?.profile?.businessId||DB.getBusinessId?.();
  const spaces=()=>window.SpaceContext?.salesSpaces?.()||[];
  const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
  const terminalStatuses=['entregue','cancelado','expirado'];
  const ongoingStatuses=['confirmado','preparando','separando','deslocamento'];
  const activeStatuses=['recebido',...ongoingStatuses];
  const isPointsOrder=order=>order.kind==='points_redemption';
  const pointsLabel=value=>Number.isSafeInteger(value)&&value>0
    ? `${value.toLocaleString('pt-BR')} ${value===1?'ponto':'pontos'}` : 'A conferir';
  const modeOf=order=>order.serviceModeType==='delivery'?'delivery':'pickup';
  const stageLabel=order=>O.stageLabel?O.stageLabel(order.orderStatus,modeOf(order)):(O.labels[order.orderStatus]||order.orderStatus);
  const orderStatusLabel=order=>isPointsOrder(order)
    ? (order.refundStatus==='completed'?'Resgate estornado':{recebido:'Aguardando confirmação',entregue:'Resgate confirmado',cancelado:'Cancelado',expirado:'Expirado'}[order.orderStatus] || 'A conferir')
    : stageLabel(order);
  // Cor do estado: novo (marca), em andamento (informação), pronto (positivo), concluído (neutro), encerrado (negativo).
  const tone=o=>o.orderStatus==='recebido'?'new':o.orderStatus==='separando'?'ready':ongoingStatuses.includes(o.orderStatus)?'progress':o.orderStatus==='entregue'?'done':'neg';
  const dateLabel=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'Data não informada':d.toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});};
  const ago=value=>{const d=new Date(value),m=Math.floor((Date.now()-d.getTime())/60000);if(Number.isNaN(m))return'';if(m<1)return'agora';if(m<60)return`há ${m} min`;if(m<360)return`há ${Math.floor(m/60)} h`;return dateLabel(value);};
  const completedToday=o=>{const at=o.deliveredAt||o.completedAt||[...(o.statusHistory||[])].reverse().find(e=>e.status==='entregue')?.at,d=new Date(at),today=new Date();return o.orderStatus==='entregue'&&!Number.isNaN(d.getTime())&&d.toDateString()===today.toDateString();};
  const canCancel=()=>window.TeamAccess?.has?.('sales.cancel')===true;
  const offline=()=>typeof navigator!=='undefined'&&navigator.onLine===false;
  const PAYMENTS={pix:'Pix',dinheiro:'Dinheiro',cartao:'Cartão',cartão:'Cartão',credito:'Cartão de crédito',debito:'Cartão de débito',fiado:'Fiado'};
  const paymentName=value=>{const raw=String(value||'').trim();return PAYMENTS[raw.toLocaleLowerCase('pt-BR')]||raw;};
  // Pagamento separado do atendimento: o que o cliente escolheu e se já foi recebido.
  const paymentLabel=o=>o.paymentStatus==='pago'?`${paymentName(o.paymentMethod||o.paymentPreference)||'Pagamento'} · recebido`:o.paymentStatus==='fiado'?'Fiado no cliente':`${paymentName(o.paymentPreference)||'Pagamento'} · a receber`;
  const reservationInfo=o=>o.expiryEligibility==='review_required'?'<p class="online-v2-recovery vo-note" data-tone="warn">Reserva preservada: verifique o pagamento ou a conclusão pendente antes de liberar estoque.</p>':o.orderStatus==='expirado'?`<p class="online-v2-recovery vo-note" data-tone="neg">Reserva liberada automaticamente após 30 minutos sem confirmação. Motivo: prazo de reserva encerrado. ${o.expiredAt?esc(new Date(o.expiredAt).toLocaleString('pt-BR')):''}</p>`:o.orderStatus==='recebido'&&o.reservationExpiresAt?`<p class="vo-note">${icon('timer')}Estoque reservado até ${esc(new Date(o.reservationExpiresAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}))}. Confirme antes desse horário.</p>`:'';
  const all=()=> ((DB.readForView?.()||DB.carregar()).catalogOrders||[]).filter(o=>!o.deletedAt&&(!o.businessId||o.businessId===bid())&&window.Visitas.canReadOrder(o));
  const scopedOrders=()=>all().filter(o=>O.isV2(o)&&o.spaceId===selectedSpace);
  const matches=o=>filter==='all'||filter==='active'&&activeStatuses.includes(o.orderStatus)||filter==='points'&&isPointsOrder(o)||filter==='ongoing'&&ongoingStatuses.includes(o.orderStatus)||filter==='today'&&completedToday(o)||filter==='closed'&&['cancelado','expirado'].includes(o.orderStatus)||o.orderStatus===filter;
  // Em "A atender", os novos vêm primeiro; depois, a ordem das etapas. Nos demais filtros, os mais recentes.
  const rank=o=>filter==='active'?activeStatuses.indexOf(o.orderStatus):0;
  const list=()=>scopedOrders().filter(o=>matches(o)&&`${o.customerName||''} ${o.customerPhone||''} ${o.publicOrderNumber||''}`.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR'))).sort((a,b)=>rank(a)-rank(b)||String(b.createdAt).localeCompare(String(a.createdAt)));
  async function call(name,data){if(!navigator.onLine)throw Error('Conecte-se à internet para atualizar pedidos.');const businessId=data.businessId||bid(),result=await window.FirebaseCallable(name,{...data,businessId,workspaceGeneration:window.WorkspaceRuntime?.capture?.().workspaceGeneration??DB.getWorkspaceGeneration?.()??0});if(businessId!==bid())throw Error('A empresa ativa mudou.');return result.data;}
  const save=o=>window.SyncFirebase.applyOnlineOrderResult(o);
  const finalize=window.OnlineOrderFinalization.create({call,save,actorUid:()=>window.FirebaseSession?.user?.uid,readSale:(...args)=>window.SyncFirebase.readOnlineOrderSale(...args),refreshStock:o=>window.SyncFirebase.refreshOnlineOrderStock(o),confirmCustomer:(id,o)=>window.SyncFirebase.prepareSaleCustomer(id,{spaceId:o.spaceId}),confirmBalance:async id=>{await window.SyncFirebase.prepareCustomerForSale(id);},prepareSale:()=>window.OperationalReadPolicy?.prepareSale?.(),registerSale:d=>window.Vendas.registrar(d)});
  const seen=id=>window.OnlineOrderAlerts?.markSeen?.(id);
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
  // Próxima ação do card. Etapas simples mudam direto; concluir pede o recebimento, na janela de detalhes.
  function primaryAction(o){
    const terminal=terminalStatuses.includes(o.orderStatus);
    if(isPointsOrder(o))return terminal?null:{kind:'detail',label:o.orderStatus==='recebido'?'Revisar resgate':'Ver resgate',icon:'arrow-right'};
    if(o.finalizationStatus==='pending')return {kind:'finalize',label:'Retomar conclusão',icon:'rotate-cw'};
    if(terminal)return null;
    const steps=O.next(o.orderStatus,modeOf(o)),step=steps.find(s=>s!=='entregue');
    if(step)return {kind:'status',status:step,label:O.actionLabel?.(step)||O.labels[step],icon:step==='confirmado'?'check':step==='preparando'?'cooking-pot':step==='separando'?'package-check':'truck'};
    return steps.includes('entregue')?{kind:'finalize',label:'Concluir atendimento',icon:'circle-check'}:null;
  }
  function card(o){
    const count=(o.items||[]).reduce((n,i)=>n+Number(i.quantity||0),0),terminal=terminalStatuses.includes(o.orderStatus),points=isPointsOrder(o),pending=!points&&o.finalizationStatus==='pending';
    const number=o.publicOrderNumber||o.id,next=primaryAction(o),unseen=!terminal&&window.OnlineOrderAlerts?.isUnseen?.(o)===true;
    const cancellable=!terminal&&!pending&&(points?window.OnlineLoyaltyAdmin?.canCancelOrder?.()===true:canCancel());
    const space=spaces().length>1?` · ${esc(o.spaceName||spaces().find(s=>s.id===o.spaceId)?.name||o.spaceId)}`:'';
    return `<article class="vo-card online-v2-order" data-status="${esc(o.orderStatus)}" data-tone="${tone(o)}"${unseen?' data-unseen':''}>
      <header class="vo-card-head"><span class="vo-pill online-v2-status"><span aria-hidden="true"></span>${esc(orderStatusLabel(o))}</span>${unseen?'<span class="vo-unseen">Não visto</span>':''}<time datetime="${esc(o.createdAt||'')}" title="${esc(dateLabel(o.createdAt))}">${esc(ago(o.createdAt))}</time></header>
      <div class="vo-card-main"><div><h3 class="vo-customer">${esc(o.customerName||'Cliente não informado')}</h3><small class="vo-card-id">${points?'Resgate em pontos':'Pedido'} ${esc(number)}${space}</small></div><strong class="vo-total">${points?pointsLabel(o.pointsTotal):money(o.total)}</strong></div>
      <p class="vo-facts"><span>${icon(modeOf(o)==='delivery'?'truck':'shopping-bag')}${esc(o.serviceModeLabel||(modeOf(o)==='delivery'?'Entrega':'Retirada'))}</span>${points?'':`<span>${icon('wallet')}${esc(paymentLabel(o))}</span>`}<span>${icon('package')}${count} ${count===1?'item':'itens'}</span></p>
      ${orderItemsPreview(o)}${points?'':reservationInfo(o)}${pending?'<p class="online-v2-recovery vo-note" data-tone="warn">Conclusão em andamento. Retome a mesma operação, sem registrar outra venda.</p>':''}
      <footer class="vo-actions">${next?`<button type="button" class="btn btn-primary vo-primary" data-card-action="${next.kind}" data-id="${esc(o.id)}"${next.status?` data-next="${esc(next.status)}"`:''} aria-label="${esc(next.label)} ${esc(number)}">${icon(next.icon)}${esc(next.label)}</button>`:''}${cancellable?`<button type="button" class="btn btn-light vo-cancel" data-card-action="cancel" data-id="${esc(o.id)}" aria-label="Cancelar pedido ${esc(number)}">Cancelar</button>`:''}<button type="button" class="vo-link" data-order="${esc(o.id)}" aria-label="Detalhes do pedido ${esc(number)}">Detalhes${icon('chevron-right')}</button></footer>
    </article>`;
  }
  const CHIPS=[['active','A atender'],['recebido','Novos'],['ongoing','Em andamento'],['today','Concluídos hoje'],['closed','Cancelados'],['points','Resgates'],['all','Todos']];
  function summary(){
    const orders=scopedOrders(),count=id=>orders.filter(o=>id==='all'||id==='active'&&activeStatuses.includes(o.orderStatus)||id==='points'&&isPointsOrder(o)||id==='ongoing'&&ongoingStatuses.includes(o.orderStatus)||id==='today'&&completedToday(o)||id==='closed'&&['cancelado','expirado'].includes(o.orderStatus)||o.orderStatus===id).length;
    const chips=CHIPS.filter(([id])=>id!=='points'||filter==='points'||orders.some(isPointsOrder));
    return `<div class="vo-chips online-v2-summary" role="group" aria-label="Filtrar pedidos">${chips.map(([id,label])=>`<button type="button" class="vo-chip" data-orders-filter="${id}" aria-pressed="${filter===id}">${label}<b>${count(id)}</b></button>`).join('')}</div>`;
  }
  function empty(){const searching=query||filter!=='active'&&filter!=='all';return `<div class="vo-empty online-v2-empty">${icon(searching?'search-x':'inbox')}<h3>${searching?'Nenhum pedido encontrado':filter==='active'?'Nenhum pedido para atender agora':'Tudo pronto para receber pedidos'}</h3><p>${searching?'Tente outro termo ou escolha outro filtro.':'Quando um cliente comprar na loja, o pedido aparece aqui sozinho e o app avisa você.'}</p>${searching?'<button type="button" class="vo-link" data-orders-clear>Ver pedidos a atender</button>':''}</div>`;}
  const liveText=()=>offline()?'Sem internet. Os pedidos novos aparecem quando a conexão voltar.':`Atualiza sozinho · ${new Date(updatedAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}`;
  function render(){
    if(!spaces().some(s=>s.id===selectedSpace))selectedSpace=spaces().find(s=>s.id===window.SpaceContext?.salesId?.())?.id||spaces()[0]?.id||'';
    const current=spaces().find(s=>s.id===selectedSpace),rows=list();
    return `<section id="online-orders-v2" class="store-v2 vo"><header class="vo-head"><div class="vo-title"><h1>Pedidos online</h1><p class="vo-live" data-orders-live${offline()?' data-offline':''}><span aria-hidden="true"></span>${esc(liveText())}</p></div>
      <div class="vo-head-tools">${spaces().length>1?`<label class="vo-space">${icon('store')}<span class="vo-sr">Espaço</span><select id="orders-space">${spaces().map(s=>`<option value="${esc(s.id)}" ${s.id===selectedSpace?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:`<span class="vo-space">${icon('store')}<span>${esc(current?.name||'Selecione um espaço')}</span></span>`}<button type="button" class="vo-icon-btn" data-orders-refresh aria-label="Atualizar pedidos agora" title="Atualizar agora">${icon('refresh-cw')}</button></div></header>
      <div class="vo-tools"><label class="vo-search online-v2-search"><span class="vo-sr">Buscar pedido</span>${icon('search')}<input type="search" id="orders-search" placeholder="Buscar por pedido, cliente ou telefone" value="${esc(query)}" autocomplete="off"></label>${summary()}</div>
      <p role="status" id="orders-feedback">${esc(feedbackMessage)}</p>
      <div class="vo-list online-v2-grid">${rows.map(card).join('')||empty()}</div>
      ${all().some(o=>!O.isV2(o))?`<aside class="vo-history online-v2-history"><span class="online-v2-history-icon">${icon('archive')}</span><div><h3>Histórico da loja anterior</h3><p>Somente consulta. Estes pedidos não alteram estoque ou vendas.</p></div><button type="button" class="btn btn-light" data-orders-history>${icon('history')}Ver histórico</button></aside>`:''}</section>`;
  }
  function redraw(){const root=document.querySelector('#online-orders-v2');if(root){const focus=document.activeElement?.id;root.outerHTML=render();bind();if(focus)document.getElementById(focus)?.focus?.();}}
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
  // Etapas do atendimento: novo → confirmado → em preparação → pronto → (saiu para entrega) → concluído.
  function stepper(o){
    if(o.orderStatus==='cancelado')return '<p class="vo-note" data-tone="neg">Pedido cancelado. A reserva de estoque foi liberada e nenhuma venda foi registrada.</p>';
    if(o.orderStatus==='expirado')return '<p class="vo-note" data-tone="neg">Pedido expirado: não foi confirmado a tempo e a reserva foi liberada.</p>';
    if(!O.stages)return '';
    const steps=O.stages(modeOf(o)),at=steps.indexOf(o.orderStatus);
    return `<ol class="vo-steps" aria-label="Etapas do atendimento">${steps.map((s,i)=>`<li data-state="${i<at||o.orderStatus==='entregue'?'done':i===at?'current':'todo'}"${i===at?' aria-current="step"':''}><span aria-hidden="true"></span>${esc(O.stageLabel(s,modeOf(o)))}</li>`).join('')}</ol>`;
  }
  function detail(id,opts={}){
    const o=scopedOrders().find(o=>o.id===id)||list().find(o=>o.id===id);if(!o)return;seen(o.id);const modal=document.querySelector('#modal');
    if(isPointsOrder(o)){pointsDetail(o,modal);if(opts.arm==='cancel')modal.querySelector('[data-points-action="cancel"]')?.click?.();return;}
    const terminal=terminalStatuses.includes(o.orderStatus),pending=o.finalizationStatus==='pending',mode=modeOf(o),steps=O.next(o.orderStatus,mode);
    const concluding=!terminal&&(pending||steps.includes('entregue')),phone=String(o.customerPhone||'').replace(/\D/g,''),wa=phone.length>=10&&phone.length<=13?`https://wa.me/${phone.length<=11?'55'+phone:phone}`:'';
    const statusButtons=terminal?'':pending?'<button class="btn btn-primary" data-finalize-order>Retomar conclusão</button>':steps.map(s=>`<button class="btn ${s==='entregue'||!steps.includes('entregue')?'btn-primary':'btn-light'}" ${s==='entregue'?'data-finalize-order':`data-order-status="${s}"`}>${s==='entregue'?'Concluir e registrar venda':esc(O.actionLabel?.(s)||O.labels[s])}</button>`).join('');
    modal.innerHTML=`<div class="modal-bg"><section class="modal-box mobile-modal online-v2-detail vo-detail" data-tone="${tone(o)}" role="dialog" aria-modal="true" aria-labelledby="order-title"><header class="modal-head"><div><h3 id="order-title">Pedido ${esc(o.publicOrderNumber||o.id)}</h3><small><span class="vo-pill"><span aria-hidden="true"></span>${esc(stageLabel(o))}</span> ${esc(dateLabel(o.createdAt))} · ${esc(o.spaceName||o.spaceId)}</small></div><button class="icon-btn" data-close-order aria-label="Fechar">×</button></header>
      <div class="modal-body">${stepper(o)}
        <section class="vo-block"><h4>Cliente</h4><p class="vo-strong">${esc(o.customerName||'Cliente não informado')}</p><p>${esc(o.customerPhone||'Telefone não informado')}${wa?` · <a class="vo-link" href="${esc(wa)}" target="_blank" rel="noopener">Conversar no WhatsApp</a>`:''}</p></section>
        <section class="vo-block"><h4>${mode==='delivery'?'Entrega':'Retirada'}</h4><p>${esc(o.serviceModeLabel||(mode==='delivery'?'Entrega':'Retirada'))}${o.customerLocation?` · ${esc(o.customerLocation)}`:mode==='delivery'?' · Endereço não informado':''}</p></section>
        <section class="vo-block"><h4>Itens</h4><ul class="vo-items">${(o.items||[]).map(i=>`<li><span>${esc(i.quantity)}× ${esc(i.name)}</span><b>${money(i.subtotal)}</b></li>`).join('')}</ul><p class="vo-sum"><span>Total</span><strong>${money(o.total)}</strong></p></section>
        ${o.note?`<section class="vo-block"><h4>Observação do cliente</h4><p>${esc(o.note)}</p></section>`:''}
        <section class="vo-block"><h4>Pagamento</h4><p>Preferência do cliente: <b>${esc(paymentName(o.paymentPreference)||'Não informada')}</b></p><p>Situação: <b>${o.paymentStatus==='pago'?'Recebido':o.paymentStatus==='fiado'?'Fiado no cliente':'Ainda não recebido'}</b></p></section>
        ${concluding?`<section class="vo-block vo-finalize" data-finalize-section><h4>Concluir atendimento</h4><p>Informe como o pagamento foi recebido. A venda é registrada uma única vez, com baixa no estoque reservado.</p><div class="store-fields"><label>Recebimento<select id="order-method" ${pending?'disabled':''}>${[['dinheiro','Dinheiro recebido'],['pix','Pix recebido manualmente'],['cartao','Cartão recebido manualmente'],['fiado','Fiado no cliente selecionado']].map(([v,t])=>`<option value="${v}" ${o.paymentMethod===v?'selected':''}>${t}</option>`).join('')}</select></label><label>Cliente (obrigatório para fiado)<select id="order-client" ${pending?'disabled':''}><option value="">Venda avulsa</option>${(DB.readForView?.()||DB.carregar()).clientes.filter(c=>c.ativo!==false&&!c.deleted).map(c=>`<option value="${esc(c.id)}" ${c.id===o.clientId?'selected':''}>${esc(c.nome)}</option>`).join('')}</select></label></div></section>`:''}
        ${reservationInfo(o)}
        <details class="vo-history-log"><summary>Histórico de mudanças</summary><ol>${(o.statusHistory||[]).map(e=>`<li>${esc(O.stageLabel?O.stageLabel(e.status,mode):O.labels[e.status]||e.status)} · ${esc(new Date(e.at).toLocaleString('pt-BR'))}</li>`).join('')}</ol></details></div>
      <footer class="modal-foot">${!terminal&&!pending&&canCancel()?'<button class="btn btn-light danger" data-order-status="cancelado">Cancelar pedido</button>':''}${statusButtons}</footer></section></div>`;
    const close=()=>{modal.innerHTML='';};
    modal.querySelector('[data-close-order]').onclick=close;
    modal.querySelectorAll('[data-order-status]').forEach(b=>b.onclick=()=>{if(b.dataset.orderStatus==='cancelado'&&b.dataset.confirmCancel!=='true'){b.dataset.confirmCancel='true';b.textContent='Confirmar cancelamento e liberar reserva';const warning=document.createElement('p');warning.setAttribute('role','alert');warning.className='vo-confirm-warning';warning.textContent='Confirme para cancelar este pedido. Nenhuma venda será criada; a reserva será liberada.';b.before(warning);b.focus?.();return;}work(async()=>{const r=await call('changeOnlineOrderStatus',{id:o.id,revision:o.revision,status:b.dataset.orderStatus});save(r.order);await window.SyncFirebase.refreshOnlineOrderStock(r.order);modal.innerHTML='';feedback(r.order.orderStatus==='cancelado'?`Pedido ${o.publicOrderNumber||''} cancelado. A reserva foi liberada.`:`Pedido ${o.publicOrderNumber||''}: ${stageLabel(r.order)}.`);});});
    modal.querySelector('[data-finalize-order]')?.addEventListener('click',()=>{const method=modal.querySelector('#order-method')?.value||o.paymentMethod,clientId=modal.querySelector('#order-client')?.value||o.clientId||null;work(async()=>{await finalize(o,{saleStatus:method==='fiado'?'fiado':'pago',paymentMethod:method,clientId});modal.innerHTML='';Utils.toast('Pedido concluído e venda confirmada.');});});
    modal.querySelector('[data-close-order]').focus();modal.onkeydown=e=>{if(e.key==='Escape'&&!busy)close();};
    if(opts.arm==='cancel'){const b=modal.querySelector('[data-order-status="cancelado"]');b?.onclick?.();b?.scrollIntoView?.({block:'nearest'});}
    if(opts.focus==='finalize'){const s=modal.querySelector('[data-finalize-section]');s?.scrollIntoView?.({block:'center'});modal.querySelector('#order-method:not([disabled])')?.focus?.();}
  }
  function bind(){
    const root=document.querySelector('#online-orders-v2');if(!root)return;
    const space=root.querySelector('#orders-space');if(space)space.onchange=e=>{selectedSpace=e.target.value;redraw();document.querySelector('#orders-space')?.focus?.();};
    root.querySelector('#orders-search').oninput=e=>{query=e.target.value;const grid=root.querySelector('.online-v2-grid');grid.innerHTML=list().map(card).join('')||empty();window.lucide?.createIcons?.();};
    root.onclick=e=>{const button=e.target.closest('button');if(!button||busy)return;
      if(button.dataset.ordersFilter){filter=button.dataset.ordersFilter;redraw();document.querySelector(`[data-orders-filter="${filter}"]`)?.focus?.();return;}
      if(button.hasAttribute('data-orders-clear')){filter='active';query='';redraw();document.querySelector('#orders-search')?.focus?.();return;}
      if(button.dataset.cardAction){const o=scopedOrders().find(x=>x.id===button.dataset.id);if(!o)return;seen(o.id);const action=button.dataset.cardAction;
        if(action==='status')work(async()=>{const r=await call('changeOnlineOrderStatus',{id:o.id,revision:o.revision,status:button.dataset.next});save(r.order);await window.SyncFirebase.refreshOnlineOrderStock(r.order);feedback(`Pedido ${o.publicOrderNumber||''}: ${stageLabel(r.order)}.`);});
        else detail(o.id,action==='cancel'?{arm:'cancel'}:action==='finalize'?{focus:'finalize'}:{});return;}
      if(button.dataset.order)detail(button.dataset.order);
      if(button.hasAttribute('data-orders-history'))history();
      if(button.hasAttribute('data-orders-refresh'))work(async()=>{await window.SyncFirebase.pullCloudCollections({names:['catalogOrders','products'],force:true});updatedAt=Date.now();feedback('Pedidos atualizados.');});};
    window.lucide?.createIcons?.();
  }
  function history(visitId){
    const orders=all().filter(o=>!O.isV2(o)&&(!visitId||o.visitId===visitId)).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const modal=document.querySelector('#modal');if(!modal)return;
    modal.innerHTML='<div class="modal-bg"><section class="modal-box mobile-modal online-v2-detail" role="dialog" aria-modal="true" aria-labelledby="history-title"><header class="modal-head"><div><h3 id="history-title">Histórico da loja anterior</h3><small>Somente consulta · atendimento desativado</small></div><button class="icon-btn" data-close-history aria-label="Fechar">×</button></header><div class="modal-body"><p>Os registros originais foram preservados. Não podem alterar estoque, clientes ou vendas.</p>'+orders.map(o=>'<article class="store-panel"><h3>'+esc(o.customerName||'Cliente')+' · #'+esc(o.publicOrderNumber||o.id)+'</h3><p>'+esc(o.customerPhone||'')+' · '+(o.spaceId?esc(o.spaceName||o.spaceId):'Sem espaço definido')+'</p><p>Status original: '+esc(O.labels[o.orderStatus]||o.orderStatus||'Não informado')+' · '+esc(new Date(o.createdAt).toLocaleString('pt-BR'))+'</p><ul>'+(o.items||[]).map(i=>'<li>'+Number(i.quantity||0)+'× '+esc(i.name)+' · '+money(i.subtotal)+'</li>').join('')+'</ul>'+(o.note?'<p>'+esc(o.note)+'</p>':'')+'<p>Total <strong>'+money(o.total)+'</strong></p></article>').join('')+'</div><footer class="modal-foot"><button class="btn btn-light" data-close-history>Fechar histórico</button></footer></section></div>';
    modal.querySelectorAll('[data-close-history]').forEach(b=>b.onclick=()=>modal.innerHTML='');
    modal.querySelector('[data-close-history]').focus();
    modal.onkeydown=e=>{if(e.key==='Escape')modal.innerHTML='';};
  }
  // Abre um pedido a partir do aviso de pedido novo (troca para o Espaço do pedido e um filtro que o mostre).
  function openOrder(id){const o=all().find(x=>x.id===id&&O.isV2(x));if(!o)return false;selectedSpace=o.spaceId;query='';if(!matches(o))filter=activeStatuses.includes(o.orderStatus)?'active':'all';redraw();detail(id);return true;}
  window.OnlineOrdersUI={render,bind,history};
  window.OnlineOrdersUI.openOrder=openOrder;
  addEventListener('cloud-data-updated',e=>{if(e.detail?.collection==='catalogOrders'){updatedAt=Date.now();if(!busy)redraw();}});
  addEventListener('online',()=>{if(!busy)redraw();});addEventListener('offline',()=>{if(!busy)redraw();});
})();
