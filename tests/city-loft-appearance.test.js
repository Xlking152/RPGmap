import assert from 'node:assert/strict';
import test from 'node:test';
import city from '../素材库/百户朱漆楼梯.json' with { type:'json' };
import loft from '../素材库/百户夹楼.json' with { type:'json' };
import { editLoftBed, updateCityLoft, updateLoftBeds } from '../scripts/map-city-loft.mjs';
import { buildP8Fixture } from '../scripts/map-p8-fixtures.mjs';
import { editorAppearance, mapAppearance } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { flightTag, rememberStairSources, resolveStairSources, stairSlots } from '../deployment/local-server/stair-sources.mjs';
import { imageStore } from '../src/map-editor/assets.js';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { mapComposition, readComposition } from '../src/map-editor/composition.js';
import { designDiff, mergeDesign } from '../src/map-editor/design-diff.js';
import { assembleProject, buildProjectArchive } from '../src/map-editor/export.js';
import { editHistory } from '../src/map-editor/project.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive, mapFileHash, rewriteMapArchiveResources } from '../src/packages/map-archive.js';

// Use the actual P8 project and the same successive selections as the GM.
// No private saved game, prior test output, or replacement library on disk.
const {project,bytes}=await buildP8Fixture('city100');
const original=inspectMapArchive(bytes);
const manual=city.instances.find(r=>r.lot===loft.override.lot).objectId;
const remaining=city.instances.filter(r=>r.objectId!==manual);
const stoneProject=structuredClone(project);
stoneProject.version=city.normalizedLoft.priorArtVersion;
const stone=stoneProject.objects.find(o=>o.id===manual);
const oak=new Map();
for (const key of stairSlots) {
  const suffix=key==='texture'?'':'-down';
  const image=await editorMaterials('kit-stair-stone'+suffix);
  stoneProject.images.push({...image,label:'石阶'+suffix});
  stone[key]=image.id;
  oak.set(city.slots[key].assetId,await editorMaterials('kit-stair-oak'+suffix));
}
const rows=(await editorMaterials()).filter(o=>oak.has(o.id)).map(o=>({...o,imageId:oak.get(o.id).id}));
const materials=async id=>id?oak.get(id):rows;
const {project:updated}=updateCityLoft(stoneProject);
const direct=inspectMapArchive(await buildProjectArchive(updated));
const layout=archive=>readComposition(archive.manifest,archive.files);
const base=layout(original),one=layout(inspectMapArchive(await buildProjectArchive(stoneProject)));
const before=mergeDesign(base,one,designDiff(base,one).groups);
const target=layout(direct);
const {groups}=designDiff(before,target,{scope:'all'});
const after=mergeDesign(before,target,groups);
async function sceneArchive(state) {
  const parts=await assembleProject(state.project);
  const composition={...mapComposition(state.project,parts.assets,state.owners),sceneRevision:true,
    ...(state.versions.size && {adopted:Object.fromEntries([...state.versions].sort(([a],[b])=>a.localeCompare(b)))})};
  const version='design-'+mapFileHash(Buffer.from(JSON.stringify([composition,parts.data,parts.svg]))).slice(0,32);
  return inspectMapArchive(buildMapArchive({...parts,data:{...parts.data,version},metadata:{composition}}));
}
const scene=await sceneArchive(after);
const beds=updated.instances.filter(i=>i.blueprintId===loft.blueprintId).map(i=>i.mapping[loft.sourceId]);
const localBed=updated.instances.find(i=>i.mapping.stairs===manual).mapping[loft.sourceId];
const otherBeds=beds.filter(id=>id!==localBed);
const local=editLoftBed(updated);
const {project:final}=updateLoftBeds(local);
const changed=inspectMapArchive(await buildProjectArchive(local));
const retained=inspectMapArchive(await buildProjectArchive(final));
const uniform=blueprintRequest({...updated,blueprints:final.blueprints},{action:'update',
  blueprintId:loft.blueprintId,version:loft.override.version}).project;
