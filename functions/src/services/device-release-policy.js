'use strict';

const UPDATE_MODES = new Set(['optional', 'automatic', 'required']);
// Automatic and required updates reach only the selected companies unless the master picks "all".
const UPDATE_AUDIENCES = new Set(['selected', 'all']);
const FEATURE_MODES = new Set(['inherit', 'disabled', 'pilot', 'selected', 'compatible', 'general']);
const CAPABILITIES = ['item_discount', 'device_management'];
const INACTIVE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const SCOPE = /^[-a-zA-Z0-9_]{3,128}:(0|[1-9]\d{0,15})$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizeVersion(value) {
  if (typeof value !== 'string' || !/^\d{3}(?:\.(?:0|[1-9]\d{0,5})){0,2}$/.test(value)) return null;
  return value;
}

function compareVersions(left, right) {
  if (!normalizeVersion(left) || !normalizeVersion(right)) return null;
  const a = left.split('.').map(Number), b = right.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

function normalizeCapabilities(value) {
  return Object.fromEntries(CAPABILITIES.map(capability => [capability, value?.[capability] === true]));
}

function validScope(value) {
  if (typeof value !== 'string') return false;
  const entry = SCOPE.exec(value);
  return Boolean(entry && Number.isSafeInteger(Number(entry[1])));
}

function normalizeDeadline(value) {
  if (typeof value !== 'string' || !ISO_DATE_TIME.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const parsed = new Date(time).toISOString();
  return parsed.slice(0, 19) === value.slice(0, 19) ? parsed : null;
}

function normalizePolicy(raw, {strict = false} = {}) {
  const requireValid = (valid, message) => {
    if (strict && !valid) throw new RangeError(message);
  };
  requireValid(raw === undefined || record(raw), 'Política de versão inválida.');
  const input = record(raw) ? raw : {};
  const targetVersion = normalizeVersion(input.targetVersion);
  requireValid(input.targetVersion == null || targetVersion, 'Versão de destino inválida.');
  requireValid(input.updateMode === undefined || UPDATE_MODES.has(input.updateMode), 'Modo de atualização inválido.');

  const operations = {};
  requireValid(input.operations === undefined || record(input.operations), 'Política de operação inválida.');
  if (record(input.operations)) {
    requireValid(Object.keys(input.operations).every(key => key === 'item_discount'), 'Operação incompatível com esta política.');
    const item = input.operations.item_discount;
    if (item !== undefined) {
      const minVersion = normalizeVersion(item?.minVersion);
      const deadlineAt = normalizeDeadline(item?.deadlineAt);
      requireValid(record(item) && minVersion, 'Versão mínima de desconto inválida.');
      requireValid(item?.deadlineAt == null || deadlineAt, 'Prazo de atualização inválido.');
      if (minVersion) operations.item_discount = {minVersion, deadlineAt};
    }
  }

  requireValid(input.updateAudience === undefined || UPDATE_AUDIENCES.has(input.updateAudience), 'Alcance da atualização inválido.');
  requireValid(input.updateScopes === undefined || (Array.isArray(input.updateScopes) && input.updateScopes.every(validScope)),
    'Os escopos da atualização precisam identificar empresa e geração.');
  const updateScopes = Array.isArray(input.updateScopes) ? [...new Set(input.updateScopes.filter(validScope))] : [];

  const feature = record(input.itemDiscount) ? input.itemDiscount : {};
  requireValid(input.itemDiscount === undefined || record(input.itemDiscount), 'Política de desconto inválida.');
  requireValid(feature.mode === undefined || FEATURE_MODES.has(feature.mode), 'Modo de liberação inválido.');
  requireValid(feature.scopes === undefined || (Array.isArray(feature.scopes) && feature.scopes.every(validScope)),
    'Os escopos precisam identificar empresa e geração.');
  const scopes = Array.isArray(feature.scopes) ? [...new Set(feature.scopes.filter(validScope))] : [];

  return {
    targetVersion,
    updateMode: UPDATE_MODES.has(input.updateMode) ? input.updateMode : 'optional',
    updateAudience: UPDATE_AUDIENCES.has(input.updateAudience) ? input.updateAudience : 'selected',
    updateScopes,
    operations,
    itemDiscount: {mode: FEATURE_MODES.has(feature.mode) ? feature.mode : 'inherit', scopes},
  };
}

function millis(value) {
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function evaluateUpdate(policy, version, now = Date.now()) {
  const currentVersion = normalizeVersion(version);
  const order = compareVersions(currentVersion, policy.targetVersion);
  const operations = {};
  const rule = policy.operations.item_discount;
  if (rule) {
    const comparison = compareVersions(currentVersion, rule.minVersion);
    let status = 'unknown';
    if (comparison !== null) {
      if (comparison >= 0) status = 'supported';
      else status = rule.deadlineAt && millis(now) < Date.parse(rule.deadlineAt) ? 'grace' : 'required';
    }
    operations.item_discount = {...rule, status};
  }
  return {
    mode: policy.updateMode,
    targetVersion: policy.targetVersion,
    currentVersion,
    status: order === null ? 'unknown' : order < 0 ? 'available' : 'current',
    operations,
  };
}

function featureDecision(policy, {businessId, generation, existingAllowed, version, capabilities,
  operationAllowed, compatibleCompany, now = Date.now()} = {}) {
  // A build or installation report is eligibility evidence for the UI. It cannot
  // supply the operational grant or satisfy the authoritative writer.
  if (operationAllowed !== true) return {allowed: false, reason: 'permission_denied'};
  if (existingAllowed !== true) return {allowed: false, reason: 'server_scope_required'};

  const {mode, scopes} = policy.itemDiscount;
  if (mode === 'disabled') return {allowed: false, reason: 'feature_disabled'};
  const scope = `${businessId}:${generation}`;
  if ((mode === 'pilot' || mode === 'selected') && (!validScope(scope) || !scopes.includes(scope)))
    return {allowed: false, reason: 'outside_selected_scope'};
  if ((mode === 'compatible' || mode === 'general') && compatibleCompany !== true)
    return {allowed: false, reason: 'company_unverified'};

  const rule = evaluateUpdate(policy, version, now).operations.item_discount;
  if (rule?.status === 'required') return {allowed: false, reason: 'update_required'};
  if (rule?.status === 'unknown' || ((mode !== 'inherit' || rule) && capabilities?.item_discount !== true))
    return {allowed: false, reason: 'compatibility_unconfirmed'};
  return {allowed: true, reason: 'enabled'};
}

// Mode a company actually receives: outside the selected audience every device stays optional.
function updateModeFor(policy, businessId, generation) {
  if (policy.updateMode === 'optional' || policy.updateAudience === 'all') return policy.updateMode;
  return policy.updateScopes.includes(`${businessId}:${generation}`) ? policy.updateMode : 'optional';
}

function classifyDevice(device, {targetVersion, now = Date.now(), inactiveAfterMs = INACTIVE_AFTER_MS} = {}) {
  const age = millis(now) - millis(device?.lastSeenAt);
  if (!Number.isFinite(age) || age < 0) return 'unknown';
  if (age >= inactiveAfterMs) return 'inactive';
  const comparison = compareVersions(device?.version, targetVersion);
  if (comparison === null) return 'unknown';
  return comparison < 0 ? 'outdated' : 'updated';
}

module.exports = {normalizePolicy, normalizeVersion, compareVersions, normalizeCapabilities,
  evaluateUpdate, featureDecision, classifyDevice, updateModeFor};
