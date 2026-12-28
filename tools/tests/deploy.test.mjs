// Tests for `npm run deploy` and `npm run publish` (tools/deploy.mjs, tools/publish.mjs, the Action's commit step).
// Everything happens in throw-away folders: a fake "GitHub" (a bare repo on disk, reached through git's
// url.<base>.insteadOf so the project's real https://github.com/... address is used) and a private HOME with
// its own git settings. The real project folder and the real GitHub are never touched. Run: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deploy, ensureIgnored, IGNORE_LINES } from '../deploy.mjs';
import { publish, gitInfo, classifyGitError, plainFailure, runQuiet, catchUp, quietGit, deployBranches, QUIET_ENV } from '../publish.mjs';

const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shuashua-deploy-test-')));
after(() => { server.kill(); fs.rmSync(T, { recursive: true, force: true }); });

// ---------- an isolated git: its own HOME, no system or user settings, never a password question ----------
const HOME = path.join(T, 'home');
const GITCONFIG = path.join(HOME, '.gitconfig');
fs.mkdirSync(HOME, { recursive: true });
Object.assign(process.env, { HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'), GIT_CONFIG_GLOBAL: GITCONFIG, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' });
for (const k of ['GIT_ASKPASS', 'SSH_ASKPASS', 'GH_TOKEN', 'GITHUB_TOKEN']) delete process.env[k];
const GITHUB = path.join(T, 'github', 'tester'); // https://github.com/tester/<name>.git is really <GITHUB>/<name>.git
fs.mkdirSync(GITHUB, { recursive: true });
fs.writeFileSync(GITCONFIG, `[user]\n\tname = Real Person\n\temail = real.person@example.com\n[init]\n\tdefaultBranch = main\n[url "${GITHUB}/"]\n\tinsteadOf = https://github.com/tester/\n`);

// A "GitHub" that asks everybody to sign in (like the real one does when git has no saved login).
// It runs as its own program: deploy waits for git without letting this process breathe, so a server in here would never answer.
const server = spawn(process.execPath, ['-e', 'require("http").createServer((q, r) => { r.writeHead(401, { "WWW-Authenticate": "Basic realm=\\"GitHub\\"" }); r.end(); }).listen(0, "127.0.0.1", function () { console.log(this.address().port); }); process.stdin.on("end", () => process.exit()); process.stdin.resume();'], { stdio: ['pipe', 'pipe', 'inherit'] }); // it quits when this process does
const authPort = await new Promise((resolve) => server.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
fs.appendFileSync(GITCONFIG, `[url "http://127.0.0.1:${authPort}/"]\n\tinsteadOf = https://github.com/tester-auth/\n`);

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitOk = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { stdio: 'ignore' }).status === 0;
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const lookup = async (owner) => ({ id: '4242', login: owner }); // pretends to be GitHub saying who you are
const NOREPLY = '4242+tester@users.noreply.github.com';

const WORKFLOW = 'name: Deploy\non:\n  push:\n    branches: [main]\njobs:\n  build:\n    steps:\n      - run: cp -r index.html js data _site/\n';
const PROJECT = {
  'index.html': '<h1>ShuaShua</h1>\n<p>hello</p>\n',
  'README.md': '# ShuaShua\nlocal readme\n',
  'js/app.js': 'console.log(1);\n',
  'data/youtube.json': '{"updated":"day0","videos":[]}\n',
  'data/subs/index.json': '{"v":1,"subs":{}}\n',
  'data/subs/AAAAAAAAAAA.json': '{"id":"AAAAAAAAAAA"}\n',
  '.github/workflows/deploy.yml': WORKFLOW,
  '.gitignore': 'node_modules\n.venv\n',
  '.cache/secret.txt': 'private\n',
  '.venv/bin/python': 'not for GitHub\n',
  'tools/__pycache__/x.pyc': 'junk\n',
};

