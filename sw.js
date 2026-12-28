// Offline support, and what makes the app open at once. Two copies on the device:
//   APP    the app's own files (SHELL below), one cache per version
//   KEEP   what you saved or used: recordings, subtitles, the dictionary, fonts. Updates never delete it.
// On the site (STAMP is filled in when it is built, see tools/stamp.mjs) app files come from APP first, so a bad
// connection can't keep the app from opening; the few files that change without a new version (LIVE) are asked for,
// but only waited for a moment. On your PC (STAMP is empty) everything is asked for first, so edits show at once.
// A new version is saved next to the old one and waits: js/main.js lets it take over when that disturbs nobody.
// YouTube and Instagram are never cached.
// SHELL must list every file the app needs to start offline: every module reachable from js/main.js
// by an import, every data/*.js and data/*.json (tools/tests/ui.test.mjs fails when one is missing).
// Bump CACHE with every release, together with APP_VERSION in js/main.js: that is the number you see in Settings.
const CACHE = 'shuashua-v13';
const STAMP = '';
const APP = STAMP ? `${CACHE}-${STAMP}` : CACHE;
const KEEP = 'shuashua-keep';
const SHELL = [
  './', './index.html', './css/app.css', './manifest.webmanifest', './icons/icon.svg',
  './js/main.js', './js/ui.js', './js/store.js', './js/merge.js', './js/backup.js', './js/health.js', './js/update.js', './js/tts.js', './js/feed.js', './js/content.js', './js/text.js', './js/pinyin.js',
  './js/dict.js', './js/knowledge.js', './js/recommender.js', './js/taste.js', './js/practice.js', './js/random.js', './js/lex.js', './js/backfill.js', './js/render.js', './js/wordsheet.js', './js/speech.js', './js/pitch.js',
  './js/youtube.js', './js/cedict.js', './js/stars.js', './js/moment.js', './js/transcript.js', './js/importer.js', './js/voices.js', './js/images.js', './js/skills.js', './js/subs.js', './js/cards/picture.js', './js/cards/drills.js',
  './js/cards/index.js', './js/cards/base.js', './js/cards/player.js', './js/cards/clip.js', './js/cards/lesson.js', './js/cards/video.js',
  './js/cards/interactive.js', './js/cards/answer.js', './js/cards/speak.js', './js/cards/supply.js', './js/cards/starred.js',
  './js/views/onboarding.js', './js/views/words.js', './js/views/review.js', './js/views/me.js', './js/views/settings.js', './js/views/add.js', './js/views/safety.js',
  './data/dict.js', './data/confusables.js', './data/clips.js', './data/reels.js', './data/measure.js', './data/series.js', './data/facts.js', './data/grammar.js', './data/slang.js', './data/hanzi.js', './data/idioms.js',
  './data/youtube.json', './data/audio.json', './data/audio-more.json', './data/images.json', './data/videos-cc.json', './data/subs/index.json',
];

/** Files that change without a new version of the app: the video library, the subtitle index, the list of new recordings. */
const LIVE = /\/data\/(youtube|audio-more|subs\/index)\.json$/;
/** Things to keep for good: recordings (never change), and subtitles and dictionary pieces (rarely do). */
const RECORDING = /\/audio\/.+\.mp3$/;
const MEDIA = /\/audio\/.+\.mp3$|\/data\/cedict\/|\/data\/subs\/[\w-]{11}\.json$/;
/** Fonts and the pinyin library, from other sites. */
const LIBS = /^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com)\//;
/** How long a file that is also saved here may take before the saved one is used. (A busy PC can be slow: more patience.) */
const PATIENCE = STAMP ? 1200 : 4000;

// ── a new version arrives ───────────────────────────────────────────────────
self.addEventListener('install', (e) => { e.waitUntil(fill()); }); // no skipWaiting: see the message below

/** Save every app file. 'no-cache' = ask the server whether it changed, never the browser's own 10-minute copy. */
async function fill() {
  const c = await caches.open(APP);
  if (!STAMP) { await c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' }))); return; }
  // Just after an update GitHub's servers can still hand out yesterday's copy of a file. Kept here it would stay until
  // the next version, so each file is asked for under an address nobody has saved yet (?v=…).
  await Promise.all(SHELL.map(async (u) => {
    const res = await fetch(`${u}?v=${STAMP}`, { cache: 'no-cache' });
    if (res.status !== 200) throw new Error(`${u}: ${res.status}`);
    await c.put(u, new Response(await res.blob(), { headers: { 'Content-Type': res.headers.get('Content-Type') || 'text/plain' } })); // (a fresh Response: without the ?v= address)
  }));
}

/** The app says when: at once while the start screen is showing, else when you tap the update note. */
self.addEventListener('message', (e) => { if (e.data?.type === 'take-over') self.skipWaiting(); });

self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); }); // (old copies are cleared later, see tidy: the app must not wait for that)

/**
 * Clear away older versions of the app, but first move what was saved in them into KEEP (until version 13 recordings
 * and subtitles lived in the same cache as the app, and went with it). With thousands of recordings that takes a
 * while, so nothing waits for it: until it is done they are found where they are (media() looks everywhere), and if the
 * browser stops us half-way, the next start carries on. Only our own caches: other sites of yours share this address.
 */
