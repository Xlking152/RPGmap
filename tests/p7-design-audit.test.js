import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesignSync } from '../deployment/local-server/design-sync.mjs';
import { pin, project, revised, rule, sceneOf, stores, worldOf } from './helpers/p7-files.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { rectangle } from '../src/map-editor/project.js';
import { createEmptyWorldScene } from '../src/world/model.js';
import { applyWorldOperations } from '../src/world/operations.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { captureEnvironment, previewPreset, previewReset } from '../src/scene/environment-presets.js';
import { deriveSceneState } from '../src/engine/state.js';
import { polygonBounds } from '../src/engine/geometry.js';
import { resolveEffectiveSceneLights } from '../src/vision/lighting-model.js';

function preview({maps},snapshot,patch) {
  const scene=sceneOf(snapshot);
  return createDesignSync({maps})(snapshot,{kind:'preview',worldId:snapshot.worldId,
    sceneId:scene.id,current:pin(maps.mapForScene(scene)),scope:'structure',...patch});
}

test('P7 undo checks the adopted edition when a later publication returns to an identical footprint',async t=>{
  const host=await revised(t);
  const again=await host.change(host.two,{project:{...project(1),version:'1.0.3'}});
  const [first,second,third]=sceneOf(again).mapDesign.history;
  const stale=await preview(host,again,{undo:first.id});
  assert.equal(stale.confirm,undefined);
  assert.equal(stale.blocked,1);
  assert.match(stale.groups[0].problems.join(' '),/之后的修正/);
  assert.deepEqual(sceneOf(await host.worlds.readSnapshot(again.worldId)),sceneOf(again));
  const backTwo=await host.change(again,{undo:third.id});
  const backOne=await host.change(backTwo,{undo:second.id});
  assert.deepEqual(pin(sceneOf(backOne).mapPackage),first.after);
  const backBase=await host.change(backOne,{undo:first.id});
  assert.equal(sceneOf(backBase).mapDesign.history.length,6);
  const published=await host.maps.verifiedMap(sceneOf(backBase).mapPackage);
  assert.equal(published.manifest.composition.adopted,undefined);
});

test('P7 a fresh campaign using a corrected map keeps per-object version pins without its original history',async t=>{
  const host=await revised(t);
  const {id}=await host.worlds.create({name:'支线',ruleset:rule,mapPackage:pin(sceneOf(host.one).mapPackage)});
  const start=await host.worlds.readSnapshot(id);
  assert.equal(sceneOf(start).mapDesign,undefined);
  const stale=await preview(host,start,{project:{...project(5),version:'1.0.1'}});
  assert.equal(stale.confirm,undefined);
  assert.equal(stale.blocked,1);
  assert.match(stale.groups[0].problems.join(' '),/版本/);
  const accepted=await host.change(start,{project:project(2)});
  assert.deepEqual(pin(sceneOf(accepted).mapPackage),pin(sceneOf(host.two).mapPackage));
  assert.deepEqual(sceneOf(accepted).mapDesign.base,pin(sceneOf(start).mapPackage));
  assert.equal(sceneOf(accepted).mapDesign.history.length,1);
});

function street(version,wallEnd,northEnd) {
  const design=project(version);
  const wall={...design.objects[0],end:[wallEnd,5]};
  return {...design,objects:[wall,{...wall,id:'north',start:[5,12],end:[northEnd,12]}]};
}

function act({maps},snapshot,type,payload) {
  const scene=sceneOf(snapshot);
  const {state}=applyWorldOperations(snapshot.state,[{type,payload:{sceneId:scene.id,...payload}}],
    {ruleset,mapPackage:maps.mapForScene(scene),mapForScene:s=>maps.mapForScene(s),source:{role:'gm'}});
  return {...snapshot,state,revision:snapshot.revision+1};
}

function alter(host,snapshot,resolutionId,mode,from,to) {
  const scene=sceneOf(snapshot), map=host.maps.mapForScene(scene);
  const environment={version:4,mode,scope:'one',featureId:'wall',floorId:'L4-1',shape:'polygon',
    origin:{x:from,y:4},points:rectangle([from,4],[to,6])};
  const {event,guard}=previewEnvironment(scene,map,environment,resolutionId,worldOf(snapshot));
  assert.ok(event,resolutionId);
  return act(host,snapshot,'scene.area.resolve',{resolutionId,environment,guard});
}

