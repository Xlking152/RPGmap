import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {withInteriorDoorZones} from '../deployment/local-server/interior-door-zones.mjs';
import {evaluateRoofAutoHideZones} from '../src/engine/floors.js';
import {prepareMapPackage} from '../src/map-package/contract.js';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {prepareRoomDetails} from '../src/render/room-details.js';
import {floorStrip} from '../src/ui/floor-strip.js';
import {createMapPresentation} from '../src/render/map-presentation.js';
import {createFeatureControlLayer} from '../src/interaction/control-layer.js';

test('P8 label-free panning skips repeated SVG layout reads but retries hidden maps and new zoom levels',()=>{
  let zoom=0,reads=0,width=0;
  const svg={dataset:{},querySelectorAll:()=>[],getBoundingClientRect(){reads++;return {width,height:10};}};
  const presenter=createMapPresentation({baseSvg:svg,map:{getZoom:()=>zoom},mapPackage:{width:100}});
  presenter.refresh();
  width=15;
  for(let i=0;i<120;i++)presenter.refresh();
  assert.equal(reads,2);assert.equal(svg.dataset.zoomTier,'overview');
  zoom=2;width=60;
  presenter.refresh();
  assert.equal(reads,3);assert.equal(svg.dataset.zoomTier,'detail');
});

class Node {
  constructor(doc,attrs={}) {
    this.ownerDocument=doc;this.attrs={...attrs};this.dataset={};this.children=[];this.events={};
  }
  get firstChild(){return this.children[0];}
  getAttribute(k){return this.attrs[k]??null;}
  setAttribute(k,v){this.attrs[k]=v;}
  removeAttribute(k){delete this.attrs[k];}
  replaceChildren(){this.children=[];}
  addEventListener(k,fn){this.events[k]=fn;}
  append(child){
    if (child.fragment) {
      while (child.firstChild) this.append(child.firstChild);
      return;
    }
    const parent=child.parentElement;
    if(parent)parent.children.splice(parent.children.indexOf(child),1);
    this.children.push(child);child.parentElement=this;
  }
  querySelectorAll(s){return s==='image'?this.children.filter(c=>c.image):[];}
}
const box=x=>[[x,1],[x+4,1],[x+4,5],[x,5]];
function fixture(requested='visible',gm=true,enabled=true) {
  let x=0,move,decodes=[];
  const doc={createDocumentFragment(){const f=new Node(doc);f.fragment=true;return f;},
    defaultView:{
      localStorage:{getItem:k=>k.endsWith('enabled')?String(enabled):requested},
      Image:class extends Node {decode(){return new Promise((ok,fail)=>decodes.push({ok,fail,img:this}));}},
    }};
  const view={
    getContainer:()=>new Node(doc),
    getBounds:()=>({getWest:()=>x,getEast:()=>x+8,getNorth:()=>19,getSouth:()=>11}),
    on(k,fn){move=fn;},off(k,fn){assert.equal(fn,move);move=null;},
  };
  const data={features:[],floors:['A','B','C'].map((id,i)=>({id,floorIndex:i})),width:24,height:20,interiorDetails:[]};
  const nodes=new Map();
  for (const [id,x,floorId] of [['a',1,'A'],['b',18,'A'],['c',1,'B'],['d',1,'C']]) {
    const node=new Node(doc,{'data-feature-id':id});
    const img=new Node(doc,{href:id+'.webp'});
    img.image=true;
    node.append(img);nodes.set(id,node);
    data.features.push({id,floorId,geometry:{points:box(x)}});
    data.interiorDetails.push({id,zone:id});
  }
  const shared=new Node(doc,{href:'shared.webp'}),street=new Node(doc,{href:'street.webp'});
  shared.parentElement={id:'art-pattern-shared'};street.parentElement={id:'art-pattern-street'};
  const paint=(name,id)=>({getAttribute:()=> 'url(#art-pattern-'+name+')',closest:()=>nodes.get(id)});
  const svg={querySelectorAll:s=>s.startsWith('[fill')?[paint('shared','a'),paint('shared','b'),
    paint('street','a'),paint('street')]:s.startsWith('pattern')?[shared,street]:[]};
  const rooms=prepareRoomDetails(svg,data,view,()=>gm,nodes);
  const update=(args={})=>rooms.update({activeFloorId:'A',hiddenZoneIds:new Set(['a','b','c','d']),
    peekPolygons:[],roofMode:'auto',revealed:new Map(),...args});
  return {rooms,decodes,nodes,shared,street,update,view,win:doc.defaultView,pan:(n,event)=>{x=n;move?.(event)},diag:()=>rooms.diagnostics(),
    authorize:value=>{gm=value;rooms.access();}};
}

