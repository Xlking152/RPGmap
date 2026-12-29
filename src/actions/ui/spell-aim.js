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
import { groundFields } from './spell-ground.js';

// Targets, role-limited switches and request identity belong to the host.
const castFields = new Set(['sceneId', 'casterTokenId', 'spellId', 'actionId', 'action', 'resolutionId',
  'targetIds', 'areaId', 'targetPoint', 'headingDeg', 'terrainEnabled', 'includeAllies',
  'ground','groundAvoidIds','groundGuard']);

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
  if (spell.ground) {
    if (confirm && (!session.locked || !spell.guard)) throw Error('请在地图上重新确认落点');
    Object.assign(payload,{ground:{},targetPoint,headingDeg});
    for (const key of ['lengthMeters','hotSide']) if (spell.ground[key]!=null) payload.ground[key]=spell.ground[key];
    if (confirm) payload.groundGuard=spell.guard;
    if (isGm && spell.groundAvoidIds?.size) payload.groundAvoidIds=[...spell.groundAvoidIds];
    for (const k of ['effectChoice','repeatOf','excludedTargetIds','focusedTargetId']) delete payload[k];
  } else if (['single', 'multi'].includes(action.targeting.mode)) payload.targetIds = [...selectedTargetIds];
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

// Hover is local. Only an anchored, valid draft asks the host for its
// authoritative footprint, targets and guard. An older request cannot
// publish into a later draft, even when the user returns to the same point.
function remoteGround(api,session,payload,result,repaint) {
  const {spell}=session,key=result.inputGuard;
  if (!session.locked || !key || result.errors.length) {
    spell.remote=null;
    return;
  }
  if (repaint && spell.remote?.key!==key) {
    const request=spell.remote={key};
    void (async()=>{
      try {
        if (!api.multiplayer?.previewGround) throw Error('请重新连接后核对地图落点');
        const reply=await api.multiplayer.previewGround(payload);
        if (!reply?.ground?.guard && !reply?.errors?.length) throw Error('地图预览不可用');
        request.reply=reply;
      } catch (error) { request.error=error.message || '请重新连接后重试'; }
      if (spell.remote===request) repaint(session);
    })();
  }
  const {reply,error}=spell.remote?.key===key ? spell.remote : {};
  result.ground=reply?.ground || {...result.ground,guard:null};
  if (reply?.ground?.resource) result.resource=reply.ground.resource;
  result.targetIds=reply?.targetIds || [];
  if (reply) result.errors.push(...(reply.errors || []));
  else if (error) {result.errors.push(error); result.retry=true;}
  else result.waiting=true;
}

