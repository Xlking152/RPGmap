import { developmentRules } from '../../ruleset/source-defaults.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { attackAreaToPolygon } from '../../engine/geometry.js';
import { formatDistance } from '../../measurement/units.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { escapeHtml } from '../../ui/html.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { previewAbilityCast, previewSpellCast } from '../spell-cast.js';
import { summarizeActionCard } from './io.js';
import { actionLabel, confirmActionCost, inspectAction } from '../../ui/battle/turn-warning.js';

// Targets, role-limited switches and request identity belong to the host.
const castFields = new Set(['sceneId', 'casterTokenId', 'spellId', 'actionId', 'action', 'resolutionId',
  'targetIds', 'areaId', 'targetPoint', 'headingDeg', 'terrainEnabled', 'includeAllies']);

function aiming(ruleset) {
  if (ruleset) return ruleset.presentation?.spellAim;
  return !globalThis.document && developmentRules.find(rule => rule.presentation?.spellAim)?.presentation.spellAim;
}

function role(api) {
  const connection = readConnectionState(api);
  if (connection?.connected || connection?.retainsServerState) return connection.session?.role === 'gm' ? 'gm' : 'player';
  return readRuntimeState(api).audienceProjection ? 'player' : 'offline';
}

export function castingOptions(api, casterActor, spellId) {
  if (!casterActor) return {};
  const sources = api.ruleset.actor.derive(casterActor).spellcasting?.sources;
  if (!sources?.length) return {};
  return api.ruleset.presentation?.castingOptions?.(sources, spellId) || {};
}

export function spellPayload(session, isGm, confirm = false, ruleset = null) {
  const { spell, action, casterToken, selectedTargetIds, targetPoint, headingDeg } = session;
  if (!casterToken) throw new Error('请先选中地图上的施法者');
  const options = aiming(ruleset)?.options?.(spell, targetPoint);
  const payload = { sceneId: spell.sceneId, casterTokenId: casterToken.id,
    ...(spell.ability ? { action: 'resolve', actionId: action.id } : { spellId: action.id }) };
  for (const [field, value] of Object.entries(options || {})) {
    if (!castFields.has(field) && !Object.hasOwn(Object.prototype, field)) payload[field] = value;
  }
  if (confirm && spell.chooseSource) throw new Error('请先选择施法职业');
  if (['single', 'multi'].includes(action.targeting.mode)) payload.targetIds = [...selectedTargetIds];
  else if (action.targeting.mode !== 'self') {
    if (isGm && spell.areaId) payload.areaId = spell.areaId;
    else Object.assign(payload, { targetPoint, headingDeg });
    if (isGm) {
      if (spell.terrainEnabled !== undefined) payload.terrainEnabled = spell.terrainEnabled;
      if (session.allyOverridden) payload.includeAllies = action.targeting.includeAllies;
      if (confirm && !payload.excludedTargetIds && spell.excluded?.size) {
        payload.targetIds = spell.hits.filter(id => !spell.excluded.has(id));
        if (!payload.targetIds.length) throw new Error('请至少保留一个目标');
      }
    }
  }
  return payload;
}

export function spellPreview(api, session) {
  const state = readRuntimeState(api);
  const source = { role: role(api) };
  const gm = source.role !== 'player';
  const { spell } = session;
  try {
    const result = (spell.ability ? previewAbilityCast : previewSpellCast)(state, spellPayload(session, gm, false, api.ruleset), { mapPackage: api.mapPackage, ruleset: api.ruleset, source });
    const origins = aiming(api.ruleset)?.afterPreview?.(spell, result);
    const scene = state.preferences?.worldV2?.scenes?.find(s => s.id === spell.sceneId);
    spell.hits = result.eligibleTargetIds || result.targetIds || [];
    const hitTokens = spell.hits.map(id => api.tokens.get(id)).filter(Boolean);
    const polygon = result.area ? attackAreaToPolygon(result.area) : null;
    if (origins?.length && result.area) result.polygons = origins.map(origin => attackAreaToPolygon({ ...result.area, origin }));
    return { ...result, gm, polygon, hitTokens, templates: gm ? scene?.attackAreas || [] : [] };
  } catch (error) {
    spell.hits = [];
    return { gm, errors: [error.message || '无法预览法术'], hitTokens: [], templates: [] };
  }
}

