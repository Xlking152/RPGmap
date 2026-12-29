import { escapeHtml } from '../../ui/html.js';
import { spellRankPicker, selectSpellRank } from '../../actions/ui/spell-rank.js';
import { metamagicLabel } from './metamagic.js';

function options(spell, targetPoint) {
  const payload = {};
  if (spell.castingSourceId) payload.castingSourceId = spell.castingSourceId;
  if (spell.repeatOf) payload.repeatOf = spell.repeatOf;
  else if (spell.preparedSlotId) payload.preparedSlotId = spell.preparedSlotId;
  for (const key of ['slotLevel', 'heighten', 'prepareOnCast', 'metamagic']) if (spell[key] !== undefined) payload[key] = spell[key];
  if (spell.energyType) payload.energyType = spell.energyType;
  if (spell.projectiles) payload.projectiles = spell.projectiles;
  if (spell.fixedImpacts?.length || spell.direct) {
    const impacts=[...(spell.fixedImpacts || [])];
    while (impacts.length<4) impacts.push(spell.direct ? {tokenId:spell.direct} : targetPoint);
    payload.meteors=impacts;
  }
  if (spell.sharpDiscs) payload.sharpDiscs = spell.sharpDiscs;
  if (spell.focusedTargetId) payload.focusedTargetId = spell.focusedTargetId;
  if (spell.metamagic?.includes('selective') && spell.excluded?.size) payload.excludedTargetIds = [...spell.excluded];
  if (spell.powerValues) payload.powerValues={...spell.powerValues};
  if (spell.effectChoice) payload.effectChoice = spell.effectChoice;
  return payload;
}

function afterPreview(spell, result) {
  if (!spell.repeatOf) spell.preparedSlotId ||= result.preparedSlotId;
  else if (result.effectChoice && result.effectOptions?.length===1) spell.effectChoice=result.effectChoice;
  if (spell.chooseSource) result.errors.unshift('请选择施法职业');
  return result.meteors?.filter((p, i, all) => all.findIndex(q => q.x === p.x && q.y === p.y) === i);
}

function details(spell, preview) {
  const details = [];
  if (preview.slotLevel > preview.spellLevel) details.push(`原 ${preview.spellLevel} 环 · 有效 ${preview.effectiveLevel} 环 · ${[metamagicLabel(preview.metamagic), spell.heighten ? '升阶' : ''].filter(Boolean).join('＋') || '高环代付'}`);
  if (preview.replacedSpellId) details.push('将消耗「' + (preview.choices.find(s=>s.id===spell.preparedSlotId)?.exchangeName || preview.replacedSpellId) + '」的准备位');
  if (preview.selfRounds) details.push('转变者 · 仅自己 +' + preview.selfRounds + ' 轮');
  if (spell.prepareOnCast) details.push('确认已满足补准备的时间与环境条件后再施放');
  if (preview.action && preview.mode !== 'manual') {
    if (preview.pool?.kind === 'temp') details.push('临时生命 +' +
      (preview.pool.dice ? preview.pool.dice + '+' : '') + preview.pool.amount);
    if (preview.pool?.kind === 'stone') details.push('DR 10/精金，最多吸收 ' + preview.pool.amount);
  }
  return details;
}

function volleyControls(volley, tokens) {
  if (!volley || volley.count === 1 && volley.type !== 'disc') return '';
  const { count, type, targets, sharpDiscs } = volley;
  const name = { missile:'飞弹', disc:'石盘', sphere:'闪电球', ray:'射线' }[type];
  const inputs = targets.length < 2 ? '' : targets.map(({ id, count:n, first }) => {
    const token = tokens.find(t => t.id === id);
    const values = Array.from({ length:count - targets.length + 1 }, (_, i) =>
      `<option${n === i+1 ? ' selected' : ''}>${i+1}</option>`).join('');
    const prefix = type === 'disc' ? (n > 1 ? first + '–' + (first+n-1) : first) + ' 号 · ' : '';
    return `<label>${prefix}${escapeHtml(token?.name || id)} <select data-spell-projectiles>${values}</select></label>`;
  }).join('');
  const edges = sharpDiscs ? Array.from({ length:count }, (_,i) =>
    `<label><input type="checkbox" data-sharp-disc="${i+1}"${sharpDiscs.includes(i+1) ? ' checked' : ''}>${i+1} 号锐缘</label>`).join('') : '';
  return `<div class="spell-aim-info"><b>${name} × ${count}</b>${inputs || (count > 1 ? '可再点选其他目标' : '')}${edges}</div>`;
}

