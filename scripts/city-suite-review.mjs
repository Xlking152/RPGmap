import assert from 'node:assert/strict';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mapPoint, showDistrict, settledRevision } from './northgate-tactical-smoke.mjs';

const desktop = { width: 1600, height: 1000 };
const participant = { width: 1280, height: 900 };
const mobile = { width: 390, height: 844 };
const market = [3370.5,1774.5];
const existing = {
  '01':'desk/gm-market-1600x1000.png',
  '07':'desk/player-market-1280x900.png', '14':'tactical-preview.png',
  '14b':'04b-gm-gate-inspector.png', '14c':'tactical-breach.png', '14d':'tactical-restored.png',
  '20':'desk/player-market-390x844.png', '20b':'desk/player-market-half.png', '20c':'desk/player-market-full.png',
};

async function toggle(page, selector, open) {
  const node = page.locator(selector);
  if (await node.evaluate(element => element.open) !== open) await node.locator('> summary').click();
}

async function openSidebar(page, selector) {
  const expand = page.locator('[data-inspector-toggle]');
  if (await expand.getAttribute('aria-expanded') === 'false') await expand.click();
  await page.locator(selector).click();
}

async function join(page, gm, room, active, name, actorId, shot = null) {
  await page.goto(room.origin);
  const form = page.locator('[data-mp-login-form]');
  await page.locator('.multiplayer-toolbar').waitFor();
  if (!await form.isVisible()) await page.locator('.multiplayer-toolbar').click();
  if (shot) {
    await form.locator('[type=submit]').click({trial:true});
    assert(await form.locator('input').evaluateAll(inputs=>inputs.every(input=>!input.value)));
    await shot(page,'06','[data-mp-login-form]');
    await page.setViewportSize(mobile);
    await form.locator('[type=submit]').click({trial:true});
    await shot(page,'06b','[data-mp-login-form]');
    await page.setViewportSize(participant);
  }
  await form.locator('[name=role]').selectOption('player');
  await form.locator('[name=name]').fill(name);
  await form.locator('[name=joinCode]').fill(room.joinCode);
  await form.locator('[type=submit]').click();
  const pending = gm.locator('[data-mp-pending-form]').filter({hasText:name}).first();
  if (!await gm.locator('[data-mp-dashboard]').isVisible()) await gm.locator('.multiplayer-toolbar').click();
  await pending.locator('[name=defaultActorId]').selectOption(actorId);
  await pending.locator('[type=submit]').click();
  await active(page,'player');
  if (await page.locator('[data-mp-close]').isVisible()) await page.locator('[data-mp-close]').click();
  if (await gm.locator('[data-mp-dismiss-key]').isVisible()) await gm.locator('[data-mp-dismiss-key]').click();
}

async function openSheet(page, id, tab, kind='token') {
  await page.evaluate(async ({id,tab,kind}) => {
    const api = document.querySelector('#app').rpgMapApp;
    if (kind === 'actor') await api.entities.openActor(id,tab);
    else await api.entities.openToken(id,tab);
  }, {id,tab,kind});
  await page.locator('.entity-sheet-close').waitFor();
}

async function closeSheet(page) {
  await page.locator('.entity-sheet-close').click();
  await page.locator('.entity-sheet-close').waitFor({state:'hidden'});
}

async function message(page, text, observer) {
  const input = page.locator('[data-chat-message-input]');
  if (!await input.isVisible()) await page.locator('[data-chat-mode=message]').click();
  const previous = await observer.locator('.chat-entry-text').filter({hasText:text}).count();
  await input.fill(text);
  await page.locator('[data-chat-message-form] [type=submit]').click();
  await observer.locator('.chat-entry-text').filter({hasText:text}).nth(previous).waitFor();
  await settledRevision(page,observer);
}

async function checkStatus(gm,player,tokenId) {
  const button = gm.locator('[data-quick-status="status-strengthened"]');
  const hasBuff = id=>{
    const api=document.querySelector('#app').rpgMapApp;
    const state=api.status.resolve({actorId:api.tokens.get(id)?.actorId,tokenId:id});
    return [...state.actorStatuses,...state.tokenStatuses].some(value=>value.definitionId==='status-strengthened' && value.enabled!==false);
  };
  assert.equal(await player.evaluate(hasBuff,tokenId),false);
  await button.click();
  await gm.locator('[data-quick-status="status-strengthened"][aria-pressed=true]').waitFor();
  await settledRevision(gm,player);
  assert.equal(await player.evaluate(hasBuff,tokenId),true);
  assert.equal(await gm.evaluate(hasBuff,'northgate-review-merchant-token'),false);
  await button.click();
  await gm.locator('[data-quick-status="status-strengthened"][data-state=disabled]').waitFor();
  await settledRevision(gm,player);
  assert.equal(await player.evaluate(hasBuff,tokenId),false);
}

