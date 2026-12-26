// Level-aware practice drills, each aimed at one skill (js/skills.js):
//   🎧 listen   hear a whole sentence first, pick its meaning, then see it    → listening
//   ⚡ speed    6 words against the clock, missed ones go into your reviews   → vocabulary
//   📏 measure  一 ＿ 猫: pick the measure word                                → grammar
// The recommender (js/recommender.js) picks the material and the difficulty from your level
// and your recent accuracy in that skill, aiming for roughly 80–85% correct.
import { h, icon } from '../ui.js';
import { renderLine, renderEnglish, renderWordBig, renderPinyin } from '../render.js';
import { lineCode } from '../voices.js';
import { imageFor } from '../images.js';
import { measurePhrase, MEASURES, shortGloss } from '../content.js';
import * as K from '../knowledge.js';
import { recordSkill } from '../skills.js';
import { bump } from '../store.js';
import { shell, standardRail } from './base.js';
import { LinePlayer } from './player.js';
import { SLOW } from '../tts.js';

const showEn = (app) => ({ state: { settings: { ...app.state.settings, english: 'show' } } });
const sayWord = (app, info, rate) => app.tts.speak(info.zh, { code: 'w', py: info.py, rate: rate ?? Math.min(0.9, app.state.settings.rate), voiceURI: app.state.settings.voiceURI });

/** Grey out the wrong options, highlight the right one. */
function markOptions(wrap, options, picked) {
  wrap.querySelectorAll('.opt').forEach((b, i) => {
    b.disabled = true;
    if (options[i].correct) b.classList.add('right');
    else if (i === picked) b.classList.add('wrong');
  });
}

// ── 🎧 listening ────────────────────────────────────────────────────────────
export function listenCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '🎧 听力 Listening', topics: spec.topics });
  const st = app.state;
  const { line, src } = spec;
  const code = lineCode(src, line);
  let answered = false;
  let ctl = null;

  const play = (rate = spec.rate) => {
    ctl?.cancel?.();
    btn.classList.add('on');
    ctl = app.tts.speak(line.zh, { code, rate, voiceURI: st.settings.voiceURI });
    ctl.promise?.then(() => btn.classList.remove('on'));
  };
  const btn = h('button.big-play', { 'aria-label': 'Play the sentence', onclick: (e) => { e.stopPropagation(); play(); } }, icon('sound'));
  const slow = h('button.btn.ghost.small', { onclick: (e) => { e.stopPropagation(); card.signals.replays++; play(Math.max(0.5, spec.rate * SLOW)); } }, '🐢 Slower');

  const fb = h('div.feedback', { 'aria-live': 'polite' });
  const opts = h('div.options', spec.options.map((o, i) => h('button.opt', { onclick: (e) => {
    e.stopPropagation();
    if (answered) return;
    answered = true;
    card.signals.completed = true;
    markOptions(opts, spec.options, i);
    const ok = o.correct;
    recordSkill(st, 'listening', ok);
    bump(st, ok ? 'correct' : 'wrong');
    K.nudgeLevel(st, ok ? 0.004 : -0.006);
    // Understood it by ear → every word in it counts as a "seen without help" sighting.
    if (ok) K.expose(st, line.tokens.filter((t) => t.t === 'w').map((t) => t.zh), new Set(), Date.now());
    app.store.saveSoon();
    reveal(ok);
  } }, o.label)));

  function reveal(ok) {
    const r = renderLine(line.tokens, app, { big: true, forcePinyin: true });
    const row = h('div.line.current', r.el, renderEnglish(line.en, showEn(app)));
    const lp = new LinePlayer(app, [{ data: line, charMap: r.charMap, el: row }], { narrator: code });
    lp.rateOverride = spec.rate;
    fb.replaceChildren(
      h('div.fb-title', ok ? '✅ You got it by ear!' : '❌ Here\'s what was said'),
      h('div.listen-reveal', { onclick: (e) => { if (!e.target.closest('.w')) { e.stopPropagation(); lp.play(0); } } }, row),
      h('div.q-hint', 'Tap the sentence to hear it again · tap a word for its meaning'));
    ctl?.cancel?.();
    lp.play(0);
  }

  body.append(h('div.quiz',
    h('div.q-label', 'Listen: what did they say?'),
    h('div.listen-play', btn, slow),
    spec.rate < st.settings.rate ? h('div.q-hint', '🐢 Played a little slower for you') : spec.rate > st.settings.rate ? h('div.q-hint', '⚡ Native-ish speed. You\'ve been acing these') : null,
    opts), fb);
  card.expected = 11000;
  card.activate = () => setTimeout(() => { if (card.el.classList.contains('active') && !answered) play(); }, 450);
  card.deactivate = () => ctl?.cancel?.();
  card.togglePlay = () => play();
  standardRail(app, card);
  return card;
}

