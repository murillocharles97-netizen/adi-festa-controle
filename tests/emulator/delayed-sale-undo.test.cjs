'use strict';
// Incidente "Desfazer venda" (V242.18.2), reproduzido no Emulator com dados fictícios.
// Sequência real:
// - a pessoa desfez a venda Fiado dentro dos 5 minutos;
// - a internet instável atrasou a entrega da operação;
// - quando a operação chegou, o servidor mediu o prazo pela hora de chegada e recusou o atalho;
// - o aparelho ficou com o saldo anterior e a nuvem com a venda.
// Aqui o prazo vale pela hora do desfazimento gravada na operação (deletedAt). O restante do
// atalho continua igual: última venda do Espaço, sem recebimento, conta por Espaço na mesma
// transação.
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw Error('Loopback Emulator required');
const {initializeApp, deleteApp} = require('firebase-admin/app'), {getFirestore} = require('firebase-admin/firestore');
const {operationalCommitService} = require('../../functions/src/services/operational-commit-service');
const sales = require('../helpers/fiado-cancellation-harness.cjs');

let app, db, seq = 0;
test.before(() => { app = initializeApp({projectId: 'demo-veconi-delayed-undo'}, 'delayed-undo'); db = getFirestore(app); });
test.after(async () => { await db.terminate(); await deleteApp(app); });
const plain = x => JSON.parse(JSON.stringify(x, (k, v) => v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v));
const MIN = 60 * 1000;

async function setup() {
  const bid = 'undo-' + crypto.randomUUID(), owner = 'owner-' + (++seq), seller = 'seller-' + seq, root = db.doc('businesses/' + bid), A = 'space-a-' + bid;
  await root.set({businessId: bid, ownerId: owner, active: true, workspaceGeneration: 0, legacyAccessDisabled: true, subscription: {planId: 'internal', status: 'active'}});
  for (const [uid, role] of [[owner, 'owner'], [seller, 'manager']]) {
    await db.doc('users/' + uid).set({uid, businessId: bid, active: true, role});
    await root.collection('members').doc(uid).set({uid, role, status: 'active', spaceAccess: 'all', permissionsVersion: 2,
      permissions: {'customers.view': true, 'customers.receiveDebt': true, 'sales.create': true, 'sales.cancel': true}});
  }
  await db.doc('financialSpaces/' + A).set({id: A, businessId: bid, linkedBusinessId: bid, active: true, type: 'business', ownerUid: owner, capabilities: {sales: true, finance: true, inventory: true}});
  await root.collection('clients').doc('c-qa').set({id: 'c-qa', businessId: bid, nome: 'Pessoa QA', saldo: 0, financialVersion: 0, workspaceGeneration: 0, active: true, ativo: true, spaceId: A, customerSpaceIds: [A]});
  const svc = operationalCommitService(db), shops = {};
  for (const uid of [owner, seller]) {
    const h = sales.harness({businessId: bid, spaceId: A, uid}), product = h.data().produtos[0];
    Object.assign(product, {id: 'qa-product', estoqueAtual: 90, estoque: 90, totalStock: 90});
    if (uid === owner) await root.collection('products').doc(product.id).set(sales.bridge(product));
    shops[uid] = h;
  }
  const read = async (col, id) => (await root.collection(col).doc(id).get()).data();
  const docs = async (col, field, value) => (await root.collection(col).where(field, '==', value).get()).docs.map(d => ({...d.data(), id: d.id}));
  // The device clock of each harness can be moved back in time; the server always uses its own clock.
  const clock = (h, offsetMs) => {
    const Real = Date, Shifted = class extends Real {
      constructor(...args) { if (args.length) super(...args); else super(Real.now() + offsetMs); }
      static now() { return Real.now() + offsetMs; }
    };
    h.c.Date = Shifted; h.c.now = () => new Shifted().toISOString();
  };
  const load = async uid => {
    const h = shops[uid];
    h.data().clientes = [await read('clients', 'c-qa')];
    h.data().vendas = (await docs('sales', 'clienteId', 'c-qa')).map(plain).sort((a, b) => String(a.data).localeCompare(String(b.data)));
    h.data().alocacoesPagamento = [];
    h.data().produtos = [{...(await read('products', 'qa-product')), id: 'qa-product'}];
    return h;
  };
  const commit = (uid, packet) => svc.commit({auth: {uid}, data: {businessId: bid, clientRelease: 238,
    item: {...packet, workspaceGeneration: 0, payload: {...packet.payload, fiadoHistoryVersion: 1}}}});
  // Sells (Fiado, R$ 12) with the device clock `offset` ms away and commits at once.
  const sell = async (uid, offset = 0, reais = 12, status = 'fiado') => {
    const h = await load(uid);clock(h, offset);
    try {
      const before = sales.bridge(h.data());
      const sale = h.c.Vendas.registrar({id: crypto.randomUUID(), operationId: crypto.randomUUID(), businessId: bid, spaceId: A, clienteId: 'c-qa', status, formaPagamento: status === 'fiado' ? 'fiado' : 'dinheiro',
        itens: [{produtoId: 'qa-product', quantidade: 1, precoOriginal: reais, precoFinalUnitario: reais}]});
      await commit(uid, {operationId: sale.operationId, businessId: bid, userId: uid, payloadVersion: 4, payload: {eventKind: 'sale', writes: sales.bridge(h.c.diffWrites(before, h.data()))}});
      return sale;
    } finally { clock(h, 0); }
  };
  // Undoes the latest sale on the device at `offset` ms and returns the packet without sending it.
  const undoPacket = async (uid, offset = 0) => {
    const h = await load(uid);clock(h, offset);
    try { return h.undo(h.data().vendas.at(-1).id).packet; } finally { clock(h, 0); }
  };
  return {bid, owner, seller, A, read, docs, sell, undoPacket, commit};
}

