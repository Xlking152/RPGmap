import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from '../src/rule-cards/catalogue.js';
import { expectation } from '../src/rule-cards/revisions.js';
import { fullTextKeys, readDefinitions, selectionRequests } from '../src/ui/cards/directory.js';
import { bindCardDialog, canPlayerLearn, captureCardContext, checkCardApproval } from '../src/ui/cards/context.js';
import { checkLearning } from '../src/ui/cards/browser.js';

const source = 'compendium', stamp = 'version-one', visibility = 'players';
const pack = {
  kind:'rule-card-pack', version:3, ruleset:'tide', packId:'pilot', revision:'1',
  templates:[], categories:[{id:'harbour',name:'港口'},{id:'boat',name:'船只'}],
  cards:[
    {id:'signal',category:'harbour',templateId:'text',name:'灯塔',description:'照亮进港水道'},
    {id:'sail',category:'boat',templateId:'text',name:'水手',description:'收起风帆'},
  ],
};
const directory = {...pack,cards:pack.cards.map(({description,...row})=>row)};
const record = {directory:true,source,stamp,visibility,pack:directory};
const remote = data=>({record:{source,stamp,visibility,pack:data}});

test('a sheet can submit only for an owned PC or controlled token under the reviewed approval mode',()=>{
  const session = {identityStatus:'active',defaultActorId:'readonly'};
  const api = {multiplayer:{
    getConnectionState:()=>({connected:true,session}),
    getActorAccessLevel:id=>id==='second'?'owner':'observer',
    canControlToken:id=>id==='mine',
  }};
  const actor = {id:'second',type:'pc'};
  assert.equal(canPlayerLearn(api,{actor}),true);
  assert.equal(canPlayerLearn(api,{actor:{...actor,id:'readonly'}}),false);
  assert.equal(canPlayerLearn(api,{actor:{...actor,type:'monster'}}),false);
  assert.equal(canPlayerLearn(api,{actor,token:{id:'other'}}),false);
  assert.equal(canPlayerLearn(api,{actor,token:{id:'mine'}}),true);
  session.identityStatus='pending';
  assert.equal(canPlayerLearn(api,{actor,token:{id:'mine'}}),false);
  for (const mode of [true,false]) {
    assert.doesNotThrow(()=>checkCardApproval(mode,mode));
    assert.throws(()=>checkCardApproval(mode,!mode),/审批模式/);
  }
});

test('card context keeps unrelated state changes but rejects stale worlds, rulesets and identities',()=>{
  const session = {id:'session',role:'gm',userId:'owner',identityStatus:'active'};
  const connection = {connected:true,session};
  const world = {id:'world'};
  const state = {preferences:{worldV2:world}};
  const api = {ruleset:{id:'tide'},getState:()=>state,multiplayer:{getConnectionState:()=>connection}};
  const current = captureCardContext(api);
  connection.revision = 4;
  world.name = '新名称';
  assert.equal(current(),true);
  for (const [holder,key,other] of [
    [api,'ruleset',{id:'tide'}],[world,'id','other'],[state,'audienceProjection',true],
    [connection,'connected',false],[session,'role','player'],[session,'id','other'],
    [session,'userId','other'],[session,'identityStatus','pending'],
  ]) {
    const before = holder[key];
    holder[key] = other;
    assert.equal(current(),false,key);
    holder[key] = before;
  }
});

test('all nested card dialogs release their listeners on a session or world switch',()=>{
  for (const event of ['multiplayer:capabilities','state:import','state:commit','world:ready','app:destroy']) {
    const events = new EventTarget(), world = {id:'here'};
    let subscribed = 0;
    const api = {world:{get:()=>world},on(name,fn){
      events.addEventListener(name,fn);
      subscribed++;
      return ()=>{events.removeEventListener(name,fn);subscribed--;};
    }};
    const dialogs = Array.from({length:3},()=>{
      const node = Object.assign(new EventTarget(),{open:true,
        close(){this.open=false;this.dispatchEvent(new Event('close'));},remove(){this.removed=true;}});
      bindCardDialog(node,api);
      return node;
    });
    events.dispatchEvent(new Event('state:commit'));
    assert.equal(dialogs.every(node=>node.open),true);
    if (event!=='app:destroy') world.id = 'elsewhere';
    events.dispatchEvent(new Event(event));
    assert.equal(dialogs.every(node=>!node.open && node.removed),true);
    assert.equal(subscribed,0);
  }
});

