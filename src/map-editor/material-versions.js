// A revision belongs to an editable project, never to the shared catalog or an installed map.
// Same pixels can serve several roles. Resolve the original slot exactly once, never transitively.
export const materialKey=(item,slot)=>[item?.kind || 'map',item?.liquid || item?.terrain || item?.material || 'base',slot].join('.');
const channels=['surface','ruin','crater','texture','underlay','alternate','leaf'];
const address=(item,slot)=>materialKey(item,slot)+'/'+item[slot];

export function reviseMaterial(project,item,slot,imageId) {
  const key=materialKey(item,slot), sourceId=(item || project.finishes)[slot];
  const versions=[...project.materialVersions || []];
  const index=versions.findIndex(v=>v.key===key && v.sourceId===sourceId);
  const current=versions[index];
  if (imageId===sourceId) {
    if (index>=0) versions.splice(index,1);
  } else if (imageId!==current?.imageId) {
    versions[index<0?versions.length:index]={...current,key,sourceId,imageId,revision:(current?.revision || 0)+1};
  }
  return versions;
}

export function resolveAppearance(p) {
  if (p.materialVersions===undefined) return p;
  const {materialVersions,...rest}=p;
  if (!materialVersions.length) return rest;
  const versions=new Map(p.materialVersions.map(v=>[v.key+'/'+v.sourceId,v.imageId]));
  const pins=new Map(), masters=new Map((p.blueprints || []).map(b=>[b.id+'@'+b.version,new Map(b.objects.map(o=>[o.id,o]))]));
  const byId=new Map(p.objects.map(o=>[o.id,o]));
  for (const i of p.instances || []) {
    const master=masters.get(i.blueprintId+'@'+i.version);
    for (const [source,id] of Object.entries(i.mapping)) {
      const excluded=pins.get(id) || new Set();
      const original=master?.get(source);
      for (const slot of channels) {
        if (i.pinned || i.pins?.[source]?.includes(slot) || !original || original[slot]!==byId.get(id)?.[slot]) excluded.add(slot);
      }
      pins.set(id,excluded);
    }
  }
  const locked=new Set(p.objects.filter(o=>o.locked).map(o=>o.id));
  function resolve(item) {
    if (item.locked || locked.has(item.wallId)) return item;
    let out=item;
    for (const slot of channels) {
      if (!item[slot] || pins.get(item.id)?.has(slot)) continue;
      const id=versions.get(address(item,slot));
      if (id) out={...out,[slot]:id};
    }
    return out;
  }
  return {...rest,objects:p.objects.map(resolve),...(p.finishes ? {finishes:resolve(p.finishes)} : {})};
}

// World metres, outside the painted silhouette. A continuous SVG needs no per-tile masks.
export function transition(item,project) {
  // Older projects used feather only as an assembly hint. Re-export their original SVG unchanged.
  if (project.softEdges===undefined || item.kind!=='ground' || !(item.feather ?? project.softEdges) || item.backdrop ||
      !['road','grass','mud','paving','brick','planks','rubble','pond','surface'].includes(item.terrain)) return [];
  return [[1.08,.06],[.87,.11],[.67,.18],[.5,.27],[.35,.37],[.21,.48],[.1,.6]];
}
