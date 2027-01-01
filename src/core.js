const $ = (q, e = document) => e.querySelector(q),
  $$ = (q, e = document) => [...e.querySelectorAll(q)];
const str = (v) => String(v ?? '').trim(),
  upper = (v) => str(v).toUpperCase(),
  eq = (a, b) => String(a) === String(b);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x],
  );
const matches = (q, ...values) => !q || upper(values.join(' ')).includes(upper(q));
function check(value, msg) {
  if (!value) throw Error(msg);
  return value;
}
const pad = (x) => String(x).padStart(2, '0');
const dateKey = (d = new Date()) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
const clock = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const dayAt = (offset, d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);
function readTime(s) {
  if (!s) return null;
  let raw = str(s)
    .replace(/年|月/g, '/')
    .replace(/日/g, '')
    .replace(/^(20\d\d)-(\d\d)-(\d\d)$/, '$1/$2/$3');
  const calendar = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?=$|\D)/);
  if (calendar) {
    const [, year, month, day] = calendar.map(Number);
    if (month < 1 || month > 12 || day < 1 || day > new Date(year, month, 0).getDate()) return null;
  }
  const cn = raw.match(/(上午|下午)\s*(\d{1,2}):/);
  if (cn) raw = raw.replace(cn[0], (Number(cn[2]) % 12) + (cn[1] === '下午' ? 12 : 0) + ':');
  const d = new Date(raw);
  return Number.isNaN(+d) ? null : d;
}
const timeOf = (r) => readTime(r.dateISO) || readTime(r.date);
const when = (r) => (timeOf(r) ? dateKey(timeOf(r)) : '');
const stamp = (r) => (timeOf(r) ? when(r) + ' ' + clock(timeOf(r)) : r.date || '日期不详');
const cents = (v) => Math.round((Number(v) || 0) * 100);
const yuan = (c) => c / 100;
const fmt = (v) =>
  Number(v).toLocaleString('en-US', {
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
  });
const money = (c) => (c < 0 ? '−' : '') + '¥' + fmt(Math.abs(yuan(c)));
const sum = (list, fn) => list.reduce((t, r) => t + fn(r), 0);
function priceValue(v, zero = false) {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(str(v))) return null;
  const n = cents(v);
  return n || zero ? n : null;
}
const uid = () => globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
const validSN = (s) => /^[A-Z0-9_-]{1,50}$/.test(s);
const validSKU = (s) => /^[A-Z0-9][A-Z0-9_./+-]{0,49}$/.test(s);
const productName = (p) =>
  p ? [p.brand, p.model, p.storage, p.color].filter(Boolean).join(' ') : '历史型号';
const byId = (list, id) => list.find((x) => eq(x.id, id));
const isIn = (r) => r.type === '入库',
  isReturn = (r) => r.subtype === '退货入库' && r.linkedReturn === true;
const isSale = (r) => r.subtype === '销售出库' || isReturn(r);
const saleAmount = (r) => (isReturn(r) ? -cents(r.totalCost) : cents(r.totalSale));
const profit = (r) => cents(r.totalProfit);
const amount = (r) => cents(isIn(r) ? r.totalCost : r.totalSale);
const prices = (r) => r.items.map((it) => cents(r.snPrices[it.sn]));
const types = { in: ['采购入库', '退货入库', '调拨入库'], out: ['销售出库', '调拨出库', '退货出库'] };
const defaultProducts = [
  [1, 'MTP03', 'Apple', 'iPhone 15', '128GB', '黑色'],
  [2, 'MTP33', 'Apple', 'iPhone 15', '256GB', '黑色'],
  [3, 'MYLN3', 'Apple', 'iPhone 16 Pro', '128GB', '黑色钛金属'],
  [4, 'MYTM3', 'Apple', 'iPhone 16 Pro Max', '256GB', '黑色钛金属'],
  [5, 'MG034', 'Apple', 'iPhone 17 Pro Max', '256GB', '银色'],
].map(([id, sku, brand, model, storage, color]) => ({ id, sku, brand, model, storage, color }));
const fresh = () => ({
  products: defaultProducts.map((p) => ({ ...p })),
  inventory: [],
  records: [],
  contacts: [],
  settings: { operator: '管理员', lastOrderNumber: 0 },
});
const DBKEY = 'wenbin:v4:',
  MODE = DBKEY + 'mode';
