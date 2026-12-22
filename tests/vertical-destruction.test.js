import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  createDamagePreview,
  commitDamageEvent,
  deriveSceneState,
} from '../src/engine/state.js';
import {
  deriveDynamicSlabBreachPortals,
  resolveFallenTokensForSlabHits,
} from '../src/engine/floors.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';

function createTavernFixture() {
  return {
    id: 'tavern-vertical-test',
    version: '1.0.0',
    width: 36,
    height: 27,
    metersPerUnit: 1,
    floors: [
      {
        id: 'L4-1',
        name: '一层大厅',
        label: '1F 大厅',
        kind: 'floor',
        floorIndex: 0,
        baseElevationMeters: 0,
        zRange: [0, 3.0],
        isExteriorShared: true,
        defaultVisible: true,
      },
      {
        id: 'L4-2',
        name: '二层客房',
        label: '2F 客房',
        kind: 'floor',
        floorIndex: 1,
        baseElevationMeters: 3.0,
        zRange: [3.0, 6.0],
        defaultVisible: false,
        cutoutPolygon: [[6, 6], [30, 6], [30, 19.5], [6, 19.5]],
        floorSlab: {
          polygon: [[6.4, 6.4], [29.6, 6.4], [29.6, 19.1], [6.4, 19.1]],
          hardness: 5,
          hp: 30,
        },
      },
      {
        id: 'L4-roof',
        name: '酒馆坡屋顶',
        label: '屋顶',
        kind: 'roof',
        isRoof: true,
        floorIndex: 2,
        baseElevationMeters: 6.0,
        zRange: [6.0, 9.0],
        defaultVisible: true,
        cutoutPolygon: [[5.6, 5.6], [30.4, 5.6], [30.4, 19.9], [5.6, 19.9]],
        roofAutoHideZones: [
          {
            id: 'tavern-main-roof',
            polygon: [[6, 6], [30, 6], [30, 19.5], [6, 19.5]],
            revealsFloorId: 'L4-1',
          },
        ],
      },
    ],
    features: [
      {
        id: 'tavern-1f-table',
        name: '1F 大厅桌',
        category: 'prop',
        floorId: 'L4-1',
        blockingHeightMeters: 0.9,
        geometry: { type: 'polygon', points: [[12, 10], [16, 10], [16, 12], [12, 12]] },
        capabilities: { destructible: true },
      },
      {
        id: 'tavern-2f-table',
        name: '2F 客房桌',
        category: 'prop',
        floorId: 'L4-2',
        zRange: [3.0, 3.9],
        blockingHeightMeters: 0.9,
        geometry: { type: 'polygon', points: [[12, 10], [16, 10], [16, 12], [12, 12]] },
        capabilities: { destructible: true },
      },
    ],
  };
}

test('2F local fireball (zRange [3.0, 6.0]) hits only L4-2 and never harms L4-1 or ground crater', () => {
  const map = createTavernFixture();
  const area = {
    id: 'fb-2f',
    shape: 'circle',
    origin: { x: 14, y: 11 },
    radius: 3.5,
    sourceFloorId: 'L4-2',
    zRange: [3.0, 6.0],
    craterEnabled: true,
    destructionEnabled: true,
    destructionTargets: ['prop'],
  };

  const preview = createDamagePreview(area, map.features, ['prop'], map);
  assert.ok(preview.featureIds.includes('tavern-2f-table'), '2F table should be hit');
  assert.ok(!preview.featureIds.includes('tavern-1f-table'), '1F table must NOT be hit by 2F fireball');
  assert.equal(preview.craterPolygon, null, '2F fireball must NOT leave a ground crater');
});

test('full-height vertical blast (zRange [0, 9.0]) breaches roof, 2F slab, 1F table, and creates ground crater', () => {
  const map = createTavernFixture();
  const area = {
    id: 'meteor-vertical',
    shape: 'circle',
    origin: { x: 14, y: 11 },
    radius: 3.0,
    zRange: [0, 9.0],
    damageAmount: 50,
    severeDamage: true,
    craterEnabled: true,
    destructionEnabled: true,
    destructionTargets: ['prop'],
  };

  const preview = createDamagePreview(area, map.features, ['prop'], map);
  assert.ok(preview.featureIds.includes('tavern-1f-table'), '1F table should be hit');
  assert.ok(preview.featureIds.includes('tavern-2f-table'), '2F table should be hit');
  assert.ok(preview.craterPolygon, 'Full-height blast should leave a ground crater');
  assert.equal(preview.roofBreaches?.length, 1, 'Should produce localized roof breach');
  assert.equal(preview.roofBreaches[0].floorId, 'L4-roof');
  assert.equal(preview.roofBreaches[0].belowFloorId, 'L4-2');
  assert.equal(preview.floorSlabHits?.length, 1, 'Should breach 2F floor slab');
  assert.equal(preview.floorSlabHits[0].createsDropTo, 'L4-1');
  assert.equal(preview.floorSlabHits[0].fallHeightMeters, 3.0);

  const before = createInitialState(map);
  const after = commitDamageEvent(before, area, preview);
  const derived = deriveSceneState(after.sceneEvents);
  assert.equal(derived.floorSlabHits.length, 1);
  assert.equal(derived.roofBreaches.length, 1);
});

