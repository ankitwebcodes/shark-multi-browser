'use strict';
// The process of one open profile. It has its own data folder, Dock icon and menus. The manager
// owns the saved data; this process gets its profile over the private channel between them.
const { app, Menu, BrowserWindow, nativeImage } = require('electron');
const path = require('path');
const { ProfileWindow } = require('./profileWindow');
const { guard, serve } = require('./ui');
const TEST = !!process.env.SHARK_TEST;

function run(id) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !process.send) { app.exit(1); return; }
  app.setPath('userData', path.join(app.getPath('userData'), 'Browsers', id));
  let me, data;
  const tell = (m, done) => { if (process.connected) process.send(m, () => done?.()); else done?.(); };
  const store = {
    get: () => data.profile, view: (p) => ({ ...p, tabs: undefined }),
    patch: (_id, f) => { Object.assign(data.profile, f); tell({ patch: f }); },
    proxyOf: () => { if (data.proxyError) throw new Error(data.proxyError); return data.proxy; },
  };
  const icon = () => {
    if (process.platform !== 'darwin') return;
    const img = nativeImage.createFromPath(path.join(__dirname, '../ui/icons', `${data.profile.color.slice(1)}.png`));
    if (!img.isEmpty()) app.dock.setIcon(img);
  };
  const front = () => { if (!me?.win) return; if (me.win.isMinimized()) me.win.restore(); me.win.show(); me.win.focus(); app.focus({ steal: true }); };

  process.on('message', async (m) => {
    if (m.init) {
      data = m.init; await app.whenReady(); icon(); menu();
      me = new ProfileWindow(data.profile, store, { guard, changed() {}, current: () => me, closed: () => tell({ closed: true }, () => app.quit()) });
      try { await me.open(); tell({ ready: true }); front(); } catch (e) { tell({ failed: e.message }, () => app.exit(1)); }
    }
    if (m.update) {
      const { tabs, bounds } = data.profile;
      data = m.update; data.profile.tabs = tabs; data.profile.bounds = bounds;
      icon(); me?.profileChanged(m.proxyChanged).catch((e) => me.send('toast', e.message));
    }
    if (m.show) front();
    if (m.close) { if (me?.win && !me.closed) me.win.close(); else app.quit(); }
  });
  process.on('disconnect', () => { if (me?.win && !me.closed) me.win.close(); else app.quit(); }); // the manager is gone
  app.on('window-all-closed', () => {}); // the closed handler quits once the last changes are sent
  app.on('activate', front);
  // Answers only the relay's own login request, matched by its port.
  app.on('login', (e, _wc, _d, auth, done) => {
    const r = me?.relay;
    if (!auth.isProxy || !r || auth.host !== '127.0.0.1' || auth.port !== r.port) return;
    e.preventDefault(); done(r.user, r.pass);
  });
  const goHome = (notes) => () => tell({ home: true, notes });
  serve({
    state: () => me.state(), action: (_e, name, arg) => me.action(name, arg), showHome: goHome(false),
    notes: goHome(true),
    // The ⋮ button's menu, drawn natively so it can sit above the page.
    menu: (_e, x, y) => {
      const page = (p) => () => me.showPage(p);
      const cookie = (fn) => fn.then((r) => r && me.send('toast', typeof r === 'object' && r.added != null ? `Loaded ${r.added} cookies for ${r.sites.join(', ')}` : 'Done')).catch((e) => me.send('toast', e.message));
      Menu.buildFromTemplate([
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => me.newTab() },
        { label: me.shelf.marked(me.tab()?.url) ? 'Remove Bookmark' : 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', enabled: /^https?:/.test(me.tab()?.url || ''), click: () => me.action('mark') },
        { type: 'separator' },
        { label: 'Bookmarks', click: page('bookmarks') },
        { label: 'History', accelerator: 'CmdOrCtrl+Y', click: page('history') },
        { label: 'Downloads', click: page('downloads') },
        { label: 'Extensions', click: page('extensions') },
        { type: 'separator' },
        { label: 'Import Cookies…', click: () => cookie(me.importCookies(null)) },
        { label: 'Export Cookies…', click: () => cookie(me.exportCookies('')) },
        { type: 'separator' },
        { label: 'Notes and Logins', accelerator: 'CmdOrCtrl+Shift+N', click: goHome(true) },
        { label: 'All Profiles', accelerator: 'CmdOrCtrl+Shift+P', click: goHome(false) },
        { label: 'Find in Page', accelerator: 'CmdOrCtrl+F', click: () => { me.win.webContents.focus(); me.send('find'); } },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: page('settings') },
        { type: 'separator' },
        { label: 'Developer Tools', click: () => me.action('devtools') },
        { label: 'Close This Profile', click: () => me.win.close() },
      ]).popup({ window: me.win, x: Math.round(x), y: Math.round(y) });
    },
    setting: (_e, k, v) => me.setting(k, v), clear: (_e, what) => me.clear(what), suggest: (_e, q) => me.shelf.suggest(String(q)),
    shots: async () => { await me.snap(me.tab(), 320); return Object.fromEntries(me.tabs.map((t) => [t.id, t.shot || ''])); },
    extAdd: async (_e, link) => { const n = await me.extensions.addFromStore(link); me.push(); return n; },
    extFolder: async () => { const n = await me.extensions.addFolder(TEST ? process.env.SHARK_TEST_FOLDER : ''); me.push(); return n; },
    extToggle: async (_e, id, on) => { try { await me.extensions.toggle(id, on); } finally { me.push(); } },
    extRemove: (_e, id) => { me.extensions.remove(id); me.push(); },
    extUpdate: async () => { const n = await me.extensions.update(); me.push(); return n; },
    extOptions: (_e, id) => { me.newTab(me.extensions.options(id)); },
    extClick: (_e, id, r, up) => me.extensions.click(id, { x: r.x, y: r.y, width: r.width, height: r.height }, up),
    importCookies: (_e, text) => me.importCookies(text ?? null), exportCookies: (_e, site) => me.exportCookies(site || ''),
  });

  function menu() {
    const act = (name, arg) => () => me?.action(name, arg);
    const ui = (ev) => () => { me?.win.webContents.focus(); me?.send(ev); };
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { label: 'File', submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: act('newTab') },
        { label: 'All Profiles', accelerator: 'CmdOrCtrl+Shift+P', click: goHome(false) },
        { label: 'Notes and Logins', accelerator: 'CmdOrCtrl+Shift+N', click: goHome(true) }, { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => {
          const f = BrowserWindow.getFocusedWindow();
          if (f && f !== me.win) f.close(); else if (me.tabs.length > 1 || me.tab()?.url) me.closeTab(); else me.win.close();
        } },
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', click: () => me.win.close() },
      ] },
      { role: 'editMenu' },
      { label: 'View', submenu: [
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: act('mark') }, { label: 'Bookmarks', click: act('page', 'bookmarks') }, { label: 'History', accelerator: 'CmdOrCtrl+Y', click: act('page', 'history') }, { label: 'Downloads', click: act('page', 'downloads') }, { label: 'Extensions', click: act('page', 'extensions') }, { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: act('page', 'settings') }, { type: 'separator' },
        { label: 'Import Cookies…', click: () => me.importCookies(null).then((r) => r && me.send('toast', `Loaded ${r.added} cookies for ${r.sites.join(', ')}`)).catch((e) => me.send('toast', e.message)) }, { label: 'Export Cookies…', click: () => me.exportCookies('').catch((e) => me.send('toast', e.message)) }, { type: 'separator' },
        { label: 'Address Bar', accelerator: 'CmdOrCtrl+L', click: ui('focus-address') }, { label: 'Find in Page', accelerator: 'CmdOrCtrl+F', click: ui('find') }, { type: 'separator' },
        { label: 'Back', accelerator: 'CmdOrCtrl+[', click: act('back') }, { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: act('forward') }, { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: act('reload') }, { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: act('zoom', 1) }, { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: act('zoom', -1) }, { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: act('zoom', 0) }, { type: 'separator' },
        { role: 'togglefullscreen' }, { label: 'Developer Tools', accelerator: 'CmdOrCtrl+Alt+I', click: act('devtools') },
      ] },
      { label: 'Tabs', submenu: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: n === 9 ? 'Last Tab' : `Tab ${n}`, accelerator: `CmdOrCtrl+${n}`, click: act('index', n) })) },
      { role: 'windowMenu' },
    ]));
  }
}
module.exports = { run };
