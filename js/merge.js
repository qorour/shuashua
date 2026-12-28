// Combining the progress of two devices (PC and phone, or an export) without losing learning on either side.
// Pure: two states in, a new one out, nothing changed. The rules are such that it doesn't matter which side you start
// from, and combining the same two again changes nothing (tools/tests/merge.test.mjs).
//   words      the side with the later real answer or choice of yours decides when a word comes back; a longer gap the
//              other side had reached is kept unless that answer was a miss (or you chose to learn it again); counts
//              never go down. A mark from the setup check never beats anything that really happened
//   minutes    kept per device and added up (state.days), so nothing counts twice
//   deletions  an unstarred word or a removed video stays gone (state.gone), it doesn't come back from the other side
//   choices    saving a video, muting and unmuting a channel: the latest one wins (state.savedAt, gone.mute, gone.unmute)
//   settings, pace, voice    this device keeps its own
import { lookup, UNSEEN, KNOWN, LEARNING, IGNORED, KNOWN_AFTER_DAYS } from './knowledge.js';
import { sameMoment, MAX_MOMENTS } from './stars.js';
import { isPermanentError } from './youtube.js';

const DAY = 864e5;
const MIN = 6e4;
const GONE_DAYS = 180; // deletions are remembered this long
const max = (a, b) => Math.max(a || 0, b || 0);
const earliest = (a, b) => (a && b ? Math.min(a, b) : a || b || 0);
const isMap = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const keysOf = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])];
/** Both maps, key by key: f(mine, theirs, key) says what stays (undefined = nothing). */
const byKey = (a, b, f) => { const out = {}; for (const k of keysOf(a, b)) { const v = f(a?.[k], b?.[k], k); if (v !== undefined) out[k] = v; } return out; };
/** The higher number of each field; anything else from whichever side has it. */
const highest = (x, y) => (x && y ? byKey(x, y, (p, q) => (typeof p === 'number' || typeof q === 'number' ? max(p, q) : p || q)) : { ...(x || y) });
/** Which of two things comes first when nothing else tells them apart: any order will do, as long as it's the same from both sides. */
const settle = (a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);

// ── words ───────────────────────────────────────────────────────────────────
const answered = (r) => r.reps > 0 || Boolean(r.chose);
/**
 * A known mark from the setup check: never answered and never chosen (also what an older version left of one), or put
 * over an earlier answer when the setup was done again.
 */
const fromSetup = (r) => r.s === KNOWN && ((r.bulk !== undefined && r.la === r.bulk) || !answered(r));
/** How much a record says when the answers don't decide: only seen < marked by the setup check < anything you did. */
const weight = (r) => (fromSetup(r) ? 1 : r.s === UNSEEN && !r.chose ? 0 : 2);
/** When the current gap started by something you did: not by a look-up (la = tap) or a setup mark (la = bulk). */
const gapFrom = (r) => (r.la === r.tap || r.la === r.bulk ? 0 : r.la);
/**
 * When you last really answered this word, or set its status by hand. Records from before version 13 don't say; it
 * follows from when the next review was planned.
 */
export function answeredAt(r) {
  if (r.s === KNOWN && !answered(r)) return 0; // (the setup check)
  // (with no `la`, a due date ten minutes after your last tap came from that look-up, not from a miss)
  const gap = r.la !== undefined ? gapFrom(r) : r.iv > 0 ? r.due - r.iv * DAY : r.due - 10 * MIN === r.tap ? 0 : r.due - 10 * MIN;
  // (only real answers vouch for the gap: after a choice, a later look-up also moves when a word is due)
  if (r.s === KNOWN || r.s === IGNORED) return Math.max(0, r.at || 0, r.chose || 0, r.reps > 0 || r.la ? gap : 0);
  return Math.max(0, r.chose || 0, r.at ?? (r.reps > 0 ? gap : 0));
}
const touchedAt = (r) => max(r.bulk !== undefined && r.la === r.bulk ? 0 : r.la, r.tap);
/** What a review schedule consists of: these go together, from one side. */
const SCHEDULE = ['s', 'iv', 'due', 'ease', 'la', 'bulk', 'was', 'parked', 'wild', 'dueTap'];

