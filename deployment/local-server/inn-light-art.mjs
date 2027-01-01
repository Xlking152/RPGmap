import sheet from '../../素材库/酒馆灯具.json' with {type:'json'};
import { polygonBounds } from '../../src/engine/geometry.js';
import { mapArchiveAssetUrl, mapFileHash } from '../../src/packages/map-archive.js';
import { lampImages, lampStates } from './lamp-art.mjs';
import { contactShadow } from './stair-art.mjs';

// The two installed inns have five image-based lamps and six vector dots.
// Check the entire original group, including any halo, on its original plane.
function fragment(map, marker, end, file, digest, layer) {
  const {svg}=map, start=svg.indexOf(marker);
  if (start<0 || start!==svg.lastIndexOf(marker)) return;
  const plane=svg.lastIndexOf('<g id="layer-',start);
  if (plane<0 || !svg.startsWith('<g id="layer-'+layer+'"',plane)) return;
  const last=svg.indexOf(end,start);
  if (last<0) return;
  const group=svg.slice(start,last+end.length);
  if (file.source==='candle-glow') return mapFileHash(Buffer.from(group))===digest ? group : undefined;
  if (!file.archivePath || map.manifest.files.find(f=>f.path===file.archivePath)?.sha256!==file.sha256) return;
  const url=mapArchiveAssetUrl(map,file.archivePath);
  if (group.includes(url) && mapFileHash(Buffer.from(group.replace(url,file.archivePath)))===digest) return group;
}

// On 1.0.1 the furniture is in L4, on 1.1.0 in L5. Both planes end just
// below the roof. A nested floor group keeps the lamps above opaque tables
// and inherits floor visibility and aperture clips, without attaching a light
// to the furniture or changing what breaking the table does.
const furnitureEnd='</g>\n  <g id="layer-floor-L4-roof"';
const tabletop='<g id="layer-floor-L4-1" data-floor-id="L4-1" data-floor-kind="floor" pointer-events="none">';
function surfaceMatches(map,{surfaceId,floorId}) {
  const end=map.svg.indexOf(furnitureEnd);
  const marker='data-feature-id="'+surfaceId+'"';
  const at=map.svg.indexOf(marker);
  const layer=map.svg.indexOf('<g id="layer-l4"');
  return floorId==='L4-1' && map.features.some(f=>f.id===surfaceId && f.floorId===floorId) &&
    layer>=0 && at>layer && at<end && at===map.svg.lastIndexOf(marker) &&
    end===map.svg.lastIndexOf(furnitureEnd) && !map.svg.includes('id="layer-floor-L4-1"');
}

// Both legacy corridor lamps are centred over the carpet. Project a brass
// wall arm from the north wall to each hook, without moving the light.
function wallArm(defs, shadow, [x,y]) {
  if (!defs.has('inn-arm')) {
    const metal=['#392616','#836443','#ccb482','#765332','#42301e','#201b13'];
    defs.set('inn-bronze','<linearGradient id="inn-bronze">'+
      [0,.22,.34,.55,.83,1].map((p,i)=>'<stop offset="'+p+'" stop-color="'+metal[i]+'"/>').join('')+
      '</linearGradient>');
    defs.set('inn-arm','<g id="inn-arm" fill="url(#inn-bronze)" stroke="#291e14" stroke-width=".012" filter="url(#'+shadow+')">'+
      '<path d="M-.123 0h.246v.083L.06 .17H-.06L-.123 .083Z"/><path d="M-.038 .08H.038V.806H-.038Z"/>'+
      [.1,.205,.714,.782].map(v=>'<rect x="-.056" y="'+v+'" width=".112" height=".049" rx=".011"/>').join('')+
      '<circle cx="-.08" cy=".058" r=".016" fill="#e2c898"/><circle cx=".08" cy=".058" r=".016" fill="#e2c898"/></g>');
  }
  return '<use href="#inn-arm" x="'+x+'" y="'+y+'" pointer-events="none"/>';
}

// The west end opens to the lounge, but the east end borders room 204.
// Trim the baked warm tint at the walls. Door state, physical light and
// destructive openings are still handled by the normal visibility system.
function hallClip(map, floorId) {
  const bounds=id=>polygonBounds(map.features.find(f=>f.id===id && f.floorId===floorId));
  const wall=bounds(sheet.corridor.wall), room=bounds(sheet.corridor.returnWall);
  if (!wall || !room || room.minY<=wall.maxY) return;
  const points=[[wall.minX,wall.maxY],[wall.maxX,wall.maxY],[wall.maxX,room.minY],
    [room.minX,room.minY],[room.minX,room.maxY],[wall.minX,room.maxY]];
  return '<clipPath id="inn-corridor"><polygon points="'+points.join(' ')+'"/></clipPath>';
}

