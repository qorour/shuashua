// The full dictionary, for words the built-in list (data/dict.js, about 750 words) doesn't have: CC-CEDICT,
// about 120,000 words, split into 64 small files (data/cedict/NN.json, made on your computer by
// tools/build-dict.mjs). A file is only loaded when you tap a word that lives in it, then kept.
// DOM-free: the builder shares SHARDS and shardOf with the app.
//
// CC-CEDICT © MDBG and contributors, CC BY-SA 4.0: https://cc-cedict.org/wiki/
import { joinSyllables, stripTones } from './pinyin.js';

export const SHARDS = 64;
/** Which file a word lives in: by its first character, so every word starting with 学 is in the same file. */
export const shardOf = (w) => (String(w).codePointAt(0) || 0) % SHARDS;
export const shardFile = (n) => `data/cedict/${String(n).padStart(2, '0')}.json`;

const shards = new Map(); // n → Promise<{ word: [[pinyin, gloss, name?]] } | null>
function shard(n) {
  if (!shards.has(n)) {
    const p = (typeof fetch === 'undefined' ? Promise.resolve(null) : fetch(shardFile(n)).then((r) => (r.ok ? r.json() : null)))
      .catch(() => null)
      // Not there (offline, or not built yet): ask again next time instead of remembering the miss.
      .then((d) => { if (!d && shards.get(n) === p) shards.delete(n); return d; });
    shards.set(n, p);
  }
  return shards.get(n);
}

const toEntry = (zh, [p, g, name]) => {
  const syl = String(p).split(' ').filter(Boolean);
  return { zh, p, syl, py: joinSyllables(syl), g, name: Boolean(name) };
};

/** Every reading of a word: [{ zh, p, syl, py, g, name }], common readings first, names last. [] if it isn't there. */
export async function cedict(zh) {
  if (!zh) return [];
  const d = await shard(shardOf(zh));
  const list = d && Object.prototype.hasOwnProperty.call(d, zh) ? d[zh] : null;
  return Array.isArray(list) ? list.map((e) => toEntry(zh, e)) : [];
}

/** Did the files this word and its pieces live in load? On a shaky connection "not found" proves nothing. */
export async function piecesHere(zh) {
  const files = [...new Set([...String(zh)].map(shardOf))];
  return (await Promise.all(files.map(shard))).every(Boolean);
}

let available = null;
/** Is the full dictionary on this site (built on the PC and, for the phone, sent to GitHub)? */
export function cedictAvailable() {
  if (available) return available;
  const p = (typeof fetch === 'undefined' ? Promise.resolve(false) : fetch('data/cedict/meta.json').then((r) => r.ok).catch(() => false))
    .then((ok) => { if (!ok && available === p) available = null; return ok; });
  available = p;
  return p;
}

/** The reading matching a token's pinyin (tones ignored), else the first common one (not a name). */
export function pickSense(entries, syl) {
  if (!entries?.length) return null;
  if (syl?.length) {
    const want = stripTones(syl.join(' ')).toLowerCase();
    const hit = entries.find((e) => stripTones(e.p).toLowerCase() === want);
    if (hit) return hit;
  }
  return entries.find((e) => !e.name) || entries[0];
}

/**
 * A word no dictionary has as a whole (the subtitle maker joins words freely: 我们的, 看一下, 好吃的…), cut into
 * the longest pieces that do exist, left to right. `lookup(piece)` → { gloss, py } | null (built-in list first,
 * then this one). → [{ zh, gloss, py, at }] (at = where the piece starts in the word), or null when it can't be cut into
 * at least two known pieces.
 */
export async function breakDown(zh, lookup, maxLen = 6) {
  const chars = [...zh];
  if (chars.length < 2) return null;
  const out = [];
  for (let i = 0; i < chars.length;) {
    let hit = null;
    for (let j = Math.min(chars.length, i + maxLen); j > i; j--) {
      if (j - i === chars.length) continue; // the whole word is what we're explaining
      const piece = chars.slice(i, j).join('');
      const found = await lookup(piece);
      if (found?.gloss) { hit = { zh: piece, gloss: found.gloss, py: found.py || '', at: i }; break; }
    }
    if (!hit) return null;
    out.push(hit);
    i += [...hit.zh].length;
  }
  return out.length >= 2 ? out : null;
}

/**
 * Only the first sense, for a short "made of" line: "to study; to learn" → "to study". A gloss that is all brackets
 * ("(complement particle: 说得好)") stays as it is; only a trailing measure-word note goes.
 */
export const firstSense = (g) => String(g || '').split(/;|·/)[0].replace(/\s*\(measure word:[^)]*\)\s*$/, '').trim() || String(g || '').trim();
