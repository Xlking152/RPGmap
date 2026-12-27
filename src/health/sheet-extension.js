import { escapeHtml } from '../ui/html.js';
import { deriveActorDocument, describeActorSheet } from '../actor/index.js';
import { resolveActorEffects } from '../status/model.js';
import { isHealthRestricted } from './injury.js';
import { describeHealth, healthModeOptions, healthOperationPresentation } from './model.js';
import { renderUiIcon } from '../ui/icons.js';

const STYLE_ID = 'rpgmap-health-system-style';

function tokenHealthActor(api, token) {
  if (!token || isHealthRestricted(token)) return null;
  const resolved = api.tokens?.resolveActor?.(token.id);
  if (!resolved?.actor || isHealthRestricted(resolved.token, resolved.actor, resolved.baseActor)) return null;
  return resolved.actor;
}

function subjectFromSheet(api, sheet) {
  const actorId = sheet?.dataset.actorId;
  if (!actorId || sheet.dataset.sheetMode === 'limited') return null;
  const baseActor = api.tokens?.getActor?.(actorId) || null;
  if (!baseActor || baseActor.audienceRestricted === true) return null;
  const tokenId = String(sheet.dataset.tokenId || '').trim() || null;
  if (!tokenId) return { actor: baseActor, actorId: String(actorId), tokenId: null };
  const token = api.tokens?.get?.(tokenId);
  if (!token || String(token.actorId) !== String(actorId)) return null;
  const actor = tokenHealthActor(api, token);
  return actor ? { actor, actorId: String(actorId), tokenId } : null;
}

function actorContext(api, actor) {
  return {
    ruleset: api?.ruleset,
    effects: resolveActorEffects(actor, api.status?.getDefinitions?.() || []),
  };
}

function mutationTouches(records, selector) {
  return records.some(record => {
    const target = record.target?.nodeType === 1 ? record.target : null;
    if (target?.closest?.(selector)) return true;
    return [...(record.addedNodes || [])].some(node => node.nodeType === 1
      && (node.matches?.(selector) || node.querySelector?.(selector)));
  });
}

function resolveActorHealth(actor, api) {
  if (!api?.ruleset?.health) return null;
  return deriveActorDocument(actor, actorContext(api, actor))?.health || null;
}

function selectedTokenId(api) {
  const tokenId = api.selection?.getPrimaryTokenId?.();
  return tokenId == null ? null : String(tokenId);
}

