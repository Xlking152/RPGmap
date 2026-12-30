import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import sax from 'sax';
import { installedMapView } from '../deployment/local-server/map-appearance.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive, mapArchiveAssetUrl, mapFileHash, rewriteMapArchiveResources } from '../src/packages/map-archive.js';
import { createSceneRenderer } from '../src/render/scene-renderer.js';
import sheet from '../素材库/酒馆灯具.json' with {type:'json'};

const count = 11, all = (1 << count) - 1;

// Parse the projected SVG, retaining its actual group nesting, attributes and child order.
// The Node fixture only implements the DOM operations this static scene uses.
function svgFixture(svg) {
  const nodes = [], stack = [], ids = new Map();
  function element(localName, attrs = {}) {
    return {
      localName, children: [], style: {}, classList: { add() {} },
      get childNodes() { return this.children; },
      get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; },
      hasAttribute: key => Object.hasOwn(attrs, key),
      getAttribute: key => attrs[key] ?? null,
      setAttribute(key, value) { attrs[key] = String(value); },
      removeAttribute(key) { delete attrs[key]; },
      append(...children) { for (const c of children) this.insertBefore(c, null); },
      insertBefore(c, at) {
        c.remove();
        this.children.splice(at ? this.children.indexOf(at) : this.children.length, 0, c);
        c.parentNode = this;
      },
      remove() {
        if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
        this.parentNode = null;
      },
    };
  }
  const parser = sax.parser(true, { strictEntities: true });
  parser.onopentag = ({name, attributes}) => {
    const node = element(name, attributes);
    stack.at(-1)?.append(node);
    stack.push(node);
    nodes.push(node);
    if (attributes.id) ids.set(attributes.id, node);
  };
  parser.onclosetag = () => stack.pop();
  parser.write(svg).close();
  const root = nodes[0];
  root.ownerDocument = {createElementNS: (_, name) => element(name), getElementById: id => ids.get(id)};
  root.querySelector = selector => ids.get(selector.slice(1));
  root.querySelectorAll = selector => nodes.filter(n => n.hasAttribute(selector.slice(1, -1)));
  return root;
}

function mount(view, images, activeFloorId, reverse = false) {
  const baseSvg = svgFixture(view.createSvg());
  const groups = baseSvg.querySelectorAll('[data-lamp-for]');
  const slots = new Map(groups.map(g => [g.getAttribute('data-lamp-for'), g]));
  const lights = structuredClone(view.lights);
  assert.equal(groups.length, count);
  assert.equal(slots.size, count);
  const ordered = lights.map(light => {
    const group = slots.get(light.id);
    const row = sheet.lights.find(r => r.lightId === light.id);
    assert.ok(group && row, light.id);
    assert.deepEqual([light.floorId, light.x, light.y], [row.floorId, ...row.pointMeters]);
    assert.equal(group.parentNode.getAttribute('data-interior-decor'), row.objectId);
    assert.equal(group.getAttribute('data-lamp-at'), [light.floorId, light.x, light.y].join());
    assert.deepEqual(group.children.map(g => [g.localName, g.getAttribute('display')]),
      [['g', null], ['g', 'none']], light.id);
    // Resolve shared SVG definitions too. Identical visibility flags would not detect swapped art.
    const pair = sheet.pairs[row.assetId];
    const frames = group.children.map(frame => {
      let href = frame.children.at(-1).getAttribute('href');
      if (href.startsWith('#')) href = baseSvg.querySelector(href).getAttribute('href');
      if (pair.archivePath && href === mapArchiveAssetUrl(view, pair.archivePath)) return 'img-' + pair.sha256;
      const prefix = 'data:image/webp;base64,';
      assert.ok(href.startsWith(prefix), light.id);
      return 'img-' + mapFileHash(Buffer.from(href.slice(prefix.length), 'base64'));
    });
    assert.deepEqual(frames, [images.get(row.assetId), images.get(pair.offId)], light.id);
    return group;
  });
  // Scene light order, SVG insertion order and registry order are independent.
  const sceneLights = reverse ? [...lights].reverse() : lights, events = [];
  const renderer = createSceneRenderer({baseSvg, mapPackage:view,
    getLights:() => sceneLights, getSceneEvents:() => events,
    getFloorViewState:() => ({activeFloorId, roofMode:'reveal-interior'})});
  function render(bits) {
    if (bits !== undefined) lights.forEach((l,i) => l.state = bits & (1 << i) ? 'lit' : 'extinguished');
    renderer.render();
  }
  function check(bits) {
    for (let i = 0; i < count; i++) {
      const [on, off] = ordered[i].children;
      const lit = bits & (1 << i);
      assert.equal(on.getAttribute('display'), lit ? null : 'none', lights[i].id);
      assert.equal(off.getAttribute('display'), lit ? 'none' : null, lights[i].id);
    }
  }
  return {lights, events, render, check};
}

