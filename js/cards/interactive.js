// Quizzes, flashcard reviews, "do you know these?" check-ins, tone drills and milestones.
// Every answer feeds the spaced-repetition model in knowledge.js.
import { h, icon, fmtDays } from '../ui.js';
import { renderLine, renderWordBig, renderPinyin } from '../render.js';
import { items, shortGloss } from '../content.js';
import { numberedToMarked, parseSyllable, joinSyllables } from '../pinyin.js';
import * as K from '../knowledge.js';
import { bump, todayKey } from '../store.js';
import { recordSkill } from '../skills.js';
import { momentPlayer } from '../moment.js';
import { isStarred, clockTime } from '../stars.js';
import { infoOf, wordOf, sampleFor } from '../lex.js';
import { testsWord, followUpShown } from '../practice.js';
import { parseLine } from '../text.js';
import { cedict, pickSense, breakDown, firstSense } from '../cedict.js';
import { starWord, unstarWord } from '../wordsheet.js';
import { fillNotebook, lookUpWord } from '../backfill.js';
import { shell, standardRail, onArrival } from './base.js';
import { say, wordLine, wordRow, answerReveal, mixedUp, showAnswer, keepFitting, answeredTaps } from './answer.js';

/** Apply tone numbers to a word's syllables: (['xǐ','huan'], [1,4]) → 'xī huàn'. */
export function applyTones(syl, tones) {
  return syl.map((s, i) => { const b = parseSyllable(s).base.replace(/ü/g, 'v'); return numberedToMarked(`${b}${tones[i] || 5}`).replace(/v/g, 'ü'); }).join(' ');
}

/** Right counts as Good, right after a hint as Hard, wrong as Again. Questions about word order or tones only train that skill. */
function recordAnswer(app, spec, correct, hinted) {
  const st = app.state;
  const zh = spec.word;
  if (testsWord(spec.qtype)) {
    if (K.status(st, zh) === K.UNSEEN && correct) K.setStatus(st, zh, K.LEARNING);
    K.grade(st, zh, !correct ? 0 : hinted ? 1 : 2);
    bump(st, 'reviews');
    K.nudgeLevel(st, correct ? 0.004 : -0.01);
  }
  bump(st, correct ? 'correct' : 'wrong');
  recordSkill(st, spec.skill || 'vocab', correct);
  app.store.saveSoon();
}

