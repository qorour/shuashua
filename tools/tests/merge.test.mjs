// Tests for combining the progress of two devices (js/merge.js): nothing learned is lost, it doesn't matter who
// combines with whom, and doing it again changes nothing. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, bump, migrate } from '../../js/store.js';
import { mergeStates, mergeWord, answeredAt, deviceDays, summary } from '../../js/merge.js';
import * as K from '../../js/knowledge.js';
import * as ST from '../../js/stars.js';
import { noteWord } from '../../js/lex.js';
import { recordSkill } from '../../js/skills.js';
import { tasteOf } from '../../js/taste.js';

const DAY = 864e5, HOUR = 36e5, MIN = 6e4;
const T0 = Date.parse('2026-12-01T18:00:00Z');
const clone = (x) => JSON.parse(JSON.stringify(x));
const device = (dev, extra = {}) => ({ ...defaultState(T0), onboarded: true, dev, ...extra });
const rec = (extra = {}) => ({ s: K.LEARNING, iv: 0, due: 0, ease: 2.5, reps: 0, lapses: 0, seen: 1, pass: 0, looks: 1, last: T0, first: T0, ...extra });
/** A word record that went through these: [['lookup' | 'expose' | 'known' | 'ignore' | grade 0-3, when]]. */
const word = (steps, from = null) => {
  const st = { words: from ? { 词: clone(from) } : {}, starred: {}, profile: { level: 2.5 } };
  for (const [what, t] of steps) {
    if (what === 'lookup') K.lookup(st, '词', t);
    else if (what === 'expose') K.expose(st, ['词'], new Set(), t);
    else if (what === 'known') K.setStatus(st, '词', K.KNOWN, t);
    else if (what === 'ignore') K.setStatus(st, '词', K.IGNORED, t);
    else K.grade(st, '词', what, t);
  }
  return st.words.词;
};
/** Both ways round, and once more: always the same. → the combined record */
function both(a, b) {
  const [ca, cb] = [clone(a), clone(b)];
  const ab = mergeWord(a, b);
  assert.deepEqual([a, b], [ca, cb], 'the inputs are left alone');
  assert.deepEqual(clone(mergeWord(b, a)), clone(ab), 'it does not matter which side you start from');
  assert.deepEqual(clone(mergeWord(ab, a)), clone(ab), 'combining again changes nothing');
  assert.deepEqual(clone(mergeWord(ab, b)), clone(ab));
  return ab;
}

// ═══ one word ═══════════════════════════════════════════════════════════════
test('a word: the later real answer decides, not who merely saw it last', () => {
  const start = word([['lookup', T0], [2, T0 + HOUR], [2, T0 + 2 * DAY], [2, T0 + 6 * DAY]]);
  assert.ok(start.iv > 3);
  const missed = word([[0, T0 + 9 * DAY]], start); // PC: got it wrong on day 9
  const seen = word([['expose', T0 + 12 * DAY]], start); // phone: only seen, on day 12
  const m = both(missed, seen);
  assert.deepEqual([m.iv, m.s, m.lapses], [0, K.LEARNING, 1], 'the miss stands');
  assert.equal(m.last, T0 + 12 * DAY);
  assert.equal(m.seen, seen.seen);
});

test('a word: right on both, the longer gap is kept and counts from the later answer; a miss is never papered over', () => {
  const far = rec({ s: K.KNOWN, iv: 40, due: T0 + 40 * DAY, reps: 8, at: T0, la: T0 });
  const near = rec({ iv: 3, due: T0 + 8 * DAY, reps: 2, at: T0 + 5 * DAY, la: T0 + 5 * DAY });
  const m = both(far, near);
  assert.deepEqual([m.iv, m.s, m.due, m.reps], [40, K.KNOWN, T0 + 45 * DAY, 8]);
  const missed = rec({ iv: 0, due: T0 + 5 * DAY + 10 * MIN, reps: 3, lapses: 1, at: T0 + 5 * DAY, la: T0 + 5 * DAY });
  assert.deepEqual([both(far, missed).iv, both(far, missed).s], [0, K.LEARNING]);
});

