let period = '7',
  group = 'model',
  bucket = [],
  chartData = [],
  marker = -1;
const palette = ['#3275fa', '#55b9ff', '#26c4a5', '#ffb348', '#9774f8'];
function dailyTotals() {
  const sums = new Map();
  for (const r of db.records) {
    const k = when(r);
    if (!sums.has(k)) sums.set(k, { net: 0, in: 0, out: 0, profit: 0, sales: 0 });
    const x = sums.get(k);
    x[isIn(r) ? 'in' : 'out'] += r.quantity;
    x.net += (isIn(r) ? 1 : -1) * r.quantity;
    if (isSale(r)) {
      x.sales += saleAmount(r);
      x.profit += profit(r);
    }
  }
  let balance = indices.stock.length;
  return Array.from({ length: 10 }, (_, i) => {
    const x = sums.get(dateKey(dayAt(-i))) || { net: 0, in: 0, out: 0, profit: 0, sales: 0 };
    const stock = balance;
    balance -= x.net;
    return { ...x, stock };
  }).reverse();
}
// Piecewise cubic interpolation with horizontal tangents at local extrema.
function pathFor(points) {
  if (!points.length) return '';
  let d = 'M' + points[0].join(',');
  const diffs = points.slice(1).map((p, i) => p[1] - points[i][1]);
  const slopes = points.map((p, i) => {
    const a = diffs[i - 1],
      b = diffs[i];
    if (i === 0) return b;
    if (i === points.length - 1) return a;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1],
      [xx, yy] = points[i],
      dx = (xx - x) / 3;
    d += ' C' + [x + dx, y + slopes[i - 1] / 3, xx - dx, yy - slopes[i] / 3, xx, yy].join(' ');
  }
  return d;
}
function spark(series, id) {
  const max = Math.max(...series),
    min = Math.min(...series);
  const points = series.map((v, i) => [
      (i * 104) / (series.length - 1),
      max === min ? 30 : 35 - ((v - min) / (max - min)) * 31,
    ]),
    d = pathFor(points);
  return (
    '<svg aria-hidden="true" class="spark" viewBox="0 0 104 47" preserveAspectRatio="none"><defs><linearGradient id="spark' +
    id +
    '" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".23"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="' +
    d +
    ' L104 47H0Z" fill="url(#spark' +
    id +
    ')"/><path d="' +
    d +
    '" stroke="currentColor" stroke-width="2.15" vector-effect="non-scaling-stroke" stroke-linecap="round" fill="none"/></svg>'
  );
}
function metrics() {
  const days = dailyTotals();
  return (
    '<div class="metrics">' +
    [
      ['stock', '当前库存', 'package', 'blue'],
      ['in', '今日入库', 'download', 'green'],
      ['out', '今日出库', 'upload', 'orange'],
      ['profit', '今日毛利', 'wallet', 'violet'],
    ]
      .map(([key, title, ic, tone]) => {
        const series = days.map((x) => x[key]),
          n = series.at(-1),
          prev = series.at(-2),
          diff = n - prev;
        const pct = prev
          ? (Math.abs(diff / prev) * 100).toFixed(1) + '%'
          : key === 'profit'
            ? money(Math.abs(diff))
            : fmt(Math.abs(diff)) + ' 台';
        const note = diff
          ? '<b class="' +
            (diff > 0 ? 'up' : 'down') +
            '">' +
            icon(diff > 0 ? 'arrow-up-right' : 'arrow-down-right', 14) +
            pct +
            '</b>'
          : '<b>持平</b>';
        return (
          '<button class="card metric ' +
          tone +
          '" ' +
          attr('metric', key) +
          '><span class="metric-label"><span class="tile">' +
          icon(ic, 21) +
          '</span>' +
          title +
          '</span><strong>' +
          (key === 'profit' ? money(n) : fmt(n) + '<small>台</small>') +
          '</strong><span class="compare">较昨日 ' +
          note +
          '</span>' +
          spark(series, key) +
          '</button>'
        );
      })
      .join('') +
    '</div>'
  );
}
actions.metric = (k) =>
  k === 'stock'
    ? go('stock')
    : go(k === 'profit' ? 'finance' : 'records', {
        from: dateKey(),
        to: dateKey(),
        kind: k === 'profit' ? '' : k === 'in' ? '入库' : '出库',
      });
