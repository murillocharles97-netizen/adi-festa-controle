'use strict';
const {routeFixture}=require('./audit-performance-runtime-c643cc5.cjs');
const {assetServer,launch,setup,listen,save}=require('./performance-lab-helpers.cjs');
const css='/css/sale-item-discount.css';
const original=new Map([css,'/js/sale-item-discount-ui.js'].map(path=>[path,require('child_process').execFileSync('git',['show','30f3f30:'+path.slice(1)],{encoding:'utf8'})]));
(async()=>{
  const browser=await launch(),rows=[];
  try {
    for(const side of ['base','candidate']){
      const server=assetServer(file=>file==='/tests/motion.html'?routeFixture:side==='base'?original.get(file)??null:null);
      const base=await listen(server),ctx=await browser.createBrowserContext(),p=await ctx.newPage();
      try {
        const c=await setup(p,{mobile:true,theme:'dark',allowed:[base]});
        await c.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
        await p.goto(base+'/tests/motion.html?visual=vender');
        await p.waitForSelector('.pos-product[data-add="p1"]',{visible:true,timeout:8000});
        await p.click('.pos-product[data-add="p1"]');
        await p.click('#open-sale-summary');
        await p.waitForSelector('#cart [data-cart-control="plus"]',{visible:true,timeout:4000});
        await new Promise(r=>setTimeout(r,700));
        for(let i=0;i<10;i++){
          const button=await p.$('#cart [data-cart-control="plus"]'); const {x,y,width,height}=await button.boundingBox();
          await p.evaluate(()=>{
            window.probe=new Promise(resolve=>addEventListener('touchstart',e=>{
              const start=e.timeStamp,frames=[];
              requestAnimationFrame(function frame(){
                frames.push(performance.now()-start);
                if(frames.at(-1)<270)return requestAnimationFrame(frame);
                resolve({firstFrame:frames[0],missed:frames.slice(1).reduce((n,t,i)=>n+Math.max(0,Math.round((t-frames[i])/16.67)-1),0)});
              });
            },{once:true,passive:true}));
          });
          await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width/2,y:y+height/2}]});
          await new Promise(r=>setTimeout(r,145));
          const scale=await button.evaluate(b=>getComputedStyle(b).scale);
          await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          rows.push({side,i,scale,...await p.evaluate(()=>window.probe)});
        }
        await p.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
        const btn=await p.$('#cart [data-cart-control="plus"]');
        const {x,y,width,height}=await btn.boundingBox();
        await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width/2,y:y+height/2}]});
        if(await btn.evaluate(b=>getComputedStyle(b).scale!=='none')) throw Error('Movimento reduzido');
        await c.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
        await p.waitForFunction(()=>!document.querySelector('[data-pos-touch]'),{timeout:1500});
        console.log(side,rows.filter(x=>x.side===side));
        save('fase4-toque.json',rows);
        if(side==="candidate" && rows.some(r=>r.side===side && Number(r.scale)!==0.96)) throw Error("Sem feedback de toque");
      }finally{await ctx.close();server.close();}
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