test('a word: looking it up elsewhere counts like looking it up here, and never beats a later answer', () => {
  const known = word([['lookup', T0], [3, T0 + HOUR], [3, T0 + 5 * DAY], [3, T0 + 25 * DAY]]);
  assert.equal(known.s, K.KNOWN);
  const forgot = word([['lookup', T0 + 40 * DAY]], known); // tapped on the phone: back to learning, with its old gap remembered
  const m = both(known, forgot);
  assert.deepEqual([m.s, m.iv, m.was], [forgot.s, forgot.iv, forgot.was]);
  // answered on the PC meanwhile (before that tap): the tap still counts, on top of the newer answer
  const answered = word([[2, T0 + 30 * DAY]], known);
  const m2 = both(answered, forgot);
  assert.equal(m2.s, K.LEARNING);
  assert.equal(m2.at, T0 + 30 * DAY);
  assert.equal(m2.was, answered.iv);
  // …and an answer after the tap settles it
  const after = word([[2, T0 + 41 * DAY]], known);
  assert.equal(both(after, forgot).s, K.KNOWN);
  // a look-up alone (never answered) only makes an answered word come sooner
  const tapped = word([['lookup', T0 + 6 * DAY]]);
  const learning = word([['lookup', T0], [2, T0 + HOUR], [2, T0 + DAY + 2 * HOUR]]);
  const m3 = both(learning, tapped);
  assert.equal(m3.reps, 2);
  assert.ok(m3.due <= T0 + 6 * DAY + DAY && m3.due < learning.due + DAY);
});

test('a word: ignored stays ignored unless it was answered later; parked and other schedule notes go with the deciding side', () => {
  const base = word([['lookup', T0], [2, T0 + HOUR]]);
  const ignored = word([['ignore', T0 + 2 * DAY]], base);
  assert.equal(both(base, ignored).s, K.IGNORED);
  assert.equal(both(word([[2, T0 + 3 * DAY]], base), ignored).s, K.LEARNING);
  const parked = rec({ reps: 9, lapses: 7, parked: true, at: T0 + DAY, la: T0 + DAY, due: T0 + DAY });
  const later = rec({ reps: 3, iv: 1, at: T0 + 2 * DAY, la: T0 + 2 * DAY, due: T0 + 3 * DAY });
  assert.ok(!('parked' in both(parked, later)), 'answered since on the other device');
  assert.equal(both(parked, rec({ seen: 30, reps: 0 })).parked, true, 'still resting when the other side only saw it');
  const again = word([['lookup', T0 + 4 * DAY]], parked);
  assert.ok(!('parked' in both(parked, again)), 'tapped again: back in the queue');
  assert.equal(both(parked, again).lapses, again.lapses);
  // a field only a later version knows survives, from either side
  assert.equal(both({ ...base, future: { x: 1 } }, ignored).future.x, 1);
});

test('a word: records from before version 13 work too (when it was answered follows from the plan)', () => {
  const old = rec({ iv: 10, due: T0 + 14 * DAY, reps: 4, last: T0 + 9 * DAY }); // answered on day 4, seen on day 9
  assert.equal(answeredAt(old), T0 + 4 * DAY);
  const missed = rec({ iv: 0, due: T0 + 6 * DAY + 10 * MIN, reps: 3, lapses: 1, last: T0 + 6 * DAY });
  assert.equal(both(old, missed).iv, 0, '"last" would have picked the older answer');
  assert.equal(answeredAt(rec({ s: K.UNSEEN, looks: 0 })), 0);
  // only looked up on the other side, after the answer: due sooner, nothing else changes
  const looked = rec({ due: T0 + 8 * DAY + 10 * MIN, last: T0 + 8 * DAY });
  assert.deepEqual([both(old, looked).due, both(old, looked).iv], [T0 + 8 * DAY + 10 * MIN, 10]);
});