export function spellControls(api, session, preview, state, allies, unit) {
  const { spell, action, locked } = session;
  const area = !['self','single','multi'].includes(action.targeting.mode);
  const { gm, hitTokens, templates, resource, errors = [], gmNotes = [] } = preview;
  const controllable = gm && area && !spell.ability && !preview.centered;
  const currentAction = preview.action || action;
  const pitDepth = currentAction.environmentDestruction?.pitDepthMeters;
  const destruction = pitDepth != null ? '造坑 ' + formatDistance(pitDepth, unit)
    : currentAction.environmentDestruction?.mode === 'to_rubble' ? '炸成废墟' : '破坏一层';
  const hints = [];
  const turn = inspectAction(api, session.casterToken?.id, preview.turnKind);
  if (turn) hints.push(actionLabel(turn));
  if (preview.action?.effects.applyStatuses.some(s => s.duration)) hints.push('仅战斗计时');
  if (preview.sourceName && !spell.chooseSource) hints.push(`${preview.sourceName} CL ${preview.casterLevel} · DC ${preview.dc}`);
  const modeLabel = { automatic: '自动结算', assisted: '辅助结算', manual: '主持人裁定' }[preview.mode];
  if (modeLabel) hints.push(modeLabel);
  if (resource) hints.push(`${resource.type === 'resource' || resource.type === 'repeat' ? resource.label : resource.spellLevel + '环'} ${resource.current}/${resource.max} · 消耗 ${resource.amount}`);
  else if (action.cost?.spellLevel === 0) hints.push('戏法 · 不消耗环位');
  const controls = aiming(api.ruleset);
  const details = controls?.details?.(spell, preview) || [];
  if (preview.action && preview.mode !== 'manual') {
    const current = preview.action;
    const card = summarizeActionCard({ ...current, terrain: null }, unit, api.ruleset);
    if (current.check.kind === 'save') details.push(card.checkLabel);
    if (current.check.kind === 'attack') {
      const roll = preview.attacks?.[0]?.check;
      details.push(roll ? `命中 ${roll.modifier >= 0 ? '+' : ''}${roll.modifier}${gm ? ' · ' + roll.defenseLabel + ' ' + roll.targetValue : ''}` : '攻击检定');
    }
    if (preview.calculation) details.push(preview.calculation.summary);
    if (preview.components?.summary) details.push('成分 · '+preview.components.summary);
    if (preview.powerCheck) details.push(preview.powerCheck.label+' · '+preview.powerCheck.expression+
      (preview.powerCheck.dc!=null?' vs DC '+preview.powerCheck.dc:''));
    if (spell.ability) {
      details.push((preview.grantCaster ? '赋予自己 · ' : '') + api.ruleset.actor.ruleCards.pack.active.effectDetail(current, preview.definition));
    } else if (preview.definition) {
      const op = current.effects.applyStatuses.find(item => item.statusId === preview.definition.id);
      details.push(preview.definition.description + ' · ' + (op?.duration ? op.duration.value + ' 轮' : '直到解除'));
    } else if (current.effects.damage.length || current.effects.healing) details.push(card.effectSummary);
  }
  if (preview.exclusionLimit != null) details.push('甄选排除 ' + (spell.excluded?.size || 0) + '/' + preview.exclusionLimit);
  const choices = (gm || preview.exclusionLimit > 0) && locked && area && hitTokens.length ? hitTokens.map(token => {
    const name = token.name || api.tokens.getActor?.(token.actorId)?.name || token.id;
    return `<button type="button" data-spell-target="${escapeHtml(token.id)}" aria-pressed="${!spell.excluded?.has(token.id)}">${escapeHtml(name)}</button>`;
  }).join('') : '';
  const selected = hitTokens.filter(t => !spell.excluded?.has(t.id));
  const sections = controls?.render?.(session, preview, selected);
  const allowed = !session.submitting && !spell.chooseSource && state.canConfirm && !errors.length && (!area || locked)
    && (!spell.excluded?.size || selected.length) && resource?.sufficient !== false;
  const note = gm ? gmNotes.join(' · ') : preview.mode && preview.mode !== 'automatic' ? '部分效果需要主持人裁定' : '';
  const warning = errors.filter(msg => msg !== '请选择有效目标' || locked).join(' · ') || (resource?.sufficient === false ? '剩余资源不足' : turn?.warning);
  const selection = area
    ? locked ? `已圈选 ${selected.length} 名${choices ? ' · 点击姓名可排除' : ''}` : `点击地图定锚 · 命中 ${hitTokens.length} 名`
    : state.summary;
  return `<div class="spell-aim-main">
      ${renderIconBadge(action, { size: 36, ruleset: api.ruleset })}
      <div><strong>${escapeHtml(action.name)}</strong><small>${escapeHtml(hints.join(' · '))}</small></div>
      <button type="button" class="primary-confirm" data-aim-confirm="true"${allowed ? '' : ' disabled'}>${session.submitting ? '施放中…' : '一键释放 ↵'}</button>
      <button type="button" class="secondary-cancel" data-aim-cancel="true">取消</button>
    </div>
    ${details.length ? `<small class="spell-aim-stats">${escapeHtml(details.join(' · '))}</small>` : ''}
    <div class="spell-aim-info">
      ${sections?.fields || ''}
      <span>${escapeHtml(selection)}</span>
      ${controllable && pitDepth == null && sections?.useTemplate !== false && templates.length ? `<select data-spell-area aria-label="选用已保存模板"><option value="">地图瞄准</option>${templates.map(t => `<option value="${escapeHtml(t.id)}"${t.id === spell.areaId ? ' selected' : ''}>${escapeHtml(t.name || t.id)}</option>`).join('')}</select>` : ''}
      ${controllable && !preview.alliesOnly ? allies : ''}
      ${controllable && currentAction.terrain?.enabled ? `<button type="button" data-spell-terrain aria-pressed="${Boolean(preview.terrainEnabled)}">地形破坏 ${preview.terrainEnabled ? '开' : '关'} · ${escapeHtml(destruction)}</button>` : ''}
    </div>
    ${sections?.extra || ''}
    ${choices ? `<div class="spell-aim-choices">${choices}</div>` : ''}
    ${note ? `<small class="spell-aim-note">${escapeHtml(note)}</small>` : ''}
    ${warning ? `<small class="spell-aim-warning" role="status">${escapeHtml(warning)}</small>` : ''}`;
}

export async function commitSpell(api, session) {
  const resolutionId = globalThis.crypto?.randomUUID?.() || 'cast-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const payload = { ...spellPayload(session, role(api) !== 'player', true, api.ruleset), resolutionId };
  if (api.ruleset?.combat?.actionBudget && readRuntimeState(api).preferences?.combatSystem?.combat?.state === 'active') {
    const preview = spellPreview(api, session);
    Object.assign(payload, await confirmActionCost(api, payload.casterTokenId, preview.turnKind, session.action.name));
  }
  const type = session.spell.ability ? 'scene.ability' : 'scene.spell.cast';
  await api.world.performOperations([{ type, payload }], { source: session.spell.ability ? 'ability:cast' : 'spell:cast' });
  const messages = readRuntimeState(api).preferences?.chatSystem?.messages || [];
  const result = messages.find(m => m.data?.resolutionId === resolutionId);
  const text = result?.text || session.action.name + ' 已释放，详见战斗记录';
  api.setStatus?.(text);
  api.showToast?.(text, 'success');
  api.chat?.activate?.();
}
