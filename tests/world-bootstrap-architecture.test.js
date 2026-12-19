import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = file => readFileSync(path.join(ROOT, file), 'utf8');

test('application startup selects World before loading its MapPackage Runtime', () => {
  const hostedMain = source('src/hosted-main.js');
  const hostedRuntime = source('src/runtime/hosted-map-runtime.js');
  const mapRuntime = source('src/runtime/map-runtime-base.js');
  assert.match(hostedMain, /readRpgMapServerBootstrap/);
  assert.match(hostedMain, /readServerWorldBootstrap/);
  assert.match(hostedMain, /globalThis\.location\.replace\('\/setup'\)/);
  assert.match(hostedMain, /world\.mapPackage/);
  assert.match(hostedMain, /await import\('\.\/runtime\/hosted-map-runtime\.js'\)/);
  assert.match(hostedRuntime, /startMapRuntimeBase/);
  assert.match(mapRuntime, /mapPackageRegistry\.load/);
  assert.ok(hostedMain.indexOf('readServerWorldBootstrap') < hostedMain.indexOf("import('./runtime/hosted-map-runtime.js')"));
  assert.ok(hostedMain.indexOf("replace('/setup')") < hostedMain.indexOf("import('./runtime/hosted-map-runtime.js')"));
  assert.doesNotMatch(hostedMain, /createDefaultMapPackage\s*\(/);
  assert.doesNotMatch(hostedMain, /rulesetRegistry\.require\(['"]infinite-horror['"]\)/);
});

test('cross-Map multiplayer synchronization reloads instead of importing into the wrong Runtime', () => {
  const multiplayer = source('src/multiplayer/controller.js');
  assert.match(multiplayer, /requestedScene\?\.mapPackage\?\.id/);
  assert.match(multiplayer, /requestedMapId !== loadedMapId/);
  assert.match(multiplayer, /location\?\.reload/);
});

test('LAN bootstrap publishes Active Scene MapPackage metadata', () => {
  const server = source('deployment/local-server/server.mjs');
  assert.match(server, /function worldBootstrapInfo/);
  assert.match(server, /activeSceneId:/);
  assert.match(server, /mapPackage:/);
});