// ── ⚡ speed round ──────────────────────────────────────────────────────────
export function speedCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '⚡ Speed round', topics: ['language'] });
  const st = app.state;
  const stage = h('div.speed');
  const results = [];
  let i = -1;
  let timer = null;
  let t0 = 0;
  let total = 0;
  let running = false;

  const intro = () => stage.replaceChildren(
    h('div.spd-intro',
      h('div.spd-bolt', '⚡'),
      h('h2', `${spec.words.length} words · ${spec.secs}s each`),
      h('p.muted', 'Pick the meaning before the bar runs out.'),
      h('button.btn.primary.big', { onclick: (e) => { e.stopPropagation(); go(); } }, 'Go!')));

  const go = () => { running = true; i = -1; results.length = 0; total = 0; next(); };

  const next = () => {
    clearTimeout(timer);
    if (++i >= spec.words.length) return finish();
    const w = spec.words[i];
    let done = false;
    const answer = (picked) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const ms = performance.now() - t0;
      total += ms;
      const ok = picked >= 0 && w.options[picked].correct;
      results.push({ w, ok, ms });
      markOptions(opts, w.options, picked);
      bar.classList.add('stop');
      grade(w, ok);
      if (!ok) sayWord(app, w.info);
      timer = setTimeout(next, ok ? 420 : 1100);
    };
    const bar = h('div.spd-bar', h('span', { style: { animationDuration: `${spec.secs}s` } }));
    const opts = h('div.options.spd-opts', w.options.map((o, k) => h('button.opt', { onclick: (e) => { e.stopPropagation(); answer(k); } }, o.label)));
    stage.replaceChildren(
      h('div.spd-count', `${i + 1} / ${spec.words.length}`),
      bar,
      h('div.spd-word', renderWordBig(w.info, app), spec.showPy ? renderPinyin(w.info, app) : null),
      opts);
    t0 = performance.now();
    sayWord(app, w.info);
    timer = setTimeout(() => answer(-1), spec.secs * 1000);
  };

  function grade(w, ok) {
    const zh = w.zh;
    const s = K.status(st, zh);
    if (ok) {
      if (s === K.LEARNING && (K.rec(st, zh)?.due || 0) <= Date.now()) K.grade(st, zh, 2);
      else if (s === K.UNSEEN) K.expose(st, [zh], new Set(), Date.now());
    } else {
      if (s !== K.LEARNING) K.setStatus(st, zh, K.LEARNING);
      K.grade(st, zh, 0);
    }
    recordSkill(st, 'vocab', ok, 0.5);
    bump(st, ok ? 'correct' : 'wrong');
    app.store.saveSoon();
  }

  function finish() {
    running = false;
    card.signals.completed = true;
    const right = results.filter((r) => r.ok).length;
    const missed = results.filter((r) => !r.ok);
    const verdict = right === results.length ? '🔥 Perfect!' : right >= results.length - 1 ? '👏 So close!' : right >= results.length / 2 ? '🙂 Not bad' : '🌱 These need some love';
    stage.replaceChildren(h('div.spd-done',
      h('div.spd-score', h('b', `${right}/${results.length}`), h('span', `${(total / 1000).toFixed(1)}s`)),
      h('div.spd-verdict', verdict),
      missed.length ? h('div.spd-missed',
        h('p.muted.small', '📌 Missed words are now in your reviews:'),
        missed.map((r) => h('button.spd-miss', { onclick: (e) => { e.stopPropagation(); sayWord(app, r.w.info); } },
          h('span.spd-zh', { lang: 'zh-CN' }, r.w.zh), h('span.spd-py', r.w.info.py), h('span.spd-gl', shortGloss(r.w.info.gloss))))) : null,
      h('button.btn.ghost.small', { onclick: (e) => { e.stopPropagation(); go(); } }, '↻ Again')));
    if (right === results.length) app.tts.speak('太棒了！继续加油！', { code: 'n', rate: st.settings.rate, voiceURI: st.settings.voiceURI });
  }

  intro();
  body.append(stage);
  card.expected = 6000 + spec.words.length * spec.secs * 700;
  card.deactivate = () => { clearTimeout(timer); if (running) { running = false; intro(); } };
  card.destroy = () => clearTimeout(timer);
  card.togglePlay = () => { if (!running && i < 0) go(); };
  card.onKey = (e) => {
    if (!running && e.key === 'Enter') { go(); return true; }
    const n = Number(e.key);
    if (running && n >= 1 && n <= 2) { stage.querySelectorAll('.opt')[n - 1]?.click(); return true; }
    return false;
  };
  standardRail(app, card);
  return card;
}