async function checkCombat(gm,player,tokenId,shot) {
  await gm.evaluate(id=>document.querySelector('#app').rpgMapApp.selection.replace([id],id),tokenId);
  await openSidebar(gm,'[data-ui-sidebar=chat]');
  const draft = gm.locator('[data-chat-message-input]');
  if (!await draft.isVisible()) await gm.locator('[data-chat-mode=message]').click();
  await draft.fill('交接时刻尚未确认');
  await gm.locator('[data-chat-mode=damage]').click();
  await gm.locator('[data-damage-amount]').fill('3');
  await gm.locator('[data-chat-mode=message]').click();
  assert.equal(await draft.inputValue(),'交接时刻尚未确认');
  await gm.locator('[data-chat-mode=damage]').click();
  assert.equal(await gm.locator('[data-damage-amount]').inputValue(),'3');
  await gm.locator('[data-combat-action=enter]').click();
  const fold=gm.locator('[data-combat-fold]');
  await fold.waitFor();
  await settledRevision(gm,player);
  await gm.locator('[data-combatant-id][data-token-id="'+tokenId+'"]').waitFor();
  await shot(gm,'15c');
  const before = await settledRevision(gm,player);
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'),'false');
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'),'true');
  assert.equal(await settledRevision(gm,player),before);
  gm.once('dialog',dialog=>dialog.accept());
  await gm.locator('[data-combat-action=end]').click();
  await fold.waitFor({state:'hidden'});
  await settledRevision(gm,player);
}

