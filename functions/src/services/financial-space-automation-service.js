'use strict';
// V240: server-validated, reversible configuration of a financial space's
// automatic income. The financial space and the sales space are the SAME
// document (financialSpaces/{spaceId}); income projectors already route each
// sale/payment by its own spaceId, so linking never moves revenue between
// spaces and never imports events that happened before the activation instant.
const {createHash}=require('node:crypto');
const {HttpsError}=require('firebase-functions/v2/https');
const {FieldValue}=require('firebase-admin/firestore');
const {METHODS,normalizeRouting,resolveIncomeDestination}=require('./income-routing');

const ID=/^[A-Za-z0-9_-]{1,128}$/;
const OP=/^[A-Za-z0-9_:-]{8,160}$/;
const fail=(code,message,reason)=>{throw new HttpsError(code,message,reason?{reason}:undefined);};
const text=v=>String(v??'').trim();
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const bool=(v,name)=>{if(typeof v!=='boolean')fail('invalid-argument',`Informe ${name}.`,'invalid-flag');return v;};
const canonicalAutomation=a=>a&&typeof a==='object'?{
  enabled:a.enabled===true,linkedBusinessId:text(a.linkedBusinessId)||null,linkedSalesSpaceId:text(a.linkedSalesSpaceId)||null,
  activatedAt:text(a.activatedAt)||null,
  defaultIncomeFinancialAccountId:text(a.defaultIncomeFinancialAccountId)||null,
  defaultIncomeFinancialAccountHomeSpaceId:text(a.defaultIncomeFinancialAccountHomeSpaceId)||null,
  autoIncome:{sales:a.autoIncome?.sales===true,customerPayments:a.autoIncome?.customerPayments===true,onlineOrders:a.autoIncome?.onlineOrders===true},
  expensesManual:true,
  incomeRouting:normalizeRouting(a.incomeRouting),
}:null;

function accountAllowsSpace(account,homeSpaceId,spaceId){
  if(!account||account.active===false)return false;
  if(account.accessMode==='all_spaces')return true;
  if(account.accessMode==='selected_spaces')return Array.isArray(account.allowedFinancialSpaceIds)&&account.allowedFinancialSpaceIds.includes(spaceId);
  return (text(account.defaultFinancialSpaceId)||text(account.accountHomeSpaceId)||homeSpaceId)===spaceId;
}

