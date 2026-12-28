// Simulates long scrolling sessions against the real recommender to sanity-check the mix, and a learner with a hidden
// taste to check that the feed finds it.
//   node tools/tests/simulate.mjs              (a feed with plenty of subtitled videos)
//   node tools/tests/simulate.mjs 7            (only 7 videos have subtitles so far, like early on)
//   node tools/tests/simulate.mjs taste        (6 learners whose real taste differs from what they picked, for a week)
//
// Like the app, the feed only ever sees videos that have ShuaShua's own subtitles (hasSubs): the
// library is the same ~3000 videos, but just `subtitled` of them are given a subtitle entry. Leave
// `subtitled` out and every library video counts as subtitled (the original behaviour of this file).
// Cards are planned a few ahead, as in the app, so what you do on one only changes the feed a few cards later; and
// moving on from a card runs the feed's own code (js/feed.js learnFrom): learning, subtitle words, follow-up questions.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultState } from '../../js/store.js';
import * as R from '../../js/recommender.js';
import * as K from '../../js/knowledge.js';
import { Feed } from '../../js/feed.js';
import { items, wordLevel, TOPICS } from '../../js/content.js';
import { hasSubs } from '../../js/subs.js';

const HOUR = 36e5;
const DAY = 864e5;
const AHEAD = 4; //  cards planned at a time, …
const REFILL = 3; // …when this many are left (js/feed.js)

