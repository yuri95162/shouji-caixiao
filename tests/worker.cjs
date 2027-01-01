const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const upstream = [];
const sandbox = {
  module: { exports: {} },
  URL,
  Response,
  fetch: async (url, options) => {
    upstream.push({ url, options });
    return new Response('ok', { status: 200, headers: { 'Content-Type': 'application/json' } });
  },
};
const source = fs.readFileSync('src/worker.js', 'utf8').replace('export default {', 'module.exports = {');
vm.runInNewContext(source, sandbox, { filename: 'src/worker.js' });
const worker = sandbox.module.exports;
const env = { APP_ORIGIN: 'https://app.example', DAV_DIR: 'backups' };

async function send(method, filename, origin = env.APP_ORIGIN) {
  const target = `https://dav.jianguoyun.com/dav/${env.DAV_DIR}/${filename}`;
  const request = new Request(`https://worker.example/?url=${encodeURIComponent(target)}`, {
    method,
    headers: { Origin: origin, Authorization: 'Basic dXNlcjpwYXNz' },
  });
  return worker.fetch(request, env);
}

(async () => {
  for (const name of [
    'latest.json',
    'shouji-caixiao-backup-2027-01-01_120000_10.json',
    'wenbin-backup-2027-01-01_120000_10.json',
  ]) {
    assert.equal((await send('GET', name)).status, 200, name);
  }
  assert.equal((await send('GET', 'untrusted.json')).status, 403);
  assert.equal((await send('GET', '../latest.json')).status, 403);
  assert.equal((await send('GET', 'latest.json', 'https://attacker.example')).status, 403);
  assert.equal(upstream.length, 3);
  console.log('Worker accepts new and legacy backup names; rejects other paths and origins');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
