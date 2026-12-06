'use strict';

const {HttpsError} = require('firebase-functions/v2/https');
const engagementDomain = require('../shared/engagement-domain');
const {validId} = require('./workspace-reset-policy');

// The established operational writer loads these histories by client.
const HISTORY_LIMIT = 300;
const PROGRESS_FIELDS = [
  'pendingProgress', 'confirmedProgress', 'pendingPoints', 'availablePoints',
  'pointsDebt', 'availableRewards', 'redeemedRewards', 'rewardDebt', 'cycleRemainder',
];
const REVIEW = 'O histórico de pontos precisa ser conferido pela loja. Nenhum ponto foi debitado.';
const fail = (code = 'failed-precondition', message = REVIEW) => { throw new HttpsError(code, message); };
const dateMs = value => value?.toMillis?.() ?? (value instanceof Date ? value.getTime() : Date.parse(value));
const whole = value => Number.isSafeInteger(value) && value > 0;
function pathKey(value, label) {
  if (typeof value !== 'string' || !/^[-A-Za-z0-9_:%]{3,220}$/.test(value))
    fail('invalid-argument', label + ' inválido.');
}
const scoped = (row, businessId, generation) =>
  (row.businessId === businessId || (row.businessId == null && generation === 0)) &&
  (row.workspaceGeneration ?? 0) === generation;
const sameDelta = (left, right) => ['points', 'rewards', 'progress'].every(key => left[key] === right[key]);

