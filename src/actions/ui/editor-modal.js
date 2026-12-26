import { watchCombatScope } from '../../ui/combat-hud-resources.js';
import { MAX_STATUS_DURATION } from '../../status/limits.js';
import { escapeHtml } from '../../ui/html.js';
import {
  convertDisplayToMeters,
  convertMetersForDisplay,
  normalizeDistanceUnit,
} from '../../measurement/units.js';
import { normalizeActionDefinition, validateActionDefinition } from '../model.js';
import {
  allowsActionUi,
  ACTION_CATEGORY_LABELS,
  ACTION_CHECK_LABELS,
  ACTION_SAVE_LABELS,
  ACTION_SAVE_OUTCOME_LABELS,
  ACTION_TARGETING_LABELS,
  ACTION_TRIGGER_LABELS,
  generateActionId,
} from './io.js';

let floatingWindowZ = 4820;

export function nextFloatingWindowZ() {
  floatingWindowZ += 1;
  return floatingWindowZ;
}

export function installWindowDrag(win, handle, documentNode = document) {
  if (!win || !handle) return () => {};
  const winObj = documentNode?.defaultView || globalThis;
  const bringFront = () => { win.style.zIndex = String(nextFloatingWindowZ()); };
  let drag = null;
  const onPointerDown = event => {
    bringFront();
    if (event.button !== 0 || event.target?.closest?.('button,input,select,textarea,a')) return;
    if ((winObj.innerWidth || 1024) <= 640) return;
    const rect = win.getBoundingClientRect();
    win.classList.add('is-dragged');
    win.style.left = `${Math.round(rect.left)}px`;
    win.style.top = `${Math.round(rect.top)}px`;
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    event.preventDefault();
  };
  const onPointerMove = event => {
    if (!drag) return;
    const maxW = (winObj.innerWidth || 1280) - 80;
    const maxH = (winObj.innerHeight || 800) - 48;
    win.style.left = `${Math.max(8, Math.min(maxW, event.clientX - drag.dx))}px`;
    win.style.top = `${Math.max(8, Math.min(maxH, event.clientY - drag.dy))}px`;
  };
  const onPointerUp = () => { drag = null; };
  win.addEventListener('pointerdown', bringFront, true);
  handle.addEventListener('pointerdown', onPointerDown);
  documentNode.addEventListener('pointermove', onPointerMove);
  documentNode.addEventListener('pointerup', onPointerUp);
  documentNode.addEventListener('pointercancel', onPointerUp);
  return () => {
    win.removeEventListener('pointerdown', bringFront, true);
    handle.removeEventListener('pointerdown', onPointerDown);
    documentNode.removeEventListener('pointermove', onPointerMove);
    documentNode.removeEventListener('pointerup', onPointerUp);
    documentNode.removeEventListener('pointercancel', onPointerUp);
  };
}

function resourceOptionsHtml(actorResources = [], selectedId = '', layout) {
  let list = Array.isArray(actorResources) ? actorResources : [];
  if (layout) list = layout.resources.flatMap(({ id, label }) => {
    const item = list.find(pool => pool.id === id);
    return item ? [{ ...item, name: label }] : [];
  });
  const items = list.map(res => `<option value="${escapeHtml(res.id)}"${String(res.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(res.name || res.label || res.id)} (${escapeHtml(String(res.current ?? 0))}/${escapeHtml(String(res.max ?? 0))})</option>`);
  if (selectedId && !list.some(res => String(res.id) === String(selectedId))) {
    items.unshift(`<option value="${escapeHtml(selectedId)}" selected>${escapeHtml(selectedId)}（当前角色未定义）</option>`);
  }
  if (!items.length) {
    return '<option value="">（当前角色暂无资源池）</option>';
  }
  return items.join('');
}

function presetSelectOptionsHtml(rulesetPresets = [], worldActions = []) {
  const weapons = rulesetPresets.filter(a => a?.category === 'attack');
  const abilities = rulesetPresets.filter(a => a?.category === 'ability' || a?.category === 'item');
  const spells = rulesetPresets.filter(a => a?.category === 'spell');
  const group = (label, list, source) => {
    if (!list.length) return '';
    return `<optgroup label="${escapeHtml(label)}">${list.map(a => `<option value="${escapeHtml(`${source}:${a.id}`)}">${escapeHtml(a.name)}</option>`).join('')}</optgroup>`;
  };
  return [
    '<option value="">— 选择预设一键填充表单 —</option>',
    group('武器', weapons, 'ruleset'),
    group('战技 / 能力', abilities, 'ruleset'),
    group('法术', spells, 'ruleset'),
    group('世界共享技能库', worldActions, 'world'),
  ].filter(Boolean).join('');
}

function optionsHtml(entries, selected) {
  return Object.entries(entries)
    .map(([value, label]) => `<option value="${escapeHtml(value)}"${String(selected) === value ? ' selected' : ''}>${escapeHtml(label)}</option>`)
    .join('');
}

function statusOptionsHtml(statusDefinitions, selectedId) {
  const defs = Array.isArray(statusDefinitions) ? statusDefinitions : [];
  if (!defs.length) {
    return `<option value="${escapeHtml(selectedId || '')}">${escapeHtml(selectedId || '（暂无状态定义）')}</option>`;
  }
  const hasSelected = defs.some(def => String(def.id) === String(selectedId));
  const items = defs.map(def => `<option value="${escapeHtml(def.id)}"${String(def.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(def.label || def.name || def.id)}</option>`);
  if (selectedId && !hasSelected) {
    items.unshift(`<option value="${escapeHtml(selectedId)}" selected>${escapeHtml(selectedId)}（未注册）</option>`);
  }
  return items.join('');
}