let counter = 0;
/** A project folder plus its (empty) fake GitHub repo. `remoteName` picks which fake host the address points at. */
function sandbox({ owner = 'tester' } = {}) {
  const name = `repo${++counter}`;
  const bare = path.join(GITHUB, `${name}.git`);
  if (owner === 'tester') {
    execFileSync('git', ['init', '-q', '--bare', bare]);
    execFileSync('git', ['--git-dir', bare, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
  }
  const dir = path.join(T, 'work', name);
  for (const [rel, text] of Object.entries(PROJECT)) write(dir, rel, text);
  return { name, bare, dir, remote: `https://github.com/${owner}/${name}.git` };
}
/** What a finished first `npm run deploy` leaves behind (done by hand so publish can be tested alone). */
function seed(sb) {
  git(sb.dir, 'init', '-q');
  git(sb.dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(sb.dir, 'remote', 'add', 'origin', sb.remote);
  ensureIgnored(sb.dir);
  git(sb.dir, 'add', '-A');
  git(sb.dir, '-c', 'user.name=Seed', '-c', 'user.email=seed@example.com', 'commit', '-q', '-m', 'ShuaShua');
  git(sb.dir, 'push', '-q', '-u', 'origin', 'HEAD:main');
}
/** The daily GitHub job (or anyone else) commits to the fake GitHub. */
function elsewhere(sb, edits, msg = 'Refresh YouTube library') {
  const w = fs.mkdtempSync(path.join(T, 'elsewhere-'));
  git(T, 'clone', '-q', sb.bare, w);
  for (const [rel, text] of Object.entries(edits)) write(w, rel, text);
  git(w, 'add', '-A');
  git(w, '-c', 'user.name=github-actions[bot]', '-c', 'user.email=bot@example.com', 'commit', '-q', '-m', msg);
  git(w, 'push', '-q', 'origin', 'HEAD:main');
  fs.rmSync(w, { recursive: true, force: true });
}
const onGithub = (sb, rel) => git(sb.bare, 'show', `main:${rel}`);
const filesOnGithub = (sb) => git(sb.bare, 'ls-tree', '-r', '--name-only', 'main').split('\n');
const commitsOnGithub = (sb) => Number(git(sb.bare, 'rev-list', '--count', 'main'));
const rebaseInProgress = (dir) => ['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.join(dir, '.git', d)));
const opts = (sb) => ({ root: sb.dir, lookup });

// ---------- .gitignore ----------
test('.gitignore: entries with or without a trailing slash are recognised, nothing is added twice', () => {
  const dir = fs.mkdtempSync(path.join(T, 'ignore-'));
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n/.venv\n.cache/\n_site'); // no final newline
  const added = ensureIgnored(dir);
  assert.ok(!added.some((l) => /node_modules|\.venv|\.cache|_site/.test(l)), `re-added: ${added}`);
  assert.ok(added.includes('__pycache__/') && added.includes('*.pyc'));
  const after1 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
  assert.deepEqual(ensureIgnored(dir), []);
  assert.equal(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), after1);
  const norm = (l) => l.trim().replace(/^\//, '').replace(/\/+$/, '');
  const lines = after1.split('\n').filter(Boolean).map(norm);
  assert.equal(new Set(lines).size, lines.length, 'duplicate lines');
  const fresh = fs.mkdtempSync(path.join(T, 'ignore-'));
  assert.deepEqual(ensureIgnored(fresh), IGNORE_LINES); // no .gitignore at all: all of them
});

test('the project\'s own .gitignore covers everything deploy wants, without duplicates', () => {
  const real = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.gitignore');
  const lines = fs.readFileSync(real, 'utf8').split('\n').filter(Boolean).map((l) => l.replace(/^\//, '').replace(/\/+$/, ''));
  for (const need of IGNORE_LINES) assert.ok(lines.includes(need.replace(/\/+$/, '')), `.gitignore lacks ${need}`);
  assert.ok(lines.includes('__pycache__'));
  assert.equal(new Set(lines).size, lines.length, 'duplicate lines in .gitignore');
});

// ---------- reading git's complaints ----------
test('git failures are told apart: sign-in, workflow permission, missing repo, network, rejected', () => {
  const c = classifyGitError;
  assert.equal(c("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), 'auth');
  assert.equal(c("fatal: could not read Username for 'https://github.com': No such device or address"), 'auth');
  assert.equal(c("remote: Support for password authentication was removed on August 13, 2021.\nfatal: Authentication failed for 'https://github.com/a/b.git/'"), 'auth');
  assert.equal(c('remote: Permission to a/b.git denied to c.\nfatal: unable to access: The requested URL returned error: 403'), 'auth');
  assert.equal(c('git@github.com: Permission denied (publickey).'), 'auth');
  assert.equal(c('git@github.com: Permission denied (publickey,password).'), 'auth');
  // a problem with files on THIS PC (a lock file, objects owned by root after a `sudo git`) is not a GitHub sign-in problem
  for (const local of ["fatal: Unable to create '/home/me/shuashua/.git/index.lock': Permission denied", 'error: could not lock config file /home/me/shuashua/.git/config: Permission denied', 'error: insufficient permission for adding an object to repository database .git/objects']) {
    assert.equal(c(local), 'other', local);
    assert.doesNotMatch(plainFailure('other', local), /sign-in|npm run deploy/, 'must not send you to set up a sign-in');
    assert.match(plainFailure('other', local), /index\.lock|config|insufficient permission/, 'git\'s own line is shown');
  }
  assert.equal(c(' ! [remote rejected] main -> main (refusing to allow a Personal Access Token to create or update workflow `.github/workflows/deploy.yml` without `workflow` scope)'), 'workflow');
  assert.equal(c(' ! [remote rejected] main -> main (refusing to allow a GitHub App to create or update workflow `x.yml` without `workflows` permission)'), 'workflow');
  assert.equal(c("remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found"), 'notfound');
  assert.equal(c("fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com"), 'network');
  assert.equal(c('ERROR: timed out'), 'network');
  assert.equal(c(' ! [rejected]        HEAD -> main (fetch first)\nerror: failed to push some refs'), 'rejected');
  assert.equal(c(' ! [rejected]        HEAD -> main (non-fast-forward)'), 'rejected');
  assert.equal(c('Everything up-to-date'), 'other');
});

// ---------- never hanging ----------
test('a command can never hold things up: a child that keeps the pipe open, a command that never ends', { skip: process.platform === 'win32' }, async () => {
  let t0 = Date.now();
  const leftover = path.join(T, 'pid-leftover');
  const a = await runQuiet('sh', ['-c', `sleep 30 & echo $! > ${leftover}; echo started`], 20000);
  assert.ok(Date.now() - t0 < 8000, `waited ${Date.now() - t0} ms for a finished command`);
  assert.match(a.out, /started/);
  assert.equal(a.code, 0);
  const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const leftoverPid = Number(fs.readFileSync(leftover, 'utf8'));
  for (let i = 0; i < 30 && isAlive(leftoverPid); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(isAlive(leftoverPid), false, 'a child left holding the pipe after the command ended was not stopped');
  const pidFile = path.join(T, 'pid');
  t0 = Date.now();
  const b = await runQuiet('sh', ['-c', `sleep 30 & echo $! > ${pidFile}; wait`], 400);
  assert.ok(Date.now() - t0 < 8000, `waited ${Date.now() - t0} ms for a command that never ends`);
  assert.match(b.out, /timed out/);
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  let alive = true;
  for (let i = 0; i < 30 && alive; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try { process.kill(pid, 0); } catch { alive = false; }
  }
  assert.equal(alive, false, 'what the command started was left running');
  assert.equal(QUIET_ENV.GIT_TERMINAL_PROMPT, '0');
  assert.equal(QUIET_ENV.GCM_INTERACTIVE, 'never');
  assert.ok(QUIET_ENV.GIT_ASKPASS && QUIET_ENV.SSH_ASKPASS && QUIET_ENV.GIT_SSH_COMMAND.includes('BatchMode=yes'));
});

test('publish: GitHub asking for a sign-in is reported at once, with the way out, and the subtitles stay committed', async () => {
  const sb = sandbox();
  seed(sb); // a deployed project; then point it at a host that asks everybody to sign in
  git(sb.dir, 'remote', 'set-url', 'origin', `https://github.com/tester-auth/${sb.name}.git`);
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const t0 = Date.now();
  const r = await publish(opts(sb));
  assert.ok(Date.now() - t0 < 20000, `took ${Date.now() - t0} ms`);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'auth');
  assert.match(r.detail, /sign-in/);
  assert.match(r.detail, /npm run deploy/);
  assert.doesNotMatch(r.detail, /run `npm run publish`/);
  assert.equal(git(sb.dir, 'log', '-1', '--format=%s'), 'subtitles: 1 video updated', 'the subtitles are saved here meanwhile');
});

// ---------- publish ----------
test('publish: the dictionary and word recordings made on this PC go along, still never code', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/cedict/00.json', '{"一":[["yī","one"]]}');
  write(sb.dir, 'data/cedict/meta.json', '{"v":1}\n');
  write(sb.dir, 'data/audio-more.json', '{"v":1,"items":{"w|学习":{"f":"x/abcdef123456"}}}\n');
  write(sb.dir, 'audio/x/abcdef123456.mp3', 'ID3');
  write(sb.dir, 'audio/x/0123456789ab.mp3.part', 'half');
  write(sb.dir, 'js/app.js', 'console.log("edited, not ready");\n');
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /sent the dictionary/);
  assert.equal(git(sb.bare, 'log', '-1', '--format=%s'), 'voices: dictionary + 1 word recording');
  assert.equal(onGithub(sb, 'data/cedict/meta.json'), '{"v":1}');
  assert.equal(onGithub(sb, 'audio/x/abcdef123456.mp3'), 'ID3');
  assert.ok(onGithub(sb, 'data/audio-more.json').includes('学习'));
  assert.ok(!filesOnGithub(sb).includes('audio/x/0123456789ab.mp3.part'), 'a recording caught mid-write stays here');
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(1);', 'code goes out with npm run deploy');
  // with new subtitles, one commit says both
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  write(sb.dir, 'audio/x/fedcba654321.mp3', 'ID3');
  const r2 = await publish(opts(sb));
  assert.equal(r2.ok, true, r2.detail);
  assert.equal(git(sb.bare, 'log', '-1', '--format=%s'), 'subtitles: 1 video updated (+ 1 word recording)');
});

test('publish: sends only data/subs (not data/youtube.json, not your code) and commits as your noreply address', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  write(sb.dir, 'data/subs/index.json', '{"v":1,"subs":{"BBBBBBBBBBB":1}}\n');
  write(sb.dir, 'data/youtube.json', '{"updated":"local refresh","videos":[1]}\n');
  write(sb.dir, 'js/app.js', 'console.log("edited, not ready");\n');
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.equal(r.files, 1);
  assert.match(r.detail, /sent 1 subtitle file/);
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
  assert.equal(onGithub(sb, 'data/youtube.json'), '{"updated":"day0","videos":[]}', 'youtube.json belongs to the daily job');
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(1);', 'code goes out with npm run deploy');
  assert.equal(read(sb.dir, 'js/app.js'), 'console.log("edited, not ready");\n', 'your edit is still here');
  assert.match(read(sb.dir, 'data/youtube.json'), /local refresh/, 'a local refresh stays on this PC when GitHub has nothing newer');
  assert.equal(git(sb.bare, 'log', '-1', '--format=%an <%ae> | %cn <%ce>'), `tester <${NOREPLY}> | tester <${NOREPLY}>`);
  assert.equal(git(sb.dir, 'config', '--local', 'user.email'), NOREPLY);
});

test('publish: nothing new → says so; a commit stranded by an earlier failed send is still sent', async () => {
  const sb = sandbox();
  seed(sb);
  const before = commitsOnGithub(sb);
  const none = await publish(opts(sb));
  assert.deepEqual([none.ok, none.nothing], [true, true]);
  assert.equal(commitsOnGithub(sb), before);
  // GitHub refuses once (a hook on the fake server), then recovers.
  const hook = path.join(sb.bare, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho "denied for the test" >&2\nexit 1\n', { mode: 0o755 });
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const bad = await publish(opts(sb));
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /denied for the test/);
  fs.rmSync(hook);
  const stillNothingNew = await publish(opts(sb)); // no new files: before, this said "nothing new to send" and sent nothing
  assert.equal(stillNothingNew.ok, true, stillNothingNew.detail);
  assert.ok(!stillNothingNew.nothing, 'the waiting commit must go');
  assert.match(stillNothingNew.detail, /sent 1 waiting commit/);
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
  assert.equal((await publish(opts(sb))).nothing, true, 'and then there really is nothing left');
});

test('publish: the daily job rewrote youtube.json meanwhile, and this PC refreshed it too → GitHub\'s copy wins, no deadlock', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  write(sb.dir, 'data/youtube.json', '{"updated":"my refresh","videos":["mine"]}\n');
  elsewhere(sb, { 'data/youtube.json': '{"updated":"daily job","videos":["theirs"]}\n' });
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /youtube\.json was replaced/);
  assert.equal(onGithub(sb, 'data/youtube.json'), '{"updated":"daily job","videos":["theirs"]}');
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
  assert.equal(read(sb.dir, 'data/youtube.json'), '{"updated":"daily job","videos":["theirs"]}\n');
  assert.equal(read(sb.dir, '.cache/youtube.local.json'), '{"updated":"my refresh","videos":["mine"]}\n', 'the local refresh is kept aside, not lost');
  assert.equal(git(sb.dir, 'stash', 'list'), '');
  assert.ok(!rebaseInProgress(sb.dir));
  assert.equal(git(sb.bare, 'log', '-1', '--format=%ce'), NOREPLY, 'the commit re-made by the catch-up still uses the noreply address');
  // and the next send, right after, is a plain "nothing"
  assert.equal((await publish(opts(sb))).nothing, true);
});

test('publish: a local youtube.json edit is kept when GitHub\'s copy of it did not change', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  write(sb.dir, 'data/youtube.json', '{"updated":"my refresh","videos":["mine"]}\n');
  elsewhere(sb, { 'README.md': '# changed elsewhere\n' });
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.equal(read(sb.dir, 'data/youtube.json'), '{"updated":"my refresh","videos":["mine"]}\n');
  assert.equal(git(sb.dir, 'stash', 'list'), '');
  assert.equal(onGithub(sb, 'README.md'), '# changed elsewhere');
});

test('publish: an old stuck commit that carried youtube.json is unstuck (the clash on that file resolves to GitHub\'s)', async () => {
  const sb = sandbox();
  seed(sb);
  // what the previous version did: one commit holding a subtitle file AND youtube.json
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  write(sb.dir, 'data/youtube.json', '{"updated":"stuck","videos":["old"]}\n');
  git(sb.dir, 'add', '-A');
  git(sb.dir, '-c', 'user.email=a@b.c', '-c', 'user.name=x', 'commit', '-q', '-m', 'old-style publish');
  elsewhere(sb, { 'data/youtube.json': '{"updated":"daily job","videos":["theirs"]}\n' });
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.equal(onGithub(sb, 'data/youtube.json'), '{"updated":"daily job","videos":["theirs"]}');
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
  assert.ok(!rebaseInProgress(sb.dir));
});

test('publish: a stuck commit that was ONLY youtube.json disappears once GitHub\'s copy is taken', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/youtube.json', '{"updated":"stuck","videos":["old"]}\n');
  git(sb.dir, 'add', '-A');
  git(sb.dir, '-c', 'user.email=a@b.c', '-c', 'user.name=x', 'commit', '-q', '-m', 'old-style publish');
  elsewhere(sb, { 'data/youtube.json': '{"updated":"daily job","videos":["theirs"]}\n' });
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.ok(r.nothing, r.detail);
  assert.ok(!rebaseInProgress(sb.dir));
  assert.equal(git(sb.dir, 'rev-parse', 'HEAD'), git(sb.bare, 'rev-parse', 'main'));
  assert.equal(read(sb.dir, 'data/youtube.json'), '{"updated":"daily job","videos":["theirs"]}\n');
});

test('publish: a real clash in the subtitle index is reported and leaves nothing half-merged', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/subs/index.json', '{"v":1,"subs":{"mine":1}}\n');
  elsewhere(sb, { 'data/subs/index.json': '{"v":1,"subs":{"theirs":1}}\n' }, 'subtitles from another PC');
  const r = await publish(opts(sb));
  assert.equal(r.ok, false);
  assert.match(r.detail, /index\.json/);
  assert.ok(!rebaseInProgress(sb.dir), 'the rebase was abandoned cleanly');
  assert.equal(git(sb.dir, 'log', '-1', '--format=%s'), 'subtitles: index updated', 'the subtitles are still saved here');
  assert.equal(read(sb.dir, 'data/subs/index.json'), '{"v":1,"subs":{"mine":1}}\n');
});

