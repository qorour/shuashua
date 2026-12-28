// ＋ Add your own content: YouTube links (your PC makes ShuaShua's own tap-able subtitles for them,
// or you paste a .srt / .vtt), Instagram reels (with an optional transcript), or any Chinese text.
import { h, icon, toast } from '../ui.js';
import { hasSubs, subsInfo, subsNone, subsServer } from '../subs.js';
import { TOPICS } from '../content.js';
import { parseYouTube, parseInstagram, ytThumb } from '../youtube.js';
import { loadPinyinLib, tokenize, textToLines, parseSubtitles, cuesToTokens } from '../importer.js';
import { renderLine } from '../render.js';

export function renderAdd(app, root) {
  const st = app.state;
  let tab = 'yt';
  const topics = new Set();
  const topicPicker = () => h('div.ob-topics.small', Object.entries(TOPICS).map(([k, t]) => h('button.topic-chip', { type: 'button', class: topics.has(k) ? 'on' : '', onclick: (e) => { if (topics.has(k)) topics.delete(k); else topics.add(k); e.currentTarget.classList.toggle('on'); } }, h('span.te', t.emoji), h('span', t.en))));
  const libStatus = h('small.muted');
  const lib = async () => {
    libStatus.textContent = 'Loading pinyin converter…';
    const l = await loadPinyinLib();
    libStatus.textContent = l ? '' : 'Pinyin converter unavailable (offline?), using the built-in dictionary.';
    return l;
  };

  /** A YouTube link with no subtitles pasted: ShuaShua makes its own on your PC before it joins the feed. */
  const needsOurs = (rec) => rec.kind === 'yt' && !rec.subs?.length;
  /** Where a link you added stands. */
  function status(rec) {
    if (rec.kind !== 'yt') return rec.lines ? `${rec.lines.length} lines` : rec.transcript?.length ? 'transcript' : '';
    if (rec.subs?.length) return `${rec.subs.length} subtitle lines`;
    const info = subsInfo(rec.vid);
    if (hasSubs({ subInfo: info })) return '✓ subtitles ready';
    if (info) return 'almost no speech, so not in your feed';
    if (subsNone(rec.vid)) return 'no speech to subtitle, so not in your feed';
    return subsServer()?.enabled ? '⏳ subtitles pending, your PC is making them' : '⏳ subtitles pending, your PC makes them';
  }

  const save = (rec) => {
    st.custom.unshift(rec);
    app.store.save();
    app.refreshCustom();
    if (needsOurs(rec)) {
      // The PC (npm run dev) makes the subtitles; the video joins the feed once they exist.
      toast(subsServer()?.enabled ? 'Added. Your PC is making its subtitles; it joins your feed when they\'re ready' : 'Added. It joins your feed once your PC has made its subtitles', 5000);
      app.askForSubs?.();
    } else toast('Added. It\'ll show up near the top of your feed');
    draw();
  };

  const panels = {
    yt() {
      const url = h('input.search', { type: 'url', placeholder: 'https://www.youtube.com/shorts/… or watch?v=…', 'aria-label': 'YouTube link' });
      const title = h('input.search', { type: 'text', placeholder: 'Title (optional)', 'aria-label': 'Title' });
      const subsText = h('textarea', { rows: 4, placeholder: 'Optional: paste .srt / .vtt subtitles (Chinese, or Chinese + English), or pick a file below', 'aria-label': 'Subtitles' });
      const file = h('input', { type: 'file', accept: '.srt,.vtt,text/vtt,text/plain', onchange: async (e) => { const f = e.target.files[0]; if (f) subsText.value = await f.text(); } });
      const preview = h('div.add-preview');
      url.addEventListener('input', () => {
        const p = parseYouTube(url.value);
        preview.replaceChildren(...(p ? [h('img', { src: ytThumb(p.id), alt: 'Video thumbnail' })] : []));
      });
      const add = h('button.btn.primary', { onclick: async () => {
        const p = parseYouTube(url.value);
        if (!p) return toast('That doesn\'t look like a YouTube link');
        let subs = null;
        if (subsText.value.trim()) {
          const cues = parseSubtitles(subsText.value);
          if (!cues.length) return toast('Couldn\'t read those subtitles (need .srt or .vtt with Chinese text)');
          add.disabled = true;
          subs = cuesToTokens(cues, await lib());
          add.disabled = false;
        }
        save({ id: `c:yt:${p.id}:${Date.now()}`, kind: 'yt', vid: p.id, short: p.short, start: p.start || 0, title: title.value.trim() || (p.short ? 'Your Short' : 'Your video'), topics: [...topics], level: 3, subs, added: new Date().toISOString().slice(0, 10), url: url.value.trim() });
      } }, icon('plus'), ' Add to my feed');
      return h('div.add-form',
        h('label', 'YouTube link', url), preview, h('label', 'Title', title),
        h('label', 'Subtitles (optional)', subsText), file,
        h('p.muted.small', 'Leave this empty: ShuaShua makes its own tap-able subtitles (hanzi + pinyin + English) on your PC, about a minute per video, and the video joins your feed once they\'re ready. Already have an .srt or .vtt? Paste it and the video joins right away.'),
        h('label', 'Topics (optional)'), topicPicker(), add, libStatus);
    },
    ig() {
      const url = h('input.search', { type: 'url', placeholder: 'https://www.instagram.com/reel/…', 'aria-label': 'Instagram link' });
      const title = h('input.search', { type: 'text', placeholder: 'Title (optional)', 'aria-label': 'Title' });
      const transcript = h('textarea', { rows: 4, placeholder: 'Optional: type or paste what they say in Chinese. It becomes tap-able pinyin subtitles under the reel', 'aria-label': 'Transcript' });
      const add = h('button.btn.primary', { onclick: async () => {
        const p = parseInstagram(url.value);
        if (!p) return toast('That doesn\'t look like an Instagram reel/post link');
        let subs = null;
        if (transcript.value.trim()) {
          add.disabled = true;
          const l = await lib();
          subs = textToLines(transcript.value, l).map((x) => ({ ...x, start: 0, end: 1e9 }));
          add.disabled = false;
        }
        save({ id: `c:ig:${p.code}:${Date.now()}`, kind: 'ig', code: p.code, igKind: p.kind, title: title.value.trim() || 'Your reel', topics: [...topics], level: 3, transcript: subs, added: new Date().toISOString().slice(0, 10), url: url.value.trim() });
      } }, icon('plus'), ' Add to my feed');
      return h('div.add-form',
        h('label', 'Instagram link', url), h('label', 'Title', title), h('label', 'Transcript (optional)', transcript),
        h('p.muted.small', 'Instagram embeds can\'t be synced like YouTube, so a transcript shows as tap-able lines below the reel. Some reels refuse to embed; you\'ll get an "Open in Instagram" button instead.'),
        h('label', 'Topics (optional)'), topicPicker(), add, libStatus);
    },
    text() {
      const title = h('input.search', { type: 'text', placeholder: 'Title, e.g. 我的周末', 'aria-label': 'Title' });
      const text = h('textarea', { rows: 7, placeholder: 'Paste any Chinese: a song lyric, a WeChat message, a news line…\nOptional: add a translation per line with " = English"', 'aria-label': 'Chinese text' });
      const preview = h('div.add-preview.text');
      const go = h('button.btn', { onclick: async () => {
        if (!/[㐀-鿿]/.test(text.value)) return toast('Paste some Chinese text first');
        go.disabled = true;
        const l = await lib();
        go.disabled = false;
        const lines = textToLines(text.value, l);
        preview.replaceChildren(...lines.slice(0, 6).map((x) => h('div.pv-line', renderLine(x.tokens, app).el, x.en ? h('small.muted', x.en) : null)), ...(lines.length > 6 ? [h('p.muted', `…and ${lines.length - 6} more lines`)] : []));
        add.hidden = false;
        add.onclick = () => {
          const t = title.value.trim();
          save({ id: `c:text:${Date.now()}`, kind: 'text', title: t || lines[0].zh.slice(0, 12), titleTokens: t ? tokenize(t, l) : null, en: 'Your text', topics: [...topics], lines: lines.map((x) => ({ zh: x.zh, en: x.en, tokens: x.tokens })), added: new Date().toISOString().slice(0, 10) });
        };
      } }, 'Preview');
      const add = h('button.btn.primary', { hidden: true }, icon('plus'), ' Add to my feed');
      return h('div.add-form', h('label', 'Title', title), h('label', 'Chinese text', text), h('label', 'Topics (optional)'), topicPicker(), h('div.row', go, add), libStatus, preview);
    },
  };

  const box = h('div');
  const tabs = h('div.tabs', { role: 'tablist' });
  const panel = h('section.panel');
  const listBox = h('section.panel');
  // The list of what you added. It's redrawn on its own when subtitles arrive, so a half-typed link stays.
  function drawList() {
    const mine = st.custom;
    const waiting = mine.some((rec) => needsOurs(rec) && !subsInfo(rec.vid) && !subsNone(rec.vid));
    listBox.replaceChildren(h('h2', `Your content (${mine.length})`),
      mine.length ? h('div.saved-list', mine.map((rec) => h('div.saved-row',
        h('span', rec.kind === 'yt' ? '▶️' : rec.kind === 'ig' ? '📸' : '📝'),
        h('span', rec.title),
        h('span.muted.small', status(rec)),
        h('button.icon-btn', { 'aria-label': `Delete ${rec.title}`, onclick: () => { st.custom = st.custom.filter((x) => x.id !== rec.id); app.store.save(); app.refreshCustom(); drawList(); } }, icon('close'))))) : h('p.muted', 'Nothing yet. Anything you add gets priority in your feed.'),
      // Links live in this browser; the subtitles are made by the PC that runs ShuaShua.
      waiting && !subsServer()?.enabled ? h('p.muted.small', 'Subtitles are made on your PC (npm run dev), not here. Added this on your phone? ', h('a', { href: '#/settings?data' }, 'Export your progress'), ' and import it on the PC. That adds your links and words to what the PC has, and replaces nothing there. The PC then makes the subtitles and sends them to the site.') : null);
  }
  function draw() {
    tabs.replaceChildren(...[['yt', '▶️ YouTube'], ['ig', '📸 Instagram'], ['text', '📝 Text']].map(([k, label]) => h('button.tab', { role: 'tab', 'aria-selected': String(tab === k), class: tab === k ? 'on' : '', onclick: () => { tab = k; draw(); } }, label)));
    panel.replaceChildren(panels[tab]());
    drawList();
  }
  box.append(tabs, panel, listBox);
  root.replaceChildren(h('div.page', h('header.page-head', h('h1', 'Add your own')), h('p.muted', 'Found a great clip on YouTube or Instagram? Drop it here. A YouTube video gets ShuaShua\'s own tap-able subtitles (made on your PC) and joins your feed once they\'re ready.'), box));
  draw();
  app.bus.addEventListener('subs-updated', drawList);
  return () => app.bus.removeEventListener('subs-updated', drawList);
}
