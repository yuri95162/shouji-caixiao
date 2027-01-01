let filters = {},
  pageNo = 1;
const pageSize = 25;
function resetFilters(extra = {}) {
  filters = {
    q: '',
    from: '',
    to: '',
    kind: '',
    range: extra.from || extra.to ? 'custom' : '',
    ...extra,
  };
  pageNo = 1;
}
function filteredRecords(f, finance = false) {
  return db.records
    .filter((r) => {
      if (
        f.partnerId != null &&
        (r.contactId != null ? !eq(r.contactId, f.partnerId) : (r.supplier || r.customer) !== f.groupLabel)
      )
        return false;
      if ((finance && !isSale(r)) || (f.kind && r.type !== f.kind && r.subtype !== f.kind)) return false;
      if ((f.from || f.to) && (!when(r) || (f.from && when(r) < f.from) || (f.to && when(r) > f.to)))
        return false;
      return (
        !f.q ||
        matches(f.q, r.id, r.localId, r.supplier, r.customer, r.operator, r.remark, r.subtype) ||
        r.items.some((it) =>
          matches(f.q, it.sn, it.productInfo, prod(it.productId)?.sku, productName(prod(it.productId))),
        )
      );
    })
    .reverse()
    .sort((a, b) => (+timeOf(b) || 0) - (+timeOf(a) || 0));
}
function listData() {
  const f = filters,
    q = f.q;
  if (page === 'stock')
    return indices.stock
      .filter(
        (x) =>
          (f.productId == null || eq(x.productId, f.productId)) &&
          (!f.groups || f.groups.includes(prod(x.productId)?.[f.field] || '未分类')) &&
          matches(q, x.sn, stockName(x), x.inboundId, prod(x.productId)?.sku, record(x.inboundId)?.supplier),
      )
      .reverse();
  if (page === 'products') return db.products.filter((p) => matches(q, p.sku, productName(p)));
  if (page === 'contacts')
    return db.contacts
      .slice()
      .sort((a, b) => b.useCount - a.useCount)
      .filter(
        (c) => (!f.kind || c.type === f.kind) && matches(q, c.name, c.person, c.initial, c.phone, c.address),
      );
  return filteredRecords(f, page === 'finance');
}
const gridHead = (cls, cols) =>
  '<div class="grid-row labels ' +
  cls +
  '">' +
  cols.map((c) => '<span>' + c + '</span>').join('') +
  '<span></span></div>';
const gridRow = (cls, a, id, cells) =>
  '<button type="button" class="grid-row ' +
  cls +
  '" ' +
  attr(a, id) +
  '>' +
  cells.map((c) => '<span>' + c + '</span>').join('') +
  arrow +
  '</button>';
const kindTag = (r) =>
  badge(r.subtype, isIn(r) ? 'green' : 'orange', isIn(r) ? 'arrow-down-left' : 'arrow-up-right');
