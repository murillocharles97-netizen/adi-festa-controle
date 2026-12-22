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
  // Loja 2.0: três estruturas com organização própria da página (não só cores e cards). Ids novos: "essencial" já é
  // um template anterior e theme() rebaixa id desconhecido. O nome na tela é o que o lojista vê. Ficam fora de
  // TEMPLATES para a escolha de templates anterior continuar só com os três de antes.
  const STRUCTURES=Object.freeze({
    direto:Object.freeze({id:'direto',name:'Essencial',v2:true,about:'Catálogo direto: busca, categorias, filtro e ordenação numa grade única.',
      font:'moderna',density:'normal',header:{logo:'livre',name:true,align:'inicio',nav:'botao',mobileNav:'texto'},card:{size:'m',style:'contorno',ratio:'paisagem',fit:'cover',info:{stock:true,options:true,desc:false},button:'mais',radius:'suave',stockHint:true},price:'simples',points:'junto',dark:'auto'}),
    shopping:Object.freeze({id:'shopping',name:'Shopping',v2:true,about:'Banners em carrossel, categorias com foto, mais vendidos e uma vitrine por departamento.',
      font:'moderna',density:'compacta',header:{logo:'livre',name:true,align:'inicio',nav:'faixa',mobileNav:'fotos'},card:{size:'m',style:'elevado',ratio:'paisagem',fit:'cover',info:{stock:true,options:true,desc:false},button:'sacola',radius:'suave',stockHint:true},price:'destaque',points:'junto',dark:'auto'}),
    marca:Object.freeze({id:'marca',name:'Vitrine',v2:true,about:'Loja de marca: abertura com foto grande, coleções em destaque, seleção da loja e a sua história.',
      font:'moderna',density:'arejada',header:{logo:'livre',name:true,align:'centro',nav:'links',mobileNav:'icones'},card:{size:'m',style:'plano',ratio:'retrato',fit:'cover',info:{stock:true,options:true,desc:false},button:'sacola',radius:'redondo',stockHint:true},price:'simples',points:'junto',dark:'auto'})
  });
  // Estruturas da Loja 2.0 e os templates anteriores (que continuam valendo, com o rótulo "Modelos anteriores").
  const ALL=Object.freeze({...TEMPLATES,...STRUCTURES}),V2_IDS=Object.freeze(Object.keys(STRUCTURES)),LEGACY_IDS=Object.freeze(Object.keys(TEMPLATES));
  const isV2=id=>V2_IDS.includes(id),info=id=>ALL[id]||null;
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
    dark:{auto:'Acompanha o celular',claro:'Sempre claro'},
    // Só nas estruturas da Loja 2.0.
    nav:{links:'Links das categorias',botao:'Botão Categorias',faixa:'Faixa colorida'},
    mobileNav:{texto:'Texto',fotos:'Com fotos',icones:'Com ícones'},
    button:{mais:'Botão +',sacola:'Sacola',texto:'Adicionar'},
    radius:{reto:'Retos',suave:'Suaves',redondo:'Arredondados'}
  });
  // Ícones das categorias (conjunto fixo, desenhado na loja). Escolhidos pela palavra do nome; o lojista troca.
  const ICONS=Object.freeze({bolo:'Bolo',docinho:'Docinho',torta:'Torta',presente:'Presente',xicara:'Xícara',copo:'Copo',caderno:'Caderno',caneta:'Caneta',
    caixa:'Caixa',pincel:'Pincel',mochila:'Mochila',roupa:'Roupa',folha:'Folha',estrela:'Estrela',etiqueta:'Etiqueta',sacola:'Sacola'});
  const ICON_WORDS=[['bolo',/\b(bolos?|cupcakes?|cakes?)\b/],['docinho',/\b(doces?|docinhos?|brigadeiros?|bombons?|chocolates?|trufas?|beijinhos?|confeitaria)\b/],
    ['torta',/\b(tortas?|quiches?|empadas?|salgad\w*|tortinhas?)\b/],['presente',/\b(presentes?|kits?|cestas?|lembranc\w*|festas?|brindes?|caixinhas?)\b/],
    ['xicara',/\b(cafes?|chas?|xicaras?|canecas?|cafeteria)\b/],['copo',/\b(bebidas?|sucos?|refrigerantes?|refris?|drinks?|aguas?|cervejas?|vinhos?|copos?)\b/],
    ['caderno',/\b(cadernos?|agendas?|papel\w*|blocos?|planners?|livros?|escolar\w*)\b/],['caneta',/\b(canetas?|lapis|marcadores?|estojos?|escrita)\b/],
    ['caixa',/\b(caixas?|embalage\w*|organizador\w*|pacotes?)\b/],['pincel',/\b(pinceis|pincel|tintas?|artes?|pintura|artesanato|maquiage\w*|beleza)\b/],
    ['mochila',/\b(mochilas?|bolsas?|malas?|acessorios?)\b/],['roupa',/\b(roupas?|camis\w*|vestidos?|moda|blusas?|calcas?|bermudas?)\b/],
    ['folha',/\b(plantas?|flores?|naturais?|organicos?|hortifruti|verduras?|frutas?|jardim)\b/],['estrela',/\b(novidades?|lancamentos?|destaques?)\b/],
    ['etiqueta',/\b(servicos?|outros?|diversos?)\b/]];
  const fold=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  function iconFor(name){const n=fold(name);for(const [id,re] of ICON_WORDS)if(re.test(n))return id;return '';}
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
    // Loja 2.0: página e cabeçalho claros; a cor da marca vai para botões, faixas e tons suaves (vars()).
    if(isV2(id))return {page:PAPER,header:PAPER,accent:ensure(saturation(accent)>0.12?accent:band||accent,PAPER,3),text:'#24212d'};
    const page=PAPER,header=band||PAPER;
    return {page,header,accent:ensure(accent,page,3),text:'#1f2328'};
  }

  /* ---------- Normalização (servidor e painel usam a mesma) ---------- */
  const pick=(v,list,fb)=>Object.hasOwn(list,v)?v:fb;
  const clean=(v,max)=>(typeof v==='string'||typeof v==='number'?String(v):'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);
  const num=(v,min,max,fb)=>{const n=Number(v);return Number.isFinite(n)?Math.round(Math.min(max,Math.max(min,n))*100)/100:fb;};
  const ID=/^[A-Za-z0-9_-]{1,40}$/,PID=/^[A-Za-z0-9_-]{1,100}$/;
  function theme(input){
    const t=input&&typeof input==='object'?input:{},base=ALL[pick(t.template,ALL,'essencial')];
    const c=t.colors||{},def=palette(base.id),h=t.header||{},k=t.card||{},info=k.info||{},v2=isV2(base.id),soft=v2&&hex(c.soft);
    // Campos da Loja 2.0 só existem nas estruturas novas: o tema de uma loja antiga sai idêntico ao de antes.
    return {template:base.id,
      colors:{page:hex(c.page)||def.page,header:hex(c.header)||def.header,accent:hex(c.accent)||def.accent,text:hex(c.text)||def.text,...(soft?{soft}:{})},
      font:pick(t.font,CHOICES.font,base.font),density:pick(t.density,CHOICES.density,base.density),
      header:{logo:pick(h.logo,CHOICES.logo,base.header.logo),name:typeof h.name==='boolean'?h.name:base.header.name,align:pick(h.align,CHOICES.align,base.header.align),
        ...(v2?{nav:pick(h.nav,CHOICES.nav,base.header.nav),mobileNav:pick(h.mobileNav,CHOICES.mobileNav,base.header.mobileNav)}:{})},
      card:{size:pick(k.size,CHOICES.size,base.card.size),style:pick(k.style,CHOICES.style,base.card.style),ratio:pick(k.ratio,CHOICES.ratio,base.card.ratio),fit:pick(k.fit,CHOICES.fit,base.card.fit),
        info:{stock:typeof info.stock==='boolean'?info.stock:true,options:typeof info.options==='boolean'?info.options:true,desc:info.desc===true},
        ...(v2?{button:pick(k.button,CHOICES.button,base.card.button),radius:pick(k.radius,CHOICES.radius,base.card.radius),stockHint:typeof k.stockHint==='boolean'?k.stockHint:base.card.stockHint}:{})},
      price:pick(t.price,CHOICES.price,base.price),points:pick(t.points,CHOICES.points,base.points),dark:pick(t.dark,CHOICES.dark,base.dark)};
  }
  const SECTION_TYPES=Object.freeze({banners:'Banners',featured:'Destaques',categories:'Categorias em blocos',collection:'Categoria',all:'Todos os produtos',banner:'Banner',loyalty:'Programa de fidelidade',
    strip:'Faixa de aviso',bestsellers:'Mais vendidos',spotlights:'Coleções em destaque',story:'Sobre a loja'});
  // Tipos da Loja 2.0 (o app anterior não os conhece; o servidor recoloca o que ele deixar de enviar).
  const V2_SECTIONS=Object.freeze(['strip','bestsellers','spotlights','story']);
  // VECONI Studio: blocos que podem se repetir (cada um aponta para um banner diferente) e ajustes visuais por seção.
  // Tudo opcional: sem "look" a seção segue o template; lojas antigas continuam iguais.
  const MULTI_SECTIONS=new Set(['banner']);
  const BANNER_SIZES=Object.freeze({grande:'Grande',medio:'Médio',faixa:'Faixa'});
  const LOOK_SECTIONS=new Set(['featured','collection','all','categories','banners','banner','strip','bestsellers','spotlights','story']);
  // Antes da Loja 2.0 só estes tipos tinham ajustes (o app anterior descarta o "look" dos demais).
  const LOOK_SECTIONS_V1=new Set(['featured','collection','all','categories']);
  const LOOK=Object.freeze({font:CHOICES.font,tsize:{p:'Pequeno',m:'Médio',g:'Grande'},weight:{leve:'Leve',normal:'Normal',forte:'Forte'},align:{inicio:'À esquerda',centro:'Centralizado'},
    card:CHOICES.size,ratio:CHOICES.ratio,gap:CHOICES.density,display:{grade:'Grade',carrossel:'Carrossel',painel:'Painel'},
    // Loja 2.0: comportamento no celular, onde aparece, largura, altura e proporção dos blocos.
    displayM:{grade:'Grade',carrossel:'Carrossel',lista:'Lista'},shape:{blocos:'Blocos',circulos:'Círculos',icones:'Ícones'},
    showOn:{todos:'Os dois',celular:'Só no celular',computador:'Só no computador'},width:{conteudo:'Conteúdo',tela:'Tela inteira'},
    height:{baixa:'Baixa',media:'Média',alta:'Alta'},split:{iguais:'Duas iguais',destaque:'Uma maior'}});
  const LOOK_V2_KEYS=Object.freeze(['displayM','shape','showOn','width','height','split']);
  // Seções sem grade de produtos (abertura, banners, faixa, coleções em destaque, "Sobre"): só onde aparecem,
  // largura, altura e proporção. Fonte, cards e colunas são ajustes das seções de produtos.
  const LAYOUT_LOOK=new Set(['banners','banner','strip','spotlights','story']),LAYOUT_KEYS=['showOn','width','height','split'];
  const COLS_M=[1,2,3],COLS_D=[2,3,4,5,6];
  function look(x,type){
    if(!x||typeof x!=='object')return null;
    const layoutOnly=LAYOUT_LOOK.has(type);
    const o={};for(const [k,list] of Object.entries(LOOK))if((!layoutOnly||LAYOUT_KEYS.includes(k))&&Object.hasOwn(list,x[k]))o[k]=x[k];
    const m=Number(x.colsM),d=Number(x.colsD),bg=hex(x.bg);
    if(!layoutOnly){if(COLS_M.includes(m))o.colsM=m;if(COLS_D.includes(d))o.colsD=d;if(bg)o.bg=bg;}
    return Object.keys(o).length?o:null;
  }
  const ids=(list,allowed,max=400)=>{const out=[],seen=new Set();for(const v of Array.isArray(list)?list:[]){const id=String(v||'');if(PID.test(id)&&!seen.has(id)&&(!allowed||allowed.has(id))){seen.add(id);out.push(id);}if(out.length>=max)break;}return out;};
  // Foto reaproveitada (capa de coleção, "Sobre a loja"): aponta para um produto da loja ou para um banner do layout.
  // Nunca é um arquivo novo: some sozinha se o produto sair da loja ou o banner for apagado.
  function imageRef(x,allowed,bannerIds){
    if(!x||typeof x!=='object')return null;
    if(x.type==='product'&&PID.test(String(x.id||''))&&(!allowed||allowed.has(x.id)))return {type:'product',id:x.id};
    if(x.type==='banner'&&ID.test(String(x.id||''))&&(!bannerIds||bannerIds.has(x.id)))return {type:'banner',id:x.id};
    return null;
  }
  function collections(list,allowed,bannerIds){
    const out=[],seen=new Set();
    for(const c of Array.isArray(list)?list:[]){
      if(!c||!ID.test(c.id||'')||seen.has(c.id))continue;seen.add(c.id);
      const mode=c.mode==='manual'?'manual':'auto',name=clean(c.name,40)||clean(c.category,40);if(!name)continue;
      // Loja 2.0 (opcionais): texto da coleção, ícone do conjunto fixo e foto de capa reaproveitada.
      const text=clean(c.text,110),icon=Object.hasOwn(ICONS,c.icon)?c.icon:'',image=imageRef(c.image,allowed,bannerIds);
      out.push({id:c.id,name,mode,category:mode==='auto'?clean(c.category,100):'',include:ids(c.include,allowed),exclude:mode==='auto'?ids(c.exclude,allowed):[],order:ids(c.order,allowed),menu:c.menu!==false,hidden:c.hidden===true,
        ...(text?{text}:{}),...(icon?{icon}:{}),...(image?{image}:{})});
      if(out.length>=40)break;
    }
    return out;
  }
  // Campos próprios de cada tipo novo da Loja 2.0.
  function sectionV2(s,colIds,allowed,bannerIds){
    if(s.type==='strip')return {text:clean(s.text,90)};
    if(s.type==='bestsellers')return {exclude:ids(s.exclude,allowed,50)};
    if(s.type==='spotlights')return {collections:ids(s.collections,colIds,3)};
    if(s.type==='story'){const image=imageRef(s.image,allowed,bannerIds);return {text:clean(s.text,400),button:s.button==='nenhum'?'nenhum':'whatsapp',...(image?{image}:{})};}
    return {};
  }
  // bannerIds (Set, opcional): banners existentes no layout; um bloco de banner sem o banner dele é descartado.
  // allowed (Set, opcional): produtos da loja; referências a produtos fora dela são podadas.
  function sections(list,cols,bannerIds,allowed){
    const out=[],seen=new Set(),colIds=new Set(cols.map(c=>c.id));
    for(const s of Array.isArray(list)?list:[]){
      if(!s||!ID.test(s.id||'')||seen.has(s.id)||!Object.hasOwn(SECTION_TYPES,s.type))continue;
      if(s.type==='collection'?!colIds.has(s.collection)||out.some(x=>x.collection===s.collection):s.type==='banner'?!ID.test(s.banner||'')||(bannerIds&&!bannerIds.has(s.banner))||out.some(x=>x.banner===s.banner):!MULTI_SECTIONS.has(s.type)&&out.some(x=>x.type===s.type))continue;
      const lk=LOOK_SECTIONS.has(s.type)?look(s.look,s.type):null;
      seen.add(s.id);out.push({id:s.id,type:s.type,title:clean(s.title,60),hidden:s.hidden===true,...(s.type==='collection'?{collection:s.collection}:{}),
        ...(s.type==='banner'?{banner:s.banner,size:pick(s.size,BANNER_SIZES,'medio')}:{}),...(s.type==='loyalty'?{text:clean(s.text,110),button:clean(s.button,22)}:{}),
        ...(V2_SECTIONS.includes(s.type)?sectionV2(s,colIds,allowed,bannerIds):{}),...(lk?{look:lk}:{})});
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
    const bannerIds=Array.isArray(input.banners)?new Set(input.banners.map(b=>b?.id).filter(Boolean)):null;
    const cols=Array.isArray(input.collections)?collections(input.collections,productIds,bannerIds):null;
    if(cols)out.collections=cols;
    if(Array.isArray(input.sections))out.sections=sections(input.sections,cols||[],bannerIds,productIds);
    if(input.photos&&typeof input.photos==='object')out.photos=photos(input.photos,productIds);
    // Mais vendidos (Loja 2.0): calculado no app com vendas reais; aqui só ids da loja, no máximo 12.
    if(Array.isArray(input.rank))out.rank=ids(input.rank,productIds,RANK_MAX);
    return out;
  }
  /* ---------- Mais vendidos (Loja 2.0) ---------- */
  // Regra única (app do lojista e testes): produto presente em 3 vendas ou mais nos últimos 90 dias (uma venda grande
  // não vira "mais vendido" sozinha); ordem por número de vendas e depois por unidades. A seção só aparece com 4
  // produtos no ranking e 8 na loja. sales: [{at(ms), items:[{productId, quantity}]}], já do Espaço. Nada é inventado.
  const RANK_MAX=12,RANK_MIN_SALES=3,RANK_MIN_ITEMS=4,RANK_MIN_STORE=8,RANK_DAYS=90;
  function bestsellers(sales,{productIds,now=Date.now(),exclude=[]}={}){
    const from=now-RANK_DAYS*864e5,count=new Map(),skip=new Set(exclude);
    for(const s of Array.isArray(sales)?sales:[]){
      const at=Number(s?.at);if(!(at>=from&&at<=now))continue;
      const inSale=new Map();
      for(const it of Array.isArray(s.items)?s.items:[]){
        const id=String(it?.productId||''),q=Number(it?.quantity);
        if(!PID.test(id)||skip.has(id)||(productIds&&!productIds.has(id))||!(q>0))continue;
        inSale.set(id,(inSale.get(id)||0)+q);
      }
      for(const [id,q] of inSale){const c=count.get(id)||{sales:0,units:0};c.sales++;c.units+=q;count.set(id,c);}
    }
    return [...count.entries()].filter(([,c])=>c.sales>=RANK_MIN_SALES).sort((a,b)=>b[1].sales-a[1].sales||b[1].units-a[1].units||a[0].localeCompare(b[0])).slice(0,RANK_MAX).map(([id])=>id);
  }
  // A seção aparece? (loja pública e prévia usam a mesma conta.)
  const rankShows=(rank,storeSize)=>Array.isArray(rank)&&rank.length>=RANK_MIN_ITEMS&&storeSize>=RANK_MIN_STORE;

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
    // Loja 2.0: tons suaves da marca (faixas, painéis, fundo das fotos) e a faixa colorida, sempre com texto legível.
    const v2=isV2(t.template),tones=(a,bg,s)=>{const soft=s||mix(a,bg,isDark(bg)?0.8:0.9),band=isDark(bg)?mix(a,bg,0.35):a;
      return {soft,soft2:mix(soft,bg,0.5),softInk:ensure(mix(a,isDark(bg)?PAPER:INK,isDark(bg)?0.7:0.45),soft,4.5),band,onBand:readable(band)};};
    if(v2)Object.assign(light,tones(accent,page,c.soft));
    // Modo escuro derivado só quando o fundo escolhido é claro; fundos escuros (ex.: Imersivo) já servem aos dois.
    const dpage=dark?page:mix(header===PAPER?accent:header,'#08090c',0.9),dsurf=mix(dpage,PAPER,0.07);
    const dhead=lum(header)>0.75?dsurf:header;
    const darkSet=dark||t.dark==='claro'?light:{page:dpage,surface:dsurf,well:mix(dpage,PAPER,0.1),line:mix(dpage,PAPER,0.17),ink:'#f4f5f7',text:'#e6e8ec',text2:ensure('#a6adb8',dpage,4.5),
      accent:ensure(c.accent,dpage,3),onAccent:readable(ensure(c.accent,dpage,3)),accentText:ensure(c.accent,dpage,4.5),header:dhead,onHeader:readable(dhead),headerMuted:muted(readable(dhead),dhead),
      ...(v2?tones(ensure(c.accent,dpage,3),dpage):{})};
    // Loja 2.0 no escuro: preço e links em cor de destaque aparecem também sobre cartões e faixas suaves, mais claros que o fundo.
    if(v2&&darkSet!==light){const bg=[darkSet.page,darkSet.surface,darkSet.soft].reduce((a,b)=>lum(b)>lum(a)?b:a);darkSet.accentText=ensure(c.accent,bg,4.5);}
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
  // Loja 2.0: cada estrutura monta a própria página inicial (especificação, seções 1 a 3). O que depende de conteúdo
  // que muda (mais vendidos, escolhas da loja, texto de "Sobre", coleções automáticas) fica para a loja decidir na
  // hora de mostrar: a seção some sozinha quando falta conteúdo, sem dado inventado e sem gravação nova.
  function generate2(tpl,ctx){
    const items=(ctx.items||[]).filter(i=>i&&i.active!==false),pid=i=>i.productId||i.id;
    const names=new Map((ctx.categories||[]).map(c=>[c.internalName,c])),groups=new Map();
    for(const i of items){const k=i.category||'Outros',g=groups.get(k)||{n:0,photo:null};g.n++;if(!g.photo&&i.productImage)g.photo=i;groups.set(k,g);}
    const ordered=[...groups.entries()].sort((a,b)=>(names.has(a[0])&&names.has(b[0])?Number(names.get(a[0]).order||0)-Number(names.get(b[0]).order||0):0)||b[1].n-a[1].n||a[0].localeCompare(b[0],'pt-BR'));
    const used=new Set(),secUsed=new Set();
    // Uma categoria só (ou nenhuma) não vira menu: a loja fica com busca e grade.
    const cols=ordered.length<2?[]:ordered.map(([k,g])=>{const name=clean(names.get(k)?.publicName||k,40),icon=iconFor(name)||iconFor(k);
      return {id:slugId(k,used,'c-'),name,mode:'auto',category:k,include:[],exclude:[],order:[],menu:true,hidden:false,...(icon?{icon}:{}),n:g.n,photo:g.photo};});
    const sec=(type,extra={})=>({id:slugId(extra.collection||type,secUsed,'s-'),type,title:'',hidden:false,...extra});
    const st=ctx.settings||{},service=st.pickupEnabled===true||st.deliveryEnabled===true||!!String(st.whatsapp||'').trim();
    const colSecs=n=>cols.slice(0,n).map(c=>sec('collection',{collection:c.id}));
    let sections;
    if(tpl==='direto')sections=[...(service?[sec('strip',{text:''})]:[]),sec('banners'),sec('all')];
    else if(tpl==='shopping'){
      const small=items.length<RANK_MIN_STORE||!cols.length;
      sections=small?[sec('banners'),sec('featured'),sec('all')]
        :[sec('banners'),sec('categories'),sec('bestsellers',{exclude:[]}),sec('featured'),...colSecs(6),...(cols.length>6?[sec('all')]:[])];
    } else {
      const spots=cols.filter(c=>c.photo).length>=2,story=!!clean(ctx.welcomeText,400);
      sections=[sec('banners'),...(spots?[sec('spotlights',{collections:[]})]:[]),sec('featured'),...(story?[sec('story',{text:'',button:'whatsapp'})]:[]),...colSecs(6),sec('all')];
    }
    const colors=palette(tpl,ctx.brand||{}),themeValue=theme({template:tpl,colors});
    const out={theme:themeValue,sections,collections:cols.map(({n,photo,...c})=>c)};
    // Só o Shopping cria banners sozinho, e só com fotos reais: a loja e as duas maiores categorias com foto.
    // O texto do banner de categoria fica vazio: a loja mostra a quantidade e o menor preço atuais.
    if(tpl==='shopping'&&!(ctx.banners||[]).length){
      const withPhoto=items.filter(i=>i.productImage),lead=withPhoto.find(i=>i.featured)||withPhoto[0];
      const bg=mix(themeValue.colors.accent,PAPER,0.9),list=[];
      const banner=(n,model,fields,product)=>({id:`b-auto-${n}`,model,active:true,kicker:'',text:'',button:'',...fields,target:fields.target||{type:'catalog'},
        images:[{source:'product',productId:pid(product),focus:{x:50,y:50},zoom:1}],colors:{bg,fg:readable(bg)},options:{side:'end',frame:'fill',align:'start'}});
      if(lead)list.push(banner(1,'split',{title:clean(ctx.storeName||'Nossa loja',60),text:clean(ctx.welcomeText,110),button:'Ver produtos'},lead));
      // Foto da categoria diferente da do primeiro slide (a mesma foto duas vezes no carrossel parece erro).
      const other=c=>withPhoto.find(i=>(i.category||'Outros')===c.category&&i!==lead);
      // Texto de um lado e foto do outro: por cima da foto, o produto (que costuma vir no centro) atrapalha a leitura.
      if(items.length>=RANK_MIN_STORE)for(const c of cols.filter(other).slice(0,2))
        list.push(banner(list.length+1,'split',{kicker:clean(c.name,28),title:clean(`Conheça ${c.name}`,60),button:clean(`Ver ${c.name.toLowerCase()}`,22),target:{type:'category',id:c.category}},other(c)));
      out.banners=list;
    }
    return out;
  }
  // Troca de estrutura com "Manter meus ajustes" (especificação, seção 6): a organização da página vem da estrutura
  // nova (gen); do layout anterior seguem as cores, as coleções editadas, títulos e seções escondidas do mesmo tipo,
  // os textos próprios e os blocos que o lojista criou (banner, fidelidade, coleção manual). Visual por seção (look)
  // é da estrutura e não segue. Banners, fotos e mais vendidos não mudam: quem chama não os troca.
  function carry(prev={},gen={}){
    const pt=prev.theme||{},theme=gen.theme&&pt.colors?{...gen.theme,colors:{...gen.theme.colors,...pt.colors}}:gen.theme;
    const prevCols=Array.isArray(prev.collections)?prev.collections:[],byCat=new Map(prevCols.filter(c=>c.mode==='auto').map(c=>[c.category,c]));
    const idMap=new Map(),used=new Set(),cols=[];
    for(const c of gen.collections||[]){const p=c.mode==='auto'&&byCat.get(c.category);const out=p&&!used.has(p.id)?{...c,...p}:c;idMap.set(c.id,out.id);used.add(out.id);cols.push(out);}
    for(const p of prevCols)if(!used.has(p.id)){used.add(p.id);cols.push(p);}
    const prevSecs=Array.isArray(prev.sections)?prev.sections:[],taken=new Set(),ids=new Set();
    const uid=id=>{let x=id,n=2;while(ids.has(x))x=`${id}-${n++}`;ids.add(x);return x;};
    const own=p=>p.type==='strip'?{text:p.text||''}:p.type==='story'?{text:p.text||'',button:p.button||'whatsapp',...(p.image?{image:p.image}:{})}
      :p.type==='bestsellers'?{exclude:[...(p.exclude||[])]}:p.type==='spotlights'?{collections:(p.collections||[]).filter(id=>used.has(id))}:p.type==='loyalty'?{text:p.text||'',button:p.button||''}:{};
    const secs=(gen.sections||[]).map(s=>{
      const t={...s,...(s.collection?{collection:idMap.get(s.collection)||s.collection}:{})};
      const p=prevSecs.find(x=>!taken.has(x)&&x.type===t.type&&(t.type!=='collection'||x.collection===t.collection));
      if(!p)return {...t,id:uid(t.id)};
      taken.add(p);return {...t,id:uid(t.id),title:p.title||t.title||'',hidden:p.hidden===true,...own(p)};
    });
    // O que o lojista criou e a estrutura nova não traz: blocos de banner e de fidelidade, coleções manuais e textos próprios.
    const extra=prevSecs.filter(p=>!taken.has(p)&&(p.type==='banner'||p.type==='loyalty'||(p.type==='collection'&&prevCols.some(c=>c.id===p.collection&&c.mode==='manual'))||((p.type==='story'||p.type==='strip')&&String(p.text||'').trim()&&!secs.some(x=>x.type===p.type))))
      .map(p=>({...p,id:uid(p.id),look:undefined}));
    const strips=extra.filter(p=>p.type==='strip'),rest=extra.filter(p=>p.type!=='strip'),cut=secs.findIndex(x=>x.type==='all');
    const out=[...strips,...(cut<0?[...secs,...rest]:[...secs.slice(0,cut),...rest,...secs.slice(cut)])].map(x=>{const y={...x};if(y.look===undefined)delete y.look;return y;});
    return {theme,sections:out,collections:cols};
  }
  // Indicação do assistente, só com o cadastro: muitas fotos e catálogo pequeno → Vitrine; várias categorias e
  // catálogo médio ou grande → Shopping; nos demais casos → Essencial.
  function recommend(ctx={}){
    const items=(ctx.items||[]).filter(i=>i&&i.active!==false),products=items.length,photos=items.filter(i=>i.productImage).length;
    const categories=new Set(items.map(i=>i.category).filter(Boolean)).size,share=products?photos/products:0;
    const id=products&&share>=0.7&&products<=60?'marca':categories>=4&&products>=30?'shopping':'direto';
    return {id,products,photos,categories};
  }
  function generate(id,ctx={}){
    if(isV2(id))return generate2(id,ctx);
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

  return Object.freeze({TEMPLATES,STRUCTURES,info,CHOICES,RATIOS,SECTION_TYPES,BANNER_SIZES,LOOK,COLS_M,COLS_D,look,sectionLook,hex,contrast,mix,readable,ensure,legible,lum,isDark,saturation,palette,theme,collections,sections,photos,extras,members,vars,style,generate,
    V2_IDS,LEGACY_IDS,isV2,V2_SECTIONS,LOOK_SECTIONS_V1,LOOK_V2_KEYS,ICONS,iconFor,bestsellers,rankShows,recommend,carry,RANK:Object.freeze({max:RANK_MAX,minSales:RANK_MIN_SALES,minItems:RANK_MIN_ITEMS,minStore:RANK_MIN_STORE,days:RANK_DAYS})});
});
