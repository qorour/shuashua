// Loads all authored content, builds the glossary + word index, and normalizes every item
// into one shape the recommender and the card renderers understand. DOM-free.
import { rnd } from './random.js'; // one set of dice for the whole feed, so tests are repeatable
import dictSrc from '../data/dict.js';
import clips from '../data/clips.js';
import series from '../data/series.js';
import facts from '../data/facts.js';
import grammar from '../data/grammar.js';
import slang from '../data/slang.js';
import hanzi from '../data/hanzi.js';
import idioms from '../data/idioms.js';
import reels from '../data/reels.js';
import measures from '../data/measure.js';
import { parseDict, senseFor } from './dict.js';
import { parseLine, parseBlock, plainText } from './text.js';
import { joinSyllables, looseKey, toneKey, numberedToMarked } from './pinyin.js';

export const dict = parseDict(dictSrc);
export const TOPICS = {
  food: { emoji: '🍜', en: 'Food', zh: '美食' },
  travel: { emoji: '✈️', en: 'Travel', zh: '旅行' },
  gaming: { emoji: '🎮', en: 'Gaming', zh: '游戏' },
  music: { emoji: '🎵', en: 'Music', zh: '音乐' },
  movies: { emoji: '🎬', en: 'Movies & TV', zh: '影视' },
  sports: { emoji: '🏀', en: 'Sports & fitness', zh: '运动' },
  tech: { emoji: '💻', en: 'Tech', zh: '科技' },
  culture: { emoji: '🏮', en: 'Culture & history', zh: '文化' },
  animals: { emoji: '🐼', en: 'Animals & nature', zh: '动物' },
  science: { emoji: '🔭', en: 'Science & space', zh: '科学' },
  work: { emoji: '💼', en: 'Work & money', zh: '工作' },
  relationships: { emoji: '💞', en: 'Love & family', zh: '感情' },
  humor: { emoji: '😂', en: 'Humor & memes', zh: '搞笑' },
  shopping: { emoji: '🛍️', en: 'Shopping & style', zh: '购物' },
  daily: { emoji: '🏙️', en: 'Daily life', zh: '生活' },
  language: { emoji: '🗣️', en: 'Language hacks', zh: '语言' },
};

// ── Glossary: every inline |gloss in the corpus, so later mentions inherit it ──
export const glossary = new Map();
const collect = (src) => {
  if (!src) return;
  for (const t of parseLine(src)) if (t.t === 'w' && t.gloss && !glossary.has(t.zh)) glossary.set(t.zh, { py: t.py, gloss: t.gloss, name: t.name });
};
for (const c of [...clips, ...series, ...reels]) { collect(c.title); collect(c.lines); }
for (const f of facts) collect(f.lines);
for (const g of grammar) collect(g.examples);
for (const s of [...slang, ...idioms]) { collect(s.term); collect(s.ex); }
for (const h of hanzi) collect(h.ex);

/** Everything the UI needs to know about one word token. */
export function wordInfo(tok) {
  const zh = tok.zh;
  const g = glossary.get(zh);
  const name = tok.name || (!tok.gloss && !dict.lookup(zh).length && g?.name) || false;
  const sense = name ? null : senseFor(dict, zh, tok.py);
  const syl = tok.py?.length ? tok.py : sense?.syl || g?.py || [];
  return {
    zh,
    syl,
    py: joinSyllables(syl),
    gloss: tok.gloss || sense?.g || g?.gloss || null,
    level: name ? 0 : sense?.l || 4,
    name: Boolean(name),
    inDict: Boolean(sense),
  };
}

/** Level of a word by its characters (for words outside any line, e.g. from the dictionary list). */
export function wordLevel(zh) {
  const s = dict.lookup(zh);
  if (s.length) return Math.min(...s.map((e) => e.l));
  return glossary.get(zh)?.name ? 0 : 4;
}

// Notes in the full dictionary that only take up room on a button (or, in Chinese, give the answer away):
// "(coll.) to chat" → "to chat", "basket (只)" → "basket". A sense that is all brackets stays.
const NOTES = /^\((?:bound form|coll\.|colloquial|literary|formal|old|archaic|dialect|slang|fig\.|onom\.|idiom|loanword|Tw|bound)\)\s+(?=\S)|\s*\((?:CL|measure word):[^()]*\)|\s*\([^()]*[\u3400-\u9fff][^()]*\)/g;
const LONGEST = 44;
function tidySense(s) {
  let out = s.replace(NOTES, '').trim() || s;
  if (out.length > LONGEST) out = out.replace(/\s*\([^()]*\)/g, '').trim() || out;
  return out.length > LONGEST ? `${out.slice(0, LONGEST).replace(/[\s,]+\S*$/, '')}…` : out;
}

