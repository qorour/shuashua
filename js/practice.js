// The cards that make you remember: reviews, starred words, quizzes, drills and follow-up questions. Each function
// picks a word or a line and returns a card spec (js/cards/* draws it). Pure logic, no DOM. js/recommender.js
// decides when one comes and passes everything here on as its own.
import { items, wordLevel, wordInfo, lookupWord, shortGloss, sensesOf, exampleFor, vocabulary, MEASURES, measureNouns } from './content.js';
import confusables from '../data/confusables.js';
import * as K from './knowledge.js';
import * as S from './skills.js';
import { infoOf, sampleFor } from './lex.js';
import { isBroken } from './store.js';
import { isStarred, starredWords, starredClip } from './stars.js';
import { parseLine } from './text.js';
import { interestScore } from './taste.js';
import { rnd, weightedPick, pickTop, shuffle } from './random.js';

const HOUR = 3.6e6;
const DAY = 864e5;

// ── words asked this visit ──────────────────────────────────────────────────
const ASK_REST = 12; // cards before the same word may be asked again

/** Was this word asked a few cards ago? Cards are planned ahead, so the answer to that one may not even be in yet. */
const askedLately = (session, zh) => Boolean(session) && session.count - (session.asked?.[zh] ?? -Infinity) < ASK_REST;

/** The review queue without the words asked a few cards ago. */
export const waitingWords = (state, session, now = Date.now()) => K.reviewQueue(state, now).filter((zh) => !askedLately(session, zh));

/** Remember which words a planned card asks (a new object every time, so a session snapshot keeps the old one). */
export function noteAsked(session, spec) {
  const words = spec.type === 'speed' ? spec.words.map((w) => w.zh) : ['quiz', 'review', 'starred'].includes(spec.type) ? [spec.word] : [];
  if (words.length) session.asked = { ...session.asked, ...Object.fromEntries(words.map((zh) => [zh, session.count])) };
}

// ── reviews and ⭐ starred words ─────────────────────────────────────────────

/** The video moment of a kept line, as a clip a card can play. null when it has none, or that video can't play now. */
const clipOf = (state, m, now) => (m?.vid && !isBroken(state, m.vid, now) ? { vid: m.vid, start: m.start, end: m.end } : null);

/**
 * The video moment for a word's review ({ vid, start, end }): where you ⭐ starred it, else where you tapped it, else
 * where you met it, unless that video can't play now. null when there is none.
 */
export const reviewClip = (state, zh, now = Date.now()) => {
  const skip = (vid) => isBroken(state, vid, now);
  return starredClip(state, zh, skip) || clipOf(state, state.lex?.[zh]?.m, now) || K.metClip(state, zh, skip);
};

/**
 * A flashcard for the first word in the queue the app can say something about: its meaning, or at least the line you
 * starred it in. If you met it in a video, the card can replay that moment (`clip`).
 */
export function reviewSpec(state, due = K.reviewQueue(state), now = Date.now()) {
  const zh = due.find((w) => infoOf(state, w) || (isStarred(state, w) && state.starred[w].m.some((m) => m.line)));
  if (!zh) return null;
  const clip = reviewClip(state, zh, now);
  return { key: `review:${zh}:${now}`, type: 'review', word: zh, ...(clip ? { clip } : {}), why: S.whyWeak(state, 'vocab', isStarred(state, zh) ? '⭐ Starred · due for review' : '🔁 Due for review') };
}

// ── ⭐ a word you starred: fill the gap in the line where you starred it ──────
const STARRED_REST = 12 * HOUR; // the same starred word comes back in a card at most twice a day

