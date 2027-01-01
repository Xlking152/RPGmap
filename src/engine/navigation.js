import { deriveFloodRegions } from './state.js';
import { runtimeFeatureInteractionEffects } from '../interaction/effects.js';
import { getFeatureState } from '../interaction/feature-state.js';
import { featureBlockingHeightMeters, featureBlocksMover } from '../elevation/model.js';
import { fieldFeatures } from '../scene/field-space.js';
import { buildCollisionField, inspectBarrierSweep, isPhysicalStructure } from './wall-collision.js';
import {
  elevationNavigationAppState,
  getActiveMoverContext,
} from '../elevation/runtime-context.js';

// Terrain uses a 1 m logical grid independent of rendering scale. Wall
// collision uses the full world coordinates even inside a single cell.
export const NAVIGATION_CELL_SIZE_METERS = 1;
export const NAVIGATION_CHUNK_SIZE_METERS = 64;

const TILE_BLOCKED = 0;
const TILE_ROAD = 1;
const TILE_OPEN = 2;

export const NAVIGATION_CELL_FLAGS = Object.freeze({
  blocked: 1,
  destructible: 2,
  water: 4,
  crater: 8,
  road: 16,
  boundary: 32,
});

const { blocked: CELL_BLOCKED, destructible: CELL_DESTRUCTIBLE, water: CELL_WATER,
  crater: CELL_CRATER, road: CELL_ROAD, boundary: CELL_BOUNDARY } = NAVIGATION_CELL_FLAGS;
const CHUNK_CELLS = NAVIGATION_CHUNK_SIZE_METERS * NAVIGATION_CHUNK_SIZE_METERS;
const EMPTY_CHUNK = new Uint8Array(CHUNK_CELLS);
const FOOTPRINT_OFFSETS = new Map();
// Private numeric rings never escape the navigation index. At most one
// opening layout is retained for each live wall polygon.
const apertureCache = new WeakMap();
const FOOTPRINT_TOUCH_EPSILON = 1e-9;

function pointTuple(point) {
  return Array.isArray(point) ? [Number(point[0]), Number(point[1])] : [Number(point.x), Number(point.y)];
}

// Painting prepares numeric vertices once, rather than allocating coordinate
// tuples for every edge of every visited cell. Keep the original crossing
// arithmetic and edge order so boundary cells retain their exact semantics.
function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current, current += 1) {
    const [cx, cy] = polygon[current];
    const [px, py] = polygon[previous];
    const crosses = cy > y !== py > y;
    if (crosses && x < ((px - cx) * (y - cy)) / (py - cy) + cx) inside = !inside;
  }
  return inside;
}

