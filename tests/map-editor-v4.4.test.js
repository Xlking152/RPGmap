import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolveWindowTraversal } from '../src/interaction/window-authority.js';
import { openingFrame, throughWallOpening } from '../src/engine/opening-frame.js';
import { openingIcon, syncOpeningArt } from '../src/interaction/opening-art.js';
import {
  alongWall, doorOffset, editHistory, newProject, outline, sizeOf, snap, translate, validateProject,
} from '../src/map-editor/project.js';
import { brushPoints, wallSegments } from '../src/map-editor/brush.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { createMovementAuthority } from '../src/movement/authority.js';
import { inspectableFeaturesAtPoint } from '../src/engine/feature-selection.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { inspectLineOfSight } from '../src/spatial/kernel.js';
import { environmentArea, mayEditEnvironment } from '../src/scene/environment.js';
import { previewSceneArea } from '../src/scene/area-resolution.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { worldOperationsToDocumentWrites, documentWritesToWorldOperations } from '../src/documents/protocol.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';

function projectFixture() {
  const project = newProject();
  const wall = { id: 'wall-1', kind: 'wall', start: [3, 9], end: [21, 9], material: 'stone', thickness: 0.3 };
  const door = { id: 'door-1', kind: 'door', wallId: wall.id, width: 1.5, open: false,
    offset: doorOffset(wall, [10.8, 9], project.grid) };
  const win = { ...door, id: 'win-1', kind: 'window', offset: doorOffset(wall, [16.8, 9], project.grid) };
  const ground = { id: 'ground-1', kind: 'ground', terrain: 'rubble', points: [[6, 3], [15, 3], [15, 6], [6, 6]] };
  project.objects.push(wall, door, win, ground);
  return { project, wall, door, win, ground };
}

async function compile(project) {
  const archive = inspectMapArchive(await buildProjectArchive(project));
  const checked = validateMapSource({ data: archive.data, svg: archive.svg, assets: archive.files });
  assert.ok(checked.ok, JSON.stringify(checked.errors));
  return prepareMapPackage({ ...archive.data, svg: archive.svg });
}

test('authoring uses metric coordinates and projects each opening without shifting the grid', () => {
  const { project: { grid }, wall, door } = projectFixture();
  assert.deepEqual(sizeOf(grid), [36, 24]);
  assert.deepEqual(snap([0.39, 1.123], 1.5 / 4), [0.375, 1.125]);
  assert.deepEqual(snap([0.39, 1.123], 0), [0.39, 1.123]);
  assert.deepEqual(alongWall(wall, door.offset), [11.25, 9]);
  const reversed = { ...wall, start: wall.end, end: wall.start };
  const vertical = { ...wall, start: [9, 21], end: [9, 3] };
  const diagonal = { ...wall, start: [3, 3], end: [15, 15] };
  for (const [line, target, expected] of [
    [reversed, [10.8, 9.4], [11.25, 9]], [vertical, [9.1, 10.8], [9, 11.25]],
    [diagonal, [10.8, 11], [11.25, 11.25]],
  ]) assert.deepEqual(alongWall(line, doorOffset(line, target, grid)), expected);
  assert.equal(doorOffset(wall, [10.8, 9], grid, false), 7.8);
  assert.deepEqual(grid, { cols: 24, rows: 16, meters: 1.5 });
});

test('a closed brush works as ground and a wall outline, with independent undo', () => {
  const { project, ground } = projectFixture();
  const history = editHistory(project);
  const points = brushPoints('freehand', [[6, 3], [7, 3.01], [15, 3], [15, 6], [6, 6], [6, 3]], project.grid);
  assert.deepEqual(points, ground.points);
  assert.deepEqual(brushPoints('rectangle', [[6, 3], [15, 6]], project.grid), points);
  const edges = wallSegments(points, 'wood', 0.2);
  assert.equal(edges.length, 4);
  assert.deepEqual(edges[3].end, points[0]);
  assert.equal(wallSegments(points, 'wood', 0.2, false).length, 3);
  history.add(...edges);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.dirty, false);
  history.redo();
  assert.equal(history.project.objects.length, 8);
  history.add({ ...ground, id: 'pond', terrain: 'pond', points: brushPoints('ellipse', [[1, 1], [5, 6]], project.grid) });
  assert.throws(() => history.add({ ...ground, id: 'cross', points: [[1, 1], [3, 3], [3, 1], [1, 3]] }), /交/);
  assert.equal(history.project.objects.at(-1).id, 'pond');
});

