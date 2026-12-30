import { checkPolygon } from './polygon-validation.js';
import { applySurfaceLayers, surfaceLayerPlan, surfaceDestructionRules, treeTrunk } from './surface-layers.js';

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
  brick: { maxHp: 100, fill: '#a86d5f', stroke: '#774438', ruinStyle: 'stone-earth' },
  metal: { maxHp: 210, fill: '#717d91', stroke: '#404a58', ruinStyle: 'stone-earth' },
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

function isSeamlessEntry(entry) {
  return Boolean(entry && (entry.seamlessTile === true || entry.assetType === 'seamless_tile'));
}

// Only the artwork gets a broken edge. The hit polygon and all movement
// geometry keep their exact authored shape. No SVG blur or runtime sampling.
function ruinSurfacePatch(polygon, tileId, blend) {
  const fill = `url(#${tileId})`;
  if (!blend) return `<polygon points="${pointsToAttr(polygon)}" fill="${fill}"/>`;
  const outline = [];
  let seed = 9381;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) - .5;
  for (let i = 0; i < polygon.length; i++) {
    const [x, y] = polygon[i], [u, v] = polygon[(i + 1) % polygon.length];
    const dx = u - x, dy = v - y, length = Math.hypot(dx, dy);
    const steps = Math.min(160, Math.ceil(length / Math.max(.12, blend * .52)));
    outline.push([x, y]);
    for (let j = 1; j < steps; j++) {
      const t = (j + random() * .6) / steps, d = random() * blend / length;
      outline.push([x + dx * t - dy * d, y + dy * t + dx * d]);
    }
  }
  const attrs = `points="${pointsToAttr(outline)}" stroke="${fill}" stroke-linejoin="round"`;
  return `<polygon ${attrs} fill="none" stroke-width="${fmt(blend * 1.8)}" stroke-opacity=".24"/>`
    + `<polygon ${attrs} fill="${fill}" stroke-width="${fmt(blend * .8)}" stroke-opacity=".42"/>`;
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

