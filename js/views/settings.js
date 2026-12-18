// Settings: learning, display, audio, feed tuning, data (export/import), help.
import { h, icon, toast, download } from '../ui.js';
import { TOPICS } from '../content.js';
import { serverStatus, deployInfo, publishSubs, setServerConfig } from '../subs.js';
import { isRobotic } from '../tts.js';

export function renderSettings(app, root) {
  const st = app.state;
  const s = st.settings;
  // How a change reaches the feed:
  //   (nothing)  theme, text size, voice, speed, daily goal, sound… apply on their own, the video keeps playing
  //   'redraw'   pinyin, English, tone colours: the subtitles on screen are drawn again, in place
  //   true       it changes what gets planned (level, feed style, interests…): the cards ahead are planned again
  const changed = (mode) => {
    app.store.saveSoon();
    app.applyDisplay();
    if (mode === true) app.feed?.refreshUpcoming();
    else if (mode === 'redraw') app.needsRerender = true;
  };

  const seg = (obj, key, opts, mode) => h('div.seg', { role: 'radiogroup' }, opts.map(([v, label]) => h('button', {
    role: 'radio', 'aria-checked': String(obj[key] === v), class: obj[key] === v ? 'on' : '',
    onclick: (e) => { obj[key] = v; e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); }); e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-checked', 'true'); changed(mode); },
  }, label)));
  const toggle = (obj, key, mode) => h('label.switch', h('input', { type: 'checkbox', checked: obj[key], onchange: (e) => { obj[key] = e.target.checked; changed(mode); } }), h('span'));
  const row = (title, sub, control) => {
    // Screen readers: a switch or a set of options is named after its row ("Tone colors, on").
    const input = control?.matches?.('label.switch') ? control.querySelector('input') : null;
    if (input && !input.getAttribute('aria-label')) input.setAttribute('aria-label', title);
    if (control?.getAttribute?.('role') === 'radiogroup' && !control.getAttribute('aria-label')) control.setAttribute('aria-label', title);
    return h('div.set-row', h('div.set-text', h('b', title), sub ? h('small', sub) : null), control);
  };

  // voices
  const voiceSel = h('select', { 'aria-label': 'Voice', onchange: (e) => { s.voiceURI = e.target.value || null; changed(); } });
  const voiceInfo = h('small.muted');
  app.tts.ready.then((vs) => {
    voiceSel.replaceChildren(h('option', { value: '' }, 'Best available'), ...vs.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === s.voiceURI }, `${v.name} (${v.lang})${isRobotic(v) ? ' — robotic' : ''}`)));
    const device = vs.length ? `${vs.length} device voice${vs.length > 1 ? 's' : ''}${app.tts.roboticOnly ? ' (robotic: never used for words, and for other text only if you pick it here)' : ''}` : 'no device voice';
    voiceInfo.textContent = app.tts.hasRecorded
      ? `Lessons use recorded neural voices (Xiaoxiao, Yunxi…). A word with no recording gets one from your PC the first time you tap it (while npm run dev runs); otherwise: ${device}.`
      : vs.length ? device : 'No Mandarin voice found — see "No Chinese voice?" below.';
  });
  const rate = h('input', { type: 'range', min: '0.5', max: '1.2', step: '0.05', value: String(s.rate), 'aria-label': 'Speech speed', oninput: (e) => { s.rate = Number(e.target.value); rateOut.textContent = `${Math.round((s.rate / 0.9) * 100)}%`; }, onchange: () => changed() });
  const rateOut = h('output', `${Math.round((s.rate / 0.9) * 100)}%`);
  const font = h('input', { type: 'range', min: '0.85', max: '1.4', step: '0.05', value: String(s.fontScale), 'aria-label': 'Text size', oninput: (e) => { s.fontScale = Number(e.target.value); app.applyDisplay(); }, onchange: () => changed() });

  // offline audio: fetch every recording once; the service worker keeps a copy
  const saveAudioBtn = h('button.btn', { onclick: async (e) => {
    const b = e.currentTarget;
    const files = app.tts.allFiles();
    if (!files.length) { toast('Recordings list not loaded yet — try again in a moment'); return; }
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { toast('Offline storage needs https (or localhost) — reload once and try again'); return; }
    b.disabled = true;
    let done = 0, failed = 0, i = 0;
    const worker = async () => {
      while (i < files.length) {
        const f = files[i++];
        try { const r = await fetch(`audio/${f}.mp3`); if (!r.ok) failed++; } catch { failed++; }
        done++;
        if (done % 25 === 0 || done === files.length) b.textContent = `Saving… ${Math.round((100 * done) / files.length)}%`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    b.disabled = false;
    b.textContent = failed ? `⚠ ${failed} failed — tap to retry` : '✅ Saved';
    if (!failed) toast(`All ${files.length} recordings saved for offline`);
  } }, '⬇️ Save');

  // interests
  const interestBox = h('div.ob-topics.small', Object.entries(TOPICS).map(([key, t]) => {
    const w = () => st.profile.interests[key] ?? 0.3;
    const lvl = () => (w() >= 1 ? 'on' : w() >= 0.5 ? 'half' : '');
    const said = () => `${t.en}: ${{ on: 'love it', half: 'sometimes' }[lvl()] || 'rarely'}. Tap to change.`;
    const b = h('button.topic-chip', { class: lvl(), title: 'Tap to cycle: love it → sometimes → rarely', 'aria-label': said(), onclick: () => {
      const cur = w();
      st.profile.interests[key] = cur >= 1 ? 0.15 : cur >= 0.5 ? 1 : 0.5;
      b.className = `topic-chip ${lvl()}`;
      b.setAttribute('aria-label', said());
      changed(true);
    } }, h('span.te', { 'aria-hidden': 'true' }, t.emoji), h('span', t.en));
    return b;
  }));

  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { app.store.importJSON(await f.text()); toast('Progress imported ✔'); setTimeout(() => location.reload(), 700); }
    catch (err) { toast(err.message || 'Import failed'); }
  } });

  /** Subtitles: how many videos have them, what the PC is making now, and the button for more. */
  function subsPanel() {
    const line = h('p.small.subs-status', { 'aria-live': 'polite' });
    const btn = h('button.btn', { onclick: async () => { btn.disabled = true; await app.moreVideos(); btn.disabled = false; draw(); } });
    const draw = async () => {
      const { ready, made, library } = app.videoSupply();
      const x = await serverStatus();
      const have = ready < made ? `${made} videos have subtitles so far (${ready} can show with your settings)` : `${made} videos have subtitles so far`;
      btn.textContent = x?.enabled ? '⬇️ Get subtitles for more videos' : '🔄 Check for new videos';
      if (x?.enabled) {
        const now = x.current ? `Now: “${x.current.title.slice(0, 40)}” — ${x.current.stepText}.` : x.paused ? `Paused ${x.pausedMins} min (YouTube asked us to slow down).` : x.limitReached ? 'Today\'s limit is reached: more tomorrow.' : x.queued ? 'Next one starting…' : 'Idle.';
        line.textContent = `${have} (${library} in the library; made on this PC${x.avgSecs ? `, about ${x.avgSecs} s each` : ''}). ${now}${x.queued ? ` ${x.queued} in line.` : ''}`;
        if (x.lastError) line.append(h('br'), h('span.muted', `Last problem: ${x.lastError.replace(/^ERROR:\s*/, '').slice(0, 140)} (details in ${x.log}).`));
      } else line.textContent = x ? `${made} videos have subtitles. Making more is off on this server: ${x.reason || 'start it with npm run dev'}.`
        : `${made} videos have subtitles. New ones are made on your PC (npm run dev) and arrive here when it sends them.`;
    };
    draw();
    const timer = setInterval(() => { if (!document.hidden && line.isConnected) draw(); else if (!line.isConnected) clearInterval(timer); }, 5000);
    return h('div.set-row.col', h('div.set-text', h('b', 'Subtitles'), h('small', 'Only videos with ShuaShua\'s own tap-able subtitles (speech recognition + translation, made on your PC) are in the feed.')), line, h('div.row.wrap', btn));
  }

  /** On the PC: the site your phone uses (with a QR code), and sending new subtitles to it. */
  function phonePanel() {
    const box = h('section.panel', { hidden: true }, h('h2', '📱 Your phone'));
    deployInfo().then(async (d) => {
      if (!d) return; // not served by npm run dev (e.g. you're on the phone already)
      box.hidden = false;
      if (!d.remote || !d.site) {
        box.append(h('p.small', 'Put ShuaShua online (free, GitHub Pages) to use it on your phone anywhere — no shared Wi-Fi needed. In a terminal, in the shuashua folder:'),
          h('pre.cmd', 'npm run deploy'), h('p.muted.small', 'It walks you through it (about 2 minutes). After that, new subtitles are sent to the site by themselves.'));
        return;
      }
      const qr = h('div.qr', { 'aria-hidden': 'true' });
      const last = d.lastPublish ? `${d.lastPublish.ok ? 'Last sent' : 'Last try'} ${new Date(d.lastPublish.at).toLocaleTimeString()}: ${d.lastPublish.detail}` : '';
      const status = h('p.muted.small', last);
      const send = h('button.btn', { onclick: async () => { send.disabled = true; status.textContent = 'Sending…'; const r = await publishSubs(); status.textContent = r?.detail || 'Couldn\'t reach the server'; send.disabled = false; } }, '📤 Send new subtitles now');
      const auto = h('label.switch', h('input', { type: 'checkbox', checked: d.autoPublish, 'aria-label': 'Send new subtitles to my phone automatically', onchange: (e) => setServerConfig({ autoPublish: e.target.checked }) }), h('span'));
      box.append(
        h('p.small', 'Open this on your phone (works anywhere, installable):'),
        h('div.phone-site', qr, h('div', h('a.site-link', { href: d.site, target: '_blank', rel: 'noopener' }, d.site),
          h('p.muted.small', 'iPhone: Share → Add to Home Screen. Android: menu → Install app. Progress is per device — Export / Import below moves it.'))),
        row('Send new subtitles to my phone automatically', 'Every few new videos, this PC sends them to your GitHub repo; the site updates a minute later', auto),
        h('div.row.wrap', send), status);
      drawQR(qr, d.site);
    });
    return box;
  }

  async function drawQR(el, text) {
    try {
      if (!window.qrcode) await new Promise((ok, bad) => document.head.append(h('script', { src: 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', onload: ok, onerror: bad })));
      const q = window.qrcode(0, 'M');
      q.addData(text);
      q.make();
      el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch { el.remove(); }
  }

  root.replaceChildren(h('div.page.settings',
    h('header.page-head', h('h1', 'Settings')),
    h('section.panel', h('h2', 'Learning'),
      row('Daily goal', 'Minutes per day', seg(st.profile, 'dailyGoalMin', [[5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30']])),
      row('Challenge', 'How many new words per clip', seg(s, 'challenge', [['chill', 'Chill'], ['balanced', 'Balanced'], ['stretch', 'Stretch']], true)),
      row('Estimated level', `HSK ${st.profile.level.toFixed(1)} — adjusts automatically`, h('div.row',
        h('button.btn.small', { onclick: () => { st.profile.level = Math.max(1, st.profile.level - 0.5); changed(true); render(); } }, '− easier'),
        h('button.btn.small', { onclick: () => { st.profile.level = Math.min(4.5, st.profile.level + 0.5); changed(true); render(); } }, '+ harder'))),
      row('Speaking cards', 'Shadowing practice in the feed', toggle(s, 'speaking', true)),
      row('Reviews while you watch', 'A word you\'re learning that goes past in a video\'s subtitles and you read without tapping counts as a quick review; tapping it counts as a slip', toggle(s, 'wildReviews'))),
    h('section.panel', h('h2', 'Subtitles & display'),
      row('Pinyin', 'Smart = only over words you don\'t know yet', seg(s, 'pinyin', [['all', 'All'], ['smart', 'Smart'], ['off', 'Off']], 'redraw')),
      row('English', '', seg(s, 'english', [['show', 'Show'], ['delay', 'After line'], ['blur', 'Tap'], ['off', 'Off']], 'redraw')),
      row('Pinyin on videos', 'Over the subtitles of every video, English ones included', seg(s, 'vidPinyin', [['all', 'All'], ['smart', 'Smart'], ['off', 'Off']], 'redraw')),
      row('English on videos', 'The line under the subtitles — on an English video, what they\'re saying. The EN button on a video switches it too', seg(s, 'vidEnglish', [['show', 'Show'], ['blur', 'Tap'], ['off', 'Off']], 'redraw')),
      row('Tone colors', '1 red · 2 green · 3 blue · 4 purple', toggle(s, 'toneColors', 'redraw')),
      row('Text size', '', font),
      row('Theme', '', seg(s, 'theme', [['auto', 'Auto'], ['dark', 'Dark'], ['light', 'Light']]))),
    h('section.panel', h('h2', 'Audio'),
      row('Device voice', voiceInfo, voiceSel),
      row('Speed', '', h('div.row', rate, rateOut)),
      row('Test', '', h('button.btn', { onclick: () => app.tts.speak('你好！今天我们学什么？', { code: 'n', rate: s.rate, voiceURI: s.voiceURI }) }, icon('sound'), ' Play sample')),
      row('Auto-play narration', 'Read each clip aloud when it scrolls in', toggle(s, 'autoplay')),
      row('Videos start with sound', 'Tap 🔇 on any video to mute', toggle(s, 'sound')),
      row('Save all audio for offline', 'Every lesson recording on this device (about 30 MB), so narration works with no connection', saveAudioBtn)),
    h('section.panel', h('h2', 'Feed'),
      row('Feed style', 'Scroll = TikTok-like: videos back to back, a quick learning card every few swipes', seg(s, 'feedStyle', [['scroll', '📱 Scroll'], ['mix', '⚖️ Mix'], ['study', '📚 Study']], true)),
      row('Videos in the feed', 'Scroll style: Lots = a learning card every 5–8 videos · Some = every 3–5 · Few = every 1–3', seg(s, 'videoMix', [['off', 'Off'], ['low', 'Few'], ['medium', 'Some'], ['high', 'Lots']], true)),
      row('English clips + 中文字幕', 'English videos on your interests, with ShuaShua\'s own Chinese subtitles: natural, simple Mandarin at your level, tap-able, with pinyin', toggle(s, 'englishClips', true)),
      subsPanel(),
      row('Brain breaks', 'Fun, mostly-English videos about Chinese', toggle(s, 'edutainment', true)),
      h('div.set-row.col', h('div.set-text', h('b', 'Interests'), h('small', 'Tap to cycle: ★ love it → ½ sometimes → rarely')), interestBox),
      h('p.muted.small', app.videosUpdated ? `Video library: ${app.videoSupply().library} videos, updated ${new Date(app.videosUpdated).toLocaleDateString()}.` : 'Video library not loaded (offline?).')),
    phonePanel(),
    h('section.panel', h('h2', 'Refresh & reset'),
      h('p.muted.small', 'Also on the ↻ button at the top of the feed. Everything except "Fresh feed" can be undone with "Undo reset" below.'),
      h('div.row.wrap',
        h('button.btn', { onclick: () => app.resetFeed('fresh') }, '🔀 Fresh feed'),
        h('button.btn', { onclick: () => { if (confirm('Forget what you\'ve seen and liked/skipped? Your words and interests stay.')) app.resetFeed('algorithm'); } }, '🧹 Reset the algorithm'),
        h('button.btn', { onclick: () => { if (confirm('Pick your level and interests again? Your words stay.')) app.resetFeed('setup'); } }, '🎯 Redo setup'))),
    h('section.panel', h('h2', 'Your data'),
      h('p.muted.small', 'Progress is stored only in this browser. To use it on your phone and PC, export here and import there.'),
      h('div.row.wrap',
        h('button.btn', { onclick: () => download(`shuashua-progress-${new Date().toISOString().slice(0, 10)}.json`, app.store.exportJSON()) }, '⬇️ Export progress'),
        h('button.btn', { onclick: () => fileIn.click() }, '⬆️ Import'), fileIn,
        h('button.btn.danger', { onclick: () => { if (confirm('Reset all progress? (You can undo right after.)')) { app.store.reset(); location.hash = '#/welcome'; location.reload(); } } }, 'Reset'),
        h('button.btn.ghost', { onclick: () => { if (app.store.undoReset()) { toast('Restored'); setTimeout(() => location.reload(), 500); } else toast('Nothing to restore'); } }, 'Undo reset'))),
    h('section.panel.help', h('h2', 'Help'),
      h('details', h('summary', 'No Chinese voice?'),
        h('ul',
          h('li', h('b', 'Windows: '), 'Settings → Time & language → Language → Add a language → Chinese (Simplified, China) → tick "Text-to-speech". Microsoft Edge also has free natural "Xiaoxiao" voices built in — try opening ShuaShua in Edge.'),
          h('li', h('b', 'Mac: '), 'System Settings → Accessibility → Spoken Content → System voice → Manage voices → Chinese (China) → Tingting.'),
          h('li', h('b', 'iPhone/iPad: '), 'Settings → Accessibility → Spoken Content → Voices → Chinese (China mainland).'),
          h('li', h('b', 'Android: '), 'Settings → System → Languages → Text-to-speech → Google → install Chinese (Mandarin) voice data.'),
          h('li', h('b', 'Linux: '), 'Chrome and Edge include online Mandarin voices; Firefox uses speech-dispatcher (often no Mandarin).'),
          h('li', 'Then reload this page.'))),
      h('details', h('summary', 'Install as an app'),
        h('ul',
          h('li', h('b', 'iPhone: '), 'Safari → Share → Add to Home Screen.'),
          h('li', h('b', 'Android / desktop Chrome or Edge: '), 'menu → Install app (or the install icon in the address bar).'),
          h('li', 'Works offline after the first visit (videos need a connection).'))),
      h('details', h('summary', 'Keyboard shortcuts'),
        h('ul.kbd',
          h('li', h('kbd', '↓'), ' / ', h('kbd', 'J'), ' next card · ', h('kbd', '↑'), ' / ', h('kbd', 'K'), ' previous'),
          h('li', h('kbd', 'Space'), ' play / pause · ', h('kbd', '←'), h('kbd', '→'), ' previous / next line'),
          h('li', h('kbd', 'R'), ' replay · ', h('kbd', 'S'), ' slow · ', h('kbd', 'M'), ' say it (on videos: mute) · ', h('kbd', 'L'), ' like'),
          h('li', h('kbd', 'P'), ' cycle pinyin · ', h('kbd', 'E'), ' cycle English · ', h('kbd', '/'), ' look up a word'))),
      h('details', h('summary', 'Privacy'),
        h('p', 'No account, no tracking, no server: your words, history and settings live in this browser\'s storage. Videos load from YouTube/Instagram. Speech recognition (the 🎤 check) uses your browser\'s built-in recognizer, which in Chrome/Edge is processed in their cloud; recording-only mode and the tone curve stay on your device.')),
      h('p.muted.small', `刷刷 ShuaShua · version ${app.version || '?'} · vocabulary based on HSK 2.0 levels 1–3 · built for one learner, no paywall.`))));

  function render() { renderSettings(app, root); }
}
