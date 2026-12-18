// ShuaShua's own subtitles for library videos: timed lines of tap-able hanzi + pinyin with the English
// line. They're made on your computer (`npm run dev` → speech recognition + translation, see
// tools/subs-service.mjs) and saved in data/subs/; the deployed site gets them when they're sent to
// GitHub. A video only enters the feed once its subtitles are listed in data/subs/index.json.
// A long video is only subtitled in one stretch of about a minute: its record and index entry then
// carry `win: [start, end]` (seconds), and that stretch is what the feed plays.
import { parseLine } from './text.js';

const INDEX = {}; // vid → { l: 'en' | 'zh', n, lv: [hsk1, hsk2, hsk3, 4+], w: 'words it uses', win? }
let NONE = {}; // vid → time we learned it has no speech (so no subtitles are possible)
let server = null; // the dev server's subtitle status, when the app is served by `npm run dev`
let sayOn = false; // the dev server can record words on demand (tools/say.mjs; never on the deployed site)

/** A subtitle file with almost no speech in it (a couple of words) is as good as none. */
export const MIN_SUB_WORDS = 15;
/** "Has usable subtitles": the one test the feed, the supply count and the recommender all share. */
export const hasSubs = (v) => Boolean(v?.subInfo && (v.subInfo.n ?? 0) >= MIN_SUB_WORDS);

async function fetchIndex() {
  return fetch('data/subs/index.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
}

let version = 0; // goes up every time the index (or its "no speech" list) changes in any way

/** Counts changes to what's known about subtitles: compare before and after a refresh to see if anything moved. */
export const subsVersion = () => version;

const sameKeys = (a, b) => { const x = Object.keys(a), y = Object.keys(b); return x.length === y.length && x.every((k) => k in b); };

function apply(idx) {
  const added = [];
  for (const [vid, e] of Object.entries(idx?.videos || {})) {
    const next = typeof e === 'string' ? { l: e } : e;
    // New to the index, or a thin file that was made again and now has real speech: it can join the feed.
    if (!INDEX[vid] || (!hasSubs({ subInfo: INDEX[vid] }) && hasSubs({ subInfo: next }))) added.push(vid);
    if (JSON.stringify(INDEX[vid]) !== JSON.stringify(next)) version++;
    INDEX[vid] = next;
  }
  // The PC found no speech in a video (or a video it had given up on now has subtitles): that is a change too,
  // even when no new subtitled video joined (the ＋ Add page shows it).
  if (idx?.none) {
    if (!sameKeys(NONE, idx.none)) version++;
    NONE = idx.none;
  }
  return added;
}

export async function loadSubsIndex() {
  const [idx] = await Promise.all([fetchIndex(), serverStatus()]);
  apply(idx);
  return INDEX;
}

/**
 * Re-read the index (new subtitles made on your PC, or published to the site). → ids that are new (or
 * just got real speech). Use subsVersion() to tell whether anything else changed (e.g. a video found to have no speech).
 */
export async function refreshSubsIndex() {
  return apply(await fetchIndex());
}

/** The dev server's status (null when the app isn't served by `npm run dev`, e.g. on GitHub Pages). */
export async function serverStatus() {
  const st = await fetch('api/status', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  server = st?.app === 'shuashua' && st.subs?.enabled ? st.subs : st?.app === 'shuashua' ? { ...st.subs, enabled: false } : null;
  // Off while recording keeps failing (no internet): taps then go straight to the next way of saying it.
  sayOn = Boolean(st?.app === 'shuashua' && st.say?.enabled && !st.say.failing);
  return server;
}

// Every POST carries X-ShuaShua: the dev server only accepts requests that have it, so a random web
// page open in another tab can't make it do anything.
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ShuaShua': '1' }, body: JSON.stringify(body) })
  .then((r) => r.json().catch(() => ({}))).catch(() => null);

/** The wish list holds at most this many videos (best first); the PC works through it on its own. */
export const WISH_MAX = 120;
/**
 * Ask the dev server to make subtitles for these videos next (the ones the feed would like to show),
 * plus the YouTube videos you added yourself in ＋ Add (`custom`: [{ id, title, short }]).
 */
export const wantSubs = (vids, level, custom = []) => (server?.enabled
  // custom is always sent, even empty: the server keeps the last list it got, so an empty one tells it your
  // added videos are all done (or removed) instead of leaving it working on an old list.
  ? post('api/subs/want', { ids: vids.slice(0, WISH_MAX), custom, level })
  : Promise.resolve(null));
/** Send new subtitles to GitHub now (→ the site on your phone). */
export const publishSubs = () => post('api/publish', {});
export const setServerConfig = (patch) => post('api/config', patch);
/** Can the PC record a word right now? */
export const canRecord = () => sayOn;
/** Have the PC record `text` with the voice for `code` → { f: 'x/<id>' } (play audio/<f>.mp3), or null. */
export async function recordSpeech(text, code = 'w') {
  if (!sayOn) return null;
  const r = await post('api/say', { text, code });
  if (r?.ok && typeof r.f === 'string' && /^x\/[0-9a-f]{12}$/.test(r.f)) return { f: r.f };
  if (r && !r.ok && /couldn't record|isn't working/.test(r.detail || '')) sayOn = false; // offline: stop asking until the next status check
  return null;
}
export const deployInfo = () => fetch('api/deploy', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

export const subsInfo = (vid) => INDEX[vid] || null;
export const subsNone = (vid) => Boolean(NONE[vid]);
export const subsServer = () => server;
/** How many videos have usable subtitles (made so far, library or not). */
export const subsCount = () => Object.values(INDEX).filter((e) => hasSubs({ subInfo: e })).length;

const cache = new Map();
const validWin = (w) => Array.isArray(w) && w.length >= 2 && Number.isFinite(w[0]) && Number.isFinite(w[1]) && w[1] > w[0];
/** A record's lines as tap-able cues. A long video's record also says which stretch was subtitled: `cues.win`. */
const parse = (rec) => {
  const cues = rec?.cues?.map(([start, end, line, en]) => ({ start, end, tokens: parseLine(line), en })) || null;
  if (cues && validWin(rec.win)) cues.win = [rec.win[0], rec.win[1]];
  return cues;
};

/**
 * → [{ start, end, tokens, en }] (times are in the video's own timeline) or null.
 * A miss is remembered for a few minutes so a card doesn't keep asking; `fresh` asks again right now.
 */
export function loadSubs(vid, { fresh = false } = {}) {
  if (fresh) cache.delete(vid);
  if (cache.has(vid)) return cache.get(vid);
  // Only videos listed in the index have a subtitle file; asking for any other would just 404.
  const p = (INDEX[vid] ? fetch(`data/subs/${vid}.json`).then((r) => (r.ok ? r.json() : null)).then(parse) : Promise.resolve(null))
    .catch(() => null)
    .then((cues) => {
      if (!cues) {
        // An indexed video's file should exist: a failed fetch (network) isn't remembered, the next ask
        // tries again. A video with no subtitles yet is remembered for a few minutes.
        if (INDEX[vid]) { if (cache.get(vid) === p) cache.delete(vid); } else setTimeout(() => { if (cache.get(vid) === p) cache.delete(vid); }, 5 * 60e3)?.unref?.();
      }
      return cues;
    });
  cache.set(vid, p);
  return p;
}
