// Unit tests for the pure logic. Run: npm test  (or: node --test tools/tests/)
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSyllable, isValidSyllable, numberedToMarked, joinSyllables, looseKey, toneKey } from '../../js/pinyin.js';
import { parseLine, parseBlock, plainText } from '../../js/text.js';
import { defaultState } from '../../js/store.js';
import * as K from '../../js/knowledge.js';
import * as R from '../../js/recommender.js';
import { items, wordInfo, searchWords, byId } from '../../js/content.js';
import { scoreAttempt, digitsToHan } from '../../js/speech.js';
import { detectPitch, pitchTrack } from '../../js/pitch.js';
import { parseSubtitles } from '../../js/importer.js';
import { parseYouTube, parseInstagram } from '../../js/youtube.js';
import { simulate } from './simulate.mjs';

test('pinyin parsing and conversion', () => {
  assert.deepEqual(parseSyllable('zhōng'), { base: 'zhong', tone: 1 });
  assert.deepEqual(parseSyllable('nǚ'), { base: 'nü', tone: 3 });
  assert.equal(parseSyllable('de').tone, 5);
  assert.ok(isValidSyllable('xiǎng') && !isValidSyllable('xiangg'));
  assert.equal(numberedToMarked('ni3 hao3 lv4 nv3 hui4 liu2 zhe5'), 'nǐ hǎo lǜ nǚ huì liú zhe');
  assert.equal(joinSyllables(['Xī', 'ān']), "Xī'ān");
  assert.equal(joinSyllables(['yì', 'diǎn', 'r']), 'yìdiǎnr');
  assert.equal(looseKey('Nǚ Ér'), 'nver');
  assert.equal(toneKey('hao3'), toneKey('hǎo'));
});

test('content mini-language', () => {
  const t = parseLine('我[wǒ] 想[xiǎng] 吃[chī] 火锅[huǒ guō|hotpot]！ 小美[Xiǎo Měi|@Xiaomei] KTV 里[lǐ]');
  assert.equal(plainText(t), '我想吃火锅！小美KTV里');
  assert.equal(t[3].gloss, 'hotpot');
  assert.ok(t[5].name && t[5].gloss === 'Xiaomei');
  const b = parseBlock('A: 你[nǐ] 好[hǎo]！ = Hi!\n// comment\n旁白[páng bái|narration]。 = Narration.');
  assert.equal(b.length, 2);
  assert.equal(b[0].speaker, 'A');
  assert.equal(b[1].en, 'Narration.');
});

test('corpus loads and words resolve', () => {
  assert.ok(items.length > 150);
  for (const it of items) assert.ok(it.lines.length || it.type === 'hanzi', it.id);
  const info = wordInfo({ zh: '觉得', py: ['jué', 'de'] });
  assert.equal(info.level, 2);
  assert.match(info.gloss, /feel/);
  assert.equal(wordInfo({ zh: '还', py: ['huán'] }).gloss, 'to give back; to return');
  assert.equal(searchWords('xihuan')[0].zh, '喜欢');
  assert.equal(searchWords('hao3')[0].zh, '好');
  assert.ok(byId.get('panda-ep1').series === 'panda-roommate');
});

test('knowledge: lookups, grading, graduation', () => {
  const st = defaultState();
  const now = Date.UTC(2026, 0, 1);
  K.lookup(st, '觉得', now);
  assert.equal(K.status(st, '觉得'), K.LEARNING);
  assert.deepEqual(K.dueWords(st, now + 11 * 60e3), ['觉得']);
  let t = now;
  for (const _ of [1, 2, 3, 4, 5]) { K.grade(st, '觉得', 2, t); t = st.words['觉得'].due; }
  assert.equal(K.status(st, '觉得'), K.KNOWN, `iv=${st.words['觉得'].iv}`);
  K.grade(st, '觉得', 0, t);
  assert.equal(K.status(st, '觉得'), K.LEARNING);
  // prior: an HSK 2 learner probably knows an HSK 1 word, probably not an HSK 3 one,
  // and words seen several times without a lookup drift towards "known"
  st.profile.level = 2;
  assert.ok(K.pKnown(st, '爸爸', 1) > 0.8);
  assert.ok(K.pKnown(st, '环境', 3) < 0.5);
  K.expose(st, ['环境', '环境', '环境', '环境'], new Set(), now);
  for (let i = 0; i < 5; i++) K.expose(st, ['环境'], new Set(), now);
  assert.ok(K.pKnown(st, '环境', 3) > 0.5);
});

