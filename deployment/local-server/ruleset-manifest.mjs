import path from 'node:path';
import { parse } from 'acorn';
import { readMapArchiveFiles, writeMapArchiveFiles, validateMapArchivePath, mapFileHash, validateStaticMapSvg, packageContentFingerprint, packageFingerprintFromHashes } from '../../src/packages/map-archive.js';
import { prepareCastOptions, prepareRuleLayout } from '../../src/ruleset/interface.js';
import { RULESET_API_VERSION } from '../../src/ruleset/contract.js';
import { parseLibraryPack, readLibraryInput } from '../../src/rule-cards/format.js';
import { sameData, uniqueList } from '../../src/rule-cards/data.js';
import { mergeDefinitions } from '../../src/rule-cards/library.js';
import { assertCardDependencies } from '../../src/rule-cards/dependencies.js';

export function failure(message, code = 'ruleset_archive_invalid', details) {
  const error = new Error(message); error.code = code;
  if (details !== undefined) error.details = details;
  return error;
}
function identifier(value, code) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)) {
    throw failure('Ruleset reference requires exact id and version', code);
  }
  return validateMapArchivePath(value);
}
export function reference(value) {
  const id = value?.id ?? value?.rulesetId, version = value?.version ?? value?.rulesetVersion;
  identifier(id, 'world_ruleset_missing');
  identifier(version, 'world_ruleset_missing');
  return { id, version };
}
export const key = ref => JSON.stringify([ref.id, ref.version]);
export const text = (bytes, label) => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw failure(`${label} is not UTF-8`); }
};
export function safeGraph(value, depth = 0, ui = false) {
  if (depth > 30) throw failure('JSON nesting exceeds limit');
  if (typeof value === 'number' && !Number.isFinite(value)) throw failure('Invalid JSON number');
  if (ui && typeof value === 'string' && (/<\s*[/!]?\s*[a-z][^<>]*>/i.test(value)
    || /^(?:javascript|vbscript|data):/i.test(value.replace(/[\x00-\x20]/g, '')))) {
    throw failure('界面配置不能包含可执行标记或脚本地址');
  }
  if (!value || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(name)) throw failure('JSON has a reserved property');
    if (ui && /^(?:scripts?|javascript|code|eval|operation|permissions?|role|owner|(?:inner|outer|raw)?html|on[a-z]+)$/i.test(name)) {
      throw failure('界面配置不能声明脚本、权限或事件处理器');
    }
    safeGraph(child, depth + 1, ui);
  }
}
export function allowedFile(name) {
  if (['manifest.json', 'README.md'].includes(name) || /^(?:entry\.mjs|modules\/[a-zA-Z0-9._/-]+\.mjs)$/.test(name)
    || /^assets\/.+\.(png|webp|jpe?g|gif|svg|json|css)$/i.test(name)) return;
  throw failure(`Unsupported ruleset file: ${name}`);
}
export function within(directory, target) {
  const relative = path.relative(directory, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw failure('Ruleset path escapes installation directory');
  return target;
}

const record = value => value && typeof value === 'object' && !Array.isArray(value);
function exactVersion(version) {
  if (/^(?:latest|(?:\d+\.)*x(?:\.x)*)$/i.test(identifier(version))) throw failure('必须指定精确规则版本');
  return version;
}

function readDependencies(manifest) {
  const { dependencies = [] } = manifest;
  if (!Array.isArray(dependencies) || dependencies.length > 256) throw failure('规则依赖须为至多 256 项的列表');
  const seen = new Set([key(manifest)]);
  for (const dependency of dependencies) {
    if (!record(dependency) || Object.keys(dependency).some(name => !['id', 'version', 'fingerprint'].includes(name))) {
      throw failure('规则依赖必须声明编号、精确版本和可选的内容指纹');
    }
    identifier(dependency.id);
    exactVersion(dependency.version);
    if (seen.has(key(dependency))) throw failure('不允许重复依赖或依赖规则自身');
    seen.add(key(dependency));
    const { fingerprint } = dependency;
    if (fingerprint !== undefined && (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint))) {
      throw failure('规则依赖的内容指纹无效');
    }
  }
  return dependencies;
}

