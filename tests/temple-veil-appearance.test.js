import assert from 'node:assert/strict';
import test from 'node:test';
import { installedMapView } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { ORIGINAL_V4_MAPS } from '../scripts/release-map.mjs';
import { openingSkin, syncOpeningArt } from '../src/interaction/opening-art.js';
import { createFeatureInteractionSystem } from '../src/interaction/system.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { buildMapArchive, inspectMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { isPointVisibleInFvttLighting } from '../src/vision/lighting-composer.js';
import { doorScene, installed, parseSvg } from './helpers/door-scene.js';
import sheet from '../素材库/神殿嵌石屏.json' with {type:'json'};

const id='temple-veil',floorId='L4-1';
const ref=ORIGINAL_V4_MAPS.find(r=>r.id==='underground-temple');
const source=await buildStandardMapFromSource(ref.sourceDir);
const pack=input=>inspectMapArchive(buildMapArchive({...input,metadata:{author:'RPGmap'}}));
const archive=pack(source),base=installed(archive);
const door=base.features.find(f=>f.id===id);
const group=archive.svg.match(/<g id="feature-temple-veil".*?<\/g><\/g>/)[0];
const view=await installedMapView(base,base);
const slots=['closed','open','broken'];

test('只有原版北廊石屏匹配新三态。共用的护墙、原包、十八盏灯、机关及场景数据保持独立',async()=>{
  assert.deepEqual([base.id,base.version,base.fingerprint],[sheet.mapId,sheet.version,sheet.fingerprint]);
  assert.equal(base.fingerprint,ref.fingerprint);
  assert.deepEqual([sheet.objectId,sheet.hostFeatureId,sheet.pointMeters,sheet.rectMeters,sheet.angle,sheet.slide],
    [id,'sanctum-north',[26.25,12.75],[24,12,4.5,1.5],0,true]);
  assert.equal(door.interaction.hostFeatureId,sheet.hostFeatureId);
  assert.deepEqual(door.geometry.points,[[24,12],[28.5,12],[28.5,13.5],[24,13.5]]);
  assert.deepEqual(door.destructible,{enabled:true,maxHp:40,material:'wood'});
  for(const k of ['navigation','vision'])assert.equal(door.capabilities[k].blockingHeightMeters,3);
  assert.equal(mapFileHash(Buffer.from(group)),sheet.original.groupSha256);
  for(const slot of ['closed','open']){
    const {archivePath,sha256}=sheet.original[slot];
    assert.ok(door.interaction[slot+'Asset'].endsWith('/'+archivePath));
    assert.equal(mapFileHash(archive.files.get(archivePath)),sha256);
  }
  assert.ok(view.svg===view.createSvg() && view.svg!==base.svg);
  for(const key of Object.keys(base))if(!['svg','createSvg'].includes(key))assert.ok(view[key]===base[key],key);
  const root=parseSvg(view.svg),[node,extra]=root.querySelectorAll('[data-door-closed]');
  assert.equal(extra,undefined);
  assert.equal(node.dataset.featureId,id);
  assert.equal(node.getAttribute('data-door-slide'),'1');
  assert.equal(node.getAttribute('filter'),'url(#std-shadow-mid)');
  assert.equal(root.querySelectorAll('[data-lamp-for]').length,18);
  assert.equal(root.querySelectorAll('[data-door-lift]').length,0);
  for(const slot of slots){
    const image=await editorMaterials(sheet.states[slot]);
    assert.deepEqual([image.width,image.height],sheet.pixels[slot]);
    assert.ok(node.getAttribute('data-door-'+slot)===image.data,slot);
  }
  const lightsOnly=await installedMapView(base,base,{materials:k=>k===sheet.states.open?null:editorMaterials(k)});
  assert.ok(view.svg.replace(/ data-door-(?:slide|closed|open|broken)="[^"]*"/g,'')===lightsOnly.svg);
  assert.ok(await installedMapView(base,base,{original:true})===base);
  assert.ok(!base.svg.includes('data-door-'));
});

function passage(map,room) {
  const validate=createMovementAuthority(()=>map);
  return clear=>{
    const scene=room.scene(),{occluders}=sceneVisionContext(map,scene,null,{floorId});
    for(const [y,end] of [[11.25,14.25],[14.25,11.25]]){
      for(const x of [23.25,24.75,26.25,27.75,29.25]){
        const through=x>24 && x<28.5 && clear;
        const token={id:'scout',actorId:'pc',placement:'map',diameterMeters:1,x,y,elevationMeters:0,floorId};
        const current={...scene,tokens:[token]},world={...room.read().preferences.worldV2,scenes:[current]};
        const target={x,y:end,elevationMeters:0,floorId};
        const path=validate({state:{preferences:{worldV2:world}},world,scene:current,token,origin:token,
          waypoints:[target],capabilities:{canMove:true}});
        const visible=isPointVisibleInFvttLighting({observer:token,target,occluders,ambientMode:'bright'});
        assert.deepEqual([path.valid,visible],[through,through],JSON.stringify({x,y,clear}));
        if(!through)assert.equal(path.code,'path_blocked');
      }
    }
  };
}

test('旧画面和新画面的开关、双向通行与遮挡、破坏、修复和撤销一致，侧滑不挪动边框',async()=>{
  for(const map of [base,view]){
    const room=doorScene(map,id),{node}=room;
    const probe=passage(map,room);
    let last;
    function check(open,destroyed){
      const {ruin,parts}=room.render(open,destroyed);
      probe(open||destroyed);
      if(map===base){
        assert.equal(node.dataset.openingSkin,undefined);
        assert.deepEqual(parts,[]);
        if(destroyed)assert.equal(ruin.querySelector('image').getAttribute('href'),map.artAssets.decals.rubbleStone);
        else assert.equal(node.querySelector('image').getAttribute('href'),map.artAssets.doors[id][open?'open':'closed']);
        return;
      }
      assert.deepEqual(parts.map(p=>p.getAttribute('data-joinery')).sort(),destroyed?['broken']:['gate','guides']);
      const art=(ruin||node).querySelector('[data-opening-art]');
      assert.equal(art.getAttribute('transform'),'rotate(0) translate(24 12)');
      for(const p of parts){
        const slot=({gate:'closed',guides:'open',broken:'broken'})[p.getAttribute('data-joinery')];
        assert.ok(p.getAttribute('href')==='data:image/webp;base64,'+node.getAttribute('data-door-'+slot));
      }
      if(destroyed){
        assert.equal(node.querySelector('[data-opening-art]'),null);
        last=null;
      }else{
        const panel=art.querySelector('[data-joinery="gate"]'),track=art.querySelector('[data-joinery="guides"]');
        if(last)assert.ok(last.panel===panel && last.track===track);
        last={panel,track};
        const size=o=>['x','y','width','height'].map(k=>Number(o.getAttribute(k)));
        assert.equal(panel.parentNode.localName,'svg');
        assert.equal(panel.parentNode.getAttribute('overflow'),'hidden');
        assert.deepEqual(size(panel.parentNode),[0,0,4.5,1.5]);
        assert.deepEqual(size(track),[0,0,4.5,1.5]);
        assert.deepEqual(size(panel),[open?4.5:.375,0,3.75,1.5]);
      }
    }
    check(false,false);
    await room.cycle(check);
  }
});

test('已开启或已破坏的旧团直接载入最终位置。开着打毁再修复仍然开启',async()=>{
  const old=doorScene(base,id);
  assert.ok((await old.actions.open(id)).ok);
  for(const broken of [false,true]){
    if(broken)assert.ok((await old.actions.damage(id)).ok);
    const saved=structuredClone(old.scene());
    const current=doorScene(view,id,old.read());
    const {parts}=current.render(true,broken);
    assert.equal(parts.length,broken?1:2);
    assert.deepEqual(current.scene().featureStates,saved.featureStates);
    assert.deepEqual(current.scene().sceneEvents,saved.sceneEvents);
    if(broken)assert.ok((await current.actions.restore(id)).ok);
    const panel=current.render(true,false).parts.find(p=>p.getAttribute('data-joinery')==='gate');
    assert.equal(Number(panel.getAttribute('x')),4.5);
    assert.deepEqual(old.scene(),saved);
  }
});

test('进团接收已开启的存档时直接落位，之后手动开关才移动同一块石屏',async()=>{
  const {node,read,actions}=doorScene(view,id);
  node.classList.toggle=()=>{};
  const listeners=new Map();
  const shell={querySelectorAll:()=>[node],querySelector:()=>null};
  const api={
    mapPackage:view,getState:()=>structuredClone(read()),map:{getContainer:()=>({closest:()=>shell}),on(){},off(){}},
    tokens:{list:()=>[],resolveActor(){}},movement:{canonicalSceneTokens:true},
    on(k,fn){listeners.set(k,[...(listeners.get(k)||[]),fn]);return ()=>{};},
    emit(k){for(const fn of listeners.get(k)||[])fn({detail:{}});},
  };
  const panel=()=>node.querySelector('[data-joinery="gate"]');
  createFeatureInteractionSystem().register(api);
  try {
    const initial=panel();
    assert.equal(Number(initial.getAttribute('x')),.375);
    assert.ok((await actions.open(id)).ok);
    api.emit('state:import');
    const loaded=panel();
    assert.ok(loaded!==initial);
    assert.equal(Number(loaded.getAttribute('x')),4.5);
    assert.ok((await actions.close(id)).ok);
    api.emit('feature:state-change');
    assert.ok(panel()===loaded);
    assert.equal(Number(loaded.getAttribute('x')),.375);
  } finally {api.emit('app:destroy');}
});

test('重打包或单改一张状态图、墙、位置、判定数据均不被接管，其他灯具独立更新',async()=>{
  const data=structuredClone(archive.data);
  const custom=data.artAssets.doors[id],interaction=data.features.find(f=>f.id===id).interaction;
  const assets=new Map([...archive.files].filter(([key])=>key.startsWith('assets/')));
  for(const slot of ['closed','open']){
    custom[slot]=interaction[slot+'Asset']='assets/my-veil-'+slot+'.webp';
    assets.set(custom[slot],assets.get(sheet.original[slot].archivePath));
  }
  const svg=archive.svg.replace(group,group.replace(sheet.original.closed.archivePath,custom.closed));
  const edited=installed(pack({data,svg,assets}));
  assert.notEqual(edited.fingerprint,base.fingerprint);
  assert.equal(edited.version,base.version);
  assert.ok(await installedMapView(edited,edited)===edited);
  assert.ok(await installedMapView(base,edited)===base);
  const el=parseSvg(edited.svg).querySelector('#feature-'+id);
  for(const open of [false,true,false]){
    syncOpeningArt(el,edited.features.find(f=>f.id===id),{open},edited.artAssets);
    assert.equal(el.dataset.openingSkin,undefined);
    assert.ok(el.querySelector('image').getAttribute('href').endsWith(open?custom.open:custom.closed));
  }
  const change=patch=>({features:base.features.map(f=>f===door?{...f,...patch}:f)});
  const marker='data-feature-id="'+id+'"';
  for(const patch of [
    change({assetId:'L4-05C'}),change({floorId:'L4-2'}),change({center:[27,12.75]}),
    change({interaction:{...door.interaction,hostFeatureId:'sanctum-east'}}),
    change({interaction:{...door.interaction,openAsset:'assets/local.webp'}}),
    change({destructible:{...door.destructible,material:'stone'}}),
    change({geometry:{...door.geometry,points:door.geometry.points.slice(1)}}),
    {features:base.features.concat(door)},
    {svg:base.svg.replace(marker,marker+' opacity=".8"')},
    {svg:base.svg.replace('</svg>','<g '+marker+'/></svg>')},
    {artAssets:{...base.artAssets,joinery:{[id]:custom}}},
    ...['closed','open'].map(k=>({manifest:{...base.manifest,
      files:base.manifest.files.filter(f=>f.path!==sheet.original[k].archivePath)}})),
  ]){
    const map={...base,...patch},result=await installedMapView(map,map);
    assert.ok(!result.svg.includes('data-door-'));
    assert.equal(result.svg.match(/ data-lamp-for=/g)?.length,18);
    assert.ok(result.features===map.features);
  }
});

test('缺件、损坏、错配或轴向冲突整套退回，不混入另一扇门，同时保留烛台',async()=>{
  const {closed,open,broken}=sheet.states,rows=await editorMaterials();
  const check=async materials=>{
    const result=await installedMapView(base,base,{materials});
    assert.ok(!result.svg.includes('data-door-'));
    assert.equal(result.svg.match(/ data-lamp-for=/g)?.length,18);
  };
  for(const missing of [closed,open,broken])await check(key=>key===missing?null:editorMaterials(key));
  await check(async key=>key===broken?{...await editorMaterials(key),data:'AAAA'}:editorMaterials(key));
  for(const edit of [
    p=>{p.item.slide=false;},p=>{p.item.lift=true;},p=>{p.files.leaf='oak-leaf';},
    p=>{p.files.ruin='kit-fort-wreck';},(p,items)=>items.push(items.find(r=>r.id===open)),
  ]){
    const copy=structuredClone(rows);
    edit(copy.find(r=>r.id===closed).prefabs[0],copy);
    await check(key=>key?editorMaterials(key):copy);
  }
  const el=parseSvg(view.svg).querySelector('#feature-'+id);
  el.setAttribute('data-door-lift','1');
  assert.equal(openingSkin(el,door,view.artAssets),undefined);
  const pair={...base.artAssets.doors[id],broken:base.artAssets.decals.rubbleStone,slide:true};
  const read=changes=>openingSkin(el,door,{joinery:{[id]:{...pair,...changes}}});
  assert.deepEqual(read({}),pair);
  for(const invalid of [{lift:true},{slide:'1'},{leaf:pair.open},{open:'https://example.org/t.webp'},
    {broken:null},{closed:pair.closed+'/../outside.webp'}])assert.equal(read(invalid),undefined);
});

test('滑开中贴图解码失败，立刻按当前状态退回原图，相邻护墙保留独立配套外观',async()=>{
  const root=parseSvg(view.svg),node=root.querySelector('#feature-'+id);
  const create=node.ownerDocument.createElementNS;
  const errors=[];
  node.ownerDocument.createElementNS=(...args)=>{
    const element=create(...args);
    element.addEventListener=(type,fn)=>{if(type==='error')errors.push(fn);};
    return element;
  };
  const wall=root.querySelector('#feature-sanctum-north');
  const original=wall.querySelectorAll('image').map(n=>n.getAttribute('href'));
  const wallImage=await editorMaterials('p2-parapet');
  assert.ok(original.includes(base.artAssets.doors[id].closed+'?skin='+wallImage.id));
  for(const open of [false,true])syncOpeningArt(node,door,{open},view.artAssets);
  assert.equal(errors.length,2);
  errors[1]();
  assert.equal(node.dataset.openingSkin,undefined);
  assert.equal(node.querySelector('[data-opening-art]'),null);
  assert.equal(node.querySelector('image').getAttribute('href'),base.artAssets.doors[id].open);
  syncOpeningArt(node,door,{open:false},view.artAssets);
  errors[0]();
  assert.equal(node.dataset.openingSkin,'package');
  assert.deepEqual(wall.querySelectorAll('image').map(n=>n.getAttribute('href')),original);
});
