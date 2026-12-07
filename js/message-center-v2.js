window.MessageCenterV2=(()=>{
  'use strict';
  const icons=name=>'<i data-lucide="'+name+'"></i>';
  const esc=value=>Utils.escapar(String(value??''));
  const dayMs=86400000;
  const segments=[
    ['fiado-atrasado','Clientes em atraso','calendar-clock'],
    ['fiado-hoje','Vencimentos de hoje','calendar-days'],
    ['fiado-promessa','Promessas de pagamento','handshake'],
    ['renewal','Renovações próximas','repeat-2'],
    ['charge','Cobranças','message-circle'],
    ['campaign','Campanhas','megaphone'],
    ['notice','Avisos','bell'],
    ['inactive','Clientes inativos','user-minus'],
    ['birthday','Aniversariantes','cake'],
    ['sale-receipts','Comprovantes de venda','receipt-text'],
    ['models','Modelos de mensagens','files'],
    ['history','Histórico de comunicações','history']
  ];
  const day=value=>String(value||'').slice(0,10);
  const today=()=>window.InstallmentPlan.today();
  const activeSpace=()=>{const id=window.SpaceContext?.homeId?.();return id&&id!=='all_spaces'?id:null;};
  let saved=null;
  const scope=()=>{
    const id=DB.getBusinessId(), spaceId=activeSpace(), uid=window.FirebaseSession?.user?.uid||window.TeamAccess?.actor?.()?.actorUid;
    return id&&uid&&spaceId
      ?{businessId:id,spaceId,workspaceGeneration:DB.getWorkspaceGeneration?.()??0,uid}:null;
  };
  const key=()=>JSON.stringify(scope());
  const canUse=()=>Boolean(scope())&&Mensagens.canSend()&&!window.OperationalReadPolicy?.restricted?.();
  const canSeeRenewal=()=>Boolean(window.TeamAccess?.has?.('sales.create')||window.TeamAccess?.has?.('reports.view'));
  const inactive=client=>!!client.ultimaCompra&&(Date.parse(today())-Date.parse(day(client.ultimaCompra)))/dayMs>=60;
  const birthday=client=>{
    const value=day(client.dataNascimento||client.aniversario);
    return /^\d{4}-\d{2}-\d{2}$/.test(value)&&value.slice(5,7)===today().slice(5,7);
  };
  function matches(client,segment){
    if(segment==='inactive')return inactive(client);
    if(segment==='birthday')return birthday(client);
    return window.FiadoConditions?.isConditionFilter(segment)?window.FiadoConditions.matches(client.id,segment):true;
  }
  const clients=()=>(Clientes.viewData?.().clientes||[]).filter(client=>client.ativo!==false&&client.active!==false&&!client.deletedAt);
  const templates=type=>saved?.key===key()?saved.rows.filter(row=>!type||row.type===type):[];
  async function call(kind,data={},write=false){
    if(!canUse()||navigator.onLine===false)throw Error('Conecte-se com acesso ao espaço para consultar os modelos.');
    const principal=key(),{uid,...context}=scope();
    const result=await window.FirebaseCallable(write?'commitOperationalSync':'getOperationalSyncReceipt',{
      ...context,...data,kind,syncProtocolVersion:1,clientRelease:235
    });
    if(principal!==key())throw Error('O espaço mudou. Abra os modelos novamente.');
    return result.data;
  }
  async function loadModels(){
    if(!canUse())return;
    const principal=key();
    const result=await call('message_space_templates');
    saved={key:principal,rows:result.templates};
  }
  function enter(){return loadModels().catch(()=>{});}
  function shortcutCount(clientRows,segment){
    if(segment==='renewal'){
      const result=window.CustomerSubscriptions?.view?.metrics?.();
      return result?result.dueToday+result.due7:null;
    }
    if(segment.startsWith('fiado-')&&window.FiadoConditions?.incomplete?.())return '—';
    if(segment==='charge')return clientRows.reduce((total,client)=>{
      const status=Clientes.listFinancialStatus?.(client);
      return total+Number(status?.status==='debt'&&status.saldo<0);
    },0);
    if(['inactive','birthday','fiado-atrasado','fiado-hoje','fiado-promessa'].includes(segment))
      return clientRows.reduce((total,client)=>total+Number(matches(client,segment)),0);
    return null;
  }
  function home(){
    const rows=clients();
    return '<section class="message-v2-dashboard"><div class="message-v2-progress" data-v2-progress></div>'+
      (window.FiadoConditions?.note?.()||'')+
      '<div class="message-v2-grid">'+segments.filter(([id])=>(id!=='renewal'||canSeeRenewal())&&
        (id!=='sale-receipts'||Mensagens.saleReceipts?.scope())).map(([id,label,icon])=>{
        const count=shortcutCount(rows,id);
        return '<button type="button" data-v2-section="'+id+'">'+icons(icon)+'<span>'+label+'</span>'+
          (count===null?'':'<strong>'+count+'</strong>')+'</button>';
      }).join('')+'</div></section>';
  }
  async function progress(root){
    const target=root.querySelector('[data-v2-progress]');
    if(!target||!canUse())return;
    const principal=key(), seq=await MessageSequence.active().catch(()=>null);
    if(!target.isConnected||key()!==principal||!seq)return;
    if(seq.spaceId!==activeSpace()){
      target.textContent='Há uma sequência em outro espaço. Selecione o espaço de origem para continuar.';
      return;
    }
    target.innerHTML='<article><div><strong>Sequência '+(seq.paused?'pausada':'em andamento')+'</strong><small>'+seq.currentIndex+' de '+
      seq.selectedCustomerIds.length+' contatos processados</small></div><progress aria-label="Progresso da sequência" value="'+seq.currentIndex+
      '" max="'+seq.selectedCustomerIds.length+'"></progress><div><button class="btn btn-primary" data-v2-resume>Continuar</button>'+
      '<button class="btn btn-light" data-v2-end>Encerrar</button></div></article>';
    target.querySelector('[data-v2-resume]').onclick=async event=>{
      const button=event.currentTarget;button.disabled=true;
      try{const next=seq.paused?await MessageSequence.pause(seq,false):seq;if(key()===principal)await MessageSequenceUI.composer(next);}
      catch(error){Utils.toast(MessageSequence.friendly(error),true);}
      finally{button.disabled=false;}
    };
    target.querySelector('[data-v2-end]').onclick=async event=>{
      if(!confirm('Encerrar esta sequência e preservar o progresso já registrado?'))return;
      const button=event.currentTarget;button.disabled=true;
      try{await MessageSequence.cancel(seq);if(key()===principal)target.replaceChildren();}
      catch(error){Utils.toast(MessageSequence.friendly(error),true);}
      finally{button.disabled=false;}
    };
  }
  function history(){
    if(!canUse())return '';
    const {businessId,spaceId}=scope(), data=Clientes.viewData?.()||DB.carregar();
    const ids=new Set(clients().map(client=>client.id));
    const rows=Mensagens.history(null,data).filter(row=>row.businessId===businessId&&row.spaceId===spaceId&&ids.has(row.clientId));
    return '<div class="message-v2-history">'+(rows.length?rows.slice(0,100).map(row=>{
      const status={sent_confirmed:'Envio confirmado pelo operador',opened_whatsapp:'WhatsApp aberto',not_sent:'Não enviado'}[row.status]||'Registro de comunicação';
      const stamp=row.sentAt||row.openedWhatsAppAt||row.createdAt;
      return '<article><b>'+esc(row.clientName||Clientes.obter(row.clientId)?.nome||'Cliente')+'</b><span>'+status+
        '</span><small>'+esc(stamp?new Date(stamp).toLocaleString('pt-BR'):'')+'</small></article>';
    }).join(''):'<p>Nenhuma comunicação registrada neste espaço.</p>')+
      (rows.length>100?'<p>100 comunicações mais recentes.</p>':'')+'</div>';
  }
  async function models(root,refresh){
    const target=root.querySelector('[data-v2-models]'), principal=key();
    if(!target)return;
    try{await loadModels();}
    catch(error){if(target.isConnected&&key()===principal)target.textContent=error.message||'Não foi possível consultar os modelos.';return;}
    if(!target.isConnected||key()!==principal)return;
    target.innerHTML='<button type="button" class="btn btn-primary" data-v2-new>Novo modelo</button><div data-v2-model-form></div>'+
      '<div class="message-v2-history">'+(templates().map(row=>'<article><b>'+esc(row.name)+'</b><small>'+esc(row.content)+'</small>'+
      '<button class="btn btn-light" type="button" data-v2-edit="'+esc(row.id)+'">Editar</button></article>').join('')||'<p>Nenhum modelo personalizado neste espaço.</p>')+'</div>';
    const open=row=>{
      const typeLabels={charge:'Cobrança',campaign:'Campanha',notice:'Aviso',custom:'Mensagem livre',renewal:'Renovação'};
      const targetForm=target.querySelector('[data-v2-model-form]');
      targetForm.innerHTML='<form><label class="field">Nome<input required name="name" maxlength="100" value="'+esc(row?.name)+'"></label>'+
        '<label class="field">Tipo<select name="type">'+Object.entries(typeLabels).map(([id,label])=>'<option value="'+id+'" '+(row?.type===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
        '<label class="field">Mensagem<textarea name="content" required rows="5" maxlength="4000">'+esc(row?.content)+'</textarea></label>'+
        '<small>Variáveis disponíveis: {{nome}}, {{primeiro_nome}}, {{saldo}}, {{nome_negocio}}, {{ultima_cobranca}}, {{pix}}, {{data_atual}}, {{renovacoes}}.</small>'+
        '<p role="status" data-v2-model-feedback></p><button class="btn btn-primary" type="submit">Salvar neste espaço</button></form>';
      const form=targetForm.querySelector('form'), templateId=row?.id||crypto.randomUUID();
      form.onsubmit=async event=>{
        event.preventDefault();
        if(key()!==principal)return;
        const button=event.submitter;button.disabled=true;
        try{
          await call('message_space_template_save',{...Object.fromEntries(new FormData(form)),templateId,revision:row?.revision??0},true);
          if(form.isConnected&&key()===principal){Utils.toast('Modelo salvo neste espaço.');refresh();}
        }catch(error){if(form.isConnected)form.querySelector('[data-v2-model-feedback]').textContent=error.message||'Não foi possível salvar.';}
        finally{button.disabled=false;}
      };
      form.elements.name.focus();
    };
    target.querySelector('[data-v2-new]').onclick=()=>open();
    target.querySelectorAll('[data-v2-edit]').forEach(button=>button.onclick=()=>open(templates().find(row=>row.id===button.dataset.v2Edit)));
  }
  async function saleReceipts(root) {
    const target=root.querySelector('[data-v2-sale-receipts]'),api=Mensagens.saleReceipts,origin=api?.scope();
    const current=()=>target?.isConnected&&api.scope()?.key===origin.key&&api.scope()?.session===origin.session;
    if(!target||!origin)return;
    let rows;
    try{rows=await api.list();}
    catch(error){if(current())target.textContent=error.message;return;}
    if(!current())return;
    let count=20,selection=0;
    function paint(){
      target.innerHTML='<p>Confira cada comprovante antes de abrir o WhatsApp. Confirme o envio somente depois de enviar no WhatsApp.</p>'+
        (rows.length?'<div class="message-v2-history">'+rows.slice(0,count).map((row,index)=>
          '<article><b>'+esc(row.sale.clienteNome||'Cliente')+'</b><span>'+
          ({prepared:'Aguardando conferência',opened:'WhatsApp aberto',sent_confirmed:'Envio confirmado pelo operador'}[row.status]||'A conferir')+
          '</span><small>Venda #'+esc(window.Recibos.publicSaleNumber(row.sale))+'</small>'+
          (row.status==='sent_confirmed'?'':'<button class="btn btn-light" type="button" data-v2-sale-preview="'+index+'">Revisar comprovante</button>')+
          '</article>').join('')+'</div>':'<p>Selecione vendas no Histórico para preparar seus comprovantes.</p>')+
        (rows.length>count?'<button class="btn btn-light" type="button" data-v2-sale-more>Mostrar mais</button>':'')+
        '<div data-v2-sale-draft></div><p role="status" data-v2-sale-feedback></p>';
    }
    paint();
    target.onclick=async event=>{
      const button=event.target.closest('button'),index=button?.dataset.v2SalePreview;
      if(!current()||!button)return;
      if(button.hasAttribute('data-v2-sale-more')){selection++;count+=20;paint();return;}
      if(index===undefined)return;
      const draft=target.querySelector('[data-v2-sale-draft]'),feedback=target.querySelector('[data-v2-sale-feedback]');
      const row=rows[Number(index)];
      if(!row)return;
      const ticket=++selection,valid=()=>current()&&ticket===selection&&draft.isConnected;
      button.disabled=true;
      draft.replaceChildren();
      feedback.textContent='Conferindo a venda…';
      try{
        const preview=await api.preview(row.saleId);
        if(!valid())return;
        draft.innerHTML='<label class="field">Prévia do comprovante<textarea rows="7" readonly></textarea></label>'+
          '<div class="actions"><button class="btn btn-light" type="button" data-v2-sale-open>Abrir WhatsApp</button>'+
          '<button class="btn btn-primary" type="button" data-v2-sale-confirm>Confirmar envio</button></div>';
        draft.querySelector('textarea').value=preview.details.finalMessage;
        let opened=preview.record.status==='opened'?preview.record:null;
        const open=draft.querySelector('[data-v2-sale-open]'),confirmSend=draft.querySelector('[data-v2-sale-confirm]');
        confirmSend.disabled=!opened;
        feedback.textContent=opened?'WhatsApp aberto anteriormente. Confira se você enviou o comprovante.':'';
        open.onclick=async()=>{
          if(!valid()||!open.isConnected)return;
          open.disabled=true;
          confirmSend.disabled=true;
          try{opened=await api.open(preview);if(valid())feedback.textContent='WhatsApp aberto. Confira o envio antes de confirmar.';}
          catch(error){if(valid())feedback.textContent=error.message;}
          finally{open.disabled=false;confirmSend.disabled=!opened||opened.status!=='opened';}
        };
        confirmSend.onclick=async()=>{
          if(!valid()||!confirmSend.isConnected||!opened)return;
          confirmSend.disabled=true;
          open.disabled=true;
          try{
            const confirmed=await api.confirm(preview,opened);
            row.status=confirmed.status;
            if(!valid())return;
            selection++;
            paint();
            target.querySelector('[data-v2-sale-feedback]').textContent='Envio confirmado pelo operador.';
          }catch(error){if(valid())feedback.textContent=error.message;}
          finally{open.disabled=false;confirmSend.disabled=false;}
        };
        draft.querySelector('textarea').focus();
      }catch(error){if(valid())feedback.textContent=error.message;}
      finally{button.disabled=false;}
    };
  }
  return Object.freeze({home,history,models,progress,templates,enter,matches,canUse,activeSpace,saleReceipts});
})();
