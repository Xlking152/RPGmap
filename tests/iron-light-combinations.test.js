import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import sax from 'sax';
import { installedMapView } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { ORIGINAL_V4_MAPS } from '../scripts/release-map.mjs';
import { deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';
import { createFeatureOperations } from '../src/interaction/operations.js';
import { standingCheck } from '../src/interaction/standing.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive, mapArchiveAssetUrl, mapFileHash, rewriteMapArchiveResources } from '../src/packages/map-archive.js';
import { createSceneRenderer } from '../src/render/scene-renderer.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { buildLightSpillRenderData } from '../src/vision/lighting-composer.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import sheet from '../素材库/锻铁烛台.json' with {type:'json'};

import votive from '../素材库/青焰供灯.json' with {type:'json'};

const floorId = 'L4-1', all = 31;

// A small SVG DOM for the two single-storey boards. Preserve real group order,
// feature identity and damage classes without launching Leaflet in Node.
function projectedSvg(svg) {
  const stack = [], ids = new Map(), nodes = [];
  function element(localName, attributes = {}) {
    const classes = new Set();
    return {
      localName, children: [], addEventListener() {},
      classList: {add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c)},
      get childNodes() { return this.children; },
      get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; },
      hasAttribute: k => Object.hasOwn(attributes, k),
      getAttribute: k => attributes[k] ?? null,
      setAttribute(k, v) { attributes[k] = String(v); },
      removeAttribute(k) { delete attributes[k]; },
      append(...children) { for (const child of children) this.insertBefore(child, null); },
      insertBefore(child, at) {
        child.remove();
        this.children.splice(at ? this.children.indexOf(at) : this.children.length, 0, child);
        child.parentNode = this;
      },
      remove() {
        if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
        this.parentNode = null;
      },
      querySelector: selector => ids.get(selector.slice(1)),
    };
  }
  const parser = sax.parser(true, {strictEntities:true});
  parser.onopentag = ({name, attributes}) => {
    const node = element(name, attributes);
    if (attributes.id) ids.set(attributes.id, node);
    nodes.push(node);
    stack.at(-1)?.append(node);
    stack.push(node);
  };
  parser.onclosetag = () => stack.pop();
  parser.write(svg).close();
  const root = nodes[0];
  root.ownerDocument = {createElementNS: (_, name) => element(name), getElementById: id => ids.get(id)};
  root.querySelectorAll = selector => nodes.filter(n => n.hasAttribute(selector.slice(1, -1)));
  return root;
}

