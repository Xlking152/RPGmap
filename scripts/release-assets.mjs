// Independent of the exporter. Inspect only the candidate's installed files,
// never user saves, local art drafts or "latest" output directories.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { checkIcons } from './release-icon-check.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const ids = ['ancient-ruins-camp','cave-entrance-dungeon','forest-ambush-bridge','frontier-tavern-inn',
  'harbor-warehouse','m7-layout-capital','mountain-pass-fort','underground-temple'];
const project = resolve(import.meta.dirname, '..');
const output = 'artifact/release-assets.json';
const smokePath = 'artifact/desktop-smoke/evidence/desktop-smoke.json';
const setEqual = (actual, expected, label) => assert.deepEqual([...actual].sort(), [...expected].sort(), label);

export function checkTargets(targets, registry) {
  setEqual(targets.map(([id]) => id), ids, 'Expected seven scenes and the continuous city');
  setEqual(registry.map(m => m.id), ids, 'Wrong default maps, even if the count is eight');
  for (const [id, version,, fingerprint] of targets) {
    const record = registry.find(m => m.id === id);
    assert.equal(record.version, version, id + ' edition');
    assert.equal(record.fingerprint, fingerprint, id + ' fingerprint');
    assert.equal(record.filename, id + '-' + version + '.rpgmap', id + ' archive');
  }
}

function previousTag(tags,version) {
  const order = (a,b) => a.localeCompare(b, 'en', { numeric:true });
  return tags.filter(t => /^v\d+\.\d+\.\d+$/.test(t) && order(t,'v'+version)<0).sort(order).at(-1);
}

export function checkRoutes({version, lock, workflow, branches, upgrades, tags}) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.version, version, 'package-lock version');
  assert.equal(lock.packages[''].version, version, 'root package-lock version');
  const branch = 'v' + version;
  const push = workflow.match(/\n  push:\s*branches: \[([^\]]+)\]/)?.[1]?.split(/,\s*/);
  assert.ok(branches.includes(branch) && push?.includes(branch) &&
    workflow.split('\n  desktop-build:')[1]?.includes("github.ref == 'refs/heads/" + branch + "'"),
    'Missing current release branch in workflow or promotion policy: ' + branch);
  const matrix = [...workflow.matchAll(/- previous: '([\d.]+)'/g)].map(m => m[1]);
  setEqual(matrix, upgrades, 'Update the upgrade matrix and promotion checks together');
  const prior = previousTag(tags,version);
  assert.ok(prior && matrix.includes(prior.slice(1)), 'Missing previous stable upgrade case: ' + (prior || 'fetch tags'));
  return prior;
}

// A layout slot may legally keep an old filename while receiving new bytes.
export function checkMap({spec, pack, target, library, refs, issue}) {
  const [id, version,, fingerprint] = target;
  assert.equal(spec.id, id);
  assert.equal(spec.edition, version, id + ' studio edition');
  assert.equal(pack.manifest.id, id);
  assert.equal(pack.manifest.version, version);
  assert.equal(pack.fingerprint, fingerprint, id + ' actual content');
  const assets = new Map(pack.manifest.files.filter(x => x.path.startsWith('assets/')).map(x => [x.path,x.sha256]));
  const paths = new Set((JSON.stringify(pack.data) + '\n' + pack.svg).match(/assets\/[\w./-]+/g) || []);
  let replaced = 0;
  for (const [path, original] of Object.entries(spec.bindings)) {
    const key = spec.slots?.[original] ?? original;
    const digest = library.get(key);
    if (!digest) { issue('error','unknown-material',id + '/' + key); continue; }
    const name = path.replace(/img-[a-f0-9]{64}\./, 'img-' + digest + '.');
    if (key !== original) replaced++;
    // The linked tavern hearth removes the old decorative campfire. Require
    // both states in the actual scene and check their screenshots below.
    if (id === 'frontier-tavern-inn' && original === 'L4-05G' && key === 'kit-campfire' &&
        name === 'assets/l4_05g_stone_campfire.webp' && !assets.has(name) && !paths.has(name)) {
      const cold = 'assets/img-ccb54f42b153545d4228ee6e4e5acc2d740a62ac03da6bb18111809880275dca.webp';
      const lit = 'assets/l4_tavern_hearth_stone.webp';
      assert.ok(paths.has(cold) && paths.has(lit) && assets.has(cold) && assets.has(lit) &&
        !pack.svg.includes('decor-hearth-fire'), 'Incomplete linked hearth replacement');
      continue;
    }
    if (assets.get(name) !== digest) {
      issue('error','wrong-map-material',id + '/' + name + ' expected ' + key);
    }
  }
  for (const [path,digest] of assets) {
    if (!paths.has(path)) {
      issue('review','no-direct-reference',id + '/' + path);
      continue;
    }
    if (!refs.has(digest)) refs.set(digest, new Set());
    refs.get(digest).add(id);
  }
  return {id, version, fingerprint, assets:assets.size, replaced};
}