test('P8 rooms clip only artwork, retain shared textures, and restore edits made off screen',()=>{
  const {nodes,pan,diag,shared,street,rooms,update}=fixture();
  assert.equal(street.attrs.href,'street.webp');
  assert.equal(shared.attrs.href,undefined);
  update();
  assert.equal(diag().mounted,1);
  assert.deepEqual(diag().activeUrls,['a.webp','shared.webp']);
  const a=nodes.get('a'),b=nodes.get('b'),mark=new Node(a.ownerDocument);
  assert.equal(b.children.length,0);
  rooms.target('b').append(mark);
  let releases=0;shared.removeAttribute=()=>releases++;
  pan(18);
  assert.equal(a.attrs['data-detail'],'deferred');
  assert.equal(b.attrs['data-detail'],'mounted');
  assert.equal(b.children[1],mark);
  assert.equal(shared.attrs.href,'shared.webp');
  assert.equal(releases,0);
  pan(40);assert.equal(releases,1);
  assert.equal(diag().active,0);
  rooms.reset();rooms.dispose();pan(0);
  assert.equal(diag().mounted,0);
});

test('P8 peeks, repaired roof and stacked floor holes restrict the actual exposed room',()=>{
  const {update,diag}=fixture();
  const closed={hiddenZoneIds:new Set()};
  update({...closed,peekPolygons:[{zoneId:'a',rings:[box(2)]}]});
  assert.equal(diag().mounted,1);
  update({...closed,peekPolygons:[{zoneId:'a',rings:[box(8)]}]});
  assert.equal(diag().mounted,0);
  update({...closed,breaches:[{belowFloorId:'B',polygon:box(1)}]});
  assert.equal(diag().mounted,0);
  update({...closed,breaches:[{belowFloorId:'A',polygon:box(1)}]});
  assert.equal(diag().mounted,1);
  update({...closed});assert.equal(diag().mounted,0);
  const holes=new Map([['A',[box(2)]],['B',[box(8)]]]);
  update({...closed,activeFloorId:'C',revealed:holes});
  assert.deepEqual(diag().activeUrls,['a.webp','shared.webp']);
  update({...closed,activeFloorId:'C',revealed:null});
  assert.equal(diag().mounted,1);
  update({...closed,activeFloorId:'C'});assert.equal(diag().mounted,0);
});

test('P8 full and bounded prefetch require GM diagnostics, never show hidden rows or revive cancelled jobs',async()=>{
  const {authorize,diag,update,rooms,decodes}=fixture('full',false);
  update({roofMode:'show-roof'});
  assert.equal(diag().mode,'visible');
  assert.equal(diag().warmUrls,undefined);
  assert.equal(decodes.length,0);
  authorize(true);
  assert.equal(diag().warmed,5);assert.equal(diag().mounted,0);
  authorize(false);assert.equal(diag().warmed,0);assert.equal(diag().released,5);
  for(const d of decodes)d.ok();
  authorize(true);await Promise.resolve();
  assert.equal(diag().ready,0);
  decodes[5].ok();decodes[6].fail();await Promise.resolve();
  assert.equal(diag().ready,1);assert.equal(diag().failed,1);
  rooms.reset();assert.equal(diag().warmed,0);
  const silent=fixture('full',true,false);
  silent.update();assert.equal(silent.decodes.length,0);
  const near=fixture('prefetch');
  near.update({roofMode:'show-roof'});
  assert.deepEqual(near.diag().warmUrls,['a.webp','shared.webp','c.webp']);
  near.pan(18);assert.deepEqual(near.diag().warmUrls.sort(),['b.webp','shared.webp']);
  assert.equal(near.diag().mounted,0);
});

test('P8 retired room requests cannot replace a later storey or resume on map disposal',async()=>{
  const {diag,decodes,rooms,update,nodes,pan}=fixture('prefetch');
  update();
  const first=decodes.slice();
  update({activeFloorId:'C'});
  assert.deepEqual(diag().activeUrls,['d.webp']);
  assert.equal(nodes.get('a').attrs['data-detail'],'deferred');
  for(const request of first) request.ok();
  await Promise.resolve();
  assert.equal(diag().ready,0);
  assert.equal(diag().mounted,1);
  rooms.reset();rooms.dispose();
  for(const request of decodes)request.fail();
  await Promise.resolve();
  pan(18);
  assert.equal(diag().failed,0);
  assert.equal(diag().ready,0);
  assert.equal(diag().warmed,0);
  assert.equal(diag().mounted,0);
});

