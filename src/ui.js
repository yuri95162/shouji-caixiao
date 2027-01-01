const meta = {
  home: ['数据概览', 'layout-grid'],
  in: ['入库管理', 'download'],
  out: ['出库管理', 'upload'],
  stock: ['库存查询', 'package'],
  records: ['出入库记录', 'clipboard-list'],
  products: ['型号管理', 'smartphone'],
  contacts: ['往来单位', 'users-round'],
  finance: ['财务报表', 'chart-no-axes-combined'],
  backup: ['备份与恢复', 'cloud-upload'],
  settings: ['系统设置', 'settings-2'],
};
const actions = {};
const icon = (name, size = 19, cls = '') =>
  '<svg class="ico ' +
  cls +
  '" width="' +
  size +
  '" height="' +
  size +
  '" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">' +
  (icons[name] || '') +
  '</svg>';
const logo =
  '<svg class="logo" width="38" height="40" viewBox="0 0 40 42" fill="none" aria-hidden="true"><defs><linearGradient id="l1" x2=".85" y2="1"><stop stop-color="#56b7ff"/><stop offset="1" stop-color="#2268ff"/></linearGradient><linearGradient id="l2" x2="1" y2="1"><stop stop-color="#347bff"/><stop offset="1" stop-color="#1443e7"/></linearGradient></defs><path fill="url(#l1)" d="M17.8 2.4Q20 1.2 22.2 2.4L36 10.1 20 19 4 10.1Z"/><path fill="url(#l2)" d="M2 12.7 18.5 22v18L4 31.8Q2 30.7 2 28.7Z"/><path fill="url(#l1)" d="M38 12.7 21.5 22v7L32 23.2v3.5l-10.5 6V40L36 31.8q2-1.1 2-3.1Z"/></svg>';
const attr = (a, id) => ' data-act="' + a + '"' + (id != null ? ' data-id="' + esc(id) + '"' : '');
const btn = (a, label, ic = '', cls = '', id, extra = '') =>
  '<button type="button" class="btn ' +
  cls +
  '"' +
  attr(a, id) +
  ' ' +
  extra +
  '>' +
  (ic ? icon(ic, 18) : '') +
  label +
  '</button>';
const ib = (a, name, title, id, cls = '') =>
  '<button type="button" class="ib ' +
  cls +
  '" ' +
  attr(a, id) +
  ' title="' +
  esc(title) +
  '" aria-label="' +
  esc(title) +
  '">' +
  icon(name, 20) +
  '</button>';
const link = (a, label, id, arrow = true) =>
  '<button type="button" class="link" ' +
  attr(a, id) +
  '>' +
  label +
  (arrow ? icon('chevron-right', 15) : '') +
  '</button>';
const opts = (list, v) =>
  list
    .map((x) => {
      const [key, label] = Array.isArray(x) ? x : [x, x];
      return (
        '<option value="' + esc(key) + '" ' + (eq(key, v) ? 'selected' : '') + '>' + esc(label) + '</option>'
      );
    })
    .join('');
const fieldLimits = {
  eBrand: 80,
  eModel: 80,
  eColor: 80,
  eStorage: 80,
  eName: 120,
  eInitial: 120,
  ePerson: 60,
  ePhone: 40,
  eAddress: 300,
};
const field = (label, id, val = '', placeholder = '', attrs = '') =>
  '<label class="field"><span>' +
  label +
  '</span><input id="' +
  id +
  '" value="' +
  esc(val) +
  '" placeholder="' +
  esc(placeholder) +
  '" autocomplete="off" ' +
  attrs +
  (fieldLimits[id] ? ' maxlength="' + fieldLimits[id] + '"' : '') +
  '></label>';
const select = (label, id, choices, v) =>
  '<label class="field"><span>' +
  label +
  '</span><select id="' +
  id +
  '">' +
  opts(choices, v) +
  '</select></label>';
const value = (id) => str($('#' + id)?.value);
const blank = (title, desc = '', cta = '', glyph = 'inbox') =>
  '<div class="blank"><div class="empty-icon">' +
  icon(glyph, 26) +
  '</div><b>' +
  title +
  '</b>' +
  (desc ? '<p>' + desc + '</p>' : '') +
  cta +
  '</div>';
const badge = (text, tone = 'blue', glyph = '') =>
  '<span class="badge ' + tone + '">' + (glyph ? icon(glyph, 14) : '') + esc(text) + '</span>';
const arrow = icon('chevron-right', 16, 'muted');
const dayLabel = () => {
  const d = new Date();
  return (
    d.getFullYear() +
    '年' +
    (d.getMonth() + 1) +
    '月' +
    d.getDate() +
    '日　星期' +
    '日一二三四五六'[d.getDay()]
  );
};
let page = 'home',
  toastTimer;
