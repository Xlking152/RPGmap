// Shared assertions for the original P8 campaign and its GM-approved copies.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {waitImages} from './p8-cases.mjs';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const fileHash=async file=>sha(await readFile(file));
const digest=value=>sha(JSON.stringify(value));
const slots=Object.keys(city.slots);
const ids=city.instances.map(r=>r.objectId);
export const images=(rows,recipe)=>Object.fromEntries(slots.map(slot=>{
  const id=city.slots[slot].assetId.replace(city.recipeId,recipe);
  return [slot,rows.find(r=>r.id===id).asset.id];
}));

// Compare the actual active scene and the complete non-SVG response for
// original and projected views. Never write a character sheet or a token
// credential into the evidence.
export async function state(b) {
  const {ref,world,scene,revision,data,identity}=await b.invoke(async a=>{
    const s=a.world.getActiveScene(),ref=s.mapPackage;
    const url='/api/packages/maps/'+ref.id+'/'+ref.version;
    const read=async suffix=>{
      const {svg,...rest}=await (await fetch(url+suffix,{cache:'no-store'})).json();
      if (rest.manifest.composition) throw Error('Exposed authoring data');
      return JSON.stringify(rest);
    };
    const data=await read('');
    if (data!==await read('?mapArt=original')) throw Error('Non-visual package change');
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data));
    return {world:a.world.get().id,scene:s.id,revision:a.multiplayer.getStatus().revision,ref,
      identity:Array.from(new Uint8Array(hash),c=>c.toString(16).padStart(2,'0')).join(''),
      data:{tokens:s.tokens,lights:s.lights,doors:s.featureStates,events:s.sceneEvents,
        fields:s.fields,portals:a.mapPackage.portals}};
  });
  assert.equal(ref.id,city.mapId);
  assert.deepEqual([data.events.length,data.lights.length,data.tokens.length,data.portals.length],[100,268,1,18]);
  const [t]=data.tokens;
  assert.deepEqual([t.id,t.x,t.y,t.floorId],['p8-0',18,19.3,'L4-1']);
  const archive=await fileHash(path.join(b.root,'data/packages/maps',ref.id,ref.version,'package.rpgmap'));
  return {world,scene,revision,ref,archive,identity,events:data.events.length,lights:data.lights.length,
    token:[t.id,t.x,t.y,t.floorId],hashes:Object.fromEntries(Object.entries(data).map(([key,v])=>[key,digest(v||[])]))};
}

// Mount all 18 rooms in one viewport on each floor. Follow <use> to the
// actual image, wait for decode and hash the displayed bytes in Chrome.
export async function readFloor(b,slot) {
  const {floorId}=city.slots[slot];
  await b.invoke((a,floor)=>{
    a.floors.setActiveFloor(floor,true);
    a.floors.setRoofMode('reveal-interior');
  },floorId);
  await b.view([93,130],2);
  await waitImages(b);
  const {floor,found}=await b.invoke(async (a,ids,upper)=>{
    const found={},seen=new Map();
    for (const id of ids) {
      const selector='#map ['+(upper?'data-landing-for':'data-feature-id')+'="'+id+'"]';
      const nodes=document.querySelectorAll(selector+' :is(image,use)');
      const node=nodes[0],r=node?.getBoundingClientRect();
      if (nodes.length!==1||!r.width||!r.height) throw Error('No unique visible stair '+id);
      const linked=node.localName==='use';
      const image=linked?document.querySelector('#map '+node.href.baseVal):node;
      const url=image.href.baseVal;
      if (!seen.has(url)) {
        await image.decode();
        const bytes=url.startsWith('data:image/webp;base64,')?
          Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0)):await (await fetch(url)).arrayBuffer();
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        seen.set(url,'img-'+Array.from(new Uint8Array(hash),c=>c.toString(16).padStart(2,'0')).join(''));
      }
      found[id]={hash:seen.get(url),linked,box:[r.x,r.y,r.width,r.height].map(v=>+v.toFixed(3))};
    }
    return {floor:a.floors.getActiveFloorId(),found};
  },ids,slot==='alternate');
  assert.equal(floor,floorId);
  return found;
}
