'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { routeFixture } = require('../audit-performance-runtime-c643cc5.cjs');
const root = path.resolve(__dirname,'../..');
const pathname = '/tests/lote-qa.html';
const port = 8787;
const clients = [['qa-pablo','Pablo',1,1],['qa-daniel','Daniel',1,0],['qa-stephanie','Stephanie',2,0],['qa-natalia','Natália',1,1]];

function fixture() {
  const seed = `
    data.config.nome = 'Loja de exemplo';
    data.config.operation={operationMode:'physical_store',creditMode:'enabled',operationOnboardingCompleted:true,modules:{inventory:true,crm:true,creditSales:true}};
    data.produtos=[
      {id:'qa-energetico',nome:'Energético 250 ml',categoria:'Bebidas',preco:12,custo:6,estoqueAtual:5,ativo:true,image:{url:'/qa-energetico.svg',thumbnailUrl:'/qa-energetico.svg'}},
      {id:'qa-lanche',nome:'Lanche natural',categoria:'Alimentos',preco:15,custo:7,estoqueAtual:4,ativo:true,image:{url:'/qa-lanche.svg',thumbnailUrl:'/qa-lanche.svg'}},
    ];
    data.clientes=`+JSON.stringify(clients.map(([id,nome],index)=>({id,nome,ativo:true,saldo:0,etiquetas:['Equipe de exemplo'],telefone:'1190000000'+index})))+`;
    data.vendas=[];data.pagamentos=[];data.variacoesProdutos=[];
    data.campanhas=[CampaignEngineV2.normalizeCampaign({id:'qa-pontos',name:'Pontos da loja',type:'points',
      status:'active',startsAt:iso(1),rule:{pointsAmount:1,pointsAward:1}})];
  `;
  const transport = `
    const flag=name=>localStorage.getItem('lote-qa-'+name)==='1';
    const online=()=>navigator.onLine!==false&&!flag('offline');
    const sales=()=>DB.carregar().vendas.filter(sale=>sale.saleBatchId);
    const attempt=({saleId,operationId})=>sales().find(s=>s.id===saleId&&s.operationId===operationId);
    const checkCustomer=(id,options={})=>{
      if(!DB.carregar().clientes.some(c=>c.id===id))throw Error('Cliente ausente no laboratório.');
      if(flag('partial')&&id==='qa-daniel')throw Error('QA: leitura de Daniel interrompida. Retente após reconectar.');
      if(!online()&&options.affectsDebt===false)throw Error('QA: confirme o cliente na rede antes da venda paga.');
    };
    Object.assign(window.SpaceContext,{viewScope:()=> 'lote-qa',homeId:()=> 'fixture-space',salesSpaces:window.SpaceContext.list});
    FirebaseSession.profile.uid=FirebaseSession.user.uid;
    FirebaseSession.business.ownerId=FirebaseSession.user.uid;
    FirebaseSession.business.name='Loja de exemplo';
    const context=BusinessContext.get;
    BusinessContext.get=()=>({...context(),business:FirebaseSession.business,userProfile:FirebaseSession.profile,access:FirebaseSession.access});
    window.FirebaseCallable=async (name,request)=>{
      if(name==='getActiveTerminalPayment')return {data:{intent:null}};
      if(name!=='commitOperationalSync'||request.kind!=='sync_protocol'||!online())throw Error('Chamada indisponível neste laboratório.');
      return {data:{businessId:DB.getBusinessId(),workspaceGeneration:DB.getWorkspaceGeneration(),itemDiscountCreationEnabled:flag('discount')}};
    };
    Object.assign(SyncFirebase,{
      prepareSaleCustomer:async(id,options)=>checkCustomer(id,options),
      prepareCustomerForSale:async id=>checkCustomer(id),
      assertCustomerForSale:checkCustomer,
      assertSaleQueueDependencies(){},
      assertSaleTracked:()=>({status:online()?'confirmed':'pending'}),
      inspectCheckoutSaleAttempt(input){
        const sale=attempt(input);
        return sale?{sale,status:online()?'confirmed':'pending'}:null;
      },
      checkBatchSaleAttempt:async input=>attempt(input)?'confirmed':online()?'absent':'review',
      isSalePending:()=>!online(),
      pendingActivityEvents:()=>online()?[]:sales().map(s=>({eventId:'sale:'+s.id,operationId:s.operationId,status:'pending'})),
      subscribeRecentActivityEvents(callback){
        queueMicrotask(()=>callback(online()?sales().map(s=>({
          id:'sale:'+s.id,entityId:s.id,operationId:s.operationId,type:'sale',createdAt:s.data,status:s.status,
          businessId:s.businessId,spaceId:s.spaceId,workspaceGeneration:s.workspaceGeneration,actorUid:s.actorUid,
          summary:{customerId:s.clienteId,customerName:s.clienteNome,paymentMethod:s.formaPagamento,amount:s.valorFinal,saleBatchId:s.saleBatchId},
        })):[],null,{hasMore:false}));
        return ()=>{};
      },
      async publishConfirmedMessage(){},
    });
    window.FirestoreRepositories={sales:{getSaleStatusFromServer:async id=>{
      if(!online())throw Error('QA: simule reconexão para conferir a venda.');
      return sales().find(s=>s.id===id)||null;
    }}};
    window.open=()=>{Utils.toast('QA: abertura externa bloqueada.');return null;};
    document.addEventListener('click',event=>{
      const link=event.target.closest?.('a[href]');
      if(link&&new URL(link.href).origin!==location.origin){
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },true);
  `;
  const controls=`
    <aside id="qa-controls" style="position:fixed;top:66px;right:8px;z-index:2000;font-size:12px;border-radius:8px;background:#0b343f;color:white;padding:6px 9px">
      <details><summary>Homologação local · dados fictícios</summary>
        <button type="button" data-qa-route="vender">Vender</button> <button type="button" data-qa-route="historico">Histórico</button>
        <div><label><input type="checkbox" data-qa-flag="offline"> Manter sincronização pendente</label></div>
        <div><label><input type="checkbox" data-qa-flag="partial"> Falhar a venda de Daniel</label></div>
        <div><label><input type="checkbox" data-qa-flag="discount"> Autorizar desconto por produto</label></div>
        <small>Produção e WhatsApp bloqueados.</small>
      </details>
    </aside>
    <script>
      document.querySelectorAll('[data-qa-flag]').forEach(el=>{
        const key='lote-qa-'+el.dataset.qaFlag;
        el.checked=localStorage.getItem(key)==='1';
        el.onchange=()=>localStorage.setItem(key,el.checked?'1':'0');
      });
      document.querySelectorAll('[data-qa-route]').forEach(el=>el.onclick=()=>Router.ir(el.dataset.qaRoute));
      navigator.serviceWorker?.register('/lote-qa-worker.js').catch(console.error);
    </script>
  `;
  const html=routeFixture
    .replace('<title>QA shell desktop</title>','<title>VECONI · Venda em lote QA</title>')
    .replace('</head>','<link rel="manifest" href="/lote-qa.webmanifest"><meta name="theme-color" content="#0b343f"></head>')
    .replace(/    DB\.alterar\(data => \{[\s\S]*?    \}\);\s*window.FirebaseSession =/,()=>
      '    if (!DB.carregar().produtos.length) DB.alterar(data => {'+seed+'\n    });\n    window.FirebaseSession =')
    .replace('window.FirebaseAuthActions =',()=>transport+'\n    window.FirebaseAuthActions =')
    .replace('const visualRoute = new URLSearchParams(location.search).get("visual");','const visualRoute = "vender";')
    .replace('</body>',()=>controls+'</body>')
    .replace(/<(?:script|link)\b[^>]*(?:src|href)="https?:\/\/[^"]+"[^>]*>(?:<\/script>)?/g,'');
  assert.ok(html.includes('qa-energetico')&&html.includes('const attempt')&&!html.includes('type="module" src="../js/firebase/'));
  return html;
}