test('placement marks a clearly-known level in bulk', () => {
  const st = defaultState();
  const lv1 = ['爱', '八', '爸爸', '杯子', '北京', '本', '不', '菜', '茶', '吃'];
  const lv2 = ['吧', '白', '百', '帮助', '报纸', '比', '别', '宾馆', '长', '唱歌'];
  const level = K.applyPlacement(st, { 1: { shown: lv1.slice(0, 8), unknown: new Set() }, 2: { shown: lv2.slice(0, 8), unknown: new Set(['宾馆', '报纸', '帮助']) } }, { 1: lv1, 2: lv2, 3: [] });
  assert.equal(K.status(st, '茶'), K.KNOWN); // not shown, but level 1 was clearly known
  assert.equal(K.status(st, '宾馆'), K.LEARNING);
  assert.equal(K.status(st, '唱歌'), K.UNSEEN); // level 2 only partly known → unshown words stay open
  assert.ok(level > 1.5 && level < 2.2, String(level));
});

test('recommender: produces a varied, interest-weighted feed without crashing', () => {
  R.setRandom(mulberry32(7));
  const r = simulate({ style: 'mix', interests: ['food'], cards: 160, likes: (t) => (t.includes('food') ? 0.7 : 0.1) });
  R.setRandom(Math.random);
  assert.ok(Object.keys(r.types).length >= 8, JSON.stringify(r.types));
  const sorted = Object.entries(r.topicCount).sort((a, b) => b[1] - a[1]).map(([t]) => t);
  assert.ok(sorted.slice(0, 3).includes('food'), sorted.join(','));
  assert.ok(r.st.profile.affinity.food > 0.2);
  assert.ok(r.st.series['panda-roommate']?.ep >= 2);
});

test('recommender: a session opens with a video (scroll), else something narrated (a reel, or a story in study mode)', () => {
  const st = defaultState();
  const v = { id: 'yt:a', vid: 'a', ch: 'x', title: 'Street food', channel: { name: 'X', kind: 'native' }, short: true, topics: ['food'], level: 2.5 };
  assert.equal(R.nextCard(st, R.newSession(), { videos: [v] }).type, 'video');
  assert.equal(R.nextCard(st, R.newSession(), { videos: [] }).type, 'reel');
  st.settings.feedStyle = 'study';
  assert.equal(R.nextCard(st, R.newSession(), { videos: [] }).type, 'clip');
});

test('learning signals move topic affinity both ways', () => {
  const st = defaultState();
  const spec = { type: 'clip', item: { id: 'x', topics: ['food'] } };
  R.learn(st, spec, { dwell: 20000, expected: 10000, liked: true });
  assert.ok(st.profile.affinity.food > 0);
  R.learn(st, { type: 'clip', item: { id: 'y', topics: ['work'] } }, { dwell: 400, expected: 10000 });
  assert.ok(st.profile.affinity.work < 0);
  R.learn(st, { type: 'clip', item: { id: 'z', topics: ['tech'] } }, { notInterested: true, dwell: 3000, expected: 10000 });
  assert.ok(st.profile.affinity.tech <= -0.3);
});

test('speech scoring', () => {
  assert.equal(digitsToHan('18'), '十八');
  assert.equal(digitsToHan('2026'), '二零二六');
  assert.equal(digitsToHan('105'), '一百零五');
  assert.equal(scoreAttempt('我想喝咖啡。', '我想喝咖啡').score, 100);
  const s = scoreAttempt('我想喝咖啡', '我想和咖啡');
  assert.equal(s.marks.filter((m) => !m.ok).map((m) => m.ch).join(''), '喝');
  assert.ok(s.score < 100 && s.score >= 60);
  assert.equal(scoreAttempt('一共十八块', '一共18块').score, 100);
});

