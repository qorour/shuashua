// Tests for keeping progress safe (js/store.js, js/backup.js): one tab writes, spare copies, damaged and full storage,
// the packed save, and Import that combines. Storage, tabs and IndexedDB are stand-ins. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, openStore, defaultState, readSave, pack, bump, todayKey } from '../../js/store.js';
import { createBackups, KEEP_DAYS, KEEP_BEFORE } from '../../js/backup.js';
import * as K from '../../js/knowledge.js';
import * as ST from '../../js/stars.js';
import * as R from '../../js/taste.js';

const DAY = 864e5;
const T0 = Date.parse('2026-12-26T12:00:00Z');
const KEY = 'shuashua:v1';
const TAB = 'shuashua:tab';
const clone = (x) => JSON.parse(JSON.stringify(x));
const tick = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
/** localStorage with a size limit (in characters), which can also be switched off. */
function storage({ limit = Infinity, items = {} } = {}) {
  const m = new Map(Object.entries(items));
  const box = {
    m, limit, blocked: false,
    getItem: (k) => { if (box.blocked) throw new Error('SecurityError'); return m.get(k) ?? null; },
    setItem: (k, v) => {
      let size = String(v).length;
      for (const [q, x] of m) if (q !== k) size += x.length;
      if (box.blocked || size > box.limit) throw new Error('QuotaExceededError');
      m.set(k, String(v));
    },
    removeItem: (k) => { m.delete(k); },
  };
  return box;
}
/** IndexedDB for js/backup.js, in memory. */
function memoryDb() {
  const rows = new Map();
  const db = { rows, broken: false, put: async (key, text, info) => { if (db.broken) throw new Error('no room'); rows.set(key, { text, info }); }, list: async () => { if (db.broken) throw new Error('closed'); return [...rows.values()].map((r) => r.info); }, get: async (key) => rows.get(key)?.text, del: async (keys) => { keys.forEach((k) => rows.delete(k)); } };
  return db;
}
const learn = (store, words, now = Date.now()) => { for (const w of words) { K.lookup(store.state, w, now); K.grade(store.state, w, 2, now); } };
const answeredIn = (box) => Object.values(readSave(box.m.get(KEY)).words).filter((r) => r.reps > 0).length;
const quiet = async (fn) => { const { warn } = console; console.warn = () => {}; try { return await fn(); } finally { console.warn = warn; } };

// ═══ one tab writes ═════════════════════════════════════════════════════════
test('two tabs: closing the old one no longer erases what the new one learned', () => {
  const box = storage();
  const a = createStore(box);
  a.save();
  const b = createStore(box);
  learn(b, ['预测', '显然', '热闹', '附近', '完成']);
  assert.equal(b.save(), true);
  let told = null;
  a.onStatus((s) => { told = { ...s }; });
  assert.equal(a.save(), false, 'the old tab is closed: it wants to write its old state');
  assert.equal(answeredIn(box), 5);
  assert.equal(told.lost, true, 'and the app can say why it stopped');
  b.leave();
  assert.equal(a.save(), false, 'also after the new tab has gone');
  assert.equal(answeredIn(box), 5);
  assert.equal(b.save(), true, 'the tab that owns the save may still write its last words while closing');
  const c = createStore(box); // "Use it here": the page loads again
  assert.equal(Object.keys(c.state.words).length, 5);
});

/** Two pages of one browser: a BroadcastChannel and window events between them. */
function browser() {
  const channels = new Set();
  class Channel {
    constructor() { this.fns = new Set(); channels.add(this); }
    addEventListener(_, fn) { this.fns.add(fn); }
    removeEventListener(_, fn) { this.fns.delete(fn); }
    postMessage(data) { for (const c of channels) if (c !== this) setTimeout(() => c.fns.forEach((fn) => fn({ data }))); }
  }
  const page = () => { const on = {}; return { on, reloads: 0, location: { reload() { this.count = (this.count || 0) + 1; } }, addEventListener: (t, fn) => { (on[t] ||= []).push(fn); }, fire(t, e = {}) { (on[t] || []).forEach((fn) => fn(e)); } }; };
  return { Channel, page };
}

