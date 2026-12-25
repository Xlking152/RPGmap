import { encodeEntityData, escapeEntityHtml, entityAvatarHtml } from '../sheet-renderer.js';
import { renderAbilityRadarSvg, buildRadarAxes } from './radar-chart.js';
import { renderStatusStrip } from '../../status/ui.js';
import { renderUiIcon } from '../../ui/icons.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { getActiveRuleset, rulesetRegistry } from '../../ruleset/index.js';
import { getActorProgressionSummary } from '../../progression/level-up-engine.js';
import { ACTOR_DISPOSITION_LABELS, resolveActorDisposition } from '../../actor/classification.js';
import { itemLightDepleted } from '../../actor/item-light.js';
import { renderCastingList } from './casting.js';

const DEFAULT_BONUS_TYPE_OPTIONS = [
  ['untyped', '无类型（可叠加）'],
  ['enhancement', '增强'],
  ['penalty', '减值'],
];

export function resolveSheetUiConfig({ ruleset = null, rulesetId = '', actor = null, derived = null } = {}) {
  const rawId = String(rulesetId || ruleset?.id || actor?.rulesetId || '').trim();
  const baseId = rawId.split('@')[0];
  const rs = ruleset
    || (rawId && rulesetRegistry.has(rawId) ? rulesetRegistry.get(rawId) : null)
    || (baseId && rulesetRegistry.has(baseId) ? rulesetRegistry.get(baseId) : null)
    || getActiveRuleset();
  const ui = rs?.ui || {};
  const isScoreMod = ui.sheetStyle ? ui.sheetStyle === 'score-mod' : Boolean(derived?.abilities?.str);
  const features = ui.features || {};
  const modifierTargetOptions = Array.isArray(ui.modifierTargetOptions) ? ui.modifierTargetOptions : [];
  const canonicalize = ui.canonicalizeModifierTarget || (key => key);
  const bonusTypeOptions = Array.isArray(ui.bonusTypeOptions) && ui.bonusTypeOptions.length
    ? ui.bonusTypeOptions
    : DEFAULT_BONUS_TYPE_OPTIONS;
  const resistanceOptions = Array.isArray(ui.resistanceOptions) ? ui.resistanceOptions : [];
  return {
    ruleset: rs,
    isScoreMod,
    healthStyle: ui.healthStyle || (isScoreMod ? 'bar' : 'track'),
    skillPresetLabel: ui.skillPresetLabel || '快捷添加技能…',
    showSaves: features.saves ?? isScoreMod,
    showResistances: features.resistances ?? (resistanceOptions.length > 0),
    showSpellSlots: features.spellSlots ?? isScoreMod,
    showClasses: features.classes ?? isScoreMod,
    showForms: features.forms ?? !isScoreMod,
    showCurrency: features.currency ?? isScoreMod,
    showSensesRow: features.sensesRow ?? isScoreMod,
    showFullEditGrid: features.fullEditGrid ?? isScoreMod,
    defaultRollMode: features.defaultRollMode || (isScoreMod ? 'd20' : 'pool-d10'),
    modifierTargetOptions,
    bonusTypeOptions,
    resistanceOptions,
    skillPresets: Array.isArray(ui.skillPresets) ? ui.skillPresets : [],
    itemPresets: Array.isArray(ui.itemPresets) ? ui.itemPresets : [],
    featPresets: Array.isArray(ui.featPresets) ? ui.featPresets : [],
    canonicalize,
    targetLabelMap: Object.fromEntries(modifierTargetOptions.flatMap(([key, label]) => [[key, label], [canonicalize(key), label]])),
    bonusLabelMap: Object.fromEntries(bonusTypeOptions.map(([k, v]) => [k, String(v).replace(/（.*）/, '')])),
  };
}

function parseResistanceEntries(resistances, options = []) {
  if (!resistances || typeof resistances !== 'object' || Array.isArray(resistances)) return [];
  const list = Array.isArray(options) && options.length
    ? options
    : Object.keys(resistances).map(k => [k, k]);
  return list
    .map(([key, label]) => ({ key, label, value: Math.max(0, Math.trunc(Number(resistances[key]) || 0)) }))
    .filter(entry => entry.value > 0);
}

const ITEM_CATEGORIES = [
  ['all', '全部'],
  ['weapon', '武器'],
  ['ammo', '弹药'],
  ['gear', '普通物品'],
  ['consumable', '消耗物品'],
  ['magic', '魔法物品'],
  ['valuable', '贵重物品'],
];

const ITEM_CATEGORY_LABEL = {
  weapon: '武器',
  ammo: '弹药',
  gear: '普通',
  consumable: '消耗',
  magic: '魔法',
  valuable: '贵重',
};

const FEATURE_CATEGORIES = [
  ['all', '全部'],
  ['feat', '专长'],
  ['classFeature', '职业特性'],
  ['trait', '背景特质'],
  ['background', '背景'],
];

const FEATURE_CATEGORY_LABEL = {
  feat: '专长',
  classFeature: '职业特性',
  trait: '特质',
  background: '背景',
};

const LOAD_META = {
  light: { label: '轻载', cls: 'load-light' },
  medium: { label: '中载', cls: 'load-medium' },
  heavy: { label: '重载', cls: 'load-heavy' },
  overloaded: { label: '超载', cls: 'load-overloaded' },
};

const SIZE_OPTIONS = [
  ['fine', '超微型'], ['diminutive', '微型'], ['tiny', '超小型'], ['small', '小型'],
  ['medium', '中型'], ['large', '大型'], ['huge', '超大型'], ['gargantuan', '巨型'], ['colossal', '超巨型'],
];

function signed(val) {
  const n = Math.trunc(Number(val) || 0);
  return n >= 0 ? `+${n}` : `${n}`;
}

export function formatSpeedText(speedFeet, unit = 'ft') {
  const ft = Math.max(0, Number(speedFeet) || 0);
  if (unit === 'm') {
    const meters = Math.round((ft * 0.3048) * 10) / 10;
    return `${meters} m`;
  }
  return `${ft} ft`;
}

export function renderModifierBadges(modifiers = [], uiConfig = null) {
  const list = Array.isArray(modifiers) ? modifiers.filter(item => item && item.target) : [];
  if (!list.length) return '';
  const ui = uiConfig || resolveSheetUiConfig();
  return `<div class="sheet-mod-tags">${list.map(mod => {
    const targetName = ui.targetLabelMap[mod.target] || mod.target;
    const val = Number(mod.value) || 0;
    const prefix = { set: '=', multiply: '×', min: '至多 ', max: '至少 ' }[mod.mode];
    const valText = prefix ? prefix + val : signed(val);
    const typeName = mod.bonusType && mod.bonusType !== 'untyped' ? `（${ui.bonusLabelMap[mod.bonusType] || mod.bonusType}）` : '';
    const tone = val < 0 ? 'neg' : 'pos';
    return `<span class="sheet-mod-tag ${tone}">${escapeEntityHtml(`${targetName} ${valText}${typeName}`)}</span>`;
  }).join('')}</div>`;
}

export function renderModifierRowsEditor(modifiers = [], uiConfig = null) {
  const list = Array.isArray(modifiers) ? modifiers : [];
  const ui = uiConfig || resolveSheetUiConfig();
  const targetOpts = ui.modifierTargetOptions;
  const bonusOpts = ui.bonusTypeOptions;
  const options = (items, key, normalize = value => value) => {
    const selected = items.find(([value]) => normalize(value) === normalize(key))?.[0] || key;
    const choices = items.some(([value]) => value === selected) ? items : [[selected, `保留原值 · ${selected}`], ...items];
    return choices.map(([value, label]) => `<option value="${escapeEntityHtml(value)}" ${selected === value ? 'selected' : ''}>${escapeEntityHtml(label)}</option>`).join('');
  };
  const rows = list.map((mod, idx) => `<div class="sheet-mod-edit-row" data-mod-row="${idx}"
    data-mod-id="${escapeEntityHtml(mod.id || '')}" data-mod-mode="${escapeEntityHtml(mod.mode || 'add')}" data-mod-label="${escapeEntityHtml(mod.label || '')}">
    <select data-mod-target>${options(targetOpts, mod.target, ui.canonicalize)}</select>
    <input type="number" step="any" data-mod-value value="${Number(mod.value) || 0}" placeholder="数值" aria-label="${mod.mode === 'set' ? '设为' : '修正值'}">
    <select data-mod-bonus-type>${options(bonusOpts, mod.bonusType || 'untyped')}</select>
    <button type="button" class="small-button danger" data-sheet-mod-remove="${idx}" title="移除此修正">×</button>
  </div>`).join('');
  return `<div class="sheet-mod-editor" data-sheet-mod-editor>
    <div class="sheet-mod-editor-head"><strong>被动数值修正</strong><button type="button" class="small-button" data-sheet-mod-add>+ 添加修正</button></div>
    <div class="sheet-mod-editor-rows" data-sheet-mod-rows>${rows || '<small class="sheet-muted">暂无被动修正，点击「+ 添加修正」配置。</small>'}</div>
  </div>`;
}

function buildAcTooltip(derived, uiConfig = null) {
  const def = derived?.defense || {};
  const ui = uiConfig || resolveSheetUiConfig();
  const lines = [`总 AC：${def.ac ?? 10}（接触 ${def.touchAc ?? 10} / 措手不及 ${def.flatFootedAc ?? 10}）`];
  const calc = def.calculations?.ac;
  const applied = Array.isArray(calc?.sources)
    ? calc.sources.filter(item => item && item.applied !== false)
    : (Array.isArray(calc?.applied) ? calc.applied : []);
  if (applied.length) {
    for (const item of applied) {
      const val = Number(item?.value ?? item?.delta ?? 0);
      if (!val && item?.mode !== 'set') continue;
      const src = item.sourceLabel || item.label || item.source || '加值';
      const typeName = item.bonusType ? `（${ui.bonusLabelMap[item.bonusType] || item.bonusType}）` : '';
      lines.push(`${src} ${item.mode === 'set' ? `=${val}` : signed(val)}${typeName}`);
    }
    const suppressed = Array.isArray(calc?.superseded)
      ? calc.superseded
      : (Array.isArray(calc?.suppressed) ? calc.suppressed : []);
    if (suppressed.length) {
      lines.push(`同类不叠加已忽略 ${suppressed.length} 项`);
    }
  }
  return lines.join('\n');
}