function polygonBounds(polygon) {
  const points = polygon.map(pointTuple);
  return points.reduce((bounds, [x, y]) => ({
    minX: Math.min(bounds.minX, x), minY: Math.min(bounds.minY, y),
    maxX: Math.max(bounds.maxX, x), maxY: Math.max(bounds.maxY, y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
}

function featurePolygon(feature) { return feature?.geometry?.points || feature?.polygon || []; }

function clipDamageForFeature(scene, featureId) {
  return (scene?.clipHits || [])
    .filter(hit => String(hit.featureId) === String(featureId))
    .map(hit => hit.polygon)
    .filter(polygon => Array.isArray(polygon) && polygon.length >= 3);
}

function navigationCapability(feature) {
  const declared = feature?.capabilities?.navigation || feature?.navigation;
  if (!declared || typeof declared !== 'object') return null;
  return Object.freeze({
    blocks: declared.blocks === true,
    collisionGroup: typeof declared.collisionGroup === 'string'
      ? declared.collisionGroup.trim().slice(0, 64) || null
      : null,
    passableWhenOpen: declared.passableWhenOpen === true,
    passableWhenDestroyed: declared.passableWhenDestroyed === true,
    damageCreatesPassage: declared.damageCreatesPassage === true,
    blockingPolygon: Array.isArray(declared.blockingPolygon) ? declared.blockingPolygon : null,
    passagePolygon: Array.isArray(declared.passagePolygon) ? declared.passagePolygon : null,
  });
}

function featureRuntimeState(feature, appState, derived = null) {
  if (appState) {
    try { return getFeatureState(appState, feature, derived?.destroyedObjectIds && derived?.clipHits ? derived : null); }
    catch (_error) { /* Fall through to the legacy effects adapter. */ }
  }
  return runtimeFeatureInteractionEffects(feature);
}

function resolvedMoverContext(explicit) {
  const source = explicit ?? getActiveMoverContext();
  const elevationMeters = Number(source?.elevationMeters);
  const requestedDiameter = Number(source?.diameterMeters);
  const collisionBypassGroups = [...new Set(
    (Array.isArray(source?.collisionBypassGroups) ? source.collisionBypassGroups : [])
      .map(value => String(value || '').trim().slice(0, 64))
      .filter(Boolean),
  )].sort();
  const floorId = typeof source?.floorId === 'string' && source.floorId.trim()
    ? source.floorId.trim()
    : null;
  return Object.freeze({
    tokenId: source?.tokenId == null ? null : String(source.tokenId),
    elevationMeters: Number.isFinite(elevationMeters) ? elevationMeters : 0,
    diameterMeters: [1, 1.5, 5, 10, 20].includes(requestedDiameter) ? requestedDiameter : 1,
    collisionBypassGroups: Object.freeze(collisionBypassGroups),
    statusVersion: String(source?.statusVersion || ''),
    movementMode: ['walk', 'swim', 'waterWalk', 'fly'].includes(source?.movementMode) ? source.movementMode : null,
    elevationAtPoint: typeof source?.elevationAtPoint === 'function' ? source.elevationAtPoint : null,
    heightProfileKey: String(source?.heightProfileKey || ''),
    resolveSupport: source?.resolveSupport === true,
    floorId,
  });
}

function chunkKey(column, row) { return `${column}:${row}`; }

function chunkBounds(chunkColumn, chunkRow, cellSize) {
  const span = NAVIGATION_CHUNK_SIZE_METERS * cellSize;
  const minX = chunkColumn * span;
  const minY = chunkRow * span;
  return { minX, minY, maxX: minX + span, maxY: minY + span };
}

function boundsIntersect(left, right) {
  return left.minX < right.maxX && left.maxX > right.minX && left.minY < right.maxY && left.maxY > right.minY;
}

function addDescriptorToIndex(index, descriptor, columns, rows, cellSize) {
  if (!descriptor.polygon?.length) return;
  const polygons = [descriptor.polygon, descriptor.navigation?.blockingPolygon, descriptor.navigation?.passagePolygon]
    .filter(polygon => Array.isArray(polygon) && polygon.length >= 3);
  const bounds = polygons.reduce((result, polygon) => {
    const next = polygonBounds(polygon);
    return {
      minX: Math.min(result.minX, next.minX), minY: Math.min(result.minY, next.minY),
      maxX: Math.max(result.maxX, next.maxX), maxY: Math.max(result.maxY, next.maxY),
    };
  }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  if (!Number.isFinite(bounds.minX)) return;
  descriptor.bounds = bounds;
  const span = NAVIGATION_CHUNK_SIZE_METERS * cellSize;
  const minColumn = Math.max(0, Math.floor(bounds.minX / span));
  const maxColumn = Math.min(columns - 1, Math.floor(Math.max(bounds.minX, bounds.maxX - Number.EPSILON) / span));
  const minRow = Math.max(0, Math.floor(bounds.minY / span));
  const maxRow = Math.min(rows - 1, Math.floor(Math.max(bounds.minY, bounds.maxY - Number.EPSILON) / span));
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let column = minColumn; column <= maxColumn; column += 1) {
      const key = chunkKey(column, row);
      const entries = index.get(key) || [];
      entries.push(descriptor);
      index.set(key, entries);
    }
  }
}

function paintPolygon(chunk, polygon, apply, predicate = null) {
  if (!Array.isArray(polygon) || polygon.length < 3) return;
  const bounds = polygonBounds(polygon);
  if (!boundsIntersect(bounds, chunk.bounds)) return;
  // This copy belongs only to this paint. Mutable map/Scene polygons must be
  // read again when another navigation snapshot is built.
  const vertices = polygon.map(pointTuple);
  const minColumn = Math.max(0, Math.floor((bounds.minX - chunk.bounds.minX) / chunk.cellSize));
  const maxColumn = Math.min(NAVIGATION_CHUNK_SIZE_METERS - 1, Math.floor((Math.max(bounds.minX, bounds.maxX - Number.EPSILON) - chunk.bounds.minX) / chunk.cellSize));
  const minRow = Math.max(0, Math.floor((bounds.minY - chunk.bounds.minY) / chunk.cellSize));
  const maxRow = Math.min(NAVIGATION_CHUNK_SIZE_METERS - 1, Math.floor((Math.max(bounds.minY, bounds.maxY - Number.EPSILON) - chunk.bounds.minY) / chunk.cellSize));
  for (let row = minRow; row <= maxRow; row += 1) {
    const worldY = chunk.bounds.minY + (row + 0.5) * chunk.cellSize;
    if (worldY < 0 || worldY >= chunk.height) continue;
    for (let column = minColumn; column <= maxColumn; column += 1) {
      const worldX = chunk.bounds.minX + (column + 0.5) * chunk.cellSize;
      if (worldX < 0 || worldX >= chunk.width) continue;
      if (pointInPolygon(worldX, worldY, vertices)
        && (!predicate || predicate([worldX, worldY]))) apply(row * NAVIGATION_CHUNK_SIZE_METERS + column);
    }
  }
}

function featureIsDestroyed(feature, scene, state) {
  return Boolean(state?.destroyed) || (scene?.destroyedObjectIds || []).some(id => String(id) === String(feature.id));
}

function makeChunk(base, scene, appState, moverContext, chunkColumn, chunkRow, floodRegions = null, barriers = null) {
  const key = chunkKey(chunkColumn, chunkRow);
  const descriptors = base.descriptorIndex.get(key) || [];
  const chunk = { bounds: chunkBounds(chunkColumn, chunkRow, base.cellSize), width: base.width, height: base.height, cellSize: base.cellSize };
  const flags = new Uint8Array(CHUNK_CELLS);
  const groundId = base.mapPackage.floors?.find(f => f?.kind !== 'roof' && !f?.isRoof)?.id || 'L4-1';
  const currentFloor = moverContext?.floorId || groundId;
  const onGround = currentFloor === groundId;
  const flying = moverContext?.movementMode === 'fly';

  // Terrain starts with roads and then water, retaining the existing priority.
  for (const descriptor of descriptors) if (descriptor.kind === 'road') {
    paintPolygon(chunk, descriptor.polygon, index => { flags[index] |= CELL_ROAD; });
  }
  for (const descriptor of descriptors) if (onGround && descriptor.kind === 'water') {
    paintPolygon(chunk, descriptor.polygon, index => {
      flags[index] |= CELL_WATER;
      if (!['swim', 'waterWalk', 'fly'].includes(moverContext?.movementMode)) flags[index] |= CELL_BLOCKED;
    });
  }
  if (moverContext?.baseOnly) return flags.some(Boolean) ? flags : EMPTY_CHUNK;

  // Bridge surfaces exempt only natural water. Feature, crater and flood
  // blockers are composed afterwards, so none can be erased by that exemption.
  for (const descriptor of descriptors) {
    if (!onGround || descriptor.kind !== 'bridge' || (descriptor.feature.floorId || groundId) !== currentFloor) continue;
    const state = featureRuntimeState(descriptor.feature, appState, scene);
    if (featureIsDestroyed(descriptor.feature, scene, state)) continue;
    const damages = clipDamageForFeature(scene, descriptor.feature.id).map(polygon => polygon.map(pointTuple));
    paintPolygon(chunk, descriptor.polygon, index => { flags[index] = CELL_ROAD; }, point => !damages.some(polygon => pointInPolygon(point[0], point[1], polygon)));
  }
  if (onGround) for (const region of floodRegions || []) {
    const [outer, ...holes] = Array.isArray(region.polygon[0][0]) ? region.polygon : [region.polygon];
    paintPolygon(chunk, outer, index => {
      flags[index] |= CELL_WATER;
      if (!['swim', 'waterWalk', 'fly'].includes(moverContext?.movementMode)) flags[index] |= CELL_BLOCKED;
    }, holes.length ? point => !holes.some(ring => pointInPolygon(point[0], point[1], ring)) : null);
  }
  if (onGround && !flying) for (const crater of scene?.craterRegions || []) paintPolygon(chunk, crater.polygon, index => {
    flags[index] |= CELL_CRATER;
    if (!moverContext?.movementMode) flags[index] |= CELL_BLOCKED;
  });
  // Explicit structural cuts replace the old ground (including water), but
  // must never clear an unrelated upright blocker added after the explosion.
  if (onGround) for (const cut of scene?.structuralCuts || []) {
    if (cut.tier !== 'L1' && cut.tier !== 'L0') continue;
    paintPolygon(chunk, cut.polygon, index => { flags[index] = flying ? 0 : CELL_CRATER; });
  }
  if (!flying) for (const descriptor of descriptors) {
    if (descriptor.kind === 'difficult' && (descriptor.floorId || groundId) === currentFloor)
      paintPolygon(chunk, descriptor.polygon, index => { flags[index] |= CELL_CRATER; });
  }
  // Resolve each source's own exemptions before OR-ing its remaining cells.
  // Never clear an aggregate cell to implement an opening or wall breach.
  for (const descriptor of descriptors) {
    if (descriptor.kind !== 'feature' || barriers?.replaced.has(descriptor.feature.id)) continue;
    const { feature, navigation } = descriptor;
    if (moverContext?.floorId && Array.isArray(base.mapPackage?.floors) && base.mapPackage.floors.length > 1) {
      const defaultFloor = base.mapPackage.floors.find(f => f?.kind !== 'roof' && f?.isRoof !== true)?.id || base.mapPackage.floors[0]?.id || 'L4-1';
      const featureFloor = typeof feature.floorId === 'string' && feature.floorId.trim() ? feature.floorId.trim() : defaultFloor;
      if (featureFloor !== moverContext.floorId) continue;
    }
    const state = featureRuntimeState(feature, appState, scene);
    const destroyed = featureIsDestroyed(feature, scene, state);
    const masks = barriers?.masks.get(feature.id);
    if (!navigation.blocks
      || (navigation.collisionGroup && moverContext?.collisionBypassGroups?.includes(navigation.collisionGroup))
      || ((navigation.passableWhenDestroyed || masks) && destroyed)
      || (navigation.passableWhenOpen && state?.open)
      || (!moverContext?.elevationAtPoint && !featureBlocksMover(feature, state, moverContext))) continue;
    const blockFlags = CELL_BLOCKED
      | ((navigation.passableWhenDestroyed || navigation.damageCreatesPassage) ? CELL_DESTRUCTIBLE : 0);
    const damages = (navigation.damageCreatesPassage
      ? clipDamageForFeature(scene, feature.id) : masks || []).map(polygon => polygon.map(pointTuple));
    const footprint = damages.length ? descriptor.polygon.map(pointTuple) : null;
    const blockingHeight = featureBlockingHeightMeters(feature, state);
    paintPolygon(chunk, navigation.blockingPolygon || descriptor.polygon, index => { flags[index] |= blockFlags; }, point => {
      if (damages.length && pointInPolygon(point[0], point[1], footprint)
        && damages.some(polygon => pointInPolygon(point[0], point[1], polygon))) return false;
      if (blockingHeight !== null && moverContext?.elevationAtPoint) {
        const elevation = Number(moverContext.elevationAtPoint({ x: point[0], y: point[1] }));
        if (Number.isFinite(elevation) && elevation > blockingHeight) return false;
      }
      return true;
    });
  }
  if (moverContext?.floorId && Array.isArray(scene?.floorSlabHits) && scene.floorSlabHits.length) {
    for (const slabHit of scene.floorSlabHits) {
      if (!slabHit || String(slabHit.floorId) !== String(moverContext.floorId)) continue;
      if (flying || (moverContext.resolveSupport && slabHit.physical)) continue;
      paintPolygon(chunk, slabHit.polygon, index => {
        flags[index] |= CELL_BLOCKED;
      });
    }
  }
  return flags.some(Boolean) ? flags : EMPTY_CHUNK;
}

// Public cell queries keep the existing rasterized field for map overlays.
// Direct movement checks the continuous geometry separately, so a thin wall
// cannot be missed and a passable doorway cannot be rounded shut.
function paintBarriers(base, field, mover, column, row, terrain) {
  const entries = field.byChunk.get(chunkKey(column, row));
  if (!entries) return terrain;
  const flags = terrain.slice();
  const chunk = { bounds: chunkBounds(column, row, base.cellSize), width: base.width, height: base.height, cellSize: base.cellSize };
  for (const region of entries) {
    paintPolygon(chunk, region.polygon, index => { flags[index] |= CELL_BLOCKED | (region.breakable ? CELL_DESTRUCTIBLE : 0); },
      ([x, y]) => !region.holes.some(hole => pointInPolygon(x, y, hole))
        && (!mover.elevationAtPoint || mover.elevationAtPoint({ x, y }) <= region.top));
  }
  return flags;
}

function tileForFlags(flags) {
  if (flags & CELL_BLOCKED) return TILE_BLOCKED;
  return flags & CELL_ROAD ? TILE_ROAD : TILE_OPEN;
}

function makeGridFacade(navigation) {
  return new Proxy([], {
    get(_target, rowProperty) {
      if (rowProperty === 'length') return navigation.rows;
      if (typeof rowProperty !== 'string' && typeof rowProperty !== 'number') return undefined;
      const row = Number(rowProperty);
      if (!Number.isInteger(row) || row < 0 || row >= navigation.rows) return undefined;
      return new Proxy([], {
        get(_rowTarget, columnProperty) {
          if (columnProperty === 'length') return navigation.columns;
          if (typeof columnProperty !== 'string' && typeof columnProperty !== 'number') return undefined;
          const column = Number(columnProperty);
          if (!Number.isInteger(column) || column < 0 || column >= navigation.columns) return undefined;
          return navigation.tileAt({ x: column, y: row });
        },
      });
    },
  });
}

const frozenBranchRevisions = new WeakMap();
const verifiedFrozenBranches = new WeakSet();

function isFrozenJsonBranch(value, visiting = new WeakSet()) {
  if (value === null || typeof value !== 'object') return typeof value !== 'function' && typeof value !== 'bigint';
  if (verifiedFrozenBranches.has(value)) return true;
  if (!Object.isFrozen(value) || visiting.has(value) || 'toJSON' in value) return false;
  const array = Array.isArray(value), prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false;
  visiting.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  // Frozen sparse arrays can still read mutable inherited index properties.
  if (array) for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(descriptors, String(index))) { visiting.delete(value); return false; }
  }
  for (const descriptor of Object.values(descriptors)) {
    if (!Object.hasOwn(descriptor, 'value') || !isFrozenJsonBranch(descriptor.value, visiting)) {
      visiting.delete(value); return false;
    }
  }
  visiting.delete(value); verifiedFrozenBranches.add(value); return true;
}

function branchRevision(value) {
  // Keep JSON.stringify's existing behavior for mutable data, getters, custom
  // serializers and invalid/cyclic input. Only proven frozen plain data reuses
  // a signature; Object.freeze(root) alone is insufficient evidence.
  let reusable = false;
  try {
    reusable = value && typeof value === 'object'
      && !('toJSON' in Object.prototype) && !('toJSON' in Array.prototype)
      && (frozenBranchRevisions.has(value) || isFrozenJsonBranch(value));
  } catch { /* JSON.stringify below preserves the original error contract. */ }
  if (reusable && frozenBranchRevisions.has(value)) return frozenBranchRevisions.get(value);
  const serialized = JSON.stringify(value);
  if (reusable) frozenBranchRevisions.set(value, serialized);
  return serialized;
}

function runtimeGridRevision(featureStates, moverContext, scene, shapes) {
  return `${moverContext.tokenId ?? ''}|${moverContext.floorId || ''}|${moverContext.elevationMeters}|${moverContext.diameterMeters}|${moverContext.statusVersion || ''}|${moverContext.movementMode || ''}|${moverContext.heightProfileKey || ''}|${(moverContext.collisionBypassGroups || []).join(',')}|${moverContext.resolveSupport}|${branchRevision(featureStates)}|${branchRevision(scene || {})}|${shapes?.length ? branchRevision(shapes) : ''}`;
}

export function createNavigationBase(mapPackage) {
  const width = Number(mapPackage.width);
  const height = Number(mapPackage.height);
  const metersPerUnit = Number(mapPackage.metersPerUnit ?? 1);
  if (!Number.isFinite(metersPerUnit) || metersPerUnit <= 0) throw new Error('navigation map scale must be positive and finite');
  const cellSize = NAVIGATION_CELL_SIZE_METERS / metersPerUnit;
  const columns = Math.ceil(width / cellSize);
  const rows = Math.ceil(height / cellSize);
  if (![width, height].every(value => Number.isFinite(value) && value > 0)
    || ![columns, rows].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error('navigation map dimensions are invalid');
  const chunkColumns = Math.ceil(columns / NAVIGATION_CHUNK_SIZE_METERS);
  const chunkRows = Math.ceil(rows / NAVIGATION_CHUNK_SIZE_METERS);
  const descriptorIndex = new Map();
  const structures = [];
  const add = descriptor => addDescriptorToIndex(descriptorIndex, descriptor, chunkColumns, chunkRows, cellSize);
  for (const buffer of mapPackage.roadBuffers || []) add({ kind: 'road', polygon: featurePolygon(buffer) });
  for (const body of mapPackage.liquidBodies || []) add({ kind: 'water', polygon: body.polygon });
  for (const zone of mapPackage.difficultTerrainZones || []) add({ kind: 'difficult', polygon: zone.polygon, floorId: zone.floorId });
  const bridgeIds = new Set(mapPackage.navigation?.bridgeFeatureIds || []);
  for (const feature of mapPackage.features || []) {
    const surface = (feature.capabilities?.navigation || feature.navigation)?.surface;
    if (bridgeIds.has(feature.id) || feature.bridgeOverWater === true || surface === 'bridge') {
      add({ kind: 'bridge', feature, polygon: featurePolygon(feature) });
    }
    if (isPhysicalStructure(feature)) { structures.push(feature); continue; }
    const navigation = navigationCapability(feature);
    if (navigation) add({ kind: 'feature', feature, navigation, polygon: featurePolygon(feature) });
  }
  const baseChunks = new Map();
  const base = {
    mapPackage, cellSize, cellSizeMeters: NAVIGATION_CELL_SIZE_METERS, metersPerUnit, width, height, columns, rows,
    chunkColumns, chunkRows, descriptorIndex, structures,
    cellFlags(cell) {
      const column = Number(cell?.x); const row = Number(cell?.y);
      if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || row < 0 || column >= columns || row >= rows) return CELL_BLOCKED | CELL_BOUNDARY;
      const chunkColumn = Math.floor(column / NAVIGATION_CHUNK_SIZE_METERS);
      const chunkRow = Math.floor(row / NAVIGATION_CHUNK_SIZE_METERS);
      const key = chunkKey(chunkColumn, chunkRow);
      let chunk = baseChunks.get(key);
      if (!chunk) {
        chunk = makeChunk(base, {}, null, { elevationMeters: 0, diameterMeters: 1, baseOnly: true }, chunkColumn, chunkRow, []);
        baseChunks.set(key, chunk);
      }
      return chunk[(row % NAVIGATION_CHUNK_SIZE_METERS) * NAVIGATION_CHUNK_SIZE_METERS + (column % NAVIGATION_CHUNK_SIZE_METERS)];
    },
    tileAt(cell) { return tileForFlags(this.cellFlags(cell)); },
  };
  Object.defineProperty(base, 'grid', { get: () => makeGridFacade(base) });
  return Object.freeze(base);
}

/** Build a lazy mover-aware field; no world-sized JavaScript array is made. */
export function createNavigationGrid(mapPackage, scene = {}, staticBase = null, options = {}) {
  return buildNavigationGrid(mapPackage, scene, staticBase, options, false);
}

// The movement authority owns these disconnected scene and mover snapshots.
// Its geometry key invalidates the entire grid on a door, field or damage edit.
// Live editor grids above still have to detect in-place changes on each read.
export function createRouteGrid(base, scene, appState, moverContext) {
  return buildNavigationGrid(base.mapPackage, scene, base, { appState, moverContext }, true);
}

function buildNavigationGrid(mapPackage, scene, staticBase, options, fixed) {
  const base = staticBase || createNavigationBase(mapPackage);
  if (base.mapPackage !== mapPackage || base.width !== Number(mapPackage.width) || base.height !== Number(mapPackage.height)
    || base.metersPerUnit !== Number(mapPackage.metersPerUnit ?? 1)) throw new Error('navigation base does not match map dimensions, scale or source');
  const dynamicAppState = options.appState === undefined;
  const dynamicMover = options.moverContext === undefined;
  let snapshot = null;
  let revision = null;
  let cachedMover = resolvedMoverContext(options.moverContext);
  const resolveSnapshot = () => {
    if (fixed && snapshot) return snapshot;
    const appState = dynamicAppState ? elevationNavigationAppState() : options.appState;
    const moverContext = dynamicMover ? resolvedMoverContext() : resolvedMoverContext(options.moverContext);
    const world = appState?.preferences?.worldV2;
    const active = world?.scenes?.find(item => item.id === world.activeSceneId);
    const shapes = options.occlusionShapes ?? active?.occlusionShapes ?? appState?.preferences?.occlusionShapes ?? scene?.occlusionShapes;
    const fields=options.fields??active?.fields??appState?.preferences?.fields??scene?.fields;
    const nextRevision = fixed ? null : runtimeGridRevision(active?.featureStates ?? appState?.preferences?.featureStates ?? {}, moverContext, scene, shapes)
      +(fields?.length?'|'+branchRevision(fields):'');
    if (!snapshot || revision !== nextRevision) {
      const chunks = new Map();
      const painted = new Map();
      const walls=fieldFeatures(fields,true);
      const barriers = buildCollisionField(walls.length?{...base,structures:[...base.structures,...walls]}:base, scene, shapes, moverContext,
        feature => featureRuntimeState(feature, appState, scene),
        (index, region) => addDescriptorToIndex(index, region, base.chunkColumns, base.chunkRows, base.cellSize),
        apertureCache);
      // Flood geometry is a scene-level derivation.  Compute it once for this
      // immutable navigation snapshot, never once per visited cell/chunk.
      const floodRegions = deriveFloodRegions(
        scene || {}, base.mapPackage.liquidBodies || [], base.mapPackage.features || [], base.mapPackage.floodRules || {},
        // Historical region maps use low terrain as walkable spawn points.
        // Only static-bfs maps opt in to blocking paths across flooded basins.
        base.metersPerUnit, base.mapPackage.floodRules?.mode === 'static-bfs' ? base.mapPackage.terrainElevationZones : null
      );
      snapshot = {
        occupancyByDiameter: new Map(),
        sweep(from, to, diameter, allowEscape) {
          return inspectBarrierSweep(barriers, from, to, diameter / (2 * base.metersPerUnit),
            moverContext, allowEscape, NAVIGATION_CHUNK_SIZE_METERS * base.cellSize, pointInPolygon);
        },
        cellFlags(column, row, terrainOnly = false) {
          if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || row < 0 || column >= base.columns || row >= base.rows) return CELL_BLOCKED | CELL_BOUNDARY;
          const chunkColumn = Math.floor(column / NAVIGATION_CHUNK_SIZE_METERS);
          const chunkRow = Math.floor(row / NAVIGATION_CHUNK_SIZE_METERS);
          const key = chunkKey(chunkColumn, chunkRow);
          let chunk = chunks.get(key);
          if (!chunk) { chunk = makeChunk(base, scene, appState, moverContext, chunkColumn, chunkRow, floodRegions, barriers); chunks.set(key, chunk); }
          if (!terrainOnly && barriers.byChunk.has(key)) {
            if (!painted.has(key)) painted.set(key, paintBarriers(base, barriers, moverContext, chunkColumn, chunkRow, chunk));
            chunk = painted.get(key);
          }
          return chunk[(row % NAVIGATION_CHUNK_SIZE_METERS) * NAVIGATION_CHUNK_SIZE_METERS + (column % NAVIGATION_CHUNK_SIZE_METERS)];
        },
        get chunkCount() { return chunks.size; },
      };
      revision = nextRevision;
      cachedMover = moverContext;
    }
    return snapshot;
  };
  const navigation = {
    cellSize: base.cellSize, cellSizeMeters: base.cellSizeMeters, metersPerUnit: base.metersPerUnit,
    width: base.width, height: base.height, columns: base.columns, rows: base.rows,
    cellFlags(cell) { return resolveSnapshot().cellFlags(Number(cell?.x), Number(cell?.y)); },
    // A route obtains one immutable snapshot before it begins.  Re-checking
    // JSON state revision for every 1 m cell made a long direct drag costly.
    queryCellFlags(terrainOnly = false) {
      const current = resolveSnapshot();
      return cell => current.cellFlags(Number(cell?.x), Number(cell?.y), terrainOnly);
    },
    querySweep() { return resolveSnapshot().sweep; },
    // A sparse capacity mask is kept for each Token diameter.  A cell is
    // evaluated once per snapshot and then direct-drag previews simply read a
    // byte from its 64 x 64 m chunk instead of rechecking the whole footprint.
    queryOccupation(diameterMeters, terrainOnly = false) {
      const current = resolveSnapshot();
      return cell => {
        const blocked = inspectSnapshotOccupation(current, base, cell, diameterMeters);
        if (blocked || terrainOnly) return blocked;
        const point = cellToWorld(cell, base);
        return current.sweep(point, point, diameterMeters, false)?.point
          ? { blockedCell: cell, blockingCell: cell, blockingFlags: CELL_BLOCKED } : null;
      };
    },
    tileAt(cell) { return tileForFlags(this.cellFlags(cell)); },
    get grid() { return makeGridFacade(this); },
    get moverContext() { resolveSnapshot(); return cachedMover; },
    get loadedChunkCount() { return resolveSnapshot().chunkCount; },
  };
  if (!dynamicAppState && !dynamicMover) resolveSnapshot();
  return Object.freeze(navigation);
}