export function mergeWord(a, b) {
  if (!a || !b) return { ...(a || b) };
  const ta = answeredAt(a);
  const tb = answeredAt(b);
  const t = Math.max(ta, tb);
  const later = ta - tb || weight(a) - weight(b) || touchedAt(a) - touchedAt(b) || (a.la || 0) - (b.la || 0) || a.reps - b.reps || a.iv - b.iv || settle(b, a);
  const [L, E] = later > 0 ? [a, b] : [b, a]; // later, earlier
  const out = { ...E, ...L }; // (a field only one side knows about stays)
  const scheduleOf = (r) => { for (const k of SCHEDULE) if (k in r) out[k] = r[k]; else delete out[k]; };
  scheduleOf(L);
  for (const k of ['reps', 'lapses', 'seen', 'pass', 'looks', 'last']) out[k] = max(a[k], b[k]);
  for (const k of ['at', 'tap', 'chose']) if (a[k] || b[k]) out[k] = max(a[k], b[k]);
  if (out.reps > 0 && t > (out.at || 0) && t > (out.chose || 0)) out.at = t; // written down now: below, the date it followed from may move
  for (const k of ['first', 'a1']) if (k in a || k in b) out[k] = earliest(a[k], b[k]);
  if (E.parked && !L.parked) out.lapses = L.lapses; // tapped again since: it got a few more tries (see unpark in knowledge.js)

  const tE = Math.min(ta, tb);
  const marked = weight(E) === 1 && weight(L) === 2; // a setup mark against the real thing: it adds no gap and no status
  // "Ignore this word" is a choice: it stands unless you answered the word later, or chose something else.
  if (L.s === IGNORED) return out;
  if (E.s === IGNORED && (!(L.reps > 0 || L.chose > tE) || ta === tb)) { scheduleOf(E); return out; }
  if (!marked && !answered(L) && !answered(E)) { // only seen or looked up on both
    if (touchedAt(L) || fromSetup(L)) return out; // the later tap says it all (and a setup mark over a mere sighting stands whole)
    out.s = Math.max(L.s, E.s);
    out.iv = max(L.iv, E.iv);
    out.due = out.s === LEARNING ? earliest(L.s === LEARNING ? L.due : 0, E.s === LEARNING ? E.due : 0) : 0;
    return out;
  }
  const cutShort = (L.la || 0) > t; // a look-up after that answer: you had forgotten it
  const chosenAgain = L.chose > tE && L.s !== KNOWN; // you chose to learn it again after all that: the old gap is over
  if (!marked && ta !== tb && L.iv > 0 && !cutShort && !chosenAgain && answered(E) && E.iv > L.iv) {
    // Right on both, and the other device had it further along: keep the longer gap, counted from the later answer.
    out.iv = E.iv;
    out.la = t;
    out.due = Math.max(L.due, Math.round(t + E.iv * DAY));
    out.s = out.iv >= KNOWN_AFTER_DAYS ? KNOWN : L.s;
    delete out.was;
  }
  if (ta === tb && touchedAt(a) === touchedAt(b) && a.iv === b.iv && a.s === b.s) { // the same answer on both sides: the sooner review, nothing lost
    out.due = Math.min(a.due, b.due);
    out.ease = Math.max(a.ease, b.ease);
    if (a.wild || b.wild) out.wild = max(a.wild, b.wild);
  }
  // Looked up on the other device after all that: the same happens as when you look it up here.
  if ((E.tap || 0) > Math.max(t, L.tap || 0)) {
    const here = { words: { w: { ...out, tap: L.tap } }, starred: {}, profile: {} };
    const r = lookup(here, 'w', E.tap);
    scheduleOf(r);
    if (r.lapses < out.lapses) out.lapses = r.lapses;
  } else if (!E.tap && !answered(E) && E.s === LEARNING && out.s === LEARNING && E.last > t) out.due = Math.min(out.due, E.due); // (an older record: it only says it was looked up)
  return out;
}

// ── the rest ────────────────────────────────────────────────────────────────
/** A card you saw on both: the counts add no sightings twice, and your latest opinion (like, unlike, how it went over) wins. */
function mergeSeen(x, y) {
  if (!x || !y) return { ...(x || y) };
  const [L, E] = (x.last - y.last || (x.n || 0) - (y.n || 0) || settle(y, x)) > 0 ? [x, y] : [y, x];
  const same = x.last === y.last;
  const out = byKey(L, E, (p, q) => (typeof p === 'boolean' || typeof q === 'boolean' ? (same ? Boolean(p || q) : p ?? q) : typeof p === 'number' && typeof q === 'number' ? Math.max(p, q) : p ?? q));
  if ('e' in L || 'e' in E) out.e = L.e ?? E.e;
  return out;
}

/** Of two learned numbers, the one further from "don't know": so "Fewer from this channel" survives. */
const further = (x, y) => (x === undefined ? y : y === undefined ? x : Math.abs(x) !== Math.abs(y) ? (Math.abs(x) > Math.abs(y) ? x : y) : Math.max(x, y));
/** Of two running averages { n: how many, … }, the one with more behind it. */
const moreSure = (x, y) => (!x || !y ? x || y : (x.n || 0) !== (y.n || 0) ? (x.n > y.n ? x : y) : settle(x, y) > 0 ? x : y);
const round = (x) => Math.round(x * 1000) / 1000;
/** What you like, learned from your reactions. A save from before this score existed starts where tasteOf() in js/taste.js would. */
const tasteOf = (p) => p?.taste ?? {
  ...Object.fromEntries(Object.entries(p?.affinity || {}).map(([t, aff]) => [`t:${t}`, { w: round(0.5 * aff), n: 3 }])),
  ...Object.fromEntries(Object.entries(p?.channelStats || {}).map(([ch, c]) => [`c:${ch}`, { w: round(c.s / (c.n + 3)), n: c.n }])),
};

