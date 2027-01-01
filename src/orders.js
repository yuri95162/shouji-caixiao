const newDraft = (s) => ({
  subtype: types[s][0],
  contactId: null,
  remark: '',
  productId: null,
  repeat: false,
  sku: '',
  sn: '',
  lines: [],
});
const drafts = { in: newDraft('in'), out: newDraft('out') };
const hasDraft = () =>
  Object.values(drafts).some((d) => d.lines.length || d.remark || d.sn || d.sku || d.contactId != null);
const needsModel = (side) => side === 'in' && drafts.in.subtype !== '退货入库';
function setProduct(p) {
  Object.assign(drafts.in, { productId: p.id, sku: p.sku });
}
function matchProduct(code) {
  const p = db.products.find((p) => p.sku === upper(code));
  check(p, '未找到该型号条码，请选择或新增型号');
  setProduct(p);
  return productName(p);
}
function addSN(side, code) {
  const d = drafts[side],
    sn = upper(code);
  check(validSN(sn), '序列号需为 1 至 50 位字母、数字、短横线或下划线');
  check(d.lines.length < 1000, '每张单据最多 1000 台，请先提交本单');
  check(!d.lines.some((x) => x.sn === sn), '该序列号已添加，请勿重复录入');
  check(!pendingSN(sn), '该设备已有待同步单，请先核对');
  const existing = indices.history.get(sn),
    x = indices.available.get(sn);
  let line = { sn, price: '' };
  if (side === 'in') {
    check(!x, '序列号 ' + sn + ' 已在库');
    if (needsModel(side)) {
      if (existing) {
        const from = record(existing.outboundId)?.subtype;
        throw Error(
          from && from !== '销售出库'
            ? '该序列号已有' + from + '记录，请核对原单，不能重复采购'
            : '该序列号已有出库记录，客户退回请用退货入库',
        );
      }
      check(prod(d.productId), '请先选择型号');
      line.productId = d.productId;
      line.name = productName(prod(d.productId));
      if (!d.repeat) {
        d.productId = null;
        d.sku = '';
      }
    } else {
      const sale = existing && record(existing.outboundId);
      check(sale?.subtype === '销售出库', '未找到该序列号对应的销售出库单');
      Object.assign(line, {
        productId: existing.productId,
        price: String(existing.salePrice),
        originalId: sale.id,
        originalPrice: existing.salePrice,
        purchasePrice: existing.purchasePrice,
        name: stockName(existing),
      });
      const c = db.contacts.find((x) =>
        sale.contactId != null ? eq(x.id, sale.contactId) : x.name === sale.customer,
      );
      check(c, '原销售单位已移除，请先由管理员恢复单位资料');
      if (c) {
        check(!d.contactId || eq(c.id, d.contactId), '原销售单位与当前选择不符，请分单退货');
        d.contactId = c.id;
      }
    }
  } else {
    check(x, '序列号 ' + sn + ' 不在库或已出库');
    Object.assign(line, {
      stockId: x.id,
      productId: x.productId,
      purchasePrice: x.purchasePrice,
      name: stockName(x),
    });
  }
  d.lines.push(line);
  d.sn = '';
  return line;
}
function picker(contact, side, initial = '') {
  const d = modal(
    contact ? '选择往来单位' : side === 'in' ? '选择型号' : '选择在库设备',
    '<div class="searchbox">' +
      icon('search', 18) +
      '<input id="pickQuery" autocomplete="off" value="' +
      esc(initial) +
      '" placeholder="' +
      (contact ? '单位名称、首字母或电话' : '型号、条码或序列号') +
      '"></div><div id="pickOptions"></div>',
    user.admin && (contact || side === 'in')
      ? btn(
          'addFromPicker',
          contact ? '新增往来单位' : '新增型号',
          'plus',
          'primary',
          contact ? 'contacts' : 'products',
        )
      : '',
    'search-modal',
    '#pickQuery',
  );
  const refresh = () => {
    const q = value('pickQuery'),
      draft = drafts[side];
    const isCustomer = side === 'out' ? draft.subtype !== '退货出库' : draft.subtype === '退货入库';
    const order = (c) => (c.type === (isCustomer ? '客户' : '供应商') ? 1e6 : 0) + c.useCount;
    let list;
    if (contact)
      list = db.contacts
        .filter((c) => matches(q, c.name, c.person, c.phone, c.initial))
        .sort((a, b) => order(b) - order(a))
        .slice(0, 50)
        .map((c) =>
          choice(
            'usePartner',
            c.id,
            'users-round',
            c.name,
            [c.type, c.initial, c.phone].filter(Boolean).join(' · '),
            eq(draft.contactId, c.id),
          ),
        );
    else if (side === 'in')
      list = db.products
        .filter((p) => matches(q, p.sku, productName(p)))
        .slice(0, 50)
        .map((p) => choice('useModel', p.id, 'smartphone', productName(p), p.sku, eq(draft.productId, p.id)));
    else
      list = indices.stock
        .filter(
          (x) =>
            matches(q, x.sn, stockName(x), prod(x.productId)?.sku) && !draft.lines.some((l) => l.sn === x.sn),
        )
        .slice(0, 50)
        .map((x) =>
          choice(
            'useStock',
            x.id,
            'smartphone',
            stockName(x),
            user.admin ? x.sn + ' · 成本 ' + money(cents(x.purchasePrice)) : x.sn,
          ),
        );
    $('#pickOptions').innerHTML =
      (list.join('') ||
        (contact && !db.contacts.length
          ? blank('尚无往来单位', '请先由管理员维护单位')
          : blank('没有匹配结果'))) +
      (list.length === 50 ? '<p>当前显示前 50 项，请输入关键词缩小范围。</p>' : '');
  };
  $('#pickQuery').oninput = refresh;
  $('#pickQuery').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) $('#pickOptions button')?.click();
  };
  refresh();
}
actions.choosePartner = () => picker(true, page);
actions.chooseModel = () => picker(false, 'in', drafts.in.productId ? '' : value('skuInput'));
actions.chooseStock = () => picker(false, 'out');
actions.addFromPicker = (kind) => entityForm(kind === 'products', null, page, value('pickQuery'));
actions.usePartner = (id) => {
  const d = drafts[page];
  if (d.subtype === '退货入库')
    check(
      d.lines.every((l) => {
        const sale = record(l.originalId);
        return sale.contactId != null ? eq(sale.contactId, id) : byId(db.contacts, id).name === sale.customer;
      }),
      '请选择原销售单对应的客户',
    );
  d.contactId = id;
  closeAll();
  render();
};
actions.useModel = (id) => {
  setProduct(prod(id));
  closeAll();
  render();
  $('#snInput')?.focus();
};
actions.useStock = (id) => {
  addSN('out', byId(db.inventory, id).sn);
  closeAll();
  paintAdded();
};
const orderPrice = (d) =>
  d.subtype === '退货入库'
    ? '退款'
    : d.subtype === '销售出库'
      ? '售价'
      : d.subtype.endsWith('入库')
        ? '成本'
        : '单价';