const amountTag = (v) => '<b class="' + (v < 0 ? 'down' : 'up') + '">' + money(v) + '</b>';
const namesFor = (r) => [...new Set(r.items.map((it) => it.productInfo || productName(prod(it.productId))))];
function shortModel(r) {
  const line = r.items[0];
  if (!line) return '历史汇总';
  const name = line.productInfo || productName(prod(line.productId)),
    p = prod(line.productId);
  const title = p && name === productName(p) ? p.model : name;
  const n = namesFor(r).length;
  return (
    '<span class="phone-cell" title="' +
    esc(name) +
    '">' +
    phone(p) +
    '<span>' +
    esc(title) +
    (n > 1 ? ' 等' + n + '款' : '') +
    '</span></span>'
  );
}
function phone(p) {
  const tone = /黑|灰/.test(p?.color)
    ? 'grey'
    : /原色|金/.test(p?.color)
      ? 'sand'
      : /粉|红/.test(p?.color)
        ? 'pink'
        : /白|银/.test(p?.color)
          ? 'silver'
          : 'azure';
  return '<i aria-hidden="true" class="phone ' + tone + '"><i></i></i>';
}
function recordTable(list, recent = false, finance = false) {
  if (!list.length)
    return blank(
      recent ? '还没有出入库记录' : '没有符合条件的单据',
      recent ? '完成第一笔入库后，单据会显示在这里。' : '',
      recent ? link('go', '新建入库', 'in') : link('reset', '清除筛选', null, false),
    );
  const cls = finance ? 'fin-row' : 'record-row';
  return (
    gridHead(
      cls,
      finance
        ? ['单据编号', '往来单位', '商品型号', '数量', '销售额', '销售成本', '毛利', '日期']
        : ['业务类型', '单据编号', '往来单位', '商品型号', '数量', '单据金额', '时间'],
    ) +
    list
      .map((r) => {
        const person = esc(r.customer || r.supplier || '—'),
          num =
            '<b class="num">' +
            esc(r.id) +
            '</b>' +
            (r.pending ? '<small class="local-tag">待同步</small>' : '');
        const qty = r.quantity + ' 台';
        const date =
          '<span class="muted">' +
          esc(
            recent && timeOf(r)
              ? (when(r) === dateKey() ? '今天 ' : when(r).slice(5) + ' ') + clock(timeOf(r))
              : stamp(r),
          ) +
          '</span>';
        return gridRow(
          cls,
          'detail',
          r.id,
          finance
            ? [
                num,
                person,
                shortModel(r),
                (isReturn(r) ? '−' : '') + qty,
                money(saleAmount(r)),
                money(saleAmount(r) - profit(r)),
                amountTag(profit(r)),
                esc(when(r) || '日期不详'),
              ]
            : [kindTag(r), num, person, shortModel(r), qty, '<b>' + money(amount(r)) + '</b>', date],
        );
      })
      .join('')
  );
}
const countOf = (p) => indices.counts.get(String(p.id)) || 0;
function listTable(list) {
  if (['records', 'finance'].includes(page)) return recordTable(list, false, page === 'finance');
  if (!list.length) {
    if (filters.q || filters.groupLabel || filters.kind)
      return blank(
        '未找到匹配结果',
        '请检查输入或更改筛选条件',
        link('reset', '清除筛选', null, false),
        'search',
      );
    return blank(
      '暂无' + { stock: '在库设备', contacts: '往来单位', products: '商品型号' }[page],
      '',
      page === 'stock'
        ? link('go', '新建入库', 'in')
        : link('newItem', page === 'contacts' ? '新增单位' : '新增型号'),
    );
  }
  if (page === 'stock')
    return (
      gridHead('stock-row', ['商品型号', '序列号', '入库单号', '供应商 / 单位', '成本价', '入库时间']) +
      list
        .map((x) =>
          gridRow('stock-row', 'stockDetail', x.id, [
            '<span class="phone-cell">' +
              phone(prod(x.productId)) +
              '<span>' +
              esc(stockName(x)) +
              '</span></span>',
            '<b class="num">' + esc(x.sn) + '</b>',
            esc(x.inboundId),
            esc(record(x.inboundId)?.supplier || '—'),
            money(cents(x.purchasePrice)),
            esc(stamp(record(x.inboundId))),
          ]),
        )
        .join('')
    );
  if (page === 'products')
    return (
      gridHead('product-row', ['型号', '型号条码', '品牌', '内存配置', '颜色', '在库数量']) +
      list
        .map((p) =>
          gridRow('product-row', 'modelDetail', p.id, [
            '<span class="phone-cell">' + phone(p) + esc(p.model) + '</span>',
            esc(p.sku),
            esc(p.brand),
            esc(p.storage),
            esc(p.color || '—'),
            countOf(p) + ' 台',
          ]),
        )
        .join('')
    );
  return (
    gridHead('contact-row', ['单位名称', '首字母', '类型', '联系人', '电话', '地址']) +
    list
      .map((c) =>
        gridRow('contact-row', 'contactDetail', c.id, [
          esc(c.name),
          esc(c.initial || '—'),
          badge(c.type, c.type === '客户' ? 'violet' : 'blue'),
          esc(c.person || '—'),
          esc(c.phone || '—'),
          esc(c.address || '—'),
        ]),
      )
      .join('')
  );
}
function totals(items) {
  return (
    '<div class="totals">' +
    items.map(([label, v]) => '<div><span>' + label + '</span><strong>' + v + '</strong></div>').join('') +
    '</div>'
  );
}
function filterBar() {
  const isTime = ['records', 'finance'].includes(page);
  const ph = {
    stock: '型号、序列号、条码或单位',
    records: '单号、序列号、型号或单位',
    contacts: '名称、首字母或电话',
    products: '条码、型号、品牌或颜色',
    finance: '单号、型号、序列号或单位',
  }[page];
  const kinds = {
    records: ['入库', '出库', ...types.in, ...types.out],
    contacts: ['供应商', '客户'],
    finance: ['销售出库', '退货入库'],
  }[page];
  return (
    '<div class="filterbar"><div class="searchbox">' +
    icon('search', 18) +
    '<input type="search" id="query" placeholder="' +
    ph +
    '" value="' +
    esc(filters.q) +
    '" aria-label="搜索' +
    meta[page][0] +
    '"></div>' +
    (kinds
      ? '<select id="kind" aria-label="业务类型">' +
        opts([['', '全部类型'], ...kinds], filters.kind) +
        '</select>'
      : '') +
    (isTime
      ? '<div class="range"><input aria-label="开始日期" type="date" id="from" value="' +
        esc(filters.from) +
        '"><span>至</span><input aria-label="结束日期" type="date" id="to" value="' +
        esc(filters.to) +
        '"></div>'
      : '') +
    (filters.groupLabel ? badge(filters.groupLabel) : '') +
    link('reset', '重置', null, false) +
    '</div>'
  );
}
function renderList() {
  const add = ['products', 'contacts'].includes(page);
  const buttons =
    (page === 'stock' ? btn('scanStock', '扫码查询', 'scan-line') : '') +
    (add ? btn('importFile', '导入', 'file-input') : '') +
    btn('exportFile', '导出 CSV', 'download') +
    (add ? btn('newItem', page === 'products' ? '新增型号' : '新增单位', 'plus', 'primary') : '');
  return (
    titleRow(buttons) +
    (page === 'finance'
      ? '<div class="range-row">' +
        segment(
          'range',
          [
            ['', '全部'],
            ['day', '今日'],
            ['month', '本月'],
            ['year', '本年'],
          ],
          filters.range ?? 'custom',
        ) +
        link('accounting', '统计口径', null, false) +
        '</div>'
      : '') +
    '<div id="totals"></div><section class="card list">' +
    filterBar() +
    '<div id="rows"></div></section>'
  );
}
function refreshRows() {
  const list = listData(),
    pages = Math.max(1, Math.ceil(list.length / pageSize));
  pageNo = Math.max(1, Math.min(pageNo, pages));
  if (page === 'finance') {
    const sales = sum(list, saleAmount),
      gross = sum(list, profit),
      qty = sum(list, (r) => r.quantity * (isIn(r) ? -1 : 1));
    $('#totals').innerHTML = totals([
      ['净销售额', money(sales)],
      ['销售成本', money(sales - gross)],
      ['销售毛利', amountTag(gross)],
      ['净销售数量', fmt(qty) + ' 台'],
    ]);
  } else if (page === 'stock') {
    $('#totals').innerHTML = totals([
      ['在库数量', fmt(list.length) + ' 台'],
      ['在库型号', fmt(new Set(list.map((x) => String(x.productId))).size) + ' 款'],
      ['库存成本', money(sum(list, (x) => cents(x.purchasePrice)))],
    ]);
  }
  $('#rows').innerHTML =
    listTable(list.slice((pageNo - 1) * pageSize, pageNo * pageSize)) +
    '<div class="pager"><span>共 ' +
    fmt(list.length) +
    ' 条</span>' +
    (pages > 1
      ? ib('page', 'chevron-left', '上一页', -1) +
        '<span>' +
        pageNo +
        ' / ' +
        pages +
        '</span>' +
        ib('page', 'chevron-right', '下一页', 1)
      : '') +
    '</div>';
}
actions.accounting = () =>
  modal(
    '统计口径',
    '<p>销售额为销售出库金额减去已关联原销售单的退款，毛利为销售额减去对应销售成本。退货按退货当天冲减原成本和数量。</p><p>调拨、采购退货和未关联销售单的历史退货只计入出入库流水。毛利未扣除税费、运费和其他费用。</p><p>日期按当前设备的本地时间划分。无可识别日期的历史单据仅纳入不限日期的查询。</p>',
  );
