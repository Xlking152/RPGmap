import { armamentOptions } from './weapon-spells.js';
import { meteorAreas, meteorCentres, rollMeteors } from './spell-areas.js';
import { hasFeat } from './gear.js';
import { resolveJudgment } from './spell-judgment.js';
import { applySpellThresholds, selectByHitDice, selectNearest, spellDamageAgainst, spellRestriction } from './spell-thresholds.js';
import { planRepeat, repeatRequest, originalCast } from './spell-repeat.js';
import { sizeConflict } from './size.js';
import { stableHash } from '../../status/stable-hash.js';
import { vitality, reverseVitality } from './vitality.js';
import { applySpellHarm, injuryRestriction } from './harm-resolution.js';
import { creatureKind, qualifiesForSmite, alignmentOf } from './creatures.js';
import { absorbFrom, availablePools } from './wards.js';
import { castingRequirements } from './components.js';
import { prepareReaction, attachReaction } from './reactions.js';
import { planAid } from './aid.js';
import { rollPowerCheck } from './power-checks.js';
import { rollDice } from '../../dice/evaluator.js';
import { convertEnergy, metamagicLabel, rollEffectDice, applyMetamagicRiders, concussed } from './metamagic.js';
import { resolveCasting, spellLevelFor } from './casting.js';
import { pf1eSpellMetadata } from './spell-index.js';
import { pf1eSpellProfile, spellDurationLabel, isSupportedSpell, spellAutomation, spellDamageScale, spellReferenceId } from './spells.js';
import { normalizeActionDefinition } from '../../actions/model.js';
import { groundSpell, groundMetamagic } from './ground-spells.js';

export { rollGroundDamage } from './ground-spells.js';
export { isSupportedSpell, spellAutomation, meteorAreas as impactAreas, meteorCentres as impactCentres };
export const castStatuses = [concussed];

// Use only the public rule index and a neutral spell profile. A successful
// identification never reveals the caster's sheet, selected targets, GM
// adjudication notes, live DC or pre-rolled outcome.
export function recognizedSpellText(id, ruleset) {
  if (typeof id !== 'string' || !isSupportedSpell(id, ruleset)) return '';
  const ref = spellReferenceId(id);
  const info = pf1eSpellMetadata(ref);
  const profile = pf1eSpellProfile(id, {});
  const { effects, check, targeting } = profile.action;
  const scale = spellDamageScale(id);
  const damage = effects.damage[0];
  const preset = ruleset?.actions?.presets?.find(row => row.category === 'spell' && row.id === id);
  if (profile.volley?.type === 'missile' && damage) {
    return '力场飞弹自动命中，每枚造成 ' + damage.formula + ' 点伤害。随施法者等级增加，最多 5 枚。护盾术可免疫。';
  }
  if (profile.pool?.kind === 'images') {
    return '在施法者身边制造至多 ' + profile.pool.cap + ' 个镜像。需要攻击检定的单体攻击可能击中镜像。';
  }
  if (!scale && preset?.description) return preset.description;
  if (ref === 'chm-spell-解除魔法') return '可解除持续中的法术、暂时压制魔法物品或反制其他施法者的法术。';
  const area = info?.areaText || (targeting.mode === 'circle' && targeting.sizeMeters && '半径 ' + targeting.sizeMeters + ' 米');
  const effect = scale && damage
    ? (scale.divisor === 1 ? '每施法者等级' : '每 ' + scale.divisor + ' 个施法者等级') +
      '造成 1d' + scale.die + ' 点' + (damage.damageType || '') + '伤害，最高 ' + scale.cap + 'd' + scale.die
    : damage ? '造成' + (damage.damageType || '') + '伤害' : effects.healing && '恢复生命值';
  const save = { ref: '反射', fort: '强韧', will: '意志' }[check.saveAbility];
  const outcome = { half: '成功则伤害减半', negates: '成功则无效', partial: '成功则部分生效' }[check.saveOutcome];
  const defense = save ? save + '豁免' + (outcome || '') : check.kind === 'attack' ? '需要攻击检定' : '';
  const status = op => ruleset?.statuses?.definitions?.find(row => row.id === op.statusId)?.name;
  const applies = effects.applyStatuses.map(status).filter(Boolean).join('、');
  const removes = effects.removeStatuses.map(status).filter(Boolean).join('、');
  // These descriptions come from the public, typed modifiers. The marker
  // fallback is deliberately excluded because it can contain GM guidance.
  const modifiers = profile.definition?.changes?.length && profile.definition.description;
  const choices = profile.effectOptions || profile.energyOptions || [];
  const choiceText = choices.slice(0, 4).map(choice => choice.name).filter(Boolean).join('、');
  const partial = !info?.effectText && !effect && !applies && !removes && !modifiers;
  return [partial && info?.school, area || info?.targetText || info?.rangeText, info?.effectText, effect,
    defense || (info?.saveText && '豁免 ' + info.saveText), applies && '附加' + applies, removes && '解除' + removes,
    modifiers && '施法者等级 1 的示例为' + modifiers, choiceText && '可选' + choiceText + (choices.length > 4 ? '等' : ''),
    info?.duration && '持续时间 ' + info.duration, partial && '具体效果请核对规则书']
    .filter(Boolean).join(' · ');
}

