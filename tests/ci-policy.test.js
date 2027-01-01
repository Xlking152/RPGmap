import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changed, impact, inherit } from '../scripts/ci-impact.mjs';
import { selectCandidate, verifyGates, promotionRecord, effectiveJobs, verifySourcePlan } from '../scripts/ci-promotion.mjs';
import { desktopConfig } from '../scripts/build-windows-desktop.mjs';
import { resolveDesktopPaths } from '../desktop/runtime-paths.cjs';
import path from 'node:path';
import os from 'node:os';

const repo = 'Xlking152/RPGmap', commit = 'a'.repeat(40), hash = 'c'.repeat(64);
const branch = 'v4.5.5', version = '4.5.5';
const run = { id: 38, run_attempt: 1, repository: { full_name: repo }, head_repository: { full_name: repo },
  path: '.github/workflows/desktop-build.yml', event: 'workflow_dispatch', status: 'completed',
  conclusion: 'success', head_branch: branch, head_sha: commit, created_at: new Date().toISOString() };
const steps = ['Candidate source plan','Check release version and asset targets','Verify installed release assets','Source tests','MCP tests','Windows cleanup','Vision oracle',
  'Install, update and launch the actual installer','Test HTTP and Stdio directly from the release installer',
  'Share the tested files and build evidence between jobs'].map(name => ({ name, conclusion: 'success' }));
const job = { id: 100, name: 'desktop-build', steps, status: 'completed', conclusion: 'success', head_sha: commit, run_id: run.id };

test('independent installed identity, recovery, configuration, discovery and application paths', () => {
  const stable = desktopConfig(false), dev = desktopConfig(true);
  for (const k of ['appId','productName','executableName']) assert.notEqual(dev[k], stable[k]);
  assert.notEqual(dev.nsis.guid, stable.nsis.guid);
  assert.equal(dev.nsis.allowToChangeInstallationDirectory,false);
  assert.equal(dev.nsis.runAfterFinish,false);
  assert.equal(dev.nsis.include,'desktop/development.nsh');
  assert.match(readFileSync(dev.nsis.include,'utf8'), /Programs\\RPGmapDev/);
  const browser = readFileSync('scripts/desktop-browser-smoke.mjs', 'utf8');
  assert.match(browser, /__foregroundLost === false && document.hasFocus\(\) && document.visibilityState === 'visible'/);
  const env = { LOCALAPPDATA: os.tmpdir(), NODE_ENV: 'test', RPGMAP_PORT: '30000',
    RPGMAP_DATA_DIR: path.join(os.tmpdir(),'RPGmap/UserData'), RPGMAP_DISCOVERY_DIR: path.join(os.tmpdir(),'RPGmap') };
  const options = { env, packaged: true, resourcesPath: path.join(os.tmpdir(),'app/resources') };
  const profile = resolveDesktopPaths({ ...options, development: true });
  for (const key of ['dataRoot','configurationDir','discoveryDir','logsDir']) {
    assert.ok(profile[key].startsWith(path.join(os.tmpdir(),'RPGmapDev') + path.sep));
    assert.notEqual(profile[key],resolveDesktopPaths(options)[key]);
  }
});

test('daily selection includes related tests, broadens on core, ambiguous and missing changes', () => {
  const small = impact(['scripts/lan-performance-benchmark.mjs']);
  assert.ok(!small.full && small.tests.includes('lan-benchmark-conflict-retry.test.js'));
  assert.ok(impact(['tests/desktop-v3.test.js']).tests.includes('desktop-v3.test.js'));
  assert.ok(impact(['src/ui/combat-hud.css']).build);
  assert.ok(impact(['mcp/src/stdio.mjs']).mcp);
  for (const file of ['package-lock.json','src/world/operations.js','desktop/main.cjs',
    'deployment/local-server/server.mjs','.github/workflows/desktop-build.yml','future-module.ts']) {
    assert.ok(impact(['README.md',file]).full);
  }
  assert.ok(impact(changed('0'.repeat(40), commit)).full);
});

test('repair inherits only successful independent first-hand steps, records source and rejects stale proofs', () => {
  const failed = { ...run, conclusion: 'failure' };
  const fix = (files, base = failed, source = job) => inherit(base, [source], files, branch, repo);
  const files = ['scripts/lan-performance-benchmark.mjs'];
  const plan = fix(files);
  assert.deepEqual(plan.source, { run: run.id, job: job.id, commit, files });
  assert.ok(plan.reuse.includes('unit') && plan.tests.includes('release-workflow.test.js'));
  assert.deepEqual(fix(['package.json']).reuse, []);
  for (const conclusion of ['failure','skipped','cancelled',null]) {
    const source = { ...job, steps: steps.map(s => s.name === 'Source tests' ? { ...s, conclusion } : s) };
    assert.ok(!fix(files, failed, source).reuse.includes('unit'));
  }
  for (const change of [{ created_at:'2000-01-01' },{ run_attempt:2 },{ head_branch:'v4.6.0' },
    { event:'pull_request' },{ conclusion:'cancelled' },{ head_repository:{full_name:'fork/RPGmap'} }]) {
    assert.throws(() => fix(files,{...failed,...change}));
  }
  assert.throws(() => fix(files,failed,{...job,head_sha:'b'.repeat(40)}));
});

