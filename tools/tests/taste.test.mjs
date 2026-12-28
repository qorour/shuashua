// Tests for what the feed shows and how it learns from your reactions: the taste score, rest times, the level match,
// review words in videos, the PC's wish list, likes and "less of this", second looks, saved videos on the Me page, and
// simulated learners whose real taste is not what they picked.
// Run: npm test  (or: node --test tools/tests/taste.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FEl, fakeDocument, installClock, click, fire } from './fake-browser.mjs';

globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const { defaultState, createStore } = await import('../../js/store.js');
const K = await import('../../js/knowledge.js');
const R = await import('../../js/recommender.js');
const { parseLine } = await import('../../js/text.js');
const { items } = await import('../../js/content.js');
const { Feed } = await import('../../js/feed.js');
const { shell, standardRail, moreMenu } = await import('../../js/cards/base.js');
const { renderMe, recentVideos, ago } = await import('../../js/views/me.js');
const { renderSettings } = await import('../../js/views/settings.js');
const { simulate, simulatePersona, persona, tasteReport, withSubtitles, dice, library } = await import('./simulate.mjs');
const { statsFor } = await import('../subs-lib.mjs');
const { SubsStore } = await import('../subs-core.mjs');

const HOUR = 36e5;
const DAY = 864e5;
const NOW = Date.parse('2026-12-01T12:00:00Z');
/** A state set up with these picks (everything else like after the setup). */
const learner = (...picks) => {
  const st = defaultState(NOW);
  st.onboarded = true;
  for (const t of ['food', 'travel', 'gaming', 'music', 'sports', 'tech', 'animals', 'humor']) st.profile.interests[t] = picks.includes(t) ? 1 : 0.25;
  return st;
};
let nextVid = 0;
const video = (extra = {}) => { const vid = extra.vid || `video${String(++nextVid).padStart(6, '0')}`; return { id: `yt:${vid}`, vid, ch: `ch-${vid}`, title: '', channel: { name: 'Chan', kind: 'native' }, short: true, dur: 30, topics: ['food'], level: 2.5, subInfo: { l: 'zh', n: 40, lv: [20, 10, 5, 5], w: '' }, ...extra }; };
const spec = (v) => ({ key: v.id, type: 'video', video: v });
const loved = { dwell: 40000, expected: 30000, completed: true, liked: true };
const flicked = { dwell: 600, expected: 30000 };
const score = (st, v, ses = R.newSession(NOW)) => R.scoreVideo(st, v, ses, NOW).score;
/** Every choice the same for everyone: no noise in a comparison. */
const evenly = (fn) => async () => { R.setRandom(() => 0.5); try { await fn(); } finally { R.setRandom(Math.random); } };

// ── one learned score ───────────────────────────────────────────────────────

test('taste: what you watch outvotes what you picked (a pick you always skip, a topic you never picked and love)', evenly(() => {
  const st = learner('sports');
  assert.ok(R.topicWeight(st, 'sports') > R.topicWeight(st, 'animals'), 'the pick leads at first');
  for (let i = 0; i < 20; i++) {
    R.learn(st, spec(video({ topics: ['sports'] })), flicked, NOW);
    R.learn(st, spec(video({ topics: ['animals'] })), loved, NOW);
  }
  assert.ok(R.topicWeight(st, 'animals') > R.topicWeight(st, 'sports'));
  assert.equal(R.topTopics(st, 1)[0].t, 'animals');
  assert.ok(score(st, video({ topics: ['animals'] })) > score(st, video({ topics: ['sports'] })) + 0.5);
  const wish = R.wishList(st, [...Array.from({ length: 6 }, () => video({ topics: ['sports'], subInfo: undefined })), video({ vid: 'animalvideo', topics: ['animals'], subInfo: undefined })], 7, NOW);
  assert.equal(wish[0], 'animalvideo', 'the PC is asked for it first too');
}));

test('taste: the blame goes where it belongs (a topic you dislike, on a channel you love)', evenly(() => {
  const st = learner();
  const from = (topic) => spec(video({ ch: 'fave', topics: [topic] }));
  for (let i = 0; i < 8; i++) R.learn(st, from('food'), loved, NOW);
  const T = st.profile.taste;
  const before = { ch: T['c:fave'].w, topic: T['t:tech']?.w || 0 };
  for (let i = 0; i < 4; i++) R.learn(st, from('tech'), flicked, NOW);
  assert.ok(before.topic - T['t:tech'].w > 1.5 * (before.ch - T['c:fave'].w), `topic ${T['t:tech'].w}, channel ${before.ch} → ${T['c:fave'].w}`);
  assert.ok(R.predictE(st, from('food').video) > R.predictE(st, video({ topics: ['food'] })), 'the channel is still a favourite');
}));

test('taste: an older save starts from what it had learned, and the ranking stays the same', evenly(() => {
  const st = learner('food', 'tech');
  st.profile.affinity = { food: 0.4, tech: -0.1, animals: 0.1 };
  st.profile.channelStats = { good: { n: 12, s: 6 }, bad: { n: 12, s: -5 } };
  delete st.profile.taste; // (saves from before have none at all)
  const rank = ['humor', 'animals', 'tech', 'food'].sort((a, b) => R.topicWeight(st, b) - R.topicWeight(st, a));
  assert.deepEqual(rank, ['food', 'tech', 'animals', 'humor'], 'the same order the old formula gave');
  assert.ok(score(st, video({ ch: 'good' })) > score(st, video({ ch: 'new' })));
  assert.ok(score(st, video({ ch: 'new' })) > score(st, video({ ch: 'bad' })));
  // Through the store too: loaded, saved and loaded again it is the same.
  const mem = new Map([['shuashua:v1', JSON.stringify(st)]]);
  const store = createStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) });
  assert.equal(R.topicWeight(store.state, 'food'), R.topicWeight(st, 'food'));
  // The first reaction in a brand-new save counts once, not also as something learned earlier.
  const fresh = learner('food');
  R.learn(fresh, spec(video({ topics: ['food'] })), loved, NOW);
  assert.equal(fresh.profile.taste['t:food'].n, 1);
}));

test('taste: a pick changed in Settings counts at once; "Reset the algorithm" forgets what was learned and nothing else', evenly(() => {
  const st = learner('food');
  const v = video({ topics: ['music'] });
  const before = score(st, v);
  st.profile.interests.music = 1;
  assert.ok(score(st, v) > before + 0.5);
  for (let i = 0; i < 5; i++) R.learn(st, spec(v), flicked, NOW);
  st.words['火锅'] = { s: K.LEARNING };
  R.resetTaste(st);
  assert.equal(R.topicWeight(st, 'music'), R.topicWeight(st, 'food'));
  assert.deepEqual([st.profile.taste, st.profile.kw, st.profile.channelStats, st.profile.affinity, st.profile.learnTaste], [{}, {}, {}, {}, 0]);
  assert.equal(st.profile.interests.music, 1);
  assert.ok(st.words['火锅']);
}));