export function turnActionKind(action, profile, caster) {
  if (profile?.turnKind) return profile.turnKind;
  const spell = action.category === 'spell';
  const time = (spell && pf1eSpellMetadata(action.id)?.castingTime) ||
    (action.cost?.type === 'action' && action.cost.label) || '';
  if (profile?.metamagic?.includes('quicken') || /迅捷|快速动作/.test(time) ||
      profile?.effectChoice?.startsWith?.('swift-')) return 'swift';
  if (/直觉动作|即时动作/.test(time)) return 'reaction';
  if (/整轮|全回合|全轮|^\s*(?:一|\d+)\s*轮/.test(time) ||
      caster?.type === 'spontaneous' && profile?.metamagic?.length) return 'full';
  if (/移动动作/.test(time)) return 'move';
  if (/自由动作|无需动作/.test(time)) return spell ? 'swift' : 'free';
  return 'standard';
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

export function resolveCastProfile({ learned, casterActor, deriveCaster, payload, ruleset, combat }) {
  let profile, selection, blocked, choices, caster, level, slotLevel, effectiveLevel, slotOptions, repeat;
  if (!isSupportedSpell(learned, ruleset)) fail('spell_unsupported', '当前法术尚未配置结算规则');
  ({ source: caster, level, slotLevel, effectiveLevel, slotOptions, selection, blocked, choices } = resolveCasting(deriveCaster().spellcasting, repeatRequest(casterActor,payload)));
  const original = originalCast(casterActor,payload);
  profile = pf1eSpellProfile(learned.id, caster, { spellLevel: effectiveLevel, baseLevel:level, energyType: payload.energyType,
    effectChoice:original?.shape ?? payload.effectChoice, metamagic: selection.metamagic, originalCast:original, ground:payload.ground });
  if (original?.shape && profile) profile.effectOptions = profile.effectOptions.filter(opt=>opt.id===original.shape);
  if (!profile) fail('spell_unsupported', '当前法术尚未配置结算规则');
  if (profile.ground) slotOptions=slotOptions.filter(s=>groundMetamagic(profile.ground.kind,s.metamagic));
  if (profile.knife) {
    const {combat,abilities}=deriveCaster();
    profile.action.check.bonusFormula=(combat.bab+Math.max(abilities.int.mod,abilities.cha.mod))+'+0';
  }
  if (slotLevel !== effectiveLevel) profile.action.cost = { type:'spellSlot', spellLevel:slotLevel, amount:1 };
  repeat = planRepeat(profile, { payload, selection, slotLevel, source:caster, actor:casterActor,
    combat });
  if (profile.repeatUse) {
    blocked = false;
    choices = [];
    selection = { ...selection,repeatOf:payload.repeatOf };
    delete selection.preparedSlotId;
    delete selection.poolId;
  }
  const components=!profile.repeatUse && castingRequirements(payload.spellId,caster,casterActor,profile);
  if (selection?.metamagic) profile.gmNotes = [...profile.gmNotes, metamagicLabel(selection.metamagic) + '。请按职业核实施法时间。'];
  if (selection?.replacedSpellId) profile.gmNotes = [...profile.gmNotes,'已选择自发转换，消耗「'+ choices.find(s=>s.id===selection.preparedSlotId).exchangeName +'」的准备位。'];
  if (selection?.prepareOnCast) profile.gmNotes = [...profile.gmNotes, '占用高环空位，须已满足补准备的时间与环境条件。'];
  return { profile, selection, blocked, choices, caster, level, slotLevel, effectiveLevel, slotOptions, repeat, components };
}

export function prepareCast(profile, { scene, casterToken, casterActor, payload, holderActions, isWeaponAction }) {
  if (profile.smite) {
    const id = profile.definition.id;
    profile.definition.id = 'card-effect-' + stableHash([id,scene.id,casterToken.id,casterActor.id]);
    profile.definition.name += ' · ' + casterActor.name;
    profile.action.effects.applyStatuses.find(op => op.statusId === id).statusId = profile.definition.id;
  }
  if (profile.weaponBuff && !profile.weaponBuff.all) {
    armamentOptions(profile,holderActions || [],payload.effectChoice,isWeaponAction);
    if (holderActions && !profile.effectOptions.length) profile.gmNotes.push('该持有者还没有匹配的武器动作，请先添加或改选持有者。');
  }
}

export function castTargets({ profile, payload, targets, scene, casterToken, casterActor, action, deriveCaster, groundPlan,
  combat, issue, resolve, origin, map, area, isTargetInActionRange, ability, terrainEnabled, centres }) {
  if (profile.reaction) prepareReaction(profile,{actor:casterActor,caster:casterToken,target:targets[0],
    stats:deriveCaster(),combat,sceneId:scene.id,values:payload.powerValues,issue});
  if (payload.powerValues!==undefined && !profile.powerInputs) issue('invalid_ability_options','此动作不接受额外数值');
  if (profile.aid) targets=planAid(profile,action,{
    scene,caster:casterToken,actor:casterActor,stats:deriveCaster(),targets,issue,
    resolve,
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
    targets = selectNearest(targets, resolve,area.origin,profile);
  }
  if (profile.hdBudget && area) {
    targets = selectByHitDice(targets, resolve,area.origin,profile);
  }
  if (targets.length > 64) issue('spell_target_limit', '受影响目标超过 64 个');
  if (profile.chain && targets.slice(1).some(targetPoint =>
    !isTargetInActionRange({ origin: targets[0], targetPoint, rangeMeters: 9, mapPackage: map }).inRange))
    issue('spell_targets_apart', '次要目标距离首个目标不能超过 9 米');
  if (profile.spread && targets.some((origin, i) => targets.slice(i + 1).some(targetPoint =>
    !isTargetInActionRange({ origin, targetPoint, rangeMeters: profile.spread, mapPackage: map }).inRange))) {
    issue('spell_targets_apart', '任意两个目标的距离不能超过 ' + profile.spread + ' 米');
  }
  if (profile.ground?.kind==='fireWall') {
    const groups=groundPlan?.groups;
    if (targets.some(t=>!groups || !Object.hasOwn(groups,t.id) || !Object.hasOwn(profile.ground.formulas,groups[t.id])))
      issue('invalid_ground_spell','请重新确认火墙热侧与目标。');
    profile.fireGroups=groups;
  }
  if (!targets.length && (ability || !profile.ground && !terrainEnabled && !(area && !action.effects.damage.length && !action.effects.applyStatuses.length)))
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
      const kind = vitality(resolve(token));
      return { id:token.id, effect: kind === 'construct' ? '无效' : kind === profile.polarity ? '治疗' :
        action.targeting.mode === 'multi' ? '意志减半' : '接触攻击，意志减半' };
    });
    if (directions.length) profile.gmNotes.push(directions.map(({effect},i) => (targets[i].name || '目标' + (i+1)) + ' · ' + effect).join('，'));
  }
  if (profile.smite && targets.length) {
    const target = resolve(targets[0]);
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
  return { targets, noSaveFor, focused, focusedTargetId, selective, excludedTargetIds, eligibleTargetIds, exclusionLimit, volley };
}

