// Tests for the video card, the quiz "moment" clip, the service worker, the manifest and the CSS.
// Run: npm test  (or: node --test tools/tests/ui.test.mjs)
//
// There is no browser here, so the cards run against a very small fake DOM and a fake YouTube
// player (below). Time is fake too: nothing waits, and the test moves the clock by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flush = () => new Promise((r) => setImmediate(r));

// ═══ a tiny fake DOM ════════════════════════════════════════════════════════
class FNode {}
class FText extends FNode {
  constructor(text) { super(); this.data = String(text); this.parentNode = null; }
  get textContent() { return this.data; }
}
/** Simple selectors only: tag, .class, [attr], descendants ("a .b"), and comma lists of those. */
function matchesOne(el, part) {
  const m = part.match(/^([a-z0-9-]*)((?:\.[\w-]+)*)(?:\[([\w-]+)\])?$/i);
  if (!m) throw new Error(`fake DOM: unsupported selector ${part}`);
  const [, tag, cls, attr] = m;
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  if (cls && !cls.split('.').filter(Boolean).every((c) => el._classes.has(c))) return false;
  if (attr && !(attr in el.attrs)) return false;
  return true;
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
class FEl extends FNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.parentNode = null;
    this.style = {};
    this.dataset = {};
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
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 4 }; }
  focus() {}
}
// "A child of <body> was added or removed" is all the sheet watcher (afterSheetCloses) needs.
const observers = new Set();
function poke(el) { if (el === document.body) for (const o of observers) queueMicrotask(() => o.cb([])); }
class FakeMutationObserver {
  constructor(cb) { this.cb = cb; }
  observe() { observers.add(this); }
  disconnect() { observers.delete(this); }
}
/** A click that bubbles from `el` up through its parents, like the browser's. */
function click(el, extra = {}) {
  const e = { type: 'click', target: el, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {}, clientX: 0, clientY: 0, ...extra };
  for (let n = el; n && !e.stopped; n = n.parentNode) { e.currentTarget = n; for (const fn of n.listeners?.click || []) fn(e); }
  return e;
}

const winEvents = new EventTarget();
const fakeDocument = {
  body: new FEl('body'),
  head: new FEl('head'),
  createElement: (tag) => new FEl(tag),
  createTextNode: (t) => new FText(t),
  querySelector: (sel) => fakeDocument.body.querySelector(sel),
  querySelectorAll: (sel) => fakeDocument.body.querySelectorAll(sel),
};
globalThis.document = fakeDocument;
globalThis.Node = FNode;
globalThis.MutationObserver = FakeMutationObserver;
globalThis.location = { origin: 'http://localhost:8080' };
globalThis.CustomEvent ??= class CustomEvent extends Event {};
globalThis.window = {
  YT: null,
  addEventListener: (t, fn) => winEvents.addEventListener(t, fn),
  removeEventListener: (t, fn) => winEvents.removeEventListener(t, fn),
  fire: (t) => winEvents.dispatchEvent(new Event(t)),
};

// ═══ a fake YouTube player ══════════════════════════════════════════════════
class FakePlayer {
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
const FAKE_YT = { Player: FakePlayer, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } };

