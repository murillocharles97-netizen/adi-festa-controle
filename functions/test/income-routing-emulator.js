'use strict';
// Fase 2: destino da receita por forma de pagamento, com o projetor e o serviço de configuração reais.
// Firestore Emulator e dados sintéticos. Mede leituras e tempo da projeção com a opção desligada e ligada.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore,Transaction,DocumentReference,Query}=require('firebase-admin/firestore');
const {financialIncomeService}=require('../src/services/financial-income-service');
const {financialSpaceAutomationService}=require('../src/services/financial-space-automation-service');
const Model=require('../src/shared/cash-register');

let reads=0;
for(const C of [Transaction,DocumentReference,Query]){const get=C.prototype.get;C.prototype.get=function(...args){reads+=1;return get.apply(this,args);};}
const R=reais=>Math.round(reais*100);
const reason=async promise=>{try{await promise;return'ok';}catch(error){return error.details?.reason||error.code||error.message;}};

async function main(){
  if(!/^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Firestore Emulator required; production is forbidden');
  const projectId=process.env.GCLOUD_PROJECT||'adi-festa-variations-test';
  if(projectId!=='adi-festa-variations-test'&&!projectId.startsWith('demo-'))throw Error('Synthetic Emulator project required');
  const suffix=randomUUID().slice(0,8),bid='destino-demo-'+suffix,owner='dono-'+suffix,S='espaco-destino-'+suffix,O='espaco-vizinho-'+suffix;
  const app=initializeApp({projectId},bid),db=getFirestore(app),income=financialIncomeService(db),root=db.doc('businesses/'+bid);
  let clock=Date.parse('2026-12-14T12:00:00.000Z');const now=()=>new Date(clock),at=(min=1)=>new Date(clock+=min*60000).toISOString();
  const auto=financialSpaceAutomationService(db,{now}),routing=(data,uid=owner)=>auto.routingCommand({auth:{uid},data:{businessId:bid,spaceId:S,...data}});
  const facts=[],metrics={};const fact=text=>facts.push(text);
  try{
    await root.set({active:true,ownerId:owner,name:'Loja Destino Demo',workspaceGeneration:0});
    for(const id of [S,O])await db.doc('financialSpaces/'+id).set({id,name:id===S?'Loja Destino':'Vizinho',businessId:bid,linkedBusinessId:bid,ownerUid:owner,active:true,type:'business',capabilities:{finance:true,sales:true},
      automation:{enabled:true,activatedAt:'2026-12-01T00:00:00.000Z',linkedBusinessId:bid,linkedSalesSpaceId:id,defaultIncomeFinancialAccountId:'banco',defaultIncomeFinancialAccountHomeSpaceId:S,autoIncome:{sales:true,customerPayments:true,onlineOrders:true}},automationRevision:1});
    const account=(id,type,extra={})=>db.doc(`financialSpaces/${S}/financialAccounts/${id}`).set({id,name:id,type,ownerUid:owner,active:true,accessMode:'single_space',defaultFinancialSpaceId:S,accountHomeSpaceId:S,currentBalanceCents:0,...extra});
    await account('banco','bank_account');await account('gaveta','cash_wallet',{currentBalanceCents:R(100)});await account('cofre','cash_wallet');await account('conta-pix','bank_account');await account('conta-cartao','bank_account');await account('conta-desativada','bank_account',{active:false});
    const ref=id=>({id,homeSpaceId:S,name:id});
    await root.collection('cashSettings').doc(S).set({mode:'optional',revision:3,registers:[{id:'caixa-1',name:'Caixa 1',active:true,cashAccount:ref('gaveta')}],
      pixDestinations:[{id:'pix-a',name:'Pix A',active:true,account:ref('conta-pix')},{id:'pix-off',name:'Pix antigo',active:false,account:ref('banco')}],
      terminals:[{id:'maq-1',name:'Maquininha 1',active:true,credit:true,debit:true,account:ref('conta-cartao')},{id:'maq-2',name:'Maquininha 2',active:true,credit:true,debit:true,account:ref('conta-desativada')}]});
    const session={id:'cs_destino',businessId:bid,spaceId:S,registerId:'caixa-1',status:'open',cashAccount:{...ref('gaveta'),type:'cash_wallet'},opening:{countedCents:R(100)},workspaceGeneration:0};
    await root.collection('cashSessions').doc(session.id).set(session);
    await root.collection('cashSessions').doc('cs_vizinho').set({...session,id:'cs_vizinho',spaceId:O});
    const cr=extra=>({cashRegister:{version:1,sessionId:session.id,registerId:'caixa-1',...extra}});
    const balance=async id=>(await db.doc(`financialSpaces/${S}/financialAccounts/${id}`).get()).data().currentBalanceCents;
    const entry=async id=>(await db.doc(`financialSpaces/${S}/entries/${id}`).get()).data();
    async function sale(id,reais,forma,extra={},when=at()){
      const value={businessId:bid,spaceId:S,status:forma==='fiado'?'fiado':'pago',formaPagamento:forma,valorFinal:reais,valorTotal:reais,data:when,operationId:'op-'+id,workspaceGeneration:0,...extra};
      await root.collection('sales').doc(id).set(value);
      reads=0;const t=process.hrtime.bigint(),result=await income.projectSale(bid,id,value);
      return{value,result,reads,ms:Number(process.hrtime.bigint()-t)/1e6};
    }
    async function pay(id,reais,method,extra={}){
      const value={businessId:bid,spaceId:S,clienteId:'cliente-demo',valor:reais,effectiveAmount:reais,paymentMethod:method,status:'applied',applicationStatus:'applied',data:at(),workspaceGeneration:0,...extra};
      await root.collection('payments').doc(id).set(value);
      return income.projectPayment(bid,id,value);
    }
    const measure=async(label,n,make)=>{const runs=[];for(let i=0;i<n;i++)runs.push(await make(i));metrics[label]={reads:Math.max(...runs.map(r=>r.reads)),avgMs:Math.round(runs.reduce((s,r)=>s+r.ms,0)/n*10)/10};return runs;};

    // 1. Desligado: comportamento atual, sem campo novo, e medição de referência.
    const off=await measure('desligado: dinheiro com sessão',5,i=>sale(`off-${i}`,1,'dinheiro',cr()));
    for(const r of off)assert.equal(r.result.entry.financialAccountId,'banco');
    assert.equal((await entry('sale_off-0')).incomeRouting,undefined,'desligado não grava campo novo');
    await measure('desligado: Pix com destino',3,i=>sale(`offpix-${i}`,1,'pix',cr({pixDestinationId:'pix-a'})));
    fact('Desligado: toda receita na conta padrão e nenhum campo novo na receita (idêntico ao atual).');

    // 2. Configuração: só o proprietário; contas validadas; data de corte gravada pelo servidor.
    await db.doc(`businesses/${bid}/members/gerente-${suffix}`).set({status:'active',role:'manager'});
    assert.equal(await reason(routing({kind:'configure',operationId:'rota-gerente-01',enabled:true,expectedRoutingRevision:0,byMethod:{}},`gerente-${suffix}`)),'owner-required');
    assert.equal(await reason(routing({kind:'configure',operationId:'rota-invalida-1',enabled:true,expectedRoutingRevision:0,byMethod:{cash:{accountId:'conta-desativada'}}})),'account-unavailable');
    assert.equal(await reason(routing({kind:'configure',operationId:'rota-passado-01',enabled:true,expectedRoutingRevision:0,effectiveAt:'2030-01-01T00:00:00.000Z',byMethod:{}})),'invalid-effective-at');
    const byMethod={cash:{accountId:'cofre'},pix:{accountId:'banco'},debit_card:{accountId:'conta-cartao'}};
    const cfg=await routing({kind:'configure',operationId:'rota-liga-0001',enabled:true,effectiveAt:'2020-01-01T00:00:00.000Z',expectedRoutingRevision:0,byMethod});
    const cut=cfg.routing.effectiveAt;assert.equal(cut,now().toISOString(),'data no passado vira agora: nada anterior é redistribuído');
    assert.equal((await routing({kind:'configure',operationId:'rota-liga-0001',enabled:true,effectiveAt:'2020-01-01T00:00:00.000Z',expectedRoutingRevision:0,byMethod})).replayed,true);
    assert.equal(await reason(routing({kind:'configure',operationId:'rota-liga-0002',enabled:true,expectedRoutingRevision:0,byMethod})),'routing-revision-changed');
    fact('Configuração: só o proprietário; conta desativada recusada; data de corte nunca no passado (gravada pelo servidor); reenvio idempotente; revisão concorrente recusada.');

    // 3. Venda offline feita antes da data de corte e sincronizada depois: fica na conta padrão.
    const late=await sale('offline-antes',8,'dinheiro',cr(),new Date(Date.parse(cut)-10*60000).toISOString());
    assert.equal(late.result.entry.financialAccountId,'banco');assert.equal(late.result.entry.incomeRouting,undefined);
    fact('Venda offline anterior à data de corte, sincronizada depois: conta padrão, sem redistribuição.');

    // 4. Depois da data de corte: cada forma no seu destino, com o motivo gravado.
    const on=await measure('ligado: dinheiro com sessão',5,i=>sale(`on-${i}`,10,'dinheiro',cr()));
    const cashEntry=await entry('sale_on-0');assert.equal(cashEntry.financialAccountId,'gaveta');assert.equal(cashEntry.incomeRouting.rule,'register_wallet');assert.equal(cashEntry.incomeRouting.sessionId,session.id);
    const old=await sale('antigo',5,'dinheiro');assert.equal(old.result.entry.financialAccountId,'cofre');assert.equal(old.result.entry.incomeRouting.rule,'method_default');
    metrics['ligado: dinheiro sem sessão (aparelho antigo)']={reads:old.reads,avgMs:Math.round(old.ms*10)/10};
    const prior=await sale('retro',7,'dinheiro',{...cr(),recordingMode:'prior_sale',registeredAt:at()},'2026-12-10T15:00:00.000Z');
    assert.equal(prior.result.entry.financialAccountId,'cofre');assert.ok(prior.result.entry.incomeRouting.fallbacks.includes('retroactive-not-in-drawer'));
    const pixRuns=await measure('ligado: Pix com destino',3,i=>sale(`pix-${i}`,20,'pix',cr({pixDestinationId:'pix-a'})));
    assert.equal(pixRuns[0].result.entry.financialAccountId,'conta-pix');assert.equal(pixRuns[0].result.entry.incomeRouting.rule,'pix_destination');
    const pixMissing=await sale('pix-x',3,'pix',cr({pixDestinationId:'pix-removido'}));
    assert.equal(pixMissing.result.entry.financialAccountId,'banco');assert.deepEqual(pixMissing.result.entry.incomeRouting.fallbacks,['pix-destination-missing']);
    const pixOff=await sale('pix-off',3,'pix',cr({pixDestinationId:'pix-off'}));assert.deepEqual(pixOff.result.entry.incomeRouting.fallbacks,['pix-destination-inactive']);
    const debit=await sale('deb',30,'cartao',cr({terminalId:'maq-1',cardKind:'debit'}));assert.equal(debit.result.entry.financialAccountId,'conta-cartao');assert.equal(debit.result.entry.incomeRouting.rule,'terminal');
    const credit=await sale('cred',40,'cartao',cr({terminalId:'maq-2',cardKind:'credit'}));
    assert.equal(credit.result.entry.financialAccountId,'banco');assert.equal(credit.result.entry.incomeRouting.rule,'space_default');
    assert.deepEqual(credit.result.entry.incomeRouting.fallbacks,['terminal-account-unavailable','method-default-missing']);
    const foreign=await sale('vizinho',6,'dinheiro',{cashRegister:{version:1,sessionId:'cs_vizinho',registerId:'caixa-1'}});
    assert.equal(foreign.result.entry.financialAccountId,'cofre');assert.ok(foreign.result.entry.incomeRouting.fallbacks.includes('session-mismatch'));
    assert.equal((await sale('maq-int',50,'cartao_presencial')).result.skipped,'terminal-payment-is-receivable');
    assert.equal((await sale('fiado-1',60,'fiado',{clienteId:'cliente-demo'})).result.skipped,'credit-sale-not-realized');
    assert.equal((await pay('rec-1',20,'cash',cr())).entry.financialAccountId,'gaveta');
    fact('Ligado: dinheiro com sessão → carteira do caixa; sem sessão (aparelho antigo) → padrão do dinheiro; retroativa → padrão do dinheiro, nunca a gaveta; Pix → conta do destino; cartão → conta da maquininha; recebimento em dinheiro no caixa → carteira; Fiado e maquininha integrada sem lançamento, como hoje.');
    fact('Destinos ausentes ou inválidos tratados e registrados: destino Pix removido ou desativado, conta da maquininha desativada, padrão da forma não configurado e sessão de outro Espaço caem no próximo destino válido.');

    // 5. Idempotência e destino original preservado mesmo depois de mudar a configuração.
    const gavetaAntes=await balance('gaveta');
    assert.equal((await income.projectSale(bid,'on-0',on[0].value)).created,false);assert.equal(await balance('gaveta'),gavetaAntes);
    await routing({kind:'configure',operationId:'rota-muda-0001',enabled:true,expectedRoutingRevision:1,byMethod:{cash:{accountId:'banco'}}});
    await root.collection('cashSettings').doc(S).update({'pixDestinations':[{id:'pix-a',name:'Pix A',active:true,account:ref('banco')}]});
    await db.doc('financialSpaces/'+S).update({'automation.defaultIncomeFinancialAccountId':'conta-cartao'});
    assert.equal((await entry('sale_on-0')).financialAccountId,'gaveta');assert.equal((await entry('sale_pix-0')).financialAccountId,'conta-pix');
    const cancelled={...on[0].value,status:'cancelado',cancelledAt:at(),cancelOperationId:'cancel-on-0'};
    await root.collection('sales').doc('on-0').set(cancelled);
    const reversal=await income.projectSale(bid,'on-0',cancelled);
    assert.equal(reversal.entry.financialAccountId,'gaveta','estorno na carteira original, mesmo após mudar destinos e conta padrão');
    assert.equal(await balance('gaveta'),gavetaAntes-R(10));
    fact('Destino persistido na receita: mudar destinos, destino Pix e conta padrão não move receitas; o estorno sai da carteira original.');

    // 6. Sem duplicidade: com a opção ligada, a carteira acompanha a gaveta (o caixa físico não é somado de novo).
    const sessionSales=(await root.collection('sales').where('cashRegister.sessionId','==',session.id).get()).docs.map(d=>({id:d.id,...d.data()})).filter(s=>!s.recordingMode&&Date.parse(s.data)>=Date.parse(cut));
    const sessionPayments=(await root.collection('payments').where('cashRegister.sessionId','==',session.id).get()).docs.map(d=>({id:d.id,...d.data()}));
    const expected=Model.summarize({session,sales:sessionSales,payments:sessionPayments,movements:[],config:{}}).expectedCashCents;
    assert.equal(await balance('gaveta'),expected,'saldo da carteira = dinheiro esperado na gaveta');
    fact(`Carteira = gaveta: saldo da Gaveta R$ ${(expected/100).toFixed(2)} = abertura 100 + vendas em dinheiro da sessão depois da data de corte + recebimento − venda cancelada. O esperado do caixa é informativo e não entra no consolidado.`);

    // 7. Simulação: mostra onde as receitas cairiam, sem gravar nada.
    const countEntries=async()=>(await db.collection(`financialSpaces/${S}/entries`).get()).size;
    const before={entries:await countEntries(),banco:await balance('banco'),gaveta:await balance('gaveta'),cofre:await balance('cofre')};
    const preview=await routing({kind:'preview',from:'2026-12-14T00:00:00.000Z',byMethod:{cash:{accountId:'cofre'},pix:{accountId:'conta-pix'}}});
    assert.ok(preview.rows.length>0);assert.ok(preview.rows.some(r=>r.entryId==='sale_off-0'&&r.currentAccountId==='banco'&&r.wouldAccountId==='gaveta'));
    assert.deepEqual({entries:await countEntries(),banco:await balance('banco'),gaveta:await balance('gaveta'),cofre:await balance('cofre')},before,'simulação não grava');
    assert.equal(await reason(routing({kind:'preview'},`gerente-${suffix}`)),'owner-required');
    metrics['simulação (200 receitas no máximo)']={reads:preview.reads,avgMs:null};
    fact(`Simulação: ${preview.rows.length} receitas comparadas (atual × proposto), com totais por conta e motivos; nenhuma receita, saldo ou contagem mudou.`);

    // 8. Rollback: desligar volta para a conta padrão; o que já foi lançado fica onde está.
    await routing({kind:'configure',operationId:'rota-desliga-01',enabled:false,expectedRoutingRevision:2,byMethod:{}});
    const afterOff=await sale('depois-desliga',4,'dinheiro',cr());
    assert.equal(afterOff.result.entry.financialAccountId,'conta-cartao');assert.equal(afterOff.result.entry.incomeRouting,undefined);
    assert.equal((await entry('sale_on-1')).financialAccountId,'gaveta');
    // A configuração geral da automação preserva os destinos (não apaga incomeRouting).
    const space=(await db.doc('financialSpaces/'+S).get()).data();
    await auto.configure({auth:{uid:owner},data:{businessId:bid,spaceId:S,operationId:'auto-muda-0001',expectedRevision:space.automationRevision,enabled:true,sales:true,customerPayments:true,onlineOrders:false,defaultIncomeFinancialAccountId:'conta-cartao'}});
    assert.equal((await db.doc('financialSpaces/'+S).get()).data().automation.incomeRouting.revision,3);
    fact('Rollback: desligar faz as receitas novas voltarem à conta padrão; as lançadas com a opção ligada permanecem no destino original. Alterar a automação geral preserva os destinos.');

    console.log(JSON.stringify({ok:true,facts,metrics},null,1));
  }finally{await deleteApp(app);}
}
main().catch(error=>{console.error(error);process.exit(1);});
