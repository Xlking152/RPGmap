import test from 'node:test';
import assert from 'node:assert/strict';
import { changeGround, describeAvoidance, previewAvoidance } from '../src/actions/ui/spell-ground.js';
import { commitSpell, spellControls, spellPayload } from '../src/actions/ui/spell-aim.js';
import { actionCardHtml } from '../src/chat/controller.js';
import { spellAim } from '../src/rulesets/pf1e/spell-aim.js';

const ruleset={presentation:{spellAim}};
const context={ruleset};
const session=()=>({
  casterToken:{id:'mage'},spell:{sceneId:'room',allowLegacy:true,ground:{},castingSourceId:'wizard'},
  action:{name:'地面法术',id:'ground-spell',category:'spell',targeting:{mode:'rect'},terrain:{enabled:true}},
  targetPoint:{x:7,y:9},headingDeg:90,selectedTargetIds:new Set(),locked:true,
});
const pit={kind:'pit',summary:'深 6 米的临时坑 · 6 轮',floorId:'upper',point:{x:7,y:9},headingDeg:90,
  requiresApproval:true,guard:'first',resource:{spellLevel:2,amount:1},affected:[{name:'隐形者',tokenId:'ghost'}],
  warnings:['GM 备注'],landings:[
    {tokenId:'a',name:'甲<闪>',x:6,y:8,elevationMeters:3,avoided:true},
    {tokenId:'b',name:'乙',x:8,y:9,elevationMeters:-3,avoided:false},
  ]};
const preview=()=>({gm:true,hitTokens:[],templates:[{id:'secret'}],ground:pit,errors:[],
  resource:{...pit.resource,sufficient:true,current:1,max:2}});
const draw=(s,p)=>spellControls(context,s,p,{canConfirm:true},'友伤开关','m');
const event=(key,v={})=>({matches:selector=>selector.split(',').includes('['+key+']'),reportValidity:()=>true,...v});

test('P6 ground HUD admits an empty floor but not an unanchored, blocked or stale preview',()=>{
  const s=session(),p=preview();
  s.locked=false;
  assert.match(draw(s,p),/data-aim-confirm="true" disabled/);
  assert.throws(()=>spellPayload(s,true,true,ruleset),/重新确认/);
  s.locked=true;
  const h=draw(s,p);
  assert.doesNotMatch(h,/data-aim-confirm="true" disabled|data-spell-area|data-spell-terrain|data-spell-target|友伤开关|命中 0 名/);
  assert.match(h,/深 6 米/);
  assert.match(h,/data-ground-angle/);
  assert.match(h,/data-ground-safe="a" checked/);
  assert.match(h,/甲&lt;闪&gt; · 避险至 \(6, 8\)/);
  assert.match(h,/乙 · 坠至 \(8, 9\) · 高度 -3 m/);
  assert.ok(!('groundGuard' in spellPayload(s,true,false,ruleset)));
  assert.equal(spellPayload(s,true,true,ruleset).groundGuard,'first');
  s.submitting=true;
  draw(s,{...p,ground:{...pit,guard:'second'}});
  assert.equal(spellPayload(s,true,true,ruleset).groundGuard,'first');
  s.submitting=false;
  for(const blocked of [{errors:['已过期']},{ground:{...pit,guard:null}},
      {resource:{...p.resource,sufficient:false}},{ground:{...pit,conflicts:[{message:'占位冲突'}]}}])
    assert.match(draw(s,{...p,...blocked}),/data-aim-confirm="true" disabled/);
});

