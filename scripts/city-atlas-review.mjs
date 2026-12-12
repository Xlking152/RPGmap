import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cityViewpoints } from '../maps/lanzhou/viewpoints.js';
import { settledRevision, showDistrict } from './northgate-tactical-smoke.mjs';

// Camera centres can be inside a building. These are surveyed ground points,
// not visibility overrides. Every destination is checked by the live map.
const ground = {
  city:[3000,2425], market:[3370,1774], 'gate-north':[3364,1596], 'gate-east':[3930,2152],
  'gate-south':[3128,2960], 'gate-west':[2102,2338], yamen:[2760,2564], temple:[3152,2060],
  barracks:[2535,1805], granary:[3750,1782], stable:[2580,2016], workshop:[2435,2650],
  residences:[3630,2572], bridge:[3515,1086], 'north-bank':[3550,757], fields:[870,2000],
  mountains:[1400,4230], jincheng:[2945,730],
};
const desktop = {width:1600,height:1000};
const mobile = {width:390,height:844};

async function camera(page) {
  return page.evaluate(async ()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const { map,mapPackage } = document.querySelector('#app').rpgMapApp;
    const center = map.getCenter();
    return { x:center.lng,y:mapPackage.height-center.lat,zoom:map.getZoom(),
      width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth };
  });
}

async function fit(page, bounds) {
  await page.evaluate(([left,top,right,bottom])=>{
    const {map,mapPackage} = document.querySelector('#app').rpgMapApp;
    map.invalidateSize({ animate:false });
    map.fitBounds([[mapPackage.height-bottom,left],[mapPackage.height-top,right]],{padding:[24,24],animate:false});
  },bounds);
}

async function checkViewpoints({gm,player,mapVersion}) {
  const selector = '[data-scene-viewpoint], [data-scene-return]';
  assert.equal(await player.locator(selector).count(),0,'Player received GM camera controls');
  if (mapVersion === '1.1.3') {
    assert.equal(await gm.locator(selector).count(),0,'Legacy map exposed locations it does not declare');
    return 0;
  }
  const summary = gm.locator('[data-scene-create-menu] > summary');
  const start = await settledRevision(gm,player);
  const initial = await camera(gm), remote = await camera(player);
  for (const {id,bounds:[left,top,right,bottom]} of cityViewpoints) {
    await summary.click();
    await gm.locator('[data-scene-viewpoint]').selectOption(id);
    const frame = await camera(gm);
    assert(Math.hypot(frame.x-(left+right)/2,frame.y-(top+bottom)/2)*2**frame.zoom<=2,'Camera missed '+id);
    await summary.click();
    await gm.locator('[data-scene-return]').click();
    const back = await camera(gm);
    assert(back.zoom===initial.zoom && Math.hypot(back.x-initial.x,back.y-initial.y)*2**back.zoom<=2,'Camera return missed '+id);
  }
  assert.equal(await settledRevision(gm,player),start,'Camera controls changed World revision');
  assert.deepEqual(await camera(player),remote,'GM camera moved a remote viewer');
  return cityViewpoints.length;
}

async function positionTraveller({gm,player,tokenId},[column,row]) {
  const point = {x:column+.5,y:row+.5,elevationMeters:0};
  await gm.evaluate(async ({tokenId,point})=>{
    const api = document.querySelector('#app').rpgMapApp;
    if (!api.inspectTokenPlacement(tokenId,point).valid) throw new Error('Invalid ground point: '+JSON.stringify(point));
    await api.world.performOperations([{type:'token.reposition',payload:{tokenId,sceneId:api.world.get().activeSceneId,...point}}]);
  },{tokenId,point});
  await player.waitForFunction(({tokenId,point})=>{
    const api=document.querySelector('#app').rpgMapApp;
    const token=api.tokens.get(tokenId);
    const source=api.vision.getFeedbackState()?.source ?? api.vision.getVisibleRegion();
    return token?.x===point.x && token?.y===point.y && !api.renderer.isTokenMoving(tokenId)
      && source?.x===point.x && source?.y===point.y;
  },{tokenId,point},{timeout:12000});
  return point;
}

