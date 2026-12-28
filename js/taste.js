// What you like, and which videos and lessons fit you: topics, channels, title words, level and what is left to
// show. Pure logic, no DOM. js/recommender.js plans the feed with it and passes everything here on as its own.
import { wordLevel, TOPICS } from './content.js';
import * as K from './knowledge.js';
import { isBroken } from './store.js';
import { isStarred } from './stars.js';
import { hasSubs } from './subs.js';
import { rnd, pickTop } from './random.js';

const HOUR = 3.6e6;
const DAY = 864e5;

export const CHALLENGE = { chill: 0.95, balanced: 0.9, stretch: 0.84 };

/**
 * Card-type mix per feed style (Settings → Feed style) for "mix" and "study". Drill weights are
 * then scaled by how much each skill needs work (js/skills.js). "scroll" is paced instead (below);
 * its weights here only apply when there are no videos (offline, or videos switched off).
 */
export const STYLE_WEIGHTS = {
  scroll: { video: 58, reel: 20, picture: 10, clip: 9, fact: 4, grammar: 1, slang: 2, idiom: 0.5, hanzi: 1, quiz: 4, listen: 4, speed: 3, measure: 2, speak: 2, tone: 1.5 },
  mix: { video: 34, reel: 14, picture: 13, clip: 18, fact: 6, grammar: 3, slang: 3, idiom: 1.5, hanzi: 2, quiz: 5, listen: 5, speed: 3, measure: 3, speak: 3, tone: 2 },
  study: { video: 10, reel: 8, picture: 10, clip: 22, fact: 8, grammar: 6, slang: 3, idiom: 2, hanzi: 4, quiz: 8, listen: 8, speed: 5, measure: 5, speak: 5, tone: 4 },
};

export const REEL_FRESH_DAYS = 7;

/**
 * How long a video rests before it may come round again (always marked as a re-run), by how it went over:
 * liked, finished or partly watched / so-so / flicked away. FRESH_AFTER_DAYS is also how long its words stay
 * "just seen" (feed.js: a second look adds no extra "read it without help").
 */
export const FRESH_AFTER_DAYS = 3;
const REST_SOSO_DAYS = 7;
const REST_SKIPPED_DAYS = 45;
// Everything is resting? Then a favourite may cut its rest short, but not on the same day, and never two in a row.
const FAVOURITE_HOURS = 20;
const TINY_POOL = 20; //       with only a handful of videos (early on) there would be nothing to watch, so…
const TINY_POOL_HOURS = 3; //  …they may come back the same day

/** Not spoken in Mandarin: these only make sense with ShuaShua's Chinese subtitles under them. */
export const needsChineseSubs = (kind) => kind === 'english' || kind === 'edutainment';
/** Spoken in Mandarin? The subtitles know for sure; without them the kind of channel is the best guess. */
export const isMandarin = (v) => (v.subInfo?.l ? v.subInfo.l === 'zh' : !needsChineseSubs(v.channel?.kind));

export const styleOf = (state) => (STYLE_WEIGHTS[state.settings.feedStyle] ? state.settings.feedStyle : 'scroll');

export const isLearningCard = (type) => !['video', 'reel', 'milestone', 'supply'].includes(type);

/** Session momentum for a set of topics (−1 … 1). */
const topicMomentum = (session, topics) => {
  const b = session?.boost?.topic;
  if (!b || !topics?.length) return 0;
  const vals = topics.map((t) => b[t] || 0);
  return Math.max(...vals) + Math.min(0, ...vals);
};

// ── your taste: one learned score ───────────────────────────────────────────
//
// state.profile.taste holds one small number per feature: a topic (t:food), a channel (c:mrbeast), a kind of
// channel (k:native) and a general one (b). Added up they predict how you'll react to a video (-1 … 1, the scale
// of reactionTo below), and each reaction moves only the features that predicted it wrong. So your picks are a first
// guess that what you watch can overrule, and a disliked topic isn't blamed on a channel you love.
// Each is { w: what was learned, n: from how many reactions }. l:zh and l:en are plain averages: how videos spoken in
// Mandarin and in English go over (they steer the wish list, see zhShare).

const BASE_E = 0.1; // how an average video goes over
/** A topic's starting value: your pick in setup or Settings. Read live, so changing it there counts at once. */
const startOf = (pick = 0.3) => (pick >= 1 ? 0.3 : pick >= 0.5 ? 0.12 : pick >= 0.25 ? 0 : -0.15);

/** What has been learned so far. A save from before this score existed starts from its topic and channel averages. */
export function tasteOf(state) {
  const p = state.profile;
  if (p.taste) return p.taste;
  p.taste = {};
  for (const [t, aff] of Object.entries(p.affinity || {})) p.taste[`t:${t}`] = { w: round(0.5 * aff), n: 3 };
  for (const [ch, c] of Object.entries(p.channelStats || {})) p.taste[`c:${ch}`] = { w: round(c.s / (c.n + 3)), n: c.n };
  return p.taste;
}