function worldToCell(point, navigation) {
  return {
    x: Math.max(0, Math.min(navigation.columns - 1, Math.floor(Number(point.x) / navigation.cellSize))),
    y: Math.max(0, Math.min(navigation.rows - 1, Math.floor(Number(point.y) / navigation.cellSize))),
  };
}

function copyPoint(point) { return { x: Number(point.x), y: Number(point.y) }; }

function pointInsideNavigation(point, navigation) {
  const x = Number(point?.x); const y = Number(point?.y);
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= navigation.width && y <= navigation.height;
}

export function snapNavigationPoint(point, navigation) {
  const cell = worldToCell(point, navigation);
  return cellToWorld(cell, navigation);
}

function cellToWorld(cell, navigation) {
  const cellSize = Number(navigation?.cellSize) || NAVIGATION_CELL_SIZE_METERS;
  return { x: (cell.x + 0.5) * cellSize, y: (cell.y + 0.5) * cellSize };
}

function navigationCellFlags(navigation, cell, readCellFlags = null) {
  if (readCellFlags) return readCellFlags(cell);
  if (typeof navigation?.cellFlags === 'function') return navigation.cellFlags(cell);
  const row = navigation?.grid?.[cell?.y];
  const tile = row?.[cell?.x];
  if (tile === TILE_BLOCKED || tile === undefined) return CELL_BLOCKED;
  return tile === TILE_ROAD ? CELL_ROAD : 0;
}