function orderSummary(d) {
  const count = d.lines.length,
    total = sum(d.lines, (x) => priceValue(x.price) ?? 0),
    missing = d.lines.filter((x) => priceValue(x.price) === null).length;
  const cost = sum(d.lines, (x) => cents(x.purchasePrice)),
    sales = ['销售出库', '退货入库'].includes(d.subtype);
  const gross = (total - cost) * (d.subtype === '销售出库' ? 1 : -1);
  return (
    '<div class="between"><span>商品数量</span><b>' +
    count +
    ' 台</b></div>' +
    (sales && user.admin
      ? '<div class="between"><span>商品成本</span><b>' +
        money(cost) +
        '</b></div><div class="between"><span>预计毛利</span>' +
        (missing ? '—' : amountTag(gross)) +
        '</div>'
      : '') +
    '<div class="sumline"><span>' +
    (d.subtype === '退货入库' ? '退款合计' : '合计金额') +
    '</span><strong>' +
    money(total) +
    '</strong></div>' +
    (missing ? '<small class="warn">还有 ' + missing + ' 台未填写有效单价</small>' : '')
  );
}
const orderRow = (d, l, i) =>
  '<div class="order-line"><span class="muted">' +
  (i + 1) +
  '</span><div class="grow"><b>' +
  esc(l.name) +
  '</b><small>' +
  esc(l.sn) +
  (l.originalId ? '　原单 ' + esc(l.originalId) : '') +
  (l.purchasePrice != null ? '　成本 ' + money(cents(l.purchasePrice)) : '') +
  '</small></div><div class="price"><span>¥</span><input inputmode="decimal" autocomplete="off" data-price="' +
  i +
  '" placeholder="' +
  orderPrice(d) +
  '" aria-label="' +
  esc(l.sn) +
  ' ' +
  orderPrice(d) +
  '" value="' +
  esc(l.price) +
  '"></div>' +
  ib('removeLine', 'x', '移除 ' + l.sn, i) +
  '</div>';
