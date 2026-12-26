import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { allocateSpawnSlots } from '../src/spatial/kernel.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS } from '../src/engine/navigation.js';
import { deriveSceneState } from '../src/engine/state.js';
import {
  inspectMapArchive,
  inspectRegionBundleArchive,
  isRegionBundleManifest,
  readMapArchiveFiles,
} from '../src/packages/map-archive.js';

const ASSET_WARN_BYTES = 25 * 1024 * 1024;
const ASSET_ERROR_BYTES = 80 * 1024 * 1024;
const BOUND_EPSILON = 1e-3;
const AREA_EPSILON = 1e-6;
const L4_CATEGORIES = new Set([
  'building', 'wall', 'structure', 'vegetation', 'tree',
  'obstacle', 'gate', 'door', 'bridge', 'prop',
]);

function normalizePoints(raw) {
  if (!Array.isArray(raw)) return null;
  let pts = raw.map(p => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number(p?.x), Number(p?.y)]));
  if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) {
    pts = pts.slice(0, -1);
  }
  return pts;
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, p) {
  return Math.abs(cross(a, b, p)) <= 1e-9
    && p[0] >= Math.min(a[0], b[0]) - 1e-9
    && p[0] <= Math.max(a[0], b[0]) + 1e-9
    && p[1] >= Math.min(a[1], b[1]) - 1e-9
    && p[1] <= Math.max(a[1], b[1]) + 1e-9;
}

function segmentsIntersect(a, b, c, d) {
  const c1 = cross(a, b, c);
  const c2 = cross(a, b, d);
  const c3 = cross(c, d, a);
  const c4 = cross(c, d, b);
  if (((c1 > 0 && c2 < 0) || (c1 < 0 && c2 > 0)) && ((c3 > 0 && c4 < 0) || (c3 < 0 && c4 > 0))) {
    return true;
  }
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

export function checkPolygon(rawPoints, label, width, height, errors) {
  const points = normalizePoints(rawPoints);
  if (!points || points.length < 3) {
    errors.push({ code: 'invalid_polygon_vertices', label, message: `${label} 顶点数必须 >= 3` });
    return;
  }
  for (let i = 0; i < points.length; i += 1) {
    const [x, y] = points[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      errors.push({ code: 'invalid_polygon_coordinate', label, message: `${label} 顶点 [${i}] 坐标非法` });
      return;
    }
    if (width > 0 && height > 0) {
      if (x < -BOUND_EPSILON || y < -BOUND_EPSILON || x > width + BOUND_EPSILON || y > height + BOUND_EPSILON) {
        errors.push({
          code: 'polygon_out_of_bounds',
          label,
          message: `${label} 顶点 [${i}] (${x}, ${y}) 超出地图边界 [0, ${width}] × [0, ${height}]`,
        });
        break;
      }
    }
  }
  let doubleArea = 0;
  let selfIntersecting = false;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-9) {
      errors.push({ code: 'degenerate_polygon_edge', label, message: `${label} 存在零长度重复边点` });
      return;
    }
    doubleArea += a[0] * b[1] - b[0] * a[1];
    for (let j = i + 2; j < points.length; j += 1) {
      if (i === 0 && j === points.length - 1) continue;
      if (segmentsIntersect(a, b, points[j], points[(j + 1) % points.length])) {
        selfIntersecting = true;
        break;
      }
    }
    if (selfIntersecting) break;
  }
  if (selfIntersecting) {
    errors.push({ code: 'polygon_self_intersecting', label, message: `${label} 多边形存在自相交` });
  }
  if (Math.abs(doubleArea) * 0.5 <= AREA_EPSILON) {
    errors.push({ code: 'polygon_zero_area', label, message: `${label} 多边形面积接近 0（退化几何）` });
  }
}

function collectAssetStringRefs(value, out, label = 'artAssets') {
  if (typeof value === 'string') {
    out.push({ label, ref: value.trim() });
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === 'string' || typeof child === 'object') {
      collectAssetStringRefs(child, out, `${label}.${key}`);
    }
  }
}

function isExternalUrl(value) {
  return /^(?:https?:|javascript:|vbscript:|file:|data:)/i.test(String(value || '').trim());
}

