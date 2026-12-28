#!/usr/bin/env node
// Send new subtitles to your GitHub repo, so the deployed site (the one on your phone) gets them a
// minute later. Only data made on this PC is committed: the subtitle files (data/subs), plus the full
// dictionary (data/cedict) and word recordings (data/audio-more.json, audio/x) once they exist: your code changes are left alone
// (use `npm run deploy` for those) and data/youtube.json belongs to the daily GitHub job, which is the
// only thing that writes it (so the two can never clash).
//   npm run publish              (then waits until the site has them; -- --no-wait doesn't)
// The dev server does this by itself every so often (Settings → "Send new subtitles to my phone").
//
// It never waits for anybody: git is told it may not ask for a password, open a pop-up or an editor,
// and every git command has a time limit that also kills whatever it started. If GitHub needs a sign-in
// that this PC hasn't saved yet, it says so (the one-time setup is part of `npm run deploy`).
// It also keeps its hands off your own git work: while a rebase, merge, cherry-pick or revert is stopped
// half-way, or HEAD is not on the branch the site is built from, it sends nothing and changes nothing. And
// it never works here at the same time as `npm run deploy` (holdGit).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './subs-core.mjs';
import { workflowProblem, WORKFLOW } from './preflight.mjs';
import { confirmLive } from './live.mjs';

export const SUBS = 'data/subs';
/**
 * Also made on this PC and sent along: the full dictionary (tools/build-dict.mjs) and recordings of words made
 * on demand (tools/say.mjs). Like the subtitles, they're data the phone needs: never code.
 */
export const EXTRA = ['data/cedict', 'data/audio-more.json', 'audio/x'];
export const LIBRARY_FILE = 'data/youtube.json'; // written by the daily GitHub job (npm run refresh makes a local-only copy)

/** Settings that make git unable to ask or pop up anything: nobody is there to answer. */
export const QUIET_ENV = {
  GIT_TERMINAL_PROMPT: '0', // no "Username:" question on the terminal
  GCM_INTERACTIVE: 'never', // Git Credential Manager (Windows/Mac) opens no sign-in window
  GIT_ASKPASS: 'true', // a desktop "password?" window would wait forever: answer with nothing instead
  SSH_ASKPASS: 'true',
  SSH_ASKPASS_REQUIRE: 'never',
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes', // ssh never asks for a passphrase either
  GIT_EDITOR: 'true', // never open a text editor (rebase --continue, merges)
  GIT_MERGE_AUTOEDIT: 'no',
};

/**
 * Run a program and wait for it, but never forever. `timeoutMs` kills the program and everything it
 * started (they share a process group), and a program that has exited but left a child holding its
 * output open (a credential helper, say) doesn't keep us waiting either. → { out, code }
 */
export function runQuiet(cmd, argv, timeoutMs, extraEnv = {}) {
  return new Promise((resolve) => {
    let out = '';
    let finished = false;
    let p;
    const timers = [];
    const finish = (code) => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      p?.stdout?.destroy();
      p?.stderr?.destroy();
      resolve({ out, code });
    };
    try {
      p = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv }, detached: process.platform !== 'win32', windowsHide: true });
    } catch (err) { resolve({ out: String(err), code: -1 }); return; }
    const killAll = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* already gone */ } } };
    timers.push(setTimeout(() => {
      out += '\nERROR: timed out';
      killAll();
      timers.push(setTimeout(() => finish(-1), 2000));
    }, timeoutMs));
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', (err) => { out += `\n${err.message}`; finish(-1); });
    // 'close' normally follows at once. If it doesn't, something it started still holds the pipes: stop that too,
    // so repeated sends (the dev server makes them all day) can't pile up leftovers.
    p.on('exit', (code) => { timers.push(setTimeout(() => { killAll(); finish(code ?? -1); }, 1500)); });
    p.on('close', (code) => finish(code ?? -1));
  });
}

