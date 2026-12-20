'use strict';
// Incidente "Desfazer venda" + vendas presas (V242.18.2), com dados fictícios e o código real da fila.
// 1. Com internet instável, o Desfazer gastou os 6 envios; o recibo do servidor dizia "ausente"
//    (nada aplicado), mas a fila o marcou como esgotado e nunca mais o reenviou.
// 2. As vendas seguintes do mesmo produto ficaram retidas atrás dele (retryCount 0) e "Sincronizar"
//    terminou com sent 0.
// Agora: renovação de um único envio (Sincronizar, conexão recuperada ou pausa), sempre depois de
// ler o recibo de novo e com o mesmo operationId; a ordem é preservada e nada é duplicado.
const test = require('node:test'), assert = require('node:assert/strict');
const {queueRuntime, fakeServer} = require('./helpers/sync-queue-runtime.cjs');

const uid = 'qa-owner', businessId = 'qa-shop', MIN = 60 * 1000;
const base = {businessId, userId: uid, workspaceGeneration: 0, syncProtocolVersion: 1, payloadVersion: 4, status: 'pending'};
const undo = id => ({...base, queueId: id, operationId: id, payload: {eventKind: 'sale_undo', fiadoHistoryVersion: 1, writes: [
  {entityType: 'sales', entityId: 'venda-errada', operation: 'update', before: {id: 'venda-errada', clienteId: 'cliente-a', formaPagamento: 'fiado', status: 'fiado', itens: [{produtoId: 'produto-qa', quantidade: 1}]},
    data: {active: false, deletedAt: '2026-11-16T11:59:00.000Z'}},
  {entityType: 'clients', entityId: 'cliente-a', operation: 'update', before: {saldo: -24, financialVersion: 2}, data: {saldo: -12, financialVersion: 3}},
  {entityType: 'stockMovements', entityId: 'mov-' + id, operation: 'create', data: {operationId: id, produtoId: 'produto-qa', tipo: 'venda_desfeita', quantidade: 1}},
]}});
const sale = (id, client) => ({...base, queueId: id, operationId: id, payload: {eventKind: 'sale', writes: [
  {entityType: 'sales', entityId: 'venda-' + id, operation: 'create', data: {operationId: id, clienteId: client, status: 'pago', formaPagamento: 'dinheiro', itens: [{produtoId: 'produto-qa', quantidade: 1}]}},
  {entityType: 'stockMovements', entityId: 'mov-' + id, operation: 'create', data: {operationId: id, produtoId: 'produto-qa', tipo: 'saida_venda', quantidade: -1}},
]}});
const laterSales = () => Array.from({length: 6}, (_, i) => sale('venda-posterior-' + (i + 1), 'cliente-' + (i + 1)));

// Reads answer, commits fail: the instability seen in the incident.
function flakyServer() {
  const server = fakeServer();let commitsDown = true;
  const handler = async (name, request, context) => {
    if (commitsDown && name === 'commitOperationalSync') throw Object.assign(Error('Service Unavailable'), {code: 'functions/unavailable'});
    return server(name, request, context);
  };
  return Object.assign(handler, {server, up() { commitsDown = false; }});
}
const commits = (h, id) => h.calls.filter(call => call.name === 'commitOperationalSync' && (!id || call.request.item.operationId === id));

async function exhausted() {
  const server = flakyServer();
  const h = queueRuntime(new Map([[uid + ':' + businessId, JSON.stringify([undo('desfazer-qa'), ...laterSales()])]]), {server});
  await h.run();
  for (let i = 0; i < 6; i++) await h.advance();
  const [head, ...rest] = h.queue();
  assert.equal(head.lastErrorCode, 'sync-retry-exhausted', 'reprodução: Desfazer esgotado com recibo ausente');
  assert.equal(commits(h, 'desfazer-qa').length, 6);
  assert.equal(rest.length, 6);
  assert.ok(rest.every(item => !item.lastAttemptAt && !item.attempts), 'reprodução: vendas posteriores nunca tentadas');
  assert.equal(h.timers.size, 0, 'sem laço automático depois de esgotar');
  return {h, server};
}

