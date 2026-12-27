import '../../src/ui/rule-card-dialog.css';
import { openRuleCardBrowser } from '../../src/ui/cards/browser.js';
import { openRuleCardDialog } from '../../src/ui/rule-card-dialog.js';
import oldPassive from '../../文档/示例/命中加一.json' with {type:'json'};
import oldPack from '../../文档/示例/PF1e主动与被动.json' with {type:'json'};
import { registerRuntimeStateReader } from '../../src/engine/state-access.js';
import { createCardLibrary } from '../../src/rule-cards/library.js';
import { sameData } from '../../src/rule-cards/data.js';
import { editWorldPacks, publication } from '../../src/rule-cards/revisions.js';
import { assertCardDependencies } from '../../src/rule-cards/dependencies.js';
import { isCardSource } from '../../src/ui/cards/inputs.js';
import sample from '../../文档/示例/武侠技能示例包.json' with {type:'json'};
import { openCardStudio, openPersonalization } from '../../src/ui/cards/studio.js';
import { openCardDetail } from '../../src/ui/cards/detail.js';
import { createDefaultActor } from '../../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../../src/rulesets/pf1e/index.js';

const check = (ok, msg) => { if (!ok) throw new Error(msg); };
const next = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
function input(root, selector, value) {
  const el = root.querySelector(selector);
  check(el, 'Input not found ' + selector);
  el.value = value;
  check(el.value === String(value), 'Invalid choice ' + value);
  el.dispatchEvent(new Event('input',{bubbles:true}));
}
const set = (root,k,v) => input(root,'[data-field="' + k + '"]',v);
function click(root,k) {
  const btn = root.querySelector('[data-rc="' + k + '"]');
  check(btn && !btn.disabled, 'Button ' + k + ' unavailable ' + root.querySelector('[data-error]')?.textContent);
  btn.click();
}
function fits(root) {
  check(root.scrollWidth <= root.clientWidth + 1, 'Horizontal overflow ' + root.scrollWidth + ' > ' + root.clientWidth);
  for (const section of root.querySelectorAll('.rc-layout>*, .rc-face')) {
    check(section.scrollWidth <= section.clientWidth + 1, 'Panel overflow ' + section.outerHTML.slice(0,90));
  }
}

window.runCardChecks = async () => {
  for (const node of document.querySelectorAll('dialog')) node.close();
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'练习者'});
  actor.system.runtime.customResources.push({id:'qi',name:'气',max:6,current:3});
  const library = ruleset.actor.cardLibrary;
  const before = JSON.stringify(actor);
  let operation;
  const options = {ruleset,actor,documentNode:document,isGm:true,onPack:op => { operation = op; return true; }};
  const partial = openCardStudio(options);
  set(partial,'rules','只来得及写下的原文');
  const confirmClose = window.confirm;
  try {
    window.confirm = () => false;
    click(partial,'new');
    partial.querySelector('[data-rc-close]').click();
    check(partial.open && partial.querySelector('[data-field=rules]').value==='只来得及写下的原文','Incomplete draft discarded');
  } finally { window.confirm = confirmClose; partial.close(); }
  for (const [templateId,modules] of [
    ['check',{check:{ref:'潜行'}}],
    ['spell',{spell:{ref:'pf1e-fireball',learn:false}}],
    ['passive',{passive:{ref:'fighter-feat-5'}}],
  ]) {
    const pack = {kind:'rule-card-pack',version:3,ruleset:'pf1e',packId:'roundtrip',revision:'1',
      cards:[{templateId,id:'legacy',name:'旧编号',description:'原有说明',modules}]};
    let roundTrip;
    const editor = openCardStudio({...options,pack,onPreview:output=>{ roundTrip=output; }});
    set(editor,'description','只改说明');
    click(editor,'keep');
    click(editor,'preview');
    await next();
    check(sameData(roundTrip?.cards[0].modules,modules),'Editor changed imported mechanics '+JSON.stringify([modules,roundTrip?.cards[0].modules]));
  }
  const doc = openCardStudio(options);
  const description = '第一行\n第二行\n<img src=x onerror=throw(1)>';
  set(doc,'name','练习须知');
  set(doc,'description',description);
  click(doc,'keep');
  check(!doc.querySelector('[data-view] img[src=x]'),'HTML injection');
  click(doc,'new');
  set(doc,'templateId','active');
  set(doc,'name','回春诀');
  set(doc,'description','静心调息，用现有资源恢复生命。');
  input(doc,'[data-ac=template]','heal');
  input(doc,'[data-ac=resource]','qi');
  input(doc,'[data-ac="cost.amount"]',2);
  click(doc,'keep');
  click(doc,'new');
  set(doc,'templateId','passive');
  set(doc,'name','凝神诀');
  set(doc,'description','专注练习。');
  click(doc,'keep');
  click(doc,'new');
  set(doc,'templateId','check');
  set(doc,'name','观察');
  click(doc,'keep');
  check(doc.querySelectorAll('[data-index]').length === 4,'Expected four cards');
  doc.querySelector('[data-index="0"]').click();
  const originalConfirm = window.confirm;
  try {
    let warning;
    window.confirm = text=>{warning = text;return false;};
    click(doc,'apply'); await next();
    check(!operation && doc.open && warning?.includes('其他未导出'),'Unexpected loss of other unexported cards');
    window.confirm = ()=>true;
    click(doc,'apply'); await next();
  } finally { window.confirm = originalConfirm; }
  check(operation && !doc.open && before === JSON.stringify(actor),'Preview modified actor or failed');
  check(library.apply(actor,operation).changed,'Cannot apply text card');
  const instanceId = actor.system.cardLibrary[0].instances[0].id;
  const snapshot = JSON.stringify(actor);
  const reader = openCardDetail(document,{ruleset,actor,instanceId});
  check(reader.textContent.includes(description),'Missing or truncated description');
  const pages=[...reader.querySelectorAll('[role=tab]')];
  check(pages.map(el=>el.textContent.trim()).join(',')==='规则原文,规则效果,角色应用,规则设置','Missing reader pages');
  check(!reader.querySelector('.rc-face button'),'Reader prose has an action');
  check(reader.querySelector('[data-rb-tab=origin]').getAttribute('aria-selected')==='true','Not opened on the original');
  const surface=reader.querySelector('[role=tabpanel]');
  for (const tab of pages) {
    tab.click();
    check(tab.getAttribute('aria-selected')==='true' && surface.getAttribute('aria-labelledby')===tab.id,'Wrong reader tab');
    check(!reader.querySelector('[data-sheet-roll],[data-action-cast],[data-rc=apply]'),'Reader can execute a rule');
    fits(reader);
    fits(surface);
    check(snapshot === JSON.stringify(actor),'Changing tabs modified actor');
  }
  check(reader.querySelector('[data-rb=copy]') && !reader.querySelector('[data-rb-module=damage]'),'Incorrect text-only settings');
  reader.querySelector('[role=tab][aria-selected=true]').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));
  check(reader.querySelector('.rc-face')?.textContent.includes(description),'Keyboard navigation lost the text');
  reader.close();
  check(snapshot === JSON.stringify(actor),'Reading modified actor');
  const custom = openPersonalization({ ...options,instanceId,onChange:plan => library.apply(actor,plan.operation).changed });
  set(custom,'description','个人练习记录');
  click(custom,'apply');
  await next();
  check(library.get(actor,instanceId).card.description === '个人练习记录','Customization lost');
  check(library.exportActor(actor).packs.find(p => p.version === 3).cards[0].description === description,'Export leaks personal data');
  const final = openCardStudio({ ...options,startTemplate:'active' });
  set(final,'name','回春诀');
  set(final,'description','静心调息，用现有资源恢复生命。\n目标须在触及范围内。');
  input(final,'[data-ac=template]','heal');
  input(final,'[data-ac=resource]','qi');
  input(final,'[data-ac="cost.amount"]',2);
  await next();
  fits(final);
  check(!final.querySelector('[data-rc=apply]').disabled,final.querySelector('[data-error]').textContent);
  return { forms:4, description:true, resource:actor.system.runtime.customResources[0].current, personalize:true };
};