/** git in one folder that can never ask anything. Returns async (args, timeoutMs) → { out, code }. */
export const quietGit = (root = ROOT) => (args, timeoutMs = 120000) =>
  runQuiet('git', ['-C', root, '-c', 'commit.gpgsign=false', ...args], timeoutMs, QUIET_ENV); // a signing pop-up would wait forever too

/** The most telling line of git's output (its own "remote:/fatal:/error:" messages first). */
const last = (s) => {
  const lines = String(s).split('\n').map((l) => l.trim()).filter((l) => l && !/^(hint:|To |error: failed to push)/.test(l));
  return (lines.filter((l) => /^(remote|fatal|error):/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '').replace(/^(remote|fatal|error):\s*/, '');
};
const same = async (a, b) => {
  try { return path.relative(await fs.realpath(a), await fs.realpath(b)) === ''; } catch { return false; }
};

/** The repo's GitHub address and the site address it deploys to (or { repo: false } before deploying). */
export async function gitInfo({ root = ROOT, git = quietGit(root) } = {}) {
  const top = await git(['rev-parse', '--show-toplevel'], 10000);
  // Only this folder's own repo counts: a repo further up (your home folder, say) is not ours to commit into.
  if (top.code !== 0 || !(await same(top.out.trim().split('\n').pop(), root))) return { repo: false };
  const r = await git(['config', '--get', 'remote.origin.url'], 10000);
  const remote = r.code === 0 ? r.out.trim() : '';
  const branch = (await git(['branch', '--show-current'], 10000)).out.trim() || 'main';
  const m = remote.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  const site = m ? (m[2].toLowerCase() === `${m[1].toLowerCase()}.github.io` ? `https://${m[1].toLowerCase()}.github.io/` : `https://${m[1].toLowerCase()}.github.io/${m[2]}/`) : null;
  return { repo: true, remote: remote || null, branch, site, owner: m?.[1] || null, name: m?.[2] || null };
}

/**
 * What kind of trouble did git report? → 'workflow' | 'network' | 'notfound' | 'auth' | 'rejected' | 'other'
 * (A plain "Permission denied", such as a locked .git/index.lock or files owned by root after a `sudo git`, is a problem
 * on this PC, not a sign-in problem, so it stays 'other' and git's own line is shown.)
 */
export function classifyGitError(text) {
  const t = String(text);
  if (/refusing to allow .*workflow|without [`'"]?workflows?[`'"]? (scope|permission)/i.test(t)) return 'workflow'; // token lacks the Workflows permission
  if (/Could not resolve host|Failed to connect|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out|ERROR: timed out/i.test(t)) return 'network';
  if (/Repository not found|repository '.*' not found|does not appear to be a git repository/i.test(t)) return 'notfound';
  if (/Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \((publickey|password|keyboard)|Permission to .* denied|Invalid username|password authentication was removed|HTTP Basic: Access denied|\b(error|HTTP):? 40[13]\b/i.test(t)) return 'auth';
  if (/\[rejected\]|non-fast-forward|fetch first|tip of your current branch is behind/i.test(t)) return 'rejected';
  return 'other';
}

/** One plain-English line for each kind of failure (used by the dev server's Settings page and the CLI). */
export function plainFailure(kind, out = '') {
  switch (kind) {
    case 'auth': return 'GitHub needs a saved sign-in before it takes subtitles: run `npm run deploy` once in a terminal (it explains the options and git remembers your choice)';
    case 'workflow': return 'GitHub refused the site\'s build file: the sign-in token needs the "Workflows" permission; run `npm run deploy` to set up a new one';
    case 'notfound': return 'GitHub can\'t find the repo, or this sign-in has no access to it; check the address with `git remote -v`';
    case 'network': return `couldn't reach GitHub (${last(out) || 'network trouble'}); it will try again`;
    case 'rejected': return 'GitHub got newer changes while sending; it will try again';
    default: return `git said: ${last(out) || 'something went wrong'}`;
  }
}

/** How many commits are here but not yet on GitHub (as of the last fetch)? null = can't tell. */
export async function aheadCount(git, branch) {
  const r = await git(['rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`], 20000);
  const n = parseInt(r.out, 10);
  return r.code === 0 && Number.isFinite(n) ? n : null;
}

/** Commits are made with your GitHub "noreply" address, never the real email in your git settings. */
export async function githubIdentity(owner) {
  // 1. the GitHub CLI, if it is signed in (the exact form GitHub wants: 12345+name@users.noreply.github.com)
  const g = await runQuiet('gh', ['api', 'user', '--jq', '"\\(.id) \\(.login)"'], 15000, { ...QUIET_ENV, GH_PROMPT_DISABLED: '1' });
  const m = g.code === 0 && g.out.trim().match(/^(\d+) (\S+)$/);
  if (m) return { id: m[1], login: m[2] };
  // 2. GitHub's public profile of that user name (no sign-in; only the public name is sent)
  try {
    const r = await fetch(`https://api.github.com/users/${encodeURIComponent(owner)}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'shuashua' }, signal: AbortSignal.timeout(6000) });
    if (r.ok) { const j = await r.json(); if (j.id && j.login) return { id: String(j.id), login: j.login }; }
  } catch { /* offline: use the short form below */ }
  return { id: null, login: owner };
}

/**
 * Make this folder's commits use `<id>+<you>@users.noreply.github.com` (and your GitHub name, not your real one).
 * It is written to THIS repo's git settings, so every later git step (including rebases that re-make a
 * commit) uses it. Skipped when the email is already a noreply one. → the address it set, or null.
 */
export async function ensureNoreplyIdentity(git, info, lookup = githubIdentity) {
  if (!info.owner) return null;
  const email = (await git(['config', 'user.email'], 10000)).out.trim();
  if (/noreply\.github\.com$/i.test(email)) return null;
  const who = await lookup(info.owner);
  const addr = who.id ? `${who.id}+${who.login}@users.noreply.github.com` : `${who.login}@users.noreply.github.com`;
  await git(['config', 'user.email', addr], 10000);
  if (!(await git(['config', '--local', 'user.name'], 10000)).out.trim()) await git(['config', 'user.name', who.login], 10000);
  return addr;
}

// ---------- one program at a time ----------
const LOCK_STALE_MS = 6 * 3600e3; // far longer than a deploy takes: after that, whoever left it is gone
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

/**
 * `npm run deploy` and the dev server's automatic send are separate programs working in the same folder. A send that
 * catches up with GitHub while deploy is between `git add` and `git commit` unstages what deploy added, and deploy then
 * says "Live" about code that never left this PC. So each holds this while it works.
 * → a function that gives it back, or null while another one has it.
 */
export function holdGit(root = ROOT) {
  const file = path.join(root, '.cache', 'git.lock');
  mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => rmSync(file, { force: true });
    } catch (err) { if (err.code !== 'EEXIST') throw err; }
    try {
      const pid = Number(readFileSync(file, 'utf8'));
      if (pid > 0 && running(pid) && Date.now() - statSync(file).mtimeMs < LOCK_STALE_MS) return null;
    } catch { /* given back this very moment */ }
    rmSync(file, { force: true }); // left behind by a program that was stopped
  }
  return null;
}

// ---------- is it safe to touch this repo right now? ----------
/**
 * The branch(es) the site is built from: the `push: branches:` list in .github/workflows/deploy.yml
 * (inline `[main]` or a dashed list), or ['main'] when that can't be read.
 */
export function deployBranches(root = ROOT) {
  try {
    const yml = readFileSync(path.join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');
    const m = yml.match(/^\s*push:\s*\n\s*branches:\s*(\[[^\]]*\]|(?:(?:#[^\n]*\n\s*)*-[ \t]*[^\s#]+[ \t]*(?:#[^\n]*)?\s*)+)/m);
    const names = m?.[1].replace(/#.*/g, '').match(/[^\s,[\]'"-][^\s,[\]'"]*/g) || []; // (comments dropped first)
    return names.length ? names : ['main'];
  } catch { return ['main']; }
}

/** A plain reason when `branch` is not one the site is built from (a push there would never reach the phone), else null. */
export function wrongBranch(root, branch) {
  const want = deployBranches(root);
  if (want.some((b) => b === branch || b.includes('*'))) return null; // a pattern like release/*: can't tell, so don't block
  return `this folder is on the branch "${branch}", but the site is only built from ${want.map((b) => `"${b}"`).join(' or ')}; switch with \`git switch ${want[0]}\` (or rename this branch with \`git branch -M ${want[0]}\`)`;
}

/**
 * Is git in the middle of something of yours (a rebase, merge, cherry-pick or revert that stopped half-way)
 * or sitting on no branch at all (a "detached HEAD")? Adding files or rebasing then would mix our work into
 * yours (or throw yours away), so callers must stop. → a plain reason, or null when it is safe.
 */
export async function busyReason(git, root) {
  const states = [['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']];
  for (const [file, what] of states) {
    const p = (await git(['rev-parse', '--git-path', file], 10000)).out.trim();
    if (p && existsSync(path.resolve(root, p))) return `git is in the middle of a ${what} here; finish it (\`git ${what} --continue\`) or cancel it (\`git ${what} --abort\`) first`;
  }
  if ((await git(['symbolic-ref', '-q', 'HEAD'], 10000)).code !== 0) return 'git isn\'t on a branch here (a "detached HEAD"); switch back with `git switch main` first';
  return null;
}

const rebasing = async (git, root) => {
  for (const d of ['rebase-merge', 'rebase-apply']) {
    const p = (await git(['rev-parse', '--git-path', d], 10000)).out.trim();
    if (p && existsSync(path.resolve(root, p))) return true;
  }
  return false;
};
const conflicted = async (git) => (await git(['diff', '--name-only', '--diff-filter=U'], 20000)).out.split('\n').map((s) => s.trim()).filter(Boolean);

/**
 * Before catching up: a data/youtube.json edited on this PC (`npm run refresh`) would clash with the
 * daily job's newer copy. GitHub's copy wins, so put the local one aside (in .cache) and restore the file.
 * → true when that happened.
 */
async function setAsideLocalLibrary(git, root, upstream) {
  const status = (await git(['status', '--porcelain', '--', LIBRARY_FILE], 20000)).out.trim();
  if (!status) return false;
  const base = (await git(['merge-base', 'HEAD', upstream], 20000)).out.trim();
  if (!base || !(await git(['diff', '--name-only', base, upstream, '--', LIBRARY_FILE], 20000)).out.trim()) return false; // GitHub's copy is unchanged: no clash
  const file = path.join(root, LIBRARY_FILE);
  await fs.mkdir(path.join(root, '.cache'), { recursive: true });
  await fs.copyFile(file, path.join(root, '.cache', 'youtube.local.json'));
  if (status.startsWith('??')) await fs.rm(file, { force: true });
  else await git(['checkout', '--', LIBRARY_FILE], 20000);
  return true;
}

/**
 * Bring this folder up to date with GitHub before pushing (the daily job commits there too).
 * `takeLocal`: with no shared history yet (a first deploy into a repo that already has a README), your files win.
 * → { ok: true, remoteBranch, brought, notes } | { ok: false, kind, detail, files? }
 */
export async function catchUp(git, { root = ROOT, branch, takeLocal = false } = {}) {
  const busy = await busyReason(git, root); // never start a rebase on top of one that is already going
  if (busy) return { ok: false, kind: 'busy', detail: busy, out: '' };
  const f = await git(['fetch', 'origin'], 120000);
  if (f.code !== 0) return { ok: false, kind: classifyGitError(f.out), detail: plainFailure(classifyGitError(f.out), f.out), out: f.out };
  const upstream = `origin/${branch}`;
  if ((await git(['rev-parse', '--verify', '-q', `refs/remotes/${upstream}`], 10000)).code !== 0) return { ok: true, remoteBranch: false, brought: 0, notes: [] }; // empty repo on GitHub
  const brought = parseInt((await git(['rev-list', '--count', `HEAD..${upstream}`], 20000)).out, 10) || 0;
  if (brought === 0) return { ok: true, remoteBranch: true, brought: 0, notes: [] };
  const notes = [];
  if (await setAsideLocalLibrary(git, root, upstream)) notes.push('your own data/youtube.json was replaced by GitHub\'s newer one (yours is kept in .cache/youtube.local.json)');
  const unrelated = (await git(['merge-base', 'HEAD', upstream], 20000)).code !== 0;
  let r = await git(['rebase', '--autostash', ...(takeLocal && unrelated ? ['-X', 'theirs'] : []), upstream], 180000);
  // A commit left over from an older version that also carried data/youtube.json can clash with the
  // daily job's copy. That file is GitHub's to write: take its version and carry on.
  for (let i = 0; r.code !== 0 && i < 25 && await rebasing(git, root); i++) {
    const files = await conflicted(git);
    if (!files.length || !files.every((x) => x === LIBRARY_FILE)) break;
    await git(['checkout', '--ours', '--', LIBRARY_FILE], 20000); // in a rebase, "ours" is GitHub's side
    await git(['add', '--', LIBRARY_FILE], 20000);
    r = await git(['rebase', '--continue'], 60000);
    if (r.code !== 0 && await rebasing(git, root) && !(await conflicted(git)).length) r = await git(['rebase', '--skip'], 60000); // that commit had nothing else in it
  }
  if (r.code !== 0) {
    const files = await conflicted(git);
    // Any rebase still going here is the one started just above (busyReason() refused to begin while another was), so it is ours to cancel.
    if (await rebasing(git, root)) await git(['rebase', '--abort'], 60000); // never leave the folder half-merged
    const why = files.length ? `GitHub has changes to ${files.join(', ')} that clash with the ones here` : last(r.out) || 'the merge failed';
    return { ok: false, kind: files.length ? 'conflict' : classifyGitError(r.out), detail: `couldn't catch up with GitHub: ${why}`, files, out: r.out };
  }
  if (/autostash resulted in conflicts/i.test(r.out)) notes.push('your unsaved edits are safe: see `git stash list`');
  return { ok: true, remoteBranch: true, brought, notes };
}

/** Send HEAD to GitHub. → { ok } | { ok: false, kind, out } */
export async function pushHead(git, branch, { setUpstream = false } = {}) {
  const push = await git(['push', ...(setUpstream ? ['-u'] : []), 'origin', `HEAD:${branch}`], 180000);
  return push.code === 0 ? { ok: true } : { ok: false, kind: classifyGitError(push.out), out: push.out };
}

/** → the first error the validator reports for data/subs, or null (also when the validator isn't there, e.g. in tests). */
async function badSubtitles(root) {
  const script = path.join(root, 'tools', 'validate-content.mjs');
  if (!existsSync(script)) return null;
  const r = await runQuiet(process.execPath, [script, '--library-only', '--quiet'], 60000);
  if (r.code === 0) return null;
  const line = r.out.split('\n').find((l) => /^✗ subs\//.test(l));
  return line ? line.replace(/^✗\s*/, '').slice(0, 160) : null;
}

/**
 * Can GitHub read the site's build file? The copy that counts is the one in the last commit: this send doesn't carry the
 * one in the folder (that is code: `npm run deploy`). With a mistake in it GitHub builds nothing, so the subtitles would
 * arrive in the repo and never on the phone. → a plain sentence, or null when it's fine (or there is none).
 */
async function stuckSite(git, branch) {
  const problem = async (ref) => { const r = await git(['show', `${ref}:${WORKFLOW}`], 20000); return r.code === 0 ? workflowProblem(r.out) : null; };
  const here = await problem('HEAD');
  if (!here) return null;
  // Mended on GitHub itself meanwhile? Then the catch-up below brings the good one.
  if ((await git(['fetch', 'origin'], 120000)).code === 0 && !(await problem(`refs/remotes/origin/${branch}`))) return null;
  return `your phone's site can't update: GitHub can't read its build file (${WORKFLOW}, ${here}). Run npm run deploy once: it sends the repaired file, or says what is still wrong`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function sendSubtitles({ message = null, root = ROOT, lookup } = {}) {
  const git = quietGit(root);
  const info = await gitInfo({ root, git });
  if (!info.repo) return { ok: false, detail: 'not set up yet; run: npm run deploy' };
  if (!info.remote) return { ok: false, detail: 'no GitHub repo connected yet; run: npm run deploy' };
  if ((await git(['rev-parse', '--verify', '-q', 'HEAD'], 10000)).code !== 0) return { ok: false, detail: 'nothing is on GitHub yet; run: npm run deploy first' };
  const release = holdGit(root);
  if (!release) return { ok: false, kind: 'locked', detail: 'npm run deploy (or another send) is busy in this folder; new subtitles go out after it', site: info.site };
  try { return await sendHeld({ git, info, root, message, lookup }); } finally { release(); }
}

/** The part of a send that touches the repo: only while nothing else does. */
async function sendHeld({ git, info, root, message, lookup }) {
  // Look before touching anything: this runs by itself, so it must not stage files into, rebase over or push out
  // work you left half-done, or send subtitles to a branch the site isn't built from. They wait here and go out later.
  const later = '; new subtitles are kept here and go out once that is sorted';
  const busy = await busyReason(git, root);
  if (busy) return { ok: false, kind: 'busy', detail: `${busy}${later}`, site: info.site };
  const off = wrongBranch(root, info.branch);
  if (off) return { ok: false, kind: 'branch', detail: `${off}${later}`, site: info.site };
  // Never push a broken subtitle record: the same check CI runs (library part only, fast). Only problems in
  // data/subs stop the send; a youtube.json problem is the daily job's and sending subtitles can't fix it.
  const bad = await badSubtitles(root);
  if (bad) return { ok: false, kind: 'invalid', detail: `a subtitle file failed the check (${bad}); run: npm run validate`, site: info.site };
  const stuck = await stuckSite(git, info.branch);
  if (stuck) return { ok: false, kind: 'site-stuck', detail: `${stuck}${later}`, site: info.site };
  await ensureNoreplyIdentity(git, info, lookup);
  // Subtitle files, plus the dictionary and word recordings once they exist (git refuses a path that isn't there at
  // all). Nothing else: data/youtube.json is the daily job's and code goes out with `npm run deploy`. A *.tmp or
  // *.part file is a save caught mid-write: never staged.
  const paths = [SUBS, ...EXTRA.filter((p) => existsSync(path.join(root, p)))];
  await git(['add', '--', ...paths, `:(exclude)${SUBS}/*.tmp`, ':(exclude)audio/x/*.part', ':(exclude)data/*.tmp']);
  const staged = (await git(['diff', '--cached', '--name-only', '--', ...paths])).out.split('\n').map((s) => s.trim()).filter(Boolean);
  const files = staged.filter((f) => /^data\/subs\/[\w-]{11}\.json$/.test(f)).length;
  const committed = staged.length > 0;
  if (committed) {
    const subsMsg = files ? `subtitles: ${plural(files, 'video')} updated` : staged.some((f) => f.startsWith(`${SUBS}/`)) ? 'subtitles: index updated' : '';
    const words = staged.filter((f) => /^audio\/x\/\w+\.mp3$/.test(f)).length;
    const extras = [staged.some((f) => f.startsWith('data/cedict/')) && 'dictionary', words && plural(words, 'word recording')].filter(Boolean).join(' + ');
    const auto = subsMsg && extras ? `${subsMsg} (+ ${extras})` : subsMsg || `voices: ${extras || 'recordings list updated'}`;
    const c = await git(['commit', '-m', message || auto, '--', ...paths]);
    if (c.code !== 0) return { ok: false, detail: `commit failed: ${last(c.out)}` };
  }
  // Nothing new here, but an earlier send may have failed and left its commit behind: that still has to go.
  if (!committed && (await aheadCount(git, info.branch)) === 0) return { ok: true, nothing: true, detail: 'nothing new to send', site: info.site };
  const failure = (kind, out, detail) => ({ ok: false, kind, detail: detail || plainFailure(kind, out), site: info.site });
  const cu = await catchUp(git, { root, branch: info.branch });
  if (!cu.ok) return failure(cu.kind, cu.out, cu.detail);
  const waiting = await aheadCount(git, info.branch); // after catching up: what GitHub doesn't have yet
  if (!committed && waiting === 0) return { ok: true, nothing: true, detail: 'nothing new to send', site: info.site };
  const push = await pushHead(git, info.branch);
  if (!push.ok) return failure(push.kind, push.out);
  const note = cu.notes.length ? ` (${cu.notes.join('; ')})` : '';
  const sent = committed && !files && staged.some((f) => !f.startsWith(`${SUBS}/`))
    ? `sent ${staged.some((f) => f.startsWith('data/cedict/')) ? 'the dictionary' : 'new word recordings'}${waiting > 1 ? ` and ${plural(waiting - 1, 'earlier commit')}` : ''}`
    : committed
    ? `sent ${plural(files, 'subtitle file')}${waiting > 1 ? ` and ${plural(waiting - 1, 'earlier commit')}` : ''}`
    : `sent ${waiting === null ? 'the commits that were waiting' : plural(waiting, 'waiting commit')}`;
  const sha = (await git(['rev-parse', 'HEAD'], 10000)).out.trim();
  return { ok: true, files, sha, what: `${sent}${note}`, detail: `${sent}; waiting for the site to update${note}`, site: info.site };
}

// One send at a time: two git commands in the same folder at once would trip over each other's lock file.
let queue = Promise.resolve();
/**
 * → { ok, nothing?, files?, sha?, what?, kind?, detail, site }. `what` was sent, in words; `sha` is the commit GitHub now has: confirmLive() (tools/live.mjs) tells
 * when the site has it too. `kind` says what went wrong: 'auth' (sign-in not saved), 'workflow',
 * 'notfound', 'network', 'rejected', 'conflict', 'busy' (a rebase/merge is stopped half-way, or HEAD is detached),
 * 'branch' (not on the branch the site is built from), 'invalid' (a subtitle file fails validate-content), 'site-stuck'
 * (GitHub can't read the site's build file, so nothing sent would reach the phone), 'locked' (deploy or another send is at
 * work: later) or 'other'. `detail` is always a plain sentence.
 * Never throws, never waits for a person.
 */
export function publish(opts = {}) {
  const job = queue.then(() => sendSubtitles(opts)).catch((err) => ({ ok: false, detail: `couldn't send: ${err.message}` }));
  queue = job;
  return job;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = await publish();
  console.log(`  ${r.ok ? '✓' : '✗'} ${r.detail}${r.site ? `\n    ${r.site}` : ''}`);
  if (r.kind === 'auth') {
    console.log('\n    Why: GitHub no longer takes passwords, and this PC has no saved sign-in for it, so nothing can be sent');
    console.log('    without asking you, and this tool never asks (the dev server runs it with nobody at the keyboard).');
    console.log('    Fix, once: npm run deploy, then pick the GitHub CLI (browser sign-in) or an access token that git remembers.');
    console.log('    Your subtitles are safe: they are saved here and go out as soon as the sign-in works.');
  }
  let ok = r.ok;
  if (r.sha && r.site && !process.argv.includes('--no-wait')) {
    const live = await confirmLive({ ...(await gitInfo()), sha: r.sha, git: quietGit(), onStep: (t) => console.log(`    ${t}`) });
    console.log(live.live ? `  ✓ on the site after ${live.secs} s` : live.failed ? `  ✗ the site did NOT update: ${live.why}\n    ${live.url}` : `  ${live.why}\n    ${live.url}`);
    ok = !live.failed;
  }
  process.exit(ok ? 0 : 1);
}
