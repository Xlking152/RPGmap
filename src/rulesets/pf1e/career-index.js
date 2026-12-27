import { checkCareer, resolveArchetypes } from './careers.js';
import { escapeHtml as esc } from '../../ui/html.js';

const groups={core:'核心职业',base:'基础职业',hybrid:'混合职业',unchained:'解放职业',occult:'异能职业',
  other:'其他职业',npc:'NPC 职业',prestige:'进阶职业',mythic:'神话道途'};
const nameOf=v=>typeof v==='string'?v:v?.name || v?.featureId || v?.id || '';
const entries=(obj,key)=>Array.isArray(obj?.[key])?obj[key]:[];
const changes=a=>[...entries(a,'replaces'),...entries(a,'alters'),...entries(a,'grants')];
const PAGE_SIZE=8;

// Use the same collision and prior-level rules as the authority. The visible
// page, search query and highlighted row never form part of the commit plan.
export function variantOptions(cls,existing,selected,catalog) {
  const choices=catalog.filter(a=>a.baseClassId===cls.id);
  const bound=new Set([existing?.archetypeId,...entries(existing,'archetypeIds')].filter(Boolean));
  return choices.map(item=>{
    const chosen=selected.includes(item.id), fixed=bound.has(item.id);
    const errors=[],warnings=[];
    const ids=chosen?selected:[...selected,item.id];
    resolveArchetypes(cls,existing,{archetypeIds:ids},choices,errors,warnings);
    const blocked=!chosen && errors.length>0;
    const conflict=errors.some(msg=>msg.includes('冲突'));
    const badge=fixed?'已绑定':chosen?'已选':item.support==='reference'?'仅查阅':conflict?'有冲突':blocked?'不可选':warnings.length?'需核实':'';
    return {item, chosen, badge, fixed, blocked, errors, warnings, conflict};
  });
}

// Group by actual level, not array position. Some variants grant abilities
// with no corresponding loss or modify several abilities on the same level.
export function variantDifferences(item,cls) {
  const rows=new Map();
  for (const kind of ['replaces','alters','grants']) {
    for (const ability of entries(item,kind)) {
      const feature=entries(cls,'classFeatures').find(f=>f.id===(ability?.id || ability?.featureId || ability));
      const level=Number(ability?.level || feature?.level) || 0;
      if (!rows.has(level)) rows.set(level,{level,from:[],to:[]});
      const row=rows.get(level);
      const title=ability?.name || feature?.name || nameOf(ability);
      if (kind==='grants') row.to.push(title);
      else row.from.push((kind==='alters'?'调整 · ':'')+title);
    }
  }
  return [...rows.values()].sort((a,b)=>(a.level || Infinity)-(b.level || Infinity));
}

function classOptions(classes,actor,selected) {
  const system=actor.system;
  return classes.map(item=>{
    const errors=[],warnings=[];
    const current=system.classes?.find(c=>(c.classPackId||c.id)===item.id);
    if (item.kind==='mythic') {
      if (item.support==='reference') errors.push('此道途仅供查阅');
      else if (system.mythic?.rank && system.mythic.pathId!==item.id) errors.push('已有其他神话道途');
      else if (system.mythic?.rank>=item.maxRank) errors.push('已达最高阶层');
    } else {
      checkCareer(item,system,(current?.level || 0)+1,{prerequisitesConfirmed:true},errors,warnings);
    }
    const chosen=selected===item.id;
    const badge=item.support==='reference'?'仅查阅':errors.length?'条件不足':chosen?'已选':current?'已有':warnings.length?'需核实':'';
    return {item,chosen,badge,blocked:errors.length>0,errors,warnings};
  });
}

export function indexPage(state,actor,classes,catalog) {
  const cls=classes.find(c=>c.id===state.classId);
  const existing=actor.system.classes || [];
  const actual=existing.find(c=>(c.classPackId || c.id)===state.classId);
  const variants=cls ? variantOptions(cls,actual,state.archetypeIds,catalog) : [];
  const viewing=!!(state.variants && variants.length);
  const query=state.query.toLocaleLowerCase().trim();
  const all=viewing?variants:classOptions(classes.filter(c=>query || (c.kind||'core')===state.group),actor,state.classId);
  const filtered=all.filter(({item,chosen,blocked})=>{
    if (state.scope==='chosen' && !chosen || state.scope==='available' && blocked) return false;
    return !query || [item.id,item.name,...changes(item).map(nameOf)].some(v=>v && String(v).toLocaleLowerCase().includes(query));
  });
  const pages=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
  const page=Math.max(0,Math.min(pages-1,state.page || 0));
  const visible=filtered.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE);
  const detail=visible.find(r=>r.item.id===state.inspect) || visible.find(r=>r.chosen) || visible[0];
  return {cls,actual,existing,variants,viewing,filtered,detail,visible,page,pages};
}

