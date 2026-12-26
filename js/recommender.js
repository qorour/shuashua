// The feed algorithm. Pure logic: it reads the state and returns card specs, and it learns
// from how you react to each card. Every spec carries a human-readable `why`, shown as a chip.
//
// Ranking for a lesson card =
//     interest (your picks × what you actually engage with)
//   + comprehensibility (bell curve around ~90% known words, "i+1")
//   + review value (contains words due for spaced repetition)
//   + novelty (fresh > re-run; re-runs allowed once words come due)
//   + a little noise, and an ε chance to explore topics you haven't picked.
import { items, byId, wordLevel, wordInfo, lookupWord, shortGloss, exampleFor, seriesEpisodes, allSeries, vocabulary, TOPICS, MEASURES, measureNouns } from './content.js';
import * as K from './knowledge.js';
import * as S from './skills.js';
import { todayKey, isBroken } from './store.js';
import { hasSubs } from './subs.js';
import { starredWords, starredClip } from './stars.js';
import { parseLine } from './text.js';

let rnd = Math.random;
export const setRandom = (fn) => { rnd = fn; };
const HOUR = 3.6e6;
const DAY = 864e5;

export const CHALLENGE = { chill: 0.95, balanced: 0.9, stretch: 0.84 };
const INTERACTIVE = new Set(['quiz', 'review', 'speak', 'checkin', 'tone', 'listen', 'speed', 'measure']);
const LESSON_TYPES = ['clip', 'reel', 'fact', 'grammar', 'slang', 'idiom', 'hanzi'];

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
const VIDEO_MIX = { off: 0, low: 0.35, medium: 0.7, high: 1 };

/**
 * "scroll" (TikTok-like) is paced rather than drawn at random: real videos back to back, and one
 * quick learning card (a drill, a review, a picture word, now and then a story) every few swipes.
 * How many videos sit between learning cards depends on Settings → Videos in the feed, and drifts
 * with how you treat the learning cards (answer them → a little more often; skip them → less).
 */
export const LEARN_SLOT = { quiz: 4, listen: 3, speed: 2.5, measure: 1.2, speak: 1.2, tone: 1.2, picture: 1.5, clip: 1.5, fact: 1, slang: 0.8, grammar: 0.4, idiom: 0.2, hanzi: 0.4 };
const GAPS = { high: [5, 8], medium: [3, 5], low: [1, 3] };
const REEL_SHARE = 0.06; // a 配音 reel now and then, for variety, never one you've seen this week
const REEL_FRESH_DAYS = 7;
export const FRESH_AFTER_DAYS = 3; // a video you were shown less than this long ago isn't "new" any more (a re-run: see feed.js)
const RERUN_EVERY = 4; // with nothing new to show, a re-run of a favourite comes at most every 4 cards
/** Not spoken in Mandarin: these only make sense with ShuaShua's Chinese subtitles under them. */
export const needsChineseSubs = (kind) => kind === 'english' || kind === 'edutainment';
/** Which skill each drill trains (quiz picks its sub-type by skill too). */
export const SKILL_OF = { listen: 'listening', speed: 'vocab', measure: 'grammar', tone: 'tones', speak: 'speaking', quiz: 'vocab', review: 'vocab' };
const styleOf = (state) => (STYLE_WEIGHTS[state.settings.feedStyle] ? state.settings.feedStyle : 'scroll');

export function newSession(now = Date.now()) {
  return {
    startedAt: now, types: [], keys: new Set(), lastTopics: [], lastVideoCh: null, sinceSeries: 0, count: 0, milestones: new Set(),
    boost: { ch: {}, topic: {} }, // this session's momentum: more of what you just loved, less of what you just skipped
    recentCh: [], // channels of the last few videos (fatigue)
    followUp: null, lastFollowUp: -99, // a quick check on a word from the clip you just watched
    sinceLearn: 0, gap: null, lastReel: -99, // "scroll" pacing: videos since the last learning card
    lastSupply: -99, lastRerun: -99, // when the "more videos on the way" card / a re-run last came
  };
}

/**
 * Everything planning a card changes in the session, copied, so cards planned ahead can be taken back
 * (the feed does that when a setting changes and the cards you haven't reached are planned again).
 */
export function snapshotSession(session) {
  return {
    ...session,
    types: [...session.types], keys: new Set(session.keys), lastTopics: [...session.lastTopics], milestones: new Set(session.milestones),
    boost: { ch: { ...session.boost.ch }, topic: { ...session.boost.topic } }, recentCh: [...(session.recentCh || [])],
  };
}

/**
 * Put the session back the way a snapshot had it (in place: others hold on to the same object).
 * `keep` lists fields to leave as they are now, for things that change when you react to a card
 * rather than when one is planned (the session's momentum, a queued follow-up quiz).
 */
export function restoreSession(session, snap, keep = []) {
  const back = snapshotSession(snap);
  for (const k of keep) delete back[k];
  for (const k of Object.keys(session)) if (!(k in back) && !keep.includes(k)) delete session[k];
  Object.assign(session, back);
  return session;
}

/** How many videos until the next learning card ("scroll" style). */
export function nextGap(state) {
  let [lo, hi] = GAPS[state.settings.videoMix] || GAPS.high;
  const taste = state.profile.learnTaste || 0;
  if (taste > 0.25) { lo = Math.max(1, lo - 1); hi -= 1; } else if (taste < -0.25) { lo += 2; hi += 3; }
  return lo + Math.floor(rnd() * (hi - lo + 1));
}

const isLearningCard = (type) => !['video', 'reel', 'milestone', 'supply'].includes(type);

/** Session momentum for a set of topics (−1 … 1). */
const topicMomentum = (session, topics) => {
  const b = session?.boost?.topic;
  if (!b || !topics?.length) return 0;
  const vals = topics.map((t) => b[t] || 0);
  return Math.max(...vals) + Math.min(0, ...vals);
};

// ── scoring helpers ─────────────────────────────────────────────────────────
export function topicWeight(state, t) {
  const base = state.profile.interests[t] ?? 0.3;
  const aff = state.profile.affinity[t] ?? 0;
  return Math.max(0.02, base * (1 + 0.7 * aff) + 0.15 * aff);
}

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
  const vals = titleTokens(v).map((t) => kw[t] || 0).filter((x) => x).sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, 2);
  return vals.length ? 0.5 * (vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
}

/** Share of a subtitled video's words you probably know, from its HSK level profile. */
export function subCoverage(state, info) {
  if (!info?.n || !info.lv) return null;
  const p = [1, 2, 3, 4].map((l) => K.pKnown(state, '\u0000', l));
  return info.lv.reduce((a, n, i) => a + n * p[i], 0) / info.n;
}

/** Words you're learning (due soon) that appear in a video's subtitles. */
export function reviewWordsIn(state, v, now = Date.now()) {
  const info = v.subInfo;
  if (!info?.w) return [];
  if (v._subWordsFor !== info) { v._subWords = info.w.split(' '); v._subWordsFor = info; }
  return v._subWords.filter((zh) => { const r = state.words[zh]; return r?.s === K.LEARNING && r.due <= now + 6 * HOUR; });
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
  if ((state.profile.channelAffinity?.[v.ch] ?? 0) <= -0.95) return false; // "Fewer videos from this channel"
  if (state.history[v.id]?.notInterested) return false;
  if (needsChineseSubs(kind) && !hasSubs(v) && !v.custom && v.subNone) return false;
  return true;
}

