import test from 'node:test';
import assert from 'node:assert/strict';
import { executeActionPipeline, buildActionResolutionData, applyActionResolutionToState } from '../src/actions/index.js';
import { createInitialState } from '../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../src/world/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { createCombatUndo } from '../src/chat/controller.js';
import { attackReceiptHtml, showAttackReceipt } from '../src/ui/battle/attack-receipt.js';

const readable = text => text.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
function setup(dice=[15,5]) {
  const mapPackage={id:'arena',version:'1',width:80,height:80,metersPerUnit:1,features:[]};
  const base=createInitialState(mapPackage);
  const [hero,enemy]=['hero','foe'].map(id=>ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id}));
  hero.name='银鸢';
  hero.partyId='party-a';
  enemy.name='灰狼';
  enemy.partyId='party-b';
  enemy.system.health.max=20;
  enemy.system.runtime.health=ruleset.health.createRuntime({max:20,current:20});
  base.preferences.entitySystem={schemaVersion:4,statusDefinitions:ruleset.statuses.definitions,
    actors:[hero,enemy],tokens:[hero,enemy].map((a,i)=>({id:'t-'+a.id,actorId:a.id,actorLink:false,
      placement:'map',diameterMeters:1,x:10+i,y:10,effects:[]}))};
  const world=createWorldV2FromRuntimeState(base,{mapPackage,ruleset,worldId:'w',worldName:'战报'});
  let state=projectWorldV2ToRuntimeState(base,world,{mapPackage,ruleset});
  const scene=world.scenes[0];
  const [caster,foe]=scene.tokens;
  const action={id:'weapon-demo',name:'+1 长剑',category:'attack',targeting:{mode:'single'},rangeMeters:1.5,
    check:{kind:'attack',attackType:'melee',defenseStat:'ac',bonusFormula:'9',confirmCrit:true,critMultiplier:2,critThreatMin:19},
    effects:{damage:[{formula:'1d8+4',damageType:'挥砍',woundType:'L'}]}};
  let count=0;
  const pipeline=executeActionPipeline({action,casterToken:caster,casterActor:world.actors[0],explicitTargetIds:[foe.id],
    targetPoint:{x:foe.x,y:foe.y},scene,actorsById:new Map(world.actors.map(a=>[a.id,a])),
    statusDefinitions:world.statusDefinitions,mapPackage,ruleset,rng:()=>dice[count++] ?? 3});
  const data=buildActionResolutionData(pipeline,{resolutionId:'test',status:'applied',mode:'auto'});
  const applied=applyActionResolutionToState(state,data,{ruleset,mapPackage});
  state=applied.state;
  const record={id:'msg',type:'combat',sceneId:scene.id,data:applied.resolution};
  state.preferences.chatSystem={schemaVersion:1,messages:[record]};
  const request={resolutionId:data.resolutionId,mode:'quick',casterTokenId:caster.id,targetTokenId:foe.id,action,status:'applied'};
  const identity={};
  const api={ruleset,getState:()=>state,commitState(next){state=next;},tokens:{
    get(id){return state.preferences.worldV2.scenes[0].tokens.find(t=>t.id===id);},
    getActiveSceneId:()=>scene.id,
  },multiplayer:{getStatus:()=>identity}};
  api.chat={undoCombat:createCombatUndo(api)};
  return {api,request,identity,foe:api.tokens.get(foe.id),record,target:record.data.targets[0],
    html:()=>attackReceiptHtml(api,request),read:()=>readable(attackReceiptHtml(api,request))};
}