test('pitch detection on synthetic tones', () => {
  const sr = 16000;
  const tone = (f, secs = 0.05) => Float32Array.from({ length: sr * secs }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / sr));
  for (const f of [110, 180, 260]) {
    const est = detectPitch(tone(f), sr);
    assert.ok(Math.abs(est - f) / f < 0.03, `${f} → ${est}`);
  }
  assert.equal(detectPitch(new Float32Array(800), sr), 0);
  // rising glide 150 → 250 Hz should produce a rising track
  const n = sr * 0.6;
  let phase = 0;
  const glide = Float32Array.from({ length: n }, (_, i) => { const f = 150 + (100 * i) / n; phase += (2 * Math.PI * f) / sr; return 0.5 * Math.sin(phase); });
  const tr = pitchTrack(glide, sr).filter((p) => p.f0);
  assert.ok(tr.at(-1).f0 - tr[0].f0 > 60);
});

test('subtitle + link parsing', () => {
  const cues = parseSubtitles('1\n00:00:01,000 --> 00:00:03,500\n你好！\nHello!\n\n2\n00:00:03,500 --> 00:00:04,000\n你好！\n');
  assert.equal(cues.length, 1);
  assert.equal(cues[0].end, 4);
  assert.equal(cues[0].en, 'Hello!');
  assert.deepEqual(parseYouTube('https://youtube.com/shorts/eBs07-whJLE?feature=share'), { id: 'eBs07-whJLE', short: true });
  assert.equal(parseYouTube('https://youtu.be/rQeLMuxikf0?t=42').start, 42);
  assert.equal(parseYouTube('https://example.com/watch?v=rQeLMuxikf0'), null);
  assert.deepEqual(parseInstagram('https://www.instagram.com/reel/C9abc_12-x/?igsh=1'), { code: 'C9abc_12-x', kind: 'reel' });
});

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('every lesson line and word has a recorded clip', async () => {
  const fs = await import('node:fs');
  const { lineCode, audioKey } = await import('../../js/voices.js');
  const db = JSON.parse(fs.readFileSync(new URL('../../data/audio.json', import.meta.url), 'utf8')).items;
  const missing = [];
  for (const it of items) for (const l of it.lines) if (!db[audioKey(lineCode(it, l), l.zh)]) missing.push(`${it.id}: ${l.zh}`);
  assert.deepEqual(missing, [], 'run `npm run audio`');
  for (const zh of ['觉得', '熊猫', '火锅']) assert.ok(db[`w|${zh}`], zh);
  for (const f of Object.values(db).slice(0, 50)) assert.ok(fs.existsSync(new URL(`../../audio/${f.f}.mp3`, import.meta.url)));
});

test('picture cards are planned when photos exist', () => {
  R.setRandom(mulberry32(3));
  const st = defaultState();
  const session = R.newSession();
  const seen = new Set();
  for (let i = 0; i < 80; i++) seen.add(R.nextCard(st, session, { videos: [], pictures: ['猫', '狗', '熊猫', '火锅', '西瓜'] }).type);
  R.setRandom(Math.random);
  assert.ok(seen.has('picture'));
});

test('scroll style is TikTok-paced: videos back to back, one learning card every few swipes', () => {
  R.setRandom(mulberry32(11));
  const order = [];
  const r = simulate({ interests: ['food', 'sports'], cards: 240, order });
  R.setRandom(Math.random);
  const n = (t) => r.types[t] || 0;
  const learning = order.filter((t) => !['video', 'reel', 'milestone'].includes(t)).length;
  assert.ok(n('video') >= 0.75 * 240, JSON.stringify(r.types)); // ≥ 75% real videos
  assert.ok(n('reel') >= 1 && n('reel') <= 0.08 * 240, JSON.stringify(r.types)); // reels: a little variety, not a staple
  assert.ok(learning >= 0.08 * 240 && learning <= 0.22 * 240, `learning cards ${learning}`);
  assert.ok(n('listen') + n('speed') + n('measure') + n('quiz') >= 8, JSON.stringify(r.types));
  // never two learning cards in a row, never a long stretch without one
  let run = 0;
  for (let i = 0; i < order.length; i++) {
    const learn = !['video', 'reel', 'milestone'].includes(order[i]);
    if (learn && i > 0) assert.ok(['video', 'reel', 'milestone'].includes(order[i - 1]) || order[i] === 'quiz', `back-to-back learning at ${i}: ${order.slice(i - 2, i + 1)}`);
    run = learn ? 0 : run + 1;
    assert.ok(run <= 14, `${run} cards without a learning card`);
  }
});

