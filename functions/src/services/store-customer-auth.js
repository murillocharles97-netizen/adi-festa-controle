'use strict';
// Acesso do cliente à loja online: telefone + senha própria, ligado ao cadastro de clientes da empresa.
// Preparação local (etapa 3): ainda não está exposto como Function nem publicado.
// Sem SMS ou WhatsApp automático: o lojista gera um link de uso único (24 h) e envia pelo próprio WhatsApp.
// Tudo fica em businesses/{businessId}/storeCustomer*; as Regras negam qualquer acesso pelo app.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const MIN = 60 * 1000, DAY = 24 * 60 * MIN;
// Teto do painel "Clientes e acessos" (contas e links válidos lidos de uma vez).
const OVERVIEW_LIMIT = 1500;
const POLICY = Object.freeze({
  linkTtl: DAY, sessionTtl: 90 * DAY, sessionTouchEvery: 60 * MIN,
  // Por aparelho: 5 erros seguidos travam só aquele aparelho por 15 min.
  deviceFails: 5, deviceLock: 15 * MIN,
  // Por endereço de rede, somando todos os telefones da empresa: barra quem testa muitos números.
  ipFails: 30, ipWindow: 15 * MIN, ipLock: 15 * MIN,
  // Por conta, somando todos os aparelhos: depois de 20 erros em 1 h, aparelhos desconhecidos só tentam 1 vez por minuto.
  // Aparelhos onde o cliente já entrou continuam livres: um terceiro não consegue trancar o cliente para fora.
  accountFails: 20, accountWindow: 60 * MIN, accountSlow: MIN, knownDevices: 10,
  resetPerIp: 5, resetWindow: 15 * MIN, resetTtl: 7 * DAY,
  scrypt: Object.freeze({ N: 16384, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 })
});

class StoreAuthError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}
const sha = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const newId = () => crypto.randomBytes(16).toString('hex');
// Mesma regra do servidor atual (functions/src/index.js) e do campo clients.normalizedPhone.
const normalizePhone = value => { let d = String(value || '').replace(/\D/g, '').replace(/^0+/, ''); if (d.length === 10 || d.length === 11) d = `55${d}`; return d; };
const validPhone = value => /^55\d{10,11}$/.test(value);
const maskPhone = p => validPhone(p) ? `(${p.slice(2, 4)}) ${p.length === 13 ? p[4] : ''}••••-${p.slice(-4)}` : '';

