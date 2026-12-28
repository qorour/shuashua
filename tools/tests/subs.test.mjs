// Tests for the subtitle pipeline: tools/subs-lib.mjs, subs-core.mjs, subs-service.mjs, fetch-subs.mjs,
// serve.mjs and tools/subgen.py. Nothing here contacts YouTube: yt-dlp and the generator are replaced
// by tools/tests/fake-ytdlp.mjs and fake-subgen.mjs, and everything is written to temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as core from '../subs-core.mjs';
import * as lib from '../subs-lib.mjs';
import { createSubsService } from '../subs-service.mjs';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const FAKE_YTDLP = here('./fake-ytdlp.mjs');
const FAKE_GEN = [process.execPath, here('./fake-subgen.mjs')];
const FAKE_TTS = [process.execPath, here('./fake-edge-tts.mjs')];
const TOOLS = here('..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (name) => fs.mkdtemp(path.join(os.tmpdir(), `shuashua-${name}-`));
// The full dictionary joins split-up names in subtitles (tools/build-dict.mjs wordLookup). On a PC where it's built
// that would change what these tests expect, so here (and in the servers they start) it's never there.
process.env.CEDICT_DIR = path.join(os.tmpdir(), 'shuashua-tests-no-dictionary');
const until = async (cond, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return true; await sleep(30); } return false; };
const pinyinLib = await import('pinyin-pro');
const library = JSON.parse(await fs.readFile(core.LIBRARY, 'utf8'));
const kindOf = (v) => library.channels[v.ch]?.kind;
/** Library videos the maker may take: Shorts or a real length, no longer than 15 min. */
const usable = (kind) => library.videos.filter((v) => kindOf(v) === kind && (v.short || v.dur > 0) && !(v.dur > 900));
const english = usable('english').map((v) => v.id);
const native = usable('native').map((v) => v.id);

/** Run fn with environment variables set (and put back afterwards). */
async function withEnv(vars, fn) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const fakeEnv = (extra = {}) => ({ FAKE_DELAY_MS: '20', FAKE_GEN_MS: '40', ...extra });
const makeService = (dir, opts = {}) => createSubsService({ dir, bin: FAKE_YTDLP, genCmd: FAKE_GEN, background: false, gapMs: 10, log: () => {}, ...opts });
const miniLib = (videos, channels) => ({ videos, channels, byId: new Map(videos.map((v) => [v.id, v])), kindOf: (v) => channels[v.ch]?.kind || 'learner' });
const record = (vid, extra = {}) => ({ v: 2, vid, lang: 'en', src: 'gen', stats: { n: 20, lv: [10, 5, 3, 2], w: '火锅' }, cues: [[0, 2, '我们[wǒ men] 吃[chī] 火锅[huǒ guō]', 'We eat hotpot']], ...extra });
const GOOD_CUES = [
  { start: 0, end: 2.5, zh: '（测试字幕）我们今天去吃火锅', en: 'Today we eat hotpot' },
  { start: 3, end: 5.5, zh: '这个视频太好看了', en: 'This video is so good' },
  { start: 6, end: 8.5, zh: '你觉得怎么样？', en: 'What do you think?' },
  { start: 9, end: 11.5, zh: '我还想再看一次', en: 'I want to watch it again' },
];

// ── subtitle lines ──────────────────────────────────────────────────────────
test('subtitle lines: tidy text, and only records worth showing are made', () => {
  assert.equal(lib.cleanText('[Music] hi ♪ (laughter)'), 'hi');
  assert.equal(lib.tidyEnglish("WE'RE UNBOXING THE BIGGEST TOY. I'M SO EXCITED"), "We're unboxing the biggest toy. I'm so excited");
  assert.equal(lib.tidyEnglish('Normal Sentence here'), 'Normal Sentence here');
  assert.equal(lib.tidyLine('。 哇[wā] ，'), '哇[wā] ，');
  assert.equal(lib.toLine([{ t: 'w', zh: '看', py: ['kàn'] }, { t: 'p', text: '[x]' }]), '看[kàn] x'); // stray brackets can't break the format
  const rec = lib.recordFromCues('abcdefghijk', 'en', GOOD_CUES, pinyinLib, { asr: 'small', mt: 'Qwen' });
  assert.equal(rec.src, 'gen');
  assert.equal(rec.cues.length, 4);
  assert.ok(rec.stats.n >= lib.MIN_WORDS && rec.stats.w.includes('火锅'));
  assert.equal(rec.win, undefined);
  assert.deepEqual(lib.indexEntry(rec), { l: 'en', ...rec.stats });
  // fewer than 4 lines: a hallucination over music, not a video's speech
  assert.equal(lib.recordFromCues('abcdefghijk', 'en', GOOD_CUES.slice(0, 3), pinyinLib), null);
  // a handful of characters said over and over
  assert.equal(lib.recordFromCues('abcdefghijk', 'en', Array.from({ length: 8 }, (_, i) => ({ start: i * 3, end: i * 3 + 2, zh: '我们去吃火锅', en: 'x' })), pinyinLib), null);
  // lines that are one repeated word ("我 我" = "I I") are dropped; what is left must still be enough
  const noisy = [...GOOD_CUES, { start: 12, end: 13, zh: '我 我', en: 'I I' }, { start: 14, end: 15, zh: '啊啊啊啊', en: '' }];
  assert.equal(lib.recordFromCues('abcdefghijk', 'en', noisy, pinyinLib).cues.length, 4);
  assert.equal(lib.recordFromCues('abcdefghijk', 'en', [...GOOD_CUES.slice(0, 2), ...noisy.slice(4)], pinyinLib), null);
  assert.ok(lib.isRepeatedLine('我[wǒ] 我[wǒ]') && !lib.isRepeatedLine('妈妈[mā ma]') && !lib.isRepeatedLine('谢谢[xiè xie]')); // real repeats in a word are fine
});

test('subtitle lines: a clip window is kept in the record and the index entry (cue times stay absolute)', () => {
  const late = GOOD_CUES.map((c) => ({ ...c, start: c.start + 100, end: c.end + 100 }));
  const rec = lib.recordFromCues('abcdefghijk', 'zh', late, pinyinLib, null, [100, 111.5]);
  assert.deepEqual(rec.win, [100, 111.5]);
  assert.equal(rec.cues[0][0], 100);
  assert.deepEqual(lib.indexEntry(rec).win, [100, 111.5]);
  // a bad window is ignored (the video counts as whole); a cue far outside the window is dropped
  assert.equal(lib.recordFromCues('abcdefghijk', 'zh', late, pinyinLib, null, [5, 2]).win, undefined);
  assert.equal(lib.recordFromCues('abcdefghijk', 'zh', [...late, { start: 400, end: 402, zh: '突然出现的一句话', en: '' }], pinyinLib, null, [100, 111.5]).cues.length, 4);
  // made with the rougher translator: flagged so it can be redone later
  assert.equal(lib.indexEntry(lib.recordFromCues('abcdefghijk', 'en', GOOD_CUES, pinyinLib, { mt: 'opus-mt' })).opus, 1);
});

