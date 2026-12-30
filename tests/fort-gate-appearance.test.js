import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { installedMapView } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { ORIGINAL_V4_MAPS } from '../scripts/release-map.mjs';
import { commitProgressiveDamageEvent, deriveSceneState } from '../src/engine/state.js';
import { supportAt } from '../src/engine/support.js';
import { syncOpeningArt } from '../src/interaction/opening-art.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { buildMapArchive, inspectMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { previewEnvironment } from '../src/scene/environment-change.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { isPointVisibleInFvttLighting } from '../src/vision/lighting-composer.js';
import { doorScene, installed, parseSvg } from './helpers/door-scene.js';
import sheet from '../素材库/山隘升降闸.json' with {type:'json'};

const id = 'fort-portcullis', floorId = 'L4-1';
const ref = ORIGINAL_V4_MAPS.find(r => r.id === 'mountain-pass-fort');
const source = await buildStandardMapFromSource(ref.sourceDir);
const archive = inspectMapArchive(buildMapArchive({...source, metadata:{author:'RPGmap'}}));
const base = installed(archive);
const gate = base.features.find(f => f.id === id);
const center = {x:39.75, y:15.75};
const elevation = (map, derived, point) => supportAt(point, map, derived, floorId).elevationMeters;

function checkRoute(map, room) {
  const validate = createMovementAuthority(() => map);
  return (clear, bridge = true) => {
    const scene = room.scene(), derived = deriveSceneState(scene.sceneEvents);
    const {occluders, lights} = sceneVisionContext(map, scene, null, {floorId});
    assert.deepEqual(lights.map(l => l.sceneLightId), base.lights.map(l => l.id));
    const point = (x, y = center.y, elevationMeters = elevation(map, derived, {x,y})) => ({x, y, elevationMeters, floorId});
    function probe(from, to, walk, see) {
      const token = {id:'scout', actorId:'pc', placement:'map', diameterMeters:1, ...from};
      const current = {...scene, tokens:[token]};
      const world = {...room.read().preferences.worldV2, scenes:[current]};
      // A horizontal drag keeps the mover's elevation. Sight samples both
      // endpoint heights, including the 3 m drop to the western bridge.
      const path = validate({state:{preferences:{worldV2:world}}, world, scene:current,
        token, origin:token, waypoints:[{...to, elevationMeters:from.elevationMeters}], capabilities:{canMove:true}});
      const visible = isPointVisibleInFvttLighting({observer:from, target:to, occluders,
        ambientMode:'bright', maxVisionMeters:45});
      assert.deepEqual([path.valid, visible], [walk, see], JSON.stringify({from,to}));
      if (!walk) assert.equal(path.code, 'path_blocked');
    }
    const west = point(36.75), lip = point(38.25), east = point(41.25);
    assert.deepEqual([west, lip, point(center.x), east].map(p => p.elevationMeters), [0,3,3,3]);
    probe(west, east, clear, clear);
    probe(east, west, clear, true);
    const bank = point(21);
    probe(bank, east, clear && bridge, clear);
    probe(east, bank, clear && bridge, true);
    for (const [a,b] of [[38.25,41.25],[41.25,38.25]]) {
      for (const y of [12,19.75]) probe(point(a,y), point(b,y), false, false);
      // Existing height rules differ at the threshold. Exactly 3 m clears
      // the line of sight, but only an elevation above 3 m clears movement.
      for (const z of [0,3,3.01]) probe(point(a,center.y,z), point(b,center.y,z), clear || z > 3, clear || z >= 3);
    }
  };
}

