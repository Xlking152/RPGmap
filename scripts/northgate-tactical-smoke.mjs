import assert from 'node:assert/strict';
import path from 'node:path';

export async function showDistrict(page, x, y, zoom = 2) {
  await page.evaluate(async ([x,y,zoom]) => {
    const api = document.querySelector('#app').rpgMapApp;
    api.map.invalidateSize({ animate:false });
    api.map.setView([api.mapPackage.height - y,x],zoom,{animate:false});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [x,y,zoom]);
}

export async function mapPoint(page, x, y) {
  const point = await page.evaluate(([x,y]) => {
    const api = document.querySelector('#app').rpgMapApp;
    const box = api.map.getContainer().getBoundingClientRect();
    const pixel = api.map.latLngToContainerPoint([api.mapPackage.height - y,x]);
    const result = { x: box.left + pixel.x, y: box.top + pixel.y };
    return document.elementFromPoint(result.x,result.y)?.closest('#map') ? result : null;
  }, [x,y]);
  assert(point, 'The test point must be inside the visible map');
  return point;
}

// Wall edits also trigger server exploration work, flushed at 100 ms intervals.
// Wait for both clients to see a quiet revision before issuing the next command.
export async function settledRevision(page, observer) {
  const revision = () => {
    const state = document.querySelector('#app').rpgMapApp.multiplayer.getConnectionState();
    return state.connected && !state.applyingRemote && !state.pendingOperationCount ? state.revision : null;
  };
  const start = performance.now();
  let previous = null;
  while (performance.now()-start < 10000) {
    const current = await page.evaluate(revision);
    if (current !== null && current === previous && (!observer || await observer.evaluate(revision) === current)) return current;
    previous = current;
    await page.waitForTimeout(200);
  }
  assert.fail('GM and Player did not reach a stable common revision');
}

// All writes go through the same real room the independently signed-in player observes.
export async function checkNorthgateTactics(page, { worldId, outputDirectory, observer }) {
  const isRoom = await page.evaluate(id => {
    const api = document.querySelector('#app')?.rpgMapApp;
    return location.hostname === '127.0.0.1' && Boolean(id) && api?.world.get().id === id
      && api.multiplayer.getConnectionState().session?.role === 'gm';
  }, worldId);
  assert(isRoom, 'Only a named local review World may be used');
  const history = () => page.evaluate(() => {
    const scene = document.querySelector('#app').rpgMapApp.world.getActiveScene();
    return { markers: scene.markers.length, areas: scene.attackAreas.length, events: scene.sceneEvents.length };
  });
  const click = async (x,y) => {
    const point = await mapPoint(page,x,y);
    await page.mouse.click(point.x,point.y);
  };
  const capture = name => page.screenshot({ path:path.join(outputDirectory,'tactical-' + name + '.png') });
  const settled = () => settledRevision(page,observer);
  const before = await history();
  const label = '集合点-' + Date.now().toString(36);
  await page.bringToFront();
  await page.locator('[data-main-tool="pan"]').click();
  if (await page.locator('[data-inspector-toggle]').getAttribute('aria-expanded') === 'false') {
    await page.locator('[data-inspector-toggle]').click();
  }
  await page.locator('[data-ui-panel="markers"]').click();
  await showDistrict(page,3480,1550);
  await capture('intact');
  const form = page.locator('[data-marker-create]');
  await form.locator('[name="name"]').fill(label);
  await form.locator('[type="submit"]').click();
  await click(3436,1588);
  const pin = page.locator('.lightweight-marker-icon').and(page.getByTitle(label,{exact:true}));
  await pin.waitFor();
  const row = page.locator('.marker-list-item').filter({hasText:label});
  await row.locator('[data-marker-move]').click();
  await click(3452,1580);
  await row.getByText(/3452, 1580/).waitFor();
  await settled();
  await page.evaluate(async name => {
    const api = document.querySelector('#app').rpgMapApp;
    const marker = api.markers.list().find(item => item.name === name);
    await api.markers.upsert({...marker, note:'北门会合'});
  },label);
  await row.getByText('北门会合').waitFor();
  assert.equal((await history()).markers,before.markers + 1);
  await row.locator('[data-marker-delete]').click();
  await pin.waitFor({state:'detached'});
  assert.deepEqual(await history(),before);

  await page.locator('[data-main-tool="aoe"]').click();
  await page.locator('[data-new-area-shape="sector"]').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.querySelector('#app').rpgMapApp.sceneAreas.pendingShape()),null);
  assert.deepEqual(await history(),before,'Cancelled targeting changed the World');

  await page.locator('[data-new-area-shape="circle"]').click();
  await showDistrict(page,3490,1540);
  await click(3490,1540);
  const area = page.locator('[data-panel="areas"]');
  const radius = area.locator('[name="radius"]');
  await radius.fill('42');
  await radius.press('Tab');
  await page.waitForFunction(()=>document.querySelector('#app').rpgMapApp.sceneAreas.getSelected()?.radius === 42);
  await area.locator('[name="destructionEnabled"]').check();
  await page.waitForFunction(()=>document.querySelector('#app').rpgMapApp.sceneAreas.getSelected()?.destructionEnabled);
  await area.locator('[data-area-action="preview"]').click();
  await area.locator('.preview-summary').waitFor();
  await capture('preview');
  const wall = page.locator('#map [data-feature-id="city-wall-northeast"][mask]').first();
  await area.locator('[data-area-action="apply"]').click();
  await wall.waitFor({state:'attached'});
  await settled();
  assert.deepEqual(await history(),{...before,events:before.events+1,areas:before.areas+1});
  await capture('breach');
  await page.locator('[data-main-tool="inspect"]').click();
  await click(3560,1540);
  await page.locator('[data-interaction-action="restore"]:visible').click();
  await wall.waitFor({state:'detached'});
  await settled();
  assert.equal((await history()).events,before.events+2,'Restore should append one event');
  const undo = () => page.evaluate(() => {
    const api = document.querySelector('#app').rpgMapApp;
    return api.sceneAreas.undoSceneEvent(api.world.get().activeSceneId);
  });
  assert(await undo());
  await wall.waitFor({state:'attached'});
  await settled();
  assert(await undo());
  await wall.waitFor({state:'detached'});
  assert.equal((await history()).events,before.events);
  await page.locator('[data-main-tool="aoe"]').click();
  await area.locator('[data-area-action="delete"]').click();
  await page.waitForFunction(count=>document.querySelector('#app').rpgMapApp.world.getActiveScene().attackAreas.length === count,before.areas);
  assert.deepEqual(await history(),before);
  await capture('restored');
  return { markerCreateMoveEditDelete:true, sectorCancelled:true, circleCommittedOnce:true, twoDimensionalMaskAndRestoreUndo:true };
}
