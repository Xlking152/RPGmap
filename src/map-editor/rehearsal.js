// Stateless, manager-only sandbox. A request rebuilds a new scene from the
// validated draft and replays small input gestures. It cannot address a World,
// load paths, install an archive, or accept a caller's derived event/state.
import { validateProject,round } from './project.js';
import { STREET } from './storeys.js';
import { draftMap,party,walkingTest,inspectProject } from './inspection.js';
import { planProject } from './architecture.js';
import { deriveSceneState,commitRestoreEvent } from '../engine/state.js';
import { calibratedGrid, gridCenter } from '../engine/tactical-grid.js';
import { environmentArea } from '../scene/environment.js';
import { previewSceneArea,applyAreaTerrain } from '../scene/area-impact.js';
import { validateDoorInteraction } from '../interaction/door-authority.js';
import { listSceneWindows,resolveWindowTraversal,canSeeWindowFace,distanceTokenToWindowMeters,WINDOW_TRAVERSE_MAX_RANGE_METERS } from '../interaction/window-authority.js';
import { standingCheck } from '../interaction/standing.js';
import { sceneVisionContext,releaseVisionContexts } from '../vision/context.js';
import { buildLightSpillRenderData,isPointVisibleInFvttLighting } from '../vision/lighting-composer.js';
import { resolvePitMove } from '../movement/pit.js';
import { createMovementAuthority } from '../movement/authority.js';

const reject = message => {throw new Error(message);};
function assertValid(result) {
  if (!result.valid) reject(result.reason || result.message || '路线被阻挡或目标无效。');
  return result;
}

// A nearby edge can still be behind a wall. Check both sight of the
// entry and the complete route to the landing before offering the button.
function pitControl(map,scene,token,derived) {
  let rim;
  const to=resolvePitMove(token,map,derived,point=>{rim=point},scene);
  if (!to) return;
  const climb=to.verticalAction==='pit-climb';
  const {x,y}=climb ? token : rim || token;
  const {floorId,elevationMeters}=token;
  if (!climb && !isPointVisibleInFvttLighting({...sceneVisionContext(map,scene,null,{floorId}),
    observer:token,target:{x,y,floorId,elevationMeters},metersPerUnit:map.metersPerUnit})) return;
  const world={activeSceneId:scene.id,scenes:[scene],actors:[]};
  const route=createMovementAuthority(() => map)({state:{preferences:{worldV2:world}},world,scene,
    token,origin:token,destination:{...to,placement:'map'},verticalAction:to.verticalAction,operationType:'token.move',capabilities:{canMove:true}});
  if (route.valid) return {kind:'rim',climb,x,y,to};
}

function apply(map,p,scene,walk,step,index) {
  const {action,point,id} = step;
  const floor = map.floors.find(f => f.id===step.floorId && !f.isRoof);
  if (!floor) reject('请选择可站立的楼层。');
  const floorId = floor.id;
  const token = scene.tokens.find(t => t.id===step.token);
  const derived = deriveSceneState(scene.sceneEvents);
  const feature = map.features.find(f => f.id===id && (f.floorId||STREET)===floorId);
  const diameterMeters = scene.diameter;
  const context = {scene,token,feature,mapPackage:map,source:{role:'player'}};
  if (['walk','place','blast','pit'].includes(action) && (!Array.isArray(point) ||
    point.length!==2 || !point.every(Number.isFinite))) reject('请选择地图上的位置。');
  if (action==='place') {
    const [x,y] = point;
    if (!standingCheck(map,scene,derived,floorId,diameterMeters)({x,y})) reject('落点受阻或缺少支撑。');
    const actor = token || {id:'probe-0',actorId:'trial-0',placement:'map',diameterMeters};
    if (!token && scene.tokens.length) reject('请先选中测试棋子。');
    Object.assign(actor,{floorId,x,y,elevationMeters:floor.baseElevationMeters});
    if (!token) scene.tokens.push(actor);
    return '测试棋子已放置。';
  }
  if (action==='blast' || action==='pit') {
    const area = environmentArea({origin:{x:point[0],y:point[1]},shape:step.shape || 'circle',
      mode:action==='pit' ? 'obliterate' : 'progressive',floorId,layers:1,distance:step.radius ?? 1.5,
      width:3,angle:60,heading:step.heading || 0,depth:1.5,residue:action==='pit' ? '' : 'fire',
      bridge:step.bridge},map,'env-try-'+index);
    const hit = previewSceneArea(scene,map,area,floorId);
    applyAreaTerrain(scene,map,hit,{});
    return '波及 '+hit.targetIds.length+' 人，坠落 '+hit.fallenTokens.length+' 人。';
  }
  if (action==='restore') {
    if (!feature || !derived.damagedFeatureIds.includes(id)) reject('请选择已受损的物件。');
    scene.sceneEvents = commitRestoreEvent(scene,[id]).sceneEvents;
    return '已恢复物件。';
  }
  if (!token || token.floorId!==floorId) reject('请先在本层放置或选中测试棋子。');
  if (action==='walk') {
    const grid = calibratedGrid(map);
    const {x,y} = step.free ? {x:point[0],y:point[1]} : gridCenter({x:point[0],y:point[1]},grid,1,Math.ceil(diameterMeters/grid.meters));
    const path = assertValid(walk(scene,token,[x,y],!step.free));
    Object.assign(token,path.destination);
    const contact=path.contacts?.map(h=>h.when+' '+h.name).join('、');
    return '移动消耗 '+round(path.costMeters)+' 米。'+(contact?contact+'，试跑不掷骰或扣血。':'');
  }
  if (action==='rim') {
    const dest = pitControl(map,scene,token,derived)?.to;
    if (!dest) reject('请靠近可见且可通行的坑沿。');
    Object.assign(token,{x:dest.x,y:dest.y,elevationMeters:dest.elevationMeters});
    return dest.verticalAction==='pit-climb' ? '已爬出。' : '已跳入。';
  }
  if (action==='vault') {
    const r=assertValid(resolveWindowTraversal(context));
    if (r.kind!=='same-map') reject('试跑仅支持同图翻窗。');
    Object.assign(token,r.to);
    return '已翻窗。';
  }
  const item = p.objects.find(o => o.id===id);
  if (action!=='toggle' || !feature || !['door','window'].includes(item?.kind)) reject('请选择门或窗。');
  const open = !(scene.open[id] ?? item.open);
  if (item.kind==='door') {
    assertValid(validateDoorInteraction({...context,action:open ? 'open' : 'close'}));
    scene.featureStates[id] = {open};
  } else {
    if (derived.destroyedObjectIds.includes(id) || distanceTokenToWindowMeters(token,feature,1)>WINDOW_TRAVERSE_MAX_RANGE_METERS ||
      !canSeeWindowFace(scene,token,feature,map,derived)) reject('请靠近可见的窗户。');
    scene.featureStates[id] = {shuttered:!open};
  }
  scene.open[id] = open;
  return open ? '已打开。' : '已关闭。';
}