// ═══ everything else ════════════════════════════════════════════════════════
test('minutes add up per device, and combining twice (or with your own older export) never counts them twice', () => {
  const base = device('pc', { daily: { '2026-12-01': { ms: 10 * MIN, cards: 5 } }, days: { old: { '2026-12-01': { ms: 10 * MIN, cards: 5 } } } });
  const pc = clone(base);
  const phone = { ...clone(base), dev: 'phone' };
  const noon = new Date(2026, 11, 20, 12).getTime();
  bump(pc, 'ms', 15 * MIN, noon);
  bump(phone, 'ms', 19 * MIN, noon);
  bump(phone, 'cards', 7, noon);
  const m = mergeStates(pc, phone, noon);
  assert.deepEqual([m.daily['2026-12-20'].ms, m.daily['2026-12-20'].cards], [34 * MIN, 7]);
  assert.equal(m.daily['2026-12-01'].ms, 10 * MIN, 'the days from before stay as they were');
  assert.deepEqual(mergeStates(m, phone, noon).daily, m.daily);
  assert.deepEqual(mergeStates(m, pc, noon).daily, m.daily);
  bump(m, 'ms', 5 * MIN, noon); // go on using the PC, and the phone combines with that
  const back = mergeStates(phone, m, noon);
  assert.equal(back.daily['2026-12-20'].ms, 39 * MIN);
  assert.equal(back.dev, 'phone');
  assert.equal(deviceDays(back).pc['2026-12-20'].ms, 20 * MIN);
  // an export from an older version doesn't say whose minutes they are: the higher number, never the sum
  const old = clone(base);
  delete old.dev; delete old.days;
  assert.equal(mergeStates(pc, old, noon).daily['2026-12-01'].ms, 10 * MIN);
});

test('stars, saved videos and links: both sides\' together, and what you removed stays removed', () => {
  const now = T0 + 30 * DAY;
  const pc = device('pc');
  const phone = device('phone');
  const m1 = { vid: 'AAAAAAAAAAA', start: 1, end: 2, line: '火锅[huǒ guō]', t: T0 };
  ST.star(pc, '火锅', { gloss: 'hotpot', moment: m1 }, T0);
  ST.star(phone, '火锅', { py: 'huǒ guō', moment: { ...m1, vid: 'BBBBBBBBBBB' } }, T0 + DAY);
  ST.star(phone, '附近', {}, T0);
  ST.star(pc, '旧', {}, T0);
  pc.gone = { star: { 附近: T0 + 2 * DAY }, save: { 'yt:x': T0 + DAY }, custom: { 'c:2': T0 + DAY } };
  pc.saved = ['yt:a'];
  phone.saved = ['yt:x', 'yt:b'];
  pc.custom = [{ id: 'c:1', kind: 'yt', added: '2026-12-01' }];
  phone.custom = [{ id: 'c:2', kind: 'yt', added: '2026-12-02' }, { id: 'c:3', kind: 'yt', added: '2026-12-03' }];
  const m = mergeStates(pc, phone, now);
  assert.deepEqual(Object.keys(m.starred).sort(), ['旧', '火锅'].sort(), '附近 was unstarred on the PC after it was starred on the phone');
  assert.deepEqual([m.starred.火锅.g, m.starred.火锅.py, m.starred.火锅.m.length], ['hotpot', 'huǒ guō', 2], 'both moments');
  assert.deepEqual(m.saved.sort(), ['yt:a', 'yt:b']);
  assert.deepEqual(m.custom.map((c) => c.id), ['c:3', 'c:1'], 'newest first, like the Add page');
  // starred again after that: back
  ST.star(phone, '附近', {}, T0 + 3 * DAY);
  assert.ok(mergeStates(pc, phone, now).starred.附近);
  // deletions are not remembered for ever
  assert.deepEqual(mergeStates(pc, phone, T0 + 400 * DAY).gone.star, {});
});

