import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMapArchive } from '../src/packages/map-archive.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULT_CRATER_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#2c241d"/><ellipse cx="64" cy="64" rx="46" ry="38" fill="#1b1511" opacity="0.82"/><ellipse cx="64" cy="64" rx="28" ry="22" fill="#0f0b08" opacity="0.88"/></svg>',
  'utf8',
);
const DEFAULT_SCORCH_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#5e5243"/><path d="M12 36L48 64L18 96M80 20L64 58L108 82" stroke="#2f251b" stroke-width="5" fill="none" opacity="0.55"/></svg>',
  'utf8',
);
const DEFAULT_RUIN_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#8b7d6b" opacity="0.9"/><rect x="14" y="18" width="32" height="22" fill="#6b5e4f"/><rect x="64" y="24" width="44" height="28" fill="#594d40"/><rect x="28" y="68" width="52" height="30" fill="#706252"/><circle cx="96" cy="92" r="14" fill="#4f4438"/></svg>',
  'utf8',
);

const MATERIAL_DEFAULTS = Object.freeze({
  fragile: { maxHp: 30, fill: '#b89f7d', stroke: '#6c563a', ruinStyle: 'timber-earth' },
  wood: { maxHp: 60, fill: '#8e6b47', stroke: '#4d3720', ruinStyle: 'timber-stump' },
  stone: { maxHp: 140, fill: '#8f938d', stroke: '#4f544e', ruinStyle: 'stone-earth' },
  cliff: { maxHp: 260, fill: '#7f786c', stroke: '#46413a', ruinStyle: 'stone-earth' },
  ground: { maxHp: 40, fill: '#c8c5b4', stroke: '#928e79', ruinStyle: 'earth' },
  water: { maxHp: 0, fill: '#578791', stroke: '#315763', ruinStyle: 'none' },
});

const STANDARD_FILTER_DEFS = [
  '    <filter id="std-shadow-low" x="-25%" y="-25%" width="160%" height="160%"><feDropShadow dx="0.14" dy="0.18" stdDeviation="0.14" flood-color="#14100a" flood-opacity="0.34"/></filter>',
  '    <filter id="std-shadow-mid" x="-30%" y="-30%" width="175%" height="175%"><feDropShadow dx="0.30" dy="0.38" stdDeviation="0.24" flood-color="#14100a" flood-opacity="0.42"/></filter>',
  '    <filter id="std-shadow-high" x="-35%" y="-35%" width="190%" height="190%"><feDropShadow dx="0.48" dy="0.62" stdDeviation="0.36" flood-color="#120e09" flood-opacity="0.48"/></filter>',
  '    <filter id="std-shadow-bridge" x="-25%" y="-25%" width="165%" height="165%"><feDropShadow dx="0.22" dy="0.32" stdDeviation="0.24" flood-color="#0b1e26" flood-opacity="0.46"/></filter>',
  '    <filter id="std-feather-l2" x="-12%" y="-12%" width="124%" height="124%"><feGaussianBlur stdDeviation="0.38"/></filter>',
  '    <filter id="std-elev-blur" x="-18%" y="-18%" width="136%" height="136%"><feGaussianBlur stdDeviation="0.50"/></filter>',
];

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function fmt(n) {
  return Number(Number(n).toFixed(3));
}

function pointsToAttr(points) {
  return points.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
}

function polygonCenter(points) {
  const sum = points.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
  return [Number((sum[0] / points.length).toFixed(3)), Number((sum[1] / points.length).toFixed(3))];
}

function polygonBox(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, width: Math.max(0.1, maxX - minX), height: Math.max(0.1, maxY - minY) };
}

function rectPolygon(x, y, width, height) {
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
}

function resolveEntityPolygon(entity) {
  if (Array.isArray(entity.polygon) && entity.polygon.length >= 3) {
    return entity.polygon.map(p => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p.x), Number(p.y)]));
  }
  if (entity.geometry?.type === 'polygon' && Array.isArray(entity.geometry.points)) {
    return entity.geometry.points.map(p => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p.x), Number(p.y)]));
  }
  const x = Number(entity.x ?? 0);
  const y = Number(entity.y ?? 0);
  const w = Number(entity.width ?? entity.w ?? 2);
  const h = Number(entity.height ?? entity.h ?? 2);
  return rectPolygon(x, y, w, h);
}

async function loadOptionalAsset(indexEntry, repoRoot, sourceDir, assetsMap, targetRelPath) {
  if (!indexEntry?.file) return null;
  const candidateA = path.resolve(repoRoot, indexEntry.file);
  const candidateB = path.resolve(sourceDir, indexEntry.file);
  const abs = existsSync(candidateA) ? candidateA : existsSync(candidateB) ? candidateB : null;
  if (!abs) return null;
  const rel = targetRelPath || `assets/${path.basename(abs)}`;
  if (!assetsMap.has(rel)) {
    assetsMap.set(rel, await readFile(abs));
  }
  return rel;
}

