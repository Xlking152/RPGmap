import test from 'node:test';
import assert from 'node:assert/strict';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { catalogue,buildPrefabProject } from '../scripts/map-prefabs.mjs';
import { samplePlans } from '../scripts/map-prefab-samples.mjs';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { newProject,rectangle,validateProject,editHistory } from '../src/map-editor/project.js';
import { usedImages } from '../src/map-editor/assets.js';
import { preparePrefab,prefabPatch,prefabs,replacePrefabArt } from '../src/map-editor/prefabs.js';
import { transformObjects,changeTerrain } from '../src/map-editor/objects.js';
import { inspectProject,draftMap,walkingTest } from '../src/map-editor/inspection.js';
import { assembleProject,buildProjectArchive } from '../src/map-editor/export.js';
import { planProject } from '../src/map-editor/architecture.js';
import { fillMissingMaterials } from '../src/map-editor/materials.js';
import { sides } from '../src/map-editor/openings.js';
import { validateDoorInteraction } from '../src/interaction/door-authority.js';
import { getFeatureState } from '../src/interaction/feature-state.js';
import { featureControlTitle } from '../src/interaction/control-model.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { inspectLineOfSight } from '../src/spatial/kernel.js';
import { drawFixture } from '../src/map-editor/fixture-art.js';

const rows=await editorMaterials(), presets=prefabs(rows);
const byId=id=>rows.find(r=>r.id===id);
const store={library:editorMaterials,material:async e=>({...await editorMaterials(e.id),label:e.purpose})};
const kit=id=>preparePrefab(rows,store,presets.find(p=>p.id===id));
const point=(x,y,floorId='L4-1')=>({id:'probe',actorId:'tester',placement:'map',x,y,diameterMeters:1,
  elevationMeters:floorId==='upper'?3:0,floorId});
const scene=(featureStates={})=>({id:'world',tokens:[],sceneEvents:[],featureStates});
const build=placements=>buildPrefabProject({id:'editor-art-check',placements});
const upper={floorId:'upper'};
const hall={preset:'floor-oak',id:'hall',points:rectangle([3,3],[18,15])};
const spawn={preset:'spawn',at:[6,19],radius:4};
const flight={preset:'kit-stair-oak',id:'flight',start:[6,9],end:[10.5,9]};

function building(extra=[],stairs=flight) {
  return buildPrefabProject({id:'editor-p55-stairs',floors:[{id:'L4-1',n:1,height:3},{id:'upper',n:2,height:3}],
    placements:[spawn,hall,{...hall,id:'loft',...upper},stairs,...extra]});
}

test('P5.5 catalogue has unique, resolvable, data-only recipes, including all new images',async()=>{
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  assert.equal(new Set(presets.map(p=>p.id)).size,presets.length);
  const used=new Set();
  for (const p of await catalogue()) {
    assert.ok(p.name && p.info && p.group && p.art.length,p.id);
    assert.ok(!byId(p.preview || p.files.texture).companion);
    for(const art of p.art) {
      assert.ok(art.width>0 && art.height>0 && !art.data);
      assert.equal(!!byId(art.id).companion,['leaf','alternate'].includes(art.state) ||
        (p.item.kind==='door' && art.state==='ruin'));
      used.add(art.id);
    }
    assert.ok(['door','window','stair','light'].includes(p.item.kind)===!!p.files.alternate);
    assert.equal(p.item.kind==='door' && !p.item.lift && !p.item.slide,!!p.files.leaf);
    if(p.item.lift || p.item.slide) assert.ok(p.item.kind==='door' && p.files.ruin && !(p.item.slide && p.item.lift));
  }
  assert.ok(rows.filter(e=>e.id.startsWith('kit-')).every(e=>used.has(e.id)));
  assert.deepEqual((await catalogue({theme:'song-east',group:'交通',query:'楼梯'})).map(p=>p.id),['kit-stair-rose']);
  assert.ok((await catalogue({theme:'neutral-nature'})).some(p=>p.id==='field-oil'));
  assert.equal(await editorMaterials('../kit-lantern'),null);
  await assert.rejects(build([{preset:'nonexistent'}]),/未收录/);
  await assert.rejects(build([{preset:'kit-tent',at:[1,1],texture:'unauthorized'}]),/预制编号/);
});

