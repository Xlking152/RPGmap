// Offline authoring only. Slots and package membership are historical facts.
// Always read current files, source pointers and companion states afresh.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inspectImage } from '../src/content/image.js';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { prefabs } from '../src/map-editor/prefabs.js';
import { V440_BUNDLED_MAPS as STANDARD_BUNDLED_MAPS } from './release-map.mjs';
import sheet from '../素材库/地图图集.json' with {type:'json'};
import inn from '../素材库/楼梯外观.json' with {type:'json'};
import roof from '../素材库/酒馆屋顶.json' with {type:'json'};
import finish from '../素材库/七图外观.json' with {type:'json'};
import free from '../素材库/营地与溪桥灯具.json' with {type:'json'};
import lamps from '../素材库/酒馆灯具.json' with {type:'json'};
import { fixtureSheets } from '../deployment/local-server/attached-light-art.mjs';
import stone from '../素材库/密室石门.json' with {type:'json'};
import gate from '../素材库/山隘升降闸.json' with {type:'json'};
import veil from '../素材库/神殿嵌石屏.json' with {type:'json'};

const root=new URL('../',import.meta.url);
const json=async file=>JSON.parse(await readFile(new URL(file,root),'utf8'));
const {grid,slots,runtime,derived,archive440}=sheet;
const numbered=Object.entries(slots).map(([n,row])=>({...row,seq:Number(n)})).sort((a,b)=>a.seq-b.seq);
const byId=new Map(numbered.map(r=>[r.assetId,r]));
const proposals=new Map(sheet.reviews.flatMap(({seq,...info})=>seq.map(n=>[n,info])));
const pairs=new Map([...Object.entries(lamps.pairs),...Object.entries(free.pairs),...fixtureSheets.map(s=>[s.assetId,s])]);
// The tavern uses standalone light IDs. Attached fixtures retain the
// attachedFeatureId recorded in each shipped map.
const sites=[
  ...lamps.lights.map(r=>({mapId:lamps.mapId,...r,source:lamps.pairs[r.assetId].source||'archive-image'})),
  ...free.packages.flatMap(({mapId,lights})=>lights.map(r=>({mapId,...r,source:'standalone'}))),
  ...fixtureSheets.flatMap(({assetId,source,packages})=>packages.flatMap(
    ({mapId,lights,rawBlocksMovement,blocksMovement})=>lights.map(r=>({
      mapId,...r,assetId,source,rawBlocksMovement,blocksMovement,
    })))),
];

export function atlasLocation(assetId) {
  const row=byId.get(assetId);
  if (!row) return;
  const {seq}=row, i=seq-1, size=grid.rows*grid.columns;
  const x=i%grid.columns,y=Math.floor((i%size)/grid.columns);
  const page='M'+String(Math.floor(i/size)+1).padStart(2,'0');
  return {seq,page,cell:(y+1)+'-'+(x+1),framePx:[grid.x[x],grid.y[y],grid.side,grid.side]};
}

// Do not use substring, label or hash matches as evidence of identity.
export function atlasAsset(query) {
  const q=query.trim();
  if (byId.has(q)) return q;
  const number=/^#?(\d+)$/.exec(q);
  if (number) return slots[String(Number(number[1])).padStart(3,'0')]?.assetId;
  const cell=q.toUpperCase().replace(/\s+/g,' ');
  return numbered.find(({assetId})=>{
    const c=atlasLocation(assetId);
    return c.page+' '+c.cell===cell;
  })?.assetId;
}

