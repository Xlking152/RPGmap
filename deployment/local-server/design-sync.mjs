// A design revision replaces only the installed geometry used by one scene.
// This module runs on the host, inside the same transaction queue as play.
// A preview is data-only. No cache entry is a substitute for a fresh check.
import { randomUUID } from 'node:crypto';
import { designReferences } from './design-files.mjs';
import { sceneEdition } from '../../src/scene/design-references.js';
import { isDeepStrictEqual as equal } from 'node:util';
import { assembleProject, buildProjectArchive } from '../../src/map-editor/export.js';
import { mapComposition, readComposition } from '../../src/map-editor/composition.js';
import { compareVersion, designDiff, mergeDesign } from '../../src/map-editor/design-diff.js';
import { buildMapArchive, inspectMapArchive, mapFileHash } from '../../src/packages/map-archive.js';
import { prepareMapPackage } from '../../src/map-package/contract.js';
import { normalizeSceneLight, MAX_SCENE_LIGHTS } from '../../src/vision/lighting-model.js';
import { refOf } from '../../src/scene/environment-presets.js';
import { projectDesignDamage } from '../../src/scene/design-damage.js';

const requireValue=(ok,message)=>{if(!ok)throw Error(message)};
const hash=value=>mapFileHash(Buffer.from(JSON.stringify(value)));
const pin=({id,version,fingerprint})=>({id,version,fingerprint});
const inventory=({manifest,fingerprint})=>pin({...manifest,fingerprint});
const samePin=(ref,pkg)=>ref && ref.id===pkg.id && ref.version===pkg.version && ref.fingerprint===pkg.fingerprint;
const byId=list=>new Map((list||[]).map(o=>[o.id,o]));
const changedMessage='世界、地图或选区已变化，请重新预览。';
const mismatch='工程与该地图的实际内容不符，请匹配原版本。';

function betweenActions(snapshot,scene) {
  const {worldV2,chatSystem}=snapshot.state.preferences;
  const pending=row=>row?.status==='pending'&&(!row.sceneId||row.sceneId===scene.id);
  requireValue(!worldV2.resolutionBook?.some(pending) &&
    !chatSystem?.messages?.some(m=>m.data?.kind==='action-resolution'&&pending(m.data)),
    '请先处理场景中的未决攻击、法术或反应，再同步修正。');
}

async function loadLayout(maps,ref,original) {
  const raw=await maps.verifiedMap(ref);
  // For maps exported before composition records existed an explicit pristine
  // project is accepted only after reproducing the complete original payload.
  let manifest=raw.manifest;
  if (!manifest.composition && original) {
    const match=inspectMapArchive(await buildProjectArchive(original));
    requireValue(match.manifest.id===manifest.id && match.manifest.version===manifest.version &&
      equal(match.manifest.files,manifest.files),mismatch);
    manifest=match.manifest;
  }
  const layout=readComposition(manifest,raw.files);
  requireValue(manifest.composition.sceneRevision===true || layout.project.version===ref.version,mismatch);
  const assembled=await assembleProject(layout.project);
  const data={...assembled.data,version:ref.version};
  requireValue(hash(data)===mapFileHash(raw.files.get('map.json')) && assembled.svg===raw.svg,mismatch);
  return {...layout,ref:inventory(raw),legacy:!raw.manifest.composition};
}

function buildLayout(layout) {
  return assembleProject(layout.project).then(compiled=>{
    const composition={...mapComposition(layout.project,compiled.assets,layout.owners),sceneRevision:true,
      ...(layout.versions?.size&&{adopted:Object.fromEntries([...layout.versions].sort(([a],[b])=>a.localeCompare(b)))})};
    // Content names are immutable. Two scenes using the same geometry can
    // share the verified files. Their combat and revision histories never mix.
    const version='design-'+hash([composition,compiled.data,compiled.svg]).slice(0,32);
    const data={...compiled.data,version};
    const map=prepareMapPackage({...data,svg:compiled.svg});
    return {compiled:{...compiled,data,metadata:{composition}},map};
  });
}

