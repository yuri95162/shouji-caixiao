let stateStamp = null,
  ledgerLimit = 20,
  branchChanged = false;
const branchMismatch = (head) =>
  head.rev < rawVersion || (head.rev === rawVersion && stateStamp && head.stamp !== stateStamp);
function freezeBranch() {
  branchChanged = true;
  statusLine('检测到账本回退或切换，当前库存已过期。请先留存草稿和待同步单，再刷新核对。');
  document.body.classList.add('stale-ledger');
  if (hasDraft())
    $('#syncStatus').insertAdjacentHTML('beforeend', btn('exportDraft', '导出草稿', 'download', 'soft'));
}
let user = null,
  polling = false;
mode = 'live';
async function api(path, body) {
  if (offlineMode && path !== '/revision' && path !== '/state' && path !== '/login')
    throw Object.assign(Error('此操作需要联网，请恢复网络后重试'), { status: 503 });
  const res = await fetch('/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-WB': '4', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify({ ...body, actor: user?.name }) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(path === '/revision' || (path === '/state' && !user) ? 7000 : 25000),
  });
  if (res.status === 401 && user) {
    if (personal) {
      endAccess();
      throw Error('设备登录已失效');
    }
    busy = true;
    location.reload();
    throw Error('登录已失效');
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new TypeError('服务器响应异常，请检查网络并核对入账结果');
  }
  if (!res.ok) throw Object.assign(Error(data.error || '请求失败'), { status: res.status });
  return data;
}
function acceptState(result) {
  if (user && (result.user.name !== user.name || result.user.admin !== user.admin)) {
    location.reload();
    throw Error('账号已变化，请重新登录');
  }
  if (result.cap)
    usage =
      result.bytes >= result.cap * 1048576 * 0.7
        ? '账本容量已用 ' + Math.floor((result.bytes / (result.cap * 1048576)) * 100) + '%，请安排归档'
        : '';
  user = result.user;
  db = result.data;
  rawVersion = result.rev;
  stateStamp = result.stamp || null;
  ledgerLimit = result.cap || ledgerLimit;
  indices = indexData(db);
}
async function saveCloud(payload, done, localOnly = false) {
  if (busy) return;
  if (personal && payload.kind !== 'restore') return savePersonal(payload, done);
  if (personal && topDialog()?._changed) return notify('云端有新记录，请重新核对后再恢复', true);
  if (personal && (personal.book.queue.length || personal.sending))
    return notify('请先完成同步并核对冲突，再恢复账本', true);
  busy = true;
  try {
    if (branchChanged) return notify('账本已切换，请先留存草稿并刷新核对', true);
    const packet = structuredClone({ ...payload, stamp: stateStamp, requestId: uid(), rev: rawVersion });
    if (payload.kind === 'order' && (localOnly || offlineMode || !navigator.onLine))
      return await holdOrder(packet);
    if (payload.kind === 'order' && vault?.error)
      throw Object.assign(Error('本机副本状态异常，请刷新并重新解锁后核对待同步单据'), { status: 400 });
    if (offlineMode) throw Object.assign(Error('资料维护和恢复需要联网'), { status: 400 });
    let result;
    try {
      result = await api('/write', packet);
    } catch (err) {
      if (payload.kind === 'order' && vault && err.status >= 500) return await holdOrder(packet, true);
      if (err.status || !user) throw err;
      // The first response may have been lost after PostgreSQL committed it.
      try {
        result = await api('/write', packet);
      } catch (second) {
        if (payload.kind === 'order' && vault && (!second.status || second.status >= 500)) {
          offlineMode = !navigator.onLine;
          deviceBar();
          return await holdOrder(packet, true);
        }
        throw second;
      }
    }
    if (personal) {
      await exclusive(async () => {
        const book = copyBook();
        book.base = result;
        book.synced = Date.now();
        book.drafts = { in: newDraft('in'), out: newDraft('out') };
        await commitBook(book, project(book));
      });
    } else {
      acceptState(result);
      await refreshLocal();
    }
    statusLine('');
    closeAll();
    const message = done(result);
    render();
    notify(message || '已保存');
  } catch (e) {
    if (e.status === 409) {
      statusLine('账本已更新。请先同步核对，断线后请先查单。', true);
      const confirm = topDialog()?.querySelector('[data-act="confirm"]');
      if (confirm) {
        confirm.dataset.act = 'resolveConflict';
        confirm.textContent = '关闭并同步核对';
        if (payload.kind !== 'order') {
          const note = document.createElement('p');
          note.className = 'warn';
          note.textContent = '请先复制本次输入。关闭后需按最新资料重新填写，避免覆盖他人的修改。';
          const dialog = topDialog();
          dialog.querySelector('.dialog-body').prepend(note);
          if (dialog.querySelector('input:not([type=password])')) {
            const save = document.createElement('button');
            save.type = 'button';
            save.className = 'btn soft';
            save.textContent = '导出本次输入';
            save.onclick = () =>
              saveLocalProof(
                '资料草稿',
                Object.fromEntries(
                  [...dialog.querySelectorAll('input:not([type=password]),select,textarea')]
                    .filter((el) => el.id)
                    .map((el) => [el.id, el.value]),
                ),
              );
            note.append(save);
          }
        }
      }
    }
    notify(
      e.local
        ? e.message
        : !e.status || e.status >= 500
          ? '连接中断，提交结果未知，请刷新核对单据'
          : e.message,
      true,
    );
  } finally {
    busy = false;
  }
}
function commit(kind, change, message, after) {
  check(user.admin, '需要管理员权限');
  const draft = { [kind]: structuredClone(db[kind]) };
  change(draft);
  return saveCloud({ kind, body: draft }, () => {
    after?.();
    return typeof message === 'function' ? message() : message;
  });
}
function staffChrome() {
  $('#bar').innerHTML =
    '<div class="bar-inner"><div class="brand">' +
    logo +
    '<strong>手机采销系统</strong></div><div class="bar-right"><button class="mode" ' +
    attr('mode') +
    '>' +
    esc(user.name) +
    icon('chevron-down', 14) +
    '</button></div></div>';
  $('#side').innerHTML = navList(['in', 'out', 'settings']);
  $('#dock').innerHTML = navItem('in', true) + navItem('out', true) + navItem('settings', true);
}
function settings() {
  if (personal) return personalSettings();
  return (
    titleRow(
      offlineMode ? btn('lockLocal', '锁定离线副本', 'key-round') : btn('logout', '退出登录', 'log-out'),
    ) +
    '<div class="backup-layout"><section class="card padded"><h2>' +
    esc(user.name) +
    '</h2><p>' +
    (user.admin ? '管理员' : '开单员工') +
    (offlineMode ? ' · 本机快照 · 版本 ' : ' · 云端账本 · 版本 ') +
    rawVersion +
    '</p>' +
    choice(
      'device',
      null,
      'hard-drive-download',
      '离线使用',
      vault
        ? '查看待同步单据或移除本机副本'
        : hasLocal
          ? '输入口令解锁本机副本'
          : '加密保存账本，断网查库存和开单',
    ) +
    choice('password', null, 'key-round', '更改密码', '更改后所有设备都需要重新登录') +
    choice('theme', null, 'sun-moon', '切换外观', '浅色或深色模式') +
    '</section>' +
    (user.admin
      ? '<section class="card padded"><h2>团队与数据</h2>' +
        choice('team', null, 'users-round', '员工账号', '新增、停用或重新启用') +
        choice('logs', null, 'history', '操作日志', '查看最近 150 次操作') +
        choice('go', 'backup', 'cloud-upload', '备份与恢复', '导入 V2 或 V3 的正式账本') +
        choice('accounting', null, 'chart-spline', '财务统计口径', '查看销售额与毛利计算方式') +
        '</section>'
      : '') +
    '</div>'
  );
}
actions.mode = () => go('settings');
actions.logout = () =>
  ask(
    '退出登录',
    personal
      ? '将关闭本机自动打开。已保存的本机记录仍在此浏览器中，下次请用同一账号登录私人设备。'
      : '未提交的开单内容将被清空。',
    '退出',
    async () => {
      if (personal) {
        saveDraft();
        await writes;
        check(!personal.error, personal.error);
      }
      await api('/logout', {});
      if (personal) return endAccess();
      location.reload();
    },
  );