test('two tabs: the open one is asked to save before the new one reads, and hears that it was taken over', async () => {
  const box = storage();
  const { Channel, page } = browser();
  const [winA, winB, winC] = [page(), page(), page()];
  const a = await openStore({ storage: box, win: winA, Channel });
  learn(a, ['预测', '显然']); // not saved yet
  const t = Date.now();
  const b = await openStore({ storage: box, win: winB, Channel, waitMs: 2000 });
  assert.ok(Date.now() - t < 1000, 'the answer ends the wait');
  assert.equal(Object.keys(b.state.words).length, 2, 'the newest words are there');
  winA.fire('storage', { key: TAB });
  assert.equal(a.status.lost, true);
  // closed properly: the next start doesn't wait at all
  winB.fire('pagehide');
  const t2 = Date.now();
  const c = await openStore({ storage: box, win: winC, Channel, waitMs: 2000 });
  assert.ok(Date.now() - t2 < 1000);
  // back from the browser's back/forward memory: B has to start over, C (whom nobody replaced) just goes on
  winB.fire('pageshow', { persisted: true });
  assert.equal(winB.location.count, 1);
  winC.fire('pagehide');
  winC.fire('pageshow', { persisted: true });
  assert.equal(winC.location.count, undefined);
  assert.equal(c.save(), true);
  // a tab still running an older version of the app writes over everything, without asking
  learn(c, ['热闹']);
  c.save();
  box.m.set(KEY, JSON.stringify(defaultState()));
  winC.fire('storage', { key: KEY });
  assert.equal(answeredIn(box), 3, 'put right at once');
  // a tab that crashed never answers: the start goes on after a moment
  const lonely = storage({ items: { [TAB]: 'somebody', [KEY]: box.m.get(KEY) } });
  const d = await openStore({ storage: lonely, win: page(), Channel, waitMs: 30 });
  assert.equal(d.save(), true);
});

test('storage that can\'t even be looked at (blocked cookies) starts the app all the same', async () => {
  const box = storage();
  box.blocked = true;
  const s = await openStore({ storage: box, win: null, Channel: null });
  assert.equal(s.problem, null);
  await quiet(() => { s.save(); s.save(); });
  assert.equal(s.status.failing, true);
});

// ═══ damaged, full ══════════════════════════════════════════════════════════
test('a damaged save: kept exactly as it was, nothing written over it until you choose; a copy brings it back', async () => {
  const db = memoryDb();
  const good = createStore(storage(), { backups: createBackups(db) });
  learn(good, ['学习', '朋友']);
  good.save();
  await tick();
  for (const raw of ['{"version":4,"words":{"学":{"s":2', 'null', '{"words":"gone","profile":{}}', '{"words":{},"profile":{},"saved":{}}']) {
    const box = storage({ items: { [KEY]: raw } });
    const s = createStore(box, { backups: createBackups(db) });
    assert.equal(s.problem?.kind, 'damaged', raw);
    assert.equal(s.problem.raw, raw);
    assert.equal(s.save(), false);
    s.saveSoon();
    s.leave();
    await tick(5);
    assert.equal(box.m.get(KEY), raw, 'untouched');
    assert.equal(box.m.get('shuashua:damaged'), raw, 'and put aside');
    const [copy] = await s.copies();
    assert.equal(copy.words, 2);
    assert.equal(await s.restore(copy.key), true);
    assert.equal(s.problem, null);
    assert.deepEqual(Object.keys(s.state.words).sort(), ['学习', '朋友'].sort());
    assert.equal(answeredIn(box), 2, 'saved again');
  }
  const box = storage({ items: { [KEY]: '{' } });
  const s = createStore(box);
  assert.equal(s.startFresh(), true);
  assert.deepEqual(readSave(box.m.get(KEY)).words, {});
  assert.equal(box.m.get('shuashua:damaged'), '{', 'the damaged text is still there');
});

