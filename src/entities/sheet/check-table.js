import { encodeEntityData, escapeEntityHtml as esc } from '../sheet-renderer.js';
import { renderUiIcon } from '../../ui/icons.js';
import { artwork } from '../../ui/compendium/view.js';
import { resourceKey, nativeSkillRecord } from '../../ui/compendium/directory.js';

const glyph = (name, size=16) => renderUiIcon(name,{size});
const signed = n => Number(n)>0 ? '+'+n : String(n ?? 0);
const control = (attr, label, icon, inner='', extra='') =>
  `<button type="button" ${attr} title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${icon?glyph(icon):''}${inner}</button>`;
const rollAttr = roll => `data-sheet-roll="${encodeEntityData(roll)}"`;

export function skillFavorite(ruleset,actor,row) {
  const record = nativeSkillRecord(ruleset,row.standardId);
  // Only canonical skills have a library entry. Do not conflate crafts, or
  // two independent imported rows with the same visible label.
  return record ? resourceKey(record) : JSON.stringify(['sheet',actor.id,row.formId || '',row.id]);
}

function filters(rows,pool) {
  const list=[['all','全部技能',()=>true]];
  if (pool) {
    const groups=new Set(rows.map(r=>r.group));
    for (const group of groups) list.push(['group:'+group,group,r=>r.group===group]);
  } else list.push(['class','本职',r=>r.classSkill]);
  list.push(['trained',pool?'已习得':'已投入',r=>r.invested],['stars','收藏',r=>r.starred]);
  return list;
}
function compare(order) {
  const named=(a,b)=>a.name.localeCompare(b.name,'zh-CN');
  if (order==='name') return named;
  if (order==='reverse') return (a,b)=>named(b,a);
  if (order==='value') return (a,b)=>Number(a.locked)-Number(b.locked)||b.total-a.total;
  if (order==='group') return (a,b)=>String(a.group).localeCompare(b.group,'zh-CN');
  return (a,b)=>Number(b.starred)-Number(a.starred) || Number(b.invested)-Number(a.invested);
}

function input(row,field,label,value,min='') {
  const type=field==='specialties'?'type="text" maxlength="240"':`type="number" step="1" ${min}`;
  return `<input aria-label="${esc(row.name+' · '+label)}" ${type} value="${esc(String(value ?? ''))}" data-sheet-skill-field="${field}" data-skill-id="${esc(row.id)}" ${row.formId?`data-skill-form="${esc(row.formId)}"`:''}>`;
}
const sourceLabel = row => row.classSkillSources?.length ? row.classSkillSources.join('、') :
  row.classSkill ? '角色基础设置' : '非本职技能';
const result = (r,pool) => r.locked ? '—' : pool ? r.roll.expression : signed(r.total);

