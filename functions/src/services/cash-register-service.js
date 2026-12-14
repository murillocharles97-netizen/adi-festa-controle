'use strict';
/* VECONI Controle de Caixa (servidor).
 * Fontes de verdade: vendas (businesses/{b}/sales), recebimentos (payments) e lançamentos
 * do Financeiro (financialSpaces/...). Este serviço só grava a camada de sessão:
 *   cashSettings/{spaceId}             configuração por Espaço (modo, caixas, maquininhas, destinos Pix)
 *   cashRegisterStates/{space__caixa}  trava: uma sessão aberta por caixa, em qualquer aparelho
 *   cashSessions/{sessionId}           abertura, fechamento (instantâneo imutável) e aprovações
 *   cashSessionEvents/{eventId}        trilha só de acréscimo: movimentos, anexos, lançamentos, notas
 * Nenhuma regra de cliente lê ou grava essas coleções: tudo passa por aqui (Rules negam por padrão).
 * Vendas e recebimentos chegam à sessão pelo campo cashRegister.sessionId (índice automático de campo único). */
const {createHash}=require('node:crypto');
const {HttpsError}=require('firebase-functions/v2/https');
const {FieldValue}=require('firebase-admin/firestore');
const {assertWritable,validId,belongsToWorkspace}=require('./workspace-reset-policy');
const {computeAccess}=require('./subscription-service');
const Policy=require('../shared/permission-policy');
const Model=require('../shared/cash-register');