export function quizCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '❓ Quick check' });
  const { info, qtype } = spec;
  const ex = spec.example;
  const inZh = qtype === 'reverse' || qtype === 'cloze'; // you pick a word, not a meaning
  const prompts = {
    meaning: 'What does this mean?', reverse: 'Which word means…', listen: 'Listen: what does it mean?', cloze: 'Fill the gap',
    tone: 'Which pinyin is right?', scramble: 'Tap the words in order',
    context: `${spec.queued ? 'From the clip: what' : ex?.moment?.vid ? 'From a video you watched: what' : 'What'} does the highlighted word mean?`,
  };
  const q = h('div.quiz', h('div.q-label.q-ask', prompts[qtype]));
  const fb = h('div.feedback', { 'aria-live': 'polite' });
  let answered = false;
  let hinted = false;
  // A line from a video you watched: hear the real speaker say it (the player only loads when you tap).
  const moment = spec.clip ? momentPlayer(app, spec.clip) : null;
  const full = ex ? { line: ex.line, moment: ex.moment } : null; // the whole line, for the explanation
  const lineBox = h('div.q-line');
  const finish = (correct, picked = null) => {
    answered = true;
    card.signals.completed = true;
    recordAnswer(app, spec, correct, hinted);
    // The line the question was about stays where it was, now complete, tappable and with its English.
    const lineShown = lineBox.parentNode && full;
    if (lineShown) { lineBox.classList.remove('locked'); lineBox.replaceChildren(...wordLine(app, spec.word, full, { big: true })); }
    fb.replaceChildren(...[
      h('div.fb-title', !correct ? '❌ Not quite' : hinted ? '✅ Correct, with a hint' : '✅ Correct!'),
      answerReveal(app, info, lineShown ? null : full),
      !correct && picked && testsWord(qtype) ? mixedUp(info, infoOf(app.state, picked)) : null,
      moment && !moment.el.parentNode ? moment.el : null].filter(Boolean));
    if (!correct || qtype !== 'listen') say(app, info);
    card.el.classList.add(correct ? 'right' : 'wrong');
    showAnswer(card, q, fb);
  };

  const word = h('div.q-word.q-ask', renderWordBig(qtype === 'meaning' ? info : { ...info, syl: [] }, app));
  if (qtype === 'meaning') q.append(word);
  if (qtype === 'reverse') q.append(h('div.q-en.q-ask', `“${shortGloss(info.gloss)}”`));
  if (qtype === 'listen') {
    q.append(h('button.big-play.q-ask', { 'aria-label': 'Play the word', onclick: (e) => { e.stopPropagation(); hear(); } }, icon('sound')));
  }
  // Nothing on this device can say it (no recording, no natural voice): the question would be unanswerable, so show the word.
  const hear = () => say(app, info, 0.8)?.promise?.then((r) => {
    if (r === 'none' && !answered && !word.parentNode) q.querySelector('.q-label').after(h('div.q-ask', h('div.q-hint', 'No sound for this word here. Read it instead:'), word));
  });
  if (qtype === 'cloze') {
    const toks = ex.line.tokens.map((t) => (t.t === 'w' && t.zh === spec.word ? { t: 'p', text: '＿＿' } : t));
    lineBox.append(renderLine(toks, app, { big: true }).el, h('div.q-hint', ex.line.en));
    q.append(lineBox);
  }
  if (qtype === 'context') {
    // The line as it appeared in the clip, target word highlighted; words unlock after answering.
    const r = renderLine(ex.line.tokens, app, { big: true });
    r.el.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === spec.word) w.classList.add('target'); });
    lineBox.classList.add('locked');
    lineBox.append(r.el);
    q.append(lineBox);
    if (moment) q.append(moment.el); // (in the other questions it would give the answer away, so it comes afterwards)
  }
  if (qtype === 'tone') q.append(h('div', { onclick: (e) => { e.stopPropagation(); say(app, info); } }, word), h('div.q-hint.q-ask', 'Tap to hear it'));
  if (qtype === 'scramble') q.append(h('div.q-hint.q-ask', ex.line.en));

  if (spec.options) {
    const opts = h('div.options', { class: inZh ? 'zh' : '' });
    spec.options.forEach((o) => {
      const label = qtype === 'tone' ? applyTones(info.syl, o.label.split('-').map(Number)) : o.label;
      const b = h('button.opt', { lang: inZh ? 'zh-CN' : null, onclick: (e) => {
        e.stopPropagation();
        if (answered) return;
        b.classList.add(o.correct ? 'right' : 'wrong');
        opts.querySelectorAll('.opt').forEach((x, i) => { if (spec.options[i].correct) x.classList.add('right'); x.disabled = true; });
        finish(o.correct, o.zh);
      } }, label);
      opts.append(b);
    });
    q.append(opts);
    // A hint is there when you need it, and makes the word come back a little sooner.
    const hint = (label, use) => q.append(h('button.btn.ghost.small.q-ask.q-hintbtn', { type: 'button', title: 'A hint: the word comes back a little sooner', onclick: (e) => {
      e.stopPropagation();
      if (answered) return;
      hinted = true;
      use(e.currentTarget);
    } }, label));
    if (qtype === 'meaning') hint('💡 Hear it', () => say(app, info));
    if (inZh && spec.options.some((o) => o.py)) {
      hint('💡 Show pinyin', (b) => {
        b.disabled = true;
        opts.querySelectorAll('.opt').forEach((x, i) => { if (spec.options[i].py) x.append(h('small', spec.options[i].py)); });
      });
    }
  }

  if (qtype === 'scramble') {
    const built = [];
    const target = h('div.scr-target', { lang: 'zh-CN' });
    const pool = h('div.scr-pool.q-ask', { lang: 'zh-CN' });
    const check = h('button.btn.primary.q-ask', { disabled: true, onclick: (e) => {
      e.stopPropagation();
      const ok = built.map((t) => t.zh).join('') === spec.answer.join('');
      target.classList.add(ok ? 'right' : 'wrong');
      check.disabled = true;
      finish(ok); // (the explanation has the line in the right order)
    } }, 'Check');
    const draw = () => {
      target.replaceChildren(...built.map((t, i) => h('button.tile.on', { onclick: (e) => { e.stopPropagation(); if (answered) return; built.splice(i, 1); draw(); } }, t.zh)));
      pool.replaceChildren(...spec.tiles.map((t) => h('button.tile', { disabled: built.includes(t) || answered, onclick: (e) => { e.stopPropagation(); built.push(t); draw(); } }, t.zh)));
      check.disabled = built.length !== spec.tiles.length || answered;
    };
    draw();
    q.append(target, pool, check);
  }

  body.append(q, fb);
  card.expected = 9000;
  card.activate = () => followUpShown(app.state, spec);
  // A tap on the card says the word, unless that would give the answer (or a hint you didn't ask for) away.
  card.togglePlay = () => { if (answered || ['listen', 'tone', 'context', 'scramble'].includes(qtype)) say(app, info); };
  card.onKey = (e) => {
    const i = Number(e.key) - 1;
    if (answered || !spec.options || !(i >= 0 && i < spec.options.length)) return false;
    q.querySelectorAll('.opt')[i].click();
    return true;
  };
  card.deactivate = () => moment?.stop();
  if (qtype === 'listen') onArrival(card, 350, () => { if (!answered) hear(); });
  card.destroy = () => moment?.destroy();
  answeredTaps(app, card, () => (answered ? [spec.word] : []));
  standardRail(app, card);
  fillNotebook(app);
  return card;
}

