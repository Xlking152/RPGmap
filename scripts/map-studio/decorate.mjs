import lamps from '../../素材库/酒馆灯具.json' with {type:'json'};
// Resolve scene-local material slots before writing the archive. No installed
// map, version registry, HTTP skin URL or adjacent map supplies image bytes.
import { mapArchiveAssetUrl, mapFileHash, rewriteMapArchiveResources } from '../../src/packages/map-archive.js';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';
import { prepareMapPackage } from '../../src/map-package/contract.js';
import { fixtureBindings, attachedLightArt } from '../../deployment/local-server/attached-light-art.mjs';
import { innLightArt } from '../../deployment/local-server/inn-light-art.mjs';
import { paintSurfaces } from '../../deployment/local-server/map-appearance.mjs';
import { renderStairArt } from '../../deployment/local-server/stair-art.mjs';
import { withInteriorDoorZones } from '../../deployment/local-server/interior-door-zones.mjs';
import { mapPrefabs } from '../../deployment/local-server/map-prefabs.mjs';
import finish from '../../素材库/七图外观.json' with {type:'json'};
import stairs from '../../素材库/楼梯外观.json' with {type:'json'};
import crypt from '../../素材库/密室石门.json' with {type:'json'};
import gate from '../../素材库/山隘升降闸.json' with {type:'json'};
import veil from '../../素材库/神殿嵌石屏.json' with {type:'json'};