test('taste: a lesson teaches its topic at half pace, a drill that only borrows a topic teaches none', () => {
  const by = (s, v) => { const st = learner(); R.learn(st, s, v, NOW); return st.profile.taste?.['t:food']?.w || 0; };
  const item = { id: 'x', topics: ['food'] };
  const lesson = by({ type: 'clip', item }, { dwell: 20000, expected: 20000, liked: true });
  assert.ok(lesson > 0.1, `${lesson}`);
  assert.equal(by({ type: 'speak', item }, flicked), 0);
  assert.equal(by({ type: 'picture', item: { id: 'pic:x', topics: ['food'] } }, flicked), 0);
  const st = learner();
  R.learn(st, { type: 'clip', item }, { dwell: 20000, expected: 20000 }, NOW);
  assert.deepEqual(Object.keys(st.profile.taste), ['t:food'], 'no channel, no kind');
  assert.equal(st.profile.taste['t:food'].n, 0.5);
});

test('taste: the Me page says what was learned, once there is something to go by', () => {
  const st = learner('sports', 'food');
  assert.deepEqual(R.learnedTaste(st), { likes: [], less: [] });
  for (let i = 0; i < 6; i++) {
    R.learn(st, spec(video({ topics: ['food'], ch: 'fave' })), loved, NOW);
    R.learn(st, spec(video({ topics: ['sports'], ch: 'meh' })), flicked, NOW);
  }
  const { likes, less } = R.learnedTaste(st);
  assert.ok(likes.some((x) => x.topic === 'food') && likes.some((x) => x.ch === 'fave'), JSON.stringify(likes));
  assert.ok(less.some((x) => x.topic === 'sports'), JSON.stringify(less));
  assert.ok(!likes.some((x) => x.topic === 'sports'), 'a pick you keep skipping is not listed as a like');
});

// ── reactions ───────────────────────────────────────────────────────────────

test('attention: seconds count, not the share of a long clip', () => {
  const v = spec(video());
  const e = (secs, len, more = {}) => Math.round(100 * R.reactionTo(v, { dwell: secs * 1000, expected: len * 1000, ...more })) / 100;
  for (const len of [15, 40, 75]) assert.ok(e(20, len) > 0, `20 s of ${len} s`);
  assert.equal(e(30, 75), 0.45);
  assert.equal(e(1, 15), -0.5);
  assert.equal(e(2, 40), -0.35, 'two seconds of a video is a skip as well');
  assert.equal(e(2, 5), 0.15, '…but not two seconds of a five-second one');
  assert.equal(e(6, 40), -0.2);
  assert.ok(e(75, 75, { completed: true }) >= e(15, 15, { completed: true }));
  assert.equal(R.reactionTo({ type: 'clip' }, { dwell: 20000, expected: 75000 }), -0.2, 'a story is still judged by how much of it you read');
});

test('likes: flicking past a video you liked is no new like, and a like can be taken back', () => {
  const st = learner();
  const v = spec(video());
  R.learn(st, v, loved, NOW);
  assert.equal(st.history[v.key].liked, true);
  assert.equal(R.learn(st, v, flicked, NOW + 4 * DAY), -0.5);
  assert.equal(st.history[v.key].liked, true, 'the heart itself stays');
  R.learn(st, v, { dwell: 20000, expected: 30000, unliked: true, unsaved: true }, NOW + 8 * DAY);
  assert.equal(st.history[v.key].liked, false);
  assert.equal(st.history[v.key].saved, false);
  assert.ok(R.reactionTo(v, { dwell: 30000, expected: 30000, unliked: true }) < R.reactionTo(v, { dwell: 30000, expected: 30000 }));
});

test('"Less Sports": only that topic goes down, the pick by one notch, the video is hidden, and Undo puts it all back', () => {
  const st = learner('sports', 'humor');
  const v = spec(video({ topics: ['sports', 'humor'], ch: 'c1' }));
  R.learn(st, v, { dwell: 20000, expected: 30000 }, NOW);
  const before = JSON.parse(JSON.stringify({ p: st.profile, h: st.history }));
  const ses = R.newSession(NOW);
  const undo = R.beforeVerdict(st, v, { topic: 'sports', session: ses });
  const was = { sports: R.topicWeight(st, 'sports'), humor: R.topicWeight(st, 'humor'), tech: R.topicWeight(st, 'tech') };
  R.learn(st, v, { dwell: 5000, expected: 30000, lessTopic: 'sports' }, NOW, ses);
  assert.ok(R.topicWeight(st, 'sports') < was.tech, 'below a topic you never picked');
  assert.equal(R.topicWeight(st, 'humor'), was.humor);
  assert.equal(st.profile.interests.sports, 0.5);
  assert.deepEqual(st.profile.taste['c:c1'], before.p.taste['c:c1'], 'the channel is not blamed');
  assert.equal(st.profile.formatAffinity.video, before.p.formatAffinity.video);
  assert.equal(R.videoAllowed(st, v.video, NOW), false);
  assert.ok(ses.boost.topic.sports === -1 && !ses.boost.topic.humor, 'hardly any of it in the next few cards');
  undo();
  assert.deepEqual(JSON.parse(JSON.stringify({ p: st.profile, h: st.history })), before);
  assert.equal(R.videoAllowed(st, v.video, NOW), true);
  assert.equal(ses.boost.topic.sports, undefined);
  // Again and again: from "sometimes" to "rarely", and there it stays.
  for (let i = 0; i < 3; i++) R.learn(st, spec(video({ topics: ['sports'] })), { dwell: 5000, lessTopic: 'sports' }, NOW);
  assert.equal(st.profile.interests.sports, 0.15);
  assert.ok(R.topicWeight(st, 'sports') < 0.1);
});

test('muting a channel: only you can do it, nothing else is blamed, and it can be undone in Settings', () => {
  const st = learner('food');
  const v = spec(video({ ch: 'loud' }));
  const other = video({ ch: 'loud' });
  for (let i = 0; i < 60; i++) R.learn(st, spec(video({ ch: 'dull' })), { ...flicked, notInterested: true }, NOW);
  assert.deepEqual(R.mutedChannels(st), [], 'skipping a channel over and over never mutes it for good');
  R.resetTaste(st);
  const w = R.topicWeight(st, 'food');
  R.learn(st, v, { dwell: 4000, expected: 30000, muted: true }, NOW);
  assert.deepEqual(R.mutedChannels(st), ['loud']);
  assert.equal(R.videoAllowed(st, other, NOW), false);
  assert.equal(R.topicWeight(st, 'food'), w);
  R.learn(st, spec(other), loved, NOW);
  assert.deepEqual(R.mutedChannels(st), ['loud'], 'still muted after a card that was already on its way');
  R.unmuteChannel(st, 'loud');
  assert.equal(R.videoAllowed(st, other, NOW), true);
  assert.equal(st.profile.taste['c:loud'], undefined, 'with a clean slate');
});

