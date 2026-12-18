// Story / dialogue / series / "did you know" / your own pasted text: narrated line by line
// with karaoke subtitles (hanzi + pinyin + English). Tap any word for its meaning.
import { h, icon } from '../ui.js';
import { renderLine, renderEnglish } from '../render.js';
import { shell, standardRail, railButton, TYPE_LABEL } from './base.js';
import { LinePlayer } from './player.js';
import { openSpeak } from './speak.js';
import { castCodes, narratorCode } from '../voices.js';
import { imageFor, motionFor } from '../images.js';

export function clipCard(app, spec) {
  const item = spec.item;
  const isChat = item.kind === 'dialogue';
  const isReel = item.type === 'reel';
  const label = item.series ? `🎬 ${item.seriesEn} · Ep ${item.ep}` : TYPE_LABEL[item.kind] || TYPE_LABEL.story;
  const motion = isReel ? motionFor(item.id) : null;
  const { el, body, card } = shell(app, spec, { emoji: item.emoji, level: item.level, label, motion, photo: motion ? null : imageFor(`item:${item.id}`) });

  // header
  const head = h('div.clip-head');
  if (item.kind === 'fact') head.append(h('div.fact-badge', { lang: 'zh-CN' }, '你知道吗？'), h('div.title-en', 'Did you know?'));
  else {
    if (item.seriesTitle) head.append(h('div.series-title', renderLine(item.seriesTitle, app).el));
    if (item.title?.length) head.append(h('div.clip-title', renderLine(item.title, app).el));
    if (item.en) head.append(h('div.title-en', item.en));
  }

  // lines
  const sides = {};
  let order = 0;
  const box = h('div.lines', { class: isChat ? 'chat' : 'karaoke' });
  const rows = item.lines.map((l, i) => {
    const r = renderLine(l.tokens, app, { big: !isChat });
    const en = renderEnglish(l.en, app);
    const sp = l.speaker && item.cast?.[l.speaker];
    if (sp && !(l.speaker in sides)) sides[l.speaker] = order++ % 2 ? 'right' : 'left';
    const row = h('div.line', { class: sp ? `bubble side-${sides[l.speaker]}` : 'narr', dataset: { i } },
      sp ? h('span.avatar', { 'aria-hidden': 'true' }, sp.emoji) : null,
      h('div.line-inner', r.el, en));
    row.addEventListener('click', (e) => {
      if (e.target.closest('.w, .en-line')) return;
      e.stopPropagation();
      player.goto(i);
    });
    box.append(row);
    return { data: l, charMap: r.charMap, el: row, enEl: en };
  });

  const playBtn = h('button.ctrl.play', { 'aria-label': 'Play / pause', onclick: (e) => { e.stopPropagation(); player.toggle(); } }, icon('play'));
  const dots = h('div.dots', { 'aria-hidden': 'true' }, rows.map(() => h('span')));
  const ctrls = h('div.ctrls',
    h('button.ctrl', { 'aria-label': 'Previous line', onclick: (e) => { e.stopPropagation(); player.goto(player.idx - 1); } }, icon('prev')),
    playBtn,
    h('button.ctrl', { 'aria-label': 'Next line', onclick: (e) => { e.stopPropagation(); player.goto(player.idx + 1); } }, icon('next')),
    dots);
  const notice = h('div.notice', { hidden: true });
  body.append(head, box, notice, ctrls);

  const reveal = (upto) => {
    rows.forEach((r, i) => {
      r.el.classList.toggle('current', i === upto);
      r.el.classList.toggle('future', isChat && i > upto && app.state.settings.autoplay && !card.revealAll);
      r.el.classList.toggle('past', i < upto);
    });
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i <= upto));
    const row = rows[upto]?.el;
    if (row) box.scrollTo({ top: row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  const showAll = () => { card.revealAll = true; box.classList.add('reading'); rows.forEach((r) => { r.el.classList.remove('future'); r.enEl.classList.add('revealed'); }); };
  const player = new LinePlayer(app, rows, {
    cast: item.cast,
    codes: castCodes(item.cast),
    narrator: narratorCode(item),
    onLine: reveal,
    onState: (p) => { playBtn.replaceChildren(icon(p ? 'pause' : 'play')); el.classList.toggle('playing', p); },
    onDone: () => {
      card.signals.completed = true;
      el.classList.add('done');
      app.onCardDone?.(card);
    },
    onBlocked: () => {
      notice.hidden = false;
      notice.replaceChildren(h('button.btn.small', { onclick: (e) => { e.stopPropagation(); notice.hidden = true; player.play(player.idx); } }, icon('sound'), ' Tap to turn on sound'));
    },
    onNoVoice: () => {
      showAll();
      notice.hidden = false;
      notice.replaceChildren(h('span', '🔇 No Chinese voice on this device — reading mode. '), h('a', { href: '#/settings' }, 'How to add one'));
      card.signals.completed = true;
    },
  });

  card.expected = item.lines.reduce((a, l) => a + app.tts.estimate(l.zh, app.state.settings.rate) + 400, 1500);
  card.activate = () => {
    card.motion?.play();
    if (app.state.settings.autoplay) player.play(player.finished ? 0 : player.idx);
    else { showAll(); reveal(0); }
  };
  card.deactivate = () => { player.stop(); card.motion?.pause(); };
  card.destroy = () => { player.stop(); card.motion?.release(); };
  card.warm = () => card.motion?.warm();
  card.togglePlay = () => player.toggle();
  card.currentLine = () => rows[player.idx]?.data;
  card.onKey = (e) => {
    if (e.key === 'ArrowLeft') { player.goto(player.idx - 1); return true; }
    if (e.key === 'ArrowRight') { player.goto(player.idx + 1); return true; }
    if (e.key === 'r') { card.signals.replays++; player.replay(); return true; }
    if (e.key === 's') { slowBtn.click(); return true; }
    if (e.key === 'm') { speakBtn.click(); return true; }
    return false;
  };

  const slowBtn = railButton('turtle', 'Slow', (b) => { player.slow = !player.slow; b.classList.toggle('on', player.slow); if (player.playing) player.goto(player.idx); });
  const speakBtn = railButton('mic', 'Say it', () => { player.stop(); openSpeak(app, rows[player.idx].data, item); });
  standardRail(app, card, [
    railButton('replay', 'Replay', () => { card.signals.replays++; player.replay(); }),
    slowBtn,
    app.state.settings.speaking ? speakBtn : null,
  ].filter(Boolean));
  reveal(0);
  return card;
}
