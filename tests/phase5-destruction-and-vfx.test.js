import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createInitialState,
  createDamagePreview,
  commitDamageEvent,
  commitProgressiveDamageEvent,
  commitRestoreEvent,
  deriveSceneState,
  undoLastSceneEvent,
} from '../src/engine/state.js';
import { evaluateRoofAutoHideZones } from '../src/engine/floors.js';
import { normalizeActionDefinition } from '../src/actions/model.js';
import { createMcpRuntime } from '../mcp/src/runtime.mjs';
import { applyWorldOperations } from '../src/world/operations.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { infiniteHorrorRuleset } from '../src/rulesets/infinite-horror/index.js';
import { createSceneRenderer } from '../src/render/scene-renderer.js';

function createFixture() {
  return {
    id: 'p5-destruct-test',
    version: '1.0.0',
    width: 36,
    height: 26,
    metersPerUnit: 1,
    floors: [
      { id: 'L4-1', name: '1F', kind: 'floor', floorIndex: 0, baseElevationMeters: 0, zRange: [0, 3], defaultVisible: true },
      {
        id: 'L4-2', name: '2F', kind: 'floor', floorIndex: 1, baseElevationMeters: 3, zRange: [3, 6], defaultVisible: false,
        cutoutPolygon: [[4, 4], [24, 4], [24, 20], [4, 20]],
        floorSlab: { polygon: [[5, 5], [23, 5], [23, 19], [5, 19]], hardness: 5, hp: 30 },
      },
      {
        id: 'L4-roof', name: 'Roof', kind: 'roof', isRoof: true, floorIndex: 2, baseElevationMeters: 6, zRange: [6, 9], defaultVisible: true,
        cutoutPolygon: [[4, 4], [24, 4], [24, 20], [4, 20]],
        roofAutoHideZones: [{ id: 'roof-main', polygon: [[4, 4], [24, 4], [24, 20], [4, 20]], revealsFloorId: 'L4-1' }],
      },
    ],
    features: [
      { id: 'wood-table', name: '木桌', category: 'prop', material: 'wood', floorId: 'L4-1', geometry: { type: 'polygon', points: [[8, 8], [10, 8], [10, 10], [8, 10]] }, capabilities: { destructible: true } },
      { id: 'stone-wall', name: '石墙', category: 'wall', material: 'stone', floorId: 'L4-1', geometry: { type: 'polygon', points: [[14, 8], [18, 8], [18, 10], [14, 10]] }, capabilities: { destructible: true } },
    ],
  };
}

function makeFakeElement(tag) {
  const attrs = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    parentNode: null,
    style: {},
    classList: {
      _s: new Set(),
      add(...c) { c.forEach(x => this._s.add(x)); },
      remove(...c) { c.forEach(x => this._s.delete(x)); },
      contains(x) { return this._s.has(x); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    removeAttribute(k) { attrs.delete(k); },
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.parentNode) n.parentNode.removeChild(n);
        n.parentNode = el;
        children.push(n);
      }
    },
    insertBefore(node, ref) {
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = el;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, node);
      else children.push(node);
    },
    removeChild(node) {
      const idx = children.indexOf(node);
      if (idx >= 0) children.splice(idx, 1);
      node.parentNode = null;
    },
    remove() { if (el.parentNode) el.parentNode.removeChild(el); },
    replaceChildren(...nodes) { children.forEach(c => { c.parentNode = null; }); children.length = 0; el.append(...nodes); },
    get nextSibling() {
      if (!el.parentNode) return null;
      const siblings = el.parentNode.children;
      const idx = siblings.indexOf(el);
      return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
    },
    get children() { return children; },
    get childNodes() { return children; },
    get firstChild() { return children[0] || null; },
    querySelector(sel) {
      if (sel.startsWith('#')) {
        const id = sel.slice(1).replace(/\\/g, '');
        const walk = (node) => {
          if (node.getAttribute?.('id') === id) return node;
          for (const c of node.children || []) { const r = walk(c); if (r) return r; }
          return null;
        };
        return walk(el);
      }
      return null;
    },
    querySelectorAll() { return []; },
    cloneNode() { return makeFakeElement(tag); },
    ownerDocument: null,
  };
  return el;
}

