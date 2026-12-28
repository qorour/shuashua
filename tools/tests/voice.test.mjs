// Tests for word meanings and word sounds: the full dictionary (tools/build-dict.mjs → data/cedict, read by
// js/cedict.js), recordings the PC makes on demand (tools/say.mjs), and the speech fallbacks in js/tts.js,
// which must never reach for a robotic system voice. Nothing here goes online: CC-CEDICT is a few sample lines
// and edge-tts is tools/tests/fake-edge-tts.mjs. Run: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_TTS = path.join(HERE, 'fake-edge-tts.mjs');
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shuashua-voice-test-')));
after(() => fs.rmSync(T, { recursive: true, force: true }));

const { parseEntry, buildShards, writeDict, dictReady, wordLookup } = await import('../build-dict.mjs');
const { joinSplitWords, rejoinRecord, toLine } = await import('../subs-lib.mjs');
const { SubsStore } = await import('../subs-core.mjs');
const { parseLine } = await import('../../js/text.js');
const C = await import('../../js/cedict.js');
const { createSay, cleanSayText, fileId, MAX_CHARS } = await import('../say.mjs');
const { VOICES } = await import('../../js/voices.js');

const SAMPLE = `# CC-CEDICT sample for tests
#! version=1
#! date=2026-12-01T09:00:00Z
學習 学习 [xue2 xi2] /to learn/to study/
學 学 [xue2] /to learn/to study/to imitate/science/-ology/
中文 中文 [Zhong1 wen2] /Chinese language/
長 长 [chang2] /length/long/forever/always/constantly/
長 长 [zhang3] /chief/head/elder/to grow/to develop/to increase/to enhance/
李 李 [Li3] /surname Li/
李 李 [li3] /plum/
个 个 [ge4] /variant of 個|个[ge4]/
個 个 [ge4] /individual/this/that/size/classifier for people or objects in general/
葡萄 葡萄 [pu2 tao5] /grape/CL:顆|颗[ke1],粒[li4],串[chuan4]/
女 女 [nu:3] /female/woman/daughter/
看 看 [kan4] /to see/to look at/to read/to watch/
一下 一下 [yi1 xia4] /(used after a verb) give it a go/one time/once/
這 这 [zhe4] /this/these/
裡 里 [li3] /lining/interior/inside/internal/also written 裏|里[li3]/
`;

// ── the dictionary builder ─────────────────────────────────────────────────
test('dictionary: CC-CEDICT lines become simplified words with marked pinyin and short glosses', () => {
  assert.deepEqual(parseEntry('學習 学习 [xue2 xi2] /to learn/to study/'), { zh: '学习', p: 'xué xí', g: 'to learn; to study', cl: [], name: false, pointer: false });
  assert.equal(parseEntry('女 女 [nu:3] /female/woman/').p, 'nǚ', 'u: is ü');
  assert.equal(parseEntry('葡萄 葡萄 [pu2 tao5] /grape/CL:顆|颗[ke1],粒[li4]/').p, 'pú tao', 'neutral tone has no mark');
  assert.deepEqual(parseEntry('葡萄 葡萄 [pu2 tao5] /grape/CL:顆|颗[ke1],粒[li4]/').cl, ['颗', '粒'], 'measure words, simplified');
  assert.equal(parseEntry('中文 中文 [Zhong1 wen2] /Chinese language/').name, true, 'capitalised pinyin = a proper noun');
  assert.equal(parseEntry('个 个 [ge4] /variant of 個|个[ge4]/').g, 'variant of 个', 'a pointer is tidied and kept when it is all there is');
  assert.equal(parseEntry('裡 里 [li3] /lining/interior/also written 裏|里[li3]/').g, 'lining; interior', 'pointers go when there is a real meaning');
  assert.equal(parseEntry('# a comment'), null);
  assert.equal(parseEntry('nonsense'), null);
  const long = parseEntry(`長 长 [chang2] /${Array.from({ length: 12 }, (_, i) => `meaning number ${i} is quite long`).join('/')}/`);
  assert.ok(long.g.length <= 130, `short enough: ${long.g.length}`);
});