async function sourceFor(input,scene,maps,current) {
  requireValue([input.source,input.project,input.undo].filter(Boolean).length===1,'请只选择一个地图版本、工程或撤回记录。');
  const history=scene.mapDesign?.history||[];
  if (input.undo) {
    const reverse=history.find(h=>h.id===input.undo);
    requireValue(reverse,'找不到该次同步记录。');
    const target=await loadLayout(maps,reverse.layoutBefore||reverse.before);
    const expected=await loadLayout(maps,reverse.after);
    return {target,expected,reverse};
  }
  let target;
  if (input.project) {
    const raw=inspectMapArchive(await buildProjectArchive(input.project));
    target={...readComposition(raw.manifest,raw.files),ref:inventory(raw)};
  } else {
    const exact=maps.designSources(current.ref.id).find(pkg=>samePin(input.source,pkg));
    requireValue(exact,'候选地图没有安装、版本不符或内容指纹已变化。');
    target=await loadLayout(maps,exact);
  }
  requireValue(target.ref.id===current.ref.id,mismatch);
  const known=[...maps.designSources(current.ref.id),...history.filter(h=>!h.undo).map(h=>h.source)];
  requireValue(known.every(ref=>ref.version!==target.ref.version || samePin(ref,target.ref)),
    '同一版本对应的地图内容不同，请提高工程版本后重新预览。');
  requireValue(compareVersion(target.project.version,current.project.version)>0,
    '请将修正工程的地图版本升到开场版本之后，旧版请使用撤回。');
  return {target};
}

function sceneAttachments(source,oldMap,newMap,conflicts) {
  const before=byId(oldMap.features),after=byId(newMap.features);
  const seen=new Set();
  const conflict=(id,message)=>{if(!seen.has(id)){seen.add(id);conflicts.push({id,message})}};
  for (const id of Object.keys(source.featureStates||{}))
    if (before.has(id)&&!after.has(id)) conflict(id,'该门窗已有团内开关或锁定状态，不能直接移除。');
  for (const shape of source.occlusionShapes||[]) {
    const id=shape.featureId;
    if (id && !equal(before.get(id)?.geometry,after.get(id)?.geometry))
      conflict(id,'该构件另有 GM 绘制的遮挡轮廓，请先对齐或解除绑定。');
  }
  const oldLights=byId(oldMap.lights),newLights=byId(newMap.lights);
  const fixtures=source.lights??(oldMap.lights||[]).map(l=>normalizeSceneLight(l));
  // A newly published lamp is reversible until play has changed it. Keep
  // references from both damage and repair so undo still has a valid target.
  const history=new Set((source.sceneEvents||[]).flatMap(e=>[...e.destroyedLightIds||[],...e.lightIds||[]]));
  const lights=fixtures.map(l=>{
    const a=oldLights.get(l.id), b=newLights.get(l.id);
    if (!a||equal(a,b))return l;
    const id=l.id.replace(/^light-/,'');
    const from=normalizeSceneLight(a);
    if (!b) {
      if (equal(from,l)&&!history.has(l.id)) return null;
      conflict(id,'灯具已有场景状态，请保留同一灯具再更新。');
      return l;
    }
    const to=normalizeSceneLight(b), next={...l};
    // Follow the fixture while preserving the currently lit/extinguished state,
    // as well as the GM's changes to its radius, colour and ownership.
    for (const key of new Set([...Object.keys(from),...Object.keys(to)])) {
      if (key==='state'||equal(from[key],to[key])) continue;
      if (!equal(l[key],from[key]) && ['x','y','floorId','elevationMeters','attachedFeatureId'].includes(key))
        conflict(id,'灯具也在团内移动过，请先核对灯位。');
      else if (equal(l[key],from[key])) {
        if (Object.hasOwn(to,key)) next[key]=to[key];
        else delete next[key];
      }
    }
    return next;
  }).filter(Boolean);
  for (const l of lights) {
    const host=l.attachedFeatureId;
    if(host&&before.has(host)&&!after.has(host))
      conflict(host,'该构件还挂有现场灯具，请先移动灯具或解除绑定。');
  }
  for (const [id,l] of newLights) if (!oldLights.has(id)) {
    const object=id.replace(/^light-/,'');
    if (history.has(id)) conflict(object,'该灯具编号已有破坏或修复记录，请在工程中更换编号。');
    else if (lights.some(o=>o.id===id)||lights.length>=MAX_SCENE_LIGHTS) conflict(object,'现场灯具编号重复或超过上限。');
    else lights.push(normalizeSceneLight(l));
  }
  return equal(fixtures,lights)?source:{...source,lights};
}