function notify(msg, error = false) {
  const el = $('#status');
  (topDialog() || document.body).append(el);
  el.className = error ? 'bad show' : 'show';
  el.innerHTML = icon(error ? 'circle-alert' : 'circle-check', 19) + '<span>' + esc(msg) + '</span>';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), error ? 4600 : 2900);
}
const topDialog = () => $$('dialog').at(-1);
function closeTop() {
  const d = topDialog();
  if (!d) return;
  if (d.contains($('#status'))) {
    document.body.append($('#status'));
    $('#status').className = '';
  }
  d._cleanup?.();
  d.close();
  d.remove();
  if (personal && refreshNeeded) setTimeout(safeRepaint, 50);
  if (!topDialog()) document.body.classList.remove('modal-open');
}
function closeAll() {
  while (topDialog()) closeTop();
}
function modal(title, body, footer = '', cls = '', autofocus = '') {
  const d = document.createElement('dialog');
  d.setAttribute('aria-label', title);
  if (personal) d._stamp = stateStamp;
  d.className = cls;
  d.innerHTML =
    '<div class="dialog-head"><h2>' +
    esc(title) +
    '</h2>' +
    ib('close', 'x', '关闭') +
    '</div><div class="dialog-body">' +
    body +
    '</div>' +
    (footer ? '<div class="dialog-foot">' + footer + '</div>' : '');
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!busy) closeTop();
  });
  d.addEventListener('click', (e) => {
    if (busy || e.target !== d) return;
    const b = d.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) closeTop();
  });
  document.body.append(d);
  document.body.classList.add('modal-open');
  d.showModal();
  if (autofocus && $(autofocus, d)) $(autofocus, d).focus();
  return d;
}
const cancel = () => btn('close', '取消');
function ask(title, body, text, run, danger = false) {
  const d = modal(title, body, cancel() + btn('confirm', text, '', danger ? 'danger' : 'primary'), 'confirm');
  d._confirm = run;
}
actions.confirm = () => topDialog()?._confirm?.();
actions.close = closeTop;
function segment(id, options, v) {
  return (
    '<div class="seg">' +
    options
      .map(
        ([k, l]) =>
          '<button type="button" class="' +
          (v === k ? 'active' : '') +
          '" aria-pressed="' +
          (v === k) +
          '" ' +
          attr(id, k) +
          '>' +
          esc(l) +
          '</button>',
      )
      .join('') +
    '</div>'
  );
}
function navItem(k, small = false) {
  const [label, glyph] = meta[k];
  const title = small ? { home: '概览', stock: '库存', records: '记录', finance: '财务' }[k] || label : label;
  return (
    '<button type="button" class="nav-item ' +
    (page === k ? 'current' : '') +
    '" ' +
    attr('go', k) +
    ' title="' +
    label +
    '" ' +
    (page === k ? 'aria-current="page"' : '') +
    '>' +
    icon(glyph, small ? 23 : 20) +
    '<span>' +
    title +
    '</span></button>'
  );
}
const navList = (keys) => keys.map((k) => navItem(k)).join('');
function chrome() {
  if (!user) return;
  if (!user.admin) return staffChrome();
  const op = db.settings.operator,
    showAlert = hasNotice();
  const dark = document.documentElement.dataset.theme === 'dark';
  $('#side').innerHTML =
    '<div class="brand">' +
    logo +
    '<strong>手机采销系统</strong></div><div class="nav-scroll">' +
    navItem('home') +
    '<h4>仓储管理</h4>' +
    navList(['in', 'out', 'stock', 'records']) +
    '<h4>业务管理</h4>' +
    navList(['products', 'contacts', 'finance']) +
    '</div>' +
    '<div class="nav-bottom">' +
    navList(['backup', 'settings']) +
    '<button class="profile" ' +
    attr('go', 'settings') +
    '><span class="avatar">' +
    esc([...op][0]) +
    '</span><span class="grow"><strong>' +
    esc(op) +
    '</strong><small><i class="dot"></i>' +
    (personal ? '个人工作台' : '云端账本') +
    '</small></span>' +
    icon('chevrons-up-down', 16) +
    '</button></div>';
  $('#bar').innerHTML =
    '<div class="bar-inner"><div class="desktop flex">' +
    ib('collapse', 'panel-left', '收起或展开侧栏') +
    '<i class="divider"></i></div><button class="brand mobile" ' +
    attr('go', 'home') +
    '>' +
    logo.replaceAll('l1', 'm1').replaceAll('l2', 'm2') +
    '<strong>手机采销系统</strong></button>' +
    '<button class="find" ' +
    attr('search') +
    ' aria-label="全局搜索">' +
    icon('search', 19) +
    '<span>搜索型号、序列号或单号</span><kbd>' +
    (navigator.platform.includes('Mac') ? '⌘' : 'Ctrl') +
    ' K</kbd></button><div class="bar-right">' +
    (personal
      ? '<button type="button" class="sync-indicator" id="syncIndicator" data-act="mode" aria-live="polite"></button>'
      : '<button class="mode" ' +
        attr('mode') +
        '>' +
        icon('book-open', 17) +
        '<span>' +
        esc(user.name) +
        '</span>' +
        icon('chevron-down', 14) +
        '</button>') +
    '<i class="divider desktop"></i>' +
    ib('theme', dark ? 'sun' : 'moon', dark ? '切换到浅色' : '切换到深色', null, 'desktop') +
    ib('notices', 'bell', '消息提醒', null, showAlert ? 'unread' : '') +
    '</div></div>';
  if (personal) paintSync();
  $('#dock').innerHTML =
    navItem('home', true) +
    navItem('stock', true) +
    '<button class="scan-dock" ' +
    attr('quick') +
    ' aria-label="扫码开单">' +
    icon('scan-line', 26) +
    '</button>' +
    navItem('records', true) +
    '<button class="nav-item ' +
    (!['home', 'stock', 'records'].includes(page) ? 'current' : '') +
    '" ' +
    attr('more') +
    '>' +
    icon('grip', 23) +
    '<span>更多</span></button>';
}
function titleRow(actions = '', info = '', title = meta[page][0]) {
  return (
    '<div class="page-title"><div class="page-name"><h1>' +
    title +
    '</h1>' +
    info +
    '</div><div class="row-actions">' +
    actions +
    '</div></div>'
  );
}
const todayText = () => '<span class="date">' + icon('calendar-days', 16) + dayLabel() + '</span>';
function go(next, query, back = false) {
  if (busy) return;
  closeAll();
  if (!back && page !== next) history.pushState({ wb: next }, '');
  page = next;
  resetFilters(query);
  render();
  window.scrollTo(0, 0);
}
actions.go = (k) => go(k);
actions.collapse = () => document.body.classList.toggle('mini');
actions.more = () =>
  modal(
    '更多功能',
    '<div class="more-grid">' +
      navList(['in', 'out', 'products', 'contacts', 'finance', 'backup', 'settings']) +
      '<button class="nav-item" ' +
      attr('theme') +
      '>' +
      icon('sun-moon', 21) +
      '<span>切换外观</span></button></div>',
  );
