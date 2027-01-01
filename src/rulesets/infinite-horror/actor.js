import { applyHudLayoutOperation, HUD_OPERATIONS, normalizeHudPreferences } from '../../actor/hud-layout.js';
import { steppedResourceValue } from '../../actor/resource-step.js';
import { normalizeWeaponSpec } from '../../actor/weapon-ammo.js';
import { MAX_ACTOR_ACTIONS, validateActionDefinition } from '../../actions/model.js';
import { INFINITE_HORROR_SKILL_PRESETS } from './ui-config.js';
import { adjustSkill } from './sheet-checks.js';
import { INFINITE_HORROR_BAD_STATUS_DEFS, INFINITE_HORROR_RESOURCE_DEFS } from './definitions.js';
import { INFINITE_HORROR_HEALTH } from './health.js';
import {
  INFINITE_HORROR_DETECTION_SENSES,
  normalizeInfiniteHorrorDetection,
  normalizeInfiniteHorrorDetectionOverride,
  resolveInfiniteHorrorDetection,
} from './detection.js';
import {
  aggregateTypedBonuses,
  formatBonusCalculationSummary,
  normalizeBonusType,
} from '../../status/bonus-stacking.js';

export const INFINITE_HORROR_ACTOR_SYSTEM_VERSION = 3;