export function scoreVideo(state, v, session, now = Date.now()) {
  if (!videoAllowed(state, v, now)) return { score: -Infinity };
  const kind = v.channel?.kind || 'learner';
  const info = hasSubs(v) ? v.subInfo : null; // a subtitle file with hardly any speech doesn't count
  const L = state.profile.level;
  const style = styleOf(state);
  // Level fit: measured from the video's own subtitle words when we have them. For English videos
  // (Chinese translation underneath) it counts half: you also have the English audio.
  const cov = subCoverage(state, info);
  const target = CHALLENGE[state.settings.challenge] ?? 0.9;
  const bell = cov != null ? Math.exp(-((cov - target) ** 2) / (2 * 0.12 ** 2)) : null;
  const base = kind === 'edutainment' ? 0.5 : kind === 'english' ? 0.75 : Math.exp(-(((v.level ?? 3) - (L + 0.4)) ** 2) / (2 * 1.1 ** 2));
  const fit = bell == null ? base : info.l === 'zh' ? bell : 0.5 * base + 0.5 * bell;
  const interest = interestScore(state, v.topics);
  const h = state.history[v.id];
  const novelty = h ? -1.4 + Math.min(1, (now - h.last) / (30 * DAY)) : 0.6;
  // A long video with a clip window (C1) only plays its ~1-minute best bit, so judge that length.
  const len = Array.isArray(info?.win) ? info.win[1] - info.win[0] : v.dur;
  let shape = v.short ? 0.35 : len && len > 1200 ? -0.6 : len && len > 600 ? -0.2 : 0;
  let vibe = 0;
  if (style === 'scroll') {
    shape += v.short ? 0.45 : len && len > 600 ? -0.5 : -0.1;
    vibe = { english: 0.3, native: 0.3, edutainment: 0.1, learner: -0.3 }[kind] ?? 0;
  } else if (style === 'study') vibe = { learner: 0.3, english: -0.3, edutainment: -0.2 }[kind] ?? 0;
  // Tap-able hanzi + pinyin under the video: real content and real learning at once.
  if (info) vibe += style === 'scroll' ? 0.6 : 0.4;
  // Words you're reviewing show up in its subtitles: review in context.
  const rv = info ? reviewWordsIn(state, v, now).length : 0;
  const review = 0.45 * Math.min(rv, 3) / 3;
  // Channels: what you've actually watched from them (shrunk towards neutral while there's little
  // evidence), plus a nudge to try channels you haven't seen much of yet.
  const cs = state.profile.channelStats?.[v.ch];
  const chMean = cs ? cs.s / (cs.n + 3) : 0;
  const explore = 0.3 / Math.sqrt(1 + (cs?.n || 0));
  const kw = keywordScore(state, v);
  const mom = (session.boost?.ch?.[v.ch] || 0) + 0.5 * topicMomentum(session, v.topics);
  const recent = (session.recentCh || []).slice(-8).filter((c) => c === v.ch).length;
  const fresh = v.pub ? Math.max(0, 0.3 - (now - Date.parse(v.pub)) / (365 * DAY)) : 0.05;
  const sameCh = session.lastVideoCh === v.ch ? -0.6 : 0;
  const custom = v.custom && !h ? 1.2 : 0;
  const score = interest + 0.9 * fit + novelty + shape + vibe + review + fresh + sameCh - 0.25 * recent
    + 0.9 * chMean + explore + kw + mom + custom + (rnd() - 0.5) * 0.35;
  return { score, fit, interest, rv, kw, chMean };
}

/**
 * Would the PC be asked for subtitles for this library video? No subtitles yet and none found
 * impossible, short enough to keep, not shown yet, and a kind of video the feed may show (not switched
 * off, muted or failed). The wish list and the "more videos on the way" card both use this, so the
 * card never promises videos the PC will not make. 3600 s is MAX_LIBRARY_SECONDS in tools/subs-core.mjs.
 */
export const wishable = (state, v, now = Date.now()) => Boolean(v.vid && !v.subInfo && !v.subNone && !v.custom && !(v.dur > 3600) && !state.history[v.id] && videoAllowed(state, v, now));

/**
 * The subtitle maker's wish list: among videos that don't have subtitles yet, the ones the feed
 * would most like to show you (your topics, channels and title words; Shorts first), a few per
 * channel so one channel can't take over. → video ids, best first. Up to 120 of them go to the PC,
 * which keeps working through the list on its own (even with no tab open). Long videos are fine:
 * only one stretch of about a minute gets subtitled. 3600 s is MAX_LIBRARY_SECONDS in
 * tools/subs-core.mjs (the browser can't import from tools/, so it's written out here).
 */
export function wishList(state, videos, n = 20, now = Date.now()) {
  const session = newSession(now);
  const perCh = new Map();
  const cap = Math.max(4, Math.ceil(n / 12));
  const out = [];
  const scored = videos.filter((v) => wishable(state, v, now))
    .map((v) => ({ v, s: scoreVideo(state, v, session, now).score }))
    .filter((x) => Number.isFinite(x.s))
    .sort((a, b) => b.s - a.s);
  for (const { v } of scored) {
    if ((perCh.get(v.ch) || 0) >= cap) continue;
    perCh.set(v.ch, (perCh.get(v.ch) || 0) + 1);
    out.push(v.vid);
    if (out.length >= n) break;
  }
  return out;
}

// ── picking ─────────────────────────────────────────────────────────────────
function weightedPick(weights) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (!total) return null;
  let x = rnd() * total;
  for (const [k, w] of entries) { if ((x -= w) <= 0) return k; }
  return entries.at(-1)[0];
}

/** Pick from the top of a scored list, softly (keeps the feed from being deterministic). */
function pickTop(scored, k = 3) {
  const top = scored.filter((s) => Number.isFinite(s.score)).sort((a, b) => b.score - a.score).slice(0, k);
  if (!top.length) return null;
  const w = top.map((s, i) => Math.exp(-i * 0.9));
  let x = rnd() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < top.length; i++) if ((x -= w[i]) <= 0) return top[i];
  return top[0];
}

function topTopicLabel(state, topics) {
  const t = [...topics].sort((a, b) => topicWeight(state, b) - topicWeight(state, a))[0];
  return TOPICS[t] ? `${TOPICS[t].emoji} ${TOPICS[t].en}` : '';
}

function why(state, s, item) {
  if (s.explore) return `🧭 Exploring ${topTopicLabel(state, item.topics)}`;
  if (s.due >= 2) return `🔁 ${s.due} of your review words`;
  if (s.unknown === 0) return '✅ All words you know: fluency practice';
  if (s.unknown <= 3) return `🌱 ${s.unknown} new word${s.unknown > 1 ? 's' : ''} for you`;
  return `💡 Because you like ${topTopicLabel(state, item.topics)}`;
}

