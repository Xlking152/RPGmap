import assert from 'node:assert/strict';

// Read the isolated decoration layer rather than diffing a page with live clocks and cursors.
async function streetSample(page, visible) {
  await page.bringToFront();
  const samples = await page.evaluate(async expectMotion => {
    const frames = [];
    const start = performance.now();
    while (performance.now()-start < 3200) {
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if (performance.now()-start < 150 || (frames.length && performance.now()-frames.at(-1).at < 120)) continue;
      const layer = document.querySelector('#map canvas.rpg-street-life');
      let count = 0, hash = 0;
      if (layer && layer.checkVisibility({opacityProperty:true,visibilityProperty:true}) && layer.width && layer.height) {
        if (getComputedStyle(layer).pointerEvents !== 'none') throw new Error('Ambient decorations intercept map input');
        const data = layer.getContext('2d').getImageData(0,0,layer.width,layer.height).data;
        for (let i=3; i<data.length; i+=4) {
          if (!data[i]) continue;
          count++;
          hash = Math.imul(hash ^ i ^ data[i],16777619) >>> 0;
        }
      }
      frames.push({count,hash,at:performance.now()});
      if (!expectMotion && frames.length>=4) break;
      if (expectMotion && new Set(frames.filter(f=>f.count).map(f=>f.hash)).size>=2) break;
    }
    return frames.map(({count,hash})=>({count,hash}));
  },visible);
  assert(samples.length>=2, 'Insufficient street motion samples');
  if (visible) {
    assert(new Set(samples.filter(f=>f.count).map(f=>f.hash)).size>=2, 'The active market must contain changing decoration pixels');
  } else {
    assert(samples.every(f=>!f.count), 'Decorations visible while motion is off or precise vision is unavailable');
  }
  return samples;
}

export async function checkCityMotion(gm) {
  await gm.locator('#map canvas.rpg-street-life').waitFor({state:'attached'});
  const snapshot = () => gm.evaluate(() => {
    const api = document.querySelector('#app').rpgMapApp;
    const scene = api.world.getActiveScene();
    return {tokens:scene.tokens.length, markers:scene.markers.length, revision:api.multiplayer.getConnectionState().revision};
  });
  const before = await snapshot();
  const active = await streetSample(gm,true);
  await gm.locator('[data-vision-tool]').click();
  const toggle = gm.locator('[data-street-motion]');
  assert(await toggle.isChecked());
  await toggle.uncheck();
  assert.equal(await gm.evaluate(()=>localStorage.getItem('rpgmap.ambientMotion')),'off');
  const off = await streetSample(gm,false);
  await toggle.check();
  assert.equal(await gm.evaluate(()=>localStorage.getItem('rpgmap.ambientMotion')),'on');
  const resumed = await streetSample(gm,true);
  assert.deepEqual(await snapshot(),before,'A local motion preference changed the game state');
  await gm.locator('[data-ui-sidebar="chat"]').click();
  return {active,off,resumed};
}

export async function checkPlayerMotion(gm,player,tokenId) {
  const precise = await streetSample(player,true);
  const range = await gm.evaluate(id=>document.querySelector('#app').rpgMapApp.tokens.get(id).vision.preciseRangeOverrideMeters,tokenId);
  const setRange = async meters => {
    await gm.evaluate(({id,meters})=>{
      const api = document.querySelector('#app').rpgMapApp;
      return api.world.performOperations([{type:'token.access.patch',payload:{sceneId:api.world.get().activeSceneId,
        tokenId:id,patch:{vision:{preciseRangeOverrideMeters:meters}}}}],{source:'city-visibility-check'});
    },{id:tokenId,meters});
    await player.waitForFunction(value=>{
      const source = document.querySelector('#app').rpgMapApp.vision.getVisibleRegion();
      return source?.preciseRangeMeters===value && source.vagueRangeMeters>0;
    },meters);
  };
  try {
    await setRange(0);
    return {precise, vague:await streetSample(player,false)};
  } finally {
    await setRange(range);
  }
}
