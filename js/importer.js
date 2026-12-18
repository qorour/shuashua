// Bring your own content: paste Chinese text, add a YouTube link (your PC makes ShuaShua's own
// subtitles for it; or paste a .srt / .vtt of your own), or an Instagram reel with a transcript.
// Pinyin for arbitrary text comes from the pinyin-pro library, loaded on demand from a CDN
// the first time you import (then cached offline). Without it we fall back to the built-in
// dictionary, which covers everyday words.
import { dict, glossary, analyze } from './content.js';

const CDNS = [
  'https://cdn.jsdelivr.net/npm/pinyin-pro@3.26.0/dist/index.js',
  'https://unpkg.com/pinyin-pro@3.26.0/dist/index.js',
];
let libPromise = null;

export function loadPinyinLib() {
  if (globalThis.pinyinPro?.pinyin) return Promise.resolve(globalThis.pinyinPro);
  if (libPromise) return libPromise;
  libPromise = (async () => {
    for (const src of CDNS) {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = src;
          s.async = true;
          s.crossOrigin = 'anonymous';
          s.onload = resolve;
          s.onerror = reject;
          document.head.append(s);
          setTimeout(reject, 12000);
        });
        if (globalThis.pinyinPro?.pinyin) return globalThis.pinyinPro;
      } catch { /* try the next CDN */ }
    }
    libPromise = null;
    return null;
  })();
  return libPromise;
}

const HAN = /[㐀-鿿]/;

const isWord = (w) => dict.lookup(w).length > 0 || (glossary.has(w) && !glossary.get(w).name);
const HAN_ONLY = /^[\u3400-\u9fff]+$/;

/**
 * The browser's word splitter doesn't know learner vocabulary well, so correct it with the
 * dictionary: split an unknown 3+ character chunk when it's made of known words (一起去 → 一起 去),
 * and join single characters that form a known word (视 频 → 视频).
 */
export function refineSegments(segs) {
  const out = [];
  for (const s of segs) {
    const chars = [...s];
    if (chars.length < 3 || !HAN_ONLY.test(s) || isWord(s)) { out.push(s); continue; }
    const parts = [];
    for (let i = 0; i < chars.length;) {
      let len = Math.min(4, chars.length - i);
      while (len > 1 && !isWord(chars.slice(i, i + len).join(''))) len--;
      parts.push(chars.slice(i, i + len).join(''));
      i += len;
    }
    if (parts.every(isWord) && parts.some((p) => [...p].length > 1)) out.push(...parts); else out.push(s);
  }
  // Shift misplaced boundaries: 太好 | 吃了 → 太 | 好吃 | 了 ; 太好 | 吃 → 太 | 好吃.
  const han2 = (x) => HAN_ONLY.test(x) && [...x].length === 2 && !isWord(x);
  for (let i = 0; i < out.length - 1; i++) {
    const a = out[i], b = out[i + 1];
    if (!HAN_ONLY.test(a) || !HAN_ONLY.test(b)) continue;
    const ac = [...a], bc = [...b];
    if (han2(a) && han2(b) && isWord(ac[0]) && isWord(ac[1] + bc[0]) && isWord(bc[1])) { out.splice(i, 2, ac[0], ac[1] + bc[0], bc[1]); continue; }
    if (han2(a) && isWord(ac[0]) && isWord(ac[1] + b)) { out.splice(i, 2, ac[0], ac[1] + b); continue; }
    if (han2(b) && isWord(bc[1]) && isWord(a + bc[0])) out.splice(i, 2, a + bc[0], bc[1]);
  }
  // An unknown 2-character chunk made of two known characters is really two words (还想 → 还 想).
  const split = out.flatMap((x) => (han2(x) && [...x].every(isWord) ? [...x] : [x]));
  // Join neighbours that make a known word (怎么 + 样 → 怎么样, 视 + 频 → 视频).
  const merged = [];
  for (const x of split) {
    const prev = merged.at(-1);
    if (prev && HAN_ONLY.test(prev) && HAN_ONLY.test(x) && [...prev + x].length <= 4 && isWord(prev + x)) merged[merged.length - 1] = prev + x;
    else merged.push(x);
  }
  return merged;
}

function segment(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    return refineSegments([...seg.segment(text)].map((s) => s.segment));
  }
  // Fallback: greedy longest-match against the dictionary.
  const out = [];
  let i = 0;
  const chars = [...text];
  while (i < chars.length) {
    let len = Math.min(5, chars.length - i);
    while (len > 1 && !dict.lookup(chars.slice(i, i + len).join('')).length) len--;
    out.push(chars.slice(i, i + len).join(''));
    i += len;
  }
  return out;
}

function sylsFor(word, lib) {
  if (lib) {
    try {
      const arr = lib.pinyin(word, { type: 'array', toneType: 'symbol', toneSandhi: true });
      if (arr.length === [...word].length) return arr;
    } catch { /* fall through */ }
  }
  const e = dict.lookup(word)[0];
  if (e) return e.syl;
  return [...word].map((c) => dict.lookup(c)[0]?.syl[0] || '');
}

