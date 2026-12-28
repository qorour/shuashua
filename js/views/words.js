// Your vocabulary: progress per HSK level, filters, search. Tap a word to change its status.
// ⭐ Starred: the words you marked as important, with the line you starred each one in.
// Words you tapped that aren't in the built-in list are here too, with the meaning kept in your notebook (js/lex.js).
import { h, icon } from '../ui.js';
import { vocabulary, searchWords } from '../content.js';
import { openWord, openWordSearch } from '../wordsheet.js';
import { fillNotebook } from '../backfill.js';
import { starredWords, isStarred, clockTime } from '../stars.js';
import { infoOf, wordOf } from '../lex.js';
import { parseLine, plainText } from '../text.js';
import { looseKey } from '../pinyin.js';
import * as K from '../knowledge.js';

const FILTERS = [['all', 'All'], ['starred', '⭐ Starred'], ['due', 'Due'], ['learning', 'Learning'], ['known', 'Known'], ['new', 'Not seen'], ['looked', 'Looked up']];
const STATUS = ['New', 'Learning', 'Known', 'Ignored'];
const plainLine = (line) => plainText(parseLine(line || ''));

/**
 * Words outside the built-in list that are yours: tapped, starred, or given a status. (Every other word a video ever
 * showed is tracked too, but those aren't listed: there would be thousands, with nothing to say about them.)
 */
function ownWords(st, vocab) {
  const mine = Object.keys(st.words).filter((zh) => st.words[zh].s !== K.UNSEEN || st.words[zh].looks > 0);
  return new Map([...new Set([...mine, ...Object.keys(st.starred || {})])].filter((zh) => !vocab.has(zh)).map((zh) => [zh, wordOf(st, zh)]));
}

