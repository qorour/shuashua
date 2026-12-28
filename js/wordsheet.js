// The word pop-up: meaning, pinyin, audio, the line you tapped it in (every word in it tappable, with
// the line before it a tap away), your status for the word, and under "More" an example and one-tap
// links to Pleco / MDBG / YouGlish.
// Meaning: the built-in list (data/dict.js), else the full dictionary (CC-CEDICT, js/cedict.js, loaded on
// demand), else the word cut into pieces that have one (subtitles join words freely: 我们的, 看一下).
// Sound: a recording, one the PC makes there and then (npm run dev), or a natural device voice, and when
// there's none of those, it says so and offers the moment in the video (never a robotic voice).
// ⭐ Star: mark a word as important to you (js/stars.js). It keeps where you starred it, stands out in subtitles and
// comes back sooner (and more often) in reviews.
// Every word you tap or star is noted with its meaning and its line (js/lex.js), so it can come back as a question.
import { h, icon, sheet, fmtDays, toast } from './ui.js';
import { wordInfo, lookupWord, exampleFor, items, byId, searchWords } from './content.js';
import { cedict, cedictAvailable, piecesHere, pickSense, breakDown, firstSense } from './cedict.js';
import { joinSyllables } from './pinyin.js';
import { renderWordBig, renderPinyin, renderLine, renderEnglish } from './render.js';
import * as K from './knowledge.js';
import { bump } from './store.js';
import { lineCode } from './voices.js';
import { parseLine } from './text.js';
import { isStarred, star, unstar, restore, hasMoment, sameMoment, removeMoment, clockTime, starredCount, lineOf } from './stars.js';
import { noteWord } from './lex.js';
import { momentPlayer } from './moment.js';

/** Show (or take off) the star on every copy of the word on screen right now, without redrawing anything. */
function markEverywhere(zh, on) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.w').forEach((el) => { if (el._tok?.zh === zh) el.classList.toggle('starred', on); });
}
const starsChanged = (app, zh) => {
  app.store.saveSoon();
  app.bus.dispatchEvent(new CustomEvent('stars-changed', { detail: { zh } }));
  app.bus.dispatchEvent(new CustomEvent('words-changed'));
};

/** A piece of a longer word: the built-in list first, then the full dictionary. → { gloss, py, syl } | null */
async function anyMeaning(piece) {
  const b = lookupWord(piece);
  if (b?.gloss) return { gloss: b.gloss, py: b.py, syl: b.syl };
  const e = pickSense(await cedict(piece));
  return e ? { gloss: e.g, py: e.py, syl: e.syl } : null;
}

/**
 * What a word outside the built-in list means: the full dictionary, else its pieces (看一下 = 看 + 一下).
 * syl: how it's read here, if known. → { gloss, syl, parts? } (parts: [{ zh, py, gloss, at }], the pieces it was cut in),
 * or { missing: true, sure, parts? }: sure = the full dictionary was there to look in, and doesn't have it. With parts
 * when not sure: the word could be cut up, but that is only a guess, to show and not to keep.
 */
export async function findMeaning(zh, syl = []) {
  let sense = pickSense(await cedict(zh), syl);
  // Not found proves something only if every file the word and its pieces live in really loaded.
  const here = !sense && (await piecesHere(zh));
  if (here) sense = pickSense(await cedict(zh), syl); // (the first try may be the one that failed)
  if (sense) return { gloss: sense.g, syl: syl.length ? syl : sense.syl };
  const readings = new Map();
  const parts = await breakDown(zh, async (piece) => {
    const m = await anyMeaning(piece);
    if (m) readings.set(piece, m.syl);
    return m;
  });
  if (!parts) return { missing: true, sure: here && (await cedictAvailable()) };
  // The subtitle's own pinyin knows the reading in context: use it for each piece.
  if (syl.length === [...zh].length) for (const p of parts) p.py = joinSyllables(syl.slice(p.at, p.at + [...p.zh].length));
  // Without the word's own file the dictionary may well have it: 细节 is not "thin + festival".
  if (!here) return { missing: true, sure: false, parts };
  // No reading known (a word tapped before the notebook existed): it's the pieces' readings.
  const read = syl.length ? syl : parts.flatMap((p) => readings.get(p.zh) || []);
  return { gloss: parts.map((p) => firstSense(p.gloss)).join(' + '), syl: read, parts };
}