test('what you watched and liked: counts don\'t double, and your latest opinion wins', () => {
  const pc = device('pc', { history: { a: { n: 3, shown: 3, last: T0, dwell: 900, liked: true, e: 0.6 }, only: { n: 1, last: T0, dwell: 5 } } });
  const phone = device('phone', { history: { a: { n: 2, shown: 4, last: T0 + DAY, dwell: 500, liked: false, done: true, e: -0.4 } } });
  const m = mergeStates(pc, phone);
  assert.deepEqual(m.history.a, { n: 3, shown: 4, last: T0 + DAY, dwell: 900, liked: false, done: true, e: -0.4 });
  assert.ok(m.history.only);
  // "Reset the algorithm" on the phone: what was seen and learned before that is forgotten on both, what came after stays
  phone.gone = { reset: { feed: T0 + HOUR } };
  phone.profile.taste = { 't:food': { w: 0.1, n: 1 } };
  pc.profile.taste = { 't:food': { w: 0.9, n: 40 }, 't:music': { w: 0.5, n: 9 } };
  const r = mergeStates(pc, phone);
  assert.deepEqual(Object.keys(r.history), ['a']);
  assert.deepEqual(r.profile.taste, phone.profile.taste);
  assert.deepEqual(mergeStates(phone, pc).profile.taste, phone.profile.taste);
});

test('your taste: the number with more reactions behind it; a save from before the taste score gets the same start as in the app', () => {
  const pc = device('pc');
  const phone = device('phone');
  pc.profile.taste = { 't:food': { w: 0.3, n: 12 }, 'c:x': { w: 0.1, n: 1 } };
  phone.profile.taste = { 't:food': { w: -0.2, n: 5 }, 'c:x': { w: -0.5, n: 4 }, b: { w: 0.05, n: 2 } };
  assert.deepEqual(mergeStates(pc, phone).profile.taste, { 't:food': { w: 0.3, n: 12 }, 'c:x': { w: -0.5, n: 4 }, b: { w: 0.05, n: 2 } });
  const old = device('old');
  Object.assign(old.profile, { affinity: { food: 0.6, music: -0.3 }, channelStats: { x: { n: 10, s: 4 } }, channelAffinity: { muted: -1 } });
  delete old.profile.taste;
  const seeded = tasteOf(clone(old));
  const m = mergeStates(device('new', { profile: { ...defaultState().profile, taste: {} } }), old);
  assert.deepEqual(m.profile.taste, seeded, 'the same as js/taste.js would make of it');
  assert.equal(m.profile.channelAffinity.muted, -1, '"Fewer from this channel" survives');
  assert.ok(!('taste' in mergeStates(clone(old), clone(old)).profile), 'neither has one yet: js/taste.js makes it later');
});

test('the word notebook keeps the newer entry and never loses a meaning', () => {
  const pc = device('pc');
  const phone = device('phone');
  noteWord(pc, '惊讶', { py: 'jīng yà', g: 'amazed', moment: { item: 'x', line: '惊讶[jīng yà]', t: T0 } }, T0);
  noteWord(phone, '惊讶', {}, T0 + DAY); // tapped later, offline: no meaning arrived
  noteWord(phone, '显然', { g: 'clearly' }, T0);
  const m = mergeStates(pc, phone);
  assert.deepEqual([m.lex.惊讶.g, m.lex.惊讶.py, m.lex.惊讶.t, Boolean(m.lex.惊讶.m)], ['amazed', 'jīng yà', T0 + DAY, true]);
  assert.equal(m.lex.显然.g, 'clearly');
});

