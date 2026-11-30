'use strict';

const { createHash } = require('node:crypto');
const { FieldPath, Timestamp } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { couponFirestoreService } = require('./coupon-firestore-service');
const { assertWritable, generation, validId } = require('./workspace-reset-policy');
const {
  normalizePolicy, normalizeVersion, evaluateUpdate, classifyDevice, normalizeCapabilities,
} = require('./device-release-policy');
const { deviceDiscountCapability } = require('./device-discount-capability');
const { enabledByConfig, readCompanyGrant, setCompanyGrant } = require('./item-discount-company-grants');
const discountRollout = require('./item-discount-rollout');

const POLICY_PATH = 'platformVersionPolicy/current';
const REPORT_INTERVAL_MS = 30 * 60 * 1000;
const CHANGE_INTERVAL_MS = 5 * 60 * 1000;
const MAX_NEW_INSTALLATIONS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEVICE_TYPES = new Set(['mobile', 'tablet', 'desktop', 'unknown']);
const UPDATE_STATES = new Set(['current', 'available', 'preparing', 'reload_ready', 'waiting', 'deferred', 'required', 'updating', 'unknown']);
const installationPattern = /^[a-zA-Z0-9_-]{16,128}$/;
const cursorPattern = /^[a-f0-9]{64}$/;
const hash = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');

function uidFrom(request) {
  const uid = request.auth?.uid;
  if (!uid || typeof uid !== 'string')
    throw new HttpsError('unauthenticated', 'Entre na sua conta para continuar.');
  return uid;
}

function normalizeReport(data) {
  const businessId = validId(data.businessId, 'Empresa');
  if (!Number.isSafeInteger(data.workspaceGeneration) || data.workspaceGeneration < 0)
    throw new HttpsError('invalid-argument', 'Geração da empresa inválida.');
  if (typeof data.installationId !== 'string' || !installationPattern.test(data.installationId))
    throw new HttpsError('invalid-argument', 'Identificador da instalação inválido.');
  if (!DEVICE_TYPES.has(data.deviceType) || !UPDATE_STATES.has(data.updateState))
    throw new HttpsError('invalid-argument', 'Tipo de dispositivo ou estado da atualização inválido.');
  const appVersion = normalizeVersion(data.appVersion);
  if (data.appVersion != null && !appVersion)
    throw new HttpsError('invalid-argument', 'Versão do aplicativo inválida.');
  return {
    businessId,
    workspaceGeneration: data.workspaceGeneration,
    installationId: data.installationId,
    deviceType: data.deviceType,
    appVersion: appVersion || null,
    updateState: data.updateState,
    capabilities: normalizeCapabilities(data.capabilities),
  };
}

function timestampMillis(value) {
  const ms = value?.toMillis?.();
  return Number.isFinite(ms) ? ms : null;
}

function validLimit(value) {
  if (value === undefined) return 25;
  if (!Number.isSafeInteger(value) || value < 1 || value > 50)
    throw new HttpsError('invalid-argument', 'Solicite de 1 a 50 registros por página.');
  return value;
}

async function pagination(query, cursor, limit) {
  let ordered = query.orderBy(FieldPath.documentId());
  if (cursor) ordered = ordered.startAfter(cursor);
  const snapshot = await ordered.limit(limit + 1).get();
  const page = snapshot.docs.slice(0, limit);
  return { page, nextCursor: snapshot.size > limit ? page.at(-1).id : null };
}

function storedPolicy(snapshot) {
  const policy = snapshot.data()?.policy;
  const revision = snapshot.data()?.revision;
  return {
    policy: normalizePolicy(policy),
    revision: Number.isSafeInteger(revision) && revision >= 0 ? revision : 0,
  };
}

