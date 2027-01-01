const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = ['core', 'projection'].map((n) => fs.readFileSync('src/' + n + '.js', 'utf8')).join('\n');
const { fresh, project, indexData, productName, applyChanges, catalogDiff, resolveLinks, createRecord } =
  vm.runInNewContext(
    source + ';({fresh,project,indexData,productName,applyChanges,catalogDiff,resolveLinks,createRecord})',
    { structuredClone },
  );
const data = fresh();
const c = { id: 'c', name: '往来甲', type: '客户' };
data.contacts.push(c);
const product = data.products[0];
const base = { data, rev: 0, epoch: 'A', stamp: 'S' };
const line = (sn) => ({ sn, price: '123.45', productId: product.id, name: productName(product) });
const buy = (id, lines) => ({
  epoch: 'A',
  time: Date.now(),
  localId: id,
  kind: 'order',
  partner: c.name,
  order: { side: 'in', subtype: '采购入库', lines, contactId: c.id },
});
const purchase = buy(
  'L12345678-00001',
  Array.from({ length: 1000 }, (_, i) => line('SERIAL' + i)),
);
const initial = JSON.stringify(base);
const view = project({ base, queue: [purchase] });
assert.equal(indexData(view).stock.length, 1000);
assert.equal(view.records[0].totalCost, 123450);
assert.equal(view.settings.lastOrderNumber, 0);
assert.equal(JSON.stringify(base), initial);
const conflict = buy('L12345678-00002', [line('OK1'), line('SERIAL99')]);
const dependent = buy('L12345678-00003', [line('OK1')]);
const independent = buy('L12345678-00004', [line('OK2')]);
const next = project({ base, queue: [purchase, conflict, dependent, independent] });
assert.ok(conflict.error);
assert.match(dependent.error, /关联/);
assert.equal(next.records.length, 2);
assert.equal(next.inventory.length, 1001);
assert.ok(!indexData(next).available.has('OK1'));
assert.ok(indexData(next).available.has('OK2'));
const server = structuredClone(data);
const receipt = createRecord(server, 'in', '采购入库', server.contacts[0], purchase.order.lines);
const draft = { lines: view.inventory.map((row) => ({ stockId: row.id })) };
resolveLinks(purchase, { data: server }, receipt.id)(draft);
assert.deepEqual(
  draft.lines.map((l) => l.stockId),
  server.inventory.map((row) => row.id),
);
const patch = { record: receipt, inventory: server.inventory, contact: server.contacts[0], counter: 1 };
const reply = { epoch: 'A', rev: 1, patches: [patch] };
assert.equal(JSON.stringify(applyChanges(base, reply).data), JSON.stringify(server));
assert.throws(() => applyChanges(base, { ...reply, rev: 2 }), /不连续/);
assert.throws(() => applyChanges(base, { ...reply, epoch: 'B' }), /不连续/);
const ops = catalogDiff([c], [{ ...c, name: '本机修改' }]);
const change = { kind: 'contacts', epoch: 'A', ops };
const rival = structuredClone(base);
rival.data.contacts[0].name = '云端修改';
assert.equal(project({ base: rival, queue: [change] }).contacts[0].name, '云端修改');
assert.match(change.error, /其他设备/);
assert.equal(JSON.stringify(base), initial);
console.log(
  'Offline 1000 lines, atomic rejection, dependency isolation, remapping, incremental parity and catalog conflict OK',
);