/** The separate meanings in a dictionary line: "to amaze; astonished" → ['to amaze', 'astonished']. */
export const sensesOf = (g) => String(g || '').split(/\s*[;·]\s*/).filter(Boolean).map(tidySense);

/** A meaning short enough for an answer button: the first sense, plus the second when both fit. */
export function shortGloss(g, max = 26) {
  const parts = sensesOf(g);
  if (!parts.length) return '';
  return parts[1] && parts[0].length + parts[1].length + 2 <= max ? `${parts[0]}, ${parts[1]}` : parts[0];
}

/** Dictionary-or-glossary entry for a bare word (Words page, quizzes). */
export function lookupWord(zh) {
  const s = dict.lookup(zh);
  if (s.length) return { zh, syl: s[0].syl, py: s[0].py, gloss: s.map((e) => e.g).filter((v, i, a) => a.indexOf(v) === i).join(' · '), level: Math.min(...s.map((e) => e.l)), senses: s };
  const g = glossary.get(zh);
  if (g) return { zh, syl: g.py, py: joinSyllables(g.py), gloss: g.gloss, level: g.name ? 0 : 4, senses: [] };
  return null;
}

export function analyze(lines) {
  const freq = new Map();
  for (const l of lines) for (const t of l.tokens) {
    if (t.t !== 'w') continue;
    const info = wordInfo(t);
    if (info.name) continue;
    freq.set(t.zh, (freq.get(t.zh) || 0) + 1);
  }
  const words = [...freq.keys()];
  // Difficulty: blend of the level that covers 90% of tokens and the mean level.
  const lv = [];
  for (const [w, n] of freq) { const l = wordLevel(w) || 1; for (let i = 0; i < n; i++) lv.push(l); }
  lv.sort((a, b) => a - b);
  const p90 = lv.length ? lv[Math.min(lv.length - 1, Math.floor(lv.length * 0.9))] : 1;
  const mean = lv.length ? lv.reduce((a, b) => a + b, 0) / lv.length : 1;
  const level = Math.round((0.6 * p90 + 0.4 * mean) * 10) / 10;
  return { words, freq, level, tokenCount: lv.length };
}

const parseCast = (cast) => Object.fromEntries(Object.entries(cast || {}).map(([k, v]) => {
  const [emoji, voice] = String(v).split('|');
  return [k, { emoji, voice: voice || 'f' }];
}));

const lineOf = (src, en = '') => {
  const tokens = parseLine(src);
  return { speaker: null, tokens, zh: plainText(tokens), en };
};

export const items = [];
for (const c of [...clips, ...series]) {
  const lines = parseBlock(c.lines);
  const title = parseLine(c.title);
  items.push({
    id: c.id, type: 'clip', kind: c.kind, topics: c.topics, emoji: c.emoji, title, titleZh: plainText(title), en: c.en,
    cast: parseCast(c.cast), lines, series: c.series || null, ep: c.ep || null,
    seriesTitle: c.seriesTitle ? parseLine(c.seriesTitle) : null, seriesEn: c.seriesEn || null,
    ...analyze(lines),
  });
}
// 配音 reels: real footage + a Chinese voiceover (the footage is in data/videos-cc.json)
for (const r of reels) {
  const lines = parseBlock(r.lines);
  const title = parseLine(r.title);
  items.push({ id: r.id, type: 'reel', kind: 'reel', topics: r.topics, emoji: r.emoji, title, titleZh: plainText(title), en: r.en, lines, cast: {}, ...analyze(lines) });
}
for (const f of facts) {
  const lines = parseBlock(f.lines);
  items.push({ id: f.id, type: 'fact', kind: 'fact', topics: f.topics, emoji: f.emoji, title: null, en: 'Did you know?', lines, cast: {}, ...analyze(lines) });
}
for (const g of grammar) {
  const lines = parseBlock(g.examples);
  const a = analyze(lines);
  items.push({ id: g.id, type: 'grammar', kind: 'grammar', topics: g.topics, emoji: '🧩', title: null, en: g.title, pattern: g.pattern, explain: g.explain, lines, cast: {}, ...a, level: Math.max(a.level, g.level) });
}
for (const s of slang) {
  const lines = parseBlock(s.ex);
  const term = parseLine(s.term);
  items.push({ id: s.id, type: 'slang', kind: 'slang', topics: s.topics, emoji: '🔥', term, termZh: plainText(term), lit: s.lit, en: s.en, note: s.note, lines, cast: {}, ...analyze([...lines, { tokens: term }]) });
}
for (const s of idioms) {
  const lines = parseBlock(s.ex);
  const term = parseLine(s.term);
  items.push({ id: s.id, type: 'idiom', kind: 'idiom', topics: s.topics, emoji: '🏮', term, termZh: plainText(term), lit: s.lit, en: s.en, note: s.note, lines, cast: {}, ...analyze([...lines, { tokens: term }]) });
}
for (const h of hanzi) {
  const lines = h.ex ? parseBlock(h.ex) : [];
  const a = analyze(lines);
  items.push({ id: h.id, type: 'hanzi', kind: 'hanzi', topics: ['language'], emoji: '✍️', char: h.char, py: h.py, en: h.en, parts: h.parts, story: h.story, lines, cast: {}, ...a, level: Math.max(1, Math.min(a.level, wordLevel(h.char) || 3)) });
}

