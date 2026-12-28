// Persistence. Everything lives in this browser (localStorage): nothing is sent anywhere.
// Settings → Export / Import moves progress between your PC and phone; Import combines the two (js/merge.js).
// Made hard to lose:
//   • one tab at a time writes (openStore): an old tab left open can't put its old state over newer progress
//   • a copy a day, and one before every import, reset or restore (js/backup.js)
//   • a save that can't be read is kept aside, and nothing is written over it until you chose what to do
//   • a save that fails is noticed (store.status), and the app says so
import { mergeStates, deviceDays, summary } from './merge.js';

const KEY = 'shuashua:v1';
const TAB_KEY = 'shuashua:tab'; //         the tab that may write: "<its id>", or "<its id> closed" once it has saved and gone
const BACKUP_KEY = 'shuashua:backup'; //   a copy made on the spot, before a reset; moved to js/backup.js at the next start
const DAMAGED_KEY = 'shuashua:damaged'; // a save that could not be read, exactly as it was found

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
      taste: null, // what your reactions have taught the feed, see js/taste.js (null = work it out from the averages above)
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
      zhShare: 'auto', // how much of what the PC makes next is spoken in Mandarin: auto (learned) | some | third | half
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
    lex: {}, // your word notebook: a tapped word's meaning, reading and the line you met it in (js/lex.js)
    pendingFollowUp: null, // a question about a clip you watched that you haven't got to yet (js/practice.js)
    pace: { since: 0 }, // cards seen since the last learning card: a new visit carries on from here (recommender.js)
    // for combining two devices (js/merge.js):
    dev: '', // this device's own random name
    days: {}, // the other devices' share of `daily`: device → day → counts ('old' = from before they were told apart)
    gone: {}, // what you removed, so it stays removed: { star: { word: time }, save, custom, reset: { feed: time }, mute, unmute }
    savedAt: {}, // video id → when you saved it: saving it again beats an older removal on the other device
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
  try { if (!storage) return false; storage.setItem(key, value); return true; } catch { return false; }
}
function safeRemove(storage, key) {
  try { storage?.removeItem?.(key); } catch { /* blocked: then there was nothing to remove */ }
}
const newId = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);

// ── the text that is stored ─────────────────────────────────────────────────
// Nine out of ten words in a long history were only ever glimpsed in a subtitle: { seen: 3, pass: 3 } and nothing
// else. As full records they fill most of the browser's 5 MB, so they are stored as one short string and unpacked
// again on load: everything that reads state.words sees no difference.
const GLIMPSED = { s: 0, iv: 0, due: 0, ease: 2.5, reps: 0, lapses: 0, looks: 0 };
/** Nothing but glimpsed, and no field this version doesn't know (that would be lost)? Written out: it runs for every word at every save. */
function onlyGlimpsed(zh, r) {
  if (r.s !== 0 || r.looks !== 0 || r.reps !== 0 || r.iv !== 0 || r.due !== 0 || r.lapses !== 0 || r.ease !== 2.5) return false;
  if (!(r.seen >= 0 && r.pass >= 0 && r.first >= 0 && r.last >= r.first && r.last < Infinity)) return false;
  let fields = 0;
  for (const _ in r) fields++;
  return fields === 11 && !zh.includes(',') && !zh.includes(';');
}
const MINUTE = 6e4;

/** The state as the text to store. */
export function pack(state) {
  const words = {};
  const glimpsed = [];
  for (const zh of Object.keys(state.words)) {
    const r = state.words[zh];
    if (!onlyGlimpsed(zh, r)) { words[zh] = r; continue; }
    const last = Math.floor(r.last / MINUTE);
    glimpsed.push(`${zh},${r.seen},${r.pass},${last.toString(36)},${(last - Math.floor(r.first / MINUTE)).toString(36)}`);
  }
  return JSON.stringify(glimpsed.length ? { ...state, words, glimpsed: glimpsed.join(';') } : state);
}

function unpackWords(state) {
  if (typeof state.glimpsed === 'string') {
    for (const item of state.glimpsed.split(';')) {
      const [zh, seen, pass, last, ago] = item.split(',');
      if (!zh || !ago) continue;
      const minute = parseInt(last, 36);
      const r = { ...GLIMPSED, seen: Number(seen) || 0, pass: Number(pass) || 0, last: minute * MINUTE, first: (minute - parseInt(ago, 36)) * MINUTE };
      const have = state.words[zh]; // an older version of the app ran in between: it knew nothing of the packed part and started this word again
      if (have) { have.seen = (have.seen || 0) + r.seen; have.pass = (have.pass || 0) + r.pass; have.first = Math.min(have.first || r.first, r.first); } else state.words[zh] = r;
    }
  }
  delete state.glimpsed;
}

