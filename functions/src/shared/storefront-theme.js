// VECONI Loja Online — motor de templates (compartilhado: servidor, painel e loja pública).
// Um template é só apresentação: cores, tipografia, cards, seções, categorias da loja e enquadramento das fotos.
// Nada aqui altera preço, estoque, pontos ou regras de fidelidade: a loja continua lendo esses valores da publicação.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.StorefrontTheme=api;})(typeof window==='undefined'?globalThis:window,function(){
  'use strict';
  /* ---------- Cores ---------- */
  const hex=v=>{const s=String(v||'').trim().toLowerCase();if(/^#[0-9a-f]{6}$/.test(s))return s;if(/^#[0-9a-f]{3}$/.test(s))return '#'+[...s.slice(1)].map(c=>c+c).join('');return '';};
  const rgb=h=>{const x=hex(h)||'#000000';return [1,3,5].map(i=>parseInt(x.slice(i,i+2),16));};
  const toHex=a=>'#'+a.map(n=>Math.round(Math.min(255,Math.max(0,n))).toString(16).padStart(2,'0')).join('');
  const lum=h=>{const [r,g,b]=rgb(h).map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;};
  const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
  const mix=(a,b,t)=>{const x=rgb(a),y=rgb(b);return toHex(x.map((v,i)=>v+(y[i]-v)*t));};
  const INK='#15171c',PAPER='#ffffff';
  const readable=bg=>contrast(bg,INK)>=contrast(bg,PAPER)?INK:PAPER;
  const isDark=bg=>lum(bg)<0.18;
  // Aproxima a cor do branco ou do preto (o lado para onde ela já tende) até alcançar o contraste mínimo, mantendo o tom.
  // Se nem o extremo alcança, usa a cor mais legível sobre o fundo.
  function ensure(fg,bg,min=4.5){
    fg=hex(fg)||readable(bg);if(contrast(fg,bg)>=min)return fg;
    const target=lum(fg)>lum(bg)?PAPER:INK;
    for(let t=0.08;t<=1.0001;t+=0.08){const c=mix(fg,target,Math.min(1,t));if(contrast(c,bg)>=min)return c;}
    return readable(bg);
  }
  // Fundo (ex.: cabeçalho) levemente mais escuro ou mais claro até o texto preto ou branco alcançar o contraste mínimo.
  function legible(bg,min=4.5){
    bg=hex(bg)||PAPER;if(contrast(readable(bg),bg)>=min)return bg;
    const toward=readable(bg)===PAPER?INK:PAPER;
    for(let t=0.03;t<=1.0001;t+=0.03){const c=mix(bg,toward,Math.min(1,t));if(contrast(readable(c),c)>=min)return c;}
    return bg;
  }
  // Texto secundário do cabeçalho: um pouco mais suave, mas nunca menos legível que o principal.
  const muted=(on,bg)=>{const c=mix(on,bg,0.28);return contrast(c,bg)>=4.5?c:on;};
  const saturation=h=>{const [r,g,b]=rgb(h).map(v=>v/255),mx=Math.max(r,g,b),mn=Math.min(r,g,b);return mx===0?0:(mx-mn)/mx;};

  /* ---------- Templates ---------- */
  const TEMPLATES=Object.freeze({
    essencial:Object.freeze({id:'essencial',name:'Essencial',about:'Clássico e elegante: banner grande, grades organizadas e muito respiro.',
      font:'classica',density:'arejada',header:{logo:'livre',name:true,align:'centro'},card:{size:'m',style:'plano',ratio:'quadrado',fit:'contain',info:{stock:true,options:true,desc:false}},price:'simples',points:'junto',dark:'auto'}),
    criativo:Object.freeze({id:'criativo',name:'Criativo',about:'Mosaicos, blocos coloridos e seções de tamanhos variados.',
      font:'marcante',density:'normal',header:{logo:'circulo',name:true,align:'inicio'},card:{size:'m',style:'colorido',ratio:'retrato',fit:'cover',info:{stock:true,options:true,desc:false}},price:'destaque',points:'selo',dark:'claro'}),
    imersivo:Object.freeze({id:'imersivo',name:'Imersivo',about:'Camadas, luz e profundidade, com banners de impacto.',
      font:'moderna',density:'normal',header:{logo:'circulo',name:true,align:'inicio'},card:{size:'m',style:'elevado',ratio:'quadrado',fit:'contain',info:{stock:true,options:true,desc:false}},price:'destaque',points:'junto',dark:'auto'})
  });
  const CHOICES=Object.freeze({
    font:{classica:'Clássica',moderna:'Moderna',marcante:'Marcante'},
    density:{compacta:'Compacta',normal:'Equilibrada',arejada:'Arejada'},
    logo:{livre:'Sem moldura',circulo:'Círculo',quadrado:'Quadrado'},
    align:{inicio:'À esquerda',centro:'Centralizado'},
    size:{p:'Pequeno',m:'Médio',g:'Grande'},
    style:{plano:'Plano',contorno:'Contorno',elevado:'Elevado',colorido:'Colorido'},
    ratio:{quadrado:'Quadrada',retrato:'Vertical',paisagem:'Horizontal'},
    fit:{cover:'Preencher o card',contain:'Imagem inteira'},
    price:{simples:'Simples',destaque:'Em destaque'},
    points:{oculto:'Não mostrar',junto:'Junto ao preço',selo:'Selo na foto'},
    dark:{auto:'Acompanha o celular',claro:'Sempre claro'}
  });
  // Proporção real da foto no card (usada pelo guia de fotos e pelo CSS).
  const RATIOS=Object.freeze({quadrado:{css:'1 / 1',n:1,pct:100,w:1200,h:1200,label:'1:1'},retrato:{css:'4 / 5',n:1.25,pct:125,w:960,h:1200,label:'4:5'},paisagem:{css:'4 / 3',n:0.75,pct:75,w:1200,h:900,label:'4:3'}});
  // Paleta inicial de cada template a partir das cores da marca (ou das cores sugeridas pela logo).
  function palette(id,brand={}){
    const accent=hex(brand.accent)||'#0f9f94',band=hex(brand.header)||hex(brand.band)||'';
    if(id==='criativo'){
      const header=band&&saturation(band)>0.25?band:accent;
      const page=mix(header,PAPER,0.9);
      return {page,header,accent:ensure(saturation(accent)>0.3&&accent!==header?accent:mix(header,INK,0.35),page,3),text:'#1d1830'};
    }
    if(id==='imersivo'){
      const base=band||accent,page=mix(base,'#06070b',0.86);
      return {page,header:mix(base,'#06070b',0.74),accent:ensure(accent,page,3),text:'#f3f4f8'};
    }
    const page=PAPER,header=band||PAPER;
    return {page,header,accent:ensure(accent,page,3),text:'#1f2328'};
  }

  /* ---------- Normalização (servidor e painel usam a mesma) ---------- */
  const pick=(v,list,fb)=>Object.hasOwn(list,v)?v:fb;
  const clean=(v,max)=>String(v??'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);
  const num=(v,min,max,fb)=>{const n=Number(v);return Number.isFinite(n)?Math.round(Math.min(max,Math.max(min,n))*100)/100:fb;};
  const ID=/^[A-Za-z0-9_-]{1,40}$/,PID=/^[A-Za-z0-9_-]{1,100}$/;
  function theme(input){
    const t=input&&typeof input==='object'?input:{},base=TEMPLATES[pick(t.template,TEMPLATES,'essencial')];
    const c=t.colors||{},def=palette(base.id),h=t.header||{},k=t.card||{},info=k.info||{};
    return {template:base.id,
      colors:{page:hex(c.page)||def.page,header:hex(c.header)||def.header,accent:hex(c.accent)||def.accent,text:hex(c.text)||def.text},
      font:pick(t.font,CHOICES.font,base.font),density:pick(t.density,CHOICES.density,base.density),
      header:{logo:pick(h.logo,CHOICES.logo,base.header.logo),name:typeof h.name==='boolean'?h.name:base.header.name,align:pick(h.align,CHOICES.align,base.header.align)},
      card:{size:pick(k.size,CHOICES.size,base.card.size),style:pick(k.style,CHOICES.style,base.card.style),ratio:pick(k.ratio,CHOICES.ratio,base.card.ratio),fit:pick(k.fit,CHOICES.fit,base.card.fit),
        info:{stock:typeof info.stock==='boolean'?info.stock:true,options:typeof info.options==='boolean'?info.options:true,desc:info.desc===true}},
      price:pick(t.price,CHOICES.price,base.price),points:pick(t.points,CHOICES.points,base.points),dark:pick(t.dark,CHOICES.dark,base.dark)};
  }
  const SECTION_TYPES=Object.freeze({banners:'Banners',featured:'Destaques',categories:'Categorias em blocos',collection:'Categoria',all:'Todos os produtos',banner:'Banner',loyalty:'Programa de fidelidade'});
  // VECONI Studio: blocos que podem se repetir (cada um aponta para um banner diferente) e ajustes visuais por seção.
  // Tudo opcional: sem "look" a seção segue o template; lojas antigas continuam iguais.
  const MULTI_SECTIONS=new Set(['banner']);
  const BANNER_SIZES=Object.freeze({grande:'Grande',medio:'Médio',faixa:'Faixa'});
  const LOOK_SECTIONS=new Set(['featured','collection','all','categories']);
  const LOOK=Object.freeze({font:CHOICES.font,tsize:{p:'Pequeno',m:'Médio',g:'Grande'},weight:{leve:'Leve',normal:'Normal',forte:'Forte'},align:{inicio:'À esquerda',centro:'Centralizado'},
    card:CHOICES.size,ratio:CHOICES.ratio,gap:CHOICES.density,display:{grade:'Grade',carrossel:'Carrossel'}});
  const COLS_M=[1,2,3],COLS_D=[2,3,4,5,6];
  function look(x){
    if(!x||typeof x!=='object')return null;
    const o={};for(const [k,list] of Object.entries(LOOK))if(Object.hasOwn(list,x[k]))o[k]=x[k];
    const m=Number(x.colsM),d=Number(x.colsD),bg=hex(x.bg);
    if(COLS_M.includes(m))o.colsM=m;if(COLS_D.includes(d))o.colsD=d;if(bg)o.bg=bg;
    return Object.keys(o).length?o:null;
  }
  const ids=(list,allowed,max=400)=>{const out=[],seen=new Set();for(const v of Array.isArray(list)?list:[]){const id=String(v||'');if(PID.test(id)&&!seen.has(id)&&(!allowed||allowed.has(id))){seen.add(id);out.push(id);}if(out.length>=max)break;}return out;};
  function collections(list,allowed){
    const out=[],seen=new Set();
    for(const c of Array.isArray(list)?list:[]){
      if(!c||!ID.test(c.id||'')||seen.has(c.id))continue;seen.add(c.id);
      const mode=c.mode==='manual'?'manual':'auto',name=clean(c.name,40)||clean(c.category,40);if(!name)continue;
      out.push({id:c.id,name,mode,category:mode==='auto'?clean(c.category,100):'',include:ids(c.include,allowed),exclude:mode==='auto'?ids(c.exclude,allowed):[],order:ids(c.order,allowed),menu:c.menu!==false,hidden:c.hidden===true});
      if(out.length>=40)break;
    }
    return out;
  }
  // bannerIds (Set, opcional): banners existentes no layout; um bloco de banner sem o banner dele é descartado.
  function sections(list,cols,bannerIds){
    const out=[],seen=new Set(),colIds=new Set(cols.map(c=>c.id));
    for(const s of Array.isArray(list)?list:[]){
      if(!s||!ID.test(s.id||'')||seen.has(s.id)||!Object.hasOwn(SECTION_TYPES,s.type))continue;
      if(s.type==='collection'?!colIds.has(s.collection)||out.some(x=>x.collection===s.collection):s.type==='banner'?!ID.test(s.banner||'')||(bannerIds&&!bannerIds.has(s.banner))||out.some(x=>x.banner===s.banner):!MULTI_SECTIONS.has(s.type)&&out.some(x=>x.type===s.type))continue;
      const lk=LOOK_SECTIONS.has(s.type)?look(s.look):null;
      seen.add(s.id);out.push({id:s.id,type:s.type,title:clean(s.title,60),hidden:s.hidden===true,...(s.type==='collection'?{collection:s.collection}:{}),
        ...(s.type==='banner'?{banner:s.banner,size:pick(s.size,BANNER_SIZES,'medio')}:{}),...(s.type==='loyalty'?{text:clean(s.text,110),button:clean(s.button,22)}:{}),...(lk?{look:lk}:{})});
      if(out.length>=24)break;
    }
    return out;
  }
  // Ajustes de uma seção na loja: variáveis CSS do próprio template (só sobrescreve o que o lojista mudou),
  // estilo do título e cores legíveis sobre o fundo escolhido. v = vars(theme).
  function sectionLook(s,v){
    const k=s?.look;if(!k)return {attrs:'',style:'',title:'',display:''};
    const css={},attrs=[];
    if(k.card){const [col,mcol]=SIZES[k.card];css['--t-col']=col+'px';css['--t-mcol']=mcol;attrs.push(`data-cs="${k.card}"`);}
    if(k.colsM){css['--t-mcol']=k.colsM;css['--s-cm']=k.colsM;attrs.push('data-cm');}
    if(k.colsD){css['--s-cd']=k.colsD;attrs.push('data-cd');}
    if(k.ratio){const r=RATIOS[k.ratio];css['--t-ratio']=r.css;css['--t-ratio-n']=r.n;}
    if(k.gap){const [gap,sec]=DENSITY[k.gap];css['--t-gap']=gap+'px';css['--t-sec']=sec+'px';}
    if(k.bg){
      const bg=k.bg,text=ensure(mix(readable(bg),bg,0.12),bg,7),accent=v?.theme?.colors?.accent||text;
      Object.assign(css,{'--s-bg':bg,'--t-page':bg,'--t-ink':text,'--t-text':text,'--t-text2':ensure(mix(text,bg,0.32),bg,4.5),'--t-accent-text':ensure(accent,bg,4.5)});attrs.push('data-bg');
    }
    const f=k.font?FONTS[k.font]:null,tcss={};
    if(f){tcss['font-family']=f[0];tcss['letter-spacing']=f[2];tcss['font-weight']=f[1];}
    if(k.weight)tcss['font-weight']={leve:500,normal:650,forte:850}[k.weight];
    if(k.tsize&&k.tsize!=='m')tcss['font-size']=k.tsize==='p'?'clamp(17px, 2vw, 21px)':'clamp(25px, 3.6vw, 40px)';
    if(k.align)attrs.push(`data-ta="${k.align}"`);
    return {attrs:attrs.length?' '+attrs.join(' '):'',style:style(css),title:style(tcss),display:k.display||''};
  }
  // Enquadramento de um lugar da loja: encaixe ("" = padrão do template), posição, zoom e margem interna (só se > 0).
  // A foto exclusiva da loja guarda também o do destaque (featured); a do cadastro guarda os dela no produto.
  function frame(p){const inset=num(p.inset,0,20,0);return {fit:p.fit==='cover'?'cover':p.fit==='contain'?'contain':'',positionX:num(p.positionX,0,100,50),positionY:num(p.positionY,0,100,50),zoom:num(p.zoom,1,3,1),...(inset?{inset}:{})};}
  function photos(map,allowed){
    const out={};let n=0;
    for(const [id,p] of Object.entries(map&&typeof map==='object'?map:{})){
      if(!PID.test(id)||(allowed&&!allowed.has(id))||!p||typeof p!=='object')continue;
      const store=p.source==='store'&&typeof p.url==='string'&&p.url;
      out[id]={source:store?'store':'catalog',...(store?{url:String(p.url).slice(0,2200),thumb:typeof p.thumb==='string'?p.thumb.slice(0,2200):''}:{}),
        ...frame(p),...(store&&p.featured&&typeof p.featured==='object'?{featured:frame(p.featured)}:{}),...(typeof p.cut==='boolean'?{cut:p.cut}:{})};
      if(++n>=400)break;
    }
    return out;
  }
  // Extras do layout V2. productIds (Set) poda referências a produtos fora da loja em vez de recusar o salvamento.
  function extras(input,{productIds}={}){
    const out={};if(!input||typeof input!=='object')return out;
    if(input.theme)out.theme=theme(input.theme);
    const cols=Array.isArray(input.collections)?collections(input.collections,productIds):null;
    if(cols)out.collections=cols;
    const bannerIds=Array.isArray(input.banners)?new Set(input.banners.map(b=>b?.id).filter(Boolean)):null;
    if(Array.isArray(input.sections))out.sections=sections(input.sections,cols||[],bannerIds);
    if(input.photos&&typeof input.photos==='object')out.photos=photos(input.photos,productIds);
    return out;
  }

  /* ---------- Categorias da loja ---------- */
  // Uma coleção não duplica o produto: só aponta para os itens publicados (o mesmo estoque e o mesmo carrinho).
  function members(col,items){
    const key=i=>i.productId||i.id,byId=new Map(items.map(i=>[key(i),i])),out=[],seen=new Set();
    const add=i=>{if(i&&!seen.has(key(i))){seen.add(key(i));out.push(i);}};
    const ex=new Set(col.exclude||[]);
    if(col.mode!=='manual')for(const i of items)if((i.category||'Outros')===col.category&&!ex.has(key(i)))add(i);
    for(const id of col.include||[])add(byId.get(id));
    const rank=new Map((col.order||[]).map((id,n)=>[id,n]));
    return rank.size?out.map((i,n)=>[i,rank.has(key(i))?rank.get(key(i)):1e4+n]).sort((a,b)=>a[1]-b[1]).map(x=>x[0]):out;
  }

  /* ---------- Aplicação na loja ---------- */
  const FONTS={classica:['"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,"Noto Serif",serif',600,'-0.01em'],
    moderna:['Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',650,'-0.02em'],marcante:['Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',850,'-0.035em']};
  const DENSITY={compacta:[10,24],normal:[14,36],arejada:[20,52]};
  const SIZES={p:[150,3],m:[200,2],g:[260,1]};
  // Variáveis CSS do tema: claras (--tl-*) e escuras (--td-*). O CSS escolhe pela preferência do aparelho.
  function vars(input){
    const t=theme(input),c=t.colors,page=c.page,dark=isDark(page);
    const text=ensure(c.text,page,4.5),text2=ensure(mix(text,page,0.32),page,4.5),well=dark?mix(page,PAPER,0.08):mix(page,INK,0.045);
    const surface=dark?mix(page,PAPER,0.06):(page===PAPER?PAPER:mix(page,PAPER,0.55)),line=dark?mix(page,PAPER,0.16):mix(page,INK,0.11);
    const accent=ensure(c.accent,page,3),onAccent=readable(accent),header=c.header,onHeader=readable(header);
    const light={page,surface,well,line,ink:dark?ensure(mix(text,PAPER,0.3),page,7):ensure(mix(text,INK,0.4),page,7),text,text2,accent,onAccent,accentText:ensure(accent,page,4.5),header,onHeader,headerMuted:muted(onHeader,header)};
    // Modo escuro derivado só quando o fundo escolhido é claro; fundos escuros (ex.: Imersivo) já servem aos dois.
    const dpage=dark?page:mix(header===PAPER?accent:header,'#08090c',0.9),dsurf=mix(dpage,PAPER,0.07);
    const dhead=lum(header)>0.75?dsurf:header;
    const darkSet=dark||t.dark==='claro'?light:{page:dpage,surface:dsurf,well:mix(dpage,PAPER,0.1),line:mix(dpage,PAPER,0.17),ink:'#f4f5f7',text:'#e6e8ec',text2:ensure('#a6adb8',dpage,4.5),
      accent:ensure(c.accent,dpage,3),onAccent:readable(ensure(c.accent,dpage,3)),accentText:ensure(c.accent,dpage,4.5),header:dhead,onHeader:readable(dhead),headerMuted:muted(readable(dhead),dhead)};
    const [ff,fw,ls]=FONTS[t.font],[gap,sec]=DENSITY[t.density],[col,mcol]=SIZES[t.card.size],r=RATIOS[t.card.ratio];
    const out={'--t-font':ff,'--t-font-w':fw,'--t-font-ls':ls,'--t-gap':gap+'px','--t-sec':sec+'px','--t-col':col+'px','--t-mcol':mcol,'--t-ratio':r.css,'--t-ratio-n':r.n,'--t-fit':t.card.fit};
    for(const [k,v] of Object.entries(light))out['--tl-'+k]=v;
    for(const [k,v] of Object.entries(darkSet))out['--td-'+k]=v;
    return {theme:t,vars:out,darkPage:dark};
  }
  const style=v=>Object.entries(v).map(([k,x])=>`${k}:${String(x).replace(/[;"<>{}]/g,'')}`).join(';');

  /* ---------- Geração automática (painel) ---------- */
  // Usa só dados reais: categorias e fotos do cadastro, destaques marcados pelo lojista, nome e descrição da loja.
  // Não cria ofertas, descontos, popularidade nem preços. Banners e fotos já existentes são mantidos.
  const slugId=(text,used,prefix)=>{let base=prefix+(String(text||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,30)||'x'),id=base,n=2;while(used.has(id))id=`${base}-${n++}`;used.add(id);return id;};
  function generate(id,ctx={}){
    const tpl=TEMPLATES[id]?id:'essencial',items=(ctx.items||[]).filter(i=>i&&i.active!==false),pid=i=>i.productId||i.id;
    const names=new Map((ctx.categories||[]).map(c=>[c.internalName,c])),groups=new Map();
    for(const i of items){const k=i.category||'Outros';groups.set(k,(groups.get(k)||0)+1);}
    const ordered=[...groups.entries()].sort((a,b)=>(names.has(a[0])&&names.has(b[0])?Number(names.get(a[0]).order||0)-Number(names.get(b[0]).order||0):0)||b[1]-a[1]||a[0].localeCompare(b[0],'pt-BR'));
    const used=new Set();
    const cols=ordered.map(([k,n],i)=>({id:slugId(k,used,'c-'),name:clean(names.get(k)?.publicName||k,40),mode:'auto',category:k,include:[],exclude:[],order:[],menu:i<8,hidden:false,count:n}));
    const small=items.length<=12||cols.length<2,maxCols=tpl==='essencial'?8:6,secUsed=new Set();
    const sec=(type,extra={})=>({id:slugId(extra.collection||type,secUsed,'s-'),type,title:'',hidden:false,...extra});
    const colSecs=cols.slice(0,maxCols).map(c=>sec('collection',{collection:c.id})),rest=cols.length>maxCols?[sec('all')]:[];
    const sections=small?[sec('banners'),sec('featured'),sec('all')]
      :tpl==='criativo'?[sec('banners'),sec('categories'),sec('featured'),...colSecs,...rest]
      :[sec('banners'),sec('featured'),...colSecs,...rest];
    const colors=palette(tpl,ctx.brand||{}),themeValue=theme({template:tpl,colors});
    const out={theme:themeValue,sections,collections:cols.map(({count,...c})=>c)};
    if(!(ctx.banners||[]).length){
      const withPhoto=items.filter(i=>i.productImage),lead=withPhoto.find(i=>i.featured)||withPhoto[0],biggest=ordered[0];
      // Imersivo: fundo profundo na cor da marca. Foto sem fundo (ctx.cutouts) ocupa a metade do banner; foto com fundo vira um quadro.
      const band=hex(ctx.brand?.header)||themeValue.colors.accent,cut=new Set(ctx.cutouts||[]);
      const bg=tpl==='criativo'?themeValue.colors.header:tpl==='imersivo'?mix(themeValue.colors.page,band,0.55):mix(themeValue.colors.page,INK,0.05);
      const banner=(n,model,fields,product)=>({id:`b-auto-${n}`,model,active:true,kicker:'',text:'',button:'',...fields,target:fields.target||{type:'catalog'},
        images:product?[{source:'product',productId:pid(product),focus:{x:50,y:50},zoom:1}]:[],colors:{bg,fg:readable(bg)},options:{side:'end',frame:tpl==='criativo'||(tpl==='imersivo'&&product&&cut.has(pid(product)))?'fill':'card',align:'start'}});
      const list=[];
      if(lead)list.push(banner(1,'split',{title:clean(ctx.storeName||'Nossa loja',60),text:clean(ctx.welcomeText,110),button:'Ver produtos'},lead));
      const catPhoto=biggest&&withPhoto.find(i=>(i.category||'Outros')===biggest[0]&&i!==lead);
      if(!small&&catPhoto)list.push(banner(2,'spotlight',{kicker:clean(names.get(biggest[0])?.publicName||biggest[0],28),title:clean(`Conheça ${names.get(biggest[0])?.publicName||biggest[0]}`,60),
        text:`${biggest[1]} produtos nesta categoria`,button:'Ver categoria',target:{type:'category',id:biggest[0]}},catPhoto));
      out.banners=list;
    }
    return out;
  }

  return Object.freeze({TEMPLATES,CHOICES,RATIOS,SECTION_TYPES,BANNER_SIZES,LOOK,COLS_M,COLS_D,look,sectionLook,hex,contrast,mix,readable,ensure,legible,lum,isDark,saturation,palette,theme,collections,sections,photos,extras,members,vars,style,generate});
});
