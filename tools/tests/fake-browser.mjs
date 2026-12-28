// A very small browser for the tests: a DOM, a YouTube player and a clock you move by hand. Only what the app uses.
// Importing it puts document, window, history and friends in place (tools/tests/ui.test.mjs, shell.test.mjs).

// ═══ a tiny fake DOM ════════════════════════════════════════════════════════
export class FNode {}
export class FText extends FNode {
  constructor(text) { super(); this.data = String(text); this.parentNode = null; }
  get textContent() { return this.data; }
}
/** Simple selectors: tag, .class, [attr], [attr="value"], :not(one of those), descendants ("a .b"), and comma lists. */
function matchesOne(el, part) {
  const m = part.match(/^([a-z0-9-]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)(?::not\(([^)]+)\))?$/i);
  if (!m) throw new Error(`fake DOM: unsupported selector ${part}`);
  const [, tag, cls, attrs, not] = m;
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  if (cls && !cls.split('.').filter(Boolean).every((c) => el._classes.has(c))) return false;
  for (const [, name, value] of attrs.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    const have = name.startsWith('data-') ? el.dataset[name.slice(5)] : el.attrs[name];
    if (have === undefined || (value !== undefined && have !== value)) return false;
  }
  return !not || !matchesOne(el, not);
}
function matches(el, sel) {
  return sel.split(',').some((alt) => {
    const parts = alt.trim().split(/\s+/);
    if (!matchesOne(el, parts.pop())) return false;
    let n = el.parentNode;
    while (parts.length) {
      const want = parts.at(-1);
      while (n && !(n instanceof FEl && matchesOne(n, want))) n = n.parentNode;
      if (!n) return false;
      parts.pop();
      n = n.parentNode;
    }
    return true;
  });
}
let focused = null;
export class FEl extends FNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.parentNode = null;
    this.style = { setProperty(k, v) { this[k] = String(v); }, getPropertyValue(k) { return this[k] ?? ''; } };
    this.dataset = {};
    this.scrollTop = 0;
    this._classes = new Set();
    this.classList = {
      add: (...c) => c.forEach((x) => this._classes.add(x)),
      remove: (...c) => c.forEach((x) => this._classes.delete(x)),
      toggle: (c, on) => { if (on ?? !this._classes.has(c)) this._classes.add(c); else this._classes.delete(c); },
      contains: (c) => this._classes.has(c),
    };
  }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  set innerHTML(v) { this._html = v; }
  get parentElement() { return this.parentNode; }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(String(v)); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  _adopt(kid) {
    const node = typeof kid === 'string' ? new FText(kid) : kid;
    node.parentNode?._drop(node);
    node.parentNode = this;
    return node;
  }
  _drop(node) { this.children = this.children.filter((c) => c !== node); node.parentNode = null; poke(this); }
  append(...kids) { for (const k of kids) this.children.push(this._adopt(k)); poke(this); }
  replaceChildren(...kids) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...kids);
    poke(this);
  }
  remove() { this.parentNode?._drop(this); }
  replaceWith(n) { const p = this.parentNode; const i = p.children.indexOf(this); p.children[i] = p._adopt(n); this.parentNode = null; }
  after(n) { const p = this.parentNode; p.children.splice(p.children.indexOf(this) + 1, 0, p._adopt(n)); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (n instanceof FEl && matches(n, sel)) return n; return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) if (c instanceof FEl) { if (matches(c, sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 4, ...this.rect }; } // (a test can set el.rect)
  focus() { focused = this; }
  blur() { if (focused === this) focused = null; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  before(n) { const p = this.parentNode; const node = p._adopt(n); p.children.splice(p.children.indexOf(this), 0, node); }
  hasAttribute(k) { return k in this.attrs; }
  scrollTo(o) { this.scrollTop = o.top; (this.scrolls ||= []).push(o); }
}
// "A child of <body> was added or removed" is all the sheet watcher (afterSheetCloses) needs.
const observers = new Set();
function poke(el) { if (el === document.body) for (const o of observers) queueMicrotask(() => o.cb([])); }
class FakeMutationObserver {
  constructor(cb) { this.cb = cb; }
  observe() { observers.add(this); }
  disconnect() { observers.delete(this); }
}
/** A click that bubbles from `el` up through its parents to the document, like the browser's. */
export function click(el, extra = {}) {
  return fire(el, 'click', { clientX: 0, clientY: 0, detail: 1, ...extra });
}
/** Any event: first the document's capturing listeners, then up from `el`. → the event (stopped, prevented) */
export function fire(el, type, extra = {}) {
  const e = { type, target: el, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...extra };
  for (const { fn, capture } of [...(docListeners[type] || [])]) if (capture && !e.stopped) fn(e);
  for (let n = el; n && !e.stopped; n = n.parentNode) { e.currentTarget = n; for (const fn of [...(n.listeners?.[type] || [])]) fn(e); }
  if (!e.stopped) for (const { fn, capture } of [...(docListeners[type] || [])]) if (!capture) fn(e);
  return e;
}

const docListeners = {}; // on document: { fn, capture }
const winEvents = new EventTarget();
export const fakeDocument = {
  documentElement: new FEl('html'),
  hidden: false,
  body: new FEl('body'),
  head: new FEl('head'),
  createElement: (tag) => new FEl(tag),
  createTextNode: (t) => new FText(t),
  querySelector: (sel) => fakeDocument.body.querySelector(sel),
  querySelectorAll: (sel) => fakeDocument.body.querySelectorAll(sel),
  getElementById: (id) => { const find = (n) => (n.attrs?.id === id || n.id === id ? n : (n.children || []).map(find).find(Boolean)); return find(fakeDocument.body) || null; },
  get activeElement() { return focused || fakeDocument.body; },
  addEventListener(type, fn, capture = false) { (docListeners[type] ||= []).push({ fn, capture: Boolean(capture) }); },
  removeEventListener(type, fn) { docListeners[type] = (docListeners[type] || []).filter((l) => l.fn !== fn); },
};
globalThis.document = fakeDocument;
globalThis.Node = FNode;
globalThis.MutationObserver = FakeMutationObserver;
const soon = (...events) => setTimeout(() => events.forEach((t) => globalThis.window.fire(t)), 0);
let hash = '';
/** The address: changing the #hash (or following a link) makes a history entry at once and tells the page a moment later. */
globalThis.location = {
  origin: 'http://localhost:8080', protocol: 'http:', hostname: 'localhost', reload() {},
  get hash() { return hash; },
  set hash(v) { const to = v.startsWith('#') ? v : `#${v}`; if (to === hash) return; hash = to; fakeHistory._push(null, hash); soon('popstate', 'hashchange'); },
  replace(v) { hash = v; fakeHistory.entries[fakeHistory.at] = { state: null, hash }; soon('popstate', 'hashchange'); },
};
globalThis.navigator ??= {}; // (Node 21 and later has one)
globalThis.BroadcastChannel = class { postMessage() {} close() {} addEventListener() {} removeEventListener() {} }; // (Node's own keeps the test running for ever)
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
/** Which media queries hold: a test adds to this. */
export const media = new Set();
globalThis.matchMedia = (q) => ({ matches: media.has(q), addEventListener() {} });
globalThis.CustomEvent ??= class CustomEvent extends Event {};
globalThis.window = {
  YT: null,
  addEventListener: (t, fn) => winEvents.addEventListener(t, fn),
  removeEventListener: (t, fn) => winEvents.removeEventListener(t, fn),
  fire: (t) => winEvents.dispatchEvent(new Event(t)),
  scrollTo() {},
};
/** The browser's history, as far as the app uses it: entries with a state and an address (the #hash). */
export const fakeHistory = {
  entries: [{ state: null, hash: '' }],
  at: 0,
  get state() { return this.entries[this.at].state; },
  get length() { return this.entries.length; },
  _push(state, at) { this.entries.splice(this.at + 1, Infinity, { state, hash: at }); this.at++; },
  pushState(state) { this._push(state, hash); },
  replaceState(state) { this.entries[this.at].state = state; },
  /** Goes there a moment later, like a real browser, then tells the page. */
  go(n) {
    setTimeout(() => {
      this.at = Math.max(0, Math.min(this.entries.length - 1, this.at + n));
      const moved = hash !== this.entries[this.at].hash;
      hash = this.entries[this.at].hash;
      globalThis.window.fire('popstate');
      if (moved) globalThis.window.fire('hashchange');
    }, 1);
  },
  back() { this.go(-1); },
  reset() { this.entries = [{ state: null, hash: '' }]; this.at = 0; hash = ''; },
};
globalThis.history = fakeHistory;

// ═══ a fake YouTube player ══════════════════════════════════════════════════
export class FakePlayer {
  static all = [];
  static get last() { return FakePlayer.all.at(-1); }
  constructor(mount, opts) {
    this.opts = opts;
    this.events = opts.events;
    this.vars = opts.playerVars;
    this.state = -1; // unstarted
    this.t = this.vars.start || 0;
    this.muted = Boolean(this.vars.mute);
    this.duration = 40;
    this.soundAllowed = true; // false = the browser refuses to start with sound (iPhone)
    this.destroyed = false;
    this.calls = [];
    FakePlayer.all.push(this);
  }
  setState(s) { this.state = s; this.events.onStateChange?.({ data: s }); }
  ready() { this.events.onReady?.({}); }
  playVideo() { this.calls.push('play'); if (this.muted || this.soundAllowed) this.setState(1); else this.state = 5; }
  pauseVideo() { this.calls.push('pause'); this.setState(2); }
  seekTo(t) { this.calls.push(`seek:${t}`); this.t = t; }
  mute() { this.muted = true; }
  unMute() { this.muted = false; }
  isMuted() { return this.muted; }
  setVolume() {}
  setPlaybackRate() {}
  unloadModule() {}
  getOptions() { return []; }
  getPlayerState() { return this.state; }
  getCurrentTime() { return this.t; }
  getDuration() { return this.duration; }
  loadVideoById(o) { this.calls.push(`load:${o.startSeconds}-${o.endSeconds}`); this.t = o.startSeconds; this.setState(1); }
  destroy() { this.destroyed = true; }
}
export const FAKE_YT = { Player: FakePlayer, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } };

// ═══ fake time ══════════════════════════════════════════════════════════════
export function installClock() {
  const real = { setTimeout, clearTimeout, setInterval, clearInterval, now: Date.now };
  let now = 1_800_000_000_000;
  let nextId = 0;
  const timers = new Map();
  globalThis.setTimeout = (fn, ms = 0) => { timers.set(++nextId, { fn, at: now + ms, every: 0 }); return nextId; };
  globalThis.setInterval = (fn, ms = 0) => { timers.set(++nextId, { fn, at: now + ms, every: Math.max(1, ms) }); return nextId; };
  globalThis.clearTimeout = (id) => { timers.delete(id); };
  globalThis.clearInterval = globalThis.clearTimeout;
  Date.now = () => now;
  return {
    get now() { return now; },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let pick = null;
        for (const [id, t] of timers) if (t.at <= end && (!pick || t.at < pick[1].at)) pick = [id, t];
        if (!pick) break;
        const [id, t] = pick;
        now = t.at;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
      }
      now = end;
    },
    restore() { Object.assign(globalThis, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout, setInterval: real.setInterval, clearInterval: real.clearInterval }); Date.now = real.now; },
  };
}
