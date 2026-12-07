'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const test=require('node:test');
const {webcrypto}=require('node:crypto');
const {JSDOM}=require('jsdom');

function localRecords(rows){
  let active=Promise.resolve();
  function transaction(mode,work){
    const result=active.then(()=>new Promise((resolve,reject)=>{
      const next=new Map(rows);
      const request=value=>{
        const result={result:structuredClone(value)};
        queueMicrotask(()=>result.onsuccess?.());
        return result;
      };
      const add=row=>{
        if(next.has(row.key))throw Error('Registro duplicado.');
        next.set(row.key,structuredClone(row));
      };
      const store={get:key=>request(next.get(key)),add,put:row=>next.set(row.key,structuredClone(row)),
        index:()=>({openCursor:()=>request(null)})};
      work(store,result=>queueMicrotask(()=>{
        if(mode==='readwrite'){rows.clear();for(const [key,value] of next)rows.set(key,value);}
        resolve(result);
      }),reject);
    }));
    active=result.catch(()=>{});
    return result;
  }
  return {
    transaction,
    read:async key=>{await active;return structuredClone(rows.get(key)||null);},
    list:async scope=>{await active;return structuredClone([...rows.values()].filter(row=>row.scope===scope));}
  };
}

const company='qa-company',spaceA='qa-space-a',spaceB='qa-space-b',actorUid='qa-operator';
const fixtures=()=>({
  config:{nome:'Empresa de teste'},messageHistory:[],messageSequences:[],
  clientes:[{id:'qa-client',nome:'Cliente de teste',telefone:'11900000000',businessId:company}],
  vendas:[['qa-sale-a',spaceA],['qa-sale-b',spaceA],['qa-sale-other',spaceB]].map(([id,spaceId])=>({
    id,spaceId,workspaceGeneration:0,businessId:company,actorUid,clienteId:'qa-client',clienteNome:'Cliente de teste',
    status:'fiado',formaPagamento:'fiado',saldoAnterior:-4321,saldoAtual:-4376,valorFinal:55
  }))
});

function runtime(data,rows){
  const dom=new JSDOM('<!doctype html>',{runScripts:'outside-only',url:'https://local.example.test'});
  const w=dom.window, state={online:true,spaceId:spaceA,session:'qa-session',serverStatus:'fiado',generation:0};
  const opens=[],events=[];
  Object.defineProperty(w,'crypto',{value:webcrypto});
  Object.defineProperty(w.navigator,'onLine',{get:()=>state.online});
  w.TextEncoder=TextEncoder;
  w.open=url=>{opens.push(url);return {};};
  w.DB={carregar:()=>data,readForView:()=>data,getBusinessId:()=>company,
    getWorkspaceGeneration:()=>state.generation,localRecords:localRecords(rows)};
  w.Utils={telefoneWhatsApp:value=>'55'+value,escapar:String,dinheiro:value=>'R$ '+value.toFixed(2)};
  w.FirebaseSession={user:{uid:actorUid}};
  w.TeamAccess={has:()=>true,captureSession:()=>state.session,assertSession:token=>assert.equal(token,state.session),actor:()=>({actorUid})};
  w.SpaceContext={homeId:()=>state.spaceId,salesSpaces:()=>[{id:spaceA},{id:spaceB}]};
  w.FirestoreRepositories={sales:{getSaleStatusFromServer:async id=>{
    const sale=data.vendas.find(row=>row.id===id);
    return state.serverStatus===null?null:{...sale,status:state.serverStatus};
  }}};
  w.SyncFirebase={publishConfirmedMessage:async event=>events.push(event)};
  for(const file of ['js/recibos.js','js/mensagens.js','js/message-sequence.js'])
    w.eval(fs.readFileSync(file,'utf8'));
  return {w,api:w.Mensagens.saleReceipts,state,opens,events};
}

test('encaminha dois comprovantes do mesmo cliente sem enviar, deduplica e restaura após reabrir',async()=>{
  const data=fixtures(),rows=new Map(),before=structuredClone(data),a=runtime(data,rows);
  try{
    const first=await a.api.queue(['qa-sale-a','qa-sale-b']);
    assert.equal(first.added,2);
    assert.equal((await a.api.queue(['qa-sale-b','qa-sale-a','qa-sale-a'])).existing,2);
    assert.equal(a.opens.length,0);
    assert.equal(a.events.length,0);
    assert.deepEqual(data,before);
  }finally{a.w.close();}
  const b=runtime(data,rows);
  try{
    assert.equal((await b.api.list()).length,2);
    assert.ok((await b.api.list()).every(row=>row.status==='prepared'));
    b.state.spaceId=spaceB;
    assert.equal((await b.api.list()).length,0);
    await assert.rejects(b.api.queue(['qa-sale-b','qa-sale-other']),/Espaço/);
    assert.equal((await b.api.list()).length,0);
  }finally{b.w.close();}
});

test('recusa offline, status não confirmado, sessão alterada e venda cancelada antes de abrir o WhatsApp',async()=>{
  const r=runtime(fixtures(),new Map());
  try{
    await r.api.queue(['qa-sale-a']);
    r.state.online=false;
    await assert.rejects(r.api.preview('qa-sale-a'),/Conecte-se/);
    r.state.online=true;
    for(const status of [null,'cancelada']){
      r.state.serverStatus=status;
      await assert.rejects(r.api.preview('qa-sale-a'),/confirmada/);
    }
    r.state.serverStatus='fiado';
    const preview=await r.api.preview('qa-sale-a');
    r.state.session='outra-sessão';
    await assert.rejects(r.api.open(preview),/sessão mudou/);
    assert.equal(r.opens.length,0);
    assert.equal((await r.api.list())[0].status,'prepared');
  }finally{r.w.close();}
});

test('abertura não confirma envio. Confirmação explícita registra uma vez e o texto preserva o saldo de outros espaços',async()=>{
  const r=runtime(fixtures(),new Map());
  try{
    await r.api.queue(['qa-sale-a']);
    const preview=await r.api.preview('qa-sale-a');
    assert.match(preview.details.finalMessage,/R\$ 55\.00/);
    assert.doesNotMatch(preview.details.finalMessage,/4321|4376/);
    const opened=await r.api.open(preview);
    assert.equal(opened.status,'opened');
    assert.equal(r.events.length,0);
    assert.equal(new URL(r.opens[0]).searchParams.get('text'),preview.details.finalMessage);
    const done=await r.api.confirm(preview,opened);
    assert.equal(done.status,'sent_confirmed');
    await r.api.confirm(preview,opened);
    await r.w.MessageSequence.flush();
    assert.equal(r.events.length,1);
    assert.equal(r.events[0].saleId,'qa-sale-a');
    assert.equal(r.events[0].confirmedByUser,true);
    assert.equal(r.events[0].deliveryVerified,false);
    assert.equal(r.events[0].type,'custom');
    assert.equal(r.events[0].finalMessage,preview.details.finalMessage);
  }finally{r.w.close();}
});