function damageRowHtml(seg = {}, index = 0) {
  const wound = ['B', 'L', 'A'].includes(seg.woundType) ? seg.woundType : 'L';
  return `<div class="rpg-action-row" data-editor-damage-row="${index}">
    <input type="text" data-dmg-formula placeholder="公式 如 2d6+3" value="${escapeHtml(seg.formula || '')}">
    <input type="text" data-dmg-type placeholder="类型 如 火焰" value="${escapeHtml(seg.damageType || '')}">
    <select data-dmg-wound aria-label="伤势槽">
      <option value="B"${wound === 'B' ? ' selected' : ''}>B</option>
      <option value="L"${wound === 'L' ? ' selected' : ''}>L</option>
      <option value="A"${wound === 'A' ? ' selected' : ''}>A</option>
    </select>
    <label class="rpg-action-inline-check"><input type="checkbox" data-dmg-crit${seg.multiplyOnCrit !== false ? ' checked' : ''}>重击×N</label>
    <button type="button" class="small-button danger" data-editor-remove-row aria-label="删除伤害段">删</button>
  </div>`;
}

function conditionalRowHtml(item = {}, index = 0) {
  const matcher = Array.isArray(item.whenTargetHasStatus) ? item.whenTargetHasStatus.join(', ') : (item.whenTargetHasStatus || '');
  const extra = Array.isArray(item.extraDamage) && item.extraDamage[0] ? item.extraDamage[0] : {};
  const wound = ['B', 'L', 'A'].includes(extra.woundType) ? extra.woundType : 'L';
  return `<div class="rpg-action-row rpg-action-row-cond" data-editor-cond-row="${index}">
    <input type="text" data-cond-label placeholder="标签 如 引燃" value="${escapeHtml(item.label || '')}">
    <input type="text" data-cond-status placeholder="目标状态 ID/名" value="${escapeHtml(matcher)}">
    <input type="text" data-cond-formula placeholder="额外伤害 1d6" value="${escapeHtml(extra.formula || '')}">
    <select data-cond-wound aria-label="条件伤势槽">
      <option value="B"${wound === 'B' ? ' selected' : ''}>B</option>
      <option value="L"${wound === 'L' ? ' selected' : ''}>L</option>
      <option value="A"${wound === 'A' ? ' selected' : ''}>A</option>
    </select>
    <button type="button" class="small-button danger" data-editor-remove-row aria-label="删除条件联动">删</button>
  </div>`;
}

function applyStatusRowHtml(op = {}, statusDefinitions = [], index = 0) {
  const dur = op.duration || null;
  const durUnit = dur?.unit === 'turns' ? 'turns' : 'rounds';
  return `<div class="rpg-action-row rpg-action-row-status" data-editor-apply-status-row="${index}">
    <select data-st-id aria-label="状态">${statusOptionsHtml(statusDefinitions, op.statusId || '')}</select>
    <select data-st-trigger aria-label="触发时机">${optionsHtml(ACTION_TRIGGER_LABELS, op.trigger || 'onHit')}</select>
    <input type="number" min="1" max="99" step="1" data-st-stacks value="${escapeHtml(String(op.stacks || 1))}" aria-label="层数" title="层数">
    <input type="number" min="0" max="${MAX_STATUS_DURATION}" step="1" data-st-dur value="${escapeHtml(dur?.value ? String(dur.value) : '')}" placeholder="轮数" aria-label="持续数量">
    <select data-st-dur-unit aria-label="持续单位">
      <option value="rounds"${durUnit === 'rounds' ? ' selected' : ''}>轮</option>
      <option value="turns"${durUnit === 'turns' ? ' selected' : ''}>回合</option>
    </select>
    <button type="button" class="small-button danger" data-editor-remove-row aria-label="删除施加状态">删</button>
  </div>`;
}

function removeStatusRowHtml(op = {}, statusDefinitions = [], index = 0) {
  return `<div class="rpg-action-row rpg-action-row-status" data-editor-remove-status-row="${index}">
    <select data-rm-id aria-label="移除状态">${statusOptionsHtml(statusDefinitions, op.statusId || '')}</select>
    <select data-rm-trigger aria-label="触发时机">${optionsHtml(ACTION_TRIGGER_LABELS, op.trigger || 'always')}</select>
    <button type="button" class="small-button danger" data-editor-remove-row aria-label="删除移除状态">删</button>
  </div>`;
}

/**
 * 渲染 4 分组可视化技能编辑器弹窗 HTML（对应 4 段式执行管线）。
 */
