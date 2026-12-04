window.DB=(()=>{
  const LEGACY_KEY='adiFestaDB_v1',ACTIVE_KEY='adiFestaActiveBusinessId',VERSAO=14,agora=()=>new Date().toISOString();
  let activeBusinessId=localStorage.getItem(ACTIVE_KEY)||'adi-festa',activePrincipal='legacy',activeGeneration=0,memoryData=null,memoryStorageKey='',businessOpenSequence=0;
  const storageKey=()=>`${activePrincipal==='legacy'?`${LEGACY_KEY}:${activeBusinessId}`:`${LEGACY_KEY}:${activeBusinessId}:${activePrincipal}`}${activeGeneration>0?`:generation:${activeGeneration}`:''}`;
  const recentClientPreferences=new Map();
  const recentClientPreferenceKey=()=>{
    const uid=activePrincipal.includes(':')?activePrincipal.split(':')[0]:'';
    if(!uid||uid==='anonymous'||window.FirebaseSession?.user?.uid!==uid||!/^([a-z0-9_-]{3,128})$/i.test(activeBusinessId))return null;
    return `adiFesta:localPreferences:${activeBusinessId}:${uid}:generation:${activeGeneration}:recentClientIds`;
  };
  const recentClientList=value=>Array.isArray(value)?[...new Set(value.filter(id=>typeof id==='string'&&id.length>0))].slice(0,5):[];
  const getRecentClientIds=()=>{
    const key=recentClientPreferenceKey();if(!key)return [];
    if(recentClientPreferences.has(key))return [...recentClientPreferences.get(key)];
    try{const raw=localStorage.getItem(key);if(raw!==null){const recent=recentClientList(JSON.parse(raw));recentClientPreferences.set(key,recent);return [...recent];}}catch{/* A device preference must not block checkout. */}
    return [...(recentClientPreferences.get(key)||[])];
  };
  const rememberRecentClient=id=>{
    const key=recentClientPreferenceKey();if(!key||typeof id!=='string'||!id)return getRecentClientIds();
    const recent=recentClientList([id,...getRecentClientIds()]);recentClientPreferences.set(key,recent);
    try{localStorage.setItem(key,JSON.stringify(recent));}catch{/* Keep this session usable when preference storage is unavailable. */}
    return [...recent];
  };
  const legacyId=(tipo,valor)=>{let h=2166136261;for(const c of `${tipo}|${String(valor).trim().toLowerCase()}`){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return`${tipo}_${(h>>>0).toString(36)}`};
  const configBase=()=>({nome:'Adi Festa'});
  const bloquearCargaAutomatica=config=>Object.assign(config,{demonstracaoRemovida:true,kyteImportacao:'Customers_20251012_20260705.csv',kyteSaldosImportacao:'Clientes.xlsx-v1',saldoCorrecoes:'confirmadas-v1',saldoNegativoEhDebito:true});
  const numero=v=>Number.isFinite(Number(v))?Number(v):0;
  const migrar=dados=>{
    const d=dados&&typeof dados==='object'?dados:{};
    d.versao=VERSAO;
    d.config=d.config&&typeof d.config==='object'?d.config:configBase();
    d.config.dashboard=d.config.dashboard&&typeof d.config.dashboard==='object'?d.config.dashboard:{};
    d.config.dashboard.dailySalesGoal=numero(d.config.dashboard.dailySalesGoal??d.config.dailySalesGoal);
    d.config.dashboard.dailySalesGoalsBySpaceId=d.config.dashboard.dailySalesGoalsBySpaceId&&typeof d.config.dashboard.dailySalesGoalsBySpaceId==='object'&&!Array.isArray(d.config.dashboard.dailySalesGoalsBySpaceId)?d.config.dashboard.dailySalesGoalsBySpaceId:{};
    d.config.dashboard.goalAggregationMode='independent_general_goal';
    d.clientes=Array.isArray(d.clientes)?d.clientes:[];
    d.produtos=Array.isArray(d.produtos)?d.produtos:[];
    d.variacoesProdutos=Array.isArray(d.variacoesProdutos)?d.variacoesProdutos:Array.isArray(d.productVariants)?d.productVariants:[];
    d.productFinancials=Array.isArray(d.productFinancials)?d.productFinancials:[];
    d.variantFinancials=Array.isArray(d.variantFinancials)?d.variantFinancials:[];
    d.saleFinancials=Array.isArray(d.saleFinancials)?d.saleFinancials:[];
    d.stockMovementFinancials=Array.isArray(d.stockMovementFinancials)?d.stockMovementFinancials:[];
    d.vendas=Array.isArray(d.vendas)?d.vendas:[];
    d.pagamentos=Array.isArray(d.pagamentos)?d.pagamentos:[];
    d.movimentacoes=Array.isArray(d.movimentacoes)?d.movimentacoes:[];
    d.movimentacoesEstoque=Array.isArray(d.movimentacoesEstoque)?d.movimentacoesEstoque:[];
    d.cobrancas=Array.isArray(d.cobrancas)?d.cobrancas:[];
    d.messageHistory=Array.isArray(d.messageHistory)?d.messageHistory:[];
    d.messageTemplates=Array.isArray(d.messageTemplates)?d.messageTemplates:[];
    d.messageSequences=Array.isArray(d.messageSequences)?d.messageSequences:[];
    d.contatosCliente=Array.isArray(d.contatosCliente)?d.contatosCliente:Array.isArray(d.clientContacts)?d.clientContacts:[];
    d.metricasClientes=Array.isArray(d.metricasClientes)?d.metricasClientes:[];
    d.metricasClientesMensais=Array.isArray(d.metricasClientesMensais)?d.metricasClientesMensais:[];
    d.segmentosClientes=Array.isArray(d.segmentosClientes)?d.segmentosClientes:[];
    d.visitas=Array.isArray(d.visitas)?d.visitas:[];
    d.catalogOrders=Array.isArray(d.catalogOrders)?d.catalogOrders:[];
    d.campanhas=Array.isArray(d.campanhas)?d.campanhas:[];
    d.progressosCampanha=Array.isArray(d.progressosCampanha)?d.progressosCampanha:Array.isArray(d.campaignProgress)?d.campaignProgress:[];
    d.recompensas=Array.isArray(d.recompensas)?d.recompensas:Array.isArray(d.rewards)?d.rewards:[];
    d.eventosCampanha=Array.isArray(d.eventosCampanha)?d.eventosCampanha:Array.isArray(d.campaignEvents)?d.campaignEvents:[];
    d.resgatesCampanha=Array.isArray(d.resgatesCampanha)?d.resgatesCampanha:Array.isArray(d.campaignRedemptions)?d.campaignRedemptions:[];
    d.alocacoesPagamento=Array.isArray(d.alocacoesPagamento)?d.alocacoesPagamento:Array.isArray(d.paymentAllocations)?d.paymentAllocations:[];
    d.customerSubscriptions=Array.isArray(d.customerSubscriptions)?d.customerSubscriptions:[];
    d.customerSubscriptionEvents=Array.isArray(d.customerSubscriptionEvents)?d.customerSubscriptionEvents:[];
    const progressMap=new Map();for(const raw of d.progressosCampanha){const clientId=raw.clientId||raw.clienteId,campaignId=raw.campaignId||raw.campanhaId,id=clientId&&campaignId?`${campaignId}__${clientId}`:raw.id||Utils.uuid(),item={...raw,id,operationId:id,clientId,clienteId:clientId,campaignId,campanhaId:campaignId};const current=progressMap.get(id);if(!current){progressMap.set(id,item);continue}const newest=new Date(item.updatedAt||0)>=new Date(current.updatedAt||0)?item:current,older=newest===item?current:item;progressMap.set(id,{...older,...newest,id,operationId:id,availableRewards:Math.max(numero(current.availableRewards??current.recompensasDisponiveis),numero(item.availableRewards??item.recompensasDisponiveis)),recompensasDisponiveis:Math.max(numero(current.availableRewards??current.recompensasDisponiveis),numero(item.availableRewards??item.recompensasDisponiveis)),processedSaleIds:[...new Set([...(current.processedSaleIds||[]),...(item.processedSaleIds||[])])].slice(-100)})}d.progressosCampanha=[...progressMap.values()];
    d.clientes=d.clientes.map(c=>({...c,id:c.id||legacyId('cli',`${c.telefone||''}|${c.nome||''}`),nome:c.nome||'',apelido:c.apelido||'',telefone:c.telefone||'',normalizedPhone:c.normalizedPhone||c.telefoneNormalizado||'',portalRefToken:c.portalRefToken||null,origemCadastro:c.origemCadastro||'app',telefone2:c.telefone2||'',email:c.email||'',endereco:c.endereco||'',cidade:c.cidade||'',estado:c.estado||'',complemento:c.complemento||'',documento:c.documento||'',observacoes:c.observacoes??c.observacao??'',totalComprado:numero(c.totalComprado),quantidadeVendas:numero(c.quantidadeVendas),saldo:numero(c.saldo??c.saldoPendente),financialVersion:Math.max(0,Math.trunc(numero(c.financialVersion))),ultimaCompra:c.ultimaCompra||null,lastChargeAt:c.lastChargeAt||null,lastChargeMessageId:c.lastChargeMessageId||null,marketingConsent:c.marketingConsent===true,marketingConsentAt:c.marketingConsentAt||null,marketingConsentSource:c.marketingConsentSource||null,marketingConsentRevokedAt:c.marketingConsentRevokedAt||null,etiquetas:Array.isArray(c.etiquetas)?c.etiquetas:[],promessaPagamento:c.promessaPagamento||null,ativo:c.ativo!==false,criadoEm:c.criadoEm||agora(),atualizadoEm:c.atualizadoEm||c.criadoEm||agora()}));
    // The preceding map owns these new records. Reuse them to finish normalization.
    for (const client of d.clientes) {
      client.normalizedPhone=PhoneUtils.normalizeBrazilianPhone(client.normalizedPhone||client.telefoneNormalizado||client.telefone);
      client.portalRefToken=client.portalRefToken||Utils.uuid();
    }
    d.produtos=d.produtos.map(p=>{const estoqueBase=p.estoqueAtual??p.estoque,estoqueAtual=estoqueBase===null||estoqueBase===''||estoqueBase===undefined?0:numero(estoqueBase),barcode=window.normalizeBarcode?.(p.barcode)||String(p.barcode||'').replace(/\s/g,''),productType=['variable','recurring'].includes(p.productType)?p.productType:'simple',recurring=productType==='recurring',itemKind=p.itemKind==='service'?'service':'product',spaceAccess=window.SpaceEngine?.normalizeProductAccess?.(p)||{spaceAccessMode:'all_spaces',allowedSpaceIds:[],defaultSpaceId:null,spaceScopeVersion:1};return{...p,...spaceAccess,id:p.id||legacyId('pro',`${p.codigo||''}|${p.nome||''}|${p.categoria||''}`),nome:p.nome||'',itemKind,productType,hasVariations:Boolean(p.hasVariations||productType==='variable'),attributes:Array.isArray(p.attributes)?p.attributes:[],durationValue:recurring?Math.max(1,numero(p.durationValue||30)):null,durationUnit:recurring&&['days','weeks','months','years'].includes(p.durationUnit)?p.durationUnit:(recurring?'days':null),renewalLabel:recurring?(p.renewalLabel||p.nome||'Renovação'):'',renewalMessage:recurring?(p.renewalMessage||''):'',renewalReminders:recurring&&Array.isArray(p.renewalReminders)?p.renewalReminders:[],barcode,barcodeType:p.barcodeType||null,barcodeUpdatedAt:p.barcodeUpdatedAt||null,alternateBarcodes:Array.isArray(p.alternateBarcodes)?p.alternateBarcodes:[],preco:numero(p.preco),minPrice:numero(p.minPrice??p.preco),maxPrice:numero(p.maxPrice??p.preco),custo:p.custo===null||p.custo===''?null:numero(p.custo),estoque:estoqueAtual,estoqueAtual,totalStock:productType==='variable'||p.hasVariations===true?numero(p.totalStock??estoqueAtual):estoqueAtual,activeVariationCount:numero(p.activeVariationCount),hasAvailableStock:p.hasAvailableStock===undefined?estoqueAtual>0:Boolean(p.hasAvailableStock),estoqueMinimo:numero(p.estoqueMinimo),categoria:p.categoria||'',semControleEstoque:itemKind==='service'?true:recurring?p.controlaEstoque!==true:Boolean(p.semControleEstoque||p.controlaEstoque===false),controlaEstoque:itemKind==='service'?false:recurring?p.controlaEstoque===true:!(p.semControleEstoque||p.controlaEstoque===false),image:p.image&&typeof p.image==='object'?p.image:null,imageMode:p.imageMode||'own',ativo:p.ativo!==false,schemaVersion:Math.max(numero(p.schemaVersion),VERSAO),criadoEm:p.criadoEm||agora(),atualizadoEm:p.atualizadoEm||p.criadoEm||agora()}});
    d.variacoesProdutos=d.variacoesProdutos.map(v=>{const barcode=window.normalizeBarcode?.(v.barcode)||String(v.barcode||'').replace(/\s/g,'');return{...v,id:v.id||legacyId('var',`${v.parentProductId||v.produtoId||''}|${v.sku||barcode||v.displayName||v.nome||''}`),parentProductId:v.parentProductId||v.produtoId||'',attributeValues:v.attributeValues&&typeof v.attributeValues==='object'?v.attributeValues:{},displayName:v.displayName||v.nome||Object.values(v.attributeValues||{}).join(' / '),sku:String(v.sku||''),barcode,price:numero(v.price??v.preco),cost:v.cost===null||v.cost===''?null:numero(v.cost??v.custo),stock:numero(v.stock??v.estoqueAtual??v.estoque),minStock:numero(v.minStock??v.estoqueMinimo),active:v.active!==false,catalogVisible:v.catalogVisible!==false,image:v.image&&typeof v.image==='object'?v.image:null,imageMode:v.imageMode||(v.imageUrl||v.imagem?'own':'inherit'),imageUrl:v.imageUrl||v.imagem||null,imageThumbUrl:v.imageThumbUrl||null,imageStoragePath:v.imageStoragePath||null,imageThumbStoragePath:v.imageThumbStoragePath||null,imageUpdatedAt:v.imageUpdatedAt||v.image?.updatedAt||null,createdAt:v.createdAt||v.criadoEm||agora(),updatedAt:v.updatedAt||v.atualizadoEm||v.createdAt||agora(),schemaVersion:numero(v.schemaVersion)||VERSAO}});
    d.vendas.forEach(v=>{v.id||=legacyId('ven',`${v.data||''}|${v.clienteId||v.clienteNome||''}|${v.valorFinal??v.valorTotal??0}|${JSON.stringify(v.itens||[])}`);v.operationId||=v.id;v.clienteNome||=d.clientes.find(c=>c.id===v.clienteId)?.nome||'Venda avulsa';v.itens=Array.isArray(v.itens)?v.itens:[];v.subtotalOriginal??=numero(v.valorTotal);v.descontoTotal??=0;v.valorFinal??=numero(v.valorTotal);v.custoTotal??=v.itens.reduce((s,i)=>s+numero(i.custoTotal),0);v.lucro??=numero(v.valorFinal)-numero(v.custoTotal);v.valorTotal=numero(v.valorFinal);v.saldoAnterior??=0;v.saldoAtual??=v.status==='fiado'?-Math.abs(numero(v.valorFinal)):0});
    d.pagamentos=d.pagamentos.map(p=>({...p,id:p.id||legacyId('pag',`${p.clienteId||''}|${p.data||''}|${p.valor||0}|${p.observacao||''}`),operationId:p.operationId||p.id||legacyId('pagop',`${p.clienteId||''}|${p.data||''}|${p.valor||0}|${p.observacao||''}`)}));
    d.movimentacoes=d.movimentacoes.map(m=>({...m,id:m.id||legacyId('mov',`${m.tipo||''}|${m.clienteId||''}|${m.data||''}|${m.saldoNovo??m.valor??''}`),operationId:m.operationId||m.sourceOperationId||m.id||legacyId('movop',`${m.tipo||''}|${m.clienteId||''}|${m.data||''}|${m.saldoNovo??m.valor??''}`)}));
    d.movimentacoesEstoque=d.movimentacoesEstoque.map(m=>({...m,id:m.id||legacyId('est',`${m.tipo||''}|${m.produtoId||''}|${m.data||''}|${m.quantidade??m.estoqueNovo??''}`),operationId:m.operationId||m.sourceOperationId||m.id||legacyId('estop',`${m.tipo||''}|${m.produtoId||''}|${m.data||''}|${m.quantidade??m.estoqueNovo??''}`)}));
    d.recompensas=d.recompensas.map(r=>({...r,id:r.id||legacyId('rec',`${r.tipo||''}|${r.clienteId||''}|${r.data||r.criadoEm||''}|${r.valor??r.pontos??''}`),operationId:r.operationId||r.sourceOperationId||r.id||legacyId('recop',`${r.tipo||''}|${r.clienteId||''}|${r.data||r.criadoEm||''}|${r.valor??r.pontos??''}`)}));
    d.cobrancas=d.cobrancas.map(c=>({...c,id:c.id||Utils.uuid(),operationId:c.operationId||c.id||Utils.uuid(),messageId:c.messageId||null,businessId:c.businessId||activeBusinessId,clienteId:c.clienteId||'',clienteNome:c.clienteNome||'',valorCobrado:numero(c.valorCobrado),mensagem:c.mensagem||'',status:c.status||'enviado',data:c.data||agora()}));
    d.messageHistory=d.messageHistory.map(m=>({...m,id:m.id||Utils.uuid(),operationId:m.operationId||m.id||Utils.uuid(),clientId:m.clientId||m.clienteId||'',clientName:m.clientName||m.clienteNome||'',phone:m.phone||'',type:['charge','campaign','notice','custom','renewal'].includes(m.type)?m.type:'custom',source:m.source||'individual',templateId:m.templateId||null,finalMessage:m.finalMessage||m.mensagem||'',amountAtSend:m.amountAtSend===null||m.amountAtSend===undefined?null:numero(m.amountAtSend),status:m.status||'opened_whatsapp',openedWhatsAppAt:m.openedWhatsAppAt||m.data||null,createdAt:m.createdAt||m.data||agora(),updatedAt:m.updatedAt||m.data||agora()}));
    d.messageTemplates=d.messageTemplates.map(t=>({...t,id:t.id||Utils.uuid(),name:t.name||'Modelo sem nome',type:['charge','campaign','notice','custom','renewal'].includes(t.type)?t.type:'custom',content:t.content||'',isDefault:Boolean(t.isDefault),system:Boolean(t.system),active:t.active!==false,createdAt:t.createdAt||agora(),updatedAt:t.updatedAt||t.createdAt||agora()}));
    d.messageSequences=d.messageSequences.map(s=>({...s,id:s.id||Utils.uuid(),operationId:s.operationId||s.id||Utils.uuid(),type:s.type||'charge',status:s.status||'draft',clientIds:Array.isArray(s.clientIds)?s.clientIds:[],completedIds:Array.isArray(s.completedIds)?s.completedIds:[],skippedIds:Array.isArray(s.skippedIds)?s.skippedIds:[],errorIds:Array.isArray(s.errorIds)?s.errorIds:[],currentIndex:numero(s.currentIndex),pendingReturn:Boolean(s.pendingReturn),createdAt:s.createdAt||agora(),updatedAt:s.updatedAt||s.createdAt||agora()}));
    d.contatosCliente=d.contatosCliente.map(c=>({...c,id:c.id||Utils.uuid(),operationId:c.operationId||c.id||Utils.uuid(),clienteId:c.clienteId||c.clientId||'',clienteNome:c.clienteNome||c.clientName||'',tipo:['whatsapp','call','in_person','email','charge','other'].includes(c.tipo)?c.tipo:'other',resumo:c.resumo||c.summary||'',data:c.data||c.createdAt||agora(),createdAt:c.createdAt||c.data||agora(),updatedAt:c.updatedAt||c.data||c.createdAt||agora()}));
    d.visitas=d.visitas.map(v=>({...v,id:v.id||Utils.uuid(),nome:v.nome||v.local||'Visita',local:v.local||'',descricao:v.descricao||'',data:v.data||agora().slice(0,10),horarioChegada:v.horarioChegada||'',horarioLimite:v.horarioLimite||'',status:v.status||'rascunho',observacao:v.observacao||'',publicToken:v.publicToken||'',catalogItems:Array.isArray(v.catalogItems)?v.catalogItems:[],createdAt:v.createdAt||agora(),updatedAt:v.updatedAt||v.createdAt||agora()}));
    d.catalogOrders=d.catalogOrders.map(o=>({...o,id:o.id||Utils.uuid(),operationId:o.operationId||o.id||Utils.uuid(),publicOrderNumber:o.publicOrderNumber||String(o.id||'').slice(0,8).toUpperCase(),visitId:o.visitId||'',items:Array.isArray(o.items)?o.items:[],subtotal:numero(o.subtotal),discount:numero(o.discount),fee:numero(o.fee),total:numero(o.total),paymentPreference:o.paymentPreference||'entrega',paymentStatus:o.paymentStatus||'pendente',orderStatus:o.orderStatus||'recebido',source:o.source||'online_catalog',createdAt:o.createdAt||agora(),updatedAt:o.updatedAt||o.createdAt||agora()}));
    d.customerSubscriptions=d.customerSubscriptions.map(s=>({...s,id:s.id||Utils.uuid(),operationId:s.operationId||s.id||Utils.uuid(),businessId:s.businessId||activeBusinessId,clientId:s.clientId||s.clienteId||'',productId:s.productId||s.produtoId||'',variantId:s.variantId||null,label:s.label||'Renovação',status:['active','expired','paused','cancelled'].includes(s.status)?s.status:'active',durationValue:Math.max(1,numero(s.durationValue||30)),durationUnit:['days','weeks','months','years'].includes(s.durationUnit)?s.durationUnit:'days',contractedPrice:numero(s.contractedPrice),renewalCount:numero(s.renewalCount),reminders:Array.isArray(s.reminders)?s.reminders:[],createdAt:s.createdAt||agora(),updatedAt:s.updatedAt||s.createdAt||agora(),schemaVersion:VERSAO}));
    d.customerSubscriptionEvents=d.customerSubscriptionEvents.map(e=>({...e,id:e.id||Utils.uuid(),operationId:e.operationId||e.id||Utils.uuid(),businessId:e.businessId||activeBusinessId,subscriptionId:e.subscriptionId||'',clientId:e.clientId||'',productId:e.productId||'',transition:e.transition||'updated',createdAt:e.createdAt||agora(),schemaVersion:VERSAO}));
    // This field is exclusively the retired global shop, never product/customer data.
    delete d.config.catalogSettings;
    // Defaults must never resurrect private fields in a restricted projection.
    window.TeamAccess?.sanitizePrivateCache?.(d);
    return d;
  };
  const vazio=()=>({versao:VERSAO,config:bloquearCargaAutomatica(configBase()),clientes:[],produtos:[],variacoesProdutos:[],productFinancials:[],variantFinancials:[],saleFinancials:[],stockMovementFinancials:[],vendas:[],pagamentos:[],movimentacoes:[],movimentacoesEstoque:[],cobrancas:[],campanhas:[],progressosCampanha:[],recompensas:[],eventosCampanha:[],resgatesCampanha:[],alocacoesPagamento:[],customerSubscriptions:[],customerSubscriptionEvents:[],messageHistory:[],messageTemplates:[],messageSequences:[],contatosCliente:[],metricasClientes:[],metricasClientesMensais:[],segmentosClientes:[],visitas:[],catalogOrders:[]});
  const normalizarParaMemoria=dados=>{const normalizado=migrar(dados);normalizado.config.appSchemaVersion=Math.max(VERSAO,Number(normalizado.config.appSchemaVersion||0));normalizado.produtos.forEach(p=>{p.favorito=Boolean(p.favorito);p.semControleEstoque=Boolean(p.itemKind==='service'||p.semControleEstoque||p.controlaEstoque===false);p.controlaEstoque=p.itemKind!=='service'&&!p.semControleEstoque;p.codigo=p.codigo||'';p.barcode=window.normalizeBarcode?.(p.barcode)||String(p.barcode||'').replace(/\s/g,'');p.barcodeType=p.barcodeType||null;p.barcodeUpdatedAt=p.barcodeUpdatedAt||null;p.alternateBarcodes=Array.isArray(p.alternateBarcodes)?p.alternateBarcodes:[];p.palavrasChave=p.palavrasChave||'';p.imagem=p.imagem||'';p.image=p.image&&typeof p.image==='object'?p.image:null;p.imageMode=p.imageMode||'own';p.imageUrl=p.imageUrl||p.image?.url||p.imagem||null;p.imageStoragePath=p.imageStoragePath||p.image?.storagePath||null;p.imageThumbUrl=p.imageThumbUrl||p.image?.thumbnailUrl||null;p.imageThumbStoragePath=p.imageThumbStoragePath||p.image?.thumbnailStoragePath||null;p.imageUpdatedAt=p.imageUpdatedAt||p.image?.updatedAt||null;p.imageUploadStatus=['none','pending','uploading','uploaded','error'].includes(p.imageUploadStatus)?p.imageUploadStatus:(p.imageUrl?'uploaded':'none');p.imageOperationId=p.imageOperationId||null});return normalizado};
  const cache=dados=>{memoryStorageKey=storageKey();memoryData=dados;return dados};
  const invalidarCache=()=>{memoryData=null;memoryStorageKey=''};
  const assertWorkspace=()=>{const origin=window.WorkspaceRuntime?.capture();if(origin&&(origin.businessId!==activeBusinessId||origin.workspaceGeneration!==activeGeneration))throw Object.assign(Error('O ambiente da empresa mudou. Reabra a VECONI.'),{code:'workspace-generation-mismatch'});};
  const salvar=dados=>{assertWorkspace();const normalizado=normalizarParaMemoria(dados);if(!window.DB?.businessCache)throw Error('O armazenamento IndexedDB ainda não está disponível.');DB.businessCache.stage(normalizado,storageKey());return cache(normalizado)};
  // Called only after successful IndexedDB import; remove only copied operational rows.
  const compactMessageSequences=async ids=>{const current=carregar(),copied=new Set(ids),next={...current,messageSequences:(current.messageSequences||[]).filter(item=>!copied.has(item.id))};if(next.messageSequences.length===current.messageSequences.length)return;salvar(next);await DB.flush()};
  // Startup reads are read-only; malformed legacy data must NEVER reset to demo.
  const carregar=()=>{const key=storageKey();if(memoryData&&memoryStorageKey===key)return memoryData;const bruto=localStorage.getItem(key);return cache(normalizarParaMemoria(bruto?JSON.parse(bruto):vazio()))};
  const useBusiness=async(businessId,options={})=>{
    const request=++businessOpenSequence,assertRequest=()=>{if(request!==businessOpenSequence)throw Object.assign(Error('Esta sessão foi substituída.'),{code:'local-cache-session-retired'});};
    const next=String(businessId||'').trim(),identified=Boolean(options.uid||options.permissionSignature),uid=String(options.uid||'anonymous').replace(/[^a-z0-9_-]/gi,'').slice(0,128)||'anonymous',signature=String(options.permissionSignature||'none').replace(/[^a-z0-9_-]/gi,'').slice(0,80)||'none',principal=identified?`${uid}:${signature}`:'legacy',generation=options.workspaceGeneration??0;
    if(!/^([a-z0-9_-]{3,128})$/i.test(next))throw Error('Identificador de empresa inválido.');
    if(!Number.isSafeInteger(generation)||generation<0)throw Error('Geração operacional inválida.');
    if(next!==activeBusinessId||principal!==activePrincipal||generation!==activeGeneration)invalidarCache();
    activeBusinessId=next;activePrincipal=principal;activeGeneration=generation;
    assertWorkspace();
    try{localStorage.setItem(ACTIVE_KEY,next)}catch{/* small preference; IndexedDB is authoritative for local persistence */}
    const candidates=generation===0?[storageKey()]:[];
    if(generation===0&&options.migratePrivateCache===true)candidates.push(`${LEGACY_KEY}:${next}`);
    if(generation===0&&options.migrateLegacy&&next==='adi-festa')candidates.push(LEGACY_KEY);
    const targetKey=storageKey(),loaded=normalizarParaMemoria(await DB.businessCache.open(targetKey,candidates,vazio));
    assertRequest();
    assertWorkspace();
    window.TeamAccess?.sanitizePrivateCache?.(loaded);cache(loaded);DB.businessCache.stage(loaded,targetKey);await DB.flush();assertRequest();return loaded;
  };
  const retireBusiness=async()=>{await DB.businessCache.retire();invalidarCache();activeBusinessId='__reset_locked__';activePrincipal='locked';activeGeneration=0;};
  const releaseBusiness=()=>{businessOpenSequence++;activeBusinessId='__signed_out__';activePrincipal='signed_out';invalidarCache();localStorage.removeItem(ACTIVE_KEY);const pending=Promise.resolve(window.DB?.businessCache?.release?.());pending.catch(error=>console.error('[STORAGE logout]',{code:error.code}));return pending;};
  const alterar=funcao=>{const dados=structuredClone(carregar());funcao(dados);return salvar(dados)};
  // Authenticated business metadata is hydration, not a settings edit by this user.
  const hydrateConfig=patch=>{
    assertWorkspace();
    const current=carregar(),next={...current,config:{...current.config,...structuredClone(patch)}};
    return salvar(next).config;
  };
  // Cloud/cache hydration is not a user mutation. Do not normalize the entire
  // database or pass through Sync's commercial change-capture wrapper.
  const hydrateOperation=operation=>{
    assertWorkspace();
    const current=carregar(),next={...current,config:{...current.config,operation:structuredClone(operation)}};
    DB.businessCache.stage(next,storageKey());
    cache(next);
    return next.config.operation;
  };
  const stageProductFavorites=updates=>{
    assertWorkspace();
    const current=carregar(),next={...current,produtos:current.produtos.map(product=>{
      const update=updates.get(product.id);
      return update?{...product,favorito:update.favorito,atualizadoEm:update.atualizadoEm}:product;
    })};
    DB.businessCache.stage(next,storageKey());
    return cache(next);
  };
  const validarBackup=d=>{if(!d||typeof d!=='object')throw Error('O arquivo nao contem um backup valido');const listas=['clientes','produtos','vendas','pagamentos','movimentacoes'];const ausentes=listas.filter(c=>!Array.isArray(d[c]));if(ausentes.length)throw Error(`Backup incompleto: faltam ${ausentes.join(', ')}`);if(!d.config||typeof d.config!=='object')throw Error('Backup incompleto: faltam as configuracoes');return true};
  const criarBackup=()=>{const d=structuredClone(carregar()),exportedAt=agora(),businessId=activeBusinessId,businessName=window.BusinessContext?.get?.().business?.name||d.config.nome||'',exportedBy=window.FirebaseSession?.user?.uid||'',backupId=Utils.uuid(),collections=['clientes','produtos','vendas','pagamentos','movimentacoes','movimentacoesEstoque','cobrancas','campanhas','progressosCampanha','recompensas','messageHistory','messageTemplates','messageSequences','config'],financial=new Set(['vendas','pagamentos','movimentacoes','movimentacoesEstoque','recompensas','messageHistory','messageSequences']);d.produtos.forEach(product=>{for(const field of ['imagem','imageUrl','imageThumbUrl'])if(/^data:/i.test(String(product[field]||'')))product[field]=field==='imagem'?'':null});for(const key of collections.filter(key=>key!=='config'))d[key]=(d[key]||[]).map(item=>({...item,...(financial.has(key)?{operationId:item.operationId||item.sourceOperationId||item.id}:{}),createdAt:item.createdAt||item.criadoEm||item.data||null,updatedAt:item.updatedAt||item.atualizadoEm||item.data||null,schemaVersion:item.schemaVersion||VERSAO}));const counts={clientes:d.clientes.length,produtos:d.produtos.length,vendas:d.vendas.length,pagamentos:d.pagamentos.length,ajustes:d.movimentacoes.filter(m=>m.tipo==='ajuste_saldo').length,movimentosEstoque:d.movimentacoesEstoque.length,campanhas:d.campanhas.length,recompensas:d.recompensas.length,mensagens:d.messageHistory.length,modelosMensagem:d.messageTemplates.length,sequenciasMensagem:d.messageSequences.length},totals={fiado:d.clientes.reduce((s,c)=>s+Math.abs(Math.min(0,Number(c.saldo||0))),0),estoque:d.produtos.reduce((s,p)=>s+Number(p.estoqueAtual||0),0),vendido:d.vendas.reduce((s,v)=>s+Number(v.valorFinal??v.valorTotal??0),0)};Object.assign(d,{backupId,exportedAt,exportedBy,businessName,appVersion:'v41',schemaVersion:VERSAO,projectId:'adi-festa-controle',businessId,sourceMode:'offline-first',collections,counts,totals});d.backupInfo={app:'VECONI',backupId,businessId,businessName,exportedBy,versao:VERSAO,exportadoEm:exportedAt,inclui:collections};return d};
  const restaurarBackup=d=>{validarBackup(d);return salvar(d)};
  const criarBackupCompleto=()=>{const d=criarBackup(),extra=['variacoesProdutos','contatosCliente','eventosCampanha','resgatesCampanha','alocacoesPagamento','customerSubscriptions','customerSubscriptionEvents','segmentosClientes','visitas','catalogOrders'];d.collections=[...new Set([...(d.collections||[]),...extra])];for(const key of extra)d[key]=(d[key]||[]).map(item=>({...item,operationId:item.operationId||item.id,createdAt:item.createdAt||item.criadoEm||item.data||null,updatedAt:item.updatedAt||item.atualizadoEm||item.data||null,schemaVersion:item.schemaVersion||VERSAO}));d.counts={...(d.counts||{}),variacoesProdutos:d.variacoesProdutos.length,contatos:d.contatosCliente.length,eventosCampanha:d.eventosCampanha.length,resgatesCampanha:d.resgatesCampanha.length,alocacoesPagamento:d.alocacoesPagamento.length,renovacoes:d.customerSubscriptions.length,eventosRenovacao:d.customerSubscriptionEvents.length,segmentos:d.segmentosClientes.length,visitas:d.visitas.length,pedidosOnline:d.catalogOrders.length};if(d.backupInfo)d.backupInfo.inclui=d.collections;return d};
  const limpar=()=>{invalidarCache();return salvar(vazio())};
  // Demo datasets belong in isolated test fixtures, never in a production API.
  const restaurar=()=>{throw Error('Carga de demonstração desativada. Use somente backup verificado.');};
  // IndexedDB commits use optimistic revision checks to reject stale-tab writes.
  const readForView=()=>{const member=window.BusinessContext?.get?.()?.member;if(member?.role!=='owner'&&member?.permissionsVersion>=3&&!window.VeconiPermissionPolicy?.has?.(member,'performance.history')&&!window.OperationalReadPolicy)throw Error('O leitor autorizado ainda não carregou. Atualize sem limpar os dados.');return window.OperationalReadPolicy?.view?.(carregar())||carregar();};
  return{readForView,prepare:normalizarParaMemoria,hydrateConfig,hydrateOperation,stageProductFavorites,getRecentClientIds,rememberRecentClient,compactMessageSequences,carregar,salvar,alterar,limpar,restaurar,criarBackup:criarBackupCompleto,validarBackup,restaurarBackup,useBusiness,releaseBusiness,retireBusiness,getBusinessId:()=>activeBusinessId,getPrincipal:()=>activePrincipal,getWorkspaceGeneration:()=>activeGeneration,VERSAO};
})();
