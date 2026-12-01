'use strict';

const { HttpsError } = require('firebase-functions/v2/https');
const { Timestamp } = require('firebase-admin/firestore');
const { assertWritable, validId } = require('./workspace-reset-policy');
const rollout = require('./item-discount-rollout');
const { compareVersions } = require('./device-release-policy');

// First release with managed installation reports and versioned discount negotiation.
const MIN_MANAGED_VERSION = '242.17';
const supportsManagedDiscountVersion = version => (compareVersions(version, MIN_MANAGED_VERSION) ?? -1) >= 0;
const supportsManagedDiscount = (version, capabilities) =>
  supportsManagedDiscountVersion(version) && capabilities?.item_discount === true;
const enabledByConfig = () => process.env.VECONI_ITEM_DISCOUNT_CENTRAL_ENABLED === 'true';
const grantRef = (db, businessId) => db.doc(`platformVersionPolicy/current/itemDiscountGrants/${businessId}`);

function grantState(raw, generation) {
  if (!raw || raw.workspaceGeneration !== generation || !Number.isSafeInteger(raw.revision) || raw.revision < 1 ||
      !['enabled', 'paused'].includes(raw.status)) return { status:'unconfirmed', revision:0 };
  return {status:raw.status, revision:raw.revision};
}

async function readCompanyGrant(db, businessId, generation, transaction, enabled=enabledByConfig) {
  if (!enabled()) return grantState(null, generation);
  const ref = grantRef(db,businessId);
  const snapshot = transaction ? await transaction.get(ref) : await ref.get();
  return grantState(snapshot.data(),generation);
}

async function setCompanyGrant({db, tx, uid, data, now}) {
  if (!enabledByConfig()) throw new HttpsError('failed-precondition','A liberação central ainda não está ativa.');
  const businessId = validId(data.businessId,'Empresa'), generation = data.workspaceGeneration;
  if (!Number.isSafeInteger(generation) || generation < 0 ||
      !Number.isSafeInteger(data.expectedRevision) || !['enable','pause'].includes(data.transition))
    throw new HttpsError('invalid-argument','Confira a empresa, a geração e a revisão da autorização.');
  if (data.transition === 'enable' && data.compatibilityConfirmed !== true)
    throw new HttpsError('failed-precondition','Confirme a versão de todos os aparelhos utilizados pela empresa.');
  if (rollout.enabledFor(businessId,generation))
    throw new HttpsError('failed-precondition','Esta empresa está sob a configuração do piloto existente.');
  const ref = grantRef(db,businessId);
  const [business, saved] = await Promise.all([tx.get(db.doc('businesses/'+businessId)),tx.get(ref)]);
  assertWritable(business.data(),generation);
  const previous = grantState(saved.data(),generation);
  if (previous.revision !== data.expectedRevision)
    throw new HttpsError('aborted','A autorização mudou. Atualize a empresa antes de continuar.');
  if (data.transition === 'pause' && previous.status === 'unconfirmed')
    throw new HttpsError('failed-precondition','Nenhuma liberação central foi confirmada.');
  const status = data.transition === 'enable' ? 'enabled' : 'paused';
  if(previous.status===status)return previous;
  const instant = Timestamp.fromMillis(Number(now()));
  const revision = previous.revision + 1;
  const change = {businessId,workspaceGeneration:generation,status,revision,actorUid:uid,updatedAt:instant};
  tx.set(ref,change);
  const evidence = data.transition === 'enable' ? {compatibilityConfirmed:true, minimumVersion:MIN_MANAGED_VERSION} : {};
  tx.create(ref.collection('revisions').doc(`${generation}-${revision}`),{...change,...evidence});
  return {status,revision};
}

module.exports = {MIN_MANAGED_VERSION,supportsManagedDiscountVersion,supportsManagedDiscount,enabledByConfig,readCompanyGrant,setCompanyGrant};
