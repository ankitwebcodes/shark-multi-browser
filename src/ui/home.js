'use strict';
const COLORS = ['#ff6a3d', '#ffc145', '#7ddf64', '#3fd0c9', '#4aa8ff', '#9d8bff', '#ff7ab6', '#d9e4e6'];
let data = { profiles: [], open: [], opening: [] }, devices = {}, tag = '', picked = new Set(), form = {};
const isOpen = (id) => data.open.includes(id);

/* ---------- list ---------- */
function ipLine(p) {
  if (!p.proxy) return el('div.meta.warn', {}, icon('globe'), el('span', {}, 'No proxy, uses your own IP'));
  if (p.ip && !p.ip.ok) return el('div.meta.bad', { title: p.ip.error }, icon('shield'), el('span', {}, p.ip.error));
  const t = p.ip?.ok ? `${p.ip.ip} ${p.ip.country || ''}` : `${p.proxy.host}:${p.proxy.port}`;
  return el('div.meta', { title: t }, icon('shield'), el('span', {}, t));
}
const small = (i, label, fn) => el('button.icon', { title: label, 'aria-label': label, onclick: fn }, icon(i));
const STATUS = [['', 'No status'], ['active', 'Active'], ['login', 'Needs login'], ['paused', 'Paused'], ['restricted', 'Restricted']];
const options = () => STATUS.map(([value, t]) => el('option', { value }, t));
const isBusy = (id) => data.opening.includes(id);
const pickBox = (p) => el('input', { type: 'checkbox', checked: picked.has(p.id), 'aria-label': `Select ${p.name}`, onclick: (e) => pick(p.id, e.target.checked, e.shiftKey) });
const openBtn = (p) => el('button.btn', { disabled: isBusy(p.id), onclick: () => openIt(p.id) }, isBusy(p.id) ? 'Opening' : isOpen(p.id) ? 'Show' : 'Open');
const moreBtn = (p) => el('button.icon', { title: 'More', 'aria-label': `More for ${p.name}`, 'aria-haspopup': 'menu', onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); rowMenu(p, r.right, r.bottom + 4, true); } }, icon('more'));
const shared = (p) => ({ style: { '--c': p.color }, oncontextmenu: (e) => { e.preventDefault(); rowMenu(p, e.clientX, e.clientY); }, ondblclick: (e) => { if (!e.target.closest('button,input,select')) openIt(p.id); } });
const flag = (c) => (/^[A-Z]{2}$/.test(c || '') ? String.fromCodePoint(...[...c].map((x) => 127397 + x.charCodeAt())) : '');
function ago(t) { if (!t) return 'Never'; const m = (Date.now() - t) / 6e4; return m < 1 ? 'Just now' : m < 60 ? `${Math.floor(m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : m < 43200 ? `${Math.floor(m / 1440)} d ago` : new Date(t).toLocaleDateString(); }
const cls = (p) => `${isOpen(p.id) ? '.on' : ''}${isBusy(p.id) ? '.busy' : ''}${picked.has(p.id) ? '.sel' : ''}`;
function row(p) {
  let net;
  if (!p.proxy) net = el('div.meta.warn', {}, icon('globe'), el('span.ell', {}, 'Your own IP'));
  else if (p.ip && !p.ip.ok) net = el('div.meta.bad', { title: p.ip.error }, icon('shield'), el('span.ell', {}, p.ip.error));
  else { const t = p.ip?.ok ? `${flag(p.ip.code)} ${p.ip.ip}`.trim() : `${p.proxy.host}:${p.proxy.port}`; net = el('div.meta.fine', { title: p.ip?.ok ? [p.ip.city, p.ip.country].filter(Boolean).join(', ') : 'Not checked yet' }, icon('shield'), el('span.ell', {}, t)); }
  const st = el('select', { className: `st ${p.status || ''}`, 'aria-label': `Status of ${p.name}`, onchange: (e) => attempt(() => call('mark', [p.id], { status: e.target.value })) }, ...options()); st.value = p.status || '';
  return el(`article.row2${cls(p)}`, shared(p), pickBox(p),
    el('div.nm', {}, el('div.pool', {}, fin('')), el('div.ell', {}, el('h3', {}, el('span', { title: p.name }, p.name), p.pinned && icon('pin')), p.tags.length ? el('div.sub.ell', {}, p.tags.join(', ')) : null)),
    el('div', {}, st), net, el('div.meta', {}, icon(p.kind), el('span.ell', {}, p.deviceLabel)), el('div.sub', {}, isOpen(p.id) ? 'Open now' : ago(p.openedAt)), el('div.act', {}, openBtn(p), moreBtn(p)));
}
function card(p) {
  return el(`article.card${cls(p)}`, shared(p), el('h3', { title: p.name }, p.name), pickBox(p),
    el('div.meta', {}, icon(p.kind), el('span', {}, p.deviceLabel)), ipLine(p), el('div.tl', {}, ...p.tags.map((t) => el('span.tag', {}, t))),
    fin('fin'), el('div.water'), el('div.act', {}, openBtn(p), moreBtn(p)));
}
const openIt = (id) => attempt(() => call('open', id));

/* three-dot menu */
const M = $('#menu');
function rowMenu(p, x, y, right) {
  const it = (i, label, fn, extra) => el('button', { role: 'menuitem', className: i === 'trash' ? 'del' : '', onclick: () => { M.hidePopover(); fn(); } }, icon(i), label, extra ? el('i', {}, extra) : null);
  M.replaceChildren(it('notes', 'Notes and logins', () => openNotes(p.id), p.notes || ''), it('edit', 'Edit profile', () => editor(p)), it('copy', 'Duplicate settings', () => editor(p, true)),
    ...(p.proxy ? [it('shield', 'Test proxy', async () => { toast('Testing proxy…'); const r = await attempt(() => call('testProfile', p.id)); if (r) toast(r.ok ? `Proxy works: ${r.ip}, ${r.country}` : r.error); })] : []),
    it('pin', p.pinned ? 'Unpin' : 'Pin to top', () => attempt(() => call('mark', [p.id], { pinned: !p.pinned }))),
    ...(isOpen(p.id) ? [it('x', 'Close browser', () => attempt(() => call('close', p.id)))] : []), it('trash', 'Delete', () => attempt(() => call('remove', [p.id]))));
  M.showPopover(); const w = M.offsetWidth, h = M.offsetHeight;
  M.style.left = `${Math.max(8, Math.min(right ? x - w : x, innerWidth - w - 8))}px`; M.style.top = `${y + h > innerHeight - 8 ? Math.max(8, y - h - (right ? 40 : 0)) : y}px`; M.firstChild.focus({ focusVisible: false });
}
M.onkeydown = (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const b = [...M.children]; b[(b.indexOf(document.activeElement) + d + b.length) % b.length].focus(); };

let layout = localStorage.layout === 'cards' ? 'cards' : 'list', sort = { by: '', down: false }, cards = new Map(), shown = [], anchor = null;
const KEYS = { name: (p) => p.name.toLowerCase(), status: (p) => p.status || '~', ip: (p) => (p.proxy ? p.ip?.country || '~' : '~~'), device: (p) => p.deviceLabel, last: (p) => -p.openedAt };
function pick(id, on, range) {
  const ids = shown.map((p) => p.id), a = ids.indexOf(anchor), b = ids.indexOf(id);
  for (const x of range && a >= 0 ? ids.slice(Math.min(a, b), Math.max(a, b) + 1) : [id]) on ? picked.add(x) : picked.delete(x);
  anchor = id; draw();
}
function drawCols() {
  const c = (k, label) => el('button', { className: sort.by === k ? `by${sort.down ? ' down' : ''}` : '', onclick: () => { sort = sort.by !== k ? { by: k, down: false } : sort.down ? { by: '', down: false } : { by: k, down: true }; draw(); } }, label);
  const all = shown.length && shown.every((p) => picked.has(p.id));
  $('#cols').replaceChildren(el('input', { type: 'checkbox', checked: all, 'aria-label': 'Select all', onclick: () => { for (const p of shown) all ? picked.delete(p.id) : picked.add(p.id); draw(); } }), c('name', 'Profile'), c('status', 'Status'), c('ip', 'Proxy IP'), c('device', 'Device'), c('last', 'Last opened'), el('span'));
}
const nat = new Intl.Collator(undefined, { numeric: true });
function draw() {
  const q = $('#q').value.trim().toLowerCase();
  const all = [...new Set(data.profiles.flatMap((p) => p.tags))].sort();
  if (!all.includes(tag)) tag = '';
  $('#tags').replaceChildren(...all.map((t) => el(`button.tag${t === tag ? '.on' : ''}`, { onclick: () => { tag = t === tag ? '' : t; draw(); } }, t)));
  shown = data.profiles.filter((p) => (!tag || p.tags.includes(tag)) && (!q || [p.name, p.deviceLabel, p.proxy?.host, p.ip?.ip, p.ip?.country, ...p.tags].join(' ').toLowerCase().includes(q)));
  const f = KEYS[sort.by]; shown.sort((a, b) => !!b.pinned - !!a.pinned || (f ? (sort.by === 'last' ? f(a) - f(b) : nat.compare(f(a), f(b))) * (sort.down ? -1 : 1) : 0));
  const next = new Map(); // unchanged rows are reused, which keeps long lists fast
  const nodes = shown.map((p) => {
    const key = JSON.stringify([layout, p.name, p.color, p.tags, p.device, p.proxy, p.ip, p.notes, p.pinned, p.status, ago(p.openedAt), cls(p)]);
    const old = cards.get(p.id); const c = old?.key === key ? old : { key, node: layout === 'cards' ? card(p) : row(p) };
    next.set(p.id, c); return c.node;
  });
  cards = next;
  const l = $('#list'); l.className = layout;
  if (l.children.length !== nodes.length || nodes.some((n, i) => l.children[i] !== n)) { const y = l.scrollTop; l.replaceChildren(...nodes); l.scrollTop = y; }
  document.querySelectorAll('#view button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === layout)));
  $('#picked').hidden = !picked.size; $('#picked span').textContent = `${picked.size} selected`;
  const none = !shown.length; l.hidden = none; $('#empty').hidden = !none; $('#cols').hidden = none || layout === 'cards'; drawCols();
  if (none) $('#empty').replaceChildren(...(data.profiles.length
    ? [el('h2', {}, 'Nothing matches'), el('p', {}, 'Try another search or clear the tag.')]
    : [el('h2', {}, 'Make your first profile'), el('p', {}, 'Each one is its own browser, with its own logins, proxy and notes. Make as many as you like.'), el('button.btn.go', { onclick: () => editor() }, icon('plus'), 'New profile')]));
  const n = data.profiles.length, o = data.open.length;
  $('#seaText').textContent = !n ? '' : `${n.toLocaleString()} ${n === 1 ? 'profile' : 'profiles'}, ${o} open. ${o ? 'Click a fin to jump to its browser.' : 'Open one and its fin appears here.'}`;
  syncFins();
}
document.querySelectorAll('#view button').forEach((b) => { b.onclick = () => { layout = localStorage.layout = b.dataset.v; draw(); }; });
$('#q').oninput = draw;
$('#pNone').onclick = () => { picked.clear(); draw(); };
$('#pOpen').onclick = async () => { if (picked.size > 15) return toast('Open up to 15 at a time, since each one is a full browser'); for (const id of [...picked]) await openIt(id); };
$('#pClose').onclick = () => Promise.all([...picked].filter(isOpen).map((id) => attempt(() => call('close', id))));
$('#pDel').onclick = () => attempt(() => call('remove', [...picked]));
$('#pStatus').append(el('option', { value: '-', disabled: true, selected: true }, 'Set status'), ...options());
$('#pStatus').onchange = async (e) => { await attempt(() => call('mark', [...picked], { status: e.target.value })); e.target.value = '-'; };

/* quick open */
const pal = $('#pal'), palq = $('#palq'); let hits = [], at = 0;
function palette() { if (dlg.open || pal.open) return; palq.value = ''; pal.showModal(); drawPal(); }
function drawPal() {
  const q = palq.value.trim().toLowerCase();
  hits = data.profiles.filter((p) => [p.name, ...p.tags].join(' ').toLowerCase().includes(q)).sort((a, b) => b.openedAt - a.openedAt).slice(0, 30).map((p) => ({ label: p.name, note: isOpen(p.id) ? 'Open now' : p.tags.join(', '), art: fin(''), color: p.color, go: () => openIt(p.id) }));
  if (q) hits.push({ label: `New profile "${palq.value.trim()}"`, art: icon('plus'), go: () => { const n = palq.value.trim(); editor(); $('#fName').value = n; } });
  at = Math.min(at, Math.max(0, hits.length - 1)); showPal();
}
function showPal() { $('#palr').replaceChildren(...hits.map((h, i) => el('button', { role: 'option', 'aria-selected': String(i === at), style: { '--c': h.color || '' }, onclick: () => { pal.close(); h.go(); } }, h.art, el('span.ell', {}, h.label), el('small', {}, h.note || '')))); $('#palr').children[at]?.scrollIntoView({ block: 'nearest' }); }
palq.oninput = () => { at = 0; drawPal(); };
palq.onkeydown = (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d && hits.length) { e.preventDefault(); at = (at + d + hits.length) % hits.length; showPal(); } if (e.key === 'Enter' && hits[at]) { e.preventDefault(); pal.close(); hits[at].go(); } };
pal.onclick = (e) => { if (e.target === pal) pal.close(); };

/* ---------- editor ---------- */
const dlg = $('#dlg');
const radio = (checked, props, ...kids) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(checked), ...props }, ...kids);
function drawForm() {
  const d = devices[form.device], phones = Object.entries(devices).filter(([, x]) => x.kind === 'phone');
  const kinds = [['phone', 'Phone', phones.find(([k]) => k === form.device)?.[0] || 'iphone'], ['mac', 'Mac', 'mac'], ['windows', 'Windows', 'windows']];
  $('#kinds').replaceChildren(...kinds.map(([k, label, dev]) => radio(d.kind === k, { onclick: () => { form.device = dev; drawForm(); } }, icon(k), label)));
  $('#models').hidden = d.kind !== 'phone';
  $('#models').replaceChildren(...phones.map(([k, x]) => { const b = radio(k === form.device, { onclick: () => { form.device = k; drawForm(); } }, x.label); b.className = 'tag'; return b; }));
  $('#colors').replaceChildren(...COLORS.map((c, i) => radio(c === form.color, { style: { '--c': c }, 'aria-label': `Colour ${i + 1}`, onclick: () => { form.color = c; drawForm(); } })));
  const box = $('#dev'); box.className = d.kind; box.style.setProperty('--c', form.color);
  $('#devText').textContent = d.kind === 'phone' ? `Sites show their mobile version, at ${d.label} size with touch.` : `Sites show their desktop version for ${d.kind === 'mac' ? 'Mac' : 'Windows'}.`;
}
function editor(p, copy = false) {
  const edit = p && !copy;
  form = { id: edit ? p.id : null, bulk: false, device: p?.device || 'mac', color: p?.color || COLORS[data.profiles.length % COLORS.length], hasPass: edit && p.proxy?.hasPass };
  dlg.className = ''; $('#dlg h2').textContent = edit ? 'Edit profile' : 'New profile'; $('#saveBtn').textContent = edit ? 'Save' : 'Create profile';
  $('#fName').value = p ? (copy ? `${p.name} copy` : p.name) : ''; $('#fTags').value = p?.tags.join(', ') || '';
  setProxy(copy ? null : p?.proxy); start($('#fName'));
}
function bulk() {
  form = { bulk: true, device: 'mac', color: COLORS[0] }; dlg.className = 'bulk';
  $('#dlg h2').textContent = 'Create many profiles'; $('#saveBtn').textContent = 'Create profiles'; $('#fTags').value = ''; $('#fProxies').value = ''; start($('#fCount'));
}
function start(focus) { $('#err').textContent = ''; $('#testOut').textContent = ''; $('#fPaste').value = ''; drawForm(); if (!dlg.open) dlg.showModal(); focus.focus(); focus.select(); }
function setProxy(x) {
  $('#fType').value = x?.type || ''; $('#fHost').value = x?.host || ''; $('#fPort').value = x?.port || ''; $('#fUser').value = x?.user || ''; $('#fPass').value = x?.pass || '';
  $('#fPass').placeholder = form.hasPass && !x?.pass ? 'Password saved' : 'Password'; proxyFields();
}
function proxyFields() { const off = !$('#fType').value; for (const s of ['#fHost', '#fPort', '#fUser', '#fPass', '#fTest']) $(s).disabled = off; }
function getProxy() {
  if (!$('#fType').value) return null;
  return { type: $('#fType').value, host: $('#fHost').value.trim(), port: $('#fPort').value.trim(), user: $('#fUser').value.trim(), pass: $('#fPass').value || (form.hasPass && $('#fUser').value ? undefined : '') };
}
$('#fType').onchange = proxyFields;
$('#fPaste').oninput = async (e) => {
  const v = e.target.value.trim(); if (!v) return;
  try { const x = await call('parseProxy', v); if ($('#fPaste').value.trim() !== v) return; if (!/^[a-z0-9]+:\/\//i.test(v) && $('#fType').value) x.type = $('#fType').value; setProxy(x); $('#testOut').textContent = ''; }
  catch (err) { $('#testOut').className = 'bad'; $('#testOut').textContent = err.message; }
};
$('#fTest').onclick = async () => {
  const o = $('#testOut'); o.className = ''; o.textContent = 'Testing…';
  try { const r = await call('testProxy', getProxy(), form.id); o.className = r.ok ? 'good' : 'bad'; o.textContent = r.ok ? `Works. Sites will see ${r.ip}, ${[r.city, r.country].filter(Boolean).join(', ')} (${r.ms} ms).` : r.error; }
  catch (e) { o.className = 'bad'; o.textContent = e.message; }
};
$('#cancel').onclick = () => dlg.close();
$('#dlg form').onsubmit = async (e) => {
  e.preventDefault();
  const base = { device: form.device, tags: $('#fTags').value.split(',') };
  const b = $('#saveBtn'); b.disabled = true;
  try {
    if (form.bulk) { const n = await call('createMany', { ...base, count: $('#fCount').value, base: $('#fBase').value, proxies: $('#fProxies').value }); toast(`${n} profiles created`); }
    else {
      const input = { ...base, name: $('#fName').value, color: form.color, proxy: getProxy() }; const was = data.profiles.find((x) => x.id === form.id);
      if (form.id) { await call('update', form.id, input); toast(isOpen(form.id) && was.device !== form.device ? 'Saved. Close and reopen the browser to switch device' : 'Saved'); }
      else { await call('create', input); toast('Profile created'); }
    }
    dlg.close();
  } catch (err) { $('#err').textContent = err.message; } finally { b.disabled = false; }
};
$('#new').onclick = () => editor(); $('#bulk').onclick = bulk;

/* ---------- notes: opened from a profile's three-dot menu ---------- */
let N = null, nid = null, dirty = false, timer, writing = Promise.resolve();
const note = (m, bad) => { $('#nstate').textContent = m; $('.enc').classList.toggle('bad', !!bad); };
const lockNotes = (off) => { $('#ntext').disabled = $('#addAcc').disabled = off; };
async function openNotes(id) {
  await closeNotes(); if (dirty) return; // unsaved text stays on screen
  const p = data.profiles.find((x) => x.id === id); if (!p) return;
  nid = id; N = null; lockNotes(true); $('#ntext').value = ''; $('#accounts').replaceChildren(); $('#nwho').textContent = p.name; note('Unlocking…'); $('#notes').inert = false; $('#notes').classList.add('on');
  try { const got = await call('readNotes', id); if (nid !== id) return; N = got; $('#ntext').value = N.text; lockNotes(false); note('Encrypted on this Mac'); drawAcc(); }
  catch (e) { if (nid === id) note(e.message, true); }
}
async function closeNotes() { await flushNotes(); if (dirty) return; nid = N = null; $('#notes').classList.remove('on'); $('#notes').inert = true; }
function touch() { dirty = true; note('Saving…'); clearTimeout(timer); timer = setTimeout(flushNotes, 150); }
function flushNotes() {
  clearTimeout(timer); if (!dirty || !N) return writing; dirty = false; const id = nid, copy = structuredClone(N);
  return (writing = writing.then(() => call('writeNotes', id, copy)).then(() => note('Saved and encrypted on this Mac'), (e) => { dirty = data.profiles.some((p) => p.id === id); note(`Not saved. ${e.message}`, true); }));
}
$('#nx').onclick = closeNotes;
$('#ntext').oninput = (e) => { N.text = e.target.value; touch(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nid && !document.querySelector('dialog[open]')) closeNotes(); });
function field(a, k, ph, props = {}) { return el('input', { value: a[k] || '', placeholder: ph, 'aria-label': ph, spellcheck: false, autocomplete: 'off', oninput: (e) => { a[k] = e.target.value; touch(); }, ...props }); }
const mini = (i, l, fn) => el('button.icon', { title: l, 'aria-label': l, onclick: fn }, icon(i));
const copyIt = (a, k, l) => mini('copy', `Copy ${l}`, async () => { if (!a[k]) return toast(`No ${l} saved yet`); await attempt(() => call('copy', a[k], k === 'password')); toast(k === 'password' ? 'Password copied. It clears in 45 seconds' : `Copied ${l}`); });
function drawAcc() {
  $('#accounts').replaceChildren(...N.accounts.map((a) => {
    const pw = field(a, 'password', 'Password', { type: 'password' }); let sure;
    return el('div.acc', {},
      el('div.r', {}, field(a, 'site', 'Site, such as Facebook', { className: 'site' }), mini('trash', 'Remove login', (e) => { if (!sure) { sure = true; e.currentTarget.style.color = 'var(--bad)'; toast('Click again to remove this login'); return; } N.accounts = N.accounts.filter((x) => x !== a); touch(); drawAcc(); })),
      el('div.r', {}, field(a, 'login', 'Email or username'), copyIt(a, 'login', 'login')),
      el('div.r', {}, pw, mini('eye', 'Show or hide password', () => { pw.type = pw.type === 'password' ? 'text' : 'password'; }), copyIt(a, 'password', 'password')),
      el('div.r', {}, field(a, 'extra', 'Recovery email, phone or note'), copyIt(a, 'extra', 'note')));
  }));
}
$('#addAcc').onclick = () => { N.accounts.push({ id: crypto.randomUUID(), site: '', login: '', password: '', extra: '' }); drawAcc(); touch(); $('#accounts').lastChild.querySelector('input').focus(); };
addEventListener('blur', flushNotes); addEventListener('pagehide', flushNotes);

/* ---------- sea: every open profile is a fin; the pointer makes waves ---------- */
const canvas = $('#sea canvas'), ctx = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)');
let W = 0, H = 160, mx = -999, power = 0; const swimmers = new Map();
new ResizeObserver(() => { W = canvas.clientWidth; const r = devicePixelRatio; canvas.width = W * r; canvas.height = H * r; ctx.setTransform(r, 0, 0, r, 0, 0); if (still.matches) paint(0); }).observe(canvas);
$('#sea').onpointermove = (e) => { power = Math.min(16, power + Math.abs(e.movementX) * 0.25); mx = e.clientX; };
const wave = (x, t, k) => 112 + k * 15 + Math.sin(x / (110 + k * 40) + t * (0.9 - k * 0.2) + k * 2) * 7 + Math.sin(x / 47 - t * 0.7 + k) * 3 - Math.exp(-(((x - mx) / 70) ** 2)) * power * (1 - k * 0.25);
function syncFins() {
  for (const [id, s] of swimmers) if (!isOpen(id)) { s.node.remove(); swimmers.delete(id); }
  for (const id of data.open.slice(0, 40)) {
    const p = data.profiles.find((x) => x.id === id); if (!p) continue;
    let s = swimmers.get(id);
    if (!s) { const label = el('span'); s = { label, x: Math.random() * (W || 900), v: (22 + Math.random() * 26) * (Math.random() < 0.5 ? -1 : 1), node: el('button.swim', { onclick: () => openIt(id) }, fin(''), label) }; swimmers.set(id, s); $('#fins').append(s.node); }
    s.label.textContent = p.name; s.node.setAttribute('aria-label', `Show ${p.name}`); s.node.style.setProperty('--c', p.color);
  }
}
function paint(t, dt = 0) {
  ctx.clearRect(0, 0, W, H);
  ['#2b7f83', '#1a5560', '#07171d'].forEach((c, k) => {
    ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, H);
    for (let x = 0; x <= W + 8; x += 8) ctx.lineTo(x, wave(x, t, k)); ctx.lineTo(W + 8, H); ctx.fill();
  });
  for (const s of swimmers.values()) {
    if (!s.node.matches(':hover')) s.x += s.v * dt;
    if (s.x > W - 70) s.v = -Math.abs(s.v); if (s.x < 10) s.v = Math.abs(s.v);
    const y = wave(s.x + 29, t, 0), tilt = (wave(s.x + 50, t, 0) - wave(s.x + 8, t, 0)) * 0.8;
    s.node.style.transform = `translate(${s.x}px, ${y - 46}px) rotate(${tilt}deg)`;
    s.node.firstChild.style.transform = `scaleX(${s.v > 0 ? -1 : 1})`;
  }
}
let last = 0;
function loop(ms) { const dt = Math.min(0.05, (ms - last) / 1000); last = ms; power *= 0.965; if (!document.hidden) paint(still.matches ? 0 : ms / 1000, still.matches ? 0 : dt); if (still.matches) setTimeout(() => requestAnimationFrame(loop), 500); else requestAnimationFrame(loop); }

window.shark.on((name, d) => {
  if (name === 'profiles') { data = d; for (const id of picked) if (!d.profiles.some((p) => p.id === id)) picked.delete(id); if (nid && !d.profiles.some((p) => p.id === nid)) { dirty = false; closeNotes(); } draw(); }
  if (name === 'new-profile' && !dlg.open) editor(); if (name === 'palette') palette();
  if (name === 'notes') ready.then(() => openNotes(d));
});
const ready = (async () => { devices = await call('devices'); data = await call('list'); draw(); requestAnimationFrame(loop); })();
