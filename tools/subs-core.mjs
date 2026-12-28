// Making subtitles, shared by the dev server (automatic, in the background: tools/subs-service.mjs)
// and `npm run subs` (bulk). ShuaShua generates them itself, on this computer:
//   1. yt-dlp downloads just the video's audio (no YouTube captions involved),
//   2. tools/subgen.py turns speech into timed lines (Whisper) and translates them (a local LLM),
//   3. tools/subs-lib.mjs makes tap-able hanzi + pinyin lines → data/subs/<id>.json + index.json.
// A video only enters the feed once its subtitles exist.
import fs from 'node:fs/promises';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordFromCues, indexEntry, statsFor, rejoinRecord } from './subs-lib.mjs';
import { wordLookup } from './build-dict.mjs';

// fileURLToPath (not .pathname): folders with spaces or non-ASCII names, and Windows, work too.
export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const VENV = path.join(ROOT, '.venv');
/** A program inside the Python venv: .venv/bin/<name>, or .venv\Scripts\<name>.exe on Windows. */
export const venvExe = (name, venv = VENV) => (process.platform === 'win32' ? path.join(venv, 'Scripts', `${name}.exe`) : path.join(venv, 'bin', name));
export const DEFAULT_YTDLP = venvExe('yt-dlp');
export const PYTHON = venvExe('python');
export const SUBGEN = path.join(ROOT, 'tools', 'subgen.py');
export const LIBRARY = path.join(ROOT, 'data', 'youtube.json');
export const REAL_SUBS_DIR = path.join(ROOT, 'data', 'subs');
export const CACHE_DIR = path.join(ROOT, '.cache');

// Length limits, shared by every tool (the browser can't import this file: js/ repeats the 3600).
export const MAX_WHOLE_SECONDS = 150; //     up to this long, a video is subtitled whole
export const MAX_LIBRARY_SECONDS = 3600; //  longer than this isn't worth keeping in the library; in between, one "best bit" window is subtitled

/** The learner's level for translations: HSK 1–6 in half steps (anything else, like 0, 100 or "abc", becomes def). */
export const clampLevel = (n, def = 3) => { const x = Number(n); return Number.isFinite(x) && x > 0 ? Math.min(6, Math.max(1, Math.round(x * 2) / 2)) : def; };

const RETRY_NONE_DAYS = 60;
export const ID_RE = /^[\w-]{11}$/;
const PERMANENT = /Video unavailable|private video|has been removed|members-only|age-restricted|confirm your age|This video is not available|account associated with this video has been terminated/i;
// YouTube's "slow down" comes in several wordings (it can even read "Video unavailable … try again later").
const LIMITED = /HTTP Error 429|Too Many Requests|try again later|rate-limited|rate limit/i;
// ("Sign in to confirm your age" is an age-restricted video, not a bot check.)
const BOT_CHECK = /confirm you.{0,8}re not a bot|not a bot|captcha challenge/i;
// This PC has no internet (its name lookups fail): nobody's fault, and no reason to give up on a video.
const NO_NET = /name resolution|getaddrinfo|Name or service not known|nodename nor servname|Network is unreachable|No route to host|Failed to resolve/i;

/** Where yt-dlp's and the generator's complaints go (git-ignored): read this first when subtitles stall. */
export const LOG_FILE = path.join(CACHE_DIR, 'subs.log');
export async function appendLog(lines, file = LOG_FILE) {
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    let old = '';
    try { old = await fs.readFile(file, 'utf8'); } catch { /* first entry */ }
    const next = `${old}${lines.map((l) => `${new Date().toISOString()} ${l}`).join('\n')}\n`;
    await fs.writeFile(file, next.length > 200000 ? next.slice(-150000) : next);
  } catch { /* logging is best effort */ }
}

/** "2026.12.06" → Date, so stale yt-dlp versions can be spotted (YouTube changes often). */
export const versionDate = (v) => { const m = String(v || '').match(/^(\d{4})\.(\d{2})\.(\d{2})/); return m ? new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) : null; };

export async function ytdlpVersion(bin) {
  if (!bin || (path.isAbsolute(bin) && !existsSync(bin))) return null;
  const { out, code } = await run(bin, ['--version'], 20000);
  return code === 0 ? out.trim().split('\n').pop() : null;
}

