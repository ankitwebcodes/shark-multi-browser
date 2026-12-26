'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDevice, DEVICES } = require('./devices');
const { checkProxy } = require('./proxy');

const COLORS = ['#ff6a3d', '#ffc145', '#7ddf64', '#3fd0c9', '#4aa8ff', '#9d8bff', '#ff7ab6', '#d9e4e6'];

function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// cipher = { encrypt(string) -> Buffer, decrypt(Buffer) -> string }
class Store {
  constructor(dir, cipher) {
    this.dir = dir; this.cipher = cipher;
    this.file = path.join(dir, 'profiles.json');
    this.vault = path.join(dir, 'notes');
    fs.mkdirSync(this.vault, { recursive: true, mode: 0o700 });
    this.data = { version: 1, profiles: [], pendingDelete: [] };
    if (fs.existsSync(this.file)) {
      // Throws on a damaged file, so that it is never replaced by an empty list.
      this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
      for (const p of this.data.profiles) if (p.notes === undefined) p.notes = fs.existsSync(this.notesFile(p.id)) ? 1 : 0;
    }
  }
  save() { writeAtomic(this.file, JSON.stringify(this.data, null, 1)); }
  get(id) {
    const p = this.data.profiles.find((x) => x.id === id);
    if (!p) throw new Error('That profile no longer exists');
    return p;
  }
  list() { return this.data.profiles.map((p) => this.view(p)); }
  view(p) {
    const { passEnc, ...proxy } = p.proxy || {};
    const d = getDevice(p.device);
    return { ...p, kind: d.kind, deviceLabel: d.label, tabs: undefined, bounds: undefined, proxy: p.proxy ? { ...proxy, hasPass: !!passEnc } : null };
  }
  clean(input, old) {
    const name = String(input.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Give the profile a name');
    let proxy = null;
    if (input.proxy) {
      const { pass, ...p } = checkProxy(input.proxy);
      proxy = p;
      // An undefined password means "keep the saved one", but only for the same server.
      const same = old?.proxy && old.proxy.host === p.host && old.proxy.port === p.port && old.proxy.user === p.user;
      if (pass) proxy.passEnc = this.cipher.encrypt(pass).toString('base64');
      else if (input.proxy.pass === undefined && same) proxy.passEnc = old.proxy.passEnc;
    }
    return {
      name, proxy,
      device: Object.hasOwn(DEVICES, input.device) ? input.device : 'mac',
      color: COLORS.includes(input.color) ? input.color : COLORS[this.data.profiles.length % COLORS.length],
      tags: [...new Set((input.tags || []).map((t) => String(t).trim().slice(0, 24)).filter(Boolean))].slice(0, 12),
    };
  }
  create(input) { return this.createMany([input])[0]; }
  createMany(inputs) {
    const made = inputs.map((i, n) => ({
      id: crypto.randomUUID(), ...this.clean({ color: COLORS[(this.data.profiles.length + n) % COLORS.length], ...i }),
      createdAt: Date.now(), openedAt: 0, tabs: [], ip: null, notes: 0, pinned: false, status: '',
    }));
    this.data.profiles.push(...made);
    this.save();
    return made;
  }
  update(id, input) {
    const p = this.get(id);
    const next = this.clean(input, p);
    const proxyChanged = JSON.stringify(next.proxy) !== JSON.stringify(p.proxy);
    Object.assign(p, next);
    if (proxyChanged) p.ip = null;
    this.save();
    return { profile: p, proxyChanged };
  }
  patch(id, fields) { Object.assign(this.get(id), fields); this.save(); }
  proxyOf(id) {
    const { proxy } = this.get(id);
    if (!proxy) return null;
    const { passEnc, ...p } = proxy;
    return { ...p, pass: passEnc ? this.cipher.decrypt(Buffer.from(passEnc, 'base64')) : '' };
  }
  remove(id) {
    this.get(id);
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id);
    this.data.pendingDelete.push(id);
    fs.rmSync(this.notesFile(id), { force: true });
    this.save();
  }
  notesFile(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid profile');
    return path.join(this.vault, `${id}.bin`);
  }
  // Throws when notes exist but can't be decrypted; callers must not save over them then.
  readNotes(id) {
    const f = this.notesFile(id);
    if (!fs.existsSync(f)) return { accounts: [], text: '' };
    return JSON.parse(this.cipher.decrypt(fs.readFileSync(f)));
  }
  writeNotes(id, notes) {
    this.get(id);
    this.readNotes(id);
    const s = (v) => String(v || '').slice(0, 5000);
    const accounts = (notes.accounts || []).map((a) => ({ id: s(a.id), site: s(a.site), login: s(a.login), password: s(a.password), extra: s(a.extra) }));
    writeAtomic(this.notesFile(id), this.cipher.encrypt(JSON.stringify({ accounts, text: String(notes.text || '').slice(0, 500000) })));
    this.patch(id, { notes: accounts.length + (notes.text ? 1 : 0) });
  }
}
module.exports = { Store, COLORS };