export function nextSeriesEpisode(state, session, now = Date.now()) {
  for (const sid of allSeries) {
    const prog = state.series[sid] || { ep: 0, last: 0 };
    const eps = seriesEpisodes(sid);
    const next = eps.find((e) => e.ep === prog.ep + 1);
    if (!next) continue;
    const waitedEnough = prog.ep === 0 ? session.count >= 5 : (prog.last < session.startedAt || session.sinceSeries >= 7);
    if (waitedEnough) return next;
  }
  return null;
}

/**
 * Plan the next card. ctx = { videos, customItems, pictures, waiting, now }. `videos` are the ones with
 * subtitles; `waiting` says the PC still has videos to make subtitles for (so a supply card makes sense).
 */
export function nextCard(state, session, ctx = {}) {
  const now = ctx.now || Date.now();
  // New visits continue the pacing count (state.pace, set by markShown), so short visits still reach learning cards.
  if (!session.count && !session.paceCarried) {
    session.paceCarried = true;
    session.sinceLearn = Math.max(0, Number(state.pace?.since) || 0);
  }
  // Only videos that can really be shown: the feed's pacing and the supply card count these.
  const videos = (ctx.videos || []).filter((v) => !session.keys.has(v.id) && videoAllowed(state, v, now));
  const spec = planCard(state, session, ctx, videos, now) || lessonCard(state, session, 'clip', ctx, now);
  if (!spec) return null;
  session.types.push(spec.type);
  session.keys.delete(spec.key); // re-insert so insertion order = recency
  session.keys.add(spec.key);
  session.count++;
  session.sinceSeries = spec.item?.series ? 0 : session.sinceSeries + 1;
  if (isLearningCard(spec.type)) { session.sinceLearn = 0; session.gap = nextGap(state); } else session.sinceLearn = (session.sinceLearn || 0) + 1;
  if (spec.type === 'reel') session.lastReel = session.count;
  if (spec.type === 'supply') session.lastSupply = session.count;
  if (spec.rerun) session.lastRerun = session.count;
  const topics = spec.item?.topics || spec.video?.topics;
  if (topics) session.lastTopics = topics;
  if (spec.video) { session.lastVideoCh = spec.video.ch; session.recentCh = [...(session.recentCh || []).slice(-9), spec.video.ch]; }
  // momentum fades over the next few cards
  for (const m of [session.boost?.ch, session.boost?.topic]) for (const k in m || {}) { m[k] *= 0.85; if (Math.abs(m[k]) < 0.02) delete m[k]; }
  return spec;
}

/**
 * Which videos the feed may pick from right now. New ones first (not shown in the last few days).
 * With none left, an old favourite can come round again, but only every few cards: the gaps are filled
 * with reels, stories and drills instead of the same few videos on repeat. → { pool, fresh, rerun }
 */
export function videoPool(state, session, videos, now = Date.now()) {
  const fresh = videos.filter((v) => { const h = state.history[v.id]; return !h || now - h.last > FRESH_AFTER_DAYS * DAY; });
  if (fresh.length) return { pool: fresh, fresh: fresh.length, rerun: false };
  const due = videos.length > 0 && session.types.length > 0 && session.count - (session.lastRerun ?? -99) >= RERUN_EVERY;
  return { pool: due ? videos : [], fresh: 0, rerun: due };
}

function planCard(state, session, ctx, videos, now) {
  const m = milestone(state, session, now);
  if (m) return m;
  const style = styleOf(state);
  const { pool, fresh } = videoPool(state, session, videos, now);
  const wantsVideos = (VIDEO_MIX[state.settings.videoMix] ?? 1) > 0; // Settings → Videos in the feed isn't "Off"
  const paced = style === 'scroll' && pool.length > 0 && wantsVideos;
  // A word from the clip you just watched, a few cards on (never right after another drill).
  if (session.followUp && session.types.length >= 3 && !INTERACTIVE.has(session.types.at(-1)) && (!paced || session.sinceLearn >= 2)) {
    const f = followUpSpec(state, session, now);
    if (f) return f;
  }
  // Running low on new videos with subtitles (they're made on your PC): say so now and then, with the
  // button that asks for more. Drills, reels and stories fill in meanwhile.
  if (ctx.waiting && wantsVideos && fresh < 2 && session.types.length >= 1 && session.count - (session.lastSupply ?? -99) >= 12) {
    return { key: `supply:${now}`, type: 'supply', why: '🎬 More videos on the way' };
  }
  if (paced) return pacedCard(state, session, ctx, videos, now);
  const ep = nextSeriesEpisode(state, session, now);
  if (ep && !session.keys.has(ep.id) && session.types.at(-1) !== 'clip') {
    return { key: ep.id, type: 'clip', item: ep, why: ep.ep === 1 ? '🎬 New series for you' : `🎬 Episode ${ep.ep}: next in your series` };
  }
  // Every session opens with something narrated (a voiceover reel, or a story in study mode):
  // it uses the tap that started the session to unlock audio.
  if (!session.types.length) {
    const first = (style !== 'study' && lessonCard(state, session, 'reel', ctx, now)) || lessonCard(state, session, 'clip', ctx, now);
    if (first) return first;
  }
  const due = K.dueWords(state, now);
  const w = { ...STYLE_WEIGHTS[style], review: 0, checkin: 0 };
  w.video *= VIDEO_MIX[state.settings.videoMix] ?? 1;
  if (!pool.length) w.video = 0;
  if (!ctx.pictures?.length) w.picture = 0;
  w.review = due.length ? Math.min(10, 3 + due.length) * (style === 'scroll' ? 0.7 : 1) : 0;
  w.checkin = checkinWords(state).length >= 6 ? 3 : 0;
  if (!state.settings.speaking) w.speak = 0;
  // Authored formats fade as you run out of fresh ones (re-runs still come back, just less).
  for (const t of ['reel', 'clip', 'fact']) w[t] *= 0.3 + 0.7 * freshShare(state, t, now);
  // Level-aware: measure words are an HSK 1–3 staple; beyond that, less of them.
  const L = state.profile.level;
  if (L >= 3.5) w.measure *= 0.5;
  // Weak skills get more practice (and strong ones a little less).
  for (const [type, skill] of Object.entries(SKILL_OF)) if (w[type]) w[type] *= S.needFactor(state, skill);
  for (const k in w) w[k] *= Math.exp(0.6 * (state.profile.formatAffinity[k] ?? 0));
  const last = session.types.at(-1);
  const last2 = session.types.at(-2);
  if (session.types.length < 3) for (const k of INTERACTIVE) w[k] = 0; // open with a hook
  // Drills rarely come back to back; in "scroll" (where they're meant to be a quick break) never.
  if (INTERACTIVE.has(last)) for (const k of INTERACTIVE) w[k] *= style === 'scroll' ? 0 : 0.15;
  if (last && last !== 'clip' && last !== 'video') w[last] *= 0.1;
  if (last && last === last2) w[last] = 0;

  for (let attempt = 0; attempt < 4; attempt++) {
    const type = weightedPick(w);
    if (!type) return null;
    const spec = buildCard(type, state, session, ctx, videos, now, due);
    if (spec) return spec;
    w[type] = 0;
  }
  return null;
}

