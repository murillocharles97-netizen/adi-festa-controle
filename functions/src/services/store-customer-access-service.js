'use strict';
// Functions do acesso do consumidor à Loja Online (telefone + senha) e do painel do lojista.
// Só funcionam em empresas liberadas no painel master (consumerAccess). Nunca devolvem o id interno do cliente à loja.
const { HttpsError } = require('firebase-functions/v2/https');
const { storeCustomerAuth, StoreAuthError } = require('./store-customer-auth');
const { readStorePilot } = require('./store-pilot-grants');
const { validId } = require('./workspace-reset-policy');

const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;
const deviceId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : '';
const ipOf = request => String(request.rawRequest?.headers?.['x-forwarded-for'] || request.rawRequest?.ip || '').split(',')[0].trim().slice(0, 64);
const firstName = client => String(client?.nome || client?.name || '').trim().split(/\s+/)[0]?.slice(0, 40) || '';

function storeCustomerAccessService(db, { now = () => Date.now(), pepper = process.env.STORE_AUTH_PEPPER || '' } = {}) {
  const auth = storeCustomerAuth(db, { now, pepper });
  const wrap = async work => {
    try { return await work(); } catch (error) {
      if (error instanceof StoreAuthError) throw new HttpsError(error.code, error.message, error.retryAfter ? { retryAfter: error.retryAfter } : undefined);
      throw error;
    }
  };

  // A loja só conhece o código do catálogo: a empresa vem da publicação vinculada, e a liberação é conferida ao vivo.
  async function storeContext(token) {
    if (!TOKEN.test(token || '')) throw new HttpsError('invalid-argument', 'Loja inválida.');
    const [catalog, binding] = await Promise.all([db.doc(`publicCatalogs/${token}`).get(), db.doc(`catalogStoreBindings/${token}`).get()]);
    const c = catalog.data(), b = binding.data();
    if (!c || c.schemaVersion !== 6 || c.catalogType !== 'space_store' || c.active !== true || c.legacyStoreRetired ||
        b?.status !== 'completed' || b.businessId !== c.businessId || b.spaceId !== c.spaceId)
      throw new HttpsError('failed-precondition', 'Esta loja não está disponível.');
    const business = (await db.doc(`businesses/${c.businessId}`).get()).data(), generation = business?.workspaceGeneration ?? 0;
    if (business?.active !== true || c.workspaceGeneration !== generation) throw new HttpsError('failed-precondition', 'Esta loja não está disponível.');
    const pilot = (await readStorePilot(db, c.businessId, generation)).features;
    if (!pilot.consumerAccess) throw new HttpsError('failed-precondition', 'O acesso de clientes ainda não está disponível nesta loja.');
    return { businessId: c.businessId, spaceId: c.spaceId, loyalty: pilot.onlineLoyalty === true && !!c.loyaltyCampaignId };
  }
  async function profile(s, clientId, result) {
    const client = (await db.doc(`businesses/${s.businessId}/clients/${clientId}`).get()).data();
    const { clientId: _hidden, ...rest } = result;
    return { ...rest, customer: { firstName: firstName(client), loyalty: s.loyalty } };
  }

  async function consumer(request) {
    const data = request.data || {}, s = await storeContext(data.catalogToken), base = { businessId: s.businessId };
    const ip = ipOf(request), device = deviceId(data.device);
    return wrap(async () => {
      switch (data.action) {
        case 'login': { const r = await auth.login({ ...base, phone: data.phone, password: data.password, device, ip }); return profile(s, r.clientId, r); }
        case 'activate': { const r = await auth.redeemLink({ ...base, token: data.token, password: data.password, device, ip }); return profile(s, r.clientId, r); }
        case 'session': { const r = await auth.session({ ...base, sessionToken: data.sessionToken }); return profile(s, r.clientId, r); }
        case 'changePassword': { const r = await auth.changePassword({ ...base, sessionToken: data.sessionToken, current: data.current, next: data.next, device, ip }); return profile(s, r.clientId, r); }
        case 'logout': return auth.logout({ ...base, sessionToken: data.sessionToken });
        case 'logoutAll': { const { clientId } = await auth.session({ ...base, sessionToken: data.sessionToken }); return auth.logoutAll({ ...base, clientId }); }
        case 'requestReset': return auth.requestReset({ ...base, phone: data.phone, ip });
        default: throw new HttpsError('invalid-argument', 'Ação inválida.');
      }
    });
  }

  // Painel: proprietário ou quem pode editar clientes, no Espaço do cliente.
  async function actor(uid, businessId) {
    const root = db.doc(`businesses/${businessId}`);
    const [b, m, p] = await Promise.all([root.get(), root.collection('members').doc(uid).get(), db.doc(`users/${uid}`).get()]);
    const business = b.data(), profileDoc = p.data();
    const member = m.data() || (!business?.legacyAccessDisabled && profileDoc?.businessId === businessId && profileDoc?.active ? { ...profileDoc, status: 'active', spaceAccess: 'all' } : null);
    if (business?.active !== true || member?.status !== 'active' || (member.uid && member.uid !== uid))
      throw new HttpsError('permission-denied', 'Vínculo ativo com a empresa obrigatório.');
    return { business, member, generation: business.workspaceGeneration ?? 0, owner: member.role === 'owner' };
  }
  function canEdit(a, client) {
    if (a.owner) return true;
    if (a.member.permissions?.['customers.edit'] !== true) return false;
    if (a.member.spaceAccess === 'all') return true;
    const allowed = new Set(a.member.allowedSpaceIds || []), spaces = Array.isArray(client?.customerSpaceIds) && client.customerSpaceIds.length ? client.customerSpaceIds : [client?.spaceId];
    return spaces.some(id => id && allowed.has(id));
  }
  // Loja do link: a do Espaço do cliente; o link guarda esse Espaço (o servidor escolhe, nunca a loja).
  async function storeFor(businessId, client) {
    const stores = (await db.collection(`businesses/${businessId}/onlineStores`).where('published', '==', true).limit(20).get()).docs.map(d => d.data()).filter(s => s.slug && s.publicToken);
    const spaces = Array.isArray(client.customerSpaceIds) && client.customerSpaceIds.length ? client.customerSpaceIds : [client.spaceId];
    const store = stores.find(s => spaces.includes(s.spaceId)) || stores[0];
    if (!store) throw new HttpsError('failed-precondition', 'Publique a loja online antes de gerar o link de acesso.');
    return store;
  }
  const storePath = (store, token) => ({ path: `catalogo.html?loja=${encodeURIComponent(store.slug)}#ativar=${token}`, storeName: String(store.catalogSettings?.publicName || '').slice(0, 120) });

  async function manage(request) {
    const uid = request.auth?.uid, data = request.data || {};
    if (!uid) throw new HttpsError('unauthenticated', 'Entre na sua conta.');
    const businessId = validId(data.businessId, 'Empresa'), a = await actor(uid, businessId);
    const pilot = (await readStorePilot(db, businessId, a.generation)).features;
    if (data.action === 'pilot') return { pilot, workspaceGeneration: a.generation };
    if (!pilot.consumerAccess) throw new HttpsError('failed-precondition', 'O acesso de clientes à loja ainda não foi liberado para sua empresa.');
    if (data.workspaceGeneration !== a.generation) throw new HttpsError('aborted', 'Os dados da empresa mudaram. Atualize a página.');
    if (data.action === 'resetRequests') {
      if (!a.owner && a.member.permissions?.['customers.edit'] !== true) throw new HttpsError('permission-denied', 'Sem permissão para editar clientes.');
      const rows = await auth.pendingResets({ businessId });
      if (a.owner || a.member.spaceAccess === 'all') return { requests: rows };
      // Acesso a parte dos Espaços: só pedidos já ligados a um cliente que a pessoa pode editar.
      const ids = [...new Set(rows.map(r => r.clientId).filter(Boolean))];
      const snaps = ids.length ? await db.getAll(...ids.map(id => db.doc(`businesses/${businessId}/clients/${id}`))) : [];
      const allowed = new Set(snaps.filter(s => s.exists && s.data().deleted !== true && canEdit(a, s.data())).map(s => s.id));
      return { requests: rows.filter(r => allowed.has(r.clientId)) };
    }
    if (data.action === 'overview') {
      if (!a.owner && a.member.permissions?.['customers.edit'] !== true) throw new HttpsError('permission-denied', 'Sem permissão para editar clientes.');
      const r = await auth.overview({ businessId });
      if (a.owner || a.member.spaceAccess === 'all') return r;
      // Acesso a parte dos Espaços: só a situação dos clientes que a pessoa pode editar (mesma regra de resetRequests).
      const snaps = r.clients.length ? await db.getAll(...r.clients.map(x => db.doc(`businesses/${businessId}/clients/${x.clientId}`))) : [];
      const allowed = new Set(snaps.filter(s => s.exists && s.data().deleted !== true && canEdit(a, s.data())).map(s => s.id));
      return { ...r, clients: r.clients.filter(x => allowed.has(x.clientId)) };
    }
    const clientId = validId(data.clientId, 'Cliente'), client = (await db.doc(`businesses/${businessId}/clients/${clientId}`).get()).data();
    if (!client || client.deleted === true) throw new HttpsError('not-found', 'Cliente não encontrado.');
    if (!canEdit(a, client)) throw new HttpsError('permission-denied', 'Sem permissão para editar este cliente.');
    return wrap(async () => {
      switch (data.action) {
        case 'status': return auth.status({ businessId, clientId });
        case 'issueLink': {
          if (client.ativo === false || client.active === false) throw new HttpsError('failed-precondition', 'Reative o cliente antes de liberar o acesso.');
          const store = await storeFor(businessId, client);
          const link = await auth.issueLink({ businessId, clientId, actorUid: uid, workspaceGeneration: a.generation, spaceId: store.spaceId });
          return { ...link, ...storePath(store, link.token), firstName: firstName(client) };
        }
        case 'logoutAll': return auth.logoutAll({ businessId, clientId });
        case 'revoke': return auth.revoke({ businessId, clientId });
        default: throw new HttpsError('invalid-argument', 'Ação inválida.');
      }
    });
  }
  // Ponte do resgate (contrato do Codex), dentro da transação dele: liberação do painel master na geração atual, depois
  // sessão e vínculo. Com os resgates pausados, nada novo; o cliente ainda consulta e cancela o que já pediu.
  const NEW_POINTS = new Set(['offers', 'preview', 'submit']);
  async function pilotFence(tx, request, scope) {
    const pilot = (await readStorePilot(db, scope.businessId, scope.workspaceGeneration, tx)).features;
    if (!pilot.consumerAccess) throw new HttpsError('failed-precondition', 'O acesso de clientes foi desligado nesta loja.');
    if (!pilot.onlineLoyalty && NEW_POINTS.has(request?.data?.action))
      throw new HttpsError('failed-precondition', 'Os resgates em pontos estão pausados nesta loja. Seus pedidos continuam na sua conta.');
  }
  const consumerIdentity = Object.freeze({
    resolve: (tx, request, scope) => wrap(async () => { await pilotFence(tx, request, scope); return auth.consumerIdentity.resolve(tx, request, scope); }),
    revalidate: (tx, bindingId, scope) => wrap(() => auth.consumerIdentity.revalidate(tx, bindingId, scope))
  });
  return { consumer, manage, consumerIdentity, storeContext };
}

module.exports = { storeCustomerAccessService };