test('P8 wheel bursts retain each notch, clamp at the ends and abandon stale requests',()=>{
  let queued;const calls=[];
  const doc={createElement:()=>new Node(doc),defaultView:{
    requestAnimationFrame(fn){assert.ok(!queued);queued=fn;return 0;},
    cancelAnimationFrame(){queued=null;},
  }};
  const levels=Array.from({length:20},(_,i)=>({id:String(i+1)}));
  const rail=floorStrip(doc,id=>{calls.push(id);rail.update(levels,id);});
  const {bar}=rail;
  bar.isConnected=true;
  const wheel=deltaY=>bar.events.wheel({deltaY,timeStamp:5,preventDefault(){},stopPropagation(){}});
  const paint=()=>{const fn=queued;queued=null;fn?.();};
  rail.update(levels,'1');
  for(let i=0;i<23;i++)wheel(-100);
  wheel(100);wheel(100);
  assert.deepEqual(calls,[]);
  paint();assert.deepEqual(calls,['18']);
  wheel(-17);wheel(-15);paint();assert.deepEqual(calls,['18','19']);
  wheel(-100);rail.update([levels[0]],'1');paint();
  assert.deepEqual(calls,['18','19']);
  rail.update(levels,'1');
  wheel(-100);bar.children.find(n=>n.dataset.floorId==='4').onclick();paint();
  assert.deepEqual(calls,['18','19','4']);
  wheel(-100);bar.isConnected=false;paint();
  assert.equal(calls.length,3);
});

