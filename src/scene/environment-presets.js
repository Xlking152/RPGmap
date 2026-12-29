// Opening environments are data-only snapshots. Project the effective geometry,
// never copy the world, chat, combat receipts, fog or arbitrary feature metadata.
import {openingFields,resetFields} from './field-config.js';
import {deriveSceneState} from '../engine/state.js';
import {assertValidSceneLight,normalizeSceneLights,isFeatureWindow} from '../vision/lighting-model.js';
import {normalizeOcclusionShapes,resolveEffectiveOcclusionShapes,occlusionShapeFloor} from '../vision/occlusion-model.js';
import {featureToPolygon} from '../engine/geometry.js';
import {groundLevel,isRoof,playableFloors,slabRing,floorBase} from '../engine/support.js';
import {simpleRings,merge,clip,cut,substantial} from '../engine/damage-space.js';
import {environmentOccupancy,surfaceState,damageFor} from './environment-change.js';
import {permanentSurface} from './field-plan.js';
import {stairProxies} from './environment-plan.js';
import {stableHash} from '../status/stable-hash.js';
import {createEmptyWorldScene} from '../world/model.js';
import {checkPolygon} from '../map-package/polygon-validation.js';

const validate=(ok,msg='环境预设格式无效。')=>{if(!ok)throw Error(msg)};
const list=(a,n=5000)=>{validate(Array.isArray(a)&&a.length<=n,'预设内容超出允许范围。');return a;};
const nameOf=n=>{validate(typeof n==='string'&&n.trim().length>0&&n.length<=80,'名称应为 1 至 80 字。');return n.trim()};
const safeKey=s=>typeof s==='string'&&s.length<=160&&s.trim()&&!['__proto__','prototype','constructor'].includes(s);
const fields=['structures','terrain','doors','lights','shapes'];
const same=(a,b)=>stableHash(a??null)===stableHash(b??null);
export const refOf=map=>({id:map.id,version:map.version,
  fingerprint:map.fingerprint||stableHash([map.width,map.height,map.metersPerUnit,map.floors,map.features,map.portals,map.lights,map.occlusionShapes]),
  materialVersion:stableHash([map.surfaceLayerVersion,map.artAssets,map.features?.map(f=>[f.id,f.material,f.destructible?.material,f.ruinStyle])])});
