import { isDeepStrictEqual } from 'node:util';
import sheet from '../../素材库/楼梯外观.json' with { type: 'json' };
import roof from '../../素材库/酒馆屋顶.json' with { type: 'json' };
import city from '../../素材库/百户朱漆楼梯.json' with { type: 'json' };
import loft from '../../素材库/百户夹楼.json' with { type: 'json' };
import { deriveId } from '../../src/map-editor/blueprint-geometry.js';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';
import { translate } from '../../src/map-editor/project.js';
import { stairKey } from '../../src/map-editor/stair-links.js';
import { mapArchiveAssetUrl, mapFileHash } from '../../src/packages/map-archive.js';
import { withInteriorDoorZones } from './interior-door-zones.mjs';
import { inheritsScene, sameSceneSource, sceneParent } from './scene-inheritance.mjs';
import { innLightArt } from './inn-light-art.mjs';
import { attachedLampSources, attachedLightArt } from './attached-light-art.mjs';
import { officialDoorArt, officialDoorSource } from './door-art.mjs';
import { editorMaterials } from './map-materials.mjs';
import { contactStyle, renderLinkedStairs, renderStairArt } from './stair-art.mjs';
import { originalPair, stairSlots as slots, stairSources } from './stair-sources.mjs';

import finish from '../../素材库/七图外观.json' with {type:'json'};

const skins = new WeakMap();
const cache = new WeakMap();

// Only SVG image references in the verified presentation use a versioned
// texture. The unqualified package URL continues to return the original.
async function finishView(map,svg,catalogue,read) {
  return paintSurfaces(map,svg,catalogue,read,finish.packages.find(p=>sameSceneSource(map,p)));
}

export async function paintSurfaces(map,svg,catalogue,read,pack,rows=finish.art) {
  if (!pack || finish.policy!=='appearance-only') return {svg};
  const files=new Map(),urls=new Map();
  const material=async id=>{
    const row=finish.art.find(r=>r.id===id);
    const [entry,extra]=catalogue.filter(e=>e.id===id);
    return row && entry && !extra ? read(entry,row.size).catch(()=>null) : null;
  };
  for(const row of rows){
    if (!pack.ids.includes(row.id) || !row.original ||
        !map.manifest.files.some(f=>f.path===row.archivePath && f.sha256===row.sha256)) continue;

    const key='href="'+mapArchiveAssetUrl(map,row.archivePath);
    if(!svg.includes(key+'"')) continue;
    const image=await material(row.id);
    if(!image) continue;
    files.set(row.archivePath+'?skin='+image.id,image);
    urls.set(key+'"',key+'?skin='+image.id+'"');
  }
  // Door fallback code matches the package URL exactly. A wall and its
  // opening can share one image, so never reskin an interactive group.
  const keep=new Set(map.features.filter(f=>f.interaction).map(f=>f.id));
  if(urls.size) svg=svg.split(/(?=<g id="feature-)/).map(part=>{
    const id=/^<g id="feature-([^"]+)"/.exec(part)?.[1];
    if (keep.has(id)) return part;
    return part.replace(/href="[^"]+"/g,key=>urls.get(key)||key);
  }).join('');
  // Use the original registered clip and elevation shadow. Only the two
  // outer tiles change, leaving the central grassy approach visible.
  if(pack.mapId==='cave-entrance-dungeon'){
    const hill=finish.art.find(r=>r.id==='p2-hill');
    const href=hill && urls.get('href="'+mapArchiveAssetUrl(map,hill.archivePath)+'"');
    const slope=href && await material('p2-slope');
    // Follow the registered water polygon, below its existing inner glint.
    const river=/<g data-water-id="underground-river"><polygon points="([0-9., ]+)"[^>]*\/><polygon [^>]*\/>/;
    const ridge='assets/l4_01b_cliff_rock_ridge.webp';
    if(slope && map.manifest.files.some(f=>f.path===ridge)){
      svg=svg.replace(river,(group,points)=>group+
        '<g id="underground-river-bank"><defs><pattern id="cave-shingle" patternUnits="userSpaceOnUse" width="2.4" height="1.4">'+
        '<image href="'+mapArchiveAssetUrl(map,ridge)+'" width="2.4" height="1.4" preserveAspectRatio="xMidYMid slice"/></pattern></defs>'+
        '<polygon points="'+points+'" fill="none" stroke="url(#cave-shingle)" stroke-linejoin="round" stroke-width="0.78" opacity="0.89"/></g>');
    }
    if(slope){
      const key=hill.archivePath+'?skin='+slope.id;
      files.set(key,slope);
      for(const x of ['0.344','29.612']){
        const placement=' x="'+x+'" y="34" width="15.244" height="9.2"';
        svg=svg.replace(href+placement,href.split('?skin=')[0]+'?skin='+slope.id+'"'+placement);
      }
    }
  }
  if(pack.mapId==='forest-ambush-bridge'){
    // Keep the fill inside the destructible polygon, including its exact
    // footprint, shadow and visibility on breach, repair and undo.
    const anchor='<polygon points="22,20.1 37.5,20.1 37.5,21.6 22,21.6" fill="#8f938d"';
    const stone=svg.includes(anchor) && await material('p2-parapet');
    if(stone){
      const pattern='<defs><pattern id="north-bank-masonry" patternUnits="userSpaceOnUse" x="22" y="20.1" width="5.167" height="1.5">'+
        '<image width="5.17" height="1.5" preserveAspectRatio="none" href="data:image/webp;base64,'+stone.data+'"/></pattern></defs>';
      svg=svg.replace(anchor,pattern+anchor.replace('#8f938d','url(#north-bank-masonry)'));
    }
  }
  return {svg,files};
}

