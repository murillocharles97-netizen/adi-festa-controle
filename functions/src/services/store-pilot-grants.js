'use strict';
// Liberação por empresa das novidades da Loja Online, pelo mesmo painel master e com o mesmo modelo
// das liberações de desconto (platformVersionPolicy/current/*Grants/{businessId}, revisão e histórico).
// Sem documento, de outra geração ou inválido: tudo desligado. As Regras negam acesso direto pelo app.
const { HttpsError } = require('firebase-functions/v2/https');
const { Timestamp } = require('firebase-admin/firestore');
const { assertWritable, validId } = require('./workspace-reset-policy');

const FEATURES = Object.freeze({
  storefront: 'Novo visual da loja',
  bannerEditor: 'Novo editor de banners',
  consumerAccess: 'Acesso do consumidor',
  onlineLoyalty: 'Fidelidade e resgates online',
  templates: 'Templates e nova administração da loja',
  // Loja Online 2.0: estruturas Essencial, Shopping e Vitrine, assistente de criação, Studio 2.0 e tutorial da loja.
  storefront2: 'Loja Online 2.0 (estruturas novas)'
});
// Uma novidade só liga junto com aquilo de que depende.
const REQUIRES = Object.freeze({ bannerEditor: 'storefront', consumerAccess: 'storefront', onlineLoyalty: 'consumerAccess', templates: 'bannerEditor', storefront2: 'templates' });
const KEYS = Object.keys(FEATURES);
const OFF = Object.freeze(Object.fromEntries(KEYS.map(key => [key, false])));
const grantRef = (db, businessId) => db.doc(`platformVersionPolicy/current/storePilotGrants/${businessId}`);

function grantState(raw, generation) {
  if (!raw || raw.workspaceGeneration !== generation || !Number.isSafeInteger(raw.revision) || raw.revision < 1 || !raw.features)
    return { features: { ...OFF }, revision: 0 };
  const features = Object.fromEntries(KEYS.map(key => [key, raw.features[key] === true]));
  for (const key of KEYS) if (features[key] && REQUIRES[key] && !features[REQUIRES[key]]) features[key] = false;
  return { features, revision: raw.revision };
}

async function readStorePilot(db, businessId, generation, transaction) {
  const ref = grantRef(db, businessId);
  const snapshot = transaction ? await transaction.get(ref) : await ref.get();
  return grantState(snapshot.data(), generation);
}

function normalizeFeatures(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !KEYS.includes(key)))
    throw new HttpsError('invalid-argument', 'Confira as novidades da loja.');
  const features = Object.fromEntries(KEYS.map(key => [key, input[key] === true]));
  for (const key of KEYS) if (features[key] && REQUIRES[key] && !features[REQUIRES[key]])
    throw new HttpsError('failed-precondition', `${FEATURES[key]} exige ${FEATURES[REQUIRES[key]].toLowerCase()}.`);
  return features;
}

async function setStorePilot({ db, tx, uid, data, now }) {
  const businessId = validId(data.businessId, 'Empresa'), generation = data.workspaceGeneration;
  if (!Number.isSafeInteger(generation) || generation < 0 || !Number.isSafeInteger(data.expectedRevision))
    throw new HttpsError('invalid-argument', 'Confira a empresa, a geração e a revisão da liberação.');
  const features = normalizeFeatures(data.features);
  const ref = grantRef(db, businessId);
  const [business, saved] = await Promise.all([tx.get(db.doc('businesses/' + businessId)), tx.get(ref)]);
  if (business.data()?.active !== true) throw new HttpsError('failed-precondition', 'Empresa inativa.');
  assertWritable(business.data(), generation);
  const previous = grantState(saved.data(), generation);
  if (previous.revision !== data.expectedRevision)
    throw new HttpsError('aborted', 'A liberação mudou. Atualize a empresa antes de continuar.');
  if (KEYS.every(key => previous.features[key] === features[key])) return { ...previous, replayed: true };
  const revision = previous.revision + 1, updatedAt = Timestamp.fromMillis(Number(now()));
  const change = { businessId, workspaceGeneration: generation, features, revision, actorUid: uid, updatedAt };
  tx.set(ref, change);
  tx.create(ref.collection('revisions').doc(`${generation}-${revision}`), change);
  return { features, revision, replayed: false };
}

module.exports = { FEATURES, REQUIRES, KEYS, grantState, readStorePilot, setStorePilot, normalizeFeatures };
