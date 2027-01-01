import { powerReference, resolvePower, syncPowers } from './granted-powers.js';
import { linkedCard } from '../../rule-cards/links.js';
import { featureCardService } from './feature-cards.js';
import { cardShape, checkCard, createCardPackService } from '../../actions/rule-card-pack.js';
import { MAX_ACTOR_ACTIONS, normalizeActionDefinition } from '../../actions/model.js';
import { applyRuleCardOperation, createRuleCardService } from './rule-cards.js';
import { pf1eActionById, pf1eActionEntries, originalPf1eAction } from './action-index.js';
import { pf1eSpellEntries, pf1eSpellMetadata } from './spell-index.js';
import { pf1eSpellProfile, spellDurationLabel, spellAutomation, spellCardPreset } from './spells.js';
import { castingOperation, spellLevelFor } from './casting.js';
import { PF1E_ACTION_PRESETS } from './actions.js';
import { maneuverActions, maneuverKey, maneuverProfile } from './maneuvers.js';
import {
  abilityFromAction,
  abilityAction,
  abilityStatuses,
  elements,
  parseAbility,
  sameAction,
  resolveAbilityProfile,
  modifierTargets,
  describeModifier,
  scalingLabels,
  scalingAbilities,
  scalingLevels,
  describeScaling,
  scalingPreview,
} from './ability-card.js';

const types = Object.freeze({ weapon: '普通攻击', maneuver: '战技', spell: '法术', ability: '自定义技能' });
const presets = new Map(PF1E_ACTION_PRESETS.map((a) => [a.id, a]));
const maneuvers = maneuverActions();
const lookup = (id) => pf1eActionById(id) || presets.get(id);
const weapon = (id) => (lookup(id)?.category === 'attack' ? lookup(id) : null);
function sameWeapon(a, b) {
  const candidate = { ...a, iconTone:b.iconTone };
  if (sameAction(candidate,b)) return true;
  const original = originalPf1eAction(b);
  return !!original && sameAction(candidate,original);
}
const named = ({ id, name }) => ({ ref: id, name });
const asEntry = (type, ref) => ({ mode: 'active', type, ref });

function catalog(type) {
  const builtin = [...pf1eActionEntries()];
  if (type === 'maneuver') {
    const byKey = new Map(builtin.filter((a) => maneuverKey(a.id)).map((a) => [maneuverKey(a.id), a]));
    return maneuvers.map((a) => named(byKey.get(maneuverKey(a.id)) || presets.get('pf1e-' + maneuverKey(a.id)) || a));
  }
  if (type === 'weapon')
    return (builtin.length ? builtin : [...presets.values()])
      .filter((a) => weapon(a.id))
      .sort((a, b) => Number(presets.has(b.id)) - Number(presets.has(a.id)))
      .map(named);
  if (type === 'spell') {
    const list = [...pf1eSpellEntries()];
    return (list.length ? list : [...presets.values()].filter((a) => a.category === 'spell'))
      .filter((s) => spellAutomation(s.id))
      .map((s) => ({ ...named(s), automation: spellAutomation(s.id).mode, preset: spellCardPreset(s.id) }));
  }
  return [];
}

function parse(entry) {
  if (entry.type === 'ability') return parseAbility(entry);
  const { type, ref, castingSourceId } = entry;
  cardShape(entry, ['mode', 'type', 'ref'], type === 'spell' ? ['castingSourceId'] : [], '内置主动卡');
  checkCard(
    typeof ref === 'string' &&
      ref.length <= 120 &&
      ((type === 'weapon' && weapon(ref)) ||
        (type === 'maneuver' && maneuverKey(ref)) ||
        (type === 'spell' && spellAutomation(ref))),
    '未找到对应类型的内置规则，请核对动作 ID 或内置合集'
  );
  if (castingSourceId !== undefined)
    checkCard(
      typeof castingSourceId === 'string' && !!castingSourceId.trim() && castingSourceId.length <= 160,
      '无效的施法来源'
    );
  return { ...asEntry(type, ref), ...(castingSourceId && { castingSourceId }) };
}

function fromAction(action) {
  if (!action?.id) return null;
  if (action.category === 'spell' && spellAutomation(action.id)) return asEntry('spell', action.id);
  if (maneuverKey(action.id)) return asEntry('maneuver', action.id);
  const preset = weapon(action.id);
  if (preset && sameWeapon(action, preset)) return asEntry('weapon', action.id);
  return powerReference(action.id) || abilityFromAction(action);
}