test('quick combat receipt uses the matching applied attack, real damage dice and HP, then rolls back once',async()=>{
  const {api,request,record,target,html,read}=setup();
  const state=api.getState();
  const unrelated=structuredClone(record);
  unrelated.id='another';
  unrelated.data.resolutionId='else';
  unrelated.data.targets[0].check.total=382;
  state.preferences.chatSystem.messages.push(unrelated);
  const original=structuredClone(state);
  const text=read();
  assert.match(text,/普通攻击 · 快速/);
  assert.match(text,/银鸢.+命中.+长剑.+灰狼/);
  assert.ok(text.includes(`15 + ${target.check.modifier} = ${target.check.total}`), text);
  assert.match(text,/AC \d+/);
  assert.match(text,/挥砍伤害 5 \+ 4 = 9/);
  assert.match(text,/20 → 11/);
  assert.match(html(),/data-receipt-undo/);
  assert.doesNotMatch(text,/382/);
  assert.deepEqual(state,original);
  await api.chat.undoCombat({resolutionId:request.resolutionId});
  assert.match(read(),/已撤销/);
  assert.doesNotMatch(html(),/data-receipt-undo|20 → 11/);
  assert.equal(api.tokens.get(request.targetTokenId).actorDelta.system.runtime.health.current,20);
  await assert.rejects(api.chat.undoCombat({resolutionId:request.resolutionId}),/未找到/);
});

test('a miss, a confirmed critical, a full attack and a pending review are distinct',()=>{
  const miss=setup([1]);
  assert.match(miss.read(),/未命中/);
  assert.doesNotMatch(miss.read(),/挥砍伤害|生命值/);
  const critical=setup([20,20,2,3]);
  critical.request.mode='custom';
  assert.match(critical.read(),/自定义.+重击.+重击确认/);
  critical.target.attackChecks=[miss.target.check,critical.target.check];
  assert.match(critical.read(),/1 \/ 2 命中.+第 1 击 · 未命中.+第 2 击 · 重击/);
  critical.record.data.status='pending';
  assert.match(critical.read(),/待审批.+预计挥砍伤害/);
  assert.doesNotMatch(critical.html(),/data-receipt-undo|生命值/);
  critical.record.data.status='dismissed';
  assert.match(critical.read(),/已取消/);
});

test('restricted target uses the attacker’s whitelisted roll, not the old GM record or projected HP history',()=>{
  const {api,foe,identity,record,request,target,read,html}=setup();
  Object.assign(identity,{connected:true,session:{role:'player',userId:'test'}});
  Object.assign(foe,{audienceRestricted:true,audienceVisibility:'precise',publicHealthBand:'重伤'});
  target.check.targetValue=898;
  target.check.defenseLabel='秘密防御';
  target.check.label='秘密属性';
  target.check.modifierSources=[{label:'秘密弱点',value:4}];
  target.check.roll.expression='秘密掷骰';
  target.damageSegments[0].label='秘密伤害';
  request.rollSummary={check:target.check};
  assert.match(read(),/命中.+当前伤势 重伤/);
  assert.doesNotMatch(html(),/秘密|898|20 → 11|挥砍|目标防御|data-receipt-undo|ar-track/);
  foe.visibleHealth={current:11,max:20};
  assert.match(read(),/当前生命值 11 \/ 20/);
  assert.doesNotMatch(html(),/20 → 11|秘密|目标防御/);
  delete foe.visibleHealth;
  api.getState().preferences.chatSystem.messages=[];
  assert.equal(record.data.status,'applied');
  assert.doesNotMatch(html(),/ar-track|11 \/ 20|秘密/);
  assert.match(read(),/命中.+当前伤势/);
  delete request.rollSummary;
  assert.match(read(),/已结算/);
  assert.doesNotMatch(read(),/命中|伤害/);
  foe.audienceVisibility='vague';
  assert.equal(html(),'');
  foe.audienceVisibility='precise';
  foe.hidden=true;
  assert.equal(html(),'');
});