// ── the index and its files ─────────────────────────────────────────────────
test('subs index: two processes\' work is merged, and nothing is deleted when a video leaves the library', async () => {
  // the merge rules on their own
  const m = core.mergeIndex(
    { videos: { a: { l: 'en' }, b: { l: 'en' } }, none: { n1: 5, n2: 9 }, nwhy: { n1: 'gone', n2: 'language' }, day: { date: '2026-12-01', n: 7 } },
    { videos: { b: { l: 'zh' }, c: { l: 'en' } }, none: { n1: 8, b: 3 }, nwhy: { n1: 'no-speech' }, day: { date: '2026-12-01', n: 5 } },
    { videos: new Set(['a']) },
  );
  assert.deepEqual(Object.keys(m.videos).sort(), ['b', 'c']);
  assert.equal(m.videos.b.l, 'zh'); // this process's entry is the newest it knows
  assert.deepEqual(m.none, { n1: 8, n2: 9 }); // newest time wins; a video that has subtitles is never "none"
  assert.equal(m.nwhy.n1, 'no-speech');
  assert.equal(m.nwhy.n2, 'language');
  assert.equal(m.day.n, 7); // the busier count
  assert.equal(m.v, 3);

  const dir = await tmp('merge');
  try {
    const one = await new core.SubsStore(dir).load();
    const two = await new core.SubsStore(dir).load();
    await one.put(record('aaaaaaaaaaa'));
    await two.put(record('bbbbbbbbbbb'));
    await Promise.all([one.save(), two.save(), one.save(), two.save()]); // saves can overlap: each one gets its turn
    await one.save();
    await two.save(); // reads what `one` wrote and adds its own
    await one.save();
    const disk = JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8'));
    assert.deepEqual(Object.keys(disk.videos).sort(), ['aaaaaaaaaaa', 'bbbbbbbbbbb']); // neither overwrote the other
    assert.ok(two.has('aaaaaaaaaaa') && one.has('bbbbbbbbbbb'), 'a save also brings in what the other process added');
    assert.deepEqual((await fs.readdir(dir)).filter((f) => /tmp$|lock$/.test(f)), []); // no leftovers
    // The daily refresh trims the library; the subtitles stay: saving is told nothing about it and deletes nothing.
    await one.save(new Set(['somethingelse']));
    await one.save();
    assert.ok(one.has('aaaaaaaaaaa') && existsSync(path.join(dir, 'aaaaaaaaaaa.json')) && existsSync(path.join(dir, 'bbbbbbbbbbb.json')));
    // entries lost to a crash come back from the files
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ v: 3, videos: {}, none: {} }));
    const healed = await new core.SubsStore(dir).load();
    assert.deepEqual(Object.keys(healed.index.videos).sort(), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    // …and an entry whose file is gone is dropped
    await fs.rm(path.join(dir, 'bbbbbbbbbbb.json'));
    assert.equal((await new core.SubsStore(dir).load()).has('bbbbbbbbbbb'), false);
    // one explicit way to delete
    await healed.remove('aaaaaaaaaaa');
    await healed.save();
    assert.equal(existsSync(path.join(dir, 'aaaaaaaaaaa.json')), false);
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8')).videos.aaaaaaaaaaa, undefined);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('subs index: temp files stay out of data/subs, a crash leaves nothing to publish, a stale entry is not brought back', async () => {
  // Real layout: temp files go in the git-ignored lock folder (.cache), never beside the subtitles (`git add data/subs`).
  const dir = await tmp('tmpdir');
  const lockDir = await tmp('tmplock');
  try {
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
    const seen = new Set();
    const watcher = setInterval(() => { for (const f of existsSync(dir) ? readdirSync(dir) : []) if (/\.tmp$/.test(f)) seen.add(f); }, 1);
    const store = await new core.SubsStore(dir, { lockDir }).load();
    for (let i = 0; i < 20; i++) await store.put(record(`vid${String(i).padStart(8, '0')}`));
    await store.save();
    clearInterval(watcher);
    assert.deepEqual([...seen], [], 'no temp file ever appeared inside the subtitles folder');
    assert.ok(existsSync(path.join(dir, 'index.json')) && store.count() === 20);
    assert.deepEqual((await fs.readdir(lockDir)).filter((f) => /\.tmp$/.test(f)), []);
    // a failed write leaves no temp file behind (index.json made unwritable: a folder where the file should be)
    const broken = await tmp('tmpbroken');
    const b = await new core.SubsStore(broken, { lockDir }).load();
    await fs.rm(path.join(broken, 'index.json'));
    await fs.mkdir(path.join(broken, 'index.json', 'sub'), { recursive: true });
    await assert.rejects(b.save());
    assert.deepEqual((await fs.readdir(lockDir)).filter((f) => /\.tmp$/.test(f)), []);
    assert.deepEqual((await fs.readdir(broken)).filter((f) => /\.tmp$/.test(f)), []);
    await fs.rm(broken, { recursive: true, force: true });
    // temp files from a run that crashed are swept on the next start (dead owner only; a live one is mid-write)
    await fs.writeFile(path.join(dir, `aaaaaaaaaaa.json.${dead}.3.tmp`), '{"half');
    await fs.writeFile(path.join(dir, `index.json.${dead}.9.tmp`), '{"half');
    await fs.writeFile(path.join(lockDir, `index.json.${dead}.9.tmp`), '{"half');
    await fs.writeFile(path.join(dir, `bbbbbbbbbbb.json.${process.pid}.77.tmp`), '{"live');
    await new core.SubsStore(dir, { lockDir }).load();
    assert.deepEqual((await fs.readdir(dir)).filter((f) => /\.tmp$/.test(f)), [`bbbbbbbbbbb.json.${process.pid}.77.tmp`]);
    assert.deepEqual((await fs.readdir(lockDir)).filter((f) => /\.tmp$/.test(f)), []);
    // a looker (dry run / passive ShuaShua) never writes: not even the first-run tidy-up
    const quiet = await tmp('tmpquiet');
    await fs.writeFile(path.join(quiet, 'index.json'), JSON.stringify({ v: 2, videos: { zzzzzzzzzzz: { l: 'en' } }, none: { yyyyyyyyyyy: 1 } }));
    const before = readFileSync(path.join(quiet, 'index.json'), 'utf8');
    const look = await new core.SubsStore(quiet, { readOnly: true }).load();
    await look.save();
    assert.equal(readFileSync(path.join(quiet, 'index.json'), 'utf8'), before);
    assert.equal(look.index.v, 3, 'it still sees the tidied-up picture in memory');
    await fs.rm(quiet, { recursive: true, force: true });
  } finally { await fs.rm(dir, { recursive: true, force: true }); await fs.rm(lockDir, { recursive: true, force: true }); }

  // A second process that only has a stale picture must not bring back an entry the maker deleted.
  const shared = await tmp('stale');
  try {
    const maker = await new core.SubsStore(shared).load();
    await maker.put(record('aaaaaaaaaaa', { src: undefined })); // an old caption-era record
    await maker.put(record('bbbbbbbbbbb'));
    await maker.save();
    const passive = await new core.SubsStore(shared).load(); // loaded while both exist
    assert.ok(passive.has('aaaaaaaaaaa'));
    await maker.remove('aaaaaaaaaaa'); // the maker found it unusable
    await maker.save();
    await passive.save(); // …and the other process saves its older picture
    const disk = JSON.parse(readFileSync(path.join(shared, 'index.json'), 'utf8'));
    assert.deepEqual(Object.keys(disk.videos), ['bbbbbbbbbbb'], 'no index entry without a file');
    assert.equal(passive.has('aaaaaaaaaaa'), false);
  } finally { await fs.rm(shared, { recursive: true, force: true }); }
});

