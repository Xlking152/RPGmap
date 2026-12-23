import { escapeHtml } from './html.js';

const STYLE_ID = 'rpgmap-input-dialog-style';

function installDialogStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpg-dialog-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: grid;
      place-items: center;
      background: rgba(15, 23, 42, 0.45);
      backdrop-filter: blur(2px);
      padding: 16px;
    }
    .rpg-dialog-card {
      width: min(420px, 100%);
      border-radius: 12px;
      border: 1px solid var(--ui-line, #cbd5e1);
      background: var(--ui-surface, #ffffff);
      color: var(--ui-ink, #1e293b);
      box-shadow: 0 18px 48px rgba(15, 23, 42, 0.28);
      padding: 16px 18px;
      display: grid;
      gap: 12px;
      font-family: inherit;
    }
    .rpg-dialog-card h3 {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
    }
    .rpg-dialog-msg {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
      color: var(--ui-muted, #475569);
      white-space: pre-line;
    }
    .rpg-dialog-input {
      width: 100%;
      box-sizing: border-box;
      padding: 8px 10px;
      border-radius: 7px;
      border: 1px solid var(--ui-line, #cbd5e1);
      background: var(--ui-surface-2, #f8fafc);
      color: var(--ui-ink, #1e293b);
      font: inherit;
      font-size: 13px;
    }
    .rpg-dialog-input:focus {
      outline: 2px solid var(--ui-accent, #087e85);
      outline-offset: 1px;
    }
    .rpg-dialog-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
      padding-top: 4px;
    }
    .rpg-dialog-actions button {
      padding: 6px 14px;
      border-radius: 7px;
      border: 1px solid var(--ui-line, #cbd5e1);
      background: var(--ui-surface, #ffffff);
      color: var(--ui-ink, #1e293b);
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .rpg-dialog-actions button.primary {
      background: var(--ui-accent, #087e85);
      border-color: var(--ui-accent, #087e85);
      color: #ffffff;
    }
    .rpg-dialog-actions button.danger {
      background: #dc2626;
      border-color: #dc2626;
      color: #ffffff;
    }
  `;
  documentNode.head.append(style);
}

/**
 * Electron-safe in-app text input dialog (replaces unsupported window.prompt()).
 * Resolves to the entered string on confirm, or null on cancel.
 */
export function openInputDialog(documentNode, {
  title = '输入',
  message = '',
  defaultValue = '',
  placeholder = '',
  confirmLabel = '确定',
  cancelLabel = '取消',
  danger = false,
  inputType = 'text',
} = {}) {
  if (!documentNode?.body?.append) {
    return Promise.resolve(defaultValue ?? '');
  }
  installDialogStyles(documentNode);
  return new Promise(resolve => {
    const backdrop = documentNode.createElement('div');
    backdrop.className = 'rpg-dialog-backdrop';
    backdrop.dataset.rpgInputDialog = 'true';
    backdrop.innerHTML = `<form class="rpg-dialog-card" role="dialog" aria-modal="true">
      <h3>${escapeHtml(title)}</h3>
      ${message ? `<p class="rpg-dialog-msg">${escapeHtml(message)}</p>` : ''}
      <input class="rpg-dialog-input" type="${escapeHtml(inputType)}" value="${escapeHtml(String(defaultValue ?? ''))}" placeholder="${escapeHtml(placeholder)}">
      <div class="rpg-dialog-actions">
        <button type="button" data-dialog-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="submit" class="${danger ? 'danger' : 'primary'}" data-dialog-confirm>${escapeHtml(confirmLabel)}</button>
      </div>
    </form>`;

    const form = backdrop.querySelector('form');
    const input = backdrop.querySelector('input');
    const cancelBtn = backdrop.querySelector('[data-dialog-cancel]');

    let settled = false;
    function finish(val) {
      if (settled) return;
      settled = true;
      documentNode.removeEventListener('keydown', onKeydown, true);
      backdrop.remove();
      resolve(val);
    }

    function onKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    }

    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) finish(null);
    });
    cancelBtn?.addEventListener('click', () => finish(null));
    form?.addEventListener('submit', event => {
      event.preventDefault();
      finish(String(input?.value ?? ''));
    });

    documentNode.addEventListener('keydown', onKeydown, true);
    documentNode.body.append(backdrop);
    try {
      input?.focus?.();
      input?.select?.();
    } catch { /* ignore headless focus errors */ }
  });
}

/**
 * Electron-safe in-app confirmation dialog.
 * Resolves to true on confirm, false on cancel.
 */
export function openConfirmDialog(documentNode, {
  title = '确认操作',
  message = '',
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  signal,
} = {}) {
  if (signal?.aborted) return Promise.resolve(false);
  if (!documentNode?.body?.append) {
    const fn = documentNode?.defaultView?.confirm || globalThis.confirm;
    return Promise.resolve(typeof fn === 'function' ? Boolean(fn(message || title)) : true);
  }
  installDialogStyles(documentNode);
  return new Promise(resolve => {
    const backdrop = documentNode.createElement('div');
    backdrop.className = 'rpg-dialog-backdrop';
    backdrop.dataset.rpgConfirmDialog = 'true';
    backdrop.innerHTML = `<div class="rpg-dialog-card" role="dialog" aria-modal="true">
      <h3>${escapeHtml(title)}</h3>
      ${message ? `<p class="rpg-dialog-msg">${escapeHtml(message)}</p>` : ''}
      <div class="rpg-dialog-actions">
        <button type="button" data-dialog-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="${danger ? 'danger' : 'primary'}" data-dialog-confirm>${escapeHtml(confirmLabel)}</button>
      </div>
    </div>`;

    const cancelBtn = backdrop.querySelector('[data-dialog-cancel]');
    const confirmBtn = backdrop.querySelector('[data-dialog-confirm]');

    let settled = false;
    const onAbort = () => finish(false);
    function finish(val) {
      if (settled) return;
      signal?.removeEventListener('abort', onAbort);
      settled = true;
      documentNode.removeEventListener('keydown', onKeydown, true);
      backdrop.remove();
      resolve(val);
    }

    function onKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    }

    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) finish(false);
    });
    cancelBtn?.addEventListener('click', () => finish(false));
    confirmBtn?.addEventListener('click', () => finish(true));
    signal?.addEventListener('abort', onAbort, { once: true });

    documentNode.addEventListener('keydown', onKeydown, true);
    documentNode.body.append(backdrop);
    try { confirmBtn?.focus?.(); } catch { /* ignore */ }
  });
}

const DEFAULT_DISPOSITION_BY_TYPE = Object.freeze({
  pc: 'friendly',
  summon: 'friendly',
  npc: 'neutral',
  monster: 'hostile',
});

/**
 * Electron-safe dialog for choosing Actor type + disposition when creating or importing a character.
 * For import mode, `onPickSource({ actorType, disposition, format })` runs synchronously inside the
 * trusted button click handler so file pickers are never blocked by Edge/Chrome.
 */
export function openActorClassificationDialog(documentNode, {
  mode = 'new',
  title = mode === 'import' ? '导入角色卡' : '新建角色',
  defaultName = '',
  defaultType = 'pc',
  defaultDisposition = null,
  allowGuidedCreation = false,
  allowXlsx = true,
  allowJson = true,
  onPickSource = null,
} = {}) {
  const safeType = DEFAULT_DISPOSITION_BY_TYPE[defaultType] ? defaultType : 'pc';
  const safeDisp = ['friendly', 'neutral', 'hostile'].includes(defaultDisposition)
    ? defaultDisposition
    : DEFAULT_DISPOSITION_BY_TYPE[safeType];
  if (!documentNode?.body?.append) {
    return Promise.resolve({ name: defaultName, actorType: safeType, disposition: safeDisp, format: allowXlsx ? 'xlsx' : 'json' });
  }
  installDialogStyles(documentNode);
  return new Promise(resolve => {
    const backdrop = documentNode.createElement('div');
    backdrop.className = 'rpg-dialog-backdrop';
    backdrop.dataset.rpgActorClassDialog = 'true';
    const isImport = mode === 'import';
    const nameField = isImport
      ? ''
      : `<label style="display:grid;gap:4px;font-size:12px;color:var(--ui-muted,#475569);"><span>角色名称（可选）</span><input class="rpg-dialog-input" type="text" name="name" maxlength="80" value="${escapeHtml(defaultName)}" placeholder="留空则使用默认名称"></label>`;
    const actionsHtml = isImport
      ? `<button type="button" data-dialog-cancel>取消</button>${allowXlsx ? '<button type="button" class="primary" data-dialog-pick="xlsx">选择 XLSX 表格</button>' : ''}${allowJson ? '<button type="button" class="primary" data-dialog-pick="json">选择 JSON 卡片</button>' : ''}`
      : '<button type="button" data-dialog-cancel>取消</button>'+
        (allowGuidedCreation?'<button type="button" data-dialog-blank>空白卡</button>':'')+
        '<button type="submit" class="primary" data-dialog-confirm>创建角色</button>';
    backdrop.innerHTML = `<form class="rpg-dialog-card" role="dialog" aria-modal="true">
      <h3>${escapeHtml(title)}</h3>
      ${nameField}
      <label style="display:grid;gap:4px;font-size:12px;color:var(--ui-muted,#475569);">
        <span>角色类型</span>
        <select class="rpg-dialog-input" name="actorType" data-dialog-actor-type>
          <option value="pc"${safeType === 'pc' ? ' selected' : ''}>玩家 / 友方（PC）</option>
          <option value="npc"${safeType === 'npc' ? ' selected' : ''}>中立 NPC</option>
          <option value="monster"${safeType === 'monster' ? ' selected' : ''}>敌方怪物</option>
          <option value="summon"${safeType === 'summon' ? ' selected' : ''}>友方召唤物</option>
        </select>
      </label>
      <label style="display:grid;gap:4px;font-size:12px;color:var(--ui-muted,#475569);">
        <span>阵营倾向（影响友伤判定与敌我识别）</span>
        <select class="rpg-dialog-input" name="disposition" data-dialog-disposition>
          <option value="friendly"${safeDisp === 'friendly' ? ' selected' : ''}>友方（friendly）</option>
          <option value="neutral"${safeDisp === 'neutral' ? ' selected' : ''}>中立（neutral）</option>
          <option value="hostile"${safeDisp === 'hostile' ? ' selected' : ''}>敌方（hostile）</option>
        </select>
      </label>
      <div class="rpg-dialog-actions">${actionsHtml}</div>
    </form>`;

    const form = backdrop.querySelector('form');
    const typeSelect = backdrop.querySelector('[data-dialog-actor-type]');
    const dispSelect = backdrop.querySelector('[data-dialog-disposition]');
    const blankBtn = backdrop.querySelector('[data-dialog-blank]');
    function refreshCreateMode() {
      if (!blankBtn) return;
      const guided = typeSelect.value==='pc';
      blankBtn.hidden=!guided;
      blankBtn.style.display=guided?'':'none';
      backdrop.querySelector('[data-dialog-confirm]').textContent=guided?'一级建卡向导':'创建角色';
    }
    refreshCreateMode();
    blankBtn?.addEventListener('click',()=>finish(readSelection()));
    const nameInput = backdrop.querySelector('input[name="name"]');
    const cancelBtn = backdrop.querySelector('[data-dialog-cancel]');

    typeSelect?.addEventListener('change', () => {
      const nextDisp = DEFAULT_DISPOSITION_BY_TYPE[typeSelect.value] || 'neutral';
      if (dispSelect) dispSelect.value = nextDisp;
      refreshCreateMode();
    });

    let settled = false;
    function finish(val) {
      if (settled) return;
      settled = true;
      documentNode.removeEventListener('keydown', onKeydown, true);
      backdrop.remove();
      resolve(val);
    }

    function readSelection(format = null) {
      const actorType = DEFAULT_DISPOSITION_BY_TYPE[typeSelect?.value] ? typeSelect.value : safeType;
      const disposition = ['friendly', 'neutral', 'hostile'].includes(dispSelect?.value)
        ? dispSelect.value
        : DEFAULT_DISPOSITION_BY_TYPE[actorType];
      return {
        name: String(nameInput?.value ?? '').trim(),
        actorType,
        disposition,
        ...(format ? { format } : {}),
      };
    }

    function onKeydown(event) {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    }

    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) finish(null);
      const pickBtn = event.target.closest?.('[data-dialog-pick]');
      if (pickBtn) {
        const selection = readSelection(pickBtn.dataset.dialogPick);
        if (typeof onPickSource === 'function') onPickSource(selection);
        finish(selection);
      }
    });
    cancelBtn?.addEventListener('click', () => finish(null));
    form?.addEventListener('submit', event => {
      event.preventDefault();
      if (isImport) return;
      const selection=readSelection();
      if (allowGuidedCreation && selection.actorType==='pc') selection.guided=true;
      finish(selection);
    });

    documentNode.addEventListener('keydown', onKeydown, true);
    documentNode.body.append(backdrop);
    try { (nameInput || typeSelect)?.focus?.(); } catch { /* ignore */ }
  });
}