function buildCard(type, state, session, ctx, videos, now, due) {
  if (type === 'video') return videoCard(state, session, videos, now);
  if (LESSON_TYPES.includes(type)) return lessonCard(state, session, type, ctx, now);
  if (type === 'quiz') return quizCard(state, now);
  if (type === 'review') return reviewSpec(state, due, now);
  if (type === 'starred') return starredSpec(state, session, now);
  if (type === 'speak') return speakCard(state, session, now);
  if (type === 'checkin') return checkinCard(state, now);
  if (type === 'tone') return toneCard(state, now);
  if (type === 'picture') return pictureSpec(state, session, ctx, now);
  if (type === 'listen') return listenSpec(state, session, now);
  if (type === 'speed') return speedSpec(state, now);
  if (type === 'measure') return measureSpec(state, session, ctx, now);
  if (type === 'series') {
    const ep = nextSeriesEpisode(state, session, now);
    if (!ep || session.keys.has(ep.id)) return null;
    session.seriesShown = true;
    return { key: ep.id, type: 'clip', item: ep, why: ep.ep === 1 ? '🎬 New series for you' : `🎬 Episode ${ep.ep}: next in your series` };
  }
  return null;
}

/**
 * The video moment for a word's review ({ vid, start, end }): where you ⭐ starred it, else where you met it, unless
 * that video can't play now. null when there is none.
 */
export const reviewClip = (state, zh, now = Date.now()) => {
  const skip = (vid) => isBroken(state, vid, now);
  return starredClip(state, zh, skip) || K.metClip(state, zh, skip);
};

// ── ⭐ a word you starred: fill the gap in the line where you starred it ──────
const STARRED_REST = 12 * HOUR; // the same starred word comes back in a card at most twice a day
/** Starred words that can make a card now: one of their moments has a line with the word in it. */
function starredCandidates(state, now) {
  return starredWords(state).filter((e) => !(e.seen && now - e.seen < STARRED_REST) && e.m.some((m) => lineHas(m.line, e.zh)));
}
const lineHas = (line, zh) => Boolean(line) && parseLine(line).some((t) => t.t === 'w' && t.zh === zh);
export const starredReady = (state, now = Date.now()) => starredWords(state).length >= 1 && starredCandidates(state, now).length > 0;

/**
 * A "⭐ a word you starred" card: the line where you starred it with the word blanked out, and four words to pick
 * from (other starred words first, so they're told apart). Words you're learning and haven't seen in a while come first.
 */
export function starredSpec(state, session, now = Date.now()) {
  const cands = starredCandidates(state, now).filter((e) => !session?.keys?.has(`starred:${e.zh}`));
  if (!cands.length) return null;
  const weight = (e) => {
    const r = state.words[e.zh];
    const dueSoon = r?.s === K.LEARNING && r.due <= now + 6 * HOUR ? 2 : r?.s === K.LEARNING ? 1.2 : 0.6;
    const rest = e.seen ? Math.min(3, (now - e.seen) / DAY) : 3;
    return dueSoon * (0.5 + rest) * (1 + (e.miss || 0) * 0.3);
  };
  const pick = weightedPick(Object.fromEntries(cands.map((e) => [e.zh, weight(e)])));
  const e = cands.find((x) => x.zh === pick) || cands[0];
  const moment = e.m.find((m) => lineHas(m.line, e.zh));
  const len = [...e.zh].length;
  const others = starredWords(state).map((x) => x.zh).filter((zh) => zh !== e.zh && !moment.line.includes(zh));
  const sameLen = (zh) => Math.abs([...zh].length - len) <= 1;
  const fromVocab = shuffle([...vocab().values()].filter((w) => w && w.zh !== e.zh && w.gloss && [...w.zh].length === len && !moment.line.includes(w.zh)).map((w) => w.zh)).slice(0, 12);
  const distract = [...shuffle(others.filter(sameLen)), ...fromVocab].filter((zh, i, a) => a.indexOf(zh) === i).slice(0, 3);
  if (distract.length < 2) return null;
  return { key: `starred:${e.zh}`, type: 'starred', word: e.zh, moment, options: shuffle([e.zh, ...distract]), why: '⭐ A word you starred' };
}

/** A flashcard for the most overdue word. If you met it in a video, the card can replay that moment (`clip`). */
export function reviewSpec(state, due = K.dueWords(state), now = Date.now()) {
  if (!due.length) return null;
  const clip = reviewClip(state, due[0], now);
  return { key: `review:${due[0]}:${now}`, type: 'review', word: due[0], ...(clip ? { clip } : {}), why: S.whyWeak(state, 'vocab', `🔁 Due for review (${due.length} waiting)`) };
}

/** "scroll": videos back to back; every few swipes, one learning card; now and then a fresh reel. */
function pacedCard(state, session, ctx, videos, now) {
  session.gap ??= nextGap(state);
  if (session.types.length && session.sinceLearn >= session.gap) {
    const spec = learningCard(state, session, ctx, now);
    if (spec) return spec;
  }
  if (session.types.length >= 2 && session.count - (session.lastReel ?? -99) >= 10 && rnd() < REEL_SHARE) {
    const reel = freshReel(state, session, ctx, now);
    if (reel) return reel;
  }
  return videoCard(state, session, videos, now) || learningCard(state, session, ctx, now) || lessonCard(state, session, 'reel', ctx, now);
}

/** The learning slot: mostly quick drills and reviews, sometimes a picture word, a story or a series episode. */
function learningCard(state, session, ctx, now) {
  const due = K.dueWords(state, now);
  const w = { ...LEARN_SLOT };
  w.review = due.length ? Math.min(6, 2 + 0.5 * due.length) : 0;
  w.checkin = checkinWords(state).length >= 6 ? 2 : 0;
  w.starred = starredReady(state, now) ? 1.6 : 0; // ⭐ words you starred come back in the line you starred them in
  if (!state.settings.speaking) w.speak = 0;
  if (!ctx.pictures?.length) w.picture = 0;
  for (const t of ['clip', 'fact']) w[t] *= 0.3 + 0.7 * freshShare(state, t, now);
  if (state.profile.level >= 3.5) w.measure *= 0.5;
  for (const [type, skill] of Object.entries(SKILL_OF)) if (w[type]) w[type] *= S.needFactor(state, skill);
  for (const k in w) w[k] *= Math.exp(0.6 * (state.profile.formatAffinity[k] ?? 0));
  const ep = nextSeriesEpisode(state, session, now);
  w.series = ep && !session.seriesShown && !session.keys.has(ep.id) ? 1.5 : 0;
  // Vary them: not the same kind of learning card twice in a row.
  const lastLearn = session.types.findLast(isLearningCard);
  if (lastLearn && w[lastLearn]) w[lastLearn] *= 0.2;
  for (let attempt = 0; attempt < 6; attempt++) {
    const type = weightedPick(w);
    if (!type) return null;
    const spec = buildCard(type, state, session, ctx, [], now, due);
    if (spec) return spec;
    w[type] = 0;
  }
  return null;
}