export function renderActionEditorHtml(rawAction = null, {
  statusDefinitions = [],
  ruleset,
  rulesetPresets = [],
  worldActions = [],
  actorResources = [],
  unit = 'm',
  isGm = false,
  isNew = false,
} = {}) {
  const layout = ruleset?.ui?.layout;
  const aliases = layout?.aliases || {};
  const hud = ruleset?.ui?.hud;
  const caps = ruleset?.capabilities;
  const action = normalizeActionDefinition(rawAction || (layout ? {
    id: '', name: '', category: 'ability',
    targeting: { mode: hud?.targetModes?.[0] ?? 'self' },
    check: { kind: hud?.checkKinds?.[0] ?? 'none' },
  } : {
    id: '',
    name: '',
    category: 'attack',
    rangeMeters: 1.5,
    targeting: { mode: 'single', sizeMeters: 1.5 },
    check: { kind: 'attack', attackType: 'melee', bonusFormula: '5', critThreatMin: 20, critMultiplier: 2, confirmCrit: true },
    effects: { damage: [{ formula: '1d8', damageType: '挥砍', woundType: 'L' }] },
  }));
  const resolvedUnit = normalizeDistanceUnit(unit);
  const unitTag = resolvedUnit === 'ft' ? 'ft' : 'm';
  const dim = meters => Number(convertMetersForDisplay(Number(meters) || 0, resolvedUnit).toFixed(1));
  const dmgRows = action.effects.damage.map((seg, i) => damageRowHtml(seg, i)).join('');
  const condRows = action.effects.conditionalEffects.map((item, i) => conditionalRowHtml(item, i)).join('');
  const applyRows = action.effects.applyStatuses.map((op, i) => applyStatusRowHtml(op, statusDefinitions, i)).join('');
  const removeRows = action.effects.removeStatuses.map((op, i) => removeStatusRowHtml(op, statusDefinitions, i)).join('');
  const heal = action.effects.healing || {};
  const t = action.terrain;
  const cost = action.cost || null;
  const costType = ['none', 'action', 'spellSlot', 'resource', 'ammo'].includes(cost?.type)
    ? cost.type
    : (cost?.type === 'spell' ? 'none' : (cost?.label ? 'action' : 'none'));
  const costSpellLevel = Number.isInteger(cost?.spellLevel) ? cost.spellLevel : 1;
  const costAmount = cost?.type === 'ammo'
    ? (cost?.perShot ?? cost?.amount ?? 1)
    : (cost?.amount ?? (costType === 'spellSlot' || costType === 'resource' ? 1 : 0));
  const showId = isNew ? '' : action.id;
  const choices = (labels, list, selected) => !list ? labels : Object.fromEntries(
    [...new Set([...list, ...(rawAction ? [selected] : [])])].map(key => [key, labels[key]])
  );
  const costLabels = { none: '无', action: '动作标签' };
  if (!layout || caps?.casting || costType === 'spellSlot') costLabels.spellSlot = '法术位';
  if (!layout || caps?.resources || costType === 'resource') costLabels.resource = aliases.resource || '角色资源';
  if (!layout || caps?.items || costType === 'ammo') costLabels.ammo = '弹药';
  const categories = Object.fromEntries(Object.entries(ACTION_CATEGORY_LABELS).filter(([key]) =>
    !layout || action.category === key || (key !== 'spell' || caps?.casting) && (key !== 'item' || caps?.items)));
  rulesetPresets = rulesetPresets.filter(item => allowsActionUi(ruleset, item));
  worldActions = worldActions.filter(item => allowsActionUi(ruleset, item));
  const hasPresets = (rulesetPresets?.length || 0) > 0 || (worldActions?.length || 0) > 0;
  const presetBar = hasPresets
    ? `<div class="rpg-action-preset-fill"><span>通用预设</span><select data-editor-preset-select aria-label="通用预设快速填充">${presetSelectOptionsHtml(rulesetPresets, worldActions)}</select></div>`
    : '';

  return `<form class="rpg-action-float-win" data-action-editor-form>
    <header class="rpg-action-modal-head" data-float-drag-handle>
      <h3>${isNew ? '新建技能 / 法术' : `编辑技能 · ${escapeHtml(action.name)}`}</h3>
      <button type="button" class="small-button" data-action-modal-close aria-label="关闭">关闭</button>
    </header>
    <div class="rpg-action-editor-body">
      ${presetBar}
      <fieldset class="rpg-action-group">
        <legend>1 · 基础信息</legend>
        <div class="field-grid">
          <label class="field"><span>名称</span><input name="name" required maxlength="120" value="${escapeHtml(isNew && !rawAction ? '' : action.name)}" placeholder="如：火球术"></label>
          <label class="field"><span>分类</span><select name="category">${optionsHtml(categories, action.category)}</select></label>
          <label class="field"><span>射程（${unitTag}）</span><input name="range" type="number" min="0" step="${resolvedUnit === 'ft' ? '5' : '0.5'}" value="${escapeHtml(String(dim(action.rangeMeters)))}"></label>
          <label class="field"><span>标识 ID（可选）</span><input name="id" maxlength="120" value="${escapeHtml(showId)}" placeholder="留空自动生成"${isNew ? '' : ' readonly'}></label>
          <label class="field"><span>资源消耗</span><select name="costType" data-editor-cost-type>${optionsHtml(costLabels, costType)}</select></label>
          ${costLabels.spellSlot ? `<label class="field" data-editor-cost-field="spellSlot"><span>法术环阶</span><select name="costSpellLevel">${Array.from({ length: 10 }, (_, lvl) => `<option value="${lvl}"${costSpellLevel === lvl ? ' selected' : ''}>${lvl} 环${lvl === 0 ? '（戏法）' : ''}</option>`).join('')}</select></label>` : ''}
          ${costLabels.resource ? `<label class="field" data-editor-cost-field="resource"><span>消耗资源</span><select name="costResourceId">${resourceOptionsHtml(actorResources, cost?.resourceId || '', layout)}</select></label>` : ''}
          ${costLabels.ammo ? `<label class="field" data-editor-cost-field="ammo"><span>弹药名称</span><input name="costAmmoName" maxlength="120" value="${escapeHtml(cost?.itemName || action?.ammo?.itemName || '')}" placeholder="如：箭矢 / 9mm 子弹"></label>
          <label class="field" data-editor-cost-field="ammo"><span>弹药 ID（可选）</span><input name="costAmmoItemId" maxlength="120" value="${escapeHtml(cost?.itemId || action?.ammo?.itemId || '')}" placeholder="优先按 ID 匹配"></label>
          <label class="rpg-action-inline-check" data-editor-cost-field="ammo"><input name="costAmmoInfinite" type="checkbox"${(cost?.infinite || action?.ammo?.infinite) ? ' checked' : ''}>无限弹药</label>` : ''}
          <label class="field" data-editor-cost-field="amount"><span>消耗数量</span><input name="costAmount" type="number" min="0" step="1" value="${escapeHtml(String(costAmount))}"></label>
          <label class="field" data-editor-cost-field="label"><span>消耗标签</span><input name="costLabel" maxlength="80" value="${escapeHtml(cost?.label || '')}" placeholder="${costLabels.spellSlot ? '如：标准动作 / 3 环法术位' : '如：标准动作'}"></label>
          <label class="field full"><span>描述</span><textarea name="description" rows="2" maxlength="1000" placeholder="简短描述技能效果">${escapeHtml(action.description)}</textarea></label>
        </div>
      </fieldset>

      <fieldset class="rpg-action-group">
        <legend>2 · 选区与判定</legend>
        <div class="field-grid">
          <label class="field"><span>${escapeHtml(aliases.target || '目标模式')}</span><select name="targetingMode" data-editor-targeting-mode>${optionsHtml(choices(ACTION_TARGETING_LABELS, hud?.targetModes, action.targeting.mode), action.targeting.mode)}</select></label>
          <label class="field"><span>范围尺寸（${unitTag}）</span><input name="size" type="number" min="0" step="${resolvedUnit === 'ft' ? '5' : '0.5'}" value="${escapeHtml(String(dim(action.targeting.sizeMeters)))}"></label>
          <label class="field" data-editor-shape-field="width"><span>线/矩形宽度（${unitTag}）</span><input name="width" type="number" min="0" step="${resolvedUnit === 'ft' ? '5' : '0.5'}" value="${escapeHtml(String(dim(action.targeting.widthMeters)))}"></label>
          <label class="field" data-editor-shape-field="angle"><span>锥形夹角（°）</span><input name="angleDeg" type="number" min="1" max="359" step="1" value="${escapeHtml(String(action.targeting.angleDeg))}"></label>
          <label class="rpg-action-inline-check"><input name="includeAllies" type="checkbox"${action.targeting.includeAllies ? ' checked' : ''}>允许友伤 / 包含友军</label>
          <label class="rpg-action-inline-check"><input name="includeSelf" type="checkbox"${action.targeting.includeSelf ? ' checked' : ''}>包含自身</label>
          <label class="field"><span>${escapeHtml(aliases.check || '判定方式')}</span><select name="checkKind" data-editor-check-kind>${optionsHtml(choices(ACTION_CHECK_LABELS, hud?.checkKinds, action.check.kind), action.check.kind)}</select></label>
          <label class="field" data-editor-check-field="attack"><span>攻击类型</span><select name="attackType"><option value="melee"${action.check.attackType === 'melee' ? ' selected' : ''}>近战</option><option value="ranged"${action.check.attackType === 'ranged' ? ' selected' : ''}>远程</option><option value="touch"${action.check.attackType === 'touch' ? ' selected' : ''}>接触</option><option value="ranged_touch"${action.check.attackType === 'ranged_touch' ? ' selected' : ''}>远程接触</option></select></label>
          <label class="field" data-editor-check-field="attack"><span>攻击加值公式</span><input name="bonusFormula" value="${escapeHtml(action.check.bonusFormula || '')}" placeholder="如 5 或 @str+2"></label>
          <label class="field" data-editor-check-field="attack"><span>重击威胁下限</span><input name="critThreatMin" type="number" min="2" max="20" step="1" value="${escapeHtml(String(action.check.critThreatMin))}"></label>
          <label class="field" data-editor-check-field="attack"><span>重击倍率</span><input name="critMultiplier" type="number" min="1" max="6" step="1" value="${escapeHtml(String(action.check.critMultiplier))}"></label>
          <label class="rpg-action-inline-check" data-editor-check-field="attack"><input name="confirmCrit" type="checkbox"${action.check.confirmCrit !== false ? ' checked' : ''}>需重击确认骰</label>
          <label class="field" data-editor-check-field="save"><span>豁免类型</span><select name="saveAbility">${optionsHtml(ACTION_SAVE_LABELS, action.check.saveAbility || 'ref')}</select></label>
          <label class="field" data-editor-check-field="save"><span>豁免 DC</span><input name="dc" value="${escapeHtml(action.check.dc == null ? '' : String(action.check.dc))}" placeholder="如 15"></label>
          <label class="field" data-editor-check-field="save"><span>豁免结果</span><select name="saveOutcome">${optionsHtml(ACTION_SAVE_OUTCOME_LABELS, action.check.saveOutcome)}</select></label>
          <label class="field" data-editor-check-field="ruleset_check"><span>检定公式</span><input name="checkExpression" value="${escapeHtml(action.check.expression || '')}" placeholder="如 5d10"></label>
          <label class="field" data-editor-check-field="ruleset_check"><span>成功目标数</span><input name="checkTarget" type="number" value="${escapeHtml(action.check.target == null ? '' : String(action.check.target))}" placeholder="可选"></label>
        </div>
      </fieldset>

      <fieldset class="rpg-action-group">
        <legend>3 · 伤害、治疗与 Buff 联动</legend>
        <div class="rpg-action-subhead"><span>伤害段（B/L/A 伤势槽）</span><button type="button" class="small-button" data-editor-add="damage">+ 添加伤害</button></div>
        <div class="rpg-action-rows" data-editor-damage-list>${dmgRows}</div>
        <div class="field-grid" style="margin-top:8px;">
          <label class="field"><span>治疗公式（可选）</span><input name="healingFormula" value="${escapeHtml(heal.formula || '')}" placeholder="如 1d8+2"></label>
          <label class="field"><span>治疗伤势槽</span><select name="healingWound"><option value="B"${heal.woundType === 'B' ? ' selected' : ''}>B</option><option value="L"${(heal.woundType || 'L') === 'L' ? ' selected' : ''}>L</option><option value="A"${heal.woundType === 'A' ? ' selected' : ''}>A</option></select></label>
        </div>
        <div class="rpg-action-subhead"><span>条件联动（目标含某状态时附加伤害）</span><button type="button" class="small-button" data-editor-add="conditional">+ 添加联动</button></div>
        <div class="rpg-action-rows" data-editor-cond-list>${condRows}</div>
        <div class="rpg-action-subhead"><span>后置施加状态</span><button type="button" class="small-button" data-editor-add="applyStatus">+ 挂 Buff</button></div>
        <div class="rpg-action-rows" data-editor-apply-status-list>${applyRows}</div>
        <div class="rpg-action-subhead"><span>后置移除状态</span><button type="button" class="small-button" data-editor-add="removeStatus">+ 移除状态</button></div>
        <div class="rpg-action-rows" data-editor-remove-status-list>${removeRows}</div>
      </fieldset>

      <fieldset class="rpg-action-group">
        <legend>4 · 地形破坏</legend>
        <div class="field-grid">
          <label class="rpg-action-inline-check"><input name="terrainEnabled" type="checkbox"${t.enabled ? ' checked' : ''}>启用地形破坏</label>
          <label class="field"><span>破坏值</span><input name="terrainDamage" type="number" min="0" step="1" value="${escapeHtml(String(t.damageValue || 0))}"></label>
          <label class="rpg-action-inline-check"><input name="affectsDoors" type="checkbox"${t.affectsDoors ? ' checked' : ''}>影响门</label>
          <label class="rpg-action-inline-check"><input name="affectsWalls" type="checkbox"${t.affectsWalls ? ' checked' : ''}>影响墙体/建筑</label>
          <label class="rpg-action-inline-check"><input name="affectsDestructible" type="checkbox"${t.affectsDestructible ? ' checked' : ''}>影响可破坏物</label>
          <label class="rpg-action-inline-check"><input name="severeDamage" type="checkbox"${t.severeDamage ? ' checked' : ''}>严重破坏</label>
          <label class="rpg-action-inline-check"><input name="craterEnabled" type="checkbox"${t.craterEnabled ? ' checked' : ''}>形成弹坑</label>
        </div>
      </fieldset>

      <div class="rpg-action-error" data-editor-error role="alert" hidden></div>
    </div>
    <footer class="rpg-action-modal-foot">
      ${isGm ? '<label class="rpg-action-inline-check"><input type="checkbox" name="saveToWorld">同时保存到世界共享库</label>' : '<span></span>'}
      <div class="button-row" style="margin-top:0;">
        <button type="button" class="small-button" data-action-modal-close>取消</button>
        <button type="submit" class="small-button primary">保存技能</button>
      </div>
    </footer>
  </form>`;
}

