import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {applyWorldOperations} from '../src/world/operations.js';
import {createInitialState} from '../src/engine/state.js';
import {createWorldV2FromRuntimeState,projectWorldV2ToRuntimeState} from '../src/world/model.js';
import {pf1eRuleset as ruleset} from '../src/rulesets/pf1e/index.js';
import {compilePf1eSpell,registerPf1eSpells} from '../src/rulesets/pf1e/spells.js';
import {previewSpellCast} from '../src/actions/spell-cast.js';
import {renderActorActionsTab} from '../src/actions/ui/sheet-panel.js';
import spells from '../packs/pf1e/spells.json' with {type:'json'};

const mapPackage={id:'p6-room',version:'1.0.0',title:'庭院',width:60,height:60,metersPerUnit:1,features:[],
  floors:[{id:'L4-1',floorIndex:0,baseElevationMeters:0,zRange:[0,3]}]};
const cards=[['wall-of-fire',4],['wall-of-stone',5],['create-pit',2]].map(([key,level])=>compilePf1eSpell({
  id:'pf1e-spell-'+key,name:key,spellLevel:level,spellLevels:{法师:level}}));
registerPf1eSpells(cards);
const known=[spells.items.find(s=>s.id==='pf1e-grease'),...cards];
const base=createInitialState(mapPackage);
const caster=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'mage'});
delete caster.system.spellcasting.sources;
delete caster.system.spellcasting.primarySourceId;
caster.system.classes=[];
caster.system.spellcasting.casterLevel=10;
caster.system.actions=structuredClone(known);
for (let i=1;i<=5;i++) {
  caster.system.spellcasting.spellSlots[i]={current:2,max:2};
  caster.system.runtime.spellSlots[i]={current:2,maxOverride:null};
}
base.preferences.entitySystem={schemaVersion:4,statusDefinitions:[...ruleset.statuses.definitions],
  actors:[caster],tokens:[{id:'piece',actorId:'mage',placement:'map',actorLink:true,floorId:'L4-1',diameterMeters:1,x:12,y:18,effects:[]}]};
const world=createWorldV2FromRuntimeState(base,{mapPackage,ruleset,worldId:'p6-hud'});
const state=projectWorldV2ToRuntimeState(base,world,{mapPackage,ruleset});

