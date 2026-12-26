'use strict';
const { app, BrowserWindow, Menu, clipboard, dialog, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { Store } = require('./store');
const { DEVICES } = require('./devices');
const { parseProxy, checkProxy, checkIp } = require('./proxy');
const { guard, serve } = require('./ui');

const TEST = !!process.env.SHARK_TEST;
let store, home, quitting = false, launched = 0;
const running = new Map(); // profile id -> { proc, ready, exited }

const cipher = {
  encrypt(s) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Your Mac Keychain is not available, so this was not saved');
    return safeStorage.encryptString(s);
  },
  decrypt(b) {
    try { return safeStorage.decryptString(b); } catch { throw new Error('Could not unlock saved logins. Allow Shark Browser to use your Keychain, then try again'); }
  },
};
const listing = () => ({ profiles: store.list(), open: [...running].filter(([, r]) => r.up).map(([id]) => id), opening: [...running].filter(([, r]) => !r.up).map(([id]) => id) });
function tellHome(name, data) {
  if (!home || home.isDestroyed()) return;
  const wc = home.webContents, send = () => wc.send('shark-event', name, data);
  if (wc.isLoading()) wc.once('did-finish-load', send); else send();
}
const changed = () => tellHome('profiles', listing());

function showHome() {
  if (home && !home.isDestroyed()) { if (home.isMinimized()) home.restore(); home.show(); home.focus(); app.focus({ steal: true }); return; }
  home = new BrowserWindow({
    width: 1280, height: 840, minWidth: 860, minHeight: 560, title: 'Shark Browser', backgroundColor: '#07171d',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default', trafficLightPosition: { x: 18, y: 18 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  guard(home.webContents);
  home.loadFile(path.join(__dirname, '../ui/home.html'));
}

const root = () => app.getPath('userData');
const folder = (id) => { if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid profile'); return path.join(root(), 'Browsers', id); };
// Version 0.1 kept every profile's cookies under one folder. Each browser now has its own.
function migrate(id) {
  const from = path.join(root(), 'Partitions', `profile-${id}`), to = path.join(folder(id), 'Partitions', `profile-${id}`);
  if (fs.existsSync(from) && !fs.existsSync(to)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); }
}
function payload(id) {
  const p = store.get(id); const out = { profile: { ...store.view(p), tabs: p.tabs }, proxy: null };
  try { out.proxy = store.proxyOf(id); } catch (e) { out.proxyError = e.message; }
  return out;
}
function openProfile(id) {
  store.get(id);
  const r0 = running.get(id);
  if (r0) { r0.proc.send({ show: true }); return r0.ready; }
  const init = payload(id);
  if (init.proxyError) throw new Error(init.proxyError); // never open a proxy profile without its proxy
  migrate(id);
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), `--shark-profile=${id}`];
  if (TEST) args.push('--no-sandbox', '--password-store=basic', `--remote-debugging-port=${Number(process.env.SHARK_TEST_PORT) + launched++}`);
  const proc = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', TEST ? 'inherit' : 'ignore', 'ipc'], env: process.env });
  const r = { proc, up: false }; running.set(id, r);
  r.exited = new Promise((ok) => proc.once('exit', ok));
  r.ready = new Promise((ok, no) => {
    const end = (msg) => { if (running.get(id) === r) running.delete(id); no(new Error(msg)); if (!quitting) changed(); };
    proc.once('error', (e) => end(e.message));
    proc.once('exit', () => end(r.failed || 'The browser closed before it was ready'));
    proc.on('message', (m) => {
      if (m.ready) { r.up = true; ok(); try { store.patch(id, { openedAt: Date.now() }); } catch { /* deleted */ } changed(); }
      if (m.failed) r.failed = m.failed;
      if (m.patch) {
        const f = Object.fromEntries(Object.entries(m.patch).filter(([k]) => ['tabs', 'ip', 'bounds'].includes(k)));
        try { store.patch(id, f); } catch { /* deleted */ }
        if (f.ip) changed();
      }
      if (m.home) { showHome(); if (m.notes) tellHome('notes', id); }
    });
  });
  r.ready.catch(() => {});
  proc.send({ init }); changed();
  return r.ready;
}
async function closeProfile(id) {
  const r = running.get(id); if (!r) return;
  if (r.proc.connected) r.proc.send({ close: true });
  const t = setTimeout(() => r.proc.kill('SIGKILL'), 6000);
  await r.exited; clearTimeout(t); if (running.get(id) === r) running.delete(id);
}
const erase = (id) => { for (const d of [folder(id), path.join(root(), 'Partitions', `profile-${id}`)]) fs.rmSync(d, { recursive: true, force: true }); };

