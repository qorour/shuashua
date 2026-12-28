// Small DOM helpers: element builder, icons, toasts, bottom sheets.

/** h('div.card#id', {onclick, class, style, ...attrs}, ...children) */
export function h(sel, attrs, ...kids) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) { kids.unshift(attrs); attrs = {}; }
  const [, tag = 'div', rest = ''] = sel.match(/^([a-z0-9-]*)(.*)$/i) || [];
  const el = document.createElement(tag || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.classList.add(...String(v).split(/\s+/).filter(Boolean));
    else if (k === 'style' && typeof v === 'object') for (const [name, x] of Object.entries(v)) { if (name.startsWith('--')) el.style.setProperty(name, x); else el.style[name] = x; }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

const ICONS = {
  heart: '<path d="M12 21s-7.5-4.6-9.5-9.2C1 8.4 3.2 5 6.6 5c2 0 3.4 1.1 4.4 2.6C12 6.1 13.4 5 15.4 5 18.8 5 21 8.4 19.5 11.8 17.5 16.4 12 21 12 21z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
  replay: '<path d="M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/>',
  turtle: '<path d="M4 14a7 7 0 0 1 13.6-2.3A3 3 0 1 1 21 16h-2.2l.9 2.6h-2.6l-.9-2.6H8.8l-.9 2.6H5.3l.9-2.6H3v-2z"/>',
  mic: '<path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1A7 7 0 0 0 19 12z"/>',
  more: '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1A9 9 0 0 0 14 3.2z"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9H4zm16.6 3 2.1-2.1-1.4-1.4-2.1 2.1-2.1-2.1-1.4 1.4 2.1 2.1-2.1 2.1 1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4z"/>',
  home: '<path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z"/>',
  cards: '<path d="M7 3h12a2 2 0 0 1 2 2v12h-2V5H7zM3 7h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/>',
  plus: '<path d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z"/>',
  book: '<path fill-rule="evenodd" d="M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm1 2v8l2.5-1.5L12 12V4z"/>',
  user: '<path d="M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5z"/>',
  chart: '<path d="M4 20h16v-2H4zm2-4h3V9H6zm5 0h3V4h-3zm5 0h3v-5h-3z"/>',
  gear: '<path d="M19.4 13a7.4 7.4 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3h-4l-.3 2.9a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.4 7.4 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1L11 21h4l.3-2.9a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5A3.5 3.5 0 1 1 16.5 12 3.5 3.5 0 0 1 13 15.5z"/>',
  check: '<path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/>',
  close: '<path d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z"/>',
  ext: '<path d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14zM5 5h5v2H5v12h12v-5h2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>',
  eye: '<path d="M12 5C6 5 2 12 2 12s4 7 10 7 10-7 10-7-4-7-10-7zm0 11a4 4 0 1 1 4-4 4 4 0 0 1-4 4z"/>',
  prev: '<path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/>',
  next: '<path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/>',
  shuffle: '<path d="M17 3h4v4h-2V6.4l-4.6 4.6-1.4-1.4L17.6 5H17zm-14 1.4L4.4 3l15.6 15.6V17h2v4h-4v-2h.6zM3 19.6l6-6 1.4 1.4-6 6z"/>',
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `ico ${cls}`;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor">${ICONS[name] || ''}</svg>`;
  return span;
}

let toastTimer;
/** A short message. `action` = { label, onClick }: a button in it (Undo, Retry …); give those at least 4 seconds. */
export function toast(msg, ms = 2200, action = null) {
  let el = document.querySelector('.toast');
  if (!el) { el = h('div.toast', { role: 'status', 'aria-live': 'polite' }); document.body.append(el); }
  const hide = () => { clearTimeout(toastTimer); el.classList.remove('show'); };
  el.replaceChildren(h('span', msg), ...(action ? [h('button.toast-btn', { type: 'button', onclick: (e) => { e.stopPropagation(); hide(); action.onClick(); } }, action.label)] : []));
  el.classList.toggle('has-action', Boolean(action));
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, action ? Math.max(ms, 4000) : ms);
}

// ── sheets ──────────────────────────────────────────────────────────────────
// Bottom sheet on phones, centered panel on desktop. Opening one closes the one that was open, except a sheet that
// stays (a list of lines): it waits, hidden, under the word sheet you opened from it, and is back when that closes.
const open = []; // the sheets there are now, the one on top last

