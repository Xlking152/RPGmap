import { MAX_STATUS_DURATION } from './limits.js';
import { escapeHtml as escapeStatusHtml } from '../ui/html.js';
import { MAX_STATUS_CHANGES, STATUS_SCHEMA_VERSION } from './model.js';
import { normalizeBonusType, STATUS_CHANGE_MODES } from './bonus-stacking.js';
import { openInputDialog } from '../ui/input-dialog.js';
import { getActiveRuleset } from '../ruleset/index.js';
import { renderIconBadge } from '../ui/icon-badge.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { protectedStatus, statusTarget } from './targets.js';

const STATUS_STYLE_ID = 'rpgmap-status-ui-style';

const CATEGORY_LABELS = Object.freeze({
  buff: 'Buff',
  debuff: 'Debuff',
  neutral: '中性',
  derived: '派生',
});

const IMPORTANT_STATUS_PATTERNS = Object.freeze([
  { pattern: /dead|death|死亡/i, priority: 500, glyph: '死' },
  { pattern: /unconscious|昏迷/i, priority: 450, glyph: '昏' },
  { pattern: /incapacitated|失能/i, priority: 400, glyph: '失' },
  { pattern: /immobil|root|定身/i, priority: 350, glyph: '定' },
  { pattern: /phase|ghost|灵体/i, priority: 300, glyph: '灵' },
]);

export { escapeStatusHtml };

