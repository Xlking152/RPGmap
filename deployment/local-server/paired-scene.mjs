import {resolveAppearance} from '../../src/map-editor/material-versions.js';
import {basename} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {mapFileHash} from '../../src/packages/map-archive.js';
import {newProject,rectangle,translate,validateProject,wallTypes,round} from '../../src/map-editor/project.js';
import {inspectEditorImage,projectResources} from '../../src/map-editor/image-source.js';
import {STREET} from '../../src/map-editor/storeys.js';
import {sceneParent} from './scene-inheritance.mjs';

const box=o=>o.polygon || rectangle([o.x,o.y],[round(o.x+o.width),round(o.y+o.height)]);

export function projectFromScene(spec,s,index,original) {
  const {id}=spec;
  const p={...newProject(),id:'editor-'+id,sourceDigest:mapFileHash(JSON.stringify([spec.fingerprint,s])),
    name:s.name,version:s.version,theme:s.theme,grid:{cols:s.gridCols,rows:s.gridRows,meters:s.gridSizeMeters},images:[]};
  const report={id,version:s.version,fingerprint:spec.fingerprint,sourceDigest:p.sourceDigest,
    gridSnap:original.data.gridSnap??null,floors:[],objects:[],retained:[],lights:[],issues:[]};
  const levels=new Map([[STREET,STREET]]);
  if(s.floors?.length) p.floors=s.floors.filter(f=>!f.isRoof&&f.kind!=='roof').map((f,i)=>{
    const floor={id:i?'level-'+(i+1):STREET,n:i+1,height:f.zRange?f.zRange[1]-f.zRange[0]:3,name:f.name||f.id};
    levels.set(f.id,floor.id);
    return floor;
  });
  report.floors=[...levels];
  const images=new Map(),entries=new Map(index.resources.map(a=>[a.id,a]));
  const targets=new Map(),artTargets=new Map(),states=new Map();
  function retain(path,o,reason){report.retained.push({path,id:o?.id,reason});}
  function add(path,o,item,assetId,editable=false){
    const floorId=levels.get(o.floorId||STREET);
    if(!floorId) return retain(path,o,'未映射楼层');
    if(item.points?.some(([x,y])=>x<0||y<0||x>s.gridCols*s.gridSizeMeters||y>s.gridRows*s.gridSizeMeters))
      return retain(path,o,'轮廓延伸至图外，不裁切');
    const key='part-'+mapFileHash(JSON.stringify([path.split('[')[0],o.id||path])).slice(0,20);
    const obj={id:key,...(!editable&&{locked:true}),label:o.name||o.id||path,floorId,...item};
    let image;
    if(assetId){
      const entry=entries.get(assetId);
      const bytes=entry&&original.files.get('assets/'+basename(entry.file));
      if(bytes&&mapFileHash(bytes)===entry.sha256){
        const cached=images.get(entry.sha256);
        image=cached||{...inspectEditorImage(bytes).asset,label:assetId};
        obj.texture=image.id;
        obj.textureMode=item.kind==='wall'?'strip':item.terrain==='surface'?'tile':'contain';
      }else report.issues.push({path,assetId,reason:'未匹配原图，保留源文件贴图'});
    }
    p.objects.push(obj);
    if(image&&!images.has(image.id.slice(4))){images.set(image.id.slice(4),image);p.images.push(image);}
    report.objects.push({path,id:o.id,editorId:key,assetId,editable});
    if(editable) targets.set(key,o);
    if(item.kind==='light'||item.openingState){
      states.set(key,o);
      report.objects.at(-1).initialState=item.kind==='light'?'lit':item.openingState.split('-')[0];
    }
    if(image&&((path.startsWith('interiorDecors[')&&(editable||o.kind==='stairs'))||
        (path.startsWith('L2.decorations[')&&editable&&!o.tile))){
      artTargets.set(key,o);
      report.objects.at(-1).replaceable=true;
    }
  }
  function series(path,list,fn){(list||[]).forEach((o,i)=>fn(path+'['+i+']',o));}
  series('floors',s.floors,(path,f)=>{
    if(f.isRoof||f.kind==='roof'){
      if(f.cutoutPolygon)add(path,{...f,floorId:STREET},{kind:'ground',terrain:'roof',points:f.cutoutPolygon},f.surfaceAssetId);
    }else if(f.floorSlab?.polygon)add(path,{...f,floorId:f.id},{kind:'ground',terrain:'slab',points:f.floorSlab.polygon},f.surfaceAssetId);
  });
  series('L2.patches',s.L2?.patches,(path,o)=>add(path,o,{kind:'ground',terrain:'surface',points:box(o),difficult:!!o.difficultTerrain},o.assetId));
  for(const [path,list] of [['L2.waterBodies',s.L2?.waterBodies],['L3.liquidBodies',s.L3?.liquidBodies],['L3.waterBodies',s.L3?.waterBodies]])
    series(path,list,(key,o)=>add(key,o,{kind:'ground',terrain:'pond',points:box(o),waterLevel:o.waterLevelMeters??0},o.assetId));
  series('terrainElevationZones',s.terrainElevationZones,(path,o)=>{
    if(!o.elevationMeters)return retain(path,o,'特殊高差');
    add(path,o,{kind:'ground',points:box(o),terrain:o.elevationMeters>0?'hill':'depression',elevation:o.elevationMeters},o.assetId);
  });
  for(const [path,list] of [['L4',s.L4],['interiorDecors',s.interiorDecors],['L2.decorations',s.L2?.decorations]]){
    series(path,list,(key,o)=>{
      const {x,y,width:w,height:h}=o;
      if(o.radius&&!w){
        const points=Array.from({length:24},(_,i)=>[round(x+o.radius*Math.cos(i*Math.PI/12)),round(y+o.radius*Math.sin(i*Math.PI/12))]);
        return add(key,o,{kind:'ground',terrain:'prop',points},o.assetId,path==='interiorDecors'&&o.kind==='stool');
      }
      if(!o.polygon&&![x,y,w,h].every(Number.isFinite))return retain(key,o,'非矩形且缺少轮廓');
      if(o.category==='wall'&&!o.polygon&&Math.min(w,h)<=3&&Object.hasOwn(wallTypes,o.material)){
        const horizontal=w>=h;
        add(key,o,{kind:'wall',material:o.material,thickness:Math.min(w,h),
          start:horizontal?[x,y+h/2]:[x+w/2,y],end:horizontal?[x+w,y+h/2]:[x+w/2,y+h],
          ...(o.blockingHeightMeters>0&&{height:o.blockingHeightMeters})},o.assetId);
      }else{
        const terrain=['tree','bridge'].includes(o.category)?o.category:'prop';
        add(key,o,{kind:'ground',terrain,points:box(o)},o.assetId,
          (path==='L2.decorations'||(path==='interiorDecors'&&['bed','rug','bench','stool','furniture','prop'].includes(o.kind)))&&!o.polygon&&!o.doors&&!o.windows);
      }
      for(const type of ['doors','windows'])series(key+'.'+type,o[type],(k,v)=>{
        retain(k,v,'独立开口轮廓保留在原墙');
        const openingState=type==='doors'?(v.open?'door-open':'door-closed'):(v.shuttered?'window-closed':'window-open');
        add(k,v,{kind:'ground',terrain:'prop',points:box(v),openingState,
          floorId:levels.get(v.floorId||o.floorId||STREET)},v.assetId);
      });
    });
  }
  series('spawnPoints',s.spawnPoints,(path,o)=>add(path,o,{kind:'spawn',at:[o.x,o.y]},null,true));
  series('lights',original.data.lights,(path,o)=>{
    report.lights.push({id:o.id,fixture:o.attachedFeatureId,floor:o.floorId});
    const src=s.lights?.find(l=>l.id===o.id);
    add(path,o,{kind:'light',at:[o.x,o.y],bright:o.brightRadiusMeters??0,dim:o.dimRadiusMeters??o.radiusMeters,
      color:o.color||'#ffcc88',lit:o.state!=='off'&&o.state!=='extinguished',preset:'lamp'});
    if(!src)retain(path,o,'由装配器生成的光源，保留附着关系');
  });
  series('portals',s.portals,(key,o)=>{
    retain(key,o,'保留原入口、落脚点及交互半径');
    if(o.stair&&levels.get(o.targetFloorId))add(key,o,{kind:'stair',start:[o.x,o.y],end:[o.targetX,o.targetY],width:o.widthMeters||1.5});
  });
  for(const k of ['lighting','navigation','initialView','viewpoints','decals','L0','L1','L2','L3','floors','L5'])
    if(s[k]!=null)retain(k,s[k],'保留原装配参数');
  report.retained.push({path:'L4',reason:'阻挡、损伤、旋转、灯具和外观由原装配器计算，结构图仅供定位'});
  validateProject(p);
  return {project:p,report,targets,artTargets,states,source:s,spec};
}


