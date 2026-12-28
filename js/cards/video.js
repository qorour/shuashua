// YouTube videos/Shorts (and Instagram reels you add), TikTok-style: full screen, swipe anywhere,
// tap to pause, double-tap to like, a thin progress bar you can tap to seek.
//
// Every library video in the feed carries ShuaShua's own subtitles (made on your PC: speech
// recognition + translation): tap-able hanzi + pinyin lines synced to the video. Tap a word for its
// meaning (the video pauses and carries on when you close the sheet), tap the line around it to
// hear it again, 🐢 slows the video down. YouTube's own captions are kept off. A long line is shown in
// parts (js/subs.js). The follow-along list of all lines (js/transcript.js) and the word sheet play
// lines through the card: card.playLine, card.playFrom, card.momentAt and friends at the bottom.
//
// Long videos only have subtitles for their "best bit" (a window of about a minute): that is all
// the card plays, on a loop, like a Short.
import { h, icon, toast } from '../ui.js';
import {
  loadYT, ytThumb, watchUrl, clipWindow, playFraction, windowTime, seekWithin, windowEdge, expectedMs, isPermanentError, brokenEntry,
} from '../youtube.js';
import { renderLine, renderEnglish } from '../render.js';
import { shell, standardRail, railButton, afterSheetCloses } from './base.js';
import { openWordSearch } from '../wordsheet.js';
import { lineOf } from '../stars.js';
import { SLOW } from '../tts.js';
import { loadSubs, splitCues, subsInfo, hasSubs as hasUsableSubs } from '../subs.js';

const ERRORS = {
  2: 'This video link looks broken.', 5: 'This video can\'t play in this browser.', 100: 'This video was removed or made private.',
  101: 'The creator doesn\'t allow this video to play inside other apps.', 150: 'The creator doesn\'t allow this video to play inside other apps.',
  153: 'YouTube needs this page to be served over http(s). Open it via the local server or your deployed URL.',
};
/**
 * 🐢 The speed YouTube will really play that is closest to SLOW. It only plays some speeds (usually 0.25, 0.5, 0.75 …)
 * and turns any other into the nearest one towards 1×, so 0.6 asked plainly would come back as 0.75. If SLOW itself
 * isn't offered, the nearest slower one is used (it's meant to be slower), else the slowest below 1×.
 */
export function slowRate(available) {
  const below = (available || []).filter((r) => r > 0 && r < 1);
  if (!below.length || below.includes(SLOW)) return SLOW;
  const slower = below.filter((r) => r <= SLOW);
  return slower.length ? Math.max(...slower) : Math.min(...below);
}
const fmtRate = (r) => `${Math.round(r * 100) / 100}×`;
const PS = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 }; // YouTube's player states
const SUBS_WAIT_MS = 12000; // give up waiting for a subtitle file after this long
const PIN_MS = 900; // after jumping to a line, show it at once, not the end of the one before it
const FREEZE_MAX_MS = 4000; // a finger on the subtitles freezes the line, never for longer than this
/** Start a little before a line. Where a long line was cut in parts the time is an estimate, so allow more there. */
const leadIn = (c) => (c.part ? 0.4 : 0.15);
const leadOut = (c) => (c.part < c.parts - 1 ? 0.5 : 0.2);
let subsSwaps = 0; // cards swapped out because their subtitles would not load (capped, so being offline cannot loop)

