import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {importScene,applyScene,writeScene} from '../scripts/map-import.mjs';
import {STANDARD_BUNDLED_MAPS} from '../scripts/release-map.mjs';
import {newProject,translate,validateProject} from '../src/map-editor/project.js';
import {projectArchiveParts,projectMapSource} from '../src/map-editor/export.js';
import {checkEditorArchive} from '../scripts/build-standard-map.mjs';
import {buildMapArchive,inspectMapArchive} from '../src/packages/map-archive.js';

test('seven source pairs reproduce release fingerprints and retain independent lights',async t=>{
  const root=await mkdtemp(join(tmpdir(),'map-source-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let lights=0;
  for(const spec of STANDARD_BUNDLED_MAPS){
    const dir=join(root,spec.id);
    const result=await writeScene(spec.id,dir);
    assert.equal(result.exact,true);
    const report=JSON.parse(await readFile(join(dir,'report.json')));
    assert.deepEqual(report.issues,[]);
    assert.equal(new Set(report.objects.map(o=>o.editorId)).size,result.objects);
    lights+=result.lights;
  }
  assert.equal(lights,54);
});

test('paired editor accepts a single stool move, never falls through to generic export',async t=>{
  const id='frontier-tavern-inn';
  const base=await importScene(id),p=structuredClone(base.project);
  assert.throws(()=>projectMapSource(p),/配对/);
  const index=p.objects.findIndex(o=>o.label==='tavern-1f-bar-stool-1');
  p.objects[index]=translate(p.objects[index],[-1.5,0]);
  assert.throws(()=>applyScene(base,p),/新版本/);
  p.version='1.1.1';
  const dir=await mkdtemp(join(tmpdir(),'map-change-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const result=await writeScene(id,dir,p);
  assert.equal(result.changes,1);
  const edited=inspectMapArchive(await readFile(join(dir,id+'-1.1.1.rpgmap')));
  const before=await import('../scripts/build-standard-map.mjs').then(m=>m.buildStandardMapFromSource(base.dir));
  assert.deepEqual(edited.data,inspectMapArchive(buildMapArchive({...before,data:{...before.data,version:p.version}})).data);
  assert.notEqual(edited.svg,before.svg);
  const wall=p.objects.find(o=>o.kind==='wall');
  wall.thickness=1.1;
  assert.throws(()=>applyScene(base,p),/只能平移/);
  p.sourceDigest='0'.repeat(64);
  assert.throws(()=>applyScene(base,p),/来源/);
});

test('thick wall and editor composition are checked against final archive',async()=>{
  const p=newProject();
  p.objects.push({kind:'wall',id:'wall',start:[6,6],end:[12,6],thickness:2.6,material:'stone'},
    {kind:'spawn',id:'spawn',at:[3,3]});
  const parts=await projectArchiveParts(p),c=parts.metadata.composition;
  await checkEditorArchive(buildMapArchive(parts),c);
  await assert.rejects(checkEditorArchive(buildMapArchive({...parts,metadata:{}}),c),/组合/);
  await assert.rejects(checkEditorArchive(buildMapArchive({...parts,svg:parts.svg+' '}),c),/不符/);
  p.objects[0].thickness=3.1;
  assert.throws(()=>validateProject(p),/厚度/);
});
