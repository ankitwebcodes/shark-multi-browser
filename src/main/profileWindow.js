'use strict';
const { BrowserWindow, WebContentsView, Menu, app, clipboard, dialog, nativeTheme, screen, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { getDevice, applyDevice } = require('./devices');
const { Relay, checkIp } = require('./proxy');
const { Shelf, SEARCH } = require('./shelf');
const { Extensions, storeId } = require('./extensions');
const cookies = require('./cookies');

const TOP = 88;          // tab strip + toolbar
const PHONE_TOP = 46;    // slim bar above a phone
const PAGES = ['settings', 'extensions', 'bookmarks', 'history', 'downloads'];
const MAC = process.platform === 'darwin';
const TEST = !!process.env.SHARK_TEST;
const prepared = new Set(); // sessions that already have their listeners

function toUrl(text, search = SEARCH.google) {
  const s = String(text).trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) { try { return new URL(s).href; } catch { /* search for it */ } }
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/.test(s)) return `http://${s}`;
  if (/^[^\s/:]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(s)) return `https://${s}`;
  return search + encodeURIComponent(s);
}

class ProfileWindow {
  constructor(profile, store, hooks) {
    this.id = profile.id; this.store = store; this.hooks = hooks;
    this.tabs = []; this.active = null; this.seq = 0;
    this.base = getDevice(profile.device);
    this.shelf = new Shelf(app.getPath('userData'));
    this.session = session.fromPartition(`persist:profile-${this.id}`);
  }
  // "Desktop site" on a phone keeps the phone around the page but asks for the Mac version.
  get device() { return this.base.kind === 'phone' && this.shelf.settings.desktopSite ? { ...getDevice('mac'), kind: 'phone', skin: this.base.skin } : this.base; }
  get profile() { return this.store.get(this.id); }

  async open() {
    nativeTheme.themeSource = this.shelf.settings.theme;
    this.setupSession();
    await this.applyProxy();
    const phone = this.base.kind === 'phone', windows = this.base.skin === 'windows';
    const area = screen.getPrimaryDisplay().workArea;
    const b = this.profile.bounds?.phone === phone ? this.profile.bounds : null;
    const seen = b && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
    this.win = new BrowserWindow({
      width: b?.width || (phone ? this.base.screen[0] + 68 : 1320), height: b?.height || (phone ? Math.min(area.height, this.base.screen[1] + PHONE_TOP + 40) : 860), ...(seen ? { x: b.x, y: b.y } : {}),
      minWidth: phone ? 340 : 760, minHeight: 520, title: this.profile.name, show: false,
      backgroundColor: '#07171d', titleBarStyle: windows ? 'hidden' : MAC ? 'hiddenInset' : 'default', trafficLightPosition: { x: 14, y: 14 },
      webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
    });
    if (windows && MAC) this.win.setWindowButtonVisibility(false); // a Windows profile draws its own buttons on the right
    this.hooks.guard(this.win.webContents);
    this.keys(this.win.webContents);
    this.win.on('page-title-updated', (e) => e.preventDefault());
    this.win.on('resize', () => this.layout());
    this.win.on('close', () => {
      this.saveTabs(); this.shelf.save(true);
      this.store.patch(this.id, { bounds: { ...this.win.getNormalBounds(), max: this.win.isMaximized() || this.win.isFullScreen(), phone } });
      this.session.flushStorageData(); this.session.cookies.flushStore().catch(() => {});
    });
    this.win.on('closed', () => {
      this.closed = true;
      for (const t of this.tabs) if (!t.view.webContents?.isDestroyed()) t.view.webContents?.close();
      this.relay?.stop();
      this.hooks.closed(this);
    });
    await this.win.loadFile(path.join(__dirname, '../ui/browser.html'));
    if (!phone && (!b || b.max)) this.win.maximize(); // a desktop profile fills the screen until it is resized
    this.win.show();
    this.extensions = new Extensions(this);
    await this.extensions.loadAll();
    const { startup, home } = this.shelf.settings;
    const saved = startup === 'continue' ? this.profile.tabs || [] : startup === 'home' && home ? [this.url(home)] : [];
    if (saved.length) for (const url of saved) this.newTab(url, { background: true }); else this.newTab();
    this.select(this.tabs[0].id);
    this.checkIp();
  }

