(function(){
  'use strict';
  const VARIABLES=Object.freeze(['nome','primeiro_nome','valor_pago','saldo_atual','nome_negocio','data_pagamento','forma_pagamento']);
  const DEFAULTS=Object.freeze([
    Object.freeze({id:'receipt-partial',type:'receipt',receiptKind:'partial',name:'Pagamento parcial',isDefault:true,content:'Olá, {{primeiro_nome}}! Tudo bem?\n\nRecebemos seu pagamento de {{valor_pago}} na {{nome_negocio}}.\n\nSeu saldo em aberto agora é de {{saldo_atual}}.\n\nMuito obrigado! 😊'}),
    Object.freeze({id:'receipt-total',type:'receipt',receiptKind:'total',name:'Pagamento total',isDefault:true,content:'Olá, {{primeiro_nome}}!\n\nRecebemos seu pagamento de {{valor_pago}} na {{nome_negocio}}.\n\nSeu saldo está quitado! Muito obrigado pela confiança. 😊'}),
  ]);
  const money=value=>Utils.dinheiro(value),code=(name,message)=>Object.assign(Error(message),{code:name});
  function scope(){return JSON.stringify([window.FirebaseSession?.user?.uid,DB.getBusinessId(),DB.getWorkspaceGeneration?.()??0,window.TeamAccess?.operationalReadScopeKey?.(),window.SpaceContext?.homeId?.(),window.TeamAccess?.captureSession?.()]);}
  function canUse(){return window.TeamAccess?.has?.('customers.receiveDebt')===true&&window.TeamAccess?.has?.('customers.view')===true;}
  function assertSharing(){if(window.AdiFestaBuild?.receiptSharingPaused===true)throw code('receipt-sharing-paused','O compartilhamento de recebimentos está temporariamente pausado. Os pagamentos e recibos foram preservados.');}
  function canManage(){const c=window.BusinessContext?.get?.();return window.TeamAccess?.has?.('settings.manage')===true&&!c?.loading&&!c?.error&&c?.access?.canMutate!==false&&c?.access?.readOnly!==true;}
  function assertScope(token){if(token!==scope()||!canUse())throw code('receipt-session-changed','A conta, empresa ou acesso mudou. Abra o recebimento novamente.');}
  function validateText(content){
    const text=String(content||'').trim();if(!text||text.length>4000)throw code('receipt-template-invalid','Digite uma mensagem de até 4.000 caracteres.');
    for(const m of text.matchAll(/{{\s*([^{}]+?)\s*}}/g))if(!VARIABLES.includes(m[1].trim()))throw code('receipt-variable-unknown','Variável não permitida: '+m[1].trim()+'.');
    if(/[{}]/.test(text.replace(/{{\s*([^{}]+?)\s*}}/g,'')))throw code('receipt-variable-invalid','Revise as variáveis da mensagem. Use os botões de inserção.');
    return text;
  }
  function list(source){
    const stored=source===undefined?DB.carregar().config?.receiptMessageTemplates:source;
    const saved=Array.isArray(stored)?stored.filter(t=>t?.type==='receipt'&&t.active!==false&&['partial','total'].includes(t.receiptKind)&&typeof t.id==='string'&&typeof t.name==='string'&&typeof t.content==='string'&&!DEFAULTS.some(base=>base.id===t.id&&base.receiptKind!==t.receiptKind)):[];
    return [...saved,...DEFAULTS.filter(t=>!saved.some(s=>s.id===t.id))].map(t=>({...t}));
  }
  function save(input){
    if(!canManage())throw window.TeamAccess?.failure?.('settings.manage')||code('permission-denied','Somente o gestor autorizado pode alterar modelos da empresa.');
    const session=window.TeamAccess.captureSession();window.TeamAccess.assertSession(session);
    const current=list(),existing=input.id&&current.find(t=>t.id===input.id),kind=input.receiptKind||existing?.receiptKind;
    if(!['partial','total'].includes(kind))throw code('receipt-template-invalid','Escolha pagamento parcial ou total.');
    if(DEFAULTS.some(base=>base.id===existing?.id&&base.receiptKind!==kind))throw code('receipt-template-invalid','O modelo original mantém a situação de pagamento. Crie um novo modelo para outra situação.');
    const name=String(input.name||'').trim();if(!name||name.length>80)throw code('receipt-template-invalid','Informe um nome de até 80 caracteres.');
    const next={id:existing?.id||Utils.uuid(),type:'receipt',receiptKind:kind,name,content:validateText(input.content),isDefault:input.isDefault===true,active:true,updatedAt:new Date().toISOString()};
    const updated=current.map(t=>next.isDefault&&t.receiptKind===kind?{...t,isDefault:false}:t).filter(t=>t.id!==next.id);updated.push(next);
    DB.alterar(data=>{window.TeamAccess.assertSession(session);data.config??={};data.config.receiptMessageTemplates=updated;});
    dispatchEvent(new CustomEvent('message-templates-updated'));return next;
  }
  function restore(id){const original=DEFAULTS.find(t=>t.id===id);if(!original)throw code('receipt-template-invalid','Este modelo não possui um original de fábrica.');return save({...original,isDefault:list().find(t=>t.id===id)?.isDefault===true});}
  function defaultTemplate(kind,source){const templates=list(source).filter(t=>t.receiptKind===kind);return templates.find(t=>t.isDefault)||templates[0];}
  function kind(receipt){return Number(receipt.balance)<0||Number(receipt.futureAmount)>0?'partial':'total';}
  function variables(receipt){
    if(receipt?.confirmed!==true||!Number.isFinite(receipt.balance)||!Number.isFinite(receipt.amount)||!receipt.businessName||!receipt.clientName)throw code('receipt-unconfirmed','O recebimento e o saldo precisam de confirmação remota.');
    const date=new Date(receipt.paymentDate);if(Number.isNaN(date.getTime()))throw code('receipt-date-unconfirmed','A data do recebimento ainda não foi confirmada.');
    return{nome:receipt.clientName,primeiro_nome:receipt.clientName.trim().split(/\s+/)[0],valor_pago:money(receipt.amount),saldo_atual:money(Math.max(0,-receipt.balance)),nome_negocio:window.SpaceBranding?.resolve(receipt,receipt.businessName).name||receipt.businessName,data_pagamento:date.toLocaleDateString('pt-BR'),forma_pagamento:({pix:'PIX',cash:'Dinheiro',credit_card:'Cartão de crédito',debit_card:'Cartão de débito',transfer:'Transferência',other:'Não informada'})[receipt.paymentMethod]||'Não informada'};
  }
  function resolve(content,receipt){const text=validateText(content),values=variables(receipt);return text.replace(/{{\s*([^{}]+?)\s*}}/g,(_,key)=>values[key.trim()])+(receipt.balanceMeaning==='due_now'?'\n\nSaldo exigível agora: '+money(Math.max(0,-receipt.balance))+'. Parcelas futuras: '+money(receipt.futureAmount)+'. Total ainda devido: '+money(receipt.totalOutstanding)+'.':'');}
  async function read({paymentId,operationId,clientId}){
    const token=scope(),businessId=DB.getBusinessId(),workspaceGeneration=DB.getWorkspaceGeneration?.()??0;assertScope(token);
    if(!navigator.onLine||typeof window.FirebaseCallable!=='function')throw code('receipt-offline','Não foi possível consultar a confirmação. Conecte-se e consulte novamente; nenhum pagamento será reenviado.');
    const response=await window.FirebaseCallable('getOperationalSyncReceipt',{kind:'payment_confirmation',businessId,workspaceGeneration,paymentId,operationId,clientId,fiadoHistoryVersion:1});assertScope(token);
    const receipt=response?.data;if(receipt?.confirmed!==true)return{confirmed:false,status:receipt?.status||'awaiting_confirmation'};
    if(receipt.businessId!==businessId||receipt.workspaceGeneration!==workspaceGeneration||receipt.paymentId!==paymentId||receipt.operationId!==operationId||receipt.clientId!==clientId)throw code('receipt-origin-mismatch','A confirmação não corresponde a este recebimento.');
    variables(receipt);return Object.freeze({...receipt});
  }
  // V242.20: the receipt the server returned with the commit of this payment (held by Sync in memory,
  // one use). Same checks as read(); one that does not match is ignored and the server is read instead.
  function carried(identity,token){
    const receipt=window.SyncFirebase?.takePaymentConfirmation?.(identity.operationId);
    if(receipt?.confirmed!==true)return null;
    assertScope(token);
    if(receipt.businessId!==DB.getBusinessId()||receipt.workspaceGeneration!==(DB.getWorkspaceGeneration?.()??0)||receipt.paymentId!==identity.paymentId||
      receipt.operationId!==identity.operationId||receipt.clientId!==identity.clientId)return null;
    try{variables(receipt);}catch{return null;}
    return Object.freeze({...receipt});
  }
  const RETRY_DELAYS=Object.freeze([800,1600,3200]);
  // Existing Sync events are wake-up hints only. Never release a message using
  // local status, event.detail, a queue count or a cached balance as proof.
  function observeConfirmation(identity,onChange,{signal}={}){
    const token=scope();let stopped=false;
    function stamp(){
      const p=(DB.carregar().pagamentos||[]).find(p=>String(p.id)===identity.paymentId&&String(p.operationId||p.id)===identity.operationId&&String(p.clienteId||p.customerId||p.clientId)===identity.clientId);
      if(!p||p.businessId&&p.businessId!==DB.getBusinessId()||p.workspaceGeneration!==undefined&&p.workspaceGeneration!==(DB.getWorkspaceGeneration?.()??0))return '';
      if((p.applicationStatus||p.status)!=='applied')return '';
      return JSON.stringify([p.syncConfirmedAt||'',p.financialAppliedAt||'']);
    }
    let previous=stamp();
    const stop=()=>{if(stopped)return;stopped=true;for(const name of ['firebase-sync-status','cloud-data-updated'])window.removeEventListener(name,changed);signal?.removeEventListener('abort',stop);};
    function changed(){if(stopped)return;try{assertScope(token);}catch{stop();return;}const next=stamp();if(next&&next!==previous){previous=next;onChange();}}
    if(signal?.aborted)return stop;
    for(const name of ['firebase-sync-status','cloud-data-updated'])window.addEventListener(name,changed);
    signal?.addEventListener('abort',stop,{once:true});return stop;
  }
  function wait(ms,signal,setWake){return new Promise((resolve,reject)=>{let settled=false;const finish=(fn,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);setWake(()=>{});fn(value);},abort=()=>finish(reject,code('receipt-read-cancelled','Consulta encerrada.')),timer=setTimeout(()=>finish(resolve),ms);setWake(()=>finish(resolve));if(signal?.aborted)return abort();signal?.addEventListener('abort',abort,{once:true});});}
  function boundedRead(identity,signal,ms){return new Promise((resolve,reject)=>{let settled=false;const finish=(fn,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);fn(value);},abort=()=>finish(reject,code('receipt-read-cancelled','Consulta encerrada.')),timer=setTimeout(()=>finish(reject,code('receipt-read-timeout','A consulta demorou mais que o esperado. O registro foi preservado; consulte novamente.')),ms);if(signal?.aborted)return abort();signal?.addEventListener('abort',abort,{once:true});read(identity).then(value=>finish(resolve,value),error=>finish(reject,error));});}
  // V242.20: while this device still holds the receipt (queued or being sent), a server read cannot
  // confirm it and would compete with the commit on a slow link. The stage comes from the local queue
  // and is only shown; the payment is confirmed only by the server read below. A send that stays open
  // longer than SENDING_GRACE_MS, or one waiting to be retried, may already be applied (lost response),
  // so the server is read then.
  const DELIVERY_WAIT_MS=30000,SENDING_GRACE_MS=4000;
  async function delivered(identity,{token,signal,isCurrent,onStage,pause}){
    if(typeof window.SyncFirebase?.receiptDeliveryState!=='function')return null;
    const until=Date.now()+DELIVERY_WAIT_MS;
    for(;;){
      assertScope(token);if(signal?.aborted||!isCurrent())throw code('receipt-read-cancelled','Consulta encerrada.');
      const seen=pause.revision(),state=window.SyncFirebase.receiptDeliveryState(identity.operationId)||{},stage=state.stage||'unknown';
      onStage(stage);
      if(stage==='offline')return{confirmed:false,status:'saved_locally'};
      if(stage==='review')return{confirmed:false,status:'requires_review'};
      const since=Number(state.since),left=until-Date.now();
      if(!['queued','sending'].includes(stage)||stage==='sending'&&Number.isFinite(since)&&Date.now()-since>=SENDING_GRACE_MS||left<=0)return null;
      if(seen===pause.revision())await pause.wait(Math.min(left,1000,stage==='sending'&&Number.isFinite(since)?Math.max(50,since+SENDING_GRACE_MS-Date.now()):1000));
    }
  }
  async function confirm(identity,{signal,isCurrent=()=>true,onAttempt=()=>{},onStage=null}={}){
    const token=scope();let deadline=Date.now()+10000,lastError,revision=0,readRevision=0,wake=()=>{};
    const stop=window.AdiFestaBuild?.receiptSyncHintsPaused===true?()=>{}:observeConfirmation(identity,()=>{revision++;wake();},{signal});
    const hint=event=>{if(String(event?.detail?.operationId||'')===identity.operationId){revision++;wake();}};
    window.addEventListener('sync-operation-state',hint);
    try{
    // Only the confirmation screen tracks delivery (onStage); a re-read of a confirmed receipt reads the server at once.
    const early=typeof onStage==='function'?await delivered(identity,{token,signal,isCurrent,onStage,pause:{revision:()=>revision,wait:ms=>wait(ms,signal,fn=>wake=fn)}}):null;
    if(early)return early;
    deadline=Date.now()+10000;readRevision=revision;
    for(let attempt=0;attempt<=RETRY_DELAYS.length;attempt++){
      assertScope(token);if(signal?.aborted||!isCurrent())throw code('receipt-read-cancelled','Consulta encerrada.');
      if(attempt&&revision===readRevision)await wait(Math.min(RETRY_DELAYS[attempt-1],Math.max(0,deadline-Date.now())),signal,fn=>wake=fn);
      assertScope(token);if(signal?.aborted||!isCurrent())throw code('receipt-read-cancelled','Consulta encerrada.');
      readRevision=revision;
      // Only the confirmation screen (onStage) uses the commit's receipt; sharing always reads again.
      if(typeof onStage==='function'){const receipt=carried(identity,token);if(receipt)return receipt;}
      onAttempt(attempt+1);let result;
      const remaining=deadline-Date.now();if(remaining<=0)throw lastError||code('receipt-read-timeout','A confirmação ainda não chegou. Consulte novamente mais tarde.');
      try{result=await boundedRead(identity,signal,Math.min(3000,remaining));lastError=null;}
      catch(error){const name=String(error.code||'').replace(/^functions\//,'');if(!['receipt-offline','receipt-read-timeout','unavailable','deadline-exceeded','network-request-failed'].includes(name))throw error;lastError=error;}
      assertScope(token);if(signal?.aborted||!isCurrent())throw code('receipt-read-cancelled','Consulta encerrada.');
      if(result?.confirmed||result&&result.status!=='awaiting_confirmation')return result;
      if(attempt===RETRY_DELAYS.length){if(lastError)throw lastError;return result;}
    }
    }finally{stop();window.removeEventListener('sync-operation-state',hint);}
  }
  function paymentState(payment={}){
    const status=String(payment.applicationStatus||payment.status||'');
    if(['conflict','error','cancelled','reversed','not_applied'].includes(status))return{label:'Requer revisão',tone:'danger'};
    if(payment.financialAppliedAt&&status==='applied')return{label:'Concluído',tone:'success'};
    if(['pending','pending_sync','processing','syncing'].includes(status)||payment.syncStatus==='pending')return{label:'Aguardando confirmação',tone:'warning'};
    return{label:'Registrado — confirmação não verificada',tone:'info'};
  }
  window.ReceiptMessages=Object.freeze({VARIABLES,DEFAULTS,RETRY_DELAYS,scope,assertScope,canUse,canManage,assertSharing,validateText,list,save,restore,defaultTemplate,kind,variables,resolve,read,confirm,observeConfirmation,paymentState});
})();
