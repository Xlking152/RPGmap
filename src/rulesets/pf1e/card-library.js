import { createCardLibrary } from '../../rule-cards/library.js';
import { cardInspector, cardSummary, existingSpellRef, nativeCards } from './card-info.js';
import { cardShape, checkCard, sameData } from '../../rule-cards/data.js';
import { careerSkill, skillKey, standardSkills } from './careers.js';
import { defaultFeatureChoice, materializeFeature } from './feature-cards.js';
import { featureKey, featureRule } from './gear.js';
import { parseRuleCard, ruleCardFeature, exportRuleCard } from './rule-cards.js';

const skills = new Map(Object.entries(standardSkills).map(([id, name]) => [skillKey(name), id]));

function resolveSkill(part) {
  cardShape(part, ['ref'], [], '检定技能');
  checkCard(typeof part.ref === 'string', '检定技能编号无效');
  const name = skillKey(Object.hasOwn(standardSkills, part.ref) ? standardSkills[part.ref] : part.ref);
  const id = skills.get(name);
  checkCard(id, '未登记的标准检定技能 ' + part.ref);
  return { id, name, ability: careerSkill(name).ability, ranks: 0, classSkill: false, misc: 0 };
}

function customPassive(part, name, actor, itemId) {
  cardShape(part, ['source', 'when', 'changes'], [], '自定义被动');
  return parseRuleCard({ ...part, version: 1, ruleset: 'pf1e', name, enabled: true, ...(itemId && { itemId }) }, actor);
}