function paintAdded() {
  const d = drafts[page],
    i = d.lines.length - 1;
  if (i < 2 || !$('#lineCount') || Number($('#lineCount').dataset.count) !== i) return render();
  $('#lineCount').textContent = i + 1 + ' 台';
  $('#lineCount').dataset.count = i + 1;
  $('#lineList').insertAdjacentHTML('beforeend', orderRow(d, d.lines[i], i));
  $('#snInput').value = '';
  if ($('#skuInput') && !d.productId) {
    $('#skuInput').value = '';
    $('#skuInput').closest('.field').querySelector('small')?.remove();
  }
  $('#orderSummary').innerHTML = orderSummary(d);
}
function renderOrder() {
  const side = page,
    d = drafts[side],
    inbound = side === 'in',
    p = prod(d.productId),
    partner = byId(db.contacts, d.contactId);
  const useSKU = needsModel(side),
    ret = d.subtype === '退货入库';
  return (
    titleRow(
      btn('openScan', '相机扫码', 'scan-line', 'primary'),
      mode === 'demo' ? badge('演示账本', 'grey') : '',
    ) +
    '<div class="order"><div class="order-left"><section class="card padded"><div class="between"><h2>录入设备</h2><select aria-label="业务类型" id="subtype">' +
    opts(user.admin ? types[side] : types[side].slice(0, 1), d.subtype) +
    '</select></div>' +
    (useSKU
      ? '<div class="field"><div class="between"><span>型号条码</span><label class="check"><input type="checkbox" id="repeat" ' +
        (d.repeat ? 'checked' : '') +
        '>连续录入同型号</label></div><div class="inline"><input id="skuInput" placeholder="扫描或输入条码，回车确认" autocapitalize="characters" autocomplete="off" value="' +
        esc(d.sku) +
        '">' +
        btn('chooseModel', '选型号', 'list-filter') +
        '</div>' +
        (p ? '<small class="up">' + esc(productName(p)) + '</small>' : '') +
        '</div>'
      : '') +
    '<div class="field"><div class="between"><span>设备序列号</span>' +
    (!inbound ? link('chooseStock', '从库存选择') : ret ? '<small>关联原销售单</small>' : '') +
    '</div><div class="inline"><input id="snInput" placeholder="扫描或输入序列号" autocapitalize="characters" autocomplete="off" value="' +
    esc(d.sn) +
    '">' +
    btn('addLine', '添加', 'plus', 'soft') +
    '</div></div></section>' +
    '<section class="card padded"><div class="between"><h2>商品清单 <small id="lineCount" data-count="' +
    d.lines.length +
    '">' +
    d.lines.length +
    ' 台</small></h2>' +
    (d.lines.length > 1 ? link('batchPrice', '批量定价', null, false) : '') +
    '</div>' +
    (d.lines.length
      ? '<div id="lineList">' +
        d.lines.map((l, i) => orderRow(d, l, i)).join('') +
        '</div>' +
        '<div class="between">' +
        link('exportDraft', '导出草稿') +
        link('clearOrder', '清空本单', null, false) +
        '</div>'
      : blank(
          '等待添加设备',
          ret
            ? '输入已售序列号，可修改实际退款金额。'
            : inbound
              ? '选择型号后录入每台设备的序列号。'
              : '可直接从库存选择设备。',
          '',
          'scan-barcode',
        )) +
    '</section></div><section class="card padded bill"><h2>单据信息</h2><div class="field"><span>往来单位 *</span><button class="select-field" ' +
    attr('choosePartner') +
    '>' +
    (partner ? esc(partner.name) : '<span class="muted">选择往来单位</span>') +
    icon('chevron-down', 16) +
    '</button></div>' +
    field('备注', 'remark', d.remark, '选填', 'maxlength="500"') +
    '<div id="orderSummary">' +
    orderSummary(d) +
    '</div>' +
    btn(
      'review',
      inbound ? '确认入库' : '确认出库',
      'check',
      'primary full separated',
      null,
      d.lines.length ? '' : 'disabled',
    ) +
    '</section></div>'
  );
}
actions.clearOrder = () =>
  ask(
    '清空本单',
    '将清除本单所有未提交的内容。',
    '清空',
    () => {
      drafts[page] = newDraft(page);
      closeAll();
      render();
    },
    true,
  );