/** What an answer is about to change (the word, today's counters, the skill), copied: call the result to put it all back. */
function undoPoint(st, zh) {
  const day = todayKey();
  const parts = [[st.words, zh], [st.daily, day], [(st.skills ||= {}), 'vocab']].map(([box, key]) => [box, key, box[key] ? { ...box[key] } : null]);
  return () => { for (const [box, key, was] of parts) if (was) box[key] = was; else delete box[key]; };
}

/** What a word is made of, when that helps to remember it: its pieces, or how its one character is built. → text or '' */
async function madeOf(st, zh) {
  if ([...zh].length === 1) {
    const it = items.find((x) => x.type === 'hanzi' && x.char === zh);
    return it ? it.parts.map(([p, m]) => `${p} ${m}`).join(' + ') : '';
  }
  const parts = await breakDown(zh, async (piece) => {
    const known = infoOf(st, piece);
    if (known) return known;
    const e = pickSense(await cedict(piece));
    return e ? { gloss: e.g, py: e.py } : null;
  });
  return parts ? parts.map((p) => `${p.zh} ${firstSense(p.gloss)}`).join(' + ') : '';
}

/**
 * A flashcard: recall, show the answer, grade yourself. The button to press next is always at the bottom of the card.
 *   rail      false = no Like / Save / More (the Review page)
 *   onGraded  (q, undo) => … instead of moving the feed on. q: 0 again … 3 easy, null = the word was dropped (you chose
 *             Ignore, or no dictionary has it); undo() takes the answer back
 */
