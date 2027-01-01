// No rebuild or fallback to branch names, PR runs or a previous green SHA.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { verifyTestedInstaller } from './release-run.mjs';
import { verifyDesktopRelease } from './desktop-release.mjs';

const workflow = '.github/workflows/desktop-build.yml';
export const branches = ['v4.5.1', 'v4.5.5', 'v4.6.0'];
export const upgrades = ['3.7.0','3.8.0','3.8.1','3.8.2','4.0.0','4.0.1','4.1.0','4.2.0','4.2.1','4.2.2','4.3.0','4.4.0','4.4.1','4.5.0'];
const requireProof = (value, label) => { if (!value) throw Error('Candidate evidence rejected: ' + label); };
const positive = value => Number.isSafeInteger(value) && value > 0;
const gitHub = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 << 20 });
const repository = 'Xlking152/RPGmap';
export const api = path => JSON.parse(gitHub('api', 'repos/' + repository + '/actions/' + path));
export const jobsFor = id => api('runs/' + id + '/jobs?filter=latest&per_page=100').jobs;

export function candidateIdentity(run, repo) {
  requireProof(repo === repository && run?.repository?.full_name === repo && run.head_repository?.full_name === repo,
    'repository');
  requireProof(positive(run.id) && positive(run.run_attempt) && run.path === workflow &&
    branches.includes(run.head_branch) && /^[a-f0-9]{40}$/.test(run.head_sha) &&
    run.status === 'completed' && (run.event === 'workflow_dispatch' ||
      (run.event === 'push' && run.head_commit?.message?.toLowerCase().includes('[stage-candidate]'))), 'workflow, event or branch');
}

export function selectCandidate(runs, commit, repo) {
  requireProof(/^[a-f0-9]{40}$/.test(commit), 'commit');
  // API lists newest first. Never look through a failed or pending candidate.
  const run = runs.find(r => branches.includes(r.head_branch) &&
    (r.event === 'workflow_dispatch' || (r.event === 'push' && r.head_commit?.message?.toLowerCase().includes('[stage-candidate]'))));
  candidateIdentity(run, repo);
  requireProof(run.head_sha === commit && run.conclusion === 'success', 'latest run not green for main SHA');
  return run;
}

// A failed-jobs rerun may contain only one upgrade job. Walk attempts back
// to the last build, never across it: a new installer invalidates all consumers.
export function effectiveJobs(run, read = attempt => api('runs/' + run.id + '/attempts/' + attempt + '/jobs?per_page=100')) {
  const selected = new Map();
  for (let attempt = run.run_attempt; attempt > 0; attempt--) {
    const page = read(attempt);
    requireProof(page.jobs.length === page.total_count, 'incomplete job list');
    const seen = new Set();
    for (const job of page.jobs) {
      requireProof(!seen.has(job.name), 'duplicate job');
      seen.add(job.name);
      if (!selected.has(job.name)) selected.set(job.name, { ...job, attempt });
    }
    if (seen.has('desktop-build')) break;
  }
  return [...selected.values()];
}

export function verifyGates(run, jobs) {
  const expected = ['desktop-build', 'backend-gates', 'windows-isolation', ...upgrades.map(v => 'Clean Windows upgrade from ' + v)];
  for (const name of expected) {
    const found = jobs.filter(job => job.name === name);
    const job = found[0];
    requireProof(found.length === 1 && job.run_id === run.id && job.head_sha === run.head_sha &&
      job.status === 'completed' && job.conclusion === 'success', name);
    if (name === 'desktop-build') {
      for (const step of ['Candidate source plan','Check release version and asset targets','Verify installed release assets', 'Install, update and launch the actual installer',
        'Test HTTP and Stdio directly from the release installer', 'Share the tested files and build evidence between jobs']) {
        requireProof(job.steps.some(s => s.name === step && s.conclusion === 'success'), step);
      }
    }
  }
}

export const sourceGroups = { unit: 'Source tests', mcp: 'MCP tests', raster: 'Vision oracle', cleanup: 'Windows cleanup' };

export function verifySourcePlan(plan, run, build) {
  requireProof(plan.head === run.head_sha && String(run.id) === plan.run && String(build.attempt) === plan.attempt, 'source run');
  requireProof(Array.isArray(plan.reuse) && plan.reuse.every(k => Object.hasOwn(sourceGroups, k)), 'source groups');
  if (plan.reuse.length) {
    requireProof(plan.full === false && positive(plan.source?.run) && positive(plan.source.job) &&
      /^[a-f0-9]{40}$/.test(plan.source.commit) && plan.source.commit !== plan.head &&
      plan.source.files.length && plan.tests.length, 'missing prior evidence');
  }
  for (const [key, name] of Object.entries(sourceGroups)) {
    const reused = plan.reuse.includes(key);
    requireProof(!reused || !plan.invalid.includes(key), 'changed input ' + key);
    const step = build.steps.filter(s => s.name === name);
    requireProof(step.length === 1 && step[0].conclusion === (reused ? 'skipped' : 'success'), name);
  }
}

export function promotionRecord(run, receipt, mcp, version, installerHash, previous) {
  requireProof(run.head_branch==='v'+version,'candidate branch/version');
  const hash = verifyTestedInstaller(mcp, receipt, version, run.head_sha);
  requireProof(hash === installerHash, 'installer bytes');
  const record = { run: run.id, attempt: run.run_attempt, source: run.head_branch, commit: run.head_sha,
    installer: hash, version, stage: receipt.build.stage.installManifestSha256 };
  if (previous) deepStrictEqual(record, previous, 'Candidate changed since main verification');
  return record;
}