/**
 * 从技能编辑器表单采集并校验 ActionDefinition（自动将当前单位转换为米）。
 */
export function collectActionFromEditorForm(form, { unit = 'm', existingIds = new Set(), isNew = false } = {}) {
  const resolvedUnit = normalizeDistanceUnit(unit);
  const val = name => form.querySelector(`[name="${name}"]`)?.value ?? '';
  const checked = name => form.querySelector(`[name="${name}"]`)?.checked === true;
  const toMeters = raw => {
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? Number(convertDisplayToMeters(num, resolvedUnit).toFixed(4)) : 0;
  };

  const name = String(val('name')).trim();
  const explicitId = String(val('id')).trim();
  const id = explicitId || generateActionId(isNew ? (name || 'action') : 'action', existingIds);

  const damage = [...form.querySelectorAll('[data-editor-damage-row]')].flatMap(row => {
    const formula = String(row.querySelector('[data-dmg-formula]')?.value || '').trim();
    if (!formula) return [];
    return [{
      formula,
      damageType: String(row.querySelector('[data-dmg-type]')?.value || '').trim(),
      woundType: row.querySelector('[data-dmg-wound]')?.value || 'L',
      multiplyOnCrit: row.querySelector('[data-dmg-crit]')?.checked !== false,
    }];
  });

  const conditionalEffects = [...form.querySelectorAll('[data-editor-cond-row]')].flatMap(row => {
    const statusText = String(row.querySelector('[data-cond-status]')?.value || '').trim();
    const formula = String(row.querySelector('[data-cond-formula]')?.value || '').trim();
    if (!statusText || !formula) return [];
    return [{
      label: String(row.querySelector('[data-cond-label]')?.value || '状态联动').trim(),
      whenTargetHasStatus: statusText.split(/[,，]/).map(s => s.trim()).filter(Boolean),
      extraDamage: [{
        formula,
        woundType: row.querySelector('[data-cond-wound]')?.value || 'L',
      }],
    }];
  });

  const applyStatuses = [...form.querySelectorAll('[data-editor-apply-status-row]')].flatMap(row => {
    const statusId = String(row.querySelector('[data-st-id]')?.value || '').trim();
    if (!statusId) return [];
    const durVal = Math.floor(Number(row.querySelector('[data-st-dur]')?.value));
    const durUnit = row.querySelector('[data-st-dur-unit]')?.value === 'turns' ? 'turns' : 'rounds';
    return [{
      statusId,
      trigger: row.querySelector('[data-st-trigger]')?.value || 'onHit',
      stacks: Math.max(1, Math.floor(Number(row.querySelector('[data-st-stacks]')?.value) || 1)),
      ...(durVal > 0 ? { duration: { unit: durUnit, value: durVal } } : {}),
    }];
  });

  const removeStatuses = [...form.querySelectorAll('[data-editor-remove-status-row]')].flatMap(row => {
    const statusId = String(row.querySelector('[data-rm-id]')?.value || '').trim();
    if (!statusId) return [];
    return [{
      statusId,
      trigger: row.querySelector('[data-rm-trigger]')?.value || 'always',
    }];
  });

  const healingFormula = String(val('healingFormula')).trim();
  const terrainEnabled = checked('terrainEnabled');
  const terrainDamage = Math.max(0, Number(val('terrainDamage')) || 0);
  const checkKind = val('checkKind') || 'none';
  const dcText = String(val('dc')).trim();
  const costType = String(val('costType') || '').trim();
  let cost = null;
  if (costType === 'spellSlot') {
    const lvl = Math.max(0, Math.min(9, Math.trunc(Number(val('costSpellLevel')) || 0)));
    const amount = lvl === 0 ? 0 : Math.max(0, Math.floor(Number(val('costAmount')) || 1));
    cost = {
      type: lvl === 0 && amount === 0 ? 'none' : 'spellSlot',
      spellLevel: lvl,
      amount,
      label: String(val('costLabel')).trim() || (lvl === 0 ? '0 环戏法' : `${lvl} 环法术位`),
    };
  } else if (costType === 'resource') {
    const resourceId = String(val('costResourceId')).trim();
    const amount = Math.max(1, Math.floor(Number(val('costAmount')) || 1));
    if (resourceId) {
      cost = {
        type: 'resource',
        resourceId,
        amount,
        label: String(val('costLabel')).trim() || resourceId,
      };
    }
  } else if (costType === 'ammo') {
    const itemId = String(val('costAmmoItemId')).trim();
    const itemName = String(val('costAmmoName')).trim();
    const perShot = Math.max(1, Math.floor(Number(val('costAmount')) || 1));
    const infinite = checked('costAmmoInfinite');
    cost = {
      type: 'ammo',
      ...(itemId ? { itemId } : {}),
      ...(itemName ? { itemName } : {}),
      perShot,
      amount: perShot,
      ...(infinite ? { infinite: true } : {}),
      label: String(val('costLabel')).trim() || itemName || '弹药',
    };
  } else if (costType === 'action') {
    cost = {
      type: 'action',
      label: String(val('costLabel')).trim() || '标准动作',
    };
  } else if (costType === 'none') {
    const lbl = String(val('costLabel')).trim();
    cost = lbl ? { type: 'none', label: lbl } : null;
  }

  const raw = {
    id,
    name,
    category: val('category') || 'ability',
    description: String(val('description')).trim(),
    rangeMeters: toMeters(val('range')),
    cost,
    targeting: {
      mode: val('targetingMode') || 'single',
      sizeMeters: toMeters(val('size')),
      widthMeters: toMeters(val('width')),
      angleDeg: Math.max(1, Math.min(359, Number(val('angleDeg')) || 60)),
      includeAllies: checked('includeAllies'),
      includeSelf: checked('includeSelf'),
    },
    check: {
      kind: checkKind,
      attackType: checkKind === 'attack' ? (val('attackType') || 'melee') : null,
      bonusFormula: String(val('bonusFormula')).trim(),
      critThreatMin: Math.max(2, Math.min(20, Math.floor(Number(val('critThreatMin')) || 20))),
      critMultiplier: Math.max(1, Math.min(6, Math.floor(Number(val('critMultiplier')) || 2))),
      confirmCrit: checked('confirmCrit'),
      saveAbility: checkKind === 'save' ? (val('saveAbility') || 'ref') : null,
      dc: dcText ? (/^\d+$/.test(dcText) ? Number(dcText) : dcText) : null,
      saveOutcome: val('saveOutcome') || 'negates',
      expression: String(val('checkExpression')).trim(),
      target: String(val('checkTarget')).trim() ? Number(val('checkTarget')) : null,
    },
    effects: {
      damage,
      healing: healingFormula ? { formula: healingFormula, woundType: val('healingWound') || 'L' } : null,
      conditionalEffects,
      applyStatuses,
      removeStatuses,
    },
    terrain: terrainEnabled ? {
      enabled: true,
      damageValue: terrainDamage,
      affectsDoors: checked('affectsDoors'),
      affectsWalls: checked('affectsWalls'),
      affectsDestructible: checked('affectsDestructible'),
      severeDamage: checked('severeDamage'),
      craterEnabled: checked('craterEnabled'),
    } : null,
  };

  return {
    ...validateActionDefinition(raw),
    saveToWorld: checked('saveToWorld'),
  };
}

