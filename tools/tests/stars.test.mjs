// ⭐ Starred words (js/stars.js): what a star keeps, how starred words lead (and come back sooner) in reviews, the
// "⭐ a word you starred" card the feed builds, and the pinyin of interjections like 嗯 ǹg. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../../js/stars.js');
const K = await import('../../js/knowledge.js');
const R = await import('../../js/recommender.js');
const { defaultState } = await import('../../js/store.js');
const { parseLine } = await import('../../js/text.js');
const P = await import('../../js/pinyin.js');

const LINE = '我[wǒ] 最[zuì] 喜欢[xǐ huan] 火锅[huǒ guō]！';
const at = (vid, start, extra = {}) => ({ vid, start, end: start + 2.5, line: LINE, en: 'I love hotpot the most!', title: 'Hotpot night', ...extra });

test('stars: a star keeps where you starred it; again elsewhere keeps that too; the same moment only once', () => {
  const st = defaultState();
  assert.deepEqual(S.star(st, '火锅', { py: 'huǒ guō', gloss: 'hotpot', moment: at('aaaaaaaaaaa', 10) }, 1000), { added: true, first: true });
  assert.equal(S.isStarred(st, '火锅'), true);
  assert.deepEqual(S.star(st, '火锅', { moment: at('aaaaaaaaaaa', 10.2) }, 2000), { added: false, first: false }, 'the same line of the same video');
  assert.deepEqual(S.star(st, '火锅', { moment: at('bbbbbbbbbbb', 3) }, 3000), { added: true, first: false });
  const e = st.starred['火锅'];
  assert.deepEqual(e.m.map((m) => m.vid), ['bbbbbbbbbbb', 'aaaaaaaaaaa'], 'newest first');
  assert.equal(e.py, 'huǒ guō');
  assert.equal(e.g, 'hotpot');
  assert.equal(e.last, 3000);
  for (let i = 0; i < 10; i++) S.star(st, '火锅', { moment: at('ccccccccccc', 20 + i * 5) }, 4000 + i);
  assert.equal(st.starred['火锅'].m.length, S.MAX_MOMENTS, 'a handful of moments per word');
  // a lesson line (no video) is a moment too; a star with no moment at all is fine
  assert.equal(S.star(st, '喜欢', { moment: { item: 'clip-1', line: LINE, title: 'A story' } }, 5000).added, true);
  assert.equal(S.star(st, '最', {}, 6000).added, false);
  assert.equal(S.starredCount(st), 3);
  assert.deepEqual(S.starredWords(st).map((x) => x.zh)[0], '最', 'most recent first');
  // nonsense moments are dropped, the star still counts
  assert.equal(S.cleanMoment({ vid: 'bad', start: 1, end: 2, line: '' }), null);
  assert.equal(S.cleanMoment({ vid: 'aaaaaaaaaaa', start: 5, end: 4, line: LINE }), null);
  assert.equal(S.cleanMoment({ line: '' }), null);
  assert.equal(S.cleanMoment({ item: 'x', line: LINE }).item, 'x');
});

test('stars: unstar, undo, forget one moment; the newest playable moment', () => {
  const st = defaultState();
  S.star(st, '火锅', { moment: at('aaaaaaaaaaa', 10) }, 1);
  S.star(st, '火锅', { moment: at('bbbbbbbbbbb', 3) }, 2);
  assert.deepEqual(S.starredClip(st, '火锅'), { vid: 'bbbbbbbbbbb', start: 3, end: 5.5 });
  assert.deepEqual(S.starredClip(st, '火锅', (vid) => vid === 'bbbbbbbbbbb'), { vid: 'aaaaaaaaaaa', start: 10, end: 12.5 }, 'a video that can\'t play is skipped');
  assert.equal(S.removeMoment(st, '火锅', at('bbbbbbbbbbb', 3)), true);
  assert.equal(S.isStarred(st, '火锅'), true, 'still starred');
  const gone = S.unstar(st, '火锅');
  assert.equal(S.isStarred(st, '火锅'), false);
  assert.equal(S.starredClip(st, '火锅'), null);
  S.restore(st, '火锅', gone);
  assert.equal(st.starred['火锅'].m.length, 1, 'Undo brings it back as it was');
  assert.equal(S.isStarred(st, 'constructor'), false, 'no prototype tricks');
  assert.equal(S.clockTime(62.7), '1:02');
  assert.equal(S.clockTime(3725), '1:02:05');
});