test('a second look applies only the difference, and a short one takes nothing away', () => {
  const v = spec(video({ ch: 'c1', title: 'Street food' }));
  const straight = learner();
  R.learn(straight, v, loved, NOW);
  const st = learner();
  const e1 = R.learn(st, v, flicked, NOW);
  const e2 = R.learn(st, v, { ...loved, revisit: true, firstE: e1 }, NOW + 1000);
  assert.equal(e2, R.reactionTo(v, loved));
  const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `${what}: ${a} against ${b}`);
  near(st.profile.channelStats.c1.s, straight.profile.channelStats.c1.s, 'channel');
  assert.equal(st.profile.channelStats.c1.n, 1);
  near(st.profile.taste['c:c1'].w, straight.profile.taste['c:c1'].w, 'taste');
  assert.equal(st.profile.taste['c:c1'].n, 1);
  near(st.profile.kw.street, straight.profile.kw.street, 'title word');
  near(st.profile.taste['l:zh'].w, straight.profile.taste['l:zh'].w, 'language');
  const h = st.history[v.key];
  assert.deepEqual([h.n, h.liked, h.done, h.e, h.dwell], [1, true, true, 0.8, 40600]);
  // Back once more for a moment: nothing changes but the time.
  const kept = JSON.stringify(st.profile);
  assert.equal(R.learn(st, v, { dwell: 2000, expected: 30000, revisit: true, firstE: e2 }, NOW + 2000), e2);
  assert.equal(JSON.stringify(st.profile), kept);
  // The like taken back on a second look: that much goes down again.
  assert.equal(R.learn(st, v, { dwell: 2000, expected: 30000, unliked: true, revisit: true, firstE: e2 }, NOW + 3000), 0.8 - 0.35);
  assert.equal(h.liked, false);
  // A learning card flicked past and then answered after all counts as answered.
  const a = learner(), b = learner();
  const q = { type: 'quiz', key: 'q', word: '好' };
  R.learn(a, q, { dwell: 5000, expected: 8000, completed: true }, NOW);
  R.learn(b, q, { dwell: 5000, expected: 8000, completed: true, revisit: true, firstE: R.learn(b, q, flicked, NOW) }, NOW);
  assert.ok(Math.abs(a.profile.learnTaste - b.profile.learnTaste) < 0.001);
});

// ── how long a video rests ──────────────────────────────────────────────────

test('rest times: liked 3 days, so-so 7, flicked away 45; older saves go by the time you spent', () => {
  assert.equal(R.restDays({ e: 0.45 }), 3);
  assert.equal(R.restDays({ e: 0.1 }), 3);
  assert.equal(R.restDays({ e: 0 }), 7);
  assert.equal(R.restDays({ e: -0.29 }), 7);
  assert.equal(R.restDays({ e: -0.3 }), 45);
  assert.equal(R.restDays({ n: 2, dwell: 20000 }), 3);
  assert.equal(R.restDays({ n: 2, dwell: 1500 }), 45, 'flicked past twice before this was kept');
  assert.equal(R.restDays({ n: 0, dwell: 0 }), 3);
});

test('the pool: never-seen videos first, then rested ones, always marked as a re-run, skipped ones not for weeks', evenly(() => {
  const st = learner('food');
  const ses = R.newSession(NOW);
  const good = video(), soso = video(), bad = video(), fresh = video();
  R.learn(st, spec(good), loved, NOW);
  R.learn(st, spec(soso), { dwell: 7000, expected: 40000 }, NOW);
  R.learn(st, spec(bad), flicked, NOW);
  const pool = (days, vids = [good, soso, bad], s = ses) => { const p = R.videoPool(st, s, vids, NOW + days * DAY); return [p.pool.map((v) => ({ [good.id]: 'good', [soso.id]: 'soso', [bad.id]: 'bad', [fresh.id]: 'fresh' }[v.id])).join(' '), p.rerun, p.fresh]; };
  assert.deepEqual(pool(4, [good, soso, bad, fresh]), ['fresh', false, 2], 'a new one goes first');
  assert.deepEqual(pool(4), ['good', true, 1]);
  assert.deepEqual(pool(8), ['good soso', true, 2]);
  assert.deepEqual(pool(44), ['good soso', true, 2]);
  assert.deepEqual(pool(46), ['good soso bad', true, 3]);
  const card = R.videoCard(st, ses, [good, soso, bad], NOW + 4 * DAY);
  assert.equal(card.rerun, true);
  assert.match(card.why, /^🔁 Watch it again/);
  assert.equal(R.videoCard(st, ses, [good, fresh], NOW + 4 * DAY).rerun, undefined);
}));

test('everything resting: favourites come back after a night, never as the first card and never two in a row', evenly(() => {
  const st = learner('food');
  const many = Array.from({ length: 30 }, () => video());
  many.forEach((v, i) => R.learn(st, spec(v), i % 3 ? loved : flicked, NOW));
  const ses = R.newSession(NOW);
  const at = (hours, s = ses, vids = many) => R.videoPool(st, s, vids, NOW + hours * HOUR);
  assert.equal(at(21).pool.length, 0, 'a visit does not open with one');
  ses.types.push('reel');
  ses.count = 1;
  assert.equal(at(5).pool.length, 0, 'not on the same day');
  const next = at(21);
  assert.equal(next.pool.length, 20, 'the ones you liked, not the ones you flicked past');
  assert.equal(next.rerun, true);
  assert.equal(next.fresh, 0);
  ses.lastRerun = ses.count = 2; // one was just planned
  assert.equal(at(21).pool.length, 0);
  ses.count = 3; // something else came in between
  assert.equal(at(21).pool.length, 20);
  // Hardly any videos yet: the same day is fine, or there would be nothing to watch.
  assert.equal(at(5, ses, many.slice(0, 6)).pool.length, 4);
  // The ones lined up and still waiting their turn count too: with 20 of those on top, it isn't "hardly any".
  for (const v of many.slice(6, 26)) R.lineUp(st, ses, v.id);
  assert.equal(at(5, ses, many.slice(0, 26)).pool.length, 0);
  assert.equal(at(21, ses, many.slice(0, 26)).pool.length, 4, 'and they are left out of the pool');
}));

// ── level ───────────────────────────────────────────────────────────────────

test('level match: easier wins all the way through the range real videos have, whatever the language', evenly(() => {
  const st = learner('food');
  const fits = [0.76, 0.62, 0.36].map((c) => R.levelFit(st, c));
  assert.ok(fits[0] > fits[1] + 0.15 && fits[1] > fits[2] + 0.15, fits.join(' '));
  assert.ok(R.levelFit(st, 0.99) < R.levelFit(st, 0.9), 'far too easy is no match either');
  st.settings.challenge = 'stretch';
  assert.ok(R.levelFit(st, 0.62) > fits[1], 'Settings → Challenge still moves it');
  const lv = [20, 8, 6, 6];
  const of = (l, kind) => R.scoreVideo(st, video({ channel: { kind }, subInfo: { l, n: 40, lv, w: '' } }), R.newSession(NOW), NOW).fit;
  assert.equal(of('zh', 'native'), of('en', 'english'));
}));

test('"Right at your level" compares with the other videos that could come now', evenly(() => {
  const st = learner('food');
  const withKnown = (n, l = 'zh') => video({ subInfo: { l, n: 40, lv: [n, 0, 0, 40 - n], w: '' } });
  const why = (easy, others) => { R.setRandom(() => 0); return R.videoCard(st, R.newSession(NOW), [easy, ...others], NOW).why; };
  const hard = () => Array.from({ length: 11 }, () => withKnown(18));
  assert.match(why(withKnown(28), hard()), /Right at your level/);
  assert.doesNotMatch(why(withKnown(28), hard().slice(0, 3)), /Right at your level/, 'too few to compare with');
  assert.doesNotMatch(why(withKnown(28), Array.from({ length: 11 }, () => withKnown(28))), /Right at your level/, 'all the same');
  assert.doesNotMatch(why(withKnown(19), Array.from({ length: 11 }, () => withKnown(4))), /Right at your level/, 'the easiest of a hard lot is still hard');
  assert.doesNotMatch(why(withKnown(28, 'en'), hard()), /Right at your level/);
}));

// ── review words in videos ──────────────────────────────────────────────────

const due = (st, zh, extra = {}) => { st.words[zh] = { s: K.LEARNING, iv: 1, due: NOW - HOUR, ease: 2.5, reps: 0, lapses: 0, seen: 1, pass: 0, looks: 0, last: NOW - DAY, first: NOW - DAY, ...extra }; };