async function tidy() {
  for (const name of await caches.keys()) {
    if (!name.startsWith('shuashua-') || name === APP || name === KEEP) continue;
    if (self.registration?.waiting || self.registration?.installing) return; // that one may belong to the next version, not an old one
    const old = await caches.open(name);
    const keep = await caches.open(KEEP);
    for (const req of await old.keys()) {
      const url = new URL(req.url);
      const ours = url.origin === self.location.origin;
      if (ours ? !MEDIA.test(url.pathname) : !LIBS.test(req.url)) continue;
      const key = ours ? url.origin + url.pathname : req.url;
      if (await keep.match(key)) continue;
      const res = await old.match(req);
      if (res?.status === 200) await keep.put(key, res); // (an "opaque" copy can't be told from an error page: fetched again when needed)
    }
    await caches.delete(name);
  }
}
let tidied = false; // once per start of this worker is enough

// ── answering the app ───────────────────────────────────────────────────────
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (!tidied) { tidied = true; later(e, tidy()); }
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    if (LIBS.test(req.url)) e.respondWith(library(req));
    return; // YouTube, Instagram, photos: straight to the network
  }
  if (url.pathname.includes('/api/')) {
    // The dev server's live answers (subtitles, status): never cached. The site has no such server, so say so at once
    // instead of asking: on a bad connection the app would wait for it.
    if (STAMP) e.respondWith(new Response('null', { status: 404, headers: { 'Content-Type': 'application/json' } }));
    return;
  }
  if (url.pathname.endsWith('/build.json')) return; // which version the site has: only the site knows
  if (MEDIA.test(url.pathname)) { e.respondWith(media(e, req, url)); return; }
  // The app's page is one file, whichever way it was opened (…/, …/index.html, …/?from=home).
  const key = req.mode === 'navigate' && /\/(index\.html)?$/.test(url.pathname) ? PAGE : req;
  e.respondWith(STAMP && !LIVE.test(url.pathname) ? saved(e, req, key) : fresh(e, req, key, APP));
});

const PAGE = './index.html';
const find = (key, cacheName) => caches.match(key, cacheName === APP ? { ignoreSearch: true, cacheName } : {}); // media: wherever it is (see tidy)
/** On the site anything but a real answer (a 503, a 404 while GitHub swaps versions) counts as "no connection". */
const good = (res) => (STAMP ? res.status === 200 || res.status === 304 : res.status < 500);
/** Something to finish after the answer has gone out: the browser keeps this worker alive for it. */
const later = (e, p) => { const quiet = p.catch(() => {}); try { e.waitUntil?.(quiet); } catch { /* too late to ask: it is running anyway */ } };

/** Ask the server, and keep the answer in `cache` under `key`. */
async function ask(e, req, key, cache) {
  // Pages are fetched as they are; everything else is revalidated, so a file that was just redeployed under the
  // same name is never served from the browser's 10-minute cache.
  const res = await (req.mode === 'navigate' ? fetch(req) : fetch(key, { cache: 'no-cache' }));
  if (res.status === 200) { const copy = res.clone(); later(e, caches.open(cache).then((c) => c.put(key, copy))); }
  return res;
}

/** App files on the site: the saved copy, at once. */
async function saved(e, req, key) {
  return (await find(key, APP)) || ask(e, req, key, APP);
}

/** The network first, but when that is slow, down or answers with an error: the saved copy (a late answer is still kept for next time). */
async function fresh(e, req, key, cache) {
  const net = ask(e, req, key, cache);
  later(e, net);
  const hit = await find(key, cache);
  if (!hit) return net.catch(() => Response.error());
  const slow = new Promise((resolve) => { setTimeout(resolve, PATIENCE); });
  const res = await Promise.race([net.catch(() => null), slow]);
  return res && good(res) ? res : hit;
}

/** Recordings, subtitles, dictionary pieces: saved once, then always at hand. */
async function media(e, req, url) {
  const key = url.origin + url.pathname; // (a second try adds ?retry=…: still the same recording)
  if (!STAMP) return part(req, await fresh(e, {}, key, KEEP));
  const hit = await find(key, KEEP);
  if (!hit) return part(req, await ask(e, {}, key, KEEP));
  if (!RECORDING.test(url.pathname)) later(e, ask(e, {}, key, KEEP)); // subtitles get corrected now and then: the new ones are there next time
  return part(req, hit);
}

/** Players ask for a piece ("bytes=0-"), and an iPhone only plays what answers with one: cut it from the whole file. */
async function part(req, res) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers?.get('range') || '');
  if (!m || !(m[1] || m[2]) || res.status !== 200) return res;
  const all = await res.arrayBuffer();
  const size = all.byteLength;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(all.slice(start, end + 1), { status: 206, headers: { 'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' } });
}

/** Fonts and the pinyin library. Asked for in the open ("cors"), so an error page is never kept as if it were the file. */
async function library(req) {
  const hit = await caches.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) { const copy = res.clone(); caches.open(KEEP).then((c) => c.put(req.url, copy)).catch(() => {}); return res; }
  } catch { /* that server doesn't allow it, or no connection: ask the plain way, and don't keep it */ }
  return fetch(req);
}
