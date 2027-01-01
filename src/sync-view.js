function entryName(x) {
  return x.kind === 'order'
    ? x.order.subtype + ' · ' + x.order.lines.length + ' 台'
    : x.kind === 'stock'
      ? '库存更正 · ' + x.before.sn
      : (x.kind === 'contacts' ? '往来单位' : '商品型号') + ' · ' + x.ops.length + ' 项';
}
const syncTime = (t) =>
  t
    ? new Date(t).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '等待首次同步';
function signal() {
  const p = personal,
    n = p.book.queue.length,
    bad = p.book.queue.filter((x) => x.error).length;
  if (p.error) return ['danger', '保存异常', 'circle-alert'];
  if (bad) return ['danger', bad + ' 笔需核对', 'circle-alert'];
  if (offlineMode || !navigator.onLine)
    return ['local', n ? '已存本机 ' + n + ' 笔' : '已存本机', 'cloud-off'];
  if (p.shellError) return ['local', '启动待检查', 'cloud-off'];
  if (n) return ['sending', '同步中 ' + n, 'refresh-cw'];
  if (!p.ready) return ['sending', '准备中', 'refresh-cw'];
  return ['ok', '已同步', 'circle-check'];
}
function paintSync() {
  if (!personal || !user) return;
  const [tone, label, glyph] = signal();
  const el = $('#syncIndicator');
  if (el) {
    el.dataset.tone = tone;
    el.innerHTML = icon(glyph, 16) + '<span>' + esc(label) + '</span>';
    el.title = '数据与同步 · ' + label;
  }
  const note = $('#deviceBar');
  const text =
    personal.error ||
    personal.warning ||
    usage ||
    (personal.shellError ? '离线启动缓存未确认，请联网后检查' : '');
  note.hidden = !text;
  note.textContent = text;
  if ($('#syncPanel')) $('#syncPanel').innerHTML = syncPanel();
}
function syncPanel() {
  const p = personal,
    book = p.book,
    n = book.queue.length;
  const [tone, label, glyph] = signal();
  return (
    '<div class="sync-hero" data-tone="' +
    tone +
    '"><span>' +
    icon(glyph, 26) +
    '</span><div><strong>' +
    label +
    '</strong><p>' +
    esc(deviceLabel()) +
    ' · ' +
    esc(p.id.slice(0, 8).toUpperCase()) +
    '</p></div>' +
    ib('forceSync', 'refresh-cw', '立即检查同步') +
    '</div>' +
    '<div class="sync-facts"><div><small>上次核对</small><b>' +
    syncTime(p.lastChecked || book.synced) +
    '</b></div><div><small>云端版本</small><b>' +
    book.base.rev +
    '</b></div><div><small>待处理</small><b>' +
    n +
    ' 笔</b></div></div>' +
    (n
      ? '<h3>本机记录</h3><p class="hint">待同步单已计入本机账本。冲突单单独保留，不计入库存及财务。</p>' +
        book.queue
          .map((x) =>
            choice(
              'reviewLocal',
              x.id,
              x.error ? 'circle-alert' : 'cloud-upload',
              entryName(x),
              x.error || '等待同步 · ' + syncTime(x.time),
            ),
          )
          .join('')
      : '<p class="sync-empty">' + icon('check', 16) + '没有待处理的本机单据</p>') +
    choice('syncHistory', null, 'history', '同步记录', '查看本机流水号与正式单号') +
    choice('remoteDevices', null, 'monitor-smartphone', '已授权设备', '查看登录有效期，撤销其他设备授权') +
    choice(
      'installApp',
      null,
      'download',
      '安装到桌面或主屏幕',
      p.ready ? '离线启动文件已就绪' : '联网后检查离线启动文件',
    ) +
    (p.persistent === false
      ? '<p class="hint">浏览器未保证持久存储，请勿清除站点数据。重要单据请另行留底。</p>'
      : '')
  );
}
function personalSettings() {
  return (
    titleRow(btn('logout', '退出登录', 'log-out'), '', '数据与同步') +
    '<div class="backup-layout"><section class="card padded" id="syncPanel">' +
    syncPanel() +
    '</section>' +
    '<section class="card padded"><h2>个人工作台</h2><p>' +
    esc(user.name) +
    ' · 私人设备</p>' +
    choice('go', 'backup', 'archive-restore', '备份与恢复', '管理云端账本和覆盖前快照') +
    choice('logs', null, 'history', '操作日志', '查看服务器最近的操作') +
    choice('theme', null, 'sun-moon', '切换外观', '浅色与深色模式') +
    choice('password', null, 'key-round', '更改登录密码', '更改后所有设备需要重新登录') +
    choice('accounting', null, 'chart-spline', '财务口径', '销售、退货及毛利计算方式') +
    '<details><summary>更多管理选项</summary>' +
    choice('team', null, 'users-round', '员工账号', '仅在需要多人协作时使用') +
    choice('removeDevice', null, 'trash-2', '移除本机账本', '仅清理这台设备的本地数据并退出') +
    '</details><p class="hint">断网时正常开单，重连后自动核对。未同步的设备可能被其他终端售出，请核对正式单号再交货。</p></section></div>'
  );
}
actions.forceSync = () => {
  if (personal.error) return notify(personal.error, true);
  if (!navigator.onLine) return notify('网络恢复后将自动同步');
  checkShell();
  personal.warning = '';
  kick();
  notify('正在核对云端账本');
};
actions.syncHistory = () =>
  modal(
    '同步记录',
    '<p>本机最近 100 次同步，正式单号也可以在单据记录中查询。</p>' +
      (personal.book.history
        .map(
          (e) =>
            '<div class="detail-line"><div>' +
            esc(e.label) +
            '<small>' +
            esc(e.id) +
            ' · ' +
            syncTime(e.time) +
            '</small></div><b>' +
            esc(e.receipt) +
            '</b></div>',
        )
        .join('') || '<p>暂无同步记录</p>'),
  );