test('incidente: com a internet de volta, Sincronizar reenvia o mesmo Desfazer e libera as 6 vendas na ordem', async () => {
  const {h, server} = await exhausted();
  server.up();
  const result = await h.context.processSyncQueue({force: true, manualRetry: true});
  assert.equal(result.sent, 7, 'antes: sent 0');
  assert.deepEqual(h.queue(), []);
  const order = commits(h).slice(6).map(call => call.request.item.operationId);
  assert.deepEqual(order, ['desfazer-qa', ...laterSales().map(item => item.operationId)], 'Desfazer primeiro, depois as vendas');
  assert.equal(server.server.applied.size, 7, 'cada operação aplicada uma única vez');
  const receiptBeforeResend = h.calls.findLastIndex(call => call.name === 'getOperationalSyncReceipt' && call.request.operationId === 'desfazer-qa');
  assert.ok(receiptBeforeResend >= 0 && receiptBeforeResend < h.calls.findIndex((call, i) => i > 11 && call.name === 'commitOperationalSync'), 'recibo lido antes do reenvio');
});

test('sem ação da pessoa: depois da pausa, a próxima sincronização automática recupera sozinha', async () => {
  const {h, server} = await exhausted();
  server.up();
  h.tick(5 * MIN);
  await h.run();
  assert.equal(commits(h).length, 6, 'antes da pausa nada é reenviado');
  h.tick(10 * MIN);
  await h.run();
  assert.deepEqual(h.queue(), []);
  assert.equal(server.server.applied.size, 7);
});

test('conexão recuperada: a renovação não espera a pausa', async () => {
  const {h, server} = await exhausted();
  server.up();
  h.tick(6 * MIN);
  h.context.__d3.setRestored(h.clock());
  await h.run();
  assert.deepEqual(h.queue(), []);
  assert.equal(server.server.applied.size, 7);
});

test('servidor ainda fora: cada renovação custa um único envio e volta a esgotar, sem laço', async () => {
  const {h} = await exhausted();
  await h.context.processSyncQueue({force: true, manualRetry: true});
  assert.equal(commits(h, 'desfazer-qa').length, 7);
  for (let i = 0; i < 3 && h.timers.size; i++) await h.advance();
  assert.equal(commits(h, 'desfazer-qa').length, 7, 'nenhum envio extra antes da próxima renovação');
  assert.equal(h.queue()[0].lastErrorCode, 'sync-retry-exhausted');
  assert.equal(h.queue()[0].exhaustedRenewals, 1);
  assert.equal(h.timers.size, 0);
  assert.ok(h.queue().slice(1).every(item => !item.lastAttemptAt), 'ordem preservada: vendas continuam esperando');
});

test('recebimento esgotado nunca é renovado', async () => {
  const payment = {...base, queueId: 'pagamento-qa', operationId: 'pagamento-qa', status: 'error', lastErrorCode: 'sync-retry-exhausted', syncConfirmationPending: true,
    attempts: 7, lastAttemptAt: '2026-11-16T10:00:00.000Z', payload: {eventKind: 'payment', writes: [{entityType: 'payments', entityId: 'pagamento-qa', operation: 'create', data: {operationId: 'pagamento-qa', clienteId: 'cliente-a', valor: 12}}]}};
  const server = fakeServer(), h = queueRuntime(new Map([[uid + ':' + businessId, JSON.stringify([payment])]]), {server});
  await h.context.processSyncQueue({force: true, manualRetry: true});
  assert.equal(commits(h).length, 0);
  assert.equal(h.queue()[0].status, 'error');
});

test('recusa definitiva do servidor é resultado conhecido: não retém as vendas seguintes', async () => {
  const server = flakyServer();
  const h = queueRuntime(new Map([[uid + ':' + businessId, JSON.stringify([undo('desfazer-qa'), ...laterSales()])]]), {server});
  await h.run();                                               // 1º envio sem resposta
  server.up();
  server.server.reject('failed-precondition', 'Atalho restrito à última venda. Use o cancelamento canônico.', {reason: 'last_sale_shortcut_only'});
  await h.advance();                                           // recibo ausente, reenvio recusado
  assert.equal(h.queue()[0].lastErrorOutcome, 'rejected');
  await h.run();
  assert.equal(h.queue().length, 1, 'só o Desfazer recusado fica para revisão');
  assert.equal(server.server.applied.size, 6);
});

async function stalledSale() {
  const server = flakyServer(), original = sale('original','qa-client');
  const stores = new Map([[uid+':'+businessId,JSON.stringify([original])]]);
  const h = queueRuntime(stores,{server});
  await h.run();
  for(let i=0;i<6;i++) await h.advance();
  assert.equal(commits(h).length,6);
  assert.equal(h.queue()[0].lastErrorCode,'sync-retry-exhausted');
  assert.equal(h.timers.size,1);
  assert.equal([...h.timers.values()][0].at-Date.parse(h.queue()[0].lastAttemptAt),15*MIN);
  return {h,server,original,setQueue:q=>stores.set(uid+':'+businessId,JSON.stringify(q))};
}

