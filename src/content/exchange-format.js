const clone = structuredClone;

export const EXCHANGE_SCHEMA_VERSION = 1;
export const EXCHANGE_KINDS = Object.freeze(['actor-card', 'compendium-pack']);
export const COMPENDIUM_PACK_CATEGORIES = Object.freeze([
  'actors',
  'monsters',
  'actions',
  'spells',
  'items',
  'features',
  'statuses',
  'mixed',
]);

const VALID_KIND_SET = new Set(EXCHANGE_KINDS);
const VALID_CATEGORY_SET = new Set(COMPENDIUM_PACK_CATEGORIES);
const VALID_ACTOR_TYPES = new Set(['pc', 'npc', 'monster', 'summon']);

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cleanString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function parseRawJson(raw) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: false, code: 'empty_json', error: 'JSON 内容为空' };
    }
    try {
      return { ok: true, value: JSON.parse(trimmed) };
    } catch (error) {
      return { ok: false, code: 'invalid_json', error: `JSON 解析失败：${error?.message || error}` };
    }
  }
  if (plainObject(raw)) {
    return { ok: true, value: raw };
  }
  return { ok: false, code: 'invalid_input', error: '导入数据必须是 JSON 字符串或对象' };
}

/**
 * 导出单张角色卡为跨端统一 JSON 信封（schemaVersion: 1, kind: 'actor-card'）。
 */
export function exportActorCardJson(actor, rulesetId, options = {}) {
  if (!plainObject(actor)) {
    throw new Error('exportActorCardJson requires an actor object');
  }
  const resolvedRulesetId = cleanString(rulesetId || actor.rulesetId);
  if (!resolvedRulesetId) {
    throw new Error('exportActorCardJson requires a non-empty rulesetId');
  }
  const rawType = cleanString(actor.type, 'pc');
  const type = VALID_ACTOR_TYPES.has(rawType) ? rawType : 'pc';
  const payload = {
    name: cleanString(actor.name, '未命名角色'),
    type,
    system: plainObject(actor.system) ? clone(actor.system) : {},
  };
  if (typeof actor.img === 'string' && actor.img.trim()) {
    payload.img = actor.img;
  } else if (typeof actor.avatarDataUrl === 'string' && actor.avatarDataUrl.trim()) {
    payload.img = actor.avatarDataUrl;
  }
  if (Array.isArray(actor.effects)) {
    payload.effects = clone(actor.effects);
  }
  if (plainObject(actor.prototypeToken)) {
    payload.prototypeToken = clone(actor.prototypeToken);
  }

  return {
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'actor-card',
    rulesetId: resolvedRulesetId,
    exportedAt: cleanString(options.exportedAt, new Date().toISOString()),
    actor: payload,
  };
}

/**
 * 校验并解析单张角色卡 JSON 信封。
 */