export async function mapSkin(map,ref,file,id) {
  const view=await mapAppearance(map,ref);
  const image=skins.get(view)?.get(file+'?skin='+id);
  if(image && image.id===id) return Buffer.from(image.data,'base64');
}
const innViews = new WeakMap();

function installed(map, ref) {
  return map.id === ref.id && map.version === ref.version &&
    (ref.fingerprint === undefined || ref.fingerprint === map.fingerprint) &&
    map.source === 'installed-map-package' && map.manifest?.id === map.id && map.manifest.version === map.version;
}

function officialInn(map) {
  return map.id === sheet.mapId &&
    (inheritsScene(map) || sheet.packages.some(row => row.version === map.version && row.fingerprint === map.fingerprint));
}

// The old roof image already includes a stone chimney. Remove the extra
// vector decoration only from the exact registered standard-assembly group.
function roofView(map) {
  if (roof.mapId !== map.id || roof.policy !== 'appearance-only' || !roof.includesChimney ||
      map.manifest.files.find(f => f.path === roof.archivePath)?.sha256 !== roof.sha256) return map;
  const anchor = '<g id="layer-floor-' + roof.floorId + '"';
  const decor = '<g data-interior-decor="' + roof.duplicate.objectId + '"';
  const start = map.svg.indexOf(anchor), at = map.svg.indexOf(decor);
  const end = map.svg.indexOf('</g></g>', at);
  if (start < 0 || at <= start || end < at || map.svg.lastIndexOf(anchor) !== start ||
      map.svg.lastIndexOf(decor) !== at) return map;
  const group = map.svg.slice(start, end + 8).replace(mapArchiveAssetUrl(map, roof.archivePath), roof.archivePath);
  if (mapFileHash(Buffer.from(group)) !== roof.groupSha256) return map;
  const svg = map.svg.slice(0, at) + map.svg.slice(end + 4);
  return Object.freeze({ ...map, svg, createSvg: () => svg });
}

