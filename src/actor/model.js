import { missingOperationCapability } from '../ruleset/context.js';
import { templatePortraitUrl } from '../ruleset/icon-url.js';
import { getCompatibilityRuleset } from '../ruleset/active-compat.js';
import { normalizeActorClassification } from './classification.js';
import { normalizeActorPublicProfile } from './public-profile.js';
import { reconcileItemLight } from './item-light.js';

const clone = structuredClone;

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function text(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function image(value) {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || null;
}

function normalizePrototypeToken(raw, actorImg = null) {
  const source = object(raw);
  const textureSource = typeof source.texture === 'string'
    ? source.texture
    : object(source.texture).src;
  return {
    ...clone(source),
    texture: {
      ...clone(object(source.texture)),
      src: image(textureSource) || image(actorImg),
    },
    color: text(source.color, '#3d9b63'),
    diameterMeters: Math.max(0.1, finite(source.diameterMeters ?? source.size, 1)),
    showName: source.showName !== false,
    ...(Array.isArray(source.auras) ? { auras: clone(source.auras) } : {}),
  };
}

function uid(prefix) {
  const value = globalThis.crypto?.randomUUID?.()
    || `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `${prefix}-${value}`;
}

function actorRules(ruleset = getCompatibilityRuleset()) {
  const actor = ruleset?.actor;
  const required = [
    'createDefault', 'createFromImport', 'migrateLegacy', 'normalizeSystem',
    'validateSystem', 'derive', 'attributePaths', 'resolveAttribute', 'applyRuntimeOperation',
  ];
  for (const key of required) {
    if (typeof actor?.[key] !== 'function') throw new Error(`Active ruleset does not implement actor.${key}`);
  }
  return actor;
}

function compatibleActor(actor, ruleset = getCompatibilityRuleset()) {
  if (actor?.system && typeof actor.system === 'object' && !Array.isArray(actor.system)) return actor;
  return createActorDocument(actor, { ruleset });
}

function shell(raw = {}, {
  name = '',
  system = {},
  img = undefined,
  prototypeToken = undefined,
} = {}) {
  const source = object(raw);
  const now = new Date().toISOString();
  const actorImg = image(img === undefined ? source.img : img);
  const prototype = prototypeToken === undefined ? source.prototypeToken : prototypeToken;
  const classification = normalizeActorClassification(source, {
    legacy: source.type === undefined && source.partyId === undefined,
  });
  const document = {
    ...clone(source),
    id: text(source.id == null ? '' : String(source.id), uid('actor')),
    name: text(name, text(source.name, '未命名角色')).slice(0, 80),
    img: actorImg,
    prototypeToken: normalizePrototypeToken(prototype, actorImg),
    publicProfile: normalizeActorPublicProfile(source.publicProfile),
    type: classification.type,
    partyId: classification.partyId,
    ...(source.disposition !== undefined ? { disposition: classification.disposition } : {}),
    ...(Array.isArray(source.auras) ? { auras: clone(source.auras) } : {}),
    system: clone(object(system)),
    effects: Array.isArray(source.effects) ? clone(source.effects) : [],
    notes: typeof source.notes === 'string' ? source.notes : '',
    createdAt: text(source.createdAt, now),
    updatedAt: text(source.updatedAt, text(source.createdAt, now)),
  };
  delete document.forms;
  delete document.currentFormId;
  delete document.runtime;
  return document;
}

export function createActorDocument(raw = {}, { ruleset = getCompatibilityRuleset() } = {}) {
  const rules = actorRules(ruleset);
  const migrated = object(rules.migrateLegacy(clone(object(raw)), { ruleset }));
  const normalized = rules.normalizeSystem(migrated.system, { actor: raw, ruleset });
  return shell(raw, {
    name: migrated.name,
    system: normalized,
    img: migrated.img === undefined ? raw?.img : migrated.img,
    prototypeToken: migrated.prototypeToken === undefined ? raw?.prototypeToken : migrated.prototypeToken,
  });
}

export function createDefaultActor({ id, name, type = 'pc', partyId = undefined, disposition = undefined, ruleset = getCompatibilityRuleset() } = {}) {
  const rules = actorRules(ruleset);
  const created = object(rules.createDefault({ id, name, ruleset }));
  const raw = { id, name: name || created.name, type, partyId, ...(disposition !== undefined ? { disposition } : {}) };
  return shell(raw, {
    name: name || created.name,
    img: created.img,
    prototypeToken: created.prototypeToken?.diameterMeters != null || created.prototypeToken?.size != null
      ? created.prototypeToken : {...created.prototypeToken,diameterMeters:1.5,sizeProfileVersion:2},
    system: rules.normalizeSystem(created.system, { actor: raw, ruleset }),
  });
}

export function createActorFromRulesetImport(imported, {
  id,
  name,
  type = 'pc',
  partyId = undefined,
  disposition = undefined,
  variantId,
  variantName,
  ruleset = getCompatibilityRuleset(),
} = {}) {
  const rules = actorRules(ruleset);
  const created = object(rules.createFromImport(clone(imported), {
    actorId: id,
    name,
    variantId,
    variantName,
    idFactory: uid,
    ruleset,
  }));
  const raw = { id, name: name || created.name, type, partyId, ...(disposition !== undefined ? { disposition } : {}) };
  return shell(raw, {
    name: name || created.name,
    img: created.img,
    prototypeToken: created.prototypeToken,
    system: rules.normalizeSystem(created.system, { actor: raw, ruleset }),
  });
}

export function normalizeActorDocument(actor, { ruleset = getCompatibilityRuleset() } = {}) {
  return createActorDocument(actor, { ruleset });
}

export function validateActorDocument(actor, { ruleset = getCompatibilityRuleset() } = {}) {
  const documentErrors = [];
  if (!text(actor?.id == null ? '' : String(actor.id))) documentErrors.push('actor.id is required');
  if (!text(actor?.name)) documentErrors.push('actor.name is required');
  if (!actor?.prototypeToken || typeof actor.prototypeToken !== 'object' || Array.isArray(actor.prototypeToken)) {
    documentErrors.push('actor.prototypeToken must be an object');
  }
  if (!actor?.system || typeof actor.system !== 'object' || Array.isArray(actor.system)) {
    documentErrors.push('actor.system must be an object');
  }
  if (!actor?.publicProfile || typeof actor.publicProfile !== 'object' || Array.isArray(actor.publicProfile)) {
    documentErrors.push('actor.publicProfile must be an object');
  }
  const systemErrors = actorRules(ruleset).validateSystem(actor?.system, { actor, ruleset });
  return [...documentErrors, ...(Array.isArray(systemErrors) ? systemErrors.map(String) : [])];
}

export function deriveActorDocument(actor, context = {}) {
  if (!actor) return null;
  const ruleset = getCompatibilityRuleset(context.ruleset);
  return actorRules(ruleset).derive(compatibleActor(actor, ruleset), context);
}

export function describeActor(actor, context = {}) {
  if (!actor) return null;
  const ruleset = getCompatibilityRuleset(context.ruleset);
  const presentation = actorRules(ruleset).presentation.describe(compatibleActor(actor, ruleset), context);
  if (!presentation || presentation.avatarDataUrl || !actor.prototypeToken?.portraitIcon) return presentation;
  const portrait = actor.img || actor.prototypeToken.texture?.src || templatePortraitUrl(actor, ruleset);
  return portrait ? { ...presentation, avatarDataUrl: portrait } : presentation;
}

export function describeActorSheet(actor, context = {}) {
  if (!actor) return null;
  const ruleset = getCompatibilityRuleset(context.ruleset);
  return actorRules(ruleset).presentation.describeSheet(compatibleActor(actor, ruleset), context);
}

export function listActorAttributePaths(actor, context = {}) {
  if (!actor) return [];
  const ruleset = getCompatibilityRuleset(context.ruleset);
  const value = actorRules(ruleset).attributePaths(compatibleActor(actor, ruleset), context);
  return Array.isArray(value) ? value : [];
}

export function resolveActorAttribute(actor, path, context = {}) {
  if (!actor) return null;
  const ruleset = getCompatibilityRuleset(context.ruleset);
  return actorRules(ruleset).resolveAttribute(compatibleActor(actor, ruleset), String(path || ''), context);
}

export function explainActorCalculation(actor, target, context = {}) {
  if (!actor) return null;
  const ruleset = getCompatibilityRuleset(context.ruleset);
  return ruleset.calculations.explain(compatibleActor(actor, ruleset), {
    target: String(target || ''),
    context,
  });
}

export function performActorOperation(actor, operation = {}, context = {}) {
  return evaluateActorOperation(actor, operation, context, true);
}

export function previewActorOperation(actor, operation = {}, context = {}) {
  return evaluateActorOperation(actor, operation, context, false);
}

function evaluateActorOperation(target, operation, context, commit) {
  if (!target) return { changed: false, blocked: 'missing_actor' };
  const ruleset = getCompatibilityRuleset(context.ruleset);
  const missing = missingOperationCapability(ruleset, operation.type);
  if (missing) return { changed: false, blocked: 'ruleset_capability_missing', capability: missing };
  const actor = target.system && typeof target.system === 'object' && !Array.isArray(target.system)
    ? clone(target) : createActorDocument(target, { ruleset });
  const api = actorRules(ruleset);
  const input = { ...context, ruleset, actor };
  actor.system = api.normalizeSystem(actor.system, input);
  const result = api.applyRuntimeOperation(actor, clone(operation), input) || {};
  if (result.changed !== true || result.blocked) return { ...result, changed: false, blocked: result.blocked || null };
  if (actor.id !== target.id && target.id) return { changed: false, blocked: 'actor_identity_changed' };
  if (ruleset.runtimeCapabilities) {
    const errors = api.validateSystem(actor.system, input);
    if (!Array.isArray(errors) || errors.length) return { changed: false, blocked: 'invalid_actor_system', errors };
  }
  if (['item.consume', 'item.upsert', 'item.delete'].includes(operation.type)) {
    const itemId = result.value?.id ?? String(operation.itemId ?? operation.id ?? '').trim();
    if (itemId) {
      const light = reconcileItemLight(actor, itemId, operation.type === 'item.upsert');
      if (light && result.value?.lighting) result.value.lighting = clone(light);
    }
  }
  if (!commit) return { ...result, changed: false, blocked: null, preview: actor };
  actor.updatedAt = new Date().toISOString();
  for (const key of Object.keys(target)) if (!Object.hasOwn(actor, key)) delete target[key];
  Object.assign(target, actor);
  return { ...result, changed: true, blocked: null };
}
