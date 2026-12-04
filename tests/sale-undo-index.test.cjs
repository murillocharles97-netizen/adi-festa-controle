'use strict';
// "Desfazer venda": o servidor confirma que a venda é a última do Espaço com
// where(spaceId ==).orderBy(data, desc). Sem o índice composto (spaceId ↑, data ↓),
// o Firestore de produção recusa a consulta e o atalho responde erro interno a cada
// envio. O Emulator não exige índices compostos, por isso este teste lê a declaração.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..');

test('a consulta da última venda do Espaço tem índice composto declarado', () => {
  const source = fs.readFileSync(path.join(root, 'functions/src/services/operational-commit-service.js'), 'utf8');
  assert.match(source, /\.where\('spaceId','==',spaceId\)\.orderBy\('data','desc'\)\.limit\(/,
    'consulta do atalho mudou: revise o índice abaixo');
  const {indexes} = JSON.parse(fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8'));
  const declared = indexes.some(index => index.collectionGroup === 'sales' && index.queryScope === 'COLLECTION' &&
    JSON.stringify(index.fields.map(field => [field.fieldPath, field.order])) ===
      JSON.stringify([['spaceId', 'ASCENDING'], ['data', 'DESCENDING']]));
  assert.ok(declared, 'falta o índice sales (spaceId ASCENDING, data DESCENDING)');
});
