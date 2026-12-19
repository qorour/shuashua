// The vertical swipe feed: snap-scrolling cards, one active at a time. It asks the
// recommender for cards a few ahead, measures how long you stay on each one, and feeds
// that back into the algorithm + your vocabulary model when you move on.
import { h, toast } from './ui.js';
import { createCard } from './cards/index.js';
import { openWord, starWord } from './wordsheet.js';
import { isStarred, hasMoment, lineOf } from './stars.js';
import * as R from './recommender.js';
import * as K from './knowledge.js';
import { bump, brokenAt } from './store.js';
import { lineCode } from './voices.js';
import { measurePhrase, wordInfo } from './content.js';

const AHEAD = 4;
const KEEP_BEHIND = 12;

export class Feed {
  constructor(app, root) {
    this.app = app;
    this.scroller = h('div.feed', { role: 'feed', 'aria-label': 'Learning feed', 'aria-busy': 'false', tabindex: '0' });
    root.append(this.scroller);
    this.cards = [];
    this.active = -1;
    this.paused = true;
    this.since = 0;
    this.acc = 0;
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting && e.intersectionRatio >= 0.6) {
          const i = this.cards.findIndex((c) => c.el === e.target);
          if (i >= 0) this.setActive(i);
        }
      }
    }, { root: this.scroller, threshold: [0.6] });
    this.bindTaps();
    this.lastScroll = 0;
    this.scroller.addEventListener('scroll', () => { this.lastScroll = performance.now(); }, { passive: true });
  }

  get current() { return this.cards[this.active] || null; }

  start() {
    if (!this.cards.length) this.fill(AHEAD);
    if (this.active < 0 && this.cards.length) { this.paused = false; this.setActive(0); } else this.resume();
    this.hintSwipe();
  }

  /** New here and haven't swiped yet? After a few seconds, a gentle "swipe up" nudge (once). */
  hintSwipe() {
    if (this.app.state.flags?.swiped || this.hinted) return;
    this.hinted = true;
    setTimeout(() => {
      const card = this.current;
      if (this.app.state.flags?.swiped || this.paused || !card || this.active > 0) return;
      card.el.append(h('div.swipe-hint', { 'aria-hidden': 'true' }, h('span.swipe-chev', '︿'), h('span', 'Swipe up for the next one')));
    }, 6000);
  }

  /** Before the first tap (start screen): plan the first cards and get the first one ready to play. */
  prepare() {
    if (this.cards.length) return;
    this.fill(AHEAD);
    try { this.cards[0]?.warm?.(); } catch (err) { console.error(err); }
  }

  /** Start a card playing; the first time it's on screen, remember that it was shown. */
  show(card) {
    if (!card.shownAt) {
      card.shownAt = Date.now();
      // Seen in the last few days already? Then its words are a re-run: they won't count as new "passes".
      const prev = this.app.state.history[R.historyId(card.spec)];
      card.rewatch = Boolean(prev && card.shownAt - prev.last < R.FRESH_AFTER_DAYS * 864e5); // the same window the feed uses for "new"
      R.markShown(this.app.state, card.spec, card.shownAt);
      this.app.store.saveSoon();
    }
    card.activate();
  }

  /** What the recommender needs besides your state: the videos that can be shown, your own items, pictures. */
  planContext() {
    const app = this.app;
    return { videos: app.videos, customItems: app.customItems, pictures: app.pictures, waiting: app.videoSupply().waiting };
  }

  fill(n) {
    const app = this.app;
    for (let i = 0; i < n; i++) {
      let spec = null;
      const before = R.snapshotSession(app.session); // so this card can be taken back if the plan changes
      try { spec = R.nextCard(app.state, app.session, this.planContext()); } catch (err) { console.error('recommender failed', err); }
      if (!spec) break;
      let card;
      try { card = createCard(app, spec); } catch (err) { console.error('card failed', spec, err); continue; }
      card.sessionBefore = before;
      card.el.dataset.i = String(this.cards.length);
      card.el.setAttribute('aria-posinset', String((this.made = (this.made || 0) + 1)));
      card.el.setAttribute('aria-setsize', '-1');
      this.prefetchAudio(spec);
      this.scroller.append(card.el);
      this.cards.push(card);
      this.io.observe(card.el);
    }
    if (!this.cards.length) this.scroller.append(h('div.empty', 'Nothing to show yet — check your connection or add content in the ＋ tab.'));
  }

  /** Download the recordings a card will need while it's still a few swipes away. */
  prefetchAudio(spec) {
    const lines = [];
    const it = spec.item;
    if (it?.lines) for (const l of it.lines) lines.push({ text: l.zh, code: lineCode(it, l) });
    if (spec.type === 'listen') lines.push({ text: spec.line.zh, code: lineCode(spec.src, spec.line) });
    if (typeof spec.word === 'string') lines.push({ text: spec.word, code: 'w' });
    for (const w of spec.words || []) lines.push({ text: w.zh || w, code: 'w' });
    if (spec.type === 'measure') { lines.push({ text: spec.noun.zh, code: 'w' }); lines.push({ text: measurePhrase(spec.answer, spec.noun).zh, code: 'w' }); }
    try { this.app.tts.prefetch(lines); } catch { /* best effort */ }
  }

  setActive(i) {
    if (i === this.target) this.target = null;
    if (i === this.active) return;
    if (i > 0 && this.active >= 0 && !this.app.state.flags?.swiped) {
      this.app.state.flags = { ...(this.app.state.flags || {}), swiped: true };
      this.scroller.querySelectorAll('.swipe-hint').forEach((x) => x.remove());
    }
    const prev = this.current;
    if (prev) this.leave(prev);
    this.active = i;
    const card = this.current;
    card.el.classList.add('active');
    // Keyboard and screen-reader users: focus follows the card on screen.
    if (this.scroller.contains(document.activeElement) && document.activeElement !== card.el) card.el.focus({ preventScroll: true });
    this.since = performance.now();
    this.acc = 0;
    card.sessionBefore = null; // no longer "ahead of you": it can't be taken back
    if (!this.paused) this.show(card);
    this.app.onActiveCard?.(card);
    if (i >= this.cards.length - 3) this.fill(AHEAD);
    this.cards.forEach((c, k) => { if (Math.abs(k - i) > 2) c.destroy(); });
    this.scheduleTrim();
    // Get the next card ready (YouTube player loaded paused, reel footage buffered) once this one
    // has started, so the next swipe lands on something that plays instantly.
    clearTimeout(this.warmTimer);
    this.warmTimer = setTimeout(() => { if (this.active === i) { try { this.cards[i + 1]?.warm?.(); } catch (err) { console.error(err); } } }, 700);
  }

  /**
   * A card turned out to be unusable (a video that failed to load): swap it for a fresh one if it's
   * still ahead of you, or move on if you're on it.
   */
  replace(card) {
    const i = this.cards.indexOf(card);
    if (i < 0 || i < this.active) return;
    if (i === this.active && !this.paused) { this.next(); return; } // you're watching it: move on
    let spec = null;
    try { spec = R.nextCard(this.app.state, this.app.session, this.planContext()); } catch (err) { console.error(err); }
    if (!spec) return;
    let fresh;
    try { fresh = createCard(this.app, spec); } catch (err) { console.error('card failed', spec, err); return; }
    fresh.sessionBefore = card.sessionBefore; // taking it back means taking back the card it replaced
    fresh.el.dataset.i = card.el.dataset.i;
    this.io.unobserve(card.el);
    try { card.destroy(); } catch { /* gone */ }
    card.el.replaceWith(fresh.el);
    this.cards[i] = fresh;
    if (i === this.active) { fresh.el.classList.add('active'); this.app.onActiveCard?.(fresh); fresh.warm?.(); }
    this.io.observe(fresh.el);
    this.prefetchAudio(spec);
    if (i === this.active + 1) setTimeout(() => { if (this.cards[i] === fresh && this.active === i - 1) fresh.warm?.(); }, 300);
  }

  /** The page is going away (reload, tab closed): learn from the card you were on, once. */
  flush() {
    const card = this.current;
    if (!card || card.learned || !card.shownAt) return;
    card.learned = true;
    this.learnFrom(card, this.dwell());
  }

  /** Trim only once scrolling has settled: shifting scrollTop mid-swipe makes the feed jump. */
  scheduleTrim() {
    clearTimeout(this.trimTimer);
    this.trimTimer = setTimeout(() => {
      if (performance.now() - this.lastScroll < 400) return this.scheduleTrim();
      this.trim();
    }, 500);
  }

  dwell() {
    return this.acc + (this.paused ? 0 : performance.now() - this.since);
  }

  leave(card) {
    card.el.classList.remove('active');
    this.app.tts.cancel(); // nothing keeps talking over the next card
    try { card.deactivate(); } catch (err) { console.error(err); }
    if (!card.learned && card.shownAt) { card.learned = true; this.learnFrom(card, this.dwell()); }
  }

  learnFrom(card, dwell) {
    const st = this.app.state;
    const spec = card.spec;
    const now = Date.now();
    const signals = { ...card.signals, dwell, expected: card.expected };
    // The video failed to play while it was on screen: swiping past the 🙈 isn't a verdict on it.
    const failedAt = spec.video?.vid ? brokenAt(st, spec.video.vid) : 0;
    if (failedAt && failedAt >= (card.shownAt || 0)) signals.autoSkipped = true;
    R.learn(st, spec, signals, now, this.app.session);
    const item = spec.item;
    const engaged = signals.completed || dwell >= 0.4 * card.expected;
    // Subtitle words you actually had on screen count as sightings, like words in a story. A due word
    // you read past without tapping it counts as a light review; one you tapped, as a slip. And the
    // video moment where you met a word is remembered, so a quiz can play it again.
    if (spec.video && card.seenLines?.length) {
      const out = K.watchedSubtitles(st, {
        vid: spec.video.platform === 'ig' ? null : spec.video.vid, words: [...(card.seenWords || [])], lines: card.seenLines, looked: card.looked,
        since: card.shownAt, engaged, rewatch: Boolean(card.rewatch), heard: spec.video.subInfo?.l === 'zh', wild: st.settings.wildReviews !== false, now,
      });
      this.noteWildReviews(out.passed);
    }
    // Watched a clip, reel or subtitled video properly? Queue a quick check on one new word from it.
    R.noteFollowUp(st, this.app.session, spec, card, signals);
    if (item?.words && engaged && !['quiz', 'review', 'checkin', 'tone', 'picture'].includes(spec.type)) {
      K.expose(st, item.words, card.looked, now);
      if (spec.type === 'clip' && signals.completed && item.words.length >= 4) {
        const rate = card.looked.size / item.words.length;
        if (rate > 0.25) K.nudgeLevel(st, -0.05);
        else if (rate === 0 && dwell >= 0.8 * card.expected) K.nudgeLevel(st, 0.02);
      }
    }
    if (item?.series && (signals.completed || dwell >= 0.5 * card.expected)) {
      const prog = st.series[item.series] || { ep: 0, last: 0 };
      st.series[item.series] = { ep: Math.max(prog.ep, item.ep), last: now };
    }
    if (dwell > 800) {
      bump(st, 'ms', Math.min(dwell, 10 * 60e3));
      bump(st, 'cards');
    }
    this.app.store.saveSoon();
    this.app.onProgress?.();
  }

  /** A word that was due went past in a video and you read it without a tap: say so (quietly, not too often). */
  noteWildReviews(words) {
    if (!words.length || performance.now() - (this.lastWildToast || -1e9) < 90e3) return;
    this.lastWildToast = performance.now();
    toast(`🔁 Quick review: you read ${words.slice(0, 3).join('、')} without a tap`, 3500);
  }

  scrollToIndex(i) {
    const el = this.cards[i]?.el;
    if (!el) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.scroller.scrollTo({ top: el.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
  }

  // Key presses during a smooth scroll keep stepping from where you're headed, not from
  // the card that is still technically active.
  next() {
    const from = this.target != null && this.target > this.active ? this.target : this.active;
    if (from >= this.cards.length - 2) this.fill(AHEAD);
    this.target = Math.min(from + 1, this.cards.length - 1);
    this.scrollToIndex(this.target);
  }

  prev() {
    const from = this.target != null && this.target < this.active ? this.target : this.active;
    this.target = Math.max(0, from - 1);
    this.scrollToIndex(this.target);
  }

  pause() {
    if (this.paused) return;
    this.acc += performance.now() - this.since;
    this.paused = true;
    try { this.current?.deactivate(); } catch (err) { console.error(err); }
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.since = performance.now();
    if (this.current) this.show(this.current);
  }

  /** Drop cards far behind you so long sessions stay light. */
  trim() {
    if (this.active <= KEEP_BEHIND + 8) return;
    const n = this.active - KEEP_BEHIND;
    const removed = this.cards.splice(0, n);
    const height = removed.reduce((a, c) => a + c.el.offsetHeight, 0);
    const top = this.scroller.scrollTop;
    for (const c of removed) { this.io.unobserve(c.el); c.destroy(); c.el.remove(); }
    this.active -= n;
    this.scroller.scrollTo({ top: top - height, behavior: 'instant' });
  }

  /**
   * A setting that changes what gets planned (level, feed style, interests…): plan again the cards you
   * haven't reached yet. The session is put back the way it was before they were planned, so the
   * pacing (when the next drill is due, the card count…) doesn't drift.
   */
  refreshUpcoming() {
    const keep = this.active + 1;
    const dropped = this.cards.splice(keep + 1);
    const session = this.app.session;
    for (const c of dropped) {
      this.io.unobserve(c.el);
      c.destroy();
      c.el.remove();
      session.keys.delete(c.spec.key);
      // A "you're on a streak" card planned ahead used up today's flag: give it back.
      if (c.spec.type === 'milestone') delete this.app.state.flags?.[c.spec.key.replace(/^milestone:/, '')];
    }
    const snap = dropped.find((c) => c.sessionBefore)?.sessionBefore; // before the first dropped card was planned
    if (snap) {
      R.restoreSession(session, snap, ['boost', 'followUp', 'lastFollowUp']); // how you reacted since stays
      for (const c of this.cards) session.keys.add(c.spec.key);
    } else session.types.splice(Math.max(0, session.types.length - dropped.length));
    // A follow-up quiz was among the cards taken back: its word goes back in the queue (planning it
    // used the queue up), so planning the cards again brings it back instead of losing it.
    R.requeueFollowUp(session, dropped.find((c) => c.spec.queued)?.spec);
    this.fill(AHEAD);
  }

  /**
   * Pinyin, English or tone colours changed: redraw the cards in place. A video just redraws its
   * subtitles and keeps playing (card.refresh); other cards are made again from the same plan, so
   * nothing is planned afresh and nothing drifts.
   */
  rerenderActive() {
    const old = this.current;
    if (!old) return;
    if (old.refresh) { old.refresh(); return; }
    old.deactivate();
    // Where a player had got to, so the new card carries on from there instead of from the start.
    const t = old.debug?.().t;
    const { resumeAt, ...plain } = old.spec;
    const card = this.rebuild(this.active, Number.isFinite(t) && t > 1 ? { ...plain, resumeAt: t } : plain);
    card.el.classList.add('active');
    if (!this.paused) this.show(card);
    this.app.onActiveCard?.(card);
  }

  /** The same for the cards ahead of you. */
  redrawUpcoming() {
    for (let i = this.active + 1; i < this.cards.length; i++) {
      const old = this.cards[i];
      if (old.refresh) old.refresh();
      else {
        const card = this.rebuild(i);
        if (i === this.active + 1) setTimeout(() => { if (this.cards[i] === card && this.active === i - 1) card.warm?.(); }, 300);
      }
    }
  }

  /** Make card i again from a spec (default: its own), keeping what you did on it and what it showed. */
  rebuild(i, spec = this.cards[i].spec) {
    const old = this.cards[i];
    const card = createCard(this.app, spec);
    for (const k of ['signals', 'looked', 'shownAt', 'learned', 'rewatch', 'sessionBefore']) if (old[k] !== undefined) card[k] = old[k];
    // Subtitle words and lines already on screen still count for the word model and the follow-up quiz.
    if (old.seenWords) card.seenWords = old.seenWords;
    if (old.seenLines) card.seenLines = old.seenLines;
    card.el.dataset.i = old.el.dataset.i;
    for (const a of ['aria-posinset', 'aria-setsize']) if (old.el.hasAttribute(a)) card.el.setAttribute(a, old.el.getAttribute(a));
    const focused = old.el.contains(document.activeElement);
    this.io.unobserve(old.el);
    try { old.destroy(); } catch { /* already gone */ }
    old.el.replaceWith(card.el);
    this.cards[i] = card;
    this.io.observe(card.el);
    if (focused) card.el.focus({ preventScroll: true });
    return card;
  }

  /**
   * Where you are with a tapped word, for a ⭐ star to keep: a video card knows its subtitle line and time
   * (card.momentFor); any other card gives the line the word is in.
   */
  momentOf(card, w) {
    const zh = w._tok.zh;
    const fromCard = card?.momentFor?.(zh);
    if (fromCard) return fromCard;
    const line = w.closest('.zh-line');
    if (!line?._tokens) return null;
    const item = card?.spec.item;
    const en = line.parentElement?.querySelector('.en-line')?.textContent || '';
    return { item: item?.id || null, line: lineOf(line._tokens), en, title: item?.en || '' };
  }

  /** Press and hold a word: ⭐ star it on the spot, with this moment — the video keeps playing. */
  bindLongPress() {
    const HOLD_MS = 480;
    let timer = null;
    let start = null;
    this.suppressClick = false;
    const cancel = () => { clearTimeout(timer); timer = null; start = null; };
    this.scroller.addEventListener('pointerdown', (e) => {
      this.suppressClick = false; // a new press: whatever the last one was, it's over
      const w = e.target.closest('.w');
      if (!w?._tok || w.classList.contains('name') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      cancel();
      start = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => { timer = null; this.starHeld(w); }, HOLD_MS);
    });
    this.scroller.addEventListener('pointermove', (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel(); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) this.scroller.addEventListener(t, cancel);
    this.scroller.addEventListener('scroll', cancel, { passive: true });
    // A long press must not also open the word sheet, nor bring up the phone's text menu.
    this.scroller.addEventListener('click', (e) => { if (this.suppressClick) { this.suppressClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
    this.scroller.addEventListener('contextmenu', (e) => { if (e.target.closest('.w')) e.preventDefault(); });
  }

  starHeld(w) {
    this.suppressClick = true; // however long you keep holding: the click when you let go is swallowed (the next press resets it)
    const card = this.cards.find((c) => c.el === w.closest('.card'));
    const tok = w._tok;
    const moment = this.momentOf(card, w);
    const already = isStarred(this.app.state, tok.zh);
    if (already && (!moment || hasMoment(this.app.state, tok.zh, moment))) { toast(`⭐ ${tok.zh} is already starred — tap it to see where`, 2200); return; }
    const info = wordInfo(tok);
    starWord(this.app, tok.zh, { py: (info.syl || []).join(' '), gloss: info.gloss || '', moment });
    if (card) card.signals.stars = (card.signals.stars || 0) + 1;
    navigator.vibrate?.(12);
    const burst = h('span.star-burst', { 'aria-hidden': 'true' }, '★');
    w.append(burst);
    setTimeout(() => burst.remove(), 900);
    toast(already ? `⭐ Kept this moment for ${tok.zh} too` : `⭐ ${tok.zh} starred — it'll stand out and come first in your reviews`, 2600);
  }

  bindTaps() {
    let lastTap = 0;
    let timer = null;
    this.bindLongPress();
    this.scroller.addEventListener('click', (e) => {
      const w = e.target.closest('.w');
      const cardEl = e.target.closest('.card');
      const card = this.cards.find((c) => c.el === cardEl);
      if (w && w._tok) {
        e.stopPropagation();
        if (card) {
          card.signals.lookups++;
          // A video in Mandarin can play the moment the word is said (card.hearWord); a star keeps where you are (momentOf).
          openWord(this.app, w._tok, { itemId: card.spec.item?.id, onLookup: (zh) => card.looked.add(zh), hear: card.hearWord ? (zh) => card.hearWord(zh) : null, moment: this.momentOf(card, w) });
        } else openWord(this.app, w._tok);
        return;
      }
      if (!card || e.target.closest('button, a, input, select, textarea, label, iframe, .en-line, .no-tap')) return;
      const now = performance.now();
      if (now - lastTap < 300) {
        clearTimeout(timer);
        timer = null;
        lastTap = 0;
        card.like?.(e);
        return;
      }
      lastTap = now;
      timer = setTimeout(() => { timer = null; card.togglePlay?.(); }, 280);
    });
  }
}
