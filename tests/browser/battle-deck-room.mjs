import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createActorFromRulesetImport, createDefaultActor } from '../../src/actor/model.js';
import { infiniteHorrorRuleset as horror } from '../../src/rulesets/infinite-horror/index.js';
import { pf1eRuleset } from '../../src/rulesets/pf1e/index.js';
import { cardCharacters, withCardWorlds } from '../helpers/card-worlds.js';
import { attackStep, checkAttackRoom } from './attack-room.mjs';
import { editHealthAction, checkSavedHealthAction } from './health-journey.mjs';
import { checkInterfaceJourney, interfaceStep, mirrorSpell } from './interface-journey.mjs';

function participants(sceneId, infinite) {
  const people = cardCharacters(sceneId);
  if (infinite) {
    const hero = createActorFromRulesetImport({
      formName:'常态', resources:{hp:12,stamina:14,willpower:7},
      checks:{skills:[
        {id:'athletics',name:'运动',category:'生理',level:4,bonus:1,checkValue:5},
        {id:'investigation',name:'调查',category:'心智',level:2,bonus:1,checkValue:3},
      ]},
    },{id:'hero',name:'习武者',ruleset:horror});
    const base = hero.system.forms[0];
    base.resourceBases.focus = {id:'focus',name:'聚力',baseMax:2};
    const boost = structuredClone(base);
    boost.id = 'boost';
    boost.name = '基因锁';
    boost.healthBase.baseMax = 18;
    boost.resourceBases.stamina.baseMax = 16;
    delete boost.resourceBases.focus;
    hero.system.forms.push(boost);
    hero.system.runtime.customResources = ['sun','moon','earth','water'].map((id,i)=>({
      id,name:['烈阳','月华','大地','潮汐'][i],current:1,max:2,showInHud:true,
    }));
    hero.system.actions = structuredClone(horror.actions.presets);
    people[0].payload.actor = hero;
    people[1].payload.actor = createDefaultActor({id:'dummy',name:'木人',type:'monster',ruleset:horror});
  } else {
    const enemy = createDefaultActor({id:'enemy',name:'敌兵',type:'monster',disposition:'hostile',ruleset:pf1eRuleset});
    // Remain visible after both attacks, even on a critical hit.
    enemy.system.health.max = 200;
    enemy.system.runtime.health.current = 100;
    people.push({type:'actor.upsert',payload:{actor:enemy}},
      {type:'token.create',payload:{sceneId,token:{id:'tok-enemy',actorId:enemy.id,name:enemy.name,
        actorLink:false,x:13,y:3,diameterMeters:1,placement:'map',hidden:false,visibility:{mode:'public',userIds:[]}}}});
    const system = people[0].payload.actor.system;
    system.resources = [{id:'focus',name:'奥能力池',max:2}];
    system.skills = [{id:'climb',name:'攀爬',ability:'str',ranks:1,classSkill:true,misc:0}];
    const pack = name => JSON.parse(readFileSync(new URL('../../packs/pf1e/'+name+'.json',import.meta.url))).items;
    const spells = [...pack('spells'),...pack('spells-extended-crb')];
    const names = '火球术 闪电束 飞行术 加速术 解除魔法 秘法视力 臭云术 火焰箭 闪现术 高等魔化武器 缓慢术 灼热射线'.split(' ');
    system.actions = names.map(name=>spells.find(spell=>spell.name===name));
    const spellbook = system.actions.map(action=>action.id);
    const features = pack('features');
    system.features = features.filter(row=>row.category==='trait' || row.id==='preset-dodge');
    system.features.push({...features.find(row=>row.id==='preset-power-attack'),enabled:true});
    system.inventory = [
      {id:'sword',name:'长剑',category:'weapon',quantity:1,actionId:'pf1e-longsword'},
      {id:'dagger',name:'匕首',category:'weapon',quantity:1,actionId:'pf1e-dagger'},
      ...['bow','reserve'].map((id,i)=>({id,name:i?'备用弓':'猎弓',category:'weapon',quantity:1,
        actionId:'pf1e-longbow',equipped:!i,isPrimary:!i,weapon:{ammoItemId:'arrows-'+id,ammoPerShot:1}})),
      ...['bow','reserve'].map(id=>({id:'arrows-'+id,name:'箭矢',category:'ammo',quantity:3})),
    ];
    system.spellcasting = {sources:[{
      id:'magus',name:'魔战士',classId:'magus',casterLevel:7,progressionLevel:7,spellbook,
      spellSlots:{2:1,3:1},preparedSlots:[{id:'f1',level:3,spellId:spellbook[0]}],
    },{
      id:'sorcerer',name:'术士',classId:'sorcerer',casterLevel:5,progressionLevel:5,
      knownSpellIds:[],spellSlots:{2:1},
    }]};
  }
  people[0].payload.actor.system.runtime.resources.focus = {current:1,maxOverride:null,policy:'preserve'};
  return people;
}

