// Firestore em memória para o laboratório do Financeiro: só o que financial-space-service.js usa.
// Conta consultas e documentos para comparar versões. Nunca é carregado pelo index.html.
const store = new Map(Object.entries(window.__QA_DOCS__ || {}).map(([path, data]) => [path, structuredClone(data)]));
const reads = window.__qaReads = { queries: 0, gets: 0, documents: 0, writes: 0, log: [] };
const wait = () => new Promise(resolve => setTimeout(resolve, Number(window.__QA_LATENCY__ ?? 60)));
const offline = () => { if (window.__QA_OFFLINE__) throw Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' }); };
const docRef = path => { const parts = path.split('/'); return { type: 'document', id: parts.at(-1), path, get parent() { return collectionRef(parts.slice(0, -1).join('/')); } }; };
const collectionRef = path => { const parts = path.split('/'); return { type: 'collection', id: parts.at(-1), path, get parent() { return parts.length > 1 ? docRef(parts.slice(0, -1).join('/')) : null; } }; };
const snapshot = path => ({ id: path.split('/').at(-1), ref: docRef(path), exists: () => store.has(path), data: () => structuredClone(store.get(path)) });
export const collection = (_db, ...parts) => collectionRef(parts.join('/'));
export const collectionGroup = (_db, id) => ({ type: 'group', id });
export const doc = (first, ...parts) => docRef((first?.path ? [first.path, ...parts] : parts).join('/'));
export const where = (field, op, value) => ({ kind: 'where', field, op, value });
export const orderBy = (field, direction = 'asc') => ({ kind: 'order', field, direction });
export const limit = count => ({ kind: 'limit', count });
export const query = (source, ...clauses) => ({ source, clauses });
export const serverTimestamp = () => new Date().toISOString();
export const arrayUnion = (...values) => ({ __union: values });
const read = (data, field) => field.split('.').reduce((value, key) => value?.[key], data);
const matches = { '==': (a, b) => a === b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '<': (a, b) => a < b, '>': (a, b) => a > b, in: (a, b) => b.includes(a), 'array-contains': (a, b) => Array.isArray(a) && a.includes(b) };
export async function getDocs(input) {
  const { source, clauses } = input.source ? input : { source: input, clauses: [] };
  reads.queries++; reads.log.push(source.path || `**/${source.id}`);
  await wait(); offline();
  let rows = [...store.keys()].filter(path => source.type === 'group' ? path.split('/').at(-2) === source.id : path.startsWith(`${source.path}/`) && path.split('/').length === source.path.split('/').length + 1);
  for (const clause of clauses) if (clause.kind === 'where') rows = rows.filter(path => { const value = read(store.get(path), clause.field); return value !== undefined && matches[clause.op](value, clause.value); });
  for (const clause of clauses) if (clause.kind === 'order') rows = rows.filter(path => read(store.get(path), clause.field) !== undefined).sort((a, b) => {
    const left = read(store.get(a), clause.field), right = read(store.get(b), clause.field);
    return (left < right ? -1 : left > right ? 1 : 0) * (clause.direction === 'desc' ? -1 : 1);
  });
  for (const clause of clauses) if (clause.kind === 'limit') rows = rows.slice(0, clause.count);
  reads.documents += rows.length;
  const docs = rows.map(snapshot);
  return { docs, size: docs.length, empty: !docs.length, forEach: callback => docs.forEach(callback) };
}
export async function getDoc(ref) { reads.gets++; reads.log.push(ref.path); await wait(); offline(); if (store.has(ref.path)) reads.documents++; return snapshot(ref.path); }
const write = (path, data, merge) => {
  reads.writes++;
  const current = merge ? store.get(path) || {} : {}, next = { ...current };
  for (const [key, value] of Object.entries(data)) next[key] = value?.__union ? [...new Set([...(current[key] || []), ...value.__union])] : value;
  store.set(path, next);
};
export async function setDoc(ref, data, options = {}) { await wait(); offline(); write(ref.path, data, options.merge); }
export async function updateDoc(ref, data) { await wait(); offline(); write(ref.path, data, true); }
const writer = () => { const operations = []; return { set: (ref, data, options = {}) => operations.push([ref.path, data, options.merge]), update: (ref, data) => operations.push([ref.path, data, true]), flush: () => operations.forEach(args => write(...args)) }; };
export const writeBatch = () => { const pending = writer(); return { set: pending.set, update: pending.update, commit: async () => { await wait(); offline(); pending.flush(); } }; };
export async function runTransaction(_db, callback) { const pending = writer(), result = await callback({ get: getDoc, set: pending.set, update: pending.update }); pending.flush(); return result; }
