import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mapPoint, settledRevision, showDistrict } from './northgate-tactical-smoke.mjs';

const desktop = [1600,1000];
const playerDesktop = [1280,900];
const mobile = [390,844];
const market = [3370.5,1774.5,2];
const gate = [3364,1546,2];

async function checkDeskTools(gm,player) {
  await gm.bringToFront();
  const revision = await settledRevision(gm,player);
  const toggle = gm.locator('[data-inspector-toggle]');
  const width = () => gm.locator('#map').evaluate(node=>node.clientWidth);
  const expanded = await width();
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert(await width()>expanded,'Closing the inspector did not widen the map');
  await toggle.click();
  await gm.locator('.ui-current-card:visible').waitFor();
  assert.equal(await width(),expanded);
  const scale = gm.locator('[data-ui-scale]');
  await scale.waitFor({state:'visible'});
  const metric = async () => {
    const reading = await scale.evaluate(el=>[parseFloat(el.textContent),parseFloat(el.style.width)]);
    const pixelsPerMeter = await gm.evaluate(()=>{
      const api=document.querySelector('#app').rpgMapApp;
      return 2**api.map.getZoom()/api.mapPackage.metersPerUnit;
    });
    assert(Math.abs(reading[0]*pixelsPerMeter-reading[1])<.5,'Scale does not match the map');
  };
  await metric();
  const zoom = () => gm.evaluate(()=>document.querySelector('#app').rpgMapApp.map.getZoom());
  const initial = await zoom();
  const zoomClick = async direction=>{
    const event = await gm.evaluateHandle(()=>{
      const state={ended:false};
      document.querySelector('#app').rpgMapApp.map.once('zoomend',()=>{state.ended=true;});
      return state;
    });
    await gm.locator('[data-ui-zoom-'+direction+']').click();
    await gm.waitForFunction(state=>state.ended,event,{timeout:5000});
    await event.dispose();
    await metric();
  };
  await zoomClick('out');
  assert(await zoom()<initial);
  await zoomClick('in');
  assert.equal(await zoom(),initial);
  const ruler = gm.locator('.ui-ruler-tool'), tokenRuler = gm.locator('.ui-token-ruler-tool');
  assert(!await tokenRuler.isVisible());
  await ruler.click();
  await tokenRuler.click();
  const target = await mapPoint(gm,market[0]+30,market[1]-10);
  await gm.mouse.move(target.x,target.y);
  await gm.mouse.click(target.x,target.y);
  await gm.locator('#map .rpgmap-path-total-label').first().waitFor();
  await gm.keyboard.press('Escape');
  await gm.locator('#map .rpgmap-path-total-label').first().waitFor({state:'detached'});
  if (!await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.measurement.isActive())) await ruler.click();
  await gm.locator('[data-main-tool="inspect"]').click();
  assert(await gm.evaluate(()=>{
    const api=document.querySelector('#app').rpgMapApp;
    return api.getTool()==='inspect' && !api.measurement.isActive();
  }),'Inspection must turn off measurement');
  assert.equal(await gm.locator('.toolbar button.active:visible').count(),1,'Expected only the inspection tool active');
  assert(await gm.locator('[data-main-tool="inspect"].active').isVisible());
  assert(!await tokenRuler.isVisible());
  await gm.locator('[data-main-tool="pan"]').click();
  assert.equal(await settledRevision(gm,player),revision,'Camera or measurement modified the World');
  return {inspector:true,zoom:true,tokenMeasure:true};
}

