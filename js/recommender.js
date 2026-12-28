// The feed algorithm. Pure logic: it reads the state and returns card specs, and it learns
// from how you react to each card. Every spec carries a human-readable `why`, shown as a chip.
//
// Ranking for a lesson card =
//     interest (your picks × what you actually engage with)
//   + comprehensibility (bell curve around ~90% known words, "i+1")
//   + review value (contains words due for spaced repetition)
//   + novelty (fresh > re-run; re-runs allowed once words come due)
//   + a little noise, and an ε chance to explore topics you haven't picked.
import { items, byId, seriesEpisodes, allSeries } from './content.js';
import * as K from './knowledge.js';
import * as S from './skills.js';
import { todayKey } from './store.js';
import {
  STYLE_WEIGHTS, REEL_FRESH_DAYS, styleOf, isLearningCard, topTopicLabel, scoreItem, videoAllowed, videoPool, videoCard, lineUp,
} from './taste.js';
import {
  reviewSpec, starredReady, starredSpec, quizCard, checkinWords, checkinCard, toneCard, pictureSpec, speakCard, listenSpec, speedSpec, recapSpec, measureSpec,
  followUpSpec, recallFollowUp, waitingWords, noteAsked,
} from './practice.js';
import { rnd, setRandom, weightedPick, pickTop } from './random.js';

export * from './taste.js';
export * from './practice.js';
export { setRandom };

const HOUR = 3.6e6;
const DAY = 864e5;

const INTERACTIVE = new Set(['quiz', 'review', 'speak', 'checkin', 'tone', 'listen', 'speed', 'measure']);
const LESSON_TYPES = ['clip', 'reel', 'fact', 'grammar', 'slang', 'idiom', 'hanzi'];

const VIDEO_MIX = { off: 0, low: 0.35, medium: 0.7, high: 1 };

/**
 * "scroll" (TikTok-like) is paced rather than drawn at random: real videos back to back, and one
 * quick learning card (a drill, a review, a picture word, now and then a story) every few swipes.
 * How many videos sit between learning cards depends on Settings → Videos in the feed, and drifts
 * with how you treat the learning cards (answer them → a little more often; skip them → less).
 * These are the weights for what the learning card is; learningCard() adjusts them to what's waiting.
 */
export const LEARN_SLOT = { quiz: 4, listen: 3, speed: 2.5, measure: 1.2, speak: 1.2, tone: 1.2, picture: 1.5, clip: 1.5, fact: 1, slang: 0.8, grammar: 0.4, idiom: 0.2, hanzi: 0.4 };
// With this many words waiting, the slot leans towards the cards that get the most of them answered: a speed round
// asks six words for about the same interruption as a flashcard asks one.
const MANY_DUE = 5;
const SLOT_MANY_DUE = { speed: 7, review: 4 };
const SLOT_FOLLOWUP = 3; // a question about the clip you just watched, when one is queued: one card among the others
const GAPS = { high: [5, 8], medium: [3, 5], low: [1, 3] };
const REEL_SHARE = 0.06; // a 配音 reel now and then, for variety, never one you've seen this week
/** Which skill each drill trains (quiz picks its sub-type by skill too). */
export const SKILL_OF = { listen: 'listening', speed: 'vocab', measure: 'grammar', tone: 'tones', speak: 'speaking', quiz: 'vocab', review: 'vocab' };