test('settings, pace and a waiting question stay this device\'s; a device that was never set up takes over the other\'s; unknown fields survive', () => {
  const pc = device('pc', { pace: { since: 3 }, pendingFollowUp: null, futureMap: { a: 1 } });
  const phone = device('phone', { pace: { since: 7 }, pendingFollowUp: { word: '火锅' }, futureThing: [1, 2], futureMap: { b: 2 } });
  pc.settings.theme = 'dark';
  phone.settings.theme = 'light';
  pc.profile.interests = { food: 1 };
  phone.profile.interests = { gaming: 1 };
  pc.broken = { v1: { t: T0, code: 'load' } };
  phone.broken = { v2: { t: T0, code: 'load' }, v3: { t: T0, code: 101 } };
  const m = mergeStates(pc, phone);
  assert.deepEqual([m.settings.theme, m.pace.since, m.pendingFollowUp, m.dev], ['dark', 3, null, 'pc']);
  assert.deepEqual(m.profile.interests, { food: 1 });
  assert.deepEqual([m.futureThing, m.futureMap], [[1, 2], { a: 1, b: 2 }]);
  assert.deepEqual(Object.keys(m.broken).sort(), ['v1', 'v3'], 'a video that would not load on the phone may well load here');
  const fresh = { ...defaultState(T0), dev: 'new' };
  const f = mergeStates(fresh, phone);
  assert.deepEqual([f.onboarded, f.settings.theme, f.profile.interests.gaming, f.dev], [true, 'light', 1, 'new']);
});

// ═══ two devices, a month of use ════════════════════════════════════════════
test('a month apart: combined holds everything both learned, whichever way round and however often', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const vocab = Array.from({ length: 160 }, (_, i) => String.fromCodePoint(0x4e00 + i * 7));
  const pick = () => vocab[Math.floor(rnd() ** 1.6 * vocab.length)];
  function live(st, fromDay, days, busy) {
    for (let d = fromDay; d < fromDay + days; d++) {
      let now = T0 + d * DAY + rnd() * 3 * HOUR;
      for (let i = 0; i < busy; i++, now += 40e3) {
        const w = pick();
        const x = rnd();
        if (x < 0.5) K.expose(st, [w, pick(), pick()], new Set(), now);
        else if (x < 0.65) { K.lookup(st, w, now); noteWord(st, w, { g: `meaning of ${w}` }, now); }
        else if (x < 0.92) { const due = K.reviewQueue(st, now)[0] || w; const ok = rnd() < 0.8; K.grade(st, due, ok ? 2 : 0, now); recordSkill(st, 'vocab', ok, 1, now); bump(st, ok ? 'correct' : 'wrong', 1, now); }
        else if (x < 0.95) ST.star(st, w, { gloss: 'g', moment: { item: `i${i}`, line: `${w}[x]`, t: now } }, now);
        else if (x < 0.96) K.setStatus(st, w, rnd() < 0.5 ? K.KNOWN : K.IGNORED, now);
        else { const id = `yt:${Math.floor(rnd() * 60)}`; st.history[id] = { n: (st.history[id]?.n || 0) + 1, last: now, dwell: 1000, e: rnd() }; }
        bump(st, 'ms', 40e3, now);
      }
    }
    return st;
  }
  const base = live(device('pc'), 0, 12, 40);
  const pc = live(clone(base), 12, 15, 40);
  const phone = live({ ...clone(base), dev: 'phone', days: { pc: clone(base.daily) } }, 12, 15, 60);
  const now = T0 + 28 * DAY;
  const m = mergeStates(pc, phone, now);
  const same = (x) => { const { settings, pace, dev, days, flags, pendingFollowUp, profile, ...rest } = clone(x); const sorted = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted(o[k])])) : o); return sorted({ ...rest, level: profile.level, taste: profile.taste }); };
  assert.deepEqual(same(mergeStates(phone, pc, now)), same(m), 'A + B = B + A');
  assert.deepEqual(same(mergeStates(m, phone, now)), same(m), 'again: nothing changes');
  assert.deepEqual(same(mergeStates(m, pc, now)), same(m));

  const learned = (st) => Object.values(st.words).filter((r) => r.reps > 0).length;
  assert.ok(learned(m) >= Math.max(learned(pc), learned(phone)));
  let shorter = 0;
  for (const st of [pc, phone]) {
    const other = st === pc ? phone : pc;
    for (const [w, r] of Object.entries(st.words)) {
      const x = m.words[w];
      for (const k of ['reps', 'seen', 'looks', 'last']) assert.ok(x[k] >= r[k], `${w}.${k} went down`);
      const o = other.words[w];
      const newer = o && Math.max(answeredAt(o), o.tap || 0) >= answeredAt(r); // a later miss or look-up over there may shorten it
      if (r.reps > 0 && x.iv < r.iv && !newer) shorter++;
      if (r.s === K.LEARNING) assert.notEqual(x.s, K.UNSEEN);
    }
    for (const w of Object.keys(st.starred)) assert.ok(m.starred[w], `${w} lost its star`);
    for (const [w, e] of Object.entries(st.lex)) assert.equal(m.lex[w].g, e.g);
  }
  assert.equal(shorter, 0, 'no gap got shorter without a later miss or look-up');
  for (const day of Object.keys(m.daily)) {
    const shared = base.daily[day]?.ms || 0;
    assert.equal(m.daily[day].ms, (pc.daily[day]?.ms || 0) + (phone.daily[day]?.ms || 0) - shared, `minutes on ${day}`);
  }
  assert.doesNotThrow(() => migrate(clone(m)));
  const s = summary(m);
  assert.ok(s.words >= s.known && s.stars === Object.keys(m.starred).length && s.minutes > 0);
});