function safeColor(value, fallback = '#59686b') {
  const color = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

function statusIdentity(status) {
  return String(status?.definitionId || status?.statusId || status?.id || '');
}

export function statusPriority(status) {
  const text = `${statusIdentity(status)} ${status?.label || status?.name || ''}`;
  return IMPORTANT_STATUS_PATTERNS.find(entry => entry.pattern.test(text))?.priority || 0;
}

export function statusGlyph(status) {
  const text = `${statusIdentity(status)} ${status?.icon || ''} ${status?.label || status?.name || ''}`;
  const important = IMPORTANT_STATUS_PATTERNS.find(entry => entry.pattern.test(text));
  if (important) return important.glyph;
  const label = String(status?.label || status?.name || status?.icon || '?').trim();
  return Array.from(label)[0] || '?';
}

function statusIconHtml(status, { size = 16 } = {}) {
  const category = String(status?.category || '').toLowerCase();
  const variant = category === 'buff' ? 'buff' : (category === 'debuff' ? 'debuff' : 'action');
  return renderIconBadge({
    icon: status?.icon || '',
    iconTone: status?.iconTone || '',
    name: status?.label || status?.name || statusIdentity(status),
    category: category || 'status',
  }, { size, variant });
}

export function sortStatuses(statuses = [], { includeDisabled = false } = {}) {
  return [...statuses]
    .filter(status => status && (includeDisabled || status.enabled !== false))
    .sort((left, right) => statusPriority(right) - statusPriority(left)
      || String(left.label || left.name || '').localeCompare(String(right.label || right.name || ''), 'zh-CN'));
}

function normalizeDefinition(definition) {
  if (!definition || typeof definition !== 'object') return null;
  const id = String(definition.id || definition.definitionId || '');
  if (!id) return null;
  const scopes = Array.isArray(definition.scopes)
    ? definition.scopes.map(String)
    : Array.isArray(definition.allowedScopes)
      ? definition.allowedScopes.map(String)
      : definition.scope ? [String(definition.scope)] : ['actor', 'token'];
  return {
    ...definition,
    id,
    label: String(definition.label || definition.name || id),
    description: String(definition.description || ''),
    icon: String(definition.icon || 'circle-dot'),
    color: safeColor(definition.color),
    category: ['buff', 'debuff'].includes(String(definition.category)) ? String(definition.category) : 'neutral',
    maxStacks: Math.max(1, Math.min(99, Math.floor(Number(definition.maxStacks) || 1))),
    scopes,
    builtIn: Boolean(definition.builtIn ?? definition.builtin ?? definition.system),
  };
}

export function statusDefinitions(api) {
  try {
    const result = api?.status?.getDefinitions?.();
    if (result && typeof result.then === 'function') return [];
    const values = Array.isArray(result) ? result : Array.isArray(result?.definitions) ? result.definitions : [];
    return values.map(normalizeDefinition).filter(Boolean);
  } catch {
    return [];
  }
}

function normalizeResolvedStatus(status, definitions, fallbackScope = 'actor', derived = false) {
  if (!status || typeof status !== 'object') return null;
  const definitionId = statusIdentity(status);
  const definition = definitions.get(definitionId) || null;
  const id = String(status.id || `${fallbackScope}:${definitionId}`);
  if (!definitionId && !id) return null;
  return {
    ...(definition || {}),
    ...status,
    id,
    definitionId: definitionId || id,
    label: String(status.label || status.name || definition?.label || definitionId || id),
    description: String(status.description || definition?.description || ''),
    icon: String(status.icon || definition?.icon || 'circle-dot'),
    color: safeColor(status.color || definition?.color),
    category: String(status.category || definition?.category || (derived ? 'derived' : 'condition')),
    stacks: Math.max(1, Math.min(99, Math.floor(Number(status.stacks) || 1))),
    maxStacks: Math.max(1, Math.min(99, Math.floor(Number(status.maxStacks || definition?.maxStacks) || 1))),
    scope: String(status.scope || fallbackScope),
    targetId: status.targetId == null ? null : String(status.targetId),
    derived: Boolean(status.derived ?? derived),
    enabled: status.enabled !== false,
  };
}

export function resolveStatusUiSnapshot(api, context = {}) {
  const definitions = statusDefinitions(api);
  const definitionMap = new Map(definitions.map(definition => [definition.id, definition]));
  let raw = null;
  try {
    raw = api?.status?.resolve?.(context) || null;
    if (raw && typeof raw.then === 'function') raw = null;
  } catch {
    raw = null;
  }
  const normalizeList = (values, scope, derived = false) => (Array.isArray(values) ? values : [])
    .map(status => normalizeResolvedStatus(status, definitionMap, scope, derived)).filter(Boolean);
  let actorStatuses = normalizeList(raw?.actorStatuses, 'actor');
  let tokenStatuses = normalizeList(raw?.tokenStatuses, 'token');
  let derivedStatuses = normalizeList(raw?.derivedStatuses, 'derived', true);
  if (!actorStatuses.length && !tokenStatuses.length && !derivedStatuses.length) {
    const combined = normalizeList(Array.isArray(raw) ? raw : raw?.statuses, 'actor');
    actorStatuses = combined.filter(status => !status.derived && status.scope !== 'token');
    tokenStatuses = combined.filter(status => !status.derived && status.scope === 'token');
    derivedStatuses = combined.filter(status => status.derived);
  }
  const statuses = sortStatuses([...actorStatuses, ...tokenStatuses, ...derivedStatuses]);
  let resolvedCapabilities = raw?.capabilities || null;
  if (!resolvedCapabilities) {
    try { resolvedCapabilities = api?.status?.resolveCapabilities?.(context) || null; } catch { resolvedCapabilities = null; }
  }
  return {
    definitions,
    statuses,
    actorStatuses: sortStatuses(actorStatuses, { includeDisabled: true }),
    tokenStatuses: sortStatuses(tokenStatuses, { includeDisabled: true }),
    derivedStatuses: sortStatuses(derivedStatuses),
    capabilities: resolvedCapabilities || {},
    statusVersion: raw?.statusVersion || 0,
    resolved: raw != null,
  };
}

function statusTitle(status) {
  const pieces = [status.label];
  if (status.enabled === false) pieces.push('已停用');
  if (status.stacks > 1) pieces.push(`${status.stacks} 层`);
  if (status.note) pieces.push(`备注：${status.note}`);
  const pool = status.source?.pool;
  if (pool?.kind === 'repeat') pieces.push(pool.unlimited ? '可续用' : '续用 ' + pool.remaining + '/' + pool.initial);
  else if (['strike','aid-defense'].includes(pool?.kind) && pool.against) pieces.push(pool.all?'整轮协助':pool.remaining?'下次生效':'已消耗');
  else if (pool?.kind === 'strike') pieces.push(pool.remaining ? '下次攻击生效' : '已消耗');
  else if (pool?.kind === 'images') pieces.push('镜像 ' + pool.remaining + '/' + pool.initial);
  else if (pool?.kind === 'smite') pieces.push(pool.remaining ? '首击加成待用' : '制裁生效中');
  else if (pool) pieces.push((pool.kind === 'temp' ? '临时生命 ' : '吸收余量 ') + pool.remaining + '/' + pool.initial);
  if (status.indefinite) pieces.push('直到解除');
  if (status.duration) pieces.push(`仅战斗计时 · 剩余 ${status.duration.remaining} ${status.duration.unit === 'rounds' ? '轮' : '回合'}`);
  if (status.description) pieces.push(status.description);
  if (status.derived) pieces.push('由 Actor 数据自动派生');
  return pieces.join(' · ');
}

function spent(status) {
  const pool = status.source?.pool;
  return pool?.remaining === 0 && ['strike','stone','energy','images','repeat'].includes(pool.kind);
}

export function renderStatusStrip(statuses, { limit = Infinity, emptyText = '', className = '' } = {}) {
  const sorted = sortStatuses(statuses).filter(s => !spent(s));
  if (!sorted.length) return emptyText ? `<span class="status-empty-inline">${escapeStatusHtml(emptyText)}</span>` : '';
  const shown = sorted.slice(0, limit);
  const remaining = Math.max(0, sorted.length - shown.length);
  return `<span class="status-strip ${escapeStatusHtml(className)}">${shown.map(status => `
    <span class="status-chip${status.derived ? ' derived' : ''}" style="--status-color:${safeColor(status.color)}" title="${escapeStatusHtml(statusTitle(status))}">
      <span class="status-chip-icon" aria-hidden="true">${statusIconHtml(status)}</span>
      <span class="status-chip-label">${escapeStatusHtml(status.label)}</span>
      ${status.stacks > 1 ? `<b class="status-chip-stacks">${status.stacks}</b>` : ''}
    </span>`).join('')}${remaining ? `<span class="status-chip status-overflow" title="另有 ${remaining} 个状态">+${remaining}</span>` : ''}</span>`;
}

export function renderTokenStatusBadges(statuses, { limit = 4 } = {}) {
  const sorted = sortStatuses(statuses).filter(s => !spent(s));
  if (!sorted.length) return '';
  const safeLimit = Math.max(1, Math.min(4, Math.floor(Number(limit) || 4)));
  const shown = sorted.slice(0, safeLimit);
  const remaining = Math.max(0, sorted.length - shown.length);
  const label = sorted.map(statusTitle).join('、');
  return `<span class="token-status-badges" role="img" aria-label="${escapeStatusHtml(label)}">${shown.map(status => `
    <span class="token-status-badge${status.derived ? ' derived' : ''}" style="--status-color:${safeColor(status.color)}" title="${escapeStatusHtml(statusTitle(status))}">
      <span aria-hidden="true">${statusIconHtml(status)}</span>${status.stacks > 1 ? `<b>${status.stacks}</b>` : ''}
    </span>`).join('')}${remaining ? `<span class="token-status-badge token-status-overflow" title="另有 ${remaining} 个状态">+${remaining}</span>` : ''}</span>`;
}

export function canManageStatuses(api) {
  const capabilities = api?.multiplayer?.getCapabilities?.();
  if (!capabilities) return true;
  if (capabilities.connected === false) return true;
  if (Object.prototype.hasOwnProperty.call(capabilities, 'canManageStatuses')) return capabilities.canManageStatuses === true;
  const multiplayer = api?.multiplayer?.getStatus?.();
  if (multiplayer?.connected) return multiplayer.session?.role === 'gm';
  return capabilities.canManageStructure !== false;
}

export function canManageStatusDefinitions(api) {
  const capabilities = api?.multiplayer?.getCapabilities?.();
  if (!capabilities || capabilities.connected === false) return true;
  if (Object.prototype.hasOwnProperty.call(capabilities, 'canManageStatusDefinitions')) {
    return capabilities.canManageStatusDefinitions === true;
  }
  const multiplayer = api?.multiplayer?.getStatus?.();
  if (multiplayer?.connected) return multiplayer.session?.role === 'gm';
  return capabilities.canManageStructure !== false;
}

function statusMutationKey(scope, targetId, definitionId) {
  return `${scope}:${targetId}:${definitionId}`;
}

const STATUS_TARGET_LABELS = {
  'abilities.str': '力量', 'abilities.dex': '敏捷', 'abilities.con': '体质',
  'abilities.int': '智力', 'abilities.wis': '感知', 'abilities.cha': '魅力',
  'attributes.str': '力量', 'attributes.dex': '敏捷', 'attributes.con': '体质',
  'attributes.int': '智力', 'attributes.wis': '感知', 'attributes.cha': '魅力',
  'defense.ac': 'AC', 'defense.touchAc': '接触 AC', 'defense.flatFootedAc': '措手不及 AC',
  'defense.meleeAc': '近战 AC', 'defense.rangedAc': '远程 AC',
  'defense.loseDexToAc': '失去敏捷 AC',
  'defense.armor': '护甲 AC', 'defense.shield': '盾牌 AC',
  'defense.natural': '天生护甲', 'defense.deflection': '偏斜 AC', 'defense.dodge': '闪避 AC',
  'saves.fort': '强韧', 'saves.ref': '反射', 'saves.will': '意志', 'saves.all': '全豁免',
  'checks.skills': '全技能', 'checks.ability': '属性检定', 'checks.perception': '察觉',
  'combat.attack': '攻击', 'combat.meleeAttack': '近战攻击', 'combat.rangedAttack': '远程攻击',
  'combat.damage': '伤害', 'combat.meleeDamage': '近战伤害', 'combat.rangedDamage': '远程伤害',
  'combat.initiative': '先攻', 'combat.cmb': 'CMB', 'combat.cmd': 'CMD',
  'combat.speedFeet': '速度', 'health.max': '最大 HP', 'resources.hp.max': '最大 HP',
  'health.temp': '临时 HP', 'resources.hp.temp': '临时 HP',
};
const STATUS_BONUS_LABELS = {
  enhancement: '增强', morale: '士气', armor: '护甲', shield: '盾牌', natural: '天生',
  naturalArmor: '天生', deflection: '偏斜', dodge: '闪避', resistance: '抗力', competence: '能力',
  luck: '幸运', insight: '洞察', sacred: '神圣', profane: '亵渎', circumstance: '环境',
  size: '体型', racial: '种族', trait: '特质', alchemical: '炼金', penalty: '减值',
};

function normalizeStatusTargetKey(rawTarget) {
  return String(rawTarget || '').trim().replace(/^system\./, '');
}

function lookupRulesetStatusLabel(rawTarget, normKey, customLabels = null) {
  const sources = [customLabels, getActiveRuleset()?.ui?.statusChangeLabels];
  for (const map of sources) {
    if (!map || typeof map !== 'object') continue;
    if (rawTarget && map[rawTarget]) return map[rawTarget];
    if (normKey && map[normKey]) return map[normKey];
    if (normKey && map[`system.${normKey}`]) return map[`system.${normKey}`];
  }
  return STATUS_TARGET_LABELS[normKey] || null;
}

export function translateStatusChange(ch, stacks = 1, customLabels = null) {
  const rawTarget = String(ch?.target || '').trim();
  const normKey = normalizeStatusTargetKey(rawTarget);
  const mult = Math.max(1, Number(stacks) || 1);
  const rawVal = Number(ch?.value ?? 0);
  const effVal = ch?.mode === 'add' ? rawVal * mult : rawVal;
  const bt = ch?.bonusType && STATUS_BONUS_LABELS[ch.bonusType] ? `（${STATUS_BONUS_LABELS[ch.bonusType]}）` : '';

  if (normKey === 'defense.loseDexToAc') {
    return { text: effVal ? '失去敏捷 AC' : '保留敏捷 AC', tone: effVal ? 'neg' : 'pos', key: normKey, effVal, bt };
  }

  const target = lookupRulesetStatusLabel(rawTarget, normKey, customLabels) || '属性修正';
  const valText = ch?.mode === 'set'
    ? `=${effVal}`
    : ch?.mode === 'multiply'
      ? `×${effVal}`
      : (effVal >= 0 ? `+${effVal}` : `${effVal}`);
  const tone = effVal < 0 ? 'neg' : 'pos';
  return { text: `${target} ${valText}${bt}`, tone, key: normKey, effVal, bt };
}

function summarizeStatusChanges(changes = [], stacks = 1) {
  const list = Array.isArray(changes) ? changes : [];
  if (!list.length) return [];
  const items = list.map(ch => translateStatusChange(ch, stacks));
  // Collapse identical fort/ref/will save modifiers into a single "全豁免" entry for readability.
  const saveKeys = ['saves.fort', 'saves.ref', 'saves.will'];
  const saveItems = saveKeys.map(k => items.find(it => it.key === k)).filter(Boolean);
  if (saveItems.length === 3 && saveItems.every(it => it.effVal === saveItems[0].effVal && it.bt === saveItems[0].bt)) {
    const val = saveItems[0].effVal;
    const valText = val >= 0 ? `+${val}` : `${val}`;
    const merged = { text: `全豁免 ${valText}${saveItems[0].bt}`, tone: val < 0 ? 'neg' : 'pos' };
    const rest = items.filter(it => !saveKeys.includes(it.key));
    return [...rest, merged];
  }
  return items;
}

function formatStatusChangeTags(changes = [], stacks = 1) {
  const summary = summarizeStatusChanges(changes, stacks);
  if (!summary.length) return '';
  return `<div class="status-mod-tags">${summary.map(item => `<span class="status-mod-tag ${item.tone}">${escapeStatusHtml(item.text)}</span>`).join('')}</div>`;
}

function formatStatusBriefDescription(definition, stacks = 1) {
  const desc = String(definition?.description || '').trim();
  if (desc && !/\bsystem\./i.test(desc)) return desc;
  const summary = summarizeStatusChanges(definition?.changes, stacks);
  if (summary.length) return summary.map(item => item.text).join('、');
  return CATEGORY_LABELS[definition?.category] || '常规状态';
}

export function needsStatusApproval(api,definition) {
  const connection = readConnectionState(api);
  return connection?.connected && connection.session?.role === 'player' && protectedStatus(definition);
}

export async function requestStatusRemoval(api,{scope,targetId,definitionId,effectId}) {
  const tokenId = scope === 'actor' ? undefined : targetId;
  const actorId = tokenId ? api.tokens.get(tokenId)?.actorId : targetId;
  const snapshot = resolveStatusUiSnapshot(api,{actorId,tokenId});
  const list = scope === 'token' ? snapshot.tokenStatuses : snapshot.actorStatuses;
  const row = list.find(s=>s.definitionId === definitionId && (!effectId || s.id === effectId));
  if (!actorId || !row || !row.enabled || row.derived || spent(row)) throw Error('减益已经变化，请刷新');
  const result = await api.multiplayer.requestActorEdit({actorId,tokenId,sceneId:api.world.get().activeSceneId,
    patch:{statusRemoval:{scope,definitionId,effectId:row.id}}});
  if (result?.status !== 'pending') throw Error('减益解除申请未提交');
}

function statusCards(statuses, { api, canManage, pendingKeys, scope, targetId, definitionsById = new Map() } = {}) {
  if (!statuses.length) return '<div class="status-empty">当前无生效状态</div>';
  return `<div class="status-card-wall status-card-list">${statuses.map(status => {
    const actualScope = status._scope || (status.scope === 'token' ? 'token' : scope);
    const actualTarget = status._targetId || status.targetId || targetId;
    const manageable = (status._canManage ?? canManage) && !status.derived && !status.readOnly;
    const approval = manageable && needsStatusApproval(api,definitionsById.get(status.definitionId) || status);
    const itemCanManage = manageable && !approval;
    const key = statusMutationKey(actualScope, actualTarget, status.definitionId);
    const pending = pendingKeys?.has(key);
    const def = definitionsById.get(String(status.definitionId)) || null;
    const changes = Array.isArray(status.changes) ? status.changes : (Array.isArray(def?.changes) ? def.changes : []);
    const modTagsHtml = formatStatusChangeTags(changes, status.stacks);
    const briefDesc = formatStatusBriefDescription({ ...def, ...status, changes }, status.stacks);
    const sourceBadge = status._badge ? `<span class="status-source-badge">${escapeStatusHtml(status._badge)}</span>` : '';
    const durationHtml = status.duration ? `<span class="status-duration-pill">${itemCanManage ? `<button type="button" class="small-button" data-status-action="duration-dec" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" data-status-stacks="${status.stacks}" data-status-duration="${escapeStatusHtml(JSON.stringify(status.duration))}" ${pending ? 'disabled' : ''} title="减少剩余时间">−</button>` : ''}<b>${status.duration.remaining} ${status.duration.unit === 'rounds' ? '轮' : '回合'}</b>${itemCanManage ? `<button type="button" class="small-button" data-status-action="duration-inc" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" data-status-stacks="${status.stacks}" data-status-duration="${escapeStatusHtml(JSON.stringify(status.duration))}" ${pending ? 'disabled' : ''} title="增加剩余时间">+</button>` : ''}</span>` : '';
    const controls = approval && status.enabled && !spent(status) ? `<span class="status-card-controls">${durationHtml}
      <button type="button" class="small-button" data-status-action="request" data-status-scope="${escapeStatusHtml(actualScope)}"
        data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}"
        data-status-effect="${escapeStatusHtml(status.id)}" ${pending ? 'disabled' : ''}>申请 GM 解除</button></span>` :
      itemCanManage ? `<span class="status-card-controls">
      <span class="status-stack-stepper"><button type="button" class="small-button" data-status-action="decrement" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" data-status-stacks="${status.stacks}" ${pending ? 'disabled' : ''}>−</button><b>×${status.stacks}</b><button type="button" class="small-button" data-status-action="increment" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" data-status-stacks="${status.stacks}" data-status-max="${status.maxStacks}" ${pending || status.stacks >= status.maxStacks ? 'disabled' : ''}>+</button></span>
      ${durationHtml}
      <button type="button" class="small-button" data-status-action="toggle" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" data-status-stacks="${status.stacks}" data-status-enabled="${status.enabled !== false}" ${pending ? 'disabled' : ''}>${status.enabled === false ? '启用' : '暂停'}</button>
      <button type="button" class="small-button" data-status-action="details" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" data-status-label="${escapeStatusHtml(status.label)}" data-status-max="${status.maxStacks}" data-status-stacks="${status.stacks}" data-status-enabled="${status.enabled !== false}" data-status-note="${escapeStatusHtml(status.note || '')}" data-status-duration="${escapeStatusHtml(JSON.stringify(status.duration || null))}" ${pending ? 'disabled' : ''}>详情</button>
      <button type="button" class="small-button danger" data-status-action="remove" data-status-scope="${escapeStatusHtml(actualScope)}" data-status-target="${escapeStatusHtml(actualTarget)}" data-status-definition="${escapeStatusHtml(status.definitionId)}" ${pending ? 'disabled' : ''}>移除</button>
    </span>` : `<small class="status-readonly">${status.derived ? '自动派生' : '仅 GM 可修改'}</small>`;
    return `<article class="status-card${pending ? ' pending' : ''}${status.enabled === false || spent(status) ? ' disabled' : ''}" style="--status-color:${safeColor(status.color)}" data-active-status-card="${escapeStatusHtml(status.definitionId)}">
      <span class="status-card-icon" aria-hidden="true">${statusIconHtml(status, { size: 30 })}</span>
      <span class="status-card-copy"><strong>${escapeStatusHtml(status.label)}${status.stacks > 1 ? ` <em class="status-stack-pill">×${status.stacks}</em>` : ''}${sourceBadge}${status.enabled === false ? ' · 已暂停' : ''}</strong><small>${escapeStatusHtml(briefDesc)}${status.indefinite ? ' · 直到解除' : status.duration ? ` · ${status._counting || status.enabled === false ? '' : '战斗外暂停 · '}剩余 ${status.duration.remaining} ${status.duration.unit === 'rounds' ? '轮' : '回合'}` : ''}${status.note ? ` · 备注：${escapeStatusHtml(status.note)}` : ''}</small>${modTagsHtml}${pending ? '<em>正在等待服务器确认…</em>' : ''}</span>
      ${controls}
    </article>`;
  }).join('')}</div>`;
}

