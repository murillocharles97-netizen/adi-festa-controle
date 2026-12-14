// Laboratório visual do Controle de Caixa com dados fictícios (tests/cash-register.fixture.html).
// Confere estouro horizontal, erros de página e alvos de toque; grava capturas em docs/screenshots/controle-de-caixa-v1.
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const puppeteer=require('puppeteer');

const ROOT=process.cwd();
const OUTPUT=path.join(ROOT,'docs','screenshots','controle-de-caixa-v1');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server=http.createServer((request,response)=>{
  const pathname=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
  const file=path.resolve(ROOT,`.${pathname==='/'?'/tests/cash-register.fixture.html':pathname}`);
  if(!file.startsWith(`${ROOT}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile())return response.writeHead(404).end('Not found');
  response.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream'});
  fs.createReadStream(file).pipe(response);
});
const sizes=[{name:'360',width:360,height:780},{name:'390',width:390,height:844},{name:'412',width:412,height:915},{name:'tablet',width:768,height:1024},{name:'desktop',width:1366,height:768}];
const core=['pdv','opening','live','closing','report'];
const extra=['pdv-off','pdv-card','movement','history','finance','config','closing-blind','report-ok','routing'];
const cases=[];
for(const theme of ['light','dark'])for(const size of sizes)for(const state of core)cases.push({...size,theme,state});
for(const theme of ['light','dark'])for(const size of [sizes[1],sizes[4]])for(const state of extra)cases.push({...size,theme,state});

async function audit(page,item){
  await page.setViewport({width:item.width,height:item.height,deviceScaleFactor:1,isMobile:item.width<768,hasTouch:item.width<768});
  await page.goto(`http://127.0.0.1:${server.address().port}/tests/cash-register.fixture.html?state=${item.state}&theme=${item.theme}`,{waitUntil:'load',timeout:30000});
  await page.waitForFunction(()=>document.body.dataset.qaReady==='1'||document.body.dataset.qaError,{timeout:15000});
  await new Promise(resolve=>setTimeout(resolve,120));
  const result=await page.evaluate(({state})=>{
    const problems=[];
    if(document.body.dataset.qaError)problems.push('erro: '+document.body.dataset.qaError);
    if(document.documentElement.scrollWidth>innerWidth+1)problems.push('overflow horizontal');
    const scope=document.querySelector('.cash-sheet')||document.querySelector('.cash-shell')||document.querySelector('.qa-pdv');
    if(!scope)problems.push('tela não montada');
    const wide=[...(scope?.querySelectorAll('*')||[])].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left<-1);}).map(el=>el.className||el.tagName).slice(0,3);
    if(wide.length)problems.push('elemento fora da tela: '+wide.join(', '));
    const controls=innerWidth<768?[...(scope?.querySelectorAll('button,select,input:not([type=hidden]):not([type=file]):not([type=radio]):not([type=checkbox]),label.btn')||[])].filter(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&!el.closest('[hidden]');}):[];
    const small=controls.filter(el=>el.getBoundingClientRect().height<43.5).map(el=>(el.textContent||el.name||el.tagName).trim().slice(0,30));
    if(small.length)problems.push('controle menor que 44px: '+small.slice(0,4).join(' | '));
    const text=(scope?.textContent||'').replace(/\s+/g,' ');
    if(/undefined|NaN|\[object Object\]/.test(text))problems.push('texto técnico ou valor inválido na tela');
    const expect={pdv:['Troco a devolver','R$ 12,50','Caixa aberto'],'pdv-off':['Troco a devolver'],'pdv-card':['Maquininha Azul','Crédito'],opening:['Diferença de','R$ 150,00'],live:['R$ 170,50','aguardando sincronização'],closing:['Falta','Retirada no fechamento: R$ 15,50'],report:['Conferência por forma de pagamento','Chegaram depois do fechamento','Aguardando aprovação'],movement:['Para onde vai o dinheiro'],history:['Divergência'],finance:['Vendido','Recebido','A receber do período','Fiado em aberto','Saldo consolidado','não é somado de novo','Divergências por operador e Espaço','Falta R$ 5,00','Destino das receitas automáticas','Ativo desde'],'closing-blind':['Fechamento cego','Observações da contagem (opcional)','Retirada no fechamento: R$ 15,50'],routing:['Destino das receitas · Loja Centro','Simulação · 6 receita(s)','Com os destinos','3 de 6 mudariam de conta','venda retroativa (nunca na gaveta)','Ativar destino por forma de pagamento'],'report-ok':['Regularização financeira','Quebra de caixa','Regularizar','Aprovado por Gil Gerente'],config:['Maquininhas','Destinos Pix']}[state]||[];
    for(const needle of expect)if(!text.includes(needle))problems.push('faltou: '+needle);
    return{problems,controls:controls.length};
  },{state:item.state});
  const file=`${item.name}-${item.theme}-${item.state}.png`;
  if(result.problems.length)throw Error(`${file}: ${result.problems.join('; ')}`);
  await page.screenshot({path:path.join(OUTPUT,file),fullPage:false});
  return{file,...result};
}

async function main(){
  fs.mkdirSync(OUTPUT,{recursive:true});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await puppeteer.launch({headless:true});
  const results=[],failures=[];
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>void dialog.dismiss());
    for(const item of cases){
      try{results.push(await audit(page,item));}catch(error){failures.push(error.message);}
    }
    if(errors.length)failures.push('erros de página: '+[...new Set(errors)].join(' | '));
  }finally{await browser.close();server.close();}
  fs.writeFileSync(path.join(OUTPUT,'browser-results.json'),JSON.stringify({cases:results.length,failures,results},null,2).replace(/\n/g,'\r\n')+'\r\n');
  console.log(JSON.stringify({cases:results.length,failures},null,1));
  if(failures.length)process.exit(1);
}
main().catch(error=>{console.error(error);process.exit(1);});
