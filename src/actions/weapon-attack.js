import { bindWorldRules } from '../ruleset/context.js';
import { resolvePrimaryWeaponAction } from './primary-weapon.js';
import { executeActionPipeline } from './pipeline.js';
import { normalizeActionDefinition } from './model.js';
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

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function sceneFor(state, payload, context) {
  if (context.source?.role === 'player') {
    const { casterTokenId, targetTokenId } = payload;
    if (
      payload.action !== 'resolve' ||
      !(payload.fullAttack === true || payload.followMode || context.validatedFollow) ||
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

export function isWeaponAction(raw) {
  if (!raw || raw.category !== 'attack') return false;
  const { check, cost, effects, targeting, terrain } = normalizeActionDefinition(raw);
  return (
    check.kind === 'attack' &&
    ['melee', 'ranged'].includes(check.attackType) &&
    targeting.mode === 'single' &&
    check.defenseStat !== 'cmd' &&
    cost?.type !== 'spellSlot' &&
    !terrain.enabled &&
    effects.damage.length > 0 &&
    !effects.healing &&
    !effects.applyStatuses.length &&
    !effects.removeStatuses.length &&
    !effects.conditionalEffects.some((c) => c.applyStatuses.length || c.removeStatuses.length)
  );
}

// Supply the selected package with the same read-only helpers for preview
// and execution. Reservation, permissions, application and undo stay here.
const weaponServices = Object.freeze({
  sceneFor, resolveTokenFloorId, resolveTokenActor, resolvePrimaryWeaponAction,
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
  const plan = ruleset.combat.planWeapon(state, payload, context, weaponServices);
  const { input, rend, perShotOverride, preview, follow } = plan;
  if (preview.errors.length) fail(preview.resource?.blocked || 'insufficient_resource', preview.errors[0]);
  const paid = consumeCasterResourceInState(state, { casterTokenId, action: input.action, ruleset, perShotOverride });
  const { pipeline, protectionLedger, rending } = ruleset.combat.rollWeapon(plan, context, weaponServices);
  spendAttackCharges(paid, casterTokenId, protectionLedger, ruleset);
  const pending =
    source.role === 'player' && state.preferences.worldV2.settings?.combatResolutionMode === 'gm-review';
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
  const applied = pending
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
  if (chat.messages.length > 500) chat.messages.splice(0, chat.messages.length - 500);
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