/**
 * What a video (or a lesson: only topics) is made of → [[feature, how strongly it applies, its topic if it is one]].
 * Topics share the credit. Remembered on the video: every card planned asks this of every video.
 */
function features(v) {
  if (v._features) return v._features;
  const share = 1 / Math.sqrt(v.topics?.length || 1);
  const out = (v.topics || []).map((t) => [`t:${t}`, share, t]);
  if (v.ch) out.push([`c:${v.ch}`, 1]);
  if (v.channel?.kind) out.push([`k:${v.channel.kind}`, 0.7]);
  return (v._features = out);
}

const topicValue = (state, t) => startOf(state.profile.interests[t]) + (tasteOf(state)[`t:${t}`]?.w || 0);

/** How you'll probably react to a video or a lesson, from everything learned so far (-1 … 1, give or take). */
export function predictE(state, v) {
  const T = tasteOf(state);
  let e = BASE_E + (T.b?.w || 0);
  for (const [k, x, topic] of features(v)) e += x * ((topic ? startOf(state.profile.interests[topic]) : 0) + (T[k]?.w || 0));
  return e;
}

/**
 * Move the features of `v` by how wrong the prediction was: big steps at first, small ones once there is evidence.
 * `again`: this corrects the reaction counted last (you came back to the card), so it's no new evidence.
 */
function adjustTaste(state, v, err, { pace = 1, again = false } = {}) {
  const T = tasteOf(state);
  const parts = v.ch ? [...features(v), ['b', 0.3]] : features(v);
  const norm = parts.reduce((a, [, x]) => a + x * x, 0);
  for (const [k, x] of parts) {
    const r = (T[k] ||= { w: 0, n: 0 });
    const step = pace * Math.max(0.12, 0.8 / (1 + 0.35 * Math.max(0, r.n - (again ? pace : 0))));
    r.w = round(clamp(r.w + (step * err * x) / norm));
    if (!again) r.n = round(r.n + pace);
  }
}

/** How videos in this one's language go over, on average (the last 40 or so count). */
function noteLanguage(state, v, e, again) {
  const r = (tasteOf(state)[isMandarin(v) ? 'l:zh' : 'l:en'] ||= { w: 0, n: 0 });
  if (!again) r.n = Math.min(40, r.n + 1);
  r.w = round(r.w + (again ? e : e - r.w) / Math.max(1, r.n));
}

/** Forget everything learned from your reactions ("Reset the algorithm"). Your picks and your words stay. */
export function resetTaste(state) {
  Object.assign(state.profile, { taste: {}, affinity: {}, formatAffinity: {}, channelAffinity: {}, channelStats: {}, kw: {}, learnTaste: 0 });
}

// ── scoring helpers ─────────────────────────────────────────────────────────
/** How much you like a topic, 0.02 … 1.5: what lessons, pictures, the chips and the Me page go by. */
export const topicWeight = (state, t) => Math.max(0.02, Math.min(1.5, 0.3 + 2 * topicValue(state, t)));

export function interestScore(state, topics) {
  if (!topics?.length) return 0.3;
  const ws = topics.map((t) => topicWeight(state, t));
  return 0.65 * Math.max(...ws) + 0.35 * (ws.reduce((a, b) => a + b, 0) / ws.length);
}

export function coverage(state, item, now = Date.now()) {
  let num = 0, den = 0, unknown = 0, due = 0;
  for (const [zh, n] of item.freq || []) {
    const p = K.pKnown(state, zh, wordLevel(zh));
    num += p * n;
    den += n;
    if (p < 0.5) unknown++;
    const r = state.words[zh];
    if (r?.s === K.LEARNING && r.due <= now + 6 * HOUR) due++;
  }
  return { c: den ? num / den : 1, unknown, due };
}

export function scoreItem(state, item, session, now = Date.now()) {
  const { c, unknown, due } = coverage(state, item, now);
  const target = CHALLENGE[state.settings.challenge] ?? 0.9;
  const comp = Math.exp(-((c - target) ** 2) / (2 * 0.07 ** 2));
  const interest = interestScore(state, item.topics);
  const h = state.history[item.id];
  let novelty = 1;
  if (h) {
    novelty = (h.done ? 0.1 : 0.35) + (h.liked ? 0.25 : 0) - Math.exp(-(now - h.last) / (36 * HOUR));
    if (h.notInterested) novelty -= 2;
    // Reels are few and memorable: a re-run within the week feels like a repeat.
    if (item.type === 'reel' && now - h.last < REEL_FRESH_DAYS * DAY) novelty -= 0.8;
  }
  const review = Math.min(due, 3) / 3;
  const tooHard = unknown > 8 ? -0.4 : 0;
  const sameTopic = session.lastTopics.some((t) => item.topics.includes(t)) ? -0.15 : 0;
  const custom = item.custom && !h ? 0.6 : 0;
  const mom = 0.5 * topicMomentum(session, item.topics);
  const score = 1.0 * interest + 0.9 * comp + 0.6 * review + 0.8 * novelty + tooHard + sameTopic + custom + mom + (rnd() - 0.5) * 0.25;
  return { score, c, unknown, due, interest, comp, novelty };
}