if (import.meta.main) {
  const preflight = process.argv[2] === 'preflight';
  const git = (...args) => execFileSync('git', args, { encoding:'utf8' }).trim();
  const commit = preflight ? git('rev-parse', 'HEAD') : process.env.GITHUB_SHA;
  const repo = preflight ? repository : process.env.GITHUB_REPOSITORY;
  const ref = process.env.GITHUB_REF;
  const json = file => JSON.parse(readFileSync(file, 'utf8'));
  const mode = process.argv[2];
  requireProof(preflight || (ref === 'refs/heads/main' && ['main', 'publish'].includes(mode)), 'main only');
  const version = json('package.json').version;
  const response = api('workflows/desktop-build.yml/runs?head_sha=' + commit + '&per_page=100');
  const run = selectCandidate(response.workflow_runs, commit, repo);
  requireProof(run.head_branch==='v'+version,'release branch/version');
  const jobs = effectiveJobs(run);
  verifyGates(run, jobs);
  const buildAttempt = jobs.find(j => j.name === 'desktop-build').attempt;
  const impact = 'RPGmap-impact-' + run.id + '-' + buildAttempt;
  if (preflight) {
    const remote = git('remote', 'get-url', 'origin');
    requireProof(/^(https:\/\/github\.com\/|git@github\.com:)Xlking152\/RPGmap(?:\.git)?$/i.test(remote), 'origin');
    const remoteHead = name => git('ls-remote', '--exit-code', 'origin', 'refs/heads/' + name).split(/\s/)[0];
    requireProof(!git('status', '--porcelain') && remoteHead(run.head_branch) === commit, 'clean branch tip');
    const main = remoteHead('main');
    git('merge-base', '--is-ancestor', main, commit);
    const { artifacts } = api('runs/' + run.id + '/artifacts?per_page=100');
    for (const name of [impact, 'RPGmap-assets-' + commit, 'RPGmap-desktop-' + commit, 'RPGmap-mcp-' + commit]) {
      requireProof(artifacts.filter(a => a.name === name && !a.expired && a.size_in_bytes > 0).length === 1, name);
    }
    // Download only the two small records before fast-forward. Main/publish
    // additionally bind both to the frozen installer and stage bytes.
    const {mkdtempSync,rmSync} = await import('node:fs');
    const {tmpdir} = await import('node:os');
    const {join} = await import('node:path');
    const {verifyAssetProof} = await import('./release-assets.mjs');
    const dir = mkdtempSync(join(tmpdir(),'rpgmap-asset-proof-'));
    try {
      for (const name of ['assets','mcp']) {
        gitHub('run','download',String(run.id),'--repo',repo,'--name','RPGmap-'+name+'-'+commit,'--dir',join(dir,name));
      }
      const proof = json(join(dir,'assets','release-assets.json'));
      const mcp = json(join(dir,'mcp','release.json'));
      requireProof(mcp.passed === true && mcp.commit === commit && mcp.version === version &&
        /^[a-f0-9]{64}$/.test(proof.stage),'asset and MCP candidate');
      verifyAssetProof(proof,{version,commit,stage:proof.stage,installer:mcp.installer.sha256,
        run:String(run.id),attempt:String(buildAttempt)});
    } finally {
      rmSync(dir,{recursive:true,force:true});
    }
    console.log(JSON.stringify({ main, commit, run: run.id, fastForward: true, changed: false }));
    process.exit(0);
  }
  gitHub('run', 'download', String(run.id), '--repo', repo, '--name', impact, '--dir', 'source-proof');
  const plan = json('source-proof/impact.json');
  verifySourcePlan(plan, run, jobs.find(j => j.name === 'desktop-build'));
  const previous = mode === 'publish' ? json('main-proof/promotion.json') : null;
  if (mode === 'publish') requireProof(previous?.run === run.id && previous.attempt === run.run_attempt, 'run/attempt');
  for (const [name, dir] of [['desktop','release-files'],['mcp','report'],['assets','asset-proof']]) {
    gitHub('run', 'download', String(run.id), '--repo', repo, '--name', 'RPGmap-' + name + '-' + commit, '--dir', dir);
  }
  const receipt = 'release-files/frozen/evidence/desktop-release-receipt.json';
  const verified = await verifyDesktopRelease({ version, commit, receipt,
    directory: 'release-files/frozen/delivery', stage: 'release-files/desktop-stage' });
  const record = promotionRecord(run, json(receipt), json('report/release.json'), version, verified.files['RPGmap-Setup-' + version + '.exe'].sha256, previous);
  const {verifyAssetProof} = await import('./release-assets.mjs');
  verifyAssetProof(json('asset-proof/release-assets.json'), {...record,run:String(run.id),attempt:String(buildAttempt)});
  const latest = api('runs/' + run.id);
  candidateIdentity(latest, repo);
  requireProof(latest.run_attempt === run.run_attempt && latest.conclusion === 'success', 'concurrent rerun');
  if (mode === 'main') writeFileSync('promotion.json', JSON.stringify(record, null, 2));
  console.log(JSON.stringify(record));
}
