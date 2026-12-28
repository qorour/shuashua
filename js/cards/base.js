// Shared card chrome: background, top chips, right-hand action rail, "more" menu.
import { h, icon, sheet, toast } from '../ui.js';
import { TOPICS, byId } from '../content.js';
import { renderLine, renderEnglish, pinyinText } from '../render.js';
import { lineCode } from '../voices.js';
import { photoLayer, motionLayer, credit } from '../images.js';
import { watchUrl } from '../youtube.js';
import { hasSubs } from '../subs.js';
import { openTranscript } from '../transcript.js';

export const TOPIC_COLORS = {
  food: ['#ff7a45', '#ffb36b'], travel: ['#1fa2ff', '#12d8fa'], gaming: ['#7f00ff', '#e100ff'], music: ['#fc466b', '#3f5efb'],
  movies: ['#e52d27', '#b31217'], sports: ['#11998e', '#38ef7d'], tech: ['#00c6ff', '#0072ff'], culture: ['#c31432', '#f7b733'],
  animals: ['#56ab2f', '#a8e063'], science: ['#4e54c8', '#8f94fb'], work: ['#536976', '#8e9eab'], relationships: ['#ee9ca7', '#ff5e9c'],
  humor: ['#f7971e', '#ffd200'], shopping: ['#ec008c', '#fc6767'], daily: ['#4facfe', '#00f2fe'], language: ['#667eea', '#764ba2'],
};

export const TYPE_LABEL = {
  story: '📖 Story', dialogue: '💬 Dialogue', series: '🎬 Series', fact: '💡 你知道吗？', grammar: '🧩 Grammar', slang: '🔥 Slang',
  idiom: '🏮 Idiom', hanzi: '✍️ Character', video: '📺 Video', quiz: '❓ Quiz', review: '🔁 Review', speak: '🗣️ Speak',
  checkin: '🧠 Check-in', tone: '🎵 Tones', milestone: '🏆', custom: '📝 Yours', picture: '🖼️ 看图 Picture',
  reel: '🎞️ 配音 Reel', listen: '🎧 听力 Listening', speed: '⚡ Speed round', measure: '📏 量词 Measure word', supply: '🎬 Videos', starred: '⭐ Starred word',
};

