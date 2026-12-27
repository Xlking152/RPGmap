import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const spells = JSON.parse(readFileSync(new URL('../../packs/pf1e/spells.json',import.meta.url))).items;
export const mirrorSpell = spells.find(row=>row.id==='chm-spell-镜影术');

// Serialized into the same signed-in browser and campaign as battle-deck-room.
// The spell starts absent from both sources' known spells and all shortcuts.
export async function interfaceStep({step,spell,api,check,wait,query,click,system}) {
  const {id,name,description}=spell;
  const row='[data-cb-item-id="'+id+'"]', shortcut='[data-bd-custom="0"]';
  const sheet='.entity-sheet[data-actor-id="hero"]';
  const learned=()=>system().actions.find(a=>a.id===id);
  const source=key=>system().spellcasting.sources.find(s=>s.id===key);
  const pool=key=>source(key).spellSlots[2].current;
  const held=()=>system().hudSlots[0].refs.includes('action:'+id);
  const report=()=>api.getState().preferences.chatSystem.messages.find(m=>m.data?.action?.id===id);
  const center=async selector=>{
    (await wait(()=>query(selector),selector)).scrollIntoView({block:'nearest'});
    return wait(()=>{
      const el=query(selector);
      if (!el) return;
      const rect=el.getBoundingClientRect();
      const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
      if ((el.closest('.cb-entry') || el).contains(document.elementFromPoint(x,y))) return {x,y};
    },'uncovered '+selector);
  };
  if (step==='sheet' || step==='group') {
    // The combat bar rises above the floating library only during a drag.
    await wait(()=>query('.cb-flight'),'library drag feedback');
    return center(step==='sheet'?sheet:shortcut);
  }
  if (step.startsWith('point:')) return center(step.slice(6));
  if (step==='search') {
    api.selection.replace(['tok-hero']);
    await click('[data-hud-tab=attack]');
    check(!learned() && !held() && pool('sorcerer')===1,'wrong spell fixture');
    check(query('[data-bd-row="0"][data-ref=primary]'),'first hotkey must point to primary attack');
    await click('[data-bd-search]');
    return;
  }
  if (step==='find') {
    check(!query('[data-bd-query]') && document.activeElement.matches('[data-bd-search]'),
      'second Escape should return focus to the HUD search button');
    await click('[data-compendium-browser-tool]');
    await click('[data-cb-mode=type]');
    await click('[data-cb-category=spells]');
    await wait(()=>query('[data-cb-search]'),'compendium search');
    return;
  }
  if (step==='read') {
    const input=query('[data-cb-search]');
    input.value=name;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    await click(row);
    await click('[data-cb-card-detail]');
    const original=await wait(()=>query('.rc-book[open] [data-rb-text]'),'reader first page');
    check(original.textContent===description,'mismatched original text');
    const icon=await wait(()=>query(row+' .cb-art')?.naturalWidth===128 && query(row+' .cb-art').src,'compendium icon');
    await wait(()=>query('.rc-book[open] .rb-art img')?.src===icon,'same rule card icon');
    return icon;
  }
  if (step==='apply') {
    await click('.rc-book[open] [data-rb-tab=actor]');
    await wait(()=>query('.rc-book .rb-apply'),'actor projection');
    return;
  }
  if (step==='dock') {
    await click('.rc-book[open] [data-rb=close]');
    await click('[data-cb-dismiss]');
    await click('[data-cb-dock]');
    await wait(()=>query('[data-cb-pair] '+sheet),'docked sheet');
    check(!learned() && !held(),'reading changed learned spells');
    return;
  }
  if (step==='from') return center(row+' .cb-art');
  if (step==='learn') {
    const select=await wait(()=>query('.cb-confirm[open] [data-cb-rule-choice]'),'drop on character sheet');
    check(query('.cb-confirm .cb-to').textContent.includes('习武者'),'wrong learning recipient');
    select.value='sorcerer';
    select.dispatchEvent(new Event('change',{bubbles:true}));
    check(select.value==='sorcerer','missing second casting source');
    await click('[data-cb-confirm]');
    await wait(()=>!query('.cb-confirm[open]'),'submitted learning request');
    check(!learned() && !held(),'learned before GM approval');
    return;
  }
  if (step==='link') {
    await wait(()=>learned() && source('sorcerer').knownSpellIds.includes(id),'approved spell');
    check(!source('magus').spellbook.includes(id) && !held(),'learned on wrong class or auto-assigned');
    await click(sheet+' [data-sheet-tab=actions]');
    const entry=sheet+' [data-action-card-id="'+id+'"]';
    const picture=await wait(()=>query(entry+' img'),'learned spell on the sheet');
    check(query(entry).textContent.includes(name) && picture.src===query(row+' .cb-art').src,'wrong learned spell icon');
    await click(sheet+' [data-sheet-action=close]');
    await wait(()=>!query('[data-cb-pair]') && !query('.is-docked[data-compendium-browser]'),'detached compendium');
    return center(row+' .cb-art');
  }
  if (step==='cast') {
    await wait(()=>held() && !api.multiplayer.getStatus().pendingOperationCount,'saved tactical group');
    await click('[data-cb-close]');
    await click(shortcut);
    const tile='[data-ref="action:'+id+'"]';
    await wait(()=>query(tile+' img')?.naturalWidth===128,'group icon');
    const icon=query(tile+' img').src;
    const aim=async()=>{
      await click(tile+' [data-bd-use]');
      await wait(()=>query('[data-aim-confirm]:enabled') && query('.spell-aim-main')?.innerText.includes(name),'castable spell preview');
      check(getComputedStyle(query('[data-combat-hud]')).visibility==='hidden','spell aim overlaps the deck');
    };
    await aim();
    await click('[data-aim-cancel]');
    await wait(()=>!api.actions.isAiming(),'leave preview');
    check(getComputedStyle(query('[data-combat-hud]')).visibility==='visible','deck stayed hidden after cancel');
    check(!report() && pool('sorcerer')===1,'cancel spent a slot or wrote a report');
    await aim();
    await click('[data-aim-confirm]');
    await wait(()=>!api.actions.isAiming() && pool('sorcerer')===0 && report(),'spell result');
    const card=await wait(()=>query('[data-chat-log] [data-quick-spell][data-resolution-id="'+report().data.resolutionId+'"]'),
      'player spell report');
    check(card.innerText.includes(name) && card.querySelector('img')?.src===icon,'missing name or icon in spell report');
    check(pool('magus')===1,'consumed a slot from a different source');
    return icon;
  }
  if (step==='cancel') {
    await click(shortcut);
    const openCustom=async()=>{
      await click('[data-ref="primary"] [data-bd-use]');
      await wait(()=>query('.ba-dialog[open] [data-attack=quick]'),'group attack choice');
      await click('.ba-dialog[open] [data-attack=custom]');
    };
    await openCustom();
    await click('.ba-dialog[open] [data-attack=cancel]');
    await wait(()=>!query('.ba-dialog') && !api.actions.isAiming(),'group attack cancelled');
    await openCustom();
    await click('.ba-dialog[open] [data-attack=target]');
    await wait(()=>api.actions.isAiming(),'attack target selection');
    api.selection.replace(['tok-enemy']);
    await wait(()=>!query('.ba-dialog') && !api.actions.isAiming() && !query(shortcut),'clear attack on actor switch');
    api.selection.replace(['tok-hero']);
    await wait(()=>query(shortcut)?.textContent.includes('战术'),'restore personal group');
    check(!query('.ba-dialog') && !api.actions.isAiming(),'stale attack reopened on selection');
    await click('[data-hud-tab=attack]');
    return;
  }
  if (step==='hotkey') {
    await wait(()=>query('.ba-dialog[open] [data-attack=quick]'),'primary shortcut restored after closing windows');
    await click('.ba-dialog[open] [data-attack=cancel]');
    return;
  }
  throw Error('Unknown interface step '+step);
}

