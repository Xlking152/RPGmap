const clone = structuredClone;

export const EXCHANGE_SCHEMA_VERSION = 1;
export const EXCHANGE_KINDS = Object.freeze(['actor-card', 'compendium-pack', 'dice-preset', 'aura-preset']);
export const COMPENDIUM_PACK_CATEGORIES = Object.freeze([
  'actors',
  'monsters',
  'actions',
  'spells',
  'items',
  'features',
  'statuses',
  'classes',
  'archetypes',
  'mixed',
]);

const VALID_KIND_SET = new Set(EXCHANGE_KINDS);
const VALID_CATEGORY_SET = new Set(COMPENDIUM_PACK_CATEGORIES);
const VALID_ACTOR_TYPES = new Set(['pc', 'npc', 'monster', 'summon']);
const VALID_DISPOSITIONS = new Set(['friendly', 'neutral', 'hostile']);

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
  const rawDisposition = cleanString(actor.disposition).toLowerCase();
  const payload = {
    name: cleanString(actor.name, '未命名角色'),
    type,
    ...(VALID_DISPOSITIONS.has(rawDisposition) ? { disposition: rawDisposition } : {}),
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
  const rawDisposition = cleanString(data.actor.disposition).toLowerCase();
  const actor = {
    name: cleanString(data.actor.name, '未命名角色'),
    type: VALID_ACTOR_TYPES.has(rawType) ? rawType : 'pc',
    ...(VALID_DISPOSITIONS.has(rawDisposition) ? { disposition: rawDisposition } : {}),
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
  if (item.baseClassId && (Array.isArray(item.replaces) || Array.isArray(item.grants))) {
    return 'archetypes';
  }
  if (item.hitDie && (item.babProgression || item.saveProgressions || Array.isArray(item.classFeatures))) {
    return 'classes';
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
    classes: [],
    archetypes: [],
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
export function parseCompendiumPackJson(raw, expectedRulesetId = null, { includeBuckets = true } = {}) {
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

  // JSON.parse already owns its result. Keep object inputs isolated, and
  // build the second, categorized copy only for callers that consume it.
  const items = typeof raw === 'string' ? data.items : clone(data.items);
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
    ...(includeBuckets && { buckets: bucketCompendiumPackItems(category, items) }),
    pack,
  };
}

const VALID_DICE_TIERS = new Set(['procedural', 'glb']);
const VALID_DICE_MATERIAL_TYPES = new Set(['matte', 'glossy', 'metallic', 'stone', 'plastic', 'glass']);
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const UNSAFE_SVG_PATTERN = /<\s*(?:script|iframe|object|embed|foreignObject|link|style)\b|on[a-z]+\s*=|javascript:|data:|https?:\/\//i;
const SAFE_SVG_ROOT_PATTERN = /^<svg\b[^>]*>[\s\S]*<\/svg>$/i;
const VALID_FACE_DIE_TYPES = new Set(['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100-tens', 'd100-ones']);

function validateDiceMaterial(raw, fieldPrefix) {
  if (!plainObject(raw)) {
    return { ok: false, code: 'invalid_material', error: `${fieldPrefix} 必须是对象` };
  }
  const type = cleanString(raw.type);
  if (!VALID_DICE_MATERIAL_TYPES.has(type)) {
    return {
      ok: false,
      code: 'invalid_material_type',
      error: `${fieldPrefix}.type 无效（允许值：${[...VALID_DICE_MATERIAL_TYPES].join(', ')}）`,
    };
  }
  for (const colorKey of ['bodyColor', 'labelColor', 'edgeColor']) {
    const color = cleanString(raw[colorKey]);
    if (!HEX_COLOR_PATTERN.test(color)) {
      return {
        ok: false,
        code: 'invalid_material_color',
        error: `${fieldPrefix}.${colorKey} 必须是合法的十六进制颜色（如 #1e293b）`,
      };
    }
  }
  const roughness = Number(raw.roughness);
  const metalness = Number(raw.metalness);
  if (!Number.isFinite(roughness) || roughness < 0 || roughness > 1) {
    return { ok: false, code: 'invalid_material_roughness', error: `${fieldPrefix}.roughness 必须在 0 到 1 之间` };
  }
  if (!Number.isFinite(metalness) || metalness < 0 || metalness > 1) {
    return { ok: false, code: 'invalid_material_metalness', error: `${fieldPrefix}.metalness 必须在 0 到 1 之间` };
  }
  return {
    ok: true,
    value: {
      type,
      bodyColor: cleanString(raw.bodyColor),
      labelColor: cleanString(raw.labelColor),
      edgeColor: cleanString(raw.edgeColor),
      roughness,
      metalness,
    },
  };
}

function validateDiceFaces(raw, fieldPrefix) {
  if (raw === undefined || raw === null) return { ok: true, value: {} };
  if (!plainObject(raw)) {
    return { ok: false, code: 'invalid_faces', error: `${fieldPrefix} 必须是按骰型索引的对象` };
  }
  const normalized = {};
  for (const [dieType, faceMap] of Object.entries(raw)) {
    if (!VALID_FACE_DIE_TYPES.has(dieType)) {
      return { ok: false, code: 'invalid_face_die_type', error: `${fieldPrefix}.${dieType} 不是受支持的多面体类型` };
    }
    if (!plainObject(faceMap)) {
      return { ok: false, code: 'invalid_face_map', error: `${fieldPrefix}.${dieType} 必须是面映射对象` };
    }
    normalized[dieType] = {};
    for (const [faceKey, faceConfig] of Object.entries(faceMap)) {
      const cleanKey = cleanString(faceKey);
      if (!cleanKey || !plainObject(faceConfig)) {
        return { ok: false, code: 'invalid_face_entry', error: `${fieldPrefix}.${dieType}.${faceKey} 必须是对象` };
      }
      const entry = {};
      if (faceConfig.text !== undefined) {
        const faceText = cleanString(faceConfig.text);
        if (faceText.length > 12) {
          return { ok: false, code: 'invalid_face_text', error: `${fieldPrefix}.${dieType}.${cleanKey}.text 长度不能超过 12` };
        }
        if (faceText) entry.text = faceText;
      }
      if (faceConfig.svg !== undefined) {
        const svg = cleanString(faceConfig.svg);
        if (svg) {
          if (svg.length > 4096 || !SAFE_SVG_ROOT_PATTERN.test(svg) || UNSAFE_SVG_PATTERN.test(svg)) {
            return {
              ok: false,
              code: 'unsafe_face_svg',
              error: `${fieldPrefix}.${dieType}.${cleanKey}.svg 未通过安全校验（仅允许无脚本、无外链的简易 <svg>）`,
            };
          }
          entry.svg = svg;
        }
      }
      if (Object.keys(entry).length) {
        normalized[dieType][cleanKey] = entry;
      }
    }
  }
  return { ok: true, value: normalized };
}

function validateDicePresetObject(raw) {
  if (!plainObject(raw)) {
    return { ok: false, code: 'missing_preset', error: '缺少有效的 preset 对象' };
  }
  const id = cleanString(raw.id);
  const name = cleanString(raw.name);
  if (!id) return { ok: false, code: 'missing_preset_id', error: 'dice-preset 缺少必填字段 preset.id' };
  if (!name) return { ok: false, code: 'missing_preset_name', error: 'dice-preset 缺少必填字段 preset.name' };
  const tier = cleanString(raw.tier);
  if (!VALID_DICE_TIERS.has(tier)) {
    return { ok: false, code: 'invalid_tier', error: `无效的 preset.tier="${tier}"（仅支持 procedural 或 glb）` };
  }
  const matResult = validateDiceMaterial(raw.material, 'preset.material');
  if (!matResult.ok) return matResult;

  const font = cleanString(raw.font);
  if (!font || font.length > 160) {
    return { ok: false, code: 'invalid_font', error: 'preset.font 必须是非空字符串（不超过 160 字符）' };
  }
  const facesResult = validateDiceFaces(raw.faces, 'preset.faces');
  if (!facesResult.ok) return facesResult;

  if (!plainObject(raw.proceduralFallback)) {
    return { ok: false, code: 'missing_procedural_fallback', error: 'dice-preset 必须包含必填的 preset.proceduralFallback 降级定义' };
  }
  const fbMatResult = validateDiceMaterial(raw.proceduralFallback.material, 'preset.proceduralFallback.material');
  if (!fbMatResult.ok) return fbMatResult;
  const fbFont = cleanString(raw.proceduralFallback.font, font);
  const fbFacesResult = validateDiceFaces(raw.proceduralFallback.faces, 'preset.proceduralFallback.faces');
  if (!fbFacesResult.ok) return fbFacesResult;

  const preset = {
    id,
    name,
    tier,
    material: matResult.value,
    font,
    faces: facesResult.value,
    proceduralFallback: {
      material: fbMatResult.value,
      font: fbFont,
      faces: fbFacesResult.value,
    },
  };
  if (tier === 'glb' && cleanString(raw.glbUrl)) {
    preset.glbUrl = cleanString(raw.glbUrl);
  }
  return { ok: true, value: preset };
}

/**
 * 导出 3D 骰子外观预设为跨端统一 JSON 信封（schemaVersion: 1, kind: 'dice-preset'）。
 */
export function exportDicePresetJson(preset, options = {}) {
  const validated = validateDicePresetObject(preset);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  return {
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'dice-preset',
    exportedAt: cleanString(options.exportedAt, new Date().toISOString()),
    preset: clone(validated.value),
  };
}

/**
 * 校验并解析 3D 骰子外观预设 JSON 信封。
 */
export function parseDicePresetJson(raw) {
  const decoded = parseRawJson(raw);
  if (!decoded.ok) return decoded;
  const data = decoded.value;

  if (!plainObject(data)) {
    return { ok: false, code: 'invalid_envelope', error: '骰子预设 JSON 顶层必须是对象' };
  }
  if (data.schemaVersion !== EXCHANGE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported_schema_version',
      error: `不支持的数据交换格式版本：schemaVersion=${String(data.schemaVersion)}（仅支持 ${EXCHANGE_SCHEMA_VERSION}）`,
    };
  }
  if (data.kind !== 'dice-preset') {
    return {
      ok: false,
      code: 'invalid_kind',
      error: `文件类型不匹配：期望 kind="dice-preset"，实际为 "${String(data.kind || '')}"`,
    };
  }
  const validated = validateDicePresetObject(data.preset);
  if (!validated.ok) return validated;

  const exportedAt = cleanString(data.exportedAt, null);
  return {
    ok: true,
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'dice-preset',
    exportedAt,
    preset: validated.value,
    envelope: {
      schemaVersion: EXCHANGE_SCHEMA_VERSION,
      kind: 'dice-preset',
      exportedAt: exportedAt || new Date().toISOString(),
      preset: clone(validated.value),
    },
  };
}

const VALID_AURA_PULSE_STYLES = new Set(['calm', 'pulse', 'rotate', 'wave']);

export function validateAuraPresetObject(raw) {
  if (!plainObject(raw)) {
    return { ok: false, code: 'invalid_aura_preset', error: 'aura-preset.preset 必须是对象' };
  }
  const id = cleanString(raw.id);
  if (!id) return { ok: false, code: 'missing_aura_id', error: '光环预设 id 不能为空' };
  const name = cleanString(raw.name, id);
  const color = cleanString(raw.color, '#f59e0b');
  if (!HEX_COLOR_PATTERN.test(color)) {
    return { ok: false, code: 'invalid_aura_color', error: '光环颜色必须是合法十六进制色值（如 #f59e0b）' };
  }
  const radiusMeters = Number(raw.radiusMeters);
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > 200) {
    return { ok: false, code: 'invalid_aura_radius', error: '光环半径必须在 0 到 200 米之间' };
  }
  const pulse = VALID_AURA_PULSE_STYLES.has(cleanString(raw.pulse)) ? cleanString(raw.pulse) : 'pulse';
  const texturePath = cleanString(raw.texturePath, '');
  if (texturePath && (texturePath.includes('..') || texturePath.includes('\\') || /^https?:\/\//i.test(texturePath))) {
    return { ok: false, code: 'invalid_texture_path', error: '光环外置贴图路径不允许穿越或外部 URL' };
  }
  return {
    ok: true,
    value: {
      id,
      name,
      color,
      radiusMeters,
      pulse,
      ...(texturePath ? { texturePath } : {}),
      proceduralFallback: raw.proceduralFallback !== false,
    },
  };
}

export function exportAuraPresetJson(preset, options = {}) {
  const validated = validateAuraPresetObject(preset);
  if (!validated.ok) throw new Error(validated.error);
  return {
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'aura-preset',
    exportedAt: cleanString(options.exportedAt, new Date().toISOString()),
    preset: clone(validated.value),
  };
}

export function parseAuraPresetJson(raw) {
  const decoded = parseRawJson(raw);
  if (!decoded.ok) return decoded;
  const data = decoded.value;
  if (!plainObject(data)) {
    return { ok: false, code: 'invalid_envelope', error: '光环预设 JSON 顶层必须是对象' };
  }
  if (data.schemaVersion !== EXCHANGE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported_schema_version',
      error: `不支持的数据交换格式版本：schemaVersion=${String(data.schemaVersion)}（仅支持 ${EXCHANGE_SCHEMA_VERSION}）`,
    };
  }
  if (data.kind !== 'aura-preset') {
    return {
      ok: false,
      code: 'invalid_kind',
      error: `文件类型不匹配：期望 kind="aura-preset"，实际为 "${String(data.kind || '')}"`,
    };
  }
  const validated = validateAuraPresetObject(data.preset);
  if (!validated.ok) return validated;
  return {
    ok: true,
    schemaVersion: EXCHANGE_SCHEMA_VERSION,
    kind: 'aura-preset',
    preset: validated.value,
  };
}

/**
 * 探测任意 JSON 属于 actor-card、compendium-pack、dice-preset 还是 aura-preset。
 */
export function detectExchangeEnvelopeKind(raw) {
  const decoded = parseRawJson(raw);
  if (!decoded.ok || !plainObject(decoded.value)) return null;
  const kind = cleanString(decoded.value.kind);
  return VALID_KIND_SET.has(kind) ? kind : null;
}