async function checkMobileDrawer(gm,player,tokenId,frame) {
  await player.bringToFront();
  const revision = await settledRevision(gm,player);
  const heights = {};
  const change = async (size,step)=>{
    if (step) await player.locator('[data-desk-step="'+step+'"]').tap();
    const drawer = player.locator('.sidebar[data-desk-size="'+size+'"]:visible');
    await drawer.waitFor({timeout:6000});
    await drawer.evaluate(async el=>{
      await Promise.all(el.getAnimations().filter(a=>a.effect.getTiming().iterations===1).map(a=>a.finished.catch(()=>{})));
    });
    heights[size] = (await drawer.boundingBox()).height;
    assert(await player.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  };
  await change('compact');
  await change('half','up');
  await frame(player,'player-market-half',mobile,market);
  await change('full','up');
  await frame(player,'player-market-full',mobile,market);
  assert(heights.compact < heights.half && heights.half < heights.full,'Drawer sizes did not increase');
  await change('half','down');
  const move = player.locator('.ui-current-card .ui-actions button[aria-label="移动"]');
  await move.tap();
  await change('compact');
  await player.waitForFunction(()=>document.querySelector('#app').rpgMapApp.getTool()==='token-move');
  const idle = ()=>player.waitForFunction(()=>{
    const api=document.querySelector('#app').rpgMapApp;
    return api.getTool()!=='token-move' && api.movementUi.getState().phase==='idle';
  });
  await player.locator('.ui-current-card .ui-actions button[aria-label="取消移动"]').tap();
  await idle();
  await move.tap();
  await player.keyboard.press('Escape');
  await idle();
  for (const page of [gm,player]) {
    const location=await page.evaluate(id=>{
      const token=document.querySelector('#app').rpgMapApp.tokens.get(id);
      return [token.x,token.y];
    },tokenId);
    assert.deepEqual(location,market.slice(0,2),'Cancelled movement changed position');
  }
  assert.equal(await settledRevision(gm,player),revision,'Cancelling movement changed the World');
  if (await player.locator('.ui-sheet-handle').isVisible()) await player.locator('.ui-sheet-handle').tap();
  await player.locator('.sidebar').waitFor({state:'hidden'});
  await player.locator('[data-locate-own-token]').tap();
  await player.waitForFunction(id=>document.querySelector('#app').rpgMapApp.selection.getPrimaryTokenId()===id,tokenId);
  await change('compact');
  return {heights,cancel:true,locate:true};
}

// Overlap two real, differently projected NPCs with the PC for this check only.
async function checkStack(gm,player,tokenId,concealed) {
  const merchant = 'northgate-review-merchant-token';
  const original = await gm.evaluate(ids=>ids.map(id=>{
    const {x,y,elevationMeters}=document.querySelector('#app').rpgMapApp.tokens.get(id);
    return {tokenId:id,x,y,elevationMeters};
  }),[merchant,concealed]);
  const place = async positions=>{
    await settledRevision(gm,player);
    await gm.evaluate(async positions=>{
      const api=document.querySelector('#app').rpgMapApp;
      const sceneId=api.world.get().activeSceneId;
      await api.world.performOperations(positions.map(payload=>({type:'token.reposition',payload:{...payload,sceneId}})));
    },positions);
    await settledRevision(gm,player);
  };
  try {
    await place(original.map(item=>({...item,x:market[0],y:market[1]})));
    for (const page of [gm,player]) {
      await page.bringToFront();
      const front = page.locator('#map .rpg-token-v2[data-stack]').first();
      const picker = page.locator('.token-stack-picker:visible');
      await page.waitForFunction(ids=>{
        const api=document.querySelector('#app').rpgMapApp;
        return ids.every(id=>api.tokens.get(id)?.x===3370.5 && !api.renderer.isTokenMoving(id));
      },page===gm?[merchant,concealed]:[merchant]);
      await front.waitFor({timeout:6000});
      const source = () => page.evaluate(()=>document.querySelector('#app').rpgMapApp.vision.getSource());
      const before = await source();
      await front.click();
      await picker.waitFor({timeout:5000});
      assert.equal(await source(),before,'Opening the stack changed the vision source');
      const labels = await picker.locator('button').allTextContents();
      assert.equal(labels.length,page===gm ? 3 : 2,'Picker must use only the visible projection');
      for (const name of ['西市行旅','城外客商']) assert(labels.some(label=>label.includes(name)));
      assert.equal(labels.some(label=>label.includes('隐匿信使')),page===gm);
      await page.keyboard.press('Escape');
      await picker.waitFor({state:'hidden'});
      await front.press(page===gm?'Enter':'Space');
      await picker.waitFor({timeout:5000});
      await picker.getByRole('button',{name:/西市行旅/}).click();
      await picker.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>document.querySelector('#app').rpgMapApp.selection.getPrimaryTokenId()),tokenId);
    }
  } finally {
    await place(original);
  }
  await player.waitForFunction(id=>!document.querySelector('#app').rpgMapApp.tokens.get(id),merchant);
  return {gm:3,player:2,keyboard:true};
}

