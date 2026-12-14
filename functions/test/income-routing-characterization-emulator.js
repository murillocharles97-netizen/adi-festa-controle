'use strict';
// Caracterização do projetor de receitas ATUAL (financialIncomeService), antes de qualquer roteamento por
// forma de pagamento. Fixa o comportamento que a fase 2 precisa preservar com a opção desligada e mostra
// exatamente onde cada operação cai hoje. Firestore Emulator, somente dados sintéticos.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {financialIncomeService}=require('../src/services/financial-income-service');

async function main(){
  if(!/^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Firestore Emulator required; production is forbidden');
  const projectId=process.env.GCLOUD_PROJECT||'adi-festa-variations-test';
  if(projectId!=='adi-festa-variations-test'&&!projectId.startsWith('demo-'))throw Error('Synthetic Emulator project required');
  const suffix=randomUUID().slice(0,8),bid='rota-demo-'+suffix,owner='dono-'+suffix,S='espaco-rota-'+suffix,O='espaco-outro-'+suffix;
  const app=initializeApp({projectId},bid),db=getFirestore(app),income=financialIncomeService(db),root=db.doc('businesses/'+bid);
  const facts=[];const fact=text=>facts.push(text);
  try{
    await root.set({active:true,ownerId:owner,name:'Loja Rota Demo',workspaceGeneration:0});
    const space=(id,defaultAccount)=>db.doc('financialSpaces/'+id).set({id,name:id===S?'Loja Rota':'Outro Espaço',businessId:bid,linkedBusinessId:bid,ownerUid:owner,active:true,type:'business',capabilities:{finance:true,sales:true},
      automation:{enabled:true,activatedAt:'2026-12-01T00:00:00.000Z',defaultIncomeFinancialAccountId:defaultAccount,defaultIncomeFinancialAccountHomeSpaceId:S,autoIncome:{sales:true,customerPayments:true,onlineOrders:true}}});
    await space(S,'banco');await space(O,'banco');
    const account=(home,id,type)=>db.doc(`financialSpaces/${home}/financialAccounts/${id}`).set({id,name:id,type,ownerUid:owner,active:true,accessMode:'single_space',defaultFinancialSpaceId:home,accountHomeSpaceId:home,currentBalanceCents:0});
    await account(S,'banco','bank_account');await account(S,'gaveta','cash_wallet');await account(S,'conta-pix','bank_account');await account(O,'conta-alheia','bank_account');
    const balance=async(id,home=S)=>(await db.doc(`financialSpaces/${home}/financialAccounts/${id}`).get()).data().currentBalanceCents;
    const entry=async id=>(await db.doc(`financialSpaces/${S}/entries/${id}`).get()).data();
    let clock=Date.parse('2026-12-14T12:00:00.000Z');const at=()=>new Date(clock+=60000).toISOString();
    async function sale(id,reais,forma,extra={}){
      const value={businessId:bid,spaceId:S,status:forma==='fiado'?'fiado':'pago',formaPagamento:forma,valorFinal:reais,valorTotal:reais,data:at(),operationId:'op-'+id,workspaceGeneration:0,...extra};
      await root.collection('sales').doc(id).set(value);
      return{value,result:await income.projectSale(bid,id,value)};
    }
    const session={version:1,sessionId:'cs_demo',registerId:'caixa-1'};

    // Dinheiro, Pix com destino escolhido, cartão digitado: tudo na conta padrão do Espaço.
    const cash=await sale('d1',10,'dinheiro',{cashRegister:{...session,receivedCents:2000,changeCents:1000}});
    assert.equal(cash.result.created,true);assert.equal((await entry('sale_d1')).financialAccountId,'banco');
    const pix=await sale('p1',20,'pix',{cashRegister:{...session,pixDestinationId:'pix-conta'}});
    assert.equal((await entry('sale_p1')).financialAccountId,'banco','o destino Pix gravado na venda é ignorado pelo projetor');
    await sale('c1',30,'cartao_debito',{cashRegister:{...session,terminalId:'maq-1',cardKind:'debit'}});
    const debit=await entry('sale_c1');assert.equal(debit.financialAccountId,'banco');assert.equal(debit.status,'paid');assert.equal(debit.paymentMethod,'debit_card');
    fact('Dinheiro, Pix (mesmo com destino gravado na venda) e cartão digitado viram receita paga na conta padrão do Espaço; a carteira física não recebe nada.');
    assert.equal(await balance('gaveta'),0);assert.equal(await balance('conta-pix'),0);

    // Maquininha integrada: nenhuma receita (fica como a receber, sem lançamento).
    const terminal=await sale('t1',40,'cartao_presencial');
    assert.equal(terminal.result.skipped,'terminal-payment-is-receivable');assert.equal(await entry('sale_t1'),undefined);
    fact('Cartão na maquininha integrada: nenhum lançamento (terminal-payment-is-receivable); não existe hoje liquidação nem "a receber" de cartão no Financeiro.');

    // Fiado: sem receita na venda; o recebimento gera a receita na conta padrão.
    const fiado=await sale('f1',50,'fiado',{clienteId:'cliente-demo'});
    assert.equal(fiado.result.skipped,'credit-sale-not-realized');
    const pay={businessId:bid,spaceId:S,clienteId:'cliente-demo',valor:50,effectiveAmount:50,paymentMethod:'dinheiro',status:'applied',applicationStatus:'applied',data:at(),workspaceGeneration:0,cashRegister:session};
    await root.collection('payments').doc('r1').set(pay);
    assert.equal((await income.projectPayment(bid,'r1',pay)).created,true);assert.equal((await entry('credit_payment_r1')).financialAccountId,'banco');
    fact('Fiado: nada na venda (credit-sale-not-realized); o recebimento, mesmo em dinheiro no caixa, vira receita na conta padrão.');

    // Aparelho antigo (sem cashRegister) e venda retroativa: mesma conta padrão.
    await sale('a1',5,'dinheiro');assert.equal((await entry('sale_a1')).financialAccountId,'banco');
    const prior=await sale('r-1',7,'dinheiro',{recordingMode:'prior_sale',registeredAt:at(),data:'2026-11-20T15:00:00.000Z'});
    assert.equal(prior.result.created,true);const priorEntry=await entry('sale_r-1');assert.equal(priorEntry.priorSale,true);assert.equal(priorEntry.financialAccountId,'banco');
    fact('Venda de aparelho antigo e venda retroativa (registrada depois da ativação) caem na mesma conta padrão; a retroativa leva priorSale.');

    // Idempotência: reprojetar não duplica nem mexe no saldo.
    const before=await balance('banco');
    assert.equal((await income.projectSale(bid,'d1',cash.value)).created,false);assert.equal(await balance('banco'),before);
    const stale=await income.projectSale(bid,'d1',{...cash.value,valorFinal:99});assert.equal(stale.created,false,'o lançamento existente vence');
    assert.equal(await balance('banco'),before);
    assert.equal((await income.projectSale(bid,'d1',cash.value,{before:cash.value})).skipped,'historical-source-update-requires-review');
    fact('Reprojetar a mesma venda não duplica (sale_<id> já existe) e não altera saldo; atualização de venda já paga exige revisão (historical-source-update-requires-review).');

    // Mudar a conta padrão não move receitas antigas; o estorno usa a conta da receita original.
    await db.doc('financialSpaces/'+S).update({'automation.defaultIncomeFinancialAccountId':'gaveta'});
    await sale('d2',3,'dinheiro');assert.equal((await entry('sale_d2')).financialAccountId,'gaveta');
    assert.equal((await entry('sale_d1')).financialAccountId,'banco','receita antiga não é recalculada');
    const cancelled={...cash.value,status:'cancelado',cancelledAt:at(),cancelOperationId:'cancel-d1'};
    await root.collection('sales').doc('d1').set(cancelled);
    const reversal=await income.projectSale(bid,'d1',cancelled);
    assert.equal(reversal.created,true);assert.equal(reversal.entry.financialAccountId,'banco','estorno na conta da receita original');
    assert.equal(await balance('gaveta'),300);
    fact('Trocar a conta padrão só afeta receitas novas; receitas antigas ficam onde estão, e o estorno sai da conta da receita original (reversal_sale_<id>).');

    // Conta padrão que o Espaço não pode usar: receita sem conta, nenhum saldo alterado (não há fallback).
    await db.doc('financialSpaces/'+S).update({'automation.defaultIncomeFinancialAccountId':'conta-alheia','automation.defaultIncomeFinancialAccountHomeSpaceId':O});
    await sale('d3',4,'dinheiro');const orphan=await entry('sale_d3');
    assert.equal(orphan.financialAccountId,null);assert.equal(await balance('conta-alheia',O),0);
    fact('Conta padrão não permitida no Espaço: a receita é criada sem conta e nenhum saldo muda; o projetor não procura outra conta.');

    // Saldos finais: só a conta padrão de cada momento recebeu receitas; nada foi transferido.
    assert.equal(await balance('banco'),1000+2000+3000+5000+500+700-1000);
    assert.equal((await db.collection('financialTransfers').where('fromFinancialAccountId','in',['banco','gaveta']).get()).size,0);
    fact('Saldos: banco = 10 + 20 + 30 + 50 + 5 + 7 − 10 (estorno) = R$ 112,00; gaveta = R$ 3,00 (só depois da troca da conta padrão); nenhuma transferência criada pelo projetor.');
    console.log(JSON.stringify({ok:true,characterization:facts},null,1));
  }finally{await deleteApp(app);}
}
main().catch(error=>{console.error(error);process.exit(1);});
