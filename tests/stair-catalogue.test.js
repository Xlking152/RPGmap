import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import stair from '../素材库/楼梯外观.json' with { type: 'json' };
import city from '../素材库/百户朱漆楼梯.json' with { type: 'json' };
import loft from '../素材库/百户夹楼.json' with { type: 'json' };
import { catalogue } from '../scripts/map-prefabs.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';

test('夹楼床位可由编号、图集格位和蓝图对象查到，保持普通陈设和破损图绑定',async()=>{
  for(const query of ['#209','M14 1-1','m14   1-1','upper-bed']) {
    const rows=await catalogue({query});
    assert.deepEqual(rows.map(p=>p.id),[loft.assetId]);
    const [bed]=rows;
    assert.equal(bed.item.terrain,'prop');
    assert.equal((await editorMaterials(bed.files.ruin)).id,loft.originalBed.ruin);
    assert.deepEqual(bed.art.find(a=>a.state==='texture').atlas,loft.atlas);
  }
  assert.deepEqual(await catalogue({query:'#2090'}),[]);
  assert.deepEqual(await catalogue({query:'#209',theme:'classic-fantasy'}),[]);
});

test('old and current stair coordinates, assets, map and objects resolve the same complete recipe', async () => {
  for (const query of ['#142', '142', '#014', 'M09 4-2', 'm01  4-3', '边境酒馆旅店', stair.mapId, stair.portal.id,
    ...Object.keys(stair.assets), ...Object.values(stair.slots).map(slot => slot.objectId)]) {
    const recipes = await catalogue({ query });
    assert.deepEqual(recipes.map(p => p.id), [stair.recipeId], query);
    assert.deepEqual(recipes[0].art.map(a => a.state), ['texture', 'alternate']);
  }
  for (const query of ['#1', '#1420', 'M01 4-1', 'M09 4-20', 'M10 4-2', 'tavern-2f-stairs-extra'])
    assert.deepEqual(await catalogue({ query }), [], query);
  assert.deepEqual(await catalogue({ query: '#142', theme: 'song-east' }), []);
  assert.deepEqual(await catalogue({ query: '#014', group: '门窗' }), []);
  assert.deepEqual((await catalogue({ query: '楼梯', theme: 'song-east' })).map(p => p.id), ['kit-stair-rose']);
  assert.deepEqual((await catalogue()).filter(p => p.appearance).map(p => p.id).sort(), [stair.recipeId, city.recipeId]);
});

test('city stairs resolve across the atlas page boundary and by individual house or portal', async () => {
  for (const query of ['#144', '145', 'm09  4-4', 'M10 1-1', '百户', '第 14 户', '第97户',
    'east-loft', 'editor-p8-city100', 'kit-stair-rose', 'kit-stair-rose-down',
    'loft-3-1-stairs', 'flight-loft-3-2-stairs', 'loft-6-9-east-house', 'loft-6-9']) {
    const recipes = await catalogue({ query });
    assert.deepEqual(recipes.map(p => p.id), ['kit-stair-rose'], query);
    assert.deepEqual(recipes[0].appearance.instances, city.instances);
  }
  for (const query of ['#1440', 'M09 4-5', 'M10 1-11', 'loft-3-10-stairs', 'flight-loft-6-0-stairs', '第15户'])
    assert.deepEqual(await catalogue({ query }), [], query);
  assert.deepEqual(await catalogue({ query: '#145', theme: 'classic-fantasy' }), []);
  assert.deepEqual(await catalogue({ query: '百户', group: '门窗' }), []);
});

test('city archive lists the original pair and 18 landings in project order alongside current editor bindings', async () => {
  const [recipe] = await catalogue({ query: '#145' });
  const info = recipe.appearance;
  assert.deepEqual(info.packages, [{ version: '1.0.0',
    fingerprint: 'a2c7d46046723b8c3873c8a028b5b2899bf4a2adefd53de3cf8878711795ad91' }]);
  assert.deepEqual(info.blueprint, { id: 'east-loft', version: 1, sourceId: 'stairs' });
  assert.deepEqual(info.shape, { width: 1.8, rise: 'straight', returnGap: 0.3 });
  const rows = await editorMaterials();
  for (const [slot, seq, page, cell, framePx, floor, z, hash] of [
    ['texture', 144, 'M09', '4-4', [1134, 1051, 210, 210], 'L4-1', 0,
      'f53be936e76e01625c3c06fca907771c91d60aa81d47ceca8448a246b1506cf9'],
    ['alternate', 145, 'M10', '1-1', [105, 154, 210, 210], 'level-02', 3,
      '80881e16d679bc5c51b0986f5d15c436016a4aa7be88a77dcccaf4e176c4c467'],
  ]) {
    const id = recipe.files[slot], face = info.slots[slot], asset = info.assets[id];
    assert.deepEqual([face.sourceId, face.assetId, face.floorId, face.elevationMeters], [id, id, floor, z]);
    assert.deepEqual([asset.seq, asset.page, asset.cell, asset.framePx], [seq, page, cell, framePx]);
    assert.deepEqual(asset.pixels, [512, 208]);
    assert.equal(asset.sha256, hash);
    assert.equal(asset.archivePath, 'assets/img-' + hash + '.webp');
    assert.equal(asset.imageId, rows.find(r => r.id === id).imageId);
  }
  assert.equal(info.instances.length, 18);
  for (const [i, instance] of info.instances.entries()) {
    const col = i < 9 ? 3 : 6, row = i % 9, x = col === 3 ? 66 : 120;
    const owner = 'loft-' + col + '-' + (row + 1);
    assert.deepEqual(instance, {
      lot: (row + 1) * 10 + col + 1, objectId: owner + '-stairs', ownerId: owner,
      buildingId: owner + '-east-house', portalId: 'flight-' + owner + '-stairs',
      pointer: '/objects/' + ((i < 9 ? 626 : 1217) + 26 * row),
      start: [x, 35.8 + 24 * row], end: [x, 31.3 + 24 * row],
    });
  }
  assert.doesNotMatch(JSON.stringify(info), /"data"\s*:|base64/);
  info.instances[0].start[0] = 0;
  assert.equal(city.instances[0].start[0], 66);
  assert.equal(city.assets['kit-stair-rose'].imageId, undefined);
});

test('offline query returns atlas, landings, states and current editor image references without image data', async () => {
  const script = fileURLToPath(new URL('../scripts/map-prefabs.mjs', import.meta.url));
  const json = execFileSync(process.execPath, [script, '--query', 'M09 4-3', '--json'], { encoding: 'utf8' });
  assert.doesNotMatch(json, /"data"\s*:|base64/);
  const [recipe] = JSON.parse(json), info = recipe.appearance;
  assert.equal(info.portalId, stair.portal.id);
  assert.deepEqual(info.slots, stair.slots);
  assert.deepEqual(info.states, stair.states);
  assert.deepEqual(info.art.shadow, stair.art.shadow);
  const rows = await editorMaterials();
  for (const [key, { assetId, sourceId }] of Object.entries(stair.slots)) {
    const row = rows.find(r => r.id === assetId), art = recipe.art.find(a => a.state === key);
    assert.equal(recipe.files[key], assetId);
    assert.equal(art.id, assetId);
    assert.deepEqual(info.assets[sourceId], stair.assets[sourceId]);
    assert.deepEqual(info.assets[assetId], { ...stair.assets[assetId], imageId: row.imageId });
    assert.deepEqual([art.width, art.height], info.assets[assetId].pixels);
    assert.deepEqual([row.width, row.height], info.assets[assetId].pixels);
  }
});
