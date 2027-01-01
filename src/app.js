function hasNotice() {
  return (
    pref(dataKey() + ':seen') !== dateKey() && (loadNotes.length || !pref(backupKey()) || mode === 'demo')
  );
}
actions.notices = () => {
  try {
    localStorage.setItem(dataKey() + ':seen', dateKey());
  } catch {}
  chrome();
  modal(
    '消息提醒',
    (mode === 'demo'
      ? choice('mode', null, 'layers', '正在使用演示账本', '试用数据独立保存。点击切换正式账本或恢复旧数据。')
      : '') +
      loadNotes.map((text) => choice('go', 'records', 'circle-alert', '数据核对', text)).join('') +
      choice(
        'go',
        'backup',
        'hard-drive-download',
        '备份与恢复',
        pref(backupKey())
          ? '上次发起本地备份于 ' + pref(backupKey())
          : '当前账本尚未导出过备份，建议定期备份。',
      ),
  );
};
function render() {
  if (!user) return;
  if (!user.admin && !['in', 'out', 'settings'].includes(page)) page = 'out';
  chrome();
  document.title = meta[page][0] + ' · 手机采销系统';
  const list = ['stock', 'finance', 'contacts', 'records', 'products'].includes(page);
  $('#main').innerHTML = list
    ? renderList()
    : page === 'home'
      ? dashboard()
      : page === 'backup'
        ? renderBackup()
        : page === 'settings'
          ? settings()
          : renderOrder();
  if (list) refreshRows();
  if (page === 'home') {
    drawSales();
    bindGroup();
    fitSparks();
  }
}
function bindGroup() {
  const el = $('#group');
  if (el)
    el.onchange = () => {
      group = el.value;
      $('.dist').outerHTML = donut();
      bindGroup();
    };
}
function fitSparks() {
  for (const card of $$('.metric')) {
    const spark = $('.spark', card),
      box = spark.getBoundingClientRect();
    const hits = (el) => {
      const b = el.getBoundingClientRect();
      return b.bottom > box.top && b.top < box.bottom && b.right + 4 > box.left;
    };
    spark.style.visibility = hits($('strong', card)) || hits($('.compare b', card)) ? 'hidden' : 'visible';
  }
}
let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    drawSales();
    fitSparks();
  }, 45);
}).observe($('#main'));
function guard(fn) {
  try {
    Promise.resolve(fn()).catch((e) => notify(e.message, true));
  } catch (e) {
    notify(e.message, true);
  }
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || busy || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) guard(() => fn(el.dataset.id, el));
});
document.addEventListener('input', (e) => {
  const el = e.target,
    d = drafts[page];
  if (el.id === 'query') {
    filters.q = el.value;
    pageNo = 1;
    refreshRows();
  }
  if (!d) return;
  if (el.id === 'skuInput') {
    d.sku = el.value;
    d.productId = null;
    el.closest('.field').querySelector('small')?.remove();
    const term = upper(el.value),
      match = db.products.find((x) => x.sku === term);
    if (match && !db.products.some((x) => x !== match && x.sku.startsWith(term))) {
      setProduct(match);
      const hint = document.createElement('small');
      hint.textContent = productName(match);
      hint.className = 'up';
      el.closest('.field').append(hint);
    }
  }
  if (el.id === 'snInput') d.sn = el.value;
  if (el.id === 'remark') d.remark = el.value;
  if (el.hasAttribute('data-price')) {
    d.lines[+el.dataset.price].price = el.value.trim();
    $('#orderSummary').innerHTML = orderSummary(d);
  }
});
document.addEventListener('change', (e) => {
  const { id, value: v } = e.target;
  if (['kind', 'from', 'to'].includes(id)) {
    if (
      id !== 'kind' &&
      v &&
      ((id === 'from' && filters.to && v > filters.to) || (id === 'to' && filters.from && v < filters.from))
    ) {
      e.target.value = filters[id];
      notify('开始日期不能晚于结束日期', true);
      return;
    }
    filters[id] = v;
    pageNo = 1;
    if (id !== 'kind') {
      filters.range = 'custom';
      $$('.range-row .active').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', false);
      });
    }
    refreshRows();
  }
  if (id === 'repeat') drafts.in.repeat = e.target.checked;
  if (id === 'subtype') {
    const side = page,
      d = drafts[side];
    if (d.lines.length && side === 'in' && [d.subtype, v].includes('退货入库')) {
      e.target.value = d.subtype;
      notify('请先清空已录入的设备再切换退货类型', true);
      return;
    }
    d.subtype = v;
    d.contactId = null;
    if (!needsModel(side)) {
      d.productId = null;
      d.sku = '';
    }
    render();
  }
});
document.addEventListener('keydown', (e) => {
  if (!user || e.isComposing || busy) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (!topDialog()) actions.search();
    return;
  }
  if (e.key !== 'Enter' || topDialog()) return;
  if (e.target.id === 'skuInput') {
    e.preventDefault();
    if (value('skuInput')) guard(skuDone);
  }
  if (e.target.id === 'snInput') {
    e.preventDefault();
    if (value('snInput')) guard(actions.addLine);
  }
  if (e.target.hasAttribute('data-price')) {
    const next = $$('[data-price]')[Number(e.target.dataset.price) + 1];
    if (next) next.focus();
    else e.target.blur();
  }
});
let today = dateKey();
setInterval(() => {
  if (dateKey() !== today) {
    today = dateKey();
    if (user && page === 'home' && !topDialog()) render();
  }
}, 30000);
applyTheme(
  pref(DBKEY + 'theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') === 'dark'
    ? 'dark'
    : 'light',
  false,
);