function checkRecovery({lights, events, render, check}) {
  render(all);
  for (const [i, light] of lights.entries()) {
    const id = light.id, dark = all ^ (1 << i), {x, floorId} = light;
    function verify(bits) { render(); check(bits); }
    light.x = x + 0.5;
    verify(dark);
    light.x = x;
    verify(all);
    light.floorId = floorId === 'L4-1' ? 'L4-2' : 'L4-1';
    verify(dark);
    light.floorId = floorId;
    verify(all);
    light.state = 'destroyed';
    verify(dark);
    light.state = 'lit';
    const hit = {type:'damage', id:'hit', destroyedLightIds:[id]};
    const fix = {type:'restore', id:'fix', lightIds:[id]};
    events.push(hit);
    verify(dark);
    events.push(fix);
    verify(all);
    events.push({type:'undo', id:'undo-fix', targetEventId:fix.id});
    verify(dark);
    events.push({type:'undo', id:'undo-hit', targetEventId:hit.id});
    verify(all);
    events.length = 0;
  }
}

test('each installed inn keeps eleven independent lamps through all 2048 combinations and damage recovery', async t => {
  const previous = globalThis.CSS;
  globalThis.CSS = {escape:String};
  t.after(() => { if (previous === undefined) delete globalThis.CSS; else globalThis.CSS = previous; });
  assert.equal(sheet.lights.length, count);
  assert.equal(new Set(sheet.lights.map(row => row.objectId)).size, count);
  assert.equal(new Set(sheet.lights.map(row => row.lightId)).size, count);
  assert.ok(sheet.lights.every(row => row.objectId !== 'tavern-1f-t3-candle'));
  const images = new Map((await editorMaterials()).map(item => [item.id, item.imageId]));
  const legacy = await readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap', import.meta.url));
  const source = await buildStandardMapFromSource('maps/frontier-tavern-inn/1.1.0');
  const current = buildMapArchive({...source, metadata:{author:'RPGmap'}});
  for (const [version, bytes] of [['1.0.1', legacy], ['1.1.0', current]]) {
    const archive = inspectMapArchive(bytes);
    const {manifest, fingerprint} = archive;
    const base = prepareMapPackage({...rewriteMapArchiveResources(archive,manifest),manifest,fingerprint},
      {source:'installed-map-package'});
    const view = await installedMapView(base,base);
    assert.equal(view.version, version);
    assert.strictEqual(view.lights, base.lights);
    assert.equal(view.lights.length, count);
    assert.equal(new Set(view.lights.map(l => l.id)).size, count);
    assert.equal(view.lights.some(l => l.id === 'tavern-1f-t3-candle'), false);
    assert.ok(view.svg.includes('data-interior-decor="tavern-1f-t3-candle"'));
    const a = mount(view, images, 'L4-1'), b = mount(view, images, 'L4-2', true);
    for (let mask = 0; mask <= all; mask++) {
      // Gray code toggles just one source at a time. The second instance uses the opposite state.
      const bits = mask ^ (mask >> 1);
      a.render(bits);
      b.render(all ^ bits);
      a.check(bits);
      b.check(all ^ bits);
    }
    b.render(0);
    checkRecovery(a);
    b.check(0);
    a.render(0);
    checkRecovery(b);
    a.check(0);
  }
});