export function newSession(now = Date.now()) {
  return {
    startedAt: now, types: [], keys: new Set(), lined: {}, lastTopics: [], lastVideoCh: null, sinceSeries: 0, count: 0, milestones: new Set(),
    boost: { ch: {}, topic: {} }, // this session's momentum: more of what you just loved, less of what you just skipped
    recentCh: [], // channels of the last few videos (fatigue)
    followUp: null, lastFollowUp: -99, // a quick check on a word from the clip you just watched
    asked: {}, // words asked this visit → the card number
    recap: null, round: null, // when this visit's round on the words you tapped just now came { n: card number, t }, and the one on words that are due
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
    types: [...session.types], keys: new Set(session.keys), lined: { ...session.lined }, lastTopics: [...session.lastTopics], milestones: new Set(session.milestones),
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
    recallFollowUp(state, session, now); // …and so does a question you never got to
  }
  // Only videos that can really be shown: the feed's pacing and the supply card count these. (videoPool leaves out the
  // ones already lined up.)
  const videos = (ctx.videos || []).filter((v) => videoAllowed(state, v, now));
  const spec = planCard(state, session, ctx, videos, now) || lessonCard(state, session, 'clip', ctx, now);
  if (!spec) return null;
  session.types.push(spec.type);
  session.keys.delete(spec.key); // re-insert so insertion order = recency
  if (spec.video) lineUp(state, session, spec.key); else session.keys.add(spec.key);
  noteAsked(session, spec);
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

function planCard(state, session, ctx, videos, now) {
  const m = milestone(state, session, now);
  if (m) return m;
  const style = styleOf(state);
  const { pool, fresh } = videoPool(state, session, videos, now);
  const wantsVideos = (VIDEO_MIX[state.settings.videoMix] ?? 1) > 0; // Settings → Videos in the feed isn't "Off"
  const paced = style === 'scroll' && pool.length > 0 && wantsVideos;
  // A word from the clip you just watched, a few cards on (never right after another drill). When the feed is paced
  // it takes its turn in the learning slot instead: on top of it, it would keep pushing the other learning cards away.
  if (!paced && session.followUp && followUpReady(session) && !INTERACTIVE.has(session.types.at(-1))) {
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
  const due = waitingWords(state, session, now);
  if (!INTERACTIVE.has(session.types.at(-1))) {
    const recap = recapCard(state, session, now);
    if (recap) return recap;
  }
  const w = { ...STYLE_WEIGHTS[style], review: 0, checkin: 0 };
  w.video *= VIDEO_MIX[state.settings.videoMix] ?? 1;
  if (!pool.length) w.video = 0;
  if (!ctx.pictures?.length) w.picture = 0;
  w.review = due.length ? Math.min(10, 3 + due.length) * (style === 'scroll' ? 0.7 : 1) : 0;
  w.checkin = checkinWords(state, now).length >= 6 ? 3 : 0;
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

const followUpReady = (session) => session.types.length >= 3; // every visit opens with a few cards to enjoy

/** Once a visit: a quick round on the words you tapped just now (or, with nothing tapped yet, on words that are due). */
function recapCard(state, session, now) {
  const spec = recapSpec(state, session, now);
  if (spec) session[spec.recap ? 'recap' : 'round'] = { n: session.count, t: now };
  return spec;
}

function buildCard(type, state, session, ctx, videos, now, due) {
  if (type === 'follow') return followUpSpec(state, session, now);
  if (type === 'video') return videoCard(state, session, videos, now);
  if (LESSON_TYPES.includes(type)) return lessonCard(state, session, type, ctx, now);
  if (type === 'quiz') return quizCard(state, now, null, session);
  if (type === 'review') return reviewSpec(state, due, now);
  if (type === 'starred') return starredSpec(state, session, now);
  if (type === 'speak') return speakCard(state, session, now);
  if (type === 'checkin') return checkinCard(state, now);
  if (type === 'tone') return toneCard(state, now);
  if (type === 'picture') return pictureSpec(state, session, ctx, now);
  if (type === 'listen') return listenSpec(state, session, now);
  if (type === 'speed') return speedSpec(state, now, { session });
  if (type === 'measure') return measureSpec(state, session, ctx, now);
  if (type === 'series') {
    const ep = nextSeriesEpisode(state, session, now);
    if (!ep || session.keys.has(ep.id)) return null;
    session.seriesShown = true;
    return { key: ep.id, type: 'clip', item: ep, why: ep.ep === 1 ? '🎬 New series for you' : `🎬 Episode ${ep.ep}: next in your series` };
  }
  return null;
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

/**
 * The learning slot: the words you tapped first (once a visit as a round of their own, then mostly speed rounds and
 * reviews), with drills for the other skills, and sometimes a picture word, a story or a series episode.
 */
function learningCard(state, session, ctx, now) {
  const due = waitingWords(state, session, now);
  const recap = recapCard(state, session, now);
  if (recap) return recap;
  const w = { ...LEARN_SLOT };
  w.review = due.length ? 2 + 0.5 * due.length : 0;
  if (due.length >= MANY_DUE) Object.assign(w, SLOT_MANY_DUE);
  w.follow = session.followUp && followUpReady(session) ? SLOT_FOLLOWUP : 0;
  w.checkin = checkinWords(state, now).length >= 6 ? 2 : 0;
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
  if (lastLearn && w[lastLearn]) w[lastLearn] *= lastLearn === 'speed' ? 0.5 : 0.2; // (a speed round asks new words every time)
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

export { byId };