test('venda sem novo gatilho: aguarda 15 min, consulta recibo e usa o mesmo pacote uma vez',async()=>{
  const {h,server,original,setQueue}=await stalledSale();
  const other={...sale('other','qa-other'),status:'error',lastErrorCode:'failed-precondition'};
  setQueue([...h.queue(),other]);
  server.up();
  const n=h.calls.length;
  await h.advance();
  assert.deepEqual(h.calls.slice(n).map(c=>c.name),['getOperationalSyncReceipt','commitOperationalSync']);
  assert.deepEqual(commits(h).at(-1).request.item.payload,original.payload);
  assert.equal(commits(h).at(-1).request.item.operationId,original.operationId);
  assert.equal(server.server.applied.size,1);
  assert.deepEqual(h.queue(),[other]);
});

test('a venda já chegou: recibo existente dispensa o sétimo envio',async()=>{
  const {h,server,original}=await stalledSale();
  await server.server('commitOperationalSync',{businessId,item:original},h.context);
  server.up();
  await h.advance();
  assert.equal(commits(h).length,6);
  assert.equal(server.server.applied.size,1);
  assert.deepEqual(h.queue(),[]);
});

test('resposta perdida na renovação não reaplica a venda',async()=>{
  const {h,server}=await stalledSale();
  server.up();
  server.server.loseNextResponses();
  await h.advance();
  await h.advance();
  assert.equal(commits(h).length,7);
  assert.equal(server.server.applied.size,1);
  assert.deepEqual(h.queue(),[]);
});

test('nova indisponibilidade encerra a renovação automática e mantém conferência manual',async()=>{
  const {h,server}=await stalledSale();
  await h.advance();
  await h.advance();
  h.tick(60*MIN);
  h.context.__d3.setRestored(h.clock());
  await h.run();
  assert.equal(commits(h).length,7);
  assert.equal(h.timers.size,0);
  assert.equal(h.queue()[0].status,'error');
  server.up();
  await h.context.processSyncQueue({force:true,manualRetry:true});
  assert.equal(server.server.applied.size,1);
  assert.deepEqual(h.queue(),[]);
});

for(const reason of ['offline','session','blocked','changed','payment','generation','preflight','legacy']){
  test('descarta alarme de venda inválido: '+reason,async()=>{
    const {h,server,setQueue}=await stalledSale();
    server.up();
    const q=h.queue(),item=q[0];
    if(reason==='offline')h.context.navigator.onLine=false;
    if(reason==='session')h.context.syncSessionGeneration++;
    if(reason==='blocked')h.context.readOnlyMode=true;
    if(reason==='changed')item.payload.writes[0].data.status='fiado';
    if(reason==='payment')item.payload.writes.push({entityType:'payments',operation:'create'});
    if(reason==='generation')item.workspaceGeneration++;
    if(reason==='preflight')h.context.queuePreflight=()=>({ok:false});
    if(reason==='legacy')delete item.saleRetryCause;
    setQueue(q);
    const n=h.calls.length;
    await h.advance();
    assert.equal(h.calls.length,n);
    assert.deepEqual(h.queue(),q);
  });
}

test('reabrir depois de 10 minutos recompõe os 5 minutos restantes e aciona o fluxo automático real',async()=>{
  const {h,server}=await stalledSale();
  server.up();
  const {section}=require('./helpers/sync-queue-runtime.cjs');
  const reopened=queueRuntime(new Map([[uid+':'+businessId,JSON.stringify(h.queue())]]),{server,start:h.clock()+10*MIN});
  const c=reopened.context;
  Object.assign(c,{quickTimer:null,syncConnectionAttempts:0,document:{visibilityState:'hidden'},
    syncStep:async (_,run)=>run(),safePublishSyncSignal:async()=>{},writeSyncTime(){},
    lastAttemptKey:()=>'',lastSyncKey:()=>'',lastCompleteKey:()=>'',preservedQueueMessage:()=>'',describeSyncResult:()=>''});
  c.state.testPassed=true;
  require('node:vm').runInContext(section('async function runAutomaticSync(', 'function startAutoSync('), c);
  await reopened.run();
  assert.equal(commits(reopened).length,0);
  const remaining=[...reopened.timers.values()][0].at-reopened.clock();
  assert.ok(remaining>5*MIN-100 && remaining<=5*MIN);
  await reopened.advance();
  assert.deepEqual(reopened.errors,[]);
  assert.deepEqual(reopened.queue(),[]);
  assert.equal(server.server.applied.size,1);
});