test('a full storage: said after two tries in a row, and again when it works; old leftovers make room first', async () => {
  const box = storage();
  const s = createStore(box);
  s.save();
  const heard = [];
  s.onStatus((x) => heard.push(x.failing));
  await quiet(() => {
    box.limit = 10;
    assert.equal(s.save(), false);
    assert.deepEqual(heard, [], 'once can be bad luck');
    assert.equal(s.save(), false);
  });
  assert.deepEqual(heard, [true]);
  box.limit = Infinity;
  assert.equal(s.save(), true);
  assert.deepEqual(heard, [true, false]);
  // a damaged save put aside long ago takes the room today's progress needs
  const tight = storage({ items: { 'shuashua:damaged': 'x'.repeat(5000) } });
  const t = createStore(tight);
  tight.limit = pack(t.state).length + 1000;
  assert.equal(t.save(), true);
  assert.ok(!tight.m.has('shuashua:damaged'));
});

test('reset never wipes anything it could not copy first, and undo brings it back', async () => {
  const box = storage();
  const s = createStore(box);
  learn(s, Array.from({ length: 200 }, (_, i) => String.fromCodePoint(0x4e00 + i)));
  s.save();
  box.limit = box.m.get(KEY).length * 1.5; // room for the save, not for a second one
  assert.equal(s.reset(), false);
  assert.equal(Object.keys(s.state.words).length, 200, 'nothing was reset');
  box.limit = Infinity;
  const dev = s.state.dev;
  assert.equal(s.reset(), true);
  assert.deepEqual([Object.keys(s.state.words).length, s.state.dev], [0, dev]);
  // the page reloads; the copy moves to the roomy place, and undo still finds it
  const db = memoryDb();
  const again = createStore(box, { backups: createBackups(db) });
  assert.equal(await again.undoReset(), true);
  assert.equal(Object.keys(again.state.words).length, 200);
  assert.ok(!box.m.has('shuashua:backup'), 'it no longer takes up half of the small storage');
  assert.equal(await createStore(storage(), { backups: createBackups(memoryDb()) }).undoReset(), false, 'nothing to go back to');
});

// ═══ spare copies ═══════════════════════════════════════════════════════════
test('spare copies: one a day for a week, brought up to date once an hour, plus the last three from before something big', async () => {
  let t = T0;
  const now = () => t;
  const db = memoryDb();
  const backups = createBackups(db, { now });
  const s = createStore(storage(), { backups, now });
  for (let d = 0; d < 10; d++) { t = T0 + d * DAY; learn(s, [String.fromCodePoint(0x4e00 + d)], t); s.save(); await tick(); }
  let list = await backups.list();
  assert.equal(list.length, KEEP_DAYS);
  assert.deepEqual(list.map((c) => c.words), [10, 9, 8, 7, 6, 5, 4], 'newest first, each with what it holds');
  learn(s, ['新'], t);
  t += 10 * 60e3;
  s.save();
  await tick();
  assert.equal((await backups.list())[0].words, 10, 'not at every save');
  t += 60 * 60e3;
  s.save();
  await tick();
  assert.equal((await backups.list())[0].words, 11);
  for (let i = 0; i < 5; i++) { t += 1000; assert.equal(await s.keepCopy('an import'), true); }
  list = await backups.list();
  assert.equal(list.filter((c) => c.why).length, KEEP_BEFORE);
  assert.equal(list.filter((c) => !c.why).length, KEEP_DAYS, 'and they don\'t push the daily ones out');
  // no IndexedDB (a private window): everything else goes on, and it is known
  db.broken = true;
  t += 2 * 36e5;
  assert.equal(s.save(), true);
  await tick();
  assert.equal(s.status.copies, false);
  assert.equal(await s.keepCopy('a reset'), true, 'the spot copy still works');
  assert.deepEqual((await s.copies()).map((c) => c.why), ['a reset']);
});