function tableRow(row, current, {ruleset,pool,editable,canRoll}) {
  const {id,name,roll,state,nativeId,locked}=row;
  const select=`data-check-select="${esc(id)}"`;
  const selected=row===current;
  const enabled=editable && (!pool || row.editable);
  const rating=pool ? row.level : row.ranks;
  const other=pool ? row.bonus : row.misc;
  const otherLabel=pool?'附加':'杂项';
  const favorite=control(`data-check-star="${esc(id)}"`,(row.starred?'取消收藏':'收藏')+name,'star','',
    `class="jc-star" aria-pressed="${Boolean(row.starred)}"`);
  const art=artwork({ ...row,id:nativeId || id,source:'ruleset',category:'skills' },ruleset,27);
  const label=`<span class="jc-ink">${esc(name)}</span>${row.uses?.length?glyph('layers',13):''}`;
  const identity=control(select,'查看'+name+'的检定明细 · '+state,null,art+label,`class="jc-name" aria-expanded="${Boolean(selected && row.expanded)}"`);
  const source=sourceLabel(row);
  const classToggle=editable && !row.classSkillSources?.length ?
    `<input type="checkbox" aria-label="${esc(name+' · 基础本职')}" data-sheet-skill-field="classSkill" data-skill-id="${esc(id)}" ${row.classSkill?'checked':''}>` :
    `<span class="jc-flag" role="img" aria-label="${esc(source)}" data-checked="${Boolean(row.classSkill)}">${row.classSkill?glyph('check',13):''}</span>`;
  const action=locked ? `<button type="button" class="jc-locked" ${select} title="${esc(row.note)}">${glyph('lock',13)}${esc(state)}</button>` :
    control(rollAttr(roll),canRoll?`${name} · ${roll.expression} · ${row.note || state}`:'当前角色只读','dices','掷骰',
      `class="jc-roll sheet-skill-roll-btn" ${canRoll?'':'disabled'}`);
  const level=enabled?input(row,pool?'level':'ranks','等级',rating,'min="0"'):esc(rating);
  const misc=enabled?input(row,pool?'bonus':'misc',otherLabel,other):esc(signed(other));
  const specialty=enabled && pool?input(row,'specialties','专业',row.specialties):esc(row.specialties || '—');
  return `<div class="sheet-skill-row jc-row${selected?' is-current':''}" data-sheet-part="skill-${esc(id)}" data-skill-id="${esc(id)}" data-check-state="${esc(state)}" role="row">
    <div class="jc-who" role="cell">${favorite}${identity}</div>
    <div role="cell" class="jc-tag"><span>${esc(pool?row.category:row.abilityLabel)}</span></div>
    ${pool?'':`<div role="cell" class="jc-class" title="${esc('本职来源 · '+source)}">${classToggle}</div>`}
    <div role="cell" class="jc-rank" title="${esc(state)}">${level}</div>
    <div role="cell" class="jc-extra">${misc}</div>
    ${pool?`<div role="cell" class="jc-special" title="${esc(row.specialties || '')}">${specialty}</div>`:''}
    <div role="cell" class="jc-sum">${control(select,'查看加值明细',null,esc(result(row,pool)))}</div>
    <div role="cell" class="jc-test">${action}</div>
  </div>`;
}

function detail(row,{pool,editable,canRoll,ruleset,actor}) {
  const provenance=pool ? [['当前形态',row.formName],['分类',row.category],['专业',row.specialties]] :
    [['关联属性',row.abilityLabel],['本职来源',sourceLabel(row)],['受训',row.state]];
  const note=provenance.filter(([,v])=>v).map(([label,value])=>`<span>${esc(label)} <b>${esc(value)}</b></span>`).join('');
  const changes=(row.sources || []).filter(s=>s.value || s.mode==='set').map(s=>
    `<span${s.applied===false?' class="jc-muted"':''}>${esc(s.sourceLabel || s.label || '修正')} <b>${esc(s.mode==='set'?'='+s.value:signed(s.value))}</b>${s.applied===false?'（未叠加）':''}</span>`).join('');
  const options=(row.uses || []).map(use=>control(use.roll?rollAttr(use.roll):'',
    (use.calculation?.sources || []).filter(s=>s.applied && s.value).map(s=>s.label+' '+signed(s.value)).join(' · ') || use.label,
    'dices',esc(use.label+' '+signed(use.total)),!use.roll || !canRoll?'disabled':'')).join('');
  const allowDelete=!pool && editable && row.stored && !ruleset.actor?.cardLibrary?.linkedCard?.(actor.system,'skills',row.id);
  const card=`data-sheet-detail="skills" data-rc-id="${esc(row.id)}"${row.standardId?` data-native-skill="${esc(row.standardId)}"`:''}`;
  return `<div class="jc-detail"><div>${note}${changes}</div>
    ${row.note?`<p>${esc(row.note)}</p>`:''}
    <div>${options}${control(card,'查看规则卡详情','book-open','规则卡详情')}
    ${allowDelete?control(`data-sheet-skill-delete="${esc(row.id)}"`,'删除技能记录','trash-2',row.standardId?'清除投入':'删除记录','class="jc-danger"'):''}
    ${control('data-check-collapse','收起','chevron-down')}</div></div>`;
}