// P4 artwork lives in the successor package. Match by authored object ID,
// not by a shared texture (e.g. two untouched ropes out of five).
const upgradedViews=new WeakMap();
const decorHref=/(?:<image data-decor-id="([\w-]+)"|<g data-interior-decor="([\w-]+)"[^>]*><image) href="([^"]+)"/g;
export function followBundledArt(view,successor){
  if(!successor || successor.id!==view.id || successor.manifest.appearanceSource!==sceneParent(view.id) ||
    (view.fingerprint!==sceneParent(view.id) && !inheritsScene(view)))return view;
  const cached=upgradedViews.get(view);
  if(cached?.successor===successor)return cached.result;
  const slots=new Map();
  const root=mapArchiveAssetUrl(successor,'assets/');
  for(const [,outdoor,interior,url] of successor.svg.matchAll(decorHref)){
    if(url.startsWith(root+'img-'))slots.set(outdoor||interior,url);
  }
  const base=mapArchiveAssetUrl(view,'assets/');
  const svg=view.svg.replace(decorHref,(tag,outdoor,interior,url)=>{
    const next=slots.get(outdoor||interior);
    if(!next || !url.startsWith(base) || url.startsWith(base+'img-'))return tag;
    return tag.replace(url,next);
  });
  const result=svg===view.svg?view:Object.freeze({...view,svg,createSvg:()=>svg});
  upgradedViews.set(view,{successor,result});
  return result;
}

// Interior marker visibility is part of the controls, including when the
// GM selects the original artwork. No edits are made to the host's map.
export function installedMapView(map, reference, options = {}) {
  if (installed(map, reference) && officialInn(map)) {
    let views = innViews.get(map);
    if (!views) {
      const original = withInteriorDoorZones(map);
      views = { original, current: roofView(original) };
      if (Object.isFrozen(map)) innViews.set(map, views);
    }
    map = options.original ? views.original : views.current;
  }
  return mapAppearance(map, reference, options);
}

// The store has verified the archive and every installed file. Match the
// exact groups from standard-assembly after rewriteMapArchiveResources.
function originalGroup(map, slot) {
  const { objectId, floorId, sourceId, rect } = sheet.slots[slot];
  const { archivePath, sha256 } = sheet.assets[sourceId];
  if (!sha256 || floorId !== (slot === 'texture' ? sheet.portal.floorId : sheet.portal.targetFloorId)
    || map.manifest.files.find(file => file.path === archivePath)?.sha256 !== sha256) return null;
  const [x, y, width, height] = rect;
  const anchor = `data-interior-decor="${objectId}"`;
  const group = `<g ${anchor} filter="url(#std-shadow-low)"><image href="${mapArchiveAssetUrl(map, archivePath)}" ` +
    `x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/></g>`;
  return map.svg.includes(group) && map.svg.indexOf(anchor) === map.svg.lastIndexOf(anchor) ? group : null;
}

async function artwork(entry, [width, height], materials) {
  const raw = await materials(entry.id);
  if (raw?.type !== 'image/webp' || raw.id !== entry.imageId) return null;
  const { asset } = inspectEditorImage(Buffer.from(raw.data, 'base64'), raw.type);
  if (asset.id !== entry.imageId || asset.data !== raw.data ||
    [entry, raw, asset].some(item => item.width !== width || item.height !== height)) return null;
  return asset;
}

async function pair(binding, materials, original, catalogue) {
  catalogue ??= await materials();
  const rows = slots.map(slot => catalogue.filter(item => item.id === binding.slots[slot].assetId));
  if (rows.some(matches => matches.length !== 1)) return;
  if (original && slots.every((slot,i)=>rows[i][0].imageId===original[slot])) return;
  const [[up], [down]] = rows;
  if (up.imageId === down.imageId) return;
  const [recipe, duplicate] = (up.prefabs || []).filter(item => item.id === binding.recipeId);
  if (duplicate || recipe?.item?.kind !== 'stair' ||
    !isDeepStrictEqual(recipe.files, { texture: binding.slots.texture.assetId, alternate: binding.slots.alternate.assetId })) return;
  const images = await Promise.all([up,down].map(row => artwork(row, binding.assets[row.id].pixels, materials)));
  if (images.every(Boolean)) return images;
}