/**
 * Download one video's audio (the smallest decent audio-only stream; no ffmpeg needed).
 * Not "--no-part": a download that stops half-way stays '<id>.<ext>.part', which is never picked up.
 */
export async function downloadAudio(id, { bin, dir, timeoutMs = 180000 }) {
  const { out, code } = await run(bin, [
    '-f', 'ba[abr<=96]/ba/wa', '--no-playlist', '--no-progress', '--no-mtime', '--max-filesize', '80M',
    '--socket-timeout', '20', '--match-filter', `!is_live & duration < ${MAX_LIBRARY_SECONDS + 60}`,
    '-o', path.join(dir, '%(id)s.%(ext)s'), `https://www.youtube.com/watch?v=${id}`,
  ], timeoutMs);
  const name = (await fs.readdir(dir).catch(() => [])).find((f) => f.startsWith(`${id}.`) && !/\.(part|ytdl|json)$/.test(f));
  return {
    file: name ? path.join(dir, name) : null, log: out, code,
    limited: LIMITED.test(out),
    botCheck: BOT_CHECK.test(out),
    offline: !name && NO_NET.test(out),
    gone: PERMANENT.test(out),
    skipped: /does not pass filter|is a live|larger than max-filesize/i.test(out),
  };
}

/**
 * The speech-recognition + translation worker (tools/subgen.py), kept running so its models stay
 * loaded. One job at a time; it's restarted if it ever exits. cmd can be replaced (tests use a fake).
 * On every start it's told to "warm up" (load all its models, downloading them the first time, which
 * can take many minutes): jobs wait for that, and their time limit only starts afterwards.
 */
export class Generator {
  constructor({ cmd = null, log = () => {}, warn = () => {}, warmUp = true, warmTimeoutMs = 90 * 60e3 } = {}) {
    this.cmd = cmd || [PYTHON, SUBGEN, '--serve'];
    this.log = log; //   progress worth showing ("loading speech model…")
    this.warn = warn; // problems worth keeping in subs.log (the translator fell back to OPUS-MT…)
    this.warmUp = warmUp;
    this.warmTimeoutMs = warmTimeoutMs;
    this.proc = null;
    this.job = null;
    this.state = 'off'; // off | starting | loading models | idle | busy
    this.note = '';
    this.mt = null; //     which translator last worked: 'Qwen3-4B-Instruct-2507', 'opus-mt', …
    this.stderr = [];
    this.warming = null;
    this.closed = false; // close() was called: no new worker may be started (a job still in flight must not bring it back)
    this._warmResolve = null;
    this._warmTimer = null;
  }

  /** Is everything installed? (Python + faster-whisper + the translator libraries.) */
  async available() {
    if (this.cmd[1] !== SUBGEN) return true; // a stand-in (tests)
    if (!existsSync(this.cmd[0])) return false;
    const { code } = await run(this.cmd[0], ['-c', 'import faster_whisper, ctranslate2, sentencepiece'], 60000);
    return code === 0;
  }

  finishWarm() {
    clearTimeout(this._warmTimer);
    const r = this._warmResolve;
    this._warmResolve = null;
    r?.();
    if (this.proc && !this.job && this.state !== 'off') this.state = 'idle';
  }

