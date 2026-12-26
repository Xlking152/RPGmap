import { previewSceneArea } from './area-impact.js';
import { attackAreaToPolygon } from '../engine/geometry.js';
import { resolveEffectiveSceneLights } from '../vision/lighting-model.js';
import { commitDamageEvent, commitProgressiveDamageEvent, createDamagePreview, damagePreviewSignature } from '../engine/state.js';

export function buildAttackDraft(area, map, { distanceMeters, headingDeg, angleDeg, severeDamage, craterEnabled }, scene = null) {
  const scale = Number(map.metersPerUnit ?? 1);
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(distanceMeters) || distanceMeters <= 0
      || !Number.isFinite(headingDeg) || !Number.isFinite(angleDeg) || angleDeg <= 0 || angleDeg >= 360) {
    throw new Error('请输入有效的距离和角度');
  }
  const resolved = { ...area, destructionEnabled: true, severeDamage, craterEnabled, radius: distanceMeters / scale,
    range: distanceMeters / scale, headingDeg: ((headingDeg % 360) + 360) % 360, angleDeg };
  const preview = scene ? previewSceneArea(scene, map, resolved, resolved.sourceFloorId)
    : createDamagePreview(resolved, map.features, resolved.destructionTargets, map);
  return { area: resolved, preview, polygon: attackAreaToPolygon(resolved) };
}

export function buildAttackOperation(scene, draft, map = null) {
  const before = { sceneEvents: scene.sceneEvents || [] };
  const after = map?.destructionRules
    ? (() => {
      if (damagePreviewSignature(draft.area) !== draft.preview.signature) throw new Error('范围参数已变化，请重新预览');
      return commitProgressiveDamageEvent(before, draft.area, map.features, draft.area.destructionTargets, {
        ...map, lights: resolveEffectiveSceneLights({ lights: scene.lights ?? map.lights }, before.sceneEvents),
      }).state;
    })()
    : commitDamageEvent(before, draft.area, draft.preview);
  if (after === before) throw new Error('此范围没有可应用的地物破坏');
  return { type: 'scene.content.replace', payload: {
    sceneId: scene.id, expectedActiveSceneId: scene.id, expectedSceneEvents: before.sceneEvents,
    expectedAttackAreas: scene.attackAreas || [], attackAreas: [...(scene.attackAreas || []), draft.area],
    sceneEvents: after.sceneEvents,
  } };
}