test('P6 a saved pit decision refreshes all destinations, rejects stale replies and never posts a settlement',async()=>{
  const boxes=['a','b'].map(id=>({dataset:{groundAvoid:id},checked:false,defaultChecked:false,
    nextElementSibling:{dataset:{landing:'落入坑底'}}}));
  const apply={dataset:{},textContent:'批准施放'};
  const card={isConnected:true,querySelector:()=>apply,querySelectorAll:()=>boxes};
  const request={resolutionId:'pending',ground:{},spellId:'pit',targetPoint:{x:5,y:8}};
  const responses=[];
  const preview=payload=>new Promise(resolve=>responses.push({payload,resolve}));
  boxes[0].checked=true;
  const first=previewAvoidance(card,request,preview);
  assert.ok(apply.disabled);
  boxes[1].checked=true;
  const next=previewAvoidance(card,request,preview);
  assert.deepEqual(responses[1].payload.groundAvoidIds,['a','b']);
  assert.ok(!('resolutionId' in responses[1].payload));
  assert.equal(request.resolutionId,'pending');
  assert.ok(!('groundAvoidIds' in request));
  responses[1].resolve({ground:{landings:boxes.map((b,i)=>({tokenId:b.dataset.groundAvoid,x:2+i,y:7,elevationMeters:0,avoided:true}))}});
  await next;
  assert.equal(apply.disabled,false);
  assert.equal(apply.textContent,'批准施放');
  assert.match(boxes[0].nextElementSibling.textContent,/避险至 \(2, 7\)/);
  assert.match(boxes[1].nextElementSibling.textContent,/避险至 \(3, 7\)/);
  responses[0].resolve({errors:['迟到的响应']});
  await first;
  assert.match(boxes[0].nextElementSibling.textContent,/避险至/);
  await previewAvoidance(card,request,async()=>({errors:['落点受阻']}));
  assert.equal(apply.disabled,true);
  assert.equal(boxes[0].nextElementSibling.textContent,'落点受阻');
});

test('P6 requests carry only ground aim, authorized choices and the displayed guard',()=>{
  const s=session();
  Object.assign(s.spell,{ground:{lengthMeters:6,hotSide:'left',duration:'permanent',heightMeters:99},
    excluded:new Set(['secret']),effectChoice:'through',repeatOf:'old',terrainEnabled:true,areaId:'saved',
    groundAvoidIds:new Set(['a']),guard:'trusted'});
  s.allyOverridden=true;
  const plain={sceneId:'room',casterTokenId:'mage',spellId:'ground-spell',castingSourceId:'wizard',
    targetPoint:{x:7,y:9},headingDeg:90,ground:{lengthMeters:6,hotSide:'left'}};
  assert.deepEqual(spellPayload(s,false,false,ruleset),plain);
  assert.deepEqual(spellPayload(s,true,true,ruleset),{...plain,groundGuard:'trusted',groundAvoidIds:['a']});
  assert.deepEqual(spellPayload(s,false,true,ruleset),{...plain,groundGuard:'trusted'});
  const forged={presentation:{spellAim:{options:()=>({ground:{},groundAvoidIds:['a'],groundGuard:'wrong'})}}};
  s.spell={sceneId:'room'};
  const payload=spellPayload(s,false,true,forged);
  assert.equal(Object.keys(payload).some(k=>k.startsWith('ground')),false);
});

test('P6 controls bound wall dimensions, clear old target modes and hide legacy follow-up on a new fire wall',()=>{
  const s=session(),p={...preview(),ground:{guard:'fire',summary:'火墙',maxLengthMeters:60,lengthMeters:6,
    hotSide:'left',formulas:{through:'2d6+10',near:'2d4',far:'1d4'},nearMeters:3,farMeters:6},
    effectOptions:[{id:'near',name:'手选热侧'}],slotOptions:[],repeat:{repeatOf:'old'}};
  const h=draw(s,p);
  assert.match(h,/data-ground-hot="right"/);
  assert.match(h,/data-ground-length.*max="60" value="6"/);
  assert.match(h,/穿墙 2d6\+10 · 热侧 3 m 内 2d4，.*6 m 1d4/);
  assert.doesNotMatch(h,/手选热侧|续用原法术/);
  assert.equal(changeGround(s,event('data-ground-length',{valueAsNumber:99,reportValidity:()=>false})),false);
  assert.equal(s.spell.ground.lengthMeters,undefined);
  changeGround(s,event('data-ground-length',{valueAsNumber:3.75}));
  assert.equal(s.spell.ground.lengthMeters,3.75);
  changeGround(s,event('data-ground-safe',{dataset:{groundSafe:'b'},checked:true}));
  assert.deepEqual([...s.spell.groundAvoidIds],['b']);
  changeGround(s,event('data-ground-angle',{valueAsNumber:360}));
  assert.equal(s.headingDeg,0);
  assert.equal(s.spell.groundAvoidIds,null);
  assert.equal(changeGround(s,event('data-ground-mode',{value:'legacy'})),'preview');
  assert.match(draw(s,{...p,ground:null}),/续用原法术/);
  Object.assign(s.spell,{effectChoice:'near',repeatOf:'old',terrainEnabled:true,castingSourceId:'wizard',
    metamagic:['focused'],focusedTargetId:'b',slotLevel:2,preparedSlotId:'prep-2'});
  s.selectedTargetIds.add('b');
  changeGround(s,event('data-ground-mode',{value:'map'}));
  assert.deepEqual(s.spell.ground,{});
  assert.equal(s.locked,false);
  assert.equal(s.selectedTargetIds.size,0);
  assert.equal(s.spell.castingSourceId,'wizard');
  for(const key of ['effectChoice','repeatOf','terrainEnabled','guard','metamagic','focusedTargetId','slotLevel','preparedSlotId'])
    assert.ok(!(key in s.spell));
});