/** Returns { el, close }. `stay`: keep this sheet underneath the next one instead of closing it. */
export function sheet(content, { onClose, label = 'Details', wide = false, stay = false } = {}) {
  let prevFocus = document.activeElement;
  const below = open.at(-1);
  if (below?.stay) below.back.classList.add('under');
  else if (below) { prevFocus = below.prevFocus; below.close({ replaced: true }); }
  const panel = h('div.sheet-panel', { role: 'dialog', 'aria-modal': 'true', 'aria-label': label, class: wide ? 'wide' : '' },
    h('div.sheet-grip', { 'aria-hidden': 'true' }),
    h('div.sheet-top', h('button.sheet-x', { 'aria-label': 'Close', onclick: () => close() }, icon('close'))),
    content);
  const back = h('div.sheet-back', { onclick: (e) => { if (e.target === back) close(); } }, panel);
  const me = { back, close, stay, prevFocus };
  open.push(me);
  document.body.append(back);
  pushBack();
  requestAnimationFrame(() => back.classList.add('open'));
  setTimeout(() => { if (open.at(-1) === me) panel.querySelector('button:not(.sheet-x), input, [tabindex="0"]')?.focus?.({ preventScroll: true }); }, 50);
  const onKey = (e) => {
    if (open.at(-1) !== me) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    // Keep Tab inside the sheet while it's open.
    if (e.key === 'Tab') {
      const f = [...panel.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  // swipe down to close on touch
  let y0 = null;
  panel.addEventListener('touchstart', (e) => { if (panel.scrollTop <= 0) y0 = e.touches[0].clientY; }, { passive: true });
  panel.addEventListener('touchmove', (e) => { if (y0 != null) { const dy = e.touches[0].clientY - y0; if (dy > 0) panel.style.transform = `translateY(${dy}px)`; } }, { passive: true });
  panel.addEventListener('touchend', (e) => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; panel.style.transform = ''; if (dy > 90) close(); });
  /** `replaced`: another sheet takes its place, so what's underneath stays hidden and focus stays where it is. */
  function close({ replaced = false } = {}) {
    const at = open.indexOf(me);
    if (at < 0) return;
    open.splice(at, 1);
    document.removeEventListener('keydown', onKey, true);
    back.classList.remove('open');
    setTimeout(() => back.remove(), 220);
    if (!replaced) {
      open.at(-1)?.back.classList.remove('under');
      prevFocus?.focus?.({ preventScroll: true });
      setTimeout(dropBack);
    }
    onClose?.();
  }
  return { el: panel, close };
}

export function closeSheets() {
  while (open.length) open.at(-1).close();
}

/** The sheet this element is in stays open under the next one (a word tapped in a transcript). */
export function keepSheetOf(el) {
  const s = open.find((x) => x.back === el.closest('.sheet-back'));
  if (s) s.stay = true;
}

// The phone's Back button closes a sheet instead of leaving the page: an open sheet has its own entry in the history
// (state { sheet: how many are open }, same address). Closing it any other way takes that entry off again.
let backWatched = false;
let ownBackAt = 0; // we went back ourselves just now, to take an entry off
const sheetEntry = () => Number(history.state?.sheet) || 0;

/** Turn that on (js/main.js, once, at the start). */
export function watchBack() {
  backWatched = true;
  if (sheetEntry()) history.replaceState(null, ''); // reloaded with a sheet open: it isn't any more
  window.addEventListener('popstate', () => {
    const own = Date.now() - ownBackAt < 1000;
    ownBackAt = 0;
    if (own) { pushBack(); return; } // (a sheet may have opened in the meantime)
    while (open.length > sheetEntry()) open.at(-1).close();
    dropBack(); // Back from a page a sheet's link led to: its entry is still there, skip it
  });
}
function pushBack() {
  if (backWatched && sheetEntry() < open.length) history.pushState({ sheet: open.length }, '');
}
function dropBack() {
  const extra = backWatched ? sheetEntry() - open.length : 0;
  // A link in the sheet that already moved on has an entry without `sheet`: nothing to take off then.
  if (extra > 0) { ownBackAt = Date.now(); history.go(-extra); }
}

export const clampNum = (x, a, b) => Math.max(a, Math.min(b, x));

export function fmtDays(days) {
  if (days < 1 / 24) return 'in a few minutes';
  if (days < 1) return `in ${Math.round(days * 24)} h`;
  if (days < 30) return `in ${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'}`;
  return `in ${Math.round(days / 30)} mo`;
}

export function download(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
