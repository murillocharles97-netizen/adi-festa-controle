'use strict';

const {HttpsError}=require('firebase-functions/v2/https');
const Theme=require('../shared/storefront-theme');
const templates=new Set(['robot','offers','arrivals','promotion','featured','discover','easy']);
const internalTargets=new Set(['catalog','cart','featured']);
const invalid=message=>{throw new HttpsError('invalid-argument',message);};
function field(value,max){
  if(typeof value!=='string'||value.length>max||/[\u0000-\u001f]/.test(value))invalid('Texto do banner inválido.');
  return value;
}
function httpsUrl(value) {
  let url;
  try{url=new URL(value);}catch{invalid('Informe um endereço HTTPS válido.');}
  if(url.protocol!=='https:'||url.username||url.password)invalid('Informe um endereço HTTPS válido.');
  return url;
}
function image(value,scope,legacyImages,kind='banner'){
  if(!value)return '';
  const url=httpsUrl(value);
  if(legacyImages.has(value) && url.hostname!=='firebasestorage.googleapis.com')return value;
  const match=url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
  const project=process.env.GCLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT;
  const allowedBuckets=new Set(project?[project+'.appspot.com',project+'.firebasestorage.app']:[]);
  if(process.env.FIREBASE_CONFIG){
    try{const config=JSON.parse(process.env.FIREBASE_CONFIG);if(config.storageBucket)allowedBuckets.add(config.storageBucket);}catch{}
  }
  let object;
  try{object=match && decodeURIComponent(match[2]);}catch{invalid('Caminho de imagem inválido.');}
  const businessFolder=`businesses/${scope.businessId}/catalog/`;
  const folder=`${businessFolder}spaces/${scope.spaceId}/`;
  const newBanner=object?.startsWith(folder)&&(kind==='product'
    ?/^product\/(main|thumb)-[a-zA-Z0-9_-]{1,80}\.(webp|jpg|png)$/:/^banner\/main-[a-zA-Z0-9_-]{1,80}\.(webp|jpg|png)$/).test(object.slice(folder.length));
  // Retain exact links already saved for this store, including Storage objects
  // created by the previous banner editor and its thumbnail convention.
  const oldBanner=legacyImages.has(value)&&(
    (object?.startsWith(folder)&&/^(?:cover|banner)\/(main|thumb)-[a-zA-Z0-9_-]{1,80}\.(webp|jpg)$/.test(object.slice(folder.length)))||
    (object?.startsWith(businessFolder)&&/^banners\/[a-zA-Z0-9_-]+\/(main|thumb)-[a-zA-Z0-9_-]{1,80}\.(webp|jpg)$/.test(object.slice(businessFolder.length)))
  );
  if(url.hostname!=='firebasestorage.googleapis.com'||url.port||!match||!allowedBuckets.has(match[1])||
    !(newBanner||(kind==='banner'&&oldBanner)))
    invalid(kind==='product'?'A foto deve pertencer a esta loja.':'A arte deve pertencer aos banners desta loja.');
  return value;
}
// Layout V2: quatro modelos universais e a arte própria (js/loja/storefront-banners.js desenha).
const models=new Set(['split','spotlight','promo','loyalty','art']);
const targetTypes=new Set(['catalog','product','category','offers','loyalty','link']);
const LIMITS={kicker:28,title:60,text:110,button:22};
const optional=(value,max)=>field(value===undefined?'':value,max);
const color=value=>{if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))invalid('Cor do banner inválida.');return value.toLowerCase();};
const between=(value,min,max,fallback)=>{if(value===undefined)return fallback;if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)invalid('Enquadramento da imagem inválido.');return value;};
function readHome(input){
  if(input.home===undefined)return undefined;
  if(!input.home||typeof input.home.search!=='boolean')invalid('Configuração de busca inválida.');
  return {search:input.home.search,placeholder:field(input.home.placeholder,80),featuredTitle:field(input.home.featuredTitle,80)};
}
// options.productIds (Set): quando informado, a foto e o destino só podem usar produtos publicados na loja.
function readLayoutV2(input,scope,legacyImages,options={}){
  if(!Array.isArray(input.banners)||input.banners.length>8||typeof input.featured!=='boolean')invalid('Use até 8 banners.');
  const ids=new Set(),products=options.productIds;
  const productId=value=>{const id=field(value,100);if(!/^[A-Za-z0-9_-]{1,100}$/.test(id)||(products&&!products.has(id)))invalid('O banner usa um produto que não está na loja.');return id;};
  const banners=input.banners.map(b=>{
    if(!b||!models.has(b.model)||typeof b.active!=='boolean')invalid('Modelo de banner inválido.');
    if(typeof b.id!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(b.id)||ids.has(b.id))invalid('Banner sem identificação.');
    ids.add(b.id);
    const t=b.target||{};
    if(!targetTypes.has(t.type))invalid('Destino do banner inválido.');
    const target={type:t.type};
    if(t.type==='product')target.id=productId(t.id);
    if(t.type==='category'){target.id=field(t.id,100);if(!target.id.trim())invalid('Escolha a categoria do banner.');}
    if(t.type==='link'){httpsUrl(t.url);target.url=field(t.url,2000);}
    const max=b.model==='promo'||b.model==='loyalty'?2:1;
    if(!Array.isArray(b.images)||b.images.length>max)invalid('Imagens demais para este modelo.');
    const images=b.images.map(img=>{
      if(!img||!['upload','product'].includes(img.source))invalid('Imagem do banner inválida.');
      const focus={x:between(img.focus?.x,0,100,50),y:between(img.focus?.y,0,100,50)},zoom=between(img.zoom,1,2,1);
      if(img.source==='product')return {source:'product',productId:productId(img.productId),focus,zoom};
      const url=image(field(img.url,2200),scope,legacyImages);
      if(!url)invalid('Envie a imagem do banner.');
      return {source:'upload',url,focus,zoom};
    });
    if(b.model!=='loyalty'&&!images.length)invalid('Escolha uma imagem para o banner.');
    const title=field(b.title,LIMITS.title);
    if(!title.trim())invalid('Escreva um título para o banner.');
    const o=b.options||{};
    return {id:b.id,model:b.model,active:b.active,kicker:optional(b.kicker,LIMITS.kicker),title,text:optional(b.text,LIMITS.text),
      button:optional(b.button,LIMITS.button),target,images,colors:{bg:color(b.colors?.bg),fg:color(b.colors?.fg)},
      options:{side:o.side==='start'?'start':'end',frame:o.frame==='card'?'card':'fill',align:['center','bottom'].includes(o.align)?o.align:'start'}};
  });
  const home=readHome(input);
  // Template, seções, categorias da loja e fotos: só apresentação. Referências a produtos fora da loja são podadas.
  const extra=Theme.extras(input,{productIds:products});
  for(const photo of Object.values(extra.photos||{}))if(photo.source==='store'){
    photo.url=image(photo.url,scope,legacyImages,'product');
    photo.thumb=photo.thumb?image(photo.thumb,scope,legacyImages,'product'):'';
  }
  if(Buffer.byteLength(JSON.stringify(extra),'utf8')>300000)invalid('A organização da loja passou do limite. Reduza categorias ou seções.');
  return {version:2,banners,featured:input.featured,...(home?{home}:{}),...extra};
}
function readLayout(input,scope,legacyImages=new Set(),options={}){
  if(input?.version===2)return readLayoutV2(input,scope,legacyImages,options);
  if(!input||input.version!==1||!Array.isArray(input.slides)||input.slides.length>24||
    typeof input.featured!=='boolean')invalid('Use até 24 slides e um banner secundário.');
  function slide(value){
    if(!value||!templates.has(value.template)||typeof value.active!=='boolean')invalid('Modelo de banner inválido.');
    const target=field(value.target,2000);
    if(!internalTargets.has(target))httpsUrl(target);
    return {template:value.template,title:field(value.title,100),description:field(value.description,300),
      button:field(value.button,40),target,active:value.active,imageUrl:image(field(value.imageUrl,2200),scope,legacyImages)};
  }
  let home;
  if(input.home!==undefined){
    if(!input.home||typeof input.home.search!=='boolean')invalid('Configuração de busca inválida.');
    home={search:input.home.search,placeholder:field(input.home.placeholder,80),featuredTitle:field(input.home.featuredTitle,80)};
  }
  return {version:1,slides:input.slides.map(slide),featured:input.featured,secondary:slide(input.secondary),...(home?{home}:{})};
}
// Na loja pública: só os banners ligados; o de fidelidade só aparece com o programa ativo no espaço.
function publicLayout(layout,{loyalty=false}={}){
  if(layout.version===2){
    const home=layout.home?{home:{...layout.home,placeholder:layout.home.search?layout.home.placeholder:'',featuredTitle:layout.featured?layout.home.featuredTitle:''}}:{};
    // Seções e categorias ocultas não vão para a loja pública.
    const cols=layout.collections?{collections:layout.collections.filter(c=>!c.hidden)}:{};
    const secs=layout.sections?{sections:layout.sections.filter(s=>!s.hidden&&(s.type!=='collection'||(cols.collections||[]).some(c=>c.id===s.collection)))}:{};
    // Banner colocado num bloco próprio que está oculto: fica fora da loja (não volta para o carrossel), como na prévia.
    const parked=new Set((layout.sections||[]).filter(s=>s.type==='banner'&&s.hidden).map(s=>s.banner));
    return {...layout,...home,...cols,...secs,banners:layout.banners.filter(b=>b.active&&!parked.has(b.id)&&(b.model!=='loyalty'||loyalty)).map(b=>b.target.type==='loyalty'&&!loyalty?{...b,target:{type:'catalog'}}:b)};
  }
  const active=layout.slides.filter(s=>s.active);
  return {...layout,...(layout.home?{home:{...layout.home,placeholder:layout.home.search?layout.home.placeholder:'',featuredTitle:layout.featured?layout.home.featuredTitle:''}}:{}),slides:active,secondary:layout.secondary.active?layout.secondary:{active:false}};
}
// V242.30: versões anteriores do app não conhecem os blocos do Studio (banner entre as seções, fidelidade) nem os ajustes
// por seção e salvariam o layout sem eles. Sem a marca do app novo, o servidor recoloca o que estava guardado.
const STUDIO_TYPES=new Set(['banner','loyalty']);
function keepStudioBlocks(prior,next,options={}){
  if(prior?.version!==2||next?.version!==2||!Array.isArray(prior.sections)||!Array.isArray(next.sections))return next;
  if(next.sections.some(s=>STUDIO_TYPES.has(s.type)||s.look))return next;
  const looks=new Map(prior.sections.filter(s=>s.look).map(s=>[s.id,s.look]));
  if(!looks.size&&!prior.sections.some(s=>STUDIO_TYPES.has(s.type)))return next;
  const out=next.sections.map(s=>looks.has(s.id)?{...s,look:looks.get(s.id)}:s);
  prior.sections.forEach((s,i)=>{
    if(!STUDIO_TYPES.has(s.type)||out.some(x=>x.id===s.id))return;
    let at=0;for(let j=i-1;j>=0;j--){const k=out.findIndex(x=>x.id===prior.sections[j].id);if(k>=0){at=k+1;break;}}
    out.splice(at,0,s);
  });
  // Normaliza de novo: banner apagado no app antigo leva o bloco junto; limites continuam valendo.
  return {...next,sections:Theme.extras({...next,sections:out},{productIds:options.productIds}).sections};
}
module.exports={readLayout,publicLayout,keepStudioBlocks};
