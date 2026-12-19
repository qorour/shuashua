// Quizzes, flashcard reviews, "do you know these?" check-ins, tone drills and milestones.
// Every answer feeds the spaced-repetition model in knowledge.js.
import { h, icon, fmtDays } from '../ui.js';
import { renderLine, renderEnglish, renderWordBig, renderPinyin } from '../render.js';
import { lookupWord, exampleFor, shortGloss } from '../content.js';
import { numberedToMarked, parseSyllable, joinSyllables } from '../pinyin.js';
import { parseLine } from '../text.js';
import * as K from '../knowledge.js';
import { bump } from '../store.js';
import { recordSkill } from '../skills.js';
import { momentPlayer } from '../moment.js';
import { isStarred, clockTime } from '../stars.js';
import { cedict, pickSense } from '../cedict.js';
import { starWord, unstarWord } from '../wordsheet.js';
import { shell, standardRail } from './base.js';

/** Say a word (info object or string). Words use the recorded word voice; phrases pass code 'n'. */
const say = (app, w, rate, code = 'w') => app.tts.speak(typeof w === 'string' ? w : w.zh, { code, py: typeof w === 'string' ? null : w.py, rate: rate ?? Math.min(0.85, app.state.settings.rate), voiceURI: app.state.settings.voiceURI });

/** Apply tone numbers to a word's syllables: (['xǐ','huan'], [1,4]) → 'xī huàn'. */
export function applyTones(syl, tones) {
  return syl.map((s, i) => { const b = parseSyllable(s).base.replace(/ü/g, 'v'); return numberedToMarked(`${b}${tones[i] || 5}`).replace(/v/g, 'ü'); }).join(' ');
}

function recordAnswer(app, zh, correct) {
  const st = app.state;
  if (K.status(st, zh) === K.UNSEEN && correct) K.setStatus(st, zh, K.LEARNING);
  K.grade(st, zh, correct ? 2 : 0);
  bump(st, correct ? 'correct' : 'wrong');
  bump(st, 'reviews');
  K.nudgeLevel(st, correct ? 0.004 : -0.01);
  app.store.saveSoon();
}

function answerReveal(app, info, ex) {
  return h('div.reveal',
    h('div.rv-word', renderWordBig(info, app), renderPinyin(info, app),
      h('button.icon-btn', { 'aria-label': 'Play', onclick: (e) => { e.stopPropagation(); say(app, info); } }, icon('sound'))),
    h('div.rv-gloss', info.gloss),
    ex ? h('div.rv-ex', renderLine(ex.line.tokens, app).el, renderEnglish(ex.line.en, { state: { settings: { ...app.state.settings, english: 'show' } } })) : null);
}

