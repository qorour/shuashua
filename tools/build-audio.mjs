#!/usr/bin/env node
// Pre-records every line and word with natural neural voices, so narration sounds the same
// (and good) on every device instead of depending on the browser's built-in voice.
//
//   npm run audio          # renders only what's new or changed; safe to re-run
//
// One-time setup:  npm run setup   (makes .venv and installs edge-tts)
// Output: audio/<id>.mp3 + data/audio.json (lookup table + word timings for karaoke).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { items, vocabulary, glossary, measureNouns, measurePhrase } from '../js/content.js';
import { VOICES, lineCode, termSpeech, audioKey } from '../js/voices.js';
import { ROOT, venvExe } from './subs-core.mjs';

const OUT = path.join(ROOT, 'data', 'audio.json');
const AUDIO_DIR = path.join(ROOT, 'audio');
const PY = venvExe('python'); // .venv/bin/python, or .venv\Scripts\python.exe on Windows

// Words whose less common reading a TTS engine won't guess in isolation: record them inside
// a short phrase and play just that slice.
const CARRIERS = {
  '还|huán': ['我明天还你钱。', '还'],
  '长|zhǎng': ['孩子长高了。', '长'],
  '只|zhī': ['我有一只猫。', '只'],
  '得|děi': ['我得走了。', '得'],
  '种|zhòng': ['你种过花吗？', '种'],
  '喂|wéi': ['喂，你好！', '喂'],
  '着|zháo': ['我睡不着。', '着'],
  '地|dì': ['这块地很大。', '地'],
};
const PHRASES = ['太棒了！继续加油！', '你好！欢迎来到刷刷！我们开始吧！', '你好！今天我们学什么？', '开始！'];

const jobs = new Map();
const add = (key, text, code, carrier) => { if (text && /[㐀-鿿]/.test(text) && !jobs.has(key)) jobs.set(key, { key, text, code, ...(carrier ? { carrier } : {}) }); };

for (const it of items) {
  for (const line of it.lines) add(audioKey(lineCode(it, line), line.zh), line.zh, lineCode(it, line));
  if (it.termZh) add(audioKey('w', termSpeech(it.termZh)), termSpeech(it.termZh), 'w');
  if (it.char) add(audioKey('w', it.char), it.char, 'w');
  for (const line of it.lines) for (const t of line.tokens) if (t.t === 'w') add(audioKey('w', t.zh), t.zh, 'w');
}
for (const w of vocabulary().values()) add(audioKey('w', w.zh), w.zh, 'w');
for (const zh of glossary.keys()) add(audioKey('w', zh), zh, 'w');
for (const p of PHRASES) add(audioKey('n', p), p, 'n');
// 量词 drill: every noun alone and as 一 + measure word + noun (一只猫, 一条鱼…)
for (const n of measureNouns()) {
  add(audioKey('w', n.zh), n.zh, 'w');
  for (const m of n.ok) { const ph = measurePhrase(m, n).zh; add(audioKey('w', ph), ph, 'w'); }
}
for (const [k, [text, target]] of Object.entries(CARRIERS)) add(`w|${k}`, k.split('|')[0], 'w', { text, target });

let db = { v: 1, items: {} };
try { db = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch { /* first run */ }
const todo = [...jobs.values()].filter((j) => !db.items[j.key] || !existsSync(path.join(AUDIO_DIR, `${db.items[j.key].f}.mp3`)));
// drop entries for text that no longer exists
for (const k of Object.keys(db.items)) if (!jobs.has(k)) delete db.items[k];
console.log(`${jobs.size} clips needed, ${todo.length} to render.`);

if (todo.length) {
  if (!existsSync(PY)) { console.error('Missing .venv — run: npm run setup'); process.exit(1); }
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shuashua-tts-'));
  const jobsFile = path.join(tmp, 'jobs.json');
  const resultsFile = path.join(tmp, 'results.jsonl');
  await fs.writeFile(jobsFile, JSON.stringify({ voices: VOICES, jobs: todo }));
  await new Promise((resolve, reject) => {
    const p = spawn(PY, ['-I', path.join(ROOT, 'tools', 'tts_render.py'), jobsFile, AUDIO_DIR, resultsFile], { stdio: 'inherit' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`renderer exited ${code}`))));
  });
  const lines = (await fs.readFile(resultsFile, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const failed = lines.filter((r) => r.error);
  for (const r of lines) if (!r.error) { const { key, ...rest } = r; db.items[key] = rest; }
  if (failed.length) console.warn(`${failed.length} failed (re-run to retry):\n${failed.slice(0, 12).map((f) => `  ${f.key}: ${f.error}`).join('\n')}`);
  await fs.rm(tmp, { recursive: true, force: true });
}

// remove mp3s nothing points at any more
const keep = new Set(Object.values(db.items).map((x) => `${x.f}.mp3`));
let removed = 0;
for (const f of await fs.readdir(AUDIO_DIR).catch(() => [])) if (f.endsWith('.mp3') && !keep.has(f)) { await fs.rm(path.join(AUDIO_DIR, f)); removed++; }

db.v = 1;
db.updated = new Date().toISOString();
await fs.writeFile(OUT, JSON.stringify(db));
const size = (await Promise.all([...keep].map((f) => fs.stat(path.join(AUDIO_DIR, f)).then((s) => s.size).catch(() => 0)))).reduce((a, b) => a + b, 0);
console.log(`audio.json: ${Object.keys(db.items).length} clips, ${(size / 1e6).toFixed(1)} MB of audio${removed ? `, ${removed} stale files removed` : ''}.`);
