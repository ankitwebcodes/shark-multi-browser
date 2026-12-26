'use strict';
const SITES = [['Facebook', 'https://www.facebook.com/', '#1877f2', 'f'], ['X', 'https://x.com/', '#000', 'X'], ['Instagram', 'https://www.instagram.com/', '#d62f7f', 'I'], ['LinkedIn', 'https://www.linkedin.com/', '#0a66c2', 'in'], ['TikTok', 'https://www.tiktok.com/', '#111', 'T'],
  ['YouTube', 'https://www.youtube.com/', '#e62117', 'Y'], ['Gmail', 'https://mail.google.com/', '#fff', 'M', '#c5221f'], ['Business Suite', 'https://business.facebook.com/', '#0866ff', 'B'], ['Reddit', 'https://www.reddit.com/', '#ff4500', 'R'], ['Pinterest', 'https://www.pinterest.com/', '#bd081c', 'P']];
const PAGE_TITLES = { settings: 'Settings', extensions: 'Extensions', bookmarks: 'Bookmarks', history: 'History', downloads: 'Downloads' };
const act = (n, a) => attempt(() => call('action', n, a));
let S = null; const tabNodes = new Map(); const url = $('#url');
if (!navigator.platform.startsWith('Mac')) document.body.classList.add('other');
$('#sites').append(...SITES.map(([n, u, b, l, f]) => el('button', { onclick: () => { stopSugg(); act('go', u); } }, el('b', { style: { '--b': b, '--f': f || '#fff' } }, l), n)));

/* ---------- tab strip ---------- */
function tabNode(t) {
  let n = tabNodes.get(t.id);
  if (!n) {
    n = el('div.tab', { onauxclick: (e) => e.button === 1 && act('closeTab', t.id) }, el('button', { role: 'tab', onclick: () => act('select', t.id) }, el('b'), el('span')), el('button.cl', { 'aria-label': 'Close tab', onclick: () => act('closeTab', t.id) }, icon('x')));
    tabNodes.set(t.id, n);
  }
  const main = n.firstChild; const title = t.title || t.url || 'New tab';
  $('span', main).textContent = title; main.title = title; main.setAttribute('aria-selected', String(t.id === S.active));
  const face = t.page ? `@${t.page}` : t.icon ? `i${t.icon}` : `L${title[0]}`;
  if (n.dataset.face !== face) {
    n.dataset.face = face;
    main.firstChild.replaceWith(t.page ? el('b', {}, icon({ settings: 'gear', extensions: 'puzzle', bookmarks: 'star', history: 'clock', downloads: 'download' }[t.page] || 'globe'))
      : t.icon ? el('img', { src: t.icon, alt: '' }) : el('b', {}, title.replace(/^https?:\/\/(www\.)?/, '')[0]?.toUpperCase() || 'N'));
  }
  n.classList.toggle('on', t.id === S.active); n.classList.toggle('busy', t.loading); return n;
}