uniform.version=loft.override.projectVersion;

function adopt(from,to,ids,undo=false) {
  const options=undo?{reverse:{ids},expected:from}:{scope:'all'};
  const {groups}=designDiff(from,to,options);
  assert.deepEqual(groups.map(g=>g.id).sort(),[...ids].sort());
  assert.ok(groups.every(g=>!g.problems.length));
  return mergeDesign(from,to,groups,options);
}
const oneBed=adopt(after,layout(changed),[localBed]);
const rest=adopt(oneBed,layout(retained),otherBeds);
const finalScene=await sceneArchive(rest);

async function checkStone(archive) {
  assert.deepEqual(resolveStairSources(archive),remaining);
  const {manifest,fingerprint}=archive;
  const map=prepareMapPackage({...rewriteMapArchiveResources(archive,manifest),manifest,fingerprint},
    {source:'installed-map-package'});
  rememberStairSources(map,archive);
  const view=await mapAppearance(map,map,{materials});
  assert.ok(view!==map && view.portals===map.portals && view.features===map.features);
  for(const [index,slot] of stairSlots.entries()) {
    assert.equal(view.svg.split('href="#appearance-'+city.recipeId+'-'+index+'"').length-1,17);
    const start=map.svg.indexOf(flightTag(city,manual,slot));
    const group=map.svg.slice(start,map.svg.indexOf('</g>',start)+4);
    assert.ok(start>=0 && group.includes(stone[slot]) && view.svg.includes(group));
  }
  assert.equal(await mapAppearance(map,map,{original:true,materials}),map);
}

test('整图导出与战役仅采用 18 张床分别认证，两者都保留第 14 户石阶和原版入口',async()=>{
  assert.deepEqual(groups.map(g=>g.id).sort(),[...beds].sort());
  assert.equal(beds.length,18);
  assert.equal(after.versions.get(manual),stoneProject.version);
  assert.equal(after.owners.get(manual).version,loft.fromVersion);
  assert.equal(target.owners.get(manual).version,loft.version);
  assert.deepEqual(after.project.objects,target.project.objects);
  for(const archive of [direct,scene,changed,retained,finalScene]) await checkStone(archive);
});

test('全朱漆、石阶版、v2 各自开场及两次修正的旧战役可直达 v3，撤回恢复各自来源',async()=>{
  const {directStone}=city.normalizedLoft;
  assert.equal(directStone.recipeId,'kit-stair-stone');
  for (const slot of stairSlots) assert.equal('img-'+directStone[slot],stone[slot]);
  const next=layout(retained);
  for (const from of [base,one,target,before,after]) {
    const ids=from===base?[...beds,manual]:beds;
    const state=adopt(from,next,ids);
    assert.ok(beds.every(id=>state.versions.get(id)===final.version &&
      state.owners.get(id).version===loft.override.version));
    assert.equal(state.versions.get(manual),from===base?final.version:from.versions.get(manual));
    assert.deepEqual(state.project.objects,final.objects);
    const archive=await sceneArchive(state);
    await checkStone(archive);
    const reset=adopt(layout(archive),from,ids,true);
    assert.deepEqual(reset.versions,from.versions);
    assert.deepEqual(reset.owners,from.owners);
    const back=await sceneArchive(reset);
    assert.equal(back.fingerprint,(await sceneArchive(from)).fingerprint);
    assert.deepEqual(resolveStairSources(back),from===base?city.instances:remaining);

    // Even a valid new scene ID cannot supply a missing adoption or a wrong owner.
    const missing=new Map(state.versions), wrong=new Map(state.owners);
    missing.delete(localBed);
    wrong.set(localBed,{...wrong.get(localBed),version:loft.version});
    for (const mismatch of [{versions:missing},{owners:wrong}])
      assert.equal(resolveStairSources(await sceneArchive({...state,...mismatch})),undefined);
  }
});

