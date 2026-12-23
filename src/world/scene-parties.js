import { allocateSpawnSlots } from '../spatial/kernel.js';

function reject(reason, code = 'invalid_party_request') {
  throw Object.assign(new Error(reason), { code });
}

export const partyOf = (world, userId) => world?.sceneRouting?.groups?.find(group => group.userIds?.includes(userId));
export function playerSceneId(world, userId) {
  return partyOf(world, userId)?.sceneId || world?.sceneRouting?.homeSceneId || world?.activeSceneId;
}

const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 160
  && key === key.trim() && !/[\x00-\x1f]/.test(key);
function keys(values, min = 0) {
  if (!Array.isArray(values) || values.length < min || values.length > 64
      || new Set(values).size !== values.length || values.some(id => !validKey(id))) reject('分队成员或棋子列表无效');
  return [...values];
}

function sceneFor(world, id) {
  const scene = world.scenes.find(item => item.id === id);
  if (!scene) reject('场景已不存在，请刷新后操作', 'scene_not_found');
  return scene;
}

export function validateGroups(world) {
  const route = world.sceneRouting;
  if (!route) return;
  sceneFor(world, route.homeSceneId);
  if (!Array.isArray(route.groups) || route.groups.length > 32) reject('场景分组数量无效');
  const ids = new Set(), users = new Set(), units = new Set();
  for (const group of route.groups) {
    if (!validKey(group?.id) || ids.has(group.id) || !validKey(group.name)) reject('分组标识或名称无效');
    ids.add(group.id);
    sceneFor(world, group.sceneId);
    sceneFor(world, group.homeSceneId);
    for (const userId of keys(group.userIds, 1)) {
      if (users.has(userId)) reject('玩家已在其他分组中', 'party_member_conflict');
      users.add(userId);
    }
    for (const tokenId of keys(group.tokenIds)) {
      const key = JSON.stringify([group.sceneId, tokenId]);
      if (units.has(key)) reject('棋子已在其他分组中', 'party_token_conflict');
      units.add(key);
    }
  }
}

function moveMembers(world, source, target, ids, spawnPointId, mapForScene) {
  const tokens = ids.map(id => source.tokens.find(t => t.id === id));
  if (tokens.some(token => !token || token.placement !== 'map' || token.locked)) {
    reject('分队中有棋子不在来源地图或已被锁定，请重新选择', 'party_token_unavailable');
  }
  if (!ids.length || source === target) return;
  if (target.tokens.some(t => ids.includes(t.id))) reject('目的场景存在同标识棋子', 'party_token_conflict');
  const linked = new Set(tokens.filter(t => t.actorLink !== false).map(t => t.actorId));
  if (target.tokens.some(t => t.actorLink !== false && linked.has(t.actorId))) {
    reject('目的场景已经有该角色的关联棋子', 'party_actor_conflict');
  }
  const map = mapForScene(target);
  const spawns = map?.spawnPoints || [];
  const point = spawnPointId ? spawns.find(p => p.id === spawnPointId)
    : spawns.find(p => p.default === true) || spawns[0];
  if (spawnPointId && !point) reject('请选择有效的目的地出生点', 'spawn_not_found');
  const slots = allocateSpawnSlots(map, target, point || {}, tokens.length, {
    diameterMeters: Math.max(...tokens.map(t => Number(t.diameterMeters) || 1)),
  });
  if (slots.length !== ids.length) reject('目的地没有足够的可用位置', 'spawn_slots_insufficient');
  for (const [index, token] of tokens.entries()) {
    const next = { ...token, ...slots[index], featureId: null, placement: 'map' };
    delete next.movement;
    delete next.floorId;
    if (point?.floorId) next.floorId = point.floorId;
    target.tokens.push(next);
  }
  source.tokens = source.tokens.filter(t => !ids.includes(t.id));
  if (source.combatSystem?.combat) {
    const combat = source.combatSystem.combat;
    const active = combat.combatants[combat.turnIndex]?.tokenId;
    combat.combatants = combat.combatants.filter(c => !ids.includes(c.tokenId));
    if (!combat.combatants.length) source.combatSystem.combat = null;
    else combat.turnIndex = Math.max(0, combat.combatants.findIndex(c => c.tokenId === active));
  }
}