  start() {
    if (this.proc || this.closed) return;
    this.state = 'starting';
    const env = { ...process.env, PATH: `${path.dirname(this.cmd[0])}${path.delimiter}${process.env.PATH || ''}`, PYTHONUNBUFFERED: '1' };
    const p = spawn(this.cmd[0], this.cmd.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], env });
    this.proc = p;
    this.warming = this.warmUp ? new Promise((resolve) => { this._warmResolve = resolve; }) : Promise.resolve();
    if (this.warmUp) {
      this._warmTimer = setTimeout(() => { this.note = 'models are still loading; carrying on anyway'; this.finishWarm(); }, this.warmTimeoutMs);
      p.stdin.write(`${JSON.stringify({ cmd: 'warm' })}\n`);
    }
    // Read as text with a proper UTF-8 decoder: a chunk boundary can fall inside a 3-byte hanzi, and adding raw
    // Buffers to a string would turn both halves into U+FFFD (a corrupted subtitle line, no error).
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.event === 'ready') { if (!this.job && this.warmUp && this._warmResolve) this.state = 'loading models'; else if (!this.job) this.state = 'idle'; continue; }
        if (msg.event === 'warm') {
          if (msg.mt) this.mt = msg.mt;
          if (msg.ok === false) this.warn(`some models didn't load up front: ${msg.detail || 'unknown reason'}`);
          this.finishWarm();
          continue;
        }
        if (msg.event === 'step') { this.job?.onStep?.(msg.step); continue; }
        if (msg.event) continue;
        if (this.job && msg.id === this.job.id) {
          const j = this.job;
          this.job = null;
          this.state = 'idle';
          clearTimeout(j.timer);
          if (msg.ok && msg.mt) this.mt = msg.mt;
          j.resolve(msg);
        }
      }
    });
    p.stderr.on('data', (d) => {
      for (const line of String(d).split('\n').map((l) => l.trim()).filter(Boolean)) {
        this.stderr = [...this.stderr.slice(-30), line];
        if (/^loading /.test(line)) { this.note = line; this.log(line); this.job?.arm?.(); } // a model is loading (maybe downloading): the job gets more time
        if (/unavailable|using OPUS/i.test(line)) { this.note = line; this.log(line); this.warn(line); } // the better translator isn't working
      }
    });
    p.stdin.on('error', () => {}); // the worker died mid-write: 'exit' reports it
    const gone = (why) => {
      if (this.proc !== p) return;
      this.proc = null;
      this.state = 'off';
      this.finishWarm();
      if (this.job) { const j = this.job; this.job = null; clearTimeout(j.timer); j.resolve({ id: j.id, ok: false, error: 'failed', detail: `${why}: ${this.stderr.slice(-3).join(' | ')}` }); }
    };
    p.on('exit', (code) => gone(`generator exited (${code})`));
    p.on('error', (err) => gone(err.message));
  }

  /** → { ok, lang, cues, win?, … } or { ok: false, error, detail }. onStep('listen' | 'translate'). */
  async run(job, onStep = () => {}, timeoutMs = 20 * 60e3) {
    for (let tries = 0; tries < 2 && !this.closed; tries++) { // twice: the worker may die while loading its models
      this.start();
      await this.warming; // the time limit below only starts once the models are loaded
      if (this.proc) break;
    }
    if (this.closed) return { id: job.id, ok: false, error: 'failed', detail: 'stopped' };
    if (!this.proc) return { id: job.id, ok: false, error: 'failed', detail: `generator would not start: ${this.stderr.slice(-3).join(' | ')}` };
    return new Promise((resolve) => {
      const j = { id: job.id, resolve, onStep, timer: null, arm: null };
      j.arm = () => {
        clearTimeout(j.timer);
        j.timer = setTimeout(() => { if (this.job !== j) return; this.job = null; this.stop(); resolve({ id: job.id, ok: false, error: 'failed', detail: 'timed out' }); }, timeoutMs);
      };
      j.arm();
      this.job = j;
      this.state = 'busy';
      this.note = '';
      this.proc.stdin.write(`${JSON.stringify(job)}\n`);
    });
  }

  stop() {
    const p = this.proc;
    this.proc = null;
    this.state = 'off';
    this.finishWarm();
    if (this.job) { // a job still running is over: whoever waits for it is told, and its time limit is dropped
      const j = this.job;
      this.job = null;
      clearTimeout(j.timer);
      j.resolve({ id: j.id, ok: false, error: 'failed', detail: 'stopped' });
    }
    try { p?.stdin.end(); p?.kill(); } catch { /* gone */ }
  }

  /** Stop for good (shutting down): unlike stop(), a job that is still being prepared can't start the worker again. */
  close() {
    this.closed = true;
    this.stop();
  }
}

// ── small file locks, so two ShuaShua processes never trample each other ──
const alive = (pid) => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run fn while holding a lock file (made with 'wx', so only one process can). Stale locks (owner gone) are cleared. */
export async function withFileLock(file, fn, { staleMs = 30000, waitMs = 20000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    try { await fs.writeFile(file, String(process.pid), { flag: 'wx' }); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const owner = parseInt(await fs.readFile(file, 'utf8').catch(() => ''), 10);
      const age = Date.now() - ((await fs.stat(file).catch(() => null))?.mtimeMs ?? 0);
      if (age > staleMs || (Number.isFinite(owner) && !alive(owner))) { await fs.rm(file, { force: true }); continue; }
      if (Date.now() - t0 > waitMs) throw new Error('data/subs/index.json is locked by another ShuaShua process');
      await nap(40);
    }
  }
  try { return await fn(); } finally { await fs.rm(file, { force: true }); }
}