// ═══ the packed save ════════════════════════════════════════════════════════
test('words only glimpsed are stored in short, and nobody reading state.words can tell', () => {
  const box = storage();
  const s = createStore(box);
  const many = Array.from({ length: 3000 }, (_, i) => String.fromCodePoint(0x4e00 + i) + String.fromCodePoint(0x5e00 + (i % 700)));
  const at = Math.floor(T0 / 60e3) * 60e3; // whole minutes: what the short form keeps
  K.expose(s.state, many, new Set(), at - 3 * DAY);
  K.expose(s.state, many.slice(0, 900), new Set(), at);
  learn(s, many.slice(0, 40), at);
  K.setStatus(s.state, many[50], K.KNOWN, at);
  K.setStatus(s.state, many[51], K.IGNORED, at);
  s.state.words[many[52]].future = 1; // a field a later version adds
  s.state.words['a,b'] = { ...s.state.words[many[60]] }; // would break the short form
  const before = clone(s.state);
  s.save();
  const text = box.m.get(KEY);
  assert.ok(text.length < 0.3 * JSON.stringify(before).length, `${text.length} of ${JSON.stringify(before).length}`);
  const stored = JSON.parse(text);
  assert.ok(stored.words[many[52]] && stored.words[many[0]] && !stored.words[many[200]]);
  const after = createStore(box).state;
  assert.deepEqual(after.words, before.words);
  assert.ok(!('glimpsed' in after));
  assert.ok(!('glimpsed' in JSON.parse(s.exportJSON()).state), 'exports stay readable by any version');
  // an older version of the app opened the packed save and saw some of those words again: its counts are added
  stored.words[many[200]] = { s: 0, iv: 0, due: 0, ease: 2.5, reps: 0, lapses: 0, seen: 1, pass: 1, looks: 0, last: at + DAY, first: at + DAY };
  const merged = readSave(JSON.stringify(stored)).words[many[200]];
  assert.deepEqual([merged.seen, merged.first], [3, before.words[many[200]].first]);
});

test('old saves keep working: this device gets a name, and minutes from before are kept apart; old streak notes go', () => {
  const day = todayKey(T0 - DAY);
  const old = { version: 4, words: {}, profile: { level: 3 }, daily: { [day]: { ms: 5 * 60e3 } }, flags: { swiped: true, [`streak:${todayKey(Date.now() - 30 * DAY)}`]: true, [`streak:${todayKey()}`]: true } };
  const s = createStore(storage({ items: { [KEY]: JSON.stringify(old) } }));
  assert.match(s.state.dev, /^\w{8,}$/);
  assert.equal(s.state.days.old[day].ms, 5 * 60e3);
  assert.deepEqual(Object.keys(s.state.flags).sort(), [`streak:${todayKey()}`, 'swiped']);
  assert.equal(createStore(storage()).state.days.old, undefined, 'a new start has no such days');
});

