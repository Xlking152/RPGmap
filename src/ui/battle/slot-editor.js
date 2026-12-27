import { HUD_GROUP_LIMIT, HUD_CONDITION_LIMIT, HUD_COMPARISONS, normalizeHudSlot } from '../../actor/hud-layout.js';
import { openDeckEditor, esc, icon, button } from './dialog.js';
import { trialCondition, formatCondition, parseCondition } from './conditions.js';
import { art } from './view.js';

const css=`
.bd-editor .bd-modes { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); background:#e9efec; padding:4px; border-radius:9px;
  button { border:none; background:transparent; color:#475d5b }
  button[aria-pressed=true] { background:white; box-shadow:0 1px 4px #3250462d; color:#155f55; font-weight:700 }
}
.bd-editor .bd-name { display:flex; align-items:center; gap:16px; margin-top:20px;
  input { flex:1 }
}
.bd-editor .bd-logic {
  .bd-clause,.bd-branch { display:grid; grid-template-columns:54px minmax(0,1fr) minmax(0,1.45fr); gap:10px; align-items:center; margin-bottom:12px }
  .bd-clause>strong,.bd-branch>strong { font-weight:640; color:var(--teal) }
  .bd-clause select,.bd-branch select { width:100% }
  .bd-operator { display:flex; align-items:center; gap:5px; min-width:0 }
  .bd-operator img { flex:none; border-radius:6px }
  .bd-operator select { flex:1; padding-inline:6px }
  .bd-operator input { width:74px }
  .bd-operator button { padding:0 3px }
  .bd-tools { display:flex; align-items:center; justify-content:space-between; gap:6px }
  .bd-tools button { border:none; background:none; color:var(--teal) }
  textarea { width:100%; min-height:135px; resize:vertical; font:14px/1.7 Consolas,monospace }
}
.bd-editor .bd-trial { display:flex; gap:10px; align-items:center; margin:18px 0 7px; background:#e7f4ee; border-radius:9px; color:#165950; padding:14px 16px;
  div { flex:1; min-width:0; overflow-wrap:anywhere }
  small { display:block; margin-top:4px; font-size:13px; color:#4f7471 }
  button { flex:none }
}
.bd-editor .bd-pick { display:flex; gap:9px; margin:12px 0; input { flex:1 } select { max-width:44% } }
.bd-editor .bd-options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; max-height:28dvh; overflow:auto; scrollbar-width:thin;
  button { padding:7px 9px; min-width:0; text-align:left; justify-content:start; gap:9px }
  button[aria-pressed=true] { background:#e6f7ef; border-color:#3d9b88 }
  img,.rpg-slot { flex:none; border-radius:6px; width:32px; height:32px; overflow:hidden }
  .bd-art { flex:none; width:32px; height:32px; display:grid; place-items:center; border-radius:6px; background:#285a55; color:white }
  strong { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  small { display:block; font-weight:400; color:var(--muted) }
}
.bd-editor .bd-picked { list-style:none; padding:0; display:grid; gap:5px; counter-reset:entry; max-height:20dvh; overflow:auto; scrollbar-width:thin;
  li { display:flex; align-items:center; gap:7px; background:#eff5f2; border-radius:6px; padding:4px 9px; cursor:grab; counter-increment:entry }
  li::before { content:counter(entry); color:#648982; width:18px }
  li span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1 }
  li.bd-over { box-shadow:inset 0 2px #368d7b }
}
@media(max-width:510px) {
  .bd-editor .bd-logic :is(.bd-clause,.bd-branch) { grid-template-columns:32px minmax(0,1fr); gap:5px; margin-bottom:14px }
  .bd-editor .bd-clause .bd-operator,.bd-editor .bd-branch>select:last-child { grid-column:2 }
  .bd-editor .bd-options { grid-template-columns:minmax(0,1fr) }
  .bd-editor .bd-modes button { padding-inline:2px }
}`;
const modes=[['single','单个能力'],['group','自定义分组'],['check','判定脚本']];
const fieldLabels={status:'角色状态',form:'角色形态',resource:'资源数值'};
const opts=(list,current)=>list.map(([id,name])=>`<option value="${esc(id)}" ${id===current?'selected':''}>${esc(name)}</option>`).join('');
function newCondition(model,field) {
  field ||= ['status','resource','form'].find(k=>model.options[k].length);
  const rows=model.options[field] || [];
  const id=(rows.find(r=>r.name.includes('隐')) || rows[0])?.id || '';
  return field==='resource'?{field,id,op:'>=',value:1}:{field:field || 'status',id,op:'is'};
}
function scriptDraft(model) {
  const rolls=model.options.check;
  const find=(regex,n)=>rolls.find(r=>regex.test(r.name))?.id || rolls[n]?.id || rolls[0]?.id || '';
  return {type:'check',label:'试算',match:'all',conditions:[newCondition(model)],
    then:find(/隐匿|潜行/,0),otherwise:find(/察觉|调查/,1)};
}
function formCode(draft,model,ruleset) {
  const fields=Object.entries(fieldLabels).filter(([id])=>model.options[id].length);
  const rows=draft.conditions.map((c,i)=>{
    const resources=c.field==='resource';
    const operations=resources ?
      `<select data-prop="op" aria-label="比较符">${opts(HUD_COMPARISONS.map(n=>[n,n]),c.op)}</select>
       <input type="number" data-prop="value" aria-label="比较值" value="${esc(c.value)}">`:'';
    const names=model.options[c.field].flatMap(r=>resources?[[r.id,r.name]]:
      [[r.id,'是 · '+r.name],['!'+r.id,'非 · '+r.name]]);
    const selected=c.op==='not'?'!'+c.id:c.id;
    if (!names.some(([id])=>id===selected)) names.unshift([selected,'当前不可用']);
    return `<div class="bd-clause" data-clause="${i}">
      <strong>${i?draft.match==='all'?'并且':'或者':'如果'}</strong>
      <select aria-label="条件类型" data-prop="field">${opts(fields,c.field)}</select>
      <div class="bd-operator">
        ${c.field==='status'?art({category:'statuses',artId:c.id,name:model.options.status.find(r=>r.id===c.id)?.name || '状态'},ruleset,28):''}
        <select aria-label="条件对象" data-prop="id">${opts(names,selected)}</select>${operations}
        ${draft.conditions.length>1?button(`data-remove-clause="${i}" class="bd-plain"`,'删除条件','x'):''}
      </div>
    </div>`;
  }).join('');
  const branch=(key,name)=>{
    const items=model.options.check.map(r=>[r.id,`${r.name} · ${r.type}`]);
    if (!items.some(([id])=>id===draft[key])) items.unshift([draft[key],'不可用，请重新选择']);
    return `<div class="bd-branch"><strong>${name}</strong><select aria-label="操作" disabled><option>进行检定</option></select>
      <select data-branch="${key}" aria-label="${name}检定">${opts(items,draft[key])}</select></div>`;
  };
  return `<div class="bd-panel">${rows}${branch('then','那么')}${branch('otherwise','否则')}
    <div class="bd-tools">
      ${button('data-more-condition '+(draft.conditions.length>=HUD_CONDITION_LIMIT?'disabled':''),'添加条件','plus','添加条件')}
      ${draft.conditions.length>1?`<select aria-label="条件关系" data-bd-match>${opts([['all','全部满足'],['any','任意满足']],draft.match)}</select>`:''}
    </div></div>`;
}