const holes=scene=>deriveSceneState(scene.sceneEvents).clipHits.filter(h=>h.featureId==='wall').map(h=>{
  const {minX,maxX}=polygonBounds(h.polygon);
  return [minX,maxX].map(v=>+v.toFixed(6));
});

test('P7 shared map, separate scenes: keep later repairs through selective undo, reopen, import and reapply',async t=>{
  let host=await stores(t);
  const mapPackage=pin(await host.maps.install(await buildProjectArchive(street(0,25,25))));
  const {id}=await host.worlds.create({name:'山城',ruleset:rule,mapPackage});
  const start=await host.worlds.readSnapshot(id), main=sceneOf(start).id;
  const added=createEmptyWorldScene(worldOf(start),{mapPackage:host.maps.get(mapPackage),ruleset,id:'twin'});
  const first={...start,state:host.publish(start.state,added)};
  const other=act(host,first,'scene.activate',{sceneId:'twin'});
  const broken=alter(host,other,'env-twin','breach',10,12);
  const twin=structuredClone(sceneOf(broken));
  const resume=act(host,broken,'scene.activate',{sceneId:main});
  const breach=alter(host,resume,'env-main','breach',14.6,15.4);
  const one=await host.change(breach,{project:street(1,29,26)});
  const undo=sceneOf(one).mapDesign.history[0].id;
  assert.deepEqual(holes(sceneOf(one)),[[16.6,17.4]]);
  const patched=alter(host,one,'env-fill','repair',16.6,17);
  const two=await host.change(patched,{project:street(2,29,28)});
  assert.deepEqual(holes(sceneOf(two)),[[17,17.4]]);
  const plan=await preview(host,two,{undo});
  assert.deepEqual(plan.groups.filter(g=>g.included).map(g=>g.id),['wall']);
  assert.deepEqual(plan.groups.filter(g=>g.problems.length).map(g=>g.id),['north']);
  await host.change(two,{undo});
  host=await stores(t,host.root);
  const reopened=await host.worlds.readSnapshot(id);
  const reduced=sceneOf(reopened),layout=await host.maps.verifiedMap(reduced.mapPackage);
  assert.deepEqual(layout.manifest.composition.adopted,{north:'1.0.2'});
  assert.deepEqual(layout.manifest.composition.layout.objects.map(o=>o.end[0]),[25,28]);
  assert.deepEqual(reduced.mapDesign.history.at(-1).ids,['wall']);
  assert.deepEqual(holes(reduced),[[15,15.4]]);
  const work=reduced.sceneEvents.flatMap(e=>e.anchors||[]).flatMap(a=>a.work?[a.work.areaMeters2]:[]);
  assert.deepEqual(work,[.4]);
  const imported=await host.worlds.import(reopened.state);
  const copy=await host.worlds.readSnapshot(imported.id);
  const restored=await host.change(copy,{project:street(1,29,26)});
  assert.deepEqual(holes(sceneOf(restored)),[[17,17.4]]);
  assert.deepEqual(pin(sceneOf(restored).mapPackage),pin(sceneOf(two).mapPackage));
  const unpatched=act(host,restored,'scene.area.undo',{resolutionId:'env-fill'});
  assert.deepEqual(holes(sceneOf(unpatched)),[[16.6,17.4]]);
  const final=act(host,unpatched,'scene.activate',{sceneId:'twin'});
  assert.deepEqual(holes(sceneOf(final)),[[10,12]]);
  assert.deepEqual(sceneOf(final).sceneEvents,twin.sceneEvents);
  assert.deepEqual(sceneOf(final).mapPackage,twin.mapPackage);
  assert.deepEqual(pin(host.maps.mapForScene(sceneOf(final))),mapPackage);
  assert.equal(sceneOf(final).mapDesign,undefined);
  assert.deepEqual(holes(sceneOf(await host.worlds.readSnapshot(id))),[[15,15.4]]);
});

