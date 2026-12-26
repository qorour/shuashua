// Speaking practice: listen → say it → see which characters the recognizer heard, replay
// yourself next to the model voice, and (beta) compare your pitch curve with the tones.
import { h, icon, sheet, toast } from '../ui.js';
import { renderLine, renderEnglish, pinyinText } from '../render.js';
import { canRecognize, canRecord, recognize, record, scoreAttempt } from '../speech.js';
import { pitchTrack, toSemitones, referenceContour } from '../pitch.js';
import { parseSyllable } from '../pinyin.js';
import { shell, standardRail } from './base.js';
import { bump } from '../store.js';
import { recordSkill } from '../skills.js';
import { lineCode } from '../voices.js';
import { SLOW, NORMAL_RATE } from '../tts.js';

/** The reusable practice panel. Returns { el, stop }. */
export function speakPanel(app, line, item, { onResult } = {}) {
  const st = app.state;
  const r = renderLine(line.tokens, app, { big: true });
  const out = h('div.sp-result', { 'aria-live': 'polite' });
  const curve = h('div.sp-curve', { hidden: true });
  let lastBlob = null;
  let active = null;

  const listen = (rate) => app.tts.speak(line.zh, { code: lineCode(item, line), rate, voiceURI: st.settings.voiceURI });
  const listenBtn = h('button.btn', { onclick: (e) => { e.stopPropagation(); listen(st.settings.rate); } }, icon('sound'), ' Listen');
  const slowBtn = h('button.btn.ghost', { onclick: (e) => { e.stopPropagation(); listen(NORMAL_RATE * SLOW); } }, '🐢 Slow');
  const micBtn = h('button.btn.primary.mic', { onclick: (e) => { e.stopPropagation(); go(); } }, icon('mic'), canRecognize() ? ' Say it' : ' Record');
  const mineBtn = h('button.btn.ghost', { hidden: true, onclick: (e) => { e.stopPropagation(); if (lastBlob) new Audio(URL.createObjectURL(lastBlob)).play(); } }, '▶ Me');
  const curveBtn = h('button.btn.ghost', { hidden: true, onclick: (e) => { e.stopPropagation(); showCurve(); } }, '📈 Tone curve');

  async function go() {
    if (active) { active.stop(); return; }
    app.tts.cancel();
    out.replaceChildren(h('span.muted', 'Listening… speak now'));
    micBtn.classList.add('rec');
    micBtn.replaceChildren(icon('mic'), ' Stop');
    let rec = null;
    try { if (canRecord()) rec = await record({ maxMs: 9000 }); } catch { rec = null; }
    if (canRecognize()) {
      const sr = recognize({ onInterim: (t) => out.replaceChildren(h('span.muted', t || 'Listening…')) });
      active = { stop: () => { sr.stop(); rec?.stop(); } };
      try {
        const res = await sr.promise;
        rec?.stop();
        const best = [res.text, ...(res.alternatives || [])].map((t) => ({ t, s: scoreAttempt(line.zh, t) })).sort((a, b) => b.s.score - a.s.score)[0];
        show(best?.s || scoreAttempt(line.zh, ''), res.text);
      } catch (err) {
        rec?.stop();
        const msg = { 'not-allowed': 'Microphone blocked: allow it in the browser (needs https).', 'service-not-allowed': 'Speech recognition is off on this device. Recording still works.', network: 'Speech recognition needs a connection. Recording still works.', 'audio-capture': 'No microphone found.', unsupported: 'Speech recognition isn\'t supported here.' }[err.message] || `Couldn't check that (${err.message}).`;
        out.replaceChildren(h('span.muted', msg));
      }
    } else if (rec) {
      active = { stop: () => rec.stop() };
      out.replaceChildren(h('span.muted', 'Recording… tap Stop when done'));
    } else {
      out.replaceChildren(h('span.muted', 'This browser can\'t record audio. Try Chrome or Safari over https.'));
    }
    if (rec) {
      lastBlob = await rec.promise;
      mineBtn.hidden = false;
      curveBtn.hidden = false;
      if (!canRecognize()) out.replaceChildren(h('span', 'Compare: ', h('button.link', { onclick: () => listen(st.settings.rate) }, 'model'), ' vs ', h('button.link', { onclick: () => mineBtn.click() }, 'you')));
    }
    active = null;
    micBtn.classList.remove('rec');
    micBtn.replaceChildren(icon('mic'), canRecognize() ? ' Try again' : ' Record again');
  }

  function show(s, heard) {
    const verdict = s.score >= 90 ? '🎉 Perfect!' : s.score >= 70 ? '👏 Nice!' : s.score >= 40 ? '🙂 Close! Try again?' : '🔁 Let\'s try that again';
    out.replaceChildren(
      h('div.sp-score', h('span.sp-num', `${s.score}`), h('span', verdict)),
      h('div.sp-marks', { lang: 'zh-CN' }, s.marks.map((m) => h('span', { class: m.ok ? 'ok' : 'miss' }, m.ch))),
      h('div.muted', 'Heard: ', heard || '(nothing)'));
    bump(st, 'spoken');
    recordSkill(st, 'speaking', s.score >= 70);
    st.speaking = [{ ts: Date.now(), target: line.zh, heard, score: s.score }, ...st.speaking].slice(0, 50);
    app.store.saveSoon();
    onResult?.(s);
  }

  async function showCurve() {
    if (!lastBlob) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const buf = await ctx.decodeAudioData(await lastBlob.arrayBuffer());
      const data = buf.getChannelData(0);
      const mine = toSemitones(pitchTrack(data, buf.sampleRate));
      const tones = line.tokens.filter((t) => t.t === 'w').flatMap((t) => t.py.filter((s) => s !== 'r').map((s) => parseSyllable(s).tone));
      const ref = referenceContour(tones);
      curve.hidden = false;
      curve.replaceChildren(drawCurve(mine, ref, tones.length), h('div.muted.small', 'Grey = textbook tones, colour = you. Beta: a rough guide, not a grade.'));
      ctx.close?.();
    } catch {
      toast('Couldn\'t analyse that recording');
    }
  }

  const el = h('div.speak-panel',
    h('div.sp-line', r.el),
    h('div.tr-py', pinyinText(line.tokens)),
    renderEnglish(line.en, { state: { settings: { ...st.settings, english: 'show' } } }),
    h('div.sp-btns', listenBtn, slowBtn, micBtn, mineBtn, curveBtn),
    out, curve,
    canRecognize() ? h('p.muted.small', 'Speech check uses your browser\'s recognizer (Chrome/Edge send audio to their cloud). The tone curve stays on your device.') : null);
  return { el, stop: () => { active?.stop(); app.tts.cancel(); } };
}

