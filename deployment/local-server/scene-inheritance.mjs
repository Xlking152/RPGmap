import { mapFileHash } from '../../src/packages/map-archive.js';
import finish from '../../素材库/七图外观.json' with {type:'json'};
import inn from '../../素材库/楼梯外观.json' with {type:'json'};

// Only the release's own structure can opt in. Never use a digest supplied
// by the importing project as the expected structure. Individual art checks
// still apply, including the exact anchor and both halves of each stair.
const base=inn.packages.find(row=>row.version==='1.1.0');
const sources=new Map(finish.packages.map(row=>[row.mapId,row]));
sources.set(inn.mapId,{...base,mapId:inn.mapId,structure:'ee28ed0339a69e0aa5d3c1c7c156ee2002086d8035f38e80ffd9c05061242d32'});
export const sceneParent=id=>sources.get(id)?.fingerprint;
const approved=new WeakMap();
const image=/(<g data-interior-decor="([a-z0-9-]+)" filter="url\(#std-shadow-low\)"><image href=")assets\/[a-zA-Z0-9_.-]+\.(?:webp|png|jpg|jpeg)" x="(-?\d+(?:\.\d+)?)" y="(-?\d+(?:\.\d+)?)"/g;
// Rugs use slice fitting without a drop shadow. Ignore only the textile
// and its placement, retaining the registered footprint and fitting mode.
const rug=/(<g data-interior-decor="[a-z0-9-]+-(?:rug|runner)"><image href=")assets\/[a-zA-Z0-9_.-]+\.(?:webp|png|jpg|jpeg)" x="-?\d+(?:\.\d+)?" y="-?\d+(?:\.\d+)?"/g;
const fixed=new Set(Object.values(inn.slots).map(s=>s.objectId));

// Only free scenery can translate. Retain ID, dimensions, rotation angle,
// layer, clipping, and every interactive group. A replacement href never
// authorizes a new library binding: each registered asset is checked again.
const decoration=/(<image data-decor-id="[a-zA-Z0-9_-]+" href=")assets\/[a-zA-Z0-9_.-]+\.(?:webp|png|jpg|jpeg)" x="-?\d+(?:\.\d+)?" y="-?\d+(?:\.\d+)?"( width="[\d.]+" height="[\d.]+")(?: transform="rotate\((-?[\d.]+) -?[\d.]+ -?[\d.]+\)")?/g;

// These seven originals start lit, with closed doors and clear windows.
// Compare a copy only. Keep the author's actual starting state in the map.
function originalStates(data,svg){
  const copy=structuredClone(data);
  for(const l of copy.lights||[])if(l.state==='extinguished')l.state='lit';
  for(const f of copy.features||[]){
    const initial=f.interaction?.initialState;
    if(f.category==='door'&&initial?.open===true)initial.open=false;
    if(f.category!=='window'||initial?.shuttered!==true||!initial.transparent)continue;
    const vision=f.capabilities?.vision;
    if(![f.shuttered,f.blocksVision,f.blocksLight,vision?.blocksLight,vision?.blocksVision,vision?.occluder].every(v=>v===true))continue;
    const at=svg.indexOf('<g id="feature-'+f.id+'"');
    const end=svg.indexOf('</g>',at);
    if(at<0||end<at)continue;
    const group=svg.slice(at,end);
    const pane='fill="#4e3522" stroke="#fef3c7"';
    if(!group.includes(pane))continue;
    svg=svg.slice(0,at)+group.replace(pane,'fill="rgba(186,230,253,0.72)" stroke="#fef3c7"')+svg.slice(end);
    initial.shuttered=f.shuttered=f.blocksVision=f.blocksLight=false;
    vision.blocksLight=vision.blocksVision=vision.occluder=false;
  }
  return {data:copy,svg};
}

export function sceneStructure({data,svg}) {
  const parent=sources.get(data.id);
  if(!parent)return null;
  ({data,svg}=originalStates(data,svg));
  const geometry=data.id!==inn.mapId
    ? svg.replace(decoration,(_,prefix,size,angle)=>prefix+'@"'+size+(angle?' rotate='+angle:''))
    : svg.replace(rug,'$1@"').replace(image,(_,prefix,id,x,y)=>
    prefix+'@"'+(fixed.has(id)?' x="'+x+'" y="'+y+'"':''));
  return mapFileHash(JSON.stringify([{...data,version:parent.version},geometry]));
}

export function matchesSceneSource(inspected) {
  const {manifest,data}=inspected;
  const parent=sources.get(manifest.id);
  return !!parent?.structure && data.id===parent.mapId &&
    manifest.appearanceSource===parent.fingerprint && manifest.version!==parent.version &&
    data.version===manifest.version && sceneStructure(inspected)===parent.structure;
}

export function rememberSceneSource(map,inspected) {
  if(matchesSceneSource(inspected)) approved.set(map.manifest,inspected.fingerprint);
}

export function inheritsScene(map) {
  return !!map.fingerprint && approved.get(map.manifest)===map.fingerprint &&
    map.id===map.manifest.id && map.version===map.manifest.version;
}

export function sameSceneSource(map,row) {
  return row.mapId===map.id && ((row.version===map.version && row.fingerprint===map.fingerprint) ||
    (inheritsScene(map) && row.fingerprint===sceneParent(map.id) && row.version===sources.get(map.id).version));
}
