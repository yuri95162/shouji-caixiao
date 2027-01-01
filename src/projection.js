// A cloud checkpoint is immutable. Rebuild the working ledger by replaying only
// successful local events on a copy. No provisional ID is a cloud order number.
function sameFields(a, b) {
  if (!a || !b) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => k === 'useCount' || a[k] === b[k]);
}
function catalogDiff(before, after) {
  const seen = new Map(before.map((x) => [String(x.id), x])),
    ops = [];
  for (const item of after) {
    const old = seen.get(String(item.id));
    if (!sameFields(old, item)) ops.push({ id: item.id, before: old || null, after: item });
    seen.delete(String(item.id));
  }
  for (const old of seen.values()) ops.push({ id: old.id, before: old, after: null });
  return ops;
}
function catalogRows(data, x) {
  const map = new Map(data[x.kind].map((row) => [String(row.id), row]));
  for (const op of x.ops) {
    const key = String(op.id),
      current = map.get(key) || null;
    if (sameFields(current, op.after)) continue;
    check(sameFields(current, op.before), '相同资料已在其他设备修改，请核对');
    if (!op.after) {
      check(!data.inventory.some((i) => x.kind === 'products' && eq(i.productId, key)), '型号已有关联设备');
      if (x.kind === 'contacts')
        check(
          !data.records.some((r) => r.subtype === '销售出库' && eq(r.contactId, key)),
          '该客户有关联销售单，请保留客户档案',
        );
      map.delete(key);
    } else {
      const row = { ...op.after };
      if (x.kind === 'contacts' && current) row.useCount = current.useCount || 0;
      map.set(key, row);
    }
  }
  const rows = [...map.values()];
  unique(
    rows,
    x.kind === 'products' ? 'sku' : 'name',
    x.kind === 'products' ? '型号条码' : '单位名称',
    upper,
  );
  return rows;
}
function entryKeys(x) {
  if (x.kind === 'order')
    return [
      'contacts/' + x.order.contactId,
      ...x.order.lines.flatMap((l) => ['sn/' + l.sn, 'products/' + l.productId]),
    ];
  if (x.kind === 'stock') return ['sn/' + x.before.sn, 'sn/' + (x.edit.sn || x.before.sn)];
  return x.ops.map((op) => x.kind + '/' + op.id);
}
function applyLocal(data, x) {
  if (x.kind === 'stock') {
    const old = byId(data.inventory, x.edit.id);
    check(old && sameFields(old, x.before), '设备已被修改，请核对原单');
    correctStock(
      data,
      x.edit.id,
      x.edit.remove ? undefined : upper(x.edit.sn),
      x.edit.remove ? undefined : priceValue(x.edit.cost, true),
    );
    return;
  }
  if (x.kind !== 'order') {
    data[x.kind] = catalogRows(data, x);
    return;
  }
  const o = x.order,
    c = byId(data.contacts, o.contactId),
    idx = indexData(data);
  check(c && c.name === x.partner, '往来单位已变更，请核对');
  check(!data.records.some((r) => r.localId === x.localId), '已存在相同本机流水，请核对原回执');
  for (const l of o.lines) {
    const p = idx.products.get(String(l.productId));
    if (p) check(productName(p) === l.name, '型号已变更，请核对 ' + l.sn);
    if (o.side === 'out') {
      const stock = idx.available.get(l.sn);
      check(
        stock && stock.id === l.stockId && stock.purchasePrice === l.purchasePrice,
        '设备已售或库存已变更，请核对 ' + l.sn,
      );
    } else if (o.subtype === '退货入库') {
      const previous = idx.history.get(l.sn);
      check(
        previous &&
          previous.outboundId === l.originalId &&
          previous.salePrice === l.originalPrice &&
          previous.purchasePrice === l.purchasePrice,
        '原销售记录已变更，请核对 ' + l.sn,
      );
    }
  }
  const r = createRecord(data, o.side, o.subtype, c, o.lines, o.remark, new Date(x.time), x.localId);
  r.pending = true;
}
function project(book) {
  const data = structuredClone(book.base.data);
  const blocked = new Set();
  for (const x of book.queue) {
    const keys = entryKeys(x);
    if (x.epoch !== book.base.epoch) x.error = '云端曾恢复备份，请比对原始凭证';
    if (!x.error && keys.some((k) => blocked.has(k))) x.error = '关联的前一笔记录需要先核对';
    if (!x.error) {
      try {
        applyLocal(data, x);
      } catch (e) {
        x.error = e.message;
      }
    }
    if (x.error) {
      // A disputed order only blocks its serials, not the customer's other purchases.
      for (const k of keys) if (x.kind !== 'order' || k.startsWith('sn/')) blocked.add(k);
    }
  }
  return data;
}
function applyChanges(base, response) {
  if (!response.patches) return response;
  check(
    base.rev + response.patches.length === response.rev && response.epoch === base.epoch,
    '增量版本不连续',
  );
  const data = structuredClone(base.data);
  const rows = new Map(data.inventory.map((item, i) => [String(item.id), i]));
  let bytes = base.bytes;
  for (const patch of response.patches) {
    data.records.push(patch.record);
    for (const row of patch.inventory) {
      const i = rows.get(String(row.id));
      if (i == null) {
        rows.set(String(row.id), data.inventory.length);
        data.inventory.push(row);
      } else data.inventory[i] = row;
    }
    const c = byId(data.contacts, patch.contact.id);
    check(c, '增量缺少往来单位');
    Object.assign(c, patch.contact);
    data.settings.lastOrderNumber = patch.counter;
    bytes = patch.bytes;
  }
  const { user, stamp, epoch, rev, cap } = response;
  return { user, stamp, epoch, rev, cap, bytes, data };
}
// Remap outstanding drafts and dependent orders using the exact inbound batch.
function resolveLinks(item, cloud, receipt) {
  const ids = new Map();
  if (item.kind === 'order' && item.order.side === 'in')
    for (const row of cloud.data.inventory)
      if (row.inboundId === receipt) ids.set(item.localId + '@' + row.sn, row.id);
  return (target) => {
    if (!target) return;
    for (const line of target.lines || []) {
      if (ids.has(line.stockId)) line.stockId = ids.get(line.stockId);
      if (line.originalId === item.localId) line.originalId = receipt;
    }
  };
}