// Reconstruct the baseline every time. Neither the report nor an editor-supplied
// path can select a field to write. Reject partial edits before any output.
export function applyScene(base,input,{preview=false}={}){
  validateProject(input);
  const {objects,version,images,...header}=resolveAppearance(input);
  const {objects:refs,version:old,images:originalImages,...expected}=base.project;
  if(!equal(header,expected)||objects.length!==refs.length)throw Error('工程来源、素材、图层或对象数量不符，不能合并。');
  // Trial requests intentionally send only image headers. Reuse the
  // original surfaces for collision checking. Export verifies all bytes.
  const resources=preview?null:projectResources({images});
  if(!preview)for(const original of originalImages){
    const record=images.find(a=>a.id===original.id);
    if(record&&!equal(record,original))throw Error('原图登记已修改，请使用替换贴图。');
  }
  const moves=[],files=new Map(),stateChanges=[];
  for(const [i,ref] of refs.entries()){
    const item=objects[i];
    if(equal(ref,item))continue;
    if(base.states.has(ref.id)){
      const original=base.states.get(ref.id);
      const key=ref.kind==='light'?'lit':'openingState';
      // Early P3 drafts predate the opening-state control.
      if(!Object.hasOwn(item,key)&&key==='openingState'&&equal({...item,openingState:ref.openingState},ref))continue;
      if(!equal({...ref,[key]:item[key]},item)||!Object.hasOwn(item,key)||
        (ref.openingState&&ref.openingState.split('-')[0]!==item.openingState.split('-')[0]))
        throw Error(ref.label+' · 仅支持改变初始状态，开口几何和灯位沿用原图。');
      const entry={id:original.id,editorId:ref.id};
      if(key==='lit')stateChanges.push({...entry,state:item.lit?'lit':'extinguished'});
      else moves.push({...entry,target:original,openingState:item.openingState});
      continue;
    }
    const replacement=ref.texture!==item.texture;
    const target=replacement?base.artTargets.get(ref.id):base.targets.get(ref.id);
    const fail=()=>{throw Error(ref.label+' · 只能平移可编辑的原件或替换登记的装饰贴图，其他规则请在制作源核对。');};
    if(!target||item.id!==ref.id||item.kind!==ref.kind)fail();
    const start=ref.at||ref.points[0],end=item.at||item.points[0];
    const delta=end.map((n,j)=>round(n-start[j]));
    if(delta.some(Boolean)&&!base.targets.has(ref.id))fail();
    const next=translate(ref,delta);
    let file;
    if(replacement&&!preview){
      const resource=resources.get(item.texture);
      if(!resource||!/^assets\/img-[a-f0-9]{64}\.(webp|png|jpg)$/.test(resource.path))
        throw Error('手改贴图须使用已核验的 WebP、PNG 或 JPEG。');
      file=resource.path;
      files.set(file,resource.bytes);
    }
    if(replacement){
      if(!equal({...next,texture:item.texture,...(ref.locked&&item.locked===false&&{locked:false})},item))fail();
    }else if(!equal(next,item))fail();
    moves.push({target,delta,id:target.id,editorId:ref.id,...(file&&{file})});
  }
  if(!preview&&(moves.length||stateChanges.length)&&version===old)throw Error('改动后请在编辑器填写新版本号，保留原版。');
  const source=structuredClone(base.source);
  const targets=new Map(moves.map(m=>[m.target,m]));
  function apply(original,copy){
    if(!original||typeof original!=='object')return;
    const change=targets.get(original);
    if(change){
      if(change.openingState){
        const [kind,mode]=change.openingState.split('-');
        if(kind==='door')copy.open=mode==='open';
        else copy.shuttered=mode==='closed';
        targets.delete(original);
        return;
      }
      const {delta,file}=change;
      if(file){
        if(base.source.L2?.decorations?.includes(original))copy.decorFile=file;
        else {delete copy.assetId;copy.file=file;}
      }
      copy.x=round(original.x+delta[0]);
      copy.y=round(original.y+delta[1]);
      targets.delete(original);
    }
    for(const k of Object.keys(original))apply(original[k],copy[k]);
  }
  apply(base.source,source);
  if(targets.size)throw Error('缺少原件绑定。');
  if(stateChanges.length)source.initialLightStates=Object.fromEntries(stateChanges.map(c=>[c.id,c.state]));
  source.version=version;
  if(version!==old&&!base.spec.studio&&base.spec.fingerprint===sceneParent(source.id))source.appearanceSource=base.spec.fingerprint;
  return {source,files,changes:moves.map(({target,...m})=>m).concat(stateChanges)};
}
