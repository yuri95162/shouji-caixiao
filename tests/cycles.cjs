// Deterministic business sequences with an independent cash and stock model.
const assert = require('node:assert/strict');
const { fresh, indexData, createRecord, normalizeBackup, correctStock } = require('../src/core.js');
let seed = 381;
const rand = (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 4294967296) * n);
};
const choose = (rows) => rows[rand(rows.length)];
const cents = (x) => Math.round(x * 100);
for (let trial = 0; trial < 100; trial++) {
  let data = fresh(),
    gross = 0,
    net = 0;
  const contact = { id: 3, name: '往来单位', type: '客户' };
  data.contacts.push(contact);
  const goods = new Map();
  for (let step = 0; step < 80; step++) {
    const amount = rand(999999) + 1,
      price = (amount / 100).toFixed(2);
    const available = [...goods.values()].filter((x) => x.status === 'in');
    const sold = [...goods.values()].filter((x) => x.status === 'sold');
    const action = rand(10);
    const issue = (side, type, line) =>
      createRecord(data, side, type, contact, [{ ...line, price, productId: 1 }]);
    if (action < 3 && sold.length) {
      const x = choose(sold);
      issue('in', '退货入库', { sn: x.sn, originalId: x.id });
      x.status = 'in';
      x.protected = true;
      gross += x.cost - amount;
      net -= amount;
    } else if (action < 9 && available.length) {
      const x = choose(available),
        row = indexData(data).available.get(x.sn);
      if (!x.protected && action === 3) {
        correctStock(data, row.id, x.sn, amount);
        x.cost = amount;
      } else if (!x.protected && action === 4) {
        correctStock(data, row.id);
        goods.delete(x.sn);
      } else {
        const sale = action !== 5;
        const r = issue('out', sale ? '销售出库' : '调拨出库', {
          sn: x.sn,
          stockId: row.id,
          purchasePrice: x.cost / 100,
        });
        x.status = sale ? 'sold' : 'gone';
        x.id = r.id;
        if (sale) {
          gross += amount - x.cost;
          net += amount;
        }
      }
    } else {
      const sn = 'Q' + trial + '-' + step;
      issue('in', rand(2) ? '采购入库' : '调拨入库', { sn });
      goods.set(sn, { sn, cost: amount, status: 'in' });
    }
    data = normalizeBackup(data).data;
    const stock = indexData(data).available;
    const expected = [...goods.values()].filter((x) => x.status === 'in');
    assert.equal(stock.size, expected.length);
    for (const x of expected) assert.equal(cents(stock.get(x.sn).purchasePrice), x.cost);
    let profit = 0,
      total = 0;
    for (const r of data.records) {
      if (r.subtype === '销售出库' || r.linkedReturn) {
        profit += cents(r.totalProfit);
        total += r.linkedReturn ? -cents(r.totalCost) : cents(r.totalSale);
      }
    }
    assert.deepEqual([profit, total], [gross, net]);
  }
}
console.log('8000 deterministic operations with per-step stock, sales, profit and backup validation OK');
