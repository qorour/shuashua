// The feed's dice. One place, so tests can make every choice repeatable (setRandom).
let source = Math.random;
export const setRandom = (fn) => { source = fn; };
/** A number from 0 up to 1. */
export const rnd = () => source();

/** Draw a key from { key: weight }, in proportion to the weights (null when they are all 0). */
export function weightedPick(weights) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((a, [, w]) => a + w, 0);
  if (!total) return null;
  let x = rnd() * total;
  for (const [k, w] of entries) { if ((x -= w) <= 0) return k; }
  return entries.at(-1)[0];
}

/** Pick from the top of a scored list, softly (keeps the feed from being deterministic). */
export function pickTop(scored, k = 3) {
  const top = scored.filter((s) => Number.isFinite(s.score)).sort((a, b) => b.score - a.score).slice(0, k);
  if (!top.length) return null;
  const w = top.map((s, i) => Math.exp(-i * 0.9));
  let x = rnd() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < top.length; i++) if ((x -= w[i]) <= 0) return top[i];
  return top[0];
}

export const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
