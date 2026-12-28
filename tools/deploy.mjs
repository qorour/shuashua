#!/usr/bin/env node
// Put ShuaShua online (free, GitHub Pages) so your phone can use it anywhere: no shared Wi-Fi.
//   npm run deploy            first time: walks you through it (about 3 minutes); later: sends your changes
//   npm run deploy -- --no-wait    don't wait until the site has them (Ctrl+C while it waits does the same)
// What it does: makes this folder a git repo, connects it to a GitHub repo you create (or creates it
// with the GitHub CLI if you have `gh`), helps you save a GitHub sign-in (so `npm run dev` can send new
// subtitles by itself), runs the checks GitHub will run (tools/preflight.mjs: nothing is sent when one fails), commits,
// catches up with GitHub and pushes. GitHub then builds the site (.github/workflows/deploy.yml) at
// https://<you>.github.io/<repo>/, and it only says "Live" once the site itself has the new version (tools/live.mjs).
// Your email stays private: commits from this folder use your GitHub "noreply" address.
// data/youtube.json is not sent from here after the first time: the daily GitHub job owns that file.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ROOT } from './subs-core.mjs';
import { preflight } from './preflight.mjs';
import { confirmLive } from './live.mjs';
import { gitInfo, ensureNoreplyIdentity, catchUp, pushHead, classifyGitError, runQuiet, busyReason, wrongBranch, holdGit, QUIET_ENV, LIBRARY_FILE } from './publish.mjs';

// ---------- .gitignore ----------
/** Things that must never be committed (big, private or machine-made). Lines may be written with or without a trailing slash. */
// …plus files caught half-written (a dictionary build, a word recording, a list being saved), and your exported progress: the repo is public.
export const IGNORE_LINES = ['node_modules/', '.venv/', '.cache/', '_site/', '.claude/', '__pycache__/', '*.pyc', '*.log', '.DS_Store', '.env', 'data/cedict.tmp-*/', 'audio/x/*.part', 'data/*.tmp', 'shuashua-progress*', 'shuashua-sync*'];
const sameLine = (l) => l.trim().replace(/^\//, '').replace(/\/+$/, '');

/** Add whichever of IGNORE_LINES the folder's .gitignore doesn't already cover (`.venv` counts as `.venv/`). → the lines added. */
export function ensureIgnored(root) {
  const file = path.join(root, '.gitignore');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const have = new Set(current.split(/\r?\n/).map(sameLine));
  const missing = IGNORE_LINES.filter((l) => !have.has(sameLine(l)));
  if (missing.length) writeFileSync(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  return missing;
}

// ---------- talking to the person ----------
const defaultSay = (m = '') => console.log(`  ${m}`);

/** Questions from the terminal. Ends the whole thing politely when there is nobody to answer. */
export function terminalAsk() {
  const rl = readline.createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (q) => {
    process.stdout.write(`  ${q}`);
    const r = await lines.next();
    if (r.done) throw new Error('no answer, stopping; run npm run deploy again when ready');
    return r.value.trim();
  };
  ask.close = () => rl.close();
  return ask;
}
const yes = (a, dflt = true) => (a === '' ? dflt : /^y/i.test(a));

// ---------- git, with you at the keyboard ----------
/** git where it may ask you questions (it talks to the terminal itself); its output is captured. */
export const livenGit = (root) => async (args) => {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'], timeout: 600000, env: { ...process.env, GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' } });
  return { out: `${r.stdout || ''}${r.stderr || ''}`, code: r.status ?? -1 };
};
const tail = (out, n = 6) => out.trim().split('\n').filter(Boolean).slice(-n).map((l) => `    ${l}`).join('\n');

/** Will GitHub take a push from here without asking anything? (--dry-run really talks to GitHub, sign-in included.) */
async function defaultCheckPush({ root, branch }) {
  const r = await runQuiet('git', ['-C', root, 'push', '--dry-run', 'origin', `HEAD:${branch}`], 60000, QUIET_ENV);
  return { ok: r.code === 0, kind: r.code === 0 ? null : classifyGitError(r.out), out: r.out };
}