function installStyles(documentNode) {
  if (documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .entity-health-panel,.entity-health-values { display:grid; }
    .entity-health-head,.entity-health-head h3,.entity-health-head label { display:flex; align-items:center; gap:9px; flex-wrap:wrap; }
    .entity-health-head { justify-content:space-between; }
    .entity-health-head label,.entity-health-status { font-size:12px; }
    .entity-health-value b { display:block; }
    .entity-health-value input { display:block; width:100%; margin-top:5px; }
    .entity-health-bar { display:flex; overflow:hidden; }
    .entity-health-bar span { min-width:0; }
    .ui-health-mini { display:grid; gap:5px; padding:7px 8px; border-radius:7px; background:#f1f4f2; font-size:12px; }
    .ui-health-mini strong { color:#344548; }
    .ui-health-mini small { color:#697679; }

  `;
  documentNode.head.append(style);
}

function canEditHealth(api, actor, tokenId = null) {
  if (!tokenId && ['monster', 'npc', 'summon'].includes(String(actor?.type || ''))) return false;
  if (tokenId && api.multiplayer?.getStatus?.()?.connected) {
    return api.multiplayer?.canControlToken?.(tokenId) === true;
  }
  const capabilities = api.multiplayer?.getCapabilities?.();
  return !capabilities || capabilities.canEditActor?.(actor.id) !== false;
}

function canEditTemplateHealthMode(api, actor, sheet) {
  if (!['monster', 'npc', 'summon'].includes(String(actor?.type || ''))) return false;
  if (sheet?.dataset?.sheetMode !== 'template' || sheet?.dataset?.sheetInteractionMode !== 'edit') return false;
  const multiplayer = api.multiplayer?.getStatus?.();
  if (multiplayer?.connected && multiplayer.session?.role !== 'gm') return false;
  if (api.permissions?.can) return api.permissions.can('actor.edit', { actorId: actor.id, actor }) === true;
  return true;
}

function disabledReason(actor, tokenId = null) {
  if (!tokenId && ['monster', 'npc', 'summon'].includes(String(actor?.type || ''))) {
    return '怪物、NPC 与召唤物模板的生命只能从 Token 实例修改';
  }
  return tokenId ? '当前没有该 Token 实例的控制权限' : '需要该 Actor 的 OWNER 权限';
}

function modeOptionsHtml(mode, modes) {
  return modes.map(option => `<option value="${escapeHtml(option.id)}" ${String(mode) === String(option.id) ? 'selected' : ''}>${escapeHtml(option.label || option.id)}</option>`).join('');
}

function healthSignature(subjectId, state, view, variantId = '') {
  return [
    subjectId,
    variantId,
    state?.mode,
    state?.max,
    view.summary,
    view.compactSummary,
    view.status,
    ...(view.segments || []).flatMap(segment => [segment.id, segment.value]),
    ...(view.fields || []).flatMap(field => [field.id, field.value]),
  ].join('|');
}

function healthInput(field, actorId, tokenId, disabled) {
  const min = Number.isFinite(Number(field.min)) ? ` min="${escapeHtml(field.min)}"` : '';
  const max = Number.isFinite(Number(field.max)) ? ` max="${escapeHtml(field.max)}"` : '';
  return `<input type="number"${min}${max} step="1" value="${escapeHtml(field.value)}" data-health-field-id="${escapeHtml(field.id)}" data-health-actor-id="${escapeHtml(actorId)}" data-health-token-id="${escapeHtml(tokenId || '')}" aria-label="${escapeHtml(field.label || field.id)}"${disabled}>`;
}

export function renderActorHealthPanel(api, actor, { actorId = actor.id, tokenId = null, sheet = null } = {}) {
  const token = tokenId ? api.tokens?.get?.(tokenId) : null;
  if (sheet?.dataset?.sheetMode === 'limited' || isHealthRestricted(token, actor)
    || (tokenId && (!token || String(token.actorId) !== String(actorId)))) return '';
  const health = resolveActorHealth(actor, api);
  if (!health) return '';
  const view = describeHealth(health, { ruleset: api.ruleset });
  const editable = canEditHealth(api, actor, tokenId);
  const warning=['重伤','濒死'].includes(view.band) && health.status==='normal';
  const statusText=warning ? '伤势提示 · '+view.band : view.status;
  const disabled = editable ? '' : ` disabled title="${escapeHtml(disabledReason(actor, tokenId))}"`;
  const independentTemplate = !tokenId && ['monster', 'npc', 'summon'].includes(String(actor?.type || ''));
  const modeEditable = editable || canEditTemplateHealthMode(api, actor, sheet);
  const modeDisabled = modeEditable ? '' : ` disabled title="${escapeHtml(independentTemplate ? '请以 GM 身份切换到“编辑卡片”修改新实例的默认生命规则' : disabledReason(actor, tokenId))}"`;
  const modes = healthModeOptions({ ruleset: api.ruleset });
  const modeControl = modes.length > 1
    ? `<label data-sheet-edit-only>${independentTemplate ? '默认生命规则（新实例）' : '模式'} <select data-health-mode="${escapeHtml(actorId)}" data-health-token-id="${escapeHtml(tokenId || '')}"${modeDisabled}>${modeOptionsHtml(health.mode, modes)}</select></label>` : '';
  const width = value => health.max > 0 ? Math.max(0, Number(value) / health.max * 100) : 0;
  const fields = new Map((view.fields || []).map(field => [String(field.id), field]));
  const segmentIds = new Set((view.segments || []).map(segment => String(segment.id)));
  const segmentValues = (view.segments || []).map(segment => {
    const field = fields.get(String(segment.id));
    return `<label class="entity-health-value">${escapeHtml(segment.label || segment.id)}<b>${escapeHtml(field?.value ?? segment.value)}</b>${field ? healthInput(field, actorId, tokenId, disabled) : ''}</label>`;
  });
  const extraValues = (view.fields || [])
    .filter(field => !segmentIds.has(String(field.id)))
    .map(field => `<label class="entity-health-value">${escapeHtml(field.label || field.id)}<b>${escapeHtml(field.value)}</b>${healthInput(field, actorId, tokenId, disabled)}</label>`);
  const values = [...segmentValues, ...extraValues].join('');
  const valuesHtml = values ? `<div class="entity-health-values">${values}</div>` : '';
  const play = sheet?.dataset?.sheetInteractionMode === 'play';
  const adjustments = play && valuesHtml
    ? `<details class="entity-health-adjustments"><summary>修正生命数值</summary>${valuesHtml}</details>`
    : valuesHtml;
  const legend = play && (view.segments || []).length > 1
    ? `<div class="entity-health-legend">${view.segments.map(segment => `<span>${escapeHtml(segment.label || segment.id)} <strong>${escapeHtml(fields.get(String(segment.id))?.value ?? segment.value)}</strong></span>`).join('')}</div>`
    : '';
  const bar = (view.segments || []).length
    ? `<div class="entity-health-bar" title="${escapeHtml(view.summary)}">${view.segments.map(segment => `<span style="width:${width(segment.value)}%;background:${escapeHtml(segment.color || '#4b9f69')}" title="${escapeHtml(segment.label || segment.id)}"></span>`).join('')}</div>`
    : '';
  const actionRows = tokenId && editable ? ['damage', 'healing'].map(operation => {
    const config = healthOperationPresentation(operation, { ruleset: api.ruleset });
    const types = Array.isArray(config.types) ? config.types : [];
    return `<div class="entity-play-health-action" data-sheet-health-row="${operation}"><label><span>${operation === 'damage' ? '伤害' : '恢复'}</span><input type="number" min="1" step="1" value="1" data-sheet-health-amount aria-label="${operation === 'damage' ? '伤害' : '恢复'}数值"></label>${types.length ? `<select data-sheet-health-type aria-label="${operation === 'damage' ? '伤害' : '恢复'}类型">${types.map(type => `<option value="${escapeHtml(type.id)}" ${String(type.id) === String(config.defaultType) ? 'selected' : ''}>${escapeHtml(type.label || type.id)}</option>`).join('')}</select>` : ''}<button type="button" class="small-button" data-sheet-health-action="${operation}" title="${operation === 'damage' ? '施加伤害' : '恢复生命'}" aria-label="${operation === 'damage' ? '施加伤害' : '恢复生命'}">${renderUiIcon(operation === 'damage' ? 'minus' : 'plus')}</button></div>`;
  }).join('') : '';
  return `<section class="entity-section entity-health-panel" data-health-panel>
    <div class="entity-health-head"><h3>${escapeHtml(view.title || '生命系统')}${view.compactSummary ? `<span class="entity-health-compact">${escapeHtml(view.compactSummary)}</span>` : ''}</h3>${modeControl}</div>
    ${bar}
    ${legend}
    ${actionRows ? `<div class="entity-play-health-actions">${actionRows}</div><div class="entity-play-health-feedback" data-sheet-health-feedback role="status"></div>` : ''}
    ${statusText ? `<div class="entity-health-status ${view.danger ? 'is-danger' : ''}">${escapeHtml(statusText)}</div>` : ''}
    ${adjustments}
    ${view.help ? `<div class="entity-help" data-sheet-edit-only>${escapeHtml(view.help)}</div>` : ''}
    ${independentTemplate && modeControl ? '<div class="entity-help">仅影响新建棋子，现有实例的生命规则和当前生命不会改变。</div>' : ''}
  </section>`;
}

export async function applySheetHealthAction(api, { actorId, tokenId }, operation, { amount, type }) {
  const token = tokenId && api.tokens?.get?.(tokenId);
  if (!token || String(token.actorId) !== String(actorId)) throw new Error('生命操作需要有效的棋子实例');
  const actor = tokenHealthActor(api, token);
  if (!actor || !canEditHealth(api, actor, tokenId)) throw new Error('没有该棋子的生命修改权限');
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('请输入大于 0 的整数');
  const method = operation === 'damage' ? 'applyDamageToTokenIds' : operation === 'healing' ? 'applyHealingToTokenIds' : null;
  if (!method || typeof api.health?.[method] !== 'function') throw new Error('当前规则不支持此生命操作');
  const config = healthOperationPresentation(operation, { ruleset: api.ruleset });
  const kind = String(type || config.defaultType || '');
  if (config.types?.length && !config.types.some(option => String(option.id) === kind)) {
    throw new Error('当前规则没有这种生命操作类型');
  }
  return api.health[method]([String(tokenId)], { amount: value, type: kind });
}

function sheetShowsHealth(sheet, actor) {
  if (!sheet || !actor || sheet.dataset.sheetMode === 'limited' || actor.audienceRestricted === true) return false;
  const activeTab = String(sheet.querySelector('.entity-sheet-tab.active')?.dataset.sheetTab || '');
  if (activeTab === 'overview') return true;
  return activeTab === 'combat' && ['monster', 'summon'].includes(String(actor.type || ''));
}

export function createHealthSheetExtension() {
  return {
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      installStyles(documentNode);
      let enhancing = false;
      const pendingSubjects = new Set();

      function enhanceSheet(sheet) {
        if (enhancing || !sheet) return;
        const body = sheet.querySelector('.entity-sheet-body');
        if (!body) return;
        const subject = subjectFromSheet(api, sheet);
        const actor = subject?.actor;
        if (!sheetShowsHealth(sheet, actor)) {
          body.querySelector('[data-health-panel]')?.remove();
          return;
        }
        const health = resolveActorHealth(actor, api);
        if (!health) {
          body.querySelector('[data-health-panel]')?.remove();
          return;
        }
        const view = describeHealth(health, { ruleset: api.ruleset });
        const variantId = describeActorSheet(actor, actorContext(api, actor))?.currentVariantId || '';
        const pending = pendingSubjects.has(subject.tokenId);
        const signature = `${api.ruleset?.id}|${canEditTemplateHealthMode(api, actor, sheet)}|${healthSignature(subject.tokenId || actor.id, health, view, variantId)}|${sheet.dataset.sheetInteractionMode}|${canEditHealth(api, actor, subject.tokenId)}|${pending}`;
        const existing = body.querySelector('[data-health-panel]');
        if (existing?.dataset.healthSignature === signature) return;
        enhancing = true;
        try {
          existing?.remove();
          body.insertAdjacentHTML('afterbegin', renderActorHealthPanel(api, actor, { ...subject, sheet }));
          const panel = body.querySelector('[data-health-panel]');
          if (panel) {
            panel.dataset.healthSignature = signature;
            panel.dataset.healthPending = String(pending);
            panel.querySelectorAll('[data-sheet-health-action]').forEach(control => { control.disabled = pending; });
          }
        } finally {
          enhancing = false;
        }
      }

      documentNode.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-sheet-health-action]');
        if (!button) return;
        const sheet = button.closest('.entity-sheet');
        const subject = subjectFromSheet(api, sheet);
        if (!subject?.tokenId || pendingSubjects.has(subject.tokenId)) return;
        const row = button.closest('[data-sheet-health-row]');
        const panel = button.closest('[data-health-panel]');
        const feedback = panel.querySelector('[data-sheet-health-feedback]');
        pendingSubjects.add(subject.tokenId);
        panel.dataset.healthPending = 'true';
        panel.querySelectorAll('[data-sheet-health-action]').forEach(control => { control.disabled = true; });
        feedback.textContent = '正在结算…';
        try {
          await applySheetHealthAction(api, subject, button.dataset.sheetHealthAction, {
            amount: row.querySelector('[data-sheet-health-amount]')?.value,
            type: row.querySelector('[data-sheet-health-type]')?.value || '',
          });
          feedback.textContent = '已确认';
        } catch (error) {
          feedback.textContent = `未应用：${error?.message || error}`;
          api.showToast?.(feedback.textContent, 'error');
        } finally {
          pendingSubjects.delete(subject.tokenId);
          panel.dataset.healthPending = 'false';
          panel.querySelectorAll('[data-sheet-health-action]').forEach(control => { control.disabled = false; });
          queueMicrotask(enhanceSheets);
        }
      });

      function enhanceSheets() {
        for (const sheet of documentNode.querySelectorAll('.entity-sheet')) enhanceSheet(sheet);
      }

      function enhanceInspector() {
        const inspector = documentNode.querySelector('.ui-current-inspector');
        const tokenId = selectedTokenId(api);
        const firstCard = inspector?.querySelector('.ui-inspector-card');
        if (!inspector || !tokenId || !firstCard) {
          inspector?.querySelector('[data-health-mini]')?.remove();
          return;
        }
        const token = api.tokens?.get?.(tokenId);
        const health = token && !isHealthRestricted(token) && !api.tokens?.getActor?.(token.actorId)?.audienceRestricted
          ? api.health?.resolveToken?.(tokenId) : null;
        if (!health) {
          inspector.querySelector('[data-health-mini]')?.remove();
          return;
        }
        const view = describeHealth(health, { ruleset: api.ruleset });
        const signature = healthSignature(tokenId, health, view, api.ruleset?.id);
        const existing = inspector.querySelector('[data-health-mini]');
        if (existing?.dataset.healthSignature === signature) return;
        existing?.remove();
        const node = documentNode.createElement('div');
        node.className = 'ui-health-mini';
        node.dataset.healthMini = '1';
        node.dataset.healthSignature = signature;
        node.innerHTML = `<strong>生命 · ${escapeHtml(view.compactSummary || view.summary)}</strong><small>${escapeHtml(view.status)}</small>`;
        firstCard.querySelector('.ui-inspector-head')?.insertAdjacentElement('afterend', node);
      }

      documentNode.addEventListener('change', async event => {
        const select = event.target.closest?.('[data-health-mode]');
        if (select) {
          const sheet = select.closest('.entity-sheet');
          const subject = subjectFromSheet(api, sheet);
          const modes = healthModeOptions({ ruleset: api.ruleset });
          if (modes.length < 2 || !modes.some(option => String(option.id) === select.value)) return;
          if (!subject || select.disabled || subject.actorId !== select.dataset.healthMode
            || subject.tokenId !== (select.dataset.healthTokenId || null)
            || !(canEditHealth(api, subject.actor, subject.tokenId) || canEditTemplateHealthMode(api, subject.actor, sheet))) return;
          try {
            await api.health?.setMode?.(subject.actorId, select.value, { tokenId: subject.tokenId });
          } catch (error) {
            console.error('[RPGmap Health UI] mode update failed', error);
            api.showToast?.(`生命规则保存失败：${error?.message || error}`, 'error');
          } finally {
            sheet?.querySelector('[data-health-panel]')?.remove();
            queueMicrotask(() => { enhanceSheet(sheet); enhanceInspector(); });
          }
          return;
        }
        const input = event.target.closest?.('[data-health-field-id]');
        if (!input) return;
        const sheet = input.closest('.entity-sheet');
        const subject = subjectFromSheet(api, sheet);
        if (!subject || input.disabled || subject.actorId !== input.dataset.healthActorId
          || subject.tokenId !== (input.dataset.healthTokenId || null)
          || !canEditHealth(api, subject.actor, subject.tokenId)) return;
        const health = resolveActorHealth(subject.actor, api);
        const field = health ? describeHealth(health, { ruleset: api.ruleset }).fields?.find(item => String(item.id) === String(input.dataset.healthFieldId)) : null;
        if (!field || typeof field.operation !== 'function') return;
        const numeric = Math.floor(Number(input.value));
        const floor = Number.isFinite(Number(field.min)) ? Number(field.min) : 0;
        const value = Math.max(floor, Number.isFinite(numeric) ? numeric : floor);
        try {
          await api.health?.performActorOperation?.(subject.actorId, field.operation(value), { tokenId: subject.tokenId });
        } catch (error) {
          console.error('[RPGmap Health UI] runtime update failed', error);
        } finally {
          queueMicrotask(() => { enhanceSheet(sheet); enhanceInspector(); });
        }
      });

      const observer = new MutationObserver(records => {
        if (mutationTouches(records, '.entity-sheet')) queueMicrotask(enhanceSheets);
        if (mutationTouches(records, '.ui-current-inspector')) queueMicrotask(enhanceInspector);
      });
      observer.observe(documentNode.body, { childList: true, subtree: true });
      api.selection?.subscribe?.(() => queueMicrotask(enhanceInspector));
      api.on('state:import', () => queueMicrotask(() => { enhanceSheets(); enhanceInspector(); }));
      api.on('state:commit', () => queueMicrotask(() => { enhanceSheets(); enhanceInspector(); }));
      api.on('health:change', () => queueMicrotask(() => { enhanceSheets(); enhanceInspector(); }));
      api.on('multiplayer:capabilities', () => queueMicrotask(() => { enhanceSheets(); enhanceInspector(); }));
      queueMicrotask(() => { enhanceSheets(); enhanceInspector(); });
    },
  };
}
