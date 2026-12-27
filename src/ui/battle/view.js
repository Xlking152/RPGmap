import { contentImageAttributes } from '../../content/references.js';
import { templatePortraitUrl } from '../rule-icon-url.js';
import { renderIconBadge } from '../icon-badge.js';
import { artwork } from '../compendium/view.js';
import { ACTION_SAVE_LABELS, ACTION_SAVE_OUTCOME_LABELS } from '../../actions/ui/io.js';
import { formatDistance, resolveActiveDistanceUnit } from '../../measurement/units.js';
import { esc,icon,button } from './dialog.js';
import { meterMarkup } from './meters.js';
import { tabs } from './model.js';

const sign=n=>n>0?'+'+n:n;
const mini=(attr,title,symbol)=>button(attr+' class="bd-mini"',title,symbol);
const badge=(symbol,value,title)=>value!=null?`<span title="${esc(title)}">${icon(symbol,15)}${esc(value)}</span>`:'';

function stats(api,d,budget) {
  const c=d.combat || {};
  const core=badge('shield',d.defense?.ac ?? c.defense,'防御')+badge('bolt',sign(c.initiative),'先攻');
  if (budget) {
    const unit=resolveActiveDistanceUnit(api), distance=n=>formatDistance(n,unit);
    const remaining=distance(budget.remainingMeters);
    const travel=`还可移动 ${remaining} · 已移动 ${distance(budget.spentMeters)} · 速度 ${distance(budget.speedMeters)}`;
    const slots=[['standard','标准'],['move','移动'],['swift','迅捷'],['reaction','直觉']].map(([key,label])=>{
      const ready=budget[key]===1;
      const reason=ready?'可用':key==='swift' && budget.swiftConversion?'可用标准动作换取':
        key==='swift' && budget.reactionReserved?'已由直觉动作占用':key==='reaction' && budget.flatFooted?'措手不及，暂不可用':'不可用';
      const hint=label+'动作'+reason;
      return `<b data-action-left="${+ready}" title="${hint}" aria-label="${hint}">${label}<i>${+ready}</i></b>`;
    }).join('');
    return `${core}<span class="bd-stride" title="${esc(travel)}" aria-label="${esc(travel)}">${icon('footprints',14)}余 ${esc(remaining)}</span>
      <div class="bd-economy" role="group" aria-label="剩余动作">${slots}</div>`;
  }
  const speed=c.speedFeet==null?c.speed:resolveActiveDistanceUnit(api)==='m'?
    `${Math.round(c.speedFeet*3.048)/10} m`:`${c.speedFeet} ft`;
  return core+badge('footprints',speed,'速度') || badge('graduate',d.checks?.skills?.filter(s=>s.level>0).length,'已习得技能')+
    badge('repeat',d.variants?.length,'形态')+badge('gem',d.resources?.length,'资源池');
}

