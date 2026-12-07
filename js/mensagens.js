window.Mensagens=(()=>{
  'use strict';
  const TYPES=['charge','campaign','notice','custom','renewal'];
  const now=()=>new Date().toISOString(),digits=value=>String(value||'').replace(/\D/g,''),dayKey=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'':`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
  let readCache=null,readCacheQueued=false;
  function readData(){if(!readCache){readCache=DB.carregar();if(!readCacheQueued){readCacheQueued=true;queueMicrotask(()=>{readCache=null;readCacheQueued=false})}}return readCache}
  const DEFAULTS=[
    {id:'charge-friendly',name:'Cobrança amigável',type:'charge',isDefault:true,content:'Olá, {{nome}}! Tudo bem? 😊\n\nSó passando para lembrar que sua conta na {{nome_negocio}} está em aberto no valor de {{saldo}}.\n\nQuando puder, me avise para combinarmos o pagamento.\n\nDesde já agradeço! 🙏'},
    {id:'charge-direct',name:'Cobrança direta',type:'charge',content:'Olá, {{primeiro_nome}}. Sua conta na {{nome_negocio}} possui {{saldo}} em aberto. Podemos combinar o pagamento? Obrigado!'},
    {id:'charge-firm',name:'Cobrança firme',type:'charge',content:'Olá, {{nome}}. Consta em aberto na {{nome_negocio}} o valor de {{saldo}}. Por favor, entre em contato para regularizarmos o pagamento.'},
    {id:'campaign-default',name:'Campanha',type:'campaign',isDefault:true,content:'Olá, {{primeiro_nome}}! Temos novidades na {{nome_negocio}} 🎉\n\nEscreva aqui os detalhes da campanha.'},
    {id:'notice-default',name:'Aviso geral',type:'notice',isDefault:true,content:'Olá, {{primeiro_nome}}! Este é um aviso da {{nome_negocio}}:\n\nEscreva aqui seu aviso.'},
    {id:'custom-default',name:'Mensagem livre',type:'custom',isDefault:true,content:'Olá, {{primeiro_nome}}!'},
    {id:'renewal-default',name:'Lembrete de renovação',type:'renewal',isDefault:true,content:'Olá, {{primeiro_nome}}! Passando para lembrar da sua renovação na {{nome_negocio}}:\n\n{{renovacoes}}\n\nPosso renovar para você?'}
  ];
  function ensureTemplates(){const db=DB.carregar(),existing=new Set((db.messageTemplates||[]).map(item=>item.id)),missing=DEFAULTS.filter(item=>!existing.has(item.id));if(!missing.length)return db.messageTemplates;DB.alterar(data=>{data.messageTemplates??=[];for(const item of missing)data.messageTemplates.push({...item,system:true,active:true,createdAt:now(),updatedAt:now()})});return DB.carregar().messageTemplates}
  function templates(type){if(type==='receipt')return window.ReceiptMessages.list();return ensureTemplates().filter(item=>item.active!==false&&(!type||item.type===type)).sort((a,b)=>Number(b.isDefault)-Number(a.isDefault)||a.name.localeCompare(b.name,'pt-BR'))}
  function defaultTemplate(type='charge'){return templates(type).find(item=>item.isDefault)||templates(type)[0]||DEFAULTS.find(item=>item.type===type)}
  function saveTemplate(input){if(input.type==='receipt')return window.ReceiptMessages.save(input);const stamp=now(),type=TYPES.includes(input.type)?input.type:'custom',id=input.id||Utils.uuid();DB.alterar(db=>{db.messageTemplates??=[];if(input.isDefault)db.messageTemplates.filter(item=>item.type===type).forEach(item=>item.isDefault=false);const current=db.messageTemplates.find(item=>item.id===id),next={...(current||{}),id,name:String(input.name||current?.name||'Novo modelo').trim(),type,content:String(input.content??current?.content??''),isDefault:Boolean(input.isDefault),system:Boolean(current?.system),active:true,createdAt:current?.createdAt||stamp,updatedAt:stamp};current?Object.assign(current,next):db.messageTemplates.push(next)});dispatchEvent(new CustomEvent('message-templates-updated'));return DB.carregar().messageTemplates.find(item=>item.id===id)}
  function duplicateTemplate(id){const source=templates().find(item=>item.id===id);if(!source)return null;return saveTemplate({name:`${source.name} (cópia)`,type:source.type,content:source.content})}
  function restoreTemplate(id){const original=DEFAULTS.find(item=>item.id===id),current=templates().find(item=>item.id===id);if(!original||!current)return current;return saveTemplate({...current,content:original.content,isDefault:current.isDefault})}
  const historyOrder=(a,b)=>new Date(b.sentAt||b.openedWhatsAppAt||b.createdAt)-new Date(a.sentAt||a.openedWhatsAppAt||a.createdAt);
  const mergedHistory=data=>new Map([...(data.messageHistory||[]),...(window.MessageSequence?.history?.()||[])].map(item=>[item.operationId||item.id,item]));
  function history(clientId=null,data=null){return [...mergedHistory(data||readData()).values()].filter(item=>!clientId||item.clientId===clientId).sort(historyOrder)}
  function latestCharge(client,data=null){const db=data||readData(),messages=history(client.id,db).filter(item=>item.type==='charge'&&['opened_whatsapp','sent_confirmed'].includes(item.status)),message=messages[0],legacy=(db.cobrancas||[]).filter(item=>item.clienteId===client.id).sort((a,b)=>new Date(b.data)-new Date(a.data))[0],clientTime=client.lastChargeAt;if(message)return{...message,date:message.sentAt||message.openedWhatsAppAt||message.createdAt};if(clientTime)return{id:client.lastChargeMessageId||'',date:clientTime,status:'opened_whatsapp'};return legacy?{...legacy,date:legacy.data}:null}
  function latestCharges(data = readData(),spaceId=null) {
    const messages = new Map(), legacy = new Map();
    const append = (groups, id, row) => {
      const items = groups.get(id) || [];
      items.push(row);
      groups.set(id, items);
    };
    const visible=item=>!spaceId||(item.spaceId===spaceId&&(!item.businessId||item.businessId===DB.getBusinessId()));
    for (const item of mergedHistory(data).values()) if(visible(item))append(messages, item.clientId, item);
    for (const item of data.cobrancas || []) if(visible(item))append(legacy, item.clienteId, item);
    return client => {
      const message = messages.get(client.id)?.sort(historyOrder).find(item=>item.type==='charge'&&['opened_whatsapp','sent_confirmed'].includes(item.status));
      if (message) return {...message, date:message.sentAt||message.openedWhatsAppAt||message.createdAt};
      if (!spaceId&&client.lastChargeAt) return {id:client.lastChargeMessageId||'',date:client.lastChargeAt,status:'opened_whatsapp'};
      const item = legacy.get(client.id)?.sort((a,b)=>new Date(b.data)-new Date(a.data))[0];
      return item ? {...item,date:item.data} : null;
    };
  }
  function wasChargedToday(client,data=null){return dayKey(latestCharge(client,data)?.date)===dayKey(new Date())}
  function formatLastChargeDate(value){if(!value)return'Nunca cobrado';const date=new Date(value);if(Number.isNaN(date.getTime()))return'Nunca cobrado';const today=new Date();today.setHours(0,0,0,0);const target=new Date(date);target.setHours(0,0,0,0);const days=Math.max(0,Math.round((today-target)/86400000));if(days===0)return'Hoje';if(days===1)return'Ontem';if(days<=15)return`há ${days} dias`;return date.toLocaleDateString('pt-BR')}
  function chargeBand(client,data=null,charge=latestCharge(client,data)){const value=charge?.date;if(!value)return'charge-never';const today=new Date();today.setHours(0,0,0,0);const date=new Date(value);date.setHours(0,0,0,0);const days=Math.max(0,Math.round((today-date)/86400000));return days===0?'charge-today':days<=7?'charge-week':days<=15?'charge-fortnight':'charge-old'}
  function variables(client){const db=DB.carregar(),spaceId=activeSpaceId(),charge=spaceId?latestCharges(readData(),spaceId)(client):latestCharge(client),
    brand=spaceId?window.SpaceBranding?.resolve?.({businessId:DB.getBusinessId?.(),spaceId},db.config?.nome):null;return{nome:client.nome||'',primeiro_nome:String(client.nome||'').trim().split(/\s+/)[0]||'',saldo:Utils.dinheiro(Math.abs(Number(client.saldo||0))),ultima_cobranca:formatLastChargeDate(charge?.date),nome_negocio:brand?.name||db.config?.nome||'Seu negócio',pix:db.config?.pix||'',data_atual:new Date().toLocaleDateString('pt-BR')}}
  function resolve(text,client){const values=variables(client);return String(text||'').replace(/{{\s*([a-z_]+)\s*}}/gi,(_,key)=>values[key]??'').replace(/\n{3,}/g,'\n\n').trim()}
  function canSend(){return typeof window.TeamAccess?.has!=='function'||window.TeamAccess.has('customers.view')&&window.TeamAccess.has('customers.edit')}
  function normalizedPhone(client){return window.PhoneUtils?.normalizeBrazilianPhone?.(client?.telefone)||Utils.telefoneWhatsApp(client?.telefone)}
  function validPhone(client){const phone=normalizedPhone(client);return typeof window.PhoneUtils?.isValidBrazilianPhone==='function'?window.PhoneUtils.isValidBrazilianPhone(phone):/^55[1-9]\d\d{8,9}$/.test(phone)}
  function whatsappUrl(client,message){if(!validPhone(client))throw Error('Telefone inválido. Revise o DDD e o número do cliente.');return`https://wa.me/${normalizedPhone(client)}?text=${encodeURIComponent(message)}`}
  function activeSpaceId(){const value=window.SpaceContext?.homeId?.()||'';return value&&value!=='all_spaces'?value:null}
  function canonicalBalanceErrorMessage(error){const code=String(error?.code||'').replace(/^firestore\//,'');if(['offline-unconfirmed','unavailable','deadline-exceeded','network-request-failed'].includes(code))return'Não foi possível confirmar o saldo atualizado. Conecte-se à internet para enviar a cobrança.';if(code==='permission-denied')return'Seu acesso não permite confirmar o saldo deste cliente.';if(code==='not-found')return'Cliente não encontrado na nuvem. Atualize a lista de clientes e tente novamente.';if(code==='pending-client-write')return'Este cliente possui alterações aguardando sincronização. Sincronize antes de enviar a cobrança.';if(code==='business-mismatch')return'O cliente não pertence à empresa atual. Atualize a sessão e tente novamente.';if(code==='canonical-balance-missing')return'O saldo canônico deste cliente está indisponível. Atualize o cadastro antes de cobrar.';if(code==='unauthenticated')return'Sua sessão precisa ser renovada antes de enviar a cobrança.';return'Não foi possível confirmar o saldo canônico deste cliente. Tente novamente.'}
  async function refreshCanonicalClient(clientId,options){
    const spaceScope=(window.Clientes?.scopedScreen?.()||window.MessageCenterV2?.canUse()&&window.SpaceContext?.scopesCustomers?.())?window.SpaceContext.viewScope():null;
    const id=String(clientId||''),businessId=DB.getBusinessId?.()||window.BusinessContext?.get?.().businessId||'',local=window.Clientes?.obter?.(id)||DB.carregar().clientes.find(item=>String(item.id)===id);
    console.info('[CHARGE] customerId',id);
    console.info('[CHARGE] local balance',Number(local?.saldo));
    console.info('[CHARGE] requesting canonical balance');
    if(!local)throw Error('Cliente não encontrado.');
    try{
      if(!window.SyncFirebase?.isReady?.()||typeof window.SyncFirebase.readCanonicalClient!=='function')throw Object.assign(Error('Leitor canônico indisponível.'),{code:'failed-precondition',stage:'canonical-reader'});
      const result=await window.SyncFirebase.readCanonicalClient(id,options),client=result?.client;
      if(!client||!Number.isFinite(Number(client.saldo)))throw Object.assign(Error('Resposta canônica sem saldo válido.'),{code:'canonical-balance-missing',stage:'canonical-response'});
      if(spaceScope&&window.MessageCenterV2?.canUse()&&window.Fiados?.readCardReceiptRoute){
        let route;
        try{route=await window.Fiados.readCardReceiptRoute(id);}
        catch(error){throw Object.assign(Error(error.message),{code:'fiado-space-unverified'});}
        if(route.mode!=='space'||route.scopedReceiptVersion!==1||!Number.isSafeInteger(route.dueCents)||
            spaceScope!==window.SpaceContext.viewScope())
          throw Object.assign(Error('Confira a origem do saldo antes de preparar a cobrança.'),{code:'fiado-space-unverified'});
        return {...client,saldo:-route.dueCents/100};
      }
      console.info('[CHARGE] confirmed balance',Number(client.saldo));
      const closedStatus=window.Clientes?.closedOpeningStatus?.({...local,...client});if(closedStatus){console.info('[CHARGE] new Fiado balance',closedStatus.saldo);return {...client,saldo:closedStatus.saldo}}if(spaceScope||window.InstallmentCredit?.has(id)){const account=spaceScope?await window.Clientes.confirmSpaceAccount(id,spaceScope):await window.InstallmentCredit.refresh(id);return {...client,saldo:-account.dueCents/100};}
      return client;
    }catch(error){const code=String(error?.code||'unknown').replace(/^firestore\//,'');console.error('[CHARGE ERROR]',{code,message:String(error?.message||'Falha desconhecida.'),stage:error?.stage||'canonical-client-read',businessId,customerId:id});const visible=Error(code==='fiado-space-unverified'?error.message:canonicalBalanceErrorMessage(error));visible.code=code;visible.stage=error?.stage||'canonical-client-read';throw visible}
  }
  function openWhatsApp(url,options={}){
    if(!/^https:\/\/wa\.me\//i.test(String(url||'')))return{opened:false,method:'invalid_url'};
    console.info('[WHATSAPP] opening external url');
    let popup=null;
    try{popup=window.open(url,'_blank');if(popup){try{popup.opener=null}catch(error){console.debug('[WHATSAPP] opener isolation unavailable',error)}return{opened:true,method:'popup'}}}
    catch(error){console.error('[WHATSAPP] popup open failed',error)}
    const mobile=options.mobile??matchMedia('(max-width:767px)').matches??false;
    if(mobile){try{window.location.assign(url);return{opened:true,method:'same_tab'}}catch(error){console.error('[WHATSAPP] external navigation failed',error)}}
    return{opened:false,method:'blocked'};
  }
  function requeueExistingRecord(record){
    if(typeof window.SyncFirebase?.captureExternalChange!=='function')return;
    const after=structuredClone(DB.carregar()),before=structuredClone(after),operationId=String(record.operationId||'');
    before.messageHistory=(before.messageHistory||[]).filter(item=>String(item.operationId||'')!==operationId);
    before.cobrancas=(before.cobrancas||[]).filter(item=>String(item.operationId||'')!==operationId&&item.messageId!==record.id);
    before.movimentacoes=(before.movimentacoes||[]).filter(item=>String(item.operationId||'')!==operationId);
    const client=before.clientes.find(item=>item.id===record.clientId),previous=(before.messageHistory||[]).filter(item=>item.clientId===record.clientId&&item.type==='charge'&&item.status==='opened_whatsapp').sort((a,b)=>new Date(b.openedWhatsAppAt||b.createdAt)-new Date(a.openedWhatsAppAt||a.createdAt))[0];
    if(client&&record.type==='charge'){client.lastChargeAt=previous?.openedWhatsAppAt||previous?.createdAt||null;client.lastChargeMessageId=previous?.id||null}
    window.SyncFirebase.captureExternalChange(before,after);
  }
  function registerOpened({clientId,type='charge',source='individual',templateId=null,finalMessage,sequenceId=null,operationId=null,scopedBalance=null}){
    if(!canSend())throw Error('Seu acesso não permite registrar cobranças. Peça ao proprietário para revisar sua permissão de clientes.');
    const stableOperationId=String(operationId||Utils.uuid()),existing=(DB.carregar().messageHistory||[]).find(item=>String(item.operationId)===stableOperationId);
    if(existing){requeueExistingRecord(existing);return existing}
    const stamp=now(),id=Utils.uuid(),businessId=DB.getBusinessId?.()||window.BusinessContext?.get?.().businessId||'',actor=window.TeamAccess?.actor?.()||{},spaceId=activeSpaceId();let record;
    DB.alterar(db=>{db.messageHistory??=[];const duplicate=db.messageHistory.find(item=>String(item.operationId)===stableOperationId);if(duplicate){record=duplicate;return}const client=db.clientes.find(item=>item.id===clientId);if(!client)throw Error('Cliente não encontrado');if(!validPhone(client))throw Error('Telefone inválido. Revise o DDD e o número do cliente.');record={id,operationId:stableOperationId,idempotencyKey:stableOperationId,businessId,spaceId,actorUid:actor.actorUid||null,actorNameSnapshot:actor.actorNameSnapshot||null,actorRoleSnapshot:actor.actorRoleSnapshot||null,clientId:client.id,customerId:client.id,clientName:client.nome,phone:normalizedPhone(client),type:TYPES.includes(type)?type:'custom',messageType:TYPES.includes(type)?type:'custom',channel:'whatsapp',source,templateId:templateId||null,sequenceId:sequenceId||null,finalMessage:String(finalMessage||''),amountAtSend:type==='charge'?Math.abs(Number(scopedBalance??client.saldo??0)):null,status:'opened_whatsapp',sentAt:stamp,openedWhatsAppAt:stamp,createdAt:stamp,updatedAt:stamp};db.messageHistory.push(record);if(type==='charge'){client.lastChargeAt=stamp;client.lastChargeMessageId=id;client.atualizadoEm=stamp;db.cobrancas??=[];db.cobrancas.push({id:Utils.uuid(),operationId:stableOperationId,messageId:id,businessId,spaceId,actorUid:actor.actorUid||null,clienteId:client.id,customerId:client.id,clienteNome:client.nome,valorCobrado:record.amountAtSend,mensagem:record.finalMessage,channel:'whatsapp',status:'opened_whatsapp',sentAt:stamp,data:stamp});db.movimentacoes??=[];db.movimentacoes.push({id:Utils.uuid(),operationId:stableOperationId,businessId,spaceId,actorUid:actor.actorUid||null,clienteId:client.id,clienteNome:client.nome,tipo:'cobranca_whatsapp_aberta',valor:record.amountAtSend,status:'opened_whatsapp',messageId:id,data:stamp})}});dispatchEvent(new CustomEvent('message-history-updated',{detail:{record}}));console.info('[WHATSAPP] charge event recorded');return record}
  function markNotSent(id){DB.alterar(db=>{const item=(db.messageHistory||[]).find(entry=>entry.id===id);if(!item)return;const stamp=now();item.status='not_sent';item.updatedAt=stamp;db.cobrancas=(db.cobrancas||[]).filter(entry=>entry.messageId!==id);const movement=(db.movimentacoes||[]).find(entry=>entry.messageId===id);if(movement){movement.status='not_sent';movement.updatedAt=stamp}if(item.type==='charge'){const client=db.clientes.find(entry=>entry.id===item.clientId),previous=(db.messageHistory||[]).filter(entry=>entry.clientId===item.clientId&&entry.type==='charge'&&entry.status==='opened_whatsapp'&&entry.id!==id).sort((a,b)=>new Date(b.openedWhatsAppAt||b.createdAt)-new Date(a.openedWhatsAppAt||a.createdAt))[0];if(client){client.lastChargeAt=previous?.openedWhatsAppAt||previous?.createdAt||null;client.lastChargeMessageId=previous?.id||null;client.atualizadoEm=stamp}}});dispatchEvent(new CustomEvent('message-history-updated',{detail:{id,status:'not_sent'}}))}
  const RECEIPT_LIMIT=20;
  const cancelledSale=sale=>sale?.active===false||sale?.deletedAt||sale?.cancelledAt||sale?.canceledAt||
    [sale?.status,sale?.applicationStatus].some(value=>/^(cancelad[oa]|cancelled|canceled|desfeit[oa]|venda_desfeita|estornad[oa]|refunded|source_deleted)$/.test(String(value||'').toLowerCase()));
  function receiptScope(){
    const businessId=DB.getBusinessId?.(),spaceId=activeSpaceId(),workspaceGeneration=DB.getWorkspaceGeneration?.()??0,
      uid=window.FirebaseSession?.user?.uid,session=window.TeamAccess?.captureSession?.();
    if(!canSend()||!businessId||!uid||!session||!spaceId||window.OperationalReadPolicy?.restricted?.()||
      !window.SpaceContext?.salesSpaces?.().some(space=>space.id===spaceId))return null;
    return {businessId,spaceId,workspaceGeneration,uid,session,key:'sale-receipts:'+JSON.stringify([businessId,workspaceGeneration,spaceId])};
  }
  function assertReceiptScope(origin){
    const current=receiptScope();
    if(!origin||current?.key!==origin.key||current.uid!==origin.uid||current.session!==origin.session)
      throw Error('A empresa, o Espaço ou a sessão mudou. Abra a Central novamente.');
    window.TeamAccess.assertSession(origin.session);
  }
  const receiptData=()=>DB.readForView?.()||DB.carregar();
  function eligibleReceipt(sale,scope){
    return !!sale&&!!scope&&!!sale.clienteId&&!cancelledSale(sale)&&sale.businessId===scope.businessId&&
      sale.spaceId===scope.spaceId&&(sale.workspaceGeneration??0)===scope.workspaceGeneration&&
      (!sale.financialSpaceId||sale.financialSpaceId===scope.spaceId)&&
      (window.TeamAccess?.has?.('sales.viewAll')||window.TeamAccess?.canReadOperationalSales?.()||sale.actorUid===scope.uid)&&
      window.PerformanceAccess?.recordAllowed?.(sale)!==false;
  }
  function receivedByOperator(data,scope){
    return new Set((data.messageHistory||[]).filter(row=>row.source==='sale_receipt'&&row.status==='sent_confirmed'&&
      row.confirmedByUser===true&&row.businessId===scope.businessId&&row.spaceId===scope.spaceId&&
      (row.workspaceGeneration??0)===scope.workspaceGeneration).map(row=>row.saleId));
  }
  const receiptKey=(scope,saleId)=>scope.key+':'+String(saleId);
  async function eventId(key){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    return 'sale_receipt_'+Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  async function queueReceipts(saleIds){
    const origin=receiptScope(),ids=[...new Set(saleIds)];
    assertReceiptScope(origin);
    if(!ids.length||ids.length>RECEIPT_LIMIT||ids.some(id=>typeof id!=='string'||!/^[-A-Za-z0-9_]{3,128}$/.test(id)))
      throw Error('Selecione até '+RECEIPT_LIMIT+' vendas.');
    const keys=await Promise.all(ids.map(async saleId=>[saleId,await eventId(receiptKey(origin,saleId))]));
    assertReceiptScope(origin);
    const data=receiptData(),sales=new Map(data.vendas.map(sale=>[sale.id,sale])),sent=receivedByOperator(data,origin),stamp=now();
    if(ids.some(id=>!eligibleReceipt(sales.get(id),origin)))throw Error('Uma das vendas selecionadas já não está disponível neste Espaço.');
    return DB.localRecords.transaction('readwrite',(store,done,fail)=>{
      const result={added:0,existing:0};
      let left=keys.length;
      for(const [saleId,stableId] of keys){
        const key=receiptKey(origin,saleId),req=store.get(key);
        req.onsuccess=()=>{
          try{
            assertReceiptScope(origin);
            if(req.result||sent.has(saleId))result.existing++;
            else{
              store.add({key,scope:origin.key,kind:'sale-receipt',saleId,eventId:stableId,
                workspaceGeneration:origin.workspaceGeneration,spaceId:origin.spaceId,status:'prepared',createdAt:stamp,updatedAt:stamp});
              result.added++;
            }
            if(--left===0)done(result);
          }catch(error){fail(error);}
        };
      }
    });
  }
  async function listReceipts(){
    const origin=receiptScope();
    if(!origin)return [];
    const saved=await DB.localRecords.list(origin.key);
    assertReceiptScope(origin);
    const data=receiptData(),sales=new Map(data.vendas.map(sale=>[sale.id,sale])),sent=receivedByOperator(data,origin);
    return saved.filter(row=>row.kind==='sale-receipt'&&eligibleReceipt(sales.get(row.saleId),origin))
      .map(row=>({...row,
        status:sent.has(row.saleId)?'sent_confirmed':row.status,
        sale:sales.get(row.saleId)
      })).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  function receiptContents(origin,saleId){
    assertReceiptScope(origin);
    const data=receiptData(),sale=data.vendas.find(row=>row.id===saleId),
      client=sale&&data.clientes.find(row=>row.id===sale.clienteId);
    if(!eligibleReceipt(sale,origin)||!client||client.active===false||client.ativo===false||client.deletedAt||
      client.businessId&&client.businessId!==origin.businessId||
      client.workspaceGeneration!==undefined&&client.workspaceGeneration!==origin.workspaceGeneration)
      throw Error('Confira a venda e o cliente no Espaço de origem.');
    if(receivedByOperator(data,origin).has(saleId))throw Error('O envio deste comprovante já foi confirmado.');
    if(!validPhone(client))throw Error('Confira o telefone do cliente antes de abrir o WhatsApp.');
    const text=window.Recibos.saleMessage(sale,client),phone=normalizedPhone(client);
    return {clientId:client.id,customerId:client.id,clientName:client.nome,phone,finalMessage:text,
      url:whatsappUrl(client,text)};
  }
  async function previewReceipt(saleId){
    const origin=receiptScope(),context=receiptContents(origin,saleId);
    const record=await DB.localRecords.read(receiptKey(origin,saleId));
    if(!record||!['prepared','opened'].includes(record.status))throw Error('O comprovante já foi confirmado ou precisa ser encaminhado pelo Histórico.');
    if(navigator.onLine===false||!window.FirestoreRepositories?.sales?.getSaleStatusFromServer)
      throw Error('Conecte-se para confirmar a venda antes de compartilhá-la.');
    const remote=await window.FirestoreRepositories.sales.getSaleStatusFromServer(saleId);
    if(remote?.id!==saleId||remote.businessId!==origin.businessId||remote.spaceId!==origin.spaceId||
      (remote.workspaceGeneration??0)!==origin.workspaceGeneration||cancelledSale(remote))
      throw Error('A venda ainda não está confirmada ou foi cancelada. O comprovante permanece na Central.');
    const current=receiptContents(origin,saleId);
    if(current.url!==context.url||current.clientId!==context.clientId)throw Error('O comprovante mudou. Abra uma nova prévia.');
    return {origin,record,details:current};
  }
  async function openReceipt(preview){
    const {origin,record,details}=preview,current=receiptContents(origin,record.saleId);
    if(current.clientId!==details.clientId||current.url!==details.url)throw Error('O comprovante mudou. Abra uma nova prévia.');
    if(!openWhatsApp(details.url,{mobile:false}).opened)throw Error('O navegador não abriu o WhatsApp. Desbloqueie a janela e tente novamente.');
    return DB.localRecords.transaction('readwrite',(store,done,fail)=>{
      const req=store.get(record.key);
      req.onsuccess=()=>{
        try{
          assertReceiptScope(origin);
          const saved=req.result,at=now();
          if(saved?.status==='sent_confirmed')return done(saved);
          if(!saved||saved.eventId!==record.eventId)throw Error('Confira o comprovante na Central.');
          const next={...saved,status:'opened',openedAt:at,updatedAt:at};
          store.put(next);
          done(next);
        }catch(error){fail(error);}
      };
    });
  }
  function confirmReceipt(preview,record){
    const {origin,details}=preview,current=receiptContents(origin,record.saleId);
    if(current.clientId!==details.clientId||current.url!==details.url)throw Error('O comprovante mudou. Confira uma nova prévia.');
    const {url,...event}=details;
    return window.MessageSequence.confirmSaleReceipt(record,event,()=>assertReceiptScope(origin));
  }
  const saleReceipts=Object.freeze({limit:RECEIPT_LIMIT,scope:receiptScope,eligible:eligibleReceipt,
    queue:queueReceipts,list:listReceipts,preview:previewReceipt,open:openReceipt,confirm:confirmReceipt});
  addEventListener('message-history-updated',()=>{readCache=null;readCacheQueued=false});
  return{TYPES,DEFAULTS,ensureTemplates,templates,defaultTemplate,saveTemplate,duplicateTemplate,restoreTemplate,history,latestCharge,latestCharges,wasChargedToday,formatLastChargeDate,chargeBand,variables,resolve,canSend,normalizedPhone,validPhone,whatsappUrl,refreshCanonicalClient,openWhatsApp,registerOpened,markNotSent,dayKey,saleReceipts};
})();
