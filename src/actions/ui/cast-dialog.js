import { escapeHtml } from '../../ui/html.js';
import { normalizeActionDefinition } from '../model.js';
import { inspectActionResourceCost } from '../resolution.js';
import { installWindowDrag, nextFloatingWindowZ } from './editor-modal.js';
import { installActionUiStyles } from './sheet-panel.js';

export const SITUATIONAL_PRESETS = Object.freeze([
  Object.freeze({ id: 'standard', label: '标准施放', checkBonus: 0, damageBonus: 0 }),
  Object.freeze({ id: 'flanking', label: '夹击 (+2 命中)', checkBonus: 2, damageBonus: 0 }),
  Object.freeze({ id: 'high-ground', label: '高地 (+1 命中)', checkBonus: 1, damageBonus: 0 }),
  Object.freeze({ id: 'power-attack', label: '猛力攻击 (-1 命中 / +2 伤害)', checkBonus: -1, damageBonus: 2 }),
  Object.freeze({ id: 'fighting-defensively', label: '防御式战斗 (-4 命中)', checkBonus: -4, damageBonus: 0 }),
  Object.freeze({ id: 'cover', label: '隐蔽/掩护 (-2 命中)', checkBonus: -2, damageBonus: 0 }),
  Object.freeze({ id: 'custom', label: '自定义修正', checkBonus: 0, damageBonus: 0 }),
]);

const SKIP_DIALOG_KEY = 'rpgmap.ui.skip-cast-dialog';