test('floor slab resists weak damage and breaches on damage exceeding hardness + hp', () => {
  const map = createTavernFixture();
  const weakArea = {
    id: 'weak-2f',
    shape: 'circle',
    origin: { x: 14, y: 11 },
    radius: 2.5,
    sourceFloorId: 'L4-2',
    zRange: [3.0, 6.0],
    damageAmount: 20, // < hardness(5) + hp(30)
    destructionEnabled: true,
    destructionTargets: ['prop'],
  };
  const weakPreview = createDamagePreview(weakArea, map.features, ['prop'], map);
  assert.equal(weakPreview.floorSlabHits, undefined, 'Weak hit must NOT breach floor slab');

  const strongArea = { ...weakArea, id: 'strong-2f', damageAmount: 40 };
  const strongPreview = createDamagePreview(strongArea, map.features, ['prop'], map);
  assert.equal(strongPreview.floorSlabHits?.length, 1, 'Strong hit should breach floor slab');
});

test('slab breach drops grounded tokens to L4-1 while flying/levitating tokens remain on L4-2', () => {
  const map = createTavernFixture();
  const slabHits = [{
    id: 'breach-1',
    floorId: 'L4-2',
    polygon: [[12, 9], [16, 9], [16, 13], [12, 13]],
    createsDropTo: 'L4-1',
    fallHeightMeters: 3.0,
  }];
  const tokens = [
    { id: 't-grounded', x: 14, y: 11, floorId: 'L4-2', elevationMeters: 3.0 },
    { id: 't-flying', x: 14, y: 11, floorId: 'L4-2', elevationMeters: 3.0, flying: true },
    { id: 't-levitating', x: 14, y: 11, floorId: 'L4-2', elevationMeters: 3.0, levitating: true },
    { id: 't-outside', x: 22, y: 11, floorId: 'L4-2', elevationMeters: 3.0 },
  ];

  const { fallenTokens, updatedTokens } = resolveFallenTokensForSlabHits({
    tokens,
    floorSlabHits: slabHits,
    mapPackage: map,
  });

  assert.equal(fallenTokens.length, 1);
  assert.deepEqual(fallenTokens[0], {
    tokenId: 't-grounded',
    fromFloorId: 'L4-2',
    toFloorId: 'L4-1',
    fallHeightMeters: 3.0,
    targetElevationMeters: 0,
    breachId: 'breach-1',
  });

  const byId = new Map(updatedTokens.map((t) => [t.id, t]));
  assert.equal(byId.get('t-grounded').floorId, 'L4-1');
  assert.equal(byId.get('t-grounded').elevationMeters, 0);
  assert.equal(byId.get('t-flying').floorId, 'L4-2');
  assert.equal(byId.get('t-levitating').floorId, 'L4-2');
  assert.equal(byId.get('t-outside').floorId, 'L4-2');
});

test('navigation blocks walking over breached slab hole and exposes dynamic vertical drop portal', () => {
  const map = createTavernFixture();
  const area = {
    id: 'breach-nav',
    shape: 'circle',
    origin: { x: 14, y: 11 },
    radius: 2.0,
    sourceFloorId: 'L4-2',
    zRange: [3.0, 6.0],
    damageAmount: 45,
    destructionEnabled: true,
    destructionTargets: ['prop'],
  };
  const preview = createDamagePreview(area, map.features, ['prop'], map);
  const state = commitDamageEvent(createInitialState(map), area, preview);
  const scene = deriveSceneState(state.sceneEvents);

  const walkerNav = createNavigationGrid(map, scene, null, {
    appState: state,
    moverContext: { floorId: 'L4-2', movementMode: '' },
  });
  const flyerNav = createNavigationGrid(map, scene, null, {
    appState: state,
    moverContext: { floorId: 'L4-2', movementMode: 'fly' },
  });

  const holeCell = { x: Math.floor(14 / walkerNav.cellSize), y: Math.floor(11 / walkerNav.cellSize) };
  assert.equal(Boolean(walkerNav.cellFlags(holeCell) & NAVIGATION_CELL_FLAGS.blocked), true, 'Walker must be blocked by slab breach hole');
  assert.equal(Boolean(flyerNav.cellFlags(holeCell) & NAVIGATION_CELL_FLAGS.blocked), false, 'Flyer may cross over slab breach hole');

  const portals = deriveDynamicSlabBreachPortals(scene.floorSlabHits, map);
  assert.equal(portals.length, 1);
  assert.equal(portals[0].kind, 'floor');
  assert.equal(portals[0].reason, 'slab-breach');
  assert.equal(portals[0].floorId, 'L4-2');
  assert.equal(portals[0].targetFloorId, 'L4-1');
  assert.equal(portals[0].fallHeightMeters, 3.0);
});

test('legacy single-floor maps and legacy damage events remain 100% compatible', () => {
  const legacyMap = {
    id: 'legacy-flat',
    version: '1.0.0',
    width: 30,
    height: 20,
    metersPerUnit: 1,
    features: [
      {
        id: 'legacy-wall',
        category: 'wall',
        geometry: { type: 'polygon', points: [[10, 8], [14, 8], [14, 10], [10, 10]] },
        capabilities: { destructible: true },
      },
    ],
  };
  const legacyArea = {
    id: 'legacy-blast',
    shape: 'circle',
    origin: { x: 12, y: 9 },
    radius: 3.0,
    craterEnabled: true,
    destructionEnabled: true,
    destructionTargets: ['wall'],
  };
  const preview = createDamagePreview(legacyArea, legacyMap.features, ['wall'], legacyMap);
  assert.ok(preview.featureIds.includes('legacy-wall'));
  assert.ok(preview.craterPolygon);
  assert.equal(preview.floorSlabHits, undefined);
  assert.equal(preview.roofBreaches, undefined);

  const state = commitDamageEvent(createInitialState(legacyMap), legacyArea, preview);
  const derived = deriveSceneState(state.sceneEvents);
  assert.deepEqual(derived.floorSlabHits, []);
  assert.deepEqual(derived.roofBreaches, []);
  assert.ok(derived.damagedFeatureIds.includes('legacy-wall'));
});
