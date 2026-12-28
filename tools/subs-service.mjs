// Automatic subtitles for `npm run dev`: ShuaShua makes them itself, in the background, while the
// server runs: one video at a time (download the audio → speech recognition → translation →
// tap-able hanzi + pinyin). The feed only shows videos whose subtitles are ready, so:
//  • the app tells the server which videos it would most like to show you next ("wanted"), plus the
//    videos you added yourself; those go first. The latest list is kept in .cache/wishlist.json, so
//    with no browser tab open (overnight, after a restart) it keeps working on what you like;
//  • otherwise it works through the library: a spread of channels, Shorts first, old subtitles redone.
// Videos up to MAX_WHOLE_SECONDS are subtitled whole; longer ones (up to MAX_LIBRARY_SECONDS) get one
// "best bit" window of about 75 s (tools/subgen.py picks it).
// Polite by design: one download at a time with a pause between, a daily budget (queued requests
// included), and a pause that grows (10 → 20 → 40 min, max 2 h) if YouTube rate-limits or several
// videos in a row fail. No internet is not a failure: it waits for the connection and carries on with the same video.
// New subtitles can be sent to your GitHub repo automatically, so the site on your phone gets them too
// (tools/publish.mjs), and it then looks whether the site really has them (tools/live.mjs).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import {
  SubsStore, Generator, loadLibrary, candidates, makeSubtitles, recordOutcome, customVideo, clampLevel, ytdlpVersion, versionDate, appendLog,
  ID_RE, LIBRARY, DEFAULT_YTDLP, LOG_FILE, REAL_SUBS_DIR, CACHE_DIR,
} from './subs-core.mjs';
import { publish, gitInfo, quietGit } from './publish.mjs';
import { confirmLive } from './live.mjs';
import { wordLookup } from './build-dict.mjs';

const PAUSE_MS = 10 * 60e3;
const MAX_WISHES = 120; // ids the app may ask for at once
const MAX_CUSTOM = 40; //  videos the user added themselves
const SLEPT_MS = 60e3; //   a timer this late means the PC was asleep
const SITE_HOLD_MS = 3 * 3600e3; // after a build that failed: no automatic sends for this long (unless something was deployed)
const SAME_AGAIN_MS = 10 * 60e3; // a failed build of the same commit: how often to ask whether it was run again (GitHub's "Re-run")
const STEP = { download: 'downloading the audio', listen: 'listening (speech → text)', translate: 'translating' };

// Wish-list input comes from the browser: keep only what looks right.
const cleanIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && ID_RE.test(id)))].slice(0, MAX_WISHES);
const cleanCustom = (list) => {
  const seen = new Set();
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c.id !== 'string' || !ID_RE.test(c.id) || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push({ id: c.id, title: String(c.title || '').slice(0, 160), short: Boolean(c.short) });
  }
  return out.slice(0, MAX_CUSTOM);
};
/** A git remote without a login in it (https://user:token@github.com/… → https://github.com/…). */
const stripLogin = (url) => (url ? String(url).replace(/\/\/[^@/]+@/, '//') : url);
/** Next to yt-dlp in the venv: pip, deno (.exe on Windows). */
const sibling = (bin, name) => path.join(path.dirname(bin), process.platform === 'win32' ? `${name}.exe` : name);