export function checkRuntime(rows, maps) {
  setEqual(rows.map(m => m.id), ids, 'Missing or duplicate installed world evidence');
  for (const m of maps) {
    const row = rows.find(r => r.id === m.id);
    for (const key of ['version','fingerprint','sha256','assets']) assert.equal(row[key], m[key], m.id + ' runtime ' + key);
    assert.ok(row.loaded > 0 && row.cacheCompared === row.loaded && row.rendered >= row.loaded && row.restarted === true, m.id + ' render/restart');
    assert.deepEqual(row.failures, []);
    if (['frontier-tavern-inn','m7-layout-capital'].includes(m.id)) {
      const art=row.furnishing;
      assert.match(art?.png || '',/^[0-9a-f]{64}$/);
      if(m.id==='m7-layout-capital') {
        assert.ok(row.roads?.ok && !row.roads.errors.length);
        for (const [name,count] of [['lanes',74],['outside',4],['city',6]]) {
          const group=row.roads.groups[name];
          assert.ok(group.total>=count && group.textured===group.total && !group.solid,name);
        }
        setEqual(art.switches.map(s=>s.key),['residence-17-light-lantern','residence-17-light-coals',
          'market-shop-03-market-shop-03-lamp-0','light-granary-01-granary-01-lamp-1','light-tea-house-brazier-light'],'light fixtures');
        assert.ok(art.switches.every(s=>s.lit && s.off && s.lit!==s.off));
      } else {
        setEqual(art.benches,['t1-bench-n','t1-bench-s','t3-bench-n','t3-bench-s'].map(k=>'tavern-1f-'+k),'inn seating');
      }
      const samples = ['80d7aac377','bazaar-freight'];
      for (const [frames,expected] of [[row.before,['l4_tavern_hearth_stone.webp']],[row.after,['ccb54f42b1']]]) {
        setEqual(frames.map(f=>f.sample),m.id==='m7-layout-capital'?samples:expected,m.id+' visible samples');
        assert.ok(frames?.length && frames.every(f => /^[0-9a-f]{64}$/.test(f.png)), m.id + ' images');
      }
    }
  }
}

export function verifyAssetProof(report, expected) {
  assert.equal(report.schema, 1);
  assert.equal(report.passed, true);
  assert.equal(report.issues.filter(i => i.level === 'error').length, 0);
  for (const key of ['commit','version','installer','stage','run','attempt']) {
    assert.ok(expected[key] && report[key] === expected[key], 'Asset evidence mismatch: ' + key);
  }
  for (const id of ['pf1e','infinite-horror']) assert.ok(report.icons.packages.some(p=>p.id===id && p.keys>0 && p.images>0),id);
  assert.ok(report.icons.packages.every(p => p.keys === p.matched && p.images === p.verified));
  setEqual(report.maps.map(m => m.id), ids, 'Asset evidence missing a map');
  checkRuntime(report.worlds, report.maps);
}

const git = (root,...args) => execFileSync('git', ['-C',root,...args], {encoding:'utf8',windowsHide:true});