test('invalid project changes are atomic and orphaned or overlapping openings cannot be saved', () => {
  const { project, wall, door, win } = projectFixture();
  const history = editHistory(project);
  history.replace(translate(wall, [1.5, 3]));
  const moved = history.project;
  assert.deepEqual(alongWall(moved.objects[0], door.offset), [12.75, 12]);
  assert.deepEqual(outline(win, moved.objects[0], project.grid)[0], [18, 12.19]);
  history.markSaved();
  assert.throws(() => history.replace({ ...win, offset: door.offset }), /重叠/);
  assert.throws(() => history.replace({ ...door, offset: 0 }), /墙端/);
  assert.throws(() => history.replace({ ...door, wallId: 'missing' }), /找不到/);
  assert.throws(() => history.add({ ...wall }), /重复/);
  assert.throws(() => history.apply({ grid: { ...project.grid, cols: 4 } }), /超出/);
  assert.equal(history.dirty, false);
  assert.equal(history.project, moved);
  history.remove(wall.id);
  assert.deepEqual(history.project.objects.map(o => o.kind), ['ground']);
  history.undo();
  assert.equal(history.project, moved);
  history.undo();
  assert.equal(history.project, project);
  history.replace({ ...door, open: true });
  assert.equal(history.canRedo, false);
});

test('the project schema accepts only data, with bounded dimensions and no asset or runtime injection', async () => {
  const { project, wall, ground } = projectFixture();
  for (const bad of [
    { schemaVersion: 99 }, { id: '../../bad' }, { version: 'upload' }, { sceneEvents: [] },
    { objects: [{ ...ground, terrain: 'constructor' }] }, { objects: [{ ...wall, file: '../file' }] },
    { objects: [{ ...ground, points: Array(513).fill([1, 2]) }] },
    { objects: [{ ...wall, id: 'onload="a"' }] }, { grid: { ...project.grid, meters: 0 } },
    { objects: [{ ...wall, start: [NaN, 0] }] }, { objects: [{ ...wall, kind: 'toString' }] },
  ]) assert.throws(() => validateProject({ ...project, ...bad }));
  await assert.rejects(buildProjectArchive({ ...project, svg: '<script />' }), /字段/);
});

function probe(map, x, y, targetY, featureStates, events = []) {
  return probeSegment(map, [x, y], [x, targetY], 'L4-1', featureStates, events);
}

function probeSegment(map, [x, y], [targetX, targetY], floorId, featureStates, events = []) {
  const elevationMeters = map.floors?.find(floor => floor.id === floorId)?.baseElevationMeters || 0;
  const token = { id: 'scout', actorId: 'pc', floorId, placement: 'map', x, y, elevationMeters, diameterMeters: 1 };
  const scene = { id: 'room', mapPackage: { id: map.id, version: map.version }, tokens: [token],
    lighting: { ambientMode: 'bright' }, sceneEvents: events, featureStates };
  const world = { activeSceneId: scene.id, scenes: [scene], actors: [] };
  const { occluders } = sceneVisionContext(map, scene, null, { floorId: token.floorId });
  const path = createMovementAuthority(() => map)({ state: { preferences: { worldV2: world } }, world, scene,
    token, origin: token, waypoints: [{ x: targetX, y: targetY, elevationMeters }], capabilities: { canMove: true } });
  const sight = inspectLineOfSight({ from: { x, y, elevationMeters: elevationMeters + 1.5 },
    to: { x: targetX, y: targetY, elevationMeters: elevationMeters + 1.5 },
    occluders, metersPerUnit: 1 });
  return { walk: path.valid, see: sight.clear };
}
const blocked = { walk: false, see: false };
const pass = { walk: true, see: true };
const look = { walk: false, see: true };

