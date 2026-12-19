// What you know vs. what you don't. Pure functions over state.words (no DOM), so the
// recommender, the UI and the Node tests all share one model.
//
// Each word record:  s  status 0 unseen · 1 learning · 2 known · 3 ignored
//                    iv interval (days) · due (ms) · ease · reps · lapses
//                    seen (times shown) · pass (shown, not looked up) · looks (lookups) · last · first
//                    wild (light reviews from videos since your last real answer) · dueTap (when you looked
//                    it up while it was due for review)
import { isStarred } from './stars.js';

export const UNSEEN = 0, LEARNING = 1, KNOWN = 2, IGNORED = 3;
const DAY = 864e5;
const HOUR = 36e5;
const MIN = 6e4;
export const KNOWN_AFTER_DAYS = 21; // interval at which a learning word graduates to "known"
export const STAR_PACE = 0.6; //       ⭐ starred words: review gaps grow at 60% of the usual pace

export function rec(state, zh) {
  return state.words[zh] || null;
}

function ensure(state, zh, now) {
  let r = state.words[zh];
  if (!r) r = state.words[zh] = { s: UNSEEN, iv: 0, due: 0, ease: 2.5, reps: 0, lapses: 0, seen: 0, pass: 0, looks: 0, last: 0, first: now };
  return r;
}

export const status = (state, zh) => state.words[zh]?.s ?? UNSEEN;

/**
 * Probability you already know a word. Tracked words use their history; untracked words
 * fall back to a prior from your estimated HSK level vs. the word's level.
 */
export function pKnown(state, zh, wordLevel) {
  const r = state.words[zh];
  if (r?.s === KNOWN || r?.s === IGNORED) return r.s === IGNORED ? 1 : 0.96;
  if (r?.s === LEARNING) return Math.min(0.9, 0.35 + 0.55 * Math.min(1, r.iv / KNOWN_AFTER_DAYS));
  const L = state.profile.level;
  let p;
  if (!wordLevel) p = 1; // names
  else if (wordLevel <= Math.floor(L)) p = 0.88;
  else if (wordLevel <= L + 0.5) p = 0.55;
  else if (wordLevel >= 4) p = 0.1;
  else p = 0.25;
  // Seen several times without needing to look it up → probably fine.
  if (r?.pass) p += (1 - p) * (1 - Math.pow(0.85, r.pass)) * 0.6;
  return p;
}

/**
 * A word you're learning that is due for review (or will be within a few hours): meeting it now
 * is a good moment to practise it.
 */
export const isReviewDue = (r, now = Date.now()) => r?.s === LEARNING && r.due <= now + 6 * HOUR;

/** You tapped a word to see what it means. */
export function lookup(state, zh, now = Date.now()) {
  const r = ensure(state, zh, now);
  r.looks++;
  r.last = now;
  // It was due for review (after you had already learned it once) and you needed to look it up:
  // remembered for "reviews in the wild" below.
  if (isReviewDue(r, now) && r.iv > 0) r.dueTap = now;
  if (r.s === UNSEEN) { r.s = LEARNING; r.iv = 0; r.due = now + 10 * MIN; }
  else if (r.s === LEARNING) r.due = Math.min(r.due || Infinity, now + 10 * MIN);
  return r;
}

/**
 * Words shown on a card you actually watched/read. `looked` = words you tapped there.
 * `rewatch` = you've seen this very card in the last few days: it still counts as a sighting, but not
 * as another "read it and needed no help" pass, so watching one video over and over can't make you
 * look like you know its words.
 */
export function expose(state, words, looked = new Set(), now = Date.now(), { rewatch = false } = {}) {
  for (const zh of words) {
    const r = ensure(state, zh, now);
    r.seen++;
    r.last = now;
    if (!looked.has(zh) && !rewatch) r.pass++;
  }
}

/** Spaced-repetition grade: 0 again · 1 hard · 2 good · 3 easy. */
export function grade(state, zh, q, now = Date.now()) {
  const r = ensure(state, zh, now);
  r.reps++;
  r.last = now;
  r.wild = 0; // a real answer: light reviews from videos start counting again from here
  delete r.dueTap; // and a tap on this word while it was due is settled by that answer (no second slip when the video card closes)
  if (q === 0) {
    r.lapses++;
    r.ease = Math.max(1.3, r.ease - 0.2);
    r.iv = 0;
    r.due = now + 10 * MIN;
    r.s = LEARNING;
    return r;
  }
  if (q === 1) { r.iv = r.iv < 1 ? 0.5 : Math.max(1, r.iv * 1.2); r.ease = Math.max(1.3, r.ease - 0.15); }
  else if (q === 2) r.iv = r.iv < 1 ? 1 : r.iv < 3 ? 3 : r.iv * r.ease;
  else { r.iv = r.iv < 1 ? 4 : r.iv * r.ease * 1.3; r.ease += 0.15; }
  // ⭐ A word you starred comes back sooner: its gaps grow at a slower pace (so it also takes longer to count as known).
  if (isStarred(state, zh)) r.iv = Math.max(0.3, r.iv * STAR_PACE);
  r.iv = Math.round(r.iv * 10) / 10;
  r.due = now + r.iv * DAY;
  r.s = r.iv >= KNOWN_AFTER_DAYS ? KNOWN : LEARNING;
  return r;
}