/** What's in two copies of index.json, combined: nothing either process knows about is lost. */
export function mergeIndex(disk, mine, removed = {}) {
  const d = disk && typeof disk === 'object' ? disk : {};
  const videos = { ...(d.videos || {}) };
  const none = { ...(d.none || {}) };
  const nwhy = { ...(d.nwhy || {}) };
  for (const id of removed.videos || []) delete videos[id];
  for (const id of removed.none || []) { delete none[id]; delete nwhy[id]; }
  Object.assign(videos, mine.videos || {}); // this process's entries are the newest it knows
  for (const [id, t] of Object.entries(mine.none || {})) if (!(none[id] > t)) { none[id] = t; if (mine.nwhy?.[id]) nwhy[id] = mine.nwhy[id]; }
  for (const id of Object.keys(videos)) { delete none[id]; delete nwhy[id]; } // having subtitles beats "no speech"
  for (const id of Object.keys(nwhy)) if (!none[id]) delete nwhy[id];
  let day = mine.day || null;
  const dd = d.day;
  if (dd && (!day || dd.date > day.date || (dd.date === day.date && dd.n > day.n))) day = dd; // the busier count wins
  return { v: 3, videos, none, nwhy, day };
}

const ID_FILE = /^[\w-]{11}\.json$/;
const TEMP_FILE = /\.(\d+)\.\d+\.tmp$/; // what writeAtomic leaves while writing: <name>.<pid>.<n>.tmp
/** An index entry for a stored record; records not made by us (YouTube-caption era) are flagged `old` = redo. */
const entryFor = (rec) => {
  const e = indexEntry(rec.stats ? rec : { ...rec, stats: statsFor(rec.cues) });
  return rec.src === 'gen' ? e : { ...e, old: 1 };
};

/** data/subs: one JSON file per video plus index.json (what exists, and what has no speech). */
export class SubsStore {
  /**
   * lockDir: where lock files and temp files go (git-ignored .cache for the real folder, so they're never published).
   * readOnly: save() does nothing. For a process that only looks (a dry run, or a ShuaShua that isn't the one
   * making subtitles): its picture of the folder may be stale and must never be written back.
   */
  constructor(dir, { lockDir = null, readOnly = false } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'index.json');
    this.readOnly = readOnly;
    this.lockDir = lockDir || (path.resolve(dir) === REAL_SUBS_DIR ? CACHE_DIR : path.resolve(dir));
    this.index = { v: 3, videos: {}, none: {}, nwhy: {}, day: null };
    this.removed = { videos: new Set(), none: new Set() }; // things deleted here, so a merge doesn't bring them back
    this.chain = Promise.resolve();
    this.seq = 0;
    this.workerLock = null;
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.mkdir(this.lockDir, { recursive: true });
    if (!this.readOnly) await this.sweepTemp();
    let d = null;
    try { d = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch { /* first run */ }
    this.index = { v: 3, videos: d?.videos || {}, none: d?.none || {}, nwhy: d?.nwhy || {}, day: d?.day || null };
    let changed = !d;
    if (d && (d.v || 1) < 3) { await this.migrate(); changed = true; }
    if (await this.reconcile()) changed = true;
    if (changed) await this.save(); // an empty index at least, so the app doesn't see a 404
    return this;
  }

  /**
   * Version 3. Records made before ShuaShua had its own generator (from YouTube captions: no
   * src 'gen') are flagged `old` so they get redone with Whisper + Qwen, and "no speech" verdicts that
   * have no recorded reason (older, less careful checks and rate-limit mix-ups) are forgotten.
   */
  async migrate() {
    for (const [id, e] of Object.entries(this.index.videos)) {
      const rec = await this.read(id);
      if (!rec?.cues?.length) { delete this.index.videos[id]; this.removed.videos.add(id); continue; }
      this.index.videos[id] = typeof e === 'string' || !e?.n ? entryFor(rec) : (rec.src === 'gen' ? e : { ...e, old: 1 });
    }
    for (const id of Object.keys(this.index.none)) this.removed.none.add(id);
    this.index.none = {};
    this.index.nwhy = {};
  }