function drag(row, target) {
  const transfer = new DataTransfer();
  for (const [type, element] of [['dragstart',row],['dragover',target],['drop',target],['dragend',row]]) {
    element.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer}));
  }
}

window.runTemplateChecks = async () => {
  for (const node of document.querySelectorAll('dialog')) node.close();
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'练习者'});
  actor.system.runtime.customResources.push({id:'qi',name:'气',max:6,current:3});
  const before = JSON.stringify(actor);
  let op;
  const options = { ruleset,actor,documentNode:document,isGm:true,localTemplates:true,startTemplate:'active',
    onPack:operation => { op = operation; return true; } };
  const editor = openCardStudio(options);
  click(editor,'templates');
  const page = document.querySelector('.rc-templates[open]');
  check(page.querySelector('[data-edit]').disabled,'Builtins should be read only');
  click(page,'categories');
  const groups = document.querySelector('dialog[aria-label="管理分类"]');
  set(groups,'name','武学'); set(groups,'id','arts'); click(groups,'save');
  click(groups,'new'); set(groups,'name','剑法'); set(groups,'id','blade'); set(groups,'parent','arts'); click(groups,'save');
  check(groups.textContent.includes('武学 / 剑法'),'Missing nested group ' + groups.textContent);
  groups.close();
  click(page,'derive');
  set(page,'id','martial'); set(page,'name','武学卡'); set(page,'category','blade');
  const confirmTemplate = window.confirm;
  try {
    window.confirm = () => false;
    page.querySelector('[data-rc-close]').click();
    check(page.open && page.querySelector('[data-field=id]').value==='martial','Discarded an unsaved template on close');
  } finally { window.confirm = confirmTemplate; }
  set(page,'label:use','出招'); set(page,'label:learn','习得');
  page.querySelector('[data-icon=sword]').click();
  set(page,'newName','门派'); set(page,'newId','school'); click(page,'add');
  set(page.querySelector('[data-fid=school]'),'default','演武堂');
  set(page,'newName','段位'); set(page,'newId','rank'); set(page,'newType','number'); click(page,'add');
  const rank = page.querySelector('[data-fid=rank]');
  set(rank,'default',0); set(rank,'condition','school'); set(page.querySelector('[data-fid=rank]'),'equals','演武堂');
  page.querySelector('[data-key=rank] [data-rc=up]').click();
  check(page.querySelector('[data-group=order]').dataset.key === 'rank','Button reorder failed');
  drag(page.querySelector('[data-key=fields]'),page.querySelector('[data-key=description]'));
  check(page.querySelector('[data-group=blocks]').dataset.key === 'fields','Drag failed');
  click(page,'save');
  check(page.querySelector('[data-pick=martial]'),'Saving failed ' + page.querySelector('[data-error]').textContent);
  click(page,'derive'); set(page,'id','combo'); set(page,'name','剑法');
  set(page,'label:use','临时覆盖');
  page.querySelector('[data-inherit="labels:use"]').click();
  check(page.querySelector('[data-field="label:use"]').value === '出招','Restore default failed');
  page.querySelector('[data-field="module:passive"]').click();
  click(page,'save');
  click(page,'store');
  click(page,'create');
  set(editor,'name','回锋剑'); set(editor,'description','练习剑法，专注回锋。');
  input(editor,'[data-ac=template]','heal');
  input(editor,'[data-ac=resource]','qi');
  check(editor.querySelector('[data-field="value:rank"]'),'Conditional field missing');
  set(editor,'value:school','别派');
  check(!editor.querySelector('[data-field="value:rank"]'),'Hidden conditional field still present');
  set(editor,'value:school','演武堂');
  click(editor,'keep'); click(editor,'apply');
  await next();
  const card = op?.pack.cards[0];
  check(op?.pack.templates.length === 2 && op.pack.categories.length === 2,'Lost inheritance or category dependencies');
  check(card.modules.active && card.modules.passive && card.templateId === 'combo','Wrong card modules');
  check(before === JSON.stringify(actor),'Editing template modified the actor');
  const player = openCardStudio({...options,isGm:false});
  check(!player.querySelector('[data-rc=templates]'),'Template controls visible to a player');
  player.close();
  const fresh = openCardStudio(options);
  click(fresh,'templates');
  const reloaded = document.querySelector('.rc-templates[open]');
  click(reloaded,'restore');
  const combo = reloaded.querySelector('[data-pick=combo]');
  check(combo,'No saved template after reload ' + reloaded.querySelector('[data-error]').textContent);
  combo.click();
  check(reloaded.querySelector('[data-view]').textContent.includes('出招'),'Inherited action name missing');
  reloaded.querySelector('[data-section=appearance]').open = true;
  await next();
  fits(reloaded);
  return {categories:op.pack.categories.length,templates:op.pack.templates.length,drag:true,restore:true,resources:3};
};

