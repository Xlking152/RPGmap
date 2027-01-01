import { calibratedGrid, gridCenter, gridFootprintFits } from '../engine/tactical-grid.js';
import { deriveSceneState } from '../engine/state.js';
import { supportAt, playableFloors } from '../engine/support.js';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/**
 * UI placement policy for the current square-grid map shell.
 *
 * Token Runtime intentionally accepts arbitrary world coordinates; this adapter
 * owns calibrated cell snapping and the legacy 1 m fallback without teaching canonical
 * Token mutation APIs about one particular map UI.
 */
export function snapActorTokenPlacementPoint(api, point = {}, diameterMeters=1) {
  const width = Math.max(1, finite(api?.mapPackage?.width, 1));
  const height = Math.max(1, finite(api?.mapPackage?.height, 1));
  const x = clamp(finite(point.x, 0), 0, width);
  const y = clamp(finite(point.y, 0), 0, height);
  const grid = api.mapPackage?.gridSnap === 'cell' && calibratedGrid(api.mapPackage);
  if (grid) return Object.freeze(gridCenter({x,y},grid,1,Math.ceil(diameterMeters/api.mapPackage.gridSizeMeters)));
  return Object.freeze({
    x: clamp(Math.floor(x) + 0.5, 0.5, Math.max(0.5, width - 0.5)),
    y: clamp(Math.floor(y) + 0.5, 0.5, Math.max(0.5, height - 0.5)),
  });
}

export function inspectActorTokenPlacement(api, point = {}, {
  tokenId = null,
  floorId = undefined,
  diameterMeters = undefined,
  elevationMeters = undefined,
} = {}) {
  const snapped = snapActorTokenPlacementPoint(api, point, diameterMeters);
  const map=api?.mapPackage;
  const grid=map?.gridSnap==='cell' && calibratedGrid(map);
  if (grid && !gridFootprintFits(map,grid,snapped,diameterMeters)) {
    return Object.freeze({point:snapped,valid:false,inspection:{valid:false,code:'movement_out_of_bounds',reason:'终点占格超出地图边界。'}});
  }
  const placementTokenId = tokenId == null ? null : String(tokenId).trim() || null;
  const inspection = api?.inspectTokenPlacement?.(placementTokenId, snapped, {
    diameterMeters,
    elevationMeters,
    ...(floorId ? {floorId} : {}),
  }) || { valid: true };
  return Object.freeze({
    point: snapped,
    valid: inspection?.valid !== false,
    inspection,
  });
}

/**
 * Create one canonical Scene Token for an existing World Actor.
 */
export async function createActorTokenAtPoint(api, actorId, point, options = {}) {
  if (!api?.tokens?.create) throw new Error('Actor Token placement requires api.tokens.create()');
  const targetActorId = String(actorId || '').trim();
  if (!targetActorId) throw new Error('Actor Token placement requires actorId');

  const diameterMeters = options.diameterMeters ?? 1.5;
  const floorId = options.floorId ?? api.floors?.getActiveFloorId?.();
  let elevationMeters = options.elevationMeters;
  if (floorId && api.mapPackage?.floors?.length) {
    const map=api.mapPackage, floors=playableFloors(map);
    const where=snapActorTokenPlacementPoint(api,point,diameterMeters);
    const derived=deriveSceneState(api.world?.getActiveScene?.()?.sceneEvents || []);
    const base=supportAt(where,map,derived,floorId,floors);
    if (base.unsupported || base.floorId !== floorId || !floors.some(f=>f.id===floorId))
      return {ok:false,valid:false,token:null,point:where,inspection:{valid:false,code:'no_support'}};
    elevationMeters ??= base.elevationMeters;
  }
  const placement = inspectActorTokenPlacement(api, point, {diameterMeters,elevationMeters:elevationMeters ?? 0,floorId});
  if (!placement.valid) return Object.freeze({ ok: false, token: null, ...placement });

  const token = await api.tokens.create({
    actorId: targetActorId,
    ...(options.name == null ? {} : { name: String(options.name) }),
    x: placement.point.x,
    y: placement.point.y,
    actorLink: options.actorLink !== false,
    actorDelta: options.actorDelta ?? null,
    diameterMeters: options.diameterMeters ?? 1.5,
    rotation: options.rotation ?? 0,
    elevationMeters: elevationMeters ?? 0,
    ...(floorId ? {floorId} : {}),
    visibility: options.visibility || (options.hidden === true ? { mode: 'gm', userIds: [] } : null),
    locked: options.locked === true,
    showName: options.showName !== false,
    effects: Array.isArray(options.effects) ? options.effects : [],
  });

  return Object.freeze({ ok: true, token, ...placement });
}

/**
 * Reposition an existing canonical Scene Token. The current Token id is supplied to the placement
 * inspector so navigation can validate the mover's actual footprint at the destination.
 */
export async function relocateActorTokenAtPoint(api, tokenId, point) {
  if (!api?.tokens?.get || !api?.tokens?.reposition) {
    throw new Error('Actor Token relocation requires api.tokens.get() + api.tokens.reposition()');
  }
  const targetTokenId = String(tokenId || '').trim();
  if (!targetTokenId) throw new Error('Actor Token relocation requires tokenId');
  const current = api.tokens.get(targetTokenId);
  if (!current) throw new Error(`Unknown Token: ${targetTokenId}`);

  const placement = inspectActorTokenPlacement(api, point, {
    tokenId: targetTokenId,
    diameterMeters: current.diameterMeters ?? current.size ?? 1,
    elevationMeters: current.elevationMeters ?? 0,
  });
  if (!placement.valid) return Object.freeze({ ok: false, token: null, ...placement });

  const token = await api.tokens.reposition(targetTokenId, placement.point);
  return Object.freeze({ ok: true, token, ...placement });
}
