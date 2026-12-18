// The word pop-up: meaning, pinyin, audio, your status for the word, an example from your
// feed, and one-tap links to Pleco / MDBG / YouGlish for more.
import { h, icon, sheet, fmtDays } from './ui.js';
import { wordInfo, lookupWord, exampleFor, items, searchWords } from './content.js';
import { renderWordBig, renderPinyin, renderLine, renderEnglish } from './render.js';
import * as K from './knowledge.js';
import { bump } from './store.js';
import { lineCode } from './voices.js';

const STATUS_LABEL = { 0: 'New to you', 1: 'Learning', 2: 'Known', 3: 'Ignored' };

/**
 * tokOrZh: a word token from a line, or a bare word string.
 * ctx: { itemId, onLookup, noLookup }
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
  app.tts.speak(zh, { code: 'w', py: info.py, rate: Math.min(0.9, st.settings.rate), voiceURI: st.settings.voiceURI });

  const body = h('div.word-sheet');
  const render = () => {
    body.replaceChildren();
    const r = K.rec(st, zh);
    const s = K.status(st, zh);
    const head = h('div.ws-head',
      h('div.ws-word', renderWordBig(info, app)),
      h('div.ws-meta',
        renderPinyin(info, app),
        h('button.icon-btn', { 'aria-label': 'Play pronunciation', onclick: () => app.tts.speak(zh, { code: 'w', py: info.py, rate: 0.75, voiceURI: st.settings.voiceURI }) }, icon('sound'))));
    let fallback = 'Not in the built-in dictionary yet — try the links below.';
    if (!info.gloss && [...zh].length > 1) {
      // e.g. pasted text segmented into 一个: explain it character by character
      const parts = [...zh].map((c) => lookupWord(c)).filter(Boolean);
      if (parts.length === [...zh].length) fallback = parts.map((p) => `${p.zh} ${p.py}: ${p.gloss.split(/[;·]/)[0]}`).join('  ·  ');
    }
    const gloss = h('p.ws-gloss', info.name ? `Name: ${info.gloss || zh}` : info.gloss || fallback);
    const chips = h('div.chips',
      info.level ? h('span.chip', info.level >= 4 ? 'Beyond HSK 3' : `HSK ${info.level}`) : h('span.chip', 'Name'),
      !info.name && h('span.chip', { class: `st-${s}` }, STATUS_LABEL[s]),
      r?.s === K.LEARNING && r.due && h('span.chip.soft', `Review ${fmtDays((r.due - Date.now()) / 864e5)}`),
      r && h('span.chip.soft', `Seen ${r.seen}× · looked up ${r.looks}×`));
    body.append(head, gloss, chips);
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
  return sheet(body, { label: `Word: ${zh}` });
}

/** Search sheet: note a word you heard in a video (pinyin with/without tones, 汉字 or English). */
export function openWordSearch(app, initial = '') {
  const input = h('input.search', { type: 'search', placeholder: 'pinyin (hao3 / hǎo / hao), 汉字 or English', value: initial, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Search words' });
  const results = h('div.results');
  const run = () => {
    const q = input.value.trim();
    const list = searchWords(q, 25);
    results.replaceChildren(...list.map((w) => h('button.result', { onclick: () => { s.close(); openWord(app, w.zh); } },
      h('span.r-zh', { lang: 'zh-CN' }, w.zh), h('span.r-py', w.py), h('span.r-en', w.gloss || ''),
      h('span.chip', { class: `st-${K.status(app.state, w.zh)}` }, STATUS_LABEL[K.status(app.state, w.zh)]))));
    if (q && !list.length) {
      const e = encodeURIComponent(q);
      results.append(h('p.muted', 'Not in the built-in dictionary. '), h('div.ws-links',
        h('a.link-btn', { href: `plecoapi://x-callback-url/s?q=${e}` }, 'Pleco'),
        h('a.link-btn', { href: `https://www.mdbg.net/chinese/dictionary?wdqb=${e}`, target: '_blank', rel: 'noopener' }, 'MDBG ', icon('ext'))));
    }
  };
  input.addEventListener('input', run);
  const s = sheet(h('div.search-sheet', h('h3.sheet-title', '✍️ Look up / note a word'), input, results), { label: 'Search words' });
  setTimeout(() => input.focus(), 120);
  run();
  return s;
}