// Exercise the real controller, PF1e profiles, preflight and world operation.
// Only the DOM and Leaflet draw surface are stand-ins. Keep host replies
// separately controllable to test cancellation and reversed delivery.
function element() {
  const listeners=new Map();
  return {
    dataset:{},style:{},children:[],classList:{toggle(){}},
    addEventListener(k,fn){listeners.set(k,fn);},removeEventListener(k){listeners.delete(k);},
    fire(k,e={}){listeners.get(k)?.({type:k,...e});},
    append(...nodes){this.children.push(...nodes);},remove(){this.removed=true;},
    setAttribute(){},getContext(){},focus(){},contains(){return false;},
    querySelector(selector){
      if(selector==='[data-aim-confirm]') return {disabled:this.innerHTML?.includes('data-aim-confirm="true" disabled')};
      return null;
    },
  };
}
const globals=['window','document'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
globalThis.document={documentElement:element(),createElement:element,createElementNS:element};
globalThis.window={document,navigator:{userAgent:'test',platform:'Win32'},screen:{},devicePixelRatio:1};
const L=(await import('leaflet')).default;
const original={},outlines=[];
for(const name of ['layerGroup','polygon','tooltip','marker','circleMarker','divIcon']){
  original[name]=L[name];
  L[name]=(points,options)=>{
    if(name==='polygon') outlines.push({points,options});
    return {addTo(){return this;},clearLayers(){},setLatLng(){return this;},setContent(){return this;}};
  };
}
const {createActionAimingSystem}=await import('../src/actions/ui/aiming-controller.js');
const {defaultExtractItemsBySource}=await import('../src/ui/combat-hud.js');
after(()=>{
  registerPf1eSpells([]);
  Object.assign(L,original);
  for (const [key,descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis,key,descriptor); else delete globalThis[key];
  }
});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,{remote=false}={}) {
  const win=element(),body=element(),container=element(),bus=element(),calls=[],requests=[],messages=[],frames=[];
  Object.assign(win,{requestAnimationFrame:fn=>frames.push(fn),cancelAnimationFrame(){}});
  container.ownerDocument={...document,defaultView:win,body,head:element(),getElementById:()=>null};
  const doc=container.ownerDocument;
  doc.createElement=()=>({...element(),focus(){doc.activeElement=this;}});
  let game=structuredClone(state),tool='pan',floor='L4-1',control=true;
  const current=()=>game.preferences.worldV2;
  const scene=()=>current().scenes[0];
  const get=id=>scene().tokens.find(t=>t.id===id);
  const ctx={mapPackage,ruleset,source:{role:'gm'},rng:lo=>lo};
  const api={
    mapPackage,ruleset,getState:()=>game,setStatus:msg=>messages.push(msg),
    map:{getContainer:()=>container,getPane:element,removeLayer(){},mouseEventToLatLng:e=>({lat:60-e.y,lng:e.x})},
    floors:{getActiveFloorId:()=>floor},
    tokens:{get,getActor:id=>current().actors.find(a=>a.id===id),list:()=>scene().tokens,
      resolveActor:id=>({actor:api.tokens.getActor(get(id).actorId)}),getActiveSceneId:()=>current().activeSceneId},
    selection:{getPrimaryTokenId:()=> 'piece',getSelectedTokenIds:()=>['piece']},
    getTool:()=>tool,setTool(value){tool=value;api.emit('tool:change',{tool});},
    on(k,fn){bus.addEventListener(k,fn);return ()=>bus.removeEventListener(k);},
    emit(k,detail){bus.fire(k,{detail});},
    multiplayer:{getCapabilities:()=>({role:'gm',canControlToken:()=>control}),
      ...(remote&&{previewGround:payload=>new Promise((resolve,reject)=>{
        const {ground,targetIds,errors}=previewSpellCast(game,payload,ctx);
        requests.push({payload,reply:guard=>resolve({ground:{...ground,...(guard && {guard})},targetIds,errors}),reject});
      })})},
    world:{performOperations:async ops=>{
      calls.push(ops[0]);
      game=applyWorldOperations(game,ops,ctx).state;
    }},
  };
  createActionAimingSystem().register(api);
  t.after(()=>api.emit('app:destroy'));
  const hud=()=>body.children.find(el=>!el.removed && el.className?.includes('rpg-aim-hud'));
  const pointer=(x=22,y=18,method='pointerdown',target={})=>{
    container.fire(method,{target,x,y,button:0,deltaY:1,preventDefault(){},stopImmediatePropagation(){}});
    while(frames.length) frames.shift()();
  };
  const click=(selector,dataset={})=>hud().fire('click',{target:{closest:s=>s===selector?{dataset}:null}});
  const key=key=>win.fire('keydown',{key,preventDefault(){},stopImmediatePropagation(){}});
  const begin=i=>{
    assert.equal(api.actions.beginCast({action:known[i],casterTokenId:'piece'}),true,messages.at(-1));
    assert.equal(api.actions.getSession().mode,'rect');
    assert.equal(tool,'action-aim');
  };
  return {api,doc,get,hud,pointer,click,key,begin,requests,calls,messages,scene,game:()=>game,
    changeFloor(){floor='upper';api.emit('floor:change');},
    revoke(){control=false;api.emit('multiplayer:capabilities');}};
}