const secret = (label, id) => field(label, id, '', '12 至 128 个字符', 'type="password" maxlength="128"');
actions.password = () =>
  ask('更改密码', secret('当前密码', 'current') + secret('新密码', 'newpass'), '保存', async () => {
    if (busy) return;
    busy = true;
    try {
      if (personal) {
        saveDraft();
        await writes;
        check(!personal.error, personal.error);
      }
      await api('/password', { current: $('#current').value, password: $('#newpass').value });
      if (personal) return endAccess();
      location.reload();
    } finally {
      busy = false;
    }
  });
actions.team = async () => {
  if (busy) return;
  busy = true;
  try {
    await showTeam();
  } finally {
    busy = false;
  }
};
async function showTeam() {
  const { users } = await api('/team');
  modal(
    '员工账号',
    users
      .map(
        (u) =>
          '<div class="detail-line"><b>' +
          esc(u.name) +
          '</b>' +
          (u.admin
            ? '管理员'
            : btn('resetStaff', '重置密码', '', '', u.name) +
              btn(u.enabled ? 'disable' : 'enable', u.enabled ? '停用' : '启用', '', '', u.name)) +
          '</div>',
      )
      .join('') +
      '<p>员工可以采购入库、销售出库及选择在库设备。只有管理员能浏览历史成本、财务和完整单据。</p>',
    btn('addStaff', '新增员工', 'plus', 'primary'),
  );
}
async function teamChange(body) {
  if (busy) return;
  busy = true;
  try {
    await api('/team', body);
    closeAll();
    await showTeam();
  } finally {
    busy = false;
  }
}
actions.resetStaff = (name) =>
  ask(
    '重置员工密码',
    '<p>' + esc(name) + ' 的所有登录会话将失效。</p>' + secret('新密码', 'staffPass'),
    '重置',
    () => teamChange({ name, reset: true, password: $('#staffPass').value }),
    true,
  );
