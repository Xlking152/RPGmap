import { readRuntimeState } from '../../engine/state-access.js';
import { attackAreaToPolygon } from '../../engine/geometry.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { escapeHtml } from '../../ui/html.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { previewSpellCast } from '../spell-cast.js';
import { spellLevelFor } from '../../rulesets/pf1e/casting.js';
import { summarizeActionCard } from './io.js';

function role(api) {
  const connection = readConnectionState(api);
  if (connection?.connected || connection?.retainsServerState) return connection.session?.role === 'gm' ? 'gm' : 'player';
  return readRuntimeState(api).audienceProjection ? 'player' : 'offline';
}

export function castingOptions(api, casterActor, spellId) {
  if (!casterActor) return {};
  const sources = api.ruleset.actor.derive(casterActor).spellcasting?.sources;
  if (!sources?.length) return {};
  const options = sources.map(source => ({
    id: source.id, name: source.name, level: spellLevelFor(source, spellId), pools: source.pools,
    known: (source.type === 'spontaneous' ? source.knownSpellIds : source.spellbook).includes(spellId),
  })).filter(s => s.known && s.level != null);
  return { options, castingSourceId: options[0]?.id, chooseSource: sources.length > 1 };
}

export function spellPayload(session, isGm, confirm = false) {
  const { spell, action, casterToken, selectedTargetIds, targetPoint, headingDeg } = session;
  if (!casterToken) throw new Error('请先选中地图上的施法者');
  const payload = { sceneId: spell.sceneId, casterTokenId: casterToken.id, spellId: action.id };
  if (confirm && spell.chooseSource) throw new Error('请先选择施法职业');
  if (spell.castingSourceId) payload.castingSourceId = spell.castingSourceId;
  if (spell.preparedSlotId) payload.preparedSlotId = spell.preparedSlotId;
  if (['single', 'multi'].includes(action.targeting.mode)) payload.targetIds = [...selectedTargetIds];
  else if (action.targeting.mode !== 'self') {
    if (isGm && spell.areaId) payload.areaId = spell.areaId;
    else Object.assign(payload, { targetPoint, headingDeg });
    if (isGm) {
      if (spell.terrainEnabled !== undefined) payload.terrainEnabled = spell.terrainEnabled;
      if (session.allyOverridden) payload.includeAllies = action.targeting.includeAllies;
      if (confirm && spell.excluded?.size) {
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
    const result = previewSpellCast(state, spellPayload(session, gm), { mapPackage: api.mapPackage, ruleset: api.ruleset, source });
    spell.preparedSlotId ||= result.preparedSlotId;
    if (spell.chooseSource) result.errors.unshift('请选择施法职业');
    const scene = state.preferences?.worldV2?.scenes?.find(s => s.id === spell.sceneId);
    spell.hits = result.targetIds || [];
    const hitTokens = spell.hits.map(id => api.tokens.get(id)).filter(Boolean);
    const polygon = result.area ? attackAreaToPolygon(result.area) : null;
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
  const controllable = gm && area && !preview.centered;
  const hints = [];
  if (preview.sourceName && !spell.chooseSource) hints.push(`${preview.sourceName} CL ${preview.casterLevel} · DC ${preview.dc}`);
  const modeLabel = { automatic: '自动结算', assisted: '辅助结算', manual: '主持人裁定' }[preview.mode];
  if (modeLabel) hints.push(modeLabel);
  if (resource) hints.push(`${resource.spellLevel}环 ${resource.current}/${resource.max} · 消耗 ${resource.amount}`);
  else if (action.cost?.spellLevel === 0) hints.push('戏法 · 不消耗环位');
  const details = [];
  if (preview.action && preview.mode !== 'manual') {
    const current = preview.action;
    const card = summarizeActionCard({ ...current, terrain: null }, unit);
    if (current.check.kind === 'save') details.push(card.checkLabel);
    if (current.check.kind === 'attack') details.push('攻击检定');
    if (current.effects.damage.length || current.effects.healing) details.push(card.effectSummary);
  }
  const choices = gm && locked && area && hitTokens.length ? hitTokens.map(token => {
    const name = token.name || api.tokens.getActor?.(token.actorId)?.name || token.id;
    return `<button type="button" data-spell-target="${escapeHtml(token.id)}" aria-pressed="${!spell.excluded?.has(token.id)}">${escapeHtml(name)}</button>`;
  }).join('') : '';
  const selected = hitTokens.filter(t => !spell.excluded?.has(t.id));
  const allowed = !session.submitting && !spell.chooseSource && state.canConfirm && !errors.length && (!area || locked)
    && (!spell.excluded?.size || selected.length) && resource?.sufficient !== false;
  const note = gm ? gmNotes.join(' · ') : preview.mode && preview.mode !== 'automatic' ? '部分效果需要主持人裁定' : '';
  const warning = errors.filter(msg => msg !== '请选择有效目标' || locked).join(' · ') || (resource?.sufficient === false ? '剩余环位不足' : '');
  const selection = area
    ? locked ? `已圈选 ${selected.length} 名${choices ? ' · 点击姓名可排除' : ''}` : `点击地图定锚 · 命中 ${hitTokens.length} 名`
    : state.summary;
  return `<div class="spell-aim-main">
      ${renderIconBadge(action, { size: 36 })}
      <div><strong>${escapeHtml(action.name)}</strong><small>${escapeHtml(hints.join(' · '))}</small></div>
      <button type="button" class="primary-confirm" data-aim-confirm="true"${allowed ? '' : ' disabled'}>${session.submitting ? '施放中…' : '一键释放 ↵'}</button>
      <button type="button" class="secondary-cancel" data-aim-cancel="true">取消</button>
    </div>
    ${details.length ? `<small class="spell-aim-stats">${escapeHtml(details.join(' · '))}</small>` : ''}
    <div class="spell-aim-info">
      ${spell.chooseSource || spell.options?.length > 1 ? `<select data-spell-source aria-label="施法职业">
        ${spell.chooseSource ? '<option value="" disabled selected>选择施法职业</option>' : ''}
        ${spell.options.map(o => `<option value="${escapeHtml(o.id)}"${!spell.chooseSource && o.id === spell.castingSourceId ? ' selected' : ''}>${escapeHtml(o.name)} · ${o.level} 环</option>`).join('')}
      </select>` : ''}
      ${!spell.chooseSource && preview.choices?.length ? `<select data-spell-slot aria-label="准备位">
        ${preview.choices.map((s, i) => `<option value="${escapeHtml(s.id)}"${s.id === spell.preparedSlotId ? ' selected' : ''}>${escapeHtml(spell.options?.find(o => o.id === spell.castingSourceId)?.pools.find(p => p.id === s.poolId)?.name || '准备位')} · ${i + 1}</option>`).join('')}
      </select>` : ''}
      <span>${escapeHtml(selection)}</span>
      ${controllable && templates.length ? `<select data-spell-area aria-label="选用已保存模板"><option value="">地图瞄准</option>${templates.map(t => `<option value="${escapeHtml(t.id)}"${t.id === spell.areaId ? ' selected' : ''}>${escapeHtml(t.name || t.id)}</option>`).join('')}</select>` : ''}
      ${controllable && !preview.alliesOnly ? allies : ''}
      ${controllable && action.terrain?.enabled ? `<button type="button" data-spell-terrain aria-pressed="${Boolean(preview.terrainEnabled)}">地形破坏 ${preview.terrainEnabled ? '开' : '关'}</button>` : ''}
    </div>
    ${choices ? `<div class="spell-aim-choices">${choices}</div>` : ''}
    ${note ? `<small class="spell-aim-note">${escapeHtml(note)}</small>` : ''}
    ${warning ? `<small class="spell-aim-warning" role="status">${escapeHtml(warning)}</small>` : ''}`;
}

export async function commitSpell(api, session) {
  const resolutionId = globalThis.crypto?.randomUUID?.() || 'cast-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const payload = { ...spellPayload(session, role(api) !== 'player', true), resolutionId };
  await api.world.performOperations([{ type: 'scene.spell.cast', payload }], { source: 'spell:cast' });
  const messages = readRuntimeState(api).preferences?.chatSystem?.messages || [];
  const result = messages.find(m => m.data?.resolutionId === resolutionId);
  const text = result?.text || session.action.name + ' 已释放，详见战斗记录';
  api.setStatus?.(text);
  api.showToast?.(text, 'success');
  api.chat?.activate?.();
}
