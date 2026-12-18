// Simulates long scrolling sessions against the real recommender to sanity-check the mix.
//   node tools/tests/simulate.mjs              (a feed with plenty of subtitled videos)
//   node tools/tests/simulate.mjs 7            (only 7 videos have subtitles so far, like early on)
//
// Like the app, the feed only ever sees videos that have ShuaShua's own subtitles (hasSubs): the
// library is the same ~3000 videos, but just `subtitled` of them are given a subtitle entry. Leave
// `subtitled` out and every library video counts as subtitled (the original behaviour of this file).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultState } from '../../js/store.js';
import * as R from '../../js/recommender.js';
import * as K from '../../js/knowledge.js';
import { hasSubs } from '../../js/subs.js';

const db = JSON.parse(await fs.readFile(new URL('../../data/youtube.json', import.meta.url), 'utf8'));
export const library = db.videos.map((v) => ({ id: `yt:${v.id}`, vid: v.id, title: v.t, ch: v.ch, channel: db.channels[v.ch], short: v.short, dur: v.dur, level: v.lvl, topics: v.topics, pub: v.pub || v.pubApprox || null }));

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
const subInfoFor = (v) => ({ l: v.channel.kind === 'native' || v.channel.kind === 'learner' ? 'zh' : 'en', n: 60, lv: [26, 14, 10, 10], w: '' });

export function simulate({
  interests = ['food', 'gaming', 'music'], cards = 200, likes = () => 0.5, style = 'scroll', order = null,
  subtitled = Infinity, kinds = null, settings = {}, state = null, rand = Math.random,
  sessionEvery = 40, gapHours = 20, now: start = Date.now(), specs = null, onCard = null,
} = {}) {
  const st = state || defaultState();
  st.onboarded = true;
  st.settings.feedStyle = style;
  Object.assign(st.settings, settings);
  for (const t of ['food', 'travel', 'gaming', 'music', 'movies', 'sports', 'tech', 'culture', 'animals', 'science', 'work', 'relationships', 'humor', 'shopping', 'daily', 'language']) st.profile.interests[t] = interests.includes(t) ? 1 : t === 'daily' || t === 'language' ? 0.5 : 0.25;
  const { all, feed } = withSubtitles(subtitled, { kinds });
  const waiting = all.some((v) => !v.subInfo); // the PC still has videos to make subtitles for
  let now = start;
  let session = R.newSession(now);
  const types = {};
  const topicCount = {};
  const seenIds = new Map();
  for (let i = 0; i < cards; i++) {
    if (i && i % sessionEvery === 0) { now += gapHours * 3.6e6; session = R.newSession(now); } // a new session later
    const spec = R.nextCard(st, session, { videos: feed, now, waiting });
    if (!spec) throw new Error(`no card at ${i}`);
    types[spec.type] = (types[spec.type] || 0) + 1;
    order?.push(spec.type);
    specs?.push({ type: spec.type, id: spec.video?.id || spec.item?.id || spec.key, rerun: Boolean(spec.rerun), session: Math.floor(i / sessionEvery), at: now, index: i });
    R.markShown(st, spec, now);
    const topics = spec.item?.topics || spec.video?.topics || [];
    topics.forEach((t) => { topicCount[t] = (topicCount[t] || 0) + 1; });
    const id = spec.item?.id || spec.video?.id;
    if (id) seenIds.set(id, (seenIds.get(id) || 0) + 1);
    // fake user: watches most things, looks up a word now and then, answers quizzes mostly right
    const liked = rand() < likes(topics);
    const dwell = liked ? 20000 : rand() < 0.3 ? 900 : 9000;
    if (spec.item?.words?.length && rand() < 0.3) K.lookup(st, spec.item.words[0], now);
    if (spec.type === 'quiz' || spec.type === 'review') K.grade(st, spec.word, rand() < 0.8 ? 2 : 0, now);
    R.learn(st, spec, { dwell, expected: 12000, completed: dwell > 8000, liked }, now, session);
    if (spec.item?.words && dwell > 5000) K.expose(st, spec.item.words, new Set(), now);
    if (spec.item?.series && dwell > 5000) st.series[spec.item.series] = { ep: Math.max(st.series[spec.item.series]?.ep || 0, spec.item.ep), last: now };
    onCard?.(spec, { st, session, now });
    now += dwell + 500;
  }
  return { st, types, topicCount, maxRepeat: Math.max(...seenIds.values()), uniqueItems: seenIds.size, feed, seenIds };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const few = Number(process.argv[2]) || Infinity;
  const order = [];
  const r = simulate({ cards: 240, subtitled: few, order, likes: (t) => (t.includes('food') || t.includes('gaming') ? 0.6 : 0.1) });
  console.log(`${r.feed.length} subtitled videos in the feed (of ${library.length} in the library)`);
  console.log('types', r.types);
  console.log('topics', Object.entries(r.topicCount).sort((a, b) => b[1] - a[1]).slice(0, 8));
  console.log('unique items', r.uniqueItems, 'max repeats of one item', r.maxRepeat);
  console.log('level', r.st.profile.level, 'series', r.st.series);
  console.log('affinity', Object.fromEntries(Object.entries(r.st.profile.affinity).sort((a, b) => b[1] - a[1]).slice(0, 5)));
  console.log('words tracked', Object.keys(r.st.words).length, 'due now', K.dueWords(r.st).length);
  console.log('first 40 cards', order.slice(0, 40).join(' '));
}