// A stale literal is a lead, not a licence to rewrite historical upgrade inputs.
export function toolPins(file,text,version) {
  const findings = [];
  for (const [i,line] of text.split(/\r?\n/).entries()) {
    if (/^\s*(?:#|\/\/|\*)/.test(line) || /previous|historical|baseline|legacy|fixture/i.test(line)) continue;
    const hits = line.matchAll(/(?:RPGmap-Setup-|release[\\/]RPGmap-v|desktop-[v]?|(?:buildSource\.version|currentApplicationVersion|appVersion|project\.version)\s*(?:===?|!==?|-eq|-ne)\s*['"]v?)(\d+\.\d+\.\d+)\b/gi);
    for (const [,pin] of hits) if (pin !== version) findings.push(file+':'+(i+1)+' @'+pin);
  }
  return findings;
}

export async function scan({root=project, resources, manifest, report}) {
  const { inspectMapArchive } = await import('../src/packages/map-archive.js');
  const { inspectRulesetArchive } = await import('../deployment/local-server/ruleset-manifest.mjs');
  const { targets } = await import('./desktop-studio-audit.mjs');
  const { releaseMapsFor } = await import('./release-map.mjs');
  const { localFile } = await import('./map-studio/library.mjs');
  const issue = (level,code,detail) => report.issues.push({level,code,detail});
  const source = manifest.source;
  const version = (await json(join(root,'package.json'))).version;
  assert.equal(manifest.appId, 'org.rpgmap.desktop');
  assert.equal(manifest.version, version);
  assert.equal(source.version, version);
  assert.equal(source.releaseTag, 'v' + version);
  assert.equal(source.commit, report.commit);
  const registry = releaseMapsFor(version);
  checkTargets(targets, registry);
  checkTargets(targets, source.bundledMaps);
  const payload = async relative => {
    const bytes = await readFile(join(resources,relative));
    const record = manifest.files['resources/' + relative];
    assert.equal(bytes.length, record?.bytes, relative);
    assert.equal(hash(bytes), record.sha256, relative);
    return bytes;
  };
  const art = join(root,'素材库');
  const index = await json(join(art,'ui-icons/index.json'));
  const raw = (await json(join(art,'资源索引.json'))).resources;
  const extra = await json(join(art,'地图共用/索引.json'));
  const library = new Map(), sources = new Set(), refs = new Map(), modified = new Set();
  const prior = previousTag(git(root,'tag','--list','v*').split(/\r?\n/),version);
  const changed = new Set(prior ? git(root,'diff','--name-only','-z','refs/tags/'+prior,'HEAD','--','素材库','maps/studio','src/ui').split('\0') : []);
  report.comparedWith = prior || null;
  const verifyOriginal = async (path,expected) => {
    sources.add('素材库/' + path);
    if (hash(await localFile(art,path)) !== expected) issue('error','source-hash',path);
  };
  for (const row of [...raw.filter(r => r.file.startsWith('素材库/')),
    ...Object.entries(extra).map(([id,r]) => ({id,...r,file:'素材库/'+r.file}))]) {
    assert.ok(!library.has(row.id),'Duplicate material ' + row.id);
    library.set(row.id,row.sha256);
    if (changed.has(row.file)) modified.add(row.id);
    await verifyOriginal(row.file.slice(4),row.sha256);
  }
  // Keep old loose sources separate from keys that can be shipped by the studio.
  report.legacySources = raw.filter(r=>!r.file.startsWith('素材库/')).map(r=>r.id);
  for (const icon of index.icons) await verifyOriginal('ui-icons/'+icon.path,icon.sha256);
  const tracked = git(root,'ls-files','-z','--','素材库','maps/studio','src/ui','scripts','.github/workflows','*.bat').split('\0');
  for (const file of tracked.filter(s=>/^(?:scripts\/.*\.(?:[cm]?js|ps1)|\.github\/workflows\/.*\.ya?ml|[^/]+\.bat)$/.test(s))) {
    for (const pin of toolPins(file,(await localFile(root,file)).toString(),version)) issue('review','tool-version-pin',pin);
  }
  for (const file of tracked.filter(s => /\.(webp|png|jpe?g|avif|svg|gif)$/i.test(s))) {
    if (sources.has(file) || /\/(?:source\/|layout\.svg$)/.test(file)) continue;
    issue('review',changed.has(file)?'changed-unindexed-art':'unindexed-art',file);
  }
  // Reuse by byte identity is allowed. An editor palette entry is not proof
  // that the same asset is used on a default map.
  const { collectEditorMaterials } = await import('../deployment/local-server/map-materials.mjs');
  const expectedPalette = new Map((await collectEditorMaterials(root)).map(e=>[e.id,e.asset.id]));
  const installedPalette = JSON.parse(await payload('server/editor-materials.json'));
  setEqual(installedPalette.map(e=>e.id),expectedPalette.keys(),'Installed editor palette');
  report.editorEntries = installedPalette.length;
  const editor = new Set();
  for (const {id,asset} of installedPalette) {
    assert.equal(asset.id,expectedPalette.get(id),id);
    const digest = hash(Buffer.from(asset.data,'base64'));
    if (asset.id !== 'img-'+digest || (library.has(id) && library.get(id) !== digest)) {
      issue('error','editor-material',id);
    }
    editor.add(digest);
  }
  setEqual(await readdir(join(resources,'bundled-maps')), registry.map(m => m.filename), 'Unexpected installed maps');
  const recipes = JSON.parse(await payload('server/scene-recipes.json'));
  const inherited = new Set();
  setEqual(recipes.maps.map(m=>m.bundle.id),ids.filter(id=>id!=='m7-layout-capital'),'Editor recipes');
  for (const [digest,bytes] of Object.entries(recipes.extra)) assert.equal(hash(Buffer.from(bytes,'base64')),digest);
  report.maps = [];
  for (const target of targets) {
    const [id,edition] = target;
    const spec = await json(join(root,'maps/studio',id,'map.json'));
    const bytes = await payload('bundled-maps/'+id+'-'+edition+'.rpgmap');
    const pack = inspectMapArchive(bytes);
    assert.equal(pack.manifest.sourceCommit,report.commit,id);
    const row = checkMap({spec,pack,target,library,refs,issue});
    const recipe = recipes.maps.find(m=>m.bundle.id===id);
    if (recipe) {
      assert.equal(recipe.bundle.fingerprint,pack.fingerprint,id+' recipe');
      const local = new Set(pack.manifest.files.map(f=>f.sha256));
      for (const [key,digest] of Object.entries(recipe.keys)) {
        assert.equal(library.get(key),digest,id+' recipe '+key);
        assert.ok(local.has(digest) || Object.hasOwn(recipes.extra,digest),id+' recipe input '+key);
        inherited.add(digest);
      }
    }
    report.maps.push({...row,sha256:hash(bytes)});
  }
  report.materials = [];
  for (const [key,sha256] of library) {
    const maps = [...(refs.get(sha256) || [])];
    const palette = editor.has(sha256);
    const recipe = inherited.has(sha256);
    report.materials.push({key,sha256,maps,palette,recipe,changed:modified.has(key)});
    if (!maps.length && modified.has(key)) issue('review','changed-outside-default-maps',key);
    else if (!maps.length && !palette && !recipe) issue('review','no-direct-package-match',key);
  }
  // Reviewed art direction. Extend when a new image MUST replace a previous
  // one, even if both files still exist and are legitimate on other maps.
  for (const [map,key] of [
    ['m7-layout-capital','kit-bazaar-freight'],
    ...['kit-sand','kit-reeds','kit-coals','kit-coals-off','kit-palace','kit-palace-off','l1-rampart'].map(key=>['m7-layout-capital',key]),
    ['frontier-tavern-inn','L4-05E'],
    ['frontier-tavern-inn','kit-stair-oak'],
    ['frontier-tavern-inn','kit-stair-oak-down'],
    ['frontier-tavern-inn','cf-l4-tavern-hearth-stone'],
  ]) {
    if (!refs.get(library.get(key))?.has(map)) issue('error','required-art-not-referenced',map+'/'+key);
  }
  const rules = [];
  setEqual(await readdir(join(resources,'bundled-rules')),source.ruleArchives.map(r=>r.filename),'Unexpected installed rules');
  for (const record of source.ruleArchives) {
    const bytes = await payload('bundled-rules/'+record.filename);
    const pack = inspectRulesetArchive(bytes);
    assert.equal(pack.manifest.sourceCommit,report.commit);
    assert.equal(pack.manifest.id,record.id);
    assert.equal(pack.manifest.version,record.version);
    assert.equal(pack.fingerprint,record.fingerprint);
    assert.equal(hash(bytes),record.sha256);
    rules.push(pack);
  }
  report.icons = checkIcons({index,rules,issue});
}

async function inspect() {
  const {GITHUB_SHA:commit,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,GITHUB_STEP_SUMMARY:summary} = process.env;
  const report = {schema:1,passed:false,commit,run,attempt,issues:[]};
  try {
    const resources = resolve('artifact/desktop-install-smoke/program/resources');
    const bytes = await readFile(join(resources,'INSTALL-MANIFEST.json'));
    const manifest = JSON.parse(bytes);
    const {version} = await json('package.json');
    assert.match(commit,/^[a-f0-9]{40}$/);
    assert.equal(git(project,'rev-parse','HEAD').trim(),commit);
    assert.equal(manifest.source.sourceDirty,false);
    report.version = version;
    report.stage = hash(bytes);
    assert.equal(report.stage,hash(await readFile('artifact/desktop-stage/INSTALL-MANIFEST.json')));
    const smoke = await json(smokePath);
    assert.equal(smoke.outcome,'passed');
    assert.equal(smoke.manifestSha256,report.stage);
    assert.equal(smoke.buildSource.commit,commit);
    assert.match(smoke.installerSha256,/^[a-f0-9]{64}$/);
    report.installer = smoke.installerSha256;
    await scan({resources,manifest,report});
    const evidence = smoke.findings.filter(f => f.passed === true && Array.isArray(f.studio));
    assert.equal(evidence.length,1,'Missing or duplicate installed studio smoke');
    report.worlds = evidence[0].studio;
    checkRuntime(report.worlds,report.maps);
    assert.ok(!report.issues.some(i=>i.level==='error'),'Asset checks failed, see release-assets.json');
    report.passed = true;
  } catch (error) {
    report.issues.push({level:'error',code:'audit',detail:error.message.slice(0,500)});
    throw error;
  } finally {
    await writeFile(output, JSON.stringify(report,null,2)+'\n');
    const counts = {};
    for (const {code} of report.issues) counts[code] = (counts[code] || 0)+1;
    const line = 'Installed assets ' + (report.passed?'PASS':'FAIL') +
      ' · maps ' + (report.maps?.length ?? 0) + ' · indexed materials ' + (report.materials?.length ?? 0) +
      ' · indexed icons ' + (report.icons?.indexed ?? 0) + ' · findings ' + JSON.stringify(counts);
    console.log(line);
    if (summary) await appendFile(summary,line+'\n\nSee release-assets.json. Review entries are candidates only.\n');
  }
}

if (import.meta.main) {
  if (process.argv[2] === 'plan') {
    const {branches,upgrades} = await import('./ci-promotion.mjs');
    const {targets} = await import('./desktop-studio-audit.mjs');
    const {releaseMapsFor} = await import('./release-map.mjs');
    const {version} = await json('package.json');
    assert.equal(process.env.GITHUB_REF_NAME,'v'+version,'Candidate branch must match package.json');
    checkTargets(targets,releaseMapsFor(version));
    const workflow = await readFile('.github/workflows/desktop-build.yml','utf8');
    const prior = checkRoutes({version,lock:await json('package-lock.json'),workflow,branches,upgrades,
      tags:git(project,'tag','--list','v*').split(/\r?\n/)});
    const commit = git(project,'rev-parse','refs/tags/'+prior+'^{commit}').trim();
    assert.ok(workflow.replace(/\s+/g,' ').includes("previous: '" + prior.slice(1) + "' commit: " + commit),
      'Upgrade matrix must use the previous release commit ' + prior);
    console.log('Candidate',version,'upgrades from',prior,'and checks',targets.length,'studio maps');
  } else if (process.argv[2] === 'inspect') await inspect();
  else if (process.argv[2] === 'verify') {
    const {version} = await json('package.json');
    const smoke = await json('artifact/desktop-smoke/evidence/installer-smoke.json');
    assert.equal(smoke.outcome,'passed');
    verifyAssetProof(await json(output), {version,commit:process.env.GITHUB_SHA,run:process.env.GITHUB_RUN_ID,
      attempt:process.env.GITHUB_RUN_ATTEMPT,installer:smoke.installerSha256,
      stage:hash(await readFile('artifact/desktop-stage/INSTALL-MANIFEST.json'))});
  } else throw Error('Expected plan, inspect or verify');
}
