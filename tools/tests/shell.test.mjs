// Tests for js/main.js, the shell around the cards: starting on a slow connection, keys, words you can tap outside the
// feed, the number on Review, playing one card on request. The whole app runs here, in the small fake browser.
// Run: npm test  (or: node --test tools/tests/shell.test.mjs)
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEl, FAKE_YT, FakePlayer, fakeDocument, installClock, media, click, fire } from './fake-browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const flush = () => new Promise((r) => setImmediate(r));
const settle = async (n = 12) => { for (let i = 0; i < n; i++) await flush(); };

// ═══ the app, on a slow connection: the video library is still on its way ═══
const clock = installClock();
after(() => clock.restore());
const saved = new Map();
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); }, removeItem: (k) => { saved.delete(k); } };
globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.window.YT = FAKE_YT;
media.add('(min-width: 1100px)'); // a computer: the side panel shows

const VIDS = Array.from({ length: 12 }, (_, i) => `video${String(i).padStart(6, '0')}`);
const LINES = [[0, 4, '你[nǐ] 好[hǎo] 吗[ma]', 'How are you'], [4, 8, '我[wǒ] 很[hěn] 好[hǎo]', 'I am fine'], [8, 12, '我们[wǒ men] 去[qù] 吃饭[chī fàn]', 'We go to eat']];
let sendLibrary = null;
globalThis.fetch = async (url) => {
  const json = (data) => ({ ok: true, status: 200, json: async () => data });
  if (url === 'data/youtube.json') {
    await new Promise((r) => { sendLibrary = r; });
    return json({ updated: '2026-12-26', channels: { c: { name: 'Chan', kind: 'learner' } }, videos: VIDS.map((id) => ({ id, t: `Video ${id}`, ch: 'c', short: true, dur: 30, lvl: 2.5, topics: ['food'] })) });
  }
  if (url === 'data/subs/index.json') return json({ videos: Object.fromEntries(VIDS.map((id) => [id, { l: 'zh', n: 40, lv: [30, 8, 2, 0], w: '你 好 我 很 我们 去 吃饭' }])) });
  if (/^data\/subs\/video/.test(url)) return json({ cues: LINES });
  return { ok: false, status: 404, json: async () => null };
};
saved.set('shuashua:v1', JSON.stringify({ onboarded: true, profile: { level: 2.5, interests: { food: 1 } }, words: {} }));
const place = new FEl('div');
place.id = 'app';
fakeDocument.body.append(place);

let failed = null;
const started = import('../../js/main.js').catch((err) => { failed = err; });
while (!globalThis.window.shuashua && !failed) await flush();
for (let i = 0; i < 40; i++) { await flush(); clock.tick(100); } // the app waits 2.5 s for its data, then opens anyway
await started;
if (failed) throw failed;
const app = globalThis.window.shuashua;
const $ = (sel) => fakeDocument.querySelector(sel);
const key = (k, target = fakeDocument.body) => fire(target, 'keydown', { key: k });
const sheetLabel = () => $('.sheet-panel')?.attrs['aria-label'];
const closeSheet = () => { click($('.sheet-x')); clock.tick(300); assert.equal($('.sheet-back'), null); };
const go = async (hash) => { location.hash = hash; clock.tick(10); await settle(); };

test('start on a slow connection: it waits a moment for the videos, starts anyway, and plans again when they arrive', async () => {
  const start = $('.start-gate button');
  assert.match(start.textContent, /Start scrolling/);
  assert.equal(app.feed.cards.length, 0, 'nothing is planned behind the start screen while there are no videos');
  click(start);
  await settle();
  assert.match($('.start-gate button').textContent, /Loading your videos/);
  assert.equal(app.feed.cards.length, 0);
  clock.tick(3100);
  await settle();
  assert.equal($('.start-gate'), null, 'three seconds is enough: start with what there is');
  assert.ok(app.feed.cards.length > 2);
  assert.ok(app.feed.cards.every((c) => c.spec.type !== 'video'));
  sendLibrary();
  await settle();
  const ahead = app.feed.cards.slice(app.feed.active + 2);
  assert.ok(ahead.filter((c) => c.spec.type === 'video').length >= ahead.length - 1, `videos ahead now: ${ahead.map((c) => c.spec.type)}`);
  assert.equal(app.session.count, app.feed.cards.length, 'the cards taken back don\'t count');
});