function definitionOptions(definitions, scope) {
  const values = definitions.filter(definition => definition.scopes.includes(scope));
  return values.length
    ? values.map(definition => `<option value="${escapeStatusHtml(definition.id)}">${escapeStatusHtml(definition.label)}</option>`).join('')
    : '<option value="">暂无可用状态</option>';
}

function statusLibraryCategory(definition) {
  const cat = String(definition?.category || '').toLowerCase();
  if (cat === 'buff' || cat === 'positive') return 'buff';
  if (cat === 'control' || cat === 'condition' || cat === 'movement') return 'control';
  if (cat === 'debuff' || cat === 'negative' || cat === 'damage') return 'debuff';
  const changes = Array.isArray(definition?.changes) ? definition.changes : [];
  if (changes.some(c => Number(c?.value) > 0 && normalizeStatusTargetKey(c?.target) !== 'defense.loseDexToAc')) return 'buff';
  if (changes.some(c => Number(c?.value) < 0 || normalizeStatusTargetKey(c?.target) === 'defense.loseDexToAc')) return 'debuff';
  return 'control';
}

export function renderActorStatusSheet({ api, actor, tokens = [], allTokens = tokens, selectedTokenIds = [], canManage = false, canManageDefinitions = false, pendingKeys = new Set(), libraryFilter = 'all', libraryQuery = '' } = {}) {
  const actorSnapshot = resolveStatusUiSnapshot(api, { actorId: actor?.id });
  const independent = ['monster', 'npc', 'summon'].includes(String(actor?.type || ''));
  const definitions = actorSnapshot.definitions;
  const definitionsById = new Map(definitions.map(def => [String(def.id), def]));
  const selectedIds = new Set((selectedTokenIds || []).map(String));
  const selectedTargets = (allTokens || []).filter(token => selectedIds.has(String(token?.id)));

  // Merge Actor, Token, Synthetic, and Derived statuses into ONE compact active status wall (never exposing raw token-UUID).
  const unifiedActive = [];
  for (const s of actorSnapshot.actorStatuses || []) {
    unifiedActive.push({
      ...s,
      _scope: 'actor',
      _targetId: actor?.id,
      _canManage: canManage && !independent,
      _badge: independent ? '模板继承' : '',
    });
  }
  const tokenLabel = (t,i) => (t.name || '场景棋子') + ' #' + (i + 1) + (selectedIds.has(String(t.id)) ? ' · 已选' : '');
  for (const [i,token] of tokens.entries()) {
    const label = tokens.length > 1 ? ' · ' + tokenLabel(token,i) : '';
    const snapshot = resolveStatusUiSnapshot(api, { actorId: actor?.id, tokenId: token.id });
    if (token.actorLink === false) {
      for (const s of snapshot.actorStatuses || []) {
        unifiedActive.push({ ...s, _scope: 'syntheticActor', _targetId: token.id, _canManage: canManage, _badge: '独立实例' + label });
      }
      for (const s of snapshot.derivedStatuses || []) {
        unifiedActive.push({ ...s, _scope: 'syntheticActor', _targetId: token.id, _canManage: false, _badge: '派生' + label });
      }
    }
    for (const s of snapshot.tokenStatuses || []) {
      unifiedActive.push({ ...s, _scope: 'token', _targetId: token.id, _canManage: canManage, _badge: '场景棋子' + label });
    }
  }
  for (const s of actorSnapshot.derivedStatuses || []) {
    unifiedActive.push({ ...s, _scope: 'actor', _targetId: actor?.id, _canManage: false, _badge: '派生' });
  }

  const selectedActorIds = [...new Set(selectedTargets.map(token => String(token?.actorId || '')).filter(Boolean))];
  const selectedActorTargets = tokens.filter(token => selectedIds.has(String(token?.id)));
  const defaultTargets = selectedActorTargets.length ? selectedActorTargets : tokens.slice(0, 1);
  const pendingDefinition = [...pendingKeys].some(key => key.startsWith('definition:'));
  const pendingStatus = [...pendingKeys].some(key => key.startsWith('actor:') || key.startsWith('token:') || key.startsWith('syntheticActor:'));
  const quickToken = tokens.find(t=>selectedIds.has(String(t.id))) || tokens[0];
  const actorTarget = quickToken?.actorLink === false ? statusTarget(quickToken) :
    {scope:'actor',targetId:independent ? null : actor?.id};
  const q = String(libraryQuery || '').trim().toLowerCase();
  const filteredDefs = definitions.filter(def => {
    const cat = statusLibraryCategory(def);
    if (libraryFilter === 'buff' && cat !== 'buff') return false;
    if (libraryFilter === 'debuff' && cat === 'buff') return false;
    if (libraryFilter === 'control' && cat !== 'control') return false;
    const brief = formatStatusBriefDescription(def, 1);
    if (q && !`${def.label || ''} ${def.id || ''} ${brief}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const buffDefs = filteredDefs.filter(def => statusLibraryCategory(def) === 'buff');
  const debuffDefs = filteredDefs.filter(def => statusLibraryCategory(def) !== 'buff');

  const renderLibItem = def => {
    const {scope:quickTargetScope,targetId:quickTargetId} = def.scopes.includes('actor') ? actorTarget :
      quickToken ? statusTarget(quickToken,'token') : {};
    const brief = formatStatusBriefDescription(def, 1);
    return `<div class="status-lib-item" style="--status-color:${safeColor(def.color)}">
      <span class="status-card-icon" aria-hidden="true">${statusIconHtml(def, { size: 28 })}</span>
      <div class="status-lib-copy"><strong>${escapeStatusHtml(def.label)}</strong><small>${escapeStatusHtml(brief)}</small></div>
      <button type="button" class="small-button status-lib-apply-btn" data-status-action="quick-apply" data-status-scope="${escapeStatusHtml(quickTargetScope)}" data-status-target="${escapeStatusHtml(quickTargetId || '')}" data-status-definition="${escapeStatusHtml(def.id)}" ${pendingStatus || !quickTargetId ? 'disabled' : ''}>施加</button>
    </div>`;
  };

  const groupsHtml = filteredDefs.length
    ? `<div class="status-lib-groups">
        ${buffDefs.length ? `<details class="status-lib-group" data-status-lib-group="buff" open>
          <summary><strong>增益 Buff</strong><span class="status-lib-count">${buffDefs.length}</span></summary>
          <div class="status-lib-grid">${buffDefs.map(renderLibItem).join('')}</div>
        </details>` : ''}
        ${debuffDefs.length ? `<details class="status-lib-group" data-status-lib-group="debuff" open>
          <summary><strong>减益与控制 Debuff</strong><span class="status-lib-count">${debuffDefs.length}</span></summary>
          <div class="status-lib-grid">${debuffDefs.map(renderLibItem).join('')}</div>
        </details>` : ''}
      </div>`
    : '<div class="status-empty">没有匹配的状态定义</div>';

  const quickLibrary = canManage ? `<section class="entity-section status-quick-library" data-status-quick-library>
    <div class="status-lib-head">
      <h3>快捷状态库（一键施加）</h3>
      <div class="status-lib-controls">
        <input type="search" class="sheet-search-input" data-status-lib-search value="${escapeStatusHtml(libraryQuery)}" placeholder="搜索状态或 Buff…">
        <label class="status-lib-dur">战斗轮数<input type="number" min="0" max="${MAX_STATUS_DURATION}" value="" placeholder="默认，0 为直到解除" data-status-lib-duration></label>
        ${canManageDefinitions ? `<button type="button" class="small-button primary" data-status-action="definition-new" ${pendingDefinition ? 'disabled' : ''}>+ 自定义状态</button>` : ''}
      </div>
    </div>
    ${independent && !quickToken ? '<p>请先放置对应的场景棋子，再施加状态。</p>' :
      quickToken && tokens.length > 1 ? '<p>当前棋子 · ' + escapeStatusHtml(tokenLabel(quickToken,tokens.indexOf(quickToken))) + '</p>' : ''}
    ${groupsHtml}
  </section>` : '';

  const palette = canManage ? `<details class="entity-section status-palette">
    <summary><strong>${canManageDefinitions ? 'GM 批量状态控制与定义管理' : '批量状态控制'}</strong></summary>
    <div class="status-palette-row">
      <label>作用范围 <select data-status-palette-scope>${independent ? '<option value="syntheticActor">独立实例（支持批量）</option><option value="token">仅场景棋子</option>' : `<option value="actor">Actor（所有 Linked Token）</option>${tokens.length ? '<option value="token">Token（支持批量）</option>' : ''}`}</select></label>
      <label>操作 <select data-status-palette-mode><option value="apply">施加 / 叠加</option><option value="remove">移除</option></select></label>
      <label>状态 <select data-status-palette-definition data-status-actor-options="${escapeStatusHtml(definitionOptions(definitions, 'actor'))}" data-status-token-options="${escapeStatusHtml(definitionOptions(definitions, 'token'))}">${definitionOptions(definitions, 'actor')}</select></label>
      <label>层数 <input type="number" min="1" max="99" value="1" data-status-palette-stacks></label>
      <button type="button" class="small-button primary" data-status-action="palette-submit" data-status-actor="${escapeStatusHtml(actor?.id)}" ${pendingStatus || !definitions.length ? 'disabled' : ''}>${pendingStatus ? '正在等待服务器确认…' : '提交并等待确认'}</button>
    </div>
    <label class="status-map-selection" data-status-palette-actor-wrap ${independent ? 'hidden' : ''}><input type="checkbox" data-status-use-actor-map-selection ${selectedActorIds.length ? '' : 'disabled'}> 使用地图当前选中的 ${selectedActorIds.length} 个 Actor${selectedActorIds.length > 1 ? '（批量）' : ''}</label>
    <div class="status-token-targets" data-status-palette-token-wrap ${independent ? '' : 'hidden'}>
      <strong>Token 目标</strong>
      ${tokens.length ? `<div class="status-token-checklist">${tokens.map((token, idx) => `<label><input type="checkbox" data-status-token-target value="${escapeStatusHtml(token.id)}" ${defaultTargets.includes(token) ? 'checked' : ''}>${escapeStatusHtml(tokenLabel(token,idx))}</label>`).join('')}</div>` : '<small>当前 Actor 没有 Token。</small>'}
      <label class="status-map-selection"><input type="checkbox" data-status-use-map-selection ${selectedTargets.length ? 'checked' : 'disabled'}> 使用地图当前选中的 ${selectedTargets.length} 个 Token${selectedTargets.length > 1 ? '（批量）' : ''}</label>
    </div>
    ${canManageDefinitions ? `<div class="status-definition-actions"><button type="button" class="small-button" data-status-action="definition-import" ${pendingDefinition ? 'disabled' : ''}>导入 JSON</button><button type="button" class="small-button" data-status-action="definition-export">导出 JSON</button><small>自定义状态只允许白名单机械能力，不执行脚本。</small></div>` : ''}
    ${canManageDefinitions && definitions.filter(definition => !definition.builtIn).length ? `<details><summary>管理自定义定义</summary><div class="status-definition-list">${definitions.filter(definition => !definition.builtIn).map(definition => {
      const pending = pendingKeys.has(`definition:${definition.id}`);
      return `<div class="${pending ? 'pending' : ''}"><span>${escapeStatusHtml(definition.label)}${pending ? ' · 等待确认…' : ''}</span><button type="button" class="small-button" data-status-action="definition-edit" data-status-definition="${escapeStatusHtml(definition.id)}" ${pending ? 'disabled' : ''}>编辑</button><button type="button" class="small-button danger" data-status-action="definition-delete" data-status-definition="${escapeStatusHtml(definition.id)}" ${pending ? 'disabled' : ''}>删除</button></div>`;
    }).join('')}</div></details>` : ''}
  </details>` : '<section class="entity-section"><p class="entity-help">状态为服务器权威数据。当前会话只读，只有 GM 可以施加、调整或移除机械状态。</p></section>';

  const combat = api?.getState?.()?.preferences?.combatSystem?.combat;
  const inCombat = new Set(combat?.state === 'active' ? combat.combatants?.map(c => c.tokenId) : []);
  const participating = tokens.some(t => t.actorLink !== false && inCombat.has(t.id));
  for (const status of unifiedActive) {
    status._counting = status._scope === 'actor' ? participating : inCombat.has(status._targetId);
  }
  return `<section class="entity-section status-target-section status-active-compact"><h3>当前生效状态${unifiedActive.length ? ` <span class="status-lib-count">${unifiedActive.length}</span>` : ''}</h3>${statusCards(unifiedActive, { api, canManage: canManage && !independent, pendingKeys, scope: 'actor', targetId: actor?.id, definitionsById })}</section>${quickLibrary}${palette}`;
}

export function parseStatusDefinitionChanges(value) {
  const lines = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > MAX_STATUS_CHANGES) throw new Error(`每个状态最多填写 ${MAX_STATUS_CHANGES} 项数值变化`);
  return lines.map((line, index) => {
    const [targetPart, modePart = 'add', valuePart, type, ...extra] = line.split('|').map(part => part.trim());
    const mode = modePart || 'add';
    const numericValue = Number(valuePart);
    const bonusType = normalizeBonusType(type);
    if (!targetPart || !valuePart || !STATUS_CHANGE_MODES.has(mode) || !Number.isFinite(numericValue) || (type && !bonusType) || extra.length) {
      throw new Error(`数值变化第 ${index + 1} 行无效，请填写“目标 | 方式 | 数值 | 加值类型”，最后一列可省略。`);
    }
    return { target: targetPart, mode, value: numericValue, ...(bonusType ? { bonusType } : {}) };
  });
}

function parseDurationData(value) {
  try {
    const duration = JSON.parse(String(value || 'null'));
    return duration && ['turns', 'rounds'].includes(String(duration.unit)) ? duration : null;
  } catch { return null; }
}

export function renderStatusDetailEditor(actionNode) {
  const duration = parseDurationData(actionNode?.dataset?.statusDuration);
  return `<div class="status-definition-backdrop" data-status-detail-editor><form class="status-definition-dialog status-detail-dialog" data-status-detail-form data-status-scope="${escapeStatusHtml(actionNode?.dataset?.statusScope || 'actor')}" data-status-target="${escapeStatusHtml(actionNode?.dataset?.statusTarget || '')}" data-status-definition="${escapeStatusHtml(actionNode?.dataset?.statusDefinition || '')}" role="dialog" aria-modal="true">
    <header><div><h2>${escapeStatusHtml(actionNode?.dataset?.statusLabel || '状态详情')}</h2><p>修改层数、启用状态、备注和持续时间。</p></div><button type="button" class="small-button" data-status-action="detail-close">关闭</button></header>
    <div class="status-definition-grid"><label>层数<input name="stacks" type="number" min="1" max="${Math.max(1, Number(actionNode?.dataset?.statusMax) || 1)}" value="${Math.max(1, Number(actionNode?.dataset?.statusStacks) || 1)}"></label><label>状态<select name="enabled"><option value="true" ${actionNode?.dataset?.statusEnabled !== 'false' ? 'selected' : ''}>启用</option><option value="false" ${actionNode?.dataset?.statusEnabled === 'false' ? 'selected' : ''}>停用</option></select></label><label>持续单位<select name="durationUnit"><option value="">保持现状</option><option value="indefinite">直到解除</option><option value="turns" ${duration?.unit === 'turns' ? 'selected' : ''}>回合</option><option value="rounds" ${duration?.unit === 'rounds' ? 'selected' : ''}>轮</option></select></label><label>剩余数量<input name="durationValue" type="number" min="1" max="${MAX_STATUS_DURATION}" value="${duration?.remaining || ''}"></label></div>
    <label>备注<textarea name="note" maxlength="4000" rows="3">${escapeStatusHtml(actionNode?.dataset?.statusNote || '')}</textarea></label>
    <footer><button type="button" class="small-button danger" data-status-action="detail-remove">移除</button><button type="submit" class="small-button primary">保存并等待服务器确认</button></footer>
  </form></div>`;
}

function statusApiCall(api, method, ...args) {
  const action = api?.status?.[method];
  if (typeof action !== 'function') throw new Error('状态系统尚未准备好');
  return action(...args);
}

export function createStatusUiController({ api, documentNode, getContext, render, setStatus } = {}) {
  const pendingKeys = new Set();
  const safeRender = () => { try { render?.(); } catch (error) { console.error('[RPGmap Status UI] render failed', error); } };
  const notify = message => { if (message) setStatus?.(message); };
  const reportError = error => {
    const message = error?.message || String(error || '未知错误');
    notify(`状态操作失败：${message}`);
    documentNode?.defaultView?.alert?.(`状态操作失败：${message}`);
  };
  async function perform(keys, mutation, successMessage = '') {
    const values = [...new Set((Array.isArray(keys) ? keys : [keys]).filter(Boolean))];
    values.forEach(key => pendingKeys.add(key));
    safeRender();
    try {
      const result = await Promise.resolve().then(mutation);
      notify(successMessage);
      return result;
    } catch (error) {
      reportError(error);
      return null;
    } finally {
      values.forEach(key => pendingKeys.delete(key));
      safeRender();
    }
  }
  function requireMutation() {
    if (canManageStatuses(api)) return true;
    notify('只有 GM 或目标控制者可以修改该状态');
    return false;
  }
  function requireDefinitionManager() {
    if (canManageStatusDefinitions(api)) return true;
    notify('只有 GM 可以管理状态定义');
    return false;
  }
  function closeDefinitionEditor() { documentNode?.querySelector?.('[data-status-definition-editor]')?.remove(); }
  function closeDetailEditor() { documentNode?.querySelector?.('[data-status-detail-editor]')?.remove(); }
  let definitionEditorModule = null;
  async function openDefinitionEditor(definitionId = null) {
    if (!requireDefinitionManager()) return;
    const definition = definitionId ? statusDefinitions(api).find(item => String(item.id) === String(definitionId)) : null;
    if (definition?.builtIn) { notify('内置状态定义不可编辑'); return; }
    definitionEditorModule ||= import('../ui/lazy-runtime-tools.js');
    const { renderStatusDefinitionEditor } = await definitionEditorModule;
    closeDefinitionEditor();
    documentNode?.body?.insertAdjacentHTML('beforeend', renderStatusDefinitionEditor(definition));
    documentNode?.querySelector?.('[data-status-definition-form] input[name="name"]')?.focus?.();
  }
  function openDetailEditor(actionNode) {
    closeDetailEditor();
    documentNode?.body?.insertAdjacentHTML('beforeend', renderStatusDetailEditor(actionNode));
  }
  function exportDefinitions() {
    const definitions = statusDefinitions(api).filter(definition => !definition.builtIn).map(definition => {
      const value = structuredClone(definition);
      delete value.label;
      delete value.builtIn;
      return value;
    });
    const blob = new Blob([JSON.stringify({ statusSchemaVersion: STATUS_SCHEMA_VERSION, definitions }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = documentNode.createElement('a');
    anchor.href = url;
    anchor.download = `rpgmap-status-definitions-v${STATUS_SCHEMA_VERSION}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }
  function importDefinitions() {
    if (!requireDefinitionManager()) return;
    const input = documentNode.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.hidden = true;
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      await perform('definition:import', async () => {
        const value = JSON.parse(await file.text());
        return statusApiCall(api, 'importDefinitions', value);
      }, '状态定义已完整导入');
    }, { once: true });
    documentNode.body.append(input);
    input.click();
  }
  const contextTokens = context => Array.isArray(context?.allTokens) ? context.allTokens : Array.isArray(context?.tokens) ? context.tokens : [];
  function selectedMapTargets(context) {
    const selected = new Set((api?.selection?.getSelectedTokenIds?.() || []).map(String));
    return contextTokens(context).filter(token => selected.has(String(token?.id)));
  }
  function paletteTargets(sheet, context, scope) {
    if (scope === 'actor') {
      if (sheet.querySelector('[data-status-use-actor-map-selection]')?.checked) {
        const targets = selectedMapTargets(context).filter(t=>t.actorId).map(t=>statusTarget(t));
        return [...new Map(targets.map(t=>[t.scope+':'+t.targetId,t])).values()];
      }
      if (context?.token?.actorLink === false) return [statusTarget(context.token)];
      return context?.actor?.id ? [{ scope, targetId: String(context.actor.id) }] : [];
    }
    const tokens = sheet.querySelector('[data-status-use-map-selection]')?.checked
      ? selectedMapTargets(context)
      : [...sheet.querySelectorAll('[data-status-token-target]:checked')].map(input => contextTokens(context).find(token => String(token?.id) === String(input.value))).filter(Boolean);
    const unique = new Map(tokens.map(token => [String(token.id), token]));
    return [...unique.values()].map(token=>statusTarget(token,scope));
  }
  function submitPalette(actionNode) {
    if (!requireMutation()) return;
    const sheet = actionNode.closest('.entity-sheet');
    const context = getContext?.(actionNode) || {};
    if (!sheet || !context.actor) return;
    const scope = String(sheet.querySelector('[data-status-palette-scope]')?.value || 'actor');
    const mode = String(sheet.querySelector('[data-status-palette-mode]')?.value || 'apply') === 'remove' ? 'remove' : 'apply';
    const definitionId = String(sheet.querySelector('[data-status-palette-definition]')?.value || '');
    const stacks = Math.max(1, Math.min(99, Math.floor(Number(sheet.querySelector('[data-status-palette-stacks]')?.value) || 1)));
    const targets = paletteTargets(sheet, context, scope);
    if (!definitionId) { notify('请先选择状态'); return; }
    if (!targets.length) { notify('请至少选择一个 Token 目标'); return; }
    const payloads = targets.map(target => ({ ...target, definitionId, ...(mode === 'apply' ? { stacks } : {}) }));
    const keys = payloads.map(payload => statusMutationKey(payload.scope, payload.targetId, definitionId));
    if (mode === 'remove' && needsStatusApproval(api,statusDefinitions(api).find(d=>d.id===definitionId))) {
      if (targets.length !== 1) return notify('请逐个申请解除减益');
      return void perform(keys,()=>requestStatusRemoval(api,payloads[0]),'已提交解除申请，等待 GM 审批');
    }
    const mutation = payloads.length === 1 ? () => statusApiCall(api, mode, payloads[0]) : () => statusApiCall(api, 'applyBatch', payloads.map(payload => ({ type: `status.${mode}`, ...payload })));
    void perform(keys, mutation, mode === 'apply' ? `已确认施加状态：${targets.length} 个目标` : `已确认移除状态：${targets.length} 个目标`);
  }
  function mutateStatus(actionNode, action) {
    if (!requireMutation()) return;
    const scope = String(actionNode.dataset.statusScope || 'actor');
    const targetId = String(actionNode.dataset.statusTarget || '');
    const definitionId = String(actionNode.dataset.statusDefinition || '');
    if (!targetId || !definitionId) return;
    const current = Math.max(1, Number(actionNode.dataset.statusStacks) || 1);
    const key = statusMutationKey(scope, targetId, definitionId);
    let method = action;
    const payload = { scope, targetId, definitionId };
    if (action === 'request') {
      return void perform(key,()=>requestStatusRemoval(api,{...payload,effectId:actionNode.dataset.statusEffect}),'已提交解除申请，等待 GM 审批');
    }
    if (action === 'increment') { method = 'setStacks'; payload.stacks = current + 1; }
    if (action === 'decrement') { method = current <= 1 ? 'remove' : 'setStacks'; if (current > 1) payload.stacks = current - 1; }
    if (action === 'duration-inc' || action === 'duration-dec') {
      const dur = parseDurationData(actionNode.dataset.statusDuration);
      if (!dur) return;
      const nextRemaining = Math.max(0, Number(dur.remaining || 0) + (action === 'duration-inc' ? 1 : -1));
      if (nextRemaining <= 0) { method = 'remove'; }
      else { method = 'setStacks'; payload.stacks = current; payload.duration = { ...dur, remaining: nextRemaining, initial: Math.max(Number(dur.initial || nextRemaining), nextRemaining) }; }
    }
    if (action === 'quick-apply') {
      const sheet = actionNode.closest?.('.entity-sheet');
      const rawDuration = sheet?.querySelector?.('[data-status-lib-duration]')?.value;
      const durVal = Number(rawDuration || 0);
      if (!Number.isInteger(durVal) || durVal < 0 || durVal > MAX_STATUS_DURATION) return notify('请填写有效的战斗轮数');
      if (rawDuration === '0') payload.indefinite = true;
      method = 'apply';
      payload.stacks = 1;
      if (durVal > 0) payload.duration = { unit: 'rounds', initial: durVal, remaining: durVal };
    }
    if (action === 'toggle') { method = 'setEnabled'; payload.stacks = current; payload.enabled = actionNode.dataset.statusEnabled !== 'true'; }
    if (action === 'note') {
      void openInputDialog(documentNode, {
        title: '编辑状态备注',
        message: '填写状态备注（留空可清除）：',
        defaultValue: String(actionNode.dataset.statusNote || ''),
        confirmLabel: '保存',
      }).then(note => {
        if (note === null || note === undefined) return;
        void perform(key, () => statusApiCall(api, 'setNote', { ...payload, stacks: current, note: String(note).trim() }), '状态变更已获服务器确认');
      });
      return;
    }
    void perform(key, () => statusApiCall(api, method, payload), '状态变更已获服务器确认');
  }
  function deleteDefinition(definitionId) {
    if (!requireDefinitionManager() || !definitionId) return;
    const definition = statusDefinitions(api).find(item => String(item.id) === String(definitionId));
    if (!definition || definition.builtIn) { notify('内置状态定义不可删除'); return; }
    if (!documentNode?.defaultView?.confirm?.(`删除自定义状态“${definition.label}”？仍在使用的定义会被服务器拒绝。`)) return;
    void perform(`definition:${definition.id}`, () => statusApiCall(api, 'deleteDefinition', definition.id), '状态定义已删除');
  }
  function handleClick(event) {
    const templateBtn = event.target?.closest?.('[data-status-template-id]');
    if (templateBtn?.dataset?.statusTemplateId) {
      const form = templateBtn.closest?.('[data-status-definition-form]');
      if (!form) return false;
      const tplId = templateBtn.dataset.statusTemplateId;
      const TEMPLATES = {
        'tpl-torch-light': { id: 'torch-light', name: '火把照明', category: 'buff', icon: 'flame', color: '#ffb357', lightBrightCells: 4, lightDimCells: 8, lightColor: '#ffb357' },
        'tpl-cantrip-light': { id: 'cantrip-light', name: '光亮术', category: 'buff', icon: 'sparkles', color: '#fff0b3', lightBrightCells: 4, lightDimCells: 8, lightColor: '#fff0b3' },
        'tpl-darkvision-12': { id: 'darkvision-12', name: '黑暗视觉 12 格', category: 'buff', icon: 'moon', color: '#94a3b8', darkvisionCells: 12 },
        'tpl-low-light': { id: 'low-light', name: '昏暗视觉', category: 'buff', icon: 'eye', color: '#a3e635', visionLowLight: true },
        'tpl-truesight-12': { id: 'truesight-12', name: '真视 12 格', category: 'buff', icon: 'eye', color: '#38bdf8', truesightCells: 12 },
        'tpl-blinded': { id: 'blinded', name: '目盲', category: 'debuff', icon: 'eye-off', color: '#ef4444', visionBlinded: true },
        'tpl-vision-share': { id: 'vision-share', name: '共享视野', category: 'buff', icon: 'eye', color: '#22d3ee', visionShareMode: 'add' },
      };
      const tpl = TEMPLATES[tplId];
      if (!tpl) return false;
      event.preventDefault();
      const setVal = (name, val) => { const el = form.elements?.[name]; if (el && !el.readOnly) el.value = String(val ?? ''); };
      const setChk = (name, val) => { const el = form.elements?.[name]; if (el) el.checked = Boolean(val); };
      if (!form.dataset.statusDefinitionId) setVal('id', tpl.id);
      setVal('name', tpl.name);
      setVal('category', tpl.category);
      if (tpl.icon && form.elements?.icon) form.elements.icon.value = tpl.icon;
      setVal('color', tpl.color);
      setVal('lightBrightCells', tpl.lightBrightCells ?? '');
      setVal('lightDimCells', tpl.lightDimCells ?? '');
      if (tpl.lightColor) setVal('lightColor', tpl.lightColor);
      setVal('darkvisionCells', tpl.darkvisionCells ?? '');
      setVal('truesightCells', tpl.truesightCells ?? '');
      setChk('visionLowLight', tpl.visionLowLight);
      setChk('visionBlinded', tpl.visionBlinded);
      if (tpl.visionShareMode) setVal('visionShareMode', tpl.visionShareMode);
      const adv = templateBtn.closest('details');
      if (adv) adv.open = true;
      return true;
    }
    const actionNode = event.target?.closest?.('[data-status-action]');
    if (!actionNode) return false;
    const action = actionNode.dataset.statusAction;
    event.preventDefault();
    if (action === 'definition-close') closeDefinitionEditor();
    else if (action === 'detail-close') closeDetailEditor();
    else if (action === 'detail-remove') {
      const form = actionNode.closest('[data-status-detail-form]');
      if (form) {
        mutateStatus({ dataset: {
          statusScope: form.dataset.statusScope,
          statusTarget: form.dataset.statusTarget,
          statusDefinition: form.dataset.statusDefinition,
          statusStacks: '1',
        } }, 'remove');
        closeDetailEditor();
      }
    }
    else if (action === 'definition-new') void openDefinitionEditor();
    else if (action === 'definition-edit') void openDefinitionEditor(actionNode.dataset.statusDefinition);
    else if (action === 'definition-delete') deleteDefinition(actionNode.dataset.statusDefinition);
    else if (action === 'definition-import') importDefinitions();
    else if (action === 'definition-export') exportDefinitions();
    else if (action === 'details') openDetailEditor(actionNode);
    else if (action === 'palette-submit') submitPalette(actionNode);
    else if (['increment', 'decrement', 'duration-inc', 'duration-dec', 'quick-apply', 'toggle', 'note', 'remove', 'request'].includes(action)) mutateStatus(actionNode, action);
    else return false;
    return true;
  }
  function handleChange(event) {
    if (!event.target?.matches?.('[data-status-palette-scope]')) return false;
    const sheet = event.target.closest('.entity-sheet');
    if (!sheet) return false;
    const scope = event.target.value;
    const definition = sheet.querySelector('[data-status-palette-definition]');
    const targets = sheet.querySelector('[data-status-palette-token-wrap]');
    const actorTargets = sheet.querySelector('[data-status-palette-actor-wrap]');
    if (definition) definition.innerHTML = definition.dataset[scope === 'token' ? 'statusTokenOptions' : 'statusActorOptions'] || '';
    if (targets) targets.hidden = scope === 'actor';
    if (actorTargets) actorTargets.hidden = scope !== 'actor';
    return true;
  }
  function handleSubmit(event) {
    const detailForm = event.target?.closest?.('[data-status-detail-form]');
    if (detailForm) {
      event.preventDefault();
      if (!requireMutation()) return true;
      const values = new FormData(detailForm);
      const scope = String(detailForm.dataset.statusScope || 'actor');
      const targetId = String(detailForm.dataset.statusTarget || '');
      const definitionId = String(detailForm.dataset.statusDefinition || '');
      const payload = {
        scope,
        targetId,
        definitionId,
        stacks: Math.max(1, Math.floor(Number(values.get('stacks')) || 1)),
        enabled: String(values.get('enabled')) !== 'false',
        note: String(values.get('note') || '').trim(),
      };
      const durationUnit = String(values.get('durationUnit') || '');
      const durationValue = Math.floor(Number(values.get('durationValue')) || 0);
      if (durationUnit === 'indefinite') payload.indefinite = true;
      else if (durationUnit && durationValue > 0) payload.duration = { unit: durationUnit, initial: durationValue, remaining: durationValue };
      void perform(statusMutationKey(scope, targetId, definitionId), () => statusApiCall(api, 'setStacks', payload), '状态详情已保存').then(result => {
        if (result) closeDetailEditor();
      });
      return true;
    }
    const form = event.target?.closest?.('[data-status-definition-form]');
    if (!form) return false;
    event.preventDefault();
    if (!requireDefinitionManager()) return true;
    try {
      const context = getContext?.() || {};
      const values = new FormData(form);
      const id = String(values.get('id') || '').trim();
      const name = String(values.get('name') || '').trim();
      const scopes = values.getAll('scopes').map(String);
      const maxStacks = Math.max(1, Math.min(99, Math.floor(Number(values.get('maxStacks')) || 1)));
      const changes = parseStatusDefinitionChanges(values.get('changes'));
      if (!/^[a-z0-9][a-z0-9._:-]{0,159}$/i.test(id)) throw new Error('ID 请使用英文、数字、点、短横线或下划线');
      if (!name) throw new Error('请填写显示名称');
      if (!scopes.length) throw new Error('请至少选择一个作用范围');
      if (scopes.includes('token') && changes.length) throw new Error('Token 范围不能包含 Actor 数值变化');
      if (maxStacks > 1 && changes.some(change => change.mode !== 'add')) throw new Error('可叠加状态的数值变化只能使用 add');
      const capabilities = {};
      for (const key of ['canMove', 'canInteract', 'canActInCombat']) {
        const value = String(values.get(key) || '');
        if (value === 'true' || value === 'false') capabilities[key] = value === 'true';
      }
      if (values.get('collisionBypassStructure')) capabilities.collisionBypassGroups = ['structure'];
      if (values.get('visionPrecision') === 'vague') capabilities.visionPrecision = 'vague';
      const durationUnit = String(values.get('defaultDurationUnit') || '');
      const durationValue = Math.floor(Number(values.get('defaultDurationValue')) || 0);
      const defaultDuration = durationUnit && durationValue > 0 ? { unit: durationUnit, value: durationValue } : null;
      const lightBrightRaw = String(values.get('lightBrightCells') ?? '').trim();
      const lightDimRaw = String(values.get('lightDimCells') ?? '').trim();
      const lightSource = (lightBrightRaw !== '' || lightDimRaw !== '')
        ? {
            preset: 'custom',
            brightCells: Math.max(0, Number(lightBrightRaw) || 0),
            dimCells: Math.max(0, Number(lightDimRaw) || Math.max(0, (Number(lightBrightRaw) || 0) * 2)),
            color: safeColor(values.get('lightColor'), '#ffcf7a'),
            active: true,
          }
        : undefined;
      const darkvisionRaw = String(values.get('darkvisionCells') ?? '').trim();
      const truesightRaw = String(values.get('truesightCells') ?? '').trim();
      const visionLowLight = values.get('visionLowLight') === 'on';
      const visionBlinded = values.get('visionBlinded') === 'on';
      const visionInvisible = values.get('visionInvisible') === 'on';
      const visionEffect = (darkvisionRaw !== '' || truesightRaw !== '' || visionLowLight || visionBlinded || visionInvisible)
        ? {
            ...(darkvisionRaw !== '' ? { darkvisionCells: Math.max(0, Number(darkvisionRaw) || 0) } : {}),
            ...(truesightRaw !== '' ? { truesightCells: Math.max(0, Number(truesightRaw) || 0) } : {}),
            ...(visionLowLight ? { lowLight: true } : {}),
            ...(visionBlinded ? { blinded: true } : {}),
            ...(visionInvisible ? { invisible: true } : {}),
          }
        : undefined;
      const visionShareMode = String(values.get('visionShareMode') || '');
      const visionShareTargetActorId = String(values.get('visionShareTargetActorId') || '').trim();
      const visionShare = (visionShareMode === 'add' || visionShareMode === 'replace')
        ? { mode: visionShareMode, targetActorId: visionShareTargetActorId }
        : undefined;
      const definition = {
        id,
        name,
        description: String(values.get('description') || '').trim(),
        icon: String(values.get('icon') || '').trim(),
        color: safeColor(values.get('color')),
        category: String(values.get('category') || 'neutral'),
        scopes,
        maxStacks,
        changes,
        capabilities,
        defaultDuration,
        ...(lightSource ? { lightSource } : {}),
        ...(visionEffect ? { visionEffect } : {}),
        ...(visionShare ? { visionShare } : {}),
      };
      const submit = form.querySelector('[type="submit"]');
      if (submit) { submit.disabled = true; submit.textContent = '正在等待服务器确认…'; }
      void perform(`definition:${id}`, async () => { const result = await statusApiCall(api, 'upsertDefinition', definition, { actorId: context.actor?.id }); closeDefinitionEditor(); return result; }, '状态定义已获服务器确认').then(() => {
        if (form.isConnected && submit) { submit.disabled = false; submit.textContent = '保存并等待服务器确认'; }
      });
    } catch (error) { reportError(error); }
    return true;
  }
  return { pendingKeys, handleClick, handleChange, handleSubmit, closeDefinitionEditor, closeDetailEditor };
}

