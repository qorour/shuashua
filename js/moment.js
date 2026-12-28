// "▶ Hear it in the video": the few seconds of a video where a word was said, in a small YouTube player. Used by
// quiz and review cards (where you met or starred a word) and the word sheet's "where you starred it".
import { h, icon } from './ui.js';
import { loadYT, momentWindow } from './youtube.js';

/**
 * "▶ Hear it in the video": the few seconds of a video where a word was said, in a small YouTube
 * player. Nothing loads until you tap (the player is made then); it pauses when you leave the card,
 * is removed when the card is destroyed, and follows the sound setting. → { el, stop, destroy } or
 * null when the clip is not usable.
 */
export function momentPlayer(app, clip, { label: idle = 'Hear it in the video', again = 'Hear it again' } = {}) {
  const win = momentWindow(clip);
  if (!win) return null;
  let player = null;
  let ready = false; // the player takes orders (before that, YouTube's has no methods to give them to)
  let asked = 0; // the epoch at your last tap: not the current one means you have moved on since
  let busy = false; // the YouTube API is loading
  let poll = null;
  let epoch = 0; // bumped when you leave, so a player that was still loading does not start by itself
  const soundOn = () => app.state.settings.sound !== false;
  const note = h('span.moment-note', { role: 'status', 'aria-live': 'polite' });
  const label = h('span', idle);
  const btn = h('button.btn.moment-btn', { type: 'button', onclick: (e) => { e.stopPropagation(); play(); } }, icon('play'), label);
  const frame = h('div.moment-frame', { hidden: true, role: 'group', 'aria-label': 'Video clip' });
  const el = h('div.moment.no-tap', btn, frame, note);
  const say = (text) => { note.textContent = text; };
  const stopPoll = () => { clearInterval(poll); poll = null; };
  const finish = () => { stopPoll(); label.textContent = again; say(''); };
  const applySound = () => {
    if (soundOn()) { player.unMute(); player.setVolume?.(100); } else player.mute();
  };
  // YouTube's own end time can overshoot a little, so check the clock too.
  const watchEnd = () => {
    stopPoll();
    poll = setInterval(() => {
      try { if (player.getCurrentTime() >= win.end) { player.pauseVideo(); finish(); } } catch { stopPoll(); }
    }, 120);
  };
  // A browser (iPhone) can refuse to start with sound until you tap *inside* the video. Then leave it
  // paused, not playing muted: the next tap on the video starts it, with sound. (With the sound
  // setting off there is nothing to unlock, so the tap simply plays it.) Checked a moment after each start.
  let stallTimer = null;
  const watchStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (!player?.getPlayerState) return;
      const s = player.getPlayerState();
      if (s === 1 || s === 3 || s === 0) return; // playing, loading or finished: all fine
      try { player.pauseVideo(); } catch { /* not ready */ }
      say(soundOn() ? 'Tap the video to play it with sound.' : 'Tap the video to play it.');
    }, 2500);
  };

  async function play() {
    if (busy) return;
    app.tts?.cancel?.(); // the word being spoken must not talk over the clip
    asked = epoch;
    if (player) {
      if (!ready) { say('Loading the clip…'); return; } // it plays as soon as it is ready
      say('');
      applySound();
      player.loadVideoById({ videoId: win.vid, startSeconds: win.start, endSeconds: win.end });
      watchStall();
      return;
    }
    busy = true;
    const mine = epoch;
    say('Loading the clip…');
    let YT;
    try { YT = await loadYT(); } catch { busy = false; say('Could not load the video. Check your connection.'); return; }
    busy = false;
    if (mine !== epoch) { say(''); return; }
    frame.hidden = false;
    const mount = h('div');
    frame.replaceChildren(mount);
    player = new YT.Player(mount, {
      videoId: win.vid,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, iv_load_policy: 3, cc_load_policy: 0, hl: 'zh-CN',
        mute: soundOn() ? 0 : 1, origin: location.origin, start: Math.floor(win.start), end: Math.ceil(win.end),
      },
      events: {
        // Started here, not by YouTube itself: swiped away while it loaded, it must not talk over the next card.
        onReady: () => { ready = true; if (asked !== epoch) { say(''); return; } applySound(); player.playVideo(); watchStall(); },
        onStateChange: (e) => {
          if (e.data === 1) { say(soundOn() ? 'Playing…' : 'Playing without sound (your sound setting is off).'); watchEnd(); }
          if (e.data === 0) finish();
        },
        onError: () => { destroy(); say('This clip can\'t be played (the video may have been removed).'); },
      },
    });
  }
  function stop() {
    epoch++;
    stopPoll();
    clearTimeout(stallTimer);
    try { player?.pauseVideo?.(); } catch { /* not ready */ }
  }
  function destroy() {
    epoch++;
    stopPoll();
    clearTimeout(stallTimer);
    try { player?.destroy?.(); } catch { /* already gone */ }
    player = null;
    ready = false;
    busy = false;
    frame.replaceChildren();
    frame.hidden = true;
    label.textContent = idle;
    say('');
  }
  return { el, stop, destroy };
}
