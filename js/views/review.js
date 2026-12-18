// Focused spaced-repetition session: one flashcard at a time, keyboard 1–4 to grade.
import { h } from '../ui.js';
import { reviewCard } from '../cards/interactive.js';
import * as K from '../knowledge.js';
import * as R from '../recommender.js';

export function renderReview(app, root) {
  const st = app.state;
  let queue = K.dueWords(st);
  let practice = false;
  let done = 0;
  let current = null;
  const stage = h('div.review-stage');
  const progress = h('div.rv-progress');
  const proxy = { ...app, feed: { next: () => show() } };
  Object.defineProperty(proxy, 'state', { get: () => app.state });

  function show() {
    current?.deactivate?.();
    current?.destroy?.(); // also drops a "Hear it in the video" player
    if (current) done++;
    const zh = queue.shift();
    if (!zh) return finish();
    progress.textContent = `${done + 1} / ${done + 1 + queue.length}${practice ? ' · extra practice' : ''}`;
    const clip = R.reviewClip(app.state, zh); // the moment you met it in a video (C5), if any
    current = reviewCard(proxy, { key: `rv:${zh}`, type: 'review', word: zh, why: practice ? '💪 Extra practice' : '🔁 Due today', ...(clip ? { clip } : {}) });
    stage.replaceChildren(current.el);
    current.el.classList.add('active', 'solo');
  }

  function finish() {
    current = null;
    const learning = K.learningWords(st);
    stage.replaceChildren(h('div.all-done',
      h('div.big-emoji', '🎉'),
      h('h2', done ? `Nice — ${done} reviewed!` : 'All caught up!'),
      h('p.muted', 'New reviews appear as you look words up in the feed.'),
      h('div.row',
        h('a.btn.primary', { href: '#/' }, 'Back to the feed'),
        learning.length ? h('button.btn', { onclick: () => { practice = true; queue = learning.sort(() => Math.random() - 0.5).slice(0, 15); show(); } }, 'Practice anyway') : null)));
    progress.textContent = '';
  }

  const onKey = (e) => {
    if (!current || e.target.closest('input, textarea')) return;
    if (current.onKey(e)) e.preventDefault();
    else if (e.key === ' ') { e.preventDefault(); current.togglePlay(); }
  };
  document.addEventListener('keydown', onKey);
  root.replaceChildren(h('div.page.review-page', h('header.page-head', h('h1', 'Review'), progress), h('p.muted', 'Recall the meaning and sound, flip, then grade yourself honestly. Keys: Enter = flip, 1–4 = grade.'), stage));
  show();
  return () => { document.removeEventListener('keydown', onKey); current?.deactivate?.(); current?.destroy?.(); };
}
