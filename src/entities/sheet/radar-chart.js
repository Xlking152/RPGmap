import { encodeEntityData, escapeEntityHtml } from '../sheet-renderer.js';
import { rulesetRegistry } from '../../ruleset/index.js';

const BONUS_TYPE_LABELS = {
  enhancement: '增强', morale: '士气', sacred: '神圣', profane: '亵渎',
  luck: '幸运', insight: '洞察', competence: '能力', circumstance: '环境',
  resistance: '抗力', dodge: '闪避', armor: '护甲', shield: '盾牌',
  natural: '天生', deflection: '偏斜', size: '体型', racial: '种族',
  trait: '特质', alchemical: '炼金', penalty: '减值', untyped: '无类型',
};

function signed(value) {
  const n = Math.trunc(Number(value) || 0);
  return n >= 0 ? `+${n}` : `${n}`;
}

function formatBreakdown(label, base, score, adjustment, calculation) {
  const parts = [`${label}：总值 ${score}（基础 ${base}）`];
  const applied = Array.isArray(calculation?.sources)
    ? calculation.sources.filter(item => item && item.applied !== false)
    : (Array.isArray(calculation?.applied) ? calculation.applied : []);
  if (Number(adjustment) && !applied.some(item => String(item?.sourceId || '').startsWith('runtime:'))) {
    parts.push(`临时调整 ${signed(adjustment)}`);
  }
  for (const item of applied) {
    const val = Number(item?.value ?? item?.delta ?? 0);
    if (!val && item?.mode !== 'set') continue;
    const src = item.sourceLabel || item.label || item.source || '修正';
    const typeText = item.bonusType && BONUS_TYPE_LABELS[item.bonusType] ? `（${BONUS_TYPE_LABELS[item.bonusType]}）` : '';
    parts.push(`${src} ${item.mode === 'set' ? `=${val}` : signed(val)}${typeText}`);
  }
  const suppressed = Array.isArray(calculation?.superseded)
    ? calculation.superseded
    : (Array.isArray(calculation?.suppressed) ? calculation.suppressed : []);
  if (suppressed.length) {
    parts.push(`同类不叠加已忽略 ${suppressed.length} 项`);
  }
  return parts.join('\n');
}

function resolveRadarConfig(actor, rulesetId = '', ruleset = null) {
  const rawId = String(ruleset?.id || rulesetId || actor?.rulesetId || '').trim();
  const id = rawId.split('@')[0];
  const resolved = ruleset || (rawId.includes('@') ? rulesetRegistry.require(rawId) : rulesetRegistry.get(rawId));
  return {
    id,
    radar: resolved?.ui?.radar || null,
    sheetStyle: resolved?.ui?.sheetStyle || null,
  };
}