/** What a screen reader says for a card: "Video: Angry Birds in Real Life, by MrBeast", "Quiz", "Story: Grandma's video call". */
const plain = (x) => String(x || '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();
export function cardLabel(spec, label) {
  if (spec.video) return `Video: ${spec.video.title || ''}${spec.video.channel?.name ? `, by ${spec.video.channel.name}` : ''}`;
  const kind = plain(label || TYPE_LABEL[spec.item?.kind] || TYPE_LABEL[spec.type]) || 'Card';
  const title = plain(spec.item?.en);
  return title ? `${kind}: ${title}` : kind;
}

export function colorsFor(topics) {
  const t = (topics || []).find((x) => TOPIC_COLORS[x]) || 'language';
  return TOPIC_COLORS[t];
}

/** Creates the card frame. Returns { el, body, rail, top, card } where card is the base object to extend. */
export function shell(app, spec, { label, topics, emoji, level, photo, motion } = {}) {
  const [c1, c2] = colorsFor(topics || spec.item?.topics || spec.video?.topics);
  const el = h('article.card', { class: `type-${spec.type}`, 'aria-label': cardLabel(spec, label), tabindex: '-1', style: { '--c1': c1, '--c2': c2 } });
  const bg = h('div.card-bg', { 'aria-hidden': 'true' }, emoji ? h('div.bg-emoji', emoji) : null);
  const top = h('div.card-top',
    h('span.kind', label || TYPE_LABEL[spec.item?.kind] || TYPE_LABEL[spec.type] || ''),
    level ? h('span.lvl', { title: 'Estimated HSK level' }, `HSK ${level >= 4 ? '4+' : level.toFixed(1)}`) : null,
    spec.why ? h('span.why', spec.why) : null);
  const body = h('div.card-body');
  const rail = h('div.rail');
  el.append(bg, top, body, rail);
  let motionCtl = null;
  if (motion) {
    // Real footage behind the subtitles (配音 reels). Same dark palette as photo cards.
    el.classList.add('has-photo', 'has-motion');
    motionCtl = motionLayer(motion);
    bg.after(motionCtl.el);
    el.append(credit(motion, '🎬'));
  } else if (photo) {
    // Photo cards always use the dark palette so subtitles stay readable over any picture.
    el.classList.add('has-photo');
    bg.after(photoLayer(photo, { onFail: () => { el.classList.remove('has-photo'); el.querySelector('.photo-credit')?.remove(); } }));
    el.append(credit(photo));
  }
  const card = {
    el, spec, body, rail,
    expected: 8000,
    signals: { liked: false, saved: false, unliked: false, unsaved: false, lookups: 0, replays: 0, completed: false }, // what learn() in js/taste.js reads
    looked: new Set(),
    motion: motionCtl,
    activate() {}, deactivate() {}, destroy() {}, onKey() { return false; }, togglePlay() {},
  };
  return { el, body, rail, top, card };
}

/**
 * Runs `run` a moment (ms) after the card arrives, unless you have left by then. Call it after the card's own activate
 * and deactivate are set: it builds on them. card.here says whether you are on the card now. (The card's 'active' class
 * can't tell: it stays on while you are on another page.)
 */
export function onArrival(card, wait, run) {
  const { activate, deactivate } = card;
  let timer;
  card.activate = () => { card.here = true; activate(); clearTimeout(timer); timer = setTimeout(run, typeof wait === 'function' ? wait() : wait); };
  card.deactivate = () => { card.here = false; clearTimeout(timer); deactivate(); };
}

export function railButton(name, label, onClick, cls = '') {
  const b = h('button.rail-btn', { class: cls, 'aria-label': label, title: label, onclick: (e) => { e.stopPropagation(); onClick(b, e); } }, icon(name), h('span.rail-lbl', label));
  return b;
}

/**
 * Run `fn` once the pop-up sheet that is open (or about to open, like a word sheet) has closed.
 * If no sheet shows up within a second, it just runs. A video that was paused for a word look-up
 * uses it to carry on playing afterwards.
 */
export function afterSheetCloses(fn, { wait = 1000 } = {}) {
  let seen = Boolean(document.querySelector('.sheet-back'));
  let done = false;
  let timer = null;
  const obs = new MutationObserver(() => {
    if (document.querySelector('.sheet-back')) { seen = true; clearTimeout(timer); } else if (seen) finish();
  });
  function finish() {
    if (done) return;
    done = true;
    obs.disconnect();
    clearTimeout(timer);
    fn();
  }
  obs.observe(document.body, { childList: true });
  timer = setTimeout(() => { if (!seen) finish(); }, wait);
}

/** Like + save + extras + more. */
export function standardRail(app, card, extras = []) {
  const { spec } = card;
  const id = spec.item?.id || spec.video?.id;
  const st = app.state;
  // The heart and the bookmark show how things stand, also from last time. The signals only say what you tapped on this
  // card: flicking past a video you liked last week is no new like, and a like can be taken back.
  const liked = () => card.signals.liked || (!card.signals.unliked && Boolean(st.history[id]?.liked));
  const saved = () => st.saved.includes(id);
  const like = railButton('heart', 'Like', () => setLike(!liked()));
  const setLike = (on, at) => {
    card.signals.liked = on;
    card.signals.unliked = !on && Boolean(st.history[id]?.liked);
    card.drawRail();
    if (on) burst(card.el, at);
  };
  card.like = (at) => setLike(true, at); // double-tap: the heart pops where you tapped
  const save = canSave(spec) ? railButton('bookmark', 'Save', () => {
    const on = !saved();
    card.signals.saved = on;
    card.signals.unsaved = !on;
    st.saved = st.saved.filter((x) => x !== id);
    if (on) st.saved.unshift(id);
    app.store.saveSoon();
    card.drawRail();
    toast(on ? 'Saved. Find it again under Me' : 'Removed from your saved list');
  }) : null;
  const show = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); };
  card.drawRail = () => { show(like, liked()); if (save) show(save, saved()); };
  card.drawRail();
  const more = railButton('more', 'More', () => moreMenu(app, card));
  card.rail.append(...[like, save, ...extras, more].filter(Boolean));
}

