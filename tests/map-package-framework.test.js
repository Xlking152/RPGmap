import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  MAP_PACKAGE_API_VERSION,
  MAP_PACKAGE_FORMAT,
  mapPackageCapabilities,
  prepareMapPackage,
} from '../src/map-package/contract.js';
import {
  commitDamageEvent,
  createDamagePreview,
  createInitialState,
  deriveSceneState,
} from '../src/engine/state.js';
import { createLanzhouMapPackage } from '../maps/lanzhou/package.js';
import { cleanMapPackagePresentation } from '../maps/lanzhou/presentation.js';
import { LANZHOU_LAYER_PLAN } from '../maps/lanzhou/manifest.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { registerBuiltInMapPackages } from '../src/map-package/builtins.js';
import { BUILT_IN_LANZHOU_MAP } from '../src/map-package/constants.js';
import { MapPackageRegistry } from '../src/map-package/registry.js';
import { registerInstalledMapPackages } from '../src/adapters/installed-packages.js';
import { isImmutableVisionData } from '../src/vision/immutable-data.js';
import { sceneVisionContext } from '../src/vision/context.js';

function logicalRoles(mapPackage) {
  return new Set(mapPackage.layerPlan.map((layer) => layer.role));
}

test('installed map geometry can be reused without freezing authoring inputs or scene changes', async () => {
  const source = JSON.parse(JSON.stringify(createMinimalReferencePackage()));
  const entry = { id: source.id, version: source.version, fingerprint: 'city' };
  const registry = new MapPackageRegistry();
  await registerInstalledMapPackages(registry, async url => Response.json(
    url === '/api/packages/maps' ? { maps: [entry] } : { ...source, ...entry }));
  const installed = await registry.load(entry);
  assert.ok(isImmutableVisionData(installed.features));
  assert.ok(Object.isFrozen(installed.features[0].geometry.points[0]));
  const scene = { id: 'room', featureStates: {} };
  const initial = sceneVisionContext(installed, scene);
  assert.equal(sceneVisionContext(installed, scene).geometryVersion, initial.geometryVersion);
  scene.featureStates['demo-door'] = { open: true };
  assert.notEqual(sceneVisionContext(installed, scene).geometryVersion, initial.geometryVersion);

  const editable = prepareMapPackage(source);
  const before = sceneVisionContext(editable, scene);
  source.features[0].geometry.points[0][0] += 1;
  assert.notEqual(sceneVisionContext(editable, scene).geometryVersion, before.geometryVersion);
});

test('Lanzhou is normalized through the generic MapPackage contract', () => {
  const mapPackage = prepareMapPackage(cleanMapPackagePresentation({
    ...createLanzhouMapPackage(),
    layerPlan: LANZHOU_LAYER_PLAN,
  }), { source: 'maps/lanzhou:test' });

  assert.equal(mapPackage.packageFormat, MAP_PACKAGE_FORMAT);
  assert.equal(mapPackage.mapPackageApiVersion, MAP_PACKAGE_API_VERSION);
  assert.equal(mapPackage.id, 'northern-song-lanzhou-1104');
  assert.equal(mapPackage.width, 6000);
  assert.equal(mapPackage.height, 5000);
  assert.deepEqual(
    logicalRoles(mapPackage),
    new Set(['base', 'terrain', 'liquid', 'special', 'destructible', 'labels']),
  );

  const capabilities = mapPackageCapabilities(mapPackage);
  assert.equal(capabilities.featureCount, mapPackage.features.length);
  assert.ok(capabilities.destructibleCount > 0);
  assert.ok(capabilities.enterableCount > 0);
  assert.ok(mapPackage.features.every((feature) => typeof feature.capabilities?.interactive === 'boolean'));
});

test('minimal reference map uses the same Core destruction and Scene State logic', () => {
  const mapPackage = prepareMapPackage(createMinimalReferencePackage(), {
    source: 'maps/minimal:test',
  });
  const house = mapPackage.features.find((feature) => feature.id === 'demo-house');
  assert.ok(house);
  assert.equal(house.capabilities.destructible, true);
  assert.equal(house.capabilities.enterable, true);

  const area = {
    id: 'destroy-demo-house',
    type: 'circle',
    center: { x: house.center[0], y: house.center[1] },
    radius: 600,
  };
  const preview = createDamagePreview(area, [house], ['building']);
  assert.deepEqual(preview.objectIds, ['demo-house']);

  let state = createInitialState(mapPackage);
  state = commitDamageEvent(state, area, preview);
  const scene = deriveSceneState(state.sceneEvents);
  assert.ok(scene.destroyedObjectIds.includes('demo-house'));
});

test('application entry resolves MapPackages through the registry without implementation coupling', async () => {
  const hostedMainSource = await readFile(new URL('../src/hosted-main.js', import.meta.url), 'utf8');
  const hostedRuntimeSource = await readFile(new URL('../src/runtime/hosted-map-runtime.js', import.meta.url), 'utf8');
  const mapRuntimeSource = await readFile(new URL('../src/runtime/map-runtime-base.js', import.meta.url), 'utf8');
  const compatibilityShim = await readFile(new URL('../src/maps/lanzhou.js', import.meta.url), 'utf8');

  assert.match(hostedMainSource, /registerInstalledMapPackages/);
  assert.match(hostedMainSource, /await import\('\.\/runtime\/hosted-map-runtime\.js'\)/);
  assert.match(hostedRuntimeSource, /startMapRuntimeBase/);
  assert.match(mapRuntimeSource, /mapPackageRegistry\.load/);
  assert.doesNotMatch(hostedMainSource, /createDefaultMapPackage|registerBuiltInMapPackages/);
  const catalogAdapter = await readFile(new URL('../src/adapters/installed-packages.js', import.meta.url), 'utf8');
  assert.match(catalogAdapter, /\/api\/packages\/maps/);
  assert.match(catalogAdapter, /map\.fingerprint !== entry\.fingerprint/);
  assert.doesNotMatch(catalogAdapter, /reference\/maps|Lanzhou|lanzhou/);
  assert.doesNotMatch(hostedMainSource, /Lanzhou|lanzhou|assets\/generated/);
  assert.doesNotMatch(hostedRuntimeSource, /Lanzhou|lanzhou|assets\/generated/);
  assert.match(compatibilityShim, /\.\.\/\.\.\/maps\/lanzhou\/package\.js/);
  assert.doesNotMatch(compatibilityShim, /reference\/maps/);
});

test('built-in Registry lists Lanzhou metadata before loading its Runtime package', () => {
  const registry = registerBuiltInMapPackages(new MapPackageRegistry());
  assert.deepEqual(registry.list(), [{
    ...BUILT_IN_LANZHOU_MAP,
    source: 'maps/lanzhou',
    loaded: false,
  }]);
});

test('invalid maps are rejected before they enter the Engine', () => {
  assert.throws(
    () => prepareMapPackage({ id: 'broken', version: '1', width: 100, height: 100, layers: ['base'] }),
    /createSvg\(\) or svg markup is required/,
  );
});
