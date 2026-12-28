// Pure helpers that turn subtitle lines into the app's format: timed lines of tap-able hanzi with
// pinyin, plus the English line. Lines come from ShuaShua's own generator (tools/subgen.py:
// speech recognition + translation) through recordFromCues. No network here.
// Tested in tools/tests/subs.test.mjs.
import { tokenize } from '../js/importer.js';
import { parseLine } from '../js/text.js';
import { wordLevel, dict } from '../js/content.js';
import { isValidSyllable } from '../js/pinyin.js';

const HAN = /[㐀-鿿]/;
const HAN_G = /[㐀-鿿]/g;

// A record has to be worth showing. These match what the app needs (js/subs.js hasSubs: 15+ words).
export const MIN_CUES = 4; //          fewer lines than this is a hallucination over music, not a video's speech
export const MIN_DISTINCT_HAN = 10; // …and so is a handful of characters said over and over
export const MIN_WORDS = 15;

/** Strip caption noise: [Music], (笑声), ♪, speaker dashes, stray whitespace. */
export function cleanText(text, zh = false) {
  let t = String(text || '')
    .replace(/\[[^\]]*\]|［[^］]*］|【[^】]*】/g, ' ') // [Music] [音乐]
    .replace(/\((?:music|applause|laughter|laughs|笑声|音乐|掌声)[^)]*\)|（[^）]*(?:笑|音乐|掌声)[^）]*）/gi, ' ')
    .replace(/[♪♫]/g, ' ')
    .replace(/^\s*[-\u2013\u2014>]+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (zh) t = t.replace(/(?<=[㐀-鿿，。！？、])\s+(?=[㐀-鿿，。！？、])/g, '');
  return t;
}

/** A cue that starts with the previous sentence's full stop ("。 哇…"): drop the stray punctuation. */
export const tidyLine = (line) => String(line || '').replace(/^[\s，。！？、,.!?…]+/, '');

