// Is it really on the site? A push only hands the files to GitHub, which then has to build the site; when that build
// fails, the phone quietly stays on the old version. So after sending, ask the site itself: every build writes
// build.json next to index.html with the commit it was made from (tools/stamp.mjs). When it doesn't show up, GitHub's
// public list of builds says which step went wrong. No sign-in and no `gh` needed.

const nap = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); };
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', done);
});

const API = 'https://api.github.com';

/**
 * Wait until the site has this commit (or a newer one that contains it), or until its build has failed.
 *   site, owner, name   from gitInfo()          sha      the commit that was pushed
 *   git                 async (args) → { out, code }: to see whether a newer commit contains ours
 *   onStep(text)        something changed worth saying          signal   stop waiting (Ctrl+C)
 * → { live: true, secs }
 *   { live: false, failed: true, why, url }   the build failed: `why` names the step in plain words
 *   { live: false, why, url }                 not confirmed in time (it may still be on its way)
 *   { live: false, stopped: true, url }       the signal said stop
 */
export async function confirmLive({
  site, owner, name, sha, git = null, onStep = () => {}, signal = null, timeoutMs = 5 * 60e3,
  firstWaitMs = 20e3, siteEveryMs = 5e3, apiEveryMs = 15e3,
  fetch: get = globalThis.fetch, now = Date.now, sleep = nap,
}) {
  const url = `https://github.com/${owner}/${name}/actions`;
  const t0 = now();
  const fetched = new Set(); // commits we have already asked GitHub for, to compare with
  const answers = new Map();

  /** Does the commit the site was built from contain ours? (A build of ours can be replaced by a newer push.) */
  async function contains(theirs) {
    if (!/^[0-9a-f]{40}$/.test(theirs || '')) return false;
    if (theirs === sha) return true;
    if (!git) return false;
    if (answers.has(theirs)) return answers.get(theirs);
    const known = async () => (await git(['cat-file', '-e', `${theirs}^{commit}`])).code === 0;
    if (!(await known())) {
      if (fetched.has(theirs)) return false;
      fetched.add(theirs);
      await git(['fetch', '-q', 'origin']);
      if (!(await known())) return false;
    }
    const yes = (await git(['merge-base', '--is-ancestor', sha, theirs])).code === 0;
    answers.set(theirs, yes);
    return yes;
  }

  async function siteHasIt() {
    try {
      const r = await get(`${site}build.json?t=${now()}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok) return false; // 404: a site from before build.json, or none yet
      const b = await r.json();
      return (await contains(b.sha)) || (await contains(b.from));
    } catch { return false; }
  }

  let api = true; // GitHub's list of builds allows 60 questions an hour without a sign-in: when it says no, do without
  let failedRun = null; // a failure counts when it is still the latest news the next time we ask
  let said = '';
  const ask = async (address) => {
    try {
      const r = await get(address, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'shuashua' }, signal: AbortSignal.timeout(8000) });
      if (r.status === 403 || r.status === 429) api = false;
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  /** → a failure to report, or null (still going, fine, or can't tell). */
  async function buildFailed() {
    const list = (await ask(`${API}/repos/${owner}/${name}/actions/runs?head_sha=${sha}&per_page=20`))?.workflow_runs;
    if (!list?.length) return null;
    const [run] = [...list].sort((a, b) => (b.run_number || 0) - (a.run_number || 0) || String(b.created_at).localeCompare(String(a.created_at)));
    if (run.status !== 'completed') {
      const step = run.status === 'in_progress' ? 'GitHub is building the site…' : 'waiting for GitHub to start the build…';
      if (step !== said) { said = step; onStep(step); }
      failedRun = null;
      return null;
    }
    if (!['failure', 'startup_failure', 'timed_out', 'action_required'].includes(run.conclusion)) { failedRun = null; return null; } // success (the site follows in a moment), or cancelled because a newer one took over
    if (failedRun !== run.id) { failedRun = run.id; return null; } // a second build may start right after (the first time Pages is switched on)
    const jobs = run.conclusion === 'startup_failure' ? [] : (await ask(run.jobs_url || `${API}/repos/${owner}/${name}/actions/runs/${run.id}/jobs`))?.jobs;
    if (!jobs) return { why: 'the build failed', url: run.html_url || url };
    if (!jobs.length) return { why: 'GitHub can\'t read the build file (.github/workflows/deploy.yml)', url: run.html_url || url };
    const job = jobs.find((j) => j.conclusion && !['success', 'skipped'].includes(j.conclusion)) || jobs[0];
    const step = job.steps?.find((s) => s.conclusion && !['success', 'skipped'].includes(s.conclusion));
    return { why: step ? `the step "${step.name}" failed` : `the part "${job.name}" failed`, url: job.html_url || run.html_url || url };
  }

  let askedApi = -Infinity;
  for (let first = true; ; first = false) {
    if (signal?.aborted) return { live: false, stopped: true, url };
    if (await siteHasIt()) return { live: true, secs: Math.round((now() - t0) / 1000) };
    if (!first && api && now() - askedApi >= apiEveryMs) {
      askedApi = now();
      const bad = await buildFailed();
      if (bad) return { live: false, failed: true, ...bad };
    }
    if (now() - t0 >= timeoutMs) return { live: false, why: `not confirmed yet: the site still showed its old version after ${Math.round(timeoutMs / 60e3)} minutes`, url };
    await sleep(first ? firstWaitMs : siteEveryMs, signal); // nothing is ever built in the first seconds
  }
}
