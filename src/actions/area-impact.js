import { attackAreaToPolygon } from '../engine/geometry.js';
import { resolveFloorZRange } from '../engine/floors.js';
import { deriveSceneState } from '../engine/state.js';
import { playableFloors } from '../engine/support.js';
import { applyAreaTerrain, areaContainsToken, previewSceneArea } from '../scene/area-impact.js';

// All centres of one attack use the original token positions. Only the damage
// history advances between centres, to assign event IDs and account for overlaps.
function simulateImpacts(scene, map, area, origins) {
  const draft = { ...scene, sceneEvents: [...(scene.sceneEvents || [])] };
  return origins.map(origin => {
    const preview = previewSceneArea(draft, map, { ...area, origin }, area.sourceFloorId);
    if (preview.event) draft.sceneEvents.push(preview.event);
    return preview;
  });
}

function targetsWithoutDestruction(scene, map, area, origins) {
  const floors = playableFloors(map);
  const holes = floors.length > 1 && scene.sceneEvents?.some(e => e.floorSlabHits?.length)
    ? deriveSceneState(scene.sceneEvents).floorSlabHits : [];
  return origins.map(origin => {
    const polygon = attackAreaToPolygon({ ...area, origin });
    return { targetIds: (scene.tokens || []).filter(t => t.placement === 'map' &&
      areaContainsToken(t, map, area, polygon, t, holes, floors)).map(t => t.id) };
  });
}

// The action definition comes from the host's rule card. Saved templates
// supply the shape and height limits, never a stronger destruction mode.
export function previewActionArea({ scene, map, action, area, casterToken, floorId, terrainEnabled, impacts }) {
  area.sourceFloorId = floorId || null;
  area.destructionEnabled = terrainEnabled;
  const hasHeight = map.floors?.length > 1 || map.destructionRules || scene.tokens?.some(t => t.elevationMeters);
  if (hasHeight && !area.zRange && (!area.damageFloorMode || area.damageFloorMode === 'auto')) {
    const elevation = casterToken?.elevationMeters ?? resolveFloorZRange(map, floorId)?.[0] ?? 0;
    const reach = (area.radius || area.range || area.width / 2) * (map.metersPerUnit || 1);
    if (action.effects?.damage?.length && reach > 0) area.zRange = [elevation - reach, elevation + reach];
    else area.damageFloorMode = 'local';
  }
  const origins = [];
  const indices = (impacts || [{ position: area.origin }]).map(({ position: { x, y } }) => {
    const index = origins.findIndex(p => p.x === x && p.y === y);
    return index >= 0 ? index : origins.push({ x, y }) - 1;
  });
  if (terrainEnabled) {
    const rule = action.environmentDestruction || {};
    area.destructionVersion = 2;
    area.destructionMode = rule.mode || 'progressive';
    area.destructionLayers = 1;
    delete area.deepenMeters;
    delete area.pitDepthMeters;
    if (rule.pitDepthMeters != null) area.pitDepthMeters = rule.pitDepthMeters;
    if (rule.damageType) area.damageType = rule.damageType;
  }
  const previews = terrainEnabled ? simulateImpacts(scene, map, area, origins)
    : targetsWithoutDestruction(scene, map, area, origins);
  if (impacts) impacts.forEach((impact, i) => { impact.targetIds = previews[indices[i]].targetIds; });
  const targetIds = new Set(previews.flatMap(preview => preview.targetIds));
  if (!terrainEnabled) return { targetIds };
  const affectedFeatureIds = [...new Set(previews.flatMap(p => p.featureIds || []))];
  return { targetIds, areaTerrain: {
    ...action.terrain, affectsWalls: true, areaSnapshot: area, affectedFeatureIds, destructionTier: previews[0]?.tier,
    impacts: origins.map((origin, i) => ({ origin, guard: previews[i].guard })),
    hits: previews.flatMap(p => p.hits || []),
  } };
}

export function commitActionArea(scene, map, resolution, undo, summary, applyTerrain) {
  const { terrain } = resolution;
  const { areaSnapshot: area, impacts } = terrain;
  const origins = impacts.map(p => p.origin);
  const previews = simulateImpacts(scene, map, area, origins);
  if (previews.some((p, i) => p.guard !== impacts[i].guard)) throw new Error('范围内棋子或地形已变化，请重新预览');
  if (!applyTerrain) {
    const intact = new Set(targetsWithoutDestruction(scene, map, area, origins).flatMap(p => p.targetIds));
    if (resolution.targets.some(t => !t.skipped && !intact.has(t.tokenId) && previews.some(p => p.targetIds.includes(t.tokenId))))
      throw new Error('跨层目标依赖本次击穿楼板，请保留地形破坏或重新瞄准');
    return;
  }
  const events = [], falls = new Map();
  for (const preview of previews) {
    if (!preview.event) continue;
    const step = {};
    applyAreaTerrain(scene, map, preview, step);
    events.push({ id: step.terrainEventId, createdAt: step.terrainCreatedAt });
    for (const fall of step.falls) {
      // Overlapping meteors share the pre-cast position. Keep one undo
      // record from that position to the final supporting surface.
      const first = falls.get(fall.tokenId);
      falls.set(fall.tokenId, first ? { ...fall, floorId: first.floorId, elevationMeters: first.elevationMeters } : fall);
    }
  }
  if (!events.length) return;
  undo.falls = [...falls.values()];
  undo.terrainSceneId = scene.id;
  if (events.length > 1) undo.terrainEvents = events;
  undo.terrainEventId = terrain.eventId = events.at(-1).id;
  undo.terrainCreatedAt = events.at(-1).createdAt;
  terrain.applied = summary.terrainApplied = true;
  summary.terrainAffectedFeatureIds = terrain.affectedFeatureIds;
}
