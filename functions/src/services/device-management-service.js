'use strict';

const { createHash } = require('node:crypto');
const { FieldPath, Timestamp } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { operationalPermissions } = require('./operational-commit-service');
const { computeAccess } = require('./subscription-service');
const { couponFirestoreService } = require('./coupon-firestore-service');
const { assertWritable, generation, validId } = require('./workspace-reset-policy');
const {
  normalizePolicy, normalizeVersion, compareVersions, evaluateUpdate, classifyDevice, normalizeCapabilities, updateModeFor,
} = require('./device-release-policy');
const { deviceDiscountCapability } = require('./device-discount-capability');
const rollout = require('./item-discount-rollout');
const { publishedReleaseTracker, effectiveReference } = require('./published-release');
const { MIN_MANAGED_VERSION, supportsManagedDiscount, enabledByConfig, readCompanyGrant, setCompanyGrant } = require('./item-discount-company-grants');
const storePilot = require('./store-pilot-grants');

const POLICY_PATH = 'platformVersionPolicy/current';
const REPORT_INTERVAL_MS = 30 * 60 * 1000;
const CHANGE_INTERVAL_MS = 5 * 60 * 1000;
// A version upgrade reaches the panel almost at once; other changes keep the 5-minute floor.
const VERSION_CHANGE_INTERVAL_MS = 30 * 1000;
const SUMMARY_CAP = 200;
const ALL_COMPANIES = '*';
const groupCursorPattern = /^businesses\/[-A-Za-z0-9_]{3,128}\/deviceInstallations\/[a-f0-9]{64}$/;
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