export function buildRadarAxes(actor, derived = {}, { rulesetId = '', ruleset = null } = {}) {
  const { id, radar, sheetStyle } = resolveRadarConfig(actor, rulesetId, ruleset);
  const abilitiesDict = derived?.abilities && typeof derived.abilities === 'object' && !Array.isArray(derived.abilities)
    ? derived.abilities
    : null;
  const useModifierAxes = Boolean(
    radar?.showModifier === true
    || sheetStyle === 'score-mod'
    || (abilitiesDict && Object.keys(abilitiesDict).length >= 3)
  );

  if (useModifierAxes && abilitiesDict) {
    const axisDefs = Array.isArray(radar?.axisDefs) && radar.axisDefs.length >= 3
      ? radar.axisDefs
      : Object.keys(abilitiesDict).map(key => ({
          key,
          short: String(abilitiesDict[key]?.short || key).toUpperCase().slice(0, 3),
          label: String(abilitiesDict[key]?.label || key.toUpperCase()),
        }));
    const axes = axisDefs.map(def => {
      const entry = abilitiesDict[def.key] || { base: 10, adjustment: 0, score: 10, mod: 0 };
      const score = Number.isFinite(Number(entry.score)) ? Number(entry.score) : 10;
      const base = Number.isFinite(Number(entry.base)) ? Number(entry.base) : score;
      const mod = Number.isFinite(Number(entry.mod)) ? Number(entry.mod) : Math.floor((score - 10) / 2);
      const adjustment = Number(entry.adjustment) || 0;
      const check = entry.checkMod ?? mod;
      const expression = check === 0 ? '1d20' : `1d20${signed(check)}`;
      const injuries = [entry.damage && '伤害 ' + entry.damage, entry.drain && '吸取 ' + entry.drain].filter(Boolean).join(' · ');
      return {
        key: def.key,
        short: def.short || String(def.key).toUpperCase(),
        label: def.label || def.key,
        score,
        base,
        mod,
        adjustment,
        ...(injuries && {injuries}),
        tooltip: [formatBreakdown(`${def.label || def.key} (${def.short || def.key})`, base, score, adjustment, entry.calculation),
          injuries, check !== mod && '检定 ' + signed(check)].filter(Boolean).join(' · '),
        roll: entry.roll || { expression, label: `${def.label || def.key}检定`, kind: 'ability', ability: def.key },
      };
    });
    const scaleBase = Number(radar?.scaleBase) || 24;
    const scaleStep = Number(radar?.scaleStep) || 4;
    const peak = Math.max(scaleBase, ...axes.map(item => Math.max(item.score, item.base)));
    const scaleMax = peak <= scaleBase ? scaleBase : Math.ceil(peak / scaleStep) * scaleStep;
    return { kind: id || 'score-mod', showModifier: true, scaleMax, axes };
  }

  // Generic N-axis array model (supports arbitrary N >= 3 axes driven purely by derived.attributes)
  const rawAttrs = Array.isArray(derived?.attributes) ? derived.attributes : [];
  const axes = rawAttrs.map((attr, idx) => {
    const label = String(attr?.label || attr?.name || attr?.key || `属性${idx + 1}`);
    const score = Number.isFinite(Number(attr?.effective ?? attr?.total ?? attr?.value))
      ? Number(attr.effective ?? attr.total ?? attr.value)
      : 0;
    const base = Number.isFinite(Number(attr?.base ?? attr?.value))
      ? Number(attr.base ?? attr.value)
      : score;
    const short = String(attr?.short || label.slice(0, 2));
    const pool = Math.max(1, Math.trunc(score));
    const check = ruleset?.catalogue?.compendium?.checks?.attributeRoll;
    const roll = check ? check(score,label) : attr?.roll && attr.roll.expression
      ? attr.roll
      : { expression: `${pool}d10>=8`, label: `${label}检定`, kind: 'attribute', key: attr?.key || `attr-${idx}` };
    const tooltip = formatBreakdown(label, base, score, score - base, attr?.calculation);
    return {
      key: String(attr?.key || attr?.id || `attr-${idx}`),
      short,
      label,
      score,
      base,
      mod: Number.isFinite(Number(attr?.mod)) ? Number(attr.mod) : null,
      adjustment: score - base,
      tooltip,
      roll,
    };
  });
  if (axes.length < 3 && !ruleset?.catalogue?.compendium?.checks) {
    while (axes.length < 6) {
      const idx = axes.length;
      axes.push({
        key: `slot-${idx}`,
        short: `A${idx + 1}`,
        label: `属性 ${idx + 1}`,
        score: 0,
        base: 0,
        mod: null,
        adjustment: 0,
        tooltip: '未配置属性',
        roll: null,
      });
    }
  }
  const scaleBase = Number(radar?.scaleBase) || 5;
  const scaleStep = Number(radar?.scaleStep) || 5;
  const peak = Math.max(scaleBase, ...axes.map(item => Math.max(item.score, item.base)));
  const scaleMax = peak <= scaleBase
    ? scaleBase
    : peak <= scaleBase * 2
      ? scaleBase * 2
      : Math.ceil(peak / scaleStep) * scaleStep;
  return { kind: id || 'rating', showModifier: Boolean(radar?.showModifier), scaleMax, axes };
}

function polygonPoint(cx, cy, radius, index, count) {
  const safeCount = Math.max(3, Number(count) || 6);
  const angle = (-90 + (360 / safeCount) * index) * (Math.PI / 180);
  return {
    x: Number((cx + radius * Math.cos(angle)).toFixed(2)),
    y: Number((cy + radius * Math.sin(angle)).toFixed(2)),
  };
}

function pointsAttr(points) {
  return points.map(p => `${p.x},${p.y}`).join(' ');
}