export function editShortcut(doc,{ruleset,index,model,refresh,save,onClose,initial}) {
  const before=model.slots[index];
  const original=initial || before;
  let type=original?.type || 'single', label=original?.label || '';
  let picked=[...(original?.refs || [])];
  let draft=type==='check'?structuredClone(original):scriptDraft(model);
  let expression=false, source='', query='', category='', dragging=-1;
  const editor=openDeckEditor(doc,{title:'编辑自定义位',glyph:'calculator',ruleTitle:model.title,subtitle:`位置 ${index+1}`,ok:'保存快捷位',onClose,css,
    extra:before?button('data-bd-remove-slot class="bd-plain bd-danger"','移除快捷位','trash-2','移除快捷位'):'',
    async onSubmit(remove) {
      if (remove) return save(null);
      const live=refresh();
      const name=label.trim() || (type==='single' && live.byRef.get(picked[0])?.name || '').slice(0,32);
      if (!name) throw Error('请填写快捷位名称');
      let slot;
      if (type==='check') {
        slot=expression?parseCondition(source,live,name):{...draft,label:name};
        const trial=trialCondition(slot,live);
        if (trial.error) throw Error(trial.error);
        if (![slot.then,slot.otherwise].every(ref=>live.byRef.get(ref)?.roll)) throw Error('请选择当前可用的两项检定');
      } else {
        const refs=type==='single'?picked.slice(0,1):picked;
        if (!refs.length) throw Error('请选择至少一项能力');
        if (refs.some(ref=>!live.byRef.has(ref))) throw Error('有项目在当前形态下不可用，请先移除');
        slot={type,label:name,refs};
      }
      if (!normalizeHudSlot(slot)) throw Error('请检查快捷位名称和所选项目');
      return save(slot);
    }});
  if (!editor) return null;
  const {area,dialog,error}=editor;
  const available=()=>model.rows.filter(r=>r.kind!=='script' || (type==='group' && r.ref!=='script:'+index));
  function listChoices() {
    const list=area.querySelector('.bd-options');
    if (!list) return;
    const scroll=list.scrollTop, q=query.trim().toLowerCase();
    const rows=available().filter(r=>(!category || category===r.type) && (!q || [r.name,r.type,r.original].some(s=>s?.toLowerCase().includes(q))));
    list.innerHTML=rows.map(r=>{
      const selected=type==='single'?picked[0]===r.ref:picked.includes(r.ref);
      const locked=r.kind==='check' && !r.roll;
      return `<button type="button" data-pick="${esc(r.ref)}" aria-pressed="${selected}" ${locked?'disabled':''}
        title="${esc(r.blocked || r.name)}"><span class="bd-art">${art(r,ruleset,32)}</span>
        <strong>${esc(r.name)}<small>${esc(r.type)}${locked?' · 不可检定':''}</small></strong>
        ${selected?icon('check'):''}</button>`;
    }).join('') || '<p class="bd-note">没有匹配的项目</p>';
    list.scrollTop=scroll;
    const chosen=area.querySelector('.bd-picked');
    if (!chosen) return;
    const old=chosen.scrollTop;
    chosen.innerHTML=picked.map((ref,i)=>`<li data-picked="${i}" draggable="true">${icon('grip',15)}<span>${esc(model.byRef.get(ref)?.name || '缺少引用')}</span>
      <div class="bd-compact">
        ${button(`data-move="-1" ${!i?'disabled':''}`,'上移','chevron-up')}
        ${button(`data-move="1" ${i===picked.length-1?'disabled':''}`,'下移','chevron-down')}
        ${button('data-move="0"','移除','x')}</div></li>`).join('');
    chosen.scrollTop=old;
    area.querySelector('[data-count]').textContent=`${picked.length} / ${HUD_GROUP_LIMIT}`;
  }
  function trial(manual=false) {
    const target=area.querySelector('[data-bd-preview]');
    if (!target) return;
    try {
      const live=manual?refresh():model;
      const slot=expression?parseCondition(source,live):draft;
      const result=trialCondition(slot,live);
      if (result.error) throw Error(result.error);
      target.innerHTML=`<strong>${esc(result.message)}</strong><small>预览公式　${esc(result.expression)}${manual?'　·　已试算，未掷骰':''}</small>`;
    } catch (err) { target.textContent=err.message; }
  }
  function render() {
    error('');
    const logic=type==='check';
    area.innerHTML=`<div class="bd-modes">${modes.map(([id,name])=>button(`data-bd-type="${id}" aria-pressed="${id===type}"`,name,'',name)).join('')}</div>
      <label class="bd-name">名称<input maxlength="32" data-slot-name value="${esc(label)}" placeholder="${type==='single'?'默认使用能力名称':logic?'例如 突袭检定':'例如 常用'}"></label>
      ${logic?`<section class="bd-logic">
        <div class="bd-heading"><strong>判定条件</strong><i class="bd-grow"></i>
          ${button('data-expression class="bd-plain"','切换表达式编辑','pencil',expression?'条件编辑':'表达式编辑')}</div>
        ${expression?`<textarea data-script aria-label="判定表达式" spellcheck="false">${esc(source)}</textarea>
          <p class="bd-note">支持状态、形态、资源比较。用 &amp;&amp; 或 || 连接条件，两个分支只能选择角色可用的检定。</p>`:formCode(draft,model,ruleset)}
        <div class="bd-trial"><div data-bd-preview></div>${button('data-test-script','试算，不掷骰或扣除资源','calculator','试算')}</div>
      </section>`:`${type==='group'?`<div class="bd-heading"><strong>分组顺序</strong><span class="bd-note" data-count></span><i class="bd-grow"></i><span class="bd-note">可拖动排序</span></div>
        <ol class="bd-picked"></ol>`:''}
        <div class="bd-pick"><input type="search" data-find-ref value="${esc(query)}" placeholder="搜索角色的能力、技能或物品" aria-label="搜索可用项目">
        <select data-ref-category aria-label="类型筛选">${opts([['','全部类型'],...[...new Set(available().map(r=>r.type))].map(t=>[t,t])],category)}</select></div>
        <div class="bd-options"></div>`}`;
    if (logic) trial(); else listChoices();
  }
  area.oninput=e=>{
    const el=e.target;
    if (el.matches('[data-slot-name]')) label=el.value;
    if (el.matches('[data-find-ref]')) {query=el.value;listChoices()}
    if (el.matches('[data-script]')) {source=el.value;trial()}
    if (el.matches('[data-prop=value]')) {draft.conditions[el.closest('[data-clause]').dataset.clause].value=el.valueAsNumber;trial()}
  };
  area.onchange=e=>{
    const {prop,branch}=e.target.dataset;
    const v=e.target.value;
    if (e.target.matches('[data-ref-category]')) {category=v;listChoices()}
    if (e.target.matches('[data-bd-match]')) {draft.match=v;render()}
    if (prop) {
      const i=Number(e.target.closest('[data-clause]').dataset.clause);
      const c=draft.conditions[i];
      if (prop==='field') { draft.conditions[i]=newCondition(model,v);render();return }
      if (prop==='id' && c.field!=='resource') {c.id=v.replace(/^!/,'');c.op=v.startsWith('!')?'not':'is'}
      else c[prop]=prop==='value'?e.target.valueAsNumber:v;
      if (prop==='id' && c.field==='status') render(); else trial();
    }
    if (branch) {draft[branch]=v;trial()}
  };
  area.onclick=e=>{
    const btn=e.target.closest('button');
    if (!btn || btn.disabled) return;
    const d=btn.dataset;
    error('');
    if (d.bdType) { type=d.bdType;query=category='';render() }
    if (d.pick) {
      if (type==='single') picked=[d.pick];
      else if (picked.includes(d.pick)) picked=picked.filter(ref=>ref!==d.pick);
      else if (picked.length>=HUD_GROUP_LIMIT) return error(`分组最多 ${HUD_GROUP_LIMIT} 项`);
      else picked.push(d.pick);
      listChoices();
    }
    if (d.move!==undefined) {
      const i=Number(btn.closest('[data-picked]').dataset.picked);
      const [ref]=picked.splice(i,1);
      if (Number(d.move)) picked.splice(i+Number(d.move),0,ref);
      listChoices();
    }
    if (d.expression!==undefined) {
      try {
        if (expression) draft=parseCondition(source,model);
        else source=formatCondition(draft,model);
        expression=!expression;render();
      } catch(err) {error(err.message)}
    }
    if (d.moreCondition!==undefined && draft.conditions.length<HUD_CONDITION_LIMIT) {draft.conditions.push(newCondition(model));render()}
    if (d.removeClause!==undefined) {draft.conditions.splice(Number(d.removeClause),1);render()}
    if (d.testScript!==undefined) trial(true);
  };
  area.ondragstart=e=>{
    const row=e.target.closest('[data-picked]');
    if (!row) return;
    dragging=Number(row.dataset.picked);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain','');
  };
  area.ondragover=e=>{
    if (dragging<0) return;
    e.preventDefault();area.querySelector('.bd-over')?.classList.remove('bd-over');
    e.target.closest('[data-picked]')?.classList.add('bd-over');
  };
  area.ondragend=()=>{dragging=-1;area.querySelector('.bd-over')?.classList.remove('bd-over')};
  area.ondrop=e=>{
    const target=e.target.closest('[data-picked]');
    if (dragging<0 || !target) return;
    e.preventDefault();
    picked.splice(Number(target.dataset.picked),0,...picked.splice(dragging,1));dragging=-1;listChoices();
  };
  dialog.querySelector('[data-bd-remove-slot]')?.addEventListener('click',()=>void editor.submit(true));
  render();
  return editor;
}
