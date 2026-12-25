import { rollDice } from '../dice/evaluator.js';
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
  if (world?.ruleset?.id !== 'pf1e' || context.ruleset?.id !== 'pf1e')
    fail('weapon_ruleset', '当前规则集不支持 PF1e 武器结算');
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

// The desktop and MCP both use the actor's saved action and the same check and damage stages.
// Previews must not roll, spend ammunition or apply effects.
function weaponPlan(state, payload, context) {
  const { ruleset, mapPackage } = context;
  const { world, scene } = sceneFor(state, payload, context);
  const {
    casterTokenId,
    targetTokenId,
    actionId,
    fullAttack = false,
    hand,
    targetInMelee = false,
    flanking = false,
  } = payload;
  if (
    typeof fullAttack !== 'boolean' ||
    typeof targetInMelee !== 'boolean' ||
    typeof flanking !== 'boolean' ||
    [
      'flurry',
      'opportunity',
      'duel',
      'surprise',
      'vitalStrike',
      'lethalUnarmed',
      'nonlethal',
      'singleAdjacent',
      'movingOpportunity',
    ].some((k) => payload[k] !== undefined && typeof payload[k] !== 'boolean') ||
    (hand !== undefined && !['main', 'two', 'off'].includes(hand))
  )
    fail('invalid_weapon_options', '无效的武器选项');
  const casterToken = scene.tokens.find((t) => t.id === casterTokenId);
  const targetToken = scene.tokens.find((t) => t.id === targetTokenId);
  if (
    !mapPackage ||
    !casterToken ||
    !targetToken ||
    casterToken === targetToken ||
    casterToken.placement !== 'map' ||
    targetToken.placement !== 'map' ||
    resolveTokenFloorId(casterToken, mapPackage) !== resolveTokenFloorId(targetToken, mapPackage)
  ) {
    fail('invalid_weapon_target', '选择当前场景、同一楼层的两个不同棋子');
  }
  const casterActor = resolveTokenActor(world, casterTokenId, { ruleset }).actor;
  const targetActor = resolveTokenActor(world, targetTokenId, { ruleset }).actor;
  // Like the HUD, use the equipped item even when the same action is also
  // present on the sheet. This preserves item-specific ammo and unlimited use.
  const primary = resolvePrimaryWeaponAction(casterActor, { ruleset, worldSettings: world.settings });
  const saved = primary.id === actionId ? primary : casterActor?.system?.actions?.find((a) => a.id === actionId);
  if (!saved) fail('unknown_weapon', '没有匹配的已学或主武器动作，请重新读取角色卡');
  if (
    !isWeaponAction(saved) ||
    ruleset.actions.maneuverProfile?.(saved, casterActor) ||
    ruleset.actor.ruleCards?.pack?.active.fromAction(saved)?.type === 'ability'
  ) {
    fail('unsupported_weapon', '请选择已学单体近战或远程伤害动作，混合状态、法术、地形与战技须走相应入口');
  }
  const action = normalizeActionDefinition(saved);
  if (hand && action.check.attackType !== 'melee') fail('invalid_weapon_options', '持用方式只适用于近战');
  if (flanking && action.check.attackType !== 'melee') fail('invalid_weapon_options', '夹击只适用于近战');
  if (
    payload.movementSquare !== undefined &&
    (!payload.movingOpportunity || !Number.isSafeInteger(payload.movementSquare) || payload.movementSquare < 1)
  )
    fail('invalid_weapon_options', '移动格数只用于移动引发的借机，请填正整数');
  if (
    payload.mounted !== undefined &&
    (action.check.attackType !== 'ranged' || !['double', 'run'].includes(payload.mounted))
  )
    fail('invalid_weapon_options', '骑乘射击须选择远程武器和对应的移动方式');
  if (payload.nonlethal && (payload.lethalUnarmed || action.check.attackType !== 'melee'))
    fail('invalid_weapon_options', '非致命攻击须使用近战武器且不能与致命徒手并用');
  if (targetInMelee && action.check.attackType !== 'ranged') fail('invalid_weapon_options', '射入近战只适用于远程');
  const { powerAttack, deadlyAim } = payload;
  if (
    powerAttack !== undefined &&
    (typeof powerAttack !== 'boolean' ||
      action.check.attackType !== 'melee' ||
      (powerAttack === false && actionId === 'pf1e-power-attack'))
  ) {
    fail('invalid_weapon_options', '猛力攻击仅适用于近战。关闭时请选择普通武器动作');
  }
  if (deadlyAim !== undefined && (typeof deadlyAim !== 'boolean' || action.check.attackType !== 'ranged')) {
    fail('invalid_weapon_options', '致命瞄准仅适用于远程武器攻击');
  }
  const { combat, abilities } = derive(world, casterToken, casterActor, ruleset);
  const { defense, health } = derive(world, targetToken, targetActor, ruleset);
  if (fullAttack && combat.limitedActions) fail('limited_actions', '缓慢或恍惚中，不能进行全回合攻击');
  if (fullAttack && payload.opportunity) fail('invalid_weapon_options', '借机攻击不能与全回合攻击同时使用');
  let off;
  if (payload.offhandActionId !== undefined) {
    if (!fullAttack || typeof payload.offhandActionId !== 'string' || !payload.offhandActionId.trim())
      fail('invalid_weapon_options', '请为双持全回合攻击选择副手武器');
    off = weaponPlan(
      state,
      {
        sceneId: payload.sceneId,
        casterTokenId,
        targetTokenId,
        actionId: payload.offhandActionId,
        criticalFeats: payload.criticalFeats,
        hand: 'off',
        powerAttack,
        flanking,
        nonlethal: payload.nonlethal,
        singleAdjacent: payload.singleAdjacent,
        duel: payload.duel,
        surprise: payload.surprise,
      },
      context
    );
    if (off.preview.resource || !['action', 'none'].includes(off.input.action.cost.type))
      fail('invalid_weapon_options', '副手需使用无独立消耗的近战武器');
  }
  const {
    offsets,
    secondary,
    canRend,
    manyshot,
    notes = [],
  } = ruleset.actions.weaponSeries(action, casterActor, combat, { ...payload, secondary: off?.input.action });
  const battle = state.preferences.combatSystem?.combat;
  const round = battle?.state === 'active' ? battle.id + ':' + battle.round : null;
  const used =
    round &&
    state.preferences.chatSystem?.messages?.some(
      (m) =>
        m.data?.rendRound === round &&
        m.data.sceneId === scene.id &&
        m.data.caster?.tokenId === casterTokenId &&
        ['applied', 'pending'].includes(m.data.status)
    );
  const rend = canRend && !used ? { bonus: Math.floor(abilities.str.mod * 1.5), round } : null;
  if (canRend) notes.push(used ? '双武器撕裂 · 本轮已用' : '双武器撕裂 · 两手均命中时触发');
  const attacks = offsets.length + Number(!!manyshot);
  if (fullAttack && (hand === 'off' || action.cost?.type === 'resource')) {
    fail('unsupported_full_attack', '副手连击和带独立资源消耗的全回合攻击需 GM 裁定');
  }
  const single = inspectActionResourceCost(action, casterActor, { ruleset, worldSettings: world.settings });
  const perShotOverride = single?.type === 'ammo' ? single.amount * attacks : null;
  const resource = inspectActionResourceCost(action, casterActor, {
    ruleset,
    worldSettings: world.settings,
    perShotOverride,
  });
  const input = {
    action,
    casterActor,
    casterToken,
    origin: casterToken,
    explicitTargetIds: [targetTokenId],
    scene,
    mapPackage,
    actorsById: new Map(world.actors.map((actor) => [actor.id, actor])),
    statusDefinitions: world.statusDefinitions,
    ruleset,
    terrainEnabled: false,
    situationalModifiers: {
      hand,
      powerAttack,
      deadlyAim,
      targetInMelee,
      flanking,
      nonlethal: payload.nonlethal,
      singleAdjacent: payload.singleAdjacent,
      mounted: payload.mounted,
      movementSquare: payload.movementSquare,
      criticalFeats: payload.criticalFeats,
      vitalStrike: payload.vitalStrike,
      lethalUnarmed: payload.lethalUnarmed,
      movingOpportunity: payload.movingOpportunity,
      opportunity: payload.opportunity,
      duel: payload.duel,
      surprise: payload.surprise,
      weaponDamageType: payload.weaponDamageType,
    },
  };
  const preview = executeActionPipeline({
    ...input,
    context: { previewAttack: true, fullAttack, protectionLedger: new Map() },
  }).targets[0];
  if (preview?.tokenId !== targetTokenId) fail('invalid_weapon_target', '目标超出动作范围或被友方过滤');
  const errors = [];
  if (resource?.sufficient === false)
    errors.push(`${resource.label}不足，需 ${resource.amount}，现有 ${resource.current}`);
  const { dr, resistances } = defense;
  const choices = ruleset.actions.weaponDamageTypes?.(action) || [];
  const series = offsets.map((p) => ({ penalty: p, off: false }));
  if (secondary) {
    series.push(...secondary.map((p) => ({ penalty: p, off: true })));
    series.sort((a, b) => b.penalty - a.penalty || Number(a.off) - Number(b.off));
  }
  const attackBonuses = series.map(({ penalty, off: second }, i) => {
    const row = second ? off.preview : preview;
    return row.check.modifier + penalty - (i ? preview.firstAttack || 0 : 0);
  });
  return {
    input,
    series,
    off,
    rend,
    manyshot,
    perShotOverride,
    health,
    targetToken,
    follow: planFollow({ state, context, payload, action, casterActor, scene, round, targetToken }),
    preview: {
      ...(off && {
        offhand: { actionId: off.input.action.id, name: off.input.action.name, damage: off.preview.damage },
        attackHands: series.map((s) => (s.off ? 'off' : 'main')),
      }),
      ...(manyshot && { manyshot: true, projectiles: attacks }),
      ...(payload.flurry && { flurry: true }),
      sceneId: scene.id,
      casterTokenId,
      targetTokenId,
      actionId,
      actionName: action.name,
      fullAttack,
      ...(choices.length ? { weaponDamageTypes: choices, weaponDamageType: preview.damage[0].damageType } : {}),
      ...(saved._weaponItemId ? { weaponItemId: saved._weaponItemId } : {}),
      targetName: preview.targetName,
      meters: preview.meters,
      rangeMeters: ruleset.actions.weaponRange?.(action, casterActor) ?? action.rangeMeters,
      check: preview.check,
      attackBonuses,
      damage: preview.damage,
      tacticalSources: preview.tacticalSources,
      tacticalNotes: [...preview.tacticalNotes, ...notes],
      defense: { dr, resistances },
      resource,
      errors,
    },
  };
}