export function quizCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '❓ Quick check' });
  const { info, qtype } = spec;
  const ex = spec.example;
  const prompts = {
    meaning: 'What does this mean?', reverse: 'Which word means…', listen: 'Listen — what does it mean?', cloze: 'Fill the gap',
    tone: 'Which pinyin is right?', scramble: 'Tap the words in order', context: 'From the clip — what does the highlighted word mean?',
  };
  const q = h('div.quiz', h('div.q-label', prompts[qtype]));
  const fb = h('div.feedback', { 'aria-live': 'polite' });
  let answered = false;
  const finish = (correct) => {
    answered = true;
    card.signals.completed = true;
    recordAnswer(app, spec.word, correct);
    recordSkill(app.state, spec.skill || 'vocab', correct);
    q.querySelector('.q-line.locked')?.classList.remove('locked');
    fb.replaceChildren(h('div.fb-title', correct ? '✅ Correct!' : '❌ Not quite'), answerReveal(app, info, ex));
    if (!correct || qtype !== 'listen') say(app, info);
    card.el.classList.add(correct ? 'right' : 'wrong');
  };

  if (qtype === 'meaning') q.append(h('div.q-word', { onclick: (e) => { e.stopPropagation(); say(app, info); } }, renderWordBig(info, app)), h('div.q-hint', 'Tap the word to hear it'));
  if (qtype === 'reverse') q.append(h('div.q-en', `“${shortGloss(info.gloss)}”`));
  if (qtype === 'listen') q.append(h('button.big-play', { 'aria-label': 'Play the word', onclick: (e) => { e.stopPropagation(); say(app, info, 0.8); } }, icon('sound')));
  if (qtype === 'cloze' && ex) {
    const toks = ex.line.tokens.map((t) => (t.t === 'w' && t.zh === spec.word ? { t: 'p', text: '＿＿' } : t));
    q.append(h('div.q-line', renderLine(toks, app, { big: true }).el), h('div.q-hint', ex.line.en));
  }
  if (qtype === 'context' && ex) {
    // The line as it appeared in the clip, target word highlighted; words unlock after answering.
    const r = renderLine(ex.line.tokens, app, { big: true });
    r.el.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === spec.word) w.classList.add('target'); });
    q.append(h('div.q-line.locked', r.el));
  }
  if (qtype === 'tone') q.append(h('div.q-word', { onclick: (e) => { e.stopPropagation(); say(app, info); } }, renderWordBig({ ...info, syl: [] }, app)), h('div.q-hint', 'Tap to hear it'));

  // A line from a video you watched: hear the real speaker say it (the player only loads when you tap).
  const moment = spec.clip ? momentPlayer(app, spec.clip) : null;
  if (moment) q.append(moment.el);

  if (spec.options) {
    const opts = h('div.options', { class: qtype === 'reverse' || qtype === 'cloze' ? 'zh' : '' });
    spec.options.forEach((o) => {
      const label = qtype === 'tone' ? applyTones(info.syl, o.label.split('-').map(Number)) : o.label;
      const b = h('button.opt', { lang: qtype === 'reverse' || qtype === 'cloze' ? 'zh-CN' : null, onclick: (e) => {
        e.stopPropagation();
        if (answered) return;
        b.classList.add(o.correct ? 'right' : 'wrong');
        opts.querySelectorAll('.opt').forEach((x, i) => { if (spec.options[i].correct) x.classList.add('right'); x.disabled = true; });
        finish(o.correct);
      } }, label, (qtype === 'reverse' || qtype === 'cloze') && o.py ? h('small', o.py) : null);
      opts.append(b);
    });
    q.append(opts);
  }

  if (qtype === 'scramble') {
    const built = [];
    const target = h('div.scr-target', { lang: 'zh-CN' });
    const pool = h('div.scr-pool', { lang: 'zh-CN' });
    const check = h('button.btn.primary', { disabled: true, onclick: (e) => {
      e.stopPropagation();
      const ok = built.map((t) => t.zh).join('') === spec.answer.join('');
      target.classList.add(ok ? 'right' : 'wrong');
      check.disabled = true;
      finish(ok);
      if (!ok) target.after(h('div.scr-answer', renderLine(ex.line.tokens, app).el));
    } }, 'Check');
    const draw = () => {
      target.replaceChildren(...built.map((t, i) => h('button.tile.on', { onclick: (e) => { e.stopPropagation(); if (answered) return; built.splice(i, 1); draw(); } }, t.zh)));
      pool.replaceChildren(...spec.tiles.map((t) => h('button.tile', { disabled: built.includes(t) || answered, onclick: (e) => { e.stopPropagation(); built.push(t); draw(); } }, t.zh)));
      check.disabled = built.length !== spec.tiles.length || answered;
    };
    draw();
    q.append(h('div.q-hint', ex.line.en), target, pool, check);
  }

  body.append(q, fb);
  card.expected = 9000;
  card.activate = () => { if (qtype === 'listen') setTimeout(() => { if (card.el.classList.contains('active')) say(app, info, 0.8); }, 350); };
  card.togglePlay = () => say(app, info);
  card.deactivate = () => moment?.stop();
  card.destroy = () => moment?.destroy();
  standardRail(app, card);
  return card;
}