// ── reviews in the wild ─────────────────────────────────────────────────────
const WILD_MAX = 2; // light reviews a word can get between two real answers (then it waits for a real one)
const WILD_GAP = 30 * MIN; // a word touched in the last half hour (looked up, just seen) gets no light review
const WILD_PUSH_DAYS = 2; // a light review moves the next real review back by this much at most

/**
 * A word due for review was in a video's subtitles while you watched. If you read past it without
 * tapping it, that counts as a light successful review: its interval grows a little (more for a
 * Mandarin video, where you also heard it), up to a week at most, and never makes the word "known"
 * by itself. Light reviews are small on purpose: the next real review moves back by two days at
 * most, and a word gets two of them between real answers, so it always comes back to the Review tab
 * to be answered for real (that is the only way it can graduate). Nothing counts for a word you
 * only just learned (no interval yet) or touched in the last half hour, so a lookup followed by
 * another video is not a "review". If you had to look a due word up, that's a lapse: back to the
 * start, like "Again".
 *   lines   the subtitle lines that were on screen ([{ start, end, tokens }])
 *   looked  words you tapped on that card
 *   since   when the card came on screen (lookups after it count as lapses)
 *   engaged false when you skimmed past: lapses still count, light reviews don't
 * Call it before expose() (which marks the words as just seen), as watchedSubtitles does.
 * → { passed: [words], lapsed: [words] }
 */
export function wildReviews(state, lines, looked = new Set(), { now = Date.now(), since = 0, credit = 1.15, engaged = true, minSecs = 1 } = {}) {
  const passed = [], lapsed = [];
  const done = new Set();
  for (const line of lines || []) {
    const longEnough = !(line.end - line.start < minSecs); // a line that flashed by isn't a review
    for (const tok of line.tokens || []) {
      if (tok.t !== 'w' || done.has(tok.zh)) continue;
      const r = state.words[tok.zh];
      if (!r || r.s !== LEARNING) continue;
      if (looked.has(tok.zh)) {
        done.add(tok.zh);
        if (r.dueTap && r.dueTap >= since) { lapse(r, now); lapsed.push(tok.zh); }
        continue;
      }
      if (!engaged || !longEnough || !isReviewDue(r, now)) continue;
      // Only a word you have really answered once (an interval), not touched just now, and not already
      // credited twice since its last real answer.
      if (!(r.iv > 0) || !(now - (r.last || 0) > WILD_GAP) || (r.wild || 0) >= WILD_MAX) continue;
      done.add(tok.zh);
      wild(r, now, credit);
      passed.push(tok.zh);
    }
  }
  return { passed, lapsed };
}

/**
 * One light review: a small step up the interval ladder (under a week, never graduation) and the
 * next real review moved back a little, but never by a whole interval.
 */
function wild(r, now, credit) {
  r.wild = (r.wild || 0) + 1;
  if (r.iv < 7) r.iv = Math.round(Math.min(7, Math.max(r.iv * credit, r.iv + 0.5)) * 10) / 10;
  r.due = Math.max(r.due, now + Math.min(r.iv, WILD_PUSH_DAYS) * DAY);
  r.last = now;
}

/** You needed to look up a word that was due: same as answering "Again", a little gentler on ease. */
function lapse(r, now) {
  r.lapses++;
  r.ease = Math.max(1.3, r.ease - 0.15);
  r.iv = 0;
  r.due = now + 10 * MIN;
  r.wild = 0;
  delete r.dueTap;
  r.last = now;
}

// ── moments: where you met a word ───────────────────────────────────────────
const MET_PER_WORD = 2;
const MET_WORDS = 300;

/**
 * Remember the video moments where words you're learning were said (the subtitle line's start and
 * end), so a quiz or review can play that bit of the video again. A couple per word, newest first,
 * for at most a few hundred words.
 */
export function noteMet(state, lines, vid, now = Date.now()) {
  if (!vid) return 0;
  const met = (state.met ||= {});
  let n = 0;
  for (const line of lines || []) {
    if (!Number.isFinite(line.start) || !Number.isFinite(line.end) || line.end <= line.start) continue;
    for (const tok of line.tokens || []) {
      if (tok.t !== 'w' || state.words[tok.zh]?.s !== LEARNING) continue;
      const m = { vid, start: line.start, end: line.end, t: now };
      met[tok.zh] = [m, ...(met[tok.zh] || []).filter((x) => x.vid !== vid)].slice(0, MET_PER_WORD);
      n++;
    }
  }
  const words = Object.keys(met);
  if (words.length > MET_WORDS) {
    words.sort((a, b) => (met[a][0]?.t || 0) - (met[b][0]?.t || 0)).slice(0, words.length - MET_WORDS).forEach((w) => delete met[w]);
  }
  return n;
}

