// Progress page: streak, minutes, words, accuracy, what the algorithm thinks you like.
import { h, icon } from '../ui.js';
import { TOPICS, vocabulary, byId } from '../content.js';
import { streakDays, topTopics } from '../recommender.js';
import { todayKey } from '../store.js';
import { transcript } from '../cards/base.js';
import * as K from '../knowledge.js';
import { starredCount } from '../stars.js';
import { SKILLS, accuracy, answers, weakest } from '../skills.js';

export function renderMe(app, root) {
  const st = app.state;
  const now = Date.now();
  const today = st.daily[todayKey(now)] || {};
  const words = Object.values(st.words);
  const known = words.filter((r) => r.s === K.KNOWN).length;
  const learning = words.filter((r) => r.s === K.LEARNING).length;
  const due = K.dueWords(st, now).length;
  const streak = streakDays(st, now);
  const mins = Math.round((today.ms || 0) / 60000);
  const goal = st.profile.dailyGoalMin;

  // 14-day activity
  const days = Array.from({ length: 14 }, (_, i) => {
    const t = now - (13 - i) * 864e5;
    const d = st.daily[todayKey(t)] || {};
    return { label: new Date(t).toLocaleDateString(undefined, { weekday: 'narrow' }), m: Math.round((d.ms || 0) / 60000), c: d.correct || 0, w: d.wrong || 0 };
  });
  const maxM = Math.max(goal, ...days.map((d) => d.m));
  const chart = h('div.bars', { role: 'img', 'aria-label': `Minutes per day, last 14 days: ${days.map((d) => d.m).join(', ')}` },
    days.map((d, i) => h('div.bar', { title: `${d.m} min` }, h('span', { style: { height: `${(100 * d.m) / maxM}%` }, class: d.m >= goal ? 'hit' : '' }), h('small', { class: i === 13 ? 'today' : '' }, d.label))),
    h('div.goal-line', { style: { bottom: `${(100 * goal) / maxM}%` } }));
  const week = days.slice(7).reduce((a, d) => ({ c: a.c + d.c, w: a.w + d.w }), { c: 0, w: 0 });
  const acc = week.c + week.w ? Math.round((100 * week.c) / (week.c + week.w)) : null;

  const topics = topTopics(st, 8);
  const maxW = Math.max(...topics.map((t) => t.w), 0.01);
  const saved = st.saved.map((id) => byId.get(id) || app.customItems.find((x) => x.id === id) || app.videos.find((v) => v.id === id) || app.baseVideos.find((v) => v.id === id)).filter(Boolean); // a saved video stays listed even if it has left the feed
  const totalVocab = [...vocabulary().values()].filter((w) => w.level <= 3).length;

  root.replaceChildren(h('div.page',
    h('header.page-head', h('h1', 'Your progress'), h('a.btn', { href: '#/settings' }, icon('gear'), ' Settings')),
    h('div.stat-grid',
      stat('🔥', streak, streak === 1 ? 'day streak' : 'day streak'),
      stat('⏱️', `${mins}/${goal}`, 'minutes today'),
      stat('✅', known, `words known (of ${totalVocab} HSK 1–3)`),
      stat('⭐', starredCount(st), 'starred words', '#/words', () => { app.wordsFilter = 'starred'; }),
      stat('📌', learning, 'learning'),
      stat('🔁', due, 'due for review', '#/review'),
      stat('🎯', `HSK ${st.profile.level.toFixed(1)}`, 'estimated level')),
    skillPanel(),
    h('section.panel', h('h2', 'Last 14 days'), chart, h('p.muted.small', acc == null ? 'Answer some quizzes to see your accuracy.' : `Quiz accuracy this week: ${acc}%`)),
    h('section.panel', h('h2', 'Your feed is tuned to'),
      h('p.muted.small', 'Starts from your picks, then shifts with what you watch, like, skip and save.'),
      h('div.topic-bars', topics.map((t) => h('div.tb', h('span.tb-name', `${TOPICS[t.t].emoji} ${TOPICS[t.t].en}`), h('span.tb-bar', h('span', { style: { width: `${(100 * t.w) / maxW}%` } })), h('span.tb-trend', t.aff > 0.15 ? '↑' : t.aff < -0.15 ? '↓' : '')))),
      h('a.btn.ghost.small', { href: '#/settings' }, 'Edit interests')),
    st.speaking.length ? h('section.panel', h('h2', 'Speaking'), h('div.speak-log', st.speaking.slice(0, 6).map((s) => h('div.sl-row', h('span.sl-score', { class: s.score >= 70 ? 'good' : s.score >= 40 ? 'ok' : 'bad' }, s.score), h('span', { lang: 'zh-CN' }, s.target))))) : null,
    h('section.panel', h('h2', `Saved (${saved.length})`),
      saved.length ? h('div.saved-list', saved.slice(0, 30).map((it) => h('button.saved-row', { onclick: () => (it.lines ? transcript(app, it) : window.open(it.url || `https://www.youtube.com/watch?v=${it.vid}`, '_blank', 'noopener')) },
        h('span', it.emoji || '📺'), h('span', it.titleZh || it.termZh || it.char || it.title || it.en), h('span.muted.small', it.en && it.titleZh ? it.en : '')))) : h('p.muted', 'Tap 🔖 on any card to keep it here.'))));

  /** What the app has worked out about you, and how it uses that. */
  function skillPanel() {
    const w = weakest(st);
    const rows = Object.entries(SKILLS).map(([k, sk]) => {
      const n = answers(st, k);
      const pct = Math.round(accuracy(st, k) * 100);
      return h('div.tb', h('span.tb-name', `${sk.emoji} ${sk.en}`),
        h('span.tb-bar.skill', h('span', { style: { width: n ? `${pct}%` : '0%' }, class: pct >= 85 ? 'good' : pct >= 70 ? 'ok' : 'low' })),
        h('span.tb-trend', n >= 1 ? `${pct}%` : '–'));
    });
    return h('section.panel', h('h2', 'Your skills'),
      h('p.muted.small', `Estimated level: HSK ${st.profile.level.toFixed(1)}. Drills pick sentences, speed and distractors to keep you around 80–85% right, and your weakest skill shows up more often.`),
      h('div.topic-bars', rows),
      w ? h('p.small', `🎯 Focus right now: ${SKILLS[w.skill].emoji} ${SKILLS[w.skill].en.toLowerCase()} (${Math.round(w.acc * 100)}%) — you'll see more of it in the feed.`)
        : h('p.muted.small', Object.keys(SKILLS).some((k) => answers(st, k) >= 1) ? 'Lower bars get a little more practice in the feed. A clear focus shows here once a few skills have 4+ answers.' : 'Answer a few drills and this fills in.'));
  }

  function stat(emoji, value, label, href, onclick = null) {
    const inner = [h('span.st-emoji', emoji), h('b', String(value)), h('span', label)];
    return href ? h('a.stat', { href, onclick }, inner) : h('div.stat', inner);
  }
}
