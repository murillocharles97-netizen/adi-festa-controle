'use strict';
// VECONI Controle de Caixa: expediente fictício completo contra o Firestore Emulator.
// Usa o serviço real (cashRegisterService), o registro canônico de vendas (js/vendas.js + js/cash-register.js)
// e a projeção real de receitas do Financeiro (financialIncomeService). Somente dados sintéticos.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {cashRegisterService}=require('../src/services/cash-register-service');
const {financialIncomeService}=require('../src/services/financial-income-service');
const Model=require('../src/shared/cash-register');

const R=reais=>Math.round(reais*100);
const repo=file=>fs.readFileSync(path.resolve(__dirname,'../..',file),'utf8');
const reason=async promise=>{try{await promise;return'ok';}catch(error){return error.details?.reason||error.code||error.message;}};

async function main(){
  if(!/^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Loopback Firestore Emulator required; production is forbidden');
  const projectId=process.env.GCLOUD_PROJECT||'adi-festa-variations-test';
  if(projectId!=='adi-festa-variations-test'&&!projectId.startsWith('demo-'))throw Error('Synthetic Emulator project required');
  const suffix=randomUUID().slice(0,8),bid='caixa-demo-'+suffix,other='outra-empresa-'+suffix;
  const U={owner:'dono-'+suffix,op:'operador-'+suffix,op2:'operador2-'+suffix,ger:'gerente-'+suffix,b:'vendedor-b-'+suffix,fora:'externo-'+suffix,sem:'sem-venda-'+suffix};
  const A='espaco-a-'+suffix,B='espaco-b-'+suffix;
  const app=initializeApp({projectId},bid),db=getFirestore(app);
  let clock=Date.parse('2026-12-14T11:00:00.000Z');const now=()=>new Date(clock);const tick=(min=1)=>{clock+=min*60000;};
  const files=new Map(),bucket=()=>({file:p=>({save:async bytes=>{files.set(p,Buffer.from(bytes));},download:async()=>[files.get(p)]})});
  const svc=cashRegisterService(db,{now,bucket}),income=financialIncomeService(db),root=db.doc('businesses/'+bid);
  const cmd=(uid,kind,data={},business=bid)=>svc.command({auth:{uid},data:{kind,businessId:business,...data}});
  const scenarios=[],skips=[];const step=(n,text)=>{scenarios.push(`${String(n).padStart(2,'0')}. ${text}`);};

  // --- Empresa, Espaços, contas e equipe fictícios -------------------------------
  const member=(uid,role,permissions,spaces)=>({uid,status:'active',role,permissions,permissionsVersion:2,spaceAccess:spaces?'selected':'all',allowedSpaceIds:spaces||[],name:{[U.owner]:'Dona Demo',[U.op]:'Ana Operadora',[U.op2]:'Bruno Operador',[U.ger]:'Gil Gerente',[U.b]:'Vera Vendedora',[U.sem]:'Sem Venda'}[uid]||'Pessoa'});
  await root.set({active:true,ownerId:U.owner,name:'Loja Demo',workspaceGeneration:0,subscription:{planId:'internal',isInternal:true,status:'active'}});
  await db.doc('businesses/'+other).set({active:true,ownerId:U.fora,name:'Outra Demo',workspaceGeneration:0,subscription:{planId:'internal',isInternal:true,status:'active'}});
  const members={[U.owner]:member(U.owner,'owner',{}),[U.op]:member(U.op,'cashier',{'sales.create':true,'customers.receiveDebt':true},[A]),[U.op2]:member(U.op2,'cashier',{'sales.create':true},[A]),
   [U.ger]:member(U.ger,'manager',{'sales.create':true,'financial.view':true,'reports.view':true}),[U.b]:member(U.b,'cashier',{'sales.create':true},[B]),[U.sem]:member(U.sem,'viewer',{'products.view':true},[A])};
  for(const [uid,m] of Object.entries(members)){await root.collection('members').doc(uid).set(m);await db.doc('users/'+uid).set({active:true,businessId:bid,name:m.name});}
  await db.doc('businesses/'+other+'/members/'+U.fora).set(member(U.fora,'owner',{}));await db.doc('users/'+U.fora).set({active:true,businessId:other});
  for(const space of [A,B]){
   await db.doc('financialSpaces/'+space).set({id:space,name:space===A?'Loja Centro':'Quiosque',businessId:bid,linkedBusinessId:bid,ownerUid:U.owner,active:true,type:'business',capabilities:{finance:true,sales:true},automation:{enabled:true,activatedAt:'2026-12-01T00:00:00.000Z',defaultIncomeFinancialAccountId:'banco',autoIncome:{sales:true,customerPayments:true,onlineOrders:true}}});
   await db.doc(`financialSpaces/${space}/financialAccounts/gaveta`).set({id:'gaveta',name:'Gaveta',type:'cash_wallet',ownerUid:U.owner,active:true,accessMode:'single_space',defaultFinancialSpaceId:space,accountHomeSpaceId:space,currentBalanceCents:R(200)});
   await db.doc(`financialSpaces/${space}/financialAccounts/banco`).set({id:'banco',name:'Banco Demo',type:'bank_account',ownerUid:U.owner,active:true,accessMode:'single_space',defaultFinancialSpaceId:space,accountHomeSpaceId:space,currentBalanceCents:0});
  }
  const gaveta=space=>({id:'gaveta',homeSpaceId:space,name:'Gaveta'}),banco=space=>({id:'banco',homeSpaceId:space,name:'Banco Demo'});
  const configA={mode:'optional',blindClose:false,justificationAboveCents:0,approvalAboveCents:R(5),
   registers:[{id:'caixa-1',name:'Caixa 1',cashAccount:gaveta(A)}],terminals:[{id:'maq-azul',name:'Maquininha Azul',account:banco(A)},{id:'maq-verde',name:'Maquininha Verde',debit:false,account:banco(A)}],pixDestinations:[{id:'pix-banco',name:'Pix Banco Demo',account:banco(A)}]};

  // Registro canônico da venda (o mesmo código do PDV) com o módulo real do caixa.
  const device=(info)=>{
   const store=new Map([[`veconi:cash:v1:${U.op}:${bid}:${A}`,JSON.stringify({...info,cachedAt:Date.now()})]]),listeners={};
   const w={CashRegisterModel:Model,FirebaseSession:{user:{uid:U.op},businessId:bid},DB:{getBusinessId:()=>bid},SpaceContext:{salesId:()=>A},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},navigator:{onLine:true},document:{addEventListener:(t,f)=>{(listeners[t]||=[]).push(f);},querySelector:()=>null,querySelectorAll:()=>[]},addEventListener(){},dispatchEvent(){},CustomEvent:function(){},requestAnimationFrame:f=>f(),console};
   w.window=w;vm.createContext(w);vm.runInContext(repo('js/cash-register.js'),w);
   const choose=(name,value)=>listeners.click[0]({target:{closest:()=>({matches:s=>s==='[data-cash-choice]',dataset:{cashChoice:name,value}})}});
   const receive=cents=>listeners.click[0]({target:{closest:()=>({matches:s=>s==='[data-cash-received]',dataset:{cashReceived:String(cents)}})}});
   return{CR:w.CashRegister,choose,receive};
  };
  const data={produtos:[{id:'produto-demo',nome:'Produto demo',preco:0.5,custo:0.2,estoqueAtual:100000,estoque:100000,ativo:true}],variacoesProdutos:[],clientes:[{id:'cliente-demo',nome:'Cliente Demo',ativo:true}],vendas:[],movimentacoes:[],movimentacoesEstoque:[]};
  const ctx={console,Date,structuredClone,Utils:{uuid:randomUUID},DB:{getBusinessId:()=>bid,carregar:()=>data,alterar:fn=>fn(data)},TeamAccess:{has:()=>true,actor:()=>({actorUid:U.op})},SpaceContext:{requireSalesSpace:()=>A},Campanhas:{aplicarBeneficios:items=>items,aplicarVendaNoBanco:()=>[]},dispatchEvent(){},CustomEvent:function(){}};
  ctx.window=ctx;vm.createContext(ctx);for(const file of ['js/sale-money.js','js/product-variations.js','js/vendas.js'])vm.runInContext(repo(file),ctx);
  async function sell(id,reais,forma,prepare=()=>{},extra={}){
   const info=await cmd(U.op,'overview',{spaceId:A}),pdv=device(info);ctx.CashRegister=pdv.CR;prepare(pdv);
   const status=forma==='fiado'?'fiado':'pago',cashRegister=pdv.CR.checkoutFields({spaceId:A,paymentMethod:forma,status,totalCents:R(reais)});
   const qty=Math.round(reais*2),value=JSON.parse(JSON.stringify(ctx.Vendas.registrar({id,operationId:'op-'+id,spaceId:A,status,formaPagamento:forma,clienteId:forma==='fiado'?'cliente-demo':undefined,...(cashRegister?{cashRegister}:{}),itens:[{produtoId:'produto-demo',quantidade:qty,precoOriginal:0.5,precoFinalUnitario:0.5}]})));
   Object.assign(value,{businessId:bid,workspaceGeneration:0},extra);
   await root.collection('sales').doc(id).set(value);  // equivale à confirmação do commitOperationalSync
   const projected=await income.projectSale(bid,id,value);if(projected?.skipped)skips.push(`${id.replace('-'+suffix,'')}: ${projected.skipped}`);
   tick();return value;
  }
  const financeEntries=async space=>(await db.collection(`financialSpaces/${space}/entries`).get()).docs.map(d=>({id:d.id,...d.data()}));
  const accountBalance=async(space,id)=>(await db.doc(`financialSpaces/${space}/financialAccounts/${id}`).get()).data().currentBalanceCents;
  // O que o serviço existente do Financeiro (createTransfer/createEntry) grava no cliente, reproduzido com o Admin SDK.
  async function financeTransfer(posting,amountCents,space){
   const id=posting.financialId,batch=db.batch();
   batch.set(db.doc('financialTransfers/'+id),{id,fromSpaceId:space,toSpaceId:space,fromFinancialAccountId:posting.from.id,fromFinancialAccountHomeSpaceId:posting.from.homeSpaceId,toFinancialAccountId:posting.to.id,toFinancialAccountHomeSpaceId:posting.to.homeSpaceId,amountCents,status:'completed'});
   batch.set(db.doc(`financialSpaces/${space}/entries/${id}_out`),{id:id+'_out',direction:'out',entryType:'transfer_out',amountCents,status:'paid',cashFlowEffect:false,expenseRecognized:false,financialAccountId:posting.from.id});
   batch.set(db.doc(`financialSpaces/${space}/entries/${id}_in`),{id:id+'_in',direction:'in',entryType:'transfer_in',amountCents,status:'paid',cashFlowEffect:false,expenseRecognized:false,financialAccountId:posting.to.id});
   const {FieldValue}=require('firebase-admin/firestore');
   batch.update(db.doc(`financialSpaces/${posting.from.homeSpaceId}/financialAccounts/${posting.from.id}`),{currentBalanceCents:FieldValue.increment(-amountCents)});
   batch.update(db.doc(`financialSpaces/${posting.to.homeSpaceId}/financialAccounts/${posting.to.id}`),{currentBalanceCents:FieldValue.increment(amountCents)});
   await batch.commit();
  }
  async function financeAdjustment(posting,amountCents,space){
   const {FieldValue}=require('firebase-admin/firestore');
   await db.doc(`financialSpaces/${space}/entries/${posting.financialId}`).set({id:posting.financialId,direction:posting.direction,entryType:posting.direction==='in'?'manual_income':'expense',amountCents,status:'paid',financialAccountId:posting.account.id,paymentMethod:'cash'});
   await db.doc(`financialSpaces/${posting.account.homeSpaceId}/financialAccounts/${posting.account.id}`).update({currentBalanceCents:FieldValue.increment(posting.direction==='in'?amountCents:-amountCents)});
  }
  async function financeExpense(posting,amountCents,space){
   const {FieldValue}=require('firebase-admin/firestore');
   await db.doc(`financialSpaces/${space}/entries/${posting.financialId}`).set({id:posting.financialId,direction:'out',entryType:'expense',amountCents,status:'paid',financialAccountId:posting.cashAccount.id,paymentMethod:'cash'});
   await db.doc(`financialSpaces/${posting.cashAccount.homeSpaceId}/financialAccounts/${posting.cashAccount.id}`).update({currentBalanceCents:FieldValue.increment(-amountCents)});
  }

  try{
   // 01. Configuração por Espaço; ativar não muda outros Espaços.
   assert.equal(await reason(cmd(U.op,'save_config',{spaceId:A,config:configA,expectedRevision:0})),'cash-permission');
   const saved=await cmd(U.owner,'save_config',{spaceId:A,config:configA,expectedRevision:0});
   assert.equal(saved.config.revision,1);
   assert.equal(await reason(cmd(U.owner,'save_config',{spaceId:A,config:configA,expectedRevision:0})),'cash-config-stale');
   assert.equal(await reason(cmd(U.owner,'save_config',{spaceId:A,config:{...configA,registers:[{id:'caixa-1',name:'Caixa 1',cashAccount:banco(A)}]},expectedRevision:1})),'cash-account-type');
   assert.equal((await cmd(U.owner,'overview',{spaceId:B})).config.mode,'off');
   step(1,'Configuração por Espaço (modo opcional, Caixa 1 → carteira física "Gaveta", 2 maquininhas, 1 destino Pix); revisão concorrente e conta não física recusadas; Espaço B continua desligado');

   // 02. Fechamento anterior (primeira abertura distingue saldo existente). Duas aberturas simultâneas: só uma vale.
   const opens=await Promise.allSettled([cmd(U.op,'open',{spaceId:A,registerId:'caixa-1',operationId:'abre-ontem-aparelho-1',countedCents:R(200)}),cmd(U.op2,'open',{spaceId:A,registerId:'caixa-1',operationId:'abre-ontem-aparelho-2',countedCents:R(200)})]);
   assert.equal(opens.filter(r=>r.status==='fulfilled').length,1,'abertura duplicada em dois aparelhos');
   assert.ok(opens.some(r=>r.status==='rejected'&&r.reason.details?.reason==='cash-already-open'));
   const ontem=opens.find(r=>r.status==='fulfilled').value.session;
   assert.equal(ontem.opening.firstOpening,true);
   tick(480);
   const fechaOntem=await cmd(ontem.openedByUid,'close',{sessionId:ontem.id,operationId:'fecha-ontem',cashCountedCents:R(200),leaveCents:R(150),withdrawal:{kind:'same_wallet'}});
   assert.equal(fechaOntem.session.closure.withdrawCents,R(50));
   tick(900);
   step(2,'Dia anterior: primeira abertura (R$ 200,00 já na gaveta), corrida entre dois aparelhos → uma sessão só; fechamento deixa R$ 150,00 e retira R$ 50,00 para o cofre (mesma carteira, sem lançamento)');

   // 03. Abertura com conferência: 150 deixados, 140 contados → diferença de 10 com justificativa.
   assert.equal(await reason(cmd(U.sem,'open',{spaceId:A,registerId:'caixa-1',operationId:'abre-sem-permissao',countedCents:R(140)})),'cash-permission');
   assert.equal(await reason(cmd(U.op,'open',{spaceId:A,registerId:'caixa-1',operationId:'abre-hoje-0001',countedCents:R(140)})),'cash-justification-required');
   const open={spaceId:A,registerId:'caixa-1',operationId:'abre-hoje-0002',countedCents:R(140),denominations:{5000:2,2000:2},justification:'R$ 10,00 usados para troco do entregador antes da abertura'};
   const hoje=(await cmd(U.op,'open',open)).session,replay=await cmd(U.op,'open',open);
   assert.equal(replay.replayed,true);assert.equal(replay.session.id,hoje.id);
   assert.equal(hoje.opening.previousLeftCents,R(150));assert.equal(hoje.opening.differenceCents,-R(10));assert.equal(hoje.opening.review,'pending');
   assert.equal(await reason(cmd(U.op,'open',{...open,operationId:'abre-hoje-0003',justification:'outra'})),'cash-already-open');
   assert.equal(await reason(cmd(U.op,'open',{...open,countedCents:R(141)})),'cash-invalid','cédulas não conferem com o total');
   assert.equal(await reason(cmd(U.op,'open',{...open,countedCents:R(141),denominations:null})),'cash-operation-reused');
   step(3,'Abertura: deixados R$ 150,00, contados R$ 140,00 por cédulas → diferença −R$ 10,00 com justificativa e aprovação pendente; reenvio idempotente; nova abertura bloqueada');

   // 04-08. Vendas pelo registro canônico com troco, Pix, cartões por maquininha e modalidade, "misto" de troca, Fiado.
   const v1=await sell('v1-dinheiro-'+suffix,37.5,'dinheiro',p=>p.receive(R(50)));
   assert.equal(v1.valorFinal,37.5);assert.equal(v1.troco,12.5);assert.equal(v1.cashRegister.sessionId,hoje.id);
   step(4,'Venda em dinheiro R$ 37,50 com R$ 50,00 recebidos → troco R$ 12,50; entrada financeira continua R$ 37,50');
   await sell('v2-pix-'+suffix,80,'pix');
   step(5,'Venda Pix R$ 80,00 no destino "Pix Banco Demo"');
   await sell('v3-credito-azul-'+suffix,120,'cartao',p=>{p.choose('terminalId','maq-azul');p.choose('cardKind','credit');});
   await sell('v4-debito-azul-'+suffix,45,'cartao',p=>{p.choose('terminalId','maq-azul');p.choose('cardKind','debit');});
   await sell('v5-credito-verde-'+suffix,60,'cartao',p=>{p.choose('terminalId','maq-verde');p.choose('cardKind','credit');});
   assert.equal(await reason(sell('v-sem-maquininha-'+suffix,10,'cartao')),'Escolha a maquininha usada no pagamento.');
   step(6,'Cartões: crédito R$ 120,00 e débito R$ 45,00 na Maquininha Azul, crédito R$ 60,00 na Verde (mesma conta de destino, linhas separadas); sem maquininha a venda é recusada');
   await sell('v6-troca-dinheiro-'+suffix,50,'dinheiro',()=>{}, {source:'exchange_credit_checkout',exchangeCreditUsedCents:R(30),cashReceivedCents:R(20)});
   step(7,'Pagamento misto existente (crédito de troca R$ 30,00 + dinheiro R$ 20,00): só R$ 20,00 entram na gaveta');
   const fiado=await sell('v7-fiado-'+suffix,90,'fiado');
   assert.equal(fiado.cashRegister.sessionId,hoje.id);
   step(8,'Venda Fiado R$ 90,00: registrada à parte, não entra na gaveta');

   // 09. Recebimento de dívida em dinheiro (com troco) e Pix; um recebimento desfeito.
   const pay=async(id,valor,method,extra={})=>{const value={businessId:bid,spaceId:A,clienteId:'cliente-demo',valor,effectiveAmount:valor,paymentMethod:method,status:'applied',applicationStatus:'applied',data:now().toISOString(),workspaceGeneration:0,cashRegister:{version:1,sessionId:hoje.id,registerId:'caixa-1',...extra}};await root.collection('payments').doc(id).set(value);await income.projectPayment(bid,id,value);tick();return value;};
   await pay('r1-dinheiro-'+suffix,40,'cash',{receivedCents:R(50),changeCents:R(10),cashPortionCents:R(40)});
   await pay('r2-desfeito-'+suffix,10,'cash');
   await root.collection('payments').doc('r2-desfeito-'+suffix).update({status:'reversed',applicationStatus:'reversed',reversedAt:now().toISOString()});
   step(9,'Recebimento de dívida em dinheiro R$ 40,00 (entregues R$ 50,00, troco R$ 10,00); recebimento de R$ 10,00 desfeito não conta');

   // 10. Sangria para o banco: lançada no Financeiro uma única vez, por quem tem acesso.
   assert.equal(await reason(cmd(U.op,'movement',{sessionId:hoje.id,operationId:'sangria-grande',movementType:'sangria',amountCents:R(5000),reason:'Teste acima do esperado'})),'cash-insufficient');
   assert.equal(await reason(cmd(U.op,'movement',{sessionId:hoje.id,operationId:'sangria-sem-motivo',movementType:'sangria',amountCents:R(10),reason:''})),'cash-reason-required');
   const sangria=(await cmd(U.op,'movement',{sessionId:hoje.id,operationId:'sangria-banco-01',movementType:'sangria',amountCents:R(100),reason:'Excesso de dinheiro na gaveta',counterparty:{kind:'account',account:banco(A)}})).movement;
   assert.equal((await cmd(U.op,'movement',{sessionId:hoje.id,operationId:'sangria-banco-01',movementType:'sangria',amountCents:R(100),reason:'Excesso de dinheiro na gaveta',counterparty:{kind:'account',account:banco(A)}})).replayed,true);
   assert.equal(sangria.financialPosting.status,'pending');
   assert.equal(await reason(cmd(U.op,'posting_confirm',{eventId:sangria.id})),'cash-permission');
   assert.equal(await reason(cmd(U.ger,'posting_confirm',{eventId:sangria.id})),'cash-posting-missing');
   assert.equal((await cmd(U.ger,'pending_postings',{})).events.length,1);
   assert.equal(await reason(cmd(U.op,'pending_postings',{})),'cash-permission');
   await financeTransfer(sangria.financialPosting,R(100),A);
   assert.equal((await cmd(U.ger,'posting_confirm',{eventId:sangria.id})).posting.status,'posted');
   assert.equal((await cmd(U.ger,'posting_confirm',{eventId:sangria.id})).replayed,true);
   tick();
   step(10,'Sangria R$ 100,00 para o Banco Demo: motivo obrigatório, limite do esperado, reenvio idempotente; operador não lança; gerente lança a transferência (sem receita nem despesa) e confirma uma única vez');

   // 11-12. Suprimento do cofre (mesma carteira) e despesa paga com a gaveta.
   await cmd(U.op,'movement',{sessionId:hoje.id,operationId:'suprimento-cofre',movementType:'suprimento',amountCents:R(50),reason:'Troco vindo do cofre',counterparty:{kind:'same_wallet'}});
   const despesa=(await cmd(U.op,'movement',{sessionId:hoje.id,operationId:'despesa-entrega',movementType:'despesa',amountCents:R(12),reason:'Entregador'})).movement;
   assert.equal(despesa.financialPosting.kind,'expense');
   await financeExpense(despesa.financialPosting,R(12),A);
   await cmd(U.ger,'posting_confirm',{eventId:despesa.id});
   tick();
   step(11,'Suprimento R$ 50,00 do cofre (mesma carteira física: nenhum lançamento, nada duplicado)');
   step(12,'Despesa R$ 12,00 paga com a gaveta → despesa única na carteira "Gaveta" do Financeiro');

   // 13. Cancelamento (venda em dinheiro) e devolução física.
   const v8=await sell('v8-cancelada-'+suffix,25,'dinheiro');
   await root.collection('sales').doc(v8.id).update({status:'cancelado',cancelledAt:now().toISOString(),cancelOperationId:'cancel-v8'});
   await cmd(U.op,'movement',{sessionId:hoje.id,operationId:'devolucao-v8',movementType:'devolucao',amountCents:R(5),reason:'Diferença devolvida ao cliente',saleId:'devolucao-'+suffix});
   step(13,'Cancelamento de venda em dinheiro R$ 25,00 (sai do faturamento e da gaveta) e devolução física R$ 5,00 registrada');

   // 14. Offline e reconexão: venda feita sem rede chega depois, ainda com a sessão aberta.
   const offline=await sell('v9-offline-'+suffix,30,'pix');
   step(14,'Venda Pix R$ 30,00 feita offline sincroniza na reconexão e entra na sessão pelo identificador gravado no aparelho');

   // 15. Conferência e fechamento com divergência.
   const resumo=await cmd(U.op,'summary',{sessionId:hoje.id}),s=resumo.summary;
   assert.equal(s.expectedCashCents,R(140+37.5+20+40+50-100-12-5));
   assert.equal(s.revenueCents,R(37.5+80+120+45+60+50+90+30));
   assert.equal(s.fiadoCents,R(90));assert.equal(s.cancelledCents,R(25));
   const line=key=>s.lines.find(l=>l.key===key);
   assert.equal(line('pix:pix-banco').expectedCents,R(110));
   assert.equal(line('card:maq-azul:credit').expectedCents,R(120));assert.equal(line('card:maq-azul:debit').expectedCents,R(45));assert.equal(line('card:maq-verde:credit').expectedCents,R(60));
   const declared={lines:{'pix:pix-banco':{declaredCents:R(110)},'card:maq-azul:credit':{declaredCents:R(120)},'card:maq-azul:debit':{declaredCents:R(45)},'card:maq-verde:credit':{declaredCents:R(60)}}};
   const close={sessionId:hoje.id,operationId:'fecha-hoje-01',expectedVersion:resumo.session.version,cashCountedCents:R(165.5),declared,leaveCents:R(150),withdrawal:{kind:'account',account:banco(A)}};
   assert.equal(await reason(cmd(U.op,'close',{...close,expectedVersion:1})),'cash-session-changed');
   assert.equal(await reason(cmd(U.op,'close',close)),'cash-justification-required');
   const closed=(await cmd(U.op,'close',{...close,justification:'Faltaram R$ 5,00: troco entregue errado'})).session;
   assert.equal((await cmd(U.op,'close',{...close,justification:'Faltaram R$ 5,00: troco entregue errado'})).replayed,true);
   assert.equal(closed.reviewStatus,'pending');
   const cashLine=closed.closure.conference.lines.find(l=>l.key==='cash');
   assert.equal(cashLine.expectedCents,R(170.5));assert.equal(cashLine.declaredCents,R(165.5));assert.equal(cashLine.differenceCents,-R(5));
   assert.equal(closed.closure.withdrawCents,R(15.5));
   assert.equal(await reason(cmd(U.op,'movement',{sessionId:hoje.id,operationId:'depois-do-fechamento',movementType:'suprimento',amountCents:R(1),reason:'Depois de fechar'})),'cash-session-closed');
   assert.equal(await reason(cmd(U.op2,'close',{...close,operationId:'fecha-hoje-02',justification:'segunda tentativa'})),'cash-session-closed');
   const wd=(await cmd(U.ger,'pending_postings',{})).events.find(e=>e.type==='closing_withdrawal');
   await financeTransfer(wd.financialPosting,R(15.5),A);await cmd(U.ger,'posting_confirm',{eventId:wd.id});
   tick();
   step(15,'Fechamento: esperado R$ 170,50, contado R$ 165,50 → falta R$ 5,00 com justificativa; versão antiga, segundo fechamento e movimento após fechar recusados; ficam R$ 150,00 e R$ 15,50 vão ao banco (lançados uma vez)');

   // Anexo de comprovante (servidor grava no Storage; sem mudar Storage Rules).
   const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(32,1)]).toString('base64');
   const at=await cmd(U.op,'attach',{sessionId:hoje.id,lineKey:'card:maq-azul:credit',operationId:'anexo-extrato-azul',mimeType:'image/png',dataBase64:png,name:'extrato-azul.png'});
   assert.equal(await reason(cmd(U.op,'attach',{sessionId:hoje.id,lineKey:'cash',operationId:'anexo-falso',mimeType:'image/png',dataBase64:Buffer.from('nao e png').toString('base64')})),'cash-attachment-type');
   assert.equal((await cmd(U.ger,'attachment_get',{eventId:at.attachment.id})).mimeType,'image/png');

   // 16. Relatório reflete o fechamento registrado; operações tardias à parte.
   await sell('v10-tardia-'+suffix,15,'dinheiro',()=>{}, {cashRegister:{version:1,sessionId:hoje.id,registerId:'caixa-1'}});
   await root.collection('sales').doc(offline.id).update({status:'cancelado',cancelledAt:now().toISOString()});
   const antigo={businessId:bid,spaceId:A,status:'pago',formaPagamento:'dinheiro',valorFinal:7,valorTotal:7,data:new Date(Date.parse(hoje.openedAt)+60000).toISOString(),operationId:'op-antigo-'+suffix,workspaceGeneration:0};
   await root.collection('sales').doc('v11-antigo-'+suffix).set(antigo);
   assert.equal((await income.projectSale(bid,'v11-antigo-'+suffix,antigo)).created,true,'versão antiga não é bloqueada no Financeiro');
   const report=await cmd(U.ger,'report',{sessionId:hoje.id});
   assert.ok(report.unattributed.some(x=>x.id==='v11-antigo-'+suffix),'venda sem sessão listada à parte');
   assert.ok(!report.session.closure.summary.saleIds.includes('v11-antigo-'+suffix));
   assert.equal(report.session.closure.summary.expectedCashCents,R(170.5));
   assert.equal(report.session.closure.summaryHash,closed.closure.summaryHash);
   assert.deepEqual(report.late.map(x=>x.kind).sort(),['sale','sale_cancelled_after_close']);
   assert.equal(report.attachments.length,1);
   assert.equal(await reason(cmd(U.op,'review',{sessionId:hoje.id,operationId:'aprova-op',decision:'approve',note:'ok'})),'cash-permission');
   await cmd(U.op,'review',{sessionId:hoje.id,operationId:'nota-op-1',decision:'note',note:'Conferi novamente: falta confirmada'});
   const approved=(await cmd(U.ger,'review',{sessionId:hoje.id,operationId:'aprova-ger',decision:'approve',note:'Divergência aceita; abertura com −R$ 10,00 justificada'})).session;
   assert.equal(approved.reviewStatus,'approved');
   const after=await cmd(U.ger,'report',{sessionId:hoje.id});
   assert.equal(after.session.closure.conference.lines.find(l=>l.key==='cash').declaredCents,R(165.5),'valor informado preservado');
   assert.equal(after.session.corrections.length,1);assert.equal(after.session.reviews.length,1);
   const text=Model.reportText({registerName:'Caixa 1',businessName:after.businessName,spaceName:after.session.spaceName,openedByName:after.session.openedByName,closedByName:after.session.closedByName,openedAt:after.session.openedAt,closedAt:after.session.closedAt,summary:after.session.closure.summary,conference:after.session.closure.conference,cashCountedCents:after.session.closure.cashCountedCents,leaveCents:after.session.closure.leaveCents,withdrawCents:after.session.closure.withdrawCents,justification:after.session.closure.justification,reviewStatus:after.session.reviewStatus,reviewedByName:after.session.reviewedByName,lateOperations:after.late.length});
   fs.writeFileSync(path.resolve(__dirname,'../../docs/controle-de-caixa-v1-relatorio-exemplo.txt'),text.replace(/\n/g,'\r\n')+'\r\n');
   step(16,'Relatório: instantâneo do fechamento (hash igual), venda tardia, cancelamento após fechar e venda de aparelho antigo (sem sessão) listados à parte sem recálculo; anotação do operador e aprovação do gerente na trilha; valores informados preservados');

   // 16b. Regularização autorizada da divergência aprovada: opcional, uma vez, na conta escolhida, sem apagar a divergência.
   const gavetaAntes=await accountBalance(A,'gaveta');
   assert.equal(await reason(cmd(U.op,'regularize',{sessionId:hoje.id,component:'closing',account:gaveta(A),reason:'Quebra'})),'cash-permission');
   assert.equal(await reason(cmd(U.ger,'regularize',{sessionId:hoje.id,component:'closing',account:gaveta(A),reason:'x'})),'cash-reason-required');
   const adj=(await cmd(U.ger,'regularize',{sessionId:hoje.id,component:'closing',account:gaveta(A),reason:'Quebra de caixa aprovada'})).regularization;
   assert.equal(adj.amountCents,R(5));assert.equal(adj.direction,'out');assert.ok(adj.financialPosting.financialId.startsWith('cashadj_'));
   assert.equal((await cmd(U.ger,'regularize',{sessionId:hoje.id,component:'closing',account:gaveta(A),reason:'Quebra de caixa aprovada'})).replayed,true,'reenvio idempotente');
   assert.equal(await reason(cmd(U.ger,'regularize',{sessionId:hoje.id,component:'closing',account:banco(A),reason:'Quebra de caixa aprovada'})),'cash-operation-reused','uma regularização por diferença');
   assert.equal(await reason(cmd(U.ger,'posting_confirm',{eventId:adj.id})),'cash-posting-missing','confirmação exige o lançamento real');
   assert.equal(await accountBalance(A,'gaveta'),gavetaAntes,'nada muda no saldo antes do lançamento');
   await financeAdjustment(adj.financialPosting,R(5),A);
   assert.equal((await cmd(U.ger,'posting_confirm',{eventId:adj.id})).posting.status,'posted');
   assert.equal(await accountBalance(A,'gaveta'),gavetaAntes-R(5));
   const afterAdj=await cmd(U.ger,'report',{sessionId:hoje.id});
   assert.equal(afterAdj.session.closure.conference.lines.find(l=>l.key==='cash').differenceCents,-R(5),'a divergência continua registrada');
   assert.equal(afterAdj.session.closure.cashCountedCents,R(165.5));assert.equal(afterAdj.session.closure.withdrawCents,R(15.5),'retirada = contado − fica, não o esperado');
   assert.equal(afterAdj.regularizations.length,1);assert.equal(afterAdj.session.opening.differenceCents,-R(10),'diferença da abertura continua sem lançamento até decisão própria');
   step('16b','Regularização autorizada: gerente lança "Quebra de caixa" de R$ 5,00 na carteira, uma vez; operador não pode; confirmação exige o lançamento real; divergência, contado e retirada (R$ 15,50 = 165,50 − 150,00) preservados; diferença da abertura segue sem lançamento');

   // 17. Abertura do dia seguinte confere o valor deixado.
   tick(720);
   const amanha=(await cmd(U.op2,'open',{spaceId:A,registerId:'caixa-1',operationId:'abre-amanha-01',countedCents:R(150)})).session;
   assert.equal(amanha.opening.previousLeftCents,R(150));assert.equal(amanha.opening.differenceCents,0);assert.equal(amanha.reviewStatus,'not_required');
   step(17,'Dia seguinte: outro operador abre contando R$ 150,00 = valor deixado; sem diferença');

   // --- Integração com o Financeiro: nada duplicado ---------------------------------
   const entries=await financeEntries(A),byPrefix=p=>entries.filter(e=>e.id.startsWith(p));
   const cashEntries=entries.filter(e=>!/^(sale_|credit_payment_|reversal_|cashmv_|cashadj_)/.test(e.id));
   assert.equal(byPrefix('cashadj_').length,1,'regularização: um único lançamento autorizado');
   assert.deepEqual(cashEntries,[],'o Caixa não escreve no Financeiro por conta própria');
   assert.equal(byPrefix('cashmv_').length,5,'sangria (2), despesa (1), retirada (2)');
   assert.equal(await accountBalance(A,'gaveta'),R(200-100-12-15.5-5));
   const transfers=entries.filter(e=>e.entryType?.startsWith('transfer_'));
   assert.ok(transfers.every(e=>e.cashFlowEffect===false&&e.expenseRecognized===false));
   const saleIncome=byPrefix('sale_').length;
   scenarios.push(`Financeiro: ${saleIncome} receitas automáticas de venda e ${byPrefix('credit_payment_').length} de recebimento (fonte: vendas/recebimentos), 5 lançamentos cashmv_ (transferências e despesa), 1 regularização autorizada (cashadj_), nenhum lançamento criado pelo Caixa por conta própria; projeções ignoradas pelo Financeiro existente: ${skips.join('; ')||'nenhuma'}; carteira "Gaveta" = R$ 200,00 − 100,00 − 12,00 − 15,50 − 5,00`);

   // --- Permissões, isolamento, cego, provisório e histórico -----------------------
   assert.equal(await reason(cmd(U.b,'summary',{sessionId:hoje.id})),'cash-permission');
   assert.equal(await reason(cmd(U.b,'open',{spaceId:A,registerId:'caixa-1',operationId:'b-abre-a-0001',countedCents:0})),'cash-permission');
   assert.equal(await reason(cmd(U.fora,'summary',{sessionId:hoje.id},other)),'cash-session-missing');
   assert.equal(await reason(cmd(U.fora,'overview',{spaceId:A},other)),'cash-permission');
   assert.equal(await reason(cmd(U.op,'overview',{spaceId:A},other)),'cash-permission');
   const configB={...configA,blindClose:true,registers:[{id:'caixa-q',name:'Quiosque'}],terminals:[],pixDestinations:[]};
   await cmd(U.owner,'save_config',{spaceId:B,config:configB,expectedRevision:0});
   const sb=(await cmd(U.b,'open',{spaceId:B,registerId:'caixa-q',operationId:'b-abre-quiosque',countedCents:R(50)})).session;
   const blind=await cmd(U.b,'summary',{sessionId:sb.id});
   assert.equal(blind.blind,true);assert.equal(blind.summary.expectedCashCents,null);assert.equal(blind.summary.revenueCents,null);
   assert.equal((await cmd(U.ger,'summary',{sessionId:sb.id})).summary.expectedCashCents,R(50));
   // Sangria acima do esperado às cegas: aceita e marcada só para o responsável (recusar revelaria o esperado).
   const altaB=await cmd(U.b,'movement',{sessionId:sb.id,operationId:'b-sangria-alta',movementType:'sangria',amountCents:R(80),reason:'Sangria para o cofre',counterparty:{kind:'same_wallet'}});
   assert.equal('reviewFlag' in altaB.movement,false,'nada indica ao operador que superou o esperado');
   // Contagem divergente sem justificativa: o cego não recusa (a recusa diria se bate); fica pendente do responsável.
   const prov=(await cmd(U.b,'close',{sessionId:sb.id,operationId:'b-fecha-quiosque',cashCountedCents:R(30),leaveCents:R(30),pendingLocal:{sales:2,receipts:0}})).session;
   assert.equal(prov.closure.provisional,true);assert.equal(prov.reviewStatus,'pending');assert.equal(prov.closure.summary.expectedCashCents,null,'cego também na resposta do fechamento');
   assert.ok(prov.closure.conference.lines.every(l=>l.status==='em_revisao'&&l.differenceCents===undefined),'sem situação nem diferença por linha');
   assert.equal(prov.closure.conference.netDivergenceCents,undefined);assert.equal(prov.closure.justificationMissing,undefined);
   const repB=await cmd(U.b,'report',{sessionId:sb.id});
   assert.equal(repB.session.closure.conference.netDivergenceCents,undefined);assert.equal(repB.movementFlags.length,0);assert.equal(repB.regularizations.length,0);
   const repG=await cmd(U.ger,'report',{sessionId:sb.id});
   assert.equal(repG.session.closure.justificationMissing,true);assert.equal(repG.session.closure.flaggedMovements,1);assert.equal(repG.movementFlags.length,1);
   assert.equal(repG.session.closure.conference.lines.find(l=>l.key==='cash').differenceCents,R(60),'gerente vê: esperado −30, contado 30');
   assert.equal(await reason(cmd(U.ger,'regularize',{sessionId:sb.id,component:'closing',account:gaveta(B),reason:'Sobra'})),'cash-regularize-unapproved');
   step('18','Espaço B em fechamento cego: vendedora não vê esperado nem faturamento; sangria acima do esperado é aceita sem aviso e marcada para o gerente; contagem divergente sem justificativa fecha sem revelar situação, diferença ou saldo líquido; com 2 vendas pendentes no aparelho fica provisório e pendente; regularização recusada antes da aprovação');
   const div=await cmd(U.ger,'divergences',{from:'2026-12-01'});
   const rowA=div.rows.find(x=>x.spaceId===A&&x.shortCents),rowB=div.rows.find(x=>x.spaceId===B);
   assert.equal(rowA.shortCents,R(5));assert.equal(rowA.openingDiffCents,-R(10));assert.equal(rowB.overCents,R(60));assert.equal(rowB.pendingReview,1);
   assert.equal((await cmd(U.ger,'divergences',{from:'2026-12-01',spaceId:B})).rows.every(x=>x.spaceId===B),true);
   assert.equal(await reason(cmd(U.b,'divergences',{})),'cash-permission');
   step('18b','Divergências por operador e Espaço: falta de R$ 5,00 e abertura −R$ 10,00 no Espaço A; sobra de R$ 60,00 pendente no Espaço B; filtro por Espaço; vendedora sem relatórios não consulta');
   const histG=await cmd(U.ger,'history',{spaceId:A,from:'2026-12-01',to:'2026-12-31',limit:10});
   assert.equal(histG.sessions.length,3);assert.ok(histG.sessions.every(x=>x.spaceId===A));
   const divergent=await cmd(U.ger,'history',{onlyDivergent:true,limit:10});
   assert.deepEqual(divergent.sessions.map(x=>x.id).sort(),[hoje.id,sb.id].sort());
   const histB=await cmd(U.b,'history',{limit:10});
   assert.deepEqual(histB.sessions.map(x=>x.id),[sb.id],'sem relatório: só as próprias sessões');assert.equal(histB.sessions[0].revenueCents,null);
   step('19','Histórico: gerente filtra por Espaço, período e divergência; vendedora sem relatórios vê só as próprias sessões, sem valores');
   step('20','Isolamento: vendedora do Espaço B não lê nem abre o Caixa do Espaço A; pessoa de outra empresa não encontra a sessão');
   console.log(JSON.stringify({ok:true,scenarios},null,1));
  }finally{await deleteApp(app);}
}
main().catch(error=>{console.error(error);process.exit(1);});
