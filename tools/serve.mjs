#!/usr/bin/env node
// Local server for ShuaShua (no dependencies).
//   npm run dev                    → http://localhost:8080, with automatic subtitles
//   PORT=3000 npm run dev
//   node tools/serve.mjs           → plain static server (no subtitle fetching)
// It listens on this computer only (127.0.0.1). Your phone uses the deployed site (GitHub Pages, see
// README), so it doesn't need to reach this server. To also open the feed from another device on
// your Wi-Fi: LAN=1 npm run dev (note: phones treat a LAN http:// address as "insecure", so the
// mic and offline mode only work on https or on localhost). Even then, sending to GitHub and changing
// settings only work from this computer.
//
// With --subs (what `npm run dev` passes), it also makes tap-able Chinese subtitles for videos in the
// background, with speech recognition + translation on this computer (tools/subs-service.mjs), and can
// send them to your GitHub repo so the deployed site on your phone gets them. SUBS=off turns that
// off; YTDLP / SUBGEN / SUBS_DIR override yt-dlp, the generator and the subtitle folder (tests);
// SUBS_BACKGROUND=off makes subtitles only for the videos the app asks for (tests).
//
// The API (/api/…) only answers requests for this server's own address (so a web page on another
// site can't reach it through DNS tricks), from the app itself (not other sites), and POSTs must
// carry the header X-ShuaShua: 1, which a web page on another site can't send without asking
// permission first (and this server never grants it).
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const EXPLICIT_PORT = Boolean(process.env.PORT);
let port = Number(process.env.PORT) || 8080;
const LAN = /^(1|true|yes|on)$/i.test(process.env.LAN || '');
const HOST = LAN ? '0.0.0.0' : '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg',
};
const COMPRESS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.webmanifest', '.txt']);
const gzCache = new Map(); // file → { key, buf }

let subs = null;
if (process.argv.includes('--subs') && process.env.SUBS !== 'off') {
  const { createSubsService } = await import('./subs-service.mjs');
  subs = await createSubsService({
    dir: process.env.SUBS_DIR || path.join(ROOT, 'data', 'subs'),
    ...(process.env.YTDLP ? { bin: process.env.YTDLP } : { autoUpdate: true }),
    ...(process.env.SUBGEN ? { genCmd: process.env.SUBGEN.split(' ') } : {}),
    ...(process.env.SUBS_BACKGROUND === 'off' ? { background: false } : {}),
  });
}

// Recordings of words that have none yet, made on demand with the lesson voices (tools/say.mjs). SAY=off turns it off;
// EDGE_TTS / SAY_DIR / SAY_INDEX swap the tool, the folder and the list (tests). Loaded lazily: a copy of this file on
// its own (no tools/say.mjs next to it) is still a working static server.
let say = null;
if (process.env.SAY !== 'off') {
  say = await import('./say.mjs').then((m) => m.createSay({
    ...(process.env.EDGE_TTS ? { cmd: process.env.EDGE_TTS.split(' '), enabled: true } : {}),
    ...(process.env.SAY_DIR ? { dir: process.env.SAY_DIR } : {}),
    ...(process.env.SAY_INDEX ? { indexFile: process.env.SAY_INDEX } : {}),
    onNew: () => subs?.noteChange?.(),
    log: (m) => console.log(`  [voice] ${m}`),
  })).catch(() => null);
}

// The full dictionary (data/cedict/, tools/build-dict.mjs): `npm run dev` builds it the first time, in the background.
if (subs && process.env.DICT !== 'off') {
  import('./build-dict.mjs')
    .then((m) => m.ensureDict({ log: (msg) => console.log(`  [dictionary] ${msg}`) }))
    .then((meta) => { if (meta) { subs.noteChange?.(); return subs.rejoinNames?.(); } })
    .catch((err) => console.log(`  [dictionary] couldn't build it (${err.message}); word look-ups use the built-in list until then; npm run dict tries again`));
}

const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(body == null ? '' : JSON.stringify(body));

