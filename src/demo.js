// A separate, balanced sample ledger. Every metric is calculated from these transactions.
function makeDemo() {
  const d = fresh(),
    now = new Date();
  d.products = [
    ['MYTM3', 'iPhone 16 Pro Max', '256GB', '原色钛金属', 8580],
    ['MYLN3', 'iPhone 16 Pro', '128GB', '黑色钛金属', 6990],
    ['MYEE3', 'iPhone 16', '128GB', '群青色', 4990],
    ['MTV13', 'iPhone 15 Pro', '256GB', '白色钛金属', 6180],
    ['MTP03', 'iPhone 15', '128GB', '粉色', 3999],
    ['MG034', 'iPhone 17 Pro Max', '256GB', '银色', 9390],
    ['SM-S9380', 'Galaxy S25 Ultra', '512GB', '钛灰色', 7730],
  ].map(([sku, model, storage, color], i) => ({
    id: i + 1,
    sku,
    brand: i === 6 ? 'Samsung' : 'Apple',
    model,
    storage,
    color,
  }));
  d.contacts = [
    ['华盛数码', 'HSSM'],
    ['远航电子', 'YHDZ'],
    ['星联科技', 'XLKJ'],
    ['天音通信', 'TYTX'],
    ['优品数码', 'YPSM'],
    ['嘉诚手机专营店', 'JCSJ'],
    ['畅联科技', 'CLKJ'],
    ['新创数码', 'XCSM'],
  ].map(([name, initial], i) => ({
    id: i + 1,
    name,
    initial,
    type: i > 3 ? '客户' : '供应商',
    useCount: 0,
    phone: '',
    person: '',
    address: '',
  }));
  const base = [8580, 6990, 4990, 6180, 3999, 9390, 7730];
  let counter = 0,
    seed = 23;
  const rand = (n) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  function batch(day, h, m, order) {
    const t = dayAt(day, now);
    t.setHours(h, m, rand(59));
    if (day === 0) {
      const elapsed = +now - +dayAt(0, now);
      t.setTime(+dayAt(0, now) + Math.floor(elapsed * ((h * 60 + m) / 1080)));
    }
    const incoming = order > 0,
      lines = [];
    const p = rand(7) + 1;
    for (let i = 0; i < Math.abs(order); i++) {
      if (incoming) {
        const productId = day < -6 ? 1 + rand(7) : p;
        lines.push({
          productId,
          sn: 'W' + (++counter).toString(36).toUpperCase().padStart(3, '0') + 'K' + (100000 + rand(900000)),
          price: base[productId - 1] - rand(8) * 10,
        });
      } else {
        const x = d.inventory.filter((x) => x.status === '在库')[i];
        lines.push({ ...x, stockId: x.id, price: x.purchasePrice + 170 + rand(15) * 25 });
      }
    }
    const side = incoming ? 'in' : 'out';
    createRecord(d, side, types[side][0], d.contacts[incoming ? rand(4) : rand(4) + 4], lines, '', t);
  }
  const prior = [
    [13, 9],
    [10, 15],
    [12, 10],
    [19, 6],
    [14, 8],
    [9, 13],
    [18, 10],
  ];
  const weeks = [
    [16, 6],
    [21, 12],
    [13, 8],
    [11, 16],
    [17, 10],
    [15, 14],
    [24, 18],
  ];
  let start = 128 - sum([...prior, ...weeks], ([a, b]) => a - b);
  batch(-52, 10, 10, start);
  for (let i = -51; i < -13; i++) {
    const n = 2 + rand(12);
    batch(i, 9, 15, n);
    batch(i, 14, 27, -n);
  }
  prior.forEach(([a, b], i) => {
    batch(i - 13, 9, 15, a);
    batch(i - 13, 14, 27, -b);
  });
  weeks.forEach(([a, b], i) => {
    batch(i - 6, 9, 13, a - 5);
    batch(i - 6, 10, 40, 3 - b);
    batch(i - 6, 14, 26, 5);
    batch(i - 6, 17, 49, -3);
  });
  // Arrange batches by model, keeping each device and both of its order lines in agreement.
  const ids = [
    ...Array(42).fill(1),
    ...Array(32).fill(2),
    ...Array(24).fill(3),
    ...Array(17).fill(4),
    ...Array(8).fill(5),
    ...Array(5).fill(7),
  ];
  const stock = d.inventory.filter((x) => x.status === '在库');
  const plan = [
    [1, 1, 2, 2, 3, 4],
    [6, 1, 1, 2, 2, 4, 5, 3, 3, 1, 1, 2],
    [1, 2, 4, 4, 3, 3, 2, 1],
    [6, 6, 1, 1, 2, 2, 3, 4, 5, 7, 1, 1, 1, 2, 1, 1],
    [3, 3, 2, 2, 4, 4, 1, 5, 5, 5],
    [1, 1, 1, 2, 2, 2, 4, 4, 3, 3, 2, 2, 2, 2],
    [1, 1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 6, 6, 1, 2, 2, 2, 2],
  ];
  const sold = d.inventory.filter((x) => x.status === '已出库').slice(-sum(weeks, (w) => w[1]));
  function assign(x, pid, margin) {
    const a = byId(d.records, x.inboundId),
      b = byId(d.records, x.outboundId);
    x.productId = pid;
    x.purchasePrice = base[pid - 1] - rand(9) * 10;
    a.snPrices[x.sn] = x.purchasePrice;
    if (b) {
      x.profit = margin;
      x.salePrice = x.purchasePrice + x.profit;
      b.snPrices[x.sn] = x.salePrice;
    }
    for (const r of [a, b].filter(Boolean)) {
      Object.assign(
        r.items.find((l) => l.sn === x.sn),
        { productId: pid, productInfo: productName(d.products[pid - 1]), purchasePrice: x.purchasePrice },
      );
      recalc(r);
    }
  }
  let pos = 0;
  plan.forEach((group, i) =>
    group.forEach((pid) => assign(sold[pos++], pid, [290, 240, 270, 210, 315, 245, 290][i] + rand(7) * 10)),
  );
  const ordered = [...ids.slice(5), ...ids.slice(0, 5)];
  stock.forEach((x, i) => assign(x, ordered[i]));
  return d;
}