const btn=(attrs,body,extra='')=>`<button type="button" ${attrs} ${extra}>${body}</button>`;
const flag=(label,warning)=>label?`<span class="ci-flag${warning?' ci-blocked':''}">${esc(label)}</span>`:'';
const message=(icon,body,warn=false)=>body?`<div class="ci-note${warn?' ci-alert':''}">${icon(warn?'alert':'info')}${esc(body)}</div>`:'';

function branchList(data,state,allClasses,creation,preview,icon) {
  const {existing,actual,cls,variants,viewing}=data;
  const kinds=[...new Set(allClasses.map(c=>c.kind||'core'))];
  const base=kinds.filter(k=>!['prestige','mythic'].includes(k));
  const path=cls && (cls.kind || 'core')===state.group ? `
    ${btn('data-lu-classes',esc(cls.name),'class="'+(!viewing?'on':'')+'"')}
    ${variants.length?btn('data-lu-variants','职业变体','class="'+(viewing?'on':'')+'"'):''}` : '';
  const family=(id,label,glyph,active)=>btn(`data-lu-branch="${id}"`,icon(glyph)+`<b>${esc(label)}</b>`+icon(active?'chevron-up':'chevron-down',14),
    `class="ci-branch${active?' on':''}" aria-expanded="${active}"`);
  const extra=(id,label,glyph)=>kinds.includes(id)?family(id,label,glyph,state.group===id)+
    (state.group===id && path?`<div class="ci-path">${path}</div>`:''):'';
  const level=preview.nextClassLevel || (actual?.level || 0)+1;
  const total=existing.filter(c=>c!==actual).map(c=>`${esc(c.name)} ${Number(c.level)} 级`);
  if (!total.length && !existing.length && preview.before?.totalLevel && !creation) total.push(`原有等级 ${Number(preview.before.totalLevel)} 级`);
  const result=cls?`${esc(cls.name)} ${level} ${cls.kind==='mythic'?'阶':'级'}`:'请选择职业';
  return `<aside class="ci-paths"><h3>职业路径</h3><p>选择本次${creation?'建卡':'升级'}方向</p>
    ${existing.map(c=>btn(`data-lu-continue="${esc(c.classPackId || c.id)}"`,icon('up-level')+'继续'+esc(c.name),
      `class="ci-branch${actual===c?' ci-active':''}" ${allClasses.some(d=>d.id===(c.classPackId || c.id))?'':'disabled title="职业包中无此记录"'}`)).join('')}
    ${base.length?family('base',creation || !existing.length?'基础与核心职业':'新增兼职','fork',base.includes(state.group)):''}
    ${base.includes(state.group)?`<div class="ci-path"><select aria-label="职业类别" data-lu-group>
      ${base.map(id=>`<option value="${esc(id)}" ${state.group===id?'selected':''}>${esc(groups[id] || id)}</option>`).join('')}
      </select>${path}</div>`:''}
    ${extra('prestige','进阶职业','award')}${extra('mythic','神话道途','gem')}
    <div class="ci-prediction"><span>${creation?'初始职业':'升级后'}</span>${total.length?`<b>${total.join(' ＋ ')}</b>`:''}
    <strong>${total.length?'＋ ':''}${result}</strong></div></aside>`;
}

function variantPane(view,state,preview,icon) {
  const {detail,cls,actual,variants}=view;
  const {item,chosen,fixed,blocked,errors,warnings}=detail;
  const levels=variantDifferences(item,cls);
  const first=levels.find(r=>r.level && r.from.length);
  const next=preview.nextClassLevel || (actual?.level || 0)+1;
  const conflicts=variants.filter(row=>row.conflict && !row.chosen);
  const note=first ? `首次替换在${cls.name} ${first.level} 级，本次${actual?'升级':'选择'}后为${cls.name} ${next} 级。` :
    `${cls.name} ${next} 级 · ${item.summary || '请按规则书核实该变体的适用条件。'}`;
  return `${message(icon,note)}
    ${levels.length?`<table class="ci-comparison"><thead><tr><th>职业等级</th><th>原有能力</th><th></th><th>变体获得</th></tr></thead>
      <tbody>${levels.map(r=>`<tr class="${r.level===next?'now':''}"><td>${r.level?r.level+' 级':'未标明'}</td>
        <td>${esc(r.from.join('、') || '—')}</td><td>${icon('right',14)}</td><td>${esc(r.to.join('、') || '—')}</td></tr>`).join('')}</tbody></table>`:''}
    ${chosen && conflicts.length?message(icon,conflicts[0].errors.find(m=>m.includes('冲突'))+`。共 ${conflicts.length} 项不兼容。`,true):''}
    ${[...errors,...warnings].map(text=>message(icon,text,true)).join('')}
    ${fixed?message(icon,'已随职业绑定，升级时不能取消。'):blocked?'':`<div class="ci-buttons">${btn(`data-lu-toggle="${esc(item.id)}"`,chosen?'取消选择':'选择此变体','class="rpg-lu-btn"')}</div>`}
    ${item.summary && first?`<p>${esc(item.summary)}</p>`:''}`;
}

