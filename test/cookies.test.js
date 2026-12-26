'use strict';
const test = require('node:test'), assert = require('node:assert');
const { parse, normalize, importInto, exportFrom } = require('../src/main/cookies');

test('reads the common cookie shapes into set() input', () => {
  // Cookie-Editor / EditThisCookie JSON
  const ce = parse(JSON.stringify([
    { domain: '.facebook.com', name: 'c_user', value: '100', path: '/', secure: true, httpOnly: true, hostOnly: false, sameSite: 'no_restriction', expirationDate: 1893456000 },
    { domain: 'x.com', name: 'auth_token', value: 'abc', path: '/', secure: true, session: true },
  ]));
  assert.equal(ce.length, 2);
  assert.deepEqual(ce[0], { url: 'https://facebook.com/', name: 'c_user', value: '100', path: '/', secure: true, httpOnly: true, domain: '.facebook.com', expirationDate: 1893456000, sameSite: 'no_restriction' });
  assert.equal(ce[1].domain, undefined, 'a host-only cookie has no domain field');
  assert.equal(ce[1].expirationDate, undefined, 'a session cookie never expires');
});
test('milliseconds are turned into seconds, and sameSite=none forces secure', () => {
  const [c] = parse(JSON.stringify([{ domain: 'x.com', name: 'a', value: '1', expires: 1893456000000, sameSite: 'None', secure: false }]));
  assert.equal(c.expirationDate, 1893456000);
  assert.equal(c.sameSite, 'no_restriction');
  assert.equal(c.secure, true);
});
test('a wrapped {cookies:[...]} object and a bare array both work', () => {
  assert.equal(parse(JSON.stringify({ cookies: [{ domain: 'a.com', name: 'x', value: '1' }] })).length, 1);
  assert.equal(parse(JSON.stringify([{ domain: 'a.com', name: 'x', value: '1' }])).length, 1);
});
test('Netscape cookies.txt is read', () => {
  const txt = '# Netscape HTTP Cookie File\n.x.com\tTRUE\t/\tTRUE\t1893456000\tauth_token\tzzz\n';
  const [c] = parse(txt);
  assert.equal(c.name, 'auth_token'); assert.equal(c.domain, '.x.com'); assert.equal(c.url, 'https://x.com/');
});
test('a cookie with no domain uses the page it is dropped on', () => {
  const [c] = parse(JSON.stringify([{ name: 'a', value: '1' }]), 'https://instagram.com/feed');
  assert.equal(c.url, 'https://instagram.com/');
});
test('junk and empty files are rejected clearly', () => {
  assert.throws(() => parse('hello world'), /not a cookie file/i);
  assert.throws(() => parse('[]'), /no usable cookies/i);
  assert.throws(() => parse(JSON.stringify([{ value: 'x' }])), /no usable cookies/i);
});
test('importInto reports what loaded, and exportFrom round-trips', async () => {
  const store = [];
  const session = {
    cookies: {
      set: async (c) => { if (!c.name) throw new Error('bad'); store.push({ ...c, domain: c.domain || new URL(c.url).hostname, expirationDate: c.expirationDate, session: !c.expirationDate }); },
      get: async () => store,
      flushStore: async () => {},
    },
  };
  const r = await importInto(session, JSON.stringify([
    { domain: '.facebook.com', name: 'c_user', value: '100', expirationDate: 1893456000 },
    { domain: '.facebook.com', name: 'xs', value: 'abc', expirationDate: 1893456000 },
  ]));
  assert.deepEqual(r, { added: 2, total: 2, sites: ['facebook.com'] });
  const out = await exportFrom(session, 'facebook.com');
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'c_user');
  // what we exported can be parsed again
  assert.equal(parse(JSON.stringify(out)).length, 2);
});
