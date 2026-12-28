// The vertical swipe feed: snap-scrolling cards, one active at a time. It asks the
// recommender for cards a few ahead, measures how long you stay on each one, and feeds
// that back into the algorithm + your vocabulary model when you move on.
import { h, toast } from './ui.js';
import { createCard } from './cards/index.js';
import { openWord, starWord, momentOfLine } from './wordsheet.js';
import { isStarred, hasMoment } from './stars.js';
import * as R from './recommender.js';
import * as K from './knowledge.js';
import { bump, brokenAt } from './store.js';
import { lineCode } from './voices.js';
import { measurePhrase, wordInfo } from './content.js';

const AHEAD = 4;
const KEEP_BEHIND = 12;
const HARDLY_MS = 1200; // on screen for less than this: it hardly had its turn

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
      card.rewatch = Boolean(prev && (card.replay || card.shownAt - prev.last < R.FRESH_AFTER_DAYS * 864e5)); // the same window the feed uses for "new"
      R.markShown(this.app.state, card.spec, card.shownAt);
      R.followUpShown(this.app.state, card.spec); // no need to keep that question for the next visit any more
      this.app.store.saveSoon();
    }
    card.activate();
  }

  /** What the recommender needs besides your state: the videos that can be shown, your own items, pictures. */
  planContext() {
    const app = this.app;
    return { videos: app.videos, customItems: app.customItems, pictures: app.pictures, waiting: R.supplyDue(app.state) && app.videoSupply().waiting };
  }

  fill(n) {
    const app = this.app;
    for (let i = 0; i < n; i++) {
      let spec = null;
      const before = R.snapshotSession(app.session); // so this card can be taken back if the plan changes
      try { spec = R.nextCard(app.state, app.session, this.planContext()); } catch (err) { console.error('recommender failed', err); }
      if (!spec) break;
      let card;
      try { card = this.make(spec); } catch (err) { console.error('card failed', spec, err); continue; }
      card.sessionBefore = before;
      this.insert(card);
    }
    if (!this.cards.length) this.scroller.append(h('div.empty', 'Nothing to show yet. Check your connection or add content in the ＋ tab.'));
  }

  make(spec) { return createCard(this.app, spec); }

  /** Put a card in at place i (default: at the end), and start watching whether it's on screen. */
  insert(card, i = this.cards.length) {
    const after = this.cards[i - 1];
    if (after) after.el.after(card.el);
    else if (this.cards[0]) this.cards[0].el.before(card.el);
    else this.scroller.append(card.el);
    this.cards.splice(i, 0, card);
    // Screen readers: "card 12". Counted from the start of the visit, so the ones trimmed away still count.
    let place = Number(after?.el.getAttribute('aria-posinset') ?? this.cards[i + 1]?.el.getAttribute('aria-posinset') - 1) || 0;
    for (const c of this.cards.slice(i)) c.el.setAttribute('aria-posinset', String(++place));
    card.el.setAttribute('aria-setsize', '-1');
    this.prefetchAudio(card.spec);
    this.io.observe(card.el);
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
    if (card.learned) this.lookAgain(card);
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
    try { fresh = this.make(spec); } catch (err) { console.error('card failed', spec, err); return; }
    fresh.sessionBefore = card.sessionBefore; // taking it back means taking back the card it replaced
    for (const a of ['aria-posinset', 'aria-setsize']) if (card.el.hasAttribute(a)) fresh.el.setAttribute(a, card.el.getAttribute(a));
    this.io.unobserve(card.el);
    try { card.destroy(); } catch { /* gone */ }
    card.el.replaceWith(fresh.el);
    this.cards[i] = fresh;
    if (i === this.active) { fresh.el.classList.add('active'); this.app.onActiveCard?.(fresh); fresh.warm?.(); }
    this.io.observe(fresh.el);
    this.prefetchAudio(spec);
    if (i === this.active + 1) setTimeout(() => { if (this.cards[i] === fresh && this.active === i - 1) fresh.warm?.(); }, 300);
  }

  /**
   * Play this card now (a saved video from the Me page): it goes in right after the card you're on, and the feed goes
   * to it. A card that hardly had its turn (the app had only just started) stays next in line instead of being skipped.
   */
  playNow(spec) {
    let card;
    try { card = this.make(spec); } catch (err) { console.error('card failed', spec, err); return; }
    card.replay = true; // you chose to see it again: its words are no news (see show)
    const cur = this.current;
    const early = Boolean(cur && !cur.learned && this.dwell() < HARDLY_MS);
    if (early) {
      cur.el.classList.remove('active');
      this.app.tts.cancel();
      try { cur.deactivate(); } catch (err) { console.error(err); }
    }
    const i = cur && !early ? this.active + 1 : Math.max(0, this.active);
    if (early) this.active = -1;
    this.insert(card, i);
    // Already lined up as well? Once is enough.
    const id = R.historyId(spec);
    const twin = this.cards.find((c, k) => k > i && R.historyId(c.spec) === id);
    R.lineUp(this.app.state, this.app.session, id);
    this.target = null;
    this.setActive(i);
    this.toActive();
    if (twin) this.replace(twin);
  }

  /** The page is going away (reload, tab closed): learn from the card you were on, once. */
  flush() { this.settle(this.current, this.dwell()); }

  /** You're done with a card (for now): learn from it, unless that has happened already. */
  settle(card, dwell) {
    if (!card || card.learned || !card.shownAt) return;
    card.learned = true;
    this.learnFrom(card, dwell);
  }

  /** You swiped back to a card: what you do now counts too, on top of what was learned the first time (learnFrom). */
  lookAgain(card) {
    card.learned = false;
    if (card.counted) { // its words were counted: only the lines that come by again count again
      if (card.seenLines) card.seenLines = [];
      if (card.seenWords) card.seenWords = new Set();
    }
  }

  /**
   * ⋯ → "Less Sports" ({ lessTopic: 'sports' }) or "Mute this channel" ({ muted: true }): learn it right away, so the
   * cards already lined up follow, and move on. → a function that takes it all back (Undo).
   */
  dismiss(card, said) {
    const { state, session } = this.app;
    const { spec } = card;
    const undo = R.beforeVerdict(state, spec, { topic: said.lessTopic, session });
    const here = card === this.current;
    card.learned = true;
    this.learnFrom(card, here ? this.dwell() : 0, said);
    card.signals.turnedDown = { liked: card.signals.liked, saved: card.signals.saved }; // (in signals: a redrawn card keeps them)
    // The very next card is kept as a rule (it's loaded and about to come up), but not when it's what you just turned down.
    const next = this.cards[this.active + 1]?.spec;
    const same = said.muted ? next?.video?.ch === spec.video?.ch : (next?.item || next?.video)?.topics?.includes(said.lessTopic);
    this.refreshUpcoming(this.active + (next && same ? 0 : 1));
    if (here) this.next();
    return () => {
      undo();
      delete card.signals.turnedDown;
      this.app.store.saveSoon();
      this.refreshUpcoming();
    };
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
    this.settle(card, this.dwell());
  }

  /**
   * Learn from a card you've left. On a second look (card.first says how the first one went) only the difference is
   * applied. `said`: a verdict from the ⋯ menu instead of how you treated the card (dismiss).
   */
  learnFrom(card, dwell, said = null, now = Date.now()) {
    const st = this.app.state;
    const spec = card.spec;
    const first = card.first;
    if (dwell > 800) {
      bump(st, 'ms', Math.min(dwell, 10 * 60e3), now);
      if (!card.tallied) { card.tallied = true; bump(st, 'cards', 1, now); }
    }
    // You turned it down with ⋯ and came back to look: that is no second verdict on it, its channel or its title, so
    // only the minutes count. Unless you have liked or saved it since: then it counts as usual again.
    const no = card.signals.turnedDown;
    if (no && !said) {
      if ((card.signals.liked && !no.liked) || (card.signals.saved && !no.saved)) delete card.signals.turnedDown;
      else { this.app.store.saveSoon(); this.app.onProgress?.(); return; }
    }
    if (first && !said && dwell <= HARDLY_MS && JSON.stringify(card.signals) === first.did) { this.app.store.saveSoon(); this.app.onProgress?.(); return; } // only passing by
    const signals = { ...card.signals, ...said, dwell, expected: card.expected, ...(first ? { revisit: true, firstE: first.e } : {}) };
    // The video failed to play while it was on screen: swiping past the 🙈 isn't a verdict on it.
    const failedAt = spec.video?.vid ? brokenAt(st, spec.video.vid) : 0;
    if (failedAt && failedAt >= (card.shownAt || 0)) signals.autoSkipped = true;
    const e = R.learn(st, spec, signals, now, this.app.session);
    Object.assign(card.signals, { unliked: false, unsaved: false }); // taken back once, not again on every look
    if (!said && !signals.autoSkipped) card.first = { e, did: JSON.stringify(card.signals) };
    const item = spec.item;
    const engaged = signals.completed || dwell >= 0.4 * card.expected;
    // Subtitle words you actually had on screen count as sightings, like words in a story. A due word
    // you read past without tapping it counts as a light review; one you tapped, as a slip. And the
    // video moment where you met a word is remembered, so a quiz can play it again.
    if (spec.video && card.seenLines?.length) {
      const out = K.watchedSubtitles(st, {
        vid: spec.video.platform === 'ig' ? null : spec.video.vid, words: [...(card.seenWords || [])], lines: card.seenLines, looked: card.looked,
        since: card.shownAt, engaged, rewatch: Boolean(card.rewatch || card.counted), heard: spec.video.subInfo?.l === 'zh', wild: st.settings.wildReviews !== false, now,
      });
      this.noteWildReviews(out.passed);
    }
    // Watched a clip, reel or subtitled video properly? Queue a quick check on one new word from it.
    // (On a second look only when you tapped something: that's the word worth asking.)
    if (!said && (!card.counted || card.looked?.size)) R.noteFollowUp(st, this.app.session, spec, card, signals, now);
    if (item?.words && engaged && !['quiz', 'review', 'checkin', 'tone', 'picture'].includes(spec.type)) {
      const rewatch = Boolean(card.rewatch || card.counted); // played again, or a second look: nothing new was read
      K.expose(st, item.words, card.looked, now, { rewatch });
      if (!rewatch && spec.type === 'clip' && signals.completed && item.words.length >= 4) {
        const rate = card.looked.size / item.words.length;
        if (rate > 0.25) K.nudgeLevel(st, -0.05);
        else if (rate === 0 && dwell >= 0.8 * card.expected) K.nudgeLevel(st, 0.02);
      }
    }
    if (item?.series && (signals.completed || dwell >= 0.5 * card.expected)) {
      const prog = st.series[item.series] || { ep: 0, last: 0 };
      st.series[item.series] = { ep: Math.max(prog.ep, item.ep), last: now };
    }
    if (engaged) card.counted = true;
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
    const card = this.current;
    if (!card) return;
    if (card.learned) { this.acc = 0; this.lookAgain(card); } // the page was put away (flush) and is back: carry on from there
    this.toActive();
    this.show(card);
  }

  /** Make sure the card you're on is the one in view (at once: a hidden feed, on another page, can't scroll). */
  toActive() {
    const el = this.current?.el;
    if (el && Math.abs(this.scroller.scrollTop - el.offsetTop) > 1) this.scroller.scrollTo({ top: el.offsetTop, behavior: 'instant' });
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
   * pacing (when the next drill is due, the card count…) doesn't drift. The next card stays: it's loaded already.
   * keep: the last card to keep (dismiss also drops the next one when it's what you just turned down).
   */
  refreshUpcoming(keep = this.active + 1) {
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
      for (const c of this.cards) {
        session.keys.add(c.spec.key);
        if (c.replay) session.keys.add(R.historyId(c.spec));
        if (c.spec.video && !c.shownAt) R.lineUp(this.app.state, session, c.spec.video.id); // still waiting its turn
      }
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
    const card = this.make(spec);
    for (const k of ['signals', 'looked', 'shownAt', 'learned', 'rewatch', 'replay', 'first', 'counted', 'tallied', 'sessionBefore']) if (old[k] !== undefined) card[k] = old[k];
    card.drawRail?.(); // the heart and the bookmark, as you left them
    // Subtitle words and lines already on screen still count for the word model and the follow-up quiz.
    if (old.seenWords) card.seenWords = old.seenWords;
    if (old.seenLines) card.seenLines = old.seenLines;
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

  cardOf(el) {
    const cardEl = el.closest('.card');
    return this.cards.find((c) => c.el === cardEl);
  }

  /**
   * Where you are with a tapped word, for a ⭐ star to keep: a video card knows its subtitle line and time
   * (card.momentFor); any other card gives the line the word is in.
   */
  momentOf(card, w) { return card?.momentFor?.(w._tok.zh) || momentOfLine(w, card?.spec.item); }

  /** Press and hold a word: ⭐ star it on the spot, with this moment; the video keeps playing. */
  bindLongPress() {
    const HOLD_MS = 480;
    let timer = null;
    let start = null;
    let frozen = null; // the card whose subtitle line your finger keeps in place
    this.suppressClick = false;
    const cancel = () => { clearTimeout(timer); timer = null; start = null; frozen?.holdLine(false); frozen = null; };
    this.scroller.addEventListener('pointerdown', (e) => {
      this.suppressClick = false; // a new press: whatever the last one was, it's over
      cancel();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY };
      const card = this.cardOf(e.target);
      // A finger on the subtitles: the line waits, so the word under it is still there when you let go.
      if (card?.holdLine && e.target.closest('.vsubs')) { frozen = card; card.holdLine(true); }
      const w = e.target.closest('.w');
      if (!w?._tok || w.classList.contains('name')) return;
      // Where the word is, is worked out now: by the time the star comes, the video may have moved on.
      const moment = this.momentOf(card, w);
      timer = setTimeout(() => { timer = null; this.starHeld(w, card, moment); }, HOLD_MS);
    });
    this.scroller.addEventListener('pointermove', (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel(); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) this.scroller.addEventListener(t, cancel);
    this.scroller.addEventListener('scroll', cancel, { passive: true });
    // A long press must not also open the word sheet, nor bring up the phone's text menu.
    this.scroller.addEventListener('click', (e) => { if (this.suppressClick) { this.suppressClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
    this.scroller.addEventListener('contextmenu', (e) => { if (e.target.closest('.w')) e.preventDefault(); });
  }

  starHeld(w, card, moment) {
    this.suppressClick = true; // however long you keep holding: the click when you let go is swallowed (the next press resets it)
    const tok = w._tok;
    const already = isStarred(this.app.state, tok.zh);
    if (already && (!moment || hasMoment(this.app.state, tok.zh, moment))) { toast(`⭐ ${tok.zh} is already starred. Tap it to see where`, 2200); return; }
    const info = wordInfo(tok);
    starWord(this.app, tok.zh, { py: (info.syl || []).join(' '), gloss: info.gloss || '', moment });
    if (card) card.signals.stars = (card.signals.stars || 0) + 1;
    navigator.vibrate?.(12);
    const burst = h('span.star-burst', { 'aria-hidden': 'true' }, '★');
    w.append(burst);
    setTimeout(() => burst.remove(), 900);
    toast(already ? `⭐ Kept this moment for ${tok.zh} too` : `⭐ ${tok.zh} starred: it'll stand out and come back sooner in your reviews`, 2600);
  }

  bindTaps() {
    let lastTap = 0;
    let timer = null;
    this.bindLongPress();
    this.scroller.addEventListener('click', (e) => {
      const w = e.target.closest('.w');
      const card = this.cardOf(e.target);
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