/** A profile without anything learned about these channels. */
function cleanSlate(profile, channels) {
  if (!channels.length) return profile;
  const without = (map, keys) => map && Object.fromEntries(Object.entries(map).filter(([k]) => !keys.includes(k)));
  const out = { ...profile };
  for (const k of ['channelAffinity', 'channelStats']) if (out[k]) out[k] = without(out[k], channels);
  if (out.taste) out.taste = without(out.taste, channels.map((ch) => `c:${ch}`));
  return out;
}

const moments = (x, y, n) => {
  const out = [];
  for (const m of [...(x || []), ...(y || [])].sort((p, q) => q.t - p.t || settle(p, q))) if (!out.some((z) => sameMoment(z, m))) out.push(m);
  return out.slice(0, n);
};

/** A noted word (js/lex.js): the newer entry, but a meaning, reading or line only the other side has is kept. */
const mergeNote = (x, y) => {
  if (!x || !y) return { ...(x || y) };
  const [L, E] = (x.t - y.t || settle(y, x)) > 0 ? [x, y] : [y, x];
  const out = { ...E, ...L };
  for (const k of Object.keys(E)) if (!out[k]) out[k] = E[k];
  return out;
};

function mergeStar(x, y) {
  if (!x || !y) return { ...(x || y) };
  return { ...highest(x, y), t: earliest(x.t, y.t), py: x.py || y.py, g: x.g || y.g, m: moments(x.m, y.m, MAX_MOMENTS) };
}

/** Counts per device and day: { [device]: { [day]: { ms, cards, … } } }. This device's own row is what isn't anybody else's. */
export function deviceDays(state) {
  const others = { ...(state.days || {}) };
  if (!state.dev) return { ...others, old: byKey(others.old, state.daily, highest) }; // an export from before version 13
  delete others[state.dev];
  const own = {};
  for (const [day, counts] of Object.entries(state.daily || {})) {
    for (const [k, v] of Object.entries(counts)) {
      if (typeof v !== 'number') continue;
      let left = v;
      for (const row of Object.values(others)) left -= row?.[day]?.[k] || 0;
      left = round(left);
      if (left > 0) (own[day] ||= {})[k] = left;
    }
  }
  return { ...others, [state.dev]: own };
}