/** Starred words that can make a card now: one of their moments has a line with the word in it. */
function starredCandidates(state, now) {
  return starredWords(state).filter((e) => K.status(state, e.zh) !== K.IGNORED && !(e.seen && now - e.seen < STARRED_REST) && e.m.some((m) => lineHas(m.line, e.zh)));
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
  const moments = e.m.filter((m) => lineHas(m.line, e.zh));
  const moment = moments.find((m) => hanLen(m.line) <= LONG_LINE) || moments[0]; // (newest first)
  const len = [...e.zh].length;
  const others = starredWords(state).map((x) => x.zh).filter((zh) => zh !== e.zh);
  const sameLen = (zh) => Math.abs([...zh].length - len) <= 1;
  const first = shuffle(others.filter((zh) => sameLen(zh) && K.status(state, zh) !== K.IGNORED));
  // Never one that would fit the gap too (高兴 and 快乐 both do), so no look-alikes either.
  const distract = distractors(state, e.zh, 3, { lookalike: false, avoid: moment.line, first }).map((w) => w.zh);
  if (distract.length < 2) return null;
  return { key: `starred:${e.zh}`, type: 'starred', word: e.zh, moment, options: shuffle([e.zh, ...distract]), why: '⭐ A word you starred' };
}

// ── which word to quiz ──────────────────────────────────────────────────────
let VOCAB = null;
const vocab = () => (VOCAB ||= vocabulary());

/**
 * Words worth quizzing, best first: due → tapped lately and never answered yet → near your level, unseen. Only words
 * the app has a meaning for (built-in, or saved in your notebook), so one without can't block the ones behind it.
 */
export function quizTargets(state, now = Date.now(), session = null) {
  const looked = Object.entries(state.words).filter(([, r]) => r.s === K.LEARNING && !r.parked && r.looks > 0 && r.iv < 1 && now - r.last < 3 * DAY).map(([zh]) => zh);
  const L = state.profile.level;
  const near = [...vocab().values()].filter((w) => w.level >= Math.floor(L) && w.level <= Math.ceil(L + 0.5) && w.level < 4 && K.status(state, w.zh) === K.UNSEEN).map((w) => w.zh);
  return [...new Set([...K.reviewQueue(state, now), ...looked, ...shuffle(near).slice(0, 20)])].filter((zh) => infoOf(state, zh) && !askedLately(session, zh));
}

// ── wrong answers worth telling apart ───────────────────────────────────────
const ALIKE = new Map(); // word → [{ zh, tip }]: the words it gets mixed up with (data/confusables.js)
for (const [a, b, tip] of confusables) for (const [x, y] of [[a, b], [b, a]]) ALIKE.set(x, [...(ALIKE.get(x) || []), { zh: y, tip }]);

/** How to tell two easily confused words apart, or null when they aren't a known pair. */
export const mixUpTip = (a, b) => ALIKE.get(a)?.find((x) => x.zh === b)?.tip || null;

const sense = (s) => s.toLowerCase().replace(/^(to|a|an|the) /, '');
const spoken = (info) => (info.syl || []).join('').toLowerCase();

/**
 * Wrong answers for a question about `target`: n words with their meaning. A random word can be ruled out without
 * knowing the answer, so in this order: one that is easily confused with it, words you're learning yourself, words
 * around its level you don't know yet, and only then anything. Never one that would also be right (a shared meaning).
 *   lookalike  false in a "fill the gap": two confusable words can both fit it
 *   byEar      true when you only hear the word: one that sounds the same would also be right
 *   avoid      the line shown: a word already in it is no choice
 *   first      words to use before any others, when they can't be right too
 */
