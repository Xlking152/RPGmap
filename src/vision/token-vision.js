import { inspectLineOfSight } from '../spatial/kernel.js';
import {
  DEFAULT_DARK_SELF_VISION_METERS,
  DEFAULT_LIGHT_COLOR,
  DEFAULT_MAX_VISION_METERS,
  LIGHT_CELL_METERS,
  LIGHT_PRESET_SPECS,
  normalizeAmbientMode,
  normalizeLightColor,
  normalizeLightPreset,
} from './lighting-model.js';

export const AFFILIATION_TYPES = Object.freeze(['companion', 'summon', 'follower', 'light_construct']);

export const VISION_STATUS_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'tpl-torch-light',
    name: '火把照明',
    category: 'buff',
    icon: 'flame',
    color: '#ffb357',
    scopes: ['token', 'actor'],
    lightSource: Object.freeze({ preset: 'normal', brightCells: 4, dimCells: 8, color: '#ffb357', active: true }),
  }),
  Object.freeze({
    id: 'tpl-cantrip-light',
    name: '光亮术',
    category: 'buff',
    icon: 'sparkles',
    color: '#fff0b3',
    scopes: ['token', 'actor'],
    lightSource: Object.freeze({ preset: 'normal', brightCells: 4, dimCells: 8, color: '#fff0b3', active: true }),
  }),
  Object.freeze({
    id: 'tpl-darkvision-12',
    name: '黑暗视觉 12 格',
    category: 'buff',
    icon: 'moon',
    color: '#94a3b8',
    scopes: ['token', 'actor'],
    visionEffect: Object.freeze({ darkvisionCells: 12 }),
  }),
  Object.freeze({
    id: 'tpl-low-light',
    name: '昏暗视觉',
    category: 'buff',
    icon: 'eye',
    color: '#a3e635',
    scopes: ['token', 'actor'],
    visionEffect: Object.freeze({ lowLight: true }),
  }),
  Object.freeze({
    id: 'tpl-truesight-12',
    name: '真视 12 格',
    category: 'buff',
    icon: 'eye',
    color: '#38bdf8',
    scopes: ['token', 'actor'],
    visionEffect: Object.freeze({ truesightCells: 12 }),
  }),
  Object.freeze({
    id: 'tpl-blinded',
    name: '目盲',
    category: 'debuff',
    icon: 'eye-off',
    color: '#ef4444',
    scopes: ['token', 'actor'],
    visionEffect: Object.freeze({ blinded: true }),
  }),
  Object.freeze({
    id: 'tpl-vision-share',
    name: '共享视野',
    category: 'buff',
    icon: 'eye',
    color: '#22d3ee',
    scopes: ['token'],
    visionShare: Object.freeze({ targetActorId: '', mode: 'add' }),
  }),
]);