/**
 * The line a word on screen is in, for the word sheet to show and a ⭐ star to keep: any line drawn with renderLine
 * (a lesson, a transcript, a quiz). A line that already is a moment (el._moment) says so itself. null: no line.
 * item: the lesson the line belongs to, if known.
 */
export function momentOfLine(w, item = null) {
  const line = w.closest('.zh-line');
  if (!line?._tokens) return null;
  if (line._moment) return { ...line._moment };
  // The English is next to the line, or one level up when the line has a box of its own there.
  let box = line.parentElement;
  let en = box?.querySelector('.en-line');
  if (!en && box?.parentElement?.querySelectorAll('.zh-line').length === 1) en = box.parentElement.querySelector('.en-line');
  return { item: item?.id || null, line: lineOf(line._tokens), en: en?.textContent || '', title: item?.en || '' };
}

/**
 * ⭐ Star a word, keeping the moment you're in (if any). A word you hadn't started (or had ignored) goes into your
 * reviews; one you know stays known. → { added, first } from stars.js.
 */
export function starWord(app, zh, { py = '', gloss = '', moment = null } = {}) {
  const st = app.state;
  const g = gloss || st.lex?.[zh]?.g || '';
  const r = star(st, zh, { py, gloss: g, moment });
  const s = K.status(st, zh);
  if (s === K.UNSEEN || s === K.IGNORED) K.setStatus(st, zh, K.LEARNING);
  if (r.first) bump(st, 'stars');
  noteWord(st, zh, { py, g, moment });
  // Starred with a long press, without opening the sheet: the meaning is still to be looked up.
  if (!g) {
    findMeaning(zh, String(py).split(' ').filter(Boolean)).then((m) => {
      if (!m.gloss) return;
      const reading = m.syl.join(' ');
      noteWord(st, zh, { py: reading, g: m.gloss });
      if (isStarred(st, zh)) star(st, zh, { py: reading, gloss: m.gloss });
      app.store.saveSoon();
    }).catch(() => { /* offline: opening the word asks again */ });
  }
  markEverywhere(zh, true);
  starsChanged(app, zh);
  return r;
}
/** Take the star off (the word's status stays as it is). → the removed entry, for Undo. */
export function unstarWord(app, zh) {
  const e = unstar(app.state, zh);
  markEverywhere(zh, false);
  starsChanged(app, zh);
  return e;
}

const STATUS_LABEL = { 0: 'New to you', 1: 'Learning', 2: 'Known', 3: 'Ignored' };

const HAN = /[\u3400-\u9fff]/;

/**
 * The lines around a moment: the video's subtitles (when it's the one on screen), or the lesson's. For the line shown
 * in the word sheet. → { i, at(i) → that line as a moment or null, play(i) } or null when there's nothing to play it.
 */
function linesAround(app, moment) {
  if (!moment) return null;
  const card = app.feed?.current;
  if (moment.vid) {
    const i = card?.lineIndex?.(moment) ?? -1;
    return i < 0 ? null : { i, at: card.momentAt, play: card.playLine };
  }
  const item = moment.item && (byId.get(moment.item) || (card?.spec?.item?.id === moment.item ? card.spec.item : null));
  const at = (k) => { const l = item.lines[k]; return l ? { item: item.id, line: lineOf(l.tokens), en: l.en || '', title: item.en || '' } : null; };
  const i = item?.lines ? item.lines.findIndex((l) => lineOf(l.tokens) === moment.line) : -1;
  if (i < 0) return null;
  const s = app.state.settings;
  return { i, at, play: (k) => app.tts.speak(item.lines[k].zh, { code: lineCode(item, item.lines[k]), rate: s.rate, voiceURI: s.voiceURI }) };
}

