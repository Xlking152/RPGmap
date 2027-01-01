import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { discoverDevelopmentMaps, developmentDir, town, townSource } from './development-maps.mjs';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';
import { createBundledMapManager } from '../deployment/local-server/bundled-maps.mjs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { createInitialState } from '../src/engine/state.js';
import { walkingTest } from '../src/map-editor/inspection.js';
import { getFeatureInteractionState, setFeatureOpenState } from '../src/interaction/model.js';

const root = path.resolve(import.meta.dirname,'..');
export async function preview(dir = developmentDir) {
  const start = performance.now();
  const output = execFileSync(process.execPath,['scripts/export-map-packages.mjs','--all-bundled','--out',dir],{cwd:root,encoding:'utf8'});
  const built = performance.now();
  const archives = await discoverDevelopmentMaps(dir);
  const parent = await realpath(tmpdir());
  const isolated = await mkdtemp(path.join(parent,'rpgmap-dev-eight-'));
  let passed = false;
  try {
    const open = async () => {
      const mapPackages = await new MapPackageStore({root:path.join(isolated,'maps')}).initialize();
      const manager = createBundledMapManager({bundledDir:dir,stateFile:path.join(isolated,'seed.json'),mapPackages});
      const result = await manager.seedMissing();
      const list = mapPackages.list();
      assert.equal(list.length,8);
      for (const {spec} of archives) assert.equal(list.find(m=>m.id===spec.id && m.version===spec.version)?.fingerprint,spec.fingerprint,spec.id);
      return result;
    };
    const first = await open();
    assert.equal(first.seeded.length,8);
    const restart = await open();
    assert.equal(restart.skipped.length,8);
    const maps=[];
    for (const {spec,inspected,sha256} of archives) {
      const scenes = inspected.scenes ? [...inspected.scenes.values()] : [inspected];
      const checked=[];
      for (const scene of scenes) {
        const map=prepareMapPackage({...scene.data,svg:scene.svg});
        const refs=new Set([...scene.svg.matchAll(/\bhref=["']([^"']+)["']/g)].map(m=>m[1]).filter(x=>!x.startsWith('#')));
        for (const file of refs) assert(inspected.files.get(file)?.length, spec.id+' '+file);
        const interactions=[],state=createInitialState(map);
        for (const feature of map.features.filter(f=>f.interaction)) {
          const old=!!getFeatureInteractionState(state,feature).open;
          const saved=JSON.parse(JSON.stringify(setFeatureOpenState(state,feature.id,!old)));
          assert.equal(getFeatureInteractionState(saved,feature).open,!old,feature.id);
          interactions.push(feature.id);
        }
        const spawn=map.spawnPoints?.[0];
        if (spawn) {
          const walk=walkingTest(map);
          const pawn={...spawn,id:'pawn',actorId:'hero',placement:'map',diameterMeters:1,floorId:spawn.floorId??map.floors?.[0]?.id??'L4-1'};
          const state={id:'probe',tokens:[pawn],featureStates:{},sceneEvents:[],fields:[]};
          const step=map.gridSnap==='cell'?map.gridSizeMeters/map.metersPerUnit:1;
          assert([[1,0],[0,1],[-1,0],[0,-1]].some(([x,y])=>walk(state,pawn,[spawn.x+x*step,spawn.y+y*step],true).valid),spec.id+' '+spawn.id);
        }
        checked.push({scene:scene.sceneKey??spec.id, role:scene.role,refs:[...refs],features:map.features.length,interactions,spawn:spawn?.id});
      }
      maps.push({...spec,sha256,assets:[...inspected.files.keys()].filter(p=>p.startsWith('assets/')),checked});
    }
    const loaded=performance.now();
    // Independent compatibility audit, never placed among the eight new packages.
    await writeFile(path.join(isolated,town.filename),(await townSource()).bytes);
    const file=path.join(isolated,'routes.json');
    execFileSync(process.execPath,['scripts/lanzhou-city/check.mjs',isolated,file,'--studio'],{cwd:root});
    const routes=JSON.parse(await readFile(file));
    // Pin all route, ownership, traffic and return values of the eight-map baseline.
    assert.equal(createHash('sha256').update(JSON.stringify(routes)).digest('hex'),
      'c5b31724542d455f38f6bf94685e71fcbb86c0c6bfe5e78f598fd25d2d73957e');
    assert.equal(routes.normal.length,296);
    assert(routes.normal.every(r=>r.connected));
    assert.deepEqual(routes.total,{entries:77,buildings:66,homes:20,levels:76,rooms:122});
    passed=true;
    return {cache:output.includes('Verified existing'),exportMs:built-start,loadMs:loaded-built,totalMs:performance.now()-start,
      first,restart,maps,compatibilityOnly:{id:town.id,version:town.version,total:routes.total,paths:routes.normal.length}};
  } finally {
    if (passed && (await realpath(isolated))===isolated && path.dirname(isolated)===parent)
      await rm(isolated,{recursive:true,maxRetries:4});
    else console.error('保留隔离诊断',isolated);
  }
}
if (process.argv[1]===import.meta.filename) console.log(JSON.stringify(await preview(process.argv[2]),null,2));
