import { auth, db, PROJECT_ID } from "./firebase-config.js";
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  runTransaction,
  serverTimestamp,
  setDoc,
} from "./workspace-firestore.js";
import { createFirestoreRepository, renewalReadSpaces } from "./firestore-repository.js?v=24226-lote";
import {
  normalizeFirestoreData,
  sanitizeForFirestore,
} from "./firestore-utils.js";
import { setUsageScreen, usageCounters, usageSnapshot } from "./usage-monitor.js";
import '../integrity.js?v=24241-sobras';
import '../sync-findings.js?v=24241-sobras';
import '../export-center.js?v=24210-estab';
import {prepareProductImportFence} from './product-import-fence.js';

// Compatibility API for synchronous domain code; backed by structured IDB rows.
// All durable boundaries below await DB.flush before upload/success/cursor advance.
const localStorage = window.DB.businessCache.keyValue;
let lastFullPullForAudit = null;

const LEGACY_QUEUE_KEY = "adiFestaFirestoreQueue_v1",
  PULL_TTL_MS = 300000,
  PROFILE_TTL_MS = 300000,
  CANONICAL_CLIENT_TTL_MS = 120000,
  CLIENT_PROJECTION_EPOCH = 2,
  CLIENT_PROJECTION_CHECK_TTL_MS = 24 * 60 * 60 * 1000,
  MAX_WRITES = 350,
  PAYLOAD_VERSION = 4,
  DEVICE_ID_KEY = "adiFestaDeviceId";
const SOURCES = {
  clients: { key: "clientes" },
  products: { key: "produtos" },
  productFinancials: { key: "productFinancials" },
  productVariants: { key: "variacoesProdutos" },
  variantFinancials: { key: "variantFinancials" },
  sales: { key: "vendas" },
  saleFinancials: { key: "saleFinancials" },
  payments: { key: "pagamentos" },
  balanceAdjustments: {
    key: "movimentacoes",
    filter: (item) => item.tipo === "ajuste_saldo",
  },
  stockMovements: { key: "movimentacoesEstoque" },
  stockMovementFinancials: { key: "stockMovementFinancials" },
  campaigns: { key: "campanhas" },
  campaignProgress: { key: "progressosCampanha" },
  rewards: { key: "recompensas" },
  campaignEvents: { key: "eventosCampanha" },
  campaignRedemptions: { key: "resgatesCampanha" },
  paymentAllocations: { key: "alocacoesPagamento" },
  customerSubscriptions: { key: "customerSubscriptions" },
  customerSubscriptionEvents: { key: "customerSubscriptionEvents" },
  charges: { key: "cobrancas" },
  messageHistory: { key: "messageHistory" },
  messageTemplates: { key: "messageTemplates" },
  messageSequences: { key: "messageSequences" },
  clientContacts: { key: "contatosCliente" },
  customerSegments: { key: "segmentosClientes" },
  visits: { key: "visitas" },
  catalogOrders: { key: "catalogOrders" },
};
const QUEUE_ENTITY_ALIASES = {
  clientes: "clients",
  produtos: "products",
  variacoesProdutos: "productVariants",
  vendas: "sales",
  pagamentos: "payments",
  ajustesSaldo: "balanceAdjustments",
  movimentacoesEstoque: "stockMovements",
  campanhas: "campaigns",
  eventosCampanha: "campaignEvents",
  resgatesCampanha: "campaignRedemptions",
  alocacoesPagamento: "paymentAllocations",
  renovacoesCliente: "customerSubscriptions",
  eventosRenovacao: "customerSubscriptionEvents",
  cobrancas: "charges",
  contatosCliente: "clientContacts",
  pedidos: "catalogOrders",
  configuracoes: "settings",
};
// Produtos continuam em tempo real porque participam diretamente do caixa.
// Clientes usam o sinal central e pull incremental por updatedAt, preservando
// a atualização entre aparelhos sem escutar a coleção inteira.
const REALTIME_NAMES = new Set(["products", "productFinancials", "settings"]);
const IDEMPOTENT_EVENT_NAMES = new Set([
  "sales",
  "payments",
  "balanceAdjustments",
  "stockMovements",
  "rewards",
  "campaignEvents",
  "campaignRedemptions",
  "paymentAllocations",
  "customerSubscriptionEvents",
  "messageHistory",
  "messageSequences",
  "clientContacts",
]);
const CLOUD_NAMES = [...Object.keys(SOURCES), "settings"];
const SIGNAL_NAMES = [...CLOUD_NAMES, "businessProfile", "userProfile"];
const RENEWAL_READ_NAMES = new Set(["customerSubscriptions","customerSubscriptionEvents"]);
const renewalCatalogPending = () => window.BusinessContext?.get?.().role!=="owner"&&
  window.SpaceContext?.snapshot?.().loaded===false;
function canPullSource(name) {
  if(window.OperationalReadPolicy?.handles?.(name)&&!window.OperationalReadPolicy.allowedRead(name))return false;
  const has = window.TeamAccess?.has;
  if (typeof has !== "function") return true;
  if (["products", "productVariants"].includes(name)) return has("products.view");
  if (name === "clients") return has("customers.view");
  if (name === "messageHistory" && has("customers.view") && has("customers.edit")) return true;
  if (name === "sales") return window.TeamAccess?.canReadOperationalSales?.() ?? (has("sales.create") || has("sales.viewAll"));
  if (name === "catalogOrders") return has("sales.viewAll");
  if (name === "stockMovements") return has("inventory.view");
  if (["productFinancials", "variantFinancials", "stockMovementFinancials"].includes(name))
    return has("cost.view");
  if (name === "saleFinancials") return has("cost.view") || has("profit.view");
  if (["payments", "balanceAdjustments", "charges", "paymentAllocations"].includes(name))
    return has("financial.view") || has("customers.receiveDebt") || has("customers.adjustBalance");
  if (["campaigns", "campaignProgress", "rewards", "campaignEvents", "campaignRedemptions", "paymentAllocations", "customerSubscriptions", "customerSubscriptionEvents", "messageHistory", "messageTemplates", "messageSequences", "clientContacts", "catalogOrders"].includes(name))
    return has("sales.create") || has("reports.view");
  if (["customerSegments", "visits", "customerMetrics", "customerMonthlyMetrics"].includes(name))
    return has("reports.view");
  return name === "settings";
}
// O boot precisa apenas dos dados que alimentam o dashboard. As demais
// coleções continuam chegando pelo sinal incremental ou por sincronização
// manual, sem varrer todo o histórico de uma conta nova no dispositivo.
const DEFAULT_PULL_NAMES = [
    "catalogOrders",
    "clients",
    "sales",
    "productFinancials",
    "variantFinancials",
    "saleFinancials",
    "stockMovementFinancials",
    "payments",
    "campaigns",
    "campaignProgress",
    "rewards",
    "campaignEvents",
    "campaignRedemptions",
    "paymentAllocations",
  ],
  INITIAL_FULL_NAMES = new Set(["clients", "campaigns"]),
  INITIAL_RECENT_LIMITS = {
    sales: 200,
    payments: 200,
    campaignProgress: 100,
    rewards: 100,
    campaignEvents: 200,
    campaignRedemptions: 100,
    paymentAllocations: 200,
    balanceAdjustments: 100,
    stockMovements: 100,
    charges: 100,
    messageHistory: 100,
    messageSequences: 50,
    clientContacts: 100,
    customerSegments: 100,
    visits: 50,
    catalogOrders: 100,
  };
const AUDIT_NAMES = [
    "products",
    "productVariants",
    "clients",
    "sales",
    "payments",
    "balanceAdjustments",
  ],
  FINANCIAL_AUDIT_NAMES = new Set([
    "sales",
    "payments",
    "balanceAdjustments",
  ]);
const repositories = Object.fromEntries(
    CLOUD_NAMES.map((name) => [name, createFirestoreRepository(name)]),
  ),
  financialEffectsRepository = createFirestoreRepository("balanceEvents"),
  activityEventsRepository = createFirestoreRepository("activityEvents"),
  syncSignalRepository = createFirestoreRepository("syncMetadata"),
  syncSessionId = crypto.randomUUID();
let currentUser = null,
  syncSessionGeneration = 0,
  originalAlter = null,
  applyingCloud = false,
  processingPromise = null,
  automaticSyncPromise = null,
  manualSyncPromise = null,
  autoTimer = null,
  quickTimer = null,
  queueRetryTimer = null,
  queueRetryWakes = new Map(),
  queueWriteSequence = 0,
  syncConnectionAttempts = 0,
  unsubscribers = [],
  subscribers = new Set(),
  lastError = "",
  lastErrorCode = "",
  currentPath = "",
  lastUserValidationAt = 0,
  lastPullAt = 0,
  cloudPaused = false,
  readOnlyMode = false,
  signalPullTimer = null,
  cloudReadController = null,
  cloudReadRestartTimer = null,
  signalCollections = new Set(),
  signalVersions = new Map(),
  canonicalClientSnapshots = new Map(),
  listenerRegistry = new Map(),
  lastDataAuditRaw = null,
  activityEventsCursor = null,
  activityEventsHasMore = false,
  activitySubscriptionGeneration = 0;
const state = {
  authReady: false,
  status: navigator.onLine ? "idle" : "offline",
  message: navigator.onLine
    ? "Sincronização automática pronta"
    : "Offline — salvo no aparelho",
  progress: 0,
  testPassed: false,
  lastSync: "",
  lastAttempt: "",
  lastCompleteSync: "",
  cloudCounts: {},
  activeListeners: 0,
  userProfile: null,
  businessDocument: false,
  businessOwnerId: "",
  ownerMatches: false,
  sent: 0,
  received: 0,
  comparison: null,
  hydrated: false,
  listenerConnected: false,
  cloudNewest: {},
  cloudFinancial: {},
  snapshotMetadata: {},
  clientProjection: null,
  dataAudit: null,
  syncFailure: null,
  syncFailureHistory: [],
  sessionTrace: [],
  syncTrace: [],
  integrityStatus: "not_checked",
  integrityFailure: null,
  integrityDeferredReason: "",
};

// Bounded diagnostics: never include document payloads, emails or credentials.
function traceSync(stage, detail = {}) {
  const entry = { stage, at: new Date().toISOString(), ...detail };
  state.syncTrace = [...state.syncTrace.slice(-39), entry];
  if (window.__VECONI_DEV__ || ["localhost", "127.0.0.1"].includes(location.hostname)) console.info("[SYNC]", entry);
}
async function syncStep(stage, operation, detail = {}) {
  const readScopeToken=captureCloudReadScope();
  const metric = stage === "downloading_changes" ? "sync.pull" :
    stage === "persisting_cloud_snapshot" ? "sync.apply" : null;
  const end = metric && window.VeconiPerformance?.begin(metric);
  traceSync(stage, detail);
  try {
    const result = await operation();
    assertCloudReadScope(readScopeToken);
    traceSync(`${stage}:completed`, detail);
    return result;
  } catch (error) {
    if(readScopeToken!==captureCloudReadScope())throw Object.assign(Error('A sessão mudou durante a operação. A fila original foi preservada.'),{code:'sync-session-retired'});
    if (!error.syncDetail) error.syncDetail = {
      stage, ...detail, code: error.code || (error.name === "QuotaExceededError" ? (detail.service === "IndexedDB" ? "indexeddb-quota" : "local-storage-quota") : errorCode(error) || error.name || "unknown"),
      message: String(error.technicalMessage || error.message || "Falha sem mensagem").slice(0, 600),
      exception: error.name || "Error", at: new Date().toISOString(),
      ...(error.storageDetail ? {storage: error.storageDetail} : {}),
    };
    throw error;
  } finally { if (end) end(); }
}
function writeSyncTime(key, value) {
  try { localStorage.setItem(key, value); }
  catch (error) {
    // Status metadata is not business data; don't fail a completed transfer for it.
    traceSync("status_timestamp_not_persisted", { service: "IndexedDB", code: error.code || error.name || "storage-error" });
  }
}
function readSyncTime(key, legacyKey = "") {
  try { return localStorage.getItem(key) || (legacyKey ? localStorage.getItem(legacyKey) : "") || ""; }
  catch { return ""; }
}

const now = () => new Date().toISOString();
const activeBusinessId = () => {
  const id = String(
    state.userProfile?.businessId ||
      window.FirebaseSession?.profile?.businessId ||
      "",
  ).trim();
  if (!id)
    throw Object.assign(new Error("O perfil não possui um negócio válido."), {
      code: "failed-precondition",
    });
  return id;
};
const errorCode = (error) =>
  String(error?.code || "").replace(/^(?:firestore|functions)\//, "");
// Fase 1: stable rejection reasons live in functions/src/shared/sync-rejection.js
// (globalThis.VeconiSyncRejection). The server keeps code and text unchanged and adds
// details.reason; decisions prefer the stored reason and fall back to the exact
// legacy text when the packet (or the cached app) predates reasons.
const friendlyError = (error) =>
  ({
    "local-storage-quota": "Não foi possível atualizar o armazenamento local da VECONI. Veja os detalhes da sincronização.",
    "indexeddb-quota": "Não foi possível atualizar o armazenamento local da VECONI. Os dados já salvos foram preservados.",
    "indexeddb-write-failed": "Não foi possível atualizar o armazenamento local da VECONI. Tente novamente sem fechar o aplicativo.",
    "local-cache-conflict": "Os dados locais mudaram em outra aba. Feche a outra aba e reabra a VECONI antes de continuar.",
    "permission-denied": "Seu usuário não possui permissão.",
    unavailable: "A nuvem está temporariamente indisponível.",
    "deadline-exceeded": "A nuvem demorou demais para responder.",
    "resource-exhausted":
      "O limite temporário do Firebase foi atingido. As alterações continuam na fila.",
    unauthenticated: "Sua sessão expirou.",
    "network-request-failed": "Sem conexão com a internet.",
    "failed-precondition":
      "A sincronização ainda não está pronta neste aparelho.",
    "invalid-argument": "Uma alteração contém dados inválidos.",
    "financial-composite-incomplete":
      "Venda sincronizada, mas o saldo do cliente precisa de correção.",
    "financial-reconciliation-required":
      "Venda sincronizada, mas o saldo do cliente precisa de correção.",
  })[error.code || (error?.name === "QuotaExceededError" ? "local-storage-quota" : errorCode(error))] || "Não foi possível sincronizar agora. Veja os detalhes técnicos no painel da nuvem.";
const permissionSignature = () => {
  const context = window.BusinessContext?.get?.() || {}, permissions = [...(context.permissions || [])].sort().join("|");
  let hash = 2166136261;
  for (const char of permissions) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(36);
};
const namespace = () => [
  state.userProfile?.businessId || "__signed_out__",
  currentUser?.uid || "anonymous",
  permissionSignature(),
  ...(window.DB?.getWorkspaceGeneration?.()>0?[`generation:${window.DB.getWorkspaceGeneration()}`]:[]),
].join(":");
const queueKey = () => `adiFesta:${namespace()}:syncQueue`;
const pullStateKey = () => `adiFesta:${namespace()}:incrementalPull`;
const lastSyncKey = () => `adiFesta:${namespace()}:lastSync`;
const lastAttemptKey = () => `adiFesta:${namespace()}:lastSyncAttempt`;
const lastCompleteKey = () => `adiFesta:${namespace()}:lastCompleteSync`;
const signalVersionKey = () => `adiFesta:${namespace()}:syncSignalVersions`;
const deviceId = ({diagnostic = false} = {}) => {
  if (diagnostic && window.DB?.businessCache?.ready?.() === false) return null;
  let value = localStorage.getItem(DEVICE_ID_KEY);
  if (!value) {
    value = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, value);
  }
  return value;
};
const stableLegacyOperationId = (item = {}) => {
  if (item.operationId) return String(item.operationId);
  if (item.queueId) return `legacy:${String(item.queueId)}`;
  const source = JSON.stringify({
    businessId: item.businessId || "",
    entityType: item.entityType || "",
    entityId: item.entityId || "",
    createdAt: item.createdAtLocal || item.createdAt || "",
    writes: (item.payload?.writes || []).map((write) => ({
      entityType: write.entityType || write.collection || "",
      entityId: write.entityId || write.id || "",
      operation: write.operation || "update",
    })),
  });
  let hash = 2166136261;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `legacy:${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const queueSubtype = (item = {}) => {
  const kind = String(item.payload?.eventKind || "");
  if (kind && !["simple", "legacy"].includes(kind)) return kind;
  const names = new Set(
    (item.payload?.writes || []).map((write) => write.entityType),
  );
  if (names.has("payments")) return "payment_received";
  if (names.has("balanceAdjustments")) return "balance_adjustment";
  if (names.has("sales")) return kind || "simple";
  if (names.has("messageHistory")) return "message_history";
  if (names.has("clientContacts")) return "customer_contact";
  if (names.has("stockMovements")) return "stock_movement";
  return kind || "simple";
};
const roundedMoney = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(2)) : Number.NaN;
};
const financialVersionOf = (client = {}) =>
  Math.max(0, Number(client.financialVersion || 0));
function canonicalCreditSaleData(saleData, effect, remoteClient, localClient = {}) {
  const client = remoteClient || localClient,
    balanceBefore = roundedMoney(client.saldo || 0);
  return {
    ...saleData,
    saldoAnterior: balanceBefore,
    saldoAtual: roundedMoney(balanceBefore + Number(effect.balanceDelta)),
    financialVersionAnterior: financialVersionOf(client),
  };
}
const sameFinancialMoney = (left, right) =>
  Math.abs(roundedMoney(left) - roundedMoney(right)) < 0.005;
const evaluatePaymentConcurrency = (input) => {
  const evaluator = window.FinancialConcurrency?.evaluatePaymentConcurrency;
  if (typeof evaluator !== "function")
    throw Object.assign(
      new Error("A validação financeira desta versão não foi carregada."),
      { code: "payment-concurrency-evaluator-unavailable" },
    );
  return evaluator(input);
};
const balanceEffectId = (type, sourceId) =>
  `${type}:${String(sourceId || "").replaceAll("/", "_")}`;
const legacyReconciliationOperationId = (saleId) =>
  `legacy_reconciliation:${String(saleId || "").replaceAll("/", "_")}`;
function financialEffectFromWrites(
  writes = [],
  businessId,
  operationId,
  eventKind = "simple",
) {
  const sale = writes.find((write) => {
      if (write.entityType !== "sales") return false;
      const current = { ...(write.before || {}), ...(write.data || {}) },
        isUndo = Boolean(write.data?.deletedAt || write.data?.active === false),
        isCredit = current.formaPagamento === "fiado" || current.status === "fiado";
      return isCredit && (write.operation === "create" || isUndo);
    }),
    payment = writes.find(
      (write) =>
        write.entityType === "payments" && write.operation === "create",
    ),
    adjustment = writes.find(
      (write) =>
        write.entityType === "balanceAdjustments" &&
        write.operation === "create",
    );
  let source = null,
    type = "",
    customerId = "",
    amount = 0,
    delta = 0;
  if (sale) {
    const original = sale.before || {},
      current = { ...original, ...(sale.data || {}) },
      isUndo = Boolean(sale.data?.deletedAt || sale.data?.active === false),
      isCredit = current.formaPagamento === "fiado" || current.status === "fiado";
    if (isCredit && (sale.operation === "create" || isUndo)) {
      source = sale;
      type = isUndo ? "credit_sale_reversal" : "credit_sale";
      customerId = String(current.clienteId || current.customerId || "");
      amount = Math.abs(
        roundedMoney(current.valorFinal ?? current.valorTotal ?? 0),
      );
      delta = isUndo ? amount : -amount;
    }
  }
  if (!source && payment) {
    source = payment;
    type = "payment_received";
    customerId = String(
      payment.data?.clienteId || payment.data?.customerId || "",
    );
    amount = Math.abs(roundedMoney(payment.data?.valor ?? payment.data?.amount));
    delta = amount;
  }
  if (!source && adjustment) {
    source = adjustment;
    type = "balance_adjustment";
    customerId = String(
      adjustment.data?.clienteId || adjustment.data?.customerId || "",
    );
    delta = roundedMoney(
      Number(adjustment.data?.saldoNovo || 0) -
        Number(adjustment.data?.saldoAnterior || 0),
    );
    amount = Math.abs(delta);
  }
  if (!source || !customerId || !amount || !delta) return null;
  const sourceId = String(source.entityId || ""),
    id = balanceEffectId(type, sourceId);
  return {
    id,
    operationId: String(operationId),
    idempotencyKey: id,
    businessId,
    customerId,
    clientId: customerId,
    saleId: source.entityType === "sales" ? sourceId : null,
    sourceCollection: source.entityType,
    sourceDocumentId: sourceId,
    type,
    direction: delta < 0 ? "debit" : "credit",
    amount,
    balanceDelta: delta,
    eventKind,
    sourceCreatedAt:
      (type === "credit_sale_reversal" ? source.data?.deletedAt || now() : null) ||
      source.data?.data ||
      source.data?.createdAt ||
      source.before?.data ||
      source.before?.createdAt ||
      now(),
  };
}
function validateCreditSaleReversal(sale, client, debit, effect, clientWrite) {
  const fail = () => { throw Object.assign(Error("O cancelamento Fiado exige conciliação: débito, recebimentos ou saldo atual não conferem. Nenhum efeito foi aplicado na nuvem."), {code:"credit-sale-reversal-conflict"}); };
  const clientId = String(sale?.clienteId || sale?.customerId || "");
  if (!sale || sale.deletedAt || sale.active === false ||
    sale.businessId !== effect.businessId || !sale.spaceId ||
    (sale.formaPagamento !== "fiado" && sale.status !== "fiado") ||
    clientId !== effect.customerId ||
    !sameFinancialMoney(sale.valorFinal ?? sale.valorTotal, effect.amount) ||
    !debit || debit.businessId !== effect.businessId ||
    debit.type !== "credit_sale" || debit.status !== "applied" ||
    debit.sourceDocumentId !== effect.saleId ||
    String(debit.customerId || debit.clientId || "") !== clientId ||
    !sameFinancialMoney(debit.balanceDelta, -effect.amount) ||
    !sameFinancialMoney(debit.amount, effect.amount) ||
    Number(sale.creditPaidAmount || 0) > 0 || sale.creditSettled === true ||
    !client || financialVersionOf(client) !== Number(sale.financialVersionAnterior || 0) + 1 ||
    !sameFinancialMoney(client.saldo, sale.saldoAtual) ||
    !sameFinancialMoney(Number(clientWrite?.data?.saldo) - Number(clientWrite?.before?.saldo), effect.amount)) fail();
}
const readSignalVersions = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(signalVersionKey()) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};
const saveSignalVersions = (versions) =>
  localStorage.setItem(signalVersionKey(), JSON.stringify(versions || {}));
const readQueue = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(queueKey()));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const readQueueStrict = ({readOnly=false}={}) => {
  const raw = readOnly&&typeof localStorage.peekItem==='function'?localStorage.peekItem(queueKey()):localStorage.getItem(queueKey());
  if (!raw) return [];
  let parsed;
  try { parsed = JSON.parse(raw); } catch { /* keep the original data untouched */ }
  if (!Array.isArray(parsed))
    throw Error("A fila local está corrompida. Exporte o diagnóstico; nenhuma nova venda foi salva.");
  return parsed;
};
const saveQueue = (queue) => {
  const previous = readQueueStrict();
  for (const item of previous) {
    if (!queueQuarantineReason(item) && !paymentQueueRequiresReview(item) && !readPaymentRecoveryReceipt(item) && !rejectedProductStockUpdate(item)) continue;
    const next = queue.find(entry => entry.queueId === item.queueId &&
      entry.operationId === item.operationId);
    if (!next || JSON.stringify(next) !== JSON.stringify(item))
      throw Object.assign(Error("A operação em quarentena foi preservada sem alterações."),
        {code:"queue-quarantined-immutable"});
  }
  localStorage.setItem(queueKey(), JSON.stringify(queue));
  updateQueueState();
};
function classifyQueueOperation(item) {
  const result=(category,extra={})=>({category,status:category==='pending'?item.status||'pending':category,
    activeError:false,sendable:false,canRetry:false,replayBlocked:true,reviewRequired:false,
    reviewState:null,reviewReason:null,resolution:null,archive:null,...extra});
  try {
    const resolution=readPaymentRecoveryReceipt(item)||readRecoveryResolution(item),archive=readQueueArchive(item);
    if(resolution&&archive&&resolution.status!=='closed_without_effects')
      return result('error',{activeError:true,reviewRequired:true,reviewState:'verification_failed',reviewReason:'conflicting_resolution_evidence'});
    if(resolution)return result('resolved',{reviewState:'resolved',resolution});
    if(localStorage.getItem(recoveryResolutionKey(item)))
      return result('error',{activeError:true,reviewRequired:true,reviewState:'verification_failed',reviewReason:'recovery_evidence_invalid'});
    if(archive)return result('archived',{reviewState:'archived',archive});
    const reason=queueManualReviewReason(item);
    if(reason){const quarantined=Boolean(queueQuarantineReason(item));return result(quarantined?'quarantined':'manual_review',{
      reviewRequired:true,reviewState:quarantined?'quarantined':'manual_review',reviewReason:reason});}
    if(item.status==='error'){
      const reviewReason=item.lastErrorCode==='failed-precondition'&&String(item.lastErrorMessage||'').includes('Configuração original de custo indisponível')?'service_configuration_missing':monetaryRecoveryRequired(item)?'monetary_recovery_required':
        rejectedProductStockUpdate(item)?'product_stock_review_required':
        ['sync-receipt-review-required','sync-retry-exhausted'].includes(item.lastErrorCode)?'sync_receipt_review_required':null;
      return result('error',{activeError:true,canRetry:!reviewReason&&!favoriteWriteWasRejected(item),
        replayBlocked:Boolean(reviewReason),reviewReason});
    }
    if(item.status==='local_preparing')return result('preparing',{status:'local_preparing'});
    if(item.status==='syncing')return result('processing',{status:'syncing'});
    return result('pending',{sendable:true,canRetry:true,replayBlocked:false});
  } catch {return result('error',{activeError:true,reviewRequired:true,reviewState:'verification_failed',reviewReason:'archive_evidence_invalid'});}
}
function monetaryRecoveryRequired(item){return item.lastErrorCode==='invalid-argument'&&(globalThis.VeconiSyncRejection?.isReason?.(item,'sale_total_mismatch','Total não corresponde aos itens.')??item.lastErrorMessage==='Total não corresponde aos itens.')&&
  (item.payload?.writes||[]).some(w=>w.entityType==='sales'&&w.operation==='create');}
function rejectedProductStockUpdate(item) {
  const writes=item.payload?.writes;
  return item.status==='error'&&item.lastErrorStage==='server_operational_commit'&&
    item.lastErrorCode==='permission-denied'&&(globalThis.VeconiSyncRejection?.isReason?.(item,'stock_without_movement','Estoque sem movimento autorizado.')??item.lastErrorMessage==='Estoque sem movimento autorizado.')&&
    Array.isArray(writes)&&writes.length===1&&writes[0]?.entityType==='products'&&writes[0]?.operation==='update';
}
async function assertCancellationQueueClear(quote) {
  const uid=currentUser?.uid, bid=activeBusinessId(), generation=DB.getWorkspaceGeneration?.()??0, key=queueKey();
  const peek=k=>typeof localStorage.peekItem==='function'?localStorage.peekItem(k):localStorage.getItem(k);
  const fail=()=>{throw Error('Há alterações locais sem comprovação de independência. Confira Sincronização → Ver detalhes. Nenhuma operação será reenviada por este fluxo.');};
  const assertScope=()=>{
    if(!uid||uid!==currentUser?.uid||uid!==auth.currentUser?.uid||bid!==activeBusinessId()||
       generation!==(DB.getWorkspaceGeneration?.()??0)||key!==queueKey()||!DB.__firebaseSyncWrapped)fail();
  };
  assertScope();
  const snapshot=peek(key);
  // A queue awaiting migration has no verified footprint in this namespace.
  if(!snapshot&&peek('adiFesta:'+bid+':syncQueue')||bid==='adi-festa'&&!peek(key+':legacyMigrated')&&peek(LEGACY_QUEUE_KEY))fail();
  const queue=readQueueStrict({readOnly:true});
  const unresolved=queue.filter(item=>!['resolved','archived'].includes(classifyQueueOperation(item).category));
  if(!unresolved.length)return;
  const context=window.BusinessContext?.get?.();
  const valid=id=>typeof id==='string'&&/^[-A-Za-z0-9_:]{3,160}$/.test(id);
  if(context?.businessId!==bid||context?.business?.ownerId!==uid||context?.role!=='owner'||
     !quote||quote.isCredit!==false||!['pix','dinheiro'].includes(quote.paymentMethod)||
     !valid(quote.saleId)||!Array.isArray(quote.stockReturns)||!quote.stockReturns.length||
     quote.stockReturns.some(row=>!valid(row?.productId)))fail();
  const targetProducts=new Set(quote.stockReturns.map(row=>row.productId)), documents=new Set();
  for(const item of unresolved){
    const writes=item.payload?.writes;
    if(item.status!=='error'||item.lastErrorStage!=='server_operational_commit'||
       item.businessId!==bid||item.userId!==uid||(item.workspaceGeneration??0)!==generation||
       !valid(item.operationId)||!Array.isArray(writes)||!writes.length||
       writes.some(w=>!valid(w?.entityId)||!w.data||typeof w.data!=='object'||Array.isArray(w.data)||
         w.data.businessId&&w.data.businessId!==bid||
         w.data.workspaceGeneration!==undefined&&w.data.workspaceGeneration!==generation))fail();
    const classification=classifyQueueOperation(item);
    if(classification.category!=='error'||classification.reviewRequired||!classification.replayBlocked)fail();
    const productUpdate=rejectedProductStockUpdate(item);
    if(!productUpdate){
      const sales=writes.filter(w=>w.entityType==='sales');
      const sale=sales[0]?.data;
      if(!monetaryRecoveryRequired(item)||sales.length!==1||sales[0].operation!=='create'||
         sales[0].entityId===quote.saleId||!['pix','dinheiro'].includes(sale.formaPagamento)||
         sale.status!=='pago'||sale.installmentPlan||sale.paymentIntentId||sale.onlineOrderId||
         sale.source==='online_store'||sale.source==='exchange_credit_checkout'||sale.exchangeCreditUsedCents||
         sale.subscriptionUpdates?.length||sale.campaignUpdates?.length||sale.appliedCampaignIds?.length||
         !Array.isArray(sale.itens)||!sale.itens.length||
         sale.itens.some(row=>!valid(row?.produtoId)||targetProducts.has(row.produtoId))||
         writes.some(w=>w.entityType!=='sales'&&!(
           w.entityType==='products'&&w.operation==='update'||
           w.entityType==='stockMovements'&&w.operation==='create'&&valid(w.data.produtoId)&&
           !targetProducts.has(w.data.produtoId)&&w.data.vendaId===sales[0].entityId)))fail();
    }
    if(writes.some(w=>w.entityType==='products'&&targetProducts.has(w.entityId)))fail();
    documents.add('processedOperations/'+item.operationId);
    for(const write of writes)if(write.operation==='create')documents.add(write.entityType+'/'+write.entityId);
  }
  if(documents.size>40)fail();
  // Read server evidence only. The terminal rejections remain in the queue
  // and cannot be retried by either automatic or manual synchronization.
  const evidence=await Promise.all([...documents].map(p=>getDocFromServer(doc(db,'businesses',bid,...p.split('/'))))).catch(fail);
  assertScope();
  if(evidence.some(s=>s.exists())||peek(key)!==snapshot)fail();
}
function queueStateFields(counts=queueCounts()){
  return{pending:counts.pending,errors:counts.errors,queueTotal:counts.active,
    preservedOccurrences:counts.quarantined,archivedOccurrences:counts.archived,
    manualReviewPending:counts.manualReview-counts.quarantined,processing:counts.processing||0,preparing:counts.preparing||0};
}
const queueCounts = () => {
  try {
  const queue = readQueueStrict(),classes=queue.map(classifyQueueOperation),count=name=>classes.filter(item=>item.category===name).length;
  const quarantined=count('quarantined'),resolved=count('resolved'),archiveOnly=count('archived'),archived=resolved+archiveOnly;
  return {
    pending: count('pending'),errors:count('error'),manualReview:count('manual_review')+quarantined,
    awaitingReceipt: queue.filter((item,i)=>classes[i].sendable&&needsQueuedReceipt(item)).length,
    processing:count('processing'),preparing:count('preparing'),resolved,archiveOnly,
    historicalErrors:queue.filter(item=>item.lastErrorCode||item.lastErrorMessage).length,
    quarantined, archived, active: queue.length - quarantined - archived,
    total: queue.length,
  };
  } catch {
    return {pending:0,errors:1,total:1,active:1,quarantined:0,archived:0,manualReview:0,corrupt:true};
  }
};
const knownOrphanKey = () => `veconi:known-only-local-sales:${activeBusinessId()}:${deviceId()}`;
const orphanReviewKey = () => `veconi:reviewed-only-local-sales:${activeBusinessId()}:${deviceId()}`;
function readKnownOrphanIds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(knownOrphanKey()) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch { return new Set(); }
}
function readOrphanReviews() {
  try {
    const parsed = JSON.parse(localStorage.getItem(orphanReviewKey()) || "{}");
    return parsed && !Array.isArray(parsed) && typeof parsed === "object" ? parsed : {};
  } catch { return {}; }
}
function isOrphanReviewed(sale) {
  const review = readOrphanReviews()[String(sale?.id || "")];
  if (review && review.operationId === String(sale.operationId || "") &&
    review.checksum === checksumValue(sale) &&
    ["historical_reconciled", "resolved_by_reconciliation"].includes(review.decision))
    return true;
  const resolutionId = legacyReconciliationOperationId(sale?.id),
    resolution = (DB.carregar().movimentacoes || []).find((item) =>
      String(item.id) === resolutionId &&
      item.resolutionStatus === "resolved_by_reconciliation" &&
      String(item.resolvedSaleId || "") === String(sale?.id || "") &&
      String(item.resolvedOperationId || "") === String(sale?.operationId || ""));
  return Boolean(resolution);
}
function diagnosticOperationEvidence(entity, item) {
  const audit=state.dataAudit;
  if(!audit||audit.businessId!==activeBusinessId()||item.businessId&&item.businessId!==activeBusinessId())return 'not_verified';
  return window.IntegrityAudit?.operationEvidence?.(item,audit.collections?.[entity],checksumValue(item))||'not_verified';
}
// V242.40: a sale without a local server receipt that the comparison found in the
// cloud with the same operation and the same content (checksum) is proven there.
// Record that proof once, as the existing syncConfirmedAt marker, so the next
// session does not report it again as "presence not verified". Only exact
// matches; a content difference, a Fiado sale (financial receipt path) or a
// queued operation is never marked. Nothing is sent or recalculated.
function persistRemoteSaleConfirmations() {
  if (!currentUser || !originalAlter) return 0;
  const audit = state.dataAudit;
  if (!audit || audit.businessId !== activeBusinessId()) return 0;
  const queued = new Set(readQueue().flatMap((item) => (item.payload?.writes || [])
      .filter((write) => write.entityType === "sales").map((write) => String(write.entityId)))),
    proven = new Set((DB.carregar().vendas || []).filter((sale) => Number(sale.syncPipelineVersion || 0) >= 2 &&
      !sale.deletedAt && sale.active !== false && !sale.syncConfirmedAt && !sale.financialAppliedAt &&
      sale.status !== "fiado" && sale.formaPagamento !== "fiado" && !queued.has(String(sale.id)) &&
      diagnosticOperationEvidence("sales", sale) === "remote_confirmed").map((sale) => String(sale.id)));
  if (!proven.size) return 0;
  const confirmedAt = audit.generatedAt || now();
  applyingCloud = true;
  try {
    originalAlter((data) => {
      for (const sale of data.vendas || []) if (proven.has(String(sale.id)) && !sale.syncConfirmedAt) sale.syncConfirmedAt = confirmedAt;
    });
  } finally {
    applyingCloud = false;
  }
  return proven.size;
}
function saleIntegrityDiagnostics() {
  if (!currentUser) return { count: 0, localWithoutQueue: [], queueWithoutLocal: [],
    onlyLocalAfterComparison: [], overdue: [], comparedAt: "" };
  const sales = DB.carregar().vendas || [],
    queue = readQueue(),
    byId = new Map(sales.map((sale) => [String(sale.id), sale])),
    queued = new Set(queue.flatMap((item) => (item.payload?.writes || [])
      .filter((write) => write.entityType === "sales" && write.operation === "create")
      .map((write) => String(write.entityId)))),
    candidates = sales.filter((sale) => Number(sale.syncPipelineVersion || 0) >= 2 &&
      !sale.deletedAt && sale.active !== false && !sale.syncConfirmedAt &&
      !sale.financialAppliedAt && !queued.has(String(sale.id))),
    confirmedRemotely = candidates.filter(sale=>['remote_confirmed','remote_present_difference'].includes(diagnosticOperationEvidence('sales',sale)))
      .map(sale=>({saleId:String(sale.id),operationId:String(sale.operationId||''),spaceId:sale.spaceId||null,origin:sale.source||'unknown',category:diagnosticOperationEvidence('sales',sale)==='remote_confirmed'?'synchronized_without_local_marker':'remote_present_difference'})),
    verificationPending = candidates.filter(sale=>diagnosticOperationEvidence('sales',sale)==='not_verified')
      .map(sale=>({saleId:String(sale.id),operationId:String(sale.operationId||''),category:'remote_presence_not_verified'})),
    localWithoutQueue = candidates.filter(sale=>diagnosticOperationEvidence('sales',sale)==='local_only')
      .map((sale) => ({ saleId: String(sale.id), operationId: String(sale.operationId || "") })),
    queueWithoutLocal = queue.flatMap((item) => (item.payload?.writes || [])
      .filter((write) => write.entityType === "sales" && write.operation === "create" &&
        !byId.has(String(write.entityId)))
      .map((write) => ({ saleId: String(write.entityId), operationId: String(item.operationId),
        status: item.status }))),
    onlyLocalAfterComparison = (state.dataAudit?.collections?.sales?.onlyLocal || [])
      .filter((item) => item.classification === "B" &&
        !queued.has(String(item.documentId))&&byId.has(String(item.documentId))&&diagnosticOperationEvidence('sales',byId.get(String(item.documentId)))==='local_only')
      .map((item) => ({ saleId: String(item.documentId), operationId: String(item.operationId || "") })),
    overdue = queue.filter((item) => item.payload?.eventKind === "sale" &&
      Date.now() - (Date.parse(item.createdAtLocal || item.createdAt || "") || Date.now()) > 15 * 60 * 1000)
      .map((item) => ({ operationId: String(item.operationId), status: item.status }));
  return { count: new Set([...localWithoutQueue, ...queueWithoutLocal,
    ...onlyLocalAfterComparison].map((item) => item.saleId)).size,
    localWithoutQueue, queueWithoutLocal, onlyLocalAfterComparison, overdue,confirmedRemotely,verificationPending,
    comparedAt: state.dataAudit?.generatedAt || "" };
}
function paymentIntegrityDiagnostics() {
  if (!currentUser) return { count: 0, localWithoutQueue: [], queueWithoutLocal: [],
    onlyLocalAfterComparison: [], overdue: [] };
  const payments = DB.carregar().pagamentos || [],
    queue = readQueue(),
    byId = new Set(payments.map((payment) => String(payment.id))),
    queued = new Set(queue.flatMap((item) => (item.payload?.writes || [])
      .filter((write) => write.entityType === "payments" && write.operation === "create")
      .map((write) => String(write.entityId)))),
    candidates = payments.filter((payment) => Number(payment.syncPipelineVersion || 0) >= 2 &&
      !payment.syncConfirmedAt && payment.applicationStatus !== "applied" &&
      !queued.has(String(payment.id))),
    confirmedRemotely = candidates.filter(payment=>['remote_confirmed','remote_present_difference'].includes(diagnosticOperationEvidence('payments',payment)))
      .map(payment=>({paymentId:String(payment.id),operationId:String(payment.operationId||''),category:diagnosticOperationEvidence('payments',payment)==='remote_confirmed'?'synchronized_without_local_marker':'remote_present_difference'})),
    verificationPending = candidates.filter(payment=>diagnosticOperationEvidence('payments',payment)==='not_verified')
      .map(payment=>({paymentId:String(payment.id),operationId:String(payment.operationId||''),category:'remote_presence_not_verified'})),
    localWithoutQueue = candidates.filter(payment=>diagnosticOperationEvidence('payments',payment)==='local_only')
      .map((payment) => ({ paymentId: String(payment.id), operationId: String(payment.operationId || "") })),
    queueWithoutLocal = queue.flatMap((item) => (item.payload?.writes || [])
      .filter((write) => write.entityType === "payments" && write.operation === "create" &&
        !byId.has(String(write.entityId)))
      .map((write) => ({ paymentId: String(write.entityId), operationId: String(item.operationId),
        status: item.status }))),
    onlyLocalAfterComparison = (state.dataAudit?.collections?.payments?.onlyLocal || [])
      .filter((item) => item.classification === "B" &&
        !queued.has(String(item.documentId))&&payments.some(payment=>String(payment.id)===String(item.documentId)&&diagnosticOperationEvidence('payments',payment)==='local_only'))
      .map((item) => ({ paymentId: String(item.documentId), operationId: String(item.operationId || "") })),
    overdue = queue.filter((item) => item.payload?.eventKind === "payment" &&
      Date.now() - (Date.parse(item.createdAtLocal || item.createdAt || "") || Date.now()) > 15 * 60 * 1000)
      .map((item) => ({ operationId: String(item.operationId), status: item.status }));
  return { count: new Set([...localWithoutQueue, ...queueWithoutLocal,
    ...onlyLocalAfterComparison].map((item) => item.paymentId)).size,
    localWithoutQueue, queueWithoutLocal, onlyLocalAfterComparison, overdue,confirmedRemotely,verificationPending };
}
const queueErrorBreakdown = () => {
  const errors = readQueue().filter((item) => classifyQueueOperation(item).activeError);
  return {
    permission: errors.filter((item) => item.lastErrorCode === "permission-denied").length,
    invalid: errors.filter((item) => item.lastErrorCode === "invalid-argument").length,
    ...(globalThis.VeconiSyncRejection ? { byCategory: globalThis.VeconiSyncRejection.countByCategory(errors) } : {}),
    structural: errors.filter((item) =>
      [
        "queue-owner-mismatch",
        "business-mismatch",
        "user-mismatch",
        "invalid-path",
        "empty-transaction",
        "legacy-payload-unsupported",
      ].includes(item.lastErrorCode),
    ).length,
  };
};
const queueDiagnostics = () =>
  readQueue().map((item) => {const classification=classifyQueueOperation(item);return ({
    operationId: String(item.operationId || item.queueId || ""),
    entityType: String(item.entityType || "unknown"),
    action: String(item.action || item.operation || "unknown"),
    documentId: String(item.entityId || ""),
    businessId: String(item.businessId || ""),
    firestorePath:
      queueSettingsDiagnostic(item)?.path || item.lastErrorPath ||
      (item.businessId && item.entityType && item.entityId
        ? `businesses/${item.businessId}/${item.entityType}/${item.entityId}`
        : "indefinido"),
    createdAt: item.createdAtLocal || item.createdAt || "",
    lastAttemptAt: item.lastAttemptAt || "",
    retryCount: Number(item.retryCount || item.attempts || 0),
    errorCode: item.lastErrorCode || "",
    errorMessage: item.lastErrorMessage || "",
    permanentServerRejection: permanentServerRejection(item),
    ...globalThis.VeconiSyncRejection?.diagnosticFields?.(item, classification.reviewReason),
    diagnostic: queueSettingsDiagnostic(item),
    originalErrorPath: item.lastErrorPath || null,
    ...classification,
    paymentReview: paymentQueueRequiresReview(item),
    paymentDependency: classification.reviewReason==='payment_financial_dependency',
    canArchive: classification.category==='quarantined'&&!['settings_permission_required','sync_protocol_upgrade_review','customer_permission_required'].includes(classification.reviewReason),
    payloadChecksum: checksumValue(item.payload || {}),
    payloadVersion: Number(item.payloadVersion || 1),
    schemaVersion: Number(item.schemaVersion || 1),
    deviceId: item.deviceId ? `${String(item.deviceId).slice(0, 6)}…` : "legado",
    origin: item.origin || item.source || "legado",
    originalStatus: item.status || "pending",
    subtype: item.subtype || queueSubtype(item),
    collection: String(item.payload?.writes?.[0]?.entityType || ""),
    paths: (item.payload?.writes || []).map((write) =>
      item.businessId && write.entityType && write.entityId
        ? `businesses/${item.businessId}/${write.entityType}/${write.entityId}`
        : "indefinido",
    ),
    currentBusinessId: String(state.userProfile?.businessId || ""),
    authUid: currentUser?.uid
      ? `${String(currentUser.uid).slice(0, 6)}…${String(currentUser.uid).slice(-4)}`
      : "—",
    role: String(state.userProfile?.role || ""),
    createdBeforeMultiTenant:
      Number(item.payloadVersion || 1) < PAYLOAD_VERSION ||
      ["legacy", "legacy_queue"].includes(item.origin || item.source),
  });});
const retryDelay = (attempts, code = "") =>
  code === "resource-exhausted"
    ? ([300000, 900000, 1800000][Math.max(0, attempts - 1)] ?? 3600000)
    : ([5000, 15000, 30000, 60000][Math.max(0, attempts - 1)] ?? 300000);
const transientSyncCodes = new Set(['unavailable','deadline-exceeded','network-request-failed','aborted','resource-exhausted']);
// D3: a callable failure is a DEFINITIVE rejection only when the server answered with a
// business/security code or a typed details.reason. 'internal'/'unknown'/'cancelled'
// WITHOUT a typed answer is an UNKNOWN OUTCOME (unreachable endpoint, lost response or an
// unexpected server exception). It is never assumed to be a connection problem: the
// operation receipt is read before any resend and the six-dispatch budget still applies.
const unknownOutcomeSyncCodes = new Set(['internal','unknown','cancelled']);
const unknownSyncOutcome = (error) => transientSyncCodes.has(errorCode(error)) ||
  unknownOutcomeSyncCodes.has(errorCode(error)) &&
  !(error?.details && typeof error.details === 'object' && typeof error.details.reason === 'string');
// While the server cannot even be asked for the receipt, waits grow up to five minutes and
// do not consume the dispatch budget. A restored connection or a resumed app retries early.
const CONNECTION_WAIT_DELAYS = [15000, 30000, 60000, 120000, 300000];
let connectionRestoredAt = 0;
const queueRetryDelay = (item) => {
  const base = retryDelay(item.attempts || 0, item.lastErrorCode), waits = Number(item.connectionWaits || 0);
  if (!waits || Date.parse(item.lastAttemptAt) <= connectionRestoredAt) return base;
  return Math.max(base, CONNECTION_WAIT_DELAYS[Math.min(waits, CONNECTION_WAIT_DELAYS.length) - 1]);
};
// Packets marked as a permanent error by the D3 defect (untyped 'internal' from the commit
// call) go back to the receipt path. They are NEVER resent directly.
const untypedUnknownFailure = (item) => item.status === 'error' && item.syncProtocolVersion === 1 &&
  unknownOutcomeSyncCodes.has(String(item.lastErrorCode || '')) &&
  (!item.lastErrorReason || item.lastErrorReason === 'unclassified') &&
  item.lastErrorStage === 'server_operational_commit' && Number(item.attempts || 0) < 6 &&
  !item.favoriteRejectedWithoutEffect;
const needsQueuedReceipt = item => item.syncConfirmationPending === true ||
  Number(item.attempts||0)>0 && transientSyncCodes.has(item.lastErrorCode);
// Desfazer/vendas presos (V242.18.3): an operation that used its six dispatches while the server
// receipt answered "absent" was provably not applied. It is renewed for exactly ONE more dispatch
// at a time:
// - at once, on a manual Sync or after the connection returns;
// - otherwise, after a pause.
// Each renewal reads the receipt again first and resends the SAME operationId, so the server marker
// prevents a second effect. A repeated server exception therefore costs one dispatch per pause, never
// a loop. Payments never take this path: an uncertain payment stops at the receipt review.
const EXHAUSTED_RENEWAL_MS = 15 * 60 * 1000;
// Six dispatches; after a renewal, exactly one more counted from the attempts at that renewal.
const retryBudget = item => Number.isSafeInteger(item?.renewalAttemptsFloor) && item.renewalAttemptsFloor >= 6 ? item.renewalAttemptsFloor + 1 : 6;
function renewableExhaustedOperation(item, {manualRetry = false} = {}) {
  if (item?.status !== 'error' || item.lastErrorCode !== 'sync-retry-exhausted' || item.syncProtocolVersion !== 1 ||
      item.syncConfirmationPending !== true || state.operationalProtocol?.queueRecoveryVersion !== 1) return false;
  const writes = item.payload?.writes;
  if (!Array.isArray(writes) || !writes.length || writes.some(write => !write || write.entityType === 'payments')) return false;
  const classification = classifyQueueOperation(item);
  if (classification.category !== 'error' || classification.reviewReason !== 'sync_receipt_review_required') return false;
  // One additional automatic dispatch at most. Manual review remains possible.
  if (!manualRetry && item.saleRetryCause && item.exhaustedRenewals) return false;
  const last = Date.parse(item.lastAttemptAt);
  return manualRetry === true || !Number.isFinite(last) || last <= connectionRestoredAt || Date.now() - last >= EXHAUSTED_RENEWAL_MS;
}
// A typed server rejection is a known outcome: nothing was applied, so it no longer holds later
// operations as "unconfirmed" (their own validation still runs on the server). Exhausted and
// receipt-review items keep holding them: their outcome is still unknown.
const definitiveServerRejection = item => item?.status === 'error' && item.lastErrorOutcome === 'rejected' &&
  item.lastErrorStage === 'server_operational_commit' &&
  !['sync-retry-exhausted', 'sync-receipt-review-required'].includes(String(item.lastErrorCode || ''));
// V242.36: a 400-class answer of the operational commit (invalid content or a failed server
// precondition, such as stock) repeats on every resend until its cause is corrected. It is shown
// as a server refusal with the server's own reason, never as a temporary failure. The queue rules
// do not change: nothing is resent automatically and the original stays on this device. Version
// refusals (fixed by updating) and the Brand flow keep their own paths.
const permanentServerRejection = item => definitiveServerRejection(item) &&
  ['invalid-argument', 'failed-precondition'].includes(String(item.lastErrorCode || '').replace(/^(?:functions|firestore)\//, '')) &&
  globalThis.VeconiSyncRejection?.ofItem?.(item)?.category !== 'version' && !brandRejectedItem(item);
// V242.37: a counter sale refused only because the cloud stock was short goes once more on its own. The
// server accepts such a sale from V242.37 on (published before this site): the missing units become an
// automatic entry before it. Same operationId, so no duplicate; if it is refused again it stays a refusal.
const STOCK_SHORTFALL_REFUSAL = 'Estoque insuficiente ou reservado.';
const stockShortfallAutoRetry = item => item?.status === 'error' && !item.stockShortfallRetriedAt &&
  permanentServerRejection(item) &&
  String(item.lastErrorCode || '').replace(/^(?:functions|firestore)\//, '') === 'failed-precondition' &&
  String(item.lastErrorMessage || '').trim() === STOCK_SHORTFALL_REFUSAL && item.payload?.eventKind === 'sale' &&
  Array.isArray(item.payload?.writes) && item.payload.writes.some(write => write.entityType === 'sales' && write.operation === 'create');
const isFavoriteProductWrite = (write) =>
  (QUEUE_ENTITY_ALIASES[write.entityType] || write.entityType) === "products" &&
  Object.hasOwn(write.data || {}, "favorito");
const isFavoriteOnlyPacket = (item) => {
  const writes = item.payload?.writes;
  return Boolean(Array.isArray(writes) && writes.length && writes.every(write => isFavoriteProductWrite(write) &&
    write.operation === "update" && typeof write.data.favorito === "boolean" &&
    Object.keys(write.data).every(key => ["favorito", "atualizadoEm"].includes(key))));
};
const favoriteWriteWasRejected = (item) => item.status === "error" &&
  item.favoriteRejectedWithoutEffect === true && isFavoriteOnlyPacket(item);
function favoriteRejectedOnFirstAttempt(item, error) {
  // A definitive response on a retry cannot rule out an earlier request still in flight.
  return !item.lastAttemptAt && !item.attempts && !item.retryCount && item.status === "pending" &&
    error.syncDetail?.stage === "server_operational_commit" &&
    ["permission-denied", "invalid-argument"].includes(errorCode(error)) && isFavoriteOnlyPacket(item);
}
function favoriteWriteHasPredecessor(item, queue) {
  const writes = item.payload?.writes;
  if (!Array.isArray(writes)) return false;
  const products = new Set(writes.filter(isFavoriteProductWrite).map(write => String(write.entityId)));
  if (!products.size) return false;
  for (const prior of queue) {
    if (prior.queueId === item.queueId) break;
    if (prior.businessId === item.businessId && prior.userId === item.userId &&
        (prior.workspaceGeneration ?? 0) === (item.workspaceGeneration ?? 0) &&
        !favoriteWriteWasRejected(prior) && Array.isArray(prior.payload?.writes) &&
        prior.payload.writes.some(write => isFavoriteProductWrite(write) && products.has(String(write.entityId))))
      return true;
  }
  return false;
}
// A receipt marks the sales it pays without touching their items or stock. The products of those
// sales must not tie it to other clients: one held receipt would otherwise stop every later sale or
// receipt that shares a product. Client, sale and payment keys still order it; stock writes still count.
function predecessorProductIds(packet){
  const writes=Array.isArray(packet.payload?.writes)?packet.payload.writes:[];
  if(!writes.some(write=>write?.entityType==="payments"&&write.operation==="create"))return queuedProductIds(packet);
  return queuedProductIds({payload:{writes:writes.filter(write=>!(write?.entityType==="sales"&&write.operation==="update"&&
    !Object.hasOwn(write.data||{},"itens")&&write.data?.active!==false&&!write.data?.deletedAt))}});
}
function hasUnconfirmedPredecessor(item,queue){
  const footprint=packet=>new Set([
    ...(Array.isArray(packet.payload?.writes)?packet.payload.writes:[]).filter(Boolean).map(write=>`${write.entityType}:${write.entityId}`),
    ...[...predecessorProductIds(packet)].map(id=>`products:${id}`),
  ]),affected=footprint(item);
  for(const prior of queue){
    if(prior.queueId===item.queueId)break;
    if(prior.businessId===item.businessId&&prior.userId===item.userId&&
      (prior.workspaceGeneration??0)===(item.workspaceGeneration??0)&&
      (prior.status==='syncing'||needsQueuedReceipt(prior)&&!definitiveServerRejection(prior))&&!isFavoriteOnlyPacket(prior)&&
      !['resolved','archived'].includes(classifyQueueOperation(prior).category)&&
      (!prior.payload?.writes?.length||[...footprint(prior)].some(key=>affected.has(key))))return true;
  }
  return false;
}
const canAttempt = (item, force = false, manualRetry = false) =>
  !favoriteWriteWasRejected(item) &&
  !classifyQueueOperation(item).replayBlocked &&
  !queueManualReviewReason(item) &&
  !(item.payload?.writes?.length===1 && item.payload.writes[0].entityType==='clients' &&
    ['create','update'].includes(item.payload.writes[0].operation) && window.TeamAccess?.has?.(item.payload.writes[0].operation==='create'?'customers.create':window.VeconiPermissionPolicy?.customerPermission(item.payload.writes[0])||'customers.edit')===false) &&
  !(Array.isArray(item.payload?.writes) && item.payload.writes.some(write => write.entityType === "settings") &&
    !canWriteSharedSettings()) &&
  (manualRetry || item.status !== "error" || stockShortfallAutoRetry(item)) &&
  (force || !item.lastAttemptAt ||
    Date.now() - new Date(item.lastAttemptAt).getTime() >= queueRetryDelay(item));
function paymentQueueRequiresReview(item) {
  return Array.isArray(item.payload?.writes) && !readPaymentRecoveryReceipt(item) && ["permission-denied","failed-precondition","invalid-argument","already-exists"].includes(String(item.lastErrorCode||'').replace(/^(?:functions|firestore)\//,'')) &&
    (item.payload?.writes || []).some(write =>
      write.entityType === "payments" && write.operation === "create");
}
function paymentQueueDependsOnReview(item, queue) {
  // A customer reference or sales counters alone do not depend on debt.
  const financial = (Array.isArray(item.payload?.writes)?item.payload.writes:[]).some(w =>
    ['payments','balanceAdjustments','paymentAllocations'].includes(w.entityType) ||
    w.entityType==='sales' && (w.data?.status==='fiado'||w.data?.formaPagamento==='fiado'||w.data?.installmentPlan) ||
    w.entityType==='clients' && ['saldo','financialVersion','legacyBalance','legacyBalanceRemaining','hasInstallmentFiado','fiadoHistoryVersion'].some(k =>
      Object.hasOwn(w.data||{},k) && (!w.before || JSON.stringify(w.data[k])!==JSON.stringify(w.before[k]))));
  if(!financial)return false;
  const clients = packet => new Set((Array.isArray(packet.payload?.writes)?packet.payload.writes:[]).flatMap(write =>
    [write.entityType === "clients" ? write.entityId : null,
      write.data?.clienteId, write.data?.clientId].filter(Boolean)));
  const currentClients = clients(item);
  return queue.some(original => original.businessId === item.businessId &&
    original.userId === item.userId &&
    (original.workspaceGeneration ?? 0) === (item.workspaceGeneration ?? 0) &&
    paymentQueueRequiresReview(original) &&
    [...clients(original)].some(id => currentClients.has(id)));
}
function assertCustomerPaymentReview(clientId) {
  const candidate = {businessId:activeBusinessId(),userId:currentUser?.uid,
    workspaceGeneration:DB.getWorkspaceGeneration?.() ?? 0,
    payload:{writes:[{entityType:"clients",entityId:String(clientId),data:{saldo:0}}]}};
  if (paymentQueueDependsOnReview(candidate, readQueue().filter(item => !archivedFiadoRecord(String(clientId), null, item.createdAtLocal || item.createdAt))))
    throw Object.assign(Error("Este cliente possui recebimento rejeitado preservado para revisão. Consulte a operação original antes de registrar outra movimentação para ele."),
      {code:"payment-review-required"});
}
function assertFiadoReceiptQueueClear(clientId) {
  if(!currentUser?.uid||currentUser.uid!==auth.currentUser?.uid||!DB.__firebaseSyncWrapped)
    throw Error('A fila local ainda não está disponível. Aguarde a sincronização antes de receber.');
  const bid=activeBusinessId(), generation=DB.getWorkspaceGeneration?.()??0;
  const peek=key=>typeof localStorage.peekItem==='function'?localStorage.peekItem(key):localStorage.getItem(key);
  const fail=()=>{throw Object.assign(Error('Há uma movimentação financeira pendente ou em revisão para este cliente neste aparelho. Confira a Sincronização antes de registrar outro recebimento.'),{code:'fiado-local-pending'});};
  const related=w=>{
    const kind=w.entityType||w.collection, data=w.data||{}, before=w.before||{};
    const fields=['saldo','financialVersion','legacyBalance','legacyBalanceRemaining','hasInstallmentFiado','fiadoHistoryVersion'];
    const financial=['payments','paymentAllocations','balanceAdjustments','balanceEvents'].includes(kind)||
      kind==='clients'&&fields.some(key=>Object.hasOwn(data,key)&&(!w.before||JSON.stringify(data[key])!==JSON.stringify(before[key])))||
      kind==='sales'&&[data,before].some(row=>row.formaPagamento==='fiado'||row.status==='fiado'||row.installmentPlan);
    if(!financial)return false;
    const ids=[kind==='clients'&&(w.entityId||w.id),data.clienteId,data.clientId,data.customerId,before.clienteId,before.clientId,before.customerId].filter(Boolean);
    return !ids.length||ids.includes(clientId);
  };
  const resolved=new Set();
  for(const item of readQueueStrict({readOnly:true})){
    if(!item)fail();
    if(item.businessId&&item.businessId!==bid||item.userId&&item.userId!==currentUser.uid||
       item.workspaceGeneration!==undefined&&item.workspaceGeneration!==generation)continue;
    const writes=item.payload?.writes;
    if(!Array.isArray(writes)||writes.some(w=>!w||typeof w!=='object'))fail();
    if(!writes.some(related))continue;
    if(archivedFiadoRecord(clientId,null,item.createdAtLocal||item.createdAt))continue;
    if(classifyQueueOperation(item).category!=='resolved')fail();
    resolved.add(String(item.operationId));
  }
  // The business-keyed predecessor is active only before its copy to the
  // current namespace. The global legacy source may still await migration.
  const oldKey='adiFesta:'+bid+':syncQueue';
  const oldRaw=window.BusinessContext?.get?.().role==='owner'&&!peek(queueKey())?peek(oldKey):null;
  const legacyRaw=bid==='adi-festa'&&!peek(queueKey()+':legacyMigrated')?peek(LEGACY_QUEUE_KEY):null;
  for(const raw of [oldRaw,legacyRaw]){
    if(!raw)continue;
    let packets;try{packets=JSON.parse(raw);}catch{fail();}
    if(!Array.isArray(packets)||packets.some(item=>!item||!archivedFiadoRecord(clientId,null,item.createdAtLocal||item.createdAt)&&(item.payload?.writes||[item]).some(related)))fail();
  }
  if((DB.carregar().pagamentos||[]).some(p=>[p.clienteId,p.clientId,p.customerId].includes(clientId)&&
    !p.financialAppliedAt&&!['applied','cancelled','superseded'].includes(p.status)&&!resolved.has(String(p.operationId||p.id))&&
    !archivedFiadoRecord(clientId,p,p.createdAt||p.data)))fail();
}
// Closed legacy Fiado (adi-festa): a record created before the migration belongs to
// the archived Fiado of a client that now has a valid opening. The server fences
// those operations (they can never move the new account), so they must not block
// NEW receipts. Anything created after the migration still blocks as before.
function archivedFiadoRecord(clientId,row,at){
  const ctx=window.BusinessContext?.get?.(),marker=ctx?.business?.fiadoLegacyClosed;
  if(activeBusinessId()!=='adi-festa'||ctx?.businessId!=='adi-festa'||marker?.version!==1||marker.state!=='complete')return false;
  const client=(DB.carregar().clientes||[]).find(c=>c.id===clientId);
  if(client?.fiadoOpeningBalance?.version!==1||row?.fiadoOpeningHash)return false;
  const when=v=>typeof v?.toDate==='function'?v.toDate().getTime():Number.isFinite(v?.seconds)?v.seconds*1000:Date.parse(v||'');
  const cut=Date.parse(marker.openingsAt||''),time=when(at);
  return Number.isFinite(cut)&&Number.isFinite(time)&&time<cut;
}
// Integrity audit after the legacy closure: archived Fiado records of opened clients
// (pre-migration, unstamped) are reported as archived, never as financial divergence.
function archivedFiadoAuditItem(name,item,archivedSales){
  if(name==='saleFinancials')return archivedSales.has(String(item.saleId||item.id));
  if(!['sales','payments','balanceAdjustments'].includes(name))return false;
  if(name==='sales'&&!(item.formaPagamento==='fiado'||item.status==='fiado'||item.installmentPlan||item.formaPagamento==null&&typeof item.saldoAnterior==='number'))return false;
  const clientId=item.clienteId||item.clientId||item.customerId;
  return Boolean(clientId)&&archivedFiadoRecord(String(clientId),item,item.createdAt||item.data);
}
function withoutArchivedFiado(name,items,archivedSales,archived){
  const kept=[];for(const item of items||[]){if(archivedFiadoAuditItem(name,item,archivedSales)){archived[name]=(archived[name]||0)+1;continue;}kept.push(item);}
  return kept;
}
// Count universes. This device keeps records the server no longer lists: a
// closed legacy Fiado removed by its authorized closure is not a tombstone, so
// a pull never deletes it. Operations still held by the queue are not on the
// server either. The same archive rule applies to both sides (as in the full
// audit); compare like with like and report each part; never infer loss.
function comparableRecords(data,name,remoteDocuments=null){
  const items=sourceItems(data,name),held=pendingIds(name),none=new Set();
  let archivedLegacyFiado=0,heldByQueue=0;
  for(const item of items){
    if(archivedFiadoAuditItem(name,item,none))archivedLegacyFiado++;
    else if(held.has(String(item.id)))heldByQueue++;
  }
  const remote=Array.isArray(remoteDocuments)?remoteDocuments.filter(item=>!item?.deletedAt):null,
    remoteArchived=remote?remote.filter(item=>archivedFiadoAuditItem(name,item,none)).length:null;
  return {total:items.length,archivedLegacyFiado,heldByQueue,comparable:items.length-archivedLegacyFiado-heldByQueue,
    remoteTotal:remote?remote.length:null,remoteArchivedLegacyFiado:remoteArchived,remoteComparable:remote?remote.length-remoteArchived:null};
}
// A queued client write makes every pull skip that client's server document
// (see reconcileLocalAndCloud), so an operation that can no longer be sent
// freezes the local balance. Report the device value next to the last server
// read of this session. Read-only: nothing is applied, sent or repaired here.
function retainedClientBalances(){
  const held=pendingIds('clients');if(!held.size)return [];
  const businessId=activeBusinessId(),queue=readQueue(),
    local=new Map((DB.carregar().clientes||[]).map(client=>[String(client.id),client]));
  return [...held].sort().map(clientId=>{
    const client=local.get(clientId),server=canonicalClientSnapshots.get(canonicalClientSnapshotKey(businessId,clientId)),
      operations=queue.filter(item=>(item.payload?.writes||[]).some(write=>write.entityType==='clients'&&String(write.entityId)===clientId))
        .map(item=>{const c=classifyQueueOperation(item);return{operationId:String(item.operationId||''),category:c.category,
          sendable:c.sendable===true,errorCode:String(item.lastErrorCode||''),createdAt:item.createdAtLocal||item.createdAt||''};}),
      localBalance=client?roundedMoney(client.saldo):null,cloudBalance=server?roundedMoney(server.balance):null;
    return{clientId,clientName:String(client?.nome||''),localBalance,cloudBalance,cloudReadAt:server?.readAt||'',
      difference:localBalance!==null&&cloudBalance!==null?roundedMoney(localBalance-cloudBalance):null,
      blockedOnly:operations.length>0&&operations.every(operation=>!operation.sendable),operations};
  });
}
// Diagnostic-only classification of financial records: opaque IDs and flags,
// no names or amounts. Enough to tell history, queue and server origin apart.
function financialDiagnosticFields(name,item,held){
  return {clientId:String(item.clienteId||item.clientId||item.customerId||''),spaceId:String(item.spaceId||item.financialSpaceId||''),
    archivedLegacyFiado:archivedFiadoAuditItem(name,item,new Set()),heldByQueue:held.has(String(item.id)),
    serverRegularization:item.spaceRegularizationVersion===1};
}
// V242.20: the writer capability says the deployed commitOperationalSync accepts the receipt proof.
// It is a server-version fact, not a balance (the commit revalidates the quote in its transaction), so
// it may be reused for FIADO_WRITER_REUSE_MS within the same user, company, generation and release.
// Concurrent callers share one request. Callers that need a fresh answer omit {reuse:true}.
const FIADO_WRITER_REUSE_MS=60*1000;
let fiadoWriterProof=null,fiadoWriterFlight=null;
async function assertFiadoReceiptWriter(businessId,workspaceGeneration,scopedReceiptVersion,{reuse=false}={}) {
  if(navigator.onLine===false||typeof window.FirebaseCallable!=='function')
    throw Error('Conecte-se para confirmar o recebimento com segurança.');
  assertSyncProtocolBundle();
  const release=Number(window.AdiFestaBuild.release),
    key=JSON.stringify([currentUser?.uid||'',auth.currentUser?.uid||'',businessId,workspaceGeneration,release]),at=Date.now();
  let result;
  if(reuse&&fiadoWriterProof?.key===key&&at>=fiadoWriterProof.at&&at-fiadoWriterProof.at<=FIADO_WRITER_REUSE_MS)result=fiadoWriterProof.result;
  else{
    let flight=fiadoWriterFlight?.key===key?fiadoWriterFlight:null;
    if(!flight){
      flight={key,promise:window.FirebaseCallable('commitOperationalSync',{kind:'sync_protocol',businessId,workspaceGeneration,
        syncProtocolVersion:1,clientRelease:release}).then(reply=>reply.data??reply)};
      fiadoWriterFlight=flight;
      flight.promise.then(value=>{fiadoWriterProof={key,at:Date.now(),result:value};},()=>{})
        .finally(()=>{if(fiadoWriterFlight===flight)fiadoWriterFlight=null;});
    }
    result=await flight.promise;
  }
  if(result?.fiadoReceiptRouteVersion!==1||scopedReceiptVersion===1&&result.fiadoScopedReceiptVersion!==1||result.businessId!==businessId||result.workspaceGeneration!==workspaceGeneration)
    throw Object.assign(Error('O servidor ainda não confirmou a versão segura de recebimentos. Tente novamente mais tarde.'),{code:'fiado-writer-unavailable'});
  return result;
}
function saleQueueRequiresReview(item) {
  // Previously denied sales may have been re-entered by another operator.
  // A permission fix must not silently replay their commercial effects. This
  // is derived from the durable error, not a version/cutoff or customer ID.
  return ["permission-denied", "sale-recovery-review-required"].includes(item.lastErrorCode) &&
    (item.payload?.writes || []).some((write) =>
      write.entityType === "sales" && write.operation === "create");
}
// Quarantine is separate metadata. The queued packet, including its error,
// payload and original IDs, is evidence and must never be rewritten to hold it.
function queueReviewKey(item) {
  return `${queueKey()}:manualReview:${encodeURIComponent(String(item.queueId || item.operationId || "missing"))}`;
}
function queueArchiveKey(item) {
  return `${queueKey()}:incidentArchive:${encodeURIComponent(String(item.operationId || "missing"))}`;
}
function recoveryResolutionKey(item){return `${queueKey()}:recoveryResolution:${encodeURIComponent(item.operationId||'missing')}`;}
// V242.7 Marca: cadastro offline recusado por falta de Marca (o original é preservado como evidência).
function brandRejectedItem(item){
  return item?.status==='error'&&String(item.lastErrorCode||'').replace(/^(?:functions|firestore)\//,'')==='failed-precondition'&&/exige Marca/.test(String(item.lastErrorMessage||''));
}
function brandCreateIds(item){return (item.payload?.writes||[]).filter(w=>w.entityType==='products'&&w.operation==='create').map(w=>String(w.entityId));}
function readRecoveryResolution(item){
  let value;try{value=JSON.parse(localStorage.getItem(recoveryResolutionKey(item))||'null');}catch{return null;}
  if(!value||!Array.isArray(item.payload?.writes))return null;
  // Recibo "applied" da MESMA operação, conferido no servidor: identidade, empresa, geração, conteúdo e produtos.
  if(value.channel==='brand_recovery'){
    const ids=brandCreateIds(item);
    return value.version===1&&value.status==='applied'&&value.receiptStatus==='applied'&&brandRejectedItem(item)&&
      value.operationId===item.operationId&&value.businessId===item.businessId&&value.actorUid===item.userId&&
      value.workspaceGeneration===(item.workspaceGeneration??0)&&/^[a-f0-9]{64}$/.test(value.payloadHash||'')&&
      value.payloadChecksum===checksumValue(item.payload)&&Array.isArray(value.productIds)&&ids.length>0&&
      value.productIds.length===ids.length&&value.productIds.every((id,i)=>id===ids[i])&&Boolean(value.verifiedAt)?value:null;
  }
  // D5: a stock edit the server rejected atomically never had an effect. The owner
  // closes it with server evidence (no processed marker, product read from the cloud).
  if(value.channel==='rejected_stock_edit')
    return value.status==='closed_without_effects'&&rejectedProductStockUpdate(item)&&value.version===1&&
      value.operationId===item.operationId&&value.businessId===item.businessId&&value.actorUid===item.userId&&
      value.productId===item.payload.writes[0].entityId&&value.payloadChecksum===checksumValue(item.payload)&&
      value.serverProcessed===false&&value.serverProductExists===true&&value.verifiedAt&&value.resolvedByUid===item.userId?value:null;
  if(value.channel==='client_dependency'){
    const writes=item.payload.writes;
    return value.status==='client_confirmed'&&writes.length===1&&writes[0].entityType==='clients'&&writes[0].operation==='create'&&writes[0].entityId===value.clientId&&value.operationId===item.operationId&&value.businessId===item.businessId&&value.actorUid===item.userId&&value.workspaceGeneration===(item.workspaceGeneration??0)&&value.payloadChecksum===checksumValue(item.payload)&&/^[a-f0-9]{64}$/.test(value.payloadHash||'')&&/^[a-f0-9]{64}$/.test(value.contentHash||'')&&value.resolvedAt&&value.resolvedByUid?value:null;
  }
  const sale=item.payload.writes.filter(w=>w.entityType==='sales'&&w.operation==='create');
  if(value.channel==='queued_sale_receipt')return value.status==='applied'&&value.verifiedAt&&
    /^[a-f0-9]{64}$/.test(value.payloadHash||'')&&value.payloadChecksum===checksumValue(item.payload)&&
    value.operationId===item.operationId&&value.businessId===item.businessId&&value.actorUid===item.userId&&
    value.workspaceGeneration===(item.workspaceGeneration??0)&&sale.length===1&&value.saleId===sale[0].entityId&&
    value.spaceId===sale[0].data?.spaceId?value:null;
  if(item.lastErrorCode==='invalid-argument'&&(globalThis.VeconiSyncRejection?.isReason?.(item,'sale_total_mismatch','Total não corresponde aos itens.')??item.lastErrorMessage==='Total não corresponde aos itens.')&&
    (value.channel!=='monetary_recovery'||value.kind!=='monetary_recovery_v1'||value.commercialReceiptConfirmed!==true||value.monetaryPolicy!=='unit4-total-cent-v1'||sale.length!==1||value.totalCents!==Math.round(Number(sale[0].data.valorFinal??sale[0].data.valorTotal)*100)||value.originalTotalCents!==value.totalCents))return null;
  if(value.channel==='financial_maintenance')return value.status==='resolved'&&/^[a-f0-9]{64}$/.test(value.auditHash||'')&&value.resolvedAt&&value.resolvedByUid&&value.operationId===item.operationId&&value.businessId===item.businessId&&value.actorUid===item.userId&&value.workspaceGeneration===(item.workspaceGeneration??0)&&value.payloadChecksum===checksumValue(item.payload||{})&&sale.length===1&&value.saleId===sale[0].entityId&&value.spaceId===sale[0].data?.spaceId?value:null;
  return ['already_recreated','recovered','closed_without_effects'].includes(value.status)&&value.resolvedAt&&value.resolvedByUid&&/^[a-f0-9]{64}$/.test(value.contentHash||'')&&/^[a-f0-9]{64}$/.test(value.payloadHash||'')&&sale.length===1&&value.operationId===item.operationId&&value.saleId===sale[0].entityId&&value.spaceId===sale[0].data?.spaceId&&value.businessId===item.businessId&&value.actorUid===item.userId&&value.workspaceGeneration===(item.workspaceGeneration??0)&&value.payloadChecksum===checksumValue(item.payload||{})?value:null;
}
// Força-tarefa V242.10: a reconciliation or recovery done through financial maintenance
// is first recorded only on the device that ran it. If that local record is lost
// (storage failure, cleanup, restored backup), the original would stay blocked and
// its customer retained although the server already decided it. Recognise the
// decision again from SERVER evidence only: the exact sale, operation, company,
// generation and space, plus the processed marker with its audit hash. Never
// sends, never changes the original packet, and any doubt leaves it blocked.
// V242.12: an original whose server decision was not found is looked up again only
// after MAINTENANCE_RECHECK_MS or on a manual retry, not on every queue pass (each
// lookup is four server reads and delayed the sending of new sales on slow networks).
const MAINTENANCE_RECHECK_MS=10*60*1000,maintenanceEvidenceChecked=new Map();
async function refreshMaintenanceResolutions(isCurrent,options={}){
  if(!currentUser||typeof getDocFromServer!=='function')return 0;
  const bid=activeBusinessId(),generation=DB.getWorkspaceGeneration?.()??0,hex=/^[a-f0-9]{64}$/;
  if(options.force)maintenanceEvidenceChecked.clear();
  const checkKey=item=>[bid,generation,item.operationId,checksumValue(item.payload||{})].join('|');
  const held=readQueue().filter(item=>item.status==='error'&&item.userId===currentUser.uid&&item.businessId===bid&&
    (item.workspaceGeneration??0)===generation&&!readRecoveryResolution(item)&&
    Array.isArray(item.payload?.writes)&&item.payload.writes.length>=1&&
    item.payload.writes.filter(w=>w.entityType==='sales'&&w.operation==='create').length===1&&
    Date.now()-(maintenanceEvidenceChecked.get(checkKey(item))||0)>=MAINTENANCE_RECHECK_MS).slice(0,20);
  let recognised=0;
  for(const item of held){
    if(!isCurrent())return recognised;
    const sale=item.payload.writes.find(w=>w.entityType==='sales'&&w.operation==='create'),saleId=String(sale.entityId||''),reconciliationId='legacy_reconciliation:'+saleId.replaceAll('/','_');
    try{
      const [adjustment,reconciliationMarker,remoteSale,saleMarker]=await Promise.all([
        getDocFromServer(doc(db,'businesses',bid,'balanceAdjustments',reconciliationId)),
        getDocFromServer(doc(db,'businesses',bid,'processedOperations',reconciliationId)),
        getDocFromServer(doc(db,'businesses',bid,'sales',saleId)),
        getDocFromServer(doc(db,'businesses',bid,'processedOperations',String(item.operationId))),
      ]);
      if(!isCurrent()||bid!==activeBusinessId())return recognised;
      // Recorded only after a complete read: a network failure is retried on the next pass.
      maintenanceEvidenceChecked.set(checkKey(item),Date.now());
      const a=adjustment.exists()?adjustment.data():null,m=reconciliationMarker.exists()?reconciliationMarker.data():null,
        s=remoteSale.exists()?remoteSale.data():null,sm=saleMarker.exists()?saleMarker.data():null;
      let evidence=null;
      if(a&&m&&a.resolutionStatus==='resolved_by_reconciliation'&&String(a.resolvedSaleId)===saleId&&String(a.resolvedOperationId)===String(item.operationId)&&
        a.businessId===bid&&(a.workspaceGeneration??0)===generation&&a.spaceId===sale.data?.spaceId&&a.resolvedAt&&a.actorUid&&
        m.status==='processed'&&m.eventKind==='balance_reconciliation'&&m.businessId===bid&&(m.workspaceGeneration??0)===generation&&hex.test(m.maintenanceRequestHash||''))
        evidence={auditHash:m.maintenanceRequestHash,resolutionId:reconciliationId,resolvedByUid:a.actorUid,resolvedAt:a.resolvedAt,serverDecision:'resolved_by_reconciliation'};
      else if(s&&sm&&s.recoverySource==='reviewed_only_local_sale'&&String(s.operationId)===String(item.operationId)&&s.businessId===bid&&
        (s.workspaceGeneration??0)===generation&&s.spaceId===sale.data?.spaceId&&s.recoveredAt&&s.recoveredByUid&&
        sm.status==='processed'&&sm.eventKind==='sale'&&sm.businessId===bid&&hex.test(sm.maintenanceRequestHash||''))
        evidence={auditHash:sm.maintenanceRequestHash,resolutionId:String(item.operationId),resolvedByUid:s.recoveredByUid,resolvedAt:s.recoveredAt,serverDecision:'recovered'};
      if(!evidence)continue;
      const live=readQueue().find(q=>q.operationId===item.operationId);
      if(!live||checksumValue(live.payload)!==checksumValue(item.payload)||readRecoveryResolution(live))continue;
      localStorage.setItem(recoveryResolutionKey(item),JSON.stringify({channel:'financial_maintenance',status:'resolved',operationId:item.operationId,saleId,businessId:bid,
        spaceId:sale.data.spaceId,actorUid:item.userId,workspaceGeneration:item.workspaceGeneration??0,payloadChecksum:checksumValue(item.payload),...evidence,
        source:'server_evidence',verifiedAt:now()}));
      recognised++;
    }catch{/* Unreadable evidence never resolves, resends or alters an original. */}
  }
  return recognised;
}
async function refreshRecoveryResolutions(isCurrent,options={}){
  try{if(typeof refreshMaintenanceResolutions==='function'&&await refreshMaintenanceResolutions(isCurrent,options)&&isCurrent()&&typeof updateQueueState==='function')updateQueueState();}catch{/* evidence is optional */}
  if(typeof window.FirebaseCallable!=='function'||!window.SaleRecoveryClient)return;
  const clientDependency=i=>i.lastErrorCode==='permission-denied'&&i.payload?.writes?.length===1&&i.payload.writes[0].entityType==='clients'&&i.payload.writes[0].operation==='create';
  const monetary=i=>i.lastErrorCode==='invalid-argument'&&(globalThis.VeconiSyncRejection?.isReason?.(i,'sale_total_mismatch','Total não corresponde aos itens.')??i.lastErrorMessage==='Total não corresponde aos itens.')&&(i.payload?.writes||[]).some(w=>w.entityType==='sales'&&w.operation==='create');
  const held=readQueue().filter(i=>(saleQueueRequiresReview(i)||clientDependency(i)||monetary(i))&&!readRecoveryResolution(i)&&i.userId===currentUser?.uid&&i.businessId===activeBusinessId());
  for(let offset=0;offset<held.length;offset+=20){
    const batch=held.slice(offset,offset+20),key=queueKey();
    try{
      const checks=await Promise.all(batch.map(async item=>{
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(window.SaleRecoveryClient.canonical(item.payload)));
        const payloadHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
        return clientDependency(item)?{kind:'client_dependency',operationId:item.operationId,clientId:item.payload.writes[0].entityId,payloadHash}:{...(monetary(item)?{kind:'monetary_analysis_v1'}:{}),operationId:item.operationId,saleId:item.payload.writes.find(w=>w.entityType==='sales'&&w.operation==='create').entityId,payloadHash};
      }));
      if(!isCurrent())return;
      const response=await window.FirebaseCallable('listSaleRecoveryReviews',{businessId:activeBusinessId(),workspaceGeneration:window.DB?.getWorkspaceGeneration?.()??0,resolutionChecks:checks});
      if(!isCurrent()||key!==queueKey())return;
      const result=response.data??response;
      for(const item of batch){
        const check=checks.find(c=>c.operationId===item.operationId),r=result.items?.find(r=>r.operationId===item.operationId);
        if(clientDependency(item)){
          if(!r||r.kind!=='client_dependency'||r.status!=='client_confirmed'||r.clientId!==check.clientId||r.payloadHash!==check.payloadHash||r.businessId!==item.businessId||r.actorUid!==item.userId||r.workspaceGeneration!==(item.workspaceGeneration??0)||!r.resolvedAt||!r.resolvedByUid||!/^[a-f0-9]{64}$/.test(r.contentHash||''))continue;
          const live=readQueue().find(q=>q.operationId===item.operationId);if(!live||checksumValue(live.payload)!==checksumValue(item.payload))continue;
          localStorage.setItem(recoveryResolutionKey(item),JSON.stringify({...r,channel:'client_dependency',payloadChecksum:checksumValue(item.payload),verifiedAt:now()}));continue;
        }
        const sale=item.payload.writes.find(w=>w.entityType==='sales'&&w.operation==='create');
        if(monetary(item)&&(!r||r.kind!=='monetary_recovery_v1'||r.commercialReceiptConfirmed!==true||r.monetaryPolicy!=='unit4-total-cent-v1'||r.totalCents!==Math.round(Number(sale.data.valorFinal??sale.data.valorTotal)*100)||r.originalTotalCents!==r.totalCents))continue;
        if(!r||!['already_recreated','recovered','closed_without_effects'].includes(r.status)||r.payloadHash!==check.payloadHash||r.saleId!==check.saleId||r.businessId!==item.businessId||r.actorUid!==item.userId||r.spaceId!==sale.data.spaceId||r.workspaceGeneration!==(item.workspaceGeneration??0)||!r.resolvedAt||!r.resolvedByUid||!/^[a-f0-9]{64}$/.test(r.contentHash||''))continue;
        const live=readQueue().find(q=>q.operationId===item.operationId);
        if(!live||checksumValue(live.payload)!==checksumValue(item.payload))continue;
        localStorage.setItem(recoveryResolutionKey(item),JSON.stringify({...r,...(monetary(item)?{channel:'monetary_recovery'}:{}),payloadChecksum:checksumValue(item.payload),verifiedAt:now()}));
      }
    }catch{/* Failed verification never authorizes replay or changes the original packet. */}
  }
  if(isCurrent())updateQueueState();
}
function readQueueArchive(item) {
  const raw = localStorage.getItem(queueArchiveKey(item));
  if (!raw) return null;
  let value;try { value = JSON.parse(raw); } catch { /* fail closed */ }
  if (!value || value.status !== "archived" || value.operationId !== item.operationId ||
      value.businessId !== item.businessId || value.actorUid !== item.userId ||
      value.payloadChecksum !== checksumValue(item.payload || {}) || value.commercialEffectsApplied !== false)
    throw Object.assign(Error("O recibo do arquivamento precisa de revisão. Nenhum envio foi permitido."),
      {code:"queue-archive-evidence-invalid"});
  return value;
}
function preservedQueueMessage(counts = queueCounts()) {
  if (counts.active || counts.corrupt) return "";
  if (Number(window.AdiFestaBuild?.release)>=202 && readQueue().some(item=>queueQuarantineReason(item)==='sync_protocol_upgrade_review'))
    return 'Operações de versão anterior preservadas para revisão. Nenhuma será reenviada automaticamente. Não refaça vendas; solicite análise da fila.';
  if (counts.quarantined) return `${counts.quarantined} ocorrência${counts.quarantined === 1 ? " preservada" : "s preservadas"} para análise. Nenhuma sincronização pendente.`;
  if (counts.archived) return `Nenhuma sincronização pendente. ${counts.archived} ocorrência${counts.archived === 1 ? " resolvida preservada" : "s resolvidas preservadas"} para auditoria.`;
  return "";
}
function readQueueReview(item) {
  const raw = localStorage.getItem(queueReviewKey(item));
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); } catch { /* fail closed */ }
  if (!value || value.status !== "quarantined" ||
      value.operationId !== String(item.operationId || "") ||
      value.businessId !== String(item.businessId || "") ||
      value.userId !== String(item.userId || ""))
    throw Object.assign(Error("A evidência da quarentena precisa de revisão."),
      {code:"queue-quarantine-evidence-invalid"});
  return value;
}
function isHistoricalProjectionBatch(item) {
  if (!["simple", "legacy"].includes(item.payload?.eventKind || "simple")) return false;
  const writes = item.payload?.writes;
  if (!Array.isArray(writes) || !writes.length || !writes.some(w=>w.entityType === "sales")) return false;
  const metadata = new Set(["operationId","idempotencyKey","businessId","entityType","action","createdAt","schemaVersion"]);
  const privateFields = {products:["custo","cost"],productVariants:["cost","custo"],sales:["custoTotal","lucro"]};
  let privateChanges = false;
  const onlyProjection = writes.every(write => {
    const fields = privateFields[write.entityType];
    if (!fields || write.operation !== "update" || !write.data || typeof write.data !== "object") return false;
    const keys = Object.keys(write.data);
    if (keys.some(key=>fields.includes(key))) privateChanges = true;
    return keys.every(key=>fields.includes(key) || metadata.has(key));
  });
  return onlyProjection && privateChanges;
}
function settingsQueueRequiresPermission(item) {
  // A permission hold is not a judgement about the original config fields.
  // Only this principal's standalone configuration packet is classified here;
  // commercial/mixed packets and unknown sessions retain their existing flow.
  const writes = item.payload?.writes;
  const context = window.BusinessContext?.get?.();
  return typeof window.TeamAccess?.has === "function" && Boolean(currentUser?.uid) &&
    currentUser?.uid === auth.currentUser?.uid && item.userId === currentUser?.uid &&
    item.businessId === activeBusinessId() && state.userProfile?.businessId === item.businessId &&
    context?.loading === false && !context.error &&
    ["owner", "platform_admin", "manager", "seller", "stock"].includes(context.role) &&
    context.businessId === item.businessId && context.userProfile?.uid === currentUser.uid &&
    context.userProfile?.businessId === item.businessId &&
    context.userProfile?.active !== false && Array.isArray(context.permissions) &&
    (!context.member?.status || context.member.status === "active") &&
    (item.workspaceGeneration ?? 0) === (window.DB?.getWorkspaceGeneration?.() ?? 0) &&
    ["simple", "legacy"].includes(item.payload?.eventKind || "simple") &&
    Array.isArray(writes) && writes.length > 0 && writes.every(write =>
      write.entityType === "settings" && write.entityId === "default" &&
      ["create", "update"].includes(write.operation)) && window.TeamAccess.has("settings.manage") === false;
}
function queueSettingsDiagnostic(item) {
  const held = readQueueReview(item)?.reason === "settings_permission_required" ||
    settingsQueueRequiresPermission(item);
  if (!held) return null;
  return {stage:"settings_permission_preflight",collection:"settings",
    path:`businesses/${item.businessId}/settings/default`,requiredPermission:"settings.manage",
    code:"settings-permission-required",replayBlocked:true,
    originalErrorPath:item.lastErrorPath || null,
    message:"Configuração preservada. Este perfil não pode enviá-la; sincronizar novamente não libera essa permissão."};
}
function retireSettingsPermissionFailure(item) {
  // Only retire an active error explicitly attributed to this preserved packet.
  // Listener, network, mixed/commercial errors and all historical evidence stay.
  const failure = state.syncFailure;
  if (queueQuarantineReason(item) !== "settings_permission_required" ||
      failure?.operationId !== item.operationId || failure.businessId !== item.businessId ||
      failure.actorUid !== item.userId || failure.code !== "permission-denied") return;
  state.syncFailure = null;
}
function queueQuarantineReason(item) {
  if(readRecoveryResolution(item))return 'recovery_resolved';
  if (readQueueArchive(item)) return "archived";
  const review = readQueueReview(item);
  if (review) return review.reason || "quarantined";
  if (item.lastErrorCode === "queue-operation-archived") return "remote_archive_fence";
  if (["quarantined","manual_review","archived"].includes(item.status) ||
      ["quarantined","manual_review","archived"].includes(item.reviewStatus) ||
      item.quarantined === true || item.reviewRequired === true)
    return "explicit_manual_review";
  if (isHistoricalProjectionBatch(item)) return "historical_projection_without_user_action";
  if (settingsQueueRequiresPermission(item)) return "settings_permission_required";
  if(item.lastErrorCode==='permission-denied'&&item.payload?.writes?.length===1&&item.payload.writes[0].entityType==='clients'&&item.payload.writes[0].operation==='create')
    return 'customer_permission_required';
  if (Number(window.AdiFestaBuild?.release)>=202 && item.syncProtocolVersion!==1)
    return 'sync_protocol_upgrade_review';
  return "";
}
function queueManualReviewReason(item) {
  return queueQuarantineReason(item) || (paymentQueueRequiresReview(item) ? 'payment_recovery_review_required' :
    paymentQueueDependsOnReview(item,readQueue()) ? 'payment_financial_dependency' :
    stockQueueDependsOnRejection(item,readQueue()) ? 'product_stock_dependency' :
    saleQueueRequiresReview(item) ? "sale_recovery_review_required" : "");
}
function queuedProductIds(item){
  const products=new Set();
  for(const write of Array.isArray(item.payload?.writes)?item.payload.writes:[]){
    if(!write)continue;
    if(write.entityType==='products')products.add(write.entityId);
    for(const row of [write.data,write.before]){
      if(write.entityType==='productVariants'&&row?.parentProductId)products.add(row.parentProductId);
      if(write.entityType==='stockMovements'&&row?.produtoId)products.add(row.produtoId);
      if(write.entityType==='sales'&&Array.isArray(row?.itens))
        for(const line of row.itens)if(line?.produtoId||line?.productId)products.add(line.produtoId||line.productId);
    }
  }
  return products;
}
function stockQueueDependsOnRejection(item,queue){
  const products=queuedProductIds(item);
  if(!products.size)return false;
  for(const prior of queue){
    if(item.queueId&&prior.queueId===item.queueId)break;
    if(prior.businessId===item.businessId&&prior.userId===item.userId&&
      (prior.workspaceGeneration??0)===(item.workspaceGeneration??0)&&rejectedProductStockUpdate(prior)&&
      products.has(prior.payload.writes[0].entityId)&&!readQueueArchive(prior)&&!readRecoveryResolution(prior)){
      if(!saleIndependentOfRejectedStock(item,prior.payload.writes[0]))return true;
    }
  }
  return false;
}
function saleIndependentOfRejectedStock(item,write){
  const writes=item.payload.writes;
  if(!writes.some(w=>w.entityType==='sales'&&w.data?.itens?.some(line=>(line.produtoId||line.productId)===write.entityId))||
     writes.some(w=>w.entityType==='stockMovements'&&w.data?.produtoId===write.entityId||w.entityType==='products'&&w.entityId===write.entityId))return false;
  const noStock=product=>product?.itemKind==='service'||product?.semControleEstoque===true||product?.controlaEstoque===false;
  const stockOnly=['estoqueAtual','estoque','totalStock','stock','hasAvailableStock','atualizadoEm','updatedAt'];
  // The rejected write must not establish the product's selling mode or change catalog data.
  return noStock(write.before)&&Object.keys(write.data||{}).every(key=>stockOnly.includes(key))&&
    noStock(DB.carregar().produtos?.find(product=>product.id===write.entityId));
}
// Service proof is advisory for new drafts only; the server still validates every sale.
// Never upload/retry the queue here: old rejected operations must remain untouched.
function serviceConfigurationCanonical(value){
  const sort=v=>Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;
  return JSON.stringify(sort(value));
}
function serviceConfigurationRequest(sale){
  const rows=(sale.itens||[]).filter(i=>i.serviceExecution).map(i=>({productId:i.produtoId||i.productId,
    configurationId:i.serviceExecution.configurationId,
    ...(i.serviceExecution.pricingSnapshot?{pricingSnapshot:i.serviceExecution.pricingSnapshot}:{}),
    ...(i.serviceCostSnapshot?.configuration?{costConfiguration:i.serviceCostSnapshot.configuration}:{})}));
  return [...new Map(rows.map(r=>[JSON.stringify(r),r])).values()];
}
function serviceConfigurationIdentity(spaceId){
  return {businessId:activeBusinessId(),actorUid:currentUser?.uid,workspaceGeneration:DB.getWorkspaceGeneration?.()??0,spaceId};
}
function serviceConfigurationProof(sale){
  const items=serviceConfigurationRequest(sale),identity=serviceConfigurationIdentity(sale.spaceId);
  const signature=serviceConfigurationCanonical({identity,items});
  const key='adiFesta:'+identity.businessId+':'+identity.actorUid+':service-configuration:'+checksumValue(signature);
  return {items,identity,signature,key};
}
function assertServiceConfigurations(sale){
  const proof=serviceConfigurationProof(sale);if(!proof.items.length)return;
  let receipt;try{receipt=JSON.parse(localStorage.peekItem(proof.key)||'null');}catch{}
  if(!receipt?.confirmed||receipt.signature!==proof.signature)
    throw Object.assign(Error('Confirme a configuração deste serviço com internet antes de vender. O carrinho foi preservado; nenhuma venda foi registrada.'),{code:'service-configuration-unconfirmed'});
}
async function prepareServiceConfigurations(sale){
  const proof=serviceConfigurationProof(sale);if(!proof.items.length)return;
  const scope=captureCloudReadScope();
  const check=()=>{assertCloudReadScope(scope);if(JSON.stringify(serviceConfigurationIdentity(sale.spaceId))!==JSON.stringify(proof.identity)||window.SpaceContext?.salesId?.()&&window.SpaceContext.salesId()!==sale.spaceId)throw Error('A sessão ou espaço mudou. O carrinho foi preservado.');};
  check();
  if(navigator.onLine===false){assertServiceConfigurations(sale);return;}
  if(!window.FirebaseCallable)throw Error('A conferência do serviço está indisponível. O carrinho foi preservado.');
  let timer;
  try{
    const response=await Promise.race([window.FirebaseCallable('getOperationalSyncReceipt',{
      kind:'service_configuration',...proof.identity,items:proof.items}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Tempo limite na conferência do serviço.'),{code:'deadline-exceeded'})),8000);})]);
    check();const receipt=response?.data??response;
    if(!receipt?.confirmed||serviceConfigurationCanonical(receipt.request)!==serviceConfigurationCanonical(proof.items)||
      Object.keys(proof.identity).some(k=>receipt[k]!==proof.identity[k]))throw Object.assign(Error('O servidor não confirmou esta configuração. O carrinho foi preservado.'),{code:'service-configuration-unconfirmed'});
    localStorage.setItem(proof.key,JSON.stringify({confirmed:true,signature:proof.signature}));
    await DB.flush?.();check();
  }catch(error){
    check();
    if(['unavailable','deadline-exceeded','network-request-failed'].includes(String(error.code||'').replace(/^functions\//,''))){
      // A previously verified immutable version supports offline drafts, not a fabricated confirmation.
      assertServiceConfigurations(sale);return;
    }
    localStorage.setItem(proof.key,'null');throw error;
  }finally{clearTimeout(timer);}
}

function assertSaleQueueDependencies(sale,writes=[{entityType:'sales',data:sale}]){
  const queue=readQueueStrict({readOnly:true}),item={businessId:activeBusinessId(),userId:currentUser?.uid,
    workspaceGeneration:DB.getWorkspaceGeneration?.()??0,payload:{writes}};
  if(stockQueueDependsOnRejection(item,queue))
    throw Object.assign(Error('O produto tem uma pendência de estoque. Abra Sincronização → Ver detalhes antes de concluir a venda.'),
      {code:'sale-stock-review-required'});
  if(sale.clienteId&&(sale.status==='fiado'||sale.formaPagamento==='fiado'))assertCustomerPaymentReview(sale.clienteId);

  const products=queuedProductIds(item);
  const renewalLines=record=>(record.itens||[]).filter(line=>line.productType==='recurring'||line.recurringActivation);
  const renewals=renewalLines(sale);
  for(const previous of queue){
    if(previous.businessId!==item.businessId||previous.userId!==item.userId||
       (previous.workspaceGeneration??0)!==item.workspaceGeneration)continue;
    const earlier=(previous.payload?.writes||[]).find(write=>write.entityType==='sales'&&write.operation==='create')?.data;
    if(!earlier)continue;
    const stock=(previous.payload.writes||[]).some(write=>write.entityType==='stockMovements'&&
      write.operation==='create'&&products.has(write.data?.produtoId));
    const renewal=renewals.length>0&&sale.clienteId&&sale.clienteId===earlier.clienteId&&sale.spaceId===earlier.spaceId&&
      renewalLines(earlier).some(line=>renewals.some(next=>line.produtoId===next.produtoId&&
        (!line.recurringActivation?.subscriptionId||!next.recurringActivation?.subscriptionId||
         line.recurringActivation.subscriptionId===next.recurringActivation.subscriptionId)));
    if(!stock&&!renewal)continue;
    const state=classifyQueueOperation(previous);
    if((state.reviewRequired||state.category==='error'&&state.replayBlocked)&&!['resolved','archived'].includes(state.category))
      throw Object.assign(Error('Uma venda anterior do mesmo estoque ou vigência aguarda revisão em Sincronização. Confira a operação original antes de concluir outra.'),
        {code:'sale-dependency-review-required'});
  }
}
function preserveQueueQuarantine(item) {
  if(readRecoveryResolution(item))return false;
  const reason = queueQuarantineReason(item);
  if (!reason) return false;
  const existing = readQueueReview(item);
  if (existing) {
    if (existing.originalPacketJson !== JSON.stringify(item))
      throw Object.assign(Error("A operação difere da evidência preservada. Nenhum envio foi permitido."),
        {code:"queue-quarantine-evidence-conflict"});
    return true;
  }
  localStorage.setItem(queueReviewKey(item), JSON.stringify({
    version:1,status:"quarantined",reason,recordedAt:now(),
    operationId:String(item.operationId || ""),queueId:String(item.queueId || ""),
    businessId:String(item.businessId || ""),userId:String(item.userId || ""),
    payloadChecksum:checksumValue(item.payload || {}),originalPacketJson:JSON.stringify(item),
  }));
  return true;
}
const incidentArchiveTasks = new Map();
async function resolveRejectedStockEdit(operationId) {
  if (!navigator.onLine) throw Error('Conecte-se para conferir a nuvem. Nada foi alterado.');
  await validateUser();
  const generation = syncSessionGeneration, uid = currentUser?.uid, bid = activeBusinessId(), key = queueKey();
  const assertOrigin = () => {
    if (generation !== syncSessionGeneration || currentUser?.uid !== uid || activeBusinessId() !== bid || queueKey() !== key)
      throw Object.assign(Error('A sessão mudou. Nada foi alterado.'), {code:'sync-session-obsolete'});
  };
  const context = window.BusinessContext?.get?.();
  if (context?.businessId !== bid || context?.role !== 'owner' || context?.business?.ownerId !== uid)
    throw Error('Somente o proprietário pode liberar este produto.');
  const item = readQueueStrict({readOnly:true}).find(entry => entry.operationId === operationId);
  if (!item || item.userId !== uid || item.businessId !== bid || (item.workspaceGeneration??0) !== (DB.getWorkspaceGeneration?.()??0) ||
      !rejectedProductStockUpdate(item) || readRecoveryResolution(item) || readQueueArchive(item))
    throw Error('Esta operação não é uma edição de estoque recusada pendente desta conta.');
  const original = JSON.stringify(item), productId = item.payload.writes[0].entityId;
  // Server evidence: the rejected commit never wrote its idempotency marker, and the
  // product exists in the cloud. Nothing is written to the server.
  const [marker, product] = await Promise.all([
    getDocFromServer(doc(db,'businesses',bid,'processedOperations',operationId)),
    getDocFromServer(doc(db,'businesses',bid,'products',productId))]);
  assertOrigin();
  if (marker.exists()) throw Error('A nuvem registra esta operação. Ela exige revisão; nada foi alterado.');
  if (!product.exists()) throw Error('O produto não existe na nuvem. Nada foi alterado.');
  if (JSON.stringify(readQueueStrict({readOnly:true}).find(entry => entry.operationId === operationId)) !== original)
    throw Error('A fila mudou durante a conferência. Nada foi alterado.');
  const cloud = product.data(), resolution = {version:1, channel:'rejected_stock_edit', status:'closed_without_effects',
    operationId, businessId:bid, actorUid:uid, resolvedByUid:uid, productId, payloadChecksum:checksumValue(item.payload),
    serverProcessed:false, serverProductExists:true, serverStock:Number(cloud.estoqueAtual ?? cloud.estoque ?? 0),
    verifiedAt:now()};
  localStorage.setItem(recoveryResolutionKey(item), JSON.stringify(resolution));
  // Bring the cloud product back when no other queued operation still writes it.
  applyCloudCollection('products', [{id:product.id, ...cloud}], {authoritative:true});
  await DB.flush?.(); assertOrigin(); updateQueueState();
  return resolution;
}
// V242.7 Marca: cadastros desta conta recusados por falta de Marca (somente leitura).
function brandRecoveryQueue(){
  return readQueue().filter(item=>brandRejectedItem(item)&&brandRecoveryOwn(item)&&!classifyQueueOperation(item).replayBlocked);
}
function brandRecoveryOwn(item){
  return item.userId===currentUser?.uid&&item.businessId===activeBusinessId()&&(item.workspaceGeneration??0)===(DB.getWorkspaceGeneration?.()??0);
}
// Recuperações já confirmadas por recibo (registro brand_recovery válido): a conclusão local pode ser retomada.
function brandRecoveryResolved(){
  return readQueue().filter(item=>brandRejectedItem(item)&&brandRecoveryOwn(item)&&readRecoveryResolution(item)?.channel==='brand_recovery');
}
// V242.7 Marca: confirma UMA recuperação pelo recibo da própria operação. Não processa nem reenvia a fila.
// Recibo "applied" do mesmo conteúdo: grava o registro rastreável; o original fica preservado como ocorrência
// resolvida (nunca reenviado, como os demais canais de resolução) e só então a cópia local é concluída.
// Interrompido depois do registro, a mesma chamada retoma SOMENTE esta operação, sem novo envio.
async function confirmBrandRecovery(operationId){
  if(!navigator.onLine)return{status:'pending',operationId};
  await validateUser();
  const generation=syncSessionGeneration,uid=currentUser?.uid,bid=activeBusinessId(),key=queueKey();
  const assertOrigin=()=>{
    if(generation!==syncSessionGeneration||currentUser?.uid!==uid||auth.currentUser?.uid!==uid||activeBusinessId()!==bid||queueKey()!==key)
      throw Object.assign(Error('A sessão mudou. Nada foi alterado.'),{code:'sync-session-obsolete'});
  };
  const resumed=brandRecoveryResolved().find(entry=>entry.operationId===operationId);
  const item=resumed||brandRecoveryQueue().find(entry=>entry.operationId===operationId);
  if(!item)return{status:'not_pending',operationId};
  const receipt=await readQueuedOperationStatus(item,{held:true});
  assertOrigin();
  if(receipt.status!=='applied'||(resumed&&readRecoveryResolution(item)?.payloadHash!==receipt.payloadHash))return{status:'pending',operationId};
  const productIds=brandCreateIds(item);
  const products=await Promise.all(productIds.map(id=>getDocFromServer(doc(db,'businesses',bid,'products',id))));
  assertOrigin(); receipt.assertOriginal();
  if(products.some(p=>!p.exists()))return{status:'pending',operationId};
  if(!resumed)localStorage.setItem(recoveryResolutionKey(item),JSON.stringify({version:1,channel:'brand_recovery',status:'applied',receiptStatus:'applied',
    operationId,businessId:bid,actorUid:uid,workspaceGeneration:item.workspaceGeneration??0,payloadHash:receipt.payloadHash,
    payloadChecksum:checksumValue(item.payload),productIds,verifiedAt:now()}));
  if(readRecoveryResolution(item)?.channel!=='brand_recovery')return{status:'pending',operationId};
  // Edição local pendente do mesmo produto: a cópia local e a edição são preservadas (sem reconciliação nesta versão);
  // o resultado diferencia "confirmado na nuvem" de "cópia local atualizada".
  const pendingLocal=pendingIds('products'),localPending=productIds.filter(id=>pendingLocal.has(String(id)));
  applyCloudCollection('products',products.filter(p=>!pendingLocal.has(String(p.id))).map(p=>({id:p.id,...p.data()})),{authoritative:true});
  await DB.flush?.(); assertOrigin(); updateQueueState();
  return{status:'applied',operationId,productIds,resumed:Boolean(resumed),localUpdated:localPending.length===0,localPending};
}
async function archiveQuarantinedOperation(operationId) {
  if (incidentArchiveTasks.has(operationId)) return incidentArchiveTasks.get(operationId);
  const task = (async () => {
    await validateUser();
    const generation = syncSessionGeneration, uid = currentUser?.uid, businessId = activeBusinessId(), key = queueKey();
    const assertOrigin = () => {
      if (generation !== syncSessionGeneration || currentUser?.uid !== uid || activeBusinessId() !== businessId || queueKey() !== key)
        throw Object.assign(Error("A sessão mudou. A evidência foi preservada; abra novamente o diagnóstico na conta de origem."), {code:"sync-session-obsolete"});
    };
    const item = readQueueStrict().find(entry => entry.operationId === operationId);
    if (!item || item.userId !== uid || item.businessId !== businessId || !queueQuarantineReason(item))
      throw Error("Somente uma ocorrência em quarentena da conta atual pode ser arquivada.");
    if (['settings_permission_required','sync_protocol_upgrade_review','customer_permission_required'].includes(queueQuarantineReason(item)))
      throw Error("Esta operação está preservada para análise de autorização ou versão. Não será arquivada nem reenviada por esta ação.");
    preserveQueueQuarantine(item);
    const evidence = readQueueReview(item), originalPacketJson = evidence.originalPacketJson;
    if (JSON.stringify(item) !== originalPacketJson) throw Error("O pacote difere da evidência original. O arquivamento foi interrompido.");
    await DB.flush?.();assertOrigin();
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(originalPacketJson));assertOrigin();
    const contentHash = Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
    const response = await window.FirebaseCallable("archiveSyncIncident", {
      businessId,workspaceGeneration:DB.getWorkspaceGeneration(),originalPacketJson,contentHash,
      payloadChecksum:evidence.payloadChecksum,
    });assertOrigin();
    const receipt = response.data ?? response;
    if (receipt.status !== "archived" || receipt.operationId !== operationId || receipt.businessId !== businessId ||
        receipt.actorUid !== uid || receipt.contentHash !== contentHash || receipt.payloadChecksum !== evidence.payloadChecksum ||
        receipt.commercialEffectsApplied !== false || !receipt.archivedBy || !receipt.archivedAt)
      throw Error("O encerramento não foi confirmado. O original continua preservado e sem reenvio.");
    if (JSON.stringify(readQueueStrict().find(entry=>entry.operationId === operationId)) !== originalPacketJson)
      throw Error("A fila mudou. A evidência remota foi preservada; revise antes de continuar.");
    // Append a separate receipt. Neither the original queue nor its quarantine
    // evidence is rewritten/deleted, even after a lost response or account swap.
    localStorage.setItem(queueArchiveKey(item), JSON.stringify(receipt));
    await DB.flush?.();assertOrigin();updateQueueState();
    return receipt;
  })().finally(()=>incidentArchiveTasks.delete(operationId));
  incidentArchiveTasks.set(operationId,task);return task;
}
const queuePreflight = (item) => {
  if(paymentQueueRequiresReview(item)||paymentQueueDependsOnReview(item,readQueue()))
    return {ok:false,code:'payment-review-required',message:'Recebimento ou dependência financeira preservados. Utilize a conferência explícita do original.'};
  if (queueQuarantineReason(item))
    return {ok:false,code:"queue-quarantined",message:"Operação em quarentena. O registro original foi preservado para revisão, sem envio."};
  const businessId = activeBusinessId(),
    writes = Array.isArray(item.payload?.writes) ? item.payload.writes : [];
  const generation=window.DB.getWorkspaceGeneration();
  if((item.workspaceGeneration??0)!==generation||writes.some(write=>
    write.data?.workspaceGeneration!==undefined&&write.data.workspaceGeneration!==generation))
    return{ok:false,code:'workspace-generation-mismatch',message:'Operação de um ambiente anterior bloqueada. Ela não será reenviada após a restauração.'};
  if (!item.operationId)
    return { ok: false, code: "operation-id-missing", message: "OperationId ausente." };
  if (item.businessId !== businessId)
    return {
      ok: false,
      code: "business-mismatch",
      message: "O businessId da operação não corresponde à empresa atual.",
    };
  if (item.userId && item.userId !== currentUser?.uid)
    return {
      ok: false,
      code: "user-mismatch",
      message: "A operação pertence a outra sessão autenticada.",
    };
  if (saleQueueRequiresReview(item))
    return { ok: false, code: "sale-recovery-review-required",
      message: "Venda preservada neste aparelho, aguardando revisão. O reenvio automático foi bloqueado para evitar efeitos duplicados." };
  if (!writes.length)
    return { ok: false, code: "empty-transaction", message: "A operação não possui gravações." };
  if(writes.some(write=>{
    const existing=window.DB?.carregar?.()?.[SOURCES[write.entityType]?.key]?.find(record=>String(record.id)===String(write.entityId));
    return window.IntegrityAudit?.legacyFixtureIdentity(write.entityType,{...existing,...write.data,id:write.entityId},businessId);
  }))return{ok:false,code:'legacy-fixture-upload-blocked',message:'Registro de demonstração legado: envio bloqueado. Revise somente o armazenamento local.'};
  const invalid = writes.find(
    (write) =>
      !CLOUD_NAMES.includes(write.entityType) ||
      !String(write.entityId || "") ||
      !["create", "update"].includes(write.operation),
  );
  if (invalid)
    return {
      ok: false,
      code: "invalid-path",
      message: `Caminho não suportado: ${invalid.entityType || "coleção ausente"}.`,
    };
  return { ok: true };
};
// Recovery is a separate explicit channel. These functions never rewrite the
// original queue packet, retry it automatically, or manufacture a replacement.
function paymentReceiptKey(item){return `${queueKey()}:paymentReceipt:${encodeURIComponent(item.operationId)}`;}
const paymentReceiptPersisting=new Set();
function readPaymentRecoveryReceipt(item){
  if(!Array.isArray(item.payload?.writes))return null;
  let r;try{const key=paymentReceiptKey(item);if(paymentReceiptPersisting.has(key))return null;r=JSON.parse((typeof localStorage.peekItem==='function'?localStorage.peekItem(key):localStorage.getItem(key))||'null');}catch{return null;}
  const p=(item.payload?.writes||[]).find(w=>w.entityType==='payments'&&w.operation==='create');
  return r?.confirmed===true&&r.status==='confirmed'&&r.operationId===item.operationId&&r.businessId===item.businessId&&r.actorUid===item.userId&&r.workspaceGeneration===(item.workspaceGeneration??0)&&r.paymentId===p?.entityId&&r.clientId===(p?.data.clienteId||p?.data.clientId)&&r.amount===p?.data.valor&&r.paymentDate===p?.data.data&&r.payloadChecksum===checksumValue(item.payload)&&/^[a-f0-9]{64}$/.test(r.originalPayloadHash||'')&&r.resolvedAt?r:null;
}
function paymentCanonical(v){const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;return JSON.stringify(sort(v));}
async function paymentHash(v){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(paymentCanonical(v)))),b=>b.toString(16).padStart(2,'0')).join('');}
function paymentReviewOrigin(operationId,{allowResolved=false}={}){
  const uid=currentUser?.uid,bid=activeBusinessId(),generation=DB.getWorkspaceGeneration?.()??0,key=queueKey(),session=syncSessionGeneration;
  const matches=()=>readQueueStrict({readOnly:true}).filter(p=>p.operationId===operationId);
  const items=matches(),item=items[0],scope=captureCloudReadScope();
  if(items.length!==1||!item||item.userId!==uid||uid!==auth.currentUser?.uid||item.businessId!==bid||(item.workspaceGeneration??0)!==generation||(!paymentQueueRequiresReview(item)&&!(allowResolved&&readPaymentRecoveryReceipt(item))))throw Error('Entre na conta de origem e selecione um recebimento rejeitado preservado.');
  const json=JSON.stringify(item),assertCurrent=()=>{
    assertCloudReadScope(scope);
    const current=matches();
    if(session!==syncSessionGeneration||uid!==currentUser?.uid||uid!==auth.currentUser?.uid||key!==queueKey()||bid!==activeBusinessId()||generation!==(DB.getWorkspaceGeneration?.()??0)||current.length!==1||JSON.stringify(current[0])!==json)throw Error('A sessão ou o original mudou. Nenhuma nova tentativa será feita.');
  };
  return {item:JSON.parse(json),assertCurrent,bid,generation,key};
}
async function persistedPaymentOriginal(origin){
  const matches=[],add=value=>{if(typeof value==='string'){try{value=JSON.parse(value);}catch{return;}}for(const p of Array.isArray(value)?value:[value])if(p?.operationId===origin.item.operationId&&p.businessId===origin.bid&&p.userId===origin.item.userId&&(p.workspaceGeneration??0)===origin.generation)matches.push(p);};
  // Exact namespace and queue field only; no cache clearing, flush or lazy import.
  if(window.indexedDB){
    const database=await new Promise((resolve,reject)=>{let stopped=false;const q=window.indexedDB.open('veconi-local-records');q.onupgradeneeded=()=>{q.transaction.abort();};q.onerror=()=>reject(Error('Banco local indisponível; original preservado.'));q.onblocked=()=>{stopped=true;reject(Error('Banco local ocupado.'));};q.onsuccess=()=>{if(stopped)q.result.close();else resolve(q.result);};});
    try{await new Promise((resolve,reject)=>{const tx=database.transaction('records','readonly'),q=tx.objectStore('records').openCursor();q.onsuccess=()=>{const c=q.result;if(!c)return;const r=c.value;if(r.area==='sync'&&r.field===origin.key)add(r.value);c.continue();};q.onerror=()=>reject(q.error);tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error('Leitura local interrompida.'));});}finally{database.close();}
  }
  add(window.localStorage?.getItem(origin.key));origin.assertCurrent();
  if(!matches.length)throw Error('Original ainda não confirmado no armazenamento persistente. Não recarregue nem refaça o recebimento.');
  const original=await paymentHash(origin.item.payload);
  for(const p of matches)if(await paymentHash(p.payload)!==original)throw Error('Existem cópias financeiras divergentes. Preserve todas e solicite análise.');
  return {originalPayloadHash:original,storedCopies:matches.length};
}
function paymentFinancialProjection(value){
  const fields=new Set(('version asOf advance rows dueDate amountCents remainingCents id operationId businessId spaceId workspaceGeneration clienteId clientId paymentId saleId entityId entityType operation valor requestedAmount effectiveAmount legacyAmount allocatedAmount saldo saldoAnterior saldoNovo expectedBalance expectedFinancialVersion financialVersion financialVersionAfter legacyBalance legacyBalanceRemaining campaignFinanceVersion paymentMode paymentMethod status data createdAt updatedAt financialAppliedAt creditOriginalAmount creditPaidAmount creditRemainingAmount creditSettled creditSettledAt amount allocations scheduleRows fiadoSchedule installmentSaleId hasInstallmentFiado fiadoHistoryVersion historyEventId').split(' '));
  const project=v=>Array.isArray(v)?v.map(project):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([k])=>fields.has(k)).map(([k,x])=>[k,project(x)])):v;
  return project(value);
}
function assertPaymentExportHasNoSecrets(value){
  const scan=v=>{if(!v||typeof v!=='object')return;for(const [k,x]of Object.entries(v)){if(/password|senha|authorization|cookie|credential|private.?key|access.?token|refresh.?token|id.?token|api.?key|secret/i.test(k)||typeof x==='string'&&(/Bearer\s+\S+|-----BEGIN .*PRIVATE KEY|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\./.test(x)))throw Error('O pacote contém um possível segredo. Exportação bloqueada para análise local.');scan(x);}};scan(value);
}
async function exportPreservedPayment(operationId,{includeOriginal=false}={}){
  const origin=paymentReviewOrigin(operationId,{allowResolved:true}),stored=await persistedPaymentOriginal(origin),p=origin.item;
  const result={kind:'preserved_payment_readonly_v1',businessId:origin.bid,operationId,readOnly:true,...stored,
    status:p.status,errorCode:p.lastErrorCode,payloadVersion:p.payloadVersion,
    writes:(p.payload?.writes||[]).map(w=>({entityType:w.entityType,entityId:w.entityId,operation:w.operation,data:paymentFinancialProjection(w.data),before:paymentFinancialProjection(w.before)}))};
  if(includeOriginal){assertPaymentExportHasNoSecrets(p);result.privateOriginal=p;result.sha256StoredPacket=await paymentHash(p);}
  assertPaymentExportHasNoSecrets(result);origin.assertCurrent();downloadJsonFile(result,`veconi-recebimento-${operationId}${includeOriginal?'-privado':''}.json`);return result;
}
async function recognizePreservedPayment(operationId){
  if(paymentRecoveryInFlight.has(operationId))throw Error('A conferência já está em andamento.');
  paymentRecoveryInFlight.add(operationId);
  try{
    const origin=paymentReviewOrigin(operationId,{allowResolved:true});
    const {originalPayloadHash}=await persistedPaymentOriginal(origin);
    const existing=readPaymentRecoveryReceipt(origin.item);
    if(existing?.recognitionVersion===1&&existing.originalPayloadHash===originalPayloadHash)
      return {...existing,originalPreserved:true};
    if(navigator.onLine===false||typeof window.FirebaseCallable!=='function')
      throw Error('Conecte-se para conferir o recibo. A revisão manual permanece ativa.');
    const p=origin.item.payload.writes.find(w=>w.entityType==='payments'&&w.operation==='create');
    const clientId=p.data.clienteId||p.data.clientId;
    const request={businessId:origin.bid,workspaceGeneration:origin.generation,operationId,clientId,originalPayloadHash};
    const reply=await window.FirebaseCallable('getPreservedPaymentRecognition',request);
    origin.assertCurrent();
    const receipt=reply.data??reply;
    if(receipt.confirmed!==true||receipt.status!=='confirmed'||receipt.recognitionVersion!==1||
       receipt.operationId!==operationId||receipt.paymentId!==p.entityId||receipt.clientId!==clientId||
       receipt.businessId!==origin.bid||receipt.workspaceGeneration!==origin.generation||receipt.actorUid!==origin.item.userId||
       receipt.originalPayloadHash!==originalPayloadHash||receipt.amount!==p.data.valor||receipt.paymentDate!==p.data.data||
       receipt.paymentMethod!==p.data.paymentMethod||receipt.spaceId!==p.data.spaceId||
       receipt.before?.saldo!==p.data.saldoAnterior||receipt.before?.financialVersion!==p.data.expectedFinancialVersion||
       receipt.after?.saldo!==p.data.saldoNovo||receipt.after?.financialVersion!==p.data.financialVersionAfter||
       receipt.auditId!=='payment_reconciliation_'+operationId||!Number.isSafeInteger(receipt.allocationCount)||receipt.allocationCount<1||
       !/^[a-f0-9]{64}$/.test(receipt.reviewHash||''))
      throw Error('O servidor não comprovou a reconciliação do original. A revisão manual permanece ativa.');
    const snapshot=await readOperationalDocument('clients',clientId);
    origin.assertCurrent();
    const client=snapshot.exists()&&snapshot.data();
    if(!client||snapshot.metadata?.fromCache||snapshot.metadata?.hasPendingWrites||client.id&&client.id!==clientId||
       client.businessId!==origin.bid||(client.workspaceGeneration??0)!==origin.generation||client.deletedAt||client.active===false||
       client.saldo!==receipt.after.saldo||client.financialVersion!==receipt.after.financialVersion||
       pendingIds('clients',operationId).has(clientId)||readQueueArchive(origin.item)||!originalAlter)
      throw Error('O saldo remoto ou a fila mudou. A revisão manual permanece ativa.');
    applyCloudCollection('clients',[{...client,id:clientId}],{authoritative:true,notify:false,confirmedPaymentOperation:operationId});
    await DB.flush?.();
    origin.assertCurrent();
    const saved=(DB.carregar().clientes||[]).find(row=>row.id===clientId);
    if(saved?.saldo!==client.saldo||saved.financialVersion!==client.financialVersion||pendingIds('clients',operationId).has(clientId)||readQueueArchive(origin.item))
      throw Error('O saldo atualizado ainda não foi persistido. A revisão manual permanece ativa.');
    const key=paymentReceiptKey(origin.item);
    const resolution={...receipt,payloadChecksum:checksumValue(origin.item.payload),resolvedAt:now(),resolvedByUid:origin.item.userId};
    paymentReceiptPersisting.add(key);
    try{
      localStorage.setItem(key,JSON.stringify(resolution));
      await DB.flush?.();
    }catch(error){
      if(key===paymentReceiptKey(origin.item))localStorage.removeItem(key);
      throw error;
    }finally{paymentReceiptPersisting.delete(key);}
    origin.assertCurrent();
    updateQueueState();
    notifyCloudCollectionChange('clients',1);
    return {...resolution,originalPreserved:true};
  }finally{paymentRecoveryInFlight.delete(operationId);}
}
async function paymentRecoveryCapabilities(origin){
  if(navigator.onLine===false||typeof window.FirebaseCallable!=='function')throw Error('Conecte-se para conferir o original. Nenhum reenvio foi realizado.');
  const request={kind:'sync_protocol',businessId:origin.bid,workspaceGeneration:origin.generation};
  const replies=await Promise.all(['getOperationalSyncReceipt','commitOperationalSync'].map(name=>window.FirebaseCallable(name,request)));origin.assertCurrent();
  const [r,w]=replies.map(x=>x.data??x);
  if(r.paymentRecoveryReadVersion!==1||w.paymentRecoveryVersion!==1||[r,w].some(x=>x.businessId!==origin.bid||x.workspaceGeneration!==origin.generation))throw Error('Recuperação explícita ainda não disponível no servidor. Exporte o original e aguarde atualização autorizada.');
}
async function readPaymentRecoveryStatus(origin,hash){
  const p=origin.item.payload.writes.find(w=>w.entityType==='payments'&&w.operation==='create');
  const reply=await window.FirebaseCallable('getOperationalSyncReceipt',{kind:'payment_recovery_status',businessId:origin.bid,workspaceGeneration:origin.generation,operationId:origin.item.operationId,paymentId:p.entityId,clientId:p.data.clienteId||p.data.clientId,originalPayloadHash:hash});origin.assertCurrent();return reply.data??reply;
}
async function rememberPaymentRecovery(origin,receipt,hash){
  const p=origin.item.payload.writes.find(w=>w.entityType==='payments'&&w.operation==='create');
  if(receipt.confirmed!==true||receipt.operationId!==origin.item.operationId||receipt.businessId!==origin.bid||receipt.actorUid!==origin.item.userId||receipt.workspaceGeneration!==origin.generation||receipt.originalPayloadHash!==hash||receipt.paymentId!==p.entityId||receipt.clientId!==(p.data.clienteId||p.data.clientId)||receipt.amount!==p.data.valor||receipt.paymentDate!==p.data.data)throw Error('Confirmação independente divergente. Original preservado; não repita.');
  origin.assertCurrent();localStorage.setItem(paymentReceiptKey(origin.item),JSON.stringify({...receipt,payloadChecksum:checksumValue(origin.item.payload),resolvedAt:now(),resolvedByUid:currentUser.uid}));markLocalPaymentConfirmed(origin.item);await DB.flush?.();updateQueueState();
  let refreshPending=false;
  try{await pullCloudCollections({force:true,full:true,names:['clients','payments','sales','paymentAllocations']});}catch{refreshPending=true;}
  return {...receipt,status:'confirmed',originalPreserved:true,refreshPending};
}
async function reviewPreservedPayment(operationId){
  const origin=paymentReviewOrigin(operationId),stored=await persistedPaymentOriginal(origin);await paymentRecoveryCapabilities(origin);
  const status=await readPaymentRecoveryStatus(origin,stored.originalPayloadHash);
  if(status.confirmed)return rememberPaymentRecovery(origin,status,stored.originalPayloadHash);
  if(status.status!=='not_confirmed')throw Error('Há evidência remota incompleta. Revisão individual necessária; não reenviar.');
  const reply=await window.FirebaseCallable('commitOperationalSync',{kind:'payment_recovery_review',businessId:origin.bid,workspaceGeneration:origin.generation,syncProtocolVersion:1,clientRelease:227,item:origin.item,originalPayloadHash:stored.originalPayloadHash});origin.assertCurrent();
  const result=reply.data??reply;if(result.status!=='ready_for_explicit_confirmation'||result.originalPayloadHash!==stored.originalPayloadHash||result.operationId!==operationId||result.writesApplied!==0||!/^[a-f0-9]{64}$/.test(result.reviewHash||''))throw Error('Revisão inconclusiva. Original preservado.');
  return result;
}
const paymentRecoveryInFlight=new Set();
async function recoverPreservedPayment(operationId,review,{confirmed=false}={}){
  if(!confirmed||review?.status!=='ready_for_explicit_confirmation'||review.operationId!==operationId||paymentRecoveryInFlight.has(operationId))throw Error('Confirmação explícita atual obrigatória.');
  paymentRecoveryInFlight.add(operationId);
  try{
    const origin=paymentReviewOrigin(operationId),stored=await persistedPaymentOriginal(origin);if(stored.originalPayloadHash!==review.originalPayloadHash)throw Error('O original difere da revisão.');await paymentRecoveryCapabilities(origin);
    const before=await readPaymentRecoveryStatus(origin,stored.originalPayloadHash);if(before.confirmed)return rememberPaymentRecovery(origin,before,stored.originalPayloadHash);if(before.status!=='not_confirmed')throw Error('Evidência remota incompleta. Nenhuma tentativa realizada.');
    let applyError;try{await window.FirebaseCallable('commitOperationalSync',{kind:'payment_recovery_apply',businessId:origin.bid,workspaceGeneration:origin.generation,syncProtocolVersion:1,clientRelease:227,item:origin.item,originalPayloadHash:stored.originalPayloadHash,reviewHash:review.reviewHash,confirmed:true});}catch(e){applyError=e;}
    // A lost reply is resolved by independent reading, never a second apply.
    const after=await readPaymentRecoveryStatus(origin,stored.originalPayloadHash);if(after.confirmed)return rememberPaymentRecovery(origin,after,stored.originalPayloadHash);
    throw Error(applyError?.message||'Sem confirmação remota. Original preservado. Confira novamente antes de decidir nova ação.');
  }finally{paymentRecoveryInFlight.delete(operationId);}
}
const readPullState = () => {
  try {
    return JSON.parse(localStorage.getItem(pullStateKey())) || {};
  } catch {
    return {};
  }
};
const writePullState = (value) =>
  localStorage.setItem(pullStateKey(), JSON.stringify(value));
const clientProjectionKeys = (businessId = activeBusinessId()) => ({
  epoch: `${businessId}:clients:projectionEpoch`,
  checkedAt: `${businessId}:clients:projectionCheckedAt`,
  remoteCount: `${businessId}:clients:projectionRemoteCount`,
  projectedCount: `${businessId}:clients:projectionExpectedLocalCount`,
});
const projectionCheckDue = (value) => {
  const timestamp = new Date(value || 0).getTime(),
    elapsed = Date.now() - timestamp;
  return !timestamp || elapsed < 0 || elapsed >= CLIENT_PROJECTION_CHECK_TTL_MS;
};
const rememberSnapshotMetadata = (name, metadata) => {
  if (!metadata) return;
  state.snapshotMetadata[name] = {
    collection: metadata.collection || name,
    source: metadata.source || "unknown",
    fromCache: Boolean(metadata.fromCache),
    hasPendingWrites: Boolean(metadata.hasPendingWrites),
    documents: Number(metadata.documents || 0),
    readAt: metadata.readAt || now(),
  };
};
const canonicalClientSnapshotKey = (businessId, clientId) =>
  `${currentUser?.uid || "anonymous"}:${businessId}:${String(clientId || "")}`;
async function readCheckoutCustomerDirect(reference, checkScope) {
  // Same Firebase app, user and Rules. Lite makes a server-only request without
  // relying on the full SDK's snapshot listener or local cache.
  const lite = await import('https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore-lite.js');
  checkScope();
  return lite.getDoc(lite.doc(lite.getFirestore(reference.firestore.app), reference.path));
}

// Presence evidence is session/tenant/generation scoped metadata, never a commercial patch.
const customerPresenceCache=new Map();
const customerPresenceKey = id => `customerPresence:v205:${encodeURIComponent(currentUser?.uid||'')}:${encodeURIComponent(activeBusinessId())}:${DB.getWorkspaceGeneration?.()??0}:${encodeURIComponent(id)}`;
function rememberCustomerPresence(client) {
  if (!client?.id || client.deletedAt || client.active === false || client.ativo === false) return;
  const key=customerPresenceKey(client.id),value={uid:currentUser?.uid,businessId:activeBusinessId(),workspaceGeneration:DB.getWorkspaceGeneration?.()??0,clientId:String(client.id),readAt:now(),source:'server'};
  customerPresenceCache.set(key,value);try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Presence may remain in this session; no business write is lost. */}
}
function assertCustomerForSale(clientId,options={}) {
  if (clientId && options.affectsDebt!==false) assertCustomerPaymentReview(clientId);
  const id=String(clientId||''),client=(DB.carregar().clientes||[]).find(c=>String(c.id)===id);
  if (!id) return;
  if (!currentUser || !client || client.deletedAt || client.active===false || client.ativo===false || client.businessId&&client.businessId!==activeBusinessId())
    throw Object.assign(Error('Cliente indisponível nesta empresa. Nenhuma venda foi registrada.'),{code:'customer-unconfirmed'});
  if (client.customerDirectoryOnly && options.affectsDebt!==false)
    throw Error('Confira o saldo no espaço de origem para vender no Fiado ou no Crediário. O carrinho foi preservado.');
  const creation=readQueue().find(p=>!readRecoveryResolution(p)&&(p.payload?.writes||[]).some(w=>w.entityType==='clients'&&w.operation==='create'&&String(w.entityId)===id));
  // Preserve the legitimate ordered offline flow for a NEW authorized draft.
  // Previously denied/held or pre-protocol packets never qualify, even after a grant changes.
  if(creation&&window.TeamAccess?.has?.('customers.create')===true&&creation.userId===currentUser.uid&&creation.businessId===activeBusinessId()&&(creation.workspaceGeneration??0)===(DB.getWorkspaceGeneration?.()??0)&&creation.syncProtocolVersion===1&&creation.status==='pending'&&!creation.lastErrorCode&&!queueManualReviewReason(creation))return;
  if(creation)throw Object.assign(Error(window.TeamAccess?.has?.('customers.create')===true
    ? 'O cadastro deste cliente ainda aguarda confirmação na nuvem. Aguarde; o carrinho foi preservado.'
    : 'Este cliente existe apenas no aparelho e seu perfil não pode cadastrá-lo. Peça ao responsável para analisar o registro. Não refaça a venda.'),{code:'customer-dependency-blocked',customerId:id});
  if(readQueue().some(p=>saleQueueRequiresReview(p)&&!readRecoveryResolution(p)&&(p.payload?.writes||[]).some(w=>w.entityType==='sales'&&String(w.data?.clienteId||'')===id)))
    throw Object.assign(Error('Há uma venda deste cliente aguardando revisão. Aguarde a decisão do responsável; nenhuma nova venda foi registrada.'),{code:'customer-dependency-blocked',customerId:id});
  let proof=customerPresenceCache.get(customerPresenceKey(id));try{proof ||= JSON.parse(localStorage.getItem(customerPresenceKey(id))||'null');}catch{}
  if(!proof||proof.source!=='server'||proof.uid!==currentUser.uid||proof.businessId!==activeBusinessId()||proof.workspaceGeneration!==(DB.getWorkspaceGeneration?.()??0)||proof.clientId!==id)
    throw Object.assign(Error('Este cliente ainda não foi confirmado na nuvem nesta conta. Conecte-se e confira o cliente antes de vender. O carrinho foi preservado.'),{code:'customer-unconfirmed',customerId:id});
}
async function prepareSaleCustomer(clientId,options={}) {
  if(!clientId)return {source:'guest'};
  const id=String(clientId),scope=captureCloudReadScope(),spaceId=options.spaceId||window.SpaceContext?.salesId?.();
  const checkScope = () => {
    assertCloudReadScope(scope);
    if(spaceId&&window.SpaceContext?.salesId&&window.SpaceContext.salesId()!==spaceId)
      throw Error('O espaço mudou. Revise o cliente na conta atual.');
  };
  if(!currentUser||auth.currentUser?.uid!==currentUser.uid||!canPullSource('clients'))
    throw Error('A consulta deste cliente não está autorizada. Confira a sessão. O carrinho foi preservado.');
  if(options.affectsDebt!==false)assertCustomerPaymentReview(id);
  const paidCheckout = options.affectsDebt===false && ['pix','dinheiro','cartao'].includes(options.paymentMethod);
  const isConnectionError = error => ['unavailable','deadline-exceeded','network-request-failed','operational-read-offline']
    .includes(String(error?.code||'').replace(/^(?:firestore|functions|auth)\//,''));
  const connectionError = () => Object.assign(
    Error('Não foi possível confirmar o cliente na nuvem. Verifique a conexão e toque em Tentar novamente. O carrinho foi preservado.'),
    {code:'checkout-customer-unavailable',stage:'checkout_customer_presence',path:'businesses/{empresa}/clients/{cliente}'});
  const withDeadline = async (promise, ms) => {
    let timer;
    try {
      return await Promise.race([promise,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Object.assign(Error('Tempo limite na leitura.'),{code:'deadline-exceeded'})),ms);
      })]);
    } finally { clearTimeout(timer); }
  };
  const newDraft=readQueue().find(p=>(p.payload?.writes||[]).some(w=>w.entityType==='clients'&&w.operation==='create'&&String(w.entityId)===id));
  if(newDraft&&window.TeamAccess?.has?.('customers.create')===true){assertCustomerForSale(id,options);return{source:'authorized-ordered-local-dependency',clientId:id};}
  if(navigator.onLine===false){
    if(paidCheckout)throw connectionError();
    assertCustomerForSale(id,options);return{source:'confirmed-local-presence'};
  }
  // Read only. In particular, do NOT flush or retry any old customer or sale operation here.
  let snapshot;
  let transport='snapshot';
  try {
    if(window.OperationalReadPolicy?.restricted?.())await prepareOperationalCustomer(id,'checkout');
    checkScope();
    if(window.OperationalReadPolicy?.handles?.('clients')||window.OperationalReadPolicy?.restricted?.()){
      transport='operational';
      snapshot=await readOperationalDocument('clients',id);
    }else{
      const reference=doc(db,'businesses',activeBusinessId(),'clients',id);
      try {
        const pending=getDocFromServer(reference);
        snapshot=await (paidCheckout?withDeadline(pending,5000):pending);
      }catch(error){
        checkScope();
        if (!paidCheckout || error?.code !== 'unavailable') throw error;
        transport='direct';
        snapshot=await withDeadline(readCheckoutCustomerDirect(reference,checkScope),7000);
      }
    }
  }catch(error){
    checkScope();
    if(!isConnectionError(error)&&!(transport==='direct'&&error instanceof TypeError))throw error;
    const failure=connectionError();
    console.warn('[Checkout] Consulta do cliente indisponível.',{stage:failure.stage,path:failure.path,transport});
    throw failure;
  }
  checkScope();
  if(!snapshot.exists()||snapshot.metadata?.fromCache||snapshot.metadata?.hasPendingWrites)
    throw Object.assign(Error('Cliente não confirmado na nuvem. Peça ao responsável para analisar o cadastro; nenhuma venda foi registrada.'),{code:'customer-unconfirmed',customerId:id});
  const remote=snapshot.data();
  if(remote.businessId&&remote.businessId!==activeBusinessId()||remote.workspaceGeneration!==undefined&&remote.workspaceGeneration!==(DB.getWorkspaceGeneration?.()??0)||remote.deletedAt||remote.active===false||remote.ativo===false)
    throw Object.assign(Error('Cliente indisponível nesta empresa. Nenhuma venda foi registrada.'),{code:'customer-unconfirmed'});
  rememberCustomerPresence({...remote,id});assertCustomerForSale(id,options);return{source:'server',clientId:id};
}
function rememberCanonicalClients(documents, metadata = {}) {
  if (metadata.fromCache || metadata.hasPendingWrites || metadata.source !== "server") return;
  const businessId = activeBusinessId(),
    readAt = metadata.readAt || now();
  for (const client of documents || []) {
    rememberCustomerPresence(client);
    const clientId = String(client?.id || "").trim(),
      balance = Number(client?.saldo);
    if (!clientId || !Number.isFinite(balance) || client.deletedAt) continue;
    const key = canonicalClientSnapshotKey(businessId, clientId);
    const generation = client.workspaceGeneration ?? 0, version = financialVersionOf(client);
    const previous = canonicalClientSnapshots.get(key);
    if (generation !== (DB.getWorkspaceGeneration?.() ?? 0) || (client.businessId && client.businessId !== businessId) ||
        previous?.workspaceGeneration === generation && previous.financialVersion > version) continue;
    canonicalClientSnapshots.set(key, {
      businessId,
      clientId,
      balance: roundedMoney(balance),
      financialVersion: version,
      workspaceGeneration: generation,
      updatedAt: client.updatedAt || client.atualizadoEm || "",
      readAt,
      source: metadata.source,
    });
  }
}
function confirmedClientFinancialVersion(client) {
  const uid = currentUser?.uid, businessId = activeBusinessId(), generation = DB.getWorkspaceGeneration?.() ?? 0;
  if (!uid || uid !== auth.currentUser?.uid || navigator.onLine === false || !client?.id || client.customerDirectoryOnly || client.deletedAt || client.active === false || client.ativo === false ||
      (client.businessId && client.businessId !== businessId) || (client.workspaceGeneration ?? 0) !== generation ||
      !Number.isSafeInteger(client.financialVersion) || !Number.isFinite(client.saldo)) return null;
  const saved = canonicalClientSnapshots.get(canonicalClientSnapshotKey(businessId, client.id));
  return saved?.workspaceGeneration === generation && saved.financialVersion === client.financialVersion &&
    sameFinancialMoney(client.saldo, saved.balance) ? saved.financialVersion : null;
}

function recentCanonicalClientSnapshot(businessId, clientId, localClient) {
  const snapshot = canonicalClientSnapshots.get(
    canonicalClientSnapshotKey(businessId, clientId),
  );
  if (!snapshot || Date.now() - new Date(snapshot.readAt).getTime() > CANONICAL_CLIENT_TTL_MS)
    return null;
  if (
    !Number.isFinite(Number(localClient?.saldo)) ||
    !sameFinancialMoney(localClient.saldo, snapshot.balance) ||
    financialVersionOf(localClient) !== snapshot.financialVersion
  )
    return null;
  return snapshot;
}
const newestTimestamp = (documents) =>
  documents.reduce((latest, item) => {
    const value =
      item.updatedAt ||
      item.atualizadoEm ||
      item.createdAt ||
      item.criadoEm ||
      "";
    return value && new Date(value) > new Date(latest || 0) ? value : latest;
  }, "");
const normalizeText = (value) =>
  String(value || "")
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
const sourceItems = (data, name) => {
  const source = SOURCES[name],
    items = Array.isArray(data[source.key]) ? data[source.key] : [];
  return source.filter ? items.filter(source.filter) : items;
};
const localSummary = () => {
  const data = DB.carregar();
  return {
    clientes: data.clientes.length,
    produtos: data.produtos.length,
    vendas: data.vendas.length,
    pagamentos: data.pagamentos.length,
    fiado: window.IntegrityAudit.balanceScope(data.clientes,[]).localActiveDebt,
  };
};
function cloudDebtSummary(clients) {
  const scope=window.IntegrityAudit.balanceScope([],clients);
  return {fiado:scope.remoteActiveDebt,historicalFiado:scope.remoteHistoricalDebt,fiadoIncludingHistory:scope.remoteTotalDebt};
}
const stableComparable = (value) => {
  if (Array.isArray(value)) return value.map(stableComparable);
  if (!value || typeof value !== "object") return value;
  const ignored = new Set([
      "ownerId",
      "businessId",
      "source",
      "createdAt",
      "criadoEm",
      "updatedAt",
      "atualizadoEm",
      "serverUpdatedAt",
      "localUpdatedAt",
      "version",
      "revision",
      "schemaVersion",
      "idempotencyKey",
      "entityType",
      "action",
      "recoveryChecksum",
      "createdBy",
      "sourceDeviceId",
      "appliedAt",
      "financialAppliedAt",
      "financialOperationId",
      "financialRevision",
      "financialReconciledAt",
      "openBalance",
    ]),
    result = {};
  for (const key of Object.keys(value).sort())
    if (!ignored.has(key) && value[key] !== undefined)
      result[key] = stableComparable(value[key]);
  return result;
};
const checksumValue = (value) => {
  const source = JSON.stringify(stableComparable(sanitizeForFirestore(value)));
  let hash = 2166136261;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const containsInvalidFirestoreValue = (value, seen = new WeakSet()) => {
  if (["undefined", "function", "symbol"].includes(typeof value)) return true;
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return true;
  seen.add(value);
  if (Array.isArray(value))
    return value.some((item) => containsInvalidFirestoreValue(item, seen));
  return Object.values(value).some((item) =>
    containsInvalidFirestoreValue(item, seen),
  );
};
const recordTimestamp = (item = {}) =>
  item.updatedAt ||
  item.atualizadoEm ||
  item.data ||
  item.createdAt ||
  item.criadoEm ||
  "";
const auditRecord = (item, origin, entityType) => ({
  documentId: String(item?.id || ""),
  operationId: String(item?.operationId || item?.sourceOperationId || ""),
  businessId: String(item?.businessId || activeBusinessId()),
  createdAt: item?.createdAt || item?.criadoEm || item?.data || "",
  updatedAt: recordTimestamp(item),
  revision: item?.revision ?? item?.version ?? null,
  active: item?.active ?? item?.ativo ?? null,
  deleted: Boolean(item?.deletedAt),
  deletedAt: item?.deletedAt || "",
  checksum: checksumValue(item),
  origin,
  entityType,
});
const financialKey = (item = {}) =>
  String(item.operationId || item.sourceOperationId || item.id || "");
const collectionAuditKey = (name, item = {}) =>
  FINANCIAL_AUDIT_NAMES.has(name)
    ? financialKey(item)
    : String(item.id || "");
const duplicateOperationIds = (items = []) => {
  const counts = new Map();
  for (const item of items) {
    const id = financialKey(item);
    if (id) counts.set(id, Number(counts.get(id) || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([operationId, count]) => ({ operationId, count }));
};
const AUDIT_PROJECTION_KEYS = Object.freeze({ productFinancials: "productId", variantFinancials: "variantId", saleFinancials: "saleId" });
const AUDIT_PROJECTION_PARENTS = Object.freeze({ productFinancials: "products", variantFinancials: "productVariants", saleFinancials: "sales" });
// V242.40: a cost projection that is only on this device is an orphan when its
// own record is on neither side of this comparison (nor set aside as archived
// legacy Fiado). Marked here, after every collection was compared; never removed.
function markOrphanProjections(collections, raw) {
  for (const [name, parentName] of Object.entries(AUDIT_PROJECTION_PARENTS)) {
    const rows = collections[name]?.onlyLocal || [], parent = raw[parentName];
    if (!rows.length || !parent) continue;
    const ids = new Set([...(parent.localItems || []), ...(parent.remoteItems || [])].map((item) => String(item?.id || "")));
    for (const row of rows) if (row.parentId && !ids.has(String(row.parentId))) row.orphanProjection = true;
  }
  return collections;
}
// V242.41: fields that an operation the server already settled left only on this
// device. The cloud never received them, and a pull keeps local-only keys
// ({...local, ...cloud}), so they would stay forever. Only these keys are adopted
// from the cloud, only when the cloud has none of them and no open operation
// references the record. The removed values are logged on this device first.
const RESIDUE_ADOPTION_KEYS = Object.freeze({
  products: Object.freeze(["spaceAccessMode", "allowedSpaceIds", "defaultSpaceId"]),
  clients: Object.freeze(["legacyBalance", "legacyBalanceRemaining", "campaignFinanceVersion"]),
});
function residueAdoptionLogKey() { return `veconi:residue-adoptions:${namespace()}`; }
function planResidueAdoption(collections, raw) {
  const plan = [];
  for (const [name, keys] of Object.entries(RESIDUE_ADOPTION_KEYS)) {
    const remoteById = new Map((raw[name]?.remoteItems || []).map((item) => [String(item?.id || ""), item]));
    for (const row of collections[name]?.divergent || []) {
      if (row.hasPendingLocal || !row.resolvedOperationId) continue;
      const remote = remoteById.get(String(row.documentId || "")),
        fields = [...new Set((row.fields || []).map((field) => String(field).split(".")[0]))];
      if (!remote || !fields.length || !fields.every((field) => keys.includes(field) && !Object.hasOwn(remote, field))) continue;
      plan.push({ name, row, fields });
    }
  }
  return plan;
}
function residueHasOpenOperation(name, id) {
  return readQueue().some((item) => (Array.isArray(item.payload?.writes) ? item.payload.writes : []).some((write) =>
      write?.entityType === name && String(write.entityId) === id) &&
    !["resolved", "archived"].includes(classifyQueueOperation(item).category));
}
function adoptResolvedResidue(collections, raw) {
  const plan = planResidueAdoption(collections, raw);
  if (!plan.length || !originalAlter) return [];
  const current = DB.carregar(), entries = [];
  for (const { name, row, fields } of plan) {
    const id = String(row.documentId), list = current[SOURCES[name].key],
      local = Array.isArray(list) ? list.find((item) => String(item?.id) === id) : null;
    if (!local || residueHasOpenOperation(name, id)) continue;
    const removed = Object.fromEntries(fields.filter((field) => Object.hasOwn(local, field)).map((field) => [field, local[field]]));
    if (Object.keys(removed).length) entries.push({ collection: name, documentId: id, operationId: row.resolvedOperationId, removed, at: now(), row });
  }
  if (!entries.length) return [];
  // The copy is written before anything is removed. Without it, nothing changes.
  const key = residueAdoptionLogKey(), log = JSON.parse(localStorage.getItem(key) || "[]");
  localStorage.setItem(key, JSON.stringify([...(Array.isArray(log) ? log : []),
    ...entries.map(({ row, ...entry }) => entry)].slice(-200)));
  const adopted = [];
  applyingCloud = true;
  try {
    originalAlter((data) => {
      for (const entry of entries) {
        const list = data[SOURCES[entry.collection].key],
          local = Array.isArray(list) ? list.find((item) => String(item?.id) === entry.documentId) : null;
        if (!local || Object.entries(entry.removed).some(([field, value]) => JSON.stringify(local[field]) !== JSON.stringify(value))) continue;
        for (const field of Object.keys(entry.removed)) delete local[field];
        entry.row.adoptedFromCloud = true;
        entry.row.adoptedFields = Object.keys(entry.removed);
        adopted.push({ collection: entry.collection, documentId: entry.documentId, fields: entry.row.adoptedFields });
      }
    });
  } finally {
    applyingCloud = false;
  }
  return adopted;
}
function classifyCollectionAudit(name, localItems, remoteItems, queue, projection = {}) {
  const localMap = new Map(),
    remoteMap = new Map(),
    queuedWrites = [];
  for (const item of localItems || []) {
    const key = collectionAuditKey(name, item);
    if (key) localMap.set(key, item);
  }
  for (const item of remoteItems || []) {
    const key = collectionAuditKey(name, item);
    if (key) remoteMap.set(key, item);
  }
  // V242.40: an operation the server already decided (resolved or archived) is
  // history, never "waiting to be sent". It still explains where a record came
  // from, but it cannot make a difference look like a pending local change.
  const settledOperations = new Set(
    typeof classifyQueueOperation === "function"
      ? queue.filter((queueItem) => { try { return ["resolved", "archived"].includes(classifyQueueOperation(queueItem).category); } catch { return false; } })
        .map((queueItem) => String(queueItem.operationId || ""))
      : [],
  );
  for (const queueItem of queue)
    for (const write of queueItem.payload?.writes || [])
      if (write.entityType === name)
        queuedWrites.push({ queueItem, write });
  const result = {
    entityType: name,
    localTotal: localMap.size,
    remoteTotal: remoteMap.size,
    onlyLocal: [],
    onlyRemote: [],
    divergent: [],
    equal: [],
    historicalTombstones: [],
    representationOnly: [],
    possibleDuplicates: {
      local: duplicateOperationIds(localItems),
      remote: duplicateOperationIds(remoteItems),
    },
    latestLocal: newestTimestamp(localItems),
    latestRemote: newestTimestamp(remoteItems),
  };
  for (const [key, item] of localMap) {
    const remote = remoteMap.get(key),
      metadata = auditRecord(item, "local", name),
      queueMatches = queuedWrites.filter(
        ({ queueItem, write }) =>
          String(write.entityId) === String(item.id) ||
          String(queueItem.operationId || "") === financialKey(item),
      ),
      queueMatch = queueMatches[0],
      pendingMatch = queueMatches.find(({ queueItem }) => !settledOperations.has(String(queueItem.operationId || ""))),
      settledMatch = queueMatches.find(({ queueItem }) => settledOperations.has(String(queueItem.operationId || "")));
    if (!remote) {
      const canonicalPath = `businesses/${activeBusinessId()}/${name}/${item.id}`,
        actualPath = queueMatch
          ? `businesses/${queueMatch.queueItem.businessId}/${queueMatch.write.entityType}/${queueMatch.write.entityId}`
          : "";
      result.onlyLocal.push({
        ...metadata,
        category: window.IntegrityAudit.confirmedLegacyFixture(name,item,metadata.checksum,activeBusinessId()) ? "confirmed_legacy_fixture" : "local_only",
        classification: queueMatch
          ? actualPath === canonicalPath
            ? "A"
            : "C"
          : "B",
        queueOperationId: String(queueMatch?.queueItem?.operationId || ""),
        queueStatus: queueMatch?.queueItem?.status || "missing",
        destinationPath: canonicalPath,
        actualPath,
        reason: queueMatch
          ? actualPath === canonicalPath
            ? queueMatch.queueItem.lastErrorMessage || "Aguardando envio da fila."
            : "A operação aponta para um caminho diferente do canônico."
          : "Registro local sem operação correspondente na fila.",
        // V242.40: a cost projection names its record, so the comparison can tell
        // an orphan (record absent here and in the cloud) from a missing upload.
        ...(AUDIT_PROJECTION_KEYS[name] ? { parentId: String(item[AUDIT_PROJECTION_KEYS[name]] || item.id || "") } : {}),
      });
      continue;
    }
    const remoteMetadata = auditRecord(remote, "remote", name);
    const semantic = window.IntegrityAudit.compare(name,item,remote,{
      businessId: activeBusinessId(),
      normalizePhone: window.PhoneUtils?.normalizeBrazilianPhone,
      normalizeProductAccess: window.SpaceEngine?.normalizeProductAccess,
      localFinancial: projection.localFinancial?.get(String(item.id)),
      remoteFinancial: projection.remoteFinancial?.get(String(remote.id)),
      clientName: projection.clientName,
    });
    if (semantic.equal)
      result.equal.push(metadata);
    else
      result.divergent.push({
        classification: "E",
        documentId: metadata.documentId,
        operationId: metadata.operationId || remoteMetadata.operationId,
        local: metadata,
        remote: remoteMetadata,
        hasPendingLocal: Boolean(pendingMatch),
        resolvedOperationId: !pendingMatch && settledMatch ? String(settledMatch.queueItem.operationId || "") : "",
        fields: semantic.fields,
      });
    if(semantic.equal&&metadata.checksum!==remoteMetadata.checksum)result.representationOnly.push({documentId:metadata.documentId,category:'representation_only',fields:semantic.representationFields});
  }
  for (const [key, item] of remoteMap)
    if (!localMap.has(key))
      (item.deletedAt ? result.historicalTombstones : result.onlyRemote).push(auditRecord(item, "remote", name));
  return result;
}
async function indexedDbInventory() {
  if (!globalThis.indexedDB?.databases) return [];
  const databases = await indexedDB.databases().catch(() => []),
    inventory = [];
  for (const info of databases) {
    if (!info.name) continue;
    const entry = { name: info.name, version: info.version || null, stores: [] };
    try {
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open(info.name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => request.transaction?.abort();
      });
      for (const storeName of [...database.objectStoreNames]) {
        let count = null;
        try {
          count = await new Promise((resolve, reject) => {
            const request = database
              .transaction(storeName, "readonly")
              .objectStore(storeName)
              .count();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        } catch {}
        entry.stores.push({ name: storeName, count });
      }
      database.close();
    } catch {
      entry.unavailable = true;
    }
    inventory.push(entry);
  }
  return inventory;
}
const diagnostic = (q = queueCounts()) => {
  const saleIntegrity = saleIntegrityDiagnostics(),
    paymentIntegrity = paymentIntegrityDiagnostics(),
    local = localSummary(),
    profile = state.userProfile || {},
    usage = usageCounters();
  return {
    projectId: PROJECT_ID,
    operationalProtocol: state.operationalProtocol || {status:'not_verified'},
    remoteReadRefresh: state.remoteReadRefresh || {pending:0,status:'idle'},
    databaseId: "(default)",
    authReady: state.authReady,
    authenticated: Boolean(auth.currentUser),
    uid: auth.currentUser?.uid || "",
    email: auth.currentUser?.email || "",
    userDocumentExists: Boolean(profile.uid),
    userActive: profile.active === true,
    userRole: profile.role || "",
    userBusinessId: profile.businessId || "",
    businessDocumentExists: state.businessDocument,
    businessOwnerId: state.businessOwnerId,
    ownerMatches: state.ownerMatches,
    targetBusinessId: profile.businessId || "",
    connection: state.testPassed ? "funcionando" : "não comprovada",
    activeAuthObservers: Number(
      window.FirebaseRuntimeMetrics?.activeAuthObservers || 0,
    ),
    activeListeners: usage.activeListeners,
    peakListeners: usage.peakListeners,
    activeSyncTimers: Number(Boolean(autoTimer)) + Number(Boolean(quickTimer)),
    cloudPaused,
    sessionReads: usage.reads,
    sessionWrites: usage.writes,
    sessionQueries: usage.queries,
    averageLatencyMs: usage.averageLatencyMs,
    pendingOperations: q.active,
    preservedOccurrences: q.quarantined,
    archivedOccurrences: q.archived,
    pending: q.pending,
    syncErrors: q.errors,
    queueStorageCorrupt: Boolean(q.corrupt),
    orphanOperations: saleIntegrity.count + paymentIntegrity.count,
    saleIntegrity,
    paymentIntegrity,
    processingOperations: q.processing || 0,
    preparingOperations: q.preparing || 0,
    lastAttemptAt: state.lastAttempt,
    lastCompleteSyncAt: state.lastCompleteSync,
    lastSyncAt: state.lastSync,
    lastSync: state.lastSync || "nunca",
    currentPath: currentPath || `businesses/${profile.businessId || "—"}`,
    hydrated: state.hydrated,
    listenerConnected: state.listenerConnected,
    schemaVersion: 3,
    deviceId: deviceId({diagnostic: true}),
    lastErrorCode,
    lastErrorMessage: lastError,
    syncFailure: state.syncFailure,
    syncFailureHistory: structuredClone(state.syncFailureHistory),
    sessionTrace: structuredClone(state.sessionTrace),
    syncTrace: state.syncTrace,
    integrityStatus: state.integrityStatus,
    integrityFailure: state.integrityFailure,
    localClients: local.clientes,
    cloudClients: state.cloudCounts.clients ?? "—",
    localProducts: local.produtos,
    cloudFiado: state.cloudFinancial.fiado ?? "—",
    cloudHistoricalFiado: state.cloudFinancial.historicalFiado ?? "—",
    cloudFiadoIncludingHistory: state.cloudFinancial.fiadoIncludingHistory ?? "—",
    cloudNewest: state.cloudNewest,
    queueErrors: queueDiagnostics().filter((item) => item.status === "error"),
    cloudProducts: state.cloudCounts.products ?? "—",
    localSales: local.vendas,
    cloudSales: state.cloudCounts.sales ?? "—",
    localPayments: local.pagamentos,
    cloudPayments: state.cloudCounts.payments ?? "—",
    localFiado: local.fiado,
    comparison: state.comparison,
    dataAudit: state.dataAudit || null,
    snapshotMetadata: structuredClone(state.snapshotMetadata || {}),
    clientProjection: state.clientProjection
      ? structuredClone(state.clientProjection)
      : null,
  };
};
const emit = (patch) => {
  const monitor = window.VeconiPerformance;
  const end = monitor?.begin("sync.emit");
  Object.assign(state, patch);
  const detailsReady = monitor?.begin("sync.diagnostic");
  const counts = queueCounts(),
    snapshot = {
      ...state,
      ...queueStateFields(counts),
      details: diagnostic(counts),
    };
  detailsReady?.();
  if(state.status==='success'&&state.remoteReadRefresh?.pending&&!counts.errors&&!state.syncFailure){
    snapshot.status=state.status='waiting';
    snapshot.message=state.message='Há dados da loja aguardando atualização de leitura. Nenhuma venda será reenviada por essa atualização.';
  }
  if(snapshot.status==='success'&&window.AdiFestaBuild?.syncResolvedStatusPaused===true&&counts.archived&&!counts.active){
    snapshot.status=state.status='waiting';
    snapshot.message=state.message='Ocorrências resolvidas preservadas. A confirmação visual de conclusão está temporariamente pausada; consultas e bloqueios de reenvio continuam ativos.';
  }
  snapshot.orphanOperations = snapshot.details.orphanOperations ||
    (state.dataAudit ? 0 : "Não verificado");
  const notified = monitor?.begin("sync.notify");
  subscribers.forEach((callback) => callback(snapshot));
  dispatchEvent(new CustomEvent("firebase-sync-status", { detail: snapshot }));
  notified?.();
  end?.();
};
function retireResolvedQueueFailure() {
  const failure=state.syncFailure;
  if(!failure||!['server_operational_commit','Queue operation'].includes(failure.stage))return;
  const item=readQueue().find(item=>item.operationId===failure.operationId&&item.businessId===failure.businessId&&item.userId===failure.actorUid);
  if(!item||item.businessId!==activeBusinessId()||item.userId!==currentUser?.uid||
    String(failure.code||'').replace(/^functions\//,'')!==item.lastErrorCode)return;
  const c=classifyQueueOperation(item);
  if(!['resolved','archived'].includes(c.category))return;
  // Only the active pointer is retired. The original packet and the immutable
  // entries already in syncFailureHistory retain every original error field.
  state.syncFailure=null;
}
function updateQueueState() {
  const q = queueCounts();
  if (!currentUser) return;
  if (q.corrupt) {
    emit({ status: "error", message: "Fila local ilegível. Exporte o diagnóstico; a sincronização foi bloqueada." });
    return;
  }
  const salesDiagnostic=saleIntegrityDiagnostics(),paymentsDiagnostic=paymentIntegrityDiagnostics(),
    orphanCount = salesDiagnostic.count + paymentsDiagnostic.count,
    unverified=(salesDiagnostic.verificationPending?.length||0)+(paymentsDiagnostic.verificationPending?.length||0),
    audit=state.dataAudit;
  retireResolvedQueueFailure();
  if (!navigator.onLine)
    emit({
      status: "offline",
      message: orphanCount
        ? `Offline — ${orphanCount} operação(ões) com pendência comprovada para revisão`
        : q.active
        ? `Offline — ${q.active} alteração(ões) pendente(s)`
        : "Offline — salvo no aparelho",
    });
  else if (orphanCount && state.status !== "syncing") {
    const message=`${orphanCount} operação(ões) com pendência comprovada na última análise. Veja os registros no diagnóstico.`;
    emit({ status: "error", message,queueDiagnosticWarning:{businessId:activeBusinessId(),message} });
  }
  else if(state.syncFailure&&state.status!=='syncing')emit({status:'error',message:state.syncFailure.message||
    (state.status==='error'&&state.message&&!state.message.startsWith('Sincronização incompleta:')?state.message:'Há uma falha ativa de sincronização. Veja os detalhes; ocorrências resolvidas não serão reenviadas.')});
  else if (q.active && state.status !== "syncing")
    emit({
      status: q.errors ? "error" : "waiting",
      message: q.errors
        ? `Sincronização incompleta: ${q.errors} alteração(ões) com erro e ${q.pending} pendente(s).`
        : !q.pending&&q.manualReview ? `Revisão manual — confirmação pendente. ${q.manualReview} ocorrência(s) preservada(s), sem reenvio automático.`
        : q.processing?'Há operação em processamento; a confirmação será consultada sem novo lançamento.'
        : q.preparing?'Há operação aguardando confirmação da gravação local. Não refaça o lançamento.'
        : q.awaitingReceipt?state.operationalProtocol?.status==='verified'&&state.operationalProtocol.queueRecoveryVersion!==1
          ?'A confirmação exige uma atualização do servidor. A operação original continua salva.'
          :'Aguardando confirmação do servidor. A VECONI vai conferir automaticamente quando possível.'
        : `${q.pending} alteração(ões) aguardando sincronização`,
    });
  else if(state.status!=='syncing'&&(state.integrityStatus==='failed'||state.integrityFailure))
    emit({status:'waiting',message:'Não há erro ativo de fila. Não foi possível concluir a comparação de integridade; veja os detalhes.'});
  else if(state.status!=='syncing'&&audit?.integrity?.actionable)
    emit({status:'waiting',message:'Não há erro ativo de fila. A comparação identificou diferenças de integridade que precisam de revisão.'});
  else if(state.status!=='syncing'&&unverified)
    emit({status:'waiting',message:`Nenhuma operação enviável ou erro ativo. ${unverified} registro(s) aguardam comparação de leitura; ausência na nuvem não comprovada.`});
  else if (preservedQueueMessage(q) && state.status !== "syncing" && !state.syncFailure &&
      state.testPassed && state.hydrated && state.listenerConnected && !audit?.integrity?.actionable)
    emit({status:"success",message:preservedQueueMessage(q)});
  else if(q.archived&&state.status!=='syncing'&&!state.syncFailure)
    emit({status:'waiting',message:'Ocorrências resolvidas preservadas. Conferindo conexão, carregamento e listener remoto antes de declarar a sincronização completa.'});
  else if(state.status==='error'&&!state.syncFailure&&state.dataAudit?.businessId===activeBusinessId()&&
      state.queueDiagnosticWarning?.businessId===activeBusinessId()&&state.message===state.queueDiagnosticWarning.message){
    const unverified=(salesDiagnostic.verificationPending?.length||0)+(paymentsDiagnostic.verificationPending?.length||0),actionable=state.dataAudit.integrity?.actionable;
    emit({status:unverified||actionable?'waiting':'success',queueDiagnosticWarning:null,message:unverified?'Alguns registros precisam de uma nova comparação; ausência na nuvem ainda não comprovada.':actionable?'Comparação concluída. Há diferenças de conteúdo para revisão.':'Comparação concluída. Não há pendências somente locais comprovadas.'});
  }
  else emit({});
}
function refreshQueueStatus(){updateQueueState();return{...state,...queueStateFields(),details:diagnostic()};}
function reportError(error, context = "Firebase", extra = {}) {
  lastError = friendlyError(error);
  lastErrorCode = error.syncDetail?.code || (error.name === "QuotaExceededError" ? "local-storage-quota" : errorCode(error)) || "unknown";
  state.syncFailure = error.syncDetail || {stage: context, code: lastErrorCode,
    message: String(error.message || "Falha sem mensagem").slice(0,600),
    collection: extra.collection || "", path: extra.path || currentPath || "", at: now()};
  if (extra.operationId) state.syncFailure = {...state.syncFailure,operationId:extra.operationId,
    businessId:state.userProfile?.businessId || "",actorUid:currentUser?.uid || ""};
  const failure = {...state.syncFailure, operation: extra.operation || state.syncFailure.request || "",
    businessId: state.userProfile?.businessId || "", authUid: auth.currentUser?.uid || "",
    actorUid: currentUser?.uid || "", subscriptionUid: extra.subscriptionUid || "",
    sessionGeneration: syncSessionGeneration, queue: queueCounts()};
  state.syncFailureHistory = [...(state.syncFailureHistory || []), failure].slice(-10);
  // A later successful pull must not erase the evidence needed to diagnose a
  // rejected listener. Log metadata as text: some clients collapse objects.
  console.error("[SYNC ERROR]", JSON.stringify(failure));
  console.error(`[${context}]`, {
    ...extra,
    code: error?.code,
    message: error?.message,
  });
  emit({ status: "error", message: lastError });
  return lastError;
}
function enrich(name, item) {
  const clean = sanitizeForFirestore(item) || {};
  if (name === "clients") {
    if (Object.hasOwn(clean,'nome')) clean.nomeNormalizado=normalizeText(clean.nome);
    if (Object.hasOwn(clean,'telefone')) clean.telefoneNormalizado=String(clean.telefone||'').replace(/\D/g,'');
  }
  if (name === "products") {
    if (Object.hasOwn(clean, 'nome')) clean.nomeNormalizado = normalizeText(clean.nome);
    if (Object.hasOwn(clean, 'semControleEstoque')) clean.controlaEstoque = !clean.semControleEstoque;
  }
  if (name === "productVariants") {
    // Partial stock patches must not overwrite presentation/index fields.
    if (Object.hasOwn(clean, 'displayName')) clean.displayNameNormalized = normalizeText(clean.displayName);
    if (['sku','barcode','attributeValues'].some(key => Object.hasOwn(clean, key)))
      clean.searchTokens = [
        clean.sku,
        clean.barcode,
        ...Object.values(clean.attributeValues || {}),
      ]
        .map(normalizeText)
        .filter(Boolean);
    const allowed = new Set([
      "parentProductId",
      "attributeValues",
      "displayName",
      "displayNameNormalized",
      "searchTokens",
      "sku",
      "barcode",
      "price",
      "cost",
      "stock",
      // Operational reservation proof; Rules still validate ownership and amount.
      "onlineReservedStock",
      "onlineOrderFinalizationId",
      "minStock",
      "active",
      "catalogVisible",
      "allowNegativeStock",
      "image",
      "imageMode",
      "imageUrl",
      "imageStoragePath",
      "imageThumbUrl",
      "imageThumbStoragePath",
      "imageUpdatedAt",
      "imageUploadStatus",
      "imageOperationId",
      "createdAt",
    ]);
    for (const key of Object.keys(clean)) if (!allowed.has(key)) delete clean[key];
  }
  if (IDEMPOTENT_EVENT_NAMES.has(name) && !clean.operationId && clean.id)
    clean.operationId = clean.id;
  return clean;
}
function cloudPayload(name, id, data, creating = false) {
  const clean = enrich(name, data),
    businessId = activeBusinessId(), actor = window.TeamAccess?.actor?.() || {},
    catalogPatch = !creating && ['products','productVariants'].includes(name);
  delete clean.version;
  if (catalogPatch) {
    delete clean.ownerId;
    delete clean.schemaVersion;
  }
  if (["sales", "payments", "balanceAdjustments", "stockMovements", "clients", "products", "productVariants", "settings"].includes(name)) {
    clean.updatedByUid = actor.actorUid || currentUser.uid;
    if (creating || ["sales", "payments", "balanceAdjustments", "stockMovements"].includes(name)) {
      clean.actorUid ||= actor.actorUid || currentUser.uid;
      clean.actorNameSnapshot ||= actor.actorNameSnapshot || null;
      clean.actorRoleSnapshot ||= actor.actorRoleSnapshot || null;
    }
  }
  if (IDEMPOTENT_EVENT_NAMES.has(name)) {
    clean.operationId ||= String(id);
    clean.idempotencyKey ||= clean.operationId;
    clean.entityType ||= name;
    clean.action ||= creating ? "create" : "update";
  }
  return sanitizeForFirestore({
    ...clean,
    id: String(id),
    businessId,
    // A stock-only update must not take ownership or migrate the catalog schema.
    ...(!catalogPatch ? {ownerId: currentUser.uid, schemaVersion: 3} : {}),
    ...(creating
      ? {
          createdAt:
            clean.createdAt ||
            clean.criadoEm ||
            clean.data ||
            serverTimestamp(),
        }
      : {}),
    updatedAt: serverTimestamp(),
    version: increment(1),
  });
}
function archiveQueue(reason) {
  const queue = readQueue();
  if (queue.length)
    localStorage.setItem(
      `adiFestaSyncQueueArchive_${Date.now()}`,
      JSON.stringify({
        reason,
        archivedAt: now(),
        businessId: state.userProfile?.businessId || "",
        userId: currentUser?.uid || "",
        queue,
      }),
    );
  return queue.length;
}
function migrateLegacyQueue() {
  const migratedKey = `${queueKey()}:legacyMigrated`;
  if (
    activeBusinessId() !== "adi-festa" ||
    localStorage.getItem(queueKey()) ||
    localStorage.getItem(migratedKey)
  )
    return;
  let legacy = [];
  try {
    legacy = JSON.parse(localStorage.getItem(LEGACY_QUEUE_KEY)) || [];
  } catch {}
  if (!legacy.length) return;
  // Leave an explicitly retained legacy source untouched for manual review.
  if (legacy.some(item => queueManualReviewReason(item))) return;
  localStorage.setItem(
    `${queueKey()}:legacyBackup:${Date.now()}`,
    JSON.stringify(legacy),
  );
  const groups = new Map(),
    businessId = activeBusinessId();
  for (const item of legacy) {
    const groupId = item.groupId || item.key || crypto.randomUUID();
    if (!groups.has(groupId)) groups.set(groupId, []);
    groups.get(groupId).push(item);
  }
  const migrated = [];
  for (const [groupId, items] of groups)
    for (let index = 0; index < items.length; index += MAX_WRITES) {
      const part = items.slice(index, index + MAX_WRITES),
        operationId =
          items.length > MAX_WRITES
            ? `${groupId}:${index / MAX_WRITES}`
            : groupId,
        writes = part.map((item) => ({
          entityType: item.collection,
          entityId: String(item.id),
          operation: "update",
          before: null,
          data: item.data,
        })),
        action = writes.length === 1 ? "update" : "transaction",
        createdAt = part[0]?.queuedAt || now();
      migrated.push({
        queueId: crypto.randomUUID(),
        operationId,
        entityType: writes.length === 1 ? writes[0].entityType : "transaction",
        entityId: writes.length === 1 ? writes[0].entityId : operationId,
        operation: action,
        action,
        payload: { writes, eventKind: "legacy" },
        payloadVersion: PAYLOAD_VERSION,
        businessId,
        userId: currentUser.uid,
        deviceId: deviceId(),
        origin: "legacy",
        schemaVersion: 3,
        source: "legacy_queue",
        createdAt,
        createdAtLocal: createdAt,
        retryCount: 0,
        attempts: 0,
        status: "pending",
        lastAttemptAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
      });
    }
  localStorage.setItem(queueKey(), JSON.stringify(migrated));
  localStorage.setItem(migratedKey, now());
}
function validateQueueOwnership() {
  const businessId = activeBusinessId(),
    queue = readQueue(),
    next = queue.map((item) => {
      if (queueManualReviewReason(item)) return item;
      const mismatch =
        (item.businessId && item.businessId !== businessId) ||
        (item.userId && item.userId !== currentUser.uid);
      return mismatch
        ? {
            ...item,
            status: "error",
            lastErrorCode: "queue-owner-mismatch",
            lastErrorMessage:
              "Esta alteração pertence a outra empresa ou sessão e foi preservada para revisão.",
          }
        : item;
    });
  if (JSON.stringify(next) !== JSON.stringify(queue)) saveQueue(next);
}
function migrateScopedQueueCompatibility() {
  const queue = readQueue();
  if (!queue.length) return { migrated: 0, blocked: 0 };
  const businessId = activeBusinessId(),
    backupKey = `${queueKey()}:compatBackup:${Date.now()}`;
  let migrated = 0,
    blocked = 0;
  const next = queue.map((item) => {
    if (preserveQueueQuarantine(item)) return item;
    if (saleQueueRequiresReview(item) || paymentQueueRequiresReview(item)) return item;
    // Permission resolution is not permission to enrich/rewrite a config packet.
    if (Array.isArray(item.payload?.writes) && item.payload.writes.some(write => write.entityType === "settings") &&
        !canWriteSharedSettings()) return item;
    // A permanent failure is evidence. Compatibility is not an authorized retry.
    if (item.status === "error") return item;
    if(item.syncProtocolVersion===1&&item.queueId&&item.operationId&&item.businessId===businessId&&item.userId===currentUser.uid){
      if(item.status==='syncing'){
        migrated++;
        return {...item,status:'pending',syncConfirmationPending:true};
      }
      if(needsQueuedReceipt(item))return item;
    }
    const copy = structuredClone(item),
      writes = Array.isArray(copy.payload?.writes) ? copy.payload.writes : [];
    copy.queueId ||= crypto.randomUUID();
    copy.operationId = stableLegacyOperationId(copy);
    copy.idempotencyKey = copy.operationId;
    copy.businessId ||= businessId;
    copy.userId ||= currentUser.uid;
    copy.deviceId ||= deviceId();
    copy.origin ||= copy.source || "legacy";
    copy.payloadVersion = PAYLOAD_VERSION;
    copy.schemaVersion = 3;
    copy.payload ||= { writes: [], eventKind: "legacy" };
    copy.payload.writes = writes.map((write) => {
      const entityType = QUEUE_ENTITY_ALIASES[write.entityType] || write.entityType;
      if (entityType !== write.entityType) migrated++;
      const entityId = String(write.entityId || write.id || ""),
        clean = sanitizeForFirestore(write.data || {}) || {};
      if (IDEMPOTENT_EVENT_NAMES.has(entityType)) {
        clean.operationId ||= copy.operationId;
        clean.idempotencyKey ||= clean.operationId;
        clean.businessId ||= copy.businessId;
        clean.entityType ||= entityType;
        clean.action ||= write.operation || "update";
        clean.createdAt ||= clean.data || copy.createdAtLocal || copy.createdAt || now();
        clean.schemaVersion ||= 3;
      }
      return {
        ...write,
        entityType,
        entityId,
        operation: write.operation === "create" ? "create" : "update",
        data: clean,
      };
    });
    copy.entityType =
      QUEUE_ENTITY_ALIASES[copy.entityType] || copy.entityType || "unknown";
    copy.subtype = queueSubtype(copy);
    copy.entityId ||= copy.payload.writes.length === 1
      ? copy.payload.writes[0].entityId
      : copy.operationId;
    copy.action ||= copy.payload.writes.length === 1
      ? copy.payload.writes[0].operation
      : "transaction";
    const invalidWrite = copy.payload.writes.find(
      (write) =>
        !CLOUD_NAMES.includes(write.entityType) || !String(write.entityId || ""),
    );
    if (invalidWrite) {
      blocked++;
      copy.status = "error";
      copy.lastErrorCode = "legacy-payload-unsupported";
      copy.lastErrorMessage = `Operação legada preservada: coleção ${invalidWrite.entityType || "indefinida"} não reconhecida.`;
    } else if (copy.status === "syncing") {
      copy.status = "pending";
      copy.lastErrorCode = null;
      copy.lastErrorMessage = null;
      migrated++;
    }
    return copy;
  });
  if (JSON.stringify(next) !== JSON.stringify(queue)) {
    localStorage.setItem(backupKey, JSON.stringify(queue));
    saveQueue(next);
  }
  return { migrated, blocked };
}
function queueWrites(
  writes,
  operationId = crypto.randomUUID(),
  eventKind = "simple",
  options = {},
) {
  if (!writes.length) return 0;
  window.PermissionMutations?.assertWrites(writes, window.TeamAccess, window.VeconiPermissionPolicy);
  if (window.location || window.AdiFestaBuild) assertSyncProtocolBundle();
  if (writes.some(write => write.entityType === "settings") && !canWriteSharedSettings())
    throw Object.assign(Error("Este perfil não pode alterar configurações da empresa. Nenhuma configuração foi enfileirada."),
      {code:"settings-permission-required",syncDetail:{stage:"settings_permission_preflight",
        service:"Firestore",code:"settings-permission-required",collection:"settings",
        path:`businesses/${activeBusinessId()}/settings/default`,request:"queue_settings_write",
        message:"Configuração empresarial exige settings.manage."}});
  const workspaceOrigin=window.WorkspaceRuntime.capture();
  if(writes.some(write=>window.IntegrityAudit?.legacyFixtureIdentity(write.entityType,write.data,activeBusinessId())))
    throw Object.assign(Error('Registro de demonstração confirmado: envio à nuvem bloqueado.'),{code:'legacy-fixture-upload-blocked'});
  const queue = readQueueStrict(),
    businessId = activeBusinessId(),
    stableOperationId = String(operationId || crypto.randomUUID()),
    existingOperationIds = new Set(
      queue.map((item) => String(item.operationId || "")),
    );
  let queuedWrites = 0;
  for (let index = 0; index < writes.length; index += MAX_WRITES) {
    const part = writes.slice(index, index + MAX_WRITES).map((write) => ({
        ...write,
        entityId: String(write.entityId || ""),
        operation: write.operation === "create" ? "create" : "update",
        data: sanitizeForFirestore(write.data || {}) || {},
      })),
      id =
        writes.length > MAX_WRITES
          ? `${stableOperationId}:${index / MAX_WRITES}`
          : stableOperationId,
      action = part.length === 1 ? part[0].operation : "transaction",
      createdAt = now();
    if (existingOperationIds.has(id)) continue;
    const queued = {
      queueId: crypto.randomUUID(),
      operationId: id,
      idempotencyKey: id,
      entityType: part.length === 1 ? part[0].entityType : "transaction",
      entityId: part.length === 1 ? part[0].entityId : id,
      operation: action,
      action,
      payload: { writes: part, eventKind,
        ...(['sale','sale_undo','payment','balance_adjustment'].includes(eventKind)?{fiadoHistoryVersion:1}:{}),
        ...(options.fiadoReceiptRoute?{fiadoReceiptRoute:options.fiadoReceiptRoute}:{}) },
      payloadVersion: PAYLOAD_VERSION,
      syncProtocolVersion: 1,
      clientRelease: 202,
      createdByAppVersion: String(window.AdiFestaBuild?.appVersion || window.AdiFestaBuild?.release || ""),
      createdByRelease: Number(window.AdiFestaBuild?.release) || null,
      businessId,
      workspaceGeneration:workspaceOrigin.workspaceGeneration,
      userId: currentUser.uid,
      deviceId: deviceId(),
      origin: matchMedia("(max-width:767px)").matches ? "mobile" : "desktop",
      schemaVersion: 3,
      baseBackupId: options.baseBackupId || null,
      source: options.source || "local",
      createdAt,
      createdAtLocal: createdAt,
      retryCount: 0,
      attempts: 0,
      status: options.status || "pending",
      lastAttemptAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    };
    queued.subtype = queueSubtype(queued);
    queue.push(queued);
    existingOperationIds.add(id);
    queuedWrites += part.length;
  }
  saveQueue(queue);
  if (queuedWrites && typeof queueWriteSequence === "number") queueWriteSequence++;
  // V242.20: a receipt is sent at once; other writes keep the 500 ms grouping.
  if (queuedWrites && options.schedule !== false) scheduleImmediate(eventKind === "payment" ? 0 : undefined);
  return queuedWrites;
}
function migrateOwnerBusinessQueue() {
  if (window.BusinessContext?.get?.().role !== "owner" || localStorage.getItem(queueKey())) return;
  const oldKey = `adiFesta:${activeBusinessId()}:syncQueue`, raw = localStorage.getItem(oldKey);
  if (!raw) return;
  localStorage.setItem(`${queueKey()}:ownerMigrationBackup:${Date.now()}`, raw);
  localStorage.setItem(queueKey(), raw);
}
function resumePreparedSales(operationId = "") {
  const queue = readQueueStrict(),
    prepared = queue.filter((item) => item.status === "local_preparing" &&
      ["sale-write-ahead", "payment-write-ahead"].includes(item.source) &&
      (!operationId || String(item.operationId) === String(operationId)));
  if (!prepared.length) return 0;
  const data = DB.carregar();
  let promoted = 0, paymentPromoted = false;
  for (const item of prepared) {
    if (queueManualReviewReason(item)) continue;
    if (item.source === "payment-write-ahead") {
      const paymentWrite = (item.payload?.writes || []).find((entry) =>
          entry.entityType === "payments" && entry.operation === "create"),
        payment = (data.pagamentos || []).find((entry) =>
          String(entry.id) === String(paymentWrite?.entityId) &&
          String(entry.operationId) === String(item.operationId)),
        client = (data.clientes || []).find((entry) =>
          String(entry.id) === String(payment?.clienteId));
      if (payment && client && financialVersionOf(client) >=
        Number(payment.expectedFinancialVersion || 0) + 1) {
        item.status = "pending";
        promoted++;
        paymentPromoted = true;
      } else {
        item.status = "error";
        item.lastErrorCode = "local-operation-missing";
        item.lastErrorMessage = "A fila foi preparada, mas o recebimento local não foi confirmado.";
      }
      continue;
    }
    const write = (item.payload?.writes || []).find((entry) =>
      entry.entityType === "sales" && entry.operation === "create"),
      sale = (data.vendas || []).find((entry) => String(entry.id) === String(write?.entityId) &&
        String(entry.operationId) === String(item.operationId)),
      client = (data.clientes || []).find((entry) => String(entry.id) === String(sale?.clienteId)),
      credit = sale?.formaPagamento === "fiado" || sale?.status === "fiado";
    if (sale && (!credit || (client &&
      financialVersionOf(client) >= Number(sale.financialVersionAnterior || 0) + 1))) {
      item.status = "pending";
      promoted++;
    } else {
      item.status = "error";
      item.lastErrorCode = "local-operation-missing";
      item.lastErrorMessage = "A fila foi preparada, mas a venda local não foi confirmada. Revisão técnica necessária.";
    }
  }
  saveQueue(queue);
  // V242.20: a receipt is sent at once (the pass flushes local data first); sales keep the 500 ms grouping.
  if (promoted) scheduleImmediate(paymentPromoted ? 0 : undefined);
  return promoted;
}
function createPaymentOperation(before, after, payment, fiadoReceiptRoute) {
  if (!currentUser || readOnlyMode || !DB.__firebaseSyncWrapped)
    throw Error("A sincronização financeira não está pronta. Nenhum pagamento foi salvo.");
  if (!payment?.operationId || !payment?.id || payment.idempotencyKey !== payment.operationId)
    throw Error("O recebimento precisa de identificador idempotente.");
  const writes = diffWrites(before, after),
    paymentWrites = writes.filter((write) => write.entityType === "payments" && write.operation === "create"),
    clientWrite = writes.find((write) => write.entityType === "clients" &&
      String(write.entityId) === String(payment.clienteId));
  if (writes.length > MAX_WRITES || paymentWrites.length !== 1 ||
    String(paymentWrites[0].entityId) !== String(payment.id) ||
    String(paymentWrites[0].data?.operationId) !== String(payment.operationId) ||
    !clientWrite || !Number.isFinite(Number(clientWrite.data?.saldo)) ||
    Number(clientWrite.data.financialVersion) !== Number(payment.expectedFinancialVersion) + 1)
    throw Error("Recebimento e saldo não formam uma operação financeira única. Nenhum pagamento foi salvo.");
  window.PermissionMutations?.assertWrites(writes, window.TeamAccess, window.VeconiPermissionPolicy);
  const existing = readQueueStrict().filter((item) => String(item.operationId) === String(payment.operationId));
  if (existing.length) {
    const localPayment = (DB.carregar().pagamentos || []).some((entry) =>
      String(entry.operationId) === String(payment.operationId));
    if (localPayment || existing.some((item) => item.source !== "payment-write-ahead" ||
      !["error", "local_preparing"].includes(item.status)))
      throw Error("Este recebimento já existe na fila. Revise a sincronização antes de repetir.");
    saveQueue(readQueueStrict().filter((item) => String(item.operationId) !== String(payment.operationId)));
  }
  const queued = queueWrites(writes, payment.operationId, "payment",
    { status: "local_preparing", schedule: false, source: "payment-write-ahead", fiadoReceiptRoute });
  if (queued !== writes.length)
    throw Error("A fila do recebimento não foi criada por completo. Nenhum pagamento foi salvo.");
  DB.salvar(after);
  resumePreparedSales(payment.operationId);
  assertPaymentTracked(payment);
  dispatchEvent(new CustomEvent("financial-state-updated", {
    detail: { collection: "clients", clientId: payment.clienteId, operationId: payment.operationId },
  }));
  return payment;
}
function createSaleOperation(before, after, sale) {
  if (!currentUser || readOnlyMode || !DB.__firebaseSyncWrapped)
    throw Error("A sincronização de vendas não está pronta. Nenhuma venda foi salva.");
  if (!sale?.operationId || !sale?.id || sale.idempotencyKey !== sale.operationId)
    throw Error("A venda precisa de identificador idempotente antes de ser salva.");
  const writes = diffWrites(before, after),
    saleWrites = writes.filter((write) => write.entityType === "sales" && write.operation === "create"),
    credit = sale.status === "fiado" || sale.formaPagamento === "fiado",
    clientWrite = writes.find((write) => write.entityType === "clients" &&
      String(write.entityId) === String(sale.clienteId));
  if (writes.length > MAX_WRITES || saleWrites.length !== 1 ||
    String(saleWrites[0].entityId) !== String(sale.id) ||
    String(saleWrites[0].data?.operationId) !== String(sale.operationId) ||
    (credit && (!clientWrite || !Number.isFinite(Number(clientWrite.data?.saldo)) ||
      Number(clientWrite.data.financialVersion) !== Number(sale.financialVersionAnterior) + 1)))
    throw Error("Venda e saldo não formam uma operação financeira única. Nenhuma venda foi salva.");
  window.PermissionMutations?.assertWrites(writes, window.TeamAccess, window.VeconiPermissionPolicy);
  assertServiceConfigurations(sale);
  assertSaleQueueDependencies(sale,writes);
  const existing=readQueueStrict().filter(item=>String(item.operationId)===String(sale.operationId));
  if (existing.length) {
    const localSale = (DB.carregar().vendas || []).some((entry) =>
      String(entry.operationId) === String(sale.operationId));
    if (localSale || existing.some((item) => item.source !== "sale-write-ahead" ||
      !["error", "local_preparing"].includes(item.status)))
      throw Error("Esta operação já existe na fila. Revise a sincronização antes de repetir.");
    saveQueue(readQueueStrict().filter((item) => String(item.operationId) !== String(sale.operationId)));
  }
  const prepared = credit ? window.VeconiPerformance?.begin("sale.queue.stage") : null;
  const queued = queueWrites(writes, sale.operationId, "sale",
    { status: "local_preparing", schedule: false, source: "sale-write-ahead" });
  prepared?.();
  if (queued !== writes.length)
    throw Error("A fila da venda não foi criada por completo. Nenhuma venda foi salva.");
  // Queue, sale, balance and stock are staged in the same turn, then committed
  // atomically by IndexedDB. Checkout and the uploader await DB.flush().
  DB.salvar(after);
  resumePreparedSales(sale.operationId);
  assertSaleTracked(sale);
  dispatchEvent(new CustomEvent("financial-state-updated", {
    detail: { collection: "clients", clientId: sale.clienteId, operationId: sale.operationId },
  }));
  return sale;
}
function changedFields(previous, item) {
  const patch = {};
  for (const key of new Set([
    ...Object.keys(previous || {}),
    ...Object.keys(item || {}),
  ]))
    if (JSON.stringify(previous?.[key]) !== JSON.stringify(item?.[key]))
      patch[key] = item?.[key];
  return patch;
}
function canWriteSharedSettings() {
  // Unknown/bootstrap permission state must never grant a configuration write.
  if (window.TeamAccess?.has?.("settings.manage") !== true) return false;
  const context = window.BusinessContext?.get?.();
  return Boolean(currentUser?.uid) && currentUser.uid === auth.currentUser?.uid &&
    context?.loading === false && !context.error &&
    ["owner", "platform_admin", "manager", "seller", "stock"].includes(context.role) &&
    context.businessId === activeBusinessId() && context.userProfile?.uid === currentUser.uid &&
    context.userProfile?.businessId === context.businessId && context.userProfile?.active !== false &&
    Array.isArray(context.permissions) && (!context.member?.status || context.member.status === "active") &&
    window.TeamAccess?.has?.("settings.manage") === true;
}
function sharedSettingsConfig(config) {
  // Compare hydrated defaults symmetrically, without mutating either snapshot.
  const value = structuredClone(config || {});
  const normalized = DB.prepare ? DB.prepare({config:value}).config : value;
  const result = {...normalized};
  for (const key of ["operation", "recentClientIds", "appSchemaVersion"]) delete result[key];
  return result;
}
function diffWrites(before, after) {
  const previousMovements = new Set((before.movimentacoesEstoque || []).map(m => String(m.id)));
  for (const movement of after.movimentacoesEstoque || []) {
    if (previousMovements.has(String(movement.id))) continue; // Never backfill history.
    const sale = (after.vendas || []).find(s => s.id === movement.vendaId);
    const product = (after.produtos || []).find(p => p.id === movement.produtoId);
    const businessId = activeBusinessId();
    if (movement.businessId && movement.businessId !== businessId)
      throw Error('Movimentação de estoque de outra empresa.');
    const requested = movement.spaceId || sale?.spaceId || '';
    if (sale?.spaceId && requested !== sale.spaceId)
      throw Error('A movimentação deve pertencer ao espaço da venda.');
    const origin = window.SpaceContext?.stockMovementOrigin?.(product, requested);
    if (!origin) throw Error('Selecione o espaço desta movimentação de estoque.');
    Object.assign(movement, origin);
  }
  const writes = [];
  for (const name of Object.keys(SOURCES)) {
    const previous = new Map(
        sourceItems(before, name).map((item) => [String(item.id), item]),
      ),
      next = new Map(
        sourceItems(after, name).map((item) => [String(item.id), item]),
      );
    for (const [id, item] of next)
      if (JSON.stringify(item) !== JSON.stringify(previous.get(id))) {
        const exists = previous.has(id);
        writes.push({
          entityType: name,
          entityId: id,
          operation: exists ? "update" : "create",
          before: previous.get(id) || null,
          data: exists ? {...changedFields(previous.get(id), item),
            ...(name==='products'&&item.serviceConfig&&item.serviceCostConfig&&
              ['serviceConfig','serviceCostConfig','preco'].some(key=>JSON.stringify(previous.get(id)?.[key])!==JSON.stringify(item[key]))
              ? {serviceConfig:item.serviceConfig,serviceCostConfig:item.serviceCostConfig,preco:item.preco} : {})} : item,
          // Captured at the USER ACTION, never inferred from the UI at upload
          // or used to rewrite any previously persisted operation.
          ...(!exists&&['products','productVariants'].includes(name)&&Number(name==='products'?item.estoqueAtual:item.stock)>0&&item.productType!=='variable'
            ? {initialStockSpaceId:window.SpaceContext?.stockMovementOrigin?.(name==='products'?item:(after.produtos||[]).find(p=>p.id===item.parentProductId))?.spaceId}
            : {}),
        });
      }
    for (const [id, item] of previous)
      if (!next.has(id))
        writes.push({
          entityType: name,
          entityId: id,
          operation: "update",
          before: item,
          data: { active: false, deletedAt: now() },
        });
  }
  if (canWriteSharedSettings()) {
    const beforeConfig = sharedSettingsConfig(before.config),
      afterConfig = sharedSettingsConfig(after.config);
    if (JSON.stringify(beforeConfig) !== JSON.stringify(afterConfig))
      writes.push({
        entityType: "settings",
        entityId: "default",
        operation: "update",
        before: beforeConfig,
        data: changedFields(beforeConfig, afterConfig),
      });
  }
  return writes;
}
function captureChanges(before, after) {
  if (applyingCloud) return 0;
  const writes = diffWrites(before, after);
  window.PermissionMutations?.assertWrites(writes, window.TeamAccess, window.VeconiPermissionPolicy);
  const eventWrite =
      writes.find(
        (write) => write.operation === "create" && write.data?.operationId,
      ) || writes.find((write) => write.data?.operationId),
    stockEvent = writes.find(
      (write) =>
        write.entityType === "stockMovements" && write.operation === "create",
    ),
    operationId = eventWrite?.data?.operationId || crypto.randomUUID(),
    saleLifecycleWrite = writes.find(
      (write) =>
        write.entityType === "sales" &&
        (write.operation === "create" ||
          write.data?.deletedAt ||
          write.data?.active === false),
    ),
    paymentCreateWrite = writes.find(
      (write) =>
        write.entityType === "payments" && write.operation === "create",
    ),
    eventKind = saleLifecycleWrite
      ? saleLifecycleWrite.data?.deletedAt ||
        saleLifecycleWrite.data?.active === false
        ? "sale_undo"
        : "sale"
      : paymentCreateWrite
        ? "payment"
        : writes.some((write) => write.entityType === "campaignRedemptions")
          ? "campaign_redemption"
        : writes.some((write) => write.entityType === "clientContacts")
          ? "client_contact"
          : writes.some((write) => write.entityType === "messageHistory")
            ? "message_opened"
            : writes.some((write) => write.entityType === "messageSequences")
              ? "message_sequence"
              : writes.some(
                    (write) => write.entityType === "balanceAdjustments",
                  )
                ? "balance_adjustment"
                : stockEvent?.data?.tipo === "entrada"
                  ? "stock_entry"
                  : stockEvent
                    ? "stock_adjustment"
                    : "simple";
  return queueWrites(writes, operationId, eventKind);
}
function installOfflineFirstStorage() {
  if (originalAlter) return;
  originalAlter = DB.alterar.bind(DB);
  DB.alterar = function (mutator) {
    window.WorkspaceRuntime?.capture();
    if (!currentUser) return originalAlter(mutator);
    const permissionScope = window.TeamAccess?.captureSession?.();
    const before = structuredClone(DB.carregar()), next = structuredClone(before);
    mutator(next);
    const after = DB.prepare ? DB.prepare(next) : next;
    if (!canWriteSharedSettings() && JSON.stringify(sharedSettingsConfig(before.config)) !== JSON.stringify(sharedSettingsConfig(after.config)))
      throw window.VeconiPermissionPolicy.denied('settings.manage');
    // Validate/stage the queue before publishing the new memory projection.
    // Both sets of records reach the same IDB transaction at the turn boundary.
    window.TeamAccess?.assertSession?.(permissionScope);
    captureChanges(before, after);
    return DB.salvar(after);
  };
  DB.__firebaseSyncWrapped = true;
}
function saveProductFavorites(changes) {
  if (!currentUser || !DB.__firebaseSyncWrapped) return false;
  window.WorkspaceRuntime.capture();
  const permissionScope = window.TeamAccess?.captureSession?.();
  const products = new Map(DB.carregar().produtos.map(product => [product.id, product]));
  const updates = new Map(), writes = [];
  const timestamp = now();
  for (const {id,value} of changes) {
    const product = products.get(id);
    if (!product || typeof value !== "boolean" || Boolean(product.favorito) === value) continue;
    const data = {favorito:value, atualizadoEm:timestamp};
    updates.set(id,data);
    writes.push({entityType:"products",entityId:id,operation:"update",before:product,data});
  }
  if (!writes.length) return true;
  window.TeamAccess?.assertSession?.(permissionScope);
  queueWrites(writes, crypto.randomUUID(), "simple", {source:"mobile-favorite"});
  DB.stageProductFavorites(updates);
  // An in-flight pass took its queue snapshot before this tap. Wake sync after it finishes.
  const activeSync = manualSyncPromise || automaticSyncPromise || processingPromise;
  if (activeSync) {
    const scope = captureCloudReadScope(false);
    const wake = () => { if (scope === captureCloudReadScope(false)) scheduleImmediate(); };
    void activeSync.then(wake, wake);
  }
  return true;
}
function restoreRejectedProductFavorites(item,queue) {
  if (!favoriteWriteWasRejected(item)) return;
  const writtenAt = write => Object.hasOwn(write.data, "atualizadoEm") ?
    write.data.atualizadoEm : write.before?.atualizadoEm;
  const position = queue.findIndex(row=>row.queueId===item.queueId);
  if (position < 0) return;
  const newer = new Set(queue.slice(position+1)
    .flatMap(row=>(row.payload?.writes||[]).filter(isFavoriteProductWrite).map(write=>String(write.entityId))));
  const products = new Map(DB.carregar().produtos.map(product=>[product.id,product]));
  const changes = [], updates = new Map();
  for (const write of item.payload.writes) {
    const {entityId:id,data,before}=write, product=products.get(id);
    if (!before || !product || newer.has(String(id)) ||
        product.favorito!==data.favorito || product.atualizadoEm!==writtenAt(write)) continue;
    let previous = before;
    for (let index = position - 1; index >= 0; index--) {
      const packet = queue[index];
      const prior = packet.payload?.writes?.find(entry=>isFavoriteProductWrite(entry) && entry.entityId===id);
      if (!prior) continue;
      if (!favoriteWriteWasRejected(packet) || !prior.before ||
          prior.data.favorito!==previous.favorito || writtenAt(prior)!==previous.atualizadoEm) break;
      previous = prior.before;
    }
    const value=Boolean(previous.favorito);
    updates.set(id,{favorito:value,atualizadoEm:previous.atualizadoEm});
    changes.push({id,previous:data.favorito,value});
  }
  if (!changes.length) return;
  // Preserve the original failed packet and any newer intent in the existing queue.
  DB.stageProductFavorites(updates);
  window.Produtos?.renderMobileFavoriteChanges?.(changes);
  window.Utils?.toast?.("Favoritos: o servidor recusou a alteração. O estado anterior foi restaurado.", true);
}

async function validateUser() {
  const readScopeToken=captureCloudReadScope();
  if (PROJECT_ID !== "adi-festa-controle")
    throw Object.assign(new Error("Projeto Firebase incorreto."), {
      code: "failed-precondition",
    });
  const user = auth.currentUser || currentUser;
  if (!user)
    throw Object.assign(new Error("Usuário não autenticado."), {
      code: "unauthenticated",
    });
  if (
    currentUser?.uid === user.uid &&
    state.userProfile?.uid === user.uid &&
    Date.now() - lastUserValidationAt < PROFILE_TTL_MS
  )
    return {
      user,
      profile: state.userProfile,
      businessId: state.userProfile.businessId,
    };
  const snapshot = await syncStep("auth_profile", () => getDoc(doc(db, "users", user.uid)), {service: "Firestore", collection: "users", request: "getDoc"});
  assertCloudReadScope(readScopeToken);
  if (!snapshot.exists())
    throw Object.assign(new Error("Perfil não encontrado."), {
      code: "permission-denied",
    });
  const profile = normalizeFirestoreData(snapshot.data());
  if (
    (profile.uid && profile.uid !== user.uid) ||
    profile.active !== true ||
    !profile.businessId
  )
    throw Object.assign(new Error("Perfil sem acesso válido."), {
      code: "permission-denied",
    });
  profile.uid ??= user.uid;
  currentUser = user;
  state.userProfile = profile;
  lastUserValidationAt = Date.now();
  return { user, profile, businessId: profile.businessId };
}
async function ensureBusinessDocument() {
  const readScopeToken=captureCloudReadScope();
  const { user, businessId } = await validateUser();
  assertCloudReadScope(readScopeToken);
  const
    reference = doc(db, "businesses", businessId),
    snapshot = await syncStep("business_validation", () => getDoc(reference), {service: "Firestore", collection: "businesses", businessId, request: "getDoc"});
  assertCloudReadScope(readScopeToken);
  if (!snapshot.exists())
    throw Object.assign(
      new Error("O negócio vinculado ao perfil não existe."),
      { code: "permission-denied" },
    );
  const business = snapshot.data() || {},
    ownerMatches = business.ownerId === user.uid;
  emit({
    businessDocument: true,
    businessOwnerId: business.ownerId || "",
    ownerMatches,
  });
  if (business.active === false)
    throw Object.assign(new Error("Negócio indisponível."), {
      code: "permission-denied",
    });
  return reference;
}
async function testFirestoreConnection({reportFailure=true}={}) {
  const readScopeToken=captureCloudReadScope();
  emit({ status: "testing", message: "Verificando a nuvem…" });
  try {
    await validateUser();
    assertCloudReadScope(readScopeToken);
    await ensureBusinessDocument();
    assertCloudReadScope(readScopeToken);
    lastError = "";
    lastErrorCode = "";
    currentPath = "";
    emit({ testPassed: true, status: "success", message: "Nuvem verificada" });
    return true;
  } catch (error) {
    if(readScopeToken!==captureCloudReadScope())throw error;
    if(reportFailure)reportError(error, "Connection test", { path: currentPath });
    throw error;
  }
}
let verifiedProtocolSession='';
function assertSyncProtocolBundle() {
  if(Number(window.AdiFestaBuild?.release)>=210&&(!window.PermissionMutations?.assertWrites||window.VeconiPermissionPolicy?.VERSION!==2))
    throw Object.assign(Error('A atualização das permissões ainda não terminou de carregar. Atualize o aplicativo sem limpar os dados. Nenhuma operação foi gravada.'),{code:'permissions-update-required'});
  if (!Number.isInteger(Number(window.AdiFestaBuild?.release)) || Number(window.AdiFestaBuild.release)<202 || !window.FirebaseCallable)
    throw Object.assign(Error('Atualize a VECONI para continuar com segurança. As filas foram preservadas. Não refaça vendas.'),{code:'sync-update-required'});
}
async function verifyOperationalProtocol() {
  assertSyncProtocolBundle();
  const generation=syncSessionGeneration,uid=currentUser?.uid,businessId=activeBusinessId(),workspaceGeneration=DB.getWorkspaceGeneration?.()??0;
  const key=JSON.stringify([generation,uid,businessId,workspaceGeneration]);
  if(verifiedProtocolSession===key&&state.operationalProtocol?.status==='verified')return state.operationalProtocol;
  const current=()=>generation===syncSessionGeneration&&uid===currentUser?.uid&&uid===auth.currentUser?.uid&&businessId===activeBusinessId()&&workspaceGeneration===(DB.getWorkspaceGeneration?.()??0);
  const result=await window.FirebaseCallable('getOperationalSyncReceipt',{businessId,workspaceGeneration,kind:'sync_protocol'});
  if(!current())throw Object.assign(Error('A sessão foi substituída; a fila original foi preservada.'),{code:'sync-session-retired'});
  const protocol=result.data;
  if(protocol?.protocolVersion!==1||protocol.channel!=='commitOperationalSync'||protocol.businessId!==businessId||protocol.workspaceGeneration!==workspaceGeneration||!Number.isInteger(protocol.minClientRelease)||protocol.minClientRelease<202||Number(window.AdiFestaBuild.release)<protocol.minClientRelease)
    throw Object.assign(Error('Atualize a VECONI. O canal de sincronização ainda não foi confirmado; nenhuma operação foi enviada.'),{code:'sync-update-required'});
  state.operationalProtocol={status:'verified',protocolVersion:1,clientRelease:Number(window.AdiFestaBuild.release),permissionsVersion:protocol.permissionsVersion||1,queueRecoveryVersion:protocol.queueRecoveryVersion,confirmedAt:now()};
  verifiedProtocolSession=key;
  return protocol;
}
const queuedReceiptReview = () => Object.assign(
  Error('O servidor encontrou uma confirmação que precisa ser conferida. O original foi preservado e não será reenviado.'),
  {code:'sync-receipt-review-required'});
async function readQueuedOperationStatus(item,{held=false}={}){
  const scope=captureCloudReadScope(false), payload=JSON.stringify(item.payload),
    workspaceGeneration=item.workspaceGeneration??DB.getWorkspaceGeneration?.()??0;
  const assertOriginal=()=>{
    assertCloudReadScope(scope,false);
    const live=readQueueStrict({readOnly:true}).find(row=>row.queueId===item.queueId);
    if(live?.operationId!==item.operationId||live.status!==(held?item.status:'syncing')||live.lastAttemptAt!==item.lastAttemptAt||JSON.stringify(live.payload)!==payload)
      throw Object.assign(Error('A operação mudou durante a consulta; a confirmação antiga foi ignorada.'),{code:'sync-session-retired'});
  };
  const payloadHash=await paymentHash(JSON.parse(payload));
  assertOriginal();
  const reply=await window.FirebaseCallable('getOperationalSyncReceipt',{kind:'queued_operation_status',
    operationId:item.operationId,businessId:item.businessId,workspaceGeneration,payloadHash});
  assertOriginal();
  const receipt=reply.data;
  if(receipt?.version!==1||receipt.operationId!==item.operationId||receipt.businessId!==item.businessId||
    receipt.workspaceGeneration!==workspaceGeneration||!['absent','applied'].includes(receipt.status))throw queuedReceiptReview();
  return held?{status:receipt.status,payloadHash,assertOriginal}:receipt.status;
}
async function recognizeSaleHeldByStock(item){
  const writes=item.payload?.writes||[],sale=writes.find(w=>w.entityType==='sales'&&w.operation==='create');
  if(!sale||item.source!=='sale-write-ahead'||item.syncProtocolVersion!==1||
     sale.data?.operationId!==item.operationId||!sale.data.spaceId||
     item.businessId!==activeBusinessId()||item.userId!==currentUser?.uid||
     (item.workspaceGeneration??0)!==(DB.getWorkspaceGeneration?.()??0)||
     state.operationalProtocol?.queueRecoveryVersion!==1||
     writes.some(w=>w.entityType==='payments'||w.entityType==='balanceAdjustments'))return;
  const receipt=await readQueuedOperationStatus(item,{held:true});
  if(receipt.status!=='applied')return;
  await verifySaleQueueCommit(item);
  receipt.assertOriginal();
  const verifiedAt=now();
  markLocalSaleConfirmed(item,verifiedAt);
  localStorage.setItem(recoveryResolutionKey(item),JSON.stringify({channel:'queued_sale_receipt',status:'applied',verifiedAt,
    operationId:item.operationId,businessId:item.businessId,actorUid:item.userId,workspaceGeneration:item.workspaceGeneration??0,
    saleId:sale.entityId,spaceId:sale.data.spaceId,payloadHash:receipt.payloadHash,payloadChecksum:checksumValue(item.payload)}));
  await DB.flush?.();
}
async function commitQueueItem(item, { checkingPreviousAttempt = false } = {}) {
  const generation=syncSessionGeneration,uid=currentUser?.uid;
  const assertSession=()=>{if(generation!==syncSessionGeneration||uid!==currentUser?.uid||uid!==auth.currentUser?.uid)throw Object.assign(Error('A sessão da operação foi substituída. A fila original foi preservada.'),{code:'sync-session-retired'});};
  assertSession();
  if(window.location || window.AdiFestaBuild){
    assertSyncProtocolBundle();
    if(item.syncProtocolVersion!==1)throw Object.assign(Error('Operação de versão anterior preservada para revisão. Não será reenviada automaticamente.'),{code:'sync-protocol-upgrade-review'});
    await verifyOperationalProtocol();
    assertSession();
  }
  window.WorkspaceRuntime.capture();
  const preflight=queuePreflight(item);
  if(!preflight.ok)throw Object.assign(Error(preflight.message),{code:preflight.code,
    ...(queueSettingsDiagnostic(item) ? {syncDetail:{...queueSettingsDiagnostic(item),service:"Firestore",request:"queue_preflight"}} : {})});
  if(item.payload?.fiadoReceiptRoute!==undefined){
    await assertFiadoReceiptWriter(item.businessId,item.workspaceGeneration??0,item.payload.fiadoReceiptRoute?.scopedReceiptVersion,{reuse:true});
    assertSession();
    window.WorkspaceRuntime.capture();
  }
  const settingsWrite = item.payload?.writes?.find(write => write.entityType === "settings");
  if(item.payload?.writes?.length===1&&item.payload.writes[0].entityType==='clients'&&window.TeamAccess?.has?.(item.payload.writes[0].operation==='create'?'customers.create':window.VeconiPermissionPolicy?.customerPermission(item.payload.writes[0])||'customers.edit')===false)
    throw Object.assign(Error('A ação exige autorização de clientes. O original foi preservado; solicite análise ao responsável.'),{code:'customer-edit-permission-required'});
  if (settingsWrite && !canWriteSharedSettings())
    throw Object.assign(Error("A autorização para alterar configurações não está disponível. Nenhum envio foi permitido."),
      {code:"settings-permission-required",syncDetail:{stage:"settings_permission_preflight",service:"Firestore",
        code:"settings-permission-required",collection:"settings",request:"queue_preflight",
        path:`businesses/${activeBusinessId()}/settings/${settingsWrite.entityId}`,
        message:"A configuração exige autorização explícita de settings.manage."}});
  // No fallback to direct commercial writes on Function/network failure. The
  // durable original envelope, IDs and checksum remain in their UID namespace.
  if (window.FirebaseCallable) {
    if(checkingPreviousAttempt){
      let previous;
      try{previous=await readQueuedOperationStatus(item);}
      catch(error){if(unknownSyncOutcome(error))error.syncReceiptUnreachable=true;throw error;}
      if(previous==='applied')return null;
      if(item.payload.writes.some(write=>write.entityType==='payments'&&write.operation==='create'))throw queuedReceiptReview();
      if(Number(item.attempts||0)>=retryBudget(item))throw Object.assign(
        Error('O servidor não confirmou esta operação após as tentativas automáticas. Confira os detalhes antes de repetir.'),{code:'sync-retry-exhausted'});
    }
    assertSession();
    let result;
    const measuredCommit = window.VeconiPerformance?.active() &&
      item.payload?.writes?.some(write => write.entityType === "sales" && write.operation === "create" &&
        (write.data?.status === "fiado" || write.data?.formaPagamento === "fiado"))
      ? window.VeconiPerformance.begin("sale.server.write") : null;
    try { result = await window.FirebaseCallable('commitOperationalSync', {
      businessId: activeBusinessId(),
      syncProtocolVersion:1,clientRelease:Number(window.AdiFestaBuild?.release)||202,
      appVersion:String(window.AdiFestaBuild?.appVersion||""),
      ...(checkingPreviousAttempt?{queueRecoveryVersion:1}:{}),
      // V242.20: ask for the receipt of a payment in the same reply (older servers ignore it).
      ...(item.payload?.writes?.some(write=>write?.entityType==='payments'&&write.operation==='create')?{paymentConfirmationVersion:1}:{}),
      item: {...item, operationId:stableLegacyOperationId(item),
        workspaceGeneration:item.workspaceGeneration??DB.getWorkspaceGeneration?.()??0},
    }); } catch(error) {
      assertSession();
      error.code=errorCode(error);
      error.syncDetail={stage:'server_operational_commit',service:'Cloud Functions',code:error.code,
        request:'authenticated_commit',path:`businesses/${activeBusinessId()}`,
        message:'O servidor não confirmou esta operação. O envelope local original foi preservado.'};
      throw error;
    } finally { measuredCommit?.(); }
    assertSession();
    if(state.operationalProtocol?.queueRecoveryVersion===1){
      if(result.data?.operationId!==item.operationId||typeof result.data.replayed!=='boolean')
        throw Object.assign(Error('A resposta não confirmou o identificador da operação.'),{code:'unavailable'});
      if(result.data.replayed&&await readQueuedOperationStatus(item)!=='applied')throw queuedReceiptReview();
    }
    if (typeof keepPaymentConfirmation === "function") keepPaymentConfirmation(item, result.data);
    // Only a fresh matching acknowledgement can skip the checkout reread.
    if (result.data?.replayed === false && result.data.operationId === item.operationId &&
        item.payload?.writes?.some(write => write.entityType === "sales" && write.operation === "create" &&
          (write.data?.status === "fiado" || write.data?.formaPagamento === "fiado")))
      return { ...result.data.outcome, freshOperationId: item.operationId };
    return result.data?.outcome || null;
  }
  const businessId = activeBusinessId(),
    operationId = stableLegacyOperationId(item),
    marker = doc(
      db,
      "businesses",
      businessId,
      "processedOperations",
      operationId,
    ),
    writes = item.payload.writes || [],
    transactional = [
      "sale",
      "payment",
      "balance_adjustment",
      "stock_entry",
      "stock_adjustment",
      "sale_undo",
      "campaign_redemption",
    ].includes(item.payload.eventKind),
    deltaEntities = ["clients", "products", "productVariants", "campaignProgress"],
    eventKind = item.payload.eventKind || item.subtype || "simple",
    financialEffect = financialEffectFromWrites(
      writes,
      businessId,
      operationId,
      eventKind,
    ),
    paymentWrite = writes.find(
      (write) =>
        write.entityType === "payments" && write.operation === "create",
    ),
    confirmedConflictId = String(
      paymentWrite?.data?.confirmedConflictId || "",
    ),
    financialEffectReference = financialEffect
      ? doc(
          db,
          "businesses",
          businessId,
          "balanceEvents",
          financialEffect.id,
        )
      : null;
  let transactionOutcome = null;
  if (
    financialEffect &&
    !writes.some(
      (write) =>
        write.entityType === "clients" &&
        String(write.entityId) === financialEffect.customerId,
    )
  )
    throw Object.assign(
      new Error(
        "A operação financeira não contém a atualização do saldo do cliente.",
      ),
      { code: "financial-composite-incomplete" },
    );
  let transactionStage = "transaction_start", transactionPaths = [];
  try {
  await runTransaction(db, async (transaction) => {
    transactionPaths = [];
    // Fence retries and every asynchronous read/write, including helper calls.
    transaction = new Proxy(transaction, {get(target, property) {
      if (property === 'get') return async (...args) => {
        assertSession(); transactionStage = "transaction_read"; currentPath = args[0]?.path || currentPath;
        const value = await target.get(...args); assertSession(); return value;
      };
      if (['set','update','delete'].includes(property)) return (...args) => {
        assertSession(); transactionStage = "transaction_write_prepare";
        currentPath = args[0]?.path || currentPath;
        if (args[0]?.path) transactionPaths.push(args[0].path);
        return target[property](...args);
      };
      return Reflect.get(target, property);
    }});
    assertSession();
    currentPath = `businesses/${businessId}/processedOperations/${operationId}`;
    const processed = await transaction.get(marker);
    if (processed.exists() && processed.data()?.status === "archived_without_effects")
      throw Object.assign(Error("Esta operação foi arquivada sem efeitos e não pode ser reenviada."), {code:"queue-operation-archived"});
    if (processed.exists()) return;
    const onlineSaleWrite = writes.find(w=>w.entityType==='sales'&&w.operation==='create'&&w.data?.onlineOrderId);
    let onlineClaim=null;
    if(onlineSaleWrite){
      const s=await transaction.get(doc(db,'businesses',businessId,'catalogOrders',onlineSaleWrite.data.onlineOrderId));onlineClaim=s.exists()?s.data():null;
      if(!onlineClaim||onlineClaim.finalizationStatus!=='pending'||onlineClaim.finalizationOperationId!==operationId||onlineClaim.saleId!==onlineSaleWrite.entityId||onlineClaim.finalizationActorUid!==currentUser.uid)
        throw Object.assign(Error('A conclusão do pedido não está autorizada. Retome o pedido original.'),{code:'online-order-finalization-invalid'});
    }
    const commitProductImportFence = await prepareProductImportFence({transaction,db,businessId,writes,doc,serverTimestamp});
    for (const write of writes.filter((entry) =>
      entry.entityType === "sales" && entry.operation === "create")) {
      // Online sale IDs/operations are fixed by the backend claim; they are not
      // legacy local-only sales. Sellers must not read private balance adjustments.
      if (onlineClaim && write.entityId === onlineClaim.saleId) continue;
      // The sale-create Rule checks this private tombstone for every actor.
      // Keep the detailed diagnostic for authorized roles, but never require
      // financial read access just to upload an operational sale.
      if (!["financial.view", "customers.receiveDebt", "customers.adjustBalance"]
        .some((permission) => window.TeamAccess?.has?.(permission) === true)) continue;
      currentPath = `businesses/${businessId}/balanceAdjustments/${legacyReconciliationOperationId(write.entityId)}`;
      const resolution = await transaction.get(doc(db, "businesses", businessId,
        "balanceAdjustments", legacyReconciliationOperationId(write.entityId)));
      if (resolution.exists() &&
        resolution.data()?.resolutionStatus === "resolved_by_reconciliation")
        throw Object.assign(new Error("Esta operação já foi conciliada manualmente e não será sincronizada."),
          { code: "sale-resolved-by-reconciliation", saleId: String(write.entityId) });
    }
    const snapshots = new Map();
    for (const write of writes)
      if (
        (transactional && deltaEntities.includes(write.entityType)) ||
        (financialEffect?.type === "credit_sale_reversal" &&
          write.entityType === "sales" && String(write.entityId) === financialEffect.saleId) ||
        (IDEMPOTENT_EVENT_NAMES.has(write.entityType) && write.data?.operationId &&
          !(onlineClaim && write.entityType === 'stockMovements' &&
            write.operation === 'create' && write.data.vendaId === onlineClaim.saleId))
      ) {
          const reference = doc(
            db,
            "businesses",
            businessId,
            write.entityType,
            String(write.entityId),
          );
          currentPath = `businesses/${businessId}/${write.entityType}/${write.entityId}`;
          snapshots.set(
            `${write.entityType}:${write.entityId}`,
            await transaction.get(reference),
          );
      }
    const campaignIds = [...new Set(writes
      .filter((write) => write.entityType === "campaignProgress")
      .map((write) => String(write.data?.campaignId || write.before?.campaignId || ""))
      .filter(Boolean))];
    for (const campaignId of campaignIds) {
      const reference = doc(db, "businesses", businessId, "campaigns", campaignId);
      snapshots.set(`campaigns:${campaignId}`, await transaction.get(reference));
    }
    const financialEffectSnapshot = financialEffectReference
      ? await transaction.get(financialEffectReference)
      : null;
    const confirmedConflictReference = confirmedConflictId
        ? doc(
            db,
            "businesses",
            businessId,
            "payments",
            confirmedConflictId,
          )
        : null,
      confirmedConflictSnapshot = confirmedConflictReference
        ? await transaction.get(confirmedConflictReference)
        : null;
    const alreadyApplied = writes.some((write) => {
      if (!IDEMPOTENT_EVENT_NAMES.has(write.entityType)) return false;
      const snapshot = snapshots.get(`${write.entityType}:${write.entityId}`);
      return (
        snapshot?.exists() &&
        String(snapshot.data()?.operationId || "") === operationId
      );
    });
    if (financialEffect?.type === "payment_received" && paymentWrite) {
      const paymentSnapshot = snapshots.get(
          `payments:${paymentWrite.entityId}`,
        ),
        existingPayment = paymentSnapshot?.exists()
          ? paymentSnapshot.data() || {}
          : null,
        clientSnapshot = snapshots.get(
          `clients:${financialEffect.customerId}`,
        ),
        remoteClient = clientSnapshot?.exists()
          ? clientSnapshot.data() || {}
          : {},
        expectedBalance = roundedMoney(
          paymentWrite.data?.expectedBalance ??
            paymentWrite.data?.saldoAnterior,
        ),
        expectedFinancialVersion = Math.max(
          0,
          Number(paymentWrite.data?.expectedFinancialVersion || 0),
        ),
        actualBalance = roundedMoney(remoteClient.saldo || 0),
        actualFinancialVersion = financialVersionOf(remoteClient),
        stateDependent =
          paymentWrite.data?.financialStateDependent === true,
        requestedAmount = Math.abs(
          roundedMoney(
            paymentWrite.data?.requestedAmount ?? financialEffect.amount,
          ),
        ),
        paymentMode =
          paymentWrite.data?.paymentMode === "total" ? "total" : "partial",
        concurrency = stateDependent
          ? evaluatePaymentConcurrency({
              expectedBalance,
              currentBalance: actualBalance,
              requestedAmount,
              paymentMode,
              expectedFinancialVersion,
              currentFinancialVersion: actualFinancialVersion,
            })
          : null,
        confirmedOverride = Boolean(confirmedConflictId);
      if (concurrency)
        console.info("[PAYMENT_CONCURRENCY_CHECK]", {
          clientId: financialEffect.customerId,
          expectedBalanceCents: concurrency.expectedBalanceCents,
          currentBalanceCents: concurrency.currentBalanceCents,
          requestedAmountCents: concurrency.requestedAmountCents,
          paymentMode,
          expectedFinancialVersion,
          currentFinancialVersion: actualFinancialVersion,
          decision: confirmedOverride ? "confirmed_override" : concurrency.decision,
          reason: confirmedOverride
            ? "MERCHANT_CONFIRMED_SECOND_REAL_PAYMENT"
            : concurrency.reason,
        });
      if (
        existingPayment?.status === "conflict" &&
        String(existingPayment.operationId || "") === operationId &&
        concurrency?.decision === "conflict" &&
        !confirmedOverride
      ) {
        transactionOutcome = {
          status: "financial_conflict",
          paymentId: String(paymentWrite.entityId),
          clientId: financialEffect.customerId,
          clientName:
            paymentWrite.data?.clienteNome || remoteClient.nome || "",
          amount: financialEffect.amount,
          expectedBalance: roundedMoney(
            existingPayment.expectedBalance ?? expectedBalance,
          ),
          actualBalance: roundedMoney(
            existingPayment.conflictActualBalance ?? actualBalance,
          ),
          expectedFinancialVersion: Number(
            existingPayment.expectedFinancialVersion ??
              expectedFinancialVersion,
          ),
          actualFinancialVersion: Number(
            existingPayment.conflictActualFinancialVersion ??
              actualFinancialVersion,
          ),
          reason:
            existingPayment.conflictReason || concurrency?.reason || "conflict",
          resultingBalance:
            existingPayment.conflictResultingBalance ??
            concurrency?.resultingBalance,
          creditCreated:
            existingPayment.conflictCreditCreated ?? concurrency?.creditCreated,
        };
        return;
      }
      if (confirmedConflictId) {
        const conflict = confirmedConflictSnapshot?.exists()
          ? confirmedConflictSnapshot.data() || {}
          : null;
        if (
          !conflict ||
          conflict.status !== "conflict" ||
          String(conflict.clienteId || conflict.clientId || "") !==
            financialEffect.customerId ||
          !sameFinancialMoney(
            conflict.valor ?? conflict.amount,
            financialEffect.amount,
          )
        )
          throw Object.assign(
            new Error("O conflito de pagamento não está mais disponível."),
            { code: "payment-conflict-resolution-stale" },
          );
      }
      if (concurrency?.decision === "conflict" && !confirmedOverride) {
        currentPath = `businesses/${businessId}/payments/${paymentWrite.entityId}`;
        transaction.set(
          doc(
            db,
            "businesses",
            businessId,
            "payments",
            String(paymentWrite.entityId),
          ),
          sanitizeForFirestore({
            ...paymentWrite.data,
            id: String(paymentWrite.entityId),
            operationId,
            idempotencyKey: operationId,
            businessId,
            ownerId: currentUser.uid,
            status: "conflict",
            applicationStatus: "not_applied",
            conflictReason: concurrency.reason,
            conflictDetectedAt: serverTimestamp(),
            conflictActualBalance: actualBalance,
            conflictActualFinancialVersion: actualFinancialVersion,
            conflictResultingBalance: concurrency.resultingBalance,
            conflictCreditCreated: concurrency.creditCreated,
            allocations: [],
            campaignConfirmations: [],
            allocatedAmount: 0,
            legacyAmount: 0,
            financialAppliedAt: null,
            financialOperationId: null,
            updatedAt: serverTimestamp(),
            createdAt:
              paymentWrite.data?.createdAt ||
              paymentWrite.data?.data ||
              serverTimestamp(),
            schemaVersion: 3,
            version: 1,
          }),
          { merge: true },
        );
        transactionOutcome = {
          status: "financial_conflict",
          paymentId: String(paymentWrite.entityId),
          clientId: financialEffect.customerId,
          clientName:
            paymentWrite.data?.clienteNome || remoteClient.nome || "",
          amount: financialEffect.amount,
          expectedBalance,
          actualBalance,
          expectedFinancialVersion,
          actualFinancialVersion,
          reason: concurrency.reason,
          resultingBalance: concurrency.resultingBalance,
          creditCreated: concurrency.creditCreated,
          paymentMode,
        };
        return;
      }
      const campaignSensitiveWrites = writes.some((write) =>
        [
          "sales",
          "campaignProgress",
          "campaignEvents",
          "paymentAllocations",
        ].includes(write.entityType),
      );
      if (
        concurrency?.decision === "apply_adjusted" &&
        campaignSensitiveWrites &&
        !confirmedOverride
      ) {
        transactionOutcome = {
          status: "financial_payment_adjustment_required",
          paymentId: String(paymentWrite.entityId),
          clientId: financialEffect.customerId,
          clientName:
            paymentWrite.data?.clienteNome || remoteClient.nome || "",
          requestedAmount: concurrency.requestedAmount,
          effectiveAmount: concurrency.effectiveAmount,
          expectedBalance,
          actualBalance,
          resultingBalance: concurrency.resultingBalance,
          expectedFinancialVersion,
          actualFinancialVersion,
          paymentMode,
          reason: concurrency.reason,
        };
        return;
      }
      const effectiveAmount = confirmedOverride
          ? Math.abs(roundedMoney(financialEffect.amount))
          : concurrency?.effectiveAmount ?? financialEffect.amount,
        resultingBalance = roundedMoney(actualBalance + effectiveAmount),
        clientWrite = writes.find(
          (write) =>
            write.entityType === "clients" &&
            String(write.entityId) === String(financialEffect.customerId),
        );
      financialEffect.amount = effectiveAmount;
      financialEffect.balanceDelta = effectiveAmount;
      paymentWrite.data = {
        ...paymentWrite.data,
        valor: effectiveAmount,
        requestedAmount,
        effectiveAmount,
        paymentMode,
        saldoAnterior: actualBalance,
        saldoNovo: resultingBalance,
        financialVersionAfter: actualFinancialVersion + 1,
        concurrencyDecision: confirmedOverride
          ? "confirmed_override"
          : concurrency?.decision || "apply",
        concurrencyReason: confirmedOverride
          ? "MERCHANT_CONFIRMED_SECOND_REAL_PAYMENT"
          : concurrency?.reason || "CURRENT_STATE_MATCH",
      };
      if (clientWrite?.before && clientWrite?.data)
        clientWrite.data = {
          ...clientWrite.data,
          saldo: roundedMoney(
            Number(clientWrite.before.saldo ?? expectedBalance) +
              effectiveAmount,
          ),
        };
      if (concurrency?.decision === "apply_adjusted")
        transactionOutcome = {
          status: "financial_payment_applied_adjusted",
          paymentId: String(paymentWrite.entityId),
          clientId: financialEffect.customerId,
          effectiveAmount,
          requestedAmount,
          resultingBalance,
          reason: concurrency.reason,
        };
    }
    if (eventKind === "campaign_redemption" && !alreadyApplied) {
      const progressWrite = writes.find((write) => write.entityType === "campaignProgress");
      if (!progressWrite?.before) {
        throw Object.assign(new Error("O resgate não contém a projeção anterior da campanha."), {
          code: "campaign-redemption-incomplete",
        });
      }
      const progressSnapshot = snapshots.get(`campaignProgress:${progressWrite.entityId}`);
      if (!progressSnapshot?.exists()) {
        throw Object.assign(new Error("O progresso da campanha não existe mais na nuvem."), {
          code: "campaign-progress-not-found",
        });
      }
      const remoteProgress = progressSnapshot.data() || {};
      for (const field of ["availablePoints", "availableRewards"]) {
        if (!Number.isFinite(Number(progressWrite.data?.[field])) || !Number.isFinite(Number(progressWrite.before?.[field]))) continue;
        const delta = Number(progressWrite.data[field]) - Number(progressWrite.before[field]);
        if (delta < 0 && Number(remoteProgress[field] || 0) + delta < 0) {
          throw Object.assign(new Error(field === "availablePoints" ? "Os pontos já foram utilizados em outro dispositivo." : "A recompensa já foi resgatada em outro dispositivo."), {
            code: "campaign-redemption-conflict",
          });
        }
      }
      for (const write of writes.filter((entry) => ["products", "productVariants"].includes(entry.entityType) && entry.before)) {
        const field = write.entityType === "productVariants" ? "stock" : "estoqueAtual";
        if (!Number.isFinite(Number(write.data?.[field])) || !Number.isFinite(Number(write.before?.[field]))) continue;
        const delta = Number(write.data[field]) - Number(write.before[field]);
        if (delta >= 0) continue;
        const remote = snapshots.get(`${write.entityType}:${write.entityId}`)?.data() || {};
        const allowsNegative = write.entityType === "productVariants" ? remote.allowNegativeStock === true : remote.semControleEstoque === true;
        if (!allowsNegative && Number(remote[field] || 0) + delta < 0) {
          throw Object.assign(new Error("O estoque da recompensa foi alterado em outro dispositivo."), {
            code: "campaign-stock-conflict",
          });
        }
      }
    }
    if (financialEffectSnapshot?.exists() && !alreadyApplied) {
      if (financialEffect.type === "credit_sale_reversal") {
        const existing = financialEffectSnapshot.data();
        if (existing.businessId !== businessId || existing.type !== financialEffect.type ||
          existing.saleId !== financialEffect.saleId || existing.customerId !== financialEffect.customerId ||
          !sameFinancialMoney(existing.balanceDelta, financialEffect.balanceDelta))
          throw Object.assign(Error("O recibo de estorno não corresponde à venda. A operação foi preservada."), {code:"credit-sale-reversal-conflict"});
      }
      transaction.set(
        marker,
        sanitizeForFirestore({
          id: operationId,
          idempotencyKey: operationId,
          businessId,
          ownerId: currentUser.uid,
          status: "recovered_existing",
          eventKind,
          processedAt: serverTimestamp(),
          createdAtLocal: item.createdAtLocal || item.createdAt || null,
          schemaVersion: 3,
        }),
      );
      return;
    }
    if (alreadyApplied) {
      if (financialEffect && !financialEffectSnapshot?.exists())
        throw Object.assign(
          new Error(
            "A venda existe na nuvem, mas o movimento financeiro correspondente não foi confirmado.",
          ),
          { code: "financial-reconciliation-required" },
        );
      transaction.set(
        marker,
        sanitizeForFirestore({
          id: operationId,
          idempotencyKey: operationId,
          businessId,
          ownerId: currentUser.uid,
          status: "recovered_existing",
          eventKind,
          processedAt: serverTimestamp(),
          createdAtLocal: item.createdAtLocal || item.createdAt || null,
          schemaVersion: 3,
        }),
      );
      return;
    }
    if (financialEffect?.type === "credit_sale_reversal") {
      const saleWrite = writes.find(write => write.entityType === "sales" && String(write.entityId) === financialEffect.saleId),
        remoteSale = snapshots.get(`sales:${financialEffect.saleId}`)?.data(),
        remoteClient = snapshots.get(`clients:${financialEffect.customerId}`)?.data(),
        clientWrite = writes.find(write => write.entityType === "clients" && String(write.entityId) === financialEffect.customerId),
        debit = await transaction.get(doc(db, "businesses", businessId, "balanceEvents", balanceEffectId("credit_sale", financialEffect.saleId)));
      validateCreditSaleReversal(remoteSale, remoteClient, debit.exists() ? debit.data() : null, financialEffect, clientWrite);
      if (String(remoteSale.spaceId) !== String(saleWrite?.before?.spaceId) ||
        String(remoteSale.operationId) !== String(saleWrite?.before?.operationId))
        throw Object.assign(Error("A origem da venda Fiado mudou. Nenhum cancelamento foi aplicado."), {code:"credit-sale-reversal-conflict"});
    }
    const creditClientWrite = financialEffect?.type === "credit_sale"
      ? writes.find((write) => write.entityType === "clients" &&
        String(write.entityId) === String(financialEffect.customerId)) : null,
      creditClientSnapshot = creditClientWrite
        ? snapshots.get(`clients:${creditClientWrite.entityId}`) : null;
    commitProductImportFence();
    for (const write of writes) {
      currentPath = `businesses/${businessId}/${write.entityType}/${write.entityId}`;
      const reference = doc(
        db,
        "businesses",
        businessId,
        write.entityType,
        String(write.entityId),
      );
      let data = write.data;
      if (financialEffect?.type === "credit_sale_reversal" && write.entityType === "sales" &&
        String(write.entityId) === financialEffect.saleId) {
        const original = snapshots.get(`sales:${financialEffect.saleId}`).data();
        data = {...data, operationId:original.operationId, idempotencyKey:original.idempotencyKey || original.operationId,
          actorUid:original.actorUid, actorNameSnapshot:original.actorNameSnapshot,
          actorRoleSnapshot:original.actorRoleSnapshot};
      }
      if (financialEffect?.type === "credit_sale" &&
        write.entityType === "sales" && write.operation === "create" &&
        String(write.entityId) === String(financialEffect.sourceDocumentId))
        data = canonicalCreditSaleData(data, financialEffect,
          creditClientSnapshot?.exists() ? creditClientSnapshot.data() : null,
          creditClientWrite?.before || {});
      if (
        transactional &&
        (write.before || write.entityType === "campaignProgress") &&
        deltaEntities.includes(write.entityType)
      ) {
        const remote = snapshots.get(`${write.entityType}:${write.entityId}`),
          base = remote?.exists() ? remote.data() : {},
          merged = { ...data };
        const fields =
          write.entityType === "clients"
            ? ["saldo", "totalComprado", "quantidadeVendas"]
            : write.entityType === "productVariants"
              ? ["stock"]
              : write.entityType === "campaignProgress"
                ? ["pendingProgress", "confirmedProgress", "pendingPoints", "availablePoints", "redeemedRewards"]
                : ["estoqueAtual", "estoque", "totalStock"];
        for (const field of fields)
          if (
            Number.isFinite(Number(data[field])) &&
            Number.isFinite(Number(write.before?.[field] ?? 0))
          )
            merged[field] =
              Number(base[field] ?? write.before?.[field] ?? 0) +
              (Number(data[field]) - Number(write.before?.[field] ?? 0));
        if (write.entityType === "clients" && Number.isFinite(merged.saldo))
          merged.saldo = roundedMoney(merged.saldo);
        if(['products','productVariants'].includes(write.entityType)){
          const quantity=Number(base.onlineReservedStock||0),key=write.entityType==='products'?`p_${write.entityId}`:`v_${write.entityId}`,own=Number(onlineClaim?.reservedQuantities?.[key]||0),field=write.entityType==='products'?'estoqueAtual':'stock';
          if(quantity>0&&!base.allowNegativeStock&&Number(merged[field])<quantity-own)
            throw Object.assign(Error('Este estoque está reservado para pedidos online. Atualize a venda ou conclua o pedido correspondente.'),{code:'online-stock-reserved'});
          // Variant reservations live on the variant, not its parent. Do not
          // invent a new parent reservation field during a stock-only sale.
          if (Object.hasOwn(base, 'onlineReservedStock')) merged.onlineReservedStock=quantity;
          else delete merged.onlineReservedStock;
          merged.onlineOrderFinalizationId=onlineClaim?.id||null;
        }
        if (
          write.entityType === "clients" &&
          financialEffect &&
          String(write.entityId) === String(financialEffect.customerId)
        )
          merged.financialVersion = financialVersionOf(base) + 1;
        if (write.entityType === "campaignProgress") {
          const campaignId = String(data.campaignId || write.before?.campaignId || ""),
            campaign = snapshots.get(`campaigns:${campaignId}`)?.data() || {},
            rule = campaign.rule || {},
            type = campaign.type || campaign.tipo;
          if (["buy_get", "nth_product"].includes(type)) {
            const threshold = Math.max(1, Number(type === "nth_product" ? rule.requiredPurchases : rule.requiredQuantity) || 1),
              cycles = Math.floor(Math.max(0, Number(merged.confirmedProgress || 0)) / threshold),
              entitled = rule.multipleCycles === false ? Math.min(1, cycles) : cycles;
            merged.availableRewards = Math.max(0, entitled - Math.max(0, Number(merged.redeemedRewards || 0)));
            merged.cycleRemainder = Math.max(0, Number(merged.confirmedProgress || 0)) % threshold;
          }
        }
        data = merged;
      }
      const creating = write.operation === "create",
        payload = cloudPayload(write.entityType, write.entityId, data, creating),
        canWriteCosts = window.TeamAccess?.has?.("cost.view") === true;
      if (write.entityType === "products") {
        const hasCost = Object.prototype.hasOwnProperty.call(data || {}, "custo") ||
          Object.prototype.hasOwnProperty.call(data || {}, "cost");
        if (hasCost && canWriteCosts) {
          const cost = Number(data.custo ?? data.cost ?? 0);
          transaction.set(doc(db, "businesses", businessId, "productFinancials", String(write.entityId)),
            sanitizeForFirestore({
              id: String(write.entityId), productId: String(write.entityId), businessId,
              custo: Number.isFinite(cost) ? cost : 0,
              ...(data.serviceConfig&&data.serviceCostConfig?{serviceCostConfigs:{[data.serviceConfig.id]:{...data.serviceCostConfig,pricingModel:data.serviceConfig.pricingModel,priceRate:Number(data.preco||0)}}}:{}), ownerId: currentUser.uid,
              updatedByUid: currentUser.uid, updatedAt: serverTimestamp(), schemaVersion: 1,
            }), { merge: true });
        }
        if(Object.prototype.hasOwnProperty.call(data||{},"serviceCostConfig"))payload.serviceCostConfig = deleteField();
        payload.custo = deleteField();
        payload.cost = deleteField();
      }
      if (write.entityType === "productVariants") {
        const hasCost = Object.prototype.hasOwnProperty.call(data || {}, "cost") ||
          Object.prototype.hasOwnProperty.call(data || {}, "custo");
        if (hasCost && canWriteCosts) {
          const cost = Number(data.cost ?? data.custo ?? 0);
          transaction.set(doc(db, "businesses", businessId, "variantFinancials", String(write.entityId)),
            sanitizeForFirestore({
              id: String(write.entityId), variantId: String(write.entityId), businessId,
              cost: Number.isFinite(cost) ? cost : 0, ownerId: currentUser.uid,
              updatedByUid: currentUser.uid, updatedAt: serverTimestamp(), schemaVersion: 1,
            }), { merge: true });
        }
        payload.cost = deleteField();
        payload.custo = deleteField();
      }
      if (write.entityType === "sales") {
        const items = Array.isArray(data?.itens) ? data.itens : null,
          itemCosts = (items || []).map((saleItem, index) => ({
            index,
            productId: saleItem.produtoId || saleItem.productId || null,
            variantId: saleItem.variantId || null,
            custoUnitario: Number(saleItem.custoUnitario ?? saleItem.costSnapshot ?? 0) || 0,
            ...(saleItem.serviceCostSnapshot?{serviceCostSnapshot:saleItem.serviceCostSnapshot}:{}),
          })),
          hasItemCosts = (items || []).some((saleItem) =>
            Object.prototype.hasOwnProperty.call(saleItem || {}, "custoUnitario") ||
            Object.prototype.hasOwnProperty.call(saleItem || {}, "costSnapshot") ||
            Object.prototype.hasOwnProperty.call(saleItem || {}, "custo") ||
            Object.prototype.hasOwnProperty.call(saleItem || {}, "cost")),
          hasFinancialData = hasItemCosts ||
            Object.prototype.hasOwnProperty.call(data || {}, "custoTotal") ||
            Object.prototype.hasOwnProperty.call(data || {}, "lucro");
        if (hasFinancialData && canWriteCosts) {
          transaction.set(doc(db, "businesses", businessId, "saleFinancials", String(write.entityId)),
            sanitizeForFirestore({
              id: String(write.entityId), saleId: String(write.entityId), businessId,
              custoTotal: Number(data.custoTotal ?? 0) || 0,
              lucro: Number(data.lucro ?? 0) || 0,
              itemCosts, ownerId: currentUser.uid, updatedByUid: currentUser.uid,
              updatedAt: serverTimestamp(), schemaVersion: 1,
            }), { merge: true });
        }
        if (items) payload.itens = items.map((saleItem) => {
          const operationalItem = { ...saleItem };
          for (const field of ["custoUnitario", "costSnapshot", "custo", "cost", "custoTotal", "lucro", "serviceCostSnapshot"])
            delete operationalItem[field];
          return operationalItem;
        });
        payload.custoTotal = deleteField();
        payload.lucro = deleteField();
      }
      if (write.entityType === "stockMovements") {
        // V170 pending online-sale queues lack spaceId. Recover only from the
        // authenticated server claim already validated above, never today's UI selection.
        if (creating && onlineClaim && data.vendaId === onlineClaim.saleId) {
          if (payload.spaceId && payload.spaceId !== onlineClaim.spaceId ||
              !onlineClaim.items.some(i => i.productId === data.produtoId &&
                (i.variantId || null) === (data.variantId || null)))
            throw Object.assign(Error('A movimentação não corresponde ao espaço e aos itens do pedido.'), {code:'online-stock-scope-mismatch'});
          payload.spaceId = onlineClaim.spaceId;
        }
        const hasCost = Object.prototype.hasOwnProperty.call(data || {}, "custoUnitario") ||
          Object.prototype.hasOwnProperty.call(data || {}, "costUnit");
        if (hasCost && canWriteCosts) {
          const cost = Number(data.custoUnitario ?? data.costUnit ?? 0);
          transaction.set(doc(db, "businesses", businessId, "stockMovementFinancials", String(write.entityId)),
            sanitizeForFirestore({
              id: String(write.entityId), stockMovementId: String(write.entityId), businessId,
              custoUnitario: Number.isFinite(cost) ? cost : 0, ownerId: currentUser.uid,
              updatedByUid: currentUser.uid, updatedAt: serverTimestamp(), schemaVersion: 1,
            }), { merge: true });
        }
        payload.custoUnitario = deleteField();
        payload.costUnit = deleteField();
      }
      transaction.set(reference, payload, { merge: true });
    }
    if (financialEffectReference && !financialEffectSnapshot?.exists()) {
      currentPath = `businesses/${businessId}/balanceEvents/${financialEffect.id}`;
      transaction.set(
        financialEffectReference,
        sanitizeForFirestore({
          ...financialEffect,
          ...(financialEffect.type === "credit_sale_reversal" ? {
            reversesEventId: balanceEffectId("credit_sale", financialEffect.saleId),
            balanceBefore: roundedMoney(snapshots.get(`clients:${financialEffect.customerId}`).data().saldo),
            balanceAfter: roundedMoney(Number(snapshots.get(`clients:${financialEffect.customerId}`).data().saldo) + financialEffect.balanceDelta),
            financialVersionBefore: financialVersionOf(snapshots.get(`clients:${financialEffect.customerId}`).data()),
            financialVersionAfter: financialVersionOf(snapshots.get(`clients:${financialEffect.customerId}`).data()) + 1,
          } : {}),
          ownerId: currentUser.uid,
          sourceDeviceId: item.deviceId || deviceId(),
          status: "applied",
          appliedAt: serverTimestamp(),
          createdAt: financialEffect.sourceCreatedAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: 3,
        }),
      );
      transaction.set(
        doc(
          db,
          "businesses",
          businessId,
          financialEffect.sourceCollection,
          financialEffect.sourceDocumentId,
        ),
        {
          ...(financialEffect.type === "credit_sale_reversal"
            ? {financialReversedAt:serverTimestamp(), financialReversalEventId:financialEffect.id,
                cancelOperationId:operationId, cancelledAt:serverTimestamp(), cancelledByUid:currentUser.uid}
            : {financialAppliedAt:serverTimestamp(),financialOperationId:financialEffect.id,
                applicationStatus:"applied",
                // The application state is not the business/payment status of a sale.
                ...(financialEffect.sourceCollection !== "sales" ? {status:"applied"} : {})}),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      if (confirmedConflictReference)
        transaction.set(
          confirmedConflictReference,
          {
            status: "confirmed",
            applicationStatus: "superseded_by_confirmation",
            resolvedAt: serverTimestamp(),
            resolutionOperationId: operationId,
            confirmedPaymentId: financialEffect.sourceDocumentId,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
    }
    currentPath = `businesses/${businessId}/processedOperations/${operationId}`;
    transaction.set(
      marker,
      sanitizeForFirestore({
        id: operationId,
        idempotencyKey: operationId,
        businessId,
        ownerId: currentUser.uid,
        status: "processed",
        eventKind,
        processedAt: serverTimestamp(),
        createdAtLocal: item.createdAtLocal || item.createdAt || null,
        schemaVersion: 3,
      }),
    );
    transactionStage = "transaction_commit";
  });
  } catch (error) {
    // Retired-session callbacks are not Firestore failures and must not attach
    // a diagnostic from the previous principal to the replacement session.
    if (error.code === "sync-session-retired") throw error;
    if (!error.syncDetail) {
      const targets = [...new Set(writes.map(write =>
        `businesses/${businessId}/${write.entityType}/${write.entityId}`))];
      const committing = transactionStage === "transaction_commit";
      const settingsOnly = writes.length > 0 && writes.every(write => write.entityType === "settings");
      error.syncDetail = {
        stage: committing && settingsOnly ? "shared_settings_commit" : transactionStage,
        service:"Firestore",code:errorCode(error) || "unknown",
        collection:committing ? settingsOnly ? "settings" : "" : String(currentPath).split("/").at(-2) || "",
        path:committing ? targets.length === 1 ? targets[0] : "" : currentPath,
        pathAttribution:committing ? "payload_target_not_individual_rule_result" : "observed_operation",
        request:committing ? "atomic_commit" : transactionStage,
        transactionPaths:[...new Set(transactionPaths)],lastObservedPath:currentPath,
        message:String(error.message || "Falha na transação Firestore.").slice(0,600),
      };
    }
    throw error;
  }
  return transactionOutcome;
}
async function verifySaleQueueCommit(item) {
  const saleWrite = (item.payload?.writes || []).find((write) =>
    write.entityType === "sales" && write.operation === "create");
  if (!saleWrite) return;
  const saleId = String(saleWrite.entityId),
    operationId = String(saleWrite.data?.operationId || item.operationId || ""),
    businessId = activeBusinessId(),
    snapshot = await readOperationalDocument('sales',saleId,{operationId}),
    remote = snapshot.exists() ? snapshot.data() : null;
  if (!remote || String(remote.operationId || "") !== operationId)
    throw Object.assign(new Error("A venda não foi confirmada na nuvem. A fila foi preservada para revisão."),
      { code: "sale-remote-ack-missing", saleId, operationId });
  const credit = saleWrite.data?.status === "fiado" || saleWrite.data?.formaPagamento === "fiado";
  if (!credit) return;
  if (window.FirebaseCallable) {
    const acknowledged = window.VeconiPerformance?.begin("sale.server.receipt");
    const result=await window.FirebaseCallable('getOperationalSyncReceipt',{
      businessId,workspaceGeneration:item.workspaceGeneration??DB.getWorkspaceGeneration?.()??0,
      operationId,saleId,spaceId:remote.spaceId,
    });
    acknowledged?.();
    if(result.data?.confirmed!==true)throw Object.assign(Error('Confirmação financeira pendente; operação preservada.'),{code:'sale-financial-ack-missing'});
    return snapshot;
  }
  const effect = await getDocFromServer(doc(db, "businesses", businessId,
    "balanceEvents", balanceEffectId("credit_sale", saleId)));
  const clientId = String(saleWrite.data?.clienteId || saleWrite.data?.customerId || ""),
    amount = roundedMoney(saleWrite.data?.valorFinal ?? saleWrite.data?.valorTotal),
    remoteEffect = effect.exists() ? effect.data() : null;
  if (!remote.financialAppliedAt || !effect.exists() ||
    String(remoteEffect?.operationId || "") !== operationId ||
    String(remoteEffect?.sourceDocumentId || "") !== saleId ||
    String(remoteEffect?.customerId || remoteEffect?.clientId || "") !== clientId ||
    !sameFinancialMoney(remoteEffect?.balanceDelta, -amount))
    throw Object.assign(new Error("A venda fiado está sem confirmação financeira. A fila foi preservada."),
      { code: "sale-financial-ack-missing", saleId, operationId });
}
function rollbackPaymentConflict(item, conflict, options = {}) {
  if (!originalAlter || !conflict?.paymentId) return;
  const paymentStatus = options.status || "conflict",
    applicationStatus = options.applicationStatus || "not_applied";
  applyingCloud = true;
  try {
    originalAlter((data) => {
      for (const write of [...(item.payload?.writes || [])].reverse()) {
        const source = SOURCES[write.entityType];
        if (!source || write.entityType === "settings") continue;
        const list = Array.isArray(data[source.key]) ? data[source.key] : [],
          index = list.findIndex(
            (entry) => String(entry.id) === String(write.entityId),
          );
        if (
          write.entityType === "payments" &&
          write.operation === "create"
        )
          continue;
        if (write.operation === "create") {
          if (index >= 0) list.splice(index, 1);
          continue;
        }
        if (write.before) {
          if (index >= 0) list[index] = structuredClone(write.before);
          else list.push(structuredClone(write.before));
        }
      }
      const client = (data.clientes || []).find(
        (entry) => String(entry.id) === String(conflict.clientId),
      );
      if (client) {
        client.saldo = roundedMoney(conflict.actualBalance);
        client.financialVersion = Math.max(
          0,
          Number(conflict.actualFinancialVersion || 0),
        );
      }
      const payment = (data.pagamentos || []).find(
        (entry) => String(entry.id) === String(conflict.paymentId),
      );
      if (payment)
        Object.assign(payment, {
          status: paymentStatus,
          applicationStatus,
          conflictReason: conflict.reason,
          conflictDetectedAt: now(),
          conflictActualBalance: roundedMoney(conflict.actualBalance),
          conflictActualFinancialVersion: Number(
            conflict.actualFinancialVersion || 0,
          ),
          allocations: [],
          campaignConfirmations: [],
          allocatedAmount: 0,
          legacyAmount: 0,
        });
      const movement = (data.movimentacoes || []).find(
        (entry) => String(entry.id) === String(conflict.paymentId),
      );
      if (movement)
        Object.assign(movement, {
          status: paymentStatus,
          applicationStatus,
          conflictReason: conflict.reason,
          conflictActualBalance: roundedMoney(conflict.actualBalance),
          conflictActualFinancialVersion: Number(
            conflict.actualFinancialVersion || 0,
          ),
          allocations: [],
          campaignConfirmations: [],
          allocatedAmount: 0,
          legacyAmount: 0,
        });
    });
  } finally {
    applyingCloud = false;
  }
}
function applyAdjustedPaymentProjection(outcome) {
  if (!originalAlter || !outcome?.paymentId) return;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      const client = (data.clientes || []).find(
          (entry) => String(entry.id) === String(outcome.clientId),
        ),
        payment = (data.pagamentos || []).find(
          (entry) => String(entry.id) === String(outcome.paymentId),
        ),
        movement = (data.movimentacoes || []).find(
          (entry) => String(entry.id) === String(outcome.paymentId),
        ),
        patch = {
          valor: roundedMoney(outcome.effectiveAmount),
          effectiveAmount: roundedMoney(outcome.effectiveAmount),
          saldoNovo: roundedMoney(outcome.resultingBalance),
          concurrencyDecision: "apply_adjusted",
          concurrencyReason: outcome.reason,
          status: "applied",
          applicationStatus: "applied",
        };
      if (client) client.saldo = roundedMoney(outcome.resultingBalance);
      if (payment) Object.assign(payment, patch);
      if (movement) Object.assign(movement, patch);
    });
  } finally {
    applyingCloud = false;
  }
}
function resolveLocalPaymentAdjustment(
  paymentId,
  status = "cancelled",
  resolutionOperationId = null,
) {
  if (!originalAlter || !paymentId) return null;
  let resolved = null;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      const resolvedAt = now(),
        patch = {
          status,
          applicationStatus:
            status === "superseded"
              ? "superseded_by_adjusted_payment"
              : "not_applied",
          resolvedAt,
          resolutionOperationId,
        };
      for (const key of ["pagamentos", "movimentacoes"]) {
        const entry = (data[key] || []).find(
          (item) => String(item.id) === String(paymentId),
        );
        if (entry) {
          Object.assign(entry, patch);
          if (key === "pagamentos") resolved = entry;
        }
      }
    });
  } finally {
    applyingCloud = false;
  }
  return resolved;
}
async function processSyncQueue(options = {}) {
  if (processingPromise) return processingPromise;
  if (queueCounts().corrupt)
    throw Error("A fila local está corrompida. Exporte o diagnóstico antes de sincronizar.");
  if (readOnlyMode)
    return {
      sent: 0,
      pending: readQueue().length,
      errors: queueCounts().errors,
      paused: true,
      reason: "subscription_read_only",
      collections: [],
    };
  const force = Boolean(options.force);
  const manualRetry = options.manualRetry === true;
  const generation=syncSessionGeneration,uid=currentUser?.uid,businessId=state.userProfile?.businessId;
  const current=()=>generation===syncSessionGeneration&&uid===currentUser?.uid&&uid===auth.currentUser?.uid&&businessId===state.userProfile?.businessId;
  const assertSession=()=>{if(!current())throw Object.assign(Error('A sessão da fila foi substituída. Nenhuma confirmação foi aplicada na nova conta.'),{code:'sync-session-retired'});};
  // Writes queued after this pass reads the queue are sent by a follow-up pass.
  const writeMark = () => typeof queueWriteSequence === "number" ? queueWriteSequence : 0;
  let passSequence = writeMark();
  processingPromise = (async () => {
    await DB.flush?.();
    if (!currentUser)
      return { sent: 0, pending: readQueue().length, errors: 0 };
    assertSession();
    if (!navigator.onLine) {
      updateQueueState();
      return {
        sent: 0,
        pending: readQueue().length,
        errors: queueCounts().errors,
      };
    }
    if (cloudPaused && !force)
      return {
        sent: 0,
        pending: readQueue().length,
        errors: queueCounts().errors,
        paused: true,
      };
    await validateUser();
    assertSession();
    if(window.location || window.AdiFestaBuild)await verifyOperationalProtocol();
    assertSession();
    if(!force&&state.operationalProtocol?.queueRecoveryVersion===1&&readQueue().some(item=>item.status==='pending'&&
      item.lastErrorCode==='resource-exhausted'&&Date.parse(item.lastAttemptAt)+retryDelay(item.attempts||0,item.lastErrorCode)>Date.now()))
      return {sent:0,collections:[],quotaBackoff:true};
    await refreshRecoveryResolutions(current,{force:manualRetry && !options.saleWake});
    assertSession();
    let sent = 0,
      reviewHeld = 0,
      quotaBackoff = false,
      financialConflicts = 0,
      financialAdjustments = 0,
      index = 0,
      queue = (passSequence = writeMark(), readQueue()),
      changedCollections = new Set();
    for (const queued of [...queue]) {
      assertSession();
      // Access ended during this pass: keep the rest queued instead of collecting refusals.
      if (readOnlyMode) break;
      const target = options.saleWake;
      if (target && (queued.queueId !== target.queueId || queued.operationId !== target.operationId ||
          queued.lastAttemptAt !== target.lastAttemptAt || JSON.stringify(queued.payload) !== target.payload ||
          !eligibleSaleWake(queued, queue, manualRetry) || !renewableExhaustedOperation(queued,{manualRetry}) ||
          (manualRetry && (target.scope !== captureCloudReadScope() || !assistedSale(queued) || cloudPaused)))) continue;
      if (renewableExhaustedOperation(queued, {manualRetry})) {
        const live = readQueue(), at = live.findIndex(item => item.queueId === queued.queueId);
        if (at >= 0 && live[at].operationId === queued.operationId && JSON.stringify(live[at].payload) === JSON.stringify(queued.payload)) {
          live[at] = {...live[at], status: 'pending', syncConfirmationPending: true,
            exhaustedRenewals: Number(live[at].exhaustedRenewals || 0) + 1, exhaustedRenewedAt: now(),
            renewalAttemptsFloor: Math.max(6, Number(live[at].attempts || 0))};
          saveQueue(live);
          Object.assign(queued, live[at]);
        }
      }
      // Keep the rejected financial packet byte-for-byte intact, even on manual Sync.
      // Independent clients can proceed; dependent financial projections must wait.
      if (paymentQueueRequiresReview(queued) || paymentQueueDependsOnReview(queued, readQueue())) {
        reviewHeld++;
        continue;
      }
      const classification=classifyQueueOperation(queued);
      if (classification.replayBlocked) {
        if(classification.reviewReason==='product_stock_dependency'){
          try{await recognizeSaleHeldByStock(queued);}catch{/* Keep the original held on partial or failed proof. */}
          assertSession();
          if(readRecoveryResolution(queued)?.channel==='queued_sale_receipt')continue;
        }
        if(['quarantined','manual_review'].includes(classification.category))preserveQueueQuarantine(queued);
        if(classification.reviewReason==='settings_permission_required')retireSettingsPermissionFailure(queued);
        reviewHeld++;
        continue;
      }
      // A preparação nunca pode chegar ao Firestore antes da venda local.
      if (queued.status === "local_preparing") continue;
      if (
        queued.businessId !== activeBusinessId() ||
        queued.userId !== currentUser.uid
      ) {
        const blocked = readQueue(),
          blockedIndex = blocked.findIndex(
            (item) => item.queueId === queued.queueId,
          );
        if (blockedIndex >= 0) {
          blocked[blockedIndex] = {
            ...blocked[blockedIndex],
            status: "error",
            lastErrorCode: "queue-owner-mismatch",
            lastErrorMessage:
              "Empresa ou usuário da operação não corresponde à sessão atual.",
          };
          saveQueue(blocked);
        }
        continue;
      }
      // Do not edit, retry, reclassify or remove the original failed packet.
      // force/manual sync cannot override this hold; new sales can still sync.
      if (saleQueueRequiresReview(queued)) { reviewHeld++; continue; }
      const preflight = queuePreflight(queued);
      if (!preflight.ok) {
        const blocked = readQueue(),
          blockedIndex = blocked.findIndex(
            (item) => item.queueId === queued.queueId,
          );
        if (blockedIndex >= 0) {
          blocked[blockedIndex] = {
            ...blocked[blockedIndex],
            status: "error",
            lastAttemptAt: now(),
            lastErrorCode: preflight.code,
            lastErrorMessage: preflight.message,
            lastErrorReason: undefined, lastErrorCategory: undefined, lastErrorReasonSource: undefined,
            ...globalThis.VeconiSyncRejection?.queueFields?.({code: preflight.code, message: preflight.message}),
          };
          saveQueue(blocked);
        }
        continue;
      }
      if(state.operationalProtocol?.queueRecoveryVersion===1&&untypedUnknownFailure(queued)&&
        !classifyQueueOperation(queued).replayBlocked&&!queueManualReviewReason(queued)){
        const reopened=readQueue(),at=reopened.findIndex(item=>item.queueId===queued.queueId);
        if(at>=0&&JSON.stringify(reopened[at].payload)===JSON.stringify(queued.payload)){
          reopened[at]={...reopened[at],status:'pending',syncConfirmationPending:true,unknownOutcomeRequalifiedAt:now()};
          saveQueue(reopened);
          Object.assign(queued,reopened[at]);
        }
      }
      const checkingPreviousAttempt=needsQueuedReceipt(queued);
      if(checkingPreviousAttempt&&state.operationalProtocol?.queueRecoveryVersion!==1)continue;
      if (!canAttempt(queued, force || Boolean(target && manualRetry), manualRetry)) continue;
      const live = readQueue(),
        position = live.findIndex((item) => item.queueId === queued.queueId);
      // Resolve earlier uncertain commits first so an offline retry cannot supersede a newer favorite.
      if (position < 0 || favoriteWriteHasPredecessor(live[position],live)||hasUnconfirmedPredecessor(live[position],live)) continue;
      const beforeAttempt = live[position];
      const monitor = window.VeconiPerformance;
      const measuredSale = monitor?.active() && beforeAttempt.payload?.writes?.some(write =>
        write.entityType === "sales" && write.operation === "create" &&
        (write.data?.status === "fiado" || write.data?.formaPagamento === "fiado"));
      if (measuredSale) monitor.record("sale.queue.age", Date.now() - Date.parse(beforeAttempt.createdAtLocal));
      const dispatchReady = measuredSale ? monitor.begin("sale.queue.persist") : null;
      live[position] = {
        ...beforeAttempt,
        ...(stockShortfallAutoRetry(beforeAttempt) ? {stockShortfallRetriedAt: now()} : {}),
        status: "syncing",
        lastAttemptAt: now(),
      };
      saveQueue(live);
      await DB.flush?.();
      dispatchReady?.();
      assertSession();
      if (typeof operationStateHint === "function") operationStateHint(queued.operationId);
      if (!(target && manualRetry)) emit({
        status: "syncing",
        message: `Sincronizando ${index + 1} de ${queue.length}…`,
        progress: Math.round(((index + 1) / Math.max(1, queue.length)) * 100),
      });
      const paymentConfirmation = window.VeconiPerformance?.active() &&
        live[position].payload?.writes?.some(write => write.entityType === "payments" && write.operation === "create")
        ? window.VeconiPerformance.begin("payment.remote") : null;
      try {
        const committed = measuredSale ? monitor.begin("sale.queue.commit") : null;
        const outcome = await commitQueueItem(live[position],{checkingPreviousAttempt});
        committed?.();
        assertSession();
        const verified = measuredSale ? monitor.begin("sale.queue.verify") : null;
        const verifiedSale = await verifySaleQueueCommit(live[position]);
        verified?.();
        assertSession();
        if(checkingPreviousAttempt){
          const latest=readQueue().find(row=>row.queueId===queued.queueId);
          if(latest?.status!=='syncing'||latest.lastAttemptAt!==live[position].lastAttemptAt||latest.operationId!==queued.operationId||
            JSON.stringify(latest.payload)!==JSON.stringify(queued.payload))
            throw Object.assign(Error('A operação original mudou durante a confirmação.'),{code:'sync-session-retired'});
        }
        markLocalSaleConfirmed(live[position]);
        if (!["financial_conflict", "financial_payment_adjustment_required",
          "financial_payment_applied_adjusted"].includes(outcome?.status)) {
          markLocalPaymentConfirmed(live[position]);
          paymentConfirmation?.();
        }
        const after = readQueue().filter(
          (item) => item.queueId !== queued.queueId,
        );
        saveQueue(after);
        if (target && manualRetry && checkingPreviousAttempt && !String(outcome?.status || '').startsWith('financial_'))
          target.verified = true;
        // One checkout, one pass. Never retain a snapshot globally or across retries.
        if (verifiedSale && options.creditProof && queue.length === 1 && !after.length &&
            !checkingPreviousAttempt && outcome?.freshOperationId === queued.operationId && !financialConflicts && !financialAdjustments &&
            queued.operationId === options.creditProof.operationId && queued.businessId === businessId &&
            queued.workspaceGeneration === DB.getWorkspaceGeneration?.() && queued.userId === uid)
          options.creditProof.snapshot = verifiedSale;
        if (typeof operationStateHint === "function") operationStateHint(queued.operationId);
        if(state.syncFailure?.operationId===queued.operationId&&state.syncFailure.businessId===queued.businessId&&
          state.syncFailure.actorUid===queued.userId&&needsQueuedReceipt(beforeAttempt)&&
          ['server_operational_commit','Queue operation'].includes(state.syncFailure.stage)&&
          String(state.syncFailure.code||'').replace(/^functions\//,'')===beforeAttempt.lastErrorCode)
          state.syncFailure=null;
        if (outcome?.status === "financial_conflict") {
          rollbackPaymentConflict(live[position], outcome);
          financialConflicts++;
          changedCollections.add("payments");
          dispatchEvent(
            new CustomEvent("financial-payment-conflict", {
              detail: { ...outcome },
            }),
          );
          emit({
            status: "error",
            message:
              "Um pagamento precisa de confirmação porque o saldo mudou em outro dispositivo.",
          });
          break;
        }
        if (outcome?.status === "financial_payment_adjustment_required") {
          rollbackPaymentConflict(live[position], outcome, {
            status: "adjustment_required",
            applicationStatus: "not_applied",
          });
          financialAdjustments++;
          changedCollections.add("payments");
          dispatchEvent(
            new CustomEvent("financial-payment-adjustment-required", {
              detail: { ...outcome },
            }),
          );
          emit({
            status: "idle",
            message:
              "O saldo mudou. Confirme o valor atualizado para concluir a quitação.",
          });
          break;
        }
        if (outcome?.status === "financial_payment_applied_adjusted") {
          applyAdjustedPaymentProjection(outcome);
          financialAdjustments++;
          dispatchEvent(
            new CustomEvent("financial-payment-adjusted", {
              detail: { ...outcome },
            }),
          );
        }
        for (const write of live[position].payload?.writes || [])
          if (CLOUD_NAMES.includes(write.entityType))
            changedCollections.add(write.entityType);
        sent++;
      } catch (error) {
        if (!current() || error.code === 'sync-session-retired') throw error;
        const failed = readQueue(),
          failedIndex = failed.findIndex(
            (item) => item.queueId === queued.queueId,
          );
        let retryScheduled=false;
        const unknownOutcome=unknownSyncOutcome(error),serverUnreachable=unknownOutcome&&error.syncReceiptUnreachable===true;
        if (failedIndex >= 0) {
          // A receipt check that could not reach the server dispatched nothing: it waits
          // without consuming the dispatch budget.
          const attempts = Number(failed[failedIndex].attempts || 0) + (serverUnreachable ? 0 : 1),
            temporary = unknownOutcome,
            retryable = temporary && (state.operationalProtocol?.queueRecoveryVersion===1?attempts<=retryBudget(failed[failedIndex]):attempts<6);
          const saleRetry = errorCode(error) === 'sync-retry-exhausted' &&
            beforeAttempt.payload?.eventKind === 'sale' && !beforeAttempt.exhaustedRenewals &&
            !beforeAttempt.payload.writes.some(w => w.entityType === 'payments') &&
            beforeAttempt.payload.writes.some(w => w.entityType === 'sales' && w.operation === 'create' &&
              w.data?.operationId === beforeAttempt.operationId) &&
            ['unavailable','network-request-failed','deadline-exceeded','aborted'].includes(beforeAttempt.lastErrorCode);
          failed[failedIndex] = {
            ...failed[failedIndex],
            ...(saleRetry ? {saleRetryCause:beforeAttempt.lastErrorCode} : {}),
            attempts,
            retryCount: attempts,
            status: retryable ? "pending" : "error",
            ...(checkingPreviousAttempt||retryable?{syncConfirmationPending:true}:{}),
            connectionWaits: serverUnreachable ? Number(failed[failedIndex].connectionWaits || 0) + 1 : 0,
            lastErrorOutcome: unknownOutcome ? "unknown" : "rejected",
            ...(favoriteRejectedOnFirstAttempt(beforeAttempt,error) ? {favoriteRejectedWithoutEffect:true} : {}),
            lastAttemptAt: now(),
            lastErrorCode: errorCode(error) || "unknown",
            lastErrorMessage: saleRetry
              ? 'Venda salva neste aparelho. Mantenha a VECONI aberta e conectada para nova conferência automática após 15 minutos. Não registre a venda novamente.'
              : beforeAttempt.saleRetryCause && errorCode(error)==='sync-retry-exhausted'
                ? 'Venda ainda sem confirmação. Confira o recibo na nuvem e use Sincronizar após restabelecer a conexão. Não registre outra venda.'
                : String(error?.message || friendlyError(error)).slice(0,800),
            lastErrorReason: undefined, lastErrorCategory: undefined, lastErrorReasonSource: undefined,
            ...globalThis.VeconiSyncRejection?.queueFields?.({code: errorCode(error), message: error?.message, details: error?.details}),
            lastErrorPath: error.syncDetail?.path ?? (currentPath || null),
            lastErrorStage: error.syncDetail?.stage || null,
            lastErrorRequest: error.syncDetail?.request || null,
            lastErrorPaths: error.syncDetail?.transactionPaths || [],
          };
          saveQueue(failed);
          // A send that left the automatic retries tells an open receipt screen (hint only).
          if (!retryable && typeof operationStateHint === "function") operationStateHint(queued.operationId);
          retryScheduled=retryable&&state.operationalProtocol?.queueRecoveryVersion===1;
          try { restoreRejectedProductFavorites(failed[failedIndex],failed); }
          catch (restoreError) { console.warn("[Favoritos] Estado anterior indisponível.", {code:errorCode(restoreError)}); }
        }
        if(retryScheduled){
          traceSync('queue_retry_waiting',{code:errorCode(error),serverUnreachable});
          emit({status:'waiting',message:serverUnreachable
            ?'Sem resposta do servidor. As operações estão salvas neste aparelho e serão conferidas automaticamente.'
            :'A confirmação está pendente. A VECONI vai conferir o servidor automaticamente.'});
        }else reportError(error,"Queue operation",{queueId:queued.queueId,operationId:queued.operationId});
        if (errorCode(error) === "resource-exhausted") {
          quotaBackoff=retryScheduled;
          if(!quotaBackoff)cloudPaused=true;
        }
        if (
          serverUnreachable ||
          [
            "unauthenticated",
            "resource-exhausted",
            "failed-precondition",
          ].includes(errorCode(error))
        )
          break;
      }
      index++;
    }
    await DB.flush?.();
    assertSession();
    const counts = queueCounts();
    return {
      sent,
      reviewHeld,
      quotaBackoff,
      financialConflicts,
      financialAdjustments,
      pending: counts.pending,
      manualReview: counts.manualReview,
      quarantined: counts.quarantined,
      archived: counts.archived,
      errors: counts.errors,
      errorBreakdown: queueErrorBreakdown(),
      paused: cloudPaused,
      reason: cloudPaused ? lastErrorCode || "cloud_paused" : "",
      collections: [...changedCollections],
    };
  })();
  const task=processingPromise;
  try {
    return await task;
  } finally {
    if(processingPromise===task){processingPromise=null;scheduleQueueRetry();if(writeMark()!==passSequence)scheduleImmediate(0);}
  }
}
function assistedSale(item) {
  if (!currentUser?.uid || currentUser.uid !== auth.currentUser?.uid || item.userId !== currentUser.uid ||
      item.businessId !== activeBusinessId() || (item.workspaceGeneration ?? 0) !== DB.getWorkspaceGeneration?.() ||
      item.status !== 'error' || item.payload?.eventKind !== 'sale' || !Array.isArray(item.payload.writes) ||
      !window.TeamAccess?.has?.('sales.create')) return null;
  const sales = item.payload.writes.filter(w => w?.entityType === 'sales');
  const sale = sales[0]?.data;
  if (sales.length !== 1 || sales[0].operation !== 'create' || !item.operationId || sale?.operationId !== item.operationId ||
      !sale.spaceId || !window.BusinessContext?.canAccessSpace?.(sale.spaceId) ||
      sale.spaceId !== window.SpaceContext?.salesId?.()) return null;
  const c = classifyQueueOperation(item);
  if (!['error','manual_review'].includes(c.category) || c.reviewReason === 'service_configuration_missing') return null;
  return sale;
}

// The view receives a scoped action, never the queued writes or a caller-supplied replacement.
function saleAssistance(countOnly = false) {
  const queue = readQueue(), scope = captureCloudReadScope(), rows = [];
  for (const item of queue) {
    const sale = assistedSale(item);
    if (!sale) continue;
    if (countOnly) { rows.push(true); continue; }
    const code = item.lastErrorCode;
    const scheduled = code === 'sync-retry-exhausted' && eligibleSaleWake(item,queue);
    const retry = !scheduled && eligibleSaleWake(item,queue,true) && !readOnlyMode && !cloudPaused;
    const stock = item.lastErrorReason === 'stock_insufficient' || /estoque insuficiente|estoque indisponível|sem estoque|saldo de estoque insuficiente/i.test(item.lastErrorMessage || '') ||
      classifyQueueOperation(item).reviewReason === 'product_stock_dependency';
    const reason = readOnlyMode ? 'access' : code === 'unauthenticated' ? 'login' :
      code === 'permission-denied' ? 'permission' : stock ? 'stock' : scheduled ? 'scheduled' :
      retry ? 'retry' : 'review';
    const original = retry ? JSON.stringify(item.payload) : null;
    rows.push({reason, date:sale.data || item.createdAtLocal || item.createdAt,
      total: Number.isFinite(sale.valorFinal ?? sale.valorTotal) ? (sale.valorFinal ?? sale.valorTotal) : null, payment:sale.formaPagamento,
      retry: !retry ? null : async () => {
        if (!navigator.onLine) return 'offline';
        if (processingPromise || automaticSyncPromise || manualSyncPromise) return 'busy';
        if (scope !== captureCloudReadScope() || cloudPaused || readOnlyMode || !assistedSale(item) ||
            typeof window.FirebaseCallable !== 'function') return 'review';
        const saleWake = {scope, queueId:item.queueId, operationId:item.operationId,
          lastAttemptAt:item.lastAttemptAt, payload:original};
        let push;
        try { push = await processSyncQueue({saleWake,manualRetry:true}); }
        finally { if (scope === captureCloudReadScope()) updateQueueState(); }
        if (scope === captureCloudReadScope() && saleWake.verified && push.sent)
          await safePublishSyncSignal(push.collections, push.errors ? 'error' : 'ok');
        if (scope !== captureCloudReadScope()) return 'review';
        return saleWake.verified && !readQueueStrict({readOnly:true}).some(q=>q.operationId===item.operationId)
          ? 'confirmed' : 'review';
      }});
  }
  return rows;
}
// Never infer transient failure from an old error or renew an unmarked packet.
function eligibleSaleWake(item, queue, manual = false) {
  if (item.status !== 'error' || !item.saleRetryCause || (!manual && item.exhaustedRenewals) ||
      typeof window.FirebaseCallable !== 'function' ||
      !['unavailable','network-request-failed','deadline-exceeded','aborted'].includes(item.saleRetryCause) ||
      item.payload?.eventKind !== 'sale' || !item.operationId || !item.queueId ||
      item.businessId !== activeBusinessId() || item.userId !== currentUser?.uid ||
      (item.workspaceGeneration ?? 0) !== (DB.getWorkspaceGeneration?.() ?? 0) ||
      !renewableExhaustedOperation(item,{manualRetry:true})) return false;
  const sales = item.payload.writes.filter(w => w.entityType === 'sales');
  return sales.length === 1 && sales[0].operation === 'create' && sales[0].data?.operationId === item.operationId &&
    !saleQueueRequiresReview(item) && !paymentQueueDependsOnReview(item,queue) &&
    !hasUnconfirmedPredecessor(item,queue) && queuePreflight(item).ok;
}
function scheduleQueueRetry(){
  if(state.operationalProtocol?.queueRecoveryVersion!==1)return;
  clearTimeout(queueRetryTimer);
  queueRetryTimer=null;
  if(!currentUser||cloudPaused||readOnlyMode||!navigator.onLine)return;
  const queue=readQueue(),present=new Set(queue.map(item=>item.queueId));
  for(const id of queueRetryWakes.keys())if(!present.has(id))queueRetryWakes.delete(id);
  const next=queue.filter(item=>(eligibleSaleWake(item,queue) ||
    item.status==='pending'&&needsQueuedReceipt(item)&&item.syncProtocolVersion===1&&
    item.businessId===activeBusinessId()&&item.userId===currentUser.uid&&
    (item.workspaceGeneration??0)===(DB.getWorkspaceGeneration?.()??0)&&
    !classifyQueueOperation(item).replayBlocked&&!favoriteWriteHasPredecessor(item,queue)&&!hasUnconfirmedPredecessor(item,queue))&&
    queueRetryWakes.get(item.queueId)!==item.lastAttemptAt)
    .map(item=>({item,at:Date.parse(item.lastAttemptAt)+(item.status==='error'?EXHAUSTED_RENEWAL_MS:queueRetryDelay(item))}))
    .filter(entry=>Number.isFinite(entry.at)).sort((a,b)=>a.at-b.at)[0];
  if(!next)return;
  const scope=captureCloudReadScope(false);
  queueRetryTimer=setTimeout(async()=>{
    queueRetryTimer=null;
    const current=()=>scope===captureCloudReadScope(false)&&navigator.onLine&&!cloudPaused&&!readOnlyMode;
    if(!current())return;
    try{await (manualSyncPromise||automaticSyncPromise||processingPromise);}catch{/* The active pass reports its own failures. */}
    if(!current())return;
    const latest=readQueue(),live=latest.find(item=>item.queueId===next.item.queueId);
    if(next.item.status==='error'){
      if (!live || live.operationId!==next.item.operationId || live.lastAttemptAt!==next.item.lastAttemptAt ||
          !eligibleSaleWake(live,latest) || queueRetryWakes.get(live.queueId)===live.lastAttemptAt ||
          JSON.stringify(live.payload)!==JSON.stringify(next.item.payload)) return;
      if(Date.now()<next.at)return scheduleQueueRetry();
      queueRetryWakes.set(live.queueId,live.lastAttemptAt);
      return automaticSync({queueId:live.queueId,operationId:live.operationId,
        lastAttemptAt:live.lastAttemptAt,payload:JSON.stringify(live.payload)});
    }
    if(live?.status==='pending'&&live.lastAttemptAt===next.item.lastAttemptAt&&queueRetryWakes.get(live.queueId)!==live.lastAttemptAt){
      queueRetryWakes.set(live.queueId,live.lastAttemptAt);
      return automaticSync();
    }
  },Math.max(0,next.at-Date.now()));
}
function pendingIds(name, confirmedPaymentOperation = null) {
  const ids = new Set();
  for (const item of readQueue()){
    const resolution=readRecoveryResolution(item);
    if (item.operationId!==confirmedPaymentOperation && !readPaymentRecoveryReceipt(item) &&
        resolution?.channel!=='queued_sale_receipt' && resolution?.channel!=='rejected_stock_edit' && resolution?.channel!=='brand_recovery' && !(name==='clients'&&resolution) && !isHistoricalProjectionBatch(item) &&
        !(name === "settings" && queueQuarantineReason(item) === "settings_permission_required") &&
        !(name === "products" && favoriteWriteWasRejected(item)))
    for (const write of item.payload?.writes || [])
      if (write.entityType === name) ids.add(String(write.entityId));
  }
  return ids;
}
function markLocalCreditSaleConfirmed(item, confirmedAt = now()) {
  const write = (item.payload?.writes || []).find((entry) =>
    entry.entityType === "sales" && entry.operation === "create" &&
    (entry.data?.formaPagamento === "fiado" || entry.data?.status === "fiado"));
  if (!write || !originalAlter) return;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      const sale = (data.vendas || []).find((entry) => String(entry.id) === String(write.entityId));
      if (!sale) return;
      sale.syncConfirmedAt = confirmedAt;
      sale.financialAppliedAt = confirmedAt;
      sale.financialOperationId = `credit_sale:${write.entityId}`;
    });
  } finally {
    applyingCloud = false;
  }
}
function markLocalSaleConfirmed(item, confirmedAt = now()) {
  const writes = item.payload?.writes || [],
    credit = writes.some((entry) => entry.entityType === "sales" && entry.operation === "create" &&
      (entry.data?.formaPagamento === "fiado" || entry.data?.status === "fiado"));
  if (credit) return markLocalCreditSaleConfirmed(item, confirmedAt);
  const write = writes.find((entry) => entry.entityType === "sales" && entry.operation === "create");
  if (!write || !originalAlter) return;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      const sale = (data.vendas || []).find((entry) => String(entry.id) === String(write.entityId));
      if (sale) sale.syncConfirmedAt = confirmedAt;
    });
  } finally {
    applyingCloud = false;
  }
}
// V242.20: wake-up hint for screens waiting on one operation. The detail carries only the id;
// the screen re-reads local state and the server receipt.
function operationStateHint(operationId) {
  try { dispatchEvent(new CustomEvent("sync-operation-state", {detail: {operationId: String(operationId || "")}})); } catch { /* hint only */ }
}
// Delivery stage of a local receipt, read from this device's queue and records. It never proves the
// financial result: "server_accepted" means the commit answered; the receipt still needs the server read.
function receiptDeliveryState(operationId) {
  const id=String(operationId||"");
  if(!id||!currentUser?.uid)return {stage:"unknown"};
  let queue;
  try { queue=readQueueStrict({readOnly:true}); } catch { return {stage:"unknown"}; }
  const item=queue.find(row=>row&&String(row.operationId)===id&&row.businessId===activeBusinessId()&&row.userId===currentUser.uid);
  if(item){
    if(item.status==="syncing")return {stage:"sending",since:Date.parse(item.lastAttemptAt)||null};
    if(item.status==="pending"&&!classifyQueueOperation(item).replayBlocked)
      return {stage:navigator.onLine===false?"offline":item.lastAttemptAt?"retrying":"queued"};
    return {stage:"review"};
  }
  const payment=(DB.carregar().pagamentos||[]).find(p=>String(p.operationId||p.id)===id);
  if(!payment)return {stage:"unknown"};
  const status=String(payment.applicationStatus||payment.status||"");
  if(["conflict","error","cancelled","reversed","not_applied"].includes(status))return {stage:"review"};
  return status==="applied"?{stage:"server_accepted"}:{stage:"unknown"};
}
// V242.20: receipt the server returned with the commit of a payment (paymentConfirmationVersion 1).
// It is the server's own payment_confirmation read, done after the commit. Kept only in memory, for one
// use by the receipt screen of the same user, company and generation, for at most one minute.
const PAYMENT_CONFIRMATION_TTL_MS=60*1000,paymentConfirmations=new Map();
function keepPaymentConfirmation(item,reply){
  const at=Date.now(),receipt=reply?.paymentConfirmation;
  for(const [id,entry] of paymentConfirmations)if(at-entry.at>PAYMENT_CONFIRMATION_TTL_MS||entry.at>at)paymentConfirmations.delete(id);
  if(reply?.paymentConfirmationVersion!==1||receipt?.confirmed!==true||receipt.operationId!==item?.operationId||
    receipt.businessId!==item.businessId||receipt.workspaceGeneration!==(item.workspaceGeneration??0))return;
  paymentConfirmations.set(String(item.operationId),{key:JSON.stringify([currentUser?.uid||'',item.businessId,item.workspaceGeneration??0]),at,
    receipt:JSON.parse(JSON.stringify(receipt))});
}
function takePaymentConfirmation(operationId){
  const id=String(operationId||''),entry=paymentConfirmations.get(id),at=Date.now();
  paymentConfirmations.delete(id);
  if(!entry||at-entry.at>PAYMENT_CONFIRMATION_TTL_MS||entry.at>at)return null;
  if(entry.key!==JSON.stringify([currentUser?.uid||'',activeBusinessId(),DB.getWorkspaceGeneration?.()??0]))return null;
  return entry.receipt;
}
function markLocalPaymentConfirmed(item, confirmedAt = now()) {
  const write = (item.payload?.writes || []).find((entry) =>
    entry.entityType === "payments" && entry.operation === "create");
  if (!write || !originalAlter) return;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      for (const key of ["pagamentos", "movimentacoes"]) {
        const entry = (data[key] || []).find((value) => String(value.id) === String(write.entityId));
        if (entry) Object.assign(entry, { status: "applied", applicationStatus: "applied",
          syncConfirmedAt: confirmedAt });
      }
    });
  } finally {
    applyingCloud = false;
  }
}
function assertSaleTracked(sale) {
  const credit = sale?.status === "fiado" || sale?.formaPagamento === "fiado";
  if (!credit && Number(sale?.syncPipelineVersion || 0) < 2) return {status:'confirmed'};
  if (sale.financialAppliedAt || sale.syncConfirmedAt) return {status:'confirmed'};
  if (typeof resumePreparedSales === "function") resumePreparedSales(sale.operationId);
  const tracked = readQueueStrict().filter((item) =>
    item.businessId===activeBusinessId()&&item.userId===currentUser?.uid&&
    (item.workspaceGeneration??0)===(DB.getWorkspaceGeneration?.()??0)&&
    (String(item.operationId) === String(sale.operationId) ||
      String(item.operationId).startsWith(`${sale.operationId}:`)))
    .map(item=>({item,state:classifyQueueOperation(item)}))
    .filter(({state})=>state.category!=='preparing');
  const writes=tracked.flatMap(({item})=>item.payload?.writes||[]);
  const queued=writes.some((write) => write.entityType === "sales" &&
      write.operation === "create" && String(write.entityId) === String(sale.id) &&
      String(write.data?.operationId || "") === String(sale.operationId || "")) &&
    (!credit || writes.some((write) => write.entityType === "clients" &&
      String(write.entityId) === String(sale.clienteId)));
  if(!queued)throw Object.assign(Error('A venda original está neste aparelho, mas sua confirmação precisa de revisão. Abra Sincronização → Ver detalhes e exporte o diagnóstico.'),
    {code:'sale-original-review-required'});
  const held=tracked.find(({state})=>!['pending','processing'].includes(state.category));
  return held?{status:'review',reason:held.state.reviewReason}:{status:'pending'};
}
function inspectCheckoutSaleAttempt({saleId,operationId,spaceId}) {
  if(!saleId)return null;
  const sale=(DB.carregar().vendas||[]).find(row=>row.id===saleId||operationId&&row.operationId===operationId);
  const review=()=>Object.assign(Error('A tentativa original precisa de conferência. Abra Sincronização → Ver detalhes antes de registrar outra venda.'),
    {code:'sale-original-review-required'});
  if(!sale){
    if(readQueueStrict({readOnly:true}).some(item=>item.businessId===activeBusinessId()&&item.userId===currentUser?.uid&&
      (item.workspaceGeneration??0)===(DB.getWorkspaceGeneration?.()??0)&&
      (item.payload?.writes||[]).some(write=>write.entityType==='sales'&&write.operation==='create'&&
        (write.entityId===saleId||operationId&&write.data?.operationId===operationId))))throw review();
    return null;
  }
  if(!currentUser?.uid||currentUser.uid!==auth.currentUser?.uid||sale.actorUid&&sale.actorUid!==currentUser.uid||
     sale.businessId!==activeBusinessId()||sale.spaceId!==spaceId||
     (sale.workspaceGeneration??0)!==(DB.getWorkspaceGeneration?.()??0)||sale.deletedAt||sale.active===false||
     sale.id!==saleId||operationId&&sale.operationId!==operationId)throw review();
  return {sale,...assertSaleTracked(sale)};
}
async function checkBatchSaleAttempt({saleId,operationId,spaceId,batchId,clientId,payment}) {
  const scope=captureCloudReadScope(), businessId=activeBusinessId(), generation=DB.getWorkspaceGeneration?.()??0;
  const assertScope=()=>{
    assertCloudReadScope(scope);
    if(window.SpaceContext?.salesId?.()!==spaceId||!window.TeamAccess?.has?.('sales.create'))
      throw Error('O espaço ou a permissão mudou durante a conferência do lote.');
  };
  assertScope();
  if(!currentUser||navigator.onLine===false) return 'review';
  if(inspectCheckoutSaleAttempt({saleId,operationId,spaceId})) return 'review';
  if(window.OperationalReadPolicy?.handles?.('sales')){
    const result=await window.OperationalReadPolicy.call({collection:'sales',mode:'own_confirmation',id:saleId,operationId,spaceId});
    assertScope();
    if(inspectCheckoutSaleAttempt({saleId,operationId,spaceId})) return 'review';
    const record=result.record;
    if(record===null) return 'absent';
    if(result.confirmed!==true||record?.id!==saleId||record?.operationId!==operationId||record?.businessId!==businessId||
       record?.spaceId!==spaceId||(record?.workspaceGeneration??0)!==generation||
       (record.saleBatchId!==undefined&&record.saleBatchId!==batchId)||(record.clienteId!==undefined&&record.clienteId!==clientId)||
       (['fiado','crediario'].includes(payment)&&!record.financialAppliedAt)) return 'review';
    return 'confirmed';
  }
  const [sale,marker]=await Promise.all([
    readOperationalDocument('sales',saleId,{presence:true,operationId}),
    getDocFromServer(doc(db,'businesses',businessId,'processedOperations',operationId)),
  ]);
  assertScope();
  if([sale,marker].some(snapshot=>snapshot.metadata?.fromCache||snapshot.metadata?.hasPendingWrites)) return 'review';
  if(inspectCheckoutSaleAttempt({saleId,operationId,spaceId})) return 'review';
  if(!sale.exists()&&!marker.exists()) return 'absent';
  const record=sale.data(), receipt=marker.data();
  if(record?.operationId!==operationId||record?.saleBatchId!==batchId||record?.clienteId!==clientId||
     record?.businessId!==businessId||record?.actorUid!==currentUser.uid||record?.spaceId!==spaceId||
     (record?.workspaceGeneration??0)!==generation||receipt?.status!=='processed'||
     receipt.businessId!==businessId||(receipt.workspaceGeneration??0)!==generation||
     (receipt.actorUid||receipt.ownerId)!==currentUser.uid||
     (record.status==='fiado'&&!record.financialAppliedAt)) return 'review';
  return 'confirmed';
}
function assertPaymentTracked(payment) {
  if (payment?.applicationStatus === "applied" || payment?.syncConfirmedAt) return;
  resumePreparedSales(payment.operationId);
  const queued = readQueue().some((item) => item.status !== "local_preparing" &&
    String(item.operationId) === String(payment.operationId) &&
    (item.payload?.writes || []).some((write) => write.entityType === "payments" &&
      write.operation === "create" && String(write.entityId) === String(payment.id)) &&
    (item.payload?.writes || []).some((write) => write.entityType === "clients" &&
      String(write.entityId) === String(payment.clienteId)));
  if (!queued) throw Error("O recebimento ficou sem confirmação nem fila de sincronização. Exporte o diagnóstico antes de repetir.");
}
function isSalePending(sale) {
  return readQueue().some((item) => String(item.operationId) === String(sale?.operationId) &&
    (item.payload?.writes || []).some((write) => write.entityType === "sales" &&
      String(write.entityId) === String(sale?.id)));
}
async function prepareCustomerForSale(customerId) {
  const id = String(customerId || "");
  if (!id || !currentUser || !DB.__firebaseSyncWrapped || readOnlyMode)
    throw Error("A sincronização financeira não está pronta para esta venda.");
  if (typeof resumePreparedSales === "function") resumePreparedSales();
  const localData = DB.carregar(),
    localClient = (localData.clientes || []).find((entry) => String(entry.id) === id),
    queue = readQueue(),
    queuedSaleIds = new Set(queue.flatMap((item) => (item.payload?.writes || [])
      .filter((write) => write.entityType === "sales")
      .map((write) => String(write.entityId)))),
    customerQueue = queue.filter((item) => !readPaymentRecoveryReceipt(item) && (item.payload?.writes || []).some(
      (write) => write.entityType === "clients" && String(write.entityId) === id,
    )),
    knownOrphans = readKnownOrphanIds(),
    recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000,
    recentSales = (localData.vendas || []).filter((sale) =>
      String(sale.clienteId) === id && !sale.deletedAt && sale.active !== false &&
      (sale.formaPagamento === "fiado" || sale.status === "fiado") &&
      !sale.financialAppliedAt && !queuedSaleIds.has(String(sale.id)) &&
      !isOrphanReviewed(sale) &&
      ((Date.parse(sale.data || sale.createdAt || "") || 0) >= recentCutoff ||
        knownOrphans.has(String(sale.id))))
      .sort((left, right) => String(right.data || right.createdAt || "")
        .localeCompare(String(left.data || left.createdAt || ""))),
    unconfirmed = recentSales;
  const orphanError = (sale) => Object.assign(
    Error(`Existe uma venda fiado ${localClient?.nome ? `de ${localClient.nome}` : "deste cliente"} somente neste aparelho ou ainda não confirmada na nuvem. Resolva a operação antes de outra venda fiado.`),
    { code: "customer-credit-orphan", customerId: id, customerName: localClient?.nome || "",
      saleId: String(sale?.id || ""), operationId: String(sale?.operationId || "") },
  );
  if (customerQueue.some((item) => item.status === "error"))
    throw Error("Há uma venda anterior com erro de sincronização para este cliente. Revise a fila antes de outra venda fiado.");
  if (!navigator.onLine) {
    if (unconfirmed.length)
      throw orphanError(unconfirmed[0]);
    return { source: "local-offline" };
  }
  if (unconfirmed.length > 10)
    throw Error("Há muitas vendas recentes sem confirmação neste aparelho. Exporte o diagnóstico antes de outra venda fiado.");
  for (const localSale of unconfirmed) {
    const remote = await readOperationalDocument('sales',String(localSale.id),{presence:true});
    const confirmed = remote.exists() ? cleanCloudItem({ id: remote.id, ...remote.data() }) : null;
    if (!confirmed?.financialAppliedAt ||
      String(confirmed.operationId || "") !== String(localSale.operationId || ""))
      throw orphanError(localSale);
    markLocalCreditSaleConfirmed({ payload: { writes: [{ entityType: "sales", operation: "create",
      entityId: localSale.id, data: { formaPagamento: "fiado" } }] } }, confirmed.financialAppliedAt);
  }
  // Primeiro confirme operações deste aparelho. Enquanto houver pendências,
  // a projeção local já inclui os deltas e não pode ser substituída pela nuvem.
  if (pendingIds("clients").has(id)) await processSyncQueue({ force: true });
  const pending = readQueue().filter((item) => !readPaymentRecoveryReceipt(item) && (item.payload?.writes || []).some(
    (write) => write.entityType === "clients" && String(write.entityId) === id,
  ));
  if (pending.some((item) => item.status === "error"))
    throw Error("Há uma venda anterior com erro de sincronização para este cliente. Revise a fila antes de outra venda fiado.");
  if (pending.length)
    throw Error("A operação anterior deste cliente ainda está sincronizando. Aguarde a confirmação ou use o modo offline antes de outra venda fiado.");
  // Leitura pontual do servidor: nunca varre a coleção de clientes no checkout.
  const snapshot = await readOperationalDocument('clients',id);
  if (!snapshot.exists()) throw Error("Cliente não encontrado na empresa atual da nuvem.");
  const client = snapshot.data();
  if (client.customerDirectoryOnly)
    throw Error('Confira o saldo no espaço de origem para vender no Fiado ou no Crediário. O carrinho foi preservado.');
  applyCloudCollection("clients", [{ id, ...client }], { authoritative: true });
  return { source: "server", financialVersion: financialVersionOf(client) };
}
async function confirmCreditSale(sale) {
  if ((sale?.status !== "fiado" && sale?.formaPagamento !== "fiado") || !navigator.onLine) return sale;
  if (!currentUser || readOnlyMode)
    throw Error("A sincronização financeira não está pronta para confirmar a venda.");
  const scope = captureCloudReadScope();
  const creditProof = { operationId: sale.operationId };
  const pass = globalThis.window?.VeconiPerformance?.begin("sale.queue.pass");
  const result = await processSyncQueue({ force: true, creditProof });
  pass?.();
  assertCloudReadScope(scope);
  const proof = creditProof.snapshot, row = proof?.data();
  if (result?.sent === 1 && !result.pending && !result.errors && !result.financialConflicts &&
      proof?.metadata?.fromCache === false && proof.metadata.hasPendingWrites === false &&
      sale.operationId && row.operationId === sale.operationId && proof.id === String(sale.id) &&
      (!row.id || row.id === sale.id) && row.businessId === activeBusinessId() &&
      sale.spaceId && row.spaceId === sale.spaceId && sale.clienteId && row.clienteId === sale.clienteId &&
      row.financialAppliedAt && row.status === "fiado" && !row.deletedAt && !row.financialReversedAt &&
      !row.cancelledAt && !row.canceledAt && !row.desfeita && !row.financialReversalEventId &&
      !row.creditSettled && !row.creditPaidAmount && (row.workspaceGeneration ?? 0) === (DB.getWorkspaceGeneration?.() ?? 0) &&
      Number.isSafeInteger(row.financialVersionAnterior) && row.financialVersionAnterior === sale.financialVersionAnterior &&
      Number.isFinite(row.valorFinal) && row.valorFinal === sale.valorFinal && row.saldoAtual === sale.saldoAtual) {
    const end = globalThis.window?.VeconiPerformance?.begin("sale.read.client");
    const client = await readOperationalDocument('clients', String(sale.clienteId));
    end?.();
    assertCloudReadScope(scope);
    const data = client.exists() && client.data();
    if (data && client.id === String(sale.clienteId) && !data.customerDirectoryOnly &&
        (!data.id || data.id === sale.clienteId) && (!data.businessId || data.businessId === row.businessId) &&
        data.financialVersion === row.financialVersionAnterior + 1 &&
        Number.isFinite(data.saldo) && data.saldo === row.saldoAtual && !readQueue().length) {
      const confirmed = cleanCloudItem({ id: proof.id, ...row });
      applyCloudCollection("sales", [confirmed], { authoritative: true });
      applyCloudCollection("clients", [{ id: sale.clienteId, ...data }], { authoritative: true });
      return { ...sale, ...confirmed, status: "fiado", formaPagamento: "fiado" };
    }
  }
  const saleRead = globalThis.window?.VeconiPerformance?.begin("sale.read.sale");
  const snapshot = await readOperationalDocument('sales',String(sale.id),{operationId:sale.operationId});
  saleRead?.();
  assertCloudReadScope(scope);
  const confirmed = snapshot.exists() ? cleanCloudItem({ id: snapshot.id, ...snapshot.data() }) : null;
  if (!confirmed?.financialAppliedAt ||
    String(confirmed.operationId || "") !== String(sale.operationId || ""))
    throw Error("Venda preservada neste aparelho, mas ainda sem confirmação financeira na nuvem. Não repita com outra operação; revise a sincronização.");
  applyCloudCollection("sales", [confirmed], { authoritative: true });
  const clientRead = globalThis.window?.VeconiPerformance?.begin("sale.read.client");
  const clientSnapshot = await readOperationalDocument('clients',String(sale.clienteId));
  clientRead?.();
  assertCloudReadScope(scope);
  if (clientSnapshot.exists())
    applyCloudCollection("clients", [{ id: sale.clienteId, ...clientSnapshot.data() }], { authoritative: true });
  return { ...sale, ...confirmed, status: "fiado", formaPagamento: "fiado" };
}
async function confirmSaleUndo(sale) {
  if (sale?.formaPagamento !== "fiado" && sale?.status !== "fiado") return;
  const generation = syncSessionGeneration, uid = currentUser?.uid, businessId = activeBusinessId(),
    operationId = sale.cancelOperationId, saleId = String(sale.id), customerId = String(sale.clienteId);
  const assertSession = () => {
    if (!uid || uid !== currentUser?.uid || uid !== auth.currentUser?.uid || generation !== syncSessionGeneration || businessId !== activeBusinessId())
      throw Object.assign(Error("A sessão mudou. O cancelamento foi preservado na conta de origem."), {code:"sync-session-retired"});
  };
  assertSession();
  if (!navigator.onLine || !operationId) throw Error("Cancelamento preservado no aparelho, ainda sem confirmação financeira. Não repita a operação.");
  await DB.flush?.();
  await processSyncQueue({force:true});
  assertSession();
  if(window.FirebaseCallable){
    const ack=await window.FirebaseCallable('getOperationalSyncReceipt',{businessId,workspaceGeneration:DB.getWorkspaceGeneration?.()??0,operationId,saleId,spaceId:sale.spaceId,kind:'sale_undo'});
    assertSession();
    if(ack.data?.confirmed!==true)throw Error('Cancelamento preservado; confirmação financeira pendente. Não repita.');
    const [remote,client]=await Promise.all([
      readOperationalDocument('sales',saleId,{presence:true}),
      readOperationalDocument('clients',customerId),
    ]);
    assertSession();
    if(remote.exists())applyCloudCollection('sales',[{id:saleId,...remote.data()}],{authoritative:true});
    if(client.exists())applyCloudCollection('clients',[{id:customerId,...client.data()}],{authoritative:true});
    await DB.flush?.();return;
  }
  const [marker, remoteSale, reversal, client] = await Promise.all([
    getDocFromServer(doc(db,"businesses",businessId,"processedOperations",operationId)),
    getDocFromServer(doc(db,"businesses",businessId,"sales",saleId)),
    getDocFromServer(doc(db,"businesses",businessId,"balanceEvents",balanceEffectId("credit_sale_reversal",saleId))),
    getDocFromServer(doc(db,"businesses",businessId,"clients",customerId)),
  ]);
  assertSession();
  const event = reversal.exists() ? reversal.data() : null;
  if (!marker.exists() || !["processed","recovered_existing"].includes(marker.data().status) ||
    !remoteSale.exists() || remoteSale.data().active !== false || !client.exists() ||
    !event || event.businessId !== businessId || event.saleId !== saleId || event.customerId !== customerId ||
    event.type !== "credit_sale_reversal" || event.status !== "applied" || event.operationId !== operationId ||
    !sameFinancialMoney(event.balanceDelta, sale.valorFinal ?? sale.valorTotal))
    throw Error("Cancelamento preservado, mas o estorno Fiado ainda não foi confirmado na nuvem. Não refaça a venda nem o cancelamento; revise a sincronização.");
  applyCloudCollection("sales", [{id:saleId,...remoteSale.data()}], {authoritative:true});
  applyCloudCollection("clients", [{id:customerId,...client.data()}], {authoritative:true});
  await DB.flush?.();
}
function cleanCloudItem(item) {
  const clean = normalizeFirestoreData(item);
  clean.criadoEm ??= clean.createdAt || clean.data;
  clean.atualizadoEm ??= clean.updatedAt || clean.data;
  return clean;
}
function reconcileLocalAndCloud(
  entityType,
  local,
  cloud,
  pending = pendingIds(entityType),
  authoritative = false,
) {
  const byId = new Map(),
    operations = new Map();
  for (const raw of local || []) {
    if (!raw?.id) continue;
    const item = cleanCloudItem(raw),
      id = String(item.id);
    if (byId.has(id)) byId.set(id, { ...byId.get(id), ...item });
    else byId.set(id, item);
    if (item.operationId) operations.set(String(item.operationId), id);
  }
  for (const raw of cloud || []) {
    const item = cleanCloudItem(raw),
      id = String(item.id);
    if (pending.has(id)) continue;
    const operationId = item.operationId ? String(item.operationId) : "",
      operationMatch = operationId ? operations.get(operationId) : null;
    if (item.deletedAt) {
      byId.delete(id);
      if (operationMatch) byId.delete(operationMatch);
      continue;
    }
    if (
      operationMatch &&
      operationMatch !== id &&
      !pending.has(operationMatch)
    ) {
      const existing = byId.get(operationMatch),
        remoteTime = new Date(
          item.updatedAt || item.atualizadoEm || 0,
        ).getTime(),
        localTime = new Date(
          existing?.updatedAt || existing?.atualizadoEm || 0,
        ).getTime();
      if (authoritative || remoteTime >= localTime) {
        byId.delete(operationMatch);
        byId.set(id, { ...(existing || {}), ...item, id });
        operations.set(operationId, id);
      }
      continue;
    }
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, item);
      if (operationId) operations.set(operationId, id);
      continue;
    }
    // Um snapshot completo e sem pendência local é a fonte oficial. Preserve
    // campos legados que ainda não existem na nuvem, mas nunca deixe esses
    // campos impedirem que saldo e demais valores remotos sejam atualizados.
    if (authoritative) {
      byId.set(id, { ...existing, ...item, id });
      continue;
    }
    const remoteTime = new Date(
        item.updatedAt || item.atualizadoEm || 0,
      ).getTime(),
      localTime = new Date(
        existing.updatedAt || existing.atualizadoEm || 0,
      ).getTime();
    // Clientes só chegam aqui por leitura explícita do servidor. Sem write
    // pendente para o mesmo ID, o cache local nunca pode vetar o documento
    // oficial por causa de Date.now() ou relógio de aparelho adiantado.
    if (entityType === "clients" || !localTime || remoteTime >= localTime)
      byId.set(id, { ...existing, ...item });
  }
  // Ausência na nuvem não é tombstone. Registros locais sem fila precisam
  // ser auditados e recuperados, nunca apagados silenciosamente por um pull.
  return [...byId.values()];
}
function mergeCloudCollectionIntoData(data, name, documents, options = {}) {
  const pending = pendingIds(name, name==='clients'?options.confirmedPaymentOperation:null),
    source = SOURCES[name];
  let changed = 0;
  if (name === "settings") {
    const remote = documents.find(
      (item) => item.id === "default" && !item.deletedAt,
    );
    if (!remote || pending.has("default")) return 0;
    const {
        id,
        businessId,
        ownerId,
        schemaVersion,
        createdAt,
        updatedAt,
        version,
        ...config
      } = cleanCloudItem(remote),
      next = { ...data.config, ...config };
    if (JSON.stringify(next) !== JSON.stringify(data.config)) {
      data.config = next;
      changed++;
    }
    return changed;
  }
  const current = Array.isArray(data[source.key]) ? data[source.key] : [],
    next = reconcileLocalAndCloud(
      name,
      current,
      documents,
      pending,
      Boolean(options.authoritative),
    );
  if (JSON.stringify(current) !== JSON.stringify(next)) {
    data[source.key] = next;
    changed = Math.max(1, Math.abs(next.length - current.length));
  }
  applyProtectedMetadata(data);
  return changed;
}
function applyProtectedMetadata(data) {
  const canCost=window.TeamAccess?.has?.("cost.view")??true,canProfit=window.TeamAccess?.has?.("profit.view")??true;
  window.TeamAccess?.sanitizePrivateCache?.(data);
  if(!canCost&&!canProfit)return;
  const productFinancials=new Map((data.productFinancials||[]).map(item=>[String(item.productId||item.id),item]));
  const variantFinancials=new Map((data.variantFinancials||[]).map(item=>[String(item.variantId||item.id),item]));
  if(canCost)for(const product of data.produtos||[]){const metadata=productFinancials.get(String(product.id));if(metadata&&'custo' in metadata)product.custo=metadata.custo;if(metadata?.serviceCostConfigs?.[product.serviceConfig?.id])product.serviceCostConfig=window.FlexibleService.costConfig(metadata.serviceCostConfigs[product.serviceConfig.id])}
  if(canCost)for(const variant of data.variacoesProdutos||[]){const metadata=variantFinancials.get(String(variant.id));if(metadata&&'cost' in metadata)variant.cost=metadata.cost}
  const saleFinancials=new Map((data.saleFinancials||[]).map(item=>[String(item.saleId||item.id),item]));
  for(const sale of data.vendas||[]){const metadata=saleFinancials.get(String(sale.id));if(!metadata)continue;if(canCost&&'custoTotal' in metadata)sale.custoTotal=metadata.custoTotal;if(canProfit&&'lucro' in metadata)sale.lucro=metadata.lucro;const costs=new Map((metadata.itemCosts||[]).map(item=>[Number(item.index),item]));(sale.itens||[]).forEach((item,index)=>{const cost=costs.get(index);if(!cost)return;if(canCost){item.custoUnitario=cost.custoUnitario;item.costSnapshot=cost.custoUnitario;item.custoTotal=cost.custoTotal;if(cost.serviceCostSnapshot)item.serviceCostSnapshot=cost.serviceCostSnapshot}if(canProfit)item.lucro=cost.lucro})}
  const stockFinancials=new Map((data.stockMovementFinancials||[]).map(item=>[String(item.stockMovementId||item.id),item]));
  if(canCost)for(const movement of data.movimentacoesEstoque||[]){const metadata=stockFinancials.get(String(movement.id));if(metadata&&'custoUnitario' in metadata)movement.custoUnitario=metadata.custoUnitario}
}
function notifyCloudCollectionChange(name, changed) {
  if (changed)
    dispatchEvent(
      new CustomEvent("cloud-data-updated", {
        detail: { collection: name, count: changed, source: "cloud" },
      }),
    );
}
function applyCloudCollection(name, documents, options = {}) {
  if (!originalAlter) return 0;
  let changed = 0;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      changed = mergeCloudCollectionIntoData(data, name, documents, options);
    });
  } finally {
    applyingCloud = false;
  }
  if (options.notify !== false) notifyCloudCollectionChange(name, changed);
  return changed;
}
function applyCloudCollectionBatch(entries) {
  if (!originalAlter || !entries.length) return 0;
  const changes = [];
  let total = 0;
  applyingCloud = true;
  try {
    originalAlter((data) => {
      for (const entry of entries) {
        const changed = mergeCloudCollectionIntoData(
          data,
          entry.name,
          entry.documents,
          entry.options,
        );
        changes.push([entry.name, changed]);
        total += changed;
      }
    });
  } finally {
    applyingCloud = false;
  }
  for (const [name, changed] of changes)
    notifyCloudCollectionChange(name, changed);
  return total;
}
// Downloads have their own identity and retry lifecycle, never a queue owner.
async function readOperationalDocument(name,id,options={}) {
  if(window.OperationalReadPolicy?.handles?.(name)){
    const record=await window.OperationalReadPolicy.get(name,id,options);
    return {id:String(id),exists:()=>!!record,data:()=>record,metadata:{fromCache:false,hasPendingWrites:false}};
  }
  return getDocFromServer(doc(db,'businesses',activeBusinessId(),name,String(id)));
}
async function saveCustomerDirectory(input) {
  const scope=captureCloudReadScope();
  await validateUser();
  assertCloudReadScope(scope);
  if(navigator.onLine===false)throw Error('Conecte-se para conferir o cadastro. Os dados do formulário foram preservados.');
  const response=await window.FirebaseCallable('commitOperationalSync',{
    ...input,kind:'customer_directory',businessId:activeBusinessId(),workspaceGeneration:DB.getWorkspaceGeneration?.()??0,
    syncProtocolVersion:1,clientRelease:Number(window.AdiFestaBuild?.release),
  });
  assertCloudReadScope(scope);
  const result=response.data??response;
  if(!['created','linked','already-linked','duplicate','duplicate-private','duplicate-review'].includes(result?.status))
    throw Error('O servidor ainda não confirmou o cadastro. Confira a conexão e tente novamente.');
  let customer=result.created;
  if(!customer&&['created','linked','already-linked'].includes(result.status)&&window.TeamAccess?.has?.('customers.view')){
    const snapshot=await readOperationalDocument('clients',result.clientId);
    assertCloudReadScope(scope);
    if(snapshot.exists()){
      const record=snapshot.data();
      customer={...record,id:snapshot.id,customerSpaceIds:record.customerSpaceIds??result.spaceIds};
    }
  }
  if(customer)applyCloudCollection('clients',[customer],{authoritative:true});
  return result;
}
async function prepareOperationalCustomer(clientId,purpose='checkout') {
  if(!window.OperationalReadPolicy?.restricted?.())return null;
  if(navigator.onLine===false){if(purpose==='payment'&&!window.OperationalReadPolicy.paymentPrepared(clientId))throw Error('Conecte-se para conferir as obrigações deste cliente antes de receber. O formulário e a fila foram preservados.');return null;}
  const scope=captureCloudReadScope(),data=await window.OperationalReadPolicy.customerContext(clientId,purpose);assertCloudReadScope(scope);
  const progress=(data.campaignProgress||[]).map(p=>{const copy={...p};delete copy.ledgerBaseline;delete copy.operationalProjection;return copy;});
  const entries=[['clients',[data.client]],['sales',data.sales],['campaignProgress',progress],['campaignEvents',data.campaignEvents],['customerSubscriptions',data.customerSubscriptions]].filter(([,rows])=>rows?.length).map(([name,documents])=>({name,documents,options:{authoritative:true}}));
  if(entries.length)applyCloudCollectionBatch(entries);
  rememberCanonicalClients([data.client],{source:'server',fromCache:false,hasPendingWrites:false,readAt:now()});
  return data;
}
function captureCloudReadScope(includeSpace = true) {
  const context=window.BusinessContext?.get?.()||{};
  let businessId='';try{businessId=activeBusinessId();}catch{/* signed-out scope is still fenceable */}
  return JSON.stringify([syncSessionGeneration,currentUser?.uid||'',auth.currentUser?.uid||'',businessId,
    DB.getWorkspaceGeneration?.()??0,context.role||'',context.permissionSignature||'',
    [...(context.permissions||[])].sort(),context.spaceAccess||'', [...(context.allowedSpaceIds||[])].sort(),
    ...(includeSpace ? [window.SpaceContext?.homeId?.()||'',window.SpaceContext?.salesId?.()||'',window.SpaceContext?.viewScope?.()||''] : [])]);
}
function assertCloudReadScope(scope, includeSpace = true) {
  if(scope!==captureCloudReadScope(includeSpace))throw Object.assign(Error('A sessão ou o espaço mudou durante a leitura. Nenhuma confirmação foi aplicada.'),{code:'sync-session-retired'});
}
function salesReadScope() {
  const scope=window.TeamAccess?.operationalReadScopeKey?.();
  return scope?'read-hydration-v204:'+scope:null;
}
function registerRealtimeCollection(name, mode = "all") {
  const key = `${activeBusinessId()}:${name}:${mode}`;
  if (listenerRegistry.has(key)) return listenerRegistry.get(key);
  const scope = captureCloudReadScope(), subscriptionUid = currentUser?.uid || "",
    path = `businesses/${activeBusinessId()}/${name}${mode === "document" ? "/default" : ""}`,
    isCurrent = () => scope === captureCloudReadScope();
  const onDocuments = (documents, metadata) => {
      if (!isCurrent()) return;
      const list = Array.isArray(documents)
        ? documents
        : documents
          ? [documents]
          : [];
      state.cloudCounts[name] = list.filter((item) => !item?.deletedAt).length;
      state.cloudNewest[name] = newestTimestamp(list);
      rememberSnapshotMetadata(name, metadata);
      if (name === "clients")
        state.cloudFinancial = {...state.cloudFinancial,...cloudDebtSummary(list)};
      const received = applyCloudCollection(name, list, {
        authoritative: mode === "all",
      });
      emit({
        cloudCounts: { ...state.cloudCounts },
        cloudNewest: { ...state.cloudNewest },
        cloudFinancial: { ...state.cloudFinancial },
        received,
        hydrated: true,
        listenerConnected: true,
      });
    },
    onError = (error) => {
      if (!isCurrent()) return;
      reportError(error, "Realtime collection listener", {operation: "listen", collection: name, path, subscriptionUid});
    };
  const unsubscribe =
    mode === "document"
      ? repositories[name].subscribeById("default", onDocuments, onError)
      : repositories[name].subscribe(onDocuments, onError);
  listenerRegistry.set(key, unsubscribe);
  return unsubscribe;
}
function startCloudSubscriptions() {
  stopCloudSubscriptions();
  if (!currentUser) return;
  const scope=captureCloudReadScope(),uid=currentUser.uid,businessId=activeBusinessId(),
    generation=DB.getWorkspaceGeneration?.()??0,pendingKey='adiFesta:'+namespace()+':pendingReadInvalidations:v204',
    signalPath='businesses/'+businessId+'/syncMetadata/last-sync',backoff=[1000,3000,10000,30000];
  let stopped=false,inFlight=false,attempt=0,lastFailure=null;
  const permanentFailure=()=>lastFailure&&['permission-denied','unauthenticated','invalid-argument','failed-precondition',
    'sync-read-page-limit','local-cache-conflict'].includes(lastFailure.code);
  const isCurrent=()=>{try{return !stopped&&scope===captureCloudReadScope();}catch{return false;}};
  const allowed=name=>SIGNAL_NAMES.includes(name)&&
    (['businessProfile','userProfile'].includes(name)||canPullSource(name));
  const pending=()=>[...signalCollections];
  const ready=()=>pending().filter(name=>!RENEWAL_READ_NAMES.has(name)||!renewalCatalogPending());
  const publishState=(status,nextRetryAt=null)=>emit({remoteReadRefresh:{
    pending:signalCollections.size,status,attempt,nextRetryAt,lastErrorCode:lastFailure?.code||'',updatedAt:now()}});
  const persist=()=>{
    if(!isCurrent())return;
    localStorage.setItem(pendingKey,JSON.stringify({version:1,businessId,uid,workspaceGeneration:generation,
      versions:Object.fromEntries([...signalVersions].filter(([name])=>allowed(name)))}));
  };
  const schedule=(delay=120)=>{
    if(!isCurrent()||!ready().length||inFlight||!navigator.onLine||permanentFailure()||attempt>backoff.length)return;
    clearTimeout(signalPullTimer);signalPullTimer=setTimeout(download,delay);
  };
  const fail=error=>{
    if(!isCurrent()||error.code==='sync-session-retired')return;
    lastFailure={code:errorCode(error)||'unknown'};attempt++;
    const permanent=permanentFailure();
    const delay=!permanent&&attempt<=backoff.length?backoff[attempt-1]:null;
    publishState(delay===null?'blocked':'retry_wait',delay===null?null:new Date(Date.now()+delay).toISOString());
    if(!state.syncFailure||state.syncFailure.readRefreshKey===pendingKey)
      reportError(Object.assign(Error('Não foi possível atualizar os dados da loja. As operações comerciais não foram reenviadas.'),{
        code:lastFailure.code,syncDetail:{...(error.syncDetail||{}),stage:'remote_read_refresh',
          sourceStage:error.syncDetail?.stage||'',code:lastFailure.code,readRefreshKey:pendingKey,
          path:signalPath,at:now(),message:'Falha na atualização somente de leitura.'}}),'Realtime sync signal',{collections:pending()});
    if(delay!==null)schedule(delay);
  };
  async function download() {
    signalPullTimer=null;
    if(!isCurrent()||inFlight||!signalCollections.size||!navigator.onLine)return;
    inFlight=true;
    const changed=ready(),versions=Object.fromEntries(changed.map(name=>[name,signalVersions.get(name)]));
    if(!changed.length){inFlight=false;return;}
    try {
      publishState('reading');
      const cloudNames=changed.filter(name=>CLOUD_NAMES.includes(name)&&!REALTIME_NAMES.has(name)&&allowed(name));
      // V242.10: a server-side balance regularization updates the customer without
      // bumping updatedAt, so an incremental read (updatedAt >= cursor) cannot see it.
      // When a signal says balances were adjusted, read the customers completely.
      const adjustedBalances=cloudNames.includes('clients')&&changed.includes('balanceAdjustments');
      if(cloudNames.length)await pullCloudCollections({force:true,names:adjustedBalances?cloudNames.filter(name=>name!=='clients'):cloudNames});
      if(adjustedBalances&&isCurrent())await pullCloudCollections({force:true,full:true,names:['clients']});
      if(!isCurrent())return;
      if(changed.includes('businessProfile'))await refreshBusinessContext();
      if(!isCurrent())return;
      if(changed.includes('userProfile'))await refreshUserContext();
      if(!isCurrent())return;
      await DB.flush?.();
      if(!isCurrent())return;
      const time=now();
      saveSignalVersions({...readSignalVersions(),...versions});
      writeSyncTime(lastSyncKey(),time);
      await DB.flush?.();
      if(!isCurrent())return;
      for(const name of changed)if(signalVersions.get(name)===versions[name]){
        signalCollections.delete(name);signalVersions.delete(name);
      }
      persist();await DB.flush?.();
      if(!isCurrent())return;
      attempt=0;lastFailure=null;
      if(state.syncFailure?.readRefreshKey===pendingKey)state.syncFailure=null;
      publishState(signalCollections.size?'waiting':'idle');
      const counts=queueCounts();
      if(!counts.active&&!counts.errors&&!state.syncFailure&&!state.dataAudit?.integrity?.actionable)
        emit({status:signalCollections.size?'waiting':'success',
          message:signalCollections.size?'Atualizando dados recebidos da loja…':preservedQueueMessage(counts)||'Dados da loja atualizados.',
          lastSync:time});
      else updateQueueState();
    } catch(error) {
      if(isCurrent())for(const name of changed)if(!signalVersions.has(name)){
        signalCollections.add(name);signalVersions.set(name,versions[name]);
      }
      if(isCurrent())try{persist();}catch{/* write protection remains intact */}
      inFlight=false;fail(error);return;
    } finally {inFlight=false;}
    if(isCurrent()&&signalCollections.size)schedule();
  }
  const enqueue=(name,revision)=>{
    if(!allowed(name))return;
    signalCollections.add(name);signalVersions.set(name,String(revision||'unversioned').slice(0,256));
  };
  const wake=()=>{
    if(!isCurrent())return;
    if(permanentFailure())return;
    attempt=0;
    if(!signalCollections.size&&canPullSource('sales')){
      enqueue('sales',readSignalVersions().sales||'read-catchup-v204');
      try{persist();}catch(error){fail(error);return;}
    }
    schedule();
  };
  const resume=()=>{if(document.visibilityState==='visible')wake();};
  try{
    const saved=JSON.parse(localStorage.getItem(pendingKey)||'null');
    if(saved?.version===1&&saved.businessId===businessId&&saved.uid===uid&&saved.workspaceGeneration===generation)
      for(const [name,revision] of Object.entries(saved.versions||{}))if(typeof revision==='string')enqueue(name,revision);
  }catch{/* malformed read metadata cannot touch commercial storage */}
  // Read-only catch-up once per policy/ACL. Never edit or send the original queue.
  if(canPullSource('sales')&&readPullState()[businessId+':sales:readScope']!==salesReadScope())
    enqueue('sales','read-hydration-v204');
  cloudReadController={scope,wake,stop(){stopped=true;clearTimeout(signalPullTimer);
    removeEventListener('online',wake);removeEventListener('visibilitychange',resume);}};
  addEventListener('online',wake);addEventListener('visibilitychange',resume);
  if(canPullSource("products"))registerRealtimeCollection("products");
  if(canPullSource("productFinancials"))registerRealtimeCollection("productFinancials");
  registerRealtimeCollection("settings","document");
  const unsubscribe=syncSignalRepository.subscribeById('last-sync',(signal,metadata)=>{
    if(!isCurrent())return;
    rememberSnapshotMetadata('syncMetadata',metadata);emit({listenerConnected:true});
    if(!signal||signal.businessId&&signal.businessId!==businessId||
      signal.workspaceGeneration!==undefined&&signal.workspaceGeneration!==generation)return;
    const revision=String(signal.revision||signal.updatedAt||signal.syncedAt||''),
      stored=readSignalVersions(),remote=signal.collectionVersions&&typeof signal.collectionVersions==='object'
        ?signal.collectionVersions:Object.fromEntries((signal.changedCollections||[]).map(name=>[name,revision]));
    // No sourceSessionId shortcut: even old server signals can inherit an
    // arbitrary browser identity. Only a durably read revision is a no-op.
    for(const [name,value] of Object.entries(remote))if(String(stored[name]||'')!==String(value||revision))
      enqueue(name,value||revision);
    if(!Object.keys(remote).length&&revision)
      for(const name of signal.changedCollections||DEFAULT_PULL_NAMES)enqueue(name,revision);
    if(!signalCollections.size)return;
    if(window.OperationalReadPolicy?.restricted?.())window.dispatchEvent(new CustomEvent('operational-remote-invalidation',{detail:{collections:[...signalCollections]}}));
    try{persist();publishState('waiting');schedule();}catch(error){fail(error);}
  },error=>{
    if(!isCurrent())return;
    reportError(error,'Realtime sync signal listener',{collection:'syncMetadata/last-sync',
      operation:'listen',path:signalPath,subscriptionUid:uid});
  });
  unsubscribers.push(unsubscribe);
  try{if(signalCollections.size){persist();publishState('waiting');schedule();}}catch(error){fail(error);}
  emit({activeListeners:usageSnapshot().activeListeners,listenerConnected:false});
}
function stopCloudSubscriptions() {
  cloudReadController?.stop();cloudReadController=null;
  clearTimeout(cloudReadRestartTimer);cloudReadRestartTimer=null;
  clearTimeout(signalPullTimer);
  signalPullTimer = null;
  signalCollections.clear();
  signalVersions.clear();
  for (const unsubscribe of listenerRegistry.values())
    try {
      unsubscribe();
    } catch {}
  listenerRegistry.clear();
  for (const unsubscribe of unsubscribers)
    try {
      unsubscribe();
    } catch {}
  unsubscribers = [];
  emit({ activeListeners: 0, listenerConnected: false });
}

async function publishSyncSignal(collections, status = "ok") {
  const readScopeToken=captureCloudReadScope();
  const changedCollections = [
    ...new Set(
      (collections || []).filter((name) => SIGNAL_NAMES.includes(name)),
    ),
  ];
  // A health-only publication must never erase collection versions from a
  // previously committed server notification.
  if (!changedCollections.length) return false;
  const businessId = activeBusinessId(),
    revision = crypto.randomUUID(),
    collectionVersions = Object.fromEntries(
      changedCollections.map((name) => [name, revision]),
    );
  await setDoc(
    doc(db, "businesses", businessId, "syncMetadata", "last-sync"),
    {
      id: "last-sync",
      businessId,
      ownerId: currentUser.uid,
      status,
      changedCollections,
      sourceSessionId: syncSessionId,
      revision,
      collectionVersions,
      pendingOperations: queueCounts().active,
      syncedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  assertCloudReadScope(readScopeToken);
  // Publishing is not proof of a completed read. The listener acknowledges
  // only after hydration, including another operator's concurrent changes.
  return true;
}
async function safePublishSyncSignal(collections, status = "ok") {
  const readScopeToken=captureCloudReadScope();
  try {
    return await publishSyncSignal(collections, status);
  } catch (error) {
    if(readScopeToken!==captureCloudReadScope())return false;
    lastErrorCode = errorCode(error) || "signal-publish-failed";
    lastError = friendlyError(error);
    console.error("[Sync signal publish]", {
      code: error?.code,
      message: error?.message,
    });
    return false;
  }
}

async function refreshBusinessContext() {
  const scope=captureCloudReadScope();
  const snapshot = await getDoc(doc(db, "businesses", activeBusinessId()));
  assertCloudReadScope(scope);
  if (!snapshot.exists()) return false;
  const business = normalizeFirestoreData({
      id: snapshot.id,
      ...snapshot.data(),
    }),
    session = window.FirebaseSession;
  if (!session || business.active === false) return false;
  const context = window.BusinessContext?.set?.({
    business,
    userProfile: session.profile,
    member: session.member,
  });
  session.business = context?.business || business;
  session.subscription = context?.subscription || business.subscription;
  session.access = context?.access || session.access;
  dispatchEvent(
    new CustomEvent("cloud-data-updated", {
      detail: { collection: "businessProfile", count: 1, source: "cloud" },
    }),
  );
  return true;
}

async function refreshUserContext() {
  if (!currentUser?.uid) return false;
  const scope=captureCloudReadScope();
  const snapshot = await getDoc(doc(db, "users", currentUser.uid));
  assertCloudReadScope(scope);
  if (!snapshot.exists()) return false;
  const profile = normalizeFirestoreData({
      id: snapshot.id,
      ...snapshot.data(),
    }),
    session = window.FirebaseSession;
  if (!session || (profile.uid && profile.uid !== currentUser.uid))
    return false;
  profile.uid ??= currentUser.uid;
  state.userProfile = profile;
  session.profile = profile;
  window.BusinessContext?.set?.({
    business: session.business,
    userProfile: profile,
    member: session.member,
  });
  dispatchEvent(
    new CustomEvent("cloud-data-updated", {
      detail: { collection: "userProfile", count: 1, source: "cloud" },
    }),
  );
  return true;
}
async function pullCloudCollections(options = {}) {
  const readScopeToken=captureCloudReadScope();
  await validateUser();
  assertCloudReadScope(readScopeToken);
  const sessionGeneration=syncSessionGeneration,sessionUid=currentUser?.uid,sessionBusiness=activeBusinessId(),
    assertPullSession=()=>{assertCloudReadScope(readScopeToken);if(sessionGeneration!==syncSessionGeneration||sessionUid!==currentUser?.uid||sessionBusiness!==activeBusinessId())throw Object.assign(Error('A sessão mudou durante a leitura. Nenhum cursor foi avançado.'),{code:'sync-session-retired'});};
  const hydrateStartedAt = performance.now();
  const force = Boolean(options.force),
    full = Boolean(options.full),
    crmSources = new Set([
      "customerMetrics",
      "customerMonthlyMetrics",
      "customerSegments",
    ]),
    names = (options.names || (full ? CLOUD_NAMES : DEFAULT_PULL_NAMES)).filter(
      (name) =>
        (!crmSources.has(name) || window.OperationMode?.can?.("viewCRM") !== false) &&
        canPullSource(name),
    );
  if (!force && !full && Date.now() - lastPullAt < PULL_TTL_MS) return 0;
  let received = 0;
  const pullState = readPullState(),
    businessId = activeBusinessId(),
    pendingApplications = [];
  let initialCollections = 0,
    documentsRead = 0;
  for (const name of names) {
    if(RENEWAL_READ_NAMES.has(name)&&renewalCatalogPending())continue;
    const markerKey = `${businessId}:${name}`,
      readScope = name==='sales' ? salesReadScope()
        : RENEWAL_READ_NAMES.has(name)
          ? JSON.stringify(['renewal-space-v1',salesReadScope(),renewalReadSpaces()])
          : null,
      scopeChanged = Boolean(readScope && pullState[`${markerKey}:readScope`]!==readScope),
      completeRead = full || INITIAL_FULL_NAMES.has(name) || scopeChanged,
      since = full || scopeChanged ? "" : pullState[markerKey] || "",
      documents = await syncStep("downloading_changes", async () => since
        ? await repositories[name].listChangedSince(since, 500)
        : completeRead
          ? await repositories[name].listAllPaged(200)
          : await repositories[name].listRecent(
              INITIAL_RECENT_LIMITS[name] || 100,
              { force: true },
            ), { service: "Firestore", collection: name, businessId, request: since ? "listChangedSince" : completeRead ? "listAllPaged" : "listRecent" });
    assertPullSession();
    const metadata = repositories[name].getLastReadMetadata?.();
    rememberSnapshotMetadata(name, metadata);
    if (name === "clients") rememberCanonicalClients(documents, metadata);
    if (!since) initialCollections++;
    documentsRead += documents.length;
    if (!since)
      state.cloudCounts[name] = documents.filter(
        (item) => !item.deletedAt,
      ).length;
    else if (documents.length)
      state.cloudCounts[name] = Math.max(
        0,
        Number(
          state.cloudCounts[name] ||
            (name === "settings" ? 1 : sourceItems(DB.carregar(), name).length),
        ),
      );
    state.cloudNewest[name] = newestTimestamp(documents);
    if (name === "clients" && !since)
      state.cloudFinancial = {...state.cloudFinancial,...cloudDebtSummary(documents)};
    pendingApplications.push({
      name,
      documents,
      options: { authoritative: !since },
    });
    if(name==='catalogOrders'&&canPullSource('productVariants')){
      // Resume reservation state only for affected variable products. Never
      // turn bootstrap into a global variants scan or one listener per item.
      const parentIds=new Set(documents.flatMap(o=>(o.items||[]).filter(i=>i.variantId).map(i=>i.productId)));
      const variants=[];
      for(const id of parentIds){variants.push(...await repositories.productVariants.listWherePaged('parentProductId',id));assertPullSession();}
      if(variants.length)pendingApplications.push({name:'productVariants',documents:variants,options:{authoritative:true}});
    }
    // Nunca avance o cursor usando o relógio do aparelho. Um celular com hora
    // adiantada poderia ignorar para sempre documentos gravados pelo servidor.
    pullState[markerKey] = newestTimestamp(documents) || since || "";
    // Read-policy upgrades must fetch older store sales even when the old
    // per-actor cursor is newer. Only the read cursor changes, never the queue.
    if(readScope)pullState[`${markerKey}:readScope`]=readScope;
  }
  assertPullSession();
  received = await syncStep("persisting_cloud_snapshot", async () => { const result = applyCloudCollectionBatch(pendingApplications); await DB.flush?.(); assertPullSession(); return result; }, { service: "IndexedDB", database: "veconi-local-records", store: "records", collections: names, documents: documentsRead });
  if (full && names.includes("clients")) {
    const clientDocuments =
        pendingApplications.find((entry) => entry.name === "clients")
          ?.documents || [],
      keys = clientProjectionKeys(businessId);
    pullState[keys.epoch] = CLIENT_PROJECTION_EPOCH;
    pullState[keys.checkedAt] = now();
    pullState[keys.remoteCount] = clientDocuments.length;
    pullState[keys.projectedCount] = clientDocuments.filter(
      (item) => !item.deletedAt && item.active !== false,
    ).length;
    state.clientProjection = {
      checked: true,
      repaired: true,
      reason: "manual-full-sync",
      epoch: CLIENT_PROJECTION_EPOCH,
      remoteCount: clientDocuments.length,
      projectedCount: clientDocuments.filter(
        (item) => !item.deletedAt && item.active !== false,
      ).length,
      documentsRead: clientDocuments.length,
      pendingClientIds: pendingIds("clients").size,
    };
  }
  if (initialCollections)
    window.AppBootDiagnostics?.count?.("hydrateCount", {
      collections: initialCollections,
      documents: documentsRead,
    });
  await syncStep("saving_pull_cursor", async () => { assertPullSession();writePullState(pullState);await DB.flush?.();assertPullSession(); }, { service: "IndexedDB" });
  if (full) lastFullPullForAudit = {businessId, sessionScope:namespace(), entries: pendingApplications};
  lastPullAt = Date.now();
  emit({
    cloudCounts: { ...state.cloudCounts },
    cloudNewest: { ...state.cloudNewest },
    cloudFinancial: { ...state.cloudFinancial },
    received,
    hydrated: true,
  });
  window.AppBootDiagnostics?.phase?.("cloud hydration completed", {
    durationMs: Math.round(performance.now() - hydrateStartedAt),
    collections: names.length,
    initialCollections,
    documents: documentsRead,
    full,
  });
  return received;
}
async function ensureClientProjection(options = {}) {
  const readScopeToken=captureCloudReadScope();
  await validateUser();
  assertCloudReadScope(readScopeToken);
  if (!navigator.onLine)
    return {
      checked: false,
      repaired: false,
      reason: "offline",
      documentsRead: 0,
    };
  const businessId = activeBusinessId(),
    pullState = readPullState(),
    keys = clientProjectionKeys(businessId),
    localClients = sourceItems(DB.carregar(), "clients").filter(
      (item) => !item.deletedAt && item.active !== false,
    ),
    epochCurrent = Number(pullState[keys.epoch] || 0),
    previousRemoteCount = Number(pullState[keys.remoteCount] ?? -1),
    expectedLocalCount = Number(pullState[keys.projectedCount] ?? -1),
    epochRequired = epochCurrent !== CLIENT_PROJECTION_EPOCH,
    checkDue = projectionCheckDue(pullState[keys.checkedAt]),
    force = Boolean(options.force);
  if (!force && !epochRequired && !checkDue) {
    const result = {
      checked: false,
      repaired: false,
      reason: "ttl",
      epoch: CLIENT_PROJECTION_EPOCH,
      localCount: localClients.length,
      documentsRead: 0,
    };
    state.clientProjection = result;
    return result;
  }
  let remoteCount = null;
  if (!epochRequired || force)
    remoteCount = await repositories.clients.countFromServer();
  assertCloudReadScope(readScopeToken);
  rememberSnapshotMetadata(
    "clients:count",
    repositories.clients.getLastReadMetadata?.(),
  );
  const needsRepair =
    force ||
    epochRequired ||
    Number(remoteCount) !== previousRemoteCount ||
    localClients.length < expectedLocalCount;
  let documents = [],
    changed = 0,
    projectedCount = expectedLocalCount;
  if (needsRepair) {
    documents = await repositories.clients.listAllPaged(200);
    assertCloudReadScope(readScopeToken);
    const metadata = repositories.clients.getLastReadMetadata?.();
    rememberSnapshotMetadata("clients", metadata);
    rememberCanonicalClients(documents, metadata);
    changed = applyCloudCollection("clients", documents, {
      authoritative: true,
    });
    remoteCount = documents.length;
    projectedCount = documents.filter(
      (item) => !item.deletedAt && item.active !== false,
    ).length;
    pullState[`${businessId}:clients`] = newestTimestamp(documents) || "";
  }
  pullState[keys.epoch] = CLIENT_PROJECTION_EPOCH;
  pullState[keys.checkedAt] = now();
  pullState[keys.remoteCount] = Number(remoteCount ?? localClients.length);
  pullState[keys.projectedCount] = Number(
    projectedCount >= 0 ? projectedCount : localClients.length,
  );
  writePullState(pullState);
  state.cloudCounts.clients = Number(
    projectedCount >= 0 ? projectedCount : localClients.length,
  );
  const result = {
    checked: true,
    repaired: needsRepair,
    reason: epochRequired
      ? "projection-epoch"
      : needsRepair
        ? "count-mismatch"
        : "count-match",
    epoch: CLIENT_PROJECTION_EPOCH,
    localCountBefore: localClients.length,
    remoteCount: Number(remoteCount ?? localClients.length),
    projectedCount: Number(
      projectedCount >= 0 ? projectedCount : localClients.length,
    ),
    changed,
    documentsRead: documents.length + (epochRequired && !force ? 0 : 1),
    pendingClientIds: pendingIds("clients").size,
  };
  state.clientProjection = result;
  emit({
    clientProjection: result,
    cloudCounts: { ...state.cloudCounts },
    snapshotMetadata: { ...state.snapshotMetadata },
  });
  return result;
}
async function readCanonicalClient(clientId, options = {}) {
  const readScopeToken=captureCloudReadScope();
  const id = String(clientId || "").trim();
  if (!id)
    throw Object.assign(new Error("CustomerId não informado."), {
      code: "invalid-argument",
      stage: "customer-id",
    });
  if (!currentUser)
    throw Object.assign(new Error("Usuário não autenticado."), {
      code: "unauthenticated",
      stage: "session",
    });
  if (!canPullSource("clients"))
    throw Object.assign(new Error("Sem permissão para ler clientes."), {
      code: "permission-denied",
      stage: "permission",
    });
  const businessId = activeBusinessId(),
    path = `businesses/${businessId}/clients/${id}`,
    localClient = (DB.carregar().clientes || []).find(
      (item) => String(item.id) === id,
    );
  if (pendingIds("clients").has(id))
    throw Object.assign(
      new Error("O cliente possui uma alteração local aguardando sincronização."),
      { code: "pending-client-write", stage: "pending-write", path, businessId, customerId: id },
    );
  const confirmed = !options.force && recentCanonicalClientSnapshot(businessId, id, localClient);
  if (confirmed) {
    console.info("[CHARGE] cloud path/query", {
      businessId,
      customerId: id,
      path,
      query: "recent-server-snapshot",
    });
    console.info("[CHARGE] response", {
      exists: true,
      source: "recent-server-snapshot",
      fromCache: false,
    });
    return {
      client: localClient,
      confirmation: { ...confirmed, path, fromCache: false },
    };
  }
  if (!navigator.onLine)
    throw Object.assign(
      new Error("Não há snapshot recente confirmado pelo servidor."),
      { code: "offline-unconfirmed", stage: "offline", path, businessId, customerId: id },
    );
  console.info("[CHARGE] cloud path/query", {
    businessId,
    customerId: id,
    path,
    query: "getDocFromServer",
  });
  try {
    await validateUser();
    assertCloudReadScope(readScopeToken);
  } catch (error) {
    error.stage ||= "session-validation";
    error.path ||= path;
    error.businessId ||= businessId;
    error.customerId ||= id;
    throw error;
  }
  let snapshot;
  try {
    snapshot = await readOperationalDocument('clients',id);
    assertCloudReadScope(readScopeToken);
  } catch (error) {
    error.stage ||= "client-document-read";
    error.path ||= path;
    error.businessId ||= businessId;
    error.customerId ||= id;
    throw error;
  }
  console.info("[CHARGE] response", {
    exists: snapshot.exists(),
    source: "server-document",
    fromCache: Boolean(snapshot.metadata?.fromCache),
  });
  if (!snapshot.exists())
    throw Object.assign(new Error("Cliente não encontrado na nuvem."), {
      code: "not-found",
      stage: "client-document-read",
      path,
      businessId,
      customerId: id,
    });
  const remote = normalizeFirestoreData({ id: snapshot.id, ...snapshot.data() }),
    balance = Number(remote.saldo);
  if (remote.businessId && String(remote.businessId) !== businessId)
    throw Object.assign(new Error("BusinessId do cliente não corresponde à empresa atual."), {
      code: "business-mismatch",
      stage: "client-document-validate",
      path,
      businessId,
      customerId: id,
    });
  if (!Number.isFinite(balance))
    throw Object.assign(new Error("O cliente não possui saldo canônico válido."), {
      code: "canonical-balance-missing",
      stage: "client-document-validate",
      path,
      businessId,
      customerId: id,
    });
  const metadata = {
    collection: "clients",
    source: "server",
    fromCache: Boolean(snapshot.metadata?.fromCache),
    hasPendingWrites: Boolean(snapshot.metadata?.hasPendingWrites),
    documents: 1,
    readAt: now(),
  };
  if (activeBusinessId() !== businessId || !canPullSource("clients") || pendingIds("clients").has(id))
    throw Object.assign(new Error("A sessão ou o cliente mudou durante a confirmação."), { code: "pending-client-write", stage: "canonical-read-race" });
  if (metadata.fromCache || metadata.hasPendingWrites)
    throw Object.assign(new Error("O servidor não confirmou este saldo."), { code: "offline-unconfirmed", stage: "canonical-metadata" });
  rememberSnapshotMetadata("clients:charge-confirmation", metadata);
  rememberCanonicalClients([remote], metadata);
  if (options.persistProjection !== false) applyCloudCollection("clients", [remote], { authoritative: true });
  const canonical = (DB.carregar().clientes || []).find(
    (item) => String(item.id) === id,
  );
  return {
    client: options.persistProjection === false ? remote : canonical || remote,
    confirmation: {
      businessId,
      clientId: id,
      balance: roundedMoney(balance),
      financialVersion: financialVersionOf(remote),
      updatedAt: remote.updatedAt || remote.atualizadoEm || "",
      readAt: metadata.readAt,
      source: "server-document",
      path,
      fromCache: false,
    },
  };
}
// Operational progress stays in IndexedDB. Only explicit confirmations reach Firestore.
async function publishConfirmedMessage(event) {
  const session = await validateUser(), businessId = activeBusinessId();
  const assertAccess = () => {
    if (event.businessId !== businessId || activeBusinessId() !== businessId ||
        event.actorUid !== session.user.uid || currentUser?.uid !== session.user.uid)
      throw Object.assign(new Error("A conta da sequência mudou."), { code: "permission-denied" });
    if (!window.Mensagens?.canSend?.())
      throw Object.assign(new Error("Seu acesso não permite registrar mensagens."), { code: "permission-denied" });
  };
  assertAccess();
  if (event.status !== "sent_confirmed" || event.confirmedByUser !== true || !event.sequenceId ||
      !event.id || !event.operationId || !event.customerId || !Number.isFinite(Date.parse(event.sentAt)))
    throw Object.assign(new Error("Confirmação de envio inválida."), { code: "invalid-argument" });
  const reference = doc(db, "businesses", businessId, "messageHistory", event.id);
  const clientRef = doc(db, "businesses", businessId, "clients", event.customerId);
  await runTransaction(db, async transaction => {
    assertAccess();
    const prior = await transaction.get(reference);
    if (prior.exists()) {
      if (prior.data().operationId !== event.operationId || prior.data().customerId !== event.customerId)
        throw Object.assign(new Error("Identificador de envio já utilizado."), { code: "already-exists" });
      if (prior.data().status === 'sent_confirmed') return;
      if (event.legacyEventId !== event.id || prior.data().status !== 'opened_whatsapp' || prior.data().sequenceId !== event.sequenceId)
        throw Object.assign(new Error("Este evento não pode ser confirmado pela sequência."), { code: "failed-precondition" });
    }
    const clientSnapshot = event.type === "charge" ? await transaction.get(clientRef) : null;
    assertAccess();
    if (clientSnapshot && !clientSnapshot.exists())
      throw Object.assign(new Error("Cliente não encontrado na nuvem."), { code: "not-found" });
    transaction.set(reference, sanitizeForFirestore(event));
    if (clientSnapshot) {
      // Never write saldo, sales, payments, or updatedAt of the financial projection.
      const previous = normalizeFirestoreData(clientSnapshot.data());
      if (!previous.lastChargeAt || Date.parse(previous.lastChargeAt) <= Date.parse(event.sentAt))
        transaction.update(clientRef, { businessId, lastChargeAt: event.sentAt, lastChargeMessageId: event.id });
      transaction.set(doc(db, "businesses", businessId, "charges", event.legacyChargeId || event.id), sanitizeForFirestore({
        ...event, id: event.legacyChargeId || event.id, messageId: event.id, clienteId: event.customerId, clienteNome: event.clientName,
        valorCobrado: event.amountAtSend, mensagem: event.finalMessage, data: event.sentAt
      }));
    }
  });
  if (activeBusinessId() === businessId && currentUser?.uid === session.user.uid)
    await safePublishSyncSignal(event.type === 'charge' ? ['messageHistory', 'charges', 'clients'] : ['messageHistory']);
  return { id: event.id };
}
async function queryClientsPage(options = {}) {
  const readScopeToken=captureCloudReadScope();
  await validateUser();
  assertCloudReadScope(readScopeToken);
  const max = Math.min(50, Math.max(1, Number(options.limit || 20))),
    filter = String(options.filter || "todos"),
    sort = String(options.sort || "nomeAsc"),
    search = normalizeText(options.search || ""),
    phoneSearch = String(options.search || "").replace(/\D/g, ""),
    unsupported = new Set(["nunca", "pagamento"]);
  if (unsupported.has(filter))
    return { items: [], cursor: null, hasMore: false, unsupported: true };
  const filters = [];
  if (filter === "debito") filters.push({ field: "saldo", operator: "<", value: 0 });
  if (filter === "credito") filters.push({ field: "saldo", operator: ">", value: 0 });
  if (filter === "zero") filters.push({ field: "saldo", operator: "==", value: 0 });
  if (filter === "semTelefone")
    filters.push({ field: "telefoneNormalizado", operator: "==", value: "" });
  let orders;
  if (search || phoneSearch) {
    if (filter !== "todos")
      return { items: [], cursor: null, hasMore: false, unsupported: true };
    const field = phoneSearch ? "telefoneNormalizado" : "nomeNormalizado";
    orders = [{ field, direction: "asc" }];
    const result = await repositories.clients.listQueryPage({
      filters: [],
      orders,
      prefix: phoneSearch || search,
      cursor: options.cursor || null,
      max,
    });
    assertCloudReadScope(readScopeToken);
    rememberCanonicalClients(result.items, result.metadata);
    applyCloudCollection("clients", result.items, {
      authoritative: true,
      notify: false,
    });
    rememberSnapshotMetadata("clients", result.metadata);
    return {
      ...result,
      queryField: field,
      pendingClientIds: [...pendingIds("clients")],
    };
  }
  const sortMap = {
    maiorDebito: [{ field: "saldo", direction: "asc" }],
    menorDebito: [{ field: "saldo", direction: "desc" }],
    nomeAsc: [{ field: "nomeNormalizado", direction: "asc" }],
    nomeDesc: [{ field: "nomeNormalizado", direction: "desc" }],
    compraRecente: [{ field: "ultimaCompra", direction: "desc" }],
    ultimaCompra: [{ field: "ultimaCompra", direction: "desc" }],
    cobrancaAntiga: [{ field: "lastChargeAt", direction: "asc" }],
    ultimaCobranca: [{ field: "lastChargeAt", direction: "desc" }],
    totalComprado: [{ field: "totalComprado", direction: "desc" }],
    quantidade: [{ field: "quantidadeVendas", direction: "desc" }],
  };
  orders = sortMap[sort] || sortMap.nomeAsc;
  if (["debito", "credito"].includes(filter) && orders[0]?.field !== "saldo")
    orders = [{ field: "saldo", direction: filter === "debito" ? "asc" : "desc" }];
  if (filter === "semTelefone")
    orders = [{ field: "telefoneNormalizado", direction: "asc" }];
  const result = await repositories.clients.listQueryPage({
    filters,
    orders,
    cursor: options.cursor || null,
    max,
  });
  assertCloudReadScope(readScopeToken);
  rememberCanonicalClients(result.items, result.metadata);
  applyCloudCollection("clients", result.items, {
    authoritative: true,
    notify: false,
  });
  rememberSnapshotMetadata("clients", result.metadata);
  return { ...result, pendingClientIds: [...pendingIds("clients")] };
}
async function queryCustomerSubscriptions(options = {}) {
  const spaceView = options.spaceView === true;
  const scope = captureCloudReadScope(spaceView);
  const empty = () => options.page === true ? {items:[],cursor:null,hasMore:false} : [];
  await validateUser();
  assertCloudReadScope(scope, spaceView);
  if(window.OperationalReadPolicy?.restricted?.()){
    if(!options.clientId)throw Error('Selecione o cliente para consultar sua vigência atual. Indicadores de renovações anteriores exigem histórico autorizado.');
    const rows=(await prepareOperationalCustomer(String(options.clientId),'checkout'))?.customerSubscriptions||[];
    const items=options.subscriptionId?rows.filter(row=>row.id===options.subscriptionId):rows;
    return options.page === true ? {items,cursor:null,hasMore:false} : items;
  }
  const clientId = String(options.clientId || "").trim(),
    productId = String(options.productId || "").trim(),
    status = String(options.status || "").trim(),
    lastRenewedFrom = options.lastRenewedFrom
      ? new Date(options.lastRenewedFrom).toISOString()
      : "",
    max = Math.min(50, Math.max(1, Number(options.limit || 20))),
    filters = [];
  if (options.subscriptionId) {
    if (!clientId || !spaceView) throw Error("Informe o cliente e o espaço da renovação.");
    const snapshot = await readOperationalDocument("customerSubscriptions", options.subscriptionId);
    assertCloudReadScope(scope, spaceView);
    const item = snapshot.exists() ? cleanCloudItem({ ...snapshot.data(), id: snapshot.id }) : null;
    if (!item || item.clientId !== clientId || item.deletedAt || !window.SpaceContext?.showsRenewal?.(item)) return [];
    applyCloudCollection("customerSubscriptions", [item], { authoritative: false });
    return [item];
  }
  if (!clientId && !status && !lastRenewedFrom)
    throw Error("Informe um cliente, status ou período de renovação.");
  if (clientId) filters.push({ field: "clientId", operator: "==", value: clientId });
  if (productId) filters.push({ field: "productId", operator: "==", value: productId });
  if (status) filters.push({ field: "status", operator: "==", value: status });
  if(spaceView&&window.SpaceContext?.scopesCustomers?.()&&renewalReadSpaces()!==null){
    const spaceId=window.SpaceContext.activeId();
    if(!renewalReadSpaces().includes(spaceId))return empty();
    filters.push({field:"spaceId",operator:"==",value:spaceId});
  }
  if (lastRenewedFrom) filters.push({ field: "lastRenewedAt", operator: ">=", value: lastRenewedFrom });
  if (options.from) filters.push({ field: "expiresAt", operator: ">=", value: new Date(options.from).toISOString() });
  if (options.to) filters.push({ field: "expiresAt", operator: "<=", value: new Date(options.to).toISOString() });
  const result = await repositories.customerSubscriptions.listQueryPage({
    filters,
    orders: [{ field: lastRenewedFrom ? "lastRenewedAt" : "expiresAt", direction: options.direction === "asc" ? "asc" : "desc" }],
    max,
    includeInactive: true,
    cursor: options.page === true ? options.cursor || null : null,
  });
  assertCloudReadScope(scope, spaceView);
  const context = window.SpaceContext;
  const items = spaceView && context?.scopesCustomers?.()
    ? result.items.filter(item => context.showsRenewal(item) || context.showsUnassignedRenewal(item))
    : result.items;
  applyCloudCollection("customerSubscriptions", items, { authoritative: false });
  // Renovações screen pages through a status with the Firestore cursor; other callers keep the array.
  return options.page === true ? { items, cursor: result.cursor || null, hasMore: Boolean(result.hasMore) } : items;
}
// Renovações: today's confirmed reminders from any device (existing messageHistory, read-only).
// Single-field range on sentAt (automatic index); type is filtered here. At most 200 records.
async function queryMessageHistorySince(since, { pages = 4 } = {}) {
  const scope = captureCloudReadScope();
  await validateUser();
  assertCloudReadScope(scope);
  if (!canPullSource("messageHistory")) return [];
  const value = new Date(since).toISOString(), items = [];
  let cursor = null;
  for (let page = 0; page < pages; page += 1) {
    const result = await repositories.messageHistory.listQueryPage({ filters: [{ field: "sentAt", operator: ">=", value }],
      orders: [{ field: "sentAt", direction: "desc" }], max: 50, cursor, includeInactive: true });
    assertCloudReadScope(scope);
    items.push(...result.items);
    if (!result.hasMore || !result.cursor) break;
    cursor = result.cursor;
  }
  applyCloudCollection("messageHistory", items, { authoritative: false });
  return items;
}
// Without an argument: the active space (existing callers). With spaceId: one of the
// spaces this member may operate (Renovações "Todos os espaços"); anything else reads nothing.
async function queryRenewalsForSpace(spaceId = null) {
  const scope = captureCloudReadScope();
  await validateUser();
  assertCloudReadScope(scope);
  const context = window.SpaceContext, id = spaceId ? String(spaceId) : context?.activeId?.();
  if (!id || !context.scopesCustomers() || !canPullSource("customerSubscriptions") ||
      window.OperationalReadPolicy?.restricted?.() || window.TeamAccess?.canRoute?.("clientes") === false) return [];
  if (spaceId && !(context.customerSpaces?.() || []).some(space => space.id === id)) return [];
  const authorized = renewalReadSpaces();
  if (authorized !== null && !authorized.includes(id)) return [];
  const belongs = spaceId ? item => context.recordSpace(item) === id : item => context.showsRenewal(item);
  const repository = repositories.customerSubscriptions;
  const fields = authorized === null ? ["spaceId", "financialSpaceId"] : ["spaceId"];
  const groups = await Promise.all(fields.map(field => repository.listWherePaged(field, id)));
  assertCloudReadScope(scope);
  const items = [...new Map(groups.flat().filter(item => !item.deletedAt && belongs(item))
    .map(item => [item.id, item])).values()];
  applyCloudCollection("customerSubscriptions", items, { authoritative: false });
  return items;
}
async function queryAllClientsForAction(options = {}) {
  const items = [];
  let cursor = null,
    hasMore = true,
    documentsRead = 0,
    pages = 0;
  while (hasMore && pages < 200) {
    const result = await queryClientsPage({
      search: options.search || "",
      filter: "todos",
      sort: "nomeAsc",
      limit: 50,
      cursor,
    });
    if (result.unsupported) break;
    items.push(...result.items);
    documentsRead += Number(result.documentsRead || result.items.length);
    hasMore = Boolean(result.hasMore);
    cursor = result.cursor || null;
    pages += 1;
    if (hasMore && !cursor) break;
  }
  return {
    items: [...new Map(items.map((item) => [item.id, item])).values()],
    documentsRead,
    pages,
    complete: !hasMore,
  };
}
async function queryClientsByInactivity(options = {}) {
  await validateUser();
  const days = Math.max(1, Number(options.days || 30)),
    cutoff =
      options.cutoff ||
      window.CustomerMetricsService?.inactivityCutoff?.(days, options.now || new Date());
  if (!cutoff)
    throw Object.assign(new Error("Não foi possível calcular a data-limite do segmento."), {
      code: "invalid-argument",
    });
  const items = [];
  let cursor = null,
    hasMore = true,
    documentsRead = 0,
    pages = 0;
  while (hasMore && pages < 200) {
    const result = await repositories.clients.listQueryPage({
      filters: [{ field: "ultimaCompra", operator: "<=", value: cutoff }],
      orders: [{ field: "ultimaCompra", direction: "desc" }],
      cursor,
      max: 50,
      includeInactive: true,
    });
    items.push(...result.items);
    documentsRead += Number(result.documentsRead || result.items.length);
    hasMore = Boolean(result.hasMore);
    cursor = result.cursor || null;
    pages += 1;
    if (hasMore && !cursor) break;
  }
  const unique = [...new Map(items.map((item) => [item.id, item])).values()];
  applyCloudCollection("clients", unique, { authoritative: false });
  return {
    items: unique,
    cutoff,
    days,
    documentsRead,
    pages,
    complete: !hasMore,
  };
}
async function loadProductVariants(parentProductId, options = {}) {
  const parentId = String(parentProductId || "").trim();
  if (!parentId) return [];
  await validateUser();
  const documents = await repositories.productVariants.listWhere(
    "parentProductId",
    parentId,
    Math.min(100, Math.max(1, Number(options.limit || 50))),
    { force: Boolean(options.force) },
  );
  applyCloudCollection("productVariants", documents);
  return documents;
}
async function findProductVariantByBarcode(barcode) {
  const normalized = String(barcode || "").replace(/\s/g, "");
  if (!normalized) return [];
  await validateUser();
  const documents = await repositories.productVariants.listWhere(
    "barcode",
    normalized,
    3,
    { force: true },
  );
  applyCloudCollection("productVariants", documents);
  return documents;
}
function financialLedgerEntry(name, item = {}) {
  if (item.deletedAt || item.active === false) return null;
  const customerId = String(item.clienteId || item.customerId || ""),
    sourceDocumentId = String(item.id || ""),
    operationId = financialKey(item) || sourceDocumentId;
  if (!customerId || !sourceDocumentId || !operationId) return null;
  let type = "",
    amount = 0,
    before = Number.NaN,
    after = Number.NaN;
  if (name === "sales" && (String(item.status || "") === "fiado" ||
    String(item.formaPagamento || "") === "fiado")) {
    type = "credit_sale";
    amount = Math.abs(
      roundedMoney(item.valorFinal ?? item.valorTotal ?? item.amount),
    );
    before = roundedMoney(item.saldoAnterior);
    after = Number.isFinite(Number(item.saldoAtual))
      ? roundedMoney(item.saldoAtual)
      : roundedMoney(before - amount);
  } else if (name === "payments") {
    type = "payment_received";
    amount = Math.abs(roundedMoney(item.valor ?? item.amount));
    before = roundedMoney(item.saldoAnterior);
    after = Number.isFinite(Number(item.saldoNovo))
      ? roundedMoney(item.saldoNovo)
      : roundedMoney(before + amount);
  } else if (name === "balanceAdjustments") {
    type = item.subtipo==='pagamento_duplicado_revertido'&&item.duplicatePaymentId
      ? "payment_reversal" : "balance_adjustment";
    before = roundedMoney(item.saldoAnterior);
    after = roundedMoney(item.saldoNovo);
    amount = Math.abs(roundedMoney(after - before));
  }
  if (
    !type ||
    !amount ||
    !Number.isFinite(before) ||
    !Number.isFinite(after)
  )
    return null;
  return {
    customerId,
    sourceCollection: type==='payment_reversal'?"payments":name,
    sourceDocumentId: type==='payment_reversal'?String(item.duplicatePaymentId):sourceDocumentId,
    operationId,
    effectId: balanceEffectId(type, type==='payment_reversal'?String(item.duplicatePaymentId):sourceDocumentId),
    type,
    amount,
    balanceDelta: roundedMoney(after - before),
    before,
    after,
    date: item.data || item.createdAt || item.criadoEm || "",
    sourceChecksum: checksumValue(item),
  };
}
const sameMoney = (left, right) =>
  Math.abs(roundedMoney(left) - roundedMoney(right)) < 0.005;
function buildFinancialBalanceAudit(raw, effectItems = []) {
  const clients = new Map(
      (raw.clients?.remoteItems || []).map((item) => [String(item.id), item]),
    ),
    effects = new Set(effectItems.map((item) => String(item.id || ""))),
    eventsByClient = new Map();
  for (const name of ["sales", "payments", "balanceAdjustments"])
    for (const item of raw[name]?.remoteItems || []) {
      const event = financialLedgerEntry(name, item);
      if (!event) continue;
      if (!eventsByClient.has(event.customerId))
        eventsByClient.set(event.customerId, []);
      eventsByClient.get(event.customerId).push(event);
    }
  const divergent = [],
    safeRepairs = [],
    effectBackfills = [],
    unsafe = [];
  let actualOpenDebt = 0,
    expectedOpenDebt = 0,
    ledgerEvents = 0;
  for (const [clientId, client] of clients) {
    const events = (eventsByClient.get(clientId) || []).sort((left, right) =>
        `${left.date}|${left.sourceDocumentId}`.localeCompare(
          `${right.date}|${right.sourceDocumentId}`,
        ),
      ),
      actual = roundedMoney(client.saldo || 0),
      expected = events.length ? events.at(-1).after : actual;
    ledgerEvents += events.length;
    actualOpenDebt += Math.abs(Math.min(0, actual));
    expectedOpenDebt += Math.abs(Math.min(0, expected));
    if (sameMoney(actual, expected)) {
      const latest = events.at(-1);
      if (latest && !effects.has(latest.effectId))
        effectBackfills.push({
          clientId,
          actualBalance: actual,
          expectedBalance: actual,
          difference: 0,
          latestOperationId: latest.operationId,
          latestOperationAt: latest.date,
          clientChecksum: checksumValue(client),
          status: "safe_effect_backfill",
          balanceAlreadyApplied: true,
          missingEffects: [{ ...latest }],
        });
      continue;
    }
    let start = -1;
    for (let index = events.length - 1; index >= 0; index--) {
      if (!sameMoney(events[index].before, actual)) continue;
      const chain = events.slice(index),
        continuous = chain.every(
          (event, position) =>
            position === 0 || sameMoney(event.before, chain[position - 1].after),
        ),
        effectsMissing = chain.every((event) => !effects.has(event.effectId));
      if (continuous && effectsMissing) {
        start = index;
        break;
      }
    }
    const row = {
      clientId,
      actualBalance: actual,
      expectedBalance: expected,
      difference: roundedMoney(expected - actual),
      latestOperationId: events.at(-1)?.operationId || "",
      latestOperationAt: events.at(-1)?.date || "",
      clientChecksum: checksumValue(client),
      status: start >= 0 ? "safe_missing_effects" : "manual_review",
      missingEffects:
        start >= 0
          ? events.slice(start).map((event) => ({ ...event }))
          : [],
    };
    divergent.push(row);
    (start >= 0 ? safeRepairs : unsafe).push(row);
  }
  return {
    generatedAt: now(),
    clientsChecked: clients.size,
    ledgerEvents,
    effectsConfirmed: effects.size,
    divergentCount: divergent.length,
    safeCount: safeRepairs.length + effectBackfills.length,
    safeBalanceCount: safeRepairs.length,
    effectBackfillCount: effectBackfills.length,
    unsafeCount: unsafe.length,
    actualOpenDebt: roundedMoney(actualOpenDebt),
    expectedOpenDebt: roundedMoney(expectedOpenDebt),
    openDebtDifference: roundedMoney(expectedOpenDebt - actualOpenDebt),
    divergent,
    safeRepairs,
    effectBackfills,
    unsafe,
  };
}
async function compareDeviceWithCloud(options = {}) {
  const generation=syncSessionGeneration,uid=currentUser?.uid,scope=namespace();
  const current=()=>generation===syncSessionGeneration&&uid===currentUser?.uid&&uid===auth.currentUser?.uid&&scope===namespace();
  state.integrityStatus = "checking";
  state.integrityFailure = null;
  try {
    const result = await syncStep("orphan_comparison", () => performDeviceComparison(options), {service: "Firestore"});
    await DB.flush?.();
    if(!current())throw Object.assign(Error('A sessão da auditoria foi substituída.'),{code:'sync-session-retired'});
    emit({integrityStatus: "completed", integrityFailure: null});
    return result;
  } catch (error) {
    if(!current())throw error;
    console.error("[SYNC INTEGRITY ERROR]", error.syncDetail);
    // The optional audit must not rewrite the result/timestamp of data transfer.
    emit({integrityStatus: "failed", integrityFailure: error.syncDetail});
    throw error;
  }
}
async function performDeviceComparison(options = {}) {
  await validateUser();
  if (!navigator.onLine)
    throw Object.assign(new Error("A comparação precisa de conexão com a internet."), {
      code: "network-request-failed",
    });
  const businessId = activeBusinessId(),
    generation=syncSessionGeneration,uid=currentUser?.uid,scope=namespace(),
    assertAuditSession=()=>{if(generation!==syncSessionGeneration||uid!==currentUser?.uid||uid!==auth.currentUser?.uid||businessId!==activeBusinessId()||scope!==namespace())throw Object.assign(Error('A sessão da auditoria foi substituída.'),{code:'sync-session-retired'});},
    allowed=name=>typeof window.TeamAccess?.has==='function'&&canPullSource(name)===true,
    data = DB.carregar(),
    queue = readQueue(),
    collections = {},
    raw = {},skippedCollections=[],
    prefetchedEntries=options.prefetched?.businessId===businessId&&options.prefetched.sessionScope===scope?options.prefetched.entries:[];
  const protectedNames={products:'productFinancials',productVariants:'variantFinancials',sales:'saleFinancials'},projections={};
  // Declared elsewhere in this module; absent only when the audit runs in isolation.
  const setAside=typeof withoutArchivedFiado==='function'?withoutArchivedFiado:(name,items)=>items||[],
    isArchived=typeof archivedFiadoAuditItem==='function'?archivedFiadoAuditItem:()=>false;
  const archivedLegacy={},archivedSales=new Set((data.vendas||[]).filter(sale=>isArchived('sales',sale,new Set())).map(sale=>String(sale.id)));
  // V242.40: storage.normalize fills a sale's missing clienteNome from this list.
  const auditClientNames=new Map((data.clientes||[]).map(client=>[String(client.id),client.nome])),auditClientName=id=>auditClientNames.get(String(id||''))||'';
  for(const [publicName,name] of Object.entries(protectedNames)){
    assertAuditSession();
    if(!allowed(name)||window.OperationalReadPolicy?.handles?.(name)){skippedCollections.push({name,reason:'operational_projection_scope'});continue;}
    const prefetched=prefetchedEntries.find(entry=>entry.name===name);
    const remoteItems=setAside(name,prefetched?prefetched.documents:await syncStep('orphan_comparison',()=>repositories[name].listAllPaged(200),{service:'Firestore',collection:name,businessId,request:'listAllPaged'}),archivedSales,{});
    assertAuditSession();
    const localItems=setAside(name,sourceItems(data,name),archivedSales,archivedLegacy);
    projections[publicName]={localFinancial:new Map(localItems.map(x=>[String(x.id),x])),remoteFinancial:new Map(remoteItems.map(x=>[String(x.id),x]))};
    raw[name]={localItems,remoteItems};
    collections[name]=classifyCollectionAudit(name,localItems,remoteItems,queue);
  }
  for (const name of AUDIT_NAMES) {
    assertAuditSession();
    if(!allowed(name)||window.OperationalReadPolicy?.handles?.(name)){skippedCollections.push({name,reason:'operational_projection_scope'});continue;}
    const localItems = setAside(name, sourceItems(data, name), archivedSales, archivedLegacy),
      remoteItems = setAside(name, prefetchedEntries.some(entry => entry.name === name)
        ? prefetchedEntries.find(entry => entry.name === name).documents
        : await syncStep("orphan_comparison", () => repositories[name].listAllPaged(200), {service: "Firestore", collection: name, businessId, request: "listAllPaged"}), archivedSales, {});
    assertAuditSession();
    raw[name] = { localItems, remoteItems };
    collections[name] = classifyCollectionAudit(
      name,
      localItems,
      remoteItems,
      queue,
      name === "sales" ? { ...(projections[name] || {}), clientName: auditClientName } : projections[name],
    );
  }
  markOrphanProjections(collections, raw);
  let residueAdopted = [];
  if (typeof adoptResolvedResidue === "function") {
    assertAuditSession();
    try { residueAdopted = adoptResolvedResidue(collections, raw); } catch (error) { console.warn("[Residue adoption]", error?.message || error); }
  }
  // A ledger audit needs all its sources. Missing authorization is not an empty
  // ledger, a zero balance, a remote absence, or permission to repair anything.
  const financialCompanyScope=window.BusinessContext?.get?.();
  const fullFinancialScope=financialCompanyScope?.role==='owner'||financialCompanyScope?.spaceAccess==='all';
  const financialAudited=fullFinancialScope&&allowed('payments')&&['clients','sales','payments','balanceAdjustments'].every(name=>Boolean(raw[name]));
  const remoteFinancialEffects = financialAudited
      ? await syncStep("orphan_comparison", () => financialEffectsRepository.listAllPaged(200), {service: "Firestore", collection: "balanceEvents", businessId, request: "listAllPaged"})
      : [];
  assertAuditSession();
  if(!financialAudited)skippedCollections.push({name:'balanceEvents',reason:allowed('payments')?!fullFinancialScope?'partial_space_scope':'incomplete_authorized_sources':'permission_scope'});
  const balanceAudit = financialAudited?buildFinancialBalanceAudit(raw, remoteFinancialEffects):null;
  const balanceScope=financialAudited?window.IntegrityAudit.balanceScope(data.clientes,raw.clients.remoteItems):null,
    localBalance = financialAudited?(data.clientes || []).reduce(
      (total, client) => total + Number(client.saldo || 0),
      0,
    ):null,
    remoteBalance = financialAudited?raw.clients.remoteItems.reduce(
      (total, client) => total + Number(client.saldo || 0),
      0,
    ):null,
    summarize = (names) => {
      names=names.filter(name=>collections[name]);
      return {
      status:names.length?'audited':'not_audited',
      local: names.reduce(
        (total, name) => total + collections[name].localTotal,
        0,
      ),
      remote: names.reduce(
        (total, name) => total + collections[name].remoteTotal,
        0,
      ),
      onlyLocal: names.reduce(
        (total, name) => total + collections[name].onlyLocal.length,
        0,
      ),
      onlyRemote: names.reduce(
        (total, name) => total + collections[name].onlyRemote.length,
        0,
      ),
      divergent: names.reduce(
        (total, name) => total + collections[name].divergent.length,
        0,
      ),
      equal: names.reduce(
        (total, name) => total + collections[name].equal.length,
        0,
      ),
    };},
    report = {
      generatedAt: now(),
      businessId,
      deviceId: deviceId(),
      collections,
      auditScope:{auditedCollections:Object.keys(collections),skippedCollections,financialAudited,archivedLegacyFiado:archivedLegacy},
      products: summarize(["products", "productVariants"]),
      clients: summarize(["clients"]),
      financial: financialAudited?{
        ...summarize(["sales", "payments", "balanceAdjustments"]),
        localBalance:balanceScope.localActiveBalance,
        remoteBalance:balanceScope.remoteActiveBalance,
        balanceDifference: Number((balanceScope.localActiveBalance-balanceScope.remoteActiveBalance).toFixed(2)),
        localBalanceIncludingHistory:localBalance,
        remoteBalanceIncludingHistory:remoteBalance,
        balanceDifferenceIncludingHistory:Number((localBalance-remoteBalance).toFixed(2)),
        balanceScope,
        balanceContributions: window.IntegrityAudit.balanceContributions(data.clientes,raw.clients.remoteItems),
        possibleDuplicates: [
          ...collections.sales.possibleDuplicates.local,
          ...collections.payments.possibleDuplicates.local,
          ...collections.balanceAdjustments.possibleDuplicates.local,
          ...collections.sales.possibleDuplicates.remote,
          ...collections.payments.possibleDuplicates.remote,
          ...collections.balanceAdjustments.possibleDuplicates.remote,
        ],
        balanceAudit,
      }:{status:'not_audited',reason:allowed('payments')&&!fullFinancialScope?'partial_space_scope':allowed('payments')?'incomplete_authorized_sources':'permission_scope',message:allowed('payments')&&!fullFinancialScope?'Reconciliação financeira global não auditada: este perfil acessa apenas alguns espaços.':'Financeiro não auditado neste perfil'},
      queue: queueCounts(),
      integrity: window.IntegrityAudit.severity(collections,balanceAudit),
      fixtureCleanup: data.localFixtureCleanup || null,
      residueAdopted,
    };
  lastDataAuditRaw = {
    businessId,
    generatedAt: report.generatedAt,
    raw,
    remoteFinancialEffects,
    report,
  };
  try {
    localStorage.setItem(knownOrphanKey(), JSON.stringify(
      (report.collections.sales?.onlyLocal||[]).map((item) => String(item.documentId))));
  } catch (error) { console.warn("[Only-local audit cache]", error?.message || error); }
  emit({ dataAudit: report });
  if (typeof persistRemoteSaleConfirmations === "function") {
    try { persistRemoteSaleConfirmations(); } catch (error) { console.warn("[Remote confirmation proof]", error?.message || error); }
  }
  updateQueueState();
  return report;
}
function queueOperationDiagnostic(item) {
  const classification=classifyQueueOperation(item);
  const sales = (item.payload?.writes || []).filter((write) => write.entityType === "sales"),
    cleanMessage = (value) => String(value || "").slice(0, 800)
      .replace(/https?:\/\/[^\s]+/gi, "[URL removida]")
      .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[e-mail removido]")
      .replace(/\bBearer\s+[^\s]+/gi, "Bearer [removido]")
      .replace(/\b(token|password|senha|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[removido]");
  return {
    businessId: String(item.businessId || ""),
    operationUserId: String(item.userId || ""),
    eventKind: String(item.payload?.eventKind || item.subtype || ""),
    lastAttemptAt: item.lastAttemptAt || null,
    lastErrorPath: item.lastErrorPath || null,
    lastErrorCode: String(item.lastErrorCode || ""),
    lastErrorMessage: cleanMessage(item.lastErrorMessage),
    ...globalThis.VeconiSyncRejection?.diagnosticFields?.(item),
    diagnostic: queueSettingsDiagnostic(item),
    lastErrorStage: item.lastErrorStage || null,
    lastErrorRequest: item.lastErrorRequest || null,
    transactionPaths: item.lastErrorPaths || [],
    ...classification,
    paymentReview: paymentQueueRequiresReview(item),
    paymentDependency: classification.reviewReason==='payment_financial_dependency',
    // Older queues did not persist the first failure. Never label creation or
    // the last attempt as the first failure, nor change the queue to export it.
    firstFailureAt: item.firstFailureAt || item.firstFailedAt || null,
    firstFailureRecorded: Boolean(item.firstFailureAt || item.firstFailedAt),
    sales: sales.map((write) => ({
      saleId: String(write.entityId || ""),
      operationId: String(write.data?.operationId || item.operationId || ""),
      businessId: String(write.data?.businessId || item.businessId || ""),
      spaceId: write.data?.spaceId || null,
      actorUid: write.data?.actorUid || null,
      actorRoleSnapshot: write.data?.actorRoleSnapshot || null,
    })),
  };
}
// Força-tarefa V242.10: one read-only classification feeds the Sync screen, the
// support exports and the recovery batch (js/sync-findings.js).
function syncFindings() {
  const finder = globalThis.SyncFindings;
  if (!finder?.build) return {schema: 0, compared: false, comparedAt: "", findings: [], counts: {}, byReason: {}, synced: []};
  const businessId = activeBusinessId(),
    audit = state.dataAudit && state.dataAudit.businessId === businessId ? state.dataAudit : null,
    raw = audit && lastDataAuditRaw && lastDataAuditRaw.businessId === businessId ? lastDataAuditRaw.raw : null,
    index = new Map(), localIndex = new Map();
  for (const [name, entry] of Object.entries(raw || {})) {
    index.set(name, new Map((entry.remoteItems || []).map((item) => [String(item.id), item])));
    localIndex.set(name, new Map((entry.localItems || []).map((item) => [String(item.id), item])));
  }
  let queue = [], retained = [], saleReport = [];
  try { queue = queueDiagnostics(); } catch { queue = []; }
  try { retained = typeof retainedClientBalances === "function" ? retainedClientBalances() : []; } catch { retained = []; }
  try { saleReport = audit ? onlyLocalSaleReport() : []; } catch { saleReport = []; }
  return finder.build({audit, queue, retained, saleReport, remoteById: (name, id) => index.get(name)?.get(String(id)) || null,
    localById: (name, id) => localIndex.get(name)?.get(String(id)) || null});
}
function lastServerConfirmation() {
  return state.lastSync || "";
}
// Support files never carry names, phones, e-mails, tokens or credentials; the
// backup is the owner's own full copy and is labelled as personal data.
async function supportExport(kind, options = {}) {
  const finder = globalThis.SyncFindings;
  if (!finder?.build) throw Object.assign(Error("A exportação desta versão não foi carregada. Atualize o aplicativo."), {code: "export-unavailable"});
  const businessId = activeBusinessId(), stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-"),
    findings = syncFindings(),
    meta = {appVersion: globalThis.VECONI_BUILD?.appVersion || globalThis.AdiFestaBuild?.appVersion || "", businessId, generatedAt: now(), lastServerConfirmation: lastServerConfirmation(), stateTitle: String(options.stateTitle || "")};
  if (kind === "summary") return {kind, content: finder.summaryText(findings, meta), filename: `resumo-sync-${businessId}-${stamp}.txt`, mime: "text/plain", personal: false};
  if (kind === "divergences") return {kind, content: finder.divergenceReport(findings, meta), filename: `divergencias-sync-${businessId}-${stamp}.json`, mime: "application/json", personal: false};
  if (kind === "backup") {
    if (window.TeamAccess && (!window.TeamAccess.has?.("settings.manage") || !window.TeamAccess.has?.("performance.history")))
      throw Object.assign(Error("Seu acesso não permite baixar o backup completo desta empresa."), {code: "permission-denied"});
    return {kind, content: DB.criarBackup(), filename: `backup-${businessId}-${stamp}.json`, mime: "application/json", personal: true};
  }
  const diagnostic = await exportLocalDiagnostic();
  return {kind: "diagnostic", content: finder.redact({...diagnostic, divergences: finder.divergenceReport(findings, meta)}), filename: `diagnostico-sync-${businessId}-${stamp}.json`, mime: "application/json", personal: false};
}
// Safe recovery, one by one or in batch. Revalidates against the server before
// deciding, skips anything the new comparison no longer proves, never sends the
// same operation twice in a batch, takes one backup before the first write, and
// stops when the session changes. Blocked originals are never part of a batch.
async function runSafeRecoveryBatch(keys = [], options = {}) {
  if (runSafeRecoveryBatch.active) throw Object.assign(Error("Uma recuperação já está em andamento neste aparelho."), {code: "recovery-batch-busy"});
  // Claimed before the first await: two taps cannot start two batches.
  const batch = runSafeRecoveryBatch.active = {backupId: null, startedAt: now()};
  try { await validateUser(); } catch (error) { if (runSafeRecoveryBatch.active === batch) runSafeRecoveryBatch.active = null; throw error; }
  if (!currentUser || readOnlyMode || !navigator.onLine) {
    if (runSafeRecoveryBatch.active === batch) runSafeRecoveryBatch.active = null;
    throw Object.assign(Error("A recuperação exige conexão e uma sessão ativa. Nada foi enviado."), {code: "unavailable"});
  }
  const generation = syncSessionGeneration, uid = currentUser.uid, businessId = activeBusinessId(),
    progress = typeof options.onProgress === "function" ? options.onProgress : () => {},
    assertCurrent = () => {
      if (generation !== syncSessionGeneration || uid !== currentUser?.uid || businessId !== activeBusinessId())
        throw Object.assign(Error("A sessão mudou durante a recuperação. Nada mais foi enviado."), {code: "sync-session-retired"});
    },
    wanted = new Set((Array.isArray(keys) ? keys : []).map(String)), results = [];
  try {
    await compareDeviceWithCloud();
    assertCurrent();
    const before = syncFindings(),
      plan = before.findings.filter((f) => f.kind === "recoverable" && (!wanted.size || wanted.has(f.key))),
      seen = new Set(), unique = [];
    for (const key of wanted)
      if (!plan.some((f) => f.key === key)) results.push({key, status: "no_longer_recoverable", message: "A nova comparação não confirmou esta recuperação. Nada foi enviado."});
    for (const f of plan) {
      const identity = f.operationId || `${f.entity}:${f.documentId}`;
      if (seen.has(identity)) { results.push({key: f.key, status: "skipped_duplicate", message: "Mesma operação já incluída neste lote."}); continue; }
      seen.add(identity); unique.push(f);
    }
    const total = unique.length, report = (f, status, message, extra = {}) => { results.push({key: f.key, action: f.action, entity: f.entity, documentId: f.documentId, operationId: f.operationId, status, message, ...extra}); progress({done: results.length, total, last: results[results.length - 1]}); };
    const queueWide = unique.filter((f) => f.action === "retry" || f.action === "check_receipt");
    if (queueWide.length) {
      try {
        await synchronizeNow({manualRetry: true});
        assertCurrent();
        const queue = readQueue();
        for (const f of queueWide) {
          const item = queue.find((row) => String(row.operationId) === String(f.operationId)), category = item ? classifyQueueOperation(item).category : "confirmed";
          if (category === "confirmed" || category === "resolved") report(f, "confirmed", "Confirmada pelo servidor.");
          else if (category === "error") report(f, "failed", String(item.lastErrorMessage || "A nuvem não confirmou.").slice(0, 240));
          else report(f, "still_pending", "Continua salva neste aparelho e será conferida na próxima sincronização.");
        }
      } catch (error) {
        if (error.code === "sync-session-retired") throw error;
        for (const f of queueWide) report(f, "failed", String(error.message || "Não foi possível sincronizar.").slice(0, 240));
      }
    }
    for (const f of unique.filter((row) => row.action === "recover_sale")) {
      assertCurrent();
      try {
        const result = await recoverOnlyLocalSale(f.documentId);
        report(f, result?.idempotent ? "already_confirmed" : "recovered", result?.idempotent ? "Já estava registrada na nuvem; nada foi duplicado." : "Registrada e confirmada na nuvem.");
      } catch (error) {
        if (error.code === "sync-session-retired") throw error;
        report(f, "failed", String(error.message || "O servidor não confirmou a recuperação.").slice(0, 240));
      }
    }
    // V242.40: recoverMissingNonFinancial publishes only products, variations and
    // clients. Anything else is never reported as sent by this action.
    const publishable = new Set(["products", "productVariants", "clients"]),
      local = unique.filter((row) => row.action === "recover_local" && publishable.has(row.entity));
    for (const f of unique.filter((row) => row.action === "recover_local" && !publishable.has(row.entity)))
      report(f, "not_publishable", "Este tipo de registro não é publicado por esta ação. Nada foi enviado.");
    if (local.length) {
      assertCurrent();
      try { await recoverMissingNonFinancial(); for (const f of local) report(f, "queued", "Publicação enviada para a fila com o mesmo identificador."); }
      catch (error) { if (error.code === "sync-session-retired") throw error; for (const f of local) report(f, "failed", String(error.message || "Não foi possível preparar a publicação.").slice(0, 240)); }
    }
    await compareDeviceWithCloud().catch(() => null);
    return {startedAt: batch.startedAt, finishedAt: now(), backupId: batch.backupId, results, before: before.counts, after: syncFindings().counts};
  } catch (error) {
    if (error.code === "sync-session-retired") results.push({status: "stopped", message: error.message});
    error.recoveryResults = results;
    throw error;
  } finally {
    if (runSafeRecoveryBatch.active === batch) runSafeRecoveryBatch.active = null;
  }
}
async function exportLocalDiagnostic() {
  await validateUser();
  const businessId = activeBusinessId(),
    data = DB.carregar(),
    queue = readQueue(),
    profile = state.userProfile || {},
    entities = {};
  for (const name of AUDIT_NAMES) {
    const items = sourceItems(data, name), plain = () => items.map((item) => auditRecord(item, "local", name));
    if (!FINANCIAL_AUDIT_NAMES.has(name)) { entities[name] = plain(); continue; }
    // The extra flags are optional evidence; keep the previous shape if they fail.
    try { const held = pendingIds(name); entities[name] = items.map((item) => ({...auditRecord(item, "local", name), ...financialDiagnosticFields(name, item, held)})); }
    catch { entities[name] = plain(); }
  }
  const comparison = state.comparison || null;
  return {
    diagnosticVersion: 6,
    operationalProtocol: structuredClone(state.operationalProtocol||{status:'not_verified'}),
    remoteReadRefresh: structuredClone(state.remoteReadRefresh||{pending:0,status:'idle'}),
    generatedAt: now(),
    build: window.AdiFestaBuild || null,
    bootstrap: {state: window.FirebaseBootstrap?.state || "unknown",
      authenticated: window.FirebaseBootstrap?.authenticated === true,
      warning: window.FirebaseBootstrap?.details?.warning || null,
      syncWarning: window.FirebaseBootstrap?.details?.syncWarning || null},
    projectId: PROJECT_ID,
    businessId,
    uid: currentUser?.uid
      ? `${currentUser.uid.slice(0, 6)}…${currentUser.uid.slice(-4)}`
      : "—",
    role: profile.role || "",
    auth: {authenticated: Boolean(currentUser), profileActive: profile.active === true},
    schemaVersion: 3,
    deviceId: deviceId(),
    indexedDb: await indexedDbInventory(),
    storage: await DB.businessCache?.diagnostic?.(),
    member: {status: window.BusinessContext?.get?.().member?.status || "unknown", spaceAccess: window.BusinessContext?.get?.().member?.spaceAccess || "unknown"},
    technicalIdentity: {
      uid: currentUser?.uid || "",
      role: window.BusinessContext?.get?.().role || profile.role || "",
      permissions: [...(window.BusinessContext?.get?.().permissions || [])],
      allowedSpaceIds: [...(window.BusinessContext?.get?.().allowedSpaceIds || [])],
      spaceAccess: window.BusinessContext?.get?.().spaceAccess || "unknown",
    },
    localCounts: Object.fromEntries(
      Object.entries(entities).map(([name, items]) => [name, items.length]),
    ),
    queueCounts: queueCounts(),
    syncFailure: state.syncFailure,
    syncFailureHistory: structuredClone(state.syncFailureHistory),
    sessionTrace: structuredClone(state.sessionTrace),
    syncTrace: state.syncTrace,
    integrityStatus: state.integrityStatus,
    integrityFailure: state.integrityFailure,
    integrityDeferredReason: state.integrityDeferredReason || null,
    // Raw totals measure different universes: the device keeps history and
    // queued operations the server does not list. Compare `basis.*.comparable`.
    countComparison: comparison ? {
      local: {clients: comparison.local?.clientes ?? null, products: comparison.local?.produtos ?? null,
        sales: comparison.local?.vendas ?? null, payments: comparison.local?.pagamentos ?? null, activeDebt: comparison.local?.fiado ?? null},
      remote: {clients: comparison.remote?.clients ?? null, products: comparison.remote?.products ?? null,
        sales: comparison.remote?.sales ?? null, payments: comparison.remote?.payments ?? null, activeDebt: comparison.remote?.fiado ?? null},
      basis: comparison.basis || null,
      retainedDebtDifference: comparison.retainedDebtDifference ?? null,
      countsMatch: comparison.countsMatch, balancesMatch: comparison.balancesMatch, ok: comparison.ok,
    } : null,
    retainedClientBalances: (() => {
      if (typeof retainedClientBalances !== "function") return [];
      // Optional evidence: the export itself must never fail because of it.
      try { return retainedClientBalances().map(({clientName, ...row}) => row); } catch { return null; }
    })(),
    syncFindings: (() => {
      if (typeof syncFindings !== "function") return null;
      try { const f = syncFindings(); return {compared: f.compared, comparedAt: f.comparedAt, counts: f.counts, byReason: f.byReason}; } catch { return null; }
    })(),
    orphanOperations: saleIntegrityDiagnostics().count + paymentIntegrityDiagnostics().count,
    saleIntegrity: saleIntegrityDiagnostics(),
    paymentIntegrity: paymentIntegrityDiagnostics(),
    queue: queue.map((item) => ({
      operationId: String(item.operationId || item.queueId || ""),
      entityType: item.entityType || "unknown",
      subtype: item.subtype || queueSubtype(item),
      action: item.action || "transaction",
      documentId: item.entityId || "",
      destinationPath:
        item.businessId && item.payload?.writes?.[0]
          ? `businesses/${item.businessId}/${item.payload.writes[0].entityType}/${item.payload.writes[0].entityId}`
          : "indefinido",
      destinationPaths: (item.payload?.writes || []).map((write) =>
        item.businessId && write.entityType && write.entityId
          ? `businesses/${item.businessId}/${write.entityType}/${write.entityId}`
          : "indefinido",
      ),
      createdAt: item.createdAtLocal || item.createdAt || "",
      updatedAt: item.updatedAt || "",
      retryCount: Number(item.retryCount || item.attempts || 0),
      ...classifyQueueOperation(item),
      originalStatus: item.status || "pending",
      errorCode: item.lastErrorCode || "",
      errorMessage: queueOperationDiagnostic(item).lastErrorMessage,
      technical: queueOperationDiagnostic(item),
      payloadVersion: Number(item.payloadVersion || 1),
      invalidPayload: containsInvalidFirestoreValue(item.payload),
      payloadChecksum: checksumValue(item.payload || {}),
    })),
    entities,
    lastCloudComparison: state.dataAudit || null,
  };
}
function downloadJsonFile(value, filename) {
  // The link stays attached and the URL alive for 60 s: Android download managers
  // read the blob after the click. Returns what really happened (js/export-center.js).
  if (globalThis.VeconiExport?.download) return globalThis.VeconiExport.download(value, filename);
  const url = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
    ),
    link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { ok: true, method: "download", confirmed: false, filename };
}
function automaticRecoveryBackup() {
  // A recovery batch takes one backup before its first write; its items reuse it.
  const batch = typeof runSafeRecoveryBatch === "function" ? runSafeRecoveryBatch.active : null;
  if (batch?.backupId) return batch.backupId;
  const backup = DB.criarBackup();
  downloadJsonFile(
    backup,
    `backup-antes-recuperacao-${activeBusinessId()}-${Date.now()}.json`,
  );
  if (batch) batch.backupId = backup.backupId;
  return backup.backupId;
}
const currentAuditOrThrow = () => {
  if (
    !lastDataAuditRaw ||
    lastDataAuditRaw.businessId !== activeBusinessId()
  )
    throw Object.assign(
      new Error("Compare os dados com a nuvem antes de iniciar a recuperação."),
      { code: "audit-required" },
    );
  return lastDataAuditRaw;
};
const orphanSaleSignature = (sale = {}) => JSON.stringify({
  clientId: String(sale.clienteId || sale.customerId || ""),
  amount: roundedMoney(sale.valorFinal ?? sale.valorTotal ?? 0),
  items: (sale.itens || []).map((item) => [String(item.produtoId || item.productId || ""),
    Number(item.quantidade || 0), roundedMoney(item.precoFinalUnitario ?? item.precoUnitario ?? 0)]).sort(),
});
function onlyLocalSaleReport() {
  const audit = currentAuditOrThrow(),
    local = DB.carregar(),
    sales = audit.raw.sales.remoteItems || [],
    clients = new Map((local.clientes || []).map((client) => [String(client.id), client])),
    remoteClients = new Map((audit.raw.clients.remoteItems || []).map((client) => [String(client.id), client])),
    remoteEffects = new Map((audit.remoteFinancialEffects || []).map((effect) => [String(effect.id), effect])),
    remoteResolutions = new Map((audit.raw.balanceAdjustments?.remoteItems || [])
      .filter((item) => item.resolutionStatus === "resolved_by_reconciliation" && item.resolvedSaleId)
      .map((item) => [String(item.resolvedSaleId), item])),
    products = new Map((local.produtos || []).map((product) => [String(product.id), product])),
    ids = audit.report.collections.sales.onlyLocal.map((item) => String(item.documentId));
  return ids.map((saleId) => {
    const sale = (local.vendas || []).find((item) => String(item.id) === saleId);
    if (!sale) return { saleId, classification: "E", recoveryMode: "", reason: "Venda não encontrada no armazenamento local." };
    const operationId = String(sale.operationId || ""),
      clientId = String(sale.clienteId || sale.customerId || ""),
      client = clients.get(clientId), remoteClient = remoteClients.get(clientId),
      review = readOrphanReviews()[saleId],
      resolution = remoteResolutions.get(saleId),
      amount = roundedMoney(sale.valorFinal ?? sale.valorTotal),
      credit = sale.formaPagamento === "fiado" || sale.status === "fiado",
      effect = remoteEffects.get(balanceEffectId("credit_sale", saleId)),
      effectMatches = Boolean(effect && String(effect.operationId || "") === operationId &&
        String(effect.sourceDocumentId || "") === saleId &&
        String(effect.customerId || effect.clientId || "") === clientId &&
        sameFinancialMoney(effect.balanceDelta, -amount)),
      alternate = sales.find((item) => String(item.id) !== saleId && operationId &&
        String(item.operationId || "") === operationId),
      duplicate = sales.find((item) => String(item.id) !== saleId &&
        String(item.clienteId || item.customerId || "") === clientId &&
        Math.abs((Date.parse(item.data || item.createdAt || "") || 0) -
          (Date.parse(sale.data || sale.createdAt || "") || 0)) <= 120000 &&
        orphanSaleSignature(item) === orphanSaleSignature(sale)),
      stockMovements = (local.movimentacoesEstoque || []).filter((item) => String(item.vendaId) === saleId),
      stockIndependent = Array.isArray(sale.itens) && sale.itens.length > 0 && sale.itens.every((item) => {
        const product = products.get(String(item.produtoId || ""));
        return item.itemKind === "service" || product?.itemKind === "service" ||
          product?.semControleEstoque === true || product?.controlaEstoque === false;
      }),
      laterFinancialOperations = [...(local.vendas || []), ...(local.pagamentos || []),
        ...(local.movimentacoes || []).filter((item) => item.tipo === "ajuste_saldo")]
        .filter((item) => String(item.id) !== saleId &&
          String(item.clienteId || item.customerId || "") === clientId &&
          (Date.parse(item.data || item.createdAt || "") || 0) >
            (Date.parse(sale.data || sale.createdAt || "") || 0)),
      selfContained = !stockMovements.length && stockIndependent && !laterFinancialOperations.length &&
        !(sale.appliedCampaignIds || []).length &&
        !(sale.campaignUpdates || []).length && !(sale.subscriptionUpdates || []).length,
      snapshotsMatch = Number.isFinite(Number(sale.saldoAnterior)) &&
        Number.isFinite(Number(sale.saldoAtual)) && Number.isFinite(amount) && amount > 0 &&
        sameFinancialMoney(sale.saldoAtual, Number(sale.saldoAnterior) - amount),
      modern = Number(sale.syncPipelineVersion || 0) >= 2;
    let classification = "E", recoveryMode = "", reason = "Impacto financeiro ou estoque sem prova suficiente; revisão manual.";
    if (sale.deletedAt || sale.active === false) {
      classification = "C"; reason = "Venda cancelada ou estornada; revisar antes de qualquer publicação.";
    } else if (alternate) {
      classification = "B"; reason = `Mesmo operationId já representado pela venda ${alternate.id}.`;
    } else if (duplicate) {
      classification = "D"; reason = `Possível duplicata da venda ${duplicate.id}.`;
    } else if (effect && !effectMatches) {
      reason = "Evento financeiro remoto incompatível com esta venda.";
    } else if (operationId && remoteClient && selfContained && snapshotsMatch && effectMatches) {
      classification = "A"; recoveryMode = "publish_only";
      reason = "Efeito financeiro comprovado; publicar somente a venda, sem novo débito.";
    } else if (operationId && selfContained && snapshotsMatch && credit && modern &&
      !effect && remoteClient &&
      sameFinancialMoney(remoteClient.saldo, sale.saldoAnterior) &&
      financialVersionOf(remoteClient) === Number(sale.financialVersionAnterior)) {
      classification = "A"; recoveryMode = "apply_financial";
      reason = "Saldo e versão remotos ainda são exatamente os anteriores; transação idempotente possível.";
    } else if (operationId && selfContained && !credit && modern && !effect) {
      classification = "A"; recoveryMode = "sale_only";
      reason = "Venda paga sem efeitos financeiros ou de estoque pendentes.";
    }
    if (resolution && String(resolution.resolvedOperationId || "") !== operationId) {
      classification = "E"; recoveryMode = "";
      reason = "Existe uma reconciliação remota incompatível com a operação local; revisão técnica obrigatória.";
    } else if (resolution) {
      classification = "E"; recoveryMode = "";
      reason = "Operação antiga conciliada manualmente; não será sincronizada nem cobrada novamente.";
    }
    return { saleId, operationId, customerId: clientId, customer: client?.nome || sale.clienteNome || "",
      amount, date: sale.data || sale.createdAt || "", paymentMethod: sale.formaPagamento || sale.status || "",
      status: sale.status || "", businessId: sale.businessId || "", spaceId: sale.spaceId || "",
      createdAt: sale.createdAt || "", updatedAt: sale.updatedAt || sale.atualizadoEm || "",
      items: (sale.itens || []).map((item) => ({ productId: item.produtoId || "",
        name: item.nome || "", quantity: Number(item.quantidade || 0),
        unitPrice: roundedMoney(item.precoFinalUnitario ?? item.precoUnitario ?? 0) })),
      saldoAnterior: sale.saldoAnterior ?? null, saldoAtual: sale.saldoAtual ?? null,
      financialVersionAnterior: sale.financialVersionAnterior ?? null,
      syncConfirmedAt: sale.syncConfirmedAt || null, financialAppliedAt: sale.financialAppliedAt || null,
      localCurrentBalance: client?.saldo ?? null, remoteCurrentBalance: remoteClient?.saldo ?? null,
      remoteFinancialVersion: remoteClient?.financialVersion ?? null,
      localExists: true, cloudExists: false, financialEffectExists: Boolean(effect),
      financialEffectMatches: effectMatches, localStockMovementCount: stockMovements.length,
      laterFinancialOperationCount: laterFinancialOperations.length,
      alternateRemoteSaleId: alternate?.id || "", possibleDuplicateSaleId: duplicate?.id || "",
      classification, recoveryMode, reason, resolved: Boolean(resolution),
      resolutionId: resolution?.id || "", resolutionStatus: resolution?.resolutionStatus || "",
      reconciledBalanceBefore: resolution?.saldoAnterior ?? null,
      reconciledBalanceAfter: resolution?.saldoNovo ?? null,
      reconciledAt: resolution?.resolvedAt || resolution?.createdAt || "",
      reviewed: isOrphanReviewed(sale), reviewedAt: review?.reviewedAt || "",
      reviewReason: isOrphanReviewed(sale) ? review.reason : "" };
  });
}
async function reviewOnlyLocalSale(saleId, reason) {
  if (!currentUser || !["owner", "admin"].includes(String(state.userProfile?.role || "")) ||
    readOnlyMode || !navigator.onLine)
    throw Error("A revisão exige owner/admin e conexão com a nuvem.");
  const explanation = String(reason || "").trim();
  if (explanation.length < 20)
    throw Error("Descreva a evidência da conciliação em pelo menos 20 caracteres.");
  await compareDeviceWithCloud();
  const preview = onlyLocalSaleReport().find((item) => item.saleId === String(saleId));
  if (!preview || preview.classification === "A")
    throw Error("A venda não está classificada para revisão histórica. Refaça a comparação.");
  if (preview.localCurrentBalance === null || preview.remoteCurrentBalance === null ||
    !Number.isFinite(Number(preview.localCurrentBalance)) ||
    !Number.isFinite(Number(preview.remoteCurrentBalance)) ||
    !sameFinancialMoney(preview.localCurrentBalance, preview.remoteCurrentBalance))
    throw Error("Saldos local e remoto ainda diferem. Não é possível atestar ausência de impacto financeiro.");
  const sale = (DB.carregar().vendas || []).find((item) => String(item.id) === String(saleId));
  if (!sale) throw Error("A venda local não foi encontrada.");
  const reviews = readOrphanReviews();
  reviews[String(saleId)] = {
    saleId: String(saleId), operationId: String(sale.operationId || ""),
    checksum: checksumValue(sale), decision: "historical_reconciled", reason: explanation,
    reviewedAt: now(), reviewedBy: currentUser.uid,
    localBalanceAtReview: preview.localCurrentBalance,
    remoteBalanceAtReview: preview.remoteCurrentBalance,
    remoteFinancialVersionAtReview: preview.remoteFinancialVersion,
  };
  localStorage.setItem(orphanReviewKey(), JSON.stringify(reviews));
  return { saleId: String(saleId), reviewedAt: reviews[String(saleId)].reviewedAt };
}
async function invokeFinancialMaintenance(command, payload) {
  await validateUser();
  if (!currentUser || readOnlyMode || !navigator.onLine || !["owner","admin"].includes(String(state.userProfile?.role||"")))
    throw Object.assign(Error("A manutenção exige proprietário/administrador e conexão."),{code:"permission-denied"});
  const generation=syncSessionGeneration,uid=currentUser.uid,businessId=activeBusinessId(),scope=namespace();
  const assertCurrent=()=>{if(generation!==syncSessionGeneration||uid!==currentUser?.uid||uid!==auth.currentUser?.uid||businessId!==activeBusinessId()||scope!==namespace())
    throw Object.assign(Error("A sessão mudou. O resultado pertence ao namespace original."),{code:"sync-session-retired"});};
  const response=await window.FirebaseCallable("commitFinancialMaintenance",{...payload,command,confirmed:true,businessId,workspaceGeneration:DB.getWorkspaceGeneration?.()??0});
  assertCurrent();
  const result=response.data??response,targets=[["clients",result.clientId],["sales",result.saleId],["payments",result.duplicatePaymentId],["balanceAdjustments",result.adjustmentId]],batch=[];
  for(const [name,id]of targets){if(!id)continue;const snap=await getDocFromServer(doc(db,"businesses",businessId,name,id));assertCurrent();if(snap.exists())batch.push({name,documents:[cleanCloudItem({id,...snap.data()})],options:{authoritative:true}});}
  assertCurrent();if(batch.length)applyCloudCollectionBatch(batch);
  if(['reconcile_only_local_balance','recover_only_local_sale'].includes(command)&&result.businessId===businessId&&result.workspaceGeneration===(DB.getWorkspaceGeneration?.()??0)&&/^[a-f0-9]{64}$/.test(result.auditHash||'')&&result.resolvedByUid===uid&&result.resolvedAt){
    for(const item of readQueueStrict()){
      const sales=(item.payload?.writes||[]).filter(w=>w.entityType==='sales'&&w.operation==='create');
      if(item.userId!==uid||item.businessId!==businessId||item.operationId!==(result.originalOperationId||result.operationId)||sales.length!==1||sales[0].entityId!==result.saleId)continue;
      localStorage.setItem(recoveryResolutionKey(item),JSON.stringify({channel:'financial_maintenance',status:'resolved',operationId:item.operationId,saleId:result.saleId,businessId,spaceId:sales[0].data.spaceId,actorUid:item.userId,workspaceGeneration:item.workspaceGeneration??0,payloadChecksum:checksumValue(item.payload),auditHash:result.auditHash,resolutionId:result.operationId,resolvedByUid:uid,resolvedAt:result.resolvedAt}));
    }
  }
  return result;
}
async function reconcileOnlyLocalSaleBalance(saleId, correctOpenDebt, reason) {
  await compareDeviceWithCloud();
  const id=String(saleId||""),preview=onlyLocalSaleReport().find(v=>v.saleId===id),sale=(DB.carregar().vendas||[]).find(v=>String(v.id)===id),debt=Number(correctOpenDebt);
  if(!preview||!sale||!Number.isFinite(debt)||debt<0||String(reason||"").trim().length<5)throw Error("Reveja a venda, o saldo e o motivo antes de confirmar.");
  automaticRecoveryBackup();
  const result=await invokeFinancialMaintenance("reconcile_only_local_balance",{sale,clientId:String(sale.clienteId||sale.customerId||""),operationId:legacyReconciliationOperationId(id),expectedBalance:preview.remoteCurrentBalance,expectedFinancialVersion:preview.remoteFinancialVersion,targetBalance:debt===0?0:-roundedMoney(debt),reason:String(reason).trim()});
  // Original packet, checksum, attempts and namespace stay untouched. The
  // canonical adjustment fences replay, rather than deleting a local queue.
  const reviews=readOrphanReviews();
  reviews[id]={saleId:id,operationId:sale.operationId,checksum:checksumValue(sale),decision:"resolved_by_reconciliation",resolutionId:result.operationId,reason:String(reason).trim(),reviewedAt:now(),reviewedBy:currentUser.uid};
  localStorage.setItem(orphanReviewKey(),JSON.stringify(reviews));
  return {...result,originalOperationId:sale.operationId,correctOpenDebt:Math.abs(Math.min(0,result.balanceAfter))};
}
// V242.10, owner decision: close an old original the cloud rejected, without
// registering it and without moving any balance. It is the audited reconciliation
// (legacy_reconciliation:<sale>) with the customer's CURRENT cloud balance as the
// target, so the recorded adjustment is zero. A backup is taken first; the original
// packet and its error stay on this device; a second call is idempotent.
async function closeOnlyLocalSaleWithoutEffects(saleId, reason = "Venda antiga recusada pela nuvem; encerrada sem efeitos por decisão do proprietário.") {
  await compareDeviceWithCloud();
  const id = String(saleId || ""), preview = onlyLocalSaleReport().find((item) => item.saleId === id);
  if (!preview) throw Error("Esta venda não está mais pendente neste aparelho. Compare com a nuvem de novo.");
  if (preview.resolved) return { idempotent: true, saleId: id, resolutionId: preview.resolutionId || "" };
  if (!preview.customerId) throw Error("Venda sem cliente: use a revisão detalhada. Nada foi alterado.");
  const balance = Number(preview.remoteCurrentBalance);
  if (preview.remoteCurrentBalance === null || preview.remoteCurrentBalance === undefined || !Number.isFinite(balance))
    throw Error("O cliente desta venda não foi confirmado na nuvem. Nada foi alterado.");
  if (balance > 0) throw Error("O cliente tem crédito na nuvem: use a revisão detalhada. Nada foi alterado.");
  return reconcileOnlyLocalSaleBalance(id, Math.abs(roundedMoney(balance)), reason);
}
async function recoverMissingNonFinancial() {
  const audit = currentAuditOrThrow(),
    businessId = activeBusinessId(),
    names = ["products", "productVariants", "clients"],
    queued = [];
  automaticRecoveryBackup();
  for (const name of names) {
    const missing = new Set(
      audit.report.collections[name].onlyLocal
        .filter((item) => item.classification === "B" && item.category !== "confirmed_legacy_fixture")
        .map((item) => item.documentId),
    );
    for (const item of audit.raw[name].localItems) {
      if (!missing.has(String(item.id))) continue;
      if (item.businessId && item.businessId !== businessId) continue;
      const clean = sanitizeForFirestore({
          ...item,
          businessId,
          source: "recovery_local_orphan",
          recoveryChecksum: checksumValue(item),
        }),
        operationId = `recovery:${businessId}:${name}:${checksumValue({ documentId: item.id, checksum: checksumValue(item) }).slice(-8)}`;
      if (name === "clients") {
        delete clean.saldo;
        clean.financialRecoveryRequired = true;
      }
      queueWrites(
        [
          {
            entityType: name,
            entityId: String(item.id),
            operation: "create",
            before: null,
            data: clean,
          },
        ],
        operationId,
        "recovery_local_orphan",
        { source: "recovery_local_orphan" },
      );
      queued.push({ entityType: name, documentId: String(item.id), operationId });
    }
  }
  const sync = queued.length
    ? await processSyncQueue({ force: true })
    : { sent: 0, pending: queueCounts().total, errors: queueCounts().errors };
  if (sync.sent) await safePublishSyncSignal(names, sync.errors ? "error" : "ok");
  const comparison = await compareDeviceWithCloud();
  return { backupCreated: true, queued: queued.length, sync, comparison };
}
async function recoverMissingFinancialMovements() {
  throw Object.assign(new Error("A recuperação financeira em lote foi desativada. Revise cada venda individualmente."),
    { code: "bulk-financial-recovery-disabled" });
}
async function recoverOnlyLocalSale(saleId) {
  await compareDeviceWithCloud();
  const id=String(saleId||""),sale=(DB.carregar().vendas||[]).find(v=>String(v.id)===id),preview=onlyLocalSaleReport().find(v=>v.saleId===id),audit=currentAuditOrThrow();
  if(!sale||!preview||preview.resolved||preview.classification!=="A"||!preview.recoveryMode)throw Error("A recuperação exige evidência individual válida e não resolvida.");
  const client=(audit.raw.clients?.remoteItems||[]).find(c=>String(c.id)===String(sale.clienteId||sale.customerId));
  if(!client&&(sale.clienteId||sale.customerId||sale.formaPagamento==='fiado'))throw Error("Confirme o cliente na nuvem antes da recuperação.");
  automaticRecoveryBackup();
  const result=await invokeFinancialMaintenance("recover_only_local_sale",{sale,operationId:sale.operationId,clientId:client?.id||null,expectedBalance:Number(client?.saldo||0),expectedFinancialVersion:financialVersionOf(client||{})});
  await compareDeviceWithCloud();return result;
}
async function reconcileFinancialBalances() {
  await compareDeviceWithCloud();
  const audit=currentAuditOrThrow(),balanceAudit=audit.report.financial.balanceAudit;
  if(!audit.report.auditScope.financialAudited)throw Error("Reconciliação exige todas as fontes financeiras autorizadas da empresa.");
  if(audit.report.products.onlyLocal||audit.report.clients.onlyLocal)throw Error("Confirme primeiro os cadastros ausentes.");
  const repairs=[...(balanceAudit?.safeRepairs||[]),...(balanceAudit?.effectBackfills||[])],applied=[],blocked=[];
  const backupId=repairs.length?automaticRecoveryBackup():null;
  for(const repair of repairs){
    const client=(audit.raw.clients.remoteItems||[]).find(c=>String(c.id)===repair.clientId);
    const operationId=`balance-reconcile:${checksumValue({businessId:activeBusinessId(),clientId:repair.clientId,latestOperationId:repair.latestOperationId,expectedBalance:repair.expectedBalance}).slice(-8)}`;
    try{const result=await invokeFinancialMaintenance("reconcile_balances",{operationId,clientId:repair.clientId,expectedBalance:repair.actualBalance,expectedFinancialVersion:financialVersionOf(client),targetBalance:repair.expectedBalance,effectIds:repair.missingEffects.map(e=>e.effectId)});
      applied.push({clientId:repair.clientId,reconciliationId:operationId,expectedBalance:result.balanceAfter,effects:result.effects,idempotent:result.idempotent});
    }catch(error){if(error.code==="sync-session-retired")throw error;blocked.push({clientId:repair.clientId,code:errorCode(error),message:String(error.message||"Não confirmado.").slice(0,240)});}
  }
  return{backupCreated:!!backupId,backupId,applied,blocked,comparison:await compareDeviceWithCloud()};
}
async function refreshSafelyFromServer() {
  const audit = currentAuditOrThrow(),
    hasRisk =
      queueCounts().total > 0 ||
      Object.values(audit.report.collections).some(
        (item) => item.onlyLocal.length || item.divergent.length,
      );
  if (hasRisk)
    throw Object.assign(
      new Error("Existem dados locais que poderiam ser perdidos. Resolva a auditoria primeiro."),
      { code: "local-data-at-risk" },
    );
  const received = await pullCloudCollections({ force: true, full: true });
  return { received, comparison: await compareDeviceWithCloud() };
}
async function cleanupConfirmedLegacyFixtures(prefetched) {
  if(window.BusinessContext?.get?.().role!=='owner'||!originalAlter||prefetched?.businessId!==activeBusinessId())return;
  await DB.flush?.();
  const remote=Object.fromEntries(prefetched.entries.map(entry=>[entry.name,entry.documents]));
  const plan=window.IntegrityAudit.fixtureCleanupPlan(DB.carregar(),remote,readQueue(),checksumValue,activeBusinessId());
  if(!plan.rows.length)return;
  // Exact verified legacy demo only; bypass change capture, never queue deletes.
  // Preserve originals and all message selections/history in the same IDB commit.
  originalAlter(data=>{
    data.localFixtureQuarantine ||= [];
    for(const row of plan.rows){
      data.localFixtureQuarantine.push({id:`${row.entityType}:${row.document.id}`,entityType:row.entityType,document:row.document,quarantinedAt:now(),reason:'verified_legacy_demo_v157'});
      data[row.key]=data[row.key].filter(item=>item.id!==row.document.id);
    }
    data.localFixtureCleanup={version:157,at:now(),removed:plan.rows.map(row=>({entityType:row.entityType,documentId:row.document.id})),blocked:plan.blocked,cloudWrites:0,originalsPreserved:true,messageHistoryPreserved:true};
  });
  await DB.flush?.();
  traceSync('legacy_fixture_quarantine',{removed:plan.rows.length,cloudWrites:0,service:'IndexedDB'});
}
async function compareLocalAndCloud() {
  const local = localSummary(),
    // Computed only here (manual Sync), never on each emit. Optional in isolated harnesses.
    pulled = name => lastFullPullForAudit?.businessId === activeBusinessId() && lastFullPullForAudit.sessionScope === namespace()
      ? lastFullPullForAudit.entries.find(entry => entry.name === name)?.documents || null : null,
    // Explanatory parts only: a failure here falls back to raw totals, never fails Sync.
    explain = compute => { try { return {value: compute()}; } catch (error) { return {value: null, error: String(error?.message || error).slice(0, 160)}; } },
    basisResult = typeof comparableRecords === "function" ? explain(() => {
      const data = DB.carregar();
      return {sales: comparableRecords(data, "sales", pulled("sales")), payments: comparableRecords(data, "payments", pulled("payments"))};
    }) : {value: null},
    retainedResult = typeof retainedClientBalances === "function" ? explain(retainedClientBalances) : {value: []},
    basis = basisResult.value,
    retained = retainedResult.value || [],
    remote = {
      clients: state.cloudCounts.clients ?? 0,
      products: state.cloudCounts.products ?? 0,
      sales: state.cloudCounts.sales ?? 0,
      payments: state.cloudCounts.payments ?? 0,
      fiado: Number(state.cloudFinancial.fiado || 0),
      historicalFiado: Number(state.cloudFinancial.historicalFiado || 0),
      fiadoIncludingHistory: Number(state.cloudFinancial.fiadoIncludingHistory ?? state.cloudFinancial.fiado ?? 0),
    };
  const checks={clients:local.clientes===remote.clients,products:local.produtos===remote.products,
      sales:(basis?.sales.comparable??local.vendas)===(basis?.sales.remoteComparable??remote.sales),
      payments:(basis?.payments.comparable??local.pagamentos)===(basis?.payments.remoteComparable??remote.payments)},
    auditedCollections=Object.keys(checks).filter(name=>canPullSource(name)),
    financialAudited=canPullSource('payments')&&canPullSource('clients'),
    countsMatch=auditedCollections.every(name=>checks[name]),
    balancesMatch = !financialAudited || Math.abs(local.fiado - remote.fiado) < 0.01,
    debt = value => Math.max(0, -Number(value || 0)),
    retainedDebtDifference = roundedMoney(retained.filter(row => row.difference !== null)
      .reduce((total, row) => total + debt(row.localBalance) - debt(row.cloudBalance), 0)),
    comparison = {
      local,
      remote,
      basis,
      retainedBalances: retained,
      retainedDebtDifference,
      explanationErrors: [basisResult.error, retainedResult.error].filter(Boolean),
      scope:{collections:auditedCollections,financialAudited},
      countsMatch,
      balancesMatch,
      ok: queueCounts().active === 0 && countsMatch && balancesMatch,
      newestByCollection: { ...state.cloudNewest },
    };
  emit({ comparison });
  return comparison;
}
function describeSyncResult(result = {}) {
  if (result.offline)
    return "Sem conexão. As alterações continuam salvas neste aparelho.";
  if (result.syncFailure)
    return "Há uma falha ativa de sincronização. Veja os detalhes.";
  const pending = Number(result.pending || 0),
    errors = Number(result.errors || 0),
    sent = Number(result.sent || 0);
  if(result.dataSynced&&result.integrityStatus==='failed')return 'Dados sincronizados. Não foi possível concluir a verificação de integridade; veja os detalhes.';
  if(result.dataSynced&&result.integrity?.actionable)return `Sincronizado com sucesso. ${result.integrity.level==='CRITICO'?'Integridade crítica':'Integridade requer atenção'}: veja os registros e motivos. Nenhum reparo financeiro foi aplicado.`;
  if (!pending && !errors && !result.manualReview && !result.syncFailure &&
      (!result.comparison || result.comparison.ok) && (result.quarantined || result.archived))
    return preservedQueueMessage({active:0,quarantined:result.quarantined,archived:result.archived});
  if (result.dataSynced && result.comparison && !result.comparison.ok)
    return "Dados atualizados. A comparação de integridade identificou diferenças; veja os detalhes antes de qualquer correção.";
  if(result.complete)return result.integrity?.level==='INFORMATIVO'?'Sincronizado com sucesso. Alguns registros históricos foram analisados.':'Todos os dados estão sincronizados.';
  if(!pending&&!errors&&result.manualReview)return `Revisão manual — confirmação pendente. ${result.manualReview} ocorrência(s) preservada(s), sem reenvio automático.`;
  if (sent && result.errorBreakdown?.permission)
    return `${sent} operação(ões) sincronizada(s). ${result.errorBreakdown.permission} continuam bloqueadas por permissão.`;
  if (!sent && result.errorBreakdown?.invalid)
    return `Não foi possível sincronizar: ${result.errorBreakdown.invalid} operação(ões) ainda contêm dados inválidos.`;
  if (sent && (errors || pending))
    return `${sent} alteração(ões) sincronizada(s). ${errors || pending} ainda precisam de atenção.`;
  if (errors || pending)
    return `Sincronização incompleta: ${errors} alteração(ões) com erro e ${pending} pendente(s).`;
  if (result.comparison && !result.comparison.ok)
    return "Sincronização incompleta: os dados locais e da nuvem ainda divergem.";
  return "Sincronização incompleta. Tente novamente ou veja os detalhes.";
}
function synchronizeNow(options = {}) {
  if (manualSyncPromise) return manualSyncPromise;
  const readScopeToken=captureCloudReadScope();
  const task = (async () => {
    if (automaticSyncPromise) await automaticSyncPromise;
    assertCloudReadScope(readScopeToken);
    state.syncFailure = null;
    state.syncTrace = [];
    traceSync("manual_sync_started", {authenticated: Boolean(auth.currentUser), online: navigator.onLine});
    try { return await syncStep("manual_sync", () => runManualSync(options)); }
    catch(error) { if(readScopeToken===captureCloudReadScope()&&errorCode(error)!=='sync-session-retired')reportError(error, "Manual sync"); throw error; }
  })().finally(() => { if(manualSyncPromise===task)manualSyncPromise = null; });
  manualSyncPromise=task;
  return task;
}
async function runManualSync({manualRetry = false} = {}) {
  const readScopeToken=captureCloudReadScope();
  const attemptTime = now();
  writeSyncTime(lastAttemptKey(), attemptTime);
  emit({ lastAttempt: attemptTime });
  if (!navigator.onLine) {
    updateQueueState();
    const counts = queueCounts();
    return {
      offline: true,
      sent: 0,
      received: 0,
      pending: counts.pending,
      errors: counts.errors,
      queueTotal: counts.total,
      complete: false,
    };
  }
  cloudPaused = false;
  emit({status: "syncing", message: "Sincronizando dados…"});
  await syncStep("auth_state", validateUser);
  assertCloudReadScope(readScopeToken);
  const context = window.BusinessContext?.get?.() || {};
  traceSync("member_state", {businessId: activeBusinessId(), role: context.role || "unknown", status: context.member?.status || "unknown", spaceAccess: context.member?.spaceAccess || "unknown"});
  if (!state.testPassed) await testFirestoreConnection();
  assertCloudReadScope(readScopeToken);
  await DB.flush?.();
  assertCloudReadScope(readScopeToken);
  const migration = await syncStep("queue_migration", migrateScopedQueueCompatibility, {service: "IndexedDB"});
  assertCloudReadScope(readScopeToken);
  await syncStep("queue_ownership", validateQueueOwnership);
  assertCloudReadScope(readScopeToken);
  traceSync("queue_state", queueCounts());
  const push = await syncStep("uploading_changes", () => processSyncQueue({ force: true, manualRetry }), {service: "Firestore"});
  assertCloudReadScope(readScopeToken);
  if(push.quotaBackoff){updateQueueState();return {...push,complete:false};}
  if (push.paused && push.reason !== "subscription_read_only") {
      const counts = queueCounts(),
      result = {
        ...push,
        migration,
        received: 0,
        comparison: null,
        pending: counts.pending,
        errors: counts.errors,
        queueTotal: counts.total,
        complete: false,
      };
    emit({ status: "error", message: describeSyncResult(result) });
    return result;
  }
  const received = await syncStep("downloading_changes", () => pullCloudCollections({ force: true, full: true }));
  assertCloudReadScope(readScopeToken);
  await cleanupConfirmedLegacyFixtures(lastFullPullForAudit);
  assertCloudReadScope(readScopeToken);
  const comparison = await compareLocalAndCloud();
  assertCloudReadScope(readScopeToken);
  const
    counts = queueCounts(),
    complete = counts.active === 0 && counts.errors === 0 && !state.syncFailure,
    time = now(),
    result = {
      ...push,
      migration,
      received,
      comparison,
      pending: counts.pending,
      errors: counts.errors,
      queueTotal: counts.active,
      quarantined: counts.quarantined,
      archived: counts.archived,
      manualReview: counts.manualReview - counts.quarantined,
      syncFailure: state.syncFailure || null,
      complete,
      dataSynced: counts.active === 0 && counts.errors === 0,
      attemptedAt: attemptTime,
    };
  if (push.sent || counts.errors)
    await safePublishSyncSignal(push.collections, counts.errors ? "error" : "ok");
  assertCloudReadScope(readScopeToken);
  if (result.dataSynced) writeSyncTime(lastSyncKey(), time);
  if (complete) writeSyncTime(lastCompleteKey(), time);
  await DB.flush?.();
  assertCloudReadScope(readScopeToken);
  lastError = ""; lastErrorCode = "";
  traceSync("data_sync_completed", {dataSynced: result.dataSynced, countSummariesMatch: comparison.ok, sent: push.sent, received});
  emit({
    status: result.syncFailure || counts.errors ? "error" : complete ? "success" : "waiting",
    message: describeSyncResult(result),
    lastSync: result.dataSynced ? time : state.lastSync,
    lastCompleteSync: complete ? time : state.lastCompleteSync,
    lastAttempt: attemptTime,
    progress: 100,
    sent: push.sent,
    received,
  });
  // Manual audit only. Reuse this pull's server documents; never add a listener
  // or an automatic full financial audit on each background sync. Operations
  // that can no longer be sent (blocked history) must not postpone this
  // read-only comparison forever; anything still sendable or in flight does.
  const nothingSendable = counts.pending === 0 && !counts.processing && !counts.preparing &&
    !counts.awaitingReceipt && !state.syncFailure;
  if (result.dataSynced || nothingSendable) {
    emit({integrityDeferredReason: ""});
    try {
      const audit=await compareDeviceWithCloud({prefetched: lastFullPullForAudit});
      assertCloudReadScope(readScopeToken);
      result.integrity=audit.integrity;
      result.integrityStatus = "completed";
    } catch {
      assertCloudReadScope(readScopeToken);
      result.integrityStatus = "failed";
    }
    // Blocked errors keep their status and message: a clean audit never turns them green.
    if (result.dataSynced)
      emit({status:result.syncFailure?'error':result.integrity?.actionable?'waiting':'success',message:describeSyncResult(result)});
    traceSync("completed", {dataSynced: result.dataSynced, integrityStatus: result.integrityStatus,integrityLevel:result.integrity?.level||'unknown',integrityMatches:result.integrity?!result.integrity.actionable:null});
  } else {
    result.integrityStatus = "not_checked";
    emit({integrityDeferredReason: state.syncFailure ? "sync_failure" : "operations_waiting_to_send"});
  }
  return result;
}
async function runAutomaticSync(saleWake) {
  quickTimer = null;
  if (!currentUser || !navigator.onLine || processingPromise || manualSyncPromise || cloudPaused)
    return;
  const readScopeToken=captureCloudReadScope();
  window.AppBootDiagnostics?.count?.("initialSyncCount");
  try {
    if (!state.testPassed) await testFirestoreConnection({reportFailure:false});
    assertCloudReadScope(readScopeToken);
    const push = await syncStep("automatic_upload", () => processSyncQueue(saleWake ? {saleWake} : {}));
    assertCloudReadScope(readScopeToken);
    if(push.quotaBackoff)return;
    const projection =
        document.visibilityState === "visible"
          ? await syncStep("client_projection", () => ensureClientProjection())
          : null;
    assertCloudReadScope(readScopeToken);
    const received =
        document.visibilityState === "visible"
          ? await pullCloudCollections({
              names: projection?.repaired
                ? DEFAULT_PULL_NAMES.filter((name) => name !== "clients")
                : undefined,
            })
          : 0;
    assertCloudReadScope(readScopeToken);
    if (push.sent || push.errors)
      await safePublishSyncSignal(push.collections, push.errors ? "error" : "ok");
    assertCloudReadScope(readScopeToken);
    if (push.sent || received || projection?.repaired) {
      const time = now(),
        counts = queueCounts(),
        complete = counts.active === 0 && counts.errors === 0 && !state.syncFailure;
      writeSyncTime(lastAttemptKey(), time);
      if (complete) {
        writeSyncTime(lastSyncKey(), time);
        writeSyncTime(lastCompleteKey(), time);
      }
      await DB.flush?.();
      assertCloudReadScope(readScopeToken);
      emit({
        status: state.syncFailure ? "error" : complete ? "success" : counts.errors ? "error" : "waiting",
        message: state.syncFailure ? describeSyncResult({syncFailure:state.syncFailure}) : complete
          ? preservedQueueMessage(counts) || "Alterações deste aparelho confirmadas na nuvem."
          : describeSyncResult({
              sent: push.sent,
              pending: counts.pending,
              errors: counts.errors,
              manualReview: counts.manualReview-counts.quarantined,
              complete: false,
            }),
        lastSync: complete ? time : state.lastSync,
        lastCompleteSync: complete ? time : state.lastCompleteSync,
        lastAttempt: time,
        sent: push.sent,
        received,
        clientProjection: projection,
      });
    } else updateQueueState();
    syncConnectionAttempts=0;
  } catch (error) {
    if(readScopeToken!==captureCloudReadScope()||errorCode(error)==='sync-session-retired')return;
    const code=errorCode(error);
    const queuedWork=()=>{try{return readQueue().some(item=>['pending','syncing'].includes(item.status));}catch{return false;}};
    if(unknownSyncOutcome(error)&&navigator.onLine&&(syncConnectionAttempts<5||queuedWork())){
      syncConnectionAttempts++;
      traceSync('sync_connection_retry_waiting',{code});
      emit({status:'waiting',message:transientSyncCodes.has(code)
        ?'O servidor está indisponível. A VECONI vai tentar a conexão novamente.'
        :'Sem resposta confirmada do servidor. As operações estão salvas neste aparelho e serão conferidas automaticamente.'});
      scheduleImmediate(retryDelay(syncConnectionAttempts,code));
      return;
    }
    if(code==='resource-exhausted')cloudPaused=true;
    reportError(error, "Automatic sync");
  }
}
function automaticSync(saleWake) {
  if (automaticSyncPromise) { automaticSyncPromise.rerun = true; return automaticSyncPromise; }
  const task = runAutomaticSync(saleWake).finally(() => {
    if(automaticSyncPromise===task)automaticSyncPromise = null;
    // V242.20: a write queued during this pass (for example during the pull) runs next, not at the next trigger.
    if(task.rerun)scheduleImmediate(0);
  });
  automaticSyncPromise=task;
  return task;
}
function scheduleImmediate(delay = 500) {
  clearTimeout(quickTimer);
  quickTimer = null;
  if (!currentUser || cloudPaused) return;
  quickTimer = setTimeout(automaticSync, delay);
}
function startAutoSync() {
  scheduleImmediate();
}
function stopAutoSync() {
  clearInterval(autoTimer);
  clearTimeout(quickTimer);
  clearTimeout(queueRetryTimer);
  queueRetryTimer=null;
  queueRetryWakes.clear();
  syncConnectionAttempts=0;
  autoTimer = null;
  quickTimer = null;
}
async function runFirebaseDiagnostic() {
  await validateUser();
  await ensureBusinessDocument();
  await testFirestoreConnection();
  return diagnostic();
}
function captureExternalChange(before, after) {
  return captureChanges(structuredClone(before), structuredClone(after));
}
function restoreWrites(data) {
  const writes = [];
  for (const name of Object.keys(SOURCES))
    for (const item of sourceItems(data, name))
      writes.push({
        entityType: name,
        entityId: String(item.id),
        operation: "create",
        before: null,
        data: { ...item, source: "backup_restore" },
      });
  writes.push({
    entityType: "settings",
    entityId: "default",
    operation: "create",
    before: null,
    data: { ...(data.config || {}), source: "backup_restore" },
  });
  return writes;
}
async function cloudRestoreSummary() {
  const data = {
    clientes: [],
    produtos: [],
    vendas: [],
    pagamentos: [],
    movimentacoes: [],
    movimentacoesEstoque: [],
    cobrancas: [],
    campanhas: [],
    progressosCampanha: [],
    recompensas: [],
    messageHistory: [],
    messageTemplates: [],
    messageSequences: [],
    contatosCliente: [],
    config: {},
  };
  for (const [name, source] of Object.entries(SOURCES))
    data[source.key] = await repositories[name].list();
  return {
    counts: window.BackupManager.counts(data),
    totals: window.BackupManager.totals(data),
  };
}
async function restoreBackupData(prepared, mode = "merge") {
  await validateUser();
  if (prepared.businessId !== activeBusinessId())
    throw Error("Este backup pertence a outro negócio.");
  if (mode === "replace" && state.userProfile?.role !== "admin")
    throw Object.assign(
      new Error("Somente o administrador pode substituir os dados do negócio."),
      { code: "permission-denied" },
    );
  stopAutoSync();
  stopCloudSubscriptions();
  if (processingPromise) await processingPromise;
  archiveQueue(`backup_restore_${mode}`);
  saveQueue([]);
  const current = structuredClone(DB.carregar()),
    merged = window.BackupManager.mergeData(current, prepared, mode),
    writes = restoreWrites(merged.data);
  if (mode === "replace" && navigator.onLine) {
    for (const name of CLOUD_NAMES) {
      const remote = await repositories[name].list(),
        targetIds = new Set(
          name === "settings"
            ? ["default"]
            : sourceItems(merged.data, name).map((item) => String(item.id)),
        );
      for (const item of remote)
        if (!targetIds.has(String(item.id)))
          writes.push({
            entityType: name,
            entityId: String(item.id),
            operation: "update",
            before: item,
            data: { active: false, deletedAt: now(), source: "backup_restore" },
          });
    }
  }
  applyingCloud = true;
  try {
    DB.salvar(merged.data);
  } finally {
    applyingCloud = false;
  }
  queueWrites(
    writes,
    `restore:${mode}:${prepared.backupId}`,
    `backup_restore_${mode}`,
    { source: "backup_restore", baseBackupId: prepared.backupId },
  );
  startCloudSubscriptions();
  startAutoSync();
  let sync = { sent: 0, pending: queueCounts().total, errors: 0, received: 0 };
  if (navigator.onLine) sync = await synchronizeNow();
  const finalData = DB.carregar(),
    duplicates = window.BackupManager.findDuplicates(finalData),
    localCounts = window.BackupManager.counts(finalData),
    localTotals = window.BackupManager.totals(finalData),
    cloud = navigator.onLine ? await cloudRestoreSummary() : null,
    matches = Boolean(
      cloud &&
      JSON.stringify(localCounts) === JSON.stringify(cloud.counts) &&
      Math.abs(localTotals.fiado - cloud.totals.fiado) < 0.01 &&
      Math.abs(localTotals.estoque - cloud.totals.estoque) < 0.01 &&
      Math.abs(localTotals.vendido - cloud.totals.vendido) < 0.01,
    ),
    report = {
      mode,
      backupId: prepared.backupId,
      added: merged.added,
      updated: merged.updated,
      duplicates: duplicates.length,
      counts: localCounts,
      totals: localTotals,
      cloudCounts: cloud?.counts || null,
      cloudTotals: cloud?.totals || null,
      matches,
      pending: queueCounts().total,
      sent: sync.sent || 0,
    };
  if (navigator.onLine)
    await setDoc(
      doc(
        db,
        "businesses",
        activeBusinessId(),
        "syncMetadata",
        `restore-${mode}-${prepared.backupId}`,
      ),
      {
        id: `restore-${mode}-${prepared.backupId}`,
        businessId: activeBusinessId(),
        ownerId: currentUser.uid,
        mode,
        source: "backup_restore",
        report: sanitizeForFirestore(report),
        restoredAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  return report;
}
async function auditSuspiciousPayments(options = {}) {
  await validateUser();
  const businessId = activeBusinessId(),
    [payments, effects, clients] = await Promise.all([
      repositories.payments.listAllPaged(200),
      financialEffectsRepository.listAllPaged(200),
      repositories.clients.listAllPaged(200),
    ]),
    suspects =
      window.FinancialConcurrency?.suspiciousPayments?.(
        payments,
        effects,
        clients,
        { hours: options.hours || 48 },
      ) || [],
    signedBalance = roundedMoney(
      clients.reduce((sum, client) => sum + Number(client.saldo || 0), 0),
    ),
    openDebt = roundedMoney(
      clients.reduce(
        (sum, client) =>
          sum + Math.abs(Math.min(0, Number(client.saldo || 0))),
        0,
      ),
    );
  return {
    generatedAt: now(),
    businessId,
    windowHours: Math.max(1, Number(options.hours || 48)),
    paymentsChecked: payments.length,
    effectsChecked: effects.length,
    clientsChecked: clients.length,
    firestoreReads: payments.length + effects.length + clients.length,
    signedBalance,
    openDebt,
    suspects: suspects.filter((item) => !item.resolved),
    resolved: suspects.filter((item) => item.resolved),
  };
}
async function reverseDuplicatePayment(options = {}) {
  const client=(DB.carregar().clientes||[]).find(c=>String(c.id)===String(options.clientId));
  if(!client)throw Error("Cliente não carregado para revisão.");
  automaticRecoveryBackup();
  return invokeFinancialMaintenance("reverse_duplicate_payment",{operationId:`duplicate-payment-reversal:${options.duplicatePaymentId}`,clientId:String(options.clientId||""),legitimatePaymentId:String(options.legitimatePaymentId||""),duplicatePaymentId:String(options.duplicatePaymentId||""),expectedBalance:Number(options.expectedBalance),targetBalance:Number(options.targetBalance),expectedFinancialVersion:financialVersionOf(client),reason:String(options.reason||"duplicate_payment_from_stale_projection")});
}
async function safeRestoreBackupData(prepared, mode = "merge") {
  try {
    return await restoreBackupData(prepared, mode);
  } finally {
    if (currentUser) {
      startCloudSubscriptions();
      startAutoSync();
    }
  }
}
async function clearLocalDevice(options = {}) {
  const pending = queueCounts().total;
  if (pending && !options.discard)
    throw Object.assign(
      new Error(`Existem ${pending} alterações ainda não sincronizadas.`),
      { code: "pending-operations", pending },
    );
  stopAutoSync();
  stopCloudSubscriptions();
  if (processingPromise) await processingPromise;
  if (pending) archiveQueue("local_device_clear_discarded");
  saveQueue([]);
  applyingCloud = true;
  try {
    DB.limpar();
  } finally {
    applyingCloud = false;
  }
  startCloudSubscriptions();
  startAutoSync();
  if (navigator.onLine) await pullCloudCollections();
  emit({
    status: navigator.onLine ? "success" : "offline",
    message: navigator.onLine
      ? "Dados da nuvem recarregados neste aparelho."
      : "Dados locais limpos. A nuvem será carregada quando houver conexão.",
  });
  return { discarded: pending, reloaded: navigator.onLine };
}
function setUser(user, profile = null, business = null, {reason = "session_update"} = {}) {
  const previousUid = currentUser?.uid || "";
  let pendingBefore = null;
  try { pendingBefore = queueCounts().total; } catch { /* Diagnostic only. Never modify the queue. */ }
  syncSessionGeneration++;
  clearTimeout(queueRetryTimer);
  queueRetryTimer=null;
  queueRetryWakes.clear();
  syncConnectionAttempts=0;
  state.operationalProtocol={status:'not_verified'};
  state.remoteReadRefresh={pending:0,status:'idle'};
  processingPromise = null; // The retired promise is fenced; it must not own the next identity's queue.
  automaticSyncPromise=null;manualSyncPromise=null;
  // Diagnostics are memory-only and must not be exposed to the next account.
  if (user && previousUid !== user.uid) {
    state.syncFailureHistory = (state.syncFailureHistory || []).filter(entry => entry.actorUid === user.uid);
    state.sessionTrace = (state.sessionTrace || []).filter(entry => entry.actorUid === user.uid);
  }
  if (user) { lastError = ""; lastErrorCode = ""; currentPath = ""; }
  state.sessionTrace = [...(state.sessionTrace || []), {at: now(),
    event: user ? "session_started" : "session_stopped", reason,
    actorUid: user?.uid || previousUid, authUid: auth.currentUser?.uid || "",
    businessId: profile?.businessId || state.userProfile?.businessId || "",
    sessionGeneration: syncSessionGeneration, pendingBefore}].slice(-10);
  currentUser = user || null;
  state.userProfile = profile || null;
  canonicalClientSnapshots.clear();
  lastDataAuditRaw = null;
  cloudPaused = false;
  readOnlyMode = Boolean(
    user && window.BusinessContext?.get?.().access?.readOnly,
  );
  const trustedBootstrap = Boolean(
    user &&
    profile?.uid === user.uid &&
    business?.id === profile.businessId &&
    business.active !== false,
  );
  lastUserValidationAt = trustedBootstrap ? Date.now() : 0;
  emit({
    status: user ? "waiting" : "idle",
    message: user ? "Preparando sincronização…" : "Sessão encerrada",
    authReady: true,
    userProfile: profile || null,
    businessDocument: trustedBootstrap,
    businessOwnerId: business?.ownerId || "",
    ownerMatches: Boolean(user && business?.ownerId === user.uid),
    testPassed: trustedBootstrap,
    dataAudit: null,
    syncFailure: null,
    syncTrace: [],
    integrityStatus: "not_checked",
    integrityFailure: null,
    integrityDeferredReason: "",
    snapshotMetadata: {},
    clientProjection: null,
    lastSync: profile?.businessId
      ? readSyncTime(lastSyncKey(), `adiFesta:${profile.businessId}:lastSync`)
      : "",
    lastAttempt: profile?.businessId
      ? readSyncTime(lastAttemptKey(), `adiFesta:${profile.businessId}:lastSyncAttempt`)
      : "",
    lastCompleteSync: profile?.businessId
      ? readSyncTime(lastCompleteKey(), `adiFesta:${profile.businessId}:lastCompleteSync`)
      : "",
  });
  if (!user) {
    readOnlyMode = false;
    stopAutoSync();
    stopCloudSubscriptions();
    emit({
      testPassed: false,
      businessDocument: false,
      status: "idle",
      message: "Sessão encerrada",
      cloudCounts: {},
      hydrated: false,
      listenerConnected: false,
    });
    return;
  }
  migrateOwnerBusinessQueue();
  migrateLegacyQueue();
  migrateScopedQueueCompatibility();
  validateQueueOwnership();
  installOfflineFirstStorage();
  try { resumePreparedSales(); }
  catch (error) { reportError(error, "Prepared financial queue"); }
  emit({ hydrated: false, listenerConnected: false });
  startCloudSubscriptions();
  startAutoSync();
  updateQueueState();
}

function pendingActivityEvents() {
  const prefixes = {
      sales: "sale",
      payments: "payment",
      balanceAdjustments: "balance",
      stockMovements: "stock",
      campaignEvents: "campaign",
      customerSubscriptionEvents: "renewal",
      catalogOrders: "order",
    },
    events = new Map();
  for (const queued of readQueue()) {
    if (isHistoricalProjectionBatch(queued)) continue;
    for (const write of queued.payload?.writes || []) {
      const prefix = prefixes[write.entityType],
        entityId = String(write.entityId || "");
      if (!prefix || !entityId) continue;
      const eventId = `${prefix}:${entityId}`,
        failed = queued.status === "error";
      events.set(eventId, {
        eventId,
        operationId: String(
          write.data?.operationId || queued.operationId || "",
        ),
        status: failed ? "error" : "pending",
      });
    }
  }
  return [...events.values()];
}

function subscribeRecentActivityEvents(callback, onError, max = 100) {
  if(window.OperationalReadPolicy?.handles?.('activityEvents')&&!window.OperationalReadPolicy.allowedRead('activityEvents')){callback([],{source:'server',projection:true,notRequested:true},{hasMore:false,cursor:null});return()=>{};}
  const generation=syncSessionGeneration,uid=currentUser?.uid,subscription=++activitySubscriptionGeneration;
  let stopped=false;
  const current=()=>!stopped&&generation===syncSessionGeneration&&uid===currentUser?.uid&&subscription===activitySubscriptionGeneration;
  activityEventsCursor = null;
  activityEventsHasMore = false;
  let additionalPages = 0,
    received = false;
  const stop = activityEventsRepository.subscribeRecent(
    (items, metadata, page) => {
      if(!current())return;
      if (!received || additionalPages === 0) {
        activityEventsCursor = page?.cursor || null;
        activityEventsHasMore = Boolean(page?.hasMore);
      }
      received = true;
      callback?.(items, metadata, {
        hasMore: activityEventsHasMore,
        initialLimit: Math.max(1, Number(max) || 100),
      });
    },
    error=>{if(current())onError?.(error);},
    Math.max(1, Math.min(100, Number(max) || 100)),
  );
  const wrapped = () => {
    const ownsState=current();
    stopped=true;
    stop?.();
    if(ownsState){activityEventsCursor = null;activityEventsHasMore = false;}
  };
  wrapped.loadMore = async (pageSize = 50) => {
    if(!current())return{items:[],hasMore:false};
    if (!activityEventsHasMore || !activityEventsCursor)
      return { items: [], hasMore: false };
    const page = await activityEventsRepository.listPage(
      activityEventsCursor,
      Math.max(1, Math.min(100, Number(pageSize) || 50)),
    );
    if(!current())return{items:[],hasMore:false};
    activityEventsCursor = page.cursor;
    activityEventsHasMore = page.hasMore;
    additionalPages++;
    return { items: page.items, hasMore: page.hasMore };
  };
  return wrapped;
}
function restartCloudReadsIfScopeChanged() {
  if(!currentUser||!cloudReadController)return;
  if(cloudReadController.scope===captureCloudReadScope())return;
  clearTimeout(cloudReadRestartTimer);
  cloudReadRestartTimer=setTimeout(()=>{
    cloudReadRestartTimer=null;
    const context=window.BusinessContext?.get?.()||{};
    if(currentUser&&context.businessId===activeBusinessId()&&auth.currentUser?.uid===currentUser.uid)
      startCloudSubscriptions();
  },0);
}
// Billing access can end or return while the app is open. The queue follows it
// without a new session: it waits while read-only and resumes, with the same
// operation IDs, once the company document confirms the access. Operations held
// for review stay held.
function followBillingAccess(context) {
  if (!currentUser || !context?.access || context.loading || context.error ||
    context.businessId !== activeBusinessId() || context.userProfile?.uid !== currentUser.uid) return;
  const next = Boolean(context.access.readOnly);
  if (next === readOnlyMode) return;
  readOnlyMode = next;
  updateQueueState();
  if (!next) scheduleImmediate();
}
addEventListener('business-context-changed',event=>followBillingAccess(event.detail));
addEventListener('business-context-changed',restartCloudReadsIfScopeChanged);
addEventListener('veconi-space-context-changed',restartCloudReadsIfScopeChanged);
addEventListener('veconi-spaces-ready',()=>{
  restartCloudReadsIfScopeChanged();
  cloudReadController?.wake();
});
addEventListener("online", () => {
  connectionRestoredAt = Date.now();
  emit({ status: "waiting", message: "Conexão recuperada. Sincronizando…" });
  scheduleImmediate();
});
addEventListener("offline", updateQueueState);
window.AppLifecycle?.onResume?.(() => { connectionRestoredAt = Date.now(); scheduleImmediate(); });

window.FirestoreRepositories = repositories;
window.dataRepository = repositories;
window.getFirebaseDiagnostic = diagnostic;
// A payment recovery checks the server before applying the canonical local sale.
// Never replay stock/campaign effects when that operation already exists remotely.
async function readIntegratedSale(intent, { flush = false } = {}) {
  if (!currentUser || !navigator.onLine || intent.businessId !== activeBusinessId())
    throw Error("Conecte-se à empresa do pagamento para concluir a venda.");
  if (flush) await processSyncQueue({ force: true });
  const snapshot = await readOperationalDocument('sales',intent.saleId,{operationId:intent.finalizationOperationId});
  if (intent.businessId !== activeBusinessId()) throw Error("A empresa ativa mudou. Retome o pagamento na empresa original.");
  if (!snapshot.exists()) return null;
  const sale = cleanCloudItem({ id: snapshot.id, ...snapshot.data() });
  if (sale.paymentIntentId !== intent.id || sale.operationId !== intent.finalizationOperationId)
    throw Error("A venda existente não corresponde ao pagamento. Revisão necessária.");
  applyCloudCollection("sales", [sale], { authoritative: true });
  return sale;
}
async function readOnlineOrderSale(order,{flush=false}={}){
  if(!currentUser||!navigator.onLine||order.businessId!==activeBusinessId())throw Error('Conecte-se à empresa do pedido para concluir a venda.');
  if(flush)await processSyncQueue({force:true});
  const snapshot=await readOperationalDocument('sales',order.saleId,{operationId:order.finalizationOperationId});
  if(order.businessId!==activeBusinessId())throw Error('A empresa ativa mudou. Retome o pedido na empresa original.');
  if(!snapshot.exists())return null;
  const sale=cleanCloudItem({id:snapshot.id,...snapshot.data()});
  if(sale.onlineOrderId!==order.id||sale.operationId!==order.finalizationOperationId)throw Error('Venda diferente do pedido. Revisão necessária.');
  applyCloudCollection('sales',[sale],{authoritative:true});return sale;
}
window.SyncFirebase = {
  getInstallationId: deviceId,
  receiptDeliveryState,
  takePaymentConfirmation,
  updateSafetyBusy: () => Boolean(processingPromise || manualSyncPromise || automaticSyncPromise),
  getPermissionProtocol: () => verifiedProtocolSession===JSON.stringify([syncSessionGeneration,currentUser?.uid,activeBusinessId(),DB.getWorkspaceGeneration?.()??0])&&currentUser?.uid===auth.currentUser?.uid
    ? structuredClone(state.operationalProtocol||{status:'not_verified'}) : {status:'not_verified'},
  applyOnlineOrderResult: order => {
    if (!order || order.businessId !== activeBusinessId() || order.source !== 'online_store') throw Error('Pedido de outra empresa.');
    applyCloudCollection('catalogOrders', [order], {authoritative:true});
  },
  refreshOnlineOrderStock: async order => {
    if (!currentUser || order.businessId !== activeBusinessId() || !navigator.onLine) throw Error('Conecte-se à empresa do pedido.');
    const products = [], variants = [];
    for (const id of new Set(order.items.map(i=>i.productId))) {
      const snap = await getDocFromServer(doc(db,'businesses',order.businessId,'products',id));
      if (snap.exists()) products.push({id:snap.id,...snap.data()});
    }
    // Canonical ProductVariations.recomputeInData needs ALL sibling variations,
    // not just the one ordered; otherwise a partial cache could corrupt the parent total.
    for (const id of new Set(order.items.filter(i=>i.variantId).map(i=>i.productId)))
      variants.push(...await repositories.productVariants.listWherePaged('parentProductId',id));
    if (order.businessId !== activeBusinessId()) throw Error('A empresa ativa mudou.');
    applyCloudCollection('products',products,{authoritative:true});
    if (variants.length) applyCloudCollection('productVariants',variants,{authoritative:true});
  },
  readIntegratedSale,
  readOnlineOrderSale,
  pendingBenefitEventIds:()=>readQueue().filter(item=>['pending','processing','preparing'].includes(classifyQueueOperation(item).category)).flatMap(item=>(item.payload?.writes||[]).filter(w=>w.entityType==='campaignEvents'&&w.operation==='create').map(w=>w.entityId)),
  setUser,
  setAuthReady: (value) => emit({ authReady: Boolean(value) }),
  stop: ({reason = "runtime_stop"} = {}) => setUser(null, null, null, {reason}),
  subscribe: (callback) => {
    subscribers.add(callback);
    const details = diagnostic();
    callback({
      ...state,
      ...queueCounts(),
      ...queueStateFields(),
      orphanOperations: details.orphanOperations || (state.dataAudit ? 0 : "Não verificado"),
      details,
    });
    return () => subscribers.delete(callback);
  },
  sanitizeForFirestore,
  ensureBusinessDocument,
  testFirestoreConnection,
  runFirebaseDiagnostic,
  getFirebaseDiagnostic: diagnostic,
  getQueueDiagnostics: queueDiagnostics,
  saleAssistance,
  exportPreservedPayment,
  reviewPreservedPayment,
  recognizePreservedPayment,
  recoverPreservedPayment,
  refreshQueueStatus,
  archiveQuarantinedOperation,
  resolveRejectedStockEdit,
  // V242.7, somente leitura: cadastros desta conta recusados por falta de Marca. Nunca altera a fila.
  brandRecoveryCandidates: () => brandRecoveryQueue().map(item=>structuredClone(item)),
  brandRecoveryResolved: () => brandRecoveryResolved().map(item=>({operationId:item.operationId,productIds:brandCreateIds(item)})),
  confirmBrandRecovery,
  // Conta da sessão autenticada atual (nula se a sessão local e a do Firebase divergirem).
  sessionUserId: () => currentUser?.uid&&currentUser.uid===auth.currentUser?.uid?currentUser.uid:null,
  getRetainedSaleRecoveryCount: () => readQueue().filter(item=>saleQueueRequiresReview(item)&&item.userId===currentUser?.uid&&item.businessId===activeBusinessId()&&(item.workspaceGeneration??0)===DB.getWorkspaceGeneration()).length,
  // Read-only recovery source. Never normalize, acknowledge or save this queue.
  recoverySnapshot: () => {
    const packets=readQueue().filter(item=>saleQueueRequiresReview(item)&&item.userId===currentUser?.uid&&item.businessId===activeBusinessId()&&(item.workspaceGeneration??0)===DB.getWorkspaceGeneration()),data=DB.carregar(),ids=new Set(packets.flatMap(p=>p.payload.writes.filter(w=>w.entityType==='sales').map(w=>w.entityId))),operations=new Set(packets.map(p=>p.operationId));
    return structuredClone({identity:{uid:currentUser?.uid||'',businessId:activeBusinessId(),workspaceGeneration:DB.getWorkspaceGeneration()},packets,local:{vendas:(data.vendas||[]).filter(s=>ids.has(s.id)),movimentacoesEstoque:(data.movimentacoesEstoque||[]).filter(m=>operations.has(m.operationId)||ids.has(m.vendaId))}});
  },
  describeResult: describeSyncResult,
  describeError: friendlyError,
  migrateQueueCompatibility: migrateScopedQueueCompatibility,
  processSyncQueue,
  createSaleOperation,
  assertSaleQueueDependencies,
  prepareServiceConfigurations,
  assertServiceConfigurations,
  createPaymentOperation,
  assertSaleTracked,
  inspectCheckoutSaleAttempt,
  checkBatchSaleAttempt,
  prepareOperationalCustomer,
  prepareSaleCustomer,
  assertCustomerForSale,
  assertCustomerPaymentReview,
  assertFiadoReceiptQueueClear,
  assertCancellationQueueClear,
  archivedFiadoRecord,
  assertFiadoReceiptWriter,
  assertPaymentTracked,
  isSalePending,
  prepareCustomerForSale,
  confirmCreditSale,
  confirmSaleUndo,
  synchronizeNow,
  syncAll: synchronizeNow,
  pushPendingOperations: processSyncQueue,
  pullCloudCollections,
  readCanonicalClient,
  confirmedClientFinancialVersion,
  publishConfirmedMessage,
  ensureClientProjection,
  queryClientsPage,
  queryAllClientsForAction,
  queryClientsByInactivity,
  queryCustomerSubscriptions,
  queryMessageHistorySince,
  queryRenewalsForSpace,
  saveCustomerDirectory,
  saveProductFavorites,
  loadProductVariants,
  findProductVariantByBarcode,
  pendingActivityEvents,
  subscribeRecentActivityEvents,
  compare: compareLocalAndCloud,
  compareDeviceWithCloud,
  retainedClientBalances,
  syncFindings,
  supportExport,
  runSafeRecoveryBatch,
  lastServerConfirmation,
  exportLocalDiagnostic,
  downloadJsonFile,
  onlyLocalSaleReport,
  recoverOnlyLocalSale,
  closeOnlyLocalSaleWithoutEffects,
  reconcileOnlyLocalSaleBalance,
  reviewOnlyLocalSale,
  recoverMissingNonFinancial,
  recoverMissingFinancialMovements,
  reconcileFinancialBalances,
  refreshSafelyFromServer,
  checksumValue,
  reconcileLocalAndCloud,
  startCloudSubscriptions,
  stopCloudSubscriptions,
  startAutoSync,
  stopAutoSync,
  schedule: scheduleImmediate,
  notifyRemoteChange: (collections) => publishSyncSignal(collections),
  captureExternalChange,
  restoreBackupData: safeRestoreBackupData,
  auditSuspiciousPayments,
  reverseDuplicatePayment,
  resolveLocalPaymentAdjustment,
  deviceId,
  clearLocalDevice,
  archiveQueue,
  snapshot: localSummary,
  diagnostics: diagnostic,
  isReady: () => Boolean(currentUser),
  setScreen: setUsageScreen,
};
