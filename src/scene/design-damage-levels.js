// A precision item stores the effective damage to one slab. Its physical
// apertures are incremental, though: later repairs trim earlier parts by ID.
// Rebuild only owned apertures, remapping indices for unrelated parts on the
// same level so a future trim cannot accidentally target a neighbouring house.
const key=(id,floor,i)=>id+'-'+floor+'-'+i;
const remainder=(id,floor,i,n)=>id+'-remaining-'+floor+'-'+i+'-'+n;

export function apertureProjection(before,after,moved,conflict) {
  const slabs=new Set([...moved].filter(id=>before.features.get(id)?.supportSurface&&
    after.features.get(id)?.supportSurface));
  if(!slabs.size)return (_,output)=>output;
  const aliases=new Map(),live=new Map(),defaults=new Map();
  const clear=floor=>{
    for(const id of live.keys())if(before.features.get(id)?.floorId===floor)live.delete(id);
  };
  return (event,output)=>{
    if(event.type==='reset'){aliases.clear();live.clear();defaults.clear();return output;}
    const changes=new Map(),original=event.precision?.levels||[];
    const items=new Map((output.precision?.items||[]).filter(i=>slabs.has(i.id)).map(i=>[i.id,i]));
    const relevant=new Set(),references=new Map();
    function remember(id,h){
      if(!slabs.has(id))return;
      relevant.add(id);
      if(h)references.set(id,{createsDropTo:h.createsDropTo,fallHeightMeters:h.fallHeightMeters});
    }
    for(const h of event.floorSlabHits||[])remember(h.slabFeatureId,h);
    for(const level of original)if(!level.roof){
      for(const part of level.parts)remember(part.slabFeatureId,part);
      for(const trim of level.trim||[])remember(aliases.get(trim.id)?.owner);
    }
    for(const item of event.precision?.items||[])if(item.slab)remember(item.id,item.slab);
    for(const id of relevant){
      const item=items.get(id),reference=references.get(id)||defaults.get(id);
      if(!item||!reference){
        conflict(id,'楼板缺口缺少可核对的损伤归属，请先确认支撑。');
        continue;
      }
      defaults.set(id,reference);
      if(!changes.has(item.floorId))changes.set(item.floorId,[]);
      changes.get(item.floorId).push({...item,slab:reference});
    }
    const levels=original.slice();
    for(const floorId of changes.keys())if(!levels.some(l=>l.floorId===floorId&&!l.roof))
      levels.push({floorId,roof:false,parts:[],trim:[]});
    const updated=new Map();
    let edited=!!changes.size;
    for(const [index,level] of levels.entries()){
      if(level.roof)continue;
      const {floorId}=level,parts=[],trim=[],movedHere=changes.get(floorId)||[];
      if(!level.trim)clear(floorId);
      for(const [i,t] of (level.trim||[]).entries()){
        const row=aliases.get(t.id),owner=row?.owner;
        if(owner){
          for(const n of t.rings.keys())aliases.set(remainder(event.id,floorId,i,n),{owner});
          continue;
        }
        if(row?.id&&row.id!==t.id)edited=true;
        if(i!==trim.length)for(const n of t.rings.keys())
          aliases.set(remainder(event.id,floorId,i,n),{id:remainder(event.id,floorId,trim.length,n)});
        trim.push(row?.id?{...t,id:row.id}:t);
      }
      for(const [i,part] of level.parts.entries()){
        const oldKey=key(event.id,floorId,i);
        if(movedHere.some(item=>item.id===part.slabFeatureId)){
          aliases.set(oldKey,{owner:part.slabFeatureId});
          continue;
        }
        if(i!==parts.length)aliases.set(oldKey,{id:key(event.id,floorId,parts.length)});
        parts.push(part);
      }
      for(const item of movedHere){
        updated.set(item.id,item);
        for(const id of live.get(item.id)||[])trim.push({id,rings:[]});
        const ids=[];
        for(const polygon of item.rings){
          ids.push(key(event.id,floorId,parts.length));
          parts.push({...item.slab,polygon,slabFeatureId:item.id});
        }
        live.set(item.id,ids);
      }
      levels[index]={...level,parts,...(level.trim?{trim}:{})};
    }
    for(const id of event.featureIds||[])live.delete(id);
    if(!edited)return output;
    const result={...output,precision:{...output.precision,levels,
      items:output.precision.items.map(i=>updated.get(i.id)||i)}};
    if(event.floorSlabHits)result.floorSlabHits=event.floorSlabHits.filter(h=>{
      if(!updated.has(h.slabFeatureId))return true;
      aliases.set(h.id,{owner:h.slabFeatureId});
      return false;
    });
    return result;
  };
}
