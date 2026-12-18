// App entry: layout, routing, keyboard, top bar, desktop side panel, offline support.
import { h, icon, toast, closeSheets, sheet } from './ui.js';
import { loadImages, loadMotion, pictureWords } from './images.js';
import { loadSubsIndex, refreshSubsIndex, subsVersion, serverStatus, subsServer, wantSubs, subsInfo, subsNone, hasSubs, WISH_MAX, canRecord, recordSpeech } from './subs.js';
import { loadYT } from './youtube.js';
import { createStore, todayKey, isBroken } from './store.js';
import { TTS } from './tts.js';
import { Feed } from './feed.js';
import { newSession, streakDays, wishList, wishable, videoAllowed } from './recommender.js';
import * as K from './knowledge.js';
import { wordInfo, TOPICS } from './content.js';
import { renderLine, renderEnglish, pinyinText } from './render.js';
import { openWord, openWordSearch } from './wordsheet.js';
import { customToFeed, customWishes } from './importer.js';
import { TYPE_LABEL } from './cards/base.js';
import { renderOnboarding } from './views/onboarding.js';
import { renderWords } from './views/words.js';
import { renderReview } from './views/review.js';
import { renderMe } from './views/me.js';
import { renderSettings } from './views/settings.js';
import { renderAdd } from './views/add.js';

const store = createStore();
// Shown at the bottom of Settings, so you can tell which version a phone is running. Same number as CACHE in sw.js
// (bump both together; tools/tests/ui.test.mjs checks).
const APP_VERSION = 10;
const app = {
  version: `${APP_VERSION} (18 Dec 2026)`,
  store,
  get state() { return store.state; },
  tts: new TTS(),
  bus: new EventTarget(),
  session: newSession(),
  videos: [],
  baseVideos: [],
  customItems: [],
  pictures: [],
  videosUpdated: null,
  feed: null,
  needsRerender: false,
};
window.shuashua = app; // handy for poking at state from the console

// On the PC (npm run dev), a word with no recording gets one the first time you tap it (tools/say.mjs).
app.tts.recorder = { ready: canRecord, make: recordSpeech };

// A recording exists but couldn't load (offline, or the dev server isn't running). The voice then
// stays silent rather than robotic; say why, at most once every two minutes.
let lastUnavailable = 0;
app.tts.onUnavailable = () => {
  if (Date.now() - lastUnavailable < 120e3) return;
  lastUnavailable = Date.now();
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  toast(local ? '🔌 Can\'t reach the ShuaShua server, so this recording won\'t load. Start it with: npm run dev' : '📴 Offline: this recording isn\'t saved on this device yet (Settings → Save all audio).', 7000);
};

// ── layout ──────────────────────────────────────────────────────────────────
const NAV = [
  ['', 'home', 'Feed'],
  ['review', 'cards', 'Review'],
  ['add', 'plus', 'Add'],
  ['words', 'book', 'Words'],
  ['me', 'user', 'Me'],
];
const ring = h('span.ring', { 'aria-hidden': 'true' });
const streakEl = h('span.streak');
const levelEl = h('span.level-pill');
const topbar = h('header.topbar',
  h('a.logo', { href: '#/', 'aria-label': 'ShuaShua home' }, h('span', { lang: 'zh-CN' }, '刷刷'), h('small', 'ShuaShua')),
  h('div.top-stats', levelEl, streakEl, ring, h('button.reset-btn', { 'aria-label': 'Refresh or reset the feed', title: 'Refresh / reset', onclick: () => openReset() }, '↻')));
const nav = h('nav.nav', { 'aria-label': 'Main' }, NAV.map(([r, ic, label]) => h('a.nav-item', { href: `#/${r}`, dataset: { r }, 'aria-label': label }, icon(ic), h('span', { 'aria-hidden': 'true' }, label), r === 'review' ? h('span.nav-badge', { hidden: true, 'aria-hidden': 'true' }) : null)));
const feedView = h('div.view.feed-view');
const pageView = h('div.view.page-view', { hidden: true });
const side = h('aside.side', { 'aria-label': 'Current card details' });
const main = h('main.main', feedView, pageView);
const shellEl = h('div.app', topbar, nav, main, side);
document.getElementById('app').replaceWith(shellEl);

