import { rollDice } from '../dice/evaluator.js';
import { bindWorldRules } from '../ruleset/context.js';
import { resolveStatuses } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { inspectAttackTemporaryCost } from './attack-temporary-cost.js';
import { consumeCasterResourceInState, inspectActionResourceCost } from './resolution.js';

const recognition = 'system.checks.skill.spellcraft.recognize';
const featureTypes = new Map([['feat', '专长'], ['classFeature', '职业特性'], ['trait', '背景'], ['background', '背景']]);
const validId = value => typeof value === 'string' && value.length && value === value.trim();
const keyFor = (...parts) => JSON.stringify(parts);

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

// A reaction binds a learned item, never a display name or a spell-slot index.
// Ambiguous rows cannot be bound, even if only one duplicate is enabled.
function unique(items, selected) {
  const byId = new Map();
  for (const item of items || []) {
    if (!validId(item?.id) || selected && item.id !== selected) continue;
    byId.set(item.id, byId.has(item.id) ? null : item);
  }
  return [...byId.values()].filter(Boolean);
}

function featureRow(item) {
  return {
    key: keyFor('feature', item.id), type: 'feature', id: item.id, name: item.name || item.id,
    sourceLabel: featureTypes.get(item.category) || '角色特性', artId: item.ruleId || item.id,
    ...(item.icon && { icon: item.icon }),
  };
}

function spellRow(item, source) {
  return {
    key: keyFor('spell', item.id, source.sourceId), type: 'spell', id: item.id,
    name: item.name || item.id, artId: item.id, ...(item.icon && { icon: item.icon }),
    castingSourceId: source.sourceId, level: source.level,
    sourceLabel: (source.name || source.sourceId) + ' · ' + source.level + ' 环',
  };
}

function sources(actor, ruleset, derived, selected) {
  const rows = [];
  if (!selected || selected[0] === 'feature') {
    for (const item of unique(actor.system.features, selected?.[1])) {
      if (item.enabled !== false && !item.invalidRuleCard) rows.push(featureRow(item));
    }
  }
  const combat = ruleset?.combat;
  if (selected && selected[0] !== 'spell' || !combat?.resolveCastProfile || !combat.describeLearnedSpell) return rows;
  const casting = derived?.spellcasting;
  if (!casting?.sources?.length) return rows;
  const choices = selected ? { ...casting, sources: casting.sources.filter(s => s.id === selected[2]) } : casting;
  for (const item of unique(actor.system.actions, selected?.[1])) {
    if (item.category !== 'spell' || item.enabled === false || !combat.isSupportedSpell?.(item, ruleset)) continue;
    const info = combat.describeLearnedSpell(item, choices);
    for (const source of info?.choices || []) {
      if (source.known && validId(source.sourceId)) rows.push(spellRow(item, source));
    }
  }
  return rows;
}

export function listReactionSources(actor, { ruleset, token, derived } = {}) {
  if (!actor?.system || actor.audienceRestricted || token?.audienceRestricted || !ruleset?.actor?.derive) return [];
  return sources(actor, ruleset, derived ?? ruleset.actor.derive(actor, { token, effects: actor.effects || [] }));
}

function resolveSource(state, tokenId, card, { ruleset, mapPackage } = {}) {
  const world = state?.preferences?.worldV2;
  if (!ruleset?.id || card?.rulesetId !== ruleset.id || world?.ruleset && world.ruleset.id !== ruleset.id ||
      !validId(card.sourceKey) || !['attack', 'spell'].includes(card.trigger)) return null;
  let selected;
  try { selected = JSON.parse(card.sourceKey); } catch { return null; }
  if (!Array.isArray(selected) || !validId(selected[1])) return null;
  const scene = world?.scenes?.find(row => row.id === world.activeSceneId);
  const token = scene?.tokens?.find(row => row.id === tokenId);
  if (!token || token.placement !== 'map' || token.audienceRestricted || token.actorId !== card.actorId ||
      !world.actors?.some(row => row.id === token.actorId && !row.audienceRestricted)) return null;
  if (world.ruleset) bindWorldRules(world, ruleset);
  const { actor } = resolveTokenActor(world, tokenId, { ruleset });
  const { statuses: effects } = resolveStatuses({
    schemaVersion: 4, statusDefinitions: world.statusDefinitions || [], actors: [actor], tokens: [token],
  }, { actor, token, ruleset });
  const derive = options => ruleset.actor.derive(actor, { token, scene, mapPackage, effects, ...options });
  const needsSkill = card.trigger === 'spell' && (card.identifyDC > 0 || selected[0] === 'feature' && card.counterDC > 0);
  const derived = derive(needsSkill ? { includeStandardSkills: true, previewSkillPaths: [recognition] } : {});
  const row = sources(actor, ruleset, derived, selected).find(option => option.key === card.sourceKey);
  if (!row) return null;
  const checks = ruleset.catalogue?.compendium?.checks;
  const skill = needsSkill && checks?.rows?.(actor, derived, ruleset)?.find(s => s.nativeId === 'spellcraft');
  const context = { actor, token, effects, derived, ruleset, row, skill };
  if (row.type === 'spell') {
    const learned = actor.system.actions.find(item => item.id === row.id);
    // Let the registered rule choose a matching unspent preparation. Never
    // silently sacrifice a different spell, heighten, or fill a higher slot.
    context.cast = ruleset.combat.resolveCastProfile({
      learned, casterActor: actor, deriveCaster: options => options ? derive(options) : derived,
      payload: { spellId: row.id, castingSourceId: row.castingSourceId },
      ruleset, combat: state.preferences.combatSystem?.combat,
    });
  }
  return context;
}

