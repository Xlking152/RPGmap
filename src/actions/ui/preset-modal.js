import { escapeHtml } from '../../ui/html.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import {
  duplicateActionWithNewId,
  parseActionsImportJson,
  serializeActionsJson,
  summarizeActionCard,
} from './io.js';

function presetRowHtml(action, { source, unit, canRemoveWorld = false }) {
  const summary = summarizeActionCard(action, unit);
  return `<div class="rpg-action-preset-item" data-preset-source="${escapeHtml(source)}" data-preset-id="${escapeHtml(action.id)}">
    <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
      ${renderIconBadge(action, { size: 28, variant: 'action' })}
      <div class="rpg-action-preset-copy">
        <strong>${escapeHtml(action.name)} <span class="rpg-action-badge">${escapeHtml(summary.categoryLabel)}</span></strong>
        <small>${escapeHtml([summary.rangeText, summary.targetingLabel, summary.checkLabel, summary.effectSummary].filter(Boolean).join(' · '))}</small>
      </div>
    </div>
    <div class="rpg-action-preset-btns">
      <button type="button" class="small-button primary" data-preset-add="${escapeHtml(action.id)}" data-preset-source="${escapeHtml(source)}">添加到角色</button>
      ${source === 'world' && canRemoveWorld ? `<button type="button" class="small-button danger" data-preset-remove-world="${escapeHtml(action.id)}">删除</button>` : ''}
    </div>
  </div>`;
}

export function openActionPresetModal({
  documentNode = document,
  rulesetPresets = [],
  worldActions = [],
  actorActions = [],
  unit = 'm',
  isGm = false,
  onAddActions,
  onRemoveWorldAction,
} = {}) {
  const backdrop = documentNode.createElement('div');
  backdrop.className = 'rpg-action-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  const renderContent = () => {
    const presetHtml = rulesetPresets.length
      ? rulesetPresets.map(action => presetRowHtml(action, { source: 'ruleset', unit })).join('')
      : '<div class="entity-empty">规则包暂无内置预设</div>';
    const worldHtml = worldActions.length
      ? worldActions.map(action => presetRowHtml(action, { source: 'world', unit, canRemoveWorld: isGm })).join('')
      : '<div class="entity-empty">世界共享库暂无自定义技能</div>';
    backdrop.innerHTML = `<div class="rpg-action-editor">
      <header class="rpg-action-modal-head">
        <h3>技能预设库与 JSON 导入/导出</h3>
        <button type="button" class="small-button" data-preset-close>关闭</button>
      </header>
      <div class="rpg-action-editor-body">
        <fieldset class="rpg-action-group">
          <legend>规则包内置预设</legend>
          <div class="rpg-action-preset-list">${presetHtml}</div>
        </fieldset>
        <fieldset class="rpg-action-group">
          <legend>世界共享技能库</legend>
          <div class="rpg-action-preset-list">${worldHtml}</div>
        </fieldset>
        <fieldset class="rpg-action-group">
          <legend>JSON 导入 / 导出</legend>
          <label class="field"><span>粘贴单条或批量 JSON</span><textarea rows="5" data-preset-json-input placeholder='{"id":"my-skill","name":"自定义技能",...}'></textarea></label>
          <div class="button-row">
            <button type="button" class="small-button primary" data-preset-import-json>导入到角色卡</button>
            <button type="button" class="small-button" data-preset-export-actor>导出角色技能 JSON</button>
            <input type="file" accept="application/json,.json" data-preset-file hidden>
            <button type="button" class="small-button" data-preset-upload-file>读取 JSON 文件</button>
          </div>
          <div class="rpg-action-error" data-preset-error role="alert" hidden></div>
        </fieldset>
      </div>
    </div>`;
  };
  renderContent();
  documentNode.body.append(backdrop);

  const existingIds = new Set(actorActions.map(item => String(item.id)));
  const close = () => {
    documentNode.removeEventListener('keydown', onKeydown);
    backdrop.remove();
  };
  const onKeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  documentNode.addEventListener('keydown', onKeydown);

  const showError = msg => {
    const box = backdrop.querySelector('[data-preset-error]');
    if (!box) return;
    box.hidden = !msg;
    box.textContent = msg || '';
  };

  backdrop.addEventListener('click', async event => {
    if (event.target === backdrop || event.target.closest('[data-preset-close]')) {
      close();
      return;
    }
    const addBtn = event.target.closest('[data-preset-add]');
    if (addBtn) {
      const source = addBtn.dataset.presetSource;
      const id = addBtn.dataset.presetAdd;
      const list = source === 'world' ? worldActions : rulesetPresets;
      const match = list.find(item => String(item.id) === String(id));
      if (!match) return;
      addBtn.disabled = true;
      try {
        const clone = existingIds.has(String(match.id))
          ? duplicateActionWithNewId(match, existingIds)
          : structuredClone(match);
        await onAddActions?.([clone]);
        existingIds.add(String(clone.id));
        addBtn.textContent = '已添加';
      } catch (error) {
        addBtn.disabled = false;
        showError(`添加失败：${error?.message || error}`);
      }
      return;
    }
    const removeBtn = event.target.closest('[data-preset-remove-world]');
    if (removeBtn) {
      const id = removeBtn.dataset.presetRemoveWorld;
      try {
        await onRemoveWorldAction?.(id);
        worldActions = worldActions.filter(item => String(item.id) !== String(id));
        renderContent();
      } catch (error) {
        showError(`删除失败：${error?.message || error}`);
      }
      return;
    }
    if (event.target.closest('[data-preset-upload-file]')) {
      backdrop.querySelector('[data-preset-file]')?.click();
      return;
    }
    if (event.target.closest('[data-preset-export-actor]')) {
      const json = serializeActionsJson(actorActions);
      const textarea = backdrop.querySelector('[data-preset-json-input]');
      if (textarea) textarea.value = json;
      try {
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = documentNode.createElement('a');
        a.href = url;
        a.download = 'rpgmap-actions.json';
        a.click();
        URL.revokeObjectURL(url);
      } catch {}
      return;
    }
    if (event.target.closest('[data-preset-import-json]')) {
      const text = backdrop.querySelector('[data-preset-json-input]')?.value || '';
      const result = parseActionsImportJson(text);
      if (!result.valid) {
        showError(result.errors.join('；'));
        return;
      }
      showError('');
      try {
        const toAdd = result.actions.map(item => (
          existingIds.has(String(item.id))
            ? duplicateActionWithNewId(item, existingIds)
            : item
        ));
        toAdd.forEach(item => existingIds.add(String(item.id)));
        await onAddActions?.(toAdd);
        close();
      } catch (error) {
        showError(`导入失败：${error?.message || error}`);
      }
    }
  });

  backdrop.addEventListener('change', async event => {
    if (!event.target.matches('[data-preset-file]')) return;
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const textarea = backdrop.querySelector('[data-preset-json-input]');
    if (textarea) textarea.value = text;
    event.target.value = '';
  });

  return { close };
}
