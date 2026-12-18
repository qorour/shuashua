// Dictionary parsing + lookup (DOM-free; shared with the Node validator).
import { joinSyllables, stripTones } from './pinyin.js';

/** Parse data/dict.js text into { entries, byWord, lookup }. */
export function parseDict(src) {
  const entries = [];
  const byWord = new Map();
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [w, p, g, l] = t.split('|');
    const syl = p.trim().split(/\s+/);
    const e = { w, p: p.trim(), syl, g: g.trim(), l: Number(l) || 4, py: joinSyllables(syl) };
    entries.push(e);
    if (!byWord.has(w)) byWord.set(w, []);
    byWord.get(w).push(e);
  }
  const lookup = (w) => byWord.get(w) || [];
  return { entries, byWord, lookup };
}

/** Pick the dictionary sense matching a token's pinyin (tone-insensitive), else the first. */
export function senseFor(dict, zh, syl) {
  const senses = dict.lookup(zh);
  if (!senses.length) return null;
  if (syl?.length) {
    const want = stripTones(syl.join(' ')).toLowerCase();
    const hit = senses.find((e) => stripTones(e.p).toLowerCase() === want);
    if (hit) return hit;
  }
  return senses[0];
}
