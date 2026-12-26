'use strict';
// Runs the real app against a temporary data folder: the manager through Playwright, and each
// profile's separate browser process through its own debugging port. SHOTS=dir saves screenshots.
const { _electron } = require('playwright-core');
const { execFileSync } = require('child_process');
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { start } = require('./servers');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 12000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await wait(80); }
  throw new Error(`Timed out: ${what} ${last?.message || ''}`);
}
const ok = (m) => console.log('ok  ', m);
const targets = async (port) => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.webSocketDebuggerUrl);
function run(t, js) {
  return new Promise((yes, no) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl); const timer = setTimeout(() => { ws.close(); no(new Error('no answer')); }, 4000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: js, awaitPromise: true, returnByValue: true, userGesture: true } }));
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id !== 1) return; clearTimeout(timer); ws.close(); d.result.exceptionDetails ? no(new Error(d.result.exceptionDetails.exception?.description)) : yes(d.result.result.value); };
    ws.onerror = () => no(new Error('no connection'));
  });
}
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shark-app-')), s = await start(), shots = process.env.SHOTS;
  let port = 21000 + Math.floor(Math.random() * 20000), next;
  const boot = async () => {
    next = port += 50;
    const env = { ...process.env, SHARK_DATA: dir, SHARK_TEST: '1', SHARK_TEST_PORT: String(port) }; delete env.NODE_OPTIONS;
    const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--password-store=basic', path.join(__dirname, '..')], env });
    app.process().stderr.on('data', (d) => { if (/device mode|TypeError|Unhandled|ReferenceError/.test(d)) { console.log(String(d)); } });
    const home = await until(() => app.windows().find((w) => w.url().endsWith('home.html')), 'home');
    home.on('pageerror', (e) => { console.log('PAGE ERROR', e.stack); process.exitCode = 1; });
    await until(async () => (await home.locator('#empty:visible, #list:visible').count()) > 0, 'home drawn');
    return { app, home };
  };
  let { app, home } = await boot();
  const call = (...a) => home.evaluate((x) => window.shark.call(...x), a);
  const shot = async (n) => { if (shots) { await wait(500); execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', '1440x900', '-i', process.env.DISPLAY, '-frames:v', '1', path.join(shots, `${n}.png`)]); } };
  const ports = {};
  const open = async (id) => { ports[id] = next++; await call('open', id); };
  const ui = async (id, js) => { const t = (await targets(ports[id])).find((x) => x.url.endsWith('browser.html')); return run(t, js); };
  const page = async (id, js, re = /127\.0\.0\.1|only-remote/) => { const t = (await targets(ports[id])).find((x) => !x.url.startsWith('file:') && re.test(x.url)); return t ? run(t, js) : null; };
  const visit = (id, u) => ui(id, `shark.call('action','go',${JSON.stringify(u)})`);
  const body = (id, re, url) => until(async () => { const t = await page(id, 'document.body.innerText', url); return t && re.test(t) && t; }, `${id} shows ${re}`);
  const proxy = (type, p) => ({ type, host: '127.0.0.1', port: p, user: 'bob', pass: 's3:cret' });

  await home.click('#new'); await home.fill('#fName', 'Mia Facebook'); await home.click('#kinds button:nth-child(1)'); await home.click('#models button:nth-child(2)'); await home.fill('#fTags', 'facebook, client a');
  await home.fill('#fPaste', `127.0.0.1:${s.httpPort}:bob:s3:cret`); await until(async () => (await home.inputValue('#fHost')) === '127.0.0.1', 'paste'); await home.click('#saveBtn'); await until(() => home.$('.row2'), 'row');
  ok('a new profile appears in the list, which is the default layout');
  const mia = (await call('list')).profiles[0].id;
  const leo = await call('create', { name: 'Leo X', device: 'windows', tags: ['x'], color: '#4aa8ff', proxy: proxy('socks5', s.socksPort) });
  const zoe = await call('create', { name: 'Zoe Mac', device: 'mac', tags: ['client a'], color: '#ffc145' });
  const ana = await call('create', { name: 'Ana Insta', device: 'iphone', tags: ['instagram'], color: '#ff7ab6' });

  // Notes, from the three-dot menu
  const row = (n) => home.locator('.row2', { hasText: n });
  await row('Zoe Mac').locator('[aria-haspopup=menu]').click(); await home.waitForSelector('#menu:popover-open'); await shot('1-menu');
  await home.locator('#menu button').first().click(); await until(async () => !(await home.isDisabled('#addAcc')), 'notes ready');
  assert.equal(await home.textContent('#nwho'), 'Zoe Mac');
  await home.click('#addAcc'); await home.fill('.acc .site', 'Facebook'); await home.fill('.acc input[aria-label="Email or username"]', 'zoe@example.com'); await home.fill('.acc input[type=password]', 'pw-VERYSECRET'); await home.fill('#ntext', 'Post on Mondays');
  await until(async () => /^Saved/.test(await home.textContent('#nstate')), 'saved'); await shot('2-notes');
  await home.click('#nx'); await row('Leo X').locator('[aria-haspopup=menu]').click(); await home.locator('#menu button').first().click(); await until(async () => !(await home.isDisabled('#addAcc')), 'leo notes'); assert.equal(await home.locator('.acc').count(), 0); assert.equal(await home.inputValue('#ntext'), ''); await home.keyboard.press('Escape');
  ok('the three-dot menu opens notes, which save per profile');

  await row('Zoe Mac').locator('.st').selectOption('active'); await call('mark', [ana], { pinned: true }); await until(async () => /Ana/.test(await home.locator('.row2').first().textContent()), 'pinned first');
  await home.click('#cols button:nth-of-type(1)'); assert.deepEqual(await home.locator('.row2 h3').allTextContents(), ['Ana Insta', 'Leo X', 'Mia Facebook', 'Zoe Mac']); ok('status, pin and sorting work');

  for (const id of [mia, leo, zoe, ana]) await open(id);
  const pids = await Promise.all([mia, leo, zoe, ana].map(async (id) => (await (await fetch(`http://127.0.0.1:${ports[id]}/json/version`)).json()).webSocketDebuggerUrl)); assert.equal(new Set(pids).size, 4);
  assert.equal(app.windows().length, 1); ok('four profiles run as four separate browsers');
  await visit(mia, 'http://only-remote.test/set'); await body(mia, /only-remote/); assert.equal(s.seen.findLast((x) => x.url === '/set').via, 'http'); ok('HTTP proxy with login');
  await visit(leo, 'http://only-remote.test/a'); await body(leo, /only-remote/); assert.ok(s.socks.includes('only-remote.test')); ok('SOCKS5 proxy with login');
  const site = `http://127.0.0.1:${s.sitePort}`;
  await visit(zoe, `${site}/set`); await visit(ana, `${site}/b`); await body(zoe, /Hello/); await visit(zoe, `${site}/c`); await body(zoe, /who=me/); await body(ana, /no cookie/); ok('cookies stay inside one profile');
  const info = (id) => page(id, '({ua:navigator.userAgent,w:innerWidth,touch:navigator.maxTouchPoints})');
  const [pix, win, mac, ios] = await Promise.all([mia, leo, zoe, ana].map(info));
  assert.match(pix.ua, /Android.*Mobile/); assert.equal(pix.w, 412); assert.ok(pix.touch); assert.match(win.ua, /Windows NT/); assert.match(mac.ua, /Macintosh/); assert.ok(!/Electron|shark/i.test(mac.ua)); assert.match(ios.ua, /iPhone/); assert.equal(ios.w, 393); ok('device choice');
  await page(zoe, 'document.getElementById("pop").click()'); await until(() => ui(zoe, 'document.querySelectorAll(".tab").length === 2'), 'popup tab'); await body(zoe, /who=me/, /popup/); assert.equal(await page(zoe, '!!window.opener', /popup/), true); ok('popups open as tabs');
  await until(() => ui(zoe, '!document.querySelector("#notesTab,#notes") && !!document.querySelector("#more")'), 'no notes inside'); ok('no notes inside the browser, only the three-dot button');
  await shot('3-browser');

  const before = s.seen.length; s.killSocks(); await visit(leo, 'http://only-remote.test/after'); await until(() => ui(leo, '!document.querySelector("#oops").hidden'), 'blocked page'); await wait(1000); assert.ok(!s.seen.slice(before).some((x) => x.url === '/after')); ok('a failed proxy blocks the page');
  await call('update', leo, { name: 'Leo X', device: 'windows', color: '#4aa8ff', tags: ['x'], proxy: proxy('http', s.httpPort) }); await until(() => ui(leo, 'document.querySelector("#oops").hidden || shark.call("action","reload").then(()=>false)'), 'recovered'); await body(leo, /only-remote/); ok('changing the proxy of an open browser applies at once');

  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.show(); w.moveTop(); }); await home.evaluate(() => { document.activeElement.blur(); }); await shot('4-list');
  const t0 = Date.now(); await call('createMany', { count: 1000, base: 'Bulk', device: 'windows', tags: ['bulk'], proxies: '1.2.3.4:80:u:p' }); await until(async () => (await home.locator('.row2').count()) === 1004, '1004 rows'); console.log('1000 profiles in', Date.now() - t0, 'ms'); ok('1,000 more profiles');
  await home.evaluate(() => palette()); await home.fill('#palq', 'zoe'); await shot('5-quick'); await home.keyboard.press('Escape');
  await home.click('#view [data-v=cards]'); await until(async () => (await home.locator('.card').count()) === 1004, 'cards'); await shot('6-cards'); await home.click('#view [data-v=list]'); ok('quick open and card layout');

  await ui(ana, 'window.close(), 1').catch(() => {}); await call('close', ana); await until(async () => (await call('list')).open.length === 3, 'one closed'); ok('closing one browser leaves the others open');
  const proc = app.process(); const gone = new Promise((r) => proc.once('exit', r)); await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); }); await gone;
  for (const id of [mia, leo, zoe]) await assert.rejects(targets(ports[id])); ok('quitting the app closes every browser');
  assert.ok(!fs.readFileSync(path.join(dir, 'shark/profiles.json'), 'utf8').includes('s3:cret'));
  // Put one profile's cookies where version 0.1 kept them
  fs.mkdirSync(path.join(dir, 'Partitions')); fs.renameSync(path.join(dir, 'Browsers', zoe, 'Partitions', `profile-${zoe}`), path.join(dir, 'Partitions', `profile-${zoe}`)); fs.renameSync(path.join(dir, 'Browsers', zoe), path.join(dir, 'aside'));
  ({ app, home } = await boot()); await open(zoe); await body(zoe, /who=me/); assert.equal(await until(() => ui(zoe, 'document.querySelectorAll(".tab").length'), 'tabs'), 2);
  assert.equal((await call('readNotes', zoe)).accounts[0].password, 'pw-VERYSECRET'); ok('after a restart, and after moving from version 0.1, logins, tabs and notes are still there');
  await call('remove', [zoe]); const l = await call('list'); assert.equal(l.profiles.length, 1003); assert.equal(l.open.length, 0); assert.ok(!fs.existsSync(path.join(dir, 'Browsers', zoe))); assert.ok(!fs.existsSync(path.join(dir, 'shark/notes', `${zoe}.bin`))); ok('deleting a profile erases its browser data and notes');
  await app.close(); s.stop(); console.log(process.exitCode ? 'FAILED' : 'ALL PASSED'); process.exit();
})().catch((e) => { console.error('FAILED', e.stack.slice(0, 1500)); process.exit(1); });