test('desfazer feito em 1 minuto e entregue 20 minutos depois da venda: saldo e conta voltam, uma única vez', async () => {
  const c = await setup();
  await c.sell(c.owner, -30 * MIN);                       // saldo anterior: R$ 12,00
  const wrong = await c.sell(c.owner, -20 * MIN);          // venda errada: R$ 24,00
  const packet = await c.undoPacket(c.owner, -19 * MIN);   // desfeita 1 minuto depois, ainda sem internet
  assert.equal((await c.read('clients', 'c-qa')).saldo, -24);
  const result = await c.commit(c.owner, packet);           // chega 19 minutos depois
  assert.equal(result.replayed, false);
  const client = await c.read('clients', 'c-qa'), sale = await c.read('sales', wrong.id), account = await c.read('customerAccounts', 'c-qa');
  assert.equal(client.saldo, -12, 'nuvem volta para R$ 12,00');
  assert.equal(sale.active, false); assert.equal(sale.status, 'cancelado'); assert.equal(sale.cancelOperationId, packet.operationId);
  assert.equal(account?.clientFinancialVersion, client.financialVersion, 'conta por Espaço em dia com o cliente');
  assert.equal(account.debtCents, 1200, 'conta por Espaço com R$ 12,00');
  assert.equal(account.spaces[c.A], 1200);
  const marker = await c.read('processedOperations', packet.operationId);
  assert.equal(marker.delayedUndo?.version, 1, 'entrega atrasada registrada no recibo');
  assert.equal((await c.read('balanceEvents', 'credit_sale_reversal:' + wrong.id))?.operationId, packet.operationId);
  assert.equal((await c.read('products', 'qa-product')).estoqueAtual, 89, 'estoque devolvido uma vez');
  // A repetição da mesma operação devolve o recibo e não estorna de novo.
  assert.equal((await c.commit(c.owner, structuredClone(packet))).replayed, true);
  assert.equal((await c.read('clients', 'c-qa')).saldo, -12);
  assert.equal((await c.read('products', 'qa-product')).estoqueAtual, 89);
});