  /** Make the index match the folder: files it doesn't list are added back, entries without a file go. */
  async reconcile() {
    const ids = (await this.idsOnDisk()) || new Set();
    let changed = false;
    for (const id of Object.keys(this.index.videos)) if (!ids.has(id)) { delete this.index.videos[id]; this.removed.videos.add(id); changed = true; }
    for (const id of ids) {
      if (this.index.videos[id]) continue;
      const rec = await this.read(id);
      if (!rec?.cues?.length) continue; // half-written or not ours: leave it alone
      this.index.videos[id] = entryFor(rec);
      delete this.index.none[id];
      changed = true;
    }
    return changed;
  }

  /** Delete temp files a crashed run left behind (…<pid>.<n>.tmp, owner no longer running). They'd be junk, never data. */
  async sweepTemp() {
    for (const d of new Set([this.dir, this.lockDir])) {
      for (const f of await fs.readdir(d).catch(() => [])) {
        const m = TEMP_FILE.exec(f);
        if (m && !alive(Number(m[1]))) await fs.rm(path.join(d, f), { force: true });
      }
    }
  }

  /**
   * Write a file whole-or-nothing: into a temp file, then rename over the real one (git and the app never see a
   * half-written file). The temp file goes in lockDir (git-ignored .cache for the real data/subs): `git add data/subs`
   * must never pick up a stray *.tmp, even if a crash leaves one behind. If .cache is on another disk, where rename
   * can't work, the copy is renamed from a temp file next to the target instead (load() sweeps leftovers).
   */
  async writeAtomic(file, text) {
    await fs.mkdir(this.lockDir, { recursive: true });
    const name = `${path.basename(file)}.${process.pid}.${++this.seq}.tmp`;
    const tmp = path.join(this.lockDir, name);
    const near = path.join(path.dirname(file), name);
    try {
      await fs.writeFile(tmp, text);
      try { await fs.rename(tmp, file); } catch (err) {
        if (err.code !== 'EXDEV') throw err;
        await fs.copyFile(tmp, near);
        await fs.rename(near, file);
      }
    } finally {
      await fs.rm(tmp, { force: true });
      await fs.rm(near, { force: true });
    }
  }

  /** The ids that have a subtitle file in the folder (null when it can't be listed: then don't judge). */
  async idsOnDisk() {
    try { return new Set((await fs.readdir(this.dir)).filter((f) => ID_FILE.test(f)).map((f) => f.slice(0, -5))); } catch { return null; }
  }

  has(id) { return Boolean(this.index.videos[id]); }
  /** Subtitles exist but should be made again: from YouTube captions (old), or by the rougher OPUS-MT (only once the better translator works: opus). */
  needsRedo(id, { opus = false } = {}) { const e = this.index.videos[id]; return Boolean(e && (e.old || (opus && e.opus))); }
  clearRedo(id) { const e = this.index.videos[id]; if (e) { delete e.old; delete e.opus; } }
  isNone(id) { const t = this.index.none[id]; return Boolean(t && Date.now() - t < RETRY_NONE_DAYS * 864e5); }
  count() { return Object.keys(this.index.videos).length; }
  markNone(id, why = 'no-speech') { this.index.none[id] = Date.now(); this.index.nwhy[id] = why; this.removed.none.delete(id); }

  async read(id) {
    try { return JSON.parse(await fs.readFile(path.join(this.dir, `${id}.json`), 'utf8')); } catch { return null; }
  }

  async put(rec) {
    await this.writeAtomic(path.join(this.dir, `${rec.vid}.json`), JSON.stringify(rec));
    this.index.videos[rec.vid] = indexEntry(rec);
    delete this.index.none[rec.vid];
    delete this.index.nwhy[rec.vid];
  }

  /**
   * Join names the word splitter cut into single characters (沃 尔 玛 → 沃尔玛) in every stored record, now that the
   * full dictionary is here (see joinSplitWords). Only files that change are written. skip = a video being made right now.
   * → how many records changed (the caller saves the index).
   */
  async rejoin(lookup, { skip = () => false } = {}) {
    if (this.readOnly || typeof lookup !== 'function') return 0;
    let n = 0;
    for (const id of Object.keys(this.index.videos)) {
      if (skip(id)) continue;
      const next = rejoinRecord(await this.read(id), lookup);
      if (!next || skip(id)) continue;
      await this.put(next);
      n++;
    }
    return n;
  }