export function reviewCard(app, spec, { rail = true, onGraded = null } = {}) {
  const st = app.state;
  const zh = spec.word;
  const starredAtStart = isStarred(st, zh);
  const { body, card } = shell(app, spec, { label: starredAtStart ? '⭐ Review · starred' : '🔁 Review' });
  if (starredAtStart) card.el.classList.add('starred');
  if (!rail) card.el.classList.add('no-rail');
  const info = wordOf(st, zh);
  const r = K.rec(st, zh) || { iv: 0, ease: 2.5, lapses: 0 };
  const moveOn = (q, undo) => (onGraded ? onGraded(q, undo) : app.feed?.next());

  // Where you met it: the line you starred it in, else the one you tapped it in, else one from the lessons.
  const kept = st.starred?.[zh];
  const starLine = kept?.m.find((m) => m.line);
  const sample = starLine ? { line: { tokens: parseLine(starLine.line), en: starLine.en || '' }, moment: starLine } : sampleFor(st, zh);
  const from = sample?.moment;
  // Hear the real speaker say it. It sits on the back, so it does not give the answer away.
  const moment = spec.clip ? momentPlayer(app, spec.clip, from?.vid === spec.clip.vid ? { label: 'Watch it', again: 'Watch it again' } : undefined) : null;
  const line = sample ? h(starLine ? 'div.rv-starred' : 'div.rv-ex',
    from ? h('div.ws-label', starLine ? '⭐ Where you starred it' : '📌 Where you tapped it') : null,
    wordLine(app, zh, sample),
    from ? h('div.st-src', from.vid ? `🎬 ${from.title || 'A video'} · ${clockTime(from.start)}` : `📖 ${from.title || 'A lesson'}`) : null) : null;

  const gloss = h('div.rv-gloss', info.gloss || 'Looking it up…');
  const pinyin = h('div.rv-py', renderPinyin(info, app));
  const grades = h('div.grades', { hidden: true });
  const showBtn = h('button.btn.primary.rv-show', { type: 'button', onclick: (e) => { e.stopPropagation(); flip(); } }, 'Show answer');
  const nextBtn = h('button.btn.primary.rv-show', { type: 'button', onclick: (e) => { e.stopPropagation(); moveOn(null); } }, 'Next');
  const foot = h('div.rv-foot', showBtn, grades);
  const ignored = () => K.status(st, zh) === K.IGNORED;

  /** When this answer brings the word back, by the clock (an answer that comes too soon doesn't earn a longer gap). */
  const preview = (q) => {
    if (q === 0) return '10 min';
    const now = Date.now();
    const sim = { words: { [zh]: { ...r } }, starred: isStarred(st, zh) ? { [zh]: st.starred[zh] } : {} };
    return fmtDays((K.grade(sim, zh, q, now).due - now) / 864e5).replace('in ', '');
  };
  let graded = false;
  const grade = (q) => {
    if (graded || ignored()) return;
    graded = true;
    const undo = undoPoint(st, zh);
    K.grade(st, zh, q);
    recordSkill(st, 'vocab', q > 0, 0.5);
    bump(st, 'reviews');
    bump(st, q ? 'correct' : 'wrong');
    app.store.saveSoon();
    card.signals.completed = true;
    card.el.classList.add('graded');
    setTimeout(() => moveOn(q, undo), onGraded ? 220 : 450);
  };
  const drawGrades = () => grades.replaceChildren(...[['Again', 0, 'bad'], ['Hard', 1, 'warn'], ['Good', 2, 'good'], ['Easy', 3, 'great']].map(([label, q, cls]) =>
    h('button.grade', { class: cls, onclick: (e) => { e.stopPropagation(); grade(q); } }, h('b', label), h('small', preview(q)))));

  // A word tapped before its meaning could be saved: look it up now, reading and all.
  if (!info.gloss) {
    lookUpWord(app, zh).then((e) => {
      if (e?.g) {
        info.gloss = e.g;
        if (e.py) { info.syl = e.py.split(' '); info.py = joinSyllables(info.syl); }
        pinyin.replaceChildren(renderPinyin(info, app));
        if (!back.hidden) front.replaceChildren(renderWordBig(info, app));
        gloss.textContent = info.gloss;
        return;
      }
      if (e !== 'none') { gloss.textContent = 'The dictionary isn\'t on this device yet, so its meaning can\'t be shown now.'; return; }
      gloss.textContent = 'Not in any dictionary: probably a name, or something the subtitles misheard.';
      if (isStarred(st, zh) || K.status(st, zh) === K.LEARNING) return; // yours to keep (starred, or you chose to learn it): graded like any other
      gloss.append(' It won\'t come back.');
      graded = true; // nothing to grade
      back.hidden = false;
      foot.replaceChildren(nextBtn);
    });
  }

  // Star / unstar right from the card.
  const starBtn = h('button.rv-star', { type: 'button', onclick: (e) => {
    e.stopPropagation();
    if (isStarred(st, zh)) unstarWord(app, zh); else starWord(app, zh, { py: (info.syl || []).join(' '), gloss: info.gloss || '' });
    syncStar();
    if (!graded && !back.hidden) drawGrades(); // a starred word's gaps are shorter
  } });
  const syncStar = () => {
    const on = isStarred(st, zh);
    starBtn.textContent = on ? '★ Starred' : '☆ Star';
    starBtn.classList.toggle('on', on);
    starBtn.setAttribute('aria-pressed', String(on));
    starBtn.title = on ? 'Starred: comes back more often in reviews. Tap to unstar.' : 'Star it as important to you: it comes back more often in reviews';
  };
  syncStar();

  const front = h('button.rv-front', { onclick: (e) => { e.stopPropagation(); if (back.hidden) flip(); else say(app, info); } },
    renderWordBig({ ...info, syl: [] }, app), h('span.q-hint', 'Recall it, then tap to check'));
  // A word that keeps slipping away: asking once more the same way won't help. Show where it's from and what it's made of first.
  const help = (r.lapses || 0) >= K.STICKY_AFTER ? h('div.rv-help', h('div.ws-label', '🧷 This one keeps slipping away. Some help:')) : null;
  if (help) {
    if (sample) help.append(wordLine(app, zh, { ...sample, line: { ...sample.line, en: '' } })[0]);
    madeOf(st, zh).then((text) => { if (text) help.append(h('div.rv-parts', { lang: 'zh-CN' }, text)); }).catch(() => { /* offline: the line will do */ });
  }
  const back = h('div.rv-back', { hidden: true }, pinyin, gloss, line, moment?.el);
  const scroll = h('div.rv-scroll', front, help, back);
  let stopFitting = null;
  function flip() {
    if (!back.hidden) return;
    back.hidden = false;
    help?.remove();
    front.classList.add('flipped');
    front.replaceChildren(renderWordBig(info, app));
    if (!graded) { showBtn.remove(); drawGrades(); grades.hidden = false; }
    stopFitting = keepFitting(card, [front, back], scroll);
    say(app, info);
  }

  // "Ignore" in the pop-up opened from this card: nothing left to grade, only the way on (and back, if you change your mind).
  let offGrades = false;
  const drawFoot = () => {
    if (graded || ignored() === offGrades) return;
    offGrades = !offGrades;
    if (!offGrades && !back.hidden) drawGrades(); // (your choices changed what each answer earns)
    foot.replaceChildren(...(offGrades ? [nextBtn] : back.hidden ? [showBtn, grades] : [grades]));
  };
  app.bus.addEventListener('words-changed', drawFoot);
  drawFoot(); // (ignored since this card was planned)

  body.append(h('div.review', h('div.rv-top', starBtn), scroll, foot));
  card.expected = 7000;
  card.deactivate = () => moment?.stop();
  card.destroy = () => { app.bus.removeEventListener('words-changed', drawFoot); stopFitting?.(); moment?.destroy(); };
  answeredTaps(app, card, () => (back.hidden ? [] : [zh]));
  card.togglePlay = () => (back.hidden ? flip() : say(app, info));
  card.onKey = (e) => {
    if (back.hidden && e.key === 'Enter') { flip(); return true; }
    const map = { 1: 0, 2: 1, 3: 2, 4: 3 };
    if (!back.hidden && e.key in map) { grade(map[e.key]); return true; }
    return false;
  };
  if (rail) standardRail(app, card);
  fillNotebook(app);
  return card;
}

