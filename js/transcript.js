// Every line of a video in one list that follows along while it plays: in the side panel on a computer (with the words
// that are probably new to you), and one tap away on the phone (⋯ → All lines). Tap a line to hear it, a word for its
// meaning. A long line that is shown in parts over the video is one row again here.
import { h, icon, sheet } from './ui.js';
import { renderLine, renderEnglish } from './render.js';
import { wordInfo, wordLevel, shortGloss } from './content.js';
import { infoOf } from './lex.js';
import { openWord, findMeaning } from './wordsheet.js';
import { joinSyllables } from './pinyin.js';
import { clockTime } from './stars.js';
import * as K from './knowledge.js';

const LET_ME_READ_MS = 4000; // you scrolled the list yourself: don't move it for a while
const SETTLE_MS = 300; // the side panel is only filled once you stay on a card
const NEW_WORDS = 12;

/** The lines as rows: { from, to } are indexes into the lines (more than one when a long line was cut in parts). */
const rowsOf = (cues) => cues.reduce((rows, c, i) => {
  if (c.part && rows.length) rows.at(-1).to = i; else rows.push({ from: i, to: i });
  return rows;
}, []);

/** A word tapped outside the video: it pauses like for a word in the subtitles, and counts like one. */
function openFrom(app, card, tokOrZh, moment) {
  card.holdForSheet();
  card.signals.lookups++;
  openWord(app, tokOrZh, { onLookup: (zh) => card.looked.add(zh), hear: card.hearWord, moment });
}

/**
 * The list of lines of a video card whose subtitles are there. inSheet: it's in a sheet and the video waits behind it,
 * so a tap plays just that line; otherwise the video carries on from there. scroller: what scrolls (default: the list).
 * → { el, setLine(i), destroy() }
 */
export function videoTranscript(app, card, { inSheet = false, scroller = null } = {}) {
  const cues = card.spec.video.subs;
  const rows = rowsOf(cues);
  const el = h('div.vtr', { role: 'group', 'aria-label': 'All lines of this video' });
  const box = scroller || el;
  let current = -1;
  let readAt = -LET_ME_READ_MS;
  let placed = false; // the first time it goes straight to the line, later it glides
  const reading = () => { readAt = Date.now(); };
  for (const t of ['wheel', 'touchmove', 'pointerdown']) box.addEventListener(t, reading, { passive: true });

  const play = (r) => { app.tts.cancel?.(); if (inSheet) card.playLine(r.from, r.to); else card.playFrom(r.from); };
  function draw() {
    const s = app.state.settings;
    rows.forEach((r) => {
      const parts = [];
      for (let i = r.from; i <= r.to; i++) {
        const line = renderLine(cues[i].tokens, app, { pinyin: s.vidPinyin || 'all' }).el;
        line._moment = card.momentAt(i);
        parts.push(line);
      }
      const en = cues[r.from].en;
      const at = clockTime(cues[r.from].start);
      r.el = h('div.vtr-row', { onclick: (e) => {
        const w = e.target.closest('.w');
        if (!w) { play(r); return; }
        e.stopPropagation();
        openFrom(app, card, w._tok, w.closest('.zh-line')._moment);
      } },
      h('button.vtr-play', { type: 'button', 'aria-label': inSheet ? `Play the line at ${at}` : `Play from ${at}` }, icon('play'), at),
      h('div.vtr-text', parts, en ? renderEnglish(en, { state: { settings: { ...s, english: s.vidEnglish || 'show' } } }) : null));
    });
    el.replaceChildren(...rows.map((r) => r.el));
    rows[current]?.el.classList.add('current');
  }
  /** Line i is on screen: mark its row and bring it to the middle (unless you're reading elsewhere in the list). */
  function setLine(i) {
    const next = rows.findIndex((r) => i >= r.from && i <= r.to);
    if (next === current) return;
    rows[current]?.el.classList.remove('current');
    current = next;
    const row = rows[current]?.el;
    if (!row) return;
    row.classList.add('current');
    if (Date.now() - readAt < LET_ME_READ_MS) return;
    const a = box.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    const glide = placed && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    placed = true;
    box.scrollTo({ top: box.scrollTop + b.top - a.top - (a.height - b.height) / 2, behavior: glide ? 'smooth' : 'auto' });
  }

  draw();
  app.bus.addEventListener('look-changed', draw); // pinyin or English switched on or off
  const before = card.onLine; // the side panel's own list, when this one is opened on top of it
  card.onLine = (i) => { before?.(i); setLine(i); };
  return {
    el, setLine,
    destroy() {
      card.onLine = before;
      app.bus.removeEventListener('look-changed', draw);
      for (const t of ['wheel', 'touchmove', 'pointerdown']) box.removeEventListener(t, reading);
      el.remove();
    },
  };
}

