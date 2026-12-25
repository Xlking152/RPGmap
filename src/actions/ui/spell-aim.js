import { metamagicLabel } from '../../rulesets/pf1e/metamagic.js';
import { spellRankPicker } from './spell-rank.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { attackAreaToPolygon } from '../../engine/geometry.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { escapeHtml } from '../../ui/html.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { previewAbilityCast, previewSpellCast } from '../spell-cast.js';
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
  const payload = { sceneId: spell.sceneId, casterTokenId: casterToken.id,
    ...(spell.ability ? { action: 'resolve', actionId: action.id } : { spellId: action.id }) };
  if (confirm && spell.chooseSource) throw new Error('请先选择施法职业');
  if (spell.castingSourceId) payload.castingSourceId = spell.castingSourceId;
  if (spell.repeatOf) payload.repeatOf = spell.repeatOf;
  else if (spell.preparedSlotId) payload.preparedSlotId = spell.preparedSlotId;
  for (const key of ['slotLevel', 'heighten', 'prepareOnCast', 'metamagic']) if (spell[key] !== undefined) payload[key] = spell[key];
  if (spell.energyType) payload.energyType = spell.energyType;
  if (spell.projectiles) payload.projectiles = spell.projectiles;
  if (spell.fixedImpacts?.length || spell.direct) {
    const impacts=[...(spell.fixedImpacts || [])];
    while (impacts.length<4) impacts.push(spell.direct ? {tokenId:spell.direct} : targetPoint);
    payload.meteors=impacts;
  }
  if (spell.sharpDiscs) payload.sharpDiscs = spell.sharpDiscs;
  if (spell.focusedTargetId) payload.focusedTargetId = spell.focusedTargetId;
  if (spell.metamagic?.includes('selective') && spell.excluded?.size) payload.excludedTargetIds = [...spell.excluded];
  if (spell.powerValues) payload.powerValues={...spell.powerValues};
  if (spell.effectChoice) payload.effectChoice = spell.effectChoice;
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
    const result = (spell.ability ? previewAbilityCast : previewSpellCast)(state, spellPayload(session, gm), { mapPackage: api.mapPackage, ruleset: api.ruleset, source });
    if (!spell.repeatOf) spell.preparedSlotId ||= result.preparedSlotId;
    else if (result.effectChoice && result.effectOptions?.length===1) spell.effectChoice=result.effectChoice;
    if (spell.chooseSource) result.errors.unshift('请选择施法职业');
    const scene = state.preferences?.worldV2?.scenes?.find(s => s.id === spell.sceneId);
    spell.hits = result.eligibleTargetIds || result.targetIds || [];
    const hitTokens = spell.hits.map(id => api.tokens.get(id)).filter(Boolean);
    const polygon = result.area ? attackAreaToPolygon(result.area) : null;
    if (result.meteors?.length && result.area) {
      result.polygons = result.meteors.filter((p,i,a)=>a.findIndex(q=>q.x===p.x && q.y===p.y)===i)
        .map(p=>attackAreaToPolygon({...result.area,origin:p}));
    }
    return { ...result, gm, polygon, hitTokens, templates: gm ? scene?.attackAreas || [] : [] };
  } catch (error) {
    spell.hits = [];
    return { gm, errors: [error.message || '无法预览法术'], hitTokens: [], templates: [] };
  }
}

function volleyControls(volley, tokens) {
  if (!volley || volley.count === 1 && volley.type !== 'disc') return '';
  const { count, type, targets, sharpDiscs } = volley;
  const name = { missile:'飞弹', disc:'石盘', sphere:'闪电球', ray:'射线' }[type];
  const inputs = targets.length < 2 ? '' : targets.map(({ id, count:n, first }) => {
    const token = tokens.find(t => t.id === id);
    const values = Array.from({ length:count - targets.length + 1 }, (_, i) =>
      `<option${n === i+1 ? ' selected' : ''}>${i+1}</option>`).join('');
    const prefix = type === 'disc' ? (n > 1 ? first + '–' + (first+n-1) : first) + ' 号 · ' : '';
    return `<label>${prefix}${escapeHtml(token?.name || id)} <select data-spell-projectiles>${values}</select></label>`;
  }).join('');
  const edges = sharpDiscs ? Array.from({ length:count }, (_,i) =>
    `<label><input type="checkbox" data-sharp-disc="${i+1}"${sharpDiscs.includes(i+1) ? ' checked' : ''}>${i+1} 号锐缘</label>`).join('') : '';
  return `<div class="spell-aim-info"><b>${name} × ${count}</b>${inputs || (count > 1 ? '可再点选其他目标' : '')}${edges}</div>`;
}