function makeFakeSvg() {
  globalThis.CSS ??= { escape: (s) => String(s) };
  const doc = { createElementNS: (_ns, tag) => { const n = makeFakeElement(tag); n.ownerDocument = doc; return n; }, getElementById: () => null };
  const svg = makeFakeElement('svg');
  svg.ownerDocument = doc;
  const defs = makeFakeElement('defs'); defs.ownerDocument = doc; svg.append(defs);
  for (const id of ['layer-l2', 'layer-l3', 'layer-l4', 'layer-labels']) {
    const g = makeFakeElement('g'); g.setAttribute('id', id); g.ownerDocument = doc; svg.append(g);
  }
  return svg;
}

function serializeTree(node) {
  const attrs = ['class', 'data-damage-type', 'data-rim-event', 'data-decal-key', 'href', 'transform', 'd', 'points', 'fill', 'stroke'].map(k => {
    const v = node.getAttribute?.(k);
    return v !== null && v !== undefined ? `${k}=${v}` : '';
  }).filter(Boolean).join('|');
  return `${node.tagName}(${attrs})[${(node.children || []).map(serializeTree).join(',')}]`;
}

test('4 destruction modes (none / progressive / to_rubble / obliterate) and maxMaterialTier + undo/restore', () => {
  const map = createFixture();
  const s0 = createInitialState(map);

  // 1) none: modifies nothing
  const rNone = commitProgressiveDamageEvent(s0, { id: 'a-none', shape: 'circle', origin: { x: 9, y: 9 }, radius: 3, destructionEnabled: true, destructionMode: 'none' }, map.features, ['prop', 'wall'], map);
  assert.equal(rNone.state, s0);
  assert.equal(rNone.transition.reason, 'mode_none');

  // 2) to_rubble + maxMaterialTier='wood': turns wood-table L4->L3 rubble, ignores stone-wall, no crater
  const rRubble = commitProgressiveDamageEvent(s0, { id: 'a-rub', shape: 'circle', origin: { x: 12, y: 9 }, radius: 8, destructionEnabled: true, destructionMode: 'to_rubble', maxMaterialTier: 'wood', craterEnabled: true }, map.features, ['prop', 'wall'], map);
  assert.equal(rRubble.event.destructionMode, 'to_rubble');
  assert.equal(rRubble.event.craterPolygon, undefined);
  assert.deepEqual(rRubble.event.objectIds, ['wood-table']);
  const dRubble = deriveSceneState(rRubble.state.sceneEvents);
  assert.equal(dRubble.featureLayers['wood-table'], 'L3');
  assert.equal(dRubble.featureLayers['stone-wall'], undefined);

  // Second to_rubble hit stops at L3 rubble (never deepens to L1/L0)
  const rRubble2 = commitProgressiveDamageEvent(rRubble.state, { id: 'a-rub2', shape: 'circle', origin: { x: 9, y: 9 }, radius: 2, destructionEnabled: true, destructionMode: 'to_rubble' }, map.features, ['prop'], map);
  assert.equal(rRubble2.state, rRubble.state);
  assert.equal(rRubble2.transition.reason, 'stops_at_rubble');

  // Restore wood-table
  const rRestored = commitRestoreEvent(rRubble.state, ['wood-table']);
  assert.equal(deriveSceneState(rRestored.sceneEvents).featureLayers['wood-table'], undefined);

  // 3) obliterate: straight to L0 crater + slab breach in one hit
  const rOblit = commitProgressiveDamageEvent(s0, { id: 'a-obl', shape: 'circle', origin: { x: 16, y: 9 }, radius: 3, zRange: [0, 9], destructionEnabled: true, destructionMode: 'obliterate', damageType: 'fire', craterEnabled: false }, map.features, ['wall'], map);
  assert.equal(rOblit.event.destructionTier, 'L0');
  assert.equal(rOblit.event.damageType, 'fire');
  assert.ok(rOblit.event.craterPolygon);
  assert.ok(rOblit.event.floorSlabHits?.length >= 1);
  const dOblit = deriveSceneState(rOblit.state.sceneEvents);
  assert.equal(dOblit.featureLayers['stone-wall'], 'L0');
  assert.equal(dOblit.craterRegions[0].damageType, 'fire');
  assert.equal(dOblit.floorSlabHits[0].damageType, 'fire');

  // Undo rolls back obliterate cleanly
  const rUndone = undoLastSceneEvent(rOblit.state);
  assert.equal(deriveSceneState(rUndone.sceneEvents).craterRegions.length, 0);
  assert.equal(deriveSceneState(rUndone.sceneEvents).floorSlabHits.length, 0);
});

