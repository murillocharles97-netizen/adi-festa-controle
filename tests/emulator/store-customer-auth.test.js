'use strict';
// Acesso do cliente à loja (telefone + senha) contra o Firestore do emulador e as Regras. Dados 100% fictícios.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
if (!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw Error('Only local emulator allowed');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing'), sdk = require('firebase/firestore');
const req = require('node:module').createRequire(require('node:path').resolve('functions/package.json'));
const { initializeApp, deleteApp } = req('firebase-admin/app'), { getFirestore } = req('firebase-admin/firestore');
const { storeCustomerAuth, passwordProblem, POLICY } = require('../../functions/src/services/store-customer-auth');

const projectId = 'adi-festa-variations-test', sfx = Date.now().toString(36);
const A = `loja-a-${sfx}`, Bz = `loja-b-${sfx}`, owner = `dono-${sfx}`;
let clock = Date.parse('2026-12-06T12:00:00Z');
let app, db, auth, env;
const MIN = 60e3, HOUR = 60 * MIN;
const reject = (p, code) => assert.rejects(p, e => e.code === code);

test.before(async () => {
  env = await initializeTestEnvironment({ projectId, firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') } });
  app = initializeApp({ projectId }, 'auth-' + sfx); db = getFirestore(app);
  auth = storeCustomerAuth(db, { now: () => clock });
  for (const b of [A, Bz]) await db.doc(`businesses/${b}`).set({ ownerId: owner, active: true, workspaceGeneration: 0, subscription: { planId: 'internal', status: 'active' }, legacyAccessDisabled: true });
  await db.doc(`users/${owner}`).set({ active: true, businessId: A, role: 'owner' });
  await db.doc(`businesses/${A}/members/${owner}`).set({ status: 'active', role: 'owner', spaceAccess: 'all' });
  const clients = { ana: '5511987654821', bruno: '5511987654821', carla: '5521998761234', davi: '5531991112233' };
  for (const [id, phone] of Object.entries(clients)) await db.doc(`businesses/${A}/clients/${id}`).set({ nome: id, normalizedPhone: phone, telefone: phone.slice(2) });
  await db.doc(`businesses/${Bz}/clients/ana`).set({ nome: 'ana', normalizedPhone: '5511987654821' });
});
test.after(async () => { await env?.cleanup(); if (app) await deleteApp(app); });

test('regra de senha: tamanho, repetição, telefone e sequências', () => {
  assert.match(passwordProblem('curta'), /8 caracteres/);
  assert.match(passwordProblem('aaaaaaaaa'), /repetir/);
  assert.match(passwordProblem('987654821', '5511987654821'), /telefone/);
  assert.match(passwordProblem('12345678a'), /sequências/);
  assert.equal(passwordProblem('lume-2026'), '');
});

test('primeiro acesso: link do lojista vale uma vez, por 24 h, e o mais novo cancela o anterior', async () => {
  const first = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'carla', actorUid: owner });
  assert.equal(first.purpose, 'activate'); assert.equal(first.maskedPhone, '(21) 9••••-1234');
  const second = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'carla', actorUid: owner });
  await reject(auth.redeemLink({ businessId: A, token: first.token, password: 'carla-2026' }), 'failed-precondition');
  const done = await auth.redeemLink({ businessId: A, token: second.token, password: 'carla-2026', device: 'celular' });
  assert.equal(done.clientId, 'carla');
  assert.equal((await auth.session({ businessId: A, sessionToken: done.sessionToken })).clientId, 'carla');
  await reject(auth.redeemLink({ businessId: A, token: second.token, password: 'outra-senha-1' }), 'failed-precondition');
  const late = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'davi' });
  clock += 25 * HOUR;
  await reject(auth.redeemLink({ businessId: A, token: late.token, password: 'davi-senha-1' }), 'failed-precondition');
});