const MAX_SESSION_DOCS=2000,MAX_EVENTS=500,MAX_ATTACHMENTS=20,MAX_ATTACHMENT_BYTES=1572864;
const MIME={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'};
const canonical=v=>JSON.stringify((function sort(x){return Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;})(v));
const hash=v=>createHash('sha256').update(canonical(v)).digest('hex');
const gen=v=>v?.workspaceGeneration??0;
const text=(v,max=300)=>String(v??'').trim().slice(0,max);
const fail=(message,reason='cash-precondition',code='failed-precondition',extra={})=>{throw new HttpsError(code,message,{reason,...extra});};
const denied=message=>fail(message,'cash-permission','permission-denied');
const iso=v=>v?.toDate?v.toDate().toISOString():typeof v==='string'?v:v instanceof Date?v.toISOString():null;
const stateId=(spaceId,registerId)=>`${spaceId}__${registerId}`;
const opId=v=>{const id=String(v||'');if(!/^[-A-Za-z0-9_:.]{8,128}$/.test(id))fail('Identificador da operação inválido.','cash-operation-id','invalid-argument');return id;};
const intCents=(v,label)=>{try{return Model.cents(v,label);}catch(e){fail(e.message,'cash-amount','invalid-argument');}};
const modelCall=fn=>{try{return fn();}catch(e){if(e instanceof HttpsError)throw e;fail(e.message,'cash-invalid','invalid-argument');}};

function cashRegisterService(db,{now=()=>new Date(),bucket=null}={}){
 const root=bid=>db.doc(`businesses/${bid}`);
 const col=(bid,name)=>root(bid).collection(name);

 async function context(tx,request,spaceId,{write=false}={}){
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Entre na sua conta.');
  const d=request.data||{},bid=validId(d.businessId,'Empresa');
  const reads=[tx.get(root(bid)),tx.get(col(bid,'members').doc(uid)),tx.get(db.doc(`users/${uid}`))];
  if(spaceId)reads.push(tx.get(db.doc(`financialSpaces/${spaceId}`)));
  const [bs,ms,us,ss]=await Promise.all(reads);
  const business=bs.data(),member=ms.data(),user=us.data(),space=ss?.data();
  if(!business||business.active!==true||member?.status!=='active'||user?.active!==true||user.businessId!==bid)denied('Vínculo ativo com a empresa obrigatório.');
  if(write){assertWritable(business,d.workspaceGeneration??0);if(!computeAccess(business.subscription||{}).canMutate)denied('Plano sem acesso operacional.');}
  else if(gen(business)!==(d.workspaceGeneration??gen(business)))fail('A empresa foi restaurada. Atualize o aplicativo.','workspace-generation');
  const owner=business.ownerId===uid&&member.role==='owner',has=key=>owner||Policy.has(member,key);
  if(spaceId){
   if(!space||!belongsToWorkspace(space,bid)||space.active===false||space.capabilities?.sales!==true)denied('Espaço indisponível para vendas.');
   if(!owner&&member.spaceAccess!=='all'&&!member.allowedSpaceIds?.includes(spaceId))denied('Espaço não autorizado.');
  }
  const caps={
   operate:has('sales.create'),
   viewExpected:has('financial.view')||has('reports.view'),
   approve:has('financial.view'),
   history:has('financial.view')||has('reports.view'),
   configure:has('settings.manage'),
   financial:has('financial.view'),
  };
  const name=text(member.name||member.displayName||user.name||user.nome||'Operador',80);
  return{uid,bid,d,business,member,user,space,spaceId,owner,caps,name};
 }
 const needs=(c,key,message)=>{if(!c.caps[key])denied(message);};
 function configOf(snapshot){
  const raw=snapshot?.exists?snapshot.data():null;
  if(!raw)return{...Model.normalizeConfig({mode:'off'}),revision:0};
  return{...modelCall(()=>Model.normalizeConfig(raw)),revision:Number(raw.revision||0)};
 }
 const publicConfig=config=>({mode:config.mode,revision:config.revision,blindClose:config.blindClose,justificationAboveCents:config.justificationAboveCents,approvalAboveCents:config.approvalAboveCents,registers:config.registers,terminals:config.terminals,pixDestinations:config.pixDestinations});
 const blindFor=(c,config)=>config.blindClose&&!c.caps.viewExpected;
 // Resposta do fechamento para quem fecha às cegas: só o que a pessoa informou. Situação, diferença e
 // saldo líquido permitiriam deduzir o esperado (esperado = contado − diferença).
 const blindClosure=closure=>closure&&({...closure,summary:redact(closure.summary),justificationMissing:undefined,
  conference:{lines:(closure.conference?.lines||[]).map(l=>({key:l.key,label:l.label,declaredCents:l.declaredCents,status:'em_revisao'}))}});

 async function readSessionDocs(tx,bid,sessionId){
  const read=q=>tx?tx.get(q):q.get();
  const [sales,payments,events]=await Promise.all([
   read(col(bid,'sales').where('cashRegister.sessionId','==',sessionId).limit(MAX_SESSION_DOCS+1)),
   read(col(bid,'payments').where('cashRegister.sessionId','==',sessionId).limit(MAX_SESSION_DOCS+1)),
   read(col(bid,'cashSessionEvents').where('sessionId','==',sessionId).limit(MAX_EVENTS+1)),
  ]);
  if(sales.size>MAX_SESSION_DOCS||payments.size>MAX_SESSION_DOCS||events.size>MAX_EVENTS)fail('A sessão excede o limite seguro de operações. Feche o caixa com revisão do responsável.','cash-session-too-large');
  const rows=s=>s.docs.map(doc=>({id:doc.id,...doc.data()}));
  return{sales:rows(sales).filter(s=>s.businessId===bid||!s.businessId),payments:rows(payments),events:rows(events)};
 }
 const movementsOf=events=>events.filter(e=>e.type==='movement');
 function summaryFor(session,docs,config){
  return Model.summarize({session,sales:docs.sales,payments:docs.payments,movements:movementsOf(docs.events),config});
 }
 // Remove valores esperados para quem fecha às cegas sem permissão de consultar o saldo esperado.
 // Totais que permitiriam deduzir o esperado (faturamento, recebimentos) também ficam ocultos.
 function redact(summary){
  return{...summary,expectedCashCents:null,cashSalesCents:null,cashReceiptsCents:null,openingCents:null,revenueCents:null,paidSalesCents:null,fiadoCents:null,receiptsCents:null,pendingReceiptsCents:null,exchangeCreditCents:null,cancelledCents:null,
   cancellations:(summary.cancellations||[]).map(x=>({id:x.id,key:x.key,label:x.label,at:x.at,cents:null})),reversedReceipts:(summary.reversedReceipts||[]).map(x=>({id:x.id,key:x.key,cents:null})),reversedReceiptsCents:null,
   lines:summary.lines.map(l=>({key:l.key,label:l.label,salesCount:l.salesCount,receiptsCount:l.receiptsCount,conferable:l.conferable,expectedCents:null,salesCents:null,receiptsCents:null})),blind:true};
 }
 async function idempotent(tx,bid,eventId,payloadHash){
  const ref=col(bid,'cashSessionEvents').doc(eventId),snap=await tx.get(ref);
  if(snap.exists){if(snap.data().payloadHash!==payloadHash)fail('Este identificador já foi usado para outra operação.','cash-operation-reused','already-exists');return{ref,existing:{id:snap.id,...snap.data()}};}
  return{ref,existing:null};
 }
 async function loadSession(tx,c,sessionId){
  validId(sessionId,'Sessão');
  const snap=await tx.get(col(c.bid,'cashSessions').doc(sessionId)),session=snap.exists?{id:snap.id,...snap.data()}:null;
  if(!session||session.businessId!==c.bid||gen(session)!==gen(c.business))fail('Sessão de caixa não encontrada nesta empresa.','cash-session-missing','not-found');
  if(!c.owner&&c.member.spaceAccess!=='all'&&!c.member.allowedSpaceIds?.includes(session.spaceId))denied('Espaço não autorizado.');
  return{ref:snap.ref,session};
 }
 const own=(c,session)=>session.openedByUid===c.uid||session.closedByUid===c.uid;
 function sessionView(session){
  const {closure,...rest}=session;
  return{...rest,openedAt:iso(rest.openedAt),closedAt:iso(rest.closedAt),closure:closure?{...closure,closedAt:iso(closure.closedAt)}:null};
 }

 async function accountExists(tx,space,ref,{requireCash=false}={}){
  if(!ref)return null;
  const snap=await tx.get(db.doc(`financialSpaces/${ref.homeSpaceId}/financialAccounts/${ref.id}`)),account=snap.data();
  if(!account||account.active===false||account.ownerUid!==space.ownerUid)fail(`A conta "${ref.name}" não está disponível para este Espaço.`,'cash-account');
  const mode=account.accessMode||'single_space',allowed=Array.isArray(account.allowedFinancialSpaceIds)?account.allowedFinancialSpaceIds:[],home=account.accountHomeSpaceId||account.financialSpaceId||ref.homeSpaceId;
  const ok=mode==='all_spaces'||(mode==='selected_spaces'&&allowed.includes(space.id))||((account.defaultFinancialSpaceId||home)===space.id);
  if(!ok)fail(`A conta "${ref.name}" não pode ser usada neste Espaço.`,'cash-account');
  if(requireCash&&!['cash_wallet','cash'].includes(account.type))fail(`A conta "${ref.name}" não é uma carteira física.`,'cash-account-type');
  return{...ref,name:text(account.name,80)||ref.name,type:account.type};
 }

 const handlers={
  async overview(request){
   return db.runTransaction(async tx=>{
    const spaceId=validId(request.data?.spaceId,'Espaço'),c=await context(tx,request,spaceId);
    if(!c.caps.operate&&!c.caps.history&&!c.caps.configure)denied('Sem permissão para o Controle de Caixa.');
    const config=configOf(await tx.get(col(c.bid,'cashSettings').doc(spaceId)));
    const states=await Promise.all(config.registers.map(r=>tx.get(col(c.bid,'cashRegisterStates').doc(stateId(spaceId,r.id)))));
    const openIds=states.map(s=>s.data()?.openSessionId).filter(Boolean);
    const sessions=await Promise.all(openIds.map(id=>tx.get(col(c.bid,'cashSessions').doc(id))));
    return{businessId:c.bid,spaceId,spaceName:text(c.space.name,80),config:publicConfig(config),caps:c.caps,serverTime:now().toISOString(),
     registers:config.registers.map((r,i)=>{const s=states[i].data()||{};return{id:r.id,name:r.name,active:r.active,cashAccount:r.cashAccount,openSessionId:s.openSessionId||null,lastClosedSessionId:s.lastClosedSessionId||null,lastLeftCents:Number.isSafeInteger(s.lastLeftCents)?s.lastLeftCents:null,lastClosedAt:iso(s.lastClosedAt),lastClosedByName:s.lastClosedByName||null};}),
     openSessions:sessions.filter(s=>s.exists).map(s=>{const v=sessionView({id:s.id,...s.data()});return{id:v.id,registerId:v.registerId,openedAt:v.openedAt,openedByUid:v.openedByUid,openedByName:v.openedByName,status:v.status};})};
   });
  },

  async save_config(request){
   return db.runTransaction(async tx=>{
    const spaceId=validId(request.data?.spaceId,'Espaço'),c=await context(tx,request,spaceId,{write:true});
    needs(c,'configure','Somente quem gerencia configurações pode alterar o Controle de Caixa.');
    const ref=col(c.bid,'cashSettings').doc(spaceId),current=configOf(await tx.get(ref));
    if(Number(c.d.expectedRevision)!==current.revision)fail('A configuração mudou em outro aparelho. Recarregue antes de salvar.','cash-config-stale','aborted');
    const next=modelCall(()=>Model.normalizeConfig(c.d.config||{}));
    for(const r of next.registers)r.cashAccount=await accountExists(tx,{...c.space,id:spaceId},r.cashAccount,{requireCash:true});
    for(const t of next.terminals)t.account=await accountExists(tx,{...c.space,id:spaceId},t.account);
    for(const p of next.pixDestinations)p.account=await accountExists(tx,{...c.space,id:spaceId},p.account);
    for(const r of current.registers){
     const removed=!next.registers.some(n=>n.id===r.id&&n.active);
     if(removed||next.mode==='off'){const s=(await tx.get(col(c.bid,'cashRegisterStates').doc(stateId(spaceId,r.id)))).data();if(s?.openSessionId)fail(`Feche o caixa "${r.name}" antes de desativá-lo ou desligar o controle.`,'cash-register-open');}
    }
    const revision=current.revision+1,at=now();
    tx.set(ref,{...next,spaceId,businessId:c.bid,revision,workspaceGeneration:gen(c.business),updatedAt:at,updatedByUid:c.uid,updatedByName:c.name});
    tx.create(col(c.bid,'cashSessionEvents').doc(`cfg_${spaceId}_${revision}`),{type:'config',sessionId:`config:${spaceId}`,businessId:c.bid,spaceId,revision,before:publicConfig(current),after:{...next,revision},actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)});
    return{config:publicConfig({...next,revision})};
   });
  },

  async open(request){
   return db.runTransaction(async tx=>{
    const d=request.data||{},spaceId=validId(d.spaceId,'Espaço'),registerId=validId(d.registerId,'Caixa'),operationId=opId(d.operationId);
    const c=await context(tx,request,spaceId,{write:true});
    needs(c,'operate','Sem permissão para abrir o caixa.');
    const config=configOf(await tx.get(col(c.bid,'cashSettings').doc(spaceId))),register=config.registers.find(r=>r.id===registerId&&r.active);
    if(config.mode==='off'||!register)fail('O Controle de Caixa não está ativo para este caixa.','cash-disabled');
    const countedCents=intCents(d.countedCents,'valor contado');
    const denominations=d.denominations?modelCall(()=>{const total=Model.denominationTotal(d.denominations);if(total!==countedCents)throw Error('A soma das cédulas não confere com o total informado.');return d.denominations;}):null;
    const sessionId=`cs_${now().getTime().toString(36)}_${hash([c.bid,spaceId,registerId,operationId]).slice(0,16)}`;
    const payloadHash=hash({kind:'open',spaceId,registerId,countedCents,denominations,justification:text(d.justification)});
    const eventId=`open_${hash([c.bid,spaceId,registerId,operationId]).slice(0,40)}`,{ref:eventRef,existing}=await idempotent(tx,c.bid,eventId,payloadHash);
    if(existing){const s=(await tx.get(col(c.bid,'cashSessions').doc(existing.resultSessionId))).data();return{session:sessionView({id:existing.resultSessionId,...s}),replayed:true};}
    const stateRef=col(c.bid,'cashRegisterStates').doc(stateId(spaceId,registerId)),state=(await tx.get(stateRef)).data()||{};
    if(state.openSessionId){
     const open=(await tx.get(col(c.bid,'cashSessions').doc(state.openSessionId))).data()||{};
     fail(`Este caixa já está aberto por ${open.openedByName||'outro operador'} desde ${iso(open.openedAt)||'agora há pouco'}.`,'cash-already-open','failed-precondition',{sessionId:state.openSessionId});
    }
    const firstOpening=!state.lastClosedSessionId,check=modelCall(()=>Model.openingCheck({previousLeftCents:firstOpening?null:state.lastLeftCents,countedCents,firstOpening}));
    const justification=text(d.justification);
    if(check.differenceCents&&Math.abs(check.differenceCents)>config.justificationAboveCents&&justification.length<3)fail('Há diferença na contagem de abertura. Informe a justificativa.','cash-justification-required','failed-precondition',{differenceCents:check.differenceCents});
    const reviewNeeded=Boolean(check.differenceCents)&&Math.abs(check.differenceCents)>config.approvalAboveCents,at=now(),stamp=at.toISOString();
    const session={id:sessionId,businessId:c.bid,spaceId,spaceName:text(c.space.name,80),registerId,registerName:register.name,cashAccount:register.cashAccount||null,
     status:'open',schemaVersion:Model.VERSION,workspaceGeneration:gen(c.business),version:1,openedAt:at,openedByUid:c.uid,openedByName:c.name,openingOperationId:operationId,
     opening:{firstOpening,previousSessionId:state.lastClosedSessionId||null,previousLeftCents:firstOpening?null:state.lastLeftCents,countedCents,denominations,differenceCents:check.differenceCents,status:check.status,justification,review:reviewNeeded?'pending':'not_required'},
     reviewStatus:reviewNeeded?'pending':'not_required',reviews:[],corrections:[],configRevision:config.revision,
     spaceKey:`${spaceId}|${stamp}`,registerKey:`${spaceId}|${registerId}|${stamp}`,operatorKey:`${c.uid}|${stamp}`,openedAtIso:stamp};
    tx.create(col(c.bid,'cashSessions').doc(sessionId),session);
    tx.set(stateRef,{businessId:c.bid,spaceId,registerId,openSessionId:sessionId,openedAt:at,lastClosedSessionId:state.lastClosedSessionId||null,lastLeftCents:Number.isSafeInteger(state.lastLeftCents)?state.lastLeftCents:null,lastClosedAt:state.lastClosedAt||null,lastClosedByName:state.lastClosedByName||null,version:Number(state.version||0)+1,workspaceGeneration:gen(c.business)});
    tx.create(eventRef,{type:'open',sessionId,businessId:c.bid,spaceId,registerId,operationId,payloadHash,resultSessionId:sessionId,countedCents,differenceCents:check.differenceCents,actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)});
    return{session:sessionView(session)};
   });
  },

  async summary(request){
   return db.runTransaction(async tx=>{
    const c=await context(tx,request,null),{session}=await loadSession(tx,c,request.data?.sessionId);
    if(!c.caps.history&&!(c.caps.operate&&(session.status==='open'||own(c,session))))denied('Sem permissão para consultar esta sessão.');
    const config=configOf(await tx.get(col(c.bid,'cashSettings').doc(session.spaceId)));
    const docs=await readSessionDocs(tx,c.bid,session.id),summary=summaryFor(session,docs,config);
    const movements=movementsOf(docs.events).map(e=>({id:e.id,movementType:e.movementType,amountCents:e.amountCents,reason:e.reason,actorName:e.actorName,createdAt:iso(e.createdAt),financialPosting:e.financialPosting||null}));
    const attachments=docs.events.filter(e=>e.type==='attachment').map(e=>({id:e.id,lineKey:e.lineKey,name:e.name,mimeType:e.mimeType,size:e.size,actorName:e.actorName,createdAt:iso(e.createdAt)}));
    return{session:sessionView(session),summary:blindFor(c,config)?redact(summary):summary,movements,attachments,config:publicConfig(config),caps:c.caps,blind:blindFor(c,config)};
   });
  },

  async movement(request){
   return db.runTransaction(async tx=>{
    const d=request.data||{},c=await context(tx,request,null,{write:true}),operationId=opId(d.operationId);
    needs(c,'operate','Sem permissão para movimentar o caixa.');
    const {ref:sessionRef,session}=await loadSession(tx,c,d.sessionId);
    const type=String(d.movementType||'');if(!Model.MOVEMENTS[type])fail('Tipo de movimentação inválido.','cash-movement','invalid-argument');
    const amountCents=intCents(d.amountCents,'valor');if(!amountCents)fail('Informe um valor maior que zero.','cash-movement','invalid-argument');
    const reason=text(d.reason,200);if(reason.length<3)fail('Informe o motivo da movimentação.','cash-reason-required','invalid-argument');
    const payloadHash=hash({type,amountCents,reason,counterparty:d.counterparty||null,saleId:d.saleId||null});
    const eventId=`mv_${hash([c.bid,session.id,operationId]).slice(0,40)}`,{ref,existing}=await idempotent(tx,c.bid,eventId,payloadHash);
    if(existing){const {reviewFlag:_flag,...shown}=existing;return{movement:{...shown,createdAt:iso(existing.createdAt)},replayed:true};}
    if(session.status!=='open')fail('Esta sessão já foi fechada. Registre a movimentação no caixa aberto.','cash-session-closed');
    const space=(await tx.get(db.doc(`financialSpaces/${session.spaceId}`))).data();
    if(!c.owner&&c.member.spaceAccess!=='all'&&!c.member.allowedSpaceIds?.includes(session.spaceId))denied('Espaço não autorizado.');
    const config=configOf(await tx.get(col(c.bid,'cashSettings').doc(session.spaceId)));
    // No fechamento cego, recusar a saída revelaria o esperado por tentativa e erro. A saída é aceita,
    // marcada para revisão (sem avisar quem opera) e o fechamento fica pendente do responsável.
    let reviewFlag=null;
    if(Model.MOVEMENTS[type].direction==='out'){
     const summary=summaryFor(session,await readSessionDocs(tx,c.bid,session.id),config);
     if(amountCents>summary.expectedCashCents){
      if(!blindFor(c,config))fail(`O valor supera o dinheiro esperado na gaveta (${Model.formatMoney(summary.expectedCashCents)}). Sincronize as vendas pendentes ou confira a contagem.`,'cash-insufficient');
      reviewFlag='exceeds-expected';
     }
    }
    // O lançamento no Financeiro usa a infraestrutura existente, uma única vez, com identificador determinístico.
    let posting={status:'not_applicable'};
    const cp=d.counterparty||{},cashAccount=session.cashAccount;
    if(type==='despesa'&&cashAccount)posting={status:'pending',kind:'expense',financialId:`cashmv_${eventId}`,cashAccount,category:text(d.category,40)||null};
    else if(['sangria','suprimento'].includes(type)&&cp.kind==='account'){
     if(!cashAccount)fail('Vincule uma carteira física ao caixa para registrar a transferência no Financeiro.','cash-account-missing');
     const account=await accountExists(tx,{...space,id:session.spaceId},modelCall(()=>({id:validId(cp.account?.id,'Conta'),homeSpaceId:validId(cp.account?.homeSpaceId,'Espaço da conta'),name:text(cp.account?.name,80)||'Conta'})));
     if(account.id===cashAccount.id&&account.homeSpaceId===cashAccount.homeSpaceId)fail('Escolha uma conta diferente da carteira física do caixa.','cash-account');
     posting={status:'pending',kind:'transfer',financialId:`cashmv_${eventId}`,from:type==='sangria'?cashAccount:account,to:type==='sangria'?account:cashAccount};
    }
    const at=now(),movement={type:'movement',movementType:type,sessionId:session.id,businessId:c.bid,spaceId:session.spaceId,registerId:session.registerId,operationId,payloadHash,amountCents,reason,
     counterparty:cp.kind==='account'?'account':cp.kind==='same_wallet'?'same_wallet':'none',saleId:d.saleId?validId(d.saleId,'Venda'):null,financialPosting:posting,status:'applied',
     actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business),...(reviewFlag?{reviewFlag}:{})};
    tx.create(ref,movement);
    tx.update(sessionRef,{version:FieldValue.increment(1),lastMovementAt:at});
    const {reviewFlag:_flag,...shown}=movement;
    return{movement:{id:eventId,...shown,createdAt:at.toISOString()}};
   });
  },

  async posting_confirm(request){
   return db.runTransaction(async tx=>{
    const d=request.data||{},c=await context(tx,request,null,{write:true});
    needs(c,'financial','Somente quem acessa o Financeiro confirma lançamentos.');
    const ref=col(c.bid,'cashSessionEvents').doc(validId(d.eventId,'Movimento')),snap=await tx.get(ref),event=snap.data();
    if(!event||event.businessId!==c.bid||gen(event)!==gen(c.business)||!['movement','closing_withdrawal','regularization'].includes(event.type))fail('Movimento não encontrado.','cash-movement','not-found');
    if(!c.owner&&c.member.spaceAccess!=='all'&&!c.member.allowedSpaceIds?.includes(event.spaceId))denied('Espaço não autorizado.');
    const posting=event.financialPosting||{};
    if(posting.status==='posted')return{posting,replayed:true};
    if(posting.status!=='pending')fail('Este movimento não gera lançamento no Financeiro.','cash-posting');
    if(posting.kind==='transfer'){
     const t=(await tx.get(db.doc(`financialTransfers/${posting.financialId}`))).data();
     if(!t||t.amountCents!==event.amountCents||t.fromFinancialAccountId!==posting.from.id||t.toFinancialAccountId!==posting.to.id)fail('A transferência ainda não está no Financeiro ou não confere.','cash-posting-missing');
    }else if(posting.kind==='adjustment'){
     const e=(await tx.get(db.doc(`financialSpaces/${event.spaceId}/entries/${posting.financialId}`))).data();
     if(!e||e.amountCents!==event.amountCents||e.direction!==posting.direction||e.status!=='paid'||e.financialAccountId!==posting.account.id)fail('A regularização ainda não está no Financeiro ou não confere.','cash-posting-missing');
    }else{
     const e=(await tx.get(db.doc(`financialSpaces/${event.spaceId}/entries/${posting.financialId}`))).data();
     if(!e||e.amountCents!==event.amountCents||e.direction!=='out'||e.status!=='paid'||e.financialAccountId!==posting.cashAccount.id)fail('A despesa ainda não está no Financeiro ou não confere.','cash-posting-missing');
    }
    const next={...posting,status:'posted',postedAt:now(),postedByUid:c.uid,postedByName:c.name};
    tx.update(ref,{financialPosting:next});
    return{posting:{...next,postedAt:next.postedAt.toISOString()}};
   });
  },

  async close(request){
   return db.runTransaction(async tx=>{
    const d=request.data||{},c=await context(tx,request,null,{write:true}),operationId=opId(d.operationId);
    needs(c,'operate','Sem permissão para fechar o caixa.');
    const {ref:sessionRef,session}=await loadSession(tx,c,d.sessionId);
    if(session.status!=='open'){
     if(session.closure?.operationId===operationId)return{session:sessionView(session),replayed:true};
     fail('Esta sessão já foi fechada.','cash-session-closed');
    }
    const stateRef=col(c.bid,'cashRegisterStates').doc(stateId(session.spaceId,session.registerId)),state=(await tx.get(stateRef)).data()||{};
    if(state.openSessionId!==session.id)fail('A trava do caixa não corresponde a esta sessão. Revisão necessária.','cash-lock-mismatch');
    const config=configOf(await tx.get(col(c.bid,'cashSettings').doc(session.spaceId)));
    const docs=await readSessionDocs(tx,c.bid,session.id),summary=summaryFor(session,docs,config);
    if(d.expectedVersion!==undefined&&Number(d.expectedVersion)!==Number(session.version))fail('Houve movimentações no caixa durante a conferência. Revise os valores antes de fechar.','cash-session-changed','aborted');
    const cashCountedCents=intCents(d.cashCountedCents,'dinheiro contado');
    const denominations=d.denominations?modelCall(()=>{if(Model.denominationTotal(d.denominations)!==cashCountedCents)throw Error('A soma das cédulas não confere com o total contado.');return d.denominations;}):null;
    const declaredLines={...(d.declared?.lines||{}),cash:{declaredCents:cashCountedCents,note:text(d.declared?.lines?.cash?.note)}};
    const conf=modelCall(()=>Model.conference(summary,{lines:declaredLines},config));
    const justification=text(d.justification,500);
    // Fechamento cego: recusar por falta de justificativa diria a quem conta se o valor bate com o esperado.
    // O fechamento é gravado e fica pendente; o responsável vê a divergência e pede a explicação.
    const blindClose=blindFor(c,config),justificationMissing=conf.requiresJustification&&justification.length<3;
    if(justificationMissing&&!blindClose)fail('Há divergências na conferência. Informe a justificativa.','cash-justification-required','failed-precondition',{lines:conf.lines});
    const flaggedMovements=docs.events.filter(e=>e.type==='movement'&&e.reviewFlag).length;
    const split=modelCall(()=>Model.closingSplit(cashCountedCents,intCents(d.leaveCents,'valor que fica')));
    const pendingLocal={sales:Math.max(0,Math.trunc(Number(d.pendingLocal?.sales||0))),receipts:Math.max(0,Math.trunc(Number(d.pendingLocal?.receipts||0)))};
    const provisional=pendingLocal.sales+pendingLocal.receipts>0||summary.pendingReceiptsCount>0;
    const openingPending=session.opening?.review==='pending';
    const reviewStatus=conf.requiresApproval||provisional||openingPending||justificationMissing||flaggedMovements>0||summary.issues.some(i=>/tender|negative/.test(i.type))?'pending':'not_required';
    const at=now(),withdrawalEventId=split.withdrawCents?`wd_${hash([c.bid,session.id,operationId]).slice(0,40)}`:null;
    let withdrawal=null;
    if(split.withdrawCents){
     const cp=d.withdrawal||{};let posting={status:'not_applicable'};
     if(cp.kind==='account'){
      if(!session.cashAccount)fail('Vincule uma carteira física ao caixa para registrar a retirada no Financeiro.','cash-account-missing');
      const space=(await tx.get(db.doc(`financialSpaces/${session.spaceId}`))).data();
      const account=await accountExists(tx,{...space,id:session.spaceId},modelCall(()=>({id:validId(cp.account?.id,'Conta'),homeSpaceId:validId(cp.account?.homeSpaceId,'Espaço da conta'),name:text(cp.account?.name,80)||'Conta'})));
      posting={status:'pending',kind:'transfer',financialId:`cashmv_${withdrawalEventId}`,from:session.cashAccount,to:account};
     }
     withdrawal={type:'closing_withdrawal',sessionId:session.id,businessId:c.bid,spaceId:session.spaceId,registerId:session.registerId,operationId,amountCents:split.withdrawCents,reason:text(cp.reason,200)||'Retirada no fechamento',counterparty:cp.kind==='account'?'account':'same_wallet',financialPosting:posting,actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)};
     tx.create(col(c.bid,'cashSessionEvents').doc(withdrawalEventId),withdrawal);
    }
    const closure={operationId,closedAt:at,closedByUid:c.uid,closedByName:c.name,summary,conference:conf,cashCountedCents,denominations,leaveCents:split.leaveCents,withdrawCents:split.withdrawCents,
     withdrawalEventId,withdrawalPosting:withdrawal?.financialPosting||null,justification,justificationMissing,flaggedMovements,pendingLocal,provisional,blind:config.blindClose,configRevision:config.revision,summaryHash:hash(summary)};
    tx.update(sessionRef,{status:'closed',closedAt:at,closedByUid:c.uid,closedByName:c.name,closure,reviewStatus,version:FieldValue.increment(1),closedAtIso:at.toISOString()});
    tx.set(stateRef,{openSessionId:null,lastClosedSessionId:session.id,lastLeftCents:split.leaveCents,lastClosedAt:at,lastClosedByName:c.name,version:Number(state.version||0)+1},{merge:true});
    tx.create(col(c.bid,'cashSessionEvents').doc(`close_${hash([c.bid,session.id,operationId]).slice(0,40)}`),{type:'close',sessionId:session.id,businessId:c.bid,spaceId:session.spaceId,operationId,reviewStatus,provisional,netDivergenceCents:conf.netDivergenceCents,actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)});
    const view=sessionView({...session,status:'closed',closedAt:at,closedByUid:c.uid,closedByName:c.name,closure,reviewStatus});
    if(blindClose)view.closure=blindClosure(view.closure);
    return{session:view,blind:blindClose};
   });
  },

  async review(request){
   return db.runTransaction(async tx=>{
    const d=request.data||{},c=await context(tx,request,null,{write:true}),operationId=opId(d.operationId);
    const {ref,session}=await loadSession(tx,c,d.sessionId),note=text(d.note,500);
    const decision=['approve','note'].includes(d.decision)?d.decision:fail('Decisão inválida.','cash-review','invalid-argument');
    if(decision==='approve'){needs(c,'approve','Somente o responsável pelo Financeiro aprova divergências.');if(session.status!=='closed')fail('Aprove depois do fechamento.','cash-review');}
    else if(!c.caps.approve&&!own(c,session))denied('Sem permissão para anotar esta sessão.');
    if(note.length<3)fail('Escreva a observação da revisão.','cash-review','invalid-argument');
    const eventId=`rv_${hash([c.bid,session.id,operationId]).slice(0,40)}`,{ref:eventRef,existing}=await idempotent(tx,c.bid,eventId,hash({decision,note}));
    if(existing)return{session:sessionView(session),replayed:true};
    const at=now(),entry={decision,note,byUid:c.uid,byName:c.name,at:at.toISOString(),operationId};
    if((session.reviews||[]).length+(session.corrections||[]).length>=60)fail('Limite de anotações atingido.','cash-review');
    const patch=decision==='approve'?{reviews:FieldValue.arrayUnion(entry),reviewStatus:'approved',reviewedByName:c.name,reviewedAt:at}:{corrections:FieldValue.arrayUnion(entry)};
    if(decision==='approve'&&session.opening?.review==='pending')patch['opening.review']='approved';
    tx.update(ref,{...patch,version:FieldValue.increment(1)});
    tx.create(eventRef,{type:decision==='approve'?'review':'correction',sessionId:session.id,businessId:c.bid,spaceId:session.spaceId,payloadHash:hash({decision,note}),note,actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)});
    return{session:sessionView({...session,...(decision==='approve'?{reviewStatus:'approved',reviewedByName:c.name}:{}),reviews:decision==='approve'?[...(session.reviews||[]),entry]:session.reviews,corrections:decision==='note'?[...(session.corrections||[]),entry]:session.corrections})};
   });
  },

  // Relatório: devolve o instantâneo gravado no fechamento. Operações que chegaram depois
  // aparecem à parte e nunca reescrevem o histórico.
  async report(request){
   const c=await db.runTransaction(tx=>context(tx,request,null));
   const snap=await col(c.bid,'cashSessions').doc(validId(request.data?.sessionId,'Sessão')).get(),session=snap.exists?{id:snap.id,...snap.data()}:null;
   if(!session||session.businessId!==c.bid||gen(session)!==gen(c.business))fail('Sessão de caixa não encontrada nesta empresa.','cash-session-missing','not-found');
   if(!c.owner&&c.member.spaceAccess!=='all'&&!c.member.allowedSpaceIds?.includes(session.spaceId))denied('Espaço não autorizado.');
   if(!c.caps.history&&!own(c,session))denied('Sem permissão para relatórios de caixa.');
   const config=configOf(await col(c.bid,'cashSettings').doc(session.spaceId).get());
   const docs=await readSessionDocs(null,c.bid,session.id);
   const late=[];
   if(session.closure){
    const snapshot=session.closure.summary||{},saleIds=new Set(snapshot.saleIds||[]),paymentIds=new Set(snapshot.paymentIds||[]),cancelled=new Set((snapshot.cancellations||[]).map(x=>x.id));
    for(const s of docs.sales){
     if(!saleIds.has(s.id))late.push({kind:'sale',id:s.id,cents:Model.saleCents(s),label:Model.instrumentLabel(Model.saleInstrument(s).key,config),at:iso(s.data||s.createdAt),cancelled:Model.isCancelledSale(s)});
     else if(Model.isCancelledSale(s)&&!cancelled.has(s.id))late.push({kind:'sale_cancelled_after_close',id:s.id,cents:Model.saleCents(s),label:Model.instrumentLabel(Model.saleInstrument(s).key,config),at:iso(s.cancelledAt||s.deletedAt)});
    }
    for(const p of docs.payments){
     if(!paymentIds.has(p.id))late.push({kind:'payment',id:p.id,cents:Model.paymentCents(p),label:Model.instrumentLabel(Model.paymentInstrument(p).key,config),at:iso(p.data||p.createdAt)});
     else if(Model.isReversedPayment(p)&&!(snapshot.reversedReceipts||[]).some(r=>r.id===p.id))late.push({kind:'payment_reversed_after_close',id:p.id,cents:Model.paymentCents(p),at:iso(p.reversedAt||p.cancelledAt)});
    }
   }
   // Vendas do Espaço no período sem sessão (aparelho desatualizado ou sem caixa aberto). Melhor esforço.
   let unattributed=null;
   try{
    const to=session.closedAtIso||now().toISOString(),q=await col(c.bid,'sales').where('spaceId','==',session.spaceId).where('data','>=',session.openedAtIso).where('data','<=',to).limit(300).get();
    unattributed=q.docs.map(x=>({id:x.id,...x.data()})).filter(s=>!s.cashRegister?.sessionId&&!Model.isCancelledSale(s)&&s.recordingMode!=='prior_sale'&&!s.onlineOrderId).map(s=>({id:s.id,cents:Model.saleCents(s),label:Model.instrumentLabel(Model.saleInstrument(s).key,config),at:s.data}));
   }catch(error){unattributed=null;}
   const view=sessionView(session),hide=blindFor(c,config);
   if(hide&&view.closure)view.closure=blindClosure(view.closure);
   const live=session.status==='open'?summaryFor(session,docs,config):null;
   return{session:view,live:live&&(hide?redact(live):live),late,unattributed,businessName:text(c.business.name||c.business.nome||c.business.businessName,80),
    movements:docs.events.filter(e=>['movement','closing_withdrawal'].includes(e.type)).map(e=>({id:e.id,type:e.type,movementType:e.movementType||'sangria',amountCents:e.amountCents,reason:e.reason,actorName:e.actorName,createdAt:iso(e.createdAt),financialPosting:e.financialPosting||null})),
    attachments:docs.events.filter(e=>e.type==='attachment').map(e=>({id:e.id,lineKey:e.lineKey,name:e.name,mimeType:e.mimeType,size:e.size,actorName:e.actorName,createdAt:iso(e.createdAt)})),
    regularizations:c.caps.approve?docs.events.filter(e=>e.type==='regularization').map(e=>({id:e.id,component:e.component,direction:e.direction,amountCents:e.amountCents,reason:e.reason,actorName:e.actorName,createdAt:iso(e.createdAt),financialPosting:e.financialPosting||null})):[],
    movementFlags:c.caps.viewExpected?docs.events.filter(e=>e.reviewFlag).map(e=>({id:e.id,flag:e.reviewFlag})):[],
    config:publicConfig(config),caps:c.caps,blind:hide};
  },

  async history(request){
   const c=await db.runTransaction(tx=>context(tx,request,null)),d=request.data||{};
   if(!c.caps.history&&!c.caps.operate)denied('Sem permissão para o histórico de caixa.');
   const limit=Math.min(50,Math.max(1,Math.trunc(Number(d.limit||20)))),from=text(d.from,30)||'0000',to=(text(d.to,30)||'9999')+'';
   let q;
   if(!c.caps.history)q=col(c.bid,'cashSessions').where('operatorKey','>=',`${c.uid}|${from}`).where('operatorKey','<=',`${c.uid}|${to}`).orderBy('operatorKey','desc');
   else if(d.spaceId&&d.registerId)q=col(c.bid,'cashSessions').where('registerKey','>=',`${validId(d.spaceId,'Espaço')}|${validId(d.registerId,'Caixa')}|${from}`).where('registerKey','<=',`${d.spaceId}|${d.registerId}|${to}`).orderBy('registerKey','desc');
   else if(d.spaceId)q=col(c.bid,'cashSessions').where('spaceKey','>=',`${validId(d.spaceId,'Espaço')}|${from}`).where('spaceKey','<=',`${d.spaceId}|${to}`).orderBy('spaceKey','desc');
   else q=col(c.bid,'cashSessions').where('openedAtIso','>=',from).where('openedAtIso','<=',to).orderBy('openedAtIso','desc');
   const snap=await q.limit(limit*2).get();
   const rows=snap.docs.map(x=>({id:x.id,...x.data()})).filter(s=>gen(s)===gen(c.business)&&(c.owner||c.member.spaceAccess==='all'||c.member.allowedSpaceIds?.includes(s.spaceId)))
    .filter(s=>!d.onlyDivergent||s.closure?.conference?.divergenceCount>0||s.opening?.differenceCents)
    .slice(0,limit).map(s=>({id:s.id,spaceId:s.spaceId,spaceName:s.spaceName,registerId:s.registerId,registerName:s.registerName,status:s.status,reviewStatus:s.reviewStatus,openedAt:iso(s.openedAt),closedAt:iso(s.closedAt),openedByName:s.openedByName,closedByName:s.closedByName||null,
     openingDifferenceCents:s.opening?.differenceCents||0,revenueCents:c.caps.history?s.closure?.summary?.revenueCents??null:null,netDivergenceCents:c.caps.history?s.closure?.conference?.netDivergenceCents??null:null,divergenceCount:s.closure?.conference?.divergenceCount||0,provisional:s.closure?.provisional===true}));
   return{sessions:rows,caps:c.caps};
  },

  // Movimentos registrados por quem não acessa o Financeiro e ainda sem lançamento (igualdade em campo único: índice automático).
  async pending_postings(request){
   const c=await db.runTransaction(tx=>context(tx,request,null));
   needs(c,'financial','Somente quem acessa o Financeiro vê lançamentos pendentes.');
   const snap=await col(c.bid,'cashSessionEvents').where('financialPosting.status','==','pending').limit(100).get();
   const events=snap.docs.map(x=>({id:x.id,...x.data()})).filter(e=>e.businessId===c.bid&&gen(e)===gen(c.business)&&['movement','closing_withdrawal','regularization'].includes(e.type)&&(c.owner||c.member.spaceAccess==='all'||c.member.allowedSpaceIds?.includes(e.spaceId)))
    .slice(0,50).map(e=>({id:e.id,type:e.type,movementType:e.movementType||null,component:e.component||null,direction:e.direction||null,sessionId:e.sessionId,spaceId:e.spaceId,registerId:e.registerId,amountCents:e.amountCents,reason:e.reason,actorName:e.actorName,createdAt:iso(e.createdAt),financialPosting:e.financialPosting}));
   return{events};
  },

  // Regularização financeira de uma divergência JÁ aprovada: decisão explícita do responsável pelo Financeiro.
  // A divergência continua registrada no fechamento; aqui só se prepara UM lançamento (despesa "Quebra de caixa"
  // ou receita "Sobra de caixa") na conta escolhida, com identificador determinístico, lançado pelo serviço
  // existente do Financeiro e conferido por posting_confirm. Valor e sentido vêm do instantâneo, nunca do aparelho.
  async regularize(request){
   return db.runTransaction(async tx=>{
    const d=request.data||{},c=await context(tx,request,null,{write:true});
    needs(c,'approve','Somente o responsável pelo Financeiro registra regularizações.');
    const {session}=await loadSession(tx,c,d.sessionId),component=['closing','opening'].includes(d.component)?d.component:fail('Informe se a regularização é da abertura ou do fechamento.','cash-regularize','invalid-argument');
    if(session.status!=='closed')fail('Regularize depois do fechamento.','cash-regularize');
    if(session.reviewStatus==='pending')fail('Aprove a divergência antes de regularizar.','cash-regularize-unapproved');
    const differenceCents=component==='opening'?Number(session.opening?.differenceCents||0):Number((session.closure?.conference?.lines||[]).find(l=>l.key==='cash')?.differenceCents||0);
    if(!Number.isSafeInteger(differenceCents)||!differenceCents)fail('Não há diferença de dinheiro para regularizar.','cash-regularize-none');
    const reason=text(d.reason,200);if(reason.length<3)fail('Explique a regularização.','cash-reason-required','invalid-argument');
    const space=(await tx.get(db.doc(`financialSpaces/${session.spaceId}`))).data();
    const account=await accountExists(tx,{...space,id:session.spaceId},modelCall(()=>({id:validId(d.account?.id,'Conta'),homeSpaceId:validId(d.account?.homeSpaceId,'Espaço da conta'),name:text(d.account?.name,80)||'Conta'})));
    const eventId=`adj_${component}_${hash([c.bid,session.id]).slice(0,40)}`,direction=differenceCents<0?'out':'in',amountCents=Math.abs(differenceCents);
    const {ref,existing}=await idempotent(tx,c.bid,eventId,hash({component,amountCents,direction,account:{id:account.id,homeSpaceId:account.homeSpaceId}}));
    if(existing)return{regularization:{...existing,createdAt:iso(existing.createdAt)},replayed:true};
    const at=now(),event={type:'regularization',component,sessionId:session.id,businessId:c.bid,spaceId:session.spaceId,registerId:session.registerId,amountCents,direction,differenceCents,reason,
     payloadHash:hash({component,amountCents,direction,account:{id:account.id,homeSpaceId:account.homeSpaceId}}),
     financialPosting:{status:'pending',kind:'adjustment',direction,financialId:`cashadj_${eventId}`,account},actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)};
    tx.create(ref,event);
    return{regularization:{id:eventId,...event,createdAt:at.toISOString()}};
   });
  },

  // Divergências por operador e Espaço no período (somente leitura, a partir dos instantâneos de fechamento).
  // Intervalo e ordenação no mesmo campo (openedAtIso): índice automático, nenhum índice novo.
  async divergences(request){
   const c=await db.runTransaction(tx=>context(tx,request,null)),d=request.data||{};
   needs(c,'history','Sem permissão para relatórios de caixa.');
   const from=text(d.from,30)||'0000',to=(text(d.to,30)||'9999')+'\uf8ff';
   const snap=await col(c.bid,'cashSessions').where('openedAtIso','>=',from).where('openedAtIso','<=',to).orderBy('openedAtIso','desc').limit(500).get();
   const rows=new Map();
   for(const s of snap.docs.map(x=>({id:x.id,...x.data()}))){
    if(gen(s)!==gen(c.business)||!(c.owner||c.member.spaceAccess==='all'||c.member.allowedSpaceIds?.includes(s.spaceId)))continue;
    if(d.spaceId&&s.spaceId!==d.spaceId)continue;
    const uid=s.closedByUid||s.openedByUid,key=`${s.spaceId}|${uid}`;
    if(!rows.has(key))rows.set(key,{spaceId:s.spaceId,spaceName:s.spaceName,operatorUid:uid,operatorName:s.closedByName||s.openedByName,sessions:0,open:0,shortCents:0,overCents:0,otherNetCents:0,openingDiffCents:0,divergentSessions:0,pendingReview:0,approved:0});
    const r=rows.get(key),lines=s.closure?.conference?.lines||[],cash=Number(lines.find(l=>l.key==='cash')?.differenceCents||0),other=lines.filter(l=>l.key!=='cash').reduce((sum,l)=>sum+Number(l.differenceCents||0),0);
    r.sessions+=1;if(s.status==='open')r.open+=1;
    if(cash<0)r.shortCents+=-cash;else r.overCents+=cash;
    r.otherNetCents+=other;r.openingDiffCents+=Number(s.opening?.differenceCents||0);
    if(s.closure?.conference?.divergenceCount>0||s.opening?.differenceCents)r.divergentSessions+=1;
    if(s.reviewStatus==='pending')r.pendingReview+=1;if(s.reviewStatus==='approved')r.approved+=1;
   }
   return{rows:[...rows.values()].sort((a,b)=>(b.shortCents+b.overCents)-(a.shortCents+a.overCents)||a.spaceName.localeCompare(b.spaceName)),truncated:snap.size>=500};
  },

  async attach(request){
   if(!bucket)fail('Anexos indisponíveis neste ambiente.','cash-attachments');
   const d=request.data||{},operationId=opId(d.operationId),mimeType=String(d.mimeType||''),ext=MIME[mimeType];
   if(!ext)fail('Envie JPG, PNG, WebP ou PDF.','cash-attachment-type','invalid-argument');
   if(typeof d.dataBase64!=='string'||d.dataBase64.length>MAX_ATTACHMENT_BYTES*1.4)fail('Arquivo maior que 1,5 MB. Reduza a foto antes de anexar.','cash-attachment-size','invalid-argument');
   const bytes=Buffer.from(d.dataBase64,'base64');
   if(!bytes.length||bytes.length>MAX_ATTACHMENT_BYTES)fail('Arquivo vazio ou maior que 1,5 MB.','cash-attachment-size','invalid-argument');
   const sig=bytes.subarray(0,4).toString('hex'),okSig=mimeType==='image/jpeg'?sig.startsWith('ffd8'):mimeType==='image/png'?sig==='89504e47':mimeType==='application/pdf'?sig==='25504446':bytes.subarray(8,12).toString()==='WEBP';
   if(!okSig)fail('O conteúdo do arquivo não corresponde ao tipo informado.','cash-attachment-type','invalid-argument');
   const reserved=await db.runTransaction(async tx=>{
    const c=await context(tx,request,null,{write:true}),{ref,session}=await loadSession(tx,c,d.sessionId);
    if(!c.caps.approve&&!(c.caps.operate&&(session.status==='open'||own(c,session))))denied('Sem permissão para anexar comprovantes nesta sessão.');
    const eventId=`at_${hash([c.bid,session.id,operationId]).slice(0,40)}`,payloadHash=hash({lineKey:text(d.lineKey,60),size:bytes.length,mimeType,digest:createHash('sha256').update(bytes).digest('hex')});
    const {ref:eventRef,existing}=await idempotent(tx,c.bid,eventId,payloadHash);
    if(existing)return{existing};
    if(Number(session.attachmentCount||0)>=MAX_ATTACHMENTS)fail('Limite de 20 anexos por sessão.','cash-attachment-limit');
    const path=`businesses/${c.bid}/cashSessions/${session.id}/${eventId}.${ext}`,at=now();
    const event={type:'attachment',sessionId:session.id,businessId:c.bid,spaceId:session.spaceId,lineKey:text(d.lineKey,60)||null,name:text(d.name,80)||`comprovante.${ext}`,mimeType,size:bytes.length,path,payloadHash,status:'uploading',actorUid:c.uid,actorName:c.name,createdAt:at,workspaceGeneration:gen(c.business)};
    tx.create(eventRef,event);tx.update(ref,{attachmentCount:FieldValue.increment(1)});
    return{eventRef,event,eventId};
   });
   if(reserved.existing)return{attachment:{id:reserved.existing.id,name:reserved.existing.name,lineKey:reserved.existing.lineKey,size:reserved.existing.size},replayed:true};
   await bucket().file(reserved.event.path).save(bytes,{contentType:mimeType,resumable:false,metadata:{cacheControl:'private, max-age=0'}});
   await reserved.eventRef.update({status:'stored'});
   return{attachment:{id:reserved.eventId,name:reserved.event.name,lineKey:reserved.event.lineKey,size:reserved.event.size,mimeType}};
  },

  async attachment_get(request){
   if(!bucket)fail('Anexos indisponíveis neste ambiente.','cash-attachments');
   const c=await db.runTransaction(tx=>context(tx,request,null)),d=request.data||{};
   const event=(await col(c.bid,'cashSessionEvents').doc(validId(d.eventId,'Anexo')).get()).data();
   if(!event||event.type!=='attachment'||event.businessId!==c.bid||event.status!=='stored')fail('Anexo não encontrado.','cash-attachment','not-found');
   const session=(await col(c.bid,'cashSessions').doc(event.sessionId).get()).data();
   if(!c.owner&&c.member.spaceAccess!=='all'&&!c.member.allowedSpaceIds?.includes(event.spaceId))denied('Espaço não autorizado.');
   if(!c.caps.history&&!(session&&own(c,session)))denied('Sem permissão para este anexo.');
   const [bytes]=await bucket().file(event.path).download();
   return{name:event.name,mimeType:event.mimeType,dataBase64:bytes.toString('base64')};
  },
 };

 async function command(request){
  const kind=String(request.data?.kind||'');
  if(!Object.hasOwn(handlers,kind))throw new HttpsError('invalid-argument','Operação de caixa desconhecida.');
  return handlers[kind](request);
 }
 return{command,handlers};
}

module.exports={cashRegisterService};
