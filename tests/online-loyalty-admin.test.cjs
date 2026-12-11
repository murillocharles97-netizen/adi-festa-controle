const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const source = file => fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
const nextTask = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, { granted = true } = {}) {
  const jsdom = new JSDOM("<main id='app'></main><div id='modal'></div>", {
    url: "https://example.test/#/pedidos", runScripts: "outside-only",
  });
  t.after(() => jsdom.window.close());
  const w = jsdom.window, calls = [];
  let scope = { businessId: "test-company", workspaceGeneration: 3, uid: "test-owner" };
  w.WorkspaceRuntime = { capture: () => scope };
  w.FirebaseSession = { businessId: scope.businessId, user: { uid: scope.uid } };
  w.BusinessContext = { get: () => ({ role: "owner" }), getCurrentBusinessId: () => scope.businessId };
  w.TeamAccess = { has: () => true };
  // Liberação da empresa no painel master (lida pelo módulo de acesso do cliente).
  w.StoreCustomerAccessAdmin = { features: () => granted ? { onlineLoyalty: true } : { onlineLoyalty: false } };
  w.eval(source("online-loyalty-admin.js"));
  return {
    w, calls, element: selector => w.document.querySelector(selector),
    callable(handler) {
      w.FirebaseCallable = async (name, data) => {
        calls.push({ name, data: JSON.parse(JSON.stringify(data)) });
        return { data: await handler(name, data) };
      };
    },
    replaceScope() { scope = { ...scope, workspaceGeneration: 4 }; },
  };
}

test("sem a liberação de resgates no painel master, nenhum controle de pontos aparece", t => {
  const { w } = fixture(t, { granted: false }), admin = w.OnlineLoyaltyAdmin;
  assert.equal(admin.canSetCampaign(), false);
  assert.equal(admin.canSetBulkOffers(), false);
  assert.equal(admin.offerMarkup("produto-ficticio", { itemKind: "product", productType: "simple" }), "");
  assert.equal(admin.canManageOrder(), true, "pedidos já feitos continuam atendidos");
});

test("a campanha só aparece confirmada depois do retorno do servidor", async t => {
  const f = fixture(t), {w, element} = f;
  let finish;
  w.Campanhas = {
    listar: () => [
      {id:"camp-points",name:"Programa fictício",type:"points",published:true},
      {id:"camp-other",name:"Outro programa",type:"buy_get",published:true},
    ],
    status: () => "ativa",
  };
  f.callable((_, data) => data.action === "get" ? {campaignId:null,offer:null}
    : new Promise(resolve => { finish = resolve; }));
  w.OnlineLoyaltyAdmin.openCampaign();
  await nextTask();
  const campaign = element("[data-loyalty-value]");
  assert.deepEqual(Array.from(campaign.options, option => option.value), ["", "camp-points"]);
  campaign.value = "camp-points";
  element("[data-loyalty-save]").click();
  assert.equal(element("[data-loyalty-save]").disabled, true);
  assert.match(element("[data-loyalty-status]").textContent, /Aguardando confirmação/);
  finish({campaignId:"camp-points",offer:null});
  await nextTask();
  assert.match(element("[data-loyalty-status]").textContent, /Alteração confirmada/);
  assert.deepEqual(f.calls[1], { name:"manageOnlineLoyaltyConfig", data:{
    action:"setCampaign",campaignId:"camp-points",businessId:"test-company",workspaceGeneration:3,
  } });
});

test("o preço da variação usa a oferta dedicada e não participa do formulário de produto", async t => {
  const f = fixture(t), {w, element} = f, app = element("#app");
  f.callable((_, data) => ({
    campaignId:"camp-points",
    offer:data.action === "get" ? null : {unitPoints:data.unitPoints,revision:"test-revision"},
  }));
  app.innerHTML = `<form><input name="price" value="20">${w.OnlineLoyaltyAdmin.offerMarkup("test-product",{})}</form>`;
  w.OnlineLoyaltyAdmin.bindOffer(app,"test-product","test-variant");
  element("details").open = true;
  element("details").dispatchEvent(new w.Event("toggle"));
  await nextTask();
  assert.deepEqual([...new w.FormData(element("form"))], [["price","20"]]);
  const points = element("[data-loyalty-value]");
  points.value = "1.5";
  element("[data-loyalty-save]").click();
  assert.equal(f.calls.filter(item=>item.data.action==="setOffer").length,0);
  points.value = "123";
  element("[data-loyalty-save]").click();
  await nextTask();
  assert.deepEqual(f.calls.find(item=>item.data.action==="setOffer"), {name:"manageOnlineLoyaltyConfig",data:{
    productId:"test-product",variantId:"test-variant",action:"setOffer",unitPoints:123,
    businessId:"test-company",workspaceGeneration:3,
  }});
});