export function checkinCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '🧠 Check-in' });
  const st = app.state;
  const picked = new Set();
  const grid = h('div.ci-grid', { lang: 'zh-CN' }, spec.words.map((zh) => {
    const b = h('button.ci-word', { 'aria-pressed': 'false', onclick: (e) => {
      e.stopPropagation();
      if (picked.has(zh)) picked.delete(zh); else picked.add(zh);
      b.classList.toggle('on', picked.has(zh));
      b.setAttribute('aria-pressed', String(picked.has(zh)));
    } }, h('span.ci-zh', zh), h('span.ci-py', wordOf(st, zh).py));
    return b;
  }));
  const box = h('div.checkin', h('h2', 'Which of these do you know?'), h('p.muted', 'You\'ve seen them a few times. Tap the ones you know; the rest go into your reviews.'), grid,
    h('button.btn.primary', { onclick: (e) => {
      e.stopPropagation();
      const toLearn = spec.words.filter((zh) => !picked.has(zh));
      for (const zh of spec.words) K.setStatus(st, zh, picked.has(zh) ? K.KNOWN : K.LEARNING);
      if (toLearn.length) bump(st, 'newWords', toLearn.length);
      app.store.saveSoon();
      card.signals.completed = true;
      // The first time a word is a word to learn, say what it means: the reviews can only ask what you've been told once.
      box.replaceChildren(...(toLearn.length
        ? [h('h2', `${toLearn.length} to learn`), h('p.muted', 'Tap one to hear it. They come back in your reviews.'), h('div.ci-learn', toLearn.map((zh) => wordRow(app, wordOf(st, zh)))),
          h('button.btn.primary', { onclick: (ev) => { ev.stopPropagation(); app.feed?.next(); } }, 'Next')]
        : [h('h2', '👏 You know them all')]));
      if (!toLearn.length) setTimeout(() => app.feed?.next(), 900);
      showAnswer(card, box);
    } }, 'Save'));
  body.append(box);
  card.expected = 9000;
  standardRail(app, card);
  return card;
}

