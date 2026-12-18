#!/usr/bin/env node
// The full dictionary behind word look-ups, for every word the built-in list (data/dict.js, ~750 words)
// doesn't have: CC-CEDICT (about 120,000 words) split into 64 small files in data/cedict/ that the app loads
// one at a time, only when you tap such a word (js/cedict.js). Made once on your computer; the files go to
// GitHub with your subtitles (tools/publish.mjs), so the site on your phone has them too.
//   npm run dict                        download CC-CEDICT (≈4 MB) and build data/cedict/
//   npm run dict -- FILE                build from a copy you already have (cedict_ts.u8, gzipped or not)
//   npm run dict -- --force             build again even though it's there
// `npm run setup` runs it, and `npm run dev` does too when data/cedict/ is missing.
//
// CC-CEDICT © MDBG and contributors, licensed CC BY-SA 4.0 — https://cc-cedict.org/wiki/ (data/cedict/meta.json says so too).
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { numberedToMarked } from '../js/pinyin.js';
import { SHARDS, shardOf } from '../js/cedict.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DICT_DIR = path.join(ROOT, 'data', 'cedict');
export const CEDICT_URL = 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz';
export const LICENSE = { source: 'CC-CEDICT', by: 'MDBG and contributors', license: 'CC BY-SA 4.0', url: 'https://cc-cedict.org/wiki/' };

const LINE = /^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s+\/(.+)\/\s*$/;
const MAX_SENSES = 4;
const MAX_GLOSS = 90; //  characters: the gloss is a quick answer, not the full entry (MDBG / Pleco are one tap away)
const MAX_READINGS = 4;

/** "個|个[ge4]" or "个[ge4]" inside a definition → "个": the simplified form, without the numbered pinyin. */
const tidyRefs = (s) => s.replace(/(?:[^\s|,;()[\]/]+\|)?([^\s|,;()[\]/]+)\[[^\]]*\]/g, '$1');
/** Senses that only point at another entry: dropped when the word has a real meaning too. */
const POINTER = /^(?:(?:old|archaic|ancient|Japanese|Korean|erhua|euphemistic|non-standard)\s+)*variant of\b|^see (?:also )?\S|^also written\b|^Taiwan pr\./i;

/**
 * One CC-CEDICT line → { zh (simplified), p (marked pinyin, one syllable per character), g (short gloss),
 * cl (measure words), name, pointer (only "variant of …") } or null for comments and lines it can't read.
 */
export function parseEntry(line) {
  const m = LINE.exec(line);
  if (!m) return null;
  const [, , zh, rawPy, defs] = m;
  const py = numberedToMarked(rawPy.trim().replace(/\s+/g, ' ')).replace(/u:/gi, 'ü');
  const all = defs.split('/').map((s) => s.trim()).filter(Boolean);
  const cl = all.filter((s) => s.startsWith('CL:')).flatMap((s) => s.slice(3).split(',').map((x) => tidyRefs(x.trim()))).filter(Boolean);
  const senses = all.filter((s) => !s.startsWith('CL:')).map(tidyRefs);
  const real = senses.filter((s) => !POINTER.test(s));
  const use = real.length ? real : senses;
  let g = '';
  for (const s of use.slice(0, MAX_SENSES)) {
    const next = g ? `${g}; ${s}` : s;
    if (g && next.length > MAX_GLOSS) break;
    g = next;
  }
  if (g.length > MAX_GLOSS + 30) g = `${g.slice(0, MAX_GLOSS).replace(/[\s,;]+\S*$/, '')}…`;
  if (!g) return null;
  // Proper nouns have capitalised pinyin (Běi jīng, Lǐ): kept, but after the common reading of the same characters.
  return { zh, p: py, g, cl: [...new Set(cl)].slice(0, 3), name: /^[A-Z]/.test(rawPy.trim()), pointer: !real.length };
}

