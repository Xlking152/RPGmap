// Render-only treatment for studio editions. Keep world geometry, floor groups,
// material ownership and feature IDs unchanged for occlusion, damage and undo.
import { mapFileHash } from '../../src/packages/map-archive.js';

async function fittings(data,assets,library) {
  const paths=new Map([...assets].map(([path,bytes])=>[mapFileHash(bytes),path]));
  async function image(key) {
    const bytes=await library.read('kit-song-'+key),hash=mapFileHash(bytes);
    const path=paths.get(hash)??'assets/img-'+hash+'.webp';
    assets.set(path,bytes);
    return path;
  }
  for (const {id,interaction} of data.features) {
    if (data.artAssets?.joinery?.[id]) continue;
    if (!['door','window'].includes(interaction?.kind)) continue;
    const table=(data.artAssets??={}).joinery??={};
    table[id]=interaction.kind==='window'?
      {closed:await image('shutters'),open:await image('glass')}:
      {closed:await image('door'),open:await image('sill'),leaf:await image('leaf')};
  }
}

async function finishes(assets,library,materials) {
  const paths=new Map([...assets].map(([path,bytes])=>[mapFileHash(bytes),path]));
  let defs='';
  for (const [id,key,w,h=w] of materials) {
    const bytes=await library.read(key), hash=mapFileHash(bytes);
    const path=paths.get(hash)??'assets/img-'+hash+'.webp';
    assets.set(path,bytes);
    defs+='<pattern id="studio-'+id+'" width="'+w+'" height="'+h+'" patternUnits="userSpaceOnUse">'+
      '<image href="'+path+'" width="'+w+'" height="'+h+'" preserveAspectRatio="none"/></pattern>';
  }
  return '<defs>'+defs+'</defs>';
}

const rooms=[['plank','cf-l4-wood-plank-floor',4],['brick','l1-rampart',3.4],['stone','l1-paving',4]];
const landscape=[['earth','l1-sand',4.8],['silt','l1-mud',8.7],['track','L2-02',6.5]];
const contour=(shape,material,bands)=>bands.map(([width,alpha])=>
  '<'+shape+' fill="none" stroke="url(#studio-'+material+')" stroke-width="'+width+'" opacity="'+alpha+
  '" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>').join('');

function roomSurfaces(svg) {
  // These strips are the old, decorative board strokes, never walls or openings.
  return svg.replace(/(?:<rect x="3" y="[\d.]+" width="14" height="0\.338" fill="#(?:b08a60|aa8156)" \/>){28}/g,
    '<rect x="3" y="3" width="14" height="10" fill="url(#studio-plank)"/>')
    .replace(/(?:<rect x="3" y="[\d.]+" width="14" height="0\.515" fill="#(?:a78863|9e805e)" \/>){18}/g,
      '<rect x="3" y="3" width="14" height="10" fill="url(#studio-plank)"/>')
    .replaceAll('fill="#aa9679"','fill="url(#studio-brick)"')
    .replaceAll('fill="#43352b"','fill="url(#studio-stone)"');
}

// Imported huts use a rotated local drawing plane. Interactive openings are
// painted by the runtime in world metres. Move their host groups out of the
// local transform, retaining the original fallback art in its own group.
function alignOpenings(data,svg) {
  const hosts=new Map(data.features.filter(f=>f.interaction?.kind==='door'||f.interaction?.kind==='window').map(f=>[f.id,f]));
  let exterior='';
  const result=svg.replace(/(<g [^>]*data-feature-id="((?:gate-south|market-shop-03|residence-17)-[^"]+)"[^>]*>)([^]*?)<\/g>/g,
    (original,tag,id,body,offset)=>{
      if (!hosts.has(id)) return original;
      const parent=[...svg.slice(0,offset).matchAll(/<g transform="(translate\([^)]+\) rotate\([^)]+\) translate\([^)]+\))">/g)].at(-1);
      if (!parent||body.includes('<g ')) throw Error('门窗所在楼面不匹配 '+id);
      exterior+=tag+'<g transform="'+parent[1]+'">'+body+'</g></g>';
      return '';
    });
  return result.replace('<g id="layer-floor-L4-roof"',exterior+'<g id="layer-floor-L4-roof"');
}