const states={
  door:['关闭','开门门槛'],window:['窗板合上','透光'],stair:['下层上行','上层回望'],light:['点亮','熄灭'],
};
// These slots describe available illustrations, not the list of images to
// embed when placing a prop. A light reference never counts as an archive use.
export function recipeSlots({files,preview,unlit}) {
  return unlit ? {texture:files.texture,alternate:unlit,...files} : {...(preview&&{preview}),...files};
}
export function lightBindings(assetId,query) {
  const pair=pairs.get(assetId);
  if (!pair) return [];
  return sites.filter(r=>r.assetId===assetId && (!query||r.lightId===query||r.objectId===query)).map(r=>({
    ...structuredClone(r),offId:pair.offId,
    ...(pair.archivePath&&{archivePath:pair.archivePath}),
  }));
}
export function lightRecipe(query) {
  for (const [id,pair] of pairs) if (query===id || query===pair.offId) return id;
  return sites.find(r=>r.lightId===query||r.objectId===query)?.assetId;
}
// A shared wood-door image (#059 / #060) never identifies a specific
// opening. Only registered features and their current artwork do.
const doors=[stone,gate,veil];
const doorSlots={texture:'closed',alternate:'open',leaf:'leaf',ruin:'broken'};
const doorStates={texture:'关闭',alternate:'开启 · 门槛',leaf:'开启 · 门扇',ruin:'破坏 · 碎石'};
const veilStates={texture:'关闭 · 日轮石屏',alternate:'开合共用 · 莲纹滑轨',ruin:'破坏 · 碎裂日轮'};
const gateStates={texture:'落下 · 栅闸',alternate:'落下与抬起 · 导槽和上梁',ruin:'破坏 · 残骸'};
export function doorRecipe(query) {
  return doors.find(d=>d.objectId===query || Object.values(d.states).includes(query))?.states.closed;
}
export function doorBindings(id) {
  return doors.filter(d=>d.states.closed===id).map(d=>({...structuredClone(d),recipeId:id}));
}
export function describeLights(rows) {
  if (!rows?.length) return '';
  if (rows.some(r=>r.source!==rows[0].source || r.source==='standalone'))
    return [...new Set(rows.map(r=>r.mapId))].map(id=>STANDARD_BUNDLED_MAPS.find(m=>m.id===id).localized+' '+rows.filter(r=>r.mapId===id).length+' 处').join('，');
  if (rows[0].source!=='attached-feature')
    return '酒馆 '+rows.length+' 处 · '+(rows[0].source==='candle-glow'?'原光晕':'原图配对');
  const rule=blocks=>blocks?'挡移动':'可通行';
  return STANDARD_BUNDLED_MAPS.flatMap(({id,localized})=>{
    const hits=rows.filter(l=>l.mapId===id);
    if (!hits.length) return [];
    const {rawBlocksMovement,blocksMovement}=hits[0];
    return [localized+' '+hits.length+' 处 · 原包声明'+rule(rawBlocksMovement)+' · L5 '+rule(blocksMovement)];
  }).join('，');
}
function addRecipes(items,recipes) {
  for (const recipe of recipes) {
    const {id,name,item:{kind},info,files,preview,unlit}=recipe;
    const [texture,alternate]=states[unlit?'light':kind]||['常态'];
    const binding=doors.find(d=>d.states.closed===id);
    const labels=binding ? binding.slide?veilStates:binding.lift?gateStates:doorStates : {texture,alternate,leaf:'门扇',ruin:'废墟',preview:'预览'};
    if (binding && (kind!=='door' || recipe.item.slide!==binding.slide || recipe.item.lift!==binding.lift ||
        Object.keys(files).length!==Object.keys(labels).length ||
        Object.keys(labels).some(slot=>files[slot]!==binding.states[doorSlots[slot]])))
      throw Error('请核对门的成套配方 '+id);
    for (const [slot,key] of Object.entries(recipeSlots(recipe))) {
      if (!items.has(key)) throw Error('配方尚未登记图集编号 '+id+' / '+key);
      items.get(key).recipes.push({id,name,kind,slot,state:labels[slot],usage:info,files,
        ...(preview&&{preview}),...(unlit&&{unlit})});
    }
  }
}