test('action definition preserves optional environmentDestruction while staying backward compatible', () => {
  const legacy = normalizeActionDefinition({ id: 'old-spell', name: '旧法术' });
  assert.equal(legacy.environmentDestruction, undefined);
  const modern = normalizeActionDefinition({
    id: 'disintegrate',
    name: '解离术',
    environmentDestruction: { mode: 'obliterate', damageType: 'force', maxMaterialTier: 'stone' },
  });
  assert.deepEqual(modern.environmentDestruction, { mode: 'obliterate', damageType: 'force', maxMaterialTier: 'stone' });
});

test('scene-renderer mounts deterministic transparent decal images for damage types', () => {
  const map = {
    ...createFixture(),
    artAssets: {
      decals: {
        fire: 'assets/l1_rim_fire_embers.webp',
        bludgeoning: 'assets/l1_rim_bludgeoning_cracks.webp',
        force: 'assets/l1_rim_force_rift.webp',
        acid: 'assets/l1_rim_acid_scorch.webp',
        cold: 'assets/l1_rim_cold_frost.webp',
        lightning: 'assets/l1_rim_lightning_scorch.webp',
      },
    },
  };
  const baseEvents = ['fire', 'bludgeoning', 'force', 'acid', 'cold', 'lightning'].map((dt, idx) => ({
    id: `scene-00000${idx + 1}`,
    type: 'damage',
    areaSnapshot: { id: `a-${dt}`, shape: 'circle', origin: { x: 6 + idx * 4, y: 12 }, radius: 1.8, destructionEnabled: true, craterEnabled: true, damageType: dt },
    objectIds: [],
    clipHits: [],
    craterPolygon: [{ x: 4.5 + idx * 4, y: 11 }, { x: 7.5 + idx * 4, y: 11 }, { x: 7.5 + idx * 4, y: 13 }, { x: 4.5 + idx * 4, y: 13 }],
    destructionTier: 'L0',
    damageType: dt,
  }));

  const svgA = makeFakeSvg();
  const rA = createSceneRenderer({ baseSvg: svgA, mapPackage: map, getSceneEvents: () => baseEvents, getDamagePreview: () => null });
  rA.render();
  const svgB = makeFakeSvg();
  const rB = createSceneRenderer({ baseSvg: svgB, mapPackage: map, getSceneEvents: () => baseEvents, getDamagePreview: () => null });
  rB.render();

  assert.equal(serializeTree(svgA), serializeTree(svgB), 'Decal VFX transforms must be 100% deterministic for identical event IDs');
  const tree = serializeTree(svgA);
  for (const dt of ['fire', 'bludgeoning', 'force', 'acid', 'cold', 'lightning']) {
    assert.ok(tree.includes(`data-damage-type=${dt}`), `Missing decal rim for ${dt}`);
    assert.ok(tree.includes(`data-decal-key=${dt}`), `Missing decal image key for ${dt}`);
  }
  assert.ok(!tree.includes('CIRCLE('), 'Must not draw procedural SVG circle fire embers or acid bubbles');
});