async function installed(id) {
  const ref = ORIGINAL_V4_MAPS.find(m => m.id === id);
  const temple = id === 'underground-temple';
  const bytes = temple
    ? buildMapArchive({...await buildStandardMapFromSource(ref.sourceDir), metadata:{author:'RPGmap'}})
    : await readFile(new URL('../resources/bundled-maps/' + ref.localized, import.meta.url));
  const archive = inspectMapArchive(bytes);
  const {manifest, fingerprint} = archive;
  const base = prepareMapPackage({...rewriteMapArchiveResources(archive, manifest), manifest, fingerprint},
    {source:'installed-map-package'});
  const map = await installedMapView(base, base);
  const entry = sheet.packages.find(p => p.mapId === id);
  assert.equal(fingerprint, ref.fingerprint);
  assert.deepEqual([map.id, map.version, fingerprint], [entry.mapId, entry.version, entry.fingerprint]);
  assert.strictEqual(map.features, base.features);
  assert.strictEqual(map.lights, base.lights);
  assert.equal(map.lights.length, temple ? 18 : 5);
  if (temple) {
    const votiveGroups = svg => svg.match(/<g id="feature-votive-\d+"[^>]*>.*?<\/g>/g);
    const original = votiveGroups(base.svg);
    assert.equal(original.length, 13);
    const onlyIron = await installedMapView(base, base, {materials:key => key===votive.offId ? null : editorMaterials(key)});
    assert.deepEqual(votiveGroups(onlyIron.svg), original);
    assert.equal(votiveGroups(map.svg).filter(s => s.includes('data-lamp-for="auto-light-votive-')).length, 13);
  }
  const stands = standingCheck(map, {sceneEvents:[]}, deriveSceneState([]), floorId, 1);
  // Temple declares blockers in its archive. The existing L5 adapter makes
  // ordinary props passable on both live maps, regardless of their light state.
  assert.deepEqual([entry.rawBlocksMovement, entry.blocksMovement], [temple, false]);
  assert.equal(entry.lights.length, 5);
  assert.equal(new Set(entry.lights.map(r => r.objectId)).size, 5);
  assert.equal(new Set(entry.lights.map(r => r.lightId)).size, 5);
  for (const row of entry.lights) {
    const raw = archive.data.features.find(f => f.id === row.objectId);
    const feature = map.features.find(f => f.id === row.objectId);
    const light = map.lights.find(l => l.id === row.lightId);
    assert.equal(raw.capabilities.navigation.blocks, temple);
    assert.deepEqual([feature.layer, feature.capabilities.navigation.blocks, feature.capabilities.vision], ['L5', false, null]);
    assert.deepEqual([feature.assetId, light.fixtureAssetId, light.attachedFeatureId], [sheet.assetId, sheet.assetId, feature.id]);
    assert.deepEqual([light.floorId, light.x, light.y], [row.floorId, ...row.pointMeters]);
    assert.equal(stands(light), true, feature.id);
  }
  const images = await Promise.all([sheet.assetId, sheet.offId].map(async id => (await editorMaterials(id)).id));
  return {base, map, rows:entry.lights, images};
}