const spellSources = (actor, ref) =>
  (actor.system.spellcasting?.sources || []).filter((s) => spellLevelFor(s, ref) != null);
const resources = actor => [
  ...(actor.system.resources || []).map(r => ({...r,current:actor.system.runtime?.resources?.[r.id]?.current ?? r.current ?? r.max})),
  ...(actor.system.runtime?.customResources || []),
];
const checkNames = {
  melee: '近战',
  ranged: '远程',
  touch: '接触',
  ranged_touch: '远程接触',
  fort: '强韧',
  ref: '反射',
  will: '意志',
};
const statusLabels = (id) => abilityStatuses.get(id) || id;

const triggers = { onHit: '命中时', onCrit: '重击时', onSaveFail: '豁免失败时', always: '' };
const trigger = (op, text) => (triggers[op.trigger] || '') + text;
const damageText = (d) => d.damageType + ' ' + d.formula.replaceAll('@abilities.str.mod', '力量调整值');

function effectDetail(action, definition) {
  const { effects } = action;
  return [
    ...effects.damage.map(damageText),
    effects.healing && '治疗 ' + effects.healing.formula,
    !definition && action.cardModifier && trigger(action.cardModifier, describeModifier(action.cardModifier)),
    ...effects.applyStatuses.map((s) =>
      trigger(
        s,
        (definition?.id === s.statusId ? definition.description : statusLabels(s.statusId)) +
          (s.indefinite ? ' · 直到解除' : s.duration ? ' · ' + s.duration.value + ' 轮' : '')
      )
    ),
    ...effects.removeStatuses.map((s) => trigger(s, '移除' + statusLabels(s.statusId))),
  ]
    .filter(Boolean)
    .join(' · ');
}

function detail(item) {
  const action = normalizeActionDefinition(item);
  if (item.cardModifier) action.cardModifier = item.cardModifier;
  const { check } = action;
  const adjustment = check.bonusFormula?.match(/[+-]\d+$/)?.[0] || '';
  return [
    check.kind === 'attack' &&
      (check.defenseStat === 'cmd'
        ? '战技 CMB vs CMD'
        : checkNames[check.attackType] + adjustment + ' vs ' + (check.defenseStat === 'touchAc' ? '接触 AC' : 'AC')),
    check.kind === 'save' &&
      checkNames[check.saveAbility] +
        ' DC ' +
        check.dc +
        ({ negates: ' · 通过无效', half: ' · 通过减半' }[check.saveOutcome] || ''),
    effectDetail(action),
    describeScaling(item.cardScaling),
  ]
    .filter(Boolean)
    .join(' · ');
}

function resolveAbility(actor, id, getDerived, choice, values) {
  const saved = actor?.system?.actions?.find((a) => a.id === id);
  if (powerReference(id)) return resolvePower(actor, id, getDerived, choice, values);
  const card = saved && abilityFromAction(saved);
  checkCard(card, '没有找到可用的自定义主动卡，请重新读取角色', 'ability_not_learned');
  return resolveAbilityProfile(card, getDerived);
}

function resolveSpell(actor, card) {
  const id = card.ref;
  const choices = spellSources(actor, id);
  const source = card.castingSourceId
    ? choices.find((s) => s.id === card.castingSourceId)
    : choices.length === 1
      ? choices[0]
      : null;
  checkCard(!card.castingSourceId || source, '该施法职业不能登记此法术');
  const info = pf1eSpellMetadata(id);
  // Store a neutral display action. Actual casts ALWAYS use the trusted profile
  // and live casting source, never the numbers on this copy.
  const profile = pf1eSpellProfile(id, {}, { spellLevel: info?.spellLevel });
  const action = normalizeActionDefinition({
    ...profile.action,
    name: info?.name || profile.action.name,
    icon: presets.get(id)?.icon,
    description: profile.gmNotes.join(' '),
  });
  return { profile, action, source, choices };
}

function learnSpell(actor, source, action) {
  const known = source.type === 'spontaneous' ? source.knownSpellIds : source.spellbook;
  if (known.includes(action.id)) return false;
  castingOperation(actor.system, { type: 'casting.learn', castingSourceId: source.id, spellId: action.id });
  return true;
}

// A library reference can register the action without changing a character's
// known spells or preparation slots. Both formats use the same trusted action.
function materialize(actor, card) {
  const { type, ref } = card;
  const spell = type === 'spell' ? resolveSpell(actor, card) : null;
  const action =
    spell?.action ||
    (type === 'weapon'
      ? normalizeActionDefinition(weapon(ref))
      : type === 'maneuver'
        ? maneuverProfile({ id: ref }, actor)
        : abilityAction(card));
  return { action, spell };
}