test('P6 pit approvals show editable safe landings only to the GM and never advertise prior payment',()=>{
  const s=session(),p={...preview(),gm:false};
  const html=draw(s,p);
  assert.match(html,/提交审批/);
  assert.match(html,/批准后扣费/);
  assert.doesNotMatch(html,/data-ground-safe|甲|乙|GM 备注|隐形者/);
  const card={kind:'action-resolution',resolutionId:'r1',status:'pending',quickSpell:true,action:s.action,ground:pit};
  const gm=actionCardHtml(card,{isGm:true});
  assert.match(gm,/data-ground-avoid="a" checked/);
  assert.match(gm,/data-ground-avoid="b">/);
  assert.match(gm,/upper · \(7, 9\) · 90°/);
  assert.match(gm,/甲&lt;闪&gt;/);
  assert.match(gm,/批准后消耗 2 环法术位 ×1/);
  assert.match(gm,/隐形者/);
  assert.match(gm,/批准施放/);
  assert.match(gm,/驳回/);
  assert.doesNotMatch(gm,/返还资源|无命中目标|无目标/);
  const player=actionCardHtml(card);
  assert.match(player,/等待 GM 审批/);
  assert.doesNotMatch(player,/upper|隐形者|GM 备注|data-ground-avoid|data-action-resolve|甲|乙/);
  assert.match(gm,/勾选避险，未选坠坑/);
  for (const t of pit.landings) {
    const landing=gm.split('data-ground-avoid="'+t.tokenId+'"')[1].match(/data-landing="([^"]+)"/)[1];
    const label={dataset:{landing}},box={checked:!t.avoided,defaultChecked:t.avoided,nextElementSibling:label};
    describeAvoidance(box);
    assert.equal(label.textContent,t.avoided?'坠入坑底':'移至坑外');
    box.checked=t.avoided;
    describeAvoidance(box);
    assert.equal(label.textContent,landing);
    assert.match(landing,t.avoided?/避险至/:/坠至/);
  }
  const applied=actionCardHtml({...card,status:'applied',resourceConsumed:{...pit.resource,type:'spellSlot'}},{isGm:true});
  assert.match(applied,/并撤销地图效果/);
  assert.match(applied,/data-action-undo-refund="r1" checked/);
  assert.match(applied,/取消勾选将保留消耗/);
  assert.doesNotMatch(applied,/批准后消耗|data-ground-avoid|data-action-resolve/);
});

test('P6 lost acknowledgements retry the same resolution until the aim or guard changes',async()=>{
  const s=session(),requests=[],notices=[];
  draw(s,preview());
  const api={ruleset,getState:()=>({audienceProjection:true}),setStatus:t=>notices.push(t),
    world:{performOperations:async ([op],options)=>{
      assert.equal(options.requestedOperationId,op.payload.resolutionId);
      requests.push(op);
      if(requests.length===1)throw Error('连接已断开');
    }}};
  await assert.rejects(commitSpell(api,s),/断开/);
  await commitSpell(api,s);
  assert.deepEqual(requests[1],requests[0]);
  assert.match(notices[0],/等待 GM 审批/);
  draw(s,{...preview(),ground:{...pit,guard:'second'}});
  await commitSpell(api,s);
  assert.notEqual(requests[1].payload.resolutionId,requests[2].payload.resolutionId);
});