export function spellPreview(api, session, repaint) {
  const state = readRuntimeState(api);
  const source = { role: role(api) };
  const gm = source.role !== 'player';
  const { spell } = session;
  try {
    const payload=spellPayload(session,gm,false,api.ruleset);
    const result = (spell.ability ? previewAbilityCast : previewSpellCast)(state,payload,{ mapPackage: api.mapPackage, ruleset: api.ruleset, source });
    const origins = aiming(api.ruleset)?.afterPreview?.(spell, result);
    const scene = state.preferences?.worldV2?.scenes?.find(s => s.id === spell.sceneId);
    const polygon = result.area ? attackAreaToPolygon(result.area) : null;
    if (spell.ground) {
      const floor=api.floors?.getActiveFloorId?.();
      if (floor && result.ground?.floorId && floor!==result.ground.floorId)
        result.errors.push('请返回施法者所在楼层');
      result.inputGuard=result.ground?.guard;
      if (typeof __RPGMAP_HOSTED__!=='undefined' && __RPGMAP_HOSTED__ || api.multiplayer?.previewGround)
        remoteGround(api,session,payload,result,repaint);
      result.polygons=result.ground?.outline || (polygon ? [polygon] : []);
    }
    spell.hits = result.eligibleTargetIds || result.targetIds || [];
    const hitTokens = spell.hits.map(id => api.tokens.get(id)).filter(t=>t && !t.hidden && t.audienceVisibility!=='vague');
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
  const ground=preview.ground;
  const controllable = gm && area && !spell.ability && !preview.centered && !spell.ground;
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
  if (ground) details.push(ground.summary);
  if (ground?.formulas) {
    const {through,near,far}=ground.formulas;
    details.push('穿墙 '+through+' · 热侧 '+formatDistance(ground.nearMeters,unit)+' 内 '+near+
      '，再到 '+formatDistance(ground.farMeters,unit)+' '+far);
  }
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
    } else if (!ground?.formulas && (current.effects.damage.length || current.effects.healing)) details.push(card.effectSummary);
  }
  if (!spell.ground && preview.exclusionLimit != null) details.push('甄选排除 ' + (spell.excluded?.size || 0) + '/' + preview.exclusionLimit);
  const choices = !spell.ground && (gm || preview.exclusionLimit > 0) && locked && area && hitTokens.length ? hitTokens.map(token => {
    const name = token.name || api.tokens.getActor?.(token.actorId)?.name || token.id;
    return `<button type="button" data-spell-target="${escapeHtml(token.id)}" aria-pressed="${!spell.excluded?.has(token.id)}">${escapeHtml(name)}</button>`;
  }).join('') : '';
  const selected = hitTokens.filter(t => !spell.excluded?.has(t.id));
  const sections = controls?.render?.(session, preview, selected);
  // Capture the guard of the preview actually displayed to the user. A
  // re-render during confirmation must not authorize a newer position.
  if (spell.ground && !session.submitting) {
    spell.guard=locked && !errors.length && !ground?.conflicts?.length && ground?.guard;
    spell.review=ground?.requiresApproval;
  }
  const allowed = (!spell.ground || spell.guard) && !session.submitting && !spell.chooseSource && state.canConfirm && !errors.length && (!area || locked)
    && (!spell.excluded?.size || selected.length) && resource?.sufficient !== false;
  const note = gm ? [...gmNotes,...(ground?.warnings || [])].join(' · ') :
    ground?.requiresApproval ? 'GM 批准后扣费并生效' : preview.mode && preview.mode !== 'automatic' ? '部分效果需要主持人裁定' : '';
  const warning = errors.filter(msg => msg !== '请选择有效目标' || locked).join(' · ') ||
    (ground?.conflicts?.length && (gm ? ground.conflicts[0].message : '此处无法施放，请重新瞄准')) ||
    (resource?.sufficient === false ? '剩余资源不足' : turn?.warning);
  const selection = spell.ground ? (locked ? '已定锚 · 滚轮旋转' : '点击地图定位中心')+
    (selected.length ? ' · 波及 '+selected.length+' 名' : '') : area
    ? locked ? `已圈选 ${selected.length} 名${choices ? ' · 点击姓名可排除' : ''}` : `点击地图定锚 · 命中 ${hitTokens.length} 名`
    : state.summary;
  return `<div class="spell-aim-main">
      ${renderIconBadge(action, { size: 36, ruleset: api.ruleset })}
      <div><strong>${escapeHtml(action.name)}</strong><small>${escapeHtml(hints.join(' · '))}</small></div>
      <span class="spell-aim-choices">
        <button type="button" class="primary-confirm" data-aim-confirm="true"${allowed ? '' : ' disabled'}>${preview.waiting ? '核对中…' : session.submitting ? '提交中…' : ground?.requiresApproval ? '提交审批 ↵' : ground ? '确认施放 ↵' : '一键释放 ↵'}</button>
        <button type="button" class="secondary-cancel" data-aim-cancel="true"${session.submitting ? ' disabled' : ''}>取消</button>
      </span>
    </div>
    ${details.length ? `<small class="spell-aim-stats">${escapeHtml(details.join(' · '))}</small>` : ''}
    <div class="spell-aim-info">
      ${groundFields(session,preview)}
      ${preview.retry ? '<button type="button" data-ground-retry>重新核对</button>' : ''}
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
  const payload = spellPayload(session, role(api) !== 'player', true, api.ruleset);
  if (api.ruleset?.combat?.actionBudget && readRuntimeState(api).preferences?.combatSystem?.combat?.state === 'active') {
    const preview = spellPreview(api, session);
    Object.assign(payload, await confirmActionCost(api, payload.casterTokenId, preview.turnKind, session.action.name, null, preview.ground?.requiresApproval));
  }
  // Reuse the operation identity after a dropped acknowledgement. A changed
  // decision, location or guard is a different cast.
  const key=session.spell.ground && JSON.stringify(payload);
  const resolutionId = key && session.spell.attempt?.key===key ? session.spell.attempt.id :
    globalThis.crypto?.randomUUID?.() || 'cast-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  if (key) session.spell.attempt={key,id:resolutionId};
  payload.resolutionId=resolutionId;
  const type = session.spell.ability ? 'scene.ability' : 'scene.spell.cast';
  await api.world.performOperations([{ type, payload }], { source: session.spell.ability ? 'ability:cast' : 'spell:cast',
    ...(key && { requestedOperationId: resolutionId }) });
  const messages = readRuntimeState(api).preferences?.chatSystem?.messages || [];
  const result = messages.find(m => m.data?.resolutionId === resolutionId);
  const text = result?.text || session.action.name + (session.spell.ground && session.spell.review ? ' 已提交，等待 GM 审批' : ' 已释放，详见战斗记录');
  api.setStatus?.(text);
  api.showToast?.(text, 'success');
  api.chat?.activate?.();
}