export function distractors(state, target, n, { lookalike = true, byEar = false, avoid = '', first = [] } = {}) {
  const info = infoOf(state, target) || { zh: target, gloss: '', level: 3 };
  const len = [...target].length;
  const senses = new Set(sensesOf(info.gloss).map(sense));
  const labels = new Set([shortGloss(info.gloss)]);
  const out = [];
  const take = (zhs, max) => {
    for (const zh of zhs) {
      if (out.length >= max) return;
      if (zh === target || out.some((w) => w.zh === zh) || (avoid && avoid.includes(zh))) continue;
      const w = infoOf(state, zh);
      if (!w || !w.level || labels.has(shortGloss(w.gloss)) || sensesOf(w.gloss).some((x) => senses.has(sense(x)))) continue; // (level 0: a name)
      if (byEar && spoken(w) === spoken(info)) continue;
      labels.add(shortGloss(w.gloss));
      out.push(w);
    }
  };
  const sameLen = (zh) => [...zh].length === len;
  const learning = shuffle(Object.keys(state.words).filter((zh) => state.words[zh].s === K.LEARNING && sameLen(zh)));
  const words = [...vocab().values()].filter((w) => w?.gloss);
  const near = shuffle(words.filter((w) => sameLen(w.zh) && Math.abs(w.level - (info.level || 3)) <= 1)).map((w) => w.zh);
  take(first, n);
  if (lookalike) {
    const shares = len > 1 ? [...learning, ...near].filter((zh) => [...zh].some((c) => target.includes(c))) : [];
    take([...shuffle((ALIKE.get(target) || []).map((x) => x.zh)), ...shares], 1);
  }
  take(learning, n);
  take(near.filter((zh) => K.pKnown(state, zh, wordLevel(zh)) < 0.75), n);
  take(near, n);
  take(shuffle(words.filter((w) => w.level <= Math.max(3, info.level || 3))).map((w) => w.zh), n);
  return out;
}
const glossOptions = (info, wrong) => shuffle([{ label: shortGloss(info.gloss), correct: true, zh: info.zh }, ...wrong.map((w) => ({ label: shortGloss(w.gloss), correct: false, zh: w.zh }))]);
const wordOptions = (info, wrong) => shuffle([{ label: info.zh, py: info.py, correct: true, zh: info.zh }, ...wrong.map((w) => ({ label: w.zh, py: w.py, correct: false, zh: w.zh }))]);

// ── a quiz on one word ──────────────────────────────────────────────────────
export const QUIZ_SKILL = { meaning: 'vocab', reverse: 'vocab', context: 'vocab', listen: 'listening', cloze: 'grammar', scramble: 'grammar', tone: 'tones' };

/**
 * Does this kind of question test the word itself? Putting a sentence in order or picking the tones trains that skill
 * only: getting it wrong says nothing about knowing what the word means, so its reviews stay as they are.
 */
export const testsWord = (qtype) => !['scramble', 'tone'].includes(qtype);

/** Which questions suit a word, by the days between its reviews: recognise it where you met it, then alone, then produce it. */
const STAGES = [[1, ['context']], [4, ['meaning', 'listen']], [10, ['reverse', 'cloze']], [Infinity, ['cloze', 'listen', 'scramble']]];
const LONG_LINE = 32; // characters: a longer line you met it in doesn't fit a question on a phone

/** A quiz on the word that needs it most (or on forceWord). session: words asked a moment ago are left out. */
export function quizCard(state, now = Date.now(), forceWord = null, session = null) {
  const targets = forceWord ? [forceWord] : quizTargets(state, now, session);
  for (const zh of targets.slice(0, 6)) {
    let info = infoOf(state, zh);
    if (!info) continue;
    let ex = sampleFor(state, zh);
    if (ex?.moment && hanLen(ex.line.zh) > LONG_LINE) ex = exampleFor(zh) || ex;
    const nWords = ex ? ex.line.tokens.filter((t) => t.t === 'w').length : 0;
    const iv = state.words[zh]?.iv || 0;
    const suits = STAGES.find(([days]) => iv < days)[1];
    // The kind that suits the word most, then whichever skill needs it most.
    const kinds = {};
    const add = (kind, w) => { kinds[kind] = w * (suits.includes(kind) ? 3 : 1) * S.needFactor(state, QUIZ_SKILL[kind]); };
    add('meaning', 2);
    add('listen', 1);
    if (nWords >= 2) add('context', 1);
    if (iv >= 1) add('reverse', 1);
    if (iv >= 1 && nWords >= 3) add('cloze', 2);
    if (info.syl?.length && info.syl.length <= 3) add('tone', 0.5);
    if (iv >= 4 && nWords >= 3 && nWords <= 8) add('scramble', 1);
    const qtype = weightedPick(kinds);
    const skill = QUIZ_SKILL[qtype];
    const clip = clipOf(state, ex?.moment, now);
    if (qtype === 'context') { // what it means in this line: 还 is "still", but in 还书 it is "to give back"
      const here = wordInfo(ex.line.tokens.find((t) => t.t === 'w' && t.zh === zh));
      if (here.gloss && !here.name) info = here;
    }
    const base = { key: `quiz:${qtype}:${zh}:${now}`, type: 'quiz', qtype, skill, word: zh, info, example: ex, ...(clip ? { clip } : {}),
      why: S.whyWeak(state, skill, K.status(state, zh) !== K.LEARNING ? '🌱 Preview a word at your level' : ex?.moment ? '🔁 A word you tapped' : '🔁 Quick check on a word you\'re learning') };
    if (qtype === 'tone') {
      const opts = toneOptions(info.syl.map(toneNum));
      if (opts.length < 3) continue;
      return { ...base, options: opts };
    }
    if (qtype === 'scramble') {
      const words = ex.line.tokens.filter((t) => t.t === 'w');
      return { ...base, tiles: shuffle(words.map((t, i) => ({ zh: t.zh, py: t.py, i }))), answer: words.map((t) => t.zh) };
    }
    const wrong = distractors(state, zh, 3, qtype === 'cloze' ? { lookalike: false, avoid: ex.line.zh } : { byEar: qtype === 'listen' });
    if (wrong.length < 3) continue;
    return { ...base, options: qtype === 'reverse' || qtype === 'cloze' ? wordOptions(info, wrong) : glossOptions(info, wrong) };
  }
  return null;
}

