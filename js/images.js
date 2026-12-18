// Photos for story backgrounds and picture cards (data/images.json, made by
// tools/fetch-images.mjs). Openly licensed Wikimedia Commons images, hot-linked with credit.
import { h } from './ui.js';

let IMAGES = {};
export async function loadImages() {
  try {
    const r = await fetch('data/images.json', { cache: 'no-cache' });
    if (r.ok) IMAGES = (await r.json()).items || {};
  } catch { /* offline: cards fall back to gradients */ }
  return IMAGES;
}

export const imageFor = (key) => IMAGES[key] || null;
export const pictureWords = () => Object.keys(IMAGES).filter((k) => k.startsWith('word:')).map((k) => k.slice(5));

/** Full-bleed photo layer with a credit line. onFail lets the card fall back to its gradient. */
export function photoLayer(img, { onFail } = {}) {
  const pic = h('img.photo', { src: img.src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  const layer = h('div.card-photo', { 'aria-hidden': 'true' }, pic, h('div.photo-shade'));
  pic.addEventListener('error', () => { layer.remove(); onFail?.(); });
  pic.addEventListener('load', () => layer.classList.add('loaded'));
  return layer;
}

export function credit(img, emoji = '📷') {
  return h('a.photo-credit', { href: img.link || img.src, target: '_blank', rel: 'noopener', onclick: (e) => e.stopPropagation(), title: img.title || '' },
    `${emoji} ${img.by} · ${img.lic} · Wikimedia`);
}

// ── moving backgrounds for 配音 reels (data/videos-cc.json, made by tools/fetch-videos.mjs) ──
let MOTION = {};
export async function loadMotion() {
  try {
    const r = await fetch('data/videos-cc.json', { cache: 'no-cache' });
    if (r.ok) MOTION = (await r.json()).items || {};
  } catch { /* offline: reels show their gradient */ }
  return MOTION;
}
export const motionFor = (key) => MOTION[key] || null;

/**
 * Full-bleed muted video loop (the narration is our own audio). Only downloads once the card
 * is played, loops a ≤45 s window so long clips stay light, and frees the stream on release().
 */
export function motionLayer(m) {
  const video = h('video.photo.motion', { preload: 'none', poster: m.poster || null, 'aria-hidden': 'true', disablepictureinpicture: true, disableremoteplayback: true });
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  const layer = h('div.card-photo.card-motion.loaded', { 'aria-hidden': 'true' }, video, h('div.photo-shade'));
  const start = m.t || 0;
  const span = Math.max(4, Math.min((m.dur || 30) - start, 45));
  const first = m.webm && video.canPlayType('video/webm; codecs="vp9"') ? m.webm : m.mp4 || m.webm;
  let loaded = false;
  let want = false;
  video.addEventListener('loadedmetadata', () => { if (start && video.currentTime < start) video.currentTime = start; });
  video.addEventListener('timeupdate', () => { if (video.currentTime > start + span) video.currentTime = start; });
  video.addEventListener('ended', () => { video.currentTime = start; if (want) video.play().catch(() => {}); });
  video.addEventListener('error', () => {
    // webm refused (older Safari) → try the H.264 copy; otherwise the poster stays up.
    if (loaded && m.mp4 && video.currentSrc !== m.mp4 && !video.src.endsWith(m.mp4)) { video.src = m.mp4; if (want) video.play().catch(() => {}); }
  });
  return {
    el: layer,
    /** Next in line: start buffering so the swipe lands on moving footage, not a poster. */
    warm() { if (!loaded) { video.preload = 'auto'; video.src = first; loaded = true; } },
    play() { want = true; if (!loaded) { video.src = first; loaded = true; } video.play().catch(() => {}); },
    pause() { want = false; video.pause(); },
    release() { want = false; video.pause(); if (loaded) { video.removeAttribute('src'); video.load(); loaded = false; } },
  };
}
