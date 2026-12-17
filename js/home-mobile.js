(function(){
  'use strict';
  const mq=matchMedia('(max-width: 767px)');
  const $=(selector,root=document)=>root.querySelector(selector);
  const icon=name=>`<i data-lucide="${name}"></i>`;
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const esc=value=>String(value??'').replace(/[&<>'"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
  const dayKey=value=>{const date=value instanceof Date?value:new Date(value);return Number.isNaN(date.getTime())?'':`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`};
  const startOfDay=value=>{const date=new Date(value);date.setHours(0,0,0,0);return date};
  const INVALID_SALE_STATUSES=new Set(['cancelado','cancelada','cancelled','canceled','desfeito','desfeita','venda_desfeita','estornado','estornada','refunded']);
  const normalizedStatus=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const isValidSale=sale=>sale&&sale.ativo!==false&&sale.active!==false&&sale.desfeita!==true&&!sale.deletedAt&&!INVALID_SALE_STATUSES.has(normalizedStatus(sale.status||sale.saleStatus||sale.tipo));
  const saleValue=sale=>Number(sale.valorFinal??sale.valorTotal??0);
  // Lucro vem do cálculo único (PerformanceModel), igual ao do computador, do Fechamento e do Financeiro.
  const commercial=sales=>window.PerformanceModel?.commercial?.(sales,{cached:true})||{count:sales.length,costCents:null,profitCents:null,margin:null};
  const inReais=cents=>cents===null?null:cents/100;
  const saleDebt=sale=>sale?.installmentPlan?window.InstallmentPlan.rows(sale).filter(r=>r.dueDate<=window.InstallmentPlan.today()).reduce((n,r)=>n+r.remainingCents,0)/100:normalizedStatus(sale?.status)!=='fiado'||sale?.creditSettled===true?0:Math.max(0,Number(sale.creditRemainingAmount??sale.creditOriginalAmount??sale.valorFinal??sale.valorTotal??0));
  const percentage=(today,yesterday)=>yesterday>0?(today-yesterday)/yesterday*100:null;
  let renewalCache={scope:null,value:null,updatedAt:0,promise:null};
  const renewalScope=()=>window.SpaceContext?.viewScope?.()??null;
  const RENEWAL_CACHE_MS=120000;
  function model(){
    if((window.PerformanceAccess?.restricted() || window.TeamAccess?.requiresDailyDashboard?.())){const s=window.PerformanceAccess?.state?.() || {ready:false};return{restricted:true,ready:s.ready,daily:s.ready?s.value:null};}
    const source=DB.carregar(),db=window.SpaceContext?.contextualData?.(source,'home')||source,selectionId=db.spaceSelectionId||window.SpaceContext?.ALL_SPACES||'all_spaces',isAllSpaces=selectionId===(window.SpaceContext?.ALL_SPACES||'all_spaces'),now=new Date(),todayKey=dayKey(now),yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
    const sales=(db.vendas||[]).filter(isValidSale),today=sales.filter(sale=>dayKey(sale.data||sale.createdAt)===todayKey),yesterdaySales=sales.filter(sale=>dayKey(sale.data||sale.createdAt)===dayKey(yesterday));
    const adjustment=key=>window.ExchangeEconomics?.total?.(db,{key,dayKey})||0,exchangeAdjustment=adjustment(todayKey),exchangeCount=(window.ExchangeEconomics?.forData?.(db)||[]).filter(row=>dayKey(row.createdAt)===todayKey).length;
    const exchangeProjectionPending=Boolean(window.ExchangeEconomics)&&window.ExchangeEconomics.state?.().ready!==true,
      inReview=Boolean(exchangeCount||exchangeProjectionPending),result=commercial(today),costNotice=window.PerformanceModel?.costNotice?.(result)||'',
      profitReview=exchangeProjectionPending?'Custos e lucro em revisão — ajustes de troca não confirmados':exchangeCount?'Custos da troca em revisão':costNotice||'Custos em revisão',
      sold=today.reduce((sum,sale)=>sum+saleValue(sale),0)+exchangeAdjustment,cost=inReview?null:inReais(result.costCents),profit=inReview?null:inReais(result.profitCents);
    const soldYesterday=yesterdaySales.reduce((sum,sale)=>sum+saleValue(sale),0)+adjustment(dayKey(yesterday)),previousHasExchange=(window.ExchangeEconomics?.forData?.(db)||[]).some(row=>dayKey(row.createdAt)===dayKey(yesterday)),profitYesterday=exchangeProjectionPending||previousHasExchange?null:inReais(commercial(yesterdaySales).profitCents);
    const items=today.reduce((sum,sale)=>sum+(sale.itens||[]).reduce((subtotal,item)=>subtotal+Number(item.quantidade??item.quantity??0),0),0);
    const customers=new Set(today.map(sale=>sale.clienteId||sale.clientId).filter(Boolean)).size;
    const scopedClients=(db.clientes||[]).filter(client=>client.ativo!==false&&client.active!==false&&!client.deletedAt),newCustomers=scopedClients.filter(client=>dayKey(client.criadoEm||client.createdAt)===todayKey).length;
    const receivable=isAllSpaces||!selectionId?null:window.Clientes?.spaceReceivable?.(selectionId)||null,scopedDebtByClient=isAllSpaces||receivable?null:sales.reduce((map,sale)=>{const id=sale.clienteId||sale.clientId,amount=saleDebt(sale);if(id&&amount)map.set(String(id),(map.get(String(id))||0)+amount);return map},new Map()),debtors=receivable?[]:scopedClients.filter(client=>isAllSpaces?(window.Clientes?.financialStatus?.(client).saldo??Number(client.saldo))<0:(scopedDebtByClient?.get(String(client.id))||0)>0),debt=receivable?receivable.dueCents/100:isAllSpaces?debtors.reduce((sum,client)=>sum+(window.Clientes?.financialStatus?.(client).debt??Math.abs(Number(client.saldo))),0):[...(scopedDebtByClient?.values()||[])].reduce((sum,value)=>sum+value,0);
    const products=(db.produtos||[]).filter(product=>product.ativo!==false),out=products.filter(product=>getProductStockStatus(product)==='esgotado'),low=products.filter(product=>getProductStockStatus(product)==='baixo');
    const localRenewals=window.CustomerSubscriptions?.view?.metrics?.(now.toISOString())||{dueToday:0,due7:0,forecastValue:0},
      renewals=renewalCache.scope===renewalScope()&&renewalCache.value||localRenewals;
    const pendingOrders=(db.catalogOrders||[]).filter(order=>window.OnlineOrderModel?.isV2(order)&&!order.deletedAt&&['recebido','pendente','novo'].includes(String(order.orderStatus||order.status||'').toLowerCase()));
    const goal=Number(window.SpaceContext?.goalFor?.(db.config||{},selectionId)??db.config?.dashboard?.dailySalesGoal??db.config?.dailySalesGoal??0),goalPercent=goal>0?sold/goal*100:0;
    const week=[];for(let offset=6;offset>=0;offset--){const date=new Date(now);date.setDate(date.getDate()-offset);const key=dayKey(date);week.push({date,key,label:date.toLocaleDateString('pt-BR',{weekday:'short'}).replace('.',''),value:sales.filter(sale=>dayKey(sale.data||sale.createdAt)===key).reduce((sum,sale)=>sum+saleValue(sale),0)+adjustment(key),today:offset===0})}
    return{db,now,sales,today,sold,cost,profit,profitReview,costNotice,exchangeProjectionPending,exchangeAdjustment,exchangeCount,margin:profit===null?null:result.margin,soldYesterday,profitYesterday,items,customers,newCustomers,debtors,receivable,debt,clients:scopedClients,products,out,low,renewals,pendingOrders,goal,goalPercent,week,selectionId,isAllSpaces,unassignedLegacySales:Number(db.unassignedLegacySales||0)};
  }
  function comparison(value,previous){const pct=percentage(value,previous);if(pct===null)return'<small>Sem comparação com ontem</small>';const up=pct>=0;return`<small class="${up?'positive':'negative'}">${icon(up?'trending-up':'trending-down')} ${up?'+':''}${pct.toFixed(0)}% vs. ontem</small>`}
  function goalCard(data){
    if(!data.goal)return`<button class="home-goal-card empty-goal" type="button" data-home-goal>${icon('target')}<span><b>${data.isAllSpaces?'Defina sua meta geral':'Defina a meta deste espaço'}</b><small>${data.isAllSpaces?'Ela é independente das metas por espaço.':'Somente as vendas deste espaço entram no progresso.'}</small></span><em>Configurar ${icon('chevron-right')}</em></button>`;
    const visual=Math.min(100,Math.max(0,data.goalPercent)),reached=data.goalPercent>=100;
    return`<section class="home-goal-card ${reached?'reached':''}"><header><span>${icon('target')} ${data.isAllSpaces?'Meta geral do dia':'Meta deste espaço'}</span><strong>${data.goalPercent.toFixed(0)}%</strong></header><div class="goal-values"><strong>${money(data.sold)}</strong><span>/ ${money(data.goal)}</span></div><div class="goal-progress" aria-label="${data.goalPercent.toFixed(0)}% da meta"><span style="--goal:${visual}%"></span></div><div class="goal-footer"><p>${reached?`${icon('circle-check')} Meta atingida!`:`${icon('trending-up')} Faltam ${money(Math.max(0,data.goal-data.sold))} para bater a meta.`}</p><button type="button" data-home-goal>${reached?'Detalhes':'Editar'} ${icon('chevron-right')}</button></div></section>`
  }
  function chart(data){
    const width=640,height=150,padX=25,padTop=25,base=112,max=Math.max(...data.week.map(point=>point.value),1),min=Math.min(...data.week.map(point=>point.value),0),y=value=>base-(value-min)/(max-min)*(base-padTop),step=(width-padX*2)/6;
    const points=data.week.map((point,index)=>({x:padX+step*index,y:y(point.value),...point}));
    const line=points.map((point,index)=>`${index?'L':'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' '),area=`${line} L ${points.at(-1).x} ${y(0)} L ${points[0].x} ${y(0)} Z`;
    return`<section class="home-chart"><header><h3>Vendas dos últimos 7 dias</h3></header><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Vendas dos últimos sete dias"><defs><linearGradient id="home-chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#31d0ad" stop-opacity=".32"/><stop offset="1" stop-color="#31d0ad" stop-opacity=".03"/></linearGradient></defs><path class="area" d="${area}"/><path class="line" d="${line}"/>${points.map(point=>`<g class="${point.today?'today':''}"><circle cx="${point.x}" cy="${point.y}" r="6"/><text class="value" x="${point.x}" y="${Math.max(14,point.y-13)}">${point.value?Math.round(point.value):'0'}</text><text class="label" x="${point.x}" y="140">${esc(point.label)}</text></g>`).join('')}</svg></section>`
  }
  function attentionItems(data){
    const list=[];
    const allowed=route=>window.TeamAccess?.canRoute?.(route)!==false;
    if(allowed('produtos')&&data.out.length)list.push({priority:1,icon:'package-x',tone:'danger',title:'Produtos em falta',detail:`${data.out.length} produto${data.out.length===1?'':'s'} para repor`,action:'Ver estoque',target:'products-out'});
    if(allowed('produtos')&&data.low.length)list.push({priority:4,icon:'triangle-alert',tone:'warning',title:'Estoque baixo',detail:`${data.low.length} produto${data.low.length===1?'':'s'} para revisar`,action:'Ver estoque',target:'products-low'});
    if(allowed('clientes')&&(data.renewals.dueToday||data.renewals.due7))list.push({priority:data.renewals.dueToday?2:4,icon:'refresh-cw',tone:data.renewals.dueToday?'danger':'blue',title:'Renovações',detail:`${data.renewals.dueToday?`${data.renewals.dueToday} vence${data.renewals.dueToday===1?'':'m'} hoje`:''}${data.renewals.dueToday&&data.renewals.due7?' · ':''}${data.renewals.due7?`${data.renewals.due7}${data.renewals.limited?'+':''} nos próximos 7 dias`:''}`,meta:`${data.renewals.limited?'Ao menos ':''}${money(data.renewals.forecastValue)} previstos`,action:'Ver renovações',target:'renewals'});
    if(allowed('pedidos')&&data.pendingOrders.length)list.push({priority:3,icon:'clipboard-list',tone:'blue',title:'Pedidos online',detail:`${data.pendingOrders.length} pedido${data.pendingOrders.length===1?'':'s'} aguardando`,action:'Ver pedidos',target:'orders'});
    // Unassigned historical sales are not an operational task. Never point them
    // at the goal editor or change their financial/space attribution here.
    if(allowed('clientes')&&window.TeamAccess?.has?.('customers.receiveDebt')&&(data.receivable?.debtors||data.debtors.length)){const count=data.receivable?.debtors||data.debtors.length;list.push({priority:4,icon:'hand-coins',tone:'danger',title:'Clientes devendo',detail:`${money(data.debt)} em aberto · ${count} cliente${count===1?'':'s'}${data.receivable?.partial?' · há contas a conferir':''}`,action:'Cobrar',target:'clients-debt'});}
    return list.sort((a,b)=>a.priority-b.priority);
  }
  function render(){
    if((window.PerformanceAccess?.restricted() || window.TeamAccess?.requiresDailyDashboard?.()))return window.PerformanceAccess?.render?.() || '<section role="status">Não foi possível carregar os indicadores. Reabra o aplicativo sem limpar os dados.</section>';
    const data=model(),attentionList=attentionItems(data);
    const main=`<div class="home-main-metrics"><article class="sold">${icon('circle-dollar-sign')}<span><small>Vendido hoje</small><strong>${money(data.sold)}</strong>${comparison(data.sold,data.soldYesterday)}</span></article>${window.TeamAccess?.has?.('profit.view')?`<article class="profit">${icon('trending-up')}<span><small>Lucro hoje</small><strong>${data.profit===null?'Em revisão':money(data.profit)}</strong><em>${data.profit===null?esc(data.profitReview):data.margin.toFixed(0)+'% de margem'+(data.costNotice?' · '+esc(data.costNotice):'')}</em></span></article>`:''}</div>`;
    const secondary=`<div class="home-secondary-scroller">${[['shopping-cart',data.today.length,'vendas'],['shopping-bag',data.items,'itens'],['users',data.customers,'clientes']].map(([symbol,value,label])=>`<article><button type="button" data-home-target="day-summary" aria-label="Ver resumo do dia: ${value} ${label}">${icon(symbol)}<strong>${value}</strong><span>${label}</span>${icon('chevron-right')}</button></article>`).join('')}</div>`;
    const attention=`<section class="home-attention"><header><h3>Prioridades de hoje</h3>${attentionList.length?`<span>${attentionList.length}</span>`:''}</header><div>${attentionList.length?attentionList.map(item=>`<button type="button" data-home-target="${item.target}" aria-label="${esc(item.title)}: ${esc(item.detail)}"><i class="${item.tone}">${icon(item.icon)}</i><span><b>${esc(item.title)}</b><small>${esc(item.detail)}</small>${item.meta?`<em>${esc(item.meta)}</em>`:''}</span><strong><span>${esc(item.action)}</span>${icon('chevron-right')}</strong></button>`).join(''):`<p>${icon('circle-check')}<span><b>Tudo em dia por aqui.</b><small>Nenhuma prioridade disponível neste contexto.</small></span></p>`}</div></section>`;
    const quick=`<section class="home-quick-summary"><h3>Resumo rápido</h3><div><button type="button" data-home-target="day-summary">${icon('chart-no-axes-column-increasing')}<span><small>Ticket médio do dia</small><strong>${data.today.length?money(data.sold/data.today.length):'—'}</strong></span>${icon('chevron-right')}</button><button type="button" data-home-target="week-summary">${icon('calendar-days')}<span><small>Últimos 7 dias</small><strong>${money(data.week.reduce((sum,day)=>sum+day.value,0))}</strong></span>${icon('chevron-right')}</button></div></section>`;
    const contextBar=window.SpaceContext?.renderBar?.('home')||'',VF=window.VeconiFluxo,
      latest=data.today.reduce((last,sale)=>{const date=new Date(sale.data||sale.createdAt);return Number.isNaN(date.getTime())||last&&last>=date?last:date},null),
      summary=data.today.length?`${data.today.length} venda${data.today.length===1?'':'s'} hoje${latest?`, a última às ${latest.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}`:''}.`:'Nenhuma venda registrada hoje até agora.';
    // Cabeçalho universal VECONI Fluxo: só apresentação, mesmos dados do modelo.
    const hero=`<header class="vf-hero vf-hero--mobile" data-vf-hero>${VF?.geoArt?.('mobile')||''}<div class="vf-hero-copy"><h2>${esc(VF?.greeting?.()||'Olá')}</h2><p>${esc(summary)}</p></div><div class="vf-hero-context">${contextBar}</div></header>`;
    return`<section class="mobile-home-dashboard vf-home">${hero}${goalCard(data)}${main}${window.ExchangeEconomics?`<p class="home-exchange-note" data-state="${(s=>s.mode==='unavailable'||s.mode==='historical'||!s.ready&&s.error?'warning':s.ready?'ok':'pending')(window.ExchangeEconomics.state())}" role="status">${esc(window.ExchangeEconomics.statusMessage())}${data.exchangeCount?` Ajustes de troca hoje: ${money(data.exchangeAdjustment)}.`:''}</p>`:''}${secondary}${attention}${quick}</section>`
  }
  function goalModal(){
    if(window.SpaceContext?.openGoalEditor)return window.SpaceContext.openGoalEditor();
    const data=model(),root=$('#modal');root.innerHTML=`<div class="modal-bg"><section class="modal-box home-goal-modal"><header class="modal-head"><h3>Meta diária de vendas</h3><button class="icon-btn close" type="button">${icon('x')}</button></header><form><div class="modal-body"><p>Defina um valor padrão para acompanhar seu desempenho todos os dias.</p><div class="field"><label>Meta diária</label><input name="goal" type="number" inputmode="decimal" min="0" step="0.01" value="${data.goal||''}" placeholder="Ex.: 300,00" autofocus></div><small>Use zero para remover a meta.</small></div><footer class="modal-foot"><button class="btn btn-light cancel" type="button">Cancelar</button><button class="btn btn-primary">Salvar meta</button></footer></form></section></div>`;
    root.querySelectorAll('.close,.cancel').forEach(button=>button.onclick=()=>root.innerHTML='');
    root.querySelector('form').onsubmit=event=>{event.preventDefault();const goal=Math.max(0,Number(new FormData(event.currentTarget).get('goal'))||0);DB.alterar(db=>{db.config.dashboard={...(db.config.dashboard||{}),dailySalesGoal:goal,updatedAt:new Date().toISOString(),updatedBy:window.FirebaseSession?.user?.uid||'local'}});root.innerHTML='';refresh();Utils.toast(goal?'Meta diária salva':'Meta diária removida')};
    window.lucide?.createIcons();
  }
  function navigateTarget(target){
    if(target==='day-summary'||target==='week-summary')return summaryModal(target==='week-summary');
    if(target==='goal')return goalModal();
    if(target==='clients-debt'){window.ClientesMobile?.applyFilter('debito','maiorDebito');return Router.ir('clientes')}
    if(target==='renewals')return Router.ir(window.TeamAccess?.canRoute?.('renovacoes')===false?'clientes':'renovacoes');if(target==='clients-renewals'){window.ClientesMobile?.applyRenewalAttention?.();return Router.ir('clientes')}
    if(target==='orders')return Router.ir('pedidos');
    if(target.startsWith('products-')){const filter=target==='products-low'?'baixo':target==='products-out'?'esgotado':model().out.length?'esgotado':'baixo';window.ProdutosMobile?.applyFilter(filter,'menorEstoque');return Router.ir('produtos')}
  }
  function summaryModal(weekly=false){
    if((window.PerformanceAccess?.restricted() || window.TeamAccess?.requiresDailyDashboard?.()))return;
    const data=model(),root=$('#modal'),trigger=document.activeElement,label=window.SpaceContext?.selectionLabel?.('home')||'Espaço selecionado';
    root.innerHTML=`<div class="modal-bg"><section class="modal-box home-summary-modal" role="dialog" aria-modal="true" aria-labelledby="home-summary-title"><header class="modal-head"><div><h3 id="home-summary-title">${weekly?'Últimos 7 dias':'Resumo de hoje'}</h3><small>${esc(label)}</small></div><button class="icon-btn" type="button" data-home-close aria-label="Fechar">${icon('x')}</button></header><div class="modal-body">${weekly?chart(data):`<dl class="home-summary-values"><dt>Vendido hoje</dt><dd>${money(data.sold)}</dd><dt>Vendas</dt><dd>${data.today.length}</dd><dt>Itens vendidos</dt><dd>${data.items}</dd><dt>Clientes identificados</dt><dd>${data.customers}</dd><dt>Ticket médio</dt><dd>${data.today.length?money(data.sold/data.today.length):'Sem vendas hoje'}</dd></dl><p>Resumo das vendas válidas de hoje no espaço selecionado. Vendas canceladas não entram nestes indicadores.</p>`}</div><footer class="modal-foot"><button class="btn btn-primary" type="button" data-home-close>Fechar</button></footer></section></div>`;
    const close=()=>{root.innerHTML='';if(trigger?.isConnected)trigger.focus({preventScroll:true});};root.querySelectorAll('[data-home-close]').forEach(button=>button.onclick=close);
    root.querySelector('.modal-bg').onclick=event=>{if(event.target===event.currentTarget)close()};
    root.querySelector('.home-summary-modal').onkeydown=event=>{if(event.key==='Escape')close();if(event.key==='Tab'){const buttons=[...root.querySelectorAll('[data-home-close]')],first=buttons[0],last=buttons.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}}};
    root.querySelector('[data-home-close]').focus();window.lucide?.createIcons();
  }
  async function loadRenewalAttention(){
    if(!mq.matches||Router.atual()!=='inicio'||!window.CustomerSubscriptions?.view?.loadHomeMetrics||
       window.TeamAccess?.canRoute?.('clientes')===false||window.OperationalReadPolicy?.restricted?.())return;
    const scope=renewalScope();
    if(renewalCache.scope!==scope)renewalCache={scope,value:null,updatedAt:0,promise:null};
    const cache=renewalCache;
    if(cache.promise||Date.now()-cache.updatedAt<RENEWAL_CACHE_MS)return cache.promise;
    cache.promise=window.CustomerSubscriptions.view.loadHomeMetrics(new Date().toISOString()).then(value=>{
      if(scope!==renewalScope())return null;
      cache.value=value;cache.updatedAt=Date.now();
      if(Router.atual()==='inicio'&&mq.matches)refresh({renewals:false});
      return value;
    }).catch(error=>{
      if(scope===renewalScope())console.warn('[Home] Não foi possível atualizar renovações próximas.',{code:error?.code||'unknown'});
      return null;
    }).finally(()=>{cache.promise=null});
    return cache.promise;
  }
  function bind(){
    if((window.PerformanceAccess?.restricted() || window.TeamAccess?.requiresDailyDashboard?.())){window.PerformanceAccess?.bind?.();return;}
    const page=$('.mobile-home-dashboard');if(!page||page.dataset.bound)return;page.dataset.bound='true';
    void window.ExchangeEconomics?.refresh?.();
    page.querySelectorAll('[data-home-go]').forEach(button=>button.onclick=()=>Router.ir(button.dataset.homeGo));
    page.querySelectorAll('[data-home-target]').forEach(button=>button.onclick=()=>navigateTarget(button.dataset.homeTarget));
    page.querySelectorAll('[data-home-goal]').forEach(button=>button.onclick=goalModal);
    page.querySelector('[data-home-new="client"]')?.addEventListener('click',()=>window.ClientesPage?.clientForm());
    page.querySelector('[data-home-new="product"]')?.addEventListener('click',()=>window.ProdutosMobile?.productForm());
    window.SpaceContext?.bind?.(page);
    loadRenewalAttention();
    window.lucide?.createIcons();
  }
  function refresh(){if(Router.atual()!=='inicio'||!mq.matches)return;const app=$('#app'),scroll=scrollY;app.innerHTML=render();bind();scrollTo({top:scroll});window.lucide?.createIcons()}
  new MutationObserver(()=>queueMicrotask(bind)).observe($('#app'),{childList:true});
  mq.addEventListener('change',()=>{
    if(Router.atual()!=='inicio')return;
    // Trocar apenas o renderer da rota atual. Reiniciar a página inteira aqui
    // refazia auth/bootstrap e podia deixar o shell sem conteúdo na mudança de breakpoint.
    window.AppPageRuntime?.mount?.('inicio');
  });
  window.MobileHome={isMobile:()=>mq.matches,render,bind,refresh,model,attentionItems,loadRenewalAttention};
  window.addEventListener?.('sale-exchange-metrics-updated',()=>refresh());
})();
