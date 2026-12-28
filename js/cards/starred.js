// "⭐ A word you starred": the line where you starred it, with that word blanked out: pick it from four (other
// starred words among them, so the ones that matter to you get told apart). Then the word fills in, is said, and
// you can watch the moment again. Answers count as reviews for words you're learning (see js/stars.js).
import { h, icon } from '../ui.js';
import { renderLine, renderWordBig, renderPinyin } from '../render.js';
import { parseLine } from '../text.js';
import { wordOf } from '../lex.js';
import * as K from '../knowledge.js';
import { bump } from '../store.js';
import { recordSkill } from '../skills.js';
import { noteStarSeen, clockTime } from '../stars.js';
import { lookUpWord } from '../backfill.js';
import { momentPlayer } from '../moment.js';
import { shell, standardRail } from './base.js';
import { showAnswer, answeredTaps } from './answer.js';

export function starredCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '⭐ Your starred word' });
  const st = app.state;
  const zh = spec.word;
  const m = spec.moment;
  const info = wordOf(st, zh);
  const say = (rate = 0.8) => app.tts.speak(zh, { code: 'w', py: info.py, rate, voiceURI: st.settings.voiceURI });

  // The line, with the starred word swapped for a blank (kept, to put back after the answer).
  const line = renderLine(parseLine(m.line), app, { big: true });
  line.el._moment = m; // a word tapped here opens with the real moment, not as a lesson line
  const hidden = [];
  line.el.querySelectorAll('.w').forEach((w) => {
    if (w._tok?.zh !== zh) return;
    const blank = h('span.st-blank', { 'aria-label': 'blank' }, '＿'.repeat(Math.max(2, [...zh].length)));
    hidden.push([w, blank]);
    w.replaceWith(blank);
  });
  const src = h('div.st-src', m.vid ? `🎬 ${m.title || 'A video'} · ${clockTime(m.start)}` : `📖 ${m.title || 'A lesson'}`);
  const q = h('div.quiz.starred-q',
    h('div.q-label.q-ask', 'Which word goes in the gap?'),
    h('div.q-line', line.el),
    m.en ? h('div.q-hint', m.en) : null,
    src);
  const fb = h('div.feedback', { 'aria-live': 'polite' });
  let answered = false;
  const opts = h('div.options.zh', spec.options.map((o) => {
    const oi = wordOf(st, o);
    const b = h('button.opt', { lang: 'zh-CN', onclick: (e) => {
      e.stopPropagation();
      if (answered) return;
      answer(o === zh, b);
    } }, o, oi.py ? h('small', oi.py) : null);
    return b;
  }));

  function answer(correct, btn) {
    answered = true;
    card.signals.completed = true;
    btn.classList.add(correct ? 'right' : 'wrong');
    opts.querySelectorAll('.opt').forEach((x, i) => { if (spec.options[i] === zh) x.classList.add('right'); x.disabled = true; });
    // Put the word back in its line, starred and highlighted.
    for (const [w, blank] of hidden) { w.classList.add('focus', 'starred'); blank.replaceWith(w); }
    if (K.status(st, zh) === K.LEARNING) {
      K.grade(st, zh, correct ? 2 : 0);
      bump(st, 'reviews');
    }
    bump(st, correct ? 'correct' : 'wrong');
    recordSkill(st, 'vocab', correct, 0.5);
    noteStarSeen(st, zh, correct);
    app.store.saveSoon();
    card.el.classList.add(correct ? 'right' : 'wrong');
    const gloss = h('div.rv-gloss', info.gloss || '');
    fb.replaceChildren(
      h('div.fb-title', correct ? '✅ That\'s it!' : `❌ It was ${zh}`),
      h('div.reveal',
        h('div.rv-word', renderWordBig(info, app), renderPinyin(info, app),
          h('button.icon-btn', { 'aria-label': 'Play', onclick: (e) => { e.stopPropagation(); say(); } }, icon('sound'))),
        gloss),
      ...(moment ? [moment.el] : []));
    // A word from the full dictionary: its meaning loads now if it wasn't kept with the star.
    if (!info.gloss) lookUpWord(app, zh).then((e) => { if (e?.g) gloss.textContent = e.g; });
    say();
    showAnswer(card, q, fb);
  }

  // Watch the moment again (after answering: before, it would give the word away).
  const moment = m.vid ? momentPlayer(app, m, { label: 'Watch where you starred it', again: 'Watch it again' }) : null;
  body.append(q, opts, fb);
  card.expected = 9000;
  card.deactivate = () => moment?.stop();
  card.destroy = () => moment?.destroy();
  card.togglePlay = () => { if (answered) say(); };
  card.onKey = (e) => {
    const i = Number(e.key) - 1;
    if (!answered && i >= 0 && i < spec.options.length) { opts.querySelectorAll('.opt')[i].click(); return true; }
    return false;
  };
  answeredTaps(app, card, () => (answered ? [zh] : []));
  standardRail(app, card);
  return card;
}
