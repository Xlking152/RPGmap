import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { installedMapView } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { ORIGINAL_V4_MAPS } from '../scripts/release-map.mjs';
import { createNavigationGrid, isNavigationSegmentWalkable } from '../src/engine/navigation.js';
import { commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';
import { syncOpeningArt } from '../src/interaction/opening-art.js';
import { buildMapArchive, inspectMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { isPointVisibleInFvttLighting } from '../src/vision/lighting-composer.js';
import { doorScene, installed, parseSvg } from './helpers/door-scene.js';
import sheet from '../素材库/密室石门.json' with {type:'json'};

const doorId = 'secret-chamber-door', floorId = 'L4-1';
const ref = ORIGINAL_V4_MAPS.find(r => r.id === 'cave-entrance-dungeon');
const archive = inspectMapArchive(await readFile(new URL('../resources/bundled-maps/' + ref.localized, import.meta.url)));
const base = installed(archive);
const door = base.features.find(f => f.id === doorId);

function checkPassage(map, state, scene, clear, {occluders}) {
  const navigation = createNavigationGrid(map, deriveSceneState(scene.sceneEvents), null, {appState:state,
    moverContext:{floorId, diameterMeters:1, elevationMeters:0, resolveSupport:true}});
  for (const [y, passage] of [[17, clear], [14, false]]) {
    const west = {x:28.5, y}, east = {x:32.5, y};
    for (const [observer, target] of [[west,east], [east,west]]) {
      assert.equal(isNavigationSegmentWalkable(navigation, observer, target, {allowBlockedStart:false}), passage);
      const visible = elevationMeters => isPointVisibleInFvttLighting({occluders, ambientMode:'bright',
        observer:{...observer, elevationMeters}, target:{...target, elevationMeters}});
      assert.equal(visible(0), passage);
      assert.equal(visible(3), y === 17, 'the door is 2.6 m tall, the adjacent wall 4.5 m');
    }
  }
}

async function exercise(map, frames) {
  const {baseSvg, node, renderer, read, scene, apply, render, cycle, timeline, undo} = doorScene(map, doorId);
  assert.equal(node.getAttribute('filter'), 'url(#' + sheet.original.shadow + ')');
  const lamps = baseSvg.querySelectorAll('[data-lamp-for]');
  assert.equal(lamps.length, frames ? 5 : 0);
  const lightId = map.lights[0].id;
  function check(open, destroyed, lit = false) {
    const {parts, ruin} = render(open, destroyed);
    const keys = parts.map(p => p.getAttribute('data-joinery'));
    if (parts.length) assert.equal(parts[0].parentNode.getAttribute('transform'), 'rotate(90) translate(15.5 -31.1)');
    if (destroyed) {
      assert.equal(node.querySelector('[data-opening-art]'), null);
      assert.deepEqual(keys, frames ? ['broken'] : []);
      if (!frames) assert.equal(ruin.querySelector('image').getAttribute('href'), base.artAssets.decals.rubbleStone);
    } else {
      assert.equal(node.dataset.openingSkin, frames ? 'package' : 'oak');
      const opened = frames ? ['sill','leaf','leaf'] : ['step','sill','leaf','leaf'];
      assert.deepEqual(keys, open ? opened : ['door']);
    }
    const states = {door:'closed', sill:'open', leaf:'leaf', broken:'broken'};
    for (const [i, part] of parts.entries()) {
      const key = keys[i], href = part.getAttribute('href');
      if (frames) assert.ok(href === 'data:image/webp;base64,' + frames[states[key]], key);
      else assert.ok(href.endsWith('/oak-' + key + '.webp'), key);
    }

    const spatial = sceneVisionContext(map, scene(), null, {floorId});
    checkPassage(map, read(), scene(), open || destroyed, spatial);
    const emitting = new Set(spatial.lights.map(l => l.sceneLightId));
    assert.deepEqual(emitting, new Set(map.lights.filter(l => lit || l.id !== lightId).map(l => l.id)));
    for (const lamp of lamps) {
      const on = emitting.has(lamp.getAttribute('data-lamp-for'));
      assert.deepEqual(lamp.children.map(n => n.getAttribute('display')), on ? [null,'none'] : ['none',null]);
    }
  }
  const switchLight = state => apply([{type:'light.update', payload:{sceneId:'s', lightId, patch:{state}}}]);
  check(false, false, true);
  switchLight('extinguished');
  await cycle(check);
  switchLight('lit');
  check(false, false, true);
  // A terrain cut replaces the entire column. Ordinary door debris must not
  // cover that cut, including when the last direct hit is cached for reuse.
  for (const destructionMode of ['to_rubble','obliterate']) {
    const hit = commitProgressiveDamageEvent(scene(), {id:'blast', shape:'circle', origin:{x:30.6,y:17},
      radius:1.7, sourceFloorId:floorId, zRange:[0,2.5], destructionEnabled:true, destructionVersion:2,
      destructionMode}, map.features, ['door'], map);
    timeline(hit.state.sceneEvents);
    renderer.render();
    assert.ok(node.classList.contains('scene-destroyed'));
    assert.equal(baseSvg.querySelector('[data-ruin-for="' + doorId + '"]'), null);
    undo();
    check(false, false, true);
  }
}

test('original dungeon door retains oak, stone debris and the previous open state on repair', async () => {
  const original = await installedMapView(base, base, {original:true});
  assert.strictEqual(original, base);
  assert.equal(base.fingerprint, ref.fingerprint);
  assert.deepEqual(door.destructible, {enabled:true, maxHp:40, material:'wood'});
  assert.equal(door.ruinStyle, 'timber-earth');
  assert.equal(door.capabilities.navigation.blockingHeightMeters, 2.6);
  assert.equal(door.capabilities.vision.blockingHeightMeters, 2.6);
  // The image is inset. The live aperture must span the full wall thickness.
  const aperture = [[30,15.5],[31.2,15.5],[31.2,18.5],[30,18.5]];
  assert.deepEqual(door.capabilities.navigation.blockingPolygon, aperture);
  assert.deepEqual(door.capabilities.vision.polygon, aperture);
  await exercise(original);
});

const slots = ['closed','open','leaf','broken'];
const withoutDoor = svg => svg.replace(/ data-door-(?:closed|open|leaf|broken)="[^"]*"/g, '');

test('one verified crypt door follows all four frames without changing the map or its five lamp fixtures', async () => {
  assert.deepEqual([sheet.mapId, sheet.version, sheet.fingerprint, sheet.objectId, sheet.hostFeatureId, sheet.floorId],
    [base.id, base.version, base.fingerprint, door.id, door.interaction.hostFeatureId, floorId]);
  assert.deepEqual(sheet.pointMeters, door.center);
  assert.deepEqual(sheet.rectMeters, [30.1,15.5,1,3]);
  const original = archive.svg.match(/<g id="feature-secret-chamber-door".*?<\/g><\/g>/)[0];
  assert.equal(mapFileHash(Buffer.from(original)), sheet.original.groupSha256);
  for (const slot of ['closed','open']) {
    const {archivePath, sha256} = sheet.original[slot];
    assert.ok(door.interaction[slot + 'Asset'].endsWith('/' + archivePath));
    assert.equal(mapFileHash(archive.files.get(archivePath)), sha256);
  }
  const view = await installedMapView(base, base);
  assert.ok(view.createSvg() === view.svg);
  for (const k of Object.keys(base)) if (k !== 'svg' && k !== 'createSvg') assert.ok(view[k] === base[k], k);
  const frames = {};
  const [node, extra] = parseSvg(view.svg).querySelectorAll('[data-door-closed]');
  assert.ok(node && !extra && node.dataset.featureId === doorId);
  for (const slot of slots) {
    const image = await editorMaterials(sheet.states[slot]);
    assert.deepEqual([image.width, image.height], sheet.pixels[slot]);
    assert.ok(node.getAttribute('data-door-' + slot) === image.data, slot);
    frames[slot] = image.data;
  }
  assert.equal(new Set(Object.values(frames)).size, 4);
  await exercise(view, frames);
  // A same-size library revision should update both leaves, without touching
  // the sill, closed panel, rubble, or any of the five original lamps.
  const catalogue = structuredClone(await editorMaterials());
  const leaf = await editorMaterials('kit-iron-leaf');
  catalogue.find(r => r.id === sheet.states.leaf).imageId = leaf.id;
  const materials = id => !id ? catalogue : id === sheet.states.leaf ? leaf : editorMaterials(id);
  const revision = await installedMapView(base, base, {materials});
  assert.ok(revision.svg !== view.svg && revision.svg === view.svg.replace(frames.leaf, leaf.data));
  await exercise(revision, {...frames, leaf:leaf.data});
  assert.strictEqual(await installedMapView(base, base, {original:true}), base);
  assert.ok(!base.svg.includes('data-door-'));
});

test('a repacked dungeon, a different receipt or a hand-edited door keeps the author’s artwork', async () => {
  const data = structuredClone(archive.data);
  const pair = data.artAssets.doors[doorId];
  const interaction = data.features.find(f => f.id === doorId).interaction;
  const assets = new Map([...archive.files].filter(([path]) => path.startsWith('assets/')));
  for (const slot of ['closed','open']) {
    pair[slot] = interaction[slot + 'Asset'] = 'assets/personal-' + slot + '.webp';
    assets.set(pair[slot], assets.get(sheet.original[slot].archivePath));
  }
  const svg = archive.svg.replace(sheet.original.closed.archivePath, pair.closed);
  const edited = installed(inspectMapArchive(buildMapArchive({data, svg, assets, metadata:{author:'RPGmap'}})));
  assert.notEqual(edited.fingerprint, base.fingerprint);
  assert.equal(edited.version, base.version);
  assert.ok(await installedMapView(edited, edited) === edited);
  assert.ok(await installedMapView(base, edited) === base);
  const unverified = {...base, source:'built-in'};
  assert.ok(await installedMapView(unverified, unverified) === unverified);
  const node = parseSvg(edited.svg).querySelector('#feature-' + doorId);
  const feature = edited.features.find(f => f.id === doorId);
  for (const open of [false,true,false]) {
    syncOpeningArt(node, feature, {open}, edited.artAssets);
    assert.equal(node.dataset.openingSkin, undefined);
    assert.ok(node.querySelector('image').getAttribute('href').endsWith(open ? pair.open : pair.closed));
  }
  const features = patch => base.features.map(f => f === door ? {...f, ...patch} : f);
  const marker = 'data-feature-id="' + doorId + '"';
  for (const patch of [
    {features:features({floorId:'L4-2'})}, {features:features({center:[30,17]})},
    {features:features({destructible:{...door.destructible, material:'stone'}})},
    {features:features({geometry:{...door.geometry, points:door.geometry.points.slice(1)}})},
    {artAssets:{...base.artAssets, joinery:{[doorId]:pair}}},
    {features:features({interaction:{...door.interaction, openAsset:'custom.webp'}})},
    {features:features({interaction:{...door.interaction, hostFeatureId:'chamber-divider-west'}})},
    {features:base.features.concat(door)},
    {svg:base.svg.replace(marker, marker + ' opacity=".75"')},
    {svg:base.svg.replace('</svg>', '<g ' + marker + '/></svg>')},
    {svg:base.svg.replace(sheet.original.closed.archivePath, 'assets/custom.webp')},
    ...['closed','open'].map(key => ({manifest:{...base.manifest,
      files:base.manifest.files.filter(f => f.path !== sheet.original[key].archivePath)}})),
  ]) {
    // Simulate edits after the installed archive fingerprint was checked.
    const map = {...base, ...patch}, view = await installedMapView(map, map);
    assert.ok(!view.svg.includes('data-door-'), Object.keys(patch)[0]);
    assert.equal(view.svg.match(/ data-lamp-for=/g)?.length, 5);
    assert.strictEqual(view.features, map.features);
  }
});

test('an incomplete or invalid door set falls back together, independently of the iron lamps', async () => {
  const all = await editorMaterials();
  const ids = Object.values(sheet.states);
  const view = await installedMapView(base, base);
  const lampsOnly = withoutDoor(view.svg);
  assert.ok(lampsOnly !== view.svg);
  const missing = id => async key => key === id ? null : editorMaterials(key);
  for (const id of ids) {
    const partial = await installedMapView(base, base, {materials:missing(id)});
    assert.ok(partial.svg === lampsOnly, id);
  }
  for (const change of [
    rows => rows.push(rows.find(r => r.id === sheet.states.leaf)),
    rows => { rows.find(r => r.id === sheet.states.open).width++; },
    rows => { rows.find(r => r.id === sheet.states.closed).prefabs[0].files.ruin = 'kit-iron-leaf'; },
  ]) {
    const rows = structuredClone(all);
    change(rows);
    const materials = id => id ? editorMaterials(id) : rows;
    assert.ok((await installedMapView(base, base, {materials})).svg === lampsOnly);
  }
  const badBytes = async id => id === sheet.states.broken ? {...await editorMaterials(id), data:'AAAA'} : editorMaterials(id);
  assert.ok((await installedMapView(base, base, {materials:badBytes})).svg === lampsOnly);
  const doorOnly = await installedMapView(base, base, {materials:missing('cf-l4-candelabra-torch-off')});
  assert.ok(doorOnly.svg.includes('data-door-'));
  const bank=/<g id="underground-river-bank">.*?<\/g>/;
  const edge=bank.exec(doorOnly.svg)?.[0];
  assert.ok(edge && edge===bank.exec(view.svg)?.[0]);
  assert.ok(withoutDoor(doorOnly.svg).replace(bank,'').replace(/\?skin=img-[a-f0-9]{64}/g,'') === base.svg);
  assert.ok((await installedMapView(base, base)).svg === view.svg);
});