function syncEditorVisibility(form) {
  const mode = form.querySelector('[data-editor-targeting-mode]')?.value || 'single';
  form.querySelectorAll('[data-editor-shape-field="width"]').forEach(el => { el.hidden = !['line', 'rect'].includes(mode); });
  form.querySelectorAll('[data-editor-shape-field="angle"]').forEach(el => { el.hidden = mode !== 'cone'; });
  const kind = form.querySelector('[data-editor-check-kind]')?.value || 'none';
  form.querySelectorAll('[data-editor-check-field]').forEach(el => {
    el.hidden = el.dataset.editorCheckField !== kind;
  });
  const costType = form.querySelector('[data-editor-cost-type]')?.value || 'none';
  form.querySelectorAll('[data-editor-cost-field="spellSlot"]').forEach(el => { el.hidden = costType !== 'spellSlot'; });
  form.querySelectorAll('[data-editor-cost-field="resource"]').forEach(el => { el.hidden = costType !== 'resource'; });
  form.querySelectorAll('[data-editor-cost-field="ammo"]').forEach(el => { el.hidden = costType !== 'ammo'; });
  form.querySelectorAll('[data-editor-cost-field="amount"]').forEach(el => { el.hidden = !['spellSlot', 'resource', 'ammo'].includes(costType); });
  form.querySelectorAll('[data-editor-cost-field="label"]').forEach(el => { el.hidden = costType === 'none'; });
}

