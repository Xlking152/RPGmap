import { isDeepStrictEqual } from 'node:util';
import { protectedStatus } from '../../src/status/targets.js';

function deny(code,message) {
  throw Object.assign(new Error(message),{code});
}
const stale = () => deny('status_removal_stale','目标或减益已发生变化，请重新申请');

// This is a single, non-composable edit. Never run an actor patch supplied
// alongside a removal. The caller authorizes the requester both times.
export function planStatusRemoval(current, {sceneId,actorId,tokenId,patch}, {review = false, expected, apply = false} = {}) {
  const request = patch.statusRemoval;
  if (Object.keys(patch).length !== 1 || !request || Array.isArray(request) ||
      Object.keys(request).length !== 3 || !['actor','token','syntheticActor'].includes(request.scope) ||
      ![request.definitionId,request.effectId].every(s=>typeof s==='string' && s.trim()) ||
      !actorId || !sceneId || Boolean(tokenId) !== (request.scope !== 'actor')) {
    deny('invalid_status_removal','请单独申请解除一个指定的减益');
  }
  const state = apply ? structuredClone(current) : current;
  const world = state.preferences.worldV2;
  const actor = world.actors.find(a=>a.id === actorId);
  const scene = world.scenes.find(s=>s.id === sceneId);
  const token = tokenId && scene?.tokens.find(t=>t.id === tokenId);
  const {scope,definitionId,effectId} = request;
  if (!scene || !actor || (tokenId && token?.actorId !== actorId) ||
      (scope === 'actor' && actor.type !== 'pc') || (scope === 'syntheticActor' && token.actorLink !== false)) stale();
  const definition = world.statusDefinitions?.find(d=>d.id === definitionId);
  const target = scope === 'actor' ? actor : scope === 'token' ? token : token.actorDelta;
  const row = target?.effects?.find(e=>e.id === effectId && e.definitionId === definitionId);
  if (!protectedStatus(definition) || !definition.scopes?.includes(scope === 'token' ? 'token' : 'actor') ||
      !row || row.derived || row.readOnly || row.enabled === false || row.expiredAt || row.duration?.remaining === 0) stale();
  const guard = [sceneId,actorId,tokenId || null,scope,effectId,definitionId,row.createdAt ?? null,
    row.stacks ?? 1,row.duration ?? null,Boolean(row.indefinite),definition.name];
  if (review && !isDeepStrictEqual(expected,guard)) stale();
  if (!review && !apply && current.preferences.chatSystem?.messages?.some(({data})=>
    data?.kind === 'actor-edit-request' && data.status === 'pending' && isDeepStrictEqual(data.statusGuard,guard))) {
    deny('status_removal_pending','同一减益已有待处理的解除申请');
  }
  if (apply) {
    target.effects.splice(target.effects.indexOf(row),1);
    // Keep the active legacy projection consistent for the next status
    // operation. A token id can occur in more than one scene.
    const entity = state.preferences.entitySystem;
    const local = scope === 'actor' ? entity?.actors?.find(a=>a.id === actorId) :
      sceneId === world.activeSceneId && entity?.tokens?.find(t=>t.id === tokenId && t.actorId === actorId);
    const projected = scope === 'syntheticActor' ? local?.actorDelta : local;
    if (projected) projected.effects = structuredClone(target.effects);
  }
  const duration = row.duration ? ' · 剩余 ' + row.duration.remaining + (row.duration.unit === 'rounds' ? ' 轮' : ' 回合') : '';
  const position = scope === 'actor' ? '角色' : scope === 'token' ? '场景棋子' : '独立实例';
  return {state,actorId,tokenId:tokenId || null,actorName:token?.name || actor.name,guard,
    diffLines:[`解除减益「${definition.name}」 · ${position} · ${row.stacks || 1} 层${duration}`]};
}
