// Speech. First choice: clips pre-recorded with natural neural voices (audio/*.mp3, indexed by
// data/audio.json, made by `npm run audio`) — they sound the same on every device and carry
// word timings for karaoke. Fallback, for text you add yourself: the browser's built-in voice
// (Web Speech API), which ranges from excellent (Edge, Chrome) to robotic (eSpeak on Linux).
import { audioKey } from './voices.js';

const MALE = /yunxi|yunyang|yunjian|yunze|yunhao|yunfeng|kangkang|li-?mu|\bhan\b|\bmale\b|男/i;
const DIALECT = /xiaobei|xiaoni|liaoning|shaanxi|sichuan|henan|shandong|cantonese|粤|hong ?kong|\bhk\b/i;
const ROBOTIC = /espeak|speech-?dispatcher|speechd|mbrola|festival|pico/i;

function normLang(l) {
  return String(l || '').replace(/_/g, '-').toLowerCase();
}

function isMandarin(v) {
  const l = normLang(v.lang);
  if (/^(yue|zh-hk|zh-yue)/.test(l) || DIALECT.test(v.name)) return false;
  return /^(zh|cmn)(-|$)/.test(l);
}

const isRobotic = (v) => ROBOTIC.test(`${v.name} ${v.voiceURI}`);

function rank(v) {
  const l = normLang(v.lang);
  let s = 0;
  if (/natural|neural|premium|enhanced/i.test(v.name)) s += 4;
  if (/online/i.test(v.name)) s += 1;
  if (/google/i.test(v.name)) s += 3;
  if (/xiaoxiao|yunxi|xiaoyi|yunyang|tingting|ting-ting|lili|yu-?shu/i.test(v.name)) s += 1.5;
  if (/(zh|cmn)-(cn|hans)/.test(l)) s += 2;
  if (/tw|hant/.test(l)) s -= 1;
  if (isRobotic(v)) s -= 10;
  if (v.localService) s += 0.3;
  return s;
}