// Report both directions for an adopted appearance without claiming that the
// current recipe was packaged in the source map or replacing the source ID.
function linkAppearances(items) {
  for (const d of doors) for (const [key,assetId] of Object.entries(d.states)) {
    const entry=items.get(assetId);
    if (entry?.editor!==(key==='closed'?'预制':'配套') || entry.pixels.some((v,i)=>v!==d.pixels[key][i]) ||
        !entry.recipes.some(r=>r.id===d.states.closed && doorSlots[r.slot]===key))
      throw Error('请核对门的配套贴图 '+assetId);
    entry.doorBindings=doorBindings(d.states.closed);
  }
  for(const [id,{offId,source,pixels,ground}] of pairs) {
    const lit=items.get(id),off=items.get(offId);
    const linked=off?.recipes.some(r=>r.files.texture===id && (source&&!ground
      ? r.kind==='light' && r.files.alternate===offId
      : r.kind==='ground' && r.unlit===offId));
    if(!lit || off?.editor!=='配套' || !linked ||
      lit.pixels.some((v,i)=>v!==off.pixels[i] || v!==pixels[i]) || lit.sha256===off.sha256)
      throw Error('请复核灯具明暗图 '+id);
    lit.lightBindings=off.lightBindings=lightBindings(id);
  }
  const tile=items.get(roof.assetId);
  if (!tile || roof.mapId!==inn.mapId) throw Error('请复核旧屋面与石烟囱的对应关系');
  tile.roof={mapId:roof.mapId,floorId:roof.floorId,zoneId:roof.zoneId,rectMeters:roof.rectMeters,
    matchesArchive:tile.sha256===roof.sha256,includesChimney:roof.includesChimney,duplicate:roof.duplicate};
  for (const [slot,{objectId,sourceId,assetId,action,floorId}] of Object.entries(inn.slots)) {
    const current=items.get(assetId);
    if (!current?.recipes.some(r=>r.id===inn.recipeId&&r.slot===slot)) throw Error('酒馆楼梯配方不一致 '+assetId);
    const link={mapId:inn.mapId,objectId,sourceId,assetId,recipeId:inn.recipeId,slot,action,floorId};
    items.get(sourceId).appearance=link;
    current.appearance=link;
  }
}

async function readItem({assetId,seq,shadow},resource,row) {
  const generated=derived[assetId],art=runtime[assetId];
  const file=resource?.file || (art && 'src/render/map-art/'+art.file);
  if (!generated && !file) throw Error('图集编号缺少对应原图 '+assetId);
  const source=resource||row||generated;
  const label=source?.purpose || art?.label || generated?.label;
  const entry={...atlasLocation(assetId),assetId,label,layer:source?.layer||'状态',
    category:generated?'合成':art?'程序':'库',editor:generated?'衍生图':!row?'未入':row.companion?'配套':
      row.prefabs?.length?'预制':'目录',recipes:[],uses:[],proposal:{...proposals.get(seq),shadowProfile:shadow}};
  if (generated) return {...entry,...generated};
  const bytes=await readFile(new URL(file,root));
  const sha256=createHash('sha256').update(bytes).digest('hex');
  // The six legacy SVG overlays are indexed, never decoded as raster images.
  const {width,height}=file.endsWith('.svg')?resource:inspectImage(bytes);
  if ((resource && (resource.sha256!==sha256 || resource.width!==width || resource.height!==height)) ||
      (row && row.imageId!=='img-'+sha256)) throw Error('原图与登记信息不一致 '+assetId);
  return {...entry,path:file,sha256,pixels:[width,height],anchor:resource?.anchor,
    theme:source?.theme,ruinAssetId:resource?.ruinAssetId||undefined};
}

