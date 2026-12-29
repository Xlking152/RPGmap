import { attackAreaToPolygon } from '../engine/geometry.js';
import { resolveAreaGeometry } from '../scene/area-impact.js';
import { previewActionArea } from './area-impact.js';
import { isAlly, isTargetInActionRange, resolveActionTargets } from './targeting.js';

// Only the host chooses the visible, reachable target list. A ruleset may
// supply additional impact polygons, but cannot opt into hidden tokens.
export function castArea({ action, casterToken, casterActor, actorsById, scene, tokens, origin, point,
  payload, ids, map, player, profile, floorId, terrainEnabled, issue, centres, combat }) {
  const { mode } = action.targeting;
  const stage = resolveActionTargets({ action, casterToken, casterActor, actorsById, scene: { ...scene, tokens },
    origin, targetPoint: point, headingDeg: payload.headingDeg, explicitTargetIds: ids, mapPackage: map, geometryOnly: true });
  let area = stage.areaSnapshot;
  if (payload.areaId) {
    const saved = !player && scene.attackAreas?.find(a => a.id === payload.areaId);
    if (!saved || !area || profile.centered || action.environmentDestruction?.pitDepthMeters != null)
      issue('invalid_spell_area', '所选法术或范围无法使用该模板');
    else {
      area = resolveAreaGeometry(scene, map, saved, floorId);
      if (area.sourceFloorId && floorId && area.sourceFloorId !== floorId) issue('invalid_spell_area', '模板与施法者不在同一楼层');
    }
  } else if (area && !profile.centered) {
    if (!point && (['circle', 'rect'].includes(mode) || payload.headingDeg == null)) issue('spell_aim_required', '请指定法术落点或方向');
    if (mode === 'rect' && point) area.origin = { x: point.x, y: point.y };
  }
  let targets = stage.targets;
  if (area) {
    if (!isTargetInActionRange({ origin, targetPoint: area.origin, rangeMeters: action.rangeMeters, mapPackage: map }).inRange)
      issue('target_out_of_range', '施法落点超过射程');
    if (action.environmentDestruction?.pitDepthMeters != null && point) {
      // Rectangle origins lie on the rear edge. Centre the pit on the cursor.
      const angle = area.headingDeg * Math.PI / 180;
      area.origin = { x: point.x - Math.sin(angle) * area.length / 2, y: point.y + Math.cos(angle) * area.length / 2 };
    }
    if (centres) profile.impacts=combat.impactAreas(centres,area,attackAreaToPolygon);
    const { targetIds, areaTerrain, path, review, blocked } = previewActionArea({ scene, map, action, area, floorId,
      casterToken: profile.releaseFrom || casterToken, terrainEnabled, impacts: profile.impacts, manual: profile.mode === 'manual' });
    if (blocked) issue('spell_path_blocked', '施法路径被实体阻挡，请重新选择落点。');
    if (path) {
      if (profile.releaseFrom) path.emitter = profile.releaseFrom.id;
      stage.path = path;
    }
    if (review?.size) stage.review = review;
    if (areaTerrain) stage.areaTerrain = areaTerrain;
    targets = tokens.filter(token => {
      if (!targetIds.has(token.id)) return false;
      if (profile.releaseFrom && (profile.releaseFrom.id===token.id || (profile.releaseFrom.actorLink!==false &&
          token.actorLink!==false && profile.releaseFrom.actorId===token.actorId))) return false;
      if (token.id === casterToken.id) return !profile.enemiesOnly && action.targeting.includeSelf;
      const ally = isAlly(casterActor, actorsById.get(token.actorId), casterToken, token);
      return profile.alliesOnly ? ally : profile.enemiesOnly ? !ally : !ally || action.targeting.includeAllies;
    });
    if (ids.length && !player) targets = targets.filter(t => ids.includes(t.id));
  }
  if (stage.outOfRangeTargetIds.length) issue('target_out_of_range', '目标超过法术射程');
  if (ids.some(id => !targets.some(t => t.id === id))) issue('invalid_spell_target', '目标不在可用范围内，请重新选择');
  const linked = new Set();
  targets = targets.filter(t => t.actorLink === false || !linked.has(t.actorId) && linked.add(t.actorId));
  return { stage, area, targets };
}