test('short visits still get learning cards: the pacing carries over from one visit to the next', () => {
  R.setRandom(mulberry32(7));
  const order = [];
  // 20 visits of 4 swipes each: fewer than the 5–8 cards between learning cards. Each used to start counting from
  // zero, so none of them ever reached one.
  simulate({ interests: ['food'], cards: 80, sessionEvery: 4, order });
  R.setRandom(Math.random);
  const learning = order.filter((t) => !['video', 'reel', 'milestone'].includes(t)).length;
  assert.ok(learning >= 6, `${learning} learning cards in 80: ${order.join(' ')}`);
  let run = 0;
  for (const t of order) { run = ['video', 'reel', 'milestone'].includes(t) ? run + 1 : 0; assert.ok(run <= 14, `${run} cards without a learning card`); }
  // what carries over is what you saw, kept with your progress
  const st = defaultState();
  R.markShown(st, { type: 'video', key: 'yt:a', video: { id: 'yt:a' } });
  R.markShown(st, { type: 'video', key: 'yt:b', video: { id: 'yt:b' } });
  assert.equal(st.pace.since, 2);
  R.markShown(st, { type: 'quiz', key: 'q:1', word: '好' });
  assert.equal(st.pace.since, 0);
  st.pace.since = 6;
  const ses = R.newSession();
  R.nextCard(st, ses, { videos: [] });
  assert.ok(ses.paceCarried);
});

test('seen cards stay seen: a reel shown (even if you reload right away) is not served again that week', () => {
  R.setRandom(mulberry32(5));
  const st = defaultState();
  const ses = R.newSession();
  const first = R.nextCard(st, ses, { videos: [] });
  assert.equal(first.type, 'reel');
  R.markShown(st, first); // on screen, then the page reloads before you swipe
  const again = R.nextCard(st, R.newSession(), { videos: [] });
  assert.notEqual(again.item.id, first.item.id);
  R.setRandom(Math.random);
});

test('videos not in Mandarin: shown only when Chinese subtitles are possible', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  const ses = R.newSession();
  const en = (id, extra = {}) => ({ id: `yt:${id}`, vid: id, ch: 'c', title: 'Clip', channel: { name: 'C', kind: 'english' }, short: true, topics: ['food'], ...extra });
  assert.ok(Number.isFinite(R.scoreVideo(st, en('unknown'), ses).score)); // no subtitles yet: still a candidate for the PC's wish list
  assert.equal(R.scoreVideo(st, en('none', { subNone: true }), ses).score, -Infinity); // the PC found no speech in it
  assert.ok(Number.isFinite(R.scoreVideo(st, en('ours', { subInfo: { l: 'en', n: 30, lv: [5, 3, 1, 1], w: '' } }), ses).score)); // our own subtitles
  const zh = { ...en('zh'), channel: { name: 'Z', kind: 'native' }, subNone: true };
  assert.ok(Number.isFinite(R.scoreVideo(st, zh, ses).score)); // spoken in Mandarin: fine without subtitles
  // Old saves carried YouTube-caption flags (state.cc). Nothing reads them any more.
  st.cc = { leftover: 0 };
  assert.ok(Number.isFinite(R.scoreVideo(st, en('leftover'), ses).score));
  R.setRandom(Math.random);
});