function readMigrations({ migrations = [] }) {
  if (!Array.isArray(migrations) || migrations.length > 256) throw failure('迁移声明须为至多 256 项的列表');
  const seen = new Set();
  for (const step of migrations) {
    if (!record(step) || Object.keys(step).some(name => !['from', 'to'].includes(name))) throw failure('迁移声明只能包含起止版本');
    const from = exactVersion(step.from), to = exactVersion(step.to);
    const pair = JSON.stringify([from, to]);
    if (from === to || seen.has(pair)) throw failure('迁移声明包含相同版本或重复路径');
    seen.add(pair);
  }
  return migrations;
}

function readResources({ resources = {} }, declared) {
  if (!record(resources)) throw failure('资源索引须为对象');
  for (const [name, file] of Object.entries(resources)) {
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_.:-]{0,119}$/u.test(name) || typeof file !== 'string' || !file.startsWith('assets/') || !declared.has(file)) {
      throw failure('资源索引须使用有效名称，并指向已核验的 assets 文件');
    }
  }
  return resources;
}

export function readUi({ ui }, files, declared) {
  if (ui === undefined) return null;
  if (typeof ui !== 'string' || !/^assets\/.+\.json$/i.test(ui) || !declared.has(ui)) throw failure('界面配置必须指向已核验的 assets JSON 文件');
  let config;
  try { config = JSON.parse(text(files.get(ui), ui)); } catch { throw failure('界面配置 JSON 无效'); }
  if (!record(config)) throw failure('界面配置须为 JSON 对象');
  safeGraph(config, 0, true);
  try {
    prepareRuleLayout(config.layout);
    prepareCastOptions(config.hud ?? {});
  } catch (error) { throw failure(error.message); }
  return config;
}

// Follow ESM edges only. A trusted module can still run arbitrary code on
// installation. Parsing it here must never resolve, import or execute it.
function checkModule(name, source, declared) {
  let tree, tokens = 0;
  try {
    tree = parse(source, {
      sourceType: 'module', ecmaVersion: 'latest',
      onToken() {
        // Limit AST allocation even for a very dense, highly compressed input.
        if (++tokens > 1_000_000) throw failure('规则模块结构过大');
      },
    });
  } catch (error) {
    throw failure(name + ' 无法解析为规则模块：' + error.message.slice(0, 160), 'ruleset_module_invalid');
  }
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop();
    if (node.type === 'ImportExpression' || node.type === 'ImportDeclaration' ||
        node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration' && node.source) {
      const spec = node.source;
      const value = spec.type === 'Literal' ? spec.value :
        spec.type === 'TemplateLiteral' && !spec.expressions.length ? spec.quasis[0].value.cooked : null;
      if (typeof value !== 'string' || !/^\.\.?\//.test(value) || value.includes('//') || /[\\\x00-\x1f\x7f:%?#]/.test(value)) {
        throw failure(name + ' 必须使用包内相对路径字面量导入模块', 'ruleset_module_invalid');
      }
      const target = path.posix.join(path.posix.dirname(name), value);
      if (!declared.has(target) || !/\.(?:mjs|json)$/.test(value)) {
        throw failure(name + ' 引用了未登记的模块：' + value.slice(0, 240), 'ruleset_module_invalid');
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) pending.push(item);
      } else if (child?.type) pending.push(child);
    }
  }
}

function decodeManifest(bytes) {
  let manifest;
  try { manifest = JSON.parse(text(bytes || new Uint8Array(), 'manifest.json')); } catch { throw failure('Ruleset manifest is missing or invalid'); }
  safeGraph(manifest);
  if (!record(manifest) || manifest.format !== 'rpgrules' || manifest.formatVersion !== 1 || manifest.apiVersion !== RULESET_API_VERSION) {
    throw failure('Incompatible ruleset contract', 'ruleset_archive_incompatible');
  }
  reference({ id: manifest.id, version: manifest.version });
  return manifest;
}

// A directory is only a listing. Its checksums must agree with the original
// receipt. They do not authorize loading an external module or serving files.
export function readRulesetDirectory(bytes) {
  const manifest = decodeManifest(bytes);
  if (!Array.isArray(manifest.files) || manifest.files.length >= 4096) throw failure('Ruleset file inventory mismatch');
  const files = new Map([['manifest.json', mapFileHash(bytes)]]);
  for (const entry of manifest.files) {
    const name = validateMapArchivePath(entry?.path);
    allowedFile(name);
    if (files.has(name) || !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.size) || entry.size < 0) {
      throw failure('Invalid ruleset file inventory');
    }
    files.set(name, entry.sha256);
  }
  if (manifest.entry !== 'entry.mjs' || !files.has(manifest.entry)) throw failure('Ruleset must provide entry.mjs');
  return { manifest, files, fingerprint: packageFingerprintFromHashes(manifest, files),
    dependencies: readDependencies(manifest), resources: readResources(manifest, files), migrations: readMigrations(manifest) };
}

