import { adjacentLandings, bodyWidth, reachesOpening, vacant } from './passage.js';
import { standingCheck } from '../interaction/standing.js';
import { terrainElevationAt } from '../elevation/model.js';
import { primaryFloorId } from '../engine/floors.js';
import { normalizePolygonGeometry, pointInPolygon } from '../engine/geometry.js';

// Both the marker and the movement authority use the nearest rim, not an
// arbitrary polygon vertex or the centre of a potentially very large pit.
export function resolvePitMove(token, map, derived, onRim, scene = {}) {
  if (token?.placement !== 'map' || token.locked || token.flying || token.levitating
    || (token.floorId && token.floorId !== primaryFloorId(map))) return null;
  const elevation = Number(token.elevationMeters) || 0;
  if (elevation > 0) return null;
  const climbing = elevation < 0;
  const verticalAction = climbing ? 'pit-climb' : 'pit-jump';
  const floorId=primaryFloorId(map);
  const ground = terrainElevationAt(token, map, derived);
  if (climbing !== (ground < 0)) {
    // A crater opened under a token, or was undone while the token was inside.
    if (ground > 0 || !vacant(scene,map,token,token,floorId) ||
        !standingCheck(map,scene,derived,floorId,bodyWidth(token),null,'walk')(token,{level:ground})) return null;
    return { x: token.x, y: token.y, elevationMeters: ground, verticalAction };
  }
  const scale = Number(map.metersPerUnit) || 1;
  const candidates = [];
  const pits = [...(derived.l0DepthBands || []),
    ...(map.terrainElevationZones || []).filter(zone => zone.elevationMeters < 0)];
  for (const { polygon } of pits) {
    if (!polygon || (climbing && !pointInPolygon(token, polygon))) continue;
    for (const rings of normalizePolygonGeometry(polygon)) {
      for (const ring of rings) {
        for (let i = 1; i < ring.length; i++) {
          const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
          const dx = bx - ax, dy = by - ay;
          const length = Math.hypot(dx, dy);
          if (!length) continue;
          const t = Math.max(0, Math.min(1, ((token.x - ax) * dx + (token.y - ay) * dy) / (length * length)));
          const x = ax + dx * t, y = ay + dy * t;
          const distance = Math.hypot(x - token.x, y - token.y);
          if (!reachesOpening(token,{x,y},map)) continue;
          const ux = distance ? (x - token.x) / distance : dy / length;
          const uy = distance ? (y - token.y) / distance : -dx / length;
          candidates.push({ x, y, ux, uy, distance });
          if (!distance) candidates.push({ x, y, ux: -ux, uy: -uy, distance });
        }
      }
    }
  }
  if (!candidates.length) return null;
  const diameter = bodyWidth(token);
  const stand = standingCheck(map,scene,derived,floorId,diameter,null,'walk');
  for (const edge of candidates.sort((a,b)=>a.distance-b.distance)) {
    const offset = Math.max(1.2,diameter/2+.1)/scale;
    const preferred = {x:edge.x+edge.ux*offset,y:edge.y+edge.uy*offset};
    const normal = {x:edge.ux,y:edge.uy};
    for (const p of adjacentLandings(map,token,edge,preferred,normal)) {
      const elevationMeters = terrainElevationAt(p,map,derived);
      if (!(climbing ? elevationMeters===0 : elevationMeters<0) ||
          !vacant(scene,map,token,p,floorId) || !stand(p,{level:elevationMeters,landingFrom:token})) continue;
      onRim?.({x:edge.x,y:edge.y});
      return {...p,elevationMeters,verticalAction};
    }
  }
  const {x,y}=candidates[0];
  onRim?.({x,y},'坑口过窄、路径受阻或没有空闲落点。');
  return null;
}
