import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkTargets, checkMap, checkRoutes, toolPins, verifyAssetProof } from '../scripts/release-assets.mjs';

const ids = ['ancient-ruins-camp','cave-entrance-dungeon','forest-ambush-bridge','frontier-tavern-inn',
  'harbor-warehouse','m7-layout-capital','mountain-pass-fort','underground-temple'];
const digest = 'a'.repeat(64);
const targets = ids.map(id=>[id,'1.0.1','name',digest]);
const registry = ids.map(id=>({id,version:'1.0.1',fingerprint:digest,filename:id+'-1.0.1.rpgmap'}));

test('equal counts never excuse the previous city, duplicate IDs, stale version or fingerprint',()=>{
  checkTargets(targets,registry);
  for (const change of [{id:'lanzhou-region'},{id:ids[0]},{version:'1.0.0'},{fingerprint:'b'.repeat(64)}]) {
    const old = structuredClone(registry);
    Object.assign(old[5],change);
    assert.throws(()=>checkTargets(targets,old));
  }
});

test('old slot name with new bytes passes, stale bytes and omitted file fail, indirect matches remain reviewable',()=>{
  const spec = {id:ids[0],edition:'1.0.1',bindings:{'assets/old.webp':'old'},slots:{old:'new'}};
  function run(files,svg='href="assets/old.webp"') {
    const issues=[],refs=new Map();
    const pack={manifest:{id:spec.id,version:spec.edition,files},fingerprint:digest,svg,data:{}};
    checkMap({spec,pack,target:targets[0],library:new Map([['new',digest]]),refs,issue:(...a)=>issues.push(a)});
    return {issues,refs};
  }
  const art={path:'assets/old.webp',sha256:digest};
  assert.deepEqual(run([art]).issues,[]);
  assert.equal(run([{...art,sha256:'b'.repeat(64)}]).issues[0][0],'error');
  assert.equal(run([]).issues[0][0],'error');
  const dormant=run([art],'href="assets/old.webp.v2"');
  assert.equal(dormant.issues[0][0],'review');
  assert.equal(dormant.refs.size,0);
});

test('a version bump requires coordinated lock, workflow, promotion and previous release matrix',()=>{
  const version='4.5.10';
  const cfg={version,lock:{version,packages:{'':{version}}},branches:['v'+version],upgrades:['4.5.9'],
    tags:['v4.5.2','v4.5.9','v4.5.10-rc.1','v5.0.0'],
    workflow:"on:\n  push:\n    branches: [main, v4.5.10]\n  desktop-build:\n    if: github.ref == 'refs/heads/v4.5.10'\n  - previous: '4.5.9'"};
  assert.equal(checkRoutes(cfg),'v4.5.9');
  for(const change of [{version:'4.5.11'},{branches:[]},{upgrades:[]},{tags:[]},
    {workflow:cfg.workflow.replace('refs/heads/v4.5.10','refs/heads/v4.5.1')}]) {
    assert.throws(()=>checkRoutes({...cfg,...change}));
  }
});

test('a different run, different installer or incomplete installed scene cannot be promoted',()=>{
  const expected={version:'4.5.5',commit:'a'.repeat(40),installer:digest,stage:digest,run:'66',attempt:'1'};
  const maps=registry.map(m=>({...m,assets:2,sha256:digest}));
  const frame=sample=>({sample,png:digest});
  const city=['80d7aac377','bazaar-freight'].map(frame);
  const worlds=maps.map(m=>({...m,rendered:1,loaded:1,cacheCompared:1,restarted:true,failures:[],
    roads:{ok:true,errors:[],groups:Object.fromEntries([['lanes',74],['outside',4],['city',6]].map(([k,n])=>[k,{total:n,textured:n,solid:0}]))},
    furnishing:{png:digest,switches:['residence-17-light-lantern','residence-17-light-coals','market-shop-03-market-shop-03-lamp-0',
      'light-granary-01-granary-01-lamp-1','light-tea-house-brazier-light'].map(key=>({key,lit:'light',off:'dark'})),
      benches:['t1-bench-n','t1-bench-s','t3-bench-n','t3-bench-s'].map(k=>'tavern-1f-'+k)},
    before:m.id===ids[5]?city:[frame('l4_tavern_hearth_stone.webp')],
    after:m.id===ids[5]?city:[frame('ccb54f42b1')]}));
  const icons={packages:['pf1e','infinite-horror'].map(id=>({id,keys:3,matched:3,images:1,verified:1}))};
  const report={...expected,schema:1,passed:true,issues:[],icons,maps,worlds};
  verifyAssetProof(report,expected);
  for(const change of [{roads:null},{furnishing:null}]) {
    const bad=structuredClone(report);
    Object.assign(bad.worlds.find(m=>m.id==='m7-layout-capital'),change);
    assert.throws(()=>verifyAssetProof(bad,expected));
  }
  for(const key of Object.keys(expected)) assert.throws(()=>verifyAssetProof({...report,[key]:'other'},expected));
  for(const change of [{loaded:0},{cacheCompared:0},{restarted:false},{sha256:'old'},{failures:['old']},{before:[frame('old')]}]) {
    const copy=structuredClone(report);
    Object.assign(copy.worlds[5],change);
    assert.throws(()=>verifyAssetProof(copy,expected));
  }
});

test('candidate evidence is gathered inside the installation and verified before assembly',()=>{
  const workflow=readFileSync('.github/workflows/desktop-build.yml','utf8');
  const smoke=readFileSync('scripts/desktop-installer-smoke.ps1','utf8');
  const upgrades=readFileSync('scripts/desktop-release-acceptance.ps1','utf8');
  assert.match(workflow,/release-assets\.mjs plan[\s\S]*RPGMAP_ASSET_AUDIT: '1'[\s\S]*release-assets\.mjs verify[\s\S]*desktop-release\.mjs assemble/);
  assert.match(smoke,/node @browserArguments[\s\S]*release-assets\.mjs inspect[\s\S]*Invoke-TestUninstaller/);
  assert.match(upgrades,/\$verifyStudio = [^\r\n]+previousApplicationVersion[^\r\n]+-ge/);
  assert.doesNotMatch(upgrades,/\$verifyStudio = [^\r\n]*currentApplicationVersion\s+-eq/);
});

test('current automation pins are flagged separately from previous installers and fixtures',()=>{
  const text=[
    "if (buildSource.version==='4.5.1') run()",
    "const previous = 'RPGmap-Setup-4.0.1.exe'",
    "const current = 'RPGmap-Setup-4.5.5.exe'",
    "release/RPGmap-v4.0.1"
  ].join('\n');
  assert.deepEqual(toolPins('release.mjs',text,'4.5.5'),['release.mjs:1 @4.5.1','release.mjs:4 @4.0.1']);
});