/** Only what the Me page can list and open again: a video, a lesson or a text of your own (not a quiz or a picture). */
const canSave = (spec) => Boolean(spec.video || (spec.item && (byId.has(spec.item.id) || spec.item.custom)));

function burst(el, at) {
  const b = h('div.heart-burst', { 'aria-hidden': 'true' }, '❤️');
  if (at?.clientX != null) {
    const r = el.getBoundingClientRect();
    b.style.left = `${at.clientX - r.left}px`;
    b.style.top = `${at.clientY - r.top}px`;
  }
  el.append(b);
  setTimeout(() => b.remove(), 900);
}

export function moreMenu(app, card) {
  const spec = card.spec;
  const topics = spec.item?.topics || spec.video?.topics || [];
  const lines = spec.item?.lines || [];
  const list = h('div.menu');
  const close = () => s.close();
  if (spec.video && (spec.video.subs?.length || hasSubs(spec.video))) list.append(h('button.menu-item', { onclick: () => { close(); openTranscript(app, card); } }, '📜 All lines'));
  if (lines.length) list.append(h('button.menu-item', { onclick: () => { close(); transcript(app, spec.item); } }, '📜 Full transcript'));
  if (lines.length) list.append(h('button.menu-item', { onclick: async () => { close(); try { await navigator.clipboard.writeText(lines.map((l) => l.zh).join('\n')); toast('Chinese text copied'); } catch { toast('Copy blocked by the browser'); } } }, '📋 Copy Chinese text'));
  if (spec.video) list.append(h('a.menu-item', { href: watchUrl(spec.video), target: '_blank', rel: 'noopener', onclick: close }, spec.video.platform === 'ig' ? '↗️ Open on Instagram' : '↗️ Open on YouTube'));
  // Less of a topic, or none of a channel: the feed learns it and moves on, and for a few seconds you can take it back.
  const say = (verdict, text) => {
    close();
    const undo = app.feed.dismiss(card, verdict);
    toast(text, 6000, { label: 'Undo', onClick: () => { undo(); toast('OK, that didn\'t count'); } });
  };
  for (const t of topics.slice(0, 2)) {
    const name = TOPICS[t]?.en || t;
    list.append(h('button.menu-item', { onclick: () => say({ lessTopic: t }, `Got it, less ${name}`) }, `🙈 Less ${TOPICS[t]?.emoji || ''} ${name}`));
  }
  if (spec.video && spec.video.ch !== 'custom') {
    const name = spec.video.channel?.name || 'this channel';
    list.append(h('button.menu-item', { onclick: () => say({ muted: true }, `${name} is muted. Settings → Feed brings it back`) }, `🔇 Mute ${name}`));
  }
  list.append(h('button.menu-item', { onclick: () => { close(); app.feed?.next(); } }, '⏭️ Skip'));
  const s = sheet(h('div', h('h3.sheet-title', 'Options'), list), { label: 'Card options' });
}

export function transcript(app, item) {
  const box = h('div.transcript');
  item.lines.forEach((l) => {
    const r = renderLine(l.tokens, app);
    box.append(h('div.tr-line',
      l.speaker && item.cast?.[l.speaker] ? h('span.tr-sp', item.cast[l.speaker].emoji) : null,
      h('div', h('div', { onclick: (e) => { if (!e.target.closest('.w')) app.tts.speak(l.zh, { code: lineCode(item, l), rate: app.state.settings.rate, voiceURI: app.state.settings.voiceURI }); } }, r.el),
        h('div.tr-py', pinyinText(l.tokens)),
        renderEnglish(l.en, { state: { settings: { ...app.state.settings, english: 'show' } } }))));
  });
  sheet(h('div', h('h3.sheet-title', item.titleZh || item.termZh || item.en || 'Transcript'), box), { label: 'Transcript', wide: true });
}