const STATUS = ['', 'active', 'login', 'paused', 'restricted'];
const api = {
  list: () => listing(),
  devices: () => Object.fromEntries(Object.entries(DEVICES).map(([k, d]) => [k, { kind: d.kind, label: d.label }])),
  create: (_e, input) => { const p = store.create(input); changed(); return p.id; },
  createMany: (_e, { count, base, proxies, ...rest }) => {
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > 10000) throw new Error('Create between 1 and 10,000 profiles at a time');
    const lines = String(proxies || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const list = lines.map((l, i) => { try { return parseProxy(l); } catch (e) { throw new Error(`Proxy line ${i + 1}: ${e.message}`); } });
    const start = store.data.profiles.length;
    const made = store.createMany(Array.from({ length: n }, (_, i) => ({ ...rest, name: `${String(base || 'Profile').trim() || 'Profile'} ${start + i + 1}`, proxy: list[i] || null })));
    changed(); return made.length;
  },
  update: (_e, id, input) => {
    const r = store.update(id, input); changed();
    running.get(id)?.proc.send({ update: payload(id), proxyChanged: r.proxyChanged });
  },
  mark: (_e, ids, f) => {
    const next = {};
    if (typeof f.pinned === 'boolean') next.pinned = f.pinned;
    if (STATUS.includes(f.status)) next.status = f.status;
    for (const id of ids) Object.assign(store.get(id), next);
    store.save(); changed();
  },
  remove: async (_e, ids) => {
    const names = ids.map((id) => store.get(id).name);
    const { response } = TEST ? { response: 0 } : await dialog.showMessageBox(home, {
      type: 'warning', message: ids.length === 1 ? `Delete "${names[0]}"?` : `Delete ${ids.length} profiles?`,
      detail: 'Logins, cookies and notes in it will be erased from this Mac. This can\'t be undone.', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1,
    });
    if (response !== 0) return false;
    for (const id of ids) {
      await closeProfile(id); store.remove(id);
      erase(id); store.data.pendingDelete = store.data.pendingDelete.filter((x) => x !== id);
    }
    store.save(); changed(); return true;
  },
  open: (_e, id) => openProfile(id),
  close: (_e, id) => closeProfile(id),
  parseProxy: (_e, text) => parseProxy(text),
  testProxy: (_e, input, id) => {
    const p = checkProxy(input);
    if (input.pass === undefined && id) p.pass = store.proxyOf(id)?.pass || '';
    return checkIp(p);
  },
  testProfile: async (_e, id) => { const r = await checkIp(store.proxyOf(id)); store.patch(id, { ip: r }); changed(); return r; },
  readNotes: (_e, id) => { store.get(id); return store.readNotes(id); },
  writeNotes: (_e, id, notes) => { store.writeNotes(id, notes); changed(); },
  copy: (_e, text, secret) => {
    clipboard.writeText(String(text));
    if (secret) setTimeout(() => { if (clipboard.readText() === String(text)) clipboard.clear(); }, 45000);
  },
};

function menu() {
  const send = (n) => () => { showHome(); tellHome(n); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New Profile', accelerator: 'CmdOrCtrl+N', click: send('new-profile') },
      { label: 'Quick Open', accelerator: 'CmdOrCtrl+K', click: send('palette') },
      { type: 'separator' }, { role: 'close' },
    ] },
    { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' },
  ]));
}

function run() {
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  serve(api);
  app.on('second-instance', showHome);
  app.on('activate', showHome);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', (e) => {
    if (quitting || !running.size) return;
    e.preventDefault(); quitting = true; // open browsers save their tabs first
    Promise.all([...running.keys()].map(closeProfile)).finally(() => app.quit());
  });
  app.whenReady().then(() => {
    if (process.platform === 'linux' && TEST) safeStorage.setUsePlainTextEncryption(true);
    const dir = path.join(root(), 'shark');
    try { fs.mkdirSync(dir, { recursive: true }); store = new Store(dir, cipher); }
    catch (e) {
      dialog.showErrorBox('Shark Browser could not read your profiles', `Nothing was changed or deleted.\n\n${path.join(dir, 'profiles.json')}\n${e.message}`);
      app.quit(); return;
    }
    if (store.data.pendingDelete.length) { // deletions that were interrupted
      for (const id of store.data.pendingDelete) erase(id);
      store.data.pendingDelete = []; store.save();
    }
    menu(); showHome();
  });
}
module.exports = { run };