function classPane(view,state,preview,icon,requirements,art) {
  const {detail,variants}=view;
  const {item,chosen,errors,warnings}=detail;
  const features=entries(item,'classFeatures');
  return `<p>${esc(item.summary || '')}</p>
    ${errors.map(m=>message(icon,m,true)).join('')}
    ${chosen?`<div class="ci-buttons">
      ${variants.length?btn('data-lu-variants',icon('fork')+'查看职业变体 · '+variants.length,'class="rpg-lu-btn primary"'):''}
      ${btn('data-lu-conditions',icon('check-check')+'条件与选择结果','class="rpg-lu-btn"')}</div>
      ${requirements}`:warnings.map(m=>message(icon,m,true)).join('')}
    ${features.length?`<h4>职业成长</h4><div class="ci-growth">${features.map(f=>`<div>${art(f,'features',24)}<span>${Number(f.level) || '—'} 级</span><b>${esc(f.name)}</b></div>`).join('')}</div>`:''}`;
}

export function careerIndex({state,data,context,creation,preview,icon,art,requirements,errors}) {
  const {cls,viewing,detail,filtered,visible,page,pages}=data;
  const header=viewing?cls.name+'变体':state.query?'检索职业':groups[state.group] || state.group;
  const path=branchList(data,state,context.classes,creation,preview,icon);
  const current=state.archetypeIds.length;
  const names=data.variants.filter(r=>r.chosen).map(r=>r.item.name);
  const tools=`<div class="ci-list-head"><h3>${esc(header)}</h3><span>${filtered.length} 项</span></div>
    <label class="ci-find">${icon('search')}<input type="search" data-lu-query aria-label="搜索${viewing?'变体':'职业'}" maxlength="120"
      placeholder="${viewing?'搜索名称或替换能力':'跨类别搜索职业或 ID'}" value="${esc(state.query)}"><kbd>/</kbd></label>
    <div class="ci-filters">${[['all','全部'],['available','仅看可选'],['chosen','已选 '+(viewing?current:Number(!!cls))]].map(([id,label])=>
      btn(`data-lu-scope="${id}"`,label,`aria-pressed="${(state.scope||'all')===id}"`)).join('')}</div>`;
  const list=visible.map(row=>{
    const {item,blocked,chosen,badge,fixed}=row;
    const id=esc(item.id);
    const entry=viewing?`<input type="checkbox" data-lu-archetype value="${id}" aria-label="选择${esc(item.name)}" ${chosen?'checked':''} ${blocked || fixed?'disabled':''}>${art(item,'archetypes',29)}`:
      art(item,'classes',32);
    return `<div class="ci-entry${row===detail?' on':''}">${entry}${btn(viewing || blocked?`data-lu-inspect="${id}"`:`data-lu-class="${id}"`,
      `<b>${esc(item.name)}</b>${flag(badge,blocked && item.support!=='reference')}${icon('chevron-right',13)}`,`title="${esc(item.name)}"` )}</div>`;
  }).join('');
  const title=detail?.item;
  const banner=title?`<div class="ci-banner">${art(title,viewing?'archetypes':'classes',50)}
    <div><h3>${esc(title.name)}</h3><span>${viewing?esc(cls.name)+'变体 · 替换 '+entries(title,'replaces').length+' 项职业能力':
      title.kind==='mythic'?'神话道途':esc([groups[title.kind],title.hitDie && '生命骰 '+title.hitDie,
        title.skillRanksPerLevel && '技能 '+title.skillRanksPerLevel+' + 智力调整值'].filter(Boolean).join(' · '))}</span></div>
    ${flag(detail.chosen?'已选择':detail.badge,detail.blocked)}</div>`:'';
  const conditions=`<h3>条件与选择结果</h3>${errors}
    <div class="ci-result"><b>${esc(cls?.name || '未选择职业')} ${preview.nextClassLevel || ''}${preview.mythic?' 阶':' 级'}</b>
      <span>已选变体 · ${esc(names.join('、') || '无')}</span>
      <span>本级获得 · ${esc((preview.autoFeatures || []).map(o=>o.name).join('、') || '无自动特性')}</span></div>
    ${requirements}${(preview.warnings || []).map(t=>message(icon,t,true)).join('')}`;
  const pane=state.conditions?conditions:!detail?`<h3>没有相符的条目</h3>${btn('data-lu-reset','重置检索','class="rpg-lu-btn"')}`:
    banner+(viewing?variantPane(data,state,preview,icon):classPane(data,state,preview,icon,requirements,art)+(detail.chosen?errors:''));
  return `<div class="ci-frame">${path}<section class="ci-middle">${tools}<div class="ci-results">${list || '<p>暂无匹配项</p>'}</div>
    <div class="ci-pages"><span>${filtered.length?page+1:0} / ${filtered.length?pages:0} 页</span>
      ${btn('data-lu-page="-1" aria-label="上一页"',icon('prev'),page?'':'disabled')}
      ${btn('data-lu-page="1" aria-label="下一页"',icon('chevron-right'),page+1<pages?'':'disabled')}</div>
    </section><section class="ci-detail">${pane}</section></div>`;
}
