const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict');
const code = ['core', 'files'].map((n) => fs.readFileSync('src/' + n + '.js', 'utf8')).join('\n');
const ctx = { actions: {}, meta: { records: ['记录'] }, console };
const { parseCSV, exportCSV } = vm.runInNewContext(
  code + ';download=(n,c)=>globalThis.csv=c;({parseCSV,exportCSV})',
  ctx,
);
assert.throws(() => parseCSV('a,b,c\n1,Good"part1,part2"rest,M'), /第 2 行/);
assert.throws(() => parseCSV('a,b,c\n1,"Good"x,M'));
assert.throws(() => parseCSV('a,b,c\n1,b'));
assert.equal(parseCSV('a,b,c\r\n1,"Good ""A"", B",M')[1][1], 'Good "A", B');
assert.equal(parseCSV('a,b\n1,"multi\nline"')[1][1], 'multi\nline');
const ret = {
  id: 'IN00001',
  type: '入库',
  subtype: '退货入库',
  linkedReturn: true,
  items: [{ sn: 'SN', purchasePrice: 1000 }],
  snPrices: { SN: 1150 },
  supplier: '=A1',
};
exportCSV('records', [ret]);
const row = parseCSV(ctx.csv)[1];
assert.deepEqual([+row[5], +row[7], +row[8], +row[9], +row[10]], [-1, 1150, -1150, -1000, -150]);
assert.equal(row[3], '=A1');
assert.equal(parseCSV('a,b\n' + 'v,1\n'.repeat(130000)).length, 130001);
console.log('CSV quotes, refund reconciliation, formula prefix and 130000 rows OK');