test('frontier tavern 1F stairs portal position triggers roof auto-hide', async () => {
  const source = JSON.parse(await readFile('maps/frontier-tavern-inn/map-source.json', 'utf8'));
  const stairs = source.portals.find((p) => p.id === 'portal-tavern-stairs-up');
  assert.ok(stairs);
  const { hiddenZoneIds } = evaluateRoofAutoHideZones({
    mapPackage: source,
    activeFloorId: 'L4-1',
    observerPoints: [{ x: stairs.x, y: stairs.y, floorId: 'L4-1' }],
    forceMode: 'auto',
  });
  assert.ok(hiddenZoneIds.has('tavern-main-roof'), 'Roof must auto-hide when token stands at 1F stairs portal');
});

for (const [worldRule, ruleset] of [
  [pf1eRuleset, pf1eRuleset],
  [infiniteHorrorRuleset, infiniteHorrorRuleset],
  [pf1eRuleset, infiniteHorrorRuleset],
]) test(`MCP cast_area_attack supports destructionMode, damageType, maxMaterialTier and reports summary (${worldRule.id} / ${ruleset.id})`, async () => {
  const map = createFixture();
  let worldState = {
    worldId: 'w-p5',
    revision: 1,
    state: {
      preferences: {
        worldV2: {
          schemaVersion: 4, id: 'w-p5', name: 'P5', ruleset: { id: worldRule.id, version: worldRule.version }, activeSceneId: 's1',
          actors: [{ id: 'a1', name: '法师', type: 'pc', disposition: 'friendly', system: { hp: { value: 20, max: 20 } } }],
          scenes: [{ id: 's1', name: 'S1', mapId: map.id, mapVersion: map.version, tokens: [{ id: 't1', actorId: 'a1', name: '法师', placement: 'map', x: 2, y: 2 }], sceneEvents: [], attackAreas: [], markers: [] }],
        },
        entitySystem: { actors: [], tokens: [], statusDefinitions: [] },
      },
      sceneEvents: [], markers: [], attackAreas: [],
    },
  };
  const mcpMap = {
    ...map,
    features: [
      { id: 'wood-hut', name: '木屋', category: 'building', material: 'wood', floorId: 'L4-1', geometry: { type: 'polygon', points: [[8, 8], [10, 8], [10, 10], [8, 10]] }, capabilities: { destructible: true } },
      { id: 'stone-wall', name: '石墙', category: 'wall', material: 'stone', floorId: 'L4-1', geometry: { type: 'polygon', points: [[14, 8], [18, 8], [18, 10], [14, 10]] }, capabilities: { destructible: true } },
    ],
  };
  const mcp = createMcpRuntime({
    getWorld: () => worldState,
    getMapForScene: () => mcpMap,
    getMapById: () => mcpMap,
    getRuleset: () => ruleset,
    createDamagePreview,
    commitDamageEvent,
    commitProgressiveDamageEvent,
    commitOperations: async (payload) => {
      const ops = Array.isArray(payload) ? payload : payload.operations;
      const applied = applyWorldOperations(worldState.state, ops, { ruleset, mapPackage: mcpMap, source: { role: 'gm' } });
      worldState = { ...worldState, revision: worldState.revision + 1, state: applied.state };
      return { revision: worldState.revision, results: applied.results };
    },
  });
  const cast = () => mcp.callTool('cast_area_attack', {
    shape: 'circle', origin: { x: 12, y: 9 }, radius: 8,
    destructionEnabled: true, destructionMode: 'to_rubble', damageType: 'bludgeoning', maxMaterialTier: 'wood',
  });
  if (worldRule !== ruleset) {
    const before = structuredClone(worldState);
    await assert.rejects(cast, { code:'world_ruleset_reload_required' });
    assert.deepEqual(worldState, before);
    return;
  }
  const res = await cast();
  const summary = JSON.parse(res.content[0].text);
  assert.equal(summary.destructionApplied, true);
  assert.equal(summary.destructionMode, 'to_rubble');
  assert.equal(summary.environmentDamageType, 'bludgeoning');
  assert.deepEqual(summary.rubbleFeatureIds, ['wood-hut']);
  assert.equal(summary.craterCreated, false);
});