test('dictionary: one entry per word, the real meaning beats a variant, common readings before names', () => {
  const { shards, words, header } = buildShards(SAMPLE);
  assert.equal(header.date, '2026-12-01T09:00:00Z');
  const get = (w) => shards[C.shardOf(w)][w];
  assert.equal(words, 12);
  assert.deepEqual(get('个'), [['gè', 'individual; this; that; size']], 'two traditional spellings, one simplified word');
  assert.deepEqual(get('李').map((e) => e[0]), ['lǐ', 'Lǐ'], 'plum first, the surname after');
  assert.equal(get('李')[1][2], 1, 'names are marked');
  assert.equal(get('长').length, 2, 'both readings of 长');
  assert.match(get('葡萄')[0][1], /grape \(measure word: 颗, 粒, 串\)/);
  for (const [i, shard] of shards.entries()) for (const w of Object.keys(shard)) assert.equal(C.shardOf(w), i, `${w} is in the file its first character points to`);
});

test('dictionary: written as 64 files + meta.json in one go, replacing an old build', async () => {
  const dir = path.join(T, 'site', 'data', 'cedict');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'stale.json'), '{}');
  assert.equal(dictReady(dir), false);
  const meta = await writeDict(SAMPLE, dir);
  assert.equal(dictReady(dir), true);
  assert.equal(meta.words, 12);
  assert.equal(meta.license, 'CC BY-SA 4.0', 'the licence travels with the files');
  const files = fs.readdirSync(dir).sort();
  assert.equal(files.length, C.SHARDS + 1);
  assert.ok(!files.includes('stale.json'), 'an old build is replaced, not mixed in');
  assert.ok(!fs.readdirSync(path.dirname(dir)).some((f) => f.includes('.tmp')), 'no half-written folder left behind');
  const shard = JSON.parse(fs.readFileSync(path.join(dir, `${String(C.shardOf('学习')).padStart(2, '0')}.json`), 'utf8'));
  assert.deepEqual(shard['学习'], [['xué xí', 'to learn; to study']]);
  await assert.rejects(writeDict('not a dictionary', path.join(T, 'empty')), /no dictionary entries/);
});

// ── names the word splitter cut up (沃 尔 玛) ────────────────────────────────
const JOIN_SAMPLE = `沃爾瑪 沃尔玛 [Wo4 er3 ma3] /Walmart, Wal-Mart (retailer)/
阿富汗 阿富汗 [A1 fu4 han4] /Afghanistan/Afghan/
葡萄 葡萄 [pu2 tao5] /grape/CL:顆|颗[ke1]/
我愛你 我爱你 [wo3 ai4 ni3] /I love you/
小米 小米 [xiao3 mi3] /millet/
小米 小米 [Xiao3 mi3] /Xiaomi (tech company)/
中國 中国 [Zhong1 guo2] /China/
馬克 马克 [Ma3 ke4] /Mark (name)/
`;
const joinLookup = (() => { const { shards } = buildShards(JOIN_SAMPLE); return (w) => (Object.hasOwn(shards[C.shardOf(w)], w) ? shards[C.shardOf(w)][w] : []).map(([p, g, n]) => ({ p, g, name: Boolean(n) })); })();
const joined = (line) => toLine(joinSplitWords(parseLine(line), joinLookup));

test('subtitles: a name cut into single characters is joined back, as a name with its English', () => {
  assert.equal(joined('我[wǒ] 去[qù] 沃[wò] 尔[ěr] 玛[mǎ]。'), '我[wǒ] 去[qù] 沃尔玛[Wò ěr mǎ|@Walmart] 。');
  const [, , name] = parseLine(joined('我[wǒ] 去[qù] 沃[wò] 尔[ěr] 玛[mǎ]'));
  assert.deepEqual([name.zh, name.name, name.gloss, name.py], ['沃尔玛', true, 'Walmart', ['Wò', 'ěr', 'mǎ']], 'shown as a name, never tracked as vocabulary');
  assert.equal(joined('阿[ā] 富[fù] 汗[hàn] 很[hěn] 远[yuǎn]'), '阿富汗[Ā fù hàn|@Afghanistan] 很[hěn] 远[yuǎn]');
  assert.equal(joined('马[mǎ] 克[kè] 说[shuō]'), '马克[Mǎ kè|@Mark] 说[shuō]', 'two characters, one of them not a word on its own');
  assert.equal(joined('吃[chī] 葡[pú] 萄[tao]'), '吃[chī] 葡萄[pú tao]', 'an ordinary word: joined, reading from the sentence, meaning from the dictionary');
});