/** A 配音 reel you haven't seen this week (null when you've seen them all lately). */
function freshReel(state, session, ctx, now) {
  const fresh = (i) => !(state.history[i.id] && now - state.history[i.id].last < REEL_FRESH_DAYS * DAY);
  return lessonCard(state, session, 'reel', ctx, now, fresh);
}

/** Share of a format's items you haven't seen in the last two days. */
export function freshShare(state, type, now = Date.now()) {
  const pool = items.filter((i) => i.type === type && !i.series);
  if (!pool.length) return 0;
  return pool.filter((i) => !(state.history[i.id] && now - state.history[i.id].last < 2 * DAY)).length / pool.length;
}

function lessonCard(state, session, type, ctx, now, only = null) {
  const all = [...items, ...(ctx.customItems || [])].filter((i) => i.type === type && !i.series);
  let pool = all.filter((i) => !session.keys.has(i.id) && (!only || only(i)));
  if (!pool.length && only) return null;
  if (!pool.length) {
    // Long session: everything of this type was shown, so allow re-runs of the least recent.
    const recent = new Set([...session.keys].slice(-40));
    pool = all.filter((i) => !recent.has(i.id));
  }
  if (!pool.length) return null;
  const scored = pool.map((item) => ({ item, ...scoreItem(state, item, session, now) }));
  let pick;
  let explore = false;
  if (rnd() < 0.12) {
    // exploration: something outside your usual topics, still at a comfortable level
    const sorted = [...scored].sort((a, b) => a.interest - b.interest);
    const low = sorted.slice(0, Math.max(3, Math.floor(sorted.length / 3))).filter((s) => s.comp > 0.3);
    if (low.length) { pick = low[Math.floor(rnd() * low.length)]; explore = true; }
  }
  pick ||= pickTop(scored);
  if (!pick) return null;
  return { key: pick.item.id, type, item: pick.item, explore, why: why(state, { ...pick, explore }, pick.item) };
}

function videoCard(state, session, videos, now) {
  const { pool, rerun } = videoPool(state, session, videos, now);
  const scored = pool.map((v) => {
    const sc = { v, ...scoreVideo(state, v, session, now) };
    // A re-run: the ones you liked or watched to the end come back first.
    if (rerun) { const h = state.history[v.id]; sc.score += (h?.liked ? 0.6 : 0) + (h?.done ? 0.3 : 0); }
    return sc;
  });
  const pick = pickTop(scored, 4);
  if (!pick) return null;
  const v = pick.v;
  const topic = topTopicLabel(state, v.topics);
  const whyText = rerun ? `🔁 Watch it again · ${topic}`
    : v.custom ? '📌 You added this'
    : pick.rv >= 2 ? `🔁 ${pick.rv} of your review words are in this one`
    : pick.kw > 0.15 ? `💡 Like other videos you watched all the way · ${topic}`
    : (session.boost?.ch?.[v.ch] || 0) > 0.2 ? `🔥 More from ${v.channel?.name || 'this channel'}`
    : pick.fit > 0.75 && v.subInfo?.l === 'zh' ? `🎯 Right at your level · ${topic}`
    : hasSubs(v) ? `✨ Tap-able subtitles · ${topic}`
    : `📺 ${topic}`; // (every video in the feed has subtitles, except ones you pasted subtitles for yourself)
  return { key: v.id, type: 'video', video: v, why: whyText, ...(rerun ? { rerun: true } : {}) };
}

// ── generated interactive cards ─────────────────────────────────────────────
let VOCAB = null;
const vocab = () => (VOCAB ||= vocabulary());
const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Words worth quizzing, best first: due → recently looked up → near your level, unseen. */
export function quizTargets(state, now = Date.now()) {
  const due = K.dueWords(state, now);
  const looked = Object.entries(state.words).filter(([, r]) => r.s === K.LEARNING && r.looks > 0 && now - r.last < 3 * DAY).map(([zh]) => zh);
  const L = state.profile.level;
  const near = [...vocab().values()].filter((w) => w.level >= Math.floor(L) && w.level <= Math.ceil(L + 0.5) && w.level < 4 && K.status(state, w.zh) === K.UNSEEN).map((w) => w.zh);
  return [...new Set([...due, ...looked, ...shuffle(near).slice(0, 20)])];
}

function distractors(target, n, key) {
  const info = vocab().get(target) || lookupWord(target);
  const pool = [...vocab().values()].filter((w) => w.zh !== target && w.gloss && w.level <= Math.max(3, info?.level || 3) && w[key] !== info?.[key]);
  const sameLen = pool.filter((w) => [...w.zh].length === [...target].length && Math.abs((w.level || 3) - (info?.level || 3)) <= 1);
  const src = sameLen.length >= n * 2 ? sameLen : pool;
  const out = [];
  const seen = new Set([info?.[key]]);
  for (const w of shuffle(src)) { if (out.length >= n) break; if (seen.has(w[key])) continue; seen.add(w[key]); out.push(w); }
  return out;
}

export function quizCard(state, now = Date.now(), forceWord = null) {
  const targets = forceWord ? [forceWord] : quizTargets(state, now);
  for (const zh of targets.slice(0, 6)) {
    const info = vocab().get(zh) || lookupWord(zh);
    if (!info?.gloss) continue;
    const ex = exampleFor(zh);
    // Sub-type: weighted towards whichever skill needs it most.
    const nWords = ex ? ex.line.tokens.filter((t) => t.t === 'w').length : 0;
    const kinds = { meaning: 2 * S.needFactor(state, 'vocab'), reverse: S.needFactor(state, 'vocab'), listen: S.needFactor(state, 'listening') };
    if (nWords >= 3) kinds.cloze = 2 * S.needFactor(state, 'grammar');
    if (info.syl?.length <= 3) kinds.tone = S.needFactor(state, 'tones');
    if (nWords >= 3 && nWords <= 8) kinds.scramble = S.needFactor(state, 'grammar');
    const qtype = weightedPick(kinds);
    const skill = QUIZ_SKILL[qtype];
    const base = { key: `quiz:${qtype}:${zh}:${now}`, type: 'quiz', qtype, skill, word: zh, info, example: ex, why: S.whyWeak(state, skill, K.status(state, zh) === K.LEARNING ? '🔁 Quick check on a word you\'re learning' : '🌱 Preview a word at your level') };
    if (qtype === 'meaning' || qtype === 'listen') {
      const opts = shuffle([{ label: shortGloss(info.gloss), correct: true }, ...distractors(zh, 3, 'gloss').map((w) => ({ label: shortGloss(w.gloss), correct: false }))]);
      if (opts.length < 4) continue;
      return { ...base, options: opts };
    }
    if (qtype === 'reverse' || qtype === 'cloze') {
      const opts = shuffle([{ label: zh, py: info.py, correct: true }, ...distractors(zh, 3, 'zh').map((w) => ({ label: w.zh, py: w.py, correct: false }))]);
      if (opts.length < 4) continue;
      return { ...base, options: opts };
    }
    if (qtype === 'tone') {
      const opts = toneOptions(info.syl.map(toneNum));
      if (opts.length < 3) continue;
      return { ...base, options: opts };
    }
    if (qtype === 'scramble') {
      const words = ex.line.tokens.filter((t) => t.t === 'w');
      return { ...base, tiles: shuffle(words.map((t, i) => ({ zh: t.zh, py: t.py, i }))), answer: words.map((t) => t.zh) };
    }
  }
  return null;
}