function chartPanel() {
  return (
    '<section class="card graph"><div class="card-head"><h2>销售趋势</h2>' +
    segment(
      'period',
      [
        ['7', '近 7 天'],
        ['month', '本月'],
        ['quarter', '本季度'],
        ['year', '本年'],
      ],
      period,
    ) +
    '</div><div id="salesPlot"></div></section>'
  );
}
function drawSales() {
  const target = $('#salesPlot');
  if (!target) return;
  const now = new Date(),
    y = now.getFullYear(),
    m = now.getMonth(),
    daily = period === '7' || period === 'month';
  const start =
    period === '7'
      ? dayAt(-6)
      : new Date(y, period === 'month' ? m : period === 'quarter' ? Math.floor(m / 3) * 3 : 0, 1);
  const endKey = dateKey(now);
  const series = new Map();
  const key = (d) => (daily ? dateKey(d) : dateKey(d).slice(0, 7));
  let at = start;
  while (dateKey(at) <= endKey) {
    series.set(key(at), {
      label: daily ? at.getMonth() + 1 + '/' + pad(at.getDate()) : at.getMonth() + 1 + '月',
      sales: 0,
      qty: 0,
      date: at,
    });
    at = daily ? dayAt(1, at) : new Date(y, at.getMonth() + 1, 1);
  }
  for (const r of db.records) {
    if (!isSale(r) || !timeOf(r) || when(r) > endKey) continue;
    const row = series.get(key(timeOf(r)));
    if (!row) continue;
    row.sales += saleAmount(r);
    row.qty += r.quantity * (isReturn(r) ? -1 : 1);
  }
  chartData = [...series.values()];
  const vals = chartData.map((x) => yuan(x.sales)),
    count = vals.length;
  const max = Math.max(...vals, 0),
    min = Math.min(...vals, 0),
    width = Math.max(210, target.clientWidth);
  const height = target.clientHeight - 55;
  const stepBase = Math.max(1, (max - min) / 4),
    unit = 10 ** Math.floor(Math.log10(stepBase));
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => v * unit >= stepBase) * unit;
  const low = Math.floor(min / step) * step,
    high = Math.max(low + step * 4, Math.ceil(max / step) * step);
  const axis = (v) => (Math.abs(v) >= 10000 ? fmt(v / 10000) + '万' : fmt(v));
  const left = Math.max(
      31,
      Math.max(
        ...Array.from(
          { length: Math.round((high - low) / step) + 1 },
          (_, i) => axis(low + i * step).length,
        ),
      ) *
        7 +
        16,
    ),
    right = width - 18,
    top = 18,
    bottom = height - 29;
  const yOf = (v) => bottom - ((v - low) / (high - low)) * (bottom - top);
  const points = vals.map((v, i) => [
    count > 1 ? left + ((right - left) * i) / (count - 1) : (left + right) / 2,
    yOf(v),
  ]);
  const line = pathFor(points);
  let grid = '';
  for (let v = low; v <= high; v += step) {
    const Y = yOf(v);
    grid +=
      '<text x="' +
      (left - 13) +
      '" y="' +
      (Y + 4) +
      '" text-anchor="end">' +
      axis(v) +
      '</text><path d="M' +
      left +
      ' ' +
      Y +
      'H' +
      right +
      '" stroke="var(--grid)" stroke-dasharray="4 4"/>';
  }
  const gap = Math.ceil((count - 1) / Math.max(1, Math.floor((right - left) / 42)));
  points.forEach(([x, y], i) => {
    if (i === count - 1 || (i % gap === 0 && count - 1 - i >= gap * 0.65)) {
      grid +=
        '<text x="' +
        x +
        '" y="' +
        (height - 4) +
        '" text-anchor="middle">' +
        chartData[i].label +
        '</text>';
    }
  });

  target.innerHTML =
    '<div class="chart-sum"><strong>' +
    money(sum(chartData, (x) => x.sales)) +
    '</strong><span>累计销售额</span></div><div class="plot" tabindex="0" role="group" aria-label="销售额，左右键查看，回车查看明细"><svg width="' +
    width +
    '" height="' +
    height +
    '" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '"><defs><linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#3585ff" stop-opacity=".24"/><stop offset="1" stop-color="#3585ff" stop-opacity=".015"/></linearGradient></defs>' +
    grid +
    '<path d="' +
    line +
    ' L' +
    points.at(-1)[0] +
    ' ' +
    yOf(0) +
    ' H' +
    points[0][0] +
    'Z" fill="url(#area)"/><path d="' +
    line +
    '" stroke="var(--blue)" stroke-width="3" fill="none" stroke-linecap="round"/>' +
    points
      .map(
        ([x, y]) =>
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          (count > 15 ? '2.5' : '4') +
          '" stroke="var(--blue)" stroke-width="2.3" fill="var(--card)"/>',
      )
      .join('') +
    '<g id="marker"></g></svg><div id="tip"></div></div>';
  const plot = $('.plot', target),
    tip = $('#tip', plot);
  function show(i, hover = false) {
    marker = i;
    if (i < 0) {
      $('#marker').innerHTML = '';
      tip.hidden = true;
      return;
    }
    const [x, y] = points[i];
    $('#marker').innerHTML =
      '<path d="M' +
      x +
      ' ' +
      y +
      'V' +
      bottom +
      '" stroke="var(--blue)" stroke-dasharray="3 4" opacity=".55"/><circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="10" fill="var(--blue)" opacity=".14"/><circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="5.5" fill="var(--blue)" stroke="var(--card)" stroke-width="2.3"/>';
    tip.hidden = false;
    tip.textContent = (hover ? chartData[i].label + '  ·  ' : '') + money(chartData[i].sales);
    tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, x - tip.offsetWidth / 2)) + 'px';
    tip.style.top = y - 41 + 'px';
  }
  const pick = (e) =>
    Math.min(
      count - 1,
      Math.max(
        0,
        Math.round(((e.clientX - plot.getBoundingClientRect().left - left) / (right - left)) * (count - 1)),
      ),
    );
  plot.onpointermove = (e) => show(pick(e), true);
  plot.onpointerleave = (e) => {
    if (e.pointerType === 'mouse') show(-1);
  };
  const open = (i) => {
    const d = chartData[i].date;
    go('finance', { from: dateKey(d), to: daily ? dateKey(d) : dateKey(new Date(y, d.getMonth() + 1, 0)) });
  };
  plot.onclick = (e) => {
    if (e.pointerType === 'touch') show(pick(e), true);
    else open(pick(e));
  };
  plot.onkeydown = (e) => {
    if (e.key === 'Enter' && marker >= 0) open(marker);
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      show(Math.min(count - 1, Math.max(0, marker + (e.key === 'ArrowLeft' ? -1 : 1))), true);
    }
  };
  show(-1);
}
actions.period = (id) => {
  period = id;
  $('.graph').outerHTML = chartPanel();
  drawSales();
};
function donut() {
  const stock = indices.stock,
    total = stock.length,
    map = new Map();
  for (const x of stock) {
    const name = prod(x.productId)?.[group] || '未分类';
    map.set(name, (map.get(name) || 0) + 1);
  }
  bucket = [...map.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n, names: [name] }));
  if (bucket.length > 5) {
    const more = bucket.splice(4);
    bucket.push({ name: '其他', n: sum(more, (x) => x.n), names: more.map((x) => x.name) });
  }
  let offset = 0;
  const arcs = bucket
    .map(({ name, n }, i) => {
      const part = (n / total) * 100,
        gap = bucket.length > 1 ? Math.min(0.65, part * 0.25) : 0;
      const path =
        '<circle cx="100" cy="100" r="83.5" stroke-width="30" fill="none" pathLength="100" stroke="' +
        palette[i] +
        '" stroke-dasharray="' +
        (part - gap) +
        ' 100" stroke-dashoffset="' +
        (-offset - gap / 2) +
        '" transform="rotate(-90 100 100)" ' +
        attr('slice', i) +
        '><title>' +
        esc(name) +
        ' · ' +
        n +
        ' 台</title></circle>';
      offset += part;
      return path;
    })
    .join('');
  return (
    '<section class="card dist"><div class="card-head"><h2>库存分布</h2><div class="group-select"><select aria-label="库存分组" id="group">' +
    opts(
      [
        ['model', '按型号'],
        ['brand', '按品牌'],
        ['storage', '按容量'],
        ['color', '按颜色'],
      ],
      group,
    ) +
    '</select>' +
    icon('chevron-down', 15) +
    '</div></div>' +
    (total
      ? '<div class="ring-and-key"><div class="ring"><svg viewBox="0 0 200 200">' +
        arcs +
        '</svg><button ' +
        attr('go', 'stock') +
        '><strong>' +
        fmt(total) +
        '</strong><span>在库总量</span></button></div><div class="legend">' +
        bucket
          .map(
            ({ name, n }, i) =>
              '<button ' +
              attr('slice', i) +
              '><i style="background:' +
              palette[i] +
              '"></i><span>' +
              esc(name) +
              '</span><b>' +
              fmt(n) +
              '</b></button>',
          )
          .join('') +
        '</div></div>'
      : blank(
          '暂无库存',
          '完成入库后，可在这里查看库存分布',
          link('go', '新建入库', 'in'),
          'package-open',
        )) +
    '</section>'
  );
}
actions.slice = (id) =>
  go('stock', { field: group, groups: bucket[+id].names, groupLabel: bucket[+id].name });
function dashboard() {
  return (
    titleRow(
      btn('go', '新建入库', 'download', 'primary', 'in') + btn('go', '新建出库', 'upload', '', 'out'),
      todayText(),
    ) +
    metrics() +
    '<div class="plots">' +
    chartPanel() +
    donut() +
    '</div><section class="card recent"><div class="card-head"><h2>最近出入库</h2>' +
    link('go', '查看全部', 'records') +
    '</div>' +
    recordTable(filteredRecords({}).slice(0, 5), true) +
    '</section>'
  );
}
