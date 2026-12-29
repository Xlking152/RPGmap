import { createMovementAuthority } from '../movement/authority.js';
import { allocateSpawnSlots } from '../spatial/kernel.js';
import { resolveWindowTraversal } from '../interaction/window-authority.js';
import { createNavigationBase } from '../engine/navigation.js';
import { standingCheck } from '../interaction/standing.js';
import { deriveSceneState } from '../engine/state.js';
import { inspectDesign,record } from './design-check.js';
export { inspectDesign } from './design-check.js';
import { assembleProject } from './export.js';
import { prepareMapPackage } from '../map-package/contract.js';
import { isOpening, round } from './project.js';
import { levelOf, STREET } from './storeys.js';
import { alignOpening,sides } from './openings.js';

export async function draftMap(project) {
  const {data,svg} = await assembleProject(project,true);
  return prepareMapPackage({...data,svg});
}

export function party(map,spawn,diameterMeters=1) {
  return allocateSpawnSlots(map,{fields:map.openingFields},spawn,6,{diameterMeters}).map((pt,i) => ({
    ...pt,id:'probe-'+i,actorId:'trial-'+i,placement:'map',floorId:spawn.floorId || STREET,diameterMeters
  }));
}

export function walkingTest(map) {
  const authority = createMovementAuthority(() => map);
  return (scene,token,point,checkLanding=false) => {
    const world = {activeSceneId:scene.id,scenes:[scene],actors:[]};
    const waypoint = {x:point[0],y:point[1],elevationMeters:token.elevationMeters};
    const result = authority({includeSegments:true,checkLanding,state:{preferences:{worldV2:world}},world,scene,token,origin:token,
      waypoints:[waypoint],capabilities:{canMove:true}});
    return { ...result, destination:result.valid && (result.supportedRoute?.at(-1) || {...waypoint,floorId:token.floorId}) };
  };
}

export async function inspectProject(p,diameter=1) {
  const summary=inspectDesign(p), {issues,floors,counts} = summary;
  if (issues.some(i => i.blocking)) return summary;
  const map = await draftMap(p);
  const base = createNavigationBase(map), walk=walkingTest(map);
  const scene = {id:'inspection',tokens:[],featureStates:{},sceneEvents:[],fields:map.openingFields};
  const derived = deriveSceneState([]), landing = new Map();
  const doorsOpen = {}, byId = new Map(p.objects.map(o => [o.id,o]));
  const slabs = p.objects.filter(o => o.terrain==='slab');
  for (const o of p.objects) if (o.kind==='door') doorsOpen[o.id]={open:true};
  const pawn = (floorId,[x,y]) => ({id:'walker',actorId:'test',placement:'map',floorId,x,y,diameterMeters:diameter,
    elevationMeters:map.floors.find(f => f.id===floorId).baseElevationMeters});
  const clear = (floorId,[x,y]) => {
    if (!landing.has(floorId)) landing.set(floorId,standingCheck(map,scene,derived,floorId,diameter,base));
    return landing.get(floorId)({x,y});
  };
  const opened = {...scene,featureStates:doorsOpen}, exits = new Map();
  // The portal endpoints alone can be valid inside a sealed landing.
  // Probe a full step on the SAME floor, including both side exits of
  // switchbacks. Never count walking straight back into the flight.
  const canExit = (floorId,point,other) => {
    const angle = Math.atan2(point[1]-other[1],point[0]-other[0]);
    const step = Math.max(diameter,p.grid.meters);
    const actor = pawn(floorId,point);
    if (!exits.has(floorId)) exits.set(floorId,standingCheck(map,opened,derived,floorId,diameter,base));
    const stand = exits.get(floorId);
    return [0,2,-2,1,-1].some(turn => {
      const a = angle+turn*Math.PI/4;
      const x = round(point[0]+step*Math.cos(a)), y = round(point[1]+step*Math.sin(a));
      if (!stand({x,y})) return false;
      const dest = walk(opened,actor,[x,y]).destination;
      return dest?.floorId === floorId && Math.hypot(dest.x-x,dest.y-y) < .01;
    });
  };
  const steps = new Map((map.portals || []).map(s => [s.stairFeatureId,s]));
  counts.stairs = steps.size;
  counts.slots = 0;
  let checked=0;
  for (const o of p.objects) {
    const floorId = levelOf(o);
    if (o.kind==='spawn') {
      const spawn=map.spawnPoints.find(a => a.id===o.id);
      const slots=party(map,spawn,diameter);
      counts.slots += slots.length;
      if (!clear(floorId,o.at)) record(issues,o,'出生中心落在障碍或悬空处。');
      if (slots.length<6) record(issues,o,'仅能放下 '+slots.length+' 人，还缺 '+(6-slots.length)+' 个空位。');
    }
    if (o.kind==='stair' && !o.disabled) {
      const s = steps.get(o.id);
      if (!s) {
        const level = floors.find(f => f.id===floorId);
        const next = floors.find(f => f.n===level.n+1);
        if (next && slabs.some(a => levelOf(a)===next.id &&
            (o.buildingId ? a.buildingId===o.buildingId : true))) record(issues,o,'上层缺少对应平台，楼梯未连通。',true);
        continue;
      }
      const to=s.targetFloorId;
      if (o.width<diameter || !clear(floorId,o.start) || !clear(to,o.end)) {
        record(issues,o,'梯宽不足或上下平台受阻。'); continue;
      }
      const up = walk(scene,pawn(floorId,o.start),o.end);
      const down = walk(scene,pawn(to,o.end),o.start);
      if (up.destination?.floorId!==to || down.destination?.floorId!==floorId) record(issues,o,'梯段无法双向通行，请检查碰撞与支撑。');
      else if (!canExit(to,o.end,o.start)) record(issues,o,'上层梯口没有可走出的通道。请留出前方或侧面平台。');
      else if (!canExit(floorId,o.start,o.end)) record(issues,o,'下层梯口没有可走出的通道。请检查平台和周围墙体。');
      else checked++;
    }
    if (!isOpening(o.kind)) continue;
    const host=byId.get(o.wallId), [a,b]=sides(host,o,diameter);
    const snap=alignOpening(p,host,o,undefined,diameter);
    if (snap.reason || Math.abs(snap.shift)>.001) record(issues,o,snap.reason || '沿墙移动 '+round(snap.shift)+' 米可对齐格心线。');
    if (o.width<diameter || !clear(floorId,a) || !clear(floorId,b)) {
      record(issues,o,'净宽不足或一侧缺少安全落点。'); continue;
    }
    if (o.kind==='window') {
      const feature=map.features.find(f => f.id===o.id);
      const opened={...scene,featureStates:{[o.id]:{shuttered:false}}};
      const check = pos => resolveWindowTraversal({scene:opened,token:pawn(floorId,pos),feature,mapPackage:map,source:{role:'player'}}).valid;
      if (!check(a) || !check(b)) record(issues,o,'开窗后无法双向翻越。');
    } else {
      const opened={...scene,featureStates:doorsOpen};
      if (!walk(opened,pawn(floorId,a),b).valid || !walk(opened,pawn(floorId,b),a).valid)
        record(issues,o,'开门后无法双向通过。');
    }
  }
  counts.checked=checked;
  if (!map.spawnPoints?.length) record(issues,null,'尚未指定出生点，试跑时可手动放置棋子。');
  return summary;
}