test('entrar: resposta igual para telefone sem conta e senha errada; sessão de até 90 dias', async () => {
  await reject(auth.login({ businessId: A, phone: '(21) 99876-1234', password: 'errada-123', device: 'pc', ip: '10.0.0.1' }), 'unauthenticated');
  await reject(auth.login({ businessId: A, phone: '(21) 90000-0000', password: 'errada-123', device: 'pc', ip: '10.0.0.1' }), 'unauthenticated');
  const ok = await auth.login({ businessId: A, phone: '(21) 99876-1234', password: 'carla-2026', device: 'pc', ip: '10.0.0.1' });
  assert.equal(Date.parse(ok.expiresAt) - clock, POLICY.sessionTtl);
  clock += 91 * 24 * HOUR;
  await reject(auth.session({ businessId: A, sessionToken: ok.sessionToken }), 'unauthenticated');
});

test('tentativas: trava só o aparelho que errou; um terceiro não tranca o cliente para fora', async () => {
  for (let i = 0; i < POLICY.deviceFails; i++) await reject(auth.login({ businessId: A, phone: '21998761234', password: 'chute-' + i, device: 'invasor', ip: '10.9.9.9' }), 'unauthenticated');
  await reject(auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'invasor', ip: '10.9.9.9' }), 'resource-exhausted');
  const home = await auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'celular', ip: '10.0.0.2' });
  assert.equal(home.clientId, 'carla');
  // Ataque espalhado em muitos aparelhos: aparelhos novos ficam lentos, o aparelho conhecido da cliente entra.
  let slowed = 0;
  for (let i = 0; i < POLICY.accountFails; i++) {
    try { await auth.login({ businessId: A, phone: '21998761234', password: 'chute', device: 'bot-' + i, ip: '172.16.0.' + i }); assert.fail('entrou'); }
    catch (e) { if (e.code === 'resource-exhausted') slowed++; else assert.equal(e.code, 'unauthenticated'); }
  }
  assert.ok(slowed > 0, 'depois de 20 erros, aparelhos novos entram em modo lento');
  await reject(auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'novo', ip: '10.0.0.3' }), 'resource-exhausted');
  assert.equal((await auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'celular', ip: '10.0.0.2' })).clientId, 'carla');
  clock += 2 * MIN;
  assert.equal((await auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'novo', ip: '10.0.0.3' })).clientId, 'carla');
  clock += 16 * MIN;
  assert.equal((await auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'invasor', ip: '10.9.9.9' })).clientId, 'carla', 'o bloqueio do aparelho passa sozinho');
});

test('nova senha pelo link: derruba links antigos e todas as sessões só depois da troca efetiva', async () => {
  const before = await auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'celular', ip: '10.0.0.2' });
  await auth.requestReset({ businessId: A, phone: '21998761234', ip: '10.0.0.2' });
  const reqDoc = (await db.collection(`businesses/${A}/storeCustomerResetRequests`).get()).docs.map(d => d.data());
  assert.deepEqual(reqDoc.map(r => [r.clientId, r.maskedPhone]), [['carla', '(21) 9••••-1234']]);
  const oldLink = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'carla', actorUid: owner });
  const link = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'carla', actorUid: owner });
  assert.equal(link.purpose, 'reset');
  assert.equal((await db.collection(`businesses/${A}/storeCustomerResetRequests`).get()).size, 0, 'o pedido atendido sai do painel');
  assert.equal((await auth.session({ businessId: A, sessionToken: before.sessionToken })).clientId, 'carla', 'antes da troca, a senha e a sessão antigas continuam valendo');
  const after = await auth.redeemLink({ businessId: A, token: link.token, password: 'carla-nova-9' });
  await reject(auth.session({ businessId: A, sessionToken: before.sessionToken }), 'unauthenticated');
  await reject(auth.redeemLink({ businessId: A, token: oldLink.token, password: 'outra-nova-9' }), 'failed-precondition');
  await reject(auth.login({ businessId: A, phone: '21998761234', password: 'carla-2026', device: 'celular', ip: '10.0.0.2' }), 'unauthenticated');
  assert.equal((await auth.session({ businessId: A, sessionToken: after.sessionToken })).clientId, 'carla');
});