// ═══ fake time ══════════════════════════════════════════════════════════════
function installClock() {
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

const { defaultState } = await import('../../js/store.js');
const { parseLine } = await import('../../js/text.js');
const { lookupWord } = await import('../../js/content.js');
const Y = await import('../../js/youtube.js');
const { videoCard, slowRate } = await import('../../js/cards/video.js');
const { quizCard, reviewCard } = await import('../../js/cards/interactive.js');
const { starredCard } = await import('../../js/cards/starred.js');
const Stars = await import('../../js/stars.js');
const Know = await import('../../js/knowledge.js');

// ═══ helpers for the card tests ═════════════════════════════════════════════
function makeApp() {
  const state = defaultState();
  state.onboarded = true;
  const feed = { current: null, replaced: [], nexted: 0, next() { this.nexted++; }, replace(c) { this.replaced.push(c); } };
  return { state, store: { saveSoon() {} }, bus: new EventTarget(), tts: { speak() {}, cancel() {}, prefetch() {} }, feed };
}
const cue = (start, end, line = '我[wǒ] 想[xiǎng] 吃[chī]', en = 'I want to eat') => ({ start, end, tokens: parseLine(line), en });
const libVideo = (extra = {}) => ({
  id: 'yt:abcdefghijk', vid: 'abcdefghijk', title: 'A test video', ch: 'c', channel: { name: 'Chan', kind: 'learner' },
  short: true, dur: 40, level: 2, topics: ['food'], subInfo: { l: 'zh', n: 30 }, subs: [cue(0, 5)], ...extra,
});
/** Run `fn(ctx)` with fake time, a fresh app and the fake YouTube API; always puts the real clock back. */
async function withCards(fn) {
  const clock = installClock();
  FakePlayer.all.length = 0;
  globalThis.window.YT = FAKE_YT;
  const app = makeApp();
  fakeDocument.body.replaceChildren();
  try { await fn({ app, clock }); } finally { clock.restore(); globalThis.window.YT = null; }
}
const q = (card, sel) => card.el.querySelector(sel);
/** Make a card the one on screen: the feed would have called activate(). */
async function show(card, app) {
  app.feed.current = card;
  card.activate();
  await flush();
}

// ═══ the pure helpers ═══════════════════════════════════════════════════════
test('youtube helpers: clip windows', () => {
  assert.deepEqual(Y.clipWindow({ subInfo: { win: [100, 170] } }), [100, 170]);
  assert.deepEqual(Y.clipWindow({ win: [5, 80], subInfo: { win: [100, 170] } }), [5, 80], 'v.win wins');
  assert.equal(Y.clipWindow({ subInfo: { n: 30 } }), null);
  assert.equal(Y.clipWindow({ win: [10, 11] }), null, 'a sliver is no window');
  assert.equal(Y.clipWindow({ win: ['x', 5] }), null);
  assert.equal(Y.clipWindow({ win: [-5, 40] })[0], 0);
  assert.deepEqual(Y.clipWindow({ win: [100, 400] }, 300), [100, 300], 'the end is capped by the real length');
  assert.equal(Y.playFraction(135, [100, 170]), 0.5);
  assert.equal(Y.playFraction(90, [100, 170]), 0);
  assert.equal(Y.playFraction(999, [100, 170]), 1);
  assert.equal(Y.playFraction(20, null, 40), 0.5);
  assert.equal(Y.playFraction(20, null, 0), 0);
  assert.equal(Y.windowTime(0.25, [100, 180]), 120);
  assert.equal(Y.windowTime(0.25, null, 40), 10);
  assert.equal(Y.seekWithin(500, [100, 170]), 169.5);
  assert.equal(Y.seekWithin(10, [100, 170]), 100);
  assert.equal(Y.seekWithin(-3, null), 0);
  assert.equal(Y.windowEdge(169.7, [100, 170]), 'end');
  assert.equal(Y.windowEdge(120, [100, 170]), null);
  assert.equal(Y.windowEdge(50, [100, 170]), 'before');
  assert.equal(Y.windowEdge(99, [100, 170]), null, 'a second before the start is fine');
  assert.equal(Y.windowEdge(5, null), null);
});

test('youtube helpers: one "open on YouTube" address that starts at the best bit', () => {
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', win: [100.8, 170] }), 'https://www.youtube.com/watch?v=abcdefghijk&t=100s');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', subInfo: { win: [62, 140] }, url: 'https://youtu.be/abcdefghijk' }), 'https://www.youtube.com/watch?v=abcdefghijk&t=62s', 'the window beats a pasted link');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', short: true }), 'https://www.youtube.com/shorts/abcdefghijk');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk' }), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', url: 'https://youtu.be/abcdefghijk?t=9' }), 'https://youtu.be/abcdefghijk?t=9');
  assert.equal(Y.watchUrl({ platform: 'ig', code: 'ABC', kind: 'reel' }), 'https://www.instagram.com/reel/ABC/');
  // the More menu and the "won't play" panel both use it, so the two exits agree
  assert.match(read('js/cards/base.js'), /href: watchUrl\(spec\.video\)/);
  assert.match(read('js/cards/video.js'), /watchUrl\(v\)/);
});

test('youtube helpers: how long to expect, failures, moments', () => {
  assert.equal(Y.expectedMs({ win: [100, 175] }), 75000);
  assert.equal(Y.expectedMs({ short: true, dur: 30 }), 30000);
  assert.equal(Y.expectedMs({ short: true }), 40000);
  assert.equal(Y.expectedMs({ short: false, dur: 50 }), 50000);
  assert.equal(Y.expectedMs({ short: false, dur: 600 }), 90000);
  assert.equal(Y.expectedMs({ short: false }), 90000);
  assert.equal(Y.expectedMs({ short: false }, 60), 60000);
  for (const code of [2, 100, 101, 150, '101']) assert.ok(Y.isPermanentError(code), String(code));
  for (const code of [5, 153, 'load', undefined]) assert.ok(!Y.isPermanentError(code), String(code));
  assert.deepEqual(Y.brokenEntry(101, 5), { t: 5, code: 101 });
  assert.deepEqual(Y.brokenEntry(undefined, 5), { t: 5, code: 'load' });
  assert.deepEqual(Y.momentWindow({ vid: 'abcdefghijk', start: 10, end: 12.5 }), { vid: 'abcdefghijk', start: 9.6, end: 12.8 });
  assert.equal(Y.momentWindow({ vid: 'abcdefghijk', start: 0.1, end: 2 }).start, 0);
  assert.equal(Y.momentWindow({ vid: 'abcdefghijk', start: 10, end: 60 }).end, 9.6 + 12, 'a long line is cut short');
  for (const bad of [null, {}, { vid: 'short', start: 1, end: 2 }, { vid: 'abcdefghijk', start: 5, end: 5 }, { vid: 'abcdefghijk', start: 'x', end: 5 }]) assert.equal(Y.momentWindow(bad), null);
});

// ═══ offline cache, manifest, CSS ═══════════════════════════════════════════
function loadSW() {
  const handlers = {};
  const added = [];
  const fetches = [];
  const ctx = {
    self: { addEventListener: (t, fn) => { handlers[t] = fn; }, location: { origin: 'https://example.test' }, skipWaiting() {}, clients: { claim: async () => {} } },
    caches: { open: async () => ({ addAll: async (reqs) => { added.push(...reqs); }, put: async () => {} }), keys: async () => [], match: async () => undefined },
    Request: class { constructor(url, init) { this.url = url; this.cache = init?.cache; } },
    Response: { error: () => 'error' },
    URL,
    fetch: (...args) => { fetches.push(args); return Promise.resolve({ status: 200, clone() { return this; } }); },
  };
  vm.createContext(ctx);
  vm.runInContext(read('sw.js'), ctx);
  return { handlers, added, fetches, shell: vm.runInContext('SHELL', ctx), cacheName: vm.runInContext('CACHE', ctx) };
}

/** Every file reachable from `entry` by import / export-from / import('...') with a relative path. */
function reachable(entry) {
  const seen = new Set();
  const todo = [entry];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.endsWith('.js')) continue;
    const src = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
  }
  return seen;
}