let db,
  mode,
  rawVersion,
  loadFailure = '',
  busy = false,
  indices,
  loadNotes = [];
const dataKey = () => DBKEY + mode;
function indexData(d) {
  const map = (xs) => new Map(xs.map((x) => [String(x.id), x]));
  const stock = d.inventory.filter((x) => x.status === '在库');
  return {
    products: map(d.products),
    records: map(d.records),
    stock,
    available: new Map(stock.map((x) => [x.sn, x])),
    history: new Map(d.inventory.map((x) => [x.sn, x])),
    counts: stock.reduce(
      (m, x) => m.set(String(x.productId), (m.get(String(x.productId)) || 0) + 1),
      new Map(),
    ),
  };
}
const prod = (id) => indices.products.get(String(id)),
  record = (id) => indices.records.get(String(id)),
  stockName = (x) =>
    prod(x.productId)
      ? productName(prod(x.productId))
      : record(x.inboundId)?.items.find((it) => it.sn === x.sn)?.productInfo || '历史型号';
function unique(rows, key, label, fold = str) {
  const seen = new Set();
  for (const x of rows) {
    const v = fold(x[key]);
    check(v && !seen.has(v), label + '缺失或重复 ' + v);
    seen.add(v);
  }
}
function recalc(r) {
  r.quantity = r.items.length;
  const total = sum(prices(r), (v) => v);
  check(Number.isSafeInteger(total), '单据金额超出计算范围');
  if (isIn(r)) r.totalCost = yuan(total);
  else r.totalSale = yuan(total);
  if (!isIn(r) || isReturn(r)) {
    const cost = sum(r.items, (it) => cents(it.purchasePrice));
    r.totalProfit = yuan((isIn(r) ? -1 : 1) * (total - cost));
  }
}
// Read V2 and V3 through the same validation path. Never write to the original keys.
// Keep generated and imported sequences within the same 12-digit domain.
const MAX_SEQUENCE = 1000000000000;
const MAX_IMPORT_SEQUENCE = MAX_SEQUENCE - 1;
function normalizeBackup(raw) {
  const src = raw?.data ?? raw,
    notes = [];
  check(
    src && ['products', 'contacts', 'inventory', 'records'].every((k) => Array.isArray(src[k])),
    '备份缺少型号、往来单位、库存或单据列表',
  );
  const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  for (const obj of [raw, src]) {
    check(object(obj), '备份结构无效');
    check(
      obj.version === undefined ||
        (['1', '2', '3'].includes(String(obj.version)) && ['number', 'string'].includes(typeof obj.version)),
      '备份版本不支持，请核对文件',
    );
    check(obj.book === undefined || obj.book === 'live', '只允许恢复正式账本，不能导入演示数据');
  }
  check(src.settings === undefined || object(src.settings), '账本设置格式错误');
  for (const [key, title] of Object.entries({
    products: '型号',
    contacts: '单位',
    inventory: '库存',
    records: '单据',
  }))
    check(src[key].every(object), title + '列表含无效行');
  const counter = src.settings?.lastOrderNumber;
  check(
    counter === undefined || (['number', 'string'].includes(typeof counter) && /^\d+$/.test(String(counter))),
    '单号计数无效',
  );
  function limited(x, label, n) {
    const v = str(x);
    check(v.length <= n, label + '不能超过 ' + n + ' 个字符');
    return v;
  }
  const id = (x) => {
    limited(x, '编号', 128);
    check(['string', 'number'].includes(typeof x) && str(x) && str(x) === String(x), '存在无效编号');
    return x;
  };
  const val = (v, label, negative = false) => {
    check(
      ['string', 'number'].includes(typeof v) &&
        str(v) &&
        /^-?\d+(?:\.\d+)?$/.test(str(v)) &&
        Math.abs(+v - yuan(cents(v))) < 0.000001 &&
        Number.isFinite(+v) &&
        (negative || +v >= 0) &&
        Number.isSafeInteger(cents(v)),
      label + '无效',
    );
    return yuan(cents(v));
  };
  const products = src.products.map((p) => ({
    id: id(p.id),
    sku: upper(p.sku),
    brand: limited(p.brand, '品牌', 80),
    model: limited(p.model, '型号', 80),
    storage: limited(p.storage, '规格', 80),
    color: limited(p.color, '颜色', 80),
  }));
  unique(products, 'id', '型号编号');
  unique(products, 'sku', '型号条码');
  check(
    products.every((p) => validSKU(p.sku) && p.brand && p.model && p.storage),
    '型号信息不完整或条码格式错误',
  );
  const contacts = src.contacts.map((c) => ({
    id: id(c.id),
    name: limited(c.name, '单位名称', 120),
    initial: limited(upper(c.initial), '首字母', 120),
    type: c.type || '供应商',
    person: limited(c.person, '联系人', 60),
    phone: limited(c.phone, '电话', 40),
    address: limited(c.address, '地址', 300),
    useCount: Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, parseInt(c.useCount) || 0)),
  }));
  unique(contacts, 'id', '单位编号');
  unique(contacts, 'name', '单位名称', upper);
  check(
    contacts.every((c) => ['客户', '供应商'].includes(c.type)),
    '单位类型无效',
  );
  const missingSale = new Set();
  const inventory = src.inventory.map((x) => {
    check(validSN(upper(x.sn)) && ['在库', '已出库'].includes(x.status), '序列号或库存状态无效');
    const row = {
      id: id(x.id),
      productId: id(x.productId),
      sn: upper(x.sn),
      status: x.status,
      purchasePrice: val(x.purchasePrice, '入库成本'),
      inboundDate: limited(x.inboundDate, '入库日期', 100),
      inboundId: id(x.inboundId),
      outboundId: x.outboundId == null ? null : id(x.outboundId),
      outboundDate: limited(x.outboundDate, '出库日期', 100),
      salePrice: val(x.salePrice ?? 0, '出库价'),
      profit: val(x.profit ?? 0, '毛利', true),
    };
    if (x.salePrice == null) missingSale.add(row);
    return row;
  });
  // Some V2 batches reused a timestamp ID. Records reference SN and order ID, never the row ID.
  const stockIds = new Set();
  let rekeyed = 0;
  for (const x of inventory) {
    if (stockIds.has(String(x.id))) {
      x.id = uid();
      rekeyed++;
    }
    stockIds.add(String(x.id));
  }
  if (rekeyed) notes.push('已为 ' + rekeyed + ' 条内部编号重复的库存分配新编号，序列号保持不变。');
  unique(
    inventory.filter((x) => x.status === '在库'),
    'sn',
    '在库序列号',
  );
  const arrivals = new Map(),
    departures = new Map();
  const ref = (rid, s) => JSON.stringify([String(rid), s]);
  for (const x of inventory) {
    const k = ref(x.inboundId, x.sn);
    check(!arrivals.has(k), '重复的入库明细');
    arrivals.set(k, x);
    if (x.status === '已出库') {
      const key = ref(id(x.outboundId), x.sn);
      check(!departures.has(key), '重复的出库明细');
      departures.set(key, x);
    } else check(x.outboundId == null, '在库设备含有出库单号');
  }
  let corrected = 0,
    unlinked = 0,
    undated = 0,
    summary = 0;
  const records = src.records.map((o) => {
    const inbound = isIn(o),
      opts = types[inbound ? 'in' : 'out'];
    const r = {
      id: str(id(o.id)),
      type: o.type,
      subtype: str(o.subtype) || opts[0],
      date: limited(o.date, '日期', 100),
      dateISO: limited(o.dateISO, '日期', 100),
      operator: limited(o.operator, '经办人', 128),
      remark: limited(o.remark, '备注', 500),
      items: [],
      snPrices: {},
      quantity: Number(o.quantity),
    };
    check((inbound || o.type === '出库') && opts.includes(r.subtype), '单据类型无效 ' + r.id);
    if (r.dateISO) check(readTime(r.dateISO), '单据日期无效 ' + r.id);
    if (!timeOf(r)) undated++;
    r[inbound ? 'supplier' : 'customer'] = limited(inbound ? o.supplier : o.customer, '单据单位', 120);
    if (o.localId != null) {
      check(
        typeof o.localId === 'string' && /^L[A-Z0-9]{8}-[0-9]{5,12}$/.test(o.localId),
        '本机流水号格式错误',
      );
      r.localId = o.localId;
      r.confirmedAt = limited(o.confirmedAt, '同步时间', 50);
      check(readTime(r.confirmedAt), '同步时间无效 ' + r.id);
    }
    if (o.contactId != null) r.contactId = id(o.contactId);
    if (o.linkedReturn === true && r.subtype === '退货入库') r.linkedReturn = true;
    if (r.subtype === '退货入库' && !isReturn(r)) unlinked++;
    check(Array.isArray(o.items) || o.items == null, '单据明细格式错误 ' + r.id);
    const seen = new Set();
    const oldPrices = new Map(Object.entries(o.snPrices || {}).map(([sn, p]) => [upper(sn), p]));
    for (const it of o.items || []) {
      check(object(it), '单据明细格式错误 ' + r.id);
      const sn = upper(it.sn),
        x = (inbound ? arrivals : departures).get(ref(r.id, sn));
      check(
        validSN(sn) && !seen.has(sn) && x && eq(x.productId, it.productId),
        '明细与库存不匹配 ' + r.id + ' / ' + sn,
      );
      seen.add(sn);
      if (!inbound)
        check(
          oldPrices.get(sn) != null || (!missingSale.has(x) && x.salePrice > 0),
          '出库单缺少可靠的售价 ' + r.id + ' / ' + sn,
        );
      const p = isReturn(r)
        ? val(oldPrices.get(sn), '退款金额')
        : inbound
          ? x.purchasePrice
          : val(oldPrices.get(sn) ?? x.salePrice, '出库价');
      if (isReturn(r)) check(p > 0, '退款金额必须大于零 ' + sn);
      if (inbound && !isReturn(r) && cents(oldPrices.get(sn)) !== cents(x.purchasePrice)) corrected++;
      if (!inbound) {
        check(p > 0, '出库单价必须大于零 ' + sn);
        check(!x.salePrice || cents(x.salePrice) === cents(p), '出库价格冲突 ' + sn);
        x.salePrice = p;
        x.profit = yuan(cents(p) - cents(x.purchasePrice));
      }
      r.snPrices[sn] = p;
      const line = {
        sn,
        productId: x.productId,
        purchasePrice: x.purchasePrice,
        productInfo: limited(it.productInfo || it.productName, '历史型号', 512),
        inboundDate: limited(it.inboundDate, '入库日期', 100),
      };
      if (isReturn(r)) line.originalId = str(id(it.originalId));
      r.items.push(line);
    }
    if (r.items.length) {
      recalc(r);
      if (r.quantity !== +o.quantity || amount(r) !== amount(o) || (isSale(r) && profit(r) !== profit(o)))
        corrected++;
    } else {
      check(Number.isSafeInteger(r.quantity) && r.quantity > 0, '空单据 ' + r.id);
      if (inbound) r.totalCost = val(o.totalCost, '入库金额');
      else {
        r.totalSale = val(o.totalSale, '出库金额');
        r.totalProfit = val(o.totalProfit, '毛利', true);
      }
      check(!isReturn(r), '退货单缺少明细');
      summary++;
    }
    return r;
  });
  unique(records, 'id', '单据编号');
  unique(
    records.filter((x) => x.localId),
    'localId',
    '本机流水号',
  );
  const settings = {
    operator: limited(src.settings?.operator, '经办人', 128) || '管理员',
    lastOrderNumber: Number(src.settings?.lastOrderNumber || 0),
  };
  check(Number.isSafeInteger(settings.lastOrderNumber) && settings.lastOrderNumber >= 0, '单号计数无效');
  const result = { products, contacts, inventory, records, settings },
    idx = indexData(result);
  const returns = new Map();
  const tracked = new Set(),
    returned = new Set(),
    serials = new Set();
  for (const r of records) {
    const key = Number(r.id.match(/^(?:IN|OUT)(\d+)$/)?.[1]);
    check(
      Number.isNaN(key) || (Number.isSafeInteger(key) && key <= MAX_IMPORT_SEQUENCE),
      '历史单号超出可恢复范围',
    );
    if (Number.isSafeInteger(key)) settings.lastOrderNumber = Math.max(key, settings.lastOrderNumber);
    for (const it of r.items) {
      tracked.add(ref(r.id, it.sn));
      if (isReturn(r)) {
        const k = ref(it.originalId, it.sn),
          past = departures.get(k);
        check(
          past &&
            idx.records.get(it.originalId)?.subtype === '销售出库' &&
            !returned.has(k) &&
            eq(past.productId, it.productId) &&
            past.purchasePrice === it.purchasePrice,
          '原销售单与退货单不匹配 ' + it.sn,
        );
        returned.add(k);
        returns.set(ref(r.id, it.sn), past);
      }
    }
  }
  const previous = new Map();
  for (const [k, x] of arrivals) {
    const receipt = idx.records.get(String(x.inboundId));
    check(tracked.has(k) && isIn(receipt), '缺少入库明细 ' + x.sn);
    if (isReturn(receipt)) {
      const last = previous.get(x.sn);
      check(last && returns.get(k) === last, '退货必须关联该序列号的上一笔销售 ' + x.sn);
      const sold = idx.records.get(String(last.outboundId));
      if (sold.contactId != null && receipt.contactId != null)
        check(eq(sold.contactId, receipt.contactId), '退货客户与原销售单不一致 ' + x.sn);
      if (timeOf(sold) && timeOf(receipt)) check(timeOf(sold) <= timeOf(receipt), '退货时间早于销售 ' + x.sn);
    } else check(!serials.has(x.sn), '序列号在不同入库单重复 ' + x.sn);
    previous.set(x.sn, x);
    serials.add(x.sn);
  }
  for (const [k, x] of departures) {
    const receipt = idx.records.get(String(x.inboundId)),
      dispatch = idx.records.get(String(x.outboundId));
    if (dispatch && timeOf(receipt) && timeOf(dispatch))
      check(timeOf(receipt) <= timeOf(dispatch), '出库时间早于入库 ' + x.sn);
    check(tracked.has(k) && !isIn(idx.records.get(String(x.outboundId))), '缺少出库明细 ' + x.sn);
  }
  const missing = inventory.filter((x) => !idx.products.has(String(x.productId))).length;
  check(settings.lastOrderNumber <= MAX_IMPORT_SEQUENCE, '备份单号计数过大，无法安全续号，请核对后再恢复');
  if (corrected) notes.push('已按库存成本和出库明细修正 ' + corrected + ' 处价格或合计差异。');
  if (missing) notes.push(missing + ' 台设备的型号已删除，保留历史名称。');
  if (unlinked) notes.push(unlinked + ' 笔旧退货未关联销售单，仅计入库存。');
  if (undated) notes.push(undated + ' 笔日期不明，仅在不限日期时显示。');
  if (summary) notes.push(summary + ' 笔历史单据仅包含汇总。');
  return { data: result, notes };
}
function createRecord(data, side, subtype, contact, lines, remark = '', now = new Date(), provisional = '') {
  const inbound = side === 'in',
    returning = subtype === '退货入库';
  check(lines.length && types[side].includes(subtype) && contact, '请补全单据信息');
  const idx = indexData(data);
  const n = data.settings.lastOrderNumber + 1;
  const id = provisional || (inbound ? 'IN' : 'OUT') + String(n).padStart(5, '0');
  check(Number.isSafeInteger(n) && n < MAX_SEQUENCE && !idx.records.has(id), '单号不可用');
  const r = {
    id,
    type: inbound ? '入库' : '出库',
    subtype,
    date: now.toLocaleString('zh-CN'),
    dateISO: now.toISOString(),
    items: [],
    snPrices: {},
    [inbound ? 'supplier' : 'customer']: contact.name,
    operator: data.settings.operator,
    contactId: contact.id,
    remark,
  };
  if (returning) r.linkedReturn = true;
  const apply = [];
  const seen = new Set();
  for (const l of lines) {
    const sn = upper(l.sn),
      price = priceValue(l.price),
      p = idx.products.get(String(l.productId));
    check(validSN(sn) && !seen.has(sn), '序列号错误或重复 ' + sn);
    seen.add(sn);
    check(price !== null, '请填写有效单价 ' + sn);
    const item = { sn, productId: l.productId, productInfo: productName(p) };
    if (!p) {
      const old = idx.history.get(sn);
      const oldLine = idx.records.get(String(old?.inboundId))?.items.find((x) => x.sn === sn);
      if (oldLine?.productInfo) item.productInfo = oldLine.productInfo;
    }
    if (inbound) {
      const prev = idx.history.get(sn);
      check(!idx.available.has(sn), '序列号已在库 ' + sn);
      if (returning) {
        const original = prev && idx.records.get(String(prev.outboundId));
        check(
          prev &&
            original?.subtype === '销售出库' &&
            eq(prev.productId, l.productId) &&
            eq(l.originalId, prev.outboundId),
          '找不到对应销售记录 ' + sn,
        );
        check(
          original.contactId != null
            ? eq(contact.id, original.contactId)
            : contact.name === original.customer,
          '请使用原销售单对应的客户',
        );
        check(!timeOf(original) || timeOf(original) <= now, '销售日期晚于当前时间，请核对服务器时间');
        item.originalId = prev.outboundId;
        item.purchasePrice = prev.purchasePrice;
      } else {
        check(!prev, '该序列号已有记录，请核对或使用退货入库');
        check(p, '型号已变更，请重新选择');
        item.purchasePrice = yuan(price);
      }
      apply.push(() =>
        data.inventory.push({
          id: provisional ? provisional + '@' + sn : uid(),
          productId: item.productId,
          sn,
          status: '在库',
          purchasePrice: item.purchasePrice,
          inboundDate: r.date,
          inboundId: id,
        }),
      );
    } else {
      const x = idx.available.get(sn);
      check(
        x && eq(x.productId, l.productId) && x.purchasePrice === l.purchasePrice && eq(x.id, l.stockId),
        '库存已变更，请重新添加 ' + sn,
      );
      const arrival = timeOf(idx.records.get(String(x.inboundId)));
      check(!arrival || arrival <= now, '入库日期晚于当前时间，请核对服务器时间');
      Object.assign(item, { purchasePrice: x.purchasePrice, inboundDate: x.inboundDate });
      apply.push(() =>
        Object.assign(x, {
          status: '已出库',
          outboundId: id,
          outboundDate: r.date,
          salePrice: yuan(price),
          profit: yuan(price - cents(x.purchasePrice)),
        }),
      );
    }
    r.items.push(item);
    r.snPrices[sn] = yuan(price);
  }
  recalc(r);
  for (const update of apply) update();
  if (!provisional) data.settings.lastOrderNumber = n;
  data.records.push(r);
  contact.useCount = (contact.useCount || 0) + 1;
  return r;
}
function correctStock(d, id, sn, price) {
  const x = byId(d.inventory, id),
    r = x && byId(d.records, x.inboundId);
  check(x?.status === '在库' && r && isIn(r), '仅可更正在库设备');
  check(!isReturn(r), '关联退货凭证不能单独修改或删除，请核对原销售单');
  const it = r.items.find((i) => i.sn === x.sn);
  check(it, '入库明细不存在');
  if (sn !== undefined) {
    check(validSN(sn) && price !== null, '序列号或成本价无效');
    check(!d.inventory.some((i) => i !== x && i.sn === sn), '序列号已存在');
    delete r.snPrices[x.sn];
    it.sn = x.sn = sn;
    r.snPrices[sn] = it.purchasePrice = x.purchasePrice = yuan(price);
  } else {
    delete r.snPrices[x.sn];
    d.inventory = d.inventory.filter((i) => i !== x);
    r.items = r.items.filter((i) => i !== it);
    if (!r.items.length) d.records = d.records.filter((i) => i !== r);
  }
  if (r.items.length) recalc(r);
}

if (typeof module !== 'undefined')
  module.exports = {
    MAX_SEQUENCE,
    MAX_IMPORT_SEQUENCE,
    fresh,
    normalizeBackup,
    createRecord,
    byId,
    indexData,
    correctStock,
    priceValue,
  };
