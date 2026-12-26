'use strict';
// What one browser remembers for itself: settings, bookmarks, history, downloads, extensions.
// It lives in that profile's own folder and is erased with it.
const fs = require('fs');
const path = require('path');
const DEFAULTS = { search: 'google', startup: 'continue', home: '', theme: 'system', zoom: 100, lang: '', downloads: '', ask: false, media: 'ask', notifications: 'ask', desktopSite: false };
const CHOICES = {
  search: ['google', 'duckduckgo', 'bing'], startup: ['continue', 'new', 'home'], theme: ['system', 'light', 'dark'], zoom: [75, 90, 100, 110, 125, 150],
  lang: ['', 'en-US', 'en-GB', 'en-IN', 'hi-IN', 'es-ES', 'fr-FR', 'de-DE', 'pt-BR', 'ar-SA'], media: ['ask', 'block'], notifications: ['ask', 'block'], ask: [true, false], desktopSite: [true, false],
};
const SEARCH = { google: 'https://www.google.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=', bing: 'https://www.bing.com/search?q=' };

class Shelf {
  constructor(dir) {
    this.file = path.join(dir, 'shark.json');
    this.data = { settings: {}, bookmarks: [], history: [], downloads: [], extensions: [] };
    if (fs.existsSync(this.file)) {
      try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
      catch { fs.copyFileSync(this.file, `${this.file}.damaged`); }
    }
    this.settings = { ...DEFAULTS, ...this.data.settings };
  }
  save(now) {
    clearTimeout(this.timer);
    if (!now) { this.timer = setTimeout(() => this.save(true), 400); return; }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify({ ...this.data, settings: this.settings }), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
  set(key, value) {
    if (CHOICES[key] ? !CHOICES[key].includes(value) : !['home', 'downloads'].includes(key)) throw new Error('That setting is not available');
    this.settings[key] = CHOICES[key] ? value : String(value).slice(0, 2000); this.save(true);
  }
  visit(url, title) {
    const h = this.data.history;
    if (h[0]?.url === url) h[0].at = Date.now(); else h.unshift({ url, title: title || url, at: Date.now() });
    h.length = Math.min(h.length, 3000); this.save();
  }
  titled(url, title) { const v = this.data.history.find((x) => x.url === url); if (v) { v.title = String(title).slice(0, 300); this.save(); } }
  marked(url) { return this.data.bookmarks.some((b) => b.url === url); }
  toggleMark(url, title) {
    if (this.marked(url)) this.data.bookmarks = this.data.bookmarks.filter((b) => b.url !== url);
    else this.data.bookmarks.push({ url, title: String(title || url).slice(0, 300) });
    this.save(true);
  }
  suggest(q) {
    q = q.toLowerCase(); const seen = new Set();
    return [...this.data.bookmarks, ...this.data.history].filter((x) => (x.url + x.title).toLowerCase().includes(q) && !seen.has(x.url) && seen.add(x.url)).slice(0, 8).map(({ url, title }) => ({ url, title }));
  }
}
module.exports = { Shelf, SEARCH };