// Return presentation hints only. apply() validates the exact step again
// against the replayed draft, regardless of how the action was requested.
function trialControls(p,map,scene,token,derived) {
  if (!token) return [];
  const rows=[], items=new Map(p.objects.map(o=>[o.id,o]));
  const windows=new Map(listSceneWindows(scene,map).map(w=>[w.id,w]));
  for (const feature of map.features) {
    const {id}=feature, item=items.get(id);
    if ((feature.floorId||STREET)!==token.floorId || !item?.wallId) continue;
    const ctx={scene,token,feature,mapPackage:map,source:{role:'player'}};
    if (item.kind==='door') {
      const open=scene.open[id] ?? item.open;
      const r=validateDoorInteraction({...ctx,action:open ? 'close' : 'open'});
      if (r.target && (r.valid || r.code==='door_locked'))
        rows.push({id,kind:'door',open,locked:!r.valid,x:r.target.x,y:r.target.y});
      continue;
    }
    const win=windows.get(id);
    if (!win?.center || distanceTokenToWindowMeters(token,feature,1)>WINDOW_TRAVERSE_MAX_RANGE_METERS ||
        !canSeeWindowFace(scene,token,feature,map,derived)) continue;
    const vault=resolveWindowTraversal(ctx);
    const to=vault.valid && vault.kind==='same-map' ? vault.to : undefined;
    if (!win.destroyed || to) rows.push({id,kind:'window',open:!win.shuttered,...win.center,broken:win.destroyed,to});
  }
  const rim=pitControl(map,scene,token,derived);
  if (rim) rows.push(rim);
  return rows;
}

export async function rehearse(p,req,prepared) {
  const {steps=[],diameter=1} = req;
  if (!Array.isArray(steps) || steps.length>128) reject('每次试跑最多 128 步，请重新开始。');
  const map = prepared ?? await draftMap(p);
  const spawn = map.spawnPoints?.find(o => o.id===req.spawnId) || map.spawnPoints?.[0];
  const scene = { id:'draft',tokens:spawn ? party(map,spawn,diameter) : [],
    fields:map.openingFields,sceneEvents:[],featureStates:Object.create(null),open:Object.create(null),diameter,lights:map.lights };
  const walk = walkingTest(map);
  let message='点击棋子选择，点击目的地移动。';
  for (const [index,step] of steps.entries()) message=apply(map,p,scene,walk,step,index);
  const actor = scene.tokens.find(t => t.id===req.token) || scene.tokens[0];
  const floorId = req.view || actor?.floorId || req.floorId || STREET;
  const observer = actor?.floorId===floorId ? {...actor,elevationMeters:actor.elevationMeters+1.5} : null;
  const derived = deriveSceneState(scene.sceneEvents);
  const {lights,occluders} = sceneVisionContext(map,scene,null,{floorId});
  const {vLosPolygon,lightPolygons} = buildLightSpillRenderData({observer,lights,occluders,floorId});
  const controls=trialControls(p,map,scene,actor?.floorId===floorId ? actor : null,derived);
  releaseVisionContexts(map);
  const cut = new Map();
  for (const hit of derived.clipHits) {
    if (!cut.has(hit.featureId)) cut.set(hit.featureId,[]);
    cut.get(hit.featureId).push(hit.polygon);
  }
  return {floorId,message,tokens:scene.tokens,open:scene.open,los:vLosPolygon,lights:lightPolygons,
    controls,
    hidden:derived.destroyedObjectIds,damage:Object.fromEntries(cut),
    holes:derived.floorSlabHits.filter(h => h.floorId===floorId).map(h => h.polygon),
    pits:(derived.l0DepthBands || []).map(h => h.polygon),
    brokenLights:derived.destroyedLightIds,events:scene.sceneEvents.length};
}

export async function studioRequest({project,request}) {
  validateProject(project);
  if (![1,1.5,5,10,20].includes(request.diameter ?? 1)) reject('不支持的棋子体型。');
  if (request.action==='trial') return rehearse(project,request);
  if (request.action==='inspect') return inspectProject(project,request.diameter);
  const plan=planProject(project,request);
  const result=await inspectProject({...project,...plan.patch},request.diameter);
  return {...plan,...result};
}