function opening(host,start) {
  const request={kind:'save',name:'开场灯火',id:'preset-room'};
  const scene=sceneOf(start), map=host.maps.mapForScene(scene);
  const {guard}=previewPreset(worldOf(start),scene,map,request);
  const saved=act(host,start,'scene.environment.preset',{...request,guard});
  const created=act(host,saved,'scene.environment.preset',{kind:'create',name:'旧城',
    presetId:request.id,revision:1,newSceneId:'old-town'});
  return act(host,created,'scene.activate',{sceneId:'old-town'});
}

function resetOpening(host,start) {
  const scene=sceneOf(start), map=host.maps.mapForScene(scene);
  const {guard,conflicts}=previewReset(worldOf(start),scene,map,{restore:'opening'});
  assert.deepEqual(conflicts,[]);
  return act(host,start,'scene.environment.reset',{restore:'opening',guard});
}

const lamp=(id,at)=>({id,kind:'light',at,preset:'lamp',label:id,lit:true,bright:4,dim:8,color:'#ffd782'});
function fixtures() {
  const design=street(3,27,25);
  design.objects.push({kind:'door',id:'gate',wallId:'north',offset:5,width:1.8,open:false},
    {...lamp('sconce',[16,12]),fixtureId:'north'},lamp('post',[15,18]));
  return design;
}

test('P7 undo removes untouched lamps, preserving a toggled wall fixture and its opening preset as one group',async t=>{
  const host=await revised(t);
  const start=opening(host,host.two);
  const added=await host.change(start,{project:fixtures(),scope:'all'});
  const undo=sceneOf(added).mapDesign.history[0].id;
  const untouched=await preview(host,added,{undo});
  assert.equal(untouched.blocked,0);
  assert.equal(untouched.count,2);
  assert.deepEqual(untouched.groups.find(g=>g.id==='north').ids,['gate','north','sconce']);
  const dimmed=act(host,added,'light.update',{lightId:'light-sconce',patch:{state:'extinguished'}});
  const plan=await preview(host,dimmed,{undo});
  assert.deepEqual(plan.groups.filter(g=>g.included).map(g=>g.id),['post']);
  assert.match(plan.groups.find(g=>g.id==='north').problems.join(' '),/灯/);
  const partial=await host.change(dimmed,{undo});
  assert.deepEqual(sceneOf(partial).lights.map(l=>[l.id,l.state]),[['light-sconce','extinguished']]);
  assert.deepEqual(sceneOf(partial).openingEnvironment.lights.map(l=>[l.id,l.state]),[['light-sconce','lit']]);
  const reset=resetOpening(host,partial);
  assert.deepEqual(sceneOf(reset).lights,sceneOf(partial).openingEnvironment.lights);
  const done=await host.change(reset,{undo});
  assert.deepEqual(sceneOf(done).lights,[]);
  assert.deepEqual(sceneOf(done).openingEnvironment.lights,[]);
  assert.deepEqual(sceneOf(done).mapDesign.opening,sceneOf(start).openingEnvironment);
  assert.deepEqual(worldOf(done).environmentPresets,worldOf(start).environmentPresets);
});

test('P7 GM-installed fixtures pin their campaign wall even when only the opening environment retains them',async t=>{
  const host=await revised(t);
  const mounted=act(host,host.two,'light.place',{light:{id:'gm-added',x:15,y:5,attachedFeatureId:'wall'}});
  const next=street(3,27,25);
  next.objects=next.objects.filter(o=>o.id!=='wall');
  const current=opening(host,mounted);
  const removed=act(host,current,'light.remove',{lightId:'gm-added'});
  for(const snapshot of [mounted,removed]){
    const plan=await preview(host,snapshot,{project:next});
    assert.deepEqual(plan.groups.filter(g=>g.included).map(g=>g.id),['north']);
    assert.match(plan.groups.find(g=>g.id==='wall').problems.join(' '),/灯/);
  }
  const saved=await host.change(removed,{project:next});
  const reset=resetOpening(host,saved), scene=sceneOf(reset);
  const captured=captureEnvironment(scene,host.maps.mapForScene(scene));
  assert.deepEqual(captured.lights.map(l=>[l.id,l.attachedFeatureId]),[['gm-added','wall']]);
});

