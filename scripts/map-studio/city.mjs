import { lane } from './surfaces.mjs';
import { validateBlueprintProject } from '../../src/map-editor/blueprint.js';
import { assembleProject } from '../../src/map-editor/export.js';
import { mapFileHash } from '../../src/packages/map-archive.js';
import { prepareMapPackage } from '../../src/map-package/contract.js';

// The editor emits balanced groups, including nested <g> and self-closing
// elements. Only extract groups from this freshly generated editor SVG.
function group(svg, attribute) {
  const at=svg.indexOf(attribute);
  if (at<0) throw Error('编辑器输出缺少图层 '+attribute);
  const start=svg.lastIndexOf('<g ',at);
  let depth=0;
  for (const m of svg.slice(start).matchAll(/<g\b[^>]*>|<\/g>/g)) {
    depth+=m[0]==='</g>'?-1:m[0].endsWith('/>')?0:1;
    if (!depth) return svg.slice(start,start+m.index+m[0].length);
  }
  throw Error('编辑器输出图层不完整');
}

// Only the editor's untransformed structure and prop layers opt in.
// Doors and windows are attached to the measured walls. Include the full
// span of every moving leaf, roof overhangs and the ground's soft edge.
function layerExtent(project,section) {
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,pad=32;
  const include=([x,y])=>{
    x0=Math.min(x0,x);y0=Math.min(y0,y);
    x1=Math.max(x1,x);y1=Math.max(y1,y);
  };
  for (const item of project.objects) {
    if (item.points) item.points.forEach(include);
    else if (item.start && item.end) [item.start,item.end].forEach(include);
    else if (item.at) include(item.at);
    else if (item.kind!=='door' && item.kind!=='window') return '';
    pad=Math.max(pad,item.width||0,item.thickness||0,item.size||0);
  }
  for (const f of section.features) {
    if (!f.geometry?.points) return '';
    f.geometry.points.forEach(include);
  }
  const box=[x0-pad,y0-pad,x1+pad,y1+pad];
  if (!box.every(Number.isFinite)) return '';
  return ' data-art-bounds="'+box.join(' ')+'"';
}

function extendSlab(floor,addition) {
  floor.floorSlab.regions??=[floor.floorSlab.polygon];
  floor.floorSlab.regions.push(...(addition.floorSlab.regions ?? [addition.floorSlab.polygon]));
}

export async function assembleCity({data,svg,assets},projects,lanes,studio) {
  const roof=data.floors.find(f=>f.isRoof), upper=data.floors.find(f=>f.id==='L4-2');
  let art='', roofArt='';
  for (const [i,project] of projects.entries()) {
    validateBlueprintProject(project);
    const built=await assembleProject(project);
    const section=JSON.parse(JSON.stringify(built.data),(_,v)=>v==='watch-upper'?'L4-2':v);
    let drawing=built.svg.replaceAll('data-floor-id="watch-upper"','data-floor-id="L4-2"');
    // A generic editor export can supply shape-only placeholders when the
    // section has no separate damage layer. Use the city's registered L0/L1
    // surfaces and its own rubble material in that case. Keep custom art.
    if (studio) {
      for (const [fallback,path] of [['assets/crater-l0.svg','assets/l0_01_deep_crater_bedrock.webp'],
          ['assets/ruins-l1.svg','assets/l1_01_scorched_cracked_mud.webp']]) {
        if (!built.assets.has(fallback)) continue;
        if (!assets.has(path)) throw Error('缺少地表素材 '+path);
        drawing=drawing.replaceAll(fallback,path);
        for (const [key,pair] of Object.entries(section.artAssets?.ruins??{})) {
          for (const level of ['normal','severe']) if(pair[level]===fallback)
            pair[level]=data.artAssets.ruins[key]?.[level]??data.artAssets.ruins.default[level];
        }
        built.assets.delete(fallback);
      }
    }
    for (const [path,bytes] of built.assets) {
      if (assets.has(path)&&mapFileHash(assets.get(path))!==mapFileHash(bytes)) throw Error('分区图源冲突 '+path);
      assets.set(path,bytes);
    }
    const prefix=s=>s.replace(/(\sid="|url\(#|href="#)([^")]+)/g,(_,k,id)=>k+'zone'+i+'-'+id);
    art+=prefix(drawing.match(/<defs>[\s\S]*?<\/defs>/)[0]);
    for (const m of drawing.matchAll(/<g data-l2-patch="([^"]+)"/g)) art+=prefix(group(drawing,'data-l2-patch="'+m[1]+'"'));
    const extent=studio?layerExtent(project,section):'';
    for (const layer of ['l4','l5']) {
      const key='id="layer-'+layer+'"';
      if (drawing.includes(key)) art+=prefix(group(drawing,key).replace('<g ','<g'+extent+' '));
    }
    const second=section.floors.find(f=>f.floorIndex===1&&!f.isRoof);
    if (second) {
      if (second.id!==upper.id) throw Error('分区上层编号不匹配');
      extendSlab(upper,second);
      delete upper.cutoutPolygon;
    }
    const top=section.floors.find(f=>f.isRoof);
    if (top) {
      roof.roofAutoHideZones.push(...top.roofAutoHideZones);
      extendSlab(roof,top);
      roofArt+=prefix(group(drawing,'id="layer-floor-L4-roof"'));
    }
    for (const k of ['features','lights','portals','interiorDetails']) (data[k]??=[]).push(...section[k]||[]);
    data.artAssets??={};
    for (const k of ['ruins','joinery']) Object.assign(data.artAssets[k]??={},section.artAssets?.[k]||{});
  }
  let streets='';
  for (const {id,points} of lanes) {
    if (!points.every(p=>p.length===2&&p.every(Number.isFinite))) throw Error('街巷顶点无效');
    data.navigation.roads.push({id,kind:'alley',bufferWidth:3,curves:points.slice(1).map((p,i)=>[points[i],points[i],p,p])});
    if (studio) streets+=lane(points);
    else for (const [w,alpha] of [[4,.1],[3.6,.25],[3,.88]])
      streets+='<polyline points="'+points.join(' ')+'" fill="none" stroke="#baa27e" stroke-width="'+w+'" opacity="'+alpha+'" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  const cut=svg.indexOf('<g id="layer-floor-L4-roof"');
  if (cut<0||!svg.includes('data-floor-kind="roof">')) throw Error('缺少屋面层');
  svg=svg.slice(0,cut)+streets+art+svg.slice(cut).replace('data-floor-kind="roof">','data-floor-kind="roof">'+roofArt);
  data.featureCount=data.features.length;
  for (const k of ['features','lights','portals']) {
    if (data[k].length!==new Set(data[k].map(x=>x.id)).size) throw Error('分区编号重复 '+k);
  }
  prepareMapPackage({...structuredClone(data),svg});
  return {data,svg,assets};
}
