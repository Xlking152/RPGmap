import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { readComposition } from '../src/map-editor/composition.js';
import { designDiff, mergeDesign } from '../src/map-editor/design-diff.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { projectDesignDamage } from '../src/scene/design-damage.js';
import { deriveSceneState } from '../src/engine/state.js';
import { polygonBounds } from '../src/engine/geometry.js';

const id='copy-wall', blueprintId='bp-wall', anchor=[10,10];
const copy=value=>JSON.parse(JSON.stringify(value));

// Place the same untextured wall about its midpoint in two real map editions.
// Nothing except the published owner's orientation distinguishes a reflected
// vertical wall, or a half turn from a simple endpoint edit.
function editions(vertical) {
  const wall={id:'wall',kind:'wall',material:'brick',thickness:1,
    start:vertical?[10,5]:[5,10],end:vertical?[10,15]:[15,10]};
  const input={...newProject(),id:'editor-turn',name:'墙体朝向',grid:{cols:20,rows:20,meters:1},objects:[wall]};
  const {project:source}=blueprintRequest(input,{action:'sample',blueprintId,name:'砖墙',ids:['wall'],anchor});
  return async (version,{swap,...orientation}={})=>{
    const {project}=blueprintRequest({...source,version,objects:[]},
      {action:'place',blueprintId,instanceId:'copy',anchor,...orientation});
    const [item]=project.objects;
    if (swap) [item.start,item.end]=[item.end,item.start];
    const {data,svg,manifest,files}=inspectMapArchive(await buildProjectArchive(project));
    return {...readComposition(manifest,files),map:prepareMapPackage({...data,svg})};
  };
}

function damage(map,vertical) {
  const scene={id:'trial',tokens:[],sceneEvents:[],featureStates:{},fields:[],lights:[]};
  const points=vertical?rectangle([9.3,7.5],[9.8,8.5]):rectangle([7.5,9],[8.5,11]);
  const request={version:4,mode:'breach',floorId:'L4-1',scope:'one',featureId:id,
    origin:vertical?{x:9.6,y:8}:{x:8,y:10},shape:'polygon',points};
  const {event,conflicts}=previewEnvironment(scene,map,request,'env-act-1');
  assert.deepEqual(conflicts,[]);
  assert.ok(event);
  return {...scene,sceneEvents:[copy(event)]};
}

function bounds(scene) {
  const {clipHits}=deriveSceneState(scene.sceneEvents);
  assert.deepEqual(clipHits.map(h=>h.featureId),[id]);
  const {minX,minY,maxX,maxY}=polygonBounds(clipHits[0].polygon);
  return [minX,minY,maxX,maxY].map(n=>+n.toFixed(6));
}

function apply(scene,current,target,options={scope:'structure'}) {
  const {groups}=designDiff(current,target,options);
  assert.deepEqual(groups.map(g=>g.id),[id]);
  assert.deepEqual(groups[0].ids,[id]);
  assert.deepEqual(groups[0].problems,[]);
  const merged=mergeDesign(current,target,groups,options);
  assert.deepEqual(merged.project.objects,target.project.objects);
  assert.deepEqual(merged.owners,target.owners);
  const change=projectDesignDamage(scene,current.map,target.map,{transforms:merged.transforms});
  assert.deepEqual(change.conflicts,[]);
  assert.deepEqual(change.sceneEvents.map(e=>e.id),scene.sceneEvents.map(e=>e.id));
  return {scene:{...scene,sceneEvents:copy(change.sceneEvents)},layout:{...merged,map:target.map}};
}

for (const [title,orientation,expected] of [
  ['竖墙沿自身中线镜像，未贯通缺口换侧',{mirror:true},[10.2,7.5,10.5,8.5]],
  ['横墙原地旋转 180°，破口从 30% 移至 70%',{turn:2},[11.5,9.5,12.5,10.5]],
  ['只对调横墙端点编号，破口留在原址',{swap:true},[7.5,9.5,8.5,10.5]],
]) test('P7 设计修正与撤回 · '+title,async()=>{
  const vertical=!!orientation.mirror, publish=editions(vertical);
  const original=await publish('1.0.0'), revised=await publish('1.1.0',orientation);
  const [a]=original.project.objects,[b]=revised.project.objects;
  assert.deepEqual(b,vertical?a:{...a,start:a.end,end:a.start});
  const scene=damage(original.map,vertical);
  const initial=vertical?[9.5,7.5,9.8,8.5]:[7.5,9.5,8.5,10.5];
  assert.deepEqual(bounds(scene),initial);
  const applied=apply(scene,original,revised);
  assert.deepEqual(bounds(applied.scene),expected);
  assert.equal(applied.layout.versions.get(id),'1.1.0');
  const undone=apply(applied.scene,applied.layout,original,{reverse:{ids:[id]},expected:applied.layout});
  assert.deepEqual(bounds(undone.scene),initial);
  assert.deepEqual(undone.layout.versions,original.versions);
});
