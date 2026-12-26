'use strict';
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { SocksClient } = require('socks');

const TYPES = ['http', 'https', 'socks5', 'socks4'];
const TIMEOUT = 15000;

// Accepts host:port, host:port:user:pass, user:pass@host:port, and any of them with scheme://
function parseProxy(text) {
  let s = String(text || '').trim();
  if (!s) return null;
  let type = 'http';
  const scheme = s.match(/^([a-z0-9]+):\/\//i);
  if (scheme) {
    type = scheme[1].toLowerCase().replace(/^socks5h$|^socks$/, 'socks5').replace(/^socks4a$/, 'socks4');
    s = s.slice(scheme[0].length);
  }
  if (!TYPES.includes(type)) throw new Error(`"${type}" is not a supported proxy type`);
  s = s.replace(/\/+$/, '');
  let host, port, user = '', pass = '';
  const at = s.lastIndexOf('@');
  if (at > -1) {
    const cred = s.slice(0, at);
    const i = cred.indexOf(':');
    user = i < 0 ? cred : cred.slice(0, i);
    pass = i < 0 ? '' : cred.slice(i + 1);
    if (scheme) { try { user = decodeURIComponent(user); pass = decodeURIComponent(pass); } catch { /* literal % */ } }
    s = s.slice(at + 1);
  }
  const m = s.match(/^(\[[^\]]+\]|[^:]+):(\d+)(?::([^:]*):(.*))?$/);
  if (!m) throw new Error('Use the form host:port or host:port:username:password');
  host = m[1].replace(/^\[|\]$/g, ''); port = Number(m[2]);
  if (m[3] !== undefined) { user = m[3]; pass = m[4]; }
  return checkProxy({ type, host, port, user, pass });
}
function checkProxy(p) {
  const port = Number(p.port);
  if (!TYPES.includes(p.type)) throw new Error('Choose a proxy type');
  if (!p.host || /[\s/@]/.test(p.host)) throw new Error('The proxy host is not valid');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The proxy port must be between 1 and 65535');
  return { type: p.type, host: p.host, port, user: p.user || '', pass: p.pass || '' };
}

const basic = (p) => 'Basic ' + Buffer.from(`${p.user}:${p.pass}`).toString('base64');
const hostPort = (h, p) => (h.includes(':') ? `[${h}]:${p}` : `${h}:${p}`);

function connectUpstream(p) {
  return new Promise((resolve, reject) => {
    const s = p.type === 'https'
      ? tls.connect({ host: p.host, port: p.port, servername: net.isIP(p.host) ? undefined : p.host })
      : net.connect(p.port, p.host);
    s.setTimeout(TIMEOUT, () => s.destroy(new Error('The proxy took too long to answer')));
    s.once('error', reject);
    s.once(p.type === 'https' ? 'secureConnect' : 'connect', () => { s.removeListener('error', reject); resolve(s); });
  });
}