// A local editor receives only public bindings. Its images and blueprint
// history remain authored originals, even after preview, save and export.
export async function editorAppearance(id,materials=editorMaterials) {
  if (id!==city.mapId) return null;
  const original=originalPair(city);
  const images=await pair(city,materials,original);
  if (!images) return null;
  const {blueprint,instances,shape,editor}=city;
  const keys=version=>instances.map(({objectId:id,ownerId,buildingId,start,end})=>
    stairKey({id,buildingId,start,end,...shape,...original},
      {id:ownerId,blueprintId:blueprint.id,version,turn:0,angle:0,mirror:false}));
  const {grid,floors,sampleKey,buildingId,start,end}=editor;
  const master=stairKey({id:blueprint.sourceId,buildingId,start,end,...shape,...original},{});
  const bed=translate(loft.originalBed,loft.move);
  const binding=(version,bed)=>({version,bed,
    keys:keys(version).map((key,i)=>key+deriveId(instances[i].ownerId,loft.sourceId))});
  const revision={...binding(loft.version,bed),from:JSON.stringify(loft.originalBed),
    next:binding(loft.override.version,translate(bed,loft.override.masterMove))};
  return {id,images,keys:keys(blueprint.version),blueprint,revision,
    frame:JSON.stringify([grid,floors,sampleKey,master]),shadow:contactStyle(city.art.shadow)};
}

async function project(map, materials, links, lamps, door) {
  let svg,files;
  const read=(entry,pixels)=>artwork(entry,pixels,materials);
  if (lamps.length || door) {
    const catalogue=await materials();
    // One missing state only disables its own set of images.
    svg=map.svg;
    for (const set of lamps) svg=await attachedLightArt(map,svg,set,catalogue,read).catch(()=>null) || svg;
    if (door) svg=await officialDoorArt(svg,door,catalogue,read).catch(()=>null) || svg;
    ({svg,files}=await finishView(map,svg,catalogue,read));
  } else if (links) {
    const images=await pair(city,materials,originalPair(city));
    if (images) svg=renderLinkedStairs(map,city,links,images);
  } else {
    const groups = slots.map(slot => originalGroup(map, slot));
    if (!groups.every(Boolean) && !inheritsScene(map)) return map;
    const catalogue=await materials();
    svg=await innLightArt(map,catalogue,read);
    const images=groups.every(Boolean) && await pair(sheet,materials,null,catalogue).catch(()=>null);
    if (images) svg=groups.reduce((text,group,i)=>text.replace(group,()=>
      renderStairArt(sheet,slots[i],'data:image/webp;base64,'+images[i].data)),svg);
  }
  if (!svg || svg===map.svg) return map;
  const view=Object.freeze({ ...map, svg, createSvg: () => svg });
  if(files?.size) skins.set(view,files);
  return view;
}

// Only the HTTP presentation changes. The authoritative package, file routes,
// saved references and design history keep the original immutable receipt.
export async function mapAppearance(map, reference, { original = false, materials = editorMaterials } = {}) {
  if (original || !installed(map, reference)) return map;
  const links=stairSources(map), lamps=attachedLampSources(map), door=officialDoorSource(map);
  if (!links && !lamps.length && !door && (!officialInn(map) ||
    sheet.schemaVersion !== 1 || sheet.kind !== 'stair' || sheet.policy !== 'appearance-only' ||
    sheet.states.flightId !== 'stair:' + sheet.portal.id || !isDeepStrictEqual(map.portals, [sheet.portal]))) return map;
  const reusable = materials === editorMaterials && Object.isFrozen(map);
  if (reusable && cache.has(map)) return cache.get(map);
  // A missing or damaged companion falls back to BOTH original images.
  const pending = project(map, materials, links, lamps, door).catch(() => map);
  if (reusable) cache.set(map, pending);
  const result = await pending;
  if (reusable && result === map) cache.delete(map);
  return result;
}