function meteorControls(spell,tokens,locked) {
  const count=spell.fixedImpacts?.length || 0;
  return `<div class="spell-aim-choices">
    <span>已固定 ${count}/4 · 其余 ${4-count} 颗</span>
    <select data-meteor-direct aria-label="流星直击目标"><option value="">瞄准落点</option>
      ${tokens.map(t=>`<option value="${escapeHtml(t.id)}"${t.id===spell.direct?' selected':''}>直击 · ${escapeHtml(t.name||t.id)}</option>`).join('')}
    </select>
    ${count<3 ? `<button type="button" data-pin-meteor ${locked || spell.direct?'':'disabled'}>固定第 ${count+1} 颗</button>`:''}
    ${count ? '<button type="button" data-unpin-meteor>撤回一颗</button>':''}
    </div>`;
}

function render({ spell, locked }, preview, selected) {
  const { hitTokens } = preview;
  // A single remaining preparation cannot fire "change" if the browser has
  // silently selected it. Leave the spent choice invalid until the user picks.
  const staleSlot = spell.preparedSlotId && !preview.choices?.some(s => s.id === spell.preparedSlotId);
  const fields = `
      ${spell.chooseSource || spell.options?.length > 1 ? `<select data-spell-source aria-label="施法职业">
        ${spell.chooseSource ? '<option value="" disabled selected>选择施法职业</option>' : ''}
        ${spell.options.map(o => `<option value="${escapeHtml(o.id)}"${!spell.chooseSource && o.id === spell.castingSourceId ? ' selected' : ''}>${escapeHtml(o.name)} · ${o.level} 环</option>`).join('')}
      </select>` : ''}
      ${!spell.chooseSource ? spellRankPicker(preview.slotOptions,!spell.ground && preview.repeat,spell.repeatOf) : ''}
      ${!spell.ground && preview.requiresFocus && selected.length ? `<select data-spell-focus aria-label="集中法术目标">
        <option value="">集中目标 · DC ${preview.focusedDc}</option>
        ${selected.map(t=>`<option value="${escapeHtml(t.id)}"${spell.focusedTargetId===t.id ? ' selected' : ''}>${escapeHtml(t.name || t.id)} · DC ${preview.focusedDc}</option>`).join('')}
      </select>` : ''}
      ${preview.powerInputs?.map(field=>{
      const {id,min,max,step,label,value}=field;
      const title=escapeHtml(label),key=escapeHtml(id);
      if (min===0 && max===1 && step===1) return `<label><input type="checkbox" data-power-value="${key}"${value?' checked':''}> ${title}</label>`;
      return `<label>${title} <input type="number" min="${min}" max="${max}" step="${step}" value="${value}" data-power-value="${key}"></label>`;
    }).join('') || ''}
      ${!spell.ground && preview.effectOptions ? `<select data-spell-effect-choice aria-label="选择生效方式或检定">
        <option value="">选择生效方式</option>
        ${preview.effectOptions.map(o => `<option value="${escapeHtml(o.id)}"${(spell.effectChoice || preview.effectChoice) === o.id ? ' selected' : ''}>${escapeHtml(o.name)}</option>`).join('')}
      </select>` : ''}
      ${preview.energyOptions ? `<select data-spell-energy aria-label="抵抗能量类型">
        <option value="">选择能量类型</option>
        ${preview.energyOptions.map(o => `<option value="${escapeHtml(o.id)}"${spell.energyType === o.id ? ' selected' : ''}>${escapeHtml(o.name)}</option>`).join('')}
      </select>` : ''}
      ${!spell.chooseSource && preview.choices?.length ? `<select data-spell-slot aria-label="准备位">
        ${staleSlot ? '<option value="" selected disabled>原准备位已失效，请重选</option>' : ''}
        ${preview.choices.map((s, i) => `<option value="${escapeHtml(s.id)}"${s.id === spell.preparedSlotId ? ' selected' : ''}>${escapeHtml(s.exchangeName ? '消耗「' + s.exchangeName + '」' : spell.options?.find(o => o.id === spell.castingSourceId)?.pools.find(p => p.id === s.poolId)?.name || '准备位')} · ${i + 1}</option>`).join('')}
      </select>` : ''}`;
  const extra = `
    ${volleyControls(preview.volley, hitTokens)}
    ${preview.meteors && preview.meteors.length ? meteorControls(spell,hitTokens,locked) : ''}`;
  return { fields, extra, useTemplate: !preview.meteors };
}

