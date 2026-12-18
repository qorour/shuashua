// Pure helpers that turn subtitle lines into the app's format: timed lines of tap-able hanzi with
// pinyin, plus the English line. Lines come from ShuaShua's own generator (tools/subgen.py:
// speech recognition + translation) through recordFromCues. No network here.
// Tested in tools/tests/subs.test.mjs.
import { tokenize } from '../js/importer.js';
import { parseLine } from '../js/text.js';
import { wordLevel, glossary, dict } from '../js/content.js';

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
    .replace(/^\s*[-–—>]+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (zh) t = t.replace(/(?<=[㐀-鿿，。！？、])\s+(?=[㐀-鿿，。！？、])/g, '');
  return t;
}

/** A cue that starts with the previous sentence's full stop ("。 哇…") — drop the stray punctuation. */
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

/** Tokens → the app's line format (same as data/*.js): 视频[shì pín] 很[hěn] 好看[hǎo kàn]。 */
export function toLine(tokens) {
  return tokens.map((t) => (t.t === 'w' ? `${t.zh}[${t.py.join(' ')}]` : t.text.replace(/[[\]|=]/g, ' '))).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Vocabulary profile of a subtitle track, small enough to keep in the index for every video:
 *   n  word tokens · lv  tokens per HSK level [1, 2, 3, 4+] · w  dictionary / glossary words it uses,
 *   most frequent first. The feed uses it to pick videos at your level and ones that contain the
 *   words you're reviewing.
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
      const g = glossary.get(t.zh);
      if (dict.lookup(t.zh).length || (g && !g.name)) freq.set(t.zh, (freq.get(t.zh) || 0) + 1);
    }
  }
  const w = [...freq].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([zh]) => zh).join(' ');
  return { n, lv, w };
}

/** "我 我", "啊啊啊啊": a line that is one word said over and over — what speech models invent over music. */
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
 */
export function recordFromCues(vid, lang, cues, pinyinLib, gen = null, win = null) {
  const w = cleanWin(win);
  const out = (cues || []).filter((c) => HAN.test(c?.zh || '')).slice(0, 200)
    .map((c) => [Math.round(c.start * 100) / 100, Math.round(c.end * 100) / 100, toLine(tokenize(tidyLine(cleanText(c.zh, true)), pinyinLib)), tidyEnglish(cleanText(c.en || ''))])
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
