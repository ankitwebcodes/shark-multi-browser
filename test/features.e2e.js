'use strict';
// Drives the real app to check extensions, settings, cookie import/export, and the per-device
// look. Talks to each profile's own browser process over its debugging port.
const { _electron } = require('playwright-core');
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { start } = require('./servers');
const { build } = require('./mkcrx');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await wait(90); } throw new Error(`Timed out: ${what} ${last?.message || ''}`); }
const ok = (m) => console.log('ok  ', m);
const targets = async (port) => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.webSocketDebuggerUrl);
function run(t, js) {
  return new Promise((yes, no) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl); const timer = setTimeout(() => { ws.close(); no(new Error('no answer')); }, 5000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: js, awaitPromise: true, returnByValue: true, userGesture: true } }));
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id !== 1) return; clearTimeout(timer); ws.close(); d.result.exceptionDetails ? no(new Error(`${d.result.exceptionDetails.exception?.description} <<in: ${js}>>`)) : yes(d.result.result.value); };
    ws.onerror = () => no(new Error('no connection'));
  });
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-feat-')), s = await start();
  const extId = build(path.join(__dirname, 'fixtures/ext'), path.join(__dirname, 'fixtures/ext.crx'));
  const cookieOut = path.join(dir, 'out.json');
  const env = { ...process.env, SHARK_DATA: dir, SHARK_TEST: '1', SHARK_TEST_STORE: s.storeUrl, SHARK_TEST_COOKIE_OUT: cookieOut };
  delete env.NODE_OPTIONS;
  let port = 25000 + Math.floor(Math.random() * 15000), next = port;
  const boot = async () => {
    const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--password-store=basic', path.join(__dirname, '..')], env: { ...env, SHARK_TEST_PORT: String(port) } });
    app.process().stderr.on('data', (d) => { if (/TypeError|ReferenceError|Unhandled|not a function/.test(d)) console.log('STDERR', String(d).slice(0, 300)); });
    const home = await until(() => app.windows().find((w) => w.url().endsWith('home.html')), 'home');
    await until(async () => (await home.locator('#empty:visible, #list:visible').count()) > 0, 'home ready');
    home.on('pageerror', (e) => { console.log('HOME ERROR', e.message); process.exitCode = 1; });
    return { app, home };
  };
  const { app, home } = await boot();
  const call = (...a) => home.evaluate((x) => window.shark.call(...x), a);
  const ports = {};
  const open = async (id) => { ports[id] = next++; await call('open', id); await until(() => targets(ports[id]).then((t) => t.some((x) => x.url.endsWith('browser.html'))), 'browser up'); };
  const ui = async (id, js) => run((await targets(ports[id])).find((x) => x.url.endsWith('browser.html')), js);
  const page = async (id, js, re = /127\.0\.0\.1|only-remote/) => { const t = (await targets(ports[id])).find((x) => !x.url.startsWith('file:') && re.test(x.url)); return t ? run(t, js) : null; };
  const visit = (id, u) => ui(id, `shark.call('action','go',${JSON.stringify(u)})`);
  const body = (id, re, url) => until(async () => { const t = await page(id, 'document.title', url).catch(() => null); return t && re.test(t) && t; }, `${id} title ${re}`);
  const site = `http://127.0.0.1:${s.sitePort}`;

  const mac = await call('create', { name: 'Zoe Mac', device: 'mac', color: '#ffc145' });
  const win = await call('create', { name: 'Leo Win', device: 'windows', color: '#4aa8ff' });
  const ios = await call('create', { name: 'Ana iPhone', device: 'iphone', color: '#ff7ab6' });
  await open(mac); await open(win); await open(ios);

  // ---- per-device look
  assert.equal(await ui(mac, 'document.body.classList.contains("win")'), false);
  assert.equal(await ui(win, 'document.body.classList.contains("win")'), true);
  assert.equal(await ui(win, '!document.getElementById("winbtns").hidden'), true, 'Windows profile shows window buttons');
  assert.equal(await ui(ios, 'document.body.classList.contains("phone")'), true);
  assert.equal(await ui(ios, '!document.getElementById("frame").hidden && !!document.querySelector("#phonenav")'), true, 'phone shows its frame and bottom bar');
  ok('Mac, Windows and phone profiles each render their own look');

  // ---- settings persist, per profile
  await ui(mac, 'shark.call("action","page","settings")');
  await until(() => ui(mac, '!!document.querySelector("#page .pg .sec select")'), 'settings page');
  await ui(mac, 'shark.call("setting","search","duckduckgo")');
  await ui(mac, 'shark.call("setting","theme","dark")');
  await until(() => fs.existsSync(path.join(dir, 'Browsers', mac, 'shark.json')), 'shelf written');
  const shelf = JSON.parse(fs.readFileSync(path.join(dir, 'Browsers', mac, 'shark.json'), 'utf8'));
  assert.equal(shelf.settings.search, 'duckduckgo'); assert.equal(shelf.settings.theme, 'dark');
  // the search engine actually changes where a typed query goes (checked by the URL, not by
  // loading the real site, which this sandbox can't reach)
  await ui(mac, 'shark.call("action","go","hello world")');
  const searched = await until(() => ui(mac, 'shark.call("state").then(s=>{const t=s.tabs.find(x=>x.id===s.active);return t&&t.url||""})'), 'search url');
  assert.match(searched, /duckduckgo\.com\/\?q=hello/, `search went to: ${searched}`);
  ok('settings save per profile and the search engine takes effect');

  // ---- desktop-site toggle only on phone; changes the UA
  await visit(ios, `${site}/a`); const mobileUA = await page(ios, 'navigator.userAgent'); assert.match(mobileUA, /iPhone/);
  await ui(ios, 'shark.call("setting","desktopSite",true)');
  const deskUA = await until(() => page(ios, 'navigator.userAgent').then((u) => /Macintosh/.test(u) && u), 'desktop UA');
  assert.match(deskUA, /Macintosh/); ok('a phone profile can request the desktop site');

  // ---- extensions: add from the (local) store, content script runs, toolbar button appears
  await visit(win, `${site}/a`); await body(win, /^Site \/a/);
  const added = await ui(win, `shark.call('extAdd', 'https://chromewebstore.google.com/detail/test/${extId}')`).catch((e) => e.message);
  assert.equal(added, 'Shark Test Ext', `addExt returned: ${added}`);
  await until(() => ui(win, `(shark.call('state').then(s=>s.extensions.some(x=>x.id==='${extId}'&&x.on)))`), 'ext in state');
  await visit(win, `${site}/b`);
  await body(win, /^EXT:Site \/b/, /\/b/); ok('a Chrome extension installs from the store and its content script runs');
  assert.equal(await ui(win, `!!document.querySelector('#ext .xbtn[data-id="${extId}"]')`), true, 'the extension shows a toolbar button');

  // ---- toggle off → content script stops; remove
  await ui(win, `shark.call('extToggle', '${extId}', false)`);
  await visit(win, `${site}/c`); await body(win, /^Site \/c/, /\/c/);
  assert.ok(!/^EXT:/.test(await page(win, 'document.title', /\/c/))); ok('turning an extension off stops it');
  await ui(win, `shark.call('extRemove', '${extId}')`);
  assert.equal(await ui(win, `(shark.call('state').then(s=>s.extensions.length))`), 0); ok('an extension can be removed');

  // ---- cookies: export from one profile, import into another, account carried over
  await visit(mac, `${site}/set`); await body(mac, /Site \/set/, /\/set/);
  await ui(mac, 'shark.call("exportCookies","")');
  await until(() => fs.existsSync(cookieOut), 'cookies exported');
  const dump = JSON.parse(fs.readFileSync(cookieOut, 'utf8'));
  assert.ok(dump.some((c) => c.name === 'who' && c.value === 'me'), 'exported file holds the cookie');
  env.SHARK_TEST_COOKIE_IN = cookieOut;
  // re-open ios with the import path in its env by setting it on the running main via a fresh profile
  const fresh = await call('create', { name: 'Imported', device: 'mac', color: '#7ddf64' });
  // point the import env for the whole app (main reads it at call time)
  await app.evaluate(({}, f) => { process.env.SHARK_TEST_COOKIE_IN = f; }, cookieOut);
  await open(fresh);
  const res = await ui(fresh, 'shark.call("importCookies")');
  assert.equal(res.added, dump.length); assert.ok(res.sites.includes('127.0.0.1'));
  await visit(fresh, `${site}/c`);
  await until(async () => { const t = await page(fresh, 'document.body.innerText', /\/c/).catch(() => null); return t && /who=me/.test(t); }, 'cookie carried to the new profile');
  ok('cookies export from one profile and import into another, signing the account in');

  await app.close(); s.stop();
  console.log(process.exitCode ? 'FEATURES FAILED' : 'FEATURES PASSED'); process.exit();
})().catch((e) => { console.error('FEATURES FAILED', e.stack?.slice(0, 1600) || e); process.exit(1); });