test('subs index: only one subtitle maker at a time (a crashed one doesn\'t block)', async () => {
  const dir = await tmp('lock');
  try {
    const a = new core.SubsStore(dir);
    const b = new core.SubsStore(dir);
    assert.equal((await a.claimWorker()).ok, true);
    const second = await b.claimWorker();
    assert.equal(second.ok, false);
    assert.equal(second.pid, process.pid);
    a.releaseWorker();
    assert.equal((await b.claimWorker()).ok, true);
    b.releaseWorker();
    assert.equal(existsSync(path.join(dir, '.subs-worker.lock')), false);
    // a lock left by a process that is gone
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
    await fs.writeFile(path.join(dir, '.subs-worker.lock'), dead);
    const c = new core.SubsStore(dir);
    assert.equal((await c.claimWorker()).ok, true);
    c.releaseWorker();
    // an index lock held by a dead process is cleared as well; a live one is waited for
    await fs.writeFile(path.join(dir, '.subs-index.lock'), dead);
    await new core.SubsStore(dir).load();
    await fs.writeFile(path.join(dir, '.subs-index.lock'), String(process.pid));
    await assert.rejects(core.withFileLock(path.join(dir, '.subs-index.lock'), async () => {}, { waitMs: 150, staleMs: 60000 }), /locked/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('subs index v3: old caption-era subtitles are flagged to be redone, and are served until they are', async () => {
  const dir = await tmp('v3');
  const legacy = { v: 2, vid: 'aaaaaaaaaaa', lang: 'en', stats: { n: 5, lv: [3, 0, 0, 2], w: '我' }, cues: [[0, 2, '我[wǒ] 我[wǒ]', 'I I']] };
  const v1 = { v: 1, vid: 'ccccccccccc', lang: 'en', cues: [[0, 2, '。 我们[wǒ men] 吃[chī] 火锅[huǒ guō]', 'WE EAT HOTPOT TODAY']] };
  try {
    await fs.writeFile(path.join(dir, 'aaaaaaaaaaa.json'), JSON.stringify(legacy));
    await fs.writeFile(path.join(dir, 'bbbbbbbbbbb.json'), JSON.stringify(record('bbbbbbbbbbb')));
    await fs.writeFile(path.join(dir, 'ccccccccccc.json'), JSON.stringify(v1));
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ v: 2, videos: { aaaaaaaaaaa: { l: 'en', n: 5 }, bbbbbbbbbbb: { l: 'en', n: 20 }, ccccccccccc: 'en', missingmiss1: { l: 'en' } }, none: { zzzzzzzzzzz: Date.now() }, day: null }));
    const store = await new core.SubsStore(dir).load();
    assert.equal(store.index.v, 3);
    assert.equal(store.index.videos.aaaaaaaaaaa.old, 1);
    assert.equal(store.index.videos.bbbbbbbbbbb.old, undefined); // made by us (src: 'gen')
    assert.equal(store.index.videos.ccccccccccc.old, 1);
    assert.ok(store.index.videos.ccccccccccc.w.includes('火锅')); // the v1 entry got its profile
    assert.equal(store.index.videos.missingmiss1, undefined); // no file: dropped
    assert.deepEqual(store.index.none, {}); // verdicts without a reason were made by older, less careful checks
    assert.ok(store.has('aaaaaaaaaaa') && store.needsRedo('aaaaaaaaaaa') && !store.needsRedo('bbbbbbbbbbb'));
    // it's on disk, and loading again changes nothing
    const disk = JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8'));
    assert.equal(disk.v, 3);
    assert.equal(disk.videos.aaaaaaaaaaa.old, 1);
    // candidates: redo comes first (before any video that has no subtitles yet)
    const L = miniLib([{ id: 'ddddddddddd', ch: 'x', short: true, dur: 30 }, { id: 'aaaaaaaaaaa', ch: 'x', short: true, dur: 30 }], { x: { kind: 'native' } });
    assert.equal(core.candidates(L, store, { limit: 1 })[0].id, 'aaaaaaaaaaa');
    assert.deepEqual(core.candidates(L, store, { limit: 5 }).map((v) => v.id), ['aaaaaaaaaaa', 'ddddddddddd']);
    // a fresh record replaces the old one and clears the flag
    await store.put(record('aaaaaaaaaaa'));
    assert.equal(store.needsRedo('aaaaaaaaaaa'), false);
    // a redo that finds the video unusable removes the old subtitles; one we made ourselves is kept
    await core.recordOutcome(store, { id: 'ccccccccccc' }, { status: 'none', why: 'quality' });
    assert.equal(store.has('ccccccccccc'), false);
    assert.equal(existsSync(path.join(dir, 'ccccccccccc.json')), false);
    assert.equal(store.isNone('ccccccccccc'), true);
    assert.equal(store.index.nwhy.ccccccccccc, 'quality');
    await core.recordOutcome(store, { id: 'bbbbbbbbbbb' }, { status: 'gone' });
    assert.equal(store.has('bbbbbbbbbbb'), true);
    assert.equal(store.isNone('bbbbbbbbbbb'), false);
    // rougher OPUS-MT subtitles are only redone once the better translator works
    await store.put(record('eeeeeeeeeee', { gen: { mt: 'opus-mt' } }));
    assert.equal(store.needsRedo('eeeeeeeeeee'), false);
    assert.equal(store.needsRedo('eeeeeeeeeee', { opus: true }), true);
    await store.save();
    const again = await new core.SubsStore(dir).load();
    assert.equal(again.has('ccccccccccc'), false);
    assert.equal(again.index.nwhy.ccccccccccc, 'quality');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ── which videos are next ───────────────────────────────────────────────────
test('candidates: shared length limits, no premieres, channels take turns, music channels sink', () => {
  assert.equal(core.MAX_WHOLE_SECONDS, 150);
  assert.equal(core.MAX_LIBRARY_SECONDS, 3600);
  const chans = { nat: { kind: 'native' }, eng: { kind: 'english' }, lrn: { kind: 'learner' }, junk: { kind: 'native' }, hush: { kind: 'native', speech: false }, canto: { kind: 'native', lang: 'yue' } };
  const videos = [];
  for (const ch of Object.keys(chans)) for (let i = 0; i < 6; i++) videos.push({ id: `${ch}${i}`.padEnd(11, '_'), ch, short: true, dur: 30, pub: `2026-01-0${i + 1}` });
  const extra = [
    { id: 'long_1_hour', ch: 'nat', short: false, dur: 3000, pub: '2026-02-01' }, //  window video: fine
    { id: 'too_long___', ch: 'nat', short: false, dur: 4000, pub: '2026-02-02' }, //  over MAX_LIBRARY_SECONDS
    { id: 'premiere___', ch: 'nat', short: false, dur: 0, pub: '2026-02-03' }, //     no length yet: live or a premiere
    { id: 'short_nolen', ch: 'nat', short: true, dur: 0, pub: '2026-02-04' },
  ];
  const L = miniLib([...videos, ...extra], chans);
  const store = new core.SubsStore('/nowhere');
  const ids = core.candidates(L, store, { limit: 500 }).map((v) => v.id);
  assert.ok(ids.includes('long_1_hour') && ids.includes('short_nolen'));
  assert.ok(!ids.includes('too_long___') && !ids.includes('premiere___'));
  assert.ok(!ids.some((id) => id.startsWith('hush') || id.startsWith('canto'))); // speech: false / Cantonese channels
  // three of junk's tries already came back with no speech
  for (let i = 0; i < 3; i++) store.markNone(`junk${i}`.padEnd(11, '_'), 'no-speech');
  const picks = [];
  for (let i = 0; i < 8; i++) {
    const [v] = core.candidates(L, store, { limit: 1 });
    picks.push(v.ch);
    store.index.videos[v.id] = { l: 'en' }; // done: the next call moves on
  }
  assert.deepEqual(picks.slice(0, 3).sort(), ['eng', 'lrn', 'nat']); // not the first channel until it's finished
  assert.ok(!picks.includes('junk'), picks.join()); // mostly empty tries: to the back of the line
  assert.ok(picks.filter((c) => c === 'nat').length > picks.filter((c) => c === 'lrn').length, picks.join()); // Mandarin channels get more turns than lesson channels
  // asked-for ids: any that can be made, in the given order; videos you added themselves
  const mine = new Map([['custom_vid_', { id: 'custom_vid_', ch: 'custom', short: true, dur: null, custom: true }]]);
  const fresh = new core.SubsStore('/nowhere');
  assert.deepEqual(core.candidates(L, fresh, { ids: ['nat1'.padEnd(11, '_'), 'unknown____', 'custom_vid_', 'too_long___'], custom: mine }).map((v) => v.id), ['nat1'.padEnd(11, '_'), 'custom_vid_']);
  // …but a wish for a video of a music-only or Cantonese channel is not worth a download either
  assert.deepEqual(core.candidates(L, fresh, { ids: ['hush0'.padEnd(11, '_'), 'canto0'.padEnd(11, '_'), 'nat2'.padEnd(11, '_')] }).map((v) => v.id), ['nat2'.padEnd(11, '_')]);
});

// ── downloading ─────────────────────────────────────────────────────────────
test('download: a half-finished or rate-limited download is never used, and every rate-limit wording pauses', async () => {
  const dir = await tmp('dl');
  const log = path.join(dir, 'yt.log');
  const store = await new core.SubsStore(dir).load();
  const gen = new core.Generator({ cmd: FAKE_GEN });
  const [a, b, c, d, e, f, g, h, i] = english;
  const make = (id, env) => withEnv(fakeEnv({ FAKE_YTDLP_LOG: log, ...env }), () => core.makeSubtitles(library.videos.find((v) => v.id === id), { bin: FAKE_YTDLP, gen, store, pinyinLib, lib: { kindOf } }));
  try {
    // the connection resets half-way: the file is there, but it's only part of the audio
    let r = await make(a, { FAKE_PARTIAL: '1' });
    assert.equal(r.status, 'failed');
    assert.match(r.detail, /reset|stopped/i);
    assert.equal(store.has(a), false);
    r = await make(b, { FAKE_PARTIAL_429: '1' }); // a 429 half-way through the media
    assert.equal(r.status, 'limited');
    assert.equal(store.has(b), false);
    // YouTube's newer wording for its rate limit must not be taken for "this video is gone"
    r = await make(c, { FAKE_TRYLATER: '1' });
    assert.equal(r.status, 'limited');
    r = await make(d, { FAKE_CAPTCHA: '1' });
    assert.equal(r.status, 'bot');
    r = await make(e, { FAKE_AGE: '1' });
    assert.equal(r.status, 'gone'); // "Sign in to confirm your age" is a permanent reason, not a bot check
    r = await make(f, { FAKE_GONE: '1' });
    assert.equal(r.status, 'gone');
    r = await make(g, { FAKE_BROKEN: '1' });
    assert.equal(r.status, 'failed');
    r = await make(h, {});
    assert.equal(r.status, 'ok');
    assert.equal(store.has(h), true);
    assert.equal(store.has(i), false);
    // what we ask yt-dlp for: no --no-part (a cut-off download stays a .part file), the shared length limit
    const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    for (const call of calls) {
      assert.ok(!call.args.includes('--no-part'));
      assert.equal(call.args[call.args.indexOf('--match-filter') + 1], `!is_live & duration < ${core.MAX_LIBRARY_SECONDS + 60}`);
    }
    // a download that hangs is killed by the time limit: the file written so far doesn't count
    const hung = await withEnv(fakeEnv({ FAKE_HANG: '1' }), async () => {
      const work = await tmp('hang');
      try { return { ...(await core.downloadAudio(english[0], { bin: FAKE_YTDLP, dir: work, timeoutMs: 600 })) }; } finally { await fs.rm(work, { recursive: true, force: true }); }
    });
    assert.ok(hung.file, 'the half-written file is there…');
    assert.notEqual(hung.code, 0, '…but the download did not finish');
  } finally { gen.stop(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('quality: junk, wrong-language and music-only videos get no subtitles; the channel kind is only a hint', async () => {
  const dir = await tmp('quality');
  const jobs = path.join(dir, 'jobs.log');
  const store = await new core.SubsStore(dir).load();
  const [en1, en2, en3, en4] = english;
  const [zh1] = native;
  const learner = library.videos.find((v) => (kindOf(v) || 'learner') === 'learner' && (v.short || v.dur > 0) && !(v.dur > 900));
  // (the stand-in generator reads these when it starts, so they are all set before the first job)
  await withEnv(fakeEnv({ FAKE_GEN_LOG: jobs, FAKE_JUNK: en1, FAKE_LANGUAGE: en2, FAKE_NOSPEECH: en3, FAKE_FAIL: en4 }), async () => {
    const gen = new core.Generator({ cmd: FAKE_GEN });
    const make = (id) => core.makeSubtitles(library.videos.find((v) => v.id === id), { bin: FAKE_YTDLP, gen, store, pinyinLib, lib: { kindOf } });
    try {
      let r = await make(en1); // "我 我": what a speech model invents over music
      assert.deepEqual([r.status, r.why], ['none', 'quality']);
      assert.equal(store.has(en1), false);
      r = await make(en2);
      assert.deepEqual([r.status, r.why], ['none', 'language']);
      r = await make(en3);
      assert.deepEqual([r.status, r.why], ['none', 'no-speech']);
      r = await make(en4); // a broken generator is not a verdict on the video
      assert.equal(r.status, 'failed');
      assert.equal((await make(zh1)).status, 'ok');
      assert.equal((await make(learner.id)).status, 'ok');
      // the reason is kept
      await core.recordOutcome(store, { id: en2 }, { status: 'none', why: 'language' });
      assert.equal(store.index.nwhy[en2], 'language');
      // the generator is told what the channel usually speaks, but never forced
      const sent = readFileSync(jobs, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((j) => j.id);
      const byId = Object.fromEntries(sent.map((j) => [j.id, j]));
      assert.equal(byId[en1].hint, 'en');
      assert.equal(byId[zh1].hint, 'zh');
      assert.equal(byId[learner.id].hint, null);
      assert.ok(sent.every((j) => j.lang === null && j.whole === core.MAX_WHOLE_SECONDS));
    } finally { gen.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

// ── the generator process ───────────────────────────────────────────────────
test('generator: loads its models first, and the job time limit only starts afterwards', async () => {
  const lines = [];
  const warned = [];
  await withEnv(fakeEnv({ FAKE_WARM_MS: '700', FAKE_MT: 'Qwen-fake', FAKE_WARN: '1' }), async () => {
    const gen = new core.Generator({ cmd: FAKE_GEN, log: (l) => lines.push(l), warn: (l) => warned.push(l) });
    try {
      const run = gen.run({ id: 'warmtest001', audio: 'x', lang: null, hint: 'en' }, () => {}, 300); // loading takes 700 ms: longer than the 300 ms limit
      assert.ok(await until(() => gen.state === 'loading models', 3000), gen.state);
      const r = await run;
      assert.equal(r.ok, true, JSON.stringify(r)); // loading time didn't count against the job
      assert.equal(gen.mt, 'Qwen-fake');
      assert.ok(lines.some((l) => /loading speech model/.test(l)));
      assert.ok(warned.some((l) => /using OPUS-MT/.test(l)), 'a translator that fell back is reported');
      assert.ok(lines.some((l) => /using OPUS-MT/.test(l)));
    } finally { gen.stop(); }
    // a job that really takes too long is stopped, and the next one starts a fresh worker
    process.env.FAKE_GEN_MS = '3000';
    const slowGen = new core.Generator({ cmd: FAKE_GEN });
    try {
      const slow = await slowGen.run({ id: 'slowjob0001', audio: 'x', lang: null }, () => {}, 400);
      assert.deepEqual([slow.ok, slow.detail], [false, 'timed out']);
      process.env.FAKE_GEN_MS = '40';
      assert.equal((await slowGen.run({ id: 'afterwards01', audio: 'x', lang: null }, () => {}, 5000)).ok, true);
    } finally { slowGen.stop(); }
  });
});

test('generator: stopping ends a running job at once, and a closed generator never starts a worker again', async () => {
  await withEnv(fakeEnv({ FAKE_GEN_MS: '3000' }), async () => {
    const gen = new core.Generator({ cmd: FAKE_GEN });
    try {
      const run = gen.run({ id: 'stopjob0001', audio: 'x', lang: null }, () => {}, 60000); // a long limit: it must not keep the program waiting
      assert.ok(await until(() => gen.state === 'busy', 3000), gen.state);
      gen.stop();
      const r = await run;
      assert.deepEqual([r.ok, r.detail], [false, 'stopped']);
      assert.equal(gen.state, 'off');
      gen.close(); // shutting down: a job that was still being prepared (downloading) can't bring the worker back
      const late = await gen.run({ id: 'afterclose01', audio: 'x', lang: null }, () => {}, 60000);
      assert.deepEqual([late.ok, late.detail], [false, 'stopped']);
      assert.equal(gen.proc, null);
    } finally { gen.close(); }
  });
});

test('generator: a hanzi cut in two between reads stays one character', async () => {
  await withEnv(fakeEnv({ FAKE_SPLIT: '1' }), async () => {
    const gen = new core.Generator({ cmd: FAKE_GEN });
    try {
      const r = await gen.run({ id: 'splitjob001', audio: 'x', lang: 'zh', hint: 'zh' }, () => {}, 20000);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.deepEqual(r.cues.map((c) => c.zh), ['（测试字幕）我们今天去吃火锅', '这个视频太好看了', '你觉得怎么样？', '我还想再看一次']);
      assert.ok(!JSON.stringify(r).includes('\ufffd'), 'no replacement characters');
    } finally { gen.close(); }
  });
  // …and the same for what a plain child process says (yt-dlp's output: titles in Chinese)
  const out = await core.run(process.execPath, ['-e', "const b = Buffer.from('标题：我们去吃火锅\\n'); process.stdout.write(b.subarray(0, 4)); setTimeout(() => process.stdout.write(b.subarray(4)), 60)"], 10000);
  assert.equal(out.out, '标题：我们去吃火锅\n');
});

// ── the service ─────────────────────────────────────────────────────────────
test('service: made on this computer, shared requests, wish list, no-speech, rate limits', async () => {
  const dir = await tmp('service');
  await withEnv(fakeEnv({ FAKE_NOSPEECH: english[2] }), async () => {
    const svc = await makeService(dir);
    try {
      assert.equal(svc.status().enabled, true);
      const [a, b, a2] = await Promise.all([svc.request(english[0]), svc.request(english[1]), svc.request(english[0])]);
      assert.equal(a.status, 'ok');
      assert.equal(b.status, 'ok');
      assert.equal(a2.status, 'ok');
      assert.equal(svc.status().session.made, 2); // the duplicate request shared one job
      assert.ok(a.rec.src === 'gen' && a.rec.gen.asr === 'fake');
      assert.ok(a.rec.stats.w.includes('火锅') && a.rec.stats.n > 10 && a.rec.cues.length >= 4);
      assert.match(a.rec.cues[0][2], /火锅\[huǒ guō\]/); // tap-able hanzi + pinyin
      assert.equal((await svc.request(english[2])).status, 'none'); // music only: no subtitles possible
      assert.equal((await svc.request('xxxxxxxxxxx')).status, 'unknown');
      // The app's wish list is worked through in the background.
      const w = svc.want([english[3], english[4], english[0], 'not an id', '../../etc/passwd'], { level: 2.5 });
      assert.equal(w.added, 2); // english[0] already has subtitles, the others are not video ids
      assert.equal(w.budget, false);
      assert.ok(await until(() => svc.status().session.made >= 4));
      assert.equal(svc.status().session.made, 4);
      assert.equal(svc.status().level, 2.5);
      process.env.FAKE_429 = '1';
      assert.equal((await svc.request(english[5])).status, 'limited');
      assert.ok(svc.status().paused);
      delete process.env.FAKE_429;
      await sleep(700); // index saved
      const index = JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8'));
      assert.equal(index.v, 3);
      assert.equal(index.videos[english[0]].l, 'en');
      assert.ok(index.none[english[2]] && !index.none[english[5]]); // a rate limit never means "no subtitles possible"
      assert.equal(index.nwhy[english[2]], 'no-speech');
      assert.match(await fs.readFile(path.join(dir, 'subs.log'), 'utf8'), /429/);
      assert.equal(await fs.stat(path.join(dir, `${english[5]}.json`)).catch(() => null), null);
    } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: rate limits and bot checks pause, so do repeated failures; a gone video does not', async () => {
  const run = async (env, ids, check) => {
    const dir = await tmp('pause');
    await withEnv(fakeEnv(env), async () => {
      const svc = await makeService(dir);
      try { await check(svc, ids); } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
    });
  };
  // "This content isn't available, try again later" is YouTube's rate limit: pause, don't write the video off
  await run({ FAKE_TRYLATER: '1' }, english.slice(0, 2), async (svc, [a]) => {
    assert.equal((await svc.request(a)).status, 'limited');
    assert.ok(svc.status().paused && svc.status().pausedMins >= 10);
    assert.equal(svc.status().session.none, 0);
  });
  await run({ FAKE_CAPTCHA: '1' }, english.slice(0, 2), async (svc, [a]) => {
    assert.equal((await svc.request(a)).status, 'bot');
    assert.ok(svc.status().paused);
  });
  // yt-dlp or the worker broken: the third failure in a row pauses (it used to go on every 2.5 s)
  await run({ FAKE_BROKEN: '1' }, english.slice(0, 4), async (svc, [a, b, c]) => {
    assert.equal((await svc.request(a)).status, 'failed');
    assert.equal((await svc.request(b)).status, 'failed');
    assert.equal(svc.status().paused, false);
    assert.equal((await svc.request(c)).status, 'failed');
    assert.ok(svc.status().paused, 'three failures in a row');
  });
  // a video that is really gone, or age-restricted, is just that video's problem
  await run({ FAKE_GONE: '1' }, english.slice(0, 2), async (svc, [a]) => {
    assert.equal((await svc.request(a)).status, 'none');
    assert.equal(svc.status().paused, false);
  });
  await run({ FAKE_AGE: '1' }, english.slice(0, 2), async (svc, [a]) => {
    assert.equal((await svc.request(a)).status, 'none');
    assert.equal(svc.status().paused, false);
  });
});

test('service: no internet is not a failure: nothing is counted or refused, and the same video goes first when it is back', async () => {
  const dir = await tmp('offline');
  const calls = path.join(dir, 'calls.log');
  await withEnv(fakeEnv({ FAKE_OFFLINE: '1', FAKE_YTDLP_LOG: calls }), async () => {
    const svc = await makeService(dir, { offlineMs: 40 });
    const tried = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id) : []);
    try {
      svc.want([english[0], english[1], english[2]], { level: 2.5 });
      assert.ok(await until(() => tried().length >= 4), 'it keeps trying by itself');
      const st = svc.status();
      assert.equal(st.offline, true);
      assert.equal(st.paused, false, 'three "failures" in a row would have paused it for 10 minutes');
      assert.deepEqual([st.today, st.session.failed, st.lastError], [0, 0, null], 'not one of today\'s 400 is used up');
      assert.deepEqual([...new Set(tried())], [english[0]], 'the best pick stays first; the others are not burned through');
      delete process.env.FAKE_OFFLINE;
      assert.ok(await until(() => svc.status().session.made === 3), 'and then all of them are made');
      assert.equal(svc.status().offline, false);
      assert.equal(svc.status().today, 3);
      assert.equal(tried().filter((id, i, all) => id !== all[i - 1])[0], english[0]);
      // a video somebody is waiting for is answered once the connection is back, not refused
      process.env.FAKE_OFFLINE = '1';
      const waiting = svc.request(english[3]);
      assert.ok(await until(() => svc.status().offline));
      delete process.env.FAKE_OFFLINE;
      assert.equal((await waiting).status, 'ok');
    } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: after the PC slept, a pause for failures is over; one YouTube asked for is not', async () => {
  const realNow = Date.now;
  for (const [env, stays] of [[{ FAKE_BROKEN: '1' }, false], [{ FAKE_429: '1' }, true]]) {
    const dir = await tmp('slept');
    await withEnv(fakeEnv(env), async () => {
      const svc = await makeService(dir, { tickMs: 60 });
      try {
        for (const id of english.slice(0, stays ? 1 : 3)) await svc.request(id);
        assert.ok(svc.status().paused && svc.status().pausedMins >= 10);
        assert.equal(svc.status().pausedBy, stays ? 'youtube' : 'failures');
        await sleep(200);
        assert.equal(svc.status().paused, true, 'awake: the pause just runs');
        const jump = 3 * 60e3; // the lid was closed for three minutes: the clock jumps, the timers didn't run
        Date.now = () => realNow() + jump;
        assert.equal(await until(() => !svc.status().paused, 600), !stays);
      } finally { Date.now = realNow; await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
    });
  }
});

test('service: after a send it looks whether the site has it, without holding up subtitles; a failed build stops further sends', async () => {
  const dir = await tmp('site');
  let head = 'a'.repeat(40);
  const sends = [];
  let answer = null; // what the site will turn out to say
  const site = {
    gitInfo: async () => ({ repo: true, remote: 'https://github.com/tester/x.git', branch: 'main', site: 'https://tester.github.io/x/', owner: 'tester', name: 'x' }),
    git: async (args) => ({ code: args.includes('HEAD') ? 0 : 1, out: `${head}\n` }),
    publish: async () => { sends.push(head); return { ok: true, files: 1, sha: head, what: 'sent 1 subtitle file', detail: 'sent 1 subtitle file; waiting for the site to update' }; },
    confirmLive: () => new Promise((resolve) => { answer = resolve; }),
  };
  await withEnv(fakeEnv(), async () => {
    const svc = await makeService(dir, { site });
    try {
      const r = await svc.publishNow();
      assert.equal(r.ok, true);
      assert.equal(svc.status().sent.live, 'building', '"sent" is not called done yet');
      assert.equal((await svc.request(english[0])).status, 'ok', 'subtitles go on being made meanwhile');
      answer({ live: true, secs: 94 });
      assert.ok(await until(() => svc.status().sent.live === 'live'));
      assert.equal(JSON.parse(await fs.readFile(path.join(dir, '.state', 'live.json'), 'utf8')).sha, head, 'remembered for the next start');
      assert.equal((await svc.info()).lastPublish.live, 'live');
      // the next build fails
      await svc.publishNow();
      answer({ live: false, failed: true, why: 'the step "Check content and logic" failed', url: 'https://github.com/tester/x/actions/runs/1' });
      assert.ok(await until(() => svc.status().sent.live === 'failed'));
      assert.match(svc.status().sent.why, /Check content and logic/);
      const n = sends.length;
      for (const id of english.slice(1, 11)) await svc.request(id); // enough new subtitles for an automatic send
      await sleep(60);
      assert.equal(sends.length, n, 'more of the same would not help: held until something is deployed');
      head = 'b'.repeat(40); // npm run deploy made a new commit
      await svc.request(english[11]);
      assert.ok(await until(() => sends.length === n + 1), 'and then it sends by itself again');
      // the Send button always tries
      answer({ live: false, failed: true, why: 'x', url: '' });
      assert.ok(await until(() => svc.status().sent.live === 'failed'));
      await svc.publishNow();
      assert.equal(sends.length, n + 2);
    } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: "your site did not update" goes once the site has what was deployed since, and stays until then', async () => {
  const dir = await tmp('recheck');
  let origin = 'a'.repeat(40); // GitHub's branch, as this PC last saw it
  let verdict = { live: false, failed: true, why: 'the step "Check content and logic" failed', url: 'u' };
  const looked = [];
  let locked = false;
  const site = {
    gitInfo: async () => ({ repo: true, remote: 'https://github.com/tester/x.git', branch: 'main', site: 'https://tester.github.io/x/', owner: 'tester', name: 'x' }),
    git: async () => ({ code: 0, out: `${origin}\n` }),
    publish: async () => (locked ? { ok: false, kind: 'locked', detail: 'npm run deploy is busy' } : { ok: true, files: 1, sha: origin, what: 'sent 1 subtitle file', detail: 'sent' }),
    confirmLive: async ({ sha }) => { looked.push(sha); return verdict; },
  };
  await withEnv(fakeEnv(), async () => {
    const svc = await makeService(dir, { site, recheckMs: 20 });
    try {
      await svc.publishNow();
      assert.ok(await until(() => svc.status().sent?.live === 'failed'));
      await sleep(100);
      const n = looked.length;
      await sleep(100);
      assert.equal(looked.length, n, 'the same commit is only asked about again after some minutes');
      locked = true; // the Send button while deploy is at work changes nothing that is known
      assert.equal((await svc.publishNow()).kind, 'locked');
      assert.equal(svc.status().sent.live, 'failed');
      // npm run deploy pushed a commit: looked at without being told; not confirmed yet, so the warning stays
      verdict = { live: false, why: 'not confirmed yet', url: 'u' };
      origin = 'b'.repeat(40);
      assert.ok(await until(() => looked.includes(origin)));
      await sleep(60);
      assert.equal(svc.status().sent.live, 'failed');
      verdict = { live: true, secs: 1 };
      origin = 'c'.repeat(40);
      assert.ok(await until(() => svc.status().sent.live === 'live'), 'and it clears');
      assert.equal(JSON.parse(await fs.readFile(path.join(dir, '.state', 'live.json'), 'utf8')).sha, origin);
    } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: the daily budget also covers requests and wishes that are queued', async () => {
  const dir = await tmp('budget');
  await withEnv(fakeEnv({ FAKE_DELAY_MS: '120' }), async () => {
    const svc = await makeService(dir, { perDay: 2 });
    try {
      const [first, second, third] = await Promise.all([svc.request(english[0]), svc.request(english[1]), svc.request(english[2])]);
      assert.deepEqual([first.status, second.status, third.status], ['ok', 'ok', 'budget']); // the queued third one waits for tomorrow
      assert.equal(svc.status().limitReached, true);
      assert.equal(svc.status().today, 2);
      assert.equal((await svc.request(english[3])).status, 'budget');
      const w = svc.want([english[4], english[5]]);
      assert.equal(w.budget, true); // the app can stop asking every minute
      await sleep(300);
      assert.equal(svc.status().session.made, 2);
      assert.equal(svc.status().today, 2);
      assert.equal((await svc.request(english[0])).status, 'ok'); // what exists is still served
    } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: the latest wish list and the videos you added are kept for the night shift', async () => {
  const dir = await tmp('night');
  const jobs = path.join(dir, 'jobs.log');
  const wished = english.slice(10, 13);
  const mine = { id: 'customvid01', title: 'My own clip', short: true };
  await withEnv(fakeEnv({ FAKE_GEN_LOG: jobs, FAKE_DELAY_MS: '250' }), async () => {
    const one = await makeService(dir, { background: false });
    const wishFile = path.join(dir, '.state', 'wishlist.json');
    const many = Array.from({ length: 130 }, (_, i) => `wish${String(i).padStart(7, '0')}`);
    one.want([...wished, 'bad id', ...many], { level: 2, custom: [mine, { id: 'x', title: 'not an id' }] });
    assert.ok(await until(() => existsSync(wishFile)));
    await sleep(80);
    const saved = JSON.parse(await fs.readFile(wishFile, 'utf8'));
    assert.deepEqual(saved.ids.slice(0, 3), wished);
    assert.equal(saved.ids.length, 120); // at most 120, best first
    assert.ok(!saved.ids.includes('bad id'));
    assert.deepEqual(saved.custom, [mine]);
    assert.equal(saved.level, 2);
    await one.stop(); // the tab closes / the server restarts…

    const two = await makeService(dir, { background: false }); // …and the next start carries on, with no tab open
    try {
      assert.equal(two.status().level, 2);
      assert.equal(two.status().custom, 1);
      const all = ['customvid01', ...wished];
      assert.ok(await until(() => all.every((id) => existsSync(path.join(dir, `${id}.json`))), 15000), JSON.stringify(two.status()));
      await sleep(700); // index saved
      const done = Object.keys(JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8')).videos);
      assert.ok(done.includes('customvid01'), 'a video you added is made although it is not in youtube.json');
      for (const id of wished) assert.ok(done.includes(id));
      // videos you added come before the wish list; they are made without a channel hint (language is detected)
      const sent = readFileSync(jobs, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((j) => j.id);
      assert.equal(sent[0].id, 'customvid01');
      const job = sent.find((j) => j.id === 'customvid01');
      assert.deepEqual([job.hint, job.lang, job.title, job.dur], [null, null, 'My own clip', null]);
      // nothing else was made: no round-robin while there are wishes (background is off here)
      assert.deepEqual(done.filter((id) => id !== 'customvid01' && !wished.includes(id)), []);
    } finally { await two.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: long videos are subtitled in one "best bit" window; very long ones are left alone', async () => {
  const dir = await tmp('window');
  const log = path.join(dir, 'yt.log');
  const mid = library.videos.find((v) => !v.short && v.dur > 200 && v.dur <= 900);
  const big = library.videos.find((v) => v.dur > 900 && v.dur <= 3600);
  const huge = library.videos.find((v) => v.dur > 3600);
  const short = library.videos.find((v) => v.short && !(v.dur > 150)); // Shorts mostly have no length recorded
  assert.ok(mid && big && short);
  await withEnv(fakeEnv({ FAKE_YTDLP_LOG: log }), async () => {
    const svc = await makeService(dir);
    try {
      for (const v of [mid, big]) {
        const r = await svc.request(v.id); // 15–60 minute videos are accepted now
        assert.equal(r.status, 'ok', `${v.id} (${v.dur} s)`);
        assert.deepEqual(r.rec.win, [20, 31.5]);
        assert.ok(r.rec.cues.every((c) => c[0] >= 20 && c[1] <= 31.5)); // cue times stay absolute
        assert.equal(core.MAX_WHOLE_SECONDS < v.dur, true);
      }
      const whole = await svc.request(short.id);
      assert.equal(whole.status, 'ok');
      assert.equal(whole.rec.win, undefined); // up to 150 s: the whole video
      const saved = () => fs.readFile(path.join(dir, 'index.json'), 'utf8').then(JSON.parse);
      assert.ok(await until(async () => { const i = await saved(); return i.videos[mid.id] && i.videos[short.id]; }, 10000)); // saved a moment after the work
      const index = await saved();
      assert.deepEqual(index.videos[mid.id].win, [20, 31.5]);
      assert.equal(index.videos[short.id].win, undefined);
      if (huge) assert.equal((await svc.request(huge.id)).status, 'none'); // over an hour: not worth keeping
    } finally { await svc.stop(); await fs.rm(dir, { recursive: true, force: true }); }
  });
});

test('service: rougher OPUS-MT subtitles are redone once the better translator works', async () => {
  const dir = await tmp('opus');
  const [a] = english;
  try {
    // the better translator is down: subtitles come out with OPUS-MT and are flagged
    await withEnv(fakeEnv({ FAKE_MT: 'opus-mt' }), async () => {
      const svc = await makeService(dir);
      try { assert.equal((await svc.request(a)).status, 'ok'); } finally { await svc.stop(); }
    });
    const store = await new core.SubsStore(dir).load();
    assert.equal(store.index.videos[a].opus, 1);
    assert.equal(store.needsRedo(a), false); // not while the generator still falls back: it would only make the same again
    assert.equal(store.needsRedo(a, { opus: true }), true);
    // later it works: the background worker redoes it (it first proves itself on another video)
    await withEnv(fakeEnv(), async () => {
      const svc = await makeService(dir, { background: true });
      try {
        assert.ok(await until(async () => JSON.parse(await fs.readFile(path.join(dir, `${a}.json`), 'utf8')).gen.mt === 'fake', 20000));
        assert.ok(await until(async () => JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8')).videos[a]?.opus === undefined, 10000));
      } finally { await svc.stop(); }
    });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

// ── the server ──────────────────────────────────────────────────────────────
test('service: only the maker writes the index; a second ShuaShua on the same folder just looks', async () => {
  const dir = await tmp('passive');
  try {
    const maker = await new core.SubsStore(dir).load();
    assert.equal((await maker.claimWorker()).ok, true);
    await maker.put(record('aaaaaaaaaaa'));
    await maker.save();
    await withEnv(fakeEnv(), async () => {
      const passive = await makeService(dir);
      try {
        const st = passive.status();
        assert.equal(st.enabled, false);
        assert.match(st.reason, /another ShuaShua is already making subtitles/);
        assert.equal(st.count, 1, 'it still sees what exists');
        // the maker's index changes behind its back; stopping must not write the old picture over it
        await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ v: 3, videos: { aaaaaaaaaaa: { l: 'en', n: 20 } }, none: {}, nwhy: {}, day: null, marker: 'maker wrote this' }));
      } finally { await passive.stop(); }
    });
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8')).marker, 'maker wrote this');
    assert.equal(existsSync(path.join(dir, '.subs-worker.lock')), true, 'the maker keeps its lock');
    maker.releaseWorker();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('service: the level is kept to HSK 1-6, and only work the maker would take is counted as added', async () => {
  assert.deepEqual([core.clampLevel(100), core.clampLevel(0.2), core.clampLevel(2.74), core.clampLevel('abc'), core.clampLevel(undefined, 2), core.clampLevel(-3)], [6, 1, 2.5, 3, 2, 3]);
  const dir = await tmp('level');
  await withEnv(fakeEnv({ FAKE_DELAY_MS: '400' }), async () => {
    const svc = await makeService(dir);
    try {
      await sleep(250); // the first look at the library (what the counting relies on)
      const r = svc.want([english[20], 'unknownvid1', 'unknownvid2', english[20]], { level: 100 });
      assert.equal(svc.status().level, 6);
      assert.equal(r.added, 1, 'ids that are not in the library are not work'); // unknown ids, and the same id twice
      svc.want([], { level: 0.2 });
      assert.equal(svc.status().level, 1);
      svc.want([], { level: 'abc' });
      assert.equal(svc.status().level, 1, 'nonsense leaves it alone');
      // a video you added counts once even if the wish list names it too
      const both = svc.want(['customvid03'], { custom: [{ id: 'customvid03', title: 'mine', short: true }] });
      assert.equal(both.added, 1);
    } finally { await svc.stop(); }
  });
  // what was saved is a sane level too (an old or hand-edited file with 100 in it)
  await fs.mkdir(path.join(dir, '.state'), { recursive: true });
  await fs.writeFile(path.join(dir, '.state', 'wishlist.json'), JSON.stringify({ ids: [], custom: [], level: 100 }));
  await withEnv(fakeEnv(), async () => {
    const again = await makeService(dir);
    try { assert.equal(again.status().level, 6); } finally { await again.stop(); }
  });
  await fs.rm(dir, { recursive: true, force: true });
});

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const lanAddress = () => Object.values(os.networkInterfaces()).flat().find((n) => n && (n.family === 'IPv4' || n.family === 4) && !n.internal)?.address;

/** Start tools/serve.mjs (with the stand-ins and a temp subtitle folder). → { port, dir, stop() } */
async function startServer(env = {}, { seed = null } = {}) {
  const port = await freePort();
  const dir = await tmp('serve');
  if (seed) await seed(dir);
  // DICT=off: never download the real dictionary; recordings go to the stand-in edge-tts and a temp folder.
  const child = spawn(process.execPath, [path.join(TOOLS, 'serve.mjs'), '--subs'], {
    env: { ...process.env, ...fakeEnv(), PORT: String(port), YTDLP: FAKE_YTDLP, SUBGEN: FAKE_GEN.join(' '), SUBS_DIR: dir, SUBS_BACKGROUND: 'off', DICT: 'off', EDGE_TTS: FAKE_TTS.join(' '), SAY_DIR: path.join(dir, 'say-x'), SAY_INDEX: path.join(dir, 'audio-more.json'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  assert.ok(await until(() => /Leave this running|Subtitles: not made/.test(out), 15000), out);
  return { port, dir, out: () => out, async stop() { child.kill(); await sleep(100); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); await fs.rm(`${dir}-secret`, { recursive: true, force: true }).catch(() => {}); } };
}
function call(port, pathname, { method = 'GET', headers = {}, body = null, host = `localhost:${port}`, ip = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: ip, port, method, path: pathname, headers: { Host: host, ...headers } }, (res) => {
      let raw = '';
      res.on('data', (d) => { raw += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(raw); } catch { /* not JSON */ } resolve({ status: res.statusCode, raw, json }); });
    });
    req.on('error', reject);
    if (body != null) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}
const post = (port, pathname, body, headers = {}, opts = {}) => call(port, pathname, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-ShuaShua': '1', ...headers }, ...opts });

test('server: API only for this computer\'s own address and the app itself; no GET route for subtitles', async () => {
  const s = await startServer();
  try {
    assert.match(s.out(), /This computer only/);
    const ok = await call(s.port, '/api/status');
    assert.equal(ok.status, 200);
    assert.equal(ok.json.app, 'shuashua');
    assert.equal(ok.json.subs.enabled, true);
    assert.equal((await call(s.port, '/api/status', { host: `127.0.0.1:${s.port}` })).status, 200);
    assert.equal((await call(s.port, '/api/status', { host: `[::1]:${s.port}` })).status, 200);
    // DNS rebinding: the page's own name in Host is something else
    assert.equal((await call(s.port, '/api/status', { host: `evil.example:${s.port}` })).status, 403);
    assert.equal((await call(s.port, '/api/status', { host: 'localhost:1' })).status, 403);
    assert.equal((await call(s.port, '/api/deploy', { host: `evil.example:${s.port}` })).status, 403);
    // the answer for another website's page (browsers say so in Origin / Sec-Fetch-Site)
    assert.equal((await call(s.port, '/api/status', { headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.equal((await call(s.port, '/api/status', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await call(s.port, '/api/status', { headers: { 'Sec-Fetch-Site': 'same-origin', Origin: `http://localhost:${s.port}` } })).status, 200);
    // the old on-demand route is gone
    const gone = await call(s.port, '/api/subs/abcdefghijk');
    assert.equal(gone.status, 404);
    assert.equal((await call(s.port, '/api/subs/abcdefghijk', { method: 'POST', body: {}, headers: { 'Content-Type': 'application/json', 'X-ShuaShua': '1' } })).status, 404);
    // POSTs: the custom header (a web page can't send it without a preflight we never answer) and exactly application/json
    const want = { ids: english.slice(0, 2), level: 3 };
    assert.equal((await call(s.port, '/api/subs/want', { method: 'POST', body: want, headers: { 'Content-Type': 'application/json' } })).status, 403);
    assert.equal((await post(s.port, '/api/subs/want', want, { 'Content-Type': 'text/plain; x=application/json' })).status, 400);
    assert.equal((await post(s.port, '/api/subs/want', want, { 'Content-Type': 'text/plain' })).status, 400);
    assert.equal((await post(s.port, '/api/subs/want', want, { Origin: 'http://evil.example' })).status, 403);
    const good = await post(s.port, '/api/subs/want', { ...want, custom: [{ id: 'customvid01', title: 'x', short: true }] });
    assert.equal(good.status, 200);
    assert.deepEqual(Object.keys(good.json).sort(), ['added', 'budget', 'queued']);
    assert.equal((await call(s.port, '/api/subs/want', { method: 'OPTIONS' })).status, 405); // no CORS preflight answer
    assert.equal((await post(s.port, '/api/config', { autoPublish: false })).status, 200);
  } finally { await s.stop(); }
});

test('server: a Chinese title split across two network chunks arrives whole', async () => {
  const s = await startServer();
  try {
    const bytes = Buffer.from(JSON.stringify({ ids: [], custom: [{ id: 'customvid04', title: '我们去吃火锅', short: true }] }));
    const cut = bytes.indexOf(Buffer.from('我')) + 1; // in the middle of the first hanzi
    const res = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/api/subs/want', headers: { Host: `localhost:${s.port}`, 'Content-Type': 'application/json', 'X-ShuaShua': '1', 'Content-Length': bytes.length } }, (r) => {
        let raw = '';
        r.on('data', (d) => { raw += d; });
        r.on('end', () => resolve({ status: r.statusCode, raw }));
      });
      req.on('error', reject);
      req.write(bytes.subarray(0, cut));
      setTimeout(() => { req.write(bytes.subarray(cut)); req.end(); }, 80);
    });
    assert.equal(res.status, 200, res.raw);
    const wishFile = path.join(s.dir, '.state', 'wishlist.json');
    assert.ok(await until(() => existsSync(wishFile)));
    assert.equal(JSON.parse(readFileSync(wishFile, 'utf8')).custom[0].title, '我们去吃火锅');
  } finally { await s.stop(); }
});

test('server: serves only inside its folders, never hidden files, and only on this computer unless LAN=1', async () => {
  const s = await startServer();
  try {
    assert.equal((await call(s.port, '/')).status, 200);
    assert.equal((await call(s.port, '/.cache/subs.log')).status, 403);
    assert.equal((await call(s.port, '/data/subs/.state/server.json')).status, 403);
    assert.equal((await call(s.port, '/..%2f..%2fpackage.json')).status, 403);
    // a sibling folder whose name starts like the subtitle folder must not be reachable (a prefix check isn't enough)
    await fs.mkdir(`${s.dir}-secret`, { recursive: true });
    await fs.writeFile(path.join(`${s.dir}-secret`, 'token.txt'), 'secret');
    const sneaky = await call(s.port, `/data/subs/..%2f${path.basename(s.dir)}-secret%2ftoken.txt`);
    assert.equal(sneaky.status, 403, sneaky.raw);
    // not reachable from another device on the network
    const lan = lanAddress();
    if (lan) await assert.rejects(call(s.port, '/api/status', { ip: lan, host: `${lan}:${s.port}` }), /ECONNREFUSED/);
  } finally { await s.stop(); }
  const lan = lanAddress();
  if (!lan) return;
  const open = await startServer({ LAN: '1' });
  try {
    assert.equal((await call(open.port, '/api/status', { ip: lan, host: `${lan}:${open.port}` })).status, 200);
    assert.equal((await call(open.port, '/api/status', { ip: lan, host: `evil.example:${open.port}` })).status, 403);
    // other devices may ask for subtitles, but sending to GitHub, settings and deploy info stay on this computer
    assert.equal((await post(open.port, '/api/subs/want', { ids: [] }, {}, { ip: lan, host: `${lan}:${open.port}` })).status, 200);
    assert.equal((await post(open.port, '/api/config', { autoPublish: false }, {}, { ip: lan, host: `${lan}:${open.port}` })).status, 403);
    assert.equal((await post(open.port, '/api/publish', {}, {}, { ip: lan, host: `${lan}:${open.port}` })).status, 403);
    assert.equal((await call(open.port, '/api/deploy', { ip: lan, host: `${lan}:${open.port}` })).status, 403);
  } finally { await open.stop(); }
});

test('server: at start-up, names cut into single characters in saved subtitles are joined with the dictionary', async () => {
  const { writeDict } = await import('../build-dict.mjs');
  const dictDir = path.join(await tmp('dict'), 'cedict');
  await writeDict('沃爾瑪 沃尔玛 [Wo4 er3 ma3] /Walmart, Wal-Mart (retailer)/\n', dictDir);
  const line = '我[wǒ] 去[qù] 沃[wò] 尔[ěr] 玛[mǎ]';
  const rec = { v: 2, vid: english[0], lang: 'en', src: 'gen', stats: { n: 20, lv: [20, 0, 0, 0], w: '' }, cues: Array.from({ length: 5 }, (_, i) => [i * 2, i * 2 + 2, line, 'I go to Walmart']) };
  const s = await startServer({ CEDICT_DIR: dictDir }, {
    seed: async (dir) => {
      await fs.writeFile(path.join(dir, `${english[0]}.json`), JSON.stringify(rec));
      await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ v: 3, videos: { [english[0]]: { l: 'en', n: 20, lv: [20, 0, 0, 0], w: '' } }, none: {} }));
    },
  });
  try {
    assert.ok(await until(() => /joined split-up names .* in 1 subtitle file/.test(s.out()), 10000), s.out());
    const saved = JSON.parse(await fs.readFile(path.join(s.dir, `${english[0]}.json`), 'utf8'));
    assert.equal(saved.cues[0][2], '我[wǒ] 去[qù] 沃尔玛[Wò ěr mǎ|@Walmart]');
    assert.equal(saved.cues[0][3], 'I go to Walmart');
    assert.ok(await until(async () => JSON.parse(await fs.readFile(path.join(s.dir, 'index.json'), 'utf8')).videos[english[0]].n === 15, 5000), 'the index has the new word count');
  } finally { await s.stop(); await fs.rm(path.dirname(dictDir), { recursive: true, force: true }); }
});

test('server: records a word that has no recording, serves it, and lists it for the app', async () => {
  const s = await startServer();
  try {
    const st = await call(s.port, '/api/status');
    assert.equal(st.json.say.enabled, true);
    assert.equal((await call(s.port, '/api/say', { method: 'POST', body: { text: '学习' }, headers: { 'Content-Type': 'application/json' } })).status, 403, 'the X-ShuaShua header is required');
    const r = await post(s.port, '/api/say', { text: '学习', code: 'w' });
    assert.equal(r.status, 200, r.raw);
    assert.match(r.json.f, /^x\/[0-9a-f]{12}$/);
    const mp3 = await call(s.port, `/audio/${r.json.f}.mp3`);
    assert.equal(mp3.status, 200);
    assert.match(mp3.raw, /fake mp3 for 学习/);
    const list = await call(s.port, '/data/audio-more.json');
    assert.deepEqual(list.json.items['w|学习'], { f: r.json.f });
    assert.equal((await post(s.port, '/api/say', { text: 'hello' })).status, 400, 'only Chinese');
    assert.equal((await post(s.port, '/api/say', { text: '学习', code: 'nope' })).status, 400);
    assert.equal((await call(s.port, '/api/status')).json.say.made, 1);
    // text of your own: played from this server, never listed, and nothing else of its hiding place can be read
    const yours = await post(s.port, '/api/say', { text: '小王，我的新地址是和平路十二号', code: 'n' });
    const heard = await call(s.port, `/audio/${yours.json.f}.mp3`);
    assert.equal(heard.status, 200, heard.raw);
    assert.match(heard.raw, /和平路/);
    assert.deepEqual(Object.keys((await call(s.port, '/data/audio-more.json')).json.items), ['w|学习']);
    assert.equal((await call(s.port, '/audio/x/index.json')).status, 404);
    assert.equal((await call(s.port, '/.cache/say/index.json')).status, 403);
  } finally { await s.stop(); }
  // edge-tts can't reach the internet: a quick 503, and the status says so (the app then stops asking for a while)
  const off = await startServer({ FAKE_TTS_FAIL: '1' });
  try {
    const r = await post(off.port, '/api/say', { text: '学习' });
    assert.equal(r.status, 503);
    assert.equal(r.json.ok, false);
    assert.ok((await call(off.port, '/api/status')).json.say.failing);
  } finally { await off.stop(); }
});

test('server: works from a folder with spaces and non-ASCII characters in its name', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shuashua 学习 '));
  try {
    await fs.mkdir(path.join(root, 'tools'));
    await fs.copyFile(path.join(TOOLS, 'serve.mjs'), path.join(root, 'tools', 'serve.mjs'));
    await fs.writeFile(path.join(root, 'index.html'), '<title>ShuaShua test</title>');
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(root, 'tools', 'serve.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    try {
      assert.ok(await until(() => /Subtitles: not made/.test(out), 10000), out);
      const r = await call(port, '/');
      assert.equal(r.status, 200);
      assert.match(r.raw, /ShuaShua test/);
    } finally { child.kill(); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('npm run subs: refuses while the dev server makes subtitles; stops after three failures in a row', async () => {
  const fetchSubs = path.join(TOOLS, 'fetch-subs.mjs');
  const runIt = (dir, args, env = {}, port = '') => spawnSync(process.execPath, [fetchSubs, ...args], {
    encoding: 'utf8', timeout: 60000, env: { ...process.env, ...fakeEnv(), YTDLP: FAKE_YTDLP, SUBGEN: FAKE_GEN.join(' '), SUBS_DIR: dir, PORT: port || '1', ...env },
  });
  const s = await startServer();
  try {
    const r = runIt(s.dir, ['--ids', english[0]], {}, String(s.port));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /npm run dev is already making subtitles/);
    assert.equal(existsSync(path.join(s.dir, `${english[0]}.json`)), false);
  } finally { await s.stop(); }
  const dir = await tmp('bulk');
  try {
    let r = runIt(dir, ['--ids', `${english[0]},${native[0]}`]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const index = JSON.parse(await fs.readFile(path.join(dir, 'index.json'), 'utf8'));
    assert.deepEqual(Object.keys(index.videos).sort(), [english[0], native[0]].sort());
    assert.equal(existsSync(path.join(dir, '.subs-worker.lock')), false); // let go when done
    // a second maker on the same folder (a lock held by a live process) is refused
    const store = new core.SubsStore(dir);
    assert.equal((await store.claimWorker()).ok, true);
    r = runIt(dir, ['--ids', english[1]]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /already making subtitles/);
    store.releaseWorker();
    // yt-dlp broken: it stops after three instead of working through the list
    r = runIt(dir, ['--ids', english.slice(2, 8).join(',')], { FAKE_BROKEN: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /3 videos in a row failed/);
    assert.equal((r.stdout.match(/✗/g) || []).length, 3);
    // an id that isn't in the library works too
    r = runIt(dir, ['--ids', 'customvid01']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(existsSync(path.join(dir, 'customvid01.json')), true);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('npm run subs: a dry run writes nothing, and Ctrl+C ends the video in progress without counting it', async () => {
  const fetchSubs = path.join(TOOLS, 'fetch-subs.mjs');
  const env = (dir, extra = {}) => ({ ...process.env, ...fakeEnv(), YTDLP: FAKE_YTDLP, SUBGEN: FAKE_GEN.join(' '), SUBS_DIR: dir, PORT: '1', ...extra });
  const dir = await tmp('dry');
  try {
    // an index in the old format: loading would tidy it up, but a dry run only looks
    await fs.writeFile(path.join(dir, 'aaaaaaaaaaa.json'), JSON.stringify(record('aaaaaaaaaaa', { src: undefined })));
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ v: 2, videos: { aaaaaaaaaaa: { l: 'en', n: 20 } }, none: { zzzzzzzzzzz: 5 }, day: null }));
    const before = readFileSync(path.join(dir, 'index.json'), 'utf8');
    const r = spawnSync(process.execPath, [fetchSubs, '--dry-run', '--ids', english[0]], { encoding: 'utf8', timeout: 30000, env: env(dir) });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would get subtitles/);
    assert.equal(readFileSync(path.join(dir, 'index.json'), 'utf8'), before);
    assert.deepEqual((await fs.readdir(dir)).sort(), ['aaaaaaaaaaa.json', 'index.json']);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }

  // Ctrl+C in the middle of the second video: the first is kept, the second is neither a failure nor budget spent
  const run = await tmp('sigint');
  try {
    const child = spawn(process.execPath, [fetchSubs, '--ids', english.slice(0, 3).join(',')], { env: env(run, { FAKE_GEN_MS: '1500' }), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
    assert.ok(await until(() => /✓/.test(out), 30000), out);
    assert.ok(await until(() => /\[2\/3\]/.test(out), 10000), out);
    child.kill('SIGINT');
    assert.equal(await exited, 0, out);
    assert.match(out, /Stopped\. 1 new/);
    assert.ok(!/✗/.test(out), `an interrupted video is not reported as a failure:\n${out}`);
    const index = JSON.parse(readFileSync(path.join(run, 'index.json'), 'utf8'));
    assert.deepEqual(Object.keys(index.videos), [english[0]]);
    assert.equal(index.day.n, 1, 'only the finished video was counted');
    assert.equal(existsSync(path.join(run, '.subs-worker.lock')), false);
  } finally { await fs.rm(run, { recursive: true, force: true }); }
});

// ── paths, platforms, the Python half ───────────────────────────────────────
test('paths: no encoded .pathname, Windows venv layout, helpers shared', async () => {
  for (const f of ['subs-core.mjs', 'subs-service.mjs', 'subs-lib.mjs', 'serve.mjs', 'setup.mjs', 'build-audio.mjs', 'fetch-subs.mjs']) {
    const code = readFileSync(path.join(TOOLS, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    assert.ok(!/new URL\([^)]*\)\.pathname/.test(code), `${f} builds a path from URL.pathname (breaks with spaces / on Windows)`);
  }
  assert.equal(core.ROOT, path.resolve(fileURLToPath(new URL('../..', import.meta.url))));
  assert.equal(core.venvExe('python', '/x/.venv'), path.join('/x/.venv', 'bin', 'python'));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'win32' });
  try {
    assert.equal(core.venvExe('yt-dlp', '/x/.venv'), path.join('/x/.venv', 'Scripts', 'yt-dlp.exe'));
    assert.equal(core.venvExe('deno', '/x/.venv'), path.join('/x/.venv', 'Scripts', 'deno.exe'));
  } finally { Object.defineProperty(process, 'platform', platform); }
  assert.equal(core.DEFAULT_YTDLP, core.venvExe('yt-dlp'));
  assert.equal(core.PYTHON, core.venvExe('python'));
});

test('subtitle generator logic (python): chunking, punctuation, hallucinations, language, clip windows', () => {
  const venv = core.venvExe('python');
  const python = existsSync(venv) ? venv : 'python3'; // the project's own Python has numpy for the extra checks
  if (spawnSync(python, ['--version']).status !== 0) return; // no Python here (it's only needed to make subtitles)
  const r = spawnSync(python, ['-B', here('./test_subgen.py')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
