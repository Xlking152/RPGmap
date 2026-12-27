import { DOCUMENT_BATCH_LIMIT } from '../../documents/protocol.js';
import { modal } from '../../ui/cards/detail.js';
import { parseActionsImportJson } from './io.js';

export function openActionJsonImport({ api, documentNode, actorName, currentActions, onAddActions }) {
  const dialog = modal(documentNode, `导入动作 JSON · ${actorName}`, `<section class="rc-body">
    <label>粘贴单条动作、数组或导出的动作 JSON
      <textarea data-action-json spellcheck="false" autofocus></textarea>
    </label>
    <small class="rc-small">每次最多 ${DOCUMENT_BATCH_LIMIT} 条。编号重复的动作会另存为副本，保留原动作。</small>
    <input type="file" accept="application/json,.json" hidden>
    <div role="alert" hidden></div>
    <div class="rc-row rc-footer">
      <button type="button" data-action-read>读取 JSON 文件</button>
      <button type="button" data-act="save">导入到角色卡</button>
    </div>
  </section>`, '', api);
  const text = dialog.querySelector('textarea');
  const file = dialog.querySelector('input');
  const read = dialog.querySelector('[data-action-read]');
  const save = dialog.querySelector('[data-act=save]');
  const error = dialog.querySelector('[role=alert]');
  const busy = value => { read.disabled = save.disabled = text.readOnly = value; };
  const report = message => {
    error.hidden = !message;
    error.textContent = message;
  };
  read.onclick = () => file.click();
  file.onchange = async () => {
    const source = file.files?.[0];
    file.value = '';
    if (!source || !dialog.open) return;
    busy(true);
    report('');
    try {
      const data = await source.text();
      if (dialog.open) text.value = data;
    } catch (err) {
      report(`读取失败：${err.message}`);
    } finally {
      busy(false);
    }
  };
  save.onclick = async () => {
    if (!dialog.open || save.disabled) return;
    busy(true);
    report('');
    try {
      const result = parseActionsImportJson(text.value, {
        existingActions: currentActions(), maxActions: DOCUMENT_BATCH_LIMIT,
      });
      if (!result.valid) return report(result.errors.join('；'));
      await onAddActions(result.actions);
      dialog.close();
    } catch (err) {
      report(`导入失败：${err.message}`);
    } finally {
      busy(false);
    }
  };
  return dialog;
}