test('a receipt never revives a stale party or scene and escapes local names and formula text',()=>{
  const {api,request,target,html,record}=setup();
  api.tokens.get(request.casterTokenId).name='<script>';
  request.action.name='"><img src=x onerror=alert(1)>';
  target.check.roll.expression='<input>';
  assert.match(html(),/&lt;script&gt;/);
  assert.doesNotMatch(html(),/<script>|<input>|<img src=x/);
  record.data.caster.tokenId='other';
  assert.equal(html(),'');
  record.data.caster.tokenId=request.casterTokenId;
  record.sceneId='another-scene';
  assert.equal(html(),'');
});

function openPlayerReceipt(status='applied') {
  const {api,foe,identity,request,target}=setup();
  Object.assign(identity,{connected:true,session:{role:'player',userId:'owner'}});
  Object.assign(foe,{audienceRestricted:true,audienceVisibility:'precise',publicHealthBand:'重伤'});
  api.getState().preferences.chatSystem.messages=[];
  const events=new Map();
  api.on=(key,callback)=>{events.set(key,callback);return ()=>events.delete(key);};
  const handlers=new Map();
  const body={querySelector:()=>null,addEventListener:(key,fn)=>handlers.set(key,fn)};
  const card={
    style:{},dataset:{},offsetWidth:292,addEventListener(){},setAttribute(){},
    toggleAttribute(key,on){this[key]=on;},
    querySelector(selector){return selector==='.ar-body'?body:{};},
    remove(){this.removed=true;},
  };
  const documentNode={
    body:{append(){}},defaultView:{
      innerWidth:1280,innerHeight:800,
      addEventListener:(key,fn)=>handlers.set(key,fn),
      removeEventListener:key=>handlers.delete(key),
    },createElement:()=>card,
    querySelector:selector=>({getBoundingClientRect:()=>selector.startsWith('.bd-initiative')?
      {right:1040,bottom:112}:{right:1160,top:548,height:210}}),
  };
  const close=showAttackReceipt(api,{...request,status,documentNode,rollSummary:{check:target.check}});
  return {api,foe,events,card,body,close,handlers,documentNode,resolutionId:request.resolutionId};
}

test('a short viewport keeps the result compact and scrolls to expanded dice, then restores the result',()=>{
  const {card,body,handlers,documentNode,close}=openPlayerReceipt();
  assert.equal(card['data-receipt-short'],false);
  const view=documentNode.defaultView, query=documentNode.querySelector;
  Object.assign(view,{innerWidth:1093,innerHeight:614});
  documentNode.querySelector=selector=>selector.startsWith('.bd-initiative')?query(selector):
    {getBoundingClientRect:()=>({right:1060,top:362,height:210})};
  handlers.get('resize')();
  assert.equal(card['data-receipt-short'],true);
  const target={matches:s=>s==='[data-receipt-details]',open:true,
    scrollIntoView:options=>{assert.equal(options.block,'nearest');body.scrollTop=120;}};
  handlers.get('toggle')({target});
  assert.equal(body.scrollTop,120);
  target.open=false;
  handlers.get('toggle')({target});
  assert.equal(body.scrollTop,0);
  Object.assign(view,{innerWidth:1280,innerHeight:800});
  documentNode.querySelector=query;
  handlers.get('resize')();
  assert.equal(card['data-receipt-short'],false);
  close();
  assert.equal(handlers.has('resize'),false);
});

test('an open receipt immediately tracks grant, revocation and target visibility, and releases its listeners',()=>{
  const {foe,events,card,body,close}=openPlayerReceipt();
  assert.equal(card['data-receipt-compact'],true);
  assert.match(body.innerHTML,/重伤/);
  assert.doesNotMatch(body.innerHTML,/ar-track|生命值|目标防御|data-receipt-undo/);
  foe.visibleHealth={current:8,max:20};
  events.get('state:patch')();
  assert.match(body.innerHTML,/8 \/ 20/);
  delete foe.visibleHealth;
  events.get('token:property-change')();
  assert.doesNotMatch(body.innerHTML,/ar-track|8 \/ 20/);
  foe.audienceVisibility='vague';
  events.get('multiplayer:access')();
  assert.ok(card.removed);
  assert.equal(events.size,0);
  close();
});

