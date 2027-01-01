// The unlock key exists only in this tab. One encrypted record per account,
// with a transactional generation check to prevent stale tabs losing orders.
let lockedCount = 0,
  vault = null,
  offlineMode = !navigator.onLine,
  hasLocal = false,
  usage = '';
const codec = new TextEncoder();
async function ensureShell() {
  if (!navigator.serviceWorker) return false;
  try {
    if (navigator.onLine) await navigator.serviceWorker.register('/sw.js').catch(() => {});
    if (!(await navigator.serviceWorker.getRegistration('/'))) return false;
    const registration = await navigator.serviceWorker.ready;
    if (!registration.active) return false;
    return await new Promise((resolve) => {
      const channel = new MessageChannel();
      const finish = (ok) => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 7000);
      channel.port1.onmessage = (e) => finish(e.data === true);
      registration.active.postMessage('check-shell', [channel.port2]);
    });
  } catch {
    return false;
  }
}
if (navigator.onLine && navigator.serviceWorker) navigator.serviceWorker.register('/sw.js').catch(() => {});
function localRecord(name, write, database = 'wenbin-private') {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('books');
    request.onerror = () => reject(Error('无法打开设备存储，请检查浏览器设置'));
    request.onsuccess = () => {
      const store = request.result;
      const t = store.transaction('books', write ? 'readwrite' : 'readonly'),
        table = t.objectStore('books'),
        get = name === null ? table.count() : table.get(name);
      let failure;
      get.onsuccess = () => {
        if (!write) return;
        if ((get.result?.tag ?? null) !== write.previous) {
          failure = '本机数据已在另一页面更新，请先抄录或导出草稿，再刷新并重新解锁';
          t.abort();
          return;
        }
        try {
          if (write.value) table.put(write.value, name);
          else table.delete(name);
        } catch {
          t.abort();
        }
      };
      t.oncomplete = () => {
        store.close();
        resolve(get.result);
      };
      t.onabort = () => {
        store.close();
        reject(Error(failure || '本机保存失败，请检查剩余空间，保留当前页面'));
      };
    };
  });
}
async function storeBook(queue, state = { user, rev: rawVersion, data: db, stamp: stateStamp }) {
  const v = vault;
  check(v && state.user.name === v.name, '请先解锁离线账本');
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    tag = uid(),
    previous = v.tag;
  const json = JSON.stringify({ state, queue, saved: v.synced });
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: codec.encode(v.name) },
    v.key,
    codec.encode(json),
  );
  await localRecord(v.name, { previous, value: { iv, bytes, salt: v.salt, tag, pending: queue.length } });
  Object.assign(v, { tag, queue, rev: state.rev });
  hasLocal = true;
  deviceBar();
}
function deviceBar() {
  if (personal) return paintSync();
  const el = $('#deviceBar');
  if (!user) return;
  const n = vault?.queue.length;
  el.hidden = !(offlineMode || (hasLocal && !vault) || n || vault?.error || usage);
  el.innerHTML =
    (offlineMode
      ? '离线 · ' +
        (vault ? '库存截至 ' + esc(new Date(vault.synced).toLocaleString('zh-CN')) : '库存以最后同步为准') +
        '　'
      : '') +
    (vault?.error ? esc(vault.error) + '　' : '') +
    usage +
    (n
      ? btn('outbox', '待同步 ' + n + ' 笔', 'cloud-upload', 'soft')
      : hasLocal && !vault
        ? btn(
            'device',
            lockedCount ? '解锁离线账本 · 待核 ' + lockedCount + ' 笔' : '解锁离线账本',
            'key-round',
            'soft',
          )
        : offlineMode
          ? btn('device', vault ? '本机已解锁' : '离线设置', '', 'soft')
          : '');
}
async function detectBook() {
  try {
    const saved = await localRecord(user.name);
    hasLocal = !!saved;
    lockedCount = saved?.pending || 0;
  } catch {}
  deviceBar();
}
actions.device = async () => {
  const name = user?.name || value('account');
  check(name, '请先填写账号');
  check(crypto.subtle && window.indexedDB, '请使用支持安全存储的 HTTPS 浏览器');
  if (vault) {
    modal(
      '本机离线账本',
      '<p>上次同步 ' +
        esc(new Date(vault.synced).toLocaleString('zh-CN')) +
        ' · 版本 ' +
        vault.rev +
        '</p><p>共 ' +
        vault.queue.length +
        ' 笔待同步。清除浏览器数据或忘记独立口令都会导致未同步单据丢失。</p>',
      btn('lockLocal', '锁定离线副本') +
        (vault.queue.length
          ? btn('outbox', '查看待同步', '', 'primary')
          : btn('forgetLocal', '移除离线数据', '', 'danger')),
    );
    return;
  }
  if (!user && !navigator.onLine) offlineMode = true;
  const row = await localRecord(name);
  check(row || (user && !offlineMode), '此账号尚未在本机启用离线使用，请先联网登录');
  ask(
    row ? '解锁离线账本' : '启用离线使用',
    '<p>' +
      esc(name) +
      ' · 仅在私人设备使用。离线副本含当前账号可见的账本，即使账号停用仍可在本机解锁。请妥善保管口令，遗忘后无法找回待同步单据。</p>' +
      secret('独立离线口令', 'localPass') +
      (row ? '' : secret('再次输入', 'localRepeat')),
    row ? '解锁' : '加密保存',
    async () => {
      if (busy) return;
      busy = true;
      try {
        const password = $('#localPass').value;
        check(password.length >= 12, '离线口令至少 12 个字符');
        if (!row) {
          check(password === $('#localRepeat').value, '两次口令不一致');
          check(
            await Promise.race([ensureShell(), new Promise((r) => setTimeout(() => r(null), 10000))]),
            '离线页面尚未就绪，请联网后重试',
          );
        }
        const salt = row?.salt || crypto.getRandomValues(new Uint8Array(16));
        const material = await crypto.subtle.importKey('raw', codec.encode(password), 'PBKDF2', false, [
          'deriveKey',
        ]);
        const key = await crypto.subtle.deriveKey(
          { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
          material,
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt'],
        );
        let saved;
        if (row) {
          try {
            const plain = await crypto.subtle.decrypt(
              { name: 'AES-GCM', iv: row.iv, additionalData: codec.encode(name) },
              key,
              row.bytes,
            );
            saved = JSON.parse(new TextDecoder().decode(plain));
          } catch {
            throw Error('口令错误或离线数据已损坏。请核对口令，勿清除存储或覆盖待同步单');
          }
          check(
            saved.state.user.name === name && (!user || user.admin === saved.state.user.admin),
            '账号权限已变更，请核对设备',
          );
        }
        if (user && !offlineMode) {
          const head = await api('/revision');
          check(
            !branchMismatch(head) && user.name === head.user.name && head.rev === rawVersion,
            '账本已更新，请先同步再解锁',
          );
        }
        const candidate = {
          key,
          salt,
          name,
          tag: row?.tag ?? null,
          queue: saved?.queue || [],
          synced: saved?.saved || Date.now(),
          rev: saved?.state.rev,
        };
        if (!user) {
          check(offlineMode && saved, '请先联网登录');
          vault = candidate;
          hasLocal = true;
          closeAll();
          startWorkspace(saved.state);
        } else {
          vault = candidate;
          try {
            if (!offlineMode) {
              vault.synced = Date.now();
              await storeBook(candidate.queue);
            }
          } catch (e) {
            vault = null;
            throw e;
          }
          const ready =
            !row ||
            (!offlineMode &&
              (await Promise.race([ensureShell(), new Promise((r) => setTimeout(() => r(false), 9000))])));
          const persistent = row || (await navigator.storage?.persist?.().catch(() => false));
          closeAll();
          deviceBar();
          if (!persistent) notify('副本已加密，但浏览器未保证持久保存。请尽快同步并独立留底', true);
          else if (ready) notify('离线账本已解锁');
          else notify('已解锁当前副本，离线启动尚未确认，请联网后重试', true);
        }
      } finally {
        busy = false;
      }
    },
  );
};
actions.lockLocal = () =>
  ask(
    '锁定本机离线副本',
    '只锁定离线副本，在线账号仍可能保持登录。交接设备请联网退出账号。' +
      (hasDraft() ? '未提交草稿将丢失，请先留底。' : ''),
    '确认锁定',
    () => {
      busy = true;
      location.reload();
    },
  );
actions.forgetLocal = () =>
  ask(
    '移除离线数据',
    '仅移除本浏览器内的加密副本，云端数据不变。',
    '移除',
    async () => {
      check(!vault.queue.length, '请先处理待同步单据');
      await localRecord(user.name, { previous: vault.tag });
      vault = null;
      hasLocal = false;
      closeAll();
      deviceBar();
      if (offlineMode) location.reload();
    },
    true,
  );
function pendingSN(sn) {
  if (personal) return personal.book.queue.some((x) => x.error && entryKeys(x).includes('sn/' + sn));
  return vault?.queue.some((x) => x.order.lines.some((l) => l.sn === sn));
}
async function refreshLocal() {
  deviceBar();
  if (!vault) return;
  try {
    vault.synced = Date.now();
    await storeBook(vault.queue);
    vault.error = '';
  } catch (e) {
    vault.error = e.message;
    deviceBar();
  }
}
async function holdOrder(packet, unknown = false) {
  try {
    check(vault, '未解锁离线账本，请保持页面打开，联网后核对');
    const order = packet.order;
    check(!order.lines.some((l) => pendingSN(l.sn)), '存在待同步的序列号，请先处理待同步单据');
    const item = {
      ...packet,
      unknown,
      time: Date.now(),
      partner: byId(db.contacts, order.contactId).name,
    };
    await storeBook([...vault.queue, item]);
    drafts[order.side] = newDraft(order.side);
    window.scrollTo(0, 0);
    closeAll();
    render();
    notify(unknown ? '回执未知，已保留在待同步列表，请联网核对' : '已加密暂存，尚未入账');
  } catch (e) {
    throw Object.assign(e, { local: true });
  }
}
actions.outbox = () => {
  check(vault, '请解锁离线账本');
  modal(
    '待同步单据',
    '<p>以下单据尚未核实入账，未计入库存及财务。联网后按服务器确认时间入账。请先核对实物，再逐笔提交。</p>' +
      vault.queue
        .map((x) =>
          choice(
            'inspectPending',
            x.requestId,
            'file-text',
            x.order.subtype + ' · ' + x.partner + ' · ' + x.order.lines.length + ' 台',
            (x.unknown ? '回执待核实 · ' : '') + new Date(x.time).toLocaleString('zh-CN'),
          ),
        )
        .join(''),
  );
};
const pendingById = (id) =>
  check(
    vault.queue.find((x) => x.requestId === id),
    '请重新打开待同步列表',
  );
actions.inspectPending = (id) => {
  const x = pendingById(id);
  modal(
    '核对' + x.order.subtype,
    '<p>' +
      esc(x.partner) +
      ' · ' +
      esc(x.order.remark) +
      '</p>' +
      x.order.lines
        .map((l) => '<p>' + esc(l.sn) + ' · ' + esc(l.name) + ' · ' + money(priceValue(l.price)) + '</p>')
        .join('') +
      orderSummary(x.order) +
      '<p>正式单号以服务器回执为准。若设备已售或资料变化，将保留待处理单。</p>',
    btn('exportPending', '留底', 'download', '', id) +
      btn('discardPending', '移除', '', 'danger', id) +
      btn('submitPending', '核对并同步', 'cloud-upload', 'primary', id),
  );
};
function saveLocalProof(kind, content) {
  ask(
    '导出本机留底',
    '文件包含明文业务信息，请安全保存。此文件仅供核对，不是正式凭证，不能作为账本恢复。',
    '下载留底',
    () => {
      download(
        kind + '-' + Date.now() + '.json',
        JSON.stringify({ book: 'proof', kind, account: user.name, content }, null, 2),
      );
      closeTop();
    },
  );
}
actions.exportPending = (id) => saveLocalProof('待核单', pendingById(id));
actions.exportDraft = () => saveLocalProof('开单草稿', drafts);
async function removePending(id) {
  await storeBook(vault.queue.filter((x) => x.requestId !== id));
  closeAll();
  if (vault.queue.length) actions.outbox();
}
actions.discardPending = (id) =>
  ask(
    '移除本机待同步单据',
    '请先核对服务器记录。移除后无法找回本地单据，不会撤销任何已入账交易。',
    '确认移除',
    async () => {
      busy = true;
      try {
        await removePending(id);
      } finally {
        busy = false;
      }
    },
    true,
  );
actions.submitPending = (id) => verifyPending(id, false);
async function verifyPending(id, checked) {
  if (busy) return;
  busy = true;
  try {
    check(!branchChanged, '账本已切换，请留底后刷新核对');
    if (offlineMode && navigator.onLine) {
      const head = await api('/revision');
      if (branchMismatch(head)) return freezeBranch();
      offlineMode = false;
      deviceBar();
    }
    check(!offlineMode, '仍在离线状态，请联网登录同一账号');
    check(!hasDraft(), '请先处理当前开单草稿');
    const x = pendingById(id),
      o = x.order;
    check((await localRecord(user.name))?.tag === vault.tag, '本机副本已更新，请刷新后重新解锁');
    const latest = await api('/state');
    check(latest.user.name === user.name && latest.user.admin === user.admin, '请重新登录原账号');
    const receipt = await api('/receipt/' + id);
    if (branchMismatch(latest)) return freezeBranch();
    if (receipt.receipt)
      check(
        receipt.data && receipt.stamp && receipt.user.name === user.name,
        '回执需要新版服务器核验，请保留待同步单',
      );
    if (!receipt.receipt) {
      if (x.unknown && !checked) {
        ask(
          '未查到原回执',
          '上次提交结果未知。请先核对现账和历史备份，确认未入账后才能重新提交。',
          '已核实，重新提交',
          () => {
            closeTop();
            return verifyPending(id, true);
          },
        );
        return;
      }
      check(byId(latest.data.contacts, o.contactId)?.name === x.partner, '往来单位已变化，请核对后重录');
      const idx = indexData(latest.data);
      for (const l of o.lines) {
        const p = idx.products.get(String(l.productId)),
          stock = idx.available.get(l.sn);
        check(
          p ? productName(p) === l.name : o.side === 'out' && stock && stockName(stock) === l.name,
          '型号已变更，请核对 ' + l.sn,
        );
        if (o.side === 'out')
          check(
            stock &&
              stock.id === l.stockId &&
              stock.purchasePrice === l.purchasePrice &&
              eq(stock.productId, l.productId),
            '设备已售或库存已变更，请核对 ' + l.sn,
          );
        if (o.subtype === '退货入库') {
          const original = idx.history.get(l.sn);
          check(
            original &&
              original.outboundId === l.originalId &&
              original.purchasePrice === l.purchasePrice &&
              (l.originalPrice == null || l.originalPrice === original.salePrice),
            '原销售记录已变更，请核对原单及退款',
          );
        }
      }
    }
    const result = receipt.receipt
      ? receipt
      : await api('/write', { kind: 'order', order: o, requestId: id, rev: latest.rev, stamp: latest.stamp });
    if (branchMismatch(result)) return freezeBranch();
    acceptState(result);
    vault.synced = Date.now();
    await removePending(id);
    render();
    notify('已确认入账 · ' + result.receipt);
  } catch (e) {
    notify(
      e.status >= 500 || e instanceof TypeError || e instanceof SyntaxError || e.name === 'TimeoutError'
        ? '连接中断，请保留此单并再次核对'
        : e.message,
      true,
    );
  } finally {
    busy = false;
  }
}