/** 60 ms of silence as a WAV blob — played on the first tap so iOS lets us play audio later. */
function silentWav() {
  const n = 480;
  const buf = new ArrayBuffer(44 + n);
  const d = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); d.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, 8000, true); d.setUint32(28, 8000, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); str(36, 'data'); d.setUint32(40, n, true);
  for (let i = 0; i < n; i++) d.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export class TTS {
  constructor() {
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
    this.voices = [];
    this.live = new Set(); // keep utterances referenced (Chrome GC bug cuts them off)
    this.blocked = false;
    this.rec = null; // recorded clips: key → { f: file id, m: [[charEnd, ms]], s/e: slice ms }
    this.byText = new Map();
    this.el = typeof Audio !== 'undefined' ? new Audio() : null;
    if (this.el) this.el.preload = 'auto';
    this.current = null;
    this.fetched = new Set();
    this.offline = false;
    this.onUnavailable = null;
    const recReady = typeof fetch === 'undefined' ? Promise.resolve() : fetch('data/audio.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((db) => {
        if (!db?.items) return;
        this.rec = db.items;
        for (const [k, v] of Object.entries(db.items)) {
          if (k.startsWith('w|')) continue;
          const text = k.slice(k.indexOf('|') + 1);
          if (!this.byText.has(text)) this.byText.set(text, v);
        }
      })
      .catch(() => {});
    const voicesReady = this.supported ? new Promise((resolve) => {
      const load = () => {
        const all = speechSynthesis.getVoices();
        this.voices = all.filter(isMandarin).sort((a, b) => rank(b) - rank(a));
        if (all.length) resolve(this.voices);
      };
      load();
      speechSynthesis.addEventListener?.('voiceschanged', load);
      setTimeout(() => { load(); resolve(this.voices); }, 1800);
    }) : Promise.resolve([]);
    this.ready = Promise.all([voicesReady, recReady]).then(() => this.voices);
  }

  /** A usable browser voice exists (recorded clips don't need one). */
  get hasVoice() { return this.voices.length > 0; }
  get hasRecorded() { return Boolean(this.rec); }
  /** Only robotic system voices (e.g. eSpeak on Linux) are available. */
  get roboticOnly() { return this.voices.length > 0 && this.voices.every(isRobotic); }

  /** Recorded clip for this text, if any. code = voice code from voices.js; py = word reading. */
  recordedFor(text, code = 'n', py = null) {
    if (!this.rec || !text) return null;
    if (code === 'w') return (py && this.rec[`w|${text}|${py}`]) || this.rec[`w|${text}`] || this.byText.get(text) || null;
    return this.rec[audioKey(code, text)] || this.byText.get(text) || this.rec[`w|${text}`] || null;
  }

  canSpeak(text, code) {
    return Boolean(this.recordedFor(text, code)) || (this.supported && this.hasVoice);
  }

  /** Call from a tap handler: lets iOS/Safari play our audio element from then on. */
  unlock() {
    if (this.el && !this.unlocked) {
      this.unlocked = true;
      this.el.src = silentWav();
      this.el.play().catch(() => { this.unlocked = false; });
    }
    if (this.supported) { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { /* ignore */ } }
  }

  voiceFor(gender, preferredURI) {
    const vs = this.voices;
    if (!vs.length) return null;
    const preferred = vs.find((v) => v.voiceURI === preferredURI) || vs[0];
    if (gender === 'm' || gender === 'o') {
      const male = vs.find((v) => MALE.test(v.name));
      return male || preferred;
    }
    if (gender === 'f' || gender === 'c') {
      if (!MALE.test(preferred.name)) return preferred;
      return vs.find((v) => !MALE.test(v.name)) || preferred;
    }
    return preferred;
  }

  /** Pitch tweaks so two speakers sound different even with a single installed voice. */
  pitchFor(gender, voice) {
    const male = voice && MALE.test(voice.name);
    if (gender === 'c') return 1.35;
    if (gender === 'm') return male ? 1 : 0.8;
    if (gender === 'o') return male ? 0.9 : 0.85;
    return male ? 1.2 : 1.05;
  }

  estimate(text, rate = 1) {
    const han = (text.match(/[㐀-鿿]/g) || []).length;
    const latin = (text.match(/[A-Za-z0-9]/g) || []).length;
    const pauses = (text.match(/[，。！？、；：…]/g) || []).length;
    return Math.round((han * 250 + latin * 90 + pauses * 180) / rate + 350);
  }

  /**
   * Speak `text`. Resolves 'done' | 'canceled' | 'blocked' | 'error'.
   * opts: { code (voice code), py (word reading), rate, gender, voiceURI, onStart, onBoundary(charIndex, len) }
   */
  speak(text, opts = {}) {
    const rec = this.el && this.recordedFor(text, opts.code, opts.py);
    if (rec) return this.playRecorded(rec, text, opts);
    this.current?.cancel();
    return this.speakBrowser(text, opts);
  }

  playRecorded(rec, text, opts) {
    this.cancel();
    const el = this.el;
    const marks = rec.m || [];
    let mi = 0;
    let raf = 0;
    let settled = false;
    const ctl = { cancel: () => { if (!settled) { el.pause(); finish('canceled'); } } };
    let resolveP;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(raf);
      el.onended = null;
      el.onerror = null;
      if (this.current === ctl) this.current = null;
      resolveP(r);
    };
    ctl.promise = new Promise((resolve) => { resolveP = resolve; });
    const start = (rec.s || 0) / 1000;
    const tick = () => {
      if (settled) return;
      const t = (el.currentTime - start) * 1000;
      while (mi < marks.length && marks[mi][1] <= t + 40) { opts.onBoundary?.(marks[mi][0] - 1, 1); mi++; }
      if (rec.e != null && el.currentTime * 1000 >= rec.e) { el.pause(); finish('done'); return; }
      raf = requestAnimationFrame(tick);
    };
    // The recording exists but won't load (offline, or the app server stopped): retry once, then
    // fall back — but never to a robotic device voice (see unavailable()).
    // A load error and the rejected play() both report the same failure; each attempt counts once.
    let attempt = 0;
    let failing = false;
    const failed = (why, a) => {
      if (settled || failing || a !== attempt) return;
      if (attempt === 1) { load(`?retry=${Date.now()}`); return; }
      failing = true;
      this.unavailable(text, opts, why).promise.then(finish);
    };
    const load = (bust = '') => {
      const a = ++attempt;
      el.onerror = () => failed('load error', a);
      el.src = `audio/${rec.f}.mp3${bust}${rec.s != null ? `#t=${start}` : ''}`;
      el.playbackRate = Math.min(1.6, Math.max(0.5, (opts.rate ?? 0.9) / 0.9));
      el.preservesPitch = true;
      el.webkitPreservesPitch = true;
      el.play().then(() => {
        if (settled || a !== attempt) return;
        this.blocked = false;
        this.offline = false;
        opts.onStart?.();
        raf = requestAnimationFrame(tick);
      }).catch((err) => {
        if (settled || a !== attempt) return;
        if (err?.name === 'NotAllowedError') { this.blocked = true; finish('blocked'); }
        else if (err?.name === 'AbortError') finish('canceled');
        else failed(err?.name || 'error', a);
      });
    };
    el.onended = () => finish('done');
    this.current = ctl;
    load();
    return ctl;
  }

  /**
   * A recording that should exist couldn't be played. Use a natural device voice if there is one
   * (Chrome, Edge, Safari), otherwise stay silent and let the karaoke run on its own: an eSpeak-style
   * robotic voice is worse than nothing. onUnavailable lets the app explain what happened.
   */
  unavailable(text, opts, why) {
    this.offline = true;
    console.warn(`ShuaShua: recording for "${text.slice(0, 24)}" unavailable (${why})`);
    this.onUnavailable?.(why);
    const voice = this.supported && this.voices.length ? this.voiceFor(opts.gender, opts.voiceURI) : null;
    if (voice && !isRobotic(voice)) return this.speakBrowser(text, opts);
    return this.silent(text, opts);
  }

  /** Timed silence the length of the line, so captions still advance. */
  silent(text, opts = {}) {
    let timer = 0;
    let done = null;
    const promise = new Promise((resolve) => {
      done = resolve;
      opts.onStart?.();
      timer = setTimeout(() => resolve('done'), this.estimate(text, opts.rate ?? 0.9));
    });
    const ctl = { promise, cancel: () => { clearTimeout(timer); done?.('canceled'); } };
    this.current = ctl;
    return ctl;
  }

  /** Warm the offline cache with the recordings for upcoming lines (the service worker keeps them). */
  prefetch(lines) {
    if (!this.rec || typeof fetch === 'undefined' || navigator.connection?.saveData) return;
    for (const { text, code } of lines) {
      const rec = this.recordedFor(text, code);
      if (!rec || this.fetched.has(rec.f)) continue;
      this.fetched.add(rec.f);
      fetch(`audio/${rec.f}.mp3`).catch(() => this.fetched.delete(rec.f));
    }
  }

  /** Every recording file (for "Save all audio for offline"). */
  allFiles() {
    return this.rec ? [...new Set(Object.values(this.rec).map((r) => r.f))] : [];
  }

  speakBrowser(text, opts = {}) {
    if (!this.supported || !this.voices.length) return { promise: Promise.resolve('error'), cancel() {} };
    const voice = this.voiceFor(opts.gender, opts.voiceURI);
    // Robotic engines (eSpeak) race through Chinese — slow them down a lot.
    const rate = (opts.rate ?? 0.9) * (voice && isRobotic(voice) ? 0.72 : 0.92);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang || 'zh-CN';
    if (voice) u.voice = voice;
    u.rate = rate;
    u.pitch = opts.pitch ?? this.pitchFor(opts.gender, voice);
    this.live.add(u);
    let settled = false;
    let startTimer, maxTimer;
    const promise = new Promise((resolve) => {
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(startTimer);
        clearTimeout(maxTimer);
        this.live.delete(u);
        resolve(result);
      };
      u.onstart = () => {
        this.blocked = false;
        clearTimeout(startTimer);
        opts.onStart?.();
        maxTimer = setTimeout(() => finish('done'), this.estimate(text, rate) * 2.5 + 4000);
      };
      u.onboundary = (e) => opts.onBoundary?.(e.charIndex, e.charLength);
      u.onend = () => finish('done');
      u.onerror = (e) => {
        if (e.error === 'not-allowed') { this.blocked = true; finish('blocked'); }
        else finish(e.error === 'interrupted' || e.error === 'canceled' ? 'canceled' : 'error');
      };
      try {
        if (speechSynthesis.paused) speechSynthesis.resume();
        speechSynthesis.speak(u);
      } catch {
        finish('error');
      }
      // Some browsers silently refuse to speak before the first tap.
      startTimer = setTimeout(() => { if (!settled && !speechSynthesis.speaking) { this.blocked = true; speechSynthesis.cancel(); finish('blocked'); } }, 2500);
    });
    return { promise, cancel: () => { if (!settled) speechSynthesis.cancel(); } };
  }

  cancel() {
    this.current?.cancel();
    if (this.supported) speechSynthesis.cancel();
  }
}