// ── display settings ────────────────────────────────────────────────────────
app.applyDisplay = () => {
  const s = app.state.settings;
  const root = document.documentElement;
  if (s.theme === 'auto') root.removeAttribute('data-theme'); else root.dataset.theme = s.theme;
  root.style.setProperty('--fs', String(s.fontScale || 1));
  const dark = s.theme === 'dark' || (s.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b0c10' : '#f6f7fb');
};
app.applyDisplay();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', app.applyDisplay);

// ── top bar progress ────────────────────────────────────────────────────────
app.onProgress = () => {
  const st = app.state;
  const day = st.daily[todayKey()] || {};
  const pct = Math.min(1, (day.ms || 0) / 60000 / st.profile.dailyGoalMin);
  ring.style.setProperty('--p', String(pct));
  ring.title = `${Math.round((day.ms || 0) / 60000)} of ${st.profile.dailyGoalMin} minutes today`;
  ring.textContent = pct >= 1 ? '✓' : `${Math.round(pct * 100)}`;
  const streak = streakDays(st);
  streakEl.textContent = `🔥 ${streak}`;
  streakEl.title = `${streak}-day streak`;
  levelEl.textContent = `HSK ${st.profile.level.toFixed(1)}`;
  const due = K.dueWords(st).length;
  const badge = nav.querySelector('.nav-badge');
  badge.hidden = !due;
  badge.textContent = due > 99 ? '99+' : String(due);
  nav.querySelector('[data-r="review"]')?.setAttribute('aria-label', due ? `Review, ${due} due` : 'Review');
};

// ── desktop side panel: transcript + words of the current card ─────────────
app.onActiveCard = (card) => {
  const spec = card.spec;
  const item = spec.item;
  const st = app.state;
  side.replaceChildren();
  if (!matchMedia('(min-width: 1100px)').matches) return;
  side.append(h('div.side-kind', TYPE_LABEL[item?.kind] || TYPE_LABEL[spec.type] || ''), h('div.side-why', spec.why || ''));
  if (spec.video) {
    const v = spec.video;
    side.append(h('div', h('h3', v.title), h('p.muted', v.channel?.name || ''), v.subInfo ? h('p.muted.small', 'Subtitles: ShuaShua (made on your PC)') : null, v.channel?.subs ? h('p.muted.small', `Text already in the video: ${v.channel.subs}`) : null,
      h('p.small', 'Heard a word you want to keep? Press ', h('kbd', '/'), ' to look it up and add it to your reviews.')));
    // Words from its subtitles you probably don't know yet: a head start before they fly past.
    const subWords = (v.subInfo?.w || '').split(' ').filter(Boolean).map((zh) => ({ zh, info: wordInfo({ zh, py: [], gloss: null }) }))
      .filter((w) => !w.info.name && w.info.gloss && K.pKnown(st, w.zh, w.info.level) < 0.75).slice(0, 14);
    if (subWords.length) {
      side.append(h('h4', `Words in this video (${subWords.length})`), h('div.side-words', subWords.map((w) => h('button.word-row.compact', { onclick: () => { card.looked?.add(w.zh); card.signals.lookups++; openWord(app, w.zh); } },
        h('span.r-zh', { lang: 'zh-CN' }, w.zh), h('span.r-py', w.info.py), h('span.r-en', w.info.gloss || '')))));
    }
  }
  if (item?.lines?.length) {
    if (item.titleZh) side.append(h('h3', { lang: 'zh-CN' }, item.titleZh), h('p.muted', item.en || ''));
    const tr = h('div.side-lines');
    for (const l of item.lines) {
      const r = renderLine(l.tokens, app);
      tr.append(h('div.tr-line', l.speaker && item.cast?.[l.speaker] ? h('span.tr-sp', item.cast[l.speaker].emoji) : null,
        h('div', r.el, h('div.tr-py', pinyinText(l.tokens)), renderEnglish(l.en, { state: { settings: { ...st.settings, english: 'show' } } }))));
    }
    side.append(tr);
    const words = (item.words || []).map((zh) => ({ zh, info: wordInfo({ zh, py: [], gloss: null }) })).filter((w) => !w.info.name);
    const fresh = words.filter((w) => K.pKnown(st, w.zh, w.info.level) < 0.75);
    if (fresh.length) {
      side.append(h('h4', `Words to watch (${fresh.length})`), h('div.side-words', fresh.map((w) => h('button.word-row.compact', { onclick: () => { card.looked?.add(w.zh); card.signals.lookups++; openWord(app, w.zh, { itemId: item.id }); } },
        h('span.r-zh', { lang: 'zh-CN' }, w.zh), h('span.r-py', w.info.py), h('span.r-en', w.info.gloss || '')))));
    }
  }
  side.append(h('div.side-keys.muted.small', h('kbd', '↑'), h('kbd', '↓'), ' cards · ', h('kbd', 'Space'), ' play · ', h('kbd', '←'), h('kbd', '→'), ' lines · ', h('kbd', 'S'), ' slow · ', h('kbd', 'M'), ' speak · ', h('kbd', 'P'), ' pinyin · ', h('kbd', 'E'), ' English'));
};

// ── content: videos + your own items ────────────────────────────────────────
app.refreshCustom = () => {
  const custom = app.state.custom.map(customToFeed);
  app.customItems = custom.map((c) => c.item).filter(Boolean);
  const customVideos = custom.map((c) => c.video).filter(Boolean);
  // A YouTube video you add gets ShuaShua's own subtitles like the library ones: your PC makes them
  // (askForSubs sends it the link), and the video joins the feed once they exist. Subtitles you
  // pasted yourself count too. Instagram reels can't be subtitled, so they join right away.
  for (const v of customVideos) if (v.platform !== 'ig') { v.subInfo = subsInfo(v.vid); v.subNone = subsNone(v.vid); }
  const ready = customVideos.filter((v) => v.platform === 'ig' || v.subs?.length || hasSubs(v));
  // A library video only enters the feed once its subtitles exist (and have real speech in them).
  app.videos = [...ready, ...app.baseVideos.filter(hasSubs)];
};

// ── subtitles: pick up new ones, keep the PC working on what you'd like next ──
/**
 * Re-read the subtitle index; videos that just got subtitles join the feed. Any change at all (also
 * "the PC found no speech in a video you added") refreshes your own videos and tells the ＋ Add page.
 * → how many new videos joined (nearly empty subtitle files and switched-off kinds don't count).
 */
app.syncSubs = async ({ quiet = false } = {}) => {
  const before = subsVersion();
  const added = await refreshSubsIndex();
  for (const v of app.baseVideos) { v.subInfo = subsInfo(v.vid); v.subNone = subsNone(v.vid); }
  if (subsVersion() === before) return 0; // nothing changed
  app.refreshCustom();
  app.bus.dispatchEvent(new Event('subs-updated')); // the ＋ Add page shows which of your videos are ready
  const joined = app.videos.filter((v) => added.includes(v.vid) && videoAllowed(app.state, v)).length;
  if (!quiet && started && joined) toast(`🎬 ${joined} new video${joined === 1 ? '' : 's'} with subtitles`);
  return joined;
};
/**
 * Tell the dev server which videos you'd most like subtitles for next (up to 120, best first, plus the
 * YouTube links you added yourself). It keeps working through the list on its own.
 */
app.askForSubs = async (n = WISH_MAX) => {
  if (!subsServer()?.enabled) return null;
  return wantSubs(wishList(app.state, app.baseVideos, n), app.state.profile.level, pendingCustom());
};
/** Your own YouTube links the PC still has to make subtitles for (leaves out ones already made, found to have no speech, or that can't play). */
const pendingCustom = () => customWishes(app.state.custom, (vid) => Boolean(subsInfo(vid) || subsNone(vid) || isBroken(app.state, vid)));
let lastCount = -1;
let askedAt = 0;
const WISH_EVERY = 5 * 60e3; // send the wish list again (re-ranked to your taste) every few minutes…
const WISH_LOW = 4; // …or sooner when the PC's queue is nearly empty
async function watchSubs() {
  if (document.hidden) return;
  const st = await serverStatus();
  if (st?.enabled) {
    if (st.count !== lastCount) { const first = lastCount === -1; lastCount = st.count; await app.syncSubs({ quiet: first }); }
    const since = Date.now() - askedAt;
    // Today's budget used up: the PC takes nothing new until tomorrow, so don't keep re-sending the list.
    if (!st.paused && !st.limitReached && (since > WISH_EVERY || (st.queued < WISH_LOW && since > 60e3))) { askedAt = Date.now(); app.askForSubs(); }
  } else await app.syncSubs();
}
function startSubsWatch() {
  watchSubs();
  setInterval(watchSubs, subsServer()?.enabled ? 20e3 : 10 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) watchSubs(); });
}
/**
 * What the supply card, Settings and the feed's pacing know about videos: `ready` can be shown right
 * now (has subtitles, didn't fail, kind not switched off), `made` have subtitles, `waiting` says the
 * PC will still make more: a video it would be asked for (same test as the wish list) or a link you
 * added that it has not done yet. Kinds you switched off, muted channels and failed videos don't count.
 */