// Serialized by the Chrome driver. All mutations go through the shipping UI.
async function exercise({login,infinite},attack,journey) {
  const query = selector=>document.querySelector(selector);
  const all = selector=>[...document.querySelectorAll(selector)];
  const check = (value,label)=>{ if (!value) throw Error('HUD '+label); };
  let rejection;
  async function wait(read,label) {
    const end = performance.now()+6000;
    do {
      if (rejection) throw Error('HUD '+label+' failed: '+rejection);
      const result = read();
      if (result) return result;
      await new Promise(resolve=>setTimeout(resolve,30));
    } while (performance.now()<end);
    throw Error('HUD waiting for '+label+' '+(query('.bd-error')?.innerText || query('.bd-shell')?.innerText || ''));
  }
  const click = async selector=>(await wait(()=>query(selector+':not(:disabled)'),selector)).click();
  const input = (selector,value)=>{
    const el = query('dialog.bd-editor[open] '+selector);
    el.value = value;
    el.dispatchEvent(new Event('input',{bubbles:true}));
  };
  async function finish(save) {
    await click('dialog.bd-editor[open] '+(save?'[data-bd-save]':'[data-bd-cancel]'));
    await wait(()=>!query('dialog.bd-editor'),'editor dismissed');
  }
  function drag(source,target,fromLibrary=false) {
    const a = query(source), b = query(target);
    check(a && b,'drag endpoints '+source+' and '+target);
    const transfer = new DataTransfer();
    const send = (el,type)=>el.dispatchEvent(new DragEvent(type,{dataTransfer:transfer,bubbles:true,cancelable:true}));
    send(a,'dragstart');
    if (fromLibrary) {
      const {x,y,width,height} = b.getBoundingClientRect();
      check(b.contains(document.elementFromPoint(x+width/2,y+height/2)),'library covered shortcut');
    }
    send(b,'dragover');
    send(b,'drop');
    send(a,'dragend');
  }

  const api = await wait(()=>query('#app')?.rpgMapApp?.multiplayer && query('#app').rpgMapApp,'application');
  await api.multiplayer.connect(login);
  await wait(()=>api.multiplayer.getStatus().connected && api.tokens.get('tok-hero'),'login');
  check(api.multiplayer.getStatus().session.role===login.requestedRole,'wrong role');
  api.on('world:operation-result',event=>{
    if (!event.detail.ok) rejection = event.detail.error;
  });
  const system = ()=>api.world.get().actors.find(actor=>actor.id==='hero').system;
  const initial = JSON.stringify(system());
  const slot = i=>'[data-bd-custom="'+i+'"]';
  const active = i=>system().hudSlots?.[i];
  api.selection.replace(['tok-hero']);
  await wait(()=>query(slot(3)),'shortcut bar');
  if (login.requestedRole==='player') {
    const enemy = await wait(()=>api.tokens.get('tok-enemy'),'visible hostile token');
    check(enemy.audienceRestricted && enemy.audienceVisibility==='precise','expected precise public enemy');
    check(enemy.publicHealthBand==='重伤' && !('visibleHealth' in enemy),'wrong public injury or leaked HP');
    // Separate the portraits so stacked tokens cannot mask a leaked bar.
    api.map.setView([api.mapPackage.height-enemy.y,enemy.x],4,{animate:false});
    const badgeSelector = '.rpg-token-v2:not(.crowded) [data-token-id="tok-enemy"] .rpg-token-v2-health-badge';
    await wait(()=>query(badgeSelector) && query('.rpgmap-token-healthbar-value'),'injury and own health bar');
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const badge = query(badgeSelector);
    check(badge?.innerText.trim()==='重伤' && badge.checkVisibility({visibilityProperty:true,opacityProperty:true}),
      'missing or unreadable enemy injury badge');
    const bars = all('.rpgmap-token-healthbar');
    check(!api.renderer.hasTokenDetails(enemy.id,{health:true}) && bars.length===1 &&
      bars[0].innerText.trim()===system().runtime.health.current+'/'+system().health.max,'only the hero may show numeric HP');
  }
  check(all('.bd-tabs [data-hud-tab]').map(el=>el.dataset.hudTab).join()==='attack,passive,spells,special','builtin tabs');
  check(all('.bd-custom[data-empty=true]').length===4,'expected four empty custom slots');

  check(query('[data-hud-tab=spells]').textContent.trim()===(infinite?'能力':'法术'),'rule-specific tab');
  const spell = infinite?'action:ih-explosive-burst':'action:chm-spell-火球术';
  await click('[data-hud-tab=spells]');
  if (infinite) {
    check(!query('[data-bd-filter],[data-bd-source]'),'unranked rules displayed spell levels');
    check(['hp','resource:stamina','resource:willpower'].every(id=>query('[data-bd-pool="'+id+'"]')),'missing native pool');
  } else {
    await click('[data-bd-filter="3"]');
    check(query('[data-ref="'+spell+'"]'),'missing fireball');
    await click('[data-hud-page="1"]');
    check(!query('[data-ref="'+spell+'"]') && query('.bd-tile'),'pagination');
    await click('[data-hud-page="-1"]');
  }
  await wait(()=>query('[data-ref="'+spell+'"] img')?.naturalWidth===128,'packaged spell icon');
  if (!infinite) {
    await click('[data-ref="'+spell+'"] .bd-use');
    await wait(()=>api.actions.isAiming(),'cast preview');
    await click('[data-aim-cancel]');
    await wait(()=>!api.actions.isAiming(),'cancel cast');
    await click('[data-hud-tab=passive]');
    await click('[data-bd-filter="专长"]');
    await click('[data-ref="feature:preset-dodge"] .bd-use');
    await click('.rc-book[open] [data-rb=close]');
  }

  await click('[data-bd-settings]');
  await click('[data-bd-bars]');
  const focus = '[data-bar-id="resource:focus"] ';
  await click(focus+'[data-flag=hud]');
  input(focus+'input[type=color]','#de5252');
  await click('[data-add-energy]');
  input('[name=name]','未完成的能量池');
  input('[name=current]',10);
  input('[name=max]',9);
  await click('[data-bd-save]');
  await wait(()=>query('.bd-error')?.textContent.includes('上限'),'reject overflowing energy pool');
  await finish(false);
  check(JSON.stringify(system())===initial,'opening or cancelling modified the actor');
  await click('[data-hud-portrait]');
  await click('[data-journal-bars]');
  await wait(()=>query(focus+'[data-flag=hud]'),'bar editor');
  check(query(focus+'[data-flag=hud]').checked,'cancelled choices leaked into editor');
  input(focus+'input[type=color]','#19cdab');
  if (infinite) {
    await click(focus+'[data-shift="-1"]');
    await click('[data-bar-id="resource:sun"] [data-flag=hud]');
    await click('[data-bar-id="resource:moon"] [data-flag=sheet]');
  } else {
    await click('[data-bar-id="slot:magus:3"] [data-flag=hud]');
  }
  await click('[data-add-energy]');
  input('[name=name]','内力');
  input('[name=max]',9);
  input('[name=current]',5);
  input('[name=color]','#bb66cc');
  await finish(true);
  const pool = await wait(()=>system().runtime.customResources.find(row=>row.name==='内力'),'saved pool');
  const meter = '[data-meter-id="resource:'+pool.id+'"]';
  const hosts = ['.jr-banner ','.bd-pools '];
  for (const selector of hosts) {
    const bar = await wait(()=>query(selector+meter),'linked '+selector);
    check(bar.title.includes('5 / 9') && bar.style.getPropertyValue('--bar')==='#bb66cc','stale meter');
  }
  function checkMeters() {
    for (const host of hosts) {
      const sheet = host==='.jr-banner ';
      const ids = all(host+'[data-meter-id]').map(el=>el.dataset.meterId);
      check(ids[0]==='hp','health was displaced on '+host);
      check(query(host+'[data-meter-id="resource:focus"]')?.style.getPropertyValue('--bar')==='#19cdab','native color on '+host);
      if (infinite) {
        check(ids.slice(1,4).join()==='resource:stamina,resource:focus,resource:willpower','native order on '+host);
        check(ids.includes('resource:sun')===sheet && ids.includes('resource:moon')!==sheet,'independent visibility on '+host);
        const viewport = query(host+(sheet?'.jr-meters':'.bd-resources'));
        check(viewport.children.length>=6 && viewport.clientHeight>0,'multi-pool layout on '+host);
        viewport.scrollTop = viewport.scrollHeight;
        const rect = query(host+meter).getBoundingClientRect();
        const bounds = viewport.getBoundingClientRect();
        check(rect.height>0 && rect.top>=bounds.top-1 && rect.bottom<=bounds.bottom+1,'last pool clipped on '+host);
        viewport.scrollTop = 0;
      } else {
        check(ids.includes('slot:magus:3')!==sheet && !ids.includes('slot:magus:2'),'spell slot visibility on '+host);
        if (!sheet) check(!query('[data-bd-pool="slot:magus:3"] [data-bd-step]'),'editable spell slot');
      }
    }
  }
  checkMeters();
  await click('.entity-sheet [data-sheet-action=close]');

  const beforeTrial = JSON.stringify(system());
  await click(slot(2));
  await click('[data-bd-type=check]');
  input('[data-slot-name]','常用检定');
  await click('[data-expression]');
  input('[data-script]',infinite?'资源("内力") >= 5 ? 检定("运动") : 检定("调查")':'资源("内力") >= 5 ? 检定("攀爬") : 检定("察觉")');
  await click('[data-test-script]');
  const preview = query('[data-bd-preview]').textContent;
  check(preview.includes('未掷骰') && preview.includes(infinite?'5d10':'1d20'),'trial formula '+preview);
  await click('[data-expression]');
  check(query('[data-prop=id]').value==='resource:'+pool.id,'expression did not round trip');
  check(JSON.stringify(system())===beforeTrial,'trial modified actor');
  await finish(true);
  await wait(()=>active(2)?.type==='check','condition persisted');

  await click(slot(0));
  await click('[data-bd-type=group]');
  input('[data-slot-name]','战术');
  for (const id of ['primary',spell,'script:2']) await click('[data-pick="'+id+'"]');
  await finish(true);
  await click(slot(0));
  drag('[data-ref="'+spell+'"] .bd-use','[data-ref="primary"]');
  await wait(()=>active(0)?.refs[0]===spell,'group order');
  if (infinite) {
    // Switch straight back and act while the map may still be confirming
    // its vision source. A resource click must survive background Fog updates.
    api.selection.replace(['tok-dummy']);
    await wait(()=>all('.bd-custom[data-empty=true]').length===4,'shortcut isolation');
    api.selection.replace(['tok-hero']);
    await wait(()=>query(slot(0))?.textContent.includes('战术'),'restored shortcuts');
    check(query('.bd-pools '+meter)?.title.includes('5 / 9'),'resource after switching back');
  } else {
    await click('[data-compendium-browser-tool]');
    await click('[data-cb-folder=skills]');
    await wait(()=>query('[data-cb-item-id=climb]'),'skill directory');
    drag('[data-cb-item-id=disableDevice]',slot(3),true);
    check(query('[data-cb-status]').textContent.includes('先在角色卡'),'unlearned skill accepted');
    drag('[data-cb-item-id=climb]',slot(1),true);
    await wait(()=>active(1)?.refs[0]==='skill:climb','held skill reference');
    await click('[data-cb-close]');
  }
  check(!active(3),'unexpected shortcut granted');
  const rolls = ()=>api.getState().preferences.chatSystem?.messages.filter(m=>m.data?.kind==='dice-roll') || [];
  check(!rolls().length,'preview rolled dice');
  await click(slot(2));
  await wait(()=>rolls().length===1,'first check');
  await click('[data-bd-pool="resource:'+pool.id+'"] [data-bd-step="-1"]');
  await wait(()=>query('.bd-pools '+meter)?.title.includes('4 / 9'),'decrement');
  await click('[data-hud-portrait]');
  await wait(()=>query('.jr-banner '+meter)?.title.includes('4 / 9'),'sheet after decrement');
  await click('.entity-sheet [data-sheet-action=close]');
  await click(slot(2));
  await wait(()=>rolls().length===2,'second check');
  // Queue both clicks before the first server acknowledgement can disable the button.
  const step = '[data-bd-pool="resource:focus"] [data-bd-step="'+(infinite?-1:1)+'"]';
  const button = await wait(()=>query(step+':enabled'),'native resource step');
  button.click();
  button.click();
  await wait(()=>query(step)?.disabled && !api.multiplayer.getStatus().pendingOperationCount,'bounded native step');
  const remaining = system().runtime.resources.focus.current;
  check(remaining===(infinite?0:2),'repeat click took '+login.requestedRole+' pool to '+remaining+' / 2');
  if (infinite) {
    await click('[data-hud-tab=special]');
    await click('[data-bd-filter="形态"]');
    await click('[data-ref="form:boost"] .bd-use');
    await wait(()=>query('.bd-pools [data-meter-id=hp]')?.title.includes('12 / 18'),'second form health');
    check(!query('.bd-pools [data-meter-id="resource:focus"]') &&
      query('.bd-pools [data-meter-id="resource:stamina"]')?.title.includes('14 / 16'),'second form pools');
  }
  await click('[data-hud-portrait]');
  await wait(()=>query('.jr-banner '+meter),'open sheet during sync');
  if (infinite) {
    await click('[data-journal-bars]');
    const color = '[data-bar-id="resource:stamina"] input[type=color]';
    await wait(()=>query(color),'second form preferences');
    check(!query(focus+'input'),'inactive form leaked into editor');
    input(color,'#bf45a4');
    await finish(true);
    await click('.entity-sheet [data-sheet-action=cycle-form]');
    await wait(()=>hosts.every(host=>
      query(host+'[data-meter-id=hp]')?.title.includes('12 / 12') &&
      query(host+'[data-meter-id="resource:focus"]')?.title.includes('0 / 2') &&
      query(host+'[data-meter-id="resource:stamina"]')?.style.getPropertyValue('--bar')==='#bf45a4'),
      'return to base form on both surfaces');
    checkMeters();
  }
  window.verifyRemotePool = async (current,reconnect)=>{
    if (reconnect) {
      await api.multiplayer.connect(login);
      await wait(()=>api.multiplayer.getStatus().connected && api.tokens.get('tok-hero'),'reconnect');
      check(api.multiplayer.getStatus().session.role===login.requestedRole,'wrong role after reconnect');
      api.selection.replace(['tok-hero']);
      await click('[data-hud-portrait]');
    }
    await wait(()=>hosts.every(host=>query(host+meter)?.title.includes(current+' / 9')),
      'remote energy '+current);
    checkMeters();
    if (!reconnect) {
      await click('.entity-sheet [data-sheet-action=close]');
      api.multiplayer.disconnect();
      await wait(()=>!api.multiplayer.getStatus().connected,'disconnect');
    }
  };
  window.attackStep = step=>attack({step,infinite,api,check,wait,query,click,input,system});
  if (!infinite) window.interfaceStep = (step,spell)=>journey({step,spell,api,check,wait,query,click,system});
  return {spell,id:pool.id};
}

