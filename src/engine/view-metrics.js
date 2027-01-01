export function viewMetrics(mapPackage,z,width,height,diameter=1.5){
  const u=mapPackage.metersPerUnit||1;
  const pixels=2**z/u;
  const cell=mapPackage.gridMode==='tactical' && mapPackage.gridSizeMeters || 1.5;
  const major=[cell,5,20,100,500].find(n=>n>=cell && n*pixels>=48-1e-5)??500;
  const side=Math.min(width,height);
  const fit=Math.log2(Math.max(1,side-2*Math.max(16,side*.05))*u/diameter);
  return {pixels,major,fit};
}

export function pixelsPerMeter(api){
  const z=api.map.getZoom?.();
  if(Number.isFinite(z))return 2**z/(api.mapPackage.metersPerUnit||1);
  const at=lng=>api.map.latLngToContainerPoint({lat:api.mapPackage.height,lng});
  return Math.abs(at(1).x-at(0).x)/(api.mapPackage.metersPerUnit||1)||1;
}
