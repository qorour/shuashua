// The word pop-up: meaning, pinyin, audio, your status for the word, an example from your
// feed, and one-tap links to Pleco / MDBG / YouGlish for more.
// Meaning: the built-in list (data/dict.js), else the full dictionary (CC-CEDICT, js/cedict.js, loaded on
// demand), else the word cut into pieces that have one (subtitles join words freely: 我们的, 看一下).
// Sound: a recording, one the PC makes there and then (npm run dev), or a natural device voice — and when
// there's none of those, it says so and offers the moment in the video (never a robotic voice).
// ⭐ Star: mark a word as important to you (js/stars.js). It keeps where you starred it, stands out in subtitles and
// comes first — and more often — in reviews.
import { h, icon, sheet, fmtDays, toast } from './ui.js';
import { wordInfo, lookupWord, exampleFor, items, searchWords } from './content.js';
import { cedict, cedictAvailable, pickSense, breakDown, firstSense } from './cedict.js';
import { joinSyllables } from './pinyin.js';
import { renderWordBig, renderPinyin, renderLine, renderEnglish } from './render.js';
import * as K from './knowledge.js';
import { bump } from './store.js';
import { lineCode } from './voices.js';
import { parseLine } from './text.js';
import { isStarred, star, unstar, restore, hasMoment, removeMoment, clockTime, starredCount } from './stars.js';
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

/**
 * ⭐ Star a word, keeping the moment you're in (if any). A word you hadn't started (or had ignored) goes into your
 * reviews; one you know stays known. → { added, first } from stars.js.
 */
