'use strict';
const test = require('node:test'), assert = require('node:assert'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { parseProxy, Relay, dial, checkIp } = require('../src/main/proxy');
const { Store } = require('../src/main/store');
const { start } = require('./servers');
const P = (type, port, pass = 's3:cret') => ({ type, host: '127.0.0.1', port, user: 'bob', pass });

test('reads common proxy formats', () => {
  const want = { type: 'http', host: 'h.io', port: 80, user: 'u', pass: 'p:q' };
  assert.deepEqual(parseProxy('h.io:80:u:p:q'), want); assert.deepEqual(parseProxy('u:p:q@h.io:80'), want);
  assert.equal(parseProxy('socks5h://u:p%40@1.2.3.4:1080').pass, 'p@'); assert.equal(parseProxy('[::1]:99').host, '::1');
  for (const bad of ['nope', 'h:99999', 'ftp://h:1']) assert.throws(() => parseProxy(bad));
});
const via = (relay, url, auth = true) => new Promise((ok, no) => http.get({ port: relay.port, host: '127.0.0.1', path: url, headers: { host: new URL(url).host, ...(auth ? { 'proxy-authorization': 'Basic ' + Buffer.from(`${relay.user}:${relay.pass}`).toString('base64') } : {}) } }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => ok({ s: r.statusCode, b })); }).on('error', no));
test('relay sends traffic through HTTP and SOCKS5 proxies with logins', async () => {
  const s = await start();
  for (const p of [P('http', s.httpPort), P('socks5', s.socksPort)]) {
    const r = await new Relay(p).start(); const x = await via(r, 'http://only-remote.test/a');
    assert.equal(x.s, 200); assert.match(x.b, /only-remote/); assert.equal(s.seen.at(-1).leaked, undefined);
    assert.equal((await via(r, 'http://only-remote.test/a', false)).s, 407); r.stop();
  }
  assert.deepEqual(s.socks, ['only-remote.test']);
  const n = s.seen.length;
  for (const p of [P('http', s.httpPort, 'bad'), P('socks5', s.socksPort, 'bad'), P('http', 1)]) { const r = await new Relay(p).start(); await assert.rejects(via(r, 'http://only-remote.test/')); r.stop(); }
  assert.equal(s.seen.length, n, 'nothing reached the site when the proxy failed');
  await assert.rejects(dial(P('http', s.httpPort, 'bad'), 'x.test', 443), /username or password/);
  assert.equal((await checkIp(P('http', 1))).ok, false);
  s.stop();
});
test('store keeps secrets encrypted and never overwrites notes it cannot read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-')); let broken = false;
  const c = { encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 90)), decrypt: (b) => { if (broken) throw new Error('locked'); return Buffer.from([...b].map((x) => x ^ 90)).toString(); } };
  let s = new Store(dir, c); const proxy = { type: 'http', host: 'a.b', port: 1, user: 'u', pass: 'hunter2' };
  const p = s.create({ name: 'A', proxy }); s.writeNotes(p.id, { accounts: [{ password: 'topsecret' }], text: 'n' });
  assert.ok(!fs.readFileSync(path.join(dir, 'profiles.json'), 'utf8').includes('hunter2')); assert.ok(!fs.readFileSync(s.notesFile(p.id)).includes('topsecret'));
  assert.ok(!JSON.stringify(s.list()).includes('passEnc'));
  s = new Store(dir, c); assert.equal(s.proxyOf(p.id).pass, 'hunter2');
  assert.equal(s.update(p.id, { name: 'B', proxy: { ...proxy, pass: undefined } }).proxyChanged, false); assert.equal(s.proxyOf(p.id).pass, 'hunter2');
  s.update(p.id, { name: 'B', proxy: { ...proxy, host: 'other', pass: undefined } }); assert.equal(s.proxyOf(p.id).pass, '');
  broken = true; assert.throws(() => s.writeNotes(p.id, { accounts: [], text: '' }), /locked/); broken = false; assert.equal(s.readNotes(p.id).accounts[0].password, 'topsecret');
  fs.writeFileSync(path.join(dir, 'profiles.json'), '{oops'); assert.throws(() => new Store(dir, c));
});