test('P5.5 shelf placement is atomic and repeated use, rotation, copy and undo share the original images', async()=>{
  const history=editHistory(), bed=await kit('cf-l4-bed-single-inn');
  const add=(id,at)=>history.apply(prefabPatch(history.project,bed,[{id,at}]));
  add('a',[7,8]);
  add('b',[10,8]);
  assert.equal(history.project.images.length,2);
  const original=history.project;
  assert.throws(()=>add('off-map',[0,0]));
  assert.equal(history.project,original);
  const {objects}=transformObjects(original,new Set(['b']),'rotate');
  assert.equal(objects[1].tileAngle,90);
  history.apply({objects});
  const copied=transformObjects(history.project,new Set(['b']),'copy',[3,0]);
  history.apply({objects:copied.objects});
  assert.equal(history.project.objects.length,3);
  assert.equal(usedImages(history.project).length,2);
  for(let i=0;i<4;i++) history.undo();
  assert.equal(history.project.objects.length,0);
  assert.equal(usedImages(history.project).length,0);
  for(let i=0;i<4;i++) history.redo();
  assert.equal(history.project.objects.length,3);
  assert.equal(history.project.images,original.images);
  const bad={material:async()=>({...bed.images[0],id:'wrong'})};
  await assert.rejects(preparePrefab(rows,bad,bed.recipe),/变化/);
  await assert.rejects(preparePrefab(rows.filter(e=>e.id!=='kit-song-glass'),store,presets.find(k=>k.id==='kit-song-shutters')),/缺少/);
});

test('P5.5 existing objects keep manual art, locked hosts, rules and geometry when matching a theme',async()=>{
  const base=await build([hall,flight,{preset:'kit-campfire',at:[6,5],bright:2.2,dim:3.6,lit:false},
    {preset:'map-wall-brick',id:'wall',start:[3,15],end:[18,15]},
    {preset:'kit-iron-door',wallId:'wall',offset:5.25,bolted:true},
    {preset:'kit-iron-shutters',wallId:'wall',offset:9.75}]);
  const objects=base.objects.map(({texture,ruin,alternate,leaf,...o})=>o);
  const p={...base,objects,images:[],theme:'song-east'};
  const result=await fillMissingMaterials(p,store), matched=validateProject({...p,...result.patch});
  const [slab,stairs,lamp,wall,door,win]=matched.objects;
  assert.deepEqual(result.missing,[]);
  assert.equal(slab.texture,byId('se-l2-song-interior-brick-floor').imageId);
  assert.equal(wall.texture,byId('kit-slate').imageId);
  assert.equal(stairs.alternate,byId('kit-stair-rose-down').imageId);
  assert.equal(lamp.alternate,byId('kit-coals-off').imageId);
  assert.deepEqual([lamp.bright,lamp.dim,lamp.lit],[2.2,3.6,false]);
  assert.equal(door.leaf,byId('kit-song-leaf').imageId);
  assert.equal(win.alternate,byId('kit-song-glass').imageId);
  assert.ok(door.bolted);
  const manual=await fillMissingMaterials({...base,theme:'song-east'},store);
  assert.equal(manual.changed,0);
  assert.equal(manual.patch.images.length,base.images.length);
  const locked={...p,objects:p.objects.map(o=>o.id==='wall'?{...o,locked:true}:o)};
  const protectedArt=await fillMissingMaterials(locked,store);
  assert.ok(protectedArt.patch.objects.slice(3).every(o=>!o.texture));
  const missing=await fillMissingMaterials(p,{...store,library:async()=>rows.filter(e=>e.id!=='kit-song-leaf')});
  assert.deepEqual(missing.missing,['kit-song-leaf']);
  assert.equal(missing.patch.objects[4].texture,undefined);
  assert.equal(missing.patch.images.length,usedImages(missing.patch).length);
  assert.equal((await fillMissingMaterials({...matched,theme:'classic-fantasy'},store)).changed,0);
});