// ═══ import ═════════════════════════════════════════════════════════════════
test('import combines instead of replacing, after showing what it will do', async () => {
  const pcBox = storage();
  const pc = createStore(pcBox, { backups: createBackups(memoryDb()) });
  pc.state.onboarded = true;
  learn(pc, ['学习', '朋友', '工作'], T0);
  const phone = createStore(storage());
  phone.state.onboarded = true;
  learn(phone, ['工作', '火锅'], T0 + DAY);
  ST.star(phone.state, '火锅', {}, T0);
  phone.state.custom.push({ id: 'c:1', kind: 'yt', vid: 'AAAAAAAAAAA', added: '2026-12-26' });
  bump(phone.state, 'ms', 60e3, T0);
  const file = phone.exportJSON();
  const p = pc.previewImport(file);
  assert.deepEqual([p.mine.words, p.theirs.words, p.both.words, p.both.stars, p.both.links], [3, 2, 4, 1, 1]);
  assert.equal(Object.keys(pc.state.words).length, 3, 'only looking changes nothing');
  assert.equal(await pc.applyImport(p, 'combine'), true);
  assert.deepEqual(Object.keys(pc.state.words).sort(), ['学习', '朋友', '工作', '火锅'].sort());
  assert.equal(answeredIn(pcBox), 4, 'and it is saved');
  assert.equal(await pc.undoReset(), true);
  assert.equal(Object.keys(pc.state.words).length, 3, 'an import can be taken back');
  // the second, confirmed choice
  assert.equal(await pc.applyImport(pc.previewImport(file), 'replace'), true);
  assert.deepEqual(Object.keys(pc.state.words).sort(), ['工作', '火锅'].sort());
  assert.equal(pc.state.daily[todayKey(T0)].ms, 60e3);
  assert.deepEqual(pc.state.gone, {}, 'what the file lacks was not "removed" by you: a later combine may bring it back');
  // replacing needs a copy of what was here; combining loses nothing, so it doesn't
  const full = storage();
  const f = createStore(full);
  learn(f, ['学习'], T0);
  f.save();
  full.limit = full.m.get(KEY).length + 3000;
  full.m.set('x', 'y'.repeat(2900));
  assert.equal(await f.applyImport(f.previewImport(file), 'replace'), false);
  assert.ok(f.state.words.学习);
});

test('import: a file that is cut off, damaged or not ours changes nothing and says so', () => {
  const s = createStore(storage());
  learn(s, ['学习']);
  const good = createStore(storage()).exportJSON();
  for (const [text, said] of [[good.slice(0, 200), /cut off/], ['{"hello":1}', /not a ShuaShua export/], ['[]', /not a ShuaShua export/], ['null', /not a ShuaShua export/], [JSON.stringify({ app: 'shuashua', state: { ...defaultState(), history: 'x' } }), /damaged.*untouched/]]) {
    assert.throws(() => s.previewImport(text), said);
    assert.throws(() => s.importJSON(text));
    assert.deepEqual(Object.keys(s.state.words), ['学习']);
  }
});

test('what you remove is written down at the next save, so combining doesn\'t bring it back; Undo takes it off the list', () => {
  let t = T0;
  const s = createStore(storage(), { now: () => t });
  const st = s.state;
  ST.star(st, '火锅', {}, t);
  st.saved = ['yt:a', 'yt:b'];
  st.custom = [{ id: 'c:1' }];
  st.history = { 'yt:a': { n: 1, last: t } };
  s.save();
  t += 1000;
  const entry = ST.unstar(st, '火锅');
  st.saved = ['yt:b'];
  st.custom = [];
  s.save();
  assert.deepEqual(st.gone, { star: { 火锅: t }, save: { 'yt:a': t }, custom: { 'c:1': t } });
  ST.restore(st, '火锅', entry);
  s.save();
  assert.deepEqual(st.gone.star, {});
  st.history = {}; // "Reset the algorithm"
  t += 1000;
  s.save();
  assert.equal(st.gone.reset.feed, t);
});

// ═══ two devices: the latest choice wins ═════════════════════════════════════
/** A second device's store, and `sync(from, to)`: export on one, Import (combine) on the other. */
function twoDevices() {
  let t = T0;
  const clock = { now: () => t, tick: () => { t += 1000; return t; } };
  const [pc, phone] = [createStore(storage(), { now: clock.now }), createStore(storage(), { now: clock.now })];
  for (const s of [pc, phone]) { s.state.onboarded = true; s.save(); }
  const save = (s) => { clock.tick(); s.save(); };
  const sync = async (from, to) => { clock.tick(); await to.applyImport(to.previewImport(from.exportJSON()), 'combine'); };
  return { pc, phone, save, sync };
}