test('publish: two sends at once take turns instead of tripping over git\'s lock file', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const [a, b] = await Promise.all([publish(opts(sb)), publish(opts(sb))]);
  assert.equal(a.ok, true, a.detail);
  assert.equal(b.ok, true, b.detail);
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
});

test('publish: says what is missing before deploy, and never commits into a repo that is not this folder\'s own', async () => {
  const empty = fs.mkdtempSync(path.join(T, 'empty-'));
  assert.match((await publish({ root: empty })).detail, /npm run deploy/);
  const noRemote = fs.mkdtempSync(path.join(T, 'noremote-'));
  git(noRemote, 'init', '-q');
  assert.match((await publish({ root: noRemote })).detail, /no GitHub repo connected/);
  const noCommit = fs.mkdtempSync(path.join(T, 'nocommit-'));
  git(noCommit, 'init', '-q');
  git(noCommit, 'remote', 'add', 'origin', 'https://github.com/tester/x.git');
  assert.match((await publish({ root: noCommit })).detail, /npm run deploy first/);
  const parent = fs.mkdtempSync(path.join(T, 'parent-'));
  git(parent, 'init', '-q');
  const inner = path.join(parent, 'proj');
  fs.mkdirSync(inner);
  assert.deepEqual(await gitInfo({ root: inner }), { repo: false }); // the parent's repo isn't the folder's own
  assert.match((await publish({ root: inner })).detail, /not set up yet/);
});