async function verifyCardDirectory(actor) {
  const pack = ruleset.actor.cardLibrary.parse(sample);
  const directory = {...pack,cards:pack.cards.map(({id,name,templateId,category})=>({id,name,templateId,category}))};
  const base = {ruleset:ruleset.id,rulesetVersion:ruleset.version};
  const entry = {source:'compendium',visibility:'players',stamp:'old'};
  const requests = [];
  let resume, pending, holdRefresh = false, sessionId = 'first', userId = 'gm', worldId = 'demo';
  const events = new EventTarget();
  const api = {ruleset,on(name,fn) {
    events.addEventListener(name,fn);
    return () => events.removeEventListener(name,fn);
  },multiplayer:{getStatus:()=>({connected:true,session:{role:'gm',id:sessionId,userId}}),
    async fetchRuleCards(body,params,signal) {
      check(!body && params,'Directory browser requested full catalogue');
      const query = new URLSearchParams(params), ids = query.getAll('cardId');
      const view = query.get('view');
      requests.push([view,...ids]);
      if (view==='directory' && holdRefresh) await new Promise(resolve=>{resume=resolve;});
      if (view==='directory') return {...base,records:[{...entry,directory:true,pack:directory}]};
      if (view==='search' && query.get('q')==='踏雪') throw Error('模拟正文查询失败');
      if (view==='search' && query.get('q')==='stale') sessionId = 'second';
      if (view==='search') return {...base,matches:[{...entry,packId:pack.packId,ids:['snow']}]};
      check(view==='detail' && query.get('stamp')==='old','Missing revision guard');
      if (ids[0]==='wind') {
        pending = signal;
        await new Promise(resolve=>{resume=resolve;});
      }
      const cards = pack.cards.filter(card=>!ids.length || ids.includes(card.id));
      return {...base,record:{...entry,pack:{...pack,cards}}};
    },
  }};
  registerRuntimeStateReader(api,()=>({preferences:{worldV2:{id:worldId,actors:[actor]}}}));
  const nav = await openRuleCardBrowser({api,documentNode:document,gm:()=>true,target:()=>({actor})});
  check(sameData(requests,[['directory']]) && !nav.querySelector('.rc-face'),'Details prefetched on open');
  const row = id=>nav.querySelector('[data-row="'+id+'"]').click();
  row(0);row(1);
  check(pending?.aborted,'Old detail read was retained');
  resume();
  await next();
  check(nav.querySelector('[data-detail]').textContent.includes(pack.cards[1].description),'Stale detail replaced the active choice');
  input(nav,'[data-query]','踏雪');
  const warning = nav.querySelector('[data-search-error]'), timeout = performance.now()+3000;
  while (warning.hidden && performance.now()<timeout) await next();
  check(!warning.hidden && nav.querySelector('[data-row]') && nav.querySelector('[data-rc=all]').disabled,
    'Partial body search results were selectable as a complete batch');
  input(nav,'[data-query]','积雪');
  const until = performance.now()+3000;
  while (!nav.querySelector('[data-row]') && performance.now()<until) await next();
  check(nav.querySelector('[data-row]')?.textContent.includes('踏雪无痕') && requests.at(-1)[0]==='search','Missing full-text hit');
  check(warning.hidden && !nav.querySelector('[data-rc=all]').disabled,'Failed search prevented a later successful batch');
  nav.querySelector('[data-pick]').click();
  click(nav,'learn');await next();
  check(sameData(requests.at(-1),['detail','snow']) && popup().textContent.includes('新增 1'),'Selection fetched a whole pack');
  click(popup(),'back');
  row(0);await next();
  click(nav,'revise');await next();
  check(sameData(requests.at(-1),['detail']) && popup().querySelectorAll('[data-index]').length===6,'Partial editor draft');
  popup().close();
  holdRefresh = true;
  click(nav,'reload');
  check(nav.querySelector('.rc-layout').inert,'Previous catalogue remained active while refreshing');
  click(nav,'learn');
  check(requests.at(-1)[0]==='directory','A selection replaced the refresh controller');
  holdRefresh = false;
  resume();await next();
  check(!nav.querySelector('.rc-layout').inert,'Refreshed catalogue remained unavailable');
  input(nav,'[data-query]','');
  row(0);
  nav.close();
  await next();
  check(pending.aborted,'Closing the catalogue kept an active request');
  resume();
  const stale = await openRuleCardBrowser({api,documentNode:document,gm:()=>true,target:()=>({actor})});
  input(stale,'[data-query]','stale');
  const deadline = performance.now()+3000;
  while (stale.open && performance.now()<deadline) await next();
  check(!stale.open,'Stale search result survived a session change');
  const preview = await openRuleCardBrowser({api,documentNode:document,gm:()=>true,target:()=>({actor}),input:pack});
  click(preview,'learn');
  const review = popup();
  check(review!==preview && review.open,'Missing card preview');
  events.dispatchEvent(new Event('state:import'));
  check(preview.open && review.open,'Refreshing the same world closed the card preview');
  userId = 'other';
  events.dispatchEvent(new Event('multiplayer:capabilities'));
  check(!preview.open && !review.open,'Prior user retained a review dialog');
  const studio = openCardStudio({api,documentNode:document,ruleset,actor,isGm:true,pack});
  click(studio,'json');
  const edited = JSON.parse(popup().querySelector('textarea').value);
  edited.cards[0].description = '只更新所选卡片的描述';
  input(popup(),'textarea',JSON.stringify(edited));
  click(popup(),'load');await next();
  check(studio.querySelectorAll('[data-index]').length===pack.cards.length &&
    studio.querySelector('[data-field=description]').value===edited.cards[0].description,'Single-card JSON edit replaced the rest of the pack');
  click(studio,'json');
  const json = popup();
  check(json!==studio && json.open,'Missing card JSON');
  worldId = 'other';
  events.dispatchEvent(new Event('state:import'));
  check(!studio.open && !json.open,'Private draft survived a world change');
}