function drawCurve(mine, ref, syllables) {
  const W = 320, H = 140, pad = 10;
  const X = (x) => pad + x * (W - 2 * pad);
  const Y = (y) => H / 2 - Math.max(-9, Math.min(9, y)) * ((H / 2 - pad) / 9);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'curve-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Your pitch compared with textbook tone shapes');
  for (let i = 1; i < syllables; i++) {
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', X(i / syllables)); l.setAttribute('x2', X(i / syllables)); l.setAttribute('y1', pad); l.setAttribute('y2', H - pad);
    l.setAttribute('class', 'grid');
    svg.append(l);
  }
  const path = (pts, cls) => {
    if (!pts.length) return;
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', pts.map((pt, i) => `${i ? 'L' : 'M'}${X(pt.x).toFixed(1)},${Y(pt.y).toFixed(1)}`).join(''));
    p.setAttribute('class', cls);
    svg.append(p);
  };
  // reference: one segment per syllable
  const bySyl = {};
  for (const p of ref) { const k = Math.floor(p.x * syllables - 1e-6); (bySyl[k] ||= []).push(p); }
  Object.values(bySyl).forEach((pts) => path(pts, 'ref'));
  path(mine, 'mine');
  return svg;
}

/** Feed card version. */
export function speakCard(app, spec) {
  const { body, card } = shell(app, spec, { emoji: '🗣️', level: spec.item?.level });
  const panel = speakPanel(app, spec.line, spec.item, {
    onResult: () => { card.signals.completed = true; },
  });
  body.append(h('div.speak-head', h('h2', 'Say it out loud'), h('p.muted', spec.item?.en ? `From “${spec.item.en}”` : 'Shadow this line')), panel.el);
  card.expected = 15000;
  card.activate = () => setTimeout(() => card.el.classList.contains('active') && app.tts.speak(spec.line.zh, { code: lineCode(spec.item, spec.line), rate: app.state.settings.rate, voiceURI: app.state.settings.voiceURI }), 300);
  card.deactivate = () => panel.stop();
  card.togglePlay = () => app.tts.speak(spec.line.zh, { code: lineCode(spec.item, spec.line), rate: app.state.settings.rate, voiceURI: app.state.settings.voiceURI });
  standardRail(app, card);
  return card;
}

/** Sheet version (from the 🎤 button on any clip). */
export function openSpeak(app, line, item) {
  if (!line) return;
  const panel = speakPanel(app, line, item);
  sheet(h('div', h('h3.sheet-title', '🗣️ Say it'), panel.el), { label: 'Speaking practice', onClose: () => panel.stop() });
}
