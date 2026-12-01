import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Caller supplies a logged-in GM page and a disposable, explicitly identified test World.
export async function checkNorthgateTactics(page, { worldId, outputDirectory }) {
  const isRoom = await page.evaluate(id => {
    const api = document.querySelector('#app')?.rpgMapApp;
    return location.hostname === '127.0.0.1' && Boolean(id) && api?.world.get().id === id
      && api.multiplayer.getConnectionState().session?.role === 'gm';
  }, worldId);
  assert(isRoom, 'Only a named local review World may be used');
  const map = page.locator('[data-game-map25d]');
  if (!await map.isVisible()) await page.getByRole('button', { name: '打开 2.5D 地图', exact: true }).click();
  const button = name => map.getByRole('button', { name, exact: true });
  async function gateCamera() {
    await page.evaluate(() => {
      const api = document.querySelector('#app').rpgMapApp;
      api.selection.clear();
      api.workbench?.setInspectorVisible?.(false);
    });
    await button('北门').click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  await gateCamera();
  await page.screenshot({ path: path.join(outputDirectory, 'tactical-intact.png') });
  const form = map.locator('.map-25d-editor');
  const history = () => page.evaluate(() => {
    const api = document.querySelector('#app').rpgMapApp;
    const scene = api.world.getActiveScene();
    return { markers: scene.markers.length, areas: scene.attackAreas.length, events: scene.sceneEvents.length };
  });
  const point = async (x,z) => {
    const xy = await map.evaluate((node, [x,z]) => node.projectMap25dPoint(x, 0, z), [x,z]);
    assert(await page.evaluate(({ x,y }) => document.elementFromPoint(x,y)?.tagName === 'CANVAS', xy),
      'The map spot is obscured by a different control');
    await page.mouse.click(xy.x, xy.y);
  };
  const before = await history();
  const label = '集合点-' + Date.now().toString(36);
  await button('放置指示物').click();
  await form.getByLabel('名称').fill(label);
  await form.getByLabel('内容').fill('北门会合');
  await point(3436,1588);
  await button('确认').click();
  let pin = button(label);
  await pin.waitFor();
  await pin.click();
  await form.getByLabel('名称').fill(label + '-已移动');
  await point(3452,1580);
  await button('确认').click();
  pin = button(label + '-已移动');
  await pin.waitFor();
  assert.equal((await history()).markers, before.markers + 1);
  await pin.click();
  assert.equal(await form.getByLabel('内容').inputValue(), '北门会合');
  await button('删除指示物').click();
  await button('确认删除').click();
  await pin.waitFor({ state: 'detached' });
  assert.deepEqual(await history(), before);

  await button('画攻击范围').click();
  await form.getByLabel('形状').selectOption('sector');
  await point(3490,1540);
  await map.locator('.map-25d-draw .draft').waitFor();
  await button('取消').click();
  assert.deepEqual(await history(), before, 'Cancelled targeting changed the World');

  await button('画攻击范围').click();
  await form.getByLabel('距离（米）').fill('42');
  await point(3490,1540);
  await map.locator('.map-25d-draw .draft').waitFor();
  const firstHit = form.locator('[data-hit]').first();
  await firstHit.click();
  await map.locator('.map-25d-draw .hit').waitFor();
  await page.screenshot({ path: path.join(outputDirectory, 'tactical-preview.png') });
  await button('确认攻击').click();
  const wall = 'city-wall-northeast';
  await page.waitForFunction(id => Number(document.querySelector('[data-game-map25d]')?.readGameFeature25d(id)?.partialHits) > 0, wall);
  const updated = await history();
  assert.equal(updated.events, before.events + 1);
  assert.equal(updated.areas, before.areas + 1);
  await page.screenshot({ path: path.join(outputDirectory, 'tactical-breach.png') });
  await page.getByRole('button', { name: '返回 2D 地图', exact: true }).click();
  await page.locator('[data-feature-id="' + wall + '"][mask]').first().waitFor({ state: 'attached' });
  await page.getByRole('button', { name: '打开 2.5D 地图', exact: true }).click();
  await button('北门').click();
  await point(3560,1540);
  await page.locator('[data-interaction-action="restore"]:visible').click();
  await page.waitForFunction(id => document.querySelector('[data-game-map25d]')?.readGameFeature25d(id)?.partialHits === 0, wall);
  assert.equal((await history()).events, before.events + 2, 'Restore should append one event');
  await button('撤销上一步地物破坏或恢复').click();
  await page.waitForFunction(id => document.querySelector('[data-game-map25d]')?.readGameFeature25d(id)?.partialHits > 0, wall);
  await button('撤销上一步地物破坏或恢复').click();
  await page.waitForFunction(id => document.querySelector('[data-game-map25d]')?.readGameFeature25d(id)?.partialHits === 0, wall);
  assert.equal((await history()).events, before.events);
  await gateCamera();
  await page.screenshot({ path: path.join(outputDirectory, 'tactical-restored.png') });
  return { markerCreateMoveEditDelete: true, sectorCancelled: true, circleCommittedOnce: true, wallClipUndo: true, twoDimensionalMaskAndRestoreUndo: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(import.meta.dirname, '..', 'output', 'northgate-tactics');
  const room = JSON.parse(await readFile(path.join(root, 'session.json'), 'utf8'));
  const host = new URL(room.hostUrl);
  assert.equal(host.hostname, '127.0.0.1');
  host.searchParams.set('verify25d', '1');
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.env.RPGMAP_PLAYWRIGHT_CORE || 'playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname); });
    await page.goto(host.href);
    await page.waitForFunction(() => {
      const state = document.querySelector('#app')?.rpgMapApp?.multiplayer?.getConnectionState();
      return state?.session?.role === 'gm' && state.connected && !state.applyingRemote;
    });
    const outputDirectory = path.join(root, 'checks');
    await mkdir(outputDirectory, { recursive: true });
    const result = await checkNorthgateTactics(page, { worldId: room.worldId, outputDirectory });
    const phone = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
    try {
      phone.on('pageerror', error => errors.push(error.message));
      await phone.goto(host.href);
      const map = phone.locator('[data-game-map25d]');
      if (!await map.isVisible()) await phone.getByRole('button', { name: '打开 2.5D 地图', exact: true }).tap();
      const tap = name => map.getByRole('button', { name, exact: true }).tap();
      await tap('北门');
      await tap('放置指示物');
      const name = '触屏集合-' + Date.now().toString(36);
      const form = map.locator('.map-25d-editor');
      await form.getByLabel('名称').fill(name);
      await tap('取镜头中心');
      await tap('确认');
      await map.getByRole('button', { name, exact: true }).waitFor();
      await phone.getByRole('button', { name: '返回 2D 地图', exact: true }).tap();
      await phone.locator('.leaflet-marker-icon').and(phone.getByTitle(name, { exact: true })).waitFor({ state: 'attached' });
      // Re-enter through the same local host entry, without persisting GM credentials in the URL.
      await phone.goto('about:blank');
      await phone.goto(host.href);
      await phone.waitForFunction(id => document.querySelector('#app')?.rpgMapApp?.multiplayer?.getConnectionState().session?.role === 'gm'
        && document.querySelector('#app').rpgMapApp.world.get().id === id, room.worldId);
      if (!await map.isVisible()) await phone.getByRole('button', { name: '打开 2.5D 地图', exact: true }).tap();
      await tap('北门');
      await tap(name);
      await tap('删除指示物');
      await tap('确认删除');
      await map.getByRole('button', { name, exact: true }).waitFor({ state: 'detached' });
      await tap('画攻击范围');
      await form.getByLabel('形状').selectOption('sector');
      await tap('取镜头中心');
      await map.locator('.map-25d-draw .draft').waitFor();
      assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await phone.screenshot({ path: path.join(outputDirectory, 'tactical-mobile.png') });
      await tap('取消');
      result.touchPlacementSurvives2dAndReentry = result.mobileSectorPreview = true;
    } finally { await phone.close(); }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
}
