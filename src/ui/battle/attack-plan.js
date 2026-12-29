import { listAttackWeapons } from '../../actions/attack-weapons.js';
import { listAttackResources, inspectAttackTemporaryCost } from '../../actions/attack-temporary-cost.js';
import { executeActionPipeline } from '../../actions/pipeline.js';
import { inspectActionResourceCost } from '../../actions/resolution.js';
import { isAlly, isTargetInActionRange } from '../../actions/targeting.js';
import { previewWeaponAttack, isOpportunity } from '../../actions/weapon-attack.js';
import { inspectTurnAction } from '../../combat/action-budget.js';
import { resolveTokenFloorId } from '../../engine/floors.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { formatDistance, resolveActiveDistanceUnit } from '../../measurement/units.js';

export function initialAttack(api, ctx) {
  const others = (api.selection?.getSelectedTokenIds?.() || []).filter(id => id !== ctx.tokenId);
  return {
    page: 'choose', weaponRef: '', targetId: others.length === 1 ? others[0] : '',
    modifiers: {}, inputs: {}, fullAttack: false, followMode: '', followTargets: [], override: {}, advanced: false, temporary: false, expandWeapons: false, mobilePreview: false,
  };
}

function readTarget(api, ctx, scene, id) {
  if (!id || id === ctx.tokenId) return null;
  const token = scene.tokens?.find(t => t.id === id);
  if (!token || token.placement !== 'map' || token.audienceVisibility === 'vague'
      || token.audienceRestricted && token.audienceVisibility !== 'precise'
      || !ctx.gm && (token.hidden || token.visibility?.mode === 'gm')) return null;
  if (resolveTokenFloorId(ctx.token, api.mapPackage) !== resolveTokenFloorId(token, api.mapPackage)) return null;
  // Authoritative scene access survives a camera pan. A mounted portrait is
  // needed only for pointer picking, never to retain an authorized target.
  return token;
}

function strikePreview({ api, ctx, world, scene, target, actorsById }, action, modifiers, fullAttack) {
  // No selected target means no defensive data, conditional effects or
  // distance bonuses. The pipeline can still preview the attacker's terms.
  const defender = target || {};
  return executeActionPipeline({
    action, casterActor: ctx.actor, casterToken: ctx.token, scene, actorsById,
    statusDefinitions: world.statusDefinitions, ruleset: api.ruleset,
    mapPackage: target ? api.mapPackage : null, terrainEnabled: false,
    resolvedTargets: { mode: 'single', targets: [defender], targetIds: target ? [target.id] : [] },
    situationalModifiers: modifiers,
    context: { previewAttack: true, fullAttack, protectionLedger: new Map() },
    rng() { throw new Error('无法在预览中掷骰'); },
  }).targets[0];
}

const sign = n => n ? (n > 0 ? '+' : '') + n : '';

function simplePlan(preview) {
  const check = preview?.check;
  const pool = check?.kind === 'ruleset_check';
  return {
    attack: !check ? null : pool
      ? { formula: check.expression, label: '攻击骰池', parts: [] }
      : { formula: '1d20' + sign(check.modifier), total: check.modifier, parts: check.modifierSources || [] },
    damage: (preview?.damage || []).map(row => ({
      label: row.label, type: row.damageType, formula: row.formula + sign(row.bonus), parts: [],
    })),
    cards: [],
  };
}

export function seriesPayload(model, draft) {
  const { ruleset, sceneId, ctx, target, weapon } = model;
  const choices = ruleset.presentation.attackDialog.weaponSeriesPayload(weapon.action, draft.modifiers);
  if (!choices) throw new Error('当前选项不能用于全回合攻击');
  return {
    action: 'resolve', sceneId, casterTokenId: ctx.tokenId, targetTokenId: target.id,
    actionId: weapon.action.id, weaponRef: weapon.ref, fullAttack: !draft.followMode, ...choices,
    ...(draft.followMode && { followMode: draft.followMode, followTargets: [...draft.followTargets] }),
  };
}

function secondaryPreview(input, secondary, modifiers) {
  const choices = { hand: 'off' };
  for (const key of ['powerAttack', 'flanking', 'nonlethal', 'singleAdjacent', 'duel', 'surprise', 'criticalFeats']) {
    if (modifiers[key] !== undefined) choices[key] = modifiers[key];
  }
  return strikePreview(input, secondary, choices, false);
}

function inspectCost(action, actor, options, projectiles) {
  const cost = inspectActionResourceCost(action, actor, options);
  if (cost?.type !== 'ammo' || !(projectiles > 1)) return cost;
  return inspectActionResourceCost(action, actor, { ...options, perShotOverride: cost.amount * projectiles });
}

