// Tests for the video card, the quiz "moment" clip, the service worker, the manifest and the CSS.
// Run: npm test  (or: node --test tools/tests/ui.test.mjs)
//
// There is no browser here, so the cards run against a very small fake DOM and a fake YouTube
// player (fake-browser.mjs). Time is fake too: nothing waits, and the test moves the clock by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flush = () => new Promise((r) => setImmediate(r));

import { FEl, FakePlayer, FAKE_YT, fakeDocument, fakeHistory, installClock, click, fire } from './fake-browser.mjs';

const { defaultState } = await import('../../js/store.js');
const { parseLine } = await import('../../js/text.js');
const { lookupWord } = await import('../../js/content.js');
const Y = await import('../../js/youtube.js');
const { videoCard, slowRate } = await import('../../js/cards/video.js');
const { quizCard, reviewCard } = await import('../../js/cards/interactive.js');
const { starredCard } = await import('../../js/cards/starred.js');
const Stars = await import('../../js/stars.js');
const Subs = await import('../../js/subs.js');
const Sheet = await import('../../js/wordsheet.js');
const Lines = await import('../../js/transcript.js');
const { sheet, closeSheets, keepSheetOf, watchBack, h } = await import('../../js/ui.js');
const { renderLine } = await import('../../js/render.js');
const { LinePlayer } = await import('../../js/cards/player.js');
const { renderOnboarding } = await import('../../js/views/onboarding.js');
const { plainText } = await import('../../js/text.js');
const Know = await import('../../js/knowledge.js');

// ═══ helpers for the card tests ═════════════════════════════════════════════
function makeApp() {
  const state = defaultState();
  state.onboarded = true;
  const feed = { current: null, replaced: [], nexted: 0, next() { this.nexted++; }, replace(c) { this.replaced.push(c); } };
  const tts = { said: [], speak(text) { this.said.push(text); return { promise: Promise.resolve('done'), cancel() {} }; }, cancel() {}, prefetch() {}, unlock() {} };
  return { state, store: { saveSoon() {}, save() {} }, bus: new EventTarget(), tts, feed };
}
const cue = (start, end, line = '我[wǒ] 想[xiǎng] 吃[chī]', en = 'I want to eat') => ({ start, end, tokens: parseLine(line), en });
const libVideo = (extra = {}) => ({
  id: 'yt:abcdefghijk', vid: 'abcdefghijk', title: 'A test video', ch: 'c', channel: { name: 'Chan', kind: 'learner' },
  short: true, dur: 40, level: 2, topics: ['food'], subInfo: { l: 'zh', n: 30 }, subs: [cue(0, 5)], ...extra,
});
/** Run `fn(ctx)` with fake time, a fresh app and the fake YouTube API; always puts the real clock back. */
async function withCards(fn) {
  const clock = installClock();
  FakePlayer.all.length = 0;
  globalThis.window.YT = FAKE_YT;
  const app = makeApp();
  closeSheets();
  fakeDocument.body.replaceChildren();
  fakeHistory.reset();
  try { await fn({ app, clock }); } finally { closeSheets(); clock.restore(); globalThis.window.YT = null; }
}
const q = (card, sel) => card.el.querySelector(sel);
/** Make a card the one on screen: the feed would have called activate(). */
async function show(card, app) {
  app.feed.current = card;
  card.activate();
  await flush();
}

// ═══ the pure helpers ═══════════════════════════════════════════════════════
test('youtube helpers: clip windows', () => {
  assert.deepEqual(Y.clipWindow({ subInfo: { win: [100, 170] } }), [100, 170]);
  assert.deepEqual(Y.clipWindow({ win: [5, 80], subInfo: { win: [100, 170] } }), [5, 80], 'v.win wins');
  assert.equal(Y.clipWindow({ subInfo: { n: 30 } }), null);
  assert.equal(Y.clipWindow({ win: [10, 11] }), null, 'a sliver is no window');
  assert.equal(Y.clipWindow({ win: ['x', 5] }), null);
  assert.equal(Y.clipWindow({ win: [-5, 40] })[0], 0);
  assert.deepEqual(Y.clipWindow({ win: [100, 400] }, 300), [100, 300], 'the end is capped by the real length');
  assert.equal(Y.playFraction(135, [100, 170]), 0.5);
  assert.equal(Y.playFraction(90, [100, 170]), 0);
  assert.equal(Y.playFraction(999, [100, 170]), 1);
  assert.equal(Y.playFraction(20, null, 40), 0.5);
  assert.equal(Y.playFraction(20, null, 0), 0);
  assert.equal(Y.windowTime(0.25, [100, 180]), 120);
  assert.equal(Y.windowTime(0.25, null, 40), 10);
  assert.equal(Y.seekWithin(500, [100, 170]), 169.5);
  assert.equal(Y.seekWithin(10, [100, 170]), 100);
  assert.equal(Y.seekWithin(-3, null), 0);
  assert.equal(Y.windowEdge(169.7, [100, 170]), 'end');
  assert.equal(Y.windowEdge(120, [100, 170]), null);
  assert.equal(Y.windowEdge(50, [100, 170]), 'before');
  assert.equal(Y.windowEdge(99, [100, 170]), null, 'a second before the start is fine');
  assert.equal(Y.windowEdge(5, null), null);
});

test('youtube helpers: one "open on YouTube" address that starts at the best bit', () => {
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', win: [100.8, 170] }), 'https://www.youtube.com/watch?v=abcdefghijk&t=100s');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', subInfo: { win: [62, 140] }, url: 'https://youtu.be/abcdefghijk' }), 'https://www.youtube.com/watch?v=abcdefghijk&t=62s', 'the window beats a pasted link');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', short: true }), 'https://www.youtube.com/shorts/abcdefghijk');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk' }), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(Y.watchUrl({ vid: 'abcdefghijk', url: 'https://youtu.be/abcdefghijk?t=9' }), 'https://youtu.be/abcdefghijk?t=9');
  assert.equal(Y.watchUrl({ platform: 'ig', code: 'ABC', kind: 'reel' }), 'https://www.instagram.com/reel/ABC/');
  // the More menu and the "won't play" panel both use it, so the two exits agree
  assert.match(read('js/cards/base.js'), /href: watchUrl\(spec\.video\)/);
  assert.match(read('js/cards/video.js'), /watchUrl\(v\)/);
});

test('youtube helpers: how long to expect, failures, moments', () => {
  assert.equal(Y.expectedMs({ win: [100, 175] }), 75000);
  assert.equal(Y.expectedMs({ short: true, dur: 30 }), 30000);
  assert.equal(Y.expectedMs({ short: true }), 40000);
  assert.equal(Y.expectedMs({ short: false, dur: 50 }), 50000);
  assert.equal(Y.expectedMs({ short: false, dur: 600 }), 90000);
  assert.equal(Y.expectedMs({ short: false }), 90000);
  assert.equal(Y.expectedMs({ short: false }, 60), 60000);
  for (const code of [2, 100, 101, 150, '101']) assert.ok(Y.isPermanentError(code), String(code));
  for (const code of [5, 153, 'load', undefined]) assert.ok(!Y.isPermanentError(code), String(code));
  assert.deepEqual(Y.brokenEntry(101, 5), { t: 5, code: 101 });
  assert.deepEqual(Y.brokenEntry(undefined, 5), { t: 5, code: 'load' });
  assert.deepEqual(Y.momentWindow({ vid: 'abcdefghijk', start: 10, end: 12.5 }), { vid: 'abcdefghijk', start: 9.6, end: 12.8 });
  assert.equal(Y.momentWindow({ vid: 'abcdefghijk', start: 0.1, end: 2 }).start, 0);
  assert.equal(Y.momentWindow({ vid: 'abcdefghijk', start: 10, end: 60 }).end, 9.6 + 12, 'a long line is cut short');
  for (const bad of [null, {}, { vid: 'short', start: 1, end: 2 }, { vid: 'abcdefghijk', start: 5, end: 5 }, { vid: 'abcdefghijk', start: 'x', end: 5 }]) assert.equal(Y.momentWindow(bad), null);
});

// ═══ offline cache, manifest, CSS ═══════════════════════════════════════════
function loadSW() {
  const handlers = {};
  const added = [];
  const fetches = [];
  const ctx = {
    self: { addEventListener: (t, fn) => { handlers[t] = fn; }, location: { origin: 'https://example.test' }, skipWaiting() {}, clients: { claim: async () => {} } },
    caches: { open: async () => ({ addAll: async (reqs) => { added.push(...reqs); }, put: async () => {} }), keys: async () => [], match: async () => undefined },
    Request: class { constructor(url, init) { this.url = url; this.cache = init?.cache; } },
    Response: { error: () => 'error' },
    URL,
    fetch: (...args) => { fetches.push(args); return Promise.resolve({ status: 200, clone() { return this; } }); },
  };
  vm.createContext(ctx);
  vm.runInContext(read('sw.js'), ctx);
  return { handlers, added, fetches, shell: vm.runInContext('SHELL', ctx), cacheName: vm.runInContext('CACHE', ctx) };
}

/** Every file reachable from `entry` by import / export-from / import('...') with a relative path. */
function reachable(entry) {
  const seen = new Set();
  const todo = [entry];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.endsWith('.js')) continue;
    const src = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
  }
  return seen;
}

