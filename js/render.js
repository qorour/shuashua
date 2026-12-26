// Renders token lines as interactive hanzi with per-character pinyin (ruby), tone colors,
// "smart" pinyin (only above words you don't know yet) and karaoke highlighting hooks.
import { h } from './ui.js';
import { parseSyllable } from './pinyin.js';
import { wordInfo, wordLevel } from './content.js';
import * as K from './knowledge.js';
import { isStarred } from './stars.js';

export function toneClass(syl) {
  return `tc${parseSyllable(syl).tone}`;
}

/**
 * @returns {{el: HTMLElement, charMap: (HTMLElement|null)[]}} charMap[i] is the element for
 *          character i of the line's plain text (null for punctuation), used for karaoke.
 */
/** pinyin: 'all' | 'smart' | 'off' for this line only (video subtitles have their own setting); forcePinyin = 'all'. */
export function renderLine(tokens, app, { big = false, cls = '', forcePinyin = false, pinyin = null } = {}) {
  const st = app.state;
  const mode = forcePinyin ? 'all' : pinyin || st.settings.pinyin;
  const el = h('span.zh-line', { class: `${cls} ${big ? 'big' : ''} py-${mode} ${st.settings.toneColors ? 'tones' : ''}`.trim(), lang: 'zh-CN' });
  const charMap = [];
  for (const tok of tokens) {
    if (tok.t === 'p') {
      const p = h('span.punc', tok.text);
      el.append(p);
      for (let i = 0; i < tok.text.length; i++) charMap.push(null);
      continue;
    }
    const info = wordInfo(tok);
    const p = info.name ? 1 : K.pKnown(st, tok.zh, wordLevel(tok.zh));
    const s = K.status(st, tok.zh);
    const showPy = mode === 'all' || (mode === 'smart' && p < 0.75);
    const starred = isStarred(st, tok.zh);
    const w = h('span.w', {
      role: 'button',
      tabindex: '-1',
      class: [info.name ? 'name' : '', s === K.LEARNING ? 'learning' : '', !info.name && s !== K.KNOWN && p < 0.5 ? 'new' : '', starred ? 'starred' : '', showPy ? 'pys' : 'pyh'].filter(Boolean).join(' '),
      'aria-label': `${tok.zh} ${info.py}${info.gloss ? ', ' + info.gloss : ''}${starred ? ', starred' : ''}`,
    });
    w._tok = tok;
    const chars = [...tok.zh];
    chars.forEach((c, i) => {
      const syl = tok.py[i] || '';
      const tc = toneClass(syl);
      const r = h('ruby', { class: tc }, c, h('rt', syl === 'r' ? 'r' : syl));
      w.append(r);
      charMap.push(r);
    });
    el.append(w);
  }
  el._tokens = tokens; // the line a tapped word came from (a ⭐ star keeps it as where you starred it)
  return { el, charMap };
}

/** Plain (non-interactive) pinyin string for a token line, e.g. for the English/pinyin row. */
export function pinyinText(tokens) {
  return tokens.map((t) => (t.t === 'w' ? t.py.join('') : t.text.replace(/[，。！？、：；“”《》（）…\u2014]/g, (m) => ({ '，': ',', '。': '.', '！': '!', '？': '?', '、': ',', '：': ':', '；': ';', '“': '"', '”': '"', '《': '«', '》': '»', '（': '(', '）': ')', '…': '…', '\u2014': '-' }[m])))).join(' ').replace(/\s+([,.!?:;»)])/g, '$1');
}

/** Big tone-colored word (word sheet, flashcards). */
export function renderWordBig(info, app) {
  const el = h('span.word-big', { class: app.state.settings.toneColors ? 'tones' : '', lang: 'zh-CN' });
  [...info.zh].forEach((c, i) => el.append(h('span', { class: info.syl[i] ? toneClass(info.syl[i]) : '' }, c)));
  return el;
}

export function renderPinyin(info, app) {
  const el = h('span.py-big', { class: app.state.settings.toneColors ? 'tones' : '' });
  (info.syl || []).forEach((s, i) => { if (i && s !== 'r') el.append(' '); el.append(h('span', { class: toneClass(s) }, s)); });
  return el;
}

/** English line with the user's chosen behaviour (show / delay / blur / off). */
export function renderEnglish(text, app) {
  const mode = app.state.settings.english;
  const el = h('span.en-line', { class: `en-${mode}` }, text);
  if (mode === 'blur' || mode === 'delay') {
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', 'Show translation');
    const reveal = (e) => { e.stopPropagation(); el.classList.add('revealed'); };
    el.addEventListener('click', reveal);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') reveal(e); });
  }
  return el;
}