async function linkMap(items,{id,version,sourceDir,fingerprint}) {
  const source=sourceDir+'/map-source.json',data=await json(source),refs=new Map();
  if (data.id!==id || data.version!==version) throw Error('请核对地图与图源版本 '+id);
  for (const d of doors.filter(d=>d.mapId===id)) {
    const wall=data.L4.find(f=>f.id===d.hostFeatureId);
    const door=wall?.doors?.find(f=>f.id===d.objectId);
    if (!door || d.version!==version || d.fingerprint!==fingerprint ||
        door.assetId!==d.original.closed.id || door.openAssetId!==d.original.open.id ||
        [door.x,door.y,door.width,door.height].some((v,i)=>v!==d.rectMeters[i]))
      throw Error('请核对门、宿主墙与原包 '+d.objectId);
  }
  for (const sheet of fixtureSheets) {
    const attached=sheet.packages.find(p=>p.mapId===id);
    if (!attached) continue;
    const fixtures=data.L4.filter(f=>f.assetId===sheet.assetId);
    if (attached.version!==version || attached.fingerprint!==fingerprint ||
        fixtures.length!==attached.lights.length || fixtures.some(f=>f.blocksMovement!==attached.rawBlocksMovement ||
          (sheet.ruinAssetId && f.ruinAssetId!==sheet.ruinAssetId) ||
          !attached.lights.some(l=>l.objectId===f.id &&
            [f.x,f.y,f.width,f.height].every((v,i)=>Math.abs(v-l.rectMeters[i])<1e-9))))
      throw Error('请核对附着灯具与原包 '+id+' / '+sheet.assetId);
  }
  function walk(value,pointer='',owner) {
    if (value!==data && value.id) owner=value;
    for (const [field,child] of Object.entries(value)) {
      const path=pointer+'/'+field.replaceAll('~','~0').replaceAll('/','~1');
      if (child && typeof child==='object') walk(child,path,owner);
      else if (items.has(child)) {
        if (!refs.has(child)) refs.set(child,[]);
        refs.get(child).push({pointer:path,field,objectId:owner?.id??null,
          objectLabel:owner?.name||owner?.kind||owner?.category||null,level:owner?.floorId??null});
      } else if (typeof child==='string' && /(^assetId|AssetId)$/.test(field)) {
        throw Error('地图引用了未编号素材 '+id+' '+path+' '+child);
      }
    }
  }
  walk(data);
  const pack=finish.packages.find(p=>p.mapId===id&&p.fingerprint===fingerprint&&p.version===version);
  for(const r of finish.art){
    if (!pack?.ids.includes(r.id)) continue;
    const entry=items.get(r.id);
    if(!entry || !refs.has(r.original) || entry.pixels.some((v,i)=>v!==r.size[i])) throw Error('请核对七图外观 '+r.id);
    (entry.replaces??=[]).push({mapId:id,sourceId:r.original});
    items.get(r.original).currentArt=r.id;
  }
  const archive=archive440[id];
  for (const item of items.values()) {
    const references=refs.get(item.assetId)||[];
    const inArchive440=archive?.seq.includes(item.seq)??false;
    if (references.length || inArchive440) item.uses.push({id,name:data.name,version,source,references,
      inArchive440,archiveVersion:archive?.version});
  }
  return data.name;
}