// Opens a connection to host:port through the proxy. It never connects directly.
async function dial(p, host, port) {
  if (p.type.startsWith('socks')) {
    const { socket } = await SocksClient.createConnection({
      command: 'connect', timeout: TIMEOUT, destination: { host, port },
      proxy: { host: p.host, port: p.port, type: p.type === 'socks4' ? 4 : 5, userId: p.user || undefined, password: p.pass || undefined },
    });
    return socket;
  }
  const s = await connectUpstream(p);
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const fail = (e) => { s.destroy(); reject(e); };
    const onEnd = () => fail(new Error('The proxy closed the connection'));
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) { if (buf.length > 65536) fail(new Error('The proxy sent an invalid answer')); return; }
      s.removeListener('data', onData); s.removeListener('error', fail); s.removeListener('end', onEnd);
      const status = Number((buf.toString('latin1', 0, end).match(/^HTTP\/1\.\d (\d{3})/) || [])[1]);
      if (status === 407) return fail(new Error('The proxy rejected the username or password'));
      if (status !== 200) return fail(new Error(`The proxy refused the connection (${status || 'no status'})`));
      s.setTimeout(0); s.pause();
      const rest = buf.subarray(end + 4);
      if (rest.length) s.unshift(rest);
      resolve(s);
    };
    s.on('data', onData); s.once('error', fail); s.once('end', onEnd);
    const target = hostPort(host, port);
    s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${p.user ? `Proxy-Authorization: ${basic(p)}\r\n` : ''}\r\n`);
  });
}

// A small local proxy, one per open profile. Chromium talks to it and it talks to the real
// proxy, which adds SOCKS5 logins (Chromium has none). If the real proxy fails, requests
// fail: there is no direct route.
class Relay {
  constructor(proxy) {
    this.proxy = proxy;
    this.user = 'shark';
    this.pass = crypto.randomBytes(18).toString('hex');
    this.sockets = new Set();
  }
  async start() {
    const expected = basic(this);
    const okAuth = (req) => req.headers['proxy-authorization'] === expected;
    const deny = 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Shark"\r\nContent-Length: 0\r\n\r\n';
    this.server = http.createServer((req, res) => this.forward(req, res, okAuth(req)));
    this.server.on('connection', (s) => this.track(s));
    this.server.on('clientError', (e, s) => s.destroy());
    this.server.on('connect', async (req, client, head) => {
      client.on('error', () => client.destroy());
      if (!okAuth(req)) { client.end(deny); return; }
      let url;
      try { url = new URL(`http://${req.url}`); } catch { client.destroy(); return; }
      try {
        const up = this.track(await dial(this.proxy, url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 80)));
        if (client.destroyed) { up.destroy(); return; }
        up.on('error', () => client.destroy()); up.on('close', () => client.destroy());
        client.on('close', () => up.destroy());
        client.write('HTTP/1.1 200 OK\r\n\r\n');
        if (head.length) up.write(head);
        client.pipe(up); up.pipe(client);
      } catch (e) {
        this.lastError = e.message;
        client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
      }
    });
    await new Promise((ok, no) => { this.server.once('error', no); this.server.listen(0, '127.0.0.1', ok); });
    this.port = this.server.address().port;
    return this;
  }
  track(s) { this.sockets.add(s); s.on('close', () => this.sockets.delete(s)); return s; }
  async forward(req, res, authed) {
    if (!authed) { res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="Shark"' }).end(); return; }
    let url;
    try { url = new URL(req.url); if (url.protocol !== 'http:') throw 0; } catch { res.writeHead(400).end(); return; }
    const headers = { ...req.headers };
    delete headers['proxy-authorization']; delete headers['proxy-connection'];
    const p = this.proxy;
    const fail = (e) => {
      this.lastError = e.message;
      req.socket.destroy(); // the browser then shows its own error page
    };
    try {
      const direct = p.type.startsWith('socks');
      const socket = this.track(direct ? await dial(p, url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 80)) : await connectUpstream(p));
      socket.setTimeout(0);
      if (!direct && p.user) headers['proxy-authorization'] = basic(p);
      const out = http.request({
        method: req.method, headers, setHost: false, createConnection: () => socket,
        path: direct ? url.pathname + url.search : req.url,
      }, (r) => {
        if (r.statusCode === 407) { r.resume(); fail(new Error('The proxy rejected the username or password')); return; }
        res.writeHead(r.statusCode, r.headers); r.pipe(res);
      });
      out.on('error', fail); res.on('close', () => out.destroy());
      req.pipe(out);
    } catch (e) { fail(e); }
  }
  stop() { this.server?.close(); for (const s of this.sockets) s.destroy(); }
}

const IP_SERVICES = [
  ['ipwho.is', '/', (j) => ({ ip: j.ip, country: j.country, code: j.country_code, city: j.city })],
  ['ipinfo.io', '/json', (j) => ({ ip: j.ip, country: j.country, code: j.country, city: j.city })],
  ['api.country.is', '/', (j) => ({ ip: j.ip, country: j.country, code: j.country, city: '' })],
];
function getJson(host, path, socket) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host, path, timeout: TIMEOUT, headers: { Accept: 'application/json', 'User-Agent': 'curl/8' },
      ...(socket ? { createConnection: () => tls.connect({ socket, servername: host }) } : {}),
    }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; if (b.length > 1e5) req.destroy(); });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch { reject(new Error('The IP check gave no answer')); } });
    });
    req.on('timeout', () => req.destroy(new Error('The connection took too long')));
    req.on('error', reject); req.end();
  });
}
// proxy = null checks the computer's own connection.
async function checkIp(proxy, services = IP_SERVICES) {
  let last;
  for (const [host, path, pick] of services) {
    let socket;
    try {
      const t = Date.now();
      if (proxy) socket = await dial(proxy, host, 443);
      const r = pick(await getJson(host, path, socket));
      if (!r.ip) throw new Error('The IP check gave no answer');
      return { ok: true, ...r, ms: Date.now() - t, at: Date.now() };
    } catch (e) { last = e; } finally { socket?.destroy(); }
  }
  return { ok: false, error: friendly(last), at: Date.now() };
}
function friendly(e) {
  const m = e?.message || String(e);
  if (/ECONNREFUSED/.test(m)) return 'The proxy is not accepting connections';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'The proxy address could not be found';
  if (/ETIMEDOUT|timed out/i.test(m)) return 'The proxy took too long to answer';
  if (/authentication/i.test(m)) return 'The proxy rejected the username or password';
  if (/EPROTO|SSL|TLS|certificate|ECONNRESET|hang up|socket disconnected/i.test(m)) return 'The connection was cut off or is not secure';
  return m;
}
module.exports = { parseProxy, checkProxy, dial, Relay, checkIp, TYPES };
