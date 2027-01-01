import { attackAreaToPolygon } from '../engine/geometry.js';
import { resolveFloorZRange, resolveTokenFloorId } from '../engine/floors.js';
import { areaBarriers } from '../scene/area-barriers.js';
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

function targetsWithoutDestruction(scene, map, area, origins, blocked) {
  const floors = playableFloors(map);
  const holes = floors.length > 1 && scene.sceneEvents?.some(e => e.floorSlabHits?.length)
    ? deriveSceneState(scene.sceneEvents).floorSlabHits : [];
  return origins.map(origin => {
    const polygon = attackAreaToPolygon({ ...area, origin });
    return { targetIds: (scene.tokens || []).filter(t => t.placement === 'map' &&
      areaContainsToken(t, map, area, polygon, t, holes, floors) && !blocked?.(origin, t)).map(t => t.id) };
  });
}

// The action definition comes from the host's rule card. Saved templates
// supply the shape and height limits, never a stronger destruction mode.
export function previewActionArea({ scene, map, action, area, casterToken, floorId, terrainEnabled, impacts, manual }) {
  area.sourceFloorId = floorId || null;
  area.destructionEnabled = terrainEnabled;
  const hasHeight = map.floors?.length > 1 || map.destructionRules || scene.tokens?.some(t => t.elevationMeters);
  if (hasHeight && !area.zRange && (!area.damageFloorMode || area.damageFloorMode === 'auto')) {
    const elevation = casterToken?.elevationMeters ?? resolveFloorZRange(map, floorId)?.[0] ?? 0;
    const reach = (area.radius || area.range || area.width / 2) * (map.metersPerUnit || 1);
    if (action.effects?.damage?.length && reach > 0) area.zRange = [elevation - reach, elevation + reach];
    // A host-defined pit is a structural cut, even without a damage roll.
    else if (!(terrainEnabled && action.environmentDestruction?.pitDepthMeters > 0)) area.damageFloorMode = 'local';
  }
  const origins = [];
  const indices = (impacts || [{ position: area.origin }]).map(({ position: { x, y } }) => {
    const index = origins.findIndex(p => p.x === x && p.y === y);
    return index >= 0 ? index : origins.push({ x, y }) - 1;
  });
  // Resolve physical travel and propagation independently of permission,
  // opacity, targeting visibility, and visual effects such as smoke.
  const physical = terrainEnabled || !manual && action.effects?.damage?.length;
  const blocked = physical ? areaBarriers(scene, map, floorId, null,
    [casterToken, origins, ...origins.map(origin => attackAreaToPolygon({ ...area, origin }))]) : null;
  if (blocked && origins.some(p => blocked(casterToken, p, terrainEnabled))) {
    return { blocked: true, targetIds: new Set() };
  }
  // An approval can be delayed until after the first temporary wall appears.
  const path = physical && casterToken && { floorId, origins };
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
    : targetsWithoutDestruction(scene, map, area, origins, blocked);
  if (impacts) impacts.forEach((impact, i) => { impact.targetIds = previews[indices[i]].targetIds; });
  const targetIds = new Set(previews.flatMap(preview => preview.targetIds));
  // Keep per-centre membership for delayed approval. A different unblocked
  // centre does not license a hit whose own ray has since been cut off.
  if (path && origins.length > 1) path.hits = previews.map(p => p.targetIds);
  if (!terrainEnabled) return { targetIds, path };
  const review = new Set(previews.flatMap(p => p.review || []));
  // The next meteor sees the previous one's hole in the simulation. Both
  // belong to a single cast and require the same GM ruling on propagation.
  if (blocked && origins.length > 1) previews.forEach((p, i) => {
    for (const id of p.targetIds) if (blocked(origins[i], scene.tokens.find(t => t.id === id))) review.add(id);
  });
  const affectedFeatureIds = [...new Set(previews.flatMap(p => p.featureIds || []))];
  return { targetIds, path, review, areaTerrain: {
    ...action.terrain, affectsWalls: true, areaSnapshot: area, affectedFeatureIds, destructionTier: previews[0]?.tier,
    impacts: origins.map((origin, i) => ({ origin, guard: previews[i].guard })),
    hits: previews.flatMap(p => p.hits || []),
  } };
}

export function checkAreaPath(scene, map, resolution, overrides, applyTerrain) {
  const route = resolution.targeting?.path;
  if (!route || resolution.status !== 'pending' || resolution.reactionWindow?.countered) return;
  const actor = scene.tokens.find(t => t.id === (route.emitter || resolution.caster?.tokenId));
  const impact = !!resolution.terrain?.impacts?.length && applyTerrain !== false;
  if (!map || !actor || resolveTokenFloorId(actor, map) !== route.floorId ||
    route.emitter && (actor.x !== route.origins[0].x || actor.y !== route.origins[0].y))
    throw Error('施法路径已变化，请重新预览。');
  const targets = scene.tokens.filter(t => resolution.targeting.targetIds.includes(t.id));
  const blocked = areaBarriers(scene, map, route.floorId, null, [actor, route.origins, targets]);
  if (!blocked) return;
  if (route.origins.some(p => blocked(actor, p, impact))) throw Error('施法路径已变化，请重新预览。');
  if (impact) return; // The impact guards revalidate membership in commitActionArea.
  for (const token of targets) {
    if (overrides.get(token.id)?.skip) continue;
    if (route.origins.some((p, i) => (!route.hits || route.hits[i].includes(token.id)) && blocked(p, token)))
      throw Error('范围已被实体隔断，请重新预览。');
  }
}

export function commitActionArea(scene, map, resolution, undo, summary, applyTerrain) {
  const { terrain } = resolution;
  const { areaSnapshot: area, impacts } = terrain;
  const origins = impacts.map(p => p.origin);
  const previews = simulateImpacts(scene, map, area, origins);
  if (previews.some((p, i) => p.guard !== impacts[i].guard)) throw new Error('范围内棋子或地形已变化，请重新预览');
  if (!applyTerrain) {
    const intact = targetsWithoutDestruction(scene, map, area, origins,
      areaBarriers(scene, map, area.sourceFloorId, null, [origins, scene.tokens]));
    if (resolution.targets.some(t => !t.skipped && previews.some((p, i) =>
      p.targetIds.includes(t.tokenId) && !intact[i].targetIds.includes(t.tokenId))))
      throw new Error('跨层目标或墙后目标依赖本次破口，请保留地形破坏或重新预览');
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