actions.range = (k) => {
  const today = dateKey();
  const from =
    k === 'day'
      ? today
      : k === 'month'
        ? today.slice(0, 7) + '-01'
        : k === 'year'
          ? today.slice(0, 4) + '-01-01'
          : '';
  Object.assign(filters, { range: k, from, to: k ? today : '' });
  pageNo = 1;
  render();
};
actions.page = (n) => {
  pageNo += Number(n);
  refreshRows();
  $('.list').scrollIntoView({ block: 'start' });
};
actions.reset = () => {
  resetFilters({ range: '' });
  render();
};
const kv = (rows) =>
  '<dl>' + rows.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join('') + '</dl>';
function lineDetail(r, it) {
  const price = cents(r.snPrices[it.sn]),
    cost = cents(it.purchasePrice);
  return (
    '<div class="detail-line"><div><b>' +
    esc(it.productInfo || productName(prod(it.productId))) +
    '</b><small>' +
    esc(it.sn) +
    '</small></div><b>' +
    money(price) +
    '</b></div>' +
    (isSale(r)
      ? '<div class="minor">成本 ' +
        money(cost) +
        '　毛利 ' +
        money((price - cost) * (isIn(r) ? -1 : 1)) +
        (it.originalId ? '　' + link('detail', esc(it.originalId), it.originalId, false) : '') +
        '</div>'
      : '')
  );
}
actions.detail = (id) => {
  const r = record(id);
  if (!r) return;
  modal(
    '单据详情',
    '<div class="between">' +
      kindTag(r) +
      '<strong>' +
      esc(r.id) +
      '</strong></div>' +
      kv([
        ['开单时间', esc(stamp(r))],
        ...(r.pending
          ? [['状态', '本机已保存 · 待同步']]
          : r.localId
            ? [
                ['本机流水', esc(r.localId)],
                ['云端确认', esc(new Date(r.confirmedAt).toLocaleString('zh-CN'))],
              ]
            : []),
        ['往来单位', esc(r.supplier || r.customer || '—')],
        ['经办人', esc(r.operator || '—')],
        ['备注', esc(r.remark || '—')],
      ]) +
      '<h3>商品明细 · ' +
      r.quantity +
      ' 台</h3>' +
      (r.items.map((it) => lineDetail(r, it)).join('') || '<p>历史汇总无序列号明细</p>') +
      '<div class="sumline"><span>' +
      (isReturn(r) ? '退款金额' : '单据金额') +
      '</span><strong>' +
      money(amount(r)) +
      '</strong></div>' +
      (isSale(r) ? '<div class="between">毛利' + amountTag(profit(r)) + '</div>' : ''),
    btn('copyId', '复制单号', 'copy', '', id) + btn('close', '完成', '', 'primary'),
    'wide',
  );
};
actions.copyId = async (id) => {
  try {
    await navigator.clipboard.writeText(id);
    notify('单号已复制');
  } catch {
    notify('请手动复制单号', true);
  }
};
actions.stockDetail = (id) => {
  const x = byId(db.inventory, id);
  if (!x) return;
  const r = record(x.inboundId);
  modal(
    '在库设备',
    '<h3>' +
      esc(stockName(x)) +
      '</h3>' +
      kv([
        ['序列号', esc(x.sn)],
        ['入库单号', link('detail', esc(x.inboundId), x.inboundId, false)],
        ['入库时间', esc(stamp(r))],
        ['往来单位', esc(r.supplier || '—')],
        ['采购成本', money(cents(x.purchasePrice))],
      ]),
    (r.pending
      ? '<small>同步后可核对原单</small>'
      : isReturn(r)
        ? '<small>关联退货凭证受保护</small>'
        : ib('deleteStock', 'trash-2', '删除设备', id, 'red')) +
      (!r.pending && !isReturn(r) ? btn('editStock', '编辑', 'pencil', '', id) : '') +
      btn('outOne', '加入出库单', 'upload', 'primary', id),
  );
};
const usesStock = (x) => Object.values(drafts).some((d) => d.lines.some((l) => l.sn === x.sn));
actions.editStock = (id) => {
  const x = byId(db.inventory, id);
  check(!usesStock(x), '此设备已加入开单列表，请先移除');
  const d = modal(
    '编辑在库设备',
    field('序列号', 'fixSn', x.sn, '', 'maxlength="50"') +
      field('入库成本（元）', 'fixCost', x.purchasePrice, '', 'inputmode="decimal"') +
      '<p class="hint">修改会同步更新入库单 ' +
      esc(x.inboundId) +
      ' 的明细和合计。</p>',
    cancel() + btn('confirm', '保存修改', '', 'primary'),
  );
  d._confirm = () =>
    saveCloud(
      { kind: 'stock', edit: { id, sn: upper(value('fixSn')), cost: value('fixCost') } },
      () => '库存和入库单已更新',
    );
};
actions.deleteStock = (id) => {
  const x = byId(db.inventory, id);
  check(!usesStock(x), '此设备已加入开单列表，请先移除');
  ask(
    '删除在库设备',
    '<p>将移除 ' +
      esc(x.sn) +
      ' 并重算入库单 ' +
      esc(x.inboundId) +
      '。若单据内仅有这一台设备，该单据也会被删除。</p><p>仅用于更正录入错误。正常发货请使用出库。</p>',
    '确认删除',
    () => saveCloud({ kind: 'stock', edit: { id, remove: true } }, () => '设备已移除'),
    true,
  );
};
actions.outOne = (id) => {
  const x = byId(db.inventory, id);
  check(x?.status === '在库', '设备不在库');
  addSN('out', x.sn);
  go('out');
};
actions.contactDetail = (id) => {
  const c = byId(db.contacts, id);
  modal(
    '单位详情',
    '<h3>' +
      esc(c.name) +
      '</h3>' +
      kv([
        ['单位类型', esc(c.type)],
        ['首字母', esc(c.initial || '—')],
        ['联系人', esc(c.person || '—')],
        ['电话', esc(c.phone || '—')],
        ['地址', esc(c.address || '—')],
        ['使用次数', fmt(c.useCount)],
      ]),
    ib('delContact', 'trash-2', '删除单位', id, 'red') +
      btn('editContact', '编辑', 'pencil', '', id) +
      btn('partnerOrders', '往来单据', 'clipboard-list', 'primary', id),
  );
};
actions.partnerOrders = (id) => go('records', { partnerId: id, groupLabel: byId(db.contacts, id).name });
actions.modelDetail = (id) => {
  const p = prod(id);
  modal(
    '型号详情',
    '<h3>' +
      esc(productName(p)) +
      '</h3>' +
      kv([
        ['型号条码', esc(p.sku)],
        ['品牌', esc(p.brand)],
        ['内存配置', esc(p.storage)],
        ['颜色', esc(p.color || '—')],
        ['在库数量', countOf(p) + ' 台'],
      ]),
    ib('delModel', 'trash-2', '删除型号', id, 'red') +
      btn('editModel', '编辑', 'pencil', '', id) +
      btn('modelStock', '查看库存', 'package', 'primary', id),
  );
};
actions.modelStock = (id) => go('stock', { productId: id, groupLabel: prod(id).sku });
function entityForm(model, id, side, initial = '') {
  const table = model ? 'products' : 'contacts',
    old = byId(db[table], id) || {};
  const customer =
    (side === 'out' && drafts.out.subtype !== '退货出库') ||
    (side === 'in' && drafts.in.subtype === '退货入库');
  const body = model
    ? field('型号条码 *', 'eSku', old.sku || initial, '例如 MTP03CH/A', 'maxlength="50"') +
      '<div class="split">' +
      field('品牌 *', 'eBrand', old.brand, 'Apple') +
      field('型号 *', 'eModel', old.model, 'iPhone 16 Pro') +
      field('内存配置 *', 'eStorage', old.storage, '256GB') +
      field('颜色', 'eColor', old.color, '原色钛金属') +
      '</div>'
    : field('单位名称 *', 'eName', old.name || initial, '请输入单位名称') +
      '<div class="split">' +
      field('首字母 *', 'eInitial', old.initial, '手动填写，如 WB') +
      select('单位类型', 'eType', ['供应商', '客户'], old.type || (customer ? '客户' : '供应商')) +
      field('联系人', 'ePerson', old.person) +
      field('联系电话', 'ePhone', old.phone, '', 'type="tel"') +
      '</div>' +
      field('详细地址', 'eAddress', old.address);
  const modalEl = modal(
    (id ? '编辑' : '新增') + (model ? '型号' : '往来单位'),
    body,
    cancel() + btn('confirm', '保存', '', 'primary'),
    'wide',
    model ? '#eSku' : '#eName',
  );
  modalEl._confirm = () => {
    const obj = model
      ? {
          sku: upper(value('eSku')),
          brand: value('eBrand'),
          model: value('eModel'),
          storage: value('eStorage'),
          color: value('eColor'),
        }
      : {
          name: value('eName'),
          initial: upper(value('eInitial')),
          type: value('eType'),
          phone: value('ePhone'),
          person: value('ePerson'),
          address: value('eAddress'),
          useCount: old.useCount || 0,
        };
    const key = model ? 'sku' : 'name';
    obj.id = old.id ?? uid();
    if (model) {
      check(validSKU(obj.sku), '条码需以字母或数字开头，支持 _ . / + -，最多 50 位');
      check(obj.brand && obj.model && obj.storage, '请填写品牌、型号和内存配置');
      if (id)
        check(
          !Object.values(drafts).some((d) => d.lines.some((l) => eq(l.productId, id))),
          '请先从开单列表移除此型号',
        );
    } else check(obj.name && obj.initial, '请填写单位名称和首字母');
    check(
      !db[table].some((x) => !eq(x.id, obj.id) && upper(x[key]) === upper(obj[key])),
      model ? '该条码已存在' : '该单位已存在',
    );
    commit(
      table,
      (d) => {
        const row = byId(d[table], obj.id);
        if (row) Object.assign(row, obj);
        else d[table].push(obj);
      },
      '已保存',
      () => {
        if (side) {
          if (model) setProduct(obj);
          else drafts[side].contactId = obj.id;
        }
      },
    );
  };
}
actions.newItem = () => entityForm(page === 'products');
actions.editModel = (id) => entityForm(true, id);
actions.editContact = (id) => entityForm(false, id);
actions.delContact = (id) => {
  const c = byId(db.contacts, id);
  check(!Object.values(drafts).some((d) => eq(d.contactId, id)), '请先取消开单中的单位选择');
  ask(
    '删除往来单位',
    '删除「' + esc(c.name) + '」后，已开单据仍保留原单位名称。',
    '删除',
    () =>
      commit(
        'contacts',
        (d) => {
          d.contacts = d.contacts.filter((x) => !eq(x.id, id));
        },
        '单位已删除',
      ),
    true,
  );
};
actions.delModel = (id) => {
  check(!db.inventory.some((x) => eq(x.productId, id)), '该型号有关联的库存或历史记录，无法删除');
  check(
    !Object.values(drafts).some((d) => eq(d.productId, id) || d.lines.some((l) => eq(l.productId, id))),
    '该型号正在开单，无法删除',
  );
  ask(
    '删除型号',
    '确认删除「' + esc(productName(prod(id))) + '」？',
    '删除',
    () =>
      commit(
        'products',
        (d) => {
          d.products = d.products.filter((x) => !eq(x.id, id));
        },
        '型号已删除',
      ),
    true,
  );
};