test('a reopened project compiles to a self-contained playable package with independently selectable features', async () => {
  const { project, ground, door, wall, win } = projectFixture();
  project.objects.reverse();
  project.objects.push(
    { ...ground, id: 'water', terrain: 'pond', points: ground.points.map(([x, y]) => [x + 13, y]) },
    { ...ground, id: 'rise', terrain: 'hill', points: ground.points.map(([x, y]) => [x, y + 11]) },
    { ...ground, id: 'dust', terrain: 'road', points: [[10.9, 8.95], [11.5, 8.95], [11.5, 9.05], [10.9, 9.05]] },
  );
  const saved = JSON.stringify(project);
  const map = await compile(editHistory(JSON.parse(saved)).project);
  assert.equal(JSON.stringify(project), saved);
  assert.equal(map.gridMode, 'tactical');
  assert.equal(map.gridSizeMeters, 1.5);
  assert.equal(map.difficultTerrainZones.length, 1);
  assert.equal(map.terrainElevationZones[0].elevationMeters, 1.5);
  assert.equal(map.liquidBodies[0].id, 'water');
  for (const [id, x, y] of [[ground.id, 7, 4], [door.id, 11.25, 9], [wall.id, 8, 9], [win.id, 17.25, 9], ['water', 20, 4]]) {
    const selected = inspectableFeaturesAtPoint({ x, y }, map.features)[0];
    assert.equal(selected?.id, id);
    if ([door.id, win.id].includes(id)) assert.equal(selected.interaction.hostFeatureId, wall.id);
  }
});

test('closed, opened and reclosed editor doors and window shutters change sight independently of movement', async () => {
  const { project, door, win } = projectFixture();
  const map = await compile(project);
  for (const open of [false, true, false]) {
    const states = { [door.id]: { open }, [win.id]: { shuttered: !open } };
    assert.deepEqual(probe(map, 11.25, 10.5, 7.5, states), open ? pass : blocked);
    assert.deepEqual(probe(map, 17.25, 10.5, 7.5, states), open ? look : blocked);
    assert.deepEqual(probe(map, 15, 10.5, 7.5, states), blocked);
  }
  door.open = true;
  win.open = true;
  const opened = await compile(project);
  assert.deepEqual(probe(opened, 11.25, 10.5, 7.5, {}), pass);
  assert.deepEqual(probe(opened, 17.25, 10.5, 7.5, {}), look);
  assert.deepEqual(probe(opened, 17.25, 10.5, 7.5, { [win.id]: { shuttered: true } }), blocked);
});

test('legacy inn doors inherit open sight only if the original map gives no explicit optical override', async () => {
  const { data, svg } = await buildStandardMapFromSource('maps/frontier-tavern-inn/1.1.0');
  const id = 'tavern-main-door';
  const door = data.features.find(f => f.id === id);
  assert.ok(door.capabilities.vision.occluder);
  assert.equal(door.capabilities.vision.passableWhenOpen, undefined);
  const legacy = prepareMapPackage({ ...data, svg });
  const opened = { [id]: { open: true } };
  assert.deepEqual(probe(legacy, 18, 21, 17, {}), blocked);
  assert.deepEqual(probe(legacy, 18, 21, 17, opened), pass);
  assert.deepEqual(probe(legacy, 15.2, 21, 17, opened), blocked);
  assert.deepEqual(probe(legacy, 11.4, 21, 17, { 'tavern-win-south-west': { shuttered: false } }), look);
  const override = structuredClone(data);
  override.features.find(f => f.id === id).capabilities.vision.passableWhenOpen = false;
  const opaque = prepareMapPackage({ ...override, svg });
  assert.deepEqual(probe(opaque, 18, 21, 17, opened), { walk: true, see: false });
});