test('subtitles: words you know stay separate, even when the dictionary has them as a phrase or a brand', () => {
  assert.equal(joined('我[wǒ] 爱[ài] 你[nǐ]'), '我[wǒ] 爱[ài] 你[nǐ]', '我爱你 is in the dictionary, but it\'s three words to tap');
  assert.equal(joined('小[xiǎo] 米[mǐ]'), '小[xiǎo] 米[mǐ]', 'millet before Xiaomi: not a name, and both characters are words');
  assert.equal(joined('中[zhōng] 国[guó] 人[rén]'), '中国[zhōng guó] 人[rén]', 'a name from the built-in list stays a word to learn');
  assert.equal(joined('沃[wò] 尔[ěr]，玛[mǎ]'), '沃[wò] 尔[ěr] ， 玛[mǎ]', 'never across punctuation');
  assert.equal(joined('超市[chāo shì] 沃尔玛[wò ěr mǎ]'), '超市[chāo shì] 沃尔玛[wò ěr mǎ]', 'words already whole are left alone');
  assert.deepEqual(joinSplitWords(parseLine('沃[wò] 尔[ěr] 玛[mǎ]'), null).length, 3, 'no dictionary: nothing changes');
  assert.deepEqual(joinSplitWords(parseLine('沃[wò] 尔[ěr] 玛[mǎ]'), () => { throw new Error('broken'); }).length, 3);
});

test('subtitles: records already made are fixed in place, once; the index follows', async () => {
  const rec = { v: 2, vid: 'AAAAAAAAAAA', lang: 'zh', src: 'gen', cues: [[0, 2, '我[wǒ] 去[qù] 沃[wò] 尔[ěr] 玛[mǎ]', 'I go to Walmart'], [2, 4, '我[wǒ] 爱[ài] 你[nǐ]', 'I love you']] };
  const next = rejoinRecord(rec, joinLookup);
  assert.equal(next.cues[0][2], '我[wǒ] 去[qù] 沃尔玛[Wò ěr mǎ|@Walmart]');
  assert.equal(next.cues[0][3], 'I go to Walmart', 'times and English kept');
  assert.equal(next.cues[1], rec.cues[1]);
  assert.equal(next.stats.n, 6, 'word count recounted (a name is one word)');
  assert.equal(rejoinRecord(next, joinLookup), null, 'nothing left to join');
  assert.equal(rejoinRecord(rec, null), null);
  const dir = path.join(T, 'subs-rejoin');
  const store = await new SubsStore(dir, { lockDir: path.join(T, 'subs-rejoin-lock') }).load();
  await store.put({ ...rec, stats: { n: 8, lv: [8, 0, 0, 0], w: '' } });
  await store.put({ ...rec, vid: 'BBBBBBBBBBB', cues: [rec.cues[1]], stats: { n: 3, lv: [3, 0, 0, 0], w: '' } });
  assert.equal(await store.rejoin(joinLookup, { skip: (id) => id === 'AAAAAAAAAAA' }), 0, 'a video being made right now is left alone');
  assert.equal(await store.rejoin(joinLookup), 1, 'only the record that changes is written');
  assert.equal((await store.read('AAAAAAAAAAA')).cues[0][2], '我[wǒ] 去[qù] 沃尔玛[Wò ěr mǎ|@Walmart]');
  assert.equal(store.index.videos.AAAAAAAAAAA.n, 6);
  assert.equal(await store.rejoin(joinLookup), 0, 'a second pass changes nothing');
  store.readOnly = true;
  assert.equal(await store.rejoin(joinLookup), 0);
});