export const QUIZ_SKILL = { meaning: 'vocab', reverse: 'vocab', listen: 'listening', cloze: 'grammar', scramble: 'grammar', tone: 'tones' };

// ── level-aware drills (cards in js/cards/drills.js) ────────────────────────
const hanLen = (s) => s.replace(/[^\u3400-\u9fff]/g, '').length;
const firstGloss = (g) => shortGloss(g, 22);

/** Sentence length (in characters) that suits your level, nudged by listening accuracy. */
export function listenRange(state) {
  const L = state.profile.level;
  const d = S.difficulty(state, 'listening');
  const [lo, hi] = L < 2 ? [4, 9] : L < 3 ? [6, 13] : L < 4 ? [8, 17] : [10, 22];
  const shift = Math.round(d * 3);
  return [Math.max(3, lo + shift), Math.max(lo + shift + 3, hi + shift)];
}

/** 🎧 Hear a sentence you can mostly understand (~85–95% known words), then pick its meaning. */
export function listenSpec(state, session, now = Date.now()) {
  const [minLen, maxLen] = listenRange(state);
  const pool = [];
  for (const it of items) {
    if (!['clip', 'fact', 'reel'].includes(it.type)) continue;
    it.lines.forEach((line, idx) => {
      if (!line.en || line.en.length > 90) return;
      const n = hanLen(line.zh);
      if (n >= minLen && n <= maxLen && !session.keys.has(`listen:${it.id}:${idx}`)) pool.push({ it, line, idx, n });
    });
  }
  if (pool.length < 4) return null;
  const scored = pool.map((p) => {
    let known = 0, cnt = 0;
    for (const t of p.line.tokens) if (t.t === 'w') { cnt++; known += K.pKnown(state, t.zh, wordLevel(t.zh)); }
    const c = cnt ? known / cnt : 1;
    const seen = state.history[p.it.id]?.done ? 0.35 : 0; // learning on top of learning: replay what you've met
    return { p, score: -3 * Math.abs(c - 0.9) + seen + 0.5 * interestScore(state, p.it.topics) + (rnd() - 0.5) * 0.5 };
  });
  const pick = pickTop(scored, 8)?.p;
  if (!pick) return null;
  // Two wrong answers: English lines of a similar length from other items.
  const others = shuffle(pool.filter((o) => o.it.id !== pick.it.id && o.line.en !== pick.line.en && Math.abs(o.line.en.length - pick.line.en.length) < 30));
  const wrong = [];
  for (const o of others) { if (wrong.length >= 2) break; if (!wrong.includes(o.line.en)) wrong.push(o.line.en); }
  if (wrong.length < 2) return null;
  const d = S.difficulty(state, 'listening');
  const base = state.settings.rate || 0.9;
  const rate = Math.round(Math.min(1, Math.max(0.6, base * (d < -0.4 ? 0.85 : d > 0.5 ? 1.08 : 1))) * 100) / 100;
  return {
    key: `listen:${pick.it.id}:${pick.idx}`, type: 'listen', src: pick.it, line: pick.line, topics: pick.it.topics, rate,
    options: shuffle([{ label: pick.line.en, correct: true }, ...wrong.map((label) => ({ label, correct: false }))]),
    why: S.whyWeak(state, 'listening', '🎧 Ears first, text after'),
  };
}

/** ⚡ Six words against the clock: due + recently looked-up + a couple you "know" + new ones at your level. */
export function speedSpec(state, now = Date.now()) {
  const d = S.difficulty(state, 'vocab');
  const known = Object.entries(state.words).filter(([, r]) => r.s === K.KNOWN).map(([zh]) => zh);
  const want = [...quizTargets(state, now).slice(0, 7), ...shuffle(known).slice(0, 2)];
  const infos = [...new Set(want)].map((zh) => vocab().get(zh) || lookupWord(zh)).filter((w) => w?.gloss && [...w.zh].length <= 4);
  const words = shuffle(infos).slice(0, 6).map((info) => {
    const alt = distractors(info.zh, 1, 'gloss')[0];
    return alt ? { zh: info.zh, info, options: shuffle([{ label: firstGloss(info.gloss), correct: true }, { label: firstGloss(alt.gloss), correct: false }]) } : null;
  }).filter(Boolean);
  if (words.length < 5) return null;
  return {
    key: `speed:${now}`, type: 'speed', words, secs: d > 0.4 ? 4 : d < -0.4 ? 7 : 5, showPy: state.profile.level < 2.2 || d < -0.5,
    why: S.whyWeak(state, 'vocab', '⚡ Quick-fire recall'),
  };
}

/** 📏 一 ＿ 猫: a noun at your level (with a photo when there is one), pick its measure word. */
export function measureSpec(state, session, ctx = {}, now = Date.now()) {
  const L = state.profile.level;
  const pics = new Set(ctx.pictures || []);
  const nouns = measureNouns().filter((n) => (n.info.level || 3) <= Math.ceil(L + 0.5) && !session.keys.has(`measure:${n.zh}`));
  if (!nouns.length) return null;
  const scored = nouns.map((n) => {
    const s = K.status(state, n.zh);
    const special = [...n.ok].some((m) => m !== '个'); // 一个人 is less interesting than 一条鱼
    const h = state.history[`measure:${n.zh}`];
    return { n, score: (pics.has(n.zh) ? 0.5 : 0) + (s === K.LEARNING ? 0.3 : 0) + (special ? 0.6 : 0) - (h ? 0.5 : 0) + (rnd() - 0.5) * 0.8 };
  });
  const pick = pickTop(scored, 6)?.n;
  if (!pick) return null;
  const ok = [...pick.ok];
  const answer = ok.find((m) => m !== '个') || ok[0];
  const wrong = shuffle(MEASURES.map((r) => r.m).filter((m) => !pick.ok.has(m) && m !== '个')).slice(0, 3);
  return {
    key: `measure:${pick.zh}`, type: 'measure', noun: pick, answer, options: shuffle([answer, ...wrong]),
    topics: exampleFor(pick.zh)?.item.topics || ['language'],
    why: S.whyWeak(state, 'grammar', '📏 Measure words: 一 ＿ ？'),
  };
}

export function toneOptions(tones) {
  const correct = tones.join('-');
  const set = new Set([correct]);
  const opts = [{ label: correct, correct: true }];
  let guard = 0;
  while (opts.length < 4 && guard++ < 80) {
    const alt = tones.map((t) => (rnd() < 0.5 ? t : 1 + Math.floor(rnd() * 4))).join('-');
    if (!set.has(alt)) { set.add(alt); opts.push({ label: alt, correct: false }); }
  }
  return shuffle(opts);
}