export function previewWeaponAttack(state, payload, context) {
  const { preview, follow } = weaponPlan(state, payload, context);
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

function mergeApplications(rows) {
  const merged = new Map();
  for (const op of rows.flatMap((r) => r.applyStatuses || [])) {
    const existing = merged.get(op.statusId);
    if (!existing) merged.set(op.statusId, structuredClone(op));
    else if (op.statusId === 'pf1e-bleeding-critical') existing.stacks += op.stacks;
    else if (!existing.indefinite) {
      if (op.note === '恶心重击' && existing.duration) existing.duration.value += op.duration.value;
      else if (op.indefinite || (op.duration?.value || 0) > (existing.duration?.value || 0)) {
        merged.set(op.statusId, structuredClone(op));
      }
    }
  }
  return [...merged.values()];
}

function combineStrikes(results) {
  const first = results[0];
  if (results.length < 2) return first;
  // Each hit has already applied DR, energy resistance, critical rolls and minimum damage.
  const rows = results.map((p) => p.targets[0]);
  const sum = (key) => rows.reduce((n, row) => n + (row[key] || 0), 0);
  const target = {
    ...rows[0],
    attackChecks: rows.map((row) => row.check),
    applyStatuses: mergeApplications(rows),
    damageSegments: rows.flatMap((t, i) =>
      t.damageSegments.map((seg) => ({ ...seg, label: `第 ${i + 1} 击 · ${seg.label}` }))
    ),
    woundBreakdown: Object.fromEntries(
      ['B', 'L', 'A'].map((k) => [k, rows.reduce((n, t) => n + t.woundBreakdown[k], 0)])
    ),
    conditionalTriggers: rows.flatMap((t) => t.conditionalTriggers),
    totalDamage: sum('totalDamage'),
    nonlethalDamage: sum('nonlethalDamage'),
    unresolvedDR: [...new Set(rows.flatMap((t) => t.unresolvedDR || []))],
  };
  const self = results.flatMap((r) => r.targets.slice(1));
  return {
    ...first,
    targets: [target, ...(self.length ? [{ ...self[0], applyStatuses: mergeApplications(self) }] : [])],
  };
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
  const { input, series, off, rend, manyshot, perShotOverride, preview, follow, health } = weaponPlan(
    state,
    payload,
    context
  );
  if (preview.errors.length) fail('insufficient_resource', preview.errors[0]);
  const paid = consumeCasterResourceInState(state, { casterTokenId, action: input.action, ruleset, perShotOverride });
  const protectionLedger = new Map();
  const strikes = [];
  for (const { penalty: iterativePenalty, off: second } of series) {
    const current = second ? off.input : input;
    const attackContext = { iterativePenalty, fullAttack: preview.fullAttack, protectionLedger };
    const run = (extra) =>
      executeActionPipeline({ ...current, context: { ...attackContext, ...extra }, rng: context.rng });
    const strike = run();
    const first = strike.targets[0];
    if (off) {
      first.check.hand = second ? 'off' : 'main';
      first.check.weaponName = current.action.name;
      for (const seg of first.damageSegments) seg.label = (second ? '副手' : '主手') + ' · ' + seg.label;
    }
    if (manyshot && !strikes.length && first.check.hit) {
      const arrow = run({ pairedArrow: first.check }).targets[0];
      const both = combineStrikes([strike, { targets: [arrow] }]).targets[0];
      delete both.attackChecks;
      both.damageSegments.forEach((seg) => {
        seg.label = seg.label.replace(/^第 (\d+) 击/, '第 $1 箭');
      });
      both.check.manyshot = true;
      strike.targets[0] = both;
    }
    strikes.push(strike);
  }
  const pipeline = combineStrikes(strikes);
  if (follow) applyFollow(pipeline, follow, input, health, context.rng, protectionLedger);
  spendAttackCharges(paid, casterTokenId, protectionLedger, ruleset);
  const target = pipeline.targets[0];
  const rending = rend && ['main', 'off'].every((hand) => target.attackChecks.some((c) => c.hit && c.hand === hand));
  if (rending) {
    const formula = '1d10' + (rend.bonus < 0 ? '' : '+') + rend.bonus;
    const roll = rollDice(formula, { rng: context.rng });
    const amount = Math.max(0, roll.total);
    target.damageSegments.push({
      label: '双武器撕裂',
      formula,
      roll,
      damageType: '撕裂',
      woundType: 'L',
      amount,
      source: 'conditional',
    });
    target.totalDamage += amount;
    target.woundBreakdown.L += amount;
  }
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

function planFollow({ state, context, payload, action, casterActor, scene, round, targetToken }) {
  const { followMode, followTargets, fullAttack, opportunity, vitalStrike, hand, casterTokenId } = payload;
  if (followMode === undefined && followTargets === undefined) return null;
  const invalid = (message) => fail('invalid_weapon_options', message);
  const choice = context.ruleset.actions.followOptions(casterActor, action).find((o) => o.id === followMode);
  if (!choice || fullAttack || opportunity || vitalStrike || hand === 'off')
    invalid('请选择已启用的连斩专长并使用主手近战攻击');
  if (
    !Array.isArray(followTargets) ||
    !followTargets.length ||
    followTargets.length >= choice.max ||
    followTargets.some((id) => typeof id !== 'string' || !id || id.length > 160) ||
    new Set([casterTokenId, targetToken.id, ...followTargets]).size !== followTargets.length + 2
  )
    invalid(`请按攻击顺序选择 2 至 ${choice.max} 名不同的敌人`);
  if (
    choice.once &&
    round &&
    state.preferences.chatSystem?.messages?.some(
      ({ data }) =>
        data?.followMode === followMode &&
        data.followRound === round &&
        data.sceneId === scene.id &&
        data.caster?.tokenId === casterTokenId &&
        ['applied', 'pending'].includes(data.status)
    )
  )
    invalid(choice.label + ' 本轮已用');
  const identities = new Set();
  function unique(token) {
    if (token.actorLink === false) return;
    if (identities.has(token.actorId)) invalid('连斩中不能重复攻击关联同一角色的棋子');
    identities.add(token.actorId);
  }
  let previous = targetToken;
  unique(scene.tokens.find((t) => t.id === casterTokenId));
  unique(previous);
  const ordered = followTargets.map((targetTokenId) => {
    const next = weaponPlan(
      state,
      { ...payload, followMode: undefined, followTargets: undefined, targetTokenId },
      { ...context, validatedFollow: true }
    );
    const token = next.targetToken;
    unique(token);
    if (followMode === 'cleave') {
      // Corner-adjacent 5-foot squares count as adjacent. Use the actual
      // footprint for larger combatants and 5 feet for a standard square.
      const gap =
        Math.max(Math.abs(previous.x - token.x), Math.abs(previous.y - token.y)) * context.mapPackage.metersPerUnit;
      const touch =
        (Math.max(1.5, Number(previous.diameterMeters) || 0) + Math.max(1.5, Number(token.diameterMeters) || 0)) / 2;
      if (gap > touch + 1e-6) invalid('顺势斩的后续目标必须与前一目标相邻');
    }
    previous = token;
    return next;
  });
  return { ...choice, ordered, round };
}

function applyFollow(pipeline, follow, input, health, rng, protectionLedger) {
  const cleave = follow.id === 'cleave';
  follow.used = cleave;
  for (const next of follow.ordered) {
    const last = pipeline.targets.at(-1);
    if (!last.check.hit) break;
    if (
      !cleave &&
      !(health.current > 0 && last.totalDamage - (last.nonlethalDamage || 0) >= health.current + (health.temp || 0))
    )
      break;
    follow.used = true;
    const result = executeActionPipeline({ ...next.input, context: { protectionLedger }, rng });
    pipeline.targets.push(result.targets[0]);
    health = next.health;
  }
  pipeline.targeting.targetIds = pipeline.targets.map((t) => t.tokenId);
  if (cleave) {
    const token = input.casterToken;
    const self = pipeline.targets.find((t) => t.tokenId === token.id);
    if (self)
      self.applyStatuses.push({
        statusId: 'pf1e-cleave',
        stacks: 1,
        trigger: 'always',
        duration: { unit: 'rounds', value: 1 },
      });
    else
      pipeline.targets.push({
        tokenId: token.id,
        targetId: token.id,
        actorId: token.actorId,
        actorLink: token.actorLink !== false,
        targetName: token.name || input.casterActor.name,
        check: { kind: 'none', label: follow.label + ' · AC −2' },
        applyStatuses: [
          { statusId: 'pf1e-cleave', stacks: 1, trigger: 'always', duration: { unit: 'rounds', value: 1 } },
        ],
      });
  }
}
