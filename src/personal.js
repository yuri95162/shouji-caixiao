// Private admin devices only. The key is a non-extractable CryptoKey in IndexedDB.
// A device lock protects this browser profile. Signing out disables auto-open.
const trustedKey = 'wenbin:personal:v5',
  deviceKey = 'wenbin:device:v5';
let personal = null,
  writes = Promise.resolve(),
  draftTimer,
  drainTimer,
  events,
  refreshNeeded = false;
const deviceLabel = () =>
  /iPhone/.test(navigator.userAgent)
    ? 'iPhone'
    : /iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      ? 'iPad'
      : /Android/.test(navigator.userAgent)
        ? '安卓设备'
        : /Mac/.test(navigator.platform)
          ? 'Mac 电脑'
          : /Win/.test(navigator.platform)
            ? 'Windows 电脑'
            : '桌面浏览器';
function deviceId() {
  const id = localStorage.getItem(deviceKey) || crypto.randomUUID();
  localStorage.setItem(deviceKey, id);
  return id;
}
const personalRow = (name, write) => localRecord(name, write, 'wenbin-personal');
function exclusive(fn) {
  const work = writes.then(fn);
  writes = work.catch(() => {});
  return work;
}
async function readPersonal(row, name, id) {
  const key = row.key;
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: row.iv, additionalData: codec.encode(name) },
    key,
    row.bytes,
  );
  const book = JSON.parse(new TextDecoder().decode(bytes));
  check(
    book.base.user.name === name && book.base.user.admin && book.base.user.device === id,
    '本机账本与登录设备不匹配',
  );
  return book;
}
async function preparePersonal(remote) {
  const name = remote?.user.name || pref(trustedKey);
  if (!name || (remote && (!remote.user.admin || !remote.user.device))) return null;
  const row = await personalRow(name);
  if (!remote && !row) return null;
  if (!row && (await localRecord(name))) return null; // keep V4 password-protected queue untouched
  const id = remote?.user.device || pref(deviceKey);
  check(id && id === pref(deviceKey), '设备标识不符，请在原浏览器联网登录');
  const key =
    row?.key ||
    (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
  let book;
  if (row) {
    book = await readPersonal(row, name, id);
  } else {
    check(remote.epoch && remote.stamp, '请先升级云端服务');
    book = {
      base: remote,
      seq: 0,
      history: [],
      queue: [],
      drafts: structuredClone(drafts),
      synced: Date.now(),
    };
  }
  // Do not replace a possibly committed local event with a fresh snapshot
  // until its original receipt has been recovered.
  const next = { ...book };
  if (remote && !book.queue.length) {
    next.base = remote;
    next.synced = Date.now();
  }
  const high = next.base.data.records.reduce(
    (n, r) =>
      r.localId?.startsWith('L' + id.slice(0, 8).toUpperCase() + '-')
        ? Math.max(n, Number(r.localId.split('-')[1]))
        : n,
    0,
  );
  next.seq = Math.max(next.seq, high);
  const p = {
    name,
    key,
    id,
    tag: row?.tag ?? null,
    book: next,
    ready: false,
    warning: '',
    error: '',
    sending: false,
    backoff: 1000,
    lastDraft: JSON.stringify(next.drafts),
  };
  const data = project(next);
  if (!row || next.base.stamp !== book.base.stamp || next.base.epoch !== book.base.epoch)
    await persistPersonal(p, next);
  personal = p;
  Object.assign(drafts, structuredClone(next.drafts));
  localStorage.setItem(trustedKey, name);
  return { ...next.base, data };
}
async function persistPersonal(p, book) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: codec.encode(p.name) },
    p.key,
    codec.encode(JSON.stringify(book)),
  );
  const tag = uid();
  await personalRow(p.name, { previous: p.tag, value: { key: p.key, tag, iv, bytes } });
  p.tag = tag;
  try {
    localStorage.setItem(trustedKey + ':generation', tag);
  } catch {}
  p.lastDraft = JSON.stringify(book.drafts);
}
function storageProblem(e) {
  if (!personal) return;
  personal.error = e.message?.includes('另一页面')
    ? '另一标签页已更新。请先导出未保存草稿，再刷新本页。'
    : '本机保存失败，请保留页面，检查存储空间后重试。';
  paintSync();
  notify(personal.error, true);
}
function copyBook() {
  const old = personal.book;
  return {
    ...old,
    history: old.history.slice(),
    queue: structuredClone(old.queue),
    drafts: structuredClone(drafts),
  };
}
async function commitBook(book, view, after) {
  const p = personal;
  try {
    await persistPersonal(p, book);
  } catch (e) {
    if (e.message?.includes('另一页面') && !busy && p.lastDraft === JSON.stringify(drafts)) {
      kick(250);
      throw e;
    }
    storageProblem(e);
    throw e;
  }
  p.book = book;
  after?.();
  if (view) acceptState({ ...book.base, data: view });
  paintSync();
}
function saveDraft() {
  clearTimeout(draftTimer);
  if (!personal || personal.locked || personal.error || !user) return;
  exclusive(async () => {
    if (!personal || personal.locked || personal.error || JSON.stringify(drafts) === personal.lastDraft)
      return;
    await commitBook(copyBook());
  }).catch(storageProblem);
}
function scheduleDraft() {
  if (!personal) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 180);
}
function safeRepaint() {
  if (!user || !personal) return;
  if (
    topDialog() ||
    busy ||
    document.querySelector('button:active') ||
    document.activeElement?.matches('input,select,textarea') ||
    page === 'backup'
  ) {
    refreshNeeded = true;
    return;
  }
  refreshNeeded = false;
  render();
}
async function savePersonal(payload, done) {
  if (busy || personal.locked) return;
  busy = true;
  try {
    check(!personal.error, personal.error);
    let localId;
    await exclusive(async () => {
      const book = copyBook(),
        kind = payload.kind;
      const stamp = topDialog()?._stamp;
      if (stamp && stamp !== stateStamp && (kind !== 'order' || topDialog()?._changed))
        throw Error('云端数据有变化，请关闭后重新核对再编辑');
      const item = { kind, id: uid(), time: Date.now(), epoch: book.base.epoch };
      if (kind === 'order') {
        item.order = structuredClone(payload.order);
        const doc = item.order;
        item.partner = byId(db.contacts, doc.contactId)?.name;
        item.localId = localId =
          'L' + personal.id.slice(0, 8).toUpperCase() + '-' + String(++book.seq).padStart(5, '0');
        book.drafts[doc.side] = newDraft(doc.side);
      } else if (kind === 'stock') {
        item.edit = payload.edit;
        item.before = structuredClone(byId(db.inventory, payload.edit.id));
        check(item.before && !String(item.before.id).includes('@'), '请等原入库单同步后再更正');
      } else {
        item.ops = catalogDiff(db[kind], payload.body[kind]);
        if (!item.ops.length) return;
      }
      book.queue.push(item);
      const view = project(book);
      check(!item.error, item.error);
      check(
        new Blob([JSON.stringify(view)]).size < ledgerLimit * 1048576,
        '账本容量不足，请先整理或扩大容量',
      );
      await commitBook(book, view);
    });
    closeAll();
    const message = done({ receipt: localId });
    render();
    notify(localId ? '已保存至本机 · ' + localId : message || '已保存至本机');
    scheduleDraft();
    kick();
  } catch (e) {
    notify(personal.error || e.message, true);
  } finally {
    busy = false;
  }
}
function schedulePush() {
  if (events || !window.EventSource || !navigator.onLine || !personal) return;
  events = new EventSource('/api/events');
  events.onmessage = () => kick(100);
}
function kick(delay = 30) {
  if (!personal) return;
  clearTimeout(drainTimer);
  drainTimer = setTimeout(drain, delay);
}
function checkCloud(reply) {
  if (reply.user?.name !== personal.name || !reply.user.admin || reply.user.device !== personal.id) {
    endAccess();
    throw Error('设备授权已变化，请重新登录');
  }
}
function endAccess() {
  if (!personal) return;
  localStorage.removeItem(trustedKey);
  events?.close();
  personal.locked = true;
  busy = true;
  location.reload();
}
async function reloadChanges() {
  const base = personal.book.base;
  const reply = await api(
    '/changes?' + new URLSearchParams({ rev: base.rev, stamp: base.stamp, epoch: base.epoch }),
  );
  checkCloud(reply);
  if (reply.stamp === base.stamp && reply.epoch === base.epoch && reply.rev === base.rev) return;
  await exclusive(async () => {
    const book = copyBook();
    if (book.base.stamp !== base.stamp) return;
    const rolled = reply.epoch !== base.epoch || reply.rev <= base.rev;
    for (const dialog of $$('dialog')) dialog._changed = true;
    book.base = applyChanges(base, reply);
    if (rolled) {
      for (const item of book.queue)
        Object.assign(item, { error: '云端已切换或恢复，请核对原始凭证', rolled: true });
      personal.warning = '云端账本已切换，请重新核对库存与草稿';
    }
    book.synced = Date.now();
    await commitBook(book, project(book));
  });
  safeRepaint();
}
async function resolveItem(id, reply, problem) {
  if (reply) checkCloud(reply);
  await exclusive(async () => {
    const book = copyBook();
    const item = book.queue.find((x) => x.id === id);
    if (!item) return;
    let remap;
    if (problem) item.error = problem;
    else {
      const cloud = applyChanges(book.base, reply);
      check(cloud.epoch === item.epoch, '云端恢复过备份，请核对');
      if (item.kind === 'order') {
        const r = byId(cloud.data.records, reply.receipt);
        check(r && r.localId === item.localId, '未核实本机流水，已保留待同步单');
        remap = resolveLinks(item, cloud, reply.receipt);
        book.queue.forEach((x) => remap(x.order));
        Object.values(book.drafts).forEach(remap);
      }
      book.history.unshift({
        id: item.localId || item.id,
        label: entryName(item),
        receipt: reply.receipt || '资料已更新',
        time: Date.now(),
      });
      book.history.length = Math.min(book.history.length, 100);
      book.queue = book.queue.filter((x) => x.id !== id);
      book.base = cloud;
      book.synced = Date.now();
    }
    await commitBook(book, project(book), () => {
      if (remap) Object.values(drafts).forEach(remap);
    });
  });
  safeRepaint();
}
async function sendItem(item) {
  const base = personal.book.base;
  // An interrupted write may already have committed. Always check its receipt first.
  if (item.sent) {
    const old = await api('/receipt/' + item.id);
    if (old.receipt || old.updated) return resolveItem(item.id, old);
  }
  const packet = {
    personal: true,
    device: personal.id,
    rev: base.rev,
    stamp: base.stamp,
    epoch: item.epoch,
    requestId: item.id,
    kind: item.kind,
  };
  if (item.kind === 'order')
    Object.assign(packet, { order: item.order, localId: item.localId, time: item.time });
  else if (item.kind === 'stock') packet.edit = item.edit;
  else packet.body = { [item.kind]: catalogRows(base.data, item) };
  if (!item.sent)
    await exclusive(async () => {
      const book = copyBook(),
        found = book.queue.find((x) => x.id === item.id);
      check(found && !found.error, '请重新核对待同步单');
      found.sent = true;
      await commitBook(book);
    });
  const reply = await api('/write', packet);
  await resolveItem(item.id, reply);
}
// A restored window can contain several tabs using the same device queue.
// Serialize the entire receipt / rebase / upload cycle across those tabs.
// Generation checks remain mandatory even with Web Locks (drafts and older clients).
async function followPeer() {
  const p = personal;
  if (!p || p.locked || p.error || busy) return false;
  if (pref(trustedKey + ':generation') === p.tag) return true;
  return exclusive(async () => {
    const row = await personalRow(p.name);
    if (!row) {
      endAccess();
      return false;
    }
    if (row.tag === p.tag) return true;
    const book = await readPersonal(row, p.name, p.id);
    if (p.locked || p.error || busy) return false;
    // Never replace an edit in progress, even if its debounce timer has not fired.
    if (p.lastDraft !== JSON.stringify(drafts)) {
      storageProblem(Error('另一页面'));
      return false;
    }
    for (const dialog of $$('dialog')) dialog._changed = true;
    p.book = book;
    p.tag = row.tag;
    p.key = row.key;
    p.lastDraft = JSON.stringify(book.drafts);
    Object.assign(drafts, structuredClone(book.drafts));
    acceptState({ ...book.base, data: project(book) });
    safeRepaint();
    paintSync();
    return true;
  });
}
async function drain() {
  const p = personal;
  if (!p || p.locked || p.sending || p.error) return;
  if (busy) {
    kick(500);
    return;
  }
  const run = async () => {
    if (await followPeer()) await syncOwner();
  };
  try {
    if (!navigator.locks) return await run();
    await navigator.locks.request('wenbin:sync:' + p.name, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        kick(600);
        return;
      }
      await run();
    });
  } catch (e) {
    storageProblem(e);
  }
}
async function syncOwner() {
  const p = personal;
  if (!p || p.sending || p.locked || p.error || !navigator.onLine || branchChanged) return;
  if (busy) {
    kick(500);
    return;
  }
  p.sending = true;
  let reschedule = 0;
  try {
    const head = await api('/revision');
    checkCloud(head);
    offlineMode = false;
    paintSync();
    // Recover a lost response before re-projecting that same event over a newer ledger.
    const first = p.book.queue.find((x) => !x.error);
    if (first?.sent) {
      try {
        const old = await api('/receipt/' + first.id);
        if ((old.receipt || old.updated) && old.epoch === first.epoch) await resolveItem(first.id, old);
      } catch (e) {
        if (e.status !== 409) throw e;
        await resolveItem(first.id, null, e.message);
      }
    }
    if (head.stamp !== p.book.base.stamp || head.epoch !== p.book.base.epoch) await reloadChanges();
    for (let i = 0; i < 40 && !p.error && !p.locked; i++) {
      const item = p.book.queue.find((x) => !x.error);
      if (!item) break;
      if (busy || !navigator.onLine) {
        reschedule = 600;
        break;
      }
      try {
        await sendItem(item);
      } catch (e) {
        if (e.status === 409 && e.message.includes('账本已更新')) {
          await reloadChanges();
          reschedule = 600;
          break;
        }
        if (e.status === 400 || e.status === 409 || e.status === 413) {
          await resolveItem(item.id, null, e.message);
        } else throw e;
      }
    }
    if (p.book.queue.some((x) => !x.error)) reschedule = reschedule || 200;
    p.backoff = 1000;
    p.lastChecked = Date.now();
    if (!p.book.queue.length && !cloudBusy && (p.nextBackup || 0) < Date.now()) {
      p.nextBackup = Date.now() + 3600000;
      autoBackup();
    }
    schedulePush();
  } catch (e) {
    if (p.locked) return;
    if (e.status === 403) {
      endAccess();
      return;
    }
    if (!p.error) {
      offlineMode = true;
      reschedule = p.backoff;
      p.backoff = Math.min(60000, p.backoff * 2);
    }
  } finally {
    p.sending = false;
    paintSync();
    if (reschedule && !p.locked && !p.error) kick(reschedule);
  }
}
function startPersonal() {
  const p = personal;
  for (const event of ['input', 'change', 'click', 'keydown'])
    document.addEventListener(event, scheduleDraft);
  window.addEventListener('pagehide', saveDraft);
  document.addEventListener('visibilitychange', () => (document.hidden ? saveDraft() : kick()));
  window.addEventListener('offline', () => {
    offlineMode = true;
    events?.close();
    events = null;
    paintSync();
  });
  window.addEventListener('online', () => {
    kick();
    if (!personal.ready) checkShell();
    p.nextBackup = 0;
  });
  window.addEventListener('storage', (e) => {
    if (e.key === trustedKey + ':generation' && e.newValue !== p.tag) kick(150);
    if (e.key === trustedKey && e.newValue !== p.name) {
      p.locked = true;
      location.reload();
    }
  });
  setInterval(() => {
    if (!document.hidden) {
      kick();
      if (refreshNeeded) safeRepaint();
    }
  }, 12000);
  kick();
  checkShell();
  paintSync();
}
async function checkShell() {
  if (!personal) return;
  const p = personal;
  const ok = await Promise.race([ensureShell(), new Promise((r) => setTimeout(() => r(false), 11000))]);
  if (!personal || personal !== p) return;
  personal.ready = !!ok;
  personal.shellError = !ok;
  if (ok) personal.persistent = await navigator.storage?.persist?.().catch(() => false);
  paintSync();
}
