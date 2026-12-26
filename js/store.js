// Persistence. Everything lives in this browser (localStorage): nothing is sent anywhere.
// Use Settings → Export / Import to move progress between your PC and phone.
const KEY = 'shuashua:v1';
const BACKUP_KEY = 'shuashua:backup';

export function defaultState(now = Date.now()) {
  return {
    version: 4,
    createdAt: now,
    onboarded: false,
    profile: {
      level: 2.5,
      interests: {},
      affinity: {},
      formatAffinity: {},
      channelAffinity: {},
      learnTaste: 0, // how you treat learning cards in the scroll feed (−1 flick past … 1 answer them)
      dailyGoalMin: 15,
    },
    settings: {
      pinyin: 'smart', // all | smart | off
      english: 'delay', // show | delay | blur | off
      vidPinyin: 'all', // pinyin on video subtitles: all | smart | off
      vidEnglish: 'show', // the English line under video subtitles (on English videos: what they're saying): show | blur | off
      toneColors: true,
      autoplay: true,
      rate: 0.9,
      voiceURI: null,
      videoMix: 'high', // off | low | medium | high
      edutainment: true,
      englishClips: true, // English videos on your interests with Chinese subtitles
      challenge: 'balanced', // chill | balanced | stretch
      speaking: true,
      sound: true, // videos start with sound (🔇 on the video mutes them)
      feedStyle: 'scroll', // scroll (TikTok-like) | mix | study
      theme: 'auto', // auto | dark | light
      fontScale: 1,
      wildReviews: true, // a due word you read in a video's subtitles without tapping it counts as a light review
    },
    words: {},
    history: {},
    series: {},
    saved: [],
    custom: [],
    daily: {},
    broken: {}, // video id → { t, code }: it failed to play (code = YouTube's error number, or 'load')
    met: {}, // word → [{ vid, start, end, t }]: the video moments where you met it (newest first, a few per word)
    starred: {}, // ⭐ word → { t, last, py, g, m: [where you starred it] }: words you marked as important, see js/stars.js
    speaking: [],
    flags: {},
    skills: {}, // per-skill accuracy (listening, vocab, tones, grammar, speaking), see js/skills.js
    pace: { since: 0 }, // cards seen since the last learning card: a new visit carries on from here (recommender.js)
  };
}

function merge(base, saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return saved ?? base;
  const out = { ...base };
  for (const k of Object.keys(saved)) {
    out[k] = base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], saved[k]) : saved[k];
  }
  return out;
}

function safeGet(storage, key) {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}
function safeSet(storage, key, value) {
  try { storage?.setItem(key, value); return true; } catch { return false; }
}

/** YouTube errors that never go away (bad id, removed, embedding not allowed). Others are retried after a day. */
export const PERMANENT_ERRORS = [2, 100, 101, 150];
export const BROKEN_RETRY_MS = 864e5;
/**
 * 153 means "this page isn't served over http(s)" (or hides where it comes from): a problem with how the
 * app was opened, not with the video. It would take every video off the feed, so it never counts.
 */
const NOT_THE_VIDEOS_FAULT = [153];

/** Bring saved progress from older versions up to date (on load, import and undo). */
export function migrate(state, now = Date.now()) {
  // v2: the feed got more visual, so move the old "some videos" default up to "lots".
  if ((state.version || 1) < 2) {
    if (state.settings.videoMix === 'medium') state.settings.videoMix = 'high';
    state.version = 2;
  }
  // v3: videos start with sound, and the feed leans towards short videos (TikTok-style).
  if (state.version < 3) {
    state.settings.sound = true;
    state.settings.feedStyle = 'scroll';
    state.version = 3;
  }
  // v4: the old YouTube-caption flags (state.cc) are gone; subtitles are ShuaShua's own now.
  if (state.version < 4) state.version = 4;
  delete state.cc; // also when an old export brings it back
  pruneBroken(state, now);
  return state;
}

/** A broken-video entry in the current shape { t, code }. Old saves stored just a time: a passing failure. */
const brokenEntry = (b) => (b && typeof b === 'object' ? b : typeof b === 'number' ? { t: b, code: 'load' } : null);

/**
 * Is this video off the feed right now? A permanent YouTube error (removed, embedding not allowed,
 * bad id) always is; anything else (offline, slow network, a player hiccup) only for a day.
 */
export function isBroken(state, vid, now = Date.now()) {
  const e = brokenEntry(state.broken?.[vid]);
  if (!e || NOT_THE_VIDEOS_FAULT.includes(Number(e.code))) return false;
  return PERMANENT_ERRORS.includes(Number(e.code)) || now - (e.t || 0) < BROKEN_RETRY_MS;
}

/** When a video was last marked as failing (0 if it isn't marked). */
export const brokenAt = (state, vid) => brokenEntry(state.broken?.[vid])?.t || 0;

/** Forget videos that failed for a passing reason more than a day ago, so they can come back. */
export function pruneBroken(state, now = Date.now()) {
  for (const vid of Object.keys(state.broken || {})) if (!brokenEntry(state.broken[vid]) || !isBroken(state, vid, now)) delete state.broken[vid];
}

export function createStore(storage = globalThis.localStorage) {
  let state;
  try {
    const raw = safeGet(storage, KEY);
    state = raw ? merge(defaultState(), JSON.parse(raw)) : defaultState();
  } catch {
    state = defaultState();
  }
  migrate(state);
  let timer = null;
  const listeners = new Set();
  const store = {
    get state() { return state; },
    save() {
      clearTimeout(timer);
      timer = null;
      const ok = safeSet(storage, KEY, JSON.stringify(state));
      if (!ok) console.warn('ShuaShua: could not save progress (storage full or blocked)');
      return ok;
    },
    saveSoon() {
      if (!timer) timer = setTimeout(() => store.save(), 600);
      listeners.forEach((fn) => fn(state));
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    exportJSON() {
      return JSON.stringify({ app: 'shuashua', exportedAt: new Date().toISOString(), state }, null, 1);
    },
    importJSON(text) {
      const data = JSON.parse(text);
      const incoming = data?.state ?? data;
      if (!incoming || typeof incoming !== 'object' || !incoming.profile || !incoming.words) throw new Error('This file is not a ShuaShua export.');
      safeSet(storage, BACKUP_KEY, JSON.stringify(state));
      state = migrate(merge(defaultState(), incoming));
      store.save();
      listeners.forEach((fn) => fn(state));
    },
    /** Keep a copy that "Undo reset" can restore. */
    backup() { safeSet(storage, BACKUP_KEY, JSON.stringify(state)); },
    reset() {
      safeSet(storage, BACKUP_KEY, JSON.stringify(state));
      state = defaultState();
      store.save();
      listeners.forEach((fn) => fn(state));
    },
    undoReset() {
      const raw = safeGet(storage, BACKUP_KEY);
      if (!raw) return false;
      state = migrate(merge(defaultState(), JSON.parse(raw)));
      store.save();
      listeners.forEach((fn) => fn(state));
      return true;
    },
  };
  return store;
}

export const todayKey = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function bump(state, field, n = 1, now = Date.now()) {
  const k = todayKey(now);
  const day = (state.daily[k] ||= { ms: 0, cards: 0, looks: 0, newWords: 0, reviews: 0, correct: 0, wrong: 0, spoken: 0 });
  day[field] = (day[field] || 0) + n;
  return day;
}
