// Lazy loader for the YouTube IFrame Player API + helpers for links/thumbnails, plus the small pure
// helpers the video cards use (clip windows, failure kinds, "moment" clips). No DOM in here, so
// they are easy to test (tools/tests/ui.test.mjs).
import { PERMANENT_ERRORS } from './store.js';

let apiPromise = null;

export function loadYT() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error('YouTube could not load (offline or blocked)')); };
    document.head.append(s);
    setTimeout(() => { if (!window.YT?.Player) { apiPromise = null; reject(new Error('YouTube took too long to load')); } }, 15000);
  });
  return apiPromise;
}

/** Accepts watch / shorts / youtu.be / embed URLs or a bare 11-char id. */
export function parseYouTube(input) {
  const s = String(input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return { id: s, short: false };
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return { id: u.pathname.slice(1, 12), short: false, start: Number(u.searchParams.get('t')) || 0 };
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const short = u.pathname.match(/^\/shorts\/([\w-]{11})/);
      if (short) return { id: short[1], short: true };
      const emb = u.pathname.match(/^\/(?:embed|live)\/([\w-]{11})/);
      if (emb) return { id: emb[1], short: false };
      const v = u.searchParams.get('v');
      if (v && /^[\w-]{11}$/.test(v)) return { id: v, short: false, start: parseInt(u.searchParams.get('t'), 10) || 0 };
    }
  } catch { /* not a URL */ }
  return null;
}

export function parseInstagram(input) {
  try {
    const u = new URL(String(input || '').trim());
    if (!/(^|\.)instagram\.com$/.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/(?:[\w.]+\/)?(reel|reels|p|tv)\/([\w-]+)/);
    return m ? { code: m[2], kind: m[1] === 'p' ? 'p' : 'reel' } : null;
  } catch { return null; }
}

export const ytThumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
export const ytUrl = (id, short) => (short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`);

// ── failures ────────────────────────────────────────────────────────────────
/** YouTube errors that never go away (bad id, removed, embedding not allowed). Anything else can be retried. */
export const isPermanentError = (code) => PERMANENT_ERRORS.includes(Number(code));

/** What to remember when a video fails (state.broken[vid]): the time, and YouTube's error number or 'load'. */
export const brokenEntry = (code, now = Date.now()) => ({ t: now, code: code ?? 'load' });

// ── clip windows ("best bit") ────────────────────────────────────────────────
// Long videos only have subtitles for one part, [start, end] in seconds (v.win, or the same on the
// subtitle index entry). The card plays just that part and loops it, like the end of a Short.

/** The window to play: [start, end] or null (play the whole video). `dur` (if known) caps the end. */
export function clipWindow(v, dur = 0) {
  const w = v?.win ?? v?.subInfo?.win;
  if (!Array.isArray(w) || w.length < 2) return null;
  const a = Math.max(0, Number(w[0]));
  let b = Number(w[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (dur > 0) b = Math.min(b, dur);
  return b - a >= 3 ? [a, b] : null; // a sliver is not worth cutting a video down to
}

/**
 * Where "Open on YouTube" (More menu) and "Watch there" (when a video won't play) go: the video, from
 * the start of its best bit when only that part is shown. A Short without a window opens as a Short.
 */
export function watchUrl(v) {
  if (v.platform === 'ig' && v.code && !v.url) return `https://www.instagram.com/${v.kind === 'p' ? 'p' : 'reel'}/${v.code}/`;
  const w = clipWindow(v);
  if (w) return `https://www.youtube.com/watch?v=${v.vid}&t=${Math.floor(w[0])}s`;
  return v.url || ytUrl(v.vid, v.short);
}

/** How far through the video (or through its window) we are: 0..1, for the progress bar. */
export function playFraction(t, win, dur = 0) {
  const a = win ? win[0] : 0;
  const b = win ? win[1] : dur;
  return b > a ? Math.max(0, Math.min(1, (t - a) / (b - a))) : 0;
}

/** A tap at `frac` (0..1) along the progress bar → seconds, inside the window when there is one. */
export const windowTime = (frac, win, dur = 0) => (win ? win[0] + frac * (win[1] - win[0]) : frac * dur);

/** Keep a seek inside the window (a little before the end, so it does not run out at once). */
export const seekWithin = (t, win) => (win ? Math.max(win[0], Math.min(t, win[1] - 0.5)) : Math.max(0, t));

/**
 * Where we are against the window: 'end' (reached the end: loop back), 'before' (somehow ahead of
 * the start: move into it) or null. The end is called a little early (the 200 ms poll is coarse).
 */
export function windowEdge(t, win) {
  if (!win) return null;
  if (t >= win[1] - 0.35) return 'end';
  if (t < win[0] - 1.5) return 'before';
  return null;
}

/** How long to expect someone to stay on a video card (ms): the window, a Short, or up to 90 s. */
export function expectedMs(v, dur = v?.dur || 0) {
  const w = clipWindow(v, dur);
  if (w) return Math.round((w[1] - w[0]) * 1000);
  if (v?.short) return (dur || 40) * 1000;
  return Math.min((dur || 120) * 1000, 90000);
}

// ── moments: a few seconds of the video a word was heard in ───────────────────
/** A quiz spec's clip { vid, start, end } → the part to play (a little before and after), or null. */
export function momentWindow(clip, { before = 0.4, after = 0.3, maxLen = 12 } = {}) {
  if (!clip || !/^[\w-]{11}$/.test(String(clip.vid || ''))) return null;
  const s = Number(clip.start);
  const e = Number(clip.end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
  const start = Math.max(0, s - before);
  return { vid: clip.vid, start, end: Math.min(e + after, start + maxLen) };
}