const manifest={name:'VECONI · Venda em lote QA',short_name:'VECONI Lote QA',id:'/lote-qa',start_url:pathname,scope:'/',
  display:'standalone',background_color:'#0b343f',theme_color:'#0b343f',
  icons:[192,512].map(size=>({src:'/assets/veconi-icon-'+size+'-v133.png',sizes:size+'x'+size,type:'image/png'}))};
const productSvg=(background,shape)=>'<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="16" fill="'+background+'"/>'+shape+'</svg>';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};

function server() {
  const html=fixture(), pub=require('../../public-site.manifest.json');
  const files=new Map();
  for(const rel of Object.values(pub).filter(Array.isArray).flat()){
    if(rel.endsWith('.html')||rel==='service-worker.js'||rel.startsWith('js/firebase/'))continue;
    files.set('/'+rel,fs.readFileSync(path.join(root,rel)));
  }
  const localHelper='/tests/fixtures/legacy-stock-space-controls.js';
  files.set(localHelper,fs.readFileSync(path.join(root,localHelper)));
  files.set(pathname,Buffer.from(html));
  files.set('/lote-qa.webmanifest',Buffer.from(JSON.stringify(manifest)));
  files.set('/qa-energetico.svg',Buffer.from(productSvg('#e5f5eb','<rect x="30" y="11" width="36" height="74" rx="7" fill="#17674d"/><path d="M51 29 38 52h11l-3 16 14-24H49Z" fill="#f4ec80"/>')));
  files.set('/qa-lanche.svg',Buffer.from(productSvg('#fff2dd','<path d="M16 43q4-24 32-26 28 2 32 26Z" fill="#eaaa5b"/><path d="m16 49 17-4 16 6 17-7 14 5" fill="none" stroke="#77a455" stroke-width="9"/><rect x="16" y="58" width="64" height="14" rx="6" fill="#b05c40"/>')));
  const paths=new Set([pathname,'/lote-qa.webmanifest','/qa-energetico.svg','/qa-lanche.svg',...manifest.icons.map(i=>i.src)]);
  for (const [,link] of html.matchAll(/(?:src|href)="([^"#]+)"/g)){
    const u=new URL(link,'http://127.0.0.1'+pathname);
    if(u.origin==='http://127.0.0.1'&&files.has(u.pathname))paths.add(u.pathname);
  }
  files.set('/lote-qa-worker.js',Buffer.from(
    "const paths="+JSON.stringify([...paths])+";const cache='veconi-lote-qa-v24226-v1';"+
    "addEventListener('install',e=>e.waitUntil(caches.open(cache).then(c=>c.addAll(paths)).then(()=>skipWaiting())));"+
    "addEventListener('activate',e=>e.waitUntil(clients.claim()));"+
    "addEventListener('fetch',e=>{const u=new URL(e.request.url);if(u.origin!==location.origin||e.request.method!=='GET')return;"+
    "if(paths.includes(u.pathname))e.respondWith(caches.open(cache).then(c=>c.match(u.pathname)).then(r=>r||fetch(e.request)));});"
  ));
  return http.createServer((req,res)=>{
    if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end();
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/')return res.writeHead(302,{Location:pathname}).end();
    const body=files.get(url.pathname);
    if(!body)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':mime[path.extname(url.pathname)]||'application/octet-stream','Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; frame-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
    res.end(req.method==='HEAD'?undefined:body);
  });
}

module.exports={server,clients,pathname,port};
if(require.main===module)server().listen(port,'127.0.0.1',()=>console.log('VECONI QA · http://127.0.0.1:'+port+pathname));