test('app.play: one card on request, right after the one you are on, also from another page', async () => {
  await go('#/me');
  const v = app.videos[0];
  await app.play({ key: 'again:1', type: 'video', video: v, why: '🔖 From your saved' });
  await settle();
  assert.equal(location.hash, '#/');
  assert.equal(app.feed.current.spec.key, 'again:1');
  assert.equal($('.app').dataset.route, 'feed');
  FakePlayer.last.ready();
  FakePlayer.last.t = 1;
  clock.tick(400);
  await settle();
  assert.ok(app.feed.current.el.querySelector('.vsubs .w'), 'with its subtitles');
});

test('keys: P and E change the video\'s own pinyin and English, on lessons the general ones', async () => {
  const s = app.state.settings;
  const card = app.feed.current;
  const line = () => [...card.el.querySelector('.vsubs .zh-line')._classes].find((c) => c.startsWith('py-'));
  assert.deepEqual([s.vidPinyin, line()], ['all', 'py-all']);
  key('p');
  assert.deepEqual([s.vidPinyin, line(), s.pinyin], ['smart', 'py-smart', 'smart']);
  key('p');
  assert.equal(line(), 'py-off');
  key('p');
  key('e');
  assert.equal(s.vidEnglish, 'blur');
  key('e');
  assert.deepEqual([s.vidEnglish, s.english], ['off', 'delay']);
  assert.equal(card.el.querySelector('.vsubs .en-line'), null);
  assert.equal(card.el.querySelector('.en-toggle').attrs['aria-pressed'], 'false', 'the EN button follows');
  assert.ok($('.side .vtr .en-line')._classes.has('en-off'), 'and so does the list next to it');
  key('e');
  assert.equal(s.vidEnglish, 'show');
  // a card without a video: the settings for lessons
  const real = card.spec;
  card.spec = { ...real, video: undefined };
  key('p');
  card.spec = real;
  assert.deepEqual([s.pinyin, s.vidPinyin], ['off', 'all']);
  s.pinyin = 'smart';
});

test('keys: Space and Enter press the button that has the focus; after a tap on one, Space pauses again', () => {
  const card = app.feed.current;
  const p = FakePlayer.last;
  const state = () => p.state;
  assert.equal(state(), 1);
  const like = card.el.querySelector('.rail-btn');
  like.focus();
  assert.equal(key(' ', like).prevented, false, 'the browser presses the button');
  assert.equal(state(), 1);
  click(like);
  assert.equal(fakeDocument.activeElement, fakeDocument.body, 'a tapped button lets go of the focus');
  assert.equal(key(' ', card.el).prevented, true);
  assert.equal(state(), 2);
  key(' ', card.el.querySelector('.vsubs .w')); // a word you tapped keeps the focus, but Space does nothing for a word
  assert.equal(state(), 1);
});

test('coming back to the app with a word sheet open: the video waits behind it until you close it', async () => {
  const card = app.feed.current;
  const p = FakePlayer.last;
  const away = async () => {
    for (const hidden of [true, false]) { fakeDocument.hidden = hidden; fire(fakeDocument.body, 'visibilitychange'); await settle(); }
    clock.tick(3000);
    await settle();
  };
  assert.equal(p.state, 1);
  click(card.el.querySelector('.vsubs .w'));
  assert.ok($('.sheet-back'));
  assert.equal(p.state, 2);
  await away(); // to YouGlish, or the phone locked
  assert.equal(p.state, 2, 'nothing plays behind the sheet');
  // the sheet can still play the line, and the video waits again after it
  click($('.ws-line-foot').querySelectorAll('button')[1]);
  assert.equal(p.state, 1);
  p.t = 4.5;
  clock.tick(400);
  assert.equal(p.state, 2);
  await away();
  closeSheet();
  await settle();
  assert.equal(p.state, 1, 'then it carries on');
  // the sheet closed by going to another page: the feed stays paused there
  click(card.el.querySelector('.vsubs .w'));
  await away();
  await go('#/words');
  clock.tick(300);
  await settle();
  assert.equal(p.state, 2);
  await go('#/');
  clock.tick(300);
  assert.equal(p.state, 1);
});

