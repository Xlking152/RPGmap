import assert from 'node:assert/strict';
import { withCardWorlds, cardCharacters } from '../helpers/card-worlds.js';
import { PF1E_ACTION_PRESETS } from '../../src/rulesets/pf1e/actions.js';
import { checkBattleDeckRooms } from './battle-deck-room.mjs';

// This function runs in Chrome against the compiled web client and a real
// managed world. No imports, mocked fetch, injected UI or model changes here.
async function play({login,cards,spell}) {
  const query = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const check = (ok,msg) => { if (!ok) throw Error(msg); };
  const wait = async (read,label) => {
    const end = performance.now()+7500;
    do {
      const result = read();
      if (result) return result;
      await new Promise(r=>setTimeout(r,50));
    } while (performance.now()<end);
    throw Error('Waiting for '+ label+' · '+all('dialog[open] [data-error]').map(n=>n.textContent).join(' / ') +
      ' · '+all('[data-sheet-tab],[data-hud-tab],[data-rc-shortcut]').map(n=>n.title||n.textContent).join(' ').slice(0,320));
  };
  const click = async selector => (await wait(()=>query(selector+':not(:disabled)'),selector)).click();
  const api = await wait(()=>query('#app')?.rpgMapApp?.multiplayer && query('#app').rpgMapApp,'room');
  const player = login.requestedRole==='player';
  await api.multiplayer.connect(login);
  await wait(()=>api.multiplayer.getStatus().connected && api.tokens.get('tok-hero'),login.requestedRole);
  check(api.multiplayer.getStatus().session.role===login.requestedRole,'Wrong role');
  api.selection.replace(['tok-hero']);
  // Inactive tabs remain in the DOM. Reopen the actual workbench before the
  // card flow and check that it reconstructs only the current user's controls.
  const sources = '[data-vision-source]';
  const inspectVision = async () => {
    await wait(()=>query(sources+' option[value="tok-hero"]'),'vision source on reopen');
    check(Boolean(query('[data-vision-reset]'))===!player,'Stale GM controls in vision panel');
    if (player) check(!query(sources+' option[value="tok-dummy"]'),'Unowned source in vision panel');
  };
  api.setActivePanel('vision');
  await inspectVision();
  api.workbench.setInspectorVisible(false);
  check(!query(sources),'Collapsed panel retained sources');
  api.workbench.setInspectorVisible(true);
  await inspectVision();
  api.setActivePanel('current');
  check(!query(sources),'Inactive vision tab retained sources');
  const actor = ()=>api.world.get().actors.find(a=>a.id==='hero');
  const qi = ()=>actor().system.runtime.customResources.find(r=>r.id==='res-training').current;
  if (!player) window.reviewDebuff = async (id,decision)=>{
    query('dialog[open] [data-rc-close]')?.click();
    if (!query('[data-chat-log]')?.getClientRects().length) await click('[data-ui-sidebar=chat]');
    const card = '[data-actor-edit-request-id="'+id+'"]';
    const log = await wait(()=>query(card),'GM approval chat entry');
    check(log.textContent.includes('减益解除申请') && log.textContent.includes('解除减益'),'Wrong GM review summary');
    await click(card+' [data-actor-edit-review="'+decision+'"]');
    await wait(()=>query(card)?.textContent.includes(decision==='reject'?'已驳回':'已批准'),'GM decision');
    return actor().effects.some(e=>e.definitionId==='pf1e-shaken');
  };
  const wind = cards.find(c=>c.id==='wind'), note = cards.find(c=>c.id==='swallow');
  const read = async (selector,card) => {
    const face = await wait(()=>{
      const node = query(selector);
      return node?.textContent.includes(card.description) && node;
    },selector+' full text of '+card.name);
    check(face.textContent.includes(card.description),'Missing full description of '+card.name+' in '+selector+' '+face.textContent.slice(0,210));
    check(!face.querySelector('button'),'Reader has a live button');
    if (card.id===spell.id) {
      for (const part of [spell.rangeText,spell.areaText,spell.duration,spell.saveText]) {
        check(face.textContent.includes(part),'Missing spell constraints '+part);
      }
    }
    if (selector.startsWith('dialog') && card.id==='wind') {
      check(face.textContent.includes('气 · 每次 2 · 剩余 6'),'Bound resource not shown '+face.textContent);
    }
    check(qi()===6,'Reading spent qi');
  };
  check(!query('[data-directory-tab=compendium]'),'Legacy duplicate compendium');
  await click('[data-compendium-browser-tool]');
  const shelf = await wait(()=>query('[data-cb-folder=classes]'),'core folders');
  check(shelf.textContent.includes('11 个职业'),'Missing core careers');
  check(query('[data-cb-folder=skills]').textContent.includes('35 项技能'),'Missing PF1e skills');
  check(Boolean(query('[data-cb-import]'))!==player,'GM library controls');
  await click('[data-cb-mode=type]');
  check(!query('[data-cb-all-folders]').hidden,'Type directory is truncated');
  await click('[data-cb-all-folders]');
  check(query('[data-cb-folder=actions]') && query('[data-cb-folder=monsters]'),'Missing additional categories');
  await click('[data-cb-back]');
  await click('[data-cb-folder=classes]');
  await wait(()=>all('.cb-emblem').length===11 && all('.cb-emblem').every(img=>img.naturalWidth===128),'packaged career badges');
  await click('[data-cb-back]');
  await click('[data-cb-folder=skills]');
  await wait(()=>query('[data-cb-item-id=climb] .cb-art')?.naturalWidth===128,'packaged skill image');
  await click('[data-cb-item-id=climb]');
  await click('[data-cb-grant]');
  await click('[data-cb-cancel]');
  check(!api.world.get().actors.find(a=>a.id==='hero').system.skills.some(s=>s.id==='climb'),'Cancel wrote a skill');
  await click('[data-cb-dismiss]');
  const alias=query('[data-cb-search]');
  alias.value='医术';
  alias.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>query('[data-cb-item-id=heal]'),'skill alias from package captions');
  await click('[data-cb-back]');
  await click('[data-cb-back]');
  await click('[data-cb-folder=spells]');
  await click('[data-cb-view=list]');
  const listFilter = query('[data-cb-filter=spellClass]');
  listFilter.value='法师';
  listFilter.dispatchEvent(new Event('change',{bubbles:true}));
  await click('[data-cb-view=grid]');
  check(query('[data-cb-filter=spellClass]').value==='法师','Lost class filter when switching views');
  await click('[data-cb-reset]');
  const oldSearch = query('[data-cb-search]');
  oldSearch.value = spell.name;
  oldSearch.dispatchEvent(new Event('input',{bubbles:true}));
  const selector = '[data-cb-item-id="'+spell.id+'"]';
  const row = await wait(()=>query(selector),'visible spell result');
  // A click on a still-visible match can precede the debounced search.
  oldSearch.value = spell.name+' ';
  oldSearch.dispatchEvent(new Event('input',{bubbles:true}));
  row.click();
  const clicked = query(selector);
  await wait(()=>!clicked.isConnected && query(selector),'refined spell search');
  check(query(selector).classList.contains('active'),'Search lost the selected result');
  await click('[data-cb-card-detail]');
  await read('dialog[open][aria-label="规则卡详情"] .rc-face',spell);
  const panel='.rc-book[open] ';
  const original=query(panel+'[data-rb-text]');
  check(original?.textContent===spell.description,'Original text changed in the reader');
  const beforeReading=JSON.stringify(actor().system);
  await click(panel+'[data-rb=larger]');
  check(parseFloat(getComputedStyle(original).fontSize)>18,'Reader font adjustment failed');
  await click(panel+'[data-rb=range]');
  check(query(panel+'.rb-chart') && query(panel+'.rb-sequence').textContent.includes('10d6'),'Wrong fireball chart or damage limit');
  await click(panel+'[data-rb-tab=actor]');
  check(query(panel+'.rb-apply'),'Actor projection not available');
  await click(panel+'[data-rb-tab=settings]');
  check(query(panel+'.rb-fields').textContent.includes('反射') && query(panel+'[data-rb=copy]'),'Missing reference settings');
  await click(panel+'[data-rb-module=scene]');
  check(query(panel+'.rb-fields').textContent.includes('场景破坏'),'Missing resolved scene settings');
  await click(panel+'[data-rb-tab=origin]');
  check(query(panel+'[data-rb-text]').textContent===spell.description,'Switching pages lost the book text');
  check(JSON.stringify(actor().system)===beforeReading,'Consulting a card mutated the character');
  await click('dialog[open][aria-label="规则卡详情"] [data-rc-close]');
  oldSearch.value = 'missing-spell-for-card-review';
  oldSearch.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>query('[data-cb-count]').textContent.includes('0 条'),'no results');
  check(!query('[data-cb-card-detail]'),'Out-of-scope detail remained active');
  await click('[data-cb-close]');
  if (!player) performance.setResourceTimingBufferSize(2000);
  const started = performance.now();
  const cardRequests = () => performance.getEntriesByType('resource')
    .filter(entry=>entry.startTime>=started && new URL(entry.name).pathname==='/api/compendiums/cards')
    .map(entry=>{
      const params = new URL(entry.name).searchParams;
      return {view:params.get('view'),ids:params.getAll('cardId'),bytes:entry.encodedBodySize,decoded:entry.decodedBodySize};
    });
  await click('[data-compendium-browser-tool]');
  await click('[data-compendium-browser]:not([hidden]) [data-cb-cards]');
  const nav = await wait(()=>query('.rc-catalogue[open] [data-row]')?.closest('dialog'),'catalogue');
  check(Boolean(nav.querySelector('[data-rc=studio]'))!==player,'GM editor access');
  check(nav.querySelector('[data-count]').textContent.includes('2684'),'Missing original built-ins '+nav.querySelector('[data-count]').textContent);
  // Observe the GM's own catalogue in the production client, apart from
  // server ACK timings. No performance sampling on player connections.
  let timings;
  if (!player) {
    const opened = performance.now()-started;
    await wait(()=>cardRequests().length,'rule-card directory request');
    const initial = cardRequests();
    check(initial.length===1 && initial[0].view==='directory','Expected only a card directory on open '+JSON.stringify(initial));
    const input = nav.querySelector('[data-query]');
    const handlers = [], frames = [];
    const frame = ()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const percentile = values=>+values.sort((a,b)=>a-b)[Math.ceil(values.length*0.95)-1].toFixed(2);
    for (const word of ['火','剑','护','武','隐','火球术','斩','破风斩','法','疾'].flatMap(q=>[q,'',q,''])) {
      await frame();
      const start = performance.now();
      input.value=word;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      handlers.push(performance.now()-start);
      await frame();
      frames.push(performance.now()-start);
    }
    timings={openMs:Math.round(opened),samples:frames.length,searchP95Ms:percentile(handlers),frameP95Ms:percentile(frames),
      directoryBytes:initial[0].bytes,directoryDecoded:initial[0].decoded};
  }
  const search = async (card,pick) => {
    const input = nav.querySelector('[data-query]');
    input.value=card.name;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>nav.querySelector('[data-row]')?.textContent.includes(card.name),card.name);
    nav.querySelector('[data-row]').click();
    await read('.rc-catalogue [data-detail] .rc-face',card);
    if (pick) nav.querySelector('[data-pick]').click();
  };
  await search(spell,false);
  await click('.rc-catalogue [data-rc=read]');
  await read('.rc-book[open] .rc-face',spell);
  await click('.rc-book[open] [data-rc-close]');
  if (!player) {
    await wait(()=>cardRequests().some(r=>r.view==='detail'),'first single-card request');
    const detail = cardRequests().filter(r=>r.view==='detail');
    check(detail.length===1 && detail[0].ids.length===1 && detail[0].ids[0]===spell.id,
      'First selection did not fetch exactly one card '+JSON.stringify(detail));
    timings.detailBytes = detail[0].bytes;
    timings.detailDecoded = detail[0].decoded;
  }
  await search(wind,true);
  await search(note,true);
  await click('.rc-catalogue [data-rc=learn]');
  const binding = await wait(()=>query('.rc-review[open] [data-options] select'),'resource binding');
  check(binding.value==='' && query('.rc-review [data-rc=confirm]').disabled,'Unbound resources must prevent learning');
  binding.value='res-training';
  binding.dispatchEvent(new Event('input',{bubbles:true}));
  await wait(()=>query('.rc-review[open]')?.textContent.includes('新增 2'),'batch preview');
  check(qi()===6 && !actor().system.cardLibrary?.length,'Preview altered the character');
  check(query('.rc-review [data-rc=confirm]').textContent.includes(player?'审批':'确认导入'),'Wrong edit mode');
  await click('.rc-review[open] [data-rc=confirm]');
  if (player) {
    await wait(()=>nav.querySelector('[data-status]')?.textContent.includes('已提交 GM 审批'),'pending');
    check(!actor().system.cardLibrary?.length,'Pending request changed the actor');
    window.continueAfterReview = async ()=>{
      await wait(()=>actor().system.cardLibrary?.[0].instances.length===2,'approved batch');
      await wait(()=>api.world.get().settings.playerSheetEditMode==='direct','direct edit');
      await click('.rc-catalogue [data-rc=reload]');
      await wait(()=>!query('.rc-catalogue [data-status]')?.textContent,'refresh');
      await search(cards.find(c=>c.id==='snow'),true);
      await click('.rc-catalogue [data-rc=learn]');
      await wait(()=>query('.rc-review[open]')?.textContent.includes('新增 1'),'direct preview');
      check(query('.rc-review [data-rc=confirm]').textContent.includes('确认导入'),'Still asking approval');
      await click('.rc-review[open] [data-rc=confirm]');
      return finish(3);
    };
    return {pending:true};
  }
  return finish(2);

  async function finish(total) {
    await wait(()=>actor().system.cardLibrary?.[0].instances.length===total && !query('.rc-review[open]'),'confirm');
    await click('.rc-catalogue [data-rc-close]');
    const victim = player ? 'tok-hero' : 'tok-dummy';
    const active = () => api.tokens.resolveActor(victim).actor.effects.some(e=>e.definitionId==='pf1e-shaken');
    check(active(),'Missing test debuff');
    await api.entities.openToken(victim,'status');
    const tag = '[data-status-definition="pf1e-shaken"]';
    const target = player ? 'hero' : victim;
    const button = tag+'[data-status-target="'+target+'"][data-status-action="'+(player?'request':'remove')+'"]';
    await click(button);
    if (player) {
      check(active() && !query(tag+'[data-status-action="remove"]') && !query(tag+'[data-status-action="toggle"]'),'Manual debuff bypass');
      await wait(()=>api.getState().preferences.chatSystem?.messages.some(m=>m.data?.statusRemoval && m.data.status==='pending'),'pending removal');
      check(active(),'Debuff removed before approval');
      window.requestAgain = async id=>{
        const messages = () => api.getState().preferences.chatSystem.messages;
        await wait(()=>messages().some(m=>m.data?.requestId===id && m.data.status==='rejected'),'rejected removal');
        check(active(),'Rejected change removed a debuff');
        query('dialog[open] [data-rc-close]')?.click();
        await api.statusUi.openQuickHud(victim);
        const quick = '[data-quick-status="pf1e-shaken"]';
        check(query(quick)?.textContent.includes('申请解除'),'Quick status offers no approval');
        await click(quick);
        const next = await wait(()=>messages().find(m=>m.data?.statusRemoval && m.data.status==='pending'),'new HUD request');
        check(active(),'Quick status bypassed approval');
        api.statusUi.closeQuickHud();
        return next.data.requestId;
      };
      window.verifyRemoval = async ()=>{await wait(()=>!active(),'approved removal');return true;};
    } else {
      await wait(()=>!active() && !query(button),'GM removal');
    }
    await click('.entity-sheet [data-sheet-action=close]');
    const group = actor().system.cardLibrary[0];
    const find = id=>group.instances.find(i=>i.cardId===id);
    const action = find('wind').links.find(link=>link.collection==='actions').id;
    const detail = 'dialog[open][aria-label="规则卡详情"]';
    const inspect = async (selector,card,keep=false) => {
      await click(selector);
      await read(detail+' .rc-face',card);
      if (!keep) await click(detail+' [data-rc-close]');
    };
    const beforeChecks=JSON.stringify(actor().system);
    await api.entities.openToken('tok-hero','checks');
    await wait(()=>query('.jr-sheet .jc-row[data-skill-id=climb]'),'journal skills');
    check(all('.jr-axes [data-radar-axis]').length===6,'PF1e radar');
    const totalSkills=all('.jc-table [data-check-state]').length;
    check(totalSkills>=35,'PF1e full list');
    const journalSearch=query('.jc-table [data-sheet-skill-search]');
    journalSearch.focus();
    journalSearch.value='pa';
    journalSearch.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
    check(all('.jc-table [data-check-state]').length===totalSkills,'Filtering interrupted composition');
    journalSearch.value='攀爬';
    journalSearch.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'攀爬'}));
    check(document.activeElement===journalSearch && all('.jc-table [data-check-state]').length===1,'IME filter lost focus or results');
    await click('.jc-table [data-check-reset]');
    check(all('.jc-table [data-check-state]').length===totalSkills && !journalSearch.value,'Clearing skill search');
    if (!player) {
      await click('.jr-top [data-sheet-mode-toggle]');
      await click('.jc-options summary');
      await click('.jc-table [data-sheet-skill-add]');
      query('.rpg-dialog-input').value='工艺（制弓）';
      await click('[data-dialog-confirm]');
      await wait(()=>query('.rpg-dialog-input')?.value==='wis','select associated ability');
      await click('[data-dialog-cancel]');
      await click('.jr-top [data-sheet-mode-toggle]');
      check(all('.jc-table [data-check-state]').length===totalSkills && JSON.stringify(actor().system)===beforeChecks,'Cancelled specialty persisted');
    }
    check(query('.jc-row[data-skill-id=climb] .jc-roll:not(:disabled)'),'Climb can be attempted');
    check(!query('.jc-row[data-skill-id=disableDevice] .jc-roll'),'Untrained trained-only skill');
    await click('.jc-row[data-skill-id=disableDevice] .jc-locked');
    await click('.jc-detail [data-sheet-detail=skills]');
    await click('.rc-book[open] [data-rb-tab=actor]');
    check(query('.rc-book[open] .rb-page').textContent.includes('需受训'),'Training state in skill reader');
    check(!query('.rc-book[open] [data-rb=pin]'),'Do not pin a locked virtual skill');
    await click('.rc-book[open] [data-rb=close]');
    await click('[data-check-star=climb]');
    await click('[data-check-filter=stars]');
    check(query('.jc-row[data-skill-id=climb]'),'Favorite filter');
    await click('[data-check-star=climb]');
    await click('[data-check-filter=all]');
    await click('.jr-top [data-sheet-level-up]');
    await click('[data-lu-branch=base]');
    await click('[data-lu-class=fighter]');
    await click('[data-lu-variants]');
    await click('[data-lu-archetype][value=arch-fighter-276-13]');
    check(query('.ci-comparison') && query('.ci-variant, .cb-variant'),'Variant differences and marks');
    await click('[data-lu-scope=chosen]');
    check(all('.ci-entry input').length===1,'Chosen variant filter');
    await click('[data-lu-cancel]');
    check(JSON.stringify(actor().system)===beforeChecks,'Reading or cancelling upgraded a character');
    await click('.entity-sheet [data-sheet-tab=actions]');
    await inspect('[data-sheet-detail=actions][data-rc-id="pf1e-fireball"]',spell);
    await inspect('[data-sheet-detail=actions][data-rc-id="'+action+'"]',wind);
    check(query('[data-actor-action-btn=cast][data-action-id="'+action+'"]')?.textContent==='出招','Button label lost');
    await inspect('[data-sheet-detail=held][data-rc-id="'+find('swallow').id+'"]',note);
    const alias = '岚的破风斩';
    const library = api.ruleset.actor.cardLibrary;
    if (!player) {
      const {operation} = library.change(actor(),find('wind').id,'customize',{name:alias});
      await api.world.performOperations([{type:'actor.runtime.perform',payload:{actorId:'hero',operation}}]);
      await wait(()=>query('[data-action-card-id="'+action+'"] strong')?.textContent===alias,'renamed action on sheet');
    }
    await click('.entity-sheet [data-sheet-action=close]');
    api.selection.replace(['tok-hero']);
    await click('[data-rc-shortcut=""]');
    await inspect('[data-rc-held="'+find('swallow').id+'"]',note);
    await click('dialog[open][aria-label="已持有的规则卡"] [data-rc-close]');
    const shortcut = async (id,card,keep) => {
      const button = '[data-rc-shortcut="'+id+'"]';
      if (!query(button)) {
        for (const tab of all('[data-hud-tab]').map(n=>n.dataset.hudTab)) {
          await click('[data-hud-tab="'+tab+'"]');
          await new Promise(r=>setTimeout(r,60));
          if (query(button)) break;
        }
      }
      if (id===action) {
        const name = player ? wind.name : alias;
        check(query(button)?.getAttribute('aria-label')?.includes(name),'Inconsistent action name on shortcut');
        check(query(button).previousElementSibling?.textContent.includes(name),'Renamed action is missing from combat bar');
      }
      await inspect(button,card,keep);
    };
    await shortcut('pf1e-fireball',spell);
    await shortcut(action,wind,true);
    check(query(detail+' h1')?.textContent===(player?wind.name:alias),'Missing held name');
    if (!player) check(cardRequests().every(r=>['directory','detail','search'].includes(r.view)),'Loaded full legacy catalogue');
    return {catalogue:true,character:true,hud:true,learned:group.instances.length,qi:qi(),timings,debuff:player?'requested':'removed'};
  }
}

