// Classification only subtracts known independent work. Unknown paths, missing
// history, shared contracts and deleted files all go through the full suite.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { candidateIdentity, jobsFor, api, sourceGroups as groups } from './ci-promotion.mjs';

const sha = /^[0-9a-f]{40}$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 << 20 }).trimEnd();

export function changed(base, head) {
  if (!sha.test(base) || !sha.test(head) || base === head || /^0+$/.test(base)) return [];
  git('merge-base', '--is-ancestor', base, head);
  // Deletions, renames and type changes must not silently lose tests.
  if (git('diff', '--no-renames', '--diff-filter=DTUXB', '--name-only', base, head)) return [];
  return git('diff', '--no-renames', '--name-only', '-z', base, head).split('\0').filter(Boolean);
}

export function impact(files) {
  const full = { full: true, build: true, mcp: true, tests: [], invalid: Object.keys(groups) };
  if (!files.length || files.length > 100) return full;
  const tests = new Set(['release-workflow.test.js', 'ci-policy.test.js']);
  const invalid = new Set();
  let build = false;
  for (const file of files) {
    if (/^(README|AGENTS|CHANGELOG|RELEASE-NOTES-v[\d.]+|文档\/[^/]+)\.md$/.test(file)) continue;
    if (file === 'src/ui/design-tokens.css') return full;
    if (/^tests\/[^/]+\.test\.js$/.test(file)) {
      tests.add(file.slice(6));
      continue;
    }
    if (/^mcp\/tests\/[^/]+\.test\.mjs$/.test(file)) { invalid.add('mcp'); continue; }
    let related;
    if (/^scripts\/(lan-performance-benchmark|lan-benchmark-support|performance-benchmark)\.mjs$/.test(file)) {
      related = /benchmark|movement|lan-|performance|release-workflow/;
    } else if (/^scripts\/desktop-(?:editor|player-browser|slab-drop|affiliation)-audit\.mjs$/.test(file)) {
      related = /desktop|p8-|browser|release-workflow/;
    } else if (/^src\/ui\/(?:combat-hud(?:-resources)?|icon-(?:picker|catalog|badge)|inspector-desk|rule-card-dialog|sidebar-navigation|dice-tray|floor-strip|vision-panel|affiliations-panel)\.js$/.test(file)
      || /^src\/(?:ui|styles)\/[^/]+\.css$/.test(file)) {
      related = /ui-|shell|browser|desktop|sheet|style|icon|vision|affiliation|combat|battle|rule|spell|dice|floor|hud/;
      build = true;
      invalid.add('unit');
    } else if (/^src\/movement\/(?:ghost(?:-renderer)?|route-inspector)\.js$/.test(file)) {
      related = /movement|token|drag|vision|route|path|battle|desktop/;
      build = true;
      invalid.add('unit');
    } else if (/^mcp\/src\/(?:stdio|tool-profiles)\.mjs$/.test(file)) {
      related = /mcp|desktop|stdio|tool-profile/;
      invalid.add('mcp');
      invalid.add('unit');
    } else return full;
    for (const name of readdirSync('tests')) if (name.endsWith('.test.js') && related.test(name)) tests.add(name);
  }
  return { full: false, build, mcp: invalid.has('mcp'), tests: [...tests].sort(), invalid: [...invalid] };
}

export function inherit(run, jobs, files, branch, repo, now = Date.now()) {
  candidateIdentity(run, repo);
  const age = now - Date.parse(run.created_at);
  if (run.head_branch !== branch || run.conclusion !== 'failure' || run.run_attempt !== 1 ||
      !(age >= 0 && age < 7 * 86400000)) throw Error('Invalid repair baseline');
  const source = jobs.filter(j => j.name === 'desktop-build');
  if (source.length !== 1 || source[0].run_id !== run.id || source[0].head_sha !== run.head_sha ||
      source[0].status !== 'completed') throw Error('Missing original job');
  const result = impact(files);
  const passed = name => {
    const steps = source[0].steps.filter(s => s.name === name);
    return steps.length === 1 && steps[0].conclusion === 'success';
  };
  // Only first-hand successful steps count. Skipped/inherited steps never chain.
  if (!passed('Candidate source plan')) throw Error('Missing candidate authorization');
  const reuse = Object.keys(groups).filter(key => !result.invalid.includes(key) && passed(groups[key]));
  return { ...result, reuse, source: { run: run.id, job: source[0].id, commit: run.head_sha, files } };
}

function related(names) {
  if (!names.length) throw Error('Missing affected tests');
  const files = names.map(name => 'tests/' + name);
  if (!files.every(file => existsSync(file) && /^tests\/[^/]+\.test\.js$/.test(file))) throw Error('Invalid test selection');
  execFileSync(process.execPath, ['--test', '--test-concurrency=4', ...files], { stdio: 'inherit' });
}

if (import.meta.main) {
  const env = process.env;
  const head = env.GITHUB_SHA;
  const daily = process.argv[2] === 'daily';
  let plan = { ...impact([]), reuse: [] };
  try {
    if (daily) plan = { ...impact(changed(env.BASE_SHA, head)), reuse: [] };
    else if (env.REPAIR_RUN) {
      if (!/^[1-9]\d*$/.test(env.REPAIR_RUN)) throw Error('Invalid run ID');
      const run = api('runs/' + env.REPAIR_RUN);
      if (String(run.id) !== env.REPAIR_RUN || !sha.test(run.head_sha)) throw Error('Run mismatch');
      plan = inherit(run, jobsFor(run.id), changed(run.head_sha, head), env.GITHUB_REF_NAME, env.GITHUB_REPOSITORY);
    }
  } catch (error) { console.warn('::warning::Full checks required. ' + error.message.split('\n')[0]); }
  const record = { head, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, ...plan };
  console.log(JSON.stringify(record));
  mkdirSync('artifact', { recursive: true });
  writeFileSync('artifact/impact.json', JSON.stringify(record, null, 2));
  appendFileSync(env.GITHUB_STEP_SUMMARY, '### ' + (daily ? 'Development' : 'Candidate') +
    '\n\nFull source regression: ' + plan.full + '\n\nInherited: ' + (plan.reuse.join(', ') || 'none') +
    (plan.source ? ' from run ' + plan.source.run + ', job ' + plan.source.job + ', SHA ' + plan.source.commit : '') + '\n');
  for (const key of Object.keys(groups)) appendFileSync(env.GITHUB_OUTPUT, key + '=' + !plan.reuse.includes(key) + '\n');
  if (daily) {
    appendFileSync(env.GITHUB_OUTPUT, 'full=' + plan.full + '\nbuild=' + plan.build + '\ncheck_mcp=' + plan.mcp + '\n');
    if (!plan.full) related(plan.tests);
  } else if (plan.reuse.includes('unit')) related(plan.tests);
}