test('trocar a senha e sair de todos: as outras sessões caem, a atual recebe uma nova', async () => {
  clock += 2 * HOUR; // passa a janela de tentativas do teste anterior
  const pc = await auth.login({ businessId: A, phone: '21998761234', password: 'carla-nova-9', device: 'pc', ip: '10.0.0.1' });
  const cel = await auth.login({ businessId: A, phone: '21998761234', password: 'carla-nova-9', device: 'celular', ip: '10.0.0.2' });
  await reject(auth.changePassword({ businessId: A, sessionToken: cel.sessionToken, current: 'errada-000', next: 'carla-troca-1' }), 'permission-denied');
  const changed = await auth.changePassword({ businessId: A, sessionToken: cel.sessionToken, current: 'carla-nova-9', next: 'carla-troca-1', device: 'celular', ip: '10.0.0.2' });
  await reject(auth.session({ businessId: A, sessionToken: pc.sessionToken }), 'unauthenticated');
  await reject(auth.session({ businessId: A, sessionToken: cel.sessionToken }), 'unauthenticated');
  assert.equal((await auth.session({ businessId: A, sessionToken: changed.sessionToken })).clientId, 'carla');
  await auth.logoutAll({ businessId: A, clientId: 'carla' });
  await reject(auth.session({ businessId: A, sessionToken: changed.sessionToken }), 'unauthenticated');
});

test('telefone repetido, telefone trocado e isolamento entre empresas', async () => {
  const ana = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'ana' });
  await auth.redeemLink({ businessId: A, token: ana.token, password: 'ana-senha-7' });
  await reject(auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'bruno' }), 'already-exists');
  const s = await auth.login({ businessId: A, phone: '11987654821', password: 'ana-senha-7', device: 'x', ip: '10.1.1.1' });
  await reject(auth.session({ businessId: Bz, sessionToken: s.sessionToken }), 'unauthenticated');
  await reject(auth.login({ businessId: Bz, phone: '11987654821', password: 'ana-senha-7', device: 'x', ip: '10.1.1.1' }), 'unauthenticated');
  await db.doc(`businesses/${A}/clients/ana`).update({ normalizedPhone: '5511912340000' });
  await reject(auth.login({ businessId: A, phone: '11987654821', password: 'ana-senha-7', device: 'x', ip: '10.1.1.1' }), 'unauthenticated');
  const relink = await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'ana' });
  await auth.redeemLink({ businessId: A, token: relink.token, password: 'ana-senha-8' });
  assert.equal((await auth.login({ businessId: A, phone: '11912340000', password: 'ana-senha-8', device: 'x', ip: '10.1.1.1' })).clientId, 'ana');
  assert.equal((await auth.issueLink({ businessId: A, workspaceGeneration: 0, clientId: 'bruno' })).purpose, 'activate', 'o telefone antigo ficou livre para o Bruno');
});

test('esqueci a senha: mesma resposta para qualquer telefone, com limite por rede', async () => {
  for (const phone of ['21998761234', '11900001111', 'abc']) assert.deepEqual(await auth.requestReset({ businessId: A, phone, ip: '10.7.7.7' }), { ok: true });
  for (let i = 0; i < 10; i++) await auth.requestReset({ businessId: A, phone: '1190000' + String(i).padStart(4, '0'), ip: '10.8.8.8' });
  const unknown = (await db.collection(`businesses/${A}/storeCustomerResetRequests`).where('clientId', '==', null).get()).size;
  assert.equal(unknown, POLICY.resetPerIp + 1, 'só os 5 primeiros pedidos de uma mesma rede entram no painel');
});

test('Regras: nem visitante nem dono leem ou gravam senhas, links e sessões pelo app', async () => {
  const anon = env.unauthenticatedContext().firestore(), own = env.authenticatedContext(owner).firestore();
  for (const c of ['storeCustomerAccounts', 'storeCustomerSessions', 'storeCustomerLinks', 'storeCustomerPhones', 'storeCustomerThrottle', 'storeCustomerResetRequests']) {
    const any = (await db.collection(`businesses/${A}/${c}`).limit(1).get()).docs[0]?.id || 'x';
    for (const who of [anon, own]) {
      await assertFails(sdk.getDoc(sdk.doc(who, 'businesses', A, c, any)));
      await assertFails(sdk.getDocs(sdk.collection(who, 'businesses', A, c)));
      await assertFails(sdk.setDoc(sdk.doc(who, 'businesses', A, c, 'forjado'), { clientId: 'ana' }));
    }
  }
});