// Desktop UI zoom changes the toolbar's available space independently of
// the CSS viewport. Cover both the compressed room label and the book button.
async function checkToolbarZoom(send,evaluate) {
  const select='.ui-display select[name="scale"]';
  const previous=await evaluate(`document.querySelector('${select}').value`);
  const apply=async (width,scale)=>{
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
    return evaluate(`(async()=>{
      const el=document.querySelector('${select}');
      el.value=${JSON.stringify(scale)};
      el.dispatchEvent(new Event('change',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const top=document.querySelector('.topbar');
      const fits=node=>node.clientWidth>0 && node.scrollWidth<=node.clientWidth+1 && node.scrollHeight<=node.clientHeight+1
        || [node.className,node.clientWidth,node.scrollWidth,node.clientHeight,node.scrollHeight];
      return [getComputedStyle(top).zoom,top.scrollWidth<=top.clientWidth+1,
        ...['.multiplayer-toolbar','[data-compendium-browser-tool]'].map(s=>fits(top.querySelector(s)))];
    })()`);
  };
  try {
    for (const width of [761,910,1101]) assert.deepEqual(await apply(width,'150'),['1.5',true,true,true],'toolbar at '+width);
  } finally {
    await apply(1440,previous);
  }
}

export async function cardRoomCheck({resources,pack,send,evaluate,capture}) {
  await withCardWorlds(async ({a,b,activate})=>{
    for (const [id,role] of [[a,'gm'],[b,'player']]) {
      const {gm,origin,gmSecret} = await activate(id);
      const sceneId = (await gm.world()).activeSceneId;
      const people = cardCharacters(sceneId);
      // Retain a v4.1.0 native action beside the cards learned in this session.
      people[0].payload.actor.system.actions = [structuredClone(PF1E_ACTION_PRESETS.find(a=>a.id==='pf1e-fireball'))];
      await gm.apply(...people,{type:'world.ruleCard.install',payload:{worldId:id,pack}});
      await gm.apply({type:'status.apply',payload:{scope:role==='gm'?'syntheticActor':'actor',
        targetId:role==='gm'?'tok-dummy':'hero',definitionId:'pf1e-shaken'}});
      const login = role==='gm' ? {name:'验收主持人',requestedRole:role,gmSecret} :
        {name:'剑客',requestedRole:role,playerKey:await gm.claimCodeFor('hero')};
      await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
      await send('Page.navigate',{url:origin+'/'});
      try {
        if (await evaluate('location.origin')!==origin) throw Error('Unexpected room origin');
        const endpoint = '/api/compendiums/item/*/'+encodeURIComponent('chm-spell-火球术')+'?builtin=1&rulesetId=pf1e';
        const {item:spell} = await (await fetch(origin+endpoint)).json();
        assert.ok(spell?.description.length>100);
        let result = await evaluate('('+play.toString()+')('+JSON.stringify({login,cards:pack.cards,spell})+')');
        if (role==='player') {
          assert.ok(result.pending);
          const {state} = await gm.snapshot();
          const request = state.preferences.chatSystem.messages.find(m=>m.data?.kind==='actor-edit-request' && m.data.status==='pending');
          assert.ok(request);
          assert.equal(state.preferences.worldV2.actors.find(a=>a.id==='hero').system.cardLibrary,undefined);
          assert.equal((await gm.decide(request.data.requestId)).status,'approved');
          await gm.apply({type:'world.settings.patch',payload:{patch:{playerSheetEditMode:'direct'}}});
          result = await evaluate('window.continueAfterReview()');
          const {state:pending} = await gm.snapshot();
          const removal = pending.preferences.chatSystem.messages.find(m=>m.data?.statusRemoval && m.data.status==='pending');
          assert.ok(removal);
          assert.equal((await gm.decide(removal.data.requestId,'reject')).status,'rejected');
          const retry = await evaluate(`window.requestAgain("${removal.data.requestId}")`);
          assert.ok(retry && retry !== removal.data.requestId);
          assert.equal((await gm.decide(retry)).status,'approved');
          assert.equal(await evaluate('window.verifyRemoval()'),true);
          result.debuff = 'rejected-then-approved-from-hud';
        } else {
          // Invite the second client only after the local GM latency samples.
          const guest = await gm.invite('hero');
          await gm.apply({type:'status.apply',payload:{scope:'actor',targetId:'hero',definitionId:'pf1e-shaken'}});
          const row = (await gm.world()).actors.find(a=>a.id==='hero').effects[0];
          const statusRemoval = {scope:'actor',definitionId:row.definitionId,effectId:row.id};
          for (const decision of ['reject','approve']) {
            const ack = await guest.submit('actor.edit.request',{actorId:'hero',patch:{statusRemoval}});
            assert.equal(ack.status,'pending');
            assert.equal(await evaluate(`window.reviewDebuff("${ack.requestId}","${decision}")`),decision==='reject');
          }
          result.gmReview = true;
          await checkToolbarZoom(send,evaluate);
        }
        console.log(JSON.stringify({role,room:result}));
        const saved = (await gm.world()).actors.find(a=>a.id==='hero');
        const expected = role==='player' ? ['snow','swallow','wind'] : ['swallow','wind'];
        assert.deepEqual(saved.system.cardLibrary[0].instances.map(i=>i.cardId).sort(),expected);
        assert.equal(saved.system.runtime.customResources[0].current,6);
      } finally {
        await capture(role);
        await send('Page.navigate',{url:'about:blank'});
      }
    }
  },{resources});
  await checkBattleDeckRooms({resources,send,evaluate});
}