function featureIsDestructibleL4(feature) {
  if (!feature || typeof feature !== 'object') return false;
  if (feature.layer === 'L5') return false;
  if (feature.bridgeOverWater === true) return false;
  if (feature.isWater === true || feature.category === 'water' || feature.category === 'liquid') return false;
  if (feature.capabilities?.destructible === false) return false;
  if (feature.destructible === false || feature.destructible?.enabled === false) return false;
  if (feature.capabilities?.destructible === true || feature.destructible === true || feature.destructible?.enabled === true) {
    return true;
  }
  return L4_CATEGORIES.has(String(feature.category || ''));
}

function hasResolvableRuin(feature, artAssets, indexById, allowSvgRuinFallback) {
  const ruinsMap = artAssets?.ruins && typeof artAssets.ruins === 'object' ? artAssets.ruins : null;
  if (feature.ruinAssetId) {
    const rid = String(feature.ruinAssetId);
    if (ruinsMap?.[rid] || indexById.has(rid)) return true;
  }
  if (feature.ruinStyle && ruinsMap?.[feature.ruinStyle]) return true;
  if (feature.category && ruinsMap?.[feature.category]) return true;
  if (ruinsMap?.default) return true;
  if (artAssets?.rubbleAtlas?.url || typeof artAssets?.rubbleAtlas === 'string') return true;
  if (allowSvgRuinFallback) return true;
  return false;
}

function assetMapByteSize(assets) {
  let total = 0;
  if (!(assets instanceof Map)) return total;
  for (const value of assets.values()) {
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) total += value.byteLength;
    else if (typeof value === 'string') total += Buffer.byteLength(value, 'utf8');
  }
  return total;
}

function normalizeAssetsInput(assets) {
  if (assets instanceof Map) return assets;
  const map = new Map();
  if (assets && typeof assets === 'object') {
    for (const [k, v] of Object.entries(assets)) map.set(k, v);
  }
  return map;
}

/**
 * Automated pre-pack quality gate for RPGmap v3.7.0+ map sources.
 * Validates L3 ruin pairing, resource/SVG safety, polygon geometry & doors,
 * named spawn-point walkability, and external asset size thresholds.
 */
