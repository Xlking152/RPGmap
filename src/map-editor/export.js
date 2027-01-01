import { resolveAppearance } from './material-versions.js';
import { assembleStandardMap } from '../map-package/standard-assembly.js';
import { buildMapArchive } from '../packages/map-archive.js';
import { isOpening, terrainTypes, wallTypes, sizeOf, validateProject, outline } from './project.js';
import { polygonDifference, polygonBounds,pointInPolygon } from '../engine/geometry.js';
import { projectPainting } from './painting.js';
import { projectResources } from './image-source.js';
import { withContours, simpleRegions } from './regions.js';
import { levelOf, STREET } from './storeys.js';
import { floorSource,addFixture } from './floor-source.js';
import { flights } from './flights.js';
import { sides } from './openings.js';
import { openingEffect, includeEffects } from './effects.js';
import { inspectDesign } from './design-check.js';
import { mapComposition } from './composition.js';

// A paved path replaces the mud directly beneath it. A separately painted
// difficult overlay persists, independent of the order of the ground textures.
function exposedSurfaces(patches) {
  const bounds = patches.map(p => polygonBounds(p.polygon));
  const zones = [];
  for (const [i,p] of patches.entries()) {
    if (!p.difficultTerrain || p.overlay) continue;
    const box = bounds[i];
    let shape;
    for (let j=i+1; j<patches.length; j++) {
      const b = bounds[j];
      if (patches[j].overlay || b.maxX <= box.minX || b.minX >= box.maxX || b.maxY <= box.minY || b.minY >= box.maxY) continue;
      shape = polygonDifference(shape || p.polygon,patches[j].polygon);
      if (!shape.length) break;
    }
    if (shape) {
      p.difficultTerrain = false;
      if (!shape.length) continue;
      const parts = shape.map(poly => poly.map(ring => ring.slice(0,-1)));
      for (const [n,polygon] of simpleRegions(withContours({},parts)).entries()) {
        zones.push({ id:'surface-' + p.id + '-' + n, polygon });
      }
      if (zones.length > 2000) throw new Error('地表重叠过多，请简化后导出。');
    }
  }
  return zones;
}