function cellIsWalkable(navigation, cell, readCellFlags = null) { return !(navigationCellFlags(navigation, cell, readCellFlags) & CELL_BLOCKED); }

function footprintOffsets(diameterMeters, cellSize = NAVIGATION_CELL_SIZE_METERS) {
  const diameter = [1, 1.5, 5, 10, 20].includes(Number(diameterMeters)) ? Number(diameterMeters) : 1;
  const cacheKey = `${diameter}:${cellSize}`;
  const cached = FOOTPRINT_OFFSETS.get(cacheKey);
  if (cached) return cached;
  const radius = diameter / 2 / cellSize;
  const limit = Math.ceil(radius + 0.5);
  const offsets = [];
  for (let y = -limit; y <= limit; y += 1) {
    for (let x = -limit; x <= limit; x += 1) {
      // Exact boundary contact is not overlap. In particular, a 1 m Token at
      // one cell centre may sit flush against a blocked neighbouring cell.
      if (Math.hypot(x, y) < radius + 0.5 - FOOTPRINT_TOUCH_EPSILON) offsets.push({ x, y });
    }
  }
  FOOTPRINT_OFFSETS.set(cacheKey, Object.freeze(offsets));
  return FOOTPRINT_OFFSETS.get(cacheKey);
}

function inspectSnapshotOccupation(snapshot, base, cell, diameterMeters) {
  const diameter = [1, 1.5, 5, 10, 20].includes(Number(diameterMeters)) ? Number(diameterMeters) : 1;
  const column = Number(cell?.x); const row = Number(cell?.y);
  if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || row < 0 || column >= base.columns || row >= base.rows) {
    return { blockedCell: { x: column, y: row }, blockingCell: { x: column, y: row }, blockingFlags: CELL_BLOCKED | CELL_BOUNDARY };
  }
  let diameterCache = snapshot.occupancyByDiameter.get(diameter);
  if (!diameterCache) {
    diameterCache = { masks: new Map(), blockingDetails: new Map() };
    snapshot.occupancyByDiameter.set(diameter, diameterCache);
  }
  const chunkColumn = Math.floor(column / NAVIGATION_CHUNK_SIZE_METERS);
  const chunkRow = Math.floor(row / NAVIGATION_CHUNK_SIZE_METERS);
  const chunk = chunkKey(chunkColumn, chunkRow);
  let mask = diameterCache.masks.get(chunk);
  if (!mask) { mask = new Uint8Array(CHUNK_CELLS); diameterCache.masks.set(chunk, mask); }
  const index = (row % NAVIGATION_CHUNK_SIZE_METERS) * NAVIGATION_CHUNK_SIZE_METERS + (column % NAVIGATION_CHUNK_SIZE_METERS);
  const cached = mask[index];
  const detailKey = `${chunk}:${index}`;
  if (cached === 1) return null;
  if (cached === 2) return diameterCache.blockingDetails.get(detailKey) || {
    blockedCell: { x: column, y: row }, blockingCell: { x: column, y: row }, blockingFlags: CELL_BLOCKED,
  };

  for (const offset of footprintOffsets(diameter, base.cellSizeMeters)) {
    const blockingCell = { x: column + offset.x, y: row + offset.y };
    const flags = snapshot.cellFlags(blockingCell.x, blockingCell.y, true);
    if (flags & CELL_BLOCKED) {
      const detail = { blockedCell: { x: column, y: row }, blockingCell, blockingFlags: flags };
      mask[index] = 2;
      diameterCache.blockingDetails.set(detailKey, detail);
      return detail;
    }
  }
  mask[index] = 1;
  return null;
}