test('酒馆强制屋顶遮住四扇客房门标，切回室内恢复，外门在屋檐下仍可操作',async()=>{
  const {data,svg}=inspectMapArchive(await readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap',import.meta.url)));
  const original=prepareMapPackage({...data,svg});
  const projected=withInteriorDoorZones(original);
  const rooms=['nw','nc','ne','se'].map(key=>'tavern-2f-room-'+key+'-door');
  assert.ok(original.features.every(f=>!f.interiorZoneId));
  assert.equal(withInteriorDoorZones(projected),projected);
  for (const [i,f] of original.features.entries()) {
    if (rooms.includes(f.id)) assert.deepEqual(projected.features[i],{...f,interiorZoneId:'tavern-main-roof'});
    else assert.equal(projected.features[i],f);
  }
  const mapPackage=prepareMapPackage(JSON.parse(JSON.stringify(projected)));
  const doc={createElement:()=>Object.assign(new Node(doc),{style:{}}),getElementById:()=>true};
  const host=doc.createElement(),calls=[];
  let activeFloorId='L4-2',forceMode='auto';
  const api={mapPackage,map:{getContainer:()=>host},
    interaction:{stateForFeature:()=>({}),execute:(action,{featureId})=>calls.push(featureId)},
    floors:{getActiveFloorId:()=>activeFloorId,getState:()=>evaluateRoofAutoHideZones({mapPackage,activeFloorId,forceMode})}};
  createFeatureControlLayer().register(api);
  const buttons=host.children[0].children[0].children;
  const visible=(floor,mode)=>{
    activeFloorId=floor;forceMode=mode;
    api.featureControls.sync({type:'floor:change'});
    return buttons.filter(b=>!b.hidden).map(b=>b.dataset.featureControlId);
  };
  const click=id=>buttons.find(b=>b.dataset.featureControlId===id).events.click({preventDefault(){},stopPropagation(){}});
  assert.deepEqual(visible('L4-2','auto'),rooms);
  assert.deepEqual(visible('L4-2','show-roof'),[]);
  click(rooms[0]);
  assert.deepEqual(calls,[]);
  assert.deepEqual(visible('L4-2','reveal-interior'),rooms);
  assert.deepEqual(visible('L4-1','show-roof'),['tavern-back-door','tavern-main-door']);
  click('tavern-main-door');
  assert.deepEqual(calls,['tavern-main-door']);
});

test('保留作者指定的区域，多个重叠屋顶无法唯一归属时不推断门标',()=>{
  const door={interaction:{kind:'door'},floorId:'lower',geometry:{points:box(1)}};
  const zone={id:'A',polygon:[[-1,-1],[7,-1],[7,7],[-1,7]]};
  const floors=[{id:'lower',floorIndex:0},{id:'roof',floorIndex:1,isRoof:true,roofAutoHideZones:[zone]}];
  const map={floors,features:[{...door,interiorZoneId:'author'}]};
  assert.equal(withInteriorDoorZones(map),map);
  const overlap={floors,features:[door]};
  assert.equal(withInteriorDoorZones(overlap).features[0].interiorZoneId,'A');
  floors[1].roofAutoHideZones.push({...zone,id:'B'});
  assert.equal(withInteriorDoorZones(overlap),overlap);
});

test('P8 floor switches refresh just current and shared GM doors without stale access or positions',()=>{
  const doc={createElement:()=>Object.assign(new Node(doc),{style:{}}),getElementById:()=>true};
  const host=doc.createElement(),events={},requests=[],called=[],states={};
  let floor='L1',offset=0,role='gm',projections=0,origins=0;
  const features=Array.from({length:21},(_,i)=>({id:'gate-'+i,kind:'door',floorId:i?'L'+i:null,
    center:[i,10],capabilities:{openable:true}}));
  const api={mapPackage:{height:80,features},map:{
    getContainer:()=>host,getCenter:()=>({}),getZoom:()=>5,
    latLngToContainerPoint:p=>{
      if(Array.isArray(p)){assert.deepEqual(p,[0,0]);origins++;return {x:offset,y:0};}
      projections++;return {x:p.lng+offset,y:p.lat};
    },
    on:(name,fn)=>{events[name]=fn;},
  },interaction:{
    stateForFeature:id=>{requests.push(id);return states[id]||{};},
    execute:(action,{featureId})=>called.push([action,featureId]),
  },multiplayer:{getConnectionState:()=>({connected:true,session:{role}})},
  floors:{getActiveFloorId:()=>floor},on:(name,fn)=>{events[name]=fn;}};
  createFeatureControlLayer().register(api);
  const [layer]=host.children;
  const [track]=layer.children;
  const at=i=>track.children[i];
  const click=i=>at(i).events.click({preventDefault(){},stopPropagation(){}});
  const signal=type=>events[type]({type});
  assert.equal(projections,2);
  assert.equal(at(1).style.left,'1px');
  assert.equal(at(20).style.left,undefined);
  offset=40;projections=0;
  assert.equal(origins,1);
  signal('move');assert.equal(projections,0);assert.equal(origins,2);
  assert.equal(track.style.transform,'translate3d(40px,0px,0)');
  assert.equal(at(1).style.left,'1px');
  assert.equal(parseInt(at(1).style.left,10)+offset,41);
  requests.length=projections=0;
  floor='L20';signal('floor:change');assert.equal(track.style.transform,'');
  assert.deepEqual(requests,['gate-0','gate-20']);
  assert.equal(projections,2);assert.equal(at(20).style.left,'60px');
  assert.equal(at(1).hidden,true);assert.equal(at(20).hidden,false);
  click(1);assert.deepEqual(called,[]);
  states['gate-1']={open:true};
  signal('feature:state-change');
  assert.equal(at(1).dataset.controlState,'open');
  role='player';signal('multiplayer:capabilities');
  assert.ok(layer.hidden);
  assert.ok(track.children.every(button=>button.dataset.controlPermission==='denied'&&button.attrs['aria-disabled']==='true'));
  click(20);assert.deepEqual(called,[]);
  offset=90;floor='L1';signal('floor:change');
  assert.equal(at(1).dataset.controlPermission,'denied');
  role='gm';signal('multiplayer:capabilities');
  assert.equal(at(1).style.left,'91px');
  click(1);assert.deepEqual(called,[['close','gate-1']]);
  states['gate-1']={destroyed:true};
  signal('scene:damage');assert.equal(at(1).hidden,true);
  signal('floor:change');assert.equal(at(1).hidden,true);
});

test('pan reuses only previously visible rooms, releases when idle and revokes immediately',()=>{
  const {view,win,update,pan,diag,rooms}=fixture();
  let idle;
  view.getZoom=()=>5;
  win.setTimeout=fn=>{idle=fn;return 1;};
  win.clearTimeout=()=>{idle=null;};
  const move={type:'move'};
  update();
  pan(6,move);assert.equal(diag().mounted,1);
  idle();assert.equal(diag().mounted,0);
  pan(0,move);pan(6,move);update({roofMode:'show-roof'});
  assert.equal(diag().mounted,0);assert.equal(idle,null);
  update();pan(0,move);pan(8,move);
  assert.equal(diag().mounted,0);
  rooms.dispose();assert.equal(idle,null);
});

test('moving fully outside releases rooms and suppresses even adjacent storey prefetch until re-entry',()=>{
  for (const mode of ['visible','prefetch','full']) {
    const {update,diag,pan,decodes,view,win}=fixture(mode);
    win.clearTimeout=()=>{};
    win.setTimeout=()=>1;
    view.getZoom=()=>5;
    update();
    assert.equal(diag().mounted,1);
    for (const x of [-8,24]) {
      pan(x,{type:'move'});
      assert.deepEqual([diag().mounted,diag().active,diag().warmed],[0,0,0]);
      const n=decodes.length;
      update();
      assert.equal(decodes.length,n);
      pan(x<0 ? -6 : 21,{type:'move'});
      assert.equal(diag().mounted,1);
      assert.equal(diag().warmed>0,mode!=='visible');
    }
  }
});