test('only the newest matching trusted full candidate can be promoted, including explicit bootstrap push', () => {
  assert.equal(selectCandidate([run], commit, repo),run);
  const push = { ...run, event:'push', head_commit:{message:'[stage-candidate]'} };
  assert.equal(selectCandidate([push],commit,repo),push);
  for (const change of [{event:'push'}, {event:'pull_request'}, {head_branch:'main'}, {head_sha:'b'.repeat(40)},
    {id:0},{path:'other.yml'},{repository:{full_name:'other'}},{status:'queued'},{conclusion:'failure'}]) {
    assert.throws(() => selectCandidate([{...run,...change}],commit,repo));
  }
  assert.throws(() => selectCandidate([{ ...run, conclusion:'failure' },run],commit,repo));
  const versions = [...readFileSync('.github/workflows/desktop-build.yml','utf8').matchAll(/- previous: '([\d.]+)'/g)];
  const jobs = ['desktop-build','windows-isolation','backend-gates',...versions.map(([,v])=>'Clean Windows upgrade from '+v)]
    .map(name => ({ ...job,name }));
  verifyGates(run,jobs);
  for (const name of ['Check release version and asset targets','Verify installed release assets']) {
    const skipped = steps.map(step => step.name === name ? {...step,conclusion:'skipped'} : step);
    assert.throws(() => verifyGates(run,[{...job,steps:skipped},...jobs.slice(1)]));
  }
  for (const drop of jobs) assert.throws(() => verifyGates(run,jobs.filter(j=>j!==drop)));
  assert.throws(() => verifyGates(run,[{ ...job,steps:[] },...jobs.slice(1)]));
  assert.throws(() => verifyGates(run,[{ ...job,conclusion:'skipped' },...jobs.slice(1)]));
});

test('changing commit, installer, MCP proof, candidate attempt or main record invalidates promotion', () => {
  const installer = { file:'RPGmap-Setup-4.5.5.exe', sha256:hash, bytes:123 };
  const receipt = { sourceCommit:commit, sourceDirty:false, version, build:{ installer, stage:{ installManifestSha256:hash } } };
  const report = { version, mode:'release', commit, passed:true, dirty:false, missing:[], steps:[{passed:true}], installer:{...installer,commit} };
  const record = promotionRecord(run,receipt,report,version,hash);
  assert.deepEqual(promotionRecord(run,receipt,report,version,hash,record),record);
  for (const change of [{run_attempt:2},{id:100},{head_sha:'b'.repeat(40)}])
    assert.throws(() => promotionRecord({...run,...change},receipt,report,version,hash,record));
  assert.throws(() => promotionRecord(run,receipt,report,version,'d'.repeat(64),record));
  assert.throws(() => promotionRecord(run,receipt,{...report,missing:['move']},version,hash,record));
  assert.throws(() => promotionRecord(run,receipt,report,version,hash,{...record,stage:'d'.repeat(64)}));
});

test('partial reruns can recover prior jobs only after the most recent build', () => {
  const current = { ...run, run_attempt: 2 };
  const backend = { ...job, name: 'backend-gates' };
  const read = n => n === 2 ? { jobs: [backend], total_count: 1 }
    : { jobs: [job, { ...backend, conclusion: 'failure' }], total_count: 2 };
  assert.deepEqual(effectiveJobs(current, read).map(j => [j.name,j.attempt]),
    [['backend-gates',2],['desktop-build',1]]);
  assert.deepEqual(effectiveJobs(current, () => ({ jobs: [job], total_count: 1 })).map(j => j.attempt), [2]);
  assert.throws(() => effectiveJobs(current, () => ({ jobs: [], total_count: 2 })));
});

test('main rejects undocumented skips, stale attempt, an invalidated group or missing provenance', () => {
  const build = { ...job, attempt: 1 };
  const plan = { head: commit, run: String(run.id), attempt: '1', reuse: [], full: true };
  verifySourcePlan(plan,run,build);
  const skipped = { ...build, steps: steps.map(s => s.name === 'Source tests' ? {...s,conclusion:'skipped'} : s) };
  assert.throws(() => verifySourcePlan(plan,run,skipped));
  const retry = {...plan, full:false, reuse:['unit'], invalid:[], tests:['ci-policy.test.js'],
    source:{commit:'b'.repeat(40),run:11,job:20,files:['README.md']}};
  verifySourcePlan(retry,run,skipped);
  for (const change of [{attempt:'2'}, {invalid:['unit']}, {source:null}, {full:true}, {reuse:['unknown']}])
    assert.throws(() => verifySourcePlan({...retry,...change},run,skipped));
});
