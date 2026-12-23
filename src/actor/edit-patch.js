import { resolveTokenActorDocuments } from '../token/actor.js';

const clone = structuredClone;

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function fail(message, code = 'invalid_actor_edit') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function sanitizeSummaryLines(summaryLines) {
  if (!Array.isArray(summaryLines)) return [];
  return summaryLines
    .map(item => String(item ?? '').trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 40);
}

export function summarizeActorEditPatch(patch, summaryLines = []) {
  const explicit = sanitizeSummaryLines(summaryLines);
  if (explicit.length) return explicit;
  if (!plainObject(patch)) return ['角色卡修改'];
  const lines = [];
  if (typeof patch.name === 'string' && patch.name.trim()) {
    lines.push(`角色名 → ${patch.name.trim()}`);
  }
  if (plainObject(patch.identity)) {
    for (const [key, value] of Object.entries(patch.identity)) {
      lines.push(`资料.${key} → ${String(value ?? '')}`);
    }
  }
  if (plainObject(patch.attributes)) {
    for (const [key, value] of Object.entries(patch.attributes)) {
      lines.push(`属性.${key} → ${value}`);
    }
  }
  if (plainObject(patch.health) && Object.hasOwn(patch.health, 'max')) {
    lines.push(`生命上限 → ${patch.health.max}`);
  }
  if (plainObject(patch.defense)) {
    for (const [key, value] of Object.entries(patch.defense)) {
      if (typeof value === 'object' && value !== null) lines.push(`防御.${key} 已更新`);
      else lines.push(`防御.${key} → ${value}`);
    }
  }
  if (plainObject(patch.combat)) {
    for (const [key, value] of Object.entries(patch.combat)) {
      if (typeof value === 'object' && value !== null) lines.push(`战斗.${key} 已更新`);
      else lines.push(`战斗.${key} → ${value}`);
    }
  }
  if (plainObject(patch.saves)) {
    for (const [key, value] of Object.entries(patch.saves)) {
      lines.push(`豁免.${key} → ${value}`);
    }
  }
  if (plainObject(patch.currency)) {
    const parts = Object.entries(patch.currency).map(([k, v]) => `${k.toUpperCase()} ${v}`);
    if (parts.length) lines.push(`货币 → ${parts.join(' / ')}`);
  }
  if (Array.isArray(patch.operations)) {
    for (const op of patch.operations) {
      if (!plainObject(op)) continue;
      const t = String(op.type || '');
      const label = op.item?.name || op.feature?.name || op.classEntry?.name || op.skill?.name || op.name || op.itemId || op.featureId || op.classId || op.skillId || '';
      lines.push(label ? `${t}：${label}` : t);
    }
  }
  return lines.length ? lines.slice(0, 40) : ['角色卡数据变更'];
}

function applyPatchToActorObject(actor, patch, ruleset) {
  if (!plainObject(patch)) fail('patch must be an object', 'invalid_patch');
  const actorApi = ruleset?.actor || ruleset?.actors;
  const applyOp = actorApi?.applyRuntimeOperation;
  if (typeof applyOp !== 'function') {
    fail('Ruleset does not support actor operations', 'ruleset_unsupported');
  }

  let appliedAny = false;
  const runOp = (op) => {
    const res = applyOp(actor, op, { ruleset });
    if (res && res.blocked && !res.changed) {
      fail(`Actor operation ${op.type} blocked: ${res.blocked}`, res.blocked);
    }
    if (res?.changed) appliedAny = true;
  };

  // 1. Declarative fields (profile / stats / collections)
  const hasStatsOrProfileFields = [
    'name', 'identity', 'notes', 'description', 'attributes', 'health', 'healthBase',
    'defense', 'combat', 'saves', 'spellcasting', 'currency', 'resources',
  ].some(key => Object.hasOwn(patch, key));

  if (hasStatsOrProfileFields) {
    runOp({ type: 'stats.patch', patch });
  }

  if (Array.isArray(patch.skills)) {
    actor.system.skills = clone(patch.skills);
    appliedAny = true;
  }
  if (Array.isArray(patch.classes)) {
    actor.system.classes = clone(patch.classes);
    appliedAny = true;
  }
  if (Array.isArray(patch.features)) {
    actor.system.features = clone(patch.features);
    appliedAny = true;
  }
  if (Array.isArray(patch.inventory)) {
    actor.system.inventory = clone(patch.inventory);
    appliedAny = true;
  }

  // 2. Explicit operations list
  if (Array.isArray(patch.operations)) {
    if (patch.operations.length > 64) fail('Too many operations in actor edit patch', 'patch_limit');
    for (const op of patch.operations) {
      if (!plainObject(op) || !op.type) fail('Each patch operation must have a type', 'invalid_patch');
      runOp(op);
    }
  }

  if (typeof actorApi?.normalizeSystem === 'function') {
    actor.system = actorApi.normalizeSystem(actor.system);
  }
  return appliedAny;
}