export function createStatusUiSystem() {
  return {
    register(api) {
      const documentNode = api.map.getContainer().ownerDocument || document;
      installStatusUiStyles(documentNode);
      let quickHud = null;
      let quickHudPromise = null;
      api.statusUi = Object.freeze({
        async openQuickHud(tokenId, point = null) {
          if (!quickHudPromise) quickHudPromise = import('../ui/lazy-runtime-tools.js').then(({ createQuickStatusHud }) => {
            quickHud = createQuickStatusHud({ api, documentNode });
            return quickHud;
          });
          return (await quickHudPromise).open(tokenId, point);
        },
        closeQuickHud() { quickHud?.close?.(); },
      });
      api.on?.('app:destroy', () => quickHud?.destroy?.());
      queueMicrotask(() => api.emit?.('status:change', { source: 'status-ui-ready' }));
    },
  };
}

export function installStatusUiStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STATUS_STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STATUS_STYLE_ID;
  style.textContent = `
    .status-title-band { margin-top:8px; min-height:24px; }
    .status-strip { display:inline-flex; max-width:100%; gap:5px; align-items:center; flex-wrap:wrap; }
    .status-chip { --status-color:#59686b; display:inline-flex; align-items:center; gap:4px; min-height:22px; max-width:180px; padding:2px 7px 2px 3px; border:1px solid color-mix(in srgb,var(--status-color) 55%,#d7dedd); border-radius:999px; background:color-mix(in srgb,var(--status-color) 12%,#fff); color:#334044; font-size:11px; font-weight:750; }
    .status-chip.derived { border-style:dashed; }
    .status-chip-icon { width:17px; height:17px; display:grid; place-items:center; border-radius:50%; background:var(--status-color); color:#fff; font-size:10px; flex:0 0 auto; }
    .status-lucide { display:block; pointer-events:none; }
    .status-chip-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .status-chip-stacks { min-width:16px; text-align:center; color:var(--status-color); }
    .status-overflow { padding-inline:7px; }
    .status-empty-inline { color:#7b8587; font-size:11px; }
    .entity-card .status-strip { margin-left:51px; }
    .entity-card .status-chip-label { display:none; }
    .entity-card .status-chip { padding-right:3px; }
    .status-card-list { display:grid; gap:7px; }
    .status-card { --status-color:#59686b; display:grid; grid-template-columns:34px minmax(0,1fr) auto; gap:8px; align-items:center; min-height:48px; padding:7px; border:1px solid color-mix(in srgb,var(--status-color) 38%,#dfe4e1); border-left:4px solid var(--status-color); border-radius:8px; background:#fbfcfb; }
    .status-card.pending { opacity:.72; }
    .status-card.disabled { opacity:.62; filter:saturate(.45); }
    .status-card-icon { width:30px; height:30px; display:grid; place-items:center; border-radius:8px; background:var(--status-color); color:#fff; font-weight:850; }
    .status-card-copy { min-width:0; display:grid; gap:2px; }
    .status-card-copy strong,.status-card-copy small,.status-card-copy em { overflow:hidden; text-overflow:ellipsis; }
    .status-card-copy small { color:#697679; }
    .status-card-copy em { color:#176d76; font-size:11px; font-style:normal; }
    .status-card-controls { display:flex; gap:5px; align-items:center; }
    .status-card-controls button { min-width:29px; }
    .status-readonly { color:#788385; white-space:nowrap; }
    .status-empty { padding:11px 4px; color:#7b8587; }
    .status-palette-row { display:flex; gap:8px; align-items:end; flex-wrap:wrap; }
    .status-palette-row label { display:grid; gap:3px; color:#647174; font-size:11px; }
    .status-palette-row select { min-width:150px; }
    .status-palette-row input { width:64px; }
    .status-token-targets { display:grid; gap:7px; margin-top:10px; padding:9px; border:1px solid #dce4e0; border-radius:8px; background:#f8faf8; }
    .status-token-targets[hidden] { display:none !important; }
    .status-token-checklist { display:flex; gap:7px; flex-wrap:wrap; }
    .status-token-checklist label,.status-map-selection { display:flex; gap:5px; align-items:center; padding:5px 7px; border-radius:6px; background:#edf2ef; color:#526164; font-size:11px; }
    .status-token-checklist input,.status-map-selection input { margin:0; }
    .status-definition-actions { display:flex; gap:8px; align-items:center; margin-top:10px; }
    .status-definition-list { display:grid; gap:5px; margin-top:8px; }
    .status-definition-list > div { display:flex; gap:6px; align-items:center; }
    .status-definition-list > div > span { flex:1; }
    .status-definition-backdrop { position:fixed; inset:0; z-index:5600; display:grid; place-items:center; }
    .status-definition-dialog { overflow:auto; display:grid; overscroll-behavior:contain; }
    .status-definition-dialog header,.status-definition-dialog footer,.status-quick-hud header,.status-quick-hud footer { display:flex; gap:10px; align-items:center; justify-content:space-between; }
    .status-definition-dialog header p,.status-definition-dialog fieldset,.status-quick-derived h3 { margin:0; }
    .status-definition-dialog > label,.status-definition-grid,.status-definition-grid label,.status-quick-grid,.status-quick-hud header div { display:grid; }
    .status-definition-dialog fieldset label { display:flex; align-items:center; gap:5px; }
    .status-definition-dialog footer { justify-content:flex-end; }
    .status-quick-hud { position:fixed; z-index:5550; overflow:auto; display:grid; }
    .status-quick-hud header { position:sticky; top:0; background:var(--ui-surface); z-index:1; }
    .status-quick-hud header button { border:0; background:none; cursor:pointer; }
    .status-quick-grid button { min-width:0; cursor:pointer; }
    .status-quick-grid button span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .rpgmap-status-badge-marker { border:0 !important; background:transparent !important; pointer-events:none !important; overflow:visible !important; }
    .token-status-badges { display:flex; gap:2px; width:max-content; filter:drop-shadow(0 1px 2px rgba(0,0,0,.55)); }
    .token-status-badge { --status-color:#59686b; position:relative; display:grid; place-items:center; width:18px; height:18px; box-sizing:border-box; border:1px solid rgba(255,255,255,.9); border-radius:50%; background:var(--status-color); color:#fff; font-size:9px; font-weight:900; line-height:1; }
    .token-status-badge.derived { border-style:dashed; }
    .token-status-badge b { position:absolute; right:-4px; bottom:-4px; min-width:10px; height:10px; padding:0 2px; box-sizing:border-box; display:grid; place-items:center; border-radius:5px; background:#fff; color:var(--status-color); font-size:7px; }
    .token-status-overflow { width:auto; min-width:18px; padding-inline:3px; border-radius:9px; background:#3e4d50; }
    .ui-status-summary { margin-top:7px; }
    @media (max-width:760px) { .status-card { grid-template-columns:30px 1fr; } .status-card-controls,.status-readonly { grid-column:1/-1; justify-self:start; } .status-palette-row { align-items:stretch; } .status-palette-row label,.status-palette-row button { width:100%; } .status-palette-row select { width:100%; min-width:0; } .status-definition-grid { grid-template-columns:1fr; } }
  `;
  documentNode.head.append(style);
}

export { CATEGORY_LABELS, statusMutationKey };