function isoTime(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function publishedView(published) {
  return {
    version: published?.version || null,
    previousVersion: published?.previousVersion || null,
    observedAt: isoTime(published?.observedAt),
    checkedAt: isoTime(published?.checkedAt),
    checkStatus: published?.checkStatus || null,
  };
}

// Version evidence for item discount: the device says it supports it and runs at least the minimum.
function supportsItemDiscount(record, policy) {
  const minVersion = policy.operations.item_discount?.minVersion;
  return supportsManagedDiscount(record?.appVersion, record?.capabilities) &&
    (!minVersion || compareVersions(record.appVersion, minVersion) >= 0);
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
  // Reads the public site's build identity. Wired in index.js; tests inject a stub or leave it off.
  publishedVersion = null,
} = {}) {
  const policyRef = db.doc(POLICY_PATH);
  const published = publishedReleaseTracker(db, { now: () => Number(now()), fetchVersion: publishedVersion });
  const quietly = async task => { try { return await task(); } catch { return null; } };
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
    return { uid, user, member, profile: { ...user, role: member?.role || user.role }, business: { ...business, id: businessId } };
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
    const { configuredPolicy, operations, nextReportMs, discount } = await db.runTransaction(async tx => {
      const { business, user, member } = await workspaceContext(tx, uid, businessId);
      assertWritable(business, workspaceGeneration);
      const [previousSnapshot, policySnapshot] = await Promise.all([tx.get(installation), tx.get(policyRef)]);
      const { policy: configuredPolicy } = storedPolicy(policySnapshot);
      const legacy = rollout.enabledFor(businessId, workspaceGeneration);
      const companyGrant = legacy ? null : await quietly(() => readCompanyGrant(db, businessId, workspaceGeneration, tx));
      const { has } = operationalPermissions(business, user, member, uid);
      const operationAllowed = has('sales.create') && computeAccess(business.subscription || {}).canMutate;
      const discount = operationAllowed && !legacy && !companyGrant
        ? { allowed: false, reason: 'policy_unavailable' }
        : await discountCapability.decide({ businessId, generation: workspaceGeneration, operationAllowed,
          version: data.appVersion, capabilities: data.capabilities, companyGrant, policySnapshot });
      // The per-operation minimum can force an update. Central enrollment alone must not
      // add a company to the update audience. Keep the existing rule for the legacy pilot.
      const centralAudience = configuredPolicy.updateMode !== 'optional' &&
        (configuredPolicy.updateAudience === 'all' ||
          configuredPolicy.updateScopes.includes(businessId + ':' + workspaceGeneration));
      const sendMinimum = policyEnabled() && Boolean(configuredPolicy.operations.item_discount) &&
        (legacy || (centralAudience && companyGrant?.status === 'enabled'));
      const previous = previousSnapshot.data(), previousTime = timestampMillis(previous?.lastSeenAt);
      const changed = previous?.deviceType !== data.deviceType || previous?.appVersion !== data.appVersion ||
        previous?.updateState !== data.updateState ||
        Object.keys(data.capabilities).some(key => previous?.capabilities?.[key] !== data.capabilities[key]) ||
        Object.keys(previous?.capabilities || {}).length !== Object.keys(data.capabilities).length;
      const upgraded = Boolean(data.appVersion) && previousSnapshot.exists &&
        (!previous?.appVersion || compareVersions(data.appVersion, previous.appVersion) > 0);
      const interval = upgraded ? VERSION_CHANGE_INTERVAL_MS : changed ? CHANGE_INTERVAL_MS : REPORT_INTERVAL_MS;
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
      return {
        configuredPolicy,
        operations: sendMinimum ? configuredPolicy.operations : {},
        discount,
        nextReportMs: write ? REPORT_INTERVAL_MS : Math.max(0, interval - age),
      };
    });
    // Check the public release only after the report's company and generation are validated.
    const release = await quietly(() => published.observe(data.appVersion));
    const reference = effectiveReference(configuredPolicy, release);
    const policy = policyEnabled() ? {
      ...configuredPolicy,
      targetVersion: reference.version,
      updateMode: updateModeFor(configuredPolicy, businessId, workspaceGeneration),
      operations,
    } : normalizePolicy({ targetVersion: reference.version });
    return {
      businessId, workspaceGeneration,
      policy: {
        targetVersion: policy.targetVersion,
        updateMode: policy.updateMode,
        operations: policy.operations,
        itemDiscount: { mode: policy.itemDiscount.mode },
      },
      update: evaluateUpdate(policy, data.appVersion, instant),
      itemDiscountCreationEnabled: discount.allowed,
      itemDiscountAvailabilityReason: discount.reason,
      itemDiscountMinimumVersion: MIN_MANAGED_VERSION,
      nextReportMs,
    };
  }

  async function admin(request) {
    const uid = uidFrom(request), data = request.data || {};
    switch (data.action) {
      case 'store_pilot_grant':
        return db.runTransaction(async tx => {
          await authorizeAdmin(tx, uid);
          return storePilot.setStorePilot({ db, tx, uid, data, now });
        });
      case 'item_discount_grant':
        return db.runTransaction(async tx => {
          await authorizeAdmin(tx,uid);
          return setCompanyGrant({db,tx,uid,data,now});
        });
      case 'policy_get': {
        await authorizeRead(uid);
        // Opening the panel confirms the site's version (at most once per check interval).
        const release = await quietly(() => published.refresh()) || await quietly(() => published.read());
        return db.runTransaction(async tx => {
          await authorizeAdmin(tx, uid);
          const stored = storedPolicy(await tx.get(policyRef));
          // policiesEnabled tells the panel whether devices receive the policy or only observe it.
          return { ...stored, policiesEnabled: policyEnabled(), published: publishedView(release),
            reference: effectiveReference(stored.policy, release) };
        }, { readOnly: true });
      }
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
        const context = data.summary === true ? await summaryContext() : null;
        const companies = await Promise.all(page.map(async document => {
          const business = document.data();
          const company = {
            businessId: document.id,
            name: String(business.name || business.businessName || document.id).slice(0, 160),
            workspaceGeneration: generation(business.workspaceGeneration ?? 0),
            active: business.active === true,
          };
          return context ? { ...company, summary: await companySummary(document, company.workspaceGeneration, context) } : company;
        }));
        await authorizeRead(uid);
        return { companies, nextCursor, ...(context && { targetVersion: context.reference.version }) };
      }
      case 'installations': {
        await authorizeRead(uid);
        if (data.businessId === ALL_COMPANIES) return allInstallations(uid, data);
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
        const [release, companyGrant, names, storePilotGrant] = await Promise.all([
          quietly(() => published.read()), readCompanyGrant(db, businessId, workspaceGeneration),
          userNames(page.map(document => [businessId, document.data().uid])),
          storePilot.readStorePilot(db, businessId, workspaceGeneration),
        ]);
        const reference = effectiveReference(storedPolicy(policySnapshot).policy, release);
        const company = { businessId, name: companyName(currentCompany), workspaceGeneration };
        return {
          businessId, workspaceGeneration, nextCursor, targetVersion: reference.version, referenceSource: reference.source,
          itemDiscountCentralEnabled: enabledByConfig() && !rollout.enabledFor(businessId, workspaceGeneration),
          itemDiscountCompanyGrant: companyGrant,
          itemDiscountMinimumVersion: MIN_MANAGED_VERSION,
          storePilot: { ...storePilotGrant, labels: storePilot.FEATURES, requires: storePilot.REQUIRES },
          installations: await Promise.all(page.map(document =>
            installationView(document.data(), company, reference.version, names, companyGrant, policySnapshot))),
        };
      }
      default:
        throw new HttpsError('invalid-argument', 'Ação de administração desconhecida.');
    }
  }

  function companyName(snapshot) {
    const business = snapshot?.data?.() || {};
    return String(business.name || business.businessName || snapshot?.id || '').slice(0, 160);
  }

  // Display names come from the company's team record (or the user's own profile in that company).
  // Only the name leaves the server: e-mail, phone and role stay out of the panel.
  async function userNames(pairs) {
    const unique = [...new Map(pairs.filter(([businessId, uid]) => businessId && typeof uid === 'string' && uid)
      .map(pair => [pair.join('/'), pair])).values()];
    const names = new Map();
    if (!unique.length) return names;
    const members = await db.getAll(...unique.map(([businessId, uid]) => db.doc(`businesses/${businessId}/members/${uid}`)));
    const missing = [];
    unique.forEach((pair, index) => {
      const name = String(members[index].data()?.name || '').trim().slice(0, 80);
      if (name) names.set(pair.join('/'), name);
      else missing.push(pair);
    });
    if (missing.length) {
      const profiles = await db.getAll(...missing.map(([, uid]) => db.doc('users/' + uid)));
      missing.forEach((pair, index) => {
        const profile = profiles[index].data();
        const name = profile?.businessId === pair[0] ? String(profile.name || '').trim().slice(0, 80) : '';
        if (name) names.set(pair.join('/'), name);
      });
    }
    return names;
  }

  async function installationView(record, company, targetVersion, names, companyGrant, policySnapshot) {
    const lastSeenAt = timestampMillis(record.lastSeenAt);
    return {
      installationId: record.installationId,
      uid: record.uid,
      businessId: company.businessId,
      businessName: company.name,
      userName: names.get(`${company.businessId}/${record.uid}`) || null,
      deviceType: record.deviceType,
      appVersion: record.appVersion,
      updateState: record.updateState,
      capabilities: record.capabilities,
      lastSeenAt: isoTime(lastSeenAt),
      status: classifyDevice({ version: record.appVersion, lastSeenAt }, { targetVersion, now: Number(now()) }),
      // Server grant for item discount, kept apart from the version the device reports.
      itemDiscount: await discountCapability.decide({ businessId: company.businessId, generation: company.workspaceGeneration,
        operationAllowed: true, version: record.appVersion, capabilities: record.capabilities, companyGrant, policySnapshot }),
    };
  }

  // "Todas as empresas": one collection-group page, keeping only installations of each company's
  // current generation. Pages can come back shorter than the limit; the cursor still advances.
  async function allInstallations(uid, data) {
    if (data.cursor != null && (typeof data.cursor !== 'string' || !groupCursorPattern.test(data.cursor)))
      throw new HttpsError('invalid-argument', 'Cursor da instalação inválido.');
    const limit = validLimit(data.limit);
    let query = db.collectionGroup('deviceInstallations').orderBy(FieldPath.documentId());
    if (data.cursor) query = query.startAfter(data.cursor);
    const [snapshot, policySnapshot, release] = await Promise.all([
      query.limit(limit + 1).get(), policyRef.get(), quietly(() => published.read()),
    ]);
    const page = snapshot.docs.slice(0, limit);
    const owned = page.filter(document => document.ref.parent.parent?.parent?.id === 'businesses');
    const ids = [...new Set(owned.map(document => document.ref.parent.parent.id))];
    const companies = new Map(ids.length ? (await db.getAll(...ids.map(id => db.doc('businesses/' + id))))
      .filter(company => company.exists)
      .map(company => [company.id, { businessId: company.id, name: companyName(company),
        workspaceGeneration: generation(company.data()?.workspaceGeneration ?? 0) }]) : []);
    const current = owned.filter(document => {
      const company = companies.get(document.ref.parent.parent.id);
      return company && document.data().workspaceGeneration === company.workspaceGeneration;
    });
    const reference = effectiveReference(storedPolicy(policySnapshot).policy, release);
    const [names, grants] = await Promise.all([
      userNames(current.map(document => [document.ref.parent.parent.id, document.data().uid])),
      Promise.all([...companies.values()].map(async company => [company.businessId,
        await readCompanyGrant(db, company.businessId, company.workspaceGeneration)])),
    ]);
    const grantsByCompany = new Map(grants);
    const installations = await Promise.all(current.map(document => {
      const company = companies.get(document.ref.parent.parent.id);
      return installationView(document.data(), company, reference.version, names, grantsByCompany.get(company.businessId), policySnapshot);
    }));
    await authorizeRead(uid);
    return {
      businessId: ALL_COMPANIES, nextCursor: snapshot.size > limit ? page.at(-1).ref.path : null,
      targetVersion: reference.version, referenceSource: reference.source, installations,
    };
  }

  async function summaryContext() {
    const [policySnapshot, release] = await Promise.all([policyRef.get(), quietly(() => published.read())]);
    const { policy } = storedPolicy(policySnapshot);
    return { policy, reference: effectiveReference(policy, release), instant: Number(now()) };
  }

  // Per-company coverage. A company without active installations is never presumed updated, and the
  // discount is "ready" only when every active installation confirmed support at the minimum version.
  async function companySummary(document, workspaceGeneration, { policy, reference, instant }) {
    const [snapshot, grant] = await Promise.all([
      document.ref.collection('deviceInstallations')
        .where('workspaceGeneration', '==', workspaceGeneration).limit(SUMMARY_CAP + 1).get(),
      readCompanyGrant(db, document.id, workspaceGeneration),
    ]);
    const records = snapshot.docs.slice(0, SUMMARY_CAP).map(item => item.data());
    const counts = { total: records.length, updated: 0, outdated: 0, unknown: 0, inactive: 0, compatible: 0 };
    for (const record of records) {
      const lastSeenAt = timestampMillis(record.lastSeenAt);
      const status = classifyDevice({ version: record.appVersion, lastSeenAt }, { targetVersion: reference.version, now: instant });
      counts[status]++;
      if (lastSeenAt !== null && lastSeenAt <= instant && status !== 'inactive' && supportsItemDiscount(record, policy))
        counts.compatible++;
    }
    const activeCount = counts.total - counts.inactive, truncated = snapshot.size > SUMMARY_CAP;
    const enabled = rollout.enabledFor(document.id, workspaceGeneration) || grant.status === 'enabled';
    const readiness = enabled ? 'enabled' : grant.status === 'paused' ? 'paused' : truncated ? 'unconfirmed' : activeCount === 0 ? 'no_installations'
      : counts.compatible === activeCount ? 'ready' : 'pending';
    return { ...counts, active: activeCount, truncated,
      itemDiscount: { enabled, readiness, scope: `${document.id}:${workspaceGeneration}` } };
  }

  return { report, admin };
}

module.exports = {
  deviceManagementService, POLICY_PATH, REPORT_INTERVAL_MS, CHANGE_INTERVAL_MS, VERSION_CHANGE_INTERVAL_MS,
};


