// Your word notebook: what a word means, how it's read and the exact line you met it in, saved the moment you tap
// it. About a third of subtitle words aren't in the built-in list (data/dict.js), and the full dictionary loads too
// late for the feed to plan a quiz with it, so without this those words could never come back as a question.
// DOM-free (tested in Node).
//
// state.lex: zh → { py: 'jīng yà' (one syllable per character), g: 'amazed; astonished',
//                   m?: the moment you met it (see js/stars.js cleanMoment), t: when it was last tapped }
import { lookupWord, exampleFor } from './content.js';
import { joinSyllables } from './pinyin.js';
import { parseLine, plainText } from './text.js';
import { cleanMoment, isStarred } from './stars.js';

export const MAX_LEX = 1500;
const has = (o, k) => Boolean(o) && Object.prototype.hasOwnProperty.call(o, k);
const str = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

/**
 * Remember a word you tapped. Call it once with what is known right away, and again when the meaning arrives:
 * only what is passed changes, so a later call never erases the line or the reading. → the entry
 */
export function noteWord(state, zh, { py = '', g = '', moment = null } = {}, now = Date.now()) {
  if (!zh) return null;
  const lex = (state.lex ||= {});
  const e = has(lex, zh) ? lex[zh] : (lex[zh] = { py: '', g: '', t: now });
  const reading = Array.isArray(py) ? py.join(' ') : py;
  if (str(reading, 80)) e.py = str(reading, 80);
  if (str(g, 200)) e.g = str(g, 200);
  const m = moment ? cleanMoment(moment, now) : null;
  if (m?.line) e.m = m; // the latest line you met it in
  e.t = now;
  trim(state);
  return e;
}

/** Keep the notebook small: words you know or ignore go first, then the oldest; starred words never. */
function trim(state) {
  const keys = Object.keys(state.lex);
  if (keys.length <= MAX_LEX) return;
  const done = (zh) => (state.words?.[zh]?.s >= 2 ? 1 : 0);
  keys.filter((zh) => !isStarred(state, zh))
    .sort((a, b) => done(b) - done(a) || state.lex[a].t - state.lex[b].t)
    .slice(0, keys.length - MAX_LEX)
    .forEach((zh) => delete state.lex[zh]);
}

/**
 * Everything the app knows about a word without loading anything: the built-in list, else your notebook, else what
 * was kept when you starred it. → { zh, syl, py, gloss, level, own? } or null when its meaning isn't known (yet).
 */
export function infoOf(state, zh) {
  const b = lookupWord(zh);
  const e = has(state?.lex, zh) ? state.lex[zh] : null;
  if (b?.gloss) return e?.py && b.senses?.length > 1 ? asRead(b, e.py) : b;
  const s = has(state?.starred, zh) ? state.starred[zh] : null;
  const gloss = e?.g || s?.g || '';
  return gloss ? own(zh, e?.py || s?.py, gloss) : null;
}

/** A word with several readings, the one you tapped first: 还 tapped as huán is "to give back", then "still; also". */
const asRead = (b, py) => {
  const s = b.senses.find((x) => x.syl.join(' ') === py);
  if (!s) return b;
  return { ...b, syl: s.syl, py: s.py, gloss: [s, ...b.senses].map((x) => x.g).filter((g, i, a) => a.indexOf(g) === i).join(' · ') };
};

const own = (zh, py, gloss) => {
  const syl = String(py || '').split(' ').filter(Boolean);
  return { zh, syl, py: joinSyllables(syl), gloss, level: 4, senses: [], own: true };
};

/** The same for a card that has to show something: a word with no meaning yet still has its characters and reading. */
export const wordOf = (state, zh) => infoOf(state, zh)
  || own(zh, (has(state?.lex, zh) && state.lex[zh].py) || (has(state?.starred, zh) && state.starred[zh].py) || '', '');

/**
 * A sentence with the word in it: the line you met it in first (that's the one worth remembering), else one from
 * the lessons. → { line: { tokens, zh, en }, moment? , item? } or null
 */
export function sampleFor(state, zh, skipId) {
  const kept = [has(state?.lex, zh) ? state.lex[zh].m : null, ...(has(state?.starred, zh) ? state.starred[zh].m : [])];
  for (const m of kept) {
    if (!m?.line) continue;
    const tokens = parseLine(m.line);
    if (tokens.some((t) => t.t === 'w' && t.zh === zh)) return { line: { tokens, zh: plainText(tokens), en: m.en || '' }, moment: m };
  }
  return exampleFor(zh, skipId) || null;
}