export function createPf1eCardLibrary(cards, rulesetVersion) {
  const { active, builtIn: features } = cards.pack;

  function parseAction(key, part, name, id = 'card-preview', {castingSourceId,resourceId} = {}) {
    if (key === 'spell') {
      cardShape(part, ['ref'], ['learn'], '法术');
      checkCard(part.learn === undefined || typeof part.learn === 'boolean', '法术学习选项无效');
      return active.parse({ mode: 'active', type: 'spell', ref: part.ref, ...(castingSourceId && { castingSourceId }) });
    }
    if (part.type === 'ability') {
      cardShape(part, ['type', 'rangeMeters', 'targeting', 'check', 'effects'], ['cost', 'scaling'], '自定义主动');
      return active.parse({ ...part, name, mode: 'active', id: 'rc-' + id.slice(5),
        ...(part.cost && resourceId && {cost:{...part.cost,resourceId}}) });
    }
    cardShape(part, ['type', 'ref'], [], '内置主动');
    checkCard(['weapon', 'maneuver'].includes(part.type), '请选择武器、战技或自定义主动');
    return active.parse({ ...part, mode: 'active' });
  }

  function validate(key, part, actor, card) {
    if (key === 'check') return resolveSkill(part);
    if (key !== 'passive') return parseAction(key, part, card.name);
    if (!Object.hasOwn(part, 'ref')) return customPassive(part, card.name, actor);
    cardShape(part, ['ref'], [], '内置被动');
    features.parseReference({ mode: 'passive', ref: part.ref }, actor);
  }

  function choices(actor, card, keepResource = false) {
    const { passive, spell } = card.modules || {};
    const rule = featureRule(passive?.ref);
    const choice = rule && features.choice(actor, rule.id);
    const list = [];
    if (choice) {
      const fallback = defaultFeatureChoice(rule);
      const existing = fallback && actor.system.features?.find(f=>featureKey(f)===rule.id);
      list.push({ ...choice, ...(fallback && { default: existing?.choice || fallback }) });
    }
    if (passive?.source === 'item') {
      const options = (actor.system.inventory || []).map(item => [item.id, item.name]);
      list.push({ key: 'itemId', label: '绑定装备', options });
    }
    // Custom resources get local ids. Never guess another pool by display
    // name, even when only one exists. Preserve a previous explicit mapping.
    const cost = card.modules?.active?.cost;
    if (cost) {
      const pools = active.resources(actor);
      if (keepResource || !pools.some(r=>r.id===cost.resourceId)) list.push({key:'resourceId',
        label:'绑定消耗资源 ' + cost.resourceId, options:pools.map(r=>[r.id,r.name + ' · ' + r.id])});
    }
    if (spell) {
      const options = active.spellSources(actor, spell.ref).map(s => [s.id, s.name]);
      list.push({ key: 'castingSourceId', label: '施法来源', options, ...(options.length === 1 && { default: options[0][0] }) });
    }
    return list;
  }

  function bind(actor, card, requested, original, existing) {
    checkCard(!card.access, '职业能力由职业成长授予，不能通过规则卡直接学习');
    const previous = existing?.length === 1 && existing[0].bindings.resourceId;
    if (previous && requested && typeof requested === 'object' && !Array.isArray(requested) &&
      (!Object.hasOwn(requested,'resourceId') || requested.resourceId === previous)) {
      requested = {...requested, resourceId:previous};
      original = card;
    }
    const keepResource = original && requested?.resourceId;
    if (keepResource) checkCard(original.modules?.active?.cost?.resourceId === card.modules?.active?.cost?.resourceId,
      '消耗资源编号已改变，请重新绑定');
    const list = choices(actor, card, keepResource);
    cardShape(requested, [], list.map(choice => choice.key), '角色选择');
    const result = {};
    for (const choice of list) {
      const { key, label, options } = choice;
      if (key === 'resourceId') checkCard(options.length, '角色缺少所选资源');
      const value = Object.hasOwn(requested, key) ? requested[key] : choice.default;
      checkCard(typeof value === 'string' && value.length <= 180 && options.some(([id]) => id === value),
        '请选择有效的' + label);
      result[key] = value;
    }
    return result;
  }

  function passiveGrant(actor, card, { id, bindings, grantName }) {
    const part = card.modules.passive;
    if (part.ref) {
      const { choice, weaponActionId } = bindings;
      const item = materializeFeature({ ref: part.ref, choice, weaponActionId, enabled: true }, id);
      const matches = existing => !existing.ruleCard && !existing.invalidRuleCard && featureKey(existing) === featureKey(item);
      const fallback = defaultFeatureChoice(featureRule(part.ref));
      const compatible = existing => {
        if (!matches(existing)) return false;
        checkCard(!fallback || (existing.choice || fallback) === item.choice, item.name + '已有不同的选择，请核对后再导入', 'document_field_conflict');
        return true;
      };
      const detail = [item.name, choice || weaponActionId, item.description].filter(Boolean).join(' · ');
      return { collection: 'features', item, matches, compatible, detail };
    }
    const parsed = customPassive(part, grantName || card.name, actor, bindings.itemId);
    const item = ruleCardFeature(parsed, id);
    const matches = existing => existing.ruleCard && sameData({ ...exportRuleCard(existing), enabled: true }, parsed);
    return { collection: 'features', item, matches, compatible: matches, detail: cards.describe(parsed, actor) };
  }

  function grants(actor, card, instance) {
    const parts = card.modules || {};
    const result = [];
    if (parts.check) {
      const item = resolveSkill(parts.check);
      const matches = existing => skillKey(existing.name) === item.name;
      result.push({ collection: 'skills', item, matches, compatible: matches, detail: '检定 · ' + item.name });
    }
    if (parts.passive) result.push(passiveGrant(actor, card, instance));
    if (parts.active || parts.spell) {
      const key = parts.spell ? 'spell' : 'active';
      const entry = parseAction(key, parts[key], card.name, instance.id, instance.bindings);
      const pool = entry.cost && active.resources(actor).find(r => r.id === entry.cost.resourceId);
      if (entry.cost) checkCard(pool, '角色缺少所选资源');
      const reference = parts.spell ? { ...entry, ref: existingSpellRef(actor,entry.ref,entry.castingSourceId) } : entry;
      const { action, spell } = active.materialize(actor, reference);
      const learn = parts.spell?.learn && instance.enabled;
      result.push({
        collection: 'actions', item: action,
        afterAttach: learn ? () => active.learnSpell(actor, spell.source, action) : undefined,
        matches: row => entry.type === 'maneuver' && active.maneuverKey(row.id) === active.maneuverKey(entry.ref),
        compatible: row => active.compatible(entry.type, action, row),
        detail: spell ? action.name + ' · ' + spell.source.name +
          (learn ? ' · 登记法术，不自动准备' : ' · 仅关联动作，法术书与准备位保持原状') :
          [action.name, active.detail(action), pool ? entry.cost.amount + ' ' + (pool.name || pool.id) : action.cost?.label].filter(Boolean).join(' · '),
      });
    }
    return result;
  }

  return createCardLibrary({
    ruleset: 'pf1e', rulesetVersion, modules: ['active', 'passive', 'spell', 'check'],
    validate, bind, choices, grants, sync: active.syncPowers,
    native: actor => nativeCards(actor,active),
    keepGrant: (system,link) => link.collection === 'actions' && link.original.category === 'spell' &&
      system.spellcasting?.sources?.some(s => s.spellbook?.includes(link.id) || s.knownSpellIds?.includes(link.id) ||
        s.preparedSlots?.some(slot => slot.spellId === link.id)),
    access(card,template) {
      cardShape(card.access, ['type','ref'], [], '获得条件');
      checkCard(card.access.type === 'classFeature' && card.id === card.access.ref && !template.modules.length &&
        featureRule(card.access.ref)?.category === 'classFeature', '职业能力引用或模块无效');
    },
    defaultEnabled: card => !featureRule(card.modules?.passive?.ref)?.toggle,
    resources: active.resources, inspect: cardInspector(cards, parseAction, resolveSkill),
    checks: Object.entries(standardSkills), summary: cardSummary,
  }, cards.pack);
}
