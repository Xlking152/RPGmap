// Deliberately independent of the built-in games. The six text cards
// explain native abilities. Learning a card never grants its ability twice.
import { createCardLibrary } from '../../src/rule-cards/library.js';

const id = 'tide', version = '1.0.0';
const attributes = { force: 3, agility: 4, sense: 2 };
const pools = [
  { id: 'water', name: '潮能', max: 6 },
  { id: 'breath', name: '气息', max: 3 },
];
const skills = [
  { id: 'surge', name: '涌浪', resourceId: 'water', cost: 2 },
  { id: 'veil', name: '雾幕', resourceId: 'water', cost: 1 },
  { id: 'break', name: '破潮', resourceId: 'water', cost: 3 },
  { id: 'dive', name: '潜行', resourceId: 'breath', cost: 1 },
  { id: 'echo', name: '回声', resourceId: 'breath', cost: 2 },
];
const passive = { id: 'current', name: '顺流', bonus: 1 };
const forms = ['shore', 'deep'];
const library = createCardLibrary({ ruleset: id, rulesetVersion: version });

function normalizeSystem(system) {
  return {
    attributes: Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, system?.attributes?.[key] ?? value])),
    resources: Object.fromEntries(pools.map(pool => [pool.id, system?.resources?.[pool.id] ?? pool.max])),
    form: system?.form ?? 'shore',
    ...(Array.isArray(system?.cardLibrary) && { cardLibrary: structuredClone(system.cardLibrary) }),
  };
}

function validateSystem(system) {
  const errors = [];
  if (!forms.includes(system?.form)) errors.push('invalid form');
  for (const key of Object.keys(attributes)) if (!Number.isSafeInteger(system?.attributes?.[key])) errors.push(key);
  for (const pool of pools) {
    const n = system?.resources?.[pool.id];
    if (!Number.isSafeInteger(n) || n < 0 || n > pool.max) errors.push(pool.id);
  }
  return errors;
}

function initiative(actor, { effects = [] } = {}) {
  const dex = actor.system.attributes.agility;
  const tide = actor.system.form === 'deep' ? actor.system.attributes.sense : 0;
  const wind = effects.some(effect => (effect.definitionId ?? effect.id) === 'tailwind' && effect.enabled !== false);
  return { die: '1d12', bonus: dex + passive.bonus + tide + Number(wind), dex };
}

function applyRuntimeOperation(actor, operation) {
  if (library.handles(operation)) return library.apply(actor, operation);
  const system = actor.system;
  if (operation.type === 'variant.set') {
    if (!forms.includes(operation.variantId)) return { changed: false, blocked: 'invalid_form' };
    if (operation.variantId === system.form) return { changed: false, blocked: 'unchanged_form' };
    system.form = operation.variantId;
    return { changed: true, value: system.form };
  }
  if (!['resource.step', 'skill.use'].includes(operation.type)) return { changed: false, blocked: 'unknown_actor_operation' };
  const skill = operation.type === 'skill.use' && skills.find(item => item.id === operation.skillId);
  if (operation.type === 'skill.use' && !skill) return { changed: false, blocked: 'unknown_skill' };
  const pool = pools.find(item => item.id === (skill ? skill.resourceId : operation.resourceId));
  const amount = skill ? -skill.cost : operation.amount;
  if (!pool || !Number.isSafeInteger(amount) || !amount) return { changed: false, blocked: 'invalid_resource' };
  const value = system.resources[pool.id] + amount;
  if (value < 0) return { changed: false, blocked: 'insufficient_resource' };
  if (value > pool.max) return { changed: false, blocked: 'resource_full' };
  system.resources[pool.id] = value;
  return { changed: true, value };
}

export default {
  apiVersion: 1, id, version, title: '潮汐',
  runtimeCapabilities: ['resources', 'forms', 'cards'],
  initiative,
  actor: {
    createDefault: () => ({ name: '引潮人', system: normalizeSystem() }),
    normalizeSystem, validateSystem, applyRuntimeOperation,
    resourceDefinitions: pools,
    cardLibrary: library,
    derive: (actor, context) => ({
      id: actor.id, name: actor.name, ...normalizeSystem(actor.system),
      resources: pools.map(pool => ({ ...pool, current: actor.system.resources[pool.id] })),
      skills: structuredClone(skills), passives: [{ ...passive }], initiative: initiative(actor, context),
    }),
  },
};

const textPack = {
  kind: 'rule-card-pack', version: 3, ruleset: id, revision: '1',
  compatibility: { rulesetVersion: version }, templates: [],
};
export const tidePack = {
  ...textPack, packId: 'tide-basics', title: '潮汐手册',
  cards: [
    ...skills.map(skill => ({
      id: skill.id, name: skill.name, templateId: 'text',
      description: '消耗' + pools.find(pool => pool.id === skill.resourceId).name + ' ' + skill.cost + ' 点。',
    })),
    { id: passive.id, name: passive.name, templateId: 'text', description: '被动。先攻加 1。' },
  ],
};
export const tideExpansion = {
  ...textPack, packId: 'tide-lore', title: '航海见闻',
  cards: [{ id: 'reef', name: '夜礁', templateId: 'text', description: '低潮露出礁石，通行由主持人裁定。' }],
};
