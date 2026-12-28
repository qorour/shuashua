// The Review page: today's share of the reviews, one flashcard at a time, full screen on a phone with the grade buttons
// always in the same place. A word you miss comes back a few cards later, and the last answer can be undone.
import { h, sheet, closeSheets } from '../ui.js';
import { reviewCard } from '../cards/interactive.js';
import { fillNotebook } from '../backfill.js';
import * as K from '../knowledge.js';
import * as R from '../recommender.js';
import { bump } from '../store.js';
import { isStarred, starredWords } from '../stars.js';

const AGAIN_AFTER = 5; // cards until a word you missed is asked once more
const MORE = 10; // "Keep going" adds this many
const STARRED_MAX = 20;
const COUNTED_MS = 60e3; // longest time on one card that counts towards your minutes (you may have put the phone down)

const words = (n) => `${n} word${n === 1 ? '' : 's'}`;
const mixed = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

export function renderReview(app, root) {
  const st = app.state;
  let mode = 'today'; // today · more (kept going) · starred · extra (nothing was due)
  let queue = [];
  let current = null; // { zh, card, at: when it came on screen, retry }
  let done = 0; //       cards graded in this round
  let right = 0;
  let missed = new Set(); // words graded Again
  let retried = new Set(); // …and put back in once
  let last = null; //    the latest answer, for Undo

  const bar = h('span');
  const count = h('span.rv-count', { role: 'status' });
  const undoBtn = h('button.btn.small.rv-undo', { type: 'button', hidden: true, 'aria-label': 'Undo your last answer', title: 'Undo your last answer', onclick: () => undo() }, '↩ Undo');
  const progress = h('div.rv-progress', { hidden: true }, h('div.rv-bar', { 'aria-hidden': 'true' }, bar), count);
  const stage = h('div.review-stage');

  function start(newMode, list) {
    mode = newMode;
    queue = list;
    done = 0;
    right = 0;
    missed = new Set();
    retried = new Set();
    last = null;
    show();
  }

  function drop() {
    current?.card.deactivate();
    current?.card.destroy(); // also drops a "Watch it" player
    current = null;
  }

  function drawProgress() {
    const total = done + queue.length + (current ? 1 : 0);
    const stars = [current?.zh, ...queue].filter((zh) => zh && isStarred(st, zh)).length;
    head.classList.toggle('running', Boolean(current)); // (on a phone the progress takes the title's place)
    progress.hidden = !current;
    bar.style.width = `${total ? (100 * done) / total : 0}%`;
    count.textContent = `${Math.min(done + 1, total)} of ${total}${stars ? ` · ⭐ ${stars}` : ''}`;
    undoBtn.hidden = !last;
  }

  function show() {
    drop();
    const zh = queue.shift();
    if (!zh) return finish();
    const clip = R.reviewClip(st, zh); // where you starred it, else where you tapped or met it in a video, if any
    const why = mode === 'starred' ? '⭐ Starred practice' : mode === 'extra' ? '💪 Extra practice' : missed.has(zh) ? '🔁 Once more' : isStarred(st, zh) ? '⭐ Starred · due' : '🔁 Due';
    const card = reviewCard(app, { key: `rv:${zh}`, type: 'review', word: zh, why, ...(clip ? { clip } : {}) }, { rail: false, onGraded: (q, takeBack) => onGraded(card, q, takeBack) });
    current = { zh, card, at: Date.now() };
    card.el.classList.add('active', 'solo');
    stage.replaceChildren(card.el);
    drawProgress();
  }

  /** q: 0 again … 3 easy; null: the word was dropped (ignored, or in no dictionary) and doesn't count. */
  function onGraded(card, q, takeBack) {
    if (current?.card !== card) return; // (you left the page, or pressed Undo, in the blink before it moves on)
    const { zh, at } = current;
    if (q != null) {
      // Reviewing here counts towards your minutes and your streak, like the feed does.
      bump(st, 'cards');
      bump(st, 'ms', Math.min(Date.now() - at, COUNTED_MS));
      app.store.saveSoon();
      const before = { queue: [...queue], right, missed: new Set(missed), retried: new Set(retried) };
      last = { zh, before, takeBack };
      done++;
      if (q) right++;
      else {
        missed.add(zh);
        if (!retried.has(zh)) {
          retried.add(zh);
          queue.splice(Math.min(AGAIN_AFTER - 1, queue.length), 0, zh);
        }
      }
    }
    app.onProgress?.();
    show();
  }

  /** Take the last answer back, exactly: the word, today's counters and this round go back to how they were. */
  function undo() {
    if (!last) return;
    const { zh, before, takeBack } = last;
    last = null;
    takeBack();
    app.store.saveSoon();
    done--;
    ({ right, missed, retried } = before);
    queue = [zh, ...before.queue];
    app.onProgress?.();
    show();
  }

  const head = h('header.rv-head', h('h1', 'Review'), progress, undoBtn,
    h('button.icon-btn.rv-more', { type: 'button', 'aria-label': 'About Review, practise starred words', title: 'More', onclick: () => help() }, '⋯'));
  const waiting = () => K.reviewQueue(st);
  const starredPractice = () => { closeSheets(); start('starred', mixed(starredWords(st).map((e) => e.zh).filter((zh) => K.status(st, zh) !== K.IGNORED)).slice(0, STARRED_MAX)); };
  const starredBtn = (cls) => (starredWords(st).length ? h(cls, { type: 'button', onclick: starredPractice }, `⭐ Practise starred (${starredWords(st).length})`) : null);

  function finish() {
    drawProgress(); // (the last answer can still be undone from here)
    const more = waiting();
    const learning = K.learningWords(st);
    const again = [...missed];
    const title = mode === 'starred' ? '⭐ Starred words done' : more.length || done ? 'Done for today' : 'All caught up!';
    const sum = K.daySummary(st);
    stage.replaceChildren(h('div.all-done',
      h('div.big-emoji', '🎉'),
      h('h2', title),
      done ? h('p', `${done} reviewed · ${Math.round((100 * right) / done)}% right`) : null,
      again.length ? h('p.rv-again', h('span.muted', 'Tricky today: '), h('span', { lang: 'zh-CN' }, again.join('、'))) : null,
      h('p.muted', [sum.tomorrow ? `${words(sum.tomorrow)} come${sum.tomorrow === 1 ? 's' : ''} back tomorrow.` : '', 'Words you meet again come back by themselves.'].filter(Boolean).join(' ')),
      h('div.row.wrap.rv-next',
        h('a.btn.primary', { href: '#/' }, 'Back to the feed'),
        more.length ? h('button.btn', { type: 'button', onclick: () => start('more', waiting().slice(0, MORE)) }, `Keep going (${Math.min(MORE, more.length)} more)`)
          : learning.length ? h('button.btn', { type: 'button', onclick: () => start('extra', mixed(learning).slice(0, 15)) }, 'Practise anyway') : null,
        starredBtn('button.btn'))));
  }

  const help = () => sheet(h('div', h('h3.sheet-title', 'Review'),
    h('div.menu', starredBtn('button.menu-item')),
    h('p', 'Recall the meaning and the sound, show the answer, then grade yourself honestly. The time under each button is when the word comes back.'),
    h('p.muted', `A day's share is ${K.PORTION} words, wherever you answer them: the feed's quizzes count too. Words you've started come first (⭐ starred ones sooner), then the ones you tapped last.`),
    h('p.muted', 'With a keyboard: Enter shows the answer, 1 to 4 grade it.')), { label: 'About Review' });

  const onKey = (e) => {
    if (!current || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.sheet-back')) return;
    if (e.target.closest?.('input, textarea') || ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, a'))) return; // (the button does its own thing)
    if (current.card.onKey(e)) e.preventDefault();
    else if (e.key === ' ') { e.preventDefault(); current.card.togglePlay(); }
  };
  document.addEventListener('keydown', onKey);
  root.replaceChildren(h('div.page.review-page', head, stage));
  const today = K.todayPortion(st).words;
  start('today', today);
  fillNotebook(app, today);
  return () => { document.removeEventListener('keydown', onKey); drop(); };
}
