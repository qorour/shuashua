// How words are remembered: when an answer counts for how much (js/knowledge.js), the word notebook (js/lex.js), what
// gets asked and with which wrong answers (js/practice.js), the learning slot (js/recommender.js), and the cards and
// pages that ask: quizzes, reviews, speed rounds, the Review page and Words. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { FEl, click, fakeDocument, installClock } from './fake-browser.mjs';
import { withSubtitles } from './simulate.mjs';

const K = await import('../../js/knowledge.js');
const R = await import('../../js/recommender.js');
const Lex = await import('../../js/lex.js');
const Stars = await import('../../js/stars.js');
const { defaultState, todayKey } = await import('../../js/store.js');
const { parseLine } = await import('../../js/text.js');
const { items, lookupWord, exampleFor, shortGloss, vocabulary } = await import('../../js/content.js');
const { shardFile, shardOf } = await import('../../js/cedict.js');
const { quizCard, reviewCard, checkinCard } = await import('../../js/cards/interactive.js');
const { openWord, momentOfLine } = await import('../../js/wordsheet.js');
const { closeSheets } = await import('../../js/ui.js');
const { mixUpTip } = await import('../../js/practice.js');
const { speedCard } = await import('../../js/cards/drills.js');
const { starredCard } = await import('../../js/cards/starred.js');
const { fitCard } = await import('../../js/cards/answer.js');
const { fillNotebook, lookUpWord } = await import('../../js/backfill.js');
const { renderReview } = await import('../../js/views/review.js');
const { renderWords } = await import('../../js/views/words.js');

FEl.prototype.click ??= function press() { click(this); };

const DAY = 864e5;
const HOUR = 36e5;
const MIN = 6e4;
const T0 = new Date(2026, 2, 10, 9).getTime(); // a morning, so "ten minutes later" is still the same day
const dice = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const seeded = (n, fn) => { R.setRandom(dice(n)); try { return fn(); } finally { R.setRandom(Math.random); } };
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
/** A learning word with a history. */
const word = (st, zh, over = {}) => { st.words[zh] = { s: K.LEARNING, iv: 1, due: T0 - 1000, ease: 2.5, reps: 2, lapses: 0, seen: 3, pass: 1, looks: 1, last: T0 - DAY, first: T0 - 9 * DAY, ...over }; return st.words[zh]; };
/** A word you tapped that only the full dictionary has, the way the word sheet saves it. */
const tapped = (st, zh, g, py, line, now = T0) => { K.lookup(st, zh, now); Lex.noteWord(st, zh, { py, g, moment: { vid: 'aaaaaaaaaaa', start: 4, end: 7, line, en: 'She was amazed.', title: 'Street magic' } }, now); };
const AMAZED = ['惊讶', 'amazed; astonished; surprised', 'jīng yà', '她[tā] 非常[fēi cháng] 惊讶[jīng yà]。'];
const hsk = (level, n) => [...vocabulary().values()].filter((w) => w.level === level && [...w.zh].length === 2).slice(0, n).map((w) => w.zh);

// ── when an answer counts, and for how much ─────────────────────────────────
const gaps = (n, { star = false, when = (r) => r.due } = {}) => {
  const st = defaultState(T0);
  K.lookup(st, '词', T0);
  if (star) Stars.star(st, '词', {}, T0);
  const out = [];
  for (let i = 0, t = T0; i < n && K.status(st, '词') !== K.KNOWN; i++) { t = when(st.words['词'], t); out.push(K.grade(st, '词', 2, t).iv); }
  return { out, st };
};

test('grading: answered on time, gaps grow 1, 3, 7.5, 18.8, 47; a starred word goes slower but gets there', () => {
  assert.deepEqual(gaps(9).out, [1, 3, 7.5, 18.8, 47]);
  const star = gaps(9, { star: true });
  assert.deepEqual(star.out, [1, 2.2, 4.2, 8, 15.2, 28.9]);
  assert.equal(K.status(star.st, '词'), K.KNOWN, 'it used to be stuck at 0.6 days for ever');
});

