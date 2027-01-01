// Cloudflare Worker template for 手机采销系统 WebDAV backups.
// Set APP_ORIGIN to the exact HTTPS origin serving the app, and DAV_DIR to the
// single remote folder name. Do not log Authorization or the request body.
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (
      !env.APP_ORIGIN?.startsWith('https://') ||
      origin !== env.APP_ORIGIN ||
      !/^[a-zA-Z0-9_-]+$/.test(env.DAV_DIR || '')
    ) {
      return new Response(null, { status: 403 });
    }
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Authorization,Depth,Content-Type',
      'Access-Control-Allow-Methods': 'GET,PUT,PROPFIND,MKCOL,OPTIONS',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    const fail = (status) => new Response(null, { status, headers });
    if (request.method === 'OPTIONS') return fail(204);
    const target = new URL(request.url).searchParams.get('url') || '';
    const base = 'https://dav.jianguoyun.com/dav/' + env.DAV_DIR + '/';
    if (!target.startsWith(base)) return fail(403);
    const filename = target.slice(base.length);
    if (filename && !/^(?:latest|(?:wenbin|shouji-caixiao)-backup-[\d_-]+)\.json$/.test(filename)) return fail(403);
    if (!(filename ? ['GET', 'PUT'] : ['MKCOL', 'PROPFIND']).includes(request.method)) return fail(405);
    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Basic ')) return fail(401);
    const options = { method: request.method, redirect: 'error', headers: { Authorization: auth } };
    if (request.method === 'PROPFIND')
      options.headers.Depth = request.headers.get('Depth') === '1' ? '1' : '0';
    if (request.method === 'PUT') {
      options.headers['Content-Type'] = 'application/json';
      options.body = request.body;
    }
    const response = await fetch(base + filename, options);
    headers['Content-Type'] = response.headers.get('Content-Type') || 'application/octet-stream';
    return new Response(response.body, { status: response.status, headers });
  },
};
