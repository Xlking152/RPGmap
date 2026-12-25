import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { featureRule } from '../../src/rulesets/pf1e/gear.js';
import { weaponGroupLabels } from '../../src/rulesets/pf1e/weapon-training.js';
import { referenceSpellRules } from './pf1e-reference-spells.mjs';
import { pf1eSpellIndexItem } from '../../src/rulesets/pf1e/spell-index.js';
import {
  COMPENDIUM_PACK_CATEGORIES,
  bucketCompendiumPackItems,
  parseCompendiumPackJson,
} from '../../src/content/exchange-format.js';

export const MAX_COMPENDIUM_PACK_BYTES = 8 * 1024 * 1024;
export const COMPENDIUM_SUMMARY_MAX_LENGTH = 80;

const VALID_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BUILTIN_DIR = path.resolve(MODULE_DIR, '../../packs');

export function resolveDefaultBuiltinCompendiumsDir(env = process.env) {
  if (typeof env?.RPGMAP_BUNDLED_COMPENDIUM_DIR === 'string' && env.RPGMAP_BUNDLED_COMPENDIUM_DIR.trim()) {
    return path.resolve(env.RPGMAP_BUNDLED_COMPENDIUM_DIR.trim());
  }
  const bundledSibling = path.resolve(MODULE_DIR, '../bundled-compendium');
  if (existsSync(bundledSibling)) return bundledSibling;
  if (existsSync(DEFAULT_BUILTIN_DIR)) return DEFAULT_BUILTIN_DIR;
  return bundledSibling;
}

const CATEGORY_SET = new Set(COMPENDIUM_PACK_CATEGORIES);
const CATEGORY_ALIASES = new Map([
  ['spell', 'spells'],
  ['spells', 'spells'],
  ['action', 'actions'],
  ['actions', 'actions'],
  ['item', 'items'],
  ['items', 'items'],
  ['feature', 'features'],
  ['features', 'features'],
  ['status', 'statuses'],
  ['statuses', 'statuses'],
  ['class', 'classes'],
  ['classes', 'classes'],
  ['archetype', 'archetypes'],
  ['archetypes', 'archetypes'],
  ['classes_archetypes', 'classes_archetypes'],
  ['actor', 'actors'],
  ['actors', 'actors'],
  ['monster', 'monsters'],
  ['monsters', 'monsters'],
  ['actors_monsters', 'actors_monsters'],
  ['creatures', 'actors_monsters'],
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cleanString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function isValidCompendiumSegment(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value) return false;
  if (trimmed.includes('\0') || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  if (/%2e|%2f|%5c|%00/i.test(trimmed)) return false;
  return VALID_SEGMENT_RE.test(trimmed);
}

function assertSafeSegment(value, label) {
  if (!isValidCompendiumSegment(value)) {
    throw Object.assign(
      new Error(`无效的 ${label}：仅允许字母、数字及 . _ -（长度 1–64），且禁止路径穿越字符`),
      { code: 'path_traversal_blocked', status: 400 },
    );
  }
  return value;
}

function assertPathInside(rootDir, targetPath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw Object.assign(new Error('检测到非法路径穿越'), { code: 'path_traversal_blocked', status: 400 });
  }
  return resolvedTarget;
}

export function resolveDefaultCompendiumsDir(env = process.env) {
  if (typeof env?.RPGMAP_COMPENDIUMS_DIR === 'string' && env.RPGMAP_COMPENDIUMS_DIR.trim()) {
    return path.resolve(env.RPGMAP_COMPENDIUMS_DIR.trim());
  }
  if (typeof env?.RPGMAP_DATA_DIR === 'string' && env.RPGMAP_DATA_DIR.trim()) {
    return path.join(path.resolve(env.RPGMAP_DATA_DIR.trim()), 'compendiums');
  }
  if (typeof env?.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()) {
    return path.join(env.LOCALAPPDATA.trim(), 'RPGmap', 'UserData', 'compendiums');
  }
  return path.join(os.homedir(), 'RPGmap', 'UserData', 'compendiums');
}

export function extractSpellLevel(item) {
  if (!isPlainObject(item)) return null;
  const raw = item.cost?.spellLevel ?? item.spellLevel ?? item.system?.spellLevel;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 9) return null;
  return num;
}

const familiarIds = new Set(['蝙蝠', '蓝环章鱼', '猫头鹰', '渡鸦', '蝮蛇'].map(n => 'chm-monster-' + n));
function monsterStats(item) {
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const creatureType = cleanString(item.creatureType) ||
    tags.find(tag => ['类人生物', '动物', '植物', '虫类', '构装体', '亡灵', '不死生物', '魔法兽', '龙类'].includes(tag))
    || (familiarIds.has(item.id) ? '动物' : '');
  return { cr: String(item.system?.identity?.cr ?? '').trim() || 'unrated', creatureType, bestiaryKind:item.bestiaryKind || 'creature' };
}