const uniq = (list, id) => { const seen = new Set(); return list.filter((x) => { const k = id(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
const skillAnswers = (s) => Object.values(s.skills || {}).reduce((n, x) => n + (x?.n || 0), 0);

/**
 * `mine` (this device) combined with `other` (another device, or a file). Both must be migrated (js/store.js).
 * Whatever isn't named here, such as a field a later version adds, is kept from either side.
 */
export function mergeStates(mine, other, now = Date.now()) {
  // A device that was never set up takes over the other one's settings and picks too.
  const base = mine.onboarded || !other.onboarded ? mine : other;
  const rest = base === mine ? other : mine;
  const out = {};
  for (const k of keysOf(rest, base)) out[k] = isMap(base[k]) && isMap(rest[k]) ? { ...rest[k], ...base[k] } : base[k] ?? rest[k];
  out.settings = { ...base.settings };
  out.pace = { ...(mine.pace || { since: 0 }) };
  out.pendingFollowUp = mine.pendingFollowUp ?? null;
  out.dev = mine.dev;
  out.version = Math.max(mine.version || 1, other.version || 1);
  out.createdAt = earliest(mine.createdAt, other.createdAt);
  out.onboarded = Boolean(mine.onboarded || other.onboarded);

  const gone = byKey(mine.gone, other.gone, highest);
  for (const kind of Object.keys(gone)) for (const [k, t] of Object.entries(gone[kind])) if (now - t > GONE_DAYS * DAY) delete gone[kind][k];
  out.gone = gone;
  const wasGone = (kind, k) => gone[kind]?.[k] || 0;

  out.words = byKey(mine.words, other.words, (x, y) => mergeWord(x, y));
  const reset = wasGone('reset', 'feed'); // "Reset the algorithm" on one side: what was seen before that is forgotten on both
  out.history = byKey(mine.history, other.history, (x, y) => { const seen = mergeSeen(x, y); return seen.last > reset || !reset ? seen : undefined; });
  out.series = byKey(mine.series, other.series, highest);
  out.broken = { ...byKey({}, other.broken, (_, y) => (isPermanentError(y?.code) ? y : undefined)), ...mine.broken }; // a video that didn't load over there may well load here
  out.met = byKey(mine.met, other.met, (x, y) => moments(x, y, 2));
  out.lex = byKey(mine.lex, other.lex, mergeNote);
  out.starred = byKey(mine.starred, other.starred, (x, y, zh) => { const s = mergeStar(x, y); return s.last > wasGone('star', zh) ? s : undefined; });
  out.skills = byKey(mine.skills, other.skills, moreSure);
  out.speaking = uniq([...(mine.speaking || []), ...(other.speaking || [])].sort((p, q) => q.ts - p.ts || settle(p, q)), (s) => `${s.ts}|${s.target}`).slice(0, 50);
  out.savedAt = byKey(mine.savedAt, other.savedAt, max);
  out.saved = uniq([...(mine.saved || []), ...(other.saved || [])], (id) => id).filter((id) => wasGone('save', id) <= (out.savedAt[id] || 0)) // (never removed, or saved again since)
    .sort((p, q) => (out.history[q]?.last || 0) - (out.history[p]?.last || 0) || (p < q ? -1 : 1));
  out.custom = uniq([...(mine.custom || []), ...(other.custom || [])], (c) => c.id).filter((c) => !wasGone('custom', c.id))
    .sort((p, q) => String(q.added || '').localeCompare(String(p.added || '')) || (p.id < q.id ? 1 : -1)); // newest first, like the Add page
  out.flags = { ...other.flags, ...mine.flags };

  // Minutes and answers per day: every device has its own row, and the total is their sum.
  const rows = byKey(deviceDays(mine), deviceDays(other), (x, y) => byKey(x, y, highest));
  out.daily = {};
  for (const row of Object.values(rows)) for (const [day, counts] of Object.entries(row)) for (const [k, v] of Object.entries(counts)) if (v) (out.daily[day] ||= {})[k] = (out.daily[day][k] || 0) + v;
  delete rows[mine.dev]; // (this device's own row follows from the total: deviceDays)
  out.days = rows;

  const p = base.profile || {};
  const q = rest.profile || {};
  const [n, m] = [skillAnswers(mine), skillAnswers(other)];
  // Channels unmuted since they were last muted: what a side still muting one holds about it is from before, and goes
  // (unmuting starts with a clean slate, see unmuteChannel in js/taste.js). Muted since: muted.
  const unmuted = Object.keys(gone.unmute || {}).filter((ch) => wasGone('unmute', ch) > wasGone('mute', ch));
  const [a, b] = [mine.profile || {}, other.profile || {}].map((x) => cleanSlate(x, unmuted.filter((ch) => x.channelAffinity?.[ch] <= -0.95)));
  out.profile = { ...q, ...p, level: (n !== m ? (n > m ? a : b) : (a.level || 0) >= (b.level || 0) ? a : b).level ?? p.level }; // the estimate with more answers behind it
  // Your taste. After "Reset the algorithm" on one side, only what that side learned since counts.
  const [ra, rb] = [mine.gone?.reset?.feed || 0, other.gone?.reset?.feed || 0];
  if (ra !== rb) {
    const fresh = ra > rb ? a : b;
    for (const k of ['taste', 'affinity', 'formatAffinity', 'channelAffinity', 'channelStats', 'kw', 'learnTaste']) { if (k in fresh) out.profile[k] = fresh[k]; else delete out.profile[k]; }
  } else {
    for (const k of ['affinity', 'formatAffinity', 'channelAffinity', 'kw']) out.profile[k] = byKey(a[k], b[k], further);
    out.profile.channelStats = byKey(a.channelStats, b.channelStats, moreSure);
    if (a.taste || b.taste) out.profile.taste = byKey(tasteOf(a), tasteOf(b), moreSure);
    out.profile.learnTaste = a.learnTaste ?? 0;
  }
  // (a reset of the algorithm forgets the mutes made before it, but not one made since)
  for (const ch of Object.keys(gone.mute || {})) if (wasGone('mute', ch) > Math.max(wasGone('unmute', ch), wasGone('reset', 'feed'))) (out.profile.channelAffinity ||= {})[ch] = -1;
  return JSON.parse(JSON.stringify(out)); // nothing shared with either side
}

/** A few numbers that tell you what a save holds: for the import preview and the list of backups. */
export function summary(state) {
  let words = 0;
  let known = 0;
  for (const r of Object.values(state.words || {})) if (r?.s === KNOWN) { words++; known++; } else if (r?.s === LEARNING) words++;
  const minutes = Math.round(Object.values(state.daily || {}).reduce((n, d) => n + (d?.ms || 0), 0) / MIN);
  return { words, known, stars: Object.keys(state.starred || {}).length, minutes, videos: Object.keys(state.history || {}).length, links: (state.custom || []).length };
}