test('review words in a video: only ones you answered, tapped lately or starred', () => {
  const st = learner();
  due(st, '热闹', { reps: 2 });
  due(st, '船', { looks: 1, last: NOW - 3 * DAY });
  due(st, '方式', { looks: 1, last: NOW - 40 * DAY });
  due(st, '噪音', { looks: 1, last: NOW - DAY }); // seen yesterday, but tapped long ago:
  st.lex['噪音'] = { py: '', g: '', t: NOW - 40 * DAY };
  due(st, '保护', { looks: 1, last: NOW - 40 * DAY });
  st.starred['保护'] = { t: NOW - 40 * DAY, last: NOW - 40 * DAY, py: '', g: '', m: [] };
  due(st, '时代', { reps: 3, parked: true });
  due(st, '回来', { reps: 3, due: NOW + 5 * DAY });
  const v = video({ subInfo: { l: 'zh', n: 40, lv: [20, 10, 5, 5], w: '热闹 船 方式 噪音 保护 时代 回来 没学' } });
  assert.deepEqual(R.reviewWordsIn(st, v, NOW), ['保护', '热闹', '船'], 'the starred one first');
  assert.deepEqual(R.reviewWordsIn(st, video({ subInfo: { l: 'zh', n: 40, lv: [1, 1, 1, 1] } }), NOW), [], 'an entry without a list');
});

test('a video with your review words comes first, a starred one counts for more, and the chip names a word', evenly(() => {
  const st = learner('food');
  const saying = (w) => video({ subInfo: { l: 'zh', n: 40, lv: [20, 10, 5, 5], w } });
  due(st, '热闹', { reps: 1 });
  due(st, '方式', { reps: 1 });
  const [none, one, two] = [saying('船'), saying('热闹 船'), saying('热闹 方式')].map((v) => score(st, v));
  assert.ok(two > one && one > none + 0.3, `${none} ${one} ${two}`);
  st.starred['方式'] = { t: NOW, last: NOW, py: '', g: '', m: [] };
  assert.ok(score(st, saying('方式')) > score(st, saying('热闹')));
  const why = (w) => R.videoCard(st, R.newSession(NOW), [saying(w)], NOW).why;
  assert.equal(why('热闹'), '🔁 Has your word 热闹');
  assert.equal(why('热闹 船 方式'), '🔁 Has your word 方式 and 1 more');
}));

test('the index lists the words worth reviewing: no names, no HSK 1 words, HSK 2-3 before the rest, 80 at most', () => {
  const cue = (line) => [0, 2, line, ''];
  const rare = Array.from({ length: 90 }, (_, i) => `噪${String.fromCharCode(0x4e00 + 40 * i)}[zào yīn]`).join(' ');
  const s = statsFor([cue(`我[wǒ] 的[de] 沃尔玛[Wò ěr mǎ|@Walmart] 惊讶[jīng yà] 惊讶[jīng yà]`), cue(rare), cue('突然[tū rán]')]);
  const w = s.w.split(' ');
  assert.equal(w.length, 80);
  assert.equal(w[0], '突然', 'an HSK 3 word said once is kept, ahead of ninety others');
  assert.equal(w[1], '惊讶', 'then the most frequent');
  assert.ok(!w.includes('我') && !w.includes('的') && !w.includes('沃尔玛'));
  assert.equal(s.n, 96);
  assert.equal(s.lv.reduce((a, b) => a + b), 96);
});

test('restat: word lists made by an older version are worked out again, in the file and the index, once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shuashua-restat-'));
  try {
    const cues = Array.from({ length: 5 }, (_, i) => [i * 3, i * 3 + 2, '我们[wǒ men] 突然[tū rán] 惊讶[jīng yà] 了[le]', 'Suddenly']);
    const { n, lv, w } = statsFor(cues);
    assert.equal(w, '突然 惊讶');
    const old = { n, lv, w: '我们 了 突然' };
    const rec = (vid, stats, extra = {}) => ({ v: 2, vid, lang: 'zh', src: 'gen', stats, cues, ...extra });
    await fs.writeFile(path.join(dir, 'aaaaaaaaaaa.json'), JSON.stringify(rec('aaaaaaaaaaa', old, { win: [0, 20] })));
    await fs.writeFile(path.join(dir, 'bbbbbbbbbbb.json'), JSON.stringify(rec('bbbbbbbbbbb', { n, lv, w })));
    await fs.writeFile(path.join(dir, 'ccccccccccc.json'), JSON.stringify(rec('ccccccccccc', old)));
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ v: 3, none: { ddddddddddd: 1 }, videos: { aaaaaaaaaaa: { l: 'zh', ...old, win: [0, 20], opus: 1 }, bbbbbbbbbbb: { l: 'zh', n, lv, w }, ccccccccccc: { l: 'zh', ...old } } }));
    const store = await new SubsStore(dir).load();
    const untouched = await fs.readFile(path.join(dir, 'bbbbbbbbbbb.json'), 'utf8');
    assert.equal(await store.restat({ skip: (id) => id === 'ccccccccccc' }), 1, 'a video being made right now is left alone');
    await store.save();
    const read = async (f) => JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
    const index = await read('index.json');
    assert.deepEqual(index.videos.aaaaaaaaaaa, { l: 'zh', n, lv, w, win: [0, 20], opus: 1 }, 'everything else in the entry stays');
    const file = await read('aaaaaaaaaaa.json');
    assert.deepEqual(file.stats, { n, lv, w }, 'the file says the same as the index (npm run validate checks that)');
    assert.deepEqual(file.cues, cues);
    assert.equal(await fs.readFile(path.join(dir, 'bbbbbbbbbbb.json'), 'utf8'), untouched);
    assert.equal(index.videos.ccccccccccc.w, old.w);
    assert.equal(await store.restat(), 1);
    assert.equal(await store.restat(), 0, 'nothing left to do');
    assert.equal(await new SubsStore(dir, { readOnly: true }).restat(), 0);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ── the PC's wish list ──────────────────────────────────────────────────────

const byVid = new Map(library.map((v) => [v.vid, v]));
const zhPart = (ids, from = byVid) => ids.filter((id) => R.isMandarin(from.get(id))).length / ids.length;

test('wish list: a third in Mandarin to start with, the channels take turns, long videos count as their best bit', evenly(() => {
  const st = learner('food', 'gaming');
  const { all } = withSubtitles(20);
  const ids = R.wishList(st, all, 120, NOW);
  assert.equal(ids.length, 120);
  assert.ok(zhPart(ids) >= 0.3 && zhPart(ids) <= 0.45, `${zhPart(ids)} Mandarin`);
  assert.ok(zhPart(ids.slice(0, 10)) >= 0.3, 'from the start of the list, not only at its end');
  const top = {};
  for (const id of ids.slice(0, 10)) top[byVid.get(id).ch] = (top[byVid.get(id).ch] || 0) + 1;
  assert.ok(Math.max(...Object.values(top)) <= 3, JSON.stringify(top));
  // A channel you love still can't fill the first ten.
  for (let i = 0; i < 12; i++) R.learn(st, spec(video({ ch: 'mrbeast', topics: ['humor'], channel: { kind: 'english' } })), loved, NOW);
  const chans = R.wishList(st, [...Array.from({ length: 20 }, () => video({ ch: 'mrbeast', subInfo: undefined })), ...Array.from({ length: 20 }, () => video({ subInfo: undefined, topics: ['music'] }))], 20, NOW);
  assert.equal(chans.length, 20);
  // 40 minutes long, of which one minute gets subtitles: it can compete with other full-length videos.
  const long = video({ dur: 2400, short: false, subInfo: undefined });
  const brief = video({ dur: 140, short: false, subInfo: undefined });
  assert.equal(score(st, long), score(st, brief));
  assert.ok(R.scoreVideo(st, video({ dur: 2400, short: false }), R.newSession(NOW), NOW).score < R.scoreVideo(st, video({ dur: 140, short: false }), R.newSession(NOW), NOW).score, 'one that plays whole is judged by its real length');
}));