test('dictionary: the tools read the built files directly (or know it isn\'t built)', () => {
  const lookup = wordLookup(path.join(T, 'site', 'data', 'cedict'));
  assert.deepEqual(lookup('学习'), [{ p: 'xué xí', g: 'to learn; to study', name: false }]);
  assert.deepEqual(lookup('中文'), [{ p: 'Zhōng wén', g: 'Chinese language', name: true }]);
  assert.deepEqual(lookup('不在'), []);
  assert.deepEqual(lookup('constructor'), []);
  assert.equal(wordLookup(path.join(T, 'nowhere')), null);
});

// ── the app side: lazy look-ups ────────────────────────────────────────────
/** fetch for the app's modules: serves files from `root` like the dev server; counts the requests. */
function serveFrom(root) {
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    const file = path.join(root, String(url).split('?')[0]);
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
    const text = fs.readFileSync(file, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  };
  return seen;
}

test('cedict.js: a file loads only when a word in it is looked up, once; a miss is asked again', async () => {
  const root = path.join(T, 'site');
  const seen = serveFrom(root);
  const hits = await C.cedict('长');
  assert.deepEqual(hits.map((e) => e.p), ['cháng', 'zhǎng']);
  assert.deepEqual(hits[1].syl, ['zhǎng']);
  assert.equal(seen.length, 1);
  await C.cedict('长');
  assert.equal(seen.length, 1, 'kept after the first load');
  assert.deepEqual(await C.cedict('不在'), [], 'not in it');
  assert.deepEqual(await C.cedict('hasOwnProperty'), [], 'no prototype tricks');
  assert.equal(await C.cedictAvailable(), true);
  // the dictionary isn't built (yet): nothing found, and the next look-up tries again
  const empty = path.join(T, 'no-site');
  const seen2 = serveFrom(empty);
  const word = '\u{9F98}'; // a character no earlier test has loaded the file for
  assert.deepEqual(await C.cedict(word), []);
  assert.deepEqual(await C.cedict(word), []);
  assert.equal(seen2.filter((u) => u.includes('cedict/')).length, 2, 'a miss is not remembered');
});

test('cedict.js: the reading that matches the subtitle\'s pinyin; common before names; words cut into known pieces', async () => {
  serveFrom(path.join(T, 'site'));
  const chang = await C.cedict('长');
  assert.equal(C.pickSense(chang, ['zhǎng']).g, 'chief; head; elder; to grow', 'by the token\'s pinyin');
  assert.equal(C.pickSense(chang, ['zhang']).p, 'zhǎng', 'tones ignored');
  assert.equal(C.pickSense(chang).p, 'cháng', 'else the first');
  assert.equal(C.pickSense(await C.cedict('李')).g, 'plum', 'a common word before a surname');
  assert.equal(C.pickSense([]), null);
  const lookup = async (piece) => { const e = C.pickSense(await C.cedict(piece)); return e ? { gloss: e.g, py: e.py } : null; };
  assert.deepEqual((await C.breakDown('看一下', lookup)).map((p) => [p.zh, p.at]), [['看', 0], ['一下', 1]]);
  assert.deepEqual((await C.breakDown('学习中文', lookup)).map((p) => p.zh), ['学习', '中文'], 'longest pieces first');
  assert.equal(await C.breakDown('学习', lookup), null, 'the whole word isn\'t a piece of itself (学 + 习 doesn\'t count: 习 is unknown)');
  assert.equal(await C.breakDown('看鳯', lookup), null, 'a piece nobody knows: no half answers');
  assert.equal(await C.breakDown('看', lookup), null, 'one character can\'t be cut');
  assert.equal(C.firstSense('to learn; to study'), 'to learn');
  assert.equal(C.firstSense('grape (measure word: 颗)'), 'grape');
  assert.equal(C.firstSense('to be awfully (busy etc)'), 'to be awfully (busy etc)', 'other brackets are part of the meaning');
  assert.equal(C.firstSense('(complement particle: 说得好)'), '(complement particle: 说得好)');
});

