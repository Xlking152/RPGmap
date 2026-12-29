import { attackAreaToPolygon } from '../engine/geometry.js';

// Cursor geometry is public. Occupancy, active cuts, saves, defence and
// other actors are resolved only when the host validates the placement.
export function spellFootprint(spec,point,headingDeg=0,scale=1) {
  const length=spec.lengthMeters/scale,width=spec.widthMeters/scale;
  const angle=headingDeg%360*Math.PI/180,dx=Math.sin(angle),dy=-Math.cos(angle);
  const x=point.x-dx*length/2,y=point.y-dy*length/2;
  const area={shape:'rectangle',origin:{x,y},length,width,headingDeg};
  const wall=spec.kind==='stoneWall'||spec.kind==='fireWall'||spec.kind==='waterWall';
  const axis=wall?[[x,y],[x+dx*length,y+dy*length]]:undefined;
  const heatRings=[];
  if(spec.kind==='fireWall'){
    const far=spec.farMeters/scale;
    const shift=(spec.hotSide==='left'?1:-1)*(width+far)/2;
    heatRings.push(attackAreaToPolygon({...area,width:far,origin:{x:x+dy*shift,y:y-dx*shift}}));
  }
  return {area,axis,outline:[attackAreaToPolygon(area)],heatRings};
}