export function starWord(app, zh, { py = '', gloss = '', moment = null } = {}) {
  const st = app.state;
  const r = star(st, zh, { py, gloss, moment });
  const s = K.status(st, zh);
  if (s === K.UNSEEN || s === K.IGNORED) K.setStatus(st, zh, K.LEARNING);
  if (r.first) bump(st, 'stars');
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

/** A piece of a longer word: the built-in list first, then the full dictionary. → { gloss, py } | null */
async function anyMeaning(piece) {
  const b = lookupWord(piece);
  if (b?.gloss) return { gloss: b.gloss, py: b.py };
  const e = pickSense(await cedict(piece));
  return e ? { gloss: e.g, py: e.py } : null;
}

/**
 * tokOrZh: a word token from a line, or a bare word string.
 * ctx: { itemId, onLookup, noLookup, hear(zh) → a function that plays the moment in the video where it's said, or null,
 *        moment: where you are with this word right now ({ vid, start, end, line, en, title } or { item, line, en }) —
 *        what a ⭐ star keeps }
 */
export function openWord(app, tokOrZh, ctx = {}) {
  const st = app.state;
  const info = typeof tokOrZh === 'string' ? (lookupWord(tokOrZh) || { zh: tokOrZh, syl: [], py: '', gloss: null, level: 4 }) : wordInfo(tokOrZh);
  const zh = info.zh;
  if (!ctx.noLookup && !info.name) {
    const before = K.status(st, zh);
    K.lookup(st, zh);
    bump(st, 'looks');
    if (before === K.UNSEEN) bump(st, 'newWords');
    ctx.onLookup?.(zh);
    app.store.saveSoon();
  }
  const hear = ctx.hear?.(zh) || null;

  // Meaning not in the built-in list: look in the full dictionary, then try the word's pieces.
  let meaning = info.gloss || info.name ? 'ready' : 'looking';
  let parts = null;
  let haveFull = true;
  async function lookUp() {
    const sense = pickSense(await cedict(zh), info.syl);
    if (sense) {
      info.gloss = sense.g;
      info.fromCedict = true;
      if (!info.syl?.length) { info.syl = sense.syl; info.py = sense.py; }
      meaning = 'ready';
      return;
    }
    parts = await breakDown(zh, anyMeaning);
    if (parts) {
      // The subtitle's own pinyin knows the reading in context: use it for each piece.
      if (info.syl?.length === [...zh].length) for (const p of parts) p.py = joinSyllables(info.syl.slice(p.at, p.at + [...p.zh].length));
      meaning = 'parts';
      return;
    }
    haveFull = await cedictAvailable();
    meaning = 'missing';
  }

  // Sound: 'idle' | 'recording' (the PC is making a recording, a second or two) | 'none' (nothing to say it with).
  let audio = 'idle';
  const setAudio = (a) => { if (audio !== a) { audio = a; render(); } };
  const speakIt = (rate) => {
    app.tts.speak(zh, { code: 'w', py: info.py, rate, voiceURI: st.settings.voiceURI, onRecording: (on) => { if (on) setAudio('recording'); else if (audio === 'recording') setAudio('idle'); } })
      .promise.then((res) => { if (res === 'none') setAudio('none'); else if (res === 'done') setAudio('idle'); });
  };

  // ⭐ Star: with where you are now. Unstarring can be undone while the sheet is open.
  const moment = ctx.moment || null;
  let undo = null; // { entry } right after an unstar
  let popped = false; // play the star's little pop once, right after starring
  const players = []; // "watch where you starred it" players, destroyed with the sheet
  const toggleStar = () => {
    if (isStarred(st, zh)) {
      undo = { entry: unstarWord(app, zh) };
    } else {
      starWord(app, zh, { py: (info.syl || []).join(' '), gloss: info.name ? '' : info.gloss || '', moment });
      undo = null;
      popped = true;
    }
    render();
  };

  const body = h('div.word-sheet');
  const render = () => {
    body.replaceChildren();
    for (const p of players.splice(0)) p.destroy();
    const r = K.rec(st, zh);
    const s = K.status(st, zh);
    const starred = isStarred(st, zh);
    const starBtn = !info.name && h('button.icon-btn.ws-star', {
      class: `${starred ? 'on' : ''} ${starred && popped ? 'pop' : ''}`.trim(),
      'aria-pressed': String(starred),
      'aria-label': starred ? 'Starred — tap to unstar' : 'Star this word (important to me)',
      title: starred ? 'Starred: it stands out and comes first in reviews. Tap to unstar.' : 'Star it: mark it as important to you',
      onclick: toggleStar,
    }, starred ? '★' : '☆');
    popped = false;
    const head = h('div.ws-head',
      h('div.ws-word', renderWordBig(info, app)),
      h('div.ws-meta',
        renderPinyin(info, app),
        h('button.icon-btn', { class: audio === 'recording' ? 'busy' : '', 'aria-busy': String(audio === 'recording'), 'aria-label': audio === 'recording' ? 'Recording it…' : 'Play pronunciation', title: audio === 'recording' ? 'Recording it… (once, then it\'s saved)' : 'Play pronunciation', onclick: () => speakIt(0.75) }, icon('sound')),
        starBtn,
        hear && h('button.btn.small.ws-hear', { onclick: () => hear(), title: 'Play the line in the video where it\'s said' }, '🎬 Hear it in the video')));
    const noAudio = audio === 'none' && h('div.ws-noaudio', { role: 'status' },
      h('span', '🔇 No recording of this word yet', hear ? ' — hear it said in the video above.' : '.'),
      h('a.link-btn', { href: `https://youglish.com/pronounce/${encodeURIComponent(zh)}/chinese`, target: '_blank', rel: 'noopener', title: 'Hear it in real YouTube videos' }, 'Hear it on YouGlish ', icon('ext')));
    let gloss;
    if (info.name) gloss = h('p.ws-gloss', `Name: ${info.gloss || zh}`);
    else if (info.gloss) gloss = h('p.ws-gloss', info.gloss, info.fromCedict ? h('span.ws-src', { title: 'From CC-CEDICT (CC BY-SA 4.0), the full dictionary' }, 'CC-CEDICT') : null);
    else if (meaning === 'looking') gloss = h('p.ws-gloss.muted', 'Looking it up…');
    else if (meaning === 'parts') {
      gloss = h('div.ws-parts',
        h('div.ws-label', 'Made of'),
        h('div.ws-part-list', parts.map((p) => h('button.ws-part', { onclick: () => openWord(app, p.zh, { itemId: ctx.itemId, onLookup: ctx.onLookup, hear: ctx.hear, moment }) },
          h('span.ws-part-zh', { lang: 'zh-CN' }, p.zh), h('span.ws-part-py', p.py), h('span.ws-part-en', firstSense(p.gloss))))));
    } else {
      gloss = h('p.ws-gloss.muted', haveFull
        ? 'Not in the dictionary: probably a name, or a bit the subtitles misheard. The links below search further.'
        : 'Not in the built-in word list, and the full dictionary isn\'t on this device yet. The links below look it up.');
    }
    const chips = h('div.chips',
      info.level ? h('span.chip', info.level >= 4 ? 'Beyond HSK 3' : `HSK ${info.level}`) : h('span.chip', 'Name'),
      !info.name && h('span.chip', { class: `st-${s}` }, STATUS_LABEL[s]),
      r?.s === K.LEARNING && r.due && h('span.chip.soft', `Review ${fmtDays((r.due - Date.now()) / 864e5)}`),
      r && h('span.chip.soft', `Seen ${r.seen}× · looked up ${r.looks}×`));
    body.append(...[head, gloss, noAudio, chips, starPanel()].filter(Boolean));
    if (!info.name) {
      const set = (ns) => { K.setStatus(st, zh, ns); app.store.saveSoon(); render(); app.bus.dispatchEvent(new CustomEvent('words-changed')); };
      body.append(h('div.ws-actions',
        h('button.btn', { class: s === K.KNOWN ? 'on good' : '', onclick: () => set(K.KNOWN) }, icon('check'), ' I know it'),
        h('button.btn', { class: s === K.LEARNING ? 'on warn' : '', onclick: () => set(K.LEARNING) }, '📌 Learning'),
        h('button.btn.ghost', { class: s === K.IGNORED ? 'on' : '', onclick: () => set(K.IGNORED), title: 'Hide from reviews (names, words you don\'t care about)' }, 'Ignore')));
    }
    const ex = exampleFor(zh, ctx.itemId);
    if (ex) {
      const line = renderLine(ex.line.tokens, app);
      line.el.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === zh) w.classList.add('focus'); });
      body.append(h('div.ws-example',
        h('div.ws-label', 'In your feed'),
        h('div.ws-ex-line', { onclick: (e) => { if (!e.target.closest('.w')) app.tts.speak(ex.line.zh, { code: lineCode(ex.item, ex.line), rate: st.settings.rate, voiceURI: st.settings.voiceURI }); } }, line.el),
        renderEnglish(ex.line.en, { state: { settings: { ...st.settings, english: 'show' } } })));
    }
    const hz = [...zh].map((c) => items.find((i) => i.type === 'hanzi' && i.char === c)).filter(Boolean);
    for (const it of hz) {
      body.append(h('div.ws-hanzi', h('div.ws-label', `Inside ${it.char}`), h('div', it.parts.map(([p, m]) => `${p} ${m}`).join(' + '), ' → ', it.en), h('div.muted', it.story)));
    }
    const q = encodeURIComponent(zh);
    body.append(h('div.ws-links',
      h('a.link-btn', { href: `plecoapi://x-callback-url/s?q=${q}`, title: 'Open in the Pleco app (if installed)' }, 'Pleco'),
      h('a.link-btn', { href: `https://www.mdbg.net/chinese/dictionary?wdqb=${q}`, target: '_blank', rel: 'noopener' }, 'MDBG ', icon('ext')),
      h('a.link-btn', { href: `https://youglish.com/pronounce/${q}/chinese`, target: '_blank', rel: 'noopener', title: 'Hear it in real YouTube videos' }, 'YouGlish ', icon('ext')),
      h('a.link-btn', { href: `https://translate.google.com/?sl=zh-CN&tl=en&text=${q}`, target: '_blank', rel: 'noopener' }, 'Translate ', icon('ext'))));
  };
  /** Under the chips: what the star means, where you starred it (each moment can be watched again), or Undo. */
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
      return h('p.ws-tip', '☆ Star words that matter to you: they get a gold star in subtitles and come first in your reviews. Quicker: press and hold a word in the subtitles.');
    }
    const e = st.starred[zh];
    const canAdd = moment && !hasMoment(st, zh, moment);
    const rows = e.m.map((m) => {
      const tokens = parseLine(m.line || '');
      const line = tokens.length ? renderLine(tokens, app) : null;
      line?.el.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === zh) w.classList.add('focus'); });
      // This video's own moment plays in the video behind the sheet; any other video gets a small player.
      const here = m.vid && moment?.vid === m.vid && hear;
      const player = m.vid && !here ? momentPlayer(app, m, { label: 'Watch it', again: 'Watch again' }) : null;
      if (player) players.push(player);
      return h('div.ws-moment',
        line && h('div.ws-moment-line', line.el),
        m.en && h('div.ws-moment-en', m.en),
        h('div.ws-moment-foot',
          h('span.ws-moment-src', m.vid ? `🎬 ${m.title || 'A video'} · ${clockTime(m.start)}` : `📖 ${m.title || 'A lesson'}`),
          here && h('button.btn.small', { onclick: () => hear() }, '▶ Hear it here'),
          h('button.ws-moment-x', { 'aria-label': 'Forget this moment', title: 'Forget this moment (the word stays starred)', onclick: () => { removeMoment(st, zh, m); starsChanged(app, zh); render(); } }, '×')),
        player?.el);
    });
    return h('div.ws-starbox',
      h('div.ws-label', e.m.length ? `⭐ Where you starred it${e.m.length > 1 ? ` (${e.m.length})` : ''}` : '⭐ Starred'),
      h('p.ws-star-note', 'It has a gold star wherever it shows up, and comes first — and more often — in your reviews.'),
      ...rows,
      canAdd && h('button.btn.small.ws-addmoment', { onclick: () => { starWord(app, zh, { moment }); toast('⭐ Saved this moment too'); render(); } }, '＋ Keep this moment too'));
  }

  render();
  const opened = sheet(body, { label: `Word: ${zh}`, onClose: () => { for (const p of players.splice(0)) p.destroy(); } });
  speakIt(Math.min(0.9, st.settings.rate));
  if (meaning === 'looking') lookUp().catch(() => { meaning = 'missing'; }).then(render);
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
