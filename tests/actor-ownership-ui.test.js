import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  actorOwnershipCatalogReady,
  actorOwnershipRows,
  buildActorOwnershipChanges,
  createActorOwnershipUi,
} from '../src/multiplayer/actor-ownership-ui.js';

const access = {
  canManage: true,
  actors: [{ id: 'actor-a', name: 'Actor A' }],
  users: [
    {
      id: 'player-a',
      name: 'Alice',
      online: true,
      defaultActorId: 'actor-a',
      ownership: { 'actor-a': 'owner' },
    },
    {
      id: 'player-b',
      name: 'Bob',
      online: false,
      defaultActorId: null,
      ownership: { 'actor-a': 'observer' },
    },
    {
      id: 'player-c',
      name: 'Carol',
      disabled: true,
      defaultActorId: null,
      ownership: {},
    },
  ],
};

test('actorOwnershipRows presents one Actor across all persistent Player users', () => {
  assert.deepEqual(actorOwnershipRows(access, 'actor-a'), [
    {
      userId: 'player-a', name: 'Alice', online: true, disabled: false,
      defaultActor: true, level: 'owner',
    },
    {
      userId: 'player-b', name: 'Bob', online: false, disabled: false,
      defaultActor: false, level: 'observer',
    },
    {
      userId: 'player-c', name: 'Carol', online: false, disabled: true,
      defaultActor: false, level: 'none',
    },
  ]);
});

test('default Actor stays OWNER while other users can change through four access levels', () => {
  const changes = buildActorOwnershipChanges(access, 'actor-a', {
    'player-a': 'none',
    'player-b': 'limited',
    'player-c': 'owner',
  });
  assert.deepEqual(changes, [
    { userId: 'player-b', actorId: 'actor-a', level: 'limited' },
    { userId: 'player-c', actorId: 'actor-a', level: 'owner' },
  ]);
});

test('new Actor ownership cannot save until the server access catalog contains that Actor', () => {
  assert.equal(actorOwnershipCatalogReady(access, 'actor-a'), true);
  assert.equal(actorOwnershipCatalogReady({ ...access, actors: [] }, 'actor-a'), false);
  assert.equal(actorOwnershipCatalogReady(access, 'missing'), false);
});

test('actor ownership UI keeps Token visibility/control semantics separate', () => {
  const source = readFileSync(new URL('../src/multiplayer/actor-ownership-ui.js', import.meta.url), 'utf8');
  assert.match(source, /Token 的地图可见性/);
  assert.match(source, /controllerUserIds/);
  assert.match(source, /updateActorOwnership/);
  assert.match(source, /服务器原子确认/);
  assert.match(source, /actorOwnershipCatalogReady/);
  assert.doesNotMatch(source, /multiplayer-toolbar|multiplayer-backdrop|dispatchEvent/);
  assert.doesNotMatch(source, /controllerUserIds\s*=/);
  assert.doesNotMatch(source, /visibility\.userIds\s*=/);
});

test('reconnecting with open sheets restores one ownership button in the correct toolbar', t => {
  const previous = globalThis.MutationObserver;
  t.after(() => {
    if (previous === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = previous;
  });
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  const handlers = new Map();
  let connected = false;
  const sheets = ['modern', 'classic', 'limited'].map(mode => {
    const buttons = [];
    const place = button => {
      buttons.push(button);
      button.remove = () => buttons.splice(buttons.indexOf(button), 1);
    };
    const header = {
      querySelector(selector) {
        if (selector === '[data-actor-ownership-open]') return buttons[0];
        if (selector === '.sheet-hero-btn-group' && mode === 'modern') return { append: place };
        if (selector === '[data-sheet-action="close"]') return {
          before(button) { assert.equal(mode, 'classic'); place(button); },
        };
        return null;
      },
    };
    return { dataset: { sheetMode: mode, actorId: mode }, buttons, querySelector: () => header };
  });
  const doc = Object.assign(new EventTarget(), {
    body: { append() {} }, getElementById: () => ({}),
    createElement: () => Object.assign(new EventTarget(), { dataset: {}, remove() {} }),
    querySelectorAll(selector) {
      if (selector === '[data-actor-ownership-open]') return sheets.flatMap(sheet => sheet.buttons);
      return selector.startsWith('.entity-sheet') ? sheets : [];
    },
  });
  const api = {
    map: { getContainer: () => ({ ownerDocument: doc }) },
    on(name, handler) { handlers.set(name, handler); },
    multiplayer: { getStatus: () => ({ connected, session: { role: 'gm' }, access }) },
  };
  createActorOwnershipUi().register(api);
  for (const available of [true, false, true]) {
    connected = available;
    handlers.get('multiplayer:capabilities')();
    handlers.get('state:commit')();
    const ids = sheets.flatMap(sheet => sheet.buttons.map(button => button.dataset.actorOwnershipOpen));
    assert.deepEqual(ids, available ? ['modern', 'classic'] : []);
  }
  handlers.get('app:destroy')();
});

test('multiplayer system registers actor-centric ownership UI after the canonical controller', () => {
  const source = readFileSync(new URL('../src/multiplayer/index.js', import.meta.url), 'utf8');
  const controllerRegister = source.indexOf('controller.register(api)');
  const ownershipRegister = source.indexOf('actorOwnershipUi.register(api)');
  assert.ok(controllerRegister >= 0);
  assert.ok(ownershipRegister > controllerRegister);
});
