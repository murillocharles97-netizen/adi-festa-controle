'use strict';
// Etapa 0 do portal antigo: nenhuma leitura sem login dos perfis, progresso, sessões e resgates
// gravados dentro de catálogos antigos. Confere também que lojas atuais, links, slugs e pedidos
// continuam iguais. Dados 100% fictícios. RULES_FILE=<arquivo> roda as mesmas checagens contra
// outra versão das regras (ex.: a da main) para mostrar o antes e o depois.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
if (!/^(localhost|127\.0\.0\.1):/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw Error('Only local emulator allowed');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const sdk = require('firebase/firestore');

const suffix = Date.now().toString(36), projectId = 'adi-festa-variations-test';
const bid = `portal-antigo-${suffix}`, other = `outra-${suffix}`, owner = `dono-${suffix}`, stranger = `estranho-${suffix}`;
const legacy = `legacy-${suffix}`, modern = `modern-${suffix}`, retired = `retired-${suffix}`, space = `space-${suffix}`;
let env;

test.before(async () => {
  env = await initializeTestEnvironment({ projectId, firestore: { rules: fs.readFileSync(process.env.RULES_FILE || 'firestore.rules', 'utf8') } });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore(), set = (path, data) => sdk.setDoc(sdk.doc(db, path), data);
    for (const [business, who] of [[bid, owner], [other, stranger]]) {
      await set(`businesses/${business}`, { ownerId: who, active: true, workspaceGeneration: 0, subscription: { planId: 'internal', status: 'active' }, legacyAccessDisabled: true });
      await set(`users/${who}`, { active: true, businessId: business, role: 'owner' });
      await set(`businesses/${business}/members/${who}`, { status: 'active', role: 'owner', spaceAccess: 'all', allowedSpaceIds: [], permissions: { 'sales.viewAll': true } });
    }
    // Catálogo antigo (versão 4), ativo e sem vínculo de loja: o caso dos 5 encontrados em produção.
    await set(`publicCatalogs/${legacy}`, { businessId: bid, schemaVersion: 4, catalogType: 'universal', active: true, visitId: 'visita-1', publicName: 'Doceria Exemplo' });
    await set(`publicCatalogs/${legacy}/portalProfiles/perfil-1`, { businessId: bid, active: true, displayName: 'Cliente', maskedPhone: '(11) 9••••-0000', campaigns: [], orders: [] });
    await set(`publicCatalogs/${legacy}/campaignProgress/hash-1`, { businessId: bid, points: 10 });
    await set(`publicCatalogs/${legacy}/portalSessions/sessao-1`, { active: true, clientRefToken: 'perfil-1' });
    await set(`publicCatalogs/${legacy}/redemptionRequests/resgate-1`, { id: 'resgate-1', status: 'solicitado', businessId: bid });
    // Loja atual (versão 6), vinculada a um espaço, com um pedido.
    await set(`publicCatalogs/${modern}`, { businessId: bid, schemaVersion: 6, catalogType: 'space_store', spaceId: space, active: true });
    await set(`catalogStoreBindings/${modern}`, { businessId: bid, spaceId: space });
    await set(`publicCatalogs/${modern}/orders/pedido-1`, { businessId: bid, spaceId: space, status: 'novo' });
    await set(`publicCatalogSlugs/doceria-exemplo-${suffix}`, { businessId: bid, storeId: modern });
    await set(`publicCatalogs/${retired}`, { businessId: bid, schemaVersion: 5, legacyStoreRetired: true, active: false });
  });
});
test.after(async () => { await env?.cleanup(); });

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid) => env.authenticatedContext(uid).firestore();
const ref = (db, ...path) => sdk.doc(db, ...path);

test('sem login, nenhum dado do portal antigo abre mais pelo código do link', async () => {
  for (const [sub, id] of [['portalProfiles', 'perfil-1'], ['campaignProgress', 'hash-1'], ['portalSessions', 'sessao-1'], ['redemptionRequests', 'resgate-1']])
    await assertFails(sdk.getDoc(ref(anon(), 'publicCatalogs', legacy, sub, id)));
});

test('sem login, não dá para criar pedido de resgate no portal antigo, nem com sessão ativa', async () => {
  await assertFails(sdk.setDoc(ref(anon(), 'publicCatalogs', legacy, 'redemptionRequests', 'resgate-2'), {
    id: 'resgate-2', status: 'solicitado', businessId: bid, visitId: 'visita-1', clientRefToken: 'perfil-1', portalSessionHash: 'sessao-1' }));
});

test('a equipe da empresa ainda consulta os dados antigos; outra empresa não', async () => {
  await assertSucceeds(sdk.getDoc(ref(user(owner), 'publicCatalogs', legacy, 'portalProfiles', 'perfil-1')));
  await assertSucceeds(sdk.getDoc(ref(user(owner), 'publicCatalogs', legacy, 'redemptionRequests', 'resgate-1')));
  await assertFails(sdk.getDoc(ref(user(stranger), 'publicCatalogs', legacy, 'portalProfiles', 'perfil-1')));
});

test('lojas atuais, links antigos e slugs continuam como estão', async () => {
  await assertSucceeds(sdk.getDoc(ref(anon(), 'publicCatalogs', modern)));
  await assertSucceeds(sdk.getDoc(ref(anon(), 'publicCatalogs', legacy)), 'o link antigo ainda abre e a página mostra "loja antiga desativada"');
  await assertSucceeds(sdk.getDoc(ref(anon(), 'publicCatalogSlugs', `doceria-exemplo-${suffix}`)));
  await assertFails(sdk.getDoc(ref(anon(), 'publicCatalogs', retired)));
  await assertFails(sdk.getDocs(sdk.collection(anon(), 'publicCatalogs')));
});

test('pedidos existentes continuam iguais: só a equipe lê e só a Function grava', async () => {
  await assertSucceeds(sdk.getDoc(ref(user(owner), 'publicCatalogs', modern, 'orders', 'pedido-1')));
  await assertFails(sdk.getDoc(ref(anon(), 'publicCatalogs', modern, 'orders', 'pedido-1')));
  await assertFails(sdk.getDoc(ref(user(stranger), 'publicCatalogs', modern, 'orders', 'pedido-1')));
  await assertFails(sdk.setDoc(ref(anon(), 'publicCatalogs', modern, 'orders', 'pedido-2'), { spaceId: space }));
  assert.ok(true);
});