const isMap = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
/** Stored text → a state in the current shape. Throws when it can't be one: cut off, or not a save at all. */
export const readSave = (text) => toState(JSON.parse(text));
function toState(saved) {
  if (!isMap(saved)) throw new Error('it holds no progress');
  const state = merge(defaultState(), saved);
  for (const k of ['words', 'history', 'profile', 'settings', 'daily', 'starred']) if (!isMap(state[k])) throw new Error(`"${k}" is damaged`);
  for (const k of ['saved', 'custom', 'speaking']) if (!Array.isArray(state[k])) throw new Error(`"${k}" is damaged`);
  unpackWords(state);
  return migrate(state);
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
  // The "you have a 3-day streak" cards already shown: only today's matters.
  for (const k of Object.keys(state.flags || {})) if (k.startsWith('streak:') && !(now - Date.parse(k.slice(7)) < 7 * 864e5)) delete state.flags[k];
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

// ── what you removed ────────────────────────────────────────────────────────
/** What there is to remove, to compare with at the next save. */
const inventory = (st) => ({
  star: new Set(Object.keys(st.starred || {})), save: new Set(st.saved), custom: new Set(st.custom.map((c) => c.id)), seen: Object.keys(st.history || {}).length,
  muted: new Set(Object.entries(st.profile.channelAffinity || {}).filter(([, v]) => v <= -0.95).map(([ch]) => ch)), // (as isMuted in js/taste.js)
});
/**
 * Write down what has disappeared since the last save (an unstarred word, a deleted link, a reset of the algorithm), so
 * combining with another device doesn't bring it back. Also when you saved, muted or unmuted something, so that the latest
 * of those wins. Worked out here, so no other part of the app has to think of it.
 */
function noteGone(state, before, now) {
  const after = inventory(state);
  const gone = (state.gone ||= {});
  for (const kind of ['star', 'save', 'custom']) {
    for (const k of before[kind]) if (!after[kind].has(k)) (gone[kind] ||= {})[k] = now;
    for (const k of Object.keys(gone[kind] || {})) if (after[kind].has(k)) delete gone[kind][k]; // put back (Undo, or added again)
  }
  if (before.seen && !after.seen) (gone.reset ||= {}).feed = now;
  for (const id of after.save) if (!before.save.has(id)) (state.savedAt ||= {})[id] = now;
  for (const id of before.save) if (!after.save.has(id)) delete state.savedAt?.[id];
  for (const ch of after.muted) if (!before.muted.has(ch)) (gone.mute ||= {})[ch] = now;
  for (const ch of before.muted) if (!after.muted.has(ch)) (gone.unmute ||= {})[ch] = now;
  return after;
}

// ── the store ───────────────────────────────────────────────────────────────
const COPY_EVERY_MS = 36e5; // today's spare copy is brought up to date once an hour

/**
 * storage: localStorage (or anything like it). backups: createBackups() from js/backup.js, or null for none.
 * store.status says how it is going (see js/health.js):
 *   { failing, lost, copies: true | false | null (not tried yet), chars, savedAt }
 * store.problem is set when the save could not be read: { kind: 'damaged', raw }. Nothing is saved until startFresh() or restore().
 */
export function createStore(storage = globalThis.localStorage, { backups = null, now = Date.now, id = newId() } = {}) {
  let state;
  let problem = null;
  const raw = safeGet(storage, KEY);
  try {
    state = raw ? readSave(raw) : migrate(defaultState());
  } catch (err) {
    state = migrate(defaultState());
    problem = { kind: 'damaged', raw, why: err.message };
    safeSet(storage, DAMAGED_KEY, raw); // (no room for a second copy? then the damaged one just stays where it is)
  }
  const settle = () => {
    // The minutes from before devices were told apart: may be shared with another device, so kept apart (see js/merge.js).
    if (!state.dev) { state.dev = newId(); if (Object.keys(state.daily).length) state.days = { ...state.days, old: JSON.parse(JSON.stringify(state.daily)) }; }
    had = inventory(state);
  };
  let had = null;
  settle();
  safeSet(storage, TAB_KEY, id); // from here on this tab writes, and older ones don't

  let timer = null;
  let retry = null;
  let fails = 0;
  let copiedAt = 0;
  const status = { failing: false, lost: false, copies: null, chars: raw?.length || 0, savedAt: 0 };
  const listeners = new Set();
  const statusListeners = new Set();
  const tell = (patch) => {
    const changed = Object.keys(patch).some((k) => status[k] !== patch[k] && k !== 'savedAt' && k !== 'chars');
    Object.assign(status, patch);
    if (changed) statusListeners.forEach((fn) => fn(status));
  };
  /** May this tab write? Another one that was opened later has taken over when its name is there instead. */
  const mayWrite = () => {
    const owner = (safeGet(storage, TAB_KEY) || '').split(' ')[0];
    if (owner && owner !== id) tell({ lost: true });
    return !status.lost;
  };
  const copied = (ok) => { tell({ copies: ok }); return ok; };
  /** Put a whole other state in place (an import, a restored copy, a reset). What it lacks was not "removed" by you. */
  const replaceState = (next) => {
    state = next;
    settle();
    const ok = store.save();
    listeners.forEach((fn) => fn(state));
    return ok;
  };

  const store = {
    get state() { return state; },
    get status() { return status; },
    get problem() { return problem; },
    save() {
      clearTimeout(timer);
      timer = null;
      if (problem || !mayWrite()) return false;
      had = noteGone(state, had, now());
      const text = pack(state);
      let ok = safeSet(storage, KEY, text);
      if (!ok && (safeGet(storage, DAMAGED_KEY) || safeGet(storage, BACKUP_KEY))) { // full: today's progress matters more than these
        safeRemove(storage, DAMAGED_KEY);
        if (status.copies) safeRemove(storage, BACKUP_KEY);
        ok = safeSet(storage, KEY, text);
      }
      if (ok) {
        fails = 0;
        clearTimeout(retry);
        retry = null;
        tell({ failing: false, chars: text.length, savedAt: now() });
        if (backups && now() - copiedAt >= COPY_EVERY_MS) {
          copiedAt = now();
          backups.daily(text, summary(state)).then(() => copied(true), () => copied(false));
        }
        return true;
      }
      fails++;
      console.warn('ShuaShua: could not save progress (storage full or blocked)');
      if (fails >= 2) tell({ failing: true });
      else { retry = setTimeout(() => store.save(), 2000); retry?.unref?.(); } // once can be bad luck: sure after two
      return false;
    },
    saveSoon() {
      if (!timer) timer = setTimeout(() => store.save(), 600);
      listeners.forEach((fn) => fn(state));
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Called when saving starts or stops working, or another tab takes over. */
    onStatus(fn) { statusListeners.add(fn); return () => statusListeners.delete(fn); },
    /** Look again whether another tab took over (the browser told us something changed). → true while this tab writes */
    checkTab: mayWrite,
    /** This tab is going away, and has saved: the next one needn't wait for it. */
    leave() { if (!status.lost && !problem) safeSet(storage, TAB_KEY, `${id} closed`); },
    /** Back from the browser's back/forward memory: fine if nobody wrote meanwhile. → false when the page should reload */
    comeBack() { if (!mayWrite()) return false; safeSet(storage, TAB_KEY, id); return true; },

    exportJSON() {
      return JSON.stringify({ app: 'shuashua', exportedAt: new Date(now()).toISOString(), state }, null, 1);
    },
    /** Read an export without touching anything. → { mine, theirs, both: summaries, exportedAt, incoming, combined } */
    previewImport(text) {
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('This file can\'t be read. It may have been cut off on the way: export it again.'); }
      const from = data?.state ?? data;
      if (!isMap(from) || !from.profile || !from.words) throw new Error('This file is not a ShuaShua export.');
      let incoming;
      try { incoming = toState(from); } catch (err) { throw new Error(`This export is damaged (${err.message}). Your progress here is untouched.`); }
      const combined = mergeStates(state, incoming, now());
      return { mine: summary(state), theirs: summary(incoming), both: summary(combined), exportedAt: data.exportedAt || null, incoming, combined };
    },
    /**
     * Do what the preview showed. how: 'combine' (nothing is lost, so it goes on even if no copy could be kept) or
     * 'replace' (everything here makes way for the file: only with a copy of what was here). → false when it didn't.
     */
    async applyImport(preview, how = 'combine') {
      const kept = await store.keepCopy('an import');
      if (how === 'combine') return replaceState(migrate(mergeStates(state, preview.incoming, now()), now())); // (again, not preview.combined: you may have learned something since)
      if (!kept) return false;
      const days = deviceDays(preview.incoming);
      delete days[state.dev];
      return replaceState({ ...preview.incoming, dev: state.dev, days });
    },
    /** Combine with an export, at once. (The app asks first: previewImport, applyImport.) */
    importJSON(text) {
      const { combined } = store.previewImport(text);
      safeSet(storage, BACKUP_KEY, pack(state));
      replaceState(migrate(combined, now()));
    },

    /** Keep a copy right now, in the roomy place if there is one. → true when it's safe */
    async keepCopy(why) {
      const text = pack(state);
      if (backups) { try { await backups.before(why, text, summary(state)); return copied(true); } catch { copied(false); } }
      return safeSet(storage, BACKUP_KEY, text);
    },
    /** A copy on the spot, without waiting (the page is about to reload). "Undo reset" can restore it. → false when there is no room */
    backup() { return safeSet(storage, BACKUP_KEY, pack(state)); },
    /** Everything back to zero, but never without a copy of what was there. → false when it could not keep one (nothing is reset then) */
    reset({ copied: have = false } = {}) {
      if (!have && !store.backup()) return false;
      replaceState({ ...defaultState(), dev: state.dev });
      return true;
    },
    /** The spare copies, newest first: [{ key, at, why, words, stars, … }]. */
    async copies() {
      await moving;
      const list = backups ? await backups.list().catch(() => { copied(false); return []; }) : [];
      const spot = safeGet(storage, BACKUP_KEY);
      if (spot) { try { list.unshift({ key: BACKUP_KEY, at: 0, why: 'a reset', ...summary(readSave(spot)) }); } catch { /* not readable: not a copy */ } }
      return list;
    },
    /** Put a spare copy back (what is here now is kept as a copy first). → true, or false when that wasn't possible */
    async restore(key) {
      const text = key === BACKUP_KEY ? safeGet(storage, BACKUP_KEY) : await backups?.read(key);
      if (!text) return false;
      const next = readSave(text);
      if (!problem && !(await store.keepCopy('restoring a copy'))) return false;
      problem = null;
      if (key === BACKUP_KEY) safeRemove(storage, BACKUP_KEY);
      return replaceState(next);
    },
    /** Take back the last reset or import. → false when there is nothing to go back to */
    async undoReset() {
      const last = (await store.copies()).find((c) => c.why);
      return last ? store.restore(last.key) : false;
    },
    /** The save was damaged and you chose to begin again. The damaged text stays where it was put aside. */
    startFresh() { problem = null; return replaceState(migrate(defaultState())); },
  };

  // The copy made on the spot before a reset goes to the roomy place, so it doesn't take half of the small one.
  const spot = backups ? safeGet(storage, BACKUP_KEY) : null;
  const moving = spot ? (async () => {
    try { await backups.before('a reset', spot, summary(readSave(spot))); safeRemove(storage, BACKUP_KEY); copied(true); } catch { /* it stays where it is */ }
  })() : Promise.resolve();
  return store;
}

/**
 * The store for the app itself: like createStore, but first a ShuaShua tab that is already open gets a moment to save, and
 * this one hears it when a later tab takes over. (Everything passed in is there for the tests.)
 */
export async function openStore({ storage, backups = null, win = globalThis.window, Channel = globalThis.BroadcastChannel, waitMs = 200 } = {}) {
  if (storage === undefined) { try { storage = globalThis.localStorage; } catch { storage = null; } } // (blocked cookies: even looking at it throws)
  let channel = null;
  try { channel = Channel ? new Channel('shuashua') : null; } catch { /* not in this browser */ }
  const owner = safeGet(storage, TAB_KEY);
  if (channel && owner && !owner.endsWith(' closed')) {
    await new Promise((resolve) => {
      const heard = (e) => { if (e.data?.type === 'saved') resolve(); };
      channel.addEventListener('message', heard);
      channel.postMessage({ type: 'save-please' });
      setTimeout(() => { channel.removeEventListener('message', heard); resolve(); }, waitMs); // it may be long gone (a crash, a phone that closed it)
    });
  }
  const store = createStore(storage, { backups });
  channel?.addEventListener('message', (e) => {
    if (e.data?.type !== 'save-please' || !store.checkTab()) return;
    store.save();
    channel.postMessage({ type: 'saved' });
  });
  win?.addEventListener('storage', (e) => {
    if (e.key === TAB_KEY) store.checkTab();
    else if (e.key === KEY && store.checkTab()) store.save(); // a tab with an older version of the app wrote over our progress: ours is the newer
  });
  win?.addEventListener('pagehide', () => store.leave());
  win?.addEventListener('pageshow', (e) => { if (e.persisted && !store.comeBack()) win.location.reload(); });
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
