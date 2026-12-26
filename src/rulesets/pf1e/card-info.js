import { resolveCasting, spellLevelFor } from './casting.js';
import { pf1eSpellMetadata } from './spell-index.js';
import { pf1eSpellProfile, spellAutomation, spellReferenceId } from './spells.js';
import { featureRule } from './gear.js';
import { careerSkill, skillKey, standardSkills } from './careers.js';

const line = (...values) => [...new Set(values.filter(Boolean))].join(' · ');

// Attach to an existing equivalent preset only if the selected source
// supports both ids at the same rank. Never deduplicate by display name.
export function existingSpellRef(actor, ref, sourceId) {
  const actions = actor.system.actions || [];
  if (actions.some(a => a.id === ref)) return ref;
  const sources = actor.system.spellcasting?.sources || [];
  const source = sourceId ? sources.find(s => s.id === sourceId) : sources.length === 1 && sources[0];
  const level = spellLevelFor(source, ref);
  if (level == null) return ref;
  const key = spellReferenceId(ref);
  return actions.find(a => a.category === 'spell' && spellReferenceId(a.id) === key &&
    spellLevelFor(source, a.id) === level)?.id || ref;
}

export function nativeCards(actor,active) {
  const {actions = [],features = [],skills = []} = actor.system;
  const actionIds = new Set(actions.flatMap(a => [a.id,active.maneuverKey(a.id)]).filter(Boolean));
  const spells = new Set(), learned = new Set();
  for (const a of actions) if (a.category === 'spell') {
    const ref = spellReferenceId(a.id);
    spells.add(ref);
    if (actor.system.spellcasting?.sources?.some(s => (s.spellbook?.includes(a.id) || s.knownSpellIds?.includes(a.id)) &&
      (ref === a.id || spellLevelFor(s,a.id) === spellLevelFor(s,ref)))) learned.add(ref);
  }
  const featureIds = new Set(features.map(f => !f.ruleCard && !f.invalidRuleCard && featureRule(f)?.id).filter(Boolean));
  const checks = new Set(skills.map(s => skillKey(s.name)));
  return card => {
    const {active:attack,check,passive,spell} = card.modules || {};
    if (card.access) return featureIds.has(card.access.ref);
    if (Object.keys(card.modules || {}).length !== 1) return false;
    if (check) return checks.has(skillKey(standardSkills[check.ref] || check.ref));
    if (passive?.ref) return featureIds.has(featureRule(passive.ref)?.id);
    if (spell) return (spell.learn ? learned : spells).has(spellReferenceId(spell.ref));
    return attack?.ref && (actionIds.has(attack.ref) || actionIds.has(active.maneuverKey(attack.ref)));
  };
}

export function cardSummary(card,actor) {
  if (card.access) return { mode:featureRule(card.access.ref)?.mode, limit:'随职业获得' };
  const {active,passive,check,spell} = card.modules || {};
  const modes = [
    spell && spellAutomation(spell.ref)?.mode,
    active && (active.type === 'maneuver' ? 'assisted' : 'automatic'),
    passive && (featureRule(passive.ref)?.mode || 'automatic'),
    check && 'assisted',
  ].filter(Boolean);
  const limit = spell && actor && !actor.system.spellcasting?.sources?.some(s => spellLevelFor(s,spell.ref) != null)
    ? '缺少施法来源' : undefined;
  return { limit, mode:!modes.length || modes.every(m => m === 'manual') ? 'manual' :
    modes.every(m => m === 'automatic') ? 'automatic' : 'assisted' };
}

function spellInfo(info, ref, actor, derived, selection) {
  const entry = pf1eSpellMetadata(spellReferenceId(ref));
  const casting = derived?.spellcasting || actor?.system?.spellcasting;
  const sources = (casting?.sources || []).filter(s => spellLevelFor(s, ref) != null);
  const source = selection ? sources.find(s => s.id === selection) : sources.length === 1 && sources[0];
  const level = source ? spellLevelFor(source, ref) : entry?.spellLevel;
  const profile = pf1eSpellProfile(ref, source || {}, { spellLevel: level });
  info.type = '法术';
  info.mode = profile.mode;
  info.notes = profile.gmNotes?.join('\n');
  // Manual records use self/no-check as execution placeholders. Only show
  // actual combat numbers for a resolved caster, alongside the source text.
  info.range = entry?.rangeText;
  info.target = line(entry?.targetText, entry?.areaText);
  info.check = line(info.check, entry?.saveText);
  if (source && profile.mode !== 'manual') info.action = profile.action;
  info.effect = line(entry?.effectText, info.action && profile.definition?.description);
  info.requirements = line(entry?.castingTime, entry?.components, entry?.duration && '持续 ' + entry.duration, entry?.materialGp && '材料 ' + entry.materialGp + ' gp',
    entry?.focusGp && '器材 ' + entry.focusGp + ' gp', entry?.spellResistance && '法术抗力 ' + entry.spellResistance);
  info.resource = '按施法来源、准备与法术位计算';
  if (!actor) return;
  if (casting?.migrationRequired) info.blocked = '需要先分配旧存档的法术位';
  else if (!source) info.blocked = sources.length && !selection ? '请选择施法职业' : '缺少可用的施法来源';
  else {
    info.source = line(source.name, '施法者等级 ' + source.casterLevel);
    info.resource = level ? level + ' 环法术位' : '0 环戏法';
    try {
      const result = resolveCasting(casting, { spellId: ref, castingSourceId: source.id });
      const base = result.slotOptions.find(r => r.selected);
      info.resource = base?.label || info.resource;
      if (!base?.available) {
        const reason = result.blocked ? '缺少未使用的准备位' : '法术位不足';
        if (result.slotOptions.some(r => r.available)) info.available = reason + '，施放时可另选支付方式';
        else info.blocked = reason;
      }
    } catch (error) { info.blocked = error.message; }
  }
}