export function reviewCard(app, spec) {
  const st = app.state;
  const zh = spec.word;
  const starredAtStart = isStarred(st, zh);
  const { body, card } = shell(app, spec, { label: starredAtStart ? '⭐ Review · starred' : '🔁 Review' });
  if (starredAtStart) card.el.classList.add('starred');
  // The built-in list, else what was kept when you starred it; a word from the full dictionary loads its meaning below.
  const kept = st.starred?.[zh];
  const keptSyl = String(kept?.py || '').split(' ').filter(Boolean);
  const info = lookupWord(zh) || { zh, syl: keptSyl, py: joinSyllables(keptSyl), gloss: kept?.g || '' };
  const ex = exampleFor(zh);
  const r = K.rec(st, zh) || { iv: 0, ease: 2.5 };
  const preview = (q) => {
    const sim = { words: { [zh]: { ...r } }, profile: st.profile, starred: isStarred(st, zh) ? { [zh]: st.starred[zh] } : {} };
    const out = K.grade(sim, zh, q, 0);
    return q === 0 ? '10 min' : fmtDays(out.iv).replace('in ', '');
  };
  // A word you starred or met in a video: hear the real speaker say it. It sits on the back, so it does not give the answer away.
  const moment = spec.clip ? momentPlayer(app, spec.clip, starredAtStart && kept?.m.some((m) => m.vid === spec.clip.vid) ? { label: 'Watch where you starred it', again: 'Watch it again' } : undefined) : null;
  // ⭐ Where you starred it: that line (with the word in it), on the back.
  const starLine = kept?.m.find((m) => m.line) || null;
  const starredAt = starLine ? h('div.rv-starred',
    h('div.ws-label', '⭐ Where you starred it'),
    renderLine(parseLine(starLine.line), app).el,
    starLine.en ? renderEnglish(starLine.en, { state: { settings: { ...st.settings, english: 'show' } } }) : null,
    h('div.st-src', starLine.vid ? `🎬 ${starLine.title || 'A video'} · ${clockTime(starLine.start)}` : `📖 ${starLine.title || 'A lesson'}`)) : null;
  starredAt?.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === zh) w.classList.add('focus'); });
  const gloss = h('div.rv-gloss', info.gloss || '…');
  if (!info.gloss) {
    cedict(zh).then((list) => {
      const s = pickSense(list, info.syl);
      if (!s) { gloss.textContent = '(no dictionary entry)'; return; }
      info.gloss = s.g;
      if (!info.syl?.length) { info.syl = s.syl; info.py = s.py; }
      gloss.textContent = s.g;
    }).catch(() => { gloss.textContent = '(no dictionary entry)'; });
  }
  // Star / unstar right from the card.
  const starBtn = h('button.rv-star', { type: 'button', onclick: (e) => {
    e.stopPropagation();
    if (isStarred(st, zh)) unstarWord(app, zh); else starWord(app, zh, { py: (info.syl || []).join(' '), gloss: info.gloss || '' });
    syncStar();
  } });
  const syncStar = () => {
    const on = isStarred(st, zh);
    starBtn.textContent = on ? '★ Starred' : '☆ Star';
    starBtn.classList.toggle('on', on);
    starBtn.setAttribute('aria-pressed', String(on));
    starBtn.title = on ? 'Starred: comes first and more often in reviews. Tap to unstar.' : 'Star it: important to you — it comes first and more often in reviews';
  };
  syncStar();
  const back = h('div.rv-back', { hidden: true },
    renderPinyin(info, app),
    gloss,
    starredAt || (ex ? h('div.rv-ex', renderLine(ex.line.tokens, app).el, renderEnglish(ex.line.en, { state: { settings: { ...st.settings, english: 'show' } } })) : null),
    moment?.el,
    h('div.grades',
      [['Again', 0, 'bad'], ['Hard', 1, 'warn'], ['Good', 2, 'good'], ['Easy', 3, 'great']].map(([label, q, cls]) =>
        h('button.grade', { class: cls, onclick: (e) => {
          e.stopPropagation();
          K.grade(st, zh, q);
          recordSkill(st, 'vocab', q > 0, 0.5);
          bump(st, 'reviews');
          bump(st, q ? 'correct' : 'wrong');
          app.store.saveSoon();
          card.signals.completed = true;
          card.el.classList.add('graded');
          setTimeout(() => app.feed?.next(), 450);
        } }, h('b', label), h('small', preview(q))))));
  const front = h('button.rv-front', { onclick: (e) => { e.stopPropagation(); flip(); } }, renderWordBig({ ...info, syl: [] }, app), h('span.q-hint', 'Recall it, then tap to check'));
  const flip = () => { back.hidden = false; front.classList.add('flipped'); front.replaceChildren(renderWordBig(info, app)); say(app, info); };
  body.append(h('div.review', h('div.rv-top', starBtn), front, back));
  card.expected = 7000;
  card.deactivate = () => moment?.stop();
  card.destroy = () => moment?.destroy();
  card.togglePlay = () => (back.hidden ? flip() : say(app, info));
  card.onKey = (e) => {
    if (back.hidden && (e.key === 'Enter')) { flip(); return true; }
    const map = { 1: 0, 2: 1, 3: 2, 4: 3 };
    if (!back.hidden && e.key in map) { back.querySelectorAll('.grade')[map[e.key]].click(); return true; }
    return false;
  };
  standardRail(app, card);
  return card;
}

