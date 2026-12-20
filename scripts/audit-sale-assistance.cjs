// Isolated UI fixture. No credentials or network requests.
const fs=require('node:fs'), assert=require('node:assert/strict'), puppeteer=require('puppeteer');
const html=fs.readFileSync('index.html','utf8');
const styles=[...html.matchAll(/href="(\.\/css\/[^"?]+\.css)/g)].map(m=>fs.readFileSync(m[1],'utf8')).join('\n');
const ui=fs.readFileSync('js/firebase/firebase-ui.js','utf8').replace(/^import .*$/gm,'');
(async()=>{
  const browser=await puppeteer.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request',r=>r.abort());
    await page.setContent('<header class="topbar"><span class="local-badge">Nuvem</span></header><div id="modal"></div>');
    await page.addStyleTag({content:styles});
    await page.evaluate(()=>{
      const state={errors:2,details:{},pending:0,status:'error'};
      window.SyncFirebase={refreshQueueStatus:()=>state,getQueueDiagnostics:()=>[],
        saleAssistance:()=>[{reason:'retry',date:'2026-01-02T15:00Z',total:32.75,payment:'Dinheiro',retry:async()=> 'confirmed'},
          {reason:'stock',total:17,payment:'Pix'}]};
    });
    await page.addScriptTag({content:ui+'\nmount();renderState(window.SyncFirebase.refreshQueueStatus());'});
    assert.deepEqual(errors,[]);
    for(const width of [360,390,412,768,1366])for(const theme of ['light','dark']){
      await page.setViewport({width,height:800});
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await page.click('.local-badge');
      assert.deepEqual(errors,[]);
      await page.click('.sync-sale-notice .btn-light');
      await page.click('.local-badge');
      await page.click('.sync-sale-notice .btn-primary');
      assert.deepEqual(errors,[]);
      await page.evaluate(()=>Promise.all(document.querySelector('#modal').getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))));
      const result=await page.evaluate(()=>{
        const s=document.querySelector('.sync-sale-help');
        return [s.querySelectorAll('article').length,s.querySelectorAll('button[data-check-sale]').length,
          s.innerText.includes('32,75'),s.innerText.includes('estoque'),s.scrollWidth<=s.clientWidth+1,
          s.querySelector('button').offsetHeight>=44];
      });
      assert.deepEqual(result,[2,1,true,true,true,true]);
      if(process.env.SALE_QA_DIR && width===390)await page.screenshot({path:process.env.SALE_QA_DIR+'/venda-'+theme+'.png'});
      await page.click('[data-check-sale]');
      await page.waitForFunction(()=>document.querySelector('.sync-sale-help').textContent.includes('Venda confirmada na nuvem.'),{timeout:1200});
      await page.evaluate(()=>{dispatchEvent(new Event('veconi-space-context-changed'));});
      assert.equal(await page.$('.sync-sale-help'),null);
      await page.evaluate(()=>document.querySelector('#modal').replaceChildren());
      console.log(width,theme,'OK');
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