export function parseActorCardJson(raw, expectedRulesetId = null) {
  const decoded = parseRawJson(raw);
  if (!decoded.ok) return decoded;
  const data = decoded.value;

  if (!plainObject(data)) {
    return { ok: false, code: 'invalid_envelope', error: '角色卡 JSON 顶层必须是对象' };
  }
  if (data.schemaVersion !== EXCHANGE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported_schema_version',
      error: `不支持的数据交换格式版本：schemaVersion=${String(data.schemaVersion)}（仅支持 ${EXCHANGE_SCHEMA_VERSION}）`,
    };
  }
  if (data.kind !== 'actor-card') {
    return {
      ok: false,
      code: 'invalid_kind',
      error: `文件类型不匹配：期望 kind="actor-card"，实际为 "${String(data.kind || '')}"`,
    };
  }
  const rulesetId = cleanString(data.rulesetId);
  if (!rulesetId) {
    return { ok: false, code: 'missing_ruleset_id', error: '角色卡缺少必填字段 rulesetId' };
  }
  const expected = cleanString(expectedRulesetId);
  if (expected && rulesetId !== expected) {
    return {
      ok: false,
      code: 'ruleset_mismatch',
      rulesetId,
      expectedRulesetId: expected,
      error: `规则集不匹配：当前世界使用「${expected}」，但该角色卡属于「${rulesetId}」，无法直接导入。`,
    };
  }
  if (!plainObject(data.actor)) {
    return { ok: false, code: 'missing_actor', error: '角色卡缺少有效的 actor 对象' };
  }
  if (!plainObject(data.actor.system)) {
    return { ok: false, code: 'missing_actor_system', error: '角色卡缺少有效的 actor.system 数据对象' };
  }

  const rawType = cleanString(data.actor.type, 'pc');
  const actor = {
    name: cleanString(data.actor.name, '未命名角色'),
    type: VALID_ACTOR_TYPES.has(rawType) ? rawType : 'pc',
    ...(typeof data.actor.img === 'string' && data.actor.img.trim() ? { img: data.actor.img } : {}),
    system: clone(data.actor.system),
    effects: Array.isArray(data.actor.effects) ? clone(data.actor.effects) : [],
    ...(plainObject(data.actor.prototypeToken) ? { prototypeToken: clone(data.actor.prototypeToken) } : {}),
  };

  return {
    ok: true,
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'actor-card',
    rulesetId,
    exportedAt: cleanString(data.exportedAt, null),
    actor,
    envelope: {
      schemaVersion: EXCHANGE_SCHEMA_VERSION,
      kind: 'actor-card',
      rulesetId,
      exportedAt: cleanString(data.exportedAt, new Date().toISOString()),
      actor,
    },
  };
}

/**
 * 导出分类合集包为跨端统一 JSON 信封（schemaVersion: 1, kind: 'compendium-pack'）。
 */
export function exportCompendiumPackJson({
  rulesetId,
  category = 'mixed',
  packId = 'custom-pack',
  name = '自定义合集',
  version = '1.0.0',
  items = [],
  description = '',
  exportedAt = null,
} = {}) {
  const resolvedRulesetId = cleanString(rulesetId);
  if (!resolvedRulesetId) {
    throw new Error('exportCompendiumPackJson requires a non-empty rulesetId');
  }
  const resolvedCategory = cleanString(category);
  if (!VALID_CATEGORY_SET.has(resolvedCategory)) {
    throw new Error(`Invalid compendium category: ${resolvedCategory}`);
  }
  if (!Array.isArray(items)) {
    throw new Error('exportCompendiumPackJson requires items to be an array');
  }

  const envelope = {
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'compendium-pack',
    rulesetId: resolvedRulesetId,
    category: resolvedCategory,
    packId: cleanString(packId, `${resolvedRulesetId}-${resolvedCategory}`),
    name: cleanString(name, '未命名合集包'),
    version: cleanString(version, '1.0.0'),
    exportedAt: cleanString(exportedAt, new Date().toISOString()),
    items: clone(items),
  };
  if (cleanString(description)) {
    envelope.description = cleanString(description);
  }
  return envelope;
}

function classifyMixedPackItem(item) {
  if (!plainObject(item)) return null;
  const explicit = cleanString(item.packCategory || item.entryKind || item.kind);
  if (explicit && VALID_CATEGORY_SET.has(explicit) && explicit !== 'mixed') {
    return explicit;
  }
  if (explicit === 'actor-card' || plainObject(item.actor)) {
    const actorType = cleanString(item.actor?.type || item.type, 'pc');
    return actorType === 'pc' ? 'actors' : 'monsters';
  }
  if (plainObject(item.system)) {
    const actorType = cleanString(item.type, 'pc');
    return actorType === 'pc' ? 'actors' : 'monsters';
  }
  if (item.category === 'spell' || item.spellLevel !== undefined || item.cost?.type === 'spellSlot') {
    return 'spells';
  }
  if (item.targeting || item.check || item.effects?.damage || item.effects?.healing || item.effects?.applyStatuses) {
    return 'actions';
  }
  if (item.scopes || Array.isArray(item.changes)) {
    return 'statuses';
  }
  if (item.usable !== undefined || item.weight !== undefined || item.equipped !== undefined || item.quantity !== undefined) {
    return 'items';
  }
  if (item.featureType || item.source || item.prerequisites !== undefined || Array.isArray(item.modifiers)) {
    return 'features';
  }
  return 'items';
}

