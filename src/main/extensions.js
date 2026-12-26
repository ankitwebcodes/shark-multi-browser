'use strict';
const { app, dialog, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { openCrx, unzip } = require('./crx');
const TEST = !!process.env.SHARK_TEST;
const STORE = (TEST && process.env.SHARK_TEST_STORE) || 'https://clients2.google.com/service/update2/crx';
const SCARY = {
  '<all_urls>': 'Read and change your data on all websites', tabs: 'See your open tabs', cookies: 'Read and change cookies', history: 'Read your browsing history', webRequest: 'See your network requests',
  clipboardRead: 'Read what you copy', downloads: 'Manage your downloads', notifications: 'Show notifications', nativeMessaging: 'Talk to other apps on this Mac', debugger: 'Control pages with developer tools',
};
const storeId = (s) => (String(s).match(/(?:^|[/=])([a-p]{32})(?:$|[/?#&])/) || [])[1];

class Extensions {
  // win is the ProfileWindow; everything here is limited to that profile's session.
  constructor(win) {
    this.win = win; this.shelf = win.shelf; this.session = win.session;
    this.dir = path.join(app.getPath('userData'), 'Added Extensions');
    this.errors = new Map();
    this.api = new ElectronChromeExtensions({
      session: this.session,
      createTab: async (d) => { const t = win.newTab(d.url || '', { background: d.active === false }); await t.ready; return [t.view.webContents, win.win]; },
      selectTab: (wc) => { const t = win.tabs.find((x) => x.view.webContents === wc); if (t && t.id !== win.active) win.select(t.id); },
      removeTab: (wc) => { if (!wc.isDestroyed()) wc.close(); },
      createWindow: async (d) => { const t = win.newTab([].concat(d.url || '')[0]); await t.ready; return win.win; },
      removeWindow: () => {},
      requestPermissions: async (ext, p) => (await this.ask(`Let "${ext.name}" do more?`, this.describe([...(p.permissions || []), ...(p.origins || [])]), 'Allow')),
    });
  }
  get list() { return this.shelf.data.extensions; }
  async ask(message, detail, yes) {
    if (TEST) return true;
    const r = await dialog.showMessageBox(this.win.win, { message, detail, buttons: [yes, 'Cancel'], defaultId: 0, cancelId: 1 });
    return r.response === 0;
  }
  describe(perms) {
    const all = perms.some((p) => /^(<all_urls>|(\*|https?):\/\/\*\/)/.test(p)); const hosts = perms.filter((p) => p.includes('://') && !/:\/\/\*\//.test(p));
    const lines = [all && SCARY['<all_urls>'], !all && hosts.length && `Read and change your data on ${hosts.slice(0, 4).join(', ')}${hosts.length > 4 ? ` and ${hosts.length - 4} more` : ''}`, ...perms.map((p) => p !== '<all_urls>' && SCARY[p])];
    return [...new Set(lines.filter(Boolean))].map((l) => `•  ${l}`).join('\n') || 'It asks for no special access.';
  }
  async loadAll() { await Promise.all(this.list.filter((x) => x.on).map((x) => this.load(x).catch(() => {}))); }
  async load(x) {
    try { const e = await this.session.extensions.loadExtension(x.path, { allowFileAccess: false }); this.errors.delete(x.id); return e; }
    catch (e) { this.errors.set(x.id, e.message.replace(x.path, '').slice(0, 300)); throw e; }
  }
  manifest(dir) {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
    let words = {}; // names can point to a translation file
    try { words = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(dir, '_locales', path.basename(m.default_locale), 'messages.json'), 'utf8').replace(/^\uFEFF/, ''))).map(([k, v]) => [k.toLowerCase(), v.message])); } catch { /* none */ }
    const tr = (s) => String(s || '').replace(/__MSG_(.+?)__/g, (_a, k) => words[k.toLowerCase()] || '');
    return { raw: m, name: tr(m.name) || 'Extension', about: tr(m.description), version: String(m.version) };
  }
  icon(x) {
    try {
      const { raw } = this.manifest(x.path); const a = raw.action || raw.browser_action || {}; const set = typeof a.default_icon === 'string' ? { 16: a.default_icon } : a.default_icon || raw.icons || {};
      const file = path.resolve(x.path, `.${path.sep}${set[Object.keys(set).sort((p, q) => q - p)[0]]}`);
      if (!file.startsWith(path.resolve(x.path) + path.sep)) return '';
      const img = nativeImage.createFromPath(file); return img.isEmpty() ? '' : img.resize({ width: 40, quality: 'best' }).toDataURL();
    } catch { return ''; }
  }
  // link: a Chrome Web Store link or an extension ID. The download uses the profile's proxy.
  async addFromStore(link, quiet) {
    const id = storeId(link); if (!id) throw new Error('Paste a Chrome Web Store link or an extension ID');
    const u = new URL(STORE);
    for (const [k, v] of Object.entries({ response: 'redirect', acceptformat: 'crx2,crx3', prodversion: process.versions.chrome, x: `id=${id}&installsource=ondemand&uc` })) u.searchParams.set(k, v);
    let r; try { r = await this.session.fetch(u.href); } catch { throw new Error('Could not reach the Chrome Web Store'); }
    if (!r.ok || r.status === 204) throw new Error('The Chrome Web Store has no version of this extension for this browser');
    const crx = openCrx(Buffer.from(await r.arrayBuffer()));
    if (crx.id !== id) throw new Error('The store sent a different extension, so it was not added');
    const tmp = path.join(this.dir, `new-${id}`); fs.rmSync(tmp, { recursive: true, force: true });
    try {
      unzip(crx.zip, tmp);
      const m = this.manifest(tmp), old = this.list.find((x) => x.id === id);
      if (old && old.version === m.version && old.on && !this.errors.has(id)) { if (quiet) return null; throw new Error(`${m.name} is already added`); }
      const perms = [...(m.raw.permissions || []), ...(m.raw.host_permissions || []), ...(m.raw.content_scripts || []).flatMap((c) => c.matches || [])].filter((p) => typeof p === 'string');
      const more = !old || perms.some((p) => !(old.perms || []).includes(p));
      if (more && !(await this.ask(`Add "${m.name}" to this profile?`, `It can:\n${this.describe(perms)}`, 'Add Extension'))) return null;
      m.raw.key = crx.key; fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(m.raw)); // keeps the store ID
      const to = path.join(this.dir, id, `${m.version.replace(/[^\d.]/g, '')}-${Date.now()}`); fs.mkdirSync(path.dirname(to), { recursive: true });
      if (old) this.unload(id);
      fs.renameSync(tmp, to);
      const x = { id, path: to, on: true, store: true, name: m.name, about: m.about, version: m.version, perms };
      try { await this.load(x); } catch (e) { fs.rmSync(to, { recursive: true, force: true }); if (old?.on) await this.load(old).catch(() => {}); throw new Error(`${m.name} can't run in this browser. ${e.message.replace(to, '').slice(0, 160)}`); }
      this.shelf.data.extensions = [...this.list.filter((y) => y.id !== id), x]; this.shelf.save(true);
      if (old) fs.rmSync(old.path, { recursive: true, force: true });
      return m.name;
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  async addFolder(dir) {
    if (!dir) { const r = await dialog.showOpenDialog(this.win.win, { properties: ['openDirectory'], message: 'Choose the folder that holds manifest.json' }); if (r.canceled) return null; dir = r.filePaths[0]; }
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) throw new Error('That folder has no manifest.json');
    const m = this.manifest(dir); const e = await this.load({ id: dir, path: dir });
    this.shelf.data.extensions = [...this.list.filter((y) => y.id !== e.id), { id: e.id, path: dir, on: true, store: false, name: m.name, about: m.about, version: m.version }]; this.shelf.save(true);
    return m.name;
  }
  find(id) { const x = this.list.find((y) => y.id === id); if (!x) throw new Error('That extension is not here any more'); return x; }
  unload(id) { if (this.session.extensions.getExtension(id)) this.session.extensions.removeExtension(id); }
  async toggle(id, on) { const x = this.find(id); if (on) await this.load(x); else this.unload(id); x.on = !!on; this.shelf.save(true); }
  remove(id) {
    const x = this.find(id); this.unload(id); this.errors.delete(id); this.shelf.data.extensions = this.list.filter((y) => y !== x); this.shelf.save(true);
    if (x.store) fs.rmSync(path.join(this.dir, id), { recursive: true, force: true }); // a folder you chose yourself is left alone
  }
  async update() { let n = 0; for (const x of [...this.list]) if (x.store && x.on && await this.addFromStore(x.id, true).catch(() => null)) n++; return n; }
  options(id) { const { raw } = this.manifest(this.find(id).path); const p = raw.options_page || raw.options_ui?.page; return p ? `chrome-extension://${id}/${p.replace(/^\//, '')}` : ''; }
  view() {
    const badges = new Map(this.api.api.browserAction.getState().actions.map((a) => [a.id, a])); const tab = this.win.tab()?.view.webContents?.id;
    return this.list.map((x) => {
      const a = badges.get(x.id); this.icons ??= new Map(); if (!this.icons.has(x.path)) this.icons.set(x.path, this.icon(x));
      let opt = ''; try { opt = this.options(x.id); } catch { /* files are gone */ }
      return { id: x.id, name: x.name, about: x.about, version: x.version, on: x.on, store: x.store, icon: this.icons.get(x.path), error: this.errors.get(x.id) || '', button: !!a && x.on, badge: a?.tabs[tab]?.text ?? a?.text ?? '', options: !!opt };
    });
  }
  // rect is the button's place in the window; the popup opens next to it.
  click(id, rect, up) { this.api.api.browserAction.activateClick({ eventType: 'click', extensionId: id, tabId: this.win.tab().view.webContents.id, anchorRect: rect, alignment: up ? 'top' : '' }); }
}
module.exports = { Extensions, storeId };
