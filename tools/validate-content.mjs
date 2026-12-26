#!/usr/bin/env node
// Checks the content the app ships with, in two parts.
//
// 1. Authored content (data/*.js): pinyin/character alignment, valid syllables, 一/不 tone-sandhi
//    marks, words missing from the dictionary without a gloss, and pinyin that disagrees with the
//    dictionary. Run after editing anything in data/.
// 2. Generated data (made by the tools, not typed by hand): tools/channels.json, data/youtube.json
//    (the video library) and ShuaShua's own subtitles in data/subs/ (index.json + one file per video).
//    STRUCTURE problems are errors, because they would break the app or lose subtitles: a file that
//    is missing or unreadable, an index entry that disagrees with its file, a language that is not
//    "en"/"zh", pinyin that doesn't line up with the characters, cue times that run backwards or
//    stop before they start, a bad clip window, an unknown channel or topic. QUALITY problems are
//    only warnings: a record with very few lines or words (a music video that came out as "我 我"),
//    an orphan subtitle file, a video longer than the library limit. The deploy workflow runs this
//    on every push, so an error here stops the site from being published.
//
//   node tools/validate-content.mjs                  # everything, errors + warnings
//   node tools/validate-content.mjs --quiet          # errors only
//   node tools/validate-content.mjs --library-only   # just part 2 (fast; use it before publishing subtitles)
//   --data <folder>      where youtube.json and subs/ are (default: the project's data/)
//   --channels <file>    which channels.json to check (default: tools/channels.json)

import { parseLine, parseBlock, strayHan, hanCount } from '../js/text.js';
import { isValidSyllable, parseSyllable, stripTones } from '../js/pinyin.js';
import { parseDict } from '../js/dict.js';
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
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_WHOLE_SECONDS, MAX_LIBRARY_SECONDS } from './subs-core.mjs';

const argv = process.argv.slice(2);
const QUIET = argv.includes('--quiet');
const LIBRARY_ONLY = argv.includes('--library-only');
const optionValue = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : fallback; };
const DATA_DIR = optionValue('--data', fileURLToPath(new URL('../data/', import.meta.url)));
const CHANNELS_FILE = optionValue('--channels', fileURLToPath(new URL('./channels.json', import.meta.url)));
const dict = parseDict(dictSrc);
let errors = 0;
let warnings = 0;
const missing = new Map();
const err = (where, msg) => { errors++; console.log(`✗ ${where}: ${msg}`); };
const warn = (where, msg) => { warnings++; if (!QUIET) console.log(`⚠ ${where}: ${msg}`); };

const TOPICS = new Set(['food', 'travel', 'gaming', 'music', 'movies', 'sports', 'tech', 'culture', 'animals', 'science', 'work', 'relationships', 'humor', 'shopping', 'daily', 'language']);
const checkTopics = (where, topics) => { for (const t of topics || []) if (!TOPICS.has(t)) err(where, `unknown topic "${t}"`); if (!topics?.length) err(where, 'no topics'); };