export function castDefense({ scene, world, ruleset, actorsById, floorId, map, casterToken, casterActor,
  profile, action, ability, isAlly, resolveTokenActor, resolveStatuses, resolveTokenFloorId }) {
  // A globe stays at its cast position when the token moves. Never disclose
  // hidden marker locations in a client preview or require a target to own it.
  function sceneWards() {
    const areas = [];
    for (const token of scene.tokens) {
      const base = actorsById.get(token.actorId);
      if (!base) continue;
      const actor = token.actorLink === false ? resolveTokenActor(world, token.id, { ruleset })?.actor : base;
      for (const fx of actor?.effects || []) {
        const at = fx.source?.ward;
        if (!at || fx.enabled === false || fx.duration?.remaining === 0 || at.sceneId !== scene.id) continue;
        const level = fx.definitionId === 'pf1e-spell-globe-of-invulnerability' ? 4
          : fx.definitionId === 'pf1e-spell-globe-of-invulnerability-lesser' ? 3 : 0;
        if (level) areas.push({ ...at, level });
      }
    }
    return areas;
  }
  let wards;
  return token => {
    const actor = resolveTokenActor(world, token.id, { ruleset })?.actor;
    if (!actor) return {};
    const { statuses } = resolveStatuses({
      schemaVersion: 4, actors: [actor], tokens: [token], statusDefinitions: world.statusDefinitions || [],
    }, { actor, token, ruleset });
    const live = statuses.filter(s => s.enabled !== false);
    const active = new Set(live.flatMap(s => [s.definitionId, s.source?.actionId]).filter(Boolean));
    const targetFloor = resolveTokenFloorId?.(token, map) ?? token.floorId ?? floorId ?? null;
    const blocked = profile.effectiveLevel <= 4 && (wards ||= sceneWards()).some(w =>
      (w.floorId ?? null) === targetFloor &&
      profile.effectiveLevel <= w.level && Math.hypot(w.x - token.x, w.y - token.y) * map.metersPerUnit <= 3);
    const { defense, health, abilities, combat } = ruleset.actor.derive(actor, { effects: statuses });
    const armored = profile.silverDarts && defense.calculations.ac.sources.some(s =>
      s.applied && ['armor','naturalArmor'].includes(s.bonusType) && s.value >= 4);
    const bitter = hasFeat(actor,'苦涩经历') && (!ability || action.id.startsWith('pf1e-power-')) &&
      isAlly(casterActor,actor,casterToken,token);
    return { ...defense, bitter, cmd:combat.cmd, live, active, blocked, health, armored, vitality:vitality(actor), abilities, creatureKind:creatureKind(actor), con: abilities.con.score,
      size:actor.system?.identity?.size, hd: actor.system?.identity?.level, alignment:alignmentOf(actor), subtypes:actor.system?.identity?.subtypes || '', race:actor.system?.identity?.race || '' };
  };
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
      ...(profile.mapKind && {ground:groundSpell(profile)}),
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
  const effect = option && (option.ground?.summary || option.modifier || (option.energyOptions ? '施放时选择能量类型' : null));
  return { ...automation, choices, hint, ...(option?.ground && {ground:option.ground}), ...(effect && { effect }), ...(ready.length === 1 ? { action: ready[0] } : {}) };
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

function rollVolley(pipeline, { volley }, executeActionPipeline) {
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
export function rollSpell(pipeline, profile, host) {
  const { executeActionPipeline, isAlly } = host;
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
        {...profile,action,against:inside&&!orb?null:profile.against,inside:true,checkSr:!inside && profile.checkSr}, host));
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
      const formula = spellDamageAgainst(profile, defenses.get(token.id), profile.fireGroups?.[token.id]);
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
        resolvedTargets:{ ...original, targets, targetIds:targets.map(t=>t.id) } }, { ...profile, against:'resolved-' + profile.against }, host));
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
        context:{...pipeline.context,saveTags:spec.saveTags,sharedVitality} }, { ...spec, livingOnly:true }, host));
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
  const result = profile.impacts && targets.length ? rollMeteors(pipeline,profile.impacts, host)
    : profile.volley && targets.length ? rollVolley(pipeline, profile, executeActionPipeline) : executeActionPipeline(pipeline);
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