const clone = structuredClone;

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function text(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function identifier(value, fallback) {
  return text(value == null ? '' : String(value), fallback);
}

function defaultIdFactory(prefix) {
  const value = globalThis.crypto?.randomUUID?.()
    || `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `${prefix}-${value}`;
}

function mergeValue(base, patch) {
  if (patch === undefined) return clone(base);
  if (Array.isArray(patch)) return clone(patch);
  if (!patch || typeof patch !== 'object') return clone(patch);
  const result = base && typeof base === 'object' && !Array.isArray(base) ? clone(base) : {};
  for (const [key, value] of Object.entries(patch)) result[key] = mergeValue(result[key], value);
  return result;
}

function normalizeImportedCard(input = {}) {
  const source = object(input);
  return {
    formName: text(source.formName, '默认形态'),
    identity: { ...object(source.identity), name: text(source.identity?.name, '未命名角色') },
    description: clone(object(source.description)),
    resources: clone(object(source.resources)),
    attributes: Array.isArray(source.attributes) ? clone(source.attributes) : [],
    checks: {
      skills: Array.isArray(source.checks?.skills) ? clone(source.checks.skills) : [],
      saves: Array.isArray(source.checks?.saves) ? clone(source.checks.saves) : [],
    },
    badStatuses: Array.isArray(source.badStatuses) ? clone(source.badStatuses) : [],
    combat: {
      ...clone(object(source.combat)),
      attacks: Array.isArray(source.combat?.attacks) ? clone(source.combat.attacks) : [],
      defenses: Array.isArray(source.combat?.defenses) ? clone(source.combat.defenses) : [],
    },
    detection: normalizeInfiniteHorrorDetection(source.detection, { configured: source.detection?.configured === true }),
    tokenAppearance: {
      ...clone(object(source.tokenAppearance)),
      color: text(source.tokenAppearance?.color, '#3d9b63'),
      scale: finite(source.tokenAppearance?.scale, 1) || 1,
    },
    source: clone(object(source.source)),
    avatarDataUrl: typeof source.avatarDataUrl === 'string' ? source.avatarDataUrl : null,
  };
}

function emptyBadStatuses() {
  return INFINITE_HORROR_BAD_STATUS_DEFS.map(definition => ({
    id: definition.id,
    name: definition.name,
    light: 0,
    severe: 0,
    destruction: 0,
  }));
}

function migratedBadStatuses(form) {
  if (Array.isArray(form?.badStatuses) && form.badStatuses.length) return clone(form.badStatuses);
  const saves = Array.isArray(form?.checks?.saves) ? form.checks.saves : [];
  const thresholds = saves.filter(item => Number.isFinite(Number(item?.light))
    && Number.isFinite(Number(item?.severe))
    && Number.isFinite(Number(item?.devastating)));
  if (!thresholds.length) return emptyBadStatuses();
  return INFINITE_HORROR_BAD_STATUS_DEFS.map(definition => {
    const threshold = thresholds[definition.group] || {};
    return {
      id: definition.id,
      name: definition.name,
      light: Math.max(0, finite(threshold.light)),
      severe: Math.max(0, finite(threshold.severe)),
      destruction: Math.max(0, finite(threshold.devastating)),
    };
  });
}

function normalizeForm(raw = {}) {
  const form = clone(object(raw));
  const saves = Array.isArray(form.checks?.saves) ? clone(form.checks.saves) : [];
  const savesWereThresholds = saves.some(item => item && typeof item === 'object'
    && 'light' in item && 'severe' in item && 'devastating' in item);
  const resourceBases = clone(object(form.resourceBases));
  const legacyHpBase = clone(object(resourceBases.hp));
  const healthBase = clone(object(form.healthBase));
  delete resourceBases.hp;

  form.id = identifier(form.id, defaultIdFactory('form'));
  form.name = text(form.name, '默认形态');
  form.avatarDataUrl = typeof form.avatarDataUrl === 'string' ? form.avatarDataUrl : null;
  form.identity = { ...object(form.identity), name: text(form.identity?.name, '未命名角色') };
  form.description = clone(object(form.description));
  form.healthBase = {
    ...healthBase,
    baseMax: Math.max(0, finite(healthBase.baseMax ?? healthBase.max ?? legacyHpBase.baseMax ?? legacyHpBase.max)),
  };
  form.resourceBases = resourceBases;
  form.attributes = Array.isArray(form.attributes) ? clone(form.attributes) : [];
  form.checks = {
    ...clone(object(form.checks)),
    skills: Array.isArray(form.checks?.skills) ? clone(form.checks.skills) : [],
    saves: savesWereThresholds ? [] : saves,
  };
  form.badStatuses = migratedBadStatuses(raw);
  form.detection = normalizeInfiniteHorrorDetection(form.detection, {
    configured: raw.detection?.configured === true,
  });
  form.combat = {
    ...clone(object(form.combat)),
    attacks: Array.isArray(form.combat?.attacks) ? clone(form.combat.attacks) : [],
    defenses: Array.isArray(form.combat?.defenses) ? clone(form.combat.defenses) : [],
  };
  form.tokenAppearance = {
    ...clone(object(form.tokenAppearance)),
    color: text(form.tokenAppearance?.color, '#3d9b63'),
    scale: finite(form.tokenAppearance?.scale, 1) || 1,
  };
  form.source = clone(object(form.source));
  return form;
}

function formFromImport(imported, { variantId, variantName, idFactory = defaultIdFactory } = {}) {
  const card = normalizeImportedCard(imported);
  const resourceBases = {};
  for (const definition of INFINITE_HORROR_RESOURCE_DEFS) {
    resourceBases[definition.id] = {
      id: definition.id,
      name: definition.name,
      kind: definition.kind,
      baseMax: Math.max(0, finite(card.resources?.[definition.id]?.max ?? card.resources?.[definition.id])),
    };
  }
  return normalizeForm({
    id: identifier(variantId, idFactory('form')),
    name: text(variantName, card.formName),
    avatarDataUrl: card.avatarDataUrl,
    identity: card.identity,
    description: card.description,
    healthBase: {
      baseMax: Math.max(0, finite(card.resources?.hp?.max ?? card.resources?.hp)),
    },
    resourceBases,
    attributes: card.attributes,
    checks: card.checks,
    badStatuses: card.badStatuses.length ? card.badStatuses : emptyBadStatuses(),
    combat: card.combat,
    detection: { ...card.detection, configured: card.detection.configured === true },
    tokenAppearance: card.tokenAppearance,
    source: card.source,
  });
}

function initialRuntime(form) {
  const resources = {};
  for (const definition of INFINITE_HORROR_RESOURCE_DEFS) {
    const maximum = Math.max(0, finite(form.resourceBases?.[definition.id]?.baseMax));
    resources[definition.id] = { current: maximum, maxOverride: null, policy: 'preserve' };
  }
  const badStatuses = Object.fromEntries((form.badStatuses || []).map(status => [status.id, 0]));
  const hpMax = Math.max(0, finite(form.healthBase?.baseMax));
  return {
    resources,
    customResources: [],
    attributeAdjustments: {},
    detectionOverrides: {},
    badStatuses,
    health: INFINITE_HORROR_HEALTH.createRuntime({
      mode: INFINITE_HORROR_HEALTH.defaultModeForSource(form.source?.type),
      max: hpMax,
      simpleCurrent: hpMax,
    }),
  };
}

export function createInfiniteHorrorActorFromImport(imported, context = {}) {
  const card = normalizeImportedCard(imported);
  const form = formFromImport(card, context);
  return {
    name: text(context.name, card.identity.name),
    img: card.avatarDataUrl,
    prototypeToken: {
      texture: { src: card.avatarDataUrl },
      color: card.tokenAppearance.color,
      diameterMeters: 1,
      showName: true,
    },
    system: {
      schemaVersion: INFINITE_HORROR_ACTOR_SYSTEM_VERSION,
      currentFormId: form.id,
      forms: [form],
      runtime: initialRuntime(form),
    },
  };
}

export function createDefaultInfiniteHorrorActor(context = {}) {
  const created = createInfiniteHorrorActorFromImport({
    formName: '默认形态',
    identity: { name: text(context.name, '新角色') },
    description: {},
    resources: {},
    attributes: [],
    checks: { skills: [], saves: [] },
    badStatuses: [],
    combat: { attacks: [], defenses: [] },
    tokenAppearance: { color: '#3d9b63', scale: 1 },
    source: { type: 'manual' },
  }, context);
  created.prototypeToken.diameterMeters = context.diameterMeters ?? 1.5;
  if (created.prototypeToken.diameterMeters === 1.5) created.prototypeToken.sizeProfileVersion = 2;
  return created;
}

// Keep the manual MCP actor payload identical to older clients. Canonical
// normalization still happens in the controlled actor.upsert transaction.
export function createManualSystem({ formId, maxHp, currentHp, color, actorName }) {
  return {
    schemaVersion: 3,
    currentFormId: formId,
    forms: [{
      id: formId,
      name: '默认形态',
      identity: { name: actorName },
      description: {},
      healthBase: { baseMax: maxHp },
      resourceBases: {},
      attributes: [],
      checks: { skills: [], saves: [] },
      badStatuses: [],
      combat: { attacks: [], defenses: [] },
      tokenAppearance: { color, scale: 1 },
      source: { type: 'manual' },
    }],
    runtime: {
      resources: {},
      customResources: [],
      attributeAdjustments: {},
      detectionOverrides: {},
      badStatuses: {},
      health: {
        mode: 'simple',
        current: currentHp,
        maxOverride: null,
        wounds: { bashing: 0, lethal: 0, aggravated: 0 },
      },
    },
  };
}

export function copyInfiniteHorrorTemplateSystem(actor) {
  const system = normalizeInfiniteHorrorSystem(actor.system);
  const form = system.forms.find(item => item.id === system.currentFormId) || system.forms[0];
  if (!form) throw Object.assign(new Error('Template form is missing'), { code: 'template_form_missing' });
  const initial = initialRuntime(form);
  const health = system.runtime.health;
  const maximum = health.maxOverride ?? form.healthBase.baseMax;
  initial.health = { ...health, ...INFINITE_HORROR_HEALTH.createRuntime({ mode: health.mode, max: maximum, simpleCurrent: maximum }), maxOverride: health.maxOverride };
  for (const [id, resource] of Object.entries(initial.resources)) {
    const prior = system.runtime.resources[id] || {};
    initial.resources[id] = { ...prior, ...resource, maxOverride: prior.maxOverride ?? null, current: prior.maxOverride ?? resource.current };
  }
  const customResources = system.runtime.customResources.map(resource => ({
    ...clone(resource), current: Math.max(0, finite(resource.max)),
  }));
  return { ...system, runtime: { ...system.runtime, ...initial, customResources } };
}

export function migrateInfiniteHorrorActor(rawActor = {}) {
  const actor = object(rawActor);
  const existing = clone(object(actor.system));
  if (Array.isArray(actor.forms)) existing.forms = clone(actor.forms);
  if (actor.currentFormId != null) existing.currentFormId = actor.currentFormId;
  if (actor.runtime && typeof actor.runtime === 'object') {
    existing.runtime = mergeValue(existing.runtime, actor.runtime);
  }
  const forms = Array.isArray(existing.forms) ? existing.forms : [];
  const current = forms.find(form => String(form?.id) === String(existing.currentFormId)) || forms[0] || null;
  const hasImg = Object.prototype.hasOwnProperty.call(actor, 'img');
  const hasPrototype = Object.prototype.hasOwnProperty.call(actor, 'prototypeToken');
  const img = hasImg ? actor.img : (actor.avatarDataUrl ?? current?.avatarDataUrl ?? null);
  const prototypeToken = hasPrototype ? clone(actor.prototypeToken) : {
    texture: { src: img },
    color: text(current?.tokenAppearance?.color, '#3d9b63'),
    diameterMeters: 1,
    showName: true,
  };
  return { name: text(actor.name, '未命名角色'), img, prototypeToken, system: existing };
}

function currentFormFromSystem(system) {
  const forms = Array.isArray(system?.forms) ? system.forms : [];
  return forms.find(form => String(form?.id) === String(system?.currentFormId)) || forms[0] || null;
}

const IH_FEATURE_PREFIX = Object.freeze({
  bloodline: '血统',
  geneLock: '基因锁',
  feat: '专长',
  trait: '特质',
  background: '背景',
});
const IH_ITEM_CATEGORIES = new Set(['gear', 'consumable', 'magic', 'valuable', 'weapon', 'ammo']);
const IH_ITEM_PREFIX = Object.freeze({
  magic: '主神物品',
  gear: '装备',
  consumable: '消耗品',
  valuable: '贵重物品',
  weapon: '武器',
  ammo: '弹药',
});

function normalizeInfiniteHorrorModifier(raw = {}, index = 0) {
  const src = object(raw);
  const target = canonicalizeInfiniteHorrorAttributePath(src.target);
  if (!target) return null;
  return {
    id: identifier(src.id, `mod-${index + 1}`),
    target,
    value: finite(src.value, 0),
    bonusType: normalizeBonusType(src.bonusType) || 'untyped',
    mode: src.mode === 'set' ? 'set' : 'add',
    label: text(src.label, ''),
  };
}

function normalizeInfiniteHorrorModifiers(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(item => item && typeof item === 'object')
    .map((item, index) => normalizeInfiniteHorrorModifier(item, index))
    .filter(Boolean);
}

function normalizeInfiniteHorrorFeatures(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = identifier(item.id, `feature-${index + 1}`);
    const category = text(item.category, 'feat');
    return {
      id,
      category,
      name: text(item.name, id),
      description: typeof item.description === 'string' ? item.description : '',
      enabled: item.enabled !== false,
      modifiers: normalizeInfiniteHorrorModifiers(item.modifiers),
    };
  });
}

function normalizeInfiniteHorrorCharges(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const max = Math.max(0, Math.trunc(finite(raw.max, 0)));
  if (max <= 0) return null;
  const current = Math.min(max, Math.max(0, Math.trunc(finite(raw.current ?? max, max))));
  return { current, max };
}

function normalizeInfiniteHorrorInventory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object').map((item, index) => {
    const id = identifier(item.id, `item-${index + 1}`);
    const category = IH_ITEM_CATEGORIES.has(String(item.category)) ? String(item.category) : 'gear';
    const actionId = text(item.actionId, '') || null;
    const usable = typeof item.usable === 'boolean' ? item.usable : category === 'consumable';
    const charges = normalizeInfiniteHorrorCharges(item.charges);
    const useEffect = typeof item.useEffect === 'string' ? item.useEffect.trim() : '';
    const icon = typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : '';
    const iconTone = typeof item.iconTone === 'string' && item.iconTone.trim() ? item.iconTone.trim() : '';
    const weapon = normalizeWeaponSpec(item.weapon);
    const light = item.lighting ?? item.lightSource;
    return {
      id,
      name: text(item.name, id),
      category,
      quantity: Math.max(0, Math.trunc(finite(item.quantity, 1))),
      weight: Math.max(0, finite(item.weight, 0)),
      valuePoints: Math.max(0, finite(item.valuePoints ?? item.valueGp, 0)),
      equipped: item.equipped === true,
      usable,
      ...(item.unlimited === true ? { unlimited: true } : {}),
      charges,
      useEffect,
      description: typeof item.description === 'string' ? item.description : '',
      ...(actionId ? { actionId } : {}),
      ...(icon ? { icon } : {}),
      ...(iconTone ? { iconTone } : {}),
      ...(typeof item.isPrimary === 'boolean' ? { isPrimary: item.isPrimary } : {}),
      ...(weapon ? { weapon } : {}),
      ...(light && typeof light === 'object' && !Array.isArray(light)
        ? { lighting: { ...clone(light), lit: (light.lit ?? item.lightActive) === true } } : {}),
      modifiers: normalizeInfiniteHorrorModifiers(item.modifiers),
    };
  });
}

function computeInfiniteHorrorEncumbrance(inventory = [], attributes = []) {
  let rawWeight = 0;
  let itemCount = 0;
  let equippedCount = 0;
  for (const item of (Array.isArray(inventory) ? inventory : [])) {
    if (!item || typeof item !== 'object') continue;
    const qty = Math.max(0, Math.trunc(finite(item.quantity, 0)));
    const weight = Math.max(0, finite(item.weight, 0));
    rawWeight += qty * weight;
    itemCount += qty;
    if (item.equipped === true && qty > 0) equippedCount += 1;
  }
  const totalWeight = Math.round(rawWeight * 100) / 100;
  const strAttr = (Array.isArray(attributes) ? attributes : []).find(attr => {
    const id = String(attr?.id || '').toLowerCase();
    return id === 'strength' || id === 'str';
  });
  if (!strAttr) {
    return { totalWeight, itemCount, equippedCount, lightMax: null, mediumMax: null, heavyMax: null, loadLevel: 'light' };
  }
  const heavyMax = Math.max(0, Math.floor(finite(strAttr.value, 0) * 15));
  const lightMax = Math.floor(heavyMax / 3);
  const mediumMax = Math.floor((heavyMax * 2) / 3);
  let loadLevel = 'light';
  if (totalWeight > heavyMax) loadLevel = 'overloaded';
  else if (totalWeight > mediumMax) loadLevel = 'heavy';
  else if (totalWeight > lightMax) loadLevel = 'medium';
  return { totalWeight, itemCount, equippedCount, lightMax, mediumMax, heavyMax, loadLevel };
}

export function normalizeInfiniteHorrorSystem(rawSystem = {}) {
  const source = clone(object(rawSystem));
  const forms = Array.isArray(source.forms) ? source.forms.filter(Boolean).map(normalizeForm) : [];
  const current = forms.find(form => String(form.id) === String(source.currentFormId)) || forms[0] || null;
  const runtimeSource = clone(object(source.runtime));
  const resources = clone(object(runtimeSource.resources));
  const legacyHp = clone(object(resources.hp));
  const badStatuses = clone(object(runtimeSource.badStatuses));

  for (const form of forms) {
    for (const status of form.badStatuses || []) {
      if (badStatuses[status.id] === undefined) badStatuses[status.id] = 0;
    }
  }
  for (const definition of INFINITE_HORROR_RESOURCE_DEFS) {
    const maximum = Math.max(0, finite(current?.resourceBases?.[definition.id]?.baseMax));
    const existing = object(resources[definition.id]);
    resources[definition.id] = {
      ...clone(existing),
      current: finite(existing.current, maximum),
      maxOverride: existing.maxOverride === null || existing.maxOverride === undefined
        ? null
        : Math.max(0, finite(existing.maxOverride)),
      policy: text(existing.policy, 'preserve'),
    };
  }
  delete resources.hp;

  const hpBaseMax = Math.max(0, finite(current?.healthBase?.baseMax));
  const hasHealthRuntime = runtimeSource.health && typeof runtimeSource.health === 'object'
    && !Array.isArray(runtimeSource.health);
  const rawHealth = hasHealthRuntime ? clone(runtimeSource.health) : null;
  const rawHealthMaxOverride = rawHealth?.maxOverride === null || rawHealth?.maxOverride === undefined
    ? null
    : Math.max(0, finite(rawHealth.maxOverride));
  const legacyHpMaxOverride = legacyHp.maxOverride === null || legacyHp.maxOverride === undefined
    ? null
    : Math.max(0, finite(legacyHp.maxOverride));
  const hpMaxOverride = hasHealthRuntime ? rawHealthMaxOverride : legacyHpMaxOverride;
  const hpMax = hpMaxOverride ?? hpBaseMax;
  const hpCurrent = finite(legacyHp.current, hpMax);
  // StatusDefinition effects live outside Actor.system, so persistence normalization
  // must not truncate runtime Health using only the unmodified form maximum.
  // Preserve enough storage capacity for the existing runtime; resolution below
  // will clamp the visible/mechanical state against the current effect-aware max.
  const storedWounds = object(rawHealth?.wounds);
  const healthStorageMax = Math.max(
    hpMax,
    hpCurrent,
    finite(rawHealth?.current),
    finite(storedWounds.bashing) + finite(storedWounds.lethal) + finite(storedWounds.aggravated),
  );

  const features = normalizeInfiniteHorrorFeatures(source.features);
  const inventory = normalizeInfiniteHorrorInventory(source.inventory);

  return {
    ...source,
    schemaVersion: INFINITE_HORROR_ACTOR_SYSTEM_VERSION,
    currentFormId: current?.id || null,
    forms,
    ...(source.features !== undefined || features.length ? { features } : {}),
    ...(source.inventory !== undefined || inventory.length ? { inventory } : {}),
    ...normalizeHudPreferences(source),
    runtime: {
      ...runtimeSource,
      resources,
      customResources: Array.isArray(runtimeSource.customResources)
        ? runtimeSource.customResources.filter(item => item && typeof item === 'object').map(item => {
          const cloned = clone(item);
          const color = typeof cloned.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(cloned.color.trim())
            ? cloned.color.trim() : undefined;
          const effect = ['liquid', 'energy', 'flame', 'calm'].includes(String(cloned.effect || ''))
            ? String(cloned.effect) : undefined;
          if (color) cloned.color = color; else delete cloned.color;
          if (effect) cloned.effect = effect; else delete cloned.effect;
          if (cloned.showInHud !== undefined) cloned.showInHud = cloned.showInHud !== false;
          return cloned;
        })
        : [],
      attributeAdjustments: clone(object(runtimeSource.attributeAdjustments)),
      detectionOverrides: normalizeInfiniteHorrorDetectionOverride(runtimeSource.detectionOverrides),
      badStatuses,
      health: INFINITE_HORROR_HEALTH.normalizeRuntime(rawHealth, {
        defaultMode: INFINITE_HORROR_HEALTH.defaultModeForSource(current?.source?.type),
        max: healthStorageMax,
        simpleCurrent: hpCurrent,
        legacyMaxOverride: hasHealthRuntime ? null : legacyHpMaxOverride,
      }),
    },
  };
}

function explicitInstanceDelta(baseActor, resolvedActor, context = {}) {
  const prior = clone(object(context.currentDelta));
  const system = normalizeInfiniteHorrorSystem(resolvedActor?.system || baseActor?.system);
  const delta = { ...prior };
  delete delta.id;
  delete delta.name;
  delete delta.img;
  delete delta.prototypeToken;
  delete delta.type;
  delete delta.partyId;
  const baseSystem = normalizeInfiniteHorrorSystem(baseActor?.system);
  const extraDelta = {};
  if (JSON.stringify(system.features || []) !== JSON.stringify(baseSystem.features || [])) {
    extraDelta.features = clone(system.features || []);
  }
  if (JSON.stringify(system.inventory || []) !== JSON.stringify(baseSystem.inventory || [])) {
    extraDelta.inventory = clone(system.inventory || []);
  }
  // Runtime actor edits and direct action edits must resolve to the same
  // per-token action list. Never copy the template's form data into a delta.
  if (Array.isArray(system.actions) && JSON.stringify(system.actions) !== JSON.stringify(baseSystem.actions || [])) {
    extraDelta.actions = clone(system.actions);
  }
  delta.system = {
    ...clone(object(prior.system)),
    ...extraDelta,
    currentFormId: system.currentFormId,
    runtime: clone(system.runtime),
  };
  delete delta.system.forms;
  delete delta.system.schemaVersion;
  delta.effects = clone(Array.isArray(resolvedActor?.effects) ? resolvedActor.effects : []);
  return delta;
}

function resolvedInstanceActor(baseActor, delta) {
  const actor = mergeValue(baseActor, object(delta));
  actor.id = baseActor.id;
  actor.system = normalizeInfiniteHorrorSystem(actor.system);
  const derived = deriveInfiniteHorrorActor(actor, { effects: actor.effects });
  const max = Math.max(0, finite(derived?.health?.max));
  actor.system.runtime.health = INFINITE_HORROR_HEALTH.normalizeRuntime(actor.system.runtime.health, {
    defaultMode: INFINITE_HORROR_HEALTH.defaultModeForSource(derived?.form?.source?.type),
    max,
    simpleCurrent: max,
  });
  return actor;
}

export function createInfiniteHorrorInstanceDelta(baseActor) {
  return explicitInstanceDelta(baseActor, baseActor);
}

export function normalizeInfiniteHorrorInstanceDelta(baseActor, delta, context = {}) {
  const actor = resolvedInstanceActor(baseActor, delta);
  return explicitInstanceDelta(baseActor, actor, { ...context, currentDelta: delta });
}

export function infiniteHorrorInstanceDeltaFromResolved(baseActor, resolvedActor, context = {}) {
  return normalizeInfiniteHorrorInstanceDelta(
    baseActor,
    explicitInstanceDelta(baseActor, resolvedActor, context),
    context,
  );
}

export function infiniteHorrorTemplateFingerprint(actor) {
  const value = clone(object(actor));
  const system = clone(object(value.system));
  delete system.currentFormId;
  delete system.runtime;
  value.system = system;
  delete value.effects;
  return value;
}

export function validateInfiniteHorrorSystem(system) {
  const errors = [];
  if (Number(system?.schemaVersion) !== INFINITE_HORROR_ACTOR_SYSTEM_VERSION) {
    errors.push(`system.schemaVersion must be ${INFINITE_HORROR_ACTOR_SYSTEM_VERSION}`);
  }
  if (!Array.isArray(system?.forms)) errors.push('system.forms must be an array');
  if (!system?.runtime || typeof system.runtime !== 'object' || Array.isArray(system.runtime)) {
    errors.push('system.runtime must be an object');
  }
  if (system?.currentFormId != null
    && !system.forms?.some(form => String(form?.id) === String(system.currentFormId))) {
    errors.push('system.currentFormId must reference an existing form');
  }
  if (system?.runtime?.resources?.hp !== undefined) {
    errors.push('system.runtime.resources.hp is legacy-only; current HP belongs to system.runtime.health');
  }
  if (system?.forms?.some(form => form?.resourceBases?.hp !== undefined)) {
    errors.push('form.resourceBases.hp is legacy-only; base HP belongs to form.healthBase');
  }
  return errors;
}

export function canonicalizeInfiniteHorrorAttributePath(path) {
  let value = String(path || '');
  if (!value.startsWith('system.')
    && (value.startsWith('resources.') || value.startsWith('attributes.') || value.startsWith('health.'))) {
    value = `system.${value}`;
  }
  // Legacy Buffs may still target the retired HP Resource maximum. Keep this
  // single read-only resolution alias until persisted definitions are migrated.
  if (value === 'system.resources.hp.max') return 'system.health.max';
  return value;
}

function formatInfinitePassiveLabel(prefix, entryLabel, ownerName) {
  const base = text(entryLabel, text(ownerName, prefix));
  if (!prefix) return base;
  if (base.startsWith(`${prefix}·`)) return base;
  return `${prefix}·${base}`;
}

function passiveInfiniteSourcesFor(actor, canonicalTarget) {
  const system = actor?.system;
  if (!system || typeof system !== 'object') return [];
  const result = [];
  const pushMod = (sourceId, label, mod, priority) => {
    const modTarget = canonicalizeInfiniteHorrorAttributePath(mod?.target);
    if (modTarget !== canonicalTarget) return;
    const entry = {
      sourceId,
      label,
      priority,
      mode: mod?.mode === 'set' ? 'set' : 'add',
      value: finite(mod?.value, 0),
      enabled: true,
      target: modTarget,
    };
    const bonusType = normalizeBonusType(mod?.bonusType);
    if (bonusType) entry.bonusType = bonusType;
    result.push(entry);
  };
  if (Array.isArray(system.features)) {
    for (const feat of system.features) {
      if (!feat || feat.enabled === false || !Array.isArray(feat.modifiers)) continue;
      const prefix = IH_FEATURE_PREFIX[feat.category] || '专长';
      for (const mod of feat.modifiers) {
        pushMod(`feature:${feat.id}:${mod.id}`, formatInfinitePassiveLabel(prefix, mod.label, feat.name), mod, -25);
      }
    }
  }
  if (Array.isArray(system.inventory)) {
    for (const item of system.inventory) {
      if (!item || item.equipped !== true || Math.trunc(finite(item.quantity, 0)) <= 0 || !Array.isArray(item.modifiers)) continue;
      const prefix = IH_ITEM_PREFIX[item.category] || '装备';
      for (const mod of item.modifiers) {
        pushMod(`item:${item.id}:${mod.id}`, formatInfinitePassiveLabel(prefix, mod.label, item.name), mod, -20);
      }
    }
  }
  return result;
}

function calculationEffectSources(actor, target, context = {}) {
  const canonicalTarget = canonicalizeInfiniteHorrorAttributePath(target);
  const effects = Array.isArray(context.effects) ? context.effects : (Array.isArray(actor?.effects) ? actor.effects : []);
  const statusSources = effects
    .flatMap(effect => (effect.changes || []).map(change => {
      const entry = {
        sourceId: String(effect.id || effect.definitionId || effect.statusId || ''),
        label: text(effect.label || effect.name || effect.definitionId || effect.statusId, 'Status'),
        priority: finite(change?.priority ?? effect?.priority, 0),
        mode: String(change?.mode || 'add'),
        value: change?.mode === 'add'
          ? finite(change?.value) * Math.max(1, Math.floor(finite(effect?.stacks, 1)))
          : change?.value,
        enabled: effect?.enabled !== false,
        target: canonicalizeInfiniteHorrorAttributePath(change?.target),
      };
      const bonusType = normalizeBonusType(change?.bonusType);
      if (bonusType) entry.bonusType = bonusType;
      return entry;
    }))
    .filter(change => change.target === canonicalTarget);
  const passiveSources = passiveInfiniteSourcesFor(actor, canonicalTarget);
  return [...passiveSources, ...statusSources]
    .sort((left, right) => left.priority - right.priority || left.sourceId.localeCompare(right.sourceId));
}

function resolveCalculation(actor, target, baseValue, context = {}, initialSources = [], minimum = null) {
  const canonicalTarget = canonicalizeInfiniteHorrorAttributePath(target);
  const enableBonusStacking = context.bonusStacking === true
    || context.ruleset?.statuses?.bonusStacking === true;
  const aggregated = aggregateTypedBonuses(
    [...initialSources, ...calculationEffectSources(actor, canonicalTarget, context)],
    {
      baseValue: finite(baseValue),
      minimum,
      enableBonusStacking,
      target: canonicalTarget,
    },
  );
  const result = {
    target: canonicalTarget,
    baseValue: aggregated.baseValue,
    sources: aggregated.sources,
    result: aggregated.result,
  };
  if (enableBonusStacking || aggregated.superseded.length > 0) {
    result.superseded = aggregated.superseded;
  }
  return result;
}

function resolveAttributeValue(actor, form, attributeId, context = {}) {
  const source = form?.attributes?.find(item => String(item?.id) === String(attributeId));
  if (!source) return null;
  const base = finite(source.base ?? source.value);
  const adjustment = finite(actor.system?.runtime?.attributeAdjustments?.[attributeId]);
  const calculation = resolveCalculation(actor, `system.attributes.${attributeId}`, base, context,
    adjustment === 0 ? [] : [{ sourceId: `runtime:${attributeId}`, label: 'Runtime adjustment', priority: -100, mode: 'add', value: adjustment, enabled: true }]);
  return { ...clone(source), base, adjustment, value: calculation.result, calculation };
}

function resolveResourceValue(actor, form, resourceId, context = {}) {
  const custom = actor.system?.runtime?.customResources?.find(item => String(item?.id) === String(resourceId));
  if (custom) {
    const maxCalculation = resolveCalculation(actor, `system.resources.${resourceId}.max`, custom.max, context, [], 0);
    const currentCalculation = resolveCalculation(actor, `system.resources.${resourceId}.current`, custom.current, context);
    return { ...clone(custom), max: maxCalculation.result, current: currentCalculation.result, custom: true,
      calculations: { max: maxCalculation, current: currentCalculation } };
  }

  const base = form?.resourceBases?.[resourceId];
  if (!base) return null;
  const runtime = actor.system?.runtime?.resources?.[resourceId] || {
    current: base.baseMax,
    maxOverride: null,
    policy: 'preserve',
  };
  const maxOverride = runtime.maxOverride === null || runtime.maxOverride === undefined ? [] : [{
    sourceId: `runtime:${resourceId}:max`, label: 'Runtime maximum', priority: -100, mode: 'set', value: runtime.maxOverride, enabled: true,
  }];
  const maxCalculation = resolveCalculation(actor, `system.resources.${resourceId}.max`, base.baseMax, context, maxOverride, 0);
  const currentCalculation = resolveCalculation(actor, `system.resources.${resourceId}.current`, finite(runtime.current, maxCalculation.result), context);
  return {
    id: resourceId,
    name: base.name,
    kind: base.kind,
    baseMax: finite(base.baseMax),
    max: maxCalculation.result,
    current: currentCalculation.result,
    policy: runtime.policy || 'preserve',
    custom: false,
    calculations: { max: maxCalculation, current: currentCalculation },
  };
}

function resolveHealthValue(actor, form, context = {}) {
  const runtime = actor.system?.runtime?.health || {};
  const maxOverride = runtime.maxOverride === null || runtime.maxOverride === undefined ? [] : [{
    sourceId: 'runtime:health:max', label: 'Runtime maximum', priority: -100, mode: 'set', value: runtime.maxOverride, enabled: true,
  }];
  const calculation = resolveCalculation(actor, 'system.health.max', form?.healthBase?.baseMax, context, maxOverride, 0);
  const max = calculation.result;
  const normalized = INFINITE_HORROR_HEALTH.normalizeRuntime(runtime, {
    defaultMode: INFINITE_HORROR_HEALTH.defaultModeForSource(form?.source?.type),
    max,
    simpleCurrent: max,
  });
  return { ...INFINITE_HORROR_HEALTH.resolve(normalized, { max }), calculation };
}

function resolveBadStatus(actor, form, statusId) {
  const base = form?.badStatuses?.find(item => String(item?.id) === String(statusId));
  if (!base) return null;
  return {
    ...clone(base),
    light: Math.max(0, finite(base.light)),
    severe: Math.max(0, finite(base.severe)),
    destruction: Math.max(0, finite(base.destruction)),
    current: Math.max(0, finite(actor.system?.runtime?.badStatuses?.[statusId])),
  };
}

function prepareActorDerivation(actor) {
  if (!actor) return null;
  const system = normalizeInfiniteHorrorSystem(
    actor.system && typeof actor.system === 'object'
      ? actor.system
      : migrateInfiniteHorrorActor(actor).system,
  );
  return { system, normalizedActor: { ...actor, system }, form: currentFormFromSystem(system) };
}

// Status resolution uses the same normalized Health, form and threshold rules
// as full Actor derivation, without calculating unrelated sheet values.
export function deriveInfiniteHorrorStatusInputs(actor, context = {}) {
  const prepared = prepareActorDerivation(actor);
  if (!prepared) return null;
  const { normalizedActor, form } = prepared;
  if (!form) return { health: null, badStatuses: [] };
  return {
    health: resolveHealthValue(normalizedActor, form, context),
    badStatuses: (form.badStatuses || []).map(item => resolveBadStatus(normalizedActor, form, item.id)).filter(Boolean),
  };
}

export function deriveInfiniteHorrorActor(actor, context = {}) {
  const prepared = prepareActorDerivation(actor);
  if (!prepared) return null;
  const { system, normalizedActor, form } = prepared;
  if (!form) {
    return {
      id: actor.id,
      name: actor.name,
      form: null,
      variants: [],
      currentVariantId: null,
      resources: [],
      attributes: [],
      checks: { skills: [], saves: [] },
      badStatuses: [],
      combat: { attacks: [], defenses: [] },
      detection: resolveInfiniteHorrorDetection(),
      health: null,
    };
  }
  const resourceIds = [...new Set([
    ...Object.keys(form.resourceBases || {}),
    ...(system.runtime?.customResources || []).map(item => String(item.id)),
  ])];
  const attributes = (form.attributes || [])
    .map(item => resolveAttributeValue(normalizedActor, form, item.id, context)).filter(Boolean);
  const perception = attributes.find(attribute => String(attribute.id) === 'perception')?.value ?? null;
  const features = clone(Array.isArray(system.features) ? system.features : []);
  const inventory = clone(Array.isArray(system.inventory) ? system.inventory : []);
  const encumbrance = computeInfiniteHorrorEncumbrance(inventory, attributes);
  return {
    id: actor.id,
    name: actor.name,
    form: clone(form),
    variants: system.forms.map(item => ({ id: item.id, name: item.name })),
    currentVariantId: form.id,
    resources: resourceIds.map(id => resolveResourceValue(normalizedActor, form, id, context)).filter(Boolean),
    health: resolveHealthValue(normalizedActor, form, context),
    attributes,
    detection: resolveInfiniteHorrorDetection({
      form,
      runtime: system.runtime,
      perception,
      lighting: context.lighting || context.scene?.settings?.lighting || 'normal',
    }),
    checks: clone(form.checks || { skills: [], saves: [] }),
    badStatuses: (form.badStatuses || []).map(item => resolveBadStatus(normalizedActor, form, item.id)).filter(Boolean),
    combat: clone(form.combat || { attacks: [], defenses: [] }),
    features,
    inventory,
    encumbrance,
  };
}

export function explainInfiniteHorrorCalculation(actor, request = {}) {
  const context = request.context && typeof request.context === 'object' ? request.context : {};
  const target = canonicalizeInfiniteHorrorAttributePath(request.target);
  const derived = deriveInfiniteHorrorActor(actor, context);
  if (target === 'system.health.max') return clone(derived?.health?.calculation || null);
  let match = /^system\.resources\.([^.]+)\.(current|max)$/.exec(target);
  if (match) return clone(derived?.resources?.find(item => String(item.id) === match[1])?.calculations?.[match[2]] || null);
  match = /^system\.attributes\.([^.]+)$/.exec(target);
  if (match) return clone(derived?.attributes?.find(item => String(item.id) === match[1])?.calculation || null);
  return null;
}

export function infiniteHorrorAttributePaths(actor) {
  const derived = deriveInfiniteHorrorActor(actor);
  if (!derived) return [];
  return [
    ...(derived.health ? [{ path: 'system.health.max', label: '生命 · 最大', kind: 'number' }] : []),
    ...derived.resources.flatMap(resource => [
      { path: `system.resources.${resource.id}.current`, label: `${resource.name} · 当前`, kind: 'number' },
      { path: `system.resources.${resource.id}.max`, label: `${resource.name} · 最大`, kind: 'number' },
    ]),
    ...derived.attributes.map(attribute => ({
      path: `system.attributes.${attribute.id}`,
      label: attribute.name,
      kind: 'number',
    })),
  ];
}

export function resolveInfiniteHorrorAttribute(actor, path, context = {}) {
  const value = canonicalizeInfiniteHorrorAttributePath(path);
  const derived = deriveInfiniteHorrorActor(actor, context);
  if (value === 'system.health.current') return derived?.health?.current ?? null;
  if (value === 'system.health.max') return derived?.health?.max ?? null;
  let match = /^system\.resources\.([^.]+)\.(current|max)$/.exec(value);
  if (match) return derived?.resources?.find(resource => String(resource.id) === match[1])?.[match[2]] ?? null;
  match = /^system\.attributes\.([^.]+)$/.exec(value);
  if (match) return derived?.attributes?.find(attribute => String(attribute.id) === match[1])?.value ?? null;
  return null;
}

function healthContext(actor, context = {}) {
  const derived = deriveInfiniteHorrorActor(actor, context);
  return {
    derived,
    max: derived?.health?.max ?? 0,
    options: {
      defaultMode: INFINITE_HORROR_HEALTH.defaultModeForSource(derived?.form?.source?.type),
      max: derived?.health?.max ?? 0,
    },
  };
}

function setResourceCurrent(actor, resourceId, rawValue) {
  const runtime = actor.system.runtime;
  const custom = runtime.customResources.find(item => String(item.id) === String(resourceId));
  if (custom) {
    custom.current = finite(rawValue);
    return true;
  }
  const form = currentFormFromSystem(actor.system);
  if (!form?.resourceBases?.[resourceId]) return false;
  runtime.resources[resourceId] ||= { current: finite(form.resourceBases[resourceId].baseMax), maxOverride: null, policy: 'preserve' };
  runtime.resources[resourceId].current = finite(rawValue);
  return true;
}

function setResourceMaximum(actor, resourceId, rawValue) {
  const runtime = actor.system.runtime;
  const custom = runtime.customResources.find(item => String(item.id) === String(resourceId));
  if (custom) {
    custom.max = Math.max(0, finite(rawValue));
    return true;
  }
  const form = currentFormFromSystem(actor.system);
  if (!form?.resourceBases?.[resourceId]) return false;
  runtime.resources[resourceId] ||= { current: finite(form.resourceBases[resourceId].baseMax), maxOverride: null, policy: 'preserve' };
  runtime.resources[resourceId].maxOverride = rawValue === '' || rawValue === null || rawValue === undefined
    ? null
    : Math.max(0, finite(rawValue));
  return true;
}

function healthResult(actor, operation, context = {}) {
  const beforeContext = healthContext(actor, context);
  const before = beforeContext.derived?.health;
  const runtime = INFINITE_HORROR_HEALTH.normalizeRuntime(actor.system.runtime.health, beforeContext.options);
  if (operation.type === 'health.set-mode') {
    if (!INFINITE_HORROR_HEALTH.supportedModes.includes(operation.mode)) return { changed: false, blocked: 'invalid_mode', value: before };
    if (runtime.mode === operation.mode) return { changed: false, before, value: before };
    const switched = INFINITE_HORROR_HEALTH.switchMode(runtime, operation.mode, { max: beforeContext.max });
    actor.system.runtime.health = switched.runtime;
    return { changed: true, value: deriveInfiniteHorrorActor(actor, context).health, before };
  }
  if (operation.type === 'health.runtime') {
    const result = INFINITE_HORROR_HEALTH.applyRuntimeOperation(runtime, operation.operation, { max: beforeContext.max });
    if (!result?.changed) {
      return { changed: false, blocked: result?.blocked || 'unsupported', before, value: result?.state || before };
    }
    actor.system.runtime.health = result.runtime;
    return { changed: true, before, value: deriveInfiniteHorrorActor(actor, context).health };
  }
  const method = operation.type === 'health.damage' ? 'applyDamage' : 'applyHealing';
  const result = INFINITE_HORROR_HEALTH[method]({
    runtime,
    max: beforeContext.max,
    amount: operation.amount,
    type: operation.damageType,
  });
  actor.system.runtime.health = result.runtime;
  return {
    changed: Boolean(result.applied),
    before,
    value: deriveInfiniteHorrorActor(actor, context).health,
    applied: result.applied || 0,
    overflow: result.overflow || 0,
    blocked: result.blocked || null,
  };
}

function fieldOperationValue(actor, operation, context) {
  const runtime = actor.system.runtime;
  if (operation.type === 'variant.set') return actor.system.currentFormId;
  if (operation.type === 'attribute.set-adjustment') return runtime.attributeAdjustments[operation.attributeId] || 0;
  if (operation.type === 'bad-status.set-current') return runtime.badStatuses[operation.statusId] || 0;
  if (['resource.set-current', 'resource.set-max'].includes(operation.type)) {
    const field = operation.type === 'resource.set-current' ? 'current' : 'max';
    return resolveInfiniteHorrorAttribute(actor, `system.resources.${operation.resourceId}.${field}`);
  }
  if (operation.type === 'detection.set-override') {
    const detection = deriveInfiniteHorrorActor(actor, context).detection;
    return operation.field === 'sense' ? detection.senses?.[operation.sense] : detection[operation.field];
  }
  return undefined;
}

function updateInfiniteHorrorPortrait(actor, reference) {
  const form = currentFormFromSystem(actor.system);
  if (!form) return { changed: false, blocked: 'variant_not_found' };
  const previous = form.avatarDataUrl;
  form.avatarDataUrl = reference;
  if (!actor.img || actor.img === previous) actor.img = reference;
  if (actor.prototypeToken?.texture && (!actor.prototypeToken.texture.src || actor.prototypeToken.texture.src === previous)) {
    actor.prototypeToken.texture.src = reference;
  }
  return { changed: true, value: reference };
}

// A catalogue entry registers a zero-level check on this form only. Never
// replace a skill, its spreadsheet bonus, or a specialty from another form.
export function skillPlan(actor, id, target = {}) {
  const form = currentFormFromSystem(actor.system);
  const skill = INFINITE_HORROR_SKILL_PRESETS.find(s=>s.id===id);
  if (!form || !skill) return null;
  if (form.checks?.skills?.some(s=>s.id===id || s.name===skill.name)) return { held:true, label:'已登记' };
  if (target.synthetic || target.token?.actorLink===false) {
    return { label:'继承模板', blocked:'独立棋子继承模板的形态和技能，无法单独登记技能。' };
  }
  return { label:'未登记', note:`只登记到「${form.name || '当前形态'}」，初始等级与附加均为 0。`,
    operation:{ type:'skill.register', skillId:id, formId:form.id } };
}

export function applyInfiniteHorrorActorOperation(actor, operation = {}, context = {}) {
  actor.system = normalizeInfiniteHorrorSystem(actor.system);
  const type = String(operation?.type || '');
  if (Object.hasOwn(operation, 'expectedValue')) {
    const current = fieldOperationValue(actor, operation, context);
    if (current === undefined) return { changed: false, blocked: 'field_precondition_unsupported' };
    if (String(current ?? '') !== String(operation.expectedValue ?? '')) return { changed: false, blocked: 'document_field_conflict' };
  }
  if (HUD_OPERATIONS.includes(type)) return applyHudLayoutOperation(actor.system, operation);
  if (type === 'action.register') {
    const preset=context.ruleset?.actions?.presets?.find(a=>a.id===operation.actionId);
    const validated=preset && validateActionDefinition(preset);
    if (!validated?.valid) return { changed:false, blocked:'invalid_action', message:'请选择规则提供的招式' };
    const list=Array.isArray(actor.system.actions) ? actor.system.actions : [];
    if (list.some(a=>a.id===preset.id)) return { changed:false, blocked:'action_already_known', message:'已持有此招式' };
    if (list.length>=MAX_ACTOR_ACTIONS) return { changed:false, blocked:'actor_action_limit', message:'已达角色动作数量上限' };
    actor.system.actions=[...list,validated.action];
    return { changed:true, value:{id:preset.id,name:preset.name} };
  }
  if (type === 'skill.adjust') return adjustSkill(currentFormFromSystem(actor.system),operation,context);
  if (type === 'skill.register') {
    const form = currentFormFromSystem(actor.system);
    const plan = skillPlan(actor, operation.skillId, context);
    if (plan?.blocked) return { changed:false, blocked:'invalid_skill_target', message:plan.blocked };
    if (!plan || !operation.formId || operation.formId !== form.id) {
      return { changed:false, blocked:'invalid_skill_target', message:'技能或形态已变化，请重新选择' };
    }
    if (plan.held) return { changed:false, blocked:'skill_already_known', message:'该形态已登记此技能' };
    const { id, name } = INFINITE_HORROR_SKILL_PRESETS.find(s=>s.id===operation.skillId);
    const row = { id, name, category:'技能', level:0, total:0, bonus:0, checkValue:0, specialties:'' };
    form.checks.skills.push(row);
    return { changed:true, value:{...row} };
  }
  if (type === 'health.resolve') return { changed: false, value: deriveInfiniteHorrorActor(actor, context).health };
  if (['health.set-mode', 'health.runtime', 'health.damage', 'health.healing'].includes(type)) {
    return healthResult(actor, operation, context);
  }
  if (type === 'rest.short' || type === 'rest.long') {
    const long = type === 'rest.long';
    const { health, resources } = deriveInfiniteHorrorActor(actor, context);
    let healed = 0;
    let resourcesRestored = 0;
    // Preserve aggravated wounds. Simple mode has no bashing wounds to heal.
    if (health && (long || health.mode === 'wound-track')) {
      for (const damageType of long ? ['B', 'L'] : ['B']) {
        healed += healthResult(actor, { type: 'health.healing', damageType, amount: health.max }, context).applied;
      }
    }
    if (long) {
      for (const resource of resources || []) {
        if (resource.id !== 'hp' && resource.current < resource.max && setResourceCurrent(actor, resource.id, resource.max)) {
          resourcesRestored += resource.max - resource.current;
        }
      }
    }
    return healed || resourcesRestored
      ? { changed: true, value: { healed, resourcesRestored } }
      : { changed: false, blocked: 'already_rested' };
  }
  if (type === 'variant.add') {
    const form = formFromImport(operation.imported, {
      variantId: operation.variantId,
      variantName: operation.variantName,
      idFactory: context.idFactory || defaultIdFactory,
    });
    actor.system.forms.push(form);
    actor.system.currentFormId = form.id;
    for (const definition of INFINITE_HORROR_RESOURCE_DEFS) {
      actor.system.runtime.resources[definition.id] ||= {
        current: form.resourceBases?.[definition.id]?.baseMax || 0,
        maxOverride: null,
        policy: 'preserve',
      };
    }
    for (const status of form.badStatuses || []) {
      if (actor.system.runtime.badStatuses[status.id] === undefined) actor.system.runtime.badStatuses[status.id] = 0;
    }
    return { changed: true, value: clone(form) };
  }
  if (type === 'variant.set') {
    const form = actor.system.forms.find(item => String(item.id) === String(operation.variantId));
    if (!form) return { changed: false, blocked: 'variant_not_found' };
    const changed = String(actor.system.currentFormId) !== String(form.id);
    actor.system.currentFormId = form.id;
    return { changed, value: clone(form) };
  }
  if (type === 'variant.cycle') {
    const forms = actor.system.forms;
    if (forms.length < 2) return { changed: false, blocked: 'single_variant', value: clone(forms[0] || null) };
    const index = Math.max(0, forms.findIndex(form => String(form.id) === String(actor.system.currentFormId)));
    const direction = Number(operation.direction) >= 0 ? 1 : -1;
    const form = forms[(index + direction + forms.length) % forms.length];
    actor.system.currentFormId = form.id;
    return { changed: true, value: clone(form) };
  }
  if (type === 'resource.set-current') {
    if (String(operation.resourceId) === 'hp') return { changed: false, blocked: 'health_is_not_resource' };
    const changed = setResourceCurrent(actor, operation.resourceId, operation.value);
    return changed
      ? { changed: true, value: resolveInfiniteHorrorAttribute(actor, `system.resources.${operation.resourceId}.current`) }
      : { changed: false, blocked: 'resource_not_found' };
  }
  if (type === 'resource.step') {
    if (String(operation.resourceId) === 'hp') return { changed: false, blocked: 'health_is_not_resource' };
    const form = currentFormFromSystem(actor.system);
    const id = String(operation.resourceId);
    const pool = resolveResourceValue(actor, form, id, context);
    if (!pool) return { changed: false, blocked: 'resource_not_found' };
    const { resources, customResources } = actor.system.runtime;
    const saved = pool.custom ? customResources.find(res => res.id === id) : resources[id];
    const value = steppedResourceValue(saved?.current ?? pool.baseMax, pool, finite(operation.amount));
    if (value === null) return { changed: false, blocked: 'resource_step_modified' };
    setResourceCurrent(actor, id, value);
    return { changed: true, value: resolveResourceValue(actor, form, id, context).current };
  }
  if (type === 'resource.set-max') {
    if (String(operation.resourceId) === 'hp') return { changed: false, blocked: 'health_is_not_resource' };
    const changed = setResourceMaximum(actor, operation.resourceId, operation.value);
    return changed
      ? { changed: true, value: resolveInfiniteHorrorAttribute(actor, `system.resources.${operation.resourceId}.max`) }
      : { changed: false, blocked: 'resource_not_found' };
  }
  if (type === 'resource.add-custom' || type === 'resource.customUpsert') {
    const raw = operation.resource && typeof operation.resource === 'object' ? operation.resource : operation;
    const resourceId = identifier(raw.resourceId ?? raw.id, (context.idFactory || defaultIdFactory)('resource'));
    if (resourceId === 'hp') return { changed: false, blocked: 'reserved_resource_id' };
    if (actor.system.forms.some(form => Object.hasOwn(form.resourceBases || {}, resourceId))) {
      return { changed: false, blocked: 'reserved_resource_id' };
    }
    const existingIndex = actor.system.runtime.customResources.findIndex(item => String(item.id) === String(resourceId));
    if (existingIndex >= 0 && type === 'resource.add-custom') return { changed:false, blocked:'duplicate_resource_id' };
    const existing = existingIndex >= 0 ? actor.system.runtime.customResources[existingIndex] : null;
    const max = Math.max(0, finite(raw.max ?? existing?.max));
    const currentRaw = raw.current !== undefined ? finite(raw.current) : (existing?.current ?? max);
    const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color.trim())
      ? raw.color.trim() : (existing?.color || '#38bdf8');
    const effect = ['liquid', 'energy', 'flame', 'calm'].includes(String(raw.effect || ''))
      ? String(raw.effect) : (existing?.effect || 'liquid');
    const showInHud = raw.showInHud !== undefined ? raw.showInHud !== false : (existing?.showInHud !== false);
    const resource = {
      id: resourceId,
      name: text(raw.name, existing?.name || '特殊能量'),
      current: Math.max(0, max > 0 ? Math.min(max, currentRaw) : currentRaw),
      max,
      color,
      effect,
      showInHud,
      policy: existing?.policy || 'preserve',
    };
    if (existingIndex >= 0 && type === 'resource.customUpsert') {
      actor.system.runtime.customResources[existingIndex] = resource;
    } else {
      actor.system.runtime.customResources.push(resource);
    }
    return { changed: true, value: clone(resource) };
  }
  if (type === 'resource.customDelta') {
    const resourceId = String(operation.resourceId ?? operation.id ?? '');
    const custom = actor.system.runtime.customResources.find(item => String(item.id) === resourceId);
    if (!custom) return { changed: false, blocked: 'resource_not_found' };
    const delta = finite(operation.amount ?? operation.delta);
    const pool = resolveResourceValue(actor, currentFormFromSystem(actor.system), resourceId, context);
    const next = steppedResourceValue(custom.current, pool, delta);
    if (next === null) return { changed: false, blocked: 'resource_step_modified' };
    custom.current = next;
    return { changed: true, value: custom.current };
  }
  if (type === 'resource.remove-custom' || type === 'resource.customRemove') {
    const resourceId = String(operation.resourceId ?? operation.id ?? '');
    const before = actor.system.runtime.customResources.length;
    actor.system.runtime.customResources = actor.system.runtime.customResources
      .filter(item => String(item.id) !== resourceId);
    const changed = actor.system.runtime.customResources.length !== before;
    if (changed && actor.system.hudBars) {
      actor.system.hudBars = actor.system.hudBars.filter(entry => entry.id !== `resource:${resourceId}`);
    }
    return { changed };
  }
  if (type === 'attribute.set-adjustment') {
    const value = finite(operation.value);
    if (!value) delete actor.system.runtime.attributeAdjustments[operation.attributeId];
    else actor.system.runtime.attributeAdjustments[operation.attributeId] = value;
    return { changed: true, value };
  }
  if (type === 'detection.set-override') {
    const field = String(operation.field || '');
    if (field === 'preciseRangeMeters' || field === 'vagueRangeMeters') {
      if (operation.value === '' || operation.value === null || operation.value === undefined) {
        delete actor.system.runtime.detectionOverrides[field];
      } else actor.system.runtime.detectionOverrides[field] = Math.max(0, finite(operation.value));
      actor.system.runtime.detectionOverrides = normalizeInfiniteHorrorDetectionOverride(
        actor.system.runtime.detectionOverrides,
      );
      return { changed: true, value: deriveInfiniteHorrorActor(actor, context).detection };
    }
    if (field === 'sense' && INFINITE_HORROR_DETECTION_SENSES.includes(String(operation.sense))) {
      actor.system.runtime.detectionOverrides.senses ||= {};
      actor.system.runtime.detectionOverrides.senses[String(operation.sense)] = operation.value === true
        || operation.value === 'true' || operation.value === '1';
      return { changed: true, value: deriveInfiniteHorrorActor(actor, context).detection };
    }
    return { changed: false, blocked: 'unknown_detection_field' };
  }
  if (type === 'bad-status.set-current') {
    const value = Math.max(0, finite(operation.value));
    actor.system.runtime.badStatuses[operation.statusId] = value;
    return { changed: true, value };
  }
  if (type === 'avatar.set') {
    return updateInfiniteHorrorPortrait(actor, typeof operation.avatarDataUrl === 'string' ? operation.avatarDataUrl : null);
  }
  if (type === 'profile.patch') {
    const patch = object(operation.patch ?? operation);
    const form = currentFormFromSystem(actor.system);
    if (typeof patch.name === 'string' && patch.name.trim()) {
      actor.name = patch.name.trim().slice(0, 120);
      if (form) form.identity.name = actor.name;
    }
    if (form) {
      const idPatch = object(patch.identity);
      for (const [k, v] of Object.entries(idPatch)) {
        if (typeof v === 'string' || typeof v === 'number') form.identity[k] = typeof v === 'string' ? v.trim() : v;
      }
      const descPatch = object(patch.description);
      for (const [k, v] of Object.entries(descPatch)) {
        if (typeof v === 'string') form.description[k] = v;
      }
      if (Object.hasOwn(patch, 'notes') && typeof patch.notes === 'string') {
        form.description.notes = patch.notes;
      }
    }
    return { changed: true, value: { name: actor.name, identity: clone(form?.identity || {}), description: clone(form?.description || {}) } };
  }
  if (type === 'stats.patch') {
    const patch = object(operation.patch ?? operation);
    const form = currentFormFromSystem(actor.system);
    if (!form) return { changed: false, blocked: 'variant_not_found' };
    if (typeof patch.name === 'string' && patch.name.trim()) {
      actor.name = patch.name.trim().slice(0, 120);
      form.identity.name = actor.name;
    }
    if (patch.identity && typeof patch.identity === 'object') {
      applyInfiniteHorrorActorOperation(actor, { type: 'profile.patch', patch: { identity: patch.identity } }, context);
    }
    if (patch.description && typeof patch.description === 'object') {
      applyInfiniteHorrorActorOperation(actor, { type: 'profile.patch', patch: { description: patch.description } }, context);
    }
    if (patch.attributes && typeof patch.attributes === 'object' && !Array.isArray(patch.attributes)) {
      for (const [attrId, val] of Object.entries(patch.attributes)) {
        const num = finite(val, NaN);
        if (!Number.isFinite(num)) continue;
        const existing = form.attributes.find(item => String(item?.id) === String(attrId));
        if (existing) {
          existing.base = num;
          existing.value = num;
        } else {
          form.attributes.push({ id: attrId, name: attrId, base: num, value: num });
        }
      }
    }
    if (patch.health && typeof patch.health === 'object' && Object.hasOwn(patch.health, 'max')) {
      form.healthBase.baseMax = Math.max(0, finite(patch.health.max, form.healthBase.baseMax));
    }
    if (patch.healthBase && typeof patch.healthBase === 'object' && Object.hasOwn(patch.healthBase, 'baseMax')) {
      form.healthBase.baseMax = Math.max(0, finite(patch.healthBase.baseMax, form.healthBase.baseMax));
    }
    if (patch.resources && typeof patch.resources === 'object') {
      for (const [resId, resVal] of Object.entries(patch.resources)) {
        if (resId === 'hp') continue;
        const nextMax = typeof resVal === 'number' ? Math.max(0, finite(resVal)) : Math.max(0, finite(resVal?.baseMax ?? resVal?.max, 0));
        if (form.resourceBases[resId]) form.resourceBases[resId].baseMax = nextMax;
      }
    }
    if (patch.combat && typeof patch.combat === 'object') {
      if (Array.isArray(patch.combat.attacks)) form.combat.attacks = clone(patch.combat.attacks);
      if (Array.isArray(patch.combat.defenses)) form.combat.defenses = clone(patch.combat.defenses);
    }
    actor.system = normalizeInfiniteHorrorSystem(actor.system);
    return { changed: true, value: deriveInfiniteHorrorActor(actor, context) };
  }
  if (type === 'feature.upsert') {
    const raw = object(operation.feature ?? operation.item ?? operation);
    const id = identifier(raw.id, (context.idFactory || defaultIdFactory)('feature'));
    const next = normalizeInfiniteHorrorFeatures([{ ...raw, id }])[0];
    actor.system.features = Array.isArray(actor.system.features) ? actor.system.features : [];
    const index = actor.system.features.findIndex(item => item.id === id);
    if (index < 0) actor.system.features.push(next);
    else actor.system.features[index] = next;
    return { changed: true, value: clone(next) };
  }
  if (type === 'feature.delete') {
    const id = identifier(operation.featureId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_feature_id' };
    actor.system.features = Array.isArray(actor.system.features) ? actor.system.features : [];
    const before = actor.system.features.length;
    actor.system.features = actor.system.features.filter(item => item.id !== id);
    return { changed: actor.system.features.length !== before };
  }
  if (type === 'item.upsert') {
    const raw = object(operation.item ?? operation);
    const id = identifier(raw.id, (context.idFactory || defaultIdFactory)('item'));
    const next = normalizeInfiniteHorrorInventory([{ ...raw, id }])[0];
    actor.system.inventory = Array.isArray(actor.system.inventory) ? actor.system.inventory : [];
    const index = actor.system.inventory.findIndex(item => item.id === id);
    if (index < 0) actor.system.inventory.push(next);
    else actor.system.inventory[index] = next;
    return { changed: true, value: clone(next) };
  }
  if (type === 'item.delete') {
    const id = identifier(operation.itemId ?? operation.id, '');
    if (!id) return { changed: false, blocked: 'invalid_item_id' };
    actor.system.inventory = Array.isArray(actor.system.inventory) ? actor.system.inventory : [];
    const before = actor.system.inventory.length;
    actor.system.inventory = actor.system.inventory.filter(item => item.id !== id);
    return { changed: actor.system.inventory.length !== before };
  }
  if (type === 'item.toggle-equip') {
    const id = identifier(operation.itemId ?? operation.id, '');
    const list = Array.isArray(actor.system.inventory) ? actor.system.inventory : [];
    const item = list.find(entry => entry.id === id);
    if (!item) return { changed: false, blocked: 'item_not_found' };
    item.equipped = typeof operation.equipped === 'boolean' ? operation.equipped : !item.equipped;
    return { changed: true, value: clone(item) };
  }
  if (type === 'item.consume') {
    const id = identifier(operation.itemId ?? operation.id, '');
    const list = Array.isArray(actor.system.inventory) ? actor.system.inventory : [];
    const item = list.find(entry => entry.id === id);
    if (!item) return { changed: false, blocked: 'item_not_found' };
    const amount = Math.max(1, Math.trunc(finite(operation.amount, 1)));
    // A use is accepted by the runtime, but no inventory cost is charged.
    if (item.unlimited === true) return { changed: true, value: clone(item), consumed: 0, mode: 'unlimited' };
    if (item.charges && item.charges.max > 0) {
      if (item.charges.current < amount) return { changed: false, blocked: 'insufficient_charges', value: clone(item) };
      item.charges.current = Math.max(0, item.charges.current - amount);
      return { changed: true, value: clone(item), consumed: amount, mode: 'charges' };
    }
    if (item.quantity < amount) return { changed: false, blocked: 'insufficient_quantity', value: clone(item) };
    item.quantity -= amount;
    if (item.quantity <= 0) {
      item.quantity = 0;
      if (item.category !== 'ammo') item.equipped = false;
    }
    return { changed: true, value: clone(item), consumed: amount, mode: 'quantity' };
  }
  return { changed: false, blocked: 'unknown_actor_operation' };
}

function statusLevel(status) {
  if (status.destruction > 0 && status.current >= status.destruction) return 'danger';
  if (status.severe > 0 && status.current >= status.severe) return 'severe';
  if (status.light > 0 && status.current >= status.light) return 'warning';
  return '';
}

function calculationSummary(calculation) {
  return formatBonusCalculationSummary(calculation);
}

export function describeInfiniteHorrorActor(actor, context = {}) {
  const derived = deriveInfiniteHorrorActor(actor, context);
  const form = derived?.form;
  return {
    name: text(actor?.name, '未命名角色'),
    avatarDataUrl: form?.avatarDataUrl || null,
    color: text(form?.tokenAppearance?.color, '#3d9b63'),
    variantLabel: text(form?.name, '无形态'),
  };
}

export function buildInfiniteHorrorRollSpec(rawValue, label, kind = 'check') {
  const num = Number(rawValue);
  if (Number.isFinite(num) && Math.floor(num) > 0) {
    return {
      expression: `${Math.floor(num)}d10`,
      label: text(label, '检定'),
      mode: 'infinite-horror',
      kind,
    };
  }
  const str = String(rawValue ?? '').trim();
  const diceMatch = /^(\d+)d(\d+)/i.exec(str);
  if (diceMatch && Number(diceMatch[1]) > 0 && Number(diceMatch[2]) > 0) {
    return {
      expression: str,
      label: text(label, '检定'),
      mode: 'infinite-horror',
      kind,
    };
  }
  return null;
}

export function describeInfiniteHorrorActorSheet(actor, context = {}) {
  const derived = deriveInfiniteHorrorActor(actor, context);
  const form = derived?.form;
  const detectionLabels = {
    trueSight: '真实视觉', xrayVision: '透视', spiritSight: '灵视',
    lowLightVision: '昏暗视觉', darkvision: '黑暗视觉',
  };
  const detection = derived?.detection || resolveInfiniteHorrorDetection();
  const resources = (derived?.resources || []).map(resource => ({
    id: resource.id,
    label: resource.name,
    current: resource.current,
    max: resource.max,
    custom: resource.custom,
    currentOperation: { type: 'resource.set-current', resourceId: resource.id },
    maxOperation: { type: 'resource.set-max', resourceId: resource.id },
    decrementOperation: { type: 'resource.step', resourceId: resource.id, amount: -1 },
    deleteOperation: resource.custom ? { type: 'resource.remove-custom', resourceId: resource.id } : null,
    explanation: calculationSummary(resource.calculations?.max),
  }));
  const attributes = (derived?.attributes || []).map(attribute => ({
    id: attribute.id,
    label: attribute.name,
    value: attribute.value,
    base: attribute.base,
    detail: calculationSummary(attribute.calculation),
    adjustment: attribute.adjustment,
    operation: { type: 'attribute.set-adjustment', attributeId: attribute.id },
    roll: buildInfiniteHorrorRollSpec(attribute.value, `${attribute.name}检定`, 'ability'),
  }));
  const table = (id, title, columns, rows, options = {}) => ({
    id, type: 'table', title, columns, rows, ...options,
  });
  return {
    actorId: String(actor?.id || ''),
    avatarDataUrl: form?.avatarDataUrl || null,
    color: text(form?.tokenAppearance?.color, '#3d9b63'),
    headerActions: [{
      id: 'short-rest', label: '短休', operation: { type: 'rest.short' },
      confirm: '短休并恢复冲击伤（B）？简单生命模式下短休不恢复生命。',
    }, {
      id: 'long-rest', label: '长休', operation: { type: 'rest.long' },
      confirm: '长休并恢复冲击伤（B）、致命伤（L）和资源？恶性伤（A）保留。',
    }],
    variants: (derived?.variants || []).map(item => ({ id: item.id, label: item.name })),
    currentVariantId: derived?.currentVariantId || null,
    tabs: [
      {
        id: 'overview', label: '概览', sections: [
          {
            id: 'resources', type: 'resources', title: '核心资源', items: resources,
            actions: [{
              label: '+ 添加特殊能量槽',
              prompts: [
                { key: 'name', label: '特殊能量槽名称：', defaultValue: '特殊能量' },
                { key: 'max', label: '最大值：', defaultValue: '10', number: true },
                { key: 'current', label: '当前值：', defaultFrom: 'max', number: true },
              ],
              operation: { type: 'resource.add-custom' },
            }],
          },
          {
            id: 'detection', type: 'detection', title: '侦测',
            ranges: [
              {
                id: 'preciseRangeMeters', label: '敏感范围', value: detection.preciseRangeMeters,
                base: form?.detection?.preciseRangeMeters ?? 0,
                operation: { type: 'detection.set-override', field: 'preciseRangeMeters' },
              },
              {
                id: 'vagueRangeMeters', label: '模糊范围', value: detection.vagueRangeMeters,
                base: form?.detection?.vagueRangeMeters ?? 0,
                operation: { type: 'detection.set-override', field: 'vagueRangeMeters' },
              },
            ],
            senses: INFINITE_HORROR_DETECTION_SENSES.map(id => ({
              id,
              label: detectionLabels[id],
              value: detection.senses?.[id] === true,
              base: form?.detection?.senses?.[id] === true,
              operation: { type: 'detection.set-override', field: 'sense', sense: id },
            })),
            help: 'Excel 值保存在当前形态；此处编辑的是运行时覆盖。昏暗与黑暗会按视觉能力降低侦测等级。',
          },
          {
            id: 'identity', type: 'text', title: '角色信息',
            blocks: [
              [form?.identity?.race, form?.identity?.gender, form?.identity?.age].filter(Boolean).join(' · '),
              form?.description?.summary || '',
            ].filter(Boolean),
          },
          {
            id: 'description', type: 'text', title: '当前形态描述',
            blocks: [form?.description?.appearance || '暂无外貌描述', form?.description?.personality || ''].filter(Boolean),
          },
        ],
      },
      {
        id: 'attributes', label: '属性', sections: [{
          id: 'attributes', type: 'stats', title: '属性', items: attributes,
          help: 'Excel 值作为 Base 保留；“临时”只修改 Runtime，不会覆盖重新导入的基础值。',
        }],
      },
      {
        id: 'checks', label: '鉴定', sections: [
          table('skills', '技能鉴定', ['分类', '技能', '鉴定', '等级 + 附加', '专业'],
            (form?.checks?.skills || []).map(skill => {
              const roll = buildInfiniteHorrorRollSpec(skill.checkValue, `${skill.name}检定`, 'skill');
              return [
                skill.category,
                skill.name,
                roll ? { value: skill.checkValue, roll } : skill.checkValue,
                `${skill.level} + ${skill.bonus}`,
                skill.specialties || '',
              ];
            })),
          table('saves', '豁免鉴定', ['类型', '当前鉴定', '总附加'],
            (form?.checks?.saves || []).map(save => {
              const roll = buildInfiniteHorrorRollSpec(save.checkValue, `${save.name}检定`, 'save');
              return [
                save.name,
                roll ? { value: save.checkValue, roll } : save.checkValue,
                save.totalBonus,
              ];
            }), {
              emptyMessage: '暂无豁免速查数据。重新导入角色卡后会读取“具体数值表 → 检定速查”。',
            }),
        ],
      },
      {
        id: 'combat', label: '战斗', sections: [
          { id: 'attacks', type: 'empty', title: '攻击', message: '攻击结构已预留，暂不从 Excel 导入。' },
          { id: 'defenses', type: 'empty', title: '防御', message: '防御结构已预留，后续单独设计规则。' },
        ],
      },
      {
        id: 'bad-status', label: '不良状态', sections: [table(
          'bad-statuses',
          '不良状态',
          ['类型', '当前', '轻度', '重度', '毁灭'],
          (derived?.badStatuses || []).map(status => [
            status.name,
            {
              value: status.current,
              level: statusLevel(status),
              operation: { type: 'bad-status.set-current', statusId: status.id },
              input: true,
              min: 0,
            },
            status.light,
            status.severe,
            status.destruction,
          ]),
          { help: '“当前”由玩家直接填写；轻度、重度、毁灭为当前形态的标准。切换形态只切换标准，不会清空已经受到的不良点数。' },
        )],
      },
    ],
  };
}

export const INFINITE_HORROR_ACTOR = Object.freeze({
  resourceDefinitions: INFINITE_HORROR_RESOURCE_DEFS,
  createDefault: createDefaultInfiniteHorrorActor,
  createFromImport: createInfiniteHorrorActorFromImport,
  migrateLegacy: migrateInfiniteHorrorActor,
  normalizeSystem: normalizeInfiniteHorrorSystem,
  validateSystem: validateInfiniteHorrorSystem,
  derive: deriveInfiniteHorrorActor,
  attributePaths: infiniteHorrorAttributePaths,
  resolveAttribute: resolveInfiniteHorrorAttribute,
  explainCalculation: explainInfiniteHorrorCalculation,
  applyRuntimeOperation: applyInfiniteHorrorActorOperation,
  templates: Object.freeze({ copySystem: copyInfiniteHorrorTemplateSystem }),
  portrait: Object.freeze({
    describe(actor) {
      const form = currentFormFromSystem(actor.system);
      return { variantId: form?.id || null, reference: form?.avatarDataUrl || actor.img || null };
    },
    update(actor, { reference }) {
      const result = updateInfiniteHorrorPortrait(actor, reference);
      if (!result.changed) throw Object.assign(new Error('Actor portrait is unavailable'), { code: result.blocked });
    },
  }),
  instances: Object.freeze({
    createDelta: createInfiniteHorrorInstanceDelta,
    normalizeDelta: normalizeInfiniteHorrorInstanceDelta,
    fromResolved: infiniteHorrorInstanceDeltaFromResolved,
    rebaseDelta: (_previousBase, nextBase, delta, context = {}) => (
      normalizeInfiniteHorrorInstanceDelta(nextBase, delta, context)
    ),
    templateFingerprint: infiniteHorrorTemplateFingerprint,
    variantIds: actor => (actor.system?.forms || []).map(form => form?.id),
    selectedVariantId: delta => delta?.system?.currentFormId,
  }),
  presentation: Object.freeze({
    describe: describeInfiniteHorrorActor,
    describeSheet: describeInfiniteHorrorActorSheet,
  }),
});