function inspectOccupation(navigation, cell, diameterMeters, readCellFlags = null, inspectCachedOccupation = null) {
  if (inspectCachedOccupation) return inspectCachedOccupation(cell);
  for (const offset of footprintOffsets(diameterMeters, navigation.cellSizeMeters ?? (Number(navigation.cellSize) || NAVIGATION_CELL_SIZE_METERS))) {
    const blockingCell = { x: cell.x + offset.x, y: cell.y + offset.y };
    const flags = navigationCellFlags(navigation, blockingCell, readCellFlags);
    if (flags & CELL_BLOCKED) return { blockedCell: { ...cell }, blockingCell, blockingFlags: flags };
  }
  return null;
}

/**
 * Integer supercover traversal.  Its guard is the Manhattan cell distance;
 * it can never run past the destination forever as the former floating DDA
 * did.  Diagonal corner crossings visit both side cells.
 */
function traverseSupercover(startCell, endCell, visit) {
  let x = startCell.x; let y = startCell.y;
  const deltaX = endCell.x - x; const deltaY = endCell.y - y;
  const stepX = Math.sign(deltaX); const stepY = Math.sign(deltaY);
  const countX = Math.abs(deltaX); const countY = Math.abs(deltaY);
  let crossedX = 0; let crossedY = 0;
  const limit = countX + countY + 1;
  if (visit({ x, y }) === false) return { completed: false, iterationCount: 1 };
  for (let iteration = 0; iteration < limit; iteration += 1) {
    if (crossedX === countX && crossedY === countY) return { completed: true, iterationCount: iteration + 1 };
    const compareX = (1 + 2 * crossedX) * countY;
    const compareY = (1 + 2 * crossedY) * countX;
    if (compareX === compareY) {
      if (stepX && visit({ x: x + stepX, y }) === false) return { completed: false, iterationCount: iteration + 1 };
      if (stepY && visit({ x, y: y + stepY }) === false) return { completed: false, iterationCount: iteration + 1 };
      x += stepX; y += stepY; crossedX += 1; crossedY += 1;
    } else if (compareX < compareY) { x += stepX; crossedX += 1; }
    else { y += stepY; crossedY += 1; }
    if (visit({ x, y }) === false) return { completed: false, iterationCount: iteration + 1 };
  }
  return { completed: false, iterationCount: limit };
}