test('stars: a line kept as text draws again exactly (names and glosses included)', () => {
  const tokens = parseLine('我[wǒ] 去[qù] 沃尔玛[Wò ěr mǎ|@Walmart] 买[mǎi] 火锅[huǒ guō|hotpot]。');
  const again = parseLine(S.lineOf(tokens));
  assert.deepEqual(again, tokens);
});

test('reviews: starred words come first, and their gaps grow more slowly', () => {
  const st = defaultState();
  const now = 10 * 864e5;
  for (const zh of ['一', '二', '三']) { K.setStatus(st, zh, K.LEARNING, now - 1000); }
  st.words['一'].due = now - 3000;
  st.words['二'].due = now - 2000;
  st.words['三'].due = now - 1000;
  assert.deepEqual(K.dueWords(st, now), ['一', '二', '三']);
  S.star(st, '三');
  assert.deepEqual(K.dueWords(st, now), ['三', '一', '二'], 'the starred word leads, then the most overdue');
  // The first right answer brings both back tomorrow; from there the starred word's gaps grow more slowly…
  assert.equal(K.grade(st, '一', 2, now).iv, 1);
  assert.equal(K.grade(st, '三', 2, now).iv, 1);
  for (let i = 0; i < 3; i++) {
    const plain = K.grade(st, '一', 2, st.words['一'].due).iv;
    const starred = K.grade(st, '三', 2, st.words['三'].due).iv;
    assert.ok(starred < plain, `${starred} < ${plain}`);
  }
  // …but they do grow: it counts as known within eight right answers.
  let n = 4;
  while (K.status(st, '三') !== K.KNOWN && n < 9) { K.grade(st, '三', 2, st.words['三'].due); n++; }
  assert.ok(n <= 8, `${n} answers, ${st.words['三'].iv} days`);
});

test('feed: reviews replay where you starred a word; starring words in a video counts for it', () => {
  const st = defaultState();
  st.met = { 火锅: [{ vid: 'mmmmmmmmmmm', start: 1, end: 2, t: 1 }] };
  assert.equal(R.reviewClip(st, '火锅').vid, 'mmmmmmmmmmm', 'where you met it');
  S.star(st, '火锅', { moment: at('sssssssssss', 30) });
  assert.equal(R.reviewClip(st, '火锅').vid, 'sssssssssss', 'where you starred it wins');
  const spec = { type: 'video', video: { id: 'yt:abc', topics: ['food'], ch: 'c' } };
  const e1 = R.learn(defaultState(), spec, { dwell: 20000, expected: 40000 });
  const e2 = R.learn(defaultState(), spec, { dwell: 20000, expected: 40000, stars: 2 });
  assert.ok(e2 > e1, `${e2} > ${e1}`);
});

test('feed: "⭐ a word you starred": the line it was starred in, four words to pick from, not twice a day', () => {
  const st = defaultState();
  const now = 100 * 864e5;
  assert.equal(R.starredReady(st, now), false);
  S.star(st, '火锅', { moment: at('aaaaaaaaaaa', 10) }, now - 5000);
  S.star(st, '饺子', { moment: { item: 'x', line: '我[wǒ] 想[xiǎng] 吃[chī] 饺子[jiǎo zi]', en: 'I want dumplings' } }, now - 4000);
  S.star(st, '好看', {}, now - 3000); // no moment: can't make a card, but can be a choice
  assert.equal(R.starredReady(st, now), true);
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    const spec = R.starredSpec(st, { keys: new Set() }, now);
    assert.ok(spec, 'a card');
    assert.equal(spec.type, 'starred');
    assert.ok(['火锅', '饺子'].includes(spec.word), 'only words with a line');
    assert.ok(parseLine(spec.moment.line).some((t) => t.zh === spec.word), 'its line has the word');
    assert.equal(spec.options.length, 4);
    assert.ok(spec.options.includes(spec.word));
    assert.equal(new Set(spec.options).size, 4, 'no repeats');
    assert.ok(spec.options.every((o) => o === spec.word || !spec.moment.line.includes(o)), 'no option that is already in the line');
    assert.equal(spec.key, `starred:${spec.word}`);
    seen.add(spec.word);
  }
  assert.equal(seen.size, 2, 'both come up');
  assert.equal(R.starredSpec(st, { keys: new Set(['starred:火锅', 'starred:饺子']) }, now), null, 'not twice in one session');
  S.noteStarSeen(st, '火锅', true, now);
  S.noteStarSeen(st, '饺子', false, now);
  assert.equal(R.starredReady(st, now + 3600e3), false, 'shown in the last 12 hours: rests');
  assert.equal(R.starredReady(st, now + 13 * 3600e3), true);
  assert.deepEqual([st.starred['火锅'].ok, st.starred['饺子'].miss], [1, 1]);
});

