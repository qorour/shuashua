#!/usr/bin/env node
// The last step of building the site (.github/workflows/deploy.yml): node tools/stamp.mjs _site
//  1. Names this version of the app after its contents. On the site the service worker opens the app from the phone's
//     own copy first (sw.js), so it has to be told when there is something new: a stamp worked out from the app's
//     files goes into sw.js, a changed sw.js is what phones notice, and new subtitles alone don't change it.
//  2. Writes build.json: the commit this site was made from, so your PC can see that a send really arrived
//     (tools/live.mjs) and the phone can tell when the site has stopped updating (js/health.js).
// It fails loudly when it can't: a site whose stamp never changes would never update on the phone.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const EMPTY = "const STAMP = '';";

/** What sw.js itself says: the files that make up the app, and which of those change without a new version. */
export function shellOf(sw) {
  const ctx = { self: { addEventListener() {}, location: { origin: 'https://site.invalid' } }, caches: {}, URL };
  vm.runInNewContext(`${sw}\nself.found = { shell: [...SHELL], live: String(LIVE) };`, ctx);
  const m = /^\/(.*)\/$/.exec(ctx.self.found.live);
  return { shell: ctx.self.found.shell, live: new RegExp(m[1]) };
}

/** A short name for this exact set of app files (12 hex digits). Live files (subtitle index, video library) don't count. */
export function stampOf(dir) {
  const sw = readFileSync(path.join(dir, 'sw.js'), 'utf8');
  const { shell, live } = shellOf(sw);
  const hash = crypto.createHash('sha256').update(sw);
  for (const f of [...new Set(shell.map((u) => u.replace(/^\.\//, '') || 'index.html'))].sort()) {
    if (live.test(`/${f}`)) continue;
    hash.update(`\n${f}\n`).update(readFileSync(path.join(dir, f))); // a missing file throws: the app couldn't be saved on the phone
  }
  return hash.digest('hex').slice(0, 12);
}

/** Put the stamp into <dir>/sw.js and write <dir>/build.json. → what build.json says */
export function stampSite(dir, { sha = null, from = null, at = new Date().toISOString() } = {}) {
  const file = path.join(dir, 'sw.js');
  const sw = readFileSync(file, 'utf8');
  if (sw.split(EMPTY).length !== 2) throw new Error(`sw.js has no "${EMPTY}" line to fill in (or more than one)`);
  const stamp = stampOf(dir);
  writeFileSync(file, sw.replace(EMPTY, `const STAMP = '${stamp}';`));
  if (!readFileSync(file, 'utf8').includes(`const STAMP = '${stamp}';`)) throw new Error('the stamp did not get into sw.js');
  const build = { sha, from, at, stamp };
  writeFileSync(path.join(dir, 'build.json'), `${JSON.stringify(build)}\n`);
  return build;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] || '_site');
  // HEAD, not only the commit that started the build: the daily job adds a commit of its own while it runs.
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
  try {
    const b = stampSite(dir, { sha: head.status === 0 ? head.stdout.trim() : null, from: process.env.GITHUB_SHA || null });
    console.log(`stamped ${b.stamp}, commit ${b.sha || 'unknown'}`);
  } catch (err) {
    console.error(`::error::Couldn't stamp the site: ${err.message}`);
    process.exit(1);
  }
}