function isSeamlessEntry(entry) {
  return Boolean(entry && (entry.seamlessTile === true || entry.assetType === 'seamless_tile'));
}

function shadowFilterForHeight(blockingHeightMeters, bridgeOverWater = false) {
  if (bridgeOverWater) return 'url(#std-shadow-bridge)';
  const h = Number(blockingHeightMeters ?? 0);
  if (h <= 0.05) return null;
  if (h <= 1.6) return 'url(#std-shadow-low)';
  if (h <= 3.6) return 'url(#std-shadow-mid)';
  return 'url(#std-shadow-high)';
}

/**
 * Renders an image asset inside `box`/`polygon` without distorting its natural aspect ratio.
 * - Auto-rotates horizontal linear assets by 90° when placed in a vertical box (`height > width`).
 * - Segments & tiles elongated linear assets (walls, cliffs, riverbanks, bridges) with a clipPath.
 * - Never emits `preserveAspectRatio="none"`.
 */
function renderAspectSafeImage({
  clipId,
  href,
  entry,
  box,
  polygon = null,
  explicitRotation = null,
  linearTile = false,
  fillMode = 'xMidYMid meet',
  opacity = null,
  extraDefs,
  dataAttr = '',
}) {
  const natW = Number(entry?.width) || 512;
  const natH = Number(entry?.height) || 512;
  const natRatio = natW / Math.max(1, natH);
  const cx = fmt(box.x + box.width / 2);
  const cy = fmt(box.y + box.height / 2);

  const hasExplicitRot = explicitRotation !== null && explicitRotation !== undefined && Number(explicitRotation) !== 0;
  const isHorizontalAsset = natRatio > 1.2;
  const isVerticalBox = box.height > box.width * 1.15;
  const autoRotate90 = !hasExplicitRot && isHorizontalAsset && isVerticalBox;

  const rotDeg = hasExplicitRot ? Number(explicitRotation) : (autoRotate90 ? 90 : 0);
  const longLen = autoRotate90 ? box.height : box.width;
  const shortThick = autoRotate90 ? box.width : box.height;
  const naturalSegLen = Math.max(0.4, shortThick * natRatio);
  const opacityAttr = opacity !== null && opacity !== undefined ? ` opacity="${fmt(opacity)}"` : '';

  const needsTiling = linearTile && longLen > naturalSegLen * 1.25;
  const needsClip = needsTiling || Boolean(polygon && fillMode === 'xMidYMid slice');

  if (needsClip) {
    const clipShape = polygon
      ? `<polygon points="${pointsToAttr(polygon)}"/>`
      : `<rect x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}"/>`;
    extraDefs.push(`    <clipPath id="${escapeXml(clipId)}" clipPathUnits="userSpaceOnUse">${clipShape}</clipPath>`);
  }

  if (needsTiling) {
    const step = naturalSegLen * 0.96;
    const count = Math.max(2, Math.ceil((longLen + naturalSegLen * 0.04) / step));
    const totalSpan = step * (count - 1) + naturalSegLen;
    const startX = cx - totalSpan / 2;
    const topY = cy - shortThick / 2;
    const images = [];
    for (let s = 0; s < count; s += 1) {
      const sx = fmt(startX + s * step);
      images.push(
        `<image href="${escapeXml(href)}" x="${sx}" y="${fmt(topY)}" width="${fmt(naturalSegLen)}" height="${fmt(shortThick)}" preserveAspectRatio="xMidYMid slice"/>`,
      );
    }
    const inner = rotDeg
      ? `<g transform="rotate(${fmt(rotDeg)} ${cx} ${cy})">${images.join('')}</g>`
      : images.join('');
    return `<g${dataAttr} clip-path="url(#${escapeXml(clipId)})"${opacityAttr}>${inner}</g>`;
  }

  const drawW = autoRotate90 ? longLen : box.width;
  const drawH = autoRotate90 ? shortThick : box.height;
  const drawX = fmt(cx - drawW / 2);
  const drawY = fmt(cy - drawH / 2);
  const transform = rotDeg ? ` transform="rotate(${fmt(rotDeg)} ${cx} ${cy})"` : '';
  const imgTag = `<image${needsClip ? '' : dataAttr} href="${escapeXml(href)}" x="${drawX}" y="${drawY}" width="${fmt(drawW)}" height="${fmt(drawH)}"${transform} preserveAspectRatio="${escapeXml(fillMode)}"${needsClip ? '' : opacityAttr}/>`;
  if (needsClip) {
    return `<g${dataAttr} clip-path="url(#${escapeXml(clipId)})"${opacityAttr}>${imgTag}</g>`;
  }
  return imgTag;
}

/**
 * Declarative standard tactical map assembler for RPGmap v3.7.0+.
 * Reads `<sourceDir>/map-source.json` and emits `{ data, svg, assets, source }`
 * ready for `validateMapSource` and `buildMapArchive`.
 */
