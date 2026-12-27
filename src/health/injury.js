// A presentation hint only. No damage, death saves, actions or rule statuses
// may be inferred from a percentage change.
const colors = new Map([
  ['健康', '#80d8bc'], ['轻伤', '#e6d586'], ['重伤', '#ff9d44'],
  ['濒死', '#ff565f'], ['倒地', '#ff969a'],
]);

export function normalizeHealthBand(value) {
  return colors.has(value) ? value : null;
}

export function healthBand(health) {
  const { current, max } = health || {};
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0) return null;
  if (health.dead || (health.unconscious && !health.dying)) return '倒地';
  if (current <= max * 0.1) return '濒死';
  if (current <= max * 0.5) return '重伤';
  return current <= max * 0.75 ? '轻伤' : '健康';
}

export function healthBandColor(band, normal) {
  if (normal && !['重伤','濒死','倒地'].includes(band)) return normal;
  return colors.get(band) || '#b2c9c6';
}

// This numeric pair is explicitly projected by the server for the viewer.
// Do not resolve the underlying template or compute a percentage from a band.
export function visibleTokenHealth(token) {
  if (token?.audienceRestricted !== true || token.audienceVisibility !== 'precise') return null;
  const { current, max } = token.visibleHealth || {};
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0) return null;
  return { current, max };
}

// Public injury labels and GM-shared numbers are display-only. A restricted
// instance can share a template with an unrestricted instance.
export function isHealthRestricted(token, actor, baseActor) {
  return Boolean(token?.audienceRestricted || token?.audienceVisibility === 'vague'
    || token?.publicHealthBand || token?.visibleHealth || actor?.audienceRestricted || baseActor?.audienceRestricted);
}
