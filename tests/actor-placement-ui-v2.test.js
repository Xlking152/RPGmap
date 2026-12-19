import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
}

test('Entity Token controller owns Actor placement without legacy Character create/reposition writes', async () => {
  const path = fileURLToPath(new URL('../src/entities/token-controller.js', import.meta.url));
  const source = withoutComments(await readFile(path, 'utf8'));
  assert.match(source, /createActorTokenAtPoint/);
  assert.match(source, /relocateActorTokenAtPoint/);
  assert.match(source, /api\.emit\?\.\('token:create'/);
  assert.match(source, /api\.emit\?\.\('token:move'/);
  assert.match(source, /stopImmediatePropagation\(\)/);
  assert.doesNotMatch(source, /api\.placeCharacter/);
  assert.doesNotMatch(source, /api\.repositionCharacter/);
  assert.doesNotMatch(source, /character:create|character:move|state\.characters|\.characters\.push|bindToken\s*\(/);
});

test('placement adapter writes through canonical Token create/reposition and never Character storage', async () => {
  const path = fileURLToPath(new URL('../src/token/placement.js', import.meta.url));
  const source = withoutComments(await readFile(path, 'utf8'));
  assert.match(source, /api\.tokens\.create\(/);
  assert.match(source, /api\.tokens\.reposition\(/);
  assert.doesNotMatch(source, /api\.tokens\.move\(/);
  assert.doesNotMatch(source, /state\.characters|bindToken\s*\(/);
  assert.doesNotMatch(source, /placeCharacter\s*\(|repositionCharacter\s*\(/);
});

test('live Entity UI calls canonical placement directly and startup no longer registers a placement bridge', async () => {
  const ui = withoutComments(await readFile(fileURLToPath(new URL('../src/entities/ui-live.js', import.meta.url)), 'utf8'));
  const hostedMain = withoutComments(await readFile(fileURLToPath(new URL('../src/hosted-main.js', import.meta.url)), 'utf8'));
  const hostedRuntime = withoutComments(await readFile(fileURLToPath(new URL('../src/runtime/hosted-map-runtime.js', import.meta.url)), 'utf8'));
  const index = withoutComments(await readFile(fileURLToPath(new URL('../src/token/index.js', import.meta.url)), 'utf8'));

  assert.match(ui, /createEntityTokenController/);
  assert.match(ui, /tokenController\.beginPlacement\(/);
  assert.match(ui, /tokenController\.handleMapClick/);
  assert.doesNotMatch(ui, /api\.placeCharacter|api\.repositionCharacter|store\.bindToken/);
  assert.doesNotMatch(hostedMain, /createActorTokenPlacementUiSystem/);
  assert.doesNotMatch(hostedRuntime, /createActorTokenPlacementUiSystem/);
  assert.doesNotMatch(index, /createActorTokenPlacementUiSystem|actor-placement-ui/);
});