export function toneCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '🎵 Tone ear' });
  const info = spec.info;
  const fb = h('div.feedback', { 'aria-live': 'polite' });
  let answered = false;
  const opts = h('div.options', spec.options.map((o) => {
    const b = h('button.opt.py', { onclick: (e) => {
      e.stopPropagation();
      if (answered) return;
      answered = true;
      card.signals.completed = true;
      b.classList.add(o.correct ? 'right' : 'wrong');
      opts.querySelectorAll('.opt').forEach((x, i) => { if (spec.options[i].correct) x.classList.add('right'); x.disabled = true; });
      bump(app.state, o.correct ? 'correct' : 'wrong');
      recordSkill(app.state, 'tones', o.correct);
      app.store.saveSoon();
      fb.replaceChildren(h('div.fb-title', o.correct ? '✅ Good ear!' : '❌ Listen again'), answerReveal(app, info));
      say(app, info, 0.75);
      showAnswer(card, quiz, fb);
    } }, applyTones(info.syl, o.label.split('-').map(Number)));
    return b;
  }));
  const quiz = h('div.quiz',
    h('div.q-label.q-ask', 'Which tones do you hear?'),
    h('button.big-play.q-ask', { 'aria-label': 'Play', onclick: (e) => { e.stopPropagation(); say(app, info, 0.75); } }, icon('sound')),
    h('div.q-hint.q-ask', 'ˉ high · ˊ rising · ˇ dip · ˋ falling'),
    opts);
  body.append(quiz, fb);
  card.expected = 8000;
  onArrival(card, 350, () => say(app, info, 0.75));
  card.togglePlay = () => say(app, info, 0.75);
  standardRail(app, card);
  return card;
}

export function milestoneCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '🏆 Milestone' });
  const known = Object.values(app.state.words).filter((r) => r.s === K.KNOWN).length;
  body.append(h('div.milestone',
    h('div.ms-emoji', '🔥'),
    h('h2', `${spec.value}-day streak!`),
    h('p', `坚持就是胜利: `, h('i', 'persistence is victory.')),
    h('div.ms-stats', h('div', h('b', known), h('span', 'words known')), h('div', h('b', spec.value), h('span', 'days in a row'))),
    h('div.confetti', { 'aria-hidden': 'true' }, Array.from({ length: 24 }, (_, i) => h('i', { style: { '--i': i } })))));
  card.expected = 3000;
  card.activate = () => say(app, '太棒了！继续加油！', 0.9, 'n');
  standardRail(app, card);
  return card;
}