export function applyPartyRequest(world, payload, mapForScene) {
  const { action, groupId, targetSceneId, spawnPointId } = payload;
  if (action === 'disband') {
    if (world.sceneRouting?.groups?.some(g => g.sceneId !== g.homeSceneId && g.tokenIds.length)) reject('请先让转移的分队归队');
    delete world.sceneRouting;
    return { action: 'scene.party', mode: action };
  }
  if (!validKey(groupId)) reject('请提供有效分组标识');
  const routing = world.sceneRouting ||= { homeSceneId: world.activeSceneId, groups: [] };
  const group = routing.groups.find(g => g.id === groupId);
  if (!group && action !== 'assign') reject('该分队已不存在');
  const source = sceneFor(world, group?.sceneId || payload.sceneId || world.activeSceneId);
  const target = sceneFor(world, action === 'return' ? group.homeSceneId : targetSceneId);
  const ids = keys(payload.tokenIds ?? group?.tokenIds ?? []);
  const existing = group?.tokenIds.filter(id => source.tokens.some(t => t.id === id)) || [];
  if (action === 'portal') {
    if (source.id !== payload.sceneId || !ids.length || existing.length
        || !ids.every(id => target.tokens.some(t => t.id === id))) reject('队伍进出状态已改变');
    group.tokenIds = ids;
    group.sceneId = target.id;
  } else if (action === 'return') {
    moveMembers(world, source, target, existing, spawnPointId, mapForScene);
    routing.groups = routing.groups.filter(g => g !== group);
  } else if (action === 'assign') {
    if (payload.sceneId && source.id !== payload.sceneId) reject('分队已变更场景，请刷新后操作', 'scene_not_active');
    if ((source !== target || (group && source.id !== group.homeSceneId)) && existing.some(id => !ids.includes(id))) {
      reject('移动现有分队时请包含全部随行棋子');
    }
    const userIds = keys(payload.userIds ?? group?.userIds, 1);
    if (routing.groups.some(other => other !== group && other.sceneId === source.id && other.tokenIds.some(id => ids.includes(id)))) reject('棋子已在其他分队中');
    moveMembers(world, source, target, ids, spawnPointId, mapForScene);
    const record = {
      id: groupId, name: String(payload.name || group?.name || groupId).trim().slice(0, 60),
      userIds, tokenIds: ids, sceneId: target.id, homeSceneId: group?.homeSceneId || source.id,
    };
    if (group) Object.assign(group, record);
    else routing.groups.push(record);
  } else reject('未知分队操作');
  validateGroups(world);
  return { action: 'scene.party', mode: action, groupId, sceneId: source.id, targetSceneId: target.id };
}

export function routeMessage(world, message, payload, viewer) {
  const channel = payload.channel ?? (message.type === 'chat' ? 'public' : 'scene');
  if (!['public', 'scene', 'party'].includes(channel)) reject('未知聊天频道');
  if (channel === 'scene' && payload.sceneId && payload.sceneId !== world.activeSceneId) {
    reject('当前场景已变更，请重新选择聊天频道', 'scene_not_active');
  }
  if (channel === 'party') {
    const group = viewer?.role === 'player' ? partyOf(world, viewer.userId)
      : world.sceneRouting?.groups?.find(g => g.id === payload.groupId);
    if (!group || (payload.groupId && payload.groupId !== group.id)) reject('无权向该组发言', 'party_chat_denied');
    message.groupId = group.id;
    // A group can change membership or reuse an old ID after being disbanded.
    message.partyRecipients = [...group.userIds];
  }
  message.channel = channel;
  message.sceneId = world.activeSceneId;
}