export function topTopicLabel(state, topics) {
  const t = [...topics].sort((a, b) => topicWeight(state, b) - topicWeight(state, a))[0];
  return TOPICS[t] ? `${TOPICS[t].emoji} ${TOPICS[t].en}` : '';
}

/** Your strongest topics, for the Me page. `learned`: how far your reactions moved it from your pick. */
export function topTopics(state, n = 6) {
  return Object.keys(TOPICS).map((t) => ({ t, w: topicWeight(state, t), learned: tasteOf(state)[`t:${t}`]?.w || 0 })).sort((a, b) => b.w - a.w).slice(0, n);
}

/**
 * What the feed has worked out about you, in words: the topics and channels you go for, and the ones you'd rather
 * see less of, strongest first. Only once there are a few reactions to go by. → { likes, less }: [{ topic } or { ch }]
 */
export function learnedTaste(state, n = 5) {
  const rows = Object.entries(tasteOf(state)).filter(([k, r]) => /^[tc]:/.test(k) && r.n >= 3).map(([k, r]) => {
    const id = k.slice(2);
    return k[0] === 't' ? { topic: id, v: topicValue(state, id) } : { ch: id, v: r.w };
  }).filter((r) => (r.topic ? TOPICS[r.topic] : r.ch !== 'custom' && !isMuted(state, r.ch)));
  const take = (list) => list.slice(0, n).map(({ v, ...r }) => r);
  return {
    likes: take(rows.filter((r) => r.v >= 0.2).sort((a, b) => b.v - a.v)),
    less: take(rows.filter((r) => r.v <= -0.1).sort((a, b) => a.v - b.v)),
  };
}

// ── video taste: titles, channels, subtitles ────────────────────────────────
const STOP = new Set(('the and for with you your this that from what how why when are was were have has his her its our out all but not can '
  + 'get got just like more most new now one two off into over than then them they very will about after again also any because been '
  + 'before being best both could day did does doing down each even ever every first had here made make many may much must never only '
  + 'other own same see should since some still such take their there these thing things those through too under until way well where '
  + 'which while who would year years shorts short video videos official full episode part feat live clip clips vs ep').split(' '));

