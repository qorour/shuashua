// Tests for the way from this PC to the phone: does the site have what was sent (tools/live.mjs), the stamp that tells
// phones there is a new version (tools/stamp.mjs), and the service worker that opens the app from its own copy (sw.js).
// No network: GitHub, the site, the clock and the browser's caches are stand-ins. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { confirmLive } from '../live.mjs';
import { stampSite, stampOf, shellOf } from '../stamp.mjs';
import { workflowProblem } from '../preflight.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// ═══ is it live? ════════════════════════════════════════════════════════════
const OURS = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
/**
 * A pretend world: `site(t)` is what build.json says after t seconds (null = 404, 'down' = no connection), `runs(t)`
 * GitHub's list of builds, `jobs` the jobs of a run, contains(sha) whether that commit includes ours.
 */
function world({ site = () => null, runs = () => [], jobs = [], contains = () => false, apiStatus = 200 } = {}) {
  let t = 0;
  const asked = { site: 0, api: 0 };
  const said = [];
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  const opts = {
    site: 'https://tester.github.io/x/', owner: 'tester', name: 'x', sha: OURS, onStep: (s) => said.push(s),
    now: () => 1e12 + t * 1000, sleep: async (ms) => { t += ms / 1000; },
    git: async (args) => ({ code: args[0] === 'merge-base' ? (contains(args[3]) ? 0 : 1) : 0, out: '' }),
    fetch: async (url) => {
      if (url.startsWith('https://tester.github.io/x/build.json?t=')) {
        asked.site++;
        const b = site(t);
        if (b === 'down') throw new Error('fetch failed');
        return b ? reply(200, b) : reply(404, null);
      }
      assert.match(url, /^https:\/\/api\.github\.com\/repos\/tester\/x\/actions\/runs/);
      asked.api++;
      if (apiStatus !== 200) return reply(apiStatus, null);
      if (/jobs$/.test(url)) return reply(200, { jobs });
      assert.match(url, new RegExp(`head_sha=${OURS}`));
      return reply(200, { workflow_runs: runs(t) });
    },
  };
  return { opts, asked, said, seconds: () => t };
}
const RUN = { id: 7, run_number: 7, status: 'completed', conclusion: 'failure', html_url: 'https://github.com/tester/x/actions/runs/7' };

test('live: only the site itself can say so: the commit it was built from, or a newer one that contains it', async () => {
  const w = world({ site: (t) => (t < 90 ? { sha: OLD, from: OLD } : { sha: OURS, from: OURS }), runs: () => [{ ...RUN, status: 'in_progress', conclusion: null }] });
  const r = await confirmLive(w.opts);
  assert.equal(r.live, true);
  assert.ok(r.secs >= 90 && r.secs <= 96, `${r.secs} s`);
  assert.deepEqual(w.said, ['GitHub is building the site…'], 'said once');
  assert.ok(w.asked.api <= 7, `GitHub allows 60 questions an hour, this took ${w.asked.api}`);
  // the daily job adds a commit of its own: built "from" ours
  assert.equal((await confirmLive(world({ site: () => ({ sha: NEWER, from: OURS }) }).opts)).live, true);
  // ours was replaced by a newer push that contains it…
  assert.equal((await confirmLive(world({ site: () => ({ sha: NEWER, from: NEWER }), contains: (s) => s === NEWER }).opts)).live, true);
  // …but a build of something else is not ours
  assert.equal((await confirmLive(world({ site: () => ({ sha: OLD, from: OLD }) }).opts)).live, false);
  // already there: no waiting at all
  const now = world({ site: () => ({ sha: OURS }) });
  assert.deepEqual([await confirmLive(now.opts), now.seconds()], [{ live: true, secs: 0 }, 0]);
});