test('skills: accuracy, difficulty and weak-skill weighting', async () => {
  const S = await import('../../js/skills.js');
  const st = defaultState();
  assert.equal(S.difficulty(st, 'listening').toFixed(2), S.difficulty(st, 'tones').toFixed(2)); // no data → same
  for (let i = 0; i < 12; i++) { S.recordSkill(st, 'listening', i % 2 === 0); S.recordSkill(st, 'vocab', true); }
  assert.ok(S.accuracy(st, 'listening') < 0.7 && S.accuracy(st, 'vocab') > 0.9);
  assert.ok(S.difficulty(st, 'listening') < 0 && S.difficulty(st, 'vocab') > 0);
  assert.ok(S.needFactor(st, 'listening') > S.needFactor(st, 'vocab'));
  assert.equal(S.weakest(st).skill, 'listening');
  // weak listening → easier sentences
  const [lo] = R.listenRange(st);
  assert.ok(lo <= R.listenRange(defaultState())[0]);
});

test('drills: listening, speed round and measure words build valid cards', async () => {
  const { measureNouns, measurePhrase } = await import('../../js/content.js');
  R.setRandom(mulberry32(5));
  const st = defaultState();
  const ses = R.newSession();
  const l = R.listenSpec(st, ses);
  assert.equal(l.options.length, 3);
  assert.equal(l.options.filter((o) => o.correct).length, 1);
  assert.equal(l.options.find((o) => o.correct).label, l.line.en);
  const sp = R.speedSpec(st);
  assert.ok(sp.words.length >= 5 && sp.words.every((w) => w.options.filter((o) => o.correct).length === 1));
  const m = R.measureSpec(st, ses, { pictures: [] });
  assert.ok(m.noun.ok.has(m.answer) && m.options.includes(m.answer) && m.options.length === 4);
  assert.equal(m.options.filter((o) => m.noun.ok.has(o)).length, 1);
  R.setRandom(Math.random);
  const cat = measureNouns().find((n) => n.zh === '猫');
  assert.deepEqual(measurePhrase('只', cat), { zh: '一只猫', py: 'yì zhī māo' });
  assert.equal(measurePhrase('个', measureNouns().find((n) => n.zh === '人')).py, 'yí gè rén');
  // every reel has footage
  const fs = await import('node:fs');
  const footage = JSON.parse(fs.readFileSync(new URL('../../data/videos-cc.json', import.meta.url), 'utf8')).items;
  for (const it of items.filter((i) => i.type === 'reel')) assert.ok(footage[it.id]?.webm || footage[it.id]?.mp4, it.id);
});

test('word splitting uses the dictionary to fix the browser segmenter', async () => {
  const { refineSegments } = await import('../../js/importer.js');
  assert.deepEqual(refineSegments(['一起去', '长城']), ['一起', '去', '长城']);
  assert.deepEqual(refineSegments(['视', '频', '很', '好看']), ['视频', '很', '好看']);
  assert.deepEqual(refineSegments(['巧克力']), ['巧克力']); // unknown word stays whole
  assert.deepEqual(refineSegments(['太好', '吃', '了']), ['太', '好吃', '了']); // boundary moved
});

// (The subtitle-maker tests (made on this computer, shared requests, wish list, rate limits) moved to tools/tests/subs.test.mjs.)

test('video taste: channels you enjoy rise, untried channels get a look, skipped ones sink', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  const ses = R.newSession();
  const vid = (ch, id, title = 'Something fun') => ({ id: `yt:${id}`, vid: id, ch, title, channel: { name: ch, kind: 'english' }, short: true, topics: ['food'], pub: null });
  for (let i = 0; i < 6; i++) R.learn(st, { type: 'video', video: vid('loved', `l${i}`) }, { dwell: 30000, expected: 20000, completed: true, replays: 1 });
  for (let i = 0; i < 6; i++) R.learn(st, { type: 'video', video: vid('skipped', `s${i}`) }, { dwell: 600, expected: 20000 });
  const score = (ch) => R.scoreVideo(st, vid(ch, `new-${ch}`), ses).score;
  assert.ok(score('loved') > score('untried'), 'loved > untried');
  assert.ok(score('untried') > score('skipped'), 'untried > skipped');
  st.profile.channelAffinity.muted = -1; // "Fewer videos from this channel"
  assert.equal(score('muted'), -Infinity);
  R.setRandom(Math.random);
});

