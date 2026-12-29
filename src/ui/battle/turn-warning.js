import { readRuntimeState } from '../../engine/state-access.js';
import { inspectTurnAction } from '../../combat/action-budget.js';
import { openDeckEditor, esc } from './dialog.js';

export function inspectAction(api, tokenId, kind = 'standard', meleeTargetId) {
  if (!api.ruleset?.combat?.actionBudget || !tokenId) return null;
  return inspectTurnAction(readRuntimeState(api), tokenId, kind, { ruleset: api.ruleset, mapPackage: api.mapPackage, meleeTargetId });
}

export function actionLabel(cost) {
  if (!cost) return '';
  const converted = cost.slots[0] === 'standard' && ['move','swift'].includes(cost.kind);
  return converted ? '标准转' + cost.label : cost.reactionRound ? '直觉动作 · 预占下次迅捷' : cost.label;
}

export async function confirmActionCost(api, tokenId, kind, name, meleeTargetId, groundReview=false) {
  const cost = inspectAction(api, tokenId, kind, meleeTargetId);
  if (!cost?.warning) return {};
  const needsReview = () => groundReview || readRuntimeState(api).preferences?.worldV2?.settings?.combatResolutionMode === 'gm-review';
  const review = needsReview();
  const confirmed = await new Promise(resolve => {
    const doc = api.map?.getContainer?.()?.ownerDocument || globalThis.document;
    if (!doc?.body) return resolve(false);
    const editor = openDeckEditor(doc, { title:'动作不足', glyph:'clock', ruleTitle:'第 ' + cost.round + ' 轮',
      subtitle:name, ok:review ? '强制提交审批' : '强制执行', cancelLabel:'返回', nested:true,
      onSubmit:() => { resolve(true); return true; }, onClose:() => resolve(false) });
    editor.dialog.dataset.turnWarning = '';
    editor.area.innerHTML = `<div class="bd-panel"><strong class="bd-danger">${esc(cost.warning)}</strong>
      <div class="bd-heading">本次使用「${esc(name)}」需要${esc(cost.label)}。</div>
      <p class="bd-note">继续会在战报中标记超额，${review ? '等待 GM 审批后生效' : 'GM 可以撤回'}。${groundReview ? '批准后消耗法术位。' : '法术位、弹药等仍按原规则消耗。'}</p></div>`;
    editor.dialog.querySelector('footer [data-bd-cancel]').focus();
  });
  if (!confirmed) throw Object.assign(new Error('已取消强制执行，未消耗动作或资源'), { code:'turn_cancelled' });
  const current = inspectAction(api, tokenId, kind, meleeTargetId);
  if (current?.combatId !== cost.combatId || current.round !== cost.round || current.warning !== cost.warning ||
      review !== needsReview())
    throw new Error('回合或动作余量已变化，请重新确认');
  return { forceTurnAction:true };
}
