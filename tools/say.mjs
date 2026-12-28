// Recordings made the moment you need them. Tap a word (from a subtitle, say) that has no recording and the app
// asks the dev server, which has the same Microsoft neural voice as the lesson recordings say it (edge-tts) and
// keeps the file: audio/x/<id>.mp3, listed in data/audio-more.json (same format as data/audio.json). They go to
// GitHub with your subtitles (tools/publish.mjs), so the site on your phone has them too.
// The repo is public, so only single words and text that ships with the app anyway go that way. Anything else may be
// yours (a message you pasted, your own subtitles): it is kept in .cache/say, which only this server reads.
// edge-tts is an online service: with no connection the app falls back to a natural device voice, or says there's
// no recording yet: never a robotic one.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VOICES, audioKey, termSpeech } from '../js/voices.js';
import { wordLookup } from './build-dict.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
/** .venv/bin/edge-tts (Mac, Linux) or .venv\Scripts\edge-tts.exe (Windows). */
export const EDGE_TTS = process.platform === 'win32' ? path.join(ROOT, '.venv', 'Scripts', 'edge-tts.exe') : path.join(ROOT, '.venv', 'bin', 'edge-tts');
export const SAY_DIR = path.join(ROOT, 'audio', 'x');
export const SAY_INDEX = path.join(ROOT, 'data', 'audio-more.json');
export const LOCAL_DIR = path.join(ROOT, '.cache', 'say'); // recordings of your own text, and their list (index.json)
export const MAX_CHARS = 60;
const HAN = /[〇㐀-䶿一-鿿豈-﫿]/;
const RETRY_AFTER_FAIL_MS = 60e3; // offline: don't make every tap wait for the same failure

/** Text worth saying: some Chinese, short, no control characters. → the cleaned text or null. */
export function cleanSayText(text) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!t || [...t].length > MAX_CHARS || !HAN.test(t)) return null;
  return t;
}

/** The file name tools/tts_render.py gives the same voice + text, so `npm run audio` and this never record it twice. */
export const fileId = (cfg, text) => crypto.createHash('sha1').update(`${cfg.voice}|${cfg.rate || ''}|${cfg.pitch || ''}|${text}`, 'utf8').digest('hex').slice(0, 12);

/** Every piece of text that comes with the app: lesson lines and titles, terms, words and measure-word phrases. */
async function shippedText() {
  const C = await import('../js/content.js');
  const out = new Set([...C.vocabulary().keys(), ...C.glossary.keys()]);
  for (const it of C.items) {
    for (const t of [it.titleZh, it.termZh, termSpeech(it.termZh), it.char]) if (t) out.add(t);
    for (const l of it.lines) { out.add(l.zh); for (const t of l.tokens) if (t.t === 'w') out.add(t.zh); }
  }
  for (const n of C.measureNouns()) { out.add(n.zh); for (const m of n.ok) out.add(C.measurePhrase(m, n).zh); }
  return new Set([...out].map(cleanSayText).filter(Boolean));
}

/**
 * cmd: the edge-tts command ([exe] or [node, fake.mjs] in tests). onNew(key) runs after each new recording to send.
 * → { enabled, dir, indexFile, localDir, status(), say(text, code) → { ok, f } | { ok: false, status, detail } }
 *   f is 'x/<id>' wherever the file is kept: in `dir`, or (your own text) in `localDir`.
 */