function payment(context, card) {
  const { actor, ruleset, cast } = context;
  if (context.row.type === 'feature') {
    const cost = inspectAttackTemporaryCost(card.resourceCost, actor, context);
    return {
      options: { temporaryCost: card.resourceCost },
      costText: !cost ? '无消耗' : cost.label ? cost.label + ' × ' + cost.amount + ' · 剩余 ' + cost.current : '资源不可用',
      blocked: cost?.blocked || '', code: cost?.code,
    };
  }
  const { profile, selection, blocked, level, choices, caster } = cast;
  const action = profile.action;
  const cost = inspectActionResourceCost(action, actor, { ruleset, casting: selection });
  const prepared = caster?.type === 'prepared' && selection?.preparedSlotId;
  const balance = prepared ? '已准备 ' + choices.length + ' 份' : '剩余 ' + cost?.current;
  const costText = cost ? cost.label + ' × ' + cost.amount + ' · ' + balance : '无需法术位';
  const deny = (code, reason) => ({ code, blocked: reason, costText });
  if (cost?.blocked) return deny(cost.blocked, cost.label);
  if (card.resourceCost != null || selection?.castingSourceId !== context.row.castingSourceId ||
      level > 0 && (cost?.type !== 'spellSlot' || cost.spellLevel !== level)) {
    return deny('invalid_reaction_cost', '法术反应必须使用所选来源的原环位');
  }
  if (profile.blocked) return deny('ability_blocked', profile.blocked);
  if (blocked) return deny('spell_not_prepared', '该职业没有可用的本环准备位');
  if (cost && !cost.sufficient) return deny('insufficient_resource', cost.label + '不足');
  return { options: { action, casting: selection }, costText, blocked: '' };
}

function checkSpec({ skill, cast }, card, kind) {
  const counter = kind === 'counter';
  if (card.trigger !== 'spell' || !counter && kind !== 'identify') return { blocked: '此反应没有对应检定' };
  const dc = counter ? card.counterDC : card.identifyDC;
  if (counter && dc === 0) return { name: '直接反制', formula: '', dc };
  if (!Number.isSafeInteger(dc) || dc <= 0) return { blocked: counter ? '反制难度无效' : '未启用法术辨识' };
  if (counter && cast) {
    const level = cast.profile.casterLevel;
    if (!Number.isSafeInteger(level) || level < 1) return { blocked: '此来源没有可用的施法者等级' };
    return { name: '施法者等级检定', formula: '1d20+' + level, dc };
  }
  if (!skill) return { blocked: '当前规则没有可用的法术辨识检定' };
  if (skill.locked || !skill.roll) return { blocked: skill.note || '法术辨识需要受训' };
  const roll = counter ? skill.roll : skill.uses?.find(use => use.id === 'recognize')?.roll;
  if (!roll?.expression) return { blocked: '角色没有对应的法术辨识检定' };
  return { name: roll.label, formula: roll.expression, dc };
}

export function inspectReactionOption(state, tokenId, card, options) {
  const context = resolveSource(state, tokenId, card, options);
  if (!context) return null;
  const cost = payment(context, card);
  const identify = checkSpec(context, card, 'identify');
  const counter = checkSpec(context, card, 'counter');
  return {
    ...context.row, costText: cost.costText,
    blocked: cost.blocked || (card.trigger === 'spell' && counter.blocked) || '',
    identifyBlocked: identify.blocked || '', counterBlocked: counter.blocked || '',
  };
}

function requiredSource(state, tokenId, card, options) {
  const context = resolveSource(state, tokenId, card, options);
  if (!context) fail('reaction_source_missing', '反应来源已失效，请重新选择');
  return context;
}

export function payReactionOption(state, tokenId, card, options) {
  const context = requiredSource(state, tokenId, card, options);
  const cost = payment(context, card);
  if (cost.blocked) fail(cost.code, cost.blocked);
  if (card.trigger === 'spell') {
    const counter = checkSpec(context, card, 'counter');
    if (counter.blocked) fail('reaction_check_unavailable', counter.blocked);
  }
  const paid = consumeCasterResourceInState(state, {
    ruleset: context.ruleset, casterTokenId: tokenId, casterActorId: context.actor.id, ...cost.options,
  });
  if (context.cast && paid.resourceConsumed) paid.resourceConsumed.quickSpell = true;
  return { state: paid.state, resourceConsumed: paid.resourceConsumed };
}

export function rollReactionCheck(state, tokenId, card, kind, options) {
  const context = requiredSource(state, tokenId, card, options);
  const spec = checkSpec(context, card, kind);
  if (spec.blocked) fail('reaction_check_unavailable', spec.blocked);
  if (!spec.formula) return { ...spec, total: null, success: true };
  const roll = rollDice(spec.formula, { rng: options.rng });
  return { ...spec, total: roll.total, natural: roll.keptRolls[0], success: roll.total >= spec.dc };
}