export function videoCard(app, spec) {
  const v = spec.video;
  if (v.custom && v.subs?.length) v.subs = splitCues(v.subs); // subtitles you pasted yourself
  const isIG = v.platform === 'ig';
  const kind = v.channel?.kind;
  const vertical = Boolean(v.short || isIG);
  const hasSubs = Boolean(v.subs?.length || (!isIG && v.vid && hasUsableSubs(v)));
  const zhAudio = v.subInfo?.l === 'zh' || (!v.subInfo && kind !== 'english');
  const label = isIG ? '📸 Reel' : hasSubs ? '✨ 中文 + pinyin' : v.short ? '📱 Short' : '📺 Video';
  const showLevel = !['edutainment', 'english'].includes(kind) && v.level;
  const { el, body, card } = shell(app, spec, { label, level: showLevel ? v.level : null, topics: v.topics });
  el.classList.add(vertical ? 'v-vertical' : 'v-wide');
  if (isIG) el.classList.add('v-ig');
  // Ambient backdrop: the thumbnail, blurred (what TikTok does around landscape videos).
  if (!isIG && v.vid) el.querySelector('.card-bg').append(h('img.vback', { src: ytThumb(v.vid), alt: '', loading: 'lazy', referrerpolicy: 'strict-origin-when-cross-origin' }));

  const igUrl = isIG ? `https://www.instagram.com/${v.kind === 'p' ? 'p' : 'reel'}/${v.code}/` : null;
  const frame = h('div.vframe', { class: vertical ? 'vertical' : 'wide' });
  const vbox = h('div.vbox');
  frame.append(vbox);
  const slot = h('div.vslot');
  const poster = isIG
    ? h('button.vposter.ig', { 'aria-label': 'Play reel', onclick: (e) => { e.stopPropagation(); loadIG(); } }, h('span.big-emoji', '📸'), h('span', 'Instagram reel'))
    : h('div.vposter', { 'aria-hidden': 'true' },
      h('img', { src: ytThumb(v.vid), alt: '', loading: 'lazy', referrerpolicy: 'strict-origin-when-cross-origin' }),
      h('span.vspin'));
  vbox.append(slot, poster);
  // Taps land here, not in YouTube's player: a swipe anywhere moves the feed, a tap pauses, a
  // double-tap likes (handled by the feed).
  const prog = isIG ? null : h('div.vprog.no-tap', { 'aria-hidden': 'true' }, h('span'));
  if (!isIG) vbox.append(h('div.vshield', { role: 'button', 'aria-label': 'Pause or play the video' }), h('div.vpaused', { 'aria-hidden': 'true' }, icon('play')), prog);
  // Instagram's player takes taps itself, so the card keeps a strip of its own below it: always
  // a way to swipe on, and a link out if the embed is blocked.
  if (isIG) vbox.append(h('a.vig-link.no-tap', { href: igUrl, target: '_blank', rel: 'noopener' }, 'Open in Instagram ', icon('ext')));

  const subsBox = hasSubs ? h('div.vsubs.no-tap', { class: vertical ? 'over' : 'under', 'aria-live': 'off', title: 'Tap a word for its meaning · tap the line to hear it again' }) : null;
  if (subsBox && vertical) vbox.append(subsBox);
  const drawTranscript = () => transcriptBox?.replaceChildren(...v.transcript.map((l) => h('div.vt-line', renderLine(l.tokens, app, { pinyin: app.state.settings.vidPinyin || 'all' }).el, l.en ? renderEnglish(l.en, app) : null)));
  const transcriptBox = v.transcript?.length ? h('div.vtranscript') : null;
  drawTranscript();
  const ch = v.channel || {};
  const badge = hasSubs ? h('span.badge.subs-badge', 'Tap any word') : null;
  const bestChip = isIG ? null : h('span.badge.best-badge', { hidden: !clipWindow(v), title: 'Only the best part of this longer video plays, on a loop' }, '✂️ Best bit');
  const info = h('div.vinfo',
    h('div.vch', h('b', ch.name || (isIG ? 'Instagram' : 'YouTube')), badge, bestChip),
    h('div.vtitle', v.title));
  body.append(...[frame, vertical ? null : subsBox, transcriptBox, info].filter(Boolean));

  let player = null;
  let ready = false;
  let wantPlay = false;
  let held = false; // paused by us for a word sheet; carries on when it closes
  let hearing = 0; // playing one line while a word sheet is open ("Hear it in the video"): pause again at this time (s)
  let creating = false;
  let epoch = 0; // bumped by destroy(), so a player that was still loading for a destroyed card is dropped
  let pollTimer = null;
  let settleTimer = null;
  let autoplayTimer = null;
  let failed = false;
  let failInfo = null; // { code, permanent } while the "can't play" panel shows
  let failPanel = null;
  let lastCue = -1;
  let cueIdx = -1; // the line on screen
  let pin = null; // { i, until }: the line just jumped to, shown from the first moment
  let frozenAt = 0; // a finger is on the subtitles since then: the line stays put
  let duration = v.dur || 0;
  let lastT = 0;
  let loops = 0;
  let loopedAt = 0;
  let slow = false;
  card.seenWords = new Set(); // subtitle words that were on screen (for the knowledge model)
  card.seenLines = []; // subtitle lines shown (for the follow-up quiz)

  // The part of the video to play: the best bit of a long video, or null for all of it.
  const curWin = () => clipWindow(v, duration);
  /** The window became known or changed (subtitles loaded, real length learned): update what depends on it. */
  function applyWindow() {
    const w = curWin();
    if (bestChip) bestChip.hidden = !w;
    card.expected = expectedMs(v, duration);
  }
  /** Seek, never out of the window. */
  function seek(t) {
    if (!ready) return;
    player.seekTo(seekWithin(t, curWin()), true);
    lastCue = -2;
    pin = null;
  }
  /** Jump to line i, and show it right away. */
  function seekLine(i) {
    const c = v.subs[i];
    seek(c.start - leadIn(c));
    pin = { i, until: Date.now() + PIN_MS };
    tickSubs();
  }
  /** End of the best bit: round again, like a Short. Looping back is a strong "I liked this". */
  function loopWindow(w) {
    loops++;
    loopedAt = Date.now();
    card.signals.completed = true;
    card.signals.replays = loops;
    lastT = w[0];
    seek(w[0]);
    player.playVideo();
  }

  // ── subtitles ───────────────────────────────────────────────────────────
  // 'loading' → 'ok', or 'failed' (nothing came back): then the card says so and tries again when it
  // is warmed up, shown, you tap the button, or the connection returns.
  let subsLoad = v.subs?.length ? 'ok' : 'idle';
  let subsTries = 0;
  let subsAttempt = 0;
  let subsArrived = null;
  /** Resolves with the subtitle lines once they are here (null for a card that never has any). */
  card.subsReady = new Promise((r) => { subsArrived = r; });
  if (!hasSubs || v.subs?.length) subsArrived(v.subs || null);
  const onScreen = () => wantPlay || app.feed?.current === card;
  const setBadge = (text) => { if (badge) badge.textContent = text; };

  function loadCardSubs() {
    if (!hasSubs || v.subs || subsLoad === 'loading') return;
    subsLoad = 'loading';
    subsTries++;
    const mine = ++subsAttempt;
    setBadge('Tap any word');
    subsBox.replaceChildren(h('span.vsubs-wait', '字幕…'));
    const giveUp = setTimeout(() => { if (mine === subsAttempt && subsLoad === 'loading') subsFailed(); }, SUBS_WAIT_MS);
    // From the second try on, ask for a fresh copy (a failed answer may have been remembered).
    Promise.resolve(loadSubs(v.vid, subsTries > 1 ? { fresh: true } : undefined)).catch(() => null).then((cues) => {
      clearTimeout(giveUp);
      if (v.subs) { subsLoad = 'ok'; subsArrived(v.subs); return; } // another card with this video got them first
      if (cues?.length) {
        v.subs = cues;
        v.subInfo = subsInfo(v.vid) || v.subInfo;
        if (!clipWindow(v) && cues.win) v.win = cues.win;
        subsLoad = 'ok';
        setBadge('Tap any word');
        applyWindow();
        lastCue = -2;
        tickSubs();
        subsArrived(cues);
      } else if (mine === subsAttempt && subsLoad === 'loading') subsFailed();
    });
  }

  function subsFailed() {
    subsLoad = 'failed';
    setBadge('Subtitles unavailable');
    if (onScreen()) {
      subsBox.replaceChildren(h('button.vsubs-retry', { type: 'button', onclick: (e) => { e.stopPropagation(); loadCardSubs(); } }, '↻ Subtitles didn\'t load. Tap to try again'));
    } else {
      subsBox.replaceChildren();
      // Still ahead of you and the second try failed too: swap it for another video (one blip is not enough).
      if (subsTries >= 2 && subsSwaps < 3 && app.feed && !wantPlay) { subsSwaps++; app.feed.replace(card); }
    }
    card.onSubsFail?.(); // the list of all lines is waiting too (js/transcript.js)
  }
  const retrySubs = () => { if (subsLoad === 'failed') loadCardSubs(); };
  card.subsFailed = () => subsLoad === 'failed';
  card.retrySubs = retrySubs;
  loadCardSubs();

  function hideYouTubeCaptions() {
    try { player.unloadModule?.('captions'); } catch { /* not loaded */ }
  }

  function tickSubs() {
    if (!subsBox || !v.subs?.length) return;
    if (frozenAt && Date.now() - frozenAt < FREEZE_MAX_MS) return; // you're pressing a word: don't take it away
    if (!player?.getCurrentTime) { if (lastCue === -2) { lastCue = -1; subsBox.replaceChildren(); } return; }
    const t = player.getCurrentTime();
    let i = v.subs.findIndex((c) => t >= c.start && t < c.end);
    // Keep the last line up through short pauses instead of flickering empty.
    if (i < 0) { const j = v.subs.findLastIndex((c) => c.start <= t); if (j >= 0 && t - v.subs[j].end < 1.5) i = j; }
    if (pin && Date.now() < pin.until) i = pin.i; else pin = null;
    if (i === lastCue) return;
    lastCue = i;
    if (i < 0) { subsBox.replaceChildren(); return; }
    cueIdx = i;
    const c = v.subs[i];
    // Pinyin over every word by default (Settings → Pinyin on videos), and the English line (on English videos
    // that's what they're saying) unless it's switched off (the EN button on the video, or Settings).
    const s = app.state.settings;
    const enMode = s.vidEnglish || 'show';
    const showEn = c.en && enMode !== 'off';
    subsBox.replaceChildren(renderLine(c.tokens, app, { pinyin: s.vidPinyin || 'all' }).el, ...(showEn ? [renderEnglish(c.en, { state: { settings: { ...s, english: enMode } } })] : []));
    if (!card.seenLines.includes(c)) {
      card.seenLines.push(c);
      for (const tok of c.tokens) if (tok.t === 'w' && !tok.name) card.seenWords.add(tok.zh);
    }
    card.onLine?.(i);
  }

  /** Back to the start of the line on screen (or the previous one) and play it again. */
  function replayLine(step = 0) {
    if (!ready || !v.subs?.length) return;
    card.playFrom(Math.max(0, Math.min(v.subs.length - 1, (cueIdx < 0 ? 0 : cueIdx) + step)));
  }

  /** Progress bar, loops of a Short (a strong "I liked this"), completion, subtitles. */
  function watchTick() {
    if (!ready || !player?.getCurrentTime) return;
    const t = player.getCurrentTime() || 0;
    // "Hear it in the video" played its line: pause again, the word sheet is still open.
    if (hearing && t >= hearing) { hearing = 0; if (held) { try { player.pauseVideo(); } catch { /* gone */ } el.classList.add('v-paused'); } }
    const d = duration || player.getDuration?.() || 0;
    const w = curWin();
    if (w) {
      // Only the best bit plays: at its end go back to its start (a loop), and never wander outside it.
      if (wantPlay && !held && player.getPlayerState?.() === PS.PLAYING && Date.now() - loopedAt > 1000) {
        const edge = windowEdge(t, w);
        if (edge === 'end') { loopWindow(w); return; }
        if (edge === 'before') { seek(w[0]); return; }
      }
      if (wantPlay && t >= w[1] - 1) card.signals.completed = true;
    } else if (d && wantPlay) {
      if (lastT > d - 2.5 && t < lastT - 2) { loops++; card.signals.completed = true; card.signals.replays = loops; }
      if (t >= d - 1) card.signals.completed = true;
    }
    if (prog && (w || d)) prog.firstChild.style.transform = `scaleX(${playFraction(t, w, d).toFixed(4)})`;
    lastT = t;
    tickSubs();
  }

  // ── when it can't play ───────────────────────────────────────────────────
  // `code` is YouTube's error number, or 'load' when YouTube itself could not be reached. Removed or
  // embedding-blocked videos (permanent) are dropped for good; anything else (a network blip) is
  // remembered for a day at most, and the card offers "Try again".
  const forgetLoadFailures = () => {
    let any = false;
    for (const [id, b] of Object.entries(app.state.broken || {})) if (b?.code === 'load') { delete app.state.broken[id]; any = true; }
    if (any) app.store.saveSoon();
  };

  function tearDownPlayer() {
    clearInterval(pollTimer);
    try { player?.destroy?.(); } catch { /* already gone */ }
    player = null;
    ready = false;
  }

  const fail = (why, code = 'load') => {
    if (failed) return;
    const permanent = isPermanentError(code);
    failed = true;
    failInfo = { code, permanent };
    card.signals.autoSkipped = true; // swiping past a video that would not play is not "I don't like it"
    tearDownPlayer();
    clearTimeout(autoplayTimer);
    slot.replaceChildren();
    poster.hidden = true;
    if (muteBtn) muteBtn.hidden = true;
    showPill(false);
    failPanel = h('div.vfail', { role: 'status' },
      h('div.big-emoji', '🙈'),
      h('p', why),
      permanent ? null : h('button.btn.primary', { type: 'button', onclick: (e) => { e.stopPropagation(); retry(); } }, '↻ Try again'),
      h('a.btn', { href: isIG ? igUrl : watchUrl(v), target: '_blank', rel: 'noopener' }, 'Watch there ', icon('ext')));
    vbox.append(failPanel);
    // Error 153 is about how the page was opened, not this video: never mark the video broken for it.
    if (!isIG && v.vid && code !== 153) { app.state.broken[v.vid] = brokenEntry(code); app.store.saveSoon(); }
    // Still ahead of you and gone for good: swap it for another video (a passing failure is retried when you get there).
    if (permanent && !wantPlay && !isIG && app.feed?.current !== card) app.feed?.replace(card);
  };

  /** "Try again" (also when the connection comes back, and when you reach the card again). */
  function retry() {
    if (!failed || failInfo?.permanent) return;
    failed = false;
    failInfo = null;
    failPanel?.remove();
    failPanel = null;
    card.signals.autoSkipped = false;
    if (v.vid && app.state.broken[v.vid]) { delete app.state.broken[v.vid]; app.store.saveSoon(); }
    poster.hidden = false;
    if (muteBtn) muteBtn.hidden = false;
    drawMute();
    if (wantPlay) start();
  }
  const onOnline = () => {
    forgetLoadFailures();
    if (wantPlay) { retry(); retrySubs(); }
  };

  // ── sound ───────────────────────────────────────────────────────────────
  const soundOn = () => app.state.settings.sound !== false;
  const setSound = (on) => {
    app.state.settings.sound = on;
    app.store.saveSoon();
    app.bus.dispatchEvent(new CustomEvent('sound-changed'));
  };
  // TikTok-style mute toggle on the video itself (top-right corner).
  const muteBtn = isIG ? null : h('button.vmute', { 'aria-label': 'Mute', onclick: (e) => { e.stopPropagation(); setSound(!(soundOn() && !player?.isMuted?.())); } });
  // Shown when the browser refused to start with sound: one tap fixes it.
  const soundPill = isIG ? null : h('button.vsound-pill', { hidden: true, onclick: (e) => { e.stopPropagation(); setSound(true); } }, '🔇 Tap for sound');
  if (muteBtn) vbox.append(muteBtn, soundPill);
  /** Show or hide the pill; while it shows, the subtitles sit above it instead of under it. */
  const showPill = (on) => {
    if (!soundPill) return;
    soundPill.hidden = !on;
    vbox.classList.toggle('has-pill', on);
  };
  const drawMute = () => {
    if (!muteBtn) return;
    const audible = soundOn() && !(ready && player?.isMuted?.());
    muteBtn.replaceChildren(icon(audible ? 'sound' : 'mute'));
    muteBtn.classList.toggle('off', !audible);
    muteBtn.setAttribute('aria-pressed', String(!audible)); // "Mute, toggle button, pressed" = muted
  };
  let unmuteAt = 0;
  let soundBlocked = false; // the browser refused sound until there's a tap inside the player
  /** Turn the sound on; where the browser may refuse (iPhone), check a moment later that it stuck. */
  const tryUnmute = () => {
    unmuteAt = Date.now();
    player.unMute();
    player.setVolume?.(100);
    showPill(false);
    if (soundBlocked) {
      setTimeout(() => {
        if (soundBlocked && wantPlay && player?.getPlayerState?.() === PS.PLAYING && !player.isMuted()) { soundBlocked = false; el.classList.remove('v-needs-tap'); }
      }, 1600);
    }
  };
  const syncSound = () => {
    if (player && ready) {
      if (soundOn()) tryUnmute();
      else { player.mute(); soundBlocked = false; showPill(false); el.classList.remove('v-needs-tap'); }
    }
    drawMute();
    setTimeout(drawMute, 300);
  };
  /**
   * Sound blocked (iPhone/Safari only allow it after a tap *inside* the player): let the next tap
   * reach YouTube's player instead of our tap layer. That tap pauses it, and from there it can
   * play with sound.
   */
  const needTap = (refused = false) => {
    soundBlocked = true;
    showPill(true);
    soundPill.textContent = refused ? '🔇 Tap the video for sound' : '🔇 Tap for sound';
    el.classList.add('v-needs-tap');
  };
  drawMute();
  // Cards ahead of you get destroy()ed to free memory and can come back, so (re)subscribe on start.
  let subscribed = false;
  const subscribe = () => {
    if (subscribed) return;
    app.bus.addEventListener('sound-changed', syncSound);
    window.addEventListener('online', onOnline);
    subscribed = true;
  };
  subscribe();

  // ── player ──────────────────────────────────────────────────────────────
  /** Create the YouTube player. While the card is only "next in line" it loads paused. */
  async function ensurePlayer() {
    if (player || creating || failed || isIG) return;
    creating = true;
    const mine = epoch;
    let YT;
    try { YT = await loadYT(); } catch (err) { creating = false; if (wantPlay) fail(`${err.message}. Check your connection.`, 'load'); return; }
    creating = false;
    forgetLoadFailures(); // YouTube answered: the connection is fine, so earlier "could not load" marks no longer apply
    if (mine !== epoch) { if (wantPlay) ensurePlayer(); return; } // the card was destroyed (and maybe shown again) meanwhile
    if (player || failed) return;
    const mount = h('div');
    slot.replaceChildren(mount);
    const w = curWin();
    player = new YT.Player(mount, {
      videoId: v.vid,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: wantPlay && !held ? 1 : 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, iv_load_policy: 3, cc_load_policy: 0, hl: 'zh-CN',
        mute: soundOn() ? 0 : 1, origin: location.origin,
        // The best bit of a long video plays between start and end; a Short loops by itself.
        start: w ? Math.floor(w[0]) : v.start || 0,
        ...(w ? { end: Math.ceil(w[1]) } : v.short ? { loop: 1, playlist: v.vid } : {}),
      },
      events: {
        onReady: () => {
          ready = true;
          hideYouTubeCaptions();
          if (slow) player.setPlaybackRate?.(slowRate(player.getAvailablePlaybackRates?.()));
          if (wantPlay) syncSound();
          if (wantPlay && !held) { player.playVideo(); checkAutoplay(); }
          drawMute();
          clearInterval(pollTimer);
          pollTimer = setInterval(watchTick, 200);
        },
        // Ours are on screen: if YouTube turns its own captions on (viewer preferences), turn them off.
        onApiChange: () => { try { if ((player.getOptions?.() || []).includes('captions')) hideYouTubeCaptions(); } catch { /* gone */ } },
        onStateChange: (e) => {
          if (e.data === PS.ENDED) {
            card.signals.completed = true;
            const win = curWin();
            if (win) { if (wantPlay) loopWindow(win); } // the end of the best bit is like the end of a Short
            // Longer videos don't loop: on to the next card.
            else if (!v.short && wantPlay) setTimeout(() => { if (wantPlay && app.feed?.current === card) app.feed.next(); }, 900);
          }
          if (e.data === PS.PAUSED && held) return; // we paused it ourselves, for a word sheet
          if (e.data === PS.PAUSED && wantPlay && soundBlocked && soundOn()) {
            if (Date.now() - unmuteAt < 1500) { player.mute(); player.playVideo(); needTap(true); } // unmuting was refused: play on, muted
            else { tryUnmute(); player.playVideo(); } // that was a tap inside the player: now sound can start
            return;
          }
          if (e.data !== PS.PLAYING) return;
          if (held) {
            // Playing one line for the open word sheet: let it.
            if (hearing) { el.classList.remove('v-paused'); return; }
            // It started while a sheet is still open: hold it. Otherwise this was a tap inside the player: carry on.
            if (document.querySelector('.sheet-back')) { player.pauseVideo(); return; }
            held = false;
            el.classList.remove('v-paused');
            if (soundBlocked && soundOn()) tryUnmute();
          }
          if (!wantPlay) { player.pauseVideo(); return; } // warming up: it only needed to start loading
          poster.hidden = true;
          el.classList.remove('v-paused');
          // Chips fade once it's playing, so the video has the screen to itself.
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => { if (wantPlay) el.classList.add('v-settled'); }, 3500);
          const d = player.getDuration?.() || 0;
          if (d > 0 && !duration) {
            duration = d;
            v.dur = Math.round(d);
            applyWindow();
          }
        },
        onError: (e) => fail(ERRORS[e.data] || 'This video could not be played.', e.data),
      },
    });
  }

  /**
   * Browsers can refuse to start a video with sound (no tap on the page yet). YouTube then either
   * stalls or plays muted: either way, keep it playing muted and offer one-tap sound. Runs every
   * time the card starts, including for a player that was warmed up while still off screen.
   */
  function checkAutoplay() {
    clearTimeout(autoplayTimer);
    autoplayTimer = setTimeout(() => {
      if (!wantPlay || held || !player?.getPlayerState) return;
      const s = player.getPlayerState();
      const stalled = s !== PS.PLAYING && s !== PS.BUFFERING;
      if (stalled) { player.mute(); player.playVideo(); }
      if (soundOn() && (stalled || player.isMuted())) needTap();
      drawMute();
    }, 1600);
  }

  async function start() {
    wantPlay = true;
    if (failed) { if (!failInfo?.permanent) retry(); return; } // a passing failure: try again
    held = false;
    hearing = 0;
    el.classList.remove('v-paused');
    subscribe();
    if (isIG) return; // a reel starts when you tap its poster (see loadIG)
    if (player) {
      if (ready) {
        syncSound();
        player.playVideo();
        checkAutoplay();
        if (player.getPlayerState?.() === PS.PLAYING) poster.hidden = true;
      }
      return;
    }
    await ensurePlayer();
  }

  /** Instagram's own player goes in only when you tap the poster, so until then the whole card swipes. */
  function loadIG() {
    if (slot.firstChild) return;
    slot.append(h('iframe', { src: `${igUrl}embed/`, title: 'Instagram reel', allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: true, loading: 'lazy' }));
    poster.hidden = true;
  }

  /** Pause for a sheet; true if it did. A video still loading waits too, and starts when the sheet closes. */
  function hold() {
    if (!wantPlay || isIG) return false;
    held = true;
    hearing = 0;
    if (!ready) return true;
    try { player.pauseVideo(); } catch { /* gone */ }
    el.classList.add('v-paused');
    el.classList.remove('v-settled');
    return true;
  }
  const holdForSheet = () => { if (hold()) afterSheetCloses(() => card.resumeAfterSheet()); };

  // Subtitles: a word → its meaning (the video pauses while the sheet is open); the line → hear it again.
  subsBox?.addEventListener('click', (e) => {
    if (e.target.closest('.w')) { holdForSheet(); return; } // the feed opens the word sheet
    if (e.target.closest('.en-line')) return;
    e.stopPropagation();
    replayLine(0);
  });
  // Tap (or drag across) the progress bar to seek.
  prog?.addEventListener('click', (e) => {
    e.stopPropagation();
    const d = duration || player?.getDuration?.() || 0;
    const w = curWin();
    if (!ready || !(d || w)) return;
    const r = prog.getBoundingClientRect();
    seek(windowTime(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), w, d));
  });

  const setSlow = (on) => {
    slow = on;
    slowBtn?.classList.toggle('on', on);
    slowBtn?.setAttribute('aria-pressed', String(on));
    const rate = on ? slowRate(ready ? player.getAvailablePlaybackRates?.() : null) : 1;
    if (ready) player.setPlaybackRate?.(rate);
    if (on) toast(`🐢 Slower (${fmtRate(rate)}). Tap 🐢 again for normal speed`, 1800);
  };

  card.expected = expectedMs(v);
  card.debug = () => ({ player, ready, wantPlay, held, failed, hasSubs, slow, cueIdx, win: curWin(), state: player?.getPlayerState?.(), muted: player?.isMuted?.(), t: player?.getCurrentTime?.() });
  card.activate = () => { retrySubs(); start(); };
  /** Next in line: load the player paused, so the swipe lands on a video that starts instantly. */
  card.warm = () => { retrySubs(); if (!wantPlay) ensurePlayer(); };
  /** Pinyin / English / tone colours changed: redraw the text, leave the video playing. */
  card.refresh = () => {
    lastCue = -2;
    tickSubs();
    drawTranscript();
    syncEn();
  };
  /** The subtitle line with `zh` in it: the one on screen if it has it, else the first. → index or -1. */
  const cueWith = (zh) => {
    if (!v.subs?.length || !zh) return -1;
    const has = (c) => c.tokens.some((t) => t.t === 'w' && t.zh.includes(zh));
    return cueIdx >= 0 && has(v.subs[cueIdx]) ? cueIdx : v.subs.findIndex(has);
  };
  /** Line i as a moment: this video, the line and when it's said, for a ⭐ star to keep. null past either end. */
  card.momentAt = (i) => {
    const c = isIG ? null : v.subs?.[i];
    return c ? { vid: v.vid, start: c.start, end: c.end, line: lineOf(c.tokens), en: c.en || '', title: v.title || '' } : null;
  };
  /** Where you are with `zh` right now (null: no line has it). */
  card.momentFor = (zh) => card.momentAt(cueWith(zh));
  /** The line on screen, or one a few before or after it. */
  card.lineMoment = (offset = 0) => (cueIdx < 0 ? null : card.momentAt(cueIdx + offset));
  /** Which line a moment of this video is (moments kept before long lines were cut: the part it starts in), or -1. */
  card.lineIndex = (m) => {
    if (!m || m.vid !== v.vid || !v.subs?.length) return -1;
    const same = v.subs.findIndex((c) => Math.abs(c.start - m.start) < 0.05);
    return same >= 0 ? same : v.subs.findIndex((c) => m.start >= c.start && m.start < c.end);
  };
  /** Jump to line i and carry on from there. */
  card.playFrom = (i) => {
    if (!ready || !v.subs?.[i]) return;
    hearing = 0;
    seekLine(i);
    if (!wantPlay || held) start(); else player.playVideo();
  };
  /** Play line i (up to the end of line `to`), whatever language it's in, then wait again: a sheet is open. */
  card.playLine = (i, to = i) => {
    if (!ready || !v.subs?.[i] || !v.subs[to]) return;
    held = true; // once the line is over it waits for the sheet, like before
    hearing = v.subs[to].end + leadOut(v.subs[to]);
    seekLine(i);
    try { player.playVideo(); } catch { /* not ready */ }
  };
  /**
   * For the word sheet: a function that plays the line where `zh` is said (the one on screen if it has it), then
   * pauses again, or null when the video isn't in Mandarin (an English video never says the Chinese word).
   */
  card.hearWord = (zh) => {
    const i = zhAudio && !isIG ? cueWith(zh) : -1;
    return i < 0 ? null : () => card.playLine(i);
  };
  /** A finger on the subtitles keeps the line where it is; let go, and it moves on once the tap has been handled. */
  card.holdLine = (on) => {
    if (on) { frozenAt = Date.now(); return; }
    const mine = frozenAt;
    if (mine) setTimeout(() => { if (frozenAt === mine) { frozenAt = 0; tickSubs(); } }, 60);
  };
  /** Pause while a sheet is open (used by the list of all lines, for a tap on one of its words). */
  card.holdForSheet = holdForSheet;
  /** The sheet closed: carry on where it paused (unless you have left the card meanwhile). */
  card.resumeAfterSheet = () => {
    hearing = 0;
    if (!held) return;
    held = false;
    el.classList.remove('v-paused');
    if (wantPlay && ready) { player.playVideo(); checkAutoplay(); }
  };
  card.deactivate = () => {
    wantPlay = false;
    held = false;
    hearing = 0;
    clearTimeout(settleTimer);
    clearTimeout(autoplayTimer);
    try { player?.pauseVideo?.(); } catch { /* not ready */ }
    // Each time the card is shown the autoplay check starts clean (see checkAutoplay).
    soundBlocked = false;
    showPill(false);
    el.classList.remove('v-paused', 'v-settled', 'v-needs-tap');
    if (isIG) { slot.replaceChildren(); poster.hidden = false; }
  };
  card.destroy = () => {
    epoch++;
    wantPlay = false;
    held = false;
    clearTimeout(settleTimer);
    clearTimeout(autoplayTimer);
    app.bus.removeEventListener('sound-changed', syncSound);
    window.removeEventListener('online', onOnline);
    subscribed = false;
    tearDownPlayer();
    slot.replaceChildren();
    if (!failed) poster.hidden = false;
  };
  card.togglePlay = () => {
    if (isIG) return loadIG();
    if (!player || !ready) return start();
    const s = player.getPlayerState();
    if (s === PS.PLAYING || s === PS.BUFFERING) { wantPlay = false; held = false; player.pauseVideo(); el.classList.add('v-paused'); el.classList.remove('v-settled'); } else start();
  };
  card.onKey = (e) => {
    if (e.key === 'ArrowLeft' && ready) { if (v.subs?.length) replayLine(-1); else seek(player.getCurrentTime() - 5); return true; }
    if (e.key === 'ArrowRight' && ready) { if (v.subs?.length) replayLine(1); else seek(player.getCurrentTime() + 5); return true; }
    if (e.key === 'r' && ready) { replayLine(0); return true; }
    if (e.key === 's' && !isIG) { setSlow(!slow); return true; }
    if (e.key === 'm' && muteBtn) { muteBtn.click(); return true; }
    return false;
  };

  const slowBtn = isIG ? null : railButton('turtle', 'Slow', () => setSlow(!slow));
  slowBtn?.setAttribute('aria-pressed', 'false');
  // The English line under the subtitles, on or off (every video; Settings → English on videos has "Tap" too).
  const enBtn = hasSubs ? h('button.rail-btn.en-toggle', { 'aria-label': 'English line', title: 'English line under the subtitles', onclick: (e) => {
    e.stopPropagation();
    const s = app.state.settings;
    s.vidEnglish = (s.vidEnglish || 'show') === 'off' ? 'show' : 'off';
    app.store.saveSoon();
    card.refresh();
    app.bus.dispatchEvent(new Event('look-changed')); // the list of lines, when it's open
    toast(s.vidEnglish === 'off' ? 'English line off. Tap EN to bring it back' : 'English line on', 1600);
  } }, h('span.rail-txt', { 'aria-hidden': 'true' }, 'EN'), h('span.rail-lbl', 'English')) : null;
  const syncEn = () => { const on = (app.state.settings.vidEnglish || 'show') !== 'off'; enBtn?.classList.toggle('on', on); enBtn?.setAttribute('aria-pressed', String(on)); };
  syncEn();
  standardRail(app, card, [
    enBtn,
    slowBtn,
    railButton('book', 'Look up', () => { holdForSheet(); openWordSearch(app); }),
  ].filter(Boolean));
  return card;
}