test('service worker: every module the app imports is cached for offline use', () => {
  const { shell } = loadSW();
  const inShell = new Set(shell.map((f) => f.replace(/^\.\//, '')));
  const missing = [...reachable('js/main.js')].filter((f) => !inShell.has(f));
  assert.deepEqual(missing, [], `add these to SHELL in sw.js: ${missing.join(', ')}`);
  // …and so is everything else that is shipped as app code or data
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
  const shipped = [...walk('js').filter((f) => f.endsWith('.js')), ...fs.readdirSync(path.join(ROOT, 'data')).filter((f) => /\.(js|json)$/.test(f)).map((f) => `data/${f}`)];
  assert.deepEqual(shipped.filter((f) => !inShell.has(f)), []);
  // and nothing in SHELL is a typo
  for (const f of inShell) if (f && f !== './') assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} is in SHELL but does not exist`);
  assert.equal(new Set(shell).size, shell.length, 'no duplicates');
  assert.ok(inShell.has('js/cards/supply.js'));
});

test('service worker: fresh copies at install and for app files, a new cache name', async () => {
  const { handlers, added, fetches, shell, cacheName } = loadSW();
  assert.ok(Number(cacheName.match(/-v(\d+)$/)?.[1]) >= 8, `cache name should be bumped, is ${cacheName}`);
  let installing;
  handlers.install({ waitUntil: (p) => { installing = p; } });
  await installing;
  assert.equal(added.length, shell.length);
  assert.ok(added.every((r) => r.cache === 'no-cache'), 'install must not take copies from the browser cache');
  const run = async (mode, url) => {
    let out;
    handlers.fetch({ request: { method: 'GET', url, mode }, respondWith: (p) => { out = p; } });
    await out;
    return fetches.at(-1);
  };
  const module = await run('cors', 'https://example.test/js/cards/video.js');
  assert.equal(module[1]?.cache, 'no-cache');
  const subs = await run('cors', 'https://example.test/data/subs/abcdefghijk.json');
  assert.equal(subs[1]?.cache, 'no-cache');
  const page = await run('navigate', 'https://example.test/');
  assert.equal(page.length, 1, 'a page navigation is fetched as it is');
  const before = fetches.length;
  handlers.fetch({ request: { method: 'GET', url: 'https://example.test/api/status', mode: 'cors' }, respondWith: () => assert.fail('the dev server API is never cached') });
  assert.equal(fetches.length, before);
});

test('manifest: installable, and not locked to portrait', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.notEqual(m.orientation, 'portrait');
  assert.ok(!m.orientation || ['any', 'natural'].includes(m.orientation), `orientation ${m.orientation}`);
  assert.equal(m.display, 'standalone');
  for (const icon of m.icons) assert.ok(fs.existsSync(path.join(ROOT, icon.src)), icon.src);
  assert.ok(m.start_url.startsWith('./'));
});

test('css: instagram embeds take taps, the sound pill moves the subtitles, dead rules are gone', () => {
  const css = read('css/app.css');
  assert.ok(!/\.vnotice\b/.test(css), '.vnotice was left over from the YouTube-captions notice');
  assert.match(css, /\.v-ig \.vslot iframe\s*\{[^}]*pointer-events:\s*auto/);
  assert.match(css, /\.vbox\.has-pill \.vsubs\.over\s*\{[^}]*bottom:\s*72px/);
  assert.match(css, /\.vslot iframe\s*\{\s*pointer-events:\s*none/, 'YouTube stays behind our tap layer');
  assert.match(css, /\.moment-btn\b/);
});

// ═══ video card: playing, sound, failures ═══════════════════════════════════
test('video card: a warmed-up player still gets the autoplay check, and the pill clears the subtitles', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    card.warm(); // the feed does this for the next card, long before it is shown
    await flush();
    const p = FakePlayer.last;
    p.soundAllowed = false; // iPhone: no sound without a tap inside the player
    p.ready();
    assert.deepEqual(p.calls, [], 'warming up must not play');
    await show(card, app);
    assert.ok(p.calls.includes('play'), 'it plays when shown');
    assert.equal(p.state, 5, 'the browser refused');
    clock.tick(1700);
    assert.ok(p.muted, 'falls back to playing muted');
    assert.equal(p.state, 1);
    const pill = q(card, '.vsound-pill');
    assert.equal(pill.hidden, false, 'offers one-tap sound');
    assert.ok(q(card, '.vbox').classList.contains('has-pill'), 'subtitles are lifted above the pill');
    assert.ok(card.el.classList.contains('v-needs-tap'));
    // leaving the card clears all of it, so the next time starts clean
    card.deactivate();
    assert.equal(pill.hidden, true);
    assert.ok(!q(card, '.vbox').classList.contains('has-pill'));
    assert.ok(!card.el.classList.contains('v-needs-tap'));
  });
});

test('video card: pausing and playing again does not turn the sound back on', async () => {
  await withCards(async ({ app, clock }) => {
    app.state.settings.sound = false; // muted on purpose (🔇 or Settings)
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    clock.tick(300);
    assert.ok(p.muted);
    card.togglePlay(); // tap: pause
    assert.equal(p.state, 2);
    card.togglePlay(); // tap: play
    assert.equal(p.state, 1);
    assert.equal(app.state.settings.sound, false, 'the mute setting is untouched');
    assert.ok(p.muted);
    // the tap on a video that is not ready yet doesn't flip it either
    const other = videoCard(app, { type: 'video', video: libVideo({ vid: 'bbbbbbbbbbb', id: 'yt:bbbbbbbbbbb' }) });
    other.togglePlay();
    await flush();
    assert.equal(app.state.settings.sound, false);
  });
});

test('video card: a passing failure is remembered for a day with its code, offers Try again, and is not a dislike', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.events.onError({ data: 5 });
    assert.deepEqual(app.state.broken.abcdefghijk, { t: clock.now, code: 5 });
    assert.equal(card.signals.autoSkipped, true, 'swiping past it must not count as a dislike');
    assert.ok(p.destroyed, 'the broken player is thrown away');
    const retryBtn = q(card, '.vfail button');
    assert.ok(retryBtn, 'Try again');
    assert.match(retryBtn.textContent, /Try again/);
    assert.ok(q(card, '.vfail a'), 'Watch there stays');
    assert.equal(app.feed.replaced.length, 0, 'the card you are on is never swapped');
    click(retryBtn);
    await flush();
    assert.equal(app.state.broken.abcdefghijk, undefined, 'trying again forgets the mark');
    assert.equal(card.signals.autoSkipped, false);
    assert.equal(q(card, '.vfail'), null);
    assert.equal(FakePlayer.all.length, 2, 'a fresh player');
    assert.equal(q(card, '.vposter').hidden, false, 'poster and mute button are back');
    assert.equal(q(card, '.vmute').hidden, false);
    FakePlayer.last.ready();
    assert.ok(FakePlayer.last.calls.includes('play'));
  });
});

test('video card: a permanent failure has no retry, and a card still ahead is swapped', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    card.warm(); // ahead of you, not playing
    await flush();
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 101 });
    assert.deepEqual(app.state.broken.abcdefghijk, { t: clock.now, code: 101 });
    assert.equal(q(card, '.vfail button'), null, 'nothing to retry');
    assert.equal(app.feed.replaced[0], card);
    // …and one that failed in a passing way is kept, because it may well work when you get there
    const two = videoCard(app, { type: 'video', video: libVideo({ vid: 'ccccccccccc', id: 'yt:ccccccccccc' }) });
    two.warm();
    await flush();
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 5 });
    assert.equal(app.feed.replaced.length, 1, 'not swapped');
    assert.ok(app.state.broken.ccccccccccc);
    // reaching it tries again by itself
    await show(two, app);
    assert.equal(q(two, '.vfail'), null);
    assert.equal(app.state.broken.ccccccccccc, undefined);
    assert.equal(FakePlayer.all.length, 3);
  });
});

test('video card: YouTube not loading is a "load" failure that ends when the connection returns', async () => {
  await withCards(async ({ app }) => {
    globalThis.window.YT = null; // offline
    const card = videoCard(app, { type: 'video', video: libVideo() });
    app.feed.current = card;
    card.activate();
    const script = fakeDocument.head.children.at(-1);
    assert.ok(script?.src?.includes('youtube.com/iframe_api'));
    script.onerror(); // the script could not be fetched
    await flush();
    assert.equal(app.state.broken.abcdefghijk.code, 'load');
    assert.equal(card.signals.autoSkipped, true);
    assert.ok(q(card, '.vfail button'));
    // another video failed the same way earlier
    app.state.broken.zzzzzzzzzzz = { t: Date.now(), code: 'load' };
    app.state.broken.yyyyyyyyyyy = { t: Date.now(), code: 101 };
    globalThis.window.YT = FAKE_YT;
    globalThis.window.fire('online');
    await flush();
    assert.equal(q(card, '.vfail'), null, 'retries by itself');
    assert.equal(FakePlayer.all.length, 1);
    assert.equal(app.state.broken.abcdefghijk, undefined);
    assert.equal(app.state.broken.zzzzzzzzzzz, undefined, 'all "load" marks go: the connection is back');
    assert.ok(app.state.broken.yyyyyyyyyyy, 'a permanent one stays');
    card.destroy(); // takes its listeners with it
  });
});

test('the version shown in Settings is the service worker\'s: a release bumps both', () => {
  const main = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8').match(/const APP_VERSION = (\d+);/);
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/const CACHE = 'shuashua-v(\d+)';/);
  assert.ok(main && sw);
  assert.equal(main[1], sw[1], 'APP_VERSION in js/main.js and CACHE in sw.js');
});

// ═══ video card: word sheets, subtitles, windows, Instagram ═════════════════
test('video card: a word tap pauses the video and the sheet closing resumes it, even when sound is blocked', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.soundAllowed = false;
    p.ready();
    clock.tick(1700); // plays muted, sound blocked: the state that used to restart the video under the sheet
    assert.equal(p.state, 1);
    p.t = 1;
    clock.tick(200); // the line appears
    const word = q(card, '.vsubs .w');
    assert.ok(word, 'a tappable word');
    p.calls.length = 0;
    click(word);
    assert.deepEqual(p.calls, ['pause']);
    assert.equal(p.state, 2);
    assert.ok(card.el.classList.contains('v-paused'));
    fakeDocument.body.append(new FEl('div')); // the feed opens the word sheet
    fakeDocument.body.children[0]._classes.add('sheet-back');
    await flush();
    clock.tick(1500);
    assert.deepEqual(p.calls, ['pause'], 'it stays paused while the sheet is open');
    fakeDocument.body.replaceChildren(); // sheet closed
    await flush();
    assert.deepEqual(p.calls, ['pause', 'play'], 'resumes');
    assert.equal(p.state, 1);
    assert.ok(!card.el.classList.contains('v-paused'));
  });
});

test('video card: a word tap on a video you paused yourself does not start it later', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    card.togglePlay(); // you paused it
    p.calls.length = 0;
    click(q(card, '.vsubs .w'));
    clock.tick(1500); // no sheet showed up
    await flush();
    assert.deepEqual(p.calls, []);
    assert.equal(p.state, 2);
  });
});

test('video card: an English video shows pinyin over every word and what they\'re saying in English; EN switches it', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ subInfo: { l: 'en', n: 30 }, subs: [cue(0, 5, '我[wǒ] 想[xiǎng] 吃[chī]', 'I wanna eat')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    assert.ok(q(card, '.vsubs .zh-line')._classes.has('py-all'), 'pinyin over every word');
    assert.equal(q(card, '.vsubs .en-line')?.textContent, 'I wanna eat', 'the English line, on a vertical English video too');
    const en = q(card, '.en-toggle');
    assert.ok(en, 'an EN button on the video');
    assert.equal(en.getAttribute('aria-pressed'), 'true');
    click(en);
    assert.equal(app.state.settings.vidEnglish, 'off');
    assert.equal(en.getAttribute('aria-pressed'), 'false');
    assert.equal(q(card, '.vsubs .en-line'), null, 'gone at once, the video keeps playing');
    assert.equal(p.state, 1);
    click(en);
    assert.equal(app.state.settings.vidEnglish, 'show');
    assert.ok(q(card, '.vsubs .en-line'));
    app.state.settings.vidEnglish = 'blur';
    card.refresh();
    assert.ok(q(card, '.vsubs .en-line')._classes.has('en-blur'), 'Tap = blurred until tapped');
    // English videos never say the Chinese word: no "hear it in the video"
    assert.equal(card.hearWord('想'), null);
  });
});

test('video card: "Hear it in the video" plays the line with the word while the sheet stays open, then holds again', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ short: false, dur: 40, subs: [cue(0, 5), cue(5, 9, '你[nǐ] 好[hǎo]', 'Hi'), cue(10, 14, '饺子[jiǎo zi]', 'Dumplings')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 6;
    clock.tick(200);
    click(q(card, '.vsubs .w')); // tap 你: paused for the sheet
    fakeDocument.body.append(new FEl('div'));
    fakeDocument.body.children[0]._classes.add('sheet-back');
    await flush();
    assert.equal(card.hearWord('不在'), null, 'a word no line has');
    const hear = card.hearWord('你');
    assert.equal(typeof hear, 'function');
    p.calls.length = 0;
    hear();
    assert.deepEqual(p.calls, ['seek:4.85', 'play'], 'from just before the line on screen');
    assert.equal(p.state, 1, 'the open sheet doesn\'t stop it this time');
    p.t = 8;
    clock.tick(200);
    assert.equal(p.state, 1, 'still saying it');
    p.t = 9.3;
    clock.tick(200);
    assert.equal(p.calls.at(-1), 'pause', 'the line is over: waits for the sheet again');
    assert.ok(card.el.classList.contains('v-paused'));
    // a piece of a longer word ("Made of" in the sheet) finds the line it's in
    p.calls.length = 0;
    card.hearWord('饺')();
    assert.deepEqual(p.calls, ['seek:9.85', 'play']);
    p.t = 14.3;
    clock.tick(200);
    assert.equal(p.calls.at(-1), 'pause');
    fakeDocument.body.replaceChildren(); // sheet closed: carries on
    await flush();
    assert.equal(p.calls.at(-1), 'play');
    assert.equal(p.state, 1);
  });
});

test('video card: refresh() redraws the subtitles and transcript without touching the player', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ transcript: [{ tokens: parseLine('你[nǐ] 好[hǎo]'), en: 'Hello' }] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    const line = q(card, '.vsubs .zh-line');
    const trLine = q(card, '.vtranscript .zh-line');
    assert.ok(line && trLine);
    assert.ok(line._classes.has('py-all'), 'videos have pinyin over every word unless you change it');
    app.state.settings.pinyin = 'off'; // the general setting (lessons) doesn't touch videos…
    app.state.settings.vidPinyin = 'smart'; // …"Pinyin on videos" does
    app.state.settings.english = 'show';
    card.refresh();
    assert.ok(q(card, '.vsubs .zh-line')._classes.has('py-smart'), 'the line on screen follows the new setting');
    assert.notEqual(q(card, '.vtranscript .zh-line'), trLine, 'and so does the transcript');
    assert.ok(q(card, '.vtranscript .zh-line')._classes.has('py-smart'));
    assert.equal(p.destroyed, false);
    assert.equal(FakePlayer.all.length, 1);
    assert.equal(p.state, 1, 'still playing');
  });
});

test('video card: the best bit plays between start and end, loops, and counts from the window', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ short: false, dur: 600, subInfo: { l: 'zh', n: 40, win: [100, 170] }, subs: [cue(100, 110), cue(110, 120), cue(160, 169)] });
    const card = videoCard(app, { type: 'video', video });
    assert.equal(card.expected, 70000, 'expected time is the window, not the video');
    assert.equal(q(card, '.best-badge').hidden, false);
    await show(card, app);
    const p = FakePlayer.last;
    assert.equal(p.vars.start, 100);
    assert.equal(p.vars.end, 170);
    assert.ok(!('loop' in p.vars) && !('playlist' in p.vars));
    p.duration = 600;
    p.ready();
    assert.equal(p.vars.autoplay, 1);
    // progress is relative to the window
    p.t = 135;
    clock.tick(200);
    assert.equal(q(card, '.vprog').firstChild.style.transform, 'scaleX(0.5000)');
    // tapping the bar seeks inside the window
    click(q(card, '.vprog'), { clientX: 50 }); // 25% of a 200px bar
    assert.ok(p.calls.includes('seek:117.5'));
    // the end of the window: round again
    p.t = 169.8;
    clock.tick(200);
    assert.ok(p.calls.includes('seek:100'), 'back to the start of the window');
    assert.equal(card.signals.replays, 1);
    assert.equal(card.signals.completed, true);
    // wandering outside is brought back, without counting as a loop
    clock.tick(1500);
    p.calls.length = 0;
    p.t = 20;
    clock.tick(200);
    assert.deepEqual(p.calls, ['seek:100']);
    assert.equal(card.signals.replays, 1);
    // lines and keys stay inside it
    p.t = 112;
    clock.tick(200);
    card.onKey({ key: 'ArrowLeft' }); // the previous line starts at 100
    assert.ok(p.calls.includes('seek:99.85') || p.calls.includes('seek:100'), p.calls.join());
    p.calls.length = 0;
    p.t = 168;
    card.onKey({ key: 'ArrowRight' });
    assert.ok(p.calls.every((c) => !c.startsWith('seek:') || Number(c.slice(5)) < 170), p.calls.join());
    // the end event is a loop too (the poll can be slow in a background tab)
    p.calls.length = 0;
    p.setState(0);
    assert.ok(p.calls.includes('seek:100') && p.calls.includes('play'));
    assert.equal(card.signals.replays, 2);
  });
});

test('video card: a video without a window still loops Shorts natively and moves on after a long one', async () => {
  await withCards(async ({ app, clock }) => {
    const short = videoCard(app, { type: 'video', video: libVideo() });
    await show(short, app);
    assert.equal(FakePlayer.last.vars.loop, 1);
    assert.equal(FakePlayer.last.vars.end, undefined);
    assert.equal(short.expected, 40000);
    assert.equal(q(short, '.best-badge').hidden, true);
    const long = videoCard(app, { type: 'video', video: libVideo({ vid: 'ddddddddddd', id: 'yt:ddddddddddd', short: false, dur: 300, subInfo: { l: 'en', n: 30 } }) });
    await show(long, app);
    const p = FakePlayer.last;
    p.ready();
    p.setState(0);
    clock.tick(1000);
    assert.equal(app.feed.nexted, 1);
  });
});

test('video card: subtitles that fail to load say so, retry, and swap a card that is still ahead', async () => {
  await withCards(async ({ app, clock }) => {
    const realFetch = globalThis.fetch;
    const files = { 'data/subs/index.json': { videos: { eeeeeeeeeee: { l: 'zh', n: 30 } } } };
    let broken = true;
    globalThis.fetch = async (url) => {
      if (url === 'data/subs/index.json') return { ok: true, json: async () => files[url] };
      if (url === 'data/subs/eeeeeeeeeee.json') {
        if (broken) throw new Error('offline');
        return { ok: true, json: async () => ({ cues: [[0, 4, '你[nǐ] 好[hǎo]', 'Hello']] }) };
      }
      return { ok: false };
    };
    try {
      const subs = await import('../../js/subs.js');
      await subs.refreshSubsIndex();
      const video = libVideo({ vid: 'eeeeeeeeeee', id: 'yt:eeeeeeeeeee', subs: null, subInfo: subs.subsInfo('eeeeeeeeeee') });
      const card = videoCard(app, { type: 'video', video });
      await flush();
      assert.equal(q(card, '.vsubs-wait'), null, 'nothing is waiting any more');
      assert.match(q(card, '.subs-badge').textContent, /unavailable/, 'the badge does not claim subtitles it does not have');
      // when it is warmed up the second try comes; still failing and still ahead → swapped for another video
      clock.tick(6 * 60e3); // (a failed answer is remembered for 5 minutes)
      card.warm();
      await flush();
      assert.equal(app.feed.replaced[0], card);
      app.feed.replaced.length = 0;
      // on screen: a retry button instead, and a good answer fixes it
      const card2 = videoCard(app, { type: 'video', video: { ...video, subs: null } });
      await flush();
      clock.tick(6 * 60e3);
      await show(card2, app);
      await flush();
      const retry = q(card2, '.vsubs-retry');
      assert.ok(retry, 'a retry button on the card you are on');
      assert.equal(app.feed.replaced.length, 0, 'the card you are on is never swapped');
      broken = false;
      clock.tick(6 * 60e3);
      click(retry);
      await flush();
      assert.equal(q(card2, '.vsubs-retry'), null);
      assert.equal(card2.spec.video.subs.length, 1);
      assert.match(q(card2, '.subs-badge').textContent, /Tap any word/);
      // a request that never answers gives up instead of showing "字幕…" for ever
      globalThis.fetch = (url) => (url === 'data/subs/hhhhhhhhhhh.json' ? new Promise(() => {}) : realFetch(url));
    } finally { globalThis.fetch = realFetch; }
  });
});

test('video card: an Instagram reel takes taps itself and keeps a strip to swipe on', async () => {
  await withCards(async ({ app }) => {
    const card = videoCard(app, { type: 'video', video: { id: 'ig:ABC', platform: 'ig', code: 'ABC123', kind: 'reel', title: 'A reel', ch: 'custom', channel: { name: 'Added by you', kind: 'learner' }, short: true, topics: ['daily'], custom: true } });
    assert.ok(card.el.classList.contains('v-ig'));
    await show(card, app);
    assert.equal(q(card, 'iframe'), null, 'the embed is only created when you tap the poster');
    assert.equal(FakePlayer.all.length, 0);
    click(q(card, '.vposter'));
    const frame = q(card, 'iframe');
    assert.ok(frame);
    assert.equal(frame.attrs.src, 'https://www.instagram.com/reel/ABC123/embed/');
    const link = q(card, '.vig-link');
    assert.equal(link.attrs.href, 'https://www.instagram.com/reel/ABC123/');
    assert.ok(link.closest('.no-tap'), 'taps on the strip are not "pause"');
    card.deactivate();
    assert.equal(q(card, 'iframe'), null, 'swiping away stops the reel');
    assert.equal(q(card, '.vposter').hidden, false);
  });
});

// ═══ quiz: "Hear it in the video" ═══════════════════════════════════════════
// ═══ ⭐ starred words ════════════════════════════════════════════════════════
test('starred card: the word is blanked in its line; an answer fills it back in, grades it and is remembered', async () => {
  await withCards(async ({ app }) => {
    const line = '我[wǒ] 最[zuì] 喜欢[xǐ huan] 火锅[huǒ guō]！';
    Stars.star(app.state, '火锅', { moment: { vid: 'aaaaaaaaaaa', start: 10, end: 12, line, en: 'I love hotpot', title: 'Hotpot night' } });
    // (checked below: a word tapped on this card opens with the video moment, not as a lesson line)
    Know.setStatus(app.state, '火锅', Know.LEARNING);
    const spec = { key: 'starred:火锅', type: 'starred', word: '火锅', moment: app.state.starred['火锅'].m[0], options: ['饺子', '火锅', '米饭', '好看'] };
    const card = starredCard(app, spec);
    await show(card, app);
    assert.ok(q(card, '.st-blank'), 'a gap where the word was');
    assert.ok(!card.el.querySelectorAll('.q-line .w').some((w) => w._tok.zh === '火锅'), 'the word itself is hidden');
    assert.match(q(card, '.st-src').textContent, /Hotpot night · 0:10/);
    assert.equal(q(card, '.moment-btn'), null, 'the moment stays hidden until you answer (it would give the word away)');
    const before = app.state.words['火锅'].due;
    const opts = card.el.querySelectorAll('.opt');
    click(opts[0]); // 饺子: wrong
    assert.ok(opts[0].classList.contains('wrong'));
    assert.ok(opts[1].classList.contains('right'), 'the right one is shown');
    const back = card.el.querySelectorAll('.q-line .w').find((w) => w._tok.zh === '火锅');
    assert.ok(back && back.classList.contains('starred') && back.classList.contains('focus'), 'the word is back in its line, starred');
    assert.equal(q(card, '.st-blank'), null);
    assert.ok(app.state.words['火锅'].due !== before && app.state.words['火锅'].lapses === 1, 'a miss counts as a lapse for a word you are learning');
    assert.equal(app.state.starred['火锅'].miss, 1);
    assert.ok(app.state.starred['火锅'].seen);
    assert.ok(q(card, '.moment-btn'), 'now: watch where you starred it');
    const tapped = card.el.querySelectorAll('.q-line .w').find((w) => w._tok.zh === '喜欢');
    assert.equal(Sheet.momentOfLine(tapped)?.vid, 'aaaaaaaaaaa');
    assert.ok(!q(card, '.feedback').textContent.includes('undefined'));
    click(opts[1]);
    assert.equal(app.state.starred['火锅'].ok, undefined, 'one answer per card');
    card.destroy();
  });
});

test('review card: a starred word says so, shows where it was starred, and the star can be taken off right there', async () => {
  await withCards(async ({ app }) => {
    const line = '我[wǒ] 想[xiǎng] 吃[chī] 饺子[jiǎo zi]';
    Know.setStatus(app.state, '饺子', Know.LEARNING);
    Stars.star(app.state, '饺子', { moment: { item: 'clip-1', line, en: 'I want dumplings', title: 'Dinner' } });
    const card = reviewCard(app, { key: 'rv:饺子', type: 'review', word: '饺子' });
    await show(card, app);
    assert.match(q(card, '.kind').textContent, /⭐ Review · starred/);
    assert.ok(card.el.classList.contains('starred'));
    const starBtn = q(card, '.rv-star');
    assert.equal(starBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(q(card, '.rv-starred'), 'where you starred it (on the back)');
    assert.ok(q(card, '.rv-back').hidden, 'the back stays hidden until you flip');
    assert.match(q(card, '.rv-starred .st-src').textContent, /Dinner/);
    click(starBtn);
    assert.equal(Stars.isStarred(app.state, '饺子'), false);
    assert.equal(starBtn.getAttribute('aria-pressed'), 'false');
    click(starBtn);
    assert.equal(Stars.isStarred(app.state, '饺子'), true);
    // a plain review card has no starred block
    const plain = reviewCard(app, { key: 'rv:米饭', type: 'review', word: '米饭' });
    assert.equal(q(plain, '.rv-starred'), null);
    assert.match(q(plain, '.kind').textContent, /🔁 Review/);
    // a lesson moment (no video): nothing to watch, and nothing odd printed where the player would be
    const spec = { key: 'starred:饺子', type: 'starred', word: '饺子', moment: { item: 'clip-1', line, en: 'I want dumplings', title: 'Dinner' }, options: ['饺子', '火锅', '米饭', '好看'] };
    const sc = starredCard(app, spec);
    await show(sc, app);
    click(sc.el.querySelectorAll('.opt')[0]);
    assert.equal(q(sc, '.moment-btn'), null);
    assert.ok(!q(sc, '.feedback').textContent.includes('undefined'), q(sc, '.feedback').textContent);
    assert.ok(sc.el.querySelectorAll('.opt')[0].classList.contains('right'));
  });
});

test('video card: 🐢 asks YouTube for a speed it really plays: 0.6×, else the nearest slower one', async () => {
  assert.equal(slowRate(undefined), 0.6, 'nothing listed (yet): ask for 0.6');
  assert.equal(slowRate([0.25, 0.5, 0.6, 0.75, 1, 1.25]), 0.6, 'offered: used as is');
  assert.equal(slowRate([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]), 0.5, 'the usual list: 0.5 (0.6 would be rounded up to 0.75)');
  assert.equal(slowRate([0.75, 1, 1.5]), 0.75, 'nothing slower than 0.6 on offer: the slowest below 1×');
  assert.equal(slowRate([1]), 0.6);
  await withCards(async ({ app }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    const rates = [];
    p.getAvailablePlaybackRates = () => [0.25, 0.5, 0.75, 1, 1.5, 2];
    p.setPlaybackRate = (r) => rates.push(r);
    p.ready();
    card.onKey({ key: 's' });
    assert.deepEqual(rates, [0.5]);
    assert.match(fakeDocument.body.querySelector('.toast')?.textContent || '', /Slower \(0\.5×\)/, 'the message says the speed it really plays');
    card.onKey({ key: 's' });
    assert.deepEqual(rates, [0.5, 1]);
  });
});

test('video card: momentFor gives the line a word is in, so a star can keep it', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ title: 'Street food', subs: [cue(0, 5), cue(5, 9, '你[nǐ] 好[hǎo]', 'Hi')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 6;
    clock.tick(200);
    assert.deepEqual(card.momentFor('好'), { vid: 'abcdefghijk', start: 5, end: 9, line: '你[nǐ] 好[hǎo]', en: 'Hi', title: 'Street food' });
    assert.equal(card.momentFor('吃').start, 0, 'a word not on screen: the line it is in');
    assert.equal(card.momentFor('不在'), null);
  });
});

test('quiz card: a clip gets a "Hear it in the video" control that only loads when tapped', async () => {
  await withCards(async ({ app, clock }) => {
    const info = lookupWord('想');
    const ex = { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'I want to eat', zh: '我想吃' } };
    const spec = { key: 'f:1', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: ex, options: [{ label: 'to want', correct: true }, { label: 'to go', correct: false }], clip: { vid: 'abcdefghijk', start: 10, end: 12.5 } };
    const plain = quizCard(app, { ...spec, clip: undefined });
    assert.equal(q(plain, '.moment'), null, 'no clip, no control');
    const card = quizCard(app, spec);
    const btn = q(card, '.moment-btn');
    assert.ok(btn, 'the control is there');
    assert.match(btn.textContent, /Hear it in the video/);
    assert.equal(btn.tagName, 'BUTTON');
    assert.ok(btn.closest('.no-tap'));
    assert.equal(FakePlayer.all.length, 0, 'nothing is loaded before the tap');
    assert.equal(q(card, '.moment-frame').hidden, true);
    click(btn);
    await flush();
    const p = FakePlayer.last;
    assert.ok(p, 'the player appears on tap');
    assert.equal(q(card, '.moment-frame').hidden, false);
    assert.equal(p.opts.videoId, 'abcdefghijk');
    assert.equal(p.vars.start, 9);
    assert.equal(p.vars.end, 13);
    assert.equal(p.vars.mute, 0, 'sound follows the setting');
    p.ready();
    assert.ok(p.calls.includes('play'));
    p.setState(1);
    clock.tick(200);
    assert.match(q(card, '.moment-note').textContent, /Playing/);
    // the clip ends by itself even if YouTube's end time is late
    p.t = 13.2;
    clock.tick(200);
    assert.equal(p.state, 2);
    assert.match(btn.textContent, /again/);
    // again: reloads the same few seconds
    click(btn);
    assert.ok(p.calls.includes('load:9.6-12.8'), p.calls.join());
    // leaving the card pauses it; destroying it removes the player
    p.setState(1);
    card.deactivate();
    assert.equal(p.state, 2);
    card.destroy();
    assert.ok(p.destroyed);
    assert.equal(q(card, '.moment-frame').hidden, true);
    assert.match(btn.textContent, /Hear it in the video/);
  });
});

test('quiz card: the clip is silent when the sound setting is off, and a failed load says so', async () => {
  await withCards(async ({ app }) => {
    app.state.settings.sound = false;
    const info = lookupWord('想');
    const card = quizCard(app, { key: 'f:2', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'x', zh: '我想吃' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 3, end: 5 } });
    click(q(card, '.moment-btn'));
    await flush();
    assert.equal(FakePlayer.last.vars.mute, 1);
    FakePlayer.last.ready();
    assert.ok(FakePlayer.last.muted);
    // the video was removed: the player says so and the control comes back
    FakePlayer.last.events.onError({ data: 100 });
    assert.match(q(card, '.moment-note').textContent, /can.t be played/);
    assert.equal(q(card, '.moment-frame').hidden, true);
    // offline: the API can't load
    globalThis.window.YT = null;
    click(q(card, '.moment-btn'));
    fakeDocument.head.children.at(-1).onerror();
    await flush();
    assert.match(q(card, '.moment-note').textContent, /connection/);
    // and a bad clip is simply left out
    assert.equal(q(quizCard(app, { key: 'f:3', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('想[xiǎng]'), en: 'x', zh: '想' } }, options: [{ label: 'a', correct: true }], clip: { vid: 'nope', start: 1, end: 2 } }), '.moment'), null);
  });
});

test('quiz card: a browser that refuses sound leaves the clip paused, so the next tap plays it with sound', async () => {
  await withCards(async ({ app, clock }) => {
    const info = lookupWord('想');
    const card = quizCard(app, { key: 'f:4', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'x', zh: '我想吃' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 10, end: 12.5 } });
    click(q(card, '.moment-btn'));
    await flush();
    const p = FakePlayer.last;
    p.soundAllowed = false; // like an iPhone: no sound until you tap inside the video
    p.ready();
    assert.equal(p.state, 5, 'the browser did not start it');
    clock.tick(2600);
    assert.equal(p.calls.filter((c) => c === 'play').length, 1, 'it is not started again muted');
    assert.equal(p.muted, false, 'and the sound stays on');
    assert.equal(p.state, 2, 'it waits, paused');
    assert.match(q(card, '.moment-note').textContent, /Tap the video to play it with sound/);
    // the learner taps the video itself (inside the iframe): it plays, with sound
    p.setState(1);
    assert.match(q(card, '.moment-note').textContent, /^Playing/);
    assert.equal(p.muted, false);
    // "Hear it again" that the browser does not start is explained the same way
    p.loadVideoById = function load(o) { this.calls.push(`load:${o.startSeconds}-${o.endSeconds}`); this.state = 5; };
    click(q(card, '.moment-btn'));
    assert.equal(q(card, '.moment-note').textContent, '');
    clock.tick(2600);
    assert.match(q(card, '.moment-note').textContent, /Tap the video to play it with sound/);
    // leaving the card cancels a stall check that has not fired yet
    click(q(card, '.moment-btn'));
    card.deactivate();
    clock.tick(5000);
    assert.equal(q(card, '.moment-note').textContent, '');
  });
});

test('quiz card: with the sound setting off, a stalled clip just says to tap it', async () => {
  await withCards(async ({ app, clock }) => {
    app.state.settings.sound = false;
    const info = lookupWord('想');
    const card = quizCard(app, { key: 'f:5', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info, example: { item: null, line: { tokens: parseLine('想[xiǎng]'), en: 'x', zh: '想' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 1, end: 3 } });
    click(q(card, '.moment-btn'));
    await flush();
    const p = FakePlayer.last;
    p.playVideo = function stuck() { this.calls.push('play'); this.state = 5; };
    p.ready();
    clock.tick(2600);
    assert.equal(q(card, '.moment-note').textContent, 'Tap the video to play it.');
  });
});

// ═══ review: "Hear it in the video" on the back of the card ═════════════════
test('review card: a word met in a video can replay that moment after you flip, and cleans up with the card', async () => {
  await withCards(async ({ app }) => {
    const clip = { vid: 'abcdefghijk', start: 10, end: 12.5 };
    const plain = reviewCard(app, { key: 'r:0', type: 'review', word: '想' });
    assert.equal(q(plain, '.moment'), null, 'no clip, no control');
    const card = reviewCard(app, { key: 'r:1', type: 'review', word: '想', clip });
    const btn = q(card, '.moment-btn');
    assert.ok(btn, 'the control is on the card');
    assert.ok(btn.closest('.rv-back'), 'on the back, so it does not give the answer away');
    assert.ok(q(card, '.rv-back').hidden, 'hidden until you flip');
    assert.ok(btn.closest('.no-tap'));
    assert.equal(q(card, '.rv-front').querySelector('.moment'), null);
    assert.equal(FakePlayer.all.length, 0, 'nothing loads before a tap');
    click(q(card, '.rv-front'));
    assert.equal(q(card, '.rv-back').hidden, false);
    assert.equal(FakePlayer.all.length, 0, 'flipping does not load the video either');
    click(btn);
    await flush();
    const p = FakePlayer.last;
    assert.ok(p, 'the player appears on tap');
    assert.equal(p.vars.start, 9);
    assert.equal(p.vars.end, 13);
    assert.equal(card.el.classList.contains('graded'), false, 'tapping the clip is not a grade');
    p.ready();
    p.setState(1);
    card.deactivate();
    assert.equal(p.state, 2, 'swiping away pauses it');
    card.destroy();
    assert.ok(p.destroyed, 'the player goes with the card');
    assert.equal(q(card, '.moment-frame').hidden, true);
  });
});

// ═══ failure panel: the same exit as the More menu ══════════════════════════
test('video card: "Watch there" starts at the best bit, like the More menu', async () => {
  await withCards(async ({ app }) => {
    const long = videoCard(app, { type: 'video', video: libVideo({ short: false, dur: 600, subInfo: { l: 'zh', n: 40, win: [100.6, 170] } }) });
    await show(long, app);
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 101 });
    assert.equal(q(long, '.vfail a').attrs.href, 'https://www.youtube.com/watch?v=abcdefghijk&t=100s');
    const short = videoCard(app, { type: 'video', video: libVideo({ id: 'yt:bbbbbbbbbbb', vid: 'bbbbbbbbbbb' }) });
    await show(short, app);
    FakePlayer.last.ready();
    FakePlayer.last.events.onError({ data: 5 });
    assert.equal(q(short, '.vfail a').attrs.href, 'https://www.youtube.com/shorts/bbbbbbbbbbb', 'no window: from the start');
  });
});

// ═══ long subtitle lines, cut to size ═══════════════════════════════════════
/** How long a line is on screen, counted in hanzi (the same way for every line, however it was cut). */
const width = (tokens) => tokens.reduce((n, t) => n + (t.t === 'w' ? [...t.zh].length : [...t.text].reduce((a, c) => a + (/[\u3000-\u303f\uff00-\uffef]/.test(c) ? 1 : 0.5), 0)), 0);
const LONG = '每次[měi cì] 看到[kàn dào] 关于[guān yú] 家人[jiā rén] 的[de] 采访[cǎi fǎng]，我[wǒ] 就[jiù] 控制[kòng zhì] 不住[bú zhù] 地[de] 哭[kū]，真的[zhēn de] 很[hěn] 难过[nán guò]。';

test('subtitles: a long line is shown in parts, cut after a comma, each with its share of the time', () => {
  const line = cue(10, 16, LONG, 'I cry every time');
  const parts = Subs.splitCue(line, 18);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => plainText(p.tokens)), ['每次看到关于家人的采访，', '我就控制不住地哭，真的很难过。'], 'at the comma, not in the middle by count');
  assert.deepEqual([parts[0].start, parts[1].end, parts[0].end === parts[1].start], [10, 16, true]);
  assert.ok(parts[0].end > 12 && parts[0].end < 13.2, `by length: ${parts[0].end}`);
  assert.ok(parts.every((p) => p.en === 'I cry every time'), 'the whole English line under each part');
  assert.deepEqual(parts.map((p) => [p.part, p.parts]), [[0, 2], [1, 2]]);
  const short = cue(0, 3);
  assert.equal(Subs.splitCue(short, 18)[0], short, 'a line that fits is left alone');
  assert.equal(Subs.splitCue(cue(0, 1.5, LONG), 18).length, 1, 'never so fast that it flashes by');
  assert.equal(Subs.splitCue(parts[1], 8)[0], parts[1], 'a part is not cut again');
});

test('subtitles: every line there is, cut for a phone: nothing lost, nothing too long, no part starts with a comma', () => {
  let parts = 0, long = 0, before = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'data/subs'))) {
    if (f === 'index.json') continue;
    for (const [start, end, line, en] of JSON.parse(read(`data/subs/${f}`)).cues || []) {
      const tokens = parseLine(line);
      const out = Subs.splitCue({ start, end, tokens, en }, 18);
      assert.deepEqual(out.flatMap((p) => p.tokens), tokens, `${f} ${start}`);
      assert.deepEqual([out[0].start, out.at(-1).end], [start, end]);
      out.forEach((p, i) => {
        if (!i) return;
        assert.equal(p.start, out[i - 1].end);
        assert.ok(p.tokens[0].t === 'w' || !/^[，。！？；：、,.!?;:]/.test(p.tokens[0].text), `${f} ${start}: a part starts with ${p.tokens[0].text}`);
      });
      parts += out.length;
      if (width(tokens) > 22) before++;
      long += out.filter((p) => width(p.tokens) > 22).length;
    }
  }
  assert.ok(parts > 1000);
  // (Not every one: some lines have far more words than time. New subtitles come in all the time, so no exact number here.)
  assert.ok(long < before / 4, `${long} of ${parts} are still too long for two rows; before cutting ${before} were`);
});

test('subtitles: they arrive cut, a long video keeps its window, and subtitles you pasted are cut too', async () => {
  await withCards(async ({ app }) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({ ok: true, json: async () => (url === 'data/subs/index.json' ? { videos: { lllllllllll: { l: 'zh', n: 40 } } } : { win: [10, 70], cues: [[10, 16, LONG, 'x']] }) });
    try {
      await Subs.refreshSubsIndex();
      const cues = await Subs.loadSubs('lllllllllll');
      assert.equal(cues.length, 2);
      assert.deepEqual(cues.win, [10, 70]);
    } finally { globalThis.fetch = realFetch; }
    const own = [cue(10, 16, LONG, 'x')];
    const card = videoCard(app, { type: 'video', video: libVideo({ custom: true, subs: own }) });
    assert.equal(card.spec.video.subs.length, 2);
    assert.equal(own.length, 1, 'what you saved stays as it was');
  });
});

test('video card: a word in a cut line keeps the time of its own part, and playing it leaves a little room', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo({ subs: [cue(5, 9), ...Subs.splitCue(cue(10, 16, LONG, 'I cry'), 18)] }) });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    const cut = card.spec.video.subs[2].start;
    p.t = cut + 1;
    clock.tick(200);
    const m = card.momentFor('控制');
    assert.deepEqual([m.start, m.end], [cut, 16], 'the part it is in, not the whole line');
    assert.ok(Stars.sameMoment(m, card.momentAt(2)));
    assert.deepEqual(card.lineMoment(-1), card.momentAt(1));
    assert.equal(card.momentAt(3), null, 'past the end');
    assert.equal(card.lineIndex(m), 2);
    assert.equal(card.lineIndex({ vid: 'abcdefghijk', start: 10, end: 16 }), 1, 'starred before lines were cut: where it starts');
    assert.equal(card.lineIndex({ vid: 'otherotherr', start: 10, end: 16 }), -1);
    p.calls.length = 0;
    card.playLine(2);
    assert.deepEqual(p.calls, [`seek:${cut - 0.4}`, 'play'], 'inside a line the times are an estimate: start a bit earlier');
    p.t = cut - 0.3;
    clock.tick(200);
    assert.match(q(card, '.vsubs').textContent, /控/, 'the line you asked for shows at once, not the one before it');
  });
});

test('video card: a finger on the subtitles keeps the line; let go and it moves on; it can\'t get stuck', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo({ subs: [cue(0, 5), cue(5, 9, '你[nǐ] 好[hǎo]', 'Hi')] }) });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 4.9;
    clock.tick(200);
    card.holdLine(true);
    p.t = 6;
    clock.tick(1000);
    assert.ok(q(card, '.vsubs .w')._tok.zh === '我', 'still there under the finger');
    assert.equal(card.momentFor('想').start, 0);
    card.holdLine(false);
    assert.equal(q(card, '.vsubs .w')._tok.zh, '我', 'the click comes just after letting go');
    clock.tick(100);
    assert.equal(q(card, '.vsubs .w')._tok.zh, '你');
    card.holdLine(true); // and a "let go" that never comes
    p.t = 1;
    clock.tick(5000);
    assert.equal(q(card, '.vsubs .w')._tok.zh, '我');
  });
});

// ═══ the word sheet ═════════════════════════════════════════════════════════
const openSheet = () => fakeDocument.body.querySelectorAll('.sheet-back').filter((b) => !b.classList.contains('under')).at(-1);
const inSheet = (sel) => openSheet()?.querySelector(sel);
const button = (text) => openSheet().querySelectorAll('button').find((b) => b.textContent.includes(text));
/** The full dictionary, with just these words: { 预测: ['yù cè', 'to forecast'] }. words = null: it isn't on this device. */
async function withDictionary(words, fn) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (!words) return { ok: false };
    if (!String(url).startsWith('data/cedict/')) return { ok: false };
    return { ok: true, json: async () => Object.fromEntries(Object.entries(words).map(([zh, e]) => [zh, [e]])) };
  };
  try { await fn(); } finally { globalThis.fetch = realFetch; }
}
const settle = async () => { for (let i = 0; i < 12; i++) await flush(); };

test('word sheet: the line you tapped is there, every word in it opens, and the video carries on once', async () => {
  await withCards(async ({ app, clock }) => {
    const video = libVideo({ subInfo: { l: 'en', n: 30 }, subs: [cue(0, 4, '你[nǐ] 好[hǎo]', 'Hi'), cue(5, 9, '我[wǒ] 想[xiǎng] 吃[chī]', 'I want to eat')] });
    const card = videoCard(app, { type: 'video', video });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 6;
    clock.tick(200);
    const looked = [];
    click(q(card, '.vsubs .w')); // pauses (the feed then opens the sheet)
    Sheet.openWord(app, card.spec.video.subs[1].tokens[1], { onLookup: (zh) => looked.push(zh), moment: card.momentFor('想') });
    assert.equal(inSheet('.ws-line .zh-line').textContent, '我wǒ想xiǎng吃chī');
    await flush();
    assert.deepEqual(openSheet().querySelectorAll('.ws-line .focus').map((w) => w._tok.zh), ['想']);
    assert.equal(inSheet('.ws-line .en-line').textContent, 'I want to eat');
    click(openSheet().querySelectorAll('.ws-line .w')[2]); // 吃
    assert.match(openSheet().querySelector('.sheet-panel').attrs['aria-label'], /吃/);
    assert.equal(inSheet('.ws-line .en-line').textContent, 'I want to eat', 'the same line');
    assert.deepEqual(looked, ['想', '吃'], 'it counts as a look-up, like in the video');
    // the line before, played, on an English video too
    click(button('Before'));
    assert.equal(inSheet('.ws-line .en-line').textContent, 'Hi');
    assert.equal(button('Before').attrs.disabled, '', 'nothing before the first line');
    p.calls.length = 0;
    click(button('Play this line'));
    assert.deepEqual(p.calls, ['seek:0', 'play']);
    p.t = 4.3;
    clock.tick(200);
    assert.equal(p.calls.at(-1), 'pause', 'one line, then it waits again');
    p.calls.length = 0;
    click(openSheet().querySelectorAll('.ws-line .w')[0]); // 你, from the line before
    clock.tick(300);
    assert.equal(fakeDocument.body.querySelectorAll('.sheet-back').length, 1, 'only one sheet at a time');
    assert.deepEqual(p.calls, []);
    closeSheets();
    clock.tick(300);
    await flush();
    assert.deepEqual(p.calls, ['play'], 'carries on, once');
    // opened from a list, without a line: no empty panel
    Sheet.openWord(app, '想', { noLookup: true });
    assert.equal(inSheet('.ws-line'), null);
    assert.ok(inSheet('.ws-example'), 'then an example shows right away');
  });
});

test('word sheet: a lesson line can be played and stepped through too', async () => {
  await withCards(async ({ app }) => {
    const { items } = await import('../../js/content.js');
    const item = items.find((i) => i.lines?.length > 2);
    const w = item.lines[1].tokens.find((t) => t.t === 'w' && !t.name);
    Sheet.openWord(app, w, { itemId: item.id, moment: { item: item.id, line: Stars.lineOf(item.lines[1].tokens), en: item.lines[1].en, title: item.en } });
    app.tts.said.length = 0;
    click(button('Play this line'));
    assert.deepEqual(app.tts.said, [item.lines[1].zh]);
    click(button('After'));
    click(button('Play this line'));
    assert.equal(app.tts.said[1], item.lines[2].zh);
  });
});

test('word sheet: a tapped word is noted with its line at once, and with its meaning when that arrives', async () => {
  await withCards(async ({ app }) => {
    const moment = { vid: 'abcdefghijk', start: 5, end: 9, line: '预测[yù cè] 天气[tiān qì]', en: 'to forecast the weather', title: 'T' };
    await withDictionary({ 预测: ['yù cè', 'to forecast; to predict'], 某: ['mǒu', 'some; a certain'], 些人: ['xiē rén', 'some people'] }, async () => {
      Sheet.openWord(app, parseLine(moment.line)[0], { moment });
      assert.equal(app.state.lex['预测'].m.line, moment.line);
      assert.equal(app.state.lex['预测'].g, '');
      await settle();
      assert.equal(app.state.lex['预测'].g, 'to forecast; to predict');
      assert.equal(app.state.lex['预测'].py, 'yù cè');
      assert.ok(app.state.lex['预测'].m, 'the line is still there');
      // a word the subtitles joined up: the meanings of its pieces
      Sheet.openWord(app, parseLine('某些人[mǒu xiē rén]')[0]);
      await settle();
      assert.ok(inSheet('.ws-parts'));
      assert.equal(app.state.lex['某些人'].g, 'some + some people');
    });
  });
});

test('word sheet: a word in no dictionary never comes up for review, unless you want it to', async () => {
  await withCards(async ({ app }) => {
    const st = app.state;
    await withDictionary({}, async () => {
      Sheet.openWord(app, parseLine('嗡嘛呢[wēng má ní]')[0]);
      assert.equal(Know.status(st, '嗡嘛呢'), Know.LEARNING);
      await settle();
      assert.equal(Know.status(st, '嗡嘛呢'), Know.IGNORED);
      assert.match(inSheet('.ws-gloss').textContent, /won't come up in your reviews/);
      // you said you want it before the answer came
      Sheet.openWord(app, parseLine('嗡嘛嘛[wēng má má]')[0]);
      click(button('Learning'));
      await settle();
      assert.equal(Know.status(st, '嗡嘛嘛'), Know.LEARNING);
      // starred
      Sheet.openWord(app, parseLine('嗡嗡嘛[wēng wēng má]')[0]);
      click(inSheet('.ws-star'));
      await settle();
      assert.equal(Know.status(st, '嗡嗡嘛'), Know.LEARNING);
      // one you were learning already
      Know.setStatus(st, '嘛嘛嗡', Know.LEARNING);
      Sheet.openWord(app, parseLine('嘛嘛嗡[má má wēng]')[0]);
      await settle();
      assert.equal(Know.status(st, '嘛嘛嗡'), Know.LEARNING);
    });
  });
});

test('starring with a long press looks the meaning up too, so the word can be asked later', async () => {
  await withCards(async ({ app }) => {
    await withDictionary({ 惊讶: ['jīng yà', 'amazed; astonished'] }, async () => {
      Sheet.starWord(app, '惊讶', { py: 'jīng yà', moment: { vid: 'abcdefghijk', start: 1, end: 3, line: '惊讶[jīng yà]', en: 'Amazed' } });
      await settle();
      assert.equal(app.state.lex['惊讶'].g, 'amazed; astonished');
      assert.equal(app.state.starred['惊讶'].g, 'amazed; astonished');
      assert.equal(app.state.starred['惊讶'].m.length, 1);
    });
  });
});

test('word sheet: "where you starred it" leaves out the line already shown, and plays the others where they are', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo({ subs: [cue(0, 4), cue(5, 9, '想[xiǎng] 家[jiā]', 'homesick')] }) });
    await show(card, app);
    FakePlayer.last.ready();
    FakePlayer.last.t = 1;
    clock.tick(200);
    Stars.star(app.state, '想', { moment: { vid: 'zzzzzzzzzzz', start: 1, end: 3, line: '想[xiǎng]', en: 'Think', title: 'Other' } });
    Stars.star(app.state, '想', { moment: card.momentAt(1) });
    Stars.star(app.state, '想', { moment: card.momentAt(0) });
    Sheet.openWord(app, card.spec.video.subs[0].tokens[1], { moment: card.momentAt(0) });
    const rows = openSheet().querySelectorAll('.ws-moment');
    assert.deepEqual(rows.map((r) => r.querySelector('.ws-moment-en').textContent), ['homesick', 'Think']);
    FakePlayer.last.calls.length = 0;
    click(rows[0].querySelectorAll('button').find((b) => /Hear it here/.test(b.textContent)));
    assert.deepEqual(FakePlayer.last.calls, ['seek:4.85', 'play'], 'that line, not the first one with the word');
    assert.ok(rows[1].querySelector('.moment-btn'), 'another video gets its own small player');
  });
});

test('momentOfLine: the line, its English and its lesson, wherever the line is drawn', async () => {
  await withCards(async ({ app }) => {
    const draw = () => renderLine(parseLine('我[wǒ] 想[xiǎng]'), app).el;
    const en = (t) => h('span.en-line', t);
    const word = (box) => box.querySelectorAll('.w')[1];
    assert.deepEqual(Sheet.momentOfLine(word(h('div', draw(), en('I want'))), { id: 'clip-1', en: 'Dinner' }), { item: 'clip-1', line: '我[wǒ] 想[xiǎng]', en: 'I want', title: 'Dinner' });
    assert.equal(Sheet.momentOfLine(word(h('div', h('div', draw()), h('div', 'py'), en('One up')))).en, 'One up', 'a transcript: the line has a box of its own');
    assert.equal(Sheet.momentOfLine(word(h('div', h('div', draw()), h('div', draw(), en('Not mine'))))).en, '', 'never another line\'s English');
    const known = draw();
    known._moment = { vid: 'abcdefghijk', start: 1, end: 2, line: 'x' };
    assert.equal(Sheet.momentOfLine(word(h('div', known))).vid, 'abcdefghijk');
    assert.equal(Sheet.momentOfLine(h('span.w', '想')), null);
  });
});

// ═══ all lines of a video ═══════════════════════════════════════════════════
const threeLines = () => [cue(0, 4, '你[nǐ] 好[hǎo]', 'Hi'), ...Subs.splitCue(cue(10, 16, LONG, 'I cry'), 18), cue(20, 23)];

test('all lines: follows the video, a cut line is one row, and a tap goes there', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo({ subs: threeLines() }) });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    const list = Lines.videoTranscript(app, card);
    assert.equal(card.seenWords.size, 0, 'words that are only in the list were not on screen');
    const rows = list.el.querySelectorAll('.vtr-row');
    assert.equal(rows.length, 3);
    assert.equal(rows[1].querySelectorAll('.zh-line').length, 2, 'both parts');
    assert.equal(rows[1].querySelectorAll('.en-line').length, 1);
    const at = (t) => { p.t = t; clock.tick(200); return rows.findIndex((r) => r.classList.contains('current')); };
    assert.equal(at(1), 0);
    assert.equal(at(11), 1);
    assert.equal(at(15), 1, 'the second part is the same row');
    assert.equal(at(21), 2);
    assert.deepEqual(list.el.scrolls.map((x) => x.behavior), ['auto', 'smooth', 'smooth'], 'each new row is brought into view, the first one at once');
    fire(rows[0], 'click', {});
    assert.equal(p.calls.at(-2), 'seek:0');
    // you scroll the list yourself: it stays where you put it
    for (const fn of list.el.listeners.wheel) fn({});
    const n = list.el.scrolls.length;
    clock.tick(1000);
    at(21);
    assert.equal(list.el.scrolls.length, n);
    // a word: pause, and the sheet with that line
    click(rows[1].querySelectorAll('.w').find((w) => w._tok.zh === '控制'));
    assert.equal(p.state, 2);
    assert.match(inSheet('.ws-line').textContent, /控/);
    assert.equal(card.signals.lookups, 1);
    assert.ok(card.looked.has('控制'));
    // switching pinyin off redraws it
    app.state.settings.vidPinyin = 'off';
    app.bus.dispatchEvent(new Event('look-changed'));
    assert.ok(list.el.querySelector('.zh-line')._classes.has('py-off'));
    list.destroy();
    assert.equal(card.onLine, undefined);
  });
});

test('all lines on the phone: in a sheet, the video waits, a tap plays only that line, a word opens on top', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo({ subs: threeLines() }) });
    await show(card, app);
    const p = FakePlayer.last;
    p.ready();
    p.t = 1;
    clock.tick(200);
    Lines.openTranscript(app, card);
    await flush();
    assert.equal(p.state, 2, 'the video waits');
    const rows = openSheet().querySelectorAll('.vtr-row');
    assert.ok(rows[0].classList.contains('current'), 'opens where the video is');
    click(rows[1]);
    assert.equal(p.state, 1);
    p.t = 15.9;
    clock.tick(200);
    assert.equal(p.state, 1, 'both parts of the line');
    p.t = 16.3;
    clock.tick(200);
    assert.equal(p.state, 2);
    click(rows[0].querySelector('.w'));
    assert.match(openSheet().querySelector('.sheet-panel').attrs['aria-label'], /Word: 你/);
    click(inSheet('.sheet-x'));
    clock.tick(300);
    await flush();
    assert.ok(inSheet('.vtr'), 'the list is still there');
    assert.equal(p.state, 2);
    click(inSheet('.sheet-x'));
    clock.tick(300);
    await flush();
    assert.equal(p.state, 1, 'now the video carries on');
    assert.equal(card.onLine, undefined);
  });
});

test('side panel: filled once you stay on the card, also when the subtitles come late, with the words that are new to you', async () => {
  await withCards(async ({ app, clock }) => {
    const realFetch = globalThis.fetch;
    let answer = null;
    globalThis.fetch = (url) => (url === 'data/subs/index.json' ? Promise.resolve({ ok: true, json: async () => ({ videos: { sssssssssss: { l: 'zh', n: 40 } } }) })
      : url === 'data/subs/sssssssssss.json' ? new Promise((r) => { answer = r; }) : Promise.resolve({ ok: false }));
    try {
      await Subs.refreshSubsIndex();
      const card = videoCard(app, { type: 'video', video: libVideo({ vid: 'sssssssssss', id: 'yt:sssssssssss', subs: null, subInfo: Subs.subsInfo('sssssssssss') }) });
      await show(card, app);
      const side = Lines.sideTranscript(app, card);
      clock.tick(400);
      await flush();
      assert.equal(side.el.querySelector('.vtr'), null, 'nothing to show yet');
      answer({ ok: true, json: async () => ({ cues: [[0, 4, '你[nǐ] 好[hǎo]', 'Hi'], [4, 8, '努力[nǔ lì] 练习[liàn xí]', 'Practise hard']] }) });
      await settle();
      assert.equal(side.el.querySelectorAll('.vtr-row').length, 2);
      assert.ok(card.onLine);
      const gone = Lines.sideTranscript(app, card);
      gone.destroy(); // swiped on before it settled
      clock.tick(400);
      await flush();
      assert.equal(gone.el.querySelector('.vtr'), null);
      side.destroy();
      assert.equal(card.onLine, undefined);
    } finally { globalThis.fetch = realFetch; }
    // which words: unknown ones, HSK words first when there are too many, in the order they come
    const st = app.state;
    st.profile.level = 2;
    Know.setStatus(st, '练习', Know.LEARNING);
    const cues = [cue(0, 2, '你[nǐ] 蘑菇[mó gu] 沃尔玛[Wò ěr mǎ|@Walmart]'), cue(2, 4, '练习[liàn xí] 蚂蚁[mǎ yǐ] 努力[nǔ lì] 蚂蚁[mǎ yǐ]')];
    assert.deepEqual(Lines.newWords(st, cues).map((w) => w.tok.zh), ['蘑菇', '蚂蚁', '努力'], 'not 你 (known), a name, or a word you are learning');
    assert.deepEqual(Lines.newWords(st, cues, 2).map((w) => w.tok.zh), ['蚂蚁', '努力'], 'an HSK word, and the one said twice');
  });
});

// ═══ sheets and the phone's Back button ═════════════════════════════════════
test('sheets: Back closes a sheet and stays on the page; closing it any other way leaves no trace', async () => {
  await withCards(async ({ clock }) => {
    watchBack();
    const count = () => fakeDocument.body.querySelectorAll('.sheet-back').length;
    const H = fakeHistory;
    location.hash = '#/words';
    clock.tick(10);
    let closed = 0;
    sheet(h('p', 'one'), { onClose: () => { closed++; } });
    assert.equal(H.at, 2);
    H.back();
    clock.tick(300);
    assert.deepEqual([closed, count(), location.hash, H.at], [1, 0, '#/words', 1]);
    // ×, then the next sheet: the entry is taken off, so Back is never one press short
    const s = sheet(h('p', 'two'));
    s.close();
    clock.tick(300);
    assert.equal(H.at, 1);
    // one sheet replaces another: still one entry
    sheet(h('p', 'three'));
    sheet(h('p', 'four'));
    clock.tick(300);
    assert.deepEqual([H.at, count()], [2, 1]);
    // close and open in one go (search → word)
    closeSheets();
    sheet(h('p', 'five'));
    clock.tick(300);
    assert.deepEqual([H.at, count()], [2, 1], 'the new sheet is not swept away');
    // a link in the sheet
    location.hash = '#/settings';
    clock.tick(300);
    assert.deepEqual([location.hash, count()], ['#/settings', 0], 'the link wins');
    H.back();
    clock.tick(300);
    assert.deepEqual([location.hash, H.at], ['#/words', 1], 'back on the page itself, not on its closed sheet');
  });
});

test('sheets: a list stays under the word sheet opened from it, and comes back', async () => {
  await withCards(async ({ clock }) => {
    const list = h('div.transcript', h('span.w', '想'));
    sheet(list, { label: 'Transcript' });
    keepSheetOf(list.querySelector('.w'));
    sheet(h('p', 'word'), { label: 'Word' });
    sheet(h('p', 'word 2'), { label: 'Word 2' });
    clock.tick(300);
    const labels = () => fakeDocument.body.querySelectorAll('.sheet-back').map((b) => b.querySelector('.sheet-panel').attrs['aria-label'] + (b.classList.contains('under') ? ' (under)' : ''));
    assert.deepEqual(labels(), ['Transcript (under)', 'Word 2']);
    fakeHistory.back();
    clock.tick(300);
    assert.deepEqual(labels(), ['Transcript']);
    fakeHistory.back();
    clock.tick(300);
    assert.deepEqual(labels(), []);
  });
});

// ═══ setup, first paint, colours ════════════════════════════════════════════
test('setup: how subtitles look applies to videos too; left alone, videos keep pinyin over every word', async () => {
  await withCards(async ({ app, clock }) => {
    const root = h('div');
    const steps = () => { for (const t of ['Get started', 'Next', 'Skip check', 'Next']) click(root.querySelectorAll('button').find((b) => b.textContent === t)); clock.tick(50); };
    const pick = (group, label) => click(root.querySelectorAll('.seg').find((g) => g.attrs['aria-label'].startsWith(group)).querySelectorAll('button').find((b) => b.textContent === label));
    renderOnboarding(app, root, () => {});
    steps();
    const s = app.state.settings;
    assert.deepEqual([s.pinyin, s.vidPinyin, s.english, s.vidEnglish], ['smart', 'all', 'delay', 'show']);
    pick('Pinyin', 'Off');
    pick('English', 'Tap to reveal');
    assert.deepEqual([s.pinyin, s.vidPinyin, s.english, s.vidEnglish], ['off', 'off', 'blur', 'blur']);
    pick('English', 'After each line');
    assert.deepEqual([s.english, s.vidEnglish], ['delay', 'show'], 'a video has no "after each line"');
  });
});

test('setup: the next level of the word check starts at its heading, at the top', async () => {
  await withCards(async ({ app, clock }) => {
    const root = h('div');
    renderOnboarding(app, root, () => {});
    for (const t of ['Get started', 'Next']) click(root.querySelectorAll('button').find((b) => b.textContent === t));
    clock.tick(50);
    root.scrollTop = 300;
    const next = root.querySelectorAll('button').find((b) => b.textContent === 'Next level');
    next.focus();
    click(next);
    clock.tick(50);
    assert.equal(root.scrollTop, 0);
    assert.equal(fakeDocument.activeElement.textContent, 'Quick check · HSK 2');
  });
});

test('first paint: nothing from another server holds the page back', () => {
  for (const [tag] of read('index.html').matchAll(/<link rel="stylesheet"[^>]*>/g)) {
    if (/href="https?:/.test(tag)) assert.match(tag, /media="print" onload="this\.media='all'"/, tag);
  }
});

test('css: subtitles over a video are readable over anything, in both themes', () => {
  const css = read('css/app.css');
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`))[1];
  const video = rule('.card.type-video');
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = (rgb) => { const f = (x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const box = Number(rule('.vsubs.over').match(/background: rgba\(0, 0, 0, ([\d.]+)\)/)[1]);
  const overWhite = [1 - box, 1 - box, 1 - box];
  for (const name of ['--t1', '--t2', '--t3', '--t4', '--t5', '--text', '--muted']) {
    const colour = video.match(new RegExp(`${name}: (#[0-9a-f]{6})`))?.[1];
    assert.ok(colour, `${name} is set for videos (else the light theme's dark one is used)`);
    assert.ok(ratio(hex(colour), overWhite) >= 4.5, `${name} ${colour}: ${ratio(hex(colour), overWhite).toFixed(2)}`);
  }
  // …and coloured text on light pages
  const light = rule(':root[data-theme="light"]');
  for (const name of ['--good-ink', '--warn-ink', '--bad-ink', '--blue-ink', '--star-ink', '--t1', '--t2', '--t3', '--t4', '--t5']) {
    const colour = light.match(new RegExp(`${name}: (#[0-9a-f]{6})`))[1];
    assert.ok(ratio(hex(colour), hex('#eef0f6')) >= 4.5, `${name} ${colour}`);
  }
  assert.equal(css.split('--good-ink: #15703a').length, 3, 'the same for "Auto" in a light phone');
});

test('css variables in a card\'s inline style reach the page (the colours of its topic)', () => {
  const el = h('div', { style: { '--c1': '#ff7a45', width: '10px' } });
  const set = [];
  const real = fakeDocument.createElement;
  fakeDocument.createElement = (tag) => { const e = real(tag); e.style = { setProperty: (k, v) => set.push([k, v]) }; return e; };
  try { h('div', { style: { '--c1': '#ff7a45', width: '10px' } }); } finally { fakeDocument.createElement = real; }
  assert.deepEqual(set, [['--c1', '#ff7a45']], 'a real browser ignores style["--c1"] = …');
  assert.equal(el.style.width, '10px');
});

test('lessons: a word you tap stops the story, which carries on with that line when the sheet closes', async () => {
  await withCards(async ({ app, clock }) => {
    const said = [];
    let current = null;
    app.tts = {
      ready: Promise.resolve(), canSpeak: () => true, estimate: () => 1000,
      speak(text) { current?.cancel(); said.push(text); let done; const promise = new Promise((r) => { done = r; }); current = { cancel: () => done('canceled'), end: () => done('done') }; return { promise, cancel: current.cancel }; },
      cancel() { current?.cancel(); },
    };
    const lines = ['一', '二', '三'].map((zh) => ({ data: { zh }, charMap: [], el: h('div') }));
    const player = new LinePlayer(app, lines, { gap: 0 });
    const next = async () => { await settle(); clock.tick(5); await settle(); };
    player.play(0);
    await settle();
    current.end();
    await next();
    assert.deepEqual(said, ['一', '二']);
    sheet(h('p', 'word'));
    app.tts.speak('词'); // the word sheet says its word
    await next();
    clock.tick(3000);
    await settle();
    assert.deepEqual(said, ['一', '二', '词'], 'the story doesn\'t talk over it');
    assert.equal(player.playing, false);
    closeSheets();
    clock.tick(300);
    await settle();
    assert.deepEqual(said, ['一', '二', '词', '二']);
    player.stop();
    // swiped away while the sheet was open: it stays quiet
    player.play(2);
    await settle();
    sheet(h('p', 'word'));
    app.tts.speak('词');
    await next();
    player.stop();
    closeSheets();
    clock.tick(300);
    await settle();
    assert.equal(said.at(-1), '词');
  });
});

// ═══ what happens on screen while you are doing something else ══════════════
/** A voice the test drives: what was said, and end() finishes the newest one. */
function handTts() {
  let current = null;
  const tts = {
    said: [],
    ready: Promise.resolve(), canSpeak: () => true, estimate: () => 1000,
    speak(text) {
      current?.cancel();
      tts.said.push(text);
      let done;
      const promise = new Promise((r) => { done = r; });
      current = { canceled: false, cancel() { this.canceled = true; done('canceled'); }, end: () => done('done') };
      tts.current = current;
      return { promise, cancel: current.cancel.bind(current) };
    },
    cancel() { current?.cancel(); },
  };
  return tts;
}
const storyLines = () => ['一', '二', '三'].map((zh) => ({ data: { zh }, charMap: [], el: h('div') }));

test('lessons: a word tapped in the pause between two lines stops the story there too', async () => {
  await withCards(async ({ app, clock }) => {
    const tts = app.tts = handTts();
    const player = new LinePlayer(app, storyLines(), { gap: 380 });
    player.play(0);
    await settle();
    tts.current.end(); // the line is said: now the pause
    await settle();
    sheet(h('p', 'word'));
    tts.speak('词'); // the word sheet says its word
    clock.tick(1000);
    await settle();
    assert.deepEqual(tts.said, ['一', '词'], 'the story neither talks over the sheet nor cuts the word off');
    assert.equal(tts.current.canceled, false);
    assert.equal(player.playing, false);
    closeSheets();
    clock.tick(300);
    await settle();
    assert.deepEqual(tts.said, ['一', '词', '二'], 'it carries on with the next line');
    player.stop();
    // and a story that is about to start while a sheet is up waits for it
    sheet(h('p', 'word'));
    player.play(2);
    await settle();
    assert.equal(tts.said.length, 3);
    closeSheets();
    clock.tick(300);
    await settle();
    assert.equal(tts.said.at(-1), '三');
    player.stop();
  });
});

test('quiz card: swiped away while the clip loads, it does not start talking over the next card', async () => {
  await withCards(async ({ app }) => {
    const card = quizCard(app, { key: 'f:9', type: 'quiz', qtype: 'context', skill: 'vocab', word: '想', info: lookupWord('想'), example: { item: null, line: { tokens: parseLine('我[wǒ] 想[xiǎng] 吃[chī]'), en: 'x', zh: '我想吃' } }, options: [{ label: 'to want', correct: true }], clip: { vid: 'abcdefghijk', start: 10, end: 12.5 } });
    click(q(card, '.moment-btn'));
    await flush();
    const p = FakePlayer.last;
    assert.equal(p.vars.autoplay, 0, 'YouTube must not start it on its own');
    card.deactivate(); // swiped on before the player was ready
    p.ready();
    assert.deepEqual(p.calls.filter((c) => c === 'play'), []);
    assert.equal(q(card, '.moment-note').textContent, '');
    // back again: the same player plays
    const orders = (player) => player.calls.filter((c) => c !== 'pause'); // (leaving asks for a pause)
    click(q(card, '.moment-btn'));
    assert.deepEqual(orders(p), ['load:9.6-12.8']);
    // tapped again while a new player is still loading: it waits for it instead of giving orders too early
    card.destroy();
    click(q(card, '.moment-btn'));
    await flush();
    const p2 = FakePlayer.last;
    assert.notEqual(p2, p);
    card.deactivate();
    click(q(card, '.moment-btn'));
    assert.deepEqual(orders(p2), []);
    p2.ready();
    assert.deepEqual(orders(p2), ['play']);
  });
});

test('all lines: subtitles that did not load say so and can be tried again from the list', async () => {
  await withCards(async ({ app, clock }) => {
    const realFetch = globalThis.fetch;
    let broken = true;
    let release = null;
    globalThis.fetch = async (url) => {
      if (url === 'data/subs/index.json') return { ok: true, json: async () => ({ videos: { fffffffffff: { l: 'zh', n: 30 } } }) };
      if (url !== 'data/subs/fffffffffff.json') return { ok: false };
      if (release === null) await new Promise((r) => { release = r; }); // the first answer takes a while
      if (broken) throw new Error('offline');
      return { ok: true, json: async () => ({ cues: [[0, 4, '你[nǐ] 好[hǎo]', 'Hello']] }) };
    };
    try {
      await Subs.refreshSubsIndex();
      const video = libVideo({ vid: 'fffffffffff', id: 'yt:fffffffffff', subs: null, subInfo: Subs.subsInfo('fffffffffff') });
      const card = videoCard(app, { type: 'video', video });
      await show(card, app);
      Lines.openTranscript(app, card);
      await settle();
      assert.match(openSheet().textContent, /Loading the lines/);
      release(); // and fails, with the list already waiting
      await settle();
      assert.doesNotMatch(openSheet().textContent, /Loading the lines/);
      assert.match(button('try again').textContent, /Subtitles didn't load/);
      // the list opened after the failure says so at once, and a second failure offers it again
      click(inSheet('.sheet-x'));
      clock.tick(300);
      Lines.openTranscript(app, card);
      await settle();
      click(button('try again'));
      await settle();
      assert.ok(button('try again'), 'failed again');
      broken = false;
      click(button('try again'));
      await settle();
      assert.equal(openSheet().querySelectorAll('.vtr-row').length, 1);
      assert.equal(button('try again'), undefined);
    } finally { globalThis.fetch = realFetch; }
  });
});

test('lessons: after you leave the feed a slang or character card reads nothing more', async () => {
  const { slangCard, hanziCard } = await import('../../js/cards/lesson.js');
  const { items } = await import('../../js/content.js');
  for (const [make, type] of [[slangCard, 'slang'], [hanziCard, 'hanzi']]) {
    await withCards(async ({ app, clock }) => {
      const tts = app.tts = handTts();
      const item = items.find((i) => i.type === type);
      const card = make(app, { type, item });
      card.el.classList.add('active'); // the feed does this, and leaving for another page keeps it
      const arrive = async () => { card.activate(); await settle(); };
      const leave = async () => { card.deactivate(); clock.tick(1000); await settle(); };
      // left while the headword is being said
      await arrive();
      const head = tts.current;
      await leave();
      assert.equal(head.canceled, true, `${type}: the headword stops`);
      assert.equal(tts.said.length, 1, `${type}: no examples on the other page`);
      // left just after it, before the first example
      await arrive();
      tts.current.end();
      await settle();
      await leave();
      assert.equal(tts.said.length, 2, `${type}: no examples on the other page`);
      // and on the card, the headword then the first example
      await arrive();
      tts.current.end();
      await settle();
      clock.tick(500);
      await settle();
      assert.equal(tts.said.at(-1), item.lines[0].zh);
      card.deactivate();
    });
  }
});

test('cards that speak a moment after they arrive: not once you have left, for the next card or another page', async () => {
  const { listenCard } = await import('../../js/cards/drills.js');
  const { toneCard } = await import('../../js/cards/interactive.js');
  const { speakCard } = await import('../../js/cards/speak.js');
  const { pictureCard } = await import('../../js/cards/picture.js');
  const { items } = await import('../../js/content.js');
  const item = items.find((i) => i.lines?.length > 1);
  const line = item.lines[0];
  const options = [{ label: 'a', correct: true }, { label: 'b', correct: false }];
  const cases = {
    listen: [listenCard, { type: 'listen', item, line, options, rate: 1 }],
    quiz: [quizCard, { key: 'q', type: 'quiz', qtype: 'listen', skill: 'listening', word: '想', info: lookupWord('想'), options }],
    tone: [toneCard, { type: 'tone', word: '想', info: lookupWord('想'), options: [{ label: '3', correct: true }, { label: '4', correct: false }] }],
    speak: [speakCard, { type: 'speak', item, line }],
    picture: [pictureCard, { type: 'picture', word: '想' }],
  };
  for (const [name, [make, spec]] of Object.entries(cases)) {
    await withCards(async ({ app, clock }) => {
      const card = make(app, spec);
      card.el.classList.add('active'); // the feed does this, and leaving for another page keeps it
      card.activate();
      clock.tick(100);
      card.deactivate();
      clock.tick(3000);
      await settle();
      assert.deepEqual(app.tts.said, [], `${name}: silent on the other page`);
      card.activate();
      clock.tick(3000);
      await settle();
      assert.ok(app.tts.said.length >= 1, `${name}: speaks when you are back on it`);
      card.deactivate();
      card.destroy();
    });
  }
});

test('video card: "Look up" while it is still loading: it waits behind the search, and starts when that closes', async () => {
  await withCards(async ({ app, clock }) => {
    const card = videoCard(app, { type: 'video', video: libVideo() });
    await show(card, app);
    const p = FakePlayer.last;
    card.holdForSheet(); // what the Look up button does first
    sheet(h('p', 'search'), { label: 'Look up' });
    await flush();
    p.ready();
    clock.tick(2500);
    assert.deepEqual(p.calls.filter((c) => c === 'play'), [], 'silent behind the search');
    closeSheets();
    clock.tick(300);
    await flush();
    assert.deepEqual(p.calls.filter((c) => c === 'play'), ['play']);
    card.deactivate();
  });
});

test('word sheet: a button that redraws the sheet keeps the focus', async () => {
  await withCards(async ({ app }) => {
    const { items } = await import('../../js/content.js');
    const item = items.find((i) => i.lines?.length > 2);
    const w = item.lines[1].tokens.find((t) => t.t === 'w' && !t.name);
    Sheet.openWord(app, w, { itemId: item.id, moment: { item: item.id, line: Stars.lineOf(item.lines[1].tokens), en: item.lines[1].en, title: item.en } });
    await settle();
    const press = (find) => {
      const b = find();
      b.focus();
      click(b);
      assert.notEqual(find(), b, 'the sheet was redrawn');
    };
    const focused = () => fakeDocument.activeElement;
    for (const find of [() => button('After'), () => button('I know it'), () => button('Learning'), () => button('Ignore'), () => inSheet('.ws-star')]) {
      press(find);
      assert.equal(focused(), find(), `focus stays on ${find().textContent}`);
    }
    // "Before" at the first line has nothing to do any more: the focus stays in the sheet, on Play
    press(() => button('Before'));
    press(() => button('Before'));
    assert.equal(button('Before').attrs.disabled, '');
    assert.equal(focused(), button('Play this line'));
    // unstar, then Undo: the Undo button goes away, the focus stays in the sheet
    press(() => inSheet('.ws-star'));
    const undo = button('Undo');
    undo.focus();
    click(undo);
    assert.equal(button('Undo'), undefined);
    assert.equal(focused(), inSheet('.ws-star'));
    // nothing had the focus (a tap on a phone): the redraw does not take it
    fakeDocument.body.focus();
    click(button('Learning'));
    assert.equal(focused(), fakeDocument.body);
  });
});

test('css: on a phone held sideways every rail button is on screen (six on a story with speaking practice)', () => {
  const css = read('css/app.css');
  const sideways = css.split('@media (orientation: landscape) and (max-height: 500px) and (max-width: 1099px) {').slice(1).map((s) => s.slice(0, s.search(/^\}/m))).join('\n');
  assert.match(sideways, /^\s*\.rail-lbl \{ display: none; \}/m, 'icons only, on every kind of card: the labels make six buttons taller than the screen');
  const icon = Number(sideways.match(/\.rail-btn \.ico \{[^}]*height: (\d+)px/)[1]);
  const [, bottom, gap] = sideways.match(/\.rail, \.type-video \.rail \{ bottom: calc\(env\(safe-area-inset-bottom\) \+ (\d+)px\);[^}]*gap: (\d+)px/).map(Number);
  assert.ok(6 * icon + 5 * gap + bottom + 34 <= 375, 'six icons fit 375 px, with room to spare');
});