test('P5.5 a copied storey rebinds lights and doors and carries each texture state without duplicating pixels',async()=>{
  const p=await build([spawn,hall,flight,{preset:'kit-beam',id:'wall',start:[3,15],end:[18,15]},
    {preset:'kit-song-door',id:'entry',wallId:'wall',offset:5.25},
    {preset:'se-l4-song-baxian-table',id:'table',at:[13.5,6]},
    {preset:'kit-palace',fixtureId:'table',id:'light',at:[13.5,6],lit:false}]);
  const tower={...p,...planProject(p,{action:'generate',source:'hall',first:2,last:20}).patch};
  const check=await inspectProject(tower);
  assert.equal(check.counts.checked,19,JSON.stringify(check.issues.slice(0,3)));
  assert.equal(tower.images.length,p.images.length);
  for(const o of tower.objects) {
    if(o.kind==='door') {
      assert.equal(o.leaf,byId('kit-song-leaf').imageId);
      assert.equal(tower.objects.find(w=>w.id===o.wallId).floorId,o.floorId);
    }
    if(o.kind==='light') {
      assert.equal(o.alternate,byId('kit-palace-off').imageId);
      assert.equal(tower.objects.find(t=>t.id===o.fixtureId).floorId,o.floorId);
    }
  }
  const {svg,data,assets}=await assembleProject(tower);
  assert.equal(data.lights.length,20);
  assert.ok(data.lights.every(l=>l.state==='extinguished'));
  assert.equal((svg.match(/data-lamp-for="/g)||[]).length,20);
  assert.equal((svg.match(/data-landing-for="/g)||[]).length,19);
  assert.equal(Object.keys(data.artAssets.joinery).length,20);
  assert.ok(assets.size<30);
});

test('P5.5 lava is a liquid, decorative magic does not cast, and a difficult overlay preserves its flag',async()=>{
  const p=await build([spawn,{preset:'kit-lava',id:'pool',points:rectangle([3,3],[6,6])},
    {preset:'kit-web',id:'net',points:rectangle([9,3],[12,6])},
    {preset:'kit-acid',id:'paint',points:rectangle([15,3],[18,6])}]);
  const map=await draftMap(p), pool=p.objects.find(o=>o.id==='pool');
  assert.ok(map.liquidBodies.some(l=>l.kind==='lava'));
  assert.equal(map.openingFields?.length || 0,0);
  assert.equal(changeTerrain(pool,'road').liquid,undefined);
  assert.ok(p.objects.find(o=>o.id==='net').difficult);
  assert.throws(()=>validateProject({...p,objects:[{...pool,terrain:'grass'}]}),/流体/);
  assert.throws(()=>validateProject({...p,theme:'missing'}),/主题/);
});
test('P5.5 re-skin keeps manual labels and shared pictures, clears retired catalogue states and undoes cleanly',async()=>{
  const p=await build([flight,{...flight,id:'second',label:'北楼梯',start:[8,12],end:[12,12]}]);
  const h=editHistory(p), before=await kit('kit-stair-oak'), stone=await kit('kit-stair-stone');
  for(const i of [0,1]) {
    const old=h.project.objects[i];
    h.apply(replacePrefabArt(h.project,old,stone,before.recipe));
    assert.equal(h.project.images.length,i===0?4:2);
    assert.deepEqual(h.project.objects[i].end,old.end);
  }
  assert.deepEqual(h.project.objects.map(o=>o.label),['石阶','北楼梯']);
  assert.equal(h.project.images.length,usedImages(h.project).length);
  assert.throws(()=>replacePrefabArt(h.project,{...flight,locked:true},before,stone.recipe));
  assert.throws(()=>replacePrefabArt(h.project,h.project.objects[1],{recipe:{item:{kind:'light'}}},stone.recipe));
  h.undo();
  h.undo();
  assert.deepEqual(h.project,p);
});

function minimal(k) {
  const placements=[spawn], floors=[{id:'L4-1',n:1,height:3}];
  const ground=k.stamp ? {at:[15,10]} : {points:rectangle([6,6],[18,12])};
  const window={wallId:'wall',offset:5.25};
  const geometry={ground,wall:{start:[6,6],end:[18,6]},door:window,window,light:{at:[15,10]},
    stair:{start:[9.75,8.25],end:[14.25,8.25]}};
  if (k.item.kind==='stair'||k.item.terrain==='roof') placements.push(hall);
  if (k.item.kind==='stair') {
    floors.push({id:'upper',n:2,height:3});
    placements.push({...hall,id:'upper-floor',...upper});
  }
  if(['door','window'].includes(k.item.kind)) placements.push({preset:'map-wall-stone',id:'wall',...geometry.wall});
  placements.push({preset:k.id,id:'sample',...geometry[k.item.kind]});
  return {id:'editor-check',name:k.name,placements,floors};
}

test('P5.5 every prefab validates, assembles and opens without the catalogue',async()=>{
  for(const k of presets) {
    const p=await buildPrefabProject(minimal(k));
    assert.equal(p.images?.length || 0,usedImages(p).length,k.id);
    const m=inspectMapArchive(await buildProjectArchive(JSON.parse(JSON.stringify(p))));
    const result=validateMapSource({data:m.data,svg:m.svg,assets:m.files});
    assert.ok(result.ok,k.id+JSON.stringify(result.errors));
    assert.ok(!m.svg.includes('undefined') && !m.svg.includes('blob:'),k.id);
    if(k.item.terrain==='field') assert.equal(m.data.openingFields[0].kind,k.item.effect.kind);
    if(k.stamp && ['prop','table'].includes(k.item.terrain)) {
      const f=m.data.features.find(o=>o.id==='sample');
      assert.ok(f && !f.blocksMovement && !f.blocksVision,k.id);
    }
  }
});

test('密室石门成套换图，损毁图随门保存，换回木门不带走石块，撤销恢复原图',async()=>{
  const stone=await kit('kit-crypt-door'), oak=await kit('oak-door');
  const project=await buildPrefabProject(minimal(stone.recipe));
  const history=editHistory(project);
  const door=()=>history.project.objects.find(o=>o.id==='sample');
  const {ruin,texture,alternate,leaf}=stone.art;
  assert.equal(door().width,3);
  assert.equal(door().ruin,ruin);
  const before=await assembleProject(project);
  const set=before.data.artAssets.joinery.sample;
  for(const [key,image] of Object.entries({closed:texture,open:alternate,leaf,broken:ruin})) {
    assert.ok(set[key].includes(image));
    assert.ok(before.assets.has(set[key]));
  }
  const changed=replacePrefabArt(project,door(),oak,stone.recipe);
  history.apply(changed);
  assert.equal(door().width,3);
  assert.ok(!('ruin' in door()));
  assert.ok(!history.project.images.some(image=>image.id===ruin));
  const after=await assembleProject(history.project);
  assert.equal(after.data.artAssets.joinery.sample.broken,undefined);
  assert.deepEqual(after.data.features.find(f=>f.id==='sample').geometry,
    before.data.features.find(f=>f.id==='sample').geometry);
  history.undo();
  assert.deepEqual(history.project,project);
  const missing={...project,images:project.images.filter(i=>i.id!==ruin)};
  assert.throws(()=>validateProject(missing),/工程缺少对应图片/);
  const partial={...project,objects:project.objects.map(o=>
    o.id==='sample'?{...o,texture:undefined,leaf:undefined,alternate:undefined}:o)};
  assert.throws(()=>validateProject(partial),/完整状态贴图/);
});

test('嵌石屏只沿单轴移动，导出和双扇、升降、侧滑互换都不拆套、不改门洞',async()=>{
  const screen=await kit('kit-temple-veil'),gate=await kit('kit-fort-gate'),stone=await kit('kit-crypt-door');
  const project=await buildPrefabProject(minimal(screen.recipe));
  const original=project.objects.find(o=>o.id==='sample');
  Object.assign(original,{label:'石屏',bolted:true});
  const before=await assembleProject(project),pair=before.data.artAssets.joinery.sample;
  assert.deepEqual([original.width,pair.slide,pair.lift,pair.leaf],[4.5,true,undefined,undefined]);
  for(const [state,key] of [['closed','texture'],['open','alternate'],['broken','ruin']]){
    assert.ok(pair[state].includes(screen.art[key]) && before.assets.has(pair[state]));
  }
  for(const bad of [{lift:true},{lift:false},{slide:'true'},{slide:false},{slide:undefined},
    {leaf:original.texture},{ruin:undefined},{alternate:undefined}]){
    assert.throws(()=>validateProject({...project,objects:project.objects.map(o=>o===original?{...o,...bad}:o)}),/完整状态贴图/);
  }
  const history=editHistory(project),door=()=>history.project.objects.find(o=>o.id==='sample');
  let prev=screen;
  for(const next of [gate,screen,stone,screen]){
    history.apply(replacePrefabArt(history.project,door(),next,prev.recipe));
    const now=await assembleProject(history.project);
    assert.deepEqual(now.data.features.find(f=>f.id==='sample').geometry,before.data.features.find(f=>f.id==='sample').geometry);
    assert.deepEqual([door().width,door().bolted,door().label],[4.5,true,'石屏']);
    assert.deepEqual([door().slide,door().lift,door().leaf],[next.recipe.item.slide,next.recipe.item.lift,next.art.leaf]);
    assert.ok(!history.project.images.some(a=>Object.values(prev.art).includes(a.id)));
    prev=next;
  }
  assert.deepEqual(door(),original);
  for(let i=0;i<4;i++)history.undo();
  assert.deepEqual(history.project,project);
});

test('升降闸成套保存，切换双扇门及撤销时只改变图像和开合方式',async()=>{
  const gate=await kit('kit-fort-gate'), stone=await kit('kit-crypt-door');
  const project=await buildPrefabProject(minimal(gate.recipe));
  const original=project.objects.find(o=>o.id==='sample');
  Object.assign(original,{label:'北隘',bolted:true});
  const history=editHistory(project);
  const door=()=>history.project.objects.find(o=>o.id==='sample');
  assert.equal(original.width,4.5);
  assert.equal(original.lift,true);
  assert.ok(!('leaf' in original));
  const before=await assembleProject(project);
  const set=before.data.artAssets.joinery.sample;
  assert.equal(set.lift,true);
  assert.ok(!('leaf' in set));
  for(const [state,key] of [['closed','texture'],['open','alternate'],['broken','ruin']]){
    assert.ok(set[state].includes(gate.art[key]));
    assert.ok(before.assets.has(set[state]));
  }
  for(const bad of [{ruin:undefined},{lift:undefined},{leaf:original.texture},{alternate:undefined},{lift:'true'}]){
    assert.throws(()=>validateProject({...project,objects:project.objects.map(o=>o.id==='sample'?{...o,...bad}:o)}),/完整状态贴图/);
  }
  history.apply(replacePrefabArt(project,door(),stone,gate.recipe));
  assert.equal(door().leaf,stone.art.leaf);
  assert.ok(!('lift' in door()));
  assert.deepEqual([door().label,door().width,door().bolted],['北隘',4.5,true]);
  assert.ok(!history.project.images.some(a=>Object.values(gate.art).includes(a.id)));
  const hinged=await assembleProject(history.project);
  assert.deepEqual(hinged.data.features.find(f=>f.id==='sample').geometry,
    before.data.features.find(f=>f.id==='sample').geometry);
  history.apply(replacePrefabArt(history.project,door(),gate,stone.recipe));
  assert.deepEqual(door(),original);
  assert.ok(!history.project.images.some(a=>Object.values(stone.art).includes(a.id)));
  history.undo();
  assert.equal(door().leaf,stone.art.leaf);
  history.undo();
  assert.deepEqual(history.project,project);
});

test('素材目录提供原有通用配对，单张缺失仍报告缺项，手选图片保留',async()=>{
  const pairs=Object.assign({},...rows.map(r=>r.fills));
  assert.equal(Object.keys(pairs).length,21);
  for(const [role,pair] of Object.entries(pairs)){
    assert.deepEqual(byId(pair.texture).fills[role],pair);
    assert.deepEqual(byId(pair.ruin).fills[role],pair);
  }
  assert.deepEqual(pairs.brickWall,{texture:'map-wall-brick',ruin:'l1-rampart'});
  assert.deepEqual(pairs.bridge,{texture:'cf-l4-wood-plank-floor',ruin:'l1-wharf'});
  const project={objects:[{id:'plain',terrain:'grass'},{id:'manual',terrain:'grass',texture:'selected'}]};
  const result=await fillMissingMaterials(project,{...store,library:async()=>rows.filter(r=>r.id!=='l1-meadow')});
  assert.deepEqual(result.missing,['l1-meadow']);
  assert.equal(result.patch.objects[0].texture,byId('L2-01').imageId);
  assert.equal(result.patch.objects[1].texture,'selected');
});

test('P5.5 both stair textures point at the same open landing after rotation',async()=>{
  for(const preset of ['kit-stair-rose','kit-stair-stone','kit-stair-oak']) {
    const p=await building([],{...flight,preset});
    const project={...p,...transformObjects(p,new Set(['flight']),'rotate')};
    const s=project.objects.find(o=>o.id==='flight');
    const images=[];
    for(const down of [false,true]) drawFixture(s,[],(tag,props)=>{
      assert.equal(tag,'image');
      images.push(props);
    },down,x=>x);
    assert.equal(images[0].href,byId(preset).imageId);
    assert.equal(images[1].href,byId(preset+'-down').imageId);
    assert.equal(images[0].transform,images[1].transform);
    assert.match(images[0].transform,/rotate\(90\)/);
    const report=await inspectProject(project);
    assert.equal(report.counts.checked,1,JSON.stringify(report.issues));
    const {svg}=await assembleProject(project);
    assert.match(svg,/data-landing-for="flight"/);
  }
});

test('P5.5 a valid stair endpoint is insufficient inside a sealed landing, a side exit is sufficient',async()=>{
  const wall=(start,end)=>({preset:'map-wall-wood',...upper,start,end,thickness:.2});
  const cap=wall([11.6,7.9],[11.6,10.1]),north=wall([9,7.9],[11.6,7.9]),south=wall([9,10.1],[11.6,10.1]);
  for(const walls of [[],[cap,north],[cap,south]]) {
    const p=await building(walls);
    const check=await inspectProject(p);
    assert.equal(check.counts.checked,1,JSON.stringify(check.issues));
  }
  const bad=await building([cap,north,south]);
  const m=await draftMap(bad);
  assert.equal(walkingTest(m)(scene(),point(6,9),flight.end).destination.floorId,'upper');
  const report=await inspectProject(bad);
  assert.equal(report.counts.checked,0);
  assert.ok(report.issues.some(i=>i.id==='flight'&&i.message.includes('上层梯口')));
  const base=await building([cap,north,south].map(w=>({...w,floorId:'L4-1',
    start:[16.5-w.start[0],w.start[1]],end:[16.5-w.end[0],w.end[1]]})));
  assert.ok((await inspectProject(base)).issues.some(i=>i.message.includes('下层梯口')));
});

test('P5.5 the sample buildings support walking on from the landing and returning to 1F',async()=>{
  for (const plan of samplePlans()) {
    const p=await buildPrefabProject(plan);
    const report=await inspectProject(p), m=await draftMap(p);
    assert.deepEqual(report.issues,[]);
    assert.equal(report.counts.slots,6);
    assert.equal(p.images.length,usedImages(p).length);
    if(plan.theme==='neutral-nature') {
      assert.equal(m.features.find(f=>f.id==='crossing').category,'bridge');
      assert.ok(walkingTest(m)(scene(),point(17.25,12.75),[26.25,12.75]).valid);
      continue;
    }
    const walk=walkingTest(m);
    assert.equal(report.counts.checked,1);
    let token=point(8.25,6.75);
    for(const [x,y,floorId='L4-1'] of [[9.75,6.75],[15.75,6.75,'upper'],[18.75,6.75,'upper'],
      [18.75,8.25,'upper'],[15.75,8.25,'upper'],[15.75,6.75,'upper'],[9.75,6.75],[8.25,6.75]]) {
      const {destination:d}=walk(scene(),token,[x,y]);
      assert.deepEqual([d?.x,d?.y,d?.floorId],[x,y,floorId]);
      token={...token,...d};
    }
  }
});

test('P5.5 eaves do not hide exterior controls, interior doors stay private and visibility follows the open leaf',async()=>{
  const wall={preset:'kit-slate',start:[3,15],end:[18,15],id:'front'};
  const door={preset:'kit-song-door',wallId:'front',offset:5.25,id:'door'};
  const p=await build([spawn,hall,rectRoof(),wall,door,
    {...wall,start:[3,8],end:[18,8],id:'inside'},{...door,wallId:'inside',id:'inner',bolted:true},
    {preset:'kit-song-shutters',wallId:'front',offset:9.75,id:'window'}]);
  function rectRoof() {return {id:'roof',preset:'se-l4-song-roof-grey-tile-cutout',points:rectangle([2.7,2.7],[18.3,15.3])};}
  const m=await draftMap(p), feature=id=>m.features.find(f=>f.id===id);
  assert.equal(feature('door').interiorZoneId,undefined);
  assert.equal(feature('window').interiorZoneId,undefined);
  assert.equal(feature('inner').interiorZoneId,'roof');
  const locked=validateDoorInteraction({scene:scene(),feature:feature('inner'),token:point(8.25,9),
    mapPackage:m,action:'open',source:{role:'player'}});
  assert.equal(locked.code,'door_locked');
  assert.match(featureControlTitle(feature('inner'),getFeatureState({},feature('inner'))),/已上锁/);
  const get=id=>p.objects.find(o=>o.id===id);
  const [a,b]=sides(get('front'),get('door'));
  const token=point(...a);
  for(const open of [false,true]){
    const state=scene({door:{open}});
    assert.equal(walkingTest(m)(state,token,b).valid,open);
    const {occluders}=sceneVisionContext(m,state,null,{floorId:'L4-1'});
    assert.equal(inspectLineOfSight({from:{...token,elevationMeters:1.5},to:{x:b[0],y:b[1],elevationMeters:1.5},
      occluders,metersPerUnit:1}).clear,open);
  }
  const {data,assets}=await assembleProject(p);
  for(const [id,pair] of Object.entries(data.artAssets.joinery)) {
    assert.equal(Object.keys(pair).length,id==='window'?2:3);
    assert.ok(Object.values(pair).every(path=>assets.has(path)));
  }
  assert.throws(()=>validateProject({...p,objects:p.objects.map(o=>o.id==='door'?{...o,leaf:undefined}:o)}),/完整状态/);
  assert.throws(()=>validateProject({...p,objects:p.objects.map(o=>o.id==='inner'?{...o,open:true}:o)}),/上锁/);
});