// ── recordings on demand (tools/say.mjs) ───────────────────────────────────
test('say: only short Chinese text; the same file name as the lesson recordings (tts_render.py)', () => {
  assert.equal(cleanSayText(' 学习 '), '学习');
  assert.equal(cleanSayText('hello'), null, 'no Chinese in it');
  assert.equal(cleanSayText(''), null);
  assert.equal(cleanSayText('好'.repeat(MAX_CHARS + 1)), null, 'too long');
  assert.equal(cleanSayText('学\u0000习'), '学习', 'control characters dropped');
  const py = spawnSync('python3', ['-c', 'import hashlib,sys; v,r,p,t=sys.argv[1:]; print(hashlib.sha1(f"{v}|{r}|{p}|{t}".encode("utf-8")).hexdigest()[:12])', VOICES.w.voice, VOICES.w.rate, VOICES.w.pitch || '', '学习'], { encoding: 'utf8' });
  if (py.status === 0) assert.equal(fileId(VOICES.w, '学习'), py.stdout.trim(), 'same id as tools/tts_render.py file_id()');
});

test('say: records once (two taps at once = one recording), keeps the list, plays from then on', async () => {
  const dir = path.join(T, 'say1');
  const log = path.join(T, 'say1.log');
  process.env.FAKE_TTS_LOG = log;
  process.env.FAKE_TTS_MS = '60';
  const made = [];
  try {
    const say = await createSay({ cmd: [process.execPath, FAKE_TTS], enabled: true, dir: path.join(dir, 'x'), indexFile: path.join(dir, 'audio-more.json'), onNew: (k) => made.push(k) });
    const [a, b] = await Promise.all([say.say('学习'), say.say('学习')]);
    const id = fileId(VOICES.w, '学习');
    assert.deepEqual(a, { ok: true, f: `x/${id}` });
    assert.deepEqual(b, a);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1, 'one recording for two taps');
    assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')), { voice: VOICES.w.voice, rate: VOICES.w.rate, pitch: '+0Hz', text: '学习' }, 'the word voice, slowed like the lesson words');
    assert.ok(fs.existsSync(path.join(dir, 'x', `${id}.mp3`)));
    assert.ok(!fs.readdirSync(path.join(dir, 'x')).some((f) => f.endsWith('.part')), 'no half-written file');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'audio-more.json'), 'utf8')), { v: 1, items: { 'w|学习': { f: `x/${id}` } } });
    assert.deepEqual(made, ['w|学习']);
    assert.deepEqual(await say.say('学习'), a, 'already there');
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
    assert.equal((await say.say('你好', 'n')).ok, true, 'a line, in the narrator\'s voice');
    assert.equal((await say.say('hello')).status, 400);
    assert.equal((await say.say('学习', 'nobody')).status, 400, 'unknown voice');
    assert.equal((await say.say('学习', '__proto__')).status, 400);
    // a restart remembers what was made
    const again = await createSay({ cmd: [process.execPath, FAKE_TTS], enabled: true, dir: path.join(dir, 'x'), indexFile: path.join(dir, 'audio-more.json') });
    assert.equal(again.status().made, 2);
    assert.deepEqual(await again.say('学习'), a);
  } finally { delete process.env.FAKE_TTS_LOG; delete process.env.FAKE_TTS_MS; }
});

test('say: no internet → a quick "no", and it doesn\'t keep trying on every tap', async () => {
  const dir = path.join(T, 'say2');
  const log = path.join(T, 'say2.log');
  process.env.FAKE_TTS_LOG = log;
  process.env.FAKE_TTS_FAIL = '1';
  try {
    const say = await createSay({ cmd: [process.execPath, FAKE_TTS], enabled: true, dir: path.join(dir, 'x'), indexFile: path.join(dir, 'audio-more.json') });
    const r = await say.say('学习');
    assert.equal(r.ok, false);
    assert.equal(r.status, 503);
    assert.match(r.detail, /Cannot connect/);
    assert.match(say.status().failing, /Cannot connect/, 'the app is told, and stops asking');
    const again = await say.say('中文');
    assert.equal(again.status, 503);
    assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1, 'no second attempt right away');
    assert.ok(!fs.existsSync(path.join(dir, 'audio-more.json')), 'nothing listed');
    const off = await createSay({ cmd: ['/nowhere/edge-tts'], dir: path.join(dir, 'x'), indexFile: path.join(dir, 'audio-more.json') });
    assert.equal(off.enabled, false);
    assert.equal((await off.say('学习')).status, 503);
  } finally { delete process.env.FAKE_TTS_LOG; delete process.env.FAKE_TTS_FAIL; }
});