test('直达 v3 拒绝错配石阶、额外固定、错户、错误来源与冒用修订号',async()=>{
  const next=layout(retained), ids=[...beds,manual];
  const state=adopt(base,next,ids);
  const swapped={...state.project,objects:state.project.objects.map(o=>o.id===manual?
    {...o,texture:o.alternate,alternate:o.texture}:o)};
  const fixed=new Map(state.owners), other=remaining[0].objectId;
  fixed.set(other,{...fixed.get(other),fixedArt:true});
  const absent=new Map(state.versions), bad=new Map(state.versions), unknown=new Map(state.versions);
  absent.delete(manual);
  bad.set(manual,loft.projectVersion);
  unknown.set(other,final.version);
  for (const mismatch of [{project:swapped},{owners:fixed},{versions:absent},{versions:bad},{versions:unknown}])
    assert.equal(resolveStairSources(await sceneArchive({...state,...mismatch})),undefined);
  const archive=await sceneArchive(state);
  archive.manifest.version=archive.data.version='design-'+'0'.repeat(32);
  assert.equal(resolveStairSources(archive),undefined);
});

test('第 14 户手改后其余 17 户跟随母版，GM 分两次撤回保留各步楼梯归属',async()=>{
  assert.equal(rest.versions.get(localBed),loft.override.localVersion);
  assert.equal(rest.owners.get(localBed).version,loft.version);
  assert.ok(otherBeds.every(id=>rest.versions.get(id)===loft.override.projectVersion &&
    rest.owners.get(id).version===loft.override.version));
  assert.deepEqual(rest.project.objects,final.objects);
  const undo=adopt(rest,oneBed,otherBeds,true);
  const reset=adopt(undo,after,[localBed],true);
  const interim=await sceneArchive(oneBed);
  assert.deepEqual(resolveStairSources(interim),remaining);
  assert.equal((await sceneArchive(undo)).fingerprint,interim.fingerprint);
  assert.equal((await sceneArchive(reset)).fingerprint,scene.fingerprint);
  // The GM can also start from an installed v2 map instead of an earlier scene.
  const fromV2=adopt(target,layout(changed),[localBed]);
  assert.deepEqual(resolveStairSources(await sceneArchive(fromV2)),remaining);
  assert.deepEqual(resolveStairSources(await sceneArchive(adopt(fromV2,target,[localBed],true))),remaining);
});

test('从全朱漆基准独立重算每种布局的完整凭据，床位与楼梯手改互不绑定',async()=>{
  const rose=project.objects.find(o=>o.id===manual);
  for(const [name,p] of Object.entries({local,retained:final,uniform})) {
    const allRose={...p,images:project.images,objects:p.objects.map(o=>o.id===manual?rose:o)};
    const raw=inspectMapArchive(await buildProjectArchive(allRose));
    assert.deepEqual(resolveStairSources(raw),city.instances);
    const assets=new Map([...raw.files].filter(([name])=>name.startsWith('assets/')));
    const composition=mapComposition({...allRose,version:project.version},assets,target.owners);
    const baseline=buildMapArchive({data:{...raw.data,version:project.version},svg:raw.svg,assets,metadata:{composition}});
    assert.equal(inspectMapArchive(baseline).fingerprint,city.normalizedLoft.layouts[name]);
  }
  const pure=layout(inspectMapArchive(await buildProjectArchive(uniform)));
  assert.deepEqual(resolveStairSources(await sceneArchive(adopt(after,pure,beds))),remaining);
});