function verifyMap(ref,map){
  validate(ref?.id===map.id && ref.version===map.version,'预设需要对应的地图和版本，请先安装原地图。');
  const current=refOf(map);
  validate(ref.fingerprint===current.fingerprint&&ref.materialVersion===current.materialVersion,'地图指纹或材质版本不匹配，请使用导出预设时的原图。');
  return current;
}
function definitions(map,shapes) {
  const floors=playableFloors(map),street=groundLevel(floors);
  const out=new Map();
  for(const f of [...map.features||[],...stairProxies(map)]){
    out.set(f.id,{feature:f,info:{id:f.id,floorId:f.floorId||street.id}});
  }
  for(const s of shapes){
    if(s.featureId){const owner=out.get(s.featureId);if(owner)owner.shapeId=s.id;continue;}
    out.set(s.id,{feature:{shape:true,kind:s.kind,polygon:s.points},shapeId:s.id,info:{id:s.id,floorId:occlusionShapeFloor(s,map,shapes)}});
  }
  return out;
}
function fixtureLights(lights,map) {
  const allowed=new Set((map.features||[]).map(f=>f.id)),levels=new Set(playableFloors(map).map(f=>f.id));
  const clean=normalizeSceneLights(lights.filter(l=>!l.tokenId&&!l.actorId&&!l.itemId&&!l.spellId&&l.createdByRole!=='player')
    .map(l=>({...l,ownerId:'gm',createdByRole:'gm'})));
  for(const l of clean)validate(l.x>=0&&l.y>=0&&l.x<=map.width&&l.y<=map.height&&levels.has(l.floorId)&&
    (!l.attachedFeatureId||allowed.has(l.attachedFeatureId)),'灯具超出地图，或绑定的构件、楼层缺失。');
  return clean;
}
function cleanStates(states,owners,strict=false) {
  const out={};
  for(const [id,record] of Object.entries(states||{})) {
    const f=owners.get(id)?.feature;
    const openable=f && (isFeatureWindow(f)||[f.category,f.kind,f.interaction?.kind].some(v=>v==='door'||v==='gate')
      ||f.capabilities?.openable||f.capabilities?.actions?.open);
    if(!strict&&!openable)continue;
    validate(safeKey(id)&&openable,'找不到预设所需的门窗。');
    if(strict)validate(typeof record?.open==='boolean'||typeof record?.shuttered==='boolean'&&isFeatureWindow(f));
    const data={};
    for(const k of ['open','shuttered'])if(typeof record?.[k]==='boolean')data[k]=record[k];
    if(Object.keys(data).length)out[id]=data;
  }
  return out;
}
const mapLights=map=>(map.lights||[]).filter(l=>l.enabled!==false&&l.state!==undefined);
export function captureEnvironment(scene,map,{include=fields}={}) {
  validate(list(include,5).every(f=>fields.includes(f)),'请选择要保留的环境内容。');
  const keep=k=>include.includes(k);
  const shapes=keep('shapes')?[...normalizeOcclusionShapes(scene.occlusionShapes,{map})]:[];
  const owners=definitions(map,resolveEffectiveOcclusionShapes(map,{occlusionShapes:shapes}));
  const derived=deriveSceneState(scene.sceneEvents||[]),items=[];
  if(keep('structures')){
    const damaged=new Set(derived.damagedFeatureIds);
    for(const [id,record] of owners){
      if(!damaged.has(id)&&!record.shapeId)continue;
      record.polygon=featureToPolygon(record.feature);
      const rings=simpleRings(damageFor(record,derived));
      const marks=derived.surfaceMarks?.[id]||[];
      if(rings.length||marks.length)items.push({id,rings,marks,whole:derived.destroyedObjectIds.includes(id)});
    }
  }
  const levels=[];
  if(keep('structures'))for(const floor of map.floors||[]) {
    const hits=(isRoof(floor)?derived.roofBreaches:derived.floorSlabHits).filter(h=>h.floorId===floor.id);
    if(hits.length)levels.push({floorId:floor.id,rings:hits.map(h=>h.polygon)});
  }
  const lights=fixtureLights(keep('lights')?scene.lights||mapLights(map):mapLights(map),map);
  const ground=keep('terrain')?surfaceState(permanentSurface(scene,derived)).flatMap(r=>simpleRings(r.polygon).map(polygon=>({...r,polygon}))):[];
  return {format:'rpgmap-environment',version:1,map:refOf(map),items,ground,levels,shapes,
    doors:keep('doors')?cleanStates(scene.featureStates,owners):{},lights,
    ...(keep('lights')&&scene.lighting?.ambientMode?{ambientMode:scene.lighting.ambientMode}:{}),
    destroyedLightIds:keep('lights')?lights.filter(l=>derived.destroyedLightIds.includes(l.id)).map(l=>l.id):[]};
}