export async function createSay({
  cmd = [EDGE_TTS], enabled = existsSync(cmd[0]), dir = SAY_DIR, indexFile = SAY_INDEX, timeoutMs = 25000, onNew = () => {}, log = () => {},
  localDir = indexFile === SAY_INDEX ? LOCAL_DIR : path.join(path.dirname(indexFile), '.say'), // (tests: beside their own list)
} = {}) {
  const readIndex = async (file) => {
    try {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      if (saved?.items && typeof saved.items === 'object') return { v: 1, items: saved.items };
    } catch { /* none yet */ }
    return { v: 1, items: {} };
  };
  // What goes to GitHub, and what stays on this PC.
  const shared = { dir, indexFile, index: await readIndex(indexFile) };
  const kept = { dir: localDir, indexFile: path.join(localDir, 'index.json'), index: await readIndex(path.join(localDir, 'index.json')) };
  let shipped = null;
  const isShipped = async (t) => {
    shipped ||= await shippedText().catch((err) => { log(`couldn't read the lessons (${err.message}): new recordings stay on this PC`); return null; });
    return Boolean(shipped?.has(t));
  };
  /** May a recording of this go to GitHub? Text that ships with the app, or one word a dictionary knows (so no names). */
  const publishable = async (t, code) => (await isShipped(t)) || (code === 'w' && Boolean(wordLookup()?.(t).length));
  const inflight = new Map(); // key → Promise
  let queue = Promise.resolve(); // one edge-tts at a time: it's quick, and the service dislikes bursts
  let saving = Promise.resolve();
  let failedAt = 0;
  let lastError = null;

  const save = ({ indexFile: file, index }) => {
    saving = saving.then(async () => {
      const tmp = `${file}.tmp`;
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(tmp, `${JSON.stringify(index)}\n`);
      await fs.rename(tmp, file);
    }).catch((err) => log(`couldn't save ${path.basename(file)}: ${err.message}`));
    return saving;
  };
  const mp3 = (where, f) => path.join(where.dir, `${String(f).replace(/^x\//, '')}.mp3`);

  // Lines recorded before the two were kept apart: take them out of what goes to GitHub. (Words stay: they are single
  // words, and without the full dictionary this couldn't tell one from a name.)
  for (const [key, e] of Object.entries(shared.index.items)) {
    const [code, ...rest] = key.split('|');
    if (code === 'w' || await isShipped(rest.join('|'))) continue;
    try {
      await fs.mkdir(localDir, { recursive: true });
      if (existsSync(mp3(shared, e.f))) { await fs.copyFile(mp3(shared, e.f), mp3(kept, e.f)); await fs.rm(mp3(shared, e.f)); }
      kept.index.items[key] = e;
      delete shared.index.items[key];
      await save(kept);
      await save(shared);
    } catch (err) { log(`couldn't move a recording of your own text out of ${path.basename(dir)}: ${err.message}`); }
  }

  function render(text, cfg, into) {
    const id = fileId(cfg, text);
    const out = path.join(into, `${id}.mp3`);
    if (existsSync(out)) return Promise.resolve(id);
    const part = `${out}.part`;
    return fs.mkdir(into, { recursive: true }).then(() => new Promise((resolve, reject) => {
      // --opt=value: a text or rate that starts with "-" can't be mistaken for an option.
      const args = [...cmd.slice(1), `--voice=${cfg.voice}`, `--rate=${cfg.rate || '+0%'}`, `--pitch=${cfg.pitch || '+0Hz'}`, `--text=${text}`, `--write-media=${part}`];
      const child = spawn(cmd[0], args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let err = '';
      child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', async (code) => {
        clearTimeout(timer);
        const size = (await fs.stat(part).catch(() => null))?.size || 0;
        if (code === 0 && size > 0) { await fs.rename(part, out); resolve(id); return; }
        await fs.rm(part, { force: true });
        const why = err.trim().split('\n').filter(Boolean).pop() || (code === null ? 'took too long' : `exit ${code}`);
        reject(new Error(why.slice(0, 200)));
      });
    }));
  }

  async function say(text, code = 'w') {
    if (!enabled) return { ok: false, status: 503, detail: 'edge-tts isn\'t installed (npm run setup)' };
    const t = cleanSayText(text);
    if (!t) return { ok: false, status: 400, detail: `expected up to ${MAX_CHARS} characters of Chinese` };
    const cfg = Object.prototype.hasOwnProperty.call(VOICES, code) ? VOICES[code] : null;
    if (!cfg) return { ok: false, status: 400, detail: 'unknown voice code' };
    const key = audioKey(code, t);
    const where = (await publishable(t, code)) ? shared : kept;
    const have = where.index.items[key];
    if (have?.f && existsSync(mp3(where, have.f))) return { ok: true, f: have.f };
    if (inflight.has(key)) return inflight.get(key);
    if (Date.now() - failedAt < RETRY_AFTER_FAIL_MS) return { ok: false, status: 503, detail: `recording isn't working right now (${lastError})` };
    const job = queue.then(() => render(t, cfg, where.dir)).then(async (id) => {
      where.index.items[key] = { f: `x/${id}` };
      await save(where);
      failedAt = 0;
      if (where === shared) onNew(key); // (something to send)
      return { ok: true, f: `x/${id}` };
    }, (err) => {
      failedAt = Date.now();
      lastError = err.message;
      log(`couldn't record "${t.slice(0, 12)}": ${err.message}`);
      return { ok: false, status: 503, detail: `couldn't record it (${err.message})` };
    }).finally(() => inflight.delete(key));
    queue = job.catch(() => {});
    inflight.set(key, job);
    return job;
  }

  return {
    enabled,
    dir,
    indexFile,
    localDir,
    say,
    status: () => ({ enabled, made: Object.keys(shared.index.items).length + Object.keys(kept.index.items).length, ...(Date.now() - failedAt < RETRY_AFTER_FAIL_MS ? { failing: lastError } : {}) }),
  };
}
