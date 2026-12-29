import { createNavigationGrid, inspectDirectNavigationPath } from '../engine/navigation.js';
import { floorBase, playableFloors, supportAt } from '../engine/support.js';

// A valid point needs both a walkable cell and real support on the requested
// level. Reuse one navigation snapshot for a whole party or both window sides.
export function standingCheck(map,scene,derived,floorId,diameterMeters,base) {
  const floors = playableFloors(map);
  const floor = floors.find(f => f.id===floorId);
  if (!floor) return () => false;
  const navigation = createNavigationGrid(map,derived,base,{
    fields:scene.fields,appState:{sceneEvents:scene.sceneEvents || [],preferences:{featureStates:scene.featureStates || {},occlusionShapes:scene.occlusionShapes || []}},
    moverContext:{ floorId,diameterMeters,elevationMeters:floorBase(floor),resolveSupport:true }
  });
  const r = diameterMeters/2/(map.metersPerUnit || 1);
  return p => {
    if (p.x<r || p.y<r || p.x>map.width-r || p.y>map.height-r) return false;
    for (const [dx,dy] of [[0,0],[r,0],[-r,0],[0,r],[0,-r]]) {
      const supported = supportAt({x:p.x+dx,y:p.y+dy},map,derived,floorId,floors);
      if (supported.unsupported || supported.floorId!==floorId || supported.elevationMeters<floorBase(floor) &&
          derived.l0DepthBands?.length) return false;
    }
    return inspectDirectNavigationPath(navigation,p,p,{diameterMeters,allowBlockedStart:false}).valid;
  };
}
