import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {importScene,sceneRecipes,developmentArchive,writeScene} from '../scripts/map-import.mjs';
import {pairedExport,pairedStudio} from '../deployment/local-server/paired-export.mjs';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {translate} from '../src/map-editor/project.js';

test('seven paired projects export, inspect and rehearse on archive resources',async t=>{
  const {maps,index}=await sceneRecipes();
  const root=await mkdtemp(join(tmpdir(),'paired-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  for(const entry of maps){
    const {spec}=entry;
    const original=await developmentArchive(spec);
    const load=async id=>{
      assert.equal(id,spec.id);
      return {...entry,index,original};
    };
    const {project}=await importScene(spec.id);
    const first=await pairedExport(project,load);
    assert.equal(inspectMapArchive(first.archive).fingerprint,spec.fingerprint);
    const legacy=structuredClone(project);
    for(const o of legacy.objects)delete o.openingState;
    assert.ok((await pairedExport(legacy,load)).original);
    const stripped={...project,images:project.images.map(o=>({...o,data:'AA=='}))};
    await assert.rejects(pairedExport(stripped,load));
    const probe=await pairedStudio({project:stripped,request:{action:'trial'}},load);
    assert.equal(probe.tokens.length,6);
    assert.equal(probe.floorId,'L4-1');
    const check=await pairedStudio({project,request:{action:'inspect'}},load);
    assert.ok(check.counts.slots>=6);
    const changed=structuredClone(project);
    for(const o of changed.objects){
      if(o.openingState)o.openingState=o.openingState==='door-closed'?'door-open':'window-closed';
      if(o.kind==='light')o.lit=false;
    }
    await assert.rejects(pairedExport(changed,load),/新版本/);
    changed.version='1.2.3';
    const direct=await pairedExport(changed,load);
    assert.ok(direct.inherited,spec.id);
    const out=join(root,spec.id);
    await writeScene(spec.id,out,changed);
    assert.ok(direct.archive.equals(await readFile(join(out,spec.id+'-1.2.3.rpgmap'))));
    const {data}=inspectMapArchive(direct.archive);
    assert.deepEqual(data.portals,original.data.portals);
    assert.equal(data.gridSnap,original.data.gridSnap);
    assert.ok(data.lights.every(l=>l.state==='extinguished'));
    for(const f of data.features){
      if(f.category==='door')assert.equal(f.interaction.initialState.open,true);
      if(f.category==='window')assert.equal(f.interaction.initialState.shuttered,true);
    }
    const i=changed.objects.findIndex(o=>o.kind==='light');
    changed.objects[i]=translate(changed.objects[i],[.01,0]);
    await assert.rejects(pairedExport(changed,load),/灯位|超出/);
    assert.ok((await pairedExport(project,load)).original);
  }
});