function readSkipPreference(documentNode) {
  try {
    return documentNode?.defaultView?.sessionStorage?.getItem(SKIP_DIALOG_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSkipPreference(documentNode, enabled) {
  try {
    if (enabled) documentNode?.defaultView?.sessionStorage?.setItem(SKIP_DIALOG_KEY, '1');
    else documentNode?.defaultView?.sessionStorage?.removeItem(SKIP_DIALOG_KEY);
  } catch { /* ignore storage errors */ }
}

export function renderCastDialogHtml({
  action: rawAction,
  casterName = '施放者',
  resourceInfo = null,
  isGm = false,
  canCastImmediate = false,
  immediateTargetCount = 0,
  skipDefault = false,
} = {}) {
  const action = normalizeActionDefinition(rawAction || {});
  const presetOptions = SITUATIONAL_PRESETS
    .map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
    .join('');
  const isAmmo = resourceInfo?.type === 'ammo';
  const blockedByAmmo = Boolean(isAmmo && !resourceInfo.sufficient && !resourceInfo.infinite && !isGm);
  const costHtml = resourceInfo
    ? (isAmmo
      ? `<div class="rpg-cast-cost-box${resourceInfo.sufficient ? '' : ' is-short'}" data-cast-ammo-box>
        <div data-cast-ammo-status><strong>${escapeHtml(resourceInfo.label)}</strong>：剩余 ${resourceInfo.infinite ? '∞' : escapeHtml(String(resourceInfo.current))}（本次消耗 <span data-cast-ammo-pershot-label>${escapeHtml(String(resourceInfo.perShot || resourceInfo.amount))}</span> 发）</div>
        <div class="button-row" style="margin-top:4px;gap:6px;align-items:center;flex-wrap:wrap;">
          <label class="field" style="flex-direction:row;align-items:center;gap:4px;margin:0;"><span>消耗</span><input name="perShot" type="number" min="1" max="99" step="1" value="${escapeHtml(String(resourceInfo.perShot || resourceInfo.amount))}" style="width:54px;" data-cast-pershot></label>
          ${[1, 3, 5].map(n => `<button type="button" class="small-button" data-cast-pershot-preset="${n}">${n === 1 ? '单发' : n === 3 ? '3连发' : '5扫射'}</button>`).join('')}
        </div>
        <small data-cast-ammo-warn${resourceInfo.sufficient ? ' hidden' : ''}>弹药不足！普通玩家将被拦截，GM 可勾选强制放行或切换无限弹药。</small>
        <div class="button-row" style="margin-top:0;gap:10px;">
          <label class="rpg-action-inline-check"><input type="checkbox" name="consumeResource" checked>扣除弹药</label>
          ${isGm ? `<label class="rpg-action-inline-check"><input type="checkbox" name="forceInfiniteAmmo"${resourceInfo.infinite ? ' checked' : ''}>本次无限弹药</label>` : ''}
          ${isGm ? `<label class="rpg-action-inline-check"><input type="checkbox" name="forceConsume"${!resourceInfo.sufficient ? ' checked' : ''}>强制放行</label>` : ''}
        </div>
      </div>`
      : `<div class="rpg-cast-cost-box${resourceInfo.sufficient ? '' : ' is-short'}">
        <div><strong>${escapeHtml(resourceInfo.label)}</strong>：剩余 ${escapeHtml(String(resourceInfo.current))} / ${escapeHtml(String(resourceInfo.max))}（本次消耗 ${escapeHtml(String(resourceInfo.amount))}）</div>
        ${!resourceInfo.sufficient ? '<small>当前资源不足！普通玩家将被拦截，GM 可勾选强制施放或取消扣除。</small>' : ''}
        <div class="button-row" style="margin-top:0;gap:10px;">
          <label class="rpg-action-inline-check"><input type="checkbox" name="consumeResource" checked>扣除资源</label>
          ${isGm ? `<label class="rpg-action-inline-check"><input type="checkbox" name="forceConsume"${!resourceInfo.sufficient ? ' checked' : ''}>强制施放</label>` : ''}
        </div>
      </div>`)
    : '';
  const immediateLabel = action.targeting.mode === 'self'
    ? '立即施放（自身）'
    : `立即施放（已选 ${immediateTargetCount} 目标）`;

  return `<form class="rpg-action-float-win is-cast-dialog" data-cast-dialog-form>
    <header class="rpg-action-modal-head" data-float-drag-handle>
      <h3>施放 · ${escapeHtml(action.name)}</h3>
      <button type="button" class="small-button" data-cast-cancel aria-label="取消">关闭</button>
    </header>
    <div class="rpg-action-editor-body">
      <div class="rpg-action-card-meta">施放者：<strong>${escapeHtml(casterName)}</strong></div>
      <label class="field"><span>情境预设</span><select name="preset" data-cast-preset>${presetOptions}</select></label>
      <div class="field-grid">
        <label class="field"><span>临时命中/检定修正</span><input name="checkBonus" type="number" step="1" value="0"></label>
        <label class="field"><span>临时伤害修正</span><input name="damageBonus" type="number" step="1" value="0"></label>
      </div>
      <label class="field"><span>修正说明（战报显示）</span><input name="modLabel" maxlength="60" placeholder="如：夹击 / 高地 / 猛力攻击"></label>
      ${costHtml}
      <label class="rpg-action-inline-check"><input type="checkbox" name="skipDialog"${skipDefault ? ' checked' : ''}>本次会话跳过此弹窗直接施放</label>
    </div>
    <footer class="rpg-action-modal-foot">
      <button type="button" class="small-button" data-cast-cancel>取消</button>
      <div class="button-row" style="margin-top:0;">
        ${canCastImmediate ? `<button type="button" class="small-button primary" data-cast-now${blockedByAmmo ? ' disabled' : ''}>${escapeHtml(immediateLabel)}</button>` : ''}
        <button type="submit" class="small-button${canCastImmediate ? '' : ' primary'}" data-cast-aim${blockedByAmmo ? ' disabled' : ''}>进入地图瞄准</button>
      </div>
    </footer>
  </form>`;
}

export function collectCastDialogOptions(form, { resourceInfo = null, isGm = false } = {}) {
  const checkBonus = Math.trunc(Number(form.querySelector('[name="checkBonus"]')?.value) || 0);
  const damageBonus = Math.trunc(Number(form.querySelector('[name="damageBonus"]')?.value) || 0);
  const rawLabel = String(form.querySelector('[name="modLabel"]')?.value || '').trim();
  const presetId = String(form.querySelector('[name="preset"]')?.value || 'standard');
  const preset = SITUATIONAL_PRESETS.find(item => item.id === presetId);
  const label = rawLabel || (preset && preset.id !== 'standard' && preset.id !== 'custom' ? preset.label.split(' (')[0] : '');
  const situationalModifiers = (checkBonus !== 0 || damageBonus !== 0 || label)
    ? { checkBonus, damageBonus, label: label || '临时修正' }
    : null;
  const consumeBox = form.querySelector('[name="consumeResource"]');
  const consumeResource = resourceInfo ? (consumeBox ? consumeBox.checked === true : true) : true;
  const forceBox = form.querySelector('[name="forceConsume"]');
  const forceConsume = isGm && forceBox ? forceBox.checked === true : false;
  const forceInfBox = form.querySelector('[name="forceInfiniteAmmo"]');
  const forceInfiniteAmmo = isGm && forceInfBox ? forceInfBox.checked === true : false;
  const perShotInput = form.querySelector('[name="perShot"]');
  const perShotOverride = resourceInfo?.type === 'ammo' && perShotInput
    ? Math.max(1, Math.floor(Number(perShotInput.value) || resourceInfo.perShot || 1))
    : null;
  const skipDialog = form.querySelector('[name="skipDialog"]')?.checked === true;
  return { situationalModifiers, consumeResource, forceConsume, forceInfiniteAmmo, perShotOverride, skipDialog };
}

export function openCastDialog({
  documentNode = document,
  action: rawAction,
  casterActor = null,
  casterToken = null,
  selectedTargetIds = [],
  ruleset = null,
  worldSettings = null,
  isGm = false,
  bypassIfPreferred = false,
  onAim,
  onCastNow,
} = {}) {
  const action = normalizeActionDefinition(rawAction || {});
  const resourceInfo = inspectActionResourceCost(action, casterActor, { ruleset, worldSettings });
  const mode = action.targeting.mode;
  const casterId = casterToken ? String(casterToken.id) : '';
  const validImmediateTargets = mode === 'self'
    ? (casterId ? [casterId] : [])
    : mode === 'single'
      ? selectedTargetIds.map(String).filter(tid => action.targeting.includeSelf || tid !== casterId).slice(0, 1)
      : [];
  const canCastImmediate = mode === 'self' || (mode === 'single' && validImmediateTargets.length > 0);

  if (bypassIfPreferred && readSkipPreference(documentNode)) {
    const opts = { situationalModifiers: null, consumeResource: true, forceConsume: false };
    if (canCastImmediate && typeof onCastNow === 'function') {
      void onCastNow({ ...opts, targetIds: validImmediateTargets });
    } else {
      onAim?.(opts);
    }
    return { close: () => {}, skipped: true };
  }

  installActionUiStyles(documentNode);
  const template = documentNode.createElement('template');
  template.innerHTML = renderCastDialogHtml({
    action,
    casterName: casterToken?.name || casterActor?.name || '施放者',
    resourceInfo,
    isGm,
    canCastImmediate,
    immediateTargetCount: validImmediateTargets.length,
    skipDefault: readSkipPreference(documentNode),
  }).trim();
  const form = template.content.firstElementChild;
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'false');
  form.style.zIndex = String(nextFloatingWindowZ());
  documentNode.body.append(form);

  const disposeDrag = installWindowDrag(form, form.querySelector('[data-float-drag-handle]'), documentNode);
  const close = () => {
    disposeDrag();
    documentNode.removeEventListener('keydown', onKeydown);
    form.remove();
  };
  const onKeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  documentNode.addEventListener('keydown', onKeydown);

  const refreshAmmoState = () => {
    if (resourceInfo?.type !== 'ammo') return;
    const perShot = Math.max(1, Math.floor(Number(form.querySelector('[name="perShot"]')?.value) || resourceInfo.perShot || 1));
    const infChecked = isGm && form.querySelector('[name="forceInfiniteAmmo"]')?.checked === true;
    const forceChecked = isGm && form.querySelector('[name="forceConsume"]')?.checked === true;
    const inf = resourceInfo.infinite || infChecked;
    const sufficient = inf || resourceInfo.current >= perShot;
    const box = form.querySelector('[data-cast-ammo-box]');
    if (box) box.classList.toggle('is-short', !sufficient);
    const lbl = form.querySelector('[data-cast-ammo-pershot-label]');
    if (lbl) lbl.textContent = String(perShot);
    const statusEl = form.querySelector('[data-cast-ammo-status]');
    if (statusEl) statusEl.innerHTML = `<strong>${escapeHtml(resourceInfo.label)}</strong>：剩余 ${inf ? '∞' : escapeHtml(String(resourceInfo.current))}（本次消耗 <span data-cast-ammo-pershot-label>${escapeHtml(String(perShot))}</span> 发）`;
    const warnEl = form.querySelector('[data-cast-ammo-warn]');
    if (warnEl) warnEl.hidden = sufficient;
    const blocked = !sufficient && !forceChecked && !(form.querySelector('[name="consumeResource"]')?.checked === false);
    const nowBtn = form.querySelector('[data-cast-now]');
    const aimBtn = form.querySelector('[data-cast-aim]');
    if (nowBtn) nowBtn.disabled = blocked;
    if (aimBtn) aimBtn.disabled = blocked;
  };

  form.addEventListener('change', event => {
    if (event.target.matches('[name="perShot"], [name="forceInfiniteAmmo"], [name="forceConsume"], [name="consumeResource"]')) {
      refreshAmmoState();
    }
    if (event.target.matches('[data-cast-preset]')) {
      const preset = SITUATIONAL_PRESETS.find(item => item.id === event.target.value);
      if (!preset) return;
      if (preset.id !== 'custom') {
        const checkInput = form.querySelector('[name="checkBonus"]');
        const dmgInput = form.querySelector('[name="damageBonus"]');
        const lblInput = form.querySelector('[name="modLabel"]');
        if (checkInput) checkInput.value = String(preset.checkBonus);
        if (dmgInput) dmgInput.value = String(preset.damageBonus);
        if (lblInput) lblInput.value = preset.id === 'standard' ? '' : preset.label.split(' (')[0];
      }
    }
  });

  form.addEventListener('click', event => {
    const presetShot = event.target.closest('[data-cast-pershot-preset]');
    if (presetShot) {
      const inp = form.querySelector('[name="perShot"]');
      if (inp) { inp.value = String(presetShot.dataset.castPershotPreset); refreshAmmoState(); }
      return;
    }
    if (event.target.closest('[data-cast-cancel]')) {
      close();
      return;
    }
    if (event.target.closest('[data-cast-now]')) {
      const opts = collectCastDialogOptions(form, { resourceInfo, isGm });
      writeSkipPreference(documentNode, opts.skipDialog);
      close();
      onCastNow?.({
        situationalModifiers: opts.situationalModifiers,
        consumeResource: opts.consumeResource,
        forceConsume: opts.forceConsume,
        forceInfiniteAmmo: opts.forceInfiniteAmmo,
        perShotOverride: opts.perShotOverride,
        targetIds: validImmediateTargets,
      });
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const opts = collectCastDialogOptions(form, { resourceInfo, isGm });
    writeSkipPreference(documentNode, opts.skipDialog);
    close();
    onAim?.({
      situationalModifiers: opts.situationalModifiers,
      consumeResource: opts.consumeResource,
      forceConsume: opts.forceConsume,
      forceInfiniteAmmo: opts.forceInfiniteAmmo,
      perShotOverride: opts.perShotOverride,
    });
  });

  return { close, element: form, skipped: false };
}