export function renderModernSheetHero({
  actor,
  token = null,
  derived = {},
  sheetDescription = {},
  sheetContext = {},
  sheetCapabilities = {},
  ruleset = null,
  unit = 'ft',
  statusStripHtml = '',
  canManageOwnership = false,
  runtimeAllowed = false,
} = {}) {
  const ui = resolveSheetUiConfig({ ruleset, actor, derived });
  const isScoreMod = ui.isScoreMod;
  const editable = Boolean(sheetContext.editable);
  const isGm = Boolean(sheetContext.isGm);
  const instanceMode = token?.actorLink === false;
  const sys = actor?.system || {};
  const identity = sys.identity || {};
  const displayName = editable ? (actor?.name || '') : (token?.name || actor?.name || '');

  // Metadata pills
  const pills = [];
  if (isScoreMod) {
    if (identity.race) pills.push(identity.race);
    const classes = Array.isArray(derived?.classes) && derived.classes.length
      ? derived.classes.map(c => `${c.name} ${c.level}`).join(' / ')
      : (identity.className ? `${identity.className}${identity.level ? ` Lv.${identity.level}` : ''}` : (identity.level ? `Lv.${identity.level}` : ''));
    if (classes) pills.push(classes);
    if (identity.cr !== undefined && identity.cr !== null && String(identity.cr) !== '' && actor?.type !== 'pc') {
      pills.push(`CR ${identity.cr}`);
    }
    const sizeLabel = SIZE_OPTIONS.find(([k]) => k === (identity.size || 'medium'))?.[1] || identity.size || '中型';
    pills.push(sizeLabel);
  } else {
    if (derived?.form?.name) pills.push(`形态：${derived.form.name}`);
    if (identity.race) pills.push(identity.race);
    if (identity.bloodline) pills.push(identity.bloodline);
    if (identity.geneLock) pills.push(`基因锁 ${identity.geneLock}`);
  }

  // Health Bar
  let healthBarHtml = '';
  if (ui.healthStyle === 'bar') {
    const hp = derived?.health || { current: 10, max: 10, temp: 0, nonlethal: 0 };
    const maxHp = Math.max(1, Number(hp.max) || 1);
    const curHp = Number(hp.current) || 0;
    const tempHp = Math.max(0, Number(hp.temp) || 0);
    const nonlethal = Math.max(0, Number(hp.nonlethal) || 0);
    const hpPct = Math.max(0, Math.min(100, Math.round((curHp / maxHp) * 100)));
    const tempPct = Math.max(0, Math.min(100, Math.round((tempHp / maxHp) * 100)));
    const nlPct = Math.max(0, Math.min(100, Math.round((nonlethal / maxHp) * 100)));
    const hpTone = curHp <= 0 ? 'critical' : hpPct <= 30 ? 'low' : hpPct <= 60 ? 'mid' : 'high';
    healthBarHtml = `<div class="sheet-hero-hp" data-hero-hp-mode="bar">
      <div class="sheet-hero-hp-top">
        <span class="sheet-hero-hp-label">生命值 HP</span>
        <strong class="sheet-hero-hp-nums">${curHp} <small>/ ${maxHp}</small>${tempHp ? `<em class="hp-temp-tag">+${tempHp} 临时</em>` : ''}${nonlethal ? `<em class="hp-nl-tag">${nonlethal} 非致命</em>` : ''}</strong>
        ${runtimeAllowed ? `<span class="sheet-hero-hp-controls">
          <button type="button" class="small-button" data-sheet-hp-delta="-5" title="扣除 5 HP">-5</button>
          <button type="button" class="small-button" data-sheet-hp-delta="-1" title="扣除 1 HP">−</button>
          <input type="number" class="sheet-hero-hp-input" data-sheet-hp-set value="${curHp}" aria-label="当前生命值" title="输入当前生命值">
          <button type="button" class="small-button" data-sheet-hp-delta="1" title="恢复 1 HP">+</button>
          <button type="button" class="small-button" data-sheet-hp-delta="5" title="恢复 5 HP">+5</button>
        </span>` : ''}
      </div>
      <div class="sheet-hp-track">
        <span class="sheet-hp-fill ${hpTone}" style="width:${hpPct}%"></span>
        ${tempHp ? `<span class="sheet-hp-temp" style="width:${tempPct}%"></span>` : ''}
        ${nonlethal ? `<span class="sheet-hp-nonlethal" style="width:${nlPct}%"></span>` : ''}
      </div>
    </div>`;
  } else {
    const h = derived?.health || {};
    const healthPres = ruleset?.health?.presentation;
    const healthDesc = typeof healthPres?.describe === 'function' ? healthPres.describe(h) : null;
    const maxBoxes = Math.max(1, Number(h.max ?? h.total ?? 10) || 10);
    const segments = Array.isArray(healthDesc?.segments) ? healthDesc.segments : [];
    const damageSegments = segments.filter(seg => seg && seg.id !== 'healthy' && seg.id !== 'current');
    const slots = [];
    for (const seg of [...damageSegments].reverse()) {
      const count = Math.max(0, Math.floor(Number(seg.value) || 0));
      const sym = String(seg.label || '').match(/[A-Z]/)?.[0] || '•';
      for (let i = 0; i < count && slots.length < 24; i += 1) {
        slots.push(`<span class="sheet-bla-box filled" style="background:${escapeEntityHtml(seg.color || '#c94a4a')};color:#fff;border-color:transparent" title="${escapeEntityHtml(seg.label || '')}">${escapeEntityHtml(sym)}</span>`);
      }
    }
    const targetSlots = Math.min(maxBoxes, 24);
    while (slots.length < targetSlots) {
      slots.push('<span class="sheet-bla-box empty" title="完好"></span>');
    }
    const summaryText = healthDesc?.summary || `${Math.max(0, Number(h.current ?? h.healthy ?? maxBoxes))} / ${maxBoxes}`;
    const damageTypes = Array.isArray(healthPres?.operations?.damage?.types) ? healthPres.operations.damage.types : [];
    const quickControls = runtimeAllowed && damageTypes.length
      ? `<span class="sheet-hero-hp-controls">
          ${damageTypes.map(dt => `<button type="button" class="small-button" data-actor-operation="${encodeEntityData({ type: 'health.damage', damageType: dt.id, amount: 1 })}" title="${escapeEntityHtml(dt.label)}">+${escapeEntityHtml(dt.id)}</button>`).join('')}
          <button type="button" class="small-button" data-actor-operation="${encodeEntityData({ type: 'health.heal', amount: 1 })}">治疗</button>
        </span>`
      : '';
    healthBarHtml = `<div class="sheet-hero-hp" data-hero-hp-mode="track">
      <div class="sheet-hero-hp-top">
        <span class="sheet-hero-hp-label">${escapeEntityHtml(healthDesc?.title || '生命值')}</span>
        <strong class="sheet-hero-hp-nums">${escapeEntityHtml(summaryText)}</strong>
        ${quickControls}
      </div>
      <div class="sheet-bla-track">${slots.join('')}</div>
    </div>`;
  }

  // 3-Badge Combat Strip
  let badges3Html = '';
  if (isScoreMod) {
    const acVal = derived?.defense?.ac ?? 10;
    const initVal = derived?.combat?.initiative ?? 0;
    const speedFeet = derived?.combat?.speedFeet ?? 30;
    const initRoll = { expression: initVal === 0 ? '1d20' : `1d20${signed(initVal)}`, label: '先攻检定', kind: 'initiative' };
    badges3Html = `<div class="sheet-hero-triad">
      <div class="sheet-triad-badge" title="${escapeEntityHtml(buildAcTooltip(derived, ui))}">
        <small>AC</small>
        <strong>${acVal}</strong>
      </div>
      <button type="button" class="sheet-triad-badge interactive" data-sheet-roll="${encodeEntityData(initRoll)}" title="点击掷先攻">
        <small>先攻</small>
        <strong>${signed(initVal)}</strong>
      </button>
      <div class="sheet-triad-badge" title="基础移动速度">
        <small>速度</small>
        <strong>${escapeEntityHtml(formatSpeedText(speedFeet, unit))}</strong>
      </div>
    </div>`;
  } else {
    const defVal = derived?.combat?.defense ?? derived?.defense?.dodge ?? 0;
    const initVal = derived?.combat?.initiative ?? 0;
    const speedVal = derived?.combat?.speedFeet ?? derived?.combat?.speed ?? 30;
    const initRoll = { expression: `${Math.max(1, Number(initVal) || 1)}d10>=8`, label: '先攻检定', kind: 'initiative' };
    badges3Html = `<div class="sheet-hero-triad">
      <div class="sheet-triad-badge" title="防御 / 闪避">
        <small>防御</small>
        <strong>${defVal}</strong>
      </div>
      <button type="button" class="sheet-triad-badge interactive" data-sheet-roll="${encodeEntityData(initRoll)}" title="点击掷先攻">
        <small>先攻</small>
        <strong>${initVal}</strong>
      </button>
      <div class="sheet-triad-badge" title="移动速度">
        <small>速度</small>
        <strong>${escapeEntityHtml(formatSpeedText(speedVal, unit))}</strong>
      </div>
    </div>`;
  }

  // Permission Pill
  const permPill = isGm
    ? '<span class="sheet-perm-pill perm-gm" data-sheet-perm-pill="gm">GM 直改</span>'
    : (sheetContext.requiresApproval
      ? '<span class="sheet-perm-pill perm-approval" data-sheet-perm-pill="approval">修改需 GM 审批</span>'
      : (sheetContext.owner
        ? '<span class="sheet-perm-pill perm-direct" data-sheet-perm-pill="direct">备团直改</span>'
        : '<span class="sheet-perm-pill perm-ro" data-sheet-perm-pill="readonly">只读观察</span>'));

  const variantsBar = sheetCapabilities.hasVariants
    ? `<div class="sheet-hero-variants"><label class="entity-form-selector"><span>形态</span><select data-form-select>${(sheetDescription.variants || []).map(item => `<option value="${escapeEntityHtml(item.id)}" ${String(item.id) === String(sheetDescription.currentVariantId) ? 'selected' : ''}>${escapeEntityHtml(item.label)}</option>`).join('')}</select></label>${sheetCapabilities.canCycleVariants ? '<button type="button" class="small-button" title="切换到下一个形态" data-sheet-action="cycle-form">切换</button>' : ''}${!instanceMode && sheetCapabilities.canImportXlsx && editable ? `<button type="button" class="small-button" data-sheet-edit-only data-sheet-action="add-form">${renderUiIcon('plus')}形态</button>` : ''}</div>`
    : '';

  const prog = getActorProgressionSummary(actor, ui.ruleset);
  let progressionBarHtml = '';
  if (prog.supported && actor?.type === 'npc' && !token) {
    if (editable || sheetContext.canToggleMode) {
      progressionBarHtml = '<small>请从地图上的 NPC 棋子打开角色卡，进行升级或撤销。</small>';
    }
  } else if (prog.supported && (actor?.type === 'pc' || actor?.type === 'npc')) {
    const nextXp = prog.nextLevelXp;
    const prevXp = prog.prevLevelXp || 0;
    const pct = prog.track === 'milestone'
      ? (prog.canLevelUp ? 100 : 0)
      : (nextXp && nextXp > prevXp ? Math.max(0, Math.min(100, Math.round(((prog.xp - prevXp) / (nextXp - prevXp)) * 100))) : 100);
    const xpText = prog.track === 'milestone'
      ? `里程碑 · Lv.${prog.currentLevel}${prog.pendingLevels > 0 ? `（待升 ${prog.pendingLevels} 级）` : ''}`
      : `XP ${prog.xp}${nextXp ? ` / ${nextXp}` : ' (MAX)'}`;
    progressionBarHtml = `<div class="sheet-hero-xp" data-sheet-progression-bar style="display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap">
      <span style="font-size:11px;color:var(--ui-ink-muted,#64748b);white-space:nowrap">${escapeEntityHtml(xpText)}</span>
      <span style="flex:1 1 80px;max-width:160px;height:6px;border-radius:999px;background:rgba(148,163,184,0.28);overflow:hidden"><span style="display:block;height:100%;width:${pct}%;background:${prog.canLevelUp ? '#10b981' : 'var(--ui-accent,#087e85)'}"></span></span>
      ${editable ? `<button type="button" class="small-button${prog.canLevelUp ? ' primary' : ''}" data-sheet-level-up title="打开升级 / 兼职向导">✨ 升级 / 兼职${prog.pendingLevels > 0 ? ` (+${prog.pendingLevels})` : ''}</button>` : ''}
      ${!editable && sheetContext.canToggleMode ? '<small>升级 / 兼职请先点「编辑角色」</small>' : ''}
      ${editable && prog.canRevert ? `<button type="button" class="small-button danger" data-sheet-level-revert title="撤销最近一次升级">撤销上一级</button>` : ''}
      ${actor.system?.mythic?.rank ? `<span>${escapeEntityHtml(actor.system.mythic.name)} · 神话 ${Number(actor.system.mythic.rank)} 阶</span>
        ${editable ? '<button type="button" class="small-button danger" data-sheet-level-revert="mythic">退回神话阶层</button>' : ''}` : ''}
      ${actor.system?.progression?.levelHistory?.length ? `<details><summary>升级记录</summary>
        ${actor.system.progression.levelHistory.slice().reverse().map(a=>`<div>Lv.${Number(a.totalLevel)} · ${escapeEntityHtml(a.className)} ${Number(a.classLevel)} 级 · HP +${Number(a.hpGain)}</div>`).join('')}</details>` : ''}
    </div>`;
  }

  return `<header class="entity-sheet-header sheet-hero-header">
    <div class="sheet-hero-left">
      <div class="sheet-hero-avatar-wrap${!instanceMode && editable ? ' clickable' : ''}" ${!instanceMode && editable ? 'data-sheet-action="avatar" role="button" tabindex="0" title="点击更换角色头像"' : ''}>
        ${entityAvatarHtml(actor, ruleset)}
        ${!instanceMode && editable ? '<span class="sheet-hero-avatar-hint">更换</span>' : ''}
      </div>
      <div class="sheet-hero-identity">
        <input type="text" class="sheet-hero-name-input" aria-label="角色名称" maxlength="80" title="${escapeEntityHtml(displayName)}" value="${escapeEntityHtml(displayName)}" data-actor-name ${editable ? '' : 'disabled'}>
        <div class="sheet-hero-pills">${pills.map(p => `<span class="sheet-meta-pill">${escapeEntityHtml(p)}</span>`).join('')}</div>
        ${variantsBar}
        ${progressionBarHtml}
      </div>
    </div>
    <div class="sheet-hero-center">
      ${healthBarHtml}
      ${badges3Html}
      ${statusStripHtml}
    </div>
    <div class="sheet-hero-right">
      <div class="sheet-hero-top-actions">
        ${permPill}
        ${token ? `<button type="button" class="small-button${sheetContext.tokenSettingsOpen ? ' active' : ''}" data-sheet-action="toggle-token-settings" aria-expanded="${Boolean(sheetContext.tokenSettingsOpen)}" title="配置棋子外观、缩放与高程">棋子设置</button>` : ''}
        <button type="button" class="small-button entity-sheet-close" title="关闭角色卡" aria-label="关闭角色卡" data-sheet-action="close">${renderUiIcon('x')}</button>
      </div>
      <div class="sheet-hero-btn-group">
        ${sheetContext.canToggleMode ? `<button type="button" class="small-button entity-sheet-v3-mode-toggle${editable ? ' active' : ''}" data-sheet-mode-toggle>${editable ? '返回游玩' : '编辑角色'}</button>` : ''}
        ${runtimeAllowed ? (sheetDescription?.headerActions || []).filter(item => ['short-rest', 'long-rest'].includes(item.id)).map(item =>
          `<button type="button" class="small-button" data-sheet-action="${item.id}" data-sheet-op-confirm="${escapeEntityHtml(item.confirm)}" title="${escapeEntityHtml(item.confirm)}">${escapeEntityHtml(item.label)}</button>`).join('') : ''}
        <button type="button" class="small-button" data-sheet-action="export-json" title="导出标准角色卡 JSON">导出 JSON</button>
        ${(editable || sheetContext.owner || isGm) ? '<button type="button" class="small-button" data-sheet-action="import-json" title="导入标准角色卡 JSON（按当前权限直改或提交审批）">导入 JSON</button>' : ''}
        ${canManageOwnership ? `<button type="button" class="small-button" data-actor-ownership-open="${escapeEntityHtml(token?.actorId || actor?.id || '')}" title="配置角色归属与可见权限">归属权限</button>` : ''}
      </div>
    </div>
  </header>`;
}

