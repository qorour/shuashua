// Tests for what the app tells you about its own health: "Is everything working?" (js/health.js, one case per problem,
// silence when all is well), the screens for damaged or doubly open progress (js/views/safety.js), Import and Pinyin in
// Settings, and when a new version may take over (js/update.js). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { File as NodeFile } from 'node:buffer';
import { FEl, fakeDocument, media, click, fire } from './fake-browser.mjs';

globalThis.File ??= NodeFile; // (a global from Node 20 on)
const { problems, watchHealth } = await import('../../js/health.js');
const { createStore } = await import('../../js/store.js');
const { createBackups } = await import('../../js/backup.js');
const { rescue, watchStore, exportProgress } = await import('../../js/views/safety.js');
const { renderSettings } = await import('../../js/views/settings.js');
const { keepUpToDate } = await import('../../js/update.js');
const K = await import('../../js/knowledge.js');

const DAY = 864e5;
const NOW = Date.parse('2026-12-26T12:00:00Z');
const maker = (extra = {}) => ({ enabled: true, paused: false, offline: false, sent: null, log: '.cache/subs.log', ...extra });
const ok = { failing: false, lost: false, copies: true };
const one = (facts) => { const list = problems({ store: ok, now: NOW, ...facts }); assert.equal(list.length, 1, JSON.stringify(list)); return list[0]; };

test('all is well: nothing to say, on the PC and on the phone, also before anything is known', () => {
  assert.deepEqual(problems({ store: ok, pc: true, server: maker({ sent: { ok: true, live: 'live', detail: 'sent 2 subtitle files' } }), now: NOW }), []);
  assert.deepEqual(problems({ store: ok, pc: true, server: maker({ sent: { ok: true, live: 'building' } }), now: NOW }), [], 'a build under way is normal');
  assert.deepEqual(problems({ store: ok, pc: false, site: NOW - 2 * DAY, now: NOW }), []);
  assert.deepEqual(problems({ store: { ...ok, copies: null }, pc: true, looked: false, server: null, now: NOW }), [], 'the server was not asked yet');
  assert.deepEqual(problems({ store: ok, pc: false, site: null, now: NOW }), [], 'the phone is offline: nobody knows how old the site is');
});

test('progress: saving fails (with an Export button), or there are no spare copies', () => {
  const p = one({ store: { ...ok, failing: true } });
  assert.deepEqual([p.id, p.level, p.action.do], ['saving', 'warn', 'export']);
  assert.equal(one({ store: { ...ok, copies: false } }).level, 'info');
});

test('on the PC: server not there, subtitles off, paused or offline, a send that failed, a site that did not update', () => {
  const gone = one({ pc: true, server: null });
  assert.equal(gone.level, 'warn');
  assert.match(gone.text, /npm run dev/);
  const off = one({ pc: true, server: maker({ enabled: false, reason: 'yt-dlp not found; run: npm run setup' }) });
  assert.match(off.text, /npm run setup/);
  assert.equal(one({ pc: true, server: maker({ offline: true }) }).level, 'info', 'sorts itself out: no dot');
  assert.match(one({ pc: true, server: maker({ paused: true, pausedMins: 10, pausedBy: 'youtube' }) }).text, /YouTube asked for a break.*10 min/);
  assert.match(one({ pc: true, server: maker({ paused: true, pausedMins: 20, pausedBy: 'failures' }) }).text, /subs\.log/);
  const refused = one({ pc: true, server: maker({ sent: { ok: false, kind: 'auth', detail: 'GitHub needs a saved sign-in' } }) });
  assert.deepEqual([refused.level, refused.action.do], ['warn', 'send']);
  assert.match(refused.text, /saved sign-in/);
  assert.equal(one({ pc: true, server: maker({ sent: { ok: false, kind: 'network', detail: 'x' } }) }).level, 'info', 'it tries again by itself');
  const failed = one({ pc: true, server: maker({ sent: { ok: true, live: 'failed', why: 'the step "Check content and logic" failed', url: 'https://github.com/x' } }) });
  assert.deepEqual([failed.level, failed.action.url], ['warn', 'https://github.com/x']);
  assert.match(failed.text, /Check content and logic/);
});