test('wish list: how much Mandarin is up to you, or follows how such videos go over', evenly(() => {
  const st = learner('food');
  const { all } = withSubtitles(20);
  const part = () => zhPart(R.wishList(st, all, 60, NOW));
  for (const [set, want] of [['some', 0.2], ['third', 0.33], ['half', 0.5]]) {
    st.settings.zhShare = set;
    assert.ok(part() >= want - 0.03, `${set}: ${part()}`);
  }
  assert.ok(part() > 0.45);
  st.settings.zhShare = 'auto';
  assert.equal(R.zhShare(st), 1 / 3);
  const watch = (n, zh, how) => { for (let i = 0; i < n; i++) R.learn(st, spec(video({ topics: ['tech'], channel: { kind: zh ? 'native' : 'english' }, subInfo: { l: zh ? 'zh' : 'en', n: 40, lv: [20, 10, 5, 5], w: '' } })), how, NOW); };
  watch(7, true, loved);
  watch(9, false, flicked);
  assert.equal(R.zhShare(st), 1 / 3, 'too early to tell');
  watch(3, true, loved);
  assert.ok(R.zhShare(st) > 0.5 && R.zhShare(st) <= 0.6);
  watch(40, true, flicked);
  watch(40, false, loved);
  assert.equal(R.zhShare(st), 0.2, 'never none at all');
  // Nothing in Mandarin left to ask for: the list is full anyway.
  const english = Array.from({ length: 80 }, (_, i) => video({ ch: `e${i % 20}`, channel: { kind: 'english' }, subInfo: undefined }));
  assert.equal(R.wishList(st, english, 60, NOW).length, 60);
}));

test('wish list: a channel whose videos were easy for you so far goes ahead of a hard one', evenly(() => {
  const st = learner('food');
  const made = (ch, known) => video({ ch, subInfo: { l: 'zh', n: 40, lv: [known, 0, 0, 40 - known], w: '' } });
  const wanted = { easy: video({ vid: 'easy0000001', ch: 'easy', subInfo: undefined }), hard: video({ vid: 'hard0000001', ch: 'hard', subInfo: undefined }) };
  const all = [made('easy', 32), made('easy', 30), made('hard', 10), made('hard', 12), wanted.hard, wanted.easy];
  assert.deepEqual(R.wishList(st, all, 2, NOW), ['easy0000001', 'hard0000001']);
}));

// ── the feed: second looks, "less of this", saved videos ────────────────────

/** A real Feed over stand-in cards (feed.make), with the time on each card set by hand (feed.time). */
function realFeed(st, vids = [], over = {}) {
  const app = { state: st, session: R.newSession(), store: { saveSoon() {} }, tts: { cancel() {}, prefetch() {} }, videos: vids, baseVideos: vids, customItems: [], pictures: [], videoSupply: () => ({ waiting: true }), bus: new EventTarget(), ...over };
  const root = new FEl('main');
  fakeDocument.body.replaceChildren(root);
  const feed = new Feed(app, root);
  app.feed = feed;
  feed.make = (s) => {
    const { el, card } = shell(app, s, {});
    Object.assign(card, { expected: 30000, activate() { card.playing = true; }, deactivate() { card.playing = false; } });
    if (s.video) Object.assign(card, { seenLines: [], seenWords: new Set() });
    standardRail(app, card);
    el.offsetTop = 0;
    return card;
  };
  feed.time = 0;
  feed.dwell = () => feed.time;
  feed.noteWildReviews = () => {};
  /** On to card i after `ms` on this one. */
  feed.go = (i, ms) => { feed.time = ms; feed.setActive(i); feed.time = 0; };
  feed.stop = () => { clearTimeout(feed.warmTimer); clearTimeout(feed.trimTimer); };
  return { feed, app };
}
/** The sheet that is open (one that just closed is still sliding away). */
const menu = () => fakeDocument.body.querySelectorAll('.sheet-panel').at(-1);
const button = (el, name) => el.querySelectorAll('button').find((b) => (b.getAttribute('aria-label') || b.textContent).includes(name));

test('swiping back to a card you flicked past: watching and liking it counts after all', () => {
  R.setRandom(dice(3));
  const st = learner('food');
  const { feed } = realFeed(st, Array.from({ length: 20 }, () => video()));
  feed.start();
  const card = feed.cards[0];
  const { id, ch } = card.spec.video;
  feed.go(1, 600);
  assert.ok(st.profile.channelStats[ch].s < 0);
  const cards = Object.values(st.daily)[0]?.cards || 0;
  feed.go(0, 5000); // back to it
  card.seenLines.push({ start: 0, end: 3, tokens: parseLine('火锅[huǒ guō]') });
  card.seenWords.add('火锅');
  card.like();
  feed.go(1, 60000);
  const h = st.history[id];
  assert.equal(h.liked, true);
  assert.equal(h.n, 1, 'one viewing, not two');
  assert.ok(st.profile.channelStats[ch].s > 0, `channel ${st.profile.channelStats[ch].s}`);
  const day = Object.values(st.daily)[0];
  assert.equal(day.ms, 65000, 'the minutes count (the flick does not)');
  assert.equal(day.cards, cards + 2, 'the card you were on, and this one');
  assert.equal(st.words['火锅'].pass, 1);
  // Passing by once more: nothing is learned twice, and its words don't count as read again.
  const kept = JSON.stringify(st.profile);
  feed.go(0, 0);
  assert.deepEqual(card.seenLines, []);
  feed.go(1, 500);
  assert.equal(JSON.stringify(st.profile.channelStats[ch]), JSON.stringify(JSON.parse(kept).channelStats[ch]));
  assert.equal(st.words['火锅'].pass, 1);
  // Taking the like back there counts too, once.
  feed.go(0, 5000);
  click(button(card.el, 'Like'));
  feed.go(1, 3000);
  assert.equal(h.liked, false);
  const after = h.e;
  feed.go(0, 5000);
  feed.go(1, 3000);
  assert.equal(h.e, after);
  feed.stop();
  R.setRandom(Math.random);
});

