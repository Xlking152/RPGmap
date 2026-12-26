import { checkCard } from '../rule-cards/data.js';
import { modal } from './cards/detail.js';
import { downloadCardPack } from './cards/download.js';
import { openCardJson } from './cards/exchange.js';
import { passivePreview } from './cards/passive-preview.js';
import { button, field, select, passiveFields } from './cards/fields.js';
import { createActiveCardForm } from './active-card-form.js';

// Only for an existing v1 passive or v2 custom action. Saving must retain
// its original id and compare the exact previous data at approval time.
export function openRuleCardDialog({api,actor,service,feature,effects,documentNode:doc = document,
  requiresApproval,onSave,onPack,activeCard}) {
  const active = activeCard?.type === 'ability';
  checkCard(active || feature?.ruleCard,'请选择已有的规则卡');
  const packs = service.pack;
  const previous = active ? activeCard : service.export(feature);
  const dialog = modal(doc,'编辑规则卡 · ' + previous.name,`<section class="rc-body">
    <div class="rc-stack" data-form></div>
    <div data-scenario></div>
    <div data-status role="status"></div><div data-error role="alert" hidden></div>
    <div class="rc-actions">${button('json','JSON 与文件') + button('export','导出') +
      button('save',requiresApproval ? '加入审批草稿' : '保存修改','primary')}</div>
  </section>`,'rc-review',api);
  const form = dialog.querySelector('[data-form]');
  const scenario = passivePreview(dialog.querySelector('[data-scenario]'),service,actor,effects,feature?.id);
  const save = dialog.querySelector('[data-rc=save]');
  const status = dialog.querySelector('[data-status]'), alert = dialog.querySelector('[data-error]');
  let read, trial, file, busy = false;
  const error = message => { alert.hidden = !message; alert.textContent = message; };
  function update() {
    try {
      if (active) {
        trial = packs.preview(actor,packs.wrap([read()]),{expected:previous,effects});
        file = trial.pack;
        status.textContent = trial.rows[0].detail;
      } else {
        trial = service.parse(read(),actor);
        file = packs.wrap([packs.asPassive(trial)]);
        scenario(trial);
        status.textContent = service.describe(trial,actor);
      }
      error('');
    } catch (err) {
      file = trial = null;
      error(err.message);
      scenario(null);
      status.textContent = '';
    }
    dialog.querySelector('[data-rc=export]').disabled = !file;
    save.disabled = !trial || busy || active && !trial.changed;
  }
  function display(card) {
    if (active) {
      const host = doc.createElement('div');
      form.replaceChildren(host);
      const editor = createActiveCardForm(host,packs.active,actor,{original:previous,onChange:update,ruleset:api?.ruleset});
      editor.show(card);
      read = editor.get;
    } else {
      const items = new Map(actor.system.inventory?.map(i=>[i.id,i.name]) || []);
      if (card.itemId && !items.has(card.itemId)) items.set(card.itemId,'找不到物品 · ' + card.itemId);
      form.innerHTML = field('名称','name',card.name) +
        select('启用状态','enabled',[['yes','启用'],['no','停用']],card.enabled ? 'yes' : 'no') +
        '<div data-passive class="rc-stack"></div>' +
        select('绑定物品','equipment',[['','不绑定物品，手动启用'],...items],card.itemId);
      const {name,source,when,changes} = card;
      const get = passiveFields(form.querySelector('[data-passive]'),service,actor,{source,when,changes},update,true);
      const input = k => form.querySelector('[data-field="' + k + '"]');
      read = () => {
        const part = get(), itemId = input('equipment').value;
        input('equipment').parentElement.hidden = part.source !== 'item';
        return {version:1,ruleset:packs.ruleset,...part,name:input('name').value,enabled:input('enabled').value==='yes',
          ...(part.source === 'item' && itemId && {itemId})};
      };
      for (const key of ['name','enabled','equipment']) input(key).oninput = update;
    }
    update();
  }
  dialog.onclick = async e => {
    const cmd = e.target.dataset.rc;
    if (busy) return;
    if (cmd === 'export' && file) downloadCardPack(file,doc);
    if (cmd === 'json') openCardJson(doc,file, text => {
      const data = packs.parse(text,actor);
      const one = data.cards.length === 1 && data.cards[0];
      checkCard(one && (active ? one.type === 'ability' : one.mode === 'passive' && !one.ref),'请选择同类型的单张规则卡');
      if (active) {
        packs.preview(actor,data,{expected:previous,effects});
        display(one);
      } else {
        const {mode,...body} = one;
        display({version:1,ruleset:packs.ruleset,...body});
      }
    },api);
    if (cmd !== 'save' || save.disabled) return;
    save.disabled = busy = true;
    try {
      const ok = active ? await onPack(packs.operation(file,{expected:previous}),trial) :
        await onSave(trial,feature.id,previous);
      if (ok) dialog.close();
      else error('请检查权限和角色是否已发生变化');
    } catch (err) { error(err.message); }
    finally { busy = save.disabled = false; }
  };
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  display(previous);
  return dialog;
}