/**
 * tokOrZh: a word token from a line, or a bare word string.
 * ctx: { itemId, onLookup, noLookup, hear(zh) → a function that plays the moment in the video where it's said, or null,
 *        answered: words whose answer is on the card you tapped in (looking again isn't forgetting them),
 *        moment: where you are with this word right now ({ vid, start, end, line, en, title } or { item, line, en }):
 *        the sheet shows that line, and a ⭐ star keeps it }
 */
export function openWord(app, tokOrZh, ctx = {}) {
  const st = app.state;
  const info = typeof tokOrZh === 'string' ? (lookupWord(tokOrZh) || { zh: tokOrZh, syl: [], py: '', gloss: null, level: 4 }) : wordInfo(tokOrZh);
  const zh = info.zh;
  const moment = ctx.moment || null;
  const before = K.status(st, zh);
  if (!info.name) {
    // (A word you hadn't started is still a new one to learn, even from an answer.)
    const again = before !== K.UNSEEN && ctx.answered?.includes(zh);
    if (!ctx.noLookup && !again) {
      K.lookup(st, zh);
      bump(st, 'looks');
      if (before === K.UNSEEN) bump(st, 'newWords');
      ctx.onLookup?.(zh);
    }
    noteWord(st, zh, { py: info.syl, g: info.gloss, moment });
    app.store.saveSoon();
  }
  const hear = ctx.hear?.(zh) || null;

  // Meaning not in the built-in list: look in the full dictionary, then try the word's pieces.
  let meaning = info.gloss || info.name ? 'ready' : 'looking';
  let parts = null;
  let haveFull = true;
  let chosen = false; // you picked a status yourself: leave it alone
  async function lookUp() {
    const m = await findMeaning(zh, info.syl);
    if (m.missing) {
      haveFull = m.sure;
      if (m.parts) { parts = m.parts; meaning = 'parts'; return; }
      meaning = 'missing';
      // In no dictionary: a name, or a bit the subtitles misheard. It would only be noise in your reviews.
      if (m.sure && before === K.UNSEEN && !ctx.noLookup && !chosen && !isStarred(st, zh)) {
        K.setStatus(st, zh, K.IGNORED, Date.now(), { bulk: true });
        app.store.saveSoon();
        app.bus.dispatchEvent(new CustomEvent('words-changed'));
      }
      return;
    }
    noteWord(st, zh, { py: m.syl, g: m.gloss });
    app.store.saveSoon();
    if (m.parts) { parts = m.parts; meaning = 'parts'; return; }
    info.gloss = m.gloss;
    info.fromCedict = true;
    if (!info.syl?.length) { info.syl = m.syl; info.py = joinSyllables(m.syl); }
    meaning = 'ready';
  }

  // Sound: 'idle' | 'recording' (the PC is making a recording, a second or two) | 'none' (nothing to say it with).
  let audio = 'idle';
  const setAudio = (a) => { if (audio !== a) { audio = a; render(); } };
  const speakIt = (rate) => {
    app.tts.speak(zh, { code: 'w', py: info.py, rate, voiceURI: st.settings.voiceURI, onRecording: (on) => { if (on) setAudio('recording'); else if (audio === 'recording') setAudio('idle'); } })
      .promise.then((res) => { if (res === 'none') setAudio('none'); else if (res === 'done') setAudio('idle'); });
  };

  // The line you tapped the word in; "line before" and "line after" move it (the word stays the same until you tap one).
  const around = linesAround(app, moment);
  let shown = moment;
  let at = around?.i ?? 0;

  // ⭐ Star: with where you are now. Unstarring can be undone while the sheet is open.
  let undo = null; // { entry } right after an unstar
  let popped = false; // play the star's little pop once, right after starring
  const players = []; // "watch where you starred it" players, destroyed with the sheet
  const toggleStar = () => {
    if (isStarred(st, zh)) {
      undo = { entry: unstarWord(app, zh) };
    } else {
      starWord(app, zh, { py: (info.syl || []).join(' '), gloss: info.gloss || '', moment });
      undo = null;
      popped = true;
    }
    render();
  };

  const body = h('div.word-sheet');
  // Drawing again replaces every button. The one that had the focus (a keyboard, a screen reader) gets it back:
  // without that it drops out of the sheet, to the page behind. Buttons are told apart by data-k, else by their name.
  const keyOf = (el) => el.dataset.k || el.getAttribute('aria-label') || el.textContent;
  const render = () => {
    const had = body.contains(document.activeElement) ? keyOf(document.activeElement) : null;
    draw();
    if (had === null) return;
    const left = [...body.querySelectorAll('button, a[href], summary')].filter((x) => !x.hasAttribute('disabled'));
    const find = (k) => left.find((x) => keyOf(x) === k);
    // Gone, or with nothing left to do ("Before" at the first line, "Undo"): the closest thing to it.
    (find(had) || find(had === 'before' || had === 'after' ? 'play' : 'star') || left[0])?.focus({ preventScroll: true });
  };
  const draw = () => {
    body.replaceChildren();
    for (const p of players.splice(0)) p.destroy();
    const r = K.rec(st, zh);
    const s = K.status(st, zh);
    const starred = isStarred(st, zh);
    const starBtn = !info.name && h('button.icon-btn.ws-star', {
      class: `${starred ? 'on' : ''} ${starred && popped ? 'pop' : ''}`.trim(),
      'aria-pressed': String(starred),
      'aria-label': starred ? 'Starred. Tap to unstar' : 'Star this word (important to me)',
      title: starred ? 'Starred: it stands out and comes back sooner in reviews. Tap to unstar.' : 'Star it: mark it as important to you',
      dataset: { k: 'star' },
      onclick: toggleStar,
    }, starred ? '★' : '☆');
    popped = false;
    const head = h('div.ws-head',
      h('div.ws-word', renderWordBig(info, app)),
      h('div.ws-meta',
        renderPinyin(info, app),
        h('button.icon-btn', { class: audio === 'recording' ? 'busy' : '', 'aria-busy': String(audio === 'recording'), 'aria-label': audio === 'recording' ? 'Recording it…' : 'Play pronunciation', title: audio === 'recording' ? 'Recording it… (once, then it\'s saved)' : 'Play pronunciation', dataset: { k: 'sound' }, onclick: () => speakIt(0.75) }, icon('sound')),
        starBtn));
    const noAudio = audio === 'none' && h('div.ws-noaudio', { role: 'status' },
      h('span', hear ? '🔇 No recording yet. Play the line above to hear it.' : '🔇 No recording yet'),
      h('a.link-btn', { href: `https://youglish.com/pronounce/${encodeURIComponent(zh)}/chinese`, target: '_blank', rel: 'noopener', title: 'Hear it in real YouTube videos' }, 'Hear it on YouGlish ', icon('ext')));
    let gloss;
    if (info.name) gloss = h('p.ws-gloss', `Name: ${info.gloss || zh}`);
    else if (info.gloss) gloss = h('p.ws-gloss', info.gloss, info.fromCedict ? h('span.ws-src', { title: 'From CC-CEDICT (CC BY-SA 4.0), the full dictionary' }, 'CC-CEDICT') : null);
    else if (meaning === 'looking') gloss = h('p.ws-gloss.muted', 'Looking it up…');
    else if (meaning === 'parts') {
      gloss = h('div.ws-parts',
        h('div.ws-label', 'Made of'),
        h('div.ws-part-list', parts.map((p) => h('button.ws-part', { onclick: () => openWord(app, p.zh, { ...ctx, moment }) },
          h('span.ws-part-zh', { lang: 'zh-CN' }, p.zh), h('span.ws-part-py', p.py), h('span.ws-part-en', firstSense(p.gloss))))));
    } else {
      gloss = h('p.ws-gloss.muted', !haveFull ? 'Not in the built-in word list, and the full dictionary isn\'t on this device yet. The links under More look it up.'
        : `Not in the dictionary: probably a name, or a bit the subtitles misheard. ${s === K.IGNORED ? 'It won\'t come up in your reviews. ' : ''}The links under More search further.`);
    }
    const chips = h('div.chips',
      info.level ? h('span.chip', info.level >= 4 ? 'Beyond HSK 3' : `HSK ${info.level}`) : h('span.chip', 'Name'),
      s === K.LEARNING && r?.due ? h('span.chip.soft', `Review ${fmtDays((r.due - Date.now()) / 864e5)}`) : null);
    const line = linePanel();
    body.append(...[head, gloss, line, noAudio, chips].filter(Boolean));
    if (!info.name) {
      const set = (ns) => { chosen = true; K.setStatus(st, zh, ns); app.store.saveSoon(); render(); app.bus.dispatchEvent(new CustomEvent('words-changed')); };
      body.append(h('div.ws-actions', { role: 'group', 'aria-label': 'How well you know it' },
        h('button.btn', { class: s === K.KNOWN ? 'on good' : '', 'aria-pressed': String(s === K.KNOWN), onclick: () => set(K.KNOWN) }, '✓ I know it'),
        h('button.btn', { class: s === K.LEARNING ? 'on warn' : '', 'aria-pressed': String(s === K.LEARNING), onclick: () => set(K.LEARNING) }, '📌 Learning'),
        h('button.btn.ghost', { class: s === K.IGNORED ? 'on' : '', 'aria-pressed': String(s === K.IGNORED), onclick: () => set(K.IGNORED), title: 'Hide from reviews (names, words you don\'t care about)' }, 'Ignore')));
    }
    const star = starPanel();
    if (star) body.append(star);
    // Without a line of its own, an example shows right away; with one it waits under More.
    const ex = example();
    if (ex && !line) body.append(ex);
    const q = encodeURIComponent(zh);
    const more = h('details.ws-more', { open: moreOpen, ontoggle: (e) => { moreOpen = e.currentTarget.open; } },
      h('summary', ex && line ? 'More: another example, dictionaries' : 'More: dictionaries'),
      ex && line ? ex : null,
      ...[...zh].map((c) => items.find((i) => i.type === 'hanzi' && i.char === c)).filter(Boolean)
        .map((it) => h('div.ws-hanzi', h('div.ws-label', `Inside ${it.char}`), h('div', it.parts.map(([p, m]) => `${p} ${m}`).join(' + '), ' → ', it.en), h('div.muted', it.story))),
      h('div.ws-links',
        h('a.link-btn', { href: `plecoapi://x-callback-url/s?q=${q}`, title: 'Open in the Pleco app (if installed)' }, 'Pleco'),
        h('a.link-btn', { href: `https://www.mdbg.net/chinese/dictionary?wdqb=${q}`, target: '_blank', rel: 'noopener' }, 'MDBG ', icon('ext')),
        h('a.link-btn', { href: `https://youglish.com/pronounce/${q}/chinese`, target: '_blank', rel: 'noopener', title: 'Hear it in real YouTube videos' }, 'YouGlish ', icon('ext')),
        h('a.link-btn', { href: `https://translate.google.com/?sl=zh-CN&tl=en&text=${q}`, target: '_blank', rel: 'noopener' }, 'Translate ', icon('ext'))));
    body.append(more);
  };
  let moreOpen = false;
  /** A line with this word marked in it. `m`: the moment it is, for a tap on another of its words (momentOfLine). */
  function drawLine(m, opts) {
    const { el } = renderLine(parseLine(m.line), app, opts);
    el._moment = m;
    el.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === zh) w.classList.add('focus'); });
    return el;
  }
  /** The line you tapped the word in: tap another word in it to go on to that one, play it, or see the line before. */
  function linePanel() {
    if (!shown?.line) return null;
    const s = st.settings;
    const line = drawLine(shown, { pinyin: shown.vid ? s.vidPinyin || 'all' : null });
    line.addEventListener('click', (e) => {
      const w = e.target.closest('.w');
      e.stopPropagation();
      if (w?._tok && w._tok.zh !== zh) openWord(app, w._tok, { ...ctx, moment: shown });
    });
    // English you switched off (or hide until you tap) stays a tap away here too.
    const mode = shown.vid ? s.vidEnglish || 'show' : s.english;
    const en = shown.en && renderEnglish(shown.en, { state: { settings: { ...s, english: mode === 'show' || mode === 'delay' ? 'show' : 'blur' } } });
    const step = (d) => { at += d; shown = around.at(at); render(); };
    const play = around && h('button.btn.small', { dataset: { k: 'play' }, onclick: () => { app.tts.cancel?.(); around.play(at); } }, icon('play'), ' Play this line');
    return h('div.ws-line',
      h('div.ws-label', at === (around?.i ?? 0) ? 'In this line' : at < around.i ? 'Before it' : 'After it'),
      line, en,
      around && h('div.ws-line-foot',
        h('button.btn.small', { disabled: !around.at(at - 1), 'aria-label': 'The line before', dataset: { k: 'before' }, onclick: () => step(-1) }, '‹ Before'),
        play,
        h('button.btn.small', { disabled: !around.at(at + 1), 'aria-label': 'The line after', dataset: { k: 'after' }, onclick: () => step(1) }, 'After ›')));
  }
  /** A sentence from the lessons with the word in it. */
  function example() {
    const ex = exampleFor(zh, ctx.itemId);
    if (!ex) return null;
    const m = { item: ex.item.id, line: lineOf(ex.line.tokens), en: ex.line.en || '', title: ex.item.en || '' };
    return h('div.ws-example',
      h('div.ws-label', 'In your feed'),
      h('div.ws-ex-line', { onclick: (e) => { if (!e.target.closest('.w')) app.tts.speak(ex.line.zh, { code: lineCode(ex.item, ex.line), rate: st.settings.rate, voiceURI: st.settings.voiceURI }); } }, drawLine(m)),
      renderEnglish(ex.line.en, { state: { settings: { ...st.settings, english: 'show' } } }));
  }
  /** What the star means, the other places you starred it (each can be watched again), or Undo. */
  function starPanel() {
    if (info.name) return null;
    if (undo) {
      return h('div.ws-starbox.undo', { role: 'status' },
        h('span', `Unstarred ${zh}.`),
        h('button.btn.small', { onclick: () => { restore(st, zh, undo.entry); undo = null; markEverywhere(zh, true); starsChanged(app, zh); render(); } }, '↩ Undo'));
    }
    if (!isStarred(st, zh)) {
      // The first few times: say what a star does, and the quick way to give one.
      if (starredCount(st) >= 3 || !moment) return null;
      return h('p.ws-tip', '☆ Star the words that matter to you. Quicker: press and hold a word in the subtitles.');
    }
    const e = st.starred[zh];
    const canAdd = moment && !hasMoment(st, zh, moment);
    // The line you're in is already shown above.
    const others = e.m.filter((m) => !(shown?.line && sameMoment(m, shown)));
    const rows = others.map((m) => {
      // A line of the video behind the sheet plays there; any other video gets a small player.
      const here = m.vid ? linesAround(app, m) : null;
      const player = m.vid && !here ? momentPlayer(app, m, { label: 'Watch it', again: 'Watch again' }) : null;
      if (player) players.push(player);
      const which = `${m.vid || m.item} ${m.vid ? m.start : m.line}`; // for the focus: each moment's buttons are its own
      return h('div.ws-moment',
        m.line && h('div.ws-moment-line', drawLine(m)),
        m.en && h('div.ws-moment-en', m.en),
        h('div.ws-moment-foot',
          h('span.ws-moment-src', m.vid ? `🎬 ${m.title || 'A video'} · ${clockTime(m.start)}` : `📖 ${m.title || 'A lesson'}`),
          here && h('button.btn.small', { dataset: { k: `hear ${which}` }, onclick: () => { app.tts.cancel?.(); here.play(here.i); } }, '▶ Hear it here'),
          h('button.ws-moment-x', { 'aria-label': 'Forget this moment', title: 'Forget this moment (the word stays starred)', dataset: { k: `forget ${which}` }, onclick: () => { removeMoment(st, zh, m); starsChanged(app, zh); render(); } }, '×')),
        player?.el);
    });
    return h('div.ws-starbox',
      h('div.ws-label', others.length ? `⭐ ${others.length < e.m.length ? 'Also starred here' : 'Where you starred it'}${others.length > 1 ? ` (${others.length})` : ''}` : '⭐ Starred: comes back sooner in your reviews'),
      ...rows,
      canAdd && h('button.btn.small.ws-addmoment', { onclick: () => { starWord(app, zh, { moment }); toast('⭐ Saved this moment too'); render(); } }, '＋ Keep this moment too'));
  }

  render();
  const opened = sheet(body, { label: `Word: ${zh}`, onClose: () => { for (const p of players.splice(0)) p.destroy(); } });
  speakIt(Math.min(0.9, st.settings.rate));
  if (meaning === 'looking') lookUp().catch(() => { haveFull = false; meaning = 'missing'; }).then(render);
  return opened;
}

