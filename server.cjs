'use strict';
const express = require('express'),
  { rateLimit, ipKeyGenerator } = require('express-rate-limit'),
  { Pool } = require('pg');
const crypto = require('node:crypto'),
  scrypt = require('node:util').promisify(crypto.scrypt);
const {
  MAX_SEQUENCE,
  MAX_IMPORT_SEQUENCE,
  fresh,
  normalizeBackup,
  createRecord,
  byId,
  indexData,
  correctStock,
  priceValue,
} = require('./src/core.js');
const pool = new Pool({
    connectionTimeoutMillis: 5000,
    statement_timeout: 18000,
    idle_in_transaction_session_timeout: 20000,
  }),
  app = express();
pool.on('error', (err) => console.error('PostgreSQL connection interrupted', err.code));
function configNumber(value, max, label) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw Error(label + ' 配置无效');
  return Number(value);
}
const port = configNumber(process.env.PORT ?? '3000', 65535, 'PORT');
const cap = configNumber(process.env.MAX_LEDGER_MB ?? '20', 64, 'MAX_LEDGER_MB');
if (process.env.TRUSTED_PROXIES) app.set('trust proxy', process.env.TRUSTED_PROXIES);
const origin = new URL(process.env.APP_ORIGIN).origin;
const secure = origin.startsWith('https://');
if (!secure && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
  throw Error('APP_ORIGIN 需要 HTTPS');
const cookie = secure ? '__Host-wb' : 'wb';
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
function insist(ok, message = '请求无效', status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
async function digest(password, salt = crypto.randomBytes(16).toString('hex')) {
  insist(
    typeof password === 'string' && password.length >= 12 && password.length <= 128,
    '密码需为 12 至 128 个字符',
  );
  return (
    salt + ':' + (await scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 })).toString('hex')
  );
}
async function transaction(fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const result = await fn(c);
    await c.query('commit');
    return result;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}
const audit = (c, name, event) => c.query('INSERT INTO audit(actor,event) VALUES($1,$2)', [name, event]);
// Bind a receipt to the actual committed document, independently of JSONB key order.
const canonical = (v) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
function verifyReceipt(x, body) {
  const doc = byId(body.records, x.receipt);
  insist(
    doc && x.document_hash && hash(canonical(doc)) === x.document_hash,
    '历史回执与当前账本不一致或无法验证，请保留待同步单并联系管理员核对备份',
    409,
  );
}
// Independent, durable high-water mark. A rolled-back transaction may leave a gap, never a duplicate.
const fs = require('node:fs'),
  path = require('node:path');