export function renderWords(app, root) {
  const st = app.state;
  const vocab = vocabulary();
  let own = ownWords(st, vocab);
  let filter = app.wordsFilter || 'all'; // Me → ⭐ starred opens this list on its Starred tab
  delete app.wordsFilter;
  let level = 0;
  let query = '';
  let limit = 120;

  const bars = h('div.level-bars');
  const drawBars = () => {
    const b = K.levelBreakdown(st, new Map([...vocab, ...own]));
    bars.replaceChildren(...[1, 2, 3, 4].map((L) => {
      const d = b[L];
      const pct = (n) => `${(100 * n / Math.max(1, d.total)).toFixed(1)}%`;
      return h('button.lv-row', { class: level === L ? 'on' : '', onclick: () => { level = level === L ? 0 : L; limit = 120; draw(); } },
        h('div.lv-name', L === 4 ? 'Beyond' : `HSK ${L}`),
        h('div.lv-bar', { role: 'img', 'aria-label': `${d.known} known, ${d.learning} learning, ${d.unseen} not seen of ${d.total}` },
          h('span.k', { style: { width: pct(d.known) } }), h('span.l', { style: { width: pct(d.learning) } })),
        h('div.lv-num', `${d.known}/${d.total}`));
    }));
  };

  /** Does a word match what you typed? 汉字, pinyin with or without tones, or English. */
  const matches = (w) => {
    const q = query.trim().toLowerCase();
    const plain = looseKey(q);
    return !q || w.zh.includes(q) || (plain && looseKey(w.py).startsWith(plain)) || (w.gloss || '').toLowerCase().includes(q);
  };

  const list = h('div.word-list');
  const counter = h('span.muted');
  /** ⭐ Starred: newest first, each with where you starred it. Words from the full dictionary keep what was saved with the star. */
  const drawStarred = () => {
    const rows = starredWords(st).map((e) => ({ ...wordOf(st, e.zh), e })).filter((w) => (!level || Math.min(4, w.level) === level) && matches(w));
    counter.textContent = `${rows.length} starred`;
    list.replaceChildren(...rows.map((w) => {
      const m = w.e.m[0];
      const s = K.status(st, w.zh);
      return h('button.word-row.star-row', { onclick: () => openWord(app, w.zh, { noLookup: true }) },
        h('span.r-zh', { lang: 'zh-CN' }, h('span.star-mark', { 'aria-label': 'starred' }, '★'), w.zh), h('span.r-py', w.py), h('span.r-en', w.gloss),
        h('span.chip', { class: `st-${s}` }, STATUS[s]),
        m ? h('span.star-row-line', h('span', { lang: 'zh-CN' }, plainLine(m.line)), h('small', m.vid ? ` 🎬 ${m.title || 'a video'} · ${clockTime(m.start)}${w.e.m.length > 1 ? ` · +${w.e.m.length - 1} more` : ''}` : ` 📖 ${m.title || 'a lesson'}`)) : null);
    }));
    if (!rows.length) {
      list.append(h('div.empty-star',
        h('p', query ? 'No starred words match.' : 'No starred words yet.'),
        query ? null : h('p.muted', 'Tap ☆ in a word\'s pop-up, or press and hold a word in a video\'s subtitles. Starred words get a gold star wherever they show up and come back sooner (and more often) in your reviews.')));
    }
    chips.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.f === filter));
  };
  const draw = () => {
    own = ownWords(st, vocab);
    drawBars();
    chips.querySelector('[data-f="starred"]').textContent = `⭐ Starred${starredWords(st).length ? ` ${starredWords(st).length}` : ''}`;
    if (filter === 'starred') return drawStarred();
    const now = Date.now();
    let rows = [...(query ? searchWords(query, 200) : vocab.values()), ...[...own.values()].filter(matches)];
    const due = new Set(filter === 'due' ? K.dueWords(st, now) : []);
    rows = rows.filter((w) => {
      const r = st.words[w.zh];
      const s = r?.s ?? K.UNSEEN;
      if (level && Math.min(4, w.level || 4) !== level) return false;
      if (filter === 'due') return due.has(w.zh);
      if (filter === 'learning') return s === K.LEARNING;
      if (filter === 'known') return s === K.KNOWN;
      if (filter === 'new') return s === K.UNSEEN;
      if (filter === 'looked') return r?.looks > 0;
      return true;
    });
    if (filter === 'due' || filter === 'learning') rows.sort((a, b) => (st.words[a.zh]?.due || 0) - (st.words[b.zh]?.due || 0));
    if (filter === 'looked') rows.sort((a, b) => (st.words[b.zh]?.last || 0) - (st.words[a.zh]?.last || 0));
    counter.textContent = `${rows.length} word${rows.length === 1 ? '' : 's'}`;
    list.replaceChildren(...rows.slice(0, limit).map((w) => {
      const s = K.status(st, w.zh);
      const starred = isStarred(st, w.zh);
      return h('button.word-row', { class: starred ? 'is-starred' : '', onclick: () => openWord(app, w.zh, { noLookup: true }) },
        h('span.r-zh', { lang: 'zh-CN' }, starred ? h('span.star-mark', { 'aria-label': 'starred' }, '★') : null, w.zh), h('span.r-py', w.py), h('span.r-en', w.gloss || ''),
        h('span.chip', { class: `st-${s}` }, STATUS[s]));
    }));
    lookUpShown(rows.slice(0, limit));
    if (rows.length > limit) list.append(h('button.btn.ghost.more', { onclick: () => { limit += 200; draw(); } }, `Show more (${rows.length - limit})`));
    if (!rows.length) list.append(h('p.muted.empty', query ? 'No matches.' : 'Nothing here yet. Keep scrolling!'));
    chips.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.f === filter));
  };

  /** Words on screen that have no meaning yet: look them up in the background, then fill them in. */
  let gone = false;
  const lookUpShown = (rows) => {
    const bare = rows.map((w) => w.zh).filter((zh) => !infoOf(st, zh));
    if (bare.length) fillNotebook(app, bare).then((n) => { if (n && !gone) draw(); }).catch(() => { /* offline: next time */ });
  };

  const search = h('input.search', { type: 'search', placeholder: 'Search pinyin, 汉字 or English', 'aria-label': 'Search your words', oninput: (e) => { query = e.target.value; limit = 120; draw(); } });
  const chips = h('div.chips.filters', FILTERS.map(([f, label]) => h('button.chip', { dataset: { f }, onclick: () => { filter = f; limit = 120; draw(); } }, label)));
  const due = K.todayPortion(st).left;
  root.replaceChildren(h('div.page',
    h('header.page-head', h('h1', 'Your words'), h('div.head-actions',
      h('a.btn.primary', { href: '#/review' }, '🔁 Review', due ? h('span.badge-n', due) : null),
      h('button.btn', { onclick: () => openWordSearch(app) }, icon('plus'), ' Add a word'))),
    h('p.muted', 'Green = known · amber = learning · ★ = starred (comes back more often). Tap a level to filter. Words get marked as you scroll: tapping one means "teach me this", watching without tapping slowly counts as knowing it.'),
    bars, h('div.list-tools', search, chips, counter), list));
  draw();
  const onChange = () => draw();
  app.bus.addEventListener('words-changed', onChange);
  app.bus.addEventListener('stars-changed', onChange);
  return () => { gone = true; app.bus.removeEventListener('words-changed', onChange); app.bus.removeEventListener('stars-changed', onChange); };
}