test('desfazer imediato continua igual ao comportamento anterior', async () => {
  const c = await setup();
  await c.sell(c.owner);
  const packet = await c.undoPacket(c.owner);
  await c.commit(c.owner, packet);
  assert.equal((await c.read('clients', 'c-qa')).saldo, 0);
  assert.equal((await c.read('processedOperations', packet.operationId)).delayedUndo, undefined);
});

// deletedAt is rewritten after the local 5-minute check, as a forged or late envelope would carry it.
const setDeletedAt = (packet, iso) => { packet.payload.writes.find(w => w.entityType === 'sales').data.deletedAt = iso; };
for (const [name, sellAt, undoAt, uid, forge] of [
  ['desfeita 6 minutos depois da venda', -30 * MIN, -29 * MIN, 'owner', (p, sale) => setDeletedAt(p, new Date(Date.parse(sale.data) + 6 * MIN).toISOString())],
  ['horário do desfazimento no futuro', -30 * MIN, -29 * MIN, 'owner', p => setDeletedAt(p, new Date(Date.now() + 5 * MIN).toISOString())],
  ['horário do desfazimento anterior à venda', -30 * MIN, -29 * MIN, 'owner', (p, sale) => setDeletedAt(p, new Date(Date.parse(sale.data) - 2 * MIN).toISOString())],
  ['entregue mais de 7 dias depois', -8 * 24 * 60 * MIN, -8 * 24 * 60 * MIN + MIN, 'owner', () => {}],
  ['outra pessoa desfaz a venda atrasada', -30 * MIN, -29 * MIN, 'seller', () => {}],
]) test(`continua exigindo o cancelamento canônico: ${name}`, async () => {
  const c = await setup();
  const sale = await c.sell(c.owner, sellAt);
  const packet = await c.undoPacket(c[uid], undoAt);forge(packet, sale);
  await assert.rejects(c.commit(c[uid], packet), error => error.code === 'failed-precondition' && /cancelamento canônico/.test(error.message));
  assert.equal((await c.read('clients', 'c-qa')).saldo, -12, 'nada muda');
  const kept = await c.read('sales', sale.id);
  assert.notEqual(kept.active, false); assert.notEqual(kept.status, 'cancelado');
  assert.equal(await c.read('processedOperations', packet.operationId), undefined);
});

test('venda feita depois do desfazimento e enviada antes dele não impede a entrega atrasada', async () => {
  const c = await setup();
  const wrong = await c.sell(c.owner, -30 * MIN);
  const packet = await c.undoPacket(c.owner, -29 * MIN);
  await c.sell(c.owner, -10 * MIN, 9, 'pago');            // vendida depois do desfazimento, chegou antes dele
  await c.commit(c.owner, packet);
  assert.equal((await c.read('clients', 'c-qa')).saldo, 0);
  assert.equal((await c.read('sales', wrong.id)).status, 'cancelado');
  assert.equal((await c.read('processedOperations', packet.operationId)).delayedUndo?.version, 1);
});

test('venda registrada entre a venda e o desfazimento continua exigindo o cancelamento canônico', async () => {
  const c = await setup();
  const wrong = await c.sell(c.owner, -30 * MIN);
  const packet = await c.undoPacket(c.owner, -28 * MIN);
  await c.sell(c.owner, -29 * MIN, 9, 'pago');            // outra venda, anterior ao desfazimento
  await assert.rejects(c.commit(c.owner, packet), error => error.code === 'failed-precondition' && /última venda/.test(error.message));
  assert.equal((await c.read('clients', 'c-qa')).saldo, -12);
  assert.notEqual((await c.read('sales', wrong.id)).status, 'cancelado');
  assert.equal(await c.read('processedOperations', packet.operationId), undefined);
});