export async function buildStandardMapFromSource(sourceDir, options = {}) {
  const absDir = path.resolve(sourceDir);
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : ROOT;
  const sourcePath = path.join(absDir, 'map-source.json');
  const source = JSON.parse(await readFile(sourcePath, 'utf8'));

  const indexPath = path.join(repoRoot, '素材库', '资源索引.json');
  const assetIndex = options.assetIndex !== undefined
    ? options.assetIndex
    : (existsSync(indexPath) ? JSON.parse(await readFile(indexPath, 'utf8')) : null);
  const indexById = new Map(
    (Array.isArray(assetIndex?.resources) ? assetIndex.resources : [])
      .filter(entry => entry && entry.id)
      .map(entry => [String(entry.id), entry]),
  );

  const gridCols = Number(source.gridCols);
  const gridRows = Number(source.gridRows);
  const gridSizeMeters = Number(source.gridSizeMeters ?? 1.5);
  const pixelsPerGrid = Number(source.pixelsPerGrid ?? 128);
  if (!Number.isFinite(gridCols) || gridCols <= 0 || !Number.isFinite(gridRows) || gridRows <= 0) {
    throw new Error('map-source.json requires positive numeric gridCols and gridRows');
  }
  const width = Number((gridCols * gridSizeMeters).toFixed(3));
  const height = Number((gridRows * gridSizeMeters).toFixed(3));
  const tileSizeMeters = Number((gridSizeMeters * 4).toFixed(3));

  const assets = new Map();
  const patternDefs = [];
  const extraDefs = [];
  const registeredPatterns = new Map();
  let clipCounter = 0;
  const nextClipId = prefix => `${prefix}-clip-${++clipCounter}`;

  const ensureAssetById = async assetId => {
    if (!assetId) return null;
    const entry = indexById.get(String(assetId));
    if (!entry) return null;
    const rel = await loadOptionalAsset(entry, repoRoot, absDir, assets, `assets/${path.basename(entry.file)}`);
    return rel ? { entry, rel } : null;
  };

  const registerTilePattern = (patternId, href, size = tileSizeMeters) => {
    const key = `${patternId}:${href}`;
    if (registeredPatterns.has(key)) return registeredPatterns.get(key);
    patternDefs.push(
      `    <pattern id="${escapeXml(patternId)}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"><image href="${escapeXml(href)}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice"/></pattern>`,
    );
    registeredPatterns.set(key, patternId);
    return patternId;
  };

  const resolveLayerTexture = async (layerSpec, fallbackKey, defaultRelPath, fallbackBuffer) => {
    if (layerSpec && typeof layerSpec === 'object' && layerSpec.assetId) {
      const loaded = await ensureAssetById(layerSpec.assetId);
      if (loaded) return loaded.rel;
    }
    if (layerSpec && typeof layerSpec === 'object' && typeof layerSpec.file === 'string' && layerSpec.file.trim()) {
      const abs = path.resolve(absDir, layerSpec.file.trim());
      if (existsSync(abs)) {
        const rel = `assets/${path.basename(abs)}`;
        if (!assets.has(rel)) assets.set(rel, await readFile(abs));
        return rel;
      }
    }
    if (fallbackKey && fallbackBuffer) {
      if (!assets.has(defaultRelPath)) assets.set(defaultRelPath, fallbackBuffer);
      return defaultRelPath;
    }
    return null;
  };

  const l0Tex = await resolveLayerTexture(source.L0, true, 'assets/crater-l0.svg', DEFAULT_CRATER_SVG);
  const l1Tex = await resolveLayerTexture(source.L1, true, 'assets/scorch-l1.svg', DEFAULT_SCORCH_SVG);
  const l2Tex = await resolveLayerTexture(source.L2, false, null, null);
  const l3Tex = await resolveLayerTexture(source.L3, true, 'assets/ruins-default.svg', DEFAULT_RUIN_SVG);
  const l3Entry = source.L3?.assetId ? indexById.get(String(source.L3.assetId)) : null;

  const artAssets = {
    craterL0: l0Tex,
    scorchL1: l1Tex,
    ...(l2Tex ? { groundTexture: l2Tex } : {}),
    ruins: {
      default: {
        normal: l3Tex,
        severe: l1Tex,
      },
    },
  };

  if (source.L3?.assetId && l3Tex) {
    artAssets.ruins[String(source.L3.assetId)] = { normal: l3Tex, severe: l1Tex };
  }
  if (Array.isArray(source.L3?.variants)) {
    for (const variant of source.L3.variants) {
      const vid = typeof variant === 'string' ? variant : variant?.assetId;
      const loaded = await ensureAssetById(vid);
      if (loaded) artAssets.ruins[String(vid)] = { normal: loaded.rel, severe: l1Tex };
    }
  } else if (source.L3?.secondaryAssetId) {
    const loaded = await ensureAssetById(source.L3.secondaryAssetId);
    if (loaded) artAssets.ruins[String(source.L3.secondaryAssetId)] = { normal: loaded.rel, severe: l1Tex };
  }

  registerTilePattern('standard-l0-crater', artAssets.craterL0, tileSizeMeters);
  registerTilePattern('standard-l1-scorch', artAssets.scorchL1, tileSizeMeters);
  if (l2Tex) registerTilePattern('standard-l2-ground', l2Tex, tileSizeMeters);
  const defaultRuinPatternId = (!l3Entry || isSeamlessEntry(l3Entry))
    ? registerTilePattern('standard-l3-ruin', l3Tex, tileSizeMeters)
    : null;

  // Optional L2 ground patches (feathered transition edges for organic ground blending)
  const l2PatchSvgParts = [];
  const rawPatches = Array.isArray(source.L2?.patches) ? source.L2.patches : [];
  for (let p = 0; p < rawPatches.length; p += 1) {
    const patch = rawPatches[p];
    const poly = resolveEntityPolygon(patch);
    const patchId = String(patch.id || `patch-${p + 1}`);
    const loaded = await ensureAssetById(patch.assetId);
    const shouldFeather = patch.feather !== false;
    let fill = escapeXml(patch.fill || '#b9ae93');
    if (loaded) {
      if (isSeamlessEntry(loaded.entry)) {
        const patId = registerTilePattern(`standard-l2-patch-${p + 1}`, loaded.rel, tileSizeMeters);
        fill = `url(#${patId})`;
      } else {
        const box = polygonBox(poly);
        l2PatchSvgParts.push(renderAspectSafeImage({
          clipId: nextClipId(`patch-${p + 1}`),
          href: loaded.rel,
          entry: loaded.entry,
          box,
          polygon: poly,
          explicitRotation: patch.rotation,
          linearTile: false,
          fillMode: 'xMidYMid slice',
          extraDefs,
          dataAttr: ` data-l2-patch="${escapeXml(patchId)}"`,
        }));
        continue;
      }
    }
    if (shouldFeather) {
      const pts = pointsToAttr(poly);
      const maskId = nextClipId(`patch-mask-${p + 1}`);
      extraDefs.push(
        `    <mask id="${escapeXml(maskId)}" maskUnits="userSpaceOnUse"><polygon points="${pts}" fill="#ffffff" filter="url(#std-feather-l2)"/></mask>`,
      );
      l2PatchSvgParts.push(
        `<g data-l2-patch="${escapeXml(patchId)}"><polygon points="${pts}" fill="${fill}" mask="url(#${escapeXml(maskId)})"/></g>`,
      );
    } else {
      l2PatchSvgParts.push(
        `<polygon data-l2-patch="${escapeXml(patchId)}" points="${pointsToAttr(poly)}" fill="${fill}"/>`,
      );
    }
  }

  // Terrain elevation zones (soft hill shadows / recessed basin cliff-rim shading)
  const terrainElevationZones = [];
  const elevSvgParts = [];
  const rawZones = Array.isArray(source.terrainElevationZones) ? source.terrainElevationZones : [];
  for (let z = 0; z < rawZones.length; z += 1) {
    const zone = rawZones[z];
    const polygon = resolveEntityPolygon(zone);
    const elev = Number(zone.elevationMeters ?? 0);
    const zid = String(zone.id || `elev-zone-${z + 1}`);
    const pts = pointsToAttr(polygon);
    const box = polygonBox(polygon);
    terrainElevationZones.push({
      id: zid,
      ...(zone.name ? { name: String(zone.name) } : {}),
      kind: zone.kind || (elev < 0 ? 'depression' : 'hill'),
      elevationMeters: elev,
      polygon,
    });

    const loaded = await ensureAssetById(zone.assetId);
    if (loaded) {
      const clipId = nextClipId(`elev-${z + 1}`);
      const shadowXml = elev >= 0
        ? `<polygon points="${pts}" transform="translate(0.45 0.55)" fill="#1a160f" opacity="0.26" filter="url(#std-elev-blur)"/>`
        : '';
      const imgXml = renderAspectSafeImage({
        clipId,
        href: loaded.rel,
        entry: loaded.entry,
        box,
        polygon,
        explicitRotation: zone.rotation,
        linearTile: box.width / Math.max(0.1, box.height) > 2.2 || box.height / Math.max(0.1, box.width) > 2.2,
        fillMode: 'xMidYMid slice',
        opacity: 0.92,
        extraDefs,
      });
      elevSvgParts.push(`<g data-elev-zone="${escapeXml(zid)}">${shadowXml}${imgXml}</g>`);
    } else if (elev < 0) {
      const clipId = nextClipId(`basin-${z + 1}`);
      extraDefs.push(`    <clipPath id="${escapeXml(clipId)}" clipPathUnits="userSpaceOnUse"><polygon points="${pts}"/></clipPath>`);
      elevSvgParts.push(
        `<g data-elev-zone="${escapeXml(zid)}">` +
        `<polygon points="${pts}" fill="#2b2419" opacity="0.22" filter="url(#std-feather-l2)"/>` +
        `<g clip-path="url(#${escapeXml(clipId)})">` +
        `<polygon points="${pts}" fill="none" stroke="#15100a" stroke-width="1.25" stroke-opacity="0.46" filter="url(#std-elev-blur)"/>` +
        `<polygon points="${pts}" fill="none" stroke="#423729" stroke-width="0.26" stroke-opacity="0.45"/>` +
        `</g></g>`,
      );
    } else {
      elevSvgParts.push(
        `<g data-elev-zone="${escapeXml(zid)}">` +
        `<polygon points="${pts}" transform="translate(0.45 0.55)" fill="#1b1811" opacity="0.26" filter="url(#std-elev-blur)"/>` +
        `<polygon points="${pts}" fill="#d6d4bc" opacity="0.20" filter="url(#std-feather-l2)"/>` +
        `<polygon points="${pts}" fill="none" stroke="#615a46" stroke-width="0.28" stroke-opacity="0.34"/>` +
        `</g>`,
      );
    }
  }

  // Water bodies & riverbank decals
  const rawWaterBodies = Array.isArray(source.L2?.waterBodies)
    ? source.L2.waterBodies
    : (Array.isArray(source.liquidBodies) ? source.liquidBodies : []);
  const liquidBodies = [];
  const waterSvgParts = [];
  for (let w = 0; w < rawWaterBodies.length; w += 1) {
    const body = rawWaterBodies[w];
    const polygon = resolveEntityPolygon(body);
    const waterId = String(body.id || `water-${w + 1}`);
    const loaded = await ensureAssetById(body.assetId || source.L2?.waterAssetId);
    let fill = '#4f8290';
    if (loaded) {
      const patId = registerTilePattern(`standard-l2-water-${w + 1}`, loaded.rel, tileSizeMeters);
      fill = `url(#${patId})`;
      artAssets.waterTexture = loaded.rel;
    }
    liquidBodies.push({
      id: waterId,
      ...(body.name ? { name: String(body.name) } : {}),
      isWater: body.isWater !== false,
      waterLevelMeters: body.waterLevelMeters !== undefined ? Number(body.waterLevelMeters) : 0,
      polygon,
    });
    const pts = pointsToAttr(polygon);
    const waterClipId = nextClipId(`water-${w + 1}`);
    extraDefs.push(`    <clipPath id="${escapeXml(waterClipId)}" clipPathUnits="userSpaceOnUse"><polygon points="${pts}"/></clipPath>`);
    waterSvgParts.push(
      `<g data-water-id="${escapeXml(waterId)}">` +
      `<polygon points="${pts}" fill="none" stroke="#314b46" stroke-width="0.95" stroke-opacity="0.38" filter="url(#std-feather-l2)"/>` +
      `<polygon points="${pts}" fill="${fill}" opacity="0.95"/>` +
      `<g clip-path="url(#${escapeXml(waterClipId)})"><polygon points="${pts}" fill="none" stroke="#a6d2da" stroke-width="0.45" stroke-opacity="0.34" filter="url(#std-feather-l2)"/></g>` +
      `</g>`,
    );
  }

  const bankDecals = Array.isArray(source.L2?.bankDecals) ? source.L2.bankDecals : [];
  for (let b = 0; b < bankDecals.length; b += 1) {
    const decal = bankDecals[b];
    const loaded = await ensureAssetById(decal.assetId);
    if (!loaded) continue;
    const x = Number(decal.x ?? 0);
    const y = Number(decal.y ?? 0);
    const dw = Number(decal.width ?? 6);
    const dh = Number(decal.height ?? 2);
    const rot = Number(decal.rotation ?? 0);
    waterSvgParts.push(renderAspectSafeImage({
      clipId: nextClipId(`bank-${b + 1}`),
      href: loaded.rel,
      entry: loaded.entry,
      box: { x, y, width: dw, height: dh },
      explicitRotation: rot,
      linearTile: true,
      fillMode: 'xMidYMid slice',
      opacity: decal.opacity ?? 0.94,
      extraDefs,
      dataAttr: ` data-bank-decal="${escapeXml(decal.id || `bank-${b + 1}`)}"`,
    }));
  }

  // Optional non-blocking visual decorations (L2 ground scatter / L4 visual foliage & props)
  const l2DecorParts = [];
  const l4DecorParts = [];
  const rawDecorations = [
    ...(Array.isArray(source.L2?.decorations) ? source.L2.decorations.map(d => ({ ...d, layer: d.layer || 'L2' })) : []),
    ...(Array.isArray(source.decorations) ? source.decorations : []),
  ];
  for (let i = 0; i < rawDecorations.length; i += 1) {
    const decor = rawDecorations[i];
    const loaded = await ensureAssetById(decor.assetId);
    if (!loaded) continue;
    const poly = resolveEntityPolygon(decor);
    const box = polygonBox(poly);
    const isL4 = String(decor.layer || 'L2').toUpperCase() === 'L4';
    const filter = isL4 ? shadowFilterForHeight(decor.shadowHeightMeters ?? 1.2) : null;
    const rendered = renderAspectSafeImage({
      clipId: nextClipId(`decor-${i + 1}`),
      href: loaded.rel,
      entry: loaded.entry,
      box,
      explicitRotation: decor.rotation,
      linearTile: Boolean(decor.tile),
      fillMode: decor.tile ? 'xMidYMid slice' : 'xMidYMid meet',
      opacity: decor.opacity ?? (isL4 ? 0.95 : 0.86),
      extraDefs,
      dataAttr: ` data-decor-id="${escapeXml(decor.id || `decor-${i + 1}`)}"`,
    });
    const wrapped = filter ? `<g filter="${filter}">${rendered}</g>` : rendered;
    if (isL4) l4DecorParts.push(wrapped);
    else l2DecorParts.push(wrapped);
  }

  // L4 entities & attached doors
  const rawEntities = Array.isArray(source.L4) ? source.L4 : (Array.isArray(source.entities) ? source.entities : []);
  const features = [];
  const featureSvgParts = [];
  const ruinSvgParts = [];
  const labelSvgParts = [];

  for (let i = 0; i < rawEntities.length; i += 1) {
    const entity = rawEntities[i];
    const id = String(entity.id || `entity-${i + 1}`);
    const name = String(entity.name || id);
    const category = String(entity.category || 'building');
    const material = MATERIAL_DEFAULTS[entity.material]
      ? entity.material
      : (category === 'bridge' || category === 'tree' || category === 'vegetation' ? 'wood' : 'stone');
    const matDef = MATERIAL_DEFAULTS[material];
    const polygon = resolveEntityPolygon(entity);
    const center = polygonCenter(polygon);
    const box = polygonBox(polygon);
    const bridgeOverWater = entity.bridgeOverWater === true;
    const isDestructible = entity.destructible !== false && entity.capabilities?.destructible !== false;
    const blocksMovement = entity.blocksMovement !== undefined
      ? entity.blocksMovement === true
      : (category !== 'bridge' && !bridgeOverWater);
    const blocksVision = entity.blocksVision !== undefined
      ? entity.blocksVision === true
      : (blocksMovement && category !== 'water');
    const blockingHeightMeters = entity.blockingHeightMeters !== undefined
      ? Number(entity.blockingHeightMeters)
      : (blocksMovement ? 3 : 0);

    let assetLoaded = null;
    let ruinAssetId = entity.ruinAssetId ? String(entity.ruinAssetId) : undefined;
    const ruinStyle = String(entity.ruinStyle || matDef.ruinStyle);

    if (entity.assetId) {
      assetLoaded = await ensureAssetById(entity.assetId);
      if (assetLoaded?.entry?.ruinAssetId && !ruinAssetId) {
        ruinAssetId = String(assetLoaded.entry.ruinAssetId);
      }
    }
    let resolvedRuinLoaded = null;
    if (ruinAssetId) {
      resolvedRuinLoaded = await ensureAssetById(ruinAssetId);
      if (resolvedRuinLoaded) {
        artAssets.ruins[ruinAssetId] = { normal: resolvedRuinLoaded.rel, severe: artAssets.scorchL1 };
      }
    }
    if (ruinStyle && ruinStyle !== 'none' && !artAssets.ruins[ruinStyle]) {
      artAssets.ruins[ruinStyle] = {
        normal: resolvedRuinLoaded?.rel || l3Tex,
        severe: artAssets.scorchL1,
      };
    }

    const feature = {
      id,
      name,
      category,
      layer: 'L4',
      mode: category === 'wall' ? 'clip' : 'object',
      geometry: { type: 'polygon', points: polygon },
      center,
      ...(bridgeOverWater ? { bridgeOverWater: true } : {}),
      ...(entity.assetId ? { assetId: String(entity.assetId) } : {}),
      ...(ruinAssetId ? { ruinAssetId } : {}),
      ...(ruinStyle && ruinStyle !== 'none' ? { ruinStyle } : {}),
      destructible: isDestructible
        ? { enabled: true, maxHp: Number(entity.maxHp ?? matDef.maxHp), material }
        : { enabled: false },
      capabilities: {
        destructible: isDestructible,
        navigation: {
          blocks: blocksMovement,
          ...(category === 'bridge' || bridgeOverWater ? { surface: 'bridge' } : {}),
          ...(blocksMovement ? { blockingHeightMeters } : {}),
          passableWhenDestroyed: true,
        },
        ...(blocksVision ? { vision: { occluder: true, blockingHeightMeters } } : {}),
      },
    };
    features.push(feature);

    if (!bridgeOverWater && isDestructible) {
      if (resolvedRuinLoaded && !isSeamlessEntry(resolvedRuinLoaded.entry)) {
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"><image href="${escapeXml(resolvedRuinLoaded.rel)}" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" preserveAspectRatio="xMidYMid meet"/></g>`,
        );
      } else if (resolvedRuinLoaded) {
        const patId = registerTilePattern(`standard-l3-${ruinAssetId}`, resolvedRuinLoaded.rel, tileSizeMeters);
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"><polygon points="${pointsToAttr(polygon)}" fill="url(#${patId})" opacity="0.96"/></g>`,
        );
      } else if (defaultRuinPatternId) {
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"><polygon points="${pointsToAttr(polygon)}" fill="url(#${defaultRuinPatternId})" opacity="0.94"/></g>`,
        );
      } else {
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"><image href="${escapeXml(l3Tex)}" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" preserveAspectRatio="xMidYMid meet"/></g>`,
        );
      }
    }

    const shadowFilter = shadowFilterForHeight(blockingHeightMeters, bridgeOverWater);
    const filterAttr = shadowFilter ? ` filter="${shadowFilter}"` : '';

    if (assetLoaded) {
      const isLinear = category === 'wall' || category === 'bridge'
        || (category === 'obstacle' && (box.width > box.height * 1.8 || box.height > box.width * 1.8));
      const fillMode = entity.preserveAspectRatio && entity.preserveAspectRatio !== 'none'
        ? entity.preserveAspectRatio
        : (isLinear ? 'xMidYMid slice' : 'xMidYMid meet');
      const innerImg = renderAspectSafeImage({
        clipId: nextClipId(`feat-${i + 1}`),
        href: assetLoaded.rel,
        entry: assetLoaded.entry,
        box,
        polygon: isLinear ? polygon : null,
        explicitRotation: entity.rotation,
        linearTile: isLinear,
        fillMode,
        extraDefs,
      });
      featureSvgParts.push(
        `<g id="feature-${escapeXml(id)}" data-feature-id="${escapeXml(id)}" data-layer="L4"${filterAttr}>${innerImg}</g>`,
      );
    } else {
      featureSvgParts.push(
        `<g id="feature-${escapeXml(id)}" data-feature-id="${escapeXml(id)}" data-layer="L4"${filterAttr}><polygon points="${pointsToAttr(polygon)}" fill="${escapeXml(entity.fill || matDef.fill)}" stroke="${escapeXml(entity.stroke || matDef.stroke)}" stroke-width="0.18"/></g>`,
      );
    }
    if (entity.showLabel === true) {
      labelSvgParts.push(
        `<text x="${center[0]}" y="${center[1]}" text-anchor="middle" font-size="0.9" fill="#2b2620" data-label-for="${escapeXml(id)}">${escapeXml(name)}</text>`,
      );
    }

    // Inline doors attached to this L4 host entity
    for (let d = 0; d < (Array.isArray(entity.doors) ? entity.doors.length : 0); d += 1) {
      const door = entity.doors[d];
      const doorId = String(door.id || `${id}-door-${d + 1}`);
      const doorPoly = resolveEntityPolygon(door);
      const doorCenter = polygonCenter(doorPoly);
      const doorBox = polygonBox(doorPoly);
      const closedLoaded = door.assetId ? await ensureAssetById(door.assetId) : null;
      const openLoaded = door.openAssetId ? await ensureAssetById(door.openAssetId) : null;
      if (closedLoaded || openLoaded) {
        artAssets.doors = artAssets.doors || {};
        artAssets.doors[doorId] = {
          ...(closedLoaded ? { closed: closedLoaded.rel } : {}),
          ...(openLoaded ? { open: openLoaded.rel } : {}),
        };
      }
      const doorHeight = Number(door.blockingHeightMeters ?? 2.4);
      features.push({
        id: doorId,
        name: String(door.name || doorId),
        category: 'door',
        layer: 'L4',
        mode: 'object',
        geometry: { type: 'polygon', points: doorPoly },
        center: doorCenter,
        ...(door.assetId ? { assetId: String(door.assetId) } : {}),
        ruinStyle: 'timber-earth',
        destructible: { enabled: true, maxHp: Number(door.maxHp ?? 40), material: 'wood' },
        capabilities: {
          destructible: true,
          inspectable: true,
          interactive: true,
          openable: true,
          navigation: {
            blocks: true,
            blockingHeightMeters: doorHeight,
            passableWhenOpen: true,
            passableWhenDestroyed: true,
            passageTile: 'open',
          },
          vision: { occluder: true, blockingHeightMeters: doorHeight },
        },
        interaction: {
          kind: 'door',
          hostFeatureId: id,
          initialState: { open: door.open === true },
          ...(closedLoaded ? { closedAsset: closedLoaded.rel } : {}),
          ...(openLoaded ? { openAsset: openLoaded.rel } : {}),
        },
      });
      const doorFilter = shadowFilterForHeight(doorHeight);
      const doorFilterAttr = doorFilter ? ` filter="${doorFilter}"` : '';
      if (closedLoaded) {
        const doorImg = renderAspectSafeImage({
          clipId: nextClipId(`door-${i + 1}-${d + 1}`),
          href: closedLoaded.rel,
          entry: closedLoaded.entry,
          box: doorBox,
          polygon: doorPoly,
          explicitRotation: door.rotation,
          linearTile: true,
          fillMode: 'xMidYMid slice',
          extraDefs,
        });
        featureSvgParts.push(
          `<g id="feature-${escapeXml(doorId)}" data-feature-id="${escapeXml(doorId)}" data-layer="L4"${doorFilterAttr}>${doorImg}</g>`,
        );
      } else {
        featureSvgParts.push(
          `<g id="feature-${escapeXml(doorId)}" data-feature-id="${escapeXml(doorId)}" data-layer="L4"${doorFilterAttr}><polygon points="${pointsToAttr(doorPoly)}" fill="#6e4728" stroke="#362111" stroke-width="0.14"/></g>`,
        );
      }
    }
  }

  const groundFill = l2Tex ? 'url(#standard-l2-ground)' : escapeXml(source.L2?.fill || '#c9c5b0');
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <title>${escapeXml(source.name || source.id)}</title>`,
    '  <defs>',
    ...STANDARD_FILTER_DEFS,
    ...patternDefs,
    ...extraDefs,
    '  </defs>',
    `  <g id="layer-l0" data-layer="L0"><rect width="${width}" height="${height}" fill="url(#standard-l0-crater)" opacity="0.01"/></g>`,
    `  <g id="layer-l1" data-layer="L1"><rect width="${width}" height="${height}" fill="url(#standard-l1-scorch)" opacity="0.01"/></g>`,
    `  <g id="layer-l2" data-layer="L2"><rect width="${width}" height="${height}" fill="${groundFill}"/>${l2PatchSvgParts.join('')}${elevSvgParts.join('')}${waterSvgParts.join('')}${l2DecorParts.join('')}</g>`,
    `  <g id="layer-l3" data-layer="L3" opacity="0">${ruinSvgParts.join('')}</g>`,
    `  <g id="layer-l4" data-layer="L4">${l4DecorParts.join('')}${featureSvgParts.join('')}</g>`,
    `  <g id="layer-labels" data-layer="labels">${labelSvgParts.join('')}</g>`,
    '</svg>',
  ].join('\n');

  const data = {
    id: String(source.id),
    name: String(source.name || source.id),
    version: String(source.version || '1.0.0'),
    ...(source.theme ? { theme: String(source.theme) } : {}),
    width,
    height,
    metersPerUnit: 1,
    gridSizeMeters,
    pixelsPerGrid,
    initialView: Array.isArray(source.initialView) ? source.initialView.map(Number) : [0, 0, width, height],
    ...(Array.isArray(source.viewpoints) ? { viewpoints: source.viewpoints } : {}),
    ...(Array.isArray(source.spawnPoints) ? { spawnPoints: source.spawnPoints } : {}),
    layerPlan: [
      { id: 'L0', role: 'base', sourceLayers: ['L0'] },
      { id: 'L1', role: 'terrain', sourceLayers: ['L1'] },
      { id: 'L2', role: 'liquid', sourceLayers: ['L2'] },
      { id: 'L3', role: 'special', sourceLayers: ['L3'] },
      { id: 'L4', role: 'structure', sourceLayers: ['L4'] },
      { id: 'labels', role: 'labels', sourceLayers: ['labels'] },
    ],
    features,
    liquidBodies,
    ...(terrainElevationZones.length ? { terrainElevationZones } : {}),
    artAssets,
    destructionRules: {
      layers: ['L0', 'L1', 'L2', 'L3', 'L4'],
      progressive: true,
      craterDepthStepFeet: 5,
      craterDepthStepMeters: 1.524,
    },
    floodRules: {
      enabled: liquidBodies.length > 0,
      mode: 'static-bfs',
      requireElevationBelowWaterLevel: true,
      blockedByIntactWalls: true,
      ...(source.floodRules && typeof source.floodRules === 'object' ? source.floodRules : {}),
    },
  };

  return { data, svg, assets, source };
}

async function runCli() {
  const sourceDir = process.argv[2];
  const outIdx = process.argv.indexOf('--out');
  const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : null;
  if (!sourceDir || !outPath) {
    console.error('Usage: node scripts/build-standard-map.mjs <sourceDir> --out <output.rpgmap>');
    process.exit(2);
  }
  const { validateMapSource } = await import('./validate-map-source.mjs');
  const built = await buildStandardMapFromSource(sourceDir);
  const report = validateMapSource({ data: built.data, svg: built.svg, assets: built.assets });
  if (!report.ok) {
    console.error(JSON.stringify(report, null, 2));
    process.exit(1);
  }
  const bytes = buildMapArchive({ data: built.data, svg: built.svg, assets: built.assets, metadata: { author: 'RPGmap' } });
  const target = path.resolve(outPath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  console.log(`Built ${target} (${bytes.length} bytes; ${built.data.features.length} features)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