// ── speech fallbacks (js/tts.js) ───────────────────────────────────────────
class FakeAudio {
  static last = null;
  constructor() { this.src = ''; this.currentTime = 0; this.played = []; FakeAudio.last = this; }
  play() { this.played.push(this.src); return Promise.resolve(); }
  pause() {}
}
function speechEnv(voices) {
  const spoken = [];
  class Utterance { constructor(text) { this.text = text; } }
  const synth = {
    getVoices: () => voices,
    addEventListener() {},
    speak(u) { spoken.push({ text: u.text, voice: u.voice?.name }); this.speaking = true; queueMicrotask(() => { u.onstart?.(); u.onend?.(); }); },
    cancel() {},
    speaking: false,
    paused: false,
  };
  globalThis.window = { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance };
  globalThis.speechSynthesis = synth;
  globalThis.SpeechSynthesisUtterance = Utterance;
  globalThis.Audio = FakeAudio;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  return spoken;
}
const ESPEAK = { name: 'Chinese (Mandarin) eSpeak', voiceURI: 'espeak-zh', lang: 'zh-CN', localService: true };
const GOOGLE = { name: 'Google 普通话（中国大陆）', voiceURI: 'google-zh', lang: 'zh-CN', localService: false };
const { TTS } = await import('../../js/tts.js');
async function makeTTS(voices, files = {}) {
  const spoken = speechEnv(voices);
  globalThis.fetch = async (url) => {
    const body = files[String(url)];
    return body ? { ok: true, json: async () => body } : { ok: false, json: async () => null };
  };
  const tts = new TTS();
  await tts.ready;
  return { tts, spoken };
}

test('speech: a word with no recording is never said by a robotic voice: the answer is "none"', async () => {
  const { tts, spoken } = await makeTTS([ESPEAK]);
  assert.equal(tts.roboticOnly, true);
  assert.equal(tts.hasVoice, false, 'eSpeak doesn\'t count as a voice');
  assert.equal(await tts.speak('学习', { code: 'w' }).promise, 'none');
  assert.deepEqual(spoken, []);
  assert.equal(tts.canSpeak('学习', 'w'), false);
  // a line with no recording runs silent (its karaoke still moves), not robotic
  const line = tts.speak('我想学习中文', { code: 'n', rate: 50 });
  assert.equal(await line.promise, 'done');
  assert.deepEqual(spoken, []);
  // a word never, even if you picked that voice in Settings; other text only if you picked it
  assert.equal(await tts.speak('学习', { code: 'w', voiceURI: 'espeak-zh' }).promise, 'none');
  assert.deepEqual(spoken, []);
  assert.equal(await tts.speak('我想学习中文', { code: 'n', voiceURI: 'espeak-zh' }).promise, 'done');
  assert.deepEqual(spoken.map((s) => s.voice), [ESPEAK.name]);
});