// ---- part 1: authored content (data/*.js) ----------------------------------------------------
function checkAuthored() {
  // dictionary sanity
  const seen = new Set();
  for (const e of dict.entries) {
    const key = e.w + '|' + e.p;
    if (seen.has(key)) err('dict', `duplicate ${key}`);
    seen.add(key);
    if (e.syl.length !== hanCount(e.w)) err('dict', `${e.w} has ${hanCount(e.w)} chars but ${e.syl.length} syllables (${e.p})`);
    for (const s of e.syl) if (!isValidSyllable(s)) err('dict', `${e.w}: invalid syllable "${s}"`);
  }
  const levels = [1, 2, 3, 4].map((l) => dict.entries.filter((e) => e.l === l).length);
  console.log(`Dictionary: ${dict.entries.length} entries (HSK1 ${levels[0]}, HSK2 ${levels[1]}, HSK3 ${levels[2]}, 4+ ${levels[3]})`);

  // Pass 1: a corpus glossary from every inline |gloss, so a word glossed once (e.g. in a title
  // or a slang term) doesn't need the gloss repeated in every line. The app builds the same table.
  const glossary = new Map();
  function collect(src) {
    for (const t of parseLine(src)) if (t.t === 'w' && t.gloss && !glossary.has(t.zh)) glossary.set(t.zh, t);
  }
  for (const c of [...clips, ...series, ...reels]) { collect(c.title); collect(c.lines); }
  for (const f of facts) collect(f.lines);
  for (const g of grammar) collect(g.examples);
  for (const s of [...slang, ...idioms]) { collect(s.term); collect(s.ex); }
  for (const h of hanzi) if (h.ex) collect(h.ex);

  function checkTokens(where, tokens) {
    const words = tokens.filter((t) => t.t === 'w');
    const flat = []; // [{char, syl}]
    // The second half of a doubled verb, written as its own word: 试 试, 看 了 看, 想 一 想.
    const echoes = (wi) => words[wi - 1]?.zh === words[wi].zh || (['了', '一'].includes(words[wi - 1]?.zh) && words[wi - 2]?.zh === words[wi].zh);
    for (const [wi, w] of words.entries()) {
      const chars = [...w.zh];
      if (chars.length !== w.py.length) {
        err(where, `${w.zh}[${w.py.join(' ')}]: ${chars.length} chars vs ${w.py.length} syllables`);
        continue;
      }
      chars.forEach((c, i) => flat.push({ c, s: w.py[i] }));
      for (const s of w.py) if (!isValidSyllable(s)) err(where, `${w.zh}: invalid syllable "${s}"`);
      if (w.name) continue;
      const senses = dict.lookup(w.zh);
      if (!senses.length) {
        const g = glossary.get(w.zh);
        if (!w.gloss && !g) { err(where, `${w.zh}[${w.py.join(' ')}] not in dictionary and has no gloss anywhere`); missing.set(w.zh, (missing.get(w.zh) || 0) + 1); }
        else if (!w.gloss && g.py.join(' ').toLowerCase() !== w.py.join(' ').toLowerCase()) warn(where, `${w.zh}[${w.py.join(' ')}] differs from its glossed reading [${g.py.join(' ')}]`);
        continue;
      }
      if (w.gloss) continue; // explicit gloss = deliberate reading
      const norm = (arr) => arr.map((s, i) => (([...w.zh][i] === '一' || [...w.zh][i] === '不') ? stripTones(s) : s)).join(' ').toLowerCase();
      const match = senses.find((e) => norm(e.syl) === norm(w.py));
      if (!match) {
        const loose = senses.find((e) => stripTones(e.syl.join(' ')).toLowerCase() === stripTones(w.py.join(' ')).toLowerCase());
        // A neutral tone where the dictionary has a full one is right for the second half of a doubled verb (试试 shì shi,
        // 看了看 kàn le kan, 想一想 xiǎng yi xiang), so that echo is accepted. Not every doubled word goes neutral, though:
        // adverbs, measure words and adjectives keep their tones (常常 cháng cháng, 天天 tiān tiān, 小小 xiǎo xiǎo), and
        // whole doubled words (妈妈 mā ma, 常常) are in the dictionary with their real tones, so they must match it.
        const onlyNeutralized = loose && [...w.zh].length === 1 && echoes(wi) && w.py.every((s, i) => s === loose.syl[i] || parseSyllable(s).tone === 5);
        if (loose && !onlyNeutralized) warn(where, `${w.zh}[${w.py.join(' ')}] tones differ from dictionary [${loose.p}]`);
        else if (!loose) warn(where, `${w.zh}[${w.py.join(' ')}] reading not in dictionary (${senses.map((e) => e.p).join(' / ')}): add a |gloss`);
      }
    }
    // 一 / 不 sandhi
    flat.forEach(({ c, s }, i) => {
      const next = flat[i + 1];
      if (!next) return;
      const nt = parseSyllable(next.s).tone;
      if (c === '不') {
        if (s === 'bú' && nt !== 4) err(where, `不 marked bú before tone ${nt} (${next.c})`);
        if (s === 'bù' && nt === 4) err(where, `不 before 4th tone (${next.c}) should be bú`);
      }
      if (c === '一') {
        if (s === 'yí' && nt !== 4 && nt !== 5) err(where, `一 marked yí before tone ${nt} (${next.c})`);
        if (s === 'yì' && nt === 4) err(where, `一 marked yì before 4th tone (${next.c}): should be yí`);
      }
    });
  }

  function checkText(where, src) {
    const stray = strayHan(src);
    if (stray.length) err(where, `characters without pinyin: ${stray.join('')}`);
    const tokens = parseLine(src);
    checkTokens(where, tokens);
    return tokens;
  }

  function checkBlock(where, src, { needEn = true } = {}) {
    for (const raw of src.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (needEn && !raw.includes(' = ')) err(where, `missing " = English": ${raw.slice(0, 40)}`);
      if (/[a-z]\]\./.test(raw) || /\]\.[“”"]/.test(raw)) warn(where, `ASCII period after a word (use 。): ${raw.slice(0, 50)}`);
    }
    const lines = parseBlock(src);
    lines.forEach((l, i) => {
      checkText(`${where}#${i + 1}`, src.split('\n').map((x) => x.trim()).filter((x) => x && !x.startsWith('//'))[i].split(' = ')[0]);
      if (needEn && !l.en) err(`${where}#${i + 1}`, 'empty English');
    });
    return lines;
  }

  const ids = new Set();
  const uniq = (id, where) => { if (ids.has(id)) err(where, `duplicate id ${id}`); ids.add(id); };

  for (const c of [...clips, ...series]) {
    const where = c.id;
    uniq(c.id, where);
    checkTopics(where, c.topics);
    checkText(`${where}:title`, c.title);
    const lines = checkBlock(where, c.lines);
    for (const l of lines) if (l.speaker && c.cast && !c.cast[l.speaker]) err(where, `speaker ${l.speaker} not in cast`);
  }
  for (const r of reels) {
    uniq(r.id, r.id);
    checkTopics(r.id, r.topics);
    checkText(`${r.id}:title`, r.title);
    checkBlock(r.id, r.lines);
    if (!r.en) err(r.id, 'no English title');
  }
  // measure words: every noun should be in the dictionary (otherwise the drill skips it)
  for (const row of measures) {
    if (!isValidSyllable(row.py)) err(`measure ${row.m}`, `bad pinyin ${row.py}`);
    for (const raw of row.n) {
      const [n, py, gloss] = raw.split('|');
      if (py) { for (const syl of py.split(' ')) if (!isValidSyllable(syl)) err(`measure ${row.m}`, `${n}: bad pinyin ${syl}`); if (!gloss) err(`measure ${row.m}`, `${n}: reading without a gloss`); if (hanCount(n) !== py.split(' ').length) err(`measure ${row.m}`, `${n}: ${hanCount(n)} chars vs ${py}`); }
      else if (!dict.lookup(n).length) warn(`measure ${row.m}`, `${n} isn't in the dictionary: add "${n}|pinyin|gloss"`);
    }
  }
  for (const f of facts) { uniq(f.id, f.id); checkTopics(f.id, f.topics); checkBlock(f.id, f.lines); }
  for (const g of grammar) { uniq(g.id, g.id); checkTopics(g.id, g.topics); checkBlock(g.id, g.examples); if (!g.explain) err(g.id, 'no explanation'); }
  for (const s of slang) { uniq(s.id, s.id); checkTopics(s.id, s.topics); checkText(`${s.id}:term`, s.term); checkBlock(s.id, s.ex); }
  for (const i of idioms) { uniq(i.id, i.id); checkTopics(i.id, i.topics); checkText(`${i.id}:term`, i.term); checkBlock(i.id, i.ex); }
  for (const h of hanzi) {
    uniq(h.id, h.id);
    if (!isValidSyllable(h.py)) err(h.id, `bad pinyin ${h.py}`);
    if (h.ex) checkBlock(h.id, h.ex);
  }

  if (missing.size) console.log(`\nMissing words (${missing.size}): ${[...missing.keys()].join(' ')}`);
  const total = clips.length + reels.length + series.length + facts.length + grammar.length + slang.length + hanzi.length + idioms.length;
  console.log(`\n${total} items: ${clips.length} clips, ${reels.length} reels, ${series.length} episodes, ${facts.length} facts, ${grammar.length} grammar, ${slang.length} slang, ${hanzi.length} hanzi, ${idioms.length} idioms`);
}