window.runCatalogueChecks = async () => {
  for (const node of document.querySelectorAll('dialog')) node.close();
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'练习者'});
  actor.system.runtime.customResources.push({id:'qi',name:'气',max:6,current:3});
  const before = JSON.stringify(actor);
  await verifyCardDirectory(actor);
  let packs = [];
  const api = {ruleset,multiplayer:{ getStatus:() => ({connected:true,session:{role:'gm'}}),
    fetchRuleCards:async input => {
      if (input) {
        packs.push({ ...structuredClone(input),source:'compendium' });
        return {ok:true,changed:true,imported:input.pack.cards.length};
      }
      return {ruleset:'pf1e',rulesetVersion:ruleset.version,records:packs};
    },
  }};
  const slowCopy = ()=>{throw Error('Unexpected full state copy while filtering');};
  registerRuntimeStateReader(api,()=>({preferences:{worldV2:{id:'demo',actors:[actor]}}}));
  api.multiplayer.getConnectionState = api.multiplayer.getStatus;
  api.multiplayer.getStatus = api.getState = slowCopy;
  api.world = {get:slowCopy};
  const nav = await openRuleCardBrowser({api,documentNode:document,gm:()=>true,target:()=>({actor}),input:JSON.stringify(sample)});
  check(nav.querySelectorAll('[data-row]').length === 6,'File preview missing');
  const old = window.confirm;
  try {
    window.confirm = () => true;
    click(nav,'install'); await next();
    const review = document.querySelector('.rc-review');
    check(review?.textContent.includes('新增 6') && packs.length===0,'Preview installed before confirmation');
    fits(review);
    click(review,'confirm'); await next();
  } finally { window.confirm = old; }
  check(packs.length === 1 && packs[0].visibility === 'gm','Default private installation failed');
  const dir = name => [...nav.querySelectorAll('[data-dir]')].find(e=>e.textContent.includes(name)).click();
  dir('身法');
  check(nav.querySelectorAll('[data-row]').length === 2,'Missing category');
  click(nav,'kind');dir('检定');
  check(nav.querySelectorAll('[data-row]').length === 1,'Incorrect functional view');
  nav.querySelector('[data-pick]').click();
  click(nav,'source');
  input(nav,'[data-query]','积雪');
  check(nav.querySelector('[data-detail]').textContent.includes('隐匿'),'Search by description');
  click(nav,'all');
  check(nav.querySelector('[data-selection]').textContent.includes('已选 1 张'),'Duplicate selection');
  input(nav,'[data-query]','');
  set(nav,'mode','manual');
  check(nav.querySelectorAll('[data-row]').length === 1,'Manual filter');
  set(nav,'mode','');
  nav.querySelector('[data-row]').click();
  check(before === JSON.stringify(actor),'Catalogue interaction modified actor');
  await next();
  fits(nav);
  return {install:true,source:true,filters:true,directory:true};
};


const popup = () => [...document.querySelectorAll('dialog[open]')].at(-1);
const closeAll = () => { for (const node of document.querySelectorAll('dialog')) node.close(); };
window.runLegacyChecks = async () => {
  closeAll();
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'练习者'});
  const service = ruleset.actor.ruleCards;
  const library = ruleset.actor.cardLibrary;
  const apply = op => {
    const result = ruleset.actor.applyRuntimeOperation(actor,op);
    check(result.changed,result.message || 'Rejected a valid card');
    return true;
  };
  const options = {actor,service,documentNode:document,onPack:apply,
    onSave:(card,cardId,expectedCard)=>apply({type:'ruleCard.upsert',card,cardId,expectedCard})};
  const active = oldPack.cards.find(c=>c.id==='rc-guard');
  apply(library.preview(actor,{...oldPack,cards:[active]}).operation);
  const a = openRuleCardDialog({...options,activeCard:service.pack.active.fromAction(actor.system.actions[0])});
  fits(a);
  input(a,'[data-ac="name"]','护佑修改');
  click(a,'save'); await next();
  check(actor.system.actions[0].name === '护佑修改' && actor.system.actions[0].id === 'rc-guard','Lost legacy action identity');
  let commits = 0, resume;
  const studio = openCardStudio({actor,documentNode:document,ruleset,onPack:async op=>{
    commits++;
    await new Promise(resolve=>{resume=resolve;});
    return apply(op);
  }});
  click(studio,'json');
  const json = popup();
  input(json,'textarea',JSON.stringify(oldPassive));
  click(json,'load'); await next();
  const legacy = popup();
  check(legacy.textContent.includes('沉着出手'),'v1 import preview missing');
  fits(legacy);
  legacy.querySelector('[data-legacy]').click();
  check(legacy.querySelector('[data-rc=confirm]').disabled,'Empty batch allowed');
  legacy.querySelector('[data-legacy]').click();
  click(legacy,'confirm');
  check(legacy.querySelector('[data-legacy]').disabled,'Legacy selection could change during submission');
  legacy.querySelector('[data-legacy]').click();
  legacy.querySelector('[data-rc=confirm]').click();
  check(commits===1,'Legacy submission was sent more than once');
  resume();await next();
  const feature = actor.system.features[0];
  const p = openRuleCardDialog({...options,feature});
  set(p,'name','沉着修改');
  set(p,'when','pointBlank');
  set(p,'distance',40);
  fits(p);
  click(p,'json');
  const output = JSON.parse(popup().querySelector('textarea').value);
  check(output.cards[0].when==='pointBlank' && output.cards[0].name==='沉着修改','v2 re-export invalid');
  click(popup(),'load');await next();
  click(p,'save');await next();
  check(actor.system.features[0].id===feature.id && actor.system.features[0].name==='沉着修改','Passive edit failed');
  const grant = openCardStudio({actor,documentNode:document,ruleset,startTemplate:'passive',onPack:apply});
  set(grant,'name','旧法护身');
  set(grant,'source','feat');
  click(grant,'grant');
  check(grant.querySelector('[data-field=templateId]').value==='active','Grant conversion failed');
  click(grant,'keep');
  check(grant.querySelectorAll('[data-index]').length===2,'Grant lost source');
  fits(grant);
  return {legacyEdit:true,grant:true,json:true};
};