export function toneNum(syl) {
  const marks = { 1: /[āēīōūǖ]/, 2: /[áéíóúǘ]/, 3: /[ǎěǐǒǔǚ]/, 4: /[àèìòùǜ]/ };
  for (const t of [1, 2, 3, 4]) if (marks[t].test(syl)) return t;
  return 5;
}

export function checkinWords(state) {
  const L = state.profile.level;
  return Object.entries(state.words)
    .filter(([zh, r]) => r.s === K.UNSEEN && r.pass >= 2 && wordLevel(zh) && wordLevel(zh) <= Math.ceil(L + 1))
    .sort((a, b) => b[1].pass - a[1].pass)
    .map(([zh]) => zh);
}

function checkinCard(state, now) {
  const words = checkinWords(state).slice(0, 8);
  if (words.length < 6) return null;
  return { key: `checkin:${now}`, type: 'checkin', words: shuffle(words).slice(0, 6), why: '🧠 You\'ve seen these a few times. Know them?' };
}

function toneCard(state, now) {
  const L = state.profile.level;
  const pool = [...vocab().values()].filter((w) => w.syl?.length === 2 && w.level <= Math.ceil(L) && w.level < 4 && !w.syl.some((s) => toneNum(s) === 5));
  if (!pool.length) return null;
  const w = pool[Math.floor(rnd() * pool.length)];
  return { key: `tone:${w.zh}:${now}`, type: 'tone', word: w.zh, info: w, options: toneOptions(w.syl.map(toneNum)), why: S.whyWeak(state, 'tones', '🎵 Tone ear training') };
}

/** 看图 picture card: a photo word near your level, new words first, then ones due for review. */
function pictureSpec(state, session, ctx, now) {
  const words = (ctx.pictures || []).filter((zh) => !session.keys.has(`pic:${zh}`));
  if (!words.length) return null;
  const L = state.profile.level;
  const scored = words.map((zh) => {
    const info = lookupWord(zh);
    const lvl = info?.level ?? 4;
    const r = state.words[zh];
    const s = r?.s ?? K.UNSEEN;
    let score = s === K.UNSEEN ? 1 : s === K.LEARNING ? (r.due <= now ? 1.3 : 0.7) : 0.2;
    if (!lvl) score *= 0.5; // names / places
    score += 0.5 * Math.exp(-((Math.max(1, lvl) - (L + 0.3)) ** 2) / 2);
    const h = state.history[`pic:${zh}`];
    if (h) score -= 0.3 + Math.exp(-(now - h.last) / (48 * HOUR));
    const topics = exampleFor(zh)?.item.topics || ['daily'];
    score += 0.6 * interestScore(state, topics) + (rnd() - 0.5) * 0.4;
    return { zh, topics, s, score };
  });
  const pick = pickTop(scored, 5);
  if (!pick) return null;
  return {
    key: `pic:${pick.zh}`, type: 'picture', word: pick.zh,
    item: { id: `pic:${pick.zh}`, topics: pick.topics, words: [pick.zh], freq: new Map([[pick.zh, 1]]) },
    why: pick.s === K.UNSEEN ? '🖼️ New word: picture first' : pick.s === K.LEARNING ? '🔁 Picture review' : '🖼️ Quick picture',
  };
}

function speakCard(state, session, now) {
  const seen = items.filter((i) => state.history[i.id]?.done && i.lines.length);
  const pool = (seen.length >= 3 ? seen : items.filter((i) => i.type === 'clip')).flatMap((item) =>
    item.lines.map((line, idx) => ({ item, line, idx })).filter(({ line }) => line.zh.replace(/[^一-鿿]/g, '').length >= 4 && line.zh.replace(/[^一-鿿]/g, '').length <= 14));
  const scored = pool.map((p) => {
    let known = 0, n = 0;
    for (const t of p.line.tokens) if (t.t === 'w') { n++; known += K.pKnown(state, t.zh, wordLevel(t.zh)); }
    return { p, score: (n ? known / n : 0) + (rnd() - 0.5) * 0.3 };
  }).filter((s) => s.score > 0.7);
  const pick = pickTop(scored, 6);
  if (!pick) return null;
  return { key: `speak:${pick.p.item.id}:${pick.p.idx}:${now}`, type: 'speak', item: pick.p.item, line: pick.p.line, why: S.whyWeak(state, 'speaking', '🗣️ Shadow a line you\'ve heard') };
}

function milestone(state, session, now) {
  if (session.types.length !== 2) return null;
  const today = todayKey(now);
  const streak = streakDays(state, now);
  if (streak >= 2 && !state.flags?.[`streak:${today}`]) {
    state.flags = { ...(state.flags || {}), [`streak:${today}`]: true };
    return { key: `milestone:streak:${today}`, type: 'milestone', kind: 'streak', value: streak, why: '🔥 Streak' };
  }
  return null;
}

export function streakDays(state, now = Date.now()) {
  let n = 0;
  for (let d = 0; d < 400; d++) {
    const key = todayKey(now - d * DAY);
    const day = state.daily[key];
    if (day && (day.ms >= 60e3 || day.cards >= 5)) n++;
    else if (d > 0) break;
  }
  return n;
}

// ── learning from your reactions ────────────────────────────────────────────
/** What a card is remembered under in state.history (measure-word cards have no item, so their key is used). */
export const historyId = (spec) => spec.item?.id || spec.video?.id || (spec.type === 'measure' ? spec.key : null);

/**
 * A card came on screen: remember it right away, so reloading (or closing the app) never serves
 * the same reel or video again as if it were new. How you reacted is learned when you move on.
 */
export function markShown(state, spec, now = Date.now()) {
  // Cards since the last learning card you actually saw (carried into your next visit by nextCard).
  const pace = (state.pace ||= { since: 0 });
  pace.since = isLearningCard(spec.type) ? 0 : (pace.since || 0) + 1;
  const id = historyId(spec);
  if (!id || spec.type === 'milestone') return;
  const h = (state.history[id] ||= { n: 0, last: 0, dwell: 0 });
  h.last = now;
  h.shown = (h.shown || 0) + 1;
}

/**
 * signals = { dwell, expected, completed, liked, saved, notInterested, lookups, replays }
 * Returns the engagement score in [-1, 1] that was applied.
 */