export function buildItemSummary(item, maxLength = COMPENDIUM_SUMMARY_MAX_LENGTH) {
  if (!isPlainObject(item)) return '';
  const candidates = [
    item.summary,
    item.description,
    item.notes,
    item.system?.description?.summary,
    item.system?.description?.appearance,
    item.cost?.label,
  ];
  let text = '';
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      text = candidate.replace(/\s+/g, ' ').trim();
      break;
    }
  }
  if (!text) {
    const parts = [];
    if (item.cost?.label) parts.push(String(item.cost.label).trim());
    if (Number.isFinite(Number(item.rangeMeters)) && Number(item.rangeMeters) > 0) {
      parts.push(`射程 ${Number(item.rangeMeters)}m`);
    }
    if (Array.isArray(item.effects?.damage) && item.effects.damage.length) {
      const dmg = item.effects.damage
        .map(d => [d?.formula, d?.damageType].filter(Boolean).join(' '))
        .filter(Boolean)
        .join(' + ');
      if (dmg) parts.push(dmg);
    }
    text = parts.join(' · ');
  }
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

const groupLabels = new Map(Object.entries({
  feat:'专长', trait:'背景特质', background:'背景', classFeature:'职业特性',
  magic:'魔法物品', consumable:'消耗品', ammo:'弹药', gear:'装备',
  core:'核心职业', base:'基础职业', hybrid:'混合职业', unchained:'解放职业',
  occult:'秘学职业', npc:'NPC 职业', mythic:'神话道途', prestige:'进阶职业',
  automatic:'自动', assisted:'辅助', manual:'手动',
}));

function entryGroups(category, item, rulesetId) {
  if (category === 'features') return [groupLabels.get(item.featureType || item.category) || '其他特性'];
  if (category === 'classes') return [groupLabels.get(item.kind) || '其他职业'];
  if (category === 'archetypes') return [cleanString(item.baseClassName, '其他变体').slice(0, 48)];
  if (category === 'spells') return [groupLabels.get(item.spellMode) || '手动'];
  if (category === 'monsters') return [cleanString(item.creatureType, '未分类生物').slice(0, 48)];
  if (category === 'items' && item.category !== 'weapon') return [groupLabels.get(item.category) || '其他物品'];
  if (category !== 'actions' && category !== 'items') return [];
  if (item.check?.defenseStat === 'cmd') return ['战技'];
  const actionId = category === 'items' ? item.actionId : item.id;
  const weapons = rulesetId === 'pf1e' ? weaponGroupLabels(actionId) : [];
  if (weapons.length) return weapons;
  if (category === 'items' || String(actionId).startsWith('chm-weapon-')) return ['其他武器'];
  return [item.category === 'attack' ? '其他攻击' : '其他动作'];
}

function classifySingleItem(packCategory, item) {
  if (packCategory && packCategory !== 'mixed' && CATEGORY_SET.has(packCategory)) {
    return packCategory;
  }
  const buckets = bucketCompendiumPackItems('mixed', [item]);
  for (const key of ['spells', 'actions', 'items', 'features', 'statuses', 'classes', 'archetypes', 'actors', 'monsters']) {
    if (buckets[key]?.length) return key;
  }
  return 'items';
}

const ELEMENT_ALIASES = new Map(Object.entries({
  火: ['火焰', '火系', 'fire', 'flame'],
  寒冷: ['冷', '寒', '冰', '冰霜', 'cold', 'ice', 'frost'],
  酸: ['酸蚀', '强酸', 'acid'],
  电: ['闪电', '电击', '雷电', 'electric', 'electricity', 'lightning'],
  音波: ['声波', 'sonic', 'sound'],
  力场: ['force', 'force field'],
  水: ['water'], 土: ['earth'], 死亡: ['death'], 黑暗: ['darkness'],
  气: ['空气', 'air'], 风: ['wind'], 光明: ['光亮', 'light'], 心灵: ['精神', 'mind'],
}).flatMap(([element, aliases]) => [element, ...aliases].map(alias => [alias, element])));

const BOOK_TITLES = new Map(Object.entries({
  CRB: '核心规则书', APG: '进阶玩家手册', ARG: '进阶种族手册', ACG: '进化职业手册',
  UM: '极限魔法', UC: '极限战斗', UI: '极限诡道', OA: '异能魔法', TG: '科技指南', SUP: '补遗',
}).map(([code, title]) => [title, code]));

function bookKey(value) {
  const text = cleanString(value);
  if (BOOK_TITLES.has(text)) return BOOK_TITLES.get(text);
  // The local reference uses e.g. "CRB-核心规则书". Pack origin (builtin,
  // user or local), file names and pack IDs are never source-book identifiers.
  const code = text.match(/^([a-z][a-z0-9]{1,15})(?:\s*[-–—]\s*[\u3400-\u9fff].*)?$/i)?.[1];
  return code ? code.toUpperCase() : text;
}

function indexFacets(item, packId) {
  const source = cleanString(item.sourceBook) || cleanString(item.book) || cleanString(item.source);
  const book = source && source.length <= 64 && source !== packId &&
    !/^(?:builtin|user|local|manual|unknown)$|[\\/<>\r\n]|\.(?:html?|json)$/i.test(source)
    ? bookKey(source) : '';
  const elements = new Set();
  function add(value) {
    for (const token of cleanString(value).toLowerCase().split(/[,，、;；/|或]|\s+(?:or|and)\s+/)) {
      const element = ELEMENT_ALIASES.get(token.trim());
      if (element) elements.add(element);
    }
  }
  add(item.element);
  if (Array.isArray(item.elements)) item.elements.forEach(add);
  // Only structured descriptors and damage types count. A spell may mention
  // another element in its name or prose without bearing that descriptor.
  for (const match of cleanString(item.school).slice(0, 512).matchAll(/[\[【]([^\]】]+)[\]】]/g)) add(match[1]);
  if (Array.isArray(item.effects?.damage)) {
    for (const damage of item.effects.damage) add(damage?.damageType);
  }
  return { book, elements: [...elements] };
}

