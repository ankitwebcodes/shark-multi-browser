'use strict';
const $ = (s, el = document) => el.querySelector(s);
const PATHS = {
  more: 'M12 5.2v.1M12 12v.1M12 18.8v.1', list: 'M4 6h16M4 12h16M4 18h16', cards: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', play: 'M8 5l11 7-11 7z',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  phone: 'M8 3h8a1.5 1.5 0 011.5 1.5v15A1.5 1.5 0 0116 21H8a1.5 1.5 0 01-1.5-1.5v-15A1.5 1.5 0 018 3zM11 18h2',
  mac: 'M4 5h16v11H4zM2 19h20', windows: 'M3 4h18v12H3zM9 20h6M12 16v4M3 10h18M12 4v12',
  edit: 'M4 20h4L19 9l-4-4L4 16z', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  back: 'M14 6l-6 6 6 6', forward: 'M10 6l6 6-6 6', reload: 'M19 12a7 7 0 11-2-5M19 3v5h-5', notes: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z', home: 'M4 11l8-7 8 7v9H4z', lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3',
  star: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z', starOn: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z',
  gear: 'M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM12 2l1.3 2.6 2.9-.5.4 2.9 2.6 1.3-1.4 2.6 1.4 2.6-2.6 1.3-.4 2.9-2.9-.5L12 22l-1.3-2.6-2.9.5-.4-2.9L4.8 15.7 6.2 13 4.8 10.4l2.6-1.3.4-2.9 2.9.5z', download: 'M12 3v11M7 10l5 5 5-5M5 20h14', clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2',
  puzzle: 'M10 3h4v3a2 2 0 104 0h3v4h-3a2 2 0 100 4h3v4H6a2 2 0 01-2-2v-2a2 2 0 100-4V6a3 3 0 013-3h3v0a2 2 0 104 0', folder: 'M4 6h6l2 2h8v10H4z', external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5', power: 'M12 3v8M6.5 7a8 8 0 1011 0',
  min: 'M5 12h14', max: 'M5 5h14v14H5z', chevron: 'M8 10l4 4 4-4', check: 'M5 12l5 5L20 6', book: 'M5 4h12a2 2 0 012 2v14l-8-4-8 4V6a2 2 0 012-2z',
  signal: 'M4 18h2M9 15h2M14 11h2M19 6h2', wifi: 'M5 12a10 10 0 0114 0M8 15a6 6 0 018 0M11 18h2', battery: 'M3 8h15v8H3zM21 11v2',
};
const FIN = 'M4 60C20 52 26 22 58 6c-5 18-2 40 12 54z';
const NS = 'http://www.w3.org/2000/svg';
function svg(d, cls = 'i', box = '0 0 24 24') {
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', box); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); return s;
}
const icon = (n) => svg(PATHS[n], n === 'more' ? 'i dots' : 'i');
const fin = (cls) => svg(FIN, cls, '0 0 74 62');
// el('div.card', {onclick}, ...children). Text is always added as text, never as HTML.
function el(spec, props = {}, ...kids) {
  const [tag, ...cls] = spec.split('.'); const n = document.createElement(tag || 'div'); if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') for (const [a, b] of Object.entries(v)) n.style.setProperty(a, b);
    else if (k.includes('-') || k === 'role' || k === 'for') n.setAttribute(k, v); else n[k] = v;
  }
  n.append(...kids.filter((x) => x != null && x !== false)); return n;
}
let toastTimer;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200); }
const call = (...a) => window.shark.call(...a);
const attempt = async (fn) => { try { return await fn(); } catch (e) { toast(e.message); } };
document.querySelectorAll('[data-i]').forEach((n) => n.prepend(icon(n.dataset.i)));
