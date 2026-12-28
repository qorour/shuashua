// Tests for the feed's logic: the subtitle gate, a feed with few subtitled videos, failed videos,
// "reviews in the wild", video moments, and what happens when a setting changes.
// Run: npm test  (or: node --test tools/tests/feed.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, createStore, isBroken, pruneBroken, brokenAt, BROKEN_RETRY_MS } from '../../js/store.js';
import * as K from '../../js/knowledge.js';
import * as R from '../../js/recommender.js';
import * as S from '../../js/subs.js';
import { parseLine } from '../../js/text.js';
import { customWishes } from '../../js/importer.js';
import { Feed } from '../../js/feed.js';
import { simulate, withSubtitles } from './simulate.mjs';

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const DAY = 864e5;
const HOUR = 36e5;
const INTERACTIVE = new Set(['quiz', 'review', 'speak', 'checkin', 'tone', 'listen', 'speed', 'measure']);
const video = (id, extra = {}) => ({ id: `yt:${id}`, vid: id, ch: `ch-${id}`, title: `Clip ${id}`, channel: { name: id, kind: 'native' }, short: true, topics: ['food'], level: 2.5, subInfo: { l: 'zh', n: 40, lv: [20, 10, 5, 5], w: '' }, ...extra });
/** A learning word that is due for review right now. */
const dueWord = (st, zh, now, extra = {}) => { st.words[zh] = { s: K.LEARNING, iv: 1, due: now - HOUR, ease: 2.5, reps: 2, lapses: 0, seen: 3, pass: 1, looks: 1, last: now - 2 * DAY, first: now - 3 * DAY, ...extra }; return st.words[zh]; };

// ── the subtitle gate ───────────────────────────────────────────────────────

test('hasSubs: a subtitle file only counts with real speech in it (at least 15 words)', () => {
  assert.equal(S.hasSubs({ subInfo: { n: 15 } }), true);
  assert.equal(S.hasSubs({ subInfo: { n: 14 } }), false);
  assert.equal(S.hasSubs({ subInfo: { n: 5, l: 'zh' } }), false); // 2 cues, 4.5 s of a minute-long Short
  assert.equal(S.hasSubs({ subInfo: {} }), false);
  assert.equal(S.hasSubs({}), false);
  assert.equal(S.hasSubs(null), false);
});