function normalizePackEntries(pack, { source, readonly }) {
  const entries = [];
  const rawItems = Array.isArray(pack.items) ? pack.items : [];
  let hasSpellLevels = false;
  for (let i = 0; i < rawItems.length; i += 1) {
    const rawItem = rawItems[i];
    if (!isPlainObject(rawItem)) continue;
    const item = structuredClone(rawItem);
    const id = cleanString(item.id) || cleanString(item.name) || `${pack.packId}-item-${i + 1}`;
    if (!item.id) item.id = id;
    const name = cleanString(item.name, id);
    const category = classifySingleItem(pack.category, item);
    if (pack.rulesetId === 'pf1e' && source !== 'user') {
      if (category === 'features') {
        const rule = featureRule(id);
        if (rule) Object.assign(item, { automation:rule.mode, ruleSummary:rule.hint, enabled:!rule.toggle,
          modifiers:structuredClone(rule.modifiers || []) });
      }
      if (category === 'classes' && Array.isArray(item.classFeatures)) {
        for (const row of item.classFeatures) {
          const rule = featureRule(row?.id);
          if (rule?.category === 'classFeature') Object.assign(row, {automation:rule.mode, ruleSummary:rule.hint});
        }
      }
    }
    if (pack.rulesetId === 'pf1e' && source === 'user' && category === 'spells') {
      // Imported text is searchable, never a source of built-in recipes.
      delete item.spellRule;
      delete item.spellGlyph;
      delete item.spellNotes;
      delete item.spellMode;
      delete item.automation;
    }
    if (pack.rulesetId === 'pf1e' && category === 'monsters' && typeof item.creatureType === 'string' &&
        isPlainObject(item.system?.identity) && !item.system.identity.creatureType) item.system.identity.creatureType = item.creatureType;
    const stats = category === 'monsters' ? monsterStats(item) : null;
    const spellLevel = extractSpellLevel(item);
    if (spellLevel !== null) hasSpellLevels = true;
    const summary = buildItemSummary(item, COMPENDIUM_SUMMARY_MAX_LENGTH);
    const searchTokens = [
      name,
      id,
      cleanString(item.description),
      cleanString(item.englishName),
      cleanString(item.school),
      ...Object.keys(item.spellLevels || {}),
      cleanString(item.summary),
      cleanString(item.cost?.label),
      cleanString(item.featureType),
      cleanString(item.source),
      cleanString(item.englishName), cleanString(item.school), cleanString(item.sourceFile),
      cleanString(item.sourceAnchor), cleanString(item.element), cleanString(item.sourceTitle),
      ...Object.keys(item.spellLevels || {}),
      ...(Array.isArray(item.aliases) ? item.aliases : []),
      cleanString(item.baseClassId),
      cleanString(item.baseClassName),
      cleanString(item.archetypeId),
      stats?.creatureType || '',
      ...(stats && Array.isArray(item.system?.actions) ? item.system.actions.map(action => cleanString(action?.name)) : []),
      ...(Array.isArray(item.tags) ? item.tags.map(t => String(t || '')) : []),
      ...(Array.isArray(item.effects?.damage) ? item.effects.damage.map(d => `${d?.formula || ''} ${d?.damageType || ''}`) : []),
    ].join(' ').toLocaleLowerCase();
    entries.push({
      packId: pack.packId,
      packName: pack.name,
      rulesetId: pack.rulesetId,
      source,
      readonly,
      id,
      name,
      category,
      spellLevel,
      summary,
      searchTokens,
      stats,
      facets: indexFacets(item, pack.packId),
      item,
    });
  }
  return {
    packId: pack.packId,
    rulesetId: pack.rulesetId,
    name: pack.name,
    category: pack.category,
    version: pack.version,
    description: cleanString(pack.description),
    exportedAt: cleanString(pack.exportedAt, null),
    source,
    readonly,
    count: entries.length,
    hasSpellLevels,
    rawPack: pack,
    entries,
  };
}