test('service worker: every module the app imports is cached for offline use', () => {
  const { shell } = loadSW();
  const inShell = new Set(shell.map((f) => f.replace(/^\.\//, '')));
  const missing = [...reachable('js/main.js')].filter((f) => !inShell.has(f));
  assert.deepEqual(missing, [], `add these to SHELL in sw.js: ${missing.join(', ')}`);
  // …and so is everything else that is shipped as app code or data
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
  const shipped = [...walk('js').filter((f) => f.endsWith('.js')), ...fs.readdirSync(path.join(ROOT, 'data')).filter((f) => /\.(js|json)$/.test(f)).map((f) => `data/${f}`)];
  assert.deepEqual(shipped.filter((f) => !inShell.has(f)), []);
  // and nothing in SHELL is a typo
  for (const f of inShell) if (f && f !== './') assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} is in SHELL but does not exist`);
  assert.equal(new Set(shell).size, shell.length, 'no duplicates');
  assert.ok(inShell.has('js/cards/supply.js'));
});

test('service worker: fresh copies at install and for app files, a new cache name', async () => {
  const { handlers, added, fetches, shell, cacheName } = loadSW();
  assert.ok(Number(cacheName.match(/-v(\d+)$/)?.[1]) >= 8, `cache name should be bumped, is ${cacheName}`);
  let installing;
  handlers.install({ waitUntil: (p) => { installing = p; } });
  await installing;
  assert.equal(added.length, shell.length);
  assert.ok(added.every((r) => r.cache === 'no-cache'), 'install must not take copies from the browser cache');
  const run = async (mode, url) => {
    let out;
    handlers.fetch({ request: { method: 'GET', url, mode }, respondWith: (p) => { out = p; } });
    await out;
    return fetches.at(-1);
  };
  const module = await run('cors', 'https://example.test/js/cards/video.js');
  assert.equal(module[1]?.cache, 'no-cache');
  const subs = await run('cors', 'https://example.test/data/subs/abcdefghijk.json');
  assert.equal(subs[1]?.cache, 'no-cache');
  const page = await run('navigate', 'https://example.test/');
  assert.equal(page.length, 1, 'a page navigation is fetched as it is');
  const before = fetches.length;
  handlers.fetch({ request: { method: 'GET', url: 'https://example.test/api/status', mode: 'cors' }, respondWith: () => assert.fail('the dev server API is never cached') });
  assert.equal(fetches.length, before);
});

test('manifest: installable, and not locked to portrait', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.notEqual(m.orientation, 'portrait');
  assert.ok(!m.orientation || ['any', 'natural'].includes(m.orientation), `orientation ${m.orientation}`);
  assert.equal(m.display, 'standalone');
  for (const icon of m.icons) assert.ok(fs.existsSync(path.join(ROOT, icon.src)), icon.src);
  assert.ok(m.start_url.startsWith('./'));
});

test('css: instagram embeds take taps, the sound pill moves the subtitles, dead rules are gone', () => {
  const css = read('css/app.css');
  assert.ok(!/\.vnotice\b/.test(css), '.vnotice was left over from the YouTube-captions notice');
  assert.match(css, /\.v-ig \.vslot iframe\s*\{[^}]*pointer-events:\s*auto/);
  assert.match(css, /\.vbox\.has-pill \.vsubs\.over\s*\{[^}]*bottom:\s*72px/);
  assert.match(css, /\.vslot iframe\s*\{\s*pointer-events:\s*none/, 'YouTube stays behind our tap layer');
  assert.match(css, /\.moment-btn\b/);
});

// ═══ video card: playing, sound, failures ═══════════════════════════════════
test('video card: a warmed-up player still gets the autoplay check, and the pill clears the subtitles', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    card.warm(); // the feed does this for the next card, long before it is shown
    await flush();
    const p = FakePlayer.last;
    p.soundAllowed = false; // iPhone: no sound without a tap inside the player
    p.ready();
    assert.deepEqual(p.calls, [], 'warming up must not play');
    await show(card, app);
    assert.ok(p.calls.includes('play'), 'it plays when shown');
    assert.equal(p.state, 5, 'the browser refused');
    clock.tick(1700);
    assert.ok(p.muted, 'falls back to playing muted');
    assert.equal(p.state, 1);
    const pill = q(card, '.vsound-pill');
    assert.equal(pill.hidden, false, 'offers one-tap sound');
    assert.ok(q(card, '.vbox').classList.contains('has-pill'), 'subtitles are lifted above the pill');
    assert.ok(card.el.classList.contains('v-needs-tap'));
    // leaving the card clears all of it, so the next time starts clean
    card.deactivate();
    assert.equal(pill.hidden, true);
    assert.ok(!q(card, '.vbox').classList.contains('has-pill'));
    assert.ok(!card.el.classList.contains('v-needs-tap'));
  });
});

test('video card: pausing and playing again does not turn the sound back on', async () => {
  await withCards(async ({ app, clock }) => {
    app.state.settings.sound = false; // muted on purpose (🔇 or Settings)
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    clock.tick(300);
    assert.ok(p.muted);
    card.togglePlay(); // tap: pause
    assert.equal(p.state, 2);
    card.togglePlay(); // tap: play
    assert.equal(p.state, 1);
    assert.equal(app.state.settings.sound, false, 'the mute setting is untouched');
    assert.ok(p.muted);
    // the tap on a video that is not ready yet doesn't flip it either
    const other = videoCard(app, { type: 'video', video: libVideo({ vid: 'bbbbbbbbbbb', id: 'yt:bbbbbbbbbbb' }) });
    other.togglePlay();
    await flush();
    assert.equal(app.state.settings.sound, false);
  });
});

test('video card: a passing failure is remembered for a day with its code, offers Try again, and is not a dislike', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.events.onError({ data: 5 });
    assert.deepEqual(app.state.broken.abcdefghijk, { t: clock.now, code: 5 });
    assert.equal(card.signals.autoSkipped, true, 'swiping past it must not count as a dislike');
    assert.ok(p.destroyed, 'the broken player is thrown away');
    const retryBtn = q(card, '.vfail button');
    assert.ok(retryBtn, 'Try again');
    assert.match(retryBtn.textContent, /Try again/);
    assert.ok(q(card, '.vfail a'), 'Watch there stays');
    assert.equal(app.feed.replaced.length, 0, 'the card you are on is never swapped');
    click(retryBtn);
    await flush();
    assert.equal(app.state.broken.abcdefghijk, undefined, 'trying again forgets the mark');
    assert.equal(card.signals.autoSkipped, false);
    assert.equal(q(card, '.vfail'), null);
    assert.equal(FakePlayer.all.length, 2, 'a fresh player');
    assert.equal(q(card, '.vposter').hidden, false, 'poster and mute button are back');
    assert.equal(q(card, '.vmute').hidden, false);
    FakePlayer.last.ready();
    assert.ok(FakePlayer.last.calls.includes('play'));
  });
});

test('video card: a permanent failure has no retry, and a card still ahead is swapped', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    card.warm(); // ahead of you, not playing
    await flush();
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 101 });
    assert.deepEqual(app.state.broken.abcdefghijk, { t: clock.now, code: 101 });
    assert.equal(q(card, '.vfail button'), null, 'nothing to retry');
    assert.equal(app.feed.replaced[0], card);
    // …and one that failed in a passing way is kept, because it may well work when you get there
    const two = videoCard(app, { type: 'video', video: libVideo({ vid: 'ccccccccccc', id: 'yt:ccccccccccc' }) });
    two.warm();
    await flush();
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 5 });
    assert.equal(app.feed.replaced.length, 1, 'not swapped');
    assert.ok(app.state.broken.ccccccccccc);
    // reaching it tries again by itself
    await show(two, app);
    assert.equal(q(two, '.vfail'), null);
    assert.equal(app.state.broken.ccccccccccc, undefined);
    assert.equal(FakePlayer.all.length, 3);
  });
});

test('video card: YouTube not loading is a "load" failure that ends when the connection returns', async () => {
  await withCards(async ({ app }) => {
    globalThis.window.YT = null; // offline
    const card = videoCard(app, { type: 'video', video: libVideo() });
    app.feed.current = card;
    card.activate();
    const script = fakeDocument.head.children.at(-1);
    assert.ok(script?.src?.includes('youtube.com/iframe_api'));
    script.onerror(); // the script could not be fetched
    await flush();
    assert.equal(app.state.broken.abcdefghijk.code, 'load');
    assert.equal(card.signals.autoSkipped, true);
    assert.ok(q(card, '.vfail button'));
    // another video failed the same way earlier
    app.state.broken.zzzzzzzzzzz = { t: Date.now(), code: 'load' };
    app.state.broken.yyyyyyyyyyy = { t: Date.now(), code: 101 };
    globalThis.window.YT = FAKE_YT;
    globalThis.window.fire('online');
    await flush();
    assert.equal(q(card, '.vfail'), null, 'retries by itself');
    assert.equal(FakePlayer.all.length, 1);
    assert.equal(app.state.broken.abcdefghijk, undefined);
    assert.equal(app.state.broken.zzzzzzzzzzz, undefined, 'all "load" marks go: the connection is back');
    assert.ok(app.state.broken.yyyyyyyyyyy, 'a permanent one stays');
    card.destroy(); // takes its listeners with it
  });
});

test('the version shown in Settings is the service worker\'s: a release bumps both', () => {
  const main = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8').match(/const APP_VERSION = (\d+);/);
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const CACHE = 'shuashua-v(\d+)';/);
  assert.ok(main && sw);
  assert.equal(main[1], sw[1], 'APP_VERSION in js/main.js and CACHE in sw.js');
});

// ═══ video card: word sheets, subtitles, windows, Instagram ═════════════════
test('video card: a word tap pauses the video and the sheet closing resumes it, even when sound is blocked', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.soundAllowed = false;
    p.ready();
    clock.tick(1700); // plays muted, sound blocked: the state that used to restart the video under the sheet
    assert.equal(p.state, 1);
    p.t = 1;
    clock.tick(200); // the line appears
    const word = q(card, '.vsubs .w');
    assert.ok(word, 'a tappable word');
    p.calls.length = 0;
    click(word);
    assert.deepEqual(p.calls, ['pause']);
    assert.equal(p.state, 2);
    assert.ok(card.el.classList.contains('v-paused'));
    fakeDocument.body.append(new FEl('div')); // the feed opens the word sheet
    fakeDocument.body.children[0]._classes.add('sheet-back');
    await flush();
    clock.tick(1500);
    assert.deepEqual(p.calls, ['pause'], 'it stays paused while the sheet is open');
    fakeDocument.body.replaceChildren(); // sheet closed
    await flush();
    assert.deepEqual(p.calls, ['pause', 'play'], 'resumes');
    assert.equal(p.state, 1);
    assert.ok(!card.el.classList.contains('v-paused'));
  });
});

test('video card: a word tap on a video you paused yourself does not start it later', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    card.togglePlay(); // you paused it
    p.calls.length = 0;
    click(q(card, '.vsubs .w'));
    clock.tick(1500); // no sheet showed up
    await flush();
    assert.deepEqual(p.calls, []);
    assert.equal(p.state, 2);
  });
});

test('video card: an English video shows pinyin over every word and what they\'re saying in English; EN switches it', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ subInfo: { l: 'en', n: 30 }, subs: [cue(0, 5, '我[wǒ] 想[xiǎng] 吃[chī]', 'I wanna eat')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    assert.ok(q(card, '.vsubs .zh-line')._classes.has('py-all'), 'pinyin over every word');
    assert.equal(q(card, '.vsubs .en-line')?.textContent, 'I wanna eat', 'the English line, on a vertical English video too');
    const en = q(card, '.en-toggle');
    assert.ok(en, 'an EN button on the video');
    assert.equal(en.getAttribute('aria-pressed'), 'true');
    click(en);
    assert.equal(app.state.settings.vidEnglish, 'off');
    assert.equal(en.getAttribute('aria-pressed'), 'false');
    assert.equal(q(card, '.vsubs .en-line'), null, 'gone at once, the video keeps playing');
    assert.equal(p.state, 1);
    click(en);
    assert.equal(app.state.settings.vidEnglish, 'show');
    assert.ok(q(card, '.vsubs .en-line'));
    app.state.settings.vidEnglish = 'blur';
    card.refresh();
    assert.ok(q(card, '.vsubs .en-line')._classes.has('en-blur'), 'Tap = blurred until tapped');
    // English videos never say the Chinese word: no "hear it in the video"
    assert.equal(card.hearWord('想'), null);
  });
});

test('video card: "Hear it in the video" plays the line with the word while the sheet stays open, then holds again', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ short: false, dur: 40, subs: [cue(0, 5), cue(5, 9, '你[nǐ] 好[hǎo]', 'Hi'), cue(10, 14, '饺子[jiǎo zi]', 'Dumplings')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 6;
    clock.tick(200);
    click(q(card, '.vsubs .w')); // tap 你: paused for the sheet
    fakeDocument.body.append(new FEl('div'));
    fakeDocument.body.children[0]._classes.add('sheet-back');
    await flush();
    assert.equal(card.hearWord('不在'), null, 'a word no line has');
    const hear = card.hearWord('你');
    assert.equal(typeof hear, 'function');
    p.calls.length = 0;
    hear();
    assert.deepEqual(p.calls, ['seek:4.85', 'play'], 'from just before the line on screen');
    assert.equal(p.state, 1, 'the open sheet doesn\'t stop it this time');
    p.t = 8;
    clock.tick(200);
    assert.equal(p.state, 1, 'still saying it');
    p.t = 9.3;
    clock.tick(200);
    assert.equal(p.calls.at(-1), 'pause', 'the line is over: waits for the sheet again');
    assert.ok(card.el.classList.contains('v-paused'));
    // a piece of a longer word ("Made of" in the sheet) finds the line it's in
    p.calls.length = 0;
    card.hearWord('饺')();
    assert.deepEqual(p.calls, ['seek:9.85', 'play']);
    p.t = 14.3;
    clock.tick(200);
    assert.equal(p.calls.at(-1), 'pause');
    fakeDocument.body.replaceChildren(); // sheet closed: carries on
    await flush();
    assert.equal(p.calls.at(-1), 'play');
    assert.equal(p.state, 1);
  });
});

test('video card: refresh() redraws the subtitles and transcript without touching the player', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ transcript: [{ tokens: parseLine('你[nǐ] 好[hǎo]'), en: 'Hello' }] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    const line = q(card, '.vsubs .zh-line');
    const trLine = q(card, '.vtranscript .zh-line');
    assert.ok(line && trLine);
    assert.ok(line._classes.has('py-all'), 'videos have pinyin over every word unless you change it');
    app.state.settings.pinyin = 'off'; // the general setting (lessons) doesn't touch videos…
    app.state.settings.vidPinyin = 'smart'; // …"Pinyin on videos" does
    app.state.settings.english = 'show';
    card.refresh();
    assert.ok(q(card, '.vsubs .zh-line')._classes.has('py-smart'), 'the line on screen follows the new setting');
    assert.notEqual(q(card, '.vtranscript .zh-line'), trLine, 'and so does the transcript');
    assert.ok(q(card, '.vtranscript .zh-line')._classes.has('py-smart'));
    assert.equal(p.destroyed, false);
    assert.equal(FakePlayer.all.length, 1);
    assert.equal(p.state, 1, 'still playing');
  });
});

test('video card: the best bit plays between start and end, loops, and counts from the window', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ short: false, dur: 600, subInfo: { l: 'zh', n: 40, win: [100, 170] }, subs: [cue(100, 110), cue(110, 120), cue(160, 169)] });
    const card = videoCard(app, { type: 'video', video });
    assert.equal(card.expected, 70000, 'expected time is the window, not the video');
    assert.equal(q(card, '.best-badge').hidden, false);
    await show(card, app);
    const p = FakePlayer.last;
    assert.equal(p.vars.start, 100);
    assert.equal(p.vars.end, 170);
    assert.ok(!('loop' in p.vars) && !('playlist' in p.vars));
    p.duration = 600;
    p.ready();
    assert.equal(p.vars.autoplay, 1);
    // progress is relative to the window
    p.t = 135;
    clock.tick(200);
    assert.equal(q(card, '.vprog').firstChild.style.transform, 'scaleX(0.5000)');
    // tapping the bar seeks inside the window
    click(q(card, '.vprog'), { clientX: 50 }); // 25% of a 200px bar
    assert.ok(p.calls.includes('seek:117.5'));
    // the end of the window: round again
    p.t = 169.8;
    clock.tick(200);
    assert.ok(p.calls.includes('seek:100'), 'back to the start of the window');
    assert.equal(card.signals.replays, 1);
    assert.equal(card.signals.completed, true);
    // wandering outside is brought back, without counting as a loop
    clock.tick(1500);
    p.calls.length = 0;
    p.t = 20;
    clock.tick(200);
    assert.deepEqual(p.calls, ['seek:100']);
    assert.equal(card.signals.replays, 1);
    // lines and keys stay inside it
    p.t = 112;
    clock.tick(200);
    card.onKey({ key: 'ArrowLeft' }); // the previous line starts at 100
    assert.ok(p.calls.includes('seek:99.85') || p.calls.includes('seek:100'), p.calls.join());
    p.calls.length = 0;
    p.t = 168;
    card.onKey({ key: 'ArrowRight' });
    assert.ok(p.calls.every((c) => !c.startsWith('seek:') || Number(c.slice(5)) < 170), p.calls.join());
    // the end event is a loop too (the poll can be slow in a background tab)
    p.calls.length = 0;
    p.setState(0);
    assert.ok(p.calls.includes('seek:100') && p.calls.includes('play'));
    assert.equal(card.signals.replays, 2);
  });
});

test('video card: a video without a window still loops Shorts natively and moves on after a long one', async () => {
  await withCards(async ({ app, clock }) => {
    const short = videoCard(app, { type: 'video', video: libVideo() });
    await show(short, app);
    assert.equal(FakePlayer.last.vars.loop, 1);
    assert.equal(FakePlayer.last.vars.end, undefined);
    assert.equal(short.expected, 40000);
    assert.equal(q(short, '.best-badge').hidden, true);
    const long = videoCard(app, { type: 'video', video: libVideo({ vid: 'ddddddddddd', id: 'yt:ddddddddddd', short: false, dur: 300, subInfo: { l: 'en', n: 30 } }) });
    await show(long, app);
    const p = FakePlayer.last;
    p.ready();
    p.setState(0);
    clock.tick(1000);
    assert.equal(app.feed.nexted, 1);
  });
});

test('video card: subtitles that fail to load say so, retry, and swap a card that is still ahead', async () => {
  await withCards(async ({ app, clock }) => {
    const realFetch = globalThis.fetch;
    const files = { 'data/subs/index.json': { videos: { eeeeeeeeeee: { l: 'zh', n: 30 } } } };
    let broken = true;
    globalThis.fetch = async (url) => {
      if (url === 'data/subs/index.json') return { ok: true, json: async () => files[url] };
      if (url === 'data/subs/eeeeeeeeeee.json') {
        if (broken) throw new Error('offline');
        return { ok: true, json: async () => ({ cues: [[0, 4, '你[nǐ] 好[hǎo]', 'Hello']] }) };
      }
      return { ok: false };
    };
    try {
      const subs = await import('../../js/subs.js');
      await subs.refreshSubsIndex();
      const video = libVideo({ vid: 'eeeeeeeeeee', id: 'yt:eeeeeeeeeee', subs: null, subInfo: subs.subsInfo('eeeeeeeeeee') });
      const card = videoCard(app, { type: 'video', video });
      await flush();
      assert.equal(q(card, '.vsubs-wait'), null, 'nothing is waiting any more');
      assert.match(q(card, '.subs-badge').textContent, /unavailable/, 'the badge does not claim subtitles it does not have');
      // when it is warmed up the second try comes; still failing and still ahead → swapped for another video
      clock.tick(6 * 60e3); // (a failed answer is remembered for 5 minutes)
      card.warm();
      await flush();
      assert.equal(app.feed.replaced[0], card);
      app.feed.replaced.length = 0;
      // on screen: a retry button instead, and a good answer fixes it
      const card2 = videoCard(app, { type: 'video', video: { ...video, subs: null } });
      await flush();
      clock.tick(6 * 60e3);
      await show(card2, app);
      await flush();
      const retry = q(card2, '.vsubs-retry');
      assert.ok(retry, 'a retry button on the card you are on');
      assert.equal(app.feed.replaced.length, 0, 'the card you are on is never swapped');
      broken = false;
      clock.tick(6 * 60e3);
      click(retry);
      await flush();
      assert.equal(q(card2, '.vsubs-retry'), null);
      assert.equal(card2.spec.video.subs.length, 1);
      assert.match(q(card2, '.subs-badge').textContent, /Tap any word/);
      // a request that never answers gives up instead of showing "字幕…" for ever
      globalThis.fetch = (url) => (url === 'data/subs/hhhhhhhhhhh.json' ? new Promise(() => {}) : realFetch(url));
    } finally { globalThis.fetch = realFetch; }
  });
});

test('video card: an Instagram reel takes taps itself and keeps a strip to swipe on', async () => {
  await withCards(async ({ app }) => {
    const card = videoCard(app, { type: 'video', video: { id: 'ig:ABC', platform: 'ig', code: 'ABC123', kind: 'reel', title: 'A reel', ch: 'custom', channel: { name: 'Added by you', kind: 'learner' }, short: true, topics: ['daily'], custom: true } });
    assert.ok(card.el.classList.contains('v-ig'));
    await show(card, app);
    assert.equal(q(card, 'iframe'), null, 'the embed is only created when you tap the poster');
    assert.equal(FakePlayer.all.length, 0);
    click(q(card, '.vposter'));
    const frame = q(card, 'iframe');
    assert.ok(frame);
    assert.equal(frame.attrs.src, 'https://www.instagram.com/reel/ABC123/embed/');
    const link = q(card, '.vig-link');
    assert.equal(link.attrs.href, 'https://www.instagram.com/reel/ABC123/');
    assert.ok(link.closest('.no-tap'), 'taps on the strip are not "pause"');
    card.deactivate();
    assert.equal(q(card, 'iframe'), null, 'swiping away stops the reel');
    assert.equal(q(card, '.vposter').hidden, false);
  });
});

// ═══ quiz: "Hear it in the video" ═══════════════════════════════════════════
// ═══ ⭐ starred words ════════════════════════════════════════════════════════
test('starred card: the word is blanked in its line; an answer fills it back in, grades it and is remembered', async () => {
  await withCards(async ({ app }) => {
    const line = '我[wǒ] 最[zuì] 喜欢[xǐ huan] 火锅[huǒ guō]！';
    Stars.star(app.state, '火锅', { moment: { vid: 'aaaaaaaaaaa', start: 10, end: 12, line, en: 'I love hotpot', title: 'Hotpot night' } });
    Know.setStatus(app.state, '火锅', Know.LEARNING);
    const spec = { key: 'starred:火锅', type: 'starred', word: '火锅', moment: app.state.starred['火锅'].m[0], options: ['饺子', '火锅', '米饭', '好看'] };
    const card = starredCard(app, spec);
    await show(card, app);
    assert.ok(q(card, '.st-blank'), 'a gap where the word was');
    assert.ok(!card.el.querySelectorAll('.q-line .w').some((w) => w._tok.zh === '火锅'), 'the word itself is hidden');
    assert.match(q(card, '.st-src').textContent, /Hotpot night · 0:10/);
    assert.equal(q(card, '.moment-btn'), null, 'the moment stays hidden until you answer (it would give the word away)');
    const before = app.state.words['火锅'].due;
    const opts = card.el.querySelectorAll('.opt');
    click(opts[0]); // 饺子: wrong
    assert.ok(opts[0].classList.contains('wrong'));
    assert.ok(opts[1].classList.contains('right'), 'the right one is shown');
    const back = card.el.querySelectorAll('.q-line .w').find((w) => w._tok.zh === '火锅');
    assert.ok(back && back.classList.contains('starred') && back.classList.contains('focus'), 'the word is back in its line, starred');
    assert.equal(q(card, '.st-blank'), null);
    assert.ok(app.state.words['火锅'].due !== before && app.state.words['火锅'].lapses === 1, 'a miss counts as a lapse for a word you are learning');
    assert.equal(app.state.starred['火锅'].miss, 1);
    assert.ok(app.state.starred['火锅'].seen);
    assert.ok(q(card, '.moment-btn'), 'now: watch where you starred it');
    assert.ok(!q(card, '.feedback').textContent.includes('undefined'));
    click(opts[1]);
    assert.equal(app.state.starred['火锅'].ok, undefined, 'one answer per card');
    card.destroy();
  });
});

test('review card: a starred word says so, shows where it was starred, and the star can be taken off right there', async () => {
  await withCards(async ({ app }) => {
    const line = '我[wǒ] 想[xiǎng] 吃[chī] 饺子[jiǎo zi]';
    Know.setStatus(app.state, '饺子', Know.LEARNING);
    Stars.star(app.state, '饺子', { moment: { item: 'clip-1', line, en: 'I want dumplings', title: 'Dinner' } });
    const card = reviewCard(app, { key: 'rv:饺子', type: 'review', word: '饺子' });
    await show(card, app);
    assert.match(q(card, '.kind').textContent, /⭐ Review · starred/);
    assert.ok(card.el.classList.contains('starred'));
    const starBtn = q(card, '.rv-star');
    assert.equal(starBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(q(card, '.rv-starred'), 'where you starred it (on the back)');
    assert.ok(q(card, '.rv-back').hidden, 'the back stays hidden until you flip');
    assert.match(q(card, '.rv-starred .st-src').textContent, /Dinner/);
    click(starBtn);
    assert.equal(Stars.isStarred(app.state, '饺子'), false);
    assert.equal(starBtn.getAttribute('aria-pressed'), 'false');
    click(starBtn);
    assert.equal(Stars.isStarred(app.state, '饺子'), true);
    // a plain review card has no starred block
    const plain = reviewCard(app, { key: 'rv:米饭', type: 'review', word: '米饭' });
    assert.equal(q(plain, '.rv-starred'), null);
    assert.match(q(plain, '.kind').textContent, /🔁 Review/);
    // a lesson moment (no video): nothing to watch, and nothing odd printed where the player would be
    const spec = { key: 'starred:饺子', type: 'starred', word: '饺子', moment: { item: 'clip-1', line, en: 'I want dumplings', title: 'Dinner' }, options: ['饺子', '火锅', '米饭', '好看'] };
    const sc = starredCard(app, spec);
    await show(sc, app);
    click(sc.el.querySelectorAll('.opt')[0]);
    assert.equal(q(sc, '.moment-btn'), null);
    assert.ok(!q(sc, '.feedback').textContent.includes('undefined'), q(sc, '.feedback').textContent);
    assert.ok(sc.el.querySelectorAll('.opt')[0].classList.contains('right'));
  });
});

test('video card: 🐢 asks YouTube for a speed it really plays: 0.6×, else the nearest slower one', async () => {
  assert.equal(slowRate(undefined), 0.6, 'nothing listed (yet): ask for 0.6');
  assert.equal(slowRate([0.25, 0.5, 0.6, 0.75, 1, 1.25]), 0.6, 'offered: used as is');
  assert.equal(slowRate([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]), 0.5, 'the usual list: 0.5 (0.6 would be rounded up to 0.75)');
  assert.equal(slowRate([0.75, 1, 1.5]), 0.75, 'nothing slower than 0.6 on offer: the slowest below 1×');
  assert.equal(slowRate([1]), 0.6);
  await withCards(async ({ app }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    const rates = [];
    p.getAvailablePlaybackRates = () => [0.25, 0.5, 0.75, 1, 1.5, 2];
    p.setPlaybackRate = (r) => rates.push(r);
    p.ready();
    card.onKey({ key: 's' });
    assert.deepEqual(rates, [0.5]);
    assert.match(fakeDocument.body.querySelector('.toast')?.textContent || '', /Slower \(0\.5×\)/, 'the message says the speed it really plays');
    card.onKey({ key: 's' });
    assert.deepEqual(rates, [0.5, 1]);
  });
});

test('video card: momentFor gives the line a word is in, so a star can keep it', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ title: 'Street food', subs: [cue(0, 5), cue(5, 9, '你[nǐ] 好[hǎo]', 'Hi')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 6;
    clock.tick(200);
    assert.deepEqual(card.momentFor('好'), { vid: 'abcdefghijk', start: 5, end: 9, line: '你[nǐ] 好[hǎo]', en: 'Hi', title: 'Street food' });
    assert.equal(card.momentFor('吃').start, 0, 'a word not on screen: the line it is in');
    assert.equal(card.momentFor('不在'), null);
  });
});

test('quiz card: a clip gets a "Hear it in the video" control that only loads when tapped', async () => {
  await withCards(async ({ app, clock }) => {
    const info = lookupWord('想');
    const ex = { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'I want to eat', zh: '我想吃' } };
    const spec = { key: 'f:1', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: ex, options: [{ label: 'to want', correct: true }, { label: 'to go', correct: false }], clip: { vid: 'abcdefghijk', start: 10, end: 12.5 } };
    const plain = quizCard(app, { ...spec, clip: undefined });
    assert.equal(q(plain, '.moment'), null, 'no clip, no control');
    const card = quizCard(app, spec);
    const btn = q(card, '.moment-btn');
    assert.ok(btn, 'the control is there');
    assert.match(btn.textContent, /Hear it in the video/);
    assert.equal(btn.tagName, 'BUTTON');
    assert.ok(btn.closest('.no-tap'));
    assert.equal(FakePlayer.all.length, 0, 'nothing is loaded before the tap');
    assert.equal(q(card, '.moment-frame').hidden, true);
    click(btn);
    await flush();
    const p = FakePlayer.last;
    assert.ok(p, 'the player appears on tap');
    assert.equal(q(card, '.moment-frame').hidden, false);
    assert.equal(p.opts.videoId, 'abcdefghijk');
    assert.equal(p.vars.start, 9);
    assert.equal(p.vars.end, 13);
    assert.equal(p.vars.mute, 0, 'sound follows the setting');
    p.ready();
    assert.ok(p.calls.includes('play'));
    p.setState(1);
    clock.tick(200);
    assert.match(q(card, '.moment-note').textContent, /Playing/);
    // the clip ends by itself even if YouTube's end time is late
    p.t = 13.2;
    clock.tick(200);
    assert.equal(p.state, 2);
    assert.match(btn.textContent, /again/);
    // again: reloads the same few seconds
    click(btn);
    assert.ok(p.calls.includes('load:9.6-12.8'), p.calls.join());
    // leaving the card pauses it; destroying it removes the player
    p.setState(1);
    card.deactivate();
    assert.equal(p.state, 2);
    card.destroy();
    assert.ok(p.destroyed);
    assert.equal(q(card, '.moment-frame').hidden, true);
    assert.match(btn.textContent, /Hear it in the video/);
  });
});

test('quiz card: the clip is silent when the sound setting is off, and a failed load says so', async () => {
  await withCards(async ({ app }) => {
    app.state.settings.sound = false;
    const info = lookupWord('想');
    const card = quizCard(app, { key: 'f:2', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'x', zh: '我想吃' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 3, end: 5 } });
    click(q(card, '.moment-btn'));
    await flush();
    assert.equal(FakePlayer.last.vars.mute, 1);
    FakePlayer.last.ready();
    assert.ok(FakePlayer.last.muted);
    // the video was removed: the player says so and the control comes back
    FakePlayer.last.events.onError({ data: 100 });
    assert.match(q(card, '.moment-note').textContent, /can.t be played/);
    assert.equal(q(card, '.moment-frame').hidden, true);
    // offline: the API can't load
    globalThis.window.YT = null;
    click(q(card, '.moment-btn'));
    fakeDocument.head.children.at(-1).onerror();
    await flush();
    assert.match(q(card, '.moment-note').textContent, /connection/);
    // and a bad clip is simply left out
    assert.equal(q(quizCard(app, { key: 'f:3', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('想[xiǎng]'), en: 'x', zh: '想' } }, options: [{ label: 'a', correct: true }], clip: { vid: 'nope', start: 1, end: 2 } }), '.moment'), null);
  });
});

test('quiz card: a browser that refuses sound leaves the clip paused, so the next tap plays it with sound', async () => {
  await withCards(async ({ app, clock }) => {
    const info = lookupWord('想');
    const card = quizCard(app, { key: 'f:4', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'x', zh: '我想吃' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 10, end: 12.5 } });
    click(q(card, '.moment-btn'));
    await flush();
    const p = FakePlayer.last;
    p.soundAllowed = false; // like an iPhone: no sound until you tap inside the video
    p.ready();
    assert.equal(p.state, 5, 'the browser did not start it');
    clock.tick(2600);
    assert.equal(p.calls.filter((c) => c === 'play').length, 1, 'it is not started again muted');
    assert.equal(p.muted, false, 'and the sound stays on');
    assert.equal(p.state, 2, 'it waits, paused');
    assert.match(q(card, '.moment-note').textContent, /Tap the video to play it with sound/);
    // the learner taps the video itself (inside the iframe): it plays, with sound
    p.setState(1);
    assert.match(q(card, '.moment-note').textContent, /^Playing/);
    assert.equal(p.muted, false);
    // "Hear it again" that the browser does not start is explained the same way
    p.loadVideoById = function load(o) { this.calls.push(`load:${o.startSeconds}-${o.endSeconds}`); this.state = 5; };
    click(q(card, '.moment-btn'));
    assert.equal(q(card, '.moment-note').textContent, '');
    clock.tick(2600);
    assert.match(q(card, '.moment-note').textContent, /Tap the video to play it with sound/);
    // leaving the card cancels a stall check that has not fired yet
    click(q(card, '.moment-btn'));
    card.deactivate();
    clock.tick(5000);
    assert.equal(q(card, '.moment-note').textContent, '');
  });
});

test('quiz card: with the sound setting off, a stalled clip just says to tap it', async () => {
  await withCards(async ({ app, clock }) => {
    app.state.settings.sound = false;
    const info = lookupWord('想');
    const card = quizCard(app, { key: 'f:5', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('想[xiǎng]'), en: 'x', zh: '想' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 1, end: 3 } });
    click(q(card, '.moment-btn'));
    await flush();
    const p = FakePlayer.last;
    p.playVideo = function stuck() { this.calls.push('play'); this.state = 5; };
    p.ready();
    clock.tick(2600);
    assert.equal(q(card, '.moment-note').textContent, 'Tap the video to play it.');
  });
});

// ═══ review: "Hear it in the video" on the back of the card ═════════════════
test('review card: a word met in a video can replay that moment after you flip, and cleans up with the card', async () => {
  await withCards(async ({ app }) => {
    const clip = { vid: 'abcdefghijk', start: 10, end: 12.5 };
    const plain = reviewCard(app, { key: 'r:0', type: 'review', word: '想' });
    assert.equal(q(plain, '.moment'), null, 'no clip, no control');
    const card = reviewCard(app, { key: 'r:1', type: 'review', word: '想', clip });
    const btn = q(card, '.moment-btn');
    assert.ok(btn, 'the control is on the card');
    assert.ok(btn.closest('.rv-back'), 'on the back, so it does not give the answer away');
    assert.ok(q(card, '.rv-back').hidden, 'hidden until you flip');
    assert.ok(btn.closest('.no-tap'));
    assert.equal(q(card, '.rv-front').querySelector('.moment'), null);
    assert.equal(FakePlayer.all.length, 0, 'nothing loads before a tap');
    click(q(card, '.rv-front'));
    assert.equal(q(card, '.rv-back').hidden, false);
    assert.equal(FakePlayer.all.length, 0, 'flipping does not load the video either');
    click(btn);
    await flush();
    const p = FakePlayer.last;
    assert.ok(p, 'the player appears on tap');
    assert.equal(p.vars.start, 9);
    assert.equal(p.vars.end, 13);
    assert.equal(card.el.classList.contains('graded'), false, 'tapping the clip is not a grade');
    p.ready();
    p.setState(1);
    card.deactivate();
    assert.equal(p.state, 2, 'swiping away pauses it');
    card.destroy();
    assert.ok(p.destroyed, 'the player goes with the card');
    assert.equal(q(card, '.moment-frame').hidden, true);
  });
});

// ═══ failure panel: the same exit as the More menu ══════════════════════════
test('video card: "Watch there" starts at the best bit, like the More menu', async () => {
  await withCards(async ({ app }) => {
    const long = videoCard(app, { type: 'video', video: libVideo({ short: false, dur: 600, subInfo: { l: 'zh', n: 40, win: [100.6, 170] } }) });
    await show(long, app);
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 101 });
    assert.equal(q(long, '.vfail a').attrs.href, 'https://www.youtube.com/watch?v=abcdefghijk&t=100s');
    const short = videoCard(app, { type: 'video', video: libVideo({ id: 'yt:bbbbbbbbbbb', vid: 'bbbbbbbbbbb' }) });
    await show(short, app);
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 5 });
    assert.equal(q(short, '.vfail a').attrs.href, 'https://www.youtube.com/shorts/bbbbbbbbbbb', 'no window: from the start');
  });
});