app.videoSupply = () => {
  const made = app.baseVideos.filter(hasSubs);
  return {
    ready: made.filter((v) => videoAllowed(app.state, v)).length,
    made: made.length,
    library: app.baseVideos.length,
    waiting: app.baseVideos.some((v) => wishable(app.state, v)) || Boolean(subsServer()?.enabled && pendingCustom().length),
    server: subsServer(),
  };
};

async function loadVideos() {
  try {
    const [r] = await Promise.all([fetch('data/youtube.json', { cache: 'no-cache' }), loadSubsIndex()]);
    if (!r.ok) throw new Error(String(r.status));
    const db = await r.json();
    app.videosUpdated = db.updated;
    app.baseVideos = db.videos.map((v) => ({
      id: `yt:${v.id}`, vid: v.id, title: v.t, ch: v.ch, channel: db.channels?.[v.ch] || { name: v.ch, kind: 'learner' },
      short: Boolean(v.short), dur: v.dur, level: v.lvl ?? 3, topics: v.topics || [], pub: v.pub || v.pubApprox || null, subInfo: subsInfo(v.id), subNone: subsNone(v.id),
    }));
  } catch (err) {
    console.warn('Video library unavailable:', err.message);
    app.baseVideos = [];
  }
  app.refreshCustom();
}