/** Is GitHub Pages switched on (build from GitHub Actions) for this repo? true / false / null = can't tell. */
async function defaultPagesCheck(owner, name) {
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${name}/pages`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'shuashua' }, signal: AbortSignal.timeout(6000) });
    if (r.status === 404) return false;
    if (!r.ok) return null;
    return (await r.json()).build_type === 'workflow';
  } catch { return null; }
}

// ---------- the GitHub CLI ----------
/** { has, signedIn, scopes } for the GitHub CLI (`gh`). */
export function ghState() {
  if (spawnSync('gh', ['--version'], { stdio: 'ignore' }).status !== 0) return { has: false, signedIn: false, scopes: null };
  const st = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' });
  const m = `${st.stdout}${st.stderr}`.match(/Token scopes?:\s*(.+)/i);
  return { has: true, signedIn: st.status === 0, scopes: m ? m[1] : null };
}
const ghRun = (args, live = false) => spawnSync('gh', args, live ? { stdio: 'inherit' } : { stdio: 'ignore' }).status === 0;

// ---------- saving a GitHub sign-in ----------
/** A program that stores git logins in the system's keychain, if this PC has one installed. */
function keychainHelper() {
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
  const has = (n) => (exec && existsSync(path.join(exec, `git-credential-${n}`))) || spawnSync(process.platform === 'win32' ? 'where' : 'which', [`git-credential-${n}`], { stdio: 'ignore' }).status === 0;
  if (process.platform === 'darwin' && has('osxkeychain')) return 'osxkeychain';
  if (process.platform === 'linux' && has('libsecret')) return 'libsecret';
  return null;
}

/**
 * GitHub no longer accepts passwords, and `npm run dev` pushes with nobody at the keyboard, so git has to
 * REMEMBER a sign-in. Explain the choices honestly and set up the one the person agrees to.
 * → 'gh' | 'helper' | 'keychain' | 'store' | 'none'
 */
async function setUpSignIn({ say, ask, git, gh, keychain, owner, name }) {
  say('');
  say('GitHub needs to know it\'s you before it accepts the files. It no longer takes passwords: it wants a');
  say('sign-in from the GitHub CLI, or an access token. Git has to remember it, so that `npm run dev` can');
  say('send new subtitles to your phone by itself later (that runs with nobody at the keyboard).');
  say('');
  const g = gh();
  if (g.has) {
    say('You have the GitHub CLI (gh). Signing in with it opens your browser; no token is typed or kept as plain text.');
    if (yes(await ask('Sign in with the GitHub CLI and let git use it (runs `gh auth setup-git`, which adds one line to your git settings)? [Y/n] '))) {
      const scopeOk = !g.scopes || /\bworkflow\b/.test(g.scopes); // the first upload includes .github/workflows/deploy.yml
      if (!g.signedIn) ghRun(['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--scopes', 'workflow'], true);
      else if (!scopeOk) ghRun(['auth', 'refresh', '--hostname', 'github.com', '--scopes', 'workflow'], true);
      if (ghRun(['auth', 'setup-git'], true)) { say('✓ git now signs in through the GitHub CLI'); return 'gh'; }
      say('✗ `gh auth setup-git` didn\'t work; here is the other way.');
    }
  } else {
    say('The easiest way is the GitHub CLI (https://cli.github.com): install it, then run npm run deploy again. Nothing');
    say('is saved as plain text that way. If you would rather not, there is also an access token:');
  }
  say('');
  say('Access token (a long password that works for one repo only):');
  say('  1. Open https://github.com/settings/personal-access-tokens/new  ("Fine-grained token")');
  say(`  2. Repository access → "Only select repositories" → ${owner && name ? `${owner}/${name}` : 'this repo'}`);
  say('  3. Permissions → Repository permissions: "Contents" = Read and write, and "Workflows" = Read and write');
  say('     (the site\'s build file is part of the first upload). A classic token needs the "repo" and "workflow" boxes.');
  say('  4. Generate it and copy it. When git asks for "Username" type your GitHub name; for "Password" paste the token.');
  const current = (await git(['config', '--get-urlmatch', 'credential.helper', 'https://github.com'])).out.trim();
  if (/^cache\b/.test(current)) say('(Your git is set to "cache", which forgets a sign-in after a short while, so it can\'t be used here.)');
  else if (current) { say(`Git is already set to remember sign-ins here (${current}), so you only type it once.`); return 'helper'; }
  const kc = keychain();
  if (kc) {
    if (yes(await ask(`Let git keep it in this computer's keychain (credential helper "${kc}", for this folder only)? [Y/n] `))) {
      await git(['config', 'credential.https://github.com.helper', kc]);
      say('✓ git will remember it in the keychain');
      return 'keychain';
    }
  } else {
    say('');
    say('Git can remember the token in a file on this PC: ~/.git-credentials. It is saved as PLAIN TEXT, so anyone who');
    say('can read your home folder can use it. That is why the token should be limited to this one repo (step 2); you can');
    say('delete it any time at https://github.com/settings/personal-access-tokens and remove the line from that file.');
    if (yes(await ask('Let git remember it in that file (for this folder only)? [y/N] '), false)) {
      await git(['config', 'credential.https://github.com.helper', 'store']);
      say('✓ git will remember it (plain text in ~/.git-credentials)');
      return 'store';
    }
  }
  say('OK, nothing will be saved. This upload asks once; but `npm run dev` can\'t send subtitles by itself until a sign-in is');
  say('saved: run npm run deploy again whenever you want to set that up.');
  return 'none';
}

