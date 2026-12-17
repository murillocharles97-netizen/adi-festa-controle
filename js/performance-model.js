(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./exchange-economics'):root.ExchangeEconomics);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.PerformanceModel=api;
})(typeof window==='undefined'?globalThis:window,function(ExchangeEconomics){
  'use strict';
  const DAY=86400000,DEFAULT_ZONE='America/Sao_Paulo';
  const number=v=>Number.isFinite(Number(v))?Number(v):0;
  const cents=v=>Math.round(number(v)*100);
  const date=v=>v?.toDate?v.toDate():v?.seconds!==undefined?new Date(v.seconds*1000):new Date(v);
  const formats=new Map();
  function parts(value,zone=DEFAULT_ZONE){
    if(!formats.has(zone))formats.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}));
    const d=date(value);if(!Number.isFinite(d.getTime()))return null;
    return Object.fromEntries(formats.get(zone).formatToParts(d).map(x=>[x.type,x.value]));
  }
  const day=(v,z)=>{const p=parts(v,z);return p?`${p.year}-${p.month}-${p.day}`:null;};
  const shift=(key,n)=>new Date(Date.parse(`${key}T12:00:00Z`)+n*DAY).toISOString().slice(0,10);
  function midnight(key,zone=DEFAULT_ZONE){
    const target=Date.parse(`${key}T00:00:00Z`);let value=target;
    for(let n=0;n<4;n++){const p=parts(value,zone),represented=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:00:00Z`);value+=target-represented;}
    return new Date(value).toISOString();
  }
  function range(period='30d',now=new Date(),custom={},zone=DEFAULT_ZONE){
    const today=day(now,zone);let end=today,start=today;
    if(/^\d+d$/.test(period))start=shift(today,1-Number(period.slice(0,-1)));
    if(period==='yesterday')start=end=shift(today,-1);
    if(period==='month')start=today.slice(0,7)+'-01';
    if(period==='previous'){end=shift(today.slice(0,7)+'-01',-1);start=end.slice(0,7)+'-01';}
    if(period==='year')start=today.slice(0,4)+'-01-01';
    if(period==='custom'){start=custom.start;end=custom.end;}
    const valid=k=>/^\d{4}-\d{2}-\d{2}$/.test(k||'')&&!Number.isNaN(Date.parse(k))&&new Date(k).toISOString().slice(0,10)===k;
    if(!valid(start)||!valid(end)||start>end)throw Error('Informe um intervalo de datas válido.');
    const days=Math.round((Date.parse(end)-Date.parse(start))/DAY)+1;
    if(days>366)throw Error('Selecione até 366 dias por análise.');
    const previousEnd=shift(start,-1),previousStart=shift(start,-days);
    return{start,end,days,previousStart,previousEnd,zone,from:midnight(previousStart,zone),to:midnight(shift(end,1),zone),granularity:days===1?'hour':days>100?'month':'day'};
  }
  const invalid=new Set(['cancelado','cancelada','cancelled','canceled','desfeito','desfeita','venda_desfeita','estornado','estornada','refunded']);
  function validSale(s){return s&&s.deleted!==true&&!s.deletedAt&&s.ativo!==false&&s.active!==false&&s.desfeita!==true&&!invalid.has(String(s.status||s.saleStatus||s.tipo||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());}
  const value=s=>number(s.valorFinal??s.valorTotal);
  function method(s){
    if(s.paymentIntentId||s.formaPagamento==='cartao_presencial')return{key:'integrated',name:'Maquininha integrada',origin:s.paymentMetadata?.provider||s.provider||'integrada',form:'Cartão'};
    const key=s.formaPagamento||(s.status==='fiado'?'fiado':'outros');
    return{key,name:({pix:'Pix',dinheiro:'Dinheiro',cartao:'Cartão manual',fiado:'Fiado'})[key]||'Outras formas',form:key};
  }
  const empty=()=>({revenue:0,cost:0,profit:0,count:0,quantity:0,services:0,serviceKm:0,serviceMinutes:0,fuelExecutions:0,fuelLiters:0,fuelCost:0,missingCost:0});
  // A sale is cash at checkout unless it opened credit (fiado/crediário). Credit
  // is received later through `pagamentos`; counting both would double the cash.
  const deferred=s=>method(s).key==='fiado'||Boolean(s.installmentPlan)||String(s.status||'').toLowerCase()==='fiado';
  function validPayment(p){return p&&p.deleted!==true&&!p.deletedAt&&p.ativo!==false&&p.active!==false&&String(p.tipo||'pagamento')==='pagamento'&&!p.reversedAt&&!p.estornadoEm&&!['pending','pendente','conflict','rejected','error','cancelled','superseded'].includes(String(p.status||'').toLowerCase())&&!invalid.has(String(p.status||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase());}
  // Devices first download only the most recent N payments (sync INITIAL_RECENT_LIMITS).
  const LOCAL_RECEIPT_LIMIT=200;
  // Count/oldest date are diagnostic only. This cache has no server proof of
  // full coverage: bootstrap, role changes, rejected records and gaps can all
  // leave fewer than N rows. Keep the received view explicitly partial.
  function receiptCoverage(rows,businessId,start,zone){
    let count=0,oldest=null;
    for(const p of rows||[]){if(!validPayment(p)||(p.businessId&&p.businessId!==businessId))continue;count++;const k=day(p.data||p.createdAt,zone);if(k&&(!oldest||k<oldest))oldest=k;}
    return{localCount:count,oldestDay:oldest,complete:false,reason:'local-receipts-coverage-unverified'};
  }
  const recorded=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
  const fuelOf=i=>{const f=i?.serviceFuelEstimate||i?.serviceCostSnapshot?.fuel;return f?.version===1&&recorded(f.litersEstimated)&&Number(f.litersEstimated)>=0&&recorded(f.estimatedCost)&&Number(f.estimatedCost)>=0?f:null;};
  const itemCost=i=>recorded(i.custoTotal)?cents(i.custoTotal):recorded(i.custoUnitario)?cents(number(i.custoUnitario)*number(i.quantidade??i.quantity)):null;
  // Single definition of gross profit: sold value minus the cost recorded for the
  // sale. `cached` marks rows read from the local cache, where storage.js fills an
  // absent cost with 0 (and the profit with the whole sale). That filler is not a
  // recorded cost: use the profit recorded with the sale or report it as missing.
  function saleResult(s,{cached=false}={}){
    const revenueCents=cents(value(s)),items=s.itens||s.items||[],costs=items.map(itemCost),known=costs.filter(c=>c!==null).length;
    const filler=cached&&recorded(s.custoTotal)&&Number(s.custoTotal)===0&&known===0;
    const stored=recorded(s.lucro)&&!(filler&&cents(s.lucro)===revenueCents)?cents(s.lucro):null;
    let costCents=null,source=null;
    if(recorded(s.custoTotal)&&!filler){costCents=cents(s.custoTotal);source='sale';}
    else if(items.length&&known===items.length){costCents=costs.reduce((n,c)=>n+c,0);source='items';}
    const profitCents=costCents!==null?revenueCents-costCents:stored;
    if(costCents===null&&filler&&stored!==null){costCents=revenueCents-stored;source='profit';}
    return{revenueCents,costCents,profitCents,source,partial:s.costResolution==='partial'||known>0&&known<items.length,zeroCost:costCents===0&&revenueCents>0};
  }
  // Totals shared by Início, Fechamento, Financeiro and the exports. Sales without
  // cost stay out of the profit and are counted, never estimated.
  function commercial(sales=[],options={}){
    const t={count:0,revenueCents:0,costCents:0,profitCents:0,profitRevenueCents:0,missing:0,partial:0,zeroCost:0,fuelCents:0,services:0,servicesWithFuel:0};
    for(const s of sales){
      const r=saleResult(s,options),executions=(s.itens||s.items||[]).filter(i=>i.serviceExecution);
      t.count++;t.revenueCents+=r.revenueCents;t.partial+=Number(r.partial);t.services+=executions.length;
      for(const i of executions){const f=fuelOf(i);if(f){t.servicesWithFuel++;t.fuelCents+=cents(f.estimatedCost);}}
      if(r.profitCents===null){t.missing++;continue;}
      t.costCents+=r.revenueCents-r.profitCents;t.profitCents+=r.profitCents;t.profitRevenueCents+=r.revenueCents;t.zeroCost+=Number(r.zeroCost);
    }
    if(t.count&&t.missing===t.count){t.costCents=null;t.profitCents=null;}
    t.margin=t.profitCents===null?null:t.profitRevenueCents>0?t.profitCents/t.profitRevenueCents*100:0;
    return t;
  }
  function costNotice(t){
    const sales=(n,one,many)=>n===1?`1 venda ${one}`:`${n} vendas ${many}`;
    if(!t?.count)return'';
    if(t.profitCents===null)return'Vendas sem custo registrado';
    if(t.missing)return`${sales(t.missing,'sem custo ficou','sem custo ficaram')} fora do lucro`;
    if(t.partial)return`${sales(t.partial,'tem','têm')} custo incompleto`;
    return'';
  }
  const emptyCash=()=>({upfront:0,credit:0,total:0,creditCount:0});
  function compare(current,previous,hasPrevious){return !hasPrevious||previous===0?null:(current-previous)/Math.abs(previous)*100;}
  function build({sales=[],payments:receipts=null,exchanges=[],exchangeAdjustmentsReady=true,workspaceGeneration,range:r,spaceId='all',allowedSpaceIds=null,businessId,canCost=false,canProfit=false,spaces=[],cached=false}){
    const current=empty(),previous=empty(),cash={current:emptyCash(),previous:emptyCash()},paid=new Set(),points=new Map(),payments=new Map(),categories=new Map(),products=new Map(),bySpace=new Map(),seen=new Set();
    const names=new Map(spaces.map(s=>[String(s.id),s.name]));
    for(let key=r.start;key<=r.end;key=shift(key,1)){
      if(r.granularity==='hour'){for(let h=0;h<24;h++)points.set(`${key}T${String(h).padStart(2,'0')}`,{key:`${key}T${String(h).padStart(2,'0')}`, ...empty()});}
      else{const bucket=r.granularity==='month'?key.slice(0,7):key;if(!points.has(bucket))points.set(bucket,{key:bucket,...empty()});}
    }
    const add=(map,key,init,amount,quantity=0)=>{const row=map.get(key)||{...init,revenue:0,quantity:0};row.revenue+=amount;row.quantity+=quantity;map.set(key,row);return row;};
    for(const s of sales){
      if(!validSale(s)||(s.businessId&&s.businessId!==businessId)||seen.has(String(s.id)))continue;
      const sid=String(s.spaceId||s.financialSpaceId||''),key=day(s.data||s.createdAt,r.zone);
      if(allowedSpaceIds&&!allowedSpaceIds.includes(sid)||spaceId!=='all'&&sid!==spaceId||!key||key<r.previousStart||key>r.end)continue;
      seen.add(String(s.id));const active=key>=r.start,total=active?current:previous,revenue=cents(value(s));
      const base=saleResult(s,{cached}),hasCost=base.costCents!==null,hasProfit=base.profitCents!==null;
      const cost=base.costCents??0,profit=base.profitCents??0,items=s.itens||s.items||[],quantity=items.reduce((n,i)=>n+number(i.quantidade??i.quantity),0);
      const executions=items.filter(i=>i.serviceExecution),serviceKm=executions.reduce((n,i)=>n+number(i.serviceExecution.km),0),serviceMinutes=executions.reduce((n,i)=>n+number(i.serviceExecution.minutes),0);
      const fuels=canCost?executions.map(fuelOf).filter(Boolean):[];
      const amounts={revenue,cost,profit,count:1,quantity,services:executions.length,serviceKm,serviceMinutes,fuelExecutions:fuels.length,fuelLiters:fuels.reduce((n,f)=>n+Number(f.litersEstimated),0),fuelCost:fuels.reduce((n,f)=>n+cents(f.estimatedCost),0),missingCost:((canCost&&!hasCost)||(canProfit&&!hasProfit)||s.costResolution==='partial')?1:0};
      Object.keys(amounts).forEach(k=>total[k]+=amounts[k]);
      const upfront=deferred(s)?0:revenue;cash[active?'current':'previous'].upfront+=upfront;
      if(!active)continue;
      const p=parts(s.data||s.createdAt,r.zone),bucket=r.granularity==='hour'?`${key}T${p.hour}`:r.granularity==='month'?key.slice(0,7):key,point=points.get(bucket);
      Object.keys(amounts).forEach(k=>point[k]+=amounts[k]);
      const m=method(s);add(payments,m.key,{...m},revenue,1);
      const space=add(bySpace,sid,{id:sid,name:names.get(sid)||(sid?'Espaço arquivado / indisponível':'Sem espaço histórico'),count:0,profit:0},revenue);space.count++;space.profit+=profit;space.upfront=(space.upfront||0)+upfront;
      // Allocate sale-level discount/rounding to item weights; rankings reconcile to sale revenue.
      const weights=items.map(i=>Math.max(0,cents(i.subtotalFinal??i.valorTotal??number(i.quantidade??i.quantity)*number(i.precoFinalUnitario??i.precoUnitario??i.unitPriceSnapshot)))),sum=weights.reduce((a,b)=>a+b,0);
      let assigned=0;
      if(!items.length){add(categories,'unclassified',{name:'Sem categoria histórica'},revenue);add(products,'no-items',{name:'Venda sem itens detalhados'},revenue);}
      items.forEach((i,index)=>{
        const amount=index===items.length-1?revenue-assigned:Math.round(revenue*(sum?weights[index]/sum:1/items.length));assigned+=amount;
        const category=String(i.categoryNameSnapshot||i.categoria||'Sem categoria histórica');
        add(categories,category,{name:category},amount);
        add(products,String(i.produtoId||i.productId||i.nome||'unknown'),{name:String(i.nome||i.productNameSnapshot||'Produto histórico')},amount,number(i.quantidade??i.quantity));
      });
    }
    for(const p of receipts||[]){
      if(!validPayment(p)||(p.businessId&&p.businessId!==businessId)||paid.has('id:'+String(p.id))||p.operationId&&paid.has('op:'+String(p.operationId)))continue;
      const sid=String(p.spaceId||p.financialSpaceId||''),key=day(p.data||p.createdAt,r.zone);
      if(allowedSpaceIds&&!allowedSpaceIds.includes(sid)||spaceId!=='all'&&sid!==spaceId||!key||key<r.previousStart||key>r.end)continue;
      paid.add('id:'+String(p.id));if(p.operationId)paid.add('op:'+String(p.operationId));const amount=cents(p.effectiveAmount??p.valor),bucket=cash[key>=r.start?'current':'previous'];
      if(amount<=0)continue;bucket.credit+=amount;bucket.creditCount++;
      if(key<r.start)continue;
      const space=bySpace.get(sid)||{id:sid,name:names.get(sid)||(sid?'Espaço arquivado / indisponível':'Sem espaço histórico'),revenue:0,quantity:0,count:0,profit:0};
      space.credit=(space.credit||0)+amount;bySpace.set(sid,space);
    }
    for(const row of ExchangeEconomics?.select(exchanges,{businessId,spaceId,allowedSpaceIds,workspaceGeneration})||[]){
      const key=day(row.createdAt,r.zone);if(!key||key<r.previousStart||key>r.end)continue;
      const active=key>=r.start,total=active?current:previous,amount=row.differenceCents;
      total.revenue+=amount;total.exchangeAdjustment=(total.exchangeAdjustment||0)+amount;total.exchangeCount=(total.exchangeCount||0)+1;
      // Cost of returned damaged goods needs its own canonical projection. Never
      // manufacture a margin from unchanged historical sale costs.
      if(canCost||canProfit)total.missingCost++;
      if(!active)continue;
      const p=parts(row.createdAt,r.zone),bucket=r.granularity==='hour'?`${key}T${p.hour}`:r.granularity==='month'?key.slice(0,7):key,point=points.get(bucket);
      point.revenue+=amount;point.exchangeAdjustment=(point.exchangeAdjustment||0)+amount;point.exchangeCount=(point.exchangeCount||0)+1;
      if(canCost||canProfit)point.missingCost++;
      add(payments,'exchange_adjustment',{name:'Ajustes de troca',form:'ajuste'},amount);
      add(categories,'exchange_adjustment',{name:'Ajustes de troca'},amount);
      add(products,'exchange_adjustment',{name:'Ajustes de troca'},amount);
      const space=add(bySpace,row.spaceId,{id:row.spaceId,name:names.get(row.spaceId)||'Espaço arquivado / indisponível',count:0,profit:0},amount);space.exchangeCount=(space.exchangeCount||0)+1;
    }
    const finish=row=>{
      const result={...row,revenue:row.revenue/100};
      if('exchangeAdjustment' in row)result.exchangeAdjustment=row.exchangeAdjustment/100;
      if('cost' in row){if(canCost)result.cost=row.cost/100;else delete result.cost;}
      if('fuelCost' in row){if(canCost)result.fuelCost=row.fuelCost/100;else{delete result.fuelCost;delete result.fuelLiters;delete result.fuelExecutions;}}
      if('profit' in row){if(canProfit)result.profit=row.profit/100;else delete result.profit;}
      for(const k of ['upfront','credit'])if(k in row)result[k]=row[k]/100;
      if(receipts&&('upfront' in row||'credit' in row))result.received=(row.upfront||0)/100+(row.credit||0)/100;
      if('count' in row)result.ticket=row.count?result.revenue/row.count:0;
      if(canProfit&&'profit' in result)result.margin=result.revenue?result.profit/result.revenue*100:0;
      if(exchangeAdjustmentsReady!==true){result.exchangeProjectionPending=true;result.missingCost=(result.missingCost||0)+1;}
      if(row.exchangeCount||exchangeAdjustmentsReady!==true){if(canCost&&'cost' in result)result.cost=null;if(canProfit&&'profit' in result){result.profit=null;result.margin=null;}}
      return result;
    };
    const result={current:finish(current),previous:finish(previous),points:[...points.values()].map(finish),payments:[...payments.values()].map(finish).sort((a,b)=>b.revenue-a.revenue),categories:[...categories.values()].map(finish).sort((a,b)=>b.revenue-a.revenue),products:[...products.values()].map(finish).sort((a,b)=>b.quantity-a.quantity||b.revenue-a.revenue),spaces:[...bySpace.values()].map(finish).sort((a,b)=>b.revenue-a.revenue)};
    const total=result.current.revenue;result.spaces.forEach(row=>{row.share=total>0?row.revenue/total*100:0;});
    // Received = upfront sales + credit receipts. It is a cash view, never added
    // to revenue; `payments:null` means receipts were not supplied (unknown).
    const money=c=>({upfront:c.upfront/100,credit:c.credit/100,total:(c.upfront+c.credit)/100,creditCount:c.creditCount});
    result.cash=receipts?{current:money(cash.current),previous:money(cash.previous),coverage:receiptCoverage(receipts,businessId,r.start,r.zone)}:null;
    result.comparison={};for(const key of ['revenue','profit','ticket','count'])if(key in result.current)result.comparison[key]=compare(result.current[key],result.previous[key],result.previous.count>0&&(key!=='profit'||exchangeAdjustmentsReady===true&&!current.missingCost&&!previous.missingCost));
    return result;
  }
  return{LOCAL_RECEIPT_LIMIT,receiptCoverage,range,build,saleResult,commercial,costNotice,validSale,validPayment,deferred,value,method,day,midnight,shift,compare};
});
