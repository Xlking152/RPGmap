import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { checkNorthgateTactics, mapPoint, showDistrict } from './northgate-tactical-smoke.mjs';
import { readUiReviewOptions } from './ui-review-options.mjs';
import { measureRoomTransfers } from './city-room-transfers.mjs';
import { checkCityMotion, checkPlayerMotion } from './city-street-check.mjs';

const requested = process.argv[2];
const city = requested === 'city-check' || requested === 'city-play';
const phase = city ? requested === 'city-check' ? 'after' : 'play' : requested;
assert(['before', 'after', 'play'].includes(phase), 'Specify before, after, or play');
const root = path.resolve(import.meta.dirname, '..');
const transferOnly = process.argv.includes('--transfer-only');
assert(!transferOnly || requested === 'city-check', 'Transfer-only sampling requires an isolated city-check room');
const compare = process.argv.includes('--compare');
const atlas = process.argv.includes('--atlas');
const suiteOnly = process.argv.includes('--suite-only');
const suite = suiteOnly || process.argv.includes('--review-suite');
const desk = suite || process.argv.includes('--desk');
const cityRegression = desk || atlas || process.argv.includes('--city-regression');
const roomArgs = process.argv.slice(3).filter(arg => !['--transfer-only','--compare','--atlas','--city-regression','--desk','--review-suite','--suite-only'].includes(arg));
const { sessionName, mapVersion } = readUiReviewOptions(city ? ['--city', requested.slice(5), ...roomArgs] : ['--northgate',phase]);
assert(!compare || (requested === 'city-check' && sessionName !== 'city-check'), 'Comparison is restricted to isolated city check runs');
const candidate = ['1.1.3','1.1.4','1.1.5'].includes(mapVersion);
assert(!cityRegression || candidate && requested === 'city-check' && !transferOnly, 'Atlas requires an isolated full city check');
assert(!desk || ['1.1.4','1.1.5'].includes(mapVersion), 'Desk review requires the full-city map');
assert(!suite || sessionName.startsWith('city-check-'), 'An isolated check run is required');
const market = candidate || compare ? [3370.5,1774.5] : [3268.5,2195.5];
const directory = path.join(root, 'output', sessionName);
const room = JSON.parse(await readFile(path.join(directory, 'session.json'), 'utf8'));
const host = new URL(room.hostUrl);
assert.equal(host.hostname, '127.0.0.1');
assert.equal(host.origin, room.origin);
assert.equal(path.resolve(room.dataRoot), path.join(directory, 'data'));
const health = await (await fetch(room.origin + '/api/health')).json();
assert.equal(health.world.worldId, room.worldId);
assert.equal(health.world.mapPackage.version, mapVersion);
const output = path.join(root, 'output', 'playwright', sessionName);
await mkdir(output, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.RPGMAP_PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const gm = await ctx.newPage();
const results = { phase, mapVersion, passed: false, errors: [], checks: [], frames: {}, perf: {} };
function watch(page) {
  page.on('pageerror', error => results.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') results.errors.push(message.text().replace(/[#?].*$/g,'')); });
  page.on('response', response => { if (response.status() >= 400) results.errors.push(response.status() + ' ' + new URL(response.url()).pathname); });
}
const mark = label => { results.checks.push(label); console.log(label); };
const map = page => page.locator('#map.leaflet-container');
const active = (page, role) => page.waitForFunction(role => {
  const conn = document.querySelector('#app')?.rpgMapApp?.multiplayer.getConnectionState();
  return conn?.session?.role === role && conn.connected && conn.session.identityStatus === 'active' && !conn.applyingRemote;
}, role, { timeout: 55000 });
async function showMap(page, target) {
  await map(page).locator('[data-feature-id="gate-north"]').first().waitFor({state:'attached'});
  const [x,y] = target === '北门' ? [3364,1546] : market;
  await showDistrict(page,x,y);
}
const image = async (page, name) => {
  // An input in a collapsed details can still report a layout box to the screenshot mask.
  const inputs = page.locator('input:is([name="joinCode"],[name="gmSecret"],[name="playerKey"]):visible');
  const mask = [page.locator('.multiplayer-key-value:visible')];
  for (const input of await inputs.all()) if (await input.inputValue()) mask.push(input);
  await page.screenshot({ path: path.join(output, name + '.png'), maskColor:'#e8edef', mask });
};
const traveller = 'northgate-review-traveler', tokenId = traveller + '-token';
const passenger = 'northgate-review-merchant-token', concealed = 'northgate-review-private-token';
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
  }, { worldId: room.worldId, title: city ? '兰州纪事 · 全城' : '西市集结 · 北门之行', forPlay:phase === 'play', portrait, seeds: [[traveller,'西市行旅',...market,'pc','party'],
    ['northgate-review-merchant','城外客商',3364.5,1508.5,'npc','public'],['northgate-review-private','隐匿信使',3368.5,1574.5,'npc','gm']] });
}
async function frameSample(page) {
  await page.bringToFront();
  const box = await map(page).boundingBox();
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
// A committed destination can lead the animated icon and the LOS worker by many frames.
// Sample the location actually painted rather than an arbitrary timeout after the ACK.
function travellerFrame(id) {
  const api = document.querySelector('#app').rpgMapApp;
  const token = api.tokens.get(id);
  const point = api.renderer.getVisualTokenPoint(id);
  const source = api.vision.getFeedbackState()?.source ?? api.vision.getVisibleRegion();
  const avatar = document.querySelector('#map .rpg-token-v2-core[data-token-id="' + id + '"] img');
  const rect = avatar?.getBoundingClientRect();
  const label = [...document.querySelectorAll('#map .token-v2-name-label')].find(el => el.textContent === token?.name);
  const nameBox = label?.getBoundingClientRect();
  const container = api.map.getContainer().getBoundingClientRect();
  const pixel = api.map.latLngToContainerPoint([api.mapPackage.height-token.y,token.x]);
  const near = other => other && Math.hypot(other.x-token.x,other.y-token.y)<0.05;
  const inside = box => box && box.width>0 && box.height>0 && box.left>=container.left && box.right<=container.right
    && box.top>=container.top && box.bottom<=container.bottom;
  const atDestination = !!rect && Math.hypot(rect.left+rect.width/2-container.left-pixel.x,rect.top+rect.height/2-container.top-pixel.y)<2;
  const moving = api.renderer.isTokenMoving(id);
  const ready = !moving && near(point) && near(source) && atDestination && avatar.complete && avatar.naturalWidth>0
    && inside(rect) && inside(nameBox) && nameBox.bottom <= rect.top && api.selection.getPrimaryTokenId()===id;
  return { ready:Boolean(ready), moving, destination:[token.x,token.y], visual:point && [point.x,point.y],
    source:source && [source.x,source.y], avatarWidth:rect?.width, labelWidth:nameBox?.width };
}
async function snapPlayer(page, picture) {
  const first = await page.evaluate(travellerFrame,tokenId);
  const started = performance.now();
  let frame = first;
  while (!frame.ready) {
    assert(performance.now()-started < 15000,'Player frame not settled: '+picture+' '+JSON.stringify(frame));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    frame = await page.evaluate(travellerFrame,tokenId);
  }
  results.frames[picture] = { first, settled:frame, elapsedMs:Math.round(performance.now()-started) };
  await snapMap(page,picture);
}
async function snapMap(page, picture) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const clip = await map(page).screenshot();
  const pixels = await page.evaluate(async png => {
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
    const c = document.createElement('canvas'); c.width = 64; c.height = 48; const ctx = c.getContext('2d');ctx.drawImage(img,0,0,64,48);
    const rgb = ctx.getImageData(0,0,64,48).data, set = new Set();
    for(let i=0;i<rgb.length;i+=4) set.add((rgb[i]>>3)+':'+(rgb[i+1]>>3)+':'+(rgb[i+2]>>3));
    return set.size;
  }, clip.toString('base64'));
  assert(pixels > 12, 'Blank map in ' + picture); await image(page,picture);
}
async function reviewRoom() {
  watch(gm);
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
  await gm.goto(host.href); await active(gm,'gm');
  results.perf.coldGmReadyMs = Math.round(performance.now() - start);
  await seed(gm);
  mark('Authenticated GM and seeded isolated room');
  if (candidate && phase === 'after') {
    await map(gm).locator('[data-feature-id="gate-north"]').first().waitFor({state:'attached'});
    await snapMap(gm,'00-gm-entry');
    results.initialCamera = await gm.evaluate(()=>{
      const {map,mapPackage} = document.querySelector('#app').rpgMapApp;
      const bounds = mapPackage.initialView?.bounds || mapPackage.initialView;
      const [x1,y1,x2,y2] = bounds;
      const center = map.getCenter();
      const target = map.latLngToContainerPoint([mapPackage.height-(y1+y2)/2,(x1+x2)/2]);
      const size = map.getSize();
      return { bounds, actual:[center.lng,mapPackage.height-center.lat], zoom:map.getZoom(),
        offsetPixels:[target.x-size.x/2,target.y-size.y/2] };
    });
    assert.deepEqual(results.initialCamera.bounds,[3080,1545,3660,1875]);
    assert(Math.hypot(...results.initialCamera.offsetPixels)<=2,'Initial camera shifted after workbench layout');
    mark('GM entered directly at the configured market camera after toolbar and inspector layout');
  }
  if (phase === 'play') {
    await map(gm).locator('[data-feature-id="gate-north"]').first().waitFor({state:'attached'});
    assert.equal(await gm.evaluate(()=>location.hash),'');
    assert(await gm.evaluate(id=>!!document.querySelector('#app')?.rpgMapApp.tokens.get(id),tokenId));
    const guest=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
    const check=await guest.newPage();watch(check);
    await check.goto(room.origin);
    await check.locator('[data-mp-login-form]').waitFor();
    assert.equal(await check.locator('[name=role]').inputValue(),'player');
    await guest.close();mark('Trial host opens the 2D table and a fresh guest sees the player entry form');
  }
  if (phase !== 'play') {
    await showMap(gm,'市街');
    results.perf.startToMarketMs = Math.round(performance.now() - start);
    await snapMap(gm,'01-gm-market');
    if (city) {
      await showDistrict(gm,...market,1);
      await snapMap(gm,'01b-gm-market-wide');
      await showMap(gm,'市街');
    }
    results.perf.panZoom = await frameSample(gm);
    if (candidate) {
      await showMap(gm,'市街');
      results.street = { gm:await checkCityMotion(gm) };
      mark('Ambient motion renders independently; the local switch pauses and resumes it');
    }
    if (city) {
      await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.resetView(false));
      if (candidate) {
        await snapMap(gm,'00-gm-default');
        // Keep the old city overview camera for comparison even when the room opens at the market.
        await gm.evaluate(()=>{
          const {map, mapPackage} = document.querySelector('#app').rpgMapApp;
          map.fitBounds([[mapPackage.height-4700,250],[mapPackage.height-150,5750]],{padding:[24,24],animate:false});
        });
      }
      await snapMap(gm,'district-city');
      await gm.setViewportSize({width:390,height:844});
      await showMap(gm,'北门');
      await snapMap(gm,'district-north-mobile');
      assert(await gm.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await gm.setViewportSize({width:1600,height:1000});
      mark('2D full-city overview and 390px gate close-up rendered without overflow');
    }
    await showMap(gm,'北门');
    const playerCtx = await browser.newContext({ viewport:{width:1280,height:900}, hasTouch:true });
    const player = await playerCtx.newPage(); watch(player);
    await player.goto(room.origin);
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
    const icon = map(player).locator('.rpg-token-v2-core[data-token-id="' + tokenId + '"]');
    await icon.waitFor();
    const deskReview = desk ? await (await import('./desk-review.mjs')).createDeskReview({
      gm, player, tokenId, concealed, output, mapVersion, baseline:sessionName === 'city-check-deskold',
    }) : null;
    if (deskReview) {
      await deskReview.market();
      mark('Checked GM and Player selection on desktop sizes and 390px');
    }
    if (phase === 'after') {
      await showMap(player,'市街');
      await snapPlayer(player,'03-desktop-traveler');
      if (candidate) {
        results.street.player = await checkPlayerMotion(gm,player,tokenId);
        mark('The same player sees street motion with precise vision, never with vague-only vision');
      }
    }
    await player.setViewportSize({width:390,height:844});
    await showMap(player,'市街');
    assert(await player.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (phase === 'after') await snapPlayer(player,'03-mobile-traveler');
    else await snapMap(player,'03-mobile-traveler');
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
    if (!candidate && !compare) await walk([[3350.5,1960.5]]);
    await walk([[3390.5,1740.5],[3364.5,1577.5]]);
    mark('Market to north gate under player movement authority');
    await player.waitForFunction(id=>document.querySelector('#app').rpgMapApp.tokens.get(id)?.y === 1577.5,tokenId);
    await showMap(player,'北门');
    const has = id=>player.evaluate(id=>Boolean(document.querySelector('#app').rpgMapApp.tokens.get(id)),id);
    assert(!await has(passenger) && !await has(concealed));
    if (phase === 'after') await snapPlayer(player,'04-player-gate-closed');
    else await snapMap(player,'04-player-gate-closed');
    if (deskReview) await deskReview.gate(false);
    if (phase === 'after') {
      await gm.locator('[data-main-tool="inspect"]').click();
      // The centre is the live toggle. Inspect the gate body beside it first.
      const point = await mapPoint(gm,3334,1546);
      await gm.mouse.click(point.x,point.y);
      await gm.locator('[data-interaction-action="open"]:visible').waitFor();
      assert.equal(await gm.locator('[data-feature-technical]:visible').evaluate(node=>node.open),false);
      await image(gm,'04b-gm-gate-inspector');
      await gm.locator('[data-interaction-action="open"]:visible').click();
    } else await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.interaction.open('gate-north'));
    await map(player).locator('.rpg-token-v2-core[data-token-id="' + passenger + '"]').waitFor();
    assert(!await has(concealed));
    if (phase === 'after') await snapPlayer(player,'05-player-gate-open');
    else await snapMap(player,'05-player-gate-open');
    if (deskReview) await deskReview.gate(true);
    mark('Gate changes exposed the public merchant, never the GM-only character');
    await player.bringToFront();
    await player.evaluate(id=>document.querySelector('#app').rpgMapApp.movementUi.begin(id),tokenId);
    // Aim at a 5 m snap centre so the Leaflet click and authoritative position agree.
    const landing = { x:3365.5, y:1520.5 };
    const position = await mapPoint(player,landing.x,landing.y);
    const moveFrames=player.evaluate(()=>new Promise(resolve=>{
      const frames=[];let last;
      const sample=t=>{if(last!==undefined)frames.push(t-last);last=t;
        if(frames.length<36)requestAnimationFrame(sample);else {frames.sort((a,b)=>a-b);resolve({frames:frames.length,medianMs:frames[18],p95Ms:frames[34]});}};
      requestAnimationFrame(sample);
    }));
    await player.mouse.click(position.x,position.y);
    const atLanding = ({id,x,y}) => {
      const token = document.querySelector('#app').rpgMapApp.tokens.get(id);
      return token?.x === x && token?.y === y;
    };
    await gm.waitForFunction(atLanding,{id:tokenId,...landing});
    results.perf.playerMovement=await moveFrames;
    assert(await player.evaluate(atLanding,{id:tokenId,...landing}));
    await showMap(player,'北门');
    await walk([[3445.5,1480.5],[3498.5,1430.5],[3538.5,1332.5]]);
    const quayY = await player.evaluate(id=>document.querySelector('#app').rpgMapApp.tokens.get(id).y,tokenId);
    assert(Math.abs(quayY-1332.5)<1,'Player did not reach pontoon landing');
    if (phase === 'after') {
      await showDistrict(player,3538,1332);
      await snapPlayer(player,'06-player-quay');
      if (deskReview) results.desk = await deskReview.quay();
    }
    mark('Player reached the river landing');
    await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.interaction.close('gate-north'));
    mark('Player moved through the gate; GM and 2D position agreed');
    if (phase === 'after') { results.tactics=await checkNorthgateTactics(gm,{worldId:room.worldId,outputDirectory:output,observer:player}); mark('Marker editing, area cancellation, partial wall damage and undo'); }
    if (phase === 'after') {
      await player.evaluate(()=>document.querySelector('#app').rpgMapApp.multiplayer.disconnect());
      await player.waitForFunction(()=>!document.querySelector('#app').rpgMapApp.multiplayer.getConnectionState().connected);
      assert(!await has(concealed));
      assert.equal(await map(player).locator('.rpg-token-v2-core[data-token-id="' + passenger + '"]').count(),0);
      mark('Disconnected player sees no unapproved or out-of-sight portraits');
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
    if (cityRegression) {
      const { reviewCityAtlas } = await import('./city-atlas-review.mjs');
      results.atlas = await reviewCityAtlas({gm,player,output,tokenId,concealed,mapVersion,mark,atlas});
    }
  }
}
try {
  if (city && phase === 'after' && !suiteOnly) {
    results.perf.transfers = await measureRoomTransfers(browser, { room, waitForGm: page => active(page,'gm') });
    await writeFile(path.join(output,'transfer.json'), JSON.stringify(results.perf.transfers,null,2));
    mark('Cold 2D room loaded the city graphics without any model downloads');
  }
  if (suiteOnly) {
    const previous = JSON.parse(await readFile(path.join(output,'review.json'),'utf8'));
    assert(previous.passed && previous.desk && previous.mapVersion === mapVersion, 'A passing desk review is required');
  } else if (!transferOnly) await reviewRoom();
  if (suite) {
    if (!suiteOnly) await ctx.close();
    const { reviewSuite } = await import('./city-suite-review.mjs');
    results.suite = await reviewSuite({ browser, room, output, watch, active, mark, mapVersion, traveller, tokenId, concealed });
  }
  assert.deepEqual(results.errors,[]); results.passed = true;
} catch (error) {
  results.failure = String(error.message).replace(/(gmSecret|playerKey|joinCode)=[^&\s]+/gi,'$1=[redacted]');
  console.error(results.failure); process.exitCode = 1;
} finally {
  await writeFile(path.join(output,suiteOnly ? 'suite-review.json' : transferOnly ? 'transfer-check.json' : 'review.json'),JSON.stringify(results,null,2));
  await browser.close();
}