test('video taste: title words carry over between channels, and the session has momentum', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  const ses = R.newSession();
  const v1 = { id: 'yt:a', vid: 'a', ch: 'x', title: 'Insane Bangkok street food tour', channel: { name: 'X', kind: 'english' }, short: true, topics: ['food'] };
  const v2 = { id: 'yt:b', vid: 'b', ch: 'y', title: 'Cheapest street food in Bangkok', channel: { name: 'Y', kind: 'english' }, short: true, topics: ['travel'] };
  const v3 = { id: 'yt:c', vid: 'c', ch: 'y', title: 'Building a gaming PC', channel: { name: 'Y', kind: 'english' }, short: true, topics: ['travel'] };
  assert.deepEqual(R.titleTokens(v1), ['insane', 'bangkok', 'street', 'food', 'tour']);
  R.learn(st, { type: 'video', video: v1 }, { dwell: 40000, expected: 20000, completed: true, liked: true }, Date.now(), ses);
  assert.ok(R.keywordScore(st, v2) >= 0.09 && R.keywordScore(st, v3) === 0); // one liked video = a gentle nudge
  assert.ok(R.scoreVideo(st, v2, ses).score > R.scoreVideo(st, v3, ses).score);
  assert.ok(ses.boost.ch.x > 0.3 && ses.boost.topic.food > 0.2);
  R.nextCard(st, ses, { videos: [] });
  assert.ok(ses.boost.ch.x < 0.5); // fades card by card
  R.setRandom(Math.random);
});

test('subtitled videos: level from their own words, review words in context, no-Chinese penalty', () => {
  R.setRandom(() => 0.5);
  const st = defaultState();
  const ses = R.newSession();
  const base = { ch: 'c', channel: { name: 'C', kind: 'english' }, short: true, topics: ['food'], title: 'Clip' };
  const plain = { ...base, id: 'yt:p', vid: 'p' };
  const subbed = { ...base, id: 'yt:s', vid: 's', subInfo: { l: 'en', n: 30, lv: [20, 6, 2, 2], w: '觉得 好吃 视频' } };
  const noZh = { ...base, id: 'yt:n', vid: 'n', subNone: true };
  assert.ok(R.scoreVideo(st, subbed, ses).score > R.scoreVideo(st, plain, ses).score);
  assert.ok(R.scoreVideo(st, plain, ses).score > R.scoreVideo(st, noZh, ses).score);
  K.lookup(st, '觉得');
  K.lookup(st, '好吃');
  const later = Date.now() + 20 * 60e3;
  assert.deepEqual(R.reviewWordsIn(st, subbed, later).sort(), ['好吃', '觉得'].sort());
  const easy = R.subCoverage(st, { n: 10, lv: [10, 0, 0, 0] });
  const hard = R.subCoverage(st, { n: 10, lv: [2, 1, 1, 6] });
  assert.ok(easy > 0.8 && hard < 0.5);
  R.setRandom(Math.random);
});

test('follow-up: after a reel you watched, a quick check on one new word from it', () => {
  R.setRandom(mulberry32(9));
  const st = defaultState();
  const ses = R.newSession();
  const reel = items.find((i) => i.id === 'reel-octopus');
  const fu = R.noteFollowUp(st, ses, { type: 'reel', item: reel }, { looked: new Set() }, { dwell: 30000, expected: 25000, completed: true });
  assert.ok(fu && reel.lines.some((l) => l.tokens.some((t) => t.zh === fu.word)) && fu.info.gloss);
  // skimmed past → nothing queued
  const ses2 = R.newSession();
  assert.equal(R.noteFollowUp(st, ses2, { type: 'reel', item: reel }, { looked: new Set() }, { dwell: 2000, expected: 25000 }), null);
  ses.types = ['reel', 'video', 'video'];
  ses.count = 10;
  const spec = R.nextCard(st, ses, { videos: [] });
  assert.equal(spec.type, 'quiz');
  assert.equal(spec.qtype, 'context');
  assert.equal(spec.word, fu.word);
  assert.equal(spec.options.filter((o) => o.correct).length, 1);
  assert.match(spec.why, /From the reel “章鱼/);
  R.setRandom(Math.random);
});

// (The subtitle data tests (old caption-era records flagged for redo, line tidying) and the Python
// generator tests (tools/tests/test_subgen.py) moved to tools/tests/subs.test.mjs.)