  /**
   * The list of useful words per video (statsFor in tools/subs-lib.mjs) was worked out when its subtitles were made. When
   * the rules for it have changed since, work it out again from the stored lines: no models, no network. The record and
   * its index entry are written together (validate-content checks that they agree), and only where something changed.
   * → how many videos changed (the caller saves the index).
   */
  async restat({ skip = () => false } = {}) {
    if (this.readOnly) return 0;
    let n = 0;
    for (const id of Object.keys(this.index.videos)) {
      const rec = skip(id) ? null : await this.read(id);
      const e = this.index.videos[id];
      if (!rec?.cues?.length || !e || typeof e !== 'object' || skip(id)) continue;
      const stats = statsFor(rec.cues);
      const same = (x) => Boolean(x) && ['n', 'lv', 'w'].every((k) => JSON.stringify(x[k]) === JSON.stringify(stats[k]));
      if (same(rec.stats) && same(e)) continue;
      Object.assign(e, stats);
      if (!same(rec.stats)) await this.writeAtomic(path.join(this.dir, `${id}.json`), JSON.stringify({ ...rec, stats }));
      n++;
    }
    return n;
  }

  /** Delete one video's subtitles (only for a video that proved unusable: never because it left the library). */
  async remove(id) {
    delete this.index.videos[id];
    this.removed.videos.add(id);
    await fs.rm(path.join(this.dir, `${id}.json`), { force: true });
  }

  /** Daily budget so a long session can't hammer YouTube. */
  spendToday(n = 1) {
    const today = new Date().toISOString().slice(0, 10);
    if (this.index.day?.date !== today) this.index.day = { date: today, n: 0 };
    this.index.day.n += n;
    return this.index.day.n;
  }
  spentToday() { return this.index.day?.date === new Date().toISOString().slice(0, 10) ? this.index.day.n : 0; }

  /**
   * Write index.json: merged with what's on disk (another ShuaShua process may have added to it) while
   * holding a lock. One save at a time here too. Nothing is ever deleted because a video left the
   * library (the daily refresh trims it): its subtitles took minutes to make.
   */
  save() {
    if (this.readOnly) return Promise.resolve();
    const job = this.chain.then(() => this.saveNow());
    this.chain = job.catch(() => {});
    return job;
  }