/** Inspect a direct path without allocating every crossed cell. */
export function inspectDirectNavigationPath(navigation, startPoint, destinationPoint, options = {}) {
  if (!pointInsideNavigation(startPoint, navigation) || !pointInsideNavigation(destinationPoint, navigation)) {
    return { valid: false, reason: 'outside-map', visitedCellCount: 0, blockedCell: null, blockingCell: null, blockingFlags: CELL_BOUNDARY };
  }
  const diameterMeters = options.diameterMeters ?? navigation.moverContext?.diameterMeters ?? 1;
  const startCell = worldToCell(startPoint, navigation);
  const endCell = worldToCell(destinationPoint, navigation);
  const sweep = navigation?.querySweep?.();
  const readCellFlags = typeof navigation?.queryCellFlags === 'function'
    ? navigation.queryCellFlags(Boolean(sweep))
    : null;
  const inspectCachedOccupation = typeof navigation?.queryOccupation === 'function'
    ? navigation.queryOccupation(diameterMeters, Boolean(sweep))
    : null;
  const canEscapeBlockedStart = options.allowBlockedStartEscape !== false
    && (startCell.x !== endCell.x || startCell.y !== endCell.y);
  const wall = sweep?.(startPoint, destinationPoint, diameterMeters, canEscapeBlockedStart);
  let escapingBlockedStart = false;
  let escapedBlockedStart = Boolean(wall?.escaped);
  let failure = null;
  let visitedCellCount = 0;
  let encounteredFlags = 0;
  const terrainCellCounts = { normal: 0, difficult: 0, water: 0, difficultWater: 0 };
  const traversal = traverseSupercover(startCell, endCell, cell => {
    visitedCellCount += 1;
    const flags = navigationCellFlags(navigation, cell, readCellFlags);
    encounteredFlags |= flags;
    const difficult = Boolean(flags & CELL_CRATER);
    const water = Boolean(flags & CELL_WATER);
    terrainCellCounts[difficult && water ? 'difficultWater' : difficult ? 'difficult' : water ? 'water' : 'normal'] += 1;
    const occupation = inspectOccupation(navigation, cell, diameterMeters, readCellFlags, inspectCachedOccupation);

    if (visitedCellCount === 1 && occupation && canEscapeBlockedStart) {
      // Recovery path for legacy/imported Tokens that already overlap a blocker.
      // Only the initial continuous blocked prefix is tolerated. Once the Token
      // reaches a clear footprint, any later collision fails normally.
      escapingBlockedStart = true;
      return true;
    }
    if (escapingBlockedStart) {
      if (occupation) {
        if (cell.x === endCell.x && cell.y === endCell.y) {
          failure = occupation;
          return false;
        }
        return true;
      }
      escapingBlockedStart = false;
      escapedBlockedStart = true;
      return true;
    }

    failure = occupation;
    return !failure;
  });
  if (!failure && wall?.point) {
    const cell = worldToCell(wall.point, navigation);
    const blockingFlags = CELL_BLOCKED | (wall.breakable ? CELL_DESTRUCTIBLE : 0);
    failure = { blockedCell: cell, blockingCell: cell, blockingFlags, blockingFeatureId: wall.id };
    encounteredFlags |= blockingFlags;
  }
  if (failure) return { valid: false, reason: 'blocked', visitedCellCount, encounteredFlags, terrainCellCounts, ...failure };
  if (!traversal.completed) return { valid: false, reason: 'iteration-limit', visitedCellCount, blockedCell: null, blockingCell: null, blockingFlags: CELL_BOUNDARY };
  if (escapingBlockedStart) {
    return { valid: false, reason: 'blocked', visitedCellCount, encounteredFlags, terrainCellCounts,
      blockedCell: endCell, blockingCell: endCell, blockingFlags: CELL_BLOCKED };
  }
  return { valid: true, visitedCellCount, encounteredFlags, terrainCellCounts, blockedCell: null, blockingCell: null, blockingFlags: 0, escapedBlockedStart };
}