// The source row and drop targets must be hit-testable. Route real
// pointer input through Chrome's drag-and-drop machinery, including dragover.
async function drag(send,from,target) {
  const move=(point,buttons)=>send('Input.dispatchMouseEvent',{type:'mouseMoved',...point,button:buttons?'left':'none',buttons});
  await move(from,0);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',buttons:1,clickCount:1});
  let to=from;
  try {
    await move({x:from.x+9,y:from.y+6},1);
    await move({x:from.x+14,y:from.y+9},1);
    to=await target();
    for (let i=1;i<=8;i++) await move({x:from.x+(to.x-from.x)*i/8,y:from.y+(to.y-from.y)*i/8},1);
    await move(to,1);
  } finally {
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...to,button:'left',clickCount:1});
  }
}

export async function checkInterfaceJourney({gm,send,evaluate}) {
  const {id,name,description}=mirrorSpell;
  const run=step=>evaluate('window.interfaceStep('+JSON.stringify(step)+','+JSON.stringify({id,name,description})+')');
  const messages=async()=>(await gm.snapshot()).state.preferences.chatSystem.messages.map(m=>m.data);
  const key=async(key,code,windowsVirtualKeyCode)=>{
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{
      type,key,code,windowsVirtualKeyCode,...(type==='keyDown' && key.length===1 && {text:key}),
    });
  };
  const focused=selector=>evaluate('!!document.activeElement?.closest('+JSON.stringify(selector)+')');
  const pressOne=async(selector,typing=false)=>{
    assert.ok(await focused(selector),'lost focus before hotkey in '+selector);
    await key('1','Digit1',49);
    assert.ok(await focused(selector),'lost focus after hotkey in '+selector);
    if (typing) assert.equal(await evaluate('document.activeElement.value'),'1','number did not reach '+selector);
    assert.ok(await evaluate("!document.querySelector('.ba-dialog') && !document.querySelector('#app').rpgMapApp.actions.isAiming()"),
      'typing in '+selector+' started an attack');
  };
  await run('search');
  await pressOne('[data-bd-query]',true);
  await key('Escape','Escape',27);
  assert.ok(await focused('[data-bd-query]'),'first Escape should clear the query, not close search');
  assert.equal(await evaluate('document.activeElement.value'),'');
  await key('Escape','Escape',27);
  await run('find');
  await pressOne('[data-compendium-browser]');
  await key('/','Slash',191);
  await pressOne('[data-cb-search]',true);
  const icon=await run('read');
  await pressOne('.rc-book[open]');
  await run('apply');
  await pressOne('.rc-book[open]');
  await run('dock');
  await pressOne('[data-cb-pair] .entity-sheet');
  // Click between the two docked windows. A DOM click() cannot test actual
  // focus movement or stacking. Numeric shortcuts must stay suppressed.
  for (const selector of ['[data-sheet-tab=checks]','[data-cb-view=list]','[data-sheet-tab=actions]']) {
    const point=await run('point:'+selector);
    for (const type of ['mousePressed','mouseReleased']) {
      await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    }
    await pressOne(selector);
  }
  // A short split view used to leave a zero-height spell list. Test the
  // actual hit targets after resizing, then drag with real pointer events.
  const original=await evaluate('({width:innerWidth,height:innerHeight,deviceScaleFactor:devicePixelRatio})');
  const resize=async metrics=>{
    await send('Emulation.setDeviceMetricsOverride',{...metrics,mobile:false});
    await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
  };
  try {
    for (const [width,height,deviceScaleFactor] of [[390,844,1],[910,512,1.5]]) {
      await resize({width,height,deviceScaleFactor});
      await run('from');
      await run('point:[data-cb-pair] .entity-sheet');
    }
    await drag(send,await run('from'),()=>run('sheet'));
  } finally {
    await resize(original);
  }
  await run('learn');
  const requests=(await messages()).filter(m=>m?.kind==='actor-edit-request' && m.status==='pending');
  assert.equal(requests.length,1);
  assert.equal((await gm.decide(requests[0].requestId)).status,'approved');
  await drag(send,await run('link'),()=>run('group'));
  assert.equal(await run('cast'),icon,'group icon changed after learning');
  const reports=async()=>(await messages()).filter(r=>r?.kind==='action-resolution');
  const before=await reports();
  const casts=before.filter(r=>r.action.id===id);
  assert.equal(casts.length,1,'expected one cast after cancellation and confirmation');
  assert.equal(casts[0].status,'applied');
  assert.deepEqual(casts[0].targets.map(t=>t.tokenId),['tok-hero']);
  await run('cancel');
  await key('1','Digit1',49);
  await run('hotkey');
  assert.equal((await reports()).length,before.length,'group attack cancellation submitted an action');
  console.log(JSON.stringify({interfaceJourney:'pf1e',spell:name,approval:true,dragged:2,committed:1,cancelled:3,actorSwitch:true,focus:true}));
}