test('on the phone: a site that has not been renewed for days', () => {
  const p = one({ pc: false, site: NOW - 5 * DAY });
  assert.equal(p.level, 'warn');
  assert.match(p.text, /hasn't updated since/);
  assert.match(p.text, /PC/);
  assert.deepEqual(problems({ store: ok, pc: true, server: maker(), site: NOW - 50 * DAY, now: NOW }), [], 'not the PC\'s own copy');
});

test('several at once: what needs you comes first', () => {
  const list = problems({ store: { ...ok, copies: false, failing: true }, pc: true, server: maker({ offline: true, sent: { ok: false, kind: 'site-stuck', detail: 'x' } }), now: NOW });
  assert.deepEqual(list.map((p) => p.level), ['warn', 'warn', 'info', 'info']);
  assert.equal(list[0].id, 'saving');
});

// ═══ on screen ══════════════════════════════════════════════════════════════
const tick = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const box = (items = {}) => { const m = new Map(Object.entries(items)); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { if (m.full) throw new Error('QuotaExceededError'); m.set(k, String(v)); }, removeItem: (k) => m.delete(k) }; };
const memoryDb = () => { const rows = new Map(); return { put: async (k, text, info) => { rows.set(k, { text, info }); }, list: async () => [...rows.values()].map((r) => r.info), get: async (k) => rows.get(k)?.text, del: async (ks) => ks.forEach((k) => rows.delete(k)) }; };
const learn = (st, words) => { for (const w of words) { K.lookup(st, w); K.grade(st, w, 2); } };
const button = (root, text) => root.querySelectorAll('button').find((b) => b.textContent.includes(text));
const clean = () => { fakeDocument.body.replaceChildren(); media.clear(); };
/** Run with the browser's questions answered, fetch off, and downloads and reloads written down. */
async function inApp(fn, { yes = true } = {}) {
  const old = { fetch: globalThis.fetch, confirm: globalThis.confirm, reload: location.reload, create: URL.createObjectURL, revoke: URL.revokeObjectURL, every: globalThis.setInterval, later: globalThis.setTimeout };
  const seen = { asked: [], reloads: 0, downloads: [] };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  globalThis.confirm = (q) => { seen.asked.push(q); return yes; };
  location.reload = () => { seen.reloads++; };
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  globalThis.setInterval = () => 0; // (the pages refresh themselves every few seconds)
  globalThis.setTimeout = (f, ms) => { const t = old.later(f, ms); if (ms > 500) t.unref(); return t; }; // (messages that hide themselves later must not keep the test waiting)
  FEl.prototype.click = function press() { if (this.attrs.download) seen.downloads.push(this.attrs.download); };
  try { return await fn(seen); } finally { Object.assign(globalThis, { fetch: old.fetch, confirm: old.confirm, setInterval: old.every, setTimeout: old.later }); location.reload = old.reload; URL.createObjectURL = old.create; URL.revokeObjectURL = old.revoke; delete FEl.prototype.click; clean(); }
}
const appFor = (store) => ({ get state() { return store.state; }, store, applyDisplay() {}, baseVideos: [], videos: [], tts: { ready: Promise.resolve([]), allFiles: () => [], cancel() {} }, videoSupply: () => ({ ready: 0, made: 0, library: 0 }), feed: { paused: 0, pause() { this.paused++; }, refreshUpcoming() {} }, bus: new EventTarget() });

test('a tab that was taken over says so and stops, and starts over when you want it back', () => inApp(async (seen) => {
  const storage = box();
  const app = appFor(createStore(storage));
  watchStore(app);
  assert.equal(fakeDocument.querySelector('.cover'), null);
  createStore(storage); // a second tab opens
  app.store.save();
  const cover = fakeDocument.querySelector('.cover');
  assert.match(cover.textContent, /open in another tab/);
  assert.equal(app.feed.paused, 1);
  fire(fakeDocument.body, 'visibilitychange');
  assert.equal(app.feed.paused, 2, 'looking at this tab again does not start it again');
  let reached = false;
  const spy = () => { reached = true; };
  fakeDocument.addEventListener('keydown', spy);
  fire(fakeDocument.body, 'keydown', { key: ' ', stopImmediatePropagation() { this.stopped = true; } });
  fakeDocument.removeEventListener('keydown', spy);
  assert.equal(reached, false, 'keys do nothing behind it');
  click(button(cover, 'Use it here'));
  assert.equal(seen.reloads, 1);
}));