function source(map, row, pair) {
  const {objectId,lightId,floorId,pointMeters:[x,y],overlay}=row;
  const [light,duplicate]=map.lights.filter(l=>l.id===lightId);
  if (!light || duplicate || light.floorId!==floorId || light.attachedFeatureId || light.x!==x || light.y!==y) return;
  const layer=floorId==='L4-1'?'l2':'floor-'+floorId;
  const group=fragment(map,'<g data-interior-decor="'+objectId+'"','</g>',pair,row.groupSha256,layer);
  if (!group || (row.surfaceId && !surfaceMatches(map,row))) return;
  const extra=overlay && fragment(map,'<image data-decor-id="'+overlay.objectId+'"','/>',overlay,overlay.groupSha256,layer);
  if (overlay && !extra) return;
  return {group,extra,row};
}

// Each frame is stored once per family. The old flame dot is omitted from
// both frames. Only the lit frame retains the original radial glow.
function draw(svg, groupList, pair, art, map) {
  const glow=pair.source==='candle-glow';
  const url=glow ? null : mapArchiveAssetUrl(map,pair.archivePath);
  const shared=groupList.length>1;
  const defs=new Map();
  const shadow='inn-'+groupList[0].row.assetId+'-contact';
  if (glow) defs.set(shadow,contactShadow(shadow,sheet.shadow));
  let foreground='';
  for (const {group,row,extra} of groupList) {
    const {floorId,rectMeters:[x,y,w,h]}=row;
    const head=group.slice(0,group.indexOf('>')+1);
    const body=group.slice(head.length,-4);
    const start=glow ? body.lastIndexOf('<circle ') : body.indexOf('<image ');
    if (start<0) return;
    const original=body.slice(start);
    if (!glow && !original.includes('x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"')) return;
    function frame(asset) {
      if (!asset) return original;
      const id='inn-'+asset.id;
      const href='data:image/webp;base64,'+asset.data;
      if (glow) {
        if (!defs.has(id)) defs.set(id,'<image id="'+id+'" width="'+w+'" height="'+h+'" href="'+href+'"/>');
        return '<use href="#'+id+'" x="'+x+'" y="'+y+'" filter="url(#'+shadow+')"/>';
      }
      const image=original.replace(url,href);
      if (!shared) return image;
      if (!defs.has(id)) defs.set(id,image.replace(' x="'+x+'" y="'+y+'"',' id="'+id+'"'));
      return '<use href="#'+id+'" x="'+x+'" y="'+y+'"/>';
    }
    let halo=body.slice(0,start);
    if (row.glowClip) {
      // The old hearth painted a 5.2 m disk past the wall and the eaves.
      // Confine only that baked glow, never the effective scene light.
      const {objectId,rectMeters:[left,top,width,height]}=row.glowClip;
      const rect='<rect x="'+left+'" y="'+top+'" width="'+width+'" height="'+height+'"';
      if (!map.svg.includes('<g data-interior-decor="'+objectId+'">'+rect)) return;
      defs.set('inn-hearth-floor','<clipPath id="inn-hearth-floor">'+rect+'/></clipPath>');
      halo='<g clip-path="url(#inn-hearth-floor)">'+halo+'</g>';
    } else if (row.bracketMeters) {
      const clip=defs.get('inn-corridor') || hallClip(map,floorId);
      if (!clip) return;
      defs.set('inn-corridor',clip);
      halo='<g clip-path="url(#inn-corridor)">'+halo+'</g>';
    }
    const toggle=lampStates(row,halo+frame(art.on),frame(art.unlit));
    const mount=row.bracketMeters ? wallArm(defs,shadow,row.bracketMeters) : '';
    const fixture=mount+head+toggle+'</g>';
    if (row.surfaceId) foreground+=fixture;
    svg=svg.replace(group,()=>row.surfaceId?'':fixture);
    // The old hearth also had a second burning campfire decal over the grate.
    if (extra) svg=svg.replace(extra,'');
  }
  if (defs.size) {
    if (!svg.includes('</defs>') || [...defs.keys()].some(id=>svg.includes('id="'+id+'"'))) return;
    svg=svg.replace('</defs>',()=>[...defs.values()].join('')+'</defs>');
  }
  return {svg,foreground};
}

export async function innLightArt(map, catalogue, read, fixtures=sheet.lights) {
  let svg=map.svg, foreground='';
  if (sheet.schemaVersion!==1 || sheet.kind!=='light' || sheet.policy!=='appearance-only' ||
      sheet.mapId!==map.id || !map.lights?.length) return svg;
  for (const [id,pair] of Object.entries(sheet.pairs)) {
    const groups=fixtures.filter(r=>r.assetId===id).map(r=>source(map,r,pair));
    if (!groups.length || groups.some(g=>!g)) continue;
    // A missing companion must not undo another fixture or the stair art.
    const art=await lampImages(id,pair,catalogue,read).catch(()=>null);
    const result=art && draw(svg,groups,pair,art,map);
    if (result) {
      svg=result.svg;
      foreground+=result.foreground;
    }
  }
  return foreground ? svg.replace(furnitureEnd,()=>tabletop+foreground+'</g>'+furnitureEnd) : svg;
}