const local = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// Names this server answers to: this computer, and (only with LAN=1) its Wi-Fi address and host name.
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const lanNames = () => {
  const names = new Set([os.hostname().toLowerCase()]);
  for (const nets of Object.values(os.networkInterfaces())) for (const n of nets || []) if (n.family === 'IPv4' || n.family === 4) names.add(n.address);
  return names;
};
/** Is the request addressed to this server (Host header)? Stops DNS rebinding (evil.example pointing at 127.0.0.1). */
function hostOk(req) {
  const m = String(req.headers.host || '').toLowerCase().match(/^(\[[^\]]+\]|[^:/]+)(?::(\d+))?$/);
  if (!m || Number(m[2] || 80) !== port) return false;
  return LOCAL_NAMES.has(m[1]) || (LAN && lanNames().has(m[1]));
}
/** Does the request come from the app itself, not from a page on another site? */
function ownOrigin(req) {
  const site = req.headers['sec-fetch-site']; // sent by modern browsers: same-origin (the app), none (typed address)
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch { return false; }
}

/** JSON body of a POST. Exactly application/json (not "text/plain; x=application/json", which any web page can send). */
async function body(req) {
  if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') return null;
  // Collect the raw bytes and decode once: decoding chunk by chunk would break a hanzi (3 bytes) that is split between two chunks.
  const chunks = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 64000) return null; chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return null; }
}

async function api(req, res, url) {
  const off = { enabled: false, reason: 'server started without --subs (use npm run dev)' };
  if (!hostOk(req) || !ownOrigin(req)) return json(res, 403, { status: 'not allowed' });
  if (req.method === 'GET') {
    if (url.pathname === '/api/status') return json(res, 200, { app: 'shuashua', subs: subs ? subs.status() : off, say: say ? say.status() : { enabled: false } });
    if (url.pathname === '/api/deploy') return local(req) ? json(res, 200, subs ? await subs.info() : { repo: false }) : json(res, 403, { status: 'only from the computer running the server' });
    return json(res, 404, { status: 'unknown endpoint' });
  }
  if (req.method !== 'POST') return json(res, 405, { status: 'method not allowed' });
  if (req.headers['x-shuashua'] !== '1') return json(res, 403, { status: 'missing X-ShuaShua header' });
  const b = await body(req);
  if (!b) return json(res, 400, { status: 'expected a JSON body' });
  // A recording of a word (or short line) that has none: { text, code } → { ok, f: 'x/<id>' } (the file is audio/x/<id>.mp3).
  if (url.pathname === '/api/say') {
    if (!say) return json(res, 503, { ok: false, detail: 'recording is off' });
    const r = await say.say(b.text, typeof b.code === 'string' ? b.code : 'w');
    return json(res, r.ok ? 200 : r.status || 503, r);
  }
  if (!subs) return json(res, 503, { status: 'off', ...off });
  // The app's wish list: make subtitles for these videos next (up to 120 ids, best first), plus the videos you added.
  if (url.pathname === '/api/subs/want') return json(res, 200, subs.want(Array.isArray(b.ids) ? b.ids : [], { level: b.level, custom: b.custom }));
  // Sending to GitHub and changing settings: only from this computer.
  if (!local(req)) return json(res, 403, { status: 'only from the computer running the server' });
  if (url.pathname === '/api/publish') return json(res, 200, await subs.publishNow());
  if (url.pathname === '/api/config') return json(res, 200, await subs.setConfig(b));
  return json(res, 404, { status: 'unknown endpoint' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const rel = decodeURIComponent(url.pathname);
    // Subtitles and on-demand recordings can live outside the project (SUBS_DIR, SAY_DIR, SAY_INDEX: tests).
    let base = ROOT;
    let sub = rel;
    if (subs && rel.startsWith('/data/subs/')) { base = subs.dir; sub = rel.slice('/data/subs/'.length); }
    else if (say && rel.startsWith('/audio/x/') && say.dir !== path.join(ROOT, 'audio', 'x')) { base = say.dir; sub = rel.slice('/audio/x/'.length); }
    else if (say && rel === '/data/audio-more.json' && say.indexFile !== path.join(ROOT, 'data', 'audio-more.json')) { base = path.dirname(say.indexFile); sub = path.basename(say.indexFile); }
    let file = path.normalize(path.join(base, sub));
    // Stay inside the folder, and never serve hidden files or folders (.cache, .venv, .git…) on any OS.
    const inside = path.relative(base, file);
    if (inside.startsWith('..') || path.isAbsolute(inside) || inside.split(path.sep).some((s) => s.startsWith('.'))) { res.writeHead(403).end('Forbidden'); return; }
    let stat = await fs.stat(file).catch(() => null);
    if (stat?.isDirectory()) { file = path.join(file, 'index.html'); stat = await fs.stat(file).catch(() => null); }
    // A recording of your own text is not among the others (those go to GitHub): only this server has it (tools/say.mjs).
    const own = !stat && say && rel.match(/^\/audio\/x\/([0-9a-f]{12}\.mp3)$/);
    if (own) { file = path.join(say.localDir, own[1]); stat = await fs.stat(file).catch(() => null); }
    if (!stat) throw new Error('missing');
    const ext = path.extname(file);
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag, 'Accept-Ranges': 'bytes', Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers).end(); return; }
    // Byte ranges: Safari won't play audio without them.
    const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    if (range && (range[1] || range[2])) {
      const size = stat.size;
      let start = range[1] ? Number(range[1]) : size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : size - 1;
      start = Math.max(0, start);
      end = Math.min(end, size - 1);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
      const fh = await fs.open(file);
      const buf = Buffer.alloc(end - start + 1);
      await fh.read(buf, 0, buf.length, start);
      await fh.close();
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': buf.length }).end(buf);
      return;
    }
    let body = await fs.readFile(file);
    if (COMPRESS.has(ext) && body.length > 1400 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      const hit = gzCache.get(file);
      if (hit?.key === etag) body = hit.buf;
      else { body = zlib.gzipSync(body, { level: 6 }); gzCache.set(file, { key: etag, buf: body }); }
      headers['Content-Encoding'] = 'gzip';
    }
    res.writeHead(200, { ...headers, 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});

/** Is the thing already on this port a running copy of ShuaShua? */
async function isShuaShua(p) {
  try {
    const r = await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(1500) });
    return /ShuaShua/.test(await r.text());
  } catch {
    return false;
  }
}

