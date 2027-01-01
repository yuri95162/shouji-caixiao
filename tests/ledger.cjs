const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const src = ['core', 'demo'].map((n) => fs.readFileSync('src/' + n + '.js', 'utf8')).join('\n');
const ledger = vm.runInNewContext(
  src +
    ';({fresh,createRecord,correctStock,normalizeBackup,makeDemo,cents,profit,saleAmount,isSale,indexData,priceValue})',
);
const {
  fresh,
  createRecord,
  correctStock,
  normalizeBackup,
  makeDemo,
  cents,
  profit,
  saleAmount,
  isSale,
  indexData,
  priceValue,
} = ledger;
function equipment(d, x, price) {
  return { sn: x.sn, price, stockId: x.id, purchasePrice: x.purchasePrice, productId: x.productId };
}
function totals(d) {
  const sales = d.records.filter(isSale);
  const sum = (fn) => sales.reduce((v, r) => v + fn(r), 0);
  return [sum(saleAmount), sum(profit), indexData(d).stock.length];
}
const sample = makeDemo();
assert.deepEqual(totals(sample), totals(normalizeBackup({ version: 3, data: sample }).data));
assert.equal(indexData(sample).stock.length, 128);
for (const value of [-1, '', '0', '1.0002', NaN, '50元', '1e4', '无限大'])
  assert.equal(priceValue(value), null);
const d = fresh(),
  c = { name: '测试单位', id: 3, type: '客户' };
d.contacts.push(c);
const issue = (type, lines) => createRecord(d, type.endsWith('入库') ? 'in' : 'out', type, c, lines);
const lines = Array.from({ length: 100 }, (_, i) => ({ productId: 1, sn: 'ABC' + i, price: '7000.01' }));
issue('采购入库', lines);
assert.equal(cents(d.records[0].totalCost), 70000100);
for (let cycle = 0; cycle < 3; cycle++) {
  const available = indexData(d).stock;
  const order = issue(
    '销售出库',
    available.map((x) => equipment(d, x, '7000.09')),
  );
  assert.deepEqual(totals(d), [70000900, 800, 0]);
  const returned = issue(
    '退货入库',
    available.map((x) => ({ ...equipment(d, x, '7000.09'), originalId: order.id })),
  );
  assert.deepEqual(totals(d), [0, 0, 100]);
  assert.equal(cents(returned.totalProfit), -800);
  assert.deepEqual(totals(normalizeBackup({ version: 3, data: d }).data), totals(d));
}
const x = indexData(d).stock[0];
assert.throws(() => correctStock(d, x.id), /退货/);
assert.throws(() => correctStock(d, x.id, x.sn, 50), /退货/);
assert.deepEqual(totals(normalizeBackup(d).data), [0, 0, 100]);
const sale = issue('销售出库', [equipment(d, x, '7000.09')]);
const previous = x;
issue('退货入库', [{ ...equipment(d, previous, '6999.09'), originalId: sale.id }]);
assert.deepEqual(totals(normalizeBackup(d).data), [100, 100, 100]);
const bad = structuredClone(d);
bad.inventory.at(-1).sn = 'BAD-REF';
assert.throws(() => normalizeBackup(bad));
const migrated = structuredClone(d);
migrated.inventory[0].id = migrated.inventory[1].id;
const normalized = normalizeBackup(migrated);
assert.notEqual(normalized.data.inventory[0].id, normalized.data.inventory[1].id);
assert.ok(normalized.notes.length > 0);
console.log(
  'Balanced demo, cent arithmetic, 100 devices, 3 resale cycles, refund changes and integrity checks OK',
);
const before = JSON.stringify(d);
assert.throws(() =>
  issue('采购入库', [
    { sn: 'ROLLBACK1', productId: 1, price: '1.03' },
    { sn: 'ROLLBACK2', productId: 1, price: '-1' },
  ]),
);
assert.equal(JSON.stringify(d), before);
for (const corrupt of [
  (data) => {
    data.records[2].contactId = 'OTHER';
  },
  (data) => {
    data.records[2].snPrices.ABC0 = 0;
  },
  (data) => {
    data.inventory[0].purchasePrice = '1.234';
  },
  (data) => {
    data.records[0].dateISO = '2025-02-30T08:00:00Z';
  },
  (data) => {
    delete data.records[1].snPrices.ABC0;
    delete data.inventory[0].salePrice;
  },
  (data) => {
    data.records[2].items[0].originalId = data.records[3].id;
  },
  (data) => {
    data.records[2].items[0].originalId = data.records[2].id;
  },
]) {
  const copy = structuredClone(d);
  corrupt(copy);
  assert.throws(() => normalizeBackup(copy));
}
console.log('Atomic failure, calendar, missing sale prices and wrong return references OK');
