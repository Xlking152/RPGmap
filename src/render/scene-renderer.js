import {indexOpenings,unsupportedOpenings} from '../engine/opening-support.js';
import { throughWallOpening } from '../engine/opening-frame.js';
import { drawOpening, openingSkin, projectDoorWear } from '../interaction/opening-art.js';
import { mapArt } from './map-art.js';
import { createFieldLayer } from '../effects/terrain-fields.js';
import { createTerrainRims } from '../effects/terrain-rims.js';
import { deriveFloodRegions, deriveSceneState } from '../engine/state.js';
import { pointInPolygon, polygonIntersection, polygonUnion } from '../engine/geometry.js';
import { ruinsResources, resolveRuinsResource, ruinsBounds, ruinsImageLayout, ruinsPath, ruinsPolygons } from './ruins-geometry.js';
import {
  computeMountedFloorIds,
  hasMultiFloorStack,
  listMapFloors,
  listRoofAutoHideZones,
  primaryFloorId,
  resolveFloorBaseImageRef,
  resolveFloorRecord,
} from '../engine/floors.js';

// These are the reserved fallback files written by standard-assembly. Keep
// author tiles, baked ruin surfaces and regional overlays intact.
const stockDamage = url => /(?:^|\/)assets\/(?:crater-l0|ruins-l1|scorch-l1|ruins-default)\.svg$/i.test(url);
const SVG_NS = 'http://www.w3.org/2000/svg';

import { prepareRoomDetails } from './room-details.js';

