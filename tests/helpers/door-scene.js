import assert from 'node:assert/strict';
import sax from 'sax';
import { undoLastSceneEvent } from '../../src/engine/state.js';
import { createFeatureOperations } from '../../src/interaction/operations.js';
import { syncOpeningArt } from '../../src/interaction/opening-art.js';
import { prepareMapPackage } from '../../src/map-package/contract.js';
import { rewriteMapArchiveResources } from '../../src/packages/map-archive.js';
import { createSceneRenderer } from '../../src/render/scene-renderer.js';
import { infiniteHorrorRuleset as ruleset } from '../../src/rulesets/infinite-horror/index.js';
import { applyWorldOperations, projectWorldOperationState } from '../../src/world/operations.js';

export function installed(pkg) {
  const {manifest, fingerprint} = pkg;
  return prepareMapPackage({...rewriteMapArchiveResources(pkg, manifest), manifest, fingerprint},
    {source:'installed-map-package'});
}

// Parse the actual projected SVG so missing attributes or a broken group boundary
// cannot pass by supplying the renderer with an already-constructed door.
export function parseSvg(svg) {
  const doc = {createElementNS, getElementById:id => root.querySelector('#' + id)};
  function createElementNS(namespaceURI, localName, attrs = {}) {
    const classes = new Set();
    const dataset = {};
    for (const [key, value] of Object.entries(attrs)) if (key.startsWith('data-')) {
      dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
    }
    return {
      namespaceURI, localName, ownerDocument:doc, dataset, children:[], addEventListener() {},
      classList:{add:c => classes.add(c), remove:c => classes.delete(c), contains:c => classes.has(c)},
      get childNodes() { return this.children; },
      get firstElementChild() { return this.children[0] || null; },
      get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; },
      hasAttribute:k => Object.hasOwn(attrs, k),
      getAttribute:k => attrs[k] ?? null,
      setAttribute(k, value) { attrs[k] = String(value); },
      removeAttribute(k) { delete attrs[k]; },
      append(...items) { for (const item of items) this.insertBefore(item, null); },
      insertBefore(item, before) {
        item.remove();
        this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, item);
        item.parentNode = this;
      },
      remove() {
        if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
        this.parentNode = null;
      },
      querySelectorAll(selector) {
        const attribute = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        const matches = n => attribute ? n.hasAttribute(attribute[1]) &&
          (attribute[2] === undefined || n.getAttribute(attribute[1]) === attribute[2]) :
          selector.startsWith('#') ? n.getAttribute('id') === selector.slice(1) : n.localName === selector;
        const result = [];
        const visit = n => { if (matches(n)) result.push(n); n.children.forEach(visit); };
        this.children.forEach(visit);
        return result;
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    };
  }
  let root;
  const stack = [], parser = sax.parser(true, {strictEntities:true});
  parser.onopentag = ({name, attributes}) => {
    const node = createElementNS('http://www.w3.org/2000/svg', name, attributes);
    root ??= node;
    stack.at(-1)?.append(node);
    stack.push(node);
  };
  parser.onclosetag = () => stack.pop();
  parser.write(svg).close();
  return root;
}

// Drive the actual GM operations against a fresh in-memory room. Direct
// damage and restoration live in the timeline, open/closed lives separately.
export function doorScene(map, doorId, saved) {
  const door = map.features.find(f => f.id === doorId);
  const worldV2 = {schemaVersion:4, id:'room', activeSceneId:'s', actors:[], statusDefinitions:[],
    scenes:[{id:'s', mapPackage:{id:map.id, version:map.version}, tokens:[], lights:map.lights,
      featureStates:{}, sceneEvents:[], attackAreas:[]}]};
  // Area undo also needs the original combat report outside sceneEvents.
  let state = projectWorldOperationState(saved ? structuredClone(saved) : {preferences:{worldV2}}), revision = 0;
  const scene = () => state.preferences.worldV2.scenes[0];
  const baseSvg = parseSvg(map.createSvg());
  const node = baseSvg.querySelector('#feature-' + doorId);
  const renderer = createSceneRenderer({baseSvg, mapPackage:map,
    getSceneEvents:() => scene().sceneEvents, getLights:() => scene().lights});
  function apply(ops) {
    state = applyWorldOperations(state, ops, {ruleset, mapForScene:() => map, source:{role:'gm'}}).state;
    revision++;
  }
  const actions = createFeatureOperations({mapPackage:map, getState:() => state, readState:() => state,
    getStateRevision:() => revision, performOperations:apply, replaceState:() => assert.fail('legacy write')});
  const timeline = sceneEvents => apply([{type:'scene.content.replace', payload:{sceneId:'s',
    expectedSceneEvents:scene().sceneEvents, sceneEvents}}]);
  const undo = () => timeline(undoLastSceneEvent(scene()).sceneEvents);
  function render(open, destroyed) {
    renderer.render();
    const actual = actions.stateForFeature(doorId);
    assert.deepEqual([actual.open, actual.destroyed], [open, destroyed]);
    syncOpeningArt(node, door, actual, map.artAssets);
    assert.equal(node.dataset.openingState, destroyed ? 'broken' : open ? 'open' : 'closed');
    assert.equal(node.classList.contains('scene-destroyed'), destroyed);
    const ruins = baseSvg.querySelectorAll('[data-ruin-for="' + doorId + '"]');
    assert.equal(ruins.length, destroyed ? 1 : 0);
    return {ruin:ruins[0], parts:(destroyed ? ruins[0] : node).querySelectorAll('[data-joinery]')};
  }
  async function cycle(check) {
    for (const open of [true, false]) {
      assert.ok((await actions[open ? 'open' : 'close'](doorId)).ok);
      check(open, false);
      assert.ok((await actions.damage(doorId)).ok);
      check(open, true);
      assert.equal((await actions[open ? 'close' : 'open'](doorId)).ok, false);
      assert.ok((await actions.restore(doorId)).ok);
      check(open, false);
      undo();
      check(open, true);
      undo();
      check(open, false);
    }
  }
  return {baseSvg, node, renderer, read:() => state, scene, apply, actions, render, cycle, timeline, undo};
}
