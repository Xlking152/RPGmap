import { openDeckEditor, esc, icon, button } from './dialog.js';
import { renderIconBadge } from '../icon-badge.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { listReactionSources, inspectReactionOption } from '../../actions/reaction-options.js';
import { listAttackResources } from '../../actions/attack-temporary-cost.js';

const css = `
dialog.bd-editor[data-reaction-editor] {
  width:min(735px,96vw);
  & .rc-config {display:grid;grid-template-columns:minmax(138px, .88fr) minmax(0,1.7fr);gap:18px}
  & .rc-side {display:flex; flex-direction:column;gap:8px;min-width:0;max-height:425px;overflow-y:auto}
  & [data-rc-index] {justify-content:start;text-align:left; gap:10px; padding:10px}
  & [aria-pressed=true] {border-color:var(--teal);background:#e7f4f0;color:#146759}
  & .rc-side span:not(.rpg-slot,.rpg-slot *) {min-width:0;overflow-wrap:anywhere}
  & small {display:block;color:var(--muted);font-size:12px;margin-top:4px}
  & .rc-fields {display:grid;gap:14px;align-content:start}
  & .rc-fields label {min-width:0;display:grid;gap:5px;font-size:13px}
  & :is(select,input[type=number]) {width:100%;font-size:14px}
  & .rc-pair {display:grid;grid-template-columns:1fr 1fr;gap:8px}
  & .rc-pair button {padding-inline:6px}
  & .rc-policy {display:flex;align-items:center;gap:8px;border-top:1px solid var(--line);padding-top:14px;margin-top:17px}
  & .rc-policy input {accent-color:var(--teal);margin:0}
  & .bd-heading {margin:0 0 12px}
  & [data-rc-new] {border-style:dashed;color:var(--teal);font-weight:600}
  @media(max-width:570px) {
    & .rc-config {grid-template-columns:1fr;gap:10px}
    & .rc-side {flex-direction:row;overflow-x:auto;max-height:120px}
    & .rc-side button {flex:none;max-width:175px}
    & .rc-side [data-rc-new] {order:-1}
  }
}`;

