'use strict';
// V242.43: produto sem posição vai para o fim da vitrine, como na tela "Organizar a vitrine".
// A loja pública só usa a regra nova quando foi publicada com ela (unplacedLast); as publicadas antes mudam na próxima publicação.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const Store = require('../functions/src/shared/online-store');
const source = fs.readFileSync('js/catalogo-publico.js', 'utf8');
const line = start => { const i = source.indexOf(start); assert.ok(i >= 0, start); return source.slice(i, source.indexOf('\n', i)); };
function publicSort(catalog) {
  const ctx = vm.createContext({ catalog });
  vm.runInContext(`${line('const placedOrder=')}\n${line('const sortItems=')}\nthis.sortItems=sortItems;`, ctx);
  return list => Array.from(ctx.sortItems(list), i => i.productId);
}
const items = [
  { productId: 'brownie', productName: 'Brownie', displayOrder: 0 },
  { productId: 'beijinho', productName: 'Beijinho', displayOrder: 2 },
  { productId: 'brigadeiro', productName: 'Brigadeiro', displayOrder: 1 },
  { productId: 'bolo', productName: 'Bolo de pote', displayOrder: 0 },
];

test('loja publicada com a regra nova: sem posição vai para o fim, em ordem de nome', () => {
  assert.deepEqual(publicSort({ unplacedLast: true })(items), ['brigadeiro', 'beijinho', 'bolo', 'brownie']);
});

test('loja publicada antes da regra: continua igual até a próxima publicação', () => {
  assert.deepEqual(publicSort({})(items), ['bolo', 'brownie', 'brigadeiro', 'beijinho']);
  assert.deepEqual(publicSort(null)(items), ['bolo', 'brownie', 'brigadeiro', 'beijinho'], 'sem documento carregado não quebra');
});

test('destaque continua na frente, com ou sem posição', () => {
  const list = [...items, { productId: 'torta', productName: 'Torta', displayOrder: 0, featured: true }];
  assert.deepEqual(publicSort({ unplacedLast: true })(list), ['torta', 'brigadeiro', 'beijinho', 'bolo', 'brownie']);
});

test('publicação: posições em ordem, empates pela seleção e sem posição no fim', () => {
  const order = [{ productId: 'x', displayOrder: 0 }, { productId: 'c', displayOrder: 3 }, { productId: 'a', displayOrder: 1 },
    { productId: 'y', displayOrder: 0 }, { productId: 'b', displayOrder: 1 }];
  assert.deepEqual(Store.publicOrder(order).map(i => i.productId), ['a', 'b', 'c', 'x', 'y']);
  assert.deepEqual(order.map(i => i.productId), ['x', 'c', 'a', 'y', 'b'], 'não altera a lista recebida');
});

test('o servidor marca a loja publicada com a regra nova', () => {
  assert.match(fs.readFileSync('functions/src/services/online-store-service.js', 'utf8'), /publicSettings:settings,items,unplacedLast:true,/);
});
