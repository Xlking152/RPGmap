import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMapArchive, inspectMapArchive, mapFileHash } from '../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { createLanzhouSvg } from '../maps/lanzhou/package.js';
import { createCityArt } from '../maps/lanzhou/city-art.js';
import { withQuarterArt } from '../maps/lanzhou/quarter-art.js';
import { cityViewpoints } from '../maps/lanzhou/viewpoints.js';
import { resolveLanzhouExportPreset, verifyLanzhouExportReceipt } from './map-export-presets.mjs';
import { STANDARD_BUNDLED_MAPS, V440_BUNDLED_MAPS, ORIGINAL_V4_MAPS, LANZHOU_REGION, releaseMapsFor } from './release-map.mjs';
import { buildStandardMapFromSource, checkEditorArchive } from './build-standard-map.mjs';
import { validateMapSource } from './validate-map-source.mjs';
import { existsSync } from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = process.argv.indexOf('--out');
if (option >= 0 && !process.argv[option + 1]) throw new Error('--out requires a directory');
const output = path.resolve(option >= 0 ? process.argv[option + 1] : path.join(root, 'artifact', 'content-packages'));
const versionOption = process.argv.indexOf('--map-version');
const requestedVersion = versionOption >= 0 ? process.argv[versionOption + 1] : null;
const region = requestedVersion === LANZHOU_REGION.version || (!requestedVersion && process.argv.includes('--all-bundled'));
const preset = region ? null : resolveLanzhouExportPreset(requestedVersion ?? undefined);
let sourceCommit = 'uncommitted';
try { sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch {}

async function buildLegacyCity() {
  // Published content is immutable. New art requires an explicit export version.
  const source = path.join(root, 'maps', 'lanzhou');
  const artAssets = {};
  const assetsSource = await readFile(path.join(source, 'assets.js'), 'utf8');
  const imported = new Map([...assetsSource.matchAll(/import\s+(\w+)\s+from\s+'\.\/(assets\/[^']+)'/g)].map(match => [match[1], match[2]]));
  for (const [variable, resource] of imported) {
    if (/^(chenghuangTemple|cityGatehouse|cityWallTower|courtyardGround|jinchengGatehouse|loessTerrain|marketOfficeHall|marketStorehouse|streetPaving|treeCanopy|yamenHall|yellowRiverPontoon|yellowRiver)Url$/.test(variable)) artAssets[variable] = resource;
  }
  artAssets.buildingSprites = {};
  const spriteSource = assetsSource.match(/buildingSprites:\s*\{([\s\S]*?)\n\s*\}/)?.[1];
  if (!spriteSource) throw new Error('Cannot identify Lanzhou building sprite declaration');
  for (const match of spriteSource.matchAll(/(\w+):\s*\[([^\]]+)\]/g)) {
    artAssets.buildingSprites[match[1]] = match[2].split(',').map(value => {
      const resource = imported.get(value.trim());
      if (!resource) throw new Error(`Unresolved asset import: ${value}`);
      return resource;
    });
  }
  artAssets.rubbleAtlas = { url: imported.get('rubbleAtlasUrl'), width: 1536, height: 1024, columns: 3, rows: 2 };
  const sharedL3RuinFiles = [
    ['assets/l3_01_song_brick_tile_rubble.webp', 'l3_01_song_brick_tile_rubble.webp'],
    ['assets/l3_03_fallen_timber_charred_woods.webp', 'l3_03_fallen_timber_charred_woods.webp'],
  ];
  const sharedL3RuinSet = new Set(sharedL3RuinFiles.map(([target]) => target));
  const songBrickRuin = { normal: 'assets/l3_01_song_brick_tile_rubble.webp', severe: 'assets/l3_01_song_brick_tile_rubble.webp' };
  const fallenTimberRuin = { normal: 'assets/l3_03_fallen_timber_charred_woods.webp', severe: 'assets/l3_03_fallen_timber_charred_woods.webp' };
  artAssets.ruins = {
    default: songBrickRuin,
    building: songBrickRuin,
    wall: songBrickRuin,
    'raised-timber-earth': songBrickRuin,
    'tile-timber-earth': songBrickRuin,
    'tile-timber-earth-rubble': songBrickRuin,
    'timber-earth': songBrickRuin,
    'timber-earth-debris': songBrickRuin,
    'timber-thatch': songBrickRuin,
    'timber-thatch-earth': songBrickRuin,
    'rammed-earth': songBrickRuin,
    'rammed-earth-timber': songBrickRuin,
    'stone-earth': songBrickRuin,
    'stone-earth-timber': songBrickRuin,
    vegetation: fallenTimberRuin,
    'felled-tree': fallenTimberRuin,
    'tree-stump': fallenTimberRuin,
    'timber-stump': fallenTimberRuin,
  };
  const data = JSON.parse(await readFile(path.join(source, 'runtime.json'), 'utf8'));
  // Source map provenance is part of the content fingerprint, even after promotion.
  const sourceMapVersion = preset.sourceMapVersion ?? (preset.published ? null : data.version);
  data.version = preset.version;
  data.artAssets = artAssets;
  data.initialView = [3080, 1545, 3660, 1875];
  data.features.find(feature => feature.id === 'gate-north').name = '北门（推定）';
  const cityArt = withQuarterArt(createCityArt());
  data.viewpoints = cityViewpoints;
  const template = createLanzhouSvg({ ...artAssets, cityArt });
  const svg = template.replace(/__RPGMAP_ASSET_([A-Za-z0-9.]+)__/g, (_token, key) => {
    const resource = key.split('.').reduce((value, part) => value?.[part], artAssets);
    if (typeof resource !== 'string') throw new Error(`Missing runtime SVG asset ${key}`);
    return resource;
  });
  const resources = new Set();
  function collect(value) {
    if (typeof value === 'string') resources.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  }
  collect(artAssets);
  const localResources = [...resources].filter(resource => !sharedL3RuinSet.has(resource));
  const assets = new Map(await Promise.all(localResources.map(async resource => [resource, await readFile(path.join(source, ...resource.split('/')))])));
  for (const [target, filename] of sharedL3RuinFiles) {
    assets.set(target, await readFile(path.join(root, '素材库', 'L3', filename)));
  }
  // Include only static surface textures referenced by city-art.js (zero dynamic resident sprites).
  const staticStreetTextures = [1, 2, 4, 5].map(i => `assets/street/texture-0${i}.webp`);
  for (const resource of [...staticStreetTextures, ...cityArt.resources]) {
    assets.set(resource, await readFile(path.join(source, 'art', ...resource.split('/').slice(1))));
  }
  assets.set('preview.webp', await readFile(path.join(source, 'art', 'cover-115.webp')));
  assets.set('README.md', Buffer.from(`北宋兰州城：${data.version} 地图内容。请在 RPGmap 启动器的地图管理页导入此文件；导入不会更改既有场景。\n`));

  return { data, svg, assets, sourceMapVersion };
}
const legacy = region ? null : await buildLegacyCity();

const indexPath = path.join(root, '素材库', '资源索引.json');
const assetIndex = existsSync(indexPath) ? JSON.parse(await readFile(indexPath, 'utf8')) : null;
const includeAllBundled = process.argv.includes('--all-bundled');
const extraBundledPackages = [];
if (includeAllBundled) {
  // Some regression fixtures exercise an older, immutable map catalogue.
  const versionAt = process.argv.indexOf('--app-version');
  const catalogue = versionAt < 0 ? STANDARD_BUNDLED_MAPS : releaseMapsFor(process.argv[versionAt + 1])
    .slice(1).map(item => {
      const match = [...ORIGINAL_V4_MAPS, ...V440_BUNDLED_MAPS, ...STANDARD_BUNDLED_MAPS].find(m => m.fingerprint === item.fingerprint);
      if (!match) throw new Error('Missing historical source for ' + item.filename);
      return match;
    });
  for (const spec of catalogue) {
    const built = await buildStandardMapFromSource(path.join(root, ...spec.sourceDir.split('/')), { repoRoot: root, assetIndex });
    extraBundledPackages.push({
      filename: spec.localized,
      data: built.data,
      svg: built.svg,
      assets: built.assets,
      metadata: built.metadata,
      fromEditor: !!built.source.editorProject,
      expectedFingerprint: spec.fingerprint,
      expectedId: spec.id,
      expectedVersion: spec.version,
    });
  }
}

const packages = [
  ...(legacy ? [{ filename: `北宋兰州城-${legacy.data.version}.rpgmap`, ...legacy }] : []),
  ...extraBundledPackages,
  ...(process.argv.includes('--fixtures') ? [
    { filename: 'fixtures/最小测试地图-1.2.0.rpgmap', data: createMinimalReferencePackage(), assets: new Map() },
  ] : []),
];
const receipts = [];
const prepared = packages.map(candidate => {
  const isLanzhou = candidate.data.id === legacy?.data.id;
  const candidateSvg = candidate.svg || candidate.data.createSvg?.() || candidate.data.svg || '';
  const validation = validateMapSource({
    data: candidate.data,
    svg: candidateSvg,
    assets: candidate.assets,
    assetIndex,
    options: { allowSvgRuinFallback: !isLanzhou && !candidate.expectedFingerprint },
  });
  if (!validation.ok) {
    throw new Error(`Map validation failed for ${candidate.data.id}@${candidate.data.version}: ${JSON.stringify(validation.errors)}`);
  }
  const metadata = { ...candidate.metadata, author: 'RPGmap', sourceCommit, ...(isLanzhou && legacy.sourceMapVersion ? { sourceMapVersion: legacy.sourceMapVersion } : {}) };
  const bytes = buildMapArchive({ ...candidate, metadata });
  const inspected = inspectMapArchive(bytes);
  if (isLanzhou) verifyLanzhouExportReceipt(inspected, preset);
  if (candidate.expectedFingerprint) {
    if (inspected.manifest.id !== candidate.expectedId || inspected.manifest.version !== candidate.expectedVersion) {
      throw Object.assign(new Error(`Bundled map identity mismatch for ${candidate.expectedId}@${candidate.expectedVersion}`), { code: 'map_export_identity_mismatch' });
    }
    if (inspected.fingerprint !== candidate.expectedFingerprint) {
      throw Object.assign(new Error(`Bundled map ${candidate.expectedId}@${candidate.expectedVersion} fingerprint mismatch: got ${inspected.fingerprint}, expected ${candidate.expectedFingerprint}`), { code: 'map_release_fingerprint_mismatch' });
    }
  }
  return { candidate, bytes, inspected };
});
for (const {candidate,bytes} of prepared) {
  if (candidate.fromEditor) await checkEditorArchive(bytes,candidate.metadata?.composition);
}
await mkdir(output, { recursive: true });
for (const { candidate, bytes, inspected } of prepared) {
  const target = path.join(output, ...candidate.filename.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  const receipt = { filename: candidate.filename, id: inspected.manifest.id, version: inspected.manifest.version,
    fingerprint: inspected.fingerprint, sha256: mapFileHash(bytes), size: bytes.length, sourceCommit };
  receipts.push(receipt);
  console.log(`Exported ${candidate.filename} (${bytes.length} bytes; ${inspected.data.features.length} features)`);
}
if (region) {
  const { buildRegionBundleFromDir } = await import('./build-region-bundle.mjs');
  const regionResult = await buildRegionBundleFromDir(path.join(root, 'maps', 'lanzhou-region'), { outDir: output, assetIndex, sourceCommit });
  if (regionResult.id !== LANZHOU_REGION.id || regionResult.version !== LANZHOU_REGION.version ||
      regionResult.fingerprint !== LANZHOU_REGION.fingerprint) throw new Error('兰州区域包身份或内容指纹不匹配');
  const regionBytes = await readFile(regionResult.archivePath);
  const regionFilename = path.basename(regionResult.archivePath);
  receipts.push({
    filename: regionFilename,
    id: regionResult.id,
    version: regionResult.version,
    fingerprint: regionResult.fingerprint,
    sha256: mapFileHash(regionBytes),
    size: regionBytes.length,
    sourceCommit,
    kind: 'region-bundle',
    sceneCount: regionResult.sceneCount,
    assetStats: regionResult.assetStats,
  });
  console.log(`Exported ${regionFilename} (${regionBytes.length} bytes; ${regionResult.sceneCount} scenes, region bundle)`);
}
await writeFile(path.join(output, '地图打包记录.json'), JSON.stringify({ formatVersion: 1, packages: receipts }, null, 2));
