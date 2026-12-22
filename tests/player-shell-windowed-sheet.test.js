import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createEntitySystem } from '../src/entities/index.js';

const appShell = readFileSync(new URL('../src/ui/app-shell-v2.js', import.meta.url), 'utf8');
const entityIndex = readFileSync(new URL('../src/entities/index.js', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../src/entities/sheet-renderer.js', import.meta.url), 'utf8');
const sheetStyles = readFileSync(new URL('../src/entities/sheet/presentation.css', import.meta.url), 'utf8');

test('connected Player shell hides GM World controls and exposes one direct owned-Actor entry', () => {
  assert.match(appShell, /capabilities\?\.connected === true && capabilities\.role !== 'gm'/);
  assert.match(appShell, /我的角色卡/);
  assert.match(appShell, /session\?\.defaultActorId/);
  assert.match(appShell, /library\.hidden = player/);
  assert.match(appShell, /exportButton\.hidden = player/);
  assert.match(appShell, /importButton\.hidden = player/);
});

test('Player current card removes technical IDs and mutation buttons for uncontrolled Tokens', () => {
  assert.match(appShell, /if \(!player\) for \(const text of \[/);
  assert.match(appShell, /if \(!player\) card\.append\(debug\)/);
  assert.match(appShell, /棋子 ID/);
  assert.match(appShell, /角色 ID/);
  assert.match(appShell, /const canControl = !player \|\| api\.multiplayer\?\.canControlToken\?\.\(token\.id\) === true/);
  assert.match(appShell, /if \(canControl\) \{\s+const stepElev = [\s\S]*?actions\.append\(\s+elevDown,\s+elevUp,\s+button\(documentNode, '高度'[^}]+\);\s+\}/);
});

test('plain C opens only the primary selected Token sheet', () => {
  assert.match(entityIndex, /event\.code !== 'KeyC'/);
  assert.match(entityIndex, /event\.shiftKey \|\| event\.ctrlKey \|\| event\.metaKey \|\| event\.altKey/);
  assert.match(entityIndex, /api\.selection\?\.getPrimaryTokenId\?\.\(\)/);
  assert.match(entityIndex, /invoke\('openToken', tokenId\)/);
  assert.doesNotMatch(entityIndex, /getSelectedTokenIds\?\.\(\).*forEach/s);
});

test('Actor sheets become managed map-friendly draggable and resizable desktop windows', () => {
  assert.match(renderer, /\.entity-sheet-backdrop\.entity-sheet-window\s*\{[^}]*pointer-events:\s*none/);
  assert.match(renderer, /\.entity-sheet-window\s*>\s*\.entity-sheet\s*\{[^}]*position:\s*fixed;[^}]*pointer-events:\s*auto/);
  assert.match(sheetStyles, /\.entity-sheet\.entity-sheet-v3\s*\{[^}]*resize:\s*both;[^}]*overflow:\s*hidden;/);
  assert.match(sheetStyles, /@media\s*\(max-width:\s*760px\)\s*\{\s*\.entity-sheet\.entity-sheet-v3\s*\{[^}]*resize:\s*none/);
  assert.match(entityIndex, /documentNode\.addEventListener\('pointerdown', pointerDown,/);
  assert.match(entityIndex, /function focusWindowFromEvent\(event\)/);
  assert.match(entityIndex, /dataset\?\.sheetWindowKey/);
  assert.match(entityIndex, /api\.entities\?\.focusSheet\?\.\(key\)/);
  assert.match(entityIndex, /drag = \{ sheet, key, x:/);
  assert.match(entityIndex, /let geometryPointer = null/);
  assert.match(entityIndex, /geometryPointer = sheet && key \? \{ sheet, key \} : null/);
  assert.match(entityIndex, /const target = drag \|\| geometryPointer/);
  assert.match(entityIndex, /api\.entities\?\.captureSheetGeometry\?\.\(target\.key, target\.sheet\.getBoundingClientRect\(\)\)/);
  assert.match(entityIndex, /addEventListener\('pointercancel', pointerCancel/);
});

test('desktop pointer events move only the grabbed header and persist the resulting geometry on release', () => {
  const handlers = new Map(), captured = [];
  const documentNode = {
    defaultView: { innerWidth: 1280, innerHeight: 900 },
    createElement: () => new EventTarget(),
    addEventListener: (type, handler) => handlers.set(type, handler),
  };
  const map = Object.assign(new EventTarget(), {
    ownerDocument: documentNode, closest: () => ({ querySelector: () => null, append() {} }),
  });
  const api = { map: { getContainer: () => map } };
  createEntitySystem().register(api);
  api.entities.captureSheetGeometry = (key, rect) => captured.push({ key, ...rect });
  const sheet = { dataset: { sheetWindowKey: 'actor:x' }, style: { left: '24px', top: '72px' },
    isConnected: true, getBoundingClientRect() {
      return { left: parseFloat(this.style.left), top: parseFloat(this.style.top), width: this.width, height: 480 };
    }, width: 640 };
  const drag = header => {
    const target = { closest: selector => selector === '.entity-sheet' ? sheet : header && selector === '.entity-sheet-header' };
    handlers.get('pointerdown')({ target, button: 0, clientX: 32, clientY: 82, preventDefault() {} });
    handlers.get('pointermove')({ clientX: 200, clientY: 125 });
  };
  drag(true);
  handlers.get('pointerup')();
  assert.deepEqual(captured[0], { key: 'actor:x', left: 192, top: 115, width: 640, height: 480 });
  drag(false);
  sheet.width = 760;
  handlers.get('pointerup')();
  assert.deepEqual(captured[1], { ...captured[0], width: 760 });
  drag(true);
  handlers.get('pointercancel')();
  handlers.get('pointerup')();
  assert.equal(captured.length, 2);
});

test('keyboard focus and form submission resolve the live window before sheet handlers run', () => {
  assert.match(entityIndex, /addEventListener\('focusin', focusWindowFromEvent/);
  assert.match(entityIndex, /addEventListener\('submit', focusWindowFromEvent, captureOptions\)/);
  assert.match(entityIndex, /const captureOptions = \{ capture: true, signal: abort\.signal \}/);
});

test('window behavior is installed before the heavy Entity UI is lazily loaded', () => {
  const windowRegister = entityIndex.indexOf("documentNode.addEventListener('pointerdown', pointerDown");
  const lazyImport = entityIndex.indexOf("import('../ui/lazy-runtime-tools.js')");
  assert.ok(windowRegister >= 0);
  assert.ok(lazyImport > windowRegister);
});
