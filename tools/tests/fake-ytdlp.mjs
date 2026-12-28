#!/usr/bin/env node
// Stand-in for yt-dlp in tests: "downloads" a tiny fake audio file instead of contacting YouTube.
// Understands --version and the audio download the subtitle maker uses (-o <dir>/%(id)s.%(ext)s URL).
// Each FAKE_ setting below is "1" (every video) or a comma-separated list of video ids.
//   FAKE_GONE=id1,id2     videos that are private/removed
//   FAKE_429=1            pretend YouTube is rate-limiting (HTTP Error 429)
//   FAKE_TRYLATER=1       YouTube's newer wording: "Video unavailable. This content isn't available, try again later"
//   FAKE_CAPTCHA=1        "YouTube is requiring a captcha challenge"
//   FAKE_AGE=id           "Sign in to confirm your age" (age-restricted: permanent, not a bot check)
//   FAKE_OFFLINE=1        this PC has no internet: the name lookup fails
//   FAKE_PARTIAL=1        the audio file is written, then the download dies half-way (exit 1)
//   FAKE_PARTIAL_429=1    …with a 429 half-way
//   FAKE_BROKEN=1         yt-dlp itself is broken: fails every time with an unfamiliar error
//   FAKE_HANG=1           the audio file is written, then it hangs (until the maker's time limit kills it)
//   FAKE_DELAY_MS=300     how long a "download" takes
//   FAKE_YTDLP_LOG=file   append the arguments of every call as a JSON line
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2026.12.12'); process.exit(0); }
const tpl = args[args.indexOf('-o') + 1];
const id = (args.at(-1).match(/v=([\w-]{11})/) || [])[1];
if (process.env.FAKE_YTDLP_LOG) fs.appendFileSync(process.env.FAKE_YTDLP_LOG, `${JSON.stringify({ id, args })}\n`);
const hit = (name) => { const v = process.env[name] || ''; return v === '1' || v.split(',').includes(id); };
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_DELAY_MS || 300)));
console.log(`[youtube] Extracting URL: https://www.youtube.com/watch?v=${id}`);
if (hit('FAKE_429')) { console.error(`ERROR: [youtube] ${id}: HTTP Error 429: Too Many Requests`); process.exit(1); }
if (hit('FAKE_TRYLATER')) { console.error(`ERROR: [youtube] ${id}: Video unavailable. This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour`); process.exit(1); }
if (hit('FAKE_CAPTCHA')) { console.error(`ERROR: [youtube] ${id}: YouTube is requiring a captcha challenge before playback`); process.exit(1); }
if (hit('FAKE_AGE')) { console.error(`ERROR: [youtube] ${id}: Sign in to confirm your age. This video may be inappropriate for some users.`); process.exit(1); }
if (hit('FAKE_GONE')) { console.error(`ERROR: [youtube] ${id}: Video unavailable. This video is private`); process.exit(1); }
if (hit('FAKE_BROKEN')) { console.error(`ERROR: [youtube] ${id}: Unable to extract player response; please report this issue`); process.exit(1); }
if (hit('FAKE_OFFLINE')) { console.error(`ERROR: [youtube] ${id}: Unable to download API page: HTTPSConnection(host='www.youtube.com', port=443): Failed to resolve 'www.youtube.com' ([Errno -3] Temporary failure in name resolution) (caused by TransportError())`); process.exit(1); }
const out = tpl.replace('%(id)s', id).replace('%(ext)s', 'webm');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, 'FAKE AUDIO');
console.log(`[download] Destination: ${out}`);
if (hit('FAKE_PARTIAL')) { console.error('ERROR: unable to download video data: [Errno 104] Connection reset by peer'); process.exit(1); }
if (hit('FAKE_HANG')) await new Promise(() => setTimeout(() => {}, 600000));
if (hit('FAKE_PARTIAL_429')) { console.error('ERROR: unable to download video data: HTTP Error 429: Too Many Requests'); process.exit(1); }