export async function createSubsService({
  dir, bin = DEFAULT_YTDLP, genCmd = null, log = (m) => console.log(`  [subtitles] ${m}`),
  background = true, idleMs = 30000, gapMs = 2500, perDay = 400, autoUpdate = false, publishing = true, warmUp = true, offlineMs = 30000, tickMs = 60000,
  recheckMs = 60000, // while the site's build stands as failed: how often to see whether GitHub's branch has moved on
  site = {}, // tests: { publish, gitInfo, confirmLive, git } instead of the real ones (and `publishing` then works in a test folder)
} = {}) {
  let version = await ytdlpVersion(bin);
  let pinyinLib = null;
  try { pinyinLib = await import('pinyin-pro'); } catch { /* reported below */ }
  const store = new SubsStore(dir); // loaded below, once we know whether we are the one making subtitles
  // The real project folder keeps its log and settings in the git-ignored .cache; a test folder keeps them beside itself.
  const realDir = path.resolve(dir) === REAL_SUBS_DIR;
  const logFile = realDir ? LOG_FILE : path.join(dir, 'subs.log');
  const stateDir = realDir ? CACHE_DIR : path.join(dir, '.state');
  publishing = publishing && (realDir || Boolean(site.publish)); // only the real data/subs is ever sent to GitHub
  const net = { publish, gitInfo, confirmLive, git: quietGit(), ...site };
  const gen = new Generator({ cmd: genCmd, log, warmUp, warn: (line) => appendLog([`generator: ${line}`], logFile) });
  const genOk = await gen.available();
  let off = !version ? 'yt-dlp not found; run: npm run setup'
    : !pinyinLib ? 'pinyin library missing; run: npm install'
      : !genOk ? 'speech recognition isn\'t installed yet; run: npm run setup' : null;
  if (!off) { // one subtitle maker at a time: a second one would load the models and download everything twice
    const claim = await store.claimWorker();
    if (!claim.ok) {
      off = `another ShuaShua is already making subtitles${claim.pid ? ` (process ${claim.pid})` : ''}; use that one, or stop it first`;
      store.readOnly = true; // only the maker writes the index: our picture of the folder may be stale, and saving it could undo the maker's work
    }
  }
  await store.load();

  /**
   * Names the word splitter cut into single characters (沃 尔 玛) are joined in the subtitles already made, once the
   * full dictionary is here: at start-up, and again when `npm run dev` has just built it. Cheap (no models).
   */
  async function rejoinNames() {
    const lookup = wordLookup();
    if (!lookup || store.readOnly) return 0;
    const n = await store.rejoin(lookup, { skip: (id) => current?.id === id });
    if (n) {
      await store.save();
      sinceAutoPublish++;
      log(`joined split-up names (沃 尔 玛 → 沃尔玛) in ${n} subtitle file${n === 1 ? '' : 's'}`);
    }
    return n;
  }

  /** Word lists worked out by an older version (which words of a video the app looks for) are brought up to date at start-up. */
  async function refreshWordLists() {
    const n = await store.restat({ skip: (id) => current?.id === id });
    if (!n) return;
    await store.save();
    sinceAutoPublish++;
    log(`updated the word list of ${n} video${n === 1 ? '' : 's'}`);
  }

  let lib = null;
  let libMtime = 0;
  const library = async () => {
    const m = (await fs.stat(LIBRARY)).mtimeMs;
    if (!lib || m !== libMtime) { lib = await loadLibrary(); libMtime = m; }
    return lib;
  };

  // ── settings that persist between runs (.cache/server.json) and the wish list (.cache/wishlist.json) ──
  const CONFIG = path.join(stateDir, 'server.json');
  const WISHES = path.join(stateDir, 'wishlist.json');
  let config = { autoPublish: true };
  try { config = { ...config, ...JSON.parse(await fs.readFile(CONFIG, 'utf8')) }; } catch { /* defaults */ }
  const writeJson = async (file, data) => { await fs.mkdir(stateDir, { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; await fs.writeFile(tmp, JSON.stringify(data, null, 1)); await fs.rename(tmp, file); };
  const saveConfig = () => writeJson(CONFIG, config);
  let wishes = { ids: [], custom: [], level: 3, at: 0 }; // the app's latest list: best first, plus the videos you added
  try { const w = JSON.parse(await fs.readFile(WISHES, 'utf8')); wishes = { ids: cleanIds(w.ids), custom: cleanCustom(w.custom), level: clampLevel(w.level), at: Number(w.at) || 0 }; } catch { /* none yet */ }
  let writing = Promise.resolve();
  const saveWishes = () => { writing = writing.then(() => writeJson(WISHES, wishes)).catch(() => {}); return writing; };

  // ── queue ──
  const queue = []; // { id, prio, waiters: [resolve] }, higher prio first (1.5 = videos you added, 1 = wishes, 2 = asked for now), then first come
  const failed = new Map(); // id → time it failed (not retried for 6 h)
  let wake = null;
  let poked = false; // new work arrived while the worker wasn't waiting yet: don't nap
  const poke = () => { poked = true; const w = wake; wake = null; w?.(); };
  const waits = new Set(); // sleeps, so stop() can end them at once
  const sleep = (ms) => (stopped ? Promise.resolve() : new Promise((resolve) => {
    const due = Date.now() + ms;
    const w = { resolve, timer: setTimeout(() => { waits.delete(w); if (Date.now() - due > SLEPT_MS) wokeUp(); resolve(); }, ms) };
    waits.add(w);
  }));
  const napUntilWork = (ms) => Promise.race([sleep(ms), new Promise((r) => { wake = r; })]);
  let level = wishes.level;
  let current = null;
  let pausedUntil = 0;
  let pausedBy = null; // 'youtube' (rate limit, bot check: the pause is for them) or 'failures' (something here went wrong)
  let offline = 0; //      tries in a row without internet
  let strikes = 0; //  pauses in a row (each longer)
  let streak = 0; //   videos in a row that failed
  let lastError = null;
  let budgetNoted = false;
  const totals = { made: 0, none: 0, failed: 0 };
  const times = [];
  let saveTimer = null;
  let stopped = false;
  // Save the index half a second after the first change (not "after the last": a busy run would never save).
  const saveSoon = () => { if (stopped || saveTimer) return; saveTimer = setTimeout(() => { saveTimer = null; store.save().catch((err) => log(`couldn't save index: ${err.message}`)); }, 500); };
  const paused = () => Date.now() < pausedUntil;
  const overBudget = () => store.spentToday() >= perDay;
  // Redo subtitles made by the rougher fallback translator only while the better one is known to work.
  const llmWorks = () => Boolean(gen.mt && gen.mt !== 'opus-mt');
  const wanted = (id) => (!store.has(id) || store.needsRedo(id, { opus: llmWorks() })) && !store.isNone(id);

  function enqueue(id, prio) {
    if (!wanted(id) || current?.id === id) return null;
    let q = queue.find((x) => x.id === id);
    if (q) q.prio = Math.max(q.prio, prio);
    else { q = { id, prio, waiters: [] }; queue.push(q); }
    queue.sort((a, b) => b.prio - a.prio);
    poke();
    return q;
  }

  /**
   * The app's wish list: these videos next (a fresh list replaces the old wishes). opts: { level,
   * custom: [{ id, title, short }], videos you added in ＋ Add, which may not be in the library }.
   * The list is kept on disk so it still guides the work with no browser open.
   */
  function want(ids = [], opts = {}) {
    if (Number(opts.level) > 0) level = clampLevel(opts.level, level); // HSK 1–6 (a stray 100 must not reach the translator's prompt)
    wishes = { ids: cleanIds(ids), custom: opts.custom === undefined ? wishes.custom : cleanCustom(opts.custom), level, at: Date.now() };
    saveWishes();
    for (let i = queue.length - 1; i >= 0; i--) if ((queue[i].prio === 1 || queue[i].prio === 1.5) && !queue[i].waiters.length) queue.splice(i, 1);
    // Once the library is known, only count videos the maker would really take (not channels marked as music,
    // Cantonese, too long, or still without a length): `added` is work that was queued.
    const mine = new Map(wishes.custom.map((c) => [c.id, customVideo(c)]));
    const usable = (id) => !lib || candidates(lib, store, { ids: [id], custom: mine, opus: llmWorks() }).length > 0;
    const added = new Set();
    for (const c of wishes.custom) if (!failed.has(c.id) && usable(c.id) && enqueue(c.id, 1.5)) added.add(c.id);
    for (const id of wishes.ids) if (!failed.has(id) && usable(id) && enqueue(id, 1)) added.add(id);
    return { queued: queue.length, added: added.size, budget: overBudget() };
  }

  /** One video, now (→ { status, rec? }). Not an HTTP route any more: for code in this process. */
  function request(id) {
    if (store.has(id)) return store.read(id).then((rec) => (rec ? { status: 'ok', rec } : { status: 'error' }));
    if (off) return Promise.resolve({ status: 'off' });
    if (store.isNone(id)) return Promise.resolve({ status: 'none' });
    if (overBudget()) return Promise.resolve({ status: 'budget' });
    return new Promise((resolve) => { const q = enqueue(id, 2); if (q) q.waiters.push(resolve); else resolve({ status: 'busy' }); });
  }

  async function nextJob() {
    poked = false;
    const L = await library();
    // The daily budget covers everything, queued requests included. What's waiting stays for tomorrow.
    if (overBudget()) {
      for (const q of queue) for (const w of q.waiters.splice(0)) w({ status: 'budget' });
      if (!budgetNoted) { budgetNoted = true; log(`today's limit of ${perDay} videos is reached; waiting for tomorrow.`); }
      return null;
    }
    budgetNoted = false;
    const mine = new Map(wishes.custom.map((c) => [c.id, customVideo(c)]));
    const opus = llmWorks();
    while (queue.length) {
      const q = queue.shift();
      const [v] = candidates(L, store, { ids: [q.id], custom: mine, opus });
      if (v) return { v, waiters: q.waiters, prio: q.prio };
      for (const w of q.waiters) w(store.has(q.id) ? { status: 'ok', rec: await store.read(q.id) } : { status: L.byId.get(q.id) || mine.has(q.id) ? 'none' : 'unknown' });
    }
    for (const [id, t] of failed) if (Date.now() - t > 6 * 3600e3) failed.delete(id);
    const skip = new Set(failed.keys());
    // Night shift: the saved wish list (videos you added first, then the app's list, best first) before the general spread.
    const addedIds = wishes.custom.map((c) => c.id).filter((id) => !skip.has(id));
    let [v] = addedIds.length ? candidates(L, store, { ids: addedIds, custom: mine, skip, limit: 1, opus }) : [];
    if (!v && wishes.ids.length) [v] = candidates(L, store, { ids: wishes.ids, skip, limit: 1, opus });
    if (!v && background) [v] = candidates(L, store, { limit: 1, skip, opus });
    return v ? { v, waiters: [] } : null;
  }

  let sinceAutoPublish = 0;
  // The last send: { at, result }, and what became of it on the site: live = 'building' | 'live' | 'failed' | 'unknown'.
  let lastPublish = { at: 0, result: null, live: null, why: '', url: '' };
  // A send GitHub refused for a reason only the person can fix (no saved sign-in, no workflow permission,
  // repo gone) isn't retried every 20 minutes: it waits for the Send button (force) or a restart.
  let publishBlocked = null;
  let heldAt = null; // the site's build failed for this commit: more of the same won't help until something is deployed
  async function maybePublish(force = false) {
    if (!publishing || (!config.autoPublish && !force)) return null;
    if (!force && ['auth', 'workflow', 'notfound'].includes(publishBlocked)) return null;
    if (!force && (sinceAutoPublish === 0 || (sinceAutoPublish < 8 && Date.now() - lastPublish.at < 20 * 60e3))) return null;
    const info = await net.gitInfo();
    if (!info.remote) return null;
    if (!force && heldAt && Date.now() - lastPublish.at < SITE_HOLD_MS && (await head()) === heldAt) return null;
    // Only write index.json if a save is still pending: an unconditional save bumps `updated` and every
    // retry would then commit a timestamp-only change.
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; await store.save(); } else await store.chain;
    const r = await net.publish();
    if (r.kind === 'locked') return r; // not a try (deploy is at work): nothing known changes, and it goes out later
    const before = lastPublish.result?.detail;
    publishBlocked = r.ok ? null : (r.kind || null);
    // "Nothing new to send" says nothing about the site: what was known about the last real send stays.
    lastPublish = r.ok && r.nothing ? { ...lastPublish, at: Date.now(), result: r } : { at: Date.now(), result: r, live: r.ok ? 'building' : null, why: '', url: '' };
    if (r.ok && !r.nothing) { sinceAutoPublish = 0; log(r.detail); watchSite(r.sha, info); } else if (!r.ok && r.detail !== before) log(`couldn't send subtitles to GitHub: ${r.detail}`);
    return r;
  }
  const head = async () => (await net.git(['rev-parse', 'HEAD'])).out.trim();

  // ── did it reach the site? (in the background: subtitles never wait for this) ──
  const LIVE_FILE = path.join(stateDir, 'live.json'); // { sha, at }: the last commit the site was seen to have
  let watching = null;
  let judged = { sha: null, at: 0 }; // the commit the site was last asked about, and when
  /** opts.onlyNews: a look nobody asked for, so "not sure yet" changes nothing that is known. */
  async function watchSite(sha, info, opts = {}) {
    if (!sha || !info.site) return;
    watching?.abort(); // a newer send contains the older one
    const mine = watching = new AbortController();
    const r = await net.confirmLive({ ...info, sha, git: net.git, signal: mine.signal, ...opts }).catch((err) => ({ live: false, why: err.message }));
    if (stopped || watching !== mine) return;
    watching = null;
    const news = sha !== judged.sha;
    judged = { sha, at: Date.now() };
    if (opts.onlyNews && !r.live && !r.failed) return;
    heldAt = r.failed ? sha : null;
    lastPublish = { ...lastPublish, live: r.live ? 'live' : r.failed ? 'failed' : 'unknown', why: r.why || '', url: r.url || '' };
    if (r.live) await writeJson(LIVE_FILE, { sha, at: Date.now() }).catch(() => {});
    if (!opts.quiet || (r.failed && news)) log(r.live ? 'the site has them now' : r.failed ? `the site did NOT update: ${r.why} (${r.url})` : r.why);
    else if (r.live && opts.onlyNews) log('the site has updated again');
  }
  /** What GitHub's branch is at, as far as this PC knows: a send or `npm run deploy` from here moves it. */
  const onGithub = async (info) => { const r = await net.git(['rev-parse', '--verify', '-q', `refs/remotes/origin/${info.branch}`]); return r.code === 0 ? r.out.trim() : ''; };
  /** At start-up: did the last thing this PC sent (maybe days ago) ever reach the site? */
  async function checkSite() {
    if (!publishing) return;
    const info = await net.gitInfo();
    if (!info.remote || !info.site) return;
    const sha = await onGithub(info);
    let seen = null;
    try { seen = JSON.parse(await fs.readFile(LIVE_FILE, 'utf8')).sha; } catch { /* never confirmed yet */ }
    if (!sha || sha === seen || watching || stopped) return;
    await watchSite(sha, info, { timeoutMs: 60e3, firstWaitMs: 5e3, quiet: true });
  }
  /**
   * A failed build is put right from outside this server (`npm run deploy`, or "Re-run" on GitHub), so while the warning
   * stands, look again: as soon as the branch has moved, else now and then. It goes when the site really has it.
   */
  async function recheckSite() {
    if (stopped || watching || lastPublish.live !== 'failed') return;
    const info = await net.gitInfo();
    if (!info.remote || !info.site) return;
    const sha = await onGithub(info);
    if (!sha || watching || stopped || (sha === judged.sha && Date.now() - judged.at < SAME_AGAIN_MS)) return;
    await watchSite(sha, info, { firstWaitMs: 5e3, quiet: true, onlyNews: true });
  }
  const rechecking = publishing ? setInterval(() => recheckSite().catch(() => {}), recheckMs) : null;
  rechecking?.unref?.();

  const pauseFor = (why, by = 'failures') => {
    const ms = Math.min(PAUSE_MS * 2 ** strikes++, 2 * 3600e3);
    pausedUntil = Date.now() + ms;
    pausedBy = by;
    log(`${why}: pausing ${Math.round(ms / 60e3)} min.`);
  };
  /** The PC slept: whatever went wrong before (usually the connection, on its way out) is old news. A pause YouTube asked for stands. */
  function wokeUp() {
    if (paused() && pausedBy === 'youtube') return;
    pausedUntil = 0;
    strikes = 0;
    streak = 0;
    offline = 0;
  }

  /** One round of the worker: pick a video, make its subtitles, remember what happened. */
  async function step() {
    if (paused()) { await sleep(Math.min(tickMs, pausedUntil - Date.now())); return; }
    let job = null;
    try { job = await nextJob(); } catch (err) { log(`library unreadable: ${err.message}`); }
    if (!job) {
      await maybePublish();
      if (!poked && !stopped) await napUntilWork(idleMs);
      poked = false;
      return;
    }
    const { v, waiters } = job;
    const L = await library();
    current = { id: v.id, title: v.t, channel: v.custom ? 'added by you' : L.channels[v.ch]?.name || v.ch, step: 'download', since: Date.now() };
    const t0 = Date.now();
    let r;
    try {
      r = await makeSubtitles(v, { bin, gen, store, pinyinLib, lib: L, level, onStep: (s) => { if (current) current.step = s; } });
    } catch (err) { r = { status: 'failed', detail: err.message }; }
    if (stopped) { current = null; for (const w of waiters) w({ status: 'off' }); return; }
    if (r.status === 'offline') { // not a try: nothing is counted, and the same video goes first when the connection is back
      current = null;
      if (job.prio) queue.unshift({ id: v.id, prio: job.prio, waiters });
      if (!offline++) { log('no internet: waiting for it to come back.'); lastError = null; }
      poked = false;
      await napUntilWork(offlineMs * Math.min(4, 2 ** (offline - 1))); // 30 s, 1 min, then every 2 min
      return;
    }
    if (offline) { offline = 0; log('the internet is back.'); }
    store.spendToday(1);
    if (r.status === 'ok') {
      totals.made++; strikes = 0; streak = 0; lastError = null; sinceAutoPublish++;
      const secs = (Date.now() - t0) / 1000; if (secs < 1800) { times.push(secs); if (times.length > 20) times.shift(); } // a sleeping laptop would count its nap as work
      log(`✓ ${v.t.slice(0, 60)} (${Math.round((Date.now() - t0) / 1000)} s${store.index.videos[v.id]?.win ? ', best bit' : ''}): ${store.count()} videos ready`);
    } else if (r.status === 'none' || r.status === 'gone') {
      await recordOutcome(store, v, r); // a download that worked, so YouTube isn't the problem
      totals.none++; strikes = 0; streak = 0;
    } else {
      totals.failed++;
      if (r.status === 'failed') failed.set(v.id, Date.now()); // not the video's fault when YouTube said slow down: retried after the pause
      lastError = `${v.id}: ${r.detail || r.status}`;
      appendLog([`${r.status} ${v.id} ${v.t.slice(0, 60)}: ${r.detail || ''}`, ...String(r.log || '').split('\n').filter((l) => /ERROR|WARNING|HTTP Error|Sign in/i.test(l)).slice(-8).map((l) => `  ${l.slice(0, 300)}`)], logFile);
      if (r.status === 'limited') pauseFor('YouTube is rate-limiting downloads', 'youtube');
      else if (r.status === 'bot') pauseFor('YouTube asked for a bot check (if it keeps happening: npm run setup -- --update)', 'youtube');
      else if (++streak >= 3) { streak = 0; pauseFor('3 videos in a row failed (see .cache/subs.log); something is wrong, not just one video'); }
    }
    saveSoon();
    for (const w of waiters) w(r.status === 'ok' ? { status: 'ok', rec: r.rec } : { status: r.status === 'gone' ? 'none' : r.status });
    current = null;
    await maybePublish();
    await sleep(gapMs);
  }

  async function loop() {
    while (!stopped) {
      try { await step(); } catch (err) { // never let one bad moment end the server (a full disk, a file read mid-write, git hiccups)
        current = null;
        log(`something went wrong (${err.message}); carrying on in a few seconds`);
        appendLog([`worker error: ${err.stack || err.message}`], logFile);
        await sleep(5000);
      }
    }
  }

  // yt-dlp needs updating every so often as YouTube changes; do it quietly if it's over a month old.
  async function maybeUpdate() {
    const d = versionDate(version);
    if (!autoUpdate || !d || Date.now() - d.getTime() < 30 * 864e5) return;
    log(`yt-dlp ${version} is over a month old; updating in the background…`);
    await new Promise((resolve) => { const p = spawn(sibling(bin, 'pip'), ['install', '-q', '-U', 'yt-dlp[default,curl-cffi]'], { stdio: 'ignore' }); p.on('close', resolve); p.on('error', resolve); });
    const nv = await ytdlpVersion(bin);
    if (nv && nv !== version) { log(`yt-dlp updated to ${nv}.`); version = nv; }
  }

  if (off) log(`off: ${off}`);
  else {
    log(`on: made on this computer (speech recognition + translation). ${store.count()} videos have subtitles so far.`);
    if (!existsSync(sibling(bin, 'deno')) && autoUpdate) log('note: Deno is missing, so YouTube downloads may fail; run: npm run setup');
    for (const c of wishes.custom) enqueue(c.id, 1.5); // pick up where the last session left off
    for (const id of wishes.ids) enqueue(id, 1);
    maybeUpdate();
    loop().catch((err) => log(`subtitle worker stopped: ${err.message}`));
  }
  rejoinNames().catch((err) => log(`couldn't join split-up names: ${err.message}`))
    .then(refreshWordLists).catch((err) => log(`couldn't update the word lists: ${err.message}`));
  checkSite().catch(() => {}); // (only ever tells: nothing depends on it)

  /** The last send in one small object, for the app's status line (js/health.js) and Settings. ok = null: nothing sent since the start, only looked at the site. */
  const sent = () => {
    const { at, result: r, live, why, url } = lastPublish;
    return r || live ? { at, ok: r ? r.ok : null, nothing: Boolean(r?.nothing), kind: r?.kind || null, detail: r?.what || r?.detail || '', live, why, url } : null;
  };
  const avg = () => (times.length ? times.reduce((a, b) => a + b, 0) / times.length : null);
  return {
    dir,
    request,
    want,
    /** Something else to send to GitHub (a new word recording, the dictionary): goes out with the next send. */
    noteChange() { sinceAutoPublish++; },
    rejoinNames,
    async publishNow() { return (await maybePublish(true)) || { ok: false, detail: (await net.gitInfo()).remote ? 'publishing is switched off' : 'no GitHub repo connected yet; run: npm run deploy' }; },
    async setConfig(patch) { if (typeof patch.autoPublish === 'boolean') config.autoPublish = patch.autoPublish; await saveConfig(); return config; },
    async info() { const g = await net.gitInfo(); return { ...g, ...(g.remote ? { remote: stripLogin(g.remote) } : {}), autoPublish: config.autoPublish, lastPublish: sent() }; },
    status: () => ({
      enabled: !off, reason: off, ytdlp: version, count: store.count(), level,
      generator: off ? 'off' : gen.state, note: gen.note,
      current: current ? { ...current, stepText: STEP[current.step] || current.step, secs: Math.round((Date.now() - current.since) / 1000) } : null,
      queued: queue.length, wishes: wishes.ids.length, custom: wishes.custom.length, avgSecs: avg() ? Math.round(avg()) : null,
      paused: paused(), pausedMins: paused() ? Math.ceil((pausedUntil - Date.now()) / 60e3) : 0, pausedBy: paused() ? pausedBy : null,
      offline: offline > 0, // no internet on this PC: it carries on by itself when it's back
      sent: sent(),
      limitReached: overBudget(), // today's budget is used up: nothing new until tomorrow
      session: { ...totals }, today: store.spentToday(), perDay, lastError, log: path.relative(process.cwd(), logFile),
    }),
    /** Stop working, free the models, and write what's pending. */
    async stop() {
      stopped = true;
      watching?.abort();
      clearInterval(rechecking);
      clearTimeout(saveTimer);
      saveTimer = null;
      for (const w of waits) clearTimeout(w.timer);
      for (const w of waits) w.resolve();
      waits.clear();
      poke();
      gen.close();
      store.releaseWorker();
      await writing;
      try { await store.save(); } catch { /* the folder may be gone already (tests) */ }
    },
  };
}