function projectScene(scene,oldMap,map,transforms) {
  const conflicts=[];
  const migrate=(origin,opening=false)=>{
    const targetScene=sceneAttachments(origin,oldMap,map,conflicts);
    const damage=projectDesignDamage(origin,oldMap,map,{targetScene,transforms,skipChecks:opening});
    conflicts.push(...damage.conflicts);
    return {damage, next:{...targetScene, sceneEvents:damage.sceneEvents}};
  };
  const {next,damage}=migrate(scene);
  if (scene.openingEnvironment) {
    const opening=scene.openingEnvironment;
    requireValue(equal(opening.map,refOf(oldMap)),'开场环境与当前地图不匹配，请核对原包。');
    next.openingEnvironment=migrate(opening,true).next;
  }
  return {next,damage,conflicts};
}

function markConflicts(groups,problems) {
  for (const {id,ids=[],message} of problems) {
    const matches=groups.filter(g=>[id,...ids].some(k=>k&&(g.ids.includes(k)||g.related.includes(k))));
    // An unassignable conflict is never permission to change the entire map.
    for (const g of matches.length?matches:groups) if (!g.problems.includes(message))g.problems.push(message);
  }
}

async function planScene(scene,oldMap,current,source,input,world) {
  const {target,reverse,expected}=source;
  const {groups,skipped}=designDiff(current,target,{scope:input.scope,reverse,expected});
  const allowed=new Set(groups.map(g=>g.id));
  const selected=input.groups??[...allowed];
  requireValue(Array.isArray(selected)&&selected.length<=allowed.size&&selected.every(id=>allowed.has(id))&&
    new Set(selected).size===selected.length,'选择中有重复或失效的修正项，请重新选择。');
  const wanted=new Set(selected);
  let result;
  // Removing a blocked dependency may expose another one. Rebuild from the
  // actual scene each pass, never from a partially projected damage history.
  for (let pass=0; pass<=groups.length;pass++) {
    const included=groups.filter(g=>wanted.has(g.id)&&!g.problems.length);
    if (!included.length) break;
    const merged=mergeDesign(current,target,included,{reverse});
    let prepared;
    try { prepared=await buildLayout(merged); }
    catch (e) {
      const local=included.filter(g=>g.ids.some(id=>e.message.startsWith(id+' ')));
      for (const g of local.length?local:included)g.problems.push(e.message);
      continue;
    }
    const moved=projectScene(scene,oldMap,prepared.map,merged.transforms);
    if (moved.conflicts.length) {
      // Render actor names for the GM without writing presentation labels
      // into a token or the immutable geometry.
      const actors=byId(world.actors),tokens=byId(scene.tokens);
      for (const issue of moved.conflicts) {
        const token=tokens.get(issue.tokenId);
        if (!token || token.name || !issue.message.startsWith(token.id+' ')) continue;
        const name=token.actorDelta?.name || actors.get(token.actorId)?.name;
        if(name)issue.message=name+issue.message.slice(token.id.length);
      }
      markConflicts(included,moved.conflicts);
      continue;
    }
    result={...prepared,...moved,included};
    break;
  }
  for(const group of groups) group.included=!!result?.included.includes(group);
  const kept=[...(result?.damage.preserved||[]),...(result?.damage.changed||[])];
  const included=result?.included||[], ids=included.flatMap(g=>g.ids);
  const summary={ groups, skipped:skipped.length, kept,
    count:included.length, buildings:new Set(included.map(g=>g.building).filter(Boolean)).size,
    blocked:groups.filter(g=>g.problems.length).length, objects:ids.length,
    flights:kept.filter(k=>ids.includes(k.id)&&oldMap.portals?.some(p=>p.stairFeatureId===k.id)).length,
    source:target.ref, current:current.ref, undo:reverse?.id };
  return {result,summary,ids};
}