// ---- part 2: generated data (channels, video library, ShuaShua's own subtitles) ------------------------
// Errors = structure that would break the app or lose subtitles. Warnings = quality (see the top of this file).

const KINDS = new Set(['learner', 'native', 'edutainment', 'english']);
const LANGS = new Set(['en', 'zh']);
const CHANNEL_LANGS = new Set(['en', 'zh', 'yue']);
const VIDEO_ID = /^[\w-]{11}$/;
const THIN_WORDS = 15;   // the app counts a video as "has subtitles" from this many words on (hasSubs in js/subs.js)
const THIN_CUES = 4;     // fewer lines than this is not worth a card
const THIN_HANZI = 15;   // fewer different characters than this is not worth a card
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const isObject = (x) => x && typeof x === 'object' && !Array.isArray(x);

async function readJson(file) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (e) { return { missing: true, error: e.message }; }
  try { return { data: JSON.parse(text) }; } catch (e) { return { error: e.message }; }
}

/** A clip window (C1): [start, end] in seconds on the video's own timeline. → a problem text, or null. */
function windowProblem(win) {
  if (!Array.isArray(win) || win.length !== 2 || !win.every(finite)) return 'win must be [start, end] in seconds';
  if (win[0] < 0 || win[1] <= win[0]) return `win [${win}] must have 0 <= start < end`;
  return null;
}