test('door apertures cut only through their own wall thickness, keeping jambs and authored overrides', async () => {
  const { data, svg } = await buildStandardMapFromSource('maps/cave-entrance-dungeon');
  const id = 'secret-chamber-door';
  const door = data.features.find(feature => feature.id === id);
  const wall = data.features.find(feature => feature.id === door.interaction.hostFeatureId);
  const map = prepareMapPackage({ ...data, svg });
  const fitted = map.features.find(feature => feature.id === id);
  const aperture = fitted.capabilities.navigation.blockingPolygon;
  assert.deepEqual(aperture, [[30, 15.5], [31.2, 15.5], [31.2, 18.5], [30, 18.5]]);
  assert.deepEqual(fitted.capabilities.vision.polygon, aperture);
  assert.equal(door.geometry.points[0][0], 30.1);
  assert.equal(fitted.geometry.points[0][0], 30.1);
  assert.deepEqual(probeSegment(map, [29, 14.5], [32, 14.5], 'L4-1', { [id]: { open: true } }), blocked);
  // The same rule follows the wall normal on a rotated drawing.
  const rotate = points => points.map(([x, y]) => [0.8 * x - 0.6 * y, 0.6 * x + 0.8 * y]);
  const tilted = throughWallOpening(rotate(door.geometry.points), rotate(wall.geometry.points));
  assert.ok(Math.abs(openingFrame(tilted).depth - 1.2) < 1e-7);
  assert.ok(Math.abs(openingFrame(tilted).width - 3) < 1e-7);
  assert.equal(throughWallOpening(door.geometry.points, rotate(wall.geometry.points)), null);
  const override = structuredClone(data);
  const narrow = override.features.find(f => f.id === id);
  narrow.capabilities.navigation.blockingPolygon = narrow.geometry.points;
  const manual = prepareMapPackage({ ...override, svg }).features.find(f => f.id === id);
  assert.deepEqual(manual.capabilities.navigation.blockingPolygon, narrow.geometry.points);
});

test('the eight bundled map sources preserve sight and movement in both directions for every door and shutter', async () => {
  const counts = { door: 0, window: 0 };
  const verify = map => {
    for (const feature of map.features) {
      const kind = feature.interaction?.kind;
      if (kind !== 'door' && kind !== 'window') continue;
      counts[kind]++;
      const { cx, cy, depth, dx, dy } = openingFrame(feature.geometry.points, feature.interaction.widthEdgeFirst);
      const side = d => [cx - dy * d, cy + dx * d];
      const floor = feature.floorId || map.floors?.[0]?.id || 'L4-1';
      for (const sign of [-1, 1]) {
        const d = sign * (depth / 2 + 0.8);
        for (const open of [false, true, false]) {
          const state = kind === 'window' ? { shuttered: !open } : { open };
          const result = probeSegment(map, side(d), side(-d), floor, { [feature.id]: state });
          assert.deepEqual(result, !open ? blocked : kind === 'window' ? look : pass,
            [map.id, feature.id, sign, open].join('/'));
        }
      }
    }
  };
  for (const dir of ['ancient-ruins-camp', 'cave-entrance-dungeon', 'forest-ambush-bridge',
    'frontier-tavern-inn/1.1.0', 'harbor-warehouse', 'mountain-pass-fort', 'underground-temple']) {
    const { data, svg } = await buildStandardMapFromSource('maps/' + dir);
    verify(prepareMapPackage({ ...data, svg }));
  }
  for (const scene of ['district-hub', 'house-template', 'overview']) {
    const base = new URL('../maps/lanzhou-region/' + scene + '/', import.meta.url);
    const data = JSON.parse(await readFile(new URL('map.json', base), 'utf8'));
    verify(prepareMapPackage({ ...data, svg: await readFile(new URL('map.svg', base), 'utf8') }));
  }
  assert.deepEqual(counts, { door: 12, window: 10 });
});

const edit = { origin: { x: 6, y: 9 }, shape: 'circle', mode: 'to_rubble', floorId: 'L4-1',
  layers: 1, distance: 1.5, width: 3, angle: 60, heading: 0, depth: 1, residue: 'fire' };

test('environment drafts validate geometry and do not grant authority while disconnected', async () => {
  const map = await compile(projectFixture().project);
  for (const shape of ['circle', 'sector', 'rectangle']) {
    const area = environmentArea({ ...edit, shape }, map, 'env-check');
    assert.equal(area.shape, shape);
    assert.equal(area.sourceFloorId, 'L4-1');
    assert.equal(area.destructionMode, 'to_rubble');
  }
  for (const invalid of [
    { origin: { x: 50, y: 1 } }, { layers: 2 }, { heading: Infinity }, { width: -1 }, { mode: 'clear-all' },
    { floorId: 'L4-2' }, { shape: 'malformed' }, { residue: 'unsupported' },
  ]) assert.throws(() => environmentArea({ ...edit, ...invalid }, map, 'env-check'));
  assert.throws(() => environmentArea(edit, map, 'attack'));
  for (const [role, connected, retainsServerState, expected] of [
    ['gm', true, true, true], ['player', true, true, false], ['spectator', true, true, false],
    ['gm', false, true, false], ['offline', false, false, true],
  ]) assert.equal(mayEditEnvironment({ multiplayer: {
    getStatus: () => ({ connected, session: { role }, retainsServerState }),
  } }), expected);
});