  setupSession() {
    const ses = this.session;
    ses.setUserAgent(this.device.ua, this.shelf.settings.lang ? `${this.shelf.settings.lang},${this.shelf.settings.lang.split('-')[0]}` : undefined);
    if (prepared.has(this.id)) return;
    prepared.add(this.id);
    const quiet = ['fullscreen', 'clipboard-sanitized-write', 'pointerLock'];
    const answers = new Map();
    const names = { media: 'use your camera or microphone', notifications: 'send you notifications', 'clipboard-read': 'read your clipboard' };
    ses.setPermissionCheckHandler((_wc, perm, origin) => quiet.includes(perm) || answers.get(`${origin.replace(/\/$/, '')} ${perm}`) === true);
    ses.setPermissionRequestHandler(async (wc, perm, done, details) => {
      if (quiet.includes(perm)) return done(true);
      const me = this.hooks.current(this.id);
      if (!names[perm] || !me || me.closed || this.shelf.settings[perm] === 'block') return done(false);
      let origin; try { origin = new URL(details.securityOrigin || details.requestingUrl).origin; } catch { return done(false); }
      const key = `${origin} ${perm}`;
      if (!answers.has(key)) {
        const { response } = await dialog.showMessageBox(me.win, { message: `${origin} wants to ${names[perm]}`, buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1 });
        answers.set(key, response === 0);
      }
      done(answers.get(key));
    });
    ses.on('will-download', (_e, item) => {
      const set = this.shelf.settings;
      const dir = set.downloads && fs.existsSync(set.downloads) ? set.downloads : app.getPath('downloads');
      const base = path.parse(path.basename(item.getFilename()) || 'download');
      let file = path.join(dir, base.base);
      for (let n = 1; fs.existsSync(file); n++) file = path.join(dir, `${base.name} (${n})${base.ext}`);
      if (set.ask) item.setSaveDialogOptions({ defaultPath: file }); else item.setSavePath(file);
      const rec = { name: path.basename(file), path: file, url: item.getURL().slice(0, 500), at: Date.now(), state: 'going' };
      this.shelf.data.downloads.unshift(rec); this.shelf.data.downloads.length = Math.min(200, this.shelf.data.downloads.length);
      const say = (m) => this.hooks.current(this.id)?.send('toast', m);
      say(`Downloading ${path.basename(file)}`);
      item.once('done', (_x, state) => {
        rec.state = state; rec.path = item.getSavePath() || file; rec.name = path.basename(rec.path); this.shelf.save(); this.hooks.current(this.id)?.push();
        if (state !== 'cancelled') say(state === 'completed' ? `Saved ${path.basename(file)} ` : `Download failed: ${path.basename(file)}`);
      });
    });
  }