/** What to tell the person when a push or catch-up failed (one hint per kind of trouble). */
function explain(say, kind, out, { owner, name, branch = 'main' } = {}) {
  const repo = owner && name ? `${owner}/${name}` : 'the repo';
  const hints = {
    rejected: ['GitHub has newer changes than this PC and the catch-up didn\'t settle them. Run npm run deploy again.'],
    notfound: [`GitHub can't find ${repo}, or this sign-in has no access to it.`, 'Check the address with `git remote -v`; fix it with: git remote set-url origin https://github.com/you/shuashua.git'],
    auth: ['GitHub didn\'t accept the sign-in (passwords no longer work: it needs the GitHub CLI or an access token).', 'Run npm run deploy again and follow the sign-in steps. A token needs Contents and Workflows = Read and write for this repo.'],
    workflow: ['GitHub refused the site\'s build file: the token needs the "Workflows" permission (fine-grained: Workflows = Read and write; classic: the "workflow" box).', 'Make a new token with it, then run npm run deploy again (or `gh auth refresh -s workflow` with the GitHub CLI).'],
    network: ['Couldn\'t reach GitHub. Check the internet connection, then run npm run deploy again.'],
    conflict: ['Nothing was changed on GitHub, and your work is safe here (it is the latest commit in `git log`).', `To keep YOUR version of those files: git rebase -X theirs origin/${branch}   then run npm run deploy again.`, 'To keep GitHub\'s version, copy it over yours with: git checkout origin/' + branch + ' -- <file>   and commit it.'],
    other: [],
  };
  for (const h of hints[kind] || []) say(`  ${h}`);
  if (out && (kind === 'other' || kind === 'conflict')) say(`  git said:\n${tail(out)}`);
}

// ---------- the walk-through ----------
/**
 * Everything `npm run deploy` does. Everything outside this function's arguments (the folder, the questions, the GitHub
 * CLI, the Pages check, the checks before sending, the look at the site afterwards) can be swapped, which is how the
 * tests run it against throw-away repos. `wait: false` doesn't wait for the site; `signal` stops the waiting.
 * → { ok, site?, first?, live? }
 */