export function cardInspector(cards, parseAction, resolveSkill) {
  const { active } = cards.pack;
  return function inspect({ actor, card, item, instance, collection, derived, bindings = instance?.bindings || {} }) {
    const { check, passive, spell, active: attack } = card?.modules || {};
    const info = {};
    if (card?.access) {
      const owned = actor?.system.features?.some(f => featureRule(f)?.id === card.access.ref);
      const rule = featureRule(card.access.ref);
      return {mode:cardSummary(card).mode, effect:rule?.hint === card.description ? undefined : rule?.hint,
        blocked:owned ? '已由职业授予，不能重复学习' : '须通过职业成长获得，不能直接学习'};
    }
    const blank = { system: { features: [], inventory: [], actions: [], skills: [], resources: [] } };
    const owner = actor || blank;
    const linked = name => {
      const link = instance?.links.find(l => l.collection === name);
      return link && actor?.system[name]?.find(row => row.id === link.id);
    };
    const skill = check ? resolveSkill(check) : collection === 'skills' && item;
    if (skill) {
      const current = linked('skills') || skill;
      const total = derived?.checks?.skills?.find?.(s => s.id === current.id)?.total;
      info.mode = 'assisted';
      info.type = '检定技能';
      info.check = line(skill.name, (skill.ability || careerSkill(skill.name)?.ability || '').toUpperCase(), '1d20',
        Number.isFinite(total) && '当前调整值 ' + total);
      info.requirements = '仅登记检定，不增加等级';
    }
    const feat = linked('features') || (collection === 'features' && item);
    const part = passive || feat?.ruleCard;
    if (part || feat) {
      info.type = '被动特性';
      const rule = featureRule(part?.ref || feat);
      if (part?.changes) {
        const original = { ...part, enabled: true, itemId: bindings.itemId || part.itemId };
        const gear = cards.equipmentState(original, owner);
        info.mode = 'automatic';
        info.requirements = line(info.requirements, cards.conditions[part.when], gear?.label);
        info.effect = cards.describe(original, owner);
        if (actor) info.blocked = gear?.reason || (part.source === 'item' && !gear && '请绑定装备');
      } else {
        info.mode = rule?.mode || (feat?.modifiers?.length ? 'automatic' : 'manual');
        info.description = rule?.hint;
        const description = card?.description || feat?.description || info.description;
        info.effect = rule?.hint ? (description === rule.hint ? undefined : rule.hint) :
          feat?.modifiers?.map(m => line(m.target, String(m.value), m.bonusType)).join('\n');
        info.source = rule?.category === 'classFeature' ? '职业能力' : undefined;
        info.requirements = line(info.requirements, rule?.toggle && '需要主动启用', feat?.choice, feat?.weaponActionId);
      }
      if (feat?.invalidRuleCard || feat?.enabled === false) info.blocked = line(info.blocked, '被动未启用');
    }
    const action = linked('actions') || (['actions', 'spells'].includes(collection) && item);
    const ref = spell ? (linked('actions')?.id || (actor ? existingSpellRef(actor,spell.ref,bindings.castingSourceId) : spell.ref)) :
      (collection === 'spells' || action?.category === 'spell') && action?.id;
    if (ref && spellAutomation(ref)) {
      const other = { ...info };
      spellInfo(info, ref, actor, derived, bindings.castingSourceId);
      if (!card && collection === 'actions') info.builtin = spellReferenceId(ref);
      for (const key of ['effect', 'requirements', 'blocked']) info[key] = line(other[key], info[key]);
    } else if (attack || action) {
      const entry = attack ? parseAction('active', attack, card.name, instance?.id, bindings) : active.fromAction(action);
      const row = action || active.materialize(owner, entry).action;
      if (!card && entry?.type === 'weapon') info.builtin = entry.ref;
      if (!card && entry?.type === 'maneuver') {
        info.builtin = active.catalog('maneuver').find(a => active.maneuverKey(a.ref) === active.maneuverKey(entry.ref))?.ref;
      }
      info.description = row.description;
      info.type = active.types[entry?.type] || '动作';
      info.icon = row.icon;
      info.action = row;
      info.mode = entry?.type === 'maneuver' ? 'assisted' : 'automatic';
      info.effect = line(info.effect, active.detail(row), entry?.scaling && derived && active.scalingPreview(entry, derived));
      if (row.cost?.type === 'resource') {
        const pool = (derived?.resources || active.resources(owner)).find(r => r.id === row.cost.resourceId);
        info.resource = line(pool?.name || row.cost.resourceId, '每次 ' + row.cost.amount, pool && '剩余 ' + pool.current);
        if (actor && !pool) info.blocked = line(info.blocked, '未绑定资源 ' + row.cost.resourceId);
        else if (pool && pool.current < row.cost.amount) info.blocked = line(info.blocked, '资源余额不足');
      }
    }
    if (card) info.mode = cardSummary(card).mode;
    if (info.mode === 'manual') info.notes = line(info.notes, '需由 GM 按描述判定实际效果');
    return info;
  };
}
