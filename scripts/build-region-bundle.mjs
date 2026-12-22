import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegionBundleArchive, inspectRegionBundleArchive } from '../src/packages/map-archive.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function readDirectoryAssets(dir, prefix = '') {
  const map = new Map();
  if (!existsSync(dir)) return map;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      for (const [k, v] of await readDirectoryAssets(abs, rel)) map.set(k, v);
    } else if (entry.isFile()) {
      map.set(rel, await readFile(abs));
    }
  }
  return map;
}

export async function buildRegionBundleFromDir(bundleDir, { outDir = null, assetIndex = null, sourceCommit = null } = {}) {
  const resolved = path.resolve(bundleDir);
  const specPath = path.join(resolved, 'bundle.json');
  if (!existsSync(specPath)) {
    throw new Error(`Region bundle directory missing bundle.json: ${resolved}`);
  }
  const spec = JSON.parse(await readFile(specPath, 'utf8'));
  const resolvedOutDir = path.resolve(outDir || spec.outDir || path.join(ROOT, 'artifact', 'content-packages'));
  await mkdir(resolvedOutDir, { recursive: true });

  const resolvedAssetIndex = assetIndex || (existsSync(path.join(ROOT, '素材库', '资源索引.json'))
    ? JSON.parse(await readFile(path.join(ROOT, '素材库', '资源索引.json'), 'utf8'))
    : null);

  const sharedAssets = await readDirectoryAssets(path.join(resolved, 'assets'), 'assets');
  const scenes = [];
  for (const entry of spec.scenes || []) {
    const sceneDir = path.resolve(resolved, entry.sourceDir || entry.sceneKey);
    let built;
    if (existsSync(path.join(sceneDir, 'map-source.json'))) {
      const { buildStandardMapFromSource } = await import('./build-standard-map.mjs');
      built = await buildStandardMapFromSource(sceneDir, { assetIndex: resolvedAssetIndex });
    } else {
      const data = JSON.parse(await readFile(path.join(sceneDir, 'map.json'), 'utf8'));
      const svg = await readFile(path.join(sceneDir, 'map.svg'), 'utf8');
      const assets = await readDirectoryAssets(path.join(sceneDir, 'assets'), 'assets');
      built = { data, svg, assets };
    }
    scenes.push({
      sceneKey: entry.sceneKey,
      id: entry.id || built.data.id,
      name: entry.name || built.data.name || built.data.title || entry.sceneKey,
      role: entry.role,
      ...(entry.parentSceneKey ? { parentSceneKey: entry.parentSceneKey } : {}),
      data: built.data,
      svg: built.svg,
      assets: built.assets,
    });
  }

  const archive = buildRegionBundleArchive({
    id: spec.id,
    version: spec.version,
    title: spec.title || spec.id,
    scenes,
    assets: sharedAssets,
    metadata: {
      ...(sourceCommit ? { sourceCommit } : {}),
      ...(spec.author ? { author: spec.author } : {}),
      ...(spec.description ? { description: spec.description } : {}),
    },
  });
  const inspected = inspectRegionBundleArchive(archive);
  const safeName = String(spec.outputName || `${spec.title || spec.id}-${spec.version}`).replace(/[\\/:*?"<>|]/g, '-');
  const archivePath = path.join(resolvedOutDir, safeName.endsWith('.rpgmap') ? safeName : `${safeName}.rpgmap`);
  await writeFile(archivePath, archive);

  return {
    archivePath,
    archiveBytes: archive.length,
    id: inspected.manifest.id,
    version: inspected.manifest.version,
    title: inspected.manifest.title,
    fingerprint: inspected.fingerprint,
    sceneCount: inspected.manifest.scenes.length,
    assetStats: inspected.manifest.assetStats,
    scenes: inspected.manifest.scenes,
  };
}

async function runCli() {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/build-region-bundle.mjs <bundle-dir> [--out <dir>]');
    process.exit(2);
  }
  const outFlag = process.argv.indexOf('--out');
  const outDir = outFlag >= 0 ? process.argv[outFlag + 1] : null;
  const result = await buildRegionBundleFromDir(target, { outDir });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