export function fillEditorFormFromAction(form, rawAction, {
  statusDefinitions = [],
  actorResources = [],
  unit = 'm',
  preserveId = true,
  layout,
} = {}) {
  const action = normalizeActionDefinition(rawAction || {});
  const resolvedUnit = normalizeDistanceUnit(unit);
  const dim = meters => Number(convertMetersForDisplay(Number(meters) || 0, resolvedUnit).toFixed(1));
  const setVal = (name, value) => {
    const el = form.querySelector(`[name="${name}"]`);
    if (el) el.value = value ?? '';
  };
  const setCheck = (name, flag) => {
    const el = form.querySelector(`[name="${name}"]`);
    if (el) el.checked = flag === true;
  };
  setVal('name', action.name);
  setVal('category', action.category);
  setVal('range', String(dim(action.rangeMeters)));
  if (!preserveId) setVal('id', '');
  setVal('description', action.description);

  const cost = action.cost;
  const costType = ['none', 'action', 'spellSlot', 'resource', 'ammo'].includes(cost?.type)
    ? cost.type
    : (cost?.type === 'spell' ? 'none' : (cost?.label ? 'action' : 'none'));
  setVal('costType', costType);
  setVal('costSpellLevel', String(Number.isInteger(cost?.spellLevel) ? cost.spellLevel : 1));
  const resSelect = form.querySelector('[name="costResourceId"]');
  if (resSelect) resSelect.innerHTML = resourceOptionsHtml(actorResources, cost?.resourceId || '', layout);
  setVal('costAmmoName', cost?.itemName || action?.ammo?.itemName || '');
  setVal('costAmmoItemId', cost?.itemId || action?.ammo?.itemId || '');
  setCheck('costAmmoInfinite', Boolean(cost?.infinite || action?.ammo?.infinite));
  setVal('costAmount', String(cost?.perShot ?? cost?.amount ?? (costType === 'spellSlot' || costType === 'resource' || costType === 'ammo' ? 1 : 0)));
  setVal('costLabel', cost?.label || '');

  setVal('targetingMode', action.targeting.mode);
  setVal('size', String(dim(action.targeting.sizeMeters)));
  setVal('width', String(dim(action.targeting.widthMeters)));
  setVal('angleDeg', String(action.targeting.angleDeg));
  setCheck('includeAllies', action.targeting.includeAllies);
  setCheck('includeSelf', action.targeting.includeSelf);

  setVal('checkKind', action.check.kind);
  setVal('attackType', action.check.attackType || 'melee');
  setVal('bonusFormula', action.check.bonusFormula || '');
  setVal('critThreatMin', String(action.check.critThreatMin));
  setVal('critMultiplier', String(action.check.critMultiplier));
  setCheck('confirmCrit', action.check.confirmCrit !== false);
  setVal('saveAbility', action.check.saveAbility || 'ref');
  setVal('dc', action.check.dc == null ? '' : String(action.check.dc));
  setVal('saveOutcome', action.check.saveOutcome || 'negates');
  setVal('checkExpression', action.check.expression || '');
  setVal('checkTarget', action.check.target == null ? '' : String(action.check.target));

  const dmgList = form.querySelector('[data-editor-damage-list]');
  if (dmgList) dmgList.innerHTML = action.effects.damage.map((seg, i) => damageRowHtml(seg, i)).join('');
  setVal('healingFormula', action.effects.healing?.formula || '');
  setVal('healingWound', action.effects.healing?.woundType || 'L');
  const condList = form.querySelector('[data-editor-cond-list]');
  if (condList) condList.innerHTML = action.effects.conditionalEffects.map((item, i) => conditionalRowHtml(item, i)).join('');
  const applyList = form.querySelector('[data-editor-apply-status-list]');
  if (applyList) applyList.innerHTML = action.effects.applyStatuses.map((op, i) => applyStatusRowHtml(op, statusDefinitions, i)).join('');
  const removeList = form.querySelector('[data-editor-remove-status-list]');
  if (removeList) removeList.innerHTML = action.effects.removeStatuses.map((op, i) => removeStatusRowHtml(op, statusDefinitions, i)).join('');

  setCheck('terrainEnabled', action.terrain.enabled);
  setVal('terrainDamage', String(action.terrain.damageValue || 0));
  setCheck('affectsDoors', action.terrain.affectsDoors);
  setCheck('affectsWalls', action.terrain.affectsWalls);
  setCheck('affectsDestructible', action.terrain.affectsDestructible);
  setCheck('severeDamage', action.terrain.severeDamage);
  setCheck('craterEnabled', action.terrain.craterEnabled);
  syncEditorVisibility(form);
}