test('feed: a starred word with a long line and a short one is asked with the one that fits a phone', () => {
  const st = defaultState();
  const long = `${'我[wǒ] 喜欢[xǐ huan] 吃[chī] '.repeat(8)}火锅[huǒ guō]`; // 42 characters
  S.star(st, '火锅', { moment: at('aaaaaaaaaaa', 10) }, 1000);
  S.star(st, '火锅', { moment: at('bbbbbbbbbbb', 20, { line: long }) }, 2000);
  assert.equal(R.starredSpec(st, null, 9e8).moment.vid, 'aaaaaaaaaaa');
  // only a long one: still asked (the card scrolls)
  const only = defaultState();
  S.star(only, '火锅', { moment: at('bbbbbbbbbbb', 20, { line: long }) }, 2000);
  assert.equal(R.starredSpec(only, null, 9e8).moment.vid, 'bbbbbbbbbbb');
});

test('feed: the starred gap never offers a second right answer, and leaves ignored words out', () => {
  const st = defaultState();
  const now = 100 * 864e5;
  const line = '我[wǒ] 今天[jīn tiān] 很[hěn] 高兴[gāo xìng]';
  S.star(st, '高兴', { moment: { item: 'x', line, en: 'I am very happy today.' } }, now - 5000);
  S.star(st, '快乐', {}, now - 4000); // "happy" too
  S.star(st, '环境', {}, now - 3000);
  S.star(st, '火锅', { gloss: 'hotpot' }, now - 2000);
  for (const zh of ['高兴', '快乐', '环境', '火锅']) K.setStatus(st, zh, K.LEARNING, now - 1000);
  for (let i = 0; i < 40; i++) {
    const spec = R.starredSpec(st, { keys: new Set() }, now);
    assert.equal(spec.options.length, 4);
    assert.ok(!spec.options.includes('快乐'), spec.options.join());
    assert.ok(spec.options.includes('环境') && spec.options.includes('火锅'), 'your other starred words are still the choices');
  }
});

test('feed: an ignored word makes no starred card, as the question or as a choice', () => {
  const st = defaultState();
  const now = 100 * 864e5;
  S.star(st, '高兴', { moment: { item: 'x', line: '我[wǒ] 很[hěn] 高兴[gāo xìng]' } }, now - 5000);
  S.star(st, '火锅', { gloss: 'hotpot' }, now - 2000);
  K.setStatus(st, '火锅', K.IGNORED, now);
  for (let i = 0; i < 40; i++) assert.ok(!R.starredSpec(st, { keys: new Set() }, now).options.includes('火锅'));
  K.setStatus(st, '高兴', K.IGNORED, now);
  assert.equal(R.starredReady(st, now), false, 'the only word with a line is ignored');
  assert.equal(R.starredSpec(st, { keys: new Set() }, now), null);
});

test('pinyin: the interjections 嗯 ǹg / ńg / ň and 呣 ḿ are valid, with their tones', () => {
  for (const [s, tone, base] of [['ǹg', 4, 'ng'], ['ńg', 2, 'ng'], ['ňg', 3, 'ng'], ['ň', 3, 'n'], ['ḿ', 2, 'm'], ['m̀', 4, 'm'], ['n̄g', 1, 'ng']]) {
    assert.equal(P.isValidSyllable(s), true, s);
    assert.equal(P.toneOf(s), tone, s);
    assert.equal(P.stripTones(s), base, s);
  }
  assert.equal(P.isValidSyllable('ǹgx'), false);
  assert.equal(P.toneOf('hǎo'), 3, 'ordinary syllables unchanged');
});