export function createSceneRenderer({ map = null, baseSvg, mapPackage, getSceneEvents, getDamagePreview, getFloorViewState = null, getFields, getLights, restrictFields, allowRoomWarm }) {
  if (!baseSvg) throw new Error('场景渲染器缺少底图 SVG');
  if (!mapPackage) throw new Error('场景渲染器缺少地图包');
  const doc = baseSvg.ownerDocument;
  // Match the flight identity used by walkingRoute. Old floor connectors
  // have no feature, so both views belong to their shared stair proxy.
  const flights = new Set();
  for (const s of mapPackage.portals || []) if (s.stair) flights.add(s.stairFeatureId || 'stair:' + s.id);
  const landings = flights.size ? [...baseSvg.querySelectorAll('[data-landing-for]')]
    .filter(node => flights.has(node.getAttribute('data-landing-for')) && node.getAttribute('display') !== 'none') : [];
  // Keep references before prepareRoomDetails detaches off-screen interiors.
  const lamps = mapPackage.lights?.length ? [...baseSvg.querySelectorAll('[data-lamp-for]')] : [];
  const featureNodes = new Map();
  if (hasMultiFloorStack(mapPackage)) {
    // Index before Leaflet adopts the XML. Querying the old owner document
    // after adoption otherwise degenerates into one SVG scan per feature.
    for (const node of baseSvg.querySelectorAll('[data-feature-id]')) {
      const id=node.getAttribute('data-feature-id');
      if (id && !featureNodes.has(id)) {
        featureNodes.set(id,node);
        node.classList.add('scene-feature');
      }
    }
  }
  const roomDetails = prepareRoomDetails(baseSvg,mapPackage,map,allowRoomWarm,featureNodes);
  const surfaces = mapPackage.independentSurfaceArt === true && baseSvg.querySelector('#editor-surfaces');
  // Until Leaflet's first view the SVG still belongs to a detached XML document.
  let fields,fieldState;
  const rims = map ? createTerrainRims({ doc: map.getContainer().ownerDocument, map, mapPackage }) : null;
  let lastCommitted = [];
  const featureById = new Map((mapPackage.features || []).map((feature) => [feature.id, feature]));
  // SVG mask IDs use the package's stable feature order, independently of the
  // order in which damage events arrive or individual objects are restored.
  const openingsByHost=indexOpenings(mapPackage);
  const featureIndexById = new Map([...featureById.keys()].map((id, index) => [id, index]));
  const featureLabels = new Map();
  for (const label of baseSvg.querySelectorAll('[data-label-for]')) {
    const id = label.getAttribute('data-label-for');
    if (!featureLabels.has(id)) featureLabels.set(id, []);
    featureLabels.get(id).push(label);
  }
  let featureGeometry = new WeakMap();
  const ruinRecords = new Map();
  const inactiveRuins = new Map();
  const inactiveRuinsLimit = Math.min(512, featureById.size);
  const floodRecords = new Map();
  let floodKey = null;
  let punchMask = null;
  let punchKey = null;
  let surfaceCutMask = null, columnCutMask = null, terrainCutMask = null;
  let surfaceCutKey = null;
  let surfaceCuts = [];
  const surfaceMarks = new Map();
  let physicalIds = new Set();
  const detachedFloorGroups = new Map();
  const floorGroupAnchors = new Map();
  const floorTextureRegistry = new Map();
  const roofMaskRecords = new Map();
  const slabMaskRecords = new Map();
  const breachClipRecords = new Map();
  const breachRims = new Map(), floorGroups = new Map(), featuresByFloor = new Map();
  let floorZones, visibleFloors, labelsLayer, l2Layer, structuresLayer;
  let latestFloorSlabHits = [];
  let latestRoofBreaches = [];
  let latestBreachSignature = '';
  let previousFloorSignature = '';
  let previousPeekSignature = '';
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

  // Some legacy packages printed one continuous wall underneath every door.
  // Cut the print once, not the feature node: upper floors and damage masks
  // still own its outer clip-path. Wall scratches must respect the same cut.
  const wallPrints = new Map();
  function prepareWallPrints() {
    const apertures = new Map();
    for (const feature of featureById.values()) {
      const { interaction, geometry } = feature;
      if (!['door','window'].includes(interaction?.kind)) continue;
      const wall = featureById.get(interaction.hostFeatureId);
      if (wall?.category !== 'wall' || feature.floorId !== wall.floorId || !geometry?.points?.length) continue;
      const hole = throughWallOpening(geometry.points, wall.geometry?.points, interaction.widthEdgeFirst) || geometry.points;
      const other = apertures.get(wall.id);
      apertures.set(wall.id, other ? polygonUnion(other, hole) : hole);
    }
    for (const [id, holes] of apertures) {
      const wall = featureNode(id);
      if (wall?.localName !== 'g' || wall.hasAttribute('transform')) continue;
      const ref = 'scene-openings-' + featureIndexById.get(id);
      const cut = svgNode('clipPath', {id:ref,clipPathUnits:'userSpaceOnUse'});
      const d = 'M-1 -1H' + (mapPackage.width+1) + 'V' + (mapPackage.height+1) + 'H-1Z' +
        ruinsPolygons(holes).map(ruinsPath).join('');
      cut.append(svgNode('path',{d,'clip-rule':'evenodd'}));
      runtimeDefs.append(cut);
      const art = svgNode('g', {'clip-path':'url(#'+ref+')'});
      art.append(...wall.childNodes);
      wall.append(art);
      wallPrints.set(id,art);
    }
  }

  function ensureLayers() {
    if (ruinsLayer) return;
    ruinsLayer = baseSvg.querySelector('#layer-scene-ruins');
    if (!ruinsLayer) {
      ruinsLayer = svgNode('g', { id: 'layer-scene-ruins', 'data-layer': 'scene-ruins', 'pointer-events': 'none' });
      const before = surfaces || baseSvg.querySelector('#layer-destructible') || baseSvg.querySelector('#layer-l4') ||
        baseSvg.querySelector('[data-layer="structure"]') || baseSvg.querySelector('#layer-labels');
      if (before) before.parentNode.insertBefore(ruinsLayer,before);
      else baseSvg.append(ruinsLayer);
    }
    floodLayer = baseSvg.querySelector('#layer-flood');
    if (!floodLayer) {
      floodLayer = svgNode('g', { id: 'layer-flood', 'data-layer': 'flood' });
      ruinsLayer.parentNode.insertBefore(floodLayer, ruinsLayer.nextSibling);
    }
    // A small tactical map fits in a few independent compositor surfaces.
    // Leave larger and regional maps under the browser's own memory policy.
    if (hasMultiFloorStack(mapPackage) && mapPackage.width * mapPackage.height * (32 ** 2) <= 2_000_000) {
      baseSvg.setAttribute('data-retain-floor-art', 'true');
    }
    runtimeDefs = svgNode('defs', { id: 'scene-runtime-defs' });
    ruinsLayer.append(runtimeDefs);
    prepareWallPrints();
  }

  function damageTile(severe = false) {
    const id = severe ? 'scene-severe-ruin-texture' : 'scene-ruin-texture';
    if (!runtimeDefs.querySelector('#' + id)) {
      const size = 4 * (mapPackage.gridSizeMeters || 1.5) / (mapPackage.metersPerUnit || 1);
      const box = { width: size, height: size };
      const pattern = svgNode('pattern', { id, patternUnits: 'userSpaceOnUse', ...box });
      pattern.append(svgNode('rect', { ...box, fill: severe ? '#463928' : '#81705a' }),
        svgNode('image', { ...box, href: severe ? mapArt.crater : mapArt.rubble, preserveAspectRatio: 'none' }));
      runtimeDefs.append(pattern);
    }
    return 'url(#' + id + ')';
  }

  function standardFill(id, severe = false) {
    const pattern = baseSvg.querySelector('#' + id);
    if (!pattern) return null;
    const image = pattern.querySelector('image');
    if (image && stockDamage(image.getAttribute('href') || image.getAttribute('xlink:href'))) {
      // Update the shared tile. Composite L1 patterns reference this same ID.
      image.setAttribute('href', severe ? mapArt.crater : mapArt.rubble);
    }
    return 'url(#' + id + ')';
  }

  function mask(id, bounds, initialFill) {
    const attributes = { x: bounds.minX, y: bounds.minY,
      width: Math.max(1e-8, bounds.maxX - bounds.minX), height: Math.max(1e-8, bounds.maxY - bounds.minY) };
    const node = svgNode('mask', { id, maskUnits: 'userSpaceOnUse', maskContentUnits: 'userSpaceOnUse',
      'mask-type': 'luminance', ...attributes });
    if (initialFill) node.append(svgNode('rect', { ...attributes, fill: initialFill }));
    return node;
  }

  function rubbleKey({category,material,destructible}) {
    // Legacy doors specify a damage material independently of their artwork.
    const finish = material ?? (category === 'door' ? null : destructible?.material);
    return finish === 'wood' || finish === 'fragile' ? 'rubbleWood' : 'rubbleStone';
  }
  function texture(feature, bounds, severe = false) {
    const group = svgNode('g', { class: severe ? 'scene-ruin-texture scene-ruin-texture-severe' : 'scene-ruin-texture' });
    // The feature is hidden after destruction. Its debris belongs in this
    // masked layer, aligned to the door axis, never on top of a terrain cut.
    if (!severe && feature.category === 'door') {
      const skin = openingSkin(featureNode(feature.id),feature,mapPackage.artAssets);
      if (skin?.broken && drawOpening(group,feature.geometry.points,'broken',false,feature.interaction?.widthEdgeFirst,skin)) return group;
    }
    const decalKey = rubbleKey(feature);
    const decalUrl = feature.id !== 'scene-ground' && resolveDecalUrl(decalKey);
    // A static underlay remains visible if an optional map asset cannot be loaded.
    group.append(svgNode('rect', { x: bounds.minX, y: bounds.minY,
      width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY,
      fill: damageTile(severe) }));
    const choices = ruinsResources(feature, mapPackage.artAssets, severe).filter(r => !stockDamage(r.url));
    function tryNext() {
      const resource = choices.shift();
      if (!resource) return materialFallback();
      const layout = ruinsImageLayout(feature, bounds, resource);
      const imageViewport = svgNode('svg', { x: layout.x, y: layout.y, width: layout.width, height: layout.height,
        viewBox: layout.viewBox, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
      const image = svgNode('image', { href: resource.url, x: 0, y: 0, width: layout.sourceWidth,
        height: layout.sourceHeight, preserveAspectRatio: 'none', 'data-rubble-variant': layout.variant });
      // A legacy/normal asset remains usable for severe damage, with the darker static underlay showing through.
      if (severe && resource.url === resolveRuinsResource(feature, mapPackage.artAssets)?.url) image.setAttribute('opacity', '.66');
      image.addEventListener('error', () => {
        imageViewport.setAttribute('visibility', 'hidden');
        group.setAttribute('data-ruin-asset-failed', 'true');
        tryNext();
      }, { once: true });
      imageViewport.append(image);
      group.append(imageViewport);
    }
    function materialFallback() {
      if (!decalUrl) return;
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
      img.addEventListener('error', () => { img.remove(); group.setAttribute('data-ruin-asset-failed', 'true'); }, { once: true });
      group.append(img);
    }
    tryNext();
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
    for (const label of featureLabels.get(id) || []) label.classList.remove('scene-label-destroyed');
    ruinRecords.delete(id);
    if (retain && inactiveRuinsLimit) {
      inactiveRuins.delete(id); inactiveRuins.set(id, record);
      while (inactiveRuins.size > inactiveRuinsLimit) inactiveRuins.delete(inactiveRuins.keys().next().value);
    }
  }

  // Ground cuts are map-aligned and identical for every rubble texture. Share
  // a single mask so a new crater doesn't recreate every existing rubble node.
  function updatePunch(polygons) {
    const key = polygons.length ? JSON.stringify(polygons) : null;
    if (key === punchKey) return;
    punchMask?.remove();
    punchKey = key;
    punchMask = null;
    if (!key) return;
    punchMask = mask('scene-ground-cuts', {
      minX: -mapPackage.width * 2, minY: -mapPackage.height * 2,
      maxX: mapPackage.width * 3, maxY: mapPackage.height * 3,
    }, '#fff');
    for (const poly of polygons) appendPolygonPaths(punchMask, ruinsPolygons(poly), '#000');
    runtimeDefs.append(punchMask);
  }
  // The six-layer rule replaces an entire column, including unbound SVG
  // decoration, map labels, liquid and painted artwork. Static map data and
  // hit geometry remain available for undo. Never mask player/GM overlays.
  const placedGround=[];
  // SVG masks use the painted element's user coordinates. Placed rooms
  // carry a local transform, but damage is recorded in world coordinates.
  function inversePlacement(node) {
    if(typeof DOMMatrix==='undefined')return null;
    let matrix=null;
    for(let n=node;n&&n!==baseSvg;n=n.parentNode){
      const transforms=n.transform?.baseVal;
      for(let i=(transforms?.numberOfItems||0)-1;i>=0;i--){
        matrix=(matrix||new DOMMatrix()).preMultiplySelf(transforms.getItem(i).matrix);
      }
    }
    if(!matrix||matrix.isIdentity)return null;
    const inverse=matrix.inverse();
    return inverse.is2D&&Number.isFinite(inverse.a)?inverse.toString():null;
  }

  function maskPlacedGround(enabled){
    if(!enabled){
      for(const {wrap,paint} of placedGround)wrap.replaceWith(...paint.childNodes);
      placedGround.length=0;
      return;
    }
    if(placedGround.length)return;
    for(const room of [...(baseSvg.children||[])]){
      if(room.localName!=='g'||!room.hasAttribute('transform')||room.hasAttribute('data-floor-id'))continue;
      const first=[...room.children].find(n=>n.hasAttribute('data-feature-id'));
      if(!first||featureById.get(first.getAttribute('data-feature-id'))?.floorId!==primaryFloorId(mapPackage))continue;
      // Only the unbound floor paint preceding the first structure belongs
      // to the substrate. A ground-only dig must leave the walls above it.
      const nodes=[];
      for(const n of room.children){
        if(n===first)break;
        if(['rect','image'].includes(n.localName)&&!n.hasAttribute('data-lamp-for'))nodes.push(n);
      }
      const inverse=inversePlacement(room);
      if(!nodes.length||!inverse)continue;
      const wrap=svgNode('g',{transform:inverse});
      const surface=svgNode('g',{mask:'url(#scene-surface-cuts)'});
      const paint=svgNode('g',{transform:room.getAttribute('transform')});
      room.insertBefore(wrap,nodes[0]);wrap.append(surface);surface.append(paint);paint.append(...nodes);
      placedGround.push({wrap,paint});
    }
  }
  function updateSurfaceCuts(cuts) {
    const footprints = cuts.filter(cut => cut.tier === 'L1' || cut.tier === 'L0');
    const key = footprints.length ? JSON.stringify(footprints.map(cut => [cut.precise,cut.polygon])) : null;
    // An independently edited pit is not a command to remove every floor above it.
    surfaceCuts = footprints.filter(c=>!c.precise);
    if (key === surfaceCutKey) return;
    surfaceCutKey = key;
    surfaceCutMask?.remove();
    columnCutMask?.remove();
    terrainCutMask?.remove();
    const buildMask=(name,rows)=>{
      if(!rows.length)return null;
      const result=mask(name,{minX:0,minY:0,maxX:mapPackage.width,maxY:mapPackage.height},'#fff');
      for(const cut of rows)appendPolygonPaths(result,ruinsPolygons(cut.polygon),'#000');
      runtimeDefs.append(result);
      return result;
    };
    surfaceCutMask=buildMask('scene-surface-cuts',footprints);
    maskPlacedGround(!!surfaceCutMask);
    // Mixed saves can contain a whole-column blast and an unrelated local
    // pit. Upright art receives only the former, even if the pit is newer.
    columnCutMask=!surfaces&&footprints.length!==surfaceCuts.length
      ? buildMask('scene-column-cuts',surfaceCuts) : null;
    // P2 exports put the ground below separately addressable artwork. Its
    // features retain their own hit masks, so restoring a wall can uncover
    // that wall without healing the crater, a road, or its neighbours.
    // In editor packages a ground-only dig has no feature hit. Hide the
    // printed road and pond above its footprint, never the intact bridge.
    terrainCutMask=surfaces&&surfaceCuts.length?buildMask('scene-terrain-cuts',footprints.filter(c=>c.precise)):null;
    const layers = surfaces ? ['editor-substrate','editor-surfaces',...(mapPackage.surfaceLayerVersion===2?['layer-l3']:[]),'layer-labels','layer-flood'] : ['layer-l2', 'layer-l3', 'layer-l4', 'layer-l5', 'layer-base', 'layer-terrain', 'layer-ruins',
      'layer-parcels', 'layer-roads', 'layer-vegetation', 'layer-liquid', 'layer-water',
      'layer-destructible', 'layer-labels', 'layer-flood'];
    for (const id of layers) {
      const layer = baseSvg.querySelector('#' + id);
      if(!layer)continue;
      const current=layer.getAttribute('mask');
      if(current&&!['url(#scene-surface-cuts)','url(#scene-column-cuts)','url(#scene-terrain-cuts)'].includes(current))continue;
      if(surfaces&&(id==='editor-surfaces'||id==='layer-l3')){
        if(terrainCutMask)layer.setAttribute('mask','url(#scene-terrain-cuts)');
        else if(key&&!surfaceCuts.length)layer.setAttribute('mask','url(#scene-surface-cuts)');
        else layer.removeAttribute('mask');
        continue;
      }
      const upright=['layer-l4','layer-l5','layer-destructible','layer-vegetation'].includes(id);
      if(!key||upright&&!surfaceCuts.length)layer.removeAttribute('mask');
      else layer.setAttribute('mask',upright&&columnCutMask?'url(#scene-column-cuts)':'url(#scene-surface-cuts)');
    }
  }

  // A painted floor / roof can extend beyond its supporting slab. A full
  // column cut removes that overhang too, without expanding the fall area.
  function artworkHits(hits, floorId) {
    const floorHits = hits.filter(h => h.floorId === floorId);
    if (!surfaceCuts.length) return floorHits;
    const cleared = new Set(surfaceCuts.map(c => c.eventId));
    return [...floorHits.filter(h => !cleared.has(h.eventId)), ...surfaceCuts];
  }

  function coveredBySurfaceMask(featureId) {
    for (let node = featureNode(featureId)?.parentNode; node && node !== baseSvg; node = node.parentNode) {
      if (['url(#scene-column-cuts)','url(#scene-surface-cuts)'].includes(node.getAttribute?.('mask'))) return true;
    }
    return false;
  }

  function updateRuin(feature, damage, index) {
    // Event IDs identify authority history, not pixels. Whole ordinary damage
    // does not need its old ordinary local hits in the display signature.
    const hasRubbleDecal = resolveDecalUrl(rubbleKey(feature));
    const signature = JSON.stringify([damage.whole, damage.severeWhole, damage.cut,
      damage.hits.filter(hit => !damage.whole || hit.severe)
        .map(hit => [hit.polygon, hit.severe, hit.cut, hit.shared]),
      ruinsResources(feature,mapPackage.artAssets), ruinsResources(feature,mapPackage.artAssets,true), hasRubbleDecal]);
    const existing = ruinRecords.get(feature.id);
    if (existing?.signature === signature) { reusedObjectCount++; return; }
    const cached = inactiveRuins.get(feature.id);
    const reusable = cached?.signature === signature && !cached.group.querySelector('[data-ruin-asset-failed]');
    if (reusable) inactiveRuins.delete(feature.id);
    removeRuin(feature.id);
    if (reusable) {
      runtimeDefs.append(...cached.definitions);
      if (!cached.cut) ruinsLayer.append(cached.group);
      const node = featureNode(feature.id);
      if (cached.whole) node?.classList.add('scene-destroyed');
      else if (cached.originalMaskId) node?.setAttribute('mask', `url(#${cached.originalMaskId})`);
      if (cached.hideLabel) for (const label of featureLabels.get(feature.id) || []) label.classList.add('scene-label-destroyed');
      ruinRecords.set(feature.id, cached); reusedObjectCount++;
      return;
    }
    const geometry = outline(feature);
    if (!geometry.bounds) return;
    const prefix = `scene-ruin-${index}`;
    const definitions = [];
    const cut = damage.cut || (!damage.whole && damage.hits.every(hit => hit.cut));
    const hideLabel = damage.whole || (featureLabels.has(feature.id) && feature.center
      && damage.hits.some(hit => hit.cut && pointInPolygon(feature.center, hit.polygon)));
    if (hideLabel) for (const label of featureLabels.get(feature.id) || []) label.classList.add('scene-label-destroyed');
    const group = svgNode('g', { class: 'scene-ruin', 'data-ruin-for': feature.id,
      'data-terrain-tag': feature.bridgeOverWater ? 'water' : 'rubble' });
    if (!hasRubbleDecal && !cut) {
      const clipping = svgNode('clipPath', { id: prefix + '-outline', clipPathUnits: 'userSpaceOnUse' });
      appendPolygonPaths(clipping, geometry.polygons, '#fff');
      definitions.push(clipping);
      group.setAttribute('clip-path', `url(#${prefix}-outline)`);
    }
    const skipRubble = feature.bridgeOverWater === true || cut;
    const normal = (damage.severeWhole || skipRubble) ? null : texture(feature, geometry.bounds);
    // Entire-column cuts are already applied to the parent artwork. A second
    // map-sized luminance mask on every chair and wall makes floor changes
    // disproportionately expensive, especially after a series of small hits.
    const localHits = damage.hits.filter(hit => !hit.shared);
    if (!damage.whole && localHits.length) {
      if (normal) {
        const displayMask = mask(prefix + '-damage', geometry.bounds, '#000');
        for (const hit of damage.hits) if (!hit.cut) appendPolygonPaths(displayMask, ruinsPolygons(hit.polygon), '#fff');
        definitions.push(displayMask);
        normal.setAttribute('mask', `url(#${prefix}-damage)`);
      }
      const originalMask = mask(prefix + '-original', {
        minX: -mapPackage.width * 4, minY: -mapPackage.height * 4,
        maxX: mapPackage.width * 5, maxY: mapPackage.height * 5,
      }, '#fff');
      const inverse=inversePlacement(featureNode(feature.id));
      const local=inverse?svgNode('g',{transform:inverse}):originalMask;
      if(inverse)originalMask.append(local);
      for (const hit of localHits) appendPolygonPaths(local, ruinsPolygons(hit.polygon), '#000');
      definitions.push(originalMask);
      featureNode(feature.id)?.setAttribute('mask', `url(#${prefix}-original)`);
    } else if (damage.whole) {
      featureNode(feature.id)?.classList.add('scene-destroyed');
    }
    if (normal) group.append(normal);
    const severeHits = skipRubble ? [] : damage.hits.filter((hit) => hit.severe && !hit.cut);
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
    if (!cut) ruinsLayer.append(group);
    ruinRecords.set(feature.id, { signature, group, definitions, whole: damage.whole, cut, hideLabel,
      originalMaskId: localHits.length ? prefix + '-original' : null });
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
  function resolveDecalUrl(key) {
    const decals = mapPackage.artAssets?.decals;
    if (!decals || typeof decals !== 'object') return null;
    const raw = decals[key];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }
  // A decal is circular. Take a material sample from its upper wall, never
  // the central void or outer ring. The actual attack defines the silhouette.
  function materialFill(key) {
    const url = key && resolveDecalUrl(key);
    if (!url) return null;
    const id = 'scene-material-' + key;
    if (!runtimeDefs.querySelector('#' + id)) {
      const size = 2.4 / (mapPackage.metersPerUnit || 1);
      const pattern = svgNode('pattern', { id, patternUnits: 'userSpaceOnUse',
        width: size, height: size * .6, viewBox: '.39 .16 .22 .132' });
      pattern.append(svgNode('image', { href: url, width: 1, height: 1, 'data-decal-key': key }));
      runtimeDefs.append(pattern);
    }
    return 'url(#' + id + ')';
  }

  // Keep hit tests, line of sight and movement on the exact original polygon.
  // Sample a bounded number of points for a few translucent, inset shorelines.
  // The outer clip also protects concavities. No filters over the whole map.
  function softenTerrain(maskNode, polygons, id, widthMeters, entry = null) {
    const unit = 1 / (mapPackage.metersPerUnit || 1);
    for (const [index, rings] of polygons.entries()) {
      const bounds = ruinsBounds([rings]);
      const width = bounds && Math.min(widthMeters * unit, (bounds.maxX - bounds.minX) * .16, (bounds.maxY - bounds.minY) * .16);
      const ring = rings[0];
      if (!(width > 0) || rings.length !== 1 || ring.length > 256 || ring.length < 3) {
        appendPolygonPaths(maskNode, [rings], '#fff');
        continue;
      }
      const shapeId = `${id}-edge-${index}`;
      const clip = svgNode('clipPath', { id: shapeId + '-clip' });
      clip.append(svgNode('use', { href: '#' + shapeId }));
      const edge = svgNode('path', { id: shapeId, d: ruinsPath(rings), fill: '#fff', opacity: .09 });
      const taper = svgNode('g', { 'clip-path': `url(#${shapeId}-clip)` });
      const random = makeRng(id + '-' + index);
      const vertices = [];
      let twiceArea = 0;
      for (let i = 0; i < ring.length; i++) {
        const [x, y] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
        const length = Math.hypot(x2 - x, y2 - y);
        if (length < 1e-8) continue;
        twiceArea += x * y2 - x2 * y;
        const steps = Math.min(Math.ceil(length / (unit * .24)), Math.max(1, Math.floor(256 / ring.length)));
        for (let n = 0; n < steps; n++) vertices.push([x + (x2 - x) * n / steps, y + (y2 - y) * n / steps]);
      }
      const points = vertices.map(([x, y], i) => {
        const [ax, ay] = vertices[(i + vertices.length - 1) % vertices.length];
        const [bx, by] = vertices[(i + 1) % vertices.length];
        const inlet = entry ? Math.min(1, Math.hypot(x - entry[0], y - entry[1]) / (unit * 1.25)) : 1;
        const depth = Math.sign(twiceArea) * inlet * width * (.23 + .77 * random()) / Math.max(1e-8, Math.hypot(bx - ax, by - ay));
        return [x, y, (ay - by) * depth, (bx - ax) * depth];
      });
      for (const [scale, opacity] of [[.22, .25], [.5, .42], [.76, .64], [1, 1]]) {
        taper.append(svgNode('polyline', { fill: '#fff', opacity,
          points: points.map(([x, y, dx, dy]) => `${(x + dx * scale).toFixed(4)},${(y + dy * scale).toFixed(4)}`).join(' ') }));
      }
      maskNode.append(edge, clip, taper);
    }
  }

  function appendCraterRimVfx(parent, eventId, poly, damageType, isSlab = false) {
    if (physicalIds.has(eventId)) return;
    const fill = materialFill(damageType || (isSlab && 'slabBreach'))
      || ({ fire: '#833c24', acid: '#797e38', cold: '#b1d7df', lightning: '#776990', force: '#817699', bludgeoning: '#695342' })[damageType];
    if (!fill) return;
    const g = svgNode('g', { 'data-rim-event': eventId, 'data-damage-type': damageType || 'slab',
      opacity: .5 });
    appendPolygonPaths(g, ruinsPolygons(poly), fill);
    parent.append(g);
  }
  function updateCraters(craters, depthBands = [], l1Regions = [], hits = []) {
    const site = r => ({ id: r.eventId, dt: r.damageType || '', polygon: r.polygon, cut: physicalIds.has(r.eventId) });
    // Column cuts suppress the ordinary object overlay. Reuse its artwork
    // only where that wall actually overlaps the surviving rubble surface.
    const walls = l1Regions.length ? hits.filter(h=>featureById.get(h.featureId)?.category==='wall') : [];
    const l1Sig = JSON.stringify([l1Regions.map(site),walls.map(h=>[h.featureId,h.polygon])]);
    if (l1Record?.signature !== l1Sig) {
      l1Record?.group.remove(); l1Record?.edge.remove(); l1Record = null;
      if (l1Regions.length) {
        const g = svgNode('g', { class: 'scene-scorch-l1', 'data-layer-tier': 'L1', 'data-scorch-regions': l1Regions.length });
        const fill = standardFill('standard-l1-scorch') || damageTile();
        const edge = mask('scene-scorch-edge', { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height }, '#000');
        const surface = svgNode('g', { mask: 'url(#scene-scorch-edge)' });
        for (const [i, r] of l1Regions.entries()) {
          if (physicalIds.has(r.eventId)) continue;
          softenTerrain(edge, ruinsPolygons(r.polygon), 'scorch-' + i, .45);
          appendPolygonPaths(surface, ruinsPolygons(r.polygon), fill);
          appendCraterRimVfx(surface, r.eventId, r.polygon, r.damageType);
        }
        for (const body of mapPackage.liquidBodies || []) appendPolygonPaths(edge, ruinsPolygons(body.polygon), '#000');
        g.append(surface);
        // Legacy tactical packages stored their rubble pattern under L3.
        const rubbleFill = standardFill('standard-l3-ruin') || fill;
        for (const r of l1Regions) {
          if (!physicalIds.has(r.eventId)) continue;
          const rubble = svgNode('g', { 'data-terrain-tag': 'rubble' });
          const polys = ruinsPolygons(r.polygon);
          appendPolygonPaths(rubble, polys, '#81705a');
          appendPolygonPaths(rubble, polys, rubbleFill);
          for(const hit of walls){
            const feature=featureById.get(hit.featureId);
            if(feature.floorId && feature.floorId!==primaryFloorId(mapPackage))continue;
            const rings=polygonIntersection(hit.polygon,r.polygon);
            if(!rings.length)continue;
            const id='scene-rubble-patch-'+g.childNodes.length+'-'+rubble.childNodes.length;
            const clip=svgNode('clipPath',{id});
            appendPolygonPaths(clip,rings,'#fff');
            const patch=texture(feature,ruinsBounds(ruinsPolygons(feature)));
            patch.setAttribute('clip-path','url(#'+id+')');
            patch.setAttribute('data-rubble-source',feature.id);
            rubble.append(clip,patch);
          }
          appendCraterRimVfx(rubble, r.eventId, r.polygon, r.damageType);
          g.append(rubble);
        }
        runtimeDefs.append(edge);
        ruinsLayer.insertBefore(g, runtimeDefs.nextSibling);
        l1Record = { signature: l1Sig, group: g, edge };
      }
    }
    const signature = JSON.stringify({
      c: craters.map(site),
      d: depthBands.map((b) => ({ n: b.hitCount, z: b.depthMeters, p: b.polygon })),
    });
    if (craterRecord?.signature === signature) return;
    craterRecord?.group.remove(); craterRecord?.mask.remove(); craterRecord = null;
    if (!craters.length) return;
    // One map-aligned image and one union mask prevent overlapping crater decals from darkening.
    const bounds = { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height };
    const displayMask = mask('scene-craters-mask', bounds, '#000');
    for (const [i, crater] of craters.entries()) {
      if (!physicalIds.has(crater.eventId)) softenTerrain(displayMask, ruinsPolygons(crater.polygon), 'crater-' + i, .46);
    }
    for (const body of mapPackage.liquidBodies || []) appendPolygonPaths(displayMask, ruinsPolygons(body.polygon), '#000');
    for (const crater of craters) {
      if (physicalIds.has(crater.eventId)) appendPolygonPaths(displayMask, ruinsPolygons(crater.polygon), '#fff');
    }
    const group = svgNode('g', { class: 'scene-crater', 'data-layer-tier': 'L0', 'data-crater-regions': craters.length,
      mask: 'url(#scene-craters-mask)' });
    const fill = standardFill('standard-l0-crater', true) || materialFill('craterBase');
    if (fill) {
      if (craters.some(c => physicalIds.has(c.eventId))) {
        group.append(svgNode('rect', { width: bounds.maxX, height: bounds.maxY, fill: '#463928' }));
      }
      // Offset a second copy of the union inside its mask. Only the upper
      // and left cut faces are shaded, even where blasts overlap.
      const wall = svgNode('rect', { width: bounds.maxX, height: bounds.maxY, fill });
      group.append(wall, svgNode('rect', { width: bounds.maxX, height: bounds.maxY, fill: '#1d150d', opacity: .68 }));
      for (const step of [.08, .22]) {
        const offset = step / (mapPackage.metersPerUnit || 1);
        const bed = svgNode('g', { transform: `translate(${offset} ${offset})`, opacity: .5 });
        for (const crater of craters) appendPolygonPaths(bed, ruinsPolygons(crater.polygon), fill);
        group.append(bed);
      }
    } else {
      group.append(texture({ id: 'scene-ground', category: 'terrain', ruinStyle: 'terrain' }, bounds, true));
    }
    for (const crater of craters) appendCraterRimVfx(group, crater.eventId, crater.polygon, crater.damageType);
    // Actual depth controls shading, including a first hit at zero or a
    // specified spell depth. Legacy depth bands keep their original appearance.
    const physicalPit = craters.some(c => physicalIds.has(c.eventId));
    for (const band of depthBands) {
      if (!band || (!physicalPit && band.hitCount < 2)) continue;
      const shadeOpacity = Math.min(0.68, 0.22 * (physicalPit ? Math.abs(band.depthMeters) / 1.524 : band.hitCount - 1));
      const depthGroup = svgNode('g', { class: 'scene-crater-depth', 'data-depth-hits': band.hitCount,
        'data-depth-ft': band.depthFeet, 'data-depth-m': band.depthMeters });
      for (const rings of ruinsPolygons(band.polygon)) {
        depthGroup.append(svgNode('path', {
          d: ruinsPath(rings), fill: '#120e0a', 'fill-opacity': shadeOpacity.toFixed(2),
          'fill-rule': 'evenodd', 'clip-rule': 'evenodd',
        }));
      }
      group.append(depthGroup);
    }
    runtimeDefs.append(displayMask);
    ruinsLayer.insertBefore(group, (l1Record?.group || runtimeDefs).nextSibling);
    craterRecord = { signature, group, mask: displayMask };
    maskBuildCount++;
  }

  function updateFloods(scene) {
    const liquids = mapPackage.liquidBodies || [];
    if (!liquids.length && !floodRecords.size) return;
    // The package is fixed for this renderer. Only changed depressions, cut
    // walls or removed obstacles can alter the connected water surface.
    const key = JSON.stringify([scene.craterRegions, scene.clipHits, scene.destroyedObjectIds]);
    if (key === floodKey) return;
    const regions = deriveFloodRegions(scene, liquids, mapPackage.features || [],
      mapPackage.floodRules || {}, mapPackage.metersPerUnit ?? 1, mapPackage.terrainElevationZones);
    const active = new Set(regions.map((region) => region.id));
    for (const [id, record] of floodRecords) if (!active.has(id)) { record.group.remove(); floodRecords.delete(id); }
    for (const region of regions) {
      const signature = JSON.stringify(region);
      const old = floodRecords.get(region.id);
      if (old?.signature === signature) continue;
      old?.group.remove();
      const animate = previousEvents && !old && doc.documentElement?.dataset?.reduceMotion !== 'true';
      const pattern = 'standard-l2-water-' + (1 + liquids.findIndex(body => body.id === region.sourceBodyId));
      const fill = baseSvg.querySelector('#' + pattern) ? 'url(#' + pattern + ')' : '#4f8290';
      const group = svgNode('g', { class: `scene-flood scene-flood-${region.kind}${animate ? ' scene-flood-new' : ''}`,
        'data-flood-for': region.id, 'data-terrain-tag': 'flooded' });
      const [x, y] = region.entry;
      let reach = 0;
      if (region.mouth) appendPolygonPaths(group, region.mouth, fill);
      const polygons = ruinsPolygons(region.polygon);
      const bounds = ruinsBounds(polygons);
      const water = svgNode('g');
      const shoreId = 'shore-' + hashSeed(String(region.id));
      group.append(water);
      if (bounds) {
        const edge = mask(shoreId, bounds, '#000');
        softenTerrain(edge, polygons, shoreId, 1.05, region.entry);
        // The shared seam with the mouth is open water. Allow the texture to
        // reach it, while the original surface still clips at the riverbank.
        for (const rings of region.mouth || []) edge.append(svgNode('path', {
          d: ruinsPath(rings), stroke: '#fff', 'stroke-width': 1.9 / (mapPackage.metersPerUnit || 1), fill: '#fff',
        }));
        const gradient = svgNode('linearGradient', { id: shoreId + '-flow', gradientUnits: 'userSpaceOnUse',
          x1: x, y1: y, x2: bounds.maxX + bounds.minX - x, y2: bounds.maxY + bounds.minY - y });
        for (const [offset, color, opacity] of [[0, '#346779', 0], [.46, '#194655', .15], [1, '#bad4bc', .29]]) {
          gradient.append(svgNode('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
        }
        const defs = svgNode('defs');
        defs.append(edge, gradient);
        water.setAttribute('mask', `url(#${shoreId})`);
        group.append(defs);
      }
      for (const rings of polygons) {
        if (rings.length === 1) water.append(svgNode('polygon', { points: rings[0].map(p => p.join(',')).join(' '), fill }));
        else appendPolygonPaths(water, [rings], fill);
        for (const [u, v] of rings[0]) reach = Math.max(reach, Math.hypot(u - x, v - y));
      }
      if (bounds) appendPolygonPaths(water, polygons, `url(#${shoreId}-flow)`);
      if (animate) group.setAttribute('style',
        `--source:${x}px ${y}px;--reach:${reach + .01}px;--delay:${Math.min(region.phase, 8) * 280}ms`);
      if (animate && region.flowLine) group.append(svgNode('path', {
        d: 'M' + region.flowLine.join(' L'), class: 'scene-flood-flow-line', pathLength: 1,
      }));
      floodLayer.append(group);
      floodRecords.set(region.id, { signature, group });
    }
    floodKey = key;
  }

  // Display-only injuries. A single transparent atlas covers both severities.
  // The saved polygon (including any repair cut-outs) remains the paint limit.
  function scarFill(feature, severe) {
    const material = feature?.material || feature?.destructible?.material;
    const wood = material === 'wood' || ['door','window'].includes(feature?.category);
    const id = 'scene-wear-' + Number(wood) + Number(severe);
    if (!runtimeDefs.querySelector('#' + id)) {
      const pattern = svgNode('pattern', {
        id, patternUnits: 'objectBoundingBox', width: 1, height: 1,
        viewBox: Number(severe) + ' ' + Number(wood) + ' 1 1', preserveAspectRatio: 'none',
      });
      pattern.append(svgNode('image', { href: mapArt.impacts, width: 2, height: 2 }));
      runtimeDefs.append(pattern);
    }
    return 'url(#' + id + ')';
  }

  function updateMarks(marks) {
    for (const [id,entry] of surfaceMarks) {
      if (marks && Object.hasOwn(marks,id)) continue;
      for (const node of entry.nodes) node.remove();
      surfaceMarks.delete(id);
    }
    for (const [id,layers] of Object.entries(marks || {})) {
      const old=surfaceMarks.get(id), key=JSON.stringify(layers);
      if (old?.key===key) continue;
      const group = featureNode(id);
      if (!group) continue;
      for (const node of old?.nodes || []) node.remove();
      const nodes=[];
      surfaceMarks.set(id,{key,nodes});
      for (const {polygon,grade} of layers) {
        const severe = grade==='severe';
        const d = ruinsPath([polygon]);
        const node = svgNode('g', {'pointer-events':'none','data-damage-mark':grade});
        const body = svgNode('g');
        body.append(svgNode('path',{d,fill:'#291a10',opacity:severe ? .32 : .15}),
          svgNode('path',{d,fill:scarFill(featureById.get(id),severe)}));
        node.append(body);
        (wallPrints.get(id) || roomDetails?.target(id) || group).append(node);
        const feature = featureById.get(id);
        if (feature?.interaction?.kind==='door' && group.dataset?.openingState==='open') projectDoorWear(group,feature,node);
        nodes.push(node);
      }
    }
  }

  function updatePreview(preview) {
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
    hits = hits.filter(hit => !physicalIds.has(hit.eventId));
    const isRoof = kind === 'roof';
    const className = isRoof ? 'scene-roof-breach-rim' : 'scene-slab-breach-rim';
    const old=breachRims.get(floorId);
    const clip=targetGroup.getAttribute('clip-path');
    const key=hits.length && JSON.stringify([clip,hits]);
    if (old?.key===key && old.node.parentNode===targetGroup.parentNode) return;
    old?.node.remove();
    breachRims.delete(floorId);
    if (!hits.length || !targetGroup?.parentNode) return;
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
    if (clip) overlay.setAttribute('clip-path',clip);
    targetGroup.parentNode.insertBefore(overlay, targetGroup.nextSibling);
    breachRims.set(floorId,{node:overlay,key});
  }

  function applySlabMask(floorId, floorGroup, slabHitsForFloor) {
    const maskId = `scene-slab-mask-${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const existing = slabMaskRecords.get(floorId);
    if (!slabHitsForFloor.length) {
      if (existing) {
        existing.node.remove();
        if (!surfaceCuts.length && !latestFloorSlabHits.some(h=>h.floorId===floorId)) slabMaskRecords.delete(floorId);
      }
      floorGroup.removeAttribute('mask');
      applyBreachRimOverlay('slab', floorGroup, floorId, []);
      return;
    }
    const sig = JSON.stringify(slabHitsForFloor.map(h=>h.polygon));
    if (existing?.sig === sig) {
      if (!existing.node.parentNode) runtimeDefs.append(existing.node);
    } else {
      if (existing) existing.node.remove();
      const bounds = { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height };
      const maskNode = mask(maskId, bounds, '#fff');
      for (const hit of slabHitsForFloor) {
        appendPolygonPaths(maskNode, ruinsPolygons(hit.polygon), '#000');
      }
      runtimeDefs.append(maskNode);
      slabMaskRecords.set(floorId, { sig, node: maskNode });
    }
    const url = `url(#${maskId})`;
    if (floorGroup.getAttribute('mask')!==url) floorGroup.setAttribute('mask',url);
    applyBreachRimOverlay('slab', floorGroup, floorId, slabHitsForFloor);
  }

  function applyRoofMask(floorId, roofGroup, zones, hiddenZoneIds, roofBreachesForFloor = [], peekPolygonsForFloor = []) {
    const maskId = `scene-roof-mask-${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const existing = roofMaskRecords.get(floorId);
    const hiddenForFloor = zones.filter((z) => z.floorId === floorId && hiddenZoneIds.has(z.id));
    const totalForFloor = zones.filter((z) => z.floorId === floorId);
    // Region artwork includes eaves beyond the floor polygon. Lift the
    // matching roof group as well as cutting out its interior footprint.
    for (const group of roofGroup.querySelectorAll('[data-roof-zone]')) {
      group.style.display = hiddenZoneIds.has(group.getAttribute('data-roof-zone')) ? 'none' : '';
    }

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
    });
    if (existing?.sig !== sig) {
      if (existing) existing.node.remove();
      const bounds = { minX: 0, minY: 0, maxX: mapPackage.width, maxY: mapPackage.height };
      const maskNode = mask(maskId, bounds, '#fff');
      for (const zone of hiddenForFloor) {
        appendPolygonPaths(maskNode, [[zone.polygon]], '#000');
      }
      for (const breach of roofBreachesForFloor) {
        appendPolygonPaths(maskNode, ruinsPolygons(breach.polygon), '#000');
      }
      runtimeDefs.append(maskNode);
      roofMaskRecords.set(floorId, { sig, node: maskNode, group: roofGroup, peekPaths: [] });
    }
    // The moving observer changes the aperture without changing the roof or breach artwork.
    const { node, peekPaths } = roofMaskRecords.get(floorId);
    for (const [index, peek] of peekPolygonsForFloor.entries()) {
      const rings = peek?.rings || (Array.isArray(peek?.[0]?.[0]) ? peek : [peek]);
      if (!peekPaths[index]) {
        peekPaths[index] = svgNode('path', { fill: '#000', 'fill-rule': 'evenodd', 'clip-rule': 'evenodd' });
        node.append(peekPaths[index]);
      }
      peekPaths[index].setAttribute('d', rings?.length ? ruinsPath(rings) : '');
    }
    while (peekPaths.length > peekPolygonsForFloor.length) peekPaths.pop().remove();
    const maskUrl = `url(#${maskId})`;
    if (roofGroup.getAttribute('mask') !== maskUrl) roofGroup.setAttribute('mask', maskUrl);
    applyBreachRimOverlay('roof', roofGroup, floorId, roofBreachesForFloor);
  }

  function ensureBreachClip(floorId, polygons) {
    const clipId = `scene-breach-clip-${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const existing = breachClipRecords.get(floorId);
    if (!polygons.length) {
      if (existing) {
        existing.node.remove();
        if (existing.sig !== latestBreachSignature) breachClipRecords.delete(floorId);
      }
      return null;
    }
    if (existing && (existing.polygons===polygons || JSON.stringify(existing.polygons)===JSON.stringify(polygons))) {
      if (!existing.node.parentNode) runtimeDefs.append(existing.node);
    } else {
      if (existing) existing.node.remove();
      const clipNode = svgNode('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' });
      for (const poly of polygons) {
        for (const rings of ruinsPolygons(poly)) {
          clipNode.append(svgNode('path', { d: ruinsPath(rings), 'clip-rule': 'evenodd' }));
        }
      }
      runtimeDefs.append(clipNode);
      breachClipRecords.set(floorId, { sig: latestBreachSignature, node: clipNode, polygons });
    }
    return clipId;
  }

  // Column cuts expose the ground itself. Only actual floor apertures
  // reveal lower stories. Their geometry stays fixed as observers move.
  const apertureCache = new Map();
  function floorApertures(activeFloorId, isViewingRoof, floors) {
    if (apertureCache.has(activeFloorId)) return apertureCache.get(activeFloorId);
    const cleared = new Set(surfaceCuts.map(c => c.eventId));
    const openSlabs = latestFloorSlabHits.filter(h => !cleared.has(h.eventId));
    const activeSlabHits = openSlabs.filter(h => h.floorId === activeFloorId);
    const activeRoofBreaches = isViewingRoof ? latestRoofBreaches.filter(h => !cleared.has(h.eventId)) : [];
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
    // Follow stacked holes in descending order. Only the intersection of
    // apertures is visible, even when they were made on separate turns.
    const ordered = [...floors].sort((a, b) => b.floorIndex - a.floorIndex);
    for (const floor of ordered) {
      const visible = revealedClipPolygons.get(floor.id);
      if (!visible?.length) continue;
      let aperture;
      for (const hit of openSlabs) {
        if (hit.floorId !== floor.id || !hit.createsDropTo || hit.createsDropTo === floor.id) continue;
        const dest = floors.find(f => f.id === hit.createsDropTo);
        if (!dest || dest.floorIndex >= floor.floorIndex) continue;
        aperture ??= visible.reduce((a, b) => polygonUnion(a, b));
        const intersection = polygonIntersection(aperture, hit.polygon);
        if (!intersection.length) continue;
        if (!revealedClipPolygons.has(dest.id)) revealedClipPolygons.set(dest.id, []);
        revealedClipPolygons.get(dest.id).push(intersection);
      }
    }
    apertureCache.set(activeFloorId, revealedClipPolygons);
    if (apertureCache.size > 4) apertureCache.delete(apertureCache.keys().next().value);
    return revealedClipPolygons;
  }

  function indexFloorLayers(floors) {
    const primary=primaryFloorId(mapPackage);
    for (const feature of featureById.values()) {
      const id=typeof feature.floorId==='string' && feature.floorId.trim() || primary;
      if (!featuresByFloor.has(id)) featuresByFloor.set(id,[]);
      featuresByFloor.get(id).push(feature.id);
    }
    floorZones=listRoofAutoHideZones(mapPackage);
    labelsLayer=baseSvg.querySelector('#layer-labels');
    l2Layer=baseSvg.querySelector('#layer-l2');
    structuresLayer=baseSvg.querySelector('#layer-l4');
    for (const floor of floors) {
      registerFloorTexture(floor);
      const group=baseSvg.querySelector('#'+CSS.escape('layer-floor-'+floor.id))
        || [...baseSvg.children].find(g=>g.getAttribute('data-floor-id')===floor.id);
      if (group) floorGroups.set(floor.id,group);
    }
  }

  function showFeatures(active,clips) {
    // A changed aperture updates its shared clipPath in place. Rewrite a
    // floor's users only when it enters or leaves that clip or becomes active.
    const next=new Map(clips);
    next.set(active,'');
    for (const [floor,ids] of featuresByFloor) {
      const clip=next.get(floor);
      if (visibleFloors && clip===visibleFloors.get(floor)) continue;
      const display=clip===undefined ? 'none' : '';
      const show=node=>{
        if (node.style) node.style.display=display;
        if (clip) node.setAttribute('clip-path','url(#'+clip+')');
        else node.removeAttribute('clip-path');
      };
      for (const id of ids) {
        const node=featureNode(id);
        if (!node?.style) continue;
        show(node);
        node.style.pointerEvents=floor===active?'':'none';
        for (const label of featureLabels.get(id) || []) show(label);
      }
    }
    visibleFloors=next;
  }

  function updateFloorLayers(view) {
    if (!hasMultiFloorStack(mapPackage)) return;
    const floorState = view || getFloorViewState?.() || {};
    const activeFloorId = floorState.activeFloorId || primaryFloorId(mapPackage);
    rims?.setFloor(activeFloorId);
    const roofMode = floorState.roofMode || 'auto';
    const hiddenZoneIds = floorState.hiddenZoneIds instanceof Set
      ? floorState.hiddenZoneIds
      : new Set(Array.isArray(floorState.hiddenZoneIds) ? floorState.hiddenZoneIds : []);
    const peekPolygons = Array.isArray(floorState.peekPolygons) ? floorState.peekPolygons : [];
    const peekSig = peekPolygons.length ? JSON.stringify(peekPolygons) : '';
    const sig = `${activeFloorId}|${roofMode}|${[...hiddenZoneIds].sort().join(',')}`;
    if (sig===previousFloorSignature && peekSig===previousPeekSignature) return roomDetails?.access();
    // A change in the observer's room or roof preference leaves lower
    // floors and slab clips intact. New damage clears the prior signature.
    const roofOnly = previousFloorSignature && visibleFloors?.get(activeFloorId)==='';
    previousFloorSignature = sig;
    previousPeekSignature = peekSig;

    const floors = listMapFloors(mapPackage);
    const activeFloor = resolveFloorRecord(mapPackage, activeFloorId);
    const isUpperInterior = Boolean(activeFloor && !activeFloor.isRoof && activeFloor.kind !== 'roof' && Number(activeFloor.floorIndex || 0) > 0);
    const isViewingRoof = Boolean(activeFloor && (activeFloor.isRoof || activeFloor.kind === 'roof'));
    const mountedIds = roofOnly ? null : computeMountedFloorIds(mapPackage, activeFloorId, 1);
    if (!floorZones) indexFloorLayers(floors);
    const zones = floorZones;
    const revealedClipPolygons = roofOnly ? null : floorApertures(activeFloorId, isViewingRoof, floors);
    roomDetails?.update({activeFloorId,hiddenZoneIds,peekPolygons,roofMode,revealed:revealedClipPolygons,breaches:latestRoofBreaches});
    const revealedClipIds = new Map();
    for (const floor of roofOnly ? [] : floors) {
      const polys = revealedClipPolygons.get(floor.id) || [];
      const clipId = ensureBreachClip(floor.id, polys);
      if (clipId) {
        revealedClipIds.set(floor.id, clipId);
        mountedIds.add(floor.id);
      }
    }

    if (!roofOnly) {
      if (l2Layer?.style) l2Layer.style.filter = isUpperInterior ? 'brightness(0.68) saturate(0.85)' : '';
      showFeatures(activeFloorId,revealedClipIds);
    }

    for (const floor of floors) {
      const isRoof = floor.isRoof === true || floor.kind === 'roof';
      if (roofOnly && !isRoof) continue;
      const group = floorGroups.get(floor.id);
      if (!group) continue;

      if (!isRoof && !mountedIds.has(floor.id)) {
        if (group.parentNode) {
          breachRims.get(floor.id)?.node.remove();
          breachRims.delete(floor.id);
          floorGroupAnchors.set(floor.id, group.parentNode);
          group.remove();
          detachedFloorGroups.set(floor.id, group);
        }
        continue;
      }

      if (!group.parentNode && detachedFloorGroups.has(floor.id)) {
        const parent = floorGroupAnchors.get(floor.id) || baseSvg;
        const anchor = isRoof ? labelsLayer : (structuresLayer || labelsLayer);
        if (anchor && anchor.parentNode === parent) parent.insertBefore(group, anchor);
        else parent.append(group);
        detachedFloorGroups.delete(floor.id);
      }

      if (isRoof) {
        const roofBreachesForFloor = artworkHits(latestRoofBreaches, floor.id);
        const peekForFloor = peekPolygons.filter((p) => !p.floorId || p.floorId === floor.id);
        if (roofMode === 'show-roof' || isViewingRoof) {
          applyRoofMask(floor.id, group, zones, new Set(), roofBreachesForFloor, []);
        } else if (roofMode === 'reveal-interior' || (isUpperInterior && !roomDetails)) {
          applyBreachRimOverlay('roof', group, floor.id, []);
          if (group.style) { group.style.display = 'none'; group.style.pointerEvents = 'none'; }
          group.removeAttribute('mask');
        } else {
          applyRoofMask(floor.id, group, zones, hiddenZoneIds, roofBreachesForFloor, peekForFloor);
        }
      } else if (floor.id === activeFloorId) {
        group.removeAttribute('clip-path');
        const slabHitsForFloor = artworkHits(latestFloorSlabHits, floor.id);
        if (group.style) { group.style.display = ''; group.style.opacity = '1'; group.style.pointerEvents = ''; }
        applySlabMask(floor.id, group, slabHitsForFloor);
      } else if (revealedClipIds.has(floor.id)) {
        group.setAttribute('clip-path', `url(#${revealedClipIds.get(floor.id)})`);
        if (group.style) { group.style.display = ''; group.style.opacity = '1'; group.style.pointerEvents = 'none'; }
        applySlabMask(floor.id, group, artworkHits(latestFloorSlabHits, floor.id));
      } else {
        group.removeAttribute('clip-path');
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
    const committed = getSceneEvents?.() || [];
    const preview = getDamagePreview?.();
    const pending = preview?.event?.type==='field'?null:preview?.event;
    // Render the simulated damage using the exact same scene derivation.
    // During a commit the real event can arrive before the UI clears its draft.
    const events = pending && !committed.some(e => (e.id ?? e.eventId) === pending.id)
      ? [...committed, pending] : committed;
    const committedChanged = rims && (lastCommitted.length !== committed.length ||
      !committed.every((event, index) => event === lastCommitted[index]));
    const unchanged = !committedChanged && previousAssets === mapPackage.artAssets && (events === previousEvents || (previousEvents && events.length === previousEvents.length
      && events.every((event, index) => event === previousEvents[index])));
    if (!unchanged) {
      const scene = deriveSceneState(events);
      fieldState=scene;
      for (const node of landings) {
        const flight = node.getAttribute('data-landing-for');
        if (scene.destroyedObjectIds.includes(flight) || scene.clipHits.some(h => h.featureId === flight)) node.setAttribute('display','none');
        else node.removeAttribute('display');
      }
      physicalIds = new Set(events.filter(e => e.areaSnapshot?.destructionVersion === 2).map(e => e.id ?? e.eventId));
      if (committedChanged) {
        const accepted = new Map();
        committed.forEach((e, i) => {
          if (e.areaSnapshot?.destructionVersion === 2) accepted.set(e.id ?? e.eventId, i);
        });
        rims.update(scene, accepted);
        lastCommitted = [...committed];
      }
      updateSurfaceCuts(scene.structuralCuts || []);
      updateMarks(scene.surfaceMarks);
      const activeEventIds = new Set(scene.activeSceneEventIds);
      const severity = new Map(events.filter((event) => activeEventIds.has(event.id ?? event.eventId))
        .map((event) => [event.id ?? event.eventId, event.areaSnapshot?.severeDamage === true]));
      const wholeSeverity = new Map();
      const wholeCuts = new Set();
      for (const event of events) {
        const id = event.id ?? event.eventId;
        if (!activeEventIds.has(id)) continue;
        const type = String(event.type).toLowerCase();
        if (type === 'reset') { wholeSeverity.clear(); wholeCuts.clear(); continue; }
        for (const item of event.precision?.items || []) {
          if (item.whole) wholeCuts.add(item.id);
          else wholeCuts.delete(item.id);
          wholeSeverity.delete(item.id);
        }
        if (type === 'restore') {
          for (const featureId of event.featureIds || []) { wholeSeverity.delete(featureId); wholeCuts.delete(featureId); }
          continue;
        }
        if (type === 'damage') for (const featureId of event.objectIds || []) {
          if (physicalIds.has(id)) wholeCuts.add(featureId);
          wholeSeverity.set(featureId, wholeSeverity.get(featureId) === true || severity.get(id) === true);
        }
      }
      const damage = new Map();
      for (const id of scene.destroyedObjectIds) damage.set(id, { whole: true, cut: wholeCuts.has(id),
        severeWhole: wholeSeverity.get(id) === true, hits: [] });
      for (const id of unsupportedOpenings(mapPackage,scene,openingsByHost)) damage.set(id,{whole:true,cut:true,hits:[]});
      const craterEventIds = new Set(scene.craterRegions.map((crater) => crater.eventId));
      const columns = new Set(surfaceCuts.map(c => c.eventId));
      for (const hit of scene.clipHits) {
        const feature = featureById.get(hit.featureId);
        if (!feature || (feature.severeOnly && craterEventIds.has(hit.eventId))) continue;
        if (!damage.has(hit.featureId)) damage.set(hit.featureId, { whole: false, severeWhole: false, hits: [] });
        damage.get(hit.featureId).hits.push({ eventId: hit.eventId, polygon: hit.polygon,
          cut: physicalIds.has(hit.eventId),
          shared: columns.has(hit.eventId) && coveredBySurfaceMask(hit.featureId),
          severe: feature.severeOnly === true || severity.get(hit.eventId) === true });
      }
      const punchPolygons = [
        ...scene.craterRegions.map((c) => c.polygon),
        ...(scene.l1Regions || []).map((r) => r.polygon),
      ];
      updatePunch(damage.size ? punchPolygons : []);
      for (const id of ruinRecords.keys()) if (!damage.has(id)) removeRuin(id);
      const affected = [...damage].filter(([id]) => featureById.has(id))
        .sort(([left], [right]) => featureIndexById.get(left) - featureIndexById.get(right));
      for (const [id, record] of affected) {
        lastDamagedFeatureVisits++;
        updateRuin(featureById.get(id), record, featureIndexById.get(id));
        const group = ruinRecords.get(id)?.group;
        if (group && Boolean(group.getAttribute('mask')) !== Boolean(punchMask)) {
          if (punchMask) group.setAttribute('mask', 'url(#scene-ground-cuts)');
          else group.removeAttribute('mask');
        }
      }
      updateCraters(scene.craterRegions, scene.l0DepthBands || [], scene.l1Regions || [], scene.clipHits);
      updateFloods(scene);
      latestFloorSlabHits = scene.floorSlabHits || [];
      latestRoofBreaches = scene.roofBreaches || [];
      // Rebuild floor apertures only when the cut history or floor changes.
      // Moving the observer updates just the lightweight roof peek.
      const breachSignature = JSON.stringify([latestFloorSlabHits, latestRoofBreaches, surfaceCutKey]);
      if (breachSignature !== latestBreachSignature) {
        previousFloorSignature = '';
        apertureCache.clear();
      }
      latestBreachSignature = breachSignature;
      previousEvents = [...events];
      previousAssets = mapPackage.artAssets;
    }
    if (lamps.length) {
      const lit = new Map();
      for (const light of getLights?.() ?? mapPackage.lights) if (light.state==='lit') lit.set(light.id,light);
      for (const id of fieldState.destroyedLightIds) lit.delete(id);
      for (const node of lamps) {
        // Old freestanding lights can be moved away from the pictured fixture.
        const light=lit.get(node.getAttribute('data-lamp-for')), at=node.getAttribute('data-lamp-at');
        const fixture=node.getAttribute('data-lamp-fixture');
        const on=light && (!at || at===[light.floorId,light.x,light.y].join()) &&
          (!fixture || fixture===[light.attachedFeatureId,light.fixtureAssetId].join());
        if (node.children.length!==2 || node.children[on?1:0].getAttribute('display')==='none') continue;
        node.children[on?1:0].setAttribute('display','none');
        node.children[on?0:1].removeAttribute('display');
      }
    }
    const list=getFields?.();
    const view=list?.length?getFloorViewState?.():null;
    updateFloorLayers(view);
    if(map&&list?.length){
      fields??=createFieldLayer(map,mapPackage);
      fields.update(list,fieldState,view||{activeFloorId:primaryFloorId(mapPackage)},!!restrictFields?.());
    }else if(fields){
      fields.dispose();fields=null;
    }
    updatePreview(preview);
  }

  function render() {
    if (destroyed) return;
    const start = performance.now();
    try { renderScene(); }
    finally { lastRenderMs = performance.now() - start; maxRenderMs = Math.max(maxRenderMs, lastRenderMs); }
  }

  function reset() {
    rims?.reset();fields?.reset();roomDetails?.reset();
    for (const node of landings) node.removeAttribute('display');
    baseSvg.removeAttribute('data-retain-floor-art');
    lastCommitted = [];
    updateSurfaceCuts([]);
    updateMarks();
    for (const art of wallPrints.values()) art.replaceWith(...art.childNodes);
    wallPrints.clear();
    physicalIds.clear();
    for (const id of [...ruinRecords.keys()]) removeRuin(id, false);
    inactiveRuins.clear();
    for (const [, rec] of roofMaskRecords) {
      rec.group.removeAttribute('mask');
      rec.node.remove();
    }
    roofMaskRecords.clear();
    for (const [, rec] of slabMaskRecords) rec.node.remove();
    slabMaskRecords.clear();
    for (const [, rec] of breachClipRecords) rec.node.remove();
    breachClipRecords.clear();
    for (const rim of breachRims.values()) rim.node.remove();
    breachRims.clear();
    latestFloorSlabHits = [];
    latestRoofBreaches = [];
    latestBreachSignature = '';
    apertureCache.clear();
    for (const [fid, group] of detachedFloorGroups) {
      const parent = floorGroupAnchors.get(fid) || baseSvg;
      parent.append(group);
    }
    detachedFloorGroups.clear();
    for (const group of floorGroups.values()) {
      if (group?.getAttribute('mask')?.startsWith('url(#scene-slab-mask-')) group.removeAttribute('mask');
      if (group?.getAttribute('clip-path')?.startsWith('url(#scene-breach-clip-')) group.removeAttribute('clip-path');
    }
    floorGroupAnchors.clear();
    floorTextureRegistry.clear();
    floorGroups.clear();featuresByFloor.clear();
    floorZones=visibleFloors=null;
    previousFloorSignature = '';
    previousPeekSignature = '';
    const l2Layer = baseSvg.querySelector('#layer-l2');
    if (l2Layer?.style) l2Layer.style.filter = '';
    for (const [id, node] of featureNodes) {
      node?.classList.remove('preview-hit', 'scene-destroyed'); node?.removeAttribute('mask'); node?.removeAttribute('clip-path');
      if (node?.style) { node.style.display = ''; node.style.pointerEvents = ''; }
      for (const label of featureLabels.get(id) || []) {
        label.classList.remove('scene-label-destroyed');
        label.removeAttribute('clip-path');
        if (label.style) label.style.display = '';
      }
    }
    baseSvg.querySelector('#layer-damage')?.replaceChildren();
    ruinsLayer?.replaceChildren(); floodLayer?.replaceChildren();
    floodKey = punchMask = punchKey = null;
    craterRecord = null; l1Record = null; runtimeDefs = null; ruinsLayer = null; floodLayer = null;
    featureNodes.clear(); floodRecords.clear(); previousEvents = null; previousAssets = null; previousPreviewIds.clear();
    featureGeometry = new WeakMap(); cachedFeatureGeometry = 0;
  }

  function dispose() { reset(); roomDetails?.dispose(); rims?.dispose(); fields?.dispose(); destroyed = true; }
  return { render, reset, dispose,
    presentFieldMask(draw){
      if(!fields)return;
      fields.update(getFields?.()||[],fieldState,getFloorViewState(),!!draw);
      if(draw)fields.visibility(draw);
    },
    getDiagnostics: () => ({ renders: renderCount, rooms:roomDetails?.diagnostics(), fields:fields?.diagnostics(), rims: rims?.diagnostics(),
    ruinObjects: ruinRecords.size, craterObjects: craterRecord ? 1 : 0, floodObjects: floodRecords.size,
    maskBuilds: maskBuildCount, reusedObjects: reusedObjectCount, lastRenderMs, maxRenderMs, lastDamagedFeatureVisits,
    cachedFeatureGeometry, cachedNodes: featureNodes.size, ruinObjectsLimit: featureById.size,
    inactiveRuins: inactiveRuins.size, inactiveRuinsLimit,
    detachedFloorGroups: detachedFloorGroups.size, floorTextureCount: floorTextureRegistry.size,
    largestRuinVersions: [...inactiveRuins.keys()].some(id=>ruinRecords.has(id)) ? 2 : Number(!!(ruinRecords.size||inactiveRuins.size)),
    cachedNodesLimit: featureById.size, featureGeometryLimit: featureById.size, craterObjectsLimit: 1 }) };
}
