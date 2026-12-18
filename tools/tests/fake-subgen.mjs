#!/usr/bin/env node
// Stand-in for tools/subgen.py in tests: same JSON-lines protocol, canned subtitles, no models.
// Each FAKE_ setting is a comma-separated list of video ids (or "1" for every video).
//   FAKE_NOSPEECH=ids   videos with no speech (music only)
//   FAKE_LANGUAGE=ids   videos in another language (Cantonese…)
//   FAKE_JUNK=ids       videos where it "hears" one word over and over (music)
//   FAKE_FAIL=ids       videos the generator fails on (not a verdict about the video)
//   FAKE_GEN_MS=150     how long "listening" + "translating" take
//   FAKE_WARM_MS=0      how long loading the models takes (it says "loading …" on stderr meanwhile)
//   FAKE_MT=fake        the translator it reports (opus-mt = the rougher fallback)
//   FAKE_WARN=1         at start-up, complain on stderr that the better translator couldn't load
//   FAKE_GEN_LOG=file   append every job and command it receives as a JSON line
//   FAKE_SPLIT=1        write each result in tiny pieces (7 bytes), so a 3-byte hanzi is cut in two between reads
// A video longer than the job's "whole" limit gets a window (win) like the real thing: cues start at 20 s.
import fs from 'node:fs';
import readline from 'node:readline';

const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sayInPieces = async (o) => { // like say(), but in 7-byte pieces with a pause between: the reader sees a hanzi cut in two
  const buf = Buffer.from(`${JSON.stringify(o)}\n`);
  for (let i = 0; i < buf.length; i += 7) { process.stdout.write(buf.subarray(i, i + 7)); await wait(2); }
};
const ms = Number(process.env.FAKE_GEN_MS || 150);
const hit = (name, id) => { const v = process.env[name] || ''; return v === '1' || v.split(',').includes(id); };
const mt = process.env.FAKE_MT || 'fake';
if (process.env.FAKE_WARN) process.stderr.write("LLM translator unavailable (no network); using OPUS-MT for now, trying the LLM again in 30 min\n");
say({ event: 'ready', threads: 1 });
const zh = ['（测试字幕）我们今天去吃火锅', '这个视频太好看了', '你觉得怎么样？', '我还想再看一次'];
const en = ['(test subtitles) Today we are going to eat hotpot', 'This video is so good', 'What do you think?', 'I want to watch it again'];
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const job = JSON.parse(line);
  if (process.env.FAKE_GEN_LOG) fs.appendFileSync(process.env.FAKE_GEN_LOG, `${JSON.stringify(job)}\n`);
  if (job.cmd === 'warm') {
    const w = Number(process.env.FAKE_WARM_MS || 0);
    if (w) { process.stderr.write('loading speech model "small" (first time: downloads it)…\n'); await wait(w); }
    say({ event: 'warm', ok: true, mt });
    continue;
  }
  if (job.cmd) { say({ event: job.cmd, ok: true }); continue; }
  say({ id: job.id, event: 'step', step: 'listen' });
  await wait(ms / 2);
  if (hit('FAKE_NOSPEECH', job.id)) { say({ id: job.id, ok: false, error: 'no-speech', detail: '0.0 s of speech' }); continue; }
  if (hit('FAKE_LANGUAGE', job.id)) { say({ id: job.id, ok: false, error: 'language', detail: 'Cantonese (80%) — only Mandarin is supported' }); continue; }
  if (hit('FAKE_FAIL', job.id)) { say({ id: job.id, ok: false, error: 'failed', detail: 'something broke inside the generator' }); continue; }
  say({ id: job.id, event: 'step', step: 'translate' });
  await wait(ms / 2);
  const windowed = job.dur > (job.whole || 150);
  const t0 = windowed ? 20 : 0;
  const junk = hit('FAKE_JUNK', job.id);
  const cues = zh.map((z, i) => ({ start: t0 + i * 3, end: t0 + i * 3 + 2.5, zh: junk ? '我 我' : z, en: junk ? 'I I' : en[i] }));
  const result = { id: job.id, ok: true, lang: job.lang || job.hint || 'en', speech: 12, secs: ms / 1000, asr: 'fake', mt, cues, ...(windowed ? { win: [cues[0].start, cues.at(-1).end] } : {}) };
  if (process.env.FAKE_SPLIT) await sayInPieces(result); else say(result);
}