  async saveNow() {
    await withFileLock(path.join(this.lockDir, '.subs-index.lock'), async () => {
      let disk = null;
      try { disk = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch { /* none yet, or unreadable: ours is the truth */ }
      const merged = mergeIndex(disk, this.index, this.removed);
      // The merge keeps this process's entries "as the newest it knows", but another process may have deleted a
      // record since (an unusable old one): never bring back an entry whose file is gone (the app would get a 404).
      const files = await this.idsOnDisk();
      if (files) for (const id of Object.keys(merged.videos)) if (!files.has(id)) delete merged.videos[id];
      this.index = { ...merged, updated: new Date().toISOString() };
      this.removed = { videos: new Set(), none: new Set() };
      await this.writeAtomic(this.file, JSON.stringify(this.index));
    });
  }

  /**
   * Only one process at a time may make subtitles (two would load the models twice and download twice).
   * → { ok: true } or { ok: false, pid } when another running ShuaShua already does.
   */
  async claimWorker() {
    await fs.mkdir(this.lockDir, { recursive: true });
    const file = path.join(this.lockDir, '.subs-worker.lock');
    const token = `${process.pid}:${Math.random().toString(36).slice(2)}`;
    for (let i = 0; i < 3; i++) {
      try {
        await fs.writeFile(file, token, { flag: 'wx' });
        const onExit = () => this.releaseWorker();
        this.workerLock = { file, token, onExit };
        process.on('exit', onExit);
        return { ok: true };
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        const pid = parseInt(await fs.readFile(file, 'utf8').catch(() => ''), 10);
        if (alive(pid)) return { ok: false, pid };
        await fs.rm(file, { force: true }); // left behind by a run that crashed
      }
    }
    return { ok: false, pid: null };
  }

  releaseWorker() {
    const l = this.workerLock;
    if (!l) return;
    this.workerLock = null;
    process.removeListener('exit', l.onExit);
    try { if (readFileSync(l.file, 'utf8') === l.token) rmSync(l.file, { force: true }); } catch { /* already gone */ }
  }
}

export async function loadLibrary() {
  const lib = JSON.parse(await fs.readFile(LIBRARY, 'utf8'));
  lib.byId = new Map(lib.videos.map((v) => [v.id, v]));
  lib.kindOf = (v) => lib.channels[v.ch]?.kind || 'learner';
  return lib;
}

/** A video the user added themselves (＋ Add): not in youtube.json, so build the little record we need. */
export const customVideo = ({ id, title, short }) => ({ id, t: String(title || id).slice(0, 160), ch: 'custom', short: Boolean(short), dur: null, custom: true });

// Channels give out turns in proportion to these (Mandarin and English channels get the most).
const WEIGHT = { native: 1, english: 1, edutainment: 0.6, learner: 0.3 };

/** How many videos of each channel are already settled in the store ({ subtitled, none }). */
function settledByChannel(lib, store) {
  const out = new Map();
  const bump = (id, k) => { const ch = lib.byId.get(id)?.ch; if (ch) { const o = out.get(ch) || { ok: 0, none: 0 }; o[k]++; out.set(ch, o); } };
  for (const id of Object.keys(store.index.videos)) bump(id, 'ok');
  for (const id of Object.keys(store.index.none)) bump(id, 'none');
  return out;
}

/**
 * Which videos to subtitle next, best first: the ones you asked for (ids: the app sends the videos
 * it would most like to show you), else a spread of everything. Old subtitles to redo come first,
 * then each channel gets turns in proportion to its kind (Mandarin and English channels most), fewest
 * finished first, and channels where most tries came back empty (music, no speech) go to the back.
 * Shorts and newest first within a channel. Skips what can't be subtitled: longer than
 * MAX_LIBRARY_SECONDS, live streams and premieres (no length yet), channels marked speech: false or lang: 'yue'.
 * opus: also redo records made with the rougher fallback translator (once the better one works).
 */
export function candidates(lib, store, { limit = 60, skip = new Set(), ids = null, custom = null, opus = false } = {}) {
  const redoable = (id) => !store.has(id) || store.needsRedo(id, { opus });
  const fits = (v) => !(v.dur > MAX_LIBRARY_SECONDS) && (v.short || v.custom || v.dur > 0);
  const ok = (v) => v && !skip.has(v.id) && redoable(v.id) && !store.isNone(v.id) && fits(v);
  // channels marked as mostly music / not speech, or in Cantonese (which isn't supported), are never worth a try
  const talking = (ch) => { const c = lib.channels[ch]; return !c || (c.speech !== false && c.lang !== 'yue'); };
  if (ids?.length) return ids.map((id) => lib.byId.get(id) || custom?.get(id)).filter((v) => ok(v) && talking(v.ch)).slice(0, limit);
  const redo = [];
  const groups = new Map();
  for (const v of lib.videos) {
    if (!ok(v) || !talking(v.ch)) continue;
    if (store.has(v.id)) { redo.push(v); continue; }
    if (!groups.has(v.ch)) groups.set(v.ch, []);
    groups.get(v.ch).push(v);
  }
  // Newest first, like refresh-youtube's newestFirst: dated (exact or guessed) before undated; the day a
  // video was first seen only breaks ties among undated ones.
  const dated = (v) => v.pub || v.pubApprox || '';
  const newest = (a, b) => (b.short - a.short) || (Boolean(dated(b)) - Boolean(dated(a)))
    || String(dated(b)).localeCompare(String(dated(a))) || String(b.added || '').localeCompare(String(a.added || ''));
  for (const g of groups.values()) g.sort(newest);
  const settled = settledByChannel(lib, store);
  const turns = new Map([...groups.keys()].map((ch) => {
    const s = settled.get(ch) || { ok: 0, none: 0 };
    const junky = s.ok + s.none >= 3 && s.none / (s.ok + s.none) >= 0.6;
    return [ch, { used: s.ok + s.none, weight: (WEIGHT[lib.kindOf({ ch })] ?? 0.3) * (junky ? 0.15 : 1) }];
  }));
  const out = redo.sort(newest).slice(0, limit);
  while (out.length < limit && groups.size) {
    let best = null;
    for (const [ch, t] of turns) if (groups.has(ch) && (!best || t.used / t.weight < turns.get(best).used / turns.get(best).weight)) best = ch;
    const g = groups.get(best);
    out.push(g.shift());
    turns.get(best).used++;
    if (!g.length) groups.delete(best);
  }
  return out;
}

/**
 * Make subtitles for one video: download its audio, transcribe + translate, store the result.
 * → { status: 'ok', rec } | { status: 'none' (no speech, wrong language, junk: why says which) | 'gone' | 'limited' | 'bot' | 'offline' | 'failed', detail }
 * A download that stopped early (timeout, connection reset, 429 half-way) is a failure even if a file is there.
 */
export async function makeSubtitles(v, { bin, gen, store, pinyinLib, lib, level = 3, onStep = () => {}, lookup = wordLookup() }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shuashua-audio-'));
  try {
    onStep('download');
    const dl = await downloadAudio(v.id, { bin, dir, timeoutMs: v.dur > 600 ? 420000 : 180000 });
    if (!dl.file || dl.code !== 0) {
      const said = dl.log.split('\n').filter((l) => /ERROR|HTTP Error|Sign in/i.test(l)).slice(-1)[0] || (dl.file ? `download stopped early (exit ${dl.code})` : 'no audio downloaded');
      return { status: dl.limited ? 'limited' : dl.botCheck ? 'bot' : dl.offline ? 'offline' : dl.gone || (dl.skipped && !dl.file) ? 'gone' : 'failed', detail: said, log: dl.log };
    }
    // The channel's kind is only a hint (English / Mandarin channels): the generator checks what is really spoken.
    const kind = v.custom ? null : lib.kindOf(v);
    const hint = kind === 'english' ? 'en' : kind === 'native' ? 'zh' : null;
    const r = await gen.run({ id: v.id, audio: dl.file, lang: null, hint, level, title: v.t, dur: v.dur || null, whole: MAX_WHOLE_SECONDS }, onStep);
    if (!r.ok) return ['no-speech', 'language', 'quality'].includes(r.error) ? { status: 'none', why: r.error, detail: r.detail || r.error } : { status: 'failed', detail: r.detail || r.error };
    const rec = recordFromCues(v.id, r.lang, r.cues, pinyinLib, { asr: r.asr, mt: r.mt, on: new Date().toISOString().slice(0, 10) }, r.win, lookup);
    if (!rec) return { status: 'none', why: 'quality', detail: 'too little real Chinese speech came out (music, one word repeated, a few lines)' };
    await store.put(rec);
    return { status: 'ok', rec, secs: r.secs };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** What to remember after a try (the dev server and `npm run subs` both call this). */
export async function recordOutcome(store, v, r) {
  if (r.status !== 'none' && r.status !== 'gone') return;
  const e = store.index.videos[v.id];
  if (e?.old) await store.remove(v.id); //                        old caption-era subtitles for a video that turns out unusable: drop them
  else if (e) { store.clearRedo(v.id); return; } //               one we made ourselves (rougher translator): keep it
  store.markNone(v.id, r.status === 'gone' ? 'gone' : r.why || 'no-speech');
}

export function run(cmd, argv, timeoutMs, extraEnv = {}, { cwd } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let p;
    // yt-dlp looks for its JavaScript runtime (Deno) on PATH: put the folder it lives in (.venv/bin) first.
    const env = { ...process.env, ...extraEnv, ...(path.isAbsolute(cmd) ? { PATH: `${path.dirname(cmd)}${path.delimiter}${process.env.PATH || ''}` } : {}) };
    // Same process group as us on purpose, so the terminal's Ctrl+C still reaches yt-dlp. A grandchild that keeps
    // the pipes open after the command itself exited can't stall the subtitle loop: we finish shortly after 'exit'.
    try { p = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], env, cwd }); } catch (err) { resolve({ out: String(err), code: -1 }); return; }
    let done = false;
    let late = null;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(late); resolve(r); };
    const timer = setTimeout(() => { out += '\nERROR: timed out'; p.kill('SIGKILL'); }, timeoutMs);
    p.stdout.setEncoding('utf8'); // (see Generator.start: a chunk can end in the middle of a hanzi)
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', (err) => finish({ out: `${out}\n${err.message}`, code: -1 }));
    p.on('exit', (code) => { late = setTimeout(() => finish({ out, code }), 1500); });
    p.on('close', (code) => finish({ out, code }));
  });
}