function room({map, rows, images, binding=sheet}) {
  const baseSvg = projectedSvg(map.createSvg());
  const references = new Set();
  const groups = baseSvg.querySelectorAll('[data-lamp-for]');
  assert.equal(groups.length, map.lights.length);
  assert.deepEqual(groups.map(g=>g.getAttribute('data-lamp-for')).sort(), map.lights.map(l=>l.id).sort());
  const slots = rows.map(row => {
    const node = groups.find(g => g.getAttribute('data-lamp-for') === row.lightId);
    const feature = baseSvg.querySelector('#feature-' + row.objectId);
    assert.ok(node && feature, row.lightId);
    let owner = node.parentNode;
    while (owner && !owner.hasAttribute('data-feature-id')) owner = owner.parentNode;
    assert.strictEqual(owner, feature, row.objectId);
    assert.equal(node.getAttribute('data-lamp-at'), [row.floorId, ...row.pointMeters].join());
    assert.equal(node.getAttribute('data-lamp-fixture'), [row.objectId, binding.assetId].join());
    assert.deepEqual(node.children.map(n => [n.localName, n.getAttribute('display')]), [['g', null], ['g', 'none']]);
    for (const [i, frame] of node.children.entries()) {
      const [use] = frame.children;
      const href = use.getAttribute('href');
      const filter = (use.getAttribute('filter') || feature.getAttribute('filter')).slice(4, -1);
      if (binding.shadow.archiveFilter) {
        assert.equal(filter, '#'+binding.shadow.archiveFilter);
        assert.equal(use.hasAttribute('filter'), false);
      }
      references.add(href);
      references.add(filter);
      assert.equal(baseSvg.querySelector(filter).localName, 'filter');
      const image = baseSvg.querySelector(href);
      assert.equal(image.localName, 'image');
      assert.deepEqual([+use.getAttribute('x'), +use.getAttribute('y'),
        +image.getAttribute('width'), +image.getAttribute('height')], row.rectMeters);
      const src = image.getAttribute('href');
      const id = src === mapArchiveAssetUrl(map, binding.archivePath) ? 'img-' + binding.sha256
        : 'img-' + mapFileHash(Buffer.from(src.split(',')[1], 'base64'));
      assert.equal(id, images[i], row.lightId);
    }
    return {node, feature};
  });
  assert.equal(references.size, 3, 'one shared pair and shadow per map');
  const targetIds = new Set(rows.map(r => r.lightId));
  const otherLights = s => s.lights.filter(l => !targetIds.has(l.id));
  const others = otherLights(map).reverse();
  assert.equal(others.length, map.id === 'underground-temple' ? 18-rows.length : 0);
  const worldV2 = {schemaVersion:4, id:map.id, activeSceneId:'s', actors:[], statusDefinitions:[],
    scenes:[{id:'s', mapPackage:{id:map.id, version:map.version}, lights:[...map.lights].reverse(),
      sceneEvents:[], featureStates:{}, tokens:[], attackAreas:[]}]};
  let state = projectWorldOperationState({preferences:{worldV2}}), revision = 0;
  const scene = () => state.preferences.worldV2.scenes[0];
  const renderer = createSceneRenderer({baseSvg, mapPackage:map,
    getSceneEvents:() => scene().sceneEvents, getLights:() => scene().lights});
  const polygons = () => buildLightSpillRenderData({...sceneVisionContext(map, scene(), null, {floorId}), floorId}).lightPolygons;
  const otherPolygons = items => items.filter(p => others.some(l=>l.id===p.id));
  const originalPolygons = structuredClone(otherPolygons(polygons()));
  assert.equal(originalPolygons.length, others.length);
  function apply(ops, role = 'gm') {
    state = applyWorldOperations(state, ops, {ruleset, mapForScene:() => map, source:{role, userId:role}}).state;
    revision++;
    renderer.render();
  }
  const op = (type, payload, role) => apply([{type, payload:{sceneId:'s', ...payload}}], role);
  const actions = createFeatureOperations({mapPackage:map, getState:() => state, readState:() => state,
    getStateRevision:() => revision, replaceState:() => assert.fail('unexpected legacy write'),
    performOperations:ops => apply(ops)});
  const undo = () => op('scene.content.replace', {expectedSceneEvents:scene().sceneEvents,
    sceneEvents:undoLastSceneEvent(scene()).sceneEvents});
  const set = bits => apply(rows.map(({lightId}, i) => ({type:'light.update',
    payload:{sceneId:'s', lightId, patch:{state:bits & (1 << i) ? 'lit' : 'extinguished'}}})));

  function check(bits, {broken, emitting} = {}) {
    const s = scene();
    const current = polygons();
    const spill = new Map(current.map(l => [l.id, [l.x, l.y]]));
    assert.deepEqual(otherLights(s), others);
    assert.deepEqual(otherPolygons(current), originalPolygons);
    for(const l of others) {
      const node=groups.find(g=>g.getAttribute('data-lamp-for')===l.id);
      assert.deepEqual(node.children.map(n=>n.getAttribute('display')), [null,'none']);
    }
    assert.deepEqual(deriveSceneState(s.sceneEvents).destroyedLightIds, broken ? [broken.lightId] : []);
    for (const [i, row] of rows.entries()) {
      const {node, feature} = slots[i];
      const lit = bits & (1 << i);
      const [on, off] = node.children;
      assert.equal(on.getAttribute('display'), lit ? null : 'none', row.lightId);
      assert.equal(off.getAttribute('display'), lit ? 'none' : null, row.lightId);
      assert.equal(feature.classList.contains('scene-destroyed'), row === broken, row.objectId);
      const point = emitting?.lightId === row.lightId ? [emitting.x, emitting.y] : lit ? row.pointMeters : undefined;
      assert.deepEqual(spill.get(row.lightId), point, row.lightId);
    }
  }
  return {set, check, op, actions, rows, undo, scene, references, assetId:binding.assetId};
}