test('words outside the feed open too: the side panel, a transcript (which stays), the Review page', async () => {
  // the list next to the video
  click($('.side .vtr .w'));
  assert.match(sheetLabel(), /Word: 你/);
  assert.match($('.ws-line').textContent, /How are you/);
  closeSheet();
  await settle();
  // a transcript in a sheet: the word sheet goes on top, the transcript is still there after
  const { sheet, h } = await import('../../js/ui.js');
  const { renderLine } = await import('../../js/render.js');
  const { parseLine } = await import('../../js/text.js');
  const { items } = await import('../../js/content.js');
  const line = () => renderLine(parseLine('你[nǐ] 好[hǎo]'), app).el;
  const box = h('div.transcript', h('div', line(), h('span.en-line', 'Hello')));
  sheet(box, { label: 'Transcript' });
  const before = app.feed.current.signals.lookups;
  click(box.querySelectorAll('.w')[1]);
  clock.tick(300);
  assert.equal(app.feed.current.signals.lookups, before + 1, 'it counts for the card on screen');
  assert.deepEqual(fakeDocument.querySelectorAll('.sheet-panel').map((p) => p.attrs['aria-label']), ['Transcript', 'Word: 好']);
  assert.match($('.ws-line').textContent, /Hello/);
  click(fakeDocument.querySelectorAll('.sheet-x')[1]);
  clock.tick(300);
  assert.equal(sheetLabel(), 'Transcript');
  closeSheet();
  // another page
  await go('#/words');
  const page = $('.page-view');
  const ex = items.find((i) => i.lines?.length).lines[0];
  page.append(h('div', renderLine(ex.tokens, app).el, h('span.en-line', ex.en)));
  const w = page.querySelectorAll('.zh-line .w')[0];
  click(w);
  assert.equal(sheetLabel(), `Word: ${w._tok.zh}`);
  closeSheet();
  // a question's own line stays shut until you answer
  page.append(h('div.q-line.locked', line()));
  click(page.querySelector('.q-line .w'));
  assert.equal($('.sheet-back'), null);
  await go('#/');
});

test('the number on Review follows every answer', async () => {
  const K = await import('../../js/knowledge.js');
  const badge = $('.nav-badge');
  for (const zh of ['好', '吃饭', '我们']) { K.lookup(app.state, zh); app.state.words[zh].due = clock.now - 1000; }
  app.store.saveSoon();
  clock.tick(200);
  const n = K.todayPortion(app.state).left;
  assert.equal(n, 3);
  assert.deepEqual([badge.hidden, badge.textContent], [false, String(n)]);
  K.grade(app.state, '好', 2);
  app.store.saveSoon(); // what every answer does
  clock.tick(200);
  assert.equal(badge.textContent, String(K.todayPortion(app.state).left));
  assert.ok(K.todayPortion(app.state).left < n);
});

test('a dot on Me says something needs you, and goes away when it is fixed', async () => {
  const meItem = fakeDocument.querySelector('.nav').querySelectorAll('.nav-item').find((a) => a.dataset.r === 'me');
  const dot = meItem.querySelector('.nav-dot');
  const host = location.hostname;
  location.hostname = 'someone.github.io'; // as on the phone: no PC server to be missing, so only the saves can be wrong
  const real = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => { throw new Error('full'); };
  try {
    app.store.save();
    app.store.save(); // twice in a row: not just bad luck
    await settle();
    assert.equal(dot.hidden, false);
    assert.equal(meItem.getAttribute('aria-label'), 'Me, something needs attention');
  } finally { globalThis.localStorage.setItem = real; }
  app.store.save();
  await settle();
  assert.ok(dot.hidden);
  assert.equal(meItem.getAttribute('aria-label'), 'Me');
  location.hostname = host;
});

test('nothing is wiped unless a spare copy can be kept first', () => {
  const st = app.state;
  st.history['yt:y'] = { n: 1, last: 1 };
  const real = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => { throw new Error('full'); };
  try {
    app.resetFeed('algorithm');
    assert.ok(app.state.history['yt:y'], 'kept');
    assert.match($('.toast').textContent, /No room to keep a copy/);
    app.resetFeed('all');
    assert.ok(app.state.words['吃饭'], 'kept');
  } finally { globalThis.localStorage.setItem = real; }
});

test('reset the algorithm: what was learned from your reactions goes, your words and picks stay', () => {
  const st = app.state;
  st.profile.taste = { 't:food': { w: 0.5, n: 9 } };
  st.history['yt:x'] = { n: 1, last: 1 };
  app.resetFeed('algorithm');
  assert.deepEqual([st.profile.taste, st.history], [{}, {}]);
  assert.ok(st.words['吃饭']);
  assert.equal(st.profile.interests.food, 1);
});