function validRing(r,map) {
  list(r,513);
  const errors=[];
  validate(r.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)));
  checkPolygon(r,'预设轮廓',map.width,map.height,errors);
  validate(!errors.length,errors[0]?.message);
  return r;
}
function unique(array,key) {
  const ids=new Set();
  for(const item of list(array)){
    const id=item?.[key];
    validate(safeKey(id)&&!ids.has(id),'预设标识重复或无效。');
    ids.add(id);
  }
  return array;
}
function checkedEnvironment(value,map) {
  validate(value?.format==='rpgmap-environment'&&value.version===1,'请选择 v1 环境预设文件。');
  validate(JSON.stringify(value).length<=2200000,'环境预设过大，请减少导出的内容。');
  verifyMap(value.map,map);
  const shapes=[...normalizeOcclusionShapes(value.shapes,{map})];
  const owners=definitions(map,resolveEffectiveOcclusionShapes(map,{occlusionShapes:shapes}));
  const rings=r=>list(r).map(p=>validRing(p,map));
  const items=unique(value.items,'id').map(({id,rings:pieces,whole,marks=[]})=>{
    const rec=owners.get(id);
    validate(rec,'预设需要的构件已缺失，请使用原地图。');
    const f=rec.feature,outline=featureToPolygon(f);
    validate(f.hitTest!==false&&f.destructible?.enabled!==false&&f.destructible!==false&&f.capabilities?.destructible!==false,
      '预设不能破坏受保护的构件。');
    const parts=rings(pieces);
    for(const part of parts)validate(!substantial(cut(part,outline)),'破口超出原构件。');
    if(whole)validate(!f.shape&&parts.length&&!substantial(cut(outline,merge(parts))),'整件损毁与轮廓不符。');
    const paint=list(marks).map(({grade,polygon})=>{
      validate(['minor','severe'].includes(grade)&&!substantial(cut(validRing(polygon,map),outline)));
      return {grade,polygon};
    });
    return {id,floorId:rec.info.floorId,rings:parts,whole:!!whole,marks:paint,
      ...(f.shape?{shape:true}:{}),...(rec.shapeId?{shapeIds:[rec.shapeId]}:{})};
  });
  const floors=playableFloors(map),street=groundLevel(floors);
  const levels=unique(value.levels,'floorId').map(row=>{
    const floor=map.floors?.find(f=>f.id===row.floorId);
    validate(floor,'预设所需的楼层已缺失。');
    const roof=isRoof(floor),below=roof?floors.at(-1):floors[floors.findIndex(f=>f.id===floor.id)-1];
    validate(below,'最底层没有可承接的楼层。');
    const boundary=slabRing(floor.id===street.id?below:floor);
    const parts=rings(row.rings).map(polygon=>{
      validate(!boundary||!substantial(cut(polygon,boundary)),'开口超出楼板范围。');
      if(roof)return {polygon,belowFloorId:below.id};
      const owner=items.find(i=>i.floorId===floor.id&&owners.get(i.id)?.feature.supportSurface&&
        substantial(clip(polygon,featureToPolygon(owners.get(i.id).feature))));
      return {polygon,createsDropTo:below.id,fallHeightMeters:floorBase(floor)-floorBase(below),
        ...(owner?{slabFeatureId:owner.id}:{})};
    });
    return {floorId:floor.id,roof,parts};
  });
  const ground=list(value.ground).map(({tier,polygon,pitDepthMeters=0,hits=1,damageType=''})=>{
    validate(['L0','L1'].includes(tier)&&Number.isFinite(pitDepthMeters)&&pitDepthMeters>=0&&pitDepthMeters<=1000
      &&Number.isInteger(hits)&&hits>0&&['','fire','bludgeoning','force','acid','cold','lightning'].includes(damageType));
    return {tier,polygon:validRing(polygon,map),pitDepthMeters,hits,damageType};
  });
  const fixtures=list(value.lights,512);
  for(const light of fixtures)assertValidSceneLight(light,'预设光源');
  const lights=fixtureLights(fixtures,map);
  validate(lights.length===fixtures.length,'预设光源重复、无效或不属于固定环境。');
  const destroyedLightIds=list(value.destroyedLightIds,512);
  validate(destroyedLightIds.every(id=>lights.some(l=>l.id===id)),'预设所需的光源已缺失。');
  const doors=cleanStates(value.doors,owners,true);
  const precision={version:1,items,levels,...(ground.length?{ground}:{})};
  const sceneEvents=items.length||levels.length||ground.length||destroyedLightIds.length?[{
    id:'opening-environment',type:'damage',objectIds:[],clipHits:[],destroyedLightIds,precision,
    areaSnapshot:{id:'opening-environment',name:'开场环境',shape:'circle',origin:{x:0,y:0},radius:.1,
      destructionEnabled:true,destructionVersion:2}}]:[];
  const mode=value.ambientMode;
  validate(!mode||['bright','dim','dark'].includes(mode),'预设光照模式无效。');
  return {sceneEvents,featureStates:doors,occlusionShapes:shapes,lights,...(mode?{lighting:{ambientMode:mode}}:{})};
}

// Materialize once at creation. Renaming or even replacing the source preset
// must not change the frozen opening used for later repairs in this instance.
export function materializeEnvironment(file,map){
  return structuredClone(checkedEnvironment(file,map));
}
const byId=(world,id)=>{
  const item=(world.environmentPresets||[]).find(p=>p.id===id);
  validate(item,'找不到预设，请刷新后重选。');
  return item;
};
function targetOf(world,scene,map,request) {
  if(request.restore==='preset')return materializeEnvironment(byId(world,request.presetId).data,map);
  if(request.restore==='opening'&&scene.openingEnvironment) {
    verifyMap(scene.openingEnvironment.map,map);
    const {sceneEvents,featureStates,occlusionShapes,lights,lighting}=scene.openingEnvironment;
    return structuredClone({sceneEvents,featureStates,occlusionShapes,lights,...(lighting?{lighting}:{})});
  }
  validate(['opening','original'].includes(request.restore));
  return {sceneEvents:[],featureStates:{},occlusionShapes:[],lights:fixtureLights(mapLights(map),map)};
}

