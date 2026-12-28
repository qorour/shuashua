// Progress page: streak, minutes, words, today's reviews, accuracy, what the feed has learned about you, and the videos
// you watched or saved (they open right here in the feed, with their subtitles).
import { h, icon, toast } from '../ui.js';
import { TOPICS, vocabulary, byId } from '../content.js';
import { health } from '../health.js';
import { streakDays, topTopics, learnedTaste } from '../recommender.js';
import { todayKey, isBroken } from '../store.js';
import { hasSubs } from '../subs.js';
import { watchUrl } from '../youtube.js';
import * as K from '../knowledge.js';
import { starredCount } from '../stars.js';
import { SKILLS, accuracy, answers, weakest } from '../skills.js';

const RECENT = 20; //    videos in "Recently watched"
const FOLDED = 6; //     rows a list shows until you ask for all of them
const MIN = 6e4, HOUR = 36e5, DAY = 864e5;

/** The videos you saw last, newest first (also ones you flicked past by accident). byVideo: id → video. → [{ v, last }] */
export function recentVideos(state, byVideo, n = RECENT) {
  return Object.entries(state.history).filter(([id, x]) => byVideo.has(id) && x.last && !x.notInterested)
    .sort((a, b) => b[1].last - a[1].last).slice(0, n).map(([id, x]) => ({ v: byVideo.get(id), last: x.last }));
}

/** "5 min ago", "3 h ago", "yesterday", "4 days ago". */
export function ago(t, now = Date.now()) {
  const d = Math.max(0, now - t);
  if (d < MIN) return 'just now';
  if (d < HOUR) return `${Math.floor(d / MIN)} min ago`;
  if (d < DAY && todayKey(t) === todayKey(now)) return `${Math.floor(d / HOUR)} h ago`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY);
  return days <= 1 ? 'yesterday' : `${days} days ago`;
}

/** Can it play in the feed? A video needs its subtitles and must not have failed for good; lessons always can. */
const playsHere = (state, it) => !it.channel || Boolean((it.platform === 'ig' || it.subs?.length || hasSubs(it)) && !isBroken(state, it.vid));

