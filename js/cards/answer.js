// What a question card does once you've answered it: the question folds away (everything with the class q-ask, and the
// answers that were neither right nor picked) so the explanation fits on the screen and the next swipe moves the feed.
import { h, icon } from '../ui.js';
import { renderLine, renderEnglish, renderWordBig, renderPinyin } from '../render.js';
import { shortGloss } from '../content.js';
import { mixUpTip } from '../practice.js';
import { openWord, momentOfLine } from '../wordsheet.js';

/** Settings for a line whose English must be readable, whatever "English on lessons" says. */
export const showEn = (app) => ({ state: { settings: { ...app.state.settings, english: 'show' } } });

/** Say a word (info object or string). Words use the recorded word voice; phrases pass code 'n'. */
export const say = (app, w, rate, code = 'w') => app.tts.speak(typeof w === 'string' ? w : w.zh, { code, py: typeof w === 'string' ? null : w.py, rate: rate ?? Math.min(0.85, app.state.settings.rate), voiceURI: app.state.settings.voiceURI });

/** A line with the word in it (from sampleFor in js/lex.js), the word marked, with its English. */
export function wordLine(app, zh, sample, opts = {}) {
  const r = renderLine(sample.line.tokens, app, opts);
  r.el.querySelectorAll('.w').forEach((w) => { if (w._tok?.zh === zh) w.classList.add('focus'); });
  if (sample.moment) r.el._moment = sample.moment; // a word tapped or starred here keeps the video it's from
  return [r.el, sample.line.en ? renderEnglish(sample.line.en, showEn(app)) : null].filter(Boolean);
}

/** The word, how it's read, what it means, and (sample) a line that uses it. */
export function answerReveal(app, info, sample = null) {
  return h('div.reveal',
    h('div.rv-word', renderWordBig(info, app), renderPinyin(info, app),
      h('button.icon-btn', { 'aria-label': 'Play', onclick: (e) => { e.stopPropagation(); say(app, info); } }, icon('sound'))),
    h('div.rv-gloss', info.gloss),
    sample ? h('div.rv-ex', wordLine(app, info.zh, sample)) : null);
}

/** One word in a list, with its reading and meaning. Tap it to hear it. */
export const wordRow = (app, info) => h('button.spd-miss', { onclick: (e) => { e.stopPropagation(); say(app, info); } },
  h('span.spd-zh', { lang: 'zh-CN' }, info.zh), h('span.spd-py', info.py), h('span.spd-gl', shortGloss(info.gloss)));

/** You picked another word: what that one is, and how to tell the two apart if they're easy to mix up. */
export function mixedUp(info, other) {
  if (!other || other.zh === info.zh) return null;
  const tip = mixUpTip(info.zh, other.zh);
  const word = (w) => h('span.mx-word', h('b', { lang: 'zh-CN' }, w.zh), ` ${w.py} `, h('span.muted', shortGloss(w.gloss)));
  return h('div.mixup', tip ? h('div', word(info), h('span', { 'aria-hidden': 'true' }, ' · '), word(other)) : h('div', 'You picked ', word(other)), tip ? h('div.mx-tip', tip) : null);
}

/**
 * Tapping a word on a card once its answer is showing (to hear it, or read it again) isn't forgetting it: the pop-up
 * opens and that word's reviews stay as they are. Any other word counts as looked up, as anywhere.
 *   answered()  the card's words whose answer is on screen now ([] before it's shown)
 * The card hears the tap before the page does (js/main.js, js/feed.js) and takes their place.
 */
export function answeredTaps(app, card, answered) {
  card.el.addEventListener('click', (e) => {
    const w = e.target.closest('.w');
    const words = w?._tok ? answered() : [];
    if (!words.length) return;
    e.stopPropagation();
    card.signals.lookups++;
    openWord(app, w._tok, { answered: words, onLookup: (zh) => card.looked.add(zh), moment: momentOfLine(w) });
  });
}

/**
 * Make the card fit: its content must not be taller than the screen, or a swipe would scroll the card's insides instead
 * of moving on. Too tall (a long line, big text)? The small print goes first (class compact); only if that isn't enough
 * may the box scroll (class tall).
 */
export function fitCard(card, box = card.body) {
  const { classList } = card.el;
  classList.remove('compact', 'tall');
  const over = () => box.scrollHeight > box.clientHeight + 1;
  if (over()) classList.add('compact');
  if (over()) classList.add('tall');
}

/** Keep it fitting while its content changes (a meaning that loads, a video that opens). → a function that stops it. */
export function keepFitting(card, content, box = card.body) {
  fitCard(card, box);
  if (typeof ResizeObserver === 'undefined') return () => {};
  const ro = new ResizeObserver(() => requestAnimationFrame(() => fitCard(card, box))); // (not at once: fitting changes the sizes it watches)
  for (const el of [box, ...content]) ro.observe(el);
  return () => ro.disconnect();
}

/** The question was answered. Call it when the explanation is in place. */
export function showAnswer(card, ...content) {
  card.el.classList.add('answered');
  card.body.scrollTop = 0;
  const stop = keepFitting(card, content);
  const destroy = card.destroy;
  card.destroy = () => { stop(); destroy(); };
}