// Restrict paint changes to the continuous map. Historical region exports keep
// their original colours and fingerprints. Leave coordinates and hit areas alone.
export function textureStreetLinks(svg) {
  return svg.replace(/<path\b[^>]*\bdata-lane="[^"]+"[^>]*>/g, path =>
    path.replace('stroke="#bc9e72"', 'stroke="url(#studio-track)"'))
    .replace(/(\.outside-roads\s+\.road\s*\{\s*stroke:\s*)#a69e83/g,'$1url(#studio-track)');
}

function citySurfaces(svg) {
  svg=svg.replace('<g class="city-art" data-city-art="districts">',
    '$&<rect width="6000" height="5000" fill="url(#studio-earth)" opacity=".34" pointer-events="none"/><rect width="6000" height="5000" fill="url(#studio-silt)" opacity=".36" pointer-events="none"/>');
  svg=svg.replaceAll('stroke="#ad8b61"','stroke="url(#studio-track)"');
  svg=svg.replace(/<pattern id="generated-courtyard-ground"[^]*?<\/pattern>/,s=>s.replaceAll('width="480" height="320"','width="12" height="8"'));
  svg=svg.replace(/<pattern id="generated-loess-terrain"[^]*?<\/pattern>/,s=>s.replaceAll('width="256" height="256"','width="24" height="24"'));
  svg=svg.replace(/<polyline points="([^"]+)" stroke="#(837663|bcb19a|928671)"[^>]*\/>/g,
    (_,points,ink)=>ink==='837663'?contour('polyline points="'+points+'"','track',[[4.7,.1],[4,.2],[3.35,.38],[2.85,.75]]):'');
  svg=svg.replace(/<rect x="0" y="0" width="20" height="16" fill="#c9b694" \/><image href="assets\/courtyard-ground-v3.webp" width="20" height="16" preserveAspectRatio="none"\/>/g,
    contour('rect x="1" y="1" width="18" height="14" rx="1.3"','stone',[[3,.09],[2.4,.18],[1.8,.38],[1.35,.52]]));
  // Small, low-resolution scatter sprites were stretched to several houses across.
  svg=svg.replace(/<image [^>]*class="city-prop-(green|ground)[^"]*"\/>/g,tag=>
    tag.replace(/(x|y|width|height)="(-?[\d.]+)"/g,(_,attr,v)=>attr+'="'+(v*.36).toFixed(2)+'"'));
  return svg.replace(/<polygon points="([^"]+)" fill="#504b45"\/>/g,(_,points)=>
    '<g fill="#291e13" stroke="#291e13" stroke-linejoin="round" pointer-events="none" transform="translate(.26 .4)">'+
    [[.95,.08],[.55,.13],[.18,.24]].map(([w,a])=>'<polygon points="'+points+'" stroke-width="'+w+'" opacity="'+a+'"/>').join('')+'</g>');
}

export function lane(points) {
  return contour('polyline points="'+points.join(' ')+'"','track',[[4.6,.09],[4,.17],[3.45,.36],[2.9,.79]]);
}

export async function finishLandscape(data,svg,assets,library,{city=false,room=false}={}) {
  if (room||data.id==='lanzhou-demo-house-tpl') await fittings(data,assets,library);
  if (!city&&!room) return svg;
  const materials=[...(city?landscape:[]),...(room?rooms:[])];
  const capital=city&&room&&data.id==='m7-layout-capital';
  if (capital) materials.push(['sandbar','kit-sand',16],['rubble','l1-rampart',12]);
  const defs=await finishes(assets,library,materials);
  if (capital) svg=await waterfront(svg,assets,library);
  if (city) svg=citySurfaces(room?alignOpenings(data,svg):svg);
  if (room) svg=roomSurfaces(svg);
  return svg.replace(/<svg\b[^>]*>/,tag=>tag+defs);
}

