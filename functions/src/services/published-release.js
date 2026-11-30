'use strict';

// Versão de referência automática: a versão que o site público serve em js/build-info.js.
// O servidor lê o site (nunca confia na versão que um aparelho informa) e guarda o resultado em
// platformVersionPolicy/published. A conferência acontece quando um aparelho informa uma versão
// mais nova que a registrada, quando o registro envelhece ou quando o master abre o painel, com no
// máximo uma consulta ao site a cada CHECK_INTERVAL_MS em toda a plataforma.
const { Timestamp } = require('firebase-admin/firestore');
const { normalizeVersion, compareVersions } = require('./device-release-policy');

const PUBLISHED_PATH = 'platformVersionPolicy/published';
const CHECK_INTERVAL_MS = 2 * 60 * 1000;
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;
const CACHE_MS = 60 * 1000;
const MAX_BYTES = 64 * 1024;
const BUILD_VERSION = /\bAPP_VERSION\s*=\s*["'](\d{3}(?:\.(?:0|[1-9]\d{0,5})){0,2})["']/;

function parseBuildInfo(source) {
  const match = typeof source === 'string' ? BUILD_VERSION.exec(source) : null;
  return match ? normalizeVersion(match[1]) : null;
}

async function fetchPublishedVersion({
  baseUrl = process.env.ADI_FESTA_APP_URL || 'https://veconi.app.br',
  fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 4000,
} = {}) {
  const url = new URL('js/build-info.js', baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
  if (url.protocol !== 'https:') throw new Error('Endereço do site precisa usar HTTPS.');
  url.searchParams.set('release-check', String(Number(now())));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      cache: 'no-store', redirect: 'error', signal: controller.signal, headers: { 'cache-control': 'no-cache' },
    });
    if (!response.ok) throw new Error('Site respondeu ' + response.status);
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error('Identidade da versão grande demais.');
    const version = parseBuildInfo(text);
    if (!version) throw new Error('Versão publicada ausente.');
    return version;
  } finally {
    clearTimeout(timer);
  }
}

const millis = value => {
  const ms = value?.toMillis?.();
  return Number.isFinite(ms) ? ms : null;
};

function shape(data) {
  return {
    version: normalizeVersion(data?.version),
    previousVersion: normalizeVersion(data?.previousVersion),
    observedAt: millis(data?.observedAt),
    checkedAt: millis(data?.checkedAt),
    checkStatus: ['ok', 'failed'].includes(data?.checkStatus) ? data.checkStatus : null,
  };
}

function publishedReleaseTracker(db, {
  now = Date.now, fetchVersion = null, checkIntervalMs = CHECK_INTERVAL_MS, staleAfterMs = STALE_AFTER_MS,
} = {}) {
  const ref = db.doc(PUBLISHED_PATH);
  let cached = null, expires = 0, pending = null, refreshing = null;

  function read({ fresh = false } = {}) {
    if (!fresh && cached && expires > Number(now())) return Promise.resolve(cached);
    if (!pending) {
      pending = ref.get().then(snapshot => {
        cached = shape(snapshot.data());
        expires = Number(now()) + CACHE_MS;
        return cached;
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  function refresh() {
    if (typeof fetchVersion !== 'function') return read();
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const instant = Number(now());
      // Reserva a conferência: aparelhos e instâncias simultâneos não multiplicam consultas ao site.
      const claimed = await db.runTransaction(async tx => {
        const stored = shape((await tx.get(ref)).data());
        if (stored.checkedAt !== null && instant - stored.checkedAt >= 0 && instant - stored.checkedAt < checkIntervalMs) return false;
        tx.set(ref, { checkedAt: Timestamp.fromMillis(instant) }, { merge: true });
        return true;
      });
      if (!claimed) return read({ fresh: true });
      let version = null;
      try { version = normalizeVersion(await fetchVersion()); } catch { version = null; }
      await db.runTransaction(async tx => {
        const stored = shape((await tx.get(ref)).data());
        if (!version) return tx.set(ref, { checkStatus: 'failed' }, { merge: true });
        if (stored.version === version) return tx.set(ref, { checkStatus: 'ok' }, { merge: true });
        return tx.set(ref, {
          version, previousVersion: stored.version || null, observedAt: Timestamp.fromMillis(Number(now())),
          checkStatus: 'ok', source: 'site',
        }, { merge: true });
      });
      return read({ fresh: true });
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  // Chamado a cada relato: só confere o site quando o aparelho está à frente do registro
  // ou o registro envelheceu. A versão informada nunca vira referência por si só.
  async function observe(reportedVersion) {
    const stored = await read();
    const reported = normalizeVersion(reportedVersion);
    const ahead = Boolean(reported && (!stored.version || compareVersions(reported, stored.version) > 0));
    const stale = stored.checkedAt === null || Number(now()) - stored.checkedAt >= staleAfterMs;
    return ahead || stale ? refresh() : stored;
  }

  return { read, refresh, observe };
}

// Referência efetiva: a versão fixada pelo master na política ou, sem ela, a última publicada.
function effectiveReference(policy, published) {
  if (policy?.targetVersion) return { version: policy.targetVersion, source: 'policy' };
  if (published?.version) return { version: published.version, source: 'published' };
  return { version: null, source: null };
}

module.exports = {
  PUBLISHED_PATH, CHECK_INTERVAL_MS, STALE_AFTER_MS,
  parseBuildInfo, fetchPublishedVersion, publishedReleaseTracker, effectiveReference,
};
