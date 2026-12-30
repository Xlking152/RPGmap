// Catalogue identity and the inspected bytes must agree for BOTH states.
// When the lit art is unchanged let the map keep its original resource URL.
export async function lampImages(id, pair, catalogue, read) {
  const [lit,more]=catalogue.filter(r=>r.id===id);
  const [off,duplicate]=catalogue.filter(r=>r.id===pair.offId);
  const [recipe,other]=lit?.prefabs?.filter(r=>r.id===id) || [];
  if (more || duplicate || off?.companion!==true || other || recipe?.files?.texture!==id ||
      lit.imageId===off.imageId) return;
  if (['candle-glow','attached-feature','standalone'].includes(pair.source) && !pair.ground) {
    if (recipe.item?.kind!=='light' || recipe.files.alternate!==pair.offId) return;
  } else if (recipe.item?.kind!=='ground' || recipe.unlit!==pair.offId) return;
  const [on,unlit]=await Promise.all([lit,off].map(entry=>read(entry,pair.pixels)));
  if (on && unlit) return {on:on.id==='img-'+pair.sha256 ? null : on, unlit};
}

export function lampStates({lightId,floorId,pointMeters,objectId},lit,off,fixtureId) {
  const at=[floorId,...pointMeters].join();
  const fixture=fixtureId ? ' data-lamp-fixture="'+objectId+','+fixtureId+'"' : '';
  return '<g data-lamp-for="'+lightId+'" data-lamp-at="'+at+'"'+fixture+'>'+
    '<g>'+lit+'</g><g display="none">'+off+'</g></g>';
}
