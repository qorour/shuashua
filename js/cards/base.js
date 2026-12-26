// Shared card chrome: background, top chips, right-hand action rail, "more" menu.
import { h, icon, sheet, toast } from '../ui.js';
import { TOPICS } from '../content.js';
import { renderLine, renderEnglish, pinyinText } from '../render.js';
import { lineCode } from '../voices.js';
import { photoLayer, motionLayer, credit } from '../images.js';
import { watchUrl } from '../youtube.js';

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
    signals: { liked: false, saved: false, notInterested: false, lookups: 0, replays: 0, completed: false },
    looked: new Set(),
    motion: motionCtl,
    activate() {}, deactivate() {}, destroy() {}, onKey() { return false; }, togglePlay() {},
  };
  return { el, body, rail, top, card };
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
  const id = card.spec.item?.id || card.spec.video?.id;
  const st = app.state;
  const like = railButton('heart', 'Like', (b) => setLike(!card.signals.liked));
  like.setAttribute('aria-pressed', 'false');
  const setLike = (v, at) => {
    card.signals.liked = v;
    like.classList.toggle('on', v);
    like.setAttribute('aria-pressed', String(v));
    if (v) burst(card.el, at);
  };
  card.like = (at) => setLike(true, at); // double-tap: the heart pops where you tapped
  const save = railButton('bookmark', 'Save', (b) => {
    card.signals.saved = !card.signals.saved;
    b.classList.toggle('on', card.signals.saved);
    b.setAttribute('aria-pressed', String(card.signals.saved));
    if (id) {
      st.saved = st.saved.filter((x) => x !== id);
      if (card.signals.saved) st.saved.unshift(id);
      app.store.saveSoon();
      toast(card.signals.saved ? 'Saved to your library' : 'Removed from library');
    }
  });
  save.setAttribute('aria-pressed', 'false');
  if (id && st.saved.includes(id)) { card.signals.saved = true; save.classList.add('on'); save.setAttribute('aria-pressed', 'true'); }
  if (id && st.history[id]?.liked) { card.signals.liked = true; like.classList.add('on'); like.setAttribute('aria-pressed', 'true'); }
  const more = railButton('more', 'More', () => moreMenu(app, card));
  card.rail.append(like, save, ...extras, more);
}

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
  if (lines.length) list.append(h('button.menu-item', { onclick: () => { close(); transcript(app, spec.item); } }, '📜 Full transcript'));
  if (lines.length) list.append(h('button.menu-item', { onclick: async () => { close(); try { await navigator.clipboard.writeText(lines.map((l) => l.zh).join('\n')); toast('Chinese text copied'); } catch { toast('Copy blocked by the browser'); } } }, '📋 Copy Chinese text'));
  if (spec.video) list.append(h('a.menu-item', { href: watchUrl(spec.video), target: '_blank', rel: 'noopener', onclick: close }, spec.video.platform === 'ig' ? '↗️ Open on Instagram' : '↗️ Open on YouTube'));
  for (const t of topics.slice(0, 2)) {
    list.append(h('button.menu-item', { onclick: () => { card.signals.notInterested = true; close(); toast(`Got it, less ${TOPICS[t]?.en || t}`); app.feed?.next(); } }, `🙈 Less ${TOPICS[t]?.emoji || ''} ${TOPICS[t]?.en || t}`));
  }
  if (spec.video) list.append(h('button.menu-item', { onclick: () => { app.state.profile.channelAffinity[spec.video.ch] = -1; card.signals.notInterested = true; app.store.saveSoon(); close(); toast('Channel muted'); app.feed?.next(); } }, `🔇 Fewer videos from ${spec.video.channel?.name || 'this channel'}`));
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