test('⋯ → "Less Sports" and "Mute": the cards already lined up follow at once, and Undo takes it back', () => {
  R.setRandom(dice(11));
  const st = learner('sports');
  const sporty = Array.from({ length: 14 }, (_, i) => video({ topics: ['sports'], ch: `s${i % 2}`, channel: { name: `Sporty ${i % 2}`, kind: 'native' } }));
  const others = Array.from({ length: 14 }, () => video({ topics: ['music'] }));
  const { feed, app } = realFeed(st, [...sporty, ...others]);
  feed.start();
  const sportsAhead = () => feed.cards.slice(feed.active + 1).filter((c) => c.spec.video?.topics.includes('sports')).length;
  assert.ok(sportsAhead() >= 2, 'sports is lined up');
  const card = feed.current;
  const first = card.spec.video;
  assert.ok(first.topics.includes('sports'));
  moreMenu(app, card);
  feed.time = 4000;
  click(button(menu(), 'Less 🏀'));
  assert.equal(sportsAhead(), 0, 'gone from the next cards, the very next one too');
  assert.equal(R.videoAllowed(st, first), false);
  assert.equal(app.session.count, feed.cards.length, 'the pacing did not drift: only the cards that are there count');
  const toast = fakeDocument.body.querySelector('.toast');
  assert.match(toast.textContent, /less Sports/);
  click(button(toast, 'Undo'));
  assert.equal(st.profile.interests.sports, 1);
  assert.equal(R.videoAllowed(st, first), true);
  // Mute a channel: none of it is left ahead of you.
  feed.go(1, 3000);
  const at = feed.cards.findIndex((c, i) => i >= feed.active && c.spec.video?.ch.startsWith('s'));
  if (at !== feed.active) feed.go(at, 3000);
  const ch = feed.current.spec.video.ch;
  moreMenu(app, feed.current);
  click(button(menu(), 'Mute Sporty'));
  assert.deepEqual(R.mutedChannels(st), [ch]);
  assert.ok(!feed.cards.slice(feed.active + 1).some((c) => c.spec.video?.ch === ch));
  feed.stop();
  R.setRandom(Math.random);
});

test('swiping back to a card and choosing "less" there counts too, and liking it after all brings it back', () => {
  R.setRandom(dice(3));
  const st = learner('food');
  const { feed } = realFeed(st, Array.from({ length: 20 }, () => video()));
  feed.start();
  const card = feed.current;
  feed.go(1, 600);
  feed.go(0, 5000);
  feed.dismiss(card, { lessTopic: 'food' });
  assert.equal(R.videoAllowed(st, card.spec.video), false);
  assert.equal(st.history[card.spec.key].n, 1);
  feed.go(1, 0);
  feed.go(0, 5000);
  card.like();
  feed.go(1, 20000);
  assert.equal(R.videoAllowed(st, card.spec.video), true);
  assert.equal(st.history[card.spec.key].liked, true);
  feed.stop();
  R.setRandom(Math.random);
});

test('the heart and the bookmark: last week\'s like shows but is no new like; no Save on a card that can\'t be saved', () => {
  const st = learner();
  const v = video();
  st.history[v.id] = { n: 1, last: 1, dwell: 9000, liked: true };
  st.saved = [v.id];
  const app = { state: st, store: { saveSoon() {} }, customItems: [] };
  const rail = (s) => { const { card } = shell(app, s, {}); standardRail(app, card); return card; };
  const card = rail(spec(v));
  const [like, save] = [button(card.el, 'Like'), button(card.el, 'Save')];
  assert.equal(like.getAttribute('aria-pressed'), 'true');
  assert.equal(save.getAttribute('aria-pressed'), 'true');
  assert.deepEqual([card.signals.liked, card.signals.saved], [false, false]);
  click(like);
  assert.equal(like.getAttribute('aria-pressed'), 'false');
  assert.deepEqual([card.signals.liked, card.signals.unliked], [false, true]);
  click(save);
  assert.deepEqual([st.saved, card.signals.unsaved], [[], true]);
  click(save);
  assert.deepEqual([st.saved, card.signals.saved, card.signals.unsaved], [[v.id], true, false]);
  // Liked by accident and taken back on the same card: as if nothing happened.
  const other = rail(spec(video()));
  other.like();
  click(button(other.el, 'Like'));
  assert.deepEqual([other.signals.liked, other.signals.unliked], [false, false]);
  const clip = items.find((i) => i.type === 'clip');
  assert.ok(button(rail({ type: 'clip', item: clip }).el, 'Save'));
  for (const s of [{ type: 'quiz', word: '好' }, { type: 'picture', word: '猫', item: { id: 'pic:猫', topics: ['animals'] } }, { type: 'supply' }]) assert.equal(button(rail(s).el, 'Save'), undefined, s.type);
});

test('playNow: a saved video comes right after the card you are on, stays through a new plan, and does not count as new', () => {
  R.setRandom(dice(5));
  const st = learner('food');
  const vids = Array.from({ length: 20 }, () => video());
  const { feed, app } = realFeed(st, vids);
  feed.start();
  const again = (v) => ({ key: `again:${v.id}:1`, type: 'video', video: v, why: '🔖 From your saved' });
  // The app had only just started: the first video hasn't had its turn, so it stays next in line and nothing is held against it.
  const opened = feed.current;
  const old = video();
  st.history[old.id] = { n: 1, last: Date.now() - 20 * DAY, dwell: 9000, e: 0.45 };
  feed.time = 5;
  feed.playNow(again(old));
  assert.equal(feed.current.spec.video, old);
  assert.equal(feed.current.playing, true);
  assert.equal(opened.playing, false);
  assert.equal(feed.cards[1], opened);
  assert.equal(st.profile.channelStats, undefined);
  assert.equal(feed.current.rewatch, true, 'its words are no news, however long ago it was');
  // Later on: right after the card you're on, which is learned from as usual.
  feed.go(1, 20000);
  const planned = feed.cards[3].spec.video;
  assert.ok(planned);
  feed.time = 20000;
  feed.playNow(again(planned)); // it happens to be lined up as well
  assert.equal(feed.active, 2);
  assert.equal(feed.cards.filter((c) => c.spec.video?.id === planned.id).length, 1, 'not twice');
  assert.equal(st.history[opened.spec.video.id].n, 1);
  const [here, next] = feed.cards.slice(2);
  feed.refreshUpcoming();
  assert.deepEqual(feed.cards.slice(2, 4), [here, next]);
  assert.ok(app.session.keys.has(planned.id), 'and not planned again this visit');
  const places = feed.cards.map((c) => Number(c.el.getAttribute('aria-posinset')));
  assert.deepEqual(places, places.map((_, i) => i + 1));
  assert.deepEqual(feed.scroller.children, feed.cards.map((c) => c.el), 'the page and the list agree');
  feed.stop();
  R.setRandom(Math.random);
});

test('"more videos on the way" comes at most every couple of hours, also over many short visits', () => {
  const st = learner();
  const { feed } = realFeed(st);
  assert.equal(feed.planContext().waiting, true);
  R.markShown(st, { type: 'supply', key: 's' });
  assert.equal(feed.planContext().waiting, false);
  assert.equal(R.supplyDue(st, Date.now() + 3 * HOUR), true);
});

test('press and hold: the star keeps the line you pressed, even when the video has moved on; the line waits for your finger', () => {
  const clock = installClock();
  try {
    const st = learner();
    const v = video();
    const { feed } = realFeed(st, []);
    const card = feed.make(spec(v));
    feed.insert(card);
    feed.active = 0;
    const tok = parseLine('热闹[rè nao]')[0];
    const w = new FEl('span');
    w.className = 'w';
    w._tok = tok;
    const subs = new FEl('div');
    subs.className = 'vsubs';
    subs.append(w);
    card.el.append(subs);
    const held = [];
    let now = { vid: v.vid.slice(0, 11), start: 3, end: 5, line: '热闹[rè nao]', en: 'Lively', title: 'T' };
    card.holdLine = (on) => held.push(on);
    card.momentFor = () => now;
    fire(w, 'pointerdown', { button: 0, clientX: 5, clientY: 5 });
    assert.deepEqual(held, [true]);
    now = null; // the line changed before the hold was over
    w.remove();
    clock.tick(500);
    assert.deepEqual([st.starred['热闹'].m[0].vid, st.starred['热闹'].m[0].start, st.starred['热闹'].m[0].en], [v.vid, 3, 'Lively']);
    assert.equal(card.signals.stars, 1);
    fire(subs, 'pointerup');
    assert.deepEqual(held, [true, false]);
    // A finger on the line but next to a word holds it too; dragging away lets go.
    fire(subs, 'pointerdown', { button: 0, clientX: 5, clientY: 5 });
    fire(subs, 'pointermove', { clientX: 5, clientY: 50 });
    assert.deepEqual(held, [true, false, true, false]);
    clock.tick(5000);
    feed.stop();
  } finally { clock.restore(); }
});

