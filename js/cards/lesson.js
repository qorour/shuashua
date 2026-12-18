// Grammar snacks, slang, idioms and character breakdowns.
import { h, icon } from '../ui.js';
import { renderLine, renderEnglish, renderWordBig, renderPinyin } from '../render.js';
import { lookupWord } from '../content.js';
import { shell, standardRail, railButton } from './base.js';
import { LinePlayer } from './player.js';
import { openSpeak } from './speak.js';
import { narratorCode, termSpeech } from '../voices.js';

function examples(app, card, item, { gap = 600 } = {}) {
  const box = h('div.examples');
  const rows = item.lines.map((l, i) => {
    const r = renderLine(l.tokens, app);
    const en = renderEnglish(l.en, app);
    const row = h('div.ex', { onclick: (e) => { if (e.target.closest('.w, .en-line')) return; e.stopPropagation(); player.goto(i); } },
      h('span.ex-play', { 'aria-hidden': 'true' }, icon('sound')), h('div', r.el, en));
    box.append(row);
    return { data: l, charMap: r.charMap, el: row, enEl: en };
  });
  const player = new LinePlayer(app, rows, {
    gap,
    narrator: narratorCode(item),
    onLine: (i) => {
      rows.forEach((r, k) => r.el.classList.toggle('current', k === i));
      const el = rows[i]?.el;
      if (el) box.scrollTo({ top: Math.max(0, el.offsetTop - 8), behavior: 'smooth' });
    },
    onDone: () => { card.signals.completed = true; },
    onNoVoice: () => { rows.forEach((r) => r.enEl.classList.add('revealed')); card.signals.completed = true; },
    onBlocked: () => {},
  });
  card.expected = item.lines.reduce((a, l) => a + app.tts.estimate(l.zh, app.state.settings.rate) + gap, 6000);
  const onScreen = () => card.el.classList.contains('active');
  card.activate = () => { if (app.state.settings.autoplay) setTimeout(() => { if (onScreen()) player.play(player.finished ? 0 : player.idx); }, 450); };
  card.deactivate = () => player.stop();
  card.togglePlay = () => player.toggle();
  card.currentLine = () => rows[player.idx]?.data;
  card.onKey = (e) => {
    if (e.key === 'ArrowLeft') { player.goto(player.idx - 1); return true; }
    if (e.key === 'ArrowRight') { player.goto(player.idx + 1); return true; }
    if (e.key === 'r') { player.replay(); return true; }
    return false;
  };
  const extras = [railButton('replay', 'Replay', () => { card.signals.replays++; player.replay(); })];
  if (app.state.settings.speaking) extras.push(railButton('mic', 'Say it', () => { player.stop(); openSpeak(app, rows[player.idx]?.data, item); }));
  return { box, player, extras };
}

export function grammarCard(app, spec) {
  const item = spec.item;
  const { body, card } = shell(app, spec, { level: item.level });
  const ex = examples(app, card, item);
  body.append(
    h('div.lesson-head',
      h('div.pattern', { lang: 'zh-CN' }, item.pattern),
      h('h2.lesson-title', item.en),
      h('p.explain', item.explain)),
    ex.box);
  standardRail(app, card, ex.extras);
  return card;
}

export function slangCard(app, spec) {
  const item = spec.item;
  const { body, card } = shell(app, spec, { level: item.level, emoji: item.type === 'idiom' ? '🏮' : '🔥' });
  const ex = examples(app, card, item);
  const termEl = renderLine(item.term, app, { big: true, forcePinyin: true });
  body.append(
    h('div.lesson-head',
      h('div.term', { onclick: (e) => { if (!e.target.closest('.w')) app.tts.speak(termSpeech(item.termZh), { code: 'w', rate: 0.85, voiceURI: app.state.settings.voiceURI }); } }, termEl.el),
      item.lit ? h('div.lit', 'lit. “', item.lit, '”') : null,
      h('h2.lesson-title', item.en),
      item.note ? h('p.explain', item.note) : null),
    ex.box);
  const act = card.activate;
  // say the headword first, then run the examples once it has finished
  card.activate = () => { const t = termSpeech(item.termZh); if (!t) return act(); app.tts.speak(t, { code: 'w', rate: 0.85, voiceURI: app.state.settings.voiceURI }).promise.then((r) => { if (r !== 'canceled' && card.el.classList.contains('active')) act(); }); };
  standardRail(app, card, ex.extras);
  return card;
}

export function hanziCard(app, spec) {
  const item = spec.item;
  const { body, card } = shell(app, spec, { level: item.level });
  const info = lookupWord(item.char) || { zh: item.char, syl: [item.py], py: item.py, gloss: item.en };
  const big = h('div.hz-big', { onclick: (e) => { e.stopPropagation(); app.tts.speak(item.char, { code: 'w', py: item.py, rate: 0.8, voiceURI: app.state.settings.voiceURI }); } }, renderWordBig({ ...info, syl: [item.py] }, app));
  const parts = h('div.hz-parts', item.parts.map(([p, m], i) => [i ? h('span.hz-plus', '+') : null, h('div.hz-part', { style: { animationDelay: `${0.25 + i * 0.35}s` } }, h('span.hz-p', { lang: 'zh-CN' }, p), h('span.hz-m', m))]));
  const ex = examples(app, card, item);
  body.append(
    h('div.hz-wrap', big, h('div.hz-info', renderPinyin({ syl: [item.py] }, app), h('div.hz-en', item.en))),
    parts,
    h('p.hz-story', item.story),
    ex.box);
  const act = card.activate;
  card.activate = () => { app.tts.speak(item.char, { code: 'w', py: item.py, rate: 0.8, voiceURI: app.state.settings.voiceURI }).promise.then((r) => { if (r !== 'canceled' && card.el.classList.contains('active')) act(); }); };
  card.expected = Math.max(card.expected, 9000);
  standardRail(app, card, ex.extras);
  return card;
}