async function exercise(map, frames) {
  const room = doorScene(map, id), {node, baseSvg, renderer, actions, undo} = room;
  const passage = checkRoute(map, room);
  let previous;
  const check = (open, destroyed) => {
    const {parts, ruin} = room.render(open, destroyed);
    const art = (ruin || node).querySelector('[data-opening-art]');
    const keys = parts.map(p => p.getAttribute('data-joinery'));
    if (art) assert.equal(art.getAttribute('transform'), 'rotate(90) translate(13.5 -40.5)');
    if (destroyed) assert.equal(node.querySelector('[data-opening-art]'), null);
    if (!frames) {
      if (!destroyed) assert.equal(node.dataset.openingSkin, 'oak');
      if (destroyed) assert.equal(ruin.querySelector('image').getAttribute('href'), map.artAssets.decals.rubbleStone);
      assert.deepEqual(keys, destroyed ? [] : open ? ['step','sill','leaf','leaf'] : ['door']);
    } else {
      assert.deepEqual(keys.sort(), destroyed ? ['broken'] : ['gate','guides']);
      const states = {gate:'closed', guides:'open', broken:'broken'};
      for (const part of parts) {
        const slot = states[part.getAttribute('data-joinery')];
        assert.ok(part.getAttribute('href') === 'data:image/webp;base64,' + frames[slot], slot);
      }
      if (destroyed) previous = null;
      else {
        const moving = art.querySelector('[data-joinery="gate"]');
        const guides = art.querySelector('[data-joinery="guides"]');
        const viewport = moving.parentNode;
        // A reversal must move the existing grille, not replace its tracks.
        if (previous) assert.ok(moving === previous.moving && guides === previous.guides);
        previous = {moving, guides};
        assert.equal(viewport.localName, 'svg');
        assert.equal(viewport.getAttribute('overflow'), 'hidden');
        for (const fixed of [viewport, guides]) {
          assert.equal(Number(fixed.getAttribute('width')), 4.5);
          assert.equal(Number(fixed.getAttribute('height')), 1.5);
        }
        assert.equal(Number(guides.getAttribute('y')), 0);
        assert.equal(Number(moving.getAttribute('height')), 1.5);
        assert.equal(Number(moving.getAttribute('y')), open ? -1.5 : 0);
      }
    }
    passage(open || destroyed);
  };
  check(false, false);
  await room.cycle(check);

  // The lift does not replace the main bridge. A broken bridge cuts the
  // approach while the passage on the plateau remains clear in both directions.
  assert.ok((await actions.open(id)).ok);
  assert.ok((await actions.damage('bridge-1')).ok);
  renderer.render();
  passage(true, false);
  undo();
  check(true, false);
  assert.ok((await actions.close(id)).ok);
  for (const destructionMode of ['to_rubble','obliterate']) {
    const hit = commitProgressiveDamageEvent(room.scene(), {id:'cut', shape:'circle', origin:center,
      radius:2.5, sourceFloorId:floorId, zRange:[0,2.5], destructionEnabled:true, destructionVersion:2,
      destructionMode}, map.features, ['door'], map);
    room.timeline(hit.state.sceneEvents);
    renderer.render();
    assert.ok(node.classList.contains('scene-destroyed'));
    assert.equal(baseSvg.querySelector('[data-ruin-for="' + id + '"]'), null);
    assert.equal(elevation(map, deriveSceneState(room.scene().sceneEvents), center), 0);
    undo();
    check(false, false);
  }
}

test('the original fort has a 3 m wooden door between two 3.6 m walls on a raised plateau', async () => {
  assert.equal(base.fingerprint, ref.fingerprint);
  assert.deepEqual(gate.destructible, {enabled:true, material:'wood', maxHp:40});
  assert.deepEqual(gate.geometry.points, [[39,13.5],[40.5,13.5],[40.5,18],[39,18]]);
  assert.deepEqual(gate.capabilities.vision.polygon, gate.geometry.points);
  assert.equal(gate.interaction.hostFeatureId, 'west-rampart');
  assert.equal(gate.interaction.initialState.open, false);
  for (const [key, height] of [[id,3],['west-rampart',3.6],['west-bastion',3.6]]) {
    const {navigation, vision} = base.features.find(f => f.id === key).capabilities;
    assert.deepEqual([navigation.blockingHeightMeters, vision.blockingHeightMeters], [height,height]);
  }
  assert.equal(base.lights.length, 8);
  assert.ok(await installedMapView(base, base, {original:true}) === base);
  await exercise(base);
});