// ── level-aware drills (cards in js/cards/drills.js) ────────────────────────
const hanLen = (s) => s.replace(/[^\u3400-\u9fff]/g, '').length;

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

const ROUND = 6; // words in a speed round
const REVERSE_FROM = 4; // days between reviews from which a speed round asks for the word itself, not its meaning

/**
 * ⚡ Six words against the clock: the first ones in your review queue, with one "known" word whose next check has come
 * (words marked known in bulk at setup first). Words you've had for a few days are asked the other way round: which
 * word means this? With nothing waiting, words you tapped lately and new ones at your level fill it up.
 *   session  words asked a moment ago are left out
 *   recap    exactly these words instead, the first six the app can ask (see recapSpec)
 */
export function speedSpec(state, now = Date.now(), { session = null, recap = null } = {}) {
  const d = S.difficulty(state, 'vocab');
  const short = (zhs) => zhs.filter((zh) => [...zh].length <= 4 && infoOf(state, zh));
  const waiting = short(recap || quizTargets(state, now, session));
  const known = recap ? [] : Object.keys(state.words).filter((zh) => state.words[zh].s === K.KNOWN && state.words[zh].due <= now);
  const check = short(shuffle(known).sort((a, b) => Boolean(state.words[a].reps) - Boolean(state.words[b].reps)).slice(0, 5))[0];
  const picked = waiting.slice(0, check ? ROUND - 1 : ROUND);
  if (check) picked.push(check);
  const words = shuffle(picked).map((zh) => {
    const info = infoOf(state, zh);
    const wrong = distractors(state, zh, 2);
    if (wrong.length < 2) return null;
    const label = (w) => shortGloss(w.gloss, 22);
    const reverse = (state.words[zh]?.iv || 0) >= REVERSE_FROM;
    return { zh, info, ask: reverse ? 'word' : 'meaning',
      options: reverse ? wordOptions(info, wrong) : shuffle([{ label: label(info), correct: true, zh }, ...wrong.map((w) => ({ label: label(w), correct: false, zh: w.zh }))]) };
  }).filter(Boolean);
  if (words.length < (recap ? 3 : 5)) return null;
  return {
    key: `${recap ? 'recap' : 'speed'}:${now}`, type: 'speed', words, secs: d > 0.4 ? 5 : d < -0.4 ? 8 : 6, showPy: state.profile.level < 2.2 || d < -0.5,
    ...(recap ? { recap: true } : {}), why: recap ? '⚡ Words you tapped just now' : S.whyWeak(state, 'vocab', '⚡ Quick-fire recall'),
  };
}