function meter(r,ruleset) {
  const shift=n=>`<button type="button" data-bd-step="${n}" aria-label="${esc(r.name)}${n<0?'减少':'增加'} 1"
    ${r.lockedSteps?.includes(n)?'disabled title="当前效果限制了资源调整，无法单独加减 1 点"':
      r.id!=='hp' && (n<0?r.current<=0:r.max>0&&r.current>=r.max)?'disabled':''}>${icon(n<0?'minus':'plus',13)}</button>`;
  const glyph=r.icon?renderIconBadge(r,{ruleset,size:15}):undefined;
  return `<div class="bd-pool" data-bd-pool="${esc(r.id)}">${meterMarkup(r,esc,'bd-meter',glyph)}
    ${r.editable===false || r.id.startsWith('slot:')?'':`<span class="bd-deltas">${shift(-1)}${shift(1)}</span>`}</div>`;
}
function hero(api,{actor,derived,token},model) {
  const name=token.name || actor.name;
  const photo=token.texture?.src || token.img || derived.form?.avatarDataUrl || actor.img ||
    actor.prototypeToken?.texture?.src || templatePortraitUrl(actor,api.ruleset);
  const identity=actor.system?.identity || {};
  const sub=model.menus?model.title:derived.form?.name || [identity.className || actor.system.classes?.[0]?.name,identity.level && identity.level+' 级'].filter(Boolean).join(' · ') || model.title;
  const badges=model.badges?.map(b=>`<span>${renderIconBadge(b,{ruleset:api.ruleset,size:15})}${esc(b.label)} ${esc(b.value)}</span>`).join('');
  const pools=model.meters.filter(m=>m.hud && m.id!=='hp');
  const hp=model.meters.find(m=>m.id==='hp');
  const states=model.options.status.filter(s=>s.active);
  const active=states.length?`<span class="bd-conditions" title="${esc(states.map(s=>s.name).join('、'))}">
    ${states.slice(0,2).map(s=>art({artId:s.id,name:s.name,category:'statuses'},api.ruleset,22)).join('')}
    ${states.length>2?`<span>+${states.length-2}</span>`:''}</span>`:'';
  return `<aside class="bd-hero">
    <button class="bd-portrait" data-hud-portrait type="button" aria-label="打开${esc(name)}角色卡" title="打开角色卡">
      <span class="bd-avatar">${photo?`<img alt="" draggable="false" ${contentImageAttributes(photo,esc)}>`:esc(name.slice(0,1))}</span>
      <span><b>${esc(name)}</b><small>${esc(sub)}</small></span>${active}${icon('chevron-right',16)}
    </button>
    <div class="bd-pools" data-crowded="${pools.length>1}">
      ${hp?meter(hp,api.ruleset):''}
      ${pools.length?`<div class="bd-resources">${pools.map(pool=>meter(pool,api.ruleset)).join('')}</div>`:''}
    </div>
    <div class="bd-stats${model.badges?' bd-badges':model.budget?' bd-turn':''}">${badges ?? stats(api,derived,model.budget)}</div></aside>`;
}

function navigation(model,page,owner,ruleset) {
  const links=model.menus || tabs.map(([id,label,glyph])=>({id,label:id==='spells' && model.spellTab || label,glyph}));
  const cards=model.menus?model.cardLabel:'已持有的规则卡';
  const custom=model.slots.map((s,i)=>{
    const title=s?`${s.label} · 右键编辑`:`自定义位置 ${i+1}`;
    const symbol=s?.type==='group'?'folder':s?.type==='check'?'calculator':s?'star':'plus';
    return `<button type="button" class="bd-custom" data-bd-custom="${i}" data-empty="${!s}" title="${esc(title)}"
      aria-pressed="${page.index===i}" aria-label="${esc(title)}">${icon(symbol,15)}<span>${esc(s?.label || '自定义')}</span></button>`;
  }).join('');
  return `<div class="bd-nav"><div class="bd-drop-owner">${icon('link',16)}<b>${esc(owner)}</b>仅添加快捷引用</div><div class="bd-tabs">
    ${links.map(m=>`<button type="button" data-hud-tab="${esc(m.id)}" aria-pressed="${page.tab===m.id}">${m.icon?renderIconBadge(m,{ruleset,size:17}):icon(m.glyph || 'layers')}${esc(m.label)}</button>`).join('')}
    ${custom?'<i class="bd-line"></i>'+custom:''}</div>
    <div class="bd-tools">${cards?mini('data-rc-shortcut=""',cards,'book-open'):''}${mini('data-bd-settings',model.menus?'战斗栏设置':'资源条与快捷位设置','sliders')}
    ${mini('data-hud-toggle','收起战斗栏','chevron-down')}</div></div>`;
}