function compatible(type, action, existing) {
  if (type === 'spell') return existing.category === 'spell';
  if (type === 'weapon') return sameWeapon(action, existing);
  if (type === 'maneuver') return maneuverKey(action.id) === maneuverKey(existing.id);
  return sameAction(action, existing);
}

function install(actor, card, { previous, remove }) {
  const { type, ref } = card;
  const { action, spell } = materialize(actor, card);
  const actions = (actor.system.actions ||= []);
  const index = actions.findIndex(
    (a) => a.id === action.id || (type === 'maneuver' && maneuverKey(a.id) === maneuverKey(ref))
  );
  const existing = actions[index];
  if (previous) {
    checkCard(!linkedCard(actor.system, 'actions', action.id), '请通过持有的通用规则卡调整此动作', 'card_edit_required');
    checkCard(
      type === 'ability' && existing && sameAction(abilityAction(previous), existing),
      '原技能已经变化，请重新打开卡片',
      'document_field_conflict'
    );
  }
  const warnings = [];
  let disposition = existing ? 'skip' : 'add';
  if (remove) {
    actions.splice(index, 1);
    disposition = 'remove';
  } else {
    if (card.cost)
      checkCard(
        resources(actor).some((r) => r.id === card.cost.resourceId),
        '角色缺少所选资源，请先补录或重新绑定'
      );
    if (!existing) {
      checkCard(actions.length < MAX_ACTOR_ACTIONS, '角色动作数量超过 ' + MAX_ACTOR_ACTIONS, 'actor_action_limit');
      actions.push(action);
    } else if (!compatible(type, action, existing)) {
      checkCard(previous, '同 ID 的动作内容不同，请先核对原动作，未覆盖 ' + existing.name, 'document_field_conflict');
      actions[index] = action;
      disposition = 'edit';
    }
    if (spell?.source) {
      if (learnSpell(actor, spell.source, action) && existing) disposition = 'learn';
      if (
        !spell.source.legacy &&
        spell.source.type !== 'spontaneous' &&
        !spell.source.preparedSlots.some((s) => s.spellId === action.id && !s.spent)
      )
        warnings.push('返回游玩后，在「动作与法术」的法术书中点「准备」');
    } else if (spell) {
      warnings.push(
        spell.choices.length ? '多个施法来源，仅添加动作，请选择职业登记' : '没有匹配的施法来源，仅添加动作'
      );
    }
  }
  const profile = spell?.profile;
  const formula =
    spell?.source && pf1eSpellProfile(ref, spell.source, { spellLevel: spellLevelFor(spell.source, ref) });
  const explanation = spell
    ? spell.source
      ? spell.source.name + ' · CL ' + spell.source.casterLevel + ' · ' + spellLevelFor(spell.source, ref) + ' 环'
      : '按施法职业与等级计算'
    : detail(action);
  const markerNote =
    type === 'spell' && spellCardPreset(ref) === 'record'
      ? '自动效果待做，仅登记施法'
      : type === 'spell' && spellCardPreset(ref) === 'helper'
        ? '辅助检定、范围或计时，效果另判'
        : profile?.marker
          ? '含状态标记'
          : '';
  const cost = action.cost;
  const summary = formula
    ? [
        ...formula.action.effects.damage.map((d) => d.damageType + ' ' + d.formula),
        formula.action.effects.healing && '治疗 ' + formula.action.effects.healing,
        formula.definition?.description,
        formula.definition && spellDurationLabel(formula),
        formula.effectOptions && '施放时选择生效方式',
        formula.energyOptions && '施放时选择能量类型',
      ].filter(Boolean)
    : [];
  if (cost?.type === 'resource') {
    const name = resources(actor).find((r) => r.id === cost.resourceId)?.name;
    summary.push((name || cost.resourceId) + ' × ' + cost.amount);
  }
  if (cost?.type === 'ammo') summary.push('弹药 × ' + cost.amount);
  const notes = [...(profile?.gmNotes || []), ...(type === 'maneuver' ? [action.description] : []), ...warnings];
  return {
    name: action.name,
    actionId: existing?.id || action.id,
    disposition,
    automation: profile?.mode || (type === 'maneuver' ? 'assisted' : 'automatic'),
    detail: [types[type], explanation, ...summary, markerNote].filter(Boolean).join(' · '),
    notes,
  };
}

