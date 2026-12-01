import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { checkNorthgateTactics } from './northgate-tactical-smoke.mjs';

const requested = process.argv[2];
const city = requested === 'city-check' || requested === 'city-play';
const phase = city ? requested === 'city-check' ? 'after' : 'play' : requested;
assert(['before', 'after', 'play'].includes(phase), 'Specify before, after, or play');
const root = path.resolve(import.meta.dirname, '..');
const sessionName = city ? requested : 'northgate-' + phase;
const directory = path.join(root, 'output', sessionName);
const room = JSON.parse(await readFile(path.join(directory, 'session.json'), 'utf8'));
const host = new URL(room.hostUrl);
assert.equal(host.hostname, '127.0.0.1');
assert.equal(host.origin, room.origin);
assert.equal(path.resolve(room.dataRoot), path.join(directory, 'data'));
const health = await (await fetch(room.origin + '/api/health')).json();
assert.equal(health.world.worldId, room.worldId);
assert.equal(health.world.mapPackage.version, city ? '1.2.0' : '1.1.2');
const output = path.join(root, 'output', 'playwright', sessionName);
await mkdir(output, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.RPGMAP_PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const gm = await ctx.newPage();
const results = { phase, passed: false, errors: [], checks: [], perf: {} };
function watch(page) {
  page.on('pageerror', error => results.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') results.errors.push(message.text().replace(/[#?].*$/g,'')); });
  page.on('response', response => { if (response.status() >= 400) results.errors.push(response.status() + ' ' + new URL(response.url()).pathname); });
}
const mark = label => { results.checks.push(label); console.log(label); };
const map = page => page.locator('[data-game-map25d]');
const active = (page, role) => page.waitForFunction(role => {
  const conn = document.querySelector('#app')?.rpgMapApp?.multiplayer.getConnectionState();
  return conn?.session?.role === role && conn.connected && conn.session.identityStatus === 'active' && !conn.applyingRemote;
}, role, { timeout: 55000 });
async function showMap(page, target) {
  if (!await map(page).isVisible()) await page.getByRole('button', { name: '打开 2.5D 地图', exact: true }).click();
  await map(page).locator('canvas').waitFor();
  await map(page).getByRole('button', { name: target, exact: true }).click();
}
const image = (page, name) => page.screenshot({ path: path.join(output, name + '.png'), maskColor:'#e8edef',
  mask: [page.locator('input[name="joinCode"]:not(:placeholder-shown), .multiplayer-key-value')] });
const traveller = 'northgate-review-traveler', tokenId = traveller + '-token';
const passenger = 'northgate-review-merchant-token', concealed = 'northgate-review-private-token';
const name = '西市行旅';
async function seed(page) {
  const portrait = 'data:image/webp;base64,' + (await readFile(path.join(root,'scripts/fixtures/ui-silver-portrait.webp'))).toString('base64');
  await page.evaluate(async ({ worldId, title, seeds, forPlay, portrait }) => {
    const api = document.querySelector('#app').rpgMapApp, world = api.world.get();
    if (world.id !== worldId || world.name !== title) throw new Error('Not the expected isolated review world');
    const ops = [];
    for (const [id, name, x,y,type,mode] of seeds) {
      const base = type === 'pc' ? api.ruleset.actor.createFromImport({ formName:'普通',identity:{name},avatarDataUrl:portrait,
        resources:{hp:{max:24},stamina:{max:12},willpower:{max:10}},attributes:[],checks:{skills:[],saves:[]},
        badStatuses:[],combat:{attacks:[],defenses:[]},source:{type:'manual'} },{actorId:id,name}) : api.ruleset.actor.createDefault({name});
      const actor = { ...base, id, name, type, partyId: type === 'pc' ? 'west-market' : null };
      if (!world.actors.some(existing => existing.id === id) || (!forPlay && type === 'pc')) ops.push({ type: 'actor.upsert', payload: { actor } });
      if (!api.tokens.get(id + '-token')) ops.push({ type: 'token.create', payload: { sceneId: world.activeSceneId, token: {
        id: id + '-token', name, actorId: id, actorLink: type === 'pc', placement: 'map', x, y, diameterMeters: 1, elevationMeters: 0,
        visibility: { mode, userIds: [] }, effects: [], vision: { enabled: true, preciseRangeOverrideMeters: 125, vagueRangeOverrideMeters: 125 },
      } } });
      else if (!forPlay) ops.push({ type: 'token.reposition', payload: { sceneId: world.activeSceneId, tokenId: id + '-token', x,y,elevationMeters: 0 } });
    }
    if (ops.length) await api.world.performOperations(ops, { source: 'northgate-fixture' });
    if (!forPlay) await api.vision.resetExplored('west-market');
    if (!forPlay && api.interaction.stateForFeature('gate-north').open) await api.interaction.close('gate-north');
    api.selection.clear();
  }, { worldId: room.worldId, title: city ? '兰州纪事 · 全城' : '西市集结 · 北门之行', forPlay:phase === 'play', portrait, seeds: [[traveller,name,3268.5,2195.5,'pc','party'],
    ['northgate-review-merchant','城外客商',3364.5,1508.5,'npc','public'],['northgate-review-private','隐匿信使',3368.5,1574.5,'npc','gm']] });
}
async function frameSample(page) {
  await page.bringToFront();
  const canvas = map(page).locator('canvas');
  const box = await canvas.boundingBox();
  const from = {x: Math.round(box.x + box.width * .47), y: Math.round(box.y + box.height * .64)};
  const sample = page.evaluate(() => new Promise(resolve => {
    const times = []; let last;
    const frame = now => { if (last !== undefined) times.push(now-last); last=now;
      if (times.length < 45) requestAnimationFrame(frame); else {
        const sorted = [...times].sort((a,b)=>a-b);
        resolve({ frames: times.length, medianMs: sorted[22], p95Ms: sorted[42], maxMs: sorted.at(-1) });
      }
    }; requestAnimationFrame(frame);
  }));
  await page.mouse.move(from.x,from.y); await page.mouse.down();
  await page.mouse.move(from.x+55,from.y+15,{steps:10}); await page.mouse.up(); await page.mouse.wheel(0,-80);
  return sample;
}
async function snapMap(page, picture) {
  const clip = await map(page).locator('canvas').screenshot();
  const pixels = await page.evaluate(async png => {
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
    const c = document.createElement('canvas'); c.width = 64; c.height = 48; const ctx = c.getContext('2d');ctx.drawImage(img,0,0,64,48);
    const rgb = ctx.getImageData(0,0,64,48).data, set = new Set();
    for(let i=0;i<rgb.length;i+=4) set.add((rgb[i]>>3)+':'+(rgb[i+1]>>3)+':'+(rgb[i+2]>>3));
    return set.size;
  }, clip.toString('base64'));
  assert(pixels > 12, 'Blank map in ' + picture); await image(page,picture);
}
try {
  watch(gm); host.searchParams.set('verify25d','1');
  if (room.managerSecret && phase !== 'play') {
    const management = await browser.newContext();
    await management.addCookies([{ url: room.origin, name: 'rpgmap_manager', value: room.managerSecret, httpOnly:true, sameSite:'Strict' }]);
    const setup = await management.newPage();
    await setup.goto(room.origin + '/setup');
    await setup.getByRole('button',{name:'进入游戏',exact:true}).first().click();
    await active(setup,'gm'); await management.close();
    mark('World manager continues the active test world');
  }
  const start = performance.now();
  if (phase === 'play') host.searchParams.set('mapView','25d');
  await gm.goto(host.href); await active(gm,'gm');
  results.perf.coldGmReadyMs = Math.round(performance.now() - start);
  await seed(gm);
  mark('Authenticated GM and seeded isolated room');
  if (phase === 'play') {
    await map(gm).locator('canvas').waitFor();
    assert.equal(await gm.evaluate(()=>location.hash),'');
    assert(await gm.evaluate(id=>!!document.querySelector('#app')?.rpgMapApp.tokens.get(id),tokenId));
    const guest=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
    const check=await guest.newPage();watch(check);
    await check.goto(room.origin+'/?mapView=25d');
    await check.locator('[data-mp-login-form]').waitFor();
    assert.equal(await check.locator('[name=role]').inputValue(),'player');
    await guest.close();mark('Trial host auto-enters the 2.5D table and a fresh guest sees the player entry form');
  }
  if (phase !== 'play') {
    await showMap(gm,'市街');
    results.perf.startToMarketMs = Math.round(performance.now() - start);
    await snapMap(gm,'01-gm-market');
    results.perf.panZoom = await frameSample(gm);
    if (city) {
      const select = map(gm).getByRole('combobox',{name:'定位街区'});
      const districts = ['yamen','barracks','craft','granary','exchange','residences','shrine','pass','eastGate','southGate','westGate','ferry','city'];
      for (const id of districts) {
        await select.selectOption(id);
        await gm.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await snapMap(gm,'district-'+id);
      }
      await gm.setViewportSize({width:390,height:844});
      await select.selectOption('residences');
      await snapMap(gm,'district-residences-mobile');
      assert(await gm.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await gm.setViewportSize({width:1600,height:1000});
      mark('13 full-city camera positions rendered in GM room; 390px district navigation passed');
    }
    await showMap(gm,'北门');
    const playerCtx = await browser.newContext({ viewport:{width:1280,height:900}, hasTouch:true });
    const player = await playerCtx.newPage(); watch(player);
    await player.goto(room.origin + '/?verify25d=1');
    const login = player.locator('[data-mp-login-form]');
    await player.waitForSelector('.multiplayer-toolbar');
    if (!await login.isVisible()) await player.locator('.multiplayer-toolbar').click();
    await login.waitFor(); await image(player,'02-player-join');
    await login.locator('[name=role]').selectOption('player');
    await login.locator('[name=name]').fill('北门旅客');
    await login.locator('[name=joinCode]').fill(room.joinCode);
    await login.locator('[type=submit]').click();
    const pending = gm.locator('[data-mp-pending-form]').filter({hasText:'北门旅客'}).first();
    if (!await gm.locator('[data-mp-dashboard]').isVisible()) await gm.locator('.multiplayer-toolbar').click();
    await pending.waitFor();
    if (phase === 'after') {
      await player.locator('[data-mp-waiting]').waitFor(); await image(player,'02b-waiting');
      await pending.locator('[data-mp-decline]').click();
      await login.locator('[data-mp-join-status]').waitFor();
      await image(player,'02c-declined');
      await login.locator('[name=name]').fill('北门旅客');
      await login.locator('[name=joinCode]').fill(room.joinCode);
      await login.locator('[type=submit]').click(); await pending.waitFor();
      mark('GM declined, Player saw the reason and successfully reapplied');
    }
    await pending.locator('[name=defaultActorId]').selectOption(traveller);
    await pending.locator('[type=submit]').click(); await active(player,'player');
    await gm.locator('[data-mp-dashboard] [data-mp-close]').click();
    if (await player.locator('[data-mp-close]').isVisible()) await player.locator('[data-mp-close]').click();
    mark('New independent player joined through the form and GM approved ownership');
    await showMap(player,'市街');
    if (phase === 'after') {
      await player.locator('[data-locate-own-token]').click();
      await player.waitForFunction(id=>document.querySelector('#app').rpgMapApp.selection.getPrimaryTokenId()===id,tokenId);
      mark('Player found the assigned traveler through the live toolbar');
    } else await player.evaluate(id => document.querySelector('#app').rpgMapApp.vision.setSource(id), tokenId);
    const icon = map(player).getByRole('button',{name, exact:true}); await icon.click();
    await player.setViewportSize({width:390,height:844});
    await showMap(player,'市街');
    assert(await player.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await snapMap(player,'03-mobile-traveler');
    if (phase === 'after') {
      const moveButton=player.locator('.ui-current-card .ui-actions button[aria-label="移动"]');
      assert(await moveButton.evaluate(node=>node.getBoundingClientRect().bottom <= document.querySelector('.panel-stack').getBoundingClientRect().bottom));
      await moveButton.tap({timeout:5000});
      assert.equal(await player.evaluate(()=>document.querySelector('#app').rpgMapApp.getTool()),'token-move');
      mark('Mobile player reached the move tool without scrolling');
    }
    await player.setViewportSize({width:1280,height:900});
    async function walk(waypoints) {
      return player.evaluate(async ({id,waypoints}) => {
      const api = document.querySelector('#app').rpgMapApp;
      for(const [x,y] of waypoints) {
        const result=await api.movement.moveTokenTo(id,{x,y,elevationMeters:0});
        if(result?.valid===false) throw new Error('Walk blocked at '+x+','+y+': '+(result.reason||result.message));
      }
      },{id:tokenId,waypoints});
    }
    await walk([[3350.5,1960.5],[3390.5,1740.5],[3364.5,1577.5]]);
    mark('Market to north gate under player movement authority');
    await player.waitForFunction(id=>document.querySelector('#app').rpgMapApp.tokens.get(id)?.y === 1577.5,tokenId);
    await showMap(player,'北门');
    const has = id=>player.evaluate(id=>Boolean(document.querySelector('#app').rpgMapApp.tokens.get(id)),id);
    assert(!await has(passenger) && !await has(concealed)); await snapMap(player,'04-player-gate-closed');
    if (phase === 'after') {
      const point = await map(gm).evaluate(node=>node.projectMap25dPoint(3364,45,1546));
      await gm.mouse.click(point.x,point.y);
      await gm.locator('[data-interaction-action="open"]:visible').waitFor();
      assert.equal(await gm.locator('[data-feature-technical]:visible').evaluate(node=>node.open),false);
      await image(gm,'04b-gm-gate-inspector');
      await gm.locator('[data-interaction-action="open"]:visible').click();
    } else await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.interaction.open('gate-north'));
    await map(player).getByRole('button',{name:'城外客商',exact:true}).waitFor();
    assert(!await has(concealed)); await snapMap(player,'05-player-gate-open');
    mark('Gate changes exposed the public merchant, never the GM-only character');
    await icon.click(); await player.evaluate(id=>document.querySelector('#app').rpgMapApp.movementUi.begin(id),tokenId);
    const position = await map(player).evaluate(node=>node.projectMap25dPoint(3364.5,0,1518.5));
    await player.mouse.click(position.x,position.y);
    await player.bringToFront();
    const moveFrames=player.evaluate(()=>new Promise(resolve=>{
      const frames=[];let last;
      const sample=t=>{if(last!==undefined)frames.push(t-last);last=t;
        if(frames.length<36)requestAnimationFrame(sample);else {frames.sort((a,b)=>a-b);resolve({frames:frames.length,medianMs:frames[18],p95Ms:frames[34]});}};
      requestAnimationFrame(sample);
    }));
    await map(player).getByRole('button',{name:'确认移动',exact:true}).click();
    await gm.waitForFunction(id=>Math.abs(document.querySelector('#app').rpgMapApp.tokens.get(id)?.y -1518.5)<1,tokenId);
    results.perf.playerMovement=await moveFrames;
    await player.getByRole('button',{name:'返回 2D 地图',exact:true}).click();
    assert(await player.evaluate(id=>Math.abs(document.querySelector('#app').rpgMapApp.tokens.get(id).y-1518.5)<1,tokenId));
    await showMap(player,'北门');
    await walk([[3445.5,1480.5],[3498.5,1430.5],[3538.5,1332.5]]);
    const quayY = await player.evaluate(id=>document.querySelector('#app').rpgMapApp.tokens.get(id).y,tokenId);
    assert(Math.abs(quayY-1332.5)<1,'Player did not reach pontoon landing');
    mark('Player reached the river landing');
    await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.interaction.close('gate-north'));
    mark('Player moved through the gate; GM and 2D position agreed');
    if (phase === 'after') { results.tactics=await checkNorthgateTactics(gm,{worldId:room.worldId,outputDirectory:output}); mark('Marker editing, area cancellation, partial wall damage and undo'); }
    if (phase === 'after') {
      await player.evaluate(()=>document.querySelector('#app').rpgMapApp.multiplayer.disconnect());
      await player.locator('[data-game-map25d][data-fog="blocked"]').waitFor();
      assert.equal(await map(player).locator('.map-25d-token').count(),0);
      mark('Disconnected player sees no stale portraits');
    }
    await player.reload(); await player.waitForSelector('.multiplayer-toolbar');
    if (!await player.evaluate(()=>document.querySelector('#app').rpgMapApp.multiplayer.getConnectionState().connected)) {
      const loginAgain=player.locator('[data-mp-login-form]');
      if (!await loginAgain.isVisible()) await player.locator('.multiplayer-toolbar').click();
      await loginAgain.locator('[name=role]').selectOption('player');
      await loginAgain.locator('[name=joinCode]').fill(room.joinCode);
      await loginAgain.locator('[type=submit]').click();
    }
    await active(player,'player'); assert(await has(tokenId) && !await has(concealed));
    assert(await player.evaluate(id=>Object.keys(document.querySelector('#app').rpgMapApp.vision.getExplored('west-market').rows).length>0 && Math.abs(document.querySelector('#app').rpgMapApp.tokens.get(id).y-1332.5)<1,tokenId));
    mark('Saved position, identity and exploration survived full page reload');
  }
  assert.deepEqual(results.errors,[]); results.passed = true;
} catch (error) {
  results.failure = String(error.message).replace(/(gmSecret|playerKey|joinCode)=[^&\s]+/gi,'$1=[redacted]');
  console.error(results.failure); process.exitCode = 1;
} finally {
  await writeFile(path.join(output,'review.json'),JSON.stringify(results,null,2));
  await browser.close();
}