const RECAP_AFTER = 10; // cards into a visit
const RECAP_REST = 3 * HOUR; // an app that stays open all day gets its next one after a break this long
const RECAP_TAPPED = 4; // the newest words you tapped, then the review queue

/** Words you tapped this visit (since its last recap) and haven't been asked about since, newest first. */
const tappedNow = (state, session) => {
  const from = Math.max(session.startedAt, session.recap?.t || 0);
  return Object.keys(state.words)
    .filter((zh) => { const r = state.words[zh]; return r.s === K.LEARNING && !r.parked && r.tap >= from && !(r.at >= r.tap); })
    .sort((a, b) => state.words[b].tap - state.words[a].tap);
};

/**
 * Once a visit, a while in: a quick round on the words you tapped just now, then the review queue. Being asked 5 to 15
 * minutes after meeting a word is what makes it stick, and the next chance could be days away. When you haven't tapped
 * anything it's an ordinary round on words that are due (and tapping something later still brings the recap).
 */
export function recapSpec(state, session, now = Date.now()) {
  const may = (last) => session.count - (last?.n || 0) >= RECAP_AFTER && (!last || now - last.t > RECAP_REST);
  if (!may(session.recap)) return null;
  const due = waitingWords(state, session, now);
  const tapped = tappedNow(state, session).filter((zh) => infoOf(state, zh) && !askedLately(session, zh));
  if (tapped.length) return speedSpec(state, now, { recap: [...new Set([...tapped.slice(0, RECAP_TAPPED), ...due, ...tapped])] });
  return may(session.round) && due.length >= ROUND ? speedSpec(state, now, { session }) : null;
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

const CHECKIN_QUEUE = 30; // with this many reviews waiting, a check-in would only add to the pile

/** Words you've read a few times without tapping them, to ask "do you know these?". Only ones at your level the app can explain. */
export function checkinWords(state, now = Date.now()) {
  if (K.reviewQueue(state, now).length > CHECKIN_QUEUE) return [];
  const L = state.profile.level;
  return Object.entries(state.words)
    .filter(([zh, r]) => r.s === K.UNSEEN && r.pass >= 2 && wordLevel(zh) && wordLevel(zh) <= Math.ceil(L + 0.5) && lookupWord(zh)?.gloss)
    .sort((a, b) => b[1].pass - a[1].pass)
    .map(([zh]) => zh);
}

export function checkinCard(state, now) {
  const words = checkinWords(state, now).slice(0, 8);
  if (words.length < 6) return null;
  return { key: `checkin:${now}`, type: 'checkin', words: shuffle(words).slice(0, 6), why: '🧠 You\'ve seen these a few times. Know them?' };
}

export function toneCard(state, now) {
  const L = state.profile.level;
  const pool = [...vocab().values()].filter((w) => w.syl?.length === 2 && w.level <= Math.ceil(L) && w.level < 4 && !w.syl.some((s) => toneNum(s) === 5));
  if (!pool.length) return null;
  const w = pool[Math.floor(rnd() * pool.length)];
  return { key: `tone:${w.zh}:${now}`, type: 'tone', word: w.zh, info: w, options: toneOptions(w.syl.map(toneNum)), why: S.whyWeak(state, 'tones', '🎵 Tone ear training') };
}

/** 看图 picture card: a photo word near your level, new words first, then ones due for review. */
export function pictureSpec(state, session, ctx, now) {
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

export function speakCard(state, session, now) {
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

// ── follow-up: a quick check on a word from the clip you just watched ──────
const ASKED_REST = 2 * DAY; // a word you answered in the last two days makes no new follow-up
const FOLLOWUP_KEEPS = 48 * HOUR; // a question you never got to still makes sense on your next visit
const FOLLOWUP_FADES = 15; // cards: after that, a word from a fresher clip takes its place

/**
 * After a reel, story or subtitled video you actually watched, pick one word from what was on screen and queue a
 * one-tap question about it for a few cards later: retrieval soon after meeting a word is what makes it stick. A word
 * you tapped there comes first (you told the app you want it), else a new one near your level. At most one every five
 * cards. It's also kept in state.pendingFollowUp, so a short visit doesn't lose it (see recallFollowUp).
 */
export function noteFollowUp(state, session, spec, card, signals, now = Date.now()) {
  if (!session || session.count - (session.lastFollowUp ?? -99) < 5) return null;
  const queued = session.followUp && session.count - (session.followUp.n || 0) < FOLLOWUP_FADES ? session.followUp : null;
  if (queued?.tapped) return null;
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
      if (t.t !== 'w' || [...t.zh].length > 4) continue;
      const tapped = Boolean(card?.looked?.has(t.zh));
      const own = wordInfo(t);
      const info = own.gloss ? own : infoOf(state, t.zh);
      const s = K.status(state, t.zh);
      if (own.name || !info || s === K.KNOWN || s === K.IGNORED || now - (state.words[t.zh]?.at || 0) < ASKED_REST) continue;
      const p = K.pKnown(state, t.zh, info.level);
      if (!tapped && p >= 0.6) continue;
      // The ones you tapped, then useful ones: near your level, in the word list, not too obscure.
      const score = (tapped ? 5 : 0) - Math.abs(info.level - (L + 0.5)) + (own.inDict ? 0.5 : 0) - p + rnd() * 0.3;
      if (!best || score > best.score) best = { score, word: t.zh, info, line, tapped };
    }
  }
  if (!best || (queued && !best.tapped)) return null; // one is queued already: only a word you tapped takes its place
  // A word from a video's subtitles remembers where in the video it was said, so the quiz can replay it.
  const { start, end, tokens, en, zh } = best.line;
  const clip = src === 'video' && spec.video?.vid && spec.video.platform !== 'ig' && Number.isFinite(start) && Number.isFinite(end) && end > start
    ? { vid: spec.video.vid, start, end } : null;
  session.followUp = { word: best.word, info: best.info, line: { tokens, en, zh }, src, clip, title: spec.item?.titleZh || spec.video?.title || '', tapped: best.tapped, n: session.count, t: now };
  state.pendingFollowUp = session.followUp;
  return session.followUp;
}

/** A new visit: a question queued last time and never shown comes back, unless it's old or the word was answered since. */
export function recallFollowUp(state, session, now = Date.now()) {
  const p = state.pendingFollowUp;
  if (!p || session.followUp) return;
  const s = K.status(state, p.word);
  const usable = now - p.t < FOLLOWUP_KEEPS && p.line?.tokens?.length && p.info?.gloss && s !== K.KNOWN && s !== K.IGNORED && !(state.words[p.word]?.at > p.t);
  if (usable) session.followUp = { ...p, n: 0 }; else state.pendingFollowUp = null;
}

/** The question is on screen: no need to keep it for the next visit. */
export function followUpShown(state, spec) {
  if (spec.queued && state.pendingFollowUp?.word === spec.word) state.pendingFollowUp = null;
}

export function followUpSpec(state, session, now) {
  const fu = session.followUp;
  const lastBefore = session.lastFollowUp;
  session.followUp = null;
  session.lastFollowUp = session.count;
  const wrong = distractors(state, fu.word, 3);
  if (wrong.length < 3) return null;
  const name = fu.title ? `“${fu.title.length > 22 ? `${fu.title.slice(0, 21)}…` : fu.title}”` : '';
  const from = { reel: `the reel ${name}`, clip: `the story ${name}`, video: name || 'a video you watched' }[fu.src] || 'a clip you watched';
  const clip = fu.clip && !isBroken(state, fu.clip.vid, now) ? fu.clip : null;
  return {
    key: `followup:${fu.word}:${now}`, type: 'quiz', qtype: 'context', skill: 'vocab', word: fu.word, info: fu.info,
    example: { item: null, line: fu.line }, options: glossOptions(fu.info, wrong), ...(clip ? { clip } : {}), why: `🎬 Remember this? From ${from.trim()}`,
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