export function finishAbility(rolled, profile, pipeline, context) {
  if (profile.effectChoice) for (const t of rolled.targets) {
    for (const op of t.applyStatuses) {
      op.effectChoice=profile.effectChoice;
      if (profile.shapeLevel) op.effectLevel=profile.shapeLevel;
    }
    if (profile.shapeLevel && t.applyStatuses.length) {
      const replaced=sizeConflict(profile.action.id,pipeline.casterActor.effects,t.applyStatuses[0].statusId)?.replace;
      if (replaced) t.removeStatuses.push({statusId:replaced,trigger:'always'});
    }
  }
  if (profile.powerCheck) for (const t of rolled.targets) {
    rollPowerCheck(t,profile.powerCheck,context.rng);
    if (profile.aidPool) for (const op of t.applyStatuses) op.pool=profile.aidPool;
  }
  if (profile.reactionPool) attachReaction(rolled,profile,pipeline.casterToken);
  if (profile.calculation) for (const t of rolled.targets) {
    t.check.label=[t.check.label,profile.calculation.summary].filter(Boolean).join(' · ');
  }
  if (profile.smite) for (const target of rolled.targets) {
    if (profile.wasted) target.applyStatuses = [];
    else for (const op of target.applyStatuses) op.pool = profile.mark;
  }
}
