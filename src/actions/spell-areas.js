import { attackAreaToPolygon, pointInPolygon } from '../engine/geometry.js';
import { isTargetInActionRange } from './targeting.js';
import { executeActionPipeline } from './pipeline.js';

// Four independent centres, always validated against the visible tokens of
// the active floor. Missing coordinates mean all four at the normal cursor.
export function meteorCentres(profile, payload, tokens, point, origin, map, action, issue) {
  const list = payload.meteors;
  if (!profile.meteors) {
    if (list !== undefined) issue('invalid_spell_area', '该法术不支持多处落点');
    return;
  }
  if (payload.areaId) issue('invalid_spell_area', '请直接指定流星落点');
  if (list === undefined && !point) return;
  if (list !== undefined && (!Array.isArray(list) || list.length !== 4)) {
    issue('invalid_spell_area', '请选择四颗流星的落点');
    return;
  }
  return (list ?? Array(4).fill(point)).map((entry, i) => {
    const direct = entry?.tokenId !== undefined;
    const aim = direct ? tokens.find((t) => t.id === entry.tokenId) : entry;
    if (
      !aim ||
      !Number.isFinite(aim.x) ||
      !Number.isFinite(aim.y) ||
      aim.x < 0 ||
      aim.y < 0 ||
      aim.x > map.width ||
      aim.y > map.height ||
      (direct && (entry.x !== undefined || entry.y !== undefined))
    ) {
      issue('invalid_spell_point', `第 ${i + 1} 颗流星的目标或落点不可用`);
      return { x: origin.x, y: origin.y };
    }
    if (
      !isTargetInActionRange({ origin, targetPoint: aim, rangeMeters: action.rangeMeters, mapPackage: map }).inRange
    )
      issue('target_out_of_range', `第 ${i + 1} 颗流星落点超出范围`);
    return { x: aim.x, y: aim.y, ...(direct && { tokenId: aim.id }) };
  });
}

export function meteorAreas(centres, area) {
  return centres.map((position, index) => ({
    position,
    index,
    polygon: attackAreaToPolygon({ ...area, origin: { x: position.x, y: position.y } }),
  }));
}

// Use the pipeline once per sphere so each explosion shares its roll among
// its targets. Roll a direct hit only against the chosen token, separately
// from spell resistance, saves, and the later shared fire resistance budget.
export function rollMeteors(pipeline, impacts) {
  const { action, resolvedTargets } = pipeline;
  const byId = new Map();
  const fire = action.effects.damage[0];
  let result;
  const execute = (targets, check, damage, penalty) =>
    executeActionPipeline({
      ...pipeline,
      sharedAreaDamage: true,
      terrainEnabled: false,
      context: {
        ...pipeline.context,
        ...(penalty && { savePenalty: { targetId: penalty, value: -4, label: '流星直击' } }),
      },
      action: { ...action, check, effects: { ...action.effects, damage: [damage] } },
      resolvedTargets: { ...resolvedTargets, targets, targetIds: targets.map((t) => t.id) },
    });
  for (const { position, index, polygon } of impacts) {
    const targets = resolvedTargets.targets.filter((t) => pointInPolygon(t, polygon));
    if (!targets.length) continue;
    const focus = position.tokenId && targets.find((t) => t.id === position.tokenId);
    const label = '流星 ' + (index + 1);
    const direct =
      focus &&
      execute(
        [focus],
        {
          kind: 'attack',
          attackType: 'ranged_touch',
          defenseStat: 'touchAc',
          bonusFormula: '@combat.rangedAttack',
          critThreatMin: 20,
          critMultiplier: 2,
          confirmCrit: true,
        },
        { ...fire, formula: '2d6', damageType: '钝击', multiplyOnCrit: true, label: label + ' · 直击' }
      ).targets[0];
    const explosion = execute(
      targets,
      action.check,
      { ...fire, label: label + ' · 爆炸' },
      direct?.check.hit && focus.id
    );
    result ||= explosion;
    for (const item of explosion.targets) {
      const id = item.tokenId;
      if (!byId.has(id)) byId.set(id, { ...item, spellChecks: [], damageSegments: [] });
      const target = byId.get(id);
      if (focus?.id === id) {
        direct.check.label = label + ' · 直击 · ' + direct.check.label;
        target.spellChecks.push(direct.check);
        target.damageSegments.push(...direct.damageSegments);
      }
      item.check.label = label + ' · 爆炸 · ' + item.check.label;
      target.spellChecks.push(item.check);
      target.damageSegments.push(...item.damageSegments);
    }
  }
  if (!result) return executeActionPipeline(pipeline);
  result.action = action;
  result.targets = resolvedTargets.targets.map((t) => byId.get(t.id));
  result.targeting.targetIds = resolvedTargets.targetIds;
  return result;
}