test('P7 destruction of a wall-mounted light cannot be erased by reverting its installation',async t=>{
  const host=await revised(t);
  const next={...project(2),version:'1.0.3'};
  next.objects.push({...lamp('sconce',[15,5]),fixtureId:'wall'});
  const added=await host.change(host.two,{project:next,scope:'all'});
  const undo=sceneOf(added).mapDesign.history.at(-1).id;
  const broken=alter(host,added,'env-lamp','breach',14,16);
  const scene=sceneOf(broken);
  // Damage lives in the event stream, not the light's on/off switch. There
  // is no separate physical feature for this untextured wall-mounted lamp.
  assert.deepEqual(deriveSceneState(scene.sceneEvents).destroyedLightIds,['light-sconce']);
  assert.deepEqual(scene.lights,sceneOf(added).lights);
  assert.ok(!host.maps.mapForScene(scene).features.some(f=>f.id==='sconce'));
  const denied=await preview(host,broken,{undo});
  assert.equal(denied.confirm,undefined);
  assert.match(denied.groups[0].problems.join(' '),/灯/);
  const repaired=alter(host,broken,'env-fill','repair',14,16);
  const repair=sceneOf(repaired);
  assert.deepEqual(repair.sceneEvents.at(-1).lightIds,['light-sconce']);
  assert.deepEqual(deriveSceneState(repair.sceneEvents).destroyedLightIds,[]);
  assert.equal((await preview(host,repaired,{undo})).confirm,undefined);
  const back=sceneOf(act(host,repaired,'scene.area.undo',{resolutionId:'env-fill'}));
  assert.equal(resolveEffectiveSceneLights(back,back.sceneEvents)[0].state,'destroyed');
});

test('P7 a removed GM lamp cannot transfer its destruction history to a newly published fixture',async t=>{
  const host=await revised(t);
  const mounted=act(host,host.two,'light.place',{light:{id:'light-sconce',x:15,y:5,attachedFeatureId:'wall'}});
  const broken=alter(host,mounted,'env-old-light','breach',14,16);
  const removed=act(host,broken,'light.remove',{lightId:'light-sconce'});
  assert.deepEqual(sceneOf(removed).lights,[]);
  assert.deepEqual(deriveSceneState(sceneOf(removed).sceneEvents).destroyedLightIds,['light-sconce']);
  const next={...project(2),version:'1.0.3'};
  next.objects.push(lamp('sconce',[23,15]),lamp('post',[10,15]));
  const plan=await preview(host,removed,{project:next,scope:'all'});
  assert.deepEqual(plan.groups.filter(g=>g.included).map(g=>g.id),['post']);
  assert.match(plan.groups.find(g=>g.id==='sconce').problems.join(' '),/灯/);
  const saved=sceneOf(await host.change(removed,{project:next,scope:'all'}));
  assert.deepEqual(resolveEffectiveSceneLights(saved,saved.sceneEvents).map(l=>[l.id,l.state]),[['light-post','lit']]);
  assert.deepEqual(saved.sceneEvents,sceneOf(removed).sceneEvents);
});

test('P7 unbinding a light in the design detaches it from the deleted wall, including in the opening',async t=>{
  const host=await revised(t);
  const start=opening(host,host.two);
  const added=await host.change(start,{project:fixtures(),scope:'all'});
  const original=sceneOf(added).lights.find(l=>l.id==='light-sconce');
  assert.equal(original.attachedFeatureId,'north');
  const next={...project(2),version:'1.0.4'};
  next.objects.push(lamp('sconce',[16,12]),lamp('post',[15,18]));
  const updated=await host.change(added,{project:next,scope:'all'});
  const scene=sceneOf(updated), map=host.maps.mapForScene(scene);
  assert.ok(!map.features.some(f=>f.id==='north'));
  assert.ok(map.features.some(f=>f.id==='sconce'));
  for(const target of [scene,scene.openingEnvironment]){
    const captured=captureEnvironment(target,map);
    assert.equal(captured.lights.find(l=>l.id==='light-sconce').attachedFeatureId,'sconce');
  }
  const reverted=await host.change(updated,{undo:scene.mapDesign.history.at(-1).id});
  assert.deepEqual(sceneOf(reverted).lights,sceneOf(added).lights);
  assert.deepEqual(sceneOf(reverted).openingEnvironment.lights,sceneOf(added).openingEnvironment.lights);
});