// ── 📏 measure words ────────────────────────────────────────────────────────
export function measureCard(app, spec) {
  const noun = spec.noun;
  const photo = imageFor(`word:${noun.zh}`);
  const { body, card } = shell(app, spec, { label: '📏 量词 Measure word', topics: spec.topics, photo });
  const st = app.state;
  const fb = h('div.feedback', { 'aria-live': 'polite' });
  let answered = false;
  const gap = h('span.mw-gap', '＿');
  const say = (text) => app.tts.speak(text, { code: 'w', rate: Math.min(0.9, st.settings.rate), voiceURI: st.settings.voiceURI });

  const opts = h('div.options.zh', spec.options.map((m, i) => {
    const row = MEASURES.find((r) => r.m === m);
    return h('button.opt', { lang: 'zh-CN', onclick: (e) => {
      e.stopPropagation();
      if (answered) return;
      answered = true;
      card.signals.completed = true;
      const ok = noun.ok.has(m);
      markOptions(opts, spec.options.map((x) => ({ correct: noun.ok.has(x) })), i);
      recordSkill(st, 'grammar', ok);
      bump(st, ok ? 'correct' : 'wrong');
      app.store.saveSoon();
      const right = ok ? m : spec.answer;
      const r = MEASURES.find((x) => x.m === right);
      const phrase = measurePhrase(right, noun);
      gap.textContent = right;
      gap.classList.add(ok ? 'right' : 'wrong');
      const others = r.n.map((x) => x.split('|')[0]).filter((x) => x !== noun.zh).slice(0, 3);
      const alt = [...noun.ok].filter((x) => x !== right && x !== '个');
      fb.replaceChildren(...[
        h('div.fb-title', ok ? '✅ 对了！' : '❌ Not quite'),
        h('button.mw-phrase', { onclick: (e) => { e.stopPropagation(); say(phrase.zh); } }, h('span', { lang: 'zh-CN' }, phrase.zh), h('small', phrase.py), icon('sound')),
        h('div.mw-rule', h('b', { lang: 'zh-CN' }, `${r.m} ${r.py}`), `: ${r.use}`),
        others.length ? h('div.mw-more', 'Also: ', h('span', { lang: 'zh-CN' }, others.map((x) => `一${r.m}${x}`).join(' · '))) : null,
        alt.length ? h('div.mw-more', `${noun.zh} also takes ${alt.join(' / ')}`) : null].filter(Boolean));
      say(phrase.zh);
    } }, m, row ? h('small', row.py) : null);
  }));

  body.append(h('div.quiz',
    h('div.q-label', 'Which measure word?'),
    h('div.mw-q', { lang: 'zh-CN', onclick: (e) => { e.stopPropagation(); say(noun.zh); } }, h('span.mw-yi', '一'), gap, renderWordBig(noun.info, app)),
    h('div.mw-py', renderPinyin(noun.info, app), h('span.muted', ` · ${shortGloss(noun.info.gloss)}`)),
    opts), fb);
  card.expected = 8000;
  card.togglePlay = () => say(noun.zh);
  card.onKey = (e) => { const n = Number(e.key); if (n >= 1 && n <= 4 && !answered) { opts.children[n - 1]?.click(); return true; } return false; };
  standardRail(app, card);
  return card;
}