test('checking learned dependencies cannot authorize an edit for a replacement identity',async()=>{
  const ruleset = {id:'tide',version:'1'};
  const session = {id:'same',role:'player',userId:'A'};
  const api = {ruleset,multiplayer:{getConnectionState:()=>({connected:true,session}),
    async fetchRuleCards(){
      session.userId = 'B';
      return {ruleset:'tide',rulesetVersion:'1',records:[record]};
    }}};
  const consumer = {...pack,packId:'learn',compatibility:{extensions:[{packId:'pilot',revision:'1'}]}};
  await assert.rejects(checkLearning(api,null,ruleset,[consumer]),/身份/);
});

test('personal updates carry a directory stamp, world and legacy previews retain the original contract',()=>{
  const legacy = {revision:'1',counts:[2,0,2],visibility};
  assert.deepEqual(expectation(record),{...legacy,stamp});
  assert.deepEqual(expectation({...record,source:'world'}),legacy);
  assert.deepEqual(expectation({pack,source,visibility}),legacy);
});

test('catalogue keeps actor flags and appends full-text matches without shifting name matches',()=>{
  const first = {...directory.cards[0],templateId:'spell',refs:{spell:{ref:'path',learn:true}}};
  const entry = {...record,pack:{...directory,cards:[first,directory.cards[1]]}};
  const library = {
    native:()=>card=>card.modules?.spell?.ref==='path',
    summary:card=>card.modules?.spell && {mode:'assisted',limit:'missing'},
  };
  const index = catalogue([entry],library,{system:{}});
  assert.deepEqual(index.search({state:'owned',mode:'assisted'}),[index.rows[0]]);
  assert.deepEqual(index.search({state:'limited'}),[index.rows[0]]);
  assert.equal(first.modules,undefined);
  const hits = [{source,stamp,packId:pack.packId,ids:['signal']}];
  const matches = fullTextKeys([entry],hits);
  assert.deepEqual(index.search({query:'水'},matches),[index.rows[1],index.rows[0]]);
  assert.deepEqual(index.search({query:'水',category:'harbour'},matches),[index.rows[0]]);
  assert.throws(()=>fullTextKeys([{...entry,stamp:'new'}],hits),/刷新/);
});

test('directory rows cannot become instances, exports or edits without matching definitions',async()=>{
  const index = catalogue([record],{});
  const selected = new Set([index.rows[1].key]);
  assert.throws(()=>index.select(selected),/尚未读取/);
  const requests = selectionRequests(index,selected,[record],'actor');
  assert.deepEqual(requests.get(record),new Set(['sail']));
  const whole = selectionRequests(index,selected,[record],'compendium');
  assert.equal(whole.get(record),null);
  const read = async query=>{
    assert.deepEqual(query.getAll('cardId'),['sail']);
    assert.equal(query.get('source'),source);
    assert.equal(query.get('stamp'),stamp);
    return remote({...pack,cards:pack.cards.slice(1)});
  };
  const subset = await readDefinitions(read,record,requests.get(record));
  const [result] = index.select(selected,new Map([[record,subset]]));
  assert.deepEqual(result.cards,pack.cards.slice(1));
  assert.deepEqual(result.categories,[pack.categories[1]]);
  const bad = remote(pack);
  for (const changed of [{directory:true},{visibility:'gm'},{stamp:'new'},{source:'ruleset'},
    {pack:{...pack,revision:'other'}},{pack:{...pack,cards:[pack.cards[0]]}}]) {
    await assert.rejects(readDefinitions(async()=>({record:{...bad.record,...changed}}),record),/刷新/);
  }
});

test('multi-card reads stay below the URL budget and restore the canonical source order',async()=>{
  const cards = Array.from({length:45},(_,index)=>({...pack.cards[0],id:'航'.repeat(100)+index}));
  const meta = {...record,pack:{...directory,cards:cards.map(({description,...row})=>row)}};
  const ids = new Set(cards.slice(1).reverse().map(card=>card.id));
  let calls = 0;
  const result = await readDefinitions(async query=>{
    calls++;
    const keys = query.getAll('cardId');
    assert.ok(keys.length && String(query).length<=6144);
    assert.ok(keys.every(id=>ids.has(id)));
    return remote({...pack,cards:cards.filter(card=>keys.includes(card.id)).reverse()});
  },meta,ids);
  assert.ok(calls>1);
  assert.deepEqual(result.cards,cards.slice(1));
});
