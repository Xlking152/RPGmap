import { isWeaponAction } from './weapon-attack.js';
import { retainChat } from '../chat/model.js';
import { prepareReactions } from './reaction-window.js';
import { pointInPolygon } from '../engine/geometry.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { MAX_DEFINITIONS, normalizeStatusDefinition, resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { normalizeActionDefinition } from './model.js';
import { executeActionPipeline } from './pipeline.js';
import { isAlly, isTargetInActionRange } from './targeting.js';
import {
  applyActionResolutionToState, buildActionResolutionData, consumeCasterResourceInState, spendAttackCharges, spendRepeat,
  formatActionSummaryText, inspectActionResourceCost, revertActionResolutionInState,
} from './resolution.js';
import { bindWorldRules } from '../ruleset/context.js';
import { rulesetRegistry } from '../ruleset/index.js';
import { castArea } from './spell-areas.js';
import { groundArea, groundRecord, pendingGround } from './spell-ground.js';
import { spendTurnAction } from '../combat/action-budget.js';

// Historical callers omitted the ruleset. Only that overload reads the
// fixed v1 registration. A supplied ruleset always owns its own catalogue.
const legacy = () => rulesetRegistry.get('pf1e', '1.0.0');

export function isSupportedSpell(item, ruleset = legacy()) {
  return ruleset?.combat?.isSupportedSpell?.(item, ruleset) === true;
}

export function spellAutomation(id, ruleset = legacy()) {
  return ruleset?.combat?.spellAutomation?.(id) ?? null;
}

export function describeLearnedSpell(item, casting, ruleset = legacy()) {
  return ruleset?.combat?.describeLearnedSpell?.(item, casting) ?? null;
}

