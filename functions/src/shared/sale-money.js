(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SaleMoney=api;
})(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  const POLICY='unit4-total-cent-v1';
  const DISCOUNT_POLICY='line-discounts-cent-v2';
  const QUANTITY_SCALE=1000000n, RAW_PER_CENT=100000000n, PERCENT_SCALE=10000n;
  const fail=()=>{throw new Error('Confira quantidades e preços: use até quatro casas decimais no preço e seis na quantidade. Nenhuma venda foi registrada.');};
  function scaled(value,places){
    if(typeof value!=='number'||!Number.isFinite(value)||value<0)fail();
    const match=String(value).match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);if(!match)fail();
    const fraction=match[2]||'',exponent=Number(match[3]||0),shift=places+exponent-fraction.length;
    if(Math.abs(shift)>24)fail();
    let n=BigInt(match[1]+fraction);
    if(shift>=0)n*=10n**BigInt(shift);
    else{const divisor=10n**BigInt(-shift);if(n%divisor)fail();n/=divisor;}
    if(n>BigInt(Number.MAX_SAFE_INTEGER))fail();return n;
  }
  const safe=n=>{if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))fail();return Number(n);};
  const round=(n,d)=>(n+d/2n)/d;
  function summarize(items){
    if(!Array.isArray(items)||!items.length||items.length>200)fail();
    const divisor=RAW_PER_CENT;
    const raw=items.map((item,index)=>{
      const q=scaled(item.quantidade??item.quantity,6),u=scaled(item.precoFinalUnitario??item.precoUnitario??item.unitPriceSnapshot,4);
      if(!q||q>1000000n*1000000n)fail();
      return{index,raw:q*u,unit4:safe(u),quantity6:safe(q)};
    });
    const sum=raw.reduce((n,i)=>n+i.raw,0n),totalCents=safe(round(sum,divisor));
    const lines=raw.map(i=>({index:i.index,unit4:i.unit4,quantity6:i.quantity6,totalCents:safe(i.raw/divisor)}));
    let remaining=totalCents-lines.reduce((n,i)=>n+i.totalCents,0);
    // Stable largest-remainder allocation. Line cents always add to sale cents.
    const order=[...raw].sort((a,b)=>{const x=a.raw%divisor,y=b.raw%divisor;return x===y?a.index-b.index:x>y?-1:1;});
    for(let i=0;i<remaining;i++)lines[order[i].index].totalCents++;
    return{policy:POLICY,totalCents,lines};
  }
  function discountIntent(intent,general=false){
    if(intent==null)return null;
    const types=general?['percent','amount','total']:['percent','amount'];
    if(typeof intent!=='object'||Array.isArray(intent)||Object.keys(intent).length!==2||
      !Object.hasOwn(intent,'type')||!Object.hasOwn(intent,'value')||!types.includes(intent.type)||
      !Number.isSafeInteger(intent.value)||intent.value<0||
      (intent.type==='percent'&&intent.value>Number(PERCENT_SCALE)))throw Error('Desconto inválido.');
    return {type:intent.type,value:intent.value};
  }
  function allocateDiscounts(items,general=null){
    if(!Array.isArray(items)||!items.length||items.length>200)fail();
    const base=summarize(items.map(item=>({
      quantidade:item.quantidade??item.quantity,
      precoFinalUnitario:item.precoBaseUnitario??item.precoOriginal,
    })));
    const intents=items.map(item=>discountIntent(item.descontoItem));
    const lines=base.lines.map((line,index)=>{
      const intent=intents[index],baseCents=line.totalCents;
      let itemDiscountCents=0;
      if(intent?.type==='percent'){
        itemDiscountCents=safe(round(BigInt(baseCents)*BigInt(intent.value),PERCENT_SCALE));
      }else if(intent?.type==='amount'){
        if(BigInt(intent.value)*100n>BigInt(line.unit4))throw Error('Desconto por unidade supera o preço do item.');
        // Exact quantity x unit cents can round up even when this line did not
        // receive the rounding cent of the gross sale.
        itemDiscountCents=Math.min(baseCents,safe(round(BigInt(line.quantity6)*BigInt(intent.value),QUANTITY_SCALE)));
      }
      return {...line,baseCents,itemDiscountCents,generalDiscountCents:0,totalCents:baseCents-itemDiscountCents};
    });
    const itemCents=lines.reduce((sum,line)=>sum+line.itemDiscountCents,0);
    const eligibleCents=base.totalCents-itemCents;
    const normalizedGeneral=discountIntent(general,true);
    let generalCents=0;
    if(normalizedGeneral){
      const {type,value}=normalizedGeneral;
      generalCents=type==='percent'?safe(round(BigInt(eligibleCents)*BigInt(value),PERCENT_SCALE)):
        type==='total'?eligibleCents-value:value;
      if(generalCents<0||generalCents>eligibleCents)throw Error('Desconto geral ou total supera o subtotal após os descontos por produto.');
    }
    if(generalCents){
      const divisor=BigInt(eligibleCents);
      const ordered=lines.map(line=>{
        const share=BigInt(line.totalCents)*BigInt(generalCents);
        line.generalDiscountCents=safe(share/divisor);
        return {line,remainder:share%divisor};
      }).sort((a,b)=>a.remainder===b.remainder?a.line.index-b.line.index:a.remainder>b.remainder?-1:1);
      const remaining=generalCents-lines.reduce((sum,line)=>sum+line.generalDiscountCents,0);
      for(let index=0;index<remaining;index++)ordered[index].line.generalDiscountCents++;
    }
    for(const line of lines){
      line.totalCents-=line.generalDiscountCents;
      if(line.totalCents!==line.baseCents)line.unit4=safe(round(BigInt(line.totalCents)*RAW_PER_CENT,BigInt(line.quantity6)));
      // V242.15 prints quantity × unit. The quotient keeps this within
      // the canonical cent even when four unit decimals would lose cents.
      line.receiptUnit=line.totalCents/100/(line.quantity6/Number(QUANTITY_SCALE));
    }
    return {policy:DISCOUNT_POLICY,totalCents:eligibleCents-generalCents,lines,
      discountBreakdown:{general:normalizedGeneral,baseCents:base.totalCents,itemCents,generalCents}};
  }
  function assertDiscountSale(sale,{requireReceiptUnit=false}={}){
    const declared=sale.discountBreakdown;
    const mismatch=()=>{throw Error('Valores ou descontos da venda não correspondem aos itens.');};
    if(!declared||Array.isArray(declared)||Object.keys(declared).length!==4||
      !Object.hasOwn(declared,'general')||declared.general===undefined)mismatch();
    const result=allocateDiscounts(sale.itens,declared.general),expected=result.discountBreakdown;
    if(result.totalCents===0)throw Error('O total da venda após os descontos precisa ser maior que zero.');
    if(declared.baseCents!==expected.baseCents||declared.itemCents!==expected.itemCents||
      declared.generalCents!==expected.generalCents||safe(scaled(sale.valorFinal??sale.valorTotal,2))!==result.totalCents||
      (sale.valorTotal!==undefined&&safe(scaled(sale.valorTotal,2))!==result.totalCents)||
      safe(scaled(sale.subtotalOriginal,2))!==expected.baseCents||
      safe(scaled(sale.descontoTotal,2))!==expected.itemCents+expected.generalCents)mismatch();
    for(const line of result.lines){
      const item=sale.itens[line.index];
      if((item.precoFinalUnitario!==line.receiptUnit&&(requireReceiptUnit||item.precoFinalUnitario!==line.unit4/10000))||
        safe(scaled(item.subtotalOriginal,2))!==line.baseCents||
        safe(scaled(item.subtotalFinal,2))!==line.totalCents||
        (item.descontoItemCents===undefined?0:item.descontoItemCents)!==line.itemDiscountCents||
        (item.descontoGeralCents===undefined?0:item.descontoGeralCents)!==line.generalDiscountCents)mismatch();
    }
    return result;
  }
  function assertSale(sale,options){
    if(sale.monetaryPolicy===DISCOUNT_POLICY)return assertDiscountSale(sale,options);
    if(sale.monetaryPolicy!==POLICY)throw Error('Política monetária desconhecida.');
    const result=summarize(sale.itens),declared=safe(scaled(sale.valorFinal??sale.valorTotal,2));
    if(result.totalCents!==declared)throw Error('Total não corresponde aos itens.');
    if(sale.valorTotal!==undefined&&safe(scaled(sale.valorTotal,2))!==declared)throw Error('Totais monetários divergentes.');
    for(const line of result.lines){const item=sale.itens[line.index];if(item.subtotalFinal!==undefined&&safe(scaled(item.subtotalFinal,2))!==line.totalCents)throw Error('Subtotal não corresponde à alocação monetária.');}
    return result;
  }
  function canonicalItems(items){const result=summarize(items);return{...result,items:items.map((item,n)=>({...item,precoFinalUnitario:result.lines[n].unit4/10000,subtotalFinal:result.lines[n].totalCents/100}))};}
  return{POLICY,DISCOUNT_POLICY,summarize,allocateDiscounts,assertSale,canonicalItems};
});
