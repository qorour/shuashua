// Offline support. App files: network first (always fresh when online), cached copy when
// offline. Fonts + the pinyin library: cache first. YouTube/Instagram: never cached. The full
// dictionary (data/cedict/NN.json) and word recordings (audio/…) are kept as they're used, like any app file.
// SHELL must list every file the app needs to start offline: every module reachable from js/main.js
// by an import, every data/*.js and data/*.json (tools/tests/ui.test.mjs fails when one is missing).
// Bump CACHE whenever this list changes, so phones drop the old copies — and with every release, together with
// APP_VERSION in js/main.js: a new sw.js is what tells open copies of the app to reload into the new version.
const CACHE = 'shuashua-v11';
const SHELL = [
  './', './index.html', './css/app.css', './manifest.webmanifest', './icons/icon.svg',
  './js/main.js', './js/ui.js', './js/store.js', './js/tts.js', './js/feed.js', './js/content.js', './js/text.js', './js/pinyin.js',
  './js/dict.js', './js/knowledge.js', './js/recommender.js', './js/render.js', './js/wordsheet.js', './js/speech.js', './js/pitch.js',
  './js/youtube.js', './js/cedict.js', './js/stars.js', './js/moment.js', './js/importer.js', './js/voices.js', './js/images.js', './js/skills.js', './js/subs.js', './js/cards/picture.js', './js/cards/drills.js',
  './js/cards/index.js', './js/cards/base.js', './js/cards/player.js', './js/cards/clip.js', './js/cards/lesson.js', './js/cards/video.js',
  './js/cards/interactive.js', './js/cards/speak.js', './js/cards/supply.js', './js/cards/starred.js',
  './js/views/onboarding.js', './js/views/words.js', './js/views/review.js', './js/views/me.js', './js/views/settings.js', './js/views/add.js',
  './data/dict.js', './data/clips.js', './data/reels.js', './data/measure.js', './data/series.js', './data/facts.js', './data/grammar.js', './data/slang.js', './data/hanzi.js', './data/idioms.js',
  './data/youtube.json', './data/audio.json', './data/audio-more.json', './data/images.json', './data/videos-cc.json', './data/subs/index.json',
];

self.addEventListener('install', (e) => {
  // 'no-cache' = ask the server whether each file changed, so a new worker never stores a stale copy
  // the browser's own cache was still holding (GitHub Pages lets browsers keep files for 10 minutes).
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const CACHE_FIRST = /^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com)\//;

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/api/')) return; // the dev server's live answers (subtitles, status): never cached
    // Pages are fetched as they are; everything else (modules, data, subtitle files) is revalidated so a
    // file that was just redeployed under the same name is never served from the browser's 10-minute cache.
    e.respondWith(
      (req.mode === 'navigate' ? fetch(req) : fetch(req, { cache: 'no-cache' }))
        .then((res) => {
          if (res.status === 200) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
          return res;
        })
        .catch(async () => (await caches.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())),
    );
    return;
  }
  if (CACHE_FIRST.test(req.url)) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
  // everything else (YouTube, Instagram, thumbnails) goes straight to the network
});