// Re-read the active scene for every confirmation. Only a stable reference
// and the user's choices are sent to the server, never a modified actor.
export function planBasicAttack(api, ctx, draft) {
  const state = readRuntimeState(api);
  const world = state.preferences?.worldV2;
  const scene = world?.scenes?.find(s => s.id === world.activeSceneId);
  if (!scene || ctx.token.placement !== 'map' || !scene.tokens?.some(t => t.id === ctx.tokenId)) {
    throw new Error('场景或攻击者已变化，请重新选择');
  }
  const { ruleset, mapPackage } = api;
  const config = { ruleset, worldSettings: world.settings };
  const weapons = listAttackWeapons(ctx.actor, config);
  const primary = weapons.find(row => row.primary);
  const custom = draft.page === 'custom';
  const weapon = custom && draft.weaponRef ? weapons.find(row => row.ref === draft.weaponRef) : primary;
  const target = readTarget(api, ctx, scene, draft.targetId);
  const actorsById = new Map(world.actors.filter(a => !a.audienceRestricted).map(a => [a.id, a]));
  // A precisely visible opponent has a public portrait and name but no
  // usable combat statistics. Only its projected display fields belong here.
  const publicActor = target?.audienceRestricted && world.actors.find(a => a.audienceRestricted && a.id === target.actorId);
  const defender = publicActor ? { name: publicActor.name, img: publicActor.img, audienceRestricted: true }
    : target && !target.audienceRestricted ? actorsById.get(target.actorId) : null;
  const ally = target && isAlly(ctx.actor, defender, ctx.token, target);
  const model = { ruleset, ctx, sceneId: scene.id, weapon, weapons, target, defender, ally,
    review: world.settings?.combatResolutionMode === 'gm-review', cards: [], damage: [] };
  if (!weapon) {
    model.blocked = '原武器已不可用，请选择其他武器';
    return model;
  }
  const { action } = weapon;
  // Rules only receive the modifiers they understand. Resource payments are
  // an action concern and must not change the attack's arithmetic.
  const { resourceCost, ...modifiers } = custom ? draft.modifiers : {};
  const fullAttack = custom && draft.fullAttack;
  const secondary = modifiers.offhandActionId && weapons.find(row => row.action.id === modifiers.offhandActionId)?.action;
  const reachOf = a => ruleset.actions?.weaponRange?.(a, ctx.actor) ?? a.rangeMeters;
  const offRange = secondary && reachOf(secondary);
  const mainRange = reachOf(action);
  const limitedByOffhand = offRange > 0 && (!mainRange || offRange < mainRange);
  const rangeMeters = limitedByOffhand ? offRange : mainRange;
  const distance = n => formatDistance(n, resolveActiveDistanceUnit(api), { showKm: false });
  model.range = rangeMeters > 0 ? distance(rangeMeters) : '';
  if (target) {
    const reach = isTargetInActionRange({ casterToken: ctx.token, targetToken: target, rangeMeters, mapPackage });
    model.distance = distance(reach.centerDistanceMeters);
    model.inRange = reach.inRange;
    if (!reach.inRange) {
      const effective = distance(reach.effectiveDistanceMeters);
      const limit = effective === model.range ? `略超出射程（最远 ${model.range}）` : `超出射程 · 有效距离 ${effective} / ${model.range}`;
      model.targetError = (limitedByOffhand ? '副手' : '') + limit;
    }
    else if (ally && !action.targeting.includeAllies) model.targetError = '当前攻击不能以友方为目标';
  } else if (draft.targetId) model.targetError = '目标已不可见或不在当前楼层，请重新选择';

  const input = { api, ctx, world, scene, target, actorsById };
  let preview, offPreview, error;
  try {
    preview = strikePreview(input, action, modifiers, fullAttack);
    if (secondary && fullAttack) offPreview = secondaryPreview(input, secondary, modifiers);
  } catch (e) { error = e.message; }
  const touch = ['touch', 'ranged_touch'].includes(action.check.attackType);
  const plan = !touch && ruleset.presentation?.attackDialog?.plan?.({
    action, actor: ctx.actor, derived: ctx.derived, modifiers, fullAttack, preview, secondary, offPreview,
  }) || simplePlan(preview);
  Object.assign(model, plan);
  model.pool = action.check.kind === 'ruleset_check';
  const overrides = custom && ctx.gm && !fullAttack && !draft.followMode ? draft.override || {} : {};
  model.cost = inspectCost(action, ctx.actor, { ...config, perShotOverride: overrides.perShotOverride,
    forceInfiniteAmmo: overrides.forceInfiniteAmmo }, fullAttack && plan.fullAttack?.projectiles);
  if (custom && draft.temporary && !fullAttack && !draft.followMode) {
    const source = { ruleset, derived: ctx.derived, token: ctx.token };
    model.resourceOptions = listAttackResources(ctx.actor, source);
    model.temporaryCost = inspectAttackTemporaryCost(resourceCost, ctx.actor, {
      ...source, baseCost: model.cost, ...overrides,
    });
  } else if (resourceCost) model.blocked = '请重新选择单次攻击的临时修正';
  model.override = (model.cost || model.temporaryCost) && !model.cost?.blocked ? overrides : {};
  model.followOptions = !touch && plan.fullAttack && !model.cost ? ruleset.actions.followOptions?.(ctx.actor, action) || [] : [];
  if (custom && draft.followMode) {
    model.follow = model.followOptions.find(o => o.id === draft.followMode);
    model.following = draft.followTargets.map(id => {
      const token = readTarget(api, ctx, scene, id);
      if (!token) return null;
      const recipient = world.actors.find(a => a.id === token.actorId);
      const reach = isTargetInActionRange({ casterToken: ctx.token, targetToken: token, rangeMeters, mapPackage });
      return { token, name: token.name || (token.audienceRestricted && !recipient?.audienceRestricted ? '' : recipient?.name) || '目标',
        inRange: reach.inRange, ally: isAlly(ctx.actor, recipient, ctx.token, token) };
    });
    if (!model.follow) model.blocked = '连斩专长已变化，请重新选择攻击动作';
    else if (modifiers.hand === 'off' || !ruleset.presentation.attackDialog.weaponSeriesPayload(action, modifiers)) {
      model.blocked = '连斩需用主手近战攻击，不能同时使用借机、要害打击或临时修正';
    } else if (model.following.some(row => !row || !row.inRange || row.ally && !action.targeting.includeAllies)) {
      model.blocked = '后续目标不可用，请检查距离、楼层和可见性';
    } else if (draft.followTargets.includes(target?.id)) model.blocked = '连斩不能重复选择同一目标';
  }
  const combat = state.preferences?.combatSystem?.combat;
  const turn = combat?.state === 'active' && combat.combatants?.[combat.turnIndex]?.tokenId;
  const opportunity = !fullAttack && isOpportunity(ruleset, action, modifiers);
  model.turn = inspectTurnAction(state, ctx.tokenId, fullAttack ? 'full' : opportunity ? 'opportunity' : 'standard', {
    ruleset, mapPackage, meleeTargetId: !draft.followMode && action.check.attackType === 'melee' ? target?.id : null,
  });
  if (!ctx.gm && combat?.state === 'active' && (combat.turnHidden || turn !== ctx.tokenId) && !(opportunity && model.turn))
    model.blocked = '当前不是攻击者的回合';
  model.blocked ||= error || (!model.attack ? '当前攻击无法预览' : '');
  const ready = fullAttack || model.following?.length && model.following.every(row => row && !row.token.audienceRestricted);
  if (!model.blocked && ready && target && !model.targetError && defender && !target.audienceRestricted) {
    try {
      const series = previewWeaponAttack(state, seriesPayload(model, draft), { mapPackage, ruleset, source: { role: 'offline' } });
      model.blocked = series.errors[0] || '';
    } catch (e) { model.blocked = e.message; }
  }
  if (!model.blocked && model.cost && !model.cost.sufficient && model.override.consumeResource !== false && !model.override.forceConsume) {
    model.blocked = model.cost.blocked ? '当前规则不支持此消耗' : `${model.cost.label}不足 · 需要 ${model.cost.amount}，剩余 ${model.cost.current}`;
  }
  model.blocked ||= model.temporaryCost?.blocked || '';
  return model;
}

// Excludes the target's sheet. Even when allowed to see its HP the attacker
// doesn't need its hidden defenses or a copy of a GM undo snapshot.
export function attackSignature(model, { includeTarget = true } = {}) {
  const { weapon, target, ctx, review, sceneId, attack, damage, fullAttack, cost, critical, range } = model;
  const place = t => t && [t.id, t.actorId, t.actorLink !== false, t.x, t.y, t.floorId, t.diameterMeters];
  return JSON.stringify([sceneId, place(ctx.token), weapon?.ref, weapon?.action, range, review, cost, model.temporaryCost,
    model.turn, includeTarget ? model.resourceOptions : null,
    // Selecting a new target may change range and conditional modifiers. The
    // attacker's abilities, active feats and effects must still be the same.
    includeTarget ? [place(target), attack, damage, fullAttack, critical, model.following?.map(row => place(row?.token))] : [
      ctx.derived.combat, ctx.derived.abilities, ctx.actor.system.attributes,
      ctx.actor.system.features?.map(f => [f.id, f.enabled]), ctx.actor.effects, ctx.token.effects,
      model.cards.map(c => [c.key, c.checked, c.enabled]),
    ]]);
}
