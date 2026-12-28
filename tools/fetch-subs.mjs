#!/usr/bin/env node
// Bulk version of what `npm run dev` does in the background: makes ShuaShua's own subtitles for a
// batch of videos (download the audio → speech recognition → translation → tap-able hanzi + pinyin),
// on this computer. Handy to fill the feed up front, e.g. overnight. About a minute per Short.
// Only one subtitle maker runs at a time: if `npm run dev` is already running it does this work
// itself (leave it running), so this command refuses to start a second one.
//
//   npm run subs                    # next 30 videos without subtitles (a spread of channels)
//   npm run subs -- --limit 200     # more
//   npm run subs -- --ids ID1,ID2   # specific videos (any YouTube id, not just library ones)
//   npm run subs -- --level 2.5     # translations pitched at this HSK level (default 3)
//   npm run subs -- --publish       # send them to your GitHub repo afterwards (the phone site gets them)
//   npm run subs -- --dry-run       # just list what it would do
import path from 'node:path';
import {
  SubsStore, Generator, loadLibrary, candidates, makeSubtitles, recordOutcome, customVideo, clampLevel, ytdlpVersion, appendLog,
  ID_RE, ROOT, DEFAULT_YTDLP, LOG_FILE,
} from './subs-core.mjs';
import { publish } from './publish.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const LIMIT = Number(opt('limit', 30));
const IDS = (opt('ids', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const LEVEL = clampLevel(opt('level', 3)); // HSK 1–6
const BIN = process.env.YTDLP || DEFAULT_YTDLP;
const LOG = process.env.SUBS_DIR ? path.join(process.env.SUBS_DIR, 'subs.log') : LOG_FILE; // complaints: .cache/subs.log
const MAX_IN_A_ROW = 3; // this many videos in a row that fail: something is wrong, stop instead of hammering YouTube

const lib = await loadLibrary();
// A dry run only looks: it must not write anything (not even the index tidy-up that loading does).
const store = await new SubsStore(process.env.SUBS_DIR || path.join(ROOT, 'data', 'subs'), { readOnly: args.includes('--dry-run') }).load();
const mine = new Map(IDS.filter((id) => ID_RE.test(id) && !lib.byId.has(id)).map((id) => [id, customVideo({ id })])); // ids that aren't in the library
const queue = candidates(lib, store, { limit: IDS.length || LIMIT, ids: IDS, custom: mine });
if (!queue.length) { console.log('Nothing to do: every eligible video has subtitles (or has no speech).'); process.exit(0); }
if (args.includes('--dry-run')) {
  for (const v of queue) console.log(`  ${v.id}  ${(lib.channels[v.ch]?.name || v.ch).padEnd(24)} ${v.short ? 'Short' : 'video'}  ${v.t.slice(0, 60)}${store.has(v.id) ? '  (redo)' : ''}`);
  console.log(`${queue.length} videos would get subtitles.`);
  process.exit(0);
}
if (!(await ytdlpVersion(BIN))) { console.error('yt-dlp is missing. One-time setup: npm run setup'); process.exit(1); }
let pinyinLib;
try { pinyinLib = await import('pinyin-pro'); } catch { console.error('pinyin-pro is missing. Run: npm install'); process.exit(1); }
const gen = new Generator({ cmd: process.env.SUBGEN ? process.env.SUBGEN.split(' ') : null, log: (m) => console.log(`  ${m}`), warn: (m) => appendLog([`generator: ${m}`], LOG) });
if (!(await gen.available())) { console.error('Speech recognition isn\'t installed yet. One-time setup: npm run setup'); process.exit(1); }

// Is `npm run dev` already making subtitles? Then it should do this: two makers would load the models
// twice, download twice, and overwrite each other's index.
async function devServerRunning() {
  const ports = process.env.PORT ? [Number(process.env.PORT)] : Array.from({ length: 10 }, (_, i) => 8080 + i);
  for (const port of ports) {
    try {
      const st = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json());
      if (st?.app === 'shuashua' && st.subs?.enabled) return port;
    } catch { /* nothing there */ }
  }
  return null;
}
const running = await devServerRunning();
if (running) {
  console.error(`npm run dev is already making subtitles (http://localhost:${running}). Leave it running: it works through what the app wants, then the rest of the library.\nTo use this command instead, stop the dev server first.`);
  process.exit(1);
}
const claim = await store.claimWorker();
if (!claim.ok) { console.error(`Another ShuaShua${claim.pid ? ` (process ${claim.pid})` : ''} is already making subtitles. Wait for it to finish, or stop it first.`); process.exit(1); }

console.log(`Making subtitles for ${queue.length} videos on this computer (about a minute each; Ctrl+C stops, nothing is lost)…`);
let made = 0, none = 0, failed = 0, inARow = 0;
let stopping = false; // Ctrl+C was pressed: the loop below ends, and the video that was in progress counts for nothing
let hardStop = null; //  fallback timer, see the SIGINT handler
const t0 = Date.now();
// close() (not stop()): a video still downloading must not start a new generator afterwards.
const finish = async (why) => { clearTimeout(hardStop); gen.close(); try { await store.save(); } catch { /* best effort */ } store.releaseWorker(); console.log(`${why} ${made} new: ${store.count()} videos have subtitles.`); };
process.on('SIGINT', () => {
  if (stopping) process.exit(1); // a second Ctrl+C: leave right now
  stopping = true;
  gen.close(); //                  ends the video in progress; the loop notices `stopping` and finishes tidily
  hardStop = setTimeout(async () => { await finish('\nStopped.'); process.exit(0); }, 10000); // …unless it is stuck in a long download
});
for (const [i, v] of queue.entries()) {
  if (stopping) break;
  const t = Date.now();
  process.stdout.write(`  [${i + 1}/${queue.length}] ${(lib.channels[v.ch]?.name || v.ch).slice(0, 22).padEnd(22)} ${v.t.slice(0, 48).padEnd(48)} `);
  const r = await makeSubtitles(v, { bin: BIN, gen, store, pinyinLib, lib, level: LEVEL });
  if (stopping) { console.log('stopped'); break; } // interrupted: not a failure, and not counted against today's budget
  if (r.status === 'offline') { console.log('✗ no internet'); console.warn('⚠ No internet connection; stopping here. Nothing was counted against today\'s limit: run it again when you\'re back online.'); break; }
  const secs = Math.round((Date.now() - t) / 1000);
  if (r.status === 'ok') { made++; inARow = 0; console.log(`✓ ${r.rec.cues.length} lines, ${secs} s${r.rec.win ? ' (best bit)' : ''}`); } else if (r.status === 'none' || r.status === 'gone') {
    none++; inARow = 0;
    await recordOutcome(store, v, r);
    console.log(`– ${r.status === 'gone' ? 'unavailable' : r.why === 'language' ? 'not English or Mandarin' : r.why === 'quality' ? 'not enough real speech' : 'no speech'}`);
  } else { failed++; inARow++; console.log(`✗ ${r.detail || r.status}`); await appendLog([`${r.status} ${v.id}: ${r.detail || ''}`], LOG); }
  store.spendToday(1);
  await store.save();
  if (r.status === 'limited' || r.status === 'bot') { console.warn(`⚠ YouTube is ${r.status === 'limited' ? 'rate-limiting downloads' : 'asking for a bot check'}; stopping here. Try again later${r.status === 'bot' ? ', or update: npm run setup -- --update' : ''}.`); break; }
  if (inARow >= MAX_IN_A_ROW) { console.warn(`⚠ ${MAX_IN_A_ROW} videos in a row failed; stopping here (details: .cache/subs.log).`); break; }
  const left = queue.length - i - 1;
  if (left && (i + 1) % 5 === 0) console.log(`    …about ${Math.round(((Date.now() - t0) / (i + 1)) * left / 60000)} min to go`);
}
await finish(stopping ? '\nStopped.' : 'Done.');
console.log(`data/subs: ${store.count()} videos with subtitles (${made} new, ${none} with no usable speech, ${failed} failed).`);
if (args.includes('--publish') && made && !stopping) { const p = await publish({ interactive: true }); console.log(`  ${p.ok ? '✓' : '✗'} ${p.what ? `${p.what}; the site updates in a few minutes` : p.detail}`); }