export function bucketCompendiumPackItems(category, items) {
  const buckets = {
    actors: [],
    monsters: [],
    actions: [],
    spells: [],
    items: [],
    features: [],
    statuses: [],
  };
  for (const rawItem of Array.isArray(items) ? items : []) {
    if (!plainObject(rawItem)) continue;
    const item = clone(rawItem);
    if (category !== 'mixed') {
      if (buckets[category]) buckets[category].push(item);
      continue;
    }
    const target = classifyMixedPackItem(item);
    if (target && buckets[target]) {
      buckets[target].push(item.actor && plainObject(item.actor) ? clone(item.actor) : item);
    }
  }
  return buckets;
}

/**
 * 校验并解析分类合集包 JSON 信封。
 */
export function parseCompendiumPackJson(raw, expectedRulesetId = null) {
  const decoded = parseRawJson(raw);
  if (!decoded.ok) return decoded;
  const data = decoded.value;

  if (!plainObject(data)) {
    return { ok: false, code: 'invalid_envelope', error: '合集包 JSON 顶层必须是对象' };
  }
  if (data.schemaVersion !== EXCHANGE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported_schema_version',
      error: `不支持的数据交换格式版本：schemaVersion=${String(data.schemaVersion)}（仅支持 ${EXCHANGE_SCHEMA_VERSION}）`,
    };
  }
  if (data.kind !== 'compendium-pack') {
    return {
      ok: false,
      code: 'invalid_kind',
      error: `文件类型不匹配：期望 kind="compendium-pack"，实际为 "${String(data.kind || '')}"`,
    };
  }
  const rulesetId = cleanString(data.rulesetId);
  if (!rulesetId) {
    return { ok: false, code: 'missing_ruleset_id', error: '合集包缺少必填字段 rulesetId' };
  }
  const expected = cleanString(expectedRulesetId);
  if (expected && rulesetId !== expected) {
    return {
      ok: false,
      code: 'ruleset_mismatch',
      rulesetId,
      expectedRulesetId: expected,
      error: `规则集不匹配：当前世界使用「${expected}」，但该合集包属于「${rulesetId}」，无法直接导入。`,
    };
  }
  const category = cleanString(data.category);
  if (!VALID_CATEGORY_SET.has(category)) {
    return {
      ok: false,
      code: 'invalid_category',
      error: `无效的合集分类 category="${category}"，允许值：${COMPENDIUM_PACK_CATEGORIES.join(', ')}`,
    };
  }
  const packId = cleanString(data.packId);
  if (!packId) {
    return { ok: false, code: 'missing_pack_id', error: '合集包缺少必填字段 packId' };
  }
  const name = cleanString(data.name, packId);
  const version = cleanString(data.version, '1.0.0');
  if (!Array.isArray(data.items)) {
    return { ok: false, code: 'missing_items', error: '合集包缺少有效的 items 数组' };
  }

  const items = clone(data.items);
  const buckets = bucketCompendiumPackItems(category, items);
  const pack = {
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'compendium-pack',
    rulesetId,
    category,
    packId,
    name,
    version,
    ...(cleanString(data.description) ? { description: cleanString(data.description) } : {}),
    ...(cleanString(data.exportedAt) ? { exportedAt: cleanString(data.exportedAt) } : {}),
    items,
  };

  return {
    ok: true,
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'compendium-pack',
    rulesetId,
    category,
    packId,
    name,
    version,
    items,
    buckets,
    pack,
  };
}

/**
 * 探测任意 JSON 属于 actor-card 还是 compendium-pack。
 */
export function detectExchangeEnvelopeKind(raw) {
  const decoded = parseRawJson(raw);
  if (!decoded.ok || !plainObject(decoded.value)) return null;
  const kind = cleanString(decoded.value.kind);
  return VALID_KIND_SET.has(kind) ? kind : null;
}
