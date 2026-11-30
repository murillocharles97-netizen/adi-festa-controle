'use strict';

const SaleMoney=require('../shared/sale-money');

function enabledFor(businessId,generation){
  return Boolean(businessId) &&
    (process.env.VECONI_ITEM_DISCOUNT_SCOPE?.split(',').some(entry=>entry.trim()===`${businessId}:${generation}`) ?? false);
}

function enabledForTerminal(businessId,generation){
  return enabledFor(businessId,generation)&&
    process.env.VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE===`${businessId}:${generation}`;
}

function matchesTerminalDraft(sale,draft){
  if(sale?.monetaryPolicy!==SaleMoney.DISCOUNT_POLICY&&draft?.monetaryPolicy!==SaleMoney.DISCOUNT_POLICY)return true;
  if(sale?.monetaryPolicy!==draft?.monetaryPolicy)return false;
  const snapshot=value=>{
    const quote=SaleMoney.assertSale(value,{requireReceiptUnit:true});
    return [quote.discountBreakdown,value.clienteId||null,...value.itens.map((item,index)=>[
      item.produtoId,item.variantId||null,quote.lines[index],item.descontoItem?.type??null,item.descontoItem?.value??null,
    ])];
  };
  try{return JSON.stringify(snapshot(sale))===JSON.stringify(snapshot(draft));}
  catch{return false;}
}

module.exports={enabledFor,enabledForTerminal,matchesTerminalDraft};