function readScopedEvents(snapshot, matches, asOf) {
  return snapshot.docs.filter(matches).map(doc => {
    const value = doc.data();
    const created = dateMs(value.createdAt), expires = dateMs(value.expiresAt);
    if (value.id !== doc.id || !value.operationId || !Number.isFinite(created) || created > asOf ||
        (value.expiresAt != null && !Number.isFinite(expires)) ||
        ['points', 'rewards', 'progress'].some(key => !Number.isFinite(value.delta?.[key]))) fail();
    return {
      ...value,
      createdAt: new Date(created).toISOString(),
      ...(value.expiresAt != null ? {expiresAt: new Date(expires).toISOString()} : {}),
    };
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function verifyHistory(events, redemptions) {
  const byId = new Map(events.map(event => [event.id, event]));
  const spent = new Set(), expired = new Set(), confirmed = new Set(), reversed = new Set();
  for (const event of events) {
    const {delta, status, transition} = event;
    if (transition === 'earned') {
      if (event.sourceType !== 'sale' || !event.sourceId || !['pending', 'confirmed'].includes(status) ||
          delta.progress < 0 || delta.points < 0 || delta.rewards !== 0) fail();
    } else if (transition === 'confirmed' || transition === 'reversed') {
      const confirms = transition === 'confirmed';
      const target = confirms ? event.confirmsEventId : event.reversedEventId;
      const original = byId.get(target), seen = confirms ? confirmed : reversed;
      if (original?.transition !== 'earned' || seen.has(target) || !sameDelta(original.delta, delta) ||
          (confirms && (event.sourceType !== 'payment' || status !== 'confirmed' || original.status !== 'pending')) ||
          (!confirms && (event.sourceType !== 'cancellation' || !['confirmed', 'pending'].includes(status)))) fail();
      seen.add(target);
    } else if (transition === 'redeemed') {
      const prior = redemptions.get(event.sourceId);
      if (event.sourceType !== 'redemption' || status !== 'confirmed' || spent.has(event.sourceId) ||
          !prior || prior.status !== 'redeemed' || prior.operationId !== event.operationId ||
          delta.rewards !== -1 || delta.progress !== 0 || delta.points >= 0 || prior.rewardSnapshot?.pointsCost !== -delta.points) fail();
      spent.add(event.sourceId);
    } else if (transition === 'expired') {
      const source = byId.get(event.expiresEventId);
      if (!source || source.status !== 'confirmed' || !['earned', 'confirmed'].includes(source.transition) ||
          event.sourceType !== 'expiration' || status !== 'confirmed' || expired.has(source.id) ||
          event.sourceId !== source.id || !source.expiresAt || dateMs(event.createdAt) < dateMs(source.expiresAt) ||
          delta.rewards !== 0 || delta.progress !== 0 || delta.points >= 0 || -delta.points > source.delta.points) fail();
      // Legacy events record expired points but omit earlier consumption attributed to that lot.
      // The legacy expiry engine can apply that consumption again to a later lot.
      if (-delta.points !== source.delta.points) fail();
      expired.add(source.id);
    } else {
      fail();
    }
  }
  if (spent.size !== redemptions.size) fail();
}

function debitItems(items, totalPoints) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 40 || !whole(totalPoints))
    fail('invalid-argument', 'Itens ou total do resgate inválidos.');
  const lines = items.map(item => {
    const {productId, variantId = null, quantity, unitPoints, pointsCost, catalogItemId, name, offerRevision} = item || {};
    validId(productId, 'Produto');
    if (variantId !== null) validId(variantId, 'Variação');
    pathKey(catalogItemId, 'Item');
    if (!whole(quantity) || quantity > 999 || !whole(unitPoints) || !whole(pointsCost) || pointsCost !== quantity * unitPoints ||
        typeof name !== 'string' || !name.trim() || name.length > 300 ||
        !(whole(offerRevision) || typeof offerRevision === 'string' && offerRevision.length > 0 && offerRevision.length <= 128))
      fail('invalid-argument', 'Item do resgate inválido.');
    return {productId, variantId, quantity, unitPoints, pointsCost, catalogItemId, name, offerRevision};
  });
  if (new Set(lines.map(item => item.catalogItemId)).size !== lines.length ||
      lines.reduce((sum, item) => sum + item.pointsCost, 0) !== totalPoints)
    fail('invalid-argument', 'Itens não correspondem ao total do resgate.');
  return lines;
}

async function readLoyaltyLedger(tx, root, {campaign, clientId, at, workspaceGeneration}) {
  const businessId = root.id, campaignId = validId(campaign?.id, 'Campanha');
  validId(clientId, 'Cliente');
  const cutoff = dateMs(at);
  if (!Number.isFinite(cutoff) || !Number.isSafeInteger(workspaceGeneration) || workspaceGeneration < 0 ||
      !scoped(campaign, businessId, workspaceGeneration)) fail();
  const asOf = new Date(cutoff).toISOString();
  const data = {campanhas: [campaign], progressosCampanha: [], eventosCampanha: []};
  const engine = engagementDomain(data, {businessId, at: asOf}).campaigns;
  if (engine.normalizeCampaign(campaign).type !== 'points') fail();

  const progresses = root.collection('campaignProgress'), eventRefs = root.collection('campaignEvents');
  const redemptionRefs = root.collection('campaignRedemptions');
  const progressRef = progresses.doc(engine.progressId(campaignId, clientId));
  const byClient = collection => collection.where('clientId', '==', clientId).limit(HISTORY_LIMIT + 1);
  const [doc, progressRows, eventRows, redemptionRows] = await Promise.all([
    tx.get(progressRef), tx.get(byClient(progresses)), tx.get(byClient(eventRefs)), tx.get(byClient(redemptionRefs)),
  ]);
  if ([progressRows, eventRows, redemptionRows].some(rows => rows.size > HISTORY_LIMIT)) fail('resource-exhausted');

  function matches(row) {
    const value = row.data();
    if (value?.campaignId !== campaignId) return false;
    if (value.clientId !== clientId || !scoped(value, businessId, workspaceGeneration)) fail();
    return true;
  }

  const progress = doc.data();
  const progressIds = progressRows.docs.filter(matches).map(row => row.id);
  if (progressIds.some(id => id !== progressRef.id) || progressIds.length !== Number(doc.exists) ||
      doc.exists && (!matches(doc) || progress.id !== doc.id || !Number.isSafeInteger(progress.version) ||
        progress.version < 0 || !Number.isFinite(progress.availablePoints) || !Number.isFinite(progress.pendingPoints) ||
        Object.values(progress.ledgerBaseline || {}).some(value => value !== 0))) fail();

  const events = readScopedEvents(eventRows, matches, cutoff);
  const redemptions = new Map(redemptionRows.docs.filter(matches).map(row => {
    const value = row.data();
    if (value.id !== row.id) fail();
    return [row.id, value];
  }));
  verifyHistory(events, redemptions);
  if (!progress && events.length) fail();
  if (progress) data.progressosCampanha.push(progress);
  data.eventosCampanha = [...events];
  const before = engine.projectionState(data, campaign, clientId, businessId);
  if (progress && PROGRESS_FIELDS.some(key => before[key] !== (progress[key] ?? 0))) fail();

  const expirations = engine.expirePoints(data, asOf);
  // Apply the same historical proof to the preview: do not create a partial
  // expiration that the next query cannot safely reconcile.
  if (expirations.length) verifyHistory(data.eventosCampanha, redemptions);
  const current = engine.projectionState(data, campaign, clientId, businessId);
  // A change to expiry settings must not revive a lot with an expiry already attached.
  if (!engine.normalizeCampaign(campaign).rule.pointsExpirationDays &&
      events.some(event => event.status === 'confirmed' && event.delta.points > 0 && event.expiresAt &&
        dateMs(event.expiresAt) <= cutoff && ['earned', 'confirmed'].includes(event.transition))) fail();
  const wallet = Object.freeze({availablePoints: current.availablePoints, pendingPoints: current.pendingPoints, asOf});
  let committed = false;

  function planDebit({orderId, operationId, spaceId, items, totalPoints, stockMovementIds, actorUid}) {
    const lines = debitItems(items, totalPoints);
    validId(orderId, 'Pedido');
    pathKey(operationId, 'Identificador da operação');
    validId(spaceId, 'Espaço');
    validId(actorUid, 'Operador');
    if (campaign.spaceId && campaign.spaceId !== spaceId) fail('permission-denied', 'Campanha de outro espaço.');
    if (!Array.isArray(stockMovementIds) || stockMovementIds.length !== lines.length ||
        new Set(stockMovementIds).size !== lines.length)
      fail('invalid-argument', 'Movimentos de estoque do resgate inválidos.');
    stockMovementIds.forEach(id => pathKey(id, 'Movimento de estoque'));
    if (wallet.availablePoints < totalPoints) fail('failed-precondition', 'Pontos confirmados insuficientes.');
    if (eventRows.size + expirations.length + 1 > HISTORY_LIMIT || redemptionRows.size + 1 > HISTORY_LIMIT)
      fail('resource-exhausted');

    const id = `${campaignId}:${clientId}:redemption:${operationId}`;
    if (redemptions.has(id) || [...redemptions.values()].some(row => row.onlineRedemptionOrderId === orderId))
      fail('already-exists', 'Este resgate já possui um registro.');
    const scope = {schemaVersion: engine.VERSION, engineVersion: engine.VERSION, businessId, workspaceGeneration, campaignId, clientId};
    const rewardId = 'online-order';
    const redemption = {
      ...scope, id, operationId, spaceId, onlineRedemptionOrderId: orderId, actorUid,
      rewardId, rewardSnapshot: {
        id: rewardId, type: 'product', name: lines.length === 1 ? lines[0].name : 'Produtos do resgate online',
        quantity: lines.reduce((sum, item) => sum + item.quantity, 0), pointsCost: totalPoints,
        productId: lines.length === 1 ? lines[0].productId : null,
        variantId: lines.length === 1 ? lines[0].variantId : null,
      },
      items: lines, stockMovementId: stockMovementIds.length === 1 ? stockMovementIds[0] : null,
      stockMovementIds: [...stockMovementIds], status: 'redeemed', createdAt: asOf,
    };
    const debit = {
      ...scope, id: engine.eventId(campaignId, clientId, 'redemption', id, 'redeemed'), operationId,
      spaceId, onlineRedemptionOrderId: orderId, actorUid, sourceType: 'redemption', sourceId: id,
      transition: 'redeemed', status: 'confirmed', delta: {progress: 0, points: -totalPoints, rewards: -1}, createdAt: asOf,
    };
    const plannedData = {...data, progressosCampanha: [...data.progressosCampanha], eventosCampanha: [...data.eventosCampanha, debit]};
    const next = engine.rebuildProgress(plannedData, campaignId, clientId, businessId);
    if (next.availablePoints !== Number((wallet.availablePoints - totalPoints).toFixed(4)) ||
        next.pendingPoints !== wallet.pendingPoints) fail();

    return {redemption: structuredClone(redemption), commit() {
      if (committed) fail('already-exists', 'Resgate já preparado nesta transação.');
      committed = true;
      for (const event of expirations)
        tx.create(eventRefs.doc(event.id), {...event, businessId, workspaceGeneration});
      tx.create(eventRefs.doc(debit.id), debit);
      tx.create(redemptionRefs.doc(id), redemption);
      tx.set(progressRef, {...next, workspaceGeneration});
    }};
  }

  return {wallet, events, planDebit};
}

module.exports = {readLoyaltyLedger};