async function photograph(room) {
  const {gm,player,output,mapVersion,tokenId,concealed} = room;
  const directory = path.join(output,'atlas');
  await mkdir(directory,{recursive:true});
  const rows = [];
  for (const view of cityViewpoints) {
    const {id,bounds} = view;
    assert(/^[a-z0-9-]+$/.test(id) && Object.hasOwn(ground,id));
    const files = {}, cameras = {};
    const snap = async (page,key)=>{
      const frame = await camera(page);
      assert.equal(frame.overflow,0,'Viewport overflow: '+id+' '+key);
      assert.equal(await page.locator('[data-mp-dashboard]:visible,[data-mp-login-form]:visible,.multiplayer-key-value:visible').count(),0);
      files[key] = id+'-'+key+'.jpg';
      cameras[key] = frame;
      await page.screenshot({path:path.join(directory,files[key]),quality:88});
    };
    await gm.bringToFront();
    await gm.setViewportSize(desktop);
    await fit(gm,bounds);
    await snap(gm,'gm');
    const {x,y,zoom} = cameras.gm;
    await showDistrict(gm,x,y,zoom+1);
    await snap(gm,'near');
    await showDistrict(gm,x,y,zoom-1);
    await snap(gm,'far');
    await gm.setViewportSize(mobile);
    await fit(gm,bounds);
    await snap(gm,'mobile');
    await player.bringToFront();
    const point = await positionTraveller(room,ground[id]);
    assert(!await player.evaluate(id=>!!document.querySelector('#app').rpgMapApp.tokens.get(id),concealed));
    await showDistrict(player,point.x,point.y);
    await player.locator('#map .rpg-token-v2-core[data-token-id="'+tokenId+'"] img').waitFor();
    await snap(player,'player');
    rows.push({...view,files,cameras,point});
    await writeFile(path.join(directory,'index.json'), JSON.stringify({mapVersion,rows},null,2));
  }
  await gm.setViewportSize(desktop);
  await gm.bringToFront();
  return rows.length;
}

// Only the resets between routes are GM placements. Each leg is submitted by
// the traveller's independently authenticated session through movement authority.
const routes = {
  north:[[3390,1740],[3364,1577],[3365,1520],[3445,1480],[3498,1430],[3538,1332],[3508,1086],[3460,838],[3444,734]],
  east:[[3350,1960],[3268,2195],[3520,2140],[3690,2210],[3858,2162],[3914,2152],[3976,2141],[4320,2115]],
  west:[[3330,1835],[3120,1840],[3080,1798],[2815,1782],[2545,1816],[2815,1782],[3080,1798],[3120,1840],
    [3330,1835],[3350,1960],[3268,2195],[2860,2285],[2470,2270],[2147,2331],[2086,2338],[2024,2344],[1660,2385]],
  south:[[3350,1960],[3268,2195],[3087,2166],[3190,2420],[3110,2695],[3104,2883],[2900,2830],[2774,2820],
    [2774,2782],[2768,2661],[2774,2782],[2774,2820],[2900,2830],[3104,2883],[3128,2944],[3135,3006],[3050,3210]],
};

async function walkRoutes(room) {
  const {gm,player,tokenId,concealed,mark} = room;
  const completed = {};
  await player.bringToFront();
  for (const [direction,points] of Object.entries(routes)) {
    await settledRevision(gm,player);
    await positionTraveller(room,ground.market);
    const gates = ['gate-'+direction];
    if (direction==='south') gates.push('yamen-gate');
    for (const open of [true,false]) {
      await settledRevision(gm,player);
      for (const gate of gates) {
        const result = await gm.evaluate(({gate,open})=>{
          const api=document.querySelector('#app').rpgMapApp;
          return open ? api.interaction.open(gate) : api.interaction.close(gate);
        },{gate,open});
        assert(result.ok, gate+': '+result.reason);
        await player.waitForFunction(({gate,open})=>document.querySelector('#app').rpgMapApp.interaction.stateForFeature(gate).open===open,{gate,open});
      }
      if (!open) continue;
      await settledRevision(gm,player);
      completed[direction] = await player.evaluate(async ({points,tokenId,concealed})=>{
        const api=document.querySelector('#app').rpgMapApp;
        const visited = [];
        for (const [x,y] of points) {
          const target = {x:x+.5,y:y+.5,elevationMeters:0};
          const move = await api.movement.moveTokenTo(tokenId,target);
          const token = api.tokens.get(tokenId);
          if (!move.committed || token.x!==target.x || token.y!==target.y) {
            throw new Error('Player walk failed at '+[x,y]+': '+move.code+' '+(move.reason||move.message||''));
          }
          if (api.tokens.get(concealed)) throw new Error('GM-only token leaked during movement');
          visited.push([token.x,token.y]);
        }
        return visited;
      },{points,tokenId,concealed});
      const [x,y] = completed[direction].at(-1);
      await gm.waitForFunction(({tokenId,x,y})=>{
        const token=document.querySelector('#app').rpgMapApp.tokens.get(tokenId);
        return token.x===x && token.y===y;
      },{tokenId,x,y});
      await player.waitForFunction(id=>!document.querySelector('#app').rpgMapApp.renderer.isTokenMoving(id),tokenId);
      await showDistrict(player,x,y);
    }
    mark('Player and GM confirmed '+direction+' route: '+points.length+' legs');
  }
  return completed;
}