/* ---------- toolbar ---------- */
let lastActive, typing = false;
function render() {
  const p = S.profile, t = S.tabs.find((x) => x.id === S.active), b = document.body;
  b.style.setProperty('--c', p.color);
  b.classList.toggle('phone', p.kind === 'phone'); b.classList.toggle('win', S.skin === 'windows');
  $('#winbtns').hidden = S.skin !== 'windows';
  if (!$('#who span')) $('#who').append(fin(''), el('span')); $('#who span').textContent = p.name;
  const nodes = S.tabs.map(tabNode); for (const [id, n] of tabNodes) if (!S.tabs.some((x) => x.id === id)) { n.remove(); tabNodes.delete(id); }
  nodes.forEach((n, i) => { if ($('#tabs').children[i] !== n) $('#tabs').insertBefore(n, $('#tabs').children[i] || null); });
  if (lastActive !== S.active) { tabNodes.get(S.active)?.scrollIntoView({ inline: 'nearest' }); typing = false; stopSugg(); }
  if (!typing) url.value = t?.page ? '' : (t?.url || '');
  url.placeholder = t?.page ? `Shark ${t.page}` : 'Search or type an address';
  lastActive = S.active;
  $('#back').disabled = !S.canBack; $('#forward').disabled = !S.canForward; $('#load').classList.toggle('on', !!t?.loading);
  $('#star').classList.toggle('on', !!S.marked); $('#star').disabled = !/^https?:/.test(t?.url || '');
  $('#star').title = S.marked ? 'Remove bookmark' : 'Bookmark this page';
  renderIp(p); renderExt();
  const inPage = !!t?.page;
  $('#start').hidden = !!t?.url || inPage; $('#oops').hidden = !t?.error || inPage; $('#page').hidden = !inPage; $('#frame').hidden = p.kind !== 'phone';
  $('#start h1').textContent = p.name; $('#hello').textContent = p.proxy ? 'Pick a site or type an address. Everything here goes through this profile\'s proxy.' : 'Pick a site or type an address. This profile has no proxy, so sites see your own IP.';
  if (t?.error) {
    $('#oops h1').textContent = t.error.proxy ? 'Blocked: the proxy failed' : 'This page didn\'t load';
    $('#oops p').textContent = t.error.proxy ? 'Nothing was sent from your own IP. Check the proxy in this profile\'s settings, then try again.' : 'Check the address and your connection, then try again.';
    $('#oops small').textContent = [t.error.proxy && t.error.detail, t.error.desc].filter(Boolean).join(' · ');
  }
  if (inPage) renderPage();
  if (p.kind === 'phone') {
    const d = new Date(); $('#phonebar .time').textContent = `${((d.getHours() + 11) % 12) + 1}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (!$('#phonebar .icons svg')) $('#phonebar .icons').append(icon('signal'), icon('wifi'), icon('battery'));
    $('#ptabs').textContent = S.tabs.length;
    $('#phonenav [data-i=back]').disabled = !S.canBack; $('#phonenav [data-i=forward]').disabled = !S.canForward;
  }
  stage(S.stage);
  if (suggOpen) placeSugg();
}
function renderIp(p) {
  const ip = S.ip || {}, B = $('#ip'); const place = ip.code || ip.country || '';
  B.replaceChildren(el('span', {}, ip.checking ? 'Checking IP…' : ip.ok ? `${p.proxy ? '' : 'Your IP: '}${ip.ip} ${place}` : p.proxy ? 'Proxy down' : 'IP unknown'));
  B.style.setProperty('--s', ip.checking ? 'var(--mist)' : ip.ok ? (p.proxy ? 'var(--glass)' : 'var(--amber)') : 'var(--bad)');
  B.title = ip.ok ? `${[ip.city, ip.country].filter(Boolean).join(', ')}. ${p.proxy ? 'This is the proxy IP.' : 'No proxy: sites see your own IP.'} Click to check again.` : `${ip.error || ''} Click to check again.`;
}
function renderExt() {
  const host = $('#ext'), buttons = (S.extensions || []).filter((x) => x.button);
  const keep = new Set();
  for (const x of buttons) {
    let n = [...host.children].find((c) => c.dataset.id === x.id);
    if (!n) { n = el('button.xbtn', { 'data-id': x.id, onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); attempt(() => call('extClick', x.id, { x: r.left, y: r.top, width: r.width, height: r.height }, false)); } }); host.append(n); }
    n.title = x.name; n.classList.toggle('off', !x.on);
    const face = `${x.icon ? 'i' : 'p'}${x.badge}`;
    if (n.dataset.face !== face) { n.dataset.face = face; n.replaceChildren(x.icon ? el('img', { src: x.icon, alt: x.name }) : icon('puzzle'), x.badge ? el('span.bdg', {}, x.badge.slice(0, 4)) : null); }
    keep.add(x.id);
  }
  for (const c of [...host.children]) if (!keep.has(c.dataset.id)) c.remove();
}
function stage(s) { for (const k of ['x', 'y', 'w', 'h', 'px', 'py', 'pw', 'ph']) if (s[k] != null) document.body.style.setProperty(`--${k}`, `${s[k]}px`); }

/* ---------- internal pages ---------- */
const SEARCHES = { google: 'Google', duckduckgo: 'DuckDuckGo', bing: 'Bing' };
const STARTUPS = { continue: 'Reopen my last tabs', new: 'Open a blank tab', home: 'Open my home page' };
const THEMES = { system: 'Match my Mac', light: 'Light', dark: 'Dark' };
const LANGS = { '': 'Browser default', 'en-US': 'English (US)', 'en-GB': 'English (UK)', 'en-IN': 'English (India)', 'hi-IN': 'Hindi', 'es-ES': 'Spanish', 'fr-FR': 'French', 'de-DE': 'German', 'pt-BR': 'Portuguese (Brazil)', 'ar-SA': 'Arabic' };
const set = (k, v) => attempt(() => call('setting', k, v));
function pick(key, map, cur) { const num = key === 'zoom'; const s = el('select', { onchange: (e) => set(key, num ? Number(e.target.value) : e.target.value) }, ...Object.entries(map).map(([v, t]) => el('option', { value: v }, t))); s.value = String(cur); return s; }
function toggle(key, on) { return el(`div.sw${on ? '.on' : ''}`, { role: 'switch', tabindex: '0', 'aria-checked': String(on), onclick: () => set(key, !on), onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); set(key, !on); } } }); }
const opt = (title, sub, control) => el('div.opt', {}, el('div.lab', {}, el('b', {}, title), sub ? el('span', {}, sub) : null), control);
const section = (name, ...rows) => el('div.sec', {}, el('h2', {}, name), ...rows.filter(Boolean));
const btn = (label, ico, fn, cls = '') => el(`button.btn ${cls}`, { onclick: fn }, ico ? icon(ico) : null, label);

function renderPage() {
  const g = S.settings || {};
  const build = {
    settings: () => el('div.pg', {}, el('h1', {}, 'Settings'), el('p.lede', {}, 'These apply to this profile only. Each profile keeps its own.'),
      section('Browsing',
        opt('Search engine', 'Used for the address bar', pick('search', SEARCHES, g.search)),
        opt('On start', 'What opens when you open this profile', pick('startup', STARTUPS, g.startup)),
        g.startup === 'home' ? opt('Home page', 'Opens on start and with the home button', el('input', { value: g.home || '', placeholder: 'https://…', onchange: (e) => set('home', e.target.value) })) : opt('Home page', 'The home button opens this', el('input', { value: g.home || '', placeholder: 'https://…', onchange: (e) => set('home', e.target.value) }))),
      section('Look and language',
        opt('Appearance', 'Light or dark', pick('theme', THEMES, g.theme)),
        opt('Page zoom', 'Default zoom for pages', pick('zoom', { 75: '75%', 90: '90%', 100: '100%', 110: '110%', 125: '125%', 150: '150%' }, g.zoom)),
        opt('Language', 'What websites see as your language', pick('lang', LANGS, g.lang)),
        S.profile.kind === 'phone' ? opt('Request desktop site', 'Load the computer version of pages', toggle('desktopSite', g.desktopSite)) : null),
      section('Site permissions',
        opt('Camera and microphone', 'When a site asks', pick('media', { ask: 'Ask each time', block: 'Always block' }, g.media)),
        opt('Notifications', 'When a site asks', pick('notifications', { ask: 'Ask each time', block: 'Always block' }, g.notifications))),
      section('Downloads',
        opt('Save files to', '', el('div', {}, el('div.val', { title: S.downloadsTo }, S.downloadsTo), '')),
        opt('Ask where to save each file', '', toggle('ask', g.ask)),
        el('div.rowbtns', {}, btn('Change folder…', 'folder', () => set('downloads', '')))),
      section('Accounts and cookies',
        opt('Import cookies', 'Load a cookie file to sign an account in', btn('Import…', 'download', () => importCookies())),
        opt('Export cookies', 'Save this profile\'s cookies to a file', btn('Export…', 'copy', () => attempt(() => call('exportCookies', ''))))),
      section('Clear data',
        el('div.rowbtns', {}, btn('Clear cookies & logins', 'lock', () => confirmClear('cookies', 'Sign out of every site in this profile?')), btn('Clear cache', '', () => call('clear', 'cache').then(() => toast('Cache cleared'))), btn('Clear history', 'clock', () => confirmClear('history', 'Erase this profile\'s history?'))))),
    extensions: () => {
      const list = S.extensions || [];
      return el('div.pg', {}, el('h1', {}, 'Extensions'), el('p.lede', {}, 'Add Chrome extensions to this profile. They run only here.'),
        el('div.addext', {}, el('input', { id: 'extlink', placeholder: 'Paste a Chrome Web Store link or extension ID', onkeydown: (e) => { if (e.key === 'Enter') addExt(); } }), btn('Add', 'plus', addExt, 'go'), btn('Load folder…', 'folder', () => attempt(() => call('extFolder').then((n) => n && toast(`Added ${n}`)))), list.some((x) => x.store) ? btn('Check for updates', 'reload', () => attempt(() => call('extUpdate').then((n) => toast(n ? `${n} updated` : 'Everything is up to date')))) : null),
        S.storeItem ? el('div.sec', {}, el('div.opt', {}, el('div.lab', {}, el('b', {}, 'Add the extension on this page?'), el('span', {}, 'This looks like a Chrome Web Store listing.')), btn('Add to this profile', 'plus', () => attempt(() => call('extAdd', S.storeItem).then((n) => n && toast(`Added ${n}`))), 'go'))) : null,
        list.length ? el('div', {}, ...list.map(extCard)) : el('div.empty', {}, icon('puzzle'), el('b', {}, 'No extensions yet'), el('div', {}, 'Paste a Chrome Web Store link above, such as an ad blocker or a cookie editor.')));
    },
    bookmarks: () => list('book', S.bookmarks || [], 'No bookmarks yet', 'Press the star in the address bar to save a page.', (bm) => el('div.item', {}, el('div.fav', {}, letter(bm)), el('div.tx', { onclick: () => act('go', bm.url) }, el('b', {}, bm.title || bm.url), el('span', {}, pretty(bm.url))), el('button.icon.x', { 'aria-label': 'Remove', onclick: () => act('unmark', bm.url) }, icon('trash')))),
    history: () => {
      const h = S.history || [];
      if (!h.length) return pageEmpty('clock', 'Nothing in history', 'Pages you visit in this profile show up here.');
      const groups = {}; for (const v of h) (groups[dayLabel(v.at)] ??= []).push(v);
      return el('div.pg', {}, el('h1', {}, 'History'), el('p.lede', {}, `${h.length} page${h.length === 1 ? '' : 's'} in this profile`),
        ...Object.entries(groups).flatMap(([day, items]) => [el('div.dgroup', {}, day), ...items.map((v) => el('div.item', {}, el('div.fav', {}, letter(v)), el('div.tx', { onclick: () => act('go', v.url) }, el('b', {}, v.title || v.url), el('span', {}, pretty(v.url))), el('span.when', {}, time(v.at))))]));
    },
    downloads: () => list('download', S.downloads || [], 'No downloads yet', 'Files you download in this profile show up here.', (d, i) => el('div.item.dl', {}, el('div.fav', {}, icon('download')), el('div.tx', { onclick: () => act('reveal', i) }, el('b', {}, d.name), el('span', {}, time(d.at))), el('b', { className: `state ${d.state}` }, d.state === 'completed' ? 'Done' : d.state === 'going' ? 'Downloading' : 'Stopped'))),
  };
  $('#page').replaceChildren((build[S.page] || (() => el('div.pg', {}, el('h1', {}, 'Shark'))))());
}
const list = (ico, arr, bigEmpty, smallEmpty, row) => (arr.length ? el('div.pg', {}, el('h1', {}, PAGE_TITLES[S.page]), el('p.lede', {}, `${arr.length} in this profile`), el('div.rowlist', {}, ...arr.map(row))) : pageEmpty(ico, bigEmpty, smallEmpty));
const pageEmpty = (ico, big, small) => el('div.pg', {}, el('h1', {}, PAGE_TITLES[S.page]), el('div.empty', {}, icon(ico), el('b', {}, big), el('div', {}, small)));
function extCard(x) {
  return el('div.xcard', {}, el('div.xi', {}, x.icon ? el('img', { src: x.icon, alt: '' }) : icon('puzzle')),
    el('div.meta', {}, el('b', {}, x.name), el('span.v', {}, ` ${x.version}`), x.error ? el('p.err', {}, x.error) : el('p', {}, x.about || ''),),
    el('div.acts', {}, x.options ? el('button.icon', { title: 'Options', onclick: () => attempt(() => call('extOptions', x.id)) }, icon('gear')) : null,
      el('button.icon', { title: 'Remove', onclick: () => attempt(() => call('extRemove', x.id)) }, icon('trash')),
      toggle2(x.on, (on) => attempt(() => call('extToggle', x.id, on)))));
}
function toggle2(on, fn) { return el(`div.sw${on ? '.on' : ''}`, { role: 'switch', tabindex: '0', 'aria-checked': String(on), title: on ? 'On' : 'Off', onclick: () => fn(!on), onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); fn(!on); } } }); }
function addExt() { const v = $('#extlink')?.value.trim(); if (!v) return; attempt(() => call('extAdd', v).then((n) => { if (n) { toast(`Added ${n}`); if ($('#extlink')) $('#extlink').value = ''; } })); }
const importCookies = () => attempt(() => call('importCookies', null).then((r) => r && toast(`Loaded ${r.added} cookies for ${r.sites.join(', ')}`)));
function confirmClear(what, q) { toast(q.replace('?', '') + ' — clearing now'); attempt(() => call('clear', what).then(() => toast('Done'))); }
const pretty = (u) => { try { return new URL(u).host + new URL(u).pathname.replace(/\/$/, ''); } catch { return u; } };
const letter = (x) => { try { return new URL(x.url).hostname.replace(/^www\./, '')[0].toUpperCase(); } catch { return '?'; } };
function dayLabel(t) { const d = new Date(t), n = new Date(); const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); const diff = (day(n) - day(d)) / 864e5; return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }); }
function time(t) { return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }

/* ---------- controls ---------- */
$('#who').onclick = () => call('showHome');
$('#more').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); attempt(() => call('menu', r.left, r.bottom + 4)); };
$('#pmore').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); attempt(() => call('menu', r.left, r.top - 8)); };
$('#add').onclick = () => act('newTab'); $('#back').onclick = () => act('back'); $('#forward').onclick = () => act('forward'); $('#reload').onclick = () => act('reload'); $('#home').onclick = () => act('home'); $('#ip').onclick = () => act('checkIp');
$('#star').onclick = () => act('mark');
$('#ptabs').onclick = () => act('newTab');
$('#phonenav [data-i=back]').onclick = () => act('back'); $('#phonenav [data-i=forward]').onclick = () => act('forward'); $('#phonenav [data-i=home]').onclick = () => act('home');
$('#wmin').onclick = () => act('windowButton', 'min'); $('#wmax').onclick = () => act('windowButton', 'max'); $('#wclose').onclick = () => act('windowButton', 'close');
$('#oops .btn').onclick = () => act('reload');

/* URL bar + suggestions. While suggestions show, the live page is frozen as a picture so the
   dropdown can draw over it. */
let suggOpen = false, suggHits = [], suggAt = -1, suggSeq = 0;
async function startSugg() {
  if (suggOpen) return; suggOpen = true;
  const shot = await attempt(() => call('action', 'overlay', true));
  if (!suggOpen) { act('overlay', false); return; }
  if (shot) { const s = $('#shot'); s.style.backgroundImage = `url(${shot})`; s.hidden = false; }
  runSugg();
}
function stopSugg() { if (!suggOpen) return; suggOpen = false; $('#sugg').hidden = true; $('#shot').hidden = true; $('#shot').style.backgroundImage = ''; act('overlay', false); }
function placeSugg() { const r = $('#addr').getBoundingClientRect(); const g = $('#sugg'); g.style.left = `${r.left}px`; g.style.top = `${r.bottom + 4}px`; g.style.width = `${r.width}px`; }
async function runSugg() {
  const q = url.value.trim(); const seq = ++suggSeq;
  let hits = [];
  if (q) {
    const looksUrl = /^https?:\/\//i.test(q) || /^[^\s.]+\.[^\s]{2,}/.test(q);
    hits.push(looksUrl ? { kind: 'go', title: q, url: q, go: 'go' } : { kind: 'search', title: `Search for "${q}"`, go: 'go' });
    const found = (await attempt(() => call('suggest', q))) || [];
    if (seq !== suggSeq) return;
    hits.push(...found.map((f) => ({ kind: 'page', title: f.title, url: f.url })));
  }
  suggHits = hits; suggAt = q ? 0 : -1; drawSugg();
}
function drawSugg() {
  const g = $('#sugg');
  if (!suggHits.length) { g.hidden = true; return; }
  g.hidden = false; placeSugg();
  g.replaceChildren(...suggHits.map((h, i) => el('button', { role: 'option', 'aria-selected': String(i === suggAt), onmousedown: (e) => { e.preventDefault(); choose(h); } },
    icon(h.kind === 'search' ? 'search' : h.kind === 'page' ? 'clock' : 'globe'), el('span.t', {}, h.title), h.url && h.kind === 'page' ? el('span.u', {}, pretty(h.url)) : null)));
}
function choose(h) { const v = h.url || url.value; stopSugg(); url.blur(); typing = false; act('go', v); }
url.onfocus = () => { startSugg(); setTimeout(() => url.select()); };
url.oninput = () => { typing = true; if (!suggOpen) startSugg(); else runSugg(); };
url.onblur = () => setTimeout(stopSugg, 120);
url.onkeydown = (e) => {
  if (e.key === 'Escape') { typing = false; stopSugg(); url.blur(); render(); return; }
  if (!suggOpen || !suggHits.length) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); suggAt = (suggAt + 1) % suggHits.length; drawSugg(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); suggAt = (suggAt - 1 + suggHits.length) % suggHits.length; drawSugg(); }
};
$('#addr').onsubmit = (e) => { e.preventDefault(); const h = suggAt >= 0 && suggHits[suggAt]; choose(h || { url: url.value }); };

const F = $('#find'), fi = $('#find input');
const closeFind = () => { F.hidden = true; $('#find span').textContent = ''; act('find', null); };
fi.oninput = () => act('find', { text: fi.value }); F.onsubmit = (e) => { e.preventDefault(); act('find', { text: fi.value, next: true }); };
fi.onkeydown = (e) => { if (e.key === 'Escape') closeFind(); }; $('#find button').onclick = closeFind;
addEventListener('resize', () => { if (suggOpen) placeSugg(); });

window.shark.on((n, d) => {
  if (n === 'state') { S = d; render(); } if (n === 'stage') stage(d); if (n === 'toast') toast(d);
  if (n === 'focus-address') { url.focus(); url.select(); } if (n === 'find') { F.hidden = false; fi.focus(); fi.select(); } if (n === 'found') $('#find span').textContent = `${d.n}/${d.of}`;
});