function checkChannels(cfg) {
  const keys = new Set();
  if (!Array.isArray(cfg.excludeKeywords) || cfg.excludeKeywords.some((k) => typeof k !== 'string' || !k.trim())) err('channels.json', 'excludeKeywords must be a list of non-empty words');
  if (!Array.isArray(cfg.channels) || !cfg.channels.length) { err('channels.json', 'no channels'); return keys; }
  for (const c of cfg.channels) {
    const where = `channels.json:${c.key}`;
    if (typeof c.key !== 'string' || !/^[a-z0-9]+$/.test(c.key)) err(where, 'key must be lower-case letters and digits');
    if (keys.has(c.key)) err(where, 'duplicate key');
    keys.add(c.key);
    if (!/^UC[\w-]{22}$/.test(c.id || '')) err(where, `channel id "${c.id}" doesn't look like a YouTube channel id (UC + 22 characters)`);
    if (typeof c.name !== 'string' || !c.name) err(where, 'no name');
    if (!KINDS.has(c.kind)) err(where, `unknown kind "${c.kind}" (${[...KINDS].join(' / ')})`);
    if (!finite(c.level) || c.level < 0 || c.level > 6) err(where, `level must be a number from 0 to 6, got ${c.level}`);
    checkTopics(where, c.topics);
    for (const t of c.noTopics || []) if (!TOPICS.has(t)) err(where, `unknown noTopics entry "${t}"`);
    if (c.excludeKeywords && (!Array.isArray(c.excludeKeywords) || c.excludeKeywords.some((k) => typeof k !== 'string' || !k.trim()))) err(where, 'excludeKeywords must be a list of non-empty words');
    if (c.cap != null && !(Number.isInteger(c.cap) && c.cap > 0)) err(where, `cap must be a whole number above 0, got ${c.cap}`);
    if (c.subs != null && typeof c.subs !== 'string') err(where, 'subs must be text');
    if (c.speech != null && typeof c.speech !== 'boolean') err(where, 'speech must be true or false (false = hardly anyone talks: no subtitles are made for it)');
    if (c.lang != null && !CHANNEL_LANGS.has(c.lang)) err(where, `lang "${c.lang}" must be one of ${[...CHANNEL_LANGS].join(' / ')} ("yue" = Cantonese: no subtitles are made for it)`);
    if (/auto-?translat|youtube.?caption/i.test(c.subs || '')) warn(where, `subs "${c.subs}" talks about YouTube captions; ShuaShua makes its own subtitles. subs should only describe text already in the picture`);
  }
  return keys;
}