const SEQUENCES = ['12345678', '87654321', 'abcdefgh', 'qwertyui', 'senha123', 'password', '11111111'];
function passwordProblem(password, phone = '') {
  if (typeof password !== 'string' || password.length < 8) return 'Use pelo menos 8 caracteres.';
  if (password.length > 72) return 'Use no máximo 72 caracteres.';
  if (/^(.)\1+$/.test(password)) return 'Evite repetir o mesmo caractere.';
  const digits = password.replace(/\D/g, '');
  if (phone && digits.length >= 8 && (phone.includes(digits) || digits.includes(phone.slice(-8)))) return 'Não use o seu telefone como senha.';
  if (password.length < 12 && SEQUENCES.some(s => password.toLowerCase().includes(s))) return 'Evite sequências como 12345678.';
  return '';
}
async function hashPassword(password, salt = crypto.randomBytes(16)) {
  const { N, r, p, keylen, maxmem } = POLICY.scrypt;
  const key = await scrypt(password.normalize('NFKC'), salt, keylen, { N, r, p, maxmem });
  return { passwordHash: key.toString('base64'), passwordSalt: salt.toString('base64'), passwordParams: { alg: 'scrypt', N, r, p, keylen } };
}
async function verifyPassword(password, record) {
  if (typeof password !== 'string' || password.length > 200) return false;
  const { N, r, p, keylen } = record.passwordParams;
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(record.passwordSalt, 'base64'), keylen, { N, r, p, maxmem: POLICY.scrypt.maxmem });
  const want = Buffer.from(record.passwordHash, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
let dummy;
const dummyRecord = () => (dummy ||= hashPassword('veconi-conta-inexistente'));

const INVALID_LOGIN = () => new StoreAuthError('unauthenticated', 'Telefone ou senha não conferem.');
const INVALID_LINK = () => new StoreAuthError('failed-precondition', 'Este link não vale mais. Peça um link novo à loja.');
const INVALID_SESSION = () => new StoreAuthError('unauthenticated', 'Sua sessão terminou. Entre de novo.');
// Data ausente ou ilegível conta como vencida.
const expired = (value, t) => !(Date.parse(value) > t);

function storeCustomerAuth(db, { now = () => Date.now(), pepper = process.env.STORE_AUTH_PEPPER || '' } = {}) {
  const business = b => { if (typeof b !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(b)) throw new StoreAuthError('invalid-argument', 'Empresa inválida.'); return db.collection('businesses').doc(b); };
  const col = (b, name) => business(b).collection(name);
  const key = value => sha(`${pepper}:${value}`);
  const iso = ms => new Date(ms).toISOString();
  // O aparelho é um identificador aleatório guardado pelo navegador (não muda com a rede do celular); sem ele, vale o endereço de rede.
  const deviceKey = (device, ip) => key(device ? `device:${String(device).slice(0, 200)}` : `ip:${ip || ''}`).slice(0, 40);
  const throttleRefs = (b, phone, dev, ip) => ({
    ip: col(b, 'storeCustomerThrottle').doc('ip_' + key(`ip:${ip || 'desconhecido'}`).slice(0, 40)),
    dev: col(b, 'storeCustomerThrottle').doc('dv_' + key(`dev:${phone}:${dev}`).slice(0, 40)),
    acct: col(b, 'storeCustomerThrottle').doc('ac_' + key(`acct:${phone}`).slice(0, 40))
  });
  async function clientPhone(b, clientId) {
    if (typeof clientId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(clientId)) throw new StoreAuthError('invalid-argument', 'Cliente inválido.');
    const snap = await col(b, 'clients').doc(clientId).get();
    if (!snap.exists || snap.data().deleted === true) return { snap, phone: '' };
    return { snap, phone: snap.data().normalizedPhone || normalizePhone(snap.data().telefone) };
  }
  function sessionDoc(clientId, epoch, dev, t) {
    return { clientId, epoch, device: dev.slice(0, 16), createdAt: iso(t), lastSeenAt: iso(t), expiresAt: iso(t + POLICY.sessionTtl), revokedAt: null };
  }
  async function revokeOpenLinks(b, clientId, reason, t, except = '') {
    const open = await col(b, 'storeCustomerLinks').where('clientId', '==', clientId).get();
    const batch = db.batch(); let n = 0;
    for (const d of open.docs) if (d.id !== except && !d.data().usedAt && !d.data().revokedAt) { batch.update(d.ref, { revokedAt: iso(t), revokedReason: reason }); n++; }
    if (n) await batch.commit();
    return n;
  }

  // Painel do lojista (a Function confere antes se quem chama é da empresa e pode editar clientes).
  async function issueLink({ businessId, clientId, actorUid = null, workspaceGeneration, spaceId = null }) {
    if (!Number.isSafeInteger(workspaceGeneration) || workspaceGeneration < 0) throw new StoreAuthError('invalid-argument', 'Geração da empresa inválida.');
    const t = now(), { snap, phone } = await clientPhone(businessId, clientId);
    if (!snap.exists) throw new StoreAuthError('not-found', 'Cliente não encontrado.');
    if (!validPhone(phone)) throw new StoreAuthError('failed-precondition', 'Cadastre um telefone com DDD para este cliente.');
    const phoneKey = key(phone), idx = await col(businessId, 'storeCustomerPhones').doc(phoneKey).get();
    if (idx.exists && idx.data().clientId !== clientId) {
      const otherId = idx.data().clientId, [other, otherClient] = await Promise.all([col(businessId, 'storeCustomerAccounts').doc(otherId).get(), clientPhone(businessId, otherId)]);
      if (other.exists && other.data().status === 'active' && otherClient.phone === phone)
        throw new StoreAuthError('already-exists', 'Este telefone já entra na loja pela conta de outro cliente. Escolha quem usa este telefone.', { otherClientId: otherId });
    }
    const account = await col(businessId, 'storeCustomerAccounts').doc(clientId).get();
    const token = newToken(), purpose = account.exists ? 'reset' : 'activate';
    await revokeOpenLinks(businessId, clientId, 'novo-link', t);
    await col(businessId, 'storeCustomerLinks').doc(sha(token)).set({ clientId, phoneKey, purpose, workspaceGeneration, spaceId: typeof spaceId === 'string' && spaceId ? spaceId : null, createdAt: iso(t), expiresAt: iso(t + POLICY.linkTtl), usedAt: null, revokedAt: null, createdBy: actorUid });
    await col(businessId, 'storeCustomerResetRequests').doc(phoneKey).delete();
    return { token, purpose, expiresAt: iso(t + POLICY.linkTtl), maskedPhone: maskPhone(phone) };
  }

  // Cliente: cria (ou recria) a senha pelo link. A troca efetiva derruba sessões antigas e outros links.
  async function redeemLink({ businessId, token, password, device = '', ip = '' }) {
    const t = now();
    if (typeof token !== 'string' || token.length < 40 || token.length > 64) throw INVALID_LINK();
    const linkRef = col(businessId, 'storeCustomerLinks').doc(sha(token)), pre = await linkRef.get();
    if (!pre.exists) throw INVALID_LINK();
    const { phone } = await clientPhone(businessId, pre.data().clientId);
    const problem = passwordProblem(password, phone);
    if (problem) throw new StoreAuthError('invalid-argument', problem);
    const record = await hashPassword(password), sessionToken = newToken(), dev = deviceKey(device, ip);
    let clientId;
    await db.runTransaction(async tx => {
      const link = await tx.get(linkRef), d = link.data();
      if (!link.exists || d.usedAt || d.revokedAt || expired(d.expiresAt, t)) throw INVALID_LINK();
      if (!phone || key(phone) !== d.phoneKey) throw INVALID_LINK(); // o telefone do cadastro mudou depois do link
      const company = (await tx.get(business(businessId))).data(), generation = company?.workspaceGeneration ?? 0;
      if (company?.active !== true || d.workspaceGeneration !== generation) throw INVALID_LINK(); // link de outra geração da empresa
      clientId = d.clientId;
      const accRef = col(businessId, 'storeCustomerAccounts').doc(clientId), phoneRef = col(businessId, 'storeCustomerPhones').doc(d.phoneKey);
      const [acc, idx] = [await tx.get(accRef), await tx.get(phoneRef)];
      if (idx.exists && idx.data().clientId !== clientId) {
        const other = await tx.get(col(businessId, 'storeCustomerAccounts').doc(idx.data().clientId));
        if (other.exists && other.data().status === 'active' && other.data().phoneKey === d.phoneKey) throw new StoreAuthError('already-exists', 'Este telefone já entra na loja pela conta de outro cliente. Fale com a loja.');
      }
      const old = acc.exists ? acc.data() : null, epoch = old ? (old.sessionEpoch || 0) + 1 : 0;
      if (old?.phoneKey && old.phoneKey !== d.phoneKey) tx.delete(col(businessId, 'storeCustomerPhones').doc(old.phoneKey));
      // bindingId e subject são estáveis por cliente: o histórico de pedidos em pontos continua o mesmo após troca de senha.
      tx.set(accRef, { clientId, phoneKey: d.phoneKey, status: 'active', ...record, sessionEpoch: epoch, knownDevices: [dev], bindingId: old?.bindingId || newId(), subject: old?.subject || newId(), workspaceGeneration: generation, spaceId: d.spaceId || null, passwordChangedAt: iso(t), activatedBy: d.createdBy || null, createdAt: old?.createdAt || iso(t), updatedAt: iso(t) });
      tx.set(phoneRef, { clientId, updatedAt: iso(t) });
      tx.update(linkRef, { usedAt: iso(t) });
      tx.set(col(businessId, 'storeCustomerSessions').doc(sha(sessionToken)), sessionDoc(clientId, epoch, dev, t));
    });
    await revokeOpenLinks(businessId, clientId, 'senha-criada', t, sha(token));
    return { clientId, sessionToken, expiresAt: iso(t + POLICY.sessionTtl) };
  }

  async function bumpFailures(businessId, refs, t) {
    await db.runTransaction(async tx => {
      const [ip, dv, ac] = [await tx.get(refs.ip), await tx.get(refs.dev), await tx.get(refs.acct)];
      const next = (snap, window) => { const x = snap.data() || {}; const fresh = !x.since || t - Date.parse(x.since) > window; return { fails: fresh ? 1 : (x.fails || 0) + 1, since: fresh ? iso(t) : x.since }; };
      const ipN = next(ip, POLICY.ipWindow), dvN = next(dv, POLICY.deviceLock), acN = next(ac, POLICY.accountWindow);
      tx.set(refs.ip, { ...ipN, until: ipN.fails >= POLICY.ipFails ? iso(t + POLICY.ipLock) : null, expiresAt: iso(t + DAY) });
      tx.set(refs.dev, { ...dvN, until: dvN.fails >= POLICY.deviceFails ? iso(t + POLICY.deviceLock) : null, expiresAt: iso(t + DAY) });
      tx.set(refs.acct, { ...acN, last: iso(t), expiresAt: iso(t + DAY) });
    });
  }

  // Cliente: entrar com telefone e senha. Resposta igual para telefone inexistente e senha errada.
  async function login({ businessId, phone, password, device = '', ip = '' }) {
    const t = now(), p = normalizePhone(phone), dev = deviceKey(device, ip), refs = throttleRefs(businessId, p, dev, ip);
    const [ipS, dvS, acS] = await Promise.all([refs.ip.get(), refs.dev.get(), refs.acct.get()]);
    const until = Math.max(Date.parse(ipS.data()?.until || 0) || 0, Date.parse(dvS.data()?.until || 0) || 0);
    if (until > t) throw new StoreAuthError('resource-exhausted', 'Muitas tentativas neste aparelho. Tente de novo mais tarde.', { retryAfter: Math.ceil((until - t) / 1000) });
    const idx = validPhone(p) ? await col(businessId, 'storeCustomerPhones').doc(key(p)).get() : null;
    const acc = idx?.exists ? await col(businessId, 'storeCustomerAccounts').doc(idx.data().clientId).get() : null;
    const a = acc?.exists ? acc.data() : null, known = Boolean(a?.knownDevices?.includes(dev));
    const ac = acS.data() || {};
    if (!known && (ac.fails || 0) >= POLICY.accountFails && t - Date.parse(ac.since || 0) <= POLICY.accountWindow && t - Date.parse(ac.last || 0) < POLICY.accountSlow)
      throw new StoreAuthError('resource-exhausted', 'Muitas tentativas nesta conta. Aguarde um minuto e tente de novo.', { retryAfter: 60 });
    const current = a && a.status === 'active' ? (await clientPhone(businessId, a.clientId)).phone : '';
    const ok = a && current === p ? await verifyPassword(password, a) : (await verifyPassword(String(password || ''), await dummyRecord()), false);
    if (!ok) { await bumpFailures(businessId, refs, t); throw INVALID_LOGIN(); }
    const sessionToken = newToken(), accRef = acc.ref;
    await db.runTransaction(async tx => {
      const fresh = await tx.get(accRef), f = fresh.data(), company = (await tx.get(business(businessId))).data();
      if (!fresh.exists || f.status !== 'active' || f.passwordHash !== a.passwordHash || f.workspaceGeneration !== (company?.workspaceGeneration ?? 0)) throw INVALID_LOGIN();
      tx.update(accRef, { knownDevices: [dev, ...(f.knownDevices || []).filter(x => x !== dev)].slice(0, POLICY.knownDevices), lastLoginAt: iso(t) });
      tx.delete(refs.dev);
      tx.set(col(businessId, 'storeCustomerSessions').doc(sha(sessionToken)), sessionDoc(a.clientId, f.sessionEpoch || 0, dev, t));
    });
    return { clientId: a.clientId, sessionToken, expiresAt: iso(t + POLICY.sessionTtl) };
  }

  // Toda leitura de saldo, extrato, pedidos ou resgate passa por aqui (contrato com o Codex).
  async function session({ businessId, sessionToken }) {
    const t = now();
    if (typeof sessionToken !== 'string' || sessionToken.length < 40 || sessionToken.length > 64) throw INVALID_SESSION();
    const ref = col(businessId, 'storeCustomerSessions').doc(sha(sessionToken)), snap = await ref.get();
    if (!snap.exists) throw INVALID_SESSION();
    const s = snap.data();
    if (s.revokedAt || expired(s.expiresAt, t)) throw INVALID_SESSION();
    const [acc, company] = await Promise.all([col(businessId, 'storeCustomerAccounts').doc(s.clientId).get(), business(businessId).get()]);
    if (!acc.exists || acc.data().status !== 'active' || (acc.data().sessionEpoch || 0) !== s.epoch || acc.data().workspaceGeneration !== (company.data()?.workspaceGeneration ?? 0)) throw INVALID_SESSION();
    if (t - Date.parse(s.lastSeenAt) > POLICY.sessionTouchEvery) await ref.update({ lastSeenAt: iso(t) });
    return { clientId: s.clientId, expiresAt: s.expiresAt };
  }
  // Painel do lojista: situação do acesso, bloqueio e pedidos de nova senha.
  async function status({ businessId, clientId }) {
    const t = now(), { snap, phone } = await clientPhone(businessId, clientId);
    if (!snap.exists) throw new StoreAuthError('not-found', 'Cliente não encontrado.');
    const [acc, links, reset] = await Promise.all([col(businessId, 'storeCustomerAccounts').doc(clientId).get(),
      col(businessId, 'storeCustomerLinks').where('clientId', '==', clientId).get(),
      validPhone(phone) ? col(businessId, 'storeCustomerResetRequests').doc(key(phone)).get() : null]);
    const a = acc.data(), open = links.docs.map(d => d.data()).filter(l => !l.usedAt && !l.revokedAt && Date.parse(l.expiresAt) > t).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
    return { maskedPhone: maskPhone(phone), phoneValid: validPhone(phone), account: a ? { status: a.status, activatedAt: a.createdAt, lastLoginAt: a.lastLoginAt || null, passwordChangedAt: a.passwordChangedAt, phoneMatches: validPhone(phone) && key(phone) === a.phoneKey } : null,
      openLink: open ? { purpose: open.purpose, expiresAt: open.expiresAt } : null, resetRequestedAt: reset?.exists ? reset.data().requestedAt : null };
  }
  async function revoke({ businessId, clientId }) {
    const t = now(), ref = col(businessId, 'storeCustomerAccounts').doc(clientId);
    await db.runTransaction(async tx => { const a = await tx.get(ref); if (a.exists) tx.update(ref, { status: 'revoked', sessionEpoch: (a.data().sessionEpoch || 0) + 1, revokedAt: iso(t), updatedAt: iso(t) }); });
    await revokeOpenLinks(businessId, clientId, 'acesso-bloqueado', t);
    return { ok: true };
  }
  async function pendingResets({ businessId }) {
    const t = now(), docs = (await col(businessId, 'storeCustomerResetRequests').orderBy('requestedAt', 'desc').limit(50).get()).docs;
    return docs.map(d => d.data()).filter(r => Date.parse(r.expiresAt) > t).map(r => ({ clientId: r.clientId, maskedPhone: r.maskedPhone, matches: r.matches, count: r.count, requestedAt: r.requestedAt }));
  }
  // Painel "Clientes e acessos": situação de todos de uma vez (acesso, link aberto e pedido de nova senha), sem telefone
  // nem dado de senha. Uma leitura por conta, por link ainda válido e pelos pedidos de nova senha abertos.
  async function overview({ businessId }) {
    const t = now(), [accs, links, resets] = await Promise.all([col(businessId, 'storeCustomerAccounts').limit(OVERVIEW_LIMIT).get(),
      col(businessId, 'storeCustomerLinks').where('expiresAt', '>', iso(t)).limit(OVERVIEW_LIMIT).get(), pendingResets({ businessId })]);
    const rows = new Map(), row = id => rows.get(id) || rows.set(id, { clientId: id, access: 'none', openLink: null, resetRequestedAt: null }).get(id);
    for (const d of accs.docs) { const a = d.data(), r = row(d.id); r.access = a.status === 'active' ? 'active' : 'blocked'; r.activatedAt = a.createdAt || null; r.lastLoginAt = a.lastLoginAt || null; }
    for (const d of links.docs) {
      const l = d.data(); if (!l.clientId || l.usedAt || l.revokedAt) continue;
      const r = row(l.clientId); if (!r.openLink || r.openLink.expiresAt < l.expiresAt) r.openLink = { purpose: l.purpose, expiresAt: l.expiresAt };
    }
    for (const r of resets) if (r.clientId) row(r.clientId).resetRequestedAt = r.requestedAt;
    return { clients: [...rows.values()], truncated: accs.size >= OVERVIEW_LIMIT || links.size >= OVERVIEW_LIMIT };
  }
  // Ponte para o contrato do Codex (onlineOrderService({ consumerIdentity })): só leituras, dentro da transação dele.
  async function readIdentity(tx, businessId, accountSnap) {
    const a = accountSnap.data();
    if (!accountSnap.exists || a.status !== 'active' || !a.bindingId || !a.subject || !Number.isSafeInteger(a.workspaceGeneration)) return null;
    const [company, client] = await Promise.all([tx.get(business(businessId)), tx.get(col(businessId, 'clients').doc(a.clientId))]);
    // O vínculo vale só na geração da empresa em que o cliente criou a senha.
    if (company.data()?.active !== true || (company.data()?.workspaceGeneration ?? 0) !== a.workspaceGeneration) return null;
    const c = client.data(), phone = c && c.deleted !== true ? (c.normalizedPhone || normalizePhone(c.telefone)) : '';
    if (!validPhone(phone) || key(phone) !== a.phoneKey) return null; // telefone trocado no cadastro: o vínculo deixa de valer
    // Espaço comprovado: o do cadastro. Cadastro sem Espaço: só o Espaço da loja para a qual o lojista emitiu o link; sem isso, nenhum.
    const links = Array.isArray(c.customerSpaceIds) && c.customerSpaceIds.length ? c.customerSpaceIds.filter(Boolean) : [c.spaceId].filter(Boolean);
    const spaceIds = links.length ? links : typeof a.spaceId === 'string' && a.spaceId ? [a.spaceId] : [];
    return { subject: a.subject, bindingId: a.bindingId, businessId, clientId: a.clientId, workspaceGeneration: a.workspaceGeneration, spaceIds };
  }
  const consumerIdentity = Object.freeze({
    async resolve(tx, request, scope) {
      const token = request?.data?.sessionToken, t = now();
      if (typeof token !== 'string' || token.length < 40 || token.length > 64) throw INVALID_SESSION();
      const s = (await tx.get(col(scope.businessId, 'storeCustomerSessions').doc(sha(token)))).data();
      if (!s || s.revokedAt || expired(s.expiresAt, t)) throw INVALID_SESSION();
      const acc = await tx.get(col(scope.businessId, 'storeCustomerAccounts').doc(s.clientId));
      if (!acc.exists || (acc.data().sessionEpoch || 0) !== s.epoch) throw INVALID_SESSION();
      const identity = await readIdentity(tx, scope.businessId, acc);
      if (!identity) throw INVALID_SESSION();
      return identity;
    },
    async revalidate(tx, bindingId, scope) {
      if (typeof bindingId !== 'string' || !/^[a-f0-9]{32}$/.test(bindingId)) return null;
      const found = await tx.get(col(scope.businessId, 'storeCustomerAccounts').where('bindingId', '==', bindingId).limit(1));
      return found.empty ? null : readIdentity(tx, scope.businessId, found.docs[0]);
    }
  });
  async function changePassword({ businessId, sessionToken, current, next, device = '', ip = '' }) {
    const t = now(), { clientId } = await session({ businessId, sessionToken });
    const accRef = col(businessId, 'storeCustomerAccounts').doc(clientId), acc = await accRef.get();
    if (!(await verifyPassword(current, acc.data()))) throw new StoreAuthError('permission-denied', 'A senha atual não confere.');
    const { phone } = await clientPhone(businessId, clientId), problem = passwordProblem(next, phone);
    if (problem) throw new StoreAuthError('invalid-argument', problem);
    const record = await hashPassword(next), fresh = newToken(), dev = deviceKey(device, ip);
    await db.runTransaction(async tx => {
      const a = (await tx.get(accRef)).data(), epoch = (a.sessionEpoch || 0) + 1;
      tx.update(accRef, { ...record, sessionEpoch: epoch, passwordChangedAt: iso(t), updatedAt: iso(t) });
      tx.set(col(businessId, 'storeCustomerSessions').doc(sha(fresh)), sessionDoc(clientId, epoch, dev, t));
    });
    await revokeOpenLinks(businessId, clientId, 'senha-trocada', t);
    return { clientId, sessionToken: fresh, expiresAt: iso(t + POLICY.sessionTtl) };
  }
  async function logout({ businessId, sessionToken }) {
    if (typeof sessionToken !== 'string' || sessionToken.length < 40) return { ok: true };
    const ref = col(businessId, 'storeCustomerSessions').doc(sha(sessionToken));
    if ((await ref.get()).exists) await ref.update({ revokedAt: iso(now()) });
    return { ok: true };
  }
  // "Sair de todos os aparelhos" (cliente) ou "Desconectar todos" (lojista): uma troca de época vale para todas.
  async function logoutAll({ businessId, clientId }) {
    const ref = col(businessId, 'storeCustomerAccounts').doc(clientId);
    await db.runTransaction(async tx => { const a = await tx.get(ref); if (a.exists) tx.update(ref, { sessionEpoch: (a.data().sessionEpoch || 0) + 1, updatedAt: iso(now()) }); });
    return { ok: true };
  }
  // "Esqueci a senha": resposta sempre igual; o pedido aparece no painel e o lojista gera um link novo.
  async function requestReset({ businessId, phone, ip = '' }) {
    const t = now(), p = normalizePhone(phone);
    const ipRef = col(businessId, 'storeCustomerThrottle').doc('rs_' + key(`reset:${ip || 'desconhecido'}`).slice(0, 40));
    const allowed = await db.runTransaction(async tx => {
      const x = (await tx.get(ipRef)).data() || {}, fresh = !x.since || t - Date.parse(x.since) > POLICY.resetWindow, fails = fresh ? 1 : (x.fails || 0) + 1;
      tx.set(ipRef, { fails, since: fresh ? iso(t) : x.since, expiresAt: iso(t + DAY) });
      return fails <= POLICY.resetPerIp;
    });
    if (allowed && validPhone(p)) {
      const found = await col(businessId, 'clients').where('normalizedPhone', '==', p).limit(2).get();
      const ref = col(businessId, 'storeCustomerResetRequests').doc(key(p)), old = (await ref.get()).data();
      await ref.set({ maskedPhone: maskPhone(p), clientId: found.size === 1 ? found.docs[0].id : null, matches: found.size, count: (old?.count || 0) + 1, requestedAt: iso(t), expiresAt: iso(t + POLICY.resetTtl) });
    }
    return { ok: true };
  }
  return Object.freeze({ issueLink, redeemLink, login, session, changePassword, logout, logoutAll, requestReset, status, revoke, pendingResets, overview, consumerIdentity });
}

module.exports = { storeCustomerAuth, StoreAuthError, POLICY, passwordProblem, hashPassword, verifyPassword, normalizePhone, maskPhone };