function deviceManagementService(db, {
  now = Date.now,
  policyEnabled = () => process.env.VECONI_DEVICE_POLICIES_ENABLED === 'true',
  // The production default uses the same trusted internal owner as the coupon administration.
  assertPlatformOwner = context => couponFirestoreService(db).assertInternal(context),
} = {}) {
  const policyRef = db.doc(POLICY_PATH);
  // Same decision the operational writer applies, so the panel never shows a grant a sale would refuse.
  const discountCapability = deviceDiscountCapability(db, { now: () => Number(now()), enabled: policyEnabled });

  async function workspaceContext(tx, uid, businessId, profile = null) {
    const [user, businessSnapshot, memberSnapshot] = await Promise.all([
      profile || tx.get(db.doc('users/' + uid)).then(snapshot => snapshot.data()),
      tx.get(db.doc('businesses/' + businessId)),
      tx.get(db.doc('businesses/' + businessId + '/members/' + uid)),
    ]);
    const business = businessSnapshot.data(), member = memberSnapshot.data();
    if (user?.active !== true || user.businessId !== businessId || business?.active !== true ||
        (memberSnapshot.exists ? member?.status !== 'active' || member.uid && member.uid !== uid
          : business.legacyAccessDisabled === true))
      throw new HttpsError('permission-denied', 'Vínculo ativo com a empresa obrigatório.');
    return { uid, profile: { ...user, role: member?.role || user.role }, business: { ...business, id: businessId } };
  }

  async function authorizeAdmin(tx, uid) {
    const user = (await tx.get(db.doc('users/' + uid))).data();
    if (user?.active !== true)
      throw new HttpsError('permission-denied', 'Administração da plataforma restrita.');
    const context = await workspaceContext(tx, uid, validId(user.businessId, 'Empresa'), user);
    if (context.profile.role !== 'owner' || context.business.ownerId !== uid)
      throw new HttpsError('permission-denied', 'Administração da plataforma restrita.');
    try {
      assertPlatformOwner(context);
    } catch {
      throw new HttpsError('permission-denied', 'Administração da plataforma restrita.');
    }
  }

  function authorizeRead(uid) {
    return db.runTransaction(tx => authorizeAdmin(tx, uid), { readOnly: true });
  }

  async function report(request) {
    const uid = uidFrom(request), data = normalizeReport(request.data || {});
    const { businessId, workspaceGeneration, installationId } = data;
    const path = 'businesses/' + businessId + '/deviceInstallations/';
    const installation = db.doc(path + hash([workspaceGeneration, uid, installationId]));
    const budget = policyRef.collection('installationBudgets').doc(hash([businessId, workspaceGeneration, uid]));
    const instant = Number(now());
    const clock = Timestamp.fromMillis(instant);
    return db.runTransaction(async tx => {
      const { business } = await workspaceContext(tx, uid, businessId);
      assertWritable(business, workspaceGeneration);
      const [previousSnapshot, policySnapshot] = await Promise.all([tx.get(installation), tx.get(policyRef)]);
      const previous = previousSnapshot.data(), previousTime = timestampMillis(previous?.lastSeenAt);
      const changed = previous?.deviceType !== data.deviceType || previous?.appVersion !== data.appVersion ||
        previous?.updateState !== data.updateState ||
        Object.keys(data.capabilities).some(key => previous?.capabilities?.[key] !== data.capabilities[key]) ||
        Object.keys(previous?.capabilities || {}).length !== Object.keys(data.capabilities).length;
      const interval = changed ? CHANGE_INTERVAL_MS : REPORT_INTERVAL_MS;
      const age = previousTime === null ? Infinity : Math.max(0, instant - previousTime);
      const write = age >= interval;
      if (write) {
        if (!previousSnapshot.exists) {
          const windowDay = Math.floor(instant / DAY_MS);
          const savedBudget = (await tx.get(budget)).data();
          const count = savedBudget?.windowDay === windowDay && Number.isSafeInteger(savedBudget.count) ? savedBudget.count : 0;
          if (count >= MAX_NEW_INSTALLATIONS_PER_DAY)
            throw new HttpsError('resource-exhausted', 'Limite temporário de novas instalações atingido.');
          tx.set(budget, { windowDay, count: count + 1 });
        }
        tx.set(installation, { ...data, uid, lastSeenAt: clock });
      }
      const { policy: configuredPolicy } = storedPolicy(policySnapshot);
      const policy = policyEnabled() ? configuredPolicy
        : normalizePolicy({ targetVersion: configuredPolicy.targetVersion });
      const publicPolicy = {
        targetVersion: policy.targetVersion,
        updateMode: policy.updateMode,
        operations: policy.operations,
        itemDiscount: { mode: policy.itemDiscount.mode },
      };
      return {
        businessId, workspaceGeneration,
        policy: publicPolicy,
        update: evaluateUpdate(policy, data.appVersion, instant),
        nextReportMs: write ? REPORT_INTERVAL_MS : Math.max(0, interval - age),
      };
    });
  }

  async function admin(request) {
    const uid = uidFrom(request), data = request.data || {};
    switch (data.action) {
      case 'item_discount_grant':
        return db.runTransaction(async tx => {
          await authorizeAdmin(tx,uid);
          return setCompanyGrant({db,tx,uid,data,now});
        });
      case 'policy_get':
        return db.runTransaction(async tx => {
          await authorizeAdmin(tx, uid);
          // policiesEnabled tells the panel whether devices receive the policy or only observe it.
          return { ...storedPolicy(await tx.get(policyRef)), policiesEnabled: policyEnabled() };
        }, { readOnly: true });
      case 'policy_save':
        return db.runTransaction(async tx => {
          await authorizeAdmin(tx, uid);
          const { revision } = storedPolicy(await tx.get(policyRef));
          if (!Number.isSafeInteger(data.expectedRevision) || data.expectedRevision !== revision)
            throw new HttpsError('aborted', 'A política mudou. Atualize os dados antes de salvar.');
          let policy;
          try {
            if (!data.policy || Buffer.byteLength(JSON.stringify(data.policy)) > 128 * 1024)
              throw new RangeError('Tamanho de política inválido.');
            policy = normalizePolicy(data.policy, { strict: true });
          } catch {
            throw new HttpsError('invalid-argument', 'Confira a versão, o prazo e os escopos da política.');
          }
          const next = revision + 1;
          const record = { policy, revision: next, updatedAt: Timestamp.fromMillis(Number(now())), actorUid: uid };
          tx.set(policyRef, record);
          tx.create(policyRef.collection('revisions').doc(String(next)), record);
          return { policy, revision: next };
        });
      case 'companies': {
        await authorizeRead(uid);
        const cursor = data.cursor == null ? null : validId(data.cursor, 'Cursor');
        const { page, nextCursor } = await pagination(db.collection('businesses'), cursor, validLimit(data.limit));
        await authorizeRead(uid);
        return {
          companies: page.map(document => {
            const business = document.data();
            return {
              businessId: document.id,
              name: String(business.name || business.businessName || document.id).slice(0, 160),
              workspaceGeneration: generation(business.workspaceGeneration ?? 0),
              active: business.active === true,
            };
          }),
          nextCursor,
        };
      }
      case 'installations': {
        await authorizeRead(uid);
        const businessId = validId(data.businessId, 'Empresa');
        if (data.cursor != null && (typeof data.cursor !== 'string' || !cursorPattern.test(data.cursor)))
          throw new HttpsError('invalid-argument', 'Cursor da instalação inválido.');
        const companyRef = db.doc('businesses/' + businessId);
        const [business, policySnapshot] = await Promise.all([companyRef.get(), policyRef.get()]);
        if (!business.exists) throw new HttpsError('not-found', 'Empresa não encontrada.');
        const workspaceGeneration = generation(business.data()?.workspaceGeneration ?? 0);
        const query = companyRef.collection('deviceInstallations').where('workspaceGeneration', '==', workspaceGeneration);
        const { page, nextCursor } = await pagination(query, data.cursor, validLimit(data.limit));
        const [currentCompany] = await Promise.all([companyRef.get(), authorizeRead(uid)]);
        if (!currentCompany.exists || (currentCompany.data()?.workspaceGeneration ?? 0) !== workspaceGeneration)
          throw new HttpsError('aborted', 'A geração da empresa mudou. Atualize os dados.');
        const targetVersion = storedPolicy(policySnapshot).policy.targetVersion;
        const companyGrant = await readCompanyGrant(db,businessId,workspaceGeneration);
        const instant = Number(now());
        return {
          businessId, workspaceGeneration, nextCursor, targetVersion: targetVersion || null,
          itemDiscountCentralEnabled: enabledByConfig() && !discountRollout.enabledFor(businessId,workspaceGeneration),
          itemDiscountCompanyGrant: companyGrant,
          installations: await Promise.all(page.map(async document => {
            const record = document.data();
            const lastSeenAt = timestampMillis(record.lastSeenAt);
            return {
              installationId: record.installationId,
              uid: record.uid,
              deviceType: record.deviceType,
              appVersion: record.appVersion,
              updateState: record.updateState,
              capabilities: record.capabilities,
              lastSeenAt: lastSeenAt === null ? null : new Date(lastSeenAt).toISOString(),
              status: classifyDevice({ version: record.appVersion, lastSeenAt }, { targetVersion, now: instant }),
              // Server grant for item discount, kept apart from the version the device reports.
              itemDiscount: await discountCapability.decide({ businessId, generation: workspaceGeneration,
                operationAllowed: true, version: record.appVersion, capabilities: record.capabilities, companyGrant }),
            };
          })),
        };
      }
      default:
        throw new HttpsError('invalid-argument', 'Ação de administração desconhecida.');
    }
  }

  return { report, admin };
}

module.exports = { deviceManagementService, POLICY_PATH, REPORT_INTERVAL_MS, CHANGE_INTERVAL_MS };

