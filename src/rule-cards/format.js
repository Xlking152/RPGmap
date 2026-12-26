import {
  CARD_FILE_BYTES, CARD_PACK_LIMIT, bytes as textBytes, cardShape, checkCard, checkData, checkDescription,
  checkCollectionSize, checkId, checkSize, checkText, readCardFile, splitCardPack, uniqueList,
} from './data.js';
import { createTemplateIndex, resolveFieldValues } from './templates.js';
import { categoryIndex } from './directories.js';

export const LIBRARY_VERSION = 3;
export const LIBRARY_KIND = 'rule-card-pack';
export const EXTENSION_KIND = 'rule-card-extension';
const optional = ['summary', 'description', 'source', 'rules', 'instructions', 'requirements', 'icon', 'tags', 'category', 'values', 'modules', 'originalText', 'access'];

export function readLibraryInput(input) {
  if (typeof input !== 'string') checkData(input);
  const file = readCardFile(input);
  if (typeof input === 'string') checkData(file);
  return file;
}

export function isLibraryPack(file) {
  return file?.kind === LIBRARY_KIND || file?.version === LIBRARY_VERSION;
}

// This authoring format stops at the import boundary. Collections, learned
// instances, approval requests and exports all carry the same v3 definitions.
function expandExtension(input) {
  checkData(input);
  checkSize(input);
  cardShape(input, ['kind', 'version', 'ruleset', 'rulesetVersion', 'packId', 'revision', 'title'],
    ['description', 'resources', 'dependencies', 'templates', 'categories', 'skills'], '规则卡扩展');
  checkCard(input.version === 1, '规则卡扩展格式版本不兼容');
  const { ruleset, rulesetVersion, packId, revision, title, description, resources, dependencies, templates } = input;
  checkId(rulesetVersion, '适用规则版本');
  const compatibility = { rulesetVersion };
  if (resources !== undefined) compatibility.resources = resources;
  if (dependencies !== undefined) compatibility.extensions = dependencies;
  const categories = [], cards = [];
  function skills(rows = [], category) {
    checkCard(Array.isArray(rows) && cards.length + rows.length <= CARD_PACK_LIMIT, '技能列表无效或过长');
    for (const row of rows) {
      checkCard(typeof row?.description === 'string' && row.description.trim(), '扩展技能需要完整描述');
      checkCard(!category || row.category === undefined || row.category === category, '技能分类与所属目录冲突');
      cards.push({ templateId: 'text', ...row, ...(category && { category }) });
    }
  }
  function branches(rows = [], parent) {
    checkCard(Array.isArray(rows), '扩展目录须为列表');
    for (const row of rows) {
      cardShape(row, ['id', 'name'], ['icon', 'skills', 'children'], '扩展目录');
      const { id, name, icon } = row;
      checkId(id, '分类编号');
      checkCard(categories.length < 256, '扩展目录超过 256 项');
      categories.push({ id, name, ...(icon !== undefined && { icon }), ...(parent && { parent }) });
      skills(row.skills, id);
      branches(row.children, id);
    }
  }
  branches(input.categories);
  skills(input.skills);
  return { kind: LIBRARY_KIND, version: LIBRARY_VERSION, ruleset, packId, revision, title,
    ...(description !== undefined && { description }), compatibility,
    ...(templates !== undefined && { templates }), categories, cards };
}

export function validateCardRequirements({ compatibility, packId }) {
  if (compatibility === undefined) return;
  cardShape(compatibility, [], ['rulesetVersion', 'modules', 'resources', 'extensions'], '兼容要求');
  const { rulesetVersion, modules, resources, extensions } = compatibility;
  if (rulesetVersion !== undefined || resources !== undefined || extensions !== undefined) {
    checkId(rulesetVersion, '适用规则版本');
  }
  if (modules !== undefined) uniqueList(modules, '所需模块');
  if (resources !== undefined) {
    for (const key of uniqueList(resources, '所需资源', 256)) checkId(key, '所需资源编号');
  }
  if (extensions !== undefined) {
    const seen = new Set([packId]);
    for (const dep of uniqueList(extensions, '所需扩展')) {
      cardShape(dep, ['packId', 'revision'], [], '扩展依赖');
      checkId(dep.packId, '所需扩展编号');
      checkId(dep.revision, '所需扩展版本');
      checkCard(!seen.has(dep.packId), '不允许重复依赖或依赖扩展自身 ' + dep.packId);
      seen.add(dep.packId);
    }
  }
}