export const byId = new Map(items.map((i) => [i.id, i]));

/** word → [{id, line}]: where a word appears, for examples and spotlight cards. */
export const wordIndex = new Map();
for (const it of items) {
  it.lines.forEach((l, li) => {
    for (const t of l.tokens) {
      if (t.t !== 'w') continue;
      const arr = wordIndex.get(t.zh) || [];
      if (!arr.some((x) => x.id === it.id && x.line === li)) arr.push({ id: it.id, line: li });
      wordIndex.set(t.zh, arr);
    }
  });
}

/** An example line containing `zh` (prefers short lines, avoids `excludeId`). */
export function exampleFor(zh, excludeId = null) {
  const refs = (wordIndex.get(zh) || []).filter((r) => r.id !== excludeId);
  if (!refs.length) return null;
  const scored = refs.map((r) => ({ r, len: byId.get(r.id).lines[r.line].zh.length }));
  scored.sort((a, b) => a.len - b.len);
  const pick = scored[Math.floor(rnd() * Math.min(3, scored.length))].r;
  return { item: byId.get(pick.id), line: byId.get(pick.id).lines[pick.line] };
}

export const seriesEpisodes = (sid) => items.filter((i) => i.series === sid).sort((a, b) => a.ep - b.ep);
export const allSeries = [...new Set(items.filter((i) => i.series).map((i) => i.series))];

/** All trackable vocabulary: dictionary + glossary words (names excluded). */
export function vocabulary() {
  const out = new Map();
  for (const e of dict.entries) if (!out.has(e.w)) out.set(e.w, lookupWord(e.w));
  for (const [zh, g] of glossary) if (!g.name && !out.has(zh)) out.set(zh, lookupWord(zh));
  return out;
}

/** Search vocabulary by hanzi, pinyin (marks, numbers or plain letters) or English. */
export function searchWords(query, limit = 30) {
  const q = String(query || '').trim();
  if (!q) return [];
  const all = [...vocabulary().values()].filter(Boolean);
  const out = [];
  if (/[㐀-鿿]/.test(q)) {
    for (const w of all) if (w.zh.includes(q)) out.push({ w, s: (w.zh === q ? 0 : w.zh.startsWith(q) ? 1 : 2) + w.zh.length / 10 });
  } else {
    const lq = q.toLowerCase();
    const loose = looseKey(numberedToMarked(lq));
    const withTones = /[1-5]|[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(lq) ? toneKey(lq) : null;
    for (const w of all) {
      const py = w.syl.join(' ');
      if (withTones && toneKey(py).startsWith(withTones)) out.push({ w, s: toneKey(py) === withTones ? 0 : 1 });
      else if (!withTones && looseKey(py).startsWith(loose) && loose.length >= 1) out.push({ w, s: (looseKey(py) === loose ? 0.5 : 1.5) + w.level / 10 });
      else if (lq.length >= 3 && w.gloss?.toLowerCase().match(new RegExp(`\\b${lq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))) out.push({ w, s: 3 + w.gloss.length / 100 });
    }
  }
  return out.sort((a, b) => a.s - b.s).slice(0, limit).map((x) => x.w);
}

// ── 量词 measure words ─────────────────────────────────────────────────────
export const MEASURES = measures;
let NOUNS = null;
/** Nouns with their accepted measure words: [{ zh, info, ok: Set<measure>, rows: [measure rows] }] */
export function measureNouns() {
  if (NOUNS) return NOUNS;
  const map = new Map();
  for (const row of measures) for (const raw of row.n) {
    const [n, py, gloss] = raw.split('|');
    const info = lookupWord(n) || (py ? { zh: n, syl: py.split(' '), py: joinSyllables(py.split(' ')), gloss, level: 3, senses: [] } : null);
    if (!info?.gloss) continue;
    const e = map.get(n) || { zh: n, info, ok: new Set(), rows: [] };
    e.ok.add(row.m);
    e.rows.push(row);
    map.set(n, e);
  }
  return (NOUNS = [...map.values()]);
}
/** 一 + measure word + noun, with 一's tone change (yí before a 4th tone, yì otherwise). */
export function measurePhrase(m, noun) {
  const row = measures.find((r) => r.m === m);
  const tone4 = /[àèìòùǜ]/.test(row?.py || '');
  return { zh: `一${m}${noun.zh}`, py: `${tone4 ? 'yí' : 'yì'} ${row?.py || ''} ${noun.info.py}`.trim() };
}