function change(session, hud, target) {
  if (target.matches('[data-power-value]')) {
    const field=target;
    const values=session.spell.powerValues ||= {};
    const key=field.dataset.powerValue;
    if (field.type==='checkbox') values[key]=Number(field.checked);
    else if (field.value==='') delete values[key];
    else values[key]=field.valueAsNumber;
    return true;
  }
  if (target.matches('[data-meteor-direct]')) {
    session.spell.direct=target.value;
    if (session.spell.direct) session.locked=true;
    return true;
  }
  if (target.matches('[data-spell-focus]')) {
    session.spell.focusedTargetId = target.value;
    return true;
  }
  if (target.matches('[data-spell-projectiles], [data-sharp-disc]')) {
    if (target.matches('[data-sharp-disc]')) {
      session.spell.sharpDiscs = [...hud.querySelectorAll('[data-sharp-disc]:checked')].map(e => Number(e.dataset.sharpDisc));
    } else {
      session.spell.projectiles = [...hud.querySelectorAll('[data-spell-projectiles]')].map(e => Number(e.value));
    }
    return true;
  }
  if (target.matches('[data-spell-source], [data-spell-slot], [data-spell-rank], [data-spell-effect-choice], [data-spell-energy]')) {
    if (target.matches('[data-spell-source]')) {
      delete session.spell.projectiles;
      delete session.spell.sharpDiscs;
      if (session.spell.ground) {
        delete session.spell.ground.lengthMeters;
        session.spell.groundAvoidIds=null;
        session.locked=false;
      }
      session.spell.castingSourceId = target.value;
      session.spell.chooseSource = false;
      selectSpellRank(session.spell);
    } else if (target.matches('[data-spell-rank]')) selectSpellRank(session.spell, target.value);
    else if (target.matches('[data-spell-effect-choice]')) session.spell.effectChoice = target.value;
    else if (target.matches('[data-spell-energy]')) session.spell.energyType = target.value;
    else {
      if (session.spell.ground && target.options?.[0]?.disabled) {
        session.locked=false;
        session.spell.guard=session.spell.remote=session.spell.groundAvoidIds=null;
      }
      session.spell.preparedSlotId = target.value;
    }
    return 'preview';
  }
  return false;
}

function click(session, target) {
  if (!target.closest('[data-pin-meteor],[data-unpin-meteor]')) return false;
  const fixed = session.spell.fixedImpacts ||= [];
  if (target.closest('[data-unpin-meteor]')) fixed.pop();
  else if (fixed.length<3 && (session.targetPoint || session.spell.direct)) {
    fixed.push(session.spell.direct ? {tokenId:session.spell.direct} : {...session.targetPoint});
  }
  session.spell.direct=null;
  session.spell.excluded=null;
  session.locked=false;
  return true;
}

export const spellAim = Object.freeze({ options, afterPreview, details, render, change, click });