export function applyActorEditPatchToState(state, { sceneId = null, actorId = null, tokenId = null, patch } = {}, { ruleset } = {}) {
  const nextState = clone(state);
  const world = nextState?.preferences?.worldV2;
  if (!plainObject(world)) fail('World V2 is not initialized', 'world_v2_required');
  const actors = Array.isArray(world.actors) ? world.actors : [];
  const scenes = Array.isArray(world.scenes) ? world.scenes : [];

  let targetToken = null;
  let targetScene = null;
  if (tokenId) {
    for (const scene of scenes) {
      if (sceneId && scene.id !== sceneId) continue;
      const found = (scene?.tokens || []).find(item => String(item?.id) === String(tokenId));
      if (found) {
        targetToken = found;
        targetScene = scene;
        break;
      }
    }
    if (!targetToken) fail(`Token not found: ${tokenId}`, 'token_not_found');
    if (actorId && targetToken.actorId !== actorId) fail('棋子对应的角色已变化', 'actor_token_mismatch');
  }

  const resolvedActorId = String(actorId || targetToken?.actorId || '').trim();
  if (!resolvedActorId) fail('actorId is required', 'actor_not_found');
  const actorIndex = actors.findIndex(item => String(item?.id) === resolvedActorId);
  if (actorIndex < 0) fail(`Actor not found: ${resolvedActorId}`, 'actor_not_found');
  const baseActor = actors[actorIndex];

  if (targetToken && targetToken.actorLink === false) {
    const actorApi = ruleset?.actor || ruleset?.actors;
    const resolved = clone(resolveTokenActorDocuments(baseActor, targetToken, { ruleset }) || baseActor);
    applyPatchToActorObject(resolved, patch, ruleset);
    if (typeof actorApi?.instances?.fromResolved === 'function') {
      targetToken.actorDelta = actorApi.instances.fromResolved(baseActor, resolved, {
        currentDelta: targetToken.actorDelta,
      });
    } else {
      targetToken.actorDelta = {
        ...(plainObject(targetToken.actorDelta) ? targetToken.actorDelta : {}),
        system: clone(resolved.system),
      };
    }
    if (typeof patch?.name === 'string' && patch.name.trim()) {
      targetToken.name = patch.name.trim().slice(0, 120);
    }
    return {
      state: nextState,
      actorId: resolvedActorId,
      tokenId: String(targetToken.id),
      sceneId: targetScene ? String(targetScene.id) : null,
      actorName: String(targetToken.name || baseActor.name || '未命名角色'),
      targetKind: 'unlinked-token',
    };
  }

  const nextActor = clone(baseActor);
  applyPatchToActorObject(nextActor, patch, ruleset);
  actors[actorIndex] = nextActor;
  if (targetToken && typeof patch?.name === 'string' && patch.name.trim()) {
    targetToken.name = nextActor.name;
  }

  return {
    state: nextState,
    actorId: resolvedActorId,
    tokenId: targetToken ? String(targetToken.id) : null,
    sceneId: targetScene ? String(targetScene.id) : null,
    actorName: String(nextActor.name || '未命名角色'),
    targetKind: 'linked-actor',
  };
}
