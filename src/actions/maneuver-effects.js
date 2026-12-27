import { createMovementAuthority } from '../movement/authority.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { normalizeStatusDefinition } from '../status/model.js';

const point = ({ x, y }) => ({ x, y });
const tokenById = (scene, id) => scene.tokens.find(t => t.id === id);
const conflict = () => { throw Object.assign(new Error('棋子、场景或装备已变化，无法完整处理战技'), { code:'maneuver_conflict' }); };

function crossesTrigger(scene, start, end) {
  return scene.triggers?.some(({enabled, rect}) => enabled !== false && rect &&
    Math.max(start.x, end.x) >= rect.x1 && Math.min(start.x, end.x) <= rect.x2 &&
    Math.max(start.y, end.y) >= rect.y1 && Math.min(start.y, end.y) <= rect.y2);
}

function blockedByToken(scene, token, dest, map) {
  return scene.tokens.some(other => {
    if (other.id === token.id || other.placement !== 'map' ||
        resolveTokenFloorId(other, map) !== resolveTokenFloorId(token, map)) return false;
    const dx = dest.x - token.x;
    const dy = dest.y - token.y;
    const t = Math.max(0, Math.min(1, ((other.x - token.x) * dx + (other.y - token.y) * dy) / (dx*dx + dy*dy)));
    const separation = Math.hypot(other.x - token.x - dx*t, other.y - token.y - dy*t) * map.metersPerUnit;
    return separation + 1e-6 < ((token.diameterMeters || 1) + (other.diameterMeters || 1)) / 2;
  });
}

// Forced movement cannot enter a wall, another token or a scripted area. Do not
// spend voluntary movement or silently fire an event without a movement record.
function push(state, scene, token, caster, outcome, ruleset, map, stepMeters) {
  const length = Math.hypot(token.x - caster.x, token.y - caster.y);
  let moved = 0;
  const origin = point(token);
  if (length && map?.metersPerUnit > 0 && Array.isArray(map.features) && !token.locked) {
    const dx = (token.x - caster.x) / length;
    const dy = (token.y - caster.y) / length;
    const validate = createMovementAuthority(() => map);
    const stationary = { ...scene, settings: { ...scene.settings, movementBudgetMetersPerTurn: null } };
    for (let step = 1; step <= Math.min(32, Math.floor(outcome.meters / stepMeters)); step++) {
      const scale = step * stepMeters / map.metersPerUnit;
      const dest = { x:origin.x + dx*scale, y:origin.y + dy*scale };
      if (dest.x < 0 || dest.y < 0 || dest.x > map.width || dest.y > map.height ||
          crossesTrigger(scene, token, dest) || blockedByToken(scene, token, dest, map)) break;
      if (!validate({ state, scene:stationary, ruleset, operationType:'token.forcedMove', token:{ ...token, movement:null },
        origin:point(token), waypoints:[dest], capabilities:{canMove:true} }).valid) break;
      Object.assign(token, dest);
      moved += stepMeters;
    }
  }
  outcome.movedMeters = moved;
  return moved ? { before:origin, after:point(token), floorId:token.floorId, elevation:token.elevationMeters } : {};
}

export function prepareManeuver(resolution, world, scene, overrides, ruleset) {
  const target = resolution.targets?.[0];
  if (!target?.maneuver || !ruleset?.actions?.maneuverProfile?.(resolution.action)) return null;
  const override = overrides.get(target.tokenId);
  if (override?.skip ?? target.skipped) return null;
  const caster = tokenById(scene, resolution.caster?.tokenId);
  const token = tokenById(scene, target.tokenId);
  if (resolution.targets.length !== 1 || !caster || !token || caster.id === token.id ||
      token.actorId !== target.actorId || caster.actorId !== resolution.caster.actorId ||
      target.actorLink !== (token.actorLink !== false) || caster.placement !== 'map' || token.placement !== 'map' ||
      (resolution.sceneId && resolution.sceneId !== scene.id)) conflict();
  const outcome = target.maneuver;
  if (override?.applyStatuses && !override.applyStatuses.some(op => op.statusId === outcome.status)) delete outcome.selfStatus;
  for (const { statusId } of [...target.applyStatuses, { statusId:outcome.selfStatus }]) {
    if (!statusId || world.statusDefinitions?.some(s => s.id === statusId)) continue;
    const def = ruleset.statuses.definitions.find(s => s.id === statusId);
    if (def) (world.statusDefinitions ||= []).push(normalizeStatusDefinition(def));
  }
  const self = outcome.selfStatus ? { tokenId:caster.id, actorId:caster.actorId, actorLink:caster.actorLink !== false,
    applyStatuses:[{ statusId:outcome.selfStatus, stacks:1 }], removeStatuses:[] } : null;
  return { casterId:caster.id, tokenId:token.id, outcome, self };
}

export function settleManeuver(state, world, scene, plan, ruleset, map, write) {
  const token = tokenById(scene, plan.tokenId);
  const caster = tokenById(scene, plan.casterId);
  const { outcome } = plan;
  const undo = { sceneId:scene.id, casterId:caster.id, tokenId:token.id };
  const effect = ruleset.combat?.maneuverEffect?.(outcome);
  if (effect?.pushStep > 0 && Number.isFinite(effect.pushStep)) {
    Object.assign(undo, push(state,scene,token,caster,outcome,ruleset,map,effect.pushStep));
    outcome.note = effect.describe(outcome.movedMeters);
  }
  if (effect?.dropLimit > 0) {
    const actor = resolveTokenActor(world, token.id, { ruleset }).actor;
    const weapons = actor.system.inventory.filter(item => item.equipped && item.quantity && item.category === 'weapon');
    if (weapons.length && weapons.length <= effect.dropLimit) {
      undo.dropped = weapons.map(item => item.id);
      for (const weapon of weapons) weapon.equipped = false;
      if (!write({ world, scene, token, actor, ruleset })) conflict();
    }
    outcome.note = effect.describe(undo.dropped?.length || 0);
  }
  return undo;
}

export function undoManeuver(world, scene, undo, ruleset, write) {
  const token = tokenById(scene, undo.tokenId);
  if (!token || undo.sceneId !== scene.id) conflict();
  if (undo.after) {
    if (token.x !== undo.after.x || token.y !== undo.after.y || token.floorId !== undo.floorId ||
        token.elevationMeters !== undo.elevation) conflict();
    Object.assign(token, point(undo.before));
  }
  if (undo.dropped) {
    const actor = resolveTokenActor(world, token.id, { ruleset }).actor;
    for (const id of undo.dropped) {
      const weapon = actor.system.inventory.find(item => item.id === id && item.category === 'weapon');
      if (!weapon || weapon.equipped || !weapon.quantity) conflict();
      weapon.equipped = true;
    }
    if (!write({ world, scene, token, actor, ruleset })) conflict();
  }
}