// ── routing ─────────────────────────────────────────────────────────────────
let cleanup = null;
let started = false;
const PAGES = { review: renderReview, words: renderWords, add: renderAdd, me: renderMe, settings: renderSettings };

function route() {
  const name = location.hash.replace(/^#\/?/, '').split(/[?/]/)[0];
  closeSheets();
  cleanup?.();
  cleanup = null;
  if (!app.state.onboarded && name !== 'welcome') { location.replace('#/welcome'); return; }
  shellEl.dataset.route = name || 'feed';
  nav.querySelectorAll('.nav-item').forEach((a) => {
    const on = a.dataset.r === (name === 'settings' ? 'me' : name);
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (name === 'welcome') {
    app.feed?.pause();
    feedView.hidden = true;
    pageView.hidden = false;
    renderOnboarding(app, pageView, () => { location.hash = '#/'; startFeed(true); });
    return;
  }
  if (!name || name === 'feed') {
    pageView.hidden = true;
    pageView.replaceChildren();
    feedView.hidden = false;
    // Pinyin / English / tone colours changed in Settings: redraw in place (the video keeps playing).
    if (app.needsRerender && app.feed) { app.needsRerender = false; app.feed.rerenderActive(); app.feed.redrawUpcoming(); }
    if (started) app.feed.resume();
    else showStartGate();
    app.onProgress();
    return;
  }
  app.feed?.pause();
  feedView.hidden = true;
  pageView.hidden = false;
  const render = PAGES[name];
  if (!render) { location.replace('#/'); return; }
  cleanup = render(app, pageView) || null;
  pageView.scrollTop = 0;
  window.scrollTo(0, 0);
}

function ensureFeed() {
  if (!app.feed) app.feed = new Feed(app, feedView);
  return app.feed;
}

function startFeed(fromGesture = false) {
  ensureFeed();
  started = true;
  feedView.querySelector('.start-gate')?.remove();
  if (fromGesture) app.tts.unlock(); // this tap unlocks audio playback (iOS/Safari need it)
  app.feed.start();
  loadYT().catch(() => {});
  app.onProgress();
}

/** Browsers only allow audio after a tap, so each visit opens with a friendly start screen. */
function showStartGate() {
  ensureFeed();
  if (feedView.querySelector('.start-gate')) return;
  // While you look at the start screen, the first video loads behind it (paused), so the tap
  // starts it instantly.
  loadYT().then(() => { if (!started) app.feed.prepare(); }).catch(() => { if (!started) app.feed.prepare(); });
  const st = app.state;
  const due = K.dueWords(st).length;
  const streak = streakDays(st);
  const top = Object.entries(st.profile.interests).filter(([, w]) => w >= 1).map(([t]) => TOPICS[t]?.emoji).join(' ');
  const gate = h('div.start-gate',
    h('div.sg-logo', { lang: 'zh-CN' }, '刷刷'),
    h('p.sg-hello', greeting()),
    h('div.sg-stats',
      h('span', `🔥 ${streak} day${streak === 1 ? '' : 's'}`),
      h('span', `🎯 HSK ${st.profile.level.toFixed(1)}`),
      due ? h('span', `🔁 ${due} to review`) : null),
    top ? h('p.muted', 'Tuned for ', top) : null,
    h('button.btn.primary.big', { onclick: () => startFeed(true), autofocus: true }, icon('play'), ' Start scrolling'),
    h('p.muted.small', 'Swipe up for the next video · tap to pause · double-tap to like · tap any word'));
  feedView.append(gate);
  setTimeout(() => gate.querySelector('button')?.focus(), 50);
}

function greeting() {
  const hr = new Date().getHours();
  return hr < 5 ? '夜猫子！Late-night scroll?' : hr < 12 ? '早上好！Good morning!' : hr < 18 ? '下午好！Good afternoon!' : '晚上好！Good evening!';
}

// ── reset / refresh (handy for testing) ────────────────────────────────────
/** scope: fresh = new shuffle · algorithm = forget seen + learned likes · setup = redo onboarding · all = wipe */
app.resetFeed = (scope) => {
  const st = app.state;
  if (scope === 'all') { store.reset(); location.hash = '#/welcome'; location.reload(); return; }
  store.backup();
  if (scope === 'algorithm' || scope === 'setup') {
    st.history = {}; st.series = {}; st.broken = {}; st.flags = {};
    st.profile.affinity = {}; st.profile.formatAffinity = {}; st.profile.channelAffinity = {};
    st.profile.channelStats = {}; st.profile.kw = {}; st.profile.learnTaste = 0;
  }
  if (scope === 'setup') { st.onboarded = false; st.profile.interests = {}; }
  store.save();
  location.hash = scope === 'setup' ? '#/welcome' : '#/';
  location.reload();
};

/** "Get subtitles for more videos" (PC) / "Check for new videos" (site): the button behind ↻ and Settings. */
app.moreVideos = async () => {
  const srv = subsServer();
  if (srv?.enabled) {
    const r = await app.askForSubs();
    const st = await serverStatus();
    toast(r ? `⬇️ ${r.queued} videos lined up, best matches first — about ${st?.avgSecs || 60} s each. They join the feed one by one.` : '⚠️ Couldn\'t reach the subtitle maker', 6000);
    return;
  }
  const n = await app.syncSubs({ quiet: true });
  toast(n ? `🎬 ${n} new video${n === 1 ? '' : 's'} with subtitles` : srv ? `Subtitles are off on this server: ${srv.reason || 'run npm run dev'}` : '✓ Up to date — new videos arrive when your PC sends them', 5000);
};

function openReset() {
  const opt = (label, sub, scope, danger) => h('button.menu-item', { onclick: () => { if (!danger || confirm(`${label}? You can undo it in Settings → Undo reset.`)) app.resetFeed(scope); } }, h('b', label), h('div.muted.small', sub));
  const srv = subsServer();
  const more = h('button.menu-item', { onclick: () => { closeSheets(); app.moreVideos(); } },
    h('b', srv?.enabled ? '⬇️ Get subtitles for more videos' : '🔄 Check for new videos'),
    h('div.muted.small', srv?.enabled ? `Your PC makes them next, picked for you (${app.videoSupply().ready} ready so far).` : `${app.videoSupply().ready} videos are ready. New ones arrive when your PC sends them.`));
  sheet(h('div', h('h3.sheet-title', '↻ Refresh or reset'), h('div.menu',
    more,
    opt('🔀 Fresh feed', 'Shuffle a new set of cards. Keeps everything.', 'fresh'),
    opt('🧹 Reset the algorithm', 'Forget what you\'ve seen and liked/skipped. Keeps your words and interests.', 'algorithm', true),
    opt('🎯 Redo setup', 'Pick your level and interests again. Keeps your words.', 'setup', true),
    opt('🗑️ Reset everything', 'Start from zero: words, history, settings.', 'all', true))), { label: 'Reset options' });
}

// ── keyboard ────────────────────────────────────────────────────────────────
const cycle = (key, values, labels) => {
  const s = app.state.settings;
  s[key] = values[(values.indexOf(s[key]) + 1) % values.length];
  app.store.saveSoon();
  toast(`${labels[0]}: ${labels[1][s[key]]}`);
  app.feed?.rerenderActive(); // a playing video just redraws its subtitles: it isn't restarted
  app.feed?.redrawUpcoming();
};

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (document.querySelector('.sheet-back')) return;
  if (shellEl.dataset.route !== 'feed') return;
  if (!started) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startFeed(true); } return; }
  const feed = app.feed;
  const card = feed?.current;
  switch (e.key) {
    case 'ArrowDown': case 'j': case 'PageDown': feed.next(); break;
    case 'ArrowUp': case 'k': case 'PageUp': feed.prev(); break;
    case ' ': card?.togglePlay(); break;
    case 'l': card?.like?.(); break;
    case 'p': cycle('pinyin', ['all', 'smart', 'off'], ['Pinyin', { all: 'always', smart: 'new words only', off: 'off' }]); break;
    case 'e': cycle('english', ['show', 'delay', 'blur', 'off'], ['English', { show: 'shown', delay: 'after each line', blur: 'tap to reveal', off: 'off' }]); break;
    case '/': openWordSearch(app); break;
    default:
      if (!card?.onKey(e)) return;
  }
  e.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { app.feed?.pause(); store.save(); }
  else if (started && shellEl.dataset.route === 'feed') app.feed?.resume();
});
// Reloading or closing: count the card you were on (so it isn't served again as new), then save.
window.addEventListener('pagehide', () => { try { if (started) app.feed?.flush(); } catch { /* best effort */ } store.save(); });
app.bus.addEventListener('words-changed', () => app.onProgress());

// ── offline support ─────────────────────────────────────────────────────────
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  // A new version was deployed: its service worker takes over by itself (skipWaiting + claim). The page then still runs
  // the old code until it reloads, so reload once — at once if the app has only just opened, else when you tap the note.
  const hadWorker = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker || reloading) return; // the very first visit already runs the newest code
    if (performance.now() < 20000) { reloading = true; location.reload(); return; }
    const note = h('button.update-note', { onclick: () => { reloading = true; location.reload(); } }, '✨ ShuaShua was updated — tap to load the new version');
    document.body.append(note);
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    // An app left open (or a home-screen app that only resumes) checks for a new version whenever it comes back.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch((err) => console.warn('Service worker not registered:', err.message));
}
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

// ── go ──────────────────────────────────────────────────────────────────────
await Promise.race([Promise.all([loadVideos(), loadMotion(), loadImages().then(() => { app.pictures = pictureWords(); })]), new Promise((r) => setTimeout(r, 2500))]);
startSubsWatch();
window.addEventListener('hashchange', route);
route();
app.onProgress();