/** Repeatable dice. */
export function dice(seed) {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const db = JSON.parse(await fs.readFile(new URL('../../data/youtube.json', import.meta.url), 'utf8'));
export const library = db.videos.map((v) => ({ id: `yt:${v.id}`, vid: v.id, title: v.t, ch: v.ch, channel: db.channels[v.ch], short: v.short, dur: v.dur, level: v.lvl, topics: v.topics, pub: v.pub || v.pubApprox || null }));

/**
 * Something for a simulated video to say: ten lines borrowed from the lessons, always the same ones for the same video
 * (real words with their pinyin, without depending on which subtitles have been made on this PC).
 */
const LINES = items.flatMap((i) => i.lines).filter((l) => l.tokens.some((t) => t.t === 'w'));
const said = new Map();
export function linesOf(v) {
  if (!said.has(v.id)) {
    const roll = dice([...v.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7));
    said.set(v.id, Array.from({ length: 10 }, (_, i) => ({ start: i * 3, end: i * 3 + 2.8, tokens: LINES[Math.floor(roll() * LINES.length)].tokens, en: '' })));
  }
  return said.get(v.id);
}
const wordsOf = (lines) => [...new Set(lines.flatMap((l) => l.tokens).filter((t) => t.t === 'w' && !t.name).map((t) => t.zh))];

/**
 * The library with `n` videos given a subtitle entry, spread over different channels (every
 * `n`-th video, shorts first), the way index.json lists them. → { all, feed }: the whole library and
 * what the feed can use (hasSubs).
 */
export function withSubtitles(n = Infinity, { kinds = null } = {}) {
  const all = library.map((v) => ({ ...v }));
  if (Number.isFinite(n)) {
    const picks = new Set();
    const byCh = new Map();
    for (const v of all) {
      if (!v.short || (kinds && !kinds.includes(v.channel.kind))) continue;
      if (!byCh.has(v.ch)) byCh.set(v.ch, []);
      byCh.get(v.ch).push(v);
    }
    const chans = [...byCh.values()];
    for (let round = 0; picks.size < n && chans.some((c) => c[round]); round++) for (const c of chans) if (c[round] && picks.size < n) picks.add(c[round].id);
    for (const v of all) if (picks.has(v.id)) v.subInfo = subInfoFor(v);
  } else for (const v of all) v.subInfo = subInfoFor(v);
  return { all, feed: all.filter(hasSubs) };
}
const subInfoFor = (v) => ({ l: v.channel.kind === 'native' || v.channel.kind === 'learner' ? 'zh' : 'en', n: 60, lv: [26, 14, 10, 10], w: wordsOf(linesOf(v)).filter((zh) => wordLevel(zh) > 1).join(' ') });

/** The part of the feed that learns from a card, without a browser around it. */
function headlessFeed(state, session) {
  const feed = Object.create(Feed.prototype);
  return Object.assign(feed, { app: { state, session, store: { saveSoon() {} } }, noteWildReviews() {} });
}

/**
 * react(spec, { st, now }) → { dwell, expected, liked, … }: how the learner treats a card (default: watches most things,
 * likes some). visitsPerDay: that many visits spread over each day; otherwise one every gapHours.
 * onVisit(n, { st, now, all, feed }): before each visit (the PC may have made new subtitles: push them to `feed`).
 * keptOpen: the app is never reloaded between visits, so one session (and the cards lined up in it) goes on for days.
 */
export function simulate({
  interests = ['food', 'gaming', 'music'], cards = 200, likes = () => 0.5, style = 'scroll', order = null,
  subtitled = Infinity, kinds = null, settings = {}, state = null, rand = Math.random,
  sessionEvery = 40, gapHours = 20, visitsPerDay = 0, keptOpen = false, now: start = Date.now(), specs = null, onCard = null, onVisit = null, react = null,
} = {}) {
  const st = state || defaultState();
  st.onboarded = true;
  st.settings.feedStyle = style;
  Object.assign(st.settings, settings);
  for (const t of Object.keys(TOPICS)) st.profile.interests[t] = interests.includes(t) ? 1 : t === 'daily' || t === 'language' ? 0.5 : 0.25;
  const { all, feed } = withSubtitles(subtitled, { kinds });
  react ||= (spec) => {
    const liked = rand() < likes(spec.item?.topics || spec.video?.topics || []);
    const dwell = liked ? 20000 : rand() < 0.3 ? 900 : 9000;
    return { dwell, expected: 12000, completed: dwell > 8000, liked };
  };
  let now = start;
  let session = null;
  let ui = null;
  let planned = [];
  const types = {};
  const topicCount = {};
  const seenIds = new Map();
  for (let i = 0; i < cards; i++) {
    const visit = Math.floor(i / sessionEvery);
    if (i % sessionEvery === 0) { // a new visit: what was planned and never reached is gone
      if (visitsPerDay) now = start + Math.floor(visit / visitsPerDay) * DAY + (visit % visitsPerDay) * (12 / visitsPerDay) * HOUR;
      else if (i) now += gapHours * HOUR;
      onVisit?.(visit, { st, now, all, feed });
      if (!keptOpen || !session) {
        session = R.newSession(now);
        ui = headlessFeed(st, session);
        planned = [];
      }
    }
    if (planned.length < REFILL + 1) {
      for (let k = 0; k < AHEAD; k++) {
        const waiting = R.supplyDue(st, now) && all.some((v) => !v.subInfo); // the PC still has videos to make subtitles for
        const next = R.nextCard(st, session, { videos: feed, now, waiting });
        if (next) planned.push(next);
      }
    }
    const spec = planned.shift();
    if (!spec) throw new Error(`no card at ${i}`);
    types[spec.type] = (types[spec.type] || 0) + 1;
    order?.push(spec.type);
    const id = spec.video?.id || spec.item?.id;
    specs?.push({ type: spec.type, id: id || spec.key, rerun: Boolean(spec.rerun), session: visit, at: now, index: i });
    const before = st.history[R.historyId(spec)];
    const card = { spec, looked: new Set(), shownAt: now, rewatch: Boolean(before && now - before.last < R.FRESH_AFTER_DAYS * DAY) };
    R.markShown(st, spec, now);
    R.followUpShown(st, spec);
    for (const t of spec.item?.topics || spec.video?.topics || []) topicCount[t] = (topicCount[t] || 0) + 1;
    if (id) seenIds.set(id, (seenIds.get(id) || 0) + 1);
    // fake user: treats the card some way, looks up a word now and then, answers quizzes mostly right
    const { dwell, expected, ...signals } = react(spec, { st, now, before });
    Object.assign(card, { signals: { lookups: 0, replays: 0, ...signals }, expected });
    if (spec.video) {
      card.seenLines = linesOf(spec.video).slice(0, Math.ceil((10 * Math.min(dwell, expected)) / expected));
      card.seenWords = new Set(wordsOf(card.seenLines));
    }
    const words = spec.item?.words || [...(card.seenWords || [])].filter((zh) => wordLevel(zh) > 2);
    if (words.length && dwell > 5000 && rand() < 0.3) { K.lookup(st, words[0], now); card.looked.add(words[0]); card.signals.lookups++; }
    if (spec.type === 'quiz' || spec.type === 'review') K.grade(st, spec.word, rand() < 0.8 ? 2 : 0, now);
    ui.learnFrom(card, dwell, null, now);
    onCard?.(spec, { st, session, now, card, dwell });
    now += dwell + 500;
  }
  return { st, types, topicCount, maxRepeat: Math.max(...seenIds.values()), uniqueItems: seenIds.size, all, feed, seenIds };
}

// ── a learner with a hidden taste ───────────────────────────────────────────
const COMMON = ['food', 'travel', 'gaming', 'movies', 'sports', 'tech', 'culture', 'animals', 'science', 'humor'];

/**
 * What a learner says they like in setup, and what they really like: one pick is right, one they can't stand after all,
 * and one love they never picked. Plus two channels they can't get enough of.
 */
export function persona(seed) {
  const roll = dice(seed * 7919 + 13);
  const draw = (from) => from.splice(Math.floor(roll() * from.length), 1)[0];
  const topics = [...COMMON];
  const chans = Object.keys(db.channels).filter((c) => db.channels[c].kind !== 'learner' && library.some((v) => v.ch === c));
  const [right, wrong, soso, secret] = Array.from({ length: 4 }, () => draw(topics));
  return { seed, picks: [right, wrong, soso], loves: [right, secret], hates: [wrong], channels: [draw(chans), draw(chans)] };
}

/**
 * That learner, for a number of days. The PC makes `grow` new videos a day from the app's wish list. → { log, st, … }:
 * one row per card shown ({ day, type, id, ch, zh, loved, hated, skipped, wasSkipped, rerun, seen }).
 */
export function simulatePersona(who, { days = 7, visitsPerDay = 2, swipes = 18, subtitled = 60, grow = 20, settings = {} } = {}) {
  const roll = dice(who.seed * 101 + 3);
  const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const quirk = new Map(); // some videos are just better (or worse) than their topic and channel
  const own = dice(who.seed * 977 + 5);
  for (const v of library) quirk.set(v.id, 0.5 * gauss(own));
  /** How much this learner enjoys a video (about -1.5 … 2). */
  const joy = (v) => 0.15 + (v.topics.some((t) => who.loves.includes(t)) ? 0.75 : 0) - (v.topics.some((t) => who.hates.includes(t)) ? 1 : 0)
    + (who.channels.includes(v.ch) ? 0.9 : 0) + quirk.get(v.id);
  const log = [];
  const last = new Map(); // video → was it skipped at once the last time?
  let row = null;
  const react = (spec, { before }) => {
    const v = spec.video;
    if (!v) { row = null; const took = roll() < 0.8; return { dwell: took ? 8000 : 900, expected: 8000, completed: took }; }
    const u = joy(v);
    const share = 0.5 + 0.42 * u + 0.2 * gauss(roll) - (before ? 0.2 : 0); // how much of it they watch
    const skipped = share < 0.12;
    const expected = v.short ? 30000 : 75000;
    row = { loved: u >= 0.9, hated: u < -0.4, skipped, wasSkipped: last.get(v.id) || false, seen: Boolean(before) };
    last.set(v.id, skipped);
    return { dwell: skipped ? 700 + 1500 * roll() : share * expected, expected, completed: share >= 0.95, replays: Math.max(0, Math.floor(share - 0.05)), liked: u > 0.9 && roll() < 0.3 };
  };
  const onVisit = (n, { st, now, all, feed }) => {
    if (!n || n % visitsPerDay) return;
    const byVid = new Map(all.map((v) => [v.vid, v]));
    for (const vid of R.wishList(st, all, 120, now).slice(0, grow)) { const v = byVid.get(vid); v.subInfo = subInfoFor(v); feed.push(v); }
  };
  const perDay = visitsPerDay * swipes;
  let i = 0;
  const onCard = (spec) => {
    log.push({ day: Math.floor(i++ / perDay), type: spec.type, id: spec.video?.id, ch: spec.video?.ch, zh: spec.video ? R.isMandarin(spec.video) : null, rerun: Boolean(spec.rerun), ...row });
  };
  R.setRandom(dice(who.seed * 31 + 7));
  try {
    const r = simulate({ interests: who.picks, cards: days * perDay, sessionEvery: swipes, visitsPerDay, subtitled, settings, react, onVisit, onCard, rand: roll, now: Date.parse('2026-12-01T09:00:00Z') });
    return { ...r, who, log, joy };
  } finally { R.setRandom(Math.random); }
}

const mean = (list) => (list.length ? list.reduce((a, b) => a + Number(b), 0) / list.length : 0);
/** The numbers worth watching, over all learners from day `from` on: shares of the videos shown (0 … 1). */
export function tasteReport(runs, from = 0) {
  const cards = runs.flatMap((r) => r.log.filter((x) => x.day >= from));
  const vids = cards.filter((x) => x.type === 'video');
  return {
    video: vids.length / cards.length, loved: mean(vids.map((x) => x.loved)), hated: mean(vids.map((x) => x.hated)),
    seenBefore: mean(vids.map((x) => x.seen)), skippedBefore: mean(vids.map((x) => x.wasSkipped)), unmarked: vids.filter((x) => x.seen && !x.rerun).length, mandarin: mean(vids.map((x) => x.zh)),
    channels: mean(runs.flatMap((r) => [...new Set(r.log.map((x) => x.day))].filter((d) => d >= from).map((d) => new Set(r.log.filter((x) => x.day === d && x.ch).map((x) => x.ch)).size))),
    foundIt: runs.filter((r) => R.topicWeight(r.st, r.who.loves[1]) > R.topicWeight(r.st, r.who.hates[0])).length, // the love they never picked is above the pick they can't stand
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv[2] === 'taste') {
    const runs = [1, 2, 3, 4, 5, 6].map((seed) => simulatePersona(persona(seed)));
    const inLibrary = mean(runs.map((r) => mean(library.map((v) => r.joy(v) >= 0.9))));
    console.log(`${runs.length} learners, 7 days. Loved videos in the whole library: ${Math.round(100 * inLibrary)}%`);
    const pct = (x) => `${Math.round(100 * x)}%`;
    console.table(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => {
      const { channels, foundIt, unmarked, ...shares } = tasteReport(runs.map((r) => ({ ...r, log: r.log.filter((x) => x.day === d) })));
      return [`day ${d + 1}`, { ...Object.fromEntries(Object.entries(shares).map(([k, x]) => [k, pct(x)])), channels: channels.toFixed(1) }];
    })));
    const week = tasteReport(runs);
    console.log(`the love they never picked ends above the pick they can't stand: ${week.foundIt} of ${runs.length}; repeats without the re-run chip: ${week.unmarked}`);
  } else {
    const few = Number(process.argv[2]) || Infinity;
    const order = [];
    const r = simulate({ cards: 240, subtitled: few, order, likes: (t) => (t.includes('food') || t.includes('gaming') ? 0.6 : 0.1) });
    console.log(`${r.feed.length} subtitled videos in the feed (of ${library.length} in the library)`);
    console.log('types', r.types);
    console.log('topics', Object.entries(r.topicCount).sort((a, b) => b[1] - a[1]).slice(0, 8));
    console.log('unique items', r.uniqueItems, 'max repeats of one item', r.maxRepeat);
    console.log('level', r.st.profile.level, 'series', r.st.series);
    console.log('strongest topics', R.topTopics(r.st, 5).map((x) => `${x.t} ${x.w.toFixed(2)}`).join(', '));
    console.log('words tracked', Object.keys(r.st.words).length, 'due now', K.dueWords(r.st).length);
    console.log('first 40 cards', order.slice(0, 40).join(' '));
  }
}