test('P6 learned actions and combat HUD agree on four map casts without legacy self or manual target prompts',t=>{
  const f=setup(t),{api}=f,actor=api.tokens.getActor('mage'),token=f.get('piece');
  const button={isConnected:true,closest:s=>s.includes('.entity-sheet'),focus(){f.doc.activeElement=this;}};
  button.focus();
  const derived=ruleset.actor.derive(actor),{spellcasting}=derived;
  const render=canCast=>renderActorActionsTab({actor,token,ruleset,spellcasting,activeCategory:'spell',canCast,quickSpell:api.actions.quickSpell});
  assert.doesNotMatch(render(false),/data-actor-action-btn="cast"/);
  const tab=render(true);
  const {spells}=defaultExtractItemsBySource(actor,derived,[{source:'spells'}],null,ruleset);
  for (const trusted of known) {
    const html=tab.split('data-action-card-id="'+trusted.id+'"')[1].split('</article>')[0];
    const item=spells.find(s=>s.id===trusted.id),info=api.actions.quickSpell(item,spellcasting);
    assert.ok(html.includes('data-actor-action-btn="cast" data-action-id="'+item.id+'"'));
    assert.ok(html.includes(info.ground.summary));
    assert.match(html,/地图落点/);
    assert.doesNotMatch(html,/· 自身|· 多目标|Enter 释放/);
    assert.equal(api.actions.beginCast({action:item,casterTokenId:token.id,casterActorId:actor.id,
      castingSourceId:info.choices.find(c=>c.known).id}),true);
    assert.deepEqual(api.actions.getSession(),{actionId:item.id,mode:'rect',locked:false});
    assert.match(f.hud().innerHTML,/点击地图定位中心/);
    assert.equal(f.doc.activeElement,f.hud());
    f.key('Escape');
    assert.equal(f.doc.activeElement,button);
  }
  assert.equal(f.calls.length,0);
});

test('P6 actual ground cards anchor empty spaces, consume once and close only after the world accepts',async t=>{
  for(const [i,kind] of ['oil','fireWall','stoneWall','pit'].entries()) {
    const f=setup(t);
    f.begin(i);
    assert.match(f.hud().innerHTML,/data-ground-mode/);
    assert.match(f.hud().innerHTML,/data-aim-confirm="true" disabled/);
    f.pointer();
    assert.equal(f.api.actions.getSession().locked,true);
    const content=f.hud().innerHTML;
    assert.doesNotMatch(content,/data-aim-confirm="true" disabled|data-spell-terrain|data-spell-area/);
    if (kind==='fireWall') {
      const heat=()=>outlines.filter(o=>o.options.color==='#e57f1b').at(-1).points;
      const left=heat();
      f.click('[data-ground-hot]',{groundHot:'right'});
      assert.notDeepEqual(heat(),left);
      f.pointer(22,18,'wheel');
    }
    f.key('Enter');
    f.key('Enter');
    await flush();
    assert.equal(f.calls.length,1,f.messages.at(-1));
    const {type,payload}=f.calls[0];
    assert.equal(type,'scene.spell.cast');
    assert.equal(payload.targetIds,undefined);
    assert.deepEqual(payload.targetPoint,{x:22,y:18});
    if (kind==='fireWall') {
      assert.equal(payload.headingDeg,105);
      assert.equal(payload.ground.hotSide,'right');
    }
    assert.ok(payload.groundGuard);
    assert.equal(f.api.actions.isAiming(),false,f.messages.at(-1));
    const data=f.game().preferences.chatSystem.messages.at(-1).data;
    assert.equal(data.ground.kind,kind);
    assert.equal(data.status,'applied');
    assert.equal(data.resourceConsumed.amount,1);
    assert.equal(f.scene().fields.length,1);
  }
});

test('P6 an aiming session cannot outlive caster movement, floor, authority or cancellation',t=>{
  for(const change of [f=>f.changeFloor(),f=>f.revoke(),f=>f.key('Escape'),
      f=>{f.get('piece').x++;f.api.emit('token:move',{tokenId:'piece'});}]){
    const f=setup(t);
    f.begin(2);
    f.pointer();
    change(f);
    f.key('Enter');
    assert.equal(f.api.actions.isAiming(),false);
    assert.equal(f.calls.length,0);
    assert.equal(f.hud(),undefined);
  }
});

