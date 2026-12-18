#!/usr/bin/env node
// Stand-in for edge-tts in tests: takes the same --voice= --rate= --pitch= --text= --write-media= options and
// writes a few bytes instead of contacting Microsoft's service.
//   FAKE_TTS_FAIL=1      fail like edge-tts does with no internet connection
//   FAKE_TTS_LOG=file    append one JSON line per call ({ voice, rate, pitch, text })
//   FAKE_TTS_MS=0        how long "recording" takes
import fs from 'node:fs';

const opt = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const call = { voice: opt('voice'), rate: opt('rate'), pitch: opt('pitch'), text: opt('text') };
if (process.env.FAKE_TTS_LOG) fs.appendFileSync(process.env.FAKE_TTS_LOG, `${JSON.stringify(call)}\n`);
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_TTS_MS || 0)));
if (process.env.FAKE_TTS_FAIL) {
  process.stderr.write('aiohttp.client_exceptions.ClientConnectorError: Cannot connect to host speech.platform.bing.com:443\n');
  process.exit(1);
}
const out = opt('write-media');
if (!out || !call.text) { process.stderr.write('usage: --text= --write-media=\n'); process.exit(2); }
fs.writeFileSync(out, Buffer.from(`ID3 fake mp3 for ${call.text}`));
