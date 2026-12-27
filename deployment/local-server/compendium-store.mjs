import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { developmentRules } from '../../src/ruleset/source-defaults.js';
import { createHash } from 'node:crypto';
import { describeCompendium, entryId, extractSpellLevel } from './compendium-directory.mjs';
export { extractSpellLevel } from './compendium-directory.mjs';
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

function categoryMatches(category, filter) {
  if (!filter) return true;
  if (filter === 'actors_monsters') return category === 'actors' || category === 'monsters';
  if (filter === 'classes_archetypes') return category === 'classes' || category === 'archetypes';
  return category === filter;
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

function entryGroups(category, item, catalogue) {
  if (category === 'features') return [groupLabels.get(item.featureType || item.category) || '其他特性'];
  if (category === 'classes') return [groupLabels.get(item.kind) || '其他职业'];
  if (category === 'archetypes') return [cleanString(item.baseClassName, '其他变体').slice(0, 48)];
  if (category === 'spells') return [groupLabels.get(item.spellMode) || '手动'];
  if (category === 'monsters') return [cleanString(item.creatureType, '未分类生物').slice(0, 48)];
  if (category === 'items' && item.category !== 'weapon') return [groupLabels.get(item.category) || '其他物品'];
  if (category !== 'actions' && category !== 'items') return [];
  if (item.check?.defenseStat === 'cmd') return ['战技'];
  const actionId = category === 'items' ? item.actionId : item.id;
  const weapons = catalogue?.weaponGroupLabels?.(actionId) ?? [];
  if (weapons.length) return weapons;
  if (category === 'items' || String(actionId).startsWith('chm-weapon-')) return ['其他武器'];
  return [item.category === 'attack' ? '其他攻击' : '其他动作'];
}

// The folder browser needs names, grouping and filter fields for the visible
// catalogue. Full documents (including actor sheets) stay behind getItem.
function libraryRow(entry, catalogue) {
  const { item, id, name, category, stats, facets, spellLevel } = entry;
  const fields = { id, name, category, ...stats };
  const put = (key, value, limit = 80) => {
    if (typeof value === 'string' && value.trim()) fields[key] = value.trim().slice(0, limit);
  };
  put('book', facets.book);
  put('icon', item.icon, 160);
  put('iconTone', item.iconTone);
  const groups = entryGroups(category, item, catalogue);
  if (groups.length) fields.groups = groups;
  if (category === 'classes') {
    put('kind', item.kind);
    put('hitDie', item.hitDie);
  }
  if (category === 'classes' || category === 'archetypes') {
    put('support', item.support);
    put('baseClassId', item.baseClassId, 160);
  }
  if (category === 'features') put('kind', item.featureType || item.category);
  if (category === 'items') put('kind', item.category);
  if (category === 'spells') {
    if (spellLevel !== null) fields.spellLevel = spellLevel;
    if (isPlainObject(item.spellLevels)) fields.spellLevels = Object.fromEntries(
      Object.entries(item.spellLevels).filter(([k,n])=>k.length <= 64 && Number.isInteger(n) && n>=0 && n<=9));
    if (facets.elements.length) fields.elements = [...facets.elements];
    put('school', item.school);
    put('save', item.saveText);
    put('spellMode', item.spellMode);
    put('englishName', item.englishName, 140);
  }
  return fields;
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

function prepareItem(pack, rawItem, i, source, catalogue) {
  const item = structuredClone(rawItem);
  const id = entryId(pack, item, i);
  if (!item.id) item.id = id;
  const name = cleanString(item.name, id);
  const category = classifySingleItem(pack.category, item);
  catalogue?.decorate?.(item, { id, source, category });
  return {id,item,name,category};
}

function normalizePackEntries(pack, { source, readonly }, catalogue) {
  const entries = [];
  const rawItems = Array.isArray(pack.items) ? pack.items : [];
  let hasSpellLevels = false;
  for (let i = 0; i < rawItems.length; i += 1) {
    const rawItem = rawItems[i];
    if (!isPlainObject(rawItem)) continue;
    const {id,item,name,category} = prepareItem(pack, rawItem, i, source, catalogue);
    if (pack.rulesetId === 'pf1e' && source === 'user' && category === 'spells') {
      // Imported text is searchable, never a source of built-in recipes.
      delete item.spellRule;
      delete item.spellGlyph;
      delete item.spellNotes;
      delete item.spellMode;
      delete item.automation;
    }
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

async function atomicWriteText(targetPath, content, authorize) {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.tmp.${suffix}`;
  try {
    await writeFile(tmpPath, content, 'utf8');
    authorize?.();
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
    includeLocal = true, ruleset, packages,
  } = {}) {
    this.ruleset = ruleset;
    this.packages = packages;
    this.userDir = path.resolve(userDir);
    this.includeLocal = includeLocal;
    this.cache = new Map();
    this.referenceCache = new WeakMap();
    this.libraryCache = new WeakMap();
    this.builtinDir = builtinDir ? path.resolve(builtinDir) : null;
    this.builtinPacks = new Map();
    this.indexes = new Map();
  }

  async initialize() {
    await mkdir(this.userDir, { recursive: true });
    return this;
  }

  ownsCatalogue(ruleset) {
    if (this.ruleset !== undefined) return this.ruleset === ruleset;
    return !ruleset.metadata?.packageFingerprint && developmentRules.some(r => r.id === ruleset.id && r.version === ruleset.version);
  }

  catalogue(id) {
    if (this.ruleset === undefined) return developmentRules.find(r => r.id === id)?.catalogue;
    return this.ruleset?.id === id ? this.ruleset.catalogue : null;
  }

  _normalize(parsed, name, source, readonly) {
    const id = parsed.pack.rulesetId, catalogue = this.catalogue(id);
    const pack = normalizePackEntries(parsed.pack, { source, readonly }, catalogue);
    if (source === 'builtin') pack.indexKind = catalogue?.indexKind?.(name);
    return pack;
  }

  async _packagePacks(ruleset, kind) {
    const { resources = {}, packageFingerprint } = ruleset.metadata;
    const ref = { id:ruleset.id, version:ruleset.version, fingerprint:packageFingerprint };
    const files = new Map(Object.entries(resources)
      .filter(([key,file]) => key.startsWith('compendium.') && /^assets\/compendium\/[\w-]+\.json$/.test(file)));
    const read = async (file, header) => {
      const bytes = await this.packages.readAsset(ref,file);
      if (bytes.length > MAX_COMPENDIUM_PACK_BYTES) throw new Error('规则内合集过大');
      const parsed = parseCompendiumPackJson(bytes.toString('utf8'), ruleset.id, { includeBuckets:false });
      if (!parsed.ok || !isValidCompendiumSegment(parsed.packId)) throw new Error('规则内合集无效 ' + file);
      if (header) {
        const actual = describeCompendium(parsed.pack);
        if (Object.keys(actual).some(key => key === 'ids'
          ? actual.ids.length !== header.ids.length || actual.ids.some((id,i) => id !== header.ids[i])
          : actual[key] !== header[key])) throw new Error('规则内合集与目录不符 ' + file);
      }
      return parsed;
    };
    const packs = [];
    if (resources.compendiumDirectory) {
      // The directory itself is a verified resource, never a second path
      // authority. Resolve every pack using the selected version's manifest.
      const data = await this.packages.readAsset(ref,resources.compendiumDirectory);
      if (data.length > MAX_COMPENDIUM_PACK_BYTES) throw new Error('规则合集目录过大');
      const directory = JSON.parse(data.toString('utf8'));
      if (directory?.version !== 1 || directory.rulesetId !== ruleset.id || !Array.isArray(directory.packs)
        || directory.packs.length !== files.size) throw new Error('规则合集目录无效');
      for (const header of directory.packs) {
        const {packId,name,category,version,description,ids,levels} = header ?? {};
        const key = 'compendium.' + packId;
        const file = files.get(key);
        if (!file || !isValidCompendiumSegment(packId) || !CATEGORY_SET.has(category)
          || !cleanString(name) || !cleanString(version) || typeof description !== 'string'
          || !Array.isArray(ids) || ids.some(id => !cleanString(id))
          || typeof levels !== 'string' || levels.length !== ids.length || /[^01]/.test(levels)) {
          throw new Error('规则合集目录条目无效');
        }
        files.delete(key);
        const indexKind = ruleset.catalogue?.indexKind?.(path.basename(file));
        let pending, full;
        const open = () => pending ??= read(file,header).catch(error => { pending = null; throw error; });
        packs.push({packId,name,category,version,description,ids,levels, indexKind,
          rulesetId:ruleset.id, source:'builtin', readonly:true, count:ids.length, hasSpellLevels:levels.includes('1'),
          // The registry needs only reviewed mechanics. Defer summaries,
          // full-text tokens and search facets until a catalogue request.
          mechanics:async wanted => {
            const {pack} = await open();
            if (full) return full;
            const entries = [];
            for (const [i,item] of pack.items.entries()) {
              if (isPlainObject(item) && (!wanted || wanted.has(entryId(pack,item,i)))) {
                entries.push({packName:pack.name,...prepareItem(pack,item,i,'builtin',ruleset.catalogue)});
              }
            }
            return {indexKind,entries};
          },
          load:async () => {
            const parsed = await open();
            return full ??= this._normalize(parsed, path.basename(file), 'builtin', true);
          },
        });
      }
    } else {
      // Older archives have no directory. Startup still knows which files
      // feed a mechanical index by their names as declared by this rule.
      for (const file of files.values()) {
        if (kind && ruleset.catalogue?.indexKind?.(path.basename(file)) !== kind) continue;
        const pack = this._normalize(await read(file),path.basename(file),'builtin',true);
        if (packs.some(p => p.packId === pack.packId)) throw new Error('规则内合集无效 ' + file);
        packs.push(pack);
      }
    }
    return packs.sort((a, b) => a.packId.localeCompare(b.packId));
  }

  async _readPacksFromDir(baseDir, rulesetId, { source, readonly, kind }) {
    if (!baseDir) return [];
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    const dirPath = assertPathInside(baseDir, path.join(baseDir, safeRuleset));
    const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
    const loaded = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
      if (entry.name.toLowerCase() === 'manifest.json') continue;
      if (kind && this.catalogue(rulesetId)?.indexKind?.(entry.name) !== kind) continue;
      const fullPath = assertPathInside(dirPath, path.join(dirPath, entry.name));
      try {
        const info = await stat(fullPath);
        if (info.size > MAX_COMPENDIUM_PACK_BYTES) continue;
        const stamp = [info.size,info.mtimeMs,info.ctimeMs,info.ino].join('/');
        const cached = this.cache.get(fullPath);
        if (cached?.stamp === stamp) { loaded.push(cached.pack); continue; }
        const text = await readFile(fullPath, 'utf8');
        const parsed = parseCompendiumPackJson(text, safeRuleset, { includeBuckets:false });
        if (!parsed.ok) continue;
        if (!isValidCompendiumSegment(parsed.packId)) continue;
        const pack = this._normalize(parsed, entry.name, source, readonly);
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

  _loadBuiltinPacks(rulesetId, kind = '') {
    const selected = this.ruleset;
    if (selected !== undefined && selected?.id !== rulesetId) return [];
    // A directory-backed store can share one set of lazy descriptors even
    // between list requests and the startup mechanics registry.
    if (selected?.metadata?.resources?.compendiumDirectory || this.builtinPacks.has(rulesetId)) kind = '';
    const key = kind ? rulesetId + '/' + kind : rulesetId;
    if (!this.builtinPacks.has(key)) {
      const packs = selected?.metadata?.packageFingerprint
        ? this._packagePacks(selected, kind)
        : this._readPacksFromDir(this.builtinDir, rulesetId, { source:'builtin', readonly:true, kind });
      this.builtinPacks.set(key, packs.catch(error => { this.builtinPacks.delete(key); throw error; }));
    }
    return this.builtinPacks.get(key);
  }

  async builtinEntries(rulesetId, category, mechanicsOnly = false, wanted) {
    const kind = ['spells','actions'].includes(category) ? category : '';
    const directory = await this._loadBuiltinPacks(rulesetId, kind);
    const packs = await Promise.all(directory.filter(pack => (!kind || pack.indexKind === kind)
      && (!wanted || !pack.ids || pack.ids.some(id => wanted.has(id)))
      && (!category || pack.category === 'mixed' || category === pack.category))
      .map(pack => (mechanicsOnly || wanted) && pack.mechanics ? pack.mechanics(wanted) : pack.load ? pack.load() : pack));
    return packs.flatMap(pack => pack.entries.filter(entry =>
      (!wanted || wanted.has(entry.id)) && (!category || entry.category === category) && (entry.category !== 'spells' || pack.indexKind === 'spells')
      && (entry.category !== 'actions' || pack.indexKind === 'actions')));
  }

  async _localReference(rulesetId) {
    const compile = this.catalogue(rulesetId)?.referenceSpellRules;
    if (!this.includeLocal || !compile || this.ruleset?.metadata?.packageFingerprint && !this.ruleset.metadata.bundled) return null;
    const root = path.join(this.userDir, '.reference');
    const active = await readFile(path.join(root, 'active.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (!/^[a-f0-9-]{36}$/.test(active?.current || '')) return null;
    const local = await this._readPacksFromDir(path.join(root, active.current), rulesetId, { source: 'local', readonly: true });
    const previous = this.reference;
    if (previous && previous.local.length === local.length && local.every((p, i) => p === previous.local[i])) return previous;
    // A private revision can replace prose only for matching public IDs.
    // Recompute the overlap on revision changes without opening unrelated packs.
    const wanted = new Set(local.flatMap(p => p.entries.map(e => e.id)));
    const directory = await this._loadBuiltinPacks(rulesetId);
    const matching = directory.filter(p => !p.ids || p.ids.some(id => wanted.has(id)));
    const builtin = await Promise.all(matching.map(p => p.load ? p.load() : p));
    const originals = new Map(builtin.flatMap(p => p.entries.map(e => [e.id,e])));
    this.referenceCache = new WeakMap();
    this.reference = { local, originals, spells: compile(local, originals,
      text => createHash('sha256').update(text).digest('hex')) };
    return this.reference;
  }

  // Preserve the two public methods for authoring tools and pre-package callers.
  pf1eSpellIndex() { return this.spellIndexFor('pf1e'); }
  pf1eActionIndex() { return this.actionIndexFor('pf1e'); }

  _publicIndex(rulesetId,kind,convert) {
    const key = rulesetId + '/' + kind;
    if (!this.indexes.has(key)) {
      const items = this.builtinEntries(rulesetId,kind,true).then(entries => entries.map(entry => convert(entry.item)));
      this.indexes.set(key,items.catch(error => { this.indexes.delete(key); throw error; }));
    }
    return this.indexes.get(key);
  }

  async spellIndexFor(rulesetId) {
    // The merged search view allows overrides. The registry accepts only
    // installation records and the checked mechanical fields of a known book.
    const spellIndexItem = this.catalogue(rulesetId)?.spellIndexItem;
    if (!spellIndexItem) return [];
    const spells = await this._publicIndex(rulesetId,'spells',spellIndexItem);
    const reference = await this._localReference(rulesetId);
    if (!reference?.spells.size) return spells;
    return reference.index ||= spells.concat([...reference.spells.values()].map(spellIndexItem));
  }

  async actionIndexFor(rulesetId) {
    if (!this.catalogue(rulesetId)?.indexKind) return [];
    return this._publicIndex(rulesetId,'actions',item=>item);
  }

  // Declared layouts supply their own catalog. Legacy builtins and local
  // references are keyed by id only and may belong to another version.
  async _loadMergedPacks(rulesetId, { userOnly = false, reader = false } = {}) {
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    if (this.ruleset !== undefined && this.ruleset?.id !== safeRuleset) return [];
    const [builtinPacks, userPacks] = await Promise.all([
      userOnly ? [] : this._loadBuiltinPacks(safeRuleset),
      reader ? [] : this._readPacksFromDir(this.userDir, safeRuleset, { source: 'user', readonly: false }),
    ]);

    const byPackId = new Map();
    for (const pack of builtinPacks) {
      byPackId.set(pack.packId, pack);
    }
    if (!userOnly && this.includeLocal) {
      const reference = await this._localReference(safeRuleset);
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
            const trusted = reference.originals.get(e.id);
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

  // Called by the ruleset builder only. Never enumerate user packs or local
  // reference books while generating resources shipped with a ruleset.
  async publicLibraryIndex() {
    const result = [];
    for (const pack of await this._loadBuiltinPacks(this.ruleset.id)) {
      const { entries } = pack.load ? await pack.load() : pack;
      result.push({packId:pack.packId, rows:entries.map(e => libraryRow(e, this.ruleset.catalogue))});
    }
    return result;
  }

  async _readLibraryIndex() {
    const { id, version, metadata } = this.ruleset;
    const file = metadata.resources.libraryDirectory;
    const bytes = await this.packages.readAsset({id,version,fingerprint:metadata.packageFingerprint},file);
    if (bytes.length > MAX_COMPENDIUM_PACK_BYTES) throw new Error('合集库目录过大');
    const data = JSON.parse(bytes.toString('utf8'));
    if (data?.version !== 1 || data.ruleset !== id || !Array.isArray(data.packs)) throw new Error('合集库目录无效');
    const headers = await this._loadBuiltinPacks(id);
    const index = new Map();
    for (const {packId,rows} of data.packs) {
      const pack = headers.find(p => p.packId === packId);
      if (index.has(packId) || !pack || !Array.isArray(rows) || rows.length !== pack.ids?.length ||
        rows.some((row,i)=>row?.id !== pack.ids[i] || !cleanString(row.name) || !CATEGORY_SET.has(row.category))) {
        throw new Error('合集库索引与资料包不符');
      }
      index.set(packId, rows);
    }
    return index;
  }

  async _libraryRows(pack, catalogue) {
    if (pack.source === 'builtin' && pack.ids && this.ruleset?.metadata?.resources?.libraryDirectory) {
      this.libraryIndex ??= this._readLibraryIndex().catch(err => { this.libraryIndex = null; throw err; });
      const rows = (await this.libraryIndex).get(pack.packId);
      if (rows) return rows;
    }
    const { entries } = pack.load ? await pack.load() : pack;
    if (!this.libraryCache.has(entries)) this.libraryCache.set(entries,entries.map(e=>libraryRow(e,catalogue)));
    return this.libraryCache.get(entries);
  }

  // Use the same audience-specific, precedence-ordered packs as search. A
  // narrowed full-text lookup only returns IDs. Never send the search corpus.
  async library(rulesetId, { userOnly = false, q = '' } = {}) {
    const packs = await this._loadMergedPacks(rulesetId, { userOnly });
    const catalogue = this.catalogue(rulesetId);
    const terms = cleanString(q).toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const directory = [];
    for (const pack of packs) {
      const { packId, source, name, category, readonly } = pack;
      if (terms.length) {
        const { entries } = pack.load ? await pack.load() : pack;
        const ids = entries.filter(e => terms.every(term => e.searchTokens.includes(term))).map(e => e.id);
        if (ids.length) directory.push({ packId, source, ids });
      } else {
        const rows = await this._libraryRows(pack,catalogue);
        directory.push({packId,source,name,category,readonly,count:rows.length,rows});
      }
    }
    return directory;
  }

  async listPacks(rulesetId, options) {
    const packs = await this._loadMergedPacks(rulesetId, options);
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

  async getPack(rulesetId, packId, options) {
    const safePackId = assertSafeSegment(packId, 'packId');
    const packs = await this._loadMergedPacks(rulesetId, options);
    const match = packs.find(p => p.packId === safePackId);
    if (!match) return null;
    return {
      packId: match.packId,
      rulesetId: match.rulesetId,
      source: match.source,
      readonly: match.readonly,
      pack: structuredClone((match.load ? await match.load() : match).rawPack),
    };
  }

  async search({
    rulesetId,
    userOnly = false,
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

    const packs = await this._loadMergedPacks(safeRuleset, { userOnly });
    const selectedPacks = cleanPackId ? packs.filter(p => p.packId === cleanPackId) : packs;

    // Deduplicate by item.id when searching across all packs: user packs take precedence over builtin packs.
    // Since _loadMergedPacks places user packs before builtin packs, first seen wins!
    const seenItemIds = new Set();
    const matched = [];
    const categoryIndex = new Map();
    const subgroup = cleanString(group);
    const basicPage = !mappedCat && !includeIndex && !subgroup && !bookFilter && !rawElement && !cr &&
      !creatureType && !bestiaryKind && !spellMode && !school && !spellClass && targetSpellLevel === null && !queryTerms.length;
    let total = 0;
    let hasSpellLevels = false;

    for (const pack of selectedPacks) {
      // Skip unrelated categories and packs outside this page. Their stable
      // IDs still count towards precedence when another source overrides an
      // item, even when that item has moved to a different category.
      const excluded = pack.category !== 'mixed' && !categoryMatches(pack.category,mappedCat);
      if (pack.ids && (excluded || basicPage && (total + pack.count <= safeOffset || matched.length >= safeLimit))) {
        for (const [index,id] of pack.ids.entries()) {
          if (!cleanPackId && seenItemIds.has(id)) continue;
          if (!cleanPackId) seenItemIds.add(id);
          if (pack.levels[index] === '1') hasSpellLevels = true;
          if (!excluded) total++;
        }
        continue;
      }
      const {entries} = pack.load ? await pack.load() : pack;
      for (const entry of entries) {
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
        if (!categoryMatches(entry.category,mappedCat)) continue;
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
          const groups = entryGroups(entry.category, entry.item, this.catalogue(safeRuleset));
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

  async getItem({ rulesetId, packId = '', itemId, builtin = false, userOnly = false, reader = false } = {}) {
    const safeRuleset = assertSafeSegment(rulesetId, 'rulesetId');
    const cleanItemId = cleanString(itemId);
    if (!cleanItemId) {
      throw Object.assign(new Error('itemId 不能为空'), { code: 'missing_item_id', status: 400 });
    }
    const cleanPackId = cleanString(packId);
    if (cleanPackId && cleanPackId !== '*') {
      assertSafeSegment(cleanPackId, 'packId');
    }

    if (userOnly && (builtin || reader)) return null;
    // A reference lookup for a held card must not select a same-ID user
    // override. Only the manager's store can provide a personal book.
    const packs = builtin ? await this._loadBuiltinPacks(safeRuleset) : await this._loadMergedPacks(safeRuleset, { userOnly, reader });
    const candidates = cleanPackId && cleanPackId !== '*'
      ? packs.filter(p => p.packId === cleanPackId)
      : packs;

    for (const pack of candidates) {
      if (pack.ids && !pack.ids.includes(cleanItemId)) continue;
      const {entries} = pack.load ? await pack.load() : pack;
      const found = entries.find(entry => entry.id === cleanItemId);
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

  _userPackPath(rulesetId, packId) {
    // Standalone authoring tools may manage more than one rule. A room
    // must apply the same rule boundary to writes as to list and search.
    if (this.ruleset !== undefined && this.ruleset?.id !== rulesetId) {
      throw Object.assign(new Error('合集包与当前世界规则不匹配'), {code:'ruleset_mismatch',status:400});
    }
    // The directory reader reserves this filename for pack metadata.
    if (packId.toLowerCase() === 'manifest') {
      throw Object.assign(new Error('manifest 为目录保留名称，请更换合集包编号'), {code:'invalid_pack_id',status:400});
    }
    const dir = assertPathInside(this.userDir, path.join(this.userDir, rulesetId));
    return assertPathInside(dir, path.join(dir, packId + '.json'));
  }

  async importPack(rawInput, { expectedRulesetId = null, authorize } = {}) {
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

    const parsed = parseCompendiumPackJson(rawText, expectedRulesetId, { includeBuckets:false });
    if (!parsed.ok) {
      throw Object.assign(new Error(parsed.error || '合集包校验失败'), {
        code: parsed.code || 'invalid_compendium_pack',
        status: 400,
      });
    }

    const safeRulesetId = assertSafeSegment(parsed.rulesetId, 'rulesetId');
    const safePackId = assertSafeSegment(parsed.packId, 'packId');

    const targetPath = this._userPackPath(safeRulesetId, safePackId);
    const serialized = `${JSON.stringify(parsed.pack, null, 2)}\n`;
    if (Buffer.byteLength(serialized, 'utf8') > MAX_COMPENDIUM_PACK_BYTES) {
      throw Object.assign(
        new Error(`序列化后的合集包体积超出 ${MAX_COMPENDIUM_PACK_BYTES} 字节（8 MB）上限`),
        { code: 'pack_too_large', status: 413 },
      );
    }

    const normalized = normalizePackEntries(parsed.pack, { source: 'user', readonly: false }, this.catalogue(parsed.pack.rulesetId));
    await atomicWriteText(targetPath, serialized, authorize);
    this.cache.delete(targetPath);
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

  async deletePack(rulesetId, packId, { authorize } = {}) {
    const safeRulesetId = assertSafeSegment(rulesetId, 'rulesetId');
    const safePackId = assertSafeSegment(packId, 'packId');
    const targetPath = this._userPackPath(safeRulesetId, safePackId);
    try {
      const info = await stat(targetPath);
      if (!info.isFile()) {
        return { ok: false, code: 'pack_not_found', status: 404, error: '未找到可删除的用户外置合集包' };
      }
    } catch {
      return { ok: false, code: 'pack_not_found', status: 404, error: '未找到可删除的用户外置合集包（内置基线包不可删除）' };
    }
    authorize?.();
    await rm(targetPath, { force: true });
    this.cache.delete(targetPath);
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
  ruleset, packages,
  getActiveRulesetId = () => '',
  authenticate,
  readBody,
} = {}) {
  const store = new CompendiumStore({
    ruleset, packages,
    userDir: userDir || resolveDefaultCompendiumsDir(),
    ...(builtinDir !== undefined ? { builtinDir } : {}),
  });

  const publicStore = new CompendiumStore({ruleset, packages, userDir:store.userDir,builtinDir:store.builtinDir,includeLocal:false});
  publicStore.cache = store.cache;
  publicStore.builtinPacks = store.builtinPacks;
  publicStore.indexes = store.indexes;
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
    const userOnly = url.searchParams.get('userOnly') === '1';

    try {
      const isManager = () => {
        const session = authenticate?.(req);
        return session === true || session?.role === 'gm';
      };
      const authorize = action => {
        if (!isManager()) throw Object.assign(new Error('需要当前世界的 GM 或本机宿主权限'), {
          code:'compendium_' + action + '_forbidden',status:403,
        });
      };
      const store = (method === 'GET' || method === 'HEAD') && !isManager() ? publicStore : privateStore;
      // Private reference books can be present in every response, including
      // the spell index. Recheck after reading and after async compression.
      const reply = body => {
        const guard = store === privateStore ? () => authorize('read') : undefined;
        guard?.();
        return sendJson(res,200,body,guard);
      };
      const active = cleanString(typeof getActiveRulesetId === 'function' ? getActiveRulesetId() : '');
      const indexRule = ruleset === undefined
        ? developmentRules.find(r => (!active || active === r.id) && r.catalogue?.clientIndexUrl === rawPathname)
        : ruleset;
      if (indexRule?.catalogue?.clientIndexUrl === rawPathname && /^\/api\/compendiums\/[\w-]+-index$/.test(rawPathname)) {
        if (method === 'GET' || method === 'HEAD') await reply({ spells: await store.spellIndexFor(indexRule.id), actions: await store.actionIndexFor(indexRule.id) });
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
        if (url.searchParams.get('view') === 'library') {
          const directory = await store.library(rulesetId, { userOnly, q:url.searchParams.get('q') });
          await reply({ rulesetId, directory });
          return true;
        }
        const packs = await store.listPacks(rulesetId, { userOnly });
        await reply({ rulesetId, packs });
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
          rulesetId, userOnly,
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
        await reply(result);
        return true;
      }

      // POST /api/compendiums/import
      if (rawPathname === '/api/compendiums/import') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        authorize('import');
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
        authorize('import');
        const imported = await store.importPack(rawBuf, { expectedRulesetId, authorize:()=>authorize('import') });
        await sendJson(res, 201, { ok: true, pack: imported });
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
        const found = await store.getItem({ rulesetId, packId, itemId, userOnly,
          builtin:url.searchParams.get('builtin') === '1', reader:url.searchParams.get('reader') === '1' });
        if (!found) {
          sendJson(res, 404, { error: 'compendium_item_not_found', message: `未找到合集条目：${packId}/${itemId}` });
          return true;
        }
        await reply({ ok: true, ...found });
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
        const found = await store.getPack(rulesetId, packId, { userOnly });
        if (!found) {
          sendJson(res, 404, { error: 'pack_not_found', message: `未找到合集包：${rulesetId}/${packId}` });
          return true;
        }
        await reply(found.pack);
        return true;
      }

      // DELETE /api/compendiums/:rulesetId/:packId
      const deleteMatch = /^\/api\/compendiums\/([^/]+)\/([^/]+)$/.exec(rawPathname);
      if (deleteMatch) {
        if (method !== 'DELETE') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return true;
        }
        authorize('delete');
        const rulesetId = decodeSegmentSafe(deleteMatch[1], 'rulesetId');
        const packId = decodeSegmentSafe(deleteMatch[2], 'packId');
        const result = await store.deletePack(rulesetId, packId, {authorize:()=>authorize('delete')});
        if (!result.ok) {
          sendJson(res, result.status || 404, { error: result.code, message: result.error });
          return true;
        }
        await sendJson(res, 200, result);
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