// Previously the blurred mask was clipped back to the same polygon, discarding
// its entire outer half. Extend only the paint, never its navigation polygon.
export async function finishScene(svg,assets,library) {
  if (svg.includes('data-interior-decor="tavern-roof-chimney"')) {
    const roof=await library.roof();
    const image=assets.get(roof.archivePath);
    const match=svg.match(/<g id="layer-floor-L4-roof"[^]*?(<g data-interior-decor="tavern-roof-chimney"[^]*?<\/g>)<\/g>/);
    if (image&&match&&roof.includesChimney&&mapFileHash(image)===roof.sha256&&mapFileHash(match[0])===roof.groupSha256)
      svg=svg.replace(match[1],'');
  }
  // Only the narrow strip of a riverbank decal fades. The water polygon
  // and its blocking or swimming rules stay independent of this mask.
  svg=svg.replace(/<clipPath id="(bank-\d+-clip-\d+)" clipPathUnits="userSpaceOnUse">(<rect [^>]+\/>)<\/clipPath>/g,
    (_,id,rect)=>'<mask id="'+id+'" maskUnits="userSpaceOnUse">'+rect.replace('/>',' fill="white" stroke="black" stroke-width=".38" filter="url(#std-feather-l2)"/>')+'</mask>')
    .replace(/(<g data-bank-decal="[^"]+" )clip-path="url\(#(bank-\d+-clip-\d+)\)"/g,'$1mask="url(#$2)"');
  if (svg.includes('data-feature-id="north-bank-dam"')) {
    const defs=await finishes(assets,library,[['masonry','l1-rampart',3]]);
    svg=svg.replace(/<svg\b[^>]*>/,tag=>tag+defs).replace('fill="#8f938d"','fill="url(#studio-masonry)"');
  }
  svg=svg.replaceAll('stroke="#423729" stroke-width="0.26" stroke-opacity="0.45"','stroke="#423729" stroke-width=".46" stroke-opacity=".24" filter="url(#std-feather-l2)"')
    .replaceAll('stroke-opacity="0.46" filter="url(#std-elev-blur)"','stroke-opacity=".28" filter="url(#std-elev-blur)"');
  return svg.replace(/<polygon points="([^"]+)" fill="url\(#(standard-l2-patch-\d+)\)" mask="url\(#(patch-mask-[\w-]+)\)"\/>/g,
    (_,points,id,mask)=>'<polygon points="'+points+'" fill="url(#'+id+')" stroke="url(#'+id+
      ')" stroke-width="1.4" stroke-linejoin="round" mask="url(#'+mask+')"/>');
}

async function waterfront(svg,assets,library) {
  const reeds=await library.read('kit-reeds');
  const path='assets/img-'+mapFileHash(reeds)+'.webp';
  assets.set(path,reeds);
  return svg.replace('.sandbar { fill: #c8c6ac;', '.sandbar { fill: url(#studio-sandbar);')
    .replace(/(\.(?:pass-wall|yamen-compound-wall) \{ fill: )url\(#masonry-texture\)/g,'$1url(#generated-wall-stone)')
    .replace('.ruin-wall { fill: none; stroke: #927b58;', '.ruin-wall { fill: none; stroke: url(#studio-rubble);')
    .replace('.ruin-foundation { fill: url(#rubble-pattern);', '.ruin-foundation { fill: url(#studio-rubble);')
    .replace(/<g class="reed-beds"[^]*?<\/g>/,group=>group.replace(/<path d="M(\d+) (\d+) l[^"]+"\/>/g,
      (_,x,y)=>'<g transform="translate('+x+' '+y+')" data-reed-bed="true">'+
        [[0,-53,35],[19,-72,40],[39,-49,28],[8,-37,34],[26,-31,38]].map(([left,top,size])=>
          '<image href="'+path+'" x="'+left+'" y="'+top+'" width="'+size+'" height="'+size+'"/>').join('')+'</g>'));
}