const guardDir = process.env.SEQUENCE_DIR;
const guardFile = guardDir && path.join(guardDir, 'last-issued');
function readFloor() {
  if (!guardFile) return 0;
  if (!fs.existsSync(guardFile)) throw Error('独立单号文件缺失，暂停开单');
  const value = fs.readFileSync(guardFile, 'utf8').trim();
  if (!/^\d+$/.test(value) || Number(value) >= MAX_SEQUENCE) throw Error('独立单号记录异常');
  return Number(value);
}
function reserve(n) {
  if (!guardFile) return;
  if (!Number.isSafeInteger(n) || n < 0 || n >= MAX_SEQUENCE) throw Error('请核对历史最高单号');
  const temp = guardFile + '.tmp';
  fs.writeFileSync(temp, String(n), { mode: 0o600, flush: true });
  fs.renameSync(temp, guardFile);
  const fd = fs.openSync(guardDir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
async function init() {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS write_receipts(actor text,request_id text, fingerprint text not null, receipt text, at timestamptz default now(),primary key(actor,request_id))',
  );

  await pool.query(
    'CREATE TABLE IF NOT EXISTS users(name text primary key, secret text not null, admin boolean default false, enabled boolean default true); CREATE TABLE IF NOT EXISTS sessions(token text primary key, username text references users(name), expires timestamptz not null); CREATE TABLE IF NOT EXISTS ledger(id integer primary key, rev int default 0, body jsonb not null); CREATE TABLE IF NOT EXISTS audit(id bigserial primary key, actor text, event text, at timestamptz default now()); CREATE TABLE IF NOT EXISTS prior(rev int primary key, body jsonb not null, at timestamptz default now())',
  );
  await pool.query('alter table write_receipts add column if not exists document_hash text');
  await pool.query('alter table ledger add column if not exists stamp uuid default gen_random_uuid()');
  await pool.query(`alter table ledger add column if not exists epoch uuid default gen_random_uuid();
    alter table write_receipts add column if not exists source_device text;
    alter table write_receipts add column if not exists origin_epoch uuid;
    alter table sessions add column if not exists device text;
    alter table sessions add column if not exists label text;
    create table if not exists ledger_updates(rev int primary key, previous uuid not null, stamp uuid not null, patch jsonb not null)`);
  await pool.query('alter table prior add column if not exists managed boolean default false');
  if (!(await pool.query('select 1 from users where admin')).rowCount) {
    await pool.query("insert into users(name,secret,admin) values('admin',$1,true) on conflict do nothing", [
      await digest(process.env.ADMIN_PASSWORD),
    ]);
  }
  await pool.query('insert into ledger(id,body) values(1,$1) on conflict do nothing', [fresh()]);
  if (guardDir)
    await transaction(async (c) => {
      const { body, rev } = (await c.query('select * from ledger where id=1 for update')).rows[0];
      fs.mkdirSync(guardDir, { recursive: true });
      const n = body.settings.lastOrderNumber;
      const given = process.env.LAST_ISSUED;
      const floor =
        given && given !== '0' ? configNumber(given, MAX_IMPORT_SEQUENCE - 1000000, 'LAST_ISSUED') : 0;
      if (!fs.existsSync(guardFile)) {
        if (rev && !given)
          throw Error('首次接入已有账本，请核对历史已发最高号并设置 LAST_ISSUED（无单据填 0）');
        reserve(Math.max(n, floor));
      }
      const highest = Math.max(readFloor(), n, floor);
      if (highest > n) {
        body.settings.lastOrderNumber = highest;
        await c.query(
          'update ledger set body=$1,rev=rev+1,stamp=gen_random_uuid(),epoch=gen_random_uuid() where id=1',
          [body],
        );
        await c.query('delete from sessions');
        await audit(c, 'system', '灾备续号至 ' + highest + '，已注销全部会话');
      }
      reserve(highest);
    });
}
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    'Permissions-Policy': 'camera=(self), microphone=()',
  });
  if (req.method !== 'GET')
    insist(
      req.headers.origin === origin && req.is('application/json') && req.get('X-WB') === '4',
      '请检查 APP_ORIGIN 与访问地址',
      403,
    );
  next();
});
app.get('/health', async (req, res) => {
  await pool.query('select 1');
  res.send('ok');
});
app.use(express.static(require('node:path').join(__dirname, 'web')));
app.use('/api/login', express.json({ limit: '4kb' }));
const ipKey = (req) => ipKeyGenerator(req.ip);
const accountKey = (req) => JSON.stringify([ipKey(req), req.body.name.trim().toLowerCase()]);
const accountLimit = rateLimit({
  windowMs: 600000,
  limit: 10,
  keyGenerator: accountKey,
  skipSuccessfulRequests: true,
  message: { error: '当前账号尝试次数过多，请稍后重试' },
});
app.post(
  '/api/login',
  rateLimit({
    windowMs: 60000,
    limit: 90,
    keyGenerator: ipKey,
    message: { error: '登录请求过于频繁，请稍后重试' },
  }),
  (req, res, next) => {
    insist(
      typeof req.body?.name === 'string' &&
        req.body.name.length <= 40 &&
        typeof req.body.password === 'string' &&
        req.body.password.length >= 12 &&
        req.body.password.length <= 128,
      '请检查账号和密码长度',
    );
    next();
  },
  accountLimit,
  async (req, res) => {
    const { name, password } = req.body;
    insist(typeof name === 'string' && name.length <= 40);
    const u = (await pool.query('select * from users where name=$1', [name])).rows[0];
    const key = await digest(password, u?.secret.split(':')[0]);
    insist(
      u?.enabled && crypto.timingSafeEqual(Buffer.from(u.secret), Buffer.from(key)),
      '账号或密码错误',
      401,
    );
    const device =
      u.admin && typeof req.body.device === 'string' && /^[a-f0-9-]{36}$/.test(req.body.device)
        ? req.body.device
        : null;
    const label = device ? String(req.body.label || '私人设备').slice(0, 48) : null;
    const duration = device ? 30 * 86400000 : 43200000;
    const token = crypto.randomBytes(32).toString('hex');
    await transaction(async (c) => {
      insist(
        (await c.query('select 1 from users where name=$1 and enabled and secret=$2 for share', [name, key]))
          .rowCount,
        '账号已变更',
        401,
      );
      await c.query('delete from sessions where expires<now() and username=$1', [name]);
      if (device) await c.query('delete from sessions where device=$1 and username=$2', [device, name]);
      const result = await c.query(
        "insert into sessions(token,username,expires,device,label) select $1,name,now()+$4::int * interval '1 second',$5,$6 from users where name=$2 and enabled and secret=$3",
        [hash(token), name, key, duration / 1000, device, label],
      );
      insist(result.rowCount, '账号已变更', 401);
      await audit(c, name, '登录');
    });
    await accountLimit.resetKey(accountKey(req));
    res
      .cookie(cookie, token, { httpOnly: true, sameSite: 'strict', secure, maxAge: duration })
      .json({ ok: true, device });
  },
);
app.use('/api', async (req, res, next) => {
  req.token = hash(
    (req.headers.cookie || '')
      .split(/;\s*/)
      .find((x) => x.startsWith(cookie + '='))
      ?.split('=')[1] || '',
  );
  req.user = (
    await pool.query(
      'select name,admin,device from sessions join users on username=name where token=$1 and expires>now() and enabled',
      [req.token],
    )
  ).rows[0];
  insist(req.user, '请重新登录', 401);
  next();
});
app.use('/api', express.json({ limit: cap + 4 + 'mb' }));
app.use('/api', (req, res, next) => {
  if (req.method === 'POST') insist(req.body.actor === req.user.name, '登录身份已变化，请刷新', 409);
  next();
});
// Events carry no customer data. Every actual read still verifies a live session.
const streams = new Set();
app.get('/api/events', (req, res) => {
  insist(req.user.admin && req.user.device, '请先登录私人设备', 403);
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store' });
  res.write(': connected\n\n');
  streams.add(res);
  const keep = setInterval(() => res.write(': alive\n\n'), 20000);
  const renew = setTimeout(() => res.end(), 300000);
  res.on('close', () => {
    clearInterval(keep);
    clearTimeout(renew);
    streams.delete(res);
  });
});
app.get('/api/devices', async (req, res) => {
  insist(req.user.admin, '权限不足', 403);
  const result = await pool.query(
    'select device,label,expires,token=$2 as current from sessions where username=$1 and expires>now() and device is not null order by expires desc',
    [req.user.name, req.token],
  );
  res.json(result.rows);
});
app.post('/api/revoke', async (req, res) => {
  insist(
    req.user.admin && typeof req.body.device === 'string' && req.body.device !== req.user.device,
    '请从其他设备退出',
    403,
  );
  await transaction(async (c) => {
    const r = await c.query('delete from sessions where username=$1 and device=$2 returning label', [
      req.user.name,
      req.body.device,
    ]);
    if (r.rowCount) await audit(c, req.user.name, '撤销设备授权 · ' + r.rows[0].label);
  });
  res.json({ ok: true });
});
app.post('/api/logout', async (req, res) => {
  await pool.query('delete from sessions where token=$1', [req.token]);
  res.clearCookie(cookie, { secure, httpOnly: true, sameSite: 'strict' }).json({ ok: true });
});
function snapshot(user, { rev, stamp, epoch, body: d }) {
  const data = user.admin
    ? d
    : {
        products: d.products,
        inventory: indexData(d).stock.map(({ id, productId, sn, status }) => ({
          id,
          productId,
          sn,
          status,
        })),
        contacts: d.contacts.map(({ id, name, type, initial }) => ({ id, name, type, initial })),
        records: [],
        settings: {},
      };
  data.settings.operator = user.name;
  return {
    user,
    rev,
    stamp,
    epoch,
    data,
    ...(user.admin ? { bytes: Buffer.byteLength(JSON.stringify(d)), cap } : {}),
  };
}
app.get('/api/receipt/:id', async (req, res) => {
  const x = (
    await pool.query(
      'select r.receipt,r.document_hash,r.source_device,r.origin_epoch,l.rev,l.stamp,l.epoch,l.body from write_receipts r cross join ledger l where l.id=1 and r.actor=$1 and r.request_id=$2',
      [req.user.name, req.params.id],
    )
  ).rows[0];
  if (!x) return res.json({ receipt: null });
  if (x.source_device) {
    insist(
      x.source_device === req.user.device && x.origin_epoch === x.epoch,
      '该回执所属设备或账本已变化，请人工核对',
      409,
    );
    if (!x.receipt) return res.json({ updated: true, ...snapshot(req.user, x) });
  }
  verifyReceipt(x, x.body);
  res.json({ receipt: x.receipt, ...snapshot(req.user, x) });
});
app.get('/api/revision', async (req, res) => {
  const row = (await pool.query('select rev,stamp,epoch from ledger where id=1')).rows[0];
  res.json({ user: req.user, rev: row.rev, stamp: row.stamp, epoch: row.epoch });
});
app.get('/api/state', async (req, res) => {
  const row = (
    await pool.query(
      'select rev,stamp,epoch,case when rev=$1 and stamp::text=$2 then null else body end as body from ledger where id=1',
      [Number(req.query.rev) || (req.query.rev === '0' ? 0 : -1), req.query.stamp || ''],
    )
  ).rows[0];
  res.json(row.body ? snapshot(req.user, row) : { user: req.user, rev: row.rev });
});
// Only contiguous journal segments can be applied. Any gap, edit or restore uses a full snapshot.
app.get('/api/changes', async (req, res) => {
  insist(req.user.admin && req.user.device, '请重新登录私人设备', 403);
  const rev = Number(req.query.rev);
  insist(Number.isInteger(rev) && rev >= 0 && rev <= 2147483647);
  const head = (await pool.query('select rev,stamp,epoch from ledger where id=1')).rows[0];
  if (head.rev >= rev && head.rev - rev <= 50 && head.epoch === req.query.epoch) {
    const trail = (
      await pool.query('select * from ledger_updates where rev>$1 and rev<=$2 order by rev', [rev, head.rev])
    ).rows;
    let stamp = req.query.stamp;
    if (
      trail.length === head.rev - rev &&
      trail.every((x) => {
        if (x.previous !== stamp) return false;
        stamp = x.stamp;
        return true;
      }) &&
      stamp === head.stamp
    )
      return res.json({ ...head, user: req.user, cap, patches: trail.map((x) => x.patch) });
  }
  res.json(snapshot(req.user, (await pool.query('select * from ledger where id=1')).rows[0]));
});
app.post('/api/write', async (req, res) => {
  const { name, admin } = req.user,
    { rev, kind, order, body } = req.body;
  const result = await transaction(async (c) => {
    const row = (await c.query('select * from ledger where id=1 for update')).rows[0];
    // Team and password changes always lock the user before its sessions.
    insist(
      (await c.query('select 1 from users where name=$1 and enabled for share', [name])).rowCount,
      '请重新登录',
      401,
    );

    insist(
      (
        await c.query(
          'select 1 from sessions where token=$1 and username=$2 and expires>clock_timestamp() for share',
          [req.token, name],
        )
      ).rowCount,
      '请重新登录',
      401,
    );
    const personal = req.body.personal === true;
    if (personal) {
      insist(admin && req.user.device && req.body.device === req.user.device, '私人设备授权已更改', 403);
      insist(row.epoch === req.body.epoch, '云端已恢复备份，请人工核对本机流水', 409);
      insist(typeof req.body.requestId === 'string' && typeof req.body.stamp === 'string');
    }
    const requestId = req.body.requestId;
    let fingerprint;
    if (requestId !== undefined) {
      insist(typeof requestId === 'string' && /^[a-z0-9_-]{12,80}$/i.test(requestId));
      fingerprint = hash(JSON.stringify(req.body));
      const seen = (
        await c.query(
          'select fingerprint,receipt,document_hash from write_receipts where actor=$1 and request_id=$2',
          [name, requestId],
        )
      ).rows[0];
      if (seen) {
        insist(seen.fingerprint === fingerprint, '提交内容已变化，请重新核对', 409);
        if (seen.receipt) verifyReceipt(seen, row.body);
        return { ...snapshot(req.user, row), receipt: seen.receipt, replayed: true };
      }
    }
    insist(
      row.rev === rev && (req.body.stamp === undefined || req.body.stamp === row.stamp),
      '账本已更新，请同步核对。此前若断线，请先查单。',
      409,
    );
    let d = row.body,
      event,
      receipt;
    const floor = readFloor();
    d.settings.lastOrderNumber = Math.max(d.settings.lastOrderNumber, floor);
    d.settings.operator = name;
    if (kind === 'order') {
      insist(order && typeof order === 'object' && !Array.isArray(order), '单据格式无效');
      const { side, subtype, lines, contactId, remark } = order;
      insist(['number', 'string'].includes(typeof contactId), '请选择往来单位');
      insist(['in', 'out'].includes(side) && Array.isArray(lines) && lines.length, '单据明细格式无效');
      insist(lines.length <= 1000, '单笔单据最多 1000 台设备，请分单录入');
      insist(typeof remark === 'string' && remark.length <= 500, '备注最多 500 字');
      insist(admin || subtype === (side === 'in' ? '采购入库' : '销售出库'), '权限不足', 403);
      const idx = indexData(d);
      const safe = lines.map((l) => {
        insist(l && typeof l.sn === 'string' && typeof l.price === 'string', '单据明细格式无效');
        const x = idx.available.get(l.sn.trim().toUpperCase());
        if (subtype === '退货入库')
          insist(['string', 'number'].includes(typeof l.originalId), '退货缺少原销售单号');
        if (side === 'out') insist(x && x.id === l.stockId, '库存已变更');
        const p = idx.products.get(String(l.productId));
        if (side === 'in' && subtype !== '退货入库') insist(p && p.id === l.productId, '型号无效');
        return {
          sn: l.sn,
          price: l.price,
          stockId: l.stockId,
          productId: x?.productId ?? idx.history.get(l.sn.trim().toUpperCase())?.productId ?? l.productId,
          purchasePrice: x?.purchasePrice,
          originalId: side === 'in' && subtype === '退货入库' ? String(l.originalId) : undefined,
        };
      });
      let r;
      try {
        if (personal) {
          insist(
            /^L[A-Z0-9]{8}-[0-9]{5,12}$/.test(req.body.localId) &&
              req.body.localId.startsWith('L' + req.user.device.slice(0, 8).toUpperCase() + '-'),
            '本机流水号无效',
          );
          insist(!d.records.some((x) => x.localId === req.body.localId), '本机流水号已存在，请核对');
          insist(
            Number.isSafeInteger(req.body.time) &&
              req.body.time > 946684800000 &&
              req.body.time <= Date.now() + 300000,
            '设备时间异常，请核对日期与时区',
          );
        }
        r = createRecord(
          d,
          side,
          subtype,
          byId(d.contacts, contactId),
          safe,
          remark,
          personal ? new Date(req.body.time) : new Date(),
        );
        if (personal) {
          r.localId = req.body.localId;
          r.confirmedAt = new Date().toISOString();
        }
      } catch (e) {
        throw Object.assign(e, { status: 400 });
      }
      receipt = r.id;
      event =
        subtype +
        ' ' +
        r.id +
        ' · ' +
        r.quantity +
        ' 台 · ' +
        (r.supplier || r.customer) +
        ' ¥' +
        (r.totalSale ?? r.totalCost);
    } else {
      insist(admin, '权限不足', 403);

      if (kind === 'stock') {
        const edit = req.body.edit;
        insist(edit && ['number', 'string'].includes(typeof edit.id), '库存操作已更新，请刷新页面');
        const x = byId(d.inventory, edit.id);
        insist(x?.status === '在库', '只能更正在库设备');
        const before = x.sn + ' ¥' + x.purchasePrice + ' · ' + x.inboundId;
        try {
          if (edit.remove === true) {
            correctStock(d, x.id);
            event = '移除库存 ' + before;
          } else {
            insist(typeof edit.sn === 'string' && typeof edit.cost === 'string', '请填写完整的序列号和成本');
            correctStock(d, x.id, edit.sn.trim().toUpperCase(), priceValue(edit.cost, true));
            event = '更正库存 ' + before + ' → ' + x.sn + ' ¥' + x.purchasePrice;
          }
        } catch (e) {
          insist(false, e.message);
        }
      } else if (kind === 'restore') {
        const prior = d;
        try {
          d = normalizeBackup({ data: body, version: req.body.version, book: req.body.book }).data;
        } catch (e) {
          insist(
            false,
            '恢复失败，' +
              (e instanceof TypeError || e instanceof RangeError ? '备份字段格式错误' : e.message),
          );
        }
        insist(
          d.settings.lastOrderNumber <= MAX_IMPORT_SEQUENCE - 1000000 ||
            d.settings.lastOrderNumber <= prior.settings.lastOrderNumber,
          '备份单号接近编号上限，请核对历史单号后再恢复',
        );
        d.settings.lastOrderNumber = Math.max(d.settings.lastOrderNumber, prior.settings.lastOrderNumber);
        await c.query('insert into prior(rev,body,managed) values($1,$2,true)', [rev, prior]);
        await c.query(
          'delete from prior where rev in (select rev from prior where managed order by rev desc offset 5)',
        );
        event = '恢复备份 · ' + d.records.length + ' 笔';
      } else {
        insist(['products', 'contacts'].includes(kind), '操作类型已更新，请刷新页面');
        let rows;
        try {
          rows = normalizeBackup({ ...fresh(), [kind]: body[kind] }).data[kind];
        } catch (e) {
          insist(false, e.message);
        }
        const old = new Map(d[kind].map((item) => [String(item.id), item]));
        const next = new Map(rows.map((item) => [String(item.id), item]));
        if (kind === 'products')
          for (const x of d.inventory) {
            const id = String(x.productId);
            insist(!old.has(id) || next.has(id), '不能删除已关联库存的型号');
          }
        if (kind === 'contacts') {
          const byOrder = indexData(d).records;
          const byName = new Map(d.contacts.map((c) => [c.name, c.id]));
          for (const x of d.inventory) {
            if (x.status !== '已出库') continue;
            const sale = byOrder.get(String(x.outboundId));
            if (sale?.subtype !== '销售出库') continue;
            const customer = sale.contactId ?? byName.get(sale.customer);
            if (customer != null && old.has(String(customer))) {
              insist(next.has(String(customer)), '该客户有关联销售单，请保留客户档案');
              sale.contactId = customer;
            }
          }
        }
        const label = kind === 'products' ? '型号' : '单位';
        const fields =
          kind === 'products'
            ? ['sku', 'brand', 'model', 'storage', 'color']
            : ['name', 'type', 'person', 'phone', 'address', 'initial', 'useCount'];
        const modified = rows.filter((o) => fields.some((k) => old.get(String(o.id))?.[k] !== o[k]));
        const removed = d[kind].filter((o) => !next.has(String(o.id)));
        const names = [...modified, ...removed]
          .slice(0, 4)
          .map((x) => x.sku || x.name)
          .join('、');
        event =
          '维护' +
          label +
          ' · 新增或修改 ' +
          modified.length +
          '，删除 ' +
          removed.length +
          ' · ' +
          names.slice(0, 120);
        d[kind] = rows;
      }
    }
    insist(
      Buffer.byteLength(JSON.stringify(d)) < cap * 1024 * 1024,
      '账本达到 ' + cap + ' MiB 上限，请先备份并检查 MAX_LEDGER_MB 配置',
    );
    if (d.settings.lastOrderNumber > floor) reserve(d.settings.lastOrderNumber);
    const stamp = crypto.randomUUID();
    const epoch = kind === 'restore' ? crypto.randomUUID() : row.epoch;
    await c.query('update ledger set rev=rev+1,body=$1,stamp=$2,epoch=$3 where id=1', [d, stamp, epoch]);
    let patch;
    if (receipt) {
      const record = d.records.at(-1);
      patch = {
        record,
        inventory: d.inventory.filter((x) => x.inboundId === receipt || x.outboundId === receipt),
        contact: byId(d.contacts, record.contactId),
        counter: d.settings.lastOrderNumber,
        bytes: Buffer.byteLength(JSON.stringify(d)),
      };
      await c.query('insert into ledger_updates(rev,previous,stamp,patch) values($1,$2,$3,$4)', [
        rev + 1,
        row.stamp,
        stamp,
        patch,
      ]);
      await c.query('delete from ledger_updates where rev<=$1', [rev - 49]);
    } else await c.query('delete from ledger_updates');
    if (requestId) {
      await c.query(
        'insert into write_receipts(actor,request_id,fingerprint,receipt,document_hash,source_device,origin_epoch) values($1,$2,$3,$4,$5,$6,$7)',
        [
          name,
          requestId,
          fingerprint,
          receipt,
          receipt ? hash(canonical(byId(d.records, receipt))) : null,
          personal ? req.user.device : null,
          personal ? epoch : null,
        ],
      );
      if (rev % 200 === 0)
        await c.query(
          "delete from write_receipts where receipt is null and source_device is null and at < now()-interval '7 days'",
        );
    }
    await audit(c, name, event + ' · 版本 ' + (rev + 1));
    if (personal && patch)
      return { user: req.user, rev: rev + 1, stamp, epoch, cap, patches: [patch], receipt };
    return { ...snapshot(req.user, { rev: rev + 1, stamp, epoch, body: d }), receipt };
  });
  res.json(result);
  if (!result.replayed) for (const client of streams) client.write('data: refresh\n\n');
});
app.post('/api/password', async (req, res) => {
  const { current, password } = req.body;
  const u = (await pool.query('select secret from users where name=$1', [req.user.name])).rows[0];
  insist((await digest(current, u.secret.split(':')[0])) === u.secret, '当前密码错误');
  const next = await digest(password);
  await transaction(async (c) => {
    insist(
      (
        await c.query('update users set secret=$1 where name=$2 and secret=$3', [
          next,
          req.user.name,
          u.secret,
        ])
      ).rowCount,
    );
    await c.query('delete from sessions where username=$1', [req.user.name]);
    await audit(c, req.user.name, '更改密码');
  });
  res.json({ ok: true });
});
app.use('/api', (req, res, next) => {
  insist(req.user.admin, '权限不足', 403);
  next();
});
app.get('/api/prior', async (req, res) => {
  const q = await pool.query(
    "select rev,at,jsonb_array_length(body->'records') as count from prior order by rev desc limit 50",
  );
  res.json(q.rows);
});
app.get('/api/prior/:rev', async (req, res) => {
  insist(/^\d{1,10}$/.test(req.params.rev));
  const row = (await pool.query('select body from prior where rev=$1', [req.params.rev])).rows[0];
  insist(row, '该快照已过期', 404);
  res.json(row.body);
});
app.get('/api/team', async (req, res) =>
  res.json({
    users: (await pool.query('select name,admin,enabled from users order by admin desc,name')).rows,
    logs: (await pool.query('select actor,event,at from audit order by id desc limit 150')).rows,
  }),
);
app.post('/api/team', async (req, res) => {
  const { name, password, enabled } = req.body;
  insist(
    typeof name === 'string' && /^[\p{L}\p{N}_.-]{2,32}$/u.test(name) && name !== 'admin',
    '账号需为 2 至 32 位汉字、字母、数字或 _ . -',
  );
  await transaction(async (c) => {
    if (password && req.body.reset === true) {
      insist(
        (
          await c.query('update users set secret=$1 where name=$2 and not admin', [
            await digest(password),
            name,
          ])
        ).rowCount,
        '员工不存在',
      );
      await c.query('delete from sessions where username=$1', [name]);
      await audit(c, req.user.name, '重置员工密码 ' + name);
      return;
    }
    if (password)
      await c.query('insert into users(name,secret) values($1,$2)', [name, await digest(password)]);
    else {
      insist(typeof enabled === 'boolean');
      const target = (
        await c.query('select enabled from users where name=$1 and not admin for update', [name])
      ).rows[0];
      insist(target, '员工不存在');
      if (target.enabled === enabled) return;
      await c.query('update users set enabled=$1 where name=$2', [enabled, name]);
      await c.query('delete from sessions where username=$1', [name]);
    }
    await audit(c, req.user.name, (password ? '新增员工 ' : enabled ? '启用员工 ' : '停用员工 ') + name);
  });
  res.json({ ok: true });
});
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large')
    return res
      .status(413)
      .json({ error: '请求超过 ' + (req.path === '/api/login' ? '4 KiB' : cap + 4 + ' MiB') + ' 上限' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '请求 JSON 格式不正确' });
  if (err.code === '23505')
    return res
      .status(409)
      .json({ error: err.constraint === 'users_pkey' ? '账号已存在' : '记录冲突，请核对版本' });
  if (err.status >= 400 && err.status < 500)
    return res.status(err.status).json({ error: err.type ? '请求数据格式有误' : err.message });
  console.error('Request failed', err.code || err.name);
  res.status(err.code === '40P01' ? 503 : 500).json({ error: '服务暂时不可用，请稍后核对并重试' });
});
init()
  .then(() => app.listen(port, '0.0.0.0', () => console.log('手机采销系统 3.0.1 服务已启动')))
  .catch((e) => {
    console.error('启动失败', e.code || e.message);
    process.exit(1);
  });