actions.remoteDevices = async () => {
  const rows = await api('/devices');
  modal(
    '已授权设备',
    rows
      .map(
        (r) =>
          '<div class="detail-line"><div>' +
          esc(r.label) +
          ' · ' +
          esc(r.device.slice(0, 8).toUpperCase()) +
          '<small>有效至 ' +
          esc(new Date(r.expires).toLocaleDateString('zh-CN')) +
          '</small></div>' +
          (r.current ? '本机' : btn('revokeDevice', '撤销', '', 'danger', r.device)) +
          '</div>',
      )
      .join('') + '<p>撤销后该设备不能再使用当前会话同步。断网设备中的数据无法远程清除。</p>',
  );
};
actions.revokeDevice = (id) =>
  ask(
    '撤销设备授权',
    '该设备重新登录后才能同步，请确认已妥善保管未上传的单据。',
    '撤销',
    async () => {
      await api('/revoke', { device: id });
      closeAll();
      notify('已撤销该设备的登录授权');
    },
    true,
  );
actions.removeDevice = () =>
  ask(
    '移除本机账本',
    '将清除此浏览器中的加密副本和自动打开权限。云端账本不受影响。',
    '移除并退出',
    async () => {
      check(
        !personal.book.queue.length && !hasDraft() && !personal.sending,
        '请先处理待同步单和草稿，等待同步完成',
      );
      await api('/logout', {});
      personal.locked = true;
      await exclusive(() => personalRow(personal.name, { previous: personal.tag }));
      localStorage.removeItem(deviceKey);
      endAccess();
    },
    true,
  );
const findEntry = (id) =>
  check(
    personal.book.queue.find((x) => x.id === id),
    '该条记录已更新，请重新查看',
  );
actions.reviewLocal = (id) => {
  const item = findEntry(id);
  modal(
    '本机记录',
    '<p>' +
      esc(item.localId || item.id) +
      ' · ' +
      syncTime(item.time) +
      '</p><h3>' +
      esc(entryName(item)) +
      '</h3>' +
      (item.order
        ? '<p>' +
          esc(item.partner) +
          '　' +
          esc(item.order.remark) +
          '</p>' +
          item.order.lines
            .map((l) => '<p>' + esc(l.sn) + ' · ' + esc(l.name) + ' · ' + money(priceValue(l.price)) + '</p>')
            .join('') +
          orderSummary(item.order)
        : item.ops
          ? item.ops
              .slice(0, 12)
              .map((op) => '<p>' + esc((op.after || op.before).name || (op.after || op.before).sku) + '</p>')
              .join('')
          : '<p>' + esc(item.before.sn) + '</p>') +
      (item.error
        ? '<p class="down">' +
          esc(item.error) +
          '</p><p>先核对云端单据与实物。请导出留底，再决定是否撤下本机记录。重试不会覆盖其他设备的单据。</p>'
        : '<p>已安全写入本机，联网后自动处理。</p>'),
    btn('exportLocal', '导出留底', 'download', '', id) +
      (item.error
        ? btn('dropLocal', '撤下', '', 'danger', id) + btn('retryLocal', '重新核对', '', 'primary', id)
        : ''),
  );
};
actions.exportLocal = (id) => saveLocalProof('本机流水', findEntry(id));
async function changeEntry(id, remove) {
  check(!personal.sending, '正在同步，请稍后重试');
  await exclusive(async () => {
    const book = copyBook(),
      x = book.queue.find((e) => e.id === id);
    check(x?.error, '记录状态已变化');
    if (remove) book.queue = book.queue.filter((e) => e.id !== id);
    else {
      check(!x.rolled && x.epoch === book.base.epoch, '账本已恢复，请先核实历史，留底后再重录');
      x.error = '';
    }
    const data = project(book);
    await commitBook(book, data);
  });
  closeAll();
  render();
  kick();
}
actions.retryLocal = (id) => changeEntry(id, false);
actions.dropLocal = (id) =>
  ask(
    '撤下冲突记录',
    '仅移除此设备上的冲突记录，不能撤销云端业务。请先确认已留底。',
    '已核实，撤下',
    () => changeEntry(id, true),
    true,
  );
let installation;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installation = event;
});
actions.installApp = async () => {
  if (installation) {
    const event = installation;
    installation = null;
    await event.prompt();
    return;
  }
  modal(
    '安装与离线启动',
    '<p>iPhone 或 iPad 请在 Safari 点分享，选择「添加到主屏幕」。安卓 Chrome 请在菜单中选择「安装应用」。电脑 Chrome 或 Edge 请点击地址栏的安装图标。</p><p>从新图标打开后，请联网登录并确认「离线启动文件已就绪」。主屏应用和浏览器可能使用独立存储。</p>',
    btn('close', '知道了', '', 'primary'),
  );
};
