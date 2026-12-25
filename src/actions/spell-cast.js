import { armamentOptions } from '../rulesets/pf1e/weapon-spells.js';
import { isWeaponAction } from './weapon-attack.js';
import { meteorAreas, meteorCentres, rollMeteors } from './spell-areas.js';
import { hasFeat } from '../rulesets/pf1e/gear.js';
import { resolveJudgment } from '../rulesets/pf1e/spell-judgment.js';
import { applySpellThresholds, selectByHitDice, selectNearest, spellDamageAgainst, spellRestriction } from '../rulesets/pf1e/spell-thresholds.js';
import { planRepeat, repeatRequest, originalCast } from '../rulesets/pf1e/spell-repeat.js';
import { sizeConflict } from '../rulesets/pf1e/size.js';
import { stableHash } from '../status/stable-hash.js';
import { vitality, reverseVitality } from '../rulesets/pf1e/vitality.js';
import { applySpellHarm, injuryRestriction } from '../rulesets/pf1e/harm-resolution.js';
import { creatureKind, qualifiesForSmite, alignmentOf } from '../rulesets/pf1e/creatures.js';
import { absorbFrom, availablePools } from '../rulesets/pf1e/wards.js';
import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';
import { castingRequirements } from '../rulesets/pf1e/components.js';
import { prepareReaction, attachReaction } from '../rulesets/pf1e/reactions.js';
import { planAid } from '../rulesets/pf1e/aid.js';
import { rollPowerCheck } from '../rulesets/pf1e/power-checks.js';
import { rollDice } from '../dice/evaluator.js';
import { convertEnergy, metamagicLabel, rollEffectDice, applyMetamagicRiders, concussed } from '../rulesets/pf1e/metamagic.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { resolveAreaGeometry } from '../scene/area-resolution.js';
import { MAX_DEFINITIONS, normalizeStatusDefinition, resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveCasting, spellLevelFor } from '../rulesets/pf1e/casting.js';
import { pf1eSpellProfile, spellDurationLabel, isSupportedSpell, spellAutomation } from '../rulesets/pf1e/spells.js';
import { normalizeActionDefinition } from './model.js';
import { executeActionPipeline } from './pipeline.js';
import { isAlly, isTargetInActionRange, resolveActionTargets } from './targeting.js';
import {
  applyActionResolutionToState, buildActionResolutionData, consumeCasterResourceInState, spendAttackCharges, spendRepeat,
  formatActionSummaryText, inspectActionResourceCost, revertActionResolutionInState,
} from './resolution.js';

