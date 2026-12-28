// Checks to run on this PC before anything goes to GitHub, so a mistake is caught here in seconds and not by a
// failed build there (after which the site quietly stays on its old version).
//   npm run deploy            runs all of them (preflight below), and sends nothing when one fails
//   the automatic subtitle send only checks the build file GitHub already has (workflowProblem), plus the subtitles
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { run } from './subs-core.mjs';

export const WORKFLOW = '.github/workflows/deploy.yml';

/**
 * Is this GitHub Actions file one GitHub can read? A small check for the mistakes that make the whole file
 * unreadable (no run at all: GitHub only shows a red X after 0 seconds), without needing a YAML library:
 *   - unquoted text with ": " or " #" in it:   run: echo "failed: sorry"
 *   - tabs in the indentation, a quote that never closes, a line that is neither "key:", "- item" nor text in a block
 * → a plain sentence with the line number, or null when nothing is wrong.
 */
export function workflowProblem(text) {
  const lines = String(text || '').split(/\r?\n/);
  let block = -1; // inside a "|" or ">" block: the indentation of the line that opened it
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    if (block >= 0) { if (indent > block) continue; block = -1; }
    if (line.trimStart().startsWith('#')) continue;
    const at = `line ${i + 1}`;
    if (/^\s*\t/.test(line)) return `${at}: indented with a tab (YAML only takes spaces)`;
    const m = /^(\s*(?:- )*)(?:("[^"]*"|'[^']*'|[^\s:#"'][^:#]*?):(?=\s|$))?\s*(.*)$/.exec(line);
    const isItem = /- $/.test(m[1]);
    if (!m[2] && !isItem) return `${at}: expected "name: value" or "- item", found: ${line.trim().slice(0, 60)}`;
    const value = m[3].trim();
    if (/^[|>][+-]?\d?\s*(#.*)?$/.test(value)) { block = indent; continue; }
    const problem = scalarProblem(value);
    if (problem) return `${at}: ${problem}: ${line.trim().slice(0, 80)}`;
  }
  for (const key of ['on', 'jobs']) if (!lines.some((l) => l.startsWith(`${key}:`))) return `no "${key}:" section`;
  return null;
}

function scalarProblem(value) {
  if (!value || value.startsWith('#')) return null;
  const q = value[0];
  if (q === '"' || q === "'") {
    const rest = value.slice(1).replace(q === '"' ? /\\./g : /''/g, '');
    const end = rest.indexOf(q);
    if (end < 0) return 'a quote that never closes';
    const after = rest.slice(end + 1).trim();
    return after && !after.startsWith('#') ? 'text after a closing quote' : null;
  }
  if (q === '[' || q === '{') return null; // inline lists and maps: not used for text here
  const plain = value.replace(/\s#.*$/, '');
  return /:\s|:$/.test(plain) ? 'unquoted text with ": " in it (put it in a block: run: |)' : null;
}

/** The files and folders the build copies into the site (its `cp -r … _site/` line). */
export function sitePaths(workflow) {
  const m = /^\s*(?:run:\s*)?cp -r (.+?) _site\/?\s*$/m.exec(String(workflow || ''));
  return m ? m[1].split(/\s+/).filter(Boolean) : [];
}

/** `npm ci` (what GitHub runs) refuses when package.json and package-lock.json disagree. → a plain sentence or null */
export function lockProblem(pkg, lock) {
  const deps = (o) => JSON.stringify(Object.entries({ ...o?.dependencies, ...o?.devDependencies }).sort());
  if (!Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies }).length) return null;
  if (!lock) return 'package-lock.json is missing, and GitHub needs it: run npm install';
  return deps(pkg) === deps(lock.packages?.['']) ? null : 'package.json and package-lock.json don\'t match, and GitHub refuses that: run npm install';
}

const EXPORT_NAME = /(^|\/)shuashua-(progress|sync)[^/]*$/i;
/** Is this file somebody's saved progress (Settings → Export)? Its words, history and links must never reach the public repo. */
export const isProgressExport = (name, text = '') => EXPORT_NAME.test(name) || (/"app"\s*:\s*"shuashua"/.test(text.slice(0, 4000)) && /"state"\s*:/.test(text.slice(0, 4000)));

/** → the first progress export that is about to be sent (staged), or that the repo already has, or null. */
export async function progressExport({ root, git }) {
  const list = async (args) => (await git(args)).out.split('\0').map((s) => s.trim()).filter(Boolean);
  const tracked = (await list(['ls-files', '-z'])).find((f) => EXPORT_NAME.test(f)); // (staged files are listed here too)
  if (tracked) return tracked;
  for (const f of await list(['diff', '--cached', '--name-only', '--diff-filter=d', '-z'])) {
    if (!/\.(json|txt)$/i.test(f)) continue;
    const text = await fs.readFile(path.join(root, f), 'utf8').catch(() => '');
    if (isProgressExport(f, text)) return f;
  }
  return null;
}

/** Changes to these alone can't break a test: they are data the PC makes, and the validator checks them. */
const DATA_ONLY = /^(data\/subs\/|data\/cedict\/|audio\/x\/|data\/audio-more\.json$)/;
const firstProblem = (out, pattern) => out.split('\n').map((l) => l.trim()).filter((l) => pattern.test(l)).map((l) => l.replace(/^(✗|not ok \d+ -|✖)\s*/, '')).slice(0, 3);

/**
 * The checks GitHub's build will do, done here first. Call it with everything already added (`git add -A`): it reads
 * the folder, not the commit. → { ok, problems: [plain sentences], tests: true when only the tests failed }
 *   exec   runs a program: (cmd, args, ms) → { out, code } (swapped in tests)
 */
export async function preflight({ root, git, say = () => {}, exec = (cmd, args, ms) => run(cmd, args, ms, {}, { cwd: root }) }) {
  const no = (problem, extra = {}) => ({ ok: false, problems: [].concat(problem), ...extra });
  const read = (f) => (existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), 'utf8') : null);
  const json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };

  // 1. The build file: with a mistake in it GitHub does nothing at all, and says so only on its website.
  const yml = read(WORKFLOW);
  if (yml === null) return no(`the site's build file is missing (${WORKFLOW})`);
  const bad = workflowProblem(yml);
  if (bad) return no(`GitHub can't read the site's build file. ${WORKFLOW}, ${bad}`);
  const gone = sitePaths(yml).filter((f) => !existsSync(path.join(root, f)));
  if (gone.length) return no(`the build copies ${gone.join(', ')} into the site, but ${gone.length === 1 ? 'it isn\'t' : 'they aren\'t'} in this folder`);
  const lock = lockProblem(json('package.json'), json('package-lock.json'));
  if (lock) return no(lock);

  // 2. Nothing private.
  const mine = await progressExport({ root, git });
  if (mine) return no(`${mine} is your own learning progress, and the GitHub repo is public. Move it out of this folder${(await git(['cat-file', '-e', `HEAD:${mine}`])).code === 0 ? ` (the repo already has it: git rm --cached "${mine}" takes it out)` : ''}`);

  // 3. The content check (well under a second).
  if (existsSync(path.join(root, 'tools', 'validate-content.mjs'))) {
    const r = await exec(process.execPath, [path.join(root, 'tools', 'validate-content.mjs'), '--quiet'], 120000);
    if (r.code !== 0) return no(['the content check found a mistake (npm run validate shows all of them)', ...firstProblem(r.out, /^✗/)]);
  }

  // 4. The tests: about half a minute, so not again for a folder that already passed, or for new subtitles alone.
  if (!json('package.json')?.scripts?.test) return { ok: true, problems: [] };
  const tree = (await git(['write-tree'])).out.trim().split('\n').pop();
  const passedFile = path.join(root, '.cache', 'preflight.json');
  const passed = json('.cache/preflight.json')?.tree;
  const known = /^[0-9a-f]{40,64}$/;
  if (known.test(tree) && passed && known.test(passed)) {
    if (tree === passed) return { ok: true, problems: [], skipped: 'already checked' };
    const d = await git(['diff-tree', '-r', '--name-only', '-z', passed, tree]);
    if (d.code === 0 && d.out.split('\0').map((f) => f.trim()).filter(Boolean).every((f) => DATA_ONLY.test(f))) return { ok: true, problems: [], skipped: 'only new subtitles and recordings' };
  }
  say('Running the tests GitHub will run (about half a minute)…');
  const win = process.platform === 'win32'; // npm is npm.cmd there, which only runs through a shell
  const t = await exec(win ? 'cmd' : 'npm', [...(win ? ['/c', 'npm'] : []), 'test'], 10 * 60e3);
  if (t.code !== 0) return no(['a test failed, so GitHub would refuse to build the site', ...firstProblem(t.out, /^(not ok \d|✖)(?!.*failing tests)/)], { tests: true });
  if (known.test(tree)) {
    await fs.mkdir(path.dirname(passedFile), { recursive: true });
    await fs.writeFile(passedFile, `${JSON.stringify({ tree, at: new Date().toISOString() })}\n`);
  }
  return { ok: true, problems: [], tested: true };
}
