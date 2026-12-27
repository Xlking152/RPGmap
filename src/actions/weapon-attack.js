import { bindWorldRules } from '../ruleset/context.js';
import { retainChat } from '../chat/model.js';
import { prepareReactions } from './reaction-window.js';
import { resolvePrimaryWeaponAction } from './primary-weapon.js';
import { executeActionPipeline } from './pipeline.js';
import { isWeaponAction, resolveAttackWeapon } from './attack-weapons.js';
import { validAttackResourceCost } from './attack-temporary-cost.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { resolveStatuses } from '../status/model.js';
import {
  inspectActionResourceCost,
  consumeCasterResourceInState,
  spendAttackCharges,
  buildActionResolutionData,
  applyActionResolutionToState,
  formatActionSummaryText,
  revertActionResolutionInState,
} from './resolution.js';

export { isWeaponAction };

// Outside the active turn, only a validated weapon selection may use this
// pool. An inline action or spell cannot grant itself a melee interruption.
export function isOpportunity(ruleset, action, choices) {
  return !!ruleset?.combat?.actionBudget?.opportunity && choices?.opportunity === true &&
    action?.check?.attackType === 'melee';
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function sceneFor(state, payload, context) {
  if (payload.resourceCost !== undefined || payload.situationalModifiers?.resourceCost !== undefined)
    fail('invalid_attack_resource', '临时修正消耗仅支持单次普通攻击');
  if (context.source?.role === 'player') {
    const { casterTokenId, targetTokenId } = payload;
    if (
      payload.action !== 'resolve' ||
      !(payload.fullAttack === true || payload.followMode || context.validatedFollow || context.validatedOffhand) ||
      context.authorizedSpellCaster !== casterTokenId ||
      !(context.spellVisibleTokenIds instanceof Set) ||
      !context.spellVisibleTokenIds.has(casterTokenId) ||
      !context.spellVisibleTokenIds.has(targetTokenId) ||
      (payload.followMode &&
        (!Array.isArray(payload.followTargets) ||
          payload.followTargets.length > 63 ||
          payload.followTargets.some((id) => !context.spellVisibleTokenIds.has(id)))) ||
      payload.previewRevision !== undefined
    ) {
      fail('weapon_gm_only', '仅能使用本人控制的棋子对可见目标发起连击');
    }
    const combat = state.preferences.combatSystem?.combat;
    if (combat?.state === 'active' && combat.combatants[combat.turnIndex]?.tokenId !== casterTokenId)
      fail('combat_turn_locked', '当前不是攻击者的回合');
  } else if (!['gm', 'offline'].includes(context.source?.role)) fail('weapon_gm_only', '仅 GM 可以直接结算武器攻击');
  const world = state.preferences.worldV2;
  if (!context.ruleset?.combat?.planWeapon || !context.ruleset.combat.rollWeapon)
    fail('weapon_ruleset', '当前规则集不支持武器结算');
  if (payload.weaponRef !== undefined && !context.ruleset.combat.validateAttackOptions)
    fail('weapon_ruleset', '当前规则集不支持临时武器连击');
  bindWorldRules(world, context.ruleset);
  const scene = world.scenes.find((s) => s.id === world.activeSceneId);
  if (!scene || scene.id !== payload.sceneId) fail('scene_content_conflict', '场景已切换');
  return { world, scene };
}

function derive(world, token, actor, ruleset) {
  const { statuses: effects } = resolveStatuses(
    {
      schemaVersion: 4,
      actors: [actor],
      tokens: [token],
      statusDefinitions: world.statusDefinitions || [],
    },
    { actor, token, ruleset }
  );
  return ruleset.actor.derive(actor, { effects });
}

// Single strikes still run through action.cast. Never use a supplied
// definition, the client's origin or a dropped target for this path.
export function prepareWeaponCast(message, { world, scene, mapPackage, casterToken, casterActor, ruleset, role, targetIds }) {
  const row = resolveAttackWeapon(casterActor, message.weaponRef, { ruleset, worldSettings: world.settings });
  if (!row || message.action !== undefined || row.action.id !== message.actionId)
    fail('unknown_weapon', '本次武器已失效，请重新选择');
  if (role === 'player' && (message.consumeResource === false || message.forceConsume ||
      message.forceInfiniteAmmo || message.perShotOverride != null))
    fail('action_cost_override_forbidden', '玩家不能更改本次武器的消耗');
  const target = targetIds.length === 1 && scene.tokens.find(t => t.id === targetIds[0]);
  if (!casterToken || !target || casterToken.id === target.id || casterToken.placement !== 'map' ||
      target.placement !== 'map' || !world.actors.some(actor => actor.id === target.actorId) ||
      resolveTokenFloorId(casterToken, mapPackage) !== resolveTokenFloorId(target, mapPackage))
    fail('invalid_weapon_target', '请选择当前场景同一楼层的一个可见目标');

  const choices = message.situationalModifiers ?? {};
  if (typeof choices !== 'object' || Array.isArray(choices))
    fail('invalid_weapon_options', '无效的本次攻击设置');
  // Resource payment belongs to the host. Older rule packs must never have
  // to accept a new combat option just to use their existing resource.step.
  const { resourceCost, ...modifiers } = choices;
  if (resourceCost !== undefined && !validAttackResourceCost(resourceCost))
    fail('invalid_attack_resource', '请选择有效的临时消耗资源和正整数数量');
  if (['checkBonus', 'damageBonus'].some(key => modifiers[key] !== undefined &&
        (!Number.isSafeInteger(modifiers[key]) || Math.abs(modifiers[key]) > 99)) ||
      (modifiers.label !== undefined && (typeof modifiers.label !== 'string' || modifiers.label.length > 60)))
    fail('invalid_weapon_options', '临时修正须为 −99 至 +99 的整数，名称最多 60 个字符');
  const action = row.action;
  const validate = ruleset.combat?.validateAttackOptions;
  if (validate) {
    const reason = validate({ action, actor: casterActor, derived: derive(world, casterToken, casterActor, ruleset),
      modifiers, fullAttack: false });
    if (reason) fail('invalid_weapon_options', reason);
  } else if (Object.keys(modifiers).some(key => !['checkBonus', 'damageBonus', 'label'].includes(key))) {
    fail('invalid_weapon_options', '当前规则不支持所选武器选项');
  }
  return action;
}

// Supply the selected package with the same read-only helpers for preview
// and execution. Reservation, permissions, application and undo stay here.
const weaponServices = Object.freeze({
  sceneFor, resolveTokenFloorId, resolveTokenActor, resolvePrimaryWeaponAction, resolveAttackWeapon,
  isWeaponAction, derive, inspectActionResourceCost, executeActionPipeline,
});

export function previewWeaponAttack(state, payload, context) {
  sceneFor(state, payload, context);
  const { preview, follow } = context.ruleset.combat.planWeapon(state, payload, context, weaponServices);
  if (follow)
    Object.assign(preview, {
      followMode: follow.id,
      followLabel: follow.label,
      followTargets: follow.ordered.map(({ preview: p }) => ({
        targetTokenId: p.targetTokenId,
        name: p.targetName,
        check: p.check,
        damage: p.damage,
      })),
    });
  return preview;
}

export function applySceneWeapon(state, payload, context) {
  const { scene } = sceneFor(state, payload, context);
  const { source, ruleset, mapPackage, now = new Date().toISOString() } = context;
  const { sceneId, resolutionId, casterTokenId, targetTokenId, actionId } = payload;
  if (typeof resolutionId !== 'string' || !resolutionId.trim() || resolutionId.length > 160) {
    fail('invalid_resolution_id', '请提供武器结算标识');
  }
  const prior = state.preferences.chatSystem?.messages?.find((m) => m.data?.resolutionId === resolutionId)?.data;
  const base = { action: 'scene.weapon', sceneId, resolutionId };
  if (payload.action === 'undo') {
    if (!prior?.directWeapon || prior.sceneId !== sceneId) fail('resolution_not_found', '当前场景找不到该次武器攻击');
    if (
      state.preferences.chatSystem.messages.some(
        (m) => m.data?.parentCast === resolutionId && ['applied', 'pending'].includes(m.data.status)
      )
    )
      fail('weapon_undo_conflict', '请先撤销或驳回本次攻击的后续战报');
    const reverted = revertActionResolutionInState(state, prior, { ruleset, now, revertedBy: source });
    const record = reverted.state.preferences.chatSystem.messages.find((m) => m.data?.resolutionId === resolutionId);
    record.data = reverted.resolution;
    record.text = formatActionSummaryText(record.data);
    return { ...reverted, result: { ...base, status: 'reverted', resourcesRefunded: record.data.resourcesRefunded } };
  }
  if (payload.action !== 'resolve') fail('invalid_weapon_options', '请确认攻击或指定要撤销的战报');
  if (prior) fail('duplicate_resolution', '本次武器攻击已经结算');
  const { forceTurnAction, ...request } = payload;
  const plan = ruleset.combat.planWeapon(state, request, context, weaponServices);
  const { input, rend, perShotOverride, preview, follow } = plan;
  if (preview.errors.length) fail(preview.resource?.blocked || 'insufficient_resource', preview.errors[0]);
  const paid = consumeCasterResourceInState(state, { casterTokenId, action: input.action, ruleset, perShotOverride });
  const { pipeline, protectionLedger, rending } = ruleset.combat.rollWeapon(plan, context, weaponServices);
  spendAttackCharges(paid, casterTokenId, protectionLedger, ruleset);
  const pending = state.preferences.worldV2.settings?.combatResolutionMode === 'gm-review';
  const data = buildActionResolutionData(pipeline, {
    resolutionId,
    mode: pending ? 'gm-review' : 'auto',
    status: pending ? 'pending' : 'applied',
  });
  Object.assign(data, {
    directWeapon: true,
    ...(follow && { followMode: follow.id, followLabel: follow.label }),
    ...(follow?.used && follow.round && { followRound: follow.round }),
    ...(rending && rend.round && { rendRound: rend.round }),
    ...(Number.isSafeInteger(payload.previewRevision) ? { previewRevision: payload.previewRevision } : {}),
    sceneId,
    resourceConsumed: paid.resourceConsumed ?? null,
  });
  const sender = context.spellSender || {
    id: source.userId || context.userId || 'offline',
    role: source.role === 'player' ? 'player' : 'gm',
    name: source.label || input.casterActor.name,
  };
  const turnKind = preview.fullAttack ? 'full' :
    isOpportunity(ruleset, input.action, request) ? 'opportunity' : 'standard';
  prepareReactions(paid.state, data, { ...context, turnKind, force: forceTurnAction === true,
    meleeTargetId: !follow && input.action.check?.attackType === 'melee' ? payload.targetTokenId : null });
  const applied = data.status === 'pending'
    ? { state: paid.state, resolution: data, summary: null }
    : applyActionResolutionToState(paid.state, data, {
        ruleset,
        now,
        mapPackage,
        source: { ...source, authoritativeAction: true },
        resolvedBy: sender,
      });
  const chat = (applied.state.preferences.chatSystem ||= { schemaVersion: 1, messages: [] });
  (chat.messages ||= []).push({
    id: context.randomId?.() || globalThis.crypto.randomUUID(),
    type: 'combat',
    sceneId: scene.id,
    channel: 'scene',
    createdAt: now,
    text: formatActionSummaryText(applied.resolution),
    sender,
    data: applied.resolution,
  });
  retainChat(chat.messages);
  const { check, attackChecks, damageSegments, appliedDamage, unresolvedDR } = applied.resolution.targets[0];
  return {
    ...applied,
    result: {
      ...base,
      status: applied.resolution.status,
      casterTokenId,
      targetTokenId,
      actionId,
      checks: attackChecks || [check],
      ...(follow && {
        followMode: follow.id,
        followLabel: follow.label,
        followTargets: applied.resolution.targets
          .slice(1)
          .filter((t) => t.tokenId !== casterTokenId)
          .map(({ tokenId, check, appliedDamage, damageSegments }) => ({
            tokenId,
            check,
            appliedDamage,
            damageSegments,
          })),
      }),
      appliedDamage,
      damageSegments,
      unresolvedDR,
      tacticalSources: preview.tacticalSources,
      tacticalNotes: preview.tacticalNotes,
      resourceConsumed: paid.resourceConsumed,
    },
  };
}