test('grading: cramming proves nothing, remembering for longer than planned counts for more', () => {
  const crammed = gaps(7, { when: (r, t) => t + 11 * MIN });
  assert.deepEqual(crammed.out, [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(K.status(crammed.st, '词'), K.LEARNING);
  assert.equal(crammed.st.words['词'].reps, 7, 'every answer is still counted');
  assert.ok(crammed.st.words['词'].due <= T0 + 11 * MIN + DAY + 7 * 11 * MIN, 'and it still comes back tomorrow');
  const st = defaultState(T0);
  K.lookup(st, '词', T0);
  K.grade(st, '词', 2, T0);
  assert.equal(K.grade(st, '词', 2, T0 + 31 * DAY).iv, 6.3, 'right after a month instead of a day');
});

test('grading: a word you had to look up does not graduate minutes later', () => {
  const st = defaultState(T0);
  word(st, '词', { iv: 10, la: T0 - DAY, due: T0 + 9 * DAY });
  K.lookup(st, '词', T0); // forgotten long before it was due
  assert.equal(st.words['词'].iv, 4);
  assert.equal(st.words['词'].due, T0 + 10 * MIN);
  K.lookup(st, '词', T0 + MIN);
  assert.equal(st.words['词'].iv, 4, 'tapping it again right after doesn\'t cut it twice');
  const r = K.grade(st, '词', 2, T0 + 11 * MIN);
  assert.deepEqual([r.iv, r.s], [4, K.LEARNING]);
  assert.equal(r.due, T0 + 4 * DAY);
  // the same when it was due: reading the meaning and then answering is not remembering it
  word(st, '字', { iv: 10, la: T0 - 10 * DAY, due: T0 });
  K.lookup(st, '字', T0);
  assert.deepEqual([K.grade(st, '字', 2, T0 + 11 * MIN).iv, st.words['字'].s], [4, K.LEARNING]);
});

test('grading: tapping a "known" word starts teaching it again, and two right answers bring it back', () => {
  const st = defaultState(T0);
  K.setStatus(st, '词', K.KNOWN, T0);
  const r = K.lookup(st, '词', T0 + 5 * DAY);
  assert.deepEqual([r.s, r.iv, r.was, r.due], [K.LEARNING, 1, 30, T0 + 6 * DAY]);
  assert.equal(K.grade(st, '词', 2, T0 + 6 * DAY).iv, 15, 'half the old gap');
  assert.equal(r.was, undefined);
  assert.equal(K.grade(st, '词', 2, r.due).s, K.KNOWN);
  // "I know it" in the word sheet undoes the tap at once; a miss means you really didn't
  K.lookup(st, '词', T0 + 60 * DAY);
  K.setStatus(st, '词', K.KNOWN, T0 + 60 * DAY);
  assert.ok(r.iv >= 37 && r.was === undefined);
  K.lookup(st, '词', T0 + 70 * DAY);
  K.grade(st, '词', 0, T0 + 71 * DAY);
  assert.equal(K.grade(st, '词', 2, T0 + 71 * DAY + 11 * MIN).iv, 1);
});

test('grading: progress saved by the older app carries on as before', () => {
  const st = defaultState(T0);
  word(st, '词', { iv: 7.5, due: T0, reps: 3 }); // no la, at or a1
  assert.equal(K.grade(st, '词', 2, T0).iv, 18.8);
});

// ── what to review, and how much of it today ────────────────────────────────
test('review queue: started words first (just due before long overdue), then the most looked up, then the newest', () => {
  const st = defaultState(T0);
  word(st, '旧', { iv: 1, due: T0 - 40 * DAY });
  word(st, '刚', { iv: 1, due: T0 - 0.2 * DAY });
  word(st, '久', { iv: 10, due: T0 - 5 * DAY }); // five days late on a ten-day gap: less late than it looks
  word(st, '星', { iv: 1, due: T0 - 0.3 * DAY });
  Stars.star(st, '星', {}, T0); // counts as half as late
  word(st, '新', { reps: 0, iv: 0, looks: 1, last: T0 - DAY });
  word(st, '昨', { reps: 0, iv: 0, looks: 1, last: T0 - 2 * DAY });
  word(st, '常', { reps: 0, iv: 0, looks: 3, last: T0 - 9 * DAY });
  word(st, '忘', { reps: 0, iv: 0, looks: 1, last: T0 - 50 * DAY, first: T0 - 50 * DAY }); // tapped once, never seen since: let go
  word(st, '后', { iv: 3, due: T0 + DAY }); // not due
  assert.deepEqual(K.reviewQueue(st, T0), ['星', '刚', '久', '旧', '常', '新', '昨']);
  assert.ok(K.dueWords(st, T0).includes('忘'), 'the Words page still lists it');
  K.expose(st, ['忘'], new Set(), T0); // it turned up in a video again
  assert.ok(K.reviewQueue(st, T0).includes('忘'));
});

test('review queue: words you flagged at setup, in a check-in or in the word sheet are in it, though you never tapped them', () => {
  const st = defaultState(T0);
  K.applyPlacement(st, { 1: { shown: ['好', '你', '我'], unknown: new Set(['我']) } }, { 1: ['好', '你', '我'], 2: [], 3: [] }, T0);
  K.setStatus(st, '努力', K.LEARNING, T0);
  assert.deepEqual(new Set(K.reviewQueue(st, T0)), new Set(['我', '努力']));
  assert.equal(K.todayPortion(st, T0).left, 2);
  st.words['我'].last = 0; // a save from the older app
  assert.ok(K.reviewQueue(st, T0 + DAY).includes('我'));
});

test('today\'s portion: 20 words a day wherever you answer them, at most 8 new ones, and it can be finished', () => {
  const st = defaultState(T0);
  for (let i = 0; i < 300; i++) word(st, `新${i}`, { reps: 0, iv: 0, last: T0 - i * MIN });
  assert.equal(K.todayPortion(st, T0).left, 8);
  for (let i = 0; i < 40; i++) word(st, `旧${i}`, { due: T0 - i * MIN });
  let p = K.todayPortion(st, T0);
  assert.deepEqual([p.left, p.words.length, p.done], [20, 20, 0]);
  let n = 0;
  for (let t = T0; p.left; t += MIN, p = K.todayPortion(st, t)) {
    assert.ok(n++ < 20, 'the number goes down with every answer');
    assert.equal(p.left, 21 - n);
    K.grade(st, p.words[0], 2, t);
  }
  assert.equal(p.done, 20);
  assert.equal(K.todayPortion(st, T0 + DAY).left, 20, 'and tomorrow there is a new one');
  // only new words: 8 of them, then done (not "8 more" for ever)
  const st2 = defaultState(T0);
  for (let i = 0; i < 30; i++) word(st2, `新${i}`, { reps: 0, iv: 0 });
  for (let i = 0; i < 8; i++) K.grade(st2, K.todayPortion(st2, T0).words[0], 2, T0 + i);
  assert.equal(K.todayPortion(st2, T0 + 9).left, 0);
  assert.deepEqual(K.daySummary(st2, T0 + 9), { asked: 8, right: 8, tomorrow: 8 });
});

test('a word missed seven times rests until you tap it again; a starred one never does', () => {
  const st = defaultState(T0);
  word(st, '词');
  word(st, '星');
  Stars.star(st, '星', {}, T0);
  for (let i = 0; i < 7; i++) { K.grade(st, '词', 0, T0 + i * DAY); K.grade(st, '星', 0, T0 + i * DAY); }
  const later = T0 + 8 * DAY;
  assert.deepEqual(K.reviewQueue(st, later), ['星']);
  assert.equal(K.status(st, '词'), K.LEARNING, 'it still shows as Learning');
  K.lookup(st, '词', later);
  assert.ok(K.reviewQueue(st, later + 11 * MIN).includes('词'));
  K.grade(st, '词', 0, later + 11 * MIN);
  assert.ok(K.reviewQueue(st, later + DAY).includes('词'), 'with a few more tries before it rests again');
});

// ── the word notebook ───────────────────────────────────────────────────────
test('notebook: a tapped dictionary word can be quizzed, with the very line you met it in', () => {
  const st = defaultState(T0);
  tapped(st, ...AMAZED);
  assert.equal(lookupWord('惊讶'), null, 'not in the built-in list');
  assert.deepEqual(Lex.infoOf(st, '惊讶').syl, ['jīng', 'yà']);
  const kinds = new Set();
  seeded(4, () => {
    for (let i = 0; i < 80; i++) {
      const spec = R.quizCard(st, T0 + 20 * MIN, '惊讶');
      kinds.add(spec.qtype);
      assert.equal(spec.example.line.zh, '她非常惊讶。');
      if (spec.options && spec.qtype !== 'tone') assert.equal(spec.options.find((o) => o.correct).zh, '惊讶');
    }
    assert.ok(kinds.has('context') && kinds.has('meaning'), [...kinds].join());
    st.words['惊讶'].iv = 6;
    const cloze = Array.from({ length: 80 }, () => R.quizCard(st, T0 + 20 * MIN, '惊讶')).find((s) => s.qtype === 'cloze');
    assert.equal(cloze.example.line.en, 'She was amazed.');
    assert.deepEqual(cloze.clip, { vid: 'aaaaaaaaaaa', start: 4, end: 7 }, 'and the moment to watch again');
  });
  for (const zh of hsk(3, 5)) word(st, zh, { iv: 0, reps: 0 });
  const speed = seeded(2, () => R.speedSpec(st, T0 + 20 * MIN));
  assert.ok(speed.words.some((w) => w.zh === '惊讶'));
  assert.equal(R.reviewSpec(st, ['惊讶'], T0).clip.vid, 'aaaaaaaaaaa');
});

test('notebook: words without a meaning can\'t switch off the quizzes for all the others', () => {
  const st = defaultState(T0);
  for (let i = 0; i < 9; i++) word(st, `生${i}`, { due: T0 - (i + 1) * MIN }); // tapped offline: first in the queue, nothing known
  const good = hsk(3, 6);
  for (const zh of good) word(st, zh, { due: T0 - DAY });
  seeded(3, () => {
    for (let i = 0; i < 30; i++) {
      assert.ok(good.includes(R.quizCard(st, T0)?.word));
      assert.ok(R.speedSpec(st, T0)?.words.length >= 5);
      assert.ok(good.includes(R.reviewSpec(st, undefined, T0).word));
    }
  });
});

test('notebook: old saves without one still load, and only yours are kept when it is full', () => {
  const st = defaultState(T0);
  delete st.lex;
  assert.equal(Lex.infoOf(st, '惊讶'), null);
  assert.equal(Lex.wordOf(st, '惊讶').gloss, '');
  Lex.noteWord(st, '旧', { g: 'old' }, 1);
  Stars.star(st, '旧', {}, 1);
  for (let i = 0; i < Lex.MAX_LEX + 5; i++) Lex.noteWord(st, `词${i}`, { g: 'x' }, 10 + i);
  assert.equal(Object.keys(st.lex).length, Lex.MAX_LEX);
  assert.ok(st.lex['旧'], 'a starred word stays, however old');
  assert.equal(st.lex['词0'], undefined);
});

test('answer buttons: dictionary glosses are cut to what fits, and never show Chinese', () => {
  assert.equal(shortGloss('(coll.) to chat; (literary) temporarily'), 'to chat, temporarily');
  assert.equal(shortGloss('basket (只)'), 'basket');
  assert.equal(shortGloss('to know (someone); to recognize'), 'to know (someone)', 'a note that helps stays');
  assert.ok(shortGloss('classifier for gifts, newspaper, magazine, papers, reports, contracts etc').length <= 45);
});

// ── wrong answers worth telling apart ───────────────────────────────────────
test('wrong answers: a look-alike, then words you\'re learning or don\'t know yet; never one that is also right', () => {
  const st = defaultState(T0); // level 2.5: most HSK 1 and 2 words are known, so they could be ruled out
  const known = (zh) => K.pKnown(st, zh, lookupWord(zh)?.level) >= 0.75;
  seeded(6, () => {
    for (let i = 0; i < 60; i++) {
      const wrong = R.distractors(st, '环境', 3).map((w) => w.zh);
      assert.equal(new Set(wrong).size, 3);
      assert.ok(!wrong.some(known), `${wrong} could be ruled out`);
      assert.equal(R.distractors(st, '买', 3)[0].zh, '卖');
      assert.ok(!R.distractors(st, '买', 3, { lookalike: false, avoid: '我想卖书' }).some((w) => w.zh === '卖'), 'both could fit a gap');
      assert.ok(!R.distractors(st, '在', 3, { byEar: true }).some((w) => w.zh === '再'), 'you can\'t hear the difference');
      assert.ok(!R.distractors(st, '觉得', 3).some((w) => w.zh === '认为'), 'both mean "to think"');
    }
    for (const zh of ['护照', '签证']) word(st, zh);
    Lex.noteWord(st, '签证', { g: 'visa', py: 'qiān zhèng' });
    const wrong = R.distractors(st, '机场', 3).map((w) => w.zh);
    assert.ok(wrong.includes('签证') && (wrong.includes('护照') || !lookupWord('护照')), `${wrong}: your own words come first`);
  });
});

test('quiz: in a line the answer is what the word means there, not its first meaning in the list', () => {
  const st = defaultState(T0);
  K.lookup(st, '还', T0);
  Lex.noteWord(st, '还', { py: 'huán', g: lookupWord('还').gloss, moment: { item: 'x', line: '我[wǒ] 要[yào] 还[huán] 书[shū]', en: 'I have to return the book' } });
  const specs = seeded(3, () => Array.from({ length: 60 }, () => R.quizCard(st, T0, '还')).filter((s) => s.qtype === 'context'));
  assert.ok(specs.length > 5);
  for (const s of specs) assert.match(s.options.find((o) => o.correct).label, /give back/);
  // and the word itself is taught the way you tapped it: huán first, hái second
  assert.deepEqual([Lex.infoOf(st, '还').py, shortGloss(Lex.infoOf(st, '还').gloss)], ['huán', 'to give back, to return']);
  assert.match(Lex.infoOf(st, '还').gloss, /still/);
  assert.equal(Lex.infoOf(defaultState(T0), '还').py, 'hái');
});

test('quiz kinds follow the word: where you met it, then alone, then produce it; never word order for a new word', () => {
  const st = defaultState(T0);
  const zh = hsk(3, 60).find((w) => { const n = exampleFor(w)?.line.tokens.filter((t) => t.t === 'w').length; return n >= 3 && n <= 8; });
  const share = (iv) => seeded(8, () => {
    word(st, zh, { iv });
    const n = {};
    for (let i = 0; i < 500; i++) { const k = R.quizCard(st, T0, zh).qtype; n[k] = (n[k] || 0) + 1 / 500; }
    return n;
  });
  const fresh = share(0);
  assert.ok(!fresh.scramble && !fresh.cloze && !fresh.reverse, JSON.stringify(fresh));
  assert.ok(fresh.context > 0.3, JSON.stringify(fresh));
  const young = share(2);
  assert.ok(young.meaning + young.listen > 0.55 && !young.scramble, JSON.stringify(young));
  const older = share(6);
  assert.ok(older.reverse + older.cloze > 0.55, JSON.stringify(older));
});

// ── the learning slot ───────────────────────────────────────────────────────
const LINES = ['环境[huán jìng] 很[hěn] 好[hǎo]', '我[wǒ] 想[xiǎng] 参加[cān jiā] 比赛[bǐ sài]', '惊讶[jīng yà] 什么[shén me]'].map((l, i) => ({ start: i * 4 + 1, end: i * 4 + 4, tokens: parseLine(l), en: `Line ${i}` }));
const clip = (looked = []) => ({ spec: { type: 'video', video: { id: 'yt:v1', vid: 'aaaaaaaaaaa', title: 'Night market', ch: 'c', topics: ['food'], channel: {} } }, card: { looked: new Set(looked), seenLines: LINES } });
const WATCHED = { completed: true, dwell: 20000, expected: 20000 };

test('follow-up: a word you tapped comes first, and at HSK 2.5 it can be an HSK 3 word', () => {
  seeded(5, () => {
    for (let i = 0; i < 20; i++) {
      const st = defaultState(T0);
      const { spec, card } = clip();
      const w = R.noteFollowUp(st, R.newSession(T0), spec, card, WATCHED, T0);
      assert.ok(lookupWord(w.word).level === 3, w.word);
      tapped(st, ...AMAZED);
      const t = clip(['惊讶']);
      const fu = R.noteFollowUp(st, R.newSession(T0), t.spec, t.card, WATCHED, T0);
      assert.equal(fu.word, '惊讶');
      assert.equal(fu.info.gloss, AMAZED[1]);
      K.grade(st, '惊讶', 2, T0);
      assert.notEqual(R.noteFollowUp(st, R.newSession(T0), t.spec, t.card, WATCHED, T0 + DAY).word, '惊讶', 'asked yesterday: something else');
    }
  });
});

test('follow-up: a question you never got to comes back on your next visit, until it has been shown', () => {
  seeded(12, () => {
    const st = defaultState(T0);
    const { spec, card } = clip();
    const fu = R.noteFollowUp(st, R.newSession(T0), spec, card, WATCHED, T0);
    const saved = JSON.parse(JSON.stringify(st)); // …and the app is closed
    const visit = (state, now) => { const ses = R.newSession(now); return Array.from({ length: 6 }, () => R.nextCard(state, ses, { videos: [], now })); };
    const cards = visit(saved, T0 + DAY);
    const at = cards.findIndex((c) => c.queued);
    assert.ok(at >= 3, 'after a few cards to enjoy');
    assert.deepEqual([cards[at].word, cards[at].qtype], [fu.word, 'context']);
    assert.ok(saved.pendingFollowUp, 'planned is not shown yet');
    R.followUpShown(saved, cards[at]);
    assert.equal(saved.pendingFollowUp, null);
    const old = JSON.parse(JSON.stringify(st));
    assert.ok(!visit(old, T0 + 3 * DAY).some((c) => c.queued), 'after two days it makes no sense any more');
  });
});

/** Swipe through the paced feed the way js/feed.js does (cards planned four ahead), answering everything. */
function scroll({ seed, cards = 200, perVisit = 25, prepare = () => {}, tapEvery = 0 }) {
  return seeded(seed, () => {
    const st = defaultState(T0);
    st.onboarded = true;
    prepare(st);
    const { feed } = withSubtitles(400);
    const lessons = items.filter((i) => i.lines.length);
    const shown = [];
    const answers = [];
    let now = T0;
    for (let v = 0; shown.length < cards; v++, now += 11 * 3.6e6) {
      const ses = R.newSession(now);
      const plan = [];
      const fill = () => { for (let i = 0; i < 4; i++) plan.push(R.nextCard(st, ses, { videos: feed, now, pictures: ['猫', '狗'] })); };
      fill();
      for (let i = 0; i < perVisit; i++, now += 20e3) {
        if (i >= plan.length - 3) fill();
        const spec = plan[i];
        shown.push({ ...spec, visit: v, at: i });
        R.markShown(st, spec, now);
        const card = { looked: new Set(), seenLines: null };
        if (spec.type === 'video') {
          card.seenLines = lessons[(shown.length * 7) % lessons.length].lines.map((l, k) => ({ ...l, start: k * 3, end: k * 3 + 3 }));
          if (tapEvery && i % tapEvery === 0) {
            const t = card.seenLines.flatMap((l) => l.tokens).find((x) => x.t === 'w' && !x.name && lookupWord(x.zh)?.level >= 2);
            if (t) { K.lookup(st, t.zh, now); card.looked.add(t.zh); }
          }
        }
        const right = shown.length % 5 !== 0;
        for (const zh of spec.type === 'speed' ? spec.words.map((w) => w.zh) : ['quiz', 'review', 'starred'].includes(spec.type) ? [spec.word] : []) {
          if (R.testsWord(spec.qtype)) { answers.push({ zh, learning: K.status(st, zh) === K.LEARNING, looks: st.words[zh]?.looks || 0 }); K.grade(st, zh, right ? 2 : 0, now); }
        }
        R.learn(st, spec, { ...WATCHED }, now, ses);
        R.noteFollowUp(st, ses, spec, card, WATCHED, now);
      }
    }
    return { st, shown, answers };
  });
}
const isLearning = (s) => R.isLearningCard(s.type);

test('learning slot: with words waiting it goes to them, stays varied, and follow-ups don\'t take it over', () => {
  const runs = [1, 2, 3].map((seed) => scroll({ seed, prepare: (st) => { for (const zh of hsk(3, 60)) word(st, zh, { iv: 0, reps: 0, last: T0 - DAY }); }, tapEvery: 6 }));
  const shown = runs.flatMap((r) => r.shown);
  const slots = shown.filter(isLearning);
  assert.ok(shown.filter((s) => s.type === 'video').length >= 0.8 * shown.length, 'still a video feed');
  assert.ok(slots.filter((s) => s.queued).length <= 0.35 * slots.length, `${slots.filter((s) => s.queued).length} follow-ups of ${slots.length}`);
  for (const r of runs) assert.ok(new Set(r.shown.filter(isLearning).map((s) => s.type)).size >= 4, r.shown.filter(isLearning).map((s) => s.type).join());
  const answers = runs.flatMap((r) => r.answers);
  assert.ok(answers.filter((a) => a.learning && a.looks > 0).length >= 0.6 * answers.length, 'most answers are on words you tapped');
  assert.ok(answers.length >= 1.8 * slots.length, `${answers.length} answers from ${slots.length} cards`);
  // the same word isn't asked twice in a row while its first answer isn't in yet
  for (const r of runs) {
    const last = new Map();
    r.shown.forEach((s, i) => { for (const zh of s.type === 'speed' ? s.words.map((w) => w.zh) : ['quiz', 'review', 'starred'].includes(s.type) ? [s.word] : []) { if (last.get(zh)?.visit === s.visit) assert.ok(i - last.get(zh).i >= 12, `${zh} asked twice within ${i - last.get(zh).i} cards`); last.set(zh, { i, visit: s.visit }); } });
  }
});

test('recap: once a visit, after card 10, the words you tapped just now', () => {
  const st = defaultState(T0);
  const ses = R.newSession(T0);
  const { feed } = withSubtitles(60);
  const mine = hsk(3, 3);
  const plan = (n, now) => Array.from({ length: n }, () => R.nextCard(st, ses, { videos: feed, now }));
  seeded(9, () => {
    const before = plan(6, T0);
    mine.forEach((zh, i) => K.lookup(st, zh, T0 + i * MIN));
    const cards = [...before, ...plan(40, T0 + 15 * MIN)];
    const recaps = cards.filter((c) => c.recap);
    assert.equal(recaps.length, 1);
    assert.ok(cards.indexOf(recaps[0]) >= 10);
    assert.ok(mine.every((zh) => recaps[0].words.some((w) => w.zh === zh)), 'all three are in it');
    assert.equal(recaps[0].why, '⚡ Words you tapped just now');
    // taken back with the cards ahead (a setting changed), it comes again
    const ses2 = R.newSession(T0);
    ses2.count = 12;
    const snap = R.snapshotSession(ses2);
    assert.ok(R.recapSpec(st, ses2, T0 + 15 * MIN));
    ses2.recap = { n: 12, t: T0 + 15 * MIN };
    ses2.count = 40;
    assert.equal(R.recapSpec(st, ses2, T0 + 40 * MIN), null);
    // an app left open: tonight there is a new one, on what you tapped since
    K.lookup(st, mine[1], T0 + 10 * HOUR);
    const tonight = R.recapSpec(st, ses2, T0 + 10 * HOUR + 15 * MIN);
    assert.ok(tonight.recap && tonight.words.some((w) => w.zh === mine[1]));
    assert.ok(R.recapSpec(st, R.restoreSession(ses2, snap), T0 + 15 * MIN));
    // nothing tapped and nothing waiting: no recap
    const ses3 = R.newSession(T0);
    ses3.count = 12;
    assert.equal(R.recapSpec(defaultState(T0), ses3, T0), null);
  });
});

test('speed round: the first words in the queue, three answers, older words asked the other way round, one spot check', () => {
  const st = defaultState(T0);
  const [a, b, c, d, e, f, g, old, sure, unsure] = hsk(3, 10);
  [a, b, c, d, e, f, g].forEach((zh, i) => word(st, zh, { due: T0 - (i + 1) * MIN }));
  word(st, old, { iv: 6, due: T0 - 0.5 * MIN });
  K.setStatus(st, unsure, K.KNOWN, T0 - 31 * DAY); // marked known at setup, never asked
  word(st, sure, { s: K.KNOWN, iv: 30, due: T0 - DAY, reps: 5 });
  const spec = seeded(1, () => R.speedSpec(st, T0));
  assert.deepEqual(new Set(spec.words.map((w) => w.zh)), new Set([old, a, b, c, d, unsure]));
  for (const w of spec.words) {
    assert.equal(w.options.length, 3);
    assert.equal(w.options.filter((o) => o.correct).length, 1);
    assert.equal(w.ask, [old, unsure].includes(w.zh) ? 'word' : 'meaning');
    if (w.ask === 'word') assert.equal(w.options.find((o) => o.correct).label, w.zh);
  }
});

test('check-in: only words at your level the app can explain, and not on top of a long queue', () => {
  const st = defaultState(T0);
  const good = hsk(3, 8);
  for (const zh of [...good, '但', '熊出没']) st.words[zh] = { s: K.UNSEEN, iv: 0, due: 0, ease: 2.5, reps: 0, lapses: 0, seen: 3, pass: 3, looks: 0, last: T0, first: T0 };
  assert.deepEqual(new Set(R.checkinWords(st)), new Set(good));
  for (let i = 0; i < 31; i++) word(st, `词${i}`);
  assert.deepEqual(R.checkinWords(st), []);
});

// ── the cards and pages ─────────────────────────────────────────────────────
const DICT = { 惊讶: [['jīng yà', 'amazed; astonished; surprised']], 任何: [['rèn hé', 'any; whatever']], 机器人: [['jī qì rén', 'robot; android']] };
/** The full dictionary, as files: { word: [[pinyin, gloss]] } split over its pieces. `online` = false: nothing loads. */
const net = { online: true, piecesFail: false };
const asked = new Set(); // every file requested: a piece that was never loaded can be made to fail
globalThis.fetch = async (url) => {
  asked.add(url);
  if (!net.online) throw new Error('offline');
  if (net.piecesFail && /^data\/cedict\/\d/.test(url)) return { ok: false, json: async () => null };
  if (url === 'data/cedict/meta.json') return { ok: true, json: async () => ({}) };
  const words = Object.fromEntries(Object.entries(DICT).filter(([w]) => shardFile(shardOf(w)) === url));
  return { ok: url.startsWith('data/cedict/'), json: async () => words };
};
async function withApp(fn) {
  const clock = installClock();
  fakeDocument.body.replaceChildren();
  const state = defaultState(clock.now);
  state.onboarded = true;
  const spoken = [];
  const app = {
    state, spoken, progress: 0, onProgress() { this.progress++; }, store: { saveSoon() {} }, bus: new EventTarget(),
    tts: { result: 'done', speak(zh) { spoken.push(zh); return { promise: Promise.resolve(this.result), cancel() {} }; }, cancel() {}, prefetch() {} },
    feed: { nexted: 0, next() { this.nexted++; } },
  };
  try { await fn({ app, st: state, clock }); } finally { clock.restore(); }
}
const q = (el, sel) => (el.el || el).querySelector(sel);
const all = (el, sel) => (el.el || el).querySelectorAll(sel);
const button = (el, text) => all(el, 'button').find((b) => b.textContent.includes(text));
const EX = { item: null, line: { tokens: parseLine('我[wǒ] 要[yào] 买[mǎi] 书[shū]'), zh: '我要买书', en: 'I want to buy a book' } };
const quiz = (qtype, extra = {}) => ({ key: `q:${qtype}`, type: 'quiz', qtype, skill: R.QUIZ_SKILL[qtype], word: '买', info: lookupWord('买'), example: EX,
  options: [{ label: '买', py: 'mǎi', correct: true, zh: '买' }, { label: '卖', py: 'mài', correct: false, zh: '卖' }], ...extra });

test('quiz card: right after a hint counts as Hard; without one the answer and its pinyin stay hidden', async () => {
  await withApp(async ({ app, st, clock }) => {
    const grade = (use) => {
      word(st, '买', { iv: 5, la: clock.now - 5 * DAY, due: clock.now });
      const card = quizCard(app, quiz('reverse'));
      assert.equal(q(card, '.opt').textContent, '买', 'no pinyin on the answers');
      card.togglePlay();
      assert.deepEqual(app.spoken, [], 'a tap on the card must not say the answer');
      if (use) { click(button(card, 'Show pinyin')); assert.match(q(card, '.opt').textContent, /mǎi/); }
      click(q(card, '.opt'));
      app.spoken.length = 0;
      return st.words['买'].iv;
    };
    assert.equal(grade(false), 12.5);
    assert.equal(grade(true), 6);
  });
});

test('quiz card: tones and word order train that skill, and leave the word\'s reviews alone', async () => {
  await withApp(async ({ app, st }) => {
    word(st, '买', { iv: 12 });
    const card = quizCard(app, quiz('scramble', { options: undefined, tiles: [{ zh: '书', i: 1 }, { zh: '买', i: 0 }], answer: ['买', '书'] }));
    for (const t of ['书', '买']) click(all(card, '.scr-pool .tile').find((b) => b.textContent === t));
    click(button(card, 'Check'));
    assert.match(q(card, '.fb-title').textContent, /Not quite/);
    assert.deepEqual([st.words['买'].iv, st.words['买'].lapses], [12, 0]);
    assert.equal(st.skills.grammar.n, 1);
    assert.match(q(card, '.rv-ex').textContent, /要.*买.*书/, 'the right order is in the explanation');
  });
});

test('quiz card: after a mix-up both words are explained; the question folds away', async () => {
  await withApp(async ({ app, st }) => {
    word(st, '买');
    const card = quizCard(app, quiz('cloze'));
    assert.match(q(card, '.q-line').textContent, /＿＿/);
    click(all(card, '.opt')[1]);
    const mix = q(card, '.mixup').textContent;
    assert.match(mix, /买 mǎi to buy.*卖 mài to sell/);
    assert.match(mix, /十 on top/);
    assert.ok(card.el.classList.contains('answered'));
    assert.match(q(card, '.q-line').textContent, /买.*I want to buy a book/, 'the line is complete again, with its English');
    assert.equal(all(card, '.en-line').length, 1, 'and there is only one of it');
    // every part that only belongs to the question is marked to fold away
    for (const sel of ['.q-label', '.q-hintbtn']) assert.ok(all(card, sel).every((x) => x.classList.contains('q-ask')), sel);
  });
});

test('quiz card: a word nothing can say is shown instead of asked by ear', async () => {
  await withApp(async ({ app, clock }) => {
    app.tts.result = 'none';
    const card = quizCard(app, quiz('listen'));
    card.el.classList.add('active');
    card.activate();
    clock.tick(400);
    await flush();
    assert.match(q(card, '.q-word').textContent, /买/);
  });
});

test('a card that is too tall drops its small print first, and only scrolls if that is not enough', () => {
  const card = { el: new FEl('article'), body: { clientHeight: 400 } };
  const height = (full, compact) => Object.defineProperty(card.body, 'scrollHeight', { configurable: true, get: () => (card.el.classList.contains('compact') ? compact : full) });
  const state = () => { fitCard(card); return ['compact', 'tall'].filter((c) => card.el.classList.contains(c)).join(' '); };
  height(400, 300); assert.equal(state(), '');
  height(460, 390); assert.equal(state(), 'compact');
  height(700, 600); assert.equal(state(), 'compact tall');
  height(380, 300); assert.equal(state(), '', 'and it opens up again when there is room');
});

test('review card: a dictionary word shows its reading, meaning and line; the grades say when it really comes back', async () => {
  await withApp(async ({ app, st, clock }) => {
    tapped(st, ...AMAZED, clock.now - DAY);
    Object.assign(word(st, '惊讶'), { iv: 10, la: clock.now - DAY, due: clock.now + 9 * DAY }); // practised early
    const card = reviewCard(app, { key: 'r', type: 'review', word: '惊讶' });
    assert.equal(q(card, '.rv-front').textContent.includes('jīng'), false);
    assert.ok(q(card, '.grades').hidden && !q(card, '.rv-show').closest('.rv-scroll'), 'the button is under the part that can scroll');
    click(q(card, '.rv-show'));
    assert.match(q(card, '.rv-back').textContent, /jīng yà.*amazed/);
    assert.match(q(card, '.rv-ex').textContent, /Where you tapped it.*She was amazed.*Street magic/);
    assert.equal(q(card, '.grades').hidden, false);
    assert.deepEqual(all(card, '.grade').map((b) => b.querySelector('small').textContent), ['10 min', '9 days', '9 days', '9 days'], 'too early to earn a longer gap');
    // two quick presses are one answer
    card.onKey({ key: '1' });
    card.onKey({ key: '1' });
    assert.equal(st.words['惊讶'].lapses, 1);
    clock.tick(500);
    assert.equal(app.feed.nexted, 1);
  });
});

test('review card: a word tapped offline gets its meaning when it can; one no dictionary has is dropped for good', async () => {
  await withApp(async ({ app, st }) => {
    word(st, '任何');
    const card = reviewCard(app, { key: 'r1', type: 'review', word: '任何' });
    await flush();
    click(q(card, '.rv-front'));
    assert.match(q(card, '.rv-back').textContent, /rèn hé.*any/, 'pinyin and meaning both arrive');
    assert.equal(st.lex['任何'].g, 'any; whatever', 'and are kept');
    word(st, '玛莎');
    const none = reviewCard(app, { key: 'r2', type: 'review', word: '玛莎' });
    await flush();
    assert.match(q(none, '.rv-gloss').textContent, /Not in any dictionary/);
    assert.equal(K.status(st, '玛莎'), K.IGNORED);
    assert.equal(all(none, '.grade').length, 0);
    click(button(none, 'Next'));
    assert.equal(app.feed.nexted, 1);
    // you pressed "Learning" on one yourself: it stays, so it is graded like any other (or it would come back for ever)
    K.setStatus(st, '玛沙', K.LEARNING);
    const kept = reviewCard(app, { key: 'r2b', type: 'review', word: '玛沙' });
    await flush();
    assert.match(q(kept, '.rv-gloss').textContent, /Not in any dictionary/);
    click(q(kept, '.rv-show'));
    assert.equal(all(kept, '.grade').length, 4);
    net.online = false;
    word(st, '虾球');
    const later = reviewCard(app, { key: 'r3', type: 'review', word: '虾球' });
    await flush();
    net.online = true;
    assert.match(q(later, '.rv-gloss').textContent, /isn't on this device yet/);
    assert.equal(K.status(st, '虾球'), K.LEARNING, 'no connection proves nothing');
  });
});

test('review card: a word that keeps slipping away shows its line and its pieces before it asks', async () => {
  await withApp(async ({ app, st }) => {
    tapped(st, '机器人', 'robot', 'jī qì rén', '那个[nà ge] 机器人[jī qì rén] 会[huì] 唱歌[chàng gē]');
    Object.assign(st.words['机器人'], { lapses: 4, reps: 6 });
    const card = reviewCard(app, { key: 'r', type: 'review', word: '机器人' });
    await flush();
    const help = q(card, '.rv-help');
    assert.ok(q(help, '.zh-line'), 'the line it is from');
    assert.match(help.textContent, /人 person/);
    assert.ok(!help.textContent.includes('robot'), 'but not the answer');
    click(q(card, '.rv-show'));
    assert.equal(q(card, '.rv-help'), null);
  });
});

test('check-in card: the words you don\'t know are explained before they become reviews', async () => {
  await withApp(async ({ app, st, clock }) => {
    const card = checkinCard(app, { key: 'c', type: 'checkin', words: ['环境', '参加', '比赛'] });
    click(all(card, '.ci-word')[1]);
    click(button(card, 'Save'));
    assert.deepEqual(['环境', '参加', '比赛'].map((zh) => K.status(st, zh)), [K.LEARNING, K.KNOWN, K.LEARNING]);
    assert.deepEqual(all(card, '.spd-miss').map((r) => r.querySelector('.spd-zh').textContent), ['环境', '比赛']);
    assert.match(q(card, '.spd-miss').textContent, /huánjìng.*environment/);
    clock.tick(5000);
    assert.equal(app.feed.nexted, 0, 'time to read them');
    click(button(card, 'Next'));
    assert.equal(app.feed.nexted, 1);
  });
});

test('recap card: three answers by key, every answer counts, and the end says how today went', async () => {
  await withApp(async ({ app, st, clock }) => {
    const now = clock.now;
    tapped(st, ...AMAZED, now);
    for (const zh of ['环境', '参加']) K.lookup(st, zh, now);
    st.daily[todayKey(now)] = { newWords: 3 };
    const ses = R.newSession(now - 1);
    ses.count = 12;
    const spec = seeded(3, () => R.recapSpec(st, ses, now + 15 * MIN));
    const card = speedCard(app, spec);
    assert.match(q(card, '.spd-intro').textContent, /Words you tapped just now/);
    card.onKey({ key: 'Enter' });
    for (const w of spec.words) {
      const right = w.options.findIndex((o) => o.correct);
      card.onKey({ key: String((w.zh === '惊讶' ? (right + 1) % 3 : right) + 1) });
      clock.tick(1500);
    }
    assert.deepEqual([st.words['环境'].iv, st.words['参加'].iv, st.words['惊讶'].lapses], [1, 1, 1]);
    const end = q(card, '.spd-done').textContent;
    assert.match(end, /2\/3/);
    assert.match(end, /Today: 3 words met, 2 remembered/);
    assert.match(end, /2 come back tomorrow/);
    assert.match(q(card, '.spd-missbox').textContent, /惊讶.*amazed.*She was amazed.*Watch it/s, 'a missed word with its line and its moment');
    card.destroy();
  });
});

test('speed round: asked for the word, the answer isn\'t said before you pick', async () => {
  await withApp(async ({ app, st, clock }) => {
    word(st, '买', { iv: 6 });
    const w = { zh: '买', info: lookupWord('买'), ask: 'word', options: [{ label: '卖', correct: false }, { label: '买', correct: true }, { label: '书', correct: false }] };
    const card = speedCard(app, { key: 's', type: 'speed', words: [w], secs: 5 });
    card.togglePlay();
    assert.deepEqual(app.spoken, []);
    assert.match(q(card, '.spd-word').textContent, /to buy/);
    click(all(card, '.opt')[1]);
    assert.deepEqual(app.spoken, ['买']);
    clock.tick(1000);
    card.destroy();
  });
});

const openReview = (app) => { const root = new FEl('div'); const close = renderReview(app, root); return { root, close, zh: () => q(root, '.card .word-big')?.textContent, count: () => q(root, '.rv-count').textContent }; };
const answer = (page, clock, label) => { click(q(page.root, '.rv-show')); click(button(page.root, label)); clock.tick(250); };

test('Review page: a missed word comes back once a few cards later; minutes and the badge follow', async () => {
  await withApp(async ({ app, st, clock }) => {
    const mine = hsk(3, 7);
    mine.forEach((zh, i) => word(st, zh, { due: clock.now - (i + 1) * MIN }));
    const page = openReview(app);
    assert.equal(page.zh(), mine[0]);
    assert.equal(page.count(), '1 of 7');
    clock.tick(4000);
    const before = app.progress;
    answer(page, clock, 'Again');
    assert.equal(page.count(), '2 of 8');
    assert.ok(app.progress > before);
    const day = st.daily[todayKey(clock.now)];
    assert.ok(day.ms >= 4000 && day.ms < 6000 && day.cards === 1, JSON.stringify(day));
    const seen = [];
    for (let i = 0; i < 7; i++) { seen.push(page.zh()); answer(page, clock, i === 4 ? 'Again' : 'Good'); }
    assert.deepEqual(seen, [mine[1], mine[2], mine[3], mine[4], mine[0], mine[5], mine[6]], 'five cards later, and only once');
    assert.match(q(page.root, '.all-done').textContent, /Done for today.*8 reviewed · 75% right/);
    assert.ok(q(page.root, '.all-done').textContent.includes(mine[0]), 'the tricky one is named');
    assert.equal(all(page.root, '.rail-btn').length, 0, 'no Like and Save here');
    page.close();
  });
});

test('Review page: Undo puts the word, the day and the round back exactly', async () => {
  await withApp(async ({ app, st, clock }) => {
    const mine = hsk(3, 3);
    mine.forEach((zh, i) => word(st, zh, { due: clock.now - (i + 1) * MIN }));
    const page = openReview(app);
    answer(page, clock, 'Good');
    const copy = () => JSON.stringify([st.words, st.daily, st.skills]);
    const before = copy();
    assert.equal(page.zh(), mine[1]);
    answer(page, clock, 'Again');
    assert.notEqual(copy(), before);
    click(button(page.root, 'Undo'));
    assert.equal(copy(), before);
    assert.deepEqual([page.zh(), page.count()], [mine[1], '2 of 3']);
    assert.ok(q(page.root, '.rv-undo').hidden, 'one step back');
    answer(page, clock, 'Easy');
    answer(page, clock, 'Good');
    assert.match(q(page.root, '.all-done').textContent, /3 reviewed · 100% right/);
    page.close();
  });
});

test('Review page: a day\'s share, then "Done for today" with more if you want it', async () => {
  await withApp(async ({ app, st, clock }) => {
    for (const zh of hsk(3, 45)) word(st, zh, { due: clock.now - MIN });
    let page = openReview(app);
    assert.equal(page.count(), '1 of 20');
    for (let i = 0; i < 20; i++) answer(page, clock, 'Good');
    assert.match(q(page.root, '.all-done').textContent, /Done for today/);
    assert.equal(K.todayPortion(st, clock.now).left, 0);
    page.close();
    page = openReview(app); // back later: still done
    assert.match(q(page.root, '.all-done').textContent, /Done for today/);
    click(button(page.root, 'Keep going'));
    assert.equal(page.count(), '1 of 10');
    page.close();
    // practising starred words starts its own count
    Stars.star(st, '火锅', { py: 'huǒ guō', gloss: 'hotpot' });
    page = openReview(app);
    click(button(page.root, 'Practise starred'));
    assert.equal(page.count(), '1 of 1 · ⭐ 1');
    page.close();
  });
});

test('Words page: words outside the built-in list are listed, found and counted, and get their meaning', async () => {
  await withApp(async ({ app, st, clock }) => {
    tapped(st, ...AMAZED, clock.now - DAY);
    K.lookup(st, '机器人', clock.now - DAY); // no meaning saved
    K.expose(st, ['网速'], new Set(), clock.now); // only seen on screen: not yours
    const root = new FEl('div');
    const close = renderWords(app, root);
    const rows = () => all(root, '.word-row').map((r) => r.querySelector('.r-zh').textContent);
    const pick = (f) => click(all(root, '.filters .chip').find((c) => c.dataset.f === f));
    for (const f of ['learning', 'due', 'looked']) { pick(f); assert.deepEqual(new Set(rows()), new Set(['惊讶', '机器人']), f); }
    await flush();
    assert.match(all(root, '.word-row').find((r) => r.textContent.includes('机器人')).textContent, /robot/, 'looked up in the background');
    pick('all');
    const search = (text) => { const el = q(root, '.search'); el.value = text; for (const fn of el.listeners.input) fn({ target: el }); return rows(); };
    for (const text of ['惊讶', 'jingya', 'astonished']) assert.ok(search(text).includes('惊讶'), text);
    assert.ok(!search('网速').includes('网速'));
    const beyond = all(root, '.lv-row')[3].querySelector('.lv-bar').getAttribute('aria-label');
    assert.match(beyond, /^0 known, 2 learning/);
    close();
  });
});

test('notebook backfill: a shaky connection never drops a word, even when the dictionary\'s own list loaded', async () => {
  await withApp(async ({ app, st }) => {
    // Two rare characters whose dictionary pieces nothing has loaded yet, so this look-up has to fetch them.
    const rare = [];
    for (let c = 0x3400; rare.length < 2; c++) if (!asked.has(shardFile(shardOf(String.fromCodePoint(c))))) rare.push(String.fromCodePoint(c));
    const zh = rare.join('');
    word(st, zh);
    net.piecesFail = true;
    assert.equal(await lookUpWord(app, zh), null, 'not found proves nothing while its pieces fail to load');
    assert.equal(K.status(st, zh), K.LEARNING);
    net.piecesFail = false;
    assert.equal(await lookUpWord(app, zh), 'none');
    assert.equal(K.status(st, zh), K.IGNORED);
  });
});

test('notebook backfill: a few at a time, soonest reviews first; no dictionary has it: no longer a word to learn', async () => {
  await withApp(async ({ app, st, clock }) => {
    word(st, '亲手做', { reps: 0, last: clock.now }); // 亲, 手 and 做: not all of them here → in no dictionary
    word(st, '尼亚', { due: clock.now - MIN });
    Stars.star(st, '尼亚', { moment: { item: 'x', line: '尼亚[ní yà] 来[lái] 了[le]' } });
    assert.ok(await fillNotebook(app) >= 1);
    assert.equal(K.status(st, '亲手做'), K.IGNORED);
    assert.equal(K.status(st, '尼亚'), K.LEARNING, 'you starred it: it stays');
    assert.equal(await fillNotebook(app), 0, 'nothing is looked up twice');
    // you pressed "Learning" on it yourself: it stays, also when the app looks again at the next start
    K.setStatus(st, '亲手做', K.LEARNING, clock.now);
    await lookUpWord(app, '亲手做');
    assert.equal(st.words.亲手做.s, K.LEARNING);
    assert.equal(R.reviewSpec(st, ['尼亚'], clock.now).word, '尼亚', 'its line still makes a card');
  });
});

// ── looking again, ignoring, a connection that drops, the clock ─────────────
/** What js/main.js does with a word tapped outside the feed. → a function that stops it. */
function tapsLikeTheApp(app) {
  const on = (e) => { const w = e.target.closest?.('.w'); if (w?._tok && !w.closest('.q-line.locked, .word-sheet')) openWord(app, w._tok, { moment: momentOfLine(w) }); };
  fakeDocument.addEventListener('click', on);
  return () => { fakeDocument.removeEventListener('click', on); closeSheets(); };
}
const wordIn = (el, zh) => all(el, '.w').find((w) => w._tok?.zh === zh);
const theSheet = () => [...fakeDocument.body.querySelectorAll('.word-sheet')].at(-1);
const schedule = (r) => [r.s, r.iv, r.due];

test('looking at a card\'s word again once its answer is showing is not forgetting it', async () => {
  await withApp(async ({ app, st, clock }) => {
    const stop = tapsLikeTheApp(app);
    // Review page: show the answer, tap the word in its line, then grade
    word(st, '已经', { iv: 7.5, la: clock.now - 7.5 * DAY, due: clock.now - 1000, reps: 3 });
    const page = openReview(app);
    click(q(page.root, '.rv-show'));
    click(wordIn(page.root, '已经'));
    assert.ok(theSheet(), 'the pop-up still opens');
    closeSheets();
    click(button(page.root, 'Good'));
    assert.equal(st.words['已经'].iv, 18.8, 'what the button said');
    page.close();
    // a quiz answered early: the word in the explanation, straight away and through another word's pop-up
    word(st, '买', { iv: 10, la: clock.now - 3 * DAY, due: clock.now + 7 * DAY });
    const card = quizCard(app, quiz('cloze'));
    click(all(card, '.opt')[0]);
    const after = schedule(st.words['买']);
    click(wordIn(card, '买'));
    assert.deepEqual(schedule(st.words['买']), after);
    closeSheets();
    click(wordIn(card, '书'));
    assert.equal(st.words['书'].looks, 1, 'any other word on the card is looked up as usual');
    assert.ok(card.looked.has('书'));
    click(wordIn(theSheet(), '买'));
    assert.match(theSheet().textContent, /to buy/);
    assert.deepEqual(schedule(st.words['买']), after);
    closeSheets();
    // the starred card: the word is back in its line once you've picked
    word(st, '环境', { iv: 10, la: clock.now - 3 * DAY, due: clock.now + 7 * DAY });
    const starred = starredCard(app, { key: 's', type: 'starred', word: '环境', options: ['环境', '参加'], moment: { item: 'x', line: '这里[zhè lǐ] 的[de] 环境[huán jìng] 很[hěn] 好[hǎo]', en: '' } });
    click(all(starred, '.opt')[0]);
    const kept = schedule(st.words['环境']);
    click(wordIn(starred, '环境'));
    assert.deepEqual(schedule(st.words['环境']), kept);
    stop();
  });
});

test('a word tapped before the answer is showing still counts as looked up', async () => {
  await withApp(async ({ app, st, clock }) => {
    const stop = tapsLikeTheApp(app);
    word(st, '已经', { iv: 10, la: clock.now - 10 * DAY, due: clock.now - 1000, reps: 6, lapses: 4 }); // keeps slipping: its line shows first
    const card = reviewCard(app, { key: 'r', type: 'review', word: '已经' });
    click(wordIn(q(card, '.rv-help'), '已经'));
    closeSheets();
    click(q(card, '.rv-show'));
    click(button(card, 'Good'));
    assert.equal(st.words['已经'].iv, 4);
    clock.tick(500);
    card.destroy();
    stop();
  });
});

test('the recap\'s last screen: tapping a word you just answered leaves its reviews alone', async () => {
  await withApp(async ({ app, st, clock }) => {
    const stop = tapsLikeTheApp(app);
    tapped(st, ...AMAZED, clock.now - DAY);
    word(st, '非常', { iv: 10, la: clock.now - 3 * DAY, due: clock.now + 7 * DAY });
    const options = [{ label: 'a', correct: true }, { label: 'b', correct: false }];
    const card = speedCard(app, { key: 's', type: 'speed', recap: true, secs: 5, words: ['非常', '惊讶'].map((zh) => ({ zh, info: Lex.infoOf(st, zh), ask: 'meaning', options })) });
    card.togglePlay();
    card.onKey({ key: '1' });
    clock.tick(1500);
    card.onKey({ key: '2' });
    clock.tick(1500);
    const after = schedule(st.words['非常']);
    click(wordIn(q(card, '.spd-missbox'), '非常'));
    assert.ok(theSheet());
    assert.deepEqual(schedule(st.words['非常']), after);
    card.destroy();
    stop();
  });
});

test('"Ignore" from a review card stays: the grades give way to Next, and no answer brings the word back', async () => {
  await withApp(async ({ app, st, clock }) => {
    const stop = tapsLikeTheApp(app);
    word(st, '已经', { iv: 0, reps: 0, due: clock.now - MIN, last: clock.now });
    word(st, '买', { iv: 0, reps: 0, due: clock.now - 1000, last: clock.now - MIN });
    const page = openReview(app);
    assert.equal(page.zh(), '已经');
    click(q(page.root, '.rv-show'));
    click(wordIn(page.root, '已经'));
    click(button(theSheet(), 'Ignore'));
    assert.equal(all(page.root, '.grade').length, 0);
    click(button(theSheet(), 'Learning')); // changed your mind, before closing
    assert.equal(all(page.root, '.grade').length, 4);
    click(button(theSheet(), 'Ignore'));
    closeSheets();
    click(button(page.root, 'Next'));
    assert.equal(K.status(st, '已经'), K.IGNORED);
    assert.deepEqual([page.zh(), page.count()], ['买', '1 of 1'], 'on to the next word, and it doesn\'t count');
    assert.equal(st.words['已经'].reps, 0);
    page.close();
    stop();
    // a quiz or a speed round planned before the Ignore
    for (const q of [0, 1, 2, 3]) assert.equal(K.grade(st, '已经', q, clock.now).s, K.IGNORED);
    assert.equal(st.words['已经'].reps, 0);
    K.setStatus(st, '买', K.IGNORED);
    click(all(quizCard(app, quiz('reverse')), '.opt')[1]);
    assert.equal(K.status(st, '买'), K.IGNORED);
  });
});

/** Two built-in characters whose dictionary files nothing has loaded yet. */
const notLoaded = () => [...vocabulary().values()].filter((w) => w?.gloss && [...w.zh].length === 1 && !asked.has(shardFile(shardOf(w.zh)))).slice(0, 2).map((w) => w.zh).join('');

test('a word whose dictionary file did not load is not saved as a guess from its pieces', async () => {
  await withApp(async ({ app, st }) => {
    const zh = notLoaded();
    assert.equal([...zh].length, 2);
    DICT[zh] = [['zhēn de', 'the real meaning']];
    word(st, zh);
    net.piecesFail = true;
    assert.equal(await lookUpWord(app, zh), null, 'asked again another time');
    openWord(app, zh);
    await flush();
    assert.match(theSheet().textContent, /Made of/, 'the pop-up still shows its pieces');
    assert.equal(Lex.infoOf(st, zh), null, 'but no guess is kept, so nothing quizzes it');
    closeSheets();
    net.piecesFail = false;
    await lookUpWord(app, zh);
    assert.equal(Lex.infoOf(st, zh).gloss, 'the real meaning');
    delete DICT[zh];
  });
});

test('a joined word with no reading kept is read piece by piece, also one saved that way before', async () => {
  await withApp(async ({ app, st }) => {
    word(st, '看一下');
    await lookUpWord(app, '看一下');
    assert.deepEqual(Lex.infoOf(st, '看一下').syl, ['kàn', 'yí', 'xià']);
    word(st, '我们的');
    Lex.noteWord(st, '我们的', { g: 'we + (possessive)' }); // meaning but no reading: what was saved before
    await fillNotebook(app, ['我们的']);
    assert.deepEqual(Lex.infoOf(st, '我们的').syl, ['wǒ', 'men', 'de']);
  });
});

test('upgrade: the first answer to an old word, or a check on a known one, is not one of the day\'s new words', () => {
  const st = defaultState(T0);
  for (let i = 0; i < 8; i++) word(st, `旧${i}`, { reps: 4, iv: 3 }); // saved by the older app: no a1
  for (let i = 0; i < 5; i++) word(st, `新${i}`, { reps: 0, iv: 0 });
  K.setStatus(st, '好', K.KNOWN, T0 - 40 * DAY); // marked at setup
  for (let i = 0; i < 8; i++) K.grade(st, `旧${i}`, 2, T0);
  K.grade(st, '好', 2, T0);
  assert.equal(K.todayPortion(st, T0).words.filter((zh) => zh.startsWith('新')).length, 5);
});

test('answers given while the clock was set ahead don\'t count as today\'s for ever after', () => {
  const st = defaultState(T0);
  for (let i = 0; i < 60; i++) word(st, `词${i}`);
  for (let i = 0; i < 20; i++) K.grade(st, `词${i}`, 2, T0 + 365 * DAY);
  assert.deepEqual([K.todayPortion(st, T0).done, K.todayPortion(st, T0).left], [0, 20]);
  assert.equal(K.daySummary(st, T0).asked, 0);
  // and on a day that is really today, new words are counted as before
  for (let i = 0; i < 30; i++) word(st, `新${i}`, { reps: 0, iv: 0 });
  K.grade(st, '新0', 2, T0);
  assert.equal(K.todayPortion(st, T0).done, 1);
});

test('mix-up tips: 渴 has the water, 喝 the mouth', () => {
  const tip = mixUpTip('喝', '渴');
  assert.match(tip, /喝 \(hē, drink\) has a mouth 口/);
  assert.match(tip, /渴 \(kě, thirsty\) has water 氵/);
});