test('a private receipt tracks only this attack through review, dismissal and undo without a projected chat record',()=>{
  const {api,events,body,close,resolutionId}=openPlayerReceipt('pending');
  const receive=events.get('action:receipt');
  const pending=body.innerHTML;
  assert.match(pending,/待审批/);
  receive({detail:{resolutionId:'someone-else',status:'applied'}});
  receive({detail:{resolutionId,status:'unknown'}});
  assert.equal(body.innerHTML,pending);
  receive({detail:{resolutionId,status:'applied',beforeHealth:'秘密血量',check:{defenseLabel:'秘密防御'}}});
  const applied=body.innerHTML;
  assert.match(applied,/ar-outcome hit/);
  assert.match(readable(applied),/重伤/);
  assert.doesNotMatch(applied,/待审批|秘密|ar-track|生命值|目标防御|data-receipt-undo/);
  receive({resolutionId:'another',status:'reverted'});
  events.get('state:patch')();
  assert.equal(body.innerHTML,applied);
  receive({resolutionId,status:'reverted'});
  assert.match(body.innerHTML,/已撤销/);
  assert.doesNotMatch(body.innerHTML,/待审批|ar-outcome hit/);
  assert.deepEqual(api.getState().preferences.chatSystem.messages,[]);
  close();
  assert.equal(events.size,0);

  const second=openPlayerReceipt('pending');
  second.events.get('action:receipt')({detail:{resolutionId:second.resolutionId,status:'dismissed'}});
  assert.match(second.body.innerHTML,/已取消/);
  assert.doesNotMatch(second.body.innerHTML,/待审批|ar-outcome hit|data-receipt-undo/);
  second.close();
});

test('shared undo rechecks authority, refuses double confirmation and routes active cards and spells separately',async()=>{
  const {api,request,record,identity}=setup();
  const op={resolutionId:request.resolutionId,refundResources:false};
  let finish,received;
  api.multiplayer.undoAction=payload=>new Promise(resolve=>{received=payload;finish=resolve});
  Object.assign(identity,{connected:true,session:{role:'player'}});
  await assert.rejects(api.chat.undoCombat(op),/只有 GM/);
  Object.assign(identity,{connected:false,retainsServerState:true});
  await assert.rejects(api.chat.undoCombat(op),/重新连接/);
  Object.assign(identity,{retainsServerState:false,session:null});
  api.isLocalWorldActive=()=>false;
  await assert.rejects(api.chat.undoCombat(op),/重新连接/);
  assert.equal(attackReceiptHtml(api,request),'');
  Object.assign(identity,{connected:true,session:{role:'gm'}});
  api.getState().audienceProjection=true;
  await assert.rejects(api.chat.undoCombat(op),/只有 GM/);
  delete api.getState().audienceProjection;
  const scene=record.sceneId;
  record.sceneId='elsewhere';
  await assert.rejects(api.chat.undoCombat(op),/场景/);
  record.sceneId=scene;
  record.data.directWeapon=true;
  api.getState().preferences.chatSystem.messages.push({data:{parentCast:op.resolutionId,status:'pending'}});
  await assert.rejects(api.chat.undoCombat(op),/后续战报/);
  api.getState().preferences.chatSystem.messages.pop();
  delete record.data.directWeapon;
  const inflight=api.chat.undoCombat(op);
  assert.deepEqual(received,op);
  await assert.rejects(api.chat.undoCombat(op),/正在撤回/);
  finish();
  await inflight;
  api.world={performOperations:([action])=>action};
  record.data.quickSpell=true;
  assert.equal((await api.chat.undoCombat(op)).type,'scene.spell.undo');
  record.data.quickSpell=false;
  record.data.activeCard=true;
  assert.equal((await api.chat.undoCombat(op)).type,'scene.ability');
});