export function validateMapSource({
  data,
  svg = '',
  assets = new Map(),
  assetIndex = null,
  options = {},
} = {}) {
  const errors = [];
  const warnings = [];
  const minPartySlots = Number.isInteger(options.minPartySlots) && options.minPartySlots > 0
    ? options.minPartySlots
    : 6;
  const allowSvgRuinFallback = options.allowSvgRuinFallback === true;
  const assetMap = normalizeAssetsInput(assets);

  if (!data || typeof data !== 'object') {
    return {
      ok: false,
      errors: [{ code: 'invalid_map_data', label: 'data', message: '地图数据对象不能为空' }],
      warnings,
      stats: { featureCount: 0, spawnPointCount: 0, assetCount: 0, assetBytes: 0 },
    };
  }

  const width = Number(data.width) || 0;
  const height = Number(data.height) || 0;
  const features = Array.isArray(data.features) ? data.features : [];
  const featureIds = new Set(features.map(f => String(f?.id ?? '')).filter(Boolean));
  const artAssets = data.artAssets && typeof data.artAssets === 'object' ? data.artAssets : {};
  const indexById = new Map(
    (Array.isArray(assetIndex?.resources) ? assetIndex.resources : [])
      .filter(entry => entry && entry.id)
      .map(entry => [String(entry.id), entry]),
  );

  const lightIds = new Set();
  for (const light of data.lights || []) {
    const label = String(light?.id || '');
    if (!label || lightIds.has(label) || !Number.isFinite(light.x) || !Number.isFinite(light.y)
      || light.x < 0 || light.y < 0 || light.x > width || light.y > height) {
      errors.push({ code: 'invalid_light', label, message: '光源标识重复、缺失或坐标越界' });
      continue;
    }
    lightIds.add(label);
    if (!light.attachedFeatureId) continue;
    const host = features.find(feature => feature.id === light.attachedFeatureId);
    if (!host || (host.floorId || 'L4-1') !== (light.floorId || 'L4-1')
      || (light.fixtureAssetId && host.assetId !== light.fixtureAssetId)
      || (host.center && Math.hypot(light.x - host.center[0], light.y - host.center[1]) > 1.25)) {
      errors.push({ code: 'invalid_light_fixture', label, message: '绑定灯具缺失、跨层、贴图不符或偏离灯具中心超过 1.25 米' });
    }
  }
  // 1. L3 ruin pairing & asset reference checks
  let destructibleL4Count = 0;
  for (const feature of features) {
    const fid = String(feature?.id ?? '(unnamed)');
    if (featureIsDestructibleL4(feature)) {
      destructibleL4Count += 1;
      if (!hasResolvableRuin(feature, artAssets, indexById, allowSvgRuinFallback)) {
        errors.push({
          code: 'missing_l3_ruin_mapping',
          label: `feature:${fid}`,
          message: `可破坏 L4 实体 ${fid} 缺少有效的 L3 废墟映射（ruinAssetId / artAssets.ruins / artAssets.rubbleAtlas）`,
        });
      }
    }
    if (feature?.assetId && indexById.has(String(feature.assetId))) {
      const l4Entry = indexById.get(String(feature.assetId));
      if (l4Entry.pairingMode === 'paired') {
        const ruinId = String(l4Entry.ruinAssetId || feature.ruinAssetId || '');
        const l3Entry = ruinId ? indexById.get(ruinId) : null;
        if (!l3Entry) {
          errors.push({
            code: 'paired_ruin_missing',
            label: `feature:${fid}`,
            message: `实体 ${fid} 引用的成对资产 ${l4Entry.id} 缺少对应 L3 废墟条目 ${ruinId || '(未指定)'}`,
          });
        } else if (l4Entry.width !== l3Entry.width || l4Entry.height !== l3Entry.height) {
          errors.push({
            code: 'paired_ruin_size_mismatch',
            label: `feature:${fid}`,
            message: `成对资产 ${l4Entry.id} (${l4Entry.width}×${l4Entry.height}) 与 L3 废墟 ${l3Entry.id} (${l3Entry.width}×${l3Entry.height}) 尺寸不一致`,
          });
        }
      }
    }
  }

  const artRefs = [];
  collectAssetStringRefs(artAssets, artRefs);
  for (const { label, ref } of artRefs) {
    if (!ref) continue;
    if (isExternalUrl(ref)) {
      errors.push({ code: 'external_asset_url', label, message: `禁止使用外链或脚本协议资源：${ref}` });
      continue;
    }
    if (!ref.startsWith('assets/')) continue;
    if (!assetMap.has(ref)) {
      errors.push({ code: 'missing_asset_file', label, message: `artAssets 引用的资源不存在于 assets Map：${ref}` });
    }
  }

  const svgText = String(svg || '');
  if (!svgText.trim()) {
    errors.push({ code: 'missing_svg', label: 'svg', message: '地图缺少静态 SVG 内容' });
  } else {
    if (/<\s*(?:[\w-]+:)?(?:script|foreignObject|iframe|object|embed)\b/i.test(svgText)) {
      errors.push({ code: 'unsafe_svg_element', label: 'svg', message: 'SVG 严禁包含 <script> / <foreignObject> / <iframe> 等可执行标签' });
    }
    if (/\s(?:[\w-]+:)?on[a-z]+\s*=/i.test(svgText)) {
      errors.push({ code: 'unsafe_svg_handler', label: 'svg', message: 'SVG 严禁包含内联事件处理属性' });
    }
    const strippedXmlns = svgText.replace(/xmlns(?:[:\w-]*)\s*=\s*(["']).*?\1/gi, '');
    if (/(?:https?:|javascript:|vbscript:|file:|data:)\s*\/\//i.test(strippedXmlns)
      || /(?:javascript|vbscript|data):/i.test(strippedXmlns)) {
      errors.push({ code: 'external_svg_reference', label: 'svg', message: 'SVG 严禁引用外链 http(s):// 或 data:/javascript: 资源' });
    }
    for (const match of svgText.matchAll(/\s(?:xlink:)?href\s*=\s*(["'])(.*?)\1/gi)) {
      const ref = match[2].trim();
      if (!ref || ref.startsWith('#')) continue;
      if (isExternalUrl(ref)) {
        errors.push({ code: 'external_svg_reference', label: 'svg', message: `SVG href 禁止外链：${ref}` });
      } else if (!assetMap.has(ref)) {
        errors.push({ code: 'missing_svg_asset', label: 'svg', message: `SVG 引用的包内资源不存在：${ref}` });
      }
    }
    for (const match of svgText.matchAll(/url\s*\(\s*(["']?)(.*?)\1\s*\)/gi)) {
      const ref = match[2].trim();
      if (!ref || ref.startsWith('#')) continue;
      if (isExternalUrl(ref)) {
        errors.push({ code: 'external_svg_reference', label: 'svg', message: `SVG url() 禁止外链：${ref}` });
      } else if (!assetMap.has(ref)) {
        errors.push({ code: 'missing_svg_asset', label: 'svg', message: `SVG url() 引用的包内资源不存在：${ref}` });
      }
    }
  }

  // 2. Geometry & door host integrity checks
  for (const feature of features) {
    const fid = String(feature?.id ?? '(unnamed)');
    if (feature?.geometry?.type !== 'polygon') {
      errors.push({ code: 'invalid_feature_geometry', label: `feature:${fid}`, message: `Feature ${fid} 必须是 polygon 几何` });
    } else {
      checkPolygon(feature.geometry.points, `feature:${fid}`, width, height, errors);
    }
    for (const [subName, poly] of [
      ['blockingPolygon', feature?.capabilities?.navigation?.blockingPolygon],
      ['passagePolygon', feature?.capabilities?.navigation?.passagePolygon],
      ['vision.polygon', feature?.capabilities?.vision?.polygon],
    ]) {
      if (poly) checkPolygon(poly, `feature:${fid}.${subName}`, width, height, errors);
    }
    const isDoor = feature?.category === 'door'
      || feature?.category === 'gate'
      || feature?.interaction?.kind === 'door'
      || feature?.interaction?.openable === true;
    if (isDoor) {
      const hostId = feature?.interaction?.hostFeatureId ?? feature?.hostFeatureId;
      if (hostId !== undefined && hostId !== null && String(hostId).trim() !== '') {
        const cleanHost = String(hostId).trim();
        if (!featureIds.has(cleanHost) || cleanHost === fid) {
          errors.push({
            code: 'invalid_door_host',
            label: `feature:${fid}`,
            message: `门要素 ${fid} 声明的宿主 hostFeatureId "${cleanHost}" 不存在或指向自身`,
          });
        }
      }
    }
  }
  for (const body of Array.isArray(data.liquidBodies) ? data.liquidBodies : []) {
    checkPolygon(body?.polygon, `liquidBody:${body?.id ?? '(unnamed)'}`, width, height, errors);
  }
  for (const zone of Array.isArray(data.terrainElevationZones) ? data.terrainElevationZones : []) {
    checkPolygon(zone?.polygon, `terrainElevationZone:${zone?.id ?? '(unnamed)'}`, width, height, errors);
  }

  // 2b. Optional multi-floor (floors[]), feature.floorId, and spatial portals[] checks
  const rawFloors = Array.isArray(data.floors) ? data.floors : [];
  const declaredFloorIds = new Set();
  for (let i = 0; i < rawFloors.length; i += 1) {
    const floor = rawFloors[i];
    const fid = String(floor?.id ?? '').trim();
    if (!fid) {
      errors.push({ code: 'invalid_floor_id', label: `floors[${i}]`, message: `floors[${i}] 缺少有效的 id` });
      continue;
    }
    if (declaredFloorIds.has(fid)) {
      errors.push({ code: 'duplicate_floor_id', label: `floor:${fid}`, message: `重复的楼层 ID：${fid}` });
      continue;
    }
    declaredFloorIds.add(fid);
    const baseRef = typeof floor.baseImage === 'string'
      ? floor.baseImage.trim()
      : (typeof floor.baseImage?.assetRef === 'string' ? floor.baseImage.assetRef.trim() : '');
    if (baseRef) {
      if (isExternalUrl(baseRef)) {
        errors.push({ code: 'external_asset_url', label: `floor:${fid}.baseImage`, message: `楼层底图禁止外链：${baseRef}` });
      } else if (baseRef.startsWith('assets/') && !assetMap.has(baseRef)) {
        errors.push({ code: 'missing_asset_file', label: `floor:${fid}.baseImage`, message: `楼层底图不存在于 assets Map：${baseRef}` });
      }
    }
    if (floor.zRange !== undefined && floor.zRange !== null) {
      if (!Array.isArray(floor.zRange) || floor.zRange.length !== 2
        || !Number.isFinite(Number(floor.zRange[0])) || !Number.isFinite(Number(floor.zRange[1]))
        || Number(floor.zRange[1]) <= Number(floor.zRange[0])) {
        errors.push({ code: 'invalid_floor_z_range', label: `floor:${fid}.zRange`, message: `楼层 ${fid} 的 zRange 必须满足 [zMin, zMax] 且 zMin < zMax` });
      }
    }
    const cutoutPoly = floor.cutoutPolygon || floor.baseImage?.cutoutPolygon;
    if (cutoutPoly !== undefined && cutoutPoly !== null) {
      checkPolygon(cutoutPoly, `floor:${fid}.cutoutPolygon`, width, height, errors);
    } else if (baseRef && (floor.isRoof === true || floor.kind === 'roof' || Number(floor.floorIndex ?? i) > 0)) {
      warnings.push({
        code: 'missing_upper_floor_cutout',
        label: `floor:${fid}`,
        message: `上层/屋顶楼层 ${fid} 使用底图时建议声明 cutoutPolygon（严禁烘培屋外院落/街道）`,
      });
    }
    for (let z = 0; z < (Array.isArray(floor.roofAutoHideZones) ? floor.roofAutoHideZones.length : 0); z += 1) {
      const rawZone = floor.roofAutoHideZones[z];
      const poly = Array.isArray(rawZone) ? rawZone : rawZone?.polygon;
      checkPolygon(poly, `floor:${fid}.roofAutoHideZones[${z}]`, width, height, errors);
    }
  }
  const difficultIds = new Set();
  if (data.difficultTerrainZones != null && !Array.isArray(data.difficultTerrainZones)) {
    errors.push({ code: 'invalid_difficult_terrain', label: 'difficultTerrainZones', message: '困难地形必须为区域数组' });
  }
  for (const zone of Array.isArray(data.difficultTerrainZones) ? data.difficultTerrainZones : []) {
    const label = `difficultTerrainZone:${zone?.id ?? '(unnamed)'}`;
    checkPolygon(zone?.polygon, label, width, height, errors);
    if (!zone?.id || difficultIds.has(zone.id)) {
      errors.push({ code: 'invalid_difficult_terrain', label, message: '困难地形区域需要唯一 ID' });
    }
    if (zone?.floorId && !(declaredFloorIds.size ? declaredFloorIds.has(zone.floorId) : zone.floorId === 'L4-1')) {
      errors.push({ code: 'unknown_difficult_terrain_floor', label, message: '困难地形区域引用了未知楼层' });
    }
    difficultIds.add(zone?.id);
  }
  if (declaredFloorIds.size > 0) {
    for (const floor of rawFloors) {
      const fid = String(floor?.id ?? '').trim();
      for (let z = 0; z < (Array.isArray(floor?.roofAutoHideZones) ? floor.roofAutoHideZones.length : 0); z += 1) {
        const rawZone = floor.roofAutoHideZones[z];
        const reveals = rawZone && !Array.isArray(rawZone) && typeof rawZone.revealsFloorId === 'string'
          ? rawZone.revealsFloorId.trim()
          : '';
        if (reveals && !declaredFloorIds.has(reveals)) {
          errors.push({
            code: 'unknown_roof_reveal_floor',
            label: `floor:${fid}.roofAutoHideZones[${z}]`,
            message: `屋顶掀开区 revealsFloorId "${reveals}" 未在 floors[] 中声明`,
          });
        }
      }
    }
    for (const feature of features) {
      if (feature?.floorId !== undefined && feature?.floorId !== null && String(feature.floorId).trim() !== '') {
        const ffid = String(feature.floorId).trim();
        if (!declaredFloorIds.has(ffid)) {
          errors.push({
            code: 'unknown_feature_floor_id',
            label: `feature:${feature.id}`,
            message: `要素 ${feature.id} 引用的楼层 floorId "${ffid}" 未在 floors[] 中声明`,
          });
        }
      }
      if (feature?.zRange !== undefined && feature?.zRange !== null) {
        if (!Array.isArray(feature.zRange) || feature.zRange.length !== 2
          || !Number.isFinite(Number(feature.zRange[0])) || !Number.isFinite(Number(feature.zRange[1]))
          || Number(feature.zRange[1]) <= Number(feature.zRange[0])) {
          errors.push({
            code: 'invalid_feature_z_range',
            label: `feature:${feature.id}.zRange`,
            message: `要素 ${feature.id} 的 zRange 必须满足 [zMin, zMax] 且 zMin < zMax`,
          });
        }
      }
    }
  }

  const rawPortals = Array.isArray(data.portals) ? data.portals : [];
  const seenPortalIds = new Set();
  for (let i = 0; i < rawPortals.length; i += 1) {
    const portal = rawPortals[i];
    const pid = String(portal?.id ?? '').trim();
    if (!pid) {
      errors.push({ code: 'invalid_portal_id', label: `portals[${i}]`, message: `portals[${i}] 缺少 id` });
      continue;
    }
    if (seenPortalIds.has(pid)) {
      errors.push({ code: 'duplicate_portal_id', label: `portal:${pid}`, message: `重复的传送门 ID：${pid}` });
      continue;
    }
    seenPortalIds.add(pid);
    const px = Number(portal.x);
    const py = Number(portal.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      errors.push({ code: 'invalid_portal_coordinate', label: `portal:${pid}`, message: `传送门 ${pid} 坐标非法` });
    } else if (width > 0 && height > 0 && (px < 0 || py < 0 || px > width || py > height)) {
      errors.push({ code: 'portal_out_of_bounds', label: `portal:${pid}`, message: `传送门 ${pid} (${px}, ${py}) 超出地图边界` });
    }
    if (declaredFloorIds.size > 0 && portal.floorId && !declaredFloorIds.has(String(portal.floorId).trim())) {
      errors.push({
        code: 'unknown_portal_source_floor',
        label: `portal:${pid}`,
        message: `传送门 ${pid} 所在楼层 floorId "${portal.floorId}" 未在 floors[] 中声明`,
      });
    }
    if (portal.kind === 'floor') {
      const targetFloor = String(portal.targetFloorId ?? '').trim();
      if (declaredFloorIds.size > 0 && !declaredFloorIds.has(targetFloor)) {
        errors.push({
          code: 'unknown_portal_target_floor',
          label: `portal:${pid}`,
          message: `同图换层传送门 ${pid} 的目标楼层 "${targetFloor}" 未在 floors[] 中声明`,
        });
      }
      const tx = Number(portal.targetX);
      const ty = Number(portal.targetY);
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
        errors.push({ code: 'invalid_portal_target', label: `portal:${pid}`, message: `传送门 ${pid} 目标坐标非法` });
      } else if (width > 0 && height > 0 && (tx < 0 || ty < 0 || tx > width || ty > height)) {
        errors.push({ code: 'portal_target_out_of_bounds', label: `portal:${pid}`, message: `传送门 ${pid} 目标点 (${tx}, ${ty}) 超出地图边界` });
      }
    } else if (portal.kind === 'scene') {
      const hasTarget = [portal.targetMapId, portal.targetSceneId, portal.targetSceneKey, portal.templateMapId, portal.templateSceneKey]
        .some(v => String(v ?? '').trim());
      if (!hasTarget) {
        errors.push({ code: 'invalid_portal_target_scene', label: `portal:${pid}`, message: `跨图传送门 ${pid} 缺少 targetMapId / targetSceneId / templateMapId` });
      }
    } else {
      errors.push({ code: 'invalid_portal_kind', label: `portal:${pid}`, message: `传送门 ${pid} 的 kind 必须是 "floor" 或 "scene"` });
    }
  }

  // 3. Named spawn point uniqueness & walkability checks
  const rawSpawns = Array.isArray(data.spawnPoints) ? data.spawnPoints : [];
  const seenSpawnIds = new Set();
  if (rawSpawns.length > 0 && width > 0 && height > 0) {
    let prepared = null;
    try {
      prepared = prepareMapPackage({ ...data, svg: svgText || '<svg xmlns="http://www.w3.org/2000/svg"/>' }, { source: 'validate-map-source' });
    } catch (err) {
      errors.push({ code: 'map_contract_invalid', label: 'data', message: `MapPackage 契约校验失败：${err.message}` });
    }
    if (prepared) {
      const grid = createNavigationGrid(prepared, deriveSceneState([]), null, {
        appState: { preferences: { featureStates: {} } },
        moverContext: { elevationMeters: 0, diameterMeters: 1, movementMode: 'walk' },
      });
      const blockedMask = NAVIGATION_CELL_FLAGS.blocked | NAVIGATION_CELL_FLAGS.boundary;
      for (const sp of prepared.spawnPoints || []) {
        if (seenSpawnIds.has(sp.id)) {
          errors.push({ code: 'duplicate_spawn_point_id', label: `spawnPoint:${sp.id}`, message: `重复的出生点 ID：${sp.id}` });
          continue;
        }
        seenSpawnIds.add(sp.id);
        if (sp.x < 0 || sp.y < 0 || sp.x >= width || sp.y >= height) {
          errors.push({ code: 'spawn_point_out_of_bounds', label: `spawnPoint:${sp.id}`, message: `出生点 ${sp.id} (${sp.x}, ${sp.y}) 超出地图边界` });
          continue;
        }
        const centerCell = { x: Math.floor(sp.x / grid.cellSize), y: Math.floor(sp.y / grid.cellSize) };
        const centerFlags = grid.cellFlags(centerCell);
        if ((centerFlags & blockedMask) !== 0) {
          errors.push({
            code: 'spawn_point_blocked',
            label: `spawnPoint:${sp.id}`,
            message: `出生点 ${sp.id} (${sp.x}, ${sp.y}) 落在不可通行障碍、锁闭门墙或未架桥水体上`,
          });
          continue;
        }
        const slots = allocateSpawnSlots(
          prepared,
          { sceneEvents: [], featureStates: {}, tokens: [] },
          sp,
          minPartySlots,
          { formation: sp.defaultFormation || 'compact' },
        );
        if (slots.length < minPartySlots) {
          errors.push({
            code: 'spawn_point_insufficient_slots',
            label: `spawnPoint:${sp.id}`,
            message: `出生点 ${sp.id} 仅能无障碍容纳 ${slots.length} 名角色，少于要求 ${minPartySlots}`,
          });
        }
      }
    }
  } else {
    for (const sp of rawSpawns) {
      const sid = String(sp?.id ?? '');
      if (!sid) {
        errors.push({ code: 'invalid_spawn_point_id', label: 'spawnPoints', message: '出生点缺少 id' });
      } else if (seenSpawnIds.has(sid)) {
        errors.push({ code: 'duplicate_spawn_point_id', label: `spawnPoint:${sid}`, message: `重复的出生点 ID：${sid}` });
      } else {
        seenSpawnIds.add(sid);
      }
    }
  }

  // 4. Asset size budgets
  const assetBytes = assetMapByteSize(assetMap);
  if (assetBytes > ASSET_ERROR_BYTES) {
    errors.push({
      code: 'asset_size_limit_exceeded',
      label: 'assets',
      message: `单包素材总大小 ${(assetBytes / 1024 / 1024).toFixed(2)} MB 超过 80 MB 红线上限`,
    });
  } else if (assetBytes > ASSET_WARN_BYTES) {
    warnings.push({
      code: 'asset_size_warning',
      label: 'assets',
      message: `单包素材总大小 ${(assetBytes / 1024 / 1024).toFixed(2)} MB 超过 25 MB 告警阈值`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      featureCount: features.length,
      destructibleL4Count,
      spawnPointCount: rawSpawns.length,
      assetCount: assetMap.size,
      assetBytes,
    },
  };
}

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

async function validateRegionBundleInspected(inspected, assetIndex, minPartySlots) {
  const errors = [];
  const warnings = [];
  const sceneReports = [];
  for (const [sceneKey, sceneRec] of inspected.scenes) {
    const report = validateMapSource({
      data: sceneRec.data,
      svg: sceneRec.svg,
      assets: inspected.files,
      assetIndex,
      options: { minPartySlots },
    });
    sceneReports.push({ sceneKey, id: sceneRec.id, role: sceneRec.role, ok: report.ok, errors: report.errors, warnings: report.warnings, stats: report.stats });
    for (const err of report.errors) errors.push({ ...err, sceneKey });
    for (const warn of report.warnings) warnings.push({ ...warn, sceneKey });
  }
  return {
    ok: errors.length === 0,
    kind: 'region-bundle',
    id: inspected.manifest.id,
    version: inspected.manifest.version,
    sceneCount: inspected.manifest.scenes.length,
    assetStats: inspected.manifest.assetStats || null,
    errors,
    warnings,
    scenes: sceneReports,
  };
}

async function runCli() {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/validate-map-source.mjs <map-or-bundle-dir-or-.rpgmap> [--min-slots N]');
    process.exit(2);
  }
  const slotsFlag = process.argv.indexOf('--min-slots');
  const minPartySlots = slotsFlag >= 0 ? Number(process.argv[slotsFlag + 1]) : 6;
  const resolved = path.resolve(target);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const indexPath = path.join(root, '素材库', '资源索引.json');
  const assetIndex = existsSync(indexPath) ? JSON.parse(await readFile(indexPath, 'utf8')) : null;

  if (resolved.toLowerCase().endsWith('.rpgmap')) {
    const bytes = await readFile(resolved);
    const rawFiles = readMapArchiveFiles(bytes, {
      validateFile(p) {
        if (['manifest.json', 'map.json', 'map.svg', 'README.md', 'preview.webp'].includes(p)) return;
        if (/^scenes\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\/map\.(json|svg)$/.test(p)) return;
        if (!p.startsWith('assets/') || !/\.(png|webp|jpe?g|gif|svg|glb)$/i.test(p)) {
          throw new Error(`Unsupported package file: ${p}`);
        }
      },
    });
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawFiles.get('manifest.json')));
    if (isRegionBundleManifest(manifest)) {
      const inspected = inspectRegionBundleArchive(bytes);
      const report = await validateRegionBundleInspected(inspected, assetIndex, minPartySlots);
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exit(1);
      return;
    }
    const inspected = inspectMapArchive(bytes);
    const report = validateMapSource({ data: inspected.data, svg: inspected.svg, assets: inspected.files, assetIndex, options: { minPartySlots } });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exit(1);
    return;
  }

  if (existsSync(path.join(resolved, 'bundle.json'))) {
    const { buildRegionBundleFromDir } = await import('./build-region-bundle.mjs');
    const os = await import('node:os');
    const fs = await import('node:fs/promises');
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpgmap-validate-bundle-'));
    try {
      const built = await buildRegionBundleFromDir(resolved, { outDir: tmpDir, assetIndex });
      const inspected = inspectRegionBundleArchive(await readFile(built.archivePath));
      const report = await validateRegionBundleInspected(inspected, assetIndex, minPartySlots);
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exit(1);
      return;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  let input;
  if (existsSync(path.join(resolved, 'map-source.json'))) {
    const { buildStandardMapFromSource } = await import('./build-standard-map.mjs');
    input = await buildStandardMapFromSource(resolved, { assetIndex });
  } else {
    const data = JSON.parse(await readFile(path.join(resolved, 'map.json'), 'utf8'));
    const svg = await readFile(path.join(resolved, 'map.svg'), 'utf8');
    const assets = await readDirectoryAssets(path.join(resolved, 'assets'), 'assets');
    input = { data, svg, assets };
  }

  const report = validateMapSource({ ...input, assetIndex, options: { minPartySlots } });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
