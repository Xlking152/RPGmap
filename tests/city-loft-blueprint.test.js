import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import loft from '../素材库/百户夹楼.json' with { type:'json' };
import city from '../素材库/百户朱漆楼梯.json' with { type:'json' };
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { updateCityLoft } from '../scripts/map-city-loft.mjs';
import { buildP8Fixture } from '../scripts/map-p8-fixtures.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { readComposition } from '../src/map-editor/composition.js';
import { designDiff } from '../src/map-editor/design-diff.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { editHistory, translate } from '../src/map-editor/project.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';

const {project:original,bytes}=await buildP8Fixture('city100');
const {blueprintId,sourceId,version}=loft;
const item=(p,id)=>p.objects.find(o=>o.id===id);
const owner=(p,id)=>p.instances.find(i=>i.id===id);
const master=(p,v)=>p.blueprints.find(b=>b.id===blueprintId && b.version===v);
const house14=city.instances.find(row=>row.lot===14);

test('旧百户工程和 v1 母版不变，v2 单改二楼床位，离线蓝图导入更新得到同一结果',async()=>{
  const before=JSON.stringify(original);
  const old=inspectMapArchive(bytes);
  assert.equal(old.fingerprint,city.packages.find(row=>row.version===original.version).fingerprint);
  const {project,report,preview}=updateCityLoft(original);
  assert.ok(preview.confirmed && preview.ok);
  assert.ok(JSON.stringify(original)===before);
  assert.deepEqual(report.summary,{eligible:18,modified:0,conflicts:0,pinned:0});
  assert.equal(report.changed,18);
  assert.equal(project.version,loft.projectVersion);
  const v1=master(original,loft.fromVersion),v2=master(project,version);
  assert.deepEqual(master(project,loft.fromVersion),v1);
  assert.deepEqual(v2.objects.filter(o=>o.id!==sourceId),v1.objects.filter(o=>o.id!==sourceId));
  const bed=item(v2,sourceId),stairs=item(v2,loft.landing);
  assert.equal(bed.texture,(await editorMaterials(loft.assetId)).id);
  assert.equal(bed.floorId,loft.floorId);
  assert.deepEqual(bed,translate(item(v1,sourceId),loft.move));
  assert.deepEqual(bed.points[0],[1.05,1.2]);
  assert.ok(bed.points.every(([x])=>x<stairs.end[0]-stairs.width/2));
  const next=inspectMapArchive(await buildProjectArchive(project));
  assert.deepEqual(next.data.portals,old.data.portals);
  // House 14 was inserted 32nd. GM numbering includes unchanged neighbours.
  const {groups}=designDiff(readComposition(old.manifest,old.files),readComposition(next.manifest,next.files),{scope:'all'});
  assert.deepEqual(groups.map(g=>[g.id,g.name.split(' · ')[0]]),city.instances.toSorted((a,b)=>a.lot-b.lot)
    .map(row=>[owner(original,row.ownerId).mapping[sourceId],'第 '+row.lot+' 栋']));
  const {bundle}=blueprintRequest(project,{action:'export',blueprintId,version});
  const request={action:'batch',requests:[{action:'import',bundle},{action:'update',blueprintId,version}]};
  const review=blueprintRequest(original,request);
  assert.ok(review.preview.ok);
  const imported=blueprintRequest(original,{...request,confirm:review.preview.token});
  assert.ok(isDeepStrictEqual({...imported.project,version:loft.projectVersion},project));
});

test('18 户只移床，保留第 14 户整套石阶，发布和更新能整批撤销重做',async()=>{
  const input=structuredClone(original);
  input.version='1.0.1';
  const custom=item(input,house14.objectId);
  for(const [slot,id] of [['texture','kit-stair-stone'],['alternate','kit-stair-stone-down']]){
    const image=await editorMaterials(id);
    custom[slot]=image.id;
    input.images.push({...image,label:id});
  }
  const history=editHistory(input),before=JSON.stringify(input);
  const {project,report}=updateCityLoft(history.project);
  assert.deepEqual(report.summary,{eligible:18,modified:1,conflicts:0,pinned:0});
  assert.deepEqual(report.changes.map(c=>[c.id,c.fields]),[[custom.id,['texture','alternate']]]);
  const beds=new Set(city.instances.map(row=>owner(input,row.ownerId).mapping[sourceId]));
  assert.equal(beds.size,18);
  assert.deepEqual(new Set(report.updates.map(r=>r.id)),beds);
  for(const [i,o] of input.objects.entries())
    assert.deepEqual(project.objects[i],beds.has(o.id)?translate(o,loft.move):o);
  for(const row of city.instances)assert.equal(owner(project,row.ownerId).version,version);
  history.apply(project);
  history.undo();
  assert.ok(!history.canUndo && !history.dirty && JSON.stringify(history.project)===before);
  history.redo();
  assert.ok(isDeepStrictEqual(history.project,project));
  assert.ok(JSON.stringify(input)===before);
});

test('错误工程、重复升级、固定住户和已有床位冲突均拒绝整批更新',()=>{
  assert.throws(()=>updateCityLoft({...original,id:'editor-unrelated'}),/百户工程/);
  assert.throws(()=>updateCityLoft({...original,version:loft.projectVersion}),/百户工程/);
  const changed=structuredClone(original);
  item(master(changed,loft.fromVersion),sourceId).points[0][0]+=.1;
  assert.throws(()=>updateCityLoft(changed),/二楼床位与原版母版不一致/);
  const local=structuredClone(original),i=owner(local,house14.ownerId);
  i.pinned=true;
  assert.throws(()=>updateCityLoft(local),/固定版本/);
  i.pinned=false;
  const bed=item(local,i.mapping[sourceId]);
  Object.assign(bed,translate(bed,[0,.375]));
  const before=JSON.stringify(local);
  assert.throws(()=>updateCityLoft(local),/全部 18 户床位/);
  assert.ok(JSON.stringify(local)===before);
});