// ---------- publish keeps its hands off your own git work ----------
const sh = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); // may fail: that is how a stop is made
/** Your commit and GitHub's both changed index.html (so any rebase/merge/cherry-pick of one onto the other stops with a clash). */
function divergeOnIndex(sb) {
  write(sb.dir, 'index.html', '<h1>ShuaShua</h1>\n<p>my words</p>\n');
  git(sb.dir, 'commit', '-q', '-am', 'my words');
  elsewhere(sb, { 'index.html': '<h1>ShuaShua</h1>\n<p>their words</p>\n' }, 'their words');
  git(sb.dir, 'fetch', '-q', 'origin');
}
const gitDirHas = (dir, name) => fs.existsSync(path.join(dir, '.git', name));
const STOPS = {
  'a stopped rebase': { stop: (sb) => { divergeOnIndex(sb); assert.notEqual(sh(sb.dir, 'rebase', 'origin/main').status, 0); assert.ok(rebaseInProgress(sb.dir)); }, alive: (d) => rebaseInProgress(d), cancel: (d) => git(d, 'rebase', '--abort'), said: /middle of a rebase/ },
  'a stopped merge': { stop: (sb) => { divergeOnIndex(sb); assert.notEqual(sh(sb.dir, 'merge', 'origin/main').status, 0); }, alive: (d) => gitDirHas(d, 'MERGE_HEAD'), cancel: (d) => git(d, 'merge', '--abort'), said: /middle of a merge/ },
  'a stopped cherry-pick': { stop: (sb) => { divergeOnIndex(sb); assert.notEqual(sh(sb.dir, 'cherry-pick', 'origin/main').status, 0); }, alive: (d) => gitDirHas(d, 'CHERRY_PICK_HEAD'), cancel: (d) => git(d, 'cherry-pick', '--abort'), said: /middle of a cherry-pick/ },
  'a stopped revert': { stop: (sb) => { divergeOnIndex(sb); git(sb.dir, 'commit', '-q', '--allow-empty', '-m', 'later'); write(sb.dir, 'index.html', '<h1>ShuaShua</h1>\n<p>newer</p>\n'); git(sb.dir, 'commit', '-q', '-am', 'newer'); assert.notEqual(sh(sb.dir, 'revert', 'HEAD~2').status, 0); }, alive: (d) => gitDirHas(d, 'REVERT_HEAD'), cancel: (d) => git(d, 'revert', '--abort'), said: /middle of a revert/ },
  'a detached HEAD': { stop: (sb) => git(sb.dir, 'checkout', '-q', '--detach'), alive: (d) => spawnSync('git', ['-C', d, 'symbolic-ref', '-q', 'HEAD']).status !== 0, cancel: (d) => git(d, 'switch', '-q', 'main'), said: /detached HEAD/ },
};
for (const [label, c] of Object.entries(STOPS)) {
  test(`publish: with ${label} in the way, it sends nothing and changes nothing of yours`, async () => {
    const sb = sandbox();
    seed(sb);
    c.stop(sb);
    const head = git(sb.dir, 'rev-parse', 'HEAD');
    const remote = git(sb.bare, 'rev-parse', 'main');
    const guard = () => assert.deepEqual([git(sb.dir, 'rev-parse', 'HEAD'), git(sb.bare, 'rev-parse', 'main'), c.alive(sb.dir)], [head, remote, true], `${label} was disturbed`);
    // 1. with new subtitles waiting: they are not staged into the half-finished work
    write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
    const status = git(sb.dir, 'status', '--porcelain');
    const staged = git(sb.dir, 'diff', '--cached', '--name-only');
    const r = await publish(opts(sb));
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'busy');
    assert.match(r.detail, c.said);
    assert.match(r.detail, /kept here|go out/, 'the subtitles are not lost');
    assert.equal(git(sb.dir, 'status', '--porcelain'), status, 'the working folder and index are as they were');
    assert.equal(git(sb.dir, 'diff', '--cached', '--name-only'), staged);
    guard();
    // 2. and with nothing new (the case that used to catch up, then "abort" your rebase / push a half-rebased HEAD)
    fs.rmSync(path.join(sb.dir, 'data/subs/BBBBBBBBBBB.json'));
    const r2 = await publish(opts(sb));
    assert.equal(r2.kind, 'busy', r2.detail);
    guard();
    // 3. catchUp (also used by deploy) refuses on its own account too
    const cu = await catchUp(quietGit(sb.dir), { root: sb.dir, branch: 'main' });
    assert.equal(cu.ok, false);
    assert.equal(cu.kind, 'busy');
    guard();
    // once you finish or cancel it, sending works again (a clash that is really there is reported as a clash, not as "busy")
    c.cancel(sb.dir);
    assert.equal(c.alive(sb.dir), false);
    const after = await publish(opts(sb));
    assert.notEqual(after.kind, 'busy', after.detail);
    assert.ok(!rebaseInProgress(sb.dir));
  });
}

test('publish: on another branch than the site is built from, nothing is sent; back on main it goes', async () => {
  const sb = sandbox();
  seed(sb);
  git(sb.dir, 'switch', '-q', '-c', 'feature');
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const r = await publish(opts(sb));
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'branch');
  assert.match(r.detail, /"feature"/);
  assert.match(r.detail, /"main"/);
  assert.match(r.detail, /git switch main/);
  assert.equal(git(sb.bare, 'branch', '--list').replace(/[* ]/g, ''), 'main', 'no stray branch on GitHub');
  assert.equal(git(sb.dir, 'status', '--porcelain', '--', 'data/subs'), '?? data/subs/BBBBBBBBBBB.json', 'the subtitles are left untouched here');
  git(sb.dir, 'switch', '-q', 'main');
  const ok = await publish(opts(sb));
  assert.equal(ok.ok, true, ok.detail);
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
});