// The optional CLI adapter resolves indexed assets, local images and baked
// surfaces. Building an editor project has no access to filesystem paths.
export async function assembleStandardMap(source, options = {}) {
  const { files } = options;
  // Existing archives declare L3 as a rubble texture. Preserve their byte
  // layout on export, while accepting the six-layer format for new boards.
  const sixLayers = source.surfaceLayerVersion === 2 || source.L5 !== undefined
    || source.L3?.waterBodies !== undefined || source.L3?.liquidBodies !== undefined
    || (source.surfaceLayerVersion !== 1 && source.L3 === undefined && source.L2?.waterBodies === undefined);
  if (source.L5 !== undefined && !Array.isArray(source.L5)) throw new TypeError('L5 must be an array');
  const rubble = sixLayers ? source.L1 : source.L3;
  const difficultTerrainZones = [];
  for (const zone of [...(source.difficultTerrainZones || []), ...(source.L2?.difficultTerrainZones || [])]) {
    difficultTerrainZones.push({ id: zone.id || 'difficult-' + (difficultTerrainZones.length + 1),
      ...(zone.floorId ? { floorId: zone.floorId } : {}), polygon: resolveEntityPolygon(zone) });
  }

  const assetIndex = options.assetIndex;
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
  const patternDefs = new Map();
  const extraDefs = [];
  const painting = options.painting?.({ assets, extraDefs, width, height });
  const ruinPatches = [];
  let clipCounter = 0;
  const nextClipId = prefix => `${prefix}-clip-${++clipCounter}`;

  const ensureAssetById = async assetId => {
    if (!assetId) return null;
    const entry = indexById.get(String(assetId));
    if (!entry) return null;
    const rel = await files?.load(entry.file, assets, 'indexed');
    return rel ? { entry, rel } : null;
  };

  const registerTilePattern = (patternId, href, size = tileSizeMeters) => {
    patternDefs.set(patternId,
      `    <pattern id="${escapeXml(patternId)}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"><image href="${escapeXml(href)}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice"/></pattern>`,
    );
    return patternId;
  };

  const resolveLayerTexture = async (layerSpec, fallbackKey, defaultRelPath, fallbackBuffer) => {
    if (layerSpec && typeof layerSpec === 'object' && layerSpec.assetId) {
      const loaded = await ensureAssetById(layerSpec.assetId);
      if (loaded) return loaded.rel;
    }
    if (typeof layerSpec?.file === 'string' && layerSpec.file.trim()) {
      const rel = await files?.load(layerSpec.file.trim(), assets, 'layer');
      if (rel) return rel;
    }
    if (fallbackKey && fallbackBuffer) {
      if (!assets.has(defaultRelPath)) assets.set(defaultRelPath, fallbackBuffer);
      return defaultRelPath;
    }
    return null;
  };

  const resolveLocalImageFile = async (relOrName, label) => {
    if (!files || typeof relOrName !== 'string' || !relOrName.trim()) return null;
    const raw = relOrName.trim();
    if (/^(?:https?:|javascript:|vbscript:|file:|data:)/i.test(raw)) {
      throw new Error(`External URL is not allowed for ${label}: ${raw}`);
    }
    return files.load(raw, assets, 'image');
  };

  // Optional painted-base image mode (Painted Base + Procedural Destruction)
  const paintedBaseRel = await resolveLocalImageFile(source.baseImage, 'baseImage');

  // Optional multi-floor definitions (L4-1 / L4-2 / L4-roof)
  const floors = [];
  const floorBaseImageMap = new Map();
  const rawFloors = Array.isArray(source.floors) ? source.floors : [];
  for (let fi = 0; fi < rawFloors.length; fi += 1) {
    const rawFloor = rawFloors[fi];
    const fid = String(rawFloor?.id || `L4-${fi + 1}`).trim();
    const fname = String(rawFloor?.name || rawFloor?.label || fid).trim();
    const flabel = String(rawFloor?.label || rawFloor?.name || fid).trim();
    const rawKind = String(rawFloor?.kind || '').trim().toLowerCase();
    const isRoof = rawFloor?.isRoof === true || rawKind === 'roof' || (!rawKind && (/roof/i.test(fid) || fname.includes('屋顶')));
    const kind = isRoof ? 'roof' : (rawKind === 'basement' ? 'basement' : 'floor');
    const floorIndex = Number.isInteger(rawFloor?.floorIndex) ? rawFloor.floorIndex : fi;
    const rawBaseImg = typeof rawFloor?.baseImage === 'string'
      ? rawFloor.baseImage
      : rawFloor?.baseImage?.assetRef;
    const floorImgRel = await resolveLocalImageFile(rawBaseImg, `floors[${fi}].baseImage`);
    if (floorImgRel) floorBaseImageMap.set(fid, floorImgRel);
    const cutoutPolygon = rawFloor?.cutoutPolygon || rawFloor?.baseImage?.cutoutPolygon
      ? resolveEntityPolygon({ polygon: rawFloor.cutoutPolygon || rawFloor.baseImage.cutoutPolygon })
      : undefined;
    const roofAutoHideZones = Array.isArray(rawFloor?.roofAutoHideZones)
      ? rawFloor.roofAutoHideZones.map((z, zi) => {
          if (Array.isArray(z)) return resolveEntityPolygon({ polygon: z });
          return {
            id: String(z?.id || `${fid}-zone-${zi + 1}`),
            polygon: resolveEntityPolygon(z),
            ...(z?.revealsFloorId ? { revealsFloorId: String(z.revealsFloorId) } : {}),
          };
        })
      : undefined;
    const zRange = Array.isArray(rawFloor?.zRange) && rawFloor.zRange.length === 2
      ? [Number(rawFloor.zRange[0]), Number(rawFloor.zRange[1])]
      : undefined;
    const floorSurfaceAsset = rawFloor?.surfaceAssetId ? await ensureAssetById(rawFloor.surfaceAssetId) : null;
    floors.push({
      id: fid,
      name: fname,
      label: flabel,
      kind,
      isRoof,
      floorIndex,
      baseElevationMeters: Number(rawFloor?.baseElevationMeters ?? 0),
      defaultVisible: rawFloor?.defaultVisible !== false,
      ...(rawFloor?.isExteriorShared === true ? { isExteriorShared: true } : {}),
      ...(zRange ? { zRange } : {}),
      ...(floorImgRel ? { baseImage: floorImgRel } : {}),
      ...(floorSurfaceAsset ? { surfaceHref: floorSurfaceAsset.rel } : {}),
      ...(cutoutPolygon ? { cutoutPolygon } : {}),
      ...(rawFloor?.floorSlab ? { floorSlab: rawFloor.floorSlab } : {}),
      ...(roofAutoHideZones?.length ? { roofAutoHideZones } : {}),
    });
  }
  const hasFloors = floors.length > 0;
  const primaryFloorId = floors.find(f => !f.isRoof && f.kind !== 'roof')?.id || floors[0]?.id || 'L4-1';
  const effectiveBaseImage = paintedBaseRel || floorBaseImageMap.get(primaryFloorId) || null;
  const isPaintedBaseMode = Boolean(effectiveBaseImage);

  const l0Tex = await resolveLayerTexture(source.L0, true, 'assets/crater-l0.svg', DEFAULT_CRATER_SVG);
  const l1Tex = await resolveLayerTexture(source.L1, true, sixLayers ? 'assets/ruins-l1.svg' : 'assets/scorch-l1.svg',
    sixLayers ? DEFAULT_RUIN_SVG : DEFAULT_SCORCH_SVG);
  const l2Tex = await resolveLayerTexture(source.L2, false, null, null);
  const l3Tex = sixLayers ? l1Tex : await resolveLayerTexture(rubble, true, 'assets/ruins-default.svg', DEFAULT_RUIN_SVG);
  const l3Entry = rubble?.assetId ? indexById.get(String(rubble.assetId)) : null;

  const rawDecals = source.artAssets?.decals || source.decals;
  const resolvedDecals = {};
  if (rawDecals && typeof rawDecals === 'object') {
    for (const [k, v] of Object.entries(rawDecals)) {
      if (typeof v !== 'string' || !v.trim()) continue;
      const val = v.trim();
      if (indexById.has(val)) {
        const loaded = await ensureAssetById(val);
        if (loaded) resolvedDecals[k] = loaded.rel;
      } else if (files?.exists(val)) {
        resolvedDecals[k] = await resolveLocalImageFile(val, `artAssets.decals.${k}`);
      } else {
        resolvedDecals[k] = val;
      }
    }
  }

  const artAssets = {
    craterL0: l0Tex,
    scorchL1: l1Tex,
    ...(l2Tex ? { groundTexture: l2Tex } : {}),
    ...(effectiveBaseImage ? { baseImage: effectiveBaseImage } : {}),
    ...(floorBaseImageMap.size
      ? {
          floors: Object.fromEntries(
            [...floorBaseImageMap.entries()].map(([fid, rel]) => [fid, { baseImage: rel }]),
          ),
        }
      : {}),
    ...(Object.keys(resolvedDecals).length ? { decals: resolvedDecals } : {}),
    ruins: {
      default: {
        normal: l3Tex,
        severe: l1Tex,
      },
    },
  };

  if (rubble?.assetId && l3Tex) {
    artAssets.ruins[String(rubble.assetId)] = { normal: l3Tex, severe: l1Tex };
  }
  if (Array.isArray(rubble?.variants)) {
    for (const variant of rubble.variants) {
      const vid = typeof variant === 'string' ? variant : variant?.assetId;
      const loaded = await ensureAssetById(vid);
      if (loaded) artAssets.ruins[String(vid)] = { normal: loaded.rel, severe: l1Tex };
    }
  } else if (rubble?.secondaryAssetId) {
    const loaded = await ensureAssetById(rubble.secondaryAssetId);
    if (loaded) artAssets.ruins[String(rubble.secondaryAssetId)] = { normal: loaded.rel, severe: l1Tex };
  }

  registerTilePattern('standard-l0-crater', artAssets.craterL0, tileSizeMeters);
  registerTilePattern('standard-l1-scorch', artAssets.scorchL1, tileSizeMeters);
  if (l2Tex) registerTilePattern('standard-l2-ground', l2Tex, tileSizeMeters);
  const defaultRuinPatternId = (!l3Entry || isSeamlessEntry(l3Entry))
    ? registerTilePattern('standard-l3-ruin', l3Tex, tileSizeMeters)
    : null;

  // A patch may override its material's usual L1. Older L3 object pairings
  // never supply a default for a ground patch.
  const collectGroundRuin = (region, label, polygon) => {
    if (!sixLayers) return;
    const paired = indexById.get(region.assetId)?.ruinAssetId;
    const assetId = region.ruinAssetId ?? (indexById.get(paired)?.layer === 'L1' ? paired : null);
    if (assetId) ruinPatches.push({ label, assetId, polygon });
  };

  // Optional L2 ground patches (feathered transition edges for organic ground blending)
  const terrainFeatures = [];
  function terrainAttribute(item, id, polygon, layer) {
    if (!item.inspectableTerrain) return '';
    terrainFeatures.push({
      id, name: String(item.name || id), layer, kind: 'terrain', category: 'terrain',
      floorId: item.floorId || 'L4-1', center: polygonCenter(polygon),
      geometry: { type: 'polygon', points: polygon },
      capabilities: { inspectable: true, destructible: item.repairable === true, navigation: { blocks: false } },
      ...(item.repairable ? { mode: 'clip' } : {}),
    });
    return ' data-feature-id="' + escapeXml(id) + '"';
  }
  const l2PatchSvgParts = [];
  const rawPatches = Array.isArray(source.L2?.patches) ? source.L2.patches : [];
  for (let p = 0; p < rawPatches.length; p += 1) {
    const patch = rawPatches[p];
    const poly = resolveEntityPolygon(patch);
    const patchId = String(patch.id || `patch-${p + 1}`);
    const inspectAttr = terrainAttribute(patch, patchId, poly, 'L2');
    if (patch.difficultTerrain === true) difficultTerrainZones.push({ id: 'patch-' + patchId, polygon: poly });
    collectGroundRuin(patch, 'L2.' + patchId, poly);
    const painted = painting?.feature(patchId, poly);
    if (painted != null) {
      l2PatchSvgParts.push('<g data-l2-patch="' + escapeXml(patchId) + '"' + inspectAttr + '>' + painted + '</g>');
      continue;
    }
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
          dataAttr: ` data-l2-patch="${escapeXml(patchId)}"${inspectAttr}`,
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
        `<g data-l2-patch="${escapeXml(patchId)}"${inspectAttr}><polygon points="${pts}" fill="${fill}" mask="url(#${escapeXml(maskId)})"/></g>`,
      );
    } else {
      l2PatchSvgParts.push(
        `<polygon data-l2-patch="${escapeXml(patchId)}"${inspectAttr} points="${pointsToAttr(poly)}" fill="${fill}"/>`,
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
    collectGroundRuin(zone, 'terrainElevationZones.' + zid, polygon);
    terrainElevationZones.push({
      id: zid,
      ...(zone.name ? { name: String(zone.name) } : {}),
      kind: zone.kind || (elev < 0 ? 'depression' : 'hill'),
      elevationMeters: elev,
      polygon,
    });

    if (painting?.covers(zid)) continue;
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
  const rawWaterBodies = source.L3?.liquidBodies ?? source.L3?.waterBodies ?? source.L2?.waterBodies ?? source.liquidBodies ?? [];
  if (!Array.isArray(rawWaterBodies)) throw new TypeError('Liquid bodies must be an array');
  const liquidBodies = [];
  const waterSvgParts = [];
  for (let w = 0; w < rawWaterBodies.length; w += 1) {
    const body = rawWaterBodies[w];
    const polygon = resolveEntityPolygon(body);
    const waterId = String(body.id || `water-${w + 1}`);
    const inspectAttr = terrainAttribute(body, waterId, polygon, 'L3');
    const loaded = await ensureAssetById(body.assetId || source.L3?.waterAssetId || source.L2?.waterAssetId);
    const isWater = body.isWater !== false && (!body.kind || body.kind === 'water');
    let fill = escapeXml(body.fill || (isWater ? '#4f8290' : '#d15d25'));
    if (loaded) {
      const patId = registerTilePattern(`standard-l2-water-${w + 1}`, loaded.rel, tileSizeMeters);
      fill = `url(#${patId})`;
      artAssets.waterTexture = loaded.rel;
    }
    liquidBodies.push({
      id: waterId,
      ...(body.name ? { name: String(body.name) } : {}),
      isWater,
      ...(sixLayers ? { kind: String(body.kind || (isWater ? 'water' : 'liquid')) } : {}),
      waterLevelMeters: body.waterLevelMeters !== undefined ? Number(body.waterLevelMeters) : 0,
      polygon,
    });
    const pts = pointsToAttr(polygon);
    const waterClipId = nextClipId(`water-${w + 1}`);
    const painted = painting?.feature(waterId, polygon);
    if (painted != null) {
      waterSvgParts.push('<g data-water-id="' + escapeXml(waterId) + '"' + inspectAttr + '>' + painted + '</g>');
      continue;
    }
    extraDefs.push(`    <clipPath id="${escapeXml(waterClipId)}" clipPathUnits="userSpaceOnUse"><polygon points="${pts}"/></clipPath>`);
    waterSvgParts.push(
      `<g data-water-id="${escapeXml(waterId)}"${inspectAttr}>` +
      `<polygon points="${pts}" fill="none" stroke="#314b46" stroke-width="0.95" stroke-opacity="0.38" filter="url(#std-feather-l2)"/>` +
      `<polygon points="${pts}" fill="${fill}" opacity="0.95"/>` +
      `<g clip-path="url(#${escapeXml(waterClipId)})"><polygon points="${pts}" fill="none" stroke="#a6d2da" stroke-width="0.45" stroke-opacity="0.34" filter="url(#std-feather-l2)"/></g>` +
      `</g>`,
    );
  }

  const bankDecals = source.L3?.bankDecals ?? source.L2?.bankDecals ?? [];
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
    // Keep the original aspect/rotation layout. A private image belongs to
    // this placement only, even when other objects share the stock asset.
    const loaded = await ensureAssetById(decor.assetId);
    if (decor.decorFile !== undefined) {
      if (!loaded || typeof decor.decorFile !== 'string' || !/^assets\/img-[a-f0-9]{64}\.(webp|jpg|png)$/.test(decor.decorFile))
        throw Error('无效的装饰贴图引用');
      loaded.rel = await resolveLocalImageFile(decor.decorFile, 'decorFile');
      if (!loaded.rel) throw Error('缺少装饰贴图 '+decor.decorFile);
    }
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
  const rawEntities = [
    ...(Array.isArray(source.L4) ? source.L4 : (Array.isArray(source.entities) ? source.entities : [])),
    ...(source.L5 || []).map(item => ({ category: 'prop', ...item, layer: 'L5' })),
  ];
  const features = [];
  const featureSvgParts = [];
  const l5SvgParts = [];
  const ruinSvgParts = [];
  const labelSvgParts = [];

  for (let i = 0; i < rawEntities.length; i += 1) {
    const entity = rawEntities[i];
    const id = String(entity.id || `entity-${i + 1}`);
    const name = String(entity.name || id);
    const category = String(entity.category || 'building');
    const decor = sixLayers && (entity.layer === 'L5' || ['prop', 'vegetation'].includes(category));
    const entityLayer = decor ? 'L5' : 'L4';
    const visualParts = decor ? l5SvgParts : featureSvgParts;
    if (decor && (entity.doors?.length || entity.windows?.length)) throw new Error('L5 decoration cannot host doors or windows');
    const material = MATERIAL_DEFAULTS[entity.material]
      ? entity.material
      : (category === 'bridge' || category === 'tree' || category === 'vegetation' ? 'wood' : 'stone');
    const matDef = MATERIAL_DEFAULTS[material];
    const metadata = indexById.get(String(entity.assetId || ''));
    const span = entity.gridSpan ?? metadata?.gridSpan;
    const useSpan = Array.isArray(span) && span.length === 2 && span.every(v => Number.isFinite(v) && v > 0);
    const polygon = resolveEntityPolygon(useSpan ? {
      ...entity,
      width: entity.width ?? entity.w ?? span[0] * gridSizeMeters,
      height: entity.height ?? entity.h ?? span[1] * gridSizeMeters,
    } : entity);
    const center = polygonCenter(polygon);
    const box = polygonBox(polygon);
    const bridgeOverWater = !decor && entity.bridgeOverWater === true;
    const isDestructible = entity.destructible !== false && entity.capabilities?.destructible !== false;
    const blocksMovement = decor ? false : entity.blocksMovement !== undefined
      ? entity.blocksMovement === true
      : (category !== 'bridge' && !bridgeOverWater);
    const blocksVision = decor ? false : entity.blocksVision !== undefined
      ? entity.blocksVision === true
      : (blocksMovement && category !== 'water');
    const blockingHeightMeters = decor ? 0 : entity.blockingHeightMeters !== undefined
      ? Number(entity.blockingHeightMeters)
      : (blocksMovement ? 3 : 0);
    const trunk = sixLayers && !decor && category === 'tree' ? treeTrunk(center, entity.trunkDiameterMeters) : null;

    let assetLoaded = null;
    let ruinAssetId = !decor && entity.ruinAssetId ? String(entity.ruinAssetId) : undefined;
    const ruinStyle = String(entity.ruinStyle || matDef.ruinStyle);

    if (entity.assetId) {
      assetLoaded = await ensureAssetById(entity.assetId);
      if (!decor && assetLoaded?.entry?.ruinAssetId && !ruinAssetId) {
        ruinAssetId = String(assetLoaded.entry.ruinAssetId);
      }
    }
    const rawEntityFloorId = typeof entity.floorId === 'string' && entity.floorId.trim()
      ? entity.floorId.trim()
      : (hasFloors ? primaryFloorId : undefined);
    // A ground texture belongs to the shared L1 surface. Keep legacy object
    // sprites in the per-feature registry, without duplicating L1 artwork there.
    if (sixLayers && ruinAssetId && indexById.get(ruinAssetId)?.layer === 'L1') {
      if (!rawEntityFloorId || rawEntityFloorId === primaryFloorId) {
        ruinPatches.push({ label: 'L4.' + id, assetId: ruinAssetId, polygon });
      }
      ruinAssetId = undefined;
    }
    let resolvedRuinLoaded = null;
    if (ruinAssetId) {
      resolvedRuinLoaded = await ensureAssetById(ruinAssetId);
      if (sixLayers && entity.ruinAssetId && !resolvedRuinLoaded) throw new Error(`L4.${id}: unknown ruinAssetId ${ruinAssetId}`);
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

    const floorAttr = rawEntityFloorId ? ` data-floor-id="${escapeXml(rawEntityFloorId)}"` : '';
    if (entity.difficultTerrain === true) difficultTerrainZones.push({ id: 'feature-' + id,
      ...(rawEntityFloorId ? { floorId: rawEntityFloorId } : {}), polygon });
    const floorBaseHref = rawEntityFloorId
      ? (floorBaseImageMap.get(rawEntityFloorId) || effectiveBaseImage)
      : effectiveBaseImage;
    const shouldSliceFromBase = Boolean(
      isPaintedBaseMode
      && floorBaseHref
      && !assetLoaded
      && entity.sliceFromBaseImage !== false
      && source.sliceFromBaseImage !== false,
    );

    const feature = {
      id,
      name,
      category,
      layer: entityLayer,
      ...(rawEntityFloorId ? { floorId: rawEntityFloorId } : {}),
      mode: category === 'wall' ? 'clip' : 'object',
      geometry: { type: 'polygon', points: polygon },
      center,
      ...(bridgeOverWater ? { bridgeOverWater: true } : {}),
      ...(entity.assetId ? { assetId: String(entity.assetId) } : {}),
      ...(entity.gridSpan && useSpan ? { gridSpan: span } : {}),
      ...(Array.isArray(entity.seatOffsets ?? metadata?.seatOffsets) && (entity.seatOffsets ?? metadata.seatOffsets).length
        ? { seatOffsets: entity.seatOffsets ?? metadata.seatOffsets } : {}),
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
          ...(trunk ? { blockingPolygon: trunk } : {}),
          passableWhenDestroyed: true,
        },
        ...(blocksVision ? { vision: { occluder: true, blockingHeightMeters, ...(trunk ? { polygon: trunk } : {}) } } : {}),
      },
    };
    features.push(feature);

    if (!sixLayers && !bridgeOverWater && isDestructible) {
      if (resolvedRuinLoaded && !isSeamlessEntry(resolvedRuinLoaded.entry)) {
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"${floorAttr}><image href="${escapeXml(resolvedRuinLoaded.rel)}" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" preserveAspectRatio="xMidYMid meet"/></g>`,
        );
      } else if (resolvedRuinLoaded) {
        const patId = registerTilePattern(`standard-l3-${ruinAssetId}`, resolvedRuinLoaded.rel, tileSizeMeters);
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"${floorAttr}><polygon points="${pointsToAttr(polygon)}" fill="url(#${patId})" opacity="0.96"/></g>`,
        );
      } else if (defaultRuinPatternId) {
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"${floorAttr}><polygon points="${pointsToAttr(polygon)}" fill="url(#${defaultRuinPatternId})" opacity="0.94"/></g>`,
        );
      } else {
        ruinSvgParts.push(
          `<g data-ruin-for="${escapeXml(id)}"${floorAttr}><image href="${escapeXml(l3Tex)}" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" preserveAspectRatio="xMidYMid meet"/></g>`,
        );
      }
    }

    const shadowFilter = shadowFilterForHeight(blockingHeightMeters, bridgeOverWater);
    const filterAttr = shadowFilter ? ` filter="${shadowFilter}"` : '';

    const painted = painting?.feature(id, polygon);
    if (painted != null) {
      visualParts.push(`<g id="feature-${escapeXml(id)}" data-feature-id="${escapeXml(id)}" data-layer="${entityLayer}"${floorAttr}>${painted}</g>`);
    } else if (shouldSliceFromBase) {
      const sliceClipId = nextClipId(`base-slice-${id}`);
      extraDefs.push(
        `    <clipPath id="${escapeXml(sliceClipId)}" clipPathUnits="userSpaceOnUse"><polygon points="${pointsToAttr(polygon)}"/></clipPath>`,
      );
      visualParts.push(
        `<g id="feature-${escapeXml(id)}" data-feature-id="${escapeXml(id)}" data-layer="${entityLayer}"${floorAttr} data-base-slice="true">` +
        `<image href="${escapeXml(floorBaseHref)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${escapeXml(sliceClipId)})"/>` +
        `</g>`,
      );
    } else if (assetLoaded) {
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
      visualParts.push(
        `<g id="feature-${escapeXml(id)}" data-feature-id="${escapeXml(id)}" data-layer="${entityLayer}"${floorAttr}${filterAttr}>${innerImg}</g>`,
      );
    } else {
      visualParts.push(
        `<g id="feature-${escapeXml(id)}" data-feature-id="${escapeXml(id)}" data-layer="${entityLayer}"${floorAttr}${filterAttr}><polygon points="${pointsToAttr(polygon)}" fill="${escapeXml(entity.fill || matDef.fill)}" stroke="${escapeXml(entity.stroke || matDef.stroke)}" stroke-width="0.18"/></g>`,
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
      const doorFloorId = typeof door.floorId === 'string' && door.floorId.trim()
        ? door.floorId.trim()
        : rawEntityFloorId;
      const doorFloorAttr = doorFloorId ? ` data-floor-id="${escapeXml(doorFloorId)}"` : '';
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
        ...(doorFloorId ? { floorId: doorFloorId } : {}),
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
          vision: { occluder: true, blockingHeightMeters: doorHeight,
            ...(door.clearSightWhenOpen === true ? { passableWhenOpen: true } : {}) },
        },
        interaction: {
          kind: 'door',
          hostFeatureId: id,
          ...(door.widthEdgeFirst === true ? { widthEdgeFirst: true } : {}),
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
          `<g id="feature-${escapeXml(doorId)}" data-feature-id="${escapeXml(doorId)}" data-layer="L4"${doorFloorAttr}${doorFilterAttr}>${doorImg}</g>`,
        );
      } else {
        featureSvgParts.push(
          `<g id="feature-${escapeXml(doorId)}" data-feature-id="${escapeXml(doorId)}" data-layer="L4"${doorFloorAttr}${doorFilterAttr}><polygon points="${pointsToAttr(doorPoly)}" fill="#6e4728" stroke="#362111" stroke-width="0.14"/></g>`,
        );
      }
    }

    // Inline windows attached to this L4 host entity (cut aperture in host wall; transparent to light & vision unless shuttered)
    for (let w = 0; w < (Array.isArray(entity.windows) ? entity.windows.length : 0); w += 1) {
      const win = entity.windows[w];
      const winId = String(win.id || `${id}-window-${w + 1}`);
      const winPoly = resolveEntityPolygon(win);
      const winCenter = polygonCenter(winPoly);
      const winBox = polygonBox(winPoly);
      const winFloorId = typeof win.floorId === 'string' && win.floorId.trim()
        ? win.floorId.trim()
        : rawEntityFloorId;
      const winFloorAttr = winFloorId ? ` data-floor-id="${escapeXml(winFloorId)}"` : '';
      const winHeight = Number(win.blockingHeightMeters ?? 2.4);
      const shuttered = win.shuttered === true;
      const transparent = win.transparent !== false;
      const climbable = win.climbable !== false;
      const blocksOptical = shuttered || !transparent;
      features.push({
        id: winId,
        name: String(win.name || winId),
        kind: 'window',
        category: 'window',
        layer: 'L4',
        ...(winFloorId ? { floorId: winFloorId } : {}),
        mode: 'object',
        geometry: { type: 'polygon', points: winPoly },
        center: winCenter,
        blocksMovement: true,
        blocksLight: blocksOptical,
        blocksVision: blocksOptical,
        shuttered,
        transparent,
        climbable,
        ...(win.portal ? { portal: win.portal } : {}),
        ruinStyle: 'timber-earth',
        destructible: { enabled: true, maxHp: Number(win.maxHp ?? 20), material: 'fragile' },
        capabilities: {
          destructible: true,
          inspectable: true,
          interactive: true,
          navigation: {
            blocks: true,
            blockingHeightMeters: winHeight,
            passableWhenDestroyed: true,
            passageTile: 'open',
          },
          vision: {
            occluder: blocksOptical,
            blocksLight: blocksOptical,
            blocksVision: blocksOptical,
            blockingHeightMeters: winHeight,
          },
        },
        interaction: {
          kind: 'window',
          hostFeatureId: id,
          ...(win.widthEdgeFirst === true ? { widthEdgeFirst: true } : {}),
          initialState: { shuttered, transparent, climbable },
          ...(win.portal ? { portal: win.portal } : {}),
        },
      });
      if (win.widthEdgeFirst === true) {
        // Editor windows may lie on sloped walls. Use the exact polygon for
        // the static base, then the runtime draws glass or shutters on top.
        featureSvgParts.push(`<g id="feature-${escapeXml(winId)}" data-feature-id="${escapeXml(winId)}" data-kind="window" data-layer="L4"${winFloorAttr}><polygon points="${pointsToAttr(winPoly)}" fill="${shuttered ? '#4e3522' : '#a7dce6'}"/></g>`);
        continue;
      }
      const horiz = winBox.width >= winBox.height;
      const sill = `<rect x="${fmt(winBox.x)}" y="${fmt(winBox.y)}" width="${fmt(winBox.width)}" height="${fmt(winBox.height)}" fill="#5a3b22" stroke="#2c1b0e" stroke-width="0.08"/>`;
      const glassInset = 0.14;
      const gx = fmt(winBox.x + (horiz ? 0.1 : glassInset));
      const gy = fmt(winBox.y + (horiz ? glassInset : 0.1));
      const gw = fmt(Math.max(0.1, winBox.width - (horiz ? 0.2 : glassInset * 2)));
      const gh = fmt(Math.max(0.1, winBox.height - (horiz ? glassInset * 2 : 0.2)));
      const paneFill = shuttered ? '#4e3522' : 'rgba(186,230,253,0.72)';
      const glass = `<rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" fill="${paneFill}" stroke="#fef3c7" stroke-width="0.05"/>`;
      const mullion = horiz
        ? `<line x1="${fmt(winBox.x + winBox.width / 2)}" y1="${gy}" x2="${fmt(winBox.x + winBox.width / 2)}" y2="${fmt(Number(gy) + Number(gh))}" stroke="#5a3b22" stroke-width="0.08"/>`
        : `<line x1="${gx}" y1="${fmt(winBox.y + winBox.height / 2)}" x2="${fmt(Number(gx) + Number(gw))}" y2="${fmt(winBox.y + winBox.height / 2)}" stroke="#5a3b22" stroke-width="0.08"/>`;
      featureSvgParts.push(
        `<g id="feature-${escapeXml(winId)}" data-feature-id="${escapeXml(winId)}" data-kind="window" data-layer="L4"${winFloorAttr}>${sill}${glass}${mullion}</g>`,
      );
    }
  }

  // Helper: render lightweight procedural interior/roof visual accents (rugs, beds, stools, stairs, hearth glow, chimney)
  function renderInteriorDecorItem(item, idx, resolvedHref = null) {
    const kind = String(item?.kind || '').trim();
    const x = Number(item?.x ?? 0);
    const y = Number(item?.y ?? 0);
    const w = Number(item?.width ?? 1);
    const h = Number(item?.height ?? 1);
    const rot = Number(item?.rotation ?? 0);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const tf = rot ? ` transform="rotate(${rot} ${cx.toFixed(2)} ${cy.toFixed(2)})"` : '';
    const color = escapeXml(item?.color || '#7c3028');
    const accent = escapeXml(item?.accentColor || '#c9a059');

    if (kind === 'wood-floor') {
      const patId = resolvedHref ? registerTilePattern(`std-real-wood-${idx}`, resolvedHref, Number(item?.tileSize ?? 4.8)) : 'std-wood-planks';
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf}>` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${patId})" stroke="#3b2616" stroke-width="0.16"/>` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#180e07" stroke-width="0.95" opacity="0.22" filter="url(#std-feather-l2)"/>` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#2b180b" opacity="0.06"/>` +
        `</g>`;
    }
    if (kind === 'hearth-stone') {
      const glowId = `std-hearth-glow-${idx}`;
      extraDefs.push(
        `    <radialGradient id="${glowId}" cx="50%" cy="50%" r="50%">` +
        `<stop offset="0%" stop-color="#ffaa38" stop-opacity="0.52"/>` +
        `<stop offset="55%" stop-color="#e87a24" stop-opacity="0.22"/>` +
        `<stop offset="100%" stop-color="#e87a24" stop-opacity="0"/>` +
        `</radialGradient>`,
      );
      const glowR = Number(item?.glowRadius ?? Math.max(w, h) * 1.45);
      const body = resolvedHref
        ? `<image href="${escapeXml(resolvedHref)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" filter="url(#std-shadow-low)"/>`
        : `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.18" fill="#5e5953" stroke="#36322e" stroke-width="0.14"/>` +
          `<rect x="${(x + 0.25).toFixed(2)}" y="${(y + 0.2).toFixed(2)}" width="${Math.max(0.2, w - 0.5).toFixed(2)}" height="${Math.max(0.2, h - 0.45).toFixed(2)}" rx="0.1" fill="#3a3531" stroke="#24201d" stroke-width="0.08"/>`;
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf}>` +
        `<circle cx="${cx.toFixed(2)}" cy="${(cy + h * 0.3).toFixed(2)}" r="${glowR.toFixed(2)}" fill="url(#${glowId})" pointer-events="none"/>` +
        body +
        `</g>`;
    }
    if (kind === 'rug') {
      if (resolvedHref) {
        return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf}>` +
          `<image href="${escapeXml(resolvedHref)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" opacity="0.96"/>` +
          `</g>`;
      }
      const inset = Math.min(w, h) * 0.12;
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf}>` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.12" fill="${color}" stroke="#3e1b16" stroke-width="0.08" opacity="0.92"/>` +
        `<rect x="${(x + inset).toFixed(2)}" y="${(y + inset).toFixed(2)}" width="${Math.max(0.1, w - inset * 2).toFixed(2)}" height="${Math.max(0.1, h - inset * 2).toFixed(2)}" rx="0.06" fill="none" stroke="${accent}" stroke-width="0.09" stroke-dasharray="0.24 0.12" opacity="0.88"/>` +
        `</g>`;
    }
    if (kind === 'stairs') {
      if (resolvedHref) {
        return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-low)">` +
          `<image href="${escapeXml(resolvedHref)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>` +
          `</g>`;
      }
      const steps = Math.max(4, Math.min(12, Math.round(w / 0.38)));
      const stepW = w / steps;
      const lines = [];
      for (let s = 1; s < steps; s += 1) {
        const sx = (x + s * stepW).toFixed(2);
        lines.push(`<line x1="${sx}" y1="${(y + 0.12).toFixed(2)}" x2="${sx}" y2="${(y + h - 0.12).toFixed(2)}" stroke="#3b2615" stroke-width="0.08"/>`);
      }
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf}>` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.08" fill="#7c5634" stroke="#362212" stroke-width="0.14"/>` +
        `<rect x="${x}" y="${y}" width="${(w * 0.35).toFixed(2)}" height="${h}" fill="#24150a" opacity="0.22"/>` +
        lines.join('') +
        `<line x1="${x}" y1="${(y + 0.1).toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${(y + 0.1).toFixed(2)}" stroke="#4e331c" stroke-width="0.16"/>` +
        `<line x1="${x}" y1="${(y + h - 0.1).toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${(y + h - 0.1).toFixed(2)}" stroke="#4e331c" stroke-width="0.16"/>` +
        `</g>`;
    }
    if (kind === 'bed') {
      if (resolvedHref) {
        return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-low)">` +
          `<image href="${escapeXml(resolvedHref)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>` +
          `</g>`;
      }
      const isDouble = item?.double === true || w >= 1.85;
      const headH = Math.min(0.28, h * 0.16);
      const pillowW = isDouble ? (w - 0.44) / 2 : (w - 0.36);
      const pillows = isDouble
        ? `<rect x="${(x + 0.16).toFixed(2)}" y="${(y + headH + 0.08).toFixed(2)}" width="${pillowW.toFixed(2)}" height="0.42" rx="0.1" fill="#ede4d2" stroke="#b9ab92" stroke-width="0.06"/>` +
          `<rect x="${(x + 0.28 + pillowW).toFixed(2)}" y="${(y + headH + 0.08).toFixed(2)}" width="${pillowW.toFixed(2)}" height="0.42" rx="0.1" fill="#ede4d2" stroke="#b9ab92" stroke-width="0.06"/>`
        : `<rect x="${(x + 0.18).toFixed(2)}" y="${(y + headH + 0.08).toFixed(2)}" width="${pillowW.toFixed(2)}" height="0.42" rx="0.1" fill="#ede4d2" stroke="#b9ab92" stroke-width="0.06"/>`;
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-low)">` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.12" fill="#5b3b22" stroke="#301e10" stroke-width="0.1"/>` +
        `<rect x="${(x + 0.08).toFixed(2)}" y="${(y + 0.06).toFixed(2)}" width="${(w - 0.16).toFixed(2)}" height="${headH.toFixed(2)}" rx="0.06" fill="#462b16"/>` +
        `<rect x="${(x + 0.1).toFixed(2)}" y="${(y + headH + 0.04).toFixed(2)}" width="${(w - 0.2).toFixed(2)}" height="${(h - headH - 0.14).toFixed(2)}" rx="0.06" fill="#d9ceb8"/>` +
        pillows +
        `<rect x="${(x + 0.1).toFixed(2)}" y="${(y + headH + 0.56).toFixed(2)}" width="${(w - 0.2).toFixed(2)}" height="${Math.max(0.3, h - headH - 0.66).toFixed(2)}" rx="0.08" fill="${color}" stroke="#3e1b16" stroke-width="0.06"/>` +
        `<line x1="${(x + 0.12).toFixed(2)}" y1="${(y + headH + 0.72).toFixed(2)}" x2="${(x + w - 0.12).toFixed(2)}" y2="${(y + headH + 0.72).toFixed(2)}" stroke="${accent}" stroke-width="0.07" opacity="0.8"/>` +
        `</g>`;
    }
    if (kind === 'stool') {
      const r = Number(item?.radius ?? 0.34);
      if (resolvedHref) {
        const d = r * 2.15;
        return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}" filter="url(#std-shadow-low)">` +
          `<image href="${escapeXml(resolvedHref)}" x="${(x - d / 2).toFixed(2)}" y="${(y - d / 2).toFixed(2)}" width="${d.toFixed(2)}" height="${d.toFixed(2)}" preserveAspectRatio="xMidYMid meet"/>` +
          `</g>`;
      }
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}" filter="url(#std-shadow-low)">` +
        `<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="#7c5330" stroke="#3c2614" stroke-width="0.08"/>` +
        `<circle cx="${x}" cy="${y}" r="${(r * 0.65).toFixed(2)}" fill="#92643c" opacity="0.7"/>` +
        `</g>`;
    }
    if (kind === 'bench') {
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-low)">` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.08" fill="#774f2c" stroke="#3a2311" stroke-width="0.08"/>` +
        `<line x1="${(x + 0.12).toFixed(2)}" y1="${cy.toFixed(2)}" x2="${(x + w - 0.12).toFixed(2)}" y2="${cy.toFixed(2)}" stroke="#54361c" stroke-width="0.05"/>` +
        `</g>`;
    }
    if (kind === 'nightstand') {
      if (resolvedHref) {
        return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-low)">` +
          `<image href="${escapeXml(resolvedHref)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>` +
          `</g>`;
      }
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-low)">` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.08" fill="#6d4728" stroke="#362010" stroke-width="0.08"/>` +
        `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(Math.min(w, h) * 0.22).toFixed(2)}" fill="#ffcb66" opacity="0.88"/>` +
        `</g>`;
    }
    if (kind === 'candle-glow') {
      const r = Number(item?.radius ?? 1.4);
      const glowId = `std-candle-glow-${idx}`;
      extraDefs.push(
        `    <radialGradient id="${glowId}" cx="50%" cy="50%" r="50%">` +
        `<stop offset="0%" stop-color="#ffd57a" stop-opacity="0.45"/>` +
        `<stop offset="60%" stop-color="#f2a23a" stop-opacity="0.14"/>` +
        `<stop offset="100%" stop-color="#f2a23a" stop-opacity="0"/>` +
        `</radialGradient>`,
      );
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}" pointer-events="none">` +
        `<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="url(#${glowId})"/>` +
        `<circle cx="${x}" cy="${y}" r="0.11" fill="#fff0b8" stroke="#d48422" stroke-width="0.04"/>` +
        `</g>`;
    }
    if (kind === 'chimney') {
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf} filter="url(#std-shadow-mid)">` +
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.12" fill="#6b635b" stroke="#322d28" stroke-width="0.14"/>` +
        `<rect x="${(x + 0.24).toFixed(2)}" y="${(y + 0.24).toFixed(2)}" width="${Math.max(0.2, w - 0.48).toFixed(2)}" height="${Math.max(0.2, h - 0.48).toFixed(2)}" rx="0.06" fill="#231f1c" stroke="#47403a" stroke-width="0.08"/>` +
        `</g>`;
    }
    if (resolvedHref) {
      const shadowAttr = item?.shadow === false ? '' : ' filter="url(#std-shadow-low)"';
      return `<g data-interior-decor="${escapeXml(item.id || `int-${idx}`)}"${tf}${shadowAttr}>` +
        `<image href="${escapeXml(resolvedHref)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>` +
        `</g>`;
    }
    return '';
  }

  // Register procedural wood plank & roof shingle patterns when floors or interiorDecors are used
  const rawInteriorDecors = Array.isArray(source.interiorDecors) ? source.interiorDecors : [];
  if (hasFloors || rawInteriorDecors.length > 0) {
    extraDefs.push(
      `    <pattern id="std-wood-planks" width="2.4" height="0.9" patternUnits="userSpaceOnUse">` +
      `<rect width="2.4" height="0.9" fill="#8f6b46"/>` +
      `<rect x="0" y="0" width="2.4" height="0.45" fill="#98734d" opacity="0.55"/>` +
      `<rect x="0.8" y="0.45" width="1.6" height="0.45" fill="#85613e" opacity="0.5"/>` +
      `<line x1="0" y1="0" x2="2.4" y2="0" stroke="#5a3f26" stroke-width="0.045"/>` +
      `<line x1="0" y1="0.45" x2="2.4" y2="0.45" stroke="#5a3f26" stroke-width="0.045"/>` +
      `<line x1="1.15" y1="0" x2="1.15" y2="0.45" stroke="#5a3f26" stroke-width="0.04"/>` +
      `<line x1="0.35" y1="0.45" x2="0.35" y2="0.9" stroke="#5a3f26" stroke-width="0.04"/>` +
      `<line x1="1.95" y1="0.45" x2="1.95" y2="0.9" stroke="#5a3f26" stroke-width="0.04"/>` +
      `</pattern>`,
      `    <pattern id="std-roof-shingles-north" width="1.2" height="0.9" patternUnits="userSpaceOnUse">` +
      `<rect width="1.2" height="0.9" fill="#7c4e3b"/>` +
      `<rect x="0" y="0" width="0.6" height="0.45" fill="#885742" stroke="#472a1e" stroke-width="0.045"/>` +
      `<rect x="0.6" y="0" width="0.6" height="0.45" fill="#774a37" stroke="#472a1e" stroke-width="0.045"/>` +
      `<rect x="-0.3" y="0.45" width="0.6" height="0.45" fill="#734735" stroke="#472a1e" stroke-width="0.045"/>` +
      `<rect x="0.3" y="0.45" width="0.6" height="0.45" fill="#83523e" stroke="#472a1e" stroke-width="0.045"/>` +
      `<rect x="0.9" y="0.45" width="0.6" height="0.45" fill="#784b38" stroke="#472a1e" stroke-width="0.045"/>` +
      `<line x1="0" y1="0.43" x2="1.2" y2="0.43" stroke="#9e6b53" stroke-width="0.025" opacity="0.45"/>` +
      `<line x1="0" y1="0.88" x2="1.2" y2="0.88" stroke="#9e6b53" stroke-width="0.025" opacity="0.45"/>` +
      `</pattern>`,
      `    <pattern id="std-roof-shingles-south" width="1.2" height="0.9" patternUnits="userSpaceOnUse">` +
      `<rect width="1.2" height="0.9" fill="#633d2e"/>` +
      `<rect x="0" y="0" width="0.6" height="0.45" fill="#6b4232" stroke="#3a2117" stroke-width="0.045"/>` +
      `<rect x="0.6" y="0" width="0.6" height="0.45" fill="#5e392a" stroke="#3a2117" stroke-width="0.045"/>` +
      `<rect x="-0.3" y="0.45" width="0.6" height="0.45" fill="#5a3628" stroke="#3a2117" stroke-width="0.045"/>` +
      `<rect x="0.3" y="0.45" width="0.6" height="0.45" fill="#674030" stroke="#3a2117" stroke-width="0.045"/>` +
      `<rect x="0.9" y="0.45" width="0.6" height="0.45" fill="#5f3a2b" stroke="#3a2117" stroke-width="0.045"/>` +
      `<line x1="0" y1="0.43" x2="1.2" y2="0.43" stroke="#80533f" stroke-width="0.025" opacity="0.35"/>` +
      `<line x1="0" y1="0.88" x2="1.2" y2="0.88" stroke="#80533f" stroke-width="0.025" opacity="0.35"/>` +
      `</pattern>`,
    );
  }

  const interiorDecorsByFloor = new Map();
  for (let i = 0; i < rawInteriorDecors.length; i += 1) {
    const item = rawInteriorDecors[i];
    const fId = typeof item?.floorId === 'string' && item.floorId.trim() ? item.floorId.trim() : primaryFloorId;
    let resolvedHref = null;
    if (item?.assetId) {
      const loaded = await ensureAssetById(item.assetId);
      if (loaded) resolvedHref = loaded.rel;
    } else if (typeof item?.file === 'string' && item.file.trim()) {
      resolvedHref = await resolveLocalImageFile(item.file, `interiorDecors[${i}].file`);
    }
    const svgPart = renderInteriorDecorItem(item, i, resolvedHref);
    if (!svgPart) continue;
    if (!interiorDecorsByFloor.has(fId)) interiorDecorsByFloor.set(fId, []);
    interiorDecorsByFloor.get(fId).push(svgPart);
  }
  const primaryFloorInteriorDecors = interiorDecorsByFloor.get(primaryFloorId) || [];

  // Optional overlay floor layers:
  // - Non-roof upper floors (e.g. L4-2) render BEFORE #layer-l4 so 2F walls/doors/furniture sit ON TOP of the 2F floor!
  // - Roof layers (e.g. L4-roof) render AFTER #layer-l4 so the roof covers walls & interior!
  const nonRoofFloorOverlaySvgParts = [];
  const roofFloorOverlaySvgParts = [];
  for (const floor of floors) {
    if (floor.id === primaryFloorId) continue;
    const isRoof = floor.isRoof || floor.kind === 'roof';
    const fHref = floorBaseImageMap.get(floor.id);
    const visAttr = floor.defaultVisible === false ? ' opacity="0" style="display:none"' : '';
    const cutoutPts = Array.isArray(floor.cutoutPolygon) && floor.cutoutPolygon.length >= 3
      ? floor.cutoutPolygon.map(([px, py]) => `${px},${py}`).join(' ')
      : '';
    const floorDecorsSvg = (interiorDecorsByFloor.get(floor.id) || []).join('');
    let groupSvg = '';
    if (fHref) {
      groupSvg =
        `  <g id="layer-floor-${escapeXml(floor.id)}" data-floor-id="${escapeXml(floor.id)}" data-floor-kind="${escapeXml(floor.kind)}"${visAttr}>` +
        `<image href="${escapeXml(fHref)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>` +
        `${floorDecorsSvg}` +
        `</g>`;
    } else if (cutoutPts) {
      const xs = floor.cutoutPolygon.map(p => p[0]);
      const ys = floor.cutoutPolygon.map(p => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const midY = ((minY + maxY) / 2).toFixed(2);
      if (isRoof) {
        if (floor.surfaceHref) {
          groupSvg =
            `  <g id="layer-floor-${escapeXml(floor.id)}" data-floor-id="${escapeXml(floor.id)}" data-floor-kind="roof"${visAttr} pointer-events="none">` +
            `<polygon points="${cutoutPts}" fill="#1b1008" opacity="0.42" transform="translate(0.42 0.48)" filter="url(#std-feather-l2)"/>` +
            `<image href="${escapeXml(floor.surfaceHref)}" x="${minX}" y="${minY}" width="${(maxX - minX).toFixed(2)}" height="${(maxY - minY).toFixed(2)}" preserveAspectRatio="none"/>` +
            `<polygon points="${cutoutPts}" fill="none" stroke="#2c1910" stroke-width="0.22"/>` +
            `${floorDecorsSvg}` +
            `</g>`;
        } else {
          // Textured pitched shingle roof cutout with ridge tiles, eaves shadow & optional chimney
          const ridgeTileTicks = [];
          for (let rx = minX + 0.6; rx < maxX - 0.3; rx += 0.9) {
            ridgeTileTicks.push(`<line x1="${rx.toFixed(2)}" y1="${(Number(midY) - 0.24).toFixed(2)}" x2="${rx.toFixed(2)}" y2="${(Number(midY) + 0.24).toFixed(2)}" stroke="#351e14" stroke-width="0.06"/>`);
          }
          groupSvg =
            `  <g id="layer-floor-${escapeXml(floor.id)}" data-floor-id="${escapeXml(floor.id)}" data-floor-kind="roof"${visAttr} pointer-events="none">` +
            `<polygon points="${cutoutPts}" fill="#2b1910" opacity="0.34" transform="translate(0.32 0.36)" filter="url(#std-feather-l2)"/>` +
            `<polygon points="${minX},${minY} ${maxX},${minY} ${maxX},${midY} ${minX},${midY}" fill="url(#std-roof-shingles-north)"/>` +
            `<polygon points="${minX},${midY} ${maxX},${midY} ${maxX},${maxY} ${minX},${maxY}" fill="url(#std-roof-shingles-south)"/>` +
            `<polygon points="${cutoutPts}" fill="none" stroke="#361f15" stroke-width="0.28"/>` +
            `<rect x="${minX}" y="${(Number(midY) - 0.24).toFixed(2)}" width="${(maxX - minX).toFixed(2)}" height="0.48" fill="#8f5d47" stroke="#351e14" stroke-width="0.1"/>` +
            ridgeTileTicks.join('') +
            `${floorDecorsSvg}` +
            `</g>`;
        }
      } else {
        const floorPat = floor.surfaceHref ? registerTilePattern(`std-floor-surface-${floor.id}`, floor.surfaceHref, 4.8) : 'std-wood-planks';
        // Warm wooden plank upper floor cutout strictly inside building footprint + 2F rugs/beds/stairs
        groupSvg =
          `  <g id="layer-floor-${escapeXml(floor.id)}" data-floor-id="${escapeXml(floor.id)}" data-floor-kind="${escapeXml(floor.kind)}"${visAttr}>` +
          `<polygon points="${cutoutPts}" fill="url(#${floorPat})" stroke="#3e2a18" stroke-width="0.24"/>` +
          `${floorDecorsSvg}` +
          `</g>`;
      }
    }
    const paintedFloor = painting?.floor?.(floor.id);
    if (paintedFloor) groupSvg = `<g id="layer-floor-${escapeXml(floor.id)}" data-floor-id="${escapeXml(floor.id)}" data-floor-kind="${escapeXml(floor.kind)}">${paintedFloor}</g>`;
    if (!groupSvg) continue;
    if (isRoof) roofFloorOverlaySvgParts.push(groupSvg);
    else nonRoofFloorOverlaySvgParts.push(groupSvg);
  }

  const portals = Array.isArray(source.portals)
    ? source.portals.map((p, idx) => ({
        ...p,
        id: String(p.id || `portal-${idx + 1}`),
        kind: p.kind === 'scene' ? 'scene' : 'floor',
        x: Number(p.x),
        y: Number(p.y),
        ...(hasFloors && !p.floorId ? { floorId: primaryFloorId } : {}),
      }))
    : undefined;

  const groundFill = l2Tex ? 'url(#standard-l2-ground)' : escapeXml(source.L2?.fill || '#c9c5b0');
  const l2Underlay = isPaintedBaseMode
    ? `<image id="base-painted-l2" href="${escapeXml(effectiveBaseImage)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect width="${width}" height="${height}" fill="${groundFill}"/>${painting?.background() || ''}`;
  const l2Details = l2PatchSvgParts.join('') + elevSvgParts.join('') + (sixLayers ? '' : waterSvgParts.join(''))
    + primaryFloorInteriorDecors.join('') + l2DecorParts.join('');
  // Painted objects can be repaired independently of the crater underneath.
  // Only the substrate uses the shared column mask in new editor packages.
  const l2BaseSvg = painting
    ? `<g id="editor-substrate">${l2Underlay}</g><g id="editor-surfaces">${l2Details}</g>`
    : l2Underlay + l2Details;

  // Compose one map-aligned paint server at authoring time. The v4.2.1 renderer
  // fills any number of physical L1 cuts with this pattern, including on reload.
  // Keep its historical id; ordinary maps retain their exact original SVG.
  if (source.L1?.patches !== undefined) {
    if (!sixLayers || !Array.isArray(source.L1.patches)) throw new TypeError('L1.patches requires a six-layer map and an array');
    for (const [i, patch] of source.L1.patches.entries()) {
      const label = 'L1.patches[' + i + ']';
      if (!patch?.assetId) throw new TypeError(label + ': missing assetId');
      if (patch.polygon !== undefined ? !Array.isArray(patch.polygon) || patch.polygon.length < 3
        : ![patch.x, patch.y, patch.width, patch.height].every(Number.isFinite) || patch.width <= 0 || patch.height <= 0) {
        throw new TypeError(label + ': expected polygon or x, y, width, height');
      }
      ruinPatches.push({ label, assetId: patch.assetId, fit: patch.fit, polygon: resolveEntityPolygon(patch) });
    }
  }
  if (ruinPatches.length) {
    const blend = source.L1?.blendMeters ?? 0;
    if (!Number.isFinite(blend) || blend < 0 || blend > gridSizeMeters) {
      throw new RangeError('L1.blendMeters must be between 0 and one grid cell');
    }
    if (source.L1?.assetId && (l3Entry?.layer !== 'L1' || !isSeamlessEntry(l3Entry)
      || !(await ensureAssetById(source.L1.assetId)))) {
      throw new Error('L1.assetId: expected a tileable L1 asset');
    }
    const existingFiles = new Set(assets.keys());
    const detailIds = [];
    const tiles = new Map([[l1Tex, 'standard-l1-scorch']]);
    const regions = [`<rect width="${width}" height="${height}" fill="url(#standard-l1-scorch)"/>`];
    for (const { label, assetId, polygon, fit = 'tile' } of ruinPatches) {
      if (!['tile', 'cover'].includes(fit)) throw new Error(label + ': fit must be tile or cover');
      const errors = [];
      const points = polygon.map(pair => pair.map(fmt));
      checkPolygon(points, label, width, height, errors);
      if (errors.length) throw new Error(label + ': ' + errors[0].code);
      // A verified pre-baked archive intentionally omits the individual
      // detail tiles. Their bounds and material metadata still need checking.
      if(options.archivedSurface && source.L1?.bakedFile && !options.bakeL1){
        const entry=indexById.get(assetId);
        if(entry?.layer!=='L1'||(fit==='tile'&&!isSeamlessEntry(entry)))throw Error(label+': invalid baked material');
        continue;
      }
      const tile = await ensureAssetById(assetId);
      if (tile?.entry.layer !== 'L1' || (fit === 'tile' && !isSeamlessEntry(tile.entry))) {
        throw new Error(`${label}: expected ${fit === 'tile' ? 'a tileable' : 'an'} L1 asset, got ${assetId}`);
      }
      let patternId = tiles.get(tile.rel);
      if (fit === 'cover') {
        const box = polygonBox(points);
        patternId = 'standard-l1-picture-' + (detailIds.length + 1);
        detailIds.push(patternId);
        const bleed = blend * .5;
        patternDefs.set(patternId,
          `    <pattern id="${patternId}" width="${width}" height="${height}" patternUnits="userSpaceOnUse">`
          + `<image x="${fmt(box.x - bleed)}" y="${fmt(box.y - bleed)}" width="${fmt(box.width + 2 * bleed)}" height="${fmt(box.height + 2 * bleed)}" href="${escapeXml(tile.rel)}" preserveAspectRatio="xMidYMid slice"/></pattern>`);
      } else if (!patternId) {
        patternId = registerTilePattern('standard-l1-tile-' + tiles.size, tile.rel);
        tiles.set(tile.rel, patternId);
        detailIds.push(patternId);
      }
      regions.push(ruinSurfacePatch(points, patternId, blend));
    }
    const pattern = content => `    <pattern id="standard-l3-ruin" width="${width}" height="${height}" patternUnits="userSpaceOnUse" patternContentUnits="userSpaceOnUse">${content}</pattern>`;
    let surface = pattern(regions.join(''));
    // Published maps carry the approved WebP with their authoring source.
    // CI must reproduce the same archive without a browser or a codec change.
    if (options.bakeL1 === true || source.L1?.bakedFile) {
      const file = 'assets/ruin-surface.webp';
      if (assets.has(file)) throw new Error('L1 output file already in use: ' + file);
      let bytes;
      if (options.bakeL1 === true) {
        const { bakeRuinSurface } = await options.bakingTools();
        const patterns = ['standard-l1-scorch', ...detailIds].map(id => patternDefs.get(id));
        bytes = await bakeRuinSurface({ width, height, patterns: [...patterns, surface], assets });
      } else {
        if (source.L1.bakedFile !== file) throw new Error('L1.bakedFile must point to ' + file);
        if (!files) throw new Error('Baked surfaces require a source folder');
        bytes = await files.readBaked(file);
        if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
          throw new Error('Invalid baked L1 WebP');
        }
      }
      for (const id of detailIds) patternDefs.delete(id);
      for (const key of assets.keys()) if (!existingFiles.has(key)) assets.delete(key);
      assets.set(file, bytes);
      surface = pattern(`<image width="${width}" height="${height}" href="${file}" preserveAspectRatio="xMidYMid slice"/>`);
    }
    patternDefs.set('standard-l3-ruin', surface);
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <title>${escapeXml(source.name || source.id)}</title>`,
    '  <defs>',
    ...STANDARD_FILTER_DEFS,
    ...patternDefs.values(),
    ...extraDefs,
    '  </defs>',
    `  <g id="layer-l0" data-layer="L0"><rect width="${width}" height="${height}" fill="url(#standard-l0-crater)" opacity="0.01"/></g>`,
    `  <g id="layer-l1" data-layer="L1"><rect width="${width}" height="${height}" fill="url(#standard-l1-scorch)" opacity="0.01"/></g>`,
    `  <g id="layer-l2" data-layer="L2">${l2BaseSvg}</g>`,
    sixLayers ? `  <g id="layer-l3" data-layer="L3">${waterSvgParts.join('')}</g>`
      : `  <g id="layer-l3" data-layer="L3" opacity="0">${ruinSvgParts.join('')}</g>`,
    ...nonRoofFloorOverlaySvgParts,
    `  <g id="layer-l4" data-layer="L4">${isPaintedBaseMode ? '' : l4DecorParts.join('')}${featureSvgParts.join('')}</g>`,
    ...(sixLayers ? [`  <g id="layer-l5" data-layer="L5">${l5SvgParts.join('')}</g>`] : []),
    ...roofFloorOverlaySvgParts,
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
    ...(source.lighting && typeof source.lighting === 'object' ? { lighting: source.lighting } : {}),
    ...(() => {
      const explicitLights = Array.isArray(source.lights) ? source.lights : [];
      const boundLights = explicitLights.map((light, idx) => {
        const dimR = Number(light.dimRadiusMeters ?? light.radiusMeters ?? light.rangeMeters ?? 12.0);
        const rawBright = Number(light.brightRadiusMeters);
        const brightR = Number.isFinite(rawBright) && rawBright >= 0
          ? Math.min(dimR, rawBright)
          : Number((dimR * 0.5).toFixed(4));
        return {
          ...light,
          id: String(light.id || `light-${idx + 1}`),
          floorId: typeof light.floorId === 'string' && light.floorId.trim() ? light.floorId.trim() : primaryFloorId,
          x: Number(light.x),
          y: Number(light.y),
          elevationMeters: Number(light.elevationMeters ?? 0),
          brightRadiusMeters: brightR,
          dimRadiusMeters: dimR,
          radiusMeters: dimR,
          rangeMeters: dimR,
          intensity: Number(light.intensity ?? 1),
          color: typeof light.color === 'string' && light.color.trim() ? light.color.trim() : '#ffcf7a',
          state: light.state || 'lit',
        };
      });
      const alreadyBoundFeatureIds = new Set(
        boundLights.map(l => l.attachedFeatureId).filter(id => typeof id === 'string' && id.trim()),
      );
      for (const feat of features) {
        if (!feat?.assetId || alreadyBoundFeatureIds.has(feat.id)) continue;
        const entry = indexById.get(String(feat.assetId));
        const defLight = entry?.defaultLight;
        if (!defLight || typeof defLight !== 'object') continue;
        // Skip if an explicit light already sits right at this fixture's center (bind it instead!)
        const match = boundLights.find(l => (
          !l.attachedFeatureId
          && (!l.floorId || !feat.floorId || l.floorId === feat.floorId)
          && Math.hypot(l.x - feat.center[0], l.y - feat.center[1]) <= 1.25
        ));
        if (match) {
          match.attachedFeatureId = feat.id;
          match.fixtureAssetId = String(feat.assetId);
          alreadyBoundFeatureIds.add(feat.id);
          continue;
        }
        const rawSrc = rawEntities.find(e => String(e?.id || '') === feat.id);
        if (rawSrc?.emitLight === false) continue;
        const brightCells = Number.isFinite(Number(defLight.brightCells)) ? Number(defLight.brightCells) : 2;
        const dimCells = Number.isFinite(Number(defLight.dimCells)) ? Number(defLight.dimCells) : Math.max(brightCells, 4);
        const brightR = Number((brightCells * 1.5).toFixed(4));
        const dimR = Number((dimCells * 1.5).toFixed(4));
        boundLights.push({
          id: `auto-light-${feat.id}`,
          name: `${feat.name}光源`,
          floorId: feat.floorId || primaryFloorId,
          x: feat.center[0],
          y: feat.center[1],
          elevationMeters: 0.8,
          preset: defLight.preset || 'weak',
          brightRadiusMeters: brightR,
          dimRadiusMeters: dimR,
          radiusMeters: dimR,
          rangeMeters: dimR,
          intensity: 1,
          color: defLight.color || '#ffcf7a',
          state: 'lit',
          attachedFeatureId: feat.id,
          fixtureAssetId: String(feat.assetId),
        });
        alreadyBoundFeatureIds.add(feat.id);
      }
      for(const [key,state] of Object.entries(source.initialLightStates??{})){
        const light=boundLights.find(l=>l.id===key);
        if(!light||!['lit','extinguished'].includes(state))throw Error('无效的初始灯态 '+key);
        light.state=state;
      }
      return boundLights.length ? { lights: boundLights } : {};
    })(),
    ...(hasFloors ? { floors } : {}),
    ...(portals?.length ? { portals } : {}),
    ...(sixLayers ? { surfaceLayerVersion: 2 } : {}),
    layerPlan: sixLayers ? surfaceLayerPlan() : [
      { id: 'L0', role: 'base', sourceLayers: ['L0'] },
      { id: 'L1', role: 'terrain', sourceLayers: ['L1'] },
      { id: 'L2', role: 'liquid', sourceLayers: ['L2'] },
      { id: 'L3', role: 'special', sourceLayers: ['L3'] },
      { id: 'L4', role: 'structure', sourceLayers: ['L4'] },
      { id: 'labels', role: 'labels', sourceLayers: ['labels'] },
    ],
    features: features.concat(terrainFeatures),
    liquidBodies,
    // The navigation raster uses explicit surface IDs. Older published maps
    // have no such declaration and must retain their frozen data and hashes.
    ...(Array.isArray(source.navigation?.bridgeFeatureIds) ? {
      navigation: { bridgeFeatureIds: [...new Set(source.navigation.bridgeFeatureIds)].map(id => {
        if (!features.some(feature => feature.id === id && feature.bridgeOverWater)) {
          throw new Error('Unknown bridge surface ' + id);
        }
        return id;
      }) },
    } : {}),
    ...(terrainElevationZones.length ? { terrainElevationZones } : {}),
    ...(difficultTerrainZones.length ? { difficultTerrainZones } : {}),
    artAssets,
    destructionRules: sixLayers ? surfaceDestructionRules : {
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

  return { data, svg, assets, source, runtimeData: applySurfaceLayers(data) };
}
