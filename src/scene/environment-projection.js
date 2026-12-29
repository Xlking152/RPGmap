// Sandbox projection for comparing two versions of known components. The
// caller must supply an explicit stable mapping; a missing item never falls
// back to a nearby feature. A projected patch has no cost, GM act or chat.
import { deriveSceneState } from '../engine/state.js';
import { addDamage, createDamageLedger, cut, damageFrame, locateDamage, merge, reframeDamage } from '../engine/damage-space.js';

// Native area attacks store a hit polygon, including any void inside it.
// On the original host only surviving material can become a new opening.
// Both a subsequent repair and a design revision must use this same rule.
export function recordAreaHit(id,prior,outline,scale,geometry,key,whole=false) {
  const frame=prior?.frame||damageFrame(outline,scale);
  const ledger=whole?createDamageLedger():prior?.ledger||createDamageLedger();
  const fresh=ledger.parts.length?cut(geometry,locateDamage(frame,ledger,outline).geometry):geometry;
  return {id,frame,ledger:addDamage(frame,ledger,outline,fresh,key)};
}

export function damageBasis(events,active,id,host) {
  const pending=[];
  let basis=null;
  for(let i=events.length-1;i>=0;--i){
    const event=events[i];
    if(!active.has(event.id))continue;
    if(event.type==='reset'||event.featureIds?.includes(id))break;
    const item=event.precision?.items?.find(p=>p.id===id);
    if(item){
      const anchor=event.anchors?.find(a=>a.id===id);
      // A fully clipped local cut can become visible again on extension.
      if(anchor||item.rings.length||item.marks?.length)basis={item,anchor};
      break;
    }
    const whole=event.objectIds?.includes(id);
    if(whole||event.clipHits?.some(h=>h.featureId===id)||event.shapeIds?.includes(id)){
      if(!host||event.areaSnapshot?.destructionVersion!==2)return {item:{id}};
      const hit=whole?host.outline:merge((event.clipHits||[]).filter(h=>h.featureId===id).map(h=>h.polygon));
      if(!hit.length)return {item:{id}};
      pending.push({hit,whole,key:event.id});
      if(whole)break;
    }
  }
  if(!pending.length||basis&&!basis.anchor)return basis;
  let anchor=basis?.anchor;
  for(const {hit,whole,key} of pending.reverse())
    anchor=recordAreaHit(id,anchor,host.outline,host.scale,hit,key,whole);
  return {item:{id},anchor};
}

export function previewDamageTransform(scene,targets,metersPerUnit=1) {
  const derived=deriveSceneState(scene.sceneEvents);
  const active=new Set(derived.activeSceneEventIds);
  const items=[],anchors=[],conflicts=[],seen=new Set();
  for(const {id,outline,...options} of targets) {
    if(seen.has(id))throw Error('同一构件只能投影一次。');
    seen.add(id);
    const source=damageBasis(scene.sceneEvents,active,id);
    if(!source)continue;
    try {
      const result=reframeDamage(source.item,source.anchor,outline,metersPerUnit,options);
      if(result.conflicts.length)conflicts.push({id,reasons:result.conflicts});
      else {items.push(result.item);anchors.push(result.anchor)}
    } catch(e) {
      conflicts.push({id,reasons:[e.message]});
    }
  }
  // Slab artwork and its physical opening share a feature id. Keep all
  // unrelated openings, including ones with no authored slab feature.
  const grouped=new Map();
  for(const item of items){
    const {id,floorId}=item;
    const hits=derived.floorSlabHits.filter(h=>h.floorId===floorId&&h.slabFeatureId===id);
    const reference=hits[0]||item.slab;
    if(!reference)continue;
    // Only move apertures belonging to this slab. Leave unrelated openings,
    // including pre-physical events on the same floor, untouched.
    const {createsDropTo,fallHeightMeters}=reference;
    item.slab={createsDropTo,fallHeightMeters};
    if(!grouped.has(floorId))grouped.set(floorId,{floorId,roof:false,parts:[],trim:[]});
    const level=grouped.get(floorId);
    for(const h of hits)level.trim.push({id:h.id,rings:[]});
    for(const polygon of item.rings)level.parts.push({polygon,...item.slab,slabFeatureId:id});
  }
  const levels=[...grouped.values()];
  return {precision:{version:1,items,levels},anchors,conflicts};
}