/** Turn arbitrary Chinese text into the app's token format. */
export function tokenize(text, lib = globalThis.pinyinPro) {
  // Convert the whole line at once so pinyin-pro can use context (了 le/liǎo, 长 cháng/zhǎng,
  // 一/不 tone sandhi), then hand each segmented word its slice of syllables.
  const chars = [...text];
  let lineSyl = null;
  if (lib) {
    try {
      const arr = lib.pinyin(text, { type: 'array', toneType: 'symbol', toneSandhi: true });
      if (arr.length === chars.length) lineSyl = arr;
    } catch { /* fall back to per-word */ }
  }
  const tokens = [];
  let pos = 0;
  for (const seg of segment(text)) {
    const segChars = [...seg];
    let off = 0;
    for (const part of seg.split(/([^\u3400-\u9fff]+)/).filter(Boolean)) {
      const n = [...part].length;
      if (HAN.test(part)) {
        const syl = lineSyl ? lineSyl.slice(pos + off, pos + off + n) : sylsFor(part, lib);
        tokens.push({ t: 'w', zh: part, py: syl.length === n ? syl : sylsFor(part, lib), gloss: null, name: false });
      } else if (part.trim()) tokens.push({ t: 'p', text: part });
      off += n;
    }
    pos += segChars.length;
  }
  return tokens;
}

const plain = (tokens) => tokens.map((t) => (t.t === 'w' ? t.zh : t.text)).join('');

/** Split pasted text into lines; "中文 = English" (or "中文 | English") lines keep their translation. */
export function textToLines(text, lib) {
  const out = [];
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!HAN.test(line)) continue;
    const m = line.match(/^(.*?)\s+[=|]\s+(.*)$/);
    const parts = m ? [[m[1], m[2]]] : line.split(/(?<=[。！？!?])/).map((x) => [x.trim(), '']).filter(([x]) => HAN.test(x));
    for (const [zh, en] of parts) {
      const tokens = tokenize(zh, lib);
      out.push({ speaker: null, tokens, zh: plain(tokens), en: en.trim() });
    }
  }
  return out.slice(0, 60);
}

/** Parse .srt or .vtt into cues. Bilingual cues (a Chinese line + an English line) are split. */
export function parseSubtitles(src) {
  const text = src.replace(/\r/g, '').replace(/^WEBVTT[^\n]*\n/, '');
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  const toSec = (t) => {
    const m = t.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/);
    return m ? (Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) : NaN;
  };
  for (const b of blocks) {
    const lines = b.split('\n').filter(Boolean);
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, z] = lines[ti].split('-->');
    const body = lines.slice(ti + 1).map((l) => l.replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '').trim()).filter(Boolean);
    const zh = body.filter((l) => HAN.test(l)).join(' ');
    const en = body.filter((l) => !HAN.test(l)).join(' ');
    if (!zh) continue;
    const start = toSec(a), end = toSec(z.trim().split(/\s+/)[0]);
    if (Number.isFinite(start) && Number.isFinite(end)) cues.push({ start, end, zh, en });
  }
  // Auto-generated captions repeat rolling text; merge exact consecutive duplicates.
  const out = [];
  for (const c of cues) {
    const prev = out.at(-1);
    if (prev && prev.zh === c.zh) prev.end = Math.max(prev.end, c.end);
    else out.push(c);
  }
  return out;
}

export function cuesToTokens(cues, lib) {
  return cues.map((c) => ({ start: c.start, end: c.end, zh: c.zh, en: c.en, tokens: tokenize(c.zh, lib) }));
}

/**
 * The YouTube links you added that still need ShuaShua's own subtitles from your PC: not the ones where
 * you pasted subtitles yourself, and not the ones that are already made (or found to have no speech:
 * `done(vid)` says so). → [{ id: the YouTube id, title, short }], each video once.
 */
export function customWishes(custom, done = () => false) {
  const out = [];
  const seen = new Set();
  for (const rec of custom || []) {
    if (rec.kind !== 'yt' || !rec.vid || rec.subs?.length || seen.has(rec.vid) || done(rec.vid)) continue;
    seen.add(rec.vid);
    out.push({ id: rec.vid, title: String(rec.title || '').slice(0, 120), short: Boolean(rec.short) });
  }
  return out;
}

/** Rebuild a stored custom record into a feed item / video. */
export function customToFeed(rec) {
  if (rec.kind === 'text') {
    const lines = rec.lines.map((l) => ({ speaker: null, tokens: l.tokens, zh: l.zh, en: l.en || '' }));
    const title = rec.titleTokens || (rec.title ? [{ t: 'p', text: rec.title }] : []);
    return { item: { id: rec.id, type: 'clip', kind: 'custom', custom: true, topics: rec.topics?.length ? rec.topics : ['daily'], emoji: '📝', title, titleZh: rec.title, en: rec.en || 'Your text', lines, cast: {}, ...analyze(lines) } };
  }
  if (rec.kind === 'yt' || rec.kind === 'ig') {
    return { video: {
      id: rec.id, vid: rec.vid, code: rec.code, platform: rec.kind === 'ig' ? 'ig' : 'yt', custom: true, title: rec.title || (rec.kind === 'ig' ? 'Instagram reel' : 'YouTube video'),
      ch: 'custom', channel: { name: 'Added by you', kind: 'learner' }, short: rec.short || rec.kind === 'ig', dur: null, level: rec.level || 3,
      topics: rec.topics?.length ? rec.topics : ['daily'], pub: rec.added, start: rec.start || 0, subs: rec.subs || null, url: rec.url,
      transcript: rec.transcript || null, kind: rec.igKind || 'reel',
    } };
  }
  return {};
}
