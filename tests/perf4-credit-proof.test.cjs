'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm');
const {queueRuntime,packet,section}=require('./helpers/sync-queue-runtime.cjs');
function fixture(change={}) {
  const sale={id:'s',operationId:'op',businessId:'qa-shop',spaceId:'a',status:'fiado',formaPagamento:'fiado',clienteId:'c',financialVersionAnterior:3,valorFinal:20,saldoAtual:-20};
  const item=packet('op',{entityId:'s'});
  item.payload.writes[0].data=sale;
  const h=queueRuntime(new Map([['qa-owner:qa-shop',JSON.stringify([item])]]),{server:async()=>({data:{confirmed:true}})});
  const c=h.context,reads=[],writes=[];
  const finish=section('    // Only a fresh matching acknowledgement','    return result.data?.outcome || null;') + 'return result.data?.outcome || null;';
  c.commitQueueItem=async()=>vm.runInNewContext('(function(result,item){'+finish+'})(result,item)',{
    result:{data:{operationId:'op',outcome:null,replayed:false,...change.ack}},item
  });
  c.cleanCloudItem=x=>x;
  c.applyCloudCollection=name=>writes.push(name);
  c.readOperationalDocument=async(name,id)=>{
    reads.push(name);
    if(change.session && name==='clients')c.syncSessionGeneration++;
    return {id,exists:()=>true,metadata:{fromCache:false,hasPendingWrites:false},data:()=>name==='sales'?
      {...sale,financialAppliedAt:1,...change.row}:{financialVersion:change.version||4,saldo:-20}};
  };
  vm.runInContext(section('async function verifySaleQueueCommit(','function rollbackPaymentConflict(')+section('async function confirmCreditSale(','async function confirmSaleUndo('),c);
  return {run:()=>c.confirmCreditSale(sale),reads,writes,h};
}
test('Fiado: a fila e o caixa compartilham uma leitura sem dispensar recibo nem cliente',async()=>{
  const f=fixture();
  await f.run();
  assert.deepEqual(f.reads,['sales','clients']);
  assert.deepEqual(f.writes,['sales','clients']);
  assert.deepEqual(f.h.calls.map(x=>x.name),['getOperationalSyncReceipt']);
  assert.equal(f.h.queue().length,0);
  await f.run();
  assert.deepEqual(f.reads,['sales','clients','sales','clients']);
});
test('Fiado: outra versão do saldo exige nova leitura da venda',async()=>{
  const f=fixture({version:5});
  await f.run();
  assert.deepEqual(f.reads,['sales','clients','sales','clients']);
});
test('Fiado: mudança de sessão descarta prova e cliente',async()=>{
  const f=fixture({session:true});
  await assert.rejects(f.run(),{code:'sync-session-retired'});
  assert.deepEqual(f.writes,[]);
});

test('Fiado: projeção sem versão não dispensa a leitura autorizada',async()=>{
  const f=fixture({row:{financialVersionAnterior:undefined}});
  await f.run();
  assert.deepEqual(f.reads,['sales','sales','clients']);
});

for (const ack of [{replayed:true},{replayed:undefined},{operationId:'different'}])
  test('Fiado: releitura completa sem confirmação inédita ' + JSON.stringify(ack),async()=>{
    const f=fixture({ack});
    await f.run();
    assert.deepEqual(f.reads,['sales','sales','clients']);
    assert.deepEqual(f.writes,['sales','clients']);
  });