export function previewReset(world,scene,map,request) {
  const target={fields:[],...openingFields(map),...targetOf(world,scene,map,request)};
  const past=deriveSceneState(scene.sceneEvents||[]),next=deriveSceneState(target.sceneEvents);
  const occupancy=environmentOccupancy(scene,map,past,next,{repair:true,target});
  const conflicts=[...occupancy.conflicts,...occupancy.landings.map(l=>({tokenId:l.tokenId,message:l.name+' 会失去支撑，请先调整位置。'}))];
  const holes=s=>s.floorSlabHits.length+s.roofBreaches.length;
  const ground=s=>s.craterRegions.length+s.l1Regions.length;
  const changed={before:past.damagedFeatureIds.length,after:next.damagedFeatureIds.length,
    fields:[scene.fields?.length||0,target.fields.length],pending:scene.fieldTasks?.length||0,
    holes:[holes(past),holes(next)],ground:[ground(past),ground(next)],
    doors:!same(scene.featureStates||{},target.featureStates),lights:!same(scene.lights||[],target.lights)||
      !same(past.destroyedLightIds,next.destroyedLightIds)||!same(scene.lighting,target.lighting),
    shapes:!same(scene.occlusionShapes||[],target.occlusionShapes),clearFog:request.restore==='original'};
  const guard=stableHash([scene.id,scene.mapPackage,refOf(map),scene.sceneEvents,scene.featureStates,scene.lights,
    scene.lighting,scene.occlusionShapes,scene.fields,scene.fieldJournal?.seq,scene.fieldTasks,scene.tokens,request.restore,request.presetId,target]);
  return {guard,conflicts,changed};
}

export function resetEnvironment(world,scene,map,payload){
  const peek=previewReset(world,scene,map,payload);
  validate(peek.guard===payload.guard,'场景或预设已变化，请重新预览。');
  validate(!peek.conflicts.length,peek.conflicts[0]?.message);
  const target=targetOf(world,scene,map,payload);
  const bound=(scene.lights||[]).filter(l=>l.tokenId||l.itemId||l.actorId||l.createdByRole==='player');
  if(payload.restore!=='original')target.lights=normalizeSceneLights([...target.lights,...bound]);
  delete scene.lighting;
  resetFields(scene,map);
  Object.assign(scene,target);
  return peek;
}

export function changePreset(world,scene,payload,context,resolveMap) {
  const {kind,id,presetId}=payload;
  const items=world.environmentPresets||[];
  const ref=()=>byId(world,presetId);
  const check=p=>validate(p.revision===payload.revision,'预设版本已变化，请重新选择。');
  if(kind==='create') {
    const preset=ref();
    check(preset);
    const map=resolveMap({mapPackage:preset.data.map});
    const target=materializeEnvironment(preset.data,map);
    validate(safeKey(payload.newSceneId)&&!world.scenes.some(s=>s.id===payload.newSceneId),'场景编号冲突。');
    const created=createEmptyWorldScene(world,{mapPackage:map,ruleset:context.ruleset,
      id:payload.newSceneId,name:nameOf(payload.name)}).scenes.at(-1);
    Object.assign(created,target);
    created.openingEnvironment={map:structuredClone(preset.data.map),name:preset.name,...structuredClone(target)};
    context.seedSceneTriggers?.(created);
    world.scenes.push(created);
    return {sceneId:created.id,created:true};
  }
  const update=kind==='replace'||kind==='rename';
  validate(['save','copy','replace','rename','import'].includes(kind),'预设操作无效。');
  const old=update||kind==='copy'?ref():null;
  if(old)check(old);
  const key=update?old.id:id;
  validate(safeKey(key)&&/^preset-[a-z0-9-]{1,72}$/i.test(key));
  validate(update||!items.some(p=>p.id===key)&&items.length<128,'预设编号已存在或数量达到 128 份上限。');
  const map=resolveMap(scene);
  if(old)verifyMap(old.data.map,map);
  let data;
  if(kind==='import'){
    const compact=materializeEnvironment(payload.data,map);
    data=captureEnvironment(compact,map);
  }else if(kind==='rename'||kind==='copy')data=structuredClone(old.data);
  else {
    data=captureEnvironment(scene,map,{include:payload.include});
    materializeEnvironment(data,map);
    validate(stableHash(data)===payload.guard,'当前环境已改变，请重新预览。');
  }
  const entry={id:key,name:nameOf(payload.name),revision:update?old.revision+1:1,data};
  world.environmentPresets=update?items.map(p=>p.id===key?entry:p):[...items,entry];
  return {sceneId:scene.id,presetId:key,revision:entry.revision};
}

export function previewPreset(world,scene,map,request) {
  if(request.restore)return previewReset(world,scene,map,request);
  let data=request.kind==='import'?request.data:request.presetId?byId(world,request.presetId).data:
    captureEnvironment(scene,map,{include:request.include});
  const snapshot=materializeEnvironment(data,map);
  if(request.kind==='import')data=captureEnvironment(snapshot,map);
  return {guard:stableHash(data),name:request.presetId?byId(world,request.presetId).name:null,
    counts:[data.items.length,data.levels.length,data.ground.length,Object.keys(data.doors).length,data.lights.length,data.shapes.length],
    map:data.map,changes:snapshot.sceneEvents[0]?.precision||null};
}