window.runTransferChecks = async () => {
  closeAll();
  const library = ruleset.actor.cardLibrary;
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'练习者'});
  actor.system.runtime.customResources.push({id:'qi',name:'气',max:6,current:3});
  const before = JSON.stringify(actor);
  const world = {id:'one',name:'第一世界',ruleset:{id:ruleset.id,version:ruleset.version},activeSceneId:'scene',actors:[actor],settings:{playerSheetEditMode:'approval'}};
  let role = 'gm', connected = true;
  const requests = [];
  const api = {ruleset,world:{get:()=>world,performOperations:async ops=>{
    for (const op of ops) {
      check(role==='gm','Player bypassed edit request');
      if (op.type === 'actor.runtime.perform') check(library.apply(actor,op.payload.operation).changed,'Actor edit failed');
      else editWorldPacks(world,op.payload,ruleset,op.type==='world.ruleCard.remove');
    }
  }},multiplayer:{
    getStatus:()=>({connected,session:{role,defaultActorId:'actor'}}),
    fetchRuleCards:async()=>({ruleset:'pf1e',rulesetVersion:ruleset.version,records:[]}),
    requestActorEdit:async request=>{
      requests.push(request);
      if (world.settings.playerSheetEditMode==='direct') {
        for (const op of request.patch.operations) check(library.apply(actor,op).changed,'Apply direct edit failed');
      }
    },
  }};
  const browse = input=>openRuleCardBrowser({api,documentNode:document,gm:()=>role==='gm',target:()=>({actor,actorId:actor.id}),input});
  const nav = await browse({...sample,cards:sample.cards.slice(0,1)});
  const input = nav.querySelector('[data-load]');
  check(input.multiple,'Cannot select volumes');
  const files = new DataTransfer();
  for (const [i,cards] of [sample.cards.slice(0,3),sample.cards.slice(3)].entries()) {
    files.items.add(new File([JSON.stringify({...sample,cards})],'part-'+i+'.json',{type:'application/json'}));
  }
  const secondSelection = new DataTransfer();
  for (const file of files.files) secondSelection.items.add(file);
  input.files = files.files;
  await input.onchange({target:input});
  check(nav.querySelector('[data-plan]').textContent.includes('共 6 张'),'Multiple files were not assembled');
  const assembled = openCardStudio({documentNode:document,ruleset,actor,isGm:true});
  const read = assembled.querySelector('[data-open-file]');
  check(read.multiple,'Editor cannot load multiple files');
  read.files = secondSelection.files;
  check(read.files.length===2,'Missing files');
  await read.onchange({target:read});
  check(assembled.querySelectorAll('[data-index]').length===6,'Incomplete editor draft after import '+assembled.querySelector('[data-error]')?.textContent);
  const volumes = new DataTransfer();
  for (let i=0;i<2;i++) {
    const cards = Array.from({length:4},(_,j)=>({id:'note'+i+j,name:'故事',templateId:'text',description:'长'.repeat(46000)}));
    volumes.items.add(new File([JSON.stringify({...sample,cards})],i+'.json',{type:'application/json'}));
  }
  read.files = volumes.files;
  await read.onchange({target:read});
  check(assembled.querySelectorAll('[data-index]').length===8,'Large source missing');
  set(assembled,'name','新故事');
  click(assembled,'export');
  const downloads = popup();
  check(downloads.querySelectorAll('[data-part-index]').length===2,'Missing split download dialog');
  downloads.querySelector('[data-close]').click();
  const previous = window.confirm;
  try {
    let warned;
    window.confirm = () => {warned=true;return false;};
    assembled.querySelector('[data-rc-close]').click();
    check(warned && assembled.open,'Unfinished file export marked the workspace saved');
  } finally { window.confirm = previous; }
  assembled.close();
  click(nav,'share');
  check(!world.ruleCardPacks,'Wrote shared cards before approval');
  click(popup(),'back');
  check(!world.ruleCardPacks,'Cancellation mutated world');
  click(nav,'share');
  click(popup(),'confirm'); await next();
  check(world.ruleCardPacks?.[0].cards.length===6,'Missing world cards ' + popup()?.querySelector('[data-error]')?.textContent);
  check(before===JSON.stringify(actor),'Publishing modified actor');
  click(nav,'studio'); await next();
  const edit = popup();
  set(edit,'name','草稿');
  set(edit,'description','从预览返回应保留');
  click(edit,'preview'); await next();
  check(!edit.open && nav.querySelector('[data-detail]').textContent.includes('从预览返回应保留'),'Draft was lost on preview');
  click(nav,'cancel');
  click(nav,'resume'); await next();
  check(popup().querySelector('[data-field=description]').value==='从预览返回应保留','Draft was lost on cancellation');
  popup().close();
  const partial = structuredClone(sample);
  partial.revision='2';
  partial.cards.length=1;
  const replacing = await browse(partial);
  click(replacing,'share');
  const old = window.confirm;
  try {
    let warning;
    window.confirm = text => {warning = text;return false;};
    click(popup(),'confirm');await next();
    check(warning?.includes('5 张') && world.ruleCardPacks[0].cards.length===6,'Replacement lost old cards without confirmation');
  } finally { window.confirm = old; }
  popup().close();
  replacing.close();
  nav.close();
  role = 'player';
  let staged;
  const secondActor = {...actor,id:'second'};
  let access = 'owner';
  api.multiplayer.getActorAccessLevel = () => access;
  const secondary = await openRuleCardBrowser({api,documentNode:document,gm:()=>false,
    target:()=>({actor:secondActor,actorId:secondActor.id}),input:sample,stage:ops=>{staged=ops;return true;}});
  click(secondary,'learn');
  const pending = popup();
  check(pending.textContent.includes('加入审批草稿'),'Owned secondary PC could not learn cards');
  access = 'observer';
  click(pending,'confirm'); await next();
  check(!requests.length && !staged && !pending.querySelector('[data-error]').hidden,
    'Previous ownership was reused at confirmation');
  pending.close();
  secondary.close();
  const unownedDefault = await browse(sample);
  check(!unownedDefault.querySelector('[data-rc=learn]'),'Default actor bypassed read-only permissions');
  unownedDefault.close();
  delete api.multiplayer.getActorAccessLevel;
  const fromSheet = await openRuleCardBrowser({api,documentNode:document,gm:()=>false,
    target:()=>({actor,actorId:actor.id}),input:sample,stage:ops=>{staged=ops;return true;}});
  click(fromSheet,'learn');
  check(popup().textContent.includes('加入审批草稿'),'Missing draft destination');
  click(popup(),'confirm'); await next();
  check(!requests.length && staged?.[0].pack.cards.length===6 && before===JSON.stringify(actor),'Sheet bypassed the draft');
  fromSheet.close();
  const player = await browse();
  check(!player.querySelector('[data-rc=studio]'),'Player template controls');
  const pick = i=>player.querySelector('[data-pick="'+i+'"]').click();
  pick(0);pick(4);pick(5);
  check(!player.querySelector('[data-rc=install]'),'Player installation controls');
  click(player,'learn');
  const review = popup();
  check(review.textContent.includes('提交 GM 审批') && review.textContent.includes('新增 3'),'Approval preview');
  connected = false;
  click(review,'confirm'); await next();
  check(!requests.length && review.querySelector('[data-error]').textContent.includes('连接'),'Disconnected role escalation');
  connected = true;
  world.settings.playerSheetEditMode='direct';
  click(review,'confirm'); await next();
  check(!requests.length && review.querySelector('[data-error]').textContent.includes('审批模式'),'Pending review turned into a direct edit');
  world.settings.playerSheetEditMode='approval';
  click(review,'confirm'); await next();
  check(requests[0].patch.operations[0].pack.cards.length===3,'Unselected cards requested');
  check(before===JSON.stringify(actor),'Pending request changed actor');
  world.settings.playerSheetEditMode='direct';
  click(player,'all');click(player,'learn');click(popup(),'confirm');await next();
  check(actor.system.cardLibrary[0].instances.length===6 && actor.system.features.length===3,'Direct learning missing cards');
  check(actor.system.runtime.customResources[0].current===3,'Direct import spent resources');
  click(player,'all');click(player,'learn');
  check(popup().textContent.includes('跳过 6') && popup().querySelector('[data-rc=confirm]').disabled,'Duplicate batch');
  closeAll();
  const newer = structuredClone(sample);
  newer.revision='2';
  newer.cards[0].description='练习更新的效果，原有资源保留。';
  const upgrade = await browse(newer);
  click(upgrade,'learn');
  const diff = popup();
  diff.querySelector('summary').click();await next();
  check(diff.querySelector('.rc-comparison').textContent.includes(sample.cards[0].description),'Previous text missing');
  check(diff.querySelector('.rc-comparison').textContent.includes(newer.cards[0].description),'Replacement text missing');
  fits(diff);
  return {sharing:true,approval:true,direct:true,update:true};
};