server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') { console.error(`\n  Could not start the server: ${err.message}\n`); process.exit(1); }
  if (await isShuaShua(port)) {
    console.log(`\n  刷刷 ShuaShua is already running → http://localhost:${port}\n  Nothing to do: just open that address. (To restart it, stop the other copy first.)\n`);
    process.exit(0);
  }
  if (EXPLICIT_PORT || port >= 8089) {
    console.error(`\n  Port ${port} is being used by another program.\n  Pick a different one, e.g.:  PORT=8090 npm run dev\n`);
    process.exit(1);
  }
  console.warn(`  Port ${port} is busy (another program), trying ${port + 1}…`);
  console.warn('  Heads-up: progress is saved per address, so open ShuaShua on the same port each time.');
  port += 1;
  server.listen(port, HOST);
});

server.on('listening', () => {
  console.log(`\n  刷刷 ShuaShua running:\n  → http://localhost:${port}`);
  if (LAN) {
    for (const nets of Object.values(os.networkInterfaces())) for (const n of nets || []) if (n.family === 'IPv4' && !n.internal) console.log(`  → http://${n.address}:${port}  (other devices on the same Wi-Fi)`);
  } else console.log('  (This computer only. Your phone uses the deployed site: npm run deploy. LAN=1 npm run dev opens it to your Wi-Fi too.)');
  if (!subs) console.log('  (Subtitles: not made by this server; `npm run dev` turns them on.)');
  else console.log('  Leave this running: it keeps making subtitles in the background (one video ≈ 1 min).');
  console.log('');
});

server.listen(port, HOST);
