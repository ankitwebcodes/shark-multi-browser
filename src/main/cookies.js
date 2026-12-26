'use strict';
// Import and export a profile's cookies, so an account can be carried between browsers.
// Reads the common JSON shapes (Cookie-Editor, EditThisCookie, a bare array, or Netscape
// cookies.txt) and writes a JSON array that those tools also read.
const fs = require('fs');

const bool = (v) => v === true || v === 'true' || v === 1;
const host = (d) => String(d || '').replace(/^\./, '');

// One cookie, from any of the shapes, into Electron's cookies.set input.
function normalize(c, fallbackUrl) {
  if (!c || typeof c !== 'object') return null;
  const name = c.name ?? c.Name ?? c.key;
  if (name == null || name === '') return null;
  let domain = c.domain ?? c.Domain ?? c.host ?? '';
  const path = c.path ?? c.Path ?? '/';
  let secure = c.secure ?? c.Secure;
  if (secure == null) secure = true;
  if (!domain && fallbackUrl) { try { domain = new URL(fallbackUrl).hostname; } catch { /* none */ } }
  if (!domain) return null;
  const leadDot = String(domain).startsWith('.');
  const url = `http${bool(secure) ? 's' : ''}://${host(domain)}${path.startsWith('/') ? path : `/${path}`}`;
  const out = {
    url, name: String(name), value: String(c.value ?? c.Value ?? ''), path,
    secure: bool(secure), httpOnly: bool(c.httpOnly ?? c.HttpOnly ?? c.httponly),
    // A leading dot, or an explicit hostOnly:false, means the cookie covers subdomains.
    ...(leadDot || c.hostOnly === false ? { domain: `.${host(domain)}` } : {}),
  };
  const exp = c.expirationDate ?? c.expires ?? c.Expires ?? c.expiry;
  if (exp && !bool(c.session) && exp !== 'Session') {
    const n = Number(exp);
    if (Number.isFinite(n) && n > 0) out.expirationDate = n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }
  const ss = c.sameSite ?? c.SameSite;
  if (ss) {
    const m = String(ss).toLowerCase();
    // Check "none"/"no_restriction" first: the word "restriction" itself contains "strict".
    out.sameSite = /none|no_rest|unspec/.test(m) ? 'no_restriction' : m.includes('lax') ? 'lax' : m.includes('strict') ? 'strict' : 'no_restriction';
  }
  if (out.sameSite === 'no_restriction') out.secure = true; // Chromium requires it
  return out;
}

// Netscape cookies.txt: tab-separated, one cookie per line.
function parseNetscape(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const p = line.split('\t');
    if (p.length < 7) continue;
    out.push({ domain: p[0], hostOnly: p[1].toUpperCase() !== 'TRUE', path: p[2], secure: p[3].toUpperCase() === 'TRUE', expirationDate: Number(p[4]) || 0, name: p[5], value: p.slice(6).join('\t') });
  }
  return out;
}

function parse(text, fallbackUrl) {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  let rows;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const data = JSON.parse(trimmed);
    rows = Array.isArray(data) ? data : data.cookies || data.Cookies || (data.name ? [data] : null);
    if (!rows) throw new Error('That file has no cookies in it');
  } else if (/\t/.test(trimmed)) {
    rows = parseNetscape(trimmed);
  } else {
    throw new Error('This is not a cookie file. Export from a cookie tool as JSON.');
  }
  const cookies = rows.map((c) => normalize(c, fallbackUrl)).filter(Boolean);
  if (!cookies.length) throw new Error('No usable cookies were found in that file');
  return cookies;
}

// Loads cookies into the session. Returns how many went in, and which sites they cover.
async function importInto(session, text, fallbackUrl) {
  const cookies = parse(text, fallbackUrl);
  let added = 0; const sites = new Set(); const failed = [];
  for (const c of cookies) {
    try { await session.cookies.set(c); added++; sites.add(host(c.domain || new URL(c.url).hostname)); }
    catch (e) { failed.push(`${c.name}: ${e.message}`); }
  }
  if (!added) throw new Error(`None of the ${cookies.length} cookies could be loaded. ${failed[0] || ''}`.trim());
  await session.cookies.flushStore().catch(() => {});
  return { added, total: cookies.length, sites: [...sites].sort() };
}

// Dumps the session's cookies in the Cookie-Editor JSON shape. domainFilter keeps one site.
async function exportFrom(session, domainFilter) {
  let all = await session.cookies.get({});
  if (domainFilter) { const d = host(domainFilter); all = all.filter((c) => host(c.domain) === d || host(c.domain).endsWith(`.${d}`)); }
  return all.map((c) => ({
    domain: c.domain, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
    hostOnly: !String(c.domain).startsWith('.'), session: c.session,
    sameSite: c.sameSite === 'no_restriction' ? 'no_restriction' : c.sameSite || 'unspecified',
    ...(c.expirationDate ? { expirationDate: Math.floor(c.expirationDate) } : {}),
  }));
}
function readFile(file) {
  const stat = fs.statSync(file);
  if (stat.size > 8e6) throw new Error('That file is too large to be a cookie file');
  return fs.readFileSync(file, 'utf8');
}
module.exports = { parse, normalize, importInto, exportFrom, readFile };