export function openReactionEditor(doc,api,target,current,onClose) {
  const { ruleset } = api;
  const { actor, token, tokenId, derived } = target;
  const world = readRuntimeState(api).preferences.worldV2;
  const before = (world.settings?.reactionCards || []).filter(c => c.actorId === actor.id);
  const cards = structuredClone(before);
  const sources = listReactionSources(actor,{ ruleset, token, derived });
  const pools = listAttackResources(actor,{ ruleset, derived });
  const source = key => sources.find(row => row.key === key);
  const swift = world.settings?.swiftConversion === true;
  let selected = 0, convert = swift;
  const editor = openDeckEditor(doc,{ title:'反应卡',glyph:'shield',ruleTitle:'GM',subtitle:actor.name,
    ok:'保存设置',onClose,css,
    async onSubmit() {
      current();
      const patch = {};
      if (convert !== swift) patch.swiftConversion = convert;
      if (JSON.stringify(before) !== JSON.stringify(cards)) patch.reactionCards = {
        tokenId, actorId:actor.id, actorLink:token.actorLink !== false, sceneId:world.activeSceneId, before, cards,
      };
      if (Object.keys(patch).length) await api.world.performOperations([
        { type:'world.settings.patch',payload:{patch} },
      ],{source:'hud:reactions'});
      return true;
    }
  });
  if (!editor) return;
  const { area, dialog } = editor;
  dialog.dataset.reactionEditor = '';
  const options = (rows, id) => rows.map(([key,label]) =>
    `<option value="${esc(key)}"${id===key?' selected':''}>${esc(label)}</option>`).join('');
  const numeric = (key,title,value,min=0,max=999) => `<label>${title}<input type="number" min="${min}" max="${max}" step="1" name="${key}" value="${esc(value)}"></label>`;
  const summary = card => card.trigger==='spell' ? '施法反制' : `受击 · AC +${esc(card.acBonus)}`;
  function paint() {
    const card = cards[selected];
    const row = source(card?.sourceKey);
    const spell = card?.trigger==='spell';
    const cost = card?.resourceCost;
    const nav = cards.map((item,i)=>{
      const art = source(item.sourceKey);
      return `<button type="button" data-rc-index="${i}" aria-pressed="${i===selected}">
        ${art ? renderIconBadge({...art,category:art.type,ruleId:art.artId},{size:34,ruleset}) : icon('shield')}
        <span>${esc(art?.name||'来源失效')}<small>${summary(item)}</small></span></button>`;
    }).join('');
    const config = !card ? `<div class="bd-panel"><strong>为${esc(actor.name)}安排反应</strong>
        <p class="bd-note">${sources.length?'从已学法术或专长中挑选来源。只在反应可用时暂停结算。':'请先让角色学习可用的法术、专长或职业特性。'}</p></div>` :
      `<label>已学法术、专长或特性<select name="sourceKey">
        ${!row?'<option value="">请重新选择来源</option>':''}${options(sources.map(s=>[s.key,s.name+' · '+s.sourceLabel]),card.sourceKey)}
      </select></label>
      <div class="rc-pair">
        <button type="button" data-trigger="attack" aria-pressed="${!spell}">${icon('shield-half')} 受击防御</button>
        <button type="button" data-trigger="spell" aria-pressed="${spell}">${icon('sparkles')} 施法反制</button>
      </div>
      <div class="bd-panel">
        ${spell?`<div class="rc-pair">${numeric('identifyDC','辨识 DC',card.identifyDC)}${numeric('counterDC','反制 DC',card.counterDC)}</div>
        <small>辨识设为 0 时只能盲反。反制设为 0 时直接生效，否则投${row?.type==='spell'?'施法者等级':'法术辨识'}检定。</small>`:
        `${numeric('acBonus','本次攻击的 AC 加值',card.acBonus,1)}<small>只影响本次普通 AC 攻击，沿用原本的骰点。</small>`}
      </div>
      ${row?.type==='spell' ? '<p class="bd-note">使用该施法来源的原环法术位或准备位。</p>' :
      `<div class="rc-pair"><label>消耗资源<select name="resourceId">${options([['','无消耗'],...pools.map(p=>[p.id,p.name+' · '+p.current])],cost?.resourceId||'')}</select></label>
        ${cost?numeric('amount','消耗量',cost.amount,1,1000000):''}</div>`}
      <div class="bd-note" data-rc-cost></div>`;
    area.innerHTML = `<div class="bd-heading"><strong>已启用 ${cards.length}</strong><i class="bd-grow"></i>
      ${card?button('class="bd-plain bd-danger" data-rc-remove','删除当前反应','trash-2','移除'):''}</div>
      <div class="rc-config"><nav class="rc-side" aria-label="已配置的反应">${nav}
        ${button('data-rc-new'+(!sources.length?' disabled':''),'新增反应','plus','新增反应')}</nav>
        <section class="rc-fields">${config}</section></div>
      ${ruleset.combat?.actionBudget ? `<label class="bd-note rc-policy"><input type="checkbox" name="swiftConversion"${convert?' checked':''}>世界房规 · 允许用剩余的标准动作换一次迅捷动作</label>`:''}`;
    showSelection();
    updateCost();
    editor.error('');
  }
  function showSelection() {
    const current=area.querySelector('[data-rc-index][aria-pressed=true]');
    if (current) {
      const nav=current.parentElement;
      nav.scrollLeft=Math.max(0,current.offsetLeft-nav.offsetLeft-nav.clientWidth+current.offsetWidth);
      nav.scrollTop=Math.max(0,current.offsetTop-nav.offsetTop-nav.clientHeight+current.offsetHeight);
    }
  }
  if (globalThis.ResizeObserver) {
    const observer=new ResizeObserver(showSelection);
    observer.observe(area);
    dialog.addEventListener('close',()=>observer.disconnect(),{once:true});
  }
  function updateCost() {
    const card=cards[selected];
    const note = area.querySelector('[data-rc-cost]');
    if (note && source(card?.sourceKey)) {
      const ready = inspectReactionOption(readRuntimeState(api),tokenId,card,{ruleset,mapPackage:api.mapPackage});
      note.textContent = ready?.blocked || ready?.costText || '来源不可用';
    }
  }
  area.addEventListener('click',event=>{
    const d = event.target.closest('button')?.dataset;
    if (!d) return;
    if (d.rcNew!==undefined) {
      const next = sources.find(s=>!cards.some(c=>c.sourceKey===s.key && c.trigger==='attack')) || sources[0];
      selected = cards.length;
      cards.push({ id:crypto.randomUUID(), actorId:actor.id,rulesetId:ruleset.id, sourceKey:next.key,trigger:'attack',acBonus:4 });
    } else if (d.rcIndex!==undefined) selected=Number(d.rcIndex);
    else if (d.rcRemove!==undefined) {
      cards.splice(selected,1);
      selected=Math.max(0,Math.min(selected,cards.length-1));
    } else if (d.trigger) {
      const card=cards[selected];
      if (card.trigger===d.trigger) return;
      card.trigger=d.trigger;
      if (d.trigger==='attack') { delete card.identifyDC; delete card.counterDC; card.acBonus=4; }
      else { delete card.acBonus; card.identifyDC=16; card.counterDC=0; }
    } else return;
    paint();
  });
  area.addEventListener('input',event=>{
    const input=event.target, name=input.name, card=cards[selected];
    if (name==='swiftConversion') {convert=input.checked;return}
    if (input.type!=='number') return;
    if (name==='amount') card.resourceCost.amount=input.valueAsNumber;
    else card[name]=input.valueAsNumber;
    if (name==='acBonus') area.querySelector('[data-rc-index][aria-pressed=true] small').textContent=
      '受击 · AC +'+(input.validity.valid && input.value || '—');
    else if (name==='amount') updateCost();
    editor.error('');
  });
  area.addEventListener('change',event=>{
    const input=event.target, card=cards[selected];
    if (input.name==='sourceKey') {card.sourceKey=input.value;delete card.resourceCost}
    else if (input.name==='resourceId') {
      const pool=pools.find(p=>p.id===input.value);
      if (pool) card.resourceCost={resourceId:pool.id,amount:1,scope:pool.scope};
      else delete card.resourceCost;
    } else return;
    paint();
  });
  paint();
  return editor;
}