test('P6 only locked valid changes request remote previews, late replies never authorize a new anchor',async t=>{
  const f=setup(t,{remote:true});
  f.begin(1);
  f.pointer(21,18,'pointermove');
  f.pointer(22,18,'pointermove');
  f.pointer(22,18,'pointerdown',{closest:s=>s.includes('.rpgmap-portal-icon-host')});
  assert.equal(f.requests.length,0);
  assert.equal(f.api.actions.getSession().locked,false);
  f.pointer();
  assert.equal(f.requests.length,1);
  assert.ok(!('groundGuard' in f.requests[0].payload));
  assert.match(f.hud().innerHTML,/核对中/);
  f.key('Enter');
  assert.equal(f.calls.length,0);
  f.api.emit('state:patch');
  f.api.emit('measurement:unit-change');
  assert.equal(f.requests.length,1);
  f.pointer(23,18);
  assert.equal(f.requests.length,2);
  f.requests[1].reply();
  await flush();
  f.requests[0].reply('stale');
  await flush();
  f.api.emit('state:patch');
  assert.equal(f.requests.length,2);
  f.key('Enter');
  await flush();
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].payload.targetPoint.x,23);
  assert.equal(f.api.actions.isAiming(),false,f.messages.at(-1));
});

test('P6 host retry is manual, and a late reply cannot reopen a canceled HUD',async t=>{
  const f=setup(t,{remote:true});
  f.begin(2);
  f.pointer();
  f.requests[0].reject(Error('网络中断'));
  await flush();
  assert.equal(f.requests.length,1);
  assert.match(f.hud().innerHTML,/网络中断/);
  assert.match(f.hud().innerHTML,/data-ground-retry/);
  f.key('Enter');
  assert.equal(f.calls.length,0);
  f.click('[data-ground-retry]');
  assert.equal(f.requests.length,2);
  f.key('Escape');
  f.requests[1].reply();
  await flush();
  assert.equal(f.api.actions.isAiming(),false);
  assert.equal(f.hud(),undefined);
  assert.equal(f.calls.length,0);
});

test('P6 invalid wall inputs block confirmation and a stale server guard requires a new anchor',async t=>{
  const f=setup(t,{remote:true});
  let calls=0,warnings=0;
  f.api.world.performOperations=async()=>{
    calls++;
    throw Object.assign(Error('落点过期'),{code:'spell_ground_stale'});
  };
  f.begin(2);
  f.pointer();
  f.requests[0].reply();
  await flush();
  const hud=f.hud(),query=hud.querySelector;
  hud.querySelector=selector=>selector==='input:invalid'?{reportValidity(){warnings++;}}:query.call(hud,selector);
  f.key('Enter');
  assert.equal(calls,0);
  assert.equal(warnings,1);
  hud.querySelector=query;
  f.key('Enter');
  await flush();
  assert.equal(calls,1);
  assert.equal(f.api.actions.getSession().locked,false);
  assert.match(f.hud().innerHTML,/data-aim-confirm="true" disabled/);
  f.key('Enter');
  assert.equal(calls,1);
  f.pointer();
  assert.equal(f.requests.length,2);
});

test('P6 a changed world invalidates a locked cast without making more remote requests',async t=>{
  const f=setup(t,{remote:true});
  f.begin(0);
  f.pointer();
  f.requests[0].reply();
  await flush();
  assert.equal(f.api.actions.getSession().locked,true);
  f.scene().featureStates={door:{open:true}};
  f.api.emit('state:patch');
  assert.equal(f.api.actions.getSession().locked,false);
  assert.equal(f.requests.length,1);
  f.key('Enter');
  assert.equal(f.calls.length,0);
  f.pointer();
  assert.equal(f.requests.length,2);
});