export async function createDeskReview({gm,player,tokenId,concealed,output,mapVersion,baseline}) {
  const directory = path.join(output,'desk');
  await mkdir(directory,{recursive:true});
  const report = {mapVersion,baseline,frames:[]};
  const icon = page=>page.locator('#map .rpg-token-v2-core[data-token-id="'+tokenId+'"]');
  const frame = async (page,id,[width,height],[x,y,zoom],selected=true)=>{
    await page.bringToFront();
    await page.setViewportSize({width,height});
    await showDistrict(page,x,y,zoom);
    const role = page===gm?'gm':'player';
    if (selected) {
      await page.locator('.ui-current-card:visible').waitFor({timeout:6000});
      await icon(page).locator('img').evaluate(img=>img.decode());
    }
    const result = await page.evaluate(async ({tokenId,concealed})=>{
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const api=document.querySelector('#app').rpgMapApp;
      const state=api.multiplayer.getConnectionState();
      const center=api.map.getCenter();
      const sidebar=document.querySelector('.sidebar');
      const bounds=sidebar.getBoundingClientRect();
      return {
        role:state.session?.role,connected:state.connected,
        selected:api.selection.getPrimaryTokenId()===tokenId,privateVisible:!!api.tokens.get(concealed),
        center:[center.lng,api.mapPackage.height-center.lat],zoom:api.map.getZoom(),
        overflow:document.documentElement.scrollWidth-innerWidth,
        sidebar:{size:sidebar.dataset.deskSize,width:bounds.width,height:bounds.height},
      };
    },{tokenId,concealed});
    assert(result.connected && result.role===role,id+' session');
    assert.equal(result.overflow,0,id+' page overflow');
    assert.equal(result.zoom,zoom,id+' zoom');
    assert(Math.hypot(result.center[0]-x,result.center[1]-y)*2**zoom<=2,id+' camera');
    if (selected) assert(result.selected,id+' selection');
    if (role==='player') assert(!result.privateVisible,id+' GM-only token');
    assert.equal(await page.locator('[data-mp-dashboard]:visible,[data-mp-login-form]:visible,.multiplayer-key-value:visible').count(),0);
    const file = id+'.png';
    await page.screenshot({path:path.join(directory,file),mask:[page.locator('input[name="joinCode"],input[name="gmSecret"],input[name="playerKey"]')]});
    report.frames.push({id,file,width,height,...result});
    await writeFile(path.join(directory,'index.json'),JSON.stringify(report,null,2));
  };

  return {
    async market() {
      await gm.bringToFront();
      await showDistrict(gm,...market);
      await icon(gm).click();
      await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.vision.setSource(null));
      for (const size of [desktop,[1920,1080],[1280,720]]) {
        await frame(gm,'gm-market-'+size.join('x'),size,market);
      }
      await frame(player,'player-market-1280x900',playerDesktop,market);
      if (!baseline) {
        report.tools = await checkDeskTools(gm,player);
        report.stack = await checkStack(gm,player,tokenId,concealed);
      }
      await frame(player,'player-market-390x844',mobile,market);
      if (!baseline) report.drawer = await checkMobileDrawer(gm,player,tokenId,frame);
      await player.setViewportSize({width:playerDesktop[0],height:playerDesktop[1]});
      await gm.setViewportSize({width:desktop[0],height:desktop[1]});
      await gm.evaluate(()=>document.querySelector('#app').rpgMapApp.selection.clear());
      await showDistrict(gm,...gate);
    },
    async gate(open) {
      await frame(player,open?'player-gate-open':'player-gate-closed',playerDesktop,gate);
      if (open) await frame(gm,'gm-gate-open',desktop,gate,false);
    },
    async quay() {
      await frame(player,'player-quay',playerDesktop,[3538,1332,2]);
      await frame(gm,'gm-bridge',desktop,[3515,1086,.5],false);
      return report;
    },
  };
}
