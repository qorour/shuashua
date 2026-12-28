// Plays a list of lines through TTS with karaoke highlighting. Shared by every card that
// has Chinese lines (stories, dialogues, facts, grammar examples, slang, speaking).
import { SLOW } from '../tts.js';
import { afterSheetCloses } from './base.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class LinePlayer {
  /**
   * lines: [{ data: {zh, speaker}, charMap: Element[], el: Element, enEl?: Element }]
   * opts: { cast, onLine(i), onDone(), onBlocked(), onNoVoice(), gap }
   */
  constructor(app, lines, opts = {}) {
    this.app = app;
    this.lines = lines;
    this.opts = opts;
    this.idx = 0;
    this.run = 0;
    this.playing = false;
    this.slow = false;
    this.cancelCurrent = null;
    this.timer = null;
    this.finished = false;
  }

  /** Recorded-voice code for a line (speaker's voice, else the item's narrator). */
  codeFor(L) {
    return (L.data.speaker && this.opts.codes?.[L.data.speaker]) || this.opts.narrator || 'n';
  }

  get rate() {
    const base = this.rateOverride || this.app.state.settings.rate || 0.9;
    return this.slow ? Math.max(0.5, base * SLOW) : base;
  }

  async play(from = this.idx) {
    const tts = this.app.tts;
    await tts.ready;
    if (!this.lines.some((l) => tts.canSpeak(l.data.zh, this.codeFor(l)))) { this.opts.onNoVoice?.(); return; }
    const run = ++this.run;
    this.playing = true;
    this.opts.onState?.(true);
    for (let i = Math.max(0, from); i < this.lines.length; i++) {
      if (run !== this.run) return;
      this.idx = i;
      // A sheet can come up between two lines (a word you tapped just as one ended): the next one must not talk over it.
      if (document.querySelector('.sheet-back')) { this.interrupted(i); return; }
      this.opts.onLine?.(i);
      const res = await this.speakLine(i, run);
      if (run !== this.run) return;
      if (res === 'canceled') { this.interrupted(i); return; }
      if (res === 'blocked') { this.stop(); this.opts.onBlocked?.(); return; }
      if (res === 'error' && !tts.canSpeak(this.lines[i].data.zh, this.codeFor(this.lines[i]))) { this.stop(); this.opts.onNoVoice?.(); return; }
      await sleep(this.opts.gap ?? 380);
    }
    if (run !== this.run) return;
    this.playing = false;
    this.finished = true;
    this.opts.onState?.(false);
    this.opts.onDone?.();
  }

  /** You tapped a word (something else is being said, or its sheet is up). Like a video, wait for the sheet, then say line i. */
  interrupted(i) {
    this.stop();
    const mine = this.run;
    if (document.querySelector('.sheet-back')) afterSheetCloses(() => { if (this.run === mine) this.play(i); });
  }

  speakLine(i, run) {
    const L = this.lines[i];
    const text = L.data.zh;
    const marks = L.charMap || [];
    marks.forEach((m) => m?.classList.remove('said'));
    L.el?.classList.add('speaking');
    const markTo = (n) => { for (let k = 0; k < Math.min(n, marks.length); k++) marks[k]?.classList.add('said'); };
    let gotBoundary = false;
    const st = this.app.state.settings;
    const gender = this.opts.cast?.[L.data.speaker]?.voice;
    const { promise, cancel } = this.app.tts.speak(text, {
      code: this.codeFor(L),
      rate: this.rate,
      gender,
      voiceURI: st.voiceURI,
      onStart: () => {
        const t0 = performance.now();
        const total = this.app.tts.estimate(text, this.rate);
        clearInterval(this.timer);
        // Not every voice reports word boundaries: fall back to an even sweep.
        this.timer = setInterval(() => {
          if (gotBoundary || run !== this.run) return clearInterval(this.timer);
          markTo(Math.floor(((performance.now() - t0) / total) * marks.length));
        }, 90);
      },
      onBoundary: (ci, len) => { gotBoundary = true; markTo(ci + (len || 1)); },
    });
    this.cancelCurrent = cancel;
    return promise.then((res) => {
      clearInterval(this.timer);
      L.el?.classList.remove('speaking');
      if (res === 'done') { markTo(marks.length); L.el?.classList.add('done'); L.enEl?.classList.add('revealed'); }
      return res;
    });
  }

  stop() {
    this.run++;
    this.playing = false;
    clearInterval(this.timer);
    this.cancelCurrent?.();
    this.lines.forEach((l) => l.el?.classList.remove('speaking'));
    this.opts.onState?.(false);
  }

  toggle() {
    if (this.playing) { this.stop(); return; }
    const from = this.finished ? 0 : this.idx;
    this.finished = false;
    this.play(from);
  }

  goto(i) {
    const n = Math.max(0, Math.min(this.lines.length - 1, i));
    this.stop();
    this.idx = n;
    this.finished = false;
    this.opts.onLine?.(n);
    this.play(n);
  }

  replay() { this.goto(0); }
}
