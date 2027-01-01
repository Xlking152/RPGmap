import {openingFrame} from './opening-frame.js';
import {featureToPolygon} from './geometry.js';
import {clip,cut,merge,substantial} from './damage-space.js';

// Build once for a mounted map. Mutable editor previews use a fresh index.
export function indexOpenings(map){
  const features=map?.features||[];
  const index=new Map(features.map(f=>[f.id,f]));
  const ground=map?.floors?.find(f=>!f.isRoof && f.kind!=='roof')?.id;
  const byHost=new Map();
  for(const f of features){
    const id=f.interaction?.hostFeatureId||f.hostFeatureId;
    if(!id || !['window','door'].includes(f.interaction?.kind||f.category))continue;
    const host=index.get(id);
    if(!host || (host.floorId||ground)!==(f.floorId||ground))continue;
    if(!byHost.has(id))byHost.set(id,[]);
    byHost.get(id).push({host,f});
  }
  return byHost;
}

// A broken leaf still has a sill. Only loss of the host footprint removes
// the opening itself. Recompute from replay so repair never revives a leaf.
export function unsupportedOpenings(map, derived, mounted) {
  const missing = new Set();
  if (!derived?.clipHits?.length && !derived?.destroyedObjectIds?.length) return missing;
  const gone = new Set(derived.destroyedObjectIds);
  const cuts = new Map();
  for (const hit of derived.clipHits || []) {
    if (!cuts.has(hit.featureId)) cuts.set(hit.featureId, []);
    cuts.get(hit.featureId).push(hit.polygon);
  }
  const byHost=mounted??indexOpenings(map);
  for(const id of new Set([...gone,...cuts.keys()])){
    for(const {host,f} of byHost.get(id)||[]){
      const footprint=installation(host,f);
      if(substantial(footprint)&&(gone.has(id)||!substantial(cut(footprint,merge(cuts.get(id))))))missing.add(f.id);
    }
  }
  return missing;
}

export function changedOpenings(map,before,after) {
  const a=unsupportedOpenings(map,before), b=unsupportedOpenings(map,after);
  return [...new Set([...a,...b])].filter(id=>a.has(id)!==b.has(id));
}

export function installedOpening(host,f){
  return !!host && substantial(installation(host,f));
}

function installation(host,f){
  if(!['wall','building','gate'].includes(host.category||host.kind))return [];
  try{return clip(featureToPolygon(host),featureToPolygon(f))}
  catch{return []}
}

// Diagnostic only. A missing binding must never pick a nearby wall.
export function openingIssues(map){
  const valid=new Set();
  for(const entries of indexOpenings(map).values())for(const {host,f} of entries){
    if(substantial(installation(host,f)))valid.add(f.id);
  }
  return (map.features||[]).filter(f=>['door','window'].includes(f.interaction?.kind||f.category)
    &&!valid.has(f.id)).map(f=>f.name||f.id);
}

export function openingWarnings(map,before,after,changed,repair){
  const notes=[],ids=new Set(changed.map(c=>c.id));
  const lost=unsupportedOpenings(map,after),prior=unsupportedOpenings(map,before);
  for(const [id,entries] of indexOpenings(map)){
    if(!ids.has(id))continue;
    const damage=merge(after.clipHits.filter(h=>h.featureId===id).map(h=>h.polygon));
    for(const {host,f} of entries){
      const label=(f.name||f.id)+' · ';
      const leaf=after.destroyedObjectIds.includes(f.id);
      if(lost.has(f.id)!==prior.has(f.id)){
        notes.push(label+(lost.has(f.id)?'失去支撑':'恢复支撑')+
          (ids.has(f.id)?'，直接命中只计一次':repair&&leaf?'，不修复已损坏的扇体':'，保留原开合记录'));
        continue;
      }
      const footprint=installation(host,f);
      const frame=openingFrame(f.geometry?.points,f.interaction?.widthEdgeFirst);
      if(!frame||!substantial(footprint)){
        notes.push(label+'安装范围不明，待裁定，保留原绑定');continue;
      }
      if(!damage.length||lost.has(f.id))continue;
      const {dx,dy,cx,cy,width,depth}=frame;
      const pt=(u,v)=>[cx+dx*u-dy*v,cy+dy*u+dx*v];
      const supports=[-1,1].map(sign=>{
        const u=sign*width/2,v=u*.9;
        const strip=clip(footprint,[pt(u,depth),pt(v,depth),pt(v,-depth),pt(u,-depth)]);
        return substantial(strip)&&!substantial(clip(strip,damage));
      });
      if(!supports.every(Boolean))notes.push(label+'安装端支撑不完整，待裁定。默认保留，可保护或单独移除。');
    }
  }
  return notes;
}