// ── the Me page and Settings ────────────────────────────────────────────────

test('Me: saved and recently watched videos open in the app; removing one can be undone', () => {
  const st = learner('food');
  const [a, b, c, broken] = [video({ title: 'Noodles' }), video({ title: 'Cats' }), video({ title: 'Trains' }), video({ title: 'Gone' })];
  const story = items.find((i) => i.type === 'clip');
  st.saved = [a.id, story.id, b.id, broken.id];
  st.broken[broken.vid] = { t: Date.now(), code: 150 };
  st.history = { [a.id]: { n: 1, last: Date.now() - 2 * 6e4, dwell: 1 }, [b.id]: { n: 1, last: Date.now() - 6e4, dwell: 1 }, [story.id]: { n: 1, last: Date.now(), dwell: 1 }, [c.id]: { n: 1, last: Date.now() - 9 * DAY, dwell: 1 } };
  const played = [];
  const redrawn = [];
  const app = { state: st, store: { saveSoon() {} }, videos: [a, b, c], baseVideos: [a, b, c, broken], customItems: [], play: (s) => played.push(s), feed: { cards: [{ drawRail: () => redrawn.push(1) }, {}] } };
  const root = new FEl('div');
  renderMe(app, root);
  const panel = (name) => root.querySelectorAll('.panel').find((p) => p.querySelector('h2')?.textContent.startsWith(name));
  const names = (p) => p.querySelectorAll('.saved-row').map((r) => r.children[1].children[0].textContent);
  assert.deepEqual(names(panel('Saved')), ['Noodles', story.titleZh, 'Cats', 'Gone']);
  assert.deepEqual(names(panel('Recently')), ['Cats', 'Noodles', 'Trains'], 'newest first, videos only');
  const rows = panel('Saved').querySelectorAll('.saved-row');
  click(rows[0]);
  click(rows[1]);
  assert.deepEqual(played.map((s) => [s.type, (s.video || s.item).id, s.why]), [['video', a.id, '🔖 From your saved'], ['clip', story.id, '🔖 From your saved']]);
  assert.match(played[0].key, /^again:/);
  // One that can't play here any more opens on YouTube, and says so.
  const opened = [];
  globalThis.window.open = (url) => opened.push(url);
  click(rows[3]);
  assert.equal(played.length, 2);
  assert.match(opened[0], /youtube\.com/);
  assert.match(fakeDocument.body.querySelector('.toast').textContent, /YouTube/);
  // × removes, Undo puts it back where it was.
  click(button(panel('Saved'), `Remove ${story.titleZh}`));
  assert.deepEqual(st.saved, [a.id, b.id, broken.id]);
  assert.equal(st.history[story.id].saved, false);
  assert.equal(names(panel('Saved')).length, 3);
  click(button(fakeDocument.body.querySelector('.toast'), 'Undo'));
  assert.deepEqual(st.saved, [a.id, story.id, b.id, broken.id]);
  assert.equal(names(panel('Saved'))[1], story.titleZh);
  assert.equal(redrawn.length, 2, 'the bookmark on the card in the feed follows');
});

test('Me: what is left of today\'s reviews, long lists folded, and "x ago"', () => {
  const st = learner();
  const vids = Array.from({ length: 30 }, () => video({ title: 'T' }));
  vids.forEach((v, i) => { st.history[v.id] = { n: 1, last: NOW - i * HOUR, dwell: 1, ...(i === 3 ? { notInterested: true } : {}) }; });
  assert.deepEqual(recentVideos(st, new Map(vids.map((v) => [v.id, v]))).map((x) => x.v), vids.filter((_, i) => i !== 3).slice(0, 20));
  const app = { state: st, store: { saveSoon() {} }, videos: vids, baseVideos: vids, customItems: [], feed: null };
  const root = new FEl('div');
  renderMe(app, root);
  assert.match(root.textContent, /Nothing to review today/);
  assert.equal(root.querySelectorAll('.saved-row').length, 6);
  click(button(root, 'Show all 20'));
  assert.equal(root.querySelectorAll('.saved-row').length, 20);
  K.lookup(st, '热闹', Date.now() - DAY);
  K.lookup(st, '船', Date.now() - DAY);
  renderMe(app, root);
  assert.match(root.textContent, /2 words for today/);
  K.grade(st, '船', 2);
  renderMe(app, root);
  assert.match(root.textContent, /1 word done, 1 to go/);
  K.grade(st, '热闹', 2);
  renderMe(app, root);
  assert.match(root.textContent, /Done for today: 2 words/);
  // The tab bar's dot leads here: the way on to what it is about carries the dot too.
  const settings = () => root.querySelectorAll('.btn').find((b) => b.attrs?.href === '#/settings');
  assert.equal(settings().querySelector('.nav-dot'), null);
  app.store.status = { failing: true };
  renderMe(app, root);
  assert.ok(settings().querySelector('.nav-dot'));
  assert.equal(settings().getAttribute('aria-label'), 'Settings, something needs attention');
  const noon = new Date(2026, 11, 20, 15, 0).getTime();
  assert.deepEqual([0, 5 * 6e4, 3 * HOUR, 16 * HOUR, 40 * HOUR, 5 * DAY].map((d) => ago(noon - d, noon)), ['just now', '5 min ago', '3 h ago', 'yesterday', '2 days ago', '5 days ago']);
});

test('Settings: how much Mandarin the PC makes, and a way back for muted channels', () => {
  const mem = new Map();
  const store = createStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) });
  const st = store.state;
  const v = video({ ch: 'loud', channel: { name: 'Loud Kitchen', kind: 'native' } });
  let replanned = 0;
  const app = { state: st, store, applyDisplay() {}, baseVideos: [v], videos: [], customItems: [], tts: { ready: Promise.resolve([]), allFiles: () => [] }, videoSupply: () => ({ ready: 0, made: 0, library: 1 }), feed: { refreshUpcoming() { replanned++; } }, bus: new EventTarget() };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  const clock = installClock(); // (the page refreshes its subtitle status every few seconds)
  try {
    const root = new FEl('div');
    renderSettings(app, root);
    const muted = () => root.querySelectorAll('[role="group"]').find((x) => x.getAttribute('aria-label') === 'Muted channels');
    assert.equal(muted().hidden, true, 'nothing muted: no empty list');
    st.profile.channelAffinity.loud = -1;
    renderSettings(app, root);
    assert.equal(muted().hidden, false);
    click(button(muted(), 'Unmute Loud Kitchen'));
    assert.deepEqual(R.mutedChannels(st), []);
    assert.equal(muted().hidden, true);
    assert.equal(replanned, 1);
    const share = root.querySelectorAll('[role="radiogroup"]').find((x) => x.getAttribute('aria-label') === 'Mandarin-spoken videos');
    assert.equal(share.querySelectorAll('button')[0].getAttribute('aria-checked'), 'true', 'as learned, to start with');
    click(button(share, 'Half'));
    assert.equal(R.zhShare(st), 0.5);
  } finally { clock.restore(); globalThis.fetch = realFetch; }
});