export async function deploy({
  root = ROOT, ask = terminalAsk(), say = defaultSay, gh = ghState, git = livenGit(root),
  checkPush = defaultCheckPush, pagesCheck = defaultPagesCheck, keychain = keychainHelper, lookup,
  check = preflight, confirm = confirmLive, wait = true, signal = null,
} = {}) {
  const fail = (m, extra = {}) => { say(`✗ ${m}`); return { ok: false, ...extra }; };
  let release = null; // this folder's git is ours from the first `git add` to the push (holdGit in tools/publish.mjs)
  try {
    if (spawnSync('git', ['--version'], { stdio: 'ignore' }).status !== 0) return fail('git isn\'t installed. Install it (https://git-scm.com/downloads), then run this again.');

    // 1. This folder as a git repo (nothing is committed until the GitHub side is known).
    let info = await gitInfo({ root });
    if (!info.repo) {
      if ((await git(['init', '-q'])).code !== 0 || (await git(['symbolic-ref', 'HEAD', 'refs/heads/main'])).code !== 0) return fail('couldn\'t make this folder a git repo');
      say('✓ made this folder a git repo');
    }
    const added = ensureIgnored(root);
    if (added.length) say(`✓ .gitignore now also skips: ${added.join(' ')}`);

    // 2. The GitHub repo.
    info = await gitInfo({ root });
    if (!info.remote) {
      let g = gh();
      if (g.has && !g.signedIn && yes(await ask('The GitHub CLI is installed but not signed in. Sign in now (it opens your browser)? [Y/n] '))) {
        ghRun(['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--scopes', 'workflow'], true);
        g = gh();
      }
      if (g.signedIn && yes(await ask('Create a public GitHub repo called "shuashua" with the GitHub CLI? [Y/n] '))) {
        const name = (await ask('Repo name [shuashua]: ')) || 'shuashua';
        if (!ghRun(['repo', 'create', name, '--public', '--source', root, '--remote', 'origin', '--description', '刷刷 ShuaShua: scroll your way to Mandarin fluency'], true)) return fail('the GitHub CLI couldn\'t create the repo');
      } else {
        say('1. Open https://github.com/new (sign in if asked).');
        say('2. Repository name: shuashua · choose Public (free GitHub Pages needs it) · leave "Add a README" unticked · Create repository.');
        say('3. Copy the address it shows, like https://github.com/your-name/shuashua\n');
        let url = '';
        while (!/github\.com[:/][^/\s]+\/[^/\s]+/.test(url)) url = await ask('Paste the repo address here: ');
        // Never keep a token inside the address: it would sit in .git/config as plain text.
        url = url.replace(/\/+$/, '').replace(/^(https?:\/\/)[^@/]+@/, '$1').replace(/^(https:\/\/github\.com\/[^/]+\/[^/.]+)$/, '$1.git');
        if ((await git(['remote', 'add', 'origin', url])).code !== 0) return fail('couldn\'t add that address');
      }
      info = await gitInfo({ root });
    }
    if (!info.owner) return fail(`"${info.remote}" doesn't look like a GitHub repo. Fix it with: git remote set-url origin https://github.com/you/shuashua.git`);
    const { owner, name } = info;
    const branch = info.branch || 'main';

    // A running `npm run dev` sends subtitles by itself: let one that is under way finish, and keep the next out.
    release = holdGit(root);
    if (!release) say('New subtitles are being sent from this folder right now; waiting for that to finish…');
    for (let i = 0; !release && i < 600; i++) { await new Promise((r) => setTimeout(r, 1000)); release = holdGit(root); }
    if (!release) return fail('something else is still working with git in this folder. Try again in a few minutes', { kind: 'busy' });

    // Don't pile commits onto git work you left half-done, and don't push to a branch the site isn't built from.
    const stuck = (await busyReason(git, root)) || wrongBranch(root, branch);
    if (stuck) return fail(`${stuck}. Nothing was committed or sent.`, { kind: 'busy' });

    // 3. Keep your email out of public commits.
    const addr = await ensureNoreplyIdentity(git, info, lookup);
    if (addr) say(`✓ commits from this folder use ${addr} (your own email stays private)`);

    // 4. Commit. (After the first time, data/youtube.json is left to the daily GitHub job.)
    const first = (await git(['rev-parse', '--verify', '-q', 'HEAD'])).code !== 0;
    await git(['add', '-A']);
    if (!first && (await git(['ls-files', '--error-unmatch', LIBRARY_FILE])).code === 0) await git(['reset', '-q', '--', LIBRARY_FILE]);
    // The checks GitHub will do, done here first: a build that fails there leaves the phone on its old version.
    const checked = await check({ root, git, say });
    if (!checked.ok) {
      say(`✗ ${checked.problems[0]}`);
      for (const more of checked.problems.slice(1)) say(`    ${more}`);
      const anyway = checked.tests && yes(await ask('Send it anyway? The site will most likely stay on its old version. [y/N] '), false);
      if (!anyway) {
        await git(['reset', '-q']); // nothing half-added is left behind; your files are untouched
        return fail('nothing was sent. Fix that, then run npm run deploy again', { kind: 'check' });
      }
    } else if (checked.tested) say('✓ all checks passed');
    if ((await git(['diff', '--cached', '--quiet'])).code !== 0) {
      const c = await git(['commit', '-q', '-m', first ? 'ShuaShua 刷刷' : 'ShuaShua: update']);
      if (c.code !== 0) {
        say(`  git said:\n${tail(c.out)}`);
        return fail('git couldn\'t save the commit. If it mentions signing, turn that off for this folder with: git config commit.gpgsign false', { kind: 'commit' });
      }
      say('✓ committed');
    }
    if ((await git(['rev-parse', '--verify', '-q', 'HEAD'])).code !== 0) return fail('there is nothing to send yet');

    // 5. Will GitHub take it? If it wants a sign-in git has not saved, set that up now.
    say('Checking that GitHub will accept you…');
    let access = await checkPush({ root, branch });
    const hadAuthTrouble = !access.ok && access.kind === 'auth';
    if (!access.ok && access.kind === 'network') { explain(say, 'network'); return fail('couldn\'t reach GitHub', { kind: 'network' }); }
    if (!access.ok && access.kind === 'notfound') { explain(say, 'notfound', '', { owner, name }); return fail('GitHub can\'t find that repo', { kind: 'notfound' }); }
    if (hadAuthTrouble) await setUpSignIn({ say, ask, git, gh, keychain, owner, name });

    // 6. Catch up with GitHub (its daily job commits too), then push. A second try covers a commit that landed in between.
    say('Sending to GitHub…');
    let cu;
    let firstPublish = true;
    let pushed = { ok: false };
    for (let attempt = 0; attempt < 2 && !pushed.ok; attempt++) {
      cu = await catchUp(git, { root, branch, takeLocal: true });
      if (!cu.ok) { explain(say, cu.kind, cu.out, { owner, name, branch }); return fail(cu.detail, { kind: cu.kind }); }
      // The site has never been built if GitHub has no copy of the build file yet (an empty repo, or one that only has a README).
      if (attempt === 0) firstPublish = !cu.remoteBranch || (await git(['cat-file', '-e', `refs/remotes/origin/${branch}:.github/workflows/deploy.yml`])).code !== 0;
      for (const n of cu.notes) say(`  note: ${n}`);
      pushed = await pushHead(git, branch, { setUpstream: true });
      if (!pushed.ok && pushed.kind !== 'rejected') break;
    }
    if (!pushed.ok) {
      say(`  git said:\n${tail(pushed.out)}`);
      explain(say, pushed.kind, '', { owner, name, branch });
      return fail('the push failed', { kind: pushed.kind });
    }
    say('✓ sent');

    // GitHub wanted a sign-in: make sure git really kept it now (that is what lets `npm run dev` send subtitles by itself).
    if (hadAuthTrouble && (await checkPush({ root, branch })).kind === 'auth') {
      say('');
      say('⚠ This upload worked, but git did NOT keep a sign-in: `npm run dev` can\'t send new subtitles to your phone by itself yet.');
      say('  Run npm run deploy again and choose the GitHub CLI (or let git remember the token) when it asks.');
    }

    // 7. Pages: build from GitHub Actions.
    const pagesUrl = `https://github.com/${owner}/${name}/settings/pages`;
    let pagesOn = false;
    const g = gh();
    if (g.signedIn) {
      const repo = `${owner}/${name}`;
      pagesOn = ghRun(['api', '-X', 'POST', `repos/${repo}/pages`, '-f', 'build_type=workflow']) || ghRun(['api', '-X', 'PUT', `repos/${repo}/pages`, '-f', 'build_type=workflow']);
      // The push already started a build; if Pages was only just switched on it may have failed, so queue one more (harmless otherwise).
      if (pagesOn && firstPublish) ghRun(['workflow', 'run', 'deploy.yml', '--repo', repo]);
    }
    if (!pagesOn && firstPublish) {
      // The build started the moment the files arrived (before Pages was switched on) so it may fail at "configure-pages". Start it again afterwards.
      say('');
      say(`One last click (first time only): ${pagesUrl} → "Build and deployment" → Source: GitHub Actions.`);
      await ask('Press Enter once the Source says GitHub Actions (then I start the site build again): ');
      for (let i = 0; i < 3 && (await pagesCheck(owner, name)) === false; i++) {
        say('I can\'t see Pages switched on yet (this check can be wrong).');
        if (!/^again/i.test(await ask('Press Enter to go on anyway, or type "again" to check again: '))) break;
      }
      if ((await git(['commit', '-q', '--allow-empty', '-m', 'Start the site'])).code === 0 && (await pushHead(git, branch)).ok) say('✓ started the site build again (the first one may show a red ✗ on GitHub: ignore it)');
      else say(`Couldn't start it again from here: open https://github.com/${owner}/${name}/actions → Deploy → Run workflow.`);
      say(`If the site still shows "404" after 5 minutes: https://github.com/${owner}/${name}/actions → Deploy → Run workflow.`);
    }

    // 8. Sent is not the same as live: ask the site itself. (Nothing more is committed here: sends may go on.)
    release();
    release = null;
    let live = null;
    if (wait) {
      const sha = (await git(['rev-parse', 'HEAD'])).out.trim();
      say('Waiting for the site to update (about 2 minutes; Ctrl+C stops waiting, not the update)…');
      live = await confirm({ site: info.site, owner, name, sha, git, signal, onStep: (t) => say(`  ${t}`) });
      if (live.live) say(live.secs > 0 ? `✓ Live after ${live.secs} s` : '✓ Live (the site already has this version)');
      else if (live.failed) {
        say(`  Look here: ${live.url}`);
        return fail(`the site did NOT update: ${live.why}. Your phone stays on the old version until that is fixed`, { kind: 'site', site: info.site, first: firstPublish, live });
      } else if (live.stopped) say(`Stopped waiting. GitHub carries on by itself: ${live.url}`);
      else say(`${live.why[0].toUpperCase()}${live.why.slice(1)}. It may still be on its way: ${live.url}`);
    }
    say('');
    say(`Your site${live?.live ? '' : ' (ready in about 2 minutes)'}: ${info.site}`);
    say('On the phone: open it, then Share → Add to Home Screen (iPhone) or menu → Install app (Android).');
    say('From now on, `npm run dev` sends new subtitles there by itself (Settings → Your phone shows a QR code).');
    return { ok: true, site: info.site, first: firstPublish, live };
  } catch (err) {
    return fail(err.message);
  } finally { release?.(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log('\n  刷刷 ShuaShua → GitHub Pages\n');
  const ask = terminalAsk();
  // Ctrl+C while waiting for the site only stops the waiting; at any other moment it ends the program as usual.
  const stop = new AbortController();
  const confirm = async (o) => {
    const onInt = () => stop.abort();
    process.once('SIGINT', onInt);
    try { return await confirmLive(o); } finally { process.removeListener('SIGINT', onInt); }
  };
  const r = await deploy({ ask, confirm, signal: stop.signal, wait: !process.argv.includes('--no-wait') });
  ask.close();
  process.exit(r.ok ? 0 : 1);
}
