// The word pop-up: meaning, pinyin, audio, your status for the word, an example from your
// feed, and one-tap links to Pleco / MDBG / YouGlish for more.
// Meaning: the built-in list (data/dict.js), else the full dictionary (CC-CEDICT, js/cedict.js, loaded on
// demand), else the word cut into pieces that have one (subtitles join words freely: 我们的, 看一下).
// Sound: a recording, one the PC makes there and then (npm run dev), or a natural device voice — and when
// there's none of those, it says so and offers the moment in the video (never a robotic voice).
import { h, icon, sheet, fmtDays } from './ui.js';
import { wordInfo, lookupWord, exampleFor, items, searchWords } from './content.js';
import { cedict, cedictAvailable, pickSense, breakDown, firstSense } from './cedict.js';
import { joinSyllables } from './pinyin.js';
import { renderWordBig, renderPinyin, renderLine, renderEnglish } from './render.js';
import * as K from './knowledge.js';
import { bump } from './store.js';
import { lineCode } from './voices.js';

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
 * ctx: { itemId, onLookup, noLookup, hear(zh) → a function that plays the moment in the video where it's said, or null }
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

  const body = h('div.word-sheet');
  const render = () => {
    body.replaceChildren();
    const r = K.rec(st, zh);
    const s = K.status(st, zh);
    const head = h('div.ws-head',
      h('div.ws-word', renderWordBig(info, app)),
      h('div.ws-meta',
        renderPinyin(info, app),
        h('button.icon-btn', { class: audio === 'recording' ? 'busy' : '', 'aria-busy': String(audio === 'recording'), 'aria-label': audio === 'recording' ? 'Recording it…' : 'Play pronunciation', title: audio === 'recording' ? 'Recording it… (once, then it\'s saved)' : 'Play pronunciation', onclick: () => speakIt(0.75) }, icon('sound')),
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
        h('div.ws-part-list', parts.map((p) => h('button.ws-part', { onclick: () => openWord(app, p.zh, { itemId: ctx.itemId, onLookup: ctx.onLookup, hear: ctx.hear }) },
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
    body.append(...[head, gloss, noAudio, chips].filter(Boolean));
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
  render();
  const opened = sheet(body, { label: `Word: ${zh}` });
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