export function learn(state, spec, signals, now = Date.now(), session = null) {
  if (signals.autoSkipped) return 0; // the app moved on by itself (e.g. the video failed to play): not your verdict
  const id = historyId(spec);
  const topics = spec.item?.topics || spec.video?.topics || [];
  let e;
  if (signals.notInterested) e = -1;
  else if (signals.dwell < 1200 && !signals.liked) e = -0.5;
  else {
    const r = signals.expected ? signals.dwell / signals.expected : 1;
    e = r < 0.3 ? -0.2 : r < 0.8 ? 0.15 : 0.45;
    if (signals.liked) e += 0.35;
    if (signals.saved) e += 0.25;
    e += 0.08 * Math.min(signals.lookups || 0, 3) + 0.12 * Math.min(signals.replays || 0, 2);
    e += 0.15 * Math.min(signals.stars || 0, 2); // you ⭐ starred words in it: it mattered to you
  }
  e = Math.max(-1, Math.min(1, e));
  const lr = signals.notInterested ? 0.35 : 0.12;
  const aff = state.profile.affinity;
  for (const t of topics) aff[t] = round(clamp((aff[t] ?? 0) + lr * (e - (aff[t] ?? 0))));
  const fa = state.profile.formatAffinity;
  fa[spec.type] = round(clamp((fa[spec.type] ?? 0) + 0.06 * (e - (fa[spec.type] ?? 0))));
  if (spec.video) {
    const ch = spec.video.ch;
    const ca = (state.profile.channelAffinity ||= {});
    if ((ca[ch] ?? 0) > -0.95) ca[ch] = round(clamp((ca[ch] ?? 0) + 0.15 * (e - (ca[ch] ?? 0))));
    // Running engagement per channel; old evidence fades slowly so tastes can change.
    const cs = ((state.profile.channelStats ||= {})[ch] ||= { n: 0, s: 0 });
    cs.n = round(cs.n * 0.97 + 1);
    cs.s = round(cs.s * 0.97 + e);
    // Title words of videos you finish, replay or like (and of ones you skip, negatively).
    if (Math.abs(e) >= 0.15) {
      const kw = (state.profile.kw ||= {});
      for (const t of titleTokens(spec.video)) kw[t] = round(clamp((kw[t] || 0) + 0.25 * (e - (kw[t] || 0))));
      const keys = Object.keys(kw);
      if (keys.length > 400) keys.sort((a, b) => Math.abs(kw[a]) - Math.abs(kw[b])).slice(0, keys.length - 400).forEach((k) => delete kw[k]);
    }
  }
  if (session?.boost) {
    if (spec.video) session.boost.ch[spec.video.ch] = clamp((session.boost.ch[spec.video.ch] || 0) + 0.5 * e);
    for (const t of topics) session.boost.topic[t] = clamp((session.boost.topic[t] || 0) + 0.3 * e);
  }
  // How you treat learning cards ("scroll" style) sets how often they come: answered → a little
  // more often; flicked past → less.
  if (isLearningCard(spec.type)) {
    const took = signals.completed ? 0.5 : signals.dwell < 1500 ? -0.6 : -0.1;
    const t = state.profile.learnTaste || 0;
    state.profile.learnTaste = round(clamp(t + 0.12 * (took - t)));
  }
  if (id) {
    const h = (state.history[id] ||= { n: 0, last: 0, dwell: 0 });
    h.n++;
    h.last = now;
    h.dwell += Math.round(signals.dwell || 0);
    if (signals.completed) h.done = true;
    if (signals.liked) h.liked = true;
    if (signals.saved) h.saved = true;
    if (signals.notInterested) h.notInterested = true;
  }
  return e;
}

// ── follow-up: a quick check on a word from the clip you just watched ──────
/**
 * After a reel, story or subtitled video you actually watched, pick one new word from what was on
 * screen (one you didn't tap) and queue a one-tap question about it a few cards later: retrieval
 * soon after meeting a word is what makes it stick. At most one every five cards.
 */
export function noteFollowUp(state, session, spec, card, signals) {
  if (!session || session.count - (session.lastFollowUp ?? -99) < 5 || session.followUp) return null;
  const engaged = signals.completed || signals.dwell >= 0.6 * (signals.expected || 10000);
  if (!engaged || signals.notInterested) return null;
  let lines = [];
  let src = null;
  if (spec.item?.lines?.length && ['clip', 'reel', 'fact'].includes(spec.type)) { lines = spec.item.lines; src = spec.type === 'reel' ? 'reel' : 'clip'; }
  else if (spec.video && card?.seenLines?.length) { lines = card.seenLines; src = 'video'; }
  if (!lines.length) return null;
  const L = state.profile.level;
  let best = null;
  for (const line of lines) {
    for (const t of line.tokens) {
      if (t.t !== 'w' || card?.looked?.has(t.zh) || [...t.zh].length > 4) continue;
      const info = wordInfo(t);
      if (info.name || !info.gloss || K.status(state, t.zh) === K.KNOWN) continue;
      const p = K.pKnown(state, t.zh, info.level);
      if (p >= 0.55) continue;
      // Useful words first: near your level, in the dictionary, not too obscure.
      const score = -Math.abs(info.level - (L + 0.5)) + (info.inDict ? 0.5 : 0) - p + rnd() * 0.3;
      if (!best || score > best.score) best = { score, word: t.zh, info, line };
    }
  }
  if (!best) return null;
  // A word from a video's subtitles remembers where in the video it was said, so the quiz can replay it.
  const { start, end } = best.line;
  const clip = src === 'video' && spec.video?.vid && spec.video.platform !== 'ig' && Number.isFinite(start) && Number.isFinite(end) && end > start
    ? { vid: spec.video.vid, start, end } : null;
  session.followUp = { word: best.word, info: best.info, line: best.line, src, clip, title: spec.item?.titleZh || spec.video?.title || '' };
  return session.followUp;
}

function followUpSpec(state, session, now) {
  const fu = session.followUp;
  const lastBefore = session.lastFollowUp;
  session.followUp = null;
  session.lastFollowUp = session.count;
  const label = (x) => shortGloss(x.gloss);
  const opts = shuffle([{ label: label(fu.info), correct: true }, ...distractors(fu.word, 3, 'gloss').map((w) => ({ label: label(w), correct: false }))]);
  if (opts.length < 4) return null;
  const name = fu.title ? `“${fu.title.length > 22 ? `${fu.title.slice(0, 21)}…` : fu.title}”` : '';
  const from = { reel: `the reel ${name}`, clip: `the story ${name}`, video: name || 'a video you watched' }[fu.src] || 'a clip you watched';
  const clip = fu.clip && !isBroken(state, fu.clip.vid, now) ? fu.clip : null;
  return {
    key: `followup:${fu.word}:${now}`, type: 'quiz', qtype: 'context', skill: 'vocab', word: fu.word, info: fu.info,
    example: { item: null, line: fu.line }, options: opts, ...(clip ? { clip } : {}), why: `🎬 Remember this? From ${from.trim()}`,
    queued: { followUp: fu, lastFollowUp: lastBefore }, // how it was queued, so it can be put back (see requeueFollowUp)
  };
}

/**
 * A planned follow-up quiz is being taken back (the cards ahead are planned again): queue its word
 * again, and let the next one wait as long as it did before, so the quiz isn't lost.
 */
export function requeueFollowUp(session, spec) {
  if (!spec?.queued) return;
  session.followUp = spec.queued.followUp;
  session.lastFollowUp = spec.queued.lastFollowUp;
}

const clamp = (x) => Math.max(-1, Math.min(1, x));
const round = (x) => Math.round(x * 1000) / 1000;

/** Debug/insight helper for the Stats page: your strongest topics. */
export function topTopics(state, n = 6) {
  return Object.keys(TOPICS).map((t) => ({ t, w: topicWeight(state, t), aff: state.profile.affinity[t] ?? 0 })).sort((a, b) => b.w - a.w).slice(0, n);
}

export { byId };