async function atomicWriteText(targetPath, content) {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.tmp.${suffix}`;
  try {
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, targetPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
}

export class CompendiumStore {
  constructor({
    userDir = resolveDefaultCompendiumsDir(),
    builtinDir = resolveDefaultBuiltinCompendiumsDir(),
    includeLocal = true,
  } = {}) {
    this.userDir = path.resolve(userDir);
    this.includeLocal = includeLocal;
    this.cache = new Map();
    this.referenceCache = new WeakMap();
    this.builtinDir = builtinDir ? path.resolve(builtinDir) : null;
    this.builtinPacks = new Map();
  }

  async initialize() {
    await mkdir(this.userDir, { recursive: true });
    return this;
  }

  async _readPacksFromDir(baseDir, rulesetId, { source, readonly }) {
    if (!baseDir) return [];
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    const dirPath = assertPathInside(baseDir, path.join(baseDir, safeRuleset));
    const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
    const loaded = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
      if (entry.name.toLowerCase() === 'manifest.json') continue;
      const fullPath = assertPathInside(dirPath, path.join(dirPath, entry.name));
      try {
        const info = await stat(fullPath);
        if (info.size > MAX_COMPENDIUM_PACK_BYTES) continue;
        const stamp = [info.size,info.mtimeMs,info.ctimeMs,info.ino].join('/');
        const cached = this.cache.get(fullPath);
        if (cached?.stamp === stamp) { loaded.push(cached.pack); continue; }
        const text = await readFile(fullPath, 'utf8');
        const parsed = parseCompendiumPackJson(text, safeRuleset);
        if (!parsed.ok) continue;
        if (!isValidCompendiumSegment(parsed.packId)) continue;
        const pack = normalizePackEntries(parsed.pack, { source, readonly });
        if (source === 'builtin' && safeRuleset === 'pf1e' && /^spells(?:-extended-[\w-]+)?\.json$/.test(entry.name)) pack.pf1eSpells = true;
        if (source === 'builtin' && safeRuleset === 'pf1e' && /^actions(?:-extra)?\.json$/.test(entry.name)) pack.pf1eActions = true;
        if (this.cache.size >= 160) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(fullPath,{stamp,pack});
        loaded.push(pack);
      } catch {
        // Ignore broken or unreadable pack files
      }
    }
    loaded.sort((a, b) => a.packId.localeCompare(b.packId));
    return loaded;
  }

  _loadBuiltinPacks(rulesetId) {
    if (!this.builtinPacks.has(rulesetId)) {
      this.builtinPacks.set(rulesetId, this._readPacksFromDir(this.builtinDir, rulesetId, { source: 'builtin', readonly: true }));
    }
    return this.builtinPacks.get(rulesetId);
  }

  async _pf1eReference(builtin) {
    if (!this.includeLocal) return null;
    const root = path.join(this.userDir, '.reference');
    const active = await readFile(path.join(root, 'active.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (!/^[a-f0-9-]{36}$/.test(active?.current || '')) return null;
    const local = await this._readPacksFromDir(path.join(root, active.current), 'pf1e', { source: 'local', readonly: true });
    const previous = this.reference;
    if (previous && previous.local.length === local.length && local.every((p, i) => p === previous.local[i])) return previous;
    this.originalEntries ??= new Map(builtin.flatMap(p => p.entries.map(e => [e.id,e])));
    this.referenceCache = new WeakMap();
    this.reference = { local, spells: referenceSpellRules(local, this.originalEntries) };
    return this.reference;
  }

  async pf1eSpellIndex() {
    // The merged search view allows overrides. The registry accepts only
    // installation records and the checked mechanical fields of a known book.
    const packs = await this._loadBuiltinPacks('pf1e');
    this.spellIndex ||= packs.filter(pack => pack.pf1eSpells).flatMap(pack =>
      pack.entries.filter(entry => entry.category === 'spells').map(entry => pf1eSpellIndexItem(entry.item)));
    const reference = await this._pf1eReference(packs);
    if (!reference?.spells.size) return this.spellIndex;
    return reference.index ||= this.spellIndex.concat([...reference.spells.values()].map(pf1eSpellIndexItem));
  }

  async pf1eActionIndex() {
    const packs = await this._loadBuiltinPacks('pf1e');
    this.actionIndex ||= packs.filter(pack => pack.pf1eActions).flatMap(pack =>
      pack.entries.filter(entry => entry.category === 'actions').map(entry => entry.item));
    return this.actionIndex;
  }

  async _loadMergedPacks(rulesetId) {
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    const [builtinPacks, userPacks] = await Promise.all([
      this._loadBuiltinPacks(safeRuleset),
      this._readPacksFromDir(this.userDir, safeRuleset, { source: 'user', readonly: false }),
    ]);

    const byPackId = new Map();
    for (const pack of builtinPacks) {
      byPackId.set(pack.packId, pack);
    }
    if (safeRuleset === 'pf1e' && this.includeLocal) {
      const reference = await this._pf1eReference(builtinPacks);
      if (reference) {
        const { local } = reference;
        for (const pack of local) {
          if (byPackId.has(pack.packId)) continue;
          const cached=this.referenceCache.get(pack);
          if (cached) { byPackId.set(pack.packId,cached); continue; }
          const entries = pack.entries.map(e => {
            const compiled = e.category === 'spells' && reference.spells.get(e.id);
            if (compiled) {
              const item = { ...e.item, ...compiled };
              return { ...e, facets: indexFacets(item, e.packId), item };
            }
            const trusted = this.originalEntries.get(e.id);
            if (!trusted || trusted.category!==e.category) return e;
            // Keep reviewed mechanics; a source annotation cannot change an action.
            const item={...trusted.item,name:e.name};
            for (const field of ['description','sourceTitle','englishName','sourceFile','sourceAnchor','pfsNote','levelNotes','aliases']) {
              if (e.item[field]) item[field]=e.item[field];
            }
            return {...e, searchTokens:e.searchTokens+' '+trusted.searchTokens, facets:trusted.facets, item};
          });
          const enhanced={...pack,entries,rawPack:{...pack.rawPack,items:entries.map(e=>e.item)}};
          this.referenceCache.set(pack,enhanced);
          byPackId.set(pack.packId,enhanced);
        }
      }
    }
    for (const pack of userPacks) {
      const overriddenBuiltin = byPackId.has(pack.packId);
      byPackId.set(pack.packId, { ...pack, overriddenBuiltin });
    }
    const merged = [...byPackId.values()];
    merged.sort((a, b) => {
      if (a.source !== b.source) return ['user','local','builtin'].indexOf(a.source) - ['user','local','builtin'].indexOf(b.source);
      return a.packId.localeCompare(b.packId);
    });
    return merged;
  }

  async listPacks(rulesetId) {
    const packs = await this._loadMergedPacks(rulesetId);
    return packs.map(pack => ({
      packId: pack.packId,
      rulesetId: pack.rulesetId,
      name: pack.name,
      category: pack.category,
      version: pack.version,
      description: pack.description,
      count: pack.count,
      source: pack.source,
      readonly: pack.readonly,
      hasSpellLevels: pack.hasSpellLevels,
      ...(pack.overriddenBuiltin ? { overriddenBuiltin: true } : {}),
    }));
  }

  async getPack(rulesetId, packId) {
    const safePackId = assertSafeSegment(packId, 'packId');
    const packs = await this._loadMergedPacks(rulesetId);
    const match = packs.find(p => p.packId === safePackId);
    if (!match) return null;
    return {
      packId: match.packId,
      rulesetId: match.rulesetId,
      source: match.source,
      readonly: match.readonly,
      pack: structuredClone(match.rawPack),
    };
  }

  async search({
    rulesetId,
    cr = '',
    creatureType = '',
    bestiaryKind = '',
    packId = '',
    category = '',
    group = '',
    includeIndex = false,
    spellLevel = null,
    spellClass = '',
    school = '',
    spellMode = '',
    element = '',
    book = '',
    q = '',
    limit = 20,
    offset = 0,
  } = {}) {
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    const cleanPackId = cleanString(packId);
    if (cleanPackId) assertSafeSegment(cleanPackId, 'packId');

    const normalizedCat = cleanString(category).toLowerCase();
    const mappedCat = normalizedCat && normalizedCat !== 'all'
      ? (CATEGORY_ALIASES.get(normalizedCat) || normalizedCat)
      : '';

    let targetSpellLevel = null;
    if (spellLevel !== undefined && spellLevel !== null && String(spellLevel).trim() !== '' && String(spellLevel).trim() !== 'all') {
      const parsedLevel = Number(spellLevel);
      if (!Number.isInteger(parsedLevel) || parsedLevel < 0 || parsedLevel > 9) {
        throw Object.assign(new Error('spellLevel 必须是 0–9 的整数'), { code: 'invalid_spell_level', status: 400 });
      }
      targetSpellLevel = parsedLevel;
    }

    const queryLower = cleanString(q).toLocaleLowerCase();
    const bookFilter = bookKey(book);
    const rawElement = cleanString(element).toLowerCase();
    const elementFilter = ELEMENT_ALIASES.get(rawElement);
    const queryTerms = queryLower ? queryLower.split(/\s+/).filter(Boolean) : [];
    const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 20)));
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));

    const packs = await this._loadMergedPacks(safeRuleset);
    const selectedPacks = cleanPackId ? packs.filter(p => p.packId === cleanPackId) : packs;

    // Deduplicate by item.id when searching across all packs: user packs take precedence over builtin packs.
    // Since _loadMergedPacks places user packs before builtin packs, first seen wins!
    const seenItemIds = new Set();
    const matched = [];
    const categoryIndex = new Map();
    const subgroup = cleanString(group);
    let total = 0;
    let hasSpellLevels = false;

    for (const pack of selectedPacks) {
      for (const entry of pack.entries) {
        if (!cleanPackId) {
          if (seenItemIds.has(entry.id)) continue;
          seenItemIds.add(entry.id);
        }
        if (entry.spellLevel !== null) hasSpellLevels = true;
        const facets = entry.facets;
        if (bookFilter && bookFilter !== 'ALL' && facets.book !== bookFilter) continue;
        if (rawElement && rawElement !== 'all' && !facets.elements.includes(elementFilter)) continue;
        if (cr && entry.stats?.cr !== String(cr)) continue;
        if (creatureType && entry.stats?.creatureType !== creatureType) continue;
        if (bestiaryKind && entry.stats?.bestiaryKind !== bestiaryKind) continue;
        if (mappedCat) {
          if (mappedCat === 'actors_monsters') {
            if (entry.category !== 'actors' && entry.category !== 'monsters') continue;
          } else if (mappedCat === 'classes_archetypes') {
            if (entry.category !== 'classes' && entry.category !== 'archetypes') continue;
          } else if (entry.category !== mappedCat) {
            continue;
          }
        }
        const { spellLevels, englishName, school: itemSchool, spellMode: itemMode } = entry.item;
        if (spellMode && spellMode !== itemMode) continue;
        if (school && !String(itemSchool || '').startsWith(school)) continue;
        if (spellClass && (!spellLevels || !Object.hasOwn(spellLevels, spellClass))) continue;
        const level = spellClass ? spellLevels[spellClass] : entry.spellLevel;
        if (targetSpellLevel !== null && (spellClass || !spellLevels
          ? level !== targetSpellLevel : !Object.values(spellLevels).includes(targetSpellLevel))) continue;
        if (queryTerms.length && !queryTerms.every(term => entry.searchTokens.includes(term))) continue;
        // Count each visible ID once after applying pack precedence and search.
        // A dagger belongs to multiple weapon groups, so the category count
        // cannot be computed by summing its subgroups.
        if (includeIndex || subgroup) {
          const groups = entryGroups(entry.category, entry.item, safeRuleset);
          if (includeIndex) {
            const section = categoryIndex.get(entry.category) || { total: 0, counts: new Map() };
            section.total++;
            for (const key of groups) section.counts.set(key, (section.counts.get(key) || 0) + 1);
            categoryIndex.set(entry.category, section);
          }
          if (subgroup && !groups.includes(subgroup)) continue;
        }
        if (total++ < safeOffset || matched.length >= safeLimit) continue;
        matched.push({
          packId: entry.packId,
          packName: entry.packName,
          source: entry.source,
          id: entry.id,
          name: entry.name,
          ...entry.stats,
          ...(facets.book ? { book: facets.book } : {}),
          ...(facets.elements.length ? { element: facets.elements[0], elements: [...facets.elements] } : {}),
          category: entry.category,
          spellLevel: targetSpellLevel ?? level,
          ...entry.category === 'spells' && { spellLevels: structuredClone(spellLevels), englishName, school: itemSchool, spellMode: itemMode },
          ...(typeof entry.item?.icon === 'string' && entry.item.icon.trim() ? { icon: entry.item.icon.trim() } : {}),
          ...(typeof entry.item?.iconTone === 'string' && entry.item.iconTone.trim() ? { iconTone: entry.item.iconTone.trim() } : {}),
          summary: entry.summary,
        });
      }
    }

    const items = matched;
    return {
      rulesetId: safeRuleset,
      total,
      ...(includeIndex ? { categoryIndex: Object.fromEntries([...categoryIndex].map(([id, section]) =>
        [id, { total: section.total, groups: Object.fromEntries(section.counts) }])) } : {}),
      offset: safeOffset,
      limit: safeLimit,
      hasSpellLevels,
      items,
    };
  }

  async getItem({ rulesetId, packId = '', itemId } = {}) {
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    const cleanItemId = cleanString(itemId);
    if (!cleanItemId) {
      throw Object.assign(new Error('itemId 不能为空'), { code: 'missing_item_id', status: 400 });
    }
    const cleanPackId = cleanString(packId);
    if (cleanPackId && cleanPackId !== '*') {
      assertSafeSegment(cleanPackId, 'packId');
    }

    const packs = await this._loadMergedPacks(safeRuleset);
    const candidates = cleanPackId && cleanPackId !== '*'
      ? packs.filter(p => p.packId === cleanPackId)
      : packs;

    for (const pack of candidates) {
      const found = pack.entries.find(entry => entry.id === cleanItemId);
      if (found) {
        return {
          packId: found.packId,
          packName: found.packName,
          rulesetId: found.rulesetId,
          source: found.source,
          readonly: found.readonly,
          id: found.id,
          name: found.name,
          category: found.category,
          spellLevel: found.spellLevel,
          summary: found.summary,
          item: structuredClone(found.item),
        };
      }
    }
    return null;
  }

  async importPack(rawInput, { expectedRulesetId = null } = {}) {
    let rawText;
    let byteLength;
    if (Buffer.isBuffer(rawInput)) {
      byteLength = rawInput.byteLength;
      if (byteLength > MAX_COMPENDIUM_PACK_BYTES) {
        throw Object.assign(
          new Error(`合集包体积超出 ${MAX_COMPENDIUM_PACK_BYTES} 字节（8 MB）上限`),
          { code: 'pack_too_large', status: 413 },
        );
      }
      rawText = rawInput.toString('utf8');
    } else if (typeof rawInput === 'string') {
      byteLength = Buffer.byteLength(rawInput, 'utf8');
      if (byteLength > MAX_COMPENDIUM_PACK_BYTES) {
        throw Object.assign(
          new Error(`合集包体积超出 ${MAX_COMPENDIUM_PACK_BYTES} 字节（8 MB）上限`),
          { code: 'pack_too_large', status: 413 },
        );
      }
      rawText = rawInput;
    } else if (isPlainObject(rawInput)) {
      rawText = JSON.stringify(rawInput, null, 2);
      byteLength = Buffer.byteLength(rawText, 'utf8');
      if (byteLength > MAX_COMPENDIUM_PACK_BYTES) {
        throw Object.assign(
          new Error(`合集包体积超出 ${MAX_COMPENDIUM_PACK_BYTES} 字节（8 MB）上限`),
          { code: 'pack_too_large', status: 413 },
        );
      }
    } else {
      throw Object.assign(new Error('合集包内容必须是 JSON 字符串或对象'), { code: 'invalid_input', status: 400 });
    }

    const parsed = parseCompendiumPackJson(rawText, expectedRulesetId);
    if (!parsed.ok) {
      throw Object.assign(new Error(parsed.error || '合集包校验失败'), {
        code: parsed.code || 'invalid_compendium_pack',
        status: 400,
      });
    }

    const safeRulesetId = assertSafeSegment(parsed.rulesetId, 'rulesetId');
    const safePackId = assertSafeSegment(parsed.packId, 'packId');

    const rulesetDir = assertPathInside(this.userDir, path.join(this.userDir, safeRulesetId));
    const targetPath = assertPathInside(rulesetDir, path.join(rulesetDir, `${safePackId}.json`));
    const serialized = `${JSON.stringify(parsed.pack, null, 2)}\n`;
    if (Buffer.byteLength(serialized, 'utf8') > MAX_COMPENDIUM_PACK_BYTES) {
      throw Object.assign(
        new Error(`序列化后的合集包体积超出 ${MAX_COMPENDIUM_PACK_BYTES} 字节（8 MB）上限`),
        { code: 'pack_too_large', status: 413 },
      );
    }

    await atomicWriteText(targetPath, serialized);
    const normalized = normalizePackEntries(parsed.pack, { source: 'user', readonly: false });
    return {
      ok: true,
      rulesetId: safeRulesetId,
      packId: safePackId,
      name: normalized.name,
      category: normalized.category,
      version: normalized.version,
      count: normalized.count,
      hasSpellLevels: normalized.hasSpellLevels,
      source: 'user',
      readonly: false,
    };
  }

  async deletePack(rulesetId, packId) {
    const safeRulesetId = assertSafeSegment(rulesetId, 'rulesetId');
    const safePackId = assertSafeSegment(packId, 'packId');
    const rulesetDir = assertPathInside(this.userDir, path.join(this.userDir, safeRulesetId));
    const targetPath = assertPathInside(rulesetDir, path.join(rulesetDir, `${safePackId}.json`));
    try {
      const info = await stat(targetPath);
      if (!info.isFile()) {
        return { ok: false, code: 'pack_not_found', status: 404, error: '未找到可删除的用户外置合集包' };
      }
    } catch {
      return { ok: false, code: 'pack_not_found', status: 404, error: '未找到可删除的用户外置合集包（内置基线包不可删除）' };
    }
    await rm(targetPath, { force: true });
    return { ok: true, deleted: true, rulesetId: safeRulesetId, packId: safePackId };
  }
}

function decodeSegmentSafe(rawSegment, label) {
  if (/%2e|%2f|%5c|%00/i.test(String(rawSegment || ''))) {
    throw Object.assign(new Error(`无效的 ${label}（禁止编码路径穿越）`), {
      code: 'path_traversal_blocked',
      status: 400,
    });
  }
  let decoded;
  try {
    decoded = decodeURIComponent(String(rawSegment || ''));
  } catch {
    throw Object.assign(new Error(`无效的 ${label} URI 编码`), { code: 'invalid_uri_encoding', status: 400 });
  }
  return decoded;
}

export function createCompendiumStore({
  userDir,
  builtinDir,
  getActiveRulesetId = () => '',
  authenticate,
  readBody,
} = {}) {
  const store = new CompendiumStore({
    userDir: userDir || resolveDefaultCompendiumsDir(),
    ...(builtinDir !== undefined ? { builtinDir } : {}),
  });

  const publicStore = new CompendiumStore({userDir:store.userDir,builtinDir:store.builtinDir,includeLocal:false});
  publicStore.cache = store.cache;
  const privateStore = store;
  function resolveRulesetId(url) {
    const fromQuery = cleanString(url.searchParams.get('rulesetId'));
    if (fromQuery) return fromQuery;
    const active = cleanString(typeof getActiveRulesetId === 'function' ? getActiveRulesetId() : '');
    if (active) return active;
    throw Object.assign(new Error('缺少 rulesetId 参数'), { code: 'missing_ruleset_id', status: 400 });
  }

  async function handle(req, res, sendJson) {
    const rawUrl = String(req.url || '/');
    const rawPathname = rawUrl.split('?')[0];
    if (rawPathname !== '/api/compendiums' && !rawPathname.startsWith('/api/compendiums/')) {
      return false;
    }

    const url = new URL(rawUrl, 'http://localhost');
    const method = String(req.method || 'GET').toUpperCase();

    try {
      const store = (method === 'GET' || method === 'HEAD') &&
        !(typeof authenticate === 'function' && authenticate(req)) ? publicStore : privateStore;
      if (rawPathname === '/api/compendiums/pf1e-spell-index') {
        if (method === 'GET' || method === 'HEAD') sendJson(res, 200, { spells: await store.pf1eSpellIndex(), actions: await store.pf1eActionIndex() });
        else sendJson(res, 405, { error: 'method_not_allowed' });
        return true;
      }
      // GET /api/compendiums?rulesetId=...
      if (rawPathname === '/api/compendiums' || rawPathname === '/api/compendiums/') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        const rulesetId = resolveRulesetId(url);
        const packs = await store.listPacks(rulesetId);
        sendJson(res, 200, { rulesetId, packs });
        return true;
      }

      // GET /api/compendiums/search?rulesetId=&packId=&category=&spellLevel=&q=&limit=
      if (rawPathname === '/api/compendiums/search') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        const rulesetId = resolveRulesetId(url);
        const result = await store.search({
          rulesetId,
          cr: url.searchParams.get('cr') || '',
          creatureType: url.searchParams.get('creatureType') || '',
          bestiaryKind: url.searchParams.get('bestiaryKind') || '',
          packId: url.searchParams.get('packId') || '',
          category: url.searchParams.get('category') || '',
          group: url.searchParams.get('group') || '',
          includeIndex: url.searchParams.get('includeIndex') === '1',
          spellLevel: url.searchParams.get('spellLevel'),
          spellClass: url.searchParams.get('spellClass') || '',
          spellMode: url.searchParams.get('spellMode') || '',
          school: url.searchParams.get('school') || '',
          element: url.searchParams.get('element') || '',
          book: url.searchParams.get('book') || '',
          q: url.searchParams.get('q') || '',
          limit: url.searchParams.get('limit') || 20,
          offset: url.searchParams.get('offset') || 0,
        });
        sendJson(res, 200, result);
        return true;
      }

      // POST /api/compendiums/import
      if (rawPathname === '/api/compendiums/import') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        const auth = typeof authenticate === 'function' ? authenticate(req) : null;
        if (!auth) {
          sendJson(res, 403, { error: 'compendium_import_forbidden', message: '仅 GM 或本机宿主可导入外置合集包' });
          return true;
        }
        let rawBuf;
        try {
          rawBuf = typeof readBody === 'function'
            ? await readBody(req, MAX_COMPENDIUM_PACK_BYTES + 1)
            : Buffer.alloc(0);
        } catch (err) {
          if (err?.code === 'request_too_large') {
            sendJson(res, 413, { error: 'pack_too_large', message: '合集包体积超过 8 MB 上限' });
            return true;
          }
          throw err;
        }
        const expectedRulesetId = cleanString(url.searchParams.get('rulesetId')) || null;
        const imported = await store.importPack(rawBuf, { expectedRulesetId });
        sendJson(res, 201, { ok: true, pack: imported });
        return true;
      }

      // GET /api/compendiums/item/:packId/:itemId
      const itemMatch = /^\/api\/compendiums\/item\/([^/]+)\/([^/]+)$/.exec(rawPathname);
      if (itemMatch) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        const rulesetId = resolveRulesetId(url);
        const packId = decodeSegmentSafe(itemMatch[1], 'packId');
        const itemId = decodeSegmentSafe(itemMatch[2], 'itemId');
        const found = await store.getItem({ rulesetId, packId, itemId });
        if (!found) {
          sendJson(res, 404, { error: 'compendium_item_not_found', message: `未找到合集条目：${packId}/${itemId}` });
          return true;
        }
        sendJson(res, 200, { ok: true, ...found });
        return true;
      }

      // GET /api/compendiums/pack/:rulesetId/:packId (full pack export)
      const packExportMatch = /^\/api\/compendiums\/pack\/([^/]+)\/([^/]+)$/.exec(rawPathname);
      if (packExportMatch) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        const rulesetId = decodeSegmentSafe(packExportMatch[1], 'rulesetId');
        const packId = decodeSegmentSafe(packExportMatch[2], 'packId');
        const found = await store.getPack(rulesetId, packId);
        if (!found) {
          sendJson(res, 404, { error: 'pack_not_found', message: `未找到合集包：${rulesetId}/${packId}` });
          return true;
        }
        sendJson(res, 200, found.pack);
        return true;
      }

      // DELETE /api/compendiums/:rulesetId/:packId
      const deleteMatch = /^\/api\/compendiums\/([^/]+)\/([^/]+)$/.exec(rawPathname);
      if (deleteMatch) {
        if (method !== 'DELETE') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        const auth = typeof authenticate === 'function' ? authenticate(req) : null;
        if (!auth) {
          sendJson(res, 403, { error: 'compendium_delete_forbidden', message: '仅 GM 或本机宿主可删除外置合集包' });
          return true;
        }
        const rulesetId = decodeSegmentSafe(deleteMatch[1], 'rulesetId');
        const packId = decodeSegmentSafe(deleteMatch[2], 'packId');
        const result = await store.deletePack(rulesetId, packId);
        if (!result.ok) {
          sendJson(res, result.status || 404, { error: result.code, message: result.error });
          return true;
        }
        sendJson(res, 200, result);
        return true;
      }

      // Reject any deeper path traversal attempts cleanly
      if (/%2e|\.\./i.test(rawPathname)) {
        sendJson(res, 400, { error: 'path_traversal_blocked', message: '检测到非法路径穿越字符' });
        return true;
      }

      sendJson(res, 404, { error: 'compendium_route_not_found' });
      return true;
    } catch (error) {
      const status = Number(error?.status) || 400;
      sendJson(res, status, {
        error: error?.code || 'compendium_request_failed',
        message: error?.message || String(error),
      });
      return true;
    }
  }

  return {
    store,
    handle,
    listPacks: (...args) => store.listPacks(...args),
    getPack: (...args) => store.getPack(...args),
    search: (...args) => store.search(...args),
    getItem: (...args) => store.getItem(...args),
    importPack: (...args) => store.importPack(...args),
    deletePack: (...args) => store.deletePack(...args),
  };
}