const targets = ['market-shop-02','gate-north','gate-east','gate-west','gate-south','barracks-02',
  'yamen-main-hall','residence-12','yellow-river-pontoon-bridge'];

async function damageAndRestore({gm,player}) {
  await gm.bringToFront();
  for (const id of targets) {
    await settledRevision(gm,player);
    await gm.evaluate(async id=>{
      const api=document.querySelector('#app').rpgMapApp;
      const inspected = await api.interaction.inspect(id);
      const feature = api.mapPackage.features.find(f=>f.id===id);
      if (!inspected.ok || api.getSelectedFeatureId()!==id || !feature.name) throw new Error('Inspection failed for '+id);
      const [x,y] = feature.center;
      const area = api.sceneAreas.newDraft('circle',{x,y});
      area.destructionTargets = [feature.category];
      const draft = api.sceneAreas.previewDraft(area,{distanceMeters:16,headingDeg:0,angleDeg:60,severeDamage:false,craterEnabled:false});
      if (draft.preview.objectIds.length || draft.preview.clipHits.length!==1 || draft.preview.clipHits[0].featureId!==id) {
        throw new Error('Unexpected partial damage preview for '+id);
      }
      await api.sceneAreas.commitDraft(api.world.get().activeSceneId,draft);
    },id);
    for (const damaged of [true,false]) {
      if (!damaged) {
        await settledRevision(gm,player);
        const restored = await gm.evaluate(id=>document.querySelector('#app').rpgMapApp.interaction.restore(id),id);
        assert(restored.ok,id+': '+restored.reason);
      }
      for (const page of [gm,player]) {
        await page.waitForFunction(({id,damaged})=>{
          const status = document.querySelector('#app').rpgMapApp.interaction.stateForFeature(id);
          return status.damaged===damaged && !status.destroyed;
        },{id,damaged},{timeout:5000});
        await page.locator('#map [data-feature-id="'+id+'"][mask]').first().waitFor({state:damaged?'attached':'detached',timeout:5000});
      }
    }
    await gm.locator('[data-main-tool="aoe"]').click();
    await gm.locator('[data-panel="areas"] [data-area-action="delete"]').click();
    await gm.waitForFunction(()=>!document.querySelector('#app').rpgMapApp.sceneAreas.getSelected());
  }
  return targets;
}

export async function reviewCityAtlas(room) {
  const {gm,player,tokenId,mark} = room;
  for (const page of [gm,player]) {
    await page.evaluate(()=>{
      const api=document.querySelector('#app').rpgMapApp;
      api.setTool('pan');
      api.workbench.setInspectorVisible(false);
    });
  }
  await player.evaluate(id=>document.querySelector('#app').rpgMapApp.vision.setSource(id),tokenId);
  const jumps = await checkViewpoints(room);
  mark('Viewpoint permissions and camera isolation verified');
  const places = room.atlas ? await photograph(room) : 0;
  if (room.atlas) {
    assert(places>=18);
    mark('Captured '+places+' places at near, normal and far zoom plus mobile GM and real player vision');
  }
  const routes = await walkRoutes(room);
  const restored = await damageAndRestore(room);
  mark('Both sessions checked inspection, partial damage masks and restoration of '+restored.length+' city features');
  return {places,jumps,routes,restored};
}
