'use strict';
// Fase 2 do Controle de Caixa: destino da receita automática por forma de pagamento.
// Regras:
//  - Só vale com financialSpaces/{s}.automation.incomeRouting.enabled e para operações a partir de effectiveAt
//    (gravado pelo servidor). Antes disso, e com a opção desligada, a receita vai para a conta padrão do Espaço.
//  - O destino é decidido UMA vez, na criação da receita, e fica gravado nela (financialAccountId + incomeRouting).
//    Mudanças posteriores de configuração não movem receitas; o estorno usa sempre a conta da receita original.
//  - Venda retroativa nunca vai para a carteira de um caixa (o dinheiro não passou pela gaveta do dia).
//  - Destino ausente, desativado ou conta indisponível: próximo candidato, com o motivo registrado em fallbacks.
// O mesmo código serve à projeção (leituras na transação) e à simulação (leituras diretas, sem gravar nada).
const Model=require('../shared/cash-register');

const METHODS=['cash','pix','debit_card','credit_card','transfer','other'];
const text=value=>String(value??'').trim();
const accountRef=value=>value&&typeof value==='object'&&text(value.accountId)?{accountId:text(value.accountId),homeSpaceId:text(value.homeSpaceId)||null}:null;

function normalizeRouting(raw){
  if(!raw||typeof raw!=='object')return null;
  const byMethod={};
  for(const method of METHODS)byMethod[method]=accountRef(raw.byMethod?.[method]);
  return{version:1,enabled:raw.enabled===true,effectiveAt:text(raw.effectiveAt)||null,revision:Number.isSafeInteger(raw.revision)?raw.revision:0,byMethod};
}
// Venda retroativa usa o instante em que foi registrada, como a regra de ativação do Financeiro.
function routingApplies(routing,source,occurredAt){
  if(!routing?.enabled||!routing.effectiveAt)return false;
  const at=Date.parse(source?.recordingMode==='prior_sale'?source.registeredAt:occurredAt),cut=Date.parse(routing.effectiveAt);
  return Number.isFinite(at)&&Number.isFinite(cut)&&at>=cut;
}
// Mesma regra de acesso que o projetor aplica hoje à conta padrão.
function accountAllows(account,homeSpaceId,space){
  if(!account||account.active===false||text(account.ownerUid)!==text(space.ownerUid))return false;
  const mode=text(account.accessMode)||'single_space',allowed=Array.isArray(account.allowedFinancialSpaceIds)?account.allowedFinancialSpaceIds.map(text):[];
  return mode==='all_spaces'||(mode==='selected_spaces'&&allowed.includes(space.id))||(mode==='single_space'&&(text(account.defaultFinancialSpaceId)||homeSpaceId)===space.id);
}
function instrumentFor(sourceType,source){
  if(sourceType==='sale_receipt')return Model.saleInstrument(source);
  if(sourceType==='customer_payment')return Model.paymentInstrument(source);
  return null;
}
function methodKeyFor(paymentMethodId,instrument){
  if(instrument?.kind==='cash')return'cash';
  if(instrument?.kind==='pix')return'pix';
  if(instrument?.kind==='card'&&instrument.cardKind==='debit')return'debit_card';
  if(instrument?.kind==='card'&&instrument.cardKind==='credit')return'credit_card';
  return METHODS.includes(paymentMethodId)?paymentMethodId:'other';
}

// get(ref) devolve um snapshot: transaction.get na projeção, ref.get() na simulação.
async function resolveIncomeDestination({db,get,businessId,space,source={},sourceType,paymentMethodId,occurredAt,defaultAccount={}}){
  const routing=normalizeRouting(space?.automation?.incomeRouting);
  if(!routingApplies(routing,source,occurredAt))return null;
  const instrument=instrumentFor(sourceType,source),methodKey=methodKeyFor(paymentMethodId,instrument),ctx=source.cashRegister||{},fallbacks=[],candidates=[];
  let settings;
  const cashSettings=async()=>{
    if(settings===undefined){const snap=await get(db.doc(`businesses/${businessId}/cashSettings/${space.id}`));settings=snap.exists?snap.data():null;}
    return settings;
  };
  const fromConfig=async(list,id,rule,label,extra={})=>{
    const item=((await cashSettings())?.[list]||[]).find(x=>x?.id===id);
    if(!item)return fallbacks.push(`${label}-missing`);
    if(item.active===false)return fallbacks.push(`${label}-inactive`);
    if(!item.account?.id)return fallbacks.push(`${label}-without-account`);
    candidates.push({rule,accountId:item.account.id,homeSpaceId:item.account.homeSpaceId,...extra});
  };
  if(methodKey==='cash'&&instrument){
    if(source.recordingMode==='prior_sale')fallbacks.push('retroactive-not-in-drawer');
    else if(text(ctx.sessionId)){
      const snap=await get(db.doc(`businesses/${businessId}/cashSessions/${text(ctx.sessionId)}`)),session=snap.exists?snap.data():null;
      if(!session)fallbacks.push('session-missing');
      else if(session.businessId!==businessId||session.spaceId!==space.id||(session.workspaceGeneration??0)!==(source.workspaceGeneration??0))fallbacks.push('session-mismatch');
      else if(!session.cashAccount?.id)fallbacks.push('session-without-wallet');
      else candidates.push({rule:'register_wallet',accountId:session.cashAccount.id,homeSpaceId:session.cashAccount.homeSpaceId,sessionId:snap.id});
    }
  }
  if(methodKey==='pix'&&text(ctx.pixDestinationId))await fromConfig('pixDestinations',text(ctx.pixDestinationId),'pix_destination','pix-destination',{pixDestinationId:text(ctx.pixDestinationId)});
  if(['debit_card','credit_card'].includes(methodKey)&&instrument?.kind==='card'&&!['none','integrated'].includes(instrument.terminalId))
    await fromConfig('terminals',instrument.terminalId,'terminal','terminal',{terminalId:instrument.terminalId});
  if(routing.byMethod[methodKey])candidates.push({rule:'method_default',...routing.byMethod[methodKey]});
  const snapshots=new Map(),audit=extra=>({version:1,instrument:instrument?.key||methodKey,methodKey,routingRevision:routing.revision,effectiveAt:routing.effectiveAt,...extra,fallbacks:[...fallbacks]});
  for(const candidate of candidates){
    const home=text(candidate.homeSpaceId)||space.id,ref=db.doc(`financialSpaces/${home}/financialAccounts/${candidate.accountId}`),snap=await get(ref);
    snapshots.set(ref.path,snap);
    if(accountAllows(snap.exists?snap.data():null,home,space)){
      const {rule,accountId,homeSpaceId:_home,...ids}=candidate;
      return{accountId,homeSpaceId:home,snapshots,audit:audit({rule,...ids})};
    }
    fallbacks.push(`${candidate.rule}-account-unavailable`);
  }
  if(!routing.byMethod[methodKey])fallbacks.push('method-default-missing');
  return{accountId:text(defaultAccount.id)||null,homeSpaceId:text(defaultAccount.homeSpaceId)||null,snapshots,audit:audit({rule:'space_default'})};
}

module.exports={METHODS,normalizeRouting,routingApplies,accountAllows,methodKeyFor,resolveIncomeDestination};