test('the GM can preview, commit and undo a wall opening without an attack area or character damage', async () => {
  const { project } = projectFixture();
  const saved = JSON.stringify(project);
  const mapPackage = await compile(project);
  const scene = { id: 'play', mapPackage: { id: project.id, version: project.version },
    tokens: [], sceneEvents: [], attackAreas: [] };
  const state = projectWorldOperationState({ preferences: { worldV2: {
    schemaVersion: 4, id: 'world', name: 'Test', ruleset: { id: ruleset.id, version: ruleset.version },
    activeSceneId: scene.id, actors: [], scenes: [scene],
  } } });
  const original = structuredClone(state);
  const resolutionId = 'env-test';
  const preview = previewSceneArea(scene, mapPackage, environmentArea(edit, mapPackage, resolutionId), edit.floorId);
  const op = { type: 'scene.area.resolve', payload: {
    sceneId: scene.id, resolutionId, environment: edit, guard: preview.guard,
  } };
  const undo = { type: 'scene.area.undo', payload: { sceneId: scene.id, resolutionId } };
  const apply = (input, action, role = 'gm') => {
    const writes = worldOperationsToDocumentWrites([action], { worldId: 'world', sceneId: scene.id });
    return applyWorldOperations(input, documentWritesToWorldOperations(writes),
      { ruleset, mapPackage, source: { role }, rng: () => assert.fail('an environment edit cannot roll damage') }).state;
  };
  const change = fields => ({ ...op, payload: { ...op.payload, ...fields } });
  assert.equal(scene.sceneEvents.length, 0);
  assert.ok(preview.clipHits.some(hit => hit.featureId === 'wall-1'));
  assert.throws(() => apply(state, op, 'player'), /GM/);
  assert.throws(() => apply(state, op, 'spectator'), /GM/);
  assert.throws(() => apply(state, change({ sceneId: 'other' })), /切换/);
  assert.throws(() => apply(state, change({ targetIds: ['intruder'] })), /角色伤害/);
  assert.throws(() => apply(state, change({ formula: '4d6' })), /角色伤害/);
  assert.throws(() => apply(state, change({ environment: { ...edit, distance: 7 } })), /重新预览/);
  const applied = apply(state, op);
  const current = applied.preferences.worldV2.scenes[0];
  assert.deepEqual(state, original);
  assert.equal(current.attackAreas.length, 0);
  assert.equal(current.sceneEvents.length, 1);
  assert.equal(applied.preferences.chatSystem.messages.length, 1);
  assert.deepEqual(applied.preferences.chatSystem.messages[0].data.targeting.targetIds, []);
  assert.throws(() => apply(applied, op), /重新预览|已结算/);
  assert.throws(() => apply(applied, undo, 'player'), /GM/);
  assert.deepEqual(probe(mapPackage, 6, 10.5, 7.5, {}, current.sceneEvents), pass);
  const restored = apply(applied, undo).preferences.worldV2.scenes[0];
  assert.equal(restored.sceneEvents.length, 0);
  assert.deepEqual(probe(mapPackage, 6, 10.5, 7.5, {}, restored.sceneEvents), blocked);
  assert.equal(JSON.stringify(project), saved);
});

function traverse(mapPackage, id, x, y, shuttered) {
  const scene = { featureStates: { [id]: { shuttered } }, sceneEvents: [] };
  const token = { id: 'scout', placement: 'map', x, y, diameterMeters: 1, elevationMeters: 0, floorId: 'L4-1' };
  return resolveWindowTraversal({ scene, token, feature: mapPackage.features.find(f => f.id === id),
    mapPackage, source: { role: 'player' } });
}

