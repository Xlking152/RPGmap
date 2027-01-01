import { resolveTokenFloorId } from '../engine/floors.js';
import { airborne, floorBase, playableFloors } from '../engine/support.js';
import { portalLockedState } from '../engine/portals.js';
import { standingCheck } from '../interaction/standing.js';
import { walkingRoute } from './support-route.js';
import { adjacentLandings, bodyWidth, reachesOpening, vacant } from './passage.js';

export const passageLabels = new Map([
  ['stairs-up','上楼'], ['stairs-down','下楼'], ['chimney-in','进入烟囱'], ['chimney-out','离开烟囱'],
]);

// Resolve from the authored link on both preview and commit. Decorative
// chimney images, ordinary doors and arbitrary floor links confer no ability.
export function floorPassage(t,map,scene,derived,s) {
  if (!s || s.kind!=='floor' || (!s.stair && !s.chimney) || airborne(t)) return;
  const floorId=resolveTokenFloorId(t,map);
  const reverse=floorId===s.targetFloorId;
  if (reverse ? !s.bidirectional : floorId!==s.floorId) return;
  const far={x:s.targetX,y:s.targetY};
  const entry=reverse ? far : {x:s.x,y:s.y};
  if (!reachesOpening(t,entry,map)) return;
  const exit=reverse ? {x:s.x,y:s.y} : far;
  const targetId=reverse ? s.floorId : s.targetFloorId;
  const floors=playableFloors(map);
  const from=floors.find(f=>f.id===floorId), to=floors.find(f=>f.id===targetId);
  if (!from || !to || from===to) return;
  const z=floorBase(from), endZ=floorBase(to);
  const action = s.chimney ? (reverse?'chimney-out':'chimney-in') : (endZ>z?'stairs-up':'stairs-down');
  const fail = reason => ({entry,action,reason});
  const lock=portalLockedState(s,scene,map);
  if (lock.locked || s.locked || z!==(t.elevationMeters??0) || derived.destroyedObjectIds?.includes(s.id) ||
      derived.clipHits?.some(h=>h.featureId===s.id)) return fail('通道已锁定、损毁或不在当前高度。');
  const diameter=bodyWidth(t);
  if (!(diameter<=(s.widthMeters??(s.stair?1.5:0))+1e-6)) return fail('通道净宽不足。');
  const start={...entry,floorId,elevationMeters:z};
  const end={...exit,floorId:targetId,elevationMeters:endZ};
  const approach=standingCheck(map,scene,derived,floorId,diameter);
  const depart=standingCheck(map,scene,derived,targetId,diameter);
  if (!approach(start,{landingFrom:t,level:z}) || !depart(end,{level:endZ})) return fail('通道出入口受阻。');
  const steps=[{start:{x:t.x,y:t.y,floorId,elevationMeters:z},end:start,index:0}];
  if (s.stair) {
    const flight=walkingRoute({...map,portals:[s]},derived,start,[end],floorId,diameter);
    if (!flight.stairLanding || flight.waypoints[0].floorId!==targetId ||
        !flight.steps.every(step=>(step.start.floorId===floorId ? approach : depart)(
          step.end,{landingFrom:step.start,level:step.start.elevationMeters}))) return fail('楼梯不连续或已损毁。');
    steps.push(...flight.steps);
  } else {
    if (exit.x!==entry.x || exit.y!==entry.y) return fail('烟囱通道未垂直对齐。');
    steps.push({start,end,index:0});
  }
  const point=adjacentLandings(map,t,exit,exit).find(p=>
    vacant(scene,map,t,p,targetId) && depart(p,{landingFrom:end,level:endZ}));
  if (!point) return fail('出口没有可用的相邻落点。');
  const landing={...point,floorId:targetId,elevationMeters:endZ};
  steps.push({start:end,end:landing,index:0});
  return {entry,action,landing,steps,waypoints:[landing]};
}