/** CC-CEDICT text → { shards: [{ word: [[p, g, 1?]] }] × SHARDS, words, header } */
export function buildShards(text) {
  const byWord = new Map();
  const header = {};
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#!')) { const [k, v] = line.slice(2).trim().split('='); if (k && v) header[k.trim()] = v.trim(); continue; }
    if (!line || line.startsWith('#')) continue;
    const e = parseEntry(line);
    if (!e) continue;
    const list = byWord.get(e.zh) || [];
    // The same reading again (two traditional spellings of one simplified word): keep the one with a real meaning.
    // Case counts: 李 lǐ "plum" and 李 Lǐ "surname Li" are two entries.
    const same = list.findIndex((x) => x.p === e.p);
    if (same >= 0) { if (list[same].pointer && !e.pointer) list[same] = e; continue; }
    list.push(e);
    byWord.set(e.zh, list);
  }
  const shards = Array.from({ length: SHARDS }, () => ({}));
  const rank = (e) => (e.pointer ? 2 : 0) + (e.name ? 1 : 0);
  for (const [zh, list] of byWord) {
    list.sort((a, b) => rank(a) - rank(b));
    shards[shardOf(zh)][zh] = list.slice(0, MAX_READINGS).map((e) => {
      const g = e.cl.length ? `${e.g} (measure word: ${e.cl.join(', ')})` : e.g;
      return e.name ? [e.p, g, 1] : [e.p, g];
    });
  }
  return { shards, words: byWord.size, header };
}

/** Download CC-CEDICT → its text. */
export async function download(url = CEDICT_URL) {
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`);
  return decode(Buffer.from(await r.arrayBuffer()));
}
const decode = (buf) => (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8');

/** Write the 64 files + meta.json into `dir`, replacing what was there in one go (a half-written set is never left behind). */
export async function writeDict(text, dir = DICT_DIR) {
  const { shards, words, header } = buildShards(text);
  if (words < 1) throw new Error('no dictionary entries found — is that a CC-CEDICT file?');
  const tmp = `${dir}.tmp-${process.pid}`;
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(tmp, { recursive: true });
  let bytes = 0;
  for (let n = 0; n < SHARDS; n++) {
    const body = JSON.stringify(shards[n]);
    bytes += Buffer.byteLength(body);
    await fs.writeFile(path.join(tmp, `${String(n).padStart(2, '0')}.json`), body);
  }
  const meta = { v: 1, shards: SHARDS, words, ...LICENSE, released: header.date || null, built: new Date().toISOString().slice(0, 10) };
  await fs.writeFile(path.join(tmp, 'meta.json'), `${JSON.stringify(meta, null, 1)}\n`);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rename(tmp, dir);
  return { ...meta, bytes };
}

export const dictReady = (dir = DICT_DIR) => existsSync(path.join(dir, 'meta.json'));

/**
 * The dictionary for tools on this PC (the subtitle maker): word → [{ p, g, name }], reading each file once.
 * null when it isn't built yet. CEDICT_DIR points it elsewhere (tests point it at nothing).
 */
export function wordLookup(dir = process.env.CEDICT_DIR || DICT_DIR) {
  if (!dictReady(dir)) return null;
  const shards = new Map();
  return (word) => {
    const n = shardOf(word);
    if (!shards.has(n)) {
      let d = {};
      try { d = JSON.parse(readFileSync(path.join(dir, `${String(n).padStart(2, '0')}.json`), 'utf8')); } catch { /* a missing file: no words */ }
      shards.set(n, d);
    }
    const list = Object.prototype.hasOwnProperty.call(shards.get(n), word) ? shards.get(n)[word] : null;
    return Array.isArray(list) ? list.map(([p, g, name]) => ({ p, g, name: Boolean(name) })) : [];
  };
}

/** Build it if it isn't there yet (what `npm run dev` calls). → the meta, or null if it was already there. */
export async function ensureDict({ dir = DICT_DIR, url = CEDICT_URL, log = () => {} } = {}) {
  if (dictReady(dir)) return null;
  log('downloading the full dictionary (CC-CEDICT, about 4 MB, once) …');
  const meta = await writeDict(await download(url), dir);
  log(`✓ dictionary ready: ${meta.words.toLocaleString('en')} words (data/cedict/)`);
  return meta;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file && !args.includes('--force') && dictReady()) { console.log('  ✓ dictionary already built (data/cedict/) — npm run dict -- --force builds it again'); process.exit(0); }
  try {
    console.log(file ? `  reading ${file} …` : '  downloading CC-CEDICT (about 4 MB) …');
    const text = file ? decode(await fs.readFile(file)) : await download();
    const meta = await writeDict(text);
    console.log(`  ✓ ${meta.words.toLocaleString('en')} words in ${SHARDS} files (${Math.round(meta.bytes / 1024)} KB) → data/cedict/`);
    console.log(`    ${LICENSE.source} © ${LICENSE.by}, ${LICENSE.license} (${LICENSE.url})`);
  } catch (err) {
    console.error(`  ✗ couldn't build the dictionary: ${err.message}`);
    console.error('    Word look-ups still work for the built-in words; try again later with: npm run dict');
    process.exit(1);
  }
}
