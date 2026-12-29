import { worldToLatLng } from '../engine/geometry.js';

// A display-only check. Never use viewport coordinates for rule decisions.
export function inViewport(api,point,margin=0) {
  const map=api.map;
  if(!map?.latLngToContainerPoint||!map.getSize)return true;
  const position=worldToLatLng(point,api.mapPackage.height);
  if(!margin&&map.getBounds)return map.getBounds().contains(position);
  const p=map.latLngToContainerPoint(position);
  const size=map.getSize();
  return p.x>=-margin&&p.y>=-margin&&p.x<=size.x+margin&&p.y<=size.y+margin;
}