// Each actor lives in its own throwaway world. Verify authoritative dice records
// and then restart the server to check persisted operations, not renderer state.
export async function checkBattleDeckRooms({resources,send,evaluate}) {
  await withCardWorlds(async ({a,activate,request})=>{
    const pf = await activate(a);
    const mapPackage = (await pf.gm.world()).scenes[0].mapPackage;
    const {id} = await request('/api/manage/worlds',{
      name:'能量池',mapPackage,ruleset:{id:horror.id,version:horror.version},
    });
    for (const infinite of [false,true]) {
      const {gm,origin,gmSecret} = infinite ? await activate(id) : pf;
      await gm.apply(...participants((await gm.world()).activeSceneId,infinite));
      const login = infinite ? {name:'主持人',requestedRole:'gm',gmSecret} :
        {name:'剑客',requestedRole:'player',playerKey:await gm.claimCodeFor('hero')};
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
      await send('Page.navigate',{url:origin+'/'});
      let result;
      try {
        assert.equal(await evaluate('location.origin'),origin);
        result = await evaluate('('+exercise.toString()+')('+JSON.stringify({login,infinite})+','+attackStep.toString()+','+interfaceStep.toString()+')');
        const {state} = await gm.snapshot();
        const rolls = state.preferences.chatSystem.messages.filter(m=>m.data?.kind==='dice-roll').map(m=>m.data);
        assert.equal(rolls.length,2,'Only the two requested checks should have rolled');
        assert.ok(rolls.every(r=>r.actorId==='hero' && r.tokenId==='tok-hero' && r.rollKind==='skill'));
        assert.deepEqual(rolls.map(r=>r.roll.expression),infinite?['5d10','3d10']:['1d20+4','1d20']);
        assert.ok(rolls[0].label.includes(infinite?'运动':'攀爬') && rolls[1].label.includes(infinite?'调查':'察觉'));
        // The independent GM socket changes energy first live, then while the browser is offline.
        for (const [amount,current,reconnect] of [[-1,3,false],[1,4,true]]) {
          await gm.apply({type:'actor.runtime.perform',payload:{actorId:'hero',
            operation:{type:'resource.customDelta',resourceId:result.id,amount}}});
          await evaluate('window.verifyRemotePool('+current+','+reconnect+')');
        }
        await checkAttackRoom({gm,send,evaluate,infinite});
        if (!infinite) await checkInterfaceJourney({gm,send,evaluate});
        assert.equal(await evaluate('('+editHealthAction.toString()+')('+infinite+')'),true);
        if (!infinite) {
          const actor = (await gm.world()).actors.find(a=>a.id==='hero');
          const action = actor.system.actions.find(a=>a.id==='health-probe');
          await gm.apply({type:'actor.action.upsert',payload:{actorId:actor.id,action:{...action,name:'主持人修订'}}});
          assert.equal(await evaluate('window.checkStaleActionDraft()'),true);
        }
        if (login.requestedRole==='gm') {
          for (const width of [320,390,560,761]) {
            await send('Emulation.setDeviceMetricsOverride',{width,height:744,deviceScaleFactor:1,mobile:false});
            const inaccessible = await evaluate(`(async()=>{
              await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
              return ['[data-scene-manager-select]','.multiplayer-toolbar','[data-compendium-browser-tool]','[data-inspector-toggle]']
                .filter(selector=>{
                  const item=document.querySelector('.topbar '+selector);
                  if(!item)return true;
                  const {x,y,width,height,right}=item.getBoundingClientRect();
                  return width<20 || x<0 || right>innerWidth || !item.contains(document.elementFromPoint(x+width/2,y+height/2));
                });
            })()`);
            assert.deepEqual(inaccessible,[],'header controls inaccessible at '+width+'px: '+inaccessible);
          }
        }
      } finally {
        await send('Page.navigate',{url:'about:blank'});
      }
      const restored = await activate(infinite?id:a);
      const {system} = (await restored.gm.world()).actors.find(actor=>actor.id==='hero');
      checkSavedHealthAction(system,infinite);
      const group = [result.spell,'primary','script:2'];
      if (!infinite) {
        assert.equal(system.actions.find(a=>a.id==='health-probe').name,'主持人修订');
        group.push('action:'+mirrorSpell.id);
        const source = system.spellcasting.sources.find(s=>s.id==='sorcerer');
        assert.deepEqual(source.knownSpellIds,[mirrorSpell.id]);
        assert.equal(source.spellSlots[2].current,0);
      }
      assert.deepEqual(system.hudSlots[0].refs,group);
      if (!infinite) assert.deepEqual(system.hudSlots[1].refs,['skill:climb']);
      assert.equal(system.hudSlots[2].conditions[0].id,'resource:'+result.id);
      assert.equal(system.hudSlots[3],null);
      assert.equal(system.hudBars.find(row=>row.id==='resource:'+result.id).color,'#bb66cc');
      assert.equal(system.runtime.customResources.find(row=>row.id===result.id).current,4);
      assert.equal(system.runtime.resources.focus.current,infinite?0:2);
      console.log(JSON.stringify({battleHud:infinite?horror.id:'pf1e',role:login.requestedRole,persistence:true,checks:2}));
    }
  },{resources});
}