/** Which line the video is at now (-1: none yet). */
const lineNow = (card) => card.lineIndex(card.lineMoment());

/** ⋯ → All lines: the list in a sheet. The video pauses, and carries on when the sheet closes. */
export function openTranscript(app, card) {
  let list = null;
  let closed = false;
  const wait = h('p.muted', 'Loading the lines…');
  const retry = h('button.btn', { type: 'button', onclick: () => { retry.textContent = 'Loading the lines…'; card.retrySubs(); } });
  /** The subtitles didn't load: say so, with another try (card.subsReady only ever answers with lines). */
  const failed = () => {
    retry.textContent = '↻ Subtitles didn\'t load. Tap to try again';
    if (retry.parentNode !== wait) wait.replaceChildren(retry); // (moving it would drop the focus)
  };
  card.holdForSheet();
  const s = sheet(h('div.vtr-sheet', h('h3.sheet-title', '📜 All lines'), h('p.muted.small', 'Tap a line to hear it, a word for its meaning.'), wait),
    { label: 'All lines', wide: true, stay: true, onClose: () => { closed = true; card.onSubsFail = null; list?.destroy(); } });
  card.onSubsFail = failed;
  if (card.subsFailed()) failed();
  card.subsReady.then((cues) => {
    if (closed) return;
    if (!cues?.length) { wait.textContent = 'This video has no subtitles.'; return; }
    list = videoTranscript(app, card, { inSheet: true, scroller: s.el });
    wait.replaceWith(list.el);
    list.setLine(lineNow(card));
  });
  return s;
}

/**
 * Words of the video that are probably new to you (not the ones you're already learning), up to 12, in the order they
 * come. When there are more, the ones from the HSK lists go first, then the ones said most often. → [{ tok, i }]
 * (i = the line it's first in)
 */
export function newWords(state, cues, max = NEW_WORDS) {
  const found = new Map();
  cues.forEach((c, i) => c.tokens.forEach((tok) => {
    if (tok.t !== 'w' || tok.name) return;
    const seen = found.get(tok.zh);
    if (seen) { seen.n++; return; }
    const level = wordLevel(tok.zh);
    if (K.status(state, tok.zh) === K.UNSEEN && K.pKnown(state, tok.zh, level) < 0.5) found.set(tok.zh, { tok, i, n: 1, level, at: found.size });
  }));
  return [...found.values()]
    .sort((a, b) => a.level - b.level || b.n - a.n || a.at - b.at).slice(0, max)
    .sort((a, b) => a.at - b.at);
}

function newWordsList(app, card, cues) {
  const list = h('div.side-words');
  const el = h('div.side-new', h('h4', 'New words here'), list);
  const drop = (row) => { row.remove(); if (!list.firstChild) el.remove(); };
  for (const { tok, i } of newWords(app.state, cues)) {
    const known = wordInfo(tok).gloss || infoOf(app.state, tok.zh)?.gloss;
    const gloss = h('span.r-en', known ? shortGloss(known, 40) : '…');
    const row = h('button.word-row.compact', { onclick: () => openFrom(app, card, tok, card.momentAt(i)) },
      h('span.r-zh', { lang: 'zh-CN' }, tok.zh), h('span.r-py', joinSyllables(tok.py)), gloss);
    list.append(row);
    // Not in the built-in list, nor tapped before: its meaning comes from the full dictionary, a moment later.
    if (!known) findMeaning(tok.zh, tok.py).then((m) => { if (m.gloss) gloss.textContent = shortGloss(m.gloss, 40); else drop(row); }).catch(() => drop(row));
  }
  return list.firstChild ? el : null;
}

/** What the side panel shows for a video: the lines, following along, and the new words. Filled once you stay on the card. */
export function sideTranscript(app, card) {
  const el = h('div.side-video');
  let list = null;
  let gone = false;
  const timer = setTimeout(() => card.subsReady?.then((cues) => {
    if (gone || !cues?.length) return;
    list = videoTranscript(app, card);
    el.append(list.el);
    const words = newWordsList(app, card, cues);
    if (words) el.append(words);
    list.setLine(lineNow(card));
  }), SETTLE_MS);
  return { el, destroy() { gone = true; clearTimeout(timer); list?.destroy(); el.remove(); } };
}