function financialSpaceAutomationService(db,{now=()=>new Date()}={}){
  const spaceRef=id=>db.doc(`financialSpaces/${id}`);
  const changeRef=(id,op)=>db.doc(`financialSpaces/${id}/automationChanges/${op}`);

  function assertLinkable(space,{bid,uid,spaceId}){
    if(!space||space.id!==undefined&&space.id!==spaceId)fail('not-found','Espaço financeiro não encontrado.','space-not-found');
    if(['all','all_spaces'].includes(spaceId))fail('invalid-argument','Todos os espaços é uma visão, não um espaço real.','reserved-space');
    if(space.active===false||(space.status&&space.status!=='active'))fail('failed-precondition','Este espaço está arquivado.','space-inactive');
    if(text(space.ownerUid)!==uid)fail('permission-denied','Somente o proprietário do espaço pode vincular a automação.','space-owner-mismatch');
    const bindings=[space.businessId,space.linkedBusinessId].map(text).filter(Boolean);
    if(!bindings.length||bindings.some(v=>v!==bid))fail('permission-denied','Este espaço pertence a outra empresa.','space-business-mismatch');
    const linked=text(space.automation?.linkedBusinessId);
    if(linked&&linked!==bid)fail('permission-denied','A automação deste espaço pertence a outra empresa.','automation-business-mismatch');
    if(space.capabilities?.finance!==true)fail('failed-precondition','Ative o financeiro neste espaço antes de vincular.','finance-disabled');
    if(space.capabilities?.sales!==true)fail('failed-precondition','Este espaço não possui vendas para vincular.','sales-disabled');
  }

  async function authorize(tx,request){
    const uid=request.auth?.uid;
    if(!uid)fail('unauthenticated','Entre novamente para continuar.');
    const d=request.data||{},bid=text(d.businessId),spaceId=text(d.spaceId);
    if(!ID.test(bid)||!ID.test(spaceId))fail('invalid-argument','Empresa ou espaço inválido.','invalid-scope');
    const business=(await tx.get(db.doc(`businesses/${bid}`))).data();
    if(!business||business.deletedAt||business.status==='deleted')fail('not-found','Empresa não encontrada.','business-not-found');
    if(business.ownerId!==uid)fail('permission-denied','Somente o proprietário da empresa pode alterar a automação financeira.','owner-required');
    const snapshot=await tx.get(spaceRef(spaceId));
    const space=snapshot.exists?snapshot.data():null;
    assertLinkable(space,{bid,uid,spaceId});
    return {uid,d,bid,spaceId,space};
  }

  async function resolveAccount(tx,{space,spaceId,accountId,homeSpaceId}){
    if(!accountId)return {id:null,home:null};
    if(!ID.test(accountId)||homeSpaceId&&!ID.test(homeSpaceId))fail('invalid-argument','Conta financeira inválida.','invalid-account');
    const home=homeSpaceId||spaceId;
    if(home!==spaceId){
      const homeSpace=(await tx.get(spaceRef(home))).data();
      if(!homeSpace||text(homeSpace.ownerUid)!==text(space.ownerUid)||homeSpace.active===false)
        fail('failed-precondition','A conta escolhida não está disponível neste espaço.','account-unavailable');
    }
    const account=(await tx.get(db.doc(`financialSpaces/${home}/financialAccounts/${accountId}`))).data();
    if(!account||text(account.ownerUid||space.ownerUid)!==text(space.ownerUid)||!accountAllowsSpace(account,home,spaceId))
      fail('failed-precondition','A conta escolhida não está disponível neste espaço.','account-unavailable');
    return {id:accountId,home};
  }

  async function configure(request){
    return db.runTransaction(async tx=>{
      const {uid,d,bid,spaceId,space}=await authorize(tx,request);
      const operationId=text(d.operationId);
      if(!OP.test(operationId))fail('invalid-argument','Operação inválida.','invalid-operation');
      const revision=Number.isSafeInteger(space.automationRevision)?space.automationRevision:0;
      const revert=text(d.revertOperationId)||null;
      const intent=revert?{bid,spaceId,uid,revert}:{bid,spaceId,uid,enabled:bool(d.enabled,'se a automação fica ativa'),
        sales:bool(d.sales,'vendas pagas'),customerPayments:bool(d.customerPayments,'pagamentos de clientes'),
        onlineOrders:bool(d.onlineOrders,'pedidos online'),account:text(d.defaultIncomeFinancialAccountId)||null,
        accountHome:text(d.defaultIncomeFinancialAccountHomeSpaceId)||null};
      const requestHash=hash(intent);
      const existing=(await tx.get(changeRef(spaceId,operationId))).data();
      if(existing){
        if(existing.requestHash!==requestHash||existing.actorUid!==uid||existing.businessId!==bid)
          fail('already-exists','Este identificador pertence a outra alteração. Nada foi modificado.','operation-reused');
        return {...existing.result,replayed:true};
      }
      if(!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision!==revision)
        fail('aborted','A automação foi alterada em outro aparelho. Abra novamente e revise.','revision-changed');
      const before=space.automation===undefined?null:space.automation;
      const at=now().toISOString();
      let after;
      if(revert){
        if(!OP.test(revert))fail('invalid-argument','Operação inválida.','invalid-operation');
        const target=(await tx.get(changeRef(spaceId,revert))).data();
        if(!target||target.businessId!==bid||target.kind!=='configure')fail('not-found','Alteração não encontrada.','change-not-found');
        if(target.revisionAfter!==revision)fail('failed-precondition','Somente a última alteração pode ser desfeita.','not-latest-change');
        after=target.before;
        if(after){const {incomeRouting:_old,...rest}=after;after=before?.incomeRouting?{...rest,incomeRouting:before.incomeRouting}:rest;}
        // Turning automation back on never reuses an old instant (no backfill).
        if(after?.enabled===true&&canonicalAutomation(before)?.enabled!==true)after={...after,activatedAt:at};
      }else{
        const current=canonicalAutomation(before)||{enabled:false,activatedAt:null};
        const acc=await resolveAccount(tx,{space,spaceId,accountId:intent.account,homeSpaceId:intent.accountHome});
        // A new activation instant whenever automation turns on: events that
        // happened while it was off (or before it existed) are never imported.
        const activatedAt=intent.enabled?(current.enabled?current.activatedAt||at:at):current.activatedAt||null;
        after={enabled:intent.enabled,linkedBusinessId:bid,linkedSalesSpaceId:spaceId,activatedAt,
          defaultIncomeFinancialAccountId:acc.id,defaultIncomeFinancialAccountHomeSpaceId:acc.home,
          autoIncome:{sales:intent.sales,customerPayments:intent.customerPayments,onlineOrders:intent.onlineOrders},
          expensesManual:true,configuredBy:uid,configuredAt:at,automationVersion:1,
          // O destino por forma de pagamento tem configuração e revisão próprias: preservado aqui.
          ...(before?.incomeRouting?{incomeRouting:before.incomeRouting}:{})};
      }
      const result={status:'confirmed',operationId,businessId:bid,spaceId,revision:revision+1,automation:canonicalAutomation(after)};
      tx.set(changeRef(spaceId,operationId),{operationId,kind:revert?'revert':'configure',businessId:bid,spaceId,actorUid:uid,
        requestHash,before,after,revisionBefore:revision,revisionAfter:revision+1,createdAt:at,result});
      tx.update(spaceRef(spaceId),{automation:after===null?FieldValue.delete():after,automationRevision:revision+1,automationLastOperationId:revert?FieldValue.delete():operationId,updatedAt:FieldValue.serverTimestamp()});
      return result;
    });
  }

  async function read(request){
    return db.runTransaction(async tx=>{
      const {bid,spaceId,space}=await authorize(tx,request);
      return {businessId:bid,spaceId,revision:Number.isSafeInteger(space.automationRevision)?space.automationRevision:0,
        automation:canonicalAutomation(space.automation),type:space.type||null};
    });
  }
  // --- Fase 2: destino da receita por forma de pagamento (somente o proprietário) ---------------------------
  async function configureRouting(request){
    return db.runTransaction(async tx=>{
      const {uid,d,bid,spaceId,space}=await authorize(tx,request);
      const operationId=text(d.operationId);
      if(!OP.test(operationId))fail('invalid-argument','Operação inválida.','invalid-operation');
      if(canonicalAutomation(space.automation)?.enabled!==true)fail('failed-precondition','Ative a receita automática deste Espaço antes de escolher destinos.','automation-disabled');
      const current=normalizeRouting(space.automation?.incomeRouting)||{enabled:false,effectiveAt:null,revision:0,byMethod:{}};
      const input=d.byMethod&&typeof d.byMethod==='object'?d.byMethod:{};
      const intent={bid,spaceId,uid,enabled:bool(d.enabled,'se o destino por forma de pagamento fica ativo'),effectiveAt:text(d.effectiveAt)||null,
        byMethod:Object.fromEntries(METHODS.map(m=>[m,text(input[m]?.accountId)?{accountId:text(input[m].accountId),homeSpaceId:text(input[m].homeSpaceId)||null}:null]))};
      const requestHash=hash(intent),changeId=`routing_${operationId}`,existing=(await tx.get(changeRef(spaceId,changeId))).data();
      if(existing){
        if(existing.requestHash!==requestHash||existing.actorUid!==uid||existing.businessId!==bid)fail('already-exists','Este identificador pertence a outra alteração. Nada foi modificado.','operation-reused');
        return {...existing.result,replayed:true};
      }
      if(!Number.isSafeInteger(d.expectedRoutingRevision)||d.expectedRoutingRevision!==current.revision)
        fail('aborted','Os destinos foram alterados em outro aparelho. Abra novamente e revise.','routing-revision-changed');
      const byMethod={};
      for(const m of METHODS){
        const r=intent.byMethod[m];
        if(!r){byMethod[m]=null;continue;}
        const acc=await resolveAccount(tx,{space,spaceId,accountId:r.accountId,homeSpaceId:r.homeSpaceId});
        byMethod[m]={accountId:acc.id,homeSpaceId:acc.home};
      }
      const at=now().toISOString(),nowMs=Date.parse(at);
      // Data de corte: gravada pelo servidor, nunca no passado. Ao ligar vale agora ou a data futura pedida (até 90 dias);
      // enquanto ligado ela não muda. Receitas anteriores à data de corte nunca são redistribuídas.
      let effectiveAt=current.enabled?current.effectiveAt:null;
      if(intent.enabled&&!current.enabled){
        const asked=intent.effectiveAt?Date.parse(intent.effectiveAt):nowMs;
        if(!Number.isFinite(asked)||asked>nowMs+90*864e5)fail('invalid-argument','Escolha uma data de início nos próximos 90 dias.','invalid-effective-at');
        effectiveAt=new Date(Math.max(nowMs,asked)).toISOString();
      }
      if(!intent.enabled)effectiveAt=null;
      const routing={version:1,enabled:intent.enabled,effectiveAt,revision:current.revision+1,byMethod,configuredBy:uid,configuredAt:at};
      // Caixas abertos na ativação: a sessão em andamento tem dinheiro anterior à data de corte na conta padrão.
      const openRegisters=(await tx.get(db.collection(`businesses/${bid}/cashRegisterStates`).where('spaceId','==',spaceId).limit(50))).docs.filter(x=>x.data().openSessionId).length;
      const result={status:'confirmed',operationId,businessId:bid,spaceId,routing:normalizeRouting(routing),openRegisters};
      tx.set(changeRef(spaceId,changeId),{operationId:changeId,kind:'routing',businessId:bid,spaceId,actorUid:uid,requestHash,before:space.automation?.incomeRouting||null,after:routing,createdAt:at,result});
      tx.update(spaceRef(spaceId),{'automation.incomeRouting':routing,updatedAt:FieldValue.serverTimestamp()});
      return result;
    });
  }

  // Modo de simulação: para as receitas automáticas recentes, mostra onde cada uma CAIU e onde CAIRIA com os
  // destinos informados (ou os atuais). Somente leitura: nada é gravado, nenhuma receita é movida.
  async function previewRouting(request){
    const {d,bid,spaceId,space}=await db.runTransaction(tx=>authorize(tx,request));
    const fromMs=Date.parse(text(d.from)||'')||Date.parse(now().toISOString())-7*864e5,from=new Date(fromMs).toISOString();
    const base=normalizeRouting(space.automation?.incomeRouting)||{revision:0,byMethod:{}};
    const proposed=d.byMethod&&typeof d.byMethod==='object'?Object.fromEntries(METHODS.map(m=>[m,text(d.byMethod[m]?.accountId)?{accountId:text(d.byMethod[m].accountId),homeSpaceId:text(d.byMethod[m].homeSpaceId)||null}:null])):base.byMethod;
    const simulated={...space,id:spaceId,automation:{...space.automation,incomeRouting:{enabled:true,effectiveAt:'1970-01-01T00:00:00.000Z',revision:base.revision,byMethod:proposed}}};
    const defaultAccount={id:space.automation?.defaultIncomeFinancialAccountId||null,homeSpaceId:space.automation?.defaultIncomeFinancialAccountHomeSpaceId||null};
    const snap=await db.collection(`financialSpaces/${spaceId}/entries`).where('sortAt','>=',from).orderBy('sortAt','desc').limit(200).get();
    const kinds={sale_receipt:'sales',customer_payment:'payments',exchange_receipt:'saleExchanges'},rows=[],byAccount=new Map(),fallbacks={};
    let reads=1+snap.size;
    for(const doc of snap.docs){
      const e=doc.data();
      if(!kinds[e.sourceType]||e.direction!=='in'||e.autoGenerated!==true)continue;
      const source=await db.doc(`businesses/${bid}/${kinds[e.sourceType]}/${e.sourceId}`).get();reads+=1;
      if(!source.exists)continue;
      const r=await resolveIncomeDestination({db,get:ref=>{reads+=1;return ref.get();},businessId:bid,space:simulated,source:source.data(),sourceType:e.sourceType,paymentMethodId:e.paymentMethod,occurredAt:e.occurredAt,defaultAccount});
      const now_=e.financialAccountId||null,would=(r?r.accountId:defaultAccount.id)||null,cents=Number(e.amountCents||0)-Number(e.reversedAmountCents||0);
      for(const [id,key] of [[now_,'currentCents'],[would,'wouldCents']]){const row=byAccount.get(id||'')||{accountId:id,currentCents:0,wouldCents:0};row[key]+=cents;byAccount.set(id||'',row);}
      for(const f of r?.audit?.fallbacks||[])fallbacks[f]=(fallbacks[f]||0)+1;
      if(rows.length<60)rows.push({entryId:doc.id,occurredAt:e.occurredAt,amountCents:cents,paymentMethod:e.paymentMethod,currentAccountId:now_,wouldAccountId:would,rule:r?.audit?.rule||null,fallbacks:r?.audit?.fallbacks||[],changes:now_!==would});
    }
    return {spaceId,from,count:rows.length,rows,byAccount:[...byAccount.values()],fallbacks,truncated:snap.size>=200,reads,
      note:'Simulação: nenhuma receita foi movida. Receitas anteriores à data de corte permanecem onde estão.'};
  }

  async function routingCommand(request){
    const kind=text(request.data?.kind);
    if(kind==='configure')return configureRouting(request);
    if(kind==='preview')return previewRouting(request);
    if(kind==='read')return read(request);
    fail('invalid-argument','Operação desconhecida.','invalid-kind');
  }
  return {configure,read,assertLinkable,canonicalAutomation,configureRouting,previewRouting,routingCommand};
}
module.exports={financialSpaceAutomationService,accountAllowsSpace};
