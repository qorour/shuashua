// 看图学 picture cards: a full-screen photo, a beat to guess, then the word, its sound, and a
// sentence from your feed that uses it.
import { h, toast } from '../ui.js';
import { renderWordBig, renderPinyin, renderLine, renderEnglish } from '../render.js';
import { lookupWord, exampleFor } from '../content.js';
import { imageFor } from '../images.js';
import { lineCode } from '../voices.js';
import * as K from '../knowledge.js';
import { bump } from '../store.js';
import { openWord } from '../wordsheet.js';
import { shell, standardRail, railButton } from './base.js';

export function pictureCard(app, spec) {
  const st = app.state;
  const zh = spec.word;
  const info = lookupWord(zh) || { zh, syl: [], py: '', gloss: '', level: 4 };
  const { el, body, card } = shell(app, spec, { photo: imageFor(`word:${zh}`), level: info.level && info.level < 4 ? info.level : null });
  el.classList.add('picture');
  const ex = exampleFor(zh);
  const say = (text, opts) => app.tts.speak(text, { rate: st.settings.rate, voiceURI: st.settings.voiceURI, ...opts });
  const onScreen = () => el.classList.contains('active');

  const word = h('button.pic-word', { 'aria-label': `${zh} ${info.py}: ${info.gloss}`, onclick: (e) => { e.stopPropagation(); card.signals.lookups++; card.looked.add(zh); openWord(app, zh, { itemId: ex?.item.id }); } },
    renderWordBig(info, app), h('span.pic-py', renderPinyin(info, app)));
  const exLine = ex ? h('div.pic-ex', { onclick: (e) => { if (e.target.closest('.w, .en-line')) return; e.stopPropagation(); say(ex.line.zh, { code: lineCode(ex.item, ex.line) }); } },
    renderLine(ex.line.tokens, app).el, renderEnglish(ex.line.en, { state: { settings: { ...st.settings, english: 'show' } } })) : null;
  const mark = (s, msg) => (e) => {
    e.stopPropagation();
    if (s === K.LEARNING && K.status(st, zh) === K.UNSEEN) bump(st, 'newWords');
    K.setStatus(st, zh, s);
    app.store.saveSoon();
    card.signals.completed = true;
    actions.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
    toast(msg);
  };
  const actions = h('div.pic-actions',
    h('button.btn.small', { class: K.status(st, zh) === K.KNOWN ? 'on' : '', onclick: mark(K.KNOWN, `✓ ${zh} marked as known`) }, '✓ Know it'),
    h('button.btn.small', { class: K.status(st, zh) === K.LEARNING ? 'on' : '', onclick: mark(K.LEARNING, `📌 ${zh} added to your reviews`) }, '📌 Learn it'));
  const panel = h('div.pic-panel',
    h('div.pic-guess', 'Do you know this one in Chinese?'),
    h('div.pic-answer', word, h('div.pic-gloss', info.gloss || ''), exLine, actions));
  body.append(h('div.pic-spacer'), panel);

  let timer;
  const reveal = () => {
    panel.classList.add('revealed');
    say(zh, { code: 'w', py: info.py, rate: Math.min(0.9, st.settings.rate) }).promise.then((r) => {
      if (r === 'canceled' || !ex || !onScreen() || !st.settings.autoplay) return;
      setTimeout(() => { if (onScreen()) say(ex.line.zh, { code: lineCode(ex.item, ex.line) }); }, 350);
    });
  };
  card.expected = 7000;
  card.activate = () => { clearTimeout(timer); timer = setTimeout(() => { if (onScreen()) reveal(); }, panel.classList.contains('revealed') ? 200 : 1300); };
  card.deactivate = () => clearTimeout(timer);
  card.togglePlay = () => (panel.classList.contains('revealed') ? say(zh, { code: 'w', py: info.py }) : reveal());
  standardRail(app, card, [railButton('sound', 'Hear it', () => (panel.classList.contains('revealed') ? say(zh, { code: 'w', py: info.py }) : reveal()))]);
  return card;
}
