'use strict';
// Local stand-ins: a website, an HTTP proxy with a login, and a SOCKS5 proxy with a login.
// Both proxies send every hostname to the website, so a test name only resolves through them.
const http = require('http'), net = require('net');
const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
async function start() {
  const seen = []; // which route each page request took
  const site = http.createServer((q, r) => {
    seen.push({ host: q.headers.host, url: q.url, via: q.headers['x-via'] || null, ua: q.headers['user-agent'], hint: q.headers['sec-ch-ua-platform'], leaked: q.headers['proxy-authorization'] });
    r.setHeader('content-type', 'text/html');
    if (q.url === '/set') r.setHeader('set-cookie', 'who=me; Max-Age=99999');
    r.end(`<title>Site ${q.url}</title><meta name=viewport content="width=device-width"><body style="font:20px sans-serif"><h1>Hello ${q.headers.host}</h1><p id=c>${q.headers.cookie || 'no cookie'}</p><a id=pop href="#" onclick="window.open('/popup');return false">popup</a>`);
  });
  const sitePort = await listen(site);
  const good = 'Basic ' + Buffer.from('bob:s3:cret').toString('base64');
  const hp = http.createServer((q, r) => {
    if (q.headers['proxy-authorization'] !== good) return r.writeHead(407).end();
    const u = new URL(q.url); const h = { ...q.headers, 'x-via': 'http' }; delete h['proxy-authorization'];
    q.pipe(http.request({ port: sitePort, host: '127.0.0.1', path: u.pathname, method: q.method, headers: h }, (x) => { r.writeHead(x.statusCode, x.headers); x.pipe(r); }));
  });
  hp.on('connect', (q, c) => {
    if (q.headers['proxy-authorization'] !== good) return c.end('HTTP/1.1 407 No\r\n\r\n');
    const u = net.connect(sitePort, '127.0.0.1', () => { c.write('HTTP/1.1 200 OK\r\n\r\n'); u.pipe(c); c.pipe(u); }); u.on('error', () => c.destroy()); c.on('error', () => u.destroy());
  });
  const socks = []; const socksSockets = new Set();
  const sp = net.createServer((c) => {
    socksSockets.add(c); c.on('error', () => {}); let step = 0;
    c.on('data', function h(d) {
      if (step === 0) { step = 1; c.write(Buffer.from([5, 2])); }
      else if (step === 1) { const ul = d[1], u = d.toString('utf8', 2, 2 + ul), p = d.toString('utf8', 3 + ul); const ok = u === 'bob' && p === 's3:cret'; c.write(Buffer.from([1, ok ? 0 : 1])); step = 2; if (!ok) c.end(); }
      else if (step === 2) { step = 3; c.removeListener('data', h); socks.push(d.toString('utf8', 5, 5 + d[4])); const u = net.connect(sitePort, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(u); u.pipe(c); }); u.on('error', () => c.destroy()); }
    });
  });
  // A stand-in Chrome Web Store: any /detail/<id> download returns our one test CRX.
  const fs = require('fs'); const crxPath = __dirname + '/fixtures/ext.crx';
  const store = http.createServer((q, r) => {
    if (!fs.existsSync(crxPath)) { r.writeHead(204).end(); return; }
    r.writeHead(200, { 'content-type': 'application/x-chrome-extension' }); r.end(fs.readFileSync(crxPath));
  });
  const storePort = await listen(store);
  const httpPort = await listen(hp), socksPort = await listen(sp);
  return { seen, socks, sitePort, httpPort, socksPort, storePort, storeUrl: `http://127.0.0.1:${storePort}/get`, stopStore: () => store.close(), killSocks: () => { sp.close(); socksSockets.forEach((s) => s.destroy()); }, stop: () => { for (const s of [site, hp, store]) { s.close(); s.closeAllConnections(); } sp.close(); socksSockets.forEach((s) => s.destroy()); } };
}
module.exports = { start };
