// ⭐ Starred words: the ones you've marked as important to you. They stand out wherever they appear (a gold star
// in subtitles), come back sooner (and more often) in your reviews, have their own list in Words, and come back in
// "⭐ a word you starred" cards. A star also keeps where you starred it (the video, the subtitle line and when it's
// said, or the lesson line), so the word comes back with its scene. DOM-free (tested in Node).
//
// state.starred: zh → { t: starred at, last: last starred or moment added, py, g (gloss), seen?: last shown in a card,
//                       ok?/miss?: answers in those cards, m: [moment, …] newest first }
// moment: { vid?, start?, end?, item?, line (the line in the app's token format), en?, title?, t }

export const MAX_MOMENTS = 6; //  per word: the newest ones are kept
export const MAX_STARRED = 2000;

const VID = /^[\w-]{11}$/;
const str = (s, max) => (typeof s === 'string' ? s.slice(0, max) : '');

/** Subtitle tokens → the app's line format (今天[jīn tiān] 我们[wǒ men]…), to keep a moment's line and draw it again later. */
export function lineOf(tokens) {
  return (tokens || []).map((t) => {
    if (t.t !== 'w') return String(t.text || '').replace(/[[\]|]/g, ' ');
    const g = t.name ? `|@${String(t.gloss || '').replace(/[[\]|]/g, ' ')}` : t.gloss ? `|${String(t.gloss).replace(/[[\]|]/g, ' ')}` : '';
    return `${t.zh}[${(t.py || []).join(' ')}${g}]`;
  }).join(' ').replace(/\s+/g, ' ').trim();
}

/** A moment worth keeping, tidied: a video moment needs its id and times, any moment needs its line. null otherwise. */
export function cleanMoment(m, now = Date.now()) {
  if (!m || typeof m !== 'object') return null;
  const line = str(m.line, 600);
  const out = { line, t: Number.isFinite(m.t) ? m.t : now };
  if (VID.test(String(m.vid || ''))) {
    const start = Number(m.start);
    const end = Number(m.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    Object.assign(out, { vid: m.vid, start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 });
  } else if (m.item) out.item = str(String(m.item), 80);
  if (!out.vid && !line) return null;
  if (m.en) out.en = str(m.en, 300);
  if (m.title) out.title = str(m.title, 120);
  return out;
}

/** The same moment: the same line of the same video (or lesson). */
export const sameMoment = (a, b) => Boolean(a && b && (a.vid || b.vid ? a.vid === b.vid && Math.abs((a.start ?? -1) - (b.start ?? -2)) < 0.5 : a.item === b.item && a.line === b.line));

export const isStarred = (state, zh) => Boolean(zh && state.starred && Object.prototype.hasOwnProperty.call(state.starred, zh));
export const starredCount = (state) => Object.keys(state.starred || {}).length;
export const hasMoment = (state, zh, m) => Boolean(isStarred(state, zh) && m && state.starred[zh].m.some((x) => sameMoment(x, m)));

/**
 * Star a word, with the moment you're in if there is one. Starring it again somewhere else keeps that moment too.
 * → { added: a new moment was kept, first: the word wasn't starred before }
 */
export function star(state, zh, { py = '', gloss = '', moment = null } = {}, now = Date.now()) {
  if (!zh) return { added: false, first: false };
  const starred = (state.starred ||= {});
  const first = !isStarred(state, zh);
  const e = first ? { t: now, last: now, py: str(py, 60), g: str(gloss, 200), m: [] } : starred[zh];
  if (!e.py && py) e.py = str(py, 60);
  if (!e.g && gloss) e.g = str(gloss, 200);
  const m = cleanMoment(moment, now);
  let added = false;
  if (m && !e.m.some((x) => sameMoment(x, m))) {
    e.m = [m, ...e.m].slice(0, MAX_MOMENTS);
    added = true;
  }
  e.last = now;
  starred[zh] = e;
  // A very long list drops the words starred longest ago.
  const keys = Object.keys(starred);
  if (keys.length > MAX_STARRED) keys.sort((a, b) => starred[a].last - starred[b].last).slice(0, keys.length - MAX_STARRED).forEach((k) => delete starred[k]);
  return { added, first };
}

/** Unstar: the word and its moments go. → what was removed (to undo with restore), or null. */
export function unstar(state, zh) {
  if (!isStarred(state, zh)) return null;
  const e = state.starred[zh];
  delete state.starred[zh];
  return e;
}
/** Put an unstarred word back exactly as it was (Undo). */
export function restore(state, zh, entry) {
  if (zh && entry) (state.starred ||= {})[zh] = entry;
}

/** Forget one moment of a starred word (the word stays starred). */
export function removeMoment(state, zh, moment) {
  if (!isStarred(state, zh)) return false;
  const e = state.starred[zh];
  const n = e.m.length;
  e.m = e.m.filter((x) => !sameMoment(x, moment));
  return e.m.length < n;
}

/** Every starred word, most recently starred first: [{ zh, t, last, py, g, m, … }]. */
export function starredWords(state) {
  return Object.entries(state.starred || {}).map(([zh, e]) => ({ zh, ...e })).sort((a, b) => b.last - a.last);
}

/** The newest video moment of a starred word that can still play ({ vid, start, end }), or null. */
export function starredClip(state, zh, skip = () => false) {
  const m = isStarred(state, zh) ? state.starred[zh].m.find((x) => x.vid && !skip(x.vid)) : null;
  return m ? { vid: m.vid, start: m.start, end: m.end } : null;
}

/** A card about a starred word was shown or answered: remember when, and how it went. */
export function noteStarSeen(state, zh, correct = null, now = Date.now()) {
  if (!isStarred(state, zh)) return;
  const e = state.starred[zh];
  e.seen = now;
  if (correct === true) e.ok = (e.ok || 0) + 1;
  if (correct === false) e.miss = (e.miss || 0) + 1;
}

/** Where in the video a moment is, like 0:42 or 1:03:05. */
export function clockTime(s) {
  const t = Math.max(0, Math.floor(Number(s) || 0));
  const hh = Math.floor(t / 3600);
  const mm = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}