/** One subtitle record against its index entry. → the cue / hanzi counts, for the quality warnings. */
function checkRecord(id, entry, rec) {
  const where = `subs/${id}`;
  const e = typeof entry === 'string' ? { l: entry } : entry;
  if (!isObject(e)) { err(where, 'index entry is not an object'); return; }
  if (rec.vid !== id) err(where, `file says vid "${rec.vid}"`);
  if (rec.v !== 2) warn(where, `record version ${rec.v} (expected 2)`);
  if (!LANGS.has(rec.lang)) err(where, `lang "${rec.lang}" is not en or zh`);
  if (!LANGS.has(e.l)) err(where, `index l "${e.l}" is not en or zh`);
  else if (rec.lang !== e.l) err(where, `index says ${e.l}, file says ${rec.lang}`);
  // The index repeats the file's vocabulary stats and clip window; they must agree.
  if (typeof entry !== 'string') {
    if (!isObject(rec.stats)) err(where, 'file has no stats');
    else for (const k of ['n', 'lv', 'w']) if (JSON.stringify(rec.stats[k]) !== JSON.stringify(e[k])) err(where, `index ${k} (${JSON.stringify(e[k])}) differs from the file's stats (${JSON.stringify(rec.stats[k])})`);
  }
  for (const [what, win] of [['file', rec.win], ['index', e.win]]) {
    const bad = win === undefined ? null : windowProblem(win);
    if (bad) err(where, `${what}: ${bad}`);
  }
  if (JSON.stringify(rec.win) !== JSON.stringify(e.win)) err(where, `the file's win (${JSON.stringify(rec.win)}) and the index's (${JSON.stringify(e.win)}) differ`);
  const win = Array.isArray(rec.win) && !windowProblem(rec.win) ? rec.win : null;
  if (win && win[1] - win[0] > MAX_WHOLE_SECONDS) warn(where, `window [${win}] is longer than ${MAX_WHOLE_SECONDS} s: a clip window should be about 60-90 s`);

  if (!Array.isArray(rec.cues) || !rec.cues.length) { err(where, 'no cues'); return; }
  const letters = new Set();
  let prevStart = -Infinity;
  let words = 0;
  let outside = 0;
  rec.cues.forEach((cue, i) => {
    const at = `${where}#${i + 1}`;
    if (!Array.isArray(cue) || cue.length < 3) { err(at, 'a cue is [start, end, line, english]'); return; }
    const [start, end, line, en] = cue;
    if (!finite(start) || !finite(end) || start < 0) err(at, `bad times ${start} → ${end}`);
    else {
      if (end <= start) err(at, `ends (${end}) before it starts (${start})`);
      if (start < prevStart) err(at, `starts at ${start}, before the previous line (${prevStart})`);
      prevStart = start;
      if (win && (end < win[0] || start > win[1])) outside++;
    }
    if (typeof line !== 'string') { err(at, 'the line is not text'); return; }
    if (en != null && typeof en !== 'string') err(at, 'the English is not text');
    // Alignment only: one pinyin syllable per character, all valid. (The dictionary is not consulted:
    // generated lines contain words the dictionary doesn't have, and that is fine.)
    const stray = strayHan(line);
    if (stray.length) err(at, `characters without pinyin: ${stray.join('')}`);
    const tokens = parseLine(line).filter((t) => t.t === 'w');
    if (!tokens.length) warn(at, `no words in "${line.slice(0, 30)}"`);
    for (const w of tokens) {
      words++;
      const chars = [...w.zh];
      for (const c of chars) letters.add(c);
      if (chars.length !== w.py.length) err(at, `${w.zh}[${w.py.join(' ')}]: ${chars.length} characters vs ${w.py.length} syllables`);
      for (const s of w.py) if (!isValidSyllable(s)) err(at, `${w.zh}: invalid syllable "${s}"`);
    }
    // "我 我": one word said twice and nothing else is what speech recognition makes of music.
    const zhOnly = tokens.map((t) => t.zh);
    if (zhOnly.length >= 2 && new Set(zhOnly).size === 1 && !/[，。！？]/.test(line.replace(/\[[^\]]*\]/g, ''))) warn(at, `only a repeated word: ${zhOnly.join(' ')}`);
  });
  if (win && outside) warn(where, `${outside} cue(s) lie outside the clip window [${win}]`);
  // Quality: records too thin to be worth a card.
  const n = typeof rec.stats?.n === 'number' ? rec.stats.n : words;
  if (n < THIN_WORDS) warn(where, `only ${n} words: the app won't count it as having subtitles (needs ${THIN_WORDS}). Consider moving it to "none"`);
  else if (rec.cues.length < THIN_CUES || letters.size < THIN_HANZI) warn(where, `thin: ${rec.cues.length} lines, ${letters.size} different characters`);
}