test('subs.js: only indexed videos are fetched, POSTs carry X-ShuaShua, the wish list holds 120 + your own links', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (url === 'api/status') return ok({ app: 'shuashua', subs: { enabled: true, count: 2 } });
    if (url === 'data/subs/index.json') return ok({ v: 2, videos: { good: { l: 'en', n: 30, win: [10, 80] }, thin: { l: 'zh', n: 5 } }, none: { gone: 1 } });
    if (url === 'data/subs/good.json') return ok({ win: [10, 80], cues: [[10, 12, '你好[nǐ hǎo]', 'Hello']] });
    if (url === 'api/subs/want') return ok({ queued: 3 });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  try {
    await S.loadSubsIndex();
    assert.equal(S.subsServer().enabled, true);
    assert.deepEqual(S.subsInfo('good').win, [10, 80]); // a clip window is passed on as it is
    assert.equal(S.subsNone('gone'), true);
    assert.equal(S.subsCount(), 1); // 'thin' has too little speech to count
    assert.deepEqual(await S.refreshSubsIndex(), []); // nothing new
    const cues = await S.loadSubs('good');
    assert.equal(cues[0].start, 10);
    assert.equal(cues[0].tokens[0].zh, '你好');
    assert.deepEqual(cues.win, [10, 80]); // the stretch that was subtitled comes with the cues
    await S.loadSubs('good'); // remembered: no second download…
    assert.equal(calls.filter((c) => c.url === 'data/subs/good.json').length, 1);
    await S.loadSubs('good', { fresh: true }); // …unless a fresh copy is asked for
    assert.equal(calls.filter((c) => c.url === 'data/subs/good.json').length, 2);
    assert.equal(await S.loadSubs('not-in-the-index'), null);
    assert.ok(!calls.some((c) => c.url.includes('api/subs/not-in-the-index')), 'no request to a per-video server endpoint');
    const ids = Array.from({ length: 200 }, (_, i) => `id${i}`);
    const reply = await S.wantSubs(ids, 2.5, [{ id: 'abcdefghijk', title: 'Mine', short: true }]);
    assert.equal(reply.queued, 3);
    const post = calls.find((c) => c.url === 'api/subs/want');
    assert.equal(post.opts.method, 'POST');
    assert.equal(post.opts.headers['X-ShuaShua'], '1');
    const body = JSON.parse(post.opts.body);
    assert.equal(body.ids.length, 120);
    assert.equal(body.ids[0], 'id0');
    assert.deepEqual(body.custom, [{ id: 'abcdefghijk', title: 'Mine', short: true }]);
    assert.equal(body.level, 2.5);
    await S.publishSubs();
    assert.equal(calls.find((c) => c.url === 'api/publish').opts.headers['X-ShuaShua'], '1');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('subs.js: a nearly empty subtitle file that is made again with real speech counts as new', async () => {
  const realFetch = globalThis.fetch;
  let index = { thin2: { l: 'zh', n: 4 } };
  globalThis.fetch = async (url) => (url === 'data/subs/index.json' ? { ok: true, status: 200, json: async () => ({ v: 2, videos: index }) } : { ok: false, status: 404, json: async () => ({}) });
  try {
    assert.deepEqual(await S.refreshSubsIndex(), ['thin2']); // new to the index (but too thin to show)
    assert.equal(S.hasSubs({ subInfo: S.subsInfo('thin2') }), false);
    assert.deepEqual(await S.refreshSubsIndex(), []);
    index = { thin2: { l: 'zh', n: 22 } };
    assert.deepEqual(await S.refreshSubsIndex(), ['thin2']); // now it has speech: it can join the feed
    index = { thin2: { l: 'zh', n: 25, win: [5, 70] } };
    assert.deepEqual(await S.refreshSubsIndex(), []); // already usable: just updated
    assert.deepEqual(S.subsInfo('thin2').win, [5, 70]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('custom YouTube links: the PC is asked for the ones with no subtitles yet', () => {
  const custom = [
    { kind: 'yt', vid: 'aaaaaaaaaaa', title: 'Plain link', short: true },
    { kind: 'yt', vid: 'aaaaaaaaaaa', title: 'Same video added twice' },
    { kind: 'yt', vid: 'bbbbbbbbbbb', title: 'Has my own .srt', subs: [{ start: 0, end: 1, tokens: [] }] },
    { kind: 'yt', vid: 'ccccccccccc', title: 'Already made' },
    { kind: 'ig', code: 'xyz', title: 'A reel' },
    { kind: 'text', title: 'Some text' },
  ];
  assert.deepEqual(customWishes(custom, (vid) => vid === 'ccccccccccc'), [{ id: 'aaaaaaaaaaa', title: 'Plain link', short: true }]);
});

test('subs.js: a video found to have no speech is a change (subsVersion), even though no new video joined', async () => {
  const realFetch = globalThis.fetch;
  let index = { v: 2, videos: { keep1: { l: 'zh', n: 30 } }, none: {} };
  globalThis.fetch = async (url) => (url === 'data/subs/index.json' ? { ok: true, status: 200, json: async () => index } : { ok: false, status: 404, json: async () => ({}) });
  try {
    await S.refreshSubsIndex();
    const v0 = S.subsVersion();
    assert.deepEqual(await S.refreshSubsIndex(), []);
    assert.equal(S.subsVersion(), v0, 'the same index again: nothing changed');
    index = { v: 2, videos: { keep1: { l: 'zh', n: 30 } }, none: { mute1: 1 } }; // the PC found no speech in a video you added
    assert.deepEqual(await S.refreshSubsIndex(), [], 'no new subtitled video…');
    assert.ok(S.subsVersion() > v0, '…but the index did change');
    assert.equal(S.subsNone('mute1'), true);
    const v1 = S.subsVersion();
    index = { v: 2, videos: { keep1: { l: 'zh', n: 30 }, made1: { l: 'zh', n: 40 } }, none: { mute1: 1 } };
    assert.deepEqual(await S.refreshSubsIndex(), ['made1']);
    assert.ok(S.subsVersion() > v1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('wishable: the "more videos on the way" card only counts videos the PC will be asked for', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  const now = Date.now();
  const plain = video('plain', { subInfo: undefined });
  const en = video('en', { subInfo: undefined, channel: { name: 'E', kind: 'english' } });
  assert.equal(R.wishable(st, plain, now), true);
  assert.equal(R.wishable(st, en, now), true);
  // English clips switched off: the PC will not make subtitles for them, so they are not "on the way".
  st.settings.englishClips = false;
  assert.equal(R.wishable(st, en, now), false);
  assert.deepEqual(R.wishList(st, [en], 5), []);
  st.settings.englishClips = true;
  // Muted channel, failed video, too long, no speech, already has subtitles, one of your own links, already shown.
  st.profile.channelAffinity['ch-plain'] = -1;
  assert.equal(R.wishable(st, plain, now), false);
  st.profile.channelAffinity['ch-plain'] = 0;
  st.broken.plain = { t: now, code: 100 };
  assert.equal(R.wishable(st, plain, now), false);
  delete st.broken.plain;
  assert.equal(R.wishable(st, video('long', { subInfo: undefined, dur: 4000 }), now), false);
  assert.equal(R.wishable(st, video('mute', { subInfo: undefined, subNone: true }), now), false);
  assert.equal(R.wishable(st, video('done'), now), false);
  assert.equal(R.wishable(st, video('mine', { subInfo: undefined, custom: true }), now), false);
  st.history['yt:plain'] = { n: 1, last: now, dwell: 0 };
  assert.equal(R.wishable(st, plain, now), false);
  delete st.history['yt:plain'];
  // The supply card and the wish list always agree.
  const lib = [plain, en, video('long', { subInfo: undefined, dur: 4000 }), video('done')];
  for (const englishClips of [true, false]) {
    st.settings.englishClips = englishClips;
    assert.equal(lib.some((v) => R.wishable(st, v, now)), R.wishList(st, lib, 5, now).length > 0);
  }
  R.setRandom(Math.random);
});

// ── a feed with few subtitled videos (findings 24, 25) ──────────────────────

test('videoAllowed: failed, switched-off, muted and "not interested" videos are not allowed', () => {
  const st = defaultState();
  const now = Date.now();
  const en = video('en', { channel: { name: 'E', kind: 'english' } });
  assert.equal(R.videoAllowed(st, en, now), true);
  st.settings.englishClips = false;
  assert.equal(R.videoAllowed(st, en, now), false);
  st.settings.englishClips = true;
  const edu = video('edu', { channel: { name: 'E', kind: 'edutainment' } });
  st.settings.edutainment = false;
  assert.equal(R.videoAllowed(st, edu, now), false);
  st.settings.edutainment = true;
  st.profile.channelAffinity['ch-en'] = -1; // "Fewer videos from this channel"
  assert.equal(R.videoAllowed(st, en, now), false);
  st.profile.channelAffinity['ch-en'] = 0;
  st.history['yt:en'] = { n: 1, last: now, dwell: 0, notInterested: true };
  assert.equal(R.videoAllowed(st, en, now), false);
  delete st.history['yt:en'];
  st.broken.en = { t: now, code: 101 };
  assert.equal(R.videoAllowed(st, en, now), false);
  // Not in Mandarin and no speech to subtitle: never; spoken in Mandarin: fine.
  assert.equal(R.videoAllowed(defaultState(), video('mute', { channel: { name: 'E', kind: 'english' }, subInfo: undefined, subNone: true }), now), false);
  assert.equal(R.videoAllowed(defaultState(), video('zh', { subInfo: undefined, subNone: true }), now), true);
});

test('feed: when no video can be shown, the supply card comes early and drills never come back to back', () => {
  R.setRandom(mulberry32(21));
  // Only English videos are subtitled, and English clips are switched off.
  const a = [];
  simulate({ cards: 60, subtitled: 7, kinds: ['english'], settings: { englishClips: false }, specs: a, rand: mulberry32(2) });
  // …and every subtitled video has failed for good.
  const b = [];
  const st = defaultState();
  for (const v of withSubtitles(7).feed) st.broken[v.vid] = { t: Date.now(), code: 100 };
  simulate({ cards: 60, subtitled: 7, state: st, specs: b, rand: mulberry32(3) });
  R.setRandom(Math.random);
  for (const specs of [a, b]) {
    assert.ok(!specs.some((s) => s.type === 'video'), 'no video can be shown');
    const supply = specs.findIndex((s) => s.type === 'supply');
    assert.ok(supply >= 1 && supply <= 3, `supply card at ${supply}`);
    specs.forEach((s, i) => { if (i) assert.ok(!(INTERACTIVE.has(s.type) && INTERACTIVE.has(specs[i - 1].type)), `back-to-back drills at ${i}: ${specs.slice(i - 2, i + 1).map((x) => x.type)}`); });
  }
});

test('feed: few subtitled videos: new ones first, then favourites with something else in between, "more videos on the way" early', () => {
  R.setRandom(mulberry32(8));
  const specs = [];
  const r = simulate({ cards: 200, subtitled: 7, specs, rand: mulberry32(4), sessionEvery: 40, gapHours: 3 });
  R.setRandom(Math.random);
  const sessions = [0, 1, 2, 3, 4].map((n) => specs.filter((s) => s.session === n));
  // Session 0 plays each of the 7 once, before any supply card.
  const first = sessions[0].filter((s) => s.type === 'video');
  assert.equal(first.length, 7);
  assert.equal(new Set(first.map((s) => s.id)).size, 7);
  assert.ok(first.every((s) => !s.rerun));
  assert.ok(sessions[0].findIndex((s) => s.type === 'supply') >= 5, 'supply only once the new videos are nearly gone');
  for (const ses of sessions.slice(1)) {
    // All 7 were seen a few hours ago: nothing is new, so the session does not open with a re-run…
    assert.notEqual(ses[0].type, 'video');
    // …the supply card is one of the first cards…
    const supply = ses.findIndex((s) => s.type === 'supply');
    assert.ok(supply >= 1 && supply <= 3, `supply at ${supply}`);
    // …re-runs never come two in a row nor twice in a session, they say so, and drills never come back to back.
    const reruns = ses.map((s, i) => (s.rerun ? i : -1)).filter((i) => i >= 0);
    assert.ok(reruns.length >= 3, `re-runs: ${reruns}`);
    reruns.forEach((x, i) => { if (i) assert.ok(x - reruns[i - 1] >= 2, `re-runs at ${reruns}`); });
    assert.ok(ses.every((s) => s.type !== 'video' || s.rerun));
    const ids = ses.filter((s) => s.type === 'video').map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    ses.forEach((s, i) => { if (i) assert.ok(!(INTERACTIVE.has(s.type) && INTERACTIVE.has(ses[i - 1].type)), `back-to-back drills at ${i}`); });
  }
  assert.ok(r.types.video >= 21);
  // One that was flicked away the first time is not among them.
  const skipped = Object.entries(r.st.history).filter(([id, h]) => id.startsWith('yt:') && h.n === 1 && h.e <= -0.3).map(([id]) => id);
  assert.ok(skipped.length >= 1 && skipped.every((id) => specs.filter((s) => s.id === id).length === 1), skipped.join(' '));
});

test('feed: after a few days the videos you watched may come again (marked), and re-runs add no extra "passes"', () => {
  R.setRandom(mulberry32(12));
  const specs = [];
  simulate({ cards: 80, subtitled: 7, specs, rand: mulberry32(6), sessionEvery: 40, gapHours: 100 }); // 4+ days apart
  R.setRandom(Math.random);
  const second = specs.filter((s) => s.session === 1);
  assert.equal(second[0].type, 'video', 'rested ones can open a visit');
  assert.ok(second.filter((s) => s.type === 'video').length >= 2);
  assert.ok(second.every((s) => s.type !== 'video' || s.rerun), 'never as if they were new');
  // The word model: a word in a video you watched yesterday gets a sighting, but no new "I read it without help" pass.
  const st = defaultState();
  K.expose(st, ['火锅'], new Set(), 1000, { rewatch: true });
  assert.equal(st.words['火锅'].seen, 1);
  assert.equal(st.words['火锅'].pass, 0);
  K.expose(st, ['火锅'], new Set(), 2000);
  assert.equal(st.words['火锅'].pass, 1);
});

test('a video that failed for a passing reason is back after a day; a permanent error is not', () => {
  const st = defaultState();
  const now = Date.now();
  st.broken = {
    perm: { t: now - 30 * DAY, code: 150 }, gone: { t: now - 30 * DAY, code: 100 }, load: { t: now - HOUR, code: 'load' },
    old: { t: now - 2 * DAY, code: 'load' }, legacyNew: now - HOUR, legacyOld: now - 3 * DAY, hiccup: { t: now - HOUR, code: 5 },
  };
  assert.ok(isBroken(st, 'perm', now) && isBroken(st, 'gone', now));
  assert.ok(isBroken(st, 'load', now) && isBroken(st, 'hiccup', now));
  assert.ok(!isBroken(st, 'old', now));
  assert.ok(isBroken(st, 'legacyNew', now), 'an old-format entry counts as a passing failure');
  assert.ok(!isBroken(st, 'legacyOld', now));
  assert.ok(!isBroken(st, 'nope', now));
  assert.equal(brokenAt(st, 'load'), now - HOUR);
  assert.equal(brokenAt(st, 'legacyNew'), now - HOUR);
  assert.equal(brokenAt(st, 'nope'), 0);
  pruneBroken(st, now);
  assert.deepEqual(Object.keys(st.broken).sort(), ['gone', 'hiccup', 'legacyNew', 'load', 'perm']);
  // The recommender follows the same rule: the video comes back once the day is over.
  const v = video('flaky');
  st.broken = { flaky: { t: now, code: 'load' } };
  assert.equal(R.scoreVideo(st, v, R.newSession(now), now).score, -Infinity);
  assert.ok(Number.isFinite(R.scoreVideo(st, v, R.newSession(now), now + BROKEN_RETRY_MS + 1).score));
});

test('YouTube error 153 (the page is not served over http) never takes a video off the feed', () => {
  const st = defaultState();
  const now = Date.now();
  st.broken = { a: { t: now, code: 153 }, b: { t: now, code: '153' }, c: { t: now, code: 101 } };
  assert.ok(!isBroken(st, 'a', now) && !isBroken(st, 'b', now));
  assert.ok(isBroken(st, 'c', now));
  assert.equal(R.videoAllowed(st, video('a'), now), true);
  pruneBroken(st, now);
  assert.deepEqual(Object.keys(st.broken), ['c']);
});

test('the subtitle supply card only counts videos that can really be shown', () => {
  R.setRandom(mulberry32(5));
  const st = defaultState();
  const ses = R.newSession();
  ses.types = ['reel']; // one card has gone by
  const vids = [video('a'), video('b')];
  st.broken.a = { t: Date.now(), code: 'load' };
  st.broken.b = { t: Date.now(), code: 101 };
  const spec = R.nextCard(st, ses, { videos: vids, waiting: true });
  assert.equal(spec.type, 'supply');
  R.setRandom(Math.random);
});

test('with videos switched off in Settings, the "more videos on the way" card stays away', () => {
  R.setRandom(mulberry32(15));
  const specs = [];
  simulate({ cards: 60, subtitled: 3, settings: { videoMix: 'off' }, specs, rand: mulberry32(7) });
  R.setRandom(Math.random);
  assert.ok(!specs.some((s) => s.type === 'supply' || s.type === 'video'));
});

test('wish list: up to 120 videos, long ones allowed (a window of them gets subtitled), none already done', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  const { all } = withSubtitles(5);
  const ids = R.wishList(st, all, 120);
  assert.ok(ids.length > 60 && ids.length <= 120, `${ids.length} wished`);
  assert.equal(new Set(ids).size, ids.length);
  const done = new Set(all.filter((v) => v.subInfo).map((v) => v.vid));
  assert.ok(ids.every((id) => !done.has(id)));
  const byVid = new Map(all.map((v) => [v.vid, v]));
  assert.ok(ids.every((id) => !(byVid.get(id).dur > 3600)), 'nothing over an hour');
  // A 15-60 minute video can be wished for (one stretch of it gets subtitled); an hour-plus one never.
  const long = all.filter((v) => v.dur > 900 && v.dur <= 3600);
  assert.ok(long.length > 20);
  assert.equal(R.wishList(st, long, 20).length, 20);
  assert.deepEqual(R.wishList(st, [video('huge', { subInfo: undefined, dur: 4000 }), video('fine', { subInfo: undefined, dur: 3000 })], 5), ['fine']);
  const per = new Map();
  for (const id of ids) per.set(byVid.get(id).ch, (per.get(byVid.get(id).ch) || 0) + 1);
  assert.ok(Math.max(...per.values()) <= 10, 'no channel takes over');
  assert.deepEqual(R.wishList(st, all, 20).length, 20);
  R.setRandom(Math.random);
});

test('measure-word cards leave a history entry, so a noun just shown is not served again at once', () => {
  const st = defaultState();
  const spec = { type: 'measure', key: 'measure:猫', noun: { zh: '猫' } };
  R.markShown(st, spec, 5000);
  assert.equal(st.history['measure:猫'].last, 5000);
  R.learn(st, spec, { dwell: 8000, expected: 8000, completed: true }, 6000);
  assert.equal(st.history['measure:猫'].n, 1);
});

test('session snapshots take back cards planned ahead (no drift when the upcoming cards are planned again)', () => {
  R.setRandom(mulberry32(30));
  const st = defaultState();
  const ses = R.newSession();
  const vids = withSubtitles(40).feed;
  for (let i = 0; i < 5; i++) R.nextCard(st, ses, { videos: vids, waiting: true });
  const snap = R.snapshotSession(ses);
  ses.boost.ch.x = 0.4; // how you reacted since
  for (let i = 0; i < 6; i++) R.nextCard(st, ses, { videos: vids, waiting: true });
  assert.equal(ses.count, 11);
  R.restoreSession(ses, snap, ['boost']);
  assert.equal(ses.count, 5);
  assert.deepEqual(ses.types, snap.types);
  assert.deepEqual([...ses.keys], [...snap.keys]);
  assert.equal(ses.sinceLearn, snap.sinceLearn);
  assert.equal(ses.gap, snap.gap);
  assert.equal(ses.lastVideoCh, snap.lastVideoCh);
  assert.ok(ses.boost.ch.x > 0.1, 'how you reacted since is kept (it only fades)');
  R.setRandom(Math.random);
});

// ── the feed object: settings changes, learning from a card ──────────────────

/** A stand-in for a Feed with just enough around it to run its methods without a browser. */
function fakeFeed(st, session, vids) {
  const feed = Object.create(Feed.prototype);
  Object.assign(feed, { app: { state: st, session, store: { saveSoon() {} }, onProgress() {}, onActiveCard() {} }, cards: [], active: 0, paused: true, io: { observe() {}, unobserve() {} } });
  // The real fill() builds DOM cards; this one plans the same way and takes the same snapshot.
  feed.fill = function fill(n) {
    for (let i = 0; i < n; i++) {
      const before = R.snapshotSession(session);
      const spec = R.nextCard(st, session, { videos: vids, waiting: true });
      if (spec) this.cards.push({ spec, sessionBefore: before, el: { remove() {} }, destroy() {} });
    }
  };
  feed.noteWildReviews = (words) => { feed.wild = words; };
  return feed;
}

test('refreshUpcoming: planning the cards ahead again does not drift the session', () => {
  R.setRandom(mulberry32(40));
  const st = defaultState();
  const ses = R.newSession();
  const feed = fakeFeed(st, ses, withSubtitles(60).feed);
  feed.fill(6);
  feed.cards[0].sessionBefore = null; // the card you're on can't be taken back
  assert.equal(ses.count, 6);
  const keep = feed.cards.slice(0, 2).map((c) => c.spec.key);
  for (let round = 0; round < 3; round++) feed.refreshUpcoming(); // change settings three times
  assert.equal(feed.cards.length, 6);
  assert.equal(ses.count, 6, 'the card count does not creep up');
  assert.equal(ses.types.length, 6);
  assert.deepEqual(feed.cards.slice(0, 2).map((c) => c.spec.key), keep);
  assert.equal(ses.keys.size, 6);
  R.setRandom(Math.random);
});

test('refreshUpcoming: a follow-up quiz planned ahead is not lost when the cards ahead are planned again', () => {
  R.setRandom(mulberry32(31));
  const st = defaultState();
  const ses = R.newSession();
  const feed = fakeFeed(st, ses, withSubtitles(60).feed);
  const plan = feed.fill;
  plan.call(feed, 3);
  feed.cards[0].sessionBefore = null;
  // You watched a video: one of its words is queued for a quick question a few cards later.
  const seen = watched();
  const queued = R.noteFollowUp(st, ses, seen.spec, seen, { dwell: 20000, expected: 20000, completed: true });
  assert.ok(queued, 'a follow-up was queued');
  const lastBefore = ses.lastFollowUp;
  for (let i = 0; i < 80 && !feed.cards.some((c) => c.spec.key.startsWith('followup:')); i++) plan.call(feed, 1);
  const fuCard = feed.cards.find((c) => c.spec.key.startsWith('followup:'));
  assert.ok(fuCard && feed.cards.indexOf(fuCard) >= 2, 'the quiz was planned ahead of you');
  assert.equal(ses.followUp, null, 'planning it used the queue up');
  // Settings changed: the cards ahead are taken back. The quiz goes back in the queue, and the next one waits as before.
  feed.fill = () => {}; // (look at what is put back, before anything is planned again)
  feed.refreshUpcoming();
  assert.equal(ses.followUp?.word, queued.word);
  assert.equal(ses.lastFollowUp, lastBefore);
  // Planning the cards again brings it back.
  feed.fill = plan;
  for (let i = 0; i < 80 && !feed.cards.some((c) => c.spec.key.startsWith('followup:')); i++) plan.call(feed, 1);
  assert.ok(feed.cards.some((c) => c.spec.key.startsWith('followup:') && c.spec.word === queued.word));
  // Nothing was lost the other way round either: with no quiz among the cards taken back, nothing is queued.
  const ses2 = R.newSession();
  const feed2 = fakeFeed(defaultState(), ses2, withSubtitles(60).feed);
  feed2.fill(5);
  feed2.cards[0].sessionBefore = null;
  feed2.refreshUpcoming();
  assert.equal(ses2.followUp, null);
  assert.equal(ses2.lastFollowUp, -99);
  R.setRandom(Math.random);
});

test('a playing video is redrawn in place when pinyin / English / tone colours change', () => {
  const calls = [];
  const playing = { spec: { type: 'video' }, refresh() { calls.push('refresh'); }, deactivate() { calls.push('deactivate'); }, destroy() { calls.push('destroy'); } };
  const feed = Object.assign(Object.create(Feed.prototype), { cards: [playing], active: 0, rebuild() { calls.push('rebuild'); } });
  feed.rerenderActive();
  assert.deepEqual(calls, ['refresh'], 'not paused, not destroyed, not rebuilt');
  // Cards ahead: videos refresh themselves, others are made again from the same plan.
  const ahead = { spec: { type: 'clip' }, el: {} };
  const next = { spec: { type: 'video' }, refresh() { calls.push('refresh-next'); } };
  Object.assign(feed, { cards: [playing, next, ahead], rebuild(i) { calls.push(`rebuild ${i}`); return { warm() {} }; } });
  calls.length = 0;
  feed.redrawUpcoming();
  assert.deepEqual(calls, ['refresh-next', 'rebuild 2']);
});

test('a card without refresh is rebuilt keeping its place in a video (resumeAt) and what it showed', () => {
  const made = [];
  const old = { spec: { type: 'video', resumeAt: 3, video: { id: 'yt:a' } }, deactivate() {}, debug: () => ({ t: 42.5 }) };
  const feed = Object.assign(Object.create(Feed.prototype), {
    cards: [old], active: 0, paused: true, app: { onActiveCard() {} },
    rebuild(i, spec) { made.push(spec); return { el: { classList: { add() {} } } }; },
  });
  feed.rerenderActive();
  assert.equal(made[0].resumeAt, 42.5);
  assert.equal(made[0].video.id, 'yt:a');
  old.debug = () => ({ t: 0.4 }); // hasn't really started: no stale position carried over
  feed.rerenderActive();
  assert.equal('resumeAt' in made[1], false);
});

test('show: a card seen in the last few days is a re-run', () => {
  const st = defaultState();
  const feed = fakeFeed(st, R.newSession(), []);
  const spec = { type: 'video', video: video('rr') };
  const first = { spec, activate() {} };
  feed.show(first);
  assert.equal(first.rewatch, false);
  assert.ok(st.history['yt:rr'].shown >= 1);
  const again = { spec, activate() {} };
  feed.show(again);
  assert.equal(again.rewatch, true);
  st.history['yt:rr'].last = Date.now() - 5 * DAY;
  const later = { spec, activate() {} };
  feed.show(later);
  assert.equal(later.rewatch, false);
});

// ── reviews in the wild, moments ────────────────────────────────────────────

const line = (text, start, end) => ({ start, end, tokens: parseLine(text), en: '' });
const LINES = [line('我[wǒ] 想[xiǎng] 吃[chī] 火锅[huǒ guō]', 3, 6), line('这个[zhè ge] 很[hěn] 好吃[hǎo chī]', 8, 11)];
const watched = (over = {}) => ({ spec: { type: 'video', video: { id: 'yt:v1', vid: 'v1', ch: 'c1', title: 'Hotpot night', topics: ['food'], channel: { kind: 'english' }, subInfo: { l: 'en', n: 40 } } },
  signals: { liked: false, saved: false, notInterested: false, lookups: 0, replays: 0, completed: true }, looked: new Set(), expected: 20000,
  seenLines: LINES, seenWords: new Set(['我', '想', '吃', '火锅', '这个', '很', '好吃']), shownAt: Date.now() - 20000, ...over });

test('reviews in the wild: a due word read in a video without a tap is a light review, never graduation', () => {
  const st = defaultState();
  const now = Date.now();
  dueWord(st, '火锅', now, { iv: 6.5 });
  dueWord(st, '好吃', now, { due: now + 3 * DAY, iv: 3 }); // not due: nothing happens
  K.setStatus(st, '想', K.KNOWN);
  const feed = fakeFeed(st, R.newSession(), []);
  const card = watched();
  feed.learnFrom(card, 20000);
  const hp = st.words['火锅'];
  assert.equal(hp.s, K.LEARNING); // 6.5 days is far from "known" (21): a light review never graduates a word
  assert.ok(hp.iv > 6.5 && hp.iv <= 7, `iv ${hp.iv}`);
  assert.ok(hp.due > now + 1.9 * DAY && hp.due <= now + 2 * DAY + 1000, 'a light review moves the next real one back by two days at most');
  assert.equal(hp.wild, 1);
  assert.deepEqual(feed.wild, ['火锅']);
  assert.equal(st.words['好吃'].iv, 3);
  assert.equal(st.words['想'].s, K.KNOWN);
  assert.equal(st.words['我'].seen, 1); // sightings still count
  // Doing it again right away adds nothing: the word is no longer due.
  const ivNow = hp.iv;
  feed.learnFrom(watched(), 20000);
  assert.equal(st.words['火锅'].iv, ivNow);
});

test('reviews in the wild: a tap is a lapse, skimming past gives no credit, and it can be switched off', () => {
  const now = Date.now();
  // Tapped it while it was due: back to the start, like "Again".
  const st = defaultState();
  dueWord(st, '火锅', now, { iv: 4 });
  K.lookup(st, '火锅', now - 1000); // the word sheet does this
  assert.ok(st.words['火锅'].dueTap);
  const feed = fakeFeed(st, R.newSession(), []);
  feed.learnFrom(watched({ looked: new Set(['火锅']), signals: { completed: true, lookups: 1 } }), 20000);
  assert.equal(st.words['火锅'].iv, 0);
  assert.equal(st.words['火锅'].lapses, 1);
  assert.ok(st.words['火锅'].due < Date.now() + 15 * 60e3);
  // Skimmed past (left after two seconds): no credit.
  const st2 = defaultState();
  dueWord(st2, '火锅', now, { iv: 2 });
  fakeFeed(st2, R.newSession(), []).learnFrom(watched({ signals: { completed: false } }), 2000);
  assert.equal(st2.words['火锅'].iv, 2);
  // Switched off in Settings.
  const st3 = defaultState();
  st3.settings.wildReviews = false;
  dueWord(st3, '火锅', now, { iv: 2 });
  fakeFeed(st3, R.newSession(), []).learnFrom(watched(), 20000);
  assert.equal(st3.words['火锅'].iv, 2);
  assert.equal(st3.words['火锅'].seen, 4); // but it still counts as a sighting
});

test('reviews in the wild: more credit when the video is in Mandarin, a line that flashed by does not count', () => {
  const now = Date.now();
  const grow = (heard, lines) => {
    const st = defaultState();
    dueWord(st, '火锅', now, { iv: 4 });
    K.watchedSubtitles(st, { vid: 'v', words: ['火锅'], lines, engaged: true, heard, now });
    return st.words['火锅'].iv;
  };
  assert.ok(grow(true, LINES) > grow(false, LINES));
  assert.equal(grow(false, [line('火锅[huǒ guō]', 3, 3.2)]), 4);
});

test('reviews in the wild: answering the word in the Review tab settles an earlier tap (no second slip)', () => {
  const now = Date.now();
  const st = defaultState();
  dueWord(st, '火锅', now, { iv: 4 });
  K.lookup(st, '火锅', now - 1000); // tapped in the video while it was due…
  assert.ok(st.words['火锅'].dueTap);
  K.grade(st, '火锅', 2, now - 500); // …then answered "good" in the Review tab before the video card closed
  assert.equal(st.words['火锅'].dueTap, undefined);
  const iv = st.words['火锅'].iv;
  assert.ok(iv >= 1);
  fakeFeed(st, R.newSession(), []).learnFrom(watched({ looked: new Set(['火锅']), signals: { completed: true, lookups: 1 } }), 20000);
  assert.equal(st.words['火锅'].iv, iv);
  assert.equal(st.words['火锅'].lapses, 0);
});

test('reviews in the wild: light reviews are small and limited, so a word with a long interval still comes back for a real review', () => {
  const t0 = Date.now();
  const st = defaultState();
  dueWord(st, '火锅', t0, { iv: 15 }); // a word you answered well weeks ago, due again
  const hp = st.words['火锅'];
  // It turns up in a video every day for ten days.
  for (let day = 0; day < 10; day++) {
    K.watchedSubtitles(st, { vid: 'v', words: ['火锅'], lines: LINES, engaged: true, heard: true, now: t0 + day * DAY });
  }
  assert.equal(hp.iv, 15, 'a long interval is not restarted');
  assert.equal(hp.wild, 2, 'two light reviews, then it waits for a real one');
  assert.equal(hp.s, K.LEARNING);
  assert.ok(hp.due <= t0 + 4 * DAY, `due ${(hp.due - t0) / DAY} days after the first light review`);
  assert.ok(K.dueWords(st, t0 + 4 * DAY).includes('火锅'), 'it shows up in the Review tab within a few days');
  // The real answer is what graduates it (and starts the count again).
  K.grade(st, '火锅', 2, t0 + 4 * DAY);
  assert.equal(hp.s, K.KNOWN);
  assert.equal(hp.wild, 0);
  // A word with a short interval: the same two-review limit, and it never reaches "known" this way.
  const st2 = defaultState();
  dueWord(st2, '好吃', t0, { iv: 1 });
  for (let day = 0; day < 10; day++) K.watchedSubtitles(st2, { vid: 'v', words: ['好吃'], lines: LINES, engaged: true, now: t0 + day * DAY });
  assert.equal(st2.words['好吃'].wild, 2);
  assert.ok(st2.words['好吃'].iv < 4 && st2.words['好吃'].s === K.LEARNING, `iv ${st2.words['好吃'].iv}`);
});

test('reviews in the wild: a word you only just looked up is not "reviewed" by the next video', () => {
  const now = Date.now();
  // A brand-new word: tapped (it comes back in 10 minutes), then it is in the next video 30 seconds later.
  const st = defaultState();
  K.lookup(st, '火锅', now - 30e3);
  const out = K.watchedSubtitles(st, { vid: 'v', words: ['火锅'], lines: LINES, engaged: true, now });
  assert.deepEqual(out.passed, []);
  assert.equal(st.words['火锅'].iv, 0, 'the ten-minute learning step is not skipped');
  assert.equal(st.words['火锅'].seen, 1); // it still counts as a sighting
  // Hours later it has an interval of 0 still: nothing to credit until you have really answered it once.
  K.watchedSubtitles(st, { vid: 'v', words: ['火锅'], lines: LINES, engaged: true, now: now + 3 * HOUR });
  assert.equal(st.words['火锅'].iv, 0);
  // A word with an interval that you tapped half a minute ago: no credit either…
  const st2 = defaultState();
  dueWord(st2, '火锅', now, { iv: 3 });
  K.lookup(st2, '火锅', now - 30e3);
  assert.deepEqual(K.watchedSubtitles(st2, { vid: 'v', words: ['火锅'], lines: LINES, engaged: true, now }).passed, []);
  assert.equal(st2.words['火锅'].iv, 3);
  // …but after a while (and not tapped in this video) it counts like any other due word.
  assert.deepEqual(K.watchedSubtitles(st2, { vid: 'v2', words: ['火锅'], lines: LINES, engaged: true, now: now + 40 * 60e3 }).passed, ['火锅']);
  assert.ok(st2.words['火锅'].iv > 3);
});

test('moments: where you met a word is remembered (a few per word), and a review can replay it', () => {
  const st = defaultState();
  const now = Date.now();
  dueWord(st, '火锅', now);
  const feed = fakeFeed(st, R.newSession(), []);
  feed.learnFrom(watched(), 20000);
  assert.deepEqual(K.metClip(st, '火锅'), { vid: 'v1', start: 3, end: 6 });
  assert.equal(K.metClip(st, '我'), null); // not a word you're learning
  assert.deepEqual(R.reviewSpec(st, ['火锅'], now).clip, { vid: 'v1', start: 3, end: 6 });
  assert.deepEqual(R.reviewClip(st, '火锅', now), { vid: 'v1', start: 3, end: 6 }); // what the Review tab uses
  // A video that can't play any more is left out.
  st.broken.v1 = { t: now, code: 100 };
  assert.equal('clip' in R.reviewSpec(st, ['火锅'], now), false);
  assert.equal(R.reviewClip(st, '火锅', now), null);
  delete st.broken.v1;
  // Capped: two moments per word (the newest first), and a few hundred words.
  for (const [i, vid] of ['v2', 'v3', 'v4'].entries()) K.noteMet(st, [line('火锅[huǒ guō]', 1, 2)], vid, now + i + 1);
  assert.deepEqual(st.met['火锅'].map((m) => m.vid), ['v4', 'v3']);
  for (let i = 0; i < 400; i++) { st.words[`词${i}`] = { s: K.LEARNING }; K.noteMet(st, [{ start: 0, end: 1, tokens: [{ t: 'w', zh: `词${i}` }] }], 'v', now + 10 + i); }
  assert.ok(Object.keys(st.met).length <= 300);
});

test('moments: a follow-up quiz from a video carries the clip where the word was said', () => {
  R.setRandom(mulberry32(9));
  const st = defaultState();
  const ses = R.newSession();
  const card = watched();
  const fu = R.noteFollowUp(st, ses, card.spec, card, { dwell: 20000, expected: 20000, completed: true });
  assert.ok(fu && fu.clip, 'a clip was queued');
  const cue = LINES.find((l) => l.tokens.some((t) => t.zh === fu.word));
  assert.deepEqual(fu.clip, { vid: 'v1', start: cue.start, end: cue.end });
  ses.types = ['video', 'video', 'video'];
  ses.count = 10;
  const spec = R.nextCard(st, ses, { videos: [] });
  assert.equal(spec.qtype, 'context');
  assert.deepEqual(spec.clip, fu.clip);
  // Not for a video that has failed since, and not for an Instagram reel.
  const ses2 = R.newSession();
  R.noteFollowUp(st, ses2, card.spec, card, { dwell: 20000, expected: 20000, completed: true });
  st.broken.v1 = { t: Date.now(), code: 150 };
  ses2.types = ['video', 'video', 'video'];
  ses2.count = 10;
  assert.equal('clip' in R.nextCard(st, ses2, { videos: [] }), false);
  const ig = watched({ spec: { type: 'video', video: { id: 'ig:1', vid: undefined, platform: 'ig', ch: 'custom', topics: [], channel: {} } } });
  const ses3 = R.newSession();
  assert.equal(R.noteFollowUp(defaultState(), ses3, ig.spec, ig, { dwell: 20000, expected: 20000, completed: true })?.clip, null);
  R.setRandom(Math.random);
});

test('a video that failed while you were on it is not held against its channel', () => {
  const st = defaultState();
  const feed = fakeFeed(st, R.newSession(), []);
  const card = watched({ shownAt: Date.now() - 3000, seenLines: [], seenWords: new Set(), signals: { completed: false } });
  st.broken.v1 = { t: Date.now() - 2000, code: 'load' }; // it failed after it came on screen
  feed.learnFrom(card, 900); // you swiped past the 🙈 at once
  assert.equal(st.profile.channelAffinity.c1, undefined);
  assert.equal(st.profile.channelStats?.c1, undefined);
  // The same quick swipe on a video that played fine is a real "no".
  const st2 = defaultState();
  fakeFeed(st2, R.newSession(), []).learnFrom(watched({ seenLines: [], seenWords: new Set(), signals: { completed: false } }), 900);
  assert.ok(st2.profile.channelAffinity.c1 < 0);
});

// ── saved progress ──────────────────────────────────────────────────────────

test('store v4: old caption flags are dropped and failed videos get the new { t, code } shape', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const now = Date.now();
  mem.set('shuashua:v1', JSON.stringify({ ...defaultState(), version: 3, cc: { a: 0, b: 1 }, broken: { stale: now - 2 * DAY, fresh: now - 1000, perm: { t: 1, code: 100 }, brief: { t: now - 1000, code: 'load' }, lapsed: { t: now - 3 * DAY, code: 'load' } } }));
  const store = createStore(storage);
  assert.equal(store.state.version, 4);
  assert.equal('cc' in store.state, false);
  assert.deepEqual(Object.keys(store.state.broken).sort(), ['brief', 'fresh', 'perm']);
  assert.equal(store.state.settings.wildReviews, true);
  assert.deepEqual(store.state.met, {});
  // An old export brings the flags back; importing drops them again.
  store.importJSON(JSON.stringify({ app: 'shuashua', state: { ...defaultState(), version: 3, cc: { x: 0 } } }));
  assert.equal('cc' in store.state, false);
  assert.equal(store.state.version, 4);
  assert.equal('cc' in defaultState(), false);
});

test('a leftover YouTube-caption flag no longer keeps an English video off the wish list', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  st.cc = { x: 0 };
  const v = video('x', { channel: { name: 'E', kind: 'english' }, subInfo: undefined });
  assert.ok(Number.isFinite(R.scoreVideo(st, v, R.newSession()).score));
  assert.deepEqual(R.wishList(st, [v], 5), ['x']);
  R.setRandom(Math.random);
});

// ── an app that stays open ──────────────────────────────────────────────────

test('an app left open for days gets its videos back, and never the same one twice in a visit', () => {
  R.setRandom(mulberry32(51));
  const specs = [];
  const watches = (spec) => ({ dwell: 20000, expected: 20000, completed: Boolean(spec.video) });
  simulate({ cards: 7 * 40, sessionEvery: 20, visitsPerDay: 2, keptOpen: true, subtitled: 87, react: watches, specs, rand: mulberry32(52), now: Date.parse('2026-12-01T09:00:00Z') });
  R.setRandom(Math.random);
  const videos = specs.filter((s) => s.type === 'video');
  for (let day = 0; day < 7; day++) {
    const n = videos.filter((s) => Math.floor(s.session / 2) === day).length;
    assert.ok(n >= 20, `${n} videos on day ${day + 1}`);
  }
  for (let visit = 0; visit < 14; visit++) {
    const ids = videos.filter((s) => s.session === visit).map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, `a video twice in visit ${visit + 1}`);
  }
  const seen = new Set();
  for (const s of videos) { if (seen.has(s.id)) assert.ok(s.rerun, `${s.id} came again without saying so`); seen.add(s.id); }
});

test('a video lined up is not planned again until it has been on screen, a re-run too; then the rest times decide', () => {
  R.setRandom(mulberry32(53));
  const st = defaultState();
  const now = Date.parse('2026-12-01T09:00:00Z');
  const vids = Array.from({ length: 30 }, (_, i) => video(`r${i}`));
  for (const v of vids) st.history[v.id] = { n: 1, last: now - 5 * DAY, dwell: 20000, e: 0.45 }; // all seen, all rested
  const ses = R.newSession(now);
  const plan = (at) => Array.from({ length: 60 }, () => R.nextCard(st, ses, { videos: vids, now: at })).filter((s) => s.video);
  const lined = plan(now);
  assert.equal(lined.length, 30);
  assert.equal(new Set(lined.map((s) => s.video.id)).size, 30, 'planned ahead, none twice');
  lined.forEach((s, i) => R.markShown(st, s, now + i * 1000));
  assert.equal(plan(now + HOUR).length, 0, 'just seen: they rest');
  const later = plan(now + 4 * DAY);
  assert.equal(later.length, 30, 'days later, in the same session, they are back');
  assert.ok(later.every((s) => s.rerun));
  R.setRandom(Math.random);
});

test('cards taken back by a settings change leave their videos free, and the ones kept stay lined up', () => {
  R.setRandom(mulberry32(54));
  const st = defaultState();
  const v = video('again');
  const ses = R.newSession();
  ses.lastSupply = 1e6; // (no "more videos on the way" card in the way: one video is very few)
  const feed = fakeFeed(st, ses, [v]);
  const free = (at) => R.videoPool(st, ses, [v], at).pool.length === 1;
  const T0 = Date.now() - 5 * DAY;
  assert.equal(R.nextCard(st, ses, { videos: [v], now: T0 }).video, v); // planned and watched five days ago, in this session
  R.markShown(st, { type: 'video', video: v }, T0);
  st.history[v.id].e = 0.45;
  const fill = feed.fill;
  feed.cards = [{ spec: { type: 'clip', key: 'c' }, shownAt: T0, el: { remove() {} }, destroy() {} }, { spec: { type: 'clip', key: 'd' }, el: { remove() {} }, destroy() {} }];
  fill.call(feed, 1); // the re-run is lined up again…
  assert.equal(feed.cards[2].spec.video, v);
  assert.equal(free(Date.now()), false);
  feed.fill = () => {};
  feed.refreshUpcoming(); // …and taken back
  assert.equal(feed.cards.length, 2);
  assert.equal(free(Date.now()), true, 'not held for the rest of the session');
  // A card that stays stays lined up, also one planned after the cards taken back (a swapped-out video's stand-in).
  const other = video('other');
  const spec = R.nextCard(st, ses, { videos: [other] });
  feed.cards = [feed.cards[0], { spec, sessionBefore: R.newSession(), el: { remove() {} }, destroy() {} }, { spec: { type: 'clip', key: 'e' }, sessionBefore: R.newSession(), el: { remove() {} }, destroy() {} }];
  feed.refreshUpcoming();
  assert.equal(R.videoPool(st, ses, [other], Date.now()).pool.length, 0);
  R.setRandom(Math.random);
});