/** SHOUTY ALL-CAPS CAPTIONS → normal sentence case. */
export function tidyEnglish(en) {
  const s = String(en || '');
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length < 8 || (s.match(/[A-Z]/g) || []).length / letters.length < 0.6) return s;
  return s.toLowerCase()
    .replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\bi\b/g, 'I').replace(/\bi'(m|ll|ve|d)\b/g, (m, x) => `I'${x}`);
}

const cleanGloss = (g) => String(g || '').replace(/[[\]|]/g, ' ').replace(/\s+/g, ' ').trim();
/** Tokens → the app's line format (same as data/*.js): 视频[shì pín] 很[hěn] 好看[hǎo kàn]。 沃尔玛[Wò ěr mǎ|@Walmart] */
export function toLine(tokens) {
  return tokens.map((t) => {
    if (t.t !== 'w') return t.text.replace(/[[\]|=]/g, ' ');
    const g = t.name ? `|@${cleanGloss(t.gloss)}` : t.gloss ? `|${cleanGloss(t.gloss)}` : '';
    return `${t.zh}[${t.py.join(' ')}${g}]`;
  }).join(' ').replace(/\s+/g, ' ').trim();
}

/** "Walmart, Wal-Mart (retailer); …" → "Walmart": what a name sheet shows. */
const englishName = (g) => cleanGloss(String(g || '').split(/[;/]/)[0].replace(/\([^)]*\)/g, '').split(',')[0]).slice(0, 40);
const JOIN_MAX = 8; // characters

/**
 * The word splitter doesn't know most foreign names, so it cuts them into single characters: 沃 尔 玛, 阿 富 汗.
 * With the full dictionary (lookup(word) → [{ p, g, name }], CC-CEDICT) such runs of one-character words are joined
 * back into the word they spell. A name (capitalised pinyin in the dictionary) becomes a name token (shown with its
 * English name, never tracked as vocabulary) unless it's in the built-in word list (中国 stays a word to learn).
 * Careful about real sentences: 我 爱 你 is in the dictionary as a phrase, but three words you know stay three
 * words; an ordinary word is only joined when most of its characters mean little on their own (葡 萄 → 葡萄).
 */
export function joinSplitWords(tokens, lookup) {
  if (typeof lookup !== 'function') return tokens;
  const single = (t) => t?.t === 'w' && [...t.zh].length === 1 && !t.name && !t.gloss;
  const known = (c) => dict.lookup(c).length > 0;
  const out = [];
  for (let i = 0; i < tokens.length;) {
    if (!single(tokens[i]) || !single(tokens[i + 1])) { out.push(tokens[i]); i++; continue; }
    let run = i;
    while (run < tokens.length && single(tokens[run])) run++;
    let hit = null;
    for (let j = Math.min(run, i + JOIN_MAX); j >= i + 2 && !hit; j--) {
      const chars = tokens.slice(i, j).map((t) => t.zh);
      const zh = chars.join('');
      let entries = [];
      try { entries = lookup(zh) || []; } catch { entries = []; }
      if (!entries.length) continue;
      const knownCount = chars.filter(known).length;
      // Only a name when the dictionary has nothing else for it (小米 is millet before it's Xiaomi).
      const name = entries.every((e) => e.name) ? entries[0] : null;
      const ok = name ? chars.length >= 3 || knownCount < chars.length : knownCount * 2 < chars.length;
      if (!ok) continue;
      const builtIn = dict.lookup(zh).length > 0;
      const sense = (name && !builtIn ? name : entries.find((e) => !e.name)) || entries[0];
      const dictSyl = String(sense.p || '').split(' ').filter(Boolean);
      // A name's reading comes from the dictionary (the splitter guesses each character on its own); a word keeps
      // the reading from the sentence.
      const py = name && !builtIn && dictSyl.length === chars.length && dictSyl.every(isValidSyllable) ? dictSyl : tokens.slice(i, j).flatMap((t) => t.py);
      hit = { j, tok: { t: 'w', zh, py, gloss: name && !builtIn ? englishName(sense.g) || null : null, name: Boolean(name && !builtIn) } };
    }
    if (hit) { out.push(hit.tok); i = hit.j; } else { out.push(tokens[i]); i++; }
  }
  return out;
}

/** A stored record with its split-up names joined (see joinSplitWords). → the new record, or null if nothing changed. */
export function rejoinRecord(rec, lookup) {
  if (!rec?.cues?.length || typeof lookup !== 'function') return null;
  let changed = false;
  const cues = rec.cues.map((c) => {
    if (!Array.isArray(c) || typeof c[2] !== 'string') return c;
    const tokens = parseLine(c[2]);
    const joined = joinSplitWords(tokens, lookup);
    if (joined.length === tokens.length) return c;
    changed = true;
    return [c[0], c[1], toLine(joined), ...c.slice(3)];
  });
  return changed ? { ...rec, cues, stats: statsFor(cues) } : null;
}

const INDEX_WORDS = 80;
/**
 * Vocabulary profile of a subtitle track, small enough to keep in the index for every video:
 *   n  word tokens · lv  tokens per HSK level [1, 2, 3, 4+] · w  the words it uses that are worth learning. The feed
 *   uses it to pick videos at your level and ones that contain the words you're reviewing.
 * w leaves out names and HSK 1 words (的, 我, 是 are in every video), and has HSK 2-3 words first, then the rest, the most
 * frequent first in each group, up to INDEX_WORDS: in a long video the ones you'd review are the last to be cut.
 */
export function statsFor(cues) {
  const lv = [0, 0, 0, 0];
  const freq = new Map();
  let n = 0;
  for (const c of cues) {
    for (const t of parseLine(c[2])) {
      if (t.t !== 'w') continue;
      n++;
      const l = wordLevel(t.zh);
      lv[Math.min(3, Math.max(1, l || 4) - 1)]++;
      if (l > 1 && !t.name) freq.set(t.zh, (freq.get(t.zh) || 0) + 1); // (level 0: a name)
    }
  }
  const beyond = (zh) => Number(wordLevel(zh) > 3);
  const w = [...freq].sort((a, b) => beyond(a[0]) - beyond(b[0]) || b[1] - a[1]).slice(0, INDEX_WORDS).map(([zh]) => zh).join(' ');
  return { n, lv, w };
}

/** "我 我", "啊啊啊啊": a line that is one word said over and over; it's what speech models invent over music. */
export function isRepeatedLine(line) {
  const words = parseLine(line).filter((t) => t.t === 'w').map((t) => t.zh);
  if (words.length >= 2 && new Set(words).size === 1) return true;
  return /^(.)\1{2,}$/u.test((String(line).match(HAN_G) || []).join(''));
}

/** win = [start, end] in seconds, only when just a part of a long video was subtitled (else null). */
const cleanWin = (win) => (Array.isArray(win) && win.length === 2 && win.every(Number.isFinite) && win[1] > win[0] ? win.map((x) => Math.round(x * 100) / 100) : null);

/**
 * Lines from our own generator ([{ start, end, zh, en }], tools/subgen.py) → stored record, or null
 * when it isn't worth showing: fewer than MIN_CUES lines, too few different characters or words, or
 * mostly one word repeated. gen = which models made it ({ asr, mt }). win = [start, end] when only
 * the best part of a long video was subtitled; cue times stay absolute (seconds into the video).
 * lookup = the full dictionary (tools/build-dict.mjs wordLookup), to join names the word splitter cut up.
 */
export function recordFromCues(vid, lang, cues, pinyinLib, gen = null, win = null, lookup = null) {
  const w = cleanWin(win);
  const out = (cues || []).filter((c) => HAN.test(c?.zh || '')).slice(0, 200)
    .map((c) => [Math.round(c.start * 100) / 100, Math.round(c.end * 100) / 100, toLine(joinSplitWords(tokenize(tidyLine(cleanText(c.zh, true)), pinyinLib), lookup)), tidyEnglish(cleanText(c.en || ''))])
    .filter((c) => /\[/.test(c[2]) && c[1] > c[0] && !isRepeatedLine(c[2]) && (!w || (c[0] >= w[0] - 0.5 && c[1] <= w[1] + 0.5)));
  if (out.length < MIN_CUES) return null;
  if (new Set(out.map((c) => c[2]).join('').match(HAN_G)).size < MIN_DISTINCT_HAN) return null;
  const stats = statsFor(out);
  if (stats.n < MIN_WORDS) return null;
  return { v: 2, vid, lang, src: 'gen', ...(gen ? { gen } : {}), ...(w ? { win: w } : {}), stats, cues: out };
}

/**
 * The index entry kept for each video with subtitles. win: only that part was subtitled.
 * opus: made with the rougher fallback translator (redone once the better one works).
 */
export const indexEntry = (rec) => ({ l: rec.lang, ...rec.stats, ...(rec.win ? { win: rec.win } : {}), ...(rec.gen?.mt === 'opus-mt' ? { opus: 1 } : {}) });