export function checkinCard(app, spec) {
  const { body, card } = shell(app, spec, { label: '🧠 Check-in' });
  const st = app.state;
  const picked = new Set();
  const grid = h('div.ci-grid', { lang: 'zh-CN' }, spec.words.map((zh) => {
    const info = lookupWord(zh) || { zh, py: '' };
    const b = h('button.ci-word', { 'aria-pressed': 'false', onclick: (e) => {
      e.stopPropagation();
      if (picked.has(zh)) picked.delete(zh); else picked.add(zh);
      b.classList.toggle('on', picked.has(zh));
      b.setAttribute('aria-pressed', String(picked.has(zh)));
    } }, h('span.ci-zh', zh), h('span.ci-py', info.py));
    return b;
  }));
  const done = h('button.btn.primary', { onclick: (e) => {
    e.stopPropagation();
    for (const zh of spec.words) {
      if (picked.has(zh)) K.setStatus(st, zh, K.KNOWN);
      else { K.setStatus(st, zh, K.LEARNING); bump(st, 'newWords'); }
    }
    app.store.saveSoon();
    card.signals.completed = true;
    done.disabled = true;
    done.textContent = `Saved: ${picked.size} known, ${spec.words.length - picked.size} to learn`;
    setTimeout(() => app.feed?.next(), 900);
  } }, 'Save');
  body.append(h('div.checkin', h('h2', 'Which of these do you know?'), h('p.muted', 'You\'ve seen them a few times. Tap the ones you know — the rest go into your reviews.'), grid, done));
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
      fb.replaceChildren(h('div.fb-title', o.correct ? '✅ Good ear!' : '❌ Listen again'), answerReveal(app, info, null));
      say(app, info, 0.75);
    } }, applyTones(info.syl, o.label.split('-').map(Number)));
    return b;
  }));
  body.append(h('div.quiz',
    h('div.q-label', 'Which tones do you hear?'),
    h('button.big-play', { 'aria-label': 'Play', onclick: (e) => { e.stopPropagation(); say(app, info, 0.75); } }, icon('sound')),
    h('div.q-hint', 'ˉ high · ˊ rising · ˇ dip · ˋ falling'),
    opts), fb);
  card.expected = 8000;
  card.activate = () => setTimeout(() => { if (card.el.classList.contains('active')) say(app, info, 0.75); }, 350);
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
    h('p', `坚持就是胜利 — `, h('i', 'persistence is victory.')),
    h('div.ms-stats', h('div', h('b', known), h('span', 'words known')), h('div', h('b', spec.value), h('span', 'days in a row'))),
    h('div.confetti', { 'aria-hidden': 'true' }, Array.from({ length: 24 }, (_, i) => h('i', { style: { '--i': i } })))));
  card.expected = 3000;
  card.activate = () => say(app, '太棒了！继续加油！', 0.9, 'n');
  standardRail(app, card);
  return card;
}