export async function fullTablePreview(page,room,output) {
  const count = () => page.evaluate(worldId=>{
    const api=document.querySelector('#app').rpgMapApp;
    const state=api.multiplayer.getConnectionState();
    if (location.hostname!=='127.0.0.1'||state.session.role!=='gm'||api.world.get().id!==worldId
      ||api.world.get().name!=='兰州纪事 · 全城') throw Error('Expected the local full-city GM check session');
    const scene=api.world.getActiveScene();
    return [scene.attackAreas.length,scene.sceneEvents.length];
  },room.worldId);
  const before=await count();
  await page.bringToFront();
  await page.evaluate(async ()=>{
    const api=document.querySelector('#app').rpgMapApp;
    api.selection.clear();
    if (api.vision.getSource()) await api.vision.setSource(null);
  });
  await page.locator('[data-main-tool=pan]').click();
  const toggle=page.locator('[data-inspector-toggle]');
  if (await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
  await page.locator('[data-main-tool=aoe]').click();
  await page.locator('[data-new-area-shape=circle]').click();
  await showDistrict(page,3490,1540);
  const point=await mapPoint(page,3490,1540);
  await page.mouse.click(point.x,point.y);
  const form=page.locator('[data-panel=areas]');
  const radius=form.locator('[name=radius]');
  await radius.fill('42');
  await radius.press('Tab');
  await page.waitForFunction(()=>document.querySelector('#app').rpgMapApp.sceneAreas.getSelected()?.radius===42);
  await form.locator('[name=destructionEnabled]').check();
  await form.locator('[data-area-action=preview]').click();
  await form.locator('.preview-summary').waitFor();
  await settledRevision(page);
  assert(!await page.evaluate(()=>document.querySelector('#app').rpgMapApp.vision.getSource()));
  await page.screenshot({path:path.join(output,'suite','14e.png')});
  await form.locator('[data-area-action=delete]').click();
  await settledRevision(page);
  assert.deepEqual(await count(),before);
  return page.viewportSize();
}

export async function reviewSuite({ browser, room, output, watch, active, mark, mapVersion, traveller, tokenId, concealed }) {
  const directory = path.join(output,'suite');
  const gmSecret = new URLSearchParams(new URL(room.hostUrl).hash.slice(1)).get('gmSecret');
  assert(gmSecret && room.managerSecret && room.joinCode);
  await mkdir(directory,{recursive:true});
  const frames = {};
  for (const [id,source] of Object.entries(existing)) {
    await copyFile(path.join(output,source),path.join(directory,id+'.png'));
    frames[id] = {source};
  }

  const newPage = async (viewport,setup=false) => {
    const context = await browser.newContext({viewport,hasTouch:viewport.width <= 1280});
    if (setup) await context.addCookies([{url:room.origin,name:'rpgmap_manager',value:room.managerSecret,httpOnly:true,sameSite:'Strict'}]);
    const page = await context.newPage();
    page.setDefaultTimeout(14000);
    watch(page);
    return page;
  };

  const shot = async (page,id,selector) => {
    if (selector) await page.locator(selector).first().waitFor();
    await page.bringToFront();
    const cover = {'02':'.setup-detail-preview','03':'.setup-map-preview','06':'[data-mp-login-form] header img'}[id];
    if (mapVersion==='1.1.5' && cover) {
      const picture=page.locator(cover).first();
      await picture.waitFor();
      assert(await picture.evaluate(async image=>{
        await image.decode();
        const bounds=image.getBoundingClientRect();
        return image.naturalWidth>100 && image.naturalHeight>40 && bounds.width>100 && bounds.height>30;
      }),'Expected the packaged Lanzhou cover in screen '+id);
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    const guard = await page.evaluate(secrets => {
      const masks = '.multiplayer-key-value,.multiplayer-status-card.key,.setup-connection,[name=joinCode],[name=playerKey],[name=gmSecret]';
      const body = document.body.cloneNode(true);
      body.querySelectorAll(masks).forEach(node=>node.remove());
      return {overflow:document.documentElement.scrollWidth-innerWidth,
        exposed:secrets.some(value=>body.textContent.includes(value))};
    }, [room.joinCode,room.managerSecret,gmSecret]);
    assert(!guard.exposed,'Unmasked secret in screen '+id);
    assert.equal(guard.overflow,0,'Horizontal overflow in '+id);
    frames[id] = page.viewportSize();
    const mask=[page.locator(':is(.multiplayer-key-value,.multiplayer-status-card.key,.setup-connection):visible')];
    const fields = page.locator('input:is([name=joinCode],[name=playerKey],[name=gmSecret]):visible');
    for (const field of await fields.all()) if (await field.inputValue()) mask.push(field);
    await page.screenshot({path:path.join(directory,id+'.png'),animations:'disabled',mask,maskColor:'#dde4e5'});
    console.log('Suite screen '+id);
  };

  const setup = await newPage(desktop,true);
  await setup.goto(room.origin+'/setup');
  for (const [index,view,id] of [[0,'worlds','02'],[1,'maps','03'],[2,'rulesets','04'],[3,'backups','19'],[4,'settings','19b']]) {
    await setup.locator('.setup-nav-item').nth(index).click();
    await shot(setup,id,'.setup-view[data-view="'+view+'"]');
  }
  await setup.context().close();
  mark('Authenticated management: worlds, maps, rules, backups and settings');

  const gm = await newPage(desktop);
  await gm.goto(room.hostUrl);
  await active(gm,'gm');
  await gm.evaluate(async ({worldId,tokenId,market}) => {
    const api = document.querySelector('#app').rpgMapApp, world = api.world.get();
    if (world.id !== worldId || world.name !== '兰州纪事 · 全城') throw new Error('Unexpected review world');
    await api.world.performOperations([{type:'token.reposition',payload:{sceneId:world.activeSceneId,
      tokenId,x:market[0],y:market[1],elevationMeters:0}}]);
    api.selection.clear();
  },{worldId:room.worldId,tokenId,market});
  await showDistrict(gm,...market);
  frames['14e']=await fullTablePreview(gm,room,output);
  await gm.locator('[data-main-tool=pan]').click();
  await showDistrict(gm,...market);
  await toggle(gm,'[data-scene-create-menu]',true);
  await shot(gm,'05','[data-scene-viewpoint]');
  await toggle(gm,'[data-scene-create-menu]',false);

  const player = await newPage(participant), guest = await newPage(participant);
  const leaks = [], secrets = [traveller,concealed,'隐匿信使','西市行旅'];
  guest.on('websocket',socket=>socket.on('framereceived',({payload})=>{
    if (!secrets.some(secret => String(payload).includes(secret))) return;
    const packet = JSON.parse(String(payload));
    function trace(value,key) {
      if (typeof value==='object' && value) Object.entries(value).forEach(([child,v])=>{
        if (secrets.some(secret=>child.includes(secret))) leaks.push(key+'.[key]');
        else trace(v,key+'.'+child);
      });
      else if (secrets.some(secret=>String(value).includes(secret))) leaks.push(key);
    }
    trace(packet,packet.type);
  }));
  const verifyGuest = () => {
    const paths = [...new Set(leaks.map(key=>key.replace(/\.\d+\./g,'.*.')))];
    const legacy = ['presence.clients.*.defaultActorId','access.snapshot.users.*.defaultActorId'];
    assert.deepEqual(paths.filter(path=>mapVersion!=='1.1.4'||!legacy.includes(path)),[],'Protected fields exposed to third identity');
    return paths;
  };
  await join(player,gm,room,active,'西市旅客',traveller,shot);
  if (mapVersion==='1.1.5') mark('Packaged Lanzhou cover decoded in world details, map library and join screen');
  await join(guest,gm,room,active,'城外访客','');
  const identities = await Promise.all([gm,player,guest].map(page =>
    page.evaluate(()=>document.querySelector('#app').rpgMapApp.multiplayer.getConnectionState().session.userId)));
  assert.equal(new Set(identities).size,3);
  await shot(gm,'16','[data-mp-dashboard]');
  await gm.locator('[data-mp-dashboard] [data-mp-close]').click();
  await player.locator('[data-locate-own-token]').click();
  await player.waitForFunction(id=>document.querySelector('#app').rpgMapApp.selection.getPrimaryTokenId()===id,tokenId);
  await showDistrict(player,...market);
  await showDistrict(guest,...market);
  await settledRevision(gm,player);
  const hidden = await guest.evaluate(async ([id,privateId])=>{
    const api=document.querySelector('#app').rpgMapApp;
    const before = api.multiplayer.getConnectionState().revision;
    let denied = false;
    try { denied = !await api.vision.setSource(id); } catch { denied=true; }
    return {unavailable:!api.tokens.get(id)&&!api.tokens.get(privateId)&&!api.multiplayer.canControlToken(id),
      denied:denied && !api.vision.getSource(),unchanged:api.multiplayer.getConnectionState().revision===before};
  },[tokenId,concealed]);
  assert.deepEqual(hidden,{unavailable:true,denied:true,unchanged:true});
  await shot(guest,'16b','#map');
  verifyGuest();
  mark('Third isolated identity joined with no actor and no access to private tokens or their vision');

  await openSidebar(gm,'[data-ui-panel=actors]');
  await gm.getByText('西市行旅',{exact:true}).first().waitFor();
  await shot(gm,'08');
  if (mapVersion==='1.1.5') {
    await gm.locator('[data-entity-action=markers]').click();
    await shot(gm,'08b','[data-marker-search]');
    await gm.locator('[data-marker-search]').fill('客商');
    assert.equal(await gm.locator('.marker-template-row:visible').count(),1);
    await gm.locator('[data-marker-page=markers]').click();
    await shot(gm,'08c','[data-marker-create]');
    await openSidebar(gm,'[data-ui-panel=actors]');
    mark('Marker and template tabs plus template filtering');
  }
  await openSheet(player,tokenId,'overview');
  await shot(player,'09');
  await closeSheet(player);
  await player.setViewportSize(mobile);
  await openSheet(player,tokenId,'overview');
  await shot(player,'21');
  await closeSheet(player);
  await player.setViewportSize(participant);
  await showDistrict(player,...market);
  await openSheet(gm,traveller,'overview','actor');
  const edit = gm.locator('[data-sheet-mode-toggle]');
  if (await edit.getAttribute('aria-pressed')!=='true') await edit.click();
  await shot(gm,'10','[data-sheet-mode-toggle][aria-pressed=true]');
  await closeSheet(gm);
  await openSheet(gm,tokenId,'token');
  await shot(gm,'11','[data-sheet-tab=token][aria-current=page]');
  await closeSheet(gm);
  await gm.evaluate(id=>document.querySelector('#app').rpgMapApp.statusUi.openQuickHud(id),tokenId);
  await shot(gm,'12','[data-status-quick-hud]');
  if (mapVersion==='1.1.5') {
    await checkStatus(gm,player,tokenId);
    mark('Status activation and deactivation reached its owner and did not affect the other NPC');
  }
  await gm.locator('[data-quick-action=close]').click();
  await openSheet(gm,tokenId,'status');
  await gm.locator('[data-status-action=definition-new]').click();
  await shot(gm,'13','[data-status-definition-form]');
  await gm.locator('[data-status-action=definition-close]').first().click();
  await closeSheet(gm);
  mark('Real desktop and phone sheets, actor edit, token configuration, status HUD and definition editor');

  await openSidebar(gm,'[data-ui-sidebar=chat]');
  await openSidebar(player,'[data-ui-sidebar=chat]');
  gm.once('dialog',dialog=>dialog.accept());
  await gm.locator('[data-chat-action=clear]').click();
  await gm.locator('.chat-entry').first().waitFor({state:'detached'});
  await settledRevision(gm,player);
  // The frozen 1.1.4 browser sends data:null and the server rejects its chat.
  // Capture that release as a visual reference only; require both directions on the candidate.
  if (mapVersion === '1.1.5') await message(player,'西市巡查完毕，准备前往北门。',gm);
  await message(gm,'收到，先到门楼下集合。',player);
  await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.chat.combat('北门巡查 · 第一回合'));
  await player.getByText('北门巡查 · 第一回合',{exact:true}).first().waitFor();
  await settledRevision(gm,player);
  await shot(gm,'15');
  await shot(player,'15b');
  if (mapVersion==='1.1.5') {
    await checkCombat(gm,player,tokenId,shot);
    mark('Unsent drafts preserved across chat modes, real initiative tracker folds without a revision');
  }
  mark(mapVersion==='1.1.5' ? 'Chat delivered in both directions and a combat event reached the player'
    : '1.1.4 baseline: GM messages and combat log only (known player chat rejection)');

  await toggle(gm,'[data-world-commands]',true);
  await gm.evaluate(async ()=>{
    const api = document.querySelector('#app').rpgMapApp;
    if (!api.journals.list().some(entry=>entry.id==='city-gate-note')) await api.journals.save({entry:{id:'city-gate-note',title:'北门交接簿',folder:'城防',
      visibility:{mode:'public',userIds:[]}},markdown:'## 今日交接\n\n值守地点：北门。\n\n- 巡查西市与北门之间的街道。\n- 日落后在浮桥南端集合。'});
  });
  await gm.locator('[data-journal]').click();
  await gm.locator('.journal-list button').filter({hasText:'北门交接簿'}).first().click();
  await shot(gm,'18','.journal-main h2');
  await gm.locator('[data-journal-close]').click();
  await toggle(gm,'[data-world-commands]',false);
  mark('The authenticated GM published and read a journal page');

  await gm.locator('[data-vision-tool]').click();
  await player.locator('[data-vision-tool]').click();
  if (mapVersion === '1.1.5') {
    const weather = gm.locator('[data-vision-weather]'), observer = player.locator('[data-vision-weather]');
    const before=await settledRevision(gm,player);
    assert.equal(await observer.inputValue(),'clear');
    for (const [mode,id] of [['rain','17'],['dust','17b'],['clear','17c']]) {
      await weather.selectOption(mode);
      assert.equal(await weather.inputValue(),mode);
      assert.equal(await observer.inputValue(),'clear');
      await shot(gm,id,'[data-vision-weather]');
      const visible = await gm.evaluate(()=>{
        const canvas=document.querySelector('#app').rpgMapApp.map.getPane('atmospherePane').querySelector('canvas');
        return !canvas.hidden && canvas.getContext('2d').getImageData(0,0,1,1).data[3] > 0;
      });
      assert.equal(visible,mode!=='clear');
      assert.equal(await gm.evaluate(()=>localStorage.getItem('rpgmap.localWeather')),mode);
      assert.equal(await player.evaluate(()=>localStorage.getItem('rpgmap.localWeather')),null);
      assert.equal(await settledRevision(gm,player),before);
    }
    mark('Weather changes are local: rain, dust and clear do not affect another player or the World revision');
  } else await shot(gm,'17');
  await settledRevision(gm,guest);
  hidden.legacyExposures = verifyGuest();
  for (let i=1;i<=21;i++) assert(frames[String(i).padStart(2,'0')]);
  await writeFile(path.join(directory,'index.json'),JSON.stringify({mapVersion,frames,hidden},null,2));
  await Promise.all([gm,player,guest].map(page=>page.context().close()));
  return {frames:Object.keys(frames),hidden};
}
