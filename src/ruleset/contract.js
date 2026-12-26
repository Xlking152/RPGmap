import { prepareCastOptions, prepareRuleLayout } from './interface.js';
import { preserveRuleProfile } from './execution-profile.js';

export const RULESET_API_VERSION = 1;

export const ACTOR_SHEET_KINDS = Object.freeze([
  'character',
  'monster',
  'npc',
  'generic',
]);

function nonEmptyString(value, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new Error(`Ruleset ${field} must be a non-empty string`);
  return text;
}

function frozenArray(value) {
  return Object.freeze(Array.isArray(value) ? [...value] : []);
}

function optionalFunction(value) {
  return typeof value === 'function' ? value : null;
}

function actorFunction(value, fallback) {
  return typeof value === 'function' ? value : fallback;
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function text(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function actorSheetKind(actor, requested) {
  const explicit = text(requested);
  if (ACTOR_SHEET_KINDS.includes(explicit)) return explicit;
  const actorType = String(actor?.type || 'other');
  if (actorType === 'pc') return 'character';
  if (actorType === 'monster' || actorType === 'summon') return 'monster';
  if (actorType === 'npc') return 'npc';
  return 'generic';
}

function actorTypeLabel(actor) {
  return ({
    pc: 'PC',
    monster: '怪物',
    npc: 'NPC',
    summon: '召唤物',
    other: '其他',
  })[String(actor?.type || 'other')] || '其他';
}

function defaultSheetTab(kind, tabs, requested) {
  const available = new Set(tabs.map(tab => String(tab?.id || '')).filter(Boolean));
  const explicit = text(requested);
  if (explicit && available.has(explicit)) return explicit;
  const preferred = kind === 'monster' ? 'combat' : 'overview';
  if (available.has(preferred)) return preferred;
  if (available.has('overview')) return 'overview';
  if (available.has('combat')) return 'combat';
  return String(tabs[0]?.id || '');
}

function normalizeSheetSummary(raw, actor, kind) {
  const source = plainObject(raw);
  const tags = Array.isArray(source.tags)
    ? source.tags.map(item => String(item ?? '').trim()).filter(Boolean)
    : [];
  return Object.freeze({
    ...structuredClone(source),
    type: text(source.type, String(actor?.type || 'other')),
    typeLabel: text(source.typeLabel, actorTypeLabel(actor)),
    kind,
    subtitle: text(source.subtitle),
    tags: Object.freeze(tags),
  });
}

function normalizeSheetDescription(rawDescription, actor) {
  const source = plainObject(rawDescription);
  const tabs = (Array.isArray(source.tabs) ? source.tabs : [])
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
    .map(item => structuredClone(item));
  const variants = (Array.isArray(source.variants) ? source.variants : [])
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
    .map(item => structuredClone(item));
  const kind = actorSheetKind(actor, source.kind);
  return Object.freeze({
    ...structuredClone(source),
    actorId: text(source.actorId, String(actor?.id || '')),
    kind,
    defaultTab: defaultSheetTab(kind, tabs, source.defaultTab),
    summary: normalizeSheetSummary(source.summary, actor, kind),
    variants: Object.freeze(variants),
    currentVariantId: source.currentVariantId == null ? null : String(source.currentVariantId),
    tabs: Object.freeze(tabs),
  });
}

function prepareActorPresentation(raw = {}) {
  const describe = actorFunction(raw.describe, actor => ({
    name: String(actor?.name || ''),
    avatarDataUrl: null,
    color: '#64748b',
    variantLabel: '',
  }));
  const describeSheet = actorFunction(raw.describeSheet, actor => ({
    actorId: String(actor?.id || ''),
    variants: [],
    currentVariantId: null,
    tabs: [],
  }));
  return Object.freeze({
    describe,
    describeSheet(actor, context = {}) {
      return normalizeSheetDescription(describeSheet(actor, context), actor);
    },
  });
}

function plainClone(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? structuredClone(value) : {};
}

function prepareActorInstances(raw = {}) {
  return Object.freeze({
    supported: raw.supported !== false && ['createDelta', 'normalizeDelta', 'fromResolved', 'rebaseDelta']
      .some(key => typeof raw[key] === 'function'),
    createDelta: actorFunction(raw.createDelta, () => ({})),
    normalizeDelta: actorFunction(raw.normalizeDelta, (_baseActor, delta) => plainClone(delta)),
    fromResolved: actorFunction(raw.fromResolved, (_baseActor, _resolvedActor, context = {}) => (
      plainClone(context.currentDelta)
    )),
    rebaseDelta: actorFunction(raw.rebaseDelta, (_previousBase, nextBase, delta, context = {}) => (
      actorFunction(raw.normalizeDelta, (_baseActor, value) => plainClone(value))(nextBase, delta, context)
    )),
    templateFingerprint: actorFunction(raw.templateFingerprint, actor => plainClone(actor)),
    ...(typeof raw.variantIds === 'function' && typeof raw.selectedVariantId === 'function'
      ? { variantIds: raw.variantIds, selectedVariantId: raw.selectedVariantId } : {}),
  });
}

function prepareVision(raw = {}) {
  const visionModel = raw.visionModel ? text(raw.visionModel) : undefined;
  return Object.freeze({
    ...(visionModel ? { visionModel } : {}),
    ...(raw.usesSceneLighting === true && { usesSceneLighting: true }),
    describe: actorFunction(raw.describe, () => ({
      enabled: false,
      rangeMeters: 0,
      preciseRangeMeters: 0,
      vagueRangeMeters: 0,
      senses: {},
    })),
  });
}

function prepareMovement(raw = {}) {
  return Object.freeze({
    describe: actorFunction(raw.describe, () => ({
      walk: true,
      swim: true,
      waterWalk: false,
      fly: false,
      swimCostMultiplier: 2,
    })),
    calculateCost: actorFunction(raw.calculateCost, context => context.defaultCostMeters),
  });
}

function prepareCalculations(raw = {}) {
  return Object.freeze({
    explain: actorFunction(raw.explain, (_actor, request = {}) => Object.freeze({
      target: text(request.target),
      baseValue: Number(request.baseValue) || 0,
      sources: Object.freeze([]),
      result: Number(request.baseValue) || 0,
    })),
  });
}

function prepareDice(raw = {}) {
  const defaultThreshold = Number(raw.defaultThreshold);
  return Object.freeze({
    defaultMode: text(raw.defaultMode, 'raw'),
    defaultThreshold: raw.defaultThreshold !== null && raw.defaultThreshold !== undefined && raw.defaultThreshold !== '' && Number.isFinite(defaultThreshold)
      ? defaultThreshold
      : null,
    evaluateCheck: optionalFunction(raw.evaluateCheck),
  });
}

import { normalizeActionDefinition } from '../actions/model.js';

function prepareActions(raw = {}) {
  const presets = (Array.isArray(raw.presets) ? raw.presets : [])
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
    .map(item => Object.freeze(normalizeActionDefinition(item)));
  return Object.freeze({
    presets: Object.freeze(presets),
    resolveActionModifier: optionalFunction(raw.resolveActionModifier),
    evaluateActionCheck: optionalFunction(raw.evaluateActionCheck),
    maneuverProfile: optionalFunction(raw.maneuverProfile),
    maneuverOutcome: optionalFunction(raw.maneuverOutcome),
    contextualAttack: optionalFunction(raw.contextualAttack),
    resolveWeaponRiders: optionalFunction(raw.resolveWeaponRiders),
    attackSight: optionalFunction(raw.attackSight),
    mitigateWeaponDamage: optionalFunction(raw.mitigateWeaponDamage),
    weaponDamageTypes: optionalFunction(raw.weaponDamageTypes),
    weaponRange: optionalFunction(raw.weaponRange),
    weaponSeries: optionalFunction(raw.weaponSeries),
    followOptions: optionalFunction(raw.followOptions),
    rerollCriticalDamage: raw.rerollCriticalDamage === true,
  });
}

function presentationOptions(value) {
  return Object.freeze((Array.isArray(value) ? value : []).map(option => Object.freeze({ ...option })));
}

function prepareHealthPresentation(raw = {}) {
  const operations = raw.operations && typeof raw.operations === 'object' ? raw.operations : {};
  return Object.freeze({
    modes: presentationOptions(raw.modes),
    operations: Object.freeze(Object.fromEntries(Object.entries(operations).map(([key, value]) => [
      key,
      Object.freeze({
        ...(value && typeof value === 'object' ? value : {}),
        types: presentationOptions(value?.types),
      }),
    ]))),
    describe: optionalFunction(raw.describe),
  });
}

function normalizeDiceColorMap(raw) {
  const source = plainObject(raw);
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    const cleanKey = text(key);
    if (!cleanKey || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const entry = {};
    if (text(value.presetId)) entry.presetId = text(value.presetId);
    if (text(value.bodyColor)) entry.bodyColor = text(value.bodyColor);
    if (text(value.labelColor)) entry.labelColor = text(value.labelColor);
    if (text(value.edgeColor)) entry.edgeColor = text(value.edgeColor);
    if (Object.keys(entry).length) out[cleanKey] = Object.freeze(entry);
  }
  return Object.freeze(out);
}

function prepareDiceUiConfig(raw = {}) {
  const source = plainObject(raw);
  return Object.freeze({
    defaultPresetId: text(source.defaultPresetId) || null,
    rollKindColors: normalizeDiceColorMap(source.rollKindColors),
    damageTypeColors: normalizeDiceColorMap(source.damageTypeColors),
  });
}

function prepareHudConfig(raw = {}, layout) {
  const source = plainObject(raw);
  const hasLeftBadges = Array.isArray(source.leftBadges);
  const leftBadges = (hasLeftBadges ? source.leftBadges : []).slice(0, 6)
    .filter(item => item && typeof item === 'object')
    .map(item => Object.freeze({
      id: text(item.id, 'badge'),
      label: text(item.label, '数值'),
      path: text(item.path),
      icon: text(item.icon, 'sem:status.shield'),
      tone: text(item.tone, 'neutral'),
    }));
  const defaultResources = [
    Object.freeze({
      id: 'hp',
      label: '生命',
      path: 'health.current',
      maxPath: 'health.max',
      tempPath: '',
      nonlethalPath: '',
      color: '#dc2626',
      effect: 'liquid',
      icon: 'sem:status.hp',
    }),
  ];
  const primaryResources = Array.isArray(source.primaryResources)
    ? source.primaryResources.filter(item => item && typeof item === 'object').map(item => Object.freeze({
      id: text(item.id, 'hp'),
      label: text(item.label, '资源'),
      path: text(item.path, 'health.current'),
      maxPath: text(item.maxPath, 'health.max'),
      tempPath: text(item.tempPath),
      nonlethalPath: text(item.nonlethalPath),
      color: text(item.color, '#dc2626'),
      effect: ['liquid', 'energy', 'flame', 'calm'].includes(text(item.effect)) ? text(item.effect) : 'liquid',
      icon: text(item.icon, 'sem:status.hp'),
    }))
    : layout ? [] : defaultResources;
  const allowedSources = new Set(['actions', 'spells', 'items', 'features', 'stances', 'skills', 'passives', 'forms']);
  const defaultMenus = [
    Object.freeze({ id: 'actions', label: '动作', icon: 'sem:weapon.sword', tone: 'combat', source: 'actions', filter: null }),
    Object.freeze({ id: 'items', label: '物品', icon: 'sem:item.potion', tone: 'utility', source: 'items', filter: null }),
  ];
  const commandMenus = Array.isArray(source.commandMenus)
    ? source.commandMenus.slice(0, 4).filter(item => item && typeof item === 'object' && (!layout || allowedSources.has(item.source))).map(item => Object.freeze({
      id: text(item.id, 'menu'),
      label: text(item.label, '菜单'),
      icon: text(item.icon, 'sem:weapon.sword'),
      tone: text(item.tone, 'combat'),
      source: allowedSources.has(text(item.source)) ? text(item.source) : 'actions',
      filter: item.filter && typeof item.filter === 'object' ? Object.freeze({ ...item.filter }) : null,
    }))
    : layout ? [] : defaultMenus;
  const defaultUnarmedAction = source.defaultUnarmedAction && typeof source.defaultUnarmedAction === 'object'
    ? Object.freeze(structuredClone(source.defaultUnarmedAction))
    : null;
  return Object.freeze({
    ...prepareCastOptions(source),
    leftBadges: Object.freeze(leftBadges),
    primaryResources: Object.freeze(primaryResources),
    commandMenus: Object.freeze(commandMenus),
    ...(defaultUnarmedAction ? { defaultUnarmedAction } : {}),
  });
}

function prepareUiConfig(raw = {}) {
  const source = plainObject(raw);
  const layout = prepareRuleLayout(source.layout);
  const radar = plainObject(source.radar);
  const features = plainObject(source.features);
  return Object.freeze({
    sheetStyle: text(source.sheetStyle, 'rating'),
    healthStyle: text(source.healthStyle, 'track'),
    skillPresetLabel: text(source.skillPresetLabel, '快捷添加技能…'),
    radar: Object.freeze({
      scaleBase: Number.isFinite(Number(radar.scaleBase)) ? Number(radar.scaleBase) : null,
      scaleStep: Number.isFinite(Number(radar.scaleStep)) ? Number(radar.scaleStep) : null,
      showModifier: radar.showModifier === true,
      axisDefs: Array.isArray(radar.axisDefs) ? Object.freeze(radar.axisDefs.map(a => Object.freeze({ ...a }))) : null,
    }),
    features: Object.freeze({
      saves: features.saves === true,
      resistances: features.resistances === true,
      spellSlots: features.spellSlots === true,
      classes: features.classes === true,
      forms: features.forms === true,
      currency: features.currency === true,
      sensesRow: features.sensesRow === true,
      fullEditGrid: features.fullEditGrid === true,
      defaultRollMode: text(features.defaultRollMode, 'pool-d10'),
    }),
    dice: prepareDiceUiConfig(source.dice),
    layout,
    hud: prepareHudConfig(source.hud, layout),
    canonicalizeModifierTarget: optionalFunction(source.canonicalizeModifierTarget),
    modifierTargetOptions: frozenArray(source.modifierTargetOptions),
    bonusTypeOptions: frozenArray(source.bonusTypeOptions),
    resistanceOptions: frozenArray(source.resistanceOptions),
    skillPresets: frozenArray(source.skillPresets),
    itemPresets: frozenArray(source.itemPresets),
    featPresets: frozenArray(source.featPresets),
    statusChangeLabels: Object.freeze({ ...plainObject(source.statusChangeLabels) }),
  });
}

function prepareProgression(raw = {}) {
  const source = plainObject(raw);
  const supported = source.supported !== false && [
    source.resolveXpStatus,
    source.previewLevelUp,
    source.applyLevelUp,
    source.revertLastLevelUp,
  ].some(fn => typeof fn === 'function');
  const tracks = Object.freeze(Object.fromEntries(
    Object.entries(plainObject(source.tracks)).map(([key, value]) => [
      key,
      Array.isArray(value) ? Object.freeze([...value]) : (value && typeof value === 'object' ? Object.freeze(structuredClone(value)) : value),
    ]),
  ));
  return Object.freeze({
    supported,
    tracks,
    ...(typeof source.characterBuilder?.prepare === 'function' ? { characterBuilder:source.characterBuilder } : {}),
    resolveXpStatus: actorFunction(source.resolveXpStatus, actor => Object.freeze({
      xp: Math.max(0, Number(actor?.system?.progression?.xp) || 0),
      currentLevel: Math.max(0, Number(actor?.system?.identity?.level) || 0),
      nextLevelXp: null,
      pendingLevels: 0,
      track: text(actor?.system?.progression?.track, 'medium'),
      canLevelUp: false,
      supported: false,
    })),
    previewLevelUp: actorFunction(source.previewLevelUp, () => Object.freeze({
      ok: false,
      blocked: 'progression_not_supported',
      errors: Object.freeze(['当前规则集尚未声明升级成长契约']),
    })),
    applyLevelUp: actorFunction(source.applyLevelUp, () => Object.freeze({
      ok: false,
      changed: false,
      blocked: 'progression_not_supported',
      errors: Object.freeze(['当前规则集尚未声明升级成长契约']),
    })),
    revertLastLevelUp: actorFunction(source.revertLastLevelUp, () => Object.freeze({
      ok: false,
      changed: false,
      blocked: 'progression_not_supported',
      errors: Object.freeze(['当前规则集尚未声明升级成长契约']),
    })),
  });
}

const runtimeDomains = ['resources', 'forms', 'casting', 'items', 'cards'];
const unsupportedOperation = () => ({ changed: false, blocked: 'unknown_actor_operation' });

function prepareCapabilities(declaration, actor, health, statuses, progression, instances, initiative) {
  const runtime = typeof actor.applyRuntimeOperation === 'function' && actor.applyRuntimeOperation !== unsupportedOperation;
  if (declaration != null) {
    if (!Array.isArray(declaration) || declaration.some(name => !runtimeDomains.includes(name))) {
      throw new TypeError('Invalid runtimeCapabilities');
    }
    for (const key of ['createDefault', 'normalizeSystem', 'validateSystem', 'derive']) {
      if (typeof actor[key] !== 'function') throw new TypeError('Missing actor.' + key);
    }
    if (declaration.length && !runtime) throw new TypeError('Missing actor.applyRuntimeOperation');
    if (declaration.includes('cards') && typeof actor.cardLibrary?.apply !== 'function' && typeof actor.ruleCards?.apply !== 'function') {
      throw new TypeError('Missing actor.cardLibrary');
    }
  }
  const runtimeCapabilities = declaration == null ? null : Object.freeze([...new Set(declaration)]);
  const legacy = {
    cards: Boolean(actor.cardLibrary || actor.ruleCards),
    resources: Boolean(actor.resourceDefinitions?.length),
  };
  const capabilities = Object.freeze({
    actor: true, runtime, instances: instances.supported, progression: progression.supported,
    initiative: Boolean(initiative), health: typeof health.resolve === 'function',
    statuses: Boolean(statuses.definitions?.length || typeof statuses.derive === 'function'),
    ...Object.fromEntries(runtimeDomains.map(key => [key, runtimeCapabilities?.includes(key) ?? Boolean(legacy[key])])),
  });
  return { runtimeCapabilities, capabilities };
}

export function prepareRuleset(raw = {}) {
  const apiVersion = Number(raw.apiVersion ?? RULESET_API_VERSION);
  if (apiVersion !== RULESET_API_VERSION) {
    throw new Error(`Unsupported ruleset apiVersion: ${apiVersion}`);
  }

  const actor = raw.actor && typeof raw.actor === 'object' ? raw.actor : {};
  const health = raw.health && typeof raw.health === 'object' ? raw.health : {};
  const statuses = raw.statuses && typeof raw.statuses === 'object' ? raw.statuses : {};
  const importers = raw.importers && typeof raw.importers === 'object' ? raw.importers : {};
  const vision = raw.vision && typeof raw.vision === 'object' ? raw.vision : {};
  const movement = raw.movement && typeof raw.movement === 'object' ? raw.movement : {};
  const calculations = raw.calculations && typeof raw.calculations === 'object' ? raw.calculations : {};
  const dice = raw.dice && typeof raw.dice === 'object' ? raw.dice : {};
  const actions = raw.actions && typeof raw.actions === 'object' ? raw.actions : {};
  const progression = prepareProgression(raw.progression);
  const instances = prepareActorInstances(actor.instances);
  const initiative = optionalFunction(raw.initiative);

  return preserveRuleProfile(raw, Object.freeze({
    apiVersion,
    ...prepareCapabilities(raw.runtimeCapabilities, actor, health, statuses, progression, instances, initiative),
    initiative,
    id: nonEmptyString(raw.id, 'id'),
    title: nonEmptyString(raw.title, 'title'),
    version: nonEmptyString(raw.version, 'version'),
    actor: Object.freeze({
      resourceDefinitions: frozenArray(actor.resourceDefinitions),
      itemUseOperation: actor.itemUseOperation === 'item.use' ? 'item.use' : null,
      createDefault: actorFunction(actor.createDefault, () => ({ name: '', system: {} })),
      createFromImport: actorFunction(actor.createFromImport, (_imported, context = {}) => (
        actorFunction(actor.createDefault, () => ({ name: '', system: {} }))(context)
      )),
      migrateLegacy: actorFunction(actor.migrateLegacy, rawActor => ({
        name: String(rawActor?.name || ''),
        system: rawActor?.system && typeof rawActor.system === 'object' ? structuredClone(rawActor.system) : {},
      })),
      normalizeSystem: actorFunction(actor.normalizeSystem, system => (
        system && typeof system === 'object' && !Array.isArray(system) ? structuredClone(system) : {}
      )),
      validateSystem: actorFunction(actor.validateSystem, () => []),
      derive: actorFunction(actor.derive, actorDocument => ({
        id: String(actorDocument?.id || ''),
        name: String(actorDocument?.name || ''),
      })),
      attributePaths: actorFunction(actor.attributePaths, () => []),
      resolveAttribute: actorFunction(actor.resolveAttribute, () => null),
      ...(actor.ruleCards ? { ruleCards: actor.ruleCards } : {}),
      ...(actor.cardLibrary ? { cardLibrary: actor.cardLibrary } : {}),
      applyRuntimeOperation: actorFunction(actor.applyRuntimeOperation, unsupportedOperation),
      instances,
      templates: Object.freeze({
        copySystem: optionalFunction(actor.templates?.copySystem),
        presets: frozenArray(actor.templates?.presets),
        createFromPreset: optionalFunction(actor.templates?.createFromPreset),
      }),
      portrait: Object.freeze({
        describe: actorFunction(actor.portrait?.describe, document => ({ variantId: null, reference: document.img || null })),
        update: actorFunction(actor.portrait?.update, (document, { reference }) => {
          const previous = document.img;
          document.img = reference;
          if (document.prototypeToken?.texture && (!document.prototypeToken.texture.src || document.prototypeToken.texture.src === previous)) document.prototypeToken.texture.src = reference;
        }),
      }),
      presentation: prepareActorPresentation(actor.presentation),
    }),
    health: Object.freeze({
      supportedModes: frozenArray(health.supportedModes),
      defaultModeForSource: typeof health.defaultModeForSource === 'function'
        ? health.defaultModeForSource
        : () => 'simple',
      createRuntime: optionalFunction(health.createRuntime),
      normalizeRuntime: optionalFunction(health.normalizeRuntime),
      resolve: optionalFunction(health.resolve),
      switchMode: optionalFunction(health.switchMode),
      applyRuntimeOperation: optionalFunction(health.applyRuntimeOperation),
      applyDamage: optionalFunction(health.applyDamage),
      applyHealing: optionalFunction(health.applyHealing),
      presentation: prepareHealthPresentation(health.presentation),
    }),
    statuses: Object.freeze({
      definitions: frozenArray(statuses.definitions),
      derive: optionalFunction(statuses.derive),
      canonicalizeChangeTarget: optionalFunction(statuses.canonicalizeChangeTarget),
      bonusStacking: statuses.bonusStacking === true,
    }),
    vision: prepareVision(vision),
    movement: prepareMovement(movement),
    calculations: prepareCalculations(calculations),
    dice: prepareDice(dice),
    actions: prepareActions(actions),
    combat: Object.freeze({ ...plainObject(raw.combat) }),
    presentation: Object.freeze({ ...plainObject(raw.presentation) }),
    catalogue: Object.freeze({ ...plainObject(raw.catalogue) }),
    progression,
    ui: prepareUiConfig(raw.ui ?? (raw.metadata?.packageFingerprint ? {
      layout: { tabs: [{ id: 'overview', label: '概览' },
        ...(actor.cardLibrary ? [{ id: 'checks', label: '规则卡' }] : [])] },
    } : undefined)),
    importers: Object.freeze({ ...importers }),
    metadata: Object.freeze({ ...(raw.metadata || {}) }),
  }));
}
