'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {allocateDiscounts,assertSale,DISCOUNT_POLICY,POLICY,summarize}=require('../functions/src/shared/sale-money');
const {planExchange}=require('../functions/src/shared/sale-exchange');

const percent=value=>({type:'percent',value});
const amount=value=>({type:'amount',value});
const item=(precoBaseUnitario,quantidade,descontoItem)=>({precoBaseUnitario,quantidade,descontoItem});

function saleOf(items,general){
  const allocation=allocateDiscounts(items,general);
  const {discountBreakdown}=allocation;
  return {monetaryPolicy:DISCOUNT_POLICY,discountBreakdown,
    subtotalOriginal:discountBreakdown.baseCents/100,
    descontoTotal:(discountBreakdown.itemCents+discountBreakdown.generalCents)/100,
    valorFinal:allocation.totalCents/100,valorTotal:allocation.totalCents/100,
    itens:items.map((input,index)=>{
      const line=allocation.lines[index];
      return {...input,produtoId:'produto-'+index,precoFinalUnitario:line.receiptUnit,
        subtotalOriginal:line.baseCents/100,subtotalFinal:line.totalCents/100,
        descontoItemCents:line.itemDiscountCents,descontoGeralCents:line.generalDiscountCents};
    })};
}

test('combined item and cart discounts use integer cents and allocate the cart discount once',()=>{
  const items=[item(50,2,percent(1000)),item(35,1)];
  const result=allocateDiscounts(items,amount(500));
  assert.deepEqual(result.discountBreakdown,{general:amount(500),baseCents:13500,itemCents:1000,generalCents:500});
  assert.deepEqual(result.lines.map(line=>[line.baseCents,line.itemDiscountCents,line.generalDiscountCents,line.totalCents]),
    [[10000,1000,360,8640],[3500,0,140,3360]]);
  assert.equal(result.totalCents,12000);
  assert.equal(allocateDiscounts(items,percent(2000)).totalCents,10000);
  assert.equal(allocateDiscounts(items,{type:'total',value:12000}).totalCents,12000);
  assert.deepEqual(assertSale(saleOf(items,amount(500))),result);
});

test('integrated card draft charges the exact liquid total and rejects a divergent line',()=>{
  const {normalizeSaleDraft}=require('../functions/src/terminal-payments/terminal-payment-service');
  const draft={...saleOf([item(50,2,percent(1000)),item(35,1)],amount(500)),
    id:'qa-terminal-sale',spaceId:'qa-space',ajusteManual:true};
  const normalized=normalizeSaleDraft(draft);
  assert.equal(assertSale(normalized).totalCents,12000);
  assert.deepEqual(normalized.itens.map(line=>line.subtotalFinal),[86.4,33.6]);
  draft.itens[0].subtotalFinal=90;
  assert.throws(()=>normalizeSaleDraft(draft),{code:'invalid-argument'});
});

test('a free line is allowed while a zero-total discounted sale cannot be posted',()=>{
  assert.equal(assertSale(saleOf([item(50,1,percent(10000)),item(35,1)])).totalCents,3500);
  assert.throws(()=>assertSale(saleOf([item(50,1,percent(10000))])),/maior que zero/);
});

test('legacy manual recovery cannot rewrite a discounted sale as a traditional sale',()=>{
  const {recoveryPlan}=require('../functions/src/services/sale-recovery-decision');
  const sale=saleOf([item(50,2,percent(1000))],amount(500));
  assert.throws(()=>recoveryPlan({sale,packet:{payload:{writes:[]}}}),/original foi preservado/i);
});

test('different per-unit and percentage discounts recompute on quantity, base price and removal',()=>{
  const items=[Object.freeze(item(20,2,amount(325))),Object.freeze(item(35,1,percent(700)))];
  assert.deepEqual(allocateDiscounts(items).lines.map(line=>line.itemDiscountCents),[650,245]);
  const edited=[{...items[0],quantidade:3,precoBaseUnitario:25},{...items[1],descontoItem:null}];
  assert.deepEqual(allocateDiscounts(edited).lines.map(line=>line.itemDiscountCents),[975,0]);
  assert.equal(items[0].precoBaseUnitario,20);
  assert.equal(allocateDiscounts([{precoOriginal:15,quantidade:2,descontoItem:amount(150)}]).totalCents,2700);
});