export async function mapAtlas({query,map,gaps=false}={}) {
  const [{resources},editor]=await Promise.all([json('素材库/资源索引.json'),editorMaterials()]);
  const library=new Map(resources.map(r=>[r.id,r])),directory=new Map(editor.map(r=>[r.id,r]));
  const rows=await Promise.all(numbered.map(r=>readItem(r,library.get(r.assetId),directory.get(r.assetId))));
  const items=new Map(rows.map(r=>[r.assetId,r]));
  addRecipes(items,prefabs(editor));
  linkAppearances(items);
  const maps=new Map();
  for (const m of STANDARD_BUNDLED_MAPS) {
    const name=await linkMap(items,m);
    maps.set(m.id,m.id);
    maps.set(name,m.id);
  }
  const mapId=maps.get(map);
  if (map!==undefined && !mapId) throw Error('未找到地图 '+map);
  const target=query!==undefined && atlasAsset(query);
  const fixture=query!==undefined && !target && pairs.get(lightRecipe(query))?.source==='attached-feature';
  const door=doors.find(d=>d.objectId===query);
  const selected=rows.filter(r=>{
    if (mapId) r.uses=r.uses.filter(u=>u.id===mapId);
    if (door) {
      for (const u of r.uses) u.references=u.references.filter(p=>u.id===door.mapId && p.objectId===query);
      r.uses=r.uses.filter(u=>u.references.length);
    }
    if (r.doorBindings) r.doorBindings=r.doorBindings.filter(d=>!mapId || d.mapId===mapId);
    if (r.lightBindings) r.lightBindings=r.lightBindings.filter(l=>
      (!mapId||l.mapId===mapId) && (query===undefined||target||l.lightId===query||l.objectId===query));
    // A fixture may also reference generic rubble. Exact lamp lookups return
    // just the two faces and the originating feature, never that shared decal.
    if (fixture) {
      if (!r.lightBindings?.length) return false;
      r.uses=r.uses.filter(u=>r.lightBindings.some(l=>l.mapId===u.id));
      for (const u of r.uses) u.references=u.references.filter(p=>
        r.lightBindings.some(l=>l.mapId===u.id && l.objectId===p.objectId));
    }
    if(r.replaces && mapId) r.replaces=r.replaces.filter(p=>p.mapId===mapId);
    if (mapId && !r.uses.length && !r.replaces?.length && r.appearance?.mapId!==mapId && !r.lightBindings?.length && !r.doorBindings?.length) return false;
    if (query!==undefined && (target ? target!==r.assetId :
      !r.lightBindings?.length && !r.doorBindings?.some(d=>d.objectId===query) && r.roof?.duplicate.objectId!==query &&
      !r.uses.some(u=>u.references.some(p=>p.objectId===query)))) return false;
    return !gaps || (r.category==='库' && r.editor==='未入') || r.proposal.status==='补套';
  });
  const candidates=query!==undefined?[]:sheet.gaps.filter(g=>!mapId||g.maps.includes(mapId));
  const packed=selected.filter(r=>r.uses.some(u=>u.inArchive440));
  const positions=new Map(selected.flatMap(r=>(r.lightBindings||[]).map(l=>[l.mapId+'/'+l.lightId,l.source])));
  const summary={
    archive440:packed.length,archive440OutsideEditor:packed.filter(r=>r.editor==='未入').length,
    sourceAssets:selected.filter(r=>r.uses.some(u=>u.references.length)).length,
    sourceReferences:selected.flatMap(r=>r.uses.flatMap(u=>u.references)).length,
    lightPositions:positions.size,glowPositions:[...positions.values()].filter(s=>s==='candle-glow').length,
    attachedPositions:[...positions.values()].filter(s=>s==='attached-feature').length,
    doorPositions:new Set(selected.flatMap(r=>(r.doorBindings||[]).map(d=>d.mapId+'/'+d.objectId))).size,
    outsideEditor:selected.filter(r=>r.category==='库'&&r.editor==='未入').length,
    suggestedSets:selected.filter(r=>r.proposal.status==='补套').length,
    derived:selected.filter(r=>r.category==='合成').length,
  };
  return {archiveNote:sheet.archiveNote,reviewNote:sheet.reviewNote,shadow:sheet.shadow,
    count:selected.length,summary,assets:selected,gaps:candidates,completedSets:sheet.completedSets.filter(s=>s.seq.some(n=>selected.some(r=>r.seq===n)))};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const str={type:'string'},bool={type:'boolean'};
  const {values:args}=parseArgs({options:{map:str,query:str,gaps:bool,json:bool}});
  const result=await mapAtlas(args);
  if (args.json) console.log(JSON.stringify(result,null,2));
  else {
    for (const r of result.assets) console.log(['#'+String(r.seq).padStart(3,'0'),r.page+' '+r.cell,r.assetId,
      r.label,r.editor,r.proposal.status,r.recipes.map(p=>p.id+' '+p.state).join('、'),
      r.appearance?'酒馆采用 '+r.appearance.assetId:r.doorBindings?.length?r.recipes[0].name+' · '+r.doorBindings[0].objectId:describeLights(r.lightBindings),
      r.uses.map(u=>u.name).join('、')].join('\t'));
    for (const g of result.gaps) console.log([g.requestId,g.status,g.name,g.check].join('\t'));
  }
}