// Only construct fields from the editor schema. A project is never passed to
// the offline CLI as a source directory, asset name, SVG fragment or filename.
export function projectMapSource(input, bindings = new Map()) {
  input=resolveAppearance(validateProject(input));
  const { name, id, version, grid, objects, finishes = {} } = input;
  const blocker = inspectDesign(input).issues.find(i => i.blocking);
  if (blocker) throw new Error(blocker.name+' · '+blocker.message);
  const [w,h]=sizeOf(grid);
  const source = {
    name, id, version, gridCols: w/grid.meters, gridRows: h/grid.meters, gridSizeMeters: grid.meters,
    pixelsPerGrid: 128, theme: input.theme || 'neutral-nature', surfaceLayerVersion: 2,
    floors: floorSource(input),
    L2: { fill: '#ddd8c2', patches: [] }, L3: { liquidBodies: [] }, L4: [], L5: [],
    terrainElevationZones: [],
  };
  if (finishes.crater) source.L0 = { assetId:finishes.crater };
  if (finishes.ruin) source.L1 = { assetId:finishes.ruin };
  if (finishes.surface) source.L2.assetId = finishes.surface;
  const ids = new Set(objects.map(o => o.id));
  function bind(item, polygon, i = 0) {
    let id = item.id;
    if (i) {
      let n = i;
      while (ids.has(id = item.id + '-part-' + n)) n++;
      ids.add(id);
      if (ids.size > 4000) throw new Error('拆分后超过 4,000 个地物，请减少重叠轮廓。');
    }
    bindings.set(id,item);
    if (item.ruin && levelOf(item)===STREET) {
      source.L1 ??= {};
      (source.L1.patches ??= []).push({ polygon, assetId:item.ruin });
    }
    return id;
  }
  const openings = new Map(), stairs = flights(input);
  for (const item of objects) {
    if (!isOpening(item.kind)) continue;
    if (!openings.has(item.wallId)) openings.set(item.wallId, []);
    openings.get(item.wallId).push(item);
  }
  for (const item of objects) {
    const floorId = levelOf(item), floor = source.floors.find(f => f.id===floorId);
    if (item.kind==='stair' || item.kind==='light') {
      addFixture(source,input,item,floor,bindings,stairs);
    } else if (item.kind === 'wall') {
      const { material, id } = item;
      const attached = openings.get(id) || [];
      const polygon = outline(item, null, grid);
      bind(item,polygon);
      source.L4.push({
        id, name: item.label || wallTypes[material].label + ' ' + (source.L4.length + 1), material, category: 'wall',
        polygon, floorId, blockingHeightMeters: item.height ?? +(floor.zRange[1]-floor.zRange[0]).toFixed(6),
        doors: attached.filter(o => o.kind === 'door').map((door, i) => ({
          id: door.id, name: door.label || '门 ' + (source.L4.length + 1) + '-' + (i + 1),
          polygon: outline(door, item, grid), open: door.open, clearSightWhenOpen: true, widthEdgeFirst: true,
        })),
        windows: attached.filter(o => o.kind === 'window').map((win, i) => ({
          id: win.id, name: win.label || '窗 ' + (source.L4.length + 1) + '-' + (i + 1),
          polygon: outline(win, item, grid), shuttered: !win.open, transparent: true, climbable: true, widthEdgeFirst: true,
        })),
      });
    } else if (item.kind === 'spawn') {
      (source.spawnPoints ??= []).push({ id:item.id, name:item.label || '出生点', x:item.at[0], y:item.at[1],
        floorId, ...(floorId!==STREET ? {elevationMeters:floor.baseElevationMeters} : {}), radiusMeters:item.radius ?? grid.meters*2 });
    } else if (item.kind === 'ground') {
      const { terrain } = item;
      const { label, fill, category, difficult } = terrainTypes[terrain];
      const name = item.label || label.split(' · ')[0];
      if(terrain==='field'){
        (source.openingFields??=[]).push(openingEffect(item,source,floor));
        continue;
      }
      if (terrain === 'trigger') {
        const { minX, minY, maxX, maxY } = polygonBounds(item.points);
        (source.publicTriggerAreas ??= []).push({ id:item.id, name, note:item.note || name, floorId,
          rect:{ x1:minX, y1:minY, x2:maxX, y2:maxY } });
        continue;
      }
      if (terrain==='roof') continue;
      if (floorId!==STREET && ['pond','hill','depression','ruinZone'].includes(terrain))
        throw new Error(name+' 属于地表水系、标高或废墟，请放在地表层。');
      for (const [i,polygon] of simpleRegions(item).entries()) {
        const id = bind(item,polygon,i);
        if (terrain === 'ruinZone') {
          if (!item.ruin) throw new Error(name + ' · 请指定分区的废墟素材。');
          continue;
        }
        const region = { id, name, polygon, fill };
        const difficultTerrain = item.difficult ?? Boolean(difficult);
        if (category || floorId!==STREET) {
          const tree = category === 'tree', bridgeOverWater = category === 'bridge';
          const layer = category === 'prop' ? source.L5 : source.L4;
          layer.push({ ...region, category:category || 'building', floorId, bridgeOverWater,
            blocksMovement:tree, blocksVision:tree, difficultTerrain, trunkDiameterMeters:item.trunk });
          if (bridgeOverWater) (source.navigation ??= { bridgeFeatureIds:[] }).bridgeFeatureIds.push(id);
        } else if (terrain === 'pond') {
          source.L3.liquidBodies.push({ ...region, inspectableTerrain:true, kind:item.liquid || 'water', waterLevelMeters:item.waterLevel ?? 0 });
          if (difficultTerrain) (source.difficultTerrainZones ??= []).push({ id:'water-'+id, polygon });
        } else {
          source.L2.patches.push({ ...region, inspectableTerrain:true, repairable:true, feather:item.feather === true,
            difficultTerrain, overlay:terrain === 'difficult' });
        }
        if (terrain === 'hill' || terrain === 'depression' || (terrain === 'pond' && item.elevation !== undefined)) {
          source.terrainElevationZones.push({ id, name, polygon, kind:terrain === 'hill' ? 'hill' : 'depression',
            elevationMeters:item.elevation ?? (terrain === 'hill' ? 1.5 : -1.5) });
        }
      }
    }
  }
  const exposed = exposedSurfaces(source.L2.patches);
  // Walking surfaces go below walls, stairs and furniture regardless of the
  // order in which storeys were generated.
  const order = e => bindings.get(e.id)?.terrain==='slab' ? 0 : e.category==='building' && bindings.get(e.id)?.kind==='ground' ? 1 : 2;
  source.L4.sort((a,b) => order(a)-order(b));
  if (exposed.length) (source.difficultTerrainZones ??= []).push(...exposed);
  return source;
}