export function validateDefinition(card, template) {
  cardShape(card, ['id', 'name', 'templateId'], optional, '卡片定义');
  checkId(card.id, '卡片编号');
  checkText(card.name, '卡片名称');
  for (const key of ['summary', 'description', 'source', 'rules', 'instructions', 'requirements']) {
    if (card[key] !== undefined) checkDescription(card[key]);
  }
  if (card.icon !== undefined) checkId(card.icon, '图标编号');
  if (card.category !== undefined) checkId(card.category, '分类编号');
  if (card.tags !== undefined) for (const tag of uniqueList(card.tags, '标签列表')) checkText(tag, '标签');
  resolveFieldValues(template, card.values);
  const parts = card.modules === undefined ? {} : card.modules;
  cardShape(parts, template.modules, [], '卡片功能');
  for (const key of template.modules) {
    const part = parts[key];
    checkCard(part && typeof part === 'object' && !Array.isArray(part), '功能配置无效 ' + key);
  }
  if (!template.modules.length) checkCard(card.description?.trim(), '文字卡需要完整描述');
  if (card.originalText !== undefined) {
    checkCard(card.templateId === 'text', '原始配置只能保留在纯文字说明中');
    checkDescription(card.originalText);
  }
}

// Explicit, non-executable recovery of a same-ruleset card with a future
// module. Never treat failed validation as permission to import executable data.
export function archiveAsText(input, ruleset) {
  const pack = readLibraryInput(input);
  checkCard(pack.kind === LIBRARY_KIND && pack.version === LIBRARY_VERSION && pack.ruleset === ruleset,
    '仅支持同规则的通用卡包');
  checkId(pack.packId);
  checkId(pack.revision);
  checkCard(Array.isArray(pack.cards) && pack.cards.length && pack.cards.length <= CARD_PACK_LIMIT, '需要卡片清单');
  const cards = pack.cards.map(card => {
    checkId(card?.id);
    checkText(card.name, '卡片名称');
    checkCard(card.description?.trim?.(), '只允许保留有描述的文字卡');
    const originalText = JSON.stringify({ card, templates: pack.templates });
    checkCard(!/"(?:script|code|eval|__proto__|operation|permissions?|role|owner|onload|onclick)"\s*:/i.test(originalText),
      '拒绝导入含指令或权限的配置');
    checkDescription(originalText);
    return { id: card.id, name: card.name, templateId: 'text', description: card.description, originalText,
      instructions: '仅作说明。原配置已作为文字保留，未启用任何自动效果。' };
  });
  return { kind: LIBRARY_KIND, version: LIBRARY_VERSION, ruleset, packId: pack.packId + '-text', revision: pack.revision, cards };
}

export function parseLibraryPack(input, adapter, actor, assembled = false) {
  if (input?.kind === EXTENSION_KIND) {
    input = expandExtension(input);
    // A compact tree can grow beyond one exchange file after flattening.
    assembled = true;
  }
  cardShape(input, ['kind', 'version', 'ruleset', 'packId', 'revision', 'cards'],
    ['title', 'description', 'compatibility', 'templates', 'categories'], '通用规则卡包');
  checkCard(input.kind === LIBRARY_KIND && input.version === LIBRARY_VERSION, '通用规则卡包格式或版本不兼容');
  checkCard(input.ruleset === adapter.ruleset, '规则卡包和当前规则集不一致');
  checkId(input.packId, '来源包编号');
  checkId(input.revision, '来源版本');
  if (input.title !== undefined) checkText(input.title, '来源包名称');
  if (input.description !== undefined) checkDescription(input.description);
  validateCardRequirements(input);
  const required = input.compatibility;
  if (required?.rulesetVersion !== undefined) {
    checkCard(required.rulesetVersion === adapter.rulesetVersion, '要求规则版本 ' + required.rulesetVersion);
  }
  for (const key of required?.modules || []) {
    checkCard(adapter.modules.includes(key), '缺少所需模块 ' + key);
  }
  checkCard(Array.isArray(input.cards) && input.cards.length && input.cards.length <= CARD_PACK_LIMIT,
    '每包需要 1 到 ' + CARD_PACK_LIMIT + ' 张卡');
  const index = createTemplateIndex(input.templates);
  categoryIndex(input.categories, input.templates, input.cards);
  const seen = new Set();
  for (const [i, card] of input.cards.entries()) {
    try {
      checkId(card?.templateId, '卡片模板编号');
      const template = index.resolve(card.templateId);
      validateDefinition(card, template);
      if (card.access !== undefined) {
        checkCard(adapter.access, '当前规则不支持获得条件');
        adapter.access(card, template);
      }
      checkCard(!seen.has(card.id), '包内卡片编号重复 ' + card.id);
      seen.add(card.id);
      for (const key of template.modules) {
        checkCard(adapter.modules.includes(key), '当前规则不支持功能 ' + key);
        adapter.validate(key, card.modules[key], actor, card);
      }
    } catch (error) {
      checkCard(false, '第 ' + (i + 1) + ' 张 · ' + error.message, error.code);
    }
  }
  const pack = structuredClone(input);
  pack.templates ??= [];
  if (assembled) {
    // Large sources must still be exportable as independently valid files.
    if (checkCollectionSize(pack) > CARD_FILE_BYTES) splitLibraryPack(pack);
  } else checkSize(pack);
  return pack;
}