test('the street block keeps its legacy window sill even with the shutters open', async () => {
  const source = new URL('../maps/lanzhou-region/district-hub/', import.meta.url);
  const data = JSON.parse(await readFile(new URL('map.json', source), 'utf8'));
  const svg = await readFile(new URL('map.svg', source), 'utf8');
  const map = prepareMapPackage({ ...data, svg });
  const id = 'market-east-win-south';
  for (const shuttered of [true, false, true]) {
    assert.deepEqual(probe(map, 23.7, 15.7, 12.5, { [id]: { shuttered } }), shuttered ? blocked : look);
    assert.equal(traverse(map, id, 23.7, 15.7, shuttered).code, shuttered ? 'window_shuttered' : 'ok');
  }
});

test('on a diagonal wall the landing and drawing use the same axes, with no sideways jump', async () => {
  const { project, wall, win } = projectFixture();
  wall.end = [18, 24];
  win.offset = 6;
  project.objects = [wall, win];
  const map = await compile(project);
  const { geometry, interaction } = map.features.find(f => f.id === win.id);
  const { cx, cy, width, depth, dx, dy } = openingFrame(geometry.points, interaction.widthEdgeFirst);
  assert.ok(Math.abs(width - win.width) < 1e-5);
  assert.ok(Math.abs(depth - (wall.thickness + 0.08)) < 1e-5);
  const cross = m => traverse(m, win.id, cx + dy, cy - dx, false);
  const checkAxis = result => {
    assert.equal(result.code, 'ok');
    assert.ok(result.to.x < cx && result.to.y > cy);
    assert.ok(Math.abs((result.to.x - cx) * dx + (result.to.y - cy) * dy) < 0.001);
  };
  // The crossing is axial. Only the final walk from the clear sill
  // to the adjacent legal grid centre may have a lateral component.
  assert.equal(map.gridSnap, 'cell');
  const snapped = cross(map);
  assert.equal(snapped.code, 'ok');
  assert.deepEqual([snapped.to.x,snapped.to.y],[6.75,14.25]);
  checkAxis(cross({ ...map, gridSnap: 'none' }));
  const landing = [cx - dy, cy + dx];
  project.grid.origin = landing.map(n => n % project.grid.meters - project.grid.meters / 2);
  const aligned = await compile(project);
  assert.equal(aligned.gridSnap, 'cell');
  const result = cross(aligned);
  checkAxis(result);
  assert.ok(Math.hypot(result.to.x - landing[0], result.to.y - landing[1]) < 1e-5);
});

test('a second wall between the actor and a nearby window prevents a remote action through it', async () => {
  const { project, wall, win } = projectFixture();
  const near = await compile(project);
  assert.equal(traverse(near, win.id, 17.25, 10.6, true).code, 'window_shuttered');
  project.objects.push({ ...translate(wall, [0, 0.8]), id: 'other-wall' });
  const behind = await compile(project);
  for (const closed of [false, true]) {
    assert.equal(traverse(behind, win.id, 17.25, 10.6, closed).code, 'window_line_of_sight_blocked');
  }
});

test('both leaves of a double door use the current local texture and the icon describes the current state', () => {
  const root = '/api/packages/maps/inn/1.0.0/files/assets/';
  const closed = root + 'shut.png', open = root + 'open.png';
  const images = [closed, closed, root + 'stone.png'].map(href => ({
    href, getAttribute(name) { return name === 'href' ? this.href : null; },
    setAttribute(name, value) { assert.equal(name, 'href'); this.href = value; },
  }));
  const group = {
    namespaceURI: 'http://www.w3.org/2000/svg', localName: 'g', dataset: {},
    querySelector: () => null, querySelectorAll: () => images,
  };
  const feature = { id: 'door', interaction: { closedAsset: closed, openAsset: open } };
  for (const value of [false, true, false]) {
    syncOpeningArt(group, feature, { open: value });
    assert.equal(group.dataset.openingState, value ? 'open' : 'closed');
    assert.deepEqual(images.map(i => i.href), [value ? open : closed, value ? open : closed, root + 'stone.png']);
  }
  feature.interaction.openAsset = 'https://invalid.example/open.svg';
  syncOpeningArt(group, feature, { open: true });
  assert.equal(images[0].href, closed);
  for (const kind of ['window', 'door']) assert.notEqual(openingIcon(kind, 'open'), openingIcon(kind, 'closed'));
  assert.notEqual(openingIcon('door', 'locked'), openingIcon('door', 'closed'));
});
