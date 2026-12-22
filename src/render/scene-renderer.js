import { deriveFloodRegions, deriveSceneState } from '../engine/state.js';
import { resolveRuinsResource, ruinsBounds, ruinsImageLayout, ruinsPath, ruinsPolygons } from './ruins-geometry.js';
import {
  computeMountedFloorIds,
  hasMultiFloorStack,
  listMapFloors,
  listRoofAutoHideZones,
  primaryFloorId,
  resolveFloorBaseImageRef,
  resolveFloorRecord,
} from '../engine/floors.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createSceneRenderer({ baseSvg, mapPackage, getSceneEvents, getDamagePreview, getFloorViewState = null }) {
  if (!baseSvg) throw new Error('场景渲染器缺少底图 SVG');
  if (!mapPackage) throw new Error('场景渲染器缺少地图包');
  const doc = baseSvg.ownerDocument;
  const featureById = new Map((mapPackage.features || []).map((feature) => [feature.id, feature]));
  // SVG mask IDs use the package's stable feature order, independently of the
  // order in which damage events arrive or individual objects are restored.
  const featureIndexById = new Map([...featureById.keys()].map((id, index) => [id, index]));
  const featureNodes = new Map();
  let featureGeometry = new WeakMap();
  const ruinRecords = new Map();
  const inactiveRuins = new Map();
  const inactiveRuinsLimit = Math.min(512, featureById.size);
  const floodRecords = new Map();
  const detachedFloorGroups = new Map();
  const floorGroupAnchors = new Map();
  const floorTextureRegistry = new Map();
  const roofMaskRecords = new Map();
  const slabMaskRecords = new Map();
  const breachClipRecords = new Map();
  let roofBreachOverlay = null;
  let slabBreachOverlay = null;
  let latestFloorSlabHits = [];
  let latestRoofBreaches = [];
  let previousFloorSignature = '';
  let previousEvents = null;
  let previousAssets = null;
  let previousPreviewIds = new Set();
  let craterRecord = null;
  let l1Record = null;
  let runtimeDefs = null;
  let ruinsLayer = null;
  let floodLayer = null;
  let destroyed = false;
  let renderCount = 0;
  let maskBuildCount = 0;
  let reusedObjectCount = 0;
  let cachedFeatureGeometry = 0;
  let lastRenderMs = 0;
  let maxRenderMs = 0;
  let lastDamagedFeatureVisits = 0;

  function svgNode(tag, attributes = {}) {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    return node;
  }

  function featureNode(id) {
    if (!featureNodes.has(id)) {
      const node = doc.getElementById('feature-' + id) || baseSvg.querySelector('[data-feature-id="' + CSS.escape(id) + '"]');
      if (node) node.classList.add('scene-feature');
      featureNodes.set(id, node || null);
    }
    return featureNodes.get(id);
  }

  function appendPolygonPaths(parent, polygons, fill) {
    for (const rings of polygons) parent.append(svgNode('path', {
      d: ruinsPath(rings), fill, 'fill-rule': 'evenodd', 'clip-rule': 'evenodd',
    }));
  }

  function outline(feature) {
    if (!featureGeometry.has(feature)) {
      cachedFeatureGeometry++;
      try {
        const polygons = ruinsPolygons(feature);
        featureGeometry.set(feature, { polygons, bounds: ruinsBounds(polygons) });
      } catch {
        // Imported unsupported presentation geometry does not alter its authoritative rules.
        featureGeometry.set(feature, { polygons: [], bounds: null });
      }
    }
    return featureGeometry.get(feature);
  }

  function ensureLayers() {
    if (ruinsLayer) return;
    ruinsLayer = baseSvg.querySelector('#layer-scene-ruins');
    if (!ruinsLayer) {
      ruinsLayer = svgNode('g', { id: 'layer-scene-ruins', 'data-layer': 'scene-ruins', 'pointer-events': 'none' });
      const structures = baseSvg.querySelector('#layer-destructible') || baseSvg.querySelector('[data-layer="structure"]');
      if (structures) structures.parentNode.insertBefore(ruinsLayer, structures);
      else {
        const labels = baseSvg.querySelector('#layer-labels');
        if (labels) labels.parentNode.insertBefore(ruinsLayer, labels); else baseSvg.append(ruinsLayer);
      }
    }
    floodLayer = baseSvg.querySelector('#layer-flood');
    if (!floodLayer) {
      floodLayer = svgNode('g', { id: 'layer-flood', 'data-layer': 'flood' });
      const labels = baseSvg.querySelector('#layer-labels');
      if (labels) labels.parentNode.insertBefore(floodLayer, labels); else baseSvg.append(floodLayer);
    }
    runtimeDefs = svgNode('defs', { id: 'scene-runtime-defs' });
    ruinsLayer.append(runtimeDefs);
    for (const [id, color] of [['scene-l1-scorch-texture', '#6e5c48'], ['scene-ruin-texture', '#81705a'], ['scene-severe-ruin-texture', '#514637']]) {
      const pattern = svgNode('pattern', { id, patternUnits: 'userSpaceOnUse', width: 48, height: 48 });
      pattern.append(svgNode('rect', { x: 0, y: 0, width: 48, height: 48, fill: color }));
      pattern.append(svgNode('path', {
        d: id === 'scene-l1-scorch-texture'
          ? 'M 2 24 L 18 19 L 26 27 L 44 21 M 12 6 L 20 18 L 16 40'
          : 'M 0 11 L 17 7 L 27 16 L 21 29 L 7 31 Z M 31 29 L 46 24 L 49 41 L 35 47 Z',
        fill: id === 'scene-l1-scorch-texture' ? 'none' : (id === 'scene-severe-ruin-texture' ? '#30281f' : '#b09a7a'),
        stroke: id === 'scene-l1-scorch-texture' ? '#3c3126' : 'none',
        'stroke-width': id === 'scene-l1-scorch-texture' ? '1.2' : '0',
        opacity: '.7',
      }));
      runtimeDefs.append(pattern);
    }
    const floodDepth = svgNode('radialGradient', { id: 'scene-flood-depth', cx: '50%', cy: '50%', r: '72%' });
    for (const [offset, color, opacity] of [['0%', '#2f5a6b', '.88'], ['55%', '#4f879b', '.72'],
      ['85%', '#7fa8ad', '.42'], ['100%', '#9dbdb8', '.12']]) {
      floodDepth.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    }
    runtimeDefs.append(floodDepth);
  }

  function mask(id, bounds, initialFill) {
    const attributes = { x: bounds.minX, y: bounds.minY,
      width: Math.max(1e-8, bounds.maxX - bounds.minX), height: Math.max(1e-8, bounds.maxY - bounds.minY) };
    const node = svgNode('mask', { id, maskUnits: 'userSpaceOnUse', maskContentUnits: 'userSpaceOnUse',
      'mask-type': 'luminance', ...attributes });
    if (initialFill) node.append(svgNode('rect', { ...attributes, fill: initialFill }));
    return node;
  }

  function texture(feature, bounds, severe = false) {
    const group = svgNode('g', { class: severe ? 'scene-ruin-texture scene-ruin-texture-severe' : 'scene-ruin-texture' });
    const isWood = feature?.material === 'wood' || feature?.material === 'fragile';
    const decalKey = isWood ? 'rubbleWood' : 'rubbleStone';
    const decalUrl = feature?.id !== 'scene-ground' ? resolveDecalUrl(decalKey) : null;
    if (decalUrl) {
      const bw = Math.max(0.8, bounds.maxX - bounds.minX);
      const bh = Math.max(0.8, bounds.maxY - bounds.minY);
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cy = (bounds.minY + bounds.maxY) / 2;
      const rng = makeRng(`${feature.id}:${severe ? 'sev' : 'nrm'}:rubble`);
      const size = Math.max(bw, bh) * (1.06 + rng() * 0.16);
      const angle = (rng() * 360).toFixed(1);
      const img = svgNode('image', {
        href: decalUrl, x: (cx - size / 2).toFixed(2), y: (cy - size / 2).toFixed(2),
        width: size.toFixed(2), height: size.toFixed(2),
        preserveAspectRatio: 'xMidYMid meet',
        transform: `rotate(${angle} ${cx.toFixed(2)} ${cy.toFixed(2)})`,
        opacity: severe ? '.88' : '.96',
        'data-decal-key': decalKey,
      });
      img.addEventListener('error', () => { group.setAttribute('data-ruin-asset-failed', 'true'); }, { once: true });
      group.append(img);
      return group;
    }
    // A static underlay remains visible if an optional map asset cannot be loaded.
    group.append(svgNode('rect', { x: bounds.minX, y: bounds.minY,
      width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY,
      fill: severe ? 'url(#scene-severe-ruin-texture)' : 'url(#scene-ruin-texture)' }));
    const resource = resolveRuinsResource(feature, mapPackage.artAssets, severe);
    if (resource) {
      const layout = ruinsImageLayout(feature, bounds, resource);
      const imageViewport = svgNode('svg', { x: layout.x, y: layout.y, width: layout.width, height: layout.height,
        viewBox: layout.viewBox, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
      const image = svgNode('image', { href: resource.url, x: 0, y: 0, width: layout.sourceWidth,
        height: layout.sourceHeight, preserveAspectRatio: 'none', 'data-rubble-variant': layout.variant });
      // A legacy/normal asset remains usable for severe damage, with the darker static underlay showing through.
      if (severe && resource.url === resolveRuinsResource(feature, mapPackage.artAssets)?.url) image.setAttribute('opacity', '.66');
      image.addEventListener('error', () => {
        imageViewport.setAttribute('visibility', 'hidden'); group.setAttribute('data-ruin-asset-failed', 'true');
      }, { once: true });
      imageViewport.append(image);
      group.append(imageViewport);
    }
    return group;
  }

  function removeRuin(id, retain = true) {
    const record = ruinRecords.get(id);
    if (!record) return;
    record.group.remove();
    for (const node of record.definitions) node.remove();
    const node = featureNode(id);
    node?.classList.remove('scene-destroyed');
    node?.removeAttribute('mask');
    for (const label of baseSvg.querySelectorAll('[data-label-for="' + CSS.escape(id) + '"]')) label.classList.remove('scene-label-destroyed');
    ruinRecords.delete(id);
    if (retain && inactiveRuinsLimit) {
      inactiveRuins.delete(id); inactiveRuins.set(id, record);
      while (inactiveRuins.size > inactiveRuinsLimit) inactiveRuins.delete(inactiveRuins.keys().next().value);
    }
  }

  function updateRuin(feature, damage, index, punchPolygons = []) {
    // Event IDs identify authority history, not pixels. Whole ordinary damage
    // does not need its old ordinary local hits in the display signature.
    const hasRubbleDecal = Boolean(resolveDecalUrl(feature?.material === 'wood' || feature?.material === 'fragile' ? 'rubbleWood' : 'rubbleStone'));
    const signature = JSON.stringify({ damage: { whole: damage.whole, severeWhole: damage.severeWhole,
      hits: damage.hits.filter(hit => !damage.whole || hit.severe)
        .map(hit => ({ polygon: hit.polygon, severe: hit.severe })) }, normal: resolveRuinsResource(feature, mapPackage.artAssets),
      severe: resolveRuinsResource(feature, mapPackage.artAssets, true), d: hasRubbleDecal, p: punchPolygons.length });
    const existing = ruinRecords.get(feature.id);
    if (existing?.signature === signature) { reusedObjectCount++; return; }
    const cached = inactiveRuins.get(feature.id);
    const reusable = cached?.signature === signature && !cached.group.querySelector('[data-ruin-asset-failed]');
    if (reusable) inactiveRuins.delete(feature.id);
    removeRuin(feature.id);
    if (reusable) {
      runtimeDefs.append(...cached.definitions); ruinsLayer.append(cached.group);
      const node = featureNode(feature.id);
      if (cached.whole) {
        node?.classList.add('scene-destroyed');
        for (const label of baseSvg.querySelectorAll('[data-label-for="' + CSS.escape(feature.id) + '"]')) label.classList.add('scene-label-destroyed');
      } else node?.setAttribute('mask', `url(#${cached.originalMaskId})`);
      ruinRecords.set(feature.id, cached); reusedObjectCount++;
      return;
    }
    const geometry = outline(feature);
    if (!geometry.bounds) return;
    const prefix = `scene-ruin-${index}`;
    const definitions = [];
    const group = svgNode('g', { class: 'scene-ruin', 'data-ruin-for': feature.id,
      'data-terrain-tag': feature.bridgeOverWater ? 'water' : 'rubble' });
    if (!hasRubbleDecal) {
      const clipping = svgNode('clipPath', { id: prefix + '-outline', clipPathUnits: 'userSpaceOnUse' });
      appendPolygonPaths(clipping, geometry.polygons, '#fff');
      definitions.push(clipping);
      group.setAttribute('clip-path', `url(#${prefix}-outline)`);
    }
    if (punchPolygons.length) {
      const punchMask = mask(prefix + '-punch', {
        minX: -mapPackage.width * 2, minY: -mapPackage.height * 2,
        maxX: mapPackage.width * 3, maxY: mapPackage.height * 3,
      }, '#fff');
      for (const poly of punchPolygons) appendPolygonPaths(punchMask, ruinsPolygons(poly), '#000');
      definitions.push(punchMask);
      group.setAttribute('mask', `url(#${prefix}-punch)`);
    }
    const skipRubble = feature.bridgeOverWater === true;
    const normal = (damage.severeWhole || skipRubble) ? null : texture(feature, geometry.bounds);
    if (!damage.whole) {
      if (normal) {
        const displayMask = mask(prefix + '-damage', geometry.bounds, '#000');
        for (const hit of damage.hits) appendPolygonPaths(displayMask, ruinsPolygons(hit.polygon), '#fff');
        definitions.push(displayMask);
        normal.setAttribute('mask', `url(#${prefix}-damage)`);
      }
      const originalMask = mask(prefix + '-original', {
        minX: -mapPackage.width * 4, minY: -mapPackage.height * 4,
        maxX: mapPackage.width * 5, maxY: mapPackage.height * 5,
      }, '#fff');
      for (const hit of damage.hits) appendPolygonPaths(originalMask, ruinsPolygons(hit.polygon), '#000');
      definitions.push(originalMask);
      featureNode(feature.id)?.setAttribute('mask', `url(#${prefix}-original)`);
    } else {
      featureNode(feature.id)?.classList.add('scene-destroyed');
      for (const label of baseSvg.querySelectorAll('[data-label-for="' + CSS.escape(feature.id) + '"]')) label.classList.add('scene-label-destroyed');
    }
    if (normal) group.append(normal);
    const severeHits = skipRubble ? [] : damage.hits.filter((hit) => hit.severe);
    if (!skipRubble && (damage.severeWhole || severeHits.length)) {
      const severe = texture(feature, geometry.bounds, true);
      if (!damage.severeWhole) {
        const severeMask = mask(prefix + '-severe', geometry.bounds, '#000');
        for (const hit of severeHits) appendPolygonPaths(severeMask, ruinsPolygons(hit.polygon), '#fff');
        definitions.push(severeMask);
        severe.setAttribute('mask', `url(#${prefix}-severe)`);
      }
      group.append(severe);
    }
    runtimeDefs.append(...definitions);
    ruinsLayer.append(group);
    ruinRecords.set(feature.id, { signature, group, definitions, whole: damage.whole,
      originalMaskId: prefix + '-original' });
    maskBuildCount++;
  }

  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  function makeRng(seed) {
    let a = hashSeed(String(seed || 'rim'));
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function ringBounds(ring) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of ring) {
      if (x < minX) minX = x; if (y < minY) minY = y;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: Math.max(0.5, maxX - minX), h: Math.max(0.5, maxY - minY) };
  }
  function resolveDecalUrl(key) {
    const decals = mapPackage.artAssets?.decals;
    if (!decals || typeof decals !== 'object') return null;
    const raw = decals[key];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }
  function appendCraterRimVfx(parent, eventId, poly, damageType, isSlab = false) {
    const dt = String(damageType || '').toLowerCase();
    const g = svgNode('g', {
      class: `scene-rim-vfx scene-rim-${dt || 'default'}${isSlab ? ' scene-rim-slab' : ''}`,
      'data-rim-event': eventId || '',
      'data-damage-type': dt || 'default',
      'pointer-events': 'none',
    });
    const rng = makeRng(`${eventId || 'evt'}:${dt}:${isSlab ? 'slab' : 'ground'}`);
    const decalKey = isSlab ? 'slabBreach' : (dt || 'craterRim');
    const decalUrl = resolveDecalUrl(decalKey) || (!isSlab ? resolveDecalUrl('craterRim') : null);
    for (const rings of ruinsPolygons(poly)) {
      const outer = rings[0];
      if (!outer || outer.length < 3) continue;
      if (decalUrl) {
        const b = ringBounds(outer);
        const scale = 1.24 + rng() * 0.14;
        const angle = (rng() * 360).toFixed(1);
        const dw = b.w * scale;
        const dh = b.h * scale;
        g.append(svgNode('image', {
          href: decalUrl,
          x: (b.cx - dw / 2).toFixed(2),
          y: (b.cy - dh / 2).toFixed(2),
          width: dw.toFixed(2),
          height: dh.toFixed(2),
          preserveAspectRatio: 'xMidYMid meet',
          transform: `rotate(${angle} ${b.cx.toFixed(2)} ${b.cy.toFixed(2)})`,
          opacity: isSlab ? '.95' : '.92',
          'data-decal-key': decalKey,
          ...(dt === 'fire' ? { class: 'scene-rim-ember' } : {}),
        }));
      } else {
        // Fallback: restrained dark inner cut shadow only (zero procedural fire/ice/acid/debris shapes).
        const d = ruinsPath(rings);
        const unit = Math.max(0.08, Math.min(2.2, (mapPackage.width || 36) / 140));
        g.append(svgNode('path', {
          d, fill: 'none', stroke: isSlab ? '#120a05' : '#231a12',
          'stroke-opacity': isSlab ? '.84' : '.52',
          'stroke-width': (unit * (isSlab ? 2.6 : 1.8)).toFixed(2),
          'stroke-linejoin': 'round',
        }));
      }
    }
    parent.append(g);
  }

  function updateCraters(craters, depthBands = [], l1Regions = []) {
    const l1Sig = JSON.stringify(l1Regions.map((r) => ({ id: r.eventId, dt: r.damageType || '', polygon: r.polygon })));
    if (l1Record?.signature !== l1Sig) {
      l1Record?.group.remove(); l1Record = null;
      if (l1Regions.length) {
        const g = svgNode('g', { class: 'scene-scorch-l1', 'data-layer-tier': 'L1', 'data-scorch-regions': l1Regions.length });
        for (const r of l1Regions) appendPolygonPaths(g, ruinsPolygons(r.polygon), 'url(#scene-l1-scorch-texture)');
        ruinsLayer.insertBefore(g, runtimeDefs.nextSibling);
        l1Record = { signature: l1Sig, group: g };
      }
    }
    const signature = JSON.stringify({
      c: craters.map((crater) => ({ id: crater.eventId, dt: crater.damageType || '', polygon: crater.polygon })),
      d: depthBands.filter((b) => b.hitCount >= 2).map((b) => ({ n: b.hitCount, p: b.polygon })),
    });
    if (craterRecord?.signature === signature) return;
    craterRecord?.group.remove(); craterRecord?.rim?.remove(); craterRecord?.mask.remove(); craterRecord = null;
    if (!craters.length) return;
    // One map-aligned image and one union mask prevent overlapping crater decals from darkening.
    const bounds = { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height };
    const displayMask = mask('scene-craters-mask', bounds, '#000');
    for (const crater of craters) appendPolygonPaths(displayMask, ruinsPolygons(crater.polygon), '#fff');
    const group = svgNode('g', { class: 'scene-crater', 'data-layer-tier': 'L0', 'data-crater-regions': craters.length,
      mask: 'url(#scene-craters-mask)' });
    const craterBaseUrl = resolveDecalUrl('craterBase');
    if (craterBaseUrl) {
      for (const crater of craters) {
        const rng = makeRng(`${crater.eventId || 'c'}:base`);
        for (const rings of ruinsPolygons(crater.polygon)) {
          if (!rings[0] || rings[0].length < 3) continue;
          const b = ringBounds(rings[0]);
          const sz = Math.max(b.w, b.h) * (1.18 + rng() * 0.14);
          const ang = (rng() * 360).toFixed(1);
          group.append(svgNode('image', {
            href: craterBaseUrl, x: (b.cx - sz / 2).toFixed(2), y: (b.cy - sz / 2).toFixed(2),
            width: sz.toFixed(2), height: sz.toFixed(2), preserveAspectRatio: 'xMidYMid meet',
            transform: `rotate(${ang} ${b.cx.toFixed(2)} ${b.cy.toFixed(2)})`, 'data-decal-key': 'craterBase',
          }));
        }
      }
    } else {
      group.append(texture({ id: 'scene-ground', category: 'terrain', ruinStyle: 'terrain' }, bounds, true));
    }
    // L0 深坑连续加深：hitCount >= 2 叠加递增暗化遮罩与内缘等高阴影（零额外贴图）
    for (const band of depthBands) {
      if (!band || band.hitCount < 2) continue;
      const shadeOpacity = Math.min(0.68, 0.22 * (band.hitCount - 1));
      const depthGroup = svgNode('g', { class: 'scene-crater-depth', 'data-depth-hits': band.hitCount, 'data-depth-ft': band.depthFeet });
      for (const rings of ruinsPolygons(band.polygon)) {
        depthGroup.append(svgNode('path', {
          d: ruinsPath(rings), fill: '#120e0a', 'fill-opacity': shadeOpacity.toFixed(2),
          stroke: '#0b0806', 'stroke-opacity': Math.min(0.8, shadeOpacity + 0.18).toFixed(2),
          'stroke-width': Math.min(6, 1.5 * band.hitCount), 'fill-rule': 'evenodd', 'clip-rule': 'evenodd',
        }));
      }
      group.append(depthGroup);
    }
    const rimGroup = svgNode('g', { class: 'scene-crater-rims', 'data-rim-count': craters.length, 'pointer-events': 'none' });
    for (const crater of craters) appendCraterRimVfx(rimGroup, crater.eventId, crater.polygon, crater.damageType, false);
    runtimeDefs.append(displayMask);
    ruinsLayer.insertBefore(group, runtimeDefs.nextSibling);
    ruinsLayer.insertBefore(rimGroup, group.nextSibling);
    craterRecord = { signature, group, rim: rimGroup, mask: displayMask };
    maskBuildCount++;
  }

  function updateFloods(scene) {
    const liquids = mapPackage.liquidBodies || [];
    // Without a liquid source no feature can flood. Retain the shared
    // derivation (including scale validation) without its unused feature scan.
    const floodFeatures = Array.isArray(liquids) && liquids.length === 0 ? [] : mapPackage.features || [];
    const regions = deriveFloodRegions(scene, liquids, floodFeatures,
      mapPackage.floodRules || {}, mapPackage.metersPerUnit ?? 1, mapPackage.terrainElevationZones || []);
    const active = new Set(regions.map((region) => region.id));
    for (const [id, record] of floodRecords) if (!active.has(id)) { record.group.remove(); floodRecords.delete(id); }
    for (const region of regions) {
      const signature = JSON.stringify(region);
      const old = floodRecords.get(region.id);
      if (old?.signature === signature) continue;
      old?.group.remove();
      const group = svgNode('g', { class: `scene-flood scene-flood-${region.kind}${previousEvents && !old ? ' scene-flood-new' : ''}`,
        'data-flood-for': region.id, 'data-terrain-tag': 'flooded' });
      for (const rings of ruinsPolygons(region.polygon)) {
        if (rings.length === 1) group.append(svgNode('polygon', { points: rings[0].map((point) => point.join(',')).join(' '),
          fill: 'url(#scene-flood-depth)', stroke: '#2c5f72', 'stroke-opacity': '.65', 'stroke-width': '1.6' }));
        else {
          for (const rp of [rings]) group.append(svgNode('path', {
            d: ruinsPath(rp), fill: 'url(#scene-flood-depth)', stroke: '#2c5f72', 'stroke-opacity': '.65', 'stroke-width': '1.6',
            'fill-rule': 'evenodd', 'clip-rule': 'evenodd',
          }));
        }
      }
      if (region.kind === 'inlet' && Array.isArray(region.flowLine)) group.append(svgNode('path', {
        d: `M ${region.flowLine[0][0]} ${region.flowLine[0][1]} L ${region.flowLine[1][0]} ${region.flowLine[1][1]}`,
        class: 'scene-flood-flow-line', pathLength: 1,
      }));
      floodLayer.append(group);
      floodRecords.set(region.id, { signature, group });
    }
  }

  function updatePreview() {
    const preview = getDamagePreview?.();
    const next = new Set(preview?.featureIds || [...(preview?.objectIds || []), ...(preview?.clipHits || []).map((hit) => hit.featureId)]);
    for (const id of previousPreviewIds) if (!next.has(id)) featureNode(id)?.classList.remove('preview-hit');
    for (const id of next) if (!previousPreviewIds.has(id)) featureNode(id)?.classList.add('preview-hit');
    previousPreviewIds = next;
  }

  function registerFloorTexture(floor) {
    const ref = resolveFloorBaseImageRef(floor);
    if (!ref) return null;
    if (!floorTextureRegistry.has(ref)) {
      floorTextureRegistry.set(ref, { ref, floors: new Set([floor.id]) });
    } else {
      floorTextureRegistry.get(ref).floors.add(floor.id);
    }
    return floorTextureRegistry.get(ref);
  }

  function applyBreachRimOverlay(kind, targetGroup, floorId, hits) {
    const isRoof = kind === 'roof';
    const className = isRoof ? 'scene-roof-breach-rim' : 'scene-slab-breach-rim';
    const existing = isRoof ? roofBreachOverlay : slabBreachOverlay;
    if (existing) existing.remove();
    if (!hits.length || !targetGroup?.parentNode) {
      if (isRoof) roofBreachOverlay = null;
      else slabBreachOverlay = null;
      return;
    }
    const overlay = svgNode('g', {
      class: className,
      'data-breach-floor': floorId,
      'data-breach-count': hits.length,
      'pointer-events': 'none',
    });
    for (const hit of hits) {
      appendCraterRimVfx(overlay, hit.id || hit.eventId, hit.polygon, hit.damageType, !isRoof);
      if (isRoof) {
        for (const rings of ruinsPolygons(hit.polygon)) {
          const d = ruinsPath(rings);
          overlay.append(svgNode('path', { d, fill: 'none', stroke: '#7a4d32', 'stroke-width': '0.16', 'stroke-linejoin': 'round', opacity: '0.88' }));
        }
      }
    }
    targetGroup.parentNode.insertBefore(overlay, targetGroup.nextSibling);
    if (isRoof) roofBreachOverlay = overlay;
    else slabBreachOverlay = overlay;
  }

  function applySlabMask(floorId, floorGroup, slabHitsForFloor) {
    const maskId = `scene-slab-mask-${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const existing = slabMaskRecords.get(floorId);
    if (!slabHitsForFloor.length) {
      if (existing) { existing.node.remove(); slabMaskRecords.delete(floorId); }
      floorGroup.removeAttribute('mask');
      applyBreachRimOverlay('slab', floorGroup, floorId, []);
      return;
    }
    const sig = JSON.stringify(slabHitsForFloor.map((h) => ({ id: h.id, p: h.polygon })));
    if (existing?.sig !== sig) {
      if (existing) existing.node.remove();
      const bounds = { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height };
      const maskNode = mask(maskId, bounds, '#fff');
      for (const hit of slabHitsForFloor) {
        appendPolygonPaths(maskNode, ruinsPolygons(hit.polygon), '#000');
      }
      runtimeDefs.append(maskNode);
      slabMaskRecords.set(floorId, { sig, node: maskNode });
    }
    floorGroup.setAttribute('mask', `url(#${maskId})`);
    applyBreachRimOverlay('slab', floorGroup, floorId, slabHitsForFloor);
  }

  function applyRoofMask(floorId, roofGroup, zones, hiddenZoneIds, roofBreachesForFloor = [], peekPolygonsForFloor = []) {
    const maskId = `scene-roof-mask-${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const existing = roofMaskRecords.get(floorId);
    const hiddenForFloor = zones.filter((z) => z.floorId === floorId && hiddenZoneIds.has(z.id));
    const totalForFloor = zones.filter((z) => z.floorId === floorId);

    // 1F observer auto-hide lifts the whole zone/roof; distinct from localized roof breaches and peek cuts.
    if (totalForFloor.length > 0 && hiddenForFloor.length >= totalForFloor.length) {
      if (existing) { existing.node.remove(); roofMaskRecords.delete(floorId); }
      roofGroup.removeAttribute('mask');
      applyBreachRimOverlay('roof', roofGroup, floorId, []);
      if (roofGroup.style) { roofGroup.style.display = 'none'; roofGroup.style.pointerEvents = 'none'; }
      return;
    }

    if (roofGroup.style) { roofGroup.style.display = ''; roofGroup.style.opacity = '1'; roofGroup.style.pointerEvents = 'none'; }

    if (!hiddenForFloor.length && !roofBreachesForFloor.length && !peekPolygonsForFloor.length) {
      if (existing) { existing.node.remove(); roofMaskRecords.delete(floorId); }
      roofGroup.removeAttribute('mask');
      applyBreachRimOverlay('roof', roofGroup, floorId, []);
      return;
    }

    const sig = JSON.stringify({
      z: hiddenForFloor.map((z) => z.id).sort(),
      b: roofBreachesForFloor.map((b) => ({ id: b.id, p: b.polygon })),
      p: peekPolygonsForFloor.map((p) => p.rings || p),
    });
    if (existing?.sig !== sig) {
      if (existing) existing.node.remove();
      const bounds = { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height };
      const maskNode = mask(maskId, bounds, '#fff');
      for (const zone of hiddenForFloor) {
        appendPolygonPaths(maskNode, [zone.polygon], '#000');
      }
      for (const breach of roofBreachesForFloor) {
        appendPolygonPaths(maskNode, ruinsPolygons(breach.polygon), '#000');
      }
      for (const peek of peekPolygonsForFloor) {
        const rings = peek?.rings || (Array.isArray(peek?.[0]?.[0]) ? peek : [peek]);
        if (rings?.length) appendPolygonPaths(maskNode, [rings], '#000');
      }
      runtimeDefs.append(maskNode);
      roofMaskRecords.set(floorId, { sig, node: maskNode });
    }
    roofGroup.setAttribute('mask', `url(#${maskId})`);
    applyBreachRimOverlay('roof', roofGroup, floorId, roofBreachesForFloor);
  }

  function ensureBreachClip(floorId, polygons) {
    const clipId = `scene-breach-clip-${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const existing = breachClipRecords.get(floorId);
    if (!polygons.length) {
      if (existing) { existing.node.remove(); breachClipRecords.delete(floorId); }
      return null;
    }
    const sig = JSON.stringify(polygons);
    if (existing?.sig !== sig) {
      if (existing) existing.node.remove();
      const clipNode = svgNode('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' });
      for (const poly of polygons) {
        for (const rings of ruinsPolygons(poly)) {
          clipNode.append(svgNode('path', { d: ruinsPath(rings) }));
        }
      }
      runtimeDefs.append(clipNode);
      breachClipRecords.set(floorId, { sig, node: clipNode });
    }
    return clipId;
  }

  function updateFloorLayers() {
    if (!hasMultiFloorStack(mapPackage)) return;
    const floorState = getFloorViewState?.() || {};
    const activeFloorId = floorState.activeFloorId || primaryFloorId(mapPackage);
    const roofMode = floorState.roofMode || 'auto';
    const hiddenZoneIds = floorState.hiddenZoneIds instanceof Set
      ? floorState.hiddenZoneIds
      : new Set(Array.isArray(floorState.hiddenZoneIds) ? floorState.hiddenZoneIds : []);
    const breachSig = JSON.stringify({
      s: latestFloorSlabHits.map((h) => h.id),
      r: latestRoofBreaches.map((b) => b.id),
    });
    const peekPolygons = Array.isArray(floorState.peekPolygons) ? floorState.peekPolygons : [];
    const peekSig = peekPolygons.length ? JSON.stringify(peekPolygons.map((p) => p.rings || p)) : '';
    const sig = `${activeFloorId}|${roofMode}|${[...hiddenZoneIds].sort().join(',')}|${breachSig}|p:${peekSig}`;
    if (sig === previousFloorSignature) return;
    previousFloorSignature = sig;

    const floors = listMapFloors(mapPackage);
    const activeFloor = resolveFloorRecord(mapPackage, activeFloorId);
    const isUpperInterior = Boolean(activeFloor && !activeFloor.isRoof && activeFloor.kind !== 'roof' && Number(activeFloor.floorIndex || 0) > 0);
    const isViewingRoof = Boolean(activeFloor && (activeFloor.isRoof || activeFloor.kind === 'roof'));
    const mountedIds = computeMountedFloorIds(mapPackage, activeFloorId, 1);
    const zones = listRoofAutoHideZones(mapPackage);
    const primaryId = primaryFloorId(mapPackage);
    const activeSlabHits = latestFloorSlabHits.filter((h) => h.floorId === activeFloorId);
    const revealedBySlabDrop = new Set(activeSlabHits.map((h) => h.createsDropTo));
    const activeRoofBreaches = isViewingRoof ? latestRoofBreaches : [];
    const revealedByRoofBreach = new Set(activeRoofBreaches.map((b) => b.belowFloorId));
    const revealedClipPolygons = new Map();
    for (const hit of activeSlabHits) {
      const target = hit?.createsDropTo;
      if (!target || target === activeFloorId || !Array.isArray(hit.polygon)) continue;
      if (!revealedClipPolygons.has(target)) revealedClipPolygons.set(target, []);
      revealedClipPolygons.get(target).push(hit.polygon);
    }
    for (const breach of activeRoofBreaches) {
      const target = breach?.belowFloorId;
      if (!target || target === activeFloorId || !Array.isArray(breach.polygon)) continue;
      if (!revealedClipPolygons.has(target)) revealedClipPolygons.set(target, []);
      revealedClipPolygons.get(target).push(breach.polygon);
    }
    const revealedClipIds = new Map();
    for (const floor of floors) {
      const polys = revealedClipPolygons.get(floor.id) || [];
      const clipId = ensureBreachClip(floor.id, polys);
      if (clipId) revealedClipIds.set(floor.id, clipId);
    }

    const l2Layer = baseSvg.querySelector('#layer-l2');
    if (l2Layer?.style) {
      l2Layer.style.filter = isUpperInterior ? 'brightness(0.68) saturate(0.85)' : '';
    }

    for (const feature of mapPackage.features || []) {
      const fNode = featureNode(feature.id);
      if (!fNode?.style) continue;
      const fFloorId = typeof feature.floorId === 'string' && feature.floorId.trim()
        ? feature.floorId.trim()
        : primaryId;
      if (fFloorId === activeFloorId) {
        fNode.style.display = '';
        fNode.style.pointerEvents = '';
        fNode.removeAttribute('clip-path');
      } else if (revealedClipIds.has(fFloorId)) {
        fNode.style.display = '';
        fNode.style.pointerEvents = 'none';
        fNode.setAttribute('clip-path', `url(#${revealedClipIds.get(fFloorId)})`);
      } else {
        fNode.style.display = 'none';
        fNode.style.pointerEvents = 'none';
        fNode.removeAttribute('clip-path');
      }
    }

    const labelsLayer = baseSvg.querySelector('#layer-labels');
    for (const floor of floors) {
      registerFloorTexture(floor);
      const groupId = `layer-floor-${floor.id}`;
      const group = baseSvg.querySelector(`#${CSS.escape(groupId)}`) || detachedFloorGroups.get(floor.id) || null;
      if (!group) continue;

      const isRoof = floor.isRoof === true || floor.kind === 'roof';
      if (!isRoof && !mountedIds.has(floor.id)) {
        if (group.parentNode) {
          floorGroupAnchors.set(floor.id, group.parentNode);
          group.remove();
          detachedFloorGroups.set(floor.id, group);
        }
        continue;
      }

      if (!group.parentNode && detachedFloorGroups.has(floor.id)) {
        const parent = floorGroupAnchors.get(floor.id) || baseSvg;
        const anchor = isRoof ? labelsLayer : (baseSvg.querySelector('#layer-l4') || labelsLayer);
        if (anchor && anchor.parentNode === parent) parent.insertBefore(group, anchor);
        else parent.append(group);
        detachedFloorGroups.delete(floor.id);
      }

      if (isRoof) {
        const roofBreachesForFloor = latestRoofBreaches.filter((b) => b.floorId === floor.id);
        const peekForFloor = peekPolygons.filter((p) => !p.floorId || p.floorId === floor.id);
        if (roofMode === 'show-roof' || isViewingRoof) {
          applyRoofMask(floor.id, group, zones, new Set(), roofBreachesForFloor, []);
        } else if (roofMode === 'reveal-interior' || isUpperInterior) {
          applyBreachRimOverlay('roof', group, floor.id, []);
          if (group.style) { group.style.display = 'none'; group.style.pointerEvents = 'none'; }
          group.removeAttribute('mask');
        } else {
          applyRoofMask(floor.id, group, zones, hiddenZoneIds, roofBreachesForFloor, peekForFloor);
        }
      } else if (floor.id === activeFloorId) {
        const slabHitsForFloor = latestFloorSlabHits.filter((h) => h.floorId === floor.id);
        if (group.style) { group.style.display = ''; group.style.opacity = '1'; group.style.pointerEvents = ''; }
        applySlabMask(floor.id, group, slabHitsForFloor);
      } else if (revealedBySlabDrop.has(floor.id) || revealedByRoofBreach.has(floor.id)) {
        if (group.style) { group.style.display = ''; group.style.opacity = '1'; group.style.pointerEvents = 'none'; }
        applySlabMask(floor.id, group, latestFloorSlabHits.filter((h) => h.floorId === floor.id));
      } else {
        applySlabMask(floor.id, group, []);
        if (group.style) { group.style.display = 'none'; group.style.pointerEvents = 'none'; }
      }
    }
  }

  function renderScene() {
    if (destroyed) return;
    renderCount++;
    lastDamagedFeatureVisits = 0;
    ensureLayers();
    const events = getSceneEvents?.() || [];
    const unchanged = previousAssets === mapPackage.artAssets && (events === previousEvents || (previousEvents && events.length === previousEvents.length
      && events.every((event, index) => event === previousEvents[index])));
    if (!unchanged) {
      const scene = deriveSceneState(events);
      const activeEventIds = new Set(scene.activeSceneEventIds);
      const severity = new Map(events.filter((event) => activeEventIds.has(event.id ?? event.eventId))
        .map((event) => [event.id ?? event.eventId, event.areaSnapshot?.severeDamage === true]));
      const wholeSeverity = new Map();
      for (const event of events) {
        const id = event.id ?? event.eventId;
        if (!activeEventIds.has(id)) continue;
        const type = String(event.type).toLowerCase();
        if (type === 'reset') { wholeSeverity.clear(); continue; }
        if (type === 'restore') {
          for (const featureId of event.featureIds || []) wholeSeverity.delete(featureId);
          continue;
        }
        if (type === 'damage') for (const featureId of event.objectIds || []) {
          wholeSeverity.set(featureId, wholeSeverity.get(featureId) === true || severity.get(id) === true);
        }
      }
      const damage = new Map();
      for (const id of scene.destroyedObjectIds) damage.set(id, { whole: true, severeWhole: wholeSeverity.get(id) === true, hits: [] });
      const craterEventIds = new Set(scene.craterRegions.map((crater) => crater.eventId));
      for (const hit of scene.clipHits) {
        const feature = featureById.get(hit.featureId);
        if (!feature || (feature.severeOnly && craterEventIds.has(hit.eventId))) continue;
        if (!damage.has(hit.featureId)) damage.set(hit.featureId, { whole: false, severeWhole: false, hits: [] });
        damage.get(hit.featureId).hits.push({ eventId: hit.eventId, polygon: hit.polygon,
          severe: feature.severeOnly === true || severity.get(hit.eventId) === true });
      }
      const punchPolygons = [
        ...scene.craterRegions.map((c) => c.polygon),
        ...(scene.l1Regions || []).map((r) => r.polygon),
      ];
      for (const id of ruinRecords.keys()) if (!damage.has(id)) removeRuin(id);
      const affected = [...damage].filter(([id]) => featureById.has(id))
        .sort(([left], [right]) => featureIndexById.get(left) - featureIndexById.get(right));
      for (const [id, record] of affected) {
        lastDamagedFeatureVisits++;
        updateRuin(featureById.get(id), record, featureIndexById.get(id), punchPolygons);
      }
      updateCraters(scene.craterRegions, scene.l0DepthBands || [], scene.l1Regions || []);
      updateFloods(scene);
      latestFloorSlabHits = scene.floorSlabHits || [];
      latestRoofBreaches = scene.roofBreaches || [];
      previousEvents = [...events];
      previousAssets = mapPackage.artAssets;
    }
    updateFloorLayers();
    updatePreview();
  }

  function render() {
    if (destroyed) return;
    const start = performance.now();
    try { renderScene(); }
    finally { lastRenderMs = performance.now() - start; maxRenderMs = Math.max(maxRenderMs, lastRenderMs); }
  }

  function reset() {
    for (const id of [...ruinRecords.keys()]) removeRuin(id, false);
    inactiveRuins.clear();
    for (const [, rec] of roofMaskRecords) rec.node.remove();
    roofMaskRecords.clear();
    for (const [, rec] of slabMaskRecords) rec.node.remove();
    slabMaskRecords.clear();
    for (const [, rec] of breachClipRecords) rec.node.remove();
    breachClipRecords.clear();
    roofBreachOverlay?.remove(); roofBreachOverlay = null;
    slabBreachOverlay?.remove(); slabBreachOverlay = null;
    latestFloorSlabHits = [];
    latestRoofBreaches = [];
    for (const [fid, group] of detachedFloorGroups) {
      const parent = floorGroupAnchors.get(fid) || baseSvg;
      parent.append(group);
    }
    detachedFloorGroups.clear();
    floorGroupAnchors.clear();
    floorTextureRegistry.clear();
    previousFloorSignature = '';
    const l2Layer = baseSvg.querySelector('#layer-l2');
    if (l2Layer?.style) l2Layer.style.filter = '';
    for (const [id, node] of featureNodes) {
      node?.classList.remove('preview-hit', 'scene-destroyed'); node?.removeAttribute('mask'); node?.removeAttribute('clip-path');
      if (node?.style) { node.style.display = ''; node.style.pointerEvents = ''; }
      for (const label of baseSvg.querySelectorAll('[data-label-for="' + CSS.escape(id) + '"]')) label.classList.remove('scene-label-destroyed');
    }
    baseSvg.querySelector('#layer-damage')?.replaceChildren();
    ruinsLayer?.replaceChildren(); floodLayer?.replaceChildren();
    craterRecord = null; l1Record = null; runtimeDefs = null; ruinsLayer = null; floodLayer = null;
    featureNodes.clear(); floodRecords.clear(); previousEvents = null; previousAssets = null; previousPreviewIds.clear();
    featureGeometry = new WeakMap(); cachedFeatureGeometry = 0;
  }

  function dispose() { reset(); destroyed = true; }
  return { render, reset, dispose, getDiagnostics: () => ({ renders: renderCount,
    ruinObjects: ruinRecords.size, craterObjects: craterRecord ? 1 : 0, floodObjects: floodRecords.size,
    maskBuilds: maskBuildCount, reusedObjects: reusedObjectCount, lastRenderMs, maxRenderMs, lastDamagedFeatureVisits,
    cachedFeatureGeometry, cachedNodes: featureNodes.size, ruinObjectsLimit: featureById.size,
    inactiveRuins: inactiveRuins.size, inactiveRuinsLimit,
    detachedFloorGroups: detachedFloorGroups.size, floorTextureCount: floorTextureRegistry.size,
    largestRuinVersions: Math.max(0, ...[...featureById.keys()].map(id => Number(ruinRecords.has(id)) + Number(inactiveRuins.has(id)))),
    cachedNodesLimit: featureById.size, featureGeometryLimit: featureById.size, craterObjectsLimit: 1 }) };
}