test('only the registered fort gate switches from swinging leaves to one clipped vertical grille', async () => {
  assert.deepEqual([sheet.mapId, sheet.version, sheet.fingerprint, sheet.objectId, sheet.hostFeatureId, sheet.floorId],
    [base.id, base.version, base.fingerprint, gate.id, gate.interaction.hostFeatureId, floorId]);
  assert.deepEqual([sheet.pointMeters, sheet.rectMeters, sheet.angle, sheet.lift],
    [gate.center, [39,13.5,1.5,4.5], 90, true]);
  const group = archive.svg.match(/<g id="feature-fort-portcullis".*?<\/g><\/g>/)[0];
  assert.equal(mapFileHash(Buffer.from(group)), sheet.original.groupSha256);
  for (const slot of ['closed','open']) {
    const {archivePath, sha256} = sheet.original[slot];
    assert.ok(gate.interaction[slot + 'Asset'].endsWith('/' + archivePath));
    assert.equal(mapFileHash(archive.files.get(archivePath)), sha256);
  }
  const view = await installedMapView(base, base);
  assert.ok(view.createSvg() === view.svg);
  for (const k of Object.keys(base)) if (k !== 'svg' && k !== 'createSvg') assert.ok(view[k] === base[k], k);
  const [node, extra] = parseSvg(view.svg).querySelectorAll('[data-door-lift]');
  assert.ok(node && !extra && node.dataset.featureId === id);
  assert.equal(node.getAttribute('data-door-lift'), '1');
  assert.equal(node.getAttribute('filter'), 'url(#' + sheet.original.shadow + ')');
  const frames = {};
  for (const slot of ['closed','open','broken']) {
    const image = await editorMaterials(sheet.states[slot]);
    assert.deepEqual([image.width, image.height], sheet.pixels[slot]);
    assert.ok(node.getAttribute('data-door-' + slot) === image.data, slot);
    frames[slot] = image.data;
  }
  assert.equal(new Set(Object.values(frames)).size, 3);
  const withoutGate=await installedMapView(base,base,{materials:id=>id===sheet.states.open?null:editorMaterials(id)});
  assert.equal(withoutGate.svg.match(/ data-lamp-for=/g).length,8);
  assert.ok(view.svg.replace(/ data-door-(?:lift|closed|open|broken)="[^"]*"/g, '') === withoutGate.svg);
  await exercise(view, frames);
  assert.ok(await installedMapView(base, base, {original:true}) === base);
  assert.ok(!base.svg.includes('data-door-'));
});

test('an old save restores a raised or broken gate without changing its scene history', async () => {
  const old = doorScene(base, id);
  assert.ok((await old.actions.open(id)).ok);
  const view = await installedMapView(base, base);
  for (const broken of [false,true]) {
    if (broken) assert.ok((await old.actions.damage(id)).ok);
    const saved = structuredClone(old.scene());
    const resumed = doorScene(view, id, old.read());
    const {parts} = resumed.render(true, broken);
    assert.deepEqual(parts.map(p => p.getAttribute('data-joinery')).sort(), broken ? ['broken'] : ['gate','guides']);
    assert.deepEqual(resumed.scene().featureStates, saved.featureStates);
    assert.deepEqual(resumed.scene().sceneEvents, saved.sceneEvents);
    if (broken) assert.ok((await resumed.actions.restore(id)).ok);
    const raised = resumed.render(true, false).parts.find(p => p.getAttribute('data-joinery') === 'gate');
    assert.ok(Number(raised.getAttribute('y')) < 0);
    assert.deepEqual(old.scene(), saved);
  }
});

test('a severe surface mark on a saved gate stays cosmetic through opening, closing and undo', async () => {
  const old = doorScene(base, id);
  const environment = {version:4, mode:'severe', scope:'one', featureId:id, floorId, origin:center};
  const resolutionId = 'env-gate-mark';
  const {guard} = previewEnvironment(old.scene(), base, environment, resolutionId);
  old.apply([{type:'scene.area.resolve', payload:{sceneId:'s', environment, resolutionId, guard}}]);
  const view = await installedMapView(base, base);
  const room = doorScene(view, id, old.read());
  const passage = checkRoute(view, room);
  for (const action of [null,'open','close']) {
    if (action) assert.ok((await room.actions[action](id)).ok);
    const open = action === 'open';
    const {parts} = room.render(open, false);
    assert.deepEqual(parts.map(n => n.getAttribute('data-joinery')).sort(), ['gate','guides']);
    assert.equal(room.node.querySelectorAll('[data-damage-mark="severe"]').length, 1);
    passage(open);
  }
  room.apply([{type:'scene.area.undo', payload:{sceneId:'s', resolutionId}}]);
  room.render(false, false);
  assert.equal(room.node.querySelector('[data-damage-mark]'), null);
});

test('edited copies, ambiguous mounts and other doors sharing the same old stock images stay independent', async () => {
  const marker = 'data-feature-id="' + id + '"';
  const svg = source.svg.replace(marker, marker + ' opacity=".75"');
  const copy = installed(inspectMapArchive(buildMapArchive({...source, svg, metadata:{author:'RPGmap'}})));
  assert.notEqual(copy.fingerprint, base.fingerprint);
  assert.ok(await installedMapView(copy, copy) === copy);
  assert.ok(await installedMapView(base, copy) === base);
  const change = patch => ({features:base.features.map(f => f === gate ? {...f, ...patch} : f)});
  for (const patch of [
    {source:'built-in'}, {fingerprint:'0'.repeat(64)}, {features:base.features.concat(gate)},
    change({center:[39,15.75]}), change({floorId:'L4-2'}), change({assetId:'kit-iron-door'}),
    change({interaction:{...gate.interaction, initialState:{open:true}}}),
    change({interaction:{...gate.interaction, hostFeatureId:'west-bastion'}}),
    change({interaction:{...gate.interaction, openAsset:'assets/personal.webp'}}),
    change({destructible:{...gate.destructible, maxHp:50}}),
    {artAssets:{...base.artAssets, joinery:{[id]:{...base.artAssets.doors[id], leaf:'personal.webp'}}}},
    {svg:base.svg.replace(marker, marker + ' opacity=".75"')},
    {svg:base.svg.replace('</svg>', '<g ' + marker + '/></svg>')},
    ...['closed','open'].map(key => ({manifest:{...base.manifest,
      files:base.manifest.files.filter(f => f.path !== sheet.original[key].archivePath)}})),
  ]) {
    const map = {...base, ...patch};
    const shown=await installedMapView(map,map);
    assert.ok(!shown.svg.includes('data-door-'),Object.keys(patch)[0]);
    if(patch.source || patch.fingerprint) assert.strictEqual(shown,map);
    else assert.equal(shown.svg.match(/ data-lamp-for=/g)?.length,8);
    assert.strictEqual(shown.features,map.features);
  }
  const inn = ORIGINAL_V4_MAPS.find(r => r.id === 'frontier-tavern-inn' && r.version === '1.0.1');
  const other = installed(inspectMapArchive(await readFile(new URL('../resources/bundled-maps/' + inn.localized, import.meta.url))));
  const tavern = await installedMapView(other, other);
  const root = parseSvg(tavern.svg);
  const doors = tavern.features.filter(f => f.interaction?.kind === 'door' && f.assetId === gate.assetId);
  assert.equal(doors.length, 6);
  for (const otherDoor of doors) {
    const node = root.querySelector('#feature-' + otherDoor.id);
    syncOpeningArt(node, otherDoor, {open:true}, tavern.artAssets);
    assert.equal(node.hasAttribute('data-door-lift'), false);
    assert.equal(node.querySelectorAll('[data-joinery="leaf"]').length, 2);
  }
});

test('a missing, damaged or incorrectly paired lift frame restores the entire stock gate', async () => {
  const {closed, open, broken} = sheet.states;
  const ids = [closed, open, broken];
  const catalogue = (await editorMaterials()).filter(r => ids.includes(r.id));
  const stock = async materials => {
    const shown=await installedMapView(base,base,{materials});
    assert.ok(!shown.svg.includes('data-door-'));
    assert.strictEqual(shown.features,base.features);
    assert.strictEqual(shown.artAssets,base.artAssets);
  };
  for (const missing of ids) await stock(id => id === missing ? null : editorMaterials(id));
  for (const edit of [
    (rows, byId) => rows.push(byId[open]),
    (rows, byId) => { byId[open].imageId = byId[broken].imageId; },
    (rows, byId) => { byId[closed].prefabs[0].item.lift = false; },
    (rows, byId) => { byId[closed].prefabs[0].files.leaf = 'kit-iron-leaf'; },
    (rows, byId) => { byId[closed].prefabs[0].files.ruin = 'kit-crypt-rubble'; },
  ]) {
    const rows = structuredClone(catalogue);
    edit(rows, Object.fromEntries(rows.map(r => [r.id,r])));
    await stock(id => id ? editorMaterials(id) : rows);
  }
  await stock(async id => id === broken ? {...await editorMaterials(id), data:'AAAA'} : editorMaterials(id));
  await stock(id => editorMaterials(id === closed ? 'kit-crypt-door' : id));
  assert.ok((await installedMapView(base, base)).svg.includes('data-door-lift="1"'));
});