function finiteNum(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function normalizeBaseVision(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const maxVisionCells = finiteNum(raw.maxVisionCells, null);
  const darkvisionCells = finiteNum(raw.darkvisionCells, null);
  const truesightCells = finiteNum(raw.truesightCells, null);
  const lowLight = raw.lowLight === true;
  if (maxVisionCells === null && darkvisionCells === null && truesightCells === null && !lowLight) {
    return null;
  }
  return {
    ...(maxVisionCells !== null && maxVisionCells >= 0 ? { maxVisionCells: Number(maxVisionCells.toFixed(2)) } : {}),
    ...(lowLight ? { lowLight: true } : {}),
    ...(darkvisionCells !== null && darkvisionCells >= 0 ? { darkvisionCells: Number(darkvisionCells.toFixed(2)) } : {}),
    ...(truesightCells !== null && truesightCells >= 0 ? { truesightCells: Number(truesightCells.toFixed(2)) } : {}),
  };
}

export function normalizeLightSourceEffect(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const preset = raw.preset !== undefined ? normalizeLightPreset(raw.preset, 'custom') : undefined;
  const spec = preset && preset !== 'custom' ? LIGHT_PRESET_SPECS[preset] : null;
  const rawBright = finiteNum(raw.brightCells, spec ? spec.brightCells : null);
  const rawDim = finiteNum(raw.dimCells, spec ? spec.dimCells : null);
  if (rawBright === null && rawDim === null) return null;
  const dimCells = Math.max(0, rawDim !== null ? rawDim : (rawBright ?? 0) * 2);
  const brightCells = Math.max(0, Math.min(dimCells, rawBright !== null ? rawBright : dimCells * 0.5));
  return {
    ...(preset ? { preset } : {}),
    brightCells: Number(brightCells.toFixed(2)),
    dimCells: Number(dimCells.toFixed(2)),
    color: normalizeLightColor(raw.color, DEFAULT_LIGHT_COLOR),
    active: raw.active !== false,
    ...(typeof raw.sourceItemId === 'string' && raw.sourceItemId.trim()
      ? { sourceItemId: raw.sourceItemId.trim().slice(0, 160) }
      : {}),
  };
}

export function normalizeVisionEffect(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (raw.lowLight === true) out.lowLight = true;
  const darkvisionCells = finiteNum(raw.darkvisionCells, null);
  if (darkvisionCells !== null && darkvisionCells >= 0) out.darkvisionCells = Number(darkvisionCells.toFixed(2));
  const truesightCells = finiteNum(raw.truesightCells, null);
  if (truesightCells !== null && truesightCells >= 0) out.truesightCells = Number(truesightCells.toFixed(2));
  const maxVisionCells = finiteNum(raw.maxVisionCells, null);
  if (maxVisionCells !== null && maxVisionCells >= 0) out.maxVisionCells = Number(maxVisionCells.toFixed(2));
  if (raw.blinded === true) out.blinded = true;
  if (raw.invisible === true) out.invisible = true;
  return Object.keys(out).length ? out : null;
}

export function normalizeVisionShare(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const targetActorId = typeof raw.targetActorId === 'string' ? raw.targetActorId.trim().slice(0, 160) : '';
  if (!targetActorId) return null;
  const mode = raw.mode === 'replace' ? 'replace' : 'add';
  return { targetActorId, mode };
}

function collectActiveEffects(token, actor, statusDefinitions = []) {
  const byId = new Map();
  if (statusDefinitions instanceof Map) {
    for (const [k, v] of statusDefinitions.entries()) byId.set(String(k), v);
  } else if (Array.isArray(statusDefinitions)) {
    for (const def of statusDefinitions) {
      if (def?.id) byId.set(String(def.id), def);
    }
  }
  const actorEffects = token?.actorLink === false && Array.isArray(token?.actorDelta?.effects)
    ? token.actorDelta.effects : actor?.effects;
  const sources = [
    ...(Array.isArray(actorEffects) ? actorEffects : []),
    ...(Array.isArray(actor?.statuses) ? actor.statuses : []),
    ...(Array.isArray(token?.effects) ? token.effects : []),
  ];
  const resolved = [];
  for (const eff of sources) {
    if (!eff || typeof eff !== 'object') continue;
    if (eff.enabled === false || eff.active === false) continue;
    const def = eff.definitionId ? byId.get(String(eff.definitionId)) : (eff.statusId ? byId.get(String(eff.statusId)) : null);
    resolved.push({ eff, def });
  }
  return resolved;
}

/**
 * Pure per-observer vision resolver.
 * Strictly merges ONLY this observer's own `baseVision` and its own active buffs' `visionEffect`.
 * Never leaks a summon's darkvision/truesight onto its owner.
 */
export function resolveTokenVision({
  token = null,
  actor = null,
  statusDefinitions = [],
  defaultMaxVisionMeters = DEFAULT_MAX_VISION_METERS,
} = {}) {
  const base = normalizeBaseVision(token?.baseVision || actor?.baseVision) || {};
  const defaultMaxCells = Math.max(0, (Number(defaultMaxVisionMeters) || DEFAULT_MAX_VISION_METERS) / LIGHT_CELL_METERS);
  let maxVisionCells = base.maxVisionCells !== undefined ? base.maxVisionCells : defaultMaxCells;
  let lowLight = base.lowLight === true;
  let darkvisionCells = base.darkvisionCells || 0;
  let truesightCells = base.truesightCells || 0;
  let blinded = false;
  let invisible = false;

  const activeEffects = collectActiveEffects(token, actor, statusDefinitions);
  for (const { eff, def } of activeEffects) {
    const ve = normalizeVisionEffect(eff.visionEffect || def?.visionEffect);
    if (!ve) continue;
    if (ve.lowLight === true) lowLight = true;
    if (ve.darkvisionCells !== undefined) darkvisionCells = Math.max(darkvisionCells, ve.darkvisionCells);
    if (ve.truesightCells !== undefined) truesightCells = Math.max(truesightCells, ve.truesightCells);
    if (ve.maxVisionCells !== undefined) maxVisionCells = Math.max(maxVisionCells, ve.maxVisionCells);
    if (ve.blinded === true) blinded = true;
    if (ve.invisible === true) invisible = true;
  }

  if (blinded) {
    maxVisionCells = 0;
    darkvisionCells = 0;
    truesightCells = 0;
    lowLight = false;
  }

  return {
    maxVisionCells: Number(maxVisionCells.toFixed(2)),
    maxVisionMeters: Number((maxVisionCells * LIGHT_CELL_METERS).toFixed(4)),
    lowLight,
    darkvisionCells: Number(darkvisionCells.toFixed(2)),
    darkvisionMeters: Number((darkvisionCells * LIGHT_CELL_METERS).toFixed(4)),
    truesightCells: Number(truesightCells.toFixed(2)),
    truesightMeters: Number((truesightCells * LIGHT_CELL_METERS).toFixed(4)),
    blinded,
    invisible,
  };
}

/**
 * Resolves all active `lightSource` buffs carried by a token/actor into spatial light source descriptors.
 */
export function resolveObserverLights({
  token = null,
  actor = null,
  statusDefinitions = [],
  floorId = 'L4-1',
} = {}) {
  if (!token || token.placement === 'feature') return [];
  const tx = Number(token.x);
  const ty = Number(token.y);
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return [];
  const lights = [];
  const activeEffects = collectActiveEffects(token, actor, statusDefinitions);
  activeEffects.forEach(({ eff, def }, idx) => {
    const ls = normalizeLightSourceEffect(eff.lightSource || def?.lightSource);
    if (!ls || ls.active === false || ls.dimCells <= 0) return;
    const brightRadiusMeters = Number((ls.brightCells * LIGHT_CELL_METERS).toFixed(4));
    const dimRadiusMeters = Number((ls.dimCells * LIGHT_CELL_METERS).toFixed(4));
    lights.push({
      id: `effect-light:${token.id || 'tok'}:${eff.id || def?.id || idx}`,
      sourceEffectId: eff.id || null,
      sourceItemId: ls.sourceItemId || null,
      ownerTokenId: token.id || null,
      x: tx,
      y: ty,
      floorId: token.floorId || floorId,
      elevationMeters: Number(token.elevationMeters) || 0,
      preset: ls.preset || 'custom',
      brightCells: ls.brightCells,
      dimCells: ls.dimCells,
      brightRadiusMeters,
      dimRadiusMeters,
      radiusMeters: dimRadiusMeters,
      rangeMeters: dimRadiusMeters,
      color: ls.color,
      state: 'lit',
      enabled: true,
      occlusion: 'scene',
      isBuffLight: true,
    });
  });
  return lights;
}

/**
 * Collects effective observers for a given player actor:
 * - Main actor token(s)
 * - Same-scene companion/summon tokens with an active `visionShare` buff pointing to `actorId`
 * If any sharing token uses `mode: 'replace'`, only those replace observers are returned.
 * `light_construct` tokens never act as observers unless explicitly granted a `visionShare` buff.
 */
export function collectEffectiveObservers({
  actorId,
  sceneTokens = [],
  actorsById = new Map(),
  statusDefinitions = [],
  defaultMaxVisionMeters = DEFAULT_MAX_VISION_METERS,
} = {}) {
  const targetId = String(actorId || '').trim();
  if (!targetId) return [];
  const getActor = id => (actorsById instanceof Map ? actorsById.get(String(id)) : actorsById?.[String(id)]) || null;

  const ownObservers = [];
  const addObservers = [];
  const replaceObservers = [];

  for (const token of Array.isArray(sceneTokens) ? sceneTokens : []) {
    if (!token || token.placement === 'feature') continue;
    const actor = getActor(token.actorId);
    const activeEffects = collectActiveEffects(token, actor, statusDefinitions);
    let shareMatch = null;
    for (const { eff, def } of activeEffects) {
      const vs = normalizeVisionShare(eff.visionShare || def?.visionShare);
      if (vs && vs.targetActorId === targetId) {
        shareMatch = vs;
        break;
      }
    }
    if (String(token.actorId) === targetId && token.affiliationType !== 'light_construct') {
      ownObservers.push({
        token,
        actor,
        role: 'self',
        vision: resolveTokenVision({ token, actor, statusDefinitions, defaultMaxVisionMeters: token.maxVisionMeters ?? defaultMaxVisionMeters }),
      });
    } else if (shareMatch) {
      const entry = {
        token,
        actor,
        role: shareMatch.mode === 'replace' ? 'shared_replace' : 'shared_add',
        vision: resolveTokenVision({ token, actor, statusDefinitions, defaultMaxVisionMeters: token.maxVisionMeters ?? defaultMaxVisionMeters }),
      };
      if (shareMatch.mode === 'replace') replaceObservers.push(entry);
      else addObservers.push(entry);
    }
  }

  return replaceObservers.length > 0 ? replaceObservers : [...ownObservers, ...addObservers];
}

/**
 * Union visibility check across all effective observers:
 * - Honors each observer's independent `maxVisionMeters`, `darkvisionMeters`, `truesightMeters`, `lowLight`, and `blinded`.
 * - Reveals `invisible` targets strictly to observers with `truesightMeters` covering the target and clear LOS.
 */
export function isTargetVisibleToObservers({
  observers = [],
  target,
  targetEffects = [],
  targetStatusDefinitions = [],
  ambientMode = 'bright',
  lights = [],
  occluders = [],
  metersPerUnit = 1,
  lineOfSightEnabled = true,
} = {}) {
  if (!target || !Array.isArray(observers) || !observers.length) return { visible: false, observerRole: null, sense: null };
  const tx = Number(target.x);
  const ty = Number(target.y);
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return { visible: false, observerRole: null, sense: null };
  const scale = Math.max(1e-6, Number(metersPerUnit) || 1);
  const mode = normalizeAmbientMode(ambientMode, 'bright');
  const toPoint = { x: tx, y: ty, elevationMeters: Number(target.elevationMeters) || 0 };

  const targetIsInvisible = target.invisible === true || collectActiveEffects({ effects: targetEffects }, null, targetStatusDefinitions)
    .some(({ eff, def }) => normalizeVisionEffect(eff.visionEffect || def?.visionEffect)?.invisible === true);

  for (const obs of observers) {
    const token = obs?.token;
    const vision = obs?.vision;
    if (!token || !vision || vision.blinded || vision.maxVisionMeters <= 0) continue;
    const floorId = token.floorId || 'L4-1';
    if ((target.floorId || 'L4-1') !== floorId) continue;
    const ox = Number(token.x);
    const oy = Number(token.y);
    if (!Number.isFinite(ox) || !Number.isFinite(oy)) continue;
    const distMeters = Math.hypot((tx - ox) * scale, (ty - oy) * scale);
    if (distMeters > vision.maxVisionMeters + 1e-6) continue;

    if (lineOfSightEnabled && !inspectLineOfSight({
      from: { x: ox, y: oy, elevationMeters: Number(token.elevationMeters) || 0 },
      to: toPoint,
      occluders,
      metersPerUnit: scale,
      applySourceHostExemption: true,
    }).clear) {
      continue;
    }

    // Truesight: ignores darkness AND breaks invisibility
    if (vision.truesightMeters > 0 && distMeters <= vision.truesightMeters + 1e-6) {
      return { visible: true, observerRole: obs.role, sense: 'truesight', revealedInvisible: targetIsInvisible };
    }
    if (targetIsInvisible) continue;

    if (mode === 'bright') {
      return { visible: true, observerRole: obs.role, sense: 'normal' };
    }
    // Darkvision: sees in darkness as desaturated monochrome within darkvisionMeters
    if (vision.darkvisionMeters > 0 && distMeters <= vision.darkvisionMeters + 1e-6) {
      return { visible: true, observerRole: obs.role, sense: 'darkvision' };
    }
    // Self vision fallback
    const selfRadius = mode === 'dim' ? DEFAULT_DARK_SELF_VISION_METERS * 2 : DEFAULT_DARK_SELF_VISION_METERS;
    if (distMeters <= selfRadius + 1e-6) {
      return { visible: true, observerRole: obs.role, sense: 'normal' };
    }
    // Lit light check (with lowLight upgrading dim zone to clear bright)
    for (const light of lights) {
      if (!light || light.enabled === false || (light.floorId || 'L4-1') !== floorId) continue;
      if (light.state !== undefined && light.state !== 'lit') continue;
      const lr = Number(light.dimRadiusMeters ?? light.rangeMeters ?? light.radiusMeters);
      if (!Number.isFinite(lr) || lr <= 0) continue;
      const lx = Number(light.x);
      const ly = Number(light.y);
      if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
      const dLight = Math.hypot((tx - lx) * scale, (ty - ly) * scale);
      if (dLight > lr + 1e-6) continue;
      if (light.occlusion !== 'none' && !inspectLineOfSight({
        from: { x: lx, y: ly, elevationMeters: Number(light.elevationMeters) || 0 },
        to: toPoint,
        occluders,
        metersPerUnit: scale,
      }).clear) {
        continue;
      }
      const brightR = Number.isFinite(Number(light.brightRadiusMeters)) ? Number(light.brightRadiusMeters) : lr * 0.5;
      const illumination = dLight <= brightR + 1e-6 || vision.lowLight ? 'bright' : 'dim';
      return { visible: true, observerRole: obs.role, sense: 'lit', illumination };
    }
  }
  return { visible: false, observerRole: null, sense: null };
}

/**
 * Bidirectional sync helper: toggling an inventory item's light mounts/removes
 * the matching `lightSource` effect tagged with `sourceItemId`.
 */
export function syncInventoryItemLight(actor, item, active) {
  if (!actor || !item || !item.id || !item.lightSource) return actor;
  const itemId = String(item.id);
  const ls = normalizeLightSourceEffect({ ...item.lightSource, sourceItemId: itemId, active: Boolean(active) });
  const prevEffects = Array.isArray(actor.effects) ? actor.effects : [];
  const filtered = prevEffects.filter(eff => String(eff?.lightSource?.sourceItemId || '') !== itemId);
  const nextEffects = active && ls
    ? [...filtered, {
        id: `item-light:${itemId}`,
        definitionId: 'rpgmap.item-light', enabled: true, stacks: 1,
        lightSource: ls,
      }]
    : filtered;
  const nextInventory = Array.isArray(actor.inventory)
    ? actor.inventory.map(entry => (
        String(entry?.id) === itemId ? { ...entry, lightActive: Boolean(active) } : entry
      ))
    : actor.inventory;
  return { ...actor, effects: nextEffects, inventory: nextInventory };
}

/**
 * Reverse sync: when GM extinguishes a carried light in the Light Layer,
 * turn off both the matching `lightSource` buff and its source inventory item.
 */
export function extinguishActorLightByItemId(actor, sourceItemId) {
  if (!actor || !sourceItemId) return actor;
  const itemId = String(sourceItemId);
  const nextEffects = Array.isArray(actor.effects)
    ? actor.effects.filter(eff => String(eff?.lightSource?.sourceItemId || '') !== itemId)
    : actor.effects;
  const nextInventory = Array.isArray(actor.inventory)
    ? actor.inventory.map(entry => (
        String(entry?.id) === itemId ? { ...entry, lightActive: false } : entry
      ))
    : actor.inventory;
  return { ...actor, effects: nextEffects, inventory: nextInventory };
}

/**
 * Factory for creating player affiliation token drafts (`light_construct` vs `companion`/`summon`/`follower`).
 * `light_construct` carries ONLY an editable `lightSource` effect (no `visionShare`, non-blocking, stays on map).
 */
export function createAffiliationTokenDraft({
  id,
  name,
  ownerActorId,
  controllerPlayerId = null,
  affiliationType = 'light_construct',
  x = 0,
  y = 0,
  floorId = 'L4-1',
  baseVision = null,
  lightSource = null,
  visionShare = null,
} = {}) {
  const type = AFFILIATION_TYPES.includes(affiliationType) ? affiliationType : 'light_construct';
  const isConstruct = type === 'light_construct';
  const effects = [];
  if (lightSource) {
    const ls = normalizeLightSourceEffect(lightSource);
    if (ls) {
      effects.push({
        id: `aff-light-${id || Date.now().toString(36)}`,
        definitionId: 'rpgmap.orb-light', enabled: true, stacks: 1,
        lightSource: ls,
      });
    }
  } else if (isConstruct) {
    effects.push({
      id: `aff-light-${id || Date.now().toString(36)}`,
      definitionId: 'rpgmap.orb-light', enabled: true, stacks: 1,
      lightSource: { preset: 'normal', brightCells: 4, dimCells: 8, color: DEFAULT_LIGHT_COLOR, active: true },
    });
  }
  if (!isConstruct && visionShare) {
    const vs = normalizeVisionShare(visionShare);
    if (vs) {
      effects.push({
        id: `aff-share-${id || Date.now().toString(36)}`,
        definitionId: 'rpgmap.vision-share', enabled: true, stacks: 1,
        visionShare: vs,
      });
    }
  }
  return {
    id,
    name,
    ownerActorId: ownerActorId ? String(ownerActorId) : null,
    controllerPlayerId: controllerPlayerId ? String(controllerPlayerId) : null,
    affiliationType: type,
    blocksMovement: !isConstruct,
    followOnTransition: type === 'companion' || type === 'follower',
    x: Number(x),
    y: Number(y),
    floorId,
    ...(baseVision ? { baseVision: normalizeBaseVision(baseVision) } : {}),
    effects,
  };
}