function settings(model,gm) {
  return `<div class="bd-pop">
    ${model.menus?'':button('data-bd-bars','资源条联动','sliders','资源条联动')}
    ${gm && !model.menus?button('data-bd-reactions','反应卡','shield','反应卡'):''}
    ${model.slots.map((slot,i)=>button(`data-bd-edit="${i}"`,'编辑自定义位 '+(i+1),'pencil',`${i+1}　${slot?.label || '自定义位'}`)).join('')}
    ${model.allowMacros===false?'':`<div class="bd-macros">快捷宏 ${[0,1,2,3].map(i=>button(`data-bd-macro="${i}"`,model.macros[i]?.label || '编辑快捷宏 '+(i+1),'',String(i+1))).join('')}</div>`}
    ${button('data-hud-reset-pos','恢复战斗栏位置和大小','rotate-ccw','恢复位置和大小')}</div>`;
}

function filters(model,state,page) {
  const source=page.sources?.length?`<select aria-label="施法职业" data-bd-source>${page.sources.map(s=>`<option value="${esc(s.id)}" ${page.sourceId===s.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select>`:'';
  const chips=page.filters.map(({id,label,remaining})=>`<button type="button" data-bd-filter="${esc(id)}" aria-pressed="${page.filter===id}">${esc(label)}${remaining?`<small>${esc(remaining)}</small>`:''}</button>`).join('');
  const extra=page.group?`<button type="button" class="bd-edit-group" data-bd-edit="${page.index}">${icon('folder',15)}${esc(page.group.label)} <small>${page.group.refs.length} 项</small>${icon('pencil',14)}</button>
     <span class="bd-help">${icon('grip',15)} 拖动排序</span>`:
    model.menus?'':page.tab==='passive'?`<span class="bd-help"><i data-state="on"></i>已启用 <i data-state="if"></i>条件或说明</span>`:
    page.tab==='spells' && !chips?esc(model.spellHint || model.spellLabel):'';
  const go=n=>mini(`data-hud-page="${n}" ${page.page+n<0 || page.page+n>=page.pages?'disabled':''}`,n>0?'下一页':'上一页',n>0?'chevron-right':'prev');
  return `<div class="bd-line2">
    ${state.search?`<label class="bd-search">${icon('search',16)}<input data-bd-query placeholder="在当前分类中搜索" aria-label="搜索当前分类" type="search" value="${esc(state.query)}"></label>`:
      `<div class="bd-filters">${source}${chips}${extra || (!chips&&!source?`<span class="bd-help">${page.total} 项</span>`:'')}</div>`}
    ${mini('data-bd-search aria-keyshortcuts="/"',state.search?'关闭搜索 (Esc)':'搜索当前分类 (/)',state.search?'x':'search')}
    <i class="bd-line"></i><div class="bd-pager">${go(-1)}<span>${page.page+1} / ${page.pages}</span>${go(1)}</div></div>`;
}

export function art(r,ruleset,size=62) {
  if (!r?.category) return icon(r?.glyph || 'sparkles',Math.round(size*.55));
  return artwork({id:r.artId,name:r.name,source:'ruleset',category:r.category,icon:r.icon,
    iconTone:r.item?.iconTone},ruleset,size);
}

function tile(r,i,page,model,ruleset) {
  const draggable=Boolean(model.menus?r.pin:r.kind && r.kind!=='macro');
  const actionId=r.actionId || r.detail || r.ref;
  const info=r.detail?`<button type="button" data-rc-shortcut="${esc(r.detail)}" aria-label="查看「${esc(r.name)}」详情">${icon('info',14)}</button>`:'';
  const passive=!model.menus && page.tab==='passive';
  const pinned=model.pinned.some(p=>p.ref===r.ref);
  return `<div class="bd-tile" data-bd-row="${i}" data-ref="${esc(r.ref)}">
    <button class="bd-use" type="button" data-bd-use="${i}" data-hud-action-id="${esc(actionId)}"
      draggable="${draggable}" aria-label="${esc(r.name+(r.blocked?' · '+r.blocked:''))}" aria-disabled="${Boolean(r.blocked)}">
      <span class="bd-frame" data-empty="${r.count===0 || !!r.insufficient}">${art(r,ruleset)}
        ${passive?'':`<kbd>${i+1}</kbd>`}
        ${r.count!=null?`<b>${esc(r.count)}</b>`:''}${r.tone?`<i data-state="${r.tone}"></i>`:''}
      </span>
      <span class="bd-caption">${pinned?'★ ':''}${esc(r.name)}</span>
      ${passive?`<small>${esc(r.state)}</small>`:''}
    </button>${info}</div>`;
}

export function renderDeck(api,ctx,model,state,page,collapsed,customHeight) {
  if (collapsed) return `<div class="bd-fold"><span data-hud-drag>${icon('grip',15)} ${esc(ctx.token.name || ctx.actor.name)}</span>
    ${button('data-hud-toggle','展开战斗栏','chevron-up','战斗栏')}</div>`;
  const visible=page.visible.map((r,i)=>tile(r,i,page,model,api.ruleset)).join('');
  const add=page.canAdd?`<button class="bd-use bd-add" data-bd-edit="${page.index}" type="button"><span class="bd-frame">${icon('plus',24)}</span>添加</button>`:'';
  const empty=state.query?'没有匹配结果':!model.menus && page.tab==='spells'?'当前分类没有已登记的'+model.spellLabel:'当前角色暂无此类条目';
  const count=model.meters.filter(m=>m.hud).length;
  return `<div class="bd-shell" data-tab="${esc(page.tab)}" style="--n:${page.size};--rows:${Math.min(4,Math.max(count,2))};${customHeight?'height:'+customHeight+'px':''}">
    ${hero(api,ctx,model)}
    <section class="bd-board">
      ${navigation(model,page,ctx.token.name || ctx.actor.name,api.ruleset)}${filters(model,state,page)}
      <div class="bd-tray">${visible}${add}${!visible && !add?`<p>${esc(empty)}</p>`:''}</div>
    </section>
    <div data-hud-drag title="拖动战斗栏"></div><div data-hud-resize title="调整战斗栏高度"></div>
    ${state.settings?settings(model,ctx.gm):''}
  </div>`;
}

export function tooltip(row,ruleset) {
  const item=row.item || {};
  const level=row.level!=null?row.level+' 环':'';
  const meta=[level,row.source?.name || row.type,item.cost?.label && !level?item.cost.label:'',row.ref==='primary'?row.original:''].filter(Boolean);
  const damage=item.effects?.damage?.[0];
  const formula=row.info?.damage?.[0] || damage?.formula;
  const target=item.targeting;
  const range=target?.mode==='circle'?`半径 ${target.sizeMeters} m`:row.info?.rangeMeters || item.rangeMeters;
  const numbers=[];
  if (formula) numbers.push(badge('flame',`${formula} ${damage?.damageType || ''}`,'伤害'));
  if (range) numbers.push(badge('scan',typeof range==='number'?`${range} m`:range,'范围'));
  if (row.roll || row.trial?.expression) numbers.push(badge('dices',row.roll?.expression || row.trial.expression,'检定'));
  const dc=item.check?.kind==='save' && (row.info?.dc || item.check.dc);
  const save=dc?[ACTION_SAVE_LABELS[item.check.saveAbility] || '豁免','DC '+dc,ACTION_SAVE_OUTCOME_LABELS[item.check.saveOutcome]].filter(Boolean).join(' '):'';
  const resource=row.blocked || row.resource || row.state || row.trial?.message || item.useEffect;
  const summary=!numbers.length && (row.description || item.description || item.note);
  return `<div class="bd-tip-main"><span>${art(row,ruleset,42)}</span>
    <div><strong>${esc(row.name)}</strong><small>${esc(meta.join(' · '))}</small></div>${row.detail?icon('info',16):''}</div>
    ${numbers.length?`<div class="bd-tip-nums">${numbers.join('')}</div>`:''}
    ${summary?`<p>${esc(summary)}</p>`:''}
    ${save||resource?`<div class="bd-tip-foot"><span>${esc(save)}</span><b>${esc(resource)}</b></div>`:''}`;
}