/** Trusted extensions contain executable JavaScript. Hashes provide integrity, not a sandbox. */
export function inspectRulesetArchive(bytes) {
  const files = readMapArchiveFiles(bytes, { validateFile: allowedFile });
  const manifest = decodeManifest(files.get('manifest.json'));
  if (manifest.entry !== 'entry.mjs' || !files.has(manifest.entry)) throw failure('Ruleset must provide entry.mjs');
  if (!Array.isArray(manifest.files) || manifest.files.length !== files.size - 1) throw failure('Ruleset file inventory mismatch');
  const declared = new Set();
  for (const entry of manifest.files) {
    const name = validateMapArchivePath(entry?.path), payload = files.get(name);
    if (!payload || name === 'manifest.json' || declared.has(name) || payload.length !== entry.size || mapFileHash(payload) !== entry.sha256) {
      throw failure(`Ruleset checksum differs: ${name}`, 'ruleset_archive_corrupt');
    }
    declared.add(name);
  }
  for (const [name, payload] of files) {
    if (name.endsWith('.mjs')) checkModule(name, text(payload, name), declared);
    if (/\.svg$/i.test(name)) validateStaticMapSvg(text(payload, name), files, name);
  }
  const dependencies = readDependencies(manifest);
  const resources = readResources(manifest, declared);
  const uiConfig = readUi(manifest, files, declared);
  const migrations = readMigrations(manifest);
  // Inspection never imports the executable entry. Resolve dependencies
  // here, and ask the trusted ruleset to check mechanics only on install.
  const cardPacks = [];
  if (manifest.cardPacks !== undefined) {
    const volumes = new Map();
    const adapter = { ruleset:manifest.id, rulesetVersion:manifest.version,
      modules:['active','passive','check','spell'], validate() {}, access() {} };
    for (const name of uniqueList(manifest.cardPacks, '随规则安装的卡包', 32)) {
      if (typeof name !== 'string' || !/^assets\/.+\.json$/i.test(name) || !declared.has(name)) {
        throw failure('卡包必须指向已核验的 assets JSON 文件');
      }
      const input = readLibraryInput(text(files.get(name), name));
      const pack = parseLibraryPack(input, adapter);
      if (pack.packId.startsWith('builtin.')) throw failure('内置卡包编号不可用于随包内容');
      const parts = volumes.get(pack.packId) || [];
      if (parts.some(part => sameData(part, pack))) throw failure('重复的规则卡分卷 ' + pack.packId);
      parts.push(pack);
      volumes.set(pack.packId, parts);
    }
    for (const parts of volumes.values()) {
      // Compatible overlaps coalesce even when the superset arrives first.
      const combined = parts.reduce((prior, part) =>
        parseLibraryPack(mergeDefinitions(prior, part), adapter, undefined, true));
      cardPacks.push(combined);
    }
  }
  if (cardPacks.length) assertCardDependencies({
    ruleset: { id: manifest.id, version: manifest.version, metadata: { resources } },
    records: cardPacks.map(pack => ({ pack, source: 'ruleset', visibility: 'players' })),
  });
  const fingerprint = packageContentFingerprint(manifest, files);
  return { manifest, files, fingerprint, cardPacks, dependencies, resources, uiConfig, migrations };
}

export function buildRulesetArchive({ ruleset, entry, files = new Map(), metadata = {} }) {
  const payloads = new Map(files instanceof Map ? files : Object.entries(files));
  if (payloads.has('manifest.json') || payloads.has('entry.mjs')) throw failure('Ruleset assets cannot replace required files');
  for (const [name, payload] of payloads) payloads.set(name, Buffer.from(payload));
  payloads.set('entry.mjs', Buffer.from(entry));
  const manifest = { ...metadata, format: 'rpgrules', formatVersion: 1, apiVersion: RULESET_API_VERSION,
    id: ruleset.id, version: ruleset.version, title: ruleset.title, entry: 'entry.mjs',
    files: [...payloads].map(([name, payload]) => ({ path: name, size: payload.length, sha256: mapFileHash(payload) })).sort((a, b) => a.path.localeCompare(b.path)) };
  payloads.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  const archive = writeMapArchiveFiles(payloads); inspectRulesetArchive(archive); return archive;
}
