import { createNavigationGrid, inspectDirectNavigationPath } from '../engine/navigation.js';
import { floorBase, playableFloors, supportAt } from '../engine/support.js';

// A valid point needs both a walkable cell and real support on the requested
// level. Reuse one navigation snapshot for a whole party or both window sides.
export function standingCheck(map,scene,derived,floorId,diameterMeters,base,movementMode) {
  const floors = playableFloors(map);
  const floor = floors.find(f => f.id===floorId);
  if (!floor) return () => false;
  const navigation = createNavigationGrid(map,derived,base,{
    fields:scene.fields,appState:{sceneEvents:scene.sceneEvents || [],preferences:{featureStates:scene.featureStates || {},occlusionShapes:scene.occlusionShapes || []}},
    moverContext:{ floorId,diameterMeters,movementMode,elevationMeters:floorBase(floor),resolveSupport:true }
  });
  const r = diameterMeters/2/(map.metersPerUnit || 1);
  return (p, options) => {
    if (p.x<r || p.y<r || p.x>map.width-r || p.y>map.height-r) return false;
    const d = r - 1e-6;
    for (const [dx,dy] of [[0,0],[d,0],[-d,0],[0,d],[0,-d]]) {
      const supported = supportAt({x:p.x+dx,y:p.y+dy},map,derived,floorId,floors);
      if (supported.unsupported || supported.floorId!==floorId || (options?.level!=null ? supported.elevationMeters!==options.level :
          supported.elevationMeters<floorBase(floor) && derived.l0DepthBands?.length)) return false;
    }
    // A snapped vault may extend slightly beyond the physical landing.
    // Sweep that extension only, without treating the sill as walkable.
    return inspectDirectNavigationPath(navigation,options?.landingFrom ?? p,p,
      {diameterMeters,allowBlockedStartEscape:false}).valid;
  };
}
