import { ACTION_TARGETING_MODES, ACTION_CHECK_KINDS } from '../actions/model.js';

// A presentation declaration can select derived values, never write arbitrary
// paths or supply executable operations. The rule still owns all mechanics.
const slots = ['overview', 'checks', 'actions', 'inventory', 'features', 'status'];
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' ? value.trim() : '';
const safeKey = value => /^[\p{L}\p{N}_:-][\p{L}\p{N}_.:-]{0,119}$/u.test(value)
  && !['__proto__', 'prototype', 'constructor'].includes(value);
function requireUi(ok, field) {
  if (!ok) throw new TypeError('无效的规则界面配置 ' + field);
}
function path(value) {
  const name = string(value), parts = name.split('.');
  requireUi(parts.length <= 10 && parts.every(safeKey), 'path');
  return name;
}
function read(value, key) {
  for (const part of key.split('.')) {
    if ((!object(value) && !Array.isArray(value)) || !Object.hasOwn(value, part)) return;
    value = value[part];
  }
  return value;
}

function entries(items = [], field, build) {
  requireUi(Array.isArray(items) && items.length <= 4096, field);
  const used = new Set();
  return Object.freeze(items.map(item => {
    const id = string(item?.id);
    requireUi(object(item) && safeKey(id) && !used.has(id), field);
    used.add(id);
    return Object.freeze({ id, icon: string(item.icon), ...build(item, id) });
  }));
}

export function prepareRuleLayout(layout) {
  if (layout == null) return null;
  requireUi(object(layout) && layout.tabs?.length, 'tabs');
  const label = item => {
    const label = string(item.label) || string(item.name);
    requireUi(label, 'label');
    return { label };
  };
  const tabs = entries(layout.tabs, 'tabs', (item, id) => {
    requireUi(slots.includes(id), 'tabs');
    return label(item);
  });
  const tab = (item, fallback) => {
    const key = string(item.tab) || fallback;
    requireUi(tabs.some(t => t.id === key), key);
    return key;
  };
  const abilities = (source, fallback) => entries(layout[source], source, item => {
    const packId = string(item.packId), cardId = string(item.cardId);
    requireUi(!packId && !cardId || safeKey(packId) && safeKey(cardId), 'packId/cardId');
    return { name: string(item.name), description: string(item.description), tab: tab(item, fallback),
      ...(packId && { packId, cardId }) };
  });
  const aliases = layout.aliases ?? {};
  requireUi(object(aliases), 'aliases');
  return Object.freeze({
    tabs,
    aliases: Object.freeze(Object.fromEntries(Object.entries(aliases).map(([key, value]) => {
      requireUi(safeKey(key) && string(value), 'aliases');
      return [key, string(value)];
    }))),
    fields: entries(layout.fields, 'fields', item => ({ ...label(item), tab: tab(item, 'overview'), path: path(item.path) })),
    forms: entries(layout.forms, 'forms', label),
    formPath: path(layout.formPath ?? 'form'),
    resources: entries(layout.resources, 'resources', item => {
      if (item.color != null) requireUi(/^#[a-f0-9]{6}$/i.test(item.color), 'color');
      return { ...label(item), editable: item.editable === true, ...(item.color && { color: item.color }) };
    }),
    skills: abilities('skills', 'checks'),
    passives: abilities('passives', 'features'),
  });
}

export function prepareCastOptions(hud) {
  const options = {};
  for (const [key, allowed] of [
    ['targetModes', ACTION_TARGETING_MODES],
    ['checkKinds', ACTION_CHECK_KINDS],
  ]) {
    if (hud[key] == null) continue;
    requireUi(Array.isArray(hud[key]) && hud[key].every(item => allowed.includes(item)), key);
    options[key] = Object.freeze([...new Set(hud[key])]);
  }
  if (hud.castPresets != null) options.castPresets = entries(hud.castPresets, 'castPresets', item => {
    const { checkBonus = 0, damageBonus = 0 } = item;
    requireUi(string(item.label) && [checkBonus, damageBonus].every(Number.isSafeInteger), 'castPresets');
    return { label: string(item.label), checkBonus, damageBonus };
  });
  return options;
}

const index = list => new Map(Array.isArray(list) ? list.filter(object).map(row => [row.id, row]) : []);
export function rulePanel(ruleset, derived, { gm = false } = {}) {
  const layout = ruleset?.ui?.layout;
  if (!layout) return null;
  const capabilities = ruleset.capabilities ?? {};
  const fields = layout.fields.flatMap(item => {
    const value = read(derived, item.path);
    return typeof value === 'string' || Number.isFinite(value) || typeof value === 'boolean' ? [{ ...item, value }] : [];
  });
  const pools = index(derived?.resources);
  const resources = capabilities.resources ? layout.resources.flatMap(item => {
    const pool = pools.get(item.id);
    if (!pool || !Number.isFinite(pool.current) || !Number.isFinite(pool.max)) return [];
    return [{ ...item, current: pool.current, max: pool.max, editable: capabilities.runtime && item.editable }];
  }) : [];
  const current = read(derived, layout.formPath);
  const forms = capabilities.forms && layout.forms.some(item => item.id === current)
    ? layout.forms.map(item => ({ ...item, active: item.id === current })) : [];
  const abilities = source => {
    const byId = index(derived?.[source]);
    return layout[source].flatMap(item => {
      const native = byId.get(item.id);
      if (!native) return [];
      const name = item.name || string(native.name);
      if (!name) return [];
      const pool = resources.find(row => row.id === native.resourceId);
      const valid = Number.isFinite(native.cost) && native.cost >= 0;
      const hasCost = valid && pool;
      const usable = gm && source === 'skills' && capabilities.runtime &&
        (native.cost == null || (hasCost && native.cost <= pool.current));
      return [{ ...item, name, description: item.description || string(native.description), usable: !!usable,
        ...(hasCost && { cost: native.cost, resourceId: pool.id, resourceLabel: pool.label }) }];
    });
  };
  return { tabs: layout.tabs, aliases: layout.aliases, fields, resources, forms,
    skills: abilities('skills'), passives: abilities('passives') };
}

// This is a UI guard only. The world and server validate permission, target,
// resource balance and the resulting actor against the current revision.
export function ruleControl(panel, kind, id, amount) {
  if (!panel) return null;
  if (kind === 'skill' && panel.skills.some(row => row.id === id && row.usable)) return { type: 'skill.use', skillId: id };
  if (kind === 'form' && panel.forms.some(row => row.id === id && !row.active)) return { type: 'variant.set', variantId: id };
  if (kind === 'resource' && (amount === 1 || amount === -1)) {
    const row = panel.resources.find(item => item.id === id);
    if (row?.editable && row.current + amount >= 0 && row.current + amount <= row.max) {
      return { type: 'resource.step', resourceId: id, amount };
    }
  }
  return null;
}
