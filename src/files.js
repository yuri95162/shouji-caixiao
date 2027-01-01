function download(name, content, type = 'application/json') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
const payload = (data = db) => ({
  app: '手机采销系统',
  // `version` is the JSON backup format version, independent from the app release.
  version: 3,
  book: mode,
  exportedAt: new Date().toISOString(),
  data,
});
const filename = () => dateKey() + '_' + clock(new Date()).replace(':', '') + pad(new Date().getSeconds());
function pickFile(accept, done) {
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = accept;
  el.onchange = async () => {
    const f = el.files[0];
    if (!f) return;
    try {
      const data = await f.arrayBuffer();
      let txt;
      try {
        txt = new TextDecoder('utf-8', { fatal: true }).decode(data);
      } catch {
        txt = new TextDecoder('gb18030', { fatal: true }).decode(data);
      }
      await done(txt);
    } catch (err) {
      notify(err instanceof SyntaxError ? '无法解析文件，请使用完整的 JSON 备份' : err.message, true);
    }
  };
  el.click();
}
const csvHeaders = {
  products: ['型号条形码', '品牌', '型号', '内存配置', '颜色'],
  contacts: ['单位名称', '首字母', '单位类型', '联系人', '联系电话', '详细地址', '使用次数'],
  stock: ['品牌', '型号', '内存', '颜色', '序列号', '成本价', '入库时间', '入库单号', '往来单位'],
  records: [
    '单号',
    '时间',
    '类型',
    '往来单位',
    '型号',
    '数量',
    '序列号',
    '单价',
    '单据明细金额（退货冲减）',
    '销售成本（退货冲减）',
    '毛利',
    '经办人',
    '备注',
  ],
  finance: ['日期', '单号', '往来单位', '类型', '型号', '净数量', '平均单价', '销售额', '销售成本', '毛利'],
};
function exportCSV(key, list, template = false, pending = false) {
  const rows = [csvHeaders[key]];
  for (const r of list) {
    if (key === 'products') rows.push([r.sku, r.brand, r.model, r.storage, r.color]);
    if (key === 'contacts') rows.push([r.name, r.initial, r.type, r.person, r.phone, r.address, r.useCount]);
    if (key === 'stock') {
      const p = prod(r.productId),
        a = record(r.inboundId);
      rows.push([
        p?.brand,
        p?.model || stockName(r),
        p?.storage,
        p?.color,
        r.sn,
        r.purchasePrice,
        stamp(a),
        a.id,
        a.supplier,
      ]);
    }
    if (key === 'records') {
      for (const it of r.items.length ? r.items : [null]) {
        const v = it ? cents(r.snPrices[it.sn]) : amount(r);
        rows.push([
          r.id,
          stamp(r),
          r.subtype,
          r.supplier || r.customer,
          it?.productInfo || '历史汇总',
          (it ? 1 : r.quantity) * (isReturn(r) ? -1 : 1),
          it?.sn,
          it ? yuan(v) : '',
          yuan(v * (isReturn(r) ? -1 : 1)),
          isSale(r)
            ? yuan(it ? cents(it.purchasePrice) * (isReturn(r) ? -1 : 1) : saleAmount(r) - profit(r))
            : '',
          isSale(r) ? yuan(it ? (v - cents(it.purchasePrice)) * (isReturn(r) ? -1 : 1) : profit(r)) : '',
          r.operator,
          r.remark,
        ]);
      }
    }
    if (key === 'finance')
      rows.push([
        stamp(r),
        r.id,
        r.customer || r.supplier,
        r.subtype,
        namesFor(r).join(' / '),
        r.quantity * (isReturn(r) ? -1 : 1),
        yuan(Math.round(amount(r) / r.quantity)),
        yuan(saleAmount(r)),
        yuan(saleAmount(r) - profit(r)),
        yuan(profit(r)),
      ]);
  }
  const cell = (v) => {
    const text = String(v ?? '');
    const prefix = typeof v === 'string' && (/^\s*[=+\-@＝＋－＠]/.test(text) || /^'/.test(text)) ? "'" : '';
    return '"' + prefix + text.replace(/"/g, '""') + '"';
  };
  download(
    (pending ? '本机待核_' : '') +
      (mode === 'demo' ? '演示_' : '') +
      meta[key][0] +
      (template ? '模板' : '') +
      '_' +
      filename() +
      '.csv',
    '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n'),
    'text/csv;charset=utf-8',
  );
}
actions.exportFile = () => {
  if (personal?.book.queue.length)
    return ask(
      '导出本机数据',
      '当前账本包含待处理记录，金额可能与云端不同。冲突单不计入本机合计。',
      '导出本机 CSV',
      () => {
        closeTop();
        exportCSV(page, listData(), false, true);
      },
    );
  exportCSV(page, listData());
};
actions.template = () => exportCSV(page, [], true);
function parseCSV(text) {
  const rows = [];
  let row = [],
    v = '',
    quoted = false,
    closed = false,
    line = 1;
  text = text.replace(/^\ufeff/, '');
  const invalid = () => {
    throw Error('CSV 第 ' + line + ' 行引号格式错误，请核对后重新导入');
  };
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          v += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        if (i === text.length) invalid();
        v += c;
        if (c === '\n') line++;
      }
    } else if (c === ',' || c === '\n' || c === '\r') {
      row.push(v.replace(/^'(?=\s*['=+\-@＝＋－＠])/, ''));
      v = '';
      closed = false;
      if (c !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
        line++;
      }
    } else if (closed) {
      if (!/\s/.test(c)) invalid();
    } else if (c === '"') {
      if (v) invalid();
      quoted = true;
    } else v += c;
  }
  check(rows.length > 1, 'CSV 没有数据行');
  rows[0] = rows[0].map(str);
  check(new Set(rows[0]).size === rows[0].length, 'CSV 表头有重复列');
  rows.forEach((r, i) => check(r.length === rows[0].length, 'CSV 第 ' + (i + 1) + ' 条记录列数不匹配'));
  return rows;
}
actions.importFile = () =>
  modal(
    '批量导入',
    '<p>使用 CSV 文件导入' +
      (page === 'products' ? '型号' : '往来单位') +
      '。支持 UTF-8 和 GB18030 编码，重复或无效的行将跳过。</p><p class="hint">列名按模板填写，导入前可预览统计。</p>',
    btn('template', '下载模板', 'download') + btn('readCSV', '选择文件', 'folder-open', 'primary'),
  );