actions.quick = () =>
  modal(
    '扫码开单',
    '<div class="split">' +
      ['in', 'out']
        .map((k) =>
          btn(
            'quickScan',
            '扫码' + (k === 'in' ? '入库' : '出库'),
            'scan-barcode',
            'big-action ' + (k === 'in' ? 'blue' : 'orange'),
            k,
          ),
        )
        .join('') +
      '</div>' +
      btn('scanStock', '扫码查库存', 'scan-search', 'full separated'),
  );
actions.quickScan = (side) => {
  go(side);
  startCamera(side);
};
actions.scanStock = () => {
  go('stock');
  startCamera('stock');
};
function choice(action, id, ic, title, desc, active = false) {
  return (
    '<button class="choice" ' +
    attr(action, id) +
    '><span class="tile blue">' +
    icon(ic, 20) +
    '</span><span class="grow"><b>' +
    esc(title) +
    '</b><small>' +
    esc(desc) +
    '</small></span>' +
    (active ? icon('check', 20, 'accent') : arrow) +
    '</button>'
  );
}
actions.restoreLive = () => pickRestore('live');
actions.theme = () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  chrome();
  if (page === 'settings') render();
};
function applyTheme(val, persist = true) {
  document.documentElement.dataset.theme = val;
  $('meta[name="theme-color"]').content = val === 'dark' ? '#10141e' : '#f6f8fc';
  try {
    if (persist) localStorage.setItem(DBKEY + 'theme', val);
  } catch {}
}
actions.search = () => {
  const d = modal(
    '全局搜索',
    '<div class="searchbox">' +
      icon('search', 18) +
      '<input id="global" autocomplete="off" placeholder="搜索型号、序列号、单号或单位"></div><div id="matches"></div>',
    '',
    'search-modal',
    '#global',
  );
  const find = () => {
    const q = value('global'),
      res = [];
    if (!q)
      res.push(
        ...['in', 'out', 'stock', 'records', 'products', 'contacts', 'finance', 'backup'].map((k) =>
          choice('go', k, meta[k][1], meta[k][0], ''),
        ),
      );
    else {
      for (const x of indices.stock
        .filter((x) => matches(q, x.sn, stockName(x), prod(x.productId)?.sku))
        .slice(0, 4))
        res.push(choice('stockDetail', x.id, 'smartphone', stockName(x), x.sn + ' · 在库'));
      for (const r of filteredRecords({ q }).slice(0, 5))
        res.push(
          choice(
            'detail',
            r.id,
            'clipboard-list',
            r.id + ' · ' + r.subtype,
            (r.customer || r.supplier || '') + ' · ' + stamp(r),
          ),
        );
      for (const p of db.products.filter((x) => matches(q, productName(x), x.sku)).slice(0, 3))
        res.push(choice('modelDetail', p.id, 'package', productName(p), p.sku));
      for (const c of db.contacts.filter((x) => matches(q, x.name, x.initial, x.phone, x.person)).slice(0, 3))
        res.push(choice('contactDetail', c.id, 'users-round', c.name, c.type));
    }
    $('#matches', d).innerHTML = res.join('') || blank('未找到匹配结果', '试试更短的关键词', '', 'search');
  };
  $('#global').oninput = find;
  $('#global').onkeydown = (e) => {
    if (!e.isComposing && e.key === 'Enter') $('#matches button')?.click();
  };
  find();
};