test('speech: Chrome on Linux, eSpeak\'s voices don\'t say "eSpeak" in their names, and are still never used', async () => {
  const ua = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' }, configurable: true, writable: true });
  try {
    // what speechSynthesis.getVoices() lists in Google Chrome on a PC with speech-dispatcher + espeak-ng
    const linux = (name) => ({ name, voiceURI: name, lang: 'cmn', localService: true });
    const { tts, spoken } = await makeTTS([linux('Chinese (Mandarin, latin as English)'), linux('Chinese (Mandarin, latin as English)+Alicia'), linux('Mandarin')]);
    assert.equal(tts.roboticOnly, true);
    assert.equal(tts.hasVoice, false);
    assert.equal(await tts.speak('学习', { code: 'w' }).promise, 'none');
    assert.equal(await tts.speak('学习', { code: 'w', gender: 'm' }).promise, 'none');
    assert.deepEqual(spoken, []);
    // Chrome's own Google voice (online) is a natural one: that's used
    const g = await makeTTS([linux('Chinese (Mandarin, latin as English)+Adam'), GOOGLE]);
    assert.equal(await g.tts.speak('学习', { code: 'w' }).promise, 'done');
    assert.deepEqual(g.spoken.map((s) => s.voice), [GOOGLE.name]);
    // Apple's Eloquence voices (iPhone, Mac) are just as hard to understand in Chinese
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)' }, configurable: true, writable: true });
    const apple = (name) => ({ name, voiceURI: `com.apple.eloquence.zh-CN.${name}`, lang: 'zh-CN', localService: true });
    const ios = await makeTTS([apple('Eddy'), apple('Grandma'), { name: 'Tingting', voiceURI: 'com.apple.voice.compact.zh-CN.Tingting', lang: 'zh-CN', localService: true }]);
    assert.equal(await ios.tts.speak('学习', { code: 'w' }).promise, 'done');
    assert.deepEqual(ios.spoken.map((s) => s.voice), ['Tingting']);
  } finally {
    if (ua) Object.defineProperty(globalThis, 'navigator', ua); else delete globalThis.navigator;
  }
});

test('speech: a natural device voice says words that have no recording', async () => {
  const { tts, spoken } = await makeTTS([ESPEAK, GOOGLE]);
  assert.equal(tts.hasVoice, true);
  assert.equal(await tts.speak('学习', { code: 'w' }).promise, 'done');
  assert.deepEqual(spoken.map((s) => s.voice), [GOOGLE.name], 'the natural one, not eSpeak');
  // a male part with only eSpeak's "male" voice installed still gets the natural one
  tts.speak('你好', { code: 'm', gender: 'm' });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(spoken.at(-1).voice, GOOGLE.name);
});

test('speech: on the PC, a word with no recording is recorded once, played, and kept', async () => {
  const id = 'abcdef123456';
  const { tts, spoken } = await makeTTS([ESPEAK], { 'data/audio-more.json': { v: 1, items: { 'w|中文': { f: 'x/0123456789ab' } } } });
  assert.deepEqual(tts.recordedFor('中文', 'w'), { f: 'x/0123456789ab' }, 'recordings made earlier (and sent to GitHub) are known at start');
  const asked = [];
  const states = [];
  let ready = true;
  tts.recorder = { ready: () => ready, make: async (text, code) => { asked.push([text, code]); return { f: `x/${id}` }; } };
  assert.equal(tts.canSpeak('学习', 'w'), true);
  const ctl = tts.speak('学习', { code: 'w', onRecording: (on) => states.push(on) });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, [['学习', 'w']]);
  assert.deepEqual(states, [true, false], '"recording…" while the PC works on it');
  assert.equal(FakeAudio.last.src, `audio/x/${id}.mp3`);
  FakeAudio.last.onended();
  assert.equal(await ctl.promise, 'done');
  assert.deepEqual(spoken, [], 'never eSpeak');
  // next time it plays at once, no second recording
  tts.speak('学习', { code: 'w' });
  assert.equal(asked.length, 1);
  assert.equal(FakeAudio.last.src, `audio/x/${id}.mp3`);
  // the PC can't record (offline, or the deployed site): straight to the next option
  ready = false;
  assert.equal(await tts.speak('看', { code: 'w' }).promise, 'none');
  assert.equal(asked.length, 1);
  // the recording fails: a natural voice if there is one, else "none"
  ready = true;
  tts.recorder.make = async () => null;
  assert.equal(await tts.speak('这里', { code: 'w' }).promise, 'none');
  // tapping something else meanwhile cancels the first one; its recording is still kept for later
  let finish;
  tts.recorder.make = () => new Promise((r) => { finish = r; });
  const first = tts.speak('葡萄', { code: 'w' });
  tts.cancel();
  assert.equal(await first.promise, 'canceled');
  finish({ f: 'x/fedcba654321' });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(tts.recordedFor('葡萄', 'w'), { f: 'x/fedcba654321' });
  assert.ok(tts.allFiles().includes('x/fedcba654321'), '"Save all audio for offline" includes them');
});