async function checkLibrary() {
  const stats = { videos: 0, channels: 0, subtitled: 0, usable: 0 };

  // channels.json
  const cfgFile = await readJson(CHANNELS_FILE);
  let cfgKeys = null;
  if (cfgFile.data) cfgKeys = checkChannels(cfgFile.data);
  else err('channels.json', `${cfgFile.missing ? 'missing' : 'not valid JSON'}: ${cfgFile.error}`);

  // data/youtube.json
  const libFile = await readJson(path.join(DATA_DIR, 'youtube.json'));
  const lib = libFile.data;
  if (!lib) { err('youtube.json', `${libFile.missing ? 'missing' : 'not valid JSON'}: ${libFile.error}`); return; }
  if (!isObject(lib.channels)) err('youtube.json', 'no channels table');
  if (!Array.isArray(lib.videos) || !lib.videos.length) { err('youtube.json', 'no videos (a refresh gone wrong would look like this)'); return; }
  if (lib.rejected != null && (!Array.isArray(lib.rejected) || lib.rejected.some((id) => typeof id !== 'string'))) err('youtube.json', 'rejected must be a list of ids');

  // data/subs
  const subsDir = path.join(DATA_DIR, 'subs');
  const indexFile = await readJson(path.join(subsDir, 'index.json'));
  let index = { videos: {}, none: {} };
  if (indexFile.data) {
    index = indexFile.data;
    if (!isObject(index.videos)) { err('subs/index.json', 'videos must be an object'); index = { ...index, videos: {} }; }
    if (index.none != null && !isObject(index.none)) { err('subs/index.json', 'none must be an object'); index = { ...index, none: {} }; }
  } else if (indexFile.missing) warn('subs/index.json', 'missing: the app will see no subtitles yet');
  else err('subs/index.json', `not valid JSON: ${indexFile.error}`);
  const subtitled = new Set(Object.keys(index.videos));
  const none = index.none || {};

  const seenIds = new Set();
  const byId = new Map();
  const keptOrphans = []; // subtitled videos of channels that left channels.json (kept on purpose)
  const droppedOrphans = []; // the rest: the next refresh removes them
  let tooLong = 0;
  for (const v of lib.videos) {
    const where = `youtube.json:${v?.id}`;
    if (!isObject(v) || !VIDEO_ID.test(v.id || '')) { err(where, 'not a video entry with an 11-character id'); continue; }
    if (seenIds.has(v.id)) err(where, 'duplicate video');
    seenIds.add(v.id);
    byId.set(v.id, v);
    if (typeof v.t !== 'string' || !v.t.trim()) err(where, 'no title');
    if (!isObject(lib.channels) || !lib.channels[v.ch]) err(where, `channel "${v.ch}" is not in the channels table`);
    else if (cfgKeys && !cfgKeys.has(v.ch)) (subtitled.has(v.id) ? keptOrphans : droppedOrphans).push(`${v.ch}`);
    checkTopics(where, v.topics);
    if (v.short != null && typeof v.short !== 'boolean') err(where, 'short must be true or false');
    if (v.dur != null && !(finite(v.dur) && v.dur >= 0)) err(where, `bad length ${v.dur}`);
    else if (v.dur > MAX_LIBRARY_SECONDS && !subtitled.has(v.id)) tooLong++;
    if (v.pub != null && !/^\d{4}-\d{2}-\d{2}$/.test(v.pub)) err(where, `pub "${v.pub}" is not a YYYY-MM-DD date (leave it null when unknown)`);
    if (v.pubApprox != null && !/^\d{4}-\d{2}-\d{2}$/.test(v.pubApprox)) err(where, `pubApprox "${v.pubApprox}" is not a YYYY-MM-DD date`);
    if (v.pub && v.pubApprox) warn(where, 'has an exact pub and a guessed pubApprox: the next refresh drops the guess');
    if (!finite(v.lvl)) err(where, `bad level ${v.lvl}`);
  }
  const count = (list) => [...new Set(list)].map((ch) => `${ch} (${list.filter((c) => c === ch).length})`).join(', ');
  if (droppedOrphans.length) warn('youtube.json', `${droppedOrphans.length} videos belong to channels that are no longer in channels.json: the next refresh drops them: ${count(droppedOrphans)}`);
  if (keptOrphans.length) warn('youtube.json', `${keptOrphans.length} video(s) kept because they have subtitles, though their channel left channels.json: ${count(keptOrphans)}`);
  if (tooLong) warn('youtube.json', `${tooLong} videos are over the ${MAX_LIBRARY_SECONDS} s limit: the next refresh drops them`);
  for (const id of lib.rejected || []) if (byId.has(id) && !subtitled.has(id)) warn(`youtube.json:${id}`, 'is both in the library and in the rejected list');
  // The shelf (videos the refresh cut, kept in case they get subtitles meanwhile) is a list of video entries.
  if (lib.shelf != null && (!Array.isArray(lib.shelf) || lib.shelf.some((e) => !isObject(e) || !VIDEO_ID.test(e.id || '')))) err('youtube.json', 'shelf must be a list of video entries');
  else for (const e of lib.shelf || []) if (byId.has(e.id)) warn(`youtube.json:${e.id}`, 'is both in the library and on the shelf: the next refresh clears the shelf entry');
  stats.videos = lib.videos.length;
  stats.channels = new Set(lib.videos.map((v) => v.ch)).size;

  // Every index entry needs a readable file that agrees with it, and (for the app) a library video.
  for (const [id, entry] of Object.entries(index.videos)) {
    const where = `subs/${id}`;
    stats.subtitled++;
    if (!VIDEO_ID.test(id)) { err(where, 'not a video id'); continue; }
    const f = await readJson(path.join(subsDir, `${id}.json`));
    if (!f.data) { err(where, `listed in index.json but its file is ${f.missing ? 'missing' : `unreadable (${f.error})`}`); continue; }
    checkRecord(id, entry, f.data);
    if ((typeof entry === 'object' ? entry.n : f.data.stats?.n) >= THIN_WORDS) stats.usable++;
    const v = byId.get(id);
    if (!v) warn(where, 'is not in youtube.json (fine if you added it with ＋ Add, which the app shows from your own list; otherwise the feed will not show it)');
    else if (v.dur && Array.isArray(f.data.win) && f.data.win[1] > v.dur + 2) warn(where, `window [${f.data.win}] runs past the end of the video (${v.dur} s)`);
    if (none[id]) warn(where, 'is listed both as subtitled and as having no speech');
  }
  // Subtitle files nobody lists.
  let files = [];
  try { files = await fs.readdir(subsDir); } catch { /* no folder yet */ }
  for (const f of files) if (/^[\w-]{11}\.json$/.test(f) && !subtitled.has(f.slice(0, 11))) warn(`subs/${f}`, 'is not listed in index.json (an orphan file)');

  console.log(`Library: ${stats.videos} videos in ${stats.channels} channels; ${stats.subtitled} with subtitles (${stats.usable} with ${THIN_WORDS}+ words)`);
}

if (!LIBRARY_ONLY) checkAuthored();
await checkLibrary();
console.log(`${errors} errors, ${warnings} warnings`);
process.exit(errors ? 1 : 0);