export function openActionEditorModal({
  documentNode = document,
  api,
  action = null,
  statusDefinitions = [],
  ruleset,
  rulesetPresets = [],
  worldActions = [],
  actorResources = [],
  unit = 'm',
  isGm = false,
  isNew = false,
  existingIds = new Set(),
  onSave,
} = {}) {
  const template = documentNode.createElement('template');
  template.innerHTML = renderActionEditorHtml(action, {
    statusDefinitions,
    ruleset,
    rulesetPresets,
    worldActions,
    actorResources,
    unit,
    isGm,
    isNew,
  }).trim();
  const form = template.content.firstElementChild;
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'false');
  form.style.zIndex = String(nextFloatingWindowZ());
  documentNode.body.append(form);

  const errorBox = form.querySelector('[data-editor-error]');
  syncEditorVisibility(form);
  const disposeDrag = installWindowDrag(form, form.querySelector('[data-float-drag-handle]'), documentNode);

  const close = () => {
    unwatch();
    disposeDrag();
    documentNode.removeEventListener('keydown', onKeydown);
    form.remove();
  };
  const unwatch = watchCombatScope(api, close);
  const onKeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  documentNode.addEventListener('keydown', onKeydown);

  form.addEventListener('click', event => {
    if (event.target.closest('[data-action-modal-close]')) {
      close();
      return;
    }
    const removeBtn = event.target.closest('[data-editor-remove-row]');
    if (removeBtn) {
      removeBtn.closest('.rpg-action-row')?.remove();
      return;
    }
    const addBtn = event.target.closest('[data-editor-add]');
    if (addBtn) {
      const kind = addBtn.dataset.editorAdd;
      if (kind === 'damage') form.querySelector('[data-editor-damage-list]')?.insertAdjacentHTML('beforeend', damageRowHtml({}, Date.now()));
      else if (kind === 'conditional') form.querySelector('[data-editor-cond-list]')?.insertAdjacentHTML('beforeend', conditionalRowHtml({}, Date.now()));
      else if (kind === 'applyStatus') form.querySelector('[data-editor-apply-status-list]')?.insertAdjacentHTML('beforeend', applyStatusRowHtml({}, statusDefinitions, Date.now()));
      else if (kind === 'removeStatus') form.querySelector('[data-editor-remove-status-list]')?.insertAdjacentHTML('beforeend', removeStatusRowHtml({}, statusDefinitions, Date.now()));
    }
  });

  form.addEventListener('change', event => {
    if (event.target.matches('[data-editor-preset-select]')) {
      const picked = String(event.target.value || '');
      if (!picked) return;
      const [source, ...rest] = picked.split(':');
      const presetId = rest.join(':');
      const list = source === 'world' ? worldActions : rulesetPresets;
      const match = list.find(item => String(item?.id) === presetId);
      if (match) {
        fillEditorFormFromAction(form, match, {
          statusDefinitions,
          actorResources,
          unit,
          preserveId: !isNew,
          layout: ruleset?.ui?.layout,
        });
      }
      return;
    }
    if (event.target.matches('[data-editor-targeting-mode],[data-editor-check-kind],[data-editor-cost-type]')) {
      syncEditorVisibility(form);
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const collected = collectActionFromEditorForm(form, { unit, existingIds, isNew });
    if (!collected.valid || !allowsActionUi(ruleset, collected.action)) {
      errorBox.hidden = false;
      errorBox.textContent = collected.errors.join('；') || '目标模式、判定方式或费用不适用于当前规则';
      return;
    }
    errorBox.hidden = true;
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      await onSave?.(collected.action, { saveToWorld: collected.saveToWorld });
      close();
    } catch (error) {
      if (submitBtn) submitBtn.disabled = false;
      errorBox.hidden = false;
      errorBox.textContent = `保存失败：${error?.message || error}`;
    }
  });

  form.querySelector('[name="name"]')?.focus();
  return { close, element: form };
}