/** Content words of a video title ("street", "food", "wemby", "dunk"; Chinese titles → 2-character chunks). */
export function titleTokens(v) {
  if (v._kw) return v._kw;
  const t = String(v.title || '').toLowerCase();
  const chWords = new Set(String(v.channel?.name || '').toLowerCase().match(/[a-z]+/g) || []);
  const en = (t.match(/[a-z][a-z0-9']{2,}/g) || []).map((w) => w.replace(/'s$/, '')).filter((w) => w.length > 2 && !STOP.has(w) && !chWords.has(w));
  const zh = [];
  for (const run of t.match(/[\u3400-\u9fff]{2,}/g) || []) for (let i = 0; i + 1 < run.length && zh.length < 10; i++) zh.push(run.slice(i, i + 2));
  return (v._kw = [...new Set([...en, ...zh])].slice(0, 14));
}

/** How much you've liked videos whose titles share words with this one (−0.5 … 0.5). */
export function keywordScore(state, v) {
  const kw = state.profile.kw;
  if (!kw) return 0;
  let first = 0, second = 0; // the two strongest (of equals, the one earlier in the title)
  for (const t of titleTokens(v)) {
    // (hasOwn first: asking a big object for a key it doesn't have is slow, and most title words are new)
    const x = Object.hasOwn(kw, t) && kw[t];
    if (!x) continue;
    if (Math.abs(x) > Math.abs(first)) { second = first; first = x; } else if (Math.abs(x) > Math.abs(second)) second = x;
  }
  return 0.5 * (second ? (first + second) / 2 : first);
}

/** How likely you are to know a word of HSK 1, 2, 3 and 4+ that has no record of its own. The same for every video. */
const levelKnown = (state) => [1, 2, 3, 4].map((l) => K.pKnown(state, '\u0000', l));

/** Share of a subtitled video's words you probably know, from its HSK level profile. */
export function subCoverage(state, info, known = levelKnown(state)) {
  if (!info?.n || !info.lv) return null;
  return info.lv.reduce((a, n, i) => a + n * known[i], 0) / info.n;
}

const TAPPED_DAYS = 14;
/**
 * Words up for review that appear in a video's subtitles, starred ones first. A word only counts once you've answered it,
 * tapped it in the last two weeks or starred it: with a long list of old taps nearly every video would match.
 */
export function reviewWordsIn(state, v, now = Date.now()) {
  const info = v.subInfo;
  if (!info?.w) return [];
  if (v._subWordsFor !== info) { v._subWords = info.w.split(' '); v._subWordsFor = info; }
  const starred = [], rest = []; // (each in the order the video says them. Two lists, not a sort: this runs for every video.)
  for (const zh of v._subWords) {
    const r = state.words[zh];
    if (r?.s !== K.LEARNING || r.parked || !(r.due <= now + 6 * HOUR)) continue;
    if (isStarred(state, zh)) starred.push(zh);
    else if (r.reps > 0 || (r.looks > 0 && now - (state.lex?.[zh]?.t ?? r.last) < TAPPED_DAYS * DAY)) rest.push(zh);
  }
  return starred.length ? starred.concat(rest) : rest;
}

/** Channels you muted (⋯ on a video): none of their videos come until you unmute them in Settings. */
export const isMuted = (state, ch) => (state.profile.channelAffinity?.[ch] ?? 0) <= -0.95;
export const mutedChannels = (state) => Object.keys(state.profile.channelAffinity || {}).filter((ch) => isMuted(state, ch));
/** Unmute: the channel starts again with a clean slate (what you skipped before muting it isn't held against it). */
export function unmuteChannel(state, ch) {
  delete state.profile.channelAffinity[ch];
  delete state.profile.channelStats?.[ch];
  delete tasteOf(state)[`c:${ch}`];
}

/**
 * Can this video be shown to you at all right now? Not if it failed to play (for good, or within
 * the last day), if you switched its kind off, muted its channel or said "not interested", or if it
 * isn't in Mandarin and the PC found no speech to subtitle. Everything that counts videos (the
 * feed's pacing, the supply card, the wish list) uses this, so none of them count one that can't show.
 */
export function videoAllowed(state, v, now = Date.now()) {
  if (isBroken(state, v.vid, now)) return false;
  const kind = v.channel?.kind || 'learner';
  if (kind === 'edutainment' && !state.settings.edutainment) return false;
  if (kind === 'english' && state.settings.englishClips === false) return false;
  if (isMuted(state, v.ch)) return false;
  if (state.history[v.id]?.notInterested) return false;
  if (needsChineseSubs(kind) && !hasSubs(v) && !v.custom && v.subNone) return false;
  return true;
}

const WHOLE_SECONDS = 150; // longer videos only get subtitles for a "best bit" (MAX_WHOLE_SECONDS in tools/subs-core.mjs)
const BEST_BIT_SECONDS = 75;
const USUAL_COVERAGE = 0.6; // of a video whose words aren't known yet: about what real videos have at HSK 2-3

/**
 * How well a video's difficulty suits you, 0 … 1, from the share of its words you know. A straight ramp: real speech at
 * HSK 2-3 is mostly 35-75% known words, far under the target, and easier has to win over harder all the way there.
 */
export function levelFit(state, cov) {
  const target = CHALLENGE[state.settings.challenge] ?? 0.9;
  return cov <= target ? Math.max(0, (cov - 0.3) / (target - 0.3)) : Math.max(0.4, 1 - 3 * (cov - target));
}

/**
 * `usual(ch)`: the coverage to expect of a channel's videos when this one has no subtitles yet (the wish list knows).
 * Whoever scores every video there is works out `known` (levelKnown) once, and says `allowed` when it has asked
 * videoAllowed already. Nothing is kept from one card to the next.
 */
export function scoreVideo(state, v, session, now = Date.now(), { usual = () => USUAL_COVERAGE, known = levelKnown(state), allowed = false } = {}) {
  if (!allowed && !videoAllowed(state, v, now)) return { score: -Infinity };
  const kind = v.channel?.kind || 'learner';
  const info = hasSubs(v) ? v.subInfo : null; // a subtitle file with hardly any speech doesn't count
  const style = styleOf(state);
  const fit = levelFit(state, subCoverage(state, info, known) ?? usual(v.ch));
  const interest = 0.3 + 2.2 * predictE(state, v);
  const h = state.history[v.id];
  const novelty = h ? -1.4 + Math.min(1, (now - h.last) / (30 * DAY)) : 0.6;
  // Only the best bit of a long video plays (about a minute), so judge that length, also before it's been picked.
  const len = Array.isArray(info?.win) ? info.win[1] - info.win[0] : !info && !v.custom && v.dur > WHOLE_SECONDS ? BEST_BIT_SECONDS : v.dur;
  let shape = v.short ? 0.35 : len && len > 1200 ? -0.6 : len && len > 600 ? -0.2 : 0;
  let vibe = 0;
  if (style === 'scroll') {
    shape += v.short ? 0.45 : len && len > 600 ? -0.5 : -0.1;
    vibe = { english: 0.3, native: 0.3, edutainment: 0.1, learner: -0.3 }[kind] ?? 0;
  } else if (style === 'study') vibe = { learner: 0.3, english: -0.3, edutainment: -0.2 }[kind] ?? 0;
  // Tap-able hanzi + pinyin under the video: real content and real learning at once.
  if (info) vibe += style === 'scroll' ? 0.6 : 0.4;
  // Words you're reviewing show up in its subtitles: review in context. Starred ones count one and a half times.
  const words = info ? reviewWordsIn(state, v, now) : [];
  const review = 1.2 * Math.min(1, words.slice(0, 3).reduce((a, zh) => a + (isStarred(state, zh) ? 1.5 : 1), 0) / 3); // (three give it all)
  // A nudge to try channels you haven't seen much of yet.
  const explore = 0.3 / Math.sqrt(1 + (state.profile.channelStats?.[v.ch]?.n || 0));
  const kw = keywordScore(state, v);
  const mom = (session.boost?.ch?.[v.ch] || 0) + 0.5 * topicMomentum(session, v.topics);
  const recent = (session.recentCh || []).slice(-8).filter((c) => c === v.ch).length;
  const fresh = v.pub ? Math.max(0, 0.3 - (now - Date.parse(v.pub)) / (365 * DAY)) : 0.05;
  const sameCh = session.lastVideoCh === v.ch ? -0.6 : 0;
  const custom = v.custom && !h ? 1.2 : 0;
  const score = interest + 0.9 * fit + novelty + shape + vibe + review + fresh + sameCh - 0.25 * recent
    + explore + kw + mom + custom + (rnd() - 0.5) * 0.35;
  return { score, fit, words, kw };
}

/**
 * Would the PC be asked for subtitles for this library video? No subtitles yet and none found
 * impossible, short enough to keep, not shown yet, and a kind of video the feed may show (not switched
 * off, muted or failed). The wish list and the "more videos on the way" card both use this, so the
 * card never promises videos the PC will not make. 3600 s is MAX_LIBRARY_SECONDS in tools/subs-core.mjs.
 */
export const wishable = (state, v, now = Date.now()) => Boolean(v.vid && !v.subInfo && !v.subNone && !v.custom && !(v.dur > 3600) && !state.history[v.id] && videoAllowed(state, v, now));

const ZH_SHARE = { some: 0.2, third: 1 / 3, half: 0.5 };
const ENOUGH_REACTIONS = 8;
/** How much Mandarin suits you: a third to start with, then by how such videos go over compared with the English ones. */
export function learnedZhShare(state) {
  const { 'l:zh': zh, 'l:en': en } = tasteOf(state);
  if (!(zh?.n >= ENOUGH_REACTIONS && en?.n >= ENOUGH_REACTIONS)) return ZH_SHARE.third;
  return Math.max(0.2, Math.min(0.6, ZH_SHARE.third + 0.5 * (zh.w - en.w)));
}
/** How much of the wish list should be spoken in Mandarin (Settings → Mandarin-spoken videos). */
export const zhShare = (state) => ZH_SHARE[state.settings.zhShare] ?? learnedZhShare(state);

/** What to expect of a channel's next video: the average share of known words in the ones that have subtitles (two or more). */
function usualCoverage(state, videos, known) {
  const byCh = new Map();
  for (const v of videos) {
    const cov = hasSubs(v) ? subCoverage(state, v.subInfo, known) : null;
    if (cov != null) byCh.set(v.ch, [...(byCh.get(v.ch) || []), cov]);
  }
  return (ch) => { const c = byCh.get(ch); return c?.length >= 2 ? c.reduce((a, b) => a + b, 0) / c.length : USUAL_COVERAGE; };
}

const SPREAD = 0.12; // each video of a channel already on the list costs its next one this much
/**
 * The subtitle maker's wish list: among videos that don't have subtitles yet, the ones the feed would most like to show
 * you (your topics, channels and title words; Shorts first). A share of them is spoken in Mandarin (zhShare), and the
 * channels take turns, so the first ten aren't all from one. → video ids, best first. Up to 120 of them go to the PC,
 * which keeps working through the list on its own (even with no tab open). Long videos are fine: only one stretch of
 * about a minute gets subtitled. 3600 s is MAX_LIBRARY_SECONDS in tools/subs-core.mjs (the browser can't import from
 * tools/, so it's written out here).
 */
export function wishList(state, videos, n = 20, now = Date.now()) {
  const session = {}; // no session yet: nothing watched just now that should tilt the list
  const known = levelKnown(state);
  const usual = usualCoverage(state, videos, known);
  const scored = videos.filter((v) => wishable(state, v, now))
    .map((v) => ({ v, s: scoreVideo(state, v, session, now, { usual, known, allowed: true }).score }))
    .filter((x) => Number.isFinite(x.s))
    .sort((a, b) => b.s - a.s);
  const queues = new Map(); // channel → { zh, taken, list: its videos, best first }
  for (const x of scored) {
    if (!queues.has(x.v.ch)) queues.set(x.v.ch, { zh: isMandarin(x.v), taken: 0, list: [] });
    queues.get(x.v.ch).list.push(x);
  }
  const best = (max, zhOnly = false) => {
    let top = null;
    for (const q of queues.values()) {
      if (q.taken >= max || !q.list.length || (zhOnly && !q.zh)) continue;
      const s = q.list[0].s - SPREAD * q.taken;
      if (!top || s > top.s) top = { q, s };
    }
    return top?.q;
  };
  const cap = Math.max(4, Math.ceil(n / 12));
  const share = zhShare(state);
  const out = [];
  let zh = 0;
  while (out.length < n) {
    const turn = Math.min(cap, 3 + Math.floor(out.length / 10)); // at most 3 of one channel in the first ten, and so on
    const q = (zh < share * (out.length + 1) && best(turn, true)) || best(turn) || best(cap);
    if (!q) break;
    q.taken++;
    if (q.zh) zh++;
    out.push(q.list.shift().v.vid);
  }
  return out;
}

/** How a video went over the last times you saw it (null: not known). Older saves kept no verdict, only the time spent. */
const verdict = (h) => h.e ?? (h.n > 0 && !h.liked && !h.done && h.dwell / h.n < 1200 ? -0.5 : null);
/** Days a video rests before it may come round again. */
export function restDays(h) {
  const e = verdict(h) ?? 0.1;
  return e >= 0.1 ? FRESH_AFTER_DAYS : e > -0.3 ? REST_SOSO_DAYS : REST_SKIPPED_DAYS;
}

/**
 * A card is in the feed, waiting its turn: note when its video was last on screen, so it isn't planned a second time
 * meanwhile. Once it has been on screen that time moves on, and the rest times in videoPool take over. (Not "planned
 * once, gone for the visit": an app left open for days would run out of videos.)
 */
export function lineUp(state, session, id) {
  session.keys.add(id);
  session.lined[id] = state.history[id]?.last ?? 0;
}
const linedUp = (state, session, id) => Boolean(session.keys?.has(id)) && session.lined[id] === (state.history[id]?.last ?? 0);

/**
 * Which videos the feed may pick from right now, of the `videos` that may be shown at all. Never-seen ones first; with
 * none left, the ones whose rest is over (restDays); with none of those either, your favourites from yesterday or
 * before, but never two in a row: reels, stories and drills come in between instead of the same few videos on repeat.
 * → { pool, fresh: how many can come without cutting a rest short, rerun: you've seen the ones in the pool before }
 */
export function videoPool(state, session, videos, now = Date.now()) {
  const free = videos.filter((v) => !linedUp(state, session, v.id));
  const unseen = free.filter((v) => !state.history[v.id]);
  const rested = free.filter((v) => { const h = state.history[v.id]; return h && now - h.last > restDays(h) * DAY; });
  const fresh = unseen.length + rested.length;
  if (unseen.length) return { pool: unseen, fresh, rerun: false };
  if (rested.length) return { pool: rested, fresh, rerun: true };
  const turn = session.types.length > 0 && session.count - (session.lastRerun ?? -99) >= 1; // a session never opens with one
  if (!turn) return { pool: [], fresh, rerun: false };
  const hours = videos.length < TINY_POOL ? TINY_POOL_HOURS : FAVOURITE_HOURS;
  const pool = free.filter((v) => {
    const h = state.history[v.id];
    const e = verdict(h) ?? 0.1;
    return (e >= 0.1 || (h.liked && e > -0.3)) && now - h.last > hours * HOUR;
  });
  return { pool, fresh, rerun: pool.length > 0 };
}

/**
 * The next video: the best few for you right now, drawn softly. `videos`: the ones that may be shown (videoAllowed;
 * nextCard has asked). → a card spec, or null when there is nothing to show.
 */
export function videoCard(state, session, videos, now) {
  const { pool, rerun } = videoPool(state, session, videos, now);
  const known = levelKnown(state);
  const scored = pool.map((v) => {
    const sc = scoreVideo(state, v, session, now, { known, allowed: true });
    sc.v = v;
    // A re-run: the ones you liked or watched to the end come back first, and the ones you haven't seen for longest.
    if (rerun) { const h = state.history[v.id]; sc.score += (h.liked ? 0.6 : 0) + (h.done ? 0.3 : 0) + Math.min(1, (now - h.last) / (10 * DAY)); }
    return sc;
  });
  const pick = pickTop(scored, 4);
  if (!pick) return null;
  const v = pick.v;
  const topic = topTopicLabel(state, v.topics);
  const [word, ...more] = pick.words;
  const whyText = rerun ? `🔁 Watch it again · ${topic}`
    : v.custom ? '📌 You added this'
    : word ? `🔁 Has your word ${word}${more.length ? ` and ${more.length} more` : ''}`
    : pick.kw > 0.15 ? `💡 Like other videos you watched all the way · ${topic}`
    : (session.boost?.ch?.[v.ch] || 0) > 0.2 ? `🔥 More from ${v.channel?.name || 'this channel'}`
    : v.subInfo?.l === 'zh' && suitsYou(pick.fit, scored) ? `🎯 Right at your level · ${topic}`
    : hasSubs(v) ? `✨ Tap-able subtitles · ${topic}`
    : `📺 ${topic}`; // (every video in the feed has subtitles, except ones you pasted subtitles for yourself)
  return { key: v.id, type: 'video', video: v, why: whyText, ...(rerun ? { rerun: true } : {}) };
}

/** "Right at your level" compares with what else there is: in the easiest quarter of the videos that could come now. */
function suitsYou(fit, scored) {
  if (scored.length < 8) return false;
  const fits = scored.map((s) => s.fit).filter(Number.isFinite).sort((a, b) => a - b);
  return fit >= 0.4 && fit >= fits[Math.floor(0.75 * fits.length)] && fit > fits[Math.floor(0.5 * fits.length)];
}

// ── learning from your reactions ────────────────────────────────────────────

/** What a card is remembered under in state.history (measure-word cards have no item, so their key is used). */
export const historyId = (spec) => spec.item?.id || spec.video?.id || (spec.type === 'measure' ? spec.key : null);

const SUPPLY_REST = 2 * HOUR;
/** Is it time for a "more videos on the way" card again? Once every couple of hours is plenty, also over many short visits. */
export const supplyDue = (state, now = Date.now()) => now - (state.pace?.supply || 0) > SUPPLY_REST;

/**
 * A card came on screen: remember it right away, so reloading (or closing the app) never serves
 * the same reel or video again as if it were new. How you reacted is learned when you move on.
 */
export function markShown(state, spec, now = Date.now()) {
  // Cards since the last learning card you actually saw (carried into your next visit by nextCard).
  const pace = (state.pace ||= { since: 0 });
  pace.since = isLearningCard(spec.type) ? 0 : (pace.since || 0) + 1;
  if (spec.type === 'supply') pace.supply = now;
  const id = historyId(spec);
  if (!id || spec.type === 'milestone') return;
  const h = (state.history[id] ||= { n: 0, last: 0, dwell: 0 });
  h.last = now;
  h.shown = (h.shown || 0) + 1;
}

const FLICK_MS = 1200; // gone sooner than this: you flicked past it
const GLANCE_MS = 3000; // a video you gave less than this (and only a little of it) was as good as skipped
/**
 * Videos are judged by seconds of attention, not by the share you watched: 20 seconds is interest, whether the clip is
 * 15 seconds long or a minute and a half.
 */
const ATTENTION_MS = 30000;
const LIKE = 0.35;
const SAVE = 0.25;

/** How a card went over, -1 … 1. */
export function reactionTo(spec, s) {
  if (s.notInterested || s.lessTopic || s.muted) return -1;
  if (s.dwell < FLICK_MS && !s.liked && !s.saved && !s.stars) return -0.5;
  const enough = spec.video && s.expected ? Math.min(s.expected, ATTENTION_MS) : s.expected;
  const r = enough ? s.dwell / enough : 1;
  let e = r < 0.3 ? (spec.video && s.dwell < GLANCE_MS ? -0.35 : -0.2) : r < 0.8 ? 0.15 : 0.45;
  if (s.liked) e += LIKE;
  if (s.saved) e += SAVE;
  if (s.unliked) e -= LIKE;
  e += 0.08 * Math.min(s.lookups || 0, 3) + 0.12 * Math.min(s.replays || 0, 2);
  e += 0.15 * Math.min(s.stars || 0, 2); // you ⭐ starred words in it: it mattered to you
  return clamp(e);
}

/** Cards whose topic is what you came for. Drills only borrow a topic from an example sentence, so they don't teach it. */
const TOPIC_CARDS = new Set(['video', 'clip', 'reel', 'fact', 'grammar', 'slang', 'idiom', 'hanzi']);

/**
 * You moved on from a card: learn from how you reacted. signals = {
 *   dwell, expected (ms), completed, replays, lookups, stars   what you did on it
 *   liked, saved      tapped on this card (a heart from last time is no new like)
 *   unliked, unsaved  taken back on this card
 *   notInterested     hide this video, and less of everything it is
 *   lessTopic         "Less Sports": hide this video, and only that topic goes down (your pick for it too, one step)
 *   muted             "Mute this channel": nothing else is blamed
 *   revisit, firstE   a second look at a card already learned from: only the difference with that first reaction
 *                     (firstE, what learn() returned) is applied. A short second look takes nothing away.
 * }
 * Returns the reaction score in [-1, 1] that was applied.
 */
export function learn(state, spec, signals, now = Date.now(), session = null) {
  if (signals.autoSkipped) return 0; // the app moved on by itself (e.g. the video failed to play): not your verdict
  const id = historyId(spec);
  const p = state.profile;
  const v = spec.video;
  const topics = spec.item?.topics || v?.topics || [];
  const again = Boolean(signals.revisit) && Number.isFinite(signals.firstE);
  const exact = Boolean(signals.lessTopic || signals.muted); // you said exactly what you don't want: nothing else takes the blame
  let e = reactionTo(spec, signals);
  if (again && !exact && !signals.notInterested) e = clamp(Math.max(e, signals.firstE - (signals.unliked ? LIKE : 0) - (signals.unsaved ? SAVE : 0)));
  const d = again ? e - signals.firstE : 0;
  /** One step of a moving average towards e (or, the second time, what that step should have been on top). */
  const toward = (x, step) => round(clamp((x ?? 0) + step * (again ? d : e - (x ?? 0))));

  tasteOf(state); // (an older save: worked out from the averages before this reaction moves them)
  if (signals.lessTopic) lessOf(state, signals.lessTopic, session);
  if (signals.muted && v) (p.channelAffinity ||= {})[v.ch] = -1;
  if (!exact) {
    // Topic and channel averages: the score itself lives in taste, but older versions read these from an export.
    for (const t of topics) p.affinity[t] = toward(p.affinity[t], signals.notInterested ? 0.35 : 0.12);
    p.formatAffinity[spec.type] = toward(p.formatAffinity[spec.type], 0.06);
    if (TOPIC_CARDS.has(spec.type) && (v || topics.length)) {
      const about = v || { topics };
      adjustTaste(state, about, again ? d : e - predictE(state, about), { pace: v ? 1 : 0.5, again });
    }
    if (v) {
      const ca = (p.channelAffinity ||= {});
      if (!isMuted(state, v.ch)) ca[v.ch] = Math.max(-0.9, toward(ca[v.ch], 0.15)); // only you can mute a channel
      // Running engagement per channel; old evidence fades slowly so tastes can change.
      const cs = ((p.channelStats ||= {})[v.ch] ||= { n: 0, s: 0 });
      if (!again) cs.n = round(cs.n * 0.97 + 1);
      cs.s = round(again ? cs.s + d : cs.s * 0.97 + e);
      noteLanguage(state, v, again ? d : e, again);
      learnTitleWords(p, v, e, toward);
    }
    if (session?.boost) {
      if (v) session.boost.ch[v.ch] = clamp((session.boost.ch[v.ch] || 0) + 0.5 * (again ? d : e));
      for (const t of topics) session.boost.topic[t] = clamp((session.boost.topic[t] || 0) + 0.3 * (again ? d : e));
    }
    // How you treat learning cards ("scroll" style) sets how often they come: answered → a little
    // more often; flicked past → less. Flicked past, then back to answer it after all: that's put right.
    if (isLearningCard(spec.type)) {
      const took = signals.completed ? 0.5 : signals.dwell < 1500 ? -0.6 : -0.1;
      const t = p.learnTaste || 0;
      if (!again) p.learnTaste = round(clamp(t + 0.12 * (took - t)));
      else if (signals.completed && signals.firstE <= -0.5) p.learnTaste = round(clamp(t + 0.12 * 1.1));
    }
  }
  if (id) {
    const h = (state.history[id] ||= { n: 0, last: 0, dwell: 0 });
    // How it went over, the latest time counting most: decides how long it rests (restDays).
    if (h.e == null) h.e = round(e);
    else h.e = round(clamp(again ? h.e + (h.n > 1 ? 0.6 : 1) * d : 0.4 * h.e + 0.6 * e));
    if (!again) h.n++;
    h.last = now;
    h.dwell += Math.round(signals.dwell || 0);
    if (signals.completed) h.done = true;
    if (signals.liked) h.liked = true;
    if (signals.unliked) h.liked = false;
    if (signals.saved) h.saved = true;
    if (signals.unsaved) h.saved = false;
    if (signals.notInterested || signals.lessTopic) h.notInterested = true;
    else if (signals.liked) h.notInterested = false; // back to it, and liked after all
  }
  return e;
}

/** Title words of videos you finish, replay or like go up; of ones you skip, down. */
function learnTitleWords(p, v, e, toward) {
  if (Math.abs(e) < 0.15) return;
  const kw = (p.kw ||= {});
  for (const t of titleTokens(v)) kw[t] = toward(kw[t], 0.25);
  const keys = Object.keys(kw);
  if (keys.length > 400) keys.sort((a, b) => Math.abs(kw[a]) - Math.abs(kw[b])).slice(0, keys.length - 400).forEach((k) => delete kw[k]);
}

const LESS = 0.15;
/** "Less Sports": that topic's score goes down a good step, your pick one notch (love it → sometimes → rarely). */
function lessOf(state, t, session) {
  const p = state.profile;
  p.interests[t] = (p.interests[t] ?? 0.3) >= 1 ? 0.5 : 0.15;
  const r = (tasteOf(state)[`t:${t}`] ||= { w: 0, n: 0 });
  r.w = round(clamp(r.w - LESS));
  r.n = round(r.n + 1); // the surer number of the two: combining with a copy from before keeps it (js/merge.js)
  p.affinity[t] = round(clamp((p.affinity[t] ?? 0) + 0.35 * (-1 - (p.affinity[t] ?? 0))));
  if (session?.boost) session.boost.topic[t] = -1; // and hardly any of it for the next few cards
}

/**
 * Before "Less Sports" or "Mute this channel": note what it is about to change. → a function that puts it back (Undo).
 * Only those few numbers, so a card you swiped past meanwhile still counts.
 */
export function beforeVerdict(state, spec, { topic = null, session = null } = {}) {
  const p = state.profile;
  const kept = [];
  const keep = (o, k) => { if (o) kept.push([o, k, k in o, structuredClone(o[k])]); };
  if (topic) { keep(p.interests, topic); keep(p.affinity, topic); keep(tasteOf(state), `t:${topic}`); keep(session?.boost?.topic, topic); }
  if (spec.video) keep(p.channelAffinity, spec.video.ch);
  if (historyId(spec)) keep(state.history, historyId(spec));
  return () => { for (const [o, k, had, old] of kept) { if (had) o[k] = old; else delete o[k]; } };
}

function clamp(x) { return Math.max(-1, Math.min(1, x)); }
function round(x) { return Math.round(x * 1000) / 1000; }
