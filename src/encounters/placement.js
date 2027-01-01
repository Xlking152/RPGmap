import { createActorFromCompendium } from '../entities/model.js';
import { normalizeTokenDiameterMeters } from '../elevation/model.js';
import { allocateSpawnSlots } from '../spatial/kernel.js';
import { primaryFloorId, resolveFloorRecord, resolveTokenFloorId } from '../engine/floors.js';

// The smallest supported footprint is 1 m. Do not promote Tiny or
// smaller bestiary creatures to the default for a new Medium character.
function encounterDiameter(actor) {
  const size = actor.system.tokenAppearance?.diameterMeters ?? actor.prototypeToken?.diameterMeters;
  return normalizeTokenDiameterMeters(size, size > 0 && size < 1 ? 1 : 1.5);
}

export const MAX_ENCOUNTER_SIZE = 16;

function fail(message, code = 'invalid_encounter') {
  throw Object.assign(new Error(message), { code });
}

export function eligibleControllers(users, actorId) {
  return (users || []).filter(user => user.id && !user.disabled && user.role !== 'gm' && user.ownership?.[actorId] === 'owner');
}

// UI and MCP share this planner. Ordinary creatures share their immutable
// template within a group, while each summon owns a disposable actor.
export function planEncounter({
  world, map, ruleset, role, sceneId, groups, x, y, floorId, formation = 'compact',
  ownerTokenId, affiliationType, controllerPlayerId, users, visibility = 'gm',
}) {
  if (!['gm', 'offline'].includes(role)) fail('仅主持人可从图鉴布置遭遇', 'encounter_gm_only');
  const scene = world?.scenes?.find(s => s.id === sceneId);
  if (!scene || world.activeSceneId !== sceneId) fail('场景已切换，请重新选择落点', 'scene_not_active');
  if (!Array.isArray(groups) || !groups.length || groups.length > MAX_ENCOUNTER_SIZE) fail('请选择图鉴条目');
  if (!['compact','spread'].includes(formation) || !['gm','public'].includes(visibility)) fail('队形或可见性无效');
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= map?.width || y >= map?.height) fail('落点超出地图');
  floorId ||= primaryFloorId(map);
  const floor = resolveFloorRecord(map, floorId);
  if (floorId !== (floor?.id || primaryFloorId(map)) || floor?.kind === 'roof' || floor?.isRoof) fail('楼层不可用');

  let owner;
  if (affiliationType || ownerTokenId || controllerPlayerId) {
    if (!['summon','companion'].includes(affiliationType)) fail('请选择召唤物或伙伴');
    owner = scene.tokens.find(token => token.id === ownerTokenId && !token.affiliationType && token.placement === 'map');
    if (!owner || resolveTokenFloorId(owner, map) !== floorId || !world.actors.some(a => a.id === owner.actorId && a.type === 'pc')) {
      fail('请选择本层的玩家角色棋子作为主人', 'invalid_affiliation');
    }
    if (controllerPlayerId && !eligibleControllers(users, owner.actorId).some(u => u.id === controllerPlayerId)) {
      fail('控制者没有主人的角色权限', 'actor_not_owned');
    }
    if (controllerPlayerId && visibility !== 'public') fail('玩家控制的伙伴或召唤物需要公开放置');
  }

  let count = 0;
  let diameter = 1;
  for (const group of groups) {
    if (group?.item?.type !== 'monster' || !group.item.system || !Number.isInteger(group.count) || group.count < 1) {
      fail('图鉴条目或数量无效');
    }
    count += group.count;
    diameter = Math.max(diameter, encounterDiameter(group.item),
      Number(group.item.system.tokenAppearance?.diameterMeters ?? group.item.prototypeToken?.diameterMeters) || 0);
  }
  if (count > MAX_ENCOUNTER_SIZE || !Number.isFinite(diameter) || diameter > 12) fail('每次可放置 1 至 16 枚棋子，最大直径 12 米');
  const occupied = scene.tokens.filter(token => token.placement === 'map' && resolveTokenFloorId(token, map) === floorId);
  const slots = allocateSpawnSlots(map, scene, { x, y, floorId }, count, {
    occupiedPositions: occupied, formation, diameterMeters: diameter, minClearanceMeters: diameter,
  });
  const scale = map.metersPerUnit || 1;
  if (slots.length !== count || slots.some((slot, i) => {
    const distance = point => Math.hypot(slot.x - point.x, slot.y - point.y) * scale;
    return slots.slice(0, i).some(other => distance(other) + .001 < diameter)
      || occupied.some(other => distance(other) + .001 < (diameter + Number(other.diameterMeters || 1)) / 2);
  })) fail('附近没有足够的空位，请更换落点或减少数量', 'encounter_no_space');

  const operations = [];
  const tokens = [];
  for (const { item, source, count: quantity } of groups) {
    let actor;
    for (let i = 0; i < quantity; i++) {
      const id = 'enc-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
      const name = item.name + (quantity > 1 ? ' ' + (i + 1) : '');
      if (!actor || owner) {
        actor = createActorFromCompendium({ ...item, type:owner ? 'summon' : 'monster',
          disposition:owner ? 'friendly' : 'hostile' }, { ruleset, source, category:'monsters' });
        if (owner) {
          actor.affiliationTokenId = id;
          actor.name = name;
        }
        operations.push({ type:'actor.upsert', payload:{ actor } });
      }
      const token = {
        id, name, actorId: actor.id, actorLink:false, placement:'map', floorId, ...slots[tokens.length],
        disposition:owner ? 'friendly' : 'hostile', visibility:{ mode: visibility, userIds:[] },
        color: actor.system.tokenAppearance?.color || actor.prototypeToken?.color || null,
        // Preserve ruleset size on the actor. Legacy scene storage accepts
        // only the map editor's discrete token sizes.
        diameterMeters: encounterDiameter(actor),
        sizeProfileVersion:2,
        controllerUserIds:controllerPlayerId ? [controllerPlayerId] : [],
        ...owner && { affiliationType, ownerActorId:owner.actorId, controllerPlayerId:controllerPlayerId || null,
          followOnTransition:affiliationType === 'companion' },
      };
      operations.push({ type:'token.create', payload:{ sceneId, token } });
      tokens.push(token);
    }
  }
  return { operations, tokens };
}
