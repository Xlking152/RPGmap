// Server and MCP only. Identity comes from the verified connection, never a
// request body. Old worlds follow the shared active scene until the GM splits them.
import { playerSceneId } from './scene-parties.js';
function deny(code, message) {
  throw Object.assign(new Error(message), { code });
}

function sceneKey(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160) {
    deny('invalid_scene_id', '场景 ID 必须是长度不超过 160 的非空字符串');
  }
  return value.trim();
}

// Compare scope before looking up the requested scene. Players receive the
// same error for an absent scene and a real scene outside their scope.
export function assertCurrentScene(context, requestedId, required = false) {
  if (requestedId == null && !required) return;
  if (requestedId == null || sceneKey(requestedId) !== context.activeSceneId) {
    deny('scene_not_active', '操作与当前场景不一致，请切回原场景或刷新后重试');
  }
}

// Check after acquiring the commit queue. A map tool may await disk I/O or
// another user's operation while the GM is changing worlds or scenes.
export function assertSceneOrigin(worldId, context, origin) {
  if (origin?.worldId != null && origin.worldId !== worldId) {
    deny('world_changed', '世界已切换，请重新读取地图');
  }
  assertCurrentScene(context, origin?.activeSceneId);
}

export function resolveSceneContext(world, viewer, { sceneId, activeOnly = false, draftSceneId } = {}) {
  const { role, userId = null } = viewer || {};
  const gm = role === 'gm';
  if (!gm && (role !== 'player' || viewer.identityStatus !== 'active' || !userId)) {
    deny('identity_required', '需要有效玩家身份');
  }
  if (!Array.isArray(world?.scenes)) deny('world_uninitialized', '请先启动世界');
  // Only a GM transaction can preview a scene.activate not yet committed.
  const activeSceneId = String((gm ? draftSceneId || world.activeSceneId : playerSceneId(world, userId)) || world.scenes[0]?.id || '');
  const context = { role, userId, activeSceneId };
  if (!gm || activeOnly) assertCurrentScene(context, sceneId);
  const id = sceneId == null ? activeSceneId : sceneKey(sceneId);
  const scene = world.scenes.find(item => String(item.id) === id);
  if (!scene) deny('scene_not_found', '找不到场景：' + id);
  return { ...context, sceneId: id, scene };
}