test('gross and general cents use stable line order, including fractional quantities and free items',()=>{
  const result=allocateDiscounts([item(0.01,0.5,amount(1)),item(0.01,0.5,amount(1))]);
  assert.equal(result.totalCents,0);
  assert.deepEqual(result.lines.map(line=>line.itemDiscountCents),[1,0]);
  const tied=allocateDiscounts([item(0.01,1),item(0.01,1),item(0.01,1,percent(10000))],amount(1));
  assert.deepEqual(tied.lines.map(line=>[line.itemDiscountCents,line.generalDiscountCents,line.totalCents]),[[0,1,0],[0,0,1],[1,0,0]]);
  assert.equal(allocateDiscounts([item(10,1,percent(10000))],percent(1000)).totalCents,0);
});

test('invalid limits, precision and intent shapes fail before an allocation is returned',()=>{
  for(const input of [amount(-1),amount(201),percent(10001),percent('1000'),percent(2.5),{type:'total',value:1},{...amount(10),extra:true}]){
    assert.throws(()=>allocateDiscounts([item(2,1,input)]),/Desconto/);
  }
  assert.throws(()=>allocateDiscounts([item(1.9999,1,amount(200))]),/por unidade/);
  assert.throws(()=>allocateDiscounts([item(1,1,amount(50))],amount(51)),/supera o subtotal/);
  assert.throws(()=>allocateDiscounts([item(1,1,amount(50))],{type:'total',value:51}),/supera o subtotal/);
  assert.throws(()=>allocateDiscounts([item(1,0,amount(10))]),/quantidades/);
});

test('stored discounted sale is checked against its frozen per-line prices and exact totals',()=>{
  const sale=saleOf([item(19.99,2,amount(200)),item(5.50,1)],amount(37));
  assert.equal(assertSale(sale).totalCents,4111);
  for(const mutate of [
    input=>input.valorFinal+=0.01,
    input=>input.valorTotal-=0.01,
    input=>input.subtotalOriginal-=0.01,
    input=>input.descontoTotal=0,
    input=>input.itens[0].subtotalFinal-=0.01,
    input=>input.itens[0].subtotalOriginal-=0.01,
    input=>input.itens[0].precoFinalUnitario-=0.01,
    input=>input.itens[0].descontoItemCents--,
    input=>input.itens[0].descontoGeralCents++,
    input=>input.itens[0].descontoItem.value++,
    input=>input.discountBreakdown.general.value++,
    input=>delete input.discountBreakdown.general,
  ]){
    const bad=structuredClone(sale);
    mutate(bad);
    assert.throws(()=>assertSale(bad));
  }
  delete sale.itens[1].descontoItemCents;
  assert.equal(assertSale(sale).totalCents,4111);
  assert.equal(assertSale({monetaryPolicy:POLICY,valorFinal:10,itens:[{quantidade:2,precoFinalUnitario:5}]}).totalCents,1000);
});

test('old readers and partial exchanges preserve the same cents for large quantities',()=>{
  const sale={...saleOf([item(0.50,201,amount(1))],amount(1)),status:'pago',formaPagamento:'pix',
    spaceId:'espaço-qa',clienteId:'cliente-qa'};
  const quote=assertSale(sale,{requireReceiptUnit:true});
  const display=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  assert.equal(quote.totalCents,9848);
  assert.equal(display.format(sale.itens[0].quantidade*sale.itens[0].precoFinalUnitario),display.format(98.48));
  const previous=structuredClone(sale);
  previous.itens[0].precoFinalUnitario=quote.lines[0].unit4/10000;
  assert.equal(summarize(previous.itens).totalCents,9849);
  assert.equal(assertSale(previous).totalCents,9848);
  assert.throws(()=>assertSale(previous,{requireReceiptUnit:true}),/não correspondem/);
  const catalog=[{productId:'item-qa',name:'Reposição fictícia',price:0.30}];
  const input={reason:'Troca de teste',paymentMethod:'pix',replacements:[{productId:'item-qa',quantity:1}]};
  const first=planExchange(sale,{...input,returns:[{line:0,quantity:100,restock:true}]},{},catalog);
  const last=planExchange(sale,{...input,returns:[{line:0,quantity:101,restock:true}]},{0:100},catalog);
  assert.equal(first.returnCents,4899);
  assert.equal(first.returnCents+last.returnCents,9848);
});
