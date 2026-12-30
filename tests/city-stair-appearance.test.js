import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import city from '../素材库/百户朱漆楼梯.json' with { type:'json' };
import { editorAppearance, mapAppearance } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { flightTag, rememberStairSources, resolveStairSources, stairSlots, stairSources } from '../deployment/local-server/stair-sources.mjs';
import { buildP8Fixture } from '../scripts/map-p8-fixtures.mjs';
import { imageStore } from '../src/map-editor/assets.js';
import { blueprintRequest } from '../src/map-editor/blueprint.js';
import { readComposition } from '../src/map-editor/composition.js';
import { designDiff, mergeDesign } from '../src/map-editor/design-diff.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectEditorImage } from '../src/map-editor/image-source.js';
import { editHistory } from '../src/map-editor/project.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive, rewriteMapArchiveResources } from '../src/packages/map-archive.js';

// One real editor export for all cases. The test revision comes from a different
// recipe and is injected at the materials boundary, never written to the library.
const {project,bytes}=await buildP8Fixture('city100');
const base=inspectMapArchive(bytes);
const ids=city.instances.map(row=>row.objectId);
const slots=stairSlots.map(key=>city.slots[key].assetId);
const pair=id=>Promise.all([editorMaterials(id),editorMaterials(id+'-down')]);
const oak=await pair('kit-stair-oak'), stone=await pair('kit-stair-stone');
const rows=structuredClone((await editorMaterials()).filter(row=>slots.includes(row.id)));
for(const row of rows)row.imageId=oak[slots.indexOf(row.id)].id;
const materials=async id=>id?oak[slots.indexOf(id)]:rows;
const flights=p=>p.objects.filter(o=>o.kind==='stair');
function installed(archive) {
  const {manifest,fingerprint}=archive;
  const map=prepareMapPackage({...rewriteMapArchiveResources(archive,manifest),manifest,fingerprint},
    {source:'installed-map-package'});
  rememberStairSources(map,archive);
  return map;
}

async function verify(archive,protectedIds) {
  const map=installed(archive);
  const expected=ids.filter(id=>!protectedIds.includes(id));
  assert.deepEqual(stairSources(map)?.map(row=>row.objectId),expected);
  const view=await mapAppearance(map,map,{materials});
  assert.ok(view!==map);
  assert.ok(await mapAppearance(map,map,{materials,original:true})===map);
  for(const key of Object.keys(map))if(!['svg','createSvg'].includes(key))assert.ok(view[key]===map[key],key);
  assert.equal(view.createSvg(),view.svg);
  for(const image of oak)assert.equal(view.svg.split(image.data).length-1,1);
  for(const id of ids)for(const [i,slot] of stairSlots.entries()){
    const tag=flightTag(city,id,slot);
    const start=map.svg.indexOf(tag);
    assert.ok(start>=0,id);
    const original=map.svg.slice(start,map.svg.indexOf('</g>',start)+4);
    if(protectedIds.includes(id))assert.ok(view.svg.includes(original),id+' '+slot+' must keep its original face');
    else {
      const pos=view.svg.indexOf(tag);
      assert.ok(pos>=0 && view.svg.slice(pos,view.svg.indexOf('</g>',pos))
        .includes('href="#appearance-'+city.recipeId+'-'+i+'"'),id+' '+slot);
    }
  }
}

function edited() {
  const p=structuredClone(project);
  p.version='1.0.1';
  p.images.push(...stone.map((image,i)=>({...image,label:'stone '+i})));
  return p;
}

test('百户原包 18 段两面共用两张新图，单改任意一户后只有该户保留自定义外观',async()=>{
  assert.equal(ids.length,18);
  assert.deepEqual(flights(project).map(o=>o.id).sort(),[...ids].sort());
  assert.equal(resolveStairSources(base)?.length,18);
  await verify(base,[]);
  const p=edited(),target=flights(p)[13];
  Object.assign(target,{texture:stone[0].id,alternate:stone[1].id});
  const archive=inspectMapArchive(await buildProjectArchive(p));
  assert.deepEqual(archive.data.portals,base.data.portals);
  await verify(archive,[target.id]);
});

function mixedProject() {
  const p=edited(),items=flights(p);
  const owner=i=>p.instances.find(v=>v.mapping.stairs===items[i].id);
  items[2].texture=stone[0].id;
  items[5].alternate=stone[1].id;
  // Reuse both a custom flight's image and an asset that must stay in the original inventory.
  items[7].texture=stone[0].id;
  items[7].alternate=items[1].texture;
  items[8].locked=true;
  owner(10).pins.stairs=['alternate'];
  owner(11).pinned=true;
  owner(12).linked=false;
  delete items[16].texture;
  delete items[16].alternate;
  return {p,fixed:[2,5,7,8,10,11,12,16].map(i=>items[i].id)};
}