export function renderMe(app, root) {
  const st = app.state;
  const now = Date.now();
  const today = st.daily[todayKey(now)] || {};
  const words = Object.values(st.words);
  const known = words.filter((r) => r.s === K.KNOWN).length;
  const learning = words.filter((r) => r.s === K.LEARNING).length;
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

  const totalVocab = [...vocabulary().values()].filter((w) => w.level <= 3).length;
  const byVideo = new Map([...app.baseVideos, ...app.videos].map((v) => [v.id, v]));
  const find = (id) => byVideo.get(id) || byId.get(id) || app.customItems.find((x) => x.id === id); // a saved video stays listed even if it has left the feed

  // The dot in the tab bar brought you here; what it is about is on Settings.
  const needsYou = health(app).some((p) => p.level === 'warn');
  const toSettings = h('a.btn', { href: '#/settings', 'aria-label': needsYou ? 'Settings, something needs attention' : 'Settings' }, icon('gear'), ' Settings', needsYou ? h('span.nav-dot', { 'aria-hidden': 'true' }) : null);

  root.replaceChildren(h('div.page',
    h('header.page-head', h('h1', 'Your progress'), toSettings),
    h('div.stat-grid',
      stat('🔥', streak, 'day streak'),
      stat('⏱️', `${mins}/${goal}`, 'minutes today'),
      stat('✅', known, `words known (of ${totalVocab} HSK 1–3)`),
      stat('⭐', starredCount(st), 'starred words', '#/words', () => { app.wordsFilter = 'starred'; }),
      stat('📌', learning, 'learning'),
      stat('🎯', `HSK ${st.profile.level.toFixed(1)}`, 'estimated level')),
    reviewPanel(),
    skillPanel(),
    h('section.panel', h('h2', 'Last 14 days'), chart, h('p.muted.small', acc == null ? 'Answer some quizzes to see your accuracy.' : `Quiz accuracy this week: ${acc}%`)),
    tastePanel(),
    st.speaking.length ? h('section.panel', h('h2', 'Speaking'), h('div.speak-log', st.speaking.slice(0, 6).map((s) => h('div.sl-row', h('span.sl-score', { class: s.score >= 70 ? 'good' : s.score >= 40 ? 'ok' : 'bad' }, s.score), h('span', { lang: 'zh-CN' }, s.target))))) : null,
    listPanel('Saved', () => st.saved.map(find).filter(Boolean).map((it) => ({ it, note: it.en && it.titleZh ? it.en : it.channel?.name || '' })),
      { why: '🔖 From your saved', empty: 'Tap 🔖 on a video or a story to keep it here.', remove: unsave }),
    listPanel('Recently watched', () => recentVideos(st, byVideo).map(({ v, last }) => ({ it: v, note: `${v.channel?.name || 'YouTube'} · ${ago(last)}` })),
      { why: '🕘 Watched before', empty: 'The videos you watch are listed here, so you can go back to one.' })));

  /** Today's words to review: a number you can reach, and how far along you are. */
  function reviewPanel() {
    const { left, done } = K.todayPortion(st, now);
    const n = (x) => `${x} word${x === 1 ? '' : 's'}`;
    const text = left && done ? `${n(done)} done, ${left} to go.`
      : left ? `${n(left)} for today. It takes a few minutes, and questions in the feed count too.`
        : done ? `🎉 Done for today: ${n(done)} answered. The next ones come tomorrow.`
          : 'Nothing to review today. Tap words in the videos, and they come back here.';
    return h('section.panel', h('h2', '🔁 Today\'s reviews'), h('p', text),
      left && done ? h('div.tb-bar', { role: 'img', 'aria-label': `${done} of ${done + left} done` }, h('span', { style: { width: `${(100 * done) / (done + left)}%` } })) : null,
      left ? h('p', h('a.btn', { href: '#/review' }, done ? 'Carry on' : 'Start')) : null);
  }

  /** What the feed goes by: your picks, corrected by what you watch. */
  function tastePanel() {
    const topics = topTopics(st, 8);
    const maxW = Math.max(...topics.map((t) => t.w), 0.01);
    const { likes, less } = learnedTaste(st);
    const chanName = new Map(app.baseVideos.map((v) => [v.ch, v.channel?.name]));
    const chips = (label, rows) => (rows.length ? h('div', h('p.small', label), h('div.chips', rows.map((r) => h('span.chip', r.topic ? `${TOPICS[r.topic].emoji} ${TOPICS[r.topic].en}` : `📺 ${chanName.get(r.ch) || r.ch}`)))) : null);
    return h('section.panel', h('h2', 'What the feed has learned about you'),
      h('p.muted.small', likes.length || less.length ? 'From what you watch, like, skip and save. It starts from your picks, and what you do counts for more.' : 'Your picks for now. Watch and skip a few videos, and it learns what you really like.'),
      chips('You go for', likes),
      chips('Less of', less),
      h('p.small', 'Topics, strongest first'),
      h('div.topic-bars', topics.map((t) => h('div.tb', h('span.tb-name', `${TOPICS[t.t].emoji} ${TOPICS[t.t].en}`), h('span.tb-bar', h('span', { style: { width: `${(100 * t.w) / maxW}%` } })),
        h('span.tb-trend', t.learned > 0.08 ? h('span', { title: 'More than you picked' }, '↑') : t.learned < -0.08 ? h('span', { title: 'Less than you picked' }, '↓') : '')))),
      h('a.btn.ghost.small', { href: '#/settings' }, 'Change your picks'));
  }

  /** A list of videos and lessons that open in the feed. rows() → [{ it, note }]; remove(id, redraw): a × on each row. */
  function listPanel(title, rows, { why, empty, remove = null }) {
    const head = h('h2');
    const list = h('div.saved-list');
    const foot = h('p');
    let all = false;
    const draw = (focusAt = -1) => {
      const entries = rows();
      head.textContent = remove && entries.length ? `${title} (${entries.length})` : title;
      list.replaceChildren(...entries.slice(0, all ? entries.length : FOLDED).map(({ it, note }) => {
        const name = it.titleZh || it.termZh || it.char || it.title || it.en;
        return h('div.row', { style: { borderBottom: '1px solid var(--line)' } },
          h('button.saved-row', { onclick: () => open(it, why), style: { flex: '1', minWidth: '0', minHeight: '48px', borderBottom: '0' } },
            h('span', { 'aria-hidden': 'true' }, it.emoji || '📺'), h('span', { style: { minWidth: '0', overflowWrap: 'anywhere' } }, name, h('small.muted', { style: { display: 'block' } }, note))),
          remove ? h('button.icon-btn', { 'aria-label': `Remove ${name} from your saved list`, title: 'Remove', onclick: () => remove(it.id, draw) }, icon('close')) : null);
      }));
      foot.replaceChildren(!entries.length ? h('span.muted', empty) : entries.length > FOLDED && !all ? h('button.btn.small', { onclick: () => { all = true; draw(); } }, `Show all ${entries.length}`) : '');
      // The row you removed is gone: keyboard users stay where they were in the list.
      if (focusAt >= 0) list.querySelectorAll('.icon-btn')[Math.min(focusAt, entries.length - 1)]?.focus();
    };
    draw();
    return h('section.panel', head, list, foot);
  }

  /** Play it in the feed, right after the card you were on. What can't play here opens on YouTube, and says so. */
  function open(it, why) {
    if (!playsHere(st, it)) {
      toast('This one can\'t play in the app, so it opens on YouTube', 4000);
      window.open(watchUrl(it), '_blank', 'noopener');
      return;
    }
    const key = `again:${it.id}:${Date.now()}`;
    app.play(it.channel ? { key, type: 'video', video: it, why } : { key, type: it.type, item: it, why });
  }

  function unsave(id, redraw) {
    const at = st.saved.indexOf(id);
    const put = (saved, focusAt) => {
      st.saved = st.saved.filter((x) => x !== id);
      if (saved) st.saved.splice(at, 0, id);
      if (st.history[id]) st.history[id].saved = saved;
      app.store.saveSoon();
      app.feed?.cards.forEach((c) => c.drawRail?.()); // the bookmark on its card, if it's still in the feed
      redraw(focusAt);
    };
    put(false, at);
    toast('Removed from your saved list', 6000, { label: 'Undo', onClick: () => put(true) });
  }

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
      w ? h('p.small', `🎯 Focus right now: ${SKILLS[w.skill].emoji} ${SKILLS[w.skill].en.toLowerCase()} (${Math.round(w.acc * 100)}%). You'll see more of it in the feed.`)
        : h('p.muted.small', Object.keys(SKILLS).some((k) => answers(st, k) >= 1) ? 'Lower bars get a little more practice in the feed. A clear focus shows here once a few skills have 4+ answers.' : 'Answer a few drills and this fills in.'));
  }

  function stat(emoji, value, label, href, onclick = null) {
    const inner = [h('span.st-emoji', emoji), h('b', String(value)), h('span', label)];
    return href ? h('a.stat', { href, onclick }, inner) : h('div.stat', inner);
  }
}