// Keep only short-lived digests in RAM. The client resubmits the same input
// for confirmation, so missing/replaced files and stale selections fail closed.
export function createDesignSync({maps,backup,commit}) {
  const issued=new Map();
  return async function sync(snapshot,input,{authorize=()=>true}={}) {
    const world=snapshot?.state?.preferences?.worldV2;
    const scene=world?.scenes?.find(s=>s.id===world.activeSceneId);
    requireValue(scene && input?.worldId===world.id && input.sceneId===scene.id && authorize(),
      '只有当前场景的 GM 可以同步地图修正。');
    const map=maps.mapForScene(scene), current=pin(map);
    designReferences(scene);
    requireValue(!scene.mapPackage?.fingerprint||samePin(scene.mapPackage,map),mismatch);
    const history=scene.mapDesign?.history||[], base=scene.mapDesign?.base||current;
    requireValue(samePin(scene.mapDesign?.history?.at(-1)?.after||current,map),'当前场景与已采用的设计不匹配。');
    if (input.kind==='list') {
      const baseVersion=sceneEdition(base)?maps.designBase(base):base.version;
      return {current,base,baseVersion,revision:snapshot.revision,number:history.length,
        sources:maps.designSources(map.id).filter(r=>compareVersion(r.version,baseVersion)>0)
          .sort((a,b)=>compareVersion(b.version,a.version)),
        history:history.map(({id,time,source,names,number,undo,ids})=>({id,time,source,names,number,undo,objects:ids.length})).reverse(),
        legacy:!history.length&&!sceneEdition(current)&&!maps.designSources(map.id).some(r=>samePin(r,map))};
    }
    const {confirm,...request}=input;
    const digest=hash(request);
    const prior=history.find(h=>h.id===confirm);
    if (prior) {
      requireValue(digest===prior.request,changedMessage);
      return {...prior.receipt,duplicate:true};
    }
    requireValue(samePin(request.current,map)&&request.kind==='preview',changedMessage);
    const ticket=issued.get(confirm);
    if (confirm!==undefined)
      requireValue(ticket && ticket.request===digest && ticket.revision===snapshot.revision && ticket.deadline>=Date.now(),changedMessage);
    betweenActions(snapshot,scene);
    const layout=await loadLayout(maps,current,request.original);
    const source=await sourceFor(request,scene,maps,layout);
    const {summary,result,ids}=await planScene(scene,map,layout,source,request,world);
    const proof=hash([summary,ids,result?.compiled.metadata.composition,scene,base]);
    requireValue(authorize(),'GM 权限或当前场景已变化，请重新连接。');
    if (confirm===undefined) {
      const response={...summary,revision:snapshot.revision};
      if (result) {
        while (issued.size>=32) issued.delete(issued.keys().next().value);
        response.confirm=randomUUID();
        issued.set(response.confirm,{request:digest,revision:snapshot.revision,proof,deadline:Date.now()+10*60*1000});
      }
      return response;
    }
    requireValue(result&&proof===ticket.proof,changedMessage);
    const save=async compiled=>{
      const installed=await maps.install(buildMapArchive(compiled));
      const ref=pin(installed);
      await maps.verifiedMap(ref);
      return ref;
    };
    const recovery=await backup(scene.id);
    requireValue(recovery?.id && recovery?.checksum,'恢复点没有建立，未更改战役。');
    const recheck=()=>{
      requireValue(authorize(),'GM 权限已变化，未更改战役。');
      requireValue(snapshot.revision===ticket.revision && world.activeSceneId===scene.id &&
        world.scenes.includes(scene) && proof===hash([summary,ids,result.compiled.metadata.composition,scene,base]),changedMessage);
      betweenActions(snapshot,scene);
    };
    recheck();
    const beforeRef=layout.legacy?await save((await buildLayout(layout)).compiled):null;
    const after=await save(result.compiled);
    recheck();
    const number=history.length+1;
    const receipt={id:confirm,number,revision:snapshot.revision+1,backupId:recovery.id,after,
      objects:ids.length,buildings:summary.buildings};
    const entry={id:confirm,request:digest,number,revision:receipt.revision,time:new Date().toISOString(),
      ...(source.reverse&&{undo:source.reverse.id}),source:summary.source,ids,
      names:[...new Set(result.included.map(g=>g.name))],
      before:current,after,...(beforeRef&&{layoutBefore:beforeRef}),receipt};
    const updated={...result.next,mapPackage:{...scene.mapPackage,...after},
      mapDesign:{base,history:[...history,entry],...(scene.mapDesign?.opening||scene.openingEnvironment
        ? {opening:scene.mapDesign?.opening||scene.openingEnvironment} : {})}};
    if (updated.openingEnvironment)
      updated.openingEnvironment={...updated.openingEnvironment,map:refOf(maps.get(after))};
    designReferences(updated);
    await commit(snapshot,updated,entry);
    issued.delete(confirm);
    return receipt;
  };
}