// ═══ the setup check's marks, and what you choose by hand ═══════════════════
const known3 = ['经济', '关系', '环境', '发展'];
/** A second device set up with the check: one word of the level tapped as unknown, the level clearly known. */
function setUp(dev, when, unknown = []) {
  const st = device(dev);
  const shown = ['政府', '社会', '文化', '历史', '教育', '世界', '国家', '问题'];
  K.applyPlacement(st, { 1: { shown, unknown: new Set(unknown) } }, { 1: [...known3, ...shown], 2: [], 3: [] }, when);
  return st;
}
const schedule = (r) => [r.s, r.iv, r.due, r.reps, r.lapses];

test('the setup check\'s marks never beat what really happened on the other device', () => {
  const pc = device('pc');
  K.lookup(pc, '经济', T0);
  for (const [q, d] of [[2, 1], [0, 3], [2, 4]]) K.grade(pc, '经济', q, T0 + d * DAY); // being learned, with a miss
  K.lookup(pc, '关系', T0 + 2 * DAY); //             only looked up
  K.expose(pc, ['环境'], new Set(), T0 + 2 * DAY); // only seen: the check knows more
  const phone = setUp('phone', T0 + 10 * DAY);
  assert.equal(phone.words.经济.s, K.KNOWN);
  for (const m of [mergeStates(phone, pc, T0 + 11 * DAY), mergeStates(pc, phone, T0 + 11 * DAY), mergeStates(phone, mergeStates(phone, pc, T0 + 11 * DAY), T0 + 11 * DAY)]) {
    assert.deepEqual(schedule(m.words.经济), schedule(pc.words.经济), 'the reviews go on where they were');
    assert.deepEqual(schedule(m.words.关系), schedule(pc.words.关系), 'a word you asked about is one to learn');
    assert.equal(m.words.环境.s, K.KNOWN);
    assert.deepEqual(schedule(m.words.发展), schedule(phone.words.发展), 'a mark keeps its month, however often the two are combined');
  }
  // a look-up after a choice moves when the word is due: that date is not an answer of yours
  const unmarked = clone(pc);
  K.setStatus(unmarked, '环境', K.UNSEEN, T0 + 3 * DAY);
  K.lookup(unmarked, '环境', T0 + 5 * DAY);
  assert.equal(answeredAt(unmarked.words.环境), T0 + 3 * DAY);
  // a phone that was set up before the marks said where they came from: known, never asked, never chosen
  const old = clone(phone);
  for (const r of Object.values(old.words)) { delete r.bulk; delete r.chose; }
  assert.deepEqual(schedule(mergeStates(old, pc, T0 + 11 * DAY).words.经济), schedule(pc.words.经济));
  assert.deepEqual(schedule(mergeStates(pc, old, T0 + 11 * DAY).words.经济), schedule(pc.words.经济));
  // setup done again over words that have answers: the other device's later answer still counts
  const again = clone(pc);
  K.setStatus(again, '经济', K.KNOWN, T0 + 9 * DAY, { bulk: true });
  const later = clone(pc);
  K.grade(later, '经济', 0, T0 + 8 * DAY);
  assert.deepEqual(schedule(mergeStates(again, later, T0 + 11 * DAY).words.经济), schedule(later.words.经济));
  assert.deepEqual(schedule(mergeStates(later, again, T0 + 11 * DAY).words.经济), schedule(later.words.经济));
});

