import { mkdir, readdir, readFile, writeFile, rename, rm, lstat, open } from 'node:fs/promises';
import { realpathSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { inheritRuleProfile } from '../../src/ruleset/execution-profile.js';
import { openDistribution, importDistribution } from './bundled-rules.mjs';
import { validateMapArchivePath, mapFileHash } from '../../src/packages/map-archive.js';
import { prepareRuleset } from '../../src/ruleset/contract.js';
import { inspectRulesetArchive, readRulesetDirectory, failure, reference, key, text, safeGraph, within } from './ruleset-manifest.mjs';

export { buildRulesetArchive, inspectRulesetArchive } from './ruleset-manifest.mjs';

const PENDING = '.pending-install.json';
const conflict = 'ruleset_package_version_conflict';
const corrupt = 'ruleset_archive_corrupt';
const versionRecord = ({ id, version, fingerprint, dependencies = [] }, stamp) =>
  ({ id, version, fingerprint, dependencies, ...(stamp && { stamp }) });
const lockError = () => failure('规则版本登记文件损坏，请先从备份恢复登记文件', 'ruleset_version_history_invalid');

function checkFingerprint(request, actual) {
  // World references and already loaded rules carry the binding in different
  // places. Neither may silently pick up another copy with the same id/version.
  for (const expected of [request.fingerprint, request.metadata?.packageFingerprint]) {
    if (expected != null && expected !== actual) throw failure('规则包指纹不匹配', conflict);
  }
}

async function statIfPresent(file) {
  try { return await lstat(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// Reject links at every level, including redirects between two installed versions.
function fileInside(root, filename) {
  const file = within(root, filename);
  let cursor = root;
  for (const part of path.relative(root, file).split(path.sep)) {
    cursor = path.join(cursor, part);
    if (lstatSync(cursor).isSymbolicLink()) throw failure('规则包目录不能含链接', corrupt);
  }
  return within(root, realpathSync(file));
}
async function checkedRead(root, file, limit = 256 * 1024 * 1024) {
  const target = fileInside(root, file);
  const stat = await lstat(target);
  if (!stat.isFile() || stat.size > limit) throw failure('无效的规则包文件', corrupt);
  return readFile(target);
}
// A hint for the next directory listing, never an authorization to serve or
// execute content. Replaced files, changed timestamps and copies trigger a
// fresh inspection. Ignore access time, which can change on a simple read.
function directoryStamp(root, record, names = [...record.files.keys()].sort()) {
  const stamp = file => {
    const stat = lstatSync(fileInside(root, file), { bigint:true });
    if (!stat.isFile()) throw failure('无效的规则包文件', corrupt);
    return [stat.dev,stat.ino,stat.size,stat.ctimeNs,stat.mtimeNs].join('/');
  };
  const rows = [record.files.get('manifest.json'), stamp(path.join(record.installationDirectory, 'package.rpgrules'))];
  for (const name of names) rows.push(stamp(path.join(record.directory, name)));
  return mapFileHash(Buffer.from(rows.join('\n')));
}
const cardStamp = (root, record) => directoryStamp(root, record, ['manifest.json', ...record.manifest.cardPacks]);
async function moveDirectory(source, target) {
  for (let attempt = 0; ; attempt++) {
    if (await statIfPresent(target)) throw failure('目标版本目录已存在', conflict);
    try { return await rename(source, target); }
    catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 5) throw error;
      await new Promise(resolve => setTimeout(resolve, 40 * 2 ** attempt));
    }
  }
}

export class RulesetPackageStore {
  constructor({ root, assetBase = '/api/packages/rulesets', builtins = [], distribution = [], bundledDir } = {}) {
    if (!root) throw new TypeError('RulesetPackageStore requires root');
    this.root = path.resolve(root); this.assetBase = assetBase.replace(/\/$/, '');
    this.entries = new Map(); this.builtins = new Map(); this.versions = new Map(); this.initialized = false; this.queue = Promise.resolve();
    this.problems = new Map();
    this.bundledDir = bundledDir;
    this.reserved = new Map(distribution.map(item => [key(reference(item)), item]));
    for (const raw of builtins) {
      const ruleset = prepareRuleset(raw), ref = reference(ruleset);
      if (this.reserved.has(key(ref))) throw this._builtinFailure(ref);
      this.builtins.set(key(ref), { ruleset, metadata: Object.freeze({ ...ref, title: ruleset.title, apiVersion: ruleset.apiVersion, builtIn: true }) });
    }
  }
  async initialize() {
    await mkdir(this.root, { recursive: true });
    this.root = realpathSync(this.root);
    this.entries.clear();
    this.problems.clear();
    for (const [k, receipt] of this.reserved) {
      this.builtins.delete(k);
      try { this.builtins.set(k, await openDistribution(this.bundledDir, receipt, this.assetBase)); }
      catch { this._distributionProblem(receipt); }
    }
    this.historyError = false;
    try { this.versions = await this._readVersions(); }
    catch { this.historyError = true; this.versions = new Map(); }
    const versions = new Map(this.versions);
    for (const group of await readdir(this.root, { withFileTypes: true })) {
      if (!group.isDirectory() || group.isSymbolicLink() || group.name.startsWith('.')) continue;
      const parent = path.join(this.root, group.name);
      const dirs = await readdir(parent, { withFileTypes: true }).catch(() => []);
      for (const dir of dirs) {
        if ((!dir.isDirectory() && !dir.isSymbolicLink()) || dir.name.startsWith('.')) continue;
        let ref;
        try { ref = reference({ id: group.name, version: dir.name }); } catch { continue; }
        const k = key(ref), directory = path.join(parent, dir.name);
        let receipt = versions.get(k);
        try {
          if (this.reserved.has(k)) {
            // Preserve foreign files, even when the distribution copy is missing.
            if (this.builtins.has(k)) this._isolate(ref, this._builtinFailure(ref), receipt);
            continue;
          }
          if (this.builtins.has(k)) throw this._builtinFailure(ref);
          if (this.historyError) throw lockError();
          if (dir.isSymbolicLink()) throw failure('规则版本目录不能为链接', corrupt);
          const marker = path.join(directory, PENDING);
          if (await statIfPresent(marker)) {
            const pending = JSON.parse(text(await checkedRead(this.root, marker, 1024), PENDING));
            if (!receipt && key(reference(pending)) === k && /^[a-f0-9]{64}$/.test(pending.fingerprint)) receipt = { ...ref, fingerprint: pending.fingerprint };
            throw failure('规则安装中断，请使用原包修复', 'ruleset_install_interrupted');
          }
          if (receipt?.stamp) {
            const listing = await this._listing(directory, receipt);
            if (listing && directoryStamp(this.root, listing) === receipt.stamp) {
              this.entries.set(k, listing);
              continue;
            }
          }
          // Older receipts, restored installations and changed files must
          // first pass a complete inspection. Drop unselected UI/card data.
          const archive = await checkedRead(this.root, path.join(directory, 'package.rpgrules'));
          let inspected;
          try { inspected = inspectRulesetArchive(archive); }
          catch (error) {
            if (receipt && error.code !== 'ruleset_archive_incompatible') throw failure('已登记的规则包无法读取', corrupt);
            throw error;
          }
          if (key(inspected.manifest) !== k) throw failure('规则目录与清单不一致', corrupt);
          if (receipt && receipt.fingerprint !== inspected.fingerprint) throw failure('该版本与历史登记的内容不同', conflict);
          const record = await this._record(inspected, directory, archive);
          receipt = versionRecord(record.metadata);
          await this._verifyPayloads(record);
          versions.set(k, versionRecord(record.metadata, directoryStamp(this.root, record)));
          this.entries.set(k, this._directoryOnly(record));
        } catch (error) {
          this._isolate(ref, error, receipt);
        }
      }
    }
    if (!this.historyError && JSON.stringify([...versions.values()]) !== JSON.stringify([...this.versions.values()])) {
      // A read-only installation may be unable to add a cache hint. Never
      // ignore a failure to persist a new version or its dependency list.
      try { await this._persistVersions(versions); }
      catch (error) {
        const receipts = rows => JSON.stringify([...rows.values()].map(row => versionRecord(row)));
        if (receipts(versions) !== receipts(this.versions)) throw error;
      }
    }
    this.initialized = true;
    return this;
  }
  _isolate(ref, error, receipt) {
    const code = ['rule_builtin_version', 'ruleset_install_interrupted', 'ruleset_version_history_invalid',
      'ruleset_package_identity_mismatch', 'ruleset_module_invalid', 'ruleset_archive_incompatible', conflict].includes(error.code)
      ? error.code : corrupt;
    const repairable = !!receipt?.fingerprint && [corrupt, conflict, 'ruleset_install_interrupted', 'ruleset_archive_incompatible'].includes(code);
    const problem = { ...reference(ref), code, repairable, dependencies: receipt?.dependencies ?? [],
      fingerprint: receipt?.fingerprint, message: code === corrupt ? '规则包文件缺失或内容校验失败' : error.message };
    this.entries.delete(key(ref));
    this.problems.set(key(ref), problem);
    return problem;
  }
  _distributionProblem(ref) {
    const k = key(ref);
    this.builtins.delete(k);
    this.problems.set(k, { ...reference(ref), code:'ruleset_distribution_invalid', builtIn:true,
      dependencies:[], repairable:false, message:'预置规则包缺失或损坏，请从同版安装器恢复后重启。用户安装包不能替换预置版本。' });
    return failure(this.problems.get(k).message, 'ruleset_distribution_invalid', reference(ref));
  }
  _builtinFailure(ref) {
    return failure(`规则 ${ref.id}@${ref.version} 已由应用内置。同版本外部包不能覆盖内置规则；更新规则请使用新版本。`, 'rule_builtin_version', ref);
  }
  async _readVersions() {
    const file = path.join(this.root, '.versions.json');
    let bytes;
    try {
      const stat = await lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw failure('Ruleset version history is invalid', 'ruleset_version_history_invalid');
      bytes = await readFile(file);
    } catch (error) { if (error.code === 'ENOENT') return new Map(); throw error; }
    const history = JSON.parse(text(bytes, '.versions.json'));
    safeGraph(history);
    if (history.schemaVersion !== 1 || !Array.isArray(history.versions)) throw failure('Ruleset version history is invalid', 'ruleset_version_history_invalid');
    const versions = new Map();
    for (const item of history.versions) {
      const ref = reference(item), versionKey = key(ref);
      if (versions.has(versionKey) || !/^[a-f0-9]{64}$/.test(item.fingerprint)) throw failure('Ruleset version history is invalid', 'ruleset_version_history_invalid');
      const dependencies = item.dependencies ?? [];
      if (!Array.isArray(dependencies)) throw lockError();
      for (const dep of dependencies) reference(dep);
      versions.set(versionKey, versionRecord({ ...ref, fingerprint: item.fingerprint, dependencies },
        typeof item.stamp === 'string' && /^[a-f0-9]{64}$/.test(item.stamp) ? item.stamp : null));
    }
    return versions;
  }
  async _persistVersions(versions) {
    const file = path.join(this.root, '.versions.json'), temporary = `${file}.${randomUUID()}.tmp`;
    const encode = () => Buffer.from(JSON.stringify({ schemaVersion: 1, versions: [...versions.values()] }));
    let bytes = encode();
    if (bytes.length > 4 * 1024 * 1024) {
      // Cache hints must not consume the capacity reserved for old receipts.
      versions = new Map([...versions].map(([k,v]) => [k,versionRecord(v)]));
      bytes = encode();
    }
    if (bytes.length > 4 * 1024 * 1024) throw failure('规则版本登记文件过大');
    try {
      const handle = await open(temporary, 'wx');
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      if (!(await readFile(temporary)).equals(bytes)) throw failure('Ruleset version history write verification failed');
      await rename(temporary, file);
      this.versions = versions;
    } finally { await rm(temporary, { force: true }); }
  }
  async _listing(installationDirectory, receipt) {
    const content = path.join(installationDirectory, 'content-' + receipt.fingerprint);
    const directory = await statIfPresent(content) ? content : installationDirectory;
    const manifest = await checkedRead(this.root, path.join(directory, 'manifest.json'), 64 * 1024 * 1024);
    const index = readRulesetDirectory(manifest);
    if (key(index.manifest) !== key(receipt) || index.fingerprint !== receipt.fingerprint) return null;
    return this._record(index, installationDirectory);
  }
  _directoryOnly(record) {
    return { ...record, ruleset:null, cardPacks:null, metadata:Object.freeze({ ...record.metadata, uiConfig:null }) };
  }
  async _record(inspected, installationDirectory, archive) {
    const { manifest, fingerprint, dependencies, resources, uiConfig, migrations } = inspected;
    const ref = reference(manifest);
    const content = path.join(installationDirectory, `content-${fingerprint}`);
    // Keep flat installations from the first reader working without moving them.
    const directory = await statIfPresent(content) ? content : installationDirectory;
    const assetBase = `${this.assetBase}/${ref.id}/${ref.version}/content/${fingerprint}/files/`;
    const files = archive ? new Map([...inspected.files].map(([name, bytes]) => [name, mapFileHash(bytes)])) : inspected.files;
    return { directory, installationDirectory, manifest, fingerprint, files, archiveHash: archive && mapFileHash(archive),
      pending: null, ruleset: null, cardPacks: inspected.cardPacks ?? null,
      metadata: Object.freeze({ ...ref, title: manifest.title || ref.id, apiVersion: manifest.apiVersion,
        fingerprint, builtIn: false, dependencies, resources, ui: manifest.ui ?? null, uiConfig:uiConfig ?? null, migrations,
        assetBase, entryUrl: assetBase + manifest.entry }) };
  }
  async _readVerified(record, name) {
    const file = name ? path.join(record.directory, name) : path.join(record.installationDirectory, 'package.rpgrules');
    const bytes = await checkedRead(this.root, file);
    if (mapFileHash(bytes) !== (name ? record.files.get(name) : record.archiveHash)) throw failure('规则包文件已被修改', corrupt);
    return bytes;
  }
  async _verify(record, select = false) {
    if (record.cardPacks === null) {
      const archive = await checkedRead(this.root, path.join(record.installationDirectory, 'package.rpgrules'));
      const checked = inspectRulesetArchive(archive);
      if (checked.fingerprint !== record.fingerprint || key(checked.manifest) !== key(record.metadata)) {
        throw failure('规则包与登记的版本或内容不符', corrupt);
      }
      const selected = await this._record(checked, record.installationDirectory, archive);
      await this._verifyPayloads(selected);
      // Dependencies and uninstall checks must not retain another rule's
      // payloads. A concurrent reader may already have selected this record.
      if (select && record.cardPacks === null) Object.assign(record, selected);
      return;
    }
    await this._readVerified(record);
    await this._verifyPayloads(record);
  }
  async _verifyPayloads(record) {
    for (const name of record.files.keys()) await this._readVerified(record, name);
  }
  _collect(dependencies, visiting = new Set()) {
    const missing = new Map(), required = new Set();
    const visit = ref => {
      const k = key(ref), record = this.builtins.get(k) ?? this.entries.get(k);
      if (!record || visiting.has(k) || (ref.fingerprint && ref.fingerprint !== record.metadata.fingerprint)) {
        const code = !record ? 'ruleset_dependency_missing' : visiting.has(k) ? 'ruleset_dependency_cycle' : 'ruleset_dependency_incompatible';
        missing.set(k, { ...ref, code });
      } else if (!required.has(record) && (!record.metadata.builtIn || record.metadata.bundled)) {
        visiting.add(k);
        for (const dependency of record.metadata.dependencies) visit(dependency);
        visiting.delete(k);
        required.add(record);
      }
    };
    for (const dep of dependencies) visit(dep);
    return { missing: [...missing.values()], required };
  }
  _issues(item) {
    return this._collect(item.dependencies ?? [], new Set([key(item)])).missing;
  }
  list() {
    return [...this.builtins.values(), ...this.entries.values()].map(r => r.metadata)
      .filter(item => !this._issues(item).length)
      .sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  }
  unavailable(roots = []) {
    const problems = [...this.problems.values()];
    for (const k of this._missingReceipts(roots)) {
      problems.push({ ...versionRecord(this.versions.get(k)), code: 'ruleset_package_missing', repairable: true, message: '已登记的规则目录缺失，请重新安装原包' });
    }
    for (const { metadata } of this.entries.values()) {
      const missingDependencies = this._issues(metadata);
      if (missingDependencies.length) problems.push({ ...metadata, code: missingDependencies[0].code, missingDependencies, repairable: false });
    }
    return problems;
  }
  // Receipts survive uninstall. Only follow missing directories still reachable
  // from a real save or an installed package, never an orphaned history entry.
  _missingReceipts(roots) {
    const missing = new Set();
    const visit = ref => {
      const k = key(ref);
      if (missing.has(k) || !this.versions.has(k) || this.builtins.has(k) || this.entries.has(k) || this.problems.has(k)) return;
      missing.add(k);
      this.versions.get(k).dependencies.forEach(visit);
    };
    roots.forEach(visit);
    for (const { metadata } of this.entries.values()) metadata.dependencies.forEach(visit);
    for (const item of this.problems.values()) item.dependencies.forEach(visit);
    return missing;
  }
  references(ref, roots = []) {
    const result = [];
    const installed = [...this.entries.values()].map(r => r.metadata);
    for (const item of [...installed, ...this.problems.values(), ...[...this._missingReceipts(roots)].map(k => this.versions.get(k))]) {
      if (item.dependencies.some(dep => key(dep) === key(ref))) {
        result.push({ rulesetId: item.id, rulesetVersion: item.version, name: item.title || item.id });
      }
    }
    return result;
  }
  preflight(item) {
    const k = key(item), previous = this.versions.get(k), problem = this.problems.get(k);
    const missingDependencies = this._issues(item);
    let installedStatus = 'new', code = null;
    if (this.builtins.has(k) || this.reserved.has(k)) { installedStatus = 'builtin'; code = 'rule_builtin_version'; }
    else if (this.historyError) { installedStatus = 'conflict'; code = lockError().code; }
    else if ((previous && previous.fingerprint !== item.fingerprint) ||
      (problem && (!problem.repairable || problem.fingerprint !== item.fingerprint))) {
      installedStatus = 'conflict'; code = conflict;
    } else if (problem || previous && !this.entries.has(k)) installedStatus = 'repair';
    else if (this.entries.has(k)) installedStatus = 'reuse';
    return { installedStatus, missingDependencies, code: code ?? missingDependencies[0]?.code ?? null };
  }
  _serialize(action) {
    const result = this.queue.then(action); this.queue = result.catch(() => {}); return result;
  }
  async _checkFiles(record, select = false) {
    if (record.metadata.bundled) {
      try { return await record.verify(); }
      catch { throw this._distributionProblem(record.metadata); }
    }
    const task = record.verifying ?? this._verify(record, select);
    if (select) record.verifying = task;
    try { await task; }
    catch (error) {
      if (this.entries.get(key(record.metadata)) === record) this._isolate(record.metadata, error, record.metadata);
      throw failure('规则包完整性校验失败，请使用原包修复', corrupt, reference(record.metadata));
    } finally { if (select && record.verifying === task) record.verifying = null; }
  }
  async install(bytes) {
    const archive = Buffer.from(bytes), inspected = inspectRulesetArchive(archive);
    return this._serialize(async () => {
      if (!this.initialized) await this.initialize();
      const ref = reference(inspected.manifest), k = key(ref), fingerprint = inspected.fingerprint;
      if (this.builtins.has(k) || this.reserved.has(k)) throw this._builtinFailure(ref);
      if (this.historyError) throw lockError();
      const item = { ...ref, fingerprint, dependencies: inspected.dependencies };
      const { installedStatus, missingDependencies, code } = this.preflight(item);
      if (code === conflict) throw failure('该版本与登记内容不同，请使用原包或提升版本号', code);
      if (code) throw failure('请先安装并核对依赖规则的版本和指纹', code, missingDependencies);
      for (const dep of this._collect(inspected.dependencies).required) await this._checkFiles(dep);
      const existing = this.entries.get(k);
      if (existing) {
        try {
          await this._checkFiles(existing);
          return { ...existing.metadata, uiConfig:inspected.uiConfig, reused: true };
        } catch (error) { if (error.code !== corrupt) throw error; }
      }
      const repair = this.problems.has(k) || !!existing;
      const staging = path.join(this.root, `.staging-${randomUUID()}`);
      const destination = within(this.root, path.join(this.root, ref.id, ref.version));
      await mkdir(staging);
      let installed = false, quarantine;
      try {
        const content = path.join(staging, `content-${fingerprint}`);
        await mkdir(content);
        for (const [name, payload] of inspected.files) {
          const target = within(content, path.join(content, name));
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, payload, { flag: 'wx' });
        }
        await writeFile(path.join(staging, 'package.rpgrules'), archive, { flag: 'wx' });
        await writeFile(path.join(staging, PENDING), JSON.stringify({ ...ref, fingerprint }), { flag: 'wx' });
        const record = await this._record(inspected, staging, archive);
        await this._verify(record);
        const parent = path.dirname(destination);
        await mkdir(parent, { recursive: true });
        fileInside(this.root, parent);
        if (repair && await statIfPresent(destination)) {
          const backup = path.join(this.root, `.quarantine-${randomUUID()}`);
          await moveDirectory(destination, backup);
          quarantine = backup;
        }
        await moveDirectory(staging, destination);
        installed = true;
        record.installationDirectory = destination;
        record.directory = path.join(destination, path.basename(content));
        // Until the contract and receipt are both valid, a restart sees only a pending install.
        await this._load(record);
        const versions = new Map(this.versions);
        versions.set(k, versionRecord(record.metadata, directoryStamp(this.root, record)));
        await this._persistVersions(versions);
        await rm(path.join(destination, PENDING));
        this.entries.set(k, this._directoryOnly(record));
        this.problems.delete(k);
        return { ...record.metadata, reused: false, repaired: repair || installedStatus === 'repair' };
      } catch (error) {
        await rm(installed ? destination : staging, { recursive: true, force: true, maxRetries: 6 });
        if (quarantine) await moveDirectory(quarantine, destination);
        throw error;
      }
    });
  }
  async _load(record) {
    if (record.ruleset) return record.ruleset;
    if (!record.pending) record.pending = (async () => {
      const bundled = record.metadata.bundled === true;
      const module = bundled ? await importDistribution(record) : await import(
        pathToFileURL(within(record.directory, realpathSync(path.join(record.directory, record.manifest.entry)))).href +
        '?sha256=' + record.fingerprint);
      const raw = module.default ?? module.ruleset ?? module;
      const { uiConfig, resources, assetBase } = record.metadata;
      if (raw.id !== record.metadata.id || raw.version !== record.metadata.version ||
        Number(raw.apiVersion ?? record.metadata.apiVersion) !== record.metadata.apiVersion) {
        throw failure('Ruleset module identity differs from its manifest', 'ruleset_package_identity_mismatch');
      }
      const prepared = prepareRuleset({ ...raw, ui: uiConfig ?? raw.ui, metadata: { ...raw.metadata,
        packageFingerprint: record.fingerprint, resources: Object.freeze(resources), assetBase,
        entryUrl:record.metadata.entryUrl, bundled, builtIn:bundled } });
      if (bundled) inheritRuleProfile(raw, prepared);
      if (record.cardPacks.length) {
        const library = prepared.actor?.cardLibrary;
        if (typeof library?.parse !== 'function') throw failure('该规则尚未接入通用规则卡');
        record.cardPacks = record.cardPacks.map(pack => library.collection ? library.collection(pack) : library.parse(pack));
        record.cardStamp = cardStamp(this.root, record);
      }
      record.ruleset = prepared; return prepared;
    })();
    try { return await record.pending; } finally { record.pending = null; }
  }
  isKnown(ref) {
    return this.reserved.has(key(ref)) || this.versions.has(key(ref)) || this.problems.has(key(ref)) || this.entries.has(key(ref));
  }
  _resolve(rawReference) {
    const ref = reference(rawReference), k = key(ref);
    const record = this.builtins.get(k) ?? this.entries.get(k);
    if (!record) {
      const problem = this.problems.get(k);
      if (problem) throw failure(problem.message, problem.code, ref);
      throw failure(`Ruleset ${ref.id}@${ref.version} is not installed`,
        this.list().some(item => item.id === ref.id) ? 'ruleset_version_incompatible' : 'unknown_ruleset');
    }
    checkFingerprint(rawReference, record.metadata.fingerprint);
    const missing = this._issues(record.metadata);
    if (missing.length) throw failure('规则依赖不完整', missing[0].code, missing);
    return record;
  }
  async verifiedMetadata(rawReference) {
    const record = this._resolve(rawReference);
    if (record.metadata.bundled) {
      try { await record.open(); }
      catch { throw this._distributionProblem(record.metadata); }
    } else if (!record.metadata.builtIn) {
      for (const required of this._collect([reference(rawReference)]).required) await this._checkFiles(required, required === record);
    }
    return record.metadata;
  }
  async get(rawReference) {
    await this.verifiedMetadata(rawReference);
    const record = this._resolve(rawReference);
    if (record.metadata.builtIn && !record.metadata.bundled) return record.ruleset;
    try { return await this._load(record); }
    catch (error) {
      if (record.metadata.bundled) throw this._distributionProblem(record.metadata);
      if (!error.code?.startsWith('ruleset_')) error = failure('规则入口加载失败', 'ruleset_module_invalid');
      this._isolate(record.metadata, error, record.metadata);
      throw error;
    }
  }
  async cardPacks(rawReference) {
    const k = key(reference(rawReference));
    if (!this.entries.has(k) && !this.problems.has(k)) return [];
    const record = this._resolve(rawReference);
    if (!record.manifest?.cardPacks?.length) return [];
    // Keep the active snapshot only while its sources are unchanged. Check
    // membership and dependency availability above even on a cache hit.
    let stamp;
    try { stamp = cardStamp(this.root, record); }
    catch { /* Full verification below also isolates missing files. */ }
    if (record.ruleset !== rawReference || !stamp || stamp !== record.cardStamp) {
      await this.get(rawReference);
      record.cardStamp = stamp;
    }
    return structuredClone(record.cardPacks);
  }
  file(rawReference, name) {
    const record = this._resolve(rawReference), safeName = validateMapArchivePath(name);
    if (!record.files?.has(safeName)) throw failure('Ruleset resource is not installed', 'ruleset_package_file_not_found');
    const file = fileInside(this.root, path.join(record.directory, safeName));
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024 || mapFileHash(readFileSync(file)) !== record.files.get(safeName)) {
      throw failure('规则包文件校验失败', corrupt);
    }
    return file;
  }
  async readAsset(rawReference, name) {
    const record = this._resolve(rawReference);
    if (record.metadata.bundled) {
      try { await record.open({assetOnly:true}); }
      catch { throw this._distributionProblem(record.metadata); }
      if (!record.payloads.has(name)) throw failure('Ruleset resource is not installed', 'ruleset_package_file_not_found');
      try { return record.payloads.get(name); }
      catch { throw this._distributionProblem(record.metadata); }
    }
    if (!record.files?.has(name)) throw failure('Ruleset resource is not installed', 'ruleset_package_file_not_found');
    if (record.cardPacks === null) await this.verifiedMetadata(rawReference);
    try { return await this._readVerified(record, name); }
    catch (error) {
      if (this.entries.get(key(record.metadata)) === record) this._isolate(record.metadata, error, record.metadata);
      throw failure('规则包文件校验失败', corrupt);
    }
  }
  async _assertOwned(record) {
    const root = record.installationDirectory;
    const owned = new Set([path.join(root, 'package.rpgrules')]);
    for (const name of record.files.keys()) owned.add(path.join(record.directory, name));
    for (const file of owned) if (path.dirname(file) !== root) owned.add(path.dirname(file));
    const folders = [root];
    while (folders.length) {
      const directory = folders.pop();
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const target = path.join(directory, entry.name);
        if (entry.isSymbolicLink() || !owned.has(target)) {
          throw failure('发现未登记的文件或链接，请先备份并移出后再卸载', 'ruleset_untracked_files');
        }
        if (entry.isDirectory()) folders.push(target);
      }
    }
  }
  async remove(rawReference, { references = [] } = {}) {
    const ref = reference(rawReference);
    return this._serialize(async () => {
      const relevant = references.filter(item => {
        const candidate = item?.ruleset ?? item, id = candidate?.id ?? candidate?.rulesetId, version = candidate?.version ?? candidate?.rulesetVersion;
        return !id || id === ref.id && (!version || version === ref.version);
      });
      relevant.push(...this.references(ref, references));
      if (relevant.length) throw failure('Ruleset is still referenced', 'ruleset_package_in_use', relevant);
      if (this.builtins.has(key(ref)) || this.reserved.has(key(ref))) throw this._builtinFailure(ref);
      const record = this.entries.get(key(ref));
      if (!record) throw failure('Ruleset package is not installed', 'unknown_ruleset');
      checkFingerprint(rawReference, record.fingerprint);
      await this._checkFiles(record);
      await this._assertOwned(record);
      const tombstone = within(this.root, path.join(this.root, `.removing-${randomUUID()}`));
      await moveDirectory(record.installationDirectory, tombstone); this.entries.delete(key(ref));
      await rm(tombstone, { recursive: true, force: true }); return { ...record.metadata, removed: true };
    });
  }
}

export function createRulesetPackageStore(options) { return new RulesetPackageStore(options); }