test('手改单面、复用图片、锁定、固定、取消关联或改回矢量楼梯均保护该户两面',async()=>{
  const {p,fixed}=mixedProject();
  const archive=inspectMapArchive(await buildProjectArchive(p));
  await verify(archive,fixed);
  const current=readComposition(base.manifest,base.files);
  const target=readComposition(archive.manifest,archive.files);
  const {groups}=designDiff(current,target);
  assert.deepEqual(groups.map(g=>g.id).sort(),[...fixed].sort());
  assert.ok(groups.every(g=>g.ids.length===1 && !g.problems.length));
  // A pin must survive review even when the stored images are identical.
  const pinned=flights(p)[10].id;
  const next=mergeDesign(current,target,groups.filter(g=>g.id===pinned));
  assert.equal(next.owners.get(pinned).fixedArt,true);
  assert.deepEqual(next.project.objects,current.project.objects);
  const options={reverse:{ids:[pinned]},expected:next};
  const back=designDiff(next,current,options);
  assert.deepEqual(back.groups.map(g=>[g.id,g.problems]),[[pinned,[]]]);
  assert.deepEqual(mergeDesign(next,current,back.groups,options).owners,current.owners);
});

test('非同源包、通行变化、自定义 SVG 和残缺的装配记录不套用楼梯外观',async()=>{
  const {data,svg,files,manifest}=base;
  const assets=new Map([...files].filter(([path])=>path.startsWith('assets/')));
  const modified=patch=>inspectMapArchive(buildMapArchive({data,svg,assets,metadata:{composition:manifest.composition},...patch}));
  const custom=svg.replace(flightTag(city,ids[4],'alternate'),'<g data-landing-for="'+ids[4]+'" opacity=".6">');
  const portals=data.portals.map((row,i)=>i?row:{...row,bidirectional:false});
  let lookups=0;
  const never=()=>{lookups++;throw Error('unexpected lookup')};
  for(const candidate of [
    modified({data:{...data,id:'editor-unrelated'}}),
    modified({data:{...data,portals}}),
    modified({svg:custom}),
    modified({metadata:{}}),
  ]){
    assert.equal(resolveStairSources(candidate),undefined);
    const map=installed(candidate);
    assert.ok(await mapAppearance(map,map,{materials:never})===map);
  }
  assert.equal(await editorAppearance('editor-unrelated',never),null);
  assert.equal(lookups,0);
});

test('素材缺面或两面混用一图时，运行时和编辑器均保留内嵌原图',async()=>{
  const map=installed(base);
  for(const damaged of [
    id=>id===slots[1]?null:materials(id),
    id=>id?oak[0]:rows.map(row=>({...row,imageId:oak[0].id})),
  ]){
    assert.ok(await mapAppearance(map,map,{materials:damaged})===map);
    assert.equal(await editorAppearance(city.mapId,damaged),null);
  }
});

test('编辑器替换只影响预览，按当前历史记录重新判断两面，撤销和重做不改原图',async t=>{
  const appearance=await editorAppearance(city.mapId,materials);
  assert.equal(appearance.keys.length,18);
  // Node has Blob URLs but no browser Image. Check the actual image headers here.
  const previous=globalThis.Image;
  globalThis.Image=class {
    async decode(){
      const {asset}=inspectEditorImage(await resolveObjectURL(this.src).arrayBuffer());
      this.naturalWidth=asset.width;
      this.naturalHeight=asset.height;
    }
  };
  const store=imageStore(async (url,opts)=>{
    if(opts.method==='POST')return {ok:true,json:()=>inspectEditorImage(opts.body)};
    assert.equal(url,'/api/manage/maps/materials?appearance='+city.mapId);
    return {ok:true,json:()=>appearance};
  });
  t.after(()=>{
    store.close();
    if(previous===undefined)delete globalThis.Image;
    else globalThis.Image=previous;
  });
  const history=editHistory(project), {p,fixed}=mixedProject();
  const before=JSON.stringify(project);
  await store.restore(project);
  function check(protectedIds){
    const show=store.stairs(history.project);
    for(const o of flights(history.project)){
      const shown=show(o);
      if(protectedIds.includes(o.id))assert.equal(shown,o);
      else assert.deepEqual(shown,{...o,texture:oak[0].id,alternate:oak[1].id});
    }
  }
  check([]);
  const {id:blueprintId,version,sourceId}=city.blueprint;
  const draft=blueprintRequest(project,{action:'checkout',blueprintId,version}).project;
  await store.restore(draft);
  assert.equal(store.stairs(draft),undefined);
  // Cancelling a checkout returns to the parent's history without another restore.
  store.prune(history.imageIds());
  for(const image of oak)assert.ok(store.url(image.id));
  check([]);
  const resized={...project,floors:project.floors.map((f,i)=>i?f:{...f,height:f.height+1})};
  assert.equal(store.stairs(resized),undefined);
  const altered=structuredClone(project);
  const master=altered.blueprints.find(b=>b.id===blueprintId && b.version===version);
  const stair=master.objects.find(o=>o.id===sourceId);
  stair.alternate=stair.texture;
  assert.equal(store.stairs(altered),undefined);
  history.apply(p);
  check(fixed);
  history.undo();
  check([]);
  history.redo();
  check(fixed);
  assert.ok(JSON.stringify(project)===before);
  assert.ok(!history.project.images.some(img=>oak.some(a=>a.id===img.id)));
});