/** Search sheet: note a word you heard in a video (pinyin with/without tones, 汉字 or English). */
export function openWordSearch(app, initial = '') {
  const input = h('input.search', { type: 'search', placeholder: 'pinyin (hao3 / hǎo / hao), 汉字 or English', value: initial, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Search words' });
  const results = h('div.results');
  const run = () => {
    seq++;
    const q = input.value.trim();
    const list = searchWords(q, 25);
    results.replaceChildren(...list.map((w) => h('button.result', { onclick: () => { s.close(); openWord(app, w.zh); } },
      h('span.r-zh', { lang: 'zh-CN' }, w.zh), h('span.r-py', w.py), h('span.r-en', w.gloss || ''),
      h('span.chip', { class: `st-${K.status(app.state, w.zh)}` }, STATUS_LABEL[K.status(app.state, w.zh)]))));
    if (q && !list.length) {
      const e = encodeURIComponent(q);
      const links = () => [h('p.muted', 'Not in the dictionary. '), h('div.ws-links',
        h('a.link-btn', { href: `plecoapi://x-callback-url/s?q=${e}` }, 'Pleco'),
        h('a.link-btn', { href: `https://www.mdbg.net/chinese/dictionary?wdqb=${e}`, target: '_blank', rel: 'noopener' }, 'MDBG ', icon('ext')))];
      if (!HAN.test(q)) { results.append(...links()); return; }
      // Hanzi: the full dictionary has far more words than the built-in list.
      const mine = ++seq;
      results.append(h('p.muted', 'Looking it up…'));
      cedict(q).then((senses) => {
        if (mine !== seq) return;
        results.replaceChildren(...(senses.length
          ? senses.map((w) => h('button.result', { onclick: () => { s.close(); openWord(app, q); } },
            h('span.r-zh', { lang: 'zh-CN' }, q), h('span.r-py', w.py), h('span.r-en', w.g),
            h('span.chip', { class: `st-${K.status(app.state, q)}` }, STATUS_LABEL[K.status(app.state, q)])))
          : links()));
      });
    }
  };
  let seq = 0;
  input.addEventListener('input', run);
  const s = sheet(h('div.search-sheet', h('h3.sheet-title', '✍️ Look up / note a word'), input, results), { label: 'Search words' });
  setTimeout(() => input.focus(), 120);
  run();
  return s;
}