// A subset carries its entire inheritance chain, never resolved copies of
// fields. This also permits splitting a library accumulated over many imports.
export function selectDefinitions(pack, ids) {
  const wanted = new Set(ids);
  const cards = pack.cards.filter(c => wanted.has(c.id));
  checkCard(cards.length && cards.length === wanted.size, '请选择有效的卡片编号');
  const index = createTemplateIndex(pack.templates);
  const templates = index.dependencies(cards.map(c => c.templateId));
  const selected = { ...pack, cards: structuredClone(cards), templates };
  if (pack.categories) selected.categories = categoryIndex(pack.categories, templates, cards).dependencies();
  return selected;
}

export function splitLibraryPack(pack) {
  if (!isLibraryPack(pack)) return splitCardPack(pack);
  const bytes = value => textBytes(JSON.stringify(value));
  // Whole packages may intentionally include empty branches and templates
  // for the next author. Prune dependencies only on selective exports.
  if (pack.cards.length <= CARD_PACK_LIMIT && bytes(pack) <= CARD_FILE_BYTES) return [pack];
  const index = createTemplateIndex(pack.templates);
  const header = bytes({ ...pack, templates: [], cards: [] });
  const parts = [], deps = new Map();
  let ids = [], size = header;
  const included = new Set();
  // Keep the entire template tree in the first volume where possible.
  // Each following volume still gets its own dependency closure.
  const all = bytes({ ...pack, templates:pack.templates || [], cards: [] });
  if (all + bytes(pack.cards[0]) <= CARD_FILE_BYTES) {
    size = all;
    for (const t of pack.templates || []) included.add(t.id);
  }
  function flush() {
    const picked = new Set(ids);
    parts.push({ ...pack, cards: pack.cards.filter(c=>picked.has(c.id)),
      templates: (pack.templates || []).filter(t=>included.has(t.id)) });
    ids = [];
    included.clear();
    size = header;
  }
  for (const card of pack.cards) {
    if (!deps.has(card.templateId)) {
      deps.set(card.templateId, index.dependencies([card.templateId]).map(t => ({ id: t.id, bytes: bytes(t) })));
    }
    const templates = deps.get(card.templateId);
    const cost = bytes(card);
    const addCost = () => {
      let delta = cost + (ids.length ? 1 : 0), count = included.size;
      for (const t of templates) if (!included.has(t.id)) delta += t.bytes + (count++ ? 1 : 0);
      return delta;
    };
    if (ids.length && (ids.length === CARD_PACK_LIMIT || size + addCost() > CARD_FILE_BYTES)) flush();
    size += addCost();
    checkCard(size <= CARD_FILE_BYTES, '单张规则卡及模板依赖超过文件大小限制');
    ids.push(card.id);
    for (const t of templates) included.add(t.id);
  }
  if (ids.length) flush();
  const kept = new Set(parts.flatMap(p=>p.templates.map(t=>t.id)));
  checkCard(kept.size === (pack.templates || []).length, '备用模板过大，请另存模板后再分包');
  return parts;
}
