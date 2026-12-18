#!/usr/bin/env node
// Finds openly licensed photos (Wikimedia Commons, searched through the Openverse API — no key
// needed) for story backgrounds and picture cards. Images are hot-linked as Wikimedia
// thumbnails with attribution, so nothing large lands in the repo.
//
//   node tools/fetch-images.mjs            # only fills in what's missing
//   node tools/fetch-images.mjs --all      # re-search everything
//
// Bad pick? In tools/image-overrides.json set  "word:猫": { "pick": 2 }  (use the 3rd result)
// or  { "skip": true },  or change the query in tools/image-queries.json, then re-run.
import fs from 'node:fs/promises';

const ROOT = new URL('..', import.meta.url);
const QUERIES = JSON.parse(await fs.readFile(new URL('tools/image-queries.json', ROOT), 'utf8'));
let OVERRIDES = {};
try { OVERRIDES = JSON.parse(await fs.readFile(new URL('tools/image-overrides.json', ROOT), 'utf8')); } catch { /* none */ }
const OUT = new URL('data/images.json', ROOT);
const ALL = process.argv.includes('--all');
const UA = 'ShuaShua/1.0 (personal language-learning app)';
const BAD = /dog meat|dead|death|blood|corpse|war|protest|riot|accident|nude|naked|sex|weapon|gun|execution|funeral|slaughter|butcher|injur|disease|surgery|x-ray|tumou?r|cancer|lgbt|flag of|logo|map of|diagram|chart|graph|stamp|coin|banknote of|poster|svg|signature|seal of|coat of arms/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function thumb(url, width) {
  // https://upload.wikimedia.org/wikipedia/commons/b/be/Hotpot.jpg → …/thumb/b/be/Hotpot.jpg/960px-Hotpot.jpg
  const m = url.match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/([0-9a-f])\/([0-9a-f]{2})\/(.+)$/);
  if (!m || width <= 960) return url;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${m[1]}/${m[2]}/${m[3]}/960px-${m[3]}`;
}

function score(r, query) {
  const title = `${r.title} ${(r.tags || []).map((t) => t.name).join(' ')}`.toLowerCase();
  let s = 0;
  for (const w of query.toLowerCase().split(/\s+/)) if (w.length > 2 && title.includes(w)) s += 2;
  if (r.width >= 1000) s += 1;
  if (r.width && r.height && r.width / r.height > 0.6 && r.width / r.height < 1.9) s += 1;
  if (['cc0', 'pdm', 'by'].includes(r.license)) s += 0.5;
  return s;
}

async function search(query) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&source=wikimedia&page_size=20&mature=false`;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.status === 429) { await sleep(5000 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`Openverse ${r.status}`);
    const d = await r.json();
    return (d.results || [])
      .filter((x) => /\.(jpe?g|png|webp)$/i.test(x.url) && x.width >= 500 && !BAD.test(`${x.title} ${x.url}`))
      .map((x, i) => ({ x, s: score(x, query) - i * 0.15 }))
      .sort((a, b) => b.s - a.s)
      .map(({ x }) => ({
        src: thumb(x.url, x.width), w: x.width, h: x.height, title: x.title,
        by: (x.creator || 'Unknown').replace(/<[^>]+>/g, '').slice(0, 60), lic: `CC ${x.license.toUpperCase()} ${x.license_version || ''}`.trim(),
        link: x.foreign_landing_url,
      }));
  }
  throw new Error('rate limited');
}

let db = { items: {} };
try { db = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch { /* first run */ }
const jobs = [
  ...Object.entries(QUERIES.items).map(([id, q]) => [`item:${id}`, q]),
  ...Object.entries(QUERIES.words).map(([zh, q]) => [`word:${zh}`, q]),
];
let done = 0, failed = 0;
for (const [key, q] of jobs) {
  const o = OVERRIDES[key] || {};
  if (o.skip) { delete db.items[key]; continue; }
  const cur = db.items[key];
  if (!ALL && cur && cur.q === q && (o.pick ?? 0) === (cur.pick ?? 0)) continue;
  try {
    const results = await search(q);
    const pick = results[o.pick ?? 0];
    if (pick) { db.items[key] = { ...pick, q, ...(o.pick ? { pick: o.pick } : {}) }; done++; } else { delete db.items[key]; failed++; console.warn(`  no photo for ${key} (${q})`); }
  } catch (err) { failed++; console.warn(`  ${key}: ${err.message}`); }
  await sleep(700);
}
for (const k of Object.keys(db.items)) if (!jobs.some(([key]) => key === k)) delete db.items[k];
db.updated = new Date().toISOString();
await fs.writeFile(OUT, JSON.stringify(db, null, 0).replace(/,"(item|word):/g, ',\n"$1:') + '\n');
console.log(`images.json: ${Object.keys(db.items).length} photos (${done} new, ${failed} missing).`);