test('when saving stops working a note stays until it works again, with a way to export', () => inApp(async (seen) => {
  const storage = box();
  const app = appFor(createStore(storage));
  watchStore(app);
  const { warn } = console;
  console.warn = () => {};
  storage.m.full = true;
  app.store.save();
  app.store.save();
  console.warn = warn;
  const note = fakeDocument.querySelector('.save-note');
  assert.match(note.textContent, /can't be saved/);
  click(button(note, 'Export'));
  await tick();
  assert.match(seen.downloads[0], /^shuashua-progress-\d{4}-\d\d-\d\d\.json$/);
  storage.m.full = false;
  app.store.save();
  assert.equal(fakeDocument.querySelector('.save-note'), null);
}));

test('a save that can\'t be read: the rescue screen offers the newest copy, and nothing goes on before you choose', () => inApp(async (seen) => {
  const db = memoryDb();
  const good = createStore(box(), { backups: createBackups(db) });
  learn(good.state, ['学习', '朋友']);
  good.save();
  await tick();
  const store = createStore(box({ 'shuashua:v1': '{"words":{"学' }), { backups: createBackups(db) });
  let done = false;
  const waiting = rescue(store).then(() => { done = true; });
  await tick(5);
  const cover = fakeDocument.querySelector('.cover');
  assert.match(cover.textContent, /can't be read/);
  click(button(cover, 'Download the damaged file'));
  assert.match(seen.downloads[0], /^shuashua-progress-damaged-/, 'a name that never goes to GitHub (.gitignore)');
  assert.equal(done, false);
  click(button(cover, 'Restore my copy'));
  await waiting;
  assert.equal(Object.keys(store.state.words).length, 2);
  assert.equal(fakeDocument.querySelector('.cover'), null);
}));

test('export: the share sheet on a phone (as .txt when it won\'t take .json), a download on a computer or when sharing fails', () => inApp(async (seen) => {
  const store = createStore(box());
  const shared = [];
  const nav = { canShare: ({ files }) => files[0].name.endsWith('.txt'), share: async ({ files }) => { shared.push(files[0].name); } };
  const had = Object.fromEntries(Object.keys(nav).map((k) => [k, Object.getOwnPropertyDescriptor(navigator, k)]));
  for (const k of Object.keys(nav)) Object.defineProperty(navigator, k, { value: nav[k], configurable: true, writable: true });
  try {
    await exportProgress(store);
    assert.deepEqual([shared.length, seen.downloads.length], [0, 1], 'a computer: a file');
    media.add('(pointer: coarse)');
    await exportProgress(store);
    assert.match(shared[0], /\.txt$/);
    navigator.share = async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); };
    await exportProgress(store);
    assert.equal(seen.downloads.length, 1, 'you closed the sheet: nothing else happens');
    navigator.share = async () => { throw new Error('not allowed'); };
    await exportProgress(store);
    assert.equal(seen.downloads.length, 2);
  } finally { for (const k of Object.keys(nav)) if (had[k]) Object.defineProperty(navigator, k, had[k]); else delete navigator[k]; }
}));

test('Settings → Import shows what combining gives before anything changes; replacing is a second, confirmed choice', () => inApp(async (seen) => {
  const phone = createStore(box());
  learn(phone.state, ['工作', '火锅']);
  const file = phone.exportJSON();
  for (const [choice, left] of [['Combine', 3], ['Replace everything here', 2]]) {
    const store = createStore(box(), { backups: createBackups(memoryDb()) });
    learn(store.state, ['学习', '工作']);
    const root = new FEl('div');
    fakeDocument.body.replaceChildren(root);
    renderSettings(appFor(store), root);
    const input = root.querySelectorAll('input').find((x) => x.getAttribute('type') === 'file');
    const pick = async (text) => { input.files = [{ text: async () => text }]; fire(input, 'change'); await tick(60); return root.querySelector('.import-box'); };
    assert.match((await pick('{"words"')).textContent, /cut off/, 'a broken file is said, not applied');
    const preview = await pick(file);
    assert.match(preview.textContent, /Here2 words.*The file.*2 words.*Together3 words/);
    assert.equal(Object.keys(store.state.words).length, 2, 'nothing has changed yet');
    const asked = seen.asked.length;
    click(button(preview, choice));
    await tick(10);
    assert.equal(seen.asked.length - asked, choice === 'Combine' ? 0 : 1);
    assert.equal(Object.keys(store.state.words).length, left);
    assert.equal(await store.undoReset(), true, 'and it can be undone');
  }
}));

test('Settings → Pinyin and English: one choice sets lessons and videos, the separate ones stay possible', () => inApp(async () => {
  const store = createStore(box());
  const s = store.state.settings;
  const root = new FEl('div');
  renderSettings(appFor(store), root);
  const group = (name) => root.querySelectorAll('[role="radiogroup"]').find((x) => x.getAttribute('aria-label') === name);
  const on = (name) => group(name).querySelectorAll('button').find((b) => b.getAttribute('aria-checked') === 'true')?.textContent;
  click(button(group('Pinyin'), 'Smart'));
  assert.deepEqual([s.pinyin, s.vidPinyin, on('Pinyin on videos')], ['smart', 'smart', 'Smart']);
  click(button(group('English'), 'After line'));
  assert.deepEqual([s.english, s.vidEnglish], ['delay', 'show'], 'videos have no "after the line"');
  click(button(group('Pinyin on videos'), 'Off'));
  assert.deepEqual([s.pinyin, s.vidPinyin, on('Pinyin')], ['smart', 'off', undefined], 'they differ now, and the page says so');
}));