export function createPf1eCards(derive) {
  const passive = createRuleCardService(derive);
  const pack = createCardPackService({
    ruleset: 'pf1e',
    passive: {
      ...passive,
      ...featureCardService(() => catalog('weapon')),
      install(actor, card, { id }) {
        const old = actor.system.features.find((f) => f.ruleCard?.source === card.source && f.name === card.name);
        if (old)
          checkCard(
            JSON.stringify(passive.export(old)) === JSON.stringify(card),
            '同来源被动卡内容不同，未覆盖 ' + card.name,
            'document_field_conflict'
          );
        else {
          const result = applyRuleCardOperation(
            actor,
            { type: 'ruleCard.upsert', card, create: true, cardId: id },
            () => id
          );
          checkCard(result.changed, result.message || '无法新增被动卡', result.blocked);
        }
        return {
          name: card.name,
          disposition: old ? 'skip' : 'add',
          detail: passive.describe(card, actor),
          notes: [],
        };
      },
    },
    active: Object.freeze({
      types,
      syncPowers,
      catalog,
      detail,
      effectDetail,
      parse,
      fromAction,
      install,
      materialize,
      compatible,
      spellSources,
      learnSpell,
      resources,
      resolveAbility,
      maneuverKey,
      defaults: Object.freeze({
        buff: 'pf1e-bless',
        condition: 'pf1e-shaken',
        damage: '挥砍',
        area: '火焰',
        modifier: Object.freeze({ target: 'system.defense.ac', mode: 'add', value: 2, bonusType: 'deflection' }),
      }),
      scalingLabels,
      scalingAbilities,
      scalingLevels,
      scalingPreview,
      previewRows(actor, entries, rows, effects) {
        // Derive once from the completed draft, including passives later in the same file.
        let current;
        for (const [i, card] of entries.entries()) {
          if (card.type !== 'ability' || !card.scaling || rows[i].disposition === 'remove') continue;
          current ||= derive(actor, { effects });
          rows[i].notes.push(scalingPreview(card, current));
        }
      },
      conditions: passive.conditions,
      passiveChoices(actor) {
        return actor.system.features
          .filter((f) => f.ruleCard && !f.ruleCard.itemId)
          .map((f) => passive.export(f))
          .filter((p) => p.changes.every((m) => modifierTargets.some(([path]) => path === m.target)));
      },
      statuses: [...abilityStatuses],
      elements,
      modifierTargets,
      bonuses: passive.bonuses,
      sameIdentity: (a, b) => a.type === 'ability' && b.type === a.type && b.id === a.id,
    }),
  });
  // All grant paths share the portable reference. Only catalogue IDs are
  // eligible. Editable documents cannot provide code or substitute modifiers.
  function binding(category, item, actor) {
    const id = item?.id;
    if (!id) return null;
    if (category === 'features') {
      const card = pack.builtIn.reference({ id });
      if (!card) return null;
      const choice = pack.builtIn.choice(actor, card.ref);
      return { card, ...(choice && { choice }) };
    }
    if (category === 'actions') {
      // Only an unmodified catalogue action can use an approval by reference.
      // Never replace a user's custom action just because its id is familiar.
      const original = lookup(id);
      if (!original) return null;
      const equivalent = item.icon === 'resource:icon.actions.' + id ? { ...item, icon: original.icon } : item;
      if (!sameWeapon(equivalent, original)) return null;
      const card = fromAction(equivalent);
      return card && ['weapon','maneuver'].includes(card.type) ? { card } : null;
    }
    if (category === 'spells' && spellAutomation(id)) {
      const sources = actor ? spellSources(actor, id) : [];
      const choice = sources.length > 1 && {
        label: '施法职业',
        key: 'castingSourceId',
        options: sources.map((s) => [s.id, s.name]),
      };
      return { card: asEntry('spell', id), ...(choice && { choice }) };
    }
    return null;
  }
  function grant(actor, category, item, options = {}) {
    const resource = binding(category, item, actor);
    const keys = Object.keys(options);
    if (!resource) {
      checkCard(!keys.length, '此资源没有可选的内置规则');
      return null;
    }
    checkCard(
      keys.every((key) => ['choice', 'castingSourceId', 'weaponActionId'].includes(key)),
      '不支持的规则选项'
    );
    const card = { ...resource.card, ...options };
    const result = pack.preview(actor, pack.wrap([card]));
    return { operation: pack.operation(result.pack), ...result };
  }
  return Object.freeze({ ...passive, pack, binding, grant });
}