async function lifecycle({set, check, op, actions, rows, undo, scene, assetId}) {
  const all = (1<<rows.length)-1;
  set(all);
  for (const [i, row] of rows.entries()) {
    const {lightId, objectId, pointMeters:[x,y]} = row;
    const home = {lightId, x, y, floorId};
    const moved = {...home, x:x + 0.75};
    const dark = all ^ (1 << i);
    const current = () => scene().lights.find(l => l.id === lightId);
    assert.throws(() => op('light.move', moved, 'player'), {code:'permission_denied'});
    // The scene light remains on at the original coordinates. Only its
    // registered object and material may light the painted metal stand.
    const binding = {attachedFeatureId:objectId, fixtureAssetId:assetId};
    for (const patch of [
      {attachedFeatureId:null}, {attachedFeatureId:rows[(i + 1) % rows.length].objectId},
      {fixtureAssetId:null}, {fixtureAssetId:'kit-lantern'},
    ]) {
      op('light.update', {lightId, patch});
      assert.equal(current().state, 'lit');
      check(dark, {emitting:home});
      op('light.update', {lightId, patch:binding});
      check(all);
    }
    op('light.move', moved);
    assert.equal(current().attachedFeatureId, objectId);
    check(dark, {emitting:moved});
    assert.ok((await actions.damage(objectId)).ok);
    check(dark, {broken:row});
    assert.ok((await actions.restore(objectId)).ok);
    check(dark, {emitting:moved});
    // The operation accepts a different floor ID even on a one-storey board.
    // The light remains lit but no longer illuminates the original floor.
    op('light.move', {...home, floorId:'L4-2'});
    assert.equal(current().state, 'lit');
    check(dark);
    op('light.move', home);
    check(all);

    // Direct feature damage is recorded as a scene event. A light's stored
    // power switch alone does not indicate whether it can illuminate the map.
    assert.ok((await actions.damage(objectId)).ok);
    check(dark, {broken:row});
    assert.ok((await actions.restore(objectId)).ok);
    check(all);
    undo();
    check(dark, {broken:row});
    undo();
    check(all);
    op('light.update', {lightId, patch:{state:'extinguished'}});
    assert.ok((await actions.damage(objectId)).ok);
    check(dark, {broken:row});
    assert.ok((await actions.restore(objectId)).ok);
    check(dark);
    op('light.update', {lightId, patch:{state:'lit'}});
    check(all);
  }
}

const fixtures = await Promise.all(['cave-entrance-dungeon', 'underground-temple'].map(installed));

test('the dungeon and temple keep their own 32 iron-light states, damage history and votive lights', async () => {
  const [dungeon, temple] = fixtures.map(room);
  for (const ref of dungeon.references) assert.ok(!temple.references.has(ref), 'cross-map SVG collision ' + ref);
  for (let bits = 0; bits <= all; bits++) {
    dungeon.set(bits);
    temple.set(all ^ bits);
    dungeon.check(bits);
    temple.check(all ^ bits);
  }
  await lifecycle(dungeon);
  temple.check(0);
  await lifecycle(temple);
  dungeon.check(all);
});

test('one catalogue revision changes all ten frames without changing either source map', async () => {
  const catalogue = structuredClone(await editorMaterials());
  const assets = new Map();
  const materials = id => id ? assets.get(id) ?? editorMaterials(id) : catalogue;
  // Distinct test-only images with the same dimensions as the iron pair.
  const ids = [sheet.assetId, sheet.offId];
  for (const [slot, id] of [[1, 'kit-campfire-off'], [0, 'kit-campfire']]) {
    const image = await editorMaterials(id);
    assets.set(ids[slot], image);
    catalogue.find(r => r.id === ids[slot]).imageId = image.id;
    const images = await Promise.all(ids.map(async key => (await materials(key)).id));
    for (const {base, map, rows} of fixtures) {
      const next = await installedMapView(base, base, {materials});
      assert.ok(next.svg !== map.svg);
      assert.equal(next.svg.split(image.data).length, 2, 'one copy per map');
      assert.equal(next.createSvg(), next.svg);
      assert.strictEqual(next.lights, base.lights);
      assert.strictEqual(next.features, base.features);
      assert.strictEqual(next.manifest, base.manifest);
      room({map:next, rows, images}).check(all);
      assert.strictEqual(await installedMapView(base, base, {original:true, materials}), base);
      assert.strictEqual(await installedMapView(base, base), map);
    }
  }
});

