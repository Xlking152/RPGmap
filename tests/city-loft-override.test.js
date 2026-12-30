import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import loft from '../素材库/百户夹楼.json' with { type:'json' };
import city from '../素材库/百户朱漆楼梯.json' with { type:'json' };
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { editLoftBed, updateCityLoft, updateLoftBeds } from '../scripts/map-city-loft.mjs';
import { buildP8Fixture } from '../scripts/map-p8-fixtures.mjs';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { transformObjects } from '../src/map-editor/objects.js';
import { editHistory, translate } from '../src/map-editor/project.js';

const {blueprintId,sourceId,override}=loft;
const {ownerId,objectId:stairId}=city.instances.find(row=>row.lot===override.lot);
const owner=(p,id=ownerId)=>p.instances.find(i=>i.id===id);
const item=(p,id)=>p.objects.find(o=>o.id===id);
const bed=(p,id)=>item(p,owner(p,id).mapping[sourceId]);
const geometry=['points','holes','islands','floorId'];
const {project:v2}=updateCityLoft((await buildP8Fixture('city100')).project);
const field={instanceId:ownerId,objectId:bed(v2).id,field:'points'};

function confirm(p,request) {
  const {preview}=blueprintRequest(p,request);
  assert.ok(preview.ok);
  return blueprintRequest(p,{...request,confirm:preview.token});
}

// Independently replay the editor's two-stage publish and update controls.
function publish(p,version,delta,label) {
  const source={blueprintId,version};
  const {project:draft}=blueprintRequest(p,{action:'checkout',...source});
  const checkout={...draft,...transformObjects(draft,new Set([sourceId]),'move',delta)};
  if(label)item(checkout,sourceId).label=label;
  return confirm(p,{action:'publish',...source,checkout}).project;
}

test('未决床位冲突暂缓整户，保留本栋只固定床位，18 户均升 v3 并保留原梯',()=>{
  const before=JSON.stringify(v2);
  const local=editLoftBed(v2),saved=JSON.stringify(local);
  assert.equal(local.version,'1.0.3');
  assert.ok(isDeepStrictEqual(local,{...v2,version:override.localVersion,
    objects:v2.objects.map(o=>o.id===field.objectId?translate(o,override.localMove):o)}));
  const published=publish(local,loft.version,override.masterMove);
  const update={action:'update',blueprintId};
  const pending=confirm(published,update);
  assert.deepEqual(pending.report.summary,{eligible:17,modified:0,conflicts:1,pinned:0});
  assert.deepEqual(owner(pending.project),owner(local));
  assert.equal(pending.report.skipped.length,1);
  const {project,report,conflict,preview}=updateLoftBeds(local);
  assert.ok(preview.confirmed && preview.ok);
  assert.equal(project.version,'1.0.4');
  assert.deepEqual(conflict,pending.report.conflicts[0]);
  assert.equal(conflict.key,ownerId+':'+field.objectId+':points');
  assert.deepEqual(conflict.before,bed(v2));
  assert.deepEqual(conflict.local,bed(local));
  assert.deepEqual(conflict.next,translate(bed(v2),override.masterMove));
  assert.equal(report.changed,17);
  assert.deepEqual(report.summary,{eligible:18,modified:1,conflicts:0,pinned:0});
  assert.deepEqual(report.changes.map(c=>c.id),[field.objectId]);
  assert.deepEqual(owner(project).pins,{[sourceId]:geometry});
  for(const {ownerId:id,objectId} of city.instances) {
    const i=owner(project,id);
    assert.ok(i.linked && !i.pinned && i.version===3);
    assert.deepEqual(bed(project,id),translate(bed(v2,id),id===ownerId?override.localMove:override.masterMove));
    assert.deepEqual(item(project,objectId),item(v2,objectId));
  }
  const pinned=confirm(published,{action:'pin',...field,pinned:true}).project;
  const adopted=confirm(pinned,update).project;
  assert.ok(isDeepStrictEqual({...adopted,version:project.version},project));
  assert.ok(JSON.stringify(v2)===before && JSON.stringify(local)===saved);
});

test('石阶户保留手改，撤销重做和重读后仍跟随母版其他属性，可恢复床位跟随',async()=>{
  const input=structuredClone(v2);
  for(const [slot,id] of [['texture','kit-stair-stone'],['alternate','kit-stair-stone-down']]){
    const image=await editorMaterials(id);
    input.images.push({...image,label:id});
    item(input,stairId)[slot]=image.id;
  }
  const h=editHistory(input),local=editLoftBed(input);
  h.apply(local);
  const {project,report}=updateLoftBeds(h.project);
  assert.deepEqual(report.changes.map(c=>c.id).sort(),[stairId,field.objectId].sort());
  h.apply(project);
  h.undo();
  assert.ok(isDeepStrictEqual(h.project,local));
  h.undo();
  assert.ok(!h.dirty && isDeepStrictEqual(h.project,input));
  h.redo();
  h.redo();
  assert.ok(isDeepStrictEqual(h.project,project));
  const loaded=JSON.parse(JSON.stringify(h.project));
  const label='二楼雕花床',delta=[0,.375];
  const next=confirm(publish(loaded,3,delta,label),{action:'update',blueprintId});
  assert.deepEqual(next.report.summary,{eligible:18,modified:1,conflicts:0,pinned:0});
  for(const {ownerId:id} of city.instances) {
    assert.equal(owner(next.project,id).version,4);
    const expected=id===ownerId?bed(loaded):translate(bed(loaded,id),delta);
    assert.deepEqual(bed(next.project,id),{...expected,label});
  }
  const reset=confirm(next.project,{action:'reset',...field}).project;
  assert.deepEqual(owner(reset).pins,{});
  assert.deepEqual(bed(reset),{...translate(translate(bed(input),override.masterMove),delta),label});
  assert.deepEqual(item(reset,stairId),item(input,stairId));
});

test('不重复移动，不覆盖本户已有手改，也不自动处理另一户的冲突',()=>{
  const local=editLoftBed(v2);
  assert.throws(()=>editLoftBed(local),/版本/);
  assert.throws(()=>updateLoftBeds(v2),/版本/);
  assert.throws(()=>editLoftBed({...local,version:v2.version}),/已有修改/);
  const second=city.instances.find(i=>i.ownerId!==ownerId);
  const other=bed(local,second.ownerId);
  Object.assign(other,translate(other,[0,.375]));
  const before=JSON.stringify(local);
  assert.throws(()=>updateLoftBeds(local),/其他手改/);
  assert.ok(JSON.stringify(local)===before);
});