test('a word you tapped as unknown in the check is a choice of yours', () => {
  const pc = device('pc');
  K.lookup(pc, '经济', T0);
  for (const d of [1, 3, 9, 30]) K.grade(pc, '经济', 3, T0 + d * DAY);
  assert.equal(pc.words.经济.s, K.KNOWN);
  const phone = setUp('phone', T0 + 40 * DAY, ['经济']);
  for (const m of [mergeStates(phone, pc, T0 + 41 * DAY), mergeStates(pc, phone, T0 + 41 * DAY)]) assert.deepEqual([m.words.经济.s, m.words.经济.iv], [K.LEARNING, 0]);
});

test('what you choose by hand stands after combining, both ways, over anything older', () => {
  const pick = (from, s, when) => { const st = clone(from); K.setStatus(st, '环境', s, when); return st; };
  const sync = (a, b) => mergeStates(a, b, T0 + 40 * DAY);
  const marked = setUp('pc', T0);
  const byHand = pick(device('pc'), K.KNOWN, T0);
  const oldHand = clone(byHand); // chosen before this was written down
  delete oldHand.words.环境.chose;
  const ignored = pick(marked, K.IGNORED, T0 + DAY);
  for (const [name, base] of [['the setup check', marked], ['"I know it"', byHand], ['an older app', oldHand], ['ignored', ignored]]) {
    for (const s of [K.LEARNING, K.UNSEEN]) {
      const phone = { ...pick(base, s, T0 + 30 * DAY), dev: 'phone' };
      const pc = sync(base, phone);
      assert.equal(pc.words.环境.s, s, `after ${name}: the other device takes it`);
      assert.equal(sync(phone, pc).words.环境.s, s, `after ${name}: and combining back keeps it`);
    }
  }
  // answered right after choosing to learn it: the old long gap from before that choice stays gone
  const phone = { ...pick(byHand, K.LEARNING, T0 + 30 * DAY), dev: 'phone' };
  K.grade(phone, '环境', 2, T0 + 32 * DAY);
  for (const m of [sync(byHand, phone), sync(phone, byHand)]) assert.deepEqual(schedule(m.words.环境), schedule(phone.words.环境));
  // and a choice made after an answer over there counts
  const answered = pick(device('pc'), K.LEARNING, T0);
  K.grade(answered, '环境', 0, T0 + DAY);
  const knows = { ...pick(answered, K.KNOWN, T0 + 2 * DAY), dev: 'phone' };
  assert.equal(sync(answered, knows).words.环境.s, K.KNOWN);
  const skip = { ...pick(answered, K.IGNORED, T0 + 2 * DAY), dev: 'phone' };
  assert.equal(sync(answered, skip).words.环境.s, K.IGNORED);
  assert.equal(sync(skip, answered).words.环境.s, K.IGNORED);
  // left out by the app because no dictionary has it: that is no choice of yours, and never undoes one
  const dropped = device('phone');
  K.setStatus(dropped, '环境', K.IGNORED, T0 + 35 * DAY, { bulk: true });
  const wanted = pick(device('pc'), K.LEARNING, T0 + 30 * DAY);
  for (const m of [sync(dropped, wanted), sync(wanted, dropped)]) assert.equal(m.words.环境.s, K.LEARNING);
  const glimpsed = device('pc');
  K.expose(glimpsed, ['环境'], new Set(), T0 + 36 * DAY);
  for (const m of [sync(dropped, glimpsed), sync(glimpsed, dropped)]) assert.equal(m.words.环境.s, K.IGNORED, 'but it stays out while you only see it');
});