  async applyProxy() {
    const proxy = this.store.proxyOf(this.id); // may throw; the old proxy then stays in place
    const old = this.relay;
    this.relay = null;
    if (proxy) {
      this.relay = await new Relay(proxy).start();
      await this.session.setProxy({ mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${this.relay.port}` });
    } else {
      await this.session.setProxy({ mode: 'system' });
    }
    old?.stop();
    await this.session.closeAllConnections();
    for (const t of this.tabs) this.webrtc(t.view.webContents);
  }
  // WebRTC can send traffic around a proxy, so it is limited to proxied routes.
  webrtc(wc) { wc.setWebRTCIPHandlingPolicy(this.relay ? 'disable_non_proxied_udp' : 'default'); }

  async profileChanged(proxyChanged) {
    this.win.setTitle(this.profile.name);
    if (proxyChanged) {
      await this.applyProxy();
      for (const t of this.tabs) if (t.url) t.view.webContents.reload();
      this.checkIp();
    }
    this.push();
  }

  async checkIp() {
    this.ip = { checking: true }; this.push();
    const relay = this.relay;
    let proxy;
    try { proxy = this.store.proxyOf(this.id); } catch (e) { this.ip = { ok: false, error: e.message }; return this.push(); }
    const r = await checkIp(proxy);
    if (this.closed || relay !== this.relay) return;
    this.ip = r;
    this.store.patch(this.id, { ip: r }); this.hooks.changed(); this.push();
  }

  newTab(url = '', { background = false, options } = {}) {
    const view = options?.webContents
      ? new WebContentsView({ webContents: options.webContents })
      : new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true } });
    const wc = view.webContents;
    const tab = { id: ++this.seq, view, url: '', title: 'New tab', icon: '', loading: false, error: null };
    this.tabs.push(tab);
    this.win.contentView.addChildView(view);
    view.setVisible(false);
    view.setBackgroundColor('#ffffff');
    view.setBorderRadius(0);
    this.keys(wc);
    this.webrtc(wc);
    // Device settings need a live page to attach to, so a new tab starts on a blank one.
    // tab.ready must be set before addTab, which can select this tab and lay out the window.
    tab.scale = this.stage().scale;
    tab.ready = (options?.webContents ? Promise.resolve() : wc.loadURL('about:blank'))
      .then(() => applyDevice(wc, this.device, tab.scale)).catch((e) => console.error('device mode:', e.message));
    this.extensions?.api.addTab(wc, this.win);

    const upd = () => { if (!this.closed) this.push(); };
    wc.on('did-start-loading', () => { tab.loading = !!tab.url; upd(); });
    wc.on('did-stop-loading', () => { tab.loading = false; upd(); });
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { tab.error = null; this.layout(); } });
    const nav = () => { const u = wc.getURL(); if (u && u !== 'about:blank') { const first = !tab.url; tab.url = u; if (first) this.layout(); } upd(); };
    wc.on('did-navigate', () => {
      const h = wc.navigationHistory;
      if (h.length() > 1 && h.getEntryAtIndex(0)?.url === 'about:blank') h.removeEntryAtIndex(0); // Back must not lead to the blank page
      tab.icon = ''; nav(); tab.page = '';
      if (/^https?:/.test(tab.url)) { this.shelf.visit(tab.url, wc.getTitle()); wc.setZoomFactor(this.shelf.settings.zoom / 100); } this.saveTabs();
    });
    wc.on('did-navigate-in-page', nav);
    wc.on('page-title-updated', (_e, t) => { if (t !== 'about:blank') { tab.title = t; this.shelf.titled(tab.url, t); } upd(); });
    wc.on('page-favicon-updated', (_e, icons) => { this.loadIcon(tab, icons[0]); });
    wc.on('did-fail-load', (_e, code, desc, failed, main) => {
      if (!main || code === -3) return;
      tab.error = { code, desc, proxy: !!this.relay && /PROXY|TUNNEL|EMPTY_RESPONSE|CONNECTION_CLOSED/.test(desc), detail: this.relay?.lastError || '' };
      tab.url = failed; this.layout(); upd();
    });
    wc.on('render-process-gone', () => { tab.error = { desc: 'This page stopped working' }; this.layout(); upd(); });
    wc.on('will-navigate', (e) => { if (!/^(https?|about|blob|data|chrome-extension):/i.test(e.url)) e.preventDefault(); });
    wc.on('enter-html-full-screen', () => { this.full = true; this.layout(); });
    wc.on('leave-html-full-screen', () => { this.full = false; this.layout(); });
    wc.on('found-in-page', (_e, r) => this.send('found', { n: r.activeMatchOrdinal, of: r.matches }));
    wc.on('context-menu', (_e, p) => this.contextMenu(wc, p));
    wc.on('destroyed', () => { if (!this.closed) this.dropTab(tab); });
    wc.setWindowOpenHandler(({ url: u, disposition }) => {
      if (u && !/^(https?:|about:blank|blob:|chrome-extension:)/i.test(u)) return { action: 'deny' };
      return {
        action: 'allow',
        createWindow: (o) => this.newTab('', { background: disposition === 'background-tab', options: o }).view.webContents,
      };
    });
    if (url) { tab.url = url; tab.title = url; this.load(tab, url); }
    if (!background) this.select(tab.id); else this.push();
    return tab;
  }
  async loadIcon(tab, url) {
    if (!url) return;
    // Icons are fetched in the profile's own session, so they use its proxy too.
    try {
      if (!url.startsWith('data:image/')) {
        const r = await this.session.fetch(url);
        const type = r.headers.get('content-type') || '';
        if (!r.ok || !type.startsWith('image/')) return;
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length > 200000) return;
        url = `data:${type.split(';')[0]};base64,${b.toString('base64')}`;
      }
      tab.icon = url; if (!this.closed) this.push();
    } catch { /* the tab keeps its letter icon */ }
  }
  async load(tab, url) {
    await tab.ready;
    if (!tab.view.webContents || tab.view.webContents.isDestroyed()) return;
    tab.view.webContents.loadURL(url).catch(() => {}); // did-fail-load reports it
  }
  tab(id = this.active) { return this.tabs.find((t) => t.id === id); }
  select(id) {
    const t = this.tab(id); if (!t) return;
    this.active = id; this.over = false; this.layout(); this.push();
    this.extensions.api.selectTab(t.view.webContents);
    if (t.page) this.win.webContents.focus(); else if (t.url) t.view.webContents.focus(); else { this.win.webContents.focus(); this.send('focus-address'); }
  }
  closeTab(id = this.active) { const t = this.tab(id); if (t) t.view.webContents.close(); }
  dropTab(tab) {
    const i = this.tabs.indexOf(tab); if (i < 0) return;
    this.tabs.splice(i, 1);
    try { this.win.contentView.removeChildView(tab.view); } catch { /* already gone */ }
    if (!this.tabs.length) this.newTab();
    else if (this.active === tab.id) this.select(this.tabs[Math.min(i, this.tabs.length - 1)].id);
    else this.push();
    this.saveTabs();
  }
  saveTabs() {
    const urls = this.tabs.map((t) => t.url).filter((u) => /^https?:/.test(u));
    try { this.store.patch(this.id, { tabs: urls }); } catch { /* profile was deleted */ }
  }
  go(text) {
    const inner = String(text).trim().match(/^shark:\/*([a-z]+)\/?$/i)?.[1]?.toLowerCase();
    if (PAGES.includes(inner)) return this.showPage(inner);
    const url = this.url(text), t = this.tab(); if (!url || !t) return;
    t.page = ''; this.over = false; t.url = url; t.error = null; this.load(t, url); this.layout(); this.push(); t.view.webContents.focus();
  }
  url(text) { return toUrl(text, SEARCH[this.shelf.settings.search]); }
  // Settings and the like open in a tab of their own, or in the tab if it is empty.
  showPage(name) {
    let t = this.tabs.find((x) => x.page === name) || this.tab();
    if (t.url && t.page !== name) t = this.newTab('', { background: true });
    t.page = name; t.title = name[0].toUpperCase() + name.slice(1); t.icon = ''; t.error = null; this.select(t.id);
  }
  // Menus are drawn by the window itself, below the page. While one is open, a picture stands in for the page.
  async overlay(on) {
    let shot = '';
    if (on) shot = await this.snap(this.tab());
    this.over = !!on; this.layout(); return shot;
  }
  async snap(t, width) {
    if (!t?.url || t.page || t.error || t.view.webContents.isDestroyed() || !t.view.getVisible()) return '';
    try { let i = await t.view.webContents.capturePage(); if (i.isEmpty()) return ''; t.shot = `data:image/jpeg;base64,${i.resize({ width: 320 }).toJPEG(70).toString('base64')}`; return width ? t.shot : `data:image/jpeg;base64,${i.toJPEG(80).toString('base64')}`; } catch { return ''; }
  }
  // Windows profiles answer to Ctrl shortcuts on a Mac as well.
  keys(wc) {
    if (!MAC || this.base.skin !== 'windows') return;
    const map = { t: ['newTab'], w: ['closeTab'], r: ['reload'], l: 'focus-address', f: 'find', h: ['page', 'history'], j: ['page', 'downloads'], d: ['mark'], '=': ['zoom', 1], '-': ['zoom', -1], 0: ['zoom', 0] };
    wc.on('before-input-event', (e, i) => {
      const a = i.type === 'keyDown' && i.control && !i.meta && !i.alt && map[i.key.toLowerCase()]; if (!a) return;
      e.preventDefault(); if (Array.isArray(a)) this.action(...a); else { this.win.webContents.focus(); this.send(a); }
    });
  }
  async setting(key, value) {
    if (key === 'downloads') { const r = await dialog.showOpenDialog(this.win, { properties: ['openDirectory', 'createDirectory'] }); if (r.canceled) return; value = r.filePaths[0]; }
    if (key === 'home' && value) value = this.url(value);
    this.shelf.set(key, value);
    if (key === 'theme') nativeTheme.themeSource = value;
    if (key === 'zoom') for (const t of this.tabs) t.view.webContents.setZoomFactor(value / 100);
    if (key === 'lang' || key === 'desktopSite') {
      this.setupSession(); const { scale } = this.stage();
      for (const t of this.tabs) { t.view.webContents.setUserAgent(this.device.ua); await applyDevice(t.view.webContents, this.device, scale).catch(() => {}); if (t.url) t.view.webContents.reload(); }
      this.layout();
    }
    this.push();
  }
  async clear(what) {
    if (what === 'history') { this.shelf.data.history = []; this.shelf.save(true); for (const t of this.tabs) t.view.webContents.navigationHistory.clear(); }
    if (what === 'cache') await this.session.clearCache();
    if (what === 'cookies') { await this.session.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'websql'] }); for (const t of this.tabs) if (t.url) t.view.webContents.reload(); }
    if (what === 'downloads') { this.shelf.data.downloads = []; this.shelf.save(true); }
    this.push();
  }
  // Loads a cookie file into this profile, so its account is signed in. text, or a file chooser.
  async importCookies(text) {
    if (text == null) {
      let file;
      if (TEST) { file = process.env.SHARK_TEST_COOKIE_IN; if (!file) return null; }
      else { const r = await dialog.showOpenDialog(this.win, { message: 'Choose a cookie file (JSON or cookies.txt)', properties: ['openFile'], filters: [{ name: 'Cookies', extensions: ['json', 'txt'] }, { name: 'All files', extensions: ['*'] }] }); if (r.canceled) return null; file = r.filePaths[0]; }
      text = cookies.readFile(file);
    }
    const here = this.tab()?.url;
    const res = await cookies.importInto(this.session, text, /^https?:/.test(here) ? here : '');
    // Reload any open tab whose site just got cookies, so it shows as signed in.
    for (const t of this.tabs) { try { if (t.url && res.sites.some((d) => new URL(t.url).hostname.endsWith(d))) t.view.webContents.reload(); } catch { /* skip */ } }
    this.push();
    return res;
  }
  // Writes this profile's cookies to a file. site = only that domain; else everything.
  async exportCookies(site) {
    const list = await cookies.exportFrom(this.session, site || '');
    if (!list.length) throw new Error(site ? `This profile has no cookies for ${site} yet` : 'This profile has no cookies to export yet');
    const name = `${this.profile.name.replace(/[^\w.-]+/g, '-')}${site ? `-${site}` : ''}-cookies.json`.replace(/-+/g, '-');
    let file;
    if (TEST) { file = process.env.SHARK_TEST_COOKIE_OUT; if (!file) return null; }
    else { const r = await dialog.showSaveDialog(this.win, { message: 'Save cookies', defaultPath: name, filters: [{ name: 'Cookies', extensions: ['json'] }] }); if (r.canceled) return null; file = r.filePath; }
    fs.writeFileSync(file, JSON.stringify(list, null, 1), { mode: 0o600 });
    this.send('toast', `Exported ${list.length} cookie${list.length === 1 ? '' : 's'}`);
    return { saved: list.length, file };
  }
  windowButton(b) { if (b === 'min') this.win.minimize(); else if (b === 'max') { if (this.win.isMaximized()) this.win.unmaximize(); else this.win.maximize(); } else this.win.close(); }
  action(name, arg) {
    const wc = this.tab()?.view.webContents; if (!wc) return;
    const h = wc.navigationHistory;
    const acts = {
      back: () => h.canGoBack() && h.goBack(), forward: () => h.canGoForward() && h.goForward(),
      reload: () => { const t = this.tab(); if (t.error) this.go(t.url); else if (t.url) wc.reload(); },
      stop: () => wc.stop(), newTab: () => this.newTab(), closeTab: () => this.closeTab(arg),
      select: () => this.select(arg), go: () => this.go(arg), checkIp: () => this.checkIp(),
      find: () => { if (arg?.text) wc.findInPage(arg.text, { findNext: !arg.next, forward: !arg.back }); else wc.stopFindInPage('clearSelection'); },
      zoom: () => { const z = arg === 0 ? 0 : Math.max(-4, Math.min(5, wc.getZoomLevel() + arg * 0.5)); wc.setZoomLevel(z); },
      page: () => PAGES.includes(arg) && this.showPage(arg), overlay: () => this.overlay(arg), windowButton: () => this.windowButton(arg),
      mark: () => { const t = this.tab(); if (/^https?:/.test(t.url)) { this.shelf.toggleMark(t.url, t.title); this.send('toast', this.shelf.marked(t.url) ? 'Bookmark added' : 'Bookmark removed'); this.push(); } },
      unmark: () => { this.shelf.data.bookmarks = this.shelf.data.bookmarks.filter((b) => b.url !== arg); this.shelf.save(true); this.push(); },
      home: () => (this.shelf.settings.home ? this.go(this.shelf.settings.home) : this.newTab()),
      reveal: () => { const d = this.shelf.data.downloads[arg]; if (d) shell.showItemInFolder(d.path); },
      devtools: () => wc.openDevTools({ mode: 'detach' }),
      index: () => { const t = arg === 9 ? this.tabs.at(-1) : this.tabs[arg - 1]; if (t) this.select(t.id); },
    };
    return Object.hasOwn(acts, name) ? acts[name]() : undefined;
  }
  // Where the phone sits in the window; the interface draws its frame around this box.
  stage() {
    const [w, h] = this.win.getContentSize();
    if (this.base.kind !== 'phone') return { x: 0, y: TOP, w: Math.max(100, w), h: Math.max(100, h - TOP), scale: 1 };
    const { screen: [sw, sh], top, bottom } = this.base;
    const scale = Math.min(1.15, (h - PHONE_TOP - 28) / sh, (w - 28) / sw);
    const px = Math.round((w - sw * scale) / 2), py = Math.round(PHONE_TOP + 10 + Math.max(0, (h - PHONE_TOP - 28 - sh * scale) / 2));
    return { px, py, pw: sw, ph: sh, x: px, y: Math.round(py + top * scale), w: Math.round(sw * scale), h: Math.round((sh - top - bottom) * scale), top, bottom, scale };
  }
  layout() {
    if (this.closed) return;
    const s = this.stage(); const phone = this.base.kind === 'phone';
    const [w, h] = this.win.getContentSize();
    for (const t of this.tabs) {
      const show = t.id === this.active && !!t.url && !t.page && !t.error && !this.over;
      t.view.setBounds(this.full ? { x: 0, y: 0, width: w, height: h } : { x: s.x, y: s.y, width: s.w, height: s.h });
      t.view.setVisible(show);
      if (phone && this.device.screen && t.ready && t.scale !== s.scale) { t.scale = s.scale; t.ready = t.ready.then(() => applyDevice(t.view.webContents, this.device, s.scale)).catch(() => {}); }
    }
    this.send('stage', s);
  }
  state() {
    const t = this.tab(); const h = t && !t.view.webContents.isDestroyed() ? t.view.webContents.navigationHistory : null;
    const { settings, data } = this.shelf;
    return {
      skin: this.base.skin, settings, page: t?.page || '', marked: !!t && this.shelf.marked(t.url), site: (() => { try { return /^https?:/.test(t?.url) ? new URL(t.url).hostname.replace(/^www\./, '') : ''; } catch { return ''; } })(), bookmarks: data.bookmarks, extensions: this.extensions.view(),
      storeItem: /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\/detail\//.test(t?.url || '') ? storeId(t.url) || '' : '',
      history: t?.page === 'history' ? data.history.slice(0, 500) : [], downloads: t?.page === 'downloads' ? data.downloads.map(({ name, at, state }) => ({ name, at, state })) : [],
      downloadsTo: settings.downloads || app.getPath('downloads'), maximized: this.win.isMaximized(),
      profile: this.store.view(this.profile), ip: this.ip, active: this.active, stage: this.stage(),
      canBack: !!h?.canGoBack(), canForward: !!h?.canGoForward(),
      tabs: this.tabs.map(({ id, url, title, icon, loading, error, page }) => ({ id, url, title, icon, loading, error, page: page || '' })),
    };
  }
  push() { if (!this.closed && this.extensions) this.send('state', this.state()); }
  send(name, data) { if (!this.closed && !this.win.isDestroyed()) this.win.webContents.send('shark-event', name, data); }

  contextMenu(wc, p) {
    const h = wc.navigationHistory, m = [];
    if (/^https?:/.test(p.linkURL)) m.push(
      { label: 'Open Link in New Tab', click: () => this.newTab(p.linkURL, { background: true }) },
      { label: 'Copy Link', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    if (p.mediaType === 'image') m.push({ label: 'Save Image', click: () => wc.downloadURL(p.srcURL) }, { label: 'Copy Image', click: () => wc.copyImageAt(p.x, p.y) }, { type: 'separator' });
    for (const s of p.dictionarySuggestions || []) m.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (p.isEditable) m.push({ role: 'undo' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (p.selectionText.trim()) m.push({ role: 'copy' });
    else m.push({ label: 'Back', enabled: h.canGoBack(), click: () => h.goBack() }, { label: 'Forward', enabled: h.canGoForward(), click: () => h.goForward() }, { label: 'Reload', click: () => wc.reload() });
    const more = this.extensions.api.getContextMenuItems(wc, p); if (more.length) m.push({ type: 'separator' }, ...more);
    m.push({ type: 'separator' }, { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(m).popup({ window: this.win });
  }
}
module.exports = { ProfileWindow, toUrl };