export async function decorateScene(parts,library,slots) {
  const {data,assets}=parts;
  const {id,version}=data;
  const manifest={id,version,files:[...assets].map(([path,bytes])=>({path,sha256:mapFileHash(bytes)}))};
  const paths=new Map(manifest.files.map(f=>[f.sha256,f.path]));
  const keep=bytes=>{
    const hash=mapFileHash(bytes);
    const path=paths.get(hash)??'assets/img-'+hash+'.webp';
    assets.set(path,bytes);
    paths.set(hash,path);
    return path;
  };
  const resources=library.index.resources.map(({id,sha256})=>({
    id,imageId:'img-'+sha256,
    prefabs:mapPrefabs.filter(p=>(p.preview||p.files.texture)===id),
    companion:mapPrefabs.some(p=>p.unlit===id||p.files.alternate===id),
  }));
  const read=async (entry,[width,height])=>{
    const {asset}=inspectEditorImage(await library.read(entry.id));
    if (asset.type!=='image/webp'||entry.imageId!==asset.id||asset.width!==width||asset.height!==height)
      throw Error('绘制素材无效 '+entry.id);
    return asset;
  };
  const view=rewriteMapArchiveResources({data:structuredClone(data),svg:parts.svg,files:assets},manifest);
  const map=prepareMapPackage({...view,manifest},{source:'installed-map-package'});
  let svg=map.svg;
  if (id===stairs.mapId) {
    const fixtures=lamps.lights.map(row=>{
      const key=slots.get(row.overlay?.assetId);
      if (!key) return row;
      const sha256=resources.find(r=>r.id===key).imageId.slice(4);
      return {...row,overlay:{...row.overlay,sha256}};
    });
    svg=await innLightArt(map,resources,read,fixtures);
    for (const slot of ['texture','alternate']) {
      const {objectId,rect,sourceId}=stairs.slots[slot];
      const href=mapArchiveAssetUrl(map,stairs.assets[sourceId].archivePath);
      const [x,y,w,h]=rect;
      const original='<g data-interior-decor="'+objectId+'" filter="url(#std-shadow-low)"><image href="'+href+
        '" x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" preserveAspectRatio="xMidYMid meet"/></g>';
      const key=stairs.slots[slot].assetId;
      if (!svg.includes(original)||svg.indexOf(original)!==svg.lastIndexOf(original)) throw Error('楼梯原位不匹配 '+slot);
      const image=await read(resources.find(r=>r.id===key),stairs.assets[key].pixels);
      svg=svg.replace(original,()=>renderStairArt(stairs,slot,keep(Buffer.from(image.data,'base64'))));
    }
    const zones=withInteriorDoorZones(map).features;
    for (const feature of data.features) {
      const zone=zones.find(f=>f.id===feature.id)?.interiorZoneId;
      if (zone) feature.interiorZoneId=zone;
    }
  } else {
    const matches=row=>row.mapId===id;
    for (const binding of fixtureBindings(matches)) {
      const next=await attachedLightArt(map,svg,binding,resources,read);
      if (!next) throw Error('灯位或配套素材不匹配 '+id);
      svg=next;
    }
    const door=[crypt,gate,veil].find(matches);
    if (door) {
      const f=data.features.find(f=>f.id===door.objectId);
      if (f?.interaction?.hostFeatureId!==door.hostFeatureId) throw Error('门与墙体不匹配 '+id);
      const pair={};
      for (const [slot,key] of Object.entries(door.states)) {
        const image=await read(resources.find(r=>r.id===key),door.pixels[slot]);
        pair[slot]=keep(Buffer.from(image.data,'base64'));
      }
      if (door.lift) pair.lift=true;
      if (door.slide) pair.slide=true;
      ((data.artAssets??={}).joinery??={})[f.id]=pair;
    }
    const palette=finish.packages.find(matches);
    if (!palette) throw Error('未登记场景材质 '+id);
    const materialRows=finish.art.map(row=>slots.get(row.original)===row.id?
      {...row,sha256:resources.find(e=>e.id===row.id).imageId.slice(4)}:row);
    const surface=await paintSurfaces(map,svg,resources,read,palette,materialRows);
    svg=surface.svg;
    for (const [file,image] of surface.files) {
      const [path,skin]=file.split('?skin=');
      const url=mapArchiveAssetUrl(map,path)+'?skin='+skin;
      if (svg.includes(url)) svg=svg.replaceAll(url,keep(Buffer.from(image.data,'base64')));
    }
  }
  for (const {path} of manifest.files) svg=svg.replaceAll(mapArchiveAssetUrl(map,path),path);
  svg=svg.replace(/href="data:image\/webp;base64,([A-Za-z0-9+/=]+)"/g,(_,base64)=>'href="'+keep(Buffer.from(base64,'base64'))+'"');
  if (/data:image\/|\?skin=|\/api\/packages\//.test(svg)) throw Error('未解析的图源 '+id);
  const refs=JSON.stringify(data)+svg;
  for (const file of assets.keys()) if (!refs.includes(file)) assets.delete(file);
  parts.svg=id==='frontier-tavern-inn'?innSeating(svg):svg;
}

// L4-05E is a 403 x 261 furniture sheet. Only two table groups have
// separately positioned benches. Sample the three pieces independently
// without embedding duplicate images or changing the editor rectangles.
function innSeating(svg) {
  const file='assets/l4_05e_tavern_table_set.webp';
  function piece(id,x,y,w,h,[left,top,width,height]) {
    const sx=w/width,sy=h/height;
    return '<clipPath id="'+id+'"><rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"/></clipPath>'+
      '<g clip-path="url(#'+id+')"><image href="'+file+'" x="'+(x-left*sx)+'" y="'+(y-top*sy)+
      '" width="'+(403*sx)+'" height="'+(261*sy)+'" preserveAspectRatio="none"/></g>';
  }
  return svg.replace(/(<g data-interior-decor="tavern-1f-t([13])-bench-([ns])"[^>]*>)<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"[^>]*\/><line [^>]*\/>/g,
    (_,group,n,side,x,y,w,h)=>group+piece('bench-'+n+'-'+side,x,y,w,h,side==='n'?[85,6,222,52]:[85,188,222,53]))
    .replace(/(<g [^>]*data-feature-id="tavern-table-([13])"[^>]*>)<image href="assets\/l4_05e_tavern_table_set.webp" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" [^>]*\/>/g,
      (_,group,n,x,y,w,h)=>group+piece('table-'+n,x,y,w,h,[74,63,246,122]));
}
