#!/usr/bin/env node
// Finds openly licensed video footage (Wikimedia Commons) for the 配音 voiceover reels:
// real clips — cats, dunks, rocket launches, noodles — narrated in simple Chinese with
// karaoke hanzi + pinyin. Videos are hot-linked as Commons transcodes with attribution.
//
//   node tools/fetch-videos.mjs           # only fills in what's missing or changed
//   node tools/fetch-videos.mjs --all     # re-search everything
//
// tools/video-queries.json maps a reel id to a search, or to { "file": "File:….webm" } to pin
// an exact Commons file once you've found a good one (add "t": seconds to skip a slow intro).
// Output: data/videos-cc.json
import fs from 'node:fs/promises';

const ROOT = new URL('..', import.meta.url);
const QUERIES = JSON.parse(await fs.readFile(new URL('tools/video-queries.json', ROOT), 'utf8'));
const OUT = new URL('data/videos-cc.json', ROOT);
const ALL = process.argv.includes('--all');
const UA = 'ShuaShua/1.0 (personal language-learning app)';
const API = 'https://commons.wikimedia.org/w/api.php';
const BAD = /dead|death|blood|corpse|war|weapon|gun|slaughter|butcher|injur|surgery|nude|naked|protest|riot|accident|crash|funeral|hunting|kill/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PROPS = 'prop=videoinfo&viprop=url|size|mediatype|derivatives|extmetadata&viurlwidth=640';

async function api(params) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${API}?action=query&format=json&${params}`, { headers: { 'User-Agent': UA } });
    if (r.status === 429) { await sleep(4000 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`Commons ${r.status}`);
    return r.json();
  }
  throw new Error('rate limited');
}

const strip = (html) => String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function shape(page) {
  const vi = page.videoinfo?.[0];
  if (!vi || vi.mediatype !== 'VIDEO') return null;
  const der = vi.derivatives || [];
  const pick = (re, maxH) => der.filter((d) => re.test(d.type) && (d.height || 0) <= maxH).sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  const webm = pick(/^video\/webm/, 720) || pick(/^video\/webm/, 1080);
  const mov = pick(/^video\/(quicktime|mp4)/, 720);
  if (!webm && !mov) return null;
  const md = vi.extmetadata || {};
  return {
    file: page.title,
    webm: webm?.src || null,
    mp4: mov?.src || null,
    poster: vi.thumburl || null,
    w: vi.width, h: vi.height, dur: Math.round(vi.duration || 0),
    title: page.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '').slice(0, 90),
    by: strip(md.Artist?.value || 'Unknown').slice(0, 60),
    lic: strip(md.LicenseShortName?.value || ''),
    link: vi.descriptionurl,
  };
}

function score(v, q) {
  const title = v.title.toLowerCase();
  let s = 0;
  for (const w of q.toLowerCase().split(/\s+/)) if (w.length > 2 && title.includes(w)) s += 2;
  if (v.dur >= 6 && v.dur <= 90) s += 2; else if (v.dur > 240) s -= 2;
  if (v.h >= 720) s += 1;
  if (v.h > v.w) s += 1.5; // vertical footage suits the feed
  if (v.webm && v.mp4) s += 0.5;
  return s;
}

async function search(q) {
  const d = await api(`generator=search&gsrsearch=${encodeURIComponent(`filetype:video ${q}`)}&gsrnamespace=6&gsrlimit=15&${PROPS}`);
  return Object.values(d.query?.pages || {})
    .sort((a, b) => a.index - b.index)
    .map(shape)
    .filter((v) => v && v.dur >= 4 && !BAD.test(v.title))
    .map((v, i) => ({ v, s: score(v, q) - i * 0.15 }))
    .sort((a, b) => b.s - a.s)
    .map(({ v }) => v);
}

async function byFile(file) {
  const d = await api(`titles=${encodeURIComponent(file)}&${PROPS}`);
  const page = Object.values(d.query?.pages || {})[0];
  return page ? shape(page) : null;
}

let db = { items: {} };
try { db = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch { /* first run */ }
let done = 0, failed = 0;
for (const [id, spec] of Object.entries(QUERIES)) {
  const o = typeof spec === 'string' ? { q: spec } : spec;
  const sig = `${o.file || `${o.q}#${o.pick || 0}`}${o.t ? `@${o.t}` : ''}`;
  if (!ALL && db.items[id]?.sig === sig) continue;
  try {
    const v = o.file ? await byFile(o.file) : (await search(o.q))[o.pick || 0];
    if (v) { db.items[id] = { ...v, ...(o.t ? { t: o.t } : {}), sig }; done++; } else { delete db.items[id]; failed++; console.warn(`  no video for ${id} (${sig})`); }
  } catch (err) { failed++; console.warn(`  ${id}: ${err.message}`); }
  await sleep(500);
}
for (const k of Object.keys(db.items)) if (!(k in QUERIES)) delete db.items[k];
db.updated = new Date().toISOString();
await fs.writeFile(OUT, JSON.stringify(db, null, 0).replace(/,"(reel-)/g, ',\n"$1') + '\n');
console.log(`videos-cc.json: ${Object.keys(db.items).length} clips (${done} new, ${failed} missing).`);