function radarTitle(count) {
  const cnDigits = { 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九', 10: '十' };
  const prefix = cnDigits[count] || String(count);
  return `${prefix}维能力雷达`;
}

export function renderAbilityRadarSvg(actor, derived = {}, { rulesetId = '', ruleset = null, journal = false } = {}) {
  const { kind, showModifier, scaleMax, axes } = buildRadarAxes(actor, derived, { rulesetId, ruleset });
  if (axes.length < 3) return '';
  const count = axes.length;
  const cx = 140;
  const cy = 140;
  const maxR = count >= 8 ? 82 : 86;
  const labelR = journal ? 111 : count >= 8 ? maxR + 28 : maxR + 25;
  const ringLevels = [0.25, 0.5, 0.75, 1];

  const ringsHtml = ringLevels.map(ratio => {
    const pts = axes.map((_, i) => polygonPoint(cx, cy, maxR * ratio, i, count));
    return `<polygon class="sheet-radar-ring" points="${pointsAttr(pts)}"/>`;
  }).join('');

  const spokesHtml = axes.map((_, i) => {
    const end = polygonPoint(cx, cy, maxR, i, count);
    return `<line class="sheet-radar-spoke" x1="${cx}" y1="${cy}" x2="${end.x}" y2="${end.y}"/>`;
  }).join('');

  const basePoints = axes.map((axis, i) => {
    const ratio = Math.max(0.06, Math.min(1, Number(axis.base || 0) / scaleMax));
    return polygonPoint(cx, cy, maxR * ratio, i, count);
  });
  const effectivePoints = axes.map((axis, i) => {
    const ratio = Math.max(0.06, Math.min(1, Number(axis.score || 0) / scaleMax));
    return polygonPoint(cx, cy, maxR * ratio, i, count);
  });
  const hasDiff = axes.some(axis => axis.score !== axis.base);

  const verticesHtml = axes.map((axis, i) => {
    const pt = effectivePoints[i];
    const labelPt = polygonPoint(cx, cy, labelR, i, count);
    if (journal) labelPt.x = cx + (labelPt.x-cx) * (count>=8 ? 1.04 : 1.14);
    const rollAttr = axis.roll ? ` data-sheet-roll="${encodeEntityData(axis.roll)}"` : '';
    const subText = showModifier && axis.mod !== null ? `${axis.score} (${signed(axis.mod)})` : `${axis.score}`;
    const labelValue=journal ? escScore(axis,showModifier) : escapeEntityHtml(subText);
    return `<g class="sheet-radar-vertex${axis.roll ? ' interactive' : ''}" data-radar-axis="${escapeEntityHtml(axis.key)}"${rollAttr} ${axis.roll?'role="button" tabindex="0"':'aria-disabled="true"'} aria-label="${escapeEntityHtml(`${axis.label} ${axis.score}${axis.roll?'，点击掷检定':'，当前不可检定'}`)}">
      <title>${escapeEntityHtml(axis.tooltip)}</title>
      <circle class="sheet-radar-dot-halo" cx="${pt.x}" cy="${pt.y}" r="9"/>
      <circle class="sheet-radar-dot" cx="${pt.x}" cy="${pt.y}" r="4.5"/>
      ${journal?`<rect x="${labelPt.x-22}" y="${labelPt.y-20}" width="44" height="40" fill="transparent"/>`:''}
      <text class="sheet-radar-label" x="${labelPt.x}" y="${labelPt.y - 4}" text-anchor="middle">${escapeEntityHtml(axis.label)}</text>
      <text class="sheet-radar-value" x="${labelPt.x}" y="${labelPt.y + (journal?15:10)}" text-anchor="middle">${labelValue}</text>
    </g>`;
  }).join('');

  const title = radarTitle(count);
  return `<div class="sheet-radar-card" data-radar-kind="${escapeEntityHtml(kind)}" data-radar-scale="${scaleMax}" data-radar-axes="${count}">
    <div class="sheet-radar-head">
      <strong>${escapeEntityHtml(title)}</strong>
      <small>刻度 0–${scaleMax} · 点击顶点掷检定</small>
    </div>
    <svg class="sheet-radar-svg" viewBox="0 0 280 280" role="group" aria-label="${escapeEntityHtml(`${title}图`)}">
      <g class="sheet-radar-grid">${ringsHtml}${spokesHtml}</g>
      ${hasDiff ? `<polygon class="sheet-radar-base-poly" points="${pointsAttr(basePoints)}"/>` : ''}
      <polygon class="sheet-radar-poly" points="${pointsAttr(effectivePoints)}"/>
      ${verticesHtml}
    </svg>
  </div>`;
}

function escScore(axis,showModifier) {
  const score=escapeEntityHtml(axis.score);
  return showModifier && axis.mod!==null ? score+'<tspan dx="3">'+signed(axis.mod)+'</tspan>' : score;
}