test('其他工程版本、改规则、床位或归属错配、缺失采用记录均回退',()=>{
  for(const [source,change] of [
    [direct,a=>{a.manifest.version=a.manifest.composition.layout.version=a.data.version='1.0.3';}],
    [direct,a=>{a.data.portals[0].bidirectional=false;}],
    [direct,a=>{a.manifest.composition.layout.objects.find(o=>o.id===beds[0]).points[0][0]+=.1;}],
    [direct,a=>{a.manifest.composition.owners[beds[0]].id=a.manifest.composition.owners[beds[1]].id;}],
    [scene,a=>{a.manifest.composition.owners[manual].version=loft.version;}],
    [scene,a=>{delete a.manifest.composition.adopted[beds[0]];}],
    [scene,a=>{a.manifest.composition.adopted[beds[0]]='1.0.3';}],
    [scene,a=>{a.manifest.composition.sceneRevision=false;}],
    [retained,a=>{a.manifest.version=a.data.version=a.manifest.composition.layout.version='1.0.5';}],
    [changed,a=>{a.manifest.composition.owners[manual].version=loft.override.version;}],
    [retained,a=>{a.manifest.composition.owners[localBed].version=loft.version;}],
    [retained,a=>{a.data.portals[0].widthMeters+=.25;}],
    [retained,a=>{a.svg+=' ';}],
    [finalScene,a=>{a.manifest.composition.owners[localBed].version=loft.override.version;}],
    [finalScene,a=>{delete a.manifest.composition.adopted[otherBeds[0]];}],
    [finalScene,a=>{a.manifest.composition.adopted[localBed]=loft.override.projectVersion;}],
    [finalScene,a=>{a.manifest.composition.adopted[manual]=loft.override.localVersion;}],
    [finalScene,a=>{a.manifest.composition.adopted['other-object']=loft.projectVersion;}],
  ]) {
    const {data,svg,manifest}=source;
    const candidate=structuredClone({data,svg,manifest});
    change(candidate);
    assert.equal(resolveStairSources(candidate),undefined);
  }
});

test('编辑器按户识别 v1 至 v3 和未登记母版，撤回及重做保持双面',async t=>{
  const previous=globalThis.Image;
  globalThis.Image=class { naturalWidth=512; naturalHeight=208; async decode(){} };
  const appearance=await editorAppearance(city.mapId,materials);
  const store=imageStore(async()=>({ok:true,json:async()=>appearance}));
  const legacy=imageStore(async()=>({ok:true,json:async()=>({...appearance,revision:undefined})}));
  t.after(()=>{
    store.close();legacy.close();
    if(previous===undefined)delete globalThis.Image;
    else globalThis.Image=previous;
  });
  await store.restore({...stoneProject,images:[]});
  await legacy.restore({...stoneProject,images:[]});
  const history=editHistory(stoneProject);
  const followed=(p,images=store)=>{
    const show=images.stairs(p);
    return p.objects.filter(o=>o.kind==='stair' && show && show(o)!==o).map(o=>o.id);
  };
  const expected=remaining.map(r=>r.objectId);
  assert.deepEqual(followed(stoneProject,legacy),expected);
  assert.deepEqual(followed(updated,legacy),[]);
  assert.deepEqual(followed(history.project),expected);
  for(const p of [updated,local,final,uniform]) {
    history.apply(p);
    assert.deepEqual(followed(history.project),expected);
  }
  history.undo();
  assert.deepEqual(followed(history.project),expected);
  history.redo();
  assert.deepEqual(followed(history.project),expected);
  const mixed=structuredClone(final);
  const [a,b,c]=remaining.map(r=>mixed.instances.find(i=>i.id===r.ownerId));
  b.version=loft.fromVersion;
  c.version=loft.override.version+1;
  a.mapping[loft.sourceId]=b.mapping[loft.sourceId];
  assert.deepEqual(followed(mixed),expected.filter(id=>id!==a.mapping.stairs && id!==c.mapping.stairs));
  const master=mixed.blueprints.find(bp=>bp.id===loft.blueprintId && bp.version===loft.override.version);
  master.objects.find(o=>o.id===loft.sourceId).points[0][0]+=.1;
  assert.deepEqual(followed(mixed),[b.mapping.stairs]);
});
