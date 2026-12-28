// Settings: is everything working, then learning, display, sound, feed; folded below: your phone, your data
// (export, import, earlier copies), reset, help. #/settings?data opens straight at one of the folded parts.
import { h, icon, toast } from '../ui.js';
import { TOPICS } from '../content.js';
import { learnedZhShare, mutedChannels, unmuteChannel } from '../taste.js';
import { serverStatus, subsServer, deployInfo, publishSubs, setServerConfig } from '../subs.js';
import { health, lookAround, act } from '../health.js';
import { exportProgress, niceDate, niceTime } from './safety.js';
import { isRobotic } from '../tts.js';

const unfolded = new Set(); // the parts you opened stay open while the app is
/** English under lesson lines → the same wish for videos (which have no "after the line"). */
const EN_VIDEO = { show: 'show', delay: 'show', blur: 'blur', off: 'off' };
const holds = (x) => `${x.words} word${x.words === 1 ? '' : 's'}, ${x.stars} ⭐, ${x.minutes} min`;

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

  const seg = (obj, key, opts, mode, after = null) => h('div.seg', { role: 'radiogroup' }, opts.map(([v, label]) => h('button', {
    role: 'radio', 'aria-checked': String(obj[key] === v), class: obj[key] === v ? 'on' : '',
    onclick: (e) => { obj[key] = v; e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); }); e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-checked', 'true'); changed(mode); after?.(); },
  }, label)));
  /** A part that stays folded until you need it. */
  const fold = (id, title, ...content) => h('details.panel.fold', { id: `set-${id}`, class: id === 'help' ? 'help' : '', open: unfolded.has(id), ontoggle: (e) => { if (e.currentTarget.open) unfolded.add(id); else unfolded.delete(id); } }, h('summary', h('h2', title)), content);
  const linked = location.hash.split('?')[1];
  if (linked) unfolded.add(linked);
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
    voiceSel.replaceChildren(h('option', { value: '' }, 'Best available'), ...vs.map((v) => h('option', { value: v.voiceURI, selected: v.voiceURI === s.voiceURI }, `${v.name} (${v.lang})${isRobotic(v) ? ' (robotic)' : ''}`)));
    const device = vs.length ? `${vs.length} device voice${vs.length > 1 ? 's' : ''}${app.tts.roboticOnly ? ' (robotic: never used for words, and for other text only if you pick it here)' : ''}` : 'no device voice';
    voiceInfo.textContent = app.tts.hasRecorded
      ? `Lessons use recorded neural voices (Xiaoxiao, Yunxi…). A word with no recording gets one from your PC the first time you tap it (while npm run dev runs); otherwise: ${device}.`
      : vs.length ? device : 'No Mandarin voice found. See "No Chinese voice?" below.';
  });
  const rate = h('input', { type: 'range', min: '0.5', max: '1.2', step: '0.05', value: String(s.rate), 'aria-label': 'Speech speed', oninput: (e) => { s.rate = Number(e.target.value); rateOut.textContent = `${Math.round((s.rate / 0.9) * 100)}%`; }, onchange: () => changed() });
  const rateOut = h('output', `${Math.round((s.rate / 0.9) * 100)}%`);
  const font = h('input', { type: 'range', min: '0.85', max: '1.4', step: '0.05', value: String(s.fontScale), 'aria-label': 'Text size', oninput: (e) => { s.fontScale = Number(e.target.value); app.applyDisplay(); }, onchange: () => changed() });

  // offline audio: fetch every recording once; the service worker keeps a copy
  const saveAudioBtn = h('button.btn', { onclick: async (e) => {
    const b = e.currentTarget;
    const files = app.tts.allFiles();
    if (!files.length) { toast('Recordings list not loaded yet. Try again in a moment'); return; }
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) { toast('Offline storage needs https (or localhost). Reload once and try again'); return; }
    b.disabled = true;
    let done = 0, failed = 0, i = 0;
    const worker = async () => {
      while (i < files.length) {
        const f = files[i++];
        try { const r = await fetch(`audio/${f}.mp3`); if (!r.ok) failed++; await r.arrayBuffer(); } catch { failed++; }
        done++;
        if (done % 25 === 0 || done === files.length) b.textContent = `Saving… ${Math.round((100 * done) / files.length)}%`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    b.disabled = false;
    b.textContent = failed ? `⚠ ${failed} failed. Tap to retry` : '✅ Saved';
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

  /** One line per problem, each with its one button; or that all is well. */
  function healthPanel() {
    const box = h('section.panel.health', { 'aria-live': 'polite' });
    let shown = null;
    const draw = () => {
      const list = health(app);
      const now = JSON.stringify(list);
      if (now === shown) return;
      shown = now;
      box.classList.toggle('good', !list.length);
      box.replaceChildren(h('h2', list.length ? 'Is everything working?' : '✓ Everything is working'),
        ...list.map((p) => h('div.health-row', { class: p.level }, h('span', { 'aria-hidden': 'true' }, p.level === 'warn' ? '⚠️' : 'ℹ️'), h('p', p.text),
          p.action ? h('button.btn', { onclick: async (e) => { const b = e.currentTarget; b.disabled = true; await act(app, p.action); b.disabled = false; draw(); } }, p.action.label) : null)));
    };
    draw();
    lookAround().then(draw);
    const timer = setInterval(() => { if (box.isConnected) draw(); else clearInterval(timer); }, 5000);
    return box;
  }

  /** Pinyin and English: one choice for everything, and folded below it the separate ones for lessons and videos. */
  function lookPanel() {
    const both = {
      get pinyin() { return s.pinyin === s.vidPinyin ? s.pinyin : null; },
      set pinyin(v) { s.pinyin = v; s.vidPinyin = v; },
      get english() { return EN_VIDEO[s.english] === s.vidEnglish ? s.english : null; },
      set english(v) { s.english = v; s.vidEnglish = EN_VIDEO[v]; },
    };
    const PINYIN = [['all', 'All'], ['smart', 'Smart'], ['off', 'Off']];
    const main = h('div');
    const apart = h('div');
    const drawMain = () => main.replaceChildren(
      row('Pinyin', both.pinyin ? 'Smart = only over words you don\'t know yet' : 'Now different for lessons and videos (below)', seg(both, 'pinyin', PINYIN, 'redraw', drawApart)),
      row('English', both.english ? 'On an English video: what they\'re saying' : 'Now different for lessons and videos (below)', seg(both, 'english', [['show', 'Show'], ['delay', 'After line'], ['blur', 'Tap'], ['off', 'Off']], 'redraw', drawApart)));
    const drawApart = () => apart.replaceChildren(
      row('Pinyin in lessons', '', seg(s, 'pinyin', PINYIN, 'redraw', drawMain)),
      row('Pinyin on videos', 'Over the subtitles of every video, English ones included', seg(s, 'vidPinyin', PINYIN, 'redraw', drawMain)),
      row('English in lessons', '', seg(s, 'english', [['show', 'Show'], ['delay', 'After line'], ['blur', 'Tap'], ['off', 'Off']], 'redraw', drawMain)),
      row('English on videos', 'The line under the subtitles. The EN button on a video switches it too', seg(s, 'vidEnglish', [['show', 'Show'], ['blur', 'Tap'], ['off', 'Off']], 'redraw', drawMain)));
    drawMain();
    drawApart();
    return h('div', main, h('details.set-more', { open: !both.pinyin || !both.english }, h('summary', 'Different for lessons and videos'), apart));
  }

  // ── your data ──────────────────────────────────────────────────────────────
  const reloadSoon = () => setTimeout(() => location.reload(), 900);
  const noCopy = () => toast('There was no room to keep a copy first, so nothing was changed. Export your progress, then try again.', 7000);

  /** Pick a file, see what combining would give, then decide. */
  function importPart() {
    const box = h('div.import-box', { hidden: true, 'aria-live': 'polite' });
    const say = (...x) => { box.hidden = false; box.replaceChildren(...x); };
    const pick = h('input', { type: 'file', accept: 'application/json,.json,text/plain,.txt', hidden: true, onchange: async (e) => {
      const f = e.target.files[0];
      e.target.value = ''; // the same file can be picked again
      if (!f) return;
      say(h('p', 'Reading the file…'));
      const text = await f.text().catch(() => '');
      await new Promise((r) => { setTimeout(r, 30); }); // let that show: a phone needs a moment for a long history
      let p;
      try { p = app.store.previewImport(text); } catch (err) { say(h('p', `⚠️ ${err.message}`)); return; }
      const done = async (how, words) => {
        box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        if (await app.store.applyImport(p, how)) { say(h('p', words)); reloadSoon(); } else { box.hidden = true; if (app.store.status.failing || how === 'combine') toast('That couldn\'t be saved on this device. Nothing was lost: the file is still yours.', 6000); else noCopy(); }
      };
      say(h('h3', 'Combine this file with what\'s here?'),
        h('dl.import-sums',
          h('dt', 'Here'), h('dd', holds(p.mine)),
          h('dt', p.exportedAt ? `The file (${niceDate(p.exportedAt)})` : 'The file'), h('dd', holds(p.theirs)),
          h('dt', 'Together'), h('dd', h('b', holds(p.both)))),
        h('p.muted.small', 'Nothing you learned is lost on either side, and doing it twice changes nothing. This device keeps its own settings.'),
        h('div.row.wrap',
          h('button.btn.primary', { onclick: () => done('combine', '✓ Combined. One moment…') }, 'Combine'),
          h('button.btn', { onclick: () => { box.hidden = true; } }, 'Cancel'),
          h('button.btn.ghost.danger', { onclick: () => {
            if (confirm(`Replace everything here (${holds(p.mine)}) with the file (${holds(p.theirs)})? What only this device has is gone; a copy stays under "Earlier copies".`)) done('replace', '✓ Replaced. One moment…');
          } }, 'Replace everything here')));
      box.querySelector('button')?.focus();
    } });
    return { button: h('button.btn', { onclick: () => pick.click() }, '⬆️ Import'), pick, box };
  }

  /** The spare copies (js/backup.js), read when you open the list. */
  function copiesPart() {
    const list = h('div.copies');
    const draw = async () => {
      const all = await app.store.copies();
      list.replaceChildren(...(all.length ? all.map((c) => h('div.set-row', h('div.set-text', h('b', c.at ? niceTime(c.at) : 'Just now'), h('small', `${holds(c)}${c.why ? ` · from before ${c.why}` : ''}`)),
        h('button.btn', { onclick: async () => {
          if (!confirm(`Put back your progress from ${c.at ? niceTime(c.at) : 'before the reset'} (${holds(c)})? What is here now is kept as a copy first.`)) return;
          if (await app.store.restore(c.key).catch(() => false)) { toast('✓ Put back'); reloadSoon(); } else noCopy();
        } }, 'Put back'))) : [h('p.muted.small', 'None yet. ShuaShua makes one every day you use it, and one before every import or reset.')]));
    };
    return h('details.set-more', { ontoggle: (e) => { if (e.currentTarget.open) draw(); } }, h('summary', 'Earlier copies'), h('p.muted.small', 'One for each of the last 7 days, and the last 3 from before an import or a reset. They live in this browser too, so export now and then.'), list);
  }

  /** How full the storage is, and (on an iPhone in Safari) why the Home Screen matters. */
  function storageLine() {
    const { chars = 0, copies } = app.store.status || {};
    const size = chars < 1e5 ? 'Your progress takes almost no space' : `Your progress takes ${(chars / 1e6).toFixed(1)} of about 5 MB`;
    const line = h('p.muted.small', `${size}.`);
    if (copies !== false) app.store.copies?.().then(([c]) => { if (c?.at) line.append(` Last copy: ${niceTime(c.at)}.`); });
    const inSafari = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
    return h('div', line, inSafari ? h('p.small', '📱 Safari forgets a website you don\'t open for 7 days. Safer: Share → Add to Home Screen, export here, and import there (the Home Screen app keeps its own progress).') : null);
  }

  async function resetAll() {
    if (!confirm('Reset all progress? A copy is kept, so you can undo it right after.')) return;
    if (!(await app.store.keepCopy('a reset')) || !app.store.reset({ copied: true })) { noCopy(); return; }
    location.hash = '#/welcome';
    location.reload();
  }
  /** Resets that keep your words: only with a copy to go back to. */
  const resetPart = (scope, question) => { if (!confirm(question)) return; if (app.store.backup()) app.resetFeed(scope); else noCopy(); };

  /** Channels you muted from a video's ⋯ menu, each with a way back. */
  function mutedPanel() {
    const nameOf = (ch) => app.baseVideos.find((v) => v.ch === ch)?.channel?.name || ch;
    const list = h('div.row.wrap');
    const box = h('div.set-row.col', { role: 'group', 'aria-label': 'Muted channels' }, h('div.set-text', h('b', 'Muted channels'), h('small', 'None of their videos come. Tap one to bring it back')), list);
    const draw = () => {
      const muted = mutedChannels(st);
      box.hidden = !muted.length;
      list.replaceChildren(...muted.map((ch) => h('button.btn', { 'aria-label': `Unmute ${nameOf(ch)}`, onclick: () => { unmuteChannel(st, ch); changed(true); draw(); toast(`${nameOf(ch)} is back in your feed`); } }, `🔇 ${nameOf(ch)}`, h('span', { 'aria-hidden': 'true' }, ' ×'))));
    };
    draw();
    return box;
  }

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
        const now = x.current ? `Now: “${x.current.title.slice(0, 40)}”, ${x.current.stepText}.` : x.offline ? 'No internet: it carries on by itself when it\'s back.' : x.paused ? `Paused ${x.pausedMins} min (${x.pausedBy === 'youtube' ? 'YouTube asked us to slow down' : 'several videos in a row failed'}).` : x.limitReached ? 'Today\'s limit is reached: more tomorrow.' : x.queued ? 'Next one starting…' : 'Idle.';
        line.textContent = `${have} (${library} in the library; made on this PC${x.avgSecs ? `, about ${x.avgSecs} s each` : ''}). ${now}${x.queued ? ` ${x.queued} in line.` : ''}`;
        if (x.lastError) line.append(h('br'), h('span.muted', `Last problem: ${x.lastError.replace(/^ERROR:\s*/, '').slice(0, 140)} (details in ${x.log}).`));
      } else line.textContent = x ? `${made} videos have subtitles. Making more is off on this server: ${x.reason || 'start it with npm run dev'}.`
        : `${made} videos have subtitles. New ones are made on your PC (npm run dev) and arrive here when it sends them.`;
    };
    draw();
    const timer = setInterval(() => { if (!document.hidden && line.isConnected) draw(); else if (!line.isConnected) clearInterval(timer); }, 5000);
    return h('div.set-row.col', h('div.set-text', h('b', 'Subtitles'), h('small', 'Only videos with ShuaShua\'s own tap-able subtitles (speech recognition + translation, made on your PC) are in the feed.')), line, h('div.row.wrap', btn));
  }

  /** The last send, and whether it really arrived on the site. */
  function sentLine(x) {
    if (!x) return '';
    if (x.live === 'failed') return `⚠️ Your site did not update: ${x.why}.`;
    if (x.ok === null) return x.live === 'live' ? '✓ Your site is up to date.' : '';
    const when = niceTime(x.at);
    if (!x.ok) return `Last try, ${when}: ${x.detail}`;
    if (x.nothing) return `Checked ${when}: nothing new to send.`;
    return { live: `✓ On your site: ${x.detail} (${when})`, building: `${x.detail} (${when}). The site is updating, usually a minute or two…`, unknown: `${x.detail} (${when}). Not confirmed on the site yet.` }[x.live] || x.detail;
  }

  /** On the PC: the site your phone uses (with a QR code), and sending new subtitles to it. */
  function phonePanel() {
    const box = fold('phone', '📱 Your phone');
    box.hidden = true;
    deployInfo().then(async (d) => {
      if (!d) return; // not served by npm run dev (e.g. you're on the phone already)
      box.hidden = false;
      if (!d.remote || !d.site) {
        box.open = true;
        box.append(h('p.small', 'Put ShuaShua online (free, GitHub Pages) to use it on your phone anywhere, no shared Wi-Fi needed. In a terminal, in the shuashua folder:'),
          h('pre.cmd', 'npm run deploy'), h('p.muted.small', 'It walks you through it (about 2 minutes). After that, new subtitles are sent to the site by themselves.'));
        return;
      }
      const qr = h('div.qr', { 'aria-hidden': 'true' });
      const status = h('p.muted.small', { 'aria-live': 'polite' }, sentLine(d.lastPublish));
      const send = h('button.btn', { onclick: async () => {
        send.disabled = true;
        status.textContent = 'Sending…';
        const r = await publishSubs();
        await serverStatus();
        status.textContent = r ? sentLine(subsServer()?.sent) || r.detail || '' : 'Couldn\'t reach the server';
        send.disabled = false;
      } }, '📤 Send new subtitles now');
      const timer = setInterval(() => { if (!status.isConnected) clearInterval(timer); else if (!send.disabled && subsServer()?.sent) { const line = sentLine(subsServer().sent); if (line !== status.textContent) status.textContent = line; } }, 5000);
      const auto = h('label.switch', h('input', { type: 'checkbox', checked: d.autoPublish, 'aria-label': 'Send new subtitles to my phone automatically', onchange: (e) => setServerConfig({ autoPublish: e.target.checked }) }), h('span'));
      box.append(
        h('p.small', 'Open this on your phone (works anywhere, installable):'),
        h('div.phone-site', qr, h('div', h('a.site-link', { href: d.site, target: '_blank', rel: 'noopener' }, d.site),
          h('p.muted.small', 'iPhone: Share → Add to Home Screen. Android: menu → Install app. Each device has its own progress: Export on one and Import on the other combines them (Your data, below).'))),
        row('Send new subtitles to my phone automatically', 'Every few new videos, this PC sends them to your GitHub repo and checks that the site has them', auto),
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

  const incoming = importPart();
  root.replaceChildren(h('div.page.settings',
    h('header.page-head', h('h1', 'Settings')),
    healthPanel(),
    h('section.panel', h('h2', 'Learning'),
      row('Daily goal', 'Minutes per day', seg(st.profile, 'dailyGoalMin', [[5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30']])),
      row('Challenge', 'How many new words per clip', seg(s, 'challenge', [['chill', 'Chill'], ['balanced', 'Balanced'], ['stretch', 'Stretch']], true)),
      row('Estimated level', `HSK ${st.profile.level.toFixed(1)}, adjusts automatically`, h('div.row',
        h('button.btn.small', { onclick: () => { st.profile.level = Math.max(1, st.profile.level - 0.5); changed(true); render(); } }, '− easier'),
        h('button.btn.small', { onclick: () => { st.profile.level = Math.min(4.5, st.profile.level + 0.5); changed(true); render(); } }, '+ harder'))),
      row('Speaking cards', 'Shadowing practice in the feed', toggle(s, 'speaking', true)),
      row('Reviews while you watch', 'A word you\'re learning that goes past in a video\'s subtitles and you read without tapping counts as a quick review; tapping it counts as a slip', toggle(s, 'wildReviews'))),
    h('section.panel', h('h2', 'Subtitles & display'),
      lookPanel(),
      row('Tone colors', '1 red · 2 green · 3 blue · 4 purple', toggle(s, 'toneColors', 'redraw')),
      row('Text size', '', font),
      row('Theme', '', seg(s, 'theme', [['auto', 'Auto'], ['dark', 'Dark'], ['light', 'Light']]))),
    h('section.panel', h('h2', 'Sound'),
      row('Videos start with sound', 'Tap 🔇 on any video to mute', toggle(s, 'sound')),
      row('Auto-play narration', 'Read each clip aloud when it scrolls in', toggle(s, 'autoplay')),
      row('Speed', 'How fast lessons are read', h('div.row', rate, rateOut)),
      h('details.set-more', h('summary', 'Voice and offline audio'),
        row('Device voice', voiceInfo, voiceSel),
        row('Test', '', h('button.btn', { onclick: () => app.tts.speak('你好！今天我们学什么？', { code: 'n', rate: s.rate, voiceURI: s.voiceURI }) }, icon('sound'), ' Play sample')),
        row('Save all audio for offline', 'Every lesson recording on this device (about 30 MB), so narration works with no connection. Updates keep it', saveAudioBtn))),
    h('section.panel', h('h2', 'Feed'),
      row('Feed style', 'Scroll = TikTok-like: videos back to back, a quick learning card every few swipes', seg(s, 'feedStyle', [['scroll', '📱 Scroll'], ['mix', '⚖️ Mix'], ['study', '📚 Study']], true)),
      row('Videos in the feed', 'Scroll style: Lots = a learning card every 5–8 videos · Some = every 3–5 · Few = every 1–3', seg(s, 'videoMix', [['off', 'Off'], ['low', 'Few'], ['medium', 'Some'], ['high', 'Lots']], true)),
      row('English clips + 中文字幕', 'English videos on your interests, with ShuaShua\'s own Chinese subtitles: natural, simple Mandarin at your level, tap-able, with pinyin', toggle(s, 'englishClips', true)),
      row('Mandarin-spoken videos', `How much of what your PC makes next is spoken in Mandarin; the rest is English with Chinese subtitles. As learned = starts at a third and follows what you enjoy (now ${Math.round(100 * learnedZhShare(st))}%)`,
        seg(s, 'zhShare', [['auto', 'As learned'], ['some', 'Some'], ['third', 'A third'], ['half', 'Half']])),
      subsPanel(),
      row('Brain breaks', 'Fun, mostly-English videos about Chinese', toggle(s, 'edutainment', true)),
      h('div.set-row.col', h('div.set-text', h('b', 'Interests'), h('small', 'Tap to cycle: ★ love it → ½ sometimes → rarely')), interestBox),
      mutedPanel(),
      h('p.muted.small', app.videosUpdated ? `Video library: ${app.videoSupply().library} videos, updated ${new Date(app.videosUpdated).toLocaleDateString()}.` : 'Video library not loaded (offline?).')),
    phonePanel(),
    fold('data', '💾 Your data',
      h('p.small', 'Your progress lives only in this browser. To use it on your phone and your PC, export on one and import on the other: the two are combined.'),
      h('div.row.wrap', h('button.btn', { onclick: () => exportProgress(app.store) }, '⬇️ Export progress'), incoming.button, incoming.pick),
      incoming.box,
      storageLine(),
      copiesPart(),
      h('div.row.wrap.set-end',
        h('button.btn', { onclick: async () => { if (await app.store.undoReset().catch(() => false)) { toast('✓ Restored'); reloadSoon(); } else toast('Nothing to restore'); } }, '↩️ Undo reset or import'),
        h('button.btn.ghost.danger', { onclick: resetAll }, 'Reset everything'))),
    fold('reset', '🔀 Refresh & reset',
      h('p.muted.small', 'Also on the ↻ button at the top of the feed. Everything except "Fresh feed" can be undone under Your data.'),
      h('div.row.wrap',
        h('button.btn', { onclick: () => app.resetFeed('fresh') }, '🔀 Fresh feed'),
        h('button.btn', { onclick: () => resetPart('algorithm', 'Forget what you\'ve seen and liked/skipped? Your words and interests stay.') }, '🧹 Reset the algorithm'),
        h('button.btn', { onclick: () => resetPart('setup', 'Pick your level and interests again? Your words stay.') }, '🎯 Redo setup'))),
    fold('help', '❓ Help',
      h('details', h('summary', 'No Chinese voice?'),
        h('ul',
          h('li', h('b', 'Windows: '), 'Settings → Time & language → Language → Add a language → Chinese (Simplified, China) → tick "Text-to-speech". Microsoft Edge also has free natural "Xiaoxiao" voices built in. Try opening ShuaShua in Edge.'),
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
        h('p', 'No account, no tracking, no server: your words, history and settings live in this browser\'s storage. Videos load from YouTube/Instagram. Speech recognition (the 🎤 check) uses your browser\'s built-in recognizer, which in Chrome/Edge is processed in their cloud; recording-only mode and the tone curve stay on your device.'))),
    h('p.muted.small.version', `刷刷 ShuaShua · version ${app.version || '?'} · vocabulary based on HSK 2.0 levels 1–3 · built for one learner, no paywall.`)));
  if (linked) setTimeout(() => document.getElementById(`set-${linked}`)?.scrollIntoView(), 30); // (after the page has been put at its top)

  function render() { renderSettings(app, root); }
}