test('edited packages keep their SVG and unverified props or lights never receive new lamp art', async () => {
  for (const {base, rows:[row]} of fixtures) {
    const original = base.svg;
    const lamp = base.lights.find(l => l.id === row.lightId);
    const edit = patch => base.lights.map(l => l === lamp ? {...l, ...patch} : l);
    for (const patch of [
      {fingerprint:'e'.repeat(64)}, {source:'built-in'},
      {lights:edit({floorId:'L4-2'})}, {lights:edit({x:lamp.x + .1})},
      {lights:edit({attachedFeatureId:null})}, {lights:edit({fixtureAssetId:'kit-lantern'})},
      {lights:[...base.lights, {...lamp,id:'other'}]},
      {features:base.features.filter(f => f.id !== row.objectId)},
      {svg:original.replace('feature-' + row.objectId, 'custom-stand')},
      {svg:original.replace(sheet.archivePath, 'custom-art.webp')},
      {manifest:{...base.manifest,files:base.manifest.files.filter(f => f.path !== sheet.archivePath)}},
    ]) {
      const m = {...base,...patch};
      const view = await installedMapView(m, m);
      if (patch.fingerprint || patch.source) {
        assert.ok(view === m);
      } else {
        // A failed iron binding preserves the other fixtures and the door.
        const untouched = await installedMapView(m,m,{materials:k=>k===sheet.offId ? null : editorMaterials(k)});
        assert.ok(view.svg === untouched.svg);
        assert.ok(!view.svg.includes('data-lamp-for="'+row.lightId+'"'));
        assert.equal(view.svg.match(/data-lamp-for="auto-light-votive-/g)?.length||0, base.id === 'underground-temple'?13:0);
        assert.equal(view.svg.includes('data-door-slide="1"'), base.id === 'underground-temple');
        assert.equal(view.svg.match(/ data-door-(closed|open|leaf|broken|slide)=/g)?.length, 4);
      }
    }
    assert.ok(await installedMapView(base, {...base,fingerprint:'0'.repeat(64)}) === base);
    assert.equal(base.svg, original);
    assert.ok(!base.svg.includes('data-lamp-for='));
  }
});

test('both maps fall back together if either frame or recipe cannot be verified', async () => {
  const {assetId,offId}=sheet;
  for (const edit of [
    s => { delete s.images[assetId]; },
    s => { s.entries[offId].width = 128; },
    s => { s.entries[assetId].prefabs[0].files.alternate = 'kit-torch-off'; },
    s => { s.entries[offId].companion = false; },
    s => { s.images[offId].data = s.images[assetId].data; },
    s => { s.entries[offId].imageId = s.images[assetId].id; },
    s => { s.entries.extra = s.entries[assetId]; },
  ]) {
    const catalogue = (await editorMaterials()).filter(r => [assetId,offId].includes(r.id));
    const entries = structuredClone(Object.fromEntries(catalogue.map(r => [r.id,r])));
    const images = structuredClone({[assetId]:await editorMaterials(assetId), [offId]:await editorMaterials(offId)});
    edit({entries, images});
    const materials = id => id ? images[id] : Object.values(entries);
    for (const {base} of fixtures) assert.ok(await installedMapView(base, base, {materials}) === base);
  }
});

test('神殿 13 盏青焰供灯沿用原灯位、阴影与破坏图，开关、移动、解绑、修复相互独立', async () => {
  const {map,base}=fixtures[1];
  const rows=votive.packages[0].lights;
  const images=await Promise.all([votive.assetId,votive.offId].map(async k=>(await editorMaterials(k)).id));
  assert.equal(rows.length,13);
  assert.equal(map.svg.split((await editorMaterials(votive.offId)).data).length,2);
  for (const {objectId,lightId,pointMeters} of rows) {
    const f=map.features.find(f=>f.id===objectId);
    const l=base.lights.find(l=>l.id===lightId);
    assert.deepEqual([f.center,f.layer,f.ruinAssetId,f.capabilities.navigation.blocks,f.capabilities.vision],
      [pointMeters,'L5',votive.ruinAssetId,false,null]);
    assert.deepEqual([l.attachedFeatureId,l.fixtureAssetId,l.floorId,l.x,l.y],[objectId,votive.assetId,floorId,...pointMeters]);
    assert.deepEqual([l.color,l.brightRadiusMeters,l.dimRadiusMeters,l.elevationMeters],['#88efd7',3,6,.8]);
  }
  const current=room({map,rows,images,binding:votive});
  for(const bits of [0,1,4096,4097,0x1555,0xaaa,8191]){
    current.set(bits);
    current.check(bits);
  }
  await lifecycle(current);
});

test('逐项检查全部 8192 种青焰灯贴图组合，保留独立锻铁烛台的明暗',()=>{
  const {map}=fixtures[1],baseSvg=projectedSvg(map.svg);
  const lights=structuredClone(map.lights).reverse();
  const nodes=new Map(baseSvg.querySelectorAll('[data-lamp-for]').map(n=>[n.getAttribute('data-lamp-for'),n]));
  const renderer=createSceneRenderer({baseSvg,mapPackage:map,getSceneEvents:()=>[],getLights:()=>lights});
  const ids=votive.packages[0].lights.map(r=>r.lightId);
  const lamps=lights.map(l=>({l,bit:ids.indexOf(l.id),faces:nodes.get(l.id).children}));
  for(let mask=0;mask<8192;mask++){
    for(const {l,bit} of lamps) {
      const lit=bit<0?!['holder-1','holder-4'].includes(l.attachedFeatureId):mask&(1<<bit);
      l.state=lit?'lit':'extinguished';
    }
    renderer.render();
    for (const {l,faces} of lamps){
      const lit=l.state==='lit';
      assert.equal(faces[0].getAttribute('display'),lit?null:'none',l.id);
      assert.equal(faces[1].getAttribute('display'),lit?'none':null,l.id);
    }
  }
});

test('青焰灯缺图、错位或自定义时只回退本套，锻铁烛台与侧滑石屏不受影响',async()=>{
  const {base,map}=fixtures[1], [row]=votive.packages[0].lights;
  const replaceLight=patch=>base.lights.map(l=>l.id===row.lightId?{...l,...patch}:l);
  const original=base.svg.match(/<g id="feature-votive-1"[^>]*>.*?<\/g>/)[0];
  for(const change of [
    {lights:replaceLight({x:1})},{lights:replaceLight({floorId:'L4-2'})},
    {lights:replaceLight({attachedFeatureId:null})},{lights:replaceLight({fixtureAssetId:sheet.assetId})},
    {lights:[...base.lights,base.lights.find(l=>l.id===row.lightId)]},
    {features:base.features.map(f=>f.id===row.objectId?{...f,ruinAssetId:'custom'}:f)},
    {svg:base.svg.replace(original,original.replace('std-shadow-low','std-shadow-mid'))},
    {svg:base.svg.replace(original,original.replace(votive.archivePath,'custom.webp'))},
    {svg:base.svg+original},
  ]) {
    const input={...base,...change};
    const view=await installedMapView(input,input);
    assert.ok(!view.svg.includes('data-lamp-for="auto-light-votive-'));
    assert.equal(view.svg.match(/data-lamp-for="auto-light-holder-/g).length,5);
    assert.ok(view.svg.includes('data-door-slide="1"'));
    assert.ok(view.svg.includes(input.svg.match(/<g id="feature-votive-1"[^>]*>.*?<\/g>/)[0]));
  }
  const onlyIron=await installedMapView(base,base,{materials:k=>k===votive.offId?null:editorMaterials(k)});
  for(const key of [votive.assetId,votive.offId]){
    const broken=await installedMapView(base,base,{materials:async k=>k===key?{...await editorMaterials(k),data:'AAAA'}:editorMaterials(k)});
    assert.ok(broken.svg===onlyIron.svg);
  }
  assert.strictEqual(await installedMapView(base,base,{original:true}),base);
  assert.ok(map.svg!==onlyIron.svg);
});
