import { escapeHtml as esc } from '../html.js';
import { CARD_COLLECTION_BYTES, CARD_FILE_BYTES, checkCard, checkCollectionSize, stringifyCardFile } from '../../rule-cards/data.js';
import { button } from './inputs.js';
import { modal } from './detail.js';
import { downloadCardPack } from './download.js';
import { mergeDefinitions } from '../../rule-cards/library.js';

// Put dependent packs in the same preview. Merge volumes by identity before
// the user filters anything so duplicate rows cannot hide a conflict.
// Keep a single file as text so legacy readers and the text recovery path work.
export async function readCardBatch(files, library, actor) {
  let size = 0;
  for (const file of files) {
    checkCard(file.size <= CARD_FILE_BYTES,'单个文件超过 1 MiB，请先分包');
    checkCard((size += file.size) <= CARD_COLLECTION_BYTES,'一次最多读取 8 MiB，请分批导入');
  }
  if (files.length === 1) return [await files[0].text()];
  const groups = new Map();
  for (const file of files) {
    const part = library.parse(await file.text(),actor);
    checkCard(part.packId,'旧版文件请逐个导入');
    groups.set(part.packId,mergeDefinitions(groups.get(part.packId),part));
    checkCard(groups.size <= 64,'一次最多导入 64 个来源，请分批导入');
  }
  const packs = [...groups.values()];
  checkCollectionSize(packs);
  return packs;
}

export async function readCardVolumes(files, library, actor) {
  const packs = await readCardBatch(files,library,actor);
  checkCard(packs.length === 1,'制卡页一次编辑一个包。多个来源请从合集库一起导入。');
  return packs[0];
}

export function openCardJson(doc, file, read, api) {
  const original = file ? stringifyCardFile(file) : '';
  const dialog = modal(doc,'规则卡 JSON',`<section class="rc-body rc-stack">
    <textarea aria-label="规则卡 JSON" rows="14" spellcheck="false"></textarea>
    <input hidden type="file" accept="application/json,.json">
    <div data-error role="alert" hidden></div>
    <div class="rc-actions">${button('file','读取文件') + button('reset','还原') +
      button('copy','复制 JSON') + button('load','读取并校验','primary')}</div>
  </section>`,'rc-review',api);
  const text = dialog.querySelector('textarea'), input = dialog.querySelector('input');
  const error = message => {
    dialog.querySelector('[data-error]').textContent = message;
    dialog.querySelector('[data-error]').hidden = !message;
  };
  const reset = () => { text.value = original; };
  reset();
  input.onchange = async () => {
    const [f] = input.files;
    input.value = '';
    if (!f) return;
    try {
      checkCard(f.size <= CARD_FILE_BYTES,'文件超过 1 MiB，请先分包');
      text.value = await f.text();
      error('');
    } catch (err) { error(err.message); }
  };
  dialog.onclick = async e => {
    const cmd = e.target.dataset.rc;
    error('');
    if (cmd === 'file') return input.click();
    if (cmd === 'reset') return reset();
    if (cmd === 'copy') {
      try { await doc.defaultView.navigator.clipboard.writeText(text.value); e.target.textContent = '已复制'; }
      catch { text.select(); error('已选中，请按 Ctrl+C 复制'); }
    }
    if (cmd === 'load') {
      try { if (await read(text.value) !== false) dialog.close(); }
      catch (err) { error(err.message); }
    }
  };
  text.focus();
  return dialog;
}

// Preserve exact v1/v2 semantics, including instance ids and references that
// depend on the particular actor. Never publish character bindings by default.
export function reviewLegacy(doc,{api,library,actor,file,approval,stage,commit}) {
  const cards = file.cards;
  const selected = new Set(cards.map((_,i)=>i));
  const dialog = modal(doc,'导入已有卡包 · ' + actor.name,`<div class="rc-body rc-stack">
    <p>沿用原卡的角色绑定。取消勾选可移出冲突项。</p>
    <div data-rows class="rc-stack"></div><div role="alert" data-error hidden></div>
    <div class="rc-actions">${button('download','导出所选') + button('confirm',stage ? '加入审批草稿' : approval ? '提交审批' : '导入所选','primary')}</div>
  </div>`,'rc-review',api);
  const get = key => dialog.querySelector('[data-rc="' + key + '"]');
  const error = dialog.querySelector('[data-error]');
  let plan, subset, busy = false;
  function show() {
    plan = null;
    error.hidden = true;
    subset = {...file,cards:cards.filter((_,i)=>selected.has(i))};
    if (selected.size) {
      try { plan = library.preview(actor,subset); }
      catch (err) { error.textContent = err.message; error.hidden = false; }
    }
    let n = 0;
    dialog.querySelector('[data-rows]').innerHTML = cards.map((c,i) => {
      const on = selected.has(i), row = on && plan?.rows[n++];
      return `<label class="rc-row"><input type="checkbox" data-legacy="${i}" ${on ? 'checked' : ''}>
        ${esc(row?.name || c.name || c.ref)} ${row ? esc([row.disposition === 'skip' ? '跳过' : '新增',
          row.detail,...row.notes].join(' · ')) : ''}</label>`;
    }).join('');
    get('confirm').disabled = !plan?.changed;
    get('download').disabled = !selected.size;
  }
  dialog.onchange = event => {
    if (busy) return;
    const i = Number(event.target.dataset.legacy);
    if (event.target.checked) selected.add(i); else selected.delete(i);
    show();
  };
  get('download').onclick = () => downloadCardPack(subset,doc,undefined,api);
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  get('confirm').onclick = async () => {
    if (busy || !plan?.changed) return;
    busy = true;
    for (const input of dialog.querySelectorAll('button,input')) input.disabled = true;
    try { if (await commit(plan) !== false) dialog.close(); }
    catch (err) { error.textContent = err.message; error.hidden = false; }
    finally {
      busy = false;
      for (const input of dialog.querySelectorAll('button,input')) input.disabled = false;
    }
  };
  show();
  return dialog;
}