window.runExtensionChecks = async () => {
  closeAll();
  const library = ruleset.actor.cardLibrary;
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'练习者'});
  const before = JSON.stringify(actor);
  const base = {kind:'rule-card-extension',version:1,ruleset:ruleset.id,rulesetVersion:ruleset.version,
    packId:'harbour',revision:'1',title:'港口',skills:[{id:'map',name:'引航',description:'观察港口。'}]};
  const guide = {...base,packId:'pilot',title:'领航',dependencies:[{packId:'harbour',revision:'1'}],
    categories:[{id:'region',name:'海域',children:[{id:'night',name:'夜晚',skills:[
      {id:'light',name:'引航',description:'观察灯塔。'},
    ]}]}],skills:[{id:'map',name:'引航',description:'读取海图。'}]};
  check(isCardSource('\uFEFF'+JSON.stringify(guide)) && isCardSource(JSON.stringify(sample)) &&
    !isCardSource('{"kind":"compendium-pack"}'),'Compendium routing');
  let saved = new Map();
  // Exercise the actual dialogs and operations. This test store stays in RAM.
  const api = {ruleset,multiplayer:{
    getStatus:()=>({connected:true,session:{role:'gm'}}),
    fetchRuleCards:async request=>{
      if (!request) return {ruleset:ruleset.id,rulesetVersion:ruleset.version,records:[...saved.values()]};
      const next = new Map(saved);
      if (request.remove) next.delete(request.remove);
      else for (const change of request.changes || [request]) {
        const id = change.pack.packId;
        const {pack,visibility} = publication(library,next.get(id),change,'compendium');
        next.set(id,{pack,visibility,source:'compendium'});
      }
      assertCardDependencies({ruleset,records:[...next.values()]});
      saved = next;
      return {ok:true};
    },
  }};
  const world = {id:'one',name:'第一世界',actors:[actor]};
  registerRuntimeStateReader(api,()=>({preferences:{worldV2:world}}));
  const nav = await openRuleCardBrowser({api,documentNode:document,gm:()=>true,target:()=>({actor})});
  const read = async (...items) => {
    const selection = new DataTransfer();
    items.forEach((item,i)=>selection.items.add(new File([JSON.stringify(item)],i+'.json',{type:'application/json'})));
    const target = nav.querySelector('[data-load]');
    target.files = selection.files;
    await target.onchange({target});
    check(!nav.querySelector('[data-error]').textContent,nav.querySelector('[data-error]').textContent);
  };
  const blocked = id => {
    click(nav,'install');
    check(popup().querySelector('[data-rc=confirm]').disabled && popup().querySelector('[data-error]').textContent.includes(id),
      'Unchecked dependency '+id);
    click(popup(),'back');
  };
  await read(guide);
  blocked('harbour');
  let learned = false;
  const direct = openCardStudio({api,actor,ruleset,documentNode:document,pack:guide,
    onPack:()=>{ learned = true; return true; }});
  click(direct,'apply');await next();
  check(!learned && direct.querySelector('[data-error]').textContent.includes('harbour'),'Direct learning bypassed missing pack');
  direct.close();
  await read({...base,resources:['missing-map']});
  blocked('missing-map');
  await read(guide,base,guide);
  check(nav.querySelectorAll('[data-row]').length===3 &&
    nav.querySelector('[data-dirs]').textContent.includes('海域 / 夜晚'),'Batch identity or directory');
  set(nav,'visibility','players');
  click(nav,'install');
  const review = popup();
  for (const label of ['harbour@1','pilot · map','harbour · map','玩家可见','新增 3']) {
    check(review.textContent.includes(label),'Missing preview '+label);
  }
  check(saved.size===0,'Preview persisted files');
  fits(nav);fits(review);
  click(review,'confirm');await next();
  check(saved.size===2 && saved.get('pilot')?.visibility==='players','Joint installation');
  const ready = openCardStudio({api,actor,ruleset,documentNode:document,pack:guide,
    onPack:()=>{ learned = true; return true; }});
  click(ready,'apply');await next();
  check(learned && !ready.open,'Direct learning rejected an installed public dependency');
  await read(guide);
  click(nav,'learn');
  const provider = saved.get('harbour');
  saved.delete('harbour');
  click(popup(),'confirm');await next();
  check(popup().querySelector('[data-error]').textContent.includes('harbour'),'Learning ignored changed providers');
  saved.set('harbour',provider);
  click(popup(),'back');
  click(nav,'cancel');
  click(nav,'all');
  check(nav.querySelector('[data-field=visibility]').value==='players','Published selection defaulted to private');
  await read(guide,{...base,packId:'new-pack'});
  check(!nav.querySelector('[data-field=visibility]').value && nav.querySelector('[data-rc=install]').disabled,
    'Mixed publication batch selected a scope implicitly');
  await read(guide);
  click(nav,'install');
  check(popup().querySelector('[data-rc=confirm]').disabled && popup().textContent.includes('跳过 2'),'Repeated public install');
  click(popup(),'back');
  await read({...base,revision:'2'});
  blocked('harbour');
  await read({...guide,revision:'2'});
  click(nav,'studio');await next();
  const editor = popup();
  check(editor.querySelector('[data-field=requiredExtensions]').value==='harbour@1','Dependency missing from editor');
  set(editor,'requiredExtensions','harbour@1、other@2');
  set(editor,'requiredResources','chart、wave');
  click(editor,'preview');await next();
  check(nav.querySelector('[data-plan]').textContent.includes('other@2') &&
    nav.querySelector('[data-plan]').textContent.includes('chart、wave'),'Edited dependencies lost');
  await read({...guide,revision:'2'});
  click(nav,'install');click(popup(),'confirm');await next();
  check(saved.get('pilot').pack.revision==='2' && saved.get('pilot').visibility==='players','Updated visibility');
  const previous = window.confirm;
  try {
    window.confirm = () => true;
    const withdraw = async name => {
      [...nav.querySelectorAll('[data-dir]')].find(n=>n.textContent.includes(name)).click();
      click(nav,'uninstall');await next();
    };
    await withdraw('港口');
    check(saved.size===2 && nav.querySelector('[data-error]').textContent.includes('pilot'),'Unsafe withdrawal');
    await withdraw('领航');
    await withdraw('港口');
    check(!saved.size && !nav.querySelector('[data-row]'),'Remaining directories after withdrawal');
    world.ruleCardPacks = [library.collection(base)];
    click(nav,'reload');await next();
    await read({...base,revision:'2'});
    click(nav,'share');
    check(!popup().querySelector('[data-rc=confirm]').disabled,'Unexpected sharing conflict');
    const learner = createDefaultActor({ruleset,id:'other',type:'pc',name:'引航员'});
    check(library.apply(learner,library.preview(learner,guide).operation).changed,'Create held dependency');
    world.actors.push(learner);
    click(popup(),'confirm');await next();
    check(popup().querySelector('[data-error]').textContent.includes(learner.name),'New dependency since preview ignored');
    click(popup(),'back');
    click(nav,'cancel');
    await withdraw('港口');
    check(nav.querySelector('[data-error]').textContent.includes(learner.name),'Held dependency withdrawal');
  } finally { window.confirm = previous; }
  check(JSON.stringify(actor)===before,'Catalogue changed actor');
  return {extension:true,batch:true,dependencies:true,withdrawal:true};
};