test('live: a build that fails is named in plain words, with the step', async () => {
  const jobs = [{ name: 'build', conclusion: 'failure', html_url: 'https://github.com/tester/x/actions/runs/7/job/1', steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Check content and logic', conclusion: 'failure' }, { name: 'Assemble site', conclusion: 'skipped' }] }, { name: 'deploy', conclusion: 'skipped' }];
  const w = world({ runs: () => [RUN], jobs });
  const r = await confirmLive(w.opts);
  assert.deepEqual([r.live, r.failed, r.why, r.url], [false, true, 'the step "Check content and logic" failed', jobs[0].html_url]);
  assert.ok(w.seconds() < 60, 'told within a minute, not after the full wait');
  const unreadable = await confirmLive(world({ runs: () => [RUN], jobs: [] }).opts);
  assert.match(unreadable.why, /can't read the build file/);
  // Switching Pages on: the first build fails, a second one is started right after. That is not a failure.
  const second = world({ site: (t) => (t > 100 ? { sha: OURS } : null), runs: (t) => (t < 30 ? [RUN] : [RUN, { ...RUN, id: 8, run_number: 8, status: 'in_progress', conclusion: null }]), jobs });
  assert.equal((await confirmLive(second.opts)).live, true);
});

test('live: cancelled, rate-limited, offline for a while, never: no false alarm, and no false "live"', async () => {
  const cancelled = world({ site: (t) => (t > 60 ? { sha: NEWER } : null), contains: (s) => s === NEWER, runs: () => [{ ...RUN, conclusion: 'cancelled' }] });
  assert.equal((await confirmLive(cancelled.opts)).live, true, 'a newer push took over');
  const limited = world({ site: (t) => (t > 120 ? { sha: OURS } : null), apiStatus: 403 });
  assert.equal((await confirmLive(limited.opts)).live, true);
  assert.equal(limited.asked.api, 1, 'GitHub said no: not asked again');
  assert.equal((await confirmLive(world({ site: (t) => (t < 80 ? 'down' : { sha: OURS }) }).opts)).live, true);
  const never = await confirmLive(world().opts);
  assert.deepEqual([never.live, never.failed], [false, undefined], 'a timeout is not a failure');
  assert.match(never.why, /not confirmed yet/);
  const stop = new AbortController();
  const w = world();
  const stopped = await confirmLive({ ...w.opts, signal: stop.signal, sleep: async () => stop.abort() });
  assert.deepEqual([stopped.live, stopped.stopped], [false, true]);
});

// ═══ the stamp ══════════════════════════════════════════════════════════════
/** A small copy of the site: the real sw.js, and a line of text for every file in its list. */
function smallSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shuashua-site-'));
  const sw = read('sw.js');
  for (const u of shellOf(sw).shell) {
    const f = path.join(dir, u.replace(/^\.\//, '') || 'index.html');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `// ${u}\n`);
  }
  fs.writeFileSync(path.join(dir, 'sw.js'), sw);
  return { dir, edit: (f, text) => fs.writeFileSync(path.join(dir, f), text), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('stamp: any change to the app changes it, new subtitles or videos do not', () => {
  const s = smallSite();
  try {
    const before = stampOf(s.dir);
    assert.match(before, /^[0-9a-f]{12}$/);
    for (const f of ['data/subs/index.json', 'data/youtube.json', 'data/audio-more.json']) s.edit(f, '{"new":1}');
    assert.equal(stampOf(s.dir), before, 'phones must not download the whole app again for a few subtitles');
    for (const f of ['js/feed.js', 'css/app.css', 'index.html', 'data/audio.json', 'js/views/settings.js']) {
      const was = stampOf(s.dir);
      s.edit(f, '// edited');
      assert.notEqual(stampOf(s.dir), was, f);
    }
    s.edit('sw.js', `${read('sw.js')}\n// edited`);
    assert.notEqual(stampOf(s.dir), before);
  } finally { s.done(); }
});

test('stamp: it lands in sw.js and build.json, and anything odd fails the build', () => {
  const s = smallSite();
  try {
    const b = stampSite(s.dir, { sha: OURS, from: NEWER, at: '2026-12-26T00:00:00.000Z' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'build.json'), 'utf8')), { sha: OURS, from: NEWER, at: '2026-12-26T00:00:00.000Z', stamp: b.stamp });
    assert.ok(fs.readFileSync(path.join(s.dir, 'sw.js'), 'utf8').includes(`const STAMP = '${b.stamp}';`));
    assert.throws(() => stampSite(s.dir), /no "const STAMP = '';" line/, 'already stamped, or the line was edited away');
    fs.copyFileSync(path.join(ROOT, 'sw.js'), path.join(s.dir, 'sw.js'));
    fs.rmSync(path.join(s.dir, 'js/feed.js'));
    const cli = spawnSync(process.execPath, [path.join(ROOT, 'tools/stamp.mjs'), s.dir], { encoding: 'utf8' });
    assert.equal(cli.status, 1, 'an app file that is not there stops the build');
    assert.match(cli.stderr, /::error::.*feed\.js/);
  } finally { s.done(); }
});

test('stamp: the build does it after copying the site, and the folder on this PC stays unstamped', () => {
  const yml = read('.github/workflows/deploy.yml');
  assert.equal(workflowProblem(yml), null);
  assert.match(yml, /cp -r [^\n]+ _site\/\n(?: +#[^\n]*\n)* +node tools\/stamp\.mjs _site\n/);
  assert.match(read('sw.js'), /^const STAMP = '';$/m, 'on this PC everything is asked for first, so edits show at once');
});

// ═══ the service worker ═════════════════════════════════════════════════════
const SITE = 'https://tester.github.io/x/';
/**
 * sw.js in a pretend browser: caches that remember, a network you can switch off. `stamp` makes it the site's version.
 * net(url) → { status, body } | 'down' | 'hang'. Timers run at once, except that a hanging fetch never answers.
 */
function browser({ stamp = 'abc123def456', caches: store = new Map(), net = () => ({ status: 200, body: 'net' }) } = {}) {
  const handlers = {};
  const fetches = [];
  const abs = (u) => new URL(typeof u === 'string' ? u : u.url, SITE).href;
  const bare = (u) => u.replace(/[?#].*$/, '');
  const lookup = (m, key, { ignoreSearch } = {}) => { const k = abs(key); for (const [u, r] of m) if (ignoreSearch ? bare(u) === bare(k) : u === k) return r.clone(); return undefined; };
  const caches = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return {
        put: async (k, r) => { m.set(abs(k), r); }, match: async (k, o) => lookup(m, k, o), keys: async () => [...m.keys()].map((url) => ({ url })),
        addAll: async (reqs) => { for (const r of reqs) m.set(abs(r), new Response('added')); },
      };
    },
    keys: async () => [...store.keys()],
    delete: async (n) => store.delete(n),
    match: async (k, { cacheName, ...o } = {}) => { for (const [n, m] of store) if (!cacheName || n === cacheName) { const hit = lookup(m, k, o); if (hit) return hit; } return undefined; },
  };
  const self = { addEventListener: (t, fn) => { handlers[t] = fn; }, location: { origin: new URL(SITE).origin }, skipped: 0, skipWaiting() { self.skipped++; }, clients: { claim: async () => {} }, registration: {} };
  const ctx = {
    self, caches, URL, Response, Request: class { constructor(url, init) { this.url = abs(url); this.cache = init?.cache; } },
    setTimeout: (fn, ms) => { setTimeout(fn, Math.min(ms, 20)); },
    fetch: async (u, init) => {
      const url = abs(u);
      fetches.push({ url, init });
      const r = net(url);
      if (r === 'down') throw new TypeError('Failed to fetch');
      if (r === 'hang') return new Promise(() => {});
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'text/plain' } });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(read('sw.js').replace("const STAMP = '';", `const STAMP = '${stamp}';`), ctx);
  const app = vm.runInContext('APP', ctx);
  const event = async (type, extra = {}) => {
    const waits = [];
    let answer;
    handlers[type]({ waitUntil: (p) => waits.push(p), respondWith: (p) => { answer = p; }, ...extra });
    return { answer, waits, settled: async () => { for (let i = 0; i < waits.length; i++) await Promise.race([waits[i], new Promise((r) => { setTimeout(r, 200); })]); } };
  };
  return {
    self, store, fetches, app, event,
    /** Ask for a file → its text ('error' when it can't be had, null when the browser handles it itself). */
    async get(file, { mode = 'cors', range = null } = {}) {
      const e = await event('fetch', { request: { method: 'GET', mode, url: abs(file), headers: { get: (h) => (h === 'range' ? range : null) } } });
      if (!e.answer) return null;
      const res = await Promise.race([e.answer, new Promise((r) => { setTimeout(r, 400, 'waited too long'); })]).catch(() => 'error');
      await e.settled();
      return res?.text ? { status: res.status, text: res.type === 'error' ? 'error' : await res.text(), range: res.headers.get('Content-Range') } : { text: res };
    },
    put: (cache, file, text) => { if (!store.has(cache)) store.set(cache, new Map()); store.get(cache).set(abs(file), new Response(text)); },
    has: (cache) => [...(store.get(cache)?.keys() || [])].map((u) => u.replace(SITE, '')),
  };
}

test('service worker on the site: app files come from the phone at once, whatever the connection does', async () => {
  const b = browser();
  await (await b.event('install')).settled();
  assert.equal(b.self.skipped, 0, 'a new version waits until the app says so');
  assert.ok(b.fetches.every((f) => /\?v=abc123def456$/.test(f.url) && f.init.cache === 'no-cache'), 'never a copy somebody saved earlier');
  assert.ok(b.has(b.app).includes('js/main.js') && b.has(b.app).includes('index.html'));
  assert.ok(b.has(b.app).every((u) => !u.includes('?')), 'saved under the plain address');
  for (const net of [() => ({ status: 503, body: 'busy' }), () => 'hang', () => 'down']) {
    const bad = browser({ caches: b.store, net });
    assert.equal((await bad.get('', { mode: 'navigate' })).text, 'net', 'the page');
    assert.equal((await bad.get('?from=home', { mode: 'navigate' })).text, 'net');
    assert.equal((await bad.get('js/main.js')).text, 'net');
    assert.equal(bad.fetches.length, 0, 'the connection is not even asked');
    assert.equal((await bad.get('data/youtube.json')).text, 'net', 'a live file: waited for a moment, then the saved one');
    assert.equal((await bad.get('api/status')).status, 404, 'there is no dev server on the site: answered at once');
  }
  // a good connection: live files are fresh, and kept for next time
  const good = browser({ caches: b.store, net: () => ({ status: 200, body: 'newer' }) });
  assert.equal((await good.get('data/subs/index.json')).text, 'newer');
  assert.equal((await browser({ caches: b.store, net: () => 'down' }).get('data/subs/index.json')).text, 'newer');
  assert.equal((await good.get('js/main.js')).text, 'net', 'app files only change with a new version');
  assert.equal(await good.get('build.json'), null, 'never answered from a copy');
  // an install that misses a file fails as a whole: the version you have stays
  const broken = browser({ net: (u) => (u.includes('feed.js') ? { status: 404, body: '' } : { status: 200, body: 'net' }) });
  await assert.rejects(Promise.all((await broken.event('install')).waits), /feed\.js: 404/);
});

test('service worker: a newer version takes over only when it is told to', async () => {
  const b = browser();
  await b.event('message', { data: { type: 'something else' } });
  await b.event('message', { data: null });
  assert.equal(b.self.skipped, 0);
  await b.event('message', { data: { type: 'take-over' } });
  assert.equal(b.self.skipped, 1);
});

test('service worker: an update keeps recordings, subtitles, dictionary and fonts, clears the old app, and leaves other sites\' caches alone', async () => {
  const b = browser();
  const rec = 'audio/ab12.mp3';
  for (const [f, t] of [[rec, 'sound'], ['data/subs/abcdefghijk.json', 'lines'], ['data/cedict/05.json', 'words'], ['js/main.js', 'old code'], ['data/subs/index.json', 'old index'], ['https://fonts.gstatic.com/a.woff2', 'font']]) b.put('shuashua-v12', f, t);
  b.put('another-site-v1', 'https://tester.github.io/other/x.js', 'not ours');
  b.put(b.app, 'js/main.js', 'new code');
  assert.equal((await b.get('js/main.js')).text, 'new code');
  assert.deepEqual([...b.store.keys()].sort(), ['another-site-v1', b.app, 'shuashua-keep'].sort());
  assert.deepEqual(b.has('shuashua-keep').sort(), [rec, 'data/subs/abcdefghijk.json', 'data/cedict/05.json', 'https://fonts.gstatic.com/a.woff2'].sort());
  // and they play with no connection, also in the pieces an iPhone asks for
  const off = browser({ caches: b.store, net: () => 'down' });
  assert.equal((await off.get(rec)).text, 'sound');
  assert.equal((await off.get(`${rec}?retry=1`)).text, 'sound');
  assert.deepEqual(await off.get(rec, { range: 'bytes=0-' }), { status: 206, text: 'sound', range: 'bytes 0-4/5' });
  assert.deepEqual(await off.get(rec, { range: 'bytes=1-2' }), { status: 206, text: 'ou', range: 'bytes 1-2/5' });
  // while another version is waiting to take over, its files are not mistaken for old ones
  const waiting = browser({ caches: new Map() });
  waiting.put('shuashua-v14-ffffffffffff', 'js/main.js', 'the next version');
  waiting.self.registration.waiting = {};
  await waiting.get('js/main.js');
  assert.ok(waiting.store.has('shuashua-v14-ffffffffffff'));
});

test('service worker: a recording is asked for once; corrected subtitles arrive for the next time', async () => {
  const b = browser({ net: (u) => ({ status: 200, body: u.endsWith('.mp3') ? 'sound' : 'corrected' }) });
  assert.deepEqual(await b.get('audio/x/0a1b.mp3', { range: 'bytes=0-' }), { status: 206, text: 'sound', range: 'bytes 0-4/5' });
  await b.get('audio/x/0a1b.mp3');
  assert.equal(b.fetches.length, 1);
  b.put('shuashua-keep', 'data/subs/abcdefghijk.json', 'first try');
  assert.equal((await b.get('data/subs/abcdefghijk.json')).text, 'first try', 'at once');
  assert.equal((await b.get('data/subs/abcdefghijk.json')).text, 'corrected');
  // an error is never kept
  const bad = browser({ net: () => ({ status: 503, body: 'busy' }) });
  assert.equal((await bad.get('audio/x/0a1b.mp3')).status, 503);
  assert.deepEqual(bad.has('shuashua-keep'), []);
});

test('service worker on this PC (no stamp): the server first, so an edit shows at once; the saved copy when it is not running', async () => {
  const b = browser({ stamp: '', net: () => ({ status: 200, body: 'edited' }) });
  assert.match(b.app, /^shuashua-v\d+$/);
  b.put(b.app, 'js/main.js', 'before');
  assert.equal((await b.get('js/main.js')).text, 'edited');
  assert.equal(await b.get('api/status'), null, 'the dev server answers for itself');
  const off = browser({ stamp: '', caches: b.store, net: () => 'down' });
  assert.equal((await off.get('js/main.js')).text, 'edited', 'and what was asked for last is what you get offline');
  const slow = browser({ stamp: '', caches: b.store, net: () => 'hang' });
  assert.equal((await slow.get('js/main.js')).text, 'edited');
});
