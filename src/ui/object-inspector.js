import { describeHealth } from '../health/model.js';
import { convertMetersForDisplay, formatDistance, resolveActiveDistanceUnit } from '../measurement/units.js';

const MOVEMENT_LABELS = Object.freeze({ walk: '步行', swim: '游泳', waterWalk: '水上行走', fly: '飞行' });

// Camera bounds approximate a district, not a building. Ignore overview frames
// and ambiguous overlap instead of claiming a precise place from either.
export function inspectorLocation(map, token, player) {
  if (token.placement === 'feature') {
    const feature = map.features?.find(item => item.id === token.featureId);
    const visible = !player || (!feature?.hidden && (feature?.visibility?.mode ?? 'public') === 'public');
    return { name: visible && feature?.name || '建筑内' };
  }
  const { x, y } = token;
  if (token.placement !== 'map' || !Number.isFinite(x) || !Number.isFinite(y)) return { name: '未放置' };
  const local = map.viewpoints?.filter(({ bounds: [l, t, r, b] }) =>
    r - l <= map.width / 4 && b - t <= map.height / 4 && x >= l && x <= r && y >= t && y <= b);
  return { name: local?.length === 1 ? local[0].name : '', coordinates: `x ${x.toFixed(1)} · y ${y.toFixed(1)}` };
}

function partyLabel(actor) {
  if (!actor.partyId) return '未分配';
  if (actor.partyId === 'party-default') return '玩家队伍';
  if (/^[a-z0-9]+(?:[-_:][a-z0-9]+)+$/i.test(actor.partyId)) return actor.type === 'pc' ? '玩家队伍' : '已分队';
  return actor.partyId;
}

export function describeObjectInspector(api, token, actor) {
  if (!actor || actor.audienceRestricted || token.audienceRestricted) return { restricted: true, health: null, properties: [] };
  const health = api.health?.resolveToken?.(token.id);
  const view = health ? describeHealth(health, { ruleset: api.ruleset }) : null;
  const max = Math.max(0, Number(health?.max) || 0);
  const source = token.id && api.vision?.getSource?.() === token.id ? api.vision.getVisibleRegion?.() : null;
  const precise = Number(source?.preciseRangeMeters ?? source?.rangeMeters);
  const vague = Number(source?.vagueRangeMeters ?? source?.rangeMeters);
  const unit = resolveActiveDistanceUnit(api);
  const compactNum = meters => {
    const val = convertMetersForDisplay(meters, unit);
    const rounded = Math.round(val * 10) / 10;
    return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1);
  };
  const vision = token.vision?.enabled === false ? '未启用'
    : !source ? '未选为来源'
      : Number.isFinite(precise) && Number.isFinite(vague) && vague !== precise
        ? `${compactNum(precise)} / ${compactNum(vague)} ${unit}`
        : Number.isFinite(precise) ? formatDistance(precise, unit, { showKm: false }) : '未配置';
  const mode = api.movement?.getPreferredMode?.(token.id) || token.movement?.mode || 'walk';
  const elevation = Number(token.elevationMeters) || 0;
  return {
    restricted: false,
    health: view ? {
      label: view.compactSummary || view.summary || '未配置',
      title: view.title || '生命',
      status: view.status || '',
      segments: max ? (view.segments || []).map(segment => ({
        label: String(segment.label || ''), color: /^#[0-9a-f]{6}$/i.test(segment.color || '') ? segment.color : '#36966c',
        percent: Math.max(0, Math.min(100, Number(segment.value) / max * 100 || 0)),
      })) : [],
    } : null,
    properties: [
      ['移动', MOVEMENT_LABELS[mode] || '未配置'],
      ['高度', (elevation < 0 ? '-' : '') + formatDistance(Math.abs(elevation), unit, { showKm: false })],
      ['视野', vision],
      ['队伍', partyLabel(actor)],
    ],
  };
}