export function rollSpell(pipeline, profile) {
  const roll = pipeline.ruleset?.combat?.rollSpell;
  if (!roll) fail('spell_ruleset', '当前规则不支持此动作');
  return roll(pipeline, profile, { executeActionPipeline, pointInPolygon, isAlly });
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function spellScene(state, payload) {
  const world = state?.preferences?.worldV2;
  const scene = world?.scenes?.find(s => s.id === world.activeSceneId);
  if (!scene || payload.sceneId !== scene.id) fail('scene_not_active', '场景已切换，请重新预览');
  return { world, scene };
}

// Spells and custom abilities share targeting, visibility, spending, review,
// receipts and undo. Only the registered ruleset can supply an ability.
function planCast(state, payload, context, ability = false, host = false) {
  const { world, scene } = spellScene(state, payload);
  const { mapPackage: map, ruleset, source } = context;
  const combat = ruleset?.combat;
  if ((!ability && (!combat?.resolveCastProfile || !combat.rollSpell)) || world.ruleset?.id && world.ruleset.id !== ruleset?.id)
    fail('spell_ruleset', '当前规则不支持此动作');
  if (world.ruleset) bindWorldRules(world, ruleset);
  const player = source?.role === 'player';
  const casterToken = scene.tokens.find(t => t.id === payload.casterTokenId);
  if (!casterToken || casterToken.placement !== 'map' || casterToken.audienceRestricted) fail('caster_not_found', '请选择地图上的施法者');
  const casterActor = resolveTokenActor(world, casterToken.id, { ruleset })?.actor;
  const deriveCaster = (options = {}) => {
    const { statuses: effects } = resolveStatuses({
      schemaVersion: 4, statusDefinitions: world.statusDefinitions || [], actors: [casterActor], tokens: [casterToken],
    }, { actor: casterActor, token: casterToken, ruleset });
    return ruleset.actor.derive(casterActor, { ...options, effects });
  };
  let profile, selection, blocked, choices, caster, level, slotLevel, effectiveLevel, slotOptions, repeat, components;
  if (ability) {
    const resolve = ruleset?.actor?.ruleCards?.pack?.active.resolveAbility;
    if (payload.repeatOf !== undefined) fail('invalid_spell_repeat','自定义技能不使用法术续用次数');
    if (!resolve) fail('rule_cards_unavailable', '当前规则集没有启用主动卡');
    profile = resolve(casterActor, payload.actionId, deriveCaster, payload.effectChoice, payload.powerValues);
  } else {
    const learned = casterActor?.system?.actions?.find(a => a.id === payload.spellId && a.category === 'spell');
    if (!learned) fail('spell_not_learned', '施法者未学习该法术');
    ({ profile, selection, blocked, choices, caster, level, slotLevel, effectiveLevel, slotOptions, repeat, components } =
      combat.resolveCastProfile({ learned, casterActor, deriveCaster, payload, ruleset, combat: state.preferences.combatSystem?.combat }));
  }
  if ((payload.ground!==undefined)!==!!profile.ground || !profile.ground && (payload.groundGuard!=null || payload.groundAvoidIds!=null)
      || profile.ground && (ability || payload.areaId!=null || payload.terrainEnabled!=null || payload.includeAllies!=null
        || payload.repeatOf!=null || payload.excludedTargetIds!=null || payload.targetIds?.length || payload.focusedTargetId!=null))
    fail('invalid_spell_ground','无法使用此法术的地图参数或指定目标。');
  let holderActions;
  if (profile.weaponBuff && !profile.weaponBuff.all) {
    const holder=profile.action.targeting.mode==='self'?casterToken:scene.tokens.find(t=>t.id===payload.targetIds?.[0] && t.placement==='map' && !t.hidden &&
      t.audienceVisibility!=='vague' && (!player || t.actorId===casterToken.actorId &&
        (!context.spellVisibleTokenIds || context.spellVisibleTokenIds.has(t.id))));
    holderActions=holder && resolveTokenActor(world,holder.id,{ruleset})?.actor?.system?.actions;
  }
  combat?.prepareCast?.(profile, { scene, casterToken, casterActor, payload, holderActions, isWeaponAction });
  const action = normalizeActionDefinition(profile.action);
  const resource = profile.repeatUse ? {type:'repeat',label:repeat.unlimited?'可续用':'续用次数',current:repeat.displayUses??repeat.remaining,max:repeat.initial,
    amount:repeat.unlimited?0:1,sufficient:repeat.available}
    : inspectActionResourceCost(action, casterActor, { ruleset, casting: selection });
  const errors = [];
  let code;
  const issue = (key, message) => { code ||= key; errors.push(message); };
  if (profile.blocked) issue('ability_blocked',profile.blocked);
  if (profile.effectOptions && !profile.effectChoice) issue('invalid_spell_option',
    profile.weaponBuff ? (profile.effectOptions.length ? '请选择生效武器' : player ? '请选择自己持有的武器，给其他角色附魔请由 GM 处理' : '请先选择有适用武器的持有者')
    : ability ? '请选择可用检定或效果' : '请选择本次法术的生效方式');
  if (payload.effectChoice != null && !profile.effectOptions) issue('invalid_spell_option','此动作无需额外选项');
  if (profile.energyOptions && !profile.definition) issue('invalid_energy_type', '请选择一种有效的能量类型');
  if (payload.energyType != null && !profile.energyOptions) issue('invalid_energy_type', '此动作无需指定能量类型');
  const alternate = slotOptions?.some(s=>s.exchangeName && s.available) ? '，也可主动选择转换其他准备位' :
    slotOptions?.some(s => s.slotLevel > level && s.available) ? '，可自行选择可用的高环位' : '';
  if (profile.repeatUse && !repeat.available) issue('spell_repeat_used','本轮已经施放或续用过该法术');
  else if (resource?.blocked) issue(resource.blocked, resource.label);
  else if (resource && !resource.sufficient) issue('insufficient_resource', resource.label + '不足' + alternate);
  else if (blocked) issue('spell_not_prepared', '请在角色卡中为所选职业准备该法术，或选择可用的准备位' + alternate);
  const { mode } = action.targeting;
  const areaSpell = ['circle', 'cone', 'line', 'rect'].includes(mode);
  const origin = { x: casterToken.x, y: casterToken.y };
  const floorId = resolveTokenFloorId(casterToken, map);
  const ids = payload.targetIds ?? [];
  if (!Array.isArray(ids) || ids.length > 64 || ids.some(id => typeof id !== 'string' || !id)
    || new Set(ids).size !== ids.length) fail('invalid_spell_target', '请选择最多 64 个不同的目标');
  let point = profile.centered ? origin : payload.targetPoint;
  if (profile.ground && point) point = {x:point.x,y:point.y};
  if (point && (![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 || point.x > map?.width || point.y > map?.height)) {
    issue('invalid_spell_point', '施法落点无效');
  }
  if (payload.headingDeg != null && !Number.isFinite(payload.headingDeg)) issue('invalid_spell_point', '施法方向无效');
  if (areaSpell && !ability && !player && !profile.alliesOnly && typeof payload.includeAllies === 'boolean') {
    action.targeting.includeAllies = payload.includeAllies;
    if (!payload.includeAllies) action.targeting.includeSelf = false;
  }
  if (ability && (payload.areaId || payload.terrainEnabled || payload.includeAllies != null))
    issue('invalid_ability_options', '请使用主动卡已配置的范围和目标规则');
  if (player && (payload.areaId || payload.terrainEnabled)) issue('spell_gm_only', '仅 GM 可使用保存的范围或破坏地形');
  const terrainEnabled = !player && payload.terrainEnabled === true && action.terrain.enabled &&
    action.environmentDestruction?.mode !== 'none';
  const actorsById = new Map(world.actors.map(a => [a.id, a]));
  const visible = scene.tokens.filter(t => t.placement === 'map' && (
    profile.ground && !player || !t.hidden && t.audienceVisibility !== 'vague'
      && (!player || !context.spellVisibleTokenIds || context.spellVisibleTokenIds.has(t.id))));
  const tokens = visible.filter(t => !floorId || resolveTokenFloorId(t, map) === floorId);
  if (profile.repeat?.anchor && profile.repeatUse) {
    const anchor=profile.repeatUse.anchor;
    const holder=tokens.find(t=>t.id===anchor?.tokenId && t.actorId===anchor.actorId);
    const attached=holder && resolveTokenActor(world,holder.id,{ruleset}).actor.effects?.find(f=>
      f.definitionId===anchor.statusId && f.enabled!==false && f.duration?.remaining!==0 &&
      f.source?.resolutionId===payload.repeatOf && f.source?.actionId===payload.spellId);
    if (!attached) issue('spell_effect_expired','受术者不在当前地图，或原效果已经解除');
    else {
      profile.releaseFrom=holder;
      origin.x=holder.x;
      origin.y=holder.y;
      profile.gmNotes.push('以「'+holder.name+'」当前位置为中心结束效果。');
    }
  }
  const centres=combat?.impactCentres?.(profile,payload,tokens,point,origin,map,action,issue,isTargetInActionRange);
  if (centres) point={x:centres[0].x,y:centres[0].y};
  const { stage, area, targets:candidates, groundPlan,ground,stamp } = profile.ground
    ? groundArea({state,world,scene,action,profile,casterToken,origin,point,floorId,visible,map,payload,player,host,issue,resource,selection})
    : castArea({ action, casterToken, casterActor, actorsById, scene,
    tokens: areaSpell && map.floors?.length > 1 ? visible : tokens,
    origin, point, payload, ids, map, player, profile, floorId, terrainEnabled, issue, centres, combat });
  let targetPlan;
  if (combat?.castTargets) {
    targetPlan = combat.castTargets({ profile, payload, groundPlan, targets:[...candidates], scene, casterToken, casterActor, action,
      deriveCaster, combat:state.preferences.combatSystem?.combat, issue,
      resolve:token=>resolveTokenActor(world, token.id, {ruleset}).actor, origin, map, area, isTargetInActionRange,
      ability, terrainEnabled, centres });
  } else {
    const targets = candidates;
    if (payload.powerValues!==undefined && !profile.powerInputs) issue('invalid_ability_options','此动作不接受额外数值');
    if (targets.length > 64) issue('spell_target_limit', '受影响目标超过 64 个');
    if (!targets.length && !ground && (ability || !terrainEnabled && !(area && !action.effects.damage.length && !action.effects.applyStatuses.length)))
      issue('spell_target_required', '请选择有效目标');
    targetPlan = { targets };
  }
  const { targets, noSaveFor, focused, focusedTargetId, selective, excludedTargetIds,
    eligibleTargetIds, exclusionLimit, volley } = targetPlan;
  // A selection hook can narrow or reorder the visible set. Ignore IDs
  // supplied by the hook and derive the receipt from the validated tokens.
  const allowed = new Set(candidates);
  if (!Array.isArray(targets) || targets.some(token => !allowed.delete(token)))
    fail('invalid_spell_target', '规则返回了重复或不可用的法术目标');
  const targetIds = targets.map(token => token.id);
  if (stage.path?.hits) stage.path.hits = stage.path.hits.map(ids => ids.filter(id => targetIds.includes(id)));
  if (stage.review && targetIds.some(id => stage.review.has(id))) {
    profile.reviewOpening = true;
    if (stage.path) stage.path.review = targetIds.filter(id => stage.review.has(id));
    (profile.gmNotes ??= []).push('侧墙破口由本击造成，请 GM 核对墙后目标，并跳过未受波及者。');
  }
  const preview = { action, area, resource, errors, targetIds, terrainEnabled, ...(ground && {ground}),
    ...(combat?.turnActionKind && state.preferences.combatSystem?.combat?.state === 'active' &&
      { turnKind: combat.turnActionKind(action, profile, caster) }),
    ...(profile.meteors && {meteors:centres || []}),
    ...(profile.selfRounds && {selfRounds:profile.selfRounds}),
    ...(selective && {exclusionLimit,eligibleTargetIds,excludedTargetIds:excludedTargetIds || []}),
    ...(focused && {requiresFocus:true,focusedTargetId,focusedDc:profile.dc+2}), ...(volley && { volley }), mode: profile.mode, gmNotes: profile.gmNotes,
    ...(profile.definition && { definition: profile.definition }),
    ...(profile.grantCaster && { grantCaster:true }), ...(repeat && { repeat }),
    ...(profile.pool && { pool: profile.pool }),
    ...(components && {components}),
    ...(profile.powerCheck && { powerCheck:profile.powerCheck }),
    ...(profile.powerInputs && {powerInputs:profile.powerInputs}), ...(profile.calculation && {calculation:profile.calculation}),
    ...(profile.effectOptions && { effectOptions:profile.effectOptions, effectChoice:profile.effectChoice }),
    ...(profile.energyOptions && { energyOptions: profile.energyOptions, energyType: payload.energyType }),
    ...(!ability && { selection, ...selection, choices, spellLevel: level, slotLevel, effectiveLevel, slotOptions, sourceName: caster.name,
      dc: profile.dc, casterLevel: profile.casterLevel, ...(profile.bonuses.length && { benefits: profile.bonuses,
        scalingLevel: profile.scalingLevel, penetration: profile.penetration }) }),
    centered: Boolean(profile.centered), alliesOnly: Boolean(profile.alliesOnly) };
  return { preview, code, profile, groundPlan, stamp, pipeline: {
    ward: profile.ward ? { x: origin.x, y: origin.y, sceneId: scene.id, floorId: floorId ?? null } : null,
    defenseFor: combat?.castDefense?.({ scene, world, ruleset, actorsById, floorId, map, casterToken, casterActor,
      profile, action, ability, isAlly, resolveTokenActor, resolveStatuses, resolveTokenFloorId }),
    action, casterToken, casterActor, actorsById, scene, mapPackage: map, ruleset, terrainEnabled, rng: context.rng,
    statusDefinitions: world.statusDefinitions || [], situationalModifiers: ability ? null : context.spellModifiers,
    context: { activeAbility: ability, ...(noSaveFor && {noSaveFor}), ...(focused && {focusedTargetId}), protectionLedger:new Map(), metamagic: profile.metamagic, ...(profile.chain && { chainPrimary: targetIds[0] }), fear: profile.fear, saveTags: profile.saveTags, lighting: scene.settings?.lighting },
    resolvedTargets: { ...stage, areaSnapshot: area, targets, targetIds }, sharedAreaDamage: Boolean(area || profile.chain || profile.sharedRoll),
  } };
}

export function previewSpellCast(state, payload, context) {
  const { preview, pipeline } = planCast(state, payload, context);
  if (preview.action.check.kind === 'attack' && !preview.errors.length) {
    preview.attacks = executeActionPipeline({ ...pipeline, context: { ...pipeline.context, previewAttack:true } }).targets;
  }
  return preview;
}

export function previewAbilityCast(state, payload, context) {
  const { preview, pipeline } = planCast(state, payload, context, true);
  if (preview.action.check.kind === 'attack' && !preview.errors.length) {
    preview.attacks = executeActionPipeline({ ...pipeline, context: { ...pipeline.context, previewAttack: true } }).targets;
  }
  return preview;
}

// The same resolved die gates damage on the target and an optional grant
// to the caster. Keep the caster in the receipt so approval and undo are atomic.
function routeCasterGrant(rolled, profile, {casterToken:token, casterActor}) {
  const grants = [];
  let effect;
  if (profile.repeatGrant) {
    effect = profile.repeatGrant;
    const anchor=effect.pool.anchor;
    if (anchor) {
      if (!rolled.targets.some(t=>t.tokenId===anchor.tokenId && !t.skipped &&
          t.applyStatuses.some(op=>op.statusId===anchor.statusId))) return;
      grants.push(anchor.tokenId);
    }
  }
  else for (const target of rolled.targets) {
    if (target.skipped) continue;
    if (profile.drain) {
      if (!target.drainCap || !target.totalDamage) continue;
      const amount = Math.min(target.drainCap,target.totalDamage);
      effect = { statusId:profile.marker.id, trigger:'always', stacks:1, duration:{unit:'rounds', value:600},
        drainCap:target.drainCap, pool:{kind:'temp', initial:amount, remaining:amount} };
    } else {
      const i = target.applyStatuses.findIndex(s => s.statusId === profile.definition.id);
      if (i < 0) continue;
      effect = target.applyStatuses.splice(i,1)[0];
    }
    grants.push(target.tokenId);
  }
  if (!effect) return;
  let recipient = rolled.targets.find(t => t.tokenId === token.id ||
    token.actorLink !== false && t.actorLink !== false && t.actorId === token.actorId);
  if (!recipient) {
    recipient = { targetId:token.id,tokenId:token.id,actorId:token.actorId,actorLink:token.actorLink,
      targetName:token.name || casterActor.name, check:{kind:'none'}, applyStatuses:[] };
    rolled.targets.push(recipient);
  }
  // A caster can be immune to their own area while still controlling it.
  // Keep the original immunity / SR result visible without skipping the grant.
  if (recipient.skipped) {
    recipient.skipped = false;
    recipient.check.label = (recipient.check.label || '未受法术影响') + ' · 仅获得续用状态';
  }
  (recipient.applyStatuses ||= []).push(grants.length ? { ...effect, grantedByTargets:grants } : effect);
}

function ensureCastStatuses(state, profile, data, ruleset) {
  const world = state.preferences.worldV2;
  const definitions = data.reactionWindow ? [...(world.statusDefinitions || [])] : (world.statusDefinitions ||= []);
  for (const { statusId } of data.targets.flatMap(t => t.applyStatuses || [])) {
    const existing = definitions.find(def => def.id === statusId);
    const generated = profile.definition?.id === statusId ? profile.definition : profile.definitions?.get(statusId);
    const definition = generated || (profile.repeatDefinition?.id === statusId && profile.repeatDefinition) || ruleset.combat?.castStatuses?.find(def => def.id === statusId) || (profile.ongoing?.definition?.id === statusId && profile.ongoing.definition)
      || (profile.marker?.id === statusId && profile.marker) || ruleset.statuses?.definitions?.find(def => def.id === statusId);
    if (existing) {
      if (generated) {
        const normalized = normalizeStatusDefinition(generated);
        if (JSON.stringify(existing.changes) !== JSON.stringify(normalized.changes) || existing.name !== normalized.name
          || existing.maxStacks !== 1 || Object.keys(existing.capabilities || {}).length) {
          fail('card_status_conflict', '限时状态已被修改，请核对状态定义或重新命名卡片');
        }
      }
      continue;
    }
    if (definitions.length >= MAX_DEFINITIONS) fail('status_limit', '世界内状态定义过多，无法创建新的效果');
    if (!definition) fail('spell_status_missing', '无法应用法术状态');
    definitions.push(normalizeStatusDefinition(definition));
  }
  if (data.reactionWindow) {
    const added = definitions.slice(world.statusDefinitions?.length || 0);
    if (added.length) data.pendingCastStatuses = added;
  } else if (state.preferences.entitySystem) state.preferences.entitySystem.statusDefinitions = structuredClone(definitions);
}

export function applySpellCastToState(state, payload, context) {
  return applyCast(state, payload, context, false);
}

export function applyAbilityCastToState(state, payload, context) {
  if (payload.action === 'undo') return undoCast(state, payload, context, true);
  if (payload.action !== 'resolve') fail('invalid_ability_action', '请指定主动卡操作');
  return applyCast(state, payload, context, true);
}

function appendCast(state,resolution,sender,context,now) {
  const chat = state.preferences.chatSystem ||= { schemaVersion: 1, messages: [] };
  chat.messages ||= [];
  chat.messages.push({ id: context.randomId?.() || globalThis.crypto.randomUUID(), type: 'combat',
    sceneId: resolution.sceneId, channel: 'scene',
    text: formatActionSummaryText(resolution), createdAt: now, sender, data: resolution });
  retainChat(chat.messages);
}

// A pending ground cast is a request, never a paid or rolled outcome.
// Approval and the last automatic reaction both enter here via the normal
// action resolver. Reconstruct from the stored request rather than GM input.
export function resolveGroundRequest(state, pending, context) {
  const {source,groundAvoidIds,reaction} = context;
  const existing=state.preferences.chatSystem?.messages?.find(m=>m.data?.resolutionId===pending.resolutionId);
  if (!existing?.data.groundIntent || existing.data.status!=='pending' || pending.status!=='pending')
    fail('resolution_already_finalized','施法申请已处理或已过期。');
  const auto=reaction && existing.data.mode==='auto' && pending.reactionWindow?.closed;
  if (!auto && !['gm','offline'].includes(source?.role)) fail('action_resolve_gm_only','请由 GM 处理施法申请。');
  const {request,stamp,role}=existing.data.groundIntent;
  if (request.resolutionId!==pending.resolutionId || request.casterTokenId!==pending.caster?.tokenId
      || request.spellId!==pending.action.id || request.sceneId!==pending.sceneId)
    fail('spell_ground_stale','施法申请绑定已变化。');
  const review={...context,source:{role:'gm',authoritativeAction:true},spellSender:existing.sender};
  const planned=planCast(state,request,review,false,true);
  if (!stamp || !planned.groundPlan || planned.stamp!==stamp || planned.code)
    fail('spell_ground_stale','场景、施法者或资源已变化。请驳回后重新瞄准。');
  if (role==='player' && planned.preview.ground.kind!=='pit' && groundAvoidIds?.length)
    fail('invalid_spell_ground','当前施法不接受避险指定。');
  const adjusted=groundAvoidIds===undefined ? request : {...request,groundAvoidIds};
  return applyCast(state,adjusted,review,false,pending,adjusted===request?planned:null);
}

function applyCast(state, payload, context, ability, pending=null, checked=null) {
  const { world, scene } = spellScene(state, payload);
  const { resolutionId, casterTokenId, spellId } = payload;
  const { source, ruleset, now = new Date().toISOString() } = context;
  if (source?.role === 'player') {
    if (context.authorizedSpellCaster !== casterTokenId || !(context.spellVisibleTokenIds instanceof Set)
      || !context.spellVisibleTokenIds.has(casterTokenId)) fail('action_caster_forbidden', '无法使用该施法者');
    const combat = state.preferences.combatSystem?.combat;
    if (combat?.state === 'active' && combat.combatants[combat.turnIndex]?.tokenId !== casterTokenId)
      fail('combat_turn_locked', '当前不是施法者的回合');
  } else if (!['gm', 'offline'].includes(source?.role)) fail('permission_denied', '无法施放法术');
  if (typeof resolutionId !== 'string' || !resolutionId || resolutionId !== resolutionId.trim() || resolutionId.length > 160)
    fail('invalid_resolution_id', '请指定本次结算 ID');
  if (!pending && (state.preferences.chatSystem?.messages?.some(m => m.data?.resolutionId === resolutionId)
      || world.resolutionBook?.some(r=>r.id===resolutionId)))
    fail('duplicate_resolution', '本次法术已经提交');
  const { preview, profile, code, pipeline, groundPlan, stamp } = checked||planCast(state, payload, context, ability, true);
  if (code) fail(code, preview.errors[0]);
  if (preview.ground && (!groundPlan || !pending && (!preview.ground.guard || payload.groundGuard!==preview.ground.guard)))
    fail('spell_ground_stale','请核对最新的施法范围、资源与落点。');
  const { action, resource, targetIds, gmNotes } = preview;
  const castingInfo = ability ? { actionId: payload.actionId, ...(profile.calculation && {calculation:profile.calculation}), ...(preview.effectChoice && {effectChoice:preview.effectChoice}) } : { ...preview.selection,
    ...(preview.focusedTargetId && {focusedTargetId:preview.focusedTargetId,focusedDc:preview.focusedDc}),
    ...(preview.excludedTargetIds?.length && {excludedTargetIds:preview.excludedTargetIds}), spellLevel: preview.spellLevel, slotLevel: preview.slotLevel, effectiveLevel: preview.effectiveLevel, sourceName: preview.sourceName,
    ...(preview.components && {components:preview.components}),
    dc: preview.dc, casterLevel: preview.casterLevel, ...(preview.effectChoice && {effectChoice:preview.effectChoice}), ...(preview.volley && { volley:preview.volley }), ...(preview.meteors && {meteors:preview.meteors}) };
  const sender = context.spellSender || { id: context.userId || 'offline', role: source.role === 'player' ? 'player' : 'gm',
    name: source.label || pipeline.casterActor.name || '施法者' };
  const ground=groundPlan && groundRecord(preview.ground);
  const mode=pending?.mode || (world.settings?.combatResolutionMode==='gm-review' || preview.ground?.requiresApproval || profile.reviewOpening ? 'gm-review' : 'auto');
  const turnOptions={...context,force:payload.forceTurnAction===true,turnKind:preview.turnKind};
  if (ground && !pending && (mode==='gm-review' || world.settings?.reactionCards?.length)) {
    const t=pipeline.casterToken;
    const request=buildActionResolutionData({action,targets:[],caster:{tokenId:t.id,actorId:t.actorId,
      actorLink:t.actorLink!==false,name:t.name||pipeline.casterActor.name}}, {resolutionId,mode,status:'pending'});
    Object.assign(request,{...castingInfo,sceneId:scene.id,quickSpell:true,automation:profile.mode,gmNotes,ground});
    // Validate the action budget without reserving a turn or touching a slot.
    prepareReactions(structuredClone(state),request,turnOptions);
    if(mode==='gm-review'||request.reactionWindow){
      delete request.turnAction;
      request.groundIntent=pendingGround(payload,stamp,source);
      const next=structuredClone(state);
      appendCast(next,request,sender,context,now);
      return {state:next,resolution:request,summary:null,result:{action:'scene.spell.cast',sceneId:scene.id,resolutionId,
        status:'pending',casterTokenId,spellId,targetIds:[],resourceConsumed:null}};
    }
  }
  const paid = consumeCasterResourceInState(state, { casterTokenId, action, ruleset, casting: preview.selection });
  if (profile.repeatUse) paid.resourceConsumed = spendRepeat(paid.state, casterTokenId, profile.repeatUse, targetIds, ruleset);
  const flag = ability ? 'activeCard' : 'quickSpell';
  if (resource && (profile.repeatUse ? paid.resourceConsumed?.amount
    : paid.resourceConsumed?.beforeCurrent - paid.resourceConsumed?.afterCurrent) !== resource.amount)
    fail(ability ? 'resource_conflict' : 'spell_slot_conflict', '资源已变化，请重新预览');
  const rolled = pending?.reactionWindow?.countered
    ? {action,targets:[],caster:pending.caster}
    : ability ? executeActionPipeline(pipeline) : rollSpell(pipeline, profile);
  if (pipeline.resolvedTargets.areaTerrain) rolled.terrain = pipeline.resolvedTargets.areaTerrain;
  spendAttackCharges(paid, casterTokenId, pipeline.context.protectionLedger, ruleset);
  const { resourceConsumed } = paid;
  if (resourceConsumed) resourceConsumed[flag] = true;
  if (ability) ruleset.combat?.finishAbility?.(rolled, profile, pipeline, context);
  if (ability && profile.pool && profile.definition) {
    for (const target of rolled.targets) for (const op of target.applyStatuses) {
      if (op.statusId === profile.definition.id) op.pool = { kind:'temp', initial:profile.pool.amount, remaining:profile.pool.amount };
    }
  }
  if (profile.releaseFrom) {
    const token=profile.releaseFrom;
    rolled.targets.push({targetId:token.id,tokenId:token.id,actorId:token.actorId,actorLink:token.actorLink,
      targetName:token.name,check:{kind:'none'},applyStatuses:[],removeStatuses:[{
        statusId:profile.repeatUse.anchor.statusId,trigger:'always',fromResolution:profile.repeatUse.repeatOf,
      }]});
  }
  if (profile.grantCaster || profile.drain || profile.repeatGrant) routeCasterGrant(rolled, profile, pipeline);
  const data = buildActionResolutionData(rolled, {
    resolutionId, mode, status: pending || mode === 'auto' ? 'applied' : 'pending',
  });
  Object.assign(data, { ...castingInfo, ...(profile.repeatUse && { parentCast:payload.repeatOf }), sceneId: scene.id, [flag]: true, gmNotes, automation: profile.mode, resourceConsumed });
  if (ground) {
    data.ground=ground;
    data.caster.actorLink=pipeline.casterToken.actorLink!==false;
    if (pending?.reactionWindow) data.reactionWindow=structuredClone(pending.reactionWindow);
    const cost=spendTurnAction(paid.state,casterTokenId,preview.turnKind||'standard',turnOptions);
    if(cost)data.turnAction=cost;
  } else prepareReactions(paid.state,data,turnOptions);
  ensureCastStatuses(paid.state, profile, data, ruleset);
  if (!ability && source.role === 'gm' && Number.isSafeInteger(payload.previewRevision) && typeof payload.spellPreviewId === 'string'
      && /^[0-9a-f]{32}$/.test(payload.spellPreviewId)) {
    data.previewRevision = payload.previewRevision;
    data.spellPreviewId = payload.spellPreviewId;
  }
  const applied = data.status !== 'pending'
    ? applyActionResolutionToState(paid.state, data, { now, ruleset, mapPackage: context.mapPackage,
      source: { ...source, authoritativeAction: true }, resolvedBy: context.resolvedBy||sender,
      ...(ground && {groundPlan,rng:context.rng}) })
    : { state: paid.state, resolution: data, summary: null };
  if (pending) return applied;
  const { resolution, summary } = applied;
  appendCast(applied.state,resolution,sender,context,now);
  return { ...applied, result: { action: ability ? 'scene.ability' : 'scene.spell.cast', sceneId: scene.id, resolutionId, status: resolution.status,
    ...(profile.powerCheck && { powerCheck: resolution.targets[0]?.check }),
    casterTokenId, ...(!ability && { spellId }), targetIds, resourceConsumed, gmNotes, automation: profile.mode, summary, ...castingInfo } };
}

export function undoSpellCast(state, payload, context) {
  return undoCast(state, payload, context, false);
}

function undoCast(state, payload, context, ability) {
  const { scene } = spellScene(state, payload);
  if (!['gm', 'offline'].includes(context.source?.role)) fail('action_undo_gm_only', '仅 GM 可撤回法术');
  const { resolutionId } = payload;
  const previous = state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === resolutionId)?.data;
  if (!previous?.[ability ? 'activeCard' : 'quickSpell'] || previous.sceneId !== scene.id) fail('resolution_not_found', '找不到当前场景的动作战报');
  // The common undo guard also covers GM chat and direct action.undo requests.
  const reverted = revertActionResolutionInState(state, previous, {
    now: context.now, ruleset: context.ruleset, mapPackage:context.mapPackage, revertedBy: context.source, refundResources: payload.refundResources !== false,
  });
  const message = reverted.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === resolutionId);
  message.data = reverted.resolution;
  message.text = formatActionSummaryText(message.data);
  return { ...reverted, result: { action: ability ? 'scene.ability' : 'scene.spell.undo', sceneId: scene.id, resolutionId,
    status: 'reverted', [ability ? 'actionId' : 'spellId']: previous.action.id, summary: reverted.summary } };
}