test('recusa definitiva de estoque durante a renovação não entra em novo ciclo',async()=>{
  const {h,server}=await stalledSale();
  server.up();
  server.server.reject('failed-precondition','Estoque insuficiente');
  await h.advance();
  assert.equal(h.queue()[0].lastErrorCode,'failed-precondition');
  assert.equal(h.timers.size,0);
  assert.equal(server.server.applied.size,0);
});
test('sem leitura do recibo, preserva o pacote e não dispara a venda às cegas',async()=>{
  const {h,server,original}=await stalledSale();
  server.up();
  server.server.network='timeout';
  await h.advance();
  assert.equal(commits(h).length,6);
  assert.deepEqual(h.queue()[0].payload,original.payload);
  assert.equal(server.server.applied.size,0);
  server.server.network='up';
  await h.advance();
  assert.equal(commits(h).length,7);
  assert.equal(server.server.applied.size,1);
  assert.deepEqual(h.queue(),[]);
});

async function assistedFixture(){
  const fixture=await stalledSale(),{h,setQueue}=fixture;
  await h.advance();
  await h.advance();
  const q=h.queue(), c=h.context;
  Object.assign(q[0].payload.writes[0].data,{spaceId:'qa-space',valorFinal:32.75});
  setQueue(q);
  c.safePublishSyncSignal=async()=>{ c.signals=(c.signals||0)+1; };
  Object.assign(c.window,{TeamAccess:{has:()=>true},BusinessContext:{canAccessSpace:()=>true},SpaceContext:{salesId:()=> 'qa-space'}});
  return fixture;
}

test('lojista confere apenas a venda escolhida, sem tocar na outra venda pendente',async()=>{
  const {h,server,setQueue}=await assistedFixture();
  const other=sale('untouched','qa-other');
  other.payload.writes[0].data.itens[0].produtoId='qa-other';
  other.payload.writes[1].data.produtoId='qa-other';
  setQueue([...h.queue(),other]);
  server.up();
  const [row]=h.context.saleAssistance();
  assert.equal(row.total,32.75);
  assert.equal(row.reason,'retry');
  const n=h.calls.length;
  assert.equal(await row.retry(),'confirmed');
  assert.equal(h.context.signals,1);
  assert.deepEqual(h.calls.slice(n).map(c=>c.name),['getOperationalSyncReceipt','commitOperationalSync']);
  assert.deepEqual(h.queue(),[other]);
  assert.equal(await row.retry(),'review');
  assert.equal(server.server.applied.size,1);
});

for(const scenario of ['offline','session','space','permissions','payload','busy','receipt','generation','stock']){
  test('assistente não força envio nem anuncia sucesso: '+scenario,async()=>{
    const {h,server,setQueue}=await assistedFixture(), c=h.context;
    server.up();
    const [row]=c.saleAssistance(),q=h.queue();
    if(scenario==='offline')c.navigator.onLine=false;
    if(scenario==='session')c.syncSessionGeneration++;
    if(scenario==='space')c.window.SpaceContext.salesId=()=> 'another';
    if(scenario==='permissions')c.window.TeamAccess.has=()=>false;
    if(scenario==='busy')c.processingPromise=Promise.resolve();
    if(scenario==='payload')q[0].payload.writes[0].data.valorFinal=99;
    if(scenario==='generation')q[0].workspaceGeneration++;
    if(scenario==='receipt')server.server.network='timeout';
    if(scenario==='stock')Object.assign(q[0],{lastErrorCode:'failed-precondition',lastErrorMessage:'Estoque insuficiente ou reservado.'});
    setQueue(q);
    if(scenario==='stock'){
      const [blocked]=c.saleAssistance();
      assert.equal(blocked.reason,'stock');
      assert.equal(blocked.retry,null);
    }
    if(['permissions','space','generation'].includes(scenario))assert.equal(c.saleAssistance().length,0);
    const n=commits(h).length;
    assert.notEqual(await row.retry(),'confirmed');
    assert.equal(commits(h).length,n);
    assert.equal(server.server.applied.size,0);
    assert.deepEqual(h.queue()[0].payload,q[0].payload);
  });
}
