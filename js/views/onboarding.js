// First-run setup: level → optional 1-minute vocab check → interests → display & sound.
import { h, icon } from '../ui.js';
import { dict, TOPICS } from '../content.js';
import * as K from '../knowledge.js';

const PARTICLES = new Set(['的', '了', '吗', '呢', '吧', '啊', '地', '得', '着', '过', '们', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']);
const LEVELS = [
  { v: 1.3, label: 'HSK 1', sub: 'I know the basics' },
  { v: 2.0, label: 'HSK 2', sub: 'Simple conversations' },
  { v: 2.5, label: 'HSK 2–3', sub: 'Between 2 and 3', def: true },
  { v: 3.0, label: 'HSK 3', sub: 'Everyday topics' },
  { v: 3.8, label: 'HSK 4+', sub: 'Push me' },
];

export function renderOnboarding(app, root, done) {
  const st = app.state;
  let step = 0;
  let level = 2.5;
  const picked = new Set(Object.entries(st.profile.interests).filter(([, w]) => w >= 1).map(([t]) => t));
  const placement = {};
  const wordsByLevel = { 1: [], 2: [], 3: [] }; // shown in the check (no particles/numbers)
  const allByLevel = { 1: [], 2: [], 3: [] }; // marked in bulk when a level is clearly known
  for (const e of dict.entries) {
    if (e.l > 3 || allByLevel[e.l].includes(e.w)) continue;
    allByLevel[e.l].push(e.w);
    if (!PARTICLES.has(e.w)) wordsByLevel[e.l].push(e.w);
  }

  const shell = h('div.onboard');
  root.replaceChildren(shell);

  const steps = [welcome, levelStep, placementStep, interestStep, displayStep];
  // Each step: it starts at the top, its heading gets focus (so screen readers read the new step) and "Step 2 of 5" is said.
  const atTop = () => {
    root.scrollTop = 0;
    setTimeout(() => { const t = shell.querySelector('h1, h2'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } }, 30);
  };
  const go = (n) => {
    step = n;
    shell.replaceChildren(dots(), steps[step]());
    if (n > 0) atTop();
  };
  const dots = () => h('div.ob-dots', { role: 'img', 'aria-label': `Step ${step + 1} of ${steps.length}` }, steps.map((_, i) => h('span', { class: i <= step ? 'on' : '' })));

  function welcome() {
    return h('div.ob-step',
      h('div.ob-logo', { lang: 'zh-CN' }, '刷刷'),
      h('h1', 'Scroll your way to Mandarin fluency'),
      h('p.lead', 'A feed of real videos (Shorts in Mandarin, and English ones with Chinese subtitles) with a quick game every few swipes, tuned to your level and what you\'re into.'),
      h('ul.ob-list',
        h('li', '🈶 Chinese subtitles on every video, with pinyin: tap any word'),
        h('li', '🧠 Tracks which words you know and quietly reviews the rest'),
        h('li', '🎯 Learns what you like as you scroll'),
        h('li', '🗣️ Speaking practice with instant feedback'),
        h('li', '🔒 No account, no paywall: everything stays on this device')),
      h('button.btn.primary.big', { onclick: () => go(1) }, 'Get started'));
  }

  function levelStep() {
    return h('div.ob-step',
      h('h2', 'Where\'s your Chinese at?'),
      h('p.muted', 'Rough is fine. The feed adjusts as you go.'),
      h('div.ob-levels', { role: 'radiogroup', 'aria-label': 'Your level' }, LEVELS.map((L) => h('button.ob-level', { role: 'radio', 'aria-checked': String(level === L.v), class: level === L.v ? 'on' : '', onclick: (e) => {
        level = L.v;
        shell.querySelectorAll('.ob-level').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); });
        e.currentTarget.classList.add('on');
        e.currentTarget.setAttribute('aria-checked', 'true');
      } }, h('b', L.label), h('span', L.sub)))),
      h('div.ob-nav', h('button.btn.ghost', { onclick: () => go(0) }, 'Back'), h('button.btn.primary', { onclick: () => go(2) }, 'Next')));
  }

  function placementStep() {
    const maxL = Math.min(3, Math.ceil(level + 0.5));
    let L = 1;
    const box = h('div');
    const draw = () => {
      const pool = wordsByLevel[L];
      const shown = [...pool].sort(() => Math.random() - 0.5).slice(0, 16);
      const unknown = new Set();
      placement[L] = { shown, unknown };
      box.replaceChildren(
        h('h2', `Quick check · HSK ${L}`),
        h('p.muted', 'Tap the words you DON\'T know. Takes about a minute and makes the feed fit you from card one.'),
        h('div.ci-grid.ob-grid', { lang: 'zh-CN' }, shown.map((w) => {
          const b = h('button.ci-word', { 'aria-pressed': 'false', onclick: () => { if (unknown.has(w)) unknown.delete(w); else unknown.add(w); b.classList.toggle('off', unknown.has(w)); b.setAttribute('aria-pressed', String(unknown.has(w))); } },
            h('span.ci-zh', w), h('span.ci-py', dict.lookup(w)[0].py));
          return b;
        })),
        h('div.ob-nav',
          h('button.btn.ghost', { onclick: () => { for (const k of Object.keys(placement)) delete placement[k]; go(3); } }, 'Skip check'),
          h('button.btn.primary', { onclick: () => {
            const known = 1 - unknown.size / shown.length;
            if (L < maxL && known >= 0.6) { L++; draw(); atTop(); } else go(3);
          } }, L < maxL ? 'Next level' : 'Done')));
    };
    draw();
    return h('div.ob-step', box);
  }

  function interestStep() {
    return h('div.ob-step',
      h('h2', 'What are you into?'),
      h('p.muted', 'Pick a few. You\'ll still see a bit of everything; that\'s how you discover new stuff.'),
      h('div.ob-topics', Object.entries(TOPICS).map(([key, t]) => h('button.topic-chip', { class: picked.has(key) ? 'on' : '', 'aria-pressed': String(picked.has(key)), onclick: (e) => {
        if (picked.has(key)) picked.delete(key); else picked.add(key);
        e.currentTarget.classList.toggle('on', picked.has(key));
        e.currentTarget.setAttribute('aria-pressed', String(picked.has(key)));
      } }, h('span.te', t.emoji), h('span', t.en), h('small', { lang: 'zh-CN' }, t.zh)))),
      h('div.ob-nav', h('button.btn.ghost', { onclick: () => go(2) }, 'Back'), h('button.btn.primary', { onclick: () => go(4) }, 'Next')));
  }

  function displayStep() {
    const s = st.settings;
    const voiceNote = h('p.muted.small');
    // One choice here sets both: the subtitles on videos (most of the feed) and the lines in lessons, which have their
    // own settings later on. Left alone, both keep their defaults.
    const PAIR = { pinyin: 'vidPinyin', english: 'vidEnglish' };
    const pick = (key, v) => { s[key] = v; s[PAIR[key]] = v === 'delay' ? 'show' : v; }; // (a video has no "after each line")
    const now = { pinyin: s.vidPinyin, english: s.english };
    const seg = (key, opts, name) => h('div.seg', { role: 'radiogroup', 'aria-label': name }, opts.map(([v, label]) => h('button', { role: 'radio', 'aria-checked': String(now[key] === v), class: now[key] === v ? 'on' : '', onclick: (e) => {
      pick(key, v);
      e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); });
      e.currentTarget.classList.add('on');
      e.currentTarget.setAttribute('aria-checked', 'true');
    } }, label)));
    const test = async () => {
      await app.tts.ready;
      if (app.tts.hasRecorded) {
        app.tts.unlock();
        voiceNote.textContent = 'Voice: natural recorded voices (Xiaoxiao, Yunxi…). Your own pasted text uses this device\'s voice.';
        app.tts.speak('你好！欢迎来到刷刷！我们开始吧！', { code: 'n', rate: s.rate });
        return;
      }
      if (!app.tts.hasVoice) {
        voiceNote.replaceChildren('⚠️ No Chinese voice found on this device. You can still read everything; see Settings → "No Chinese voice?" to add one (free, built into Windows / macOS / Android / iOS).');
        return;
      }
      const v = app.tts.voiceFor('f', s.voiceURI);
      voiceNote.textContent = `Voice: ${v?.name || 'default'}`;
      app.tts.speak('你好！欢迎来到刷刷！我们开始吧！', { rate: s.rate });
    };
    return h('div.ob-step',
      h('h2', 'How should subtitles look?'),
      h('div.ob-setting', h('b', 'Pinyin'), seg('pinyin', [['all', 'Always'], ['smart', 'Only new words'], ['off', 'Off']], 'Pinyin'), h('p.muted.small', '"Only new words" hides pinyin over words you already know: it fades away as you learn.')),
      h('div.ob-setting', h('b', 'English'), seg('english', [['show', 'Show'], ['delay', 'After each line'], ['blur', 'Tap to reveal'], ['off', 'Off']], 'English translation')),
      h('div.ob-setting', h('b', 'Sound'), h('button.btn', { onclick: test }, icon('sound'), ' Test the voice'), voiceNote),
      h('div.ob-nav', h('button.btn.ghost', { onclick: () => go(3) }, 'Back'), h('button.btn.primary.big', { onclick: finish }, 'Start scrolling →')));
  }

  function finish() {
    for (const key of Object.keys(TOPICS)) {
      const floor = key === 'daily' || key === 'language' ? 0.5 : 0.25;
      st.profile.interests[key] = picked.has(key) ? 1 : floor;
    }
    st.profile.level = level;
    if (Object.keys(placement).length) {
      const est = K.applyPlacement(st, placement, allByLevel);
      st.profile.level = Math.round(((est + level) / 2) * 10) / 10;
    }
    st.onboarded = true;
    app.store.save();
    // this click is a user gesture: unlocks speech for the first card
    app.tts.unlock();
    app.tts.speak('开始！', { code: 'n', rate: 1 });
    done();
  }

  go(0);
}