function summary(row,ctx) {
  const {pool,view}=ctx;
  let formula='';
  if (row) {
    const terms=row.terms.map(([key,val],i)=>`<span>${esc(key)} ${esc(key==='等级'?val:signed(val))}</span>`).join('<i>＋</i>');
    const sum=esc(row.locked ? row.state : '= '+result(row,pool));
    formula=`<button type="button" class="jc-equation" data-check-expand aria-expanded="${!!view.expanded}" title="查看来源、限制与规则卡">
      ${glyph('calculator',17)}<b>${esc(row.name)}</b><span class="jc-terms">${terms}</span><strong>${sum}</strong>${glyph(view.expanded?'chevron-down':'chevron-up',14)}</button>`;
  }
  return `<footer class="jc-footer">${row && view.expanded?detail(row,ctx):''}
    <div class="jc-base">${formula || '<span>没有匹配的技能</span>'}
      ${control('data-check-library','打开合集库中的技能','library','<span>打开合集库</span>','class="jc-link"')}</div></footer>`;
}

export function renderCheckTable({ruleset,actor,derived,editable=false,canRoll=true,searchQuery='',view={},favorites=[]}) {
  const config=ruleset.catalogue.compendium.checks;
  const pool=config.kind==='pool';
  const stars=new Set(favorites);
  const rows=config.rows(actor,derived,ruleset).map(r=>({...r,starred:stars.has(skillFavorite(ruleset,actor,r)),formName:derived.form?.name}));
  const ctx={actor,ruleset,pool,editable,canRoll,view};
  const all=filters(rows,pool);
  const [key,,match]=all.find(([id])=>id===view.filter) || all[0];
  const q=searchQuery.trim().toLowerCase();
  const shown=rows.filter(row=>match(row) && (!view.rollable || row.roll) &&
    (!q || [row.name,row.id,row.standardId,row.alias,row.category,row.specialties,row.abilityLabel,row.state,...(row.classSkillSources||[])]
      .some(s=>s && String(s).toLowerCase().includes(q)))).sort(compare(view.order));
  const current=shown.find(r=>r.id===view.selected) || shown[0];
  if (current) current.expanded=view.expanded;
  const head=pool?['分类','等级','附加','专业','骰池','检定']:['关联属性','本职','等级','杂项','总值','检定'];
  const columns=pool?['tag','rank','extra','special','sum','test']:['tag','class','rank','extra','sum','test'];
  const options=[['default','收藏和已投入优先'],['name','名称升序'],['reverse','名称降序'],['value','检定值优先'],['group',pool?'按分类':'按属性']];
  return `<section class="jc-table${pool?' jc-pool':''}" data-sheet-modern-checks>
    <div class="jc-tools"><div class="jc-filters" aria-label="筛选技能">${all.map(([id,label])=>
      `<button type="button" data-check-filter="${esc(id)}" aria-pressed="${id===key}">${id==='stars'?glyph('star',15):''}${esc(label)}${id==='all'?` <small>${rows.length}</small>`:''}</button>`).join('')}</div>
      <label class="jc-find">${glyph('search')}<input type="search" aria-label="搜索技能" data-sheet-skill-search maxlength="120" value="${esc(searchQuery)}" placeholder="搜索技能"><kbd>/</kbd></label>
      <details class="jc-options"><summary title="筛选与排序" aria-label="筛选与排序">${glyph('sliders',18)}</summary>
        <div><label>排列方式<select data-check-order>${options.map(([v,l])=>`<option value="${v}" ${view.order===v?'selected':''}>${l}</option>`).join('')}</select></label>
        <label><input type="checkbox" data-check-rollable ${view.rollable?'checked':''}>只看可掷骰</label>
        ${editable && !pool?control('data-sheet-skill-add','新建自定义技能或子专业','plus','自定义技能'):''}
        ${control('data-check-reset','重置排序和筛选','rotate-ccw','重置筛选')}</div></details>
    </div>
    <div class="jc-scroll" role="table" aria-label="技能与检定">
      <div role="row" class="jc-row jc-head"><div role="columnheader" class="jc-who">${control('data-check-sort','按名称排序',null,'技能名称'+glyph('swap',14))}</div>
      ${head.map((t,i)=>`<div role="columnheader" class="jc-${columns[i]}">${t}</div>`).join('')}</div>
      ${shown.length ? shown.map(row=>tableRow(row,current,ctx)).join(''):`<section class="jc-empty">${key==='stars'?'点技能左侧的星标即可收藏。':'没有匹配的技能。'}${control('data-check-reset','显示全部技能',null,'显示全部')}</section>`}
    </div>
    ${summary(current,ctx)}
  </section>`;
}