actions.addStaff = () =>
  ask('新增员工', field('登录账号', 'staffName') + secret('初始密码', 'staffPass'), '创建', () =>
    teamChange({ name: value('staffName'), password: $('#staffPass').value }),
  );
actions.disable = (name) =>
  ask(
    '停用账号',
    '停用后 ' + esc(name) + ' 将无法继续提交单据。',
    '停用',
    () => teamChange({ name, enabled: false }),
    true,
  );
actions.enable = (name) => teamChange({ name, enabled: true });
actions.logs = async () => {
  const { logs } = await api('/team');
  modal(
    '操作日志',
    logs
      .map(
        (l) =>
          '<div class="detail-line"><div>' +
          esc(l.event) +
          '<small>' +
          esc(new Date(l.at).toLocaleString('zh-CN')) +
          '</small></div><b>' +
          esc(l.actor) +
          '</b></div>',
      )
      .join(''),
  );
};
function login() {
  document.body.className = 'login';
  $('#main').innerHTML =
    '<form id="login" class="card padded"><div class="brand">' +
    logo +
    '<strong>手机采销系统</strong></div><h1>登录工作台</h1><p>使用管理员或员工账号访问采销账本</p>' +
    field('账号', 'account', '', '输入账号', 'required') +
    field('密码', 'pass', '', '输入密码', 'type="password" required') +
    '<label class="private-login"><input id="privateDevice" type="checkbox" checked><span><b>这是我的私人设备</b><small>管理员自动保存账本，断网也能打开。公用设备请取消勾选。</small></span></label>' +
    '<button type="submit" class="btn primary full separated">登录</button><button type="button" class="btn full separated" data-act="device" id="legacyLogin" hidden>解锁已有离线副本</button><p class="down" role="alert"></p></form>';
  const legacy = $('#legacyLogin');
  localRecord(null)
    .then((count) => {
      legacy.hidden = !count;
    })
    .catch(() => {});
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    const button = $('#login button');
    button.disabled = true;
    try {
      const trust = $('#privateDevice').checked;
      const result = await api('/login', {
        name: value('account'),
        password: $('#pass').value,
        device: trust ? deviceId() : null,
        label: deviceLabel(),
      });
      if (!result.device) localStorage.removeItem(trustedKey);
      location.reload();
    } catch (err) {
      $('#login .down').textContent = err.message;
      button.disabled = false;
    }
  };
}
function draftConflict(data) {
  const idx = indexData(data);
  for (const [side, d] of Object.entries(drafts)) {
    if (
      d.contactId != null &&
      byId(data.contacts, d.contactId)?.name !== byId(db.contacts, d.contactId)?.name
    )
      return '往来单位已变更';
    for (const line of d.lines) {
      const now = idx.history.get(line.sn);
      if (
        side === 'out' &&
        (!now || now.status !== '在库' || now.id !== line.stockId || now.purchasePrice !== line.purchasePrice)
      )
        return '设备状态或成本已变更 ' + line.sn;
      if (
        side === 'in' &&
        d.subtype === '退货入库' &&
        (!now ||
          now.outboundId !== line.originalId ||
          now.salePrice !== indices.history.get(line.sn)?.salePrice)
      )
        return '原销售单已变更 ' + line.sn;
      if (side === 'in' && d.subtype !== '退货入库' && now) return '设备已登记 ' + line.sn;
    }
    for (const id of [d.productId, ...d.lines.map((x) => x.productId)]) {
      if (id == null) continue;
      const next = idx.products.get(String(id));
      if (next?.sku !== prod(id)?.sku || productName(next) !== productName(prod(id))) return '型号已变更';
    }
  }
  return '';
}
function editing() {
  return topDialog() || busy || page === 'backup' || document.activeElement?.matches('input,select');
}
async function sync(force = false) {
  if (!user || polling || busy || document.hidden) return;
  polling = true;
  try {
    const head = await api('/revision');
    if (head.user.name !== user.name || head.user.admin !== user.admin) return location.reload();
    if (branchChanged) return;
    if (branchMismatch(head)) return freezeBranch();
    if (offlineMode) {
      offlineMode = false;
      deviceBar();
      if (page === 'settings' && !topDialog() && !busy) render();
    }
    if (head.rev === rawVersion) {
      statusLine('');
      return;
    }
    const prompt = () => statusLine('云端已更新，提交前请同步账本。', true);
    if (!force && (editing() || hasDraft())) return prompt();
    const next = await api('/state');
    if (next.user.name !== user.name || next.user.admin !== user.admin) return location.reload();
    if (busy || topDialog()) return;
    if (branchMismatch(next)) return freezeBranch();
    if (next.rev === rawVersion) return;
    if (!force && (editing() || hasDraft())) return prompt();
    const problem = draftConflict(next.data);
    if (problem) {
      statusLine(problem + '，请移除冲突项后再同步。', true);
      if (force) notify(problem + '，请先调整草稿。', true);
      return;
    }
    acceptState(next);
    await refreshLocal();
    if (page !== 'backup') render();
    statusLine('');
    if (force) notify('已同步，请核对后再提交');
  } catch {
    offlineMode = true;
    deviceBar();
    if (branchChanged) return freezeBranch();
    statusLine(vault ? '' : '连接中断，请先解锁已启用的本机账本。');
  } finally {
    polling = false;
  }
}
actions.resolveConflict = () => {
  closeAll();
  return personal ? kick() : sync(true);
};
actions.syncNow = () => (personal ? kick() : sync(true));
function statusLine(message, action = false) {
  const el = $('#syncStatus');
  el.hidden = !message;
  el.innerHTML = esc(message) + (action ? btn('syncNow', '同步', 'refresh-cw', 'soft') : '');
}
function startWorkspace(result) {
  $('#login')?.remove();
  acceptState(result);
  if (!personal) detectBook();
  else meta.settings[0] = '数据与同步';
  deviceBar();
  document.body.className = user.admin ? '' : 'staff';
  if (!user.admin) {
    page = 'in';
    actions.search = () => {
      if (!topDialog()) {
        go('out');
        picker(false, 'out');
      }
    };
    actions.scanStock = () => go('out');
  }
  history.replaceState({ wb: page }, '');
  window.addEventListener('popstate', (e) => {
    if (busy || topDialog()) {
      if (!busy) closeTop();
      history.pushState({ wb: page }, '');
      return;
    }
    if (e.state?.wb) go(e.state.wb, undefined, true);
  });
  resetFilters();
  render();
  if (personal) {
    startPersonal();
    return;
  }
  setInterval(() => sync(), 3000);
  document.addEventListener('visibilitychange', () => sync());
  window.addEventListener('online', async () => {
    await sync();
    autoBackup();
  });
  window.addEventListener('offline', () => {
    offlineMode = true;
    deviceBar();
    if (page === 'settings' && !topDialog() && !busy) render();
  });
  setInterval(autoBackup, 3600000);
  autoBackup();
}
async function boot() {
  let result, why;
  try {
    if (!navigator.onLine) throw new TypeError();
    result = await api('/state');
    offlineMode = false;
  } catch (e) {
    why = e;
    offlineMode = !navigator.onLine || !e.status || e.status >= 500;
    if (e.status === 401) localStorage.removeItem(trustedKey);
  }
  try {
    const local =
      result?.user.device || (offlineMode && pref(trustedKey)) ? await preparePersonal(result) : null;
    if (local) return startWorkspace(local);
    if (result) {
      startWorkspace(result);
      if (result.user.device)
        statusLine('检测到旧版加密副本。请先解锁核对，移除旧副本后刷新，即可自动同步。');
      return;
    }
  } catch (e) {
    personal = null;
    why = Error(
      '本机账本无法打开，请保留本站数据并检查存储权限。' +
        (e.name === 'OperationError' ? '副本无法解密。' : e.message),
    );
  }
  user = null;
  login();
  $('#login .down').textContent =
    why?.message === '请重新登录' ? '' : why?.message || '请先联网登录，完成私人设备设置。';
}
window.addEventListener('offline', () => {
  if (!user) offlineMode = true;
});
window.addEventListener('online', () => {
  if (!user) offlineMode = false;
});
window.addEventListener('beforeunload', (e) => {
  if (user && !busy && hasDraft() && (!personal || personal.lastDraft !== JSON.stringify(drafts))) {
    e.preventDefault();
    e.returnValue = true;
  }
});
boot();