test('a video saved again after the other device unsaved it stays saved', async () => {
  const { pc, phone, save, sync } = twoDevices();
  const [a, b] = ['yt:AAAAAAAAAAA', 'yt:BBBBBBBBBBB'];
  phone.state.saved.unshift(a); save(phone);
  await sync(phone, pc);
  pc.state.saved = []; save(pc); //                 unsaved on the PC…
  await sync(pc, phone);
  assert.deepEqual(phone.state.saved, []);
  phone.state.saved.unshift(a); save(phone); //     …and saved again on the phone, weeks later
  await sync(phone, pc);
  assert.deepEqual(pc.state.saved, [a]);
  await sync(pc, phone);
  assert.deepEqual(phone.state.saved, [a]);
  // saved afresh on a device that never heard of the removal
  pc.state.saved.unshift(b); save(pc);
  pc.state.saved = pc.state.saved.filter((id) => id !== b); save(pc);
  phone.state.saved.unshift(b); save(phone);
  await sync(phone, pc);
  assert.deepEqual(pc.state.saved.sort(), [a, b]);
  // and a removal made after that still counts
  pc.state.saved = [a]; save(pc);
  await sync(pc, phone);
  assert.deepEqual(phone.state.saved, [a]);
});

test('muting and unmuting a channel: the latest wins, also against an older copy', async () => {
  const { pc, phone, save, sync } = twoDevices();
  const video = (id, ch) => ({ type: 'video', video: { id, ch, topics: ['food'], channel: { kind: 'learner' } } });
  const mute = (s) => { R.learn(s.state, video('yt:x', 'loud'), { muted: true, dwell: 500 }); save(s); };
  R.learn(pc.state, video('yt:y', 'loud'), { dwell: 500, expected: 30000 }); //  skipped before muting it
  mute(pc);
  await sync(pc, phone);
  assert.deepEqual(R.mutedChannels(phone.state), ['loud']);
  const older = phone.exportJSON();
  R.unmuteChannel(pc.state, 'loud'); save(pc);
  await pc.applyImport(pc.previewImport(older), 'combine'); // the phone's copy from before
  assert.deepEqual(R.mutedChannels(pc.state), []);
  assert.equal(pc.state.profile.channelStats.loud, undefined, 'the clean slate of unmuting stays clean');
  assert.equal(pc.state.profile.taste['c:loud'], undefined);
  await sync(pc, phone);
  assert.deepEqual(R.mutedChannels(phone.state), []);
  mute(phone); // and muted again after all that
  await sync(phone, pc);
  assert.deepEqual(R.mutedChannels(pc.state), ['loud']);
  // "Reset the algorithm" forgets a mute made before it, also one only the other device knows; a later one counts
  R.learn(phone.state, video('yt:q', 'quiet'), { muted: true, dwell: 500 }); save(phone);
  const muted = phone.exportJSON();
  pc.state.history = { 'yt:x': { n: 1, last: T0 } }; save(pc);
  pc.state.history = {}; R.resetTaste(pc.state); save(pc);
  await pc.applyImport(pc.previewImport(muted), 'combine');
  assert.deepEqual(R.mutedChannels(pc.state), []);
  R.learn(phone.state, video('yt:w', 'other'), { muted: true, dwell: 500 }); save(phone);
  await sync(phone, pc);
  assert.deepEqual(R.mutedChannels(pc.state), ['other']);
});

test('"Less Food" is not undone by combining with a copy from just before', async () => {
  const { pc, phone, save, sync } = twoDevices();
  const video = (id) => ({ type: 'video', video: { id, ch: 'c', topics: ['food'], channel: { kind: 'learner' } } });
  for (let i = 0; i < 6; i++) R.learn(pc.state, video(`yt:${i}`), { dwell: 30000, expected: 30000, completed: true, liked: true });
  save(pc);
  await sync(pc, phone);
  const before = phone.exportJSON();
  R.learn(pc.state, video('yt:z'), { lessTopic: 'food', dwell: 2000 });
  save(pc);
  const less = pc.state.profile.taste['t:food'].w;
  await pc.applyImport(pc.previewImport(before), 'combine');
  assert.equal(pc.state.profile.taste['t:food'].w, less);
  await sync(pc, phone);
  assert.equal(phone.state.profile.taste['t:food'].w, less);
});