/** The latest video moment for a word → { vid, start, end } or null. `skip(vid)` leaves out videos that can't play. */
export function metClip(state, zh, skip = () => false) {
  const m = (state.met?.[zh] || []).find((x) => !skip(x.vid));
  return m ? { vid: m.vid, start: m.start, end: m.end } : null;
}

/**
 * You moved on from a subtitled video. What its subtitles do for your word model, in one place:
 *   • the words on screen count as sightings (a re-run adds no extra "passes"),
 *   • due words you read past without tapping count as light reviews, and ones you tapped as lapses,
 *   • the moment each word you're learning was said is remembered, so a quiz can replay it.
 *   words    subtitle words that were on screen        lines   the subtitle lines that were on screen
 *   looked   words you tapped on that card              since   when the card came on screen
 *   engaged  you watched it (not just flicked past)      heard   the video is in Mandarin (you also heard the words)
 *   wild     false = Settings → "reviews while you watch" is off
 * → { passed: [words], lapsed: [words] }
 */
export function watchedSubtitles(state, { vid = null, words = [], lines = [], looked = new Set(), since = 0, engaged = true, rewatch = false, heard = false, wild = true, now = Date.now() } = {}) {
  // Light reviews first: they look at when a word was last touched, and expose() touches every word on screen.
  const out = wild ? wildReviews(state, lines, looked, { now, since, engaged, credit: heard ? 1.3 : 1.15 }) : { passed: [], lapsed: [] };
  if (engaged && words.length) expose(state, words, looked, now, { rewatch });
  if (engaged) noteMet(state, lines, vid, now);
  return out;
}

/** Explicit choice from the word sheet / check-in cards. */
export function setStatus(state, zh, s, now = Date.now()) {
  const r = ensure(state, zh, now);
  r.s = s;
  if (s === KNOWN) { r.iv = Math.max(r.iv, 30); r.due = now + r.iv * DAY; }
  if (s === LEARNING) { r.iv = Math.min(r.iv, 1); r.due = now; }
  if (s === UNSEEN) { r.iv = 0; r.due = 0; }
  return r;
}

/** Words due for review, ⭐ starred ones first, then the most overdue. */
export function dueWords(state, now = Date.now()) {
  return Object.entries(state.words)
    .filter(([, r]) => r.s === LEARNING && r.due <= now)
    .sort((a, b) => (isStarred(state, b[0]) - isStarred(state, a[0])) || a[1].due - b[1].due)
    .map(([zh]) => zh);
}

export const learningWords = (state) => Object.entries(state.words).filter(([, r]) => r.s === LEARNING).map(([zh]) => zh);

/**
 * Seed knowledge from the placement check. results = { 1: {shown:[...], unknown:Set}, 2: …, 3: … }
 * Returns the estimated level. Levels you clearly know get marked known in bulk (words you
 * flagged go to learning); a partly-known level only records the words you saw.
 */
export function applyPlacement(state, results, wordsByLevel, now = Date.now()) {
  let level = 1;
  for (const L of [1, 2, 3]) {
    const r = results[L];
    if (!r || !r.shown.length) break;
    const known = r.shown.filter((w) => !r.unknown.has(w)).length / r.shown.length;
    if (known >= 0.85) {
      for (const w of wordsByLevel[L]) if (!r.unknown.has(w) && status(state, w) === UNSEEN) setStatus(state, w, KNOWN, now);
    } else {
      for (const w of r.shown) if (!r.unknown.has(w)) setStatus(state, w, KNOWN, now);
    }
    for (const w of r.unknown) { const x = setStatus(state, w, LEARNING, now); x.due = now; }
    level = L - 1 + known;
    if (known < 0.5) break;
    if (L === 3 && known >= 0.85) level = 3.3;
  }
  return Math.round(Math.max(1, level) * 10) / 10;
}

/** Counts per HSK level for the Words page / stats. */
export function levelBreakdown(state, vocab) {
  const out = { 1: z(), 2: z(), 3: z(), 4: z() };
  function z() { return { total: 0, known: 0, learning: 0, unseen: 0 }; }
  for (const [zh, info] of vocab) {
    const L = Math.min(4, Math.max(1, info.level || 4));
    const s = status(state, zh);
    out[L].total++;
    if (s === KNOWN || s === IGNORED) out[L].known++;
    else if (s === LEARNING) out[L].learning++;
    else out[L].unseen++;
  }
  return out;
}

export function nudgeLevel(state, delta) {
  state.profile.level = Math.round(Math.min(4.5, Math.max(1, state.profile.level + delta)) * 100) / 100;
}
