import { readFile, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { listPayloadFiles } from './build-desktop-runtime.mjs';
import { releaseMapsFor } from './release-map.mjs';
import { publicRuleAssets } from './build-ruleset.mjs';
import { listBuiltInRulesets } from '../src/ruleset/metadata.js';
import { inspectRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(`桌面包校验失败：${message}`); };

export function assertDesktopPayloadPath(relative) {
  const normalized = relative.replaceAll('\\', '/');
  if (/(?:^|\/)(?:\.reference|source-audit\.json|preview\.json|[^/]+\.(?:chm|hhc|hhk))(?:\/|$)/i.test(normalized)) {
    fail(`程序包混入私人资料：${relative}`);
  }
  if (/(?:^|[\/._-])(?:tests?|test-results|screenshots?|capture-phase\d*|capture-release|benchmark|performance-log|test-room|fixtures?|temp|output)(?:[-._/]|$)/i.test(normalized)) {
    fail(`程序包混入开发检验文件：${relative}`);
  }
  const isPackagedMcpSource = /^resources\/mcp\/src\/[^/]+\.mjs$/.test(normalized);
  const isRule = listBuiltInRulesets().some(r => normalized === `resources/bundled-rules/${r.id}-${r.version}.rpgrules`);
  const isBundledMapArchive = /^resources\/bundled-maps\/[^/]+\.rpgmap$/.test(normalized);
  const isBundledCompendiumPack = /^resources\/bundled-compendium\/[a-zA-Z0-9][a-zA-Z0-9._-]*\/[^/]+\.json$/.test(normalized);
  const isRuntimeData = /^resources\/app\/assets\/(?:(?:dice-shaders|rules-catalogues)-[\w-]{8}|zh-CN-[a-f0-9]{12})\.json$/.test(normalized);
  if (!isRuntimeData && !isRule && !/^(?:application\/(?:desktop\/(?:main|preload|runtime-paths)\.cjs|package\.json)|resources\/app\/(?:index\.html|assets\/[^/]+\.(?:js|css|woff2?|ico|webp|png|svg))|resources\/server\/[^/]+\.(?:mjs|json)|resources\/mcp\/(?:package\.json|index\.mjs|README\.md|src\/[^/]+\.mjs)|resources\/bundled-maps\/[^/]+\.rpgmap|resources\/bundled-compendium\/[a-zA-Z0-9][a-zA-Z0-9._-]*\/[^/]+\.json)$/.test(normalized)) fail(`白名单之外的文件：${relative}`);
  if ((!isBundledMapArchive && !isRule && /\.(?:map|rpgmap|rpgrules)$/.test(normalized))
    || (!isBundledCompendiumPack && /(?:^|\/)(?:reference|maps|素材库|tests|node_modules)(?:\/|$)|(?:runtime|lanzhou)[^/]*\.(?:svg|json)/i.test(normalized))
    || (isBundledCompendiumPack && /(?:runtime|lanzhou)[^/]*\.(?:svg|json)/i.test(normalized))
    || (!isPackagedMcpSource && /(?:^|\/)src(?:\/|$)/i.test(normalized))) fail(`程序包混入地图或制作数据：${relative}`);
}

export async function verifyDesktopStage(stageRoot = path.join(root, 'artifact', 'desktop-stage')) {
  const stage = path.resolve(stageRoot);
  const manifest = JSON.parse(await readFile(path.join(stage, 'INSTALL-MANIFEST.json'), 'utf8'));
  const development = manifest.source?.channel === 'development';
  if (manifest.format !== 1 || manifest.appId !== (development ? 'org.rpgmap.desktop.dev' : 'org.rpgmap.desktop')) fail('安装清单格式或应用 ID 错误。');
  if (!manifest.source?.commit?.match(/^[a-f0-9]{40}$/i)) fail('源提交缺失。');
  const present = (await listPayloadFiles(stage)).filter(file => file !== 'INSTALL-MANIFEST.json');
  if (JSON.stringify(present) !== JSON.stringify(Object.keys(manifest.files).sort())) fail('实际载荷与安装清单不同。');
  for (const relative of present) {
    assertDesktopPayloadPath(relative);
    const bytes = await readFile(path.join(stage, ...relative.split('/')));
    const record = manifest.files[relative];
    if (bytes.length !== record.bytes || sha256(bytes) !== record.sha256) fail(`文件校验失败：${relative}`);
    if (/\.(?:js|mjs|cjs|css|html)$/.test(relative)) {
      const source = bytes.toString('utf8');
      if (/sourceMappingURL=|reference[\\/]maps[\\/]lanzhou|lanzhouRuntimeJson|lanzhouRuntimeSvg/.test(source)) fail(`程序文件携带源码映射或内置兰州资源：${relative}`);
      if (relative === 'resources/server/server.mjs' && /\bstartStdioBridge\b/.test(source)) fail('服务端打包文件不应内联 MCP Stdio CLI 入口');
    }
  }
  const requiredFiles = [
    'application/desktop/main.cjs',
    'application/desktop/preload.cjs',
    'resources/app/index.html',
    'resources/server/server.mjs',
    'resources/server/exploration-worker.mjs',
    'resources/server/VERSION.json',
  ];
  const versionMatch = /^(\d+)\.(\d+)\.(\d+)/.exec(String(manifest.version || ''));
  const verMajor = versionMatch ? Number(versionMatch[1]) : 0;
  const verMinor = versionMatch ? Number(versionMatch[2]) : 0;
  const verPatch = versionMatch ? Number(versionMatch[3]) : 0;
  if (verMajor > 3 || (verMajor === 3 && verMinor >= 2)) {
    requiredFiles.push(
      'resources/mcp/package.json',
      'resources/mcp/index.mjs',
      'resources/mcp/src/runtime.mjs',
      'resources/mcp/src/http-handler.mjs',
      'resources/mcp/src/stdio.mjs',
    );
  }
  if (verMajor > 3 || (verMajor === 3 && verMinor >= 3)) {
    const bundledMaps = releaseMapsFor(manifest.version);
    if (present.filter(file => file.startsWith('resources/bundled-maps/')).length > bundledMaps.length) {
      fail('内置地图数量与发布清单不一致。');
    }
    for (const bundledMap of bundledMaps) {
      requiredFiles.push(`resources/bundled-maps/${bundledMap.filename}`);
    }
  }
  const rules = manifest.source.ruleArchives;
  if (rules) {
    const expected = listBuiltInRulesets();
    if (!Array.isArray(rules) || rules.length !== expected.length ||
      present.some(name => name.startsWith('resources/bundled-compendium/')) ||
      present.filter(name => name.startsWith('resources/bundled-rules/')).length !== expected.length) {
      fail('预置规则清单不符或混入旧版散装合集');
    }
    for (const { id, version } of expected) {
      const filename = id + '-' + version + '.rpgrules';
      const receipt = rules.find(r => r.id === id && r.version === version && r.filename === filename);
      const relative = 'resources/bundled-rules/' + filename;
      if (!receipt || receipt.sha256 !== manifest.files[relative]?.sha256 || receipt.size !== manifest.files[relative]?.bytes ||
        receipt.sourceCommit !== manifest.source.commit) fail('缺少匹配的预置规则 ' + id);
      const pack = inspectRulesetArchive(await readFile(path.join(stage, relative)));
      const { files, resources } = await publicRuleAssets(id);
      if (pack.manifest.id !== id || pack.manifest.version !== version || pack.fingerprint !== receipt.fingerprint ||
        pack.manifest.sourceCommit !== receipt.sourceCommit || !isDeepStrictEqual(pack.resources, resources) ||
        !isDeepStrictEqual(receipt.resources, resources) ||
        pack.files.size !== files.size + 2) fail('预置规则内容不符 ' + id);
      for (const [name, original] of files) {
        if (!pack.files.has(name) || !original.equals(pack.files.get(name))) fail('预置规则公开资料不符 ' + name);
      }
    }
  } else if (verMajor > 3 || (verMajor === 3 && (verMinor > 6 || (verMinor === 6 && verPatch >= 1)))) {
    requiredFiles.push(
      'resources/bundled-compendium/pf1e/classes.json',
      'resources/bundled-compendium/pf1e/archetypes.json',
      'resources/bundled-compendium/pf1e/spells.json',
      'resources/bundled-compendium/pf1e/actions.json',
      'resources/bundled-compendium/pf1e/items.json',
      'resources/bundled-compendium/pf1e/features.json',
      'resources/bundled-compendium/pf1e/actors.json',
      'resources/bundled-compendium/pf1e/monsters.json',
      'resources/bundled-compendium/infinite-horror/actions.json',
    );
  }
  if (verMajor >= 4) {
    requiredFiles.push('resources/server/pf1e-local.mjs', 'resources/server/PF1E-NOTICE.json');
  }
  if (verMajor >= 4 && !rules) {
    const prefix = 'resources/bundled-compendium/pf1e/';
    const reviewed = JSON.parse(await readFile(path.join(root, 'packs/pf1e/manifest.json'), 'utf8'));
    const allowed = new Set(reviewed.packs.map(p => prefix + p.file));
    if (allowed.size !== reviewed.packs.length || present.some(file => file.startsWith(prefix) && !allowed.has(file))) {
      fail('PF1e 内置资料超出发行清单或文件重复。');
    }
    for (const relative of allowed) {
      const original = await readFile(path.join(root, 'packs/pf1e', path.basename(relative)));
      if (manifest.files[relative]?.sha256 !== sha256(original)) fail('PF1e 内置资料与发行清单不符 ' + relative);
    }
  }
  for (const required of requiredFiles) {
    if (!manifest.files[required]) fail(`缺少 ${required}`);
  }
  const version = JSON.parse(await readFile(path.join(stage, 'resources', 'server', 'VERSION.json'), 'utf8'));
  if (!isDeepStrictEqual(version, manifest.source)) fail('服务端 VERSION 与安装清单源身份不一致。');
  if (version.app !== 'RPGmap' || version.version !== manifest.version
    || version.releaseTag !== `v${manifest.version}`) fail('服务端版本或标签与安装清单不一致。');
  for (const schema of ['worldSchema', 'operationSchema', 'statusSchema', 'accessSchema']) {
    if (version[schema] !== 4) fail(`${schema} 必须为 4。`);
  }
  if (version.occlusionSchema !== 1 || version.mapArchiveFormat !== 1) fail('遮挡或地图归档契约格式错误。');
  const pkg = JSON.parse(await readFile(path.join(stage, 'application', 'package.json'), 'utf8'));
  if ((pkg.name === 'rpgmap-development') !== development) fail('桌面通道与清单不匹配。');
  if (pkg.main !== 'desktop/main.cjs' || pkg.dependencies) fail('桌面 ASAR 入口错误或带入多余依赖。');
  if (pkg.version !== manifest.version) fail('桌面应用版本与安装清单不一致。');
  return { version: manifest.version, files: present.length, source: manifest.source };
}

export async function verifyDesktopInstallation(installationRoot, stageRoot = path.join(root, 'artifact', 'desktop-stage')) {
  const installation = path.resolve(installationRoot);
  const manifest = JSON.parse(await readFile(path.join(stageRoot, 'INSTALL-MANIFEST.json'), 'utf8'));
  const resources = path.join(installation, 'resources');
  const entries = (await readdir(resources)).sort();
  const expected = ['INSTALL-MANIFEST.json', 'PROGRAM-FILES.txt', 'app', 'app.asar',
    manifest.source.ruleArchives ? 'bundled-rules' : 'bundled-compendium', 'bundled-maps', 'mcp', 'server'].sort();
  if (JSON.stringify(entries) !== JSON.stringify(expected)) fail(`resources 中有意外载荷：${entries.join(', ')}`);
  const installedManifest = JSON.parse(await readFile(path.join(resources, 'INSTALL-MANIFEST.json'), 'utf8'));
  if (JSON.stringify(installedManifest) !== JSON.stringify(manifest)) fail('安装清单不匹配。');
  for (const [relative, record] of Object.entries(manifest.files)) {
    if (!relative.startsWith('resources/')) continue;
    const target = path.join(installation, ...relative.split('/'));
    const bytes = await readFile(target);
    if (bytes.length !== record.bytes || sha256(bytes) !== record.sha256) fail(`安装载荷被改变：${relative}`);
  }
  const require = createRequire(import.meta.url);
  const asar = require('@electron/asar');
  const archive = path.join(resources, 'app.asar');
  const archiveFiles = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\//, '')).filter(file => file && !asar.statFile(archive, file).files).sort();
  const expectedAsar = Object.keys(manifest.files).filter(file => file.startsWith('application/')).map(file => file.slice('application/'.length)).sort();
  if (JSON.stringify(archiveFiles) !== JSON.stringify(expectedAsar)) fail(`ASAR 内容不符合白名单：${archiveFiles.join(', ')}`);
  for (const filename of archiveFiles) {
    const bytes = asar.extractFile(archive, filename);
    const record = manifest.files[`application/${filename}`];
    if (sha256(bytes) !== record.sha256) fail(`ASAR 文件不匹配：${filename}`);
  }
  const executable = await stat(path.join(installation, manifest.source.channel === 'development' ? 'RPGmapDev.exe' : 'RPGmap.exe'));
  if (!executable.isFile()) fail('缺少桌面运行程序。');
  const programManifest = (await readFile(path.join(resources, 'PROGRAM-FILES.txt'), 'utf8')).split(/\r?\n/).filter(Boolean).map(file => file.replaceAll('\\', '/')).sort();
  const actualFiles = (await listPayloadFiles(installation)).filter(file => file !== 'Uninstall RPGmap.exe');
  if (JSON.stringify(programManifest) !== JSON.stringify(actualFiles)) fail('程序清理清单与安装载荷不匹配。');
  return { version: manifest.version, executableBytes: executable.size, applicationFiles: archiveFiles.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { selectStage, checkoutIdentity, assertCandidate } = await import('./local-acceptance.mjs');
  const { stage, installed, channel } = selectStage(root, process.argv.slice(2));
  const result = await verifyDesktopStage(stage);
  assertCandidate(result, checkoutIdentity(root), { channel });
  if (installed) result.installation = await verifyDesktopInstallation(installed, stage);
  console.log(JSON.stringify(result, null, 2));
}
