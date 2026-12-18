// Per-skill accuracy. Every drill answer lands in one skill; the feed then gives more practice
// to whatever you're weakest at, and tunes each drill so you get roughly 80–85% right — hard
// enough to stretch you, easy enough to keep going ("desirable difficulty"). Pure, no DOM.
export const SKILLS = {
  vocab: { emoji: '📚', en: 'Vocabulary', zh: '词汇' },
  listening: { emoji: '🎧', en: 'Listening', zh: '听力' },
  tones: { emoji: '🎵', en: 'Tones', zh: '声调' },
  grammar: { emoji: '🧩', en: 'Grammar & word order', zh: '语法' },
  speaking: { emoji: '🗣️', en: 'Speaking', zh: '口语' },
};

const PRIOR = 0.8; // assumed accuracy before there's any data
const TARGET = 0.82; // the sweet spot drills aim for
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const round = (x) => Math.round(x * 1000) / 1000;

/** Log one answer. weight < 1 for low-stakes answers (e.g. each word in a speed round). */
export function recordSkill(state, skill, correct, weight = 1, now = Date.now()) {
  if (!SKILLS[skill]) return;
  const skills = (state.skills ||= {});
  const s = (skills[skill] ||= { n: 0, ok: 0, ema: PRIOR, last: 0 });
  s.n = round(s.n + weight);
  if (correct) s.ok = round(s.ok + weight);
  // Fast-moving at first, then roughly the last ~10 answers.
  const a = clamp(weight / (s.n + 1), 0.08 * weight, 0.5);
  s.ema = round(s.ema + a * ((correct ? 1 : 0) - s.ema));
  s.last = now;
}

/** Recent accuracy, pulled towards the prior while there are only a few answers. */
export function accuracy(state, skill) {
  const s = state.skills?.[skill];
  if (!s?.n) return PRIOR;
  const trust = s.n / (s.n + 3);
  return trust * s.ema + (1 - trust) * PRIOR;
}

export const answers = (state, skill) => state.skills?.[skill]?.n || 0;

/** −1 = make it easier … 0 … +1 = make it harder. */
export function difficulty(state, skill) {
  return clamp((accuracy(state, skill) - TARGET) / 0.12, -1, 1);
}

/** Weight multiplier for practice cards: weaker skills come up more (0.7 … ~2.5). */
export function needFactor(state, skill) {
  const fresh = answers(state, skill) < 3 ? 0.3 : 0; // try every skill early on
  return clamp(1 + 3 * (TARGET - accuracy(state, skill)), 0.7, 2.2) + fresh;
}

/** Skills sorted weakest first (only ones with enough answers to judge). */
export function ranked(state, min = 4) {
  return Object.keys(SKILLS)
    .filter((k) => answers(state, k) >= min)
    .map((k) => ({ skill: k, acc: accuracy(state, k), n: answers(state, k) }))
    .sort((a, b) => a.acc - b.acc);
}

/** The skill to call out in a card's "why" chip, if it's clearly behind the others. */
export function weakest(state) {
  const r = ranked(state);
  if (r.length < 2) return null;
  return r[0].acc < TARGET - 0.05 && r[0].acc < r[r.length - 1].acc - 0.08 ? r[0] : null;
}

export function whyWeak(state, skill, fallback) {
  const w = weakest(state);
  return w?.skill === skill ? `🎯 Extra ${SKILLS[skill].en.toLowerCase()} practice — you're at ${Math.round(w.acc * 100)}%` : fallback;
}
