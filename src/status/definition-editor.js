import { MAX_STATUS_DURATION } from './limits.js';
import { escapeHtml } from '../ui/html.js';
import { STATUS_ICON_NAMES } from './model.js';
import { renderUiIcon } from '../ui/icons.js';


function safeColor(value, fallback = '#59686b') {
  const color = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

function option(value, expected, label) {
  return `<option value="${expected}" ${String(value) === expected ? 'selected' : ''}>${label}</option>`;
}

function changesText(changes = []) {
  return (Array.isArray(changes) ? changes : []).map(change => {
    const base = `${String(change?.target || '').trim()} | ${String(change?.mode || 'add').trim()} | ${Number(change?.value) || 0}`;
    return change?.bonusType ? `${base} | ${String(change.bonusType).trim()}` : base;
  }).join('\n');
}

export function renderStatusDefinitionEditor(definition = null) {
  const current = definition || {};
  const capabilities = current.capabilities || {};
  const isEdit = Boolean(current.id);
  const category = ['buff', 'debuff'].includes(String(current.category)) ? String(current.category) : 'neutral';
  const duration = current.defaultDuration || null;
  const scopes = new Set(Array.isArray(current.scopes) ? current.scopes.map(String) : ['actor']);
  const icons = [...STATUS_ICON_NAMES];
  const selectedIcon = STATUS_ICON_NAMES.has(String(current.icon || '').toLowerCase()) ? String(current.icon).toLowerCase() : 'circle-dot';
  const capability = (name, value) => `<select name="${name}">${option(value, '', '继承默认')}${option(value, 'true', '允许')}${option(value, 'false', '禁止')}</select>`;
  return `<div class="status-definition-backdrop" data-status-definition-editor><form class="status-definition-dialog" data-status-definition-form data-status-definition-id="${escapeHtml(current.id || '')}" role="dialog" aria-modal="true" aria-labelledby="status-definition-title">
    <header><div><h2 id="status-definition-title">${isEdit ? '编辑自定义状态' : '新建自定义状态'}</h2><p>状态定义 · 仅主持人可编辑</p></div><button type="button" class="status-definition-close" data-status-action="definition-close" aria-label="关闭状态定义" title="关闭状态定义">${renderUiIcon('x')}</button></header>
    <div class="status-definition-grid"><label>显示名称<input name="name" maxlength="120" value="${escapeHtml(current.label || current.name || '')}" required></label><label>分类<select name="category"><option value="neutral" ${category === 'neutral' ? 'selected' : ''}>中性</option><option value="buff" ${category === 'buff' ? 'selected' : ''}>增益</option><option value="debuff" ${category === 'debuff' ? 'selected' : ''}>减益</option></select></label><label>图标<select name="icon">${icons.map(name => `<option value="${name}" ${selectedIcon === name ? 'selected' : ''}>${name}</option>`).join('')}</select></label><label>颜色<input name="color" type="color" value="${safeColor(current.color)}"></label><label>最大叠加层数<input name="maxStacks" type="number" min="1" max="99" value="${Math.max(1, Number(current.maxStacks) || 1)}"></label><label>状态 ID<input name="id" maxlength="160" value="${escapeHtml(current.id || '')}" ${isEdit ? 'readonly' : ''} required></label><label>默认持续时间<select name="defaultDurationUnit"><option value="">永久</option><option value="turns" ${duration?.unit === 'turns' ? 'selected' : ''}>回合</option><option value="rounds" ${duration?.unit === 'rounds' ? 'selected' : ''}>轮</option></select></label><label>持续数量<input name="defaultDurationValue" type="number" min="1" max="${MAX_STATUS_DURATION}" value="${duration?.value || ''}" placeholder="永久"></label></div>
    <label>说明<textarea name="description" maxlength="4000" rows="2">${escapeHtml(current.description || '')}</textarea></label>
    <fieldset class="status-scope-options"><legend>可作用范围</legend><label><input type="checkbox" name="scopes" value="actor" ${scopes.has('actor') ? 'checked' : ''}> 角色状态</label><label><input type="checkbox" name="scopes" value="token" ${scopes.has('token') ? 'checked' : ''}> 棋子状态</label></fieldset>
    <fieldset class="status-capability-grid"><legend>能力效果</legend><label>移动 ${capability('canMove', capabilities.canMove == null ? '' : String(capabilities.canMove))}</label><label>互动 ${capability('canInteract', capabilities.canInteract == null ? '' : String(capabilities.canInteract))}</label><label>战斗行动 ${capability('canActInCombat', capabilities.canActInCombat == null ? '' : String(capabilities.canActInCombat))}</label><label>视野精度 <select name="visionPrecision"><option value="">继承默认</option><option value="vague" ${capabilities.visionPrecision === 'vague' ? 'selected' : ''}>仅模糊</option></select></label><label class="status-capability-checkbox"><input type="checkbox" name="collisionBypassStructure" ${capabilities.collisionBypassGroups?.includes?.('structure') ? 'checked' : ''}> 可穿越建筑阻挡</label></fieldset>
    <details class="status-definition-advanced" ${(current.lightSource || current.visionEffect || current.visionShare) ? 'open' : ''}><summary>发光 / 视野感知 / 视野共享（按格）</summary>
      <div class="status-definition-grid">
        <label>发光明亮格<input name="lightBrightCells" type="number" min="0" step="0.5" value="${current.lightSource?.brightCells ?? ''}" placeholder="如 4"></label>
        <label>发光昏暗格<input name="lightDimCells" type="number" min="0" step="0.5" value="${current.lightSource?.dimCells ?? ''}" placeholder="如 8"></label>
        <label>光色<input name="lightColor" type="color" value="${safeColor(current.lightSource?.color, '#ffcf7a')}"></label>
        <label>黑暗视觉格<input name="darkvisionCells" type="number" min="0" step="1" value="${current.visionEffect?.darkvisionCells ?? ''}" placeholder="如 12"></label>
        <label>真视格<input name="truesightCells" type="number" min="0" step="1" value="${current.visionEffect?.truesightCells ?? ''}" placeholder="如 12"></label>
        <label>共享视野模式<select name="visionShareMode"><option value="">不共享</option><option value="add" ${current.visionShare?.mode === 'add' ? 'selected' : ''}>同步叠加 (add)</option><option value="replace" ${current.visionShare?.mode === 'replace' ? 'selected' : ''}>附身借眼 (replace)</option></select></label>
        <label>共享目标角色 ID<input name="visionShareTargetActorId" maxlength="160" value="${escapeHtml(current.visionShare?.targetActorId || '')}" placeholder="actor-id"></label>
      </div>
      <div class="status-scope-options">
        <label><input type="checkbox" name="visionLowLight" ${current.visionEffect?.lowLight ? 'checked' : ''}> 昏暗视觉</label>
        <label><input type="checkbox" name="visionBlinded" ${current.visionEffect?.blinded ? 'checked' : ''}> 目盲</label>
        <label><input type="checkbox" name="visionInvisible" ${current.visionEffect?.invisible ? 'checked' : ''}> 隐身标记</label>
      </div>
      <div class="status-template-chips" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">
        <button type="button" class="small-button" data-status-template-id="tpl-torch-light">火把 (4/8格)</button>
        <button type="button" class="small-button" data-status-template-id="tpl-cantrip-light">光亮术 (4/8格)</button>
        <button type="button" class="small-button" data-status-template-id="tpl-darkvision-12">黑暗视觉 (12格)</button>
        <button type="button" class="small-button" data-status-template-id="tpl-low-light">昏暗视觉</button>
        <button type="button" class="small-button" data-status-template-id="tpl-truesight-12">真视 (12格)</button>
        <button type="button" class="small-button" data-status-template-id="tpl-blinded">目盲</button>
        <button type="button" class="small-button" data-status-template-id="tpl-vision-share">共享视野</button>
      </div>
    </details>
    <details class="status-definition-advanced" ${current.changes?.length ? 'open' : ''}><summary>高级数值效果</summary><label>数值变化<textarea name="changes" rows="3" aria-label="数值变化，按属性路径、方式、数值、可选加值类型填写，以竖线分隔">${escapeHtml(changesText(current.changes))}</textarea><small>仅限角色属性。每行填写 目标 | 方式 | 数值 | 加值类型（可省略）</small></label></details>
    <footer><button type="button" class="small-button" data-status-action="definition-close">取消</button><button type="submit" class="small-button primary">保存定义</button></footer>
  </form></div>`;
}
