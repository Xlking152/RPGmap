import { access, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PIXELS_PER_GRID = 128;
const THEMES = ['neutral-nature', 'song-east', 'classic-fantasy'];
const LAYERS = ['L0', 'L1', 'L2', 'L3', 'L4'];
const VALID_MATERIALS = new Set(['fragile', 'wood', 'stone', 'cliff', 'ground', 'water', 'metal', 'brick']);
const VALID_PAIRING_MODES = new Set(['paired', 'material-tile', 'none']);

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function dimensions(bytes, extension) {
  if (extension === '.png') return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (extension === '.svg') {
    const source = bytes.toString('utf8');
    const viewBox = /viewBox=["']([^"']+)["']/.exec(source)?.[1].trim().split(/\s+/).map(Number);
    const width = Number(/\bwidth=["']([\d.]+)/.exec(source)?.[1]) || viewBox?.[2];
    const height = Number(/\bheight=["']([\d.]+)/.exec(source)?.[1]) || viewBox?.[3];
    return { width, height };
  }
  if (extension === '.webp') {
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const kind = bytes.toString('ascii', offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      const payload = offset + 8;
      if (kind === 'VP8X') return { width: 1 + bytes.readUIntLE(payload + 4, 3), height: 1 + bytes.readUIntLE(payload + 7, 3) };
      if (kind === 'VP8 ') return { width: bytes.readUInt16LE(payload + 6) & 0x3fff, height: bytes.readUInt16LE(payload + 8) & 0x3fff };
      if (kind === 'VP8L') {
        const bits = bytes.readUInt32LE(payload + 1);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      offset = payload + size + (size % 2);
    }
  }
  throw new Error(`不能读取素材尺寸：${extension}`);
}

async function pathExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readSidecarMeta(imageAbsolutePath) {
  const ext = path.extname(imageAbsolutePath);
  const metaPath = `${imageAbsolutePath.slice(0, -ext.length)}.meta.json`;
  if (!(await pathExists(metaPath))) return {};
  const raw = await readFile(metaPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`旁车元数据必须是 JSON 对象：${path.relative(root, metaPath)}`);
  }
  return parsed;
}

function roundGrid(px, pixelsPerGrid = PIXELS_PER_GRID) {
  return Number((px / pixelsPerGrid).toFixed(2));
}

function inferDefaultPurpose(layer, isWater) {
  if (layer === 'L0') return '完全破坏区（深炸坑/裸露基岩）';
  if (layer === 'L1') return '轻型破坏区（焦土/龟裂地表/浅坑）';
  if (layer === 'L2') return isWater ? '标准地表层（水体）' : '标准地表层';
  if (layer === 'L3') return '实体专属废墟层';
  return '完好实体层';
}

function inferDefaultMaterial(layer, baseName, isWater) {
  if (isWater || /water|river|pond|stream|lake/.test(baseName)) return 'water';
  if (layer === 'L0' || layer === 'L1' || layer === 'L2') return 'ground';
  if (/cliff|rock|boulder|cave|mountain|hill/.test(baseName)) return 'cliff';
  if (/stone|wall|ruin|pillar|statue|gate|castle/.test(baseName)) return 'stone';
  if (/tent|crate|barrel|bush|glass|fence|chair|table/.test(baseName)) return 'fragile';
  return 'wood';
}

const sharedIds = {
  '房屋/rubble-atlas.webp': 'ruins-house-atlas',
  '城墙/wall-rubble.svg': 'ruins-wall',
  '城墙/wall-rubble-severe.svg': 'ruins-wall-severe',
  '植被/vegetation-rubble.svg': 'ruins-vegetation',
  '植被/vegetation-rubble-severe.svg': 'ruins-vegetation-severe',
  '地表/ground-rubble.svg': 'ruins-ground',
  '地表/ground-rubble-severe.svg': 'ruins-ground-severe',
};

const resources = [];

async function visitLegacy(directory, scope, prefix = '') {
  if (!(await pathExists(directory))) return;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('素材索引不跟随链接');
    if (entry.isDirectory()) {
      await visitLegacy(absolute, scope, relative);
      continue;
    }
    const extension = path.extname(entry.name).toLowerCase();
    if (!['.webp', '.svg', '.png'].includes(extension)) continue;
    const bytes = await readFile(absolute);
    const size = dimensions(bytes, extension);
    if (!size.width || !size.height) throw new Error(`素材尺寸无效：${relative}`);
    const id = scope === 'shared'
      ? sharedIds[relative] || `shared-${hash(Buffer.from(relative)).slice(0, 16)}`
      : `lanzhou-${path.basename(relative, extension)}`;
    const rubble = /rubble/.test(relative);
    const category = /wall-rubble/.test(relative)
      ? 'wall'
      : /vegetation/.test(relative)
        ? 'vegetation'
        : /ground|terrain/.test(relative)
          ? 'terrain'
          : /river/.test(relative)
            ? 'water'
            : 'building';
    resources.push({
      id,
      file: path.relative(root, absolute).split(path.sep).join('/'),
      ...size,
      bytes: bytes.length,
      sha256: hash(bytes),
      theme: scope === 'lanzhou' ? 'song-east' : 'legacy',
      layer: rubble ? 'L3' : category === 'water' || category === 'terrain' ? 'L2' : 'L4',
      purpose: rubble
        ? '废墟贴图'
        : /river/.test(relative)
          ? '河流或桥梁画面'
          : /terrain/.test(relative)
            ? '地面画面'
            : '建筑或地物画面',
      source: '项目内既有素材；原始外部来源未登记',
      ruinBinding: rubble
        ? {
            category,
            severity: /severe/.test(relative) ? 'severe' : 'normal',
            ...(category === 'building' ? { style: 'tile-timber-earth-rubble', columns: 3, rows: 2 } : {}),
          }
        : category === 'building'
          ? { resourceId: 'lanzhou-rubble-atlas', style: 'tile-timber-earth-rubble' }
          : null,
    });
  }
}

async function visitThemedLayer(theme, layer, directory, prefix = '') {
  if (!(await pathExists(directory))) return;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('素材索引不跟随链接');
    if (entry.isDirectory()) {
      await visitThemedLayer(theme, layer, absolute, relative);
      continue;
    }
    const extension = path.extname(entry.name).toLowerCase();
    if (!['.webp', '.svg', '.png'].includes(extension)) continue;
    const bytes = await readFile(absolute);
    const size = dimensions(bytes, extension);
    if (!size.width || !size.height) throw new Error(`素材尺寸无效：${theme}/${layer}/${relative}`);
    if (Math.max(size.width, size.height) > 2048) {
      throw new Error(`素材长边超过 2048px 上限：${theme}/${layer}/${relative} (${size.width}x${size.height})`);
    }

    const baseName = path.basename(relative, extension);
    const meta = await readSidecarMeta(absolute);
    const pixelsPerGrid = Number.isInteger(meta.pixelsPerGrid) ? meta.pixelsPerGrid : PIXELS_PER_GRID;
    const isWater = Boolean(meta.isWater ?? (layer === 'L2' && /water|river|pond|stream|lake/i.test(baseName)));
    const material = meta.material ?? inferDefaultMaterial(layer, baseName.toLowerCase(), isWater);
    if (!VALID_MATERIALS.has(material)) {
      throw new Error(`未知材质类型 "${material}"：${theme}/${layer}/${relative}`);
    }

    const isPairedRuinFile = layer === 'L3' && baseName.endsWith('__ruin');
    const defaultPairingMode = layer === 'L4'
      ? (meta.bridgeOverWater ? 'none' : 'paired')
      : layer === 'L3'
        ? (isPairedRuinFile ? 'paired' : 'material-tile')
        : 'none';
    const pairingMode = meta.pairingMode ?? defaultPairingMode;
    if (!VALID_PAIRING_MODES.has(pairingMode)) {
      throw new Error(`未知废墟配对模式 "${pairingMode}"：${theme}/${layer}/${relative}`);
    }

    const normalizedStem = relative.slice(0, -extension.length).replace(/[^\w/-]+/g, '-').replace(/\//g, '-');
    const id = meta.id || `${theme}-${layer.toLowerCase()}-${normalizedStem}`;
    const blocksMovement = meta.blocksMovement ?? (layer === 'L4' && !meta.bridgeOverWater);
    const blocksVision = meta.blocksVision ?? (layer === 'L4' && !meta.bridgeOverWater && material !== 'fragile');
    const blockingHeightFt = meta.blockingHeightFt ?? (blocksVision ? 10 : 0);

    resources.push({
      id,
      file: path.relative(root, absolute).split(path.sep).join('/'),
      ...size,
      bytes: bytes.length,
      sha256: hash(bytes),
      theme,
      layer,
      pixelsPerGrid,
      gridSize: meta.gridSize ?? [roundGrid(size.width, pixelsPerGrid), roundGrid(size.height, pixelsPerGrid)],
      anchor: meta.anchor ?? [0.5, 0.5],
      blocksMovement,
      blocksVision,
      defaultElevationFt: meta.defaultElevationFt ?? (layer === 'L0' ? -5 : 0),
      blockingHeightFt,
      material,
      isWater,
      defaultWaterLevelFt: isWater ? (meta.defaultWaterLevelFt ?? 0) : null,
      bridgeOverWater: Boolean(meta.bridgeOverWater),
      pairingMode,
      ruinAssetId: meta.ruinAssetId ?? null,
      ruinTerrainTag: layer === 'L1' ? (meta.ruinTerrainTag ?? null)
        : layer === 'L3' || layer === 'L4' ? (meta.ruinTerrainTag ?? 'rubble') : null,
      seamlessTile: Boolean(meta.seamlessTile ?? (pairingMode === 'material-tile' || layer === 'L0' || layer === 'L1' || layer === 'L2')),
      ...(meta.outline ? { outline: meta.outline } : {}),
      ...(Array.isArray(meta.gridSpan) ? { gridSpan: meta.gridSpan } : {}),
      ...(Array.isArray(meta.seatOffsets) ? { seatOffsets: meta.seatOffsets } : {}),
      ...(meta.defaultLight && typeof meta.defaultLight === 'object' ? { defaultLight: meta.defaultLight } : {}),
      purpose: meta.purpose || meta.label || inferDefaultPurpose(layer, isWater),
      source: meta.source || 'RPGmap v3.7 公共分层素材库',
      ruinBinding: null,
    });
  }
}

async function loadTopLevelManifest() {
  const manifestPath = path.join(root, '素材库', 'manifest.json');
  if (!(await pathExists(manifestPath))) return new Map();
  const parsed = JSON.parse(await readFile(manifestPath, 'utf8'));
  const byPath = new Map();
  for (const entry of Array.isArray(parsed?.assets) ? parsed.assets : []) {
    if (!entry?.path || !entry?.id) continue;
    const norm = String(entry.path).replaceAll('\\', '/');
    byPath.set(norm, entry);
  }
  return byPath;
}

async function visitTopLevelLayer(layer, directory, manifestByPath, prefix = '') {
  if (!(await pathExists(directory))) return;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('素材索引不跟随链接');
    if (entry.isDirectory()) {
      await visitTopLevelLayer(layer, absolute, manifestByPath, relative);
      continue;
    }
    const extension = path.extname(entry.name).toLowerCase();
    if (!['.webp', '.svg', '.png'].includes(extension)) continue;
    const bytes = await readFile(absolute);
    const size = dimensions(bytes, extension);
    if (!size.width || !size.height) throw new Error(`素材尺寸无效：${layer}/${relative}`);
    if (Math.max(size.width, size.height) > 2048) {
      throw new Error(`素材长边超过 2048px 上限：${layer}/${relative} (${size.width}x${size.height})`);
    }
    const repoRel = path.relative(root, absolute).split(path.sep).join('/');
    const manifestEntry = manifestByPath.get(repoRel) || {};
    const tags = manifestEntry.tags && typeof manifestEntry.tags === 'object' ? manifestEntry.tags : {};
    const baseName = path.basename(relative, extension).toLowerCase();
    const meta = await readSidecarMeta(absolute);
    const id = meta.id || manifestEntry.id || `lib-${layer.toLowerCase()}-${baseName}`;
    const isSeamless = meta.seamlessTile !== undefined
      ? Boolean(meta.seamlessTile)
      : manifestEntry.type === 'seamless_tile';
    const isWater = Boolean(meta.isWater ?? tags.isWater ?? (layer === 'L2' && /water|river|pond|stream|lake/.test(baseName)));
    const bridgeOverWater = Boolean(meta.bridgeOverWater ?? (tags.destructReveal === 'L2-04' || /bridge/.test(baseName)));
    const isOpenDoor = tags.interactive === 'door' && tags.state === 'open';
    const isCampfire = tags.lightSource === true;
    const isClimbableHill = /hill_plateau/.test(baseName);
    const blocksVision = Boolean(meta.blocksVision ?? tags.blocksVision ?? false);
    const blocksMovement = Boolean(meta.blocksMovement ?? (
      layer === 'L4'
      && !bridgeOverWater
      && !isOpenDoor
      && !isCampfire
      && !isClimbableHill
    ));
    const material = meta.material ?? (
      VALID_MATERIALS.has(tags.material)
        ? tags.material
        : inferDefaultMaterial(layer, baseName, isWater)
    );
    const pairingMode = meta.pairingMode ?? (layer === 'L3' && isSeamless ? 'material-tile' : 'none');
    const ruinAssetId = meta.ruinAssetId !== undefined
      ? meta.ruinAssetId
      : (tags.destructReveal && tags.destructReveal !== 'L2-04' ? String(tags.destructReveal) : null);
    const theme = meta.theme ?? (id === 'L3-01' ? 'song-east' : 'neutral-nature');
    const elevVal = Number.isFinite(Number(tags.elevation)) ? Number(tags.elevation) : null;
    const defaultElevationFt = meta.defaultElevationFt ?? (elevVal !== null ? elevVal * 5 : (layer === 'L0' ? -5 : 0));

    resources.push({
      id,
      file: repoRel,
      ...size,
      bytes: bytes.length,
      sha256: hash(bytes),
      theme,
      layer,
      pixelsPerGrid: PIXELS_PER_GRID,
      gridSize: meta.gridSize ?? [roundGrid(size.width, PIXELS_PER_GRID), roundGrid(size.height, PIXELS_PER_GRID)],
      anchor: meta.anchor ?? [0.5, 0.5],
      blocksMovement,
      blocksVision,
      defaultElevationFt,
      blockingHeightFt: meta.blockingHeightFt ?? (blocksVision ? 10 : 0),
      material,
      isWater,
      defaultWaterLevelFt: isWater ? (meta.defaultWaterLevelFt ?? 0) : null,
      bridgeOverWater,
      pairingMode,
      ruinAssetId,
      ruinTerrainTag: meta.ruinTerrainTag ?? tags.terrainTag ?? (layer === 'L3' || layer === 'L4' ? 'rubble' : null),
      seamlessTile: isSeamless,
      ...(manifestEntry.type ? { assetType: manifestEntry.type } : {}),
      ...(Object.keys(tags).length ? { tags } : {}),
      ...(meta.defaultLight && typeof meta.defaultLight === 'object' ? { defaultLight: meta.defaultLight } : {}),
      purpose: meta.purpose || manifestEntry.name || inferDefaultPurpose(layer, isWater),
      source: meta.source || 'RPGmap v3.7 公共分层素材库（manifest.json）',
      ruinBinding: null,
    });
  }
}

const topLevelManifest = await loadTopLevelManifest();
await visitLegacy(path.join(root, '素材库', '废墟'), 'shared');
await visitLegacy(path.join(root, 'maps', 'lanzhou', 'assets'), 'lanzhou');

for (const theme of THEMES) {
  for (const layer of LAYERS) {
    await visitThemedLayer(theme, layer, path.join(root, '素材库', theme, layer));
  }
}
for (const layer of LAYERS) {
  await visitTopLevelLayer(layer, path.join(root, '素材库', layer), topLevelManifest);
}

// Auto-link paired L4 <-> L3 assets and validate identical dimensions.
const byId = new Map();
for (const item of resources) {
  if (byId.has(item.id)) throw new Error(`重复素材 ID：${item.id}`);
  byId.set(item.id, item);
}

for (const item of resources) {
  if (item.layer === 'L4' && item.pairingMode === 'paired' && !item.ruinAssetId) {
    const stem = item.id.replace(`${item.theme}-l4-`, '');
    const candidateId = `${item.theme}-l3-${stem}__ruin`;
    if (byId.has(candidateId)) {
      item.ruinAssetId = candidateId;
    }
  }
  if (item.layer === 'L4' && item.pairingMode === 'paired' && item.ruinAssetId) {
    const ruin = byId.get(item.ruinAssetId);
    if (!ruin) {
      throw new Error(`L4 素材 ${item.id} 引用的废墟素材不存在：${item.ruinAssetId}`);
    }
    if (ruin.width !== item.width || ruin.height !== item.height) {
      throw new Error(
        `成对素材尺寸不一致：${item.id} (${item.width}x${item.height}) !== ${ruin.id} (${ruin.width}x${ruin.height})`,
      );
    }
  }
}

resources.sort((a, b) => a.id.localeCompare(b.id));

const payload = {
  formatVersion: 2,
  pixelsPerGrid: PIXELS_PER_GRID,
  themes: THEMES,
  layers: LAYERS,
  resources,
};

await writeFile(path.join(root, '素材库', '资源索引.json'), `${JSON.stringify(payload, null, 2)}\n`);
console.log(`Indexed ${resources.length} assets (formatVersion: 2)`);