// Reproduce the walkthrough with editor controls, without opening the sample
// as a document. The driver reads the actual file downloaded by Chrome.
window.runJourneyChecks = async () => {
  closeAll();
  const actor = createDefaultActor({ruleset,id:'actor',type:'pc',name:'习武者'});
  actor.system.runtime.customResources.push({id:'qi',name:'气',max:6,current:6});
  const before = JSON.stringify(actor);
  const standalone = window.innerWidth<500;
  const doc = openCardStudio({documentNode:document,...(!standalone && {actor}),ruleset,isGm:true,startTemplate:'active'});
  for (const key of ['title','packId','revision']) set(doc,key,sample[key]);
  set(doc,'packDescription',sample.description);
  set(doc,'requiredModules',sample.compatibility.modules.join('、'));
  click(doc,'templates');
  const page = popup();
  click(page,'categories');
  const groups = popup();
  for (const row of sample.categories) {
    click(groups,'new');
    for (const key of ['name','id','icon']) set(groups,key,row[key]);
    click(groups,'save');
    check(!groups.querySelector('[data-error]').textContent,'Failed to save category ' + row.id);
  }
  groups.close();
  for (const def of sample.templates) {
    page.querySelector('[data-pick="'+def.extends+'"]').click();
    click(page,'derive');
    for (const key of ['name','id','category']) set(page,key,def[key]);
    for (const [key,text] of Object.entries(def.labels)) set(page,'label:'+key,text);
    page.querySelector('[data-icon="'+def.icon+'"]').click();
    if (def.id === 'martial') {
      set(page,'newName','门派'); set(page,'newId','school'); click(page,'add');
      set(page.querySelector('[data-fid=school]'),'default','演武堂');
      drag(page.querySelector('[data-key=fields]'),page.querySelector('[data-key=description]'));
    } else {
      page.querySelector('[data-field="module:active"]').click();
      for (const key of def.modules) page.querySelector('[data-field="module:'+key+'"]').click();
      if (def.id === 'mind') set(page.querySelector('[data-fid=school]'),'label','传承');
    }
    click(page,'save');
    check(page.querySelector('[data-pick="'+def.id+'"]'),'Template '+def.id+': '+page.querySelector('[data-error]').textContent);
  }
  page.close();
  for (const card of sample.cards) {
    click(doc,'new');
    for (const key of ['templateId','name','id','description','category','icon','summary','source','instructions','requirements']) {
      if (card[key]) set(doc,key,card[key]);
    }
    set(doc,'tags',card.tags.join('、'));
    const { active, passive, check:skill } = card.modules || {};
    if (active) {
      const ac = (k,v) => input(doc,'[data-ac="'+k+'"]',v);
      doc.querySelector('[data-ac-remove=applyStatuses]').click();
      ac('check.bonus',active.check.bonus);
      ac('effects.damage.0.formula',active.effects.damage[0].formula);
      if (active.cost) {
        ac('resource',standalone?'@bind':active.cost.resourceId);
        if (standalone) ac('cost.resourceId',active.cost.resourceId);
        ac('cost.amount',active.cost.amount);
      }
    }
    if (skill) set(doc,'check',skill.ref);
    if (passive) {
      const part = doc.querySelector('[data-function=passive]');
      for (const key of ['source','when']) set(part,key,passive[key]);
      for (const key of ['target','bonusType','value']) set(part,key,passive.changes[0][key]);
    }
    click(doc,'keep');
    check(doc.querySelector('[data-index][aria-pressed=true]')?.textContent===card.name,'Lost '+card.name);
  }
  check(before===JSON.stringify(actor),'Authoring affected actor');
  click(doc,'export');
  await next();
  fits(doc);
  return {created:doc.querySelectorAll('[data-index]').length,standalone};
};

