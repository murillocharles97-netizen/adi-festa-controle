const {test} = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('js/business-cache.js', 'utf8');
const stage = Function('clone', source.slice(source.indexOf('function sameSnapshot('), source.indexOf('const rowStamp =')) + '\nreturn stageSnapshot;')(structuredClone);
function fixture() {
  return { rows: Array.from({length:200}, (_, i) => ({ id: i%3, nested: [i] })) };
}
test('stage: preserva ordem, IDs repetidos, mudanças aninhadas e isolamento entre snapshots', () => {
  const input = fixture(), saved = structuredClone(input);
  input.rows[10].nested[0]++;
  input.rows.reverse();
  const sorted = stage(input, saved);
  assert.deepEqual(sorted, input);
  input.rows[122].nested[0] = -1;
  input.rows.push({nested:[5]});
  const next = stage(input, sorted);
  assert.deepEqual(next,input);
  assert.equal(next.rows[100], sorted.rows[100]);
  input.rows[122].nested[0]++;
  input.rows[100].nested[0]++;
  assert.equal(next.rows[122].nested[0], -1);
  assert.equal(next.rows[100].nested[0], 99);
  assert.deepEqual(saved,fixture());
  input.rows.length = 151;
  assert.deepEqual(stage(input,next),input);
});
test('stage: preserva posições vazias e propriedades extras na cópia integral', () => {
  const input = fixture(), saved = structuredClone(input);
  delete input.rows[33];
  input.rows.extra = 'extra';
  assert.deepEqual(stage(input,saved),input);
  assert.deepEqual(stage(fixture(),input),fixture());
});