actions.removeLine = (i) => {
  drafts[page].lines.splice(+i, 1);
  render();
};
actions.batchPrice = () => {
  ask(
    '批量定价',
    field('统一' + orderPrice(drafts[page]) + '（元）', 'batchPrice', '', '输入单价', 'inputmode="decimal"') +
      '<label class="check"><input id="emptyOnly" type="checkbox" checked>仅填入空白单价</label>',
    '应用',
    () => {
      const n = priceValue(value('batchPrice'));
      check(n !== null, '请输入正数，最多两位小数');
      for (const x of drafts[page].lines) if (!$('#emptyOnly').checked || !x.price) x.price = String(yuan(n));
      closeAll();
      render();
      const invalid = drafts[page].lines.filter((x) => priceValue(x.price) === null).length;
      if (invalid) notify('仍有 ' + invalid + ' 行单价无效，请核对', true);
    },
  );
  $('#batchPrice').focus();
};
function skuDone() {
  try {
    const code = upper(value('skuInput'));
    check(
      !drafts.in.lines.some((x) => x.sn === code) || db.products.some((x) => x.sku === code),
      '该序列号已添加，请勿重复录入',
    );
    matchProduct(code);
  } catch (e) {
    $('#skuInput').select();
    throw e;
  }
  paintModel();
  $('#snInput').focus();
}
function paintModel() {
  $('#skuInput').value = drafts.in.sku;
  const box = $('#skuInput').closest('.field');
  box.querySelector('small')?.remove();
  box.insertAdjacentHTML(
    'beforeend',
    '<small class="up">' + esc(productName(prod(drafts.in.productId))) + '</small>',
  );
}
actions.addLine = () => {
  if (needsModel(page) && !prod(drafts[page].productId) && value('skuInput')) skuDone();
  let line;
  try {
    line = addSN(page, value('snInput'));
  } catch (e) {
    $('#snInput').select();
    throw e;
  }
  paintAdded();
  $(needsModel(page) && !drafts.in.repeat ? '#skuInput' : '#snInput')?.focus();
  notify('已添加 ' + line.sn);
};
actions.review = () => {
  const side = page,
    d = drafts[side],
    contact = byId(db.contacts, d.contactId);
  check(d.lines.length, '请先添加设备');
  check(d.lines.length <= 1000, '单笔最多 1000 台设备，请分单录入');
  check(!str(d.sn), '还有未添加的序列号，请先处理');
  const bad = d.lines.findIndex((x) => priceValue(x.price) === null);
  if (bad >= 0) {
    $$('[data-price]')[bad].focus();
    throw Error('请填写有效单价，需大于零，最多两位小数');
  }
  if (!contact) return actions.choosePartner();
  check(!d.lines.some((l) => pendingSN(l.sn)), '该设备已有待同步单，请先核对');
  const localOnly = !personal && (offlineMode || !navigator.onLine);
  const warning =
    user.admin &&
    d.subtype === '销售出库' &&
    d.lines.some((x) => priceValue(x.price) < cents(x.purchasePrice));
  ask(
    '核对' + d.subtype,
    kv([
      ['账本', mode === 'demo' ? '演示账本（独立保存）' : '正式账本'],
      ['往来单位', esc(contact.name)],
      ['备注', esc(d.remark || '—')],
    ]) +
      orderSummary(d) +
      (personal && offlineMode
        ? '<p class="warn">已断网，本机库存与财务会立即更新。联网后自动同步，请核对正式单号再交货。</p>'
        : '') +
      (hasLocal && !vault
        ? '<p class="warn">离线副本未解锁，暂时无法比对本机待同步单据。请先核对，避免重复开单。</p>'
        : '') +
      (localOnly ? '<p class="warn">离线单不会锁定服务器库存。请联网核对后再交货。</p>' : '') +
      (warning ? '<p class="down">有设备售价低于进货成本，请核对。</p>' : ''),
    localOnly ? '暂存本机（未入账）' : '提交' + (side === 'in' ? '入库' : '出库'),
    () => {
      return saveCloud(
        { kind: 'order', order: { ...d, side } },
        (result) => {
          drafts[side] = newDraft(side);
          page = user.admin ? 'records' : side;
          resetFilters();
          window.scrollTo(0, 0);
          return result.receipt + ' 已保存';
        },
        localOnly,
      );
    },
  );
};