function orderFixture(t, fields = {}) {
  const f = fixture(t), {w, element} = f;
  const order = {id:"test-order",businessId:"test-company",workspaceGeneration:3,spaceId:"test-space",
    orderStatus:"recebido",kind:"points_redemption",source:"online_store",pointsTotal:123,revision:1,
    items:[{name:"Produto fictício",quantity:1,unitPoints:123}],...fields};
  let data = {catalogOrders:[order]};
  const applied = [], legacy = [];
  w.DB = {readForView:()=>data};
  w.SpaceContext = {salesSpaces:()=>[{id:"test-space",name:"Espaço fictício"}]};
  w.Visitas = {canReadOrder:()=>true};
  w.OnlineOrderModel = {isV2:()=>true,labels:{recebido:"Recebido",entregue:"Entregue",cancelado:"Cancelado"}};
  w.OnlineOrderFinalization = {create:()=>()=>legacy.push("money")};
  w.SyncFirebase = {
    applyOnlineOrderResult(updated) { applied.push(updated); data = {catalogOrders:[updated]}; },
    async refreshOnlineOrderStock() {},
  };
  w.eval(source("online-orders-ui.js"));
  element("#app").innerHTML = w.OnlineOrdersUI.render();
  w.OnlineOrdersUI.bind();
  // A tela abre em "A atender"; pedidos encerrados ficam em "Todos".
  if (!element("[data-order]")) element('[data-orders-filter="all"]').click();
  element("[data-order]").click();
  return {...f,order,applied,legacy};
}

test("a confirmação de pedido em pontos usa apenas o callable de resgate", async t => {
  const f = orderFixture(t);
  f.callable((_, data) => ({order: {...f.order, revision:2, orderStatus:"entregue"}}));
  assert.match(f.element("[data-points-order-detail]").textContent, /123 pontos/);
  assert.doesNotMatch(f.element("[data-points-order-detail]").textContent, /R$|Recebimento|Fiado/);
  assert.equal(f.element("[data-finalize-order]"),null);
  f.element('[data-points-action="confirm"]').click();
  await nextTask();
  assert.deepEqual(f.calls, [{name:"manageOnlinePointsOrder",data:{
    id:"test-order",revision:1,action:"confirm",businessId:"test-company",workspaceGeneration:3,
  }}]);
  assert.equal(f.applied[0].orderStatus,"entregue");
  assert.equal(f.legacy.length,0);
  assert.match(f.element("#orders-feedback").textContent,/Resgate confirmado/);
});

test("o cancelamento exige confirmação e não aplica uma resposta de geração anterior", async t => {
  const f = orderFixture(t);
  let finish;
  f.callable(() => new Promise(resolve => { finish = resolve; }));
  const button = f.element('[data-points-action="cancel"]');
  button.click();
  assert.equal(f.calls.length,0);
  button.click();
  f.replaceScope();
  finish({order:{...f.order,revision:2,orderStatus:"cancelado"}});
  await nextTask();
  assert.equal(f.calls.length,1);
  assert.equal(f.applied.length,0);
  assert.match(f.element("[data-points-order-feedback]").textContent,/sessão da empresa mudou/);
});

function bulkFixture(t) {
  const f = fixture(t), {w,element} = f;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const rows = [
    {productId:"test-simple",name:"Café fictício",category:"Bebidas",price:2.99},
    {productId:"test-variable",variantId:"test-large",name:"Kit fictício",variant:"Grande",category:"Kits",price:9.99},
  ];
  let saves = 0;
  return {
    ...f,
    start() {
      w.OnlineLoyaltyAdmin.openBulkOffers({root:element("#app"),spaceId:"test-space",spaceName:"Espaço fictício",
        offers:rows,current:()=>true,onSaved:()=>saves++});
    },
    input(selector,value,event="input") { const field=element(selector);field.value=value;field.dispatchEvent(new w.Event(event,{bubbles:true})); },
    button(action) { return element(`[data-points-bulk="${action}"]`); },
    saves:()=>saves,
  };
}