export { isSupportedSpell, spellAutomation };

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
function planCast(state, payload, context, ability = false) {
  const { world, scene } = spellScene(state, payload);
  const { mapPackage: map, ruleset, source } = context;
  if ((!ability && ruleset?.id !== 'pf1e') || world.ruleset?.id && world.ruleset.id !== ruleset?.id)
    fail('spell_ruleset', '当前规则不支持此动作');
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
  let profile, selection, blocked, choices, caster, level, slotLevel, effectiveLevel, slotOptions, repeat;
  if (ability) {
    const resolve = ruleset?.actor?.ruleCards?.pack?.active.resolveAbility;
    if (payload.repeatOf !== undefined) fail('invalid_spell_repeat','自定义技能不使用法术续用次数');
    if (!resolve) fail('rule_cards_unavailable', '当前规则集没有启用主动卡');
    profile = resolve(casterActor, payload.actionId, deriveCaster, payload.effectChoice, payload.powerValues);
  } else {
    const learned = casterActor?.system?.actions?.find(a => a.id === payload.spellId && a.category === 'spell');
    if (!learned) fail('spell_not_learned', '施法者未学习该法术');
    if (!isSupportedSpell(learned, ruleset)) fail('spell_unsupported', '当前法术尚未配置结算规则');
    ({ source: caster, level, slotLevel, effectiveLevel, slotOptions, selection, blocked, choices } = resolveCasting(deriveCaster().spellcasting, repeatRequest(casterActor,payload)));
    const original = originalCast(casterActor,payload);
    profile = pf1eSpellProfile(learned.id, caster, { spellLevel: effectiveLevel, baseLevel:level, energyType: payload.energyType,
      effectChoice:original?.shape ?? payload.effectChoice, metamagic: selection.metamagic, originalCast:original });
    if (original?.shape && profile) profile.effectOptions = profile.effectOptions.filter(opt=>opt.id===original.shape);
    if (!profile) fail('spell_unsupported', '当前法术尚未配置结算规则');
  }
  if (!ability) {
    if (profile.knife) {
      const {combat,abilities}=deriveCaster();
      profile.action.check.bonusFormula=(combat.bab+Math.max(abilities.int.mod,abilities.cha.mod))+'+0';
    }
    if (slotLevel !== effectiveLevel) profile.action.cost = { type:'spellSlot', spellLevel:slotLevel, amount:1 };
    repeat = planRepeat(profile, { payload, selection, slotLevel, source:caster, actor:casterActor,
      combat:state.preferences.combatSystem?.combat });
    if (profile.repeatUse) {
      blocked = false;
      choices = [];
      selection = { ...selection,repeatOf:payload.repeatOf };
      delete selection.preparedSlotId;
      delete selection.poolId;
    }
  }
  const components=!ability && !profile.repeatUse && castingRequirements(payload.spellId,caster,casterActor,profile);
  if (selection?.metamagic) profile.gmNotes = [...profile.gmNotes, metamagicLabel(selection.metamagic) + '。请按职业核实施法时间。'];
  if (selection?.replacedSpellId) profile.gmNotes = [...profile.gmNotes,'已选择自发转换，消耗「'+ choices.find(s=>s.id===selection.preparedSlotId).exchangeName +'」的准备位。'];
  if (selection?.prepareOnCast) profile.gmNotes = [...profile.gmNotes, '占用高环空位，须已满足补准备的时间与环境条件。'];
  if (profile.smite) {
    const id = profile.definition.id;
    profile.definition.id = 'card-effect-' + stableHash([id,scene.id,casterToken.id,casterActor.id]);
    profile.definition.name += ' · ' + casterActor.name;
    profile.action.effects.applyStatuses.find(op => op.statusId === id).statusId = profile.definition.id;
  }
  if (profile.weaponBuff && !profile.weaponBuff.all) {
    const holder=profile.action.targeting.mode==='self'?casterToken:scene.tokens.find(t=>t.id===payload.targetIds?.[0] && t.placement==='map' && !t.hidden &&
      t.audienceVisibility!=='vague' && (!player || t.actorId===casterToken.actorId &&
        (!context.spellVisibleTokenIds || context.spellVisibleTokenIds.has(t.id))));
    const actions=holder && resolveTokenActor(world,holder.id,{ruleset})?.actor?.system?.actions;
    armamentOptions(profile,actions || [],payload.effectChoice,isWeaponAction);
    if (holder && !profile.effectOptions.length) profile.gmNotes.push('该持有者还没有匹配的武器动作，请先添加或改选持有者。');
  }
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
  const terrainEnabled = !player && payload.terrainEnabled === true && action.terrain.enabled;
  const actorsById = new Map(world.actors.map(a => [a.id, a]));
  const tokens = scene.tokens.filter(t => t.placement === 'map' && !t.hidden
    && t.audienceVisibility !== 'vague' && (!floorId || resolveTokenFloorId(t, map) === floorId)
    && (!player || !context.spellVisibleTokenIds || context.spellVisibleTokenIds.has(t.id)));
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
  const centres=meteorCentres(profile,payload,tokens,point,origin,map,action,issue);
  if (centres) point={x:centres[0].x,y:centres[0].y};
  const stage = resolveActionTargets({ action, casterToken, casterActor, actorsById, scene: { ...scene, tokens },
    origin, targetPoint: point, headingDeg: payload.headingDeg, explicitTargetIds: ids, mapPackage: map });
  let area = stage.areaSnapshot;
  if (payload.areaId) {
    const saved = !player && scene.attackAreas?.find(a => a.id === payload.areaId);
    if (!saved || !area || profile.centered) issue('invalid_spell_area', '所选法术或范围无法使用该模板');
    else {
      area = resolveAreaGeometry(scene, map, saved, floorId);
      if (area.sourceFloorId && floorId && area.sourceFloorId !== floorId) issue('invalid_spell_area', '模板与施法者不在同一楼层');
    }
  } else if (area && !profile.centered) {
    if (!point && (['circle', 'rect'].includes(mode) || payload.headingDeg == null)) issue('spell_aim_required', '请指定法术落点或方向');
    if (mode === 'rect' && point) area.origin = { x: point.x, y: point.y };
  }
  let targets = stage.targets;
  if (area) {
    if (!isTargetInActionRange({ origin, targetPoint: area.origin, rangeMeters: action.rangeMeters, mapPackage: map }).inRange)
      issue('target_out_of_range', '施法落点超过射程');
    area = { ...area, sourceFloorId: floorId || null, destructionEnabled: terrainEnabled };
    if (centres) profile.impacts=meteorAreas(centres,area);
    const polygons = profile.impacts?.map(m=>m.polygon) || [attackAreaToPolygon(area)];
    targets = tokens.filter(token => {
      if (!polygons.some(polygon=>pointInPolygon(token, polygon))) return false;
      if (profile.releaseFrom && (profile.releaseFrom.id===token.id || (profile.releaseFrom.actorLink!==false &&
          token.actorLink!==false && profile.releaseFrom.actorId===token.actorId))) return false;
      if (token.id === casterToken.id) return !profile.enemiesOnly && action.targeting.includeSelf;
      const ally = isAlly(casterActor, actorsById.get(token.actorId), casterToken, token);
      return profile.alliesOnly ? ally : profile.enemiesOnly ? !ally : !ally || action.targeting.includeAllies;
    });
    if (ids.length && !player) targets = targets.filter(t => ids.includes(t.id));
  }
  if (stage.outOfRangeTargetIds.length) issue('target_out_of_range', '目标超过法术射程');
  if (ids.some(id => !targets.some(t => t.id === id))) issue('invalid_spell_target', '目标不在可用范围内，请重新选择');
  const linked = new Set();
  targets = targets.filter(t => t.actorLink === false || !linked.has(t.actorId) && linked.add(t.actorId));
  if (profile.reaction) prepareReaction(profile,{actor:casterActor,caster:casterToken,target:targets[0],
    stats:deriveCaster(),combat:state.preferences.combatSystem?.combat,sceneId:scene.id,values:payload.powerValues,issue});
  if (payload.powerValues!==undefined && !profile.powerInputs) issue('invalid_ability_options','此动作不接受额外数值');
  if (profile.aid) targets=planAid(profile,action,{
    scene,caster:casterToken,actor:casterActor,stats:deriveCaster(),targets,issue,
    resolve:token=>resolveTokenActor(world,token.id,{ruleset}).actor,
    adjacent:(targetToken,rangeMeters)=>rangeMeters>0 && isTargetInActionRange({origin,targetPoint:targetToken,
      casterToken,targetToken,rangeMeters,mapPackage:map}).inRange,
  });
  const focused = profile.metamagic?.includes('focused');
  const selective = profile.metamagic?.includes('selective');
  const {focusedTargetId,excludedTargetIds} = payload;
  const eligibleTargetIds = targets.map(t=>t.id);
  const exclusionLimit = selective ? Math.min(64,Math.max(0,profile.abilityMod || 0)) : 0;
  if (excludedTargetIds !== undefined) {
    if (!selective || !area || !Array.isArray(excludedTargetIds) || excludedTargetIds.length > exclusionLimit ||
        excludedTargetIds.length !== new Set(excludedTargetIds).size || excludedTargetIds.some(id=>!eligibleTargetIds.includes(id))) {
      issue('spell_exclusions','请在法术范围内选择至多 ' + exclusionLimit + ' 个不同的甄选目标');
    } else targets = targets.filter(t=>!excludedTargetIds.includes(t.id));
  }
  if (profile.nearest && area) {
    targets = selectNearest(targets, t=>resolveTokenActor(world,t.id,{ruleset}).actor,area.origin,profile);
  }
  if (profile.hdBudget && area) {
    targets = selectByHitDice(targets, t => resolveTokenActor(world,t.id,{ruleset}).actor,area.origin,profile);
  }
  if (targets.length > 64) issue('spell_target_limit', '受影响目标超过 64 个');
  if (profile.chain && targets.slice(1).some(targetPoint =>
    !isTargetInActionRange({ origin: targets[0], targetPoint, rangeMeters: 9, mapPackage: map }).inRange))
    issue('spell_targets_apart', '次要目标距离首个目标不能超过 9 米');
  if (profile.spread && targets.some((origin, i) => targets.slice(i + 1).some(targetPoint =>
    !isTargetInActionRange({ origin, targetPoint, rangeMeters: profile.spread, mapPackage: map }).inRange))) {
    issue('spell_targets_apart', '任意两个目标的距离不能超过 ' + profile.spread + ' 米');
  }
  if (!targets.length && (ability || !terrainEnabled && !(area && !action.effects.damage.length && !action.effects.applyStatuses.length)))
    issue('spell_target_required', '请选择有效目标');
  const targetIds = targets.map(t => t.id);
  if (focused ? !targetIds.includes(focusedTargetId) : focusedTargetId !== undefined) {
    issue('spell_focus','集中法术需要选择一个未排除、受本次法术影响的目标');
  }
  if (centres?.some(c=>c.tokenId && !targetIds.includes(c.tokenId))) issue('invalid_spell_target','不能直击已排除的目标');
  const noSaveFor = profile.detonate ? new Set([casterToken.id]) : area && profile.readRadius ? new Set(targets.filter(t=>
    Math.hypot(t.x-area.origin.x,t.y-area.origin.y)*map.metersPerUnit<=profile.readRadius).map(t=>t.id)) : null;
  const volley = distributeVolley(profile, payload, targetIds, issue);
  if (profile.repeatUse?.used && targetIds.some(id => profile.repeatUse.used.includes(id)))
    issue('spell_repeat_target','这次法术不能重复选择同一目标');
  if (profile.repeat?.anchor && profile.repeatGrant && targets[0] && profile.definition) {
    profile.repeatGrant.pool.anchor={tokenId:targets[0].id,actorId:targets[0].actorId,statusId:profile.definition.id};
  }
  if (profile.repeatGrant?.pool.unique) profile.repeatGrant.pool.used = targetIds;
  if (profile.spiritual) {
    if (profile.repeatGrant) profile.repeatGrant.pool.priorTarget = targetIds[0];
    if (profile.repeatUse?.priorTarget && profile.repeatUse.priorTarget===targetIds[0]) {
      profile.iterations = Math.min(4,Math.max(1,Math.ceil(deriveCaster().combat.bab / 5)));
      profile.gmNotes.push('继续攻击同一目标，共 ' + profile.iterations + ' 次。');
    }
  }
  if (profile.polarity) {
    const directions = targets.map(token => {
      const kind = vitality(resolveTokenActor(world,token.id,{ruleset}).actor);
      return { id:token.id, effect: kind === 'construct' ? '无效' : kind === profile.polarity ? '治疗' :
        action.targeting.mode === 'multi' ? '意志减半' : '接触攻击，意志减半' };
    });
    if (directions.length) profile.gmNotes.push(directions.map(({effect},i) => (targets[i].name || '目标' + (i+1)) + ' · ' + effect).join('，'));
  }
  if (profile.smite && targets.length) {
    const target = resolveTokenActor(world,targets[0].id,{ruleset}).actor;
    const { alignment, attack, level } = profile.smite;
    const { wasted, special, verify } = qualifiesForSmite(target,alignment);
    if (casterToken.id === targets[0].id) issue('invalid_smite_target','制裁需要指定另一名目标');
    if (wasted) {
      profile.wasted = true;
      profile.gmNotes.push('阵营不符，确认后消耗次数且不会产生效果。');
    } else {
      if (verify) profile.gmNotes.push('请确认目标阵营、类型与亚种。未登记的特殊首击条件需由 GM 裁定。');
      profile.gmNotes.push(`对该目标命中和偏斜 AC +${attack}，伤害 +${level}` + (special ? `，首次命中额外 +${level}。` : '。'));
      profile.mark = { kind:'smite', sceneId:scene.id, casterId:casterToken.id, actorId:casterActor.id, attack, level,
        initial:Number(special), remaining:Number(special) };
    }
  }
  if (profile.selfRounds && targetIds.includes(casterToken.id)) {
    profile.gmNotes.push('转变者 · 仅施法者自身额外延长 ' + profile.selfRounds + ' 轮。');
  }
  const preview = { action, area, resource, errors, targetIds, terrainEnabled,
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
  // A globe stays at its cast position when the token moves. Never disclose
  // hidden marker locations in a client preview or require a target to own it.
  function wardsOnFloor() {
    const areas = [];
    for (const token of scene.tokens) {
      const base = actorsById.get(token.actorId);
      if (!base) continue;
      const actor = token.actorLink === false ? resolveTokenActor(world, token.id, { ruleset })?.actor : base;
      for (const fx of actor?.effects || []) {
        const at = fx.source?.ward;
        if (!at || fx.enabled === false || fx.duration?.remaining === 0 || at.sceneId !== scene.id || (at.floorId ?? null) !== (floorId ?? null)) continue;
        const level = fx.definitionId === 'pf1e-spell-globe-of-invulnerability' ? 4
          : fx.definitionId === 'pf1e-spell-globe-of-invulnerability-lesser' ? 3 : 0;
        if (level) areas.push({ ...at, level });
      }
    }
    return areas;
  }
  let wards;
  return { preview, code, profile, pipeline: {
    ward: profile.ward ? { x: origin.x, y: origin.y, sceneId: scene.id, floorId: floorId ?? null } : null,
    defenseFor: token => {
      const actor = resolveTokenActor(world, token.id, { ruleset })?.actor;
      if (!actor) return {};
      const { statuses } = resolveStatuses({
        schemaVersion: 4, actors: [actor], tokens: [token], statusDefinitions: world.statusDefinitions || [],
      }, { actor, token, ruleset });
      const live = statuses.filter(s => s.enabled !== false);
      const active = new Set(live.flatMap(s => [s.definitionId, s.source?.actionId]).filter(Boolean));
      const blocked = profile.effectiveLevel <= 4 && (wards ||= wardsOnFloor()).some(w =>
        profile.effectiveLevel <= w.level && Math.hypot(w.x - token.x, w.y - token.y) * map.metersPerUnit <= 3);
      const { defense, health, abilities, combat } = ruleset.actor.derive(actor, { effects: statuses });
      const armored = profile.silverDarts && defense.calculations.ac.sources.some(s =>
        s.applied && ['armor','naturalArmor'].includes(s.bonusType) && s.value >= 4);
      const bitter = hasFeat(actor,'苦涩经历') && (!ability || action.id.startsWith('pf1e-power-')) &&
        isAlly(casterActor,actor,casterToken,token);
      return { ...defense, bitter, cmd:combat.cmd, live, active, blocked, health, armored, vitality:vitality(actor), abilities, creatureKind:creatureKind(actor), con: abilities.con.score,
        size:actor.system?.identity?.size, hd: actor.system?.identity?.level, alignment:alignmentOf(actor), subtypes:actor.system?.identity?.subtypes || '', race:actor.system?.identity?.race || '' };
    },
    action, casterToken, casterActor, actorsById, scene, mapPackage: map, ruleset, terrainEnabled, rng: context.rng,
    statusDefinitions: world.statusDefinitions || [], situationalModifiers: ability ? null : context.spellModifiers,
    context: { activeAbility: ability, ...(noSaveFor && {noSaveFor}), ...(focused && {focusedTargetId}), protectionLedger:new Map(), metamagic: profile.metamagic, ...(profile.chain && { chainPrimary: targetIds[0] }), fear: profile.fear, saveTags: profile.saveTags, lighting: scene.settings?.lighting },
    resolvedTargets: { ...stage, areaSnapshot: area, targets, targetIds }, sharedAreaDamage: Boolean(area || profile.chain || profile.sharedRoll),
  } };
}

// Resolve the same trusted profile as planCast. The saved starter action may carry
// an example caster level and even a different spell level from the current class.
export function describeLearnedSpell(item, casting) {
  const automation = spellAutomation(item.id);
  const choices = [];
  const ready = [];
  for (const source of casting?.sources || []) {
    const level = spellLevelFor(source, item.id);
    if (level == null) continue;
    const known = (source.type === 'spontaneous' ? source.knownSpellIds : source.spellbook)?.includes(item.id) || false;
    const entry = { sourceId: source.id, name: source.name, level, known, casterLevel: source.casterLevel };
    choices.push(entry);
    if (!known) continue;
    const cast = resolveCasting(casting, { spellId: item.id, castingSourceId: source.id });
    const profile = pf1eSpellProfile(item.id, cast.source, { spellLevel: cast.level });
    if (!profile) continue;
    const slot = (cast.pool || source).spellSlots?.find(s => s.level === level);
    const unprepared = cast.blocked;
    Object.assign(entry, { casterLevel: profile.casterLevel, dc: profile.dc, prepared: cast.choices.length, needsPreparation: unprepared,
      available: !unprepared && (!level || slot?.current > 0), slotOptions: cast.slotOptions,
      ...(profile.definition && { modifier: profile.definition.description + ' · ' + spellDurationLabel(profile) }),
      ...(profile.effectOptions && { effectOptions:profile.effectOptions }),
      ...(profile.energyOptions && { energyOptions: profile.energyOptions }),
      damage: profile.action.effects.damage.map(s => s.formula), rangeMeters: profile.action.rangeMeters });
    ready.push(profile.action);
  }
  let hint = casting?.migrationRequired ? '旧卡待分配施法来源' : !choices.length ? '已获得动作 · 无可用施法职业'
    : !ready.length ? '已获得动作 · 需登记到法术书或已知法术' : '按职业选择施法来源';
  if (ready.length === 1) {
    const option = choices.find(c => c.known);
    const state = !option.available && option.slotOptions.some(s => s.available) ? '本环不可用 · 可选其他环位' : option.needsPreparation ? '未准备' : !option.available ? '法术位已用尽'
      : option.prepared ? `已准备 ${option.prepared} 份` : '已登记';
    hint = `${option.name} · CL ${option.casterLevel} · ${option.level} 环 · ${state}`;
  }
  const option = ready.length === 1 && choices.find(c => c.known);
  const effect = option && (option.modifier || (option.energyOptions ? '施放时选择能量类型' : null));
  return { ...automation, choices, hint, ...(effect && { effect }), ...(ready.length === 1 ? { action: ready[0] } : {}) };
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

// Keep the requested order even if an earlier target later blocks the spell.
// An immune creature never passes its allocated shots to another creature.
function distributeVolley(profile, payload, ids, issue) {
  const { volley } = profile;
  const { projectiles, sharpDiscs } = payload;
  if (!volley) {
    if (projectiles !== undefined || sharpDiscs !== undefined) issue('invalid_volley', '此动作不支持分配弹数');
    return;
  }
  const { type, count } = volley;
  const counts = ids.map((_, i) => Math.floor(count / ids.length) + Number(i < count % ids.length));
  if (projectiles !== undefined) {
    if (!Array.isArray(projectiles) || projectiles.length !== ids.length || ids.length !== payload.targetIds?.length ||
        !ids.every((_, i) => Number.isInteger(projectiles[i]) && projectiles[i] > 0 && projectiles[i] <= count)) {
      issue('invalid_volley', '请按选中顺序为每个目标分配至少一发');
    } else {
      counts.splice(0, counts.length, ...projectiles);
      if (counts.reduce((n, x) => n + x, 0) !== count) issue('invalid_volley', '分配总数必须为 ' + count + ' 发');
    }
  }
  if (type === 'disc') volley.sharpDiscs = [];
  if (sharpDiscs !== undefined) {
    if (type !== 'disc' || !Array.isArray(sharpDiscs) || sharpDiscs.length > count || new Set(sharpDiscs).size !== sharpDiscs.length ||
        ![...sharpDiscs].every(n => Number.isInteger(n) && n >= 1 && n <= count)) issue('invalid_volley', '请按石盘的序号选择锐缘');
    else volley.sharpDiscs = [...sharpDiscs];
  }
  let offset = 0;
  volley.targets = ids.map((id,i) => {
    const first = offset + 1;
    offset += counts[i];
    return { id, count:counts[i], first };
  });
  return volley;
}

function rollVolley(pipeline, { volley }) {
  const { action, resolvedTargets } = pipeline;
  const rolls = resolvedTargets.targets.map(token => {
    const { count, first } = volley.targets.find(e => e.id === token.id);
    function fire(index) {
      const damage = action.effects.damage.map(seg => {
        if (volley.type === 'missile') return { ...seg, formula: count + 'd4+' + count };
        if (volley.sharpDiscs?.includes(index)) return { ...seg, damageType:seg.damageType.replace('钝击', '挥砍') };
        return seg;
      });
      return executeActionPipeline({ ...pipeline,
        action:{ ...action, effects:{ ...action.effects, damage } },
        resolvedTargets:{ ...resolvedTargets, targets:[token], targetIds:[token.id] } });
    }
    const result = fire(first);
    const target = result.targets[0];
    if (volley.type !== 'missile' && count > 1) {
      target.spellChecks = [target.check];
      for (let i = 1; i < count; i++) {
        const shot = fire(first + i).targets[0];
        target.spellChecks.push(shot.check);
        target.damageSegments.push(...shot.damageSegments);
      }
    }
    return result;
  });
  const result = rolls[0];
  result.targets = rolls.flatMap(r => r.targets);
  result.targeting.targetIds = resolvedTargets.targetIds;
  result.action = action;
  return result;
}

// SR is checked once per target, before any hits or saves. Multiple rays
// roll separately but share one cost and one reversible target delta.
export function rollSpell(pipeline, profile) {
  const original = pipeline.resolvedTargets;
  if (!profile.inside && ['whirlwind','orb'].includes(profile.against) && profile.repeatUse && original.targets.length) {
    const defenses=new Map(original.targets.map(t=>[t.id,pipeline.defenseFor(t)]));
    const rolls=[];
    for (const inside of [false,true]) {
      const targets=original.targets.filter(t=>!!defenses.get(t.id).live?.some(fx=>
        fx.definitionId===(profile.against==='orb'?'pf1e-orb':'pf1e-whirled') &&
        (fx.source?.followRoot || fx.source?.resolutionId)===profile.repeatUse.repeatOf)===inside);
      if (!targets.length) continue;
      const orb=profile.against==='orb';
      const action=inside && orb ? {...pipeline.action,check:{...pipeline.action.check,saveOutcome:'partial',partialMultiplier:1}}
        : inside ? {...pipeline.action, check:{kind:'none'},effects:{...pipeline.action.effects,
        damage:[{...pipeline.action.effects.damage[0],formula:'1d8'}]}} : pipeline.action;
      rolls.push(rollSpell({...pipeline, action, defenseFor:t=>defenses.get(t.id),
        resolvedTargets:{...original,targets,targetIds:targets.map(t=>t.id)}},
        {...profile,action,against:inside&&!orb?null:profile.against,inside:true,checkSr:!inside && profile.checkSr}));
    }
    const byId=new Map(rolls.flatMap(r=>r.targets.map(t=>[t.tokenId,t])));
    const result=rolls[0];
    result.action=pipeline.action;
    result.targets=original.targets.map(t=>byId.get(t.id));
    result.targeting.targetIds=original.targetIds;
    return result;
  }
  if (profile.against === 'forbid') profile.casterAlignment = alignmentOf(pipeline.casterActor);
  if (['searing','sunburst','sunbeam','wilting','freezing','radiance','rot','aligned','forbid','magic-stone','fire-wall'].includes(profile.against) && original.targets.length) {
    const defenses = new Map(original.targets.map(t => [t.id,pipeline.defenseFor(t)]));
    const groups = new Map();
    for (const token of original.targets) {
      const formula = spellDamageAgainst(profile, defenses.get(token.id));
      if (!groups.has(formula)) groups.set(formula, []);
      groups.get(formula).push(token);
    }
    const rolls = [];
    for (const [formula, targets] of groups) {
      const action = { ...pipeline.action, effects:{ ...pipeline.action.effects,
        damage:[{ ...pipeline.action.effects.damage[0],formula }] } };
      const rot = profile.against === 'rot' && defenses.get(targets[0].id).creatureKind === 'plant';
      rolls.push(rollSpell({ ...pipeline, action, defenseFor:t=>defenses.get(t.id),
        ...(rot && {context:{...pipeline.context,savePenalty:{value:-2,label:'腐朽爆炸 · 植物'}}}),
        terrainEnabled:pipeline.terrainEnabled && !rolls.length,
        resolvedTargets:{ ...original, targets, targetIds:targets.map(t=>t.id) } }, { ...profile, against:'resolved-' + profile.against }));
    }
    const byId = new Map(rolls.flatMap(g => g.targets.map(t => [t.tokenId,t])));
    const result = rolls[0];
    result.targets = original.targets.map(t => byId.get(t.id));
    result.targeting.targetIds = original.targetIds;
    result.action = pipeline.action;
    return result;
  }
  if (profile.polarity && original.targets.length) {
    // One spell can heal allies and attack undead in the same selection. The
    // two groups share the base roll but have independent SR/saves and HP.
    const snapshots = new Map(original.targets.map(token => [token.id,pipeline.defenseFor(token)]));
    const sharedVitality = [];
    const groups = [];
    for (const reversed of [false,true]) {
      const targets = original.targets.filter(token => (snapshots.get(token.id).vitality === 'negative') === reversed);
      if (!targets.length) continue;
      const spec = reversed ? reverseVitality(pipeline.action, profile) : { ...profile, polarity:null };
      const action = reversed ? normalizeActionDefinition(spec.action) : pipeline.action;
      groups.push(rollSpell({ ...pipeline, action, sharedAreaDamage:true, defenseFor:t => snapshots.get(t.id),
        resolvedTargets:{ ...original, targets, targetIds:targets.map(t => t.id) },
        context:{...pipeline.context,saveTags:spec.saveTags,sharedVitality} }, { ...spec, livingOnly:true }));
    }
    const result = groups[0];
    const byId = new Map(groups.flatMap(g => g.targets.map(t => [t.tokenId,t])));
    result.targets = original.targets.map(t => byId.get(t.id));
    result.targeting.targetIds = original.targetIds;
    if (groups.length > 1) result.action = pipeline.action;
    return result;
  }
  const defenses = new Map();
  const targets = original.targets.filter(token => {
    const defense = pipeline.defenseFor(token);
    const { sr, active, immunities, hd, blocked } = defense;
    const immune = blocked ? '法术无效结界'
      : profile.action.effects.applyStatuses?.some(op=>op.statusId === 'pf1e-stabilized') && !defense.health?.dying ? '未处于濒死状态'
      : profile.livingOnly && defense.vitality === 'construct' ? '构装体'
      : profile.requires === 'undead' && defense.creatureKind !== 'undead' ? '非不死生物'
      : profile.requires === 'negative' && defense.vitality !== 'negative' ? '非负能量亲和'
      : active?.has('pf1e-shield') && ['pf1e-magic-missile','chm-spell-魔法飞弹'].includes(profile.action.id) ? '护盾术'
      : profile.maxHd && hd > profile.maxHd ? '超过 ' + profile.maxHd + ' HD'
      : profile.skipIf && active?.has('pf1e-' + profile.skipIf) ? '已有此状态'
      : spellRestriction(profile, defense) || injuryRestriction(profile,defense) || profile.saveTags?.find(tag => immunities?.includes(tag));
    const entry = { ...defense, immune };
    defenses.set(token.id, entry);
    if (immune) return false;
    if (profile.checkSr && sr > 0 && token.id !== pipeline.casterToken.id) {
      const natural = rollDice('1d20', { rng: pipeline.rng }).total;
      const total = natural + profile.casterLevel + (profile.penetration || 0);
      const effectiveSr = Math.max(0,sr - (profile.srPenalty || 0));
      entry.srCheck = { natural, total, passed: total >= effectiveSr, ...(profile.srPenalty && { effectiveSr }), ...(profile.penetration && { penetration: profile.penetration }) };
      return entry.srCheck.passed;
    }
    return true;
  });
  pipeline = { ...pipeline, resolvedTargets: { ...original, targets } };
  const result = profile.impacts && targets.length ? rollMeteors(pipeline,profile.impacts)
    : profile.volley && targets.length ? rollVolley(pipeline, profile) : executeActionPipeline(pipeline);
  function secondary(target, check, effects = {}, context = {}) {
    const token = targets.find(item => item.id === target.tokenId);
    return executeActionPipeline({ ...pipeline, action: { ...pipeline.action, check, effects, terrain: null },
      resolvedTargets: { ...original, targets: [token], targetIds: [token.id] },
      context: { ...pipeline.context, ...context }, terrainEnabled: false }).targets[0];
  }
  for (const target of result.targets) {
    if (profile.iterations>1) {
      target.spellChecks=[target.check];
      for (let i=1;i<profile.iterations;i++) {
        const next=secondary(target,pipeline.action.check,pipeline.action.effects,{iterativePenalty:-5*i});
        target.spellChecks.push(next.check);
        target.damageSegments.push(...next.damageSegments);
      }
    }
    if (profile.extraSave && !target.check.saveSucceeded) {
      const extra = secondary(target, { kind: 'save', saveAbility: profile.extraSave, dc: profile.dc, saveOutcome: 'negates' },
        {}, { fear: profile.extraSave === 'will' });
      target.spellChecks = [target.check, extra.check];
      if (extra.check.saveSucceeded) target.applyStatuses.length = 0;
    }
    if ((profile.disintegrate || profile.afterAttack) && target.check.hit) {
      const undead = profile.injury?.chill && defenses.get(target.tokenId)?.creatureKind==='undead';
      const save = secondary(target, { kind: 'save', saveAbility: undead ? 'will' : profile.afterAttack || 'fort', dc: profile.dc,
        saveOutcome: profile.negate || profile.marker ? 'negates' : profile.afterAttack === 'will' ? 'half' : 'partial' }).check;
      target.spellChecks = [target.check, save];
      if (save.saveSucceeded && !profile.saveStatus) target.applyStatuses.length = 0;
      if (save.saveSucceeded && !profile.fullDamage && !profile.disintegrate && !profile.savedDice) {
        for (const seg of target.damageSegments) {
          seg.saveMultiplier = profile.negate ? 0 : .5;
          seg.amount = Math.floor(seg.amount * seg.saveMultiplier);
        }
      }
    }
    const savedDice = profile.disintegrate ? '5d6' : profile.savedDice;
    if (savedDice && (target.spellChecks?.at(-1) || target.check).saveSucceeded) {
      target.damageSegments = secondary(target, { kind: 'none' }, {
        damage: [{ ...pipeline.action.effects.damage[0], formula: savedDice }] }).damageSegments;
    }
    if (target.check.isCrit && profile.critRounds) {
      for (const op of target.applyStatuses) op.duration = { unit: 'rounds', value: profile.critRounds };
    }
  }
  const resolved = new Map(result.targets.map(entry => [entry.tokenId, entry]));
  result.targets = original.targets.map(token => {
    const defense = defenses.get(token.id);
    const { srCheck, resistances, active, immune, live } = defense;
    const target = resolved.get(token.id);
    if (!target) return { targetId: token.id, tokenId: token.id, actorId: token.actorId, targetName: token.name,
      actorLink: token.actorLink, check: { kind: 'none', ...(immune && { label: immune.startsWith('缺少') ? immune + ' · 跳过' : immune + '免疫' }) }, ...(immune && { immune }), srCheck, skipped: true };
    if (srCheck) target.srCheck = srCheck;
    const saved = (target.spellChecks?.at(-1) || target.check).saveSucceeded;
    if (profile.saveStatus && saved && (!profile.afterAttack || target.check.hit) && !(profile.saveStatus === 'fatigued' && active?.has('pf1e-fatigued'))) {
      const duration = profile.saveStatus === 'fatigued' ? target.applyStatuses[0]?.duration : { unit: 'rounds', value: 1 };
      target.applyStatuses = [{ statusId: 'pf1e-' + profile.saveStatus, trigger: 'always', stacks: 1, duration }];
    }
    if (profile.roundDice && !saved && target.applyStatuses.length) {
      const roll = rollEffectDice(profile.roundDice, pipeline.rng, profile.metamagic);
      target.applyStatuses[0].duration = { unit: 'rounds', value: roll.total * (profile.roundFactor || 1) * (profile.durationFactor || 1) };
    }
    if (profile.selfRounds && token.id === pipeline.casterToken?.id) {
      for (const op of target.applyStatuses) if (op.duration?.unit==='rounds') op.duration.value += profile.selfRounds;
    }
    if (defense.bitter && target.totalHealing > 0 && target.healing) {
      target.healing.label = (target.healing.label || '治疗') + ' · 苦涩经历 −1';
      target.healing.amount = --target.totalHealing;
    }
    if (profile.against) resolveJudgment(profile,defense,target,saved,pipeline.rng,secondary);
    applySpellThresholds(profile, defense, target, saved, pipeline.rng);
    if (profile.injury || profile.restore) applySpellHarm(profile,defense,target,saved,pipeline.rng);
    if (profile.poisonRider && (defense.immunities?.includes('毒素') ||
        ['construct','undead','plant','ooze'].includes(defense.creatureKind))) target.applyStatuses.length=0;
    if (profile.detonate && (token.id===pipeline.casterToken?.id ||
        Math.hypot(token.x-pipeline.casterToken.x,token.y-pipeline.casterToken.y)*pipeline.mapPackage.metersPerUnit>4.5)) {
      for (const seg of target.damageSegments) {
        seg.amount=Math.floor(seg.amount/2);
        seg.label+=' · 半伤';
      }
    }
    if (profile.repeatUse) {
      for (const op of target.applyStatuses) if (['pf1e-orb','pf1e-whirled'].includes(op.statusId))
        op.followRoot=profile.repeatUse.repeatOf;
    }
    const ongoing = profile.ongoing;
    if (ongoing && (ongoing.trigger === 'always' || (ongoing.trigger === 'hit' ? target.check.hit
      : !saved && (target.check.kind !== 'attack' || target.check.hit)))) {
      const ticks=profile.pulseDice ? rollEffectDice(profile.pulseDice,pipeline.rng,profile.metamagic).total : ongoing.rounds;
      target.applyStatuses.push({ statusId: ongoing.definition.id, trigger: 'always', stacks: 1,
        ...(ticks ? { duration: { unit: 'rounds', value: ticks } } : { indefinite: true }),
        pulse: { cl: profile.scalingLevel, dc: profile.dc, ...(profile.effectChoice && {choice:profile.effectChoice}), casterId: pipeline.casterToken.id,
          ...(profile.metamagic?.length && {metamagic:profile.metamagic, baseLevel:profile.baseLevel}) } });
    }
    if (profile.clearNonlethal && target.totalHealing > 0) target.clearNonlethal = true;
    if (profile.extraStatus && (!saved || profile.halfDuration)) {
      const duration = profile.extraRounds ? rollEffectDice(profile.extraRounds, pipeline.rng, profile.metamagic).total : 1;
      target.applyStatuses.push({ statusId: 'pf1e-' + profile.extraStatus, trigger:'always', stacks: 1,
        duration: { unit:'rounds', value: Math.max(1, Math.floor(duration / (saved ? 2 : 1))) } });
    }
    if (profile.drain && target.check.hit) target.drainCap = Math.max(0,defense.health.current + defense.con);
    if (profile.pool && target.applyStatuses.length) {
      const { kind, amount, dice, energyType } = profile.pool;
      const roll = dice && rollEffectDice(dice + '+' + amount, pipeline.rng, profile.metamagic);
      const initial = Math.min(profile.pool.cap ?? Infinity, roll?.total ?? amount);
      target.applyStatuses[0].pool = { kind, initial, remaining: initial, ...(energyType && { energyType }),
        ...(roll && { dice, rolled: roll.total - amount }) };
    }
    if (profile.effectChoice || profile.weaponBuff) for (const op of target.applyStatuses) {
      op.effectChoice = profile.effectChoice || 'all';
      if (profile.weaponBuff) op.effectDc=profile.dc;
      op.effectLevel = profile.scalingLevel;
    }
    if (pipeline.ward) for (const op of target.applyStatuses) op.ward = pipeline.ward;
    target.removeStatuses = target.removeStatuses.filter(op => live?.some(s => s.definitionId === op.statusId));
    if (profile.action.id === 'pf1e-spell-remove-blindness-deafness') target.removeStatuses.length = Math.min(1, target.removeStatuses.length);
    const sizeChange = sizeConflict(profile.action.id,live || [],target.applyStatuses[0]?.statusId);
    if (sizeChange?.replace && target.applyStatuses.length) {
      target.removeStatuses.push({statusId:sizeChange.replace,trigger:'always'});
    } else if (sizeChange && target.applyStatuses.length) {
      target.applyStatuses.length = 0;
      if (sizeChange.cancel) target.removeStatuses.push({statusId:sizeChange.cancel,trigger:'always'});
      else target.check.label = '已有体型变化，同类法术不叠加';
    }
    const opposite = profile.counters && live?.find(s => s.source?.actionId === 'pf1e-spell-' + profile.counters);
    if (opposite && target.applyStatuses.length) {
      target.applyStatuses.length = 0;
      target.removeStatuses.push({ statusId: opposite.definitionId, trigger: 'always' });
    }
    // A successfully opposed effect consumes this cast for the affected
    // target only. Saving throws and SR have already filtered failed effects.
    if (target.applyStatuses.length && profile.opposite && active?.has(profile.opposite) &&
        (!profile.injury?.calcify || target.applyStatuses.some(op=>op.statusId==='pf1e-slow'))) {
      target.applyStatuses = profile.injury?.calcify ? target.applyStatuses.filter(op=>op.statusId!=='pf1e-slow') : [];
      target.removeStatuses.push({ statusId: profile.opposite, trigger: 'always' });
    }
    if (profile.foeStatus && token.id !== pipeline.casterToken.id &&
        !isAlly(pipeline.casterActor, pipeline.actorsById.get(token.actorId), pipeline.casterToken, token)) {
      for (const op of target.applyStatuses) op.statusId = profile.foeStatus;
    }
    const remaining = new Map();
    if (profile.metamagic?.includes('furious')) {
      const hit = target.damageSegments.find(seg=>seg.saveMultiplier !== 0 && (seg.amount > 0 || seg.rawTotal > 0));
      if (hit) {
        const extra = Math.floor(2 * profile.baseLevel * (hit.saveMultiplier ?? 1));
        hit.amount += extra;
        hit.label = (hit.label || hit.damageType) + ' · 暴怒 +' + extra;
      }
    }
    convertEnergy(target,profile.metamagic);
    if (profile.impacts) {
      for (const seg of target.damageSegments.filter(s=>s.damageType==='钝击')) {
        pipeline.ruleset.actions.mitigateWeaponDamage({action:profile.action,segments:[seg],
          check:{hit:true},defense,activeAbility:true,protectionLedger:remaining});
      }
    }
    if (profile.physical) {
      if (defense.armored) for (const seg of target.damageSegments) seg.amount = Math.floor(seg.amount / 2);
      // A stone discus is a separate physical hit. It gets its own DR allowance.
      for (const seg of target.damageSegments) pipeline.ruleset.actions.mitigateWeaponDamage({
        action: profile.action, segments: [seg], check: { hit: true }, defense, activeAbility: true, protectionLedger: remaining });
    }
    for (const seg of target.damageSegments) {
      if (profile.savedFloor) seg.amount = Math.min(seg.amount, Math.max(0,
        defense.health.current + defense.health.temp - profile.savedFloor));
      const key = energyType[seg.damageType];
      if (key && defense.energyImmune?.includes(key)) {
        const immune = profile.divineHalf ? Math.floor(seg.amount / 2) : seg.amount;
        seg.resisted = immune;
        seg.amount -= immune;
        continue;
      }
      if (key && defense.vulnerable?.includes(key)) seg.amount += Math.floor(seg.amount / (profile.divineHalf ? 4 : 2));
      const energy = profile.divineHalf ? Math.floor(seg.amount / 2) : seg.amount;
      const ward = key && availablePools(live, 'energy').find(fx => fx.source.pool.energyType === key);
      const absorbed = absorbFrom(ward, seg, energy, remaining);
      const left = 'resistance:'+key;
      const budget = profile.impacts && remaining.has(left) ? remaining.get(left) : resistances?.[key] || 0;
      const resisted = Math.min(budget, energy - absorbed);
      if (profile.impacts) remaining.set(left,budget-resisted);
      if (resisted) { seg.resisted = resisted; seg.amount -= resisted; }
    }
    target.totalDamage = target.damageSegments.reduce((total, seg) => total + seg.amount, 0);
    if (target.totalDamage<=0 && profile.action.effects.applyStatuses?.some(op=>op.statusId==='pf1e-spike-wound'))
      target.applyStatuses = target.applyStatuses.filter(op=>op.statusId!=='pf1e-spike-wound');
    applyMetamagicRiders({target,defense,profile,secondary,rng:pipeline.rng,casterId:pipeline.casterToken?.id});
    target.woundBreakdown = { B: 0, L: 0, A: 0 };
    for (const seg of target.damageSegments) target.woundBreakdown[seg.woundType || 'L'] += seg.amount;
    return target;
  });
  if (result.terrain.error) fail('spell_terrain_failed', result.terrain.error);
  return result;
}

const energyType = { 火焰: 'fire', 强酸: 'acid', 电击: 'electricity', 闪电: 'electricity', 寒冷: 'cold', 音波: 'sonic' };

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
  const definitions = world.statusDefinitions ||= [];
  for (const { statusId } of data.targets.flatMap(t => t.applyStatuses || [])) {
    const existing = definitions.find(def => def.id === statusId);
    const generated = profile.definition?.id === statusId ? profile.definition : profile.definitions?.get(statusId);
    const definition = generated || (profile.repeatDefinition?.id === statusId && profile.repeatDefinition) || (statusId === concussed.id && concussed) || (profile.ongoing?.definition?.id === statusId && profile.ongoing.definition)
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
  if (state.preferences.entitySystem) state.preferences.entitySystem.statusDefinitions = structuredClone(definitions);
}

export function applySpellCastToState(state, payload, context) {
  return applyCast(state, payload, context, false);
}

export function applyAbilityCastToState(state, payload, context) {
  if (payload.action === 'undo') return undoCast(state, payload, context, true);
  if (payload.action !== 'resolve') fail('invalid_ability_action', '请指定主动卡操作');
  return applyCast(state, payload, context, true);
}

function applyCast(state, payload, context, ability) {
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
  if (state.preferences.chatSystem?.messages?.some(m => m.data?.resolutionId === resolutionId))
    fail('duplicate_resolution', '本次法术已经提交');
  const { preview, profile, code, pipeline } = planCast(state, payload, context, ability);
  if (code) fail(code, preview.errors[0]);
  const { action, resource, targetIds, gmNotes } = preview;
  const paid = consumeCasterResourceInState(state, { casterTokenId, action, ruleset, casting: preview.selection });
  const castingInfo = ability ? { actionId: payload.actionId, ...(profile.calculation && {calculation:profile.calculation}), ...(preview.effectChoice && {effectChoice:preview.effectChoice}) } : { ...preview.selection,
    ...(preview.focusedTargetId && {focusedTargetId:preview.focusedTargetId,focusedDc:preview.focusedDc}),
    ...(preview.excludedTargetIds?.length && {excludedTargetIds:preview.excludedTargetIds}), spellLevel: preview.spellLevel, slotLevel: preview.slotLevel, effectiveLevel: preview.effectiveLevel, sourceName: preview.sourceName,
    ...(preview.components && {components:preview.components}),
    dc: preview.dc, casterLevel: preview.casterLevel, ...(preview.effectChoice && {effectChoice:preview.effectChoice}), ...(preview.volley && { volley:preview.volley }), ...(preview.meteors && {meteors:preview.meteors}) };
  if (profile.repeatUse) paid.resourceConsumed = spendRepeat(paid.state, casterTokenId, profile.repeatUse, targetIds, ruleset);
  const flag = ability ? 'activeCard' : 'quickSpell';
  if (resource && (profile.repeatUse ? paid.resourceConsumed?.amount
    : paid.resourceConsumed?.beforeCurrent - paid.resourceConsumed?.afterCurrent) !== resource.amount)
    fail(ability ? 'resource_conflict' : 'spell_slot_conflict', '资源已变化，请重新预览');
  const mode = world.settings?.combatResolutionMode === 'gm-review' ? 'gm-review' : 'auto';
  const rolled = ability ? executeActionPipeline(pipeline) : rollSpell(pipeline, profile);
  spendAttackCharges(paid, casterTokenId, pipeline.context.protectionLedger, ruleset);
  const { resourceConsumed } = paid;
  if (resourceConsumed) resourceConsumed[flag] = true;
  if (ability && profile.effectChoice) for (const t of rolled.targets) {
    for (const op of t.applyStatuses) {
      op.effectChoice=profile.effectChoice;
      if (profile.shapeLevel) op.effectLevel=profile.shapeLevel;
    }
    if (profile.shapeLevel && t.applyStatuses.length) {
      const replaced=sizeConflict(profile.action.id,pipeline.casterActor.effects,t.applyStatuses[0].statusId)?.replace;
      if (replaced) t.removeStatuses.push({statusId:replaced,trigger:'always'});
    }
  }
  if (ability && profile.powerCheck) for (const t of rolled.targets) {
    rollPowerCheck(t,profile.powerCheck,context.rng);
    if (profile.aidPool) for (const op of t.applyStatuses) op.pool=profile.aidPool;
  }
  if (ability && profile.reactionPool) attachReaction(rolled,profile,pipeline.casterToken);
  if (ability && profile.calculation) for (const t of rolled.targets) {
    t.check.label=[t.check.label,profile.calculation.summary].filter(Boolean).join(' · ');
  }
  if (ability && profile.smite) for (const target of rolled.targets) {
    if (profile.wasted) target.applyStatuses = [];
    else for (const op of target.applyStatuses) op.pool = profile.mark;
  }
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
    resolutionId, mode, status: mode === 'auto' ? 'applied' : 'pending',
  });
  ensureCastStatuses(paid.state, profile, data, ruleset);
  Object.assign(data, { ...castingInfo, ...(profile.repeatUse && { parentCast:payload.repeatOf }), sceneId: scene.id, [flag]: true, gmNotes, automation: profile.mode, resourceConsumed });
  if (!ability && source.role === 'gm' && Number.isSafeInteger(payload.previewRevision) && typeof payload.spellPreviewId === 'string'
      && /^[0-9a-f]{32}$/.test(payload.spellPreviewId)) {
    data.previewRevision = payload.previewRevision;
    data.spellPreviewId = payload.spellPreviewId;
  }
  const sender = context.spellSender || { id: context.userId || 'offline', role: source.role === 'player' ? 'player' : 'gm',
    name: source.label || pipeline.casterActor.name || '施法者' };
  const applied = mode === 'auto'
    ? applyActionResolutionToState(paid.state, data, { now, ruleset, mapPackage: context.mapPackage,
      source: { ...source, authoritativeAction: true }, resolvedBy: sender })
    : { state: paid.state, resolution: data, summary: null };
  const { resolution, summary } = applied;
  const chat = applied.state.preferences.chatSystem ||= { schemaVersion: 1, messages: [] };
  chat.messages ||= [];
  chat.messages.push({ id: context.randomId?.() || globalThis.crypto.randomUUID(), type: 'combat',
    sceneId: scene.id, channel: 'scene',
    text: formatActionSummaryText(resolution), createdAt: now, sender, data: resolution });
  if (chat.messages.length > 500) chat.messages.splice(0, chat.messages.length - 500);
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
  if (state.preferences.chatSystem.messages.some(m => m.data?.parentCast === resolutionId &&
    ['applied', 'pending'].includes(m.data.status)))
    fail('spell_has_followups', '请先撤销或驳回本次法术的后续战报');
  const reverted = revertActionResolutionInState(state, previous, {
    now: context.now, ruleset: context.ruleset, revertedBy: context.source, refundResources: payload.refundResources !== false,
  });
  const message = reverted.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === resolutionId);
  message.data = reverted.resolution;
  message.text = formatActionSummaryText(message.data);
  return { ...reverted, result: { action: ability ? 'scene.ability' : 'scene.spell.undo', sceneId: scene.id, resolutionId,
    status: 'reverted', [ability ? 'actionId' : 'spellId']: previous.action.id, summary: reverted.summary } };
}