export async function assembleProject(input,preview = false) {
  const bindings = new Map();
  const source = projectMapSource(input,bindings);
  input=resolveAppearance(input);
  const resources = preview ?
    new Map((input.images || []).map(a => [a.id,{path:'assets/'+a.id+'.png',bytes:new Uint8Array()}])) :
    projectResources(input);
  const { options, planes } = projectPainting(input,resources,bindings);
  const { data, svg, assets } = await assembleStandardMap(source,options);
  // Only validated content-addressed paths enter the art table.
  for (const o of input.objects) if (isOpening(o.kind) && o.texture) {
    const src = id => {
      const {path,bytes}=resources.get(id);
      assets.set(path,bytes);
      return path;
    };
    const table = (data.artAssets ??= {}).joinery ??= {};
    table[o.id] = {closed:src(o.texture),open:src(o.alternate),
      ...(o.lift ? {lift:true} : o.slide ? {slide:true} : o.leaf && {leaf:src(o.leaf)}),
      ...(o.ruin && {broken:src(o.ruin)})};
  }
  data.independentSurfaceArt = true;
  includeEffects(data,source.openingFields);
  const roofs=input.objects.filter(o => o.terrain==='roof');
  if (roofs.length) {
    data.interiorDetails=[];
    const items = new Map(input.objects.map(o => [o.id,o]));
    for (const f of data.features) {
      const opening = items.get(f.id);
      if (isOpening(opening?.kind)) {
        const wall=items.get(opening.wallId);
        // Eaves can cover the entire frame of a street-facing door. Hide
        // its marker only if both approach points are also inside the room.
        const frame = [...outline(opening,wall,input.grid),...sides(wall,opening)];
        const inside = roofs.find(r => (!wall.buildingId || !r.buildingId || wall.buildingId===r.buildingId)
          && frame.every(point => pointInPolygon(point,r.points)));
        if (inside) f.interiorZoneId=inside.id;
        continue;
      }
      const o=bindings.get(f.id);
      if (!o || !(o.kind==='light' || o.kind==='stair' || ['table','prop','slab','platform'].includes(o.terrain))) continue;
      const roof=roofs.find(r => (!o.buildingId || !r.buildingId || o.buildingId===r.buildingId)
        && pointInPolygon(f.center,r.points));
      if (roof) data.interiorDetails.push({id:f.id,zone:roof.id});
    }
  }
  if (source.publicTriggerAreas) data.publicTriggerAreas = source.publicTriggerAreas;
  if (planes.length) data.artworkPlanes = planes;
  const lockedDoors = new Set(input.objects.filter(o=>o.kind==='door' && o.bolted).map(o=>o.id));
  for (const feature of data.features) {
    const item = bindings.get(feature.id);
    if (lockedDoors.has(feature.id)) {
      feature.interaction.locked=true;
      feature.interaction.initialState.locked=true;
    }
    if (item?.terrain==='slab') feature.supportSurface=true;
    if (item && (item.holes?.length || item.islands?.length)) feature.regionId = item.id;
  }
  data.gridMode = 'tactical';
  data.gridSnap = 'cell';
  data.gridOrigin = input.grid.origin || [0, 0];
  data.gridRotationDeg = input.grid.angle || 0;
  return { data, svg, assets };
}

export async function projectArchiveParts(input) {
  const compiled = await assembleProject(input);
  let parents;
  if (input.blueprints?.length || input.instances?.length) {
    const { validateBlueprintProject, blueprintOwners } = await import('./blueprint.js');
    validateBlueprintProject(input);
    parents = blueprintOwners(input);
  }
  return { ...compiled, metadata:{composition:mapComposition(resolveAppearance(input),compiled.assets,parents)} };
}

export async function buildProjectArchive(input) {
  return buildMapArchive(await projectArchiveParts(input));
}