window.verifyJourney = async contents => {
  const library = ruleset.actor.cardLibrary;
  const pack = library.parse(contents);
  check(sameData(pack,sample),'Saved content should exactly reproduce the published sample');
  closeAll();
  const other = openCardStudio({documentNode:document,ruleset,isGm:true});
  const upload = other.querySelector('[data-open-file]');
  const data = new DataTransfer();
  data.items.add(new File([contents],'演武堂.json',{type:'application/json'}));
  upload.files = data.files;
  await upload.onchange({target:upload});
  check(other.querySelectorAll('[data-index]').length === 6,other.querySelector('[data-error]').textContent);
  check(other.querySelector('[data-view]').textContent.includes('演武堂'),'Field missing on second read');
  check(other.querySelector('[data-field=packDescription]').value===sample.description,'Lost pack description');
  set(other,'templateId','active');
  check(other.querySelector('[data-ac="cost.resourceId"]').value==='qi' &&
    other.querySelector('[data-ac="cost.amount"]').value==='2','Retargeting lost original resource cost');
  set(other,'templateId','martial');
  const confirm = window.confirm;
  try {
    let warned = false;
    window.confirm = () => { warned = true; return false; };
    set(other,'templateId','text');
    check(warned && other.querySelector('[data-field=templateId]').value==='martial','Dropped an active module without confirmation');
  } finally { window.confirm = confirm; }
  click(other,'json');
  const card = JSON.parse(popup().querySelector('textarea').value).cards[0];
  check(sameData(card,sample.cards[0]),'Restoring a template changed the card');
  popup().close();
  other.querySelector('[data-index="4"]').click();
  check(other.querySelector('[data-view]').textContent.includes('踏雪无痕'),'Combination failed to reload');
  await next();
  fits(other);
  return true;
};


window.runPortableChecks = async () => {
  closeAll();
  const library = createCardLibrary({ruleset:'fixture'});
  const fixture = {id:'fixture',actor:{cardLibrary:library}};
  const actor = {name:'测试角色',system:{}};
  const studio = openCardStudio({ruleset:fixture,documentNode:document,actor,isGm:true,startTemplate:'active',
    onPack:op => library.apply(actor,op).changed});
  const select = studio.querySelector('[data-field=templateId]');
  check(select.value==='text' && select.options.length===2,'Unexpected inherited execution module');
  click(studio,'templates');
  const editor = popup();
  check(!editor.querySelector('[data-pick=active], [data-pick=passive], [data-field^="module:"]'),'PF1e mechanics leaked');
  click(editor,'derive');
  set(editor,'name','见闻卡');
  set(editor,'id','lore');
  click(editor,'save');
  click(editor,'create');
  set(studio,'name','夜航');
  set(studio,'description','在本地记下航海见闻。');
  click(studio,'apply');
  await next();
  check(!studio.open && Object.keys(actor.system).join()==='cardLibrary','Unexpected character mutation');
  const instanceId=actor.system.cardLibrary[0].instances[0].id;
  const detail=openCardDetail(document,{ruleset:fixture,actor,instanceId});
  check(detail.textContent.includes('见闻卡') && detail.textContent.includes('在本地记下航海见闻。'),'Portable text card');
  check(!detail.querySelector('.rc-face button'),'Unexpected activation control');
  fits(detail);
  return {textOnly:true};
};