test('the dot: on while something needs you, with one short message a day per problem', () => inApp(async () => {
  const app = appFor(createStore(box())); // (this "PC" has no server running: fetch answers 404)
  const shown = [];
  const row = new FEl('div'); // Settings, open at its panel: that says it already
  row.className = 'health-row';
  fakeDocument.body.append(row);
  watchHealth(app, (x) => shown.push(x));
  await tick(5);
  assert.equal(shown.at(-1), true);
  assert.equal(fakeDocument.querySelector('.toast'), null, 'not twice on one screen');
  row.remove();
  watchHealth(app, (x) => shown.push(x));
  await tick(5);
  assert.match(fakeDocument.querySelector('.toast').textContent, /npm run dev/);
  fakeDocument.querySelector('.toast').remove();
  watchHealth(app, (x) => shown.push(x));
  await tick(5);
  assert.equal(fakeDocument.querySelector('.toast'), null, 'not twice on one day');
  assert.equal(shown.at(-1), true, 'the dot stays');
}));

test('a new version takes over by itself only on the start screen; later there is a note, and it never reloads twice in a row', () => inApp(async () => {
  /** navigator.serviceWorker with a new version arriving when we say so. */
  function worker({ controller = {} } = {}) {
    const on = {};
    const reg = { waiting: null, installing: null, on: {}, addEventListener(t, fn) { this.on[t] = fn; }, update: async () => {} };
    const sw = { controller, addEventListener: (t, fn) => { on[t] = fn; }, register: async () => reg };
    const arrive = () => {
      const w = { state: 'installing', told: [], addEventListener(_, fn) { this.changed = fn; }, postMessage(m) { this.told.push(m.type); reg.waiting = null; on.controllerchange(); } };
      reg.installing = w;
      reg.on.updatefound();
      Object.assign(w, { state: 'installed' });
      reg.waiting = w;
      w.changed();
      return w;
    };
    return { sw, arrive };
  }
  const start = async (atStart, session = box(), opts) => { clean(); const page = { n: 0, reload() { this.n++; } }; const x = worker(opts); await keepUpToDate({ sw: x.sw, atStart, session, page, doc: fakeDocument }); return { ...x, page, session }; };
  const a = await start(() => true);
  assert.deepEqual(a.arrive().told, ['take-over']);
  assert.equal(a.page.n, 1);
  const again = await start(() => true, a.session);
  again.arrive();
  assert.equal(again.page.n, 0, 'reloaded a moment ago: now it only offers');
  assert.ok(fakeDocument.querySelector('.update-note'));
  const b = await start(() => false); // you have pressed Start
  const w = b.arrive();
  assert.deepEqual([w.told, b.page.n], [[], 0], 'the video goes on');
  click(fakeDocument.querySelector('.update-note'));
  assert.deepEqual([w.told, b.page.n], [['take-over'], 1]);
  const first = await start(() => true, box(), { controller: null });
  first.arrive();
  assert.equal(first.page.n, 0, 'the very first visit already has the newest version');
}));

// (last: it starts the whole app, which then stays)
test('"Fresh feed" changes nothing, so it keeps no copy that would push out the real ones "Undo" goes back to', () => inApp(async () => {
  const storage = box({ 'shuashua:v1': JSON.stringify({ onboarded: true, words: {} }), 'shuashua:backup': JSON.stringify({ onboarded: true, words: { 学习: { s: 2 } } }) });
  const real = globalThis.localStorage;
  globalThis.localStorage = storage;
  globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const place = new FEl('div');
  place.id = 'app';
  fakeDocument.body.append(place);
  try {
    await import('../../js/main.js');
    const app = globalThis.window.shuashua;
    const before = storage.m.get('shuashua:backup'); // the copy from before a reset (no roomier place here to move it to)
    app.resetFeed('fresh');
    assert.equal(storage.m.get('shuashua:backup'), before);
    await app.store.undoReset();
    assert.ok(app.state.words.学习, '"Undo reset or import" still goes back to before the reset');
  } finally { globalThis.localStorage = real; }
}));