// ── what may go to GitHub (the repo is public) ──────────────────────────────
const recorder = async (name, extra = {}) => {
  const dir = path.join(T, name);
  const opts = { cmd: [process.execPath, FAKE_TTS], enabled: true, dir: path.join(dir, 'x'), indexFile: path.join(dir, 'audio-more.json'), localDir: path.join(dir, 'local'), ...extra };
  const listed = () => (fs.existsSync(opts.indexFile) ? Object.keys(JSON.parse(fs.readFileSync(opts.indexFile, 'utf8')).items) : []);
  const shared = () => (fs.existsSync(opts.dir) ? fs.readdirSync(opts.dir) : []);
  return { say: await createSay(opts), opts, listed, shared };
};

test('say: text of yours is recorded for this PC only: neither listed nor in the folder that goes to GitHub', async () => {
  const dictDir = path.join(T, 'say3-dict', 'cedict');
  await writeDict('鳳梨酥 凤梨酥 [feng4 li2 su1] /pineapple cake/\n', dictDir);
  process.env.CEDICT_DIR = dictDir;
  try {
    const { say, opts, listed, shared } = await recorder('say3');
    const yours = '小王，我的新地址是和平路十二号'; // narrating a card made from a pasted message
    const r = await say.say(yours, 'n');
    assert.deepEqual(r, { ok: true, f: `x/${fileId(VOICES.n, yours)}` }, 'it plays like any other');
    assert.ok(fs.existsSync(path.join(opts.localDir, `${fileId(VOICES.n, yours)}.mp3`)));
    assert.equal((await say.say('王小明欧阳', 'w')).ok, true); // a "word" no dictionary knows: a name, or a whole line
    assert.equal((await say.say('我明天去看他', 'w')).ok, true);
    assert.deepEqual([listed(), shared()], [[], []]);
    assert.deepEqual(await say.say(yours, 'n'), r, 'kept: not recorded again');
    assert.equal(say.status().made, 3);
    // what ships with the app, and single words, go along to the phone
    const { items } = await import('../../js/content.js');
    const line = items[0].lines[0];
    assert.equal((await say.say(line.zh, 'f')).ok, true);
    assert.equal((await say.say('学习', 'w')).ok, true);
    assert.equal((await say.say('凤梨酥', 'w')).ok, true, 'a word of the full dictionary');
    assert.deepEqual(listed().sort(), [`f|${line.zh}`, 'w|学习', 'w|凤梨酥'].sort());
    assert.equal(shared().length, 3);
  } finally { delete process.env.CEDICT_DIR; }
});

test('say: a line recorded before they were kept apart leaves what goes to GitHub at the next start', async () => {
  const { opts, listed, shared } = await recorder('say4');
  const yours = '我的银行在和平路';
  fs.mkdirSync(opts.dir, { recursive: true });
  fs.writeFileSync(path.join(opts.dir, '0123456789ab.mp3'), 'yours');
  fs.writeFileSync(path.join(opts.dir, 'abcdef123456.mp3'), 'word');
  fs.writeFileSync(opts.indexFile, JSON.stringify({ v: 1, items: { [`n|${yours}`]: { f: 'x/0123456789ab' }, 'w|显然': { f: 'x/abcdef123456' } } }));
  const say = await createSay(opts);
  assert.deepEqual([listed(), shared()], [['w|显然'], ['abcdef123456.mp3']]);
  assert.equal(fs.readFileSync(path.join(opts.localDir, '0123456789ab.mp3'), 'utf8'), 'yours');
  assert.deepEqual(await say.say(yours, 'n'), { ok: true, f: 'x/0123456789ab' }, 'still yours to hear');
});
