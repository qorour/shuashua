// Tests for the checks that run on this PC before anything is sent to GitHub (tools/preflight.mjs).
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { workflowProblem, sitePaths, lockProblem, isProgressExport, preflight } from '../preflight.mjs';

const REAL = fs.readFileSync(new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8');

test('workflow file: the real one is readable by GitHub', () => {
  assert.equal(workflowProblem(REAL), null);
});

test('workflow file: the mistake that stopped every build on 26 December is caught, with its line', () => {
  const broken = REAL.replace(/ {8}run: \|\n {10}node tools\/refresh-youtube\.mjs[^\n]*\n/, '        run: node tools/refresh-youtube.mjs || echo "::warning::Refresh failed: keeping the existing library"\n');
  assert.notEqual(broken, REAL, 'the sample still matches the real file');
  assert.match(workflowProblem(broken), /line \d+: unquoted text with ": " in it/);
});

test('workflow file: other mistakes that make it unreadable, and things that are fine', () => {
  const wrap = (body) => `on:\n  push:\njobs:\n  build:\n    steps:\n${body}\n`;
  assert.equal(workflowProblem(wrap('      - name: "Build: the site"\n        run: npm test # all of them')), null, 'quoted text may hold ": "; a comment may follow');
  assert.equal(workflowProblem(wrap('      - run: |\n          echo "a: b"\n\n          echo c: d\n      - uses: a/b@v1')), null, 'anything goes inside a block');
  assert.equal(workflowProblem(wrap('      - run: curl https://example.com/x:8080')), null, 'a colon with no space after it is fine');
  assert.match(workflowProblem(wrap('      - name: "Build')), /a quote that never closes/);
  assert.match(workflowProblem(wrap('\t- name: x')), /tab/);
  assert.match(workflowProblem(wrap('      - name: x\n        just some words')), /expected "name: value"/);
  assert.match(workflowProblem('on:\n  push:\n'), /no "jobs:" section/);
  assert.match(workflowProblem(''), /no "on:" section/);
});

// ── the whole check, on a throw-away project ────────────────────────────────
const WORKFLOW_OK = 'on:\n  push:\njobs:\n  build:\n    steps:\n      - run: |\n          mkdir -p _site\n          cp -r index.html js data _site/\n';
const EXPORT = JSON.stringify({ app: 'shuashua', exportedAt: '2026-12-26T00:00:00Z', state: { words: { 学习: { s: 1 } } } }, null, 1);
function project(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shuashua-preflight-'));
  const git = (args) => { const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }); return Promise.resolve({ out: `${r.stdout}${r.stderr}`, code: r.status }); };
  const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  for (const [f, text] of Object.entries({ 'index.html': '<h1>x</h1>', 'js/a.js': '1', 'data/x.json': '{}', '.gitignore': '.cache/\n', '.github/workflows/deploy.yml': WORKFLOW_OK, 'package.json': '{"scripts":{"test":"true"}}', ...files })) write(f, text);
  spawnSync('git', ['init', '-q', root]);
  const ran = [];
  const answers = { npm: { code: 0, out: '' }, validate: { code: 0, out: '' } };
  const exec = async (cmd, args) => { const what = args.some((a) => /validate-content/.test(a)) ? 'validate' : 'npm'; ran.push(what); return answers[what]; };
  return { root, git, write, ran, answers, check: async () => { await git(['add', '-A']); return preflight({ root, git, exec }); }, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('the small checks: what the build copies, package-lock, whose file is this', () => {
  assert.deepEqual(sitePaths(REAL), ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'data', 'icons', 'audio']);
  for (const f of sitePaths(REAL)) assert.ok(fs.existsSync(new URL(`../../${f}`, import.meta.url)), `the build copies ${f}, which is not there`);
  const json = (f) => JSON.parse(fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'));
  assert.equal(lockProblem(json('package.json'), json('package-lock.json')), null);
  assert.match(lockProblem({ devDependencies: { a: '2.0.0' } }, { packages: { '': { devDependencies: { a: '1.0.0' } } } }), /don't match.*npm install/);
  assert.match(lockProblem({ devDependencies: { a: '1.0.0' } }, null), /missing/);
  assert.equal(lockProblem({}, null), null, 'nothing to install, nothing to lock');
  assert.ok(isProgressExport('shuashua-progress-2026-12-26 (1).json') && isProgressExport('notes/backup.json', EXPORT), 'by its name, or by what is in it');
  assert.ok(!isProgressExport('data/youtube.json', '{"updated":"x","videos":[]}') && !isProgressExport('js/store.js', ''));
});

test('preflight: a project in order passes, and its tests are not run again for the same files or for new subtitles alone', async () => {
  const p = project({ 'tools/validate-content.mjs': '' });
  try {
    const first = await p.check();
    assert.deepEqual([first.ok, first.tested], [true, true]);
    assert.deepEqual(p.ran, ['validate', 'npm']);
    assert.equal((await p.check()).skipped, 'already checked');
    p.write('data/subs/AAAAAAAAAAA.json', '{}');
    p.write('audio/x/abc.mp3', 'x');
    assert.match((await p.check()).skipped, /only new subtitles/);
    assert.deepEqual(p.ran, ['validate', 'npm', 'validate', 'validate'], 'the quick content check runs every time');
    p.write('js/a.js', '2');
    assert.equal((await p.check()).tested, true, 'changed code is tested');
    p.write('js/a.js', '1');
    p.answers.npm = { code: 1, out: '# Subtest: x\n    not ok 3 - the feed starts with a video\nnot ok 1 - feed.test.mjs' };
    const bad = await p.check();
    assert.deepEqual([bad.ok, bad.tests], [false, true]);
    assert.match(bad.problems[0], /a test failed/);
    assert.equal(bad.problems[1], 'the feed starts with a video', 'and says which');
    p.answers.npm = { code: 0, out: '' };
    assert.equal((await p.check()).tested, true, 'a failure is not remembered as a pass');
  } finally { p.done(); }
});

test('preflight: the build file, missing files, broken content and private progress all stop it before the tests', async () => {
  const cases = [
    [{ '.github/workflows/deploy.yml': WORKFLOW_OK.replace('- run: |', '- run: echo "failed: x"') }, /can't read the site's build file.*line 6/],
    [{ '.github/workflows/deploy.yml': WORKFLOW_OK.replace('index.html js', 'index.html icons js') }, /copies icons into the site, but it isn't/],
    [{ 'package.json': '{"scripts":{"test":"true"},"devDependencies":{"a":"1.0.0"}}' }, /package-lock\.json is missing/],
    [{ 'shuashua-progress-2026-12-26.json': EXPORT }, /shuashua-progress-2026-12-26\.json is your own learning progress.*public/],
    [{ 'old/backup.json': EXPORT }, /old\/backup\.json is your own learning progress/],
  ];
  for (const [files, said] of cases) {
    const p = project(files);
    try {
      const r = await p.check();
      assert.equal(r.ok, false, String(said));
      assert.match(r.problems[0], said);
      assert.deepEqual(p.ran, [], 'found out at once');
      assert.ok(!r.tests, 'no "send it anyway" for these');
    } finally { p.done(); }
  }
  const p = project({ 'tools/validate-content.mjs': '' });
  p.answers.validate = { code: 1, out: '✗ subs/AAAAAAAAAAA.json: cue 3 runs backwards\n1 error' };
  try {
    const r = await p.check();
    assert.match(r.problems.join('\n'), /content check found a mistake[\s\S]*cue 3 runs backwards/);
    assert.deepEqual(p.ran, ['validate']);
  } finally { p.done(); }
});