test('the branches the site is built from are read from deploy.yml (inline or dashed lists), main when unreadable', async () => {
  const yml = (body) => { const d = fs.mkdtempSync(path.join(T, 'yml-')); if (body !== null) write(d, '.github/workflows/deploy.yml', body); return d; };
  assert.deepEqual(deployBranches(yml(null)), ['main']);
  assert.deepEqual(deployBranches(yml('name: Deploy\n')), ['main']);
  assert.deepEqual(deployBranches(yml('on:\n  push:\n    branches: [main, "release"]\n')), ['main', 'release']);
  assert.deepEqual(deployBranches(yml('on:\n  push:\n    branches:\n      - main # the site\n      # a note\n      - develop\n  schedule:\n    - cron: "1 2 * * *"\n')), ['main', 'develop']);
  assert.deepEqual(deployBranches(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..')), ['main'], 'the shipped workflow builds from main');
  // a listed second branch is accepted: subtitles go there
  const sb = sandbox();
  write(sb.dir, '.github/workflows/deploy.yml', 'on:\n  push:\n    branches:\n      - main\n      - develop\njobs:\n  build:\n    steps: []\n');
  seed(sb);
  git(sb.dir, 'switch', '-q', '-c', 'develop');
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.equal(git(sb.bare, 'show', 'develop:data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
});

// ---------- deploy ----------
const NO_GH = { has: false, signedIn: false, scopes: null };
/** Run deploy() with scripted answers: [[/question pattern/, 'answer'], …]: also checks the questions come in that order. */
async function runDeploy(sb, answers = [], extra = {}) {
  const said = [];
  const asked = [];
  const queue = [...answers];
  const ask = async (q) => {
    asked.push(q);
    const next = queue.shift();
    if (!next) throw new Error(`unexpected question: ${q}`);
    assert.match(q, next[0], `question out of order: ${q}`);
    return next[1];
  };
  const looked = []; // what was asked of the site afterwards (the real one is never contacted from here)
  const confirm = async (o) => { looked.push(o); return { live: true, secs: 94 }; };
  const r = await deploy({ root: sb.dir, ask, say: (m = '') => said.push(m), gh: () => NO_GH, pagesCheck: async () => null, keychain: () => null, lookup, confirm, ...extra });
  assert.equal(queue.length, 0, `questions never asked: ${queue.map((x) => x[0])}`);
  return { ...r, said: said.join('\n'), asked, looked };
}

test('deploy, first time (manual path): nothing private is sent, noreply identity, ONE Pages prompt, then the build is started again', async () => {
  const sb = sandbox();
  const r = await runDeploy(sb, [[/Paste the repo address/, sb.remote], [/Press Enter once/, '']]);
  assert.equal(r.ok, true, r.said);
  assert.equal(r.first, true);
  const files = filesOnGithub(sb);
  for (const f of ['index.html', 'js/app.js', 'data/youtube.json', 'data/subs/AAAAAAAAAAA.json', '.github/workflows/deploy.yml', '.gitignore']) assert.ok(files.includes(f), `${f} missing on GitHub`);
  for (const f of files) assert.doesNotMatch(f, /^\.cache|^\.venv|__pycache__|\.pyc$/, `${f} must not be sent`);
  const log = git(sb.bare, 'log', '--format=%s|%ae|%ce').split('\n');
  assert.deepEqual(log, [`Start the site|${NOREPLY}|${NOREPLY}`, `ShuaShua 刷刷|${NOREPLY}|${NOREPLY}`], 'the empty commit restarts the build; nobody\'s real email anywhere');
  assert.match(r.said, /settings\/pages/);
  assert.match(r.said, /Run workflow/, 'a fallback for a 404');
  assert.match(r.said, /https:\/\/tester\.github\.io\/repo\d+\//);
  assert.equal(git(sb.dir, 'config', '--local', 'user.name'), 'tester', 'not your real name either');
  assert.equal(read(sb.dir, '.gitignore').split('\n').filter((l) => /^\.venv\/?$/.test(l)).length, 1, 'no duplicate .gitignore lines');
});

test('deploy, again with nothing to send: no questions, no empty commit', async () => {
  const sb = sandbox();
  await runDeploy(sb, [[/Paste/, sb.remote], [/Press Enter once/, '']]);
  const n = commitsOnGithub(sb);
  const r = await runDeploy(sb, []);
  assert.equal(r.ok, true, r.said);
  assert.equal(commitsOnGithub(sb), n);
  assert.doesNotMatch(r.said, /settings\/pages/);
});

test('deploy, later: the daily job has committed meanwhile → no "rejected"; your code goes up, youtube.json stays the job\'s', async () => {
  const sb = sandbox();
  await runDeploy(sb, [[/Paste/, sb.remote], [/Press Enter once/, '']]);
  elsewhere(sb, { 'data/youtube.json': '{"updated":"daily job","videos":["theirs"]}\n' });
  write(sb.dir, 'js/app.js', 'console.log(2);\n');
  write(sb.dir, 'data/youtube.json', '{"updated":"my refresh","videos":["mine"]}\n');
  const r = await runDeploy(sb, []);
  assert.equal(r.ok, true, r.said);
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(2);');
  assert.equal(onGithub(sb, 'data/youtube.json'), '{"updated":"daily job","videos":["theirs"]}');
  assert.equal(read(sb.dir, '.cache/youtube.local.json'), '{"updated":"my refresh","videos":["mine"]}\n');
  assert.equal(git(sb.dir, 'stash', 'list'), '');
});

test('deploy, first time into a GitHub repo that already has a README: histories are joined, your files win, the site still gets its restart', async () => {
  const sb = sandbox();
  // "Add a README" was ticked when the repo was made
  const w = fs.mkdtempSync(path.join(T, 'readme-'));
  git(w, 'init', '-q');
  write(w, 'README.md', '# shuashua\n');
  git(w, 'add', '-A');
  git(w, '-c', 'user.name=GitHub', '-c', 'user.email=g@h.i', 'commit', '-q', '-m', 'Initial commit');
  git(w, 'push', '-q', sb.bare, 'HEAD:main');
  const r = await runDeploy(sb, [[/Paste/, sb.remote], [/^Press Enter once/, '']]);
  assert.equal(r.ok, true, r.said);
  assert.equal(r.first, true, 'GitHub had no build file yet, so this is the first build');
  assert.equal(onGithub(sb, 'README.md'), '# ShuaShua\nlocal readme');
  assert.ok(filesOnGithub(sb).includes('index.html'));
  const subjects = git(sb.bare, 'log', '--format=%s').split('\n');
  assert.ok(subjects.includes('Initial commit'), 'their history is kept');
  assert.equal(subjects[0], 'Start the site');
});

test('deploy: a failing commit is reported (not "✓ committed") and stops', async () => {
  const sb = sandbox();
  seed(sb);
  fs.writeFileSync(path.join(sb.dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "signing is broken" >&2\nexit 1\n', { mode: 0o755 });
  write(sb.dir, 'js/app.js', 'console.log(3);\n');
  const r = await runDeploy(sb, []);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'commit');
  assert.doesNotMatch(r.said, /✓ committed/);
  assert.match(r.said, /signing is broken/);
  assert.match(r.said, /couldn't save the commit/);
});

test('deploy: a clash with GitHub\'s copy lists the files, abandons the merge cleanly and keeps your commit', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'index.html', '<h1>ShuaShua</h1>\n<p>my words</p>\n');
  elsewhere(sb, { 'index.html': '<h1>ShuaShua</h1>\n<p>their words</p>\n' }, 'edited on github.com');
  const r = await runDeploy(sb, []);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'conflict');
  assert.match(r.said, /index\.html/);
  assert.match(r.said, /rebase -X theirs origin\/main/, 'tells how to keep your version');
  assert.ok(!rebaseInProgress(sb.dir));
  assert.equal(git(sb.dir, 'log', '-1', '--format=%s'), 'ShuaShua: update');
  assert.equal(onGithub(sb, 'index.html'), '<h1>ShuaShua</h1>\n<p>their words</p>', 'GitHub was not touched');
});

test('deploy: refuses to commit onto a stopped rebase, or on a branch the site isn\'t built from, and changes nothing', async () => {
  // a stopped rebase
  const a = sandbox();
  seed(a);
  STOPS['a stopped rebase'].stop(a);
  const headA = git(a.dir, 'rev-parse', 'HEAD');
  write(a.dir, 'js/app.js', 'console.log(5);\n');
  const ra = await runDeploy(a, []);
  assert.equal(ra.ok, false);
  assert.equal(ra.kind, 'busy');
  assert.match(ra.said, /middle of a rebase/);
  assert.equal(git(a.dir, 'rev-parse', 'HEAD'), headA, 'no commit was added to the stopped rebase');
  assert.ok(rebaseInProgress(a.dir), 'and it is still there');
  assert.equal(git(a.dir, 'diff', '--cached', '--name-only', '--', 'js/app.js'), '', 'nothing staged');
  // a feature branch
  const b = sandbox();
  seed(b);
  git(b.dir, 'switch', '-q', '-c', 'feature');
  write(b.dir, 'js/app.js', 'console.log(6);\n');
  const rb = await runDeploy(b, []);
  assert.equal(rb.ok, false);
  assert.equal(rb.kind, 'busy');
  assert.match(rb.said, /"feature"/);
  assert.equal(git(b.dir, 'log', '-1', '--format=%s'), 'ShuaShua', 'no commit was made');
  assert.equal(git(b.bare, 'branch', '--list').replace(/[* ]/g, ''), 'main', 'nothing went to GitHub');
  // and on main it works as before
  git(b.dir, 'switch', '-q', 'main');
  const ok = await runDeploy(b, []);
  assert.equal(ok.ok, true, ok.said);
  assert.equal(onGithub(b, 'js/app.js'), 'console.log(6);');
});

test('deploy: GitHub wants a sign-in git has not saved → explains, asks consent before saving a token in plain text', async () => {
  for (const [answer, saved] of [['y', 'store'], ['n', '']]) {
    const sb = sandbox({ owner: 'tester-auth' });
    const r = await runDeploy(sb, [[/Paste/, sb.remote], [/remember it in that file/, answer]]);
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'auth', r.said);
    assert.match(r.said, /no longer takes passwords/);
    assert.match(r.said, /personal-access-tokens\/new/);
    assert.match(r.said, /Only select repositories/);
    assert.match(r.said, /Workflows/);
    assert.match(r.said, /PLAIN TEXT/);
    assert.doesNotMatch(r.said, /GitHub Desktop/);
    const helper = spawnSync('git', ['-C', sb.dir, 'config', '--local', 'credential.https://github.com.helper'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(helper, saved, answer === 'y' ? 'consent given: git remembers (store)' : 'no consent: nothing saved');
    if (answer === 'n') assert.match(r.said, /nothing will be saved/);
  }
});

test('deploy: after the upload it checks git really kept the sign-in, and warns plainly if not', async () => {
  // GitHub (the stand-in) wants a sign-in before the upload, and still does afterwards: nothing was saved.
  const notSaved = sandbox();
  const r = await runDeploy(notSaved, [[/Paste/, notSaved.remote], [/remember it in that file/, 'n'], [/Press Enter once/, '']], { checkPush: async () => ({ ok: false, kind: 'auth', out: '' }) });
  assert.equal(r.ok, true, r.said);
  assert.match(r.said, /did NOT keep a sign-in/);
  assert.match(r.said, /nothing will be saved/);
  // …and it says nothing when the sign-in did stick (the second check passes).
  const saved = sandbox();
  const answers = [{ ok: false, kind: 'auth', out: '' }, { ok: true }];
  const r2 = await runDeploy(saved, [[/Paste/, saved.remote], [/remember it in that file/, 'y'], [/Press Enter once/, '']], { checkPush: async () => answers.shift() });
  assert.equal(r2.ok, true, r2.said);
  assert.doesNotMatch(r2.said, /did NOT keep/);
});

test('deploy: the OS keychain is offered before plain text, when this PC has one', async () => {
  const sb = sandbox({ owner: 'tester-auth' });
  const r = await runDeploy(sb, [[/Paste/, sb.remote], [/keychain/, 'y']], { keychain: () => 'libsecret' });
  assert.equal(r.kind, 'auth');
  assert.doesNotMatch(r.said, /PLAIN TEXT/);
  assert.equal(spawnSync('git', ['-C', sb.dir, 'config', '--local', 'credential.https://github.com.helper'], { encoding: 'utf8' }).stdout.trim(), 'libsecret');
});

test('deploy: a pasted address never keeps a token in it', async () => {
  const sb = sandbox();
  await runDeploy(sb, [[/Paste/, sb.remote.replace('https://', 'https://tester:ghp_secret@')], [/Press Enter once/, '']]);
  assert.equal(git(sb.dir, 'config', 'remote.origin.url'), sb.remote);
});

// ---------- checked before sending, confirmed afterwards ----------
const BROKEN = WORKFLOW.replace('- run: cp', '- name: Refresh: daily\n        run: cp'); // what stopped every build on 26 December: ": " in unquoted text

test('deploy: it says "live" only when the site has it, and names the step when the build fails', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'js/app.js', 'console.log(7);\n');
  const r = await runDeploy(sb, []);
  assert.equal(r.ok, true, r.said);
  assert.match(r.said, /✓ Live after 94 s/);
  assert.equal(r.looked[0].sha, git(sb.bare, 'rev-parse', 'main'), 'it asks for exactly the commit GitHub got');
  assert.equal(r.looked[0].site, `https://tester.github.io/${sb.name}/`);
  // the build fails: not "done", and `npm run deploy` ends with an error
  write(sb.dir, 'js/app.js', 'console.log(8);\n');
  const bad = await runDeploy(sb, [], { confirm: async () => ({ live: false, failed: true, why: 'the step "Check content and logic" failed', url: 'https://github.com/tester/x/actions/runs/1' }) });
  assert.deepEqual([bad.ok, bad.kind], [false, 'site']);
  assert.match(bad.said, /did NOT update: the step "Check content and logic" failed/);
  assert.match(bad.said, /actions\/runs\/1/);
  assert.doesNotMatch(bad.said, /✓ Live|✓ done/);
  // not confirmed in time, or Ctrl+C: said as it is, and not an error
  const late = await runDeploy(sb, [], { confirm: async () => ({ live: false, why: 'not confirmed yet: the site still showed its old version after 5 minutes', url: 'u' }) });
  assert.equal(late.ok, true);
  assert.match(late.said, /Not confirmed yet/);
  const stopped = await runDeploy(sb, [], { confirm: async () => ({ live: false, stopped: true, url: 'u' }) });
  assert.equal(stopped.ok, true);
  assert.match(stopped.said, /Stopped waiting/);
  // --no-wait
  const quick = await runDeploy(sb, [], { wait: false });
  assert.deepEqual([quick.ok, quick.looked.length], [true, 0]);
});

test('deploy: a build file GitHub can\'t read is caught here: nothing is committed or sent, and nothing stays half-added', async () => {
  const sb = sandbox();
  seed(sb);
  const [head, remote] = [git(sb.dir, 'rev-parse', 'HEAD'), git(sb.bare, 'rev-parse', 'main')];
  write(sb.dir, '.github/workflows/deploy.yml', BROKEN);
  write(sb.dir, 'js/app.js', 'console.log(9);\n');
  const r = await runDeploy(sb, []);
  assert.deepEqual([r.ok, r.kind], [false, 'check'], r.said);
  assert.match(r.said, /can't read the site's build file.*line 8/);
  assert.match(r.said, /nothing was sent/);
  assert.deepEqual([git(sb.dir, 'rev-parse', 'HEAD'), git(sb.bare, 'rev-parse', 'main')], [head, remote]);
  assert.equal(git(sb.dir, 'diff', '--cached', '--name-only'), '');
  assert.equal(read(sb.dir, 'js/app.js'), 'console.log(9);\n', 'your edits are untouched');
  assert.equal(r.looked.length, 0);
});

test('deploy: a failing test stops it unless you say so; other problems are not up for discussion', async () => {
  const failing = async () => ({ ok: false, tests: true, problems: ['a test failed, so GitHub would refuse to build the site', 'the feed starts with a video'] });
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'js/app.js', 'console.log(10);\n');
  const no = await runDeploy(sb, [[/Send it anyway\?.*\[y\/N\]/, '']], { check: failing });
  assert.deepEqual([no.ok, no.kind], [false, 'check']);
  assert.match(no.said, /the feed starts with a video/);
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(1);');
  const go = await runDeploy(sb, [[/Send it anyway\?/, 'y']], { check: failing });
  assert.equal(go.ok, true, go.said);
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(10);');
});

test('deploy: an exported progress file in the folder never reaches the public repo', async () => {
  const sb = sandbox();
  seed(sb);
  write(sb.dir, 'shuashua-progress-2026-12-26.json', '{\n "app": "shuashua",\n "state": {}\n}\n');
  write(sb.dir, 'js/app.js', 'console.log(11);\n');
  const r = await runDeploy(sb, []);
  assert.equal(r.ok, true, r.said);
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(11);');
  assert.ok(!filesOnGithub(sb).some((f) => /progress/.test(f)), 'left out quietly (.gitignore)');
  // under another name it is recognised by what is in it
  write(sb.dir, 'my words.json', '{\n "app": "shuashua",\n "state": {}\n}\n');
  const r2 = await runDeploy(sb, []);
  assert.deepEqual([r2.ok, r2.kind], [false, 'check']);
  assert.match(r2.said, /my words\.json is your own learning progress/);
  assert.ok(!filesOnGithub(sb).includes('my words.json'));
});

test('publish: when GitHub can\'t read the build file it already has, that is said, and the subtitles wait here', async () => {
  const sb = sandbox();
  write(sb.dir, '.github/workflows/deploy.yml', BROKEN);
  seed(sb); // the broken file is already on GitHub, as it was on 26 December
  write(sb.dir, '.github/workflows/deploy.yml', WORKFLOW); // mended here, but the subtitle send doesn't carry code
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const before = git(sb.bare, 'rev-parse', 'main');
  const r = await publish(opts(sb));
  assert.deepEqual([r.ok, r.kind], [false, 'site-stuck'], r.detail);
  assert.match(r.detail, /line 8/);
  assert.match(r.detail, /npm run deploy/);
  assert.equal(git(sb.bare, 'rev-parse', 'main'), before);
  assert.equal(git(sb.dir, 'status', '--porcelain', '--', 'data/subs'), '?? data/subs/BBBBBBBBBBB.json', 'untouched, for the next send');
  // npm run deploy sends the mended file, and then subtitles go by themselves again
  assert.equal((await runDeploy(sb, [])).ok, true);
  write(sb.dir, 'data/subs/CCCCCCCCCCC.json', '{"id":"CCCCCCCCCCC"}\n');
  const ok = await publish(opts(sb));
  assert.equal(ok.ok, true, ok.detail);
  assert.match(ok.detail, /waiting for the site to update/);
  assert.doesNotMatch(ok.detail, /your phone gets them/, 'sent is not the same as arrived');
  assert.equal(ok.sha, git(sb.bare, 'rev-parse', 'main'));
});

test('publish: a build file mended on GitHub itself comes with the catch-up', async () => {
  const sb = sandbox();
  write(sb.dir, '.github/workflows/deploy.yml', BROKEN);
  seed(sb);
  elsewhere(sb, { '.github/workflows/deploy.yml': WORKFLOW }, 'mended on github.com');
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const r = await publish(opts(sb));
  assert.equal(r.ok, true, r.detail);
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
});

// ---------- the GitHub CLI (a stand-in program that records what it was asked) ----------
const FAKE_GH = `#!${process.execPath}
const fs = require('fs'); const path = require('path'); const cp = require('child_process');
const a = process.argv.slice(2); const st = process.env.FAKE_GH_STATE;
fs.appendFileSync(path.join(st, 'calls.log'), JSON.stringify(a) + '\\n');
const has = (f) => fs.existsSync(path.join(st, f));
const key = a.slice(0, 2).join(' ');
if (a[0] === '--version') process.exit(0);
if (key === 'auth status') { if (!has('signedin')) { console.error('You are not logged in'); process.exit(1); } console.log("  - Token scopes: 'gist', 'repo'" + (has('noworkflow') ? '' : ", 'workflow'")); process.exit(0); }
if (key === 'auth login') { fs.writeFileSync(path.join(st, 'signedin'), ''); process.exit(0); }
if (key === 'auth refresh') { fs.rmSync(path.join(st, 'noworkflow'), { force: true }); process.exit(0); }
if (key === 'repo create') {
  const name = a[2]; const bare = path.join(process.env.FAKE_GH_BASE, name + '.git');
  cp.execFileSync('git', ['init', '-q', '--bare', bare]); cp.execFileSync('git', ['--git-dir', bare, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
  cp.execFileSync('git', ['-C', a[a.indexOf('--source') + 1], 'remote', 'add', 'origin', 'https://github.com/tester/' + name + '.git']); process.exit(0);
}
if (a[0] === 'api' && a[1] === 'user') { console.log('4242 tester'); process.exit(0); }
process.exit(0);
`;
function withFakeGh(fn) {
  return async () => {
    const bin = fs.mkdtempSync(path.join(T, 'bin-'));
    const state = fs.mkdtempSync(path.join(T, 'ghstate-'));
    fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
    const saved = { PATH: process.env.PATH };
    Object.assign(process.env, { PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_GH_STATE: state, FAKE_GH_BASE: GITHUB });
    try { await fn({ state, calls: () => (fs.existsSync(path.join(state, 'calls.log')) ? fs.readFileSync(path.join(state, 'calls.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) }); } finally { process.env.PATH = saved.PATH; delete process.env.FAKE_GH_STATE; delete process.env.FAKE_GH_BASE; }
  };
}

test('deploy with the GitHub CLI: sign in, create the repo, switch Pages on and start the build (no manual click)', { skip: process.platform === 'win32' }, withFakeGh(async ({ calls }) => {
  const sb = sandbox();
  fs.rmSync(sb.bare, { recursive: true, force: true }); // gh makes the repo itself
  const name = `viagh${counter}`;
  const said = [];
  const queue = [[/not signed in/, 'y'], [/Create a public GitHub repo/, 'y'], [/Repo name/, name]];
  const ask = async (q) => { const n = queue.shift(); assert.ok(n, `unexpected question: ${q}`); assert.match(q, n[0]); return n[1]; };
  const r = await deploy({ root: sb.dir, ask, say: (m = '') => said.push(m), pagesCheck: async () => null, keychain: () => null, confirm: async () => ({ live: true, secs: 1 }) });
  assert.equal(r.ok, true, said.join('\n'));
  const c = calls().map((a) => a.join(' '));
  assert.ok(c.some((x) => /^auth login .*--scopes workflow/.test(x)), c.join('\n'));
  assert.ok(c.some((x) => x.startsWith(`repo create ${name} --public`)));
  assert.ok(c.some((x) => x === `api -X POST repos/tester/${name}/pages -f build_type=workflow`));
  assert.ok(c.some((x) => x === `workflow run deploy.yml --repo tester/${name}`), 'queues one more build after Pages is on');
  assert.doesNotMatch(said.join('\n'), /One last click/);
  assert.equal(git(path.join(GITHUB, `${name}.git`), 'log', '-1', '--format=%ae', 'main'), NOREPLY, 'the id comes from `gh api user`');
}));

test('deploy: GitHub CLI installed but its token lacks the workflow permission → refreshed, then git is told to use it', { skip: process.platform === 'win32' }, withFakeGh(async ({ state, calls }) => {
  fs.writeFileSync(path.join(state, 'signedin'), '');
  fs.writeFileSync(path.join(state, 'noworkflow'), '');
  const sb = sandbox({ owner: 'tester-auth' });
  git(sb.dir, 'init', '-q');
  git(sb.dir, 'remote', 'add', 'origin', sb.remote);
  const r = await runDeploy(sb, [[/sign in with the GitHub CLI/i, 'y']], { gh: undefined });
  assert.equal(r.kind, 'auth', 'the fake server still refuses everybody, so the push fails, but the sign-in steps ran');
  const c = calls().map((a) => a.join(' '));
  assert.ok(c.some((x) => /^auth refresh .*--scopes workflow/.test(x)), c.join('\n'));
  assert.ok(c.includes('auth setup-git'), c.join('\n'));
  assert.match(r.said, /GitHub CLI/);
}));

// ---------- the Action's own commit step ----------
test('the Action\'s "Commit refreshed library" step survives a clash on data/youtube.json and a busy remote', { skip: process.platform === 'win32' }, () => {
  const yml = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
  const block = yml.split('- name: Commit refreshed library')[1].split('run: |\n')[1].split(/\n      - /)[0];
  const script = block.split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n').replace(/sleep \$\(\(attempt \* 5\)\)/, 'true');
  const run = (cwd, extraEnv = {}) => spawnSync('bash', ['-eo', 'pipefail', '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, ...extraEnv } });
  // 1. a clash: someone else rewrote data/youtube.json after this run checked out
  const sb = sandbox();
  seed(sb);
  const w = fs.mkdtempSync(path.join(T, 'actions-'));
  git(T, 'clone', '-q', sb.bare, w);
  write(w, 'data/youtube.json', '{"updated":"fresh from this run","videos":["new"]}\n'); // what refresh-youtube.mjs just wrote
  elsewhere(sb, { 'data/youtube.json': '{"updated":"from elsewhere","videos":[]}\n', 'data/subs/BBBBBBBBBBB.json': '{"id":"BBBBBBBBBBB"}\n' }, 'PC pushed meanwhile');
  const r = run(w);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(r.stdout, /::warning::/);
  assert.equal(onGithub(sb, 'data/youtube.json'), '{"updated":"fresh from this run","videos":["new"]}');
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}', 'what the PC pushed is kept');
  assert.ok(!rebaseInProgress(w));
  // 2. the push can't work at all: a warning, never a failed build, and nothing left half-done
  const w2 = fs.mkdtempSync(path.join(T, 'actions-'));
  git(T, 'clone', '-q', sb.bare, w2);
  write(w2, 'data/youtube.json', '{"updated":"another run","videos":[]}\n');
  const hook = path.join(sb.bare, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const r2 = run(w2);
  fs.rmSync(hook);
  assert.equal(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  assert.match(r2.stdout, /::warning::Couldn't save the refreshed library/);
  assert.ok(!rebaseInProgress(w2));
});

test('the Action does not need Python models or a .venv to pass npm test', () => {
  const yml = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
  assert.match(yml, /npm test/);
  assert.doesNotMatch(yml, /setup\.mjs|npm run setup|\.venv|pip install|faster-whisper|llama/i, 'CI must not install models');
  assert.match(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.gitignore'), 'utf8'), /\.venv/);
});

// ---------- one program at a time in the folder's git ----------
test('deploy: an automatic send while the checks run waits its turn, and the code really goes out', async () => {
  const sb = sandbox();
  seed(sb);
  elsewhere(sb, { 'data/youtube.json': '{"updated":"daily job","videos":[]}\n' }); // so a send would have to rebase
  write(sb.dir, 'js/app.js', 'console.log(20);\n');
  write(sb.dir, 'index.html', '<h1>new</h1>\n');
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  let meanwhile = null;
  const check = async () => { meanwhile = await publish(opts(sb)); return { ok: true, tested: true }; }; // the dev server, during the tests
  const r = await runDeploy(sb, [], { check });
  assert.equal(r.ok, true, r.said);
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(20);');
  assert.equal(onGithub(sb, 'index.html'), '<h1>new</h1>');
  assert.deepEqual([meanwhile.ok, meanwhile.kind], [false, 'locked']);
  assert.match(meanwhile.detail, /npm run deploy/);
  assert.equal(onGithub(sb, 'data/subs/BBBBBBBBBBB.json'), '{"id":"BBBBBBBBBBB"}');
  assert.equal(git(sb.dir, 'status', '--porcelain'), '', 'nothing left behind');
  write(sb.dir, 'data/subs/CCCCCCCCCCC.json', '{"id":"CCCCCCCCCCC"}\n');
  const after = await publish(opts(sb));
  assert.equal(after.ok, true, after.detail);
});

test('deploy waits for a send that is under way, and what a stopped program left behind holds nothing up', async () => {
  const sb = sandbox();
  seed(sb);
  const lock = path.join(sb.dir, '.cache', 'git.lock');
  write(sb.dir, '.cache/git.lock', String(process.pid)); // a program that is running
  assert.equal((await publish(opts(sb))).kind, 'locked');
  write(sb.dir, 'js/app.js', 'console.log(21);\n');
  const held = setTimeout(() => fs.rmSync(lock), 1200);
  const r = await runDeploy(sb, []);
  clearTimeout(held);
  assert.equal(r.ok, true, r.said);
  assert.match(r.said, /waiting/);
  assert.equal(onGithub(sb, 'js/app.js'), 'console.log(21);');
  assert.ok(!fs.existsSync(lock), 'given back');
  const gone = spawnSync(process.execPath, ['-e', '']).pid; // a program that has ended
  write(sb.dir, '.cache/git.lock', String(gone));
  write(sb.dir, 'data/subs/BBBBBBBBBBB.json', '{"id":"BBBBBBBBBBB"}\n');
  const p = await publish(opts(sb));
  assert.equal(p.ok, true, p.detail);
  assert.ok(!fs.existsSync(lock));
});
