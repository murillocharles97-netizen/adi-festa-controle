// Shared catalog projection. No client, financial, cost or access-token fields.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.OnlineStoreModel=api;})(typeof window==='undefined'?globalThis:window,function(){
  'use strict';
  const text=(v,max=160)=>String(v??'').trim().slice(0,max);
  const active=p=>p&&!p.deleted&&!p.deletedAt&&p.active!==false&&p.ativo!==false;
  const availableQuantity=(p,field='estoqueAtual')=>Math.max(0,Number(p?.[field]||0)-Number(p?.onlineReservedStock||0));
  function allows(p,spaceId){return active(p)&&!!spaceId&&!['all','all_spaces'].includes(spaceId)&&((p.spaceAccessMode||'all_spaces')==='all_spaces'||(p.allowedSpaceIds||[]).includes(spaceId));}
  function slug(value){const s=text(value,64).toLowerCase();if(!/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(s)||['admin','api','login','planos','catalogo','app'].includes(s))throw Error('Use um link de 3 a 48 letras minúsculas, números ou hífens.');return s;}
  function image(value){if(!value)return '';const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)throw Error('A imagem deve usar uma URL HTTPS.');return u.href;}
  // Foto do cadastro com endereço inválido ou inseguro: o produto segue sem ela. O endereço nunca chega à loja.
  function photo(value){try{return image(value);}catch{return '';}}
  function settings(input={}){
    const color=(v,d)=>/^#[a-f0-9]{6}$/i.test(v||'')?v:d;
    return {publicName:text(input.publicName,100),welcomeText:text(input.welcomeText,300),primaryColor:color(input.primaryColor,'#009f95'),secondaryColor:color(input.secondaryColor,'#0f172a'),logoUrl:image(input.logoUrl),bannerUrl:image(input.bannerUrl),coverUrl:image(input.coverUrl),contactPhone:text(input.contactPhone,30),instagram:text(input.instagram,100),address:text(input.address,300),openingHours:text(input.openingHours,300),checkoutEnabled:input.checkoutEnabled===true,pickupEnabled:input.pickupEnabled!==false,deliveryEnabled:input.deliveryEnabled===true,pickupAddress:text(input.pickupAddress,300),deliveryInstructions:text(input.deliveryInstructions,500),paymentMethods:(input.paymentMethods||['entrega','pix','dinheiro','cartao']).filter(x=>['entrega','pix','dinheiro','cartao'].includes(x))};
  }
  // Enquadramentos da loja para a foto do cadastro (image.frames do produto), copiados na publicação.
  // Mesmo formato de js/product-images.js normalizeFrames: só os que fogem do automático.
  function frame(v){const n=(x,a,b,d)=>{x=Number(x);return Number.isFinite(x)?Math.min(b,Math.max(a,x)):d;},inset=n(v.inset,0,20,0);return {fit:v.fit==='contain'||v.fit==='cover'?v.fit:'',positionX:n(v.positionX,0,100,50),positionY:n(v.positionY,0,100,50),zoom:n(v.zoom,1,3,1),...(inset?{inset}:{})};}
  function imageFrames(map){const out={};for(const k of ['loja','destaque']){const v=map?.[k];if(!v||typeof v!=='object')continue;const f=frame(v);if(f.fit||f.positionX!==50||f.positionY!==50||f.zoom!==1||f.inset)out[k]=f;}return Object.keys(out).length?{imageFrames:out}:{};}
  function product(p,variants=[],presentation={}){
    const override=presentation.products?.[p.id]||{},kind=p.productType==='recurring'?'subscription':p.itemKind==='service'?'service':'product';
    const vs=variants.filter(v=>active(v)&&v.parentProductId===p.id&&v.catalogVisible!==false).map(v=>({id:v.id,variantId:v.id,displayName:text(v.displayName),attributeValues:v.attributeValues||{},salePrice:Number(v.price||0),availableQuantity:availableQuantity(v,'stock'),active:true,catalogVisible:true,allowNegativeStock:!!v.allowNegativeStock,imageUrl:photo(v.imageUrl)}));
    return {id:override.catalogItemId||`catalog-${p.id}`,productId:p.id,productName:text(override.publicName||p.nome),description:text(override.description??p.descricao,1000),category:text(override.category||p.categoria||'Outros',100),productType:p.productType==='variable'?'variable':p.productType==='recurring'?'recurring':'simple',itemKind:kind,recurrenceCycle:text(p.recurrenceCycle||p.billingCycle||'mensal',40),durationMinutes:Number(p.durationMinutes||0),salePrice:Number(override.price??p.preco??p.minPrice??0),originalPrice:Number(override.originalPrice??p.preco??p.minPrice??0),minPrice:vs.length?Math.min(...vs.map(v=>v.salePrice)):Number(p.preco||0),maxPrice:vs.length?Math.max(...vs.map(v=>v.salePrice)):Number(p.preco||0),availableQuantity:p.productType==='variable'?vs.reduce((sum,v)=>sum+v.availableQuantity,0):availableQuantity(p),controlaEstoque:kind==='product'&&!p.semControleEstoque&&p.controlaEstoque!==false,allowNegativeStock:!!p.allowNegativeStock,productImage:photo(override.productImage)||photo(p.imageThumbUrl)||photo(p.imageUrl),productMainImage:photo(override.productMainImage)||photo(p.imageUrl),...imageFrames(p.image?.frames),active:override.published!==false,featured:!!override.featured,bestseller:!!override.bestseller,displayOrder:Number(override.order||0),variants:vs};
  }
  // Ordem em que a loja é publicada: pela posição. Sem posição vale 0 (vem antes) e empate mantém a ordem em que os
  // produtos entraram na loja. O servidor publica e a prévia mostra com esta mesma conta.
  // Produto sem posição (0) vai para o fim, como na tela "Organizar a vitrine". Empate mantém a ordem da seleção.
  const placed=n=>Number(n)>0?Number(n):Infinity;
  function publicOrder(items){return [...items].sort((a,b)=>placed(a.displayOrder)-placed(b.displayOrder)||0);}
  // Preserve the public customization, never cost/identity/stock copied from a snapshot.
  function publicPresentation(p){return {categories:(Array.isArray(p.categories)?p.categories:[]).map(c=>({internalName:text(c.internalName),publicName:text(c.publicName),active:c.active!==false,order:Number(c.order||0),imageUrl:image(c.imageUrl||''),imageThumbUrl:image(c.imageThumbUrl||'')})),banners:(Array.isArray(p.banners)?p.banners:[]).map(b=>({id:text(b.id),title:text(b.title),subtitle:text(b.subtitle,300),actionUrl:/^https?:\/\//i.test(b.actionUrl||'')?text(b.actionUrl,2000):'',startsAt:text(b.startsAt,30),endsAt:text(b.endsAt,30),active:b.active!==false,order:Number(b.order||0),imageUrl:image(b.imageUrl||''),imageThumbUrl:image(b.imageThumbUrl||'')}))};}
  function orderScope(order,spaceId){return order.spaceId?order.spaceId===spaceId?'current':'other':'legacy_unassigned';}
  function url(slugValue,base='https://veconi.app.br/'){const u=new URL('catalogo.html',base);u.searchParams.set('loja',slug(slugValue));return u.href;}
  return Object.freeze({active,allows,availableQuantity,slug,image,settings,product,publicOrder,publicPresentation,orderScope,url});
});