export function spellControls(api, session, preview, state, allies, unit) {
  const { spell, action, locked } = session;
  const area = !['self','single','multi'].includes(action.targeting.mode);
  const { gm, hitTokens, templates, resource, errors = [], gmNotes = [] } = preview;
  const controllable = gm && area && !spell.ability && !preview.centered;
  const hints = [];
  if (preview.action?.effects.applyStatuses.some(s => s.duration)) hints.push('仅战斗计时');
  if (preview.sourceName && !spell.chooseSource) hints.push(`${preview.sourceName} CL ${preview.casterLevel} · DC ${preview.dc}`);
  const modeLabel = { automatic: '自动结算', assisted: '辅助结算', manual: '主持人裁定' }[preview.mode];
  if (modeLabel) hints.push(modeLabel);
  if (resource) hints.push(`${resource.type === 'resource' || resource.type === 'repeat' ? resource.label : resource.spellLevel + '环'} ${resource.current}/${resource.max} · 消耗 ${resource.amount}`);
  else if (action.cost?.spellLevel === 0) hints.push('戏法 · 不消耗环位');
  const details = [];
  if (preview.slotLevel > preview.spellLevel) details.push(`原 ${preview.spellLevel} 环 · 有效 ${preview.effectiveLevel} 环 · ${[metamagicLabel(preview.metamagic), spell.heighten ? '升阶' : ''].filter(Boolean).join('＋') || '高环代付'}`);
  if (preview.replacedSpellId) details.push('将消耗「' + (preview.choices.find(s=>s.id===spell.preparedSlotId)?.exchangeName || preview.replacedSpellId) + '」的准备位');
  if (preview.selfRounds) details.push('转变者 · 仅自己 +' + preview.selfRounds + ' 轮');
  if (spell.prepareOnCast) details.push('确认已满足补准备的时间与环境条件后再施放');
  if (preview.action && preview.mode !== 'manual') {
    const current = preview.action;
    const card = summarizeActionCard({ ...current, terrain: null }, unit);
    if (preview.pool?.kind === 'temp') details.push('临时生命 +' +
      (preview.pool.dice ? preview.pool.dice + '+' : '') + preview.pool.amount);
    if (preview.pool?.kind === 'stone') details.push('DR 10/精金，最多吸收 ' + preview.pool.amount);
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
  const allowed = !session.submitting && !spell.chooseSource && state.canConfirm && !errors.length && (!area || locked)
    && (!spell.excluded?.size || selected.length) && resource?.sufficient !== false;
  const note = gm ? gmNotes.join(' · ') : preview.mode && preview.mode !== 'automatic' ? '部分效果需要主持人裁定' : '';
  const warning = errors.filter(msg => msg !== '请选择有效目标' || locked).join(' · ') || (resource?.sufficient === false ? '剩余资源不足' : '');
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
      ${!spell.chooseSource ? spellRankPicker(preview.slotOptions,preview.repeat,spell.repeatOf) : ''}
      ${preview.requiresFocus && selected.length ? `<select data-spell-focus aria-label="集中法术目标">
        <option value="">集中目标 · DC ${preview.focusedDc}</option>
        ${selected.map(t=>`<option value="${escapeHtml(t.id)}"${spell.focusedTargetId===t.id ? ' selected' : ''}>${escapeHtml(t.name || t.id)} · DC ${preview.focusedDc}</option>`).join('')}
      </select>` : ''}
      ${preview.powerInputs?.map(field=>{
      const {id,min,max,step,label,value}=field;
      const title=escapeHtml(label),key=escapeHtml(id);
      if (min===0 && max===1 && step===1) return `<label><input type="checkbox" data-power-value="${key}"${value?' checked':''}> ${title}</label>`;
      return `<label>${title} <input type="number" min="${min}" max="${max}" step="${step}" value="${value}" data-power-value="${key}"></label>`;
    }).join('') || ''}
    ${preview.effectOptions ? `<select data-spell-effect-choice aria-label="选择生效方式或检定">
        <option value="">选择生效方式</option>
        ${preview.effectOptions.map(o => `<option value="${escapeHtml(o.id)}"${(spell.effectChoice || preview.effectChoice) === o.id ? ' selected' : ''}>${escapeHtml(o.name)}</option>`).join('')}
      </select>` : ''}
      ${preview.energyOptions ? `<select data-spell-energy aria-label="抵抗能量类型">
        <option value="">选择能量类型</option>
        ${preview.energyOptions.map(o => `<option value="${escapeHtml(o.id)}"${spell.energyType === o.id ? ' selected' : ''}>${escapeHtml(o.name)}</option>`).join('')}
      </select>` : ''}
      ${!spell.chooseSource && preview.choices?.length ? `<select data-spell-slot aria-label="准备位">
        ${preview.choices.map((s, i) => `<option value="${escapeHtml(s.id)}"${s.id === spell.preparedSlotId ? ' selected' : ''}>${escapeHtml(s.exchangeName ? '消耗「' + s.exchangeName + '」' : spell.options?.find(o => o.id === spell.castingSourceId)?.pools.find(p => p.id === s.poolId)?.name || '准备位')} · ${i + 1}</option>`).join('')}
      </select>` : ''}
      <span>${escapeHtml(selection)}</span>
      ${controllable && !preview.meteors && templates.length ? `<select data-spell-area aria-label="选用已保存模板"><option value="">地图瞄准</option>${templates.map(t => `<option value="${escapeHtml(t.id)}"${t.id === spell.areaId ? ' selected' : ''}>${escapeHtml(t.name || t.id)}</option>`).join('')}</select>` : ''}
      ${controllable && !preview.alliesOnly ? allies : ''}
      ${controllable && action.terrain?.enabled ? `<button type="button" data-spell-terrain aria-pressed="${Boolean(preview.terrainEnabled)}">地形破坏 ${preview.terrainEnabled ? '开' : '关'}</button>` : ''}
    </div>
    ${volleyControls(preview.volley, hitTokens)}
    ${preview.meteors && preview.meteors.length ? meteorControls(spell,hitTokens,locked) : ''}
    ${choices ? `<div class="spell-aim-choices">${choices}</div>` : ''}
    ${note ? `<small class="spell-aim-note">${escapeHtml(note)}</small>` : ''}
    ${warning ? `<small class="spell-aim-warning" role="status">${escapeHtml(warning)}</small>` : ''}`;
}

export async function commitSpell(api, session) {
  const resolutionId = globalThis.crypto?.randomUUID?.() || 'cast-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const payload = { ...spellPayload(session, role(api) !== 'player', true), resolutionId };
  const type = session.spell.ability ? 'scene.ability' : 'scene.spell.cast';
  await api.world.performOperations([{ type, payload }], { source: session.spell.ability ? 'ability:cast' : 'spell:cast' });
  const messages = readRuntimeState(api).preferences?.chatSystem?.messages || [];
  const result = messages.find(m => m.data?.resolutionId === resolutionId);
  const text = result?.text || session.action.name + ' 已释放，详见战斗记录';
  api.setStatus?.(text);
  api.showToast?.(text, 'success');
  api.chat?.activate?.();
}

function meteorControls(spell,tokens,locked) {
  const count=spell.fixedImpacts?.length || 0;
  return `<div class="spell-aim-choices">
    <span>已固定 ${count}/4 · 其余 ${4-count} 颗</span>
    <select data-meteor-direct aria-label="流星直击目标"><option value="">瞄准落点</option>
      ${tokens.map(t=>`<option value="${escapeHtml(t.id)}"${t.id===spell.direct?' selected':''}>直击 · ${escapeHtml(t.name||t.id)}</option>`).join('')}
    </select>
    ${count<3 ? `<button type="button" data-pin-meteor ${locked || spell.direct?'':'disabled'}>固定第 ${count+1} 颗</button>`:''}
    ${count ? '<button type="button" data-unpin-meteor>撤回一颗</button>':''}
    </div>`;
}