// ── learners whose real taste isn't what they picked ────────────────────────

test('a hidden taste is found within a week: more of what is loved, less of what is not, a fair share of Mandarin', () => {
  const runs = [7, 8, 9, 10, 11, 12].map((seed) => simulatePersona(persona(seed)));
  const inLibrary = runs.reduce((a, r) => a + library.filter((v) => r.joy(v) >= 0.9).length / library.length, 0) / runs.length;
  const late = tasteReport(runs, 4);
  // (Wide limits: the video library changes every day, and these numbers move with it. Before the taste score: 0 of 6.)
  assert.ok(late.foundIt >= 3, `the love they never picked is above the pick they can't stand for ${late.foundIt} of 6`);
  assert.ok(late.loved >= 1.8 * inLibrary, `${late.loved} loved, against ${inLibrary} in the library`);
  assert.ok(late.hated <= 0.1, `${late.hated} hated`);
  assert.ok(late.mandarin >= 0.2, `${late.mandarin} in Mandarin`);
  assert.ok(late.video >= 0.7, `${late.video} videos`);
});

test('no new videos for ten days: what was skipped stays away, every repeat says so, and it is still mostly videos', () => {
  const runs = [1, 2, 3, 4, 5, 6].map((seed) => simulatePersona(persona(seed), { subtitled: 87, grow: 0, days: 10 }));
  const all = tasteReport(runs);
  assert.equal(all.unmarked, 0);
  assert.ok(all.skippedBefore <= 0.05, `${all.skippedBefore} had been skipped at once the time before`);
  assert.ok(all.video >= 0.62, `${all.video} videos`);
  assert.ok(tasteReport(runs, 5).hated < tasteReport(runs.map((r) => ({ ...r, log: r.log.filter((x) => x.day < 2) }))).hated);
});

test('the simulator plans ahead and asks follow-up questions, like the app', () => {
  R.setRandom(dice(2));
  const seen = [];
  simulate({ cards: 120, subtitled: 60, rand: dice(9), onCard: (s) => seen.push(s) });
  R.setRandom(Math.random);
  assert.ok(seen.some((s) => s.qtype === 'context'), 'a question about a video watched before');
});

// ── looking again at what you turned down, or asked to see again ────────────

test('looking back at a card after "Less Food" or "Mute" is no second verdict: only the minutes count', () => {
  for (const said of [{ lessTopic: 'food' }, { muted: true }]) {
    R.setRandom(dice(3));
    const st = learner('food');
    const { feed } = realFeed(st, Array.from({ length: 20 }, () => video({ title: 'Street noodles' })));
    feed.start();
    const card = feed.current;
    feed.time = 4000;
    feed.dismiss(card, said);
    feed.go(1, 0);
    feed.rebuild(0); // (a setting changed meanwhile: the card is made again)
    feed.go(0, 0); // back, to see what it was…
    const kept = JSON.stringify([st.profile, st.history]);
    const before = Object.values(st.daily)[0].ms;
    feed.go(1, 3000); // …and on again
    assert.equal(JSON.stringify([st.profile, st.history]), kept, JSON.stringify(said));
    assert.equal(Object.values(st.daily)[0].ms, before + 3000, 'the minutes count');
    // Saved there after all: that look counts, and so does taking the save back on a later one.
    const again = feed.cards[0];
    feed.go(0, 0);
    click(button(again.el, 'Save'));
    feed.go(1, 20000);
    assert.equal(st.history[card.spec.key].saved, true);
    feed.go(0, 0);
    click(button(again.el, 'Save'));
    feed.go(1, 5000);
    assert.equal(st.history[card.spec.key].saved, false);
    feed.stop();
  }
  // Undone: looking back at it counts as usual again.
  R.setRandom(dice(3));
  const st = learner('food');
  const { feed } = realFeed(st, Array.from({ length: 20 }, () => video()));
  feed.start();
  const card = feed.current;
  feed.time = 4000;
  feed.dismiss(card, { lessTopic: 'food' })();
  feed.go(1, 0);
  feed.go(0, 0);
  feed.go(1, 20000);
  assert.ok(st.profile.channelStats[card.spec.video.ch].s > 0, 'watched: the channel is liked');
  feed.stop();
  R.setRandom(Math.random);
});

test('replaying a saved story: its words are not "read" again, and the level stays', () => {
  R.setRandom(dice(7));
  const st = learner('food');
  const { feed } = realFeed(st, Array.from({ length: 20 }, () => video()));
  feed.start();
  const [seen, unseen] = items.filter((i) => i.type === 'clip' && !i.series && i.words.length >= 4);
  st.history[seen.id] = { n: 1, last: Date.now() - 20 * DAY, dwell: 20000, e: 0.45, done: true };
  const play = (story, n) => {
    feed.time = 5000;
    feed.playNow({ key: `again:${story.id}:${n}`, type: 'clip', item: story, why: '🔖 From your saved' });
    feed.current.signals.completed = true;
    feed.go(feed.active + 1, 30000);
  };
  const passes = (story) => story.words.map((zh) => st.words[zh]?.pass || 0);
  const level = st.profile.level;
  for (let n = 1; n <= 3; n++) play(seen, n);
  assert.deepEqual(passes(seen), seen.words.map(() => 0));
  assert.ok(seen.words.every((zh) => st.words[zh].seen >= 3), 'they were still seen');
  assert.equal(st.profile.level, level);
  // One you never had on screen is read for the first time, as before.
  play(unseen, 1);
  assert.ok(passes(unseen).every((p) => p === 1), passes(unseen).join());
  assert.ok(st.profile.level > level);
  feed.stop();
  R.setRandom(Math.random);
});

// ── speed: every card planned scores every video ───────────────────────────

test('planning a video card asks each video once whether it may be shown, and works your level out once, not per video', evenly(() => {
  const st = learner('food');
  const vids = Array.from({ length: 50 }, () => video({ title: 'alpha bravo delta' }));
  let asked = 0, level = 0;
  const { broken } = st;
  const hsk = st.profile.level;
  Object.defineProperty(st, 'broken', { get: () => { asked++; return broken; } }); // videoAllowed looks here first
  Object.defineProperty(st.profile, 'level', { get: () => { level++; return hsk; } });
  assert.equal(R.nextCard(st, R.newSession(NOW), { videos: vids, now: NOW }).type, 'video');
  assert.equal(asked, vids.length);
  assert.ok(level <= 8, `your level was read ${level} times for ${vids.length} videos`);
  // Title words: the two that count most, for or against; of two that count the same, the one earlier in the title.
  st.profile.kw = { alpha: 0.6, bravo: 0.2, delta: -0.2 };
  assert.equal(R.keywordScore(st, vids[0]), 0.5 * ((0.6 + 0.2) / 2));
  st.profile.kw = { delta: -0.4 };
  assert.equal(R.keywordScore(st, vids[0]), -0.2);
  assert.equal(R.keywordScore(st, video({ title: 'constructor' })), 0, 'no title word is taken for a part of the object');
}));