export function isNavigationSegmentWalkable(navigation, startPoint, endPoint, options = {}) {
  return inspectDirectNavigationPath(navigation, startPoint, endPoint, options).valid;
}

export function nearestWalkablePoint(navigation, point, maximumDistance = 30, options = {}) {
  if (!pointInsideNavigation(point, navigation)) return null;
  const origin = worldToCell(point, navigation);
  const metersPerUnit = navigation.metersPerUnit || 1;
  const cellSizeMeters = navigation.cellSizeMeters ?? navigation.cellSize * metersPerUnit;
  const maximumCells = Math.ceil(maximumDistance / cellSizeMeters);
  const diameterMeters = options.diameterMeters ?? navigation.moverContext?.diameterMeters ?? 1;
  const readCellFlags = typeof navigation?.queryCellFlags === 'function'
    ? navigation.queryCellFlags()
    : null;
  const inspectCachedOccupation = typeof navigation?.queryOccupation === 'function'
    ? navigation.queryOccupation(diameterMeters)
    : null;
  for (let radius = 0; radius <= maximumCells; radius += 1) {
    let best = null;
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const cell = { x: origin.x + dx, y: origin.y + dy };
        if (!cellIsWalkable(navigation, cell, readCellFlags) || inspectOccupation(navigation, cell, diameterMeters, readCellFlags, inspectCachedOccupation)) continue;
        const world = cellToWorld(cell, navigation);
        const distance = Math.hypot(world.x - Number(point.x), world.y - Number(point.y)) * metersPerUnit;
        if (distance <= maximumDistance + cellSizeMeters / 2 && (!best || distance < best.distance)) best = { ...world, cell, distance };
      }
    }
    if (best) return best;
  }
  return null;
}

function pathDistance(points) {
  let distance = 0;
  for (let index = 1; index < points.length; index += 1) distance += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  return distance;
}

export function findDirectNavigationPath(navigation, startPoint, destinationPoint, options = {}) {
  const inspection = inspectDirectNavigationPath(navigation, startPoint, destinationPoint, options);
  if (!inspection.valid) return null;
  const start = copyPoint(startPoint); const destination = copyPoint(destinationPoint);
  return {
    points: [start, destination], distance: pathDistance([start, destination]),
    destination: copyPoint(destination), routeType: 'direct', inspection,
  };
}

export const NAVIGATION_TILES = Object.freeze({ blocked: TILE_BLOCKED, road: TILE_ROAD, open: TILE_OPEN });
