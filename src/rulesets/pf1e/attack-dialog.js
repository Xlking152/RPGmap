import { escapeHtml } from '../../ui/html.js';
import { planAttack } from './attack-planning.js';

function render({ action, weaponDamageTypes, canFlurry, canLethal, canVital, offhands, criticalFeats }) {
  const melee = action.category === 'attack' && action.check?.attackType === 'melee';
  const ranged = action.category === 'attack' && action.check?.attackType === 'ranged';
  return `
      ${melee ? `<label class="field"><span>武器持用</span><select name="hand">
        <option value="">按武器默认</option><option value="main">主手</option><option value="two">双手</option><option value="off">副手</option>
      </select></label>` : ''}
      ${weaponDamageTypes.length ? `<label class="field"><span>本次伤害类型</span><select name="weaponDamageType">
        ${weaponDamageTypes.map(type => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join('')}
      </select></label>` : ''}
      ${(melee && action.id !== 'pf1e-power-attack') || ranged ? `<label class="field"><span>${melee ? '猛力攻击' : '致命瞄准'}</span>
        <select name="${melee ? 'powerAttack' : 'deadlyAim'}"><option value="">按角色卡</option>
        <option value="on">本次开启（按 BAB 计算）</option><option value="off">本次关闭</option></select></label>` : ''}
      ${melee ? '<label><input type="checkbox" name="flanking"> 已确认夹击（命中 +2，应用相关被动）</label>' : ''}
      ${(melee || ranged) && canVital ? '<label><input type="checkbox" name="vitalStrike"> 要害打击（单次攻击动作）</label>' : ''}
      ${(melee || ranged) && criticalFeats?.options?.length ? `<fieldset><legend>重击效果 · 最多 ${criticalFeats.max} 项</legend>
        ${criticalFeats.options.map((name,i) => `<label><input type="checkbox" name="criticalFeats" data-max="${criticalFeats.max}" value="${escapeHtml(name)}"${i<criticalFeats.max ? ' checked' : ''}> ${escapeHtml(name)}</label>`).join('')}</fieldset>` : ''}
      ${melee && canLethal ? '<label><input type="checkbox" name="lethalUnarmed"> 徒手攻击造成致命伤害</label>' : ''}
      ${melee && offhands.length ? `<label class="field"><span>双持全回合攻击</span><select name="offhandActionId"><option value="">不使用副手攻击</option>${offhands.map(w=>`<option value="${escapeHtml(w.id)}">副手 · ${escapeHtml(w.name)}</option>`).join('')}</select></label>` : ''}
      ${canFlurry ? '<label><input type="checkbox" name="flurry"> 疾风连击（全回合攻击）</label>' : ''}
      ${melee || ranged ? `<details><summary>战斗情境</summary>
        ${melee ? '<label><input type="checkbox" name="opportunity"> 借机攻击（单击）</label><label><input type="checkbox" name="movingOpportunity"> 因移动引发借机（检查灵活移动）</label><label>撤退时离开第几格 <input name="movementSquare" type="number" min="1" step="1" placeholder="可选"></label>' : ''}
        ${melee ? '<label><input type="checkbox" name="nonlethal"> 造成非致命伤害（按武器和特性计算）</label>' : ''}
        ${ranged ? '<label class="field"><span>骑乘射击</span><select name="mounted"><option value="">未骑乘／正常移动</option><option value="double">坐骑倍速移动</option><option value="run">坐骑奔跑</option></select></label>' : ''}
        <label><input type="checkbox" name="singleAdjacent"> 目标只邻接一个敌人（决斗专家）</label>
        <label><input type="checkbox" name="duel"> 只有我威胁目标</label>
        <label><input type="checkbox" name="surprise"> 突袭轮</label>
      </details>` : ''}
      ${ranged ? '<label><input type="checkbox" name="targetInMelee"> 射入近战（自动判断精准射击）</label>' : ''}`;
}

function collect(form) {
  const hand = form.querySelector('[name="hand"]')?.value;
  const weaponDamageType = form.querySelector('[name="weaponDamageType"]')?.value;
  const targetInMelee = form.querySelector('[name="targetInMelee"]')?.checked === true;
  const toggles = {};
  for (const key of ['flanking','opportunity','duel','surprise','flurry','vitalStrike','lethalUnarmed','nonlethal','singleAdjacent','movingOpportunity']) {
    if (form.querySelector(`[name="${key}"]`)?.checked) toggles[key] = true;
  }
  const mounted = form.querySelector('[name="mounted"]')?.value;
  if (mounted) toggles.mounted = mounted;
  const offhand = form.querySelector('[name="offhandActionId"]')?.value;
  if (offhand) toggles.offhandActionId = offhand;
  const critical = form.querySelectorAll?.('[name="criticalFeats"]');
  if (critical?.length) toggles.criticalFeats = Array.from(critical).filter(c=>c.checked).map(c=>c.value);
  const movementSquare=form.querySelector('[name="movementSquare"]')?.value;
  if (movementSquare) { toggles.movementSquare=Number(movementSquare); toggles.movingOpportunity=true; }
  if (toggles.movingOpportunity) toggles.opportunity = true;
  for (const name of ['powerAttack', 'deadlyAim']) {
    const value = form.querySelector(`[name="${name}"]`)?.value;
    if (value === 'on' || value === 'off') toggles[name] = value === 'on';
  }
  return { ...(weaponDamageType ? { weaponDamageType } : {}), ...(hand ? { hand } : {}),
    ...(targetInMelee ? { targetInMelee } : {}), ...toggles };
}

function validate(form, opts) {
  const choice = opts.situationalModifiers || {};
  const crit = form.querySelector('[name="criticalFeats"]');
  if (crit && choice.criticalFeats?.length > Number(crit.dataset.max)) {
    crit.setCustomValidity('本次重击至多选 ' + crit.dataset.max + ' 项效果');
    crit.reportValidity();
    crit.setCustomValidity('');
    return false;
  }
  if ((choice.flurry || choice.offhandActionId) && (choice.vitalStrike || choice.opportunity || choice.checkBonus ||
      choice.damageBonus || choice.offhandActionId && choice.flurry || choice.hand && choice.hand !== 'main' ||
      !opts.consumeResource || opts.forceConsume || opts.forceInfiniteAmmo)) {
    const field = form.querySelector(choice.offhandActionId ? '[name="offhandActionId"]' : '[name="flurry"]');
    field.setCustomValidity('双持和疾风连击只能选一项，使用主手全回合攻击，不能同时选择单击、临时修正或强制消耗');
    field.reportValidity();
    field.setCustomValidity('');
    return false;
  }
  return true;
}

function weaponSeriesPayload(action, modifiers = {}) {
  if (modifiers?.opportunity || modifiers?.vitalStrike || modifiers?.checkBonus || modifiers?.damageBonus || action.cost?.type === 'resource') return null;
  const choices = {};
  for (const key of ['hand', 'weaponDamageType', 'targetInMelee', 'flanking', 'duel', 'surprise', 'flurry',
    'offhandActionId', 'criticalFeats', 'lethalUnarmed', 'singleAdjacent', 'nonlethal', 'mounted', 'powerAttack', 'deadlyAim']) {
    if (modifiers?.[key] != null) choices[key] = modifiers[key];
  }
  return choices;
}

export const attackDialog = Object.freeze({
  plan: planAttack,
  render, collect, validate, weaponSeriesPayload,
  allowsPreset: preset => preset.id !== 'power-attack',
  requiresFullAttack: modifiers => Boolean(modifiers?.flurry || modifiers?.offhandActionId),
});