actions.readCSV = () => {
  const key = page,
    model = key === 'products';
  pickFile('.csv', (text) => {
    const [head, ...rows] = parseCSV(text);
    const h = csvHeaders[key];
    check(
      (model ? h.slice(0, 4) : [h[0], h[2]]).every((k) => head.includes(k)),
      '表头不匹配，请使用对应的 CSV 模板',
    );
    check(head.length === new Set(head).size, 'CSV 有重复表头，请核对列名');
    const seen = new Set(db[key].map((x) => upper(model ? x.sku : x.name))),
      added = [],
      errors = [];
    rows.forEach((row, index) => {
      const v = (i) => str(row[head.indexOf(h[i])]);
      const o = model
        ? { sku: upper(v(0)), brand: v(1), model: v(2), storage: v(3), color: v(4) }
        : {
            name: v(0),
            initial: upper(v(1)),
            type: v(2) || '供应商',
            person: v(3),
            phone: v(4),
            address: v(5),
            useCount: Math.max(0, parseInt(v(6)) || 0),
          };
      const limits = model
        ? { sku: 50, brand: 80, model: 80, storage: 80, color: 80 }
        : { name: 120, initial: 120, person: 60, phone: 40, address: 300 };
      for (const [k, n] of Object.entries(limits))
        check(
          o[k].length <= n,
          'CSV 第 ' + (index + 2) + ' 行「' + h[Object.keys(o).indexOf(k)] + '」超过 ' + n + ' 字符',
        );
      const id = model ? o.sku : upper(o.name);
      if (
        !id ||
        seen.has(id) ||
        (model ? !validSKU(id) || !o.brand || !o.model || !o.storage : !['客户', '供应商'].includes(o.type))
      )
        errors.push(index + 2);
      else {
        added.push({ ...o, id: uid() });
        seen.add(id);
      }
    });
    check(added.length, '没有可导入的新数据，请检查格式和重复项');
    const estimate = new Blob([JSON.stringify({ ...db, [key]: db[key].concat(added) })]).size;
    check(estimate < ledgerLimit * 1048576, '导入后预计超过 ' + ledgerLimit + ' MiB，请分批整理或调整容量');
    ask(
      '核对导入内容',
      '<p>新增 ' +
        added.length +
        ' 条，跳过 ' +
        errors.length +
        ' 条。</p>' +
        (errors.length ? '<p>跳过行号（最多显示 20 行） ' + errors.slice(0, 20).join('、') + '</p>' : '') +
        '<p class="hint">' +
        added
          .slice(0, 5)
          .map((x) => esc(model ? productName(x) : x.name))
          .join('、') +
        '</p>',
      '确认导入',
      () =>
        commit(
          key,
          (d) => {
            for (const item of added) d[key].push(item);
          },
          '已导入 ' + added.length + ' 条',
        ),
    );
  });
};
const pref = (key, fallback = '') => {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};
const prefJSON = (key) => {
  try {
    return JSON.parse(pref(key)) || {};
  } catch {
    return {};
  }
};
const backupKey = () => dataKey() + ':export';
actions.backupFile = async () => {
  check(!personal?.book.queue.length, '请先同步或处理冲突，再导出正式备份。待处理记录可单独留底。');
  const snapshot = await api('/state');
  check(snapshot.user.name === user.name && snapshot.user.admin, '账号已变化，请刷新页面');
  download(
    '手机采销系统_' + (mode === 'demo' ? '演示' : '正式') + '_' + filename() + '.json',
    JSON.stringify(payload(snapshot.data), null, 2),
  );
  try {
    localStorage.setItem(backupKey(), dateKey());
  } catch {}
  chrome();
  notify('已发起下载，请确认文件已保存');
};
function previewRestore(raw, target) {
  let result;
  try {
    result = normalizeBackup(raw);
  } catch (e) {
    if (e instanceof TypeError || e instanceof RangeError) throw Error('备份字段格式错误，请核对文件');
    throw e;
  }
  const d = result.data;
  check(
    d.settings.lastOrderNumber <= MAX_IMPORT_SEQUENCE - 1000000 ||
      d.settings.lastOrderNumber <= db.settings.lastOrderNumber,
    '备份单号接近编号上限，请核对历史单号后再恢复',
  );
  check(!(raw.book === 'demo' && target === 'live'), '演示账本备份只能恢复到演示账本');
  check(!(target === 'demo' && raw.book !== 'demo'), '请点击「恢复正式账本」导入业务数据');
  ask(
    '核对备份文件',
    kv([
      ['恢复目标', target === 'live' ? '正式账本' : '演示账本'],
      ['文件版本', esc(raw.version || '旧版')],
      ['备份单号计数', d.settings.lastOrderNumber],
      ['恢复后下一序号', Math.max(d.settings.lastOrderNumber, db.settings.lastOrderNumber) + 1],
      ['在库设备', indexData(d).stock.length + ' 台'],
      ['单据数量', d.records.length + ' 笔'],
      ['商品型号', d.products.length + ' 款'],
      ['往来单位', d.contacts.length + ' 家'],
    ]) +
      (d.settings.lastOrderNumber > db.settings.lastOrderNumber + 100000
        ? '<p class="down">备份单号跨度较大，请核准历史最高单号。恢复后不能自动调低。</p>'
        : '') +
      result.notes.map((note) => '<p class="warn">' + esc(note) + '</p>').join('') +
      '<p class="down">恢复将覆盖目标账本并清空未提交的开单内容。请先导出原数据。</p>',
    '覆盖并恢复',
    () =>
      saveCloud({ kind: 'restore', version: raw.version, book: raw.book, body: d }, () => {
        drafts.in = newDraft('in');
        drafts.out = newDraft('out');
        page = 'home';
        return '已恢复账本';
      }),
    true,
  );
}
function pickRestore(target) {
  pickFile('.json', (text) => {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      throw Error('备份文件不是有效的 JSON，请检查文件是否完整');
    }
    previewRestore(raw, target);
  });
}
actions.restore = () => pickRestore(mode);
const cloudKey = () => dataKey() + ':dav';
const cloudSettings = () => {
  const saved = prefJSON(cloudKey());
  return {
    url: 'https://dav.jianguoyun.com/dav',
    dir: mode === 'demo' ? 'wenbin-demo' : 'wenbin-caixiao',
    ...saved,
  };
};
function renderBackup() {
  const s = cloudSettings();
  return (
    titleRow('', badge(mode === 'demo' ? '演示账本' : '正式账本')) +
    '<div class="backup-layout"><div><section class="card padded"><h2>本地备份</h2><p>服务器每 24 小时备份一次数据库，请在 NAS 检查备份文件。手动导出保存当前账本的型号、往来单位、库存、单据和经办人。备份文件不包含云端密码。</p>' +
    '<p class="hint">上次发起导出　' +
    esc(pref(backupKey(), '暂无')) +
    '</p><div class="row-actions">' +
    btn('backupFile', '导出备份', 'download', 'primary') +
    btn('restore', '从文件恢复', 'folder-input') +
    btn('priors', '覆盖前快照', 'history') +
    '</div></section>' +
    '<section class="card padded"><h2>从旧版迁移</h2><p>在原浏览器打开 V2 或 V3，导出 JSON 备份，再将文件恢复到正式账本。请先保留原文件。</p>' +
    btn('restoreLive', '恢复正式账本', 'archive-restore') +
    '</section><section class="card padded"><h2>云端文件</h2><p class="hint" id="cloudLast">上次成功备份　' +
    esc(s.last || '暂无') +
    '</p>' +
    btn('cloudList', '刷新列表', 'refresh-cw') +
    '<div id="cloudFiles"></div></section></div>' +
    '<section class="card padded"><h2>坚果云 · WebDAV</h2><p>请使用第三方应用密码。跨域受限时，仅使用自己信任的 HTTPS 中转服务，代理可读取账号、密码和备份内容。</p>' +
    field('服务器地址', 'cloudUrl', s.url) +
    field('备份目录', 'cloudDir', s.dir) +
    field('账号', 'cloudUser', s.user, '坚果云登录邮箱') +
    field('应用密码', 'cloudPass', s.remember ? s.pass : '', '请输入应用密码', 'type="password"') +
    field('中转代理地址（可选）', 'cloudProxy', s.proxy, 'https://…') +
    '<label class="check"><input type="checkbox" id="remember" ' +
    (s.remember ? 'checked' : '') +
    '>在此浏览器保存应用密码（明文）</label><label class="check"><input type="checkbox" id="auto" ' +
    (s.auto ? 'checked' : '') +
    '>每日首次打开此账本时自动备份</label><div class="row-actions">' +
    btn('cloudSave', '保存配置') +
    btn('cloudTest', '测试连接') +
    btn('cloudBackup', '立即备份', 'cloud-upload', 'primary') +
    '</div><p id="cloudLog" role="status"></p><details><summary>代理配置说明</summary><p>坚果云通常需要中转服务。沿用 V2 的代理参数格式，仅建议使用限制了目标地址的私有代理。旧版密码不会自动读取，请重新配置。</p><p>如使用自己的 Cloudflare Worker，可下载限坚果云的中转脚本。设置 APP_ORIGIN 为应用的 HTTPS 源地址，DAV_DIR 为单层备份目录（英文、数字、短横线或下划线）。本地文件没有 HTTPS 源地址，不能使用该模板。</p>' +
    btn('workerFile', '下载中转脚本', 'download') +
    '</details></section></div>'
  );
}
let cloudBusy = false;
function readCloud() {
  return {
    url: value('cloudUrl').replace(/\/+$/, ''),
    dir: value('cloudDir').replace(/^\/+|\/+$/g, ''),
    user: value('cloudUser'),
    pass: $('#cloudPass').value,
    proxy: value('cloudProxy').replace(/\/+$/, ''),
    remember: $('#remember').checked,
    auto: $('#auto').checked,
  };
}
function validateCloud(s) {
  const url = (u) => {
    const a = new URL(u);
    check(
      a.protocol === 'https:' && !a.username && !a.password && !a.search && !a.hash,
      '请使用无查询参数的 HTTPS 地址',
    );
  };
  url(s.url);
  if (s.proxy) url(s.proxy);
  check(s.dir && s.dir.split('/').every((seg) => seg && seg !== '.' && seg !== '..'), '备份目录无效');
  check(s.user && s.pass, '请填写账号和应用密码');
}
actions.cloudSave = () => {
  const s = readCloud();
  check(!s.auto || s.remember, '自动备份需要保存应用密码');
  if (s.auto || s.remember) validateCloud(s);

  if (!s.remember) delete s.pass;
  const prev = cloudSettings();
  const same = ['url', 'dir', 'user', 'proxy'].every((k) => str(s[k]) === str(prev[k]));
  localStorage.setItem(
    cloudKey(),
    JSON.stringify({ ...s, last: same ? prev.last : '', day: same ? prev.day : '' }),
  );
  notify('已保存云端配置');
};
function cloudNote(msg) {
  const out = $('#cloudLog');
  if (out) out.textContent = msg;
}
async function cloudTask(task, file, auto = false) {
  if (cloudBusy) return;
  check(!offlineMode, '云端备份和恢复需要联网');
  cloudBusy = true;
  try {
    const s = auto ? cloudSettings() : readCloud();
    validateCloud(s);
    cloudNote('正在连接…');
    const req = async (method, name = '', body, depth = '0') => {
      const target =
        s.url + '/' + s.dir.split('/').map(encodeURIComponent).join('/') + '/' + encodeURIComponent(name);
      const url = s.proxy ? s.proxy + '/?url=' + encodeURIComponent(target) : target;
      const headers = {
        Authorization:
          'Basic ' +
          btoa(
            Array.from(new TextEncoder().encode(s.user + ':' + s.pass), (x) => String.fromCharCode(x)).join(
              '',
            ),
          ),
      };
      if (method === 'PROPFIND') headers.Depth = depth;
      if (body) headers['Content-Type'] = 'application/json';
      const abort = new AbortController(),
        timer = setTimeout(() => abort.abort(), 20000);
      try {
        return await fetch(url, {
          method,
          body,
          headers,
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          signal: abort.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };
    const ok = (r) =>
      check(r.ok, r.status === 401 ? '账号或应用密码错误' : '云端请求失败（HTTP ' + r.status + '）');
    const safe = (name) => /^[^/\\\x00-\x1f]+\.json$/i.test(name);
    if (task === 'restore') {
      check(safe(file), '文件名无效');
      const r = await req('GET', file);
      ok(r);
      previewRestore(await r.json(), mode);
      cloudNote('已读取云端备份');
      return;
    }
    const root = await req('PROPFIND', '', undefined, task === 'list' ? '1' : '0');
    if (root.status === 404 && task === 'backup') {
      const created = await req('MKCOL');
      ok([405, 409].includes(created.status) ? await req('PROPFIND') : created);
    } else ok(root);
    let msg = '连接成功，备份目录可访问';
    if (task === 'list') {
      const xml = new DOMParser().parseFromString(await root.text(), 'application/xml');
      check(!xml.querySelector('parsererror'), '列表格式错误');
      const names = [...xml.getElementsByTagNameNS('DAV:', 'href')]
        .map((e) => decodeURIComponent(e.textContent.split('/').pop()))
        .filter(safe)
        .sort()
        .reverse();
      if ($('#cloudFiles'))
        $('#cloudFiles').innerHTML =
          names.map((n) => choice('cloudRestore', n, 'file-json', n, '查看并恢复')).join('') ||
          '<p>暂无备份</p>';
      msg = '找到 ' + names.length + ' 个备份';
    }
    if (task === 'backup') {
      check(!personal?.book.queue.length, '请先同步本机记录再备份');
      const current = await api('/state');
      check(current.user.name === user.name && current.user.admin, '账号已变化，请刷新页面');
      const body = JSON.stringify(payload(current.data)),
        name = 'shouji-caixiao-backup-' + filename() + '-' + Date.now() + '.json';
      ok(await req('PUT', name, body));
      try {
        ok(await req('PUT', 'latest.json', body));
      } catch {
        throw Error('备份文件已上传，但最新索引 latest.json 更新失败');
      }
      const stored = cloudSettings();
      if (['url', 'dir', 'user', 'proxy'].every((k) => str(s[k]) === str(stored[k]))) {
        localStorage.setItem(
          cloudKey(),
          JSON.stringify({ ...stored, last: new Date().toLocaleString('zh-CN'), day: dateKey() }),
        );
      }
      msg = '云端备份成功';
      if ($('#cloudLast')) $('#cloudLast').textContent = '上次成功备份　' + (cloudSettings().last || '暂无');
    }
    cloudNote(msg);
    notify(msg);
  } catch (e) {
    const msg = e instanceof TypeError ? '请检查 HTTPS 地址、网络和跨域代理配置' : e.message;
    cloudNote(msg);
    notify((auto ? '自动备份失败，' : '') + msg, true);
  } finally {
    cloudBusy = false;
  }
}
actions.cloudTest = () => cloudTask('test');
actions.cloudList = () => cloudTask('list');
actions.cloudBackup = () => cloudTask('backup');
actions.cloudRestore = (file) => cloudTask('restore', file);

actions.workerFile = () => download('shouji-caixiao-worker.js', WORKER_SOURCE, 'text/javascript');

actions.priors = async () => {
  const rows = await api('/prior');
  modal(
    '覆盖前快照',
    '<p>仅在覆盖恢复前生成，新快照保留最近 5 份。点击预览，确认后覆盖当前账本。</p>' +
      (rows
        .map((x) =>
          choice(
            'prior',
            x.rev,
            'history',
            '版本 ' + x.rev + ' · ' + x.count + ' 笔',
            new Date(x.at).toLocaleString('zh-CN'),
          ),
        )
        .join('') || '<p>暂无快照</p>'),
  );
};
actions.prior = async (rev) =>
  previewRestore({ data: await api('/prior/' + rev), book: 'live', version: 3 }, 'live');
function autoBackup() {
  if (personal?.book.queue.length || !user?.admin || !navigator.onLine || cloudBusy || offlineMode) return;
  const c = cloudSettings();
  if (c.auto && c.remember && c.pass && c.day !== dateKey()) cloudTask('backup', '', true);
}