export function renderPendingApprovalBar({ count = 0, summaryLines = [], submitting = false } = {}) {
  if (!count) return '';
  const preview = summaryLines.slice(0, 3).map(line => `<span>${escapeEntityHtml(line)}</span>`).join('');
  return `<div class="sheet-approval-bar" data-sheet-approval-bar role="region" aria-label="待提交的改卡草稿">
    <div class="sheet-approval-info">
      <strong>已暂存 ${count} 项修改</strong>
      <div class="sheet-approval-preview">${preview}${summaryLines.length > 3 ? `<span>…等 ${summaryLines.length} 项</span>` : ''}</div>
    </div>
    <div class="sheet-approval-actions">
      <button type="button" class="small-button" data-sheet-approval-discard ${submitting ? 'disabled' : ''}>放弃修改</button>
      <button type="button" class="small-button primary" data-sheet-approval-submit ${submitting ? 'disabled' : ''}>${submitting ? '正在提交…' : '提交 GM 审批'}</button>
    </div>
  </div>`;
}

export function renderModernOverviewTab({
  actor,
  token = null,
  derived = {},
  rulesetId = '',
  editable = false,
  runtimeInteractive = false,
  canEditDisposition = false,
  statuses = [],
  unit = 'ft',
} = {}) {
  const ui = resolveSheetUiConfig({ rulesetId, actor, derived });
  const isScoreMod = ui.isScoreMod;
  const activeDisposition = resolveActorDisposition(actor, token);
  const dispositionLabel = ACTOR_DISPOSITION_LABELS[activeDisposition] || activeDisposition;
  const dispositionTone = activeDisposition === 'friendly' ? '#10b981' : activeDisposition === 'hostile' ? '#ef4444' : '#94a3b8';
  const dispositionCardHtml = `<section class="sheet-panel-card" data-sheet-disposition-card>
    <div class="sheet-card-head">
      <h3>阵营倾向与敌我识别</h3>
      <span class="sheet-meta-pill" style="border-color:${dispositionTone};color:${dispositionTone};">${escapeEntityHtml(dispositionLabel)}</span>
    </div>
    ${canEditDisposition
      ? `<label style="display:flex;align-items:center;gap:8px;font-size:12px;"><span>阵营倾向</span><select data-actor-disposition aria-label="阵营倾向" style="flex:1;max-width:220px;"><option value="friendly"${activeDisposition === 'friendly' ? ' selected' : ''}>友方（friendly）</option><option value="neutral"${activeDisposition === 'neutral' ? ' selected' : ''}>中立（neutral）</option><option value="hostile"${activeDisposition === 'hostile' ? ' selected' : ''}>敌方（hostile）</option></select></label>`
      : `<div class="entity-help">当前阵营：${escapeEntityHtml(dispositionLabel)}（仅 GM 可调整）</div>`}
  </section>`;
  const { axes } = buildRadarAxes(actor, derived, { rulesetId });
  const radarHtml = renderAbilityRadarSvg(actor, derived, { rulesetId });

  // Tactile ability grid (dynamically supports 6, 8, 9+ attributes)
  const abilityCardsHtml = `<div class="sheet-ability-grid" data-sheet-ability-grid>${axes.map(axis => {
    const rollAttr = axis.roll ? `data-sheet-roll="${encodeEntityData(axis.roll)}"` : '';
    const bigText = isScoreMod ? signed(axis.mod) : `${axis.score}`;
    const subText = isScoreMod ? `总值 ${axis.score}${axis.injuries ? ' · ' + axis.injuries : ''}` : `基础 ${axis.base}`;
    return `<div class="sheet-ability-card" data-ability-key="${escapeEntityHtml(axis.key)}">
      <button type="button" class="sheet-ability-roll" ${rollAttr} title="${escapeEntityHtml(axis.tooltip)}">
        <span class="sheet-ability-name">${escapeEntityHtml(axis.label)} <small>${escapeEntityHtml(axis.short)}</small></span>
        <strong class="sheet-ability-mod">${escapeEntityHtml(bigText)}</strong>
        <span class="sheet-ability-score">${escapeEntityHtml(subText)}</span>
      </button>
      ${editable && isScoreMod ? `<div class="sheet-ability-edit-inputs" data-sheet-edit-only>
        <label>基础<input type="number" min="1" max="99" value="${axis.base}" data-sheet-edit-field="attributes.${escapeEntityHtml(axis.key)}"></label>
        <label>临时<input type="number" min="-30" max="30" value="${axis.adjustment}" data-actor-operation="${encodeEntityData({ type: 'ability.set-adjustment', ability: axis.key })}"></label>
      </div>` : ''}
    </div>`;
  }).join('')}</div>`;

  // Saves strip
  let savesHtml = '';
  if (ui.showSaves) {
    const saves = derived?.saves || { fort: 0, ref: 0, will: 0 };
    const saveDefs = [
      { key: 'fort', label: '强韧 Fort', val: saves.fort ?? 0, base: actor?.system?.saves?.fort ?? 0 },
      { key: 'ref', label: '反射 Ref', val: saves.ref ?? 0, base: actor?.system?.saves?.ref ?? 0 },
      { key: 'will', label: '意志 Will', val: saves.will ?? 0, base: actor?.system?.saves?.will ?? 0 },
    ];
    savesHtml = `<section class="sheet-panel-card">
      <div class="sheet-card-head"><h3>豁免检定</h3><small>点击一键掷骰</small></div>
      <div class="sheet-saves-triad">${saveDefs.map(s => {
        const expr = s.val === 0 ? '1d20' : `1d20${signed(s.val)}`;
        return `<div class="sheet-save-box">
          <button type="button" class="sheet-save-roll" data-sheet-roll="${encodeEntityData({ expression: expr, label: `${s.label}豁免`, kind: 'save', save: s.key })}">
            <small>${escapeEntityHtml(s.label)}</small>
            <strong>${signed(s.val)}</strong>
          </button>
          ${editable ? `<label class="sheet-inline-mini">基础<input type="number" min="-20" max="50" value="${s.base}" data-sheet-edit-field="saves.${s.key}"></label>` : ''}
        </div>`;
      }).join('')}</div>
    </section>`;
  } else {
    const ihSaves = Array.isArray(derived?.checks?.saves) ? derived.checks.saves.slice(0, 3) : [];
    if (ihSaves.length) {
      savesHtml = `<section class="sheet-panel-card">
        <div class="sheet-card-head"><h3>豁免与抗性</h3></div>
        <div class="sheet-saves-triad">${ihSaves.map(s => `<div class="sheet-save-box">
          <button type="button" class="sheet-save-roll" ${s.roll ? `data-sheet-roll="${encodeEntityData(s.roll)}"` : ''}>
            <small>${escapeEntityHtml(s.label || s.name || '')}</small>
            <strong>${escapeEntityHtml(String(s.total ?? s.value ?? 0))}</strong>
          </button>
        </div>`).join('')}</div>
      </section>`;
    }
  }

  // Core combat & defense card (+ full-field grid editing in Edit mode)
  const def = derived?.defense || {};
  const cbt = derived?.combat || {};
  const sys = actor?.system || {};
  const identity = sys.identity || {};
  const rawDef = sys.defense || {};
  const rawCbt = sys.combat || {};
  const rawHealth = sys.health || {};

  let combatMetricsHtml = '';
  if (isScoreMod) {
    const metrics = [
      ['BAB', signed(cbt.bab ?? 0)],
      ['近战攻击', signed(cbt.meleeAttack ?? 0), { expression: `1d20${signed(cbt.meleeAttack ?? 0)}`, label: '近战攻击', kind: 'attack' }],
      ['远程攻击', signed(cbt.rangedAttack ?? 0), { expression: `1d20${signed(cbt.rangedAttack ?? 0)}`, label: '远程攻击', kind: 'attack' }],
      ['CMB', signed(cbt.cmb ?? 0), { expression: `1d20${signed(cbt.cmb ?? 0)}`, label: '战技检定 (CMB)', kind: 'cmb' }],
      ['CMD', String(cbt.cmd ?? 10)],
      ['接触 AC', String(def.touchAc ?? 10)],
      ['措手不及 AC', String(def.flatFootedAc ?? 10)],
      ['触及', formatSpeedText(cbt.reachFeet ?? 5, unit)],
    ];
    const resistEntries = parseResistanceEntries(def.resistances ?? rawDef.resistances, ui.resistanceOptions);
    const extras = [
      def.dr ? `DR ${def.dr}` : '',
      def.sr ? `SR ${def.sr}` : '',
      ...resistEntries.map(r => `${r.label}抗力 ${r.value}`),
    ].filter(Boolean);
    combatMetricsHtml = `<div class="sheet-metric-grid">${metrics.map(([lbl, val, roll]) => roll
      ? `<button type="button" class="sheet-metric-cell interactive" data-sheet-roll="${encodeEntityData(roll)}"><small>${escapeEntityHtml(lbl)}</small><strong>${escapeEntityHtml(val)}</strong></button>`
      : `<div class="sheet-metric-cell"><small>${escapeEntityHtml(lbl)}</small><strong>${escapeEntityHtml(val)}</strong></div>`).join('')}</div>
      ${extras.length ? `<div class="sheet-defense-extras">${extras.map(x => `<span class="sheet-meta-pill">${escapeEntityHtml(x)}</span>`).join('')}</div>` : ''}`;
  } else {
    combatMetricsHtml = `<div class="sheet-metric-grid">
      <div class="sheet-metric-cell"><small>防御</small><strong>${escapeEntityHtml(String(cbt.defense ?? def.dodge ?? 0))}</strong></div>
      <div class="sheet-metric-cell"><small>先攻</small><strong>${escapeEntityHtml(String(cbt.initiative ?? 0))}</strong></div>
      <div class="sheet-metric-cell"><small>移动速度</small><strong>${escapeEntityHtml(formatSpeedText(cbt.speedFeet ?? cbt.speed ?? 30, unit))}</strong></div>
    </div>`;
  }

  const rawResistEntries = parseResistanceEntries(rawDef.resistances, ui.resistanceOptions);
  const resistEditorHtml = ui.showResistances && ui.resistanceOptions.length ? `<div class="span-2" data-sheet-resist-editor style="grid-column: span 3;">
    <span style="display:block;font-size:11px;color:var(--ui-muted);margin-bottom:4px;">能量抗力</span>
    <div class="sheet-resist-pills">${rawResistEntries.length ? rawResistEntries.map(r => `<span class="sheet-resist-pill" data-resist-pill="${r.key}">${escapeEntityHtml(r.label)} ${r.value} <button type="button" data-sheet-resist-remove="${r.key}" aria-label="移除${escapeEntityHtml(r.label)}抗力">×</button></span>`).join('') : '<small class="sheet-muted">暂无能量抗力</small>'}</div>
    <div class="sheet-resist-editor-row">
      <select data-sheet-resist-type aria-label="抗力类型">${ui.resistanceOptions.map(([k, lbl]) => `<option value="${k}">${lbl}</option>`).join('')}</select>
      <input type="number" min="0" max="999" value="5" data-sheet-resist-value aria-label="抗力数值" placeholder="数值">
      <button type="button" class="small-button" data-sheet-resist-add>+ 添加</button>
    </div>
  </div>` : '';

  const editFullGridHtml = editable && ui.showFullEditGrid ? `<div class="sheet-full-edit-grid" data-sheet-edit-only>
    <h4>核心资料与战斗数值编辑</h4>
    <div class="sheet-form-grid">
      <label>种族<input type="text" value="${escapeEntityHtml(identity.race || '')}" data-sheet-edit-field="identity.race"></label>
      <label>生物类型<input type="text" value="${escapeEntityHtml(identity.creatureType || '')}" placeholder="如类人生物、不死生物" data-sheet-edit-field="identity.creatureType"></label>
      <label>能量亲和<select data-sheet-edit-field="identity.negativeAffinity"><option value="false">按类型和种族</option><option value="true"${identity.negativeAffinity === true ? ' selected' : ''}>负能量亲和</option></select></label>
      <label>亚种<input type="text" value="${escapeEntityHtml(identity.subtypes || '')}" placeholder="如邪恶、火系" data-sheet-edit-field="identity.subtypes"></label>
      <label>主职业显示<input type="text" value="${escapeEntityHtml(identity.className || '')}" data-sheet-edit-field="identity.className"></label>
      <label>等级<input type="number" min="1" max="40" value="${Number(identity.level) || 1}" data-sheet-edit-field="identity.level"></label>
      <label>挑战等级 CR<input type="text" value="${escapeEntityHtml(identity.cr ?? '')}" data-sheet-edit-field="identity.cr"></label>
      <label>体型<select data-sheet-edit-field="identity.size">${SIZE_OPTIONS.map(([v, l]) => `<option value="${v}" ${(identity.size || 'medium') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>阵营<input type="text" value="${escapeEntityHtml(identity.alignment || '')}" data-sheet-edit-field="identity.alignment"></label>
      <label>最大生命 HP<input type="number" min="1" max="9999" value="${Number(rawHealth.max) || 10}" data-sheet-edit-field="health.max"></label>
      <label>基础攻击 BAB<input type="number" min="0" max="50" value="${Number(rawCbt.bab) || 0}" data-sheet-edit-field="combat.bab"></label>
      <label>速度 (ft)<input type="number" min="0" max="500" step="5" value="${Number(rawCbt.speedFeet) || 30}" data-sheet-edit-field="combat.speedFeet"></label>
      <label>触及 (ft)<input type="number" min="0" max="100" step="5" value="${Number(rawCbt.reachFeet) || 5}" data-sheet-edit-field="combat.reachFeet"></label>
      <label>先攻杂项<input type="number" min="-30" max="50" value="${Number(rawCbt.miscInitiative) || 0}" data-sheet-edit-field="combat.miscInitiative"></label>
      <label>攻击杂项<input type="number" min="-30" max="50" value="${Number(rawCbt.miscAttack) || 0}" data-sheet-edit-field="combat.miscAttack"></label>
      <label>护甲 AC<input type="number" min="0" max="50" value="${Number(rawDef.armorBonus) || 0}" data-sheet-edit-field="defense.armorBonus"></label>
      <label>盾牌 AC<input type="number" min="0" max="50" value="${Number(rawDef.shieldBonus) || 0}" data-sheet-edit-field="defense.shieldBonus"></label>
      <label>天生 AC<input type="number" min="0" max="50" value="${Number(rawDef.naturalArmorBonus) || 0}" data-sheet-edit-field="defense.naturalArmorBonus"></label>
      <label>偏斜 AC<input type="number" min="0" max="50" value="${Number(rawDef.deflectionBonus) || 0}" data-sheet-edit-field="defense.deflectionBonus"></label>
      <label>闪避 AC<input type="number" min="0" max="50" value="${Number(rawDef.dodgeBonus) || 0}" data-sheet-edit-field="defense.dodgeBonus"></label>
      <label>其他 AC<input type="number" min="-30" max="50" value="${Number(rawDef.miscAcBonus) || 0}" data-sheet-edit-field="defense.miscAcBonus"></label>
      <label>伤害减免 DR<input type="text" value="${escapeEntityHtml(rawDef.dr || '')}" data-sheet-edit-field="defense.dr" placeholder="如 5/寒铁"></label>
      <label>法术抗力 SR<input type="number" min="0" max="99" value="${Number(rawDef.sr) || 0}" data-sheet-edit-field="defense.sr"></label>
      ${resistEditorHtml}
      <label class="span-2">背景与备注<textarea rows="2" data-sheet-edit-field="identity.background">${escapeEntityHtml(identity.background || identity.notes || '')}</textarea></label>
    </div>
  </div>` : '';

  // Active status strip card
  const statusCardHtml = `<section class="sheet-panel-card">
    <div class="sheet-card-head">
      <h3>当前活跃状态</h3>
      <button type="button" class="small-button" data-sheet-tab="status">管理</button>
    </div>
    <div class="sheet-overview-statuses">${renderStatusStrip(statuses, { limit: 12, emptyText: '当前没有激活中的状态或 Buff' })}</div>
  </section>`;

  // Resources progress bars (including custom HUD resources)
  const resources = Array.isArray(derived?.resources) ? derived.resources : [];
  const customList = Array.isArray(actor?.system?.runtime?.customResources)
    ? actor.system.runtime.customResources
    : [];
  const customById = new Map(customList.map(r => [String(r.id), r]));
  const canEditCustomRes = editable || runtimeInteractive;
  const resourcesHtml = (resources.length || canEditCustomRes) ? `<section class="sheet-panel-card" data-sheet-resources-panel>
    <div class="sheet-card-head">
      <h3>职业与自定义资源</h3>
      ${canEditCustomRes ? `<button type="button" class="small-button" data-sheet-action="toggle-custom-res-form">＋ 添加自定义资源 / 计数器</button>` : ''}
    </div>
    ${canEditCustomRes ? `<div class="sheet-custom-res-form" data-custom-res-form hidden style="display:none;gap:6px;flex-wrap:wrap;padding:8px;margin-bottom:8px;border:1px solid rgba(148,163,184,0.28);border-radius:8px;background:rgba(15,23,42,0.25);">
      <input type="text" data-custom-res-name placeholder="名称（如：气 / 螺旋力 / SAN）" style="flex:1 1 130px;min-width:110px;">
      <input type="number" data-custom-res-max min="0" value="10" placeholder="上限" title="上限" style="width:68px;">
      <input type="color" data-custom-res-color value="#38bdf8" title="资源条颜色" style="width:36px;height:28px;padding:1px;">
      <select data-custom-res-effect title="动态效果" style="width:88px;">
        <option value="liquid">流动液面</option>
        <option value="energy">充能脉动</option>
        <option value="flame">烈焰燃烧</option>
        <option value="calm">平静静态</option>
      </select>
      <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;"><input type="checkbox" data-custom-res-hud checked>在 HUD 显示</label>
      <button type="button" class="small-button primary" data-sheet-action="add-custom-res">保存</button>
    </div>` : ''}
    <div class="sheet-resource-bars">${resources.map(res => {
      const cur = Number(res.current ?? 0);
      const max = Math.max(1, Number(res.max ?? 1));
      const pct = Math.max(0, Math.min(100, Math.round((cur / max) * 100)));
      const meta = customById.get(String(res.id));
      const barColor = meta?.color || '';
      const isCustom = Boolean(res.custom || meta);
      return `<div class="sheet-resource-row" data-resource-id="${escapeEntityHtml(res.id)}">
        <div class="sheet-resource-top">
          <strong>${escapeEntityHtml(res.label || res.name || res.id)}</strong>
          <span>${cur} / ${max}</span>
          ${runtimeInteractive ? `<span class="sheet-resource-btns">
            <button type="button" class="small-button" data-actor-operation="${encodeEntityData({ type: isCustom ? 'resource.customDelta' : 'resource.adjust', resourceId: res.id, delta: -1, amount: -1 })}">−</button>
            <button type="button" class="small-button" data-actor-operation="${encodeEntityData({ type: isCustom ? 'resource.customDelta' : 'resource.adjust', resourceId: res.id, delta: 1, amount: 1 })}">+</button>
            ${isCustom ? `<button type="button" class="small-button danger" title="删除自定义资源" data-sheet-action="remove-custom-res" data-resource-id="${escapeEntityHtml(res.id)}">×</button>` : ''}
          </span>` : ''}
        </div>
        <div class="sheet-progress-track"><span style="width:${pct}%${barColor ? `;background:${escapeEntityHtml(barColor)}` : ''}"></span></div>
      </div>`;
    }).join('') || '<div class="entity-help">暂无自定义资源，可点击上方按钮添加气、螺旋力、SAN 值、弹药计数或狂暴轮数。</div>'}</div>
  </section>` : '';

  // Compact inline Vision & Senses row
  const det = derived?.detection || {};
  let sensesHtml = '';
  if (ui.showSensesRow) {
    const rawSenses = actor?.system?.senses || det.senses || {};
    const normalFt = Math.max(0, Math.trunc(Number(rawSenses.normalVisionFeet ?? det.senses?.normalVisionFeet ?? 120) || 0));
    const lowLight = Boolean(rawSenses.lowLightVision ?? det.senses?.lowLightVision);
    const darkFt = Math.max(0, Math.trunc(Number(rawSenses.darkvisionFeet ?? det.senses?.darkvisionFeet ?? 0) || 0));
    const blindsenseFt = Math.max(0, Math.trunc(Number(rawSenses.blindsenseFeet ?? det.senses?.blindsenseFeet ?? 0) || 0));
    const blindsightFt = Math.max(0, Math.trunc(Number(rawSenses.blindsightFeet ?? det.senses?.blindsightFeet ?? 0) || 0));
    const tremorFt = Math.max(0, Math.trunc(Number(rawSenses.tremorsenseFeet ?? det.senses?.tremorsenseFeet ?? 0) || 0));
    const canEditSenses = editable || runtimeInteractive;
    const senseDefs = [
      { key: 'normalVisionFeet', label: '普通视觉', active: normalFt > 0, value: normalFt, defaultVal: 120, hasRange: true },
      { key: 'lowLightVision', label: '微光视觉', active: lowLight, value: lowLight, defaultVal: true, hasRange: false },
      { key: 'darkvisionFeet', label: '黑暗视觉', active: darkFt > 0, value: darkFt, defaultVal: 60, hasRange: true },
      { key: 'blindsenseFeet', label: '盲感', active: blindsenseFt > 0, value: blindsenseFt, defaultVal: 30, hasRange: true },
      { key: 'blindsightFeet', label: '盲视', active: blindsightFt > 0, value: blindsightFt, defaultVal: 30, hasRange: true },
      { key: 'tremorsenseFeet', label: '震颤感知', active: tremorFt > 0, value: tremorFt, defaultVal: 30, hasRange: true },
    ];
    sensesHtml = `<section class="sheet-panel-card" data-sheet-vision-row>
      <div class="sheet-card-head"><h3>视觉与感官</h3><small>${canEditSenses ? '勾选即切换特殊感官并同步地图视野' : '当前角色感官'}</small></div>
      <div class="sheet-vision-row">${senseDefs.map(s => canEditSenses
        ? `<label class="sheet-vision-chip${s.active ? ' active' : ''}" data-vision-field="${s.key}">
            <input type="checkbox" data-sheet-sense-toggle="${s.key}" data-default-val="${s.defaultVal}" ${s.active ? 'checked' : ''}>
            <span>${s.label}</span>
            ${s.hasRange && s.active ? `<input type="number" class="sheet-vision-range" min="0" max="1000" step="5" value="${s.value}" data-sheet-sense-range="${s.key}" aria-label="${s.label}视距"><span>ft</span>` : ''}
          </label>`
        : (s.active ? `<span class="sheet-meta-pill">${s.label}${s.hasRange ? ` ${formatSpeedText(s.value, unit)}` : ''}</span>` : '')).join('')}</div>
    </section>`;
  } else {
    const sensePills = [];
    if (det.summary) sensePills.push(det.summary);
    if (Array.isArray(det.senses)) det.senses.forEach(s => sensePills.push(typeof s === 'string' ? s : `${s.label || s.name || ''} ${s.range || ''}`.trim()));
    sensesHtml = sensePills.length
      ? `<section class="sheet-panel-card" data-sheet-vision-row><div class="sheet-card-head"><h3>视觉与感官</h3></div><div class="sheet-hero-pills">${sensePills.map(p => `<span class="sheet-meta-pill">${escapeEntityHtml(p)}</span>`).join('')}</div></section>`
      : '';
  }

  return `<div class="sheet-overview-root" data-sheet-modern-overview>
    <div class="sheet-overview-grid">
      <div class="sheet-overview-col">
        ${radarHtml}
        ${abilityCardsHtml}
      </div>
      <div class="sheet-overview-col">
        ${dispositionCardHtml}
        ${savesHtml}
        <section class="sheet-panel-card">
          <div class="sheet-card-head"><h3>核心战斗与防御</h3></div>
          ${combatMetricsHtml}
          ${editFullGridHtml}
        </section>
        ${statusCardHtml}
        ${resourcesHtml}
      </div>
    </div>
    ${sensesHtml}
  </div>`;
}

export function renderModernChecksTab({
  actor,
  derived = {},
  rulesetId = '',
  editable = false,
  searchQuery = '',
} = {}) {
  const ui = resolveSheetUiConfig({ rulesetId, actor, derived });
  const isD20 = ui.defaultRollMode === 'd20';
  const query = String(searchQuery || '').trim().toLowerCase();
  const skills = Array.isArray(derived?.checks?.skills) ? derived.checks.skills : [];
  const filtered = query
    ? skills.filter(sk => String(sk.label || sk.name || sk.id || '').toLowerCase().includes(query))
    : skills;

  const presetSelect = editable && ui.skillPresets.length
    ? `<select data-sheet-skill-preset>
        <option value="">${escapeEntityHtml(ui.skillPresetLabel)}</option>
        ${ui.skillPresets.map(p => `<option value="${escapeEntityHtml(p.id)}">${escapeEntityHtml(p.name)}（${String(p.ability || '').toUpperCase()}）</option>`).join('')}
      </select>
      <button type="button" class="small-button primary" data-sheet-skill-add>+ 新增技能</button>`
    : '';

  const rowsHtml = filtered.length ? filtered.map(sk => {
    const skillId = String(sk.id || sk.key || sk.name || '');
    const label = sk.label || sk.name || skillId;
    const ability = String(sk.ability || '').toUpperCase();
    const total = Number(sk.total ?? sk.bonus ?? 0);
    const ranks = Number(sk.ranks ?? 0);
    const misc = Number(sk.misc ?? 0);
    const classSkill = Boolean(sk.classSkill);
    const baseClassSkill = sk.baseClassSkill ?? classSkill;
    const byFeature = sk.classSkillSources?.join('、');
    const rules = sk.calculation?.sources?.filter(s => s.applied && s.value)
      .map(s => s.label + ' ' + signed(s.value)).join(' · ');
    const rollSpec = sk.roll || (isD20
      ? { expression: total === 0 ? '1d20' : `1d20${signed(total)}`, label: `${label}检定`, kind: 'skill', skillId }
      : { expression: `${Math.max(1, total)}d10>=8`, label: `${label}检定`, kind: 'skill', skillId });
    const breakdown = isD20
      ? `属性 ${signed(sk.abilityMod ?? 0)} · 等级 ${ranks}${classSkill && ranks > 0 ? ' · 本职 +3' : ''}${misc ? ` · 杂项 ${signed(misc)}` : ''}${byFeature ? ' · 本职来源 ' + byFeature : ''}${rules ? ' · ' + rules : ''}`
      : (sk.breakdown || `总池 ${total}`);

    return `<div class="sheet-skill-row" data-skill-id="${escapeEntityHtml(skillId)}">
      <div class="sheet-skill-main">
        <span class="sheet-skill-star${classSkill ? ' active' : ''}" title="${classSkill ? '本职技能' : '非本职'}">${classSkill ? '★' : '☆'}</span>
        <div class="sheet-skill-copy">
          <strong>${escapeEntityHtml(label)} ${ability ? `<small class="sheet-ability-pill">${escapeEntityHtml(ability)}</small>` : ''}</strong>
          <small class="sheet-muted">${escapeEntityHtml(breakdown)}</small>
          ${isD20 && sk.uses?.length ? `<div class="button-row">${sk.uses.map(use=>{
            const roll = { expression:'1d20' + (use.total?signed(use.total):''), label:label+' · '+use.label, kind:'skill', skillId };
            const detail = use.calculation.sources.filter(s=>s.applied && s.value).map(s=>s.label+' '+signed(s.value)).join(' · ');
            return `<button type="button" class="small-button" title="${escapeEntityHtml(detail)}" data-sheet-roll="${encodeEntityData(roll)}">${escapeEntityHtml(use.label)} ${signed(use.total)}</button>`;
          }).join('')}</div>` : ''}
        </div>
      </div>
      ${editable && isD20 ? `<div class="sheet-skill-edit" data-sheet-edit-only>
        <label title="本职技能"><input type="checkbox" data-sheet-skill-field="classSkill" data-skill-id="${escapeEntityHtml(skillId)}" ${baseClassSkill ? 'checked' : ''}>基础本职</label>
        <label>等级<input type="number" min="0" max="40" value="${ranks}" data-sheet-skill-field="ranks" data-skill-id="${escapeEntityHtml(skillId)}"></label>
        <label>杂项<input type="number" min="-30" max="50" value="${misc}" data-sheet-skill-field="misc" data-skill-id="${escapeEntityHtml(skillId)}"></label>
        <button type="button" class="small-button danger" data-sheet-skill-delete="${escapeEntityHtml(skillId)}" title="删除技能" ${sk.granted ? 'hidden disabled' : ''}>删除</button>
      </div>` : ''}
      <button type="button" class="small-button sheet-skill-roll-btn" data-sheet-roll="${encodeEntityData(rollSpec)}" title="点击掷 ${escapeEntityHtml(label)}">${isD20 ? signed(total) : `${total}d10`}</button>
    </div>`;
  }).join('') : '<div class="entity-empty">没有匹配的技能条目。</div>';

  return `<div class="sheet-checks-root" data-sheet-modern-checks>
    <div class="sheet-toolbar">
      <input type="search" class="sheet-search-input" data-sheet-skill-search value="${escapeEntityHtml(searchQuery)}" placeholder="搜索技能名称…">
      ${presetSelect}
    </div>
    <div class="sheet-skill-list">${rowsHtml}</div>
  </div>`;
}

export function renderSpellSlotsStrip({
  actor,
  canManage = false,
  derived = {},
  rulesetId = '',
  editable = false,
  runtimeInteractive = false,
} = {}) {
  const ui = resolveSheetUiConfig({ rulesetId, actor, derived });
  if (!ui.showSpellSlots) return '';
  const sc = derived?.spellcasting || {};
  if (sc.migrationRequired || sc.sources?.length) return renderCastingList(actor, sc, { editable, runtimeInteractive, canManage });
  const rawSc = actor?.system?.spellcasting || {};
  const slots = Array.isArray(sc.spellSlots) ? sc.spellSlots : [];
  const visibleSlots = editable ? Array.from({ length: 10 }, (_, lvl) => {
    const found = slots.find(s => Number(s.level) === lvl);
    return found || { level: lvl, current: 0, max: 0 };
  }) : slots.filter(s => Number(s.max) > 0 || Number(s.current) > 0);

  if (!editable && !visibleSlots.length && !Number(sc.casterLevel)) return '';

  return `<section class="sheet-panel-card sheet-spellslots-card" data-sheet-spellslots>
    <div class="sheet-card-head">
      <h3>法术位 (0–9 环)</h3>
      <div class="sheet-spell-meta">
        <span>施法者等级 CL <strong>${Number(sc.casterLevel) || 0}</strong></span>
        ${sc.ability ? `<span>施法属性 <strong>${escapeEntityHtml(String(sc.ability).toUpperCase())}</strong></span>` : ''}
        ${editable ? `<label class="sheet-inline-mini">CL<input type="number" min="0" max="40" value="${Number(rawSc.casterLevel) || 0}" data-sheet-edit-field="spellcasting.casterLevel"></label>
        <label class="sheet-inline-mini">属性<select data-sheet-edit-field="spellcasting.ability">${['int', 'wis', 'cha'].map(ab => `<option value="${ab}" ${(rawSc.ability || 'int') === ab ? 'selected' : ''}>${ab.toUpperCase()}</option>`).join('')}</select></label>` : ''}
      </div>
    </div>
    <div class="sheet-spellslot-grid">${visibleSlots.length ? visibleSlots.map(slot => {
      const lvl = Number(slot.level);
      const cur = Number(slot.current) || 0;
      const max = Number(slot.max) || 0;
      return `<div class="sheet-spellslot-pill${cur === 0 && max > 0 ? ' spent' : ''}" data-spell-level="${lvl}">
        <span class="sheet-spellslot-lvl">${lvl === 0 ? '0 环' : `${lvl} 环`}</span>
        <strong class="sheet-spellslot-count">${cur} / ${max}</strong>
        ${editable ? `<input type="number" min="0" max="20" value="${max}" class="sheet-spellslot-max-input" data-sheet-spellslot-max="${lvl}" title="编辑 ${lvl} 环最大法术位">` : (runtimeInteractive ? `<span class="sheet-spellslot-btns">
          <button type="button" class="small-button" data-actor-operation="${encodeEntityData({ type: 'spellSlot.step', level: lvl, amount: -1 })}" ${cur <= 0 ? 'disabled' : ''}>−</button>
          <button type="button" class="small-button" data-actor-operation="${encodeEntityData({ type: 'spellSlot.step', level: lvl, amount: 1 })}" ${cur >= max ? 'disabled' : ''}>+</button>
        </span>` : '')}
      </div>`;
    }).join('') : '<small class="sheet-muted">暂无已配置法术位（切至编辑模式可配置 0–9 环上限）。</small>'}</div>
  </section>`;
}

export function renderModernInventoryTab({
  actor,
  derived = {},
  rulesetId = '',
  editable = false,
  runtimeInteractive = false,
  categoryFilter = 'all',
  searchQuery = '',
  unit = 'ft',
  editingItem = null,
} = {}) {
  const ui = resolveSheetUiConfig({ rulesetId, actor, derived });
  const enc = derived?.encumbrance || { totalWeight: 0, lightMax: 33, mediumMax: 66, heavyMax: 100, loadLevel: 'light' };
  const loadMeta = LOAD_META[enc.loadLevel] || LOAD_META.light;
  const heavyMax = Math.max(1, Number(enc.heavyMax) || 100);
  const fillPct = Math.max(0, Math.min(100, Math.round((Number(enc.totalWeight || 0) / heavyMax) * 100)));
  const wFactor = unit === 'm' ? 0.4536 : 1;
  const wUnit = unit === 'm' ? 'kg' : 'lb';
  const fmtW = v => `${Math.round((Number(v) || 0) * wFactor * 10) / 10}`;

  const currency = derived?.currency || actor?.system?.currency || { pp: 0, gp: 0, sp: 0, cp: 0 };
  const currencyHtml = ui.showCurrency
    ? `<div class="sheet-currency-bar">${[['pp', '铂币 PP'], ['gp', '金币 GP'], ['sp', '银币 SP'], ['cp', '铜币 CP']].map(([k, lbl]) => `<label class="sheet-currency-cell"><span>${lbl}</span>${editable
      ? `<input type="number" min="0" value="${Number(currency[k]) || 0}" data-sheet-edit-field="currency.${k}">`
      : `<strong>${Number(currency[k]) || 0}</strong>`}</label>`).join('')}</div>`
    : `<div class="sheet-currency-bar"><span class="sheet-currency-cell"><span>奖励点</span><strong>${Number(actor?.system?.currency?.points ?? 0)}</strong></span><span class="sheet-currency-cell"><span>支线剧情</span><strong>${escapeEntityHtml(String(actor?.system?.currency?.branches || '无'))}</strong></span></div>`;

  const items = Array.isArray(derived?.inventory) ? derived.inventory : (Array.isArray(actor?.system?.inventory) ? actor.system.inventory : []);
  const q = String(searchQuery || '').trim().toLowerCase();
  const filtered = items.filter(item => {
    if (categoryFilter !== 'all' && String(item.category || 'gear') !== categoryFilter) return false;
    if (q && !`${item.name || ''} ${item.description || ''}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const editingCat = editingItem?.category || 'gear';
  const editingWeapon = editingItem?.weapon && typeof editingItem.weapon === 'object' ? editingItem.weapon : {};
  const ammoItems = items.filter(it => String(it.category) === 'ammo');
  const editingIsWeapon = editingCat === 'weapon';
  const editingIsAmmo = editingCat === 'ammo';
  const valueFieldName = ui.showCurrency ? 'valueGp' : 'valuePoints';
  const valueFieldLabel = ui.showCurrency ? (editingIsAmmo ? '单发价值 (GP)' : '价值 (GP)') : (editingIsAmmo ? '单发价值 (奖励点)' : '价值 (奖励点)');
  const editingValue = ui.showCurrency ? Number(editingItem?.valueGp ?? 0) : Number(editingItem?.valuePoints ?? editingItem?.valueGp ?? 0);
  const editingUsable = editingItem ? (typeof editingItem.usable === 'boolean' ? editingItem.usable : editingCat === 'consumable') : false;
  const editingChargesMax = editingItem?.charges && Number(editingItem.charges.max) > 0 ? Number(editingItem.charges.max) : '';
  const editingChargesCur = editingItem?.charges && Number(editingItem.charges.max) > 0 ? Number(editingItem.charges.current ?? editingItem.charges.max) : '';
  const itemEditorHtml = editingItem ? `<form class="sheet-inline-editor" data-sheet-item-form data-item-id="${escapeEntityHtml(editingItem.id || '')}">
    <div class="sheet-card-head">
      <h4>${editingItem.id ? '编辑物品' : '添加物品'}</h4>
      ${ui.itemPresets.length ? `<select data-sheet-item-preset>
        <option value="">从常用物品预设填充…</option>
        ${ui.itemPresets.map(p => `<option value="${escapeEntityHtml(p.id)}">${escapeEntityHtml(p.name)}</option>`).join('')}
      </select>` : ''}
    </div>
    <div class="sheet-form-grid">
      <label>物品名称<input type="text" name="name" required value="${escapeEntityHtml(editingItem.name || '')}"></label>
      <label>分类<select name="category" data-sheet-item-category>${ITEM_CATEGORIES.slice(1).map(([v, l]) => `<option value="${v}" ${editingCat === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>数量<input type="number" name="quantity" min="0" value="${Number(editingItem.quantity ?? 1)}"></label>
      <label><span data-sheet-item-weight-label>${editingIsAmmo ? '单发重量 (lb)' : '单重 (lb)'}</span><input type="number" name="weight" min="0" step="0.01" value="${Number(editingItem.weight ?? 0)}"></label>
      <label><span data-sheet-item-value-label>${valueFieldLabel}</span><input type="number" name="${valueFieldName}" min="0" step="0.01" value="${editingValue}"></label>
      <label class="sheet-check-inline"><input type="checkbox" name="equipped" ${editingItem.equipped ? 'checked' : ''}>已装备（启用被动修正）</label>
      <label class="sheet-check-inline" data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}><input type="checkbox" name="isPrimary" ${editingItem.isPrimary ? 'checked' : ''}>设为主武器（绑定战斗栏 1 号位）</label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>伤害骰<input type="text" name="weaponDamageFormula" value="${escapeEntityHtml(editingWeapon.damageFormula || '')}" placeholder="如 1d8+@abilities.str.mod"></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>伤害类型<input type="text" name="weaponDamageType" value="${escapeEntityHtml(editingWeapon.damageType || '')}" placeholder="挥砍 / 穿刺 / 钝击"></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>攻击类型<select name="weaponAttackType">${[['melee', '近战'], ['ranged', '远程'], ['touch', '接触'], ['ranged_touch', '远程接触']].map(([v, l]) => `<option value="${v}" ${(editingWeapon.attackType || 'melee') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>射程 (m)<input type="number" name="weaponRangeMeters" min="0" step="0.5" value="${editingWeapon.rangeMeters ?? 1.5}"></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>重击威胁<input type="number" name="weaponCritThreatMin" min="2" max="20" step="1" value="${editingWeapon.critThreatMin ?? 20}"></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>重击倍率<input type="number" name="weaponCritMultiplier" min="1" max="6" step="1" value="${editingWeapon.critMultiplier ?? 2}"></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>绑定弹药条目<select name="weaponAmmoItemId"><option value="">无 / 按名称匹配</option>${ammoItems.map(a => `<option value="${escapeEntityHtml(a.id)}" ${editingWeapon.ammoItemId === a.id ? 'selected' : ''}>${escapeEntityHtml(a.name)}（余 ${Number(a.quantity) || 0}）</option>`).join('')}</select></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>弹药名称匹配<input type="text" name="weaponAmmoName" value="${escapeEntityHtml(editingWeapon.ammoName || '')}" placeholder="如 箭矢 / 9mm 子弹"></label>
      <label data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}>每次消耗数量<input type="number" name="weaponAmmoPerShot" min="1" step="1" value="${editingWeapon.ammoPerShot ?? 1}"></label>
      <label class="sheet-check-inline"><input type="checkbox" name="unlimited" ${editingItem.unlimited ? 'checked' : ''}>免消耗（数量、充能及武器弹药）</label>
      <label class="sheet-check-inline" data-sheet-item-weapon-extra ${editingIsWeapon ? '' : 'hidden'}><input type="checkbox" name="weaponInfiniteAmmo" ${editingWeapon.infiniteAmmo ? 'checked' : ''}>单武器无限弹药</label>
      <label class="sheet-check-inline"><input type="checkbox" name="usable" data-sheet-item-usable-toggle ${editingUsable ? 'checked' : ''}>可使用物品（显示“使用”按钮）</label>
      <label data-sheet-item-usable-extra ${editingUsable ? '' : 'hidden'}>最大充能/次数<input type="number" name="chargesMax" min="0" max="9999" value="${editingChargesMax}" placeholder="留空按数量消耗"></label>
      <label data-sheet-item-usable-extra ${editingUsable ? '' : 'hidden'}>当前剩余充能<input type="number" name="chargesCurrent" min="0" max="9999" value="${editingChargesCur}" placeholder="默认等于上限"></label>
      <label class="span-2" data-sheet-item-usable-extra ${editingUsable ? '' : 'hidden'}>使用效果说明<input type="text" name="useEffect" value="${escapeEntityHtml(editingItem.useEffect || '')}" placeholder="如 回复 1d8+1 HP"></label>
      <label class="sheet-check-inline"><input type="checkbox" name="lightEnabled" data-sheet-item-light-toggle ${editingItem?.lighting || editingItem?.lightSource ? 'checked' : ''}>照明装备（显示“点燃/熄灭”按钮）</label>
      <label data-sheet-item-light-extra ${editingItem?.lighting || editingItem?.lightSource ? '' : 'hidden'}>明亮格数<input type="number" name="lightBrightCells" min="0" step="0.5" value="${Number((editingItem?.lighting || editingItem?.lightSource)?.brightCells ?? 4)}"></label>
      <label data-sheet-item-light-extra ${editingItem?.lighting || editingItem?.lightSource ? '' : 'hidden'}>昏暗总格数<input type="number" name="lightDimCells" min="0.5" step="0.5" value="${Number((editingItem?.lighting || editingItem?.lightSource)?.dimCells ?? 8)}"></label>
      <label data-sheet-item-light-extra ${editingItem?.lighting || editingItem?.lightSource ? '' : 'hidden'}>光色<input type="color" name="lightColor" value="${escapeEntityHtml(String((editingItem?.lighting || editingItem?.lightSource)?.color || '#ffcf7a'))}"></label>
      <label class="span-2">描述<textarea name="description" rows="2">${escapeEntityHtml(editingItem.description || '')}</textarea></label>
      <div class="span-2" style="display:flex;align-items:center;gap:8px;">
        <input type="hidden" name="icon" value="${escapeEntityHtml(editingItem.icon || '')}" data-sheet-icon-input>
        <input type="hidden" name="iconTone" value="${escapeEntityHtml(editingItem.iconTone || '')}" data-sheet-icon-tone-input>
        <span data-sheet-icon-preview>${renderIconBadge({ ...editingItem, category: editingCat || 'item' }, { size: 32 })}</span>
        <button type="button" class="small-button" data-sheet-pick-icon="item">选择图标与色板</button>
      </div>
    </div>
    ${renderModifierRowsEditor(editingItem.modifiers, ui)}
    <div class="sheet-inline-editor-actions">
      <button type="button" class="small-button" data-sheet-item-cancel>取消</button>
      <button type="submit" class="small-button primary">保存物品</button>
    </div>
  </form>` : '';

  const listHtml = filtered.length ? `<div class="sheet-item-list">${filtered.map(item => {
    const qty = Math.max(0, Number(item.quantity ?? 1));
    const totalW = fmtW((Number(item.weight) || 0) * qty);
    const canToggle = editable || runtimeInteractive;
    const isUsable = typeof item.usable === 'boolean' ? item.usable : item.category === 'consumable';
    const hasCharges = Boolean(item.charges && Number(item.charges.max) > 0);
    const chargesCur = hasCharges ? Math.max(0, Number(item.charges.current ?? 0)) : 0;
    const chargesMax = hasCharges ? Math.max(1, Number(item.charges.max)) : 0;
    const depleted = !item.unlimited && (hasCharges ? chargesCur <= 0 : qty <= 0);
    const light = item.lighting || item.lightSource;
    return `<article class="sheet-item-card${item.equipped ? ' equipped' : ''}" data-item-id="${escapeEntityHtml(item.id)}">
      <div class="sheet-item-main">
        <div class="sheet-item-title-row">
          ${renderIconBadge({ ...item, category: item.category || 'item' }, { size: 28 })}
          <span class="sheet-cat-badge cat-${escapeEntityHtml(item.category || 'gear')}">${escapeEntityHtml(ITEM_CATEGORY_LABEL[item.category] || '普通')}</span>
          <strong>${escapeEntityHtml(item.name || '未命名物品')}</strong>${item.unlimited ? ' · 免消耗' : ''}
          ${item.equipped ? '<span class="sheet-equipped-pill">已装备</span>' : ''}
          ${item.category === 'weapon' && item.isPrimary ? '<span class="sheet-equipped-pill">主武器</span>' : ''}
          ${hasCharges ? `<span class="sheet-charges-pill${chargesCur <= 0 ? ' empty' : ''}" data-item-charges="${escapeEntityHtml(item.id)}">充能 ${chargesCur} / ${chargesMax}</span>` : ''}
        </div>
        ${item.category === 'weapon' && item.weapon ? `<p class="sheet-item-desc">武器：${escapeEntityHtml(item.weapon.damageFormula || '1d4')} ${escapeEntityHtml(item.weapon.damageType || '')}${item.weapon.infiniteAmmo ? ' · 无限弹药' : (item.weapon.ammoName || item.weapon.ammoItemId ? ` · 弹药 ${escapeEntityHtml(item.weapon.ammoName || item.weapon.ammoItemId)} ×${Number(item.weapon.ammoPerShot) || 1}` : '')}</p>` : ''}
        ${item.useEffect ? `<p class="sheet-item-desc">使用效果：${escapeEntityHtml(item.useEffect)}</p>` : ''}
        ${item.description ? `<p class="sheet-item-desc">${escapeEntityHtml(item.description)}</p>` : ''}
        ${renderModifierBadges(item.modifiers, ui)}
        <div class="sheet-item-meta">
          <span>重量 ${totalW} ${wUnit}${item.category === 'ammo' ? `（单发 ${fmtW(item.weight)} ${wUnit}）` : ''}</span>
          ${ui.showCurrency && Number(item.valueGp) ? `<span>价值 ${Number(item.valueGp)} GP</span>` : ''}
          ${!ui.showCurrency && Number(item.valuePoints) ? `<span>价值 ${Number(item.valuePoints)} 奖励点</span>` : ''}
        </div>
      </div>
      <div class="sheet-item-actions">
        <span class="sheet-qty-stepper">
          <button type="button" class="small-button" data-sheet-item-qty="${escapeEntityHtml(item.id)}" data-delta="-1" ${!canToggle || qty <= 0 ? 'disabled' : ''}>−</button>
          <b>×${qty}</b>
          <button type="button" class="small-button" data-sheet-item-qty="${escapeEntityHtml(item.id)}" data-delta="1" ${!canToggle ? 'disabled' : ''}>+</button>
        </span>
        ${item.category !== 'consumable' ? `<button type="button" class="small-button${item.equipped ? ' active' : ''}" data-sheet-item-equip="${escapeEntityHtml(item.id)}" ${!canToggle ? 'disabled' : ''}>${item.equipped ? '卸下' : '装备'}</button>` : ''}
        ${light ? `<button type="button" class="small-button${light.lit ? ' active' : ''}" data-sheet-item-ignite="${escapeEntityHtml(item.id)}" ${!canToggle || (!light.lit && itemLightDepleted(item)) ? 'disabled' : ''}>${light.lit ? '熄灭' : '点燃'}</button>` : ''}
        ${isUsable ? `<button type="button" class="small-button primary" data-sheet-item-consume="${escapeEntityHtml(item.id)}" ${!canToggle || depleted ? 'disabled' : ''}>${depleted ? '已耗尽' : '使用'}</button>` : ''}
        ${editable ? `<button type="button" class="small-button" data-sheet-item-edit="${escapeEntityHtml(item.id)}">编辑</button>
        <button type="button" class="small-button danger" data-sheet-item-delete="${escapeEntityHtml(item.id)}">删除</button>` : ''}
      </div>
    </article>`;
  }).join('')}</div>` : '<div class="entity-empty">物品栏为空，或当前筛选下没有物品。</div>';

  return `<div class="sheet-inventory-root" data-sheet-modern-inventory>
    <section class="sheet-panel-card sheet-encumbrance-card">
      <div class="sheet-encumbrance-top">
        <strong>负重状态：<span class="sheet-load-badge ${loadMeta.cls}">${loadMeta.label}</span></strong>
        <small>当前 ${fmtW(enc.totalWeight)} ${wUnit} · 轻载 ≤${fmtW(enc.lightMax)} / 中载 ≤${fmtW(enc.mediumMax)} / 重载 ≤${fmtW(enc.heavyMax)} ${wUnit}</small>
      </div>
      <div class="sheet-encumbrance-track"><span class="sheet-encumbrance-fill ${loadMeta.cls}" style="width:${fillPct}%"></span></div>
      ${currencyHtml}
    </section>
    <div class="sheet-toolbar">
      <div class="sheet-filter-pills">${ITEM_CATEGORIES.map(([cat, lbl]) => `<button type="button" class="small-button${categoryFilter === cat ? ' active' : ''}" data-sheet-inv-filter="${cat}">${lbl}</button>`).join('')}</div>
      <input type="search" class="sheet-search-input" data-sheet-inv-search value="${escapeEntityHtml(searchQuery)}" placeholder="搜索物品…">
      ${editable ? '<button type="button" class="small-button primary" data-sheet-item-new>+ 添加物品</button>' : ''}
    </div>
    ${itemEditorHtml}
    ${listHtml}
  </div>`;
}

export function renderModernFeaturesTab({
  actor,
  token = null,
  derived = {},
  rulesetId = '',
  editable = false,
  categoryFilter = 'all',
  editingFeature = null,
  editingClass = null,
} = {}) {
  const ui = resolveSheetUiConfig({ rulesetId, actor, derived });
  const classes = Array.isArray(derived?.classes) ? derived.classes : (Array.isArray(actor?.system?.classes) ? actor.system.classes : []);
  const features = Array.isArray(derived?.features) ? derived.features : (Array.isArray(actor?.system?.features) ? actor.system.features : []);
  const cards = ui.ruleset.actor?.ruleCards;
  const review = cards?.review(actor) || [];
  const reviewCount = review.filter(row => row.notes.length || row.kind === 'manual').length;
  let focusOptions = null;
  const selection = editingFeature && !cards?.requiresWeapon(editingFeature) && cards?.pack?.builtIn?.choice(actor, editingFeature);
  if (cards?.requiresWeapon(editingFeature)) {
    const weapons = new Map([...ui.ruleset.actions.presets, ...(actor.system.actions || [])]
      .filter(action => action.category === 'attack' && action.check?.kind === 'attack' && action.check.defenseStat !== 'cmd')
      .map(action => [action.id, action.name]));
    const unarmed = ui.ruleset.ui?.hud?.defaultUnarmedAction;
    if (unarmed) weapons.set(unarmed.id, unarmed.name);
    for (const item of actor.system.inventory || []) {
      if (item.category === 'weapon') weapons.set(item.actionId || 'weapon:' + item.id, item.name);
    }
    const previous = editingFeature.weaponActionId;
    if (previous && !weapons.has(previous)) weapons.set(previous, '原武器未携带 · ' + previous);
    focusOptions = [...weapons];
  }
  const filteredFeatures = categoryFilter === 'all'
    ? features
    : features.filter(f => String(f.category || 'feat') === categoryFilter);
  const growth = ui.ruleset.progression?.supported && ['pc','npc'].includes(actor?.type);
  const canLevel = growth && (actor.type !== 'npc' || !!token);
  const levelHistory = actor?.system?.progression?.levelHistory || [];
  const featureNames = new Map(features.map(f=>[f.id,f.name]));
  const classHistory = cls=>{
    const rows = levelHistory.filter(h=>h.classId===(cls.classPackId||cls.id)).slice().reverse();
    if (!rows.length) return '';
    return `<details class="sheet-class-history"><summary>成长记录 · ${rows.length} 次</summary>
      ${rows.map(h=>{
        const gained=(h.meta?.addedFeatureIds||[]).map(id=>featureNames.get(id)).filter(Boolean);
        const skills=Object.values(h.skillRanksDelta||{}).reduce((sum,n)=>sum+(Number(n)||0),0);
        return `<div><strong>第 ${Number(h.classLevel)} 级</strong> · 总等级 ${Number(h.totalLevel)} · HP +${Number(h.hpGain)}
          ${skills?' · 技能 +'+skills:''}${gained.length?'<br>'+escapeEntityHtml(gained.join('、')):''}</div>`;
      }).join('')}</details>`;
  };

  const classEditorHtml = editingClass && ui.showClasses ? `<form class="sheet-inline-editor" data-sheet-class-form data-class-id="${escapeEntityHtml(editingClass.id || '')}">
    <h4>${editingClass.id ? '编辑职业' : '添加职业 / 兼职'}</h4>
    <div class="sheet-form-grid">
      <label>职业名称<input type="text" name="name" required value="${escapeEntityHtml(editingClass.name || '')}" placeholder="如 战士 / 法师"></label>
      <label>职业等级<input type="number" name="level" min="1" max="40" value="${Number(editingClass.level ?? 1)}"></label>
      <label>生命骰<input type="text" name="hitDie" value="${escapeEntityHtml(editingClass.hitDie || 'd8')}" placeholder="d10"></label>
      <label>BAB 加值<input type="number" name="babBonus" value="${Number(editingClass.babBonus ?? 0)}"></label>
      <label>强韧加值<input type="number" name="fortBonus" value="${Number(editingClass.fortBonus ?? 0)}"></label>
      <label>反射加值<input type="number" name="refBonus" value="${Number(editingClass.refBonus ?? 0)}"></label>
      <label>意志加值<input type="number" name="willBonus" value="${Number(editingClass.willBonus ?? 0)}"></label>
      <label class="span-2">备注<textarea name="notes" rows="2">${escapeEntityHtml(editingClass.notes || '')}</textarea></label>
    </div>
    ${renderModifierRowsEditor(editingClass.modifiers, ui)}
    <div class="sheet-inline-editor-actions">
      <button type="button" class="small-button" data-sheet-class-cancel>取消</button>
      <button type="submit" class="small-button primary">保存职业</button>
    </div>
  </form>` : '';

  const topSectionHtml = ui.showClasses
    ? `<section class="sheet-panel-card">
        <div class="sheet-card-head">
          <h3>职业与兼职</h3>
          ${editable ? `<span class="sheet-inline-btns">
            ${canLevel?'<button type="button" class="small-button primary" data-sheet-level-up>升级 / 兼职</button>':''}
            <button type="button" class="small-button" data-sheet-class-new title="仅记录职业数值，不发放升级奖励">手动添加职业</button></span>` : ''}
        </div>
        ${growth && classes.length ? `<div class="sheet-class-summary">
          <strong>总等级 ${Number(actor.system?.identity?.level)||classes.reduce((a,c)=>a+Number(c.level||0),0)}</strong>
          ${classes.map(c=>`<span>${escapeEntityHtml(c.name)} · ${Number(c.level)} 级</span>`).join('')}
          ${actor.system?.mythic?.rank?`<span>${escapeEntityHtml(actor.system.mythic.name)} · 神话 ${Number(actor.system.mythic.rank)} 阶</span>`:''}
        </div>` : ''}
        ${classEditorHtml}
        ${classes.length ? `<div class="sheet-class-grid">${classes.map(cls => `<article class="sheet-class-card" data-class-id="${escapeEntityHtml(cls.id)}">
          <div class="sheet-class-top">
            <strong>${escapeEntityHtml(cls.name || '未命名职业')} <small>Lv.${Number(cls.level) || 1} · ${escapeEntityHtml(cls.hitDie || 'd8')}</small></strong>
            ${editable ? `<span class="sheet-inline-btns">
              ${canLevel && cls.classPackId?`<button type="button" class="small-button" data-sheet-level-up="${escapeEntityHtml(cls.classPackId)}">升一级</button>`:''}
              <button type="button" class="small-button" data-sheet-class-edit="${escapeEntityHtml(cls.id)}">编辑</button>
              <button type="button" class="small-button danger" data-sheet-class-delete="${escapeEntityHtml(cls.id)}">删除</button>
            </span>` : ''}
          </div>
          <div class="sheet-item-meta"><span>BAB ${signed(cls.babBonus)}</span><span>强韧 ${signed(cls.fortBonus)}</span><span>反射 ${signed(cls.refBonus)}</span><span>意志 ${signed(cls.willBonus)}</span></div>
          ${cls.favoredClass?'<small>偏爱职业</small>':''}
          ${cls.archetypeName?`<small>变体 · ${escapeEntityHtml(cls.archetypeName)}</small>`:''}
          ${cls.classSkills?.length?`<details class="sheet-class-history"><summary>本职技能 · ${cls.classSkills.length} 项</summary><div>${escapeEntityHtml(cls.classSkills.join('、'))}</div></details>`:''}
          ${classHistory(cls)}
          ${cls.notes ? `<p class="sheet-item-desc">${escapeEntityHtml(cls.notes)}</p>` : ''}
          ${renderModifierBadges(cls.modifiers, ui)}
        </article>`).join('')}</div>` : '<div class="entity-empty">尚未记录独立职业。可通过升级向导获得职业能力，也可手动录入已有数值。</div>'}
      </section>`
    : `<section class="sheet-panel-card">
        <div class="sheet-card-head"><h3>血统、基因锁与形态特性</h3></div>
        <div class="sheet-metric-grid">
          <div class="sheet-metric-cell"><small>当前形态</small><strong>${escapeEntityHtml(derived?.form?.name || '默认')}</strong></div>
          <div class="sheet-metric-cell"><small>血统</small><strong>${escapeEntityHtml(actor?.system?.identity?.bloodline || '未设定')}</strong></div>
          <div class="sheet-metric-cell"><small>基因锁</small><strong>${escapeEntityHtml(actor?.system?.identity?.geneLock || '未开启')}</strong></div>
        </div>
      </section>`;

  const featureEditorHtml = editingFeature ? `<form class="sheet-inline-editor" data-sheet-feature-form data-feature-id="${escapeEntityHtml(editingFeature.id || '')}">
    <div class="sheet-card-head">
      <h4>${editingFeature.id ? '编辑专长 / 特质' : '添加专长 / 职业特性 / 背景特质'}</h4>
      ${ui.featPresets.length ? `<select data-sheet-feat-preset>
        <option value="">从常用专长预设填充…</option>
        ${ui.featPresets.map(p => `<option value="${escapeEntityHtml(p.id)}">${escapeEntityHtml(p.name)}</option>`).join('')}
      </select>` : ''}
    </div>
    <div class="sheet-form-grid">
      <label>名称<input type="text" name="name" required value="${escapeEntityHtml(editingFeature.name || '')}"></label>
      <label>分类<select name="category">${FEATURE_CATEGORIES.slice(1).map(([v, l]) => `<option value="${v}" ${(editingFeature.category || 'feat') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="sheet-check-inline"><input type="checkbox" name="enabled" ${editingFeature.enabled !== false ? 'checked' : ''}>启用（使被动加值生效）</label>
      <label class="span-2">描述<textarea name="description" rows="2">${escapeEntityHtml(editingFeature.description || '')}</textarea></label>
      <div class="span-2" style="display:flex;align-items:center;gap:8px;">
        <input type="hidden" name="icon" value="${escapeEntityHtml(editingFeature.icon || '')}" data-sheet-icon-input>
        <input type="hidden" name="iconTone" value="${escapeEntityHtml(editingFeature.iconTone || '')}" data-sheet-icon-tone-input>
        <span data-sheet-icon-preview>${renderIconBadge({ ...editingFeature, category: editingFeature.category || 'feature' }, { size: 32 })}</span>
        <button type="button" class="small-button" data-sheet-pick-icon="feature">选择图标与色板</button>
      </div>
    </div>
    ${focusOptions ? `<label class="span-2">武器专攻对象<select name="weaponActionId">
      <option value="">尚未选择，不加命中</option>
      ${focusOptions.map(([id, name]) => `<option value="${escapeEntityHtml(id)}" ${editingFeature.weaponActionId === id ? 'selected' : ''}>${escapeEntityHtml(name)}</option>`).join('')}
      </select></label>` : ''}
    ${selection ? `<label class="span-2">${escapeEntityHtml(selection.label)}<select name="choice">
      <option value="">尚未选择，相关效果暂停</option>
      ${selection.options.map(([id, name]) => `<option value="${escapeEntityHtml(id)}" ${editingFeature.choice === id ? 'selected' : ''}>${escapeEntityHtml(name)}</option>`).join('')}
    </select></label>` : ''}
    ${cards && editingFeature.ruleId
      ? '<small class="sheet-muted">本项使用内置计算规则。要另外添加修正，请新建规则卡。</small>'
      : renderModifierRowsEditor(editingFeature.modifiers, ui)}
    <div class="sheet-inline-editor-actions">
      <button type="button" class="small-button" data-sheet-feature-cancel>取消</button>
      <button type="submit" class="small-button primary">保存特质</button>
    </div>
  </form>` : '';

  const featuresListHtml = filteredFeatures.length ? `<div class="sheet-feature-list">${filteredFeatures.map(feat => `<article class="sheet-feature-card${feat.enabled === false ? ' disabled' : ''}" data-feature-id="${escapeEntityHtml(feat.id)}">
    <div class="sheet-feature-main">
      <div class="sheet-item-title-row">
        ${renderIconBadge({ ...feat, category: feat.category || 'feature' }, { size: 28 })}
        <span class="sheet-cat-badge cat-${escapeEntityHtml(feat.category || 'feat')}">${escapeEntityHtml(FEATURE_CATEGORY_LABEL[feat.category] || '专长')}</span>
        <strong>${escapeEntityHtml(feat.name || '未命名特质')}</strong>
        ${feat.enabled === false ? '<span class="sheet-muted">（已停用）</span>' : ''}
      </div>
      ${feat.description ? `<details class="sheet-feature-desc"><summary>查看描述</summary><p>${escapeEntityHtml(feat.description)}</p></details>` : ''}
      ${feat.ruleCard && cards ? `<small class="sheet-muted">规则卡 · ${escapeEntityHtml(cards.sources[feat.ruleCard.source])} · ${escapeEntityHtml(cards.conditions[feat.ruleCard.when])}</small>` : ''}
      ${feat.ruleCard?.itemId && cards ? `<small class="sheet-muted">${escapeEntityHtml(cards.equipmentState(feat.ruleCard, actor).label)} · ${escapeEntityHtml(cards.equipmentState(feat.ruleCard, actor).reason || '已穿戴')}</small>` : ''}
      ${renderModifierBadges(feat.modifiers, ui)}
    </div>
    <div class="sheet-item-actions">
      <button type="button" class="small-button${feat.enabled !== false ? ' active' : ''}" ${feat.invalidRuleCard ? 'disabled title="保留的旧数据暂不支持启用"' : ''} data-sheet-feature-toggle="${escapeEntityHtml(feat.id)}">${feat.enabled !== false ? '已启用' : '启用'}</button>
      ${editable ? `<button type="button" class="small-button" ${feat.invalidRuleCard ? 'disabled' : ''} data-sheet-feature-edit="${escapeEntityHtml(feat.id)}">编辑</button>
      <button type="button" class="small-button danger" data-sheet-feature-delete="${escapeEntityHtml(feat.id)}">删除</button>` : ''}
    </div>
  </article>`).join('')}</div>` : '<div class="entity-empty">暂无专长或特质记录。</div>';

  return `<div class="sheet-features-root" data-sheet-modern-features>
    ${topSectionHtml}
    <section class="sheet-panel-card">
      <div class="sheet-card-head">
        <h3>专长、职业特性与背景特质</h3>
        ${editable && cards ? '<button type="button" class="small-button primary" data-sheet-rule-card-new>＋ 添加规则卡</button>' : ''}
        ${editable ? '<button type="button" class="small-button primary" data-sheet-feature-new>+ 添加特质/专长</button>' : ''}
      </div>
      <div class="sheet-toolbar">
        <div class="sheet-filter-pills">${FEATURE_CATEGORIES.map(([cat, lbl]) => `<button type="button" class="small-button${categoryFilter === cat ? ' active' : ''}" data-sheet-feat-filter="${cat}">${lbl}</button>`).join('')}</div>
      </div>
      ${featureEditorHtml}
      ${review.length ? `<details class="sheet-feature-desc" data-sheet-rule-review>
        <summary>规则检查 · ${review.length} 项${reviewCount ? ` · ${reviewCount} 项待核对` : ''}</summary>
        <p class="sheet-muted">这里只读检查当前角色。原有力量等修正按原值保留，无法反推当初选项。</p>
        ${review.map(row => `<p><strong>${escapeEntityHtml(row.name)}</strong>${row.enabled ? '' : '（停用）'}
          ${row.ruleId ? `<small>${escapeEntityHtml(row.id)} → ${escapeEntityHtml(row.ruleId)}</small>` : ''}
          <br>${escapeEntityHtml(row.detail)}${row.notes.length ? `<br><strong>${escapeEntityHtml(row.notes.join(' · '))}</strong>` : ''}</p>`).join('')}
      </details>` : ''}
      ${featuresListHtml}
    </section>
  </div>`;
}