test("a tabela retém seleção ao filtrar, sugere pontos e salva o lote revisado", async t => {
  const f = bulkFixture(t);
  f.callable((_,data)=>({items:data.items.map(item=>({
    ...item,variantId:item.variantId??null,editable:true,
    revision:data.action==="setOffers"?"test-saved":item.productId==="test-simple"?"test-tombstone":null,
    offer:data.action==="setOffers"&&item.unitPoints!==null?{unitPoints:item.unitPoints,revision:"test-saved"}:null,
  }))}));
  f.start();
  await nextTask();
  f.element("[data-points-pick='0']").click();
  f.input("[data-points-category]","Kits","change");
  f.element("[data-points-pick='1']").click();
  f.input("[data-points-multiplier]","2,5");
  f.button("suggest").click();
  f.button("review").click();
  assert.match(f.element("[data-points-review]").textContent,/Café fictício.*8 pontos.*Kit fictício · Grande.*25 pontos/s);
  assert.equal(f.calls.some(call=>call.data.action==="setOffers"),false);
  f.button("save").click();
  await nextTask();
  assert.equal(f.saves(),1);
  assert.deepEqual(f.calls.at(-1),{name:"manageOnlineLoyaltyConfig",data:{
    action:"setOffers",businessId:"test-company",workspaceGeneration:3,spaceId:"test-space",items:[
      {productId:"test-simple",variantId:null,unitPoints:8,expectedRevision:"test-tombstone"},
      {productId:"test-variable",variantId:"test-large",unitPoints:25,expectedRevision:null},
    ],
  }});
});

test("a remoção com resposta perdida pede consulta e não repete a gravação", async t => {
  const f = bulkFixture(t);
  let removed = false;
  f.callable((_,data)=>{
    if(data.action==="setOffers"){removed=true;throw Error("Sem resposta do servidor.");}
    return {items:data.items.map(item=>({
      ...item,variantId:item.variantId??null,editable:true,revision:removed?"test-removed":"test-existing",
      offer:removed?null:{unitPoints:100,revision:"test-existing"},
    }))};
  });
  f.start();
  await nextTask();
  f.input("[data-points-price='0']","");
  f.button("review").click();
  f.button("save").click();
  await nextTask();
  assert.equal(f.saves(),0);
  assert.equal(f.button("save").disabled,true);
  f.button("retry").click();
  await nextTask();
  assert.equal(f.saves(),1);
  const writes=f.calls.filter(call=>call.data.action==="setOffers");
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].data.items,[{productId:"test-simple",variantId:null,unitPoints:null,expectedRevision:"test-existing"}]);
});

test("a liberação da reserva mantém o resgate aberto e a nova ação usa a revisão devolvida", async t => {
  const f = orderFixture(t);
  const released = {...f.order, revision:2, orderStatus:"recebido", reservationStatus:"released", expiryEligibility:"expired"};
  f.callable((_, data) => data.revision===1 ? {order:released,reservationExpired:true} : {
    order:{...released, revision:3, orderStatus:"entregue", reservationStatus:"consumed"},
  });
  f.element('[data-points-action="confirm"]').click();
  await nextTask();
  assert.equal(f.applied[0].orderStatus,"recebido");
  assert.match(f.element("[data-points-order-feedback]").textContent,/Revise o pedido/);
  assert.match(f.element("[data-points-order-detail]").textContent,/Estoque, pontos e preço serão conferidos novamente/);
  assert.doesNotMatch(f.element("#orders-feedback").textContent,/Resgate confirmado/);
  f.element('[data-points-action="confirm"]').click();
  await nextTask();
  assert.deepEqual(f.calls.map(call=>call.data.revision),[1,2]);
  assert.equal(f.applied[1].orderStatus,"entregue");
  f.element('[data-orders-filter="points"]').click();
  assert.match(f.element(".online-v2-grid").textContent,/Resgate em pontos/);
});

test("o estorno apresenta prévia, exige declaração integral e espera confirmação do servidor", async t => {
  const f=orderFixture(t,{orderStatus:"entregue",refundEligibility:"full_return"});
  const refundButton=f.element('[data-points-action="refundPreview"]');
  refundButton.click();
  assert.equal(f.calls.length,0);
  assert.match(f.element('[data-points-order-feedback]').textContent,/todos os itens/);
  f.element('[data-refund-reusable]').checked=true;
  f.element('[data-refund-reason]').value='Devolução fictícia';
  f.callable((_, data) => data.action==='refundPreview'
    ? {order:f.order,previewVersion:'a'.repeat(64),pointsTotal:123,itemCount:1}
    : {order:{...f.order,orderStatus:'cancelado',refundStatus:'completed',revision:2}});
  refundButton.click();
  await nextTask();
  assert.match(f.element('[data-points-order-feedback]').textContent,/123 pontos serão devolvidos/);
  assert.equal(f.applied.length,0);
  f.element('[data-points-action="refund"]').click();
  await nextTask();
  assert.equal(f.calls[1].data.previewVersion,'a'.repeat(64));
  assert.equal(f.applied[0].refundStatus,'completed');
  assert.equal(f.legacy.length,0);
  assert.match(f.element("#orders-feedback").textContent,/Estorno integral confirmado/);
});
