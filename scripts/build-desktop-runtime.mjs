import { buildRulesetPackage } from './build-ruleset.mjs';
import { desktopRecipes } from './map-studio/desktop-recipes.mjs';
import { collectEditorMaterials } from '../deployment/local-server/map-materials.mjs';
import { ruleBoundary } from './rule-boundary.mjs';
import { developmentRules } from '../src/ruleset/source-defaults.js';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { verifyCityClient } from './verify-city-client.mjs';
import { releaseMapFor, releaseMapsFor } from './release-map.mjs';
import { resolveLanzhouExportPreset, verifyLanzhouExportReceipt } from './map-export-presets.mjs';
import { inspectMapArchive, inspectRegionBundleArchive } from '../src/packages/map-archive.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const execFileAsync = promisify(execFile);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function listPayloadFiles(directory, prefix = '') {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`发布载荷不能包含符号链接：${relative}`);
    if (entry.isDirectory()) result.push(...await listPayloadFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result.sort();
}

export async function buildDesktopRuntime({ stageRoot = path.join(root, 'artifact', 'desktop-stage'), buildClient = true, development = false, logLevel } = {}) {
  const head = (await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
  const configuredCommit = process.env.RPGMAP_SOURCE_COMMIT || process.env.GITHUB_SHA;
  if (configuredCommit && configuredCommit.toLowerCase() !== head.toLowerCase()) throw new Error('构建源提交与实际检出的 HEAD 不一致。');
  const stage = path.resolve(stageRoot);
  const permittedRoot = path.join(root, 'artifact');
  if (stage === permittedRoot || !stage.startsWith(`${permittedRoot}${path.sep}`)) throw new Error('桌面暂存目录必须位于仓库 artifact 的子目录。');
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  await rm(stage, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  await mkdir(path.join(stage, 'resources', 'server'), { recursive: true });
  await writeFile(path.join(stage, 'resources', 'server', 'editor-materials.json'),
    JSON.stringify(await collectEditorMaterials(root)), 'utf8');
  await mkdir(path.join(stage, 'application', 'desktop'), { recursive: true });
  const appDir = path.join(stage, 'resources', 'app');
  // A standalone desktop build needs only one web client. CI can still reuse
  // the exact dist it already measured with --skip-client-build.
  if (buildClient) await viteBuild({ logLevel, build: { outDir: appDir } });
  else await cp(path.join(root, 'dist'), appDir, { recursive: true });
  await verifyCityClient(appDir);
  await rm(path.join(appDir, '.vite'), { recursive: true, force: true });
  const bundledDir = path.join(stage, 'resources', 'bundled-rules');
  await mkdir(bundledDir, { recursive:true });
  const distribution = [];
  for (const ruleset of developmentRules) {
    const { bytes, receipt } = await buildRulesetPackage(ruleset, head);
    await writeFile(path.join(bundledDir, receipt.filename), bytes, { flag:'wx' });
    distribution.push(receipt);
  }
  const entries = [
    ['deployment/local-server/server.mjs', 'server.mjs'],
    ['deployment/local-server/exploration-worker.mjs', 'exploration-worker.mjs'],
    ['scripts/pf1e-local.mjs', 'pf1e-local.mjs'],
  ];
  for (const [source, destination] of entries) {
    await viteBuild({
      configFile: false, plugins:[ruleBoundary({ distribution })],
      logLevel: 'warn',
      ssr: { noExternal: true },
      build: {
        ssr: true,
        target: 'es2022', outDir: path.join(stage, 'resources', 'server'), emptyOutDir: false,
        minify: false, sourcemap: false,
        rollupOptions: { external: id => id.startsWith('node:') || id === 'electron', output: { entryFileNames: destination, chunkFileNames: 'shared-[hash].mjs' } },
        lib: { entry: path.join(root, source), formats: ['es'], fileName: () => destination },
      },
    });
  }
  await mkdir(path.join(stage, 'resources', 'mcp', 'src'), { recursive: true });
  // The standalone runtime receives its rules from the selected world.
  for (const mcpItem of ['package.json', 'index.mjs', 'README.md', 'src/http-handler.mjs', 'src/tool-profiles.mjs', 'src/stdio.mjs']) {
    await cp(path.join(root, 'mcp', mcpItem), path.join(stage, 'resources', 'mcp', mcpItem));
  }
  await viteBuild({
    configFile: false, plugins:[ruleBoundary()],
    logLevel: 'warn',
    ssr: { noExternal: true },
    build: {
      ssr: true,
      target: 'es2022', outDir: path.join(stage, 'resources', 'mcp', 'src'), emptyOutDir: false,
      minify: false, sourcemap: false,
      rollupOptions: { external: id => id.startsWith('node:'), output: { entryFileNames: 'runtime.mjs' } },
      lib: { entry: path.join(root, 'mcp', 'src', 'runtime.mjs'), formats: ['es'], fileName: () => 'runtime.mjs' },
    },
  });
  const bundledMaps = releaseMapsFor(pkg.version);
  const primaryBundledMap = releaseMapFor(pkg.version);
  const bundledMapsDir = path.join(stage, 'resources', 'bundled-maps');
  await mkdir(bundledMapsDir, { recursive: true });
  const exportTemp = await mkdtemp(path.join(tmpdir(), 'rpgmap-bundled-map-'));
  try {
    const exportArgs = [
      path.join(root, 'scripts', 'export-map-packages.mjs'),
      '--out', exportTemp,
      '--map-version', primaryBundledMap.version,
      ...(bundledMaps.length > 1 ? ['--all-bundled','--app-version',pkg.version] : []),
    ];
    await execFileAsync(process.execPath, exportArgs, { cwd: root, windowsHide: true });
    for (const entry of bundledMaps) {
      const exportedBytes = await readFile(path.join(exportTemp, entry.localized));
      const inspected = entry.kind === 'region-bundle' ? inspectRegionBundleArchive(exportedBytes) : inspectMapArchive(exportedBytes);
      if (entry.id === 'northern-song-lanzhou-1104') {
        const preset = resolveLanzhouExportPreset(entry.version);
        verifyLanzhouExportReceipt(inspected, preset);
      } else if (inspected.manifest.id !== entry.id || inspected.manifest.version !== entry.version || inspected.fingerprint !== entry.fingerprint) {
        throw new Error(`内置地图 ${entry.id}@${entry.version} 身份或内容指纹不匹配。`);
      }
      if (inspected.manifest.sourceCommit !== head.toLowerCase()) throw new Error(`内置地图 ${entry.id} 源提交与实际检出的 HEAD 不一致。`);
      await writeFile(path.join(bundledMapsDir, entry.filename), exportedBytes);
    }
  } finally {
    await rm(exportTemp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
  await cp(path.join(root, 'deployment/local-server/runtime-discovery.mjs'), path.join(stage, 'resources/server/runtime-discovery.mjs'));
  await cp(path.join(root,'desktop','PF1E-NOTICE.json'),path.join(stage,'resources','server','PF1E-NOTICE.json'));
  for (const filename of ['main.cjs', 'preload.cjs', 'runtime-paths.cjs']) {
    await cp(path.join(root, 'desktop', filename), path.join(stage, 'application', 'desktop', filename));
  }
  await writeFile(path.join(stage,'resources','server','scene-recipes.json'),JSON.stringify(await desktopRecipes(bundledMapsDir)));
  const commit = head;
  if (!/^[a-f0-9]{40}$/i.test(commit)) throw new Error('发布清单需要完整的源提交。');
  const status = (await execFileAsync('git', ['status', '--porcelain'], { cwd: root })).stdout;
  const version = {
    app: 'RPGmap', version: pkg.version, releaseTag: `v${pkg.version}`, commit: commit.toLowerCase(),
    sourceDirty: Boolean(status.trim()), sourceStatusHash: sha256(Buffer.from(status)),
    worldSchema: 4, operationSchema: 4, statusSchema: 4, accessSchema: 4, occlusionSchema: 1,
    mapArchiveFormat: 1, bundledMaps, ruleArchives:distribution, serverMode: 'multiplayer', platform: 'windows-x64',
    retiredMaps: [...new Set(['4.4.0','4.4.1'].flatMap(v=>releaseMapsFor(v).map(m=>m.fingerprint)))],
    launcherMode: 'electron-v3', storageMode: 'per-user-world-catalog', defaultPort: development ? 0 : 30000,
    ...(development && { channel: 'development' }),
    node: process.version, electron: pkg.devDependencies.electron, electronBuilder: pkg.devDependencies['electron-builder'],
  };
  return writeDesktopIdentity(stage, version);
}

// A hosted coexistence check can derive a development installation from an
// isolated copy without recompiling the client, server, rule books or maps.
export async function writeDesktopIdentity(stage, version) {
  const development = version.channel === 'development';
  await writeFile(path.join(stage, 'application', 'package.json'), `${JSON.stringify({
    name: development ? 'rpgmap-development' : 'rpgmap-desktop', version: version.version, private: true,
    description: 'RPGmap desktop launcher', author: 'RPGmap', main: 'desktop/main.cjs',
  }, null, 2)}\n`);
  await writeFile(path.join(stage, 'resources', 'server', 'VERSION.json'), `${JSON.stringify(version, null, 2)}\n`);
  const files = {};
  for (const relative of await listPayloadFiles(stage)) {
    if (relative === 'INSTALL-MANIFEST.json') continue;
    const bytes = await readFile(path.join(stage, ...relative.split('/')));
    files[relative] = { bytes: bytes.length, sha256: sha256(bytes) };
  }
  await writeFile(path.join(stage, 'INSTALL-MANIFEST.json'), `${JSON.stringify({
    format: 1, appId: development ? 'org.rpgmap.desktop.dev' : 'org.rpgmap.desktop', version: version.version, source: version,
    userData: development ? '%LOCALAPPDATA%\\RPGmapDev\\UserData' : '%LOCALAPPDATA%\\RPGmap\\UserData', files,
  }, null, 2)}\n`);
  return { stageRoot: stage, version, files };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildDesktopRuntime({ buildClient: !process.argv.includes('--skip-client-build') });
  console.log(JSON.stringify({ stageRoot: result.stageRoot, version: result.version.version, fileCount: Object.keys(result.files).length }, null, 2));
}
