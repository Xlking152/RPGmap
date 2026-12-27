import { escapeHtml as esc } from '../html.js';
import { renderUiIcon } from '../icons.js';
import { artwork } from '../compendium/view.js';
import { effectChart, portrait } from './reader-chart.js';

const icon = (name,size=17)=>name ? renderUiIcon(name,{size}) : '';
const command = (id,label,glyph,style='',attrs='')=>`<button type="button" class="${style}" data-rb="${id}" ${attrs}>${icon(glyph,18)}${esc(label)}</button>`;
const tool = (id,label,glyph,attrs='')=>command(id,'',glyph,'rb-tool',`title="${esc(label)}" aria-label="${esc(label)}" ${attrs}`);
const notice = (value,warn=false)=>`<div class="rb-note${warn?' rb-warn':''}">${icon(warn?'alert':'info')}<span>${esc(value)}</span></div>`;
const pill = (text,style='',glyph='')=>text ? `<span class="rb-pill ${style}">${icon(glyph,15)}${esc(text)}</span>` : '';
export const tabs = [['origin','规则原文','book-open'],['effect','规则效果','scan-eye'],
  ['actor','角色应用','contact'],['settings','规则设置','sliders']];

export function readerShell(m,state) {
  const {id,title}=state;
  return `<header class="rb-title">
    ${icon('scroll',21)}<h2>${esc(title)}</h2>${pill(m.ruleset.catalogue?.compendium?.title || m.ruleset.title || m.ruleset.id)}
    <div class="rb-tools"><span data-rb-star></span>${tool('link','复制规则引用','link')}<i></i>
      ${state.canFloat?tool('float','浮动窗口，可同时操作地图','pin','aria-pressed="false"'):''}
      ${tool('expand','最大化','panels','aria-pressed="false"')}${tool('close','关闭规则卡详情 (Esc)','x','data-rc-close')}</div>
    </header>
    <div class="rb-hero"></div>
    <nav class="rb-tabs" role="tablist" aria-label="规则卡页面">${tabs.map(([key,label,glyph])=>
      `<button type="button" role="tab" id="${id}-${key}" aria-controls="${id}-page" data-rb-tab="${key}">${icon(glyph)}${label}</button>`).join('')}</nav>
    <section class="rb-page" id="${id}-page" role="tabpanel" tabindex="0"></section>
    <footer class="rb-footer"></footer><div class="rb-toast" role="status" aria-live="polite"></div>`;
}

export function readerStar(starred) {
  return tool('star',starred?'取消收藏':'加入我的收藏','star',`aria-pressed="${starred}"`);
}

export function readerHero(m) {
  const {meta,view:v,category,level,name,school,element,citation,status}=m;
  const feature=m.card?.access?.ref || m.card?.modules?.passive?.ref || m.item.ruleId;
  const picture=artwork({id:m.record?.id || m.spell?.id || m.skill?.id || feature || m.item.id || m.card?.id,
    name,category:feature && !m.record?'features':category,source:m.record?.source,icon:m.item.icon || v.icon || meta.icon},m.ruleset,94);
  const spell = category==='spells' || m.spell;
  const descriptors = [spell && level!=null ? pill(level+' 环','rb-level'):pill(m.type,'rb-level'), pill(school),
    element && pill(element, /火/.test(element)?'rb-heat':'', /火/.test(element)?'flame':''),
    ...v.tags.slice(0,3).map(tag=>pill(tag))].filter(Boolean).join('');
  return `<div class="rb-art">${picture}</div><div class="rb-meta">
    <div class="rb-names"><h1 title="${esc(name)}">${esc(name)}</h1>${meta.englishName?`<em>${esc(meta.englishName)}</em>`:''}</div>
    <div class="rb-descriptors">${descriptors}${citation?`<span class="rb-book" title="${esc(citation)}">${icon('book-marked',15)}<span>${esc(citation)}</span></span>`:''}</div></div>
    <span class="rb-mode ${v.mode==='manual'?'rb-muted':''}">${icon(v.mode==='manual'?'book-open':'circle-check',20)}${esc(status)}</span>`;
}

// Preserve the supplied text byte for byte in textContent. Paragraph spacing
// is visual only, including spaces after the sentence delimiters in old packs.
function paragraphs(value,spell=false) {
  const domain=spell && value.match(/^([\p{Script=Han}]{1,9}(?:领域|子域) [0-9] )/u)?.[1];
  const prefix=domain ? `<small class="rb-domain">${esc(domain)}</small>` : '';
  return value.slice(domain?.length || 0).split(/(?<=。 )(?=\S)/)
    .map((part,i)=>`<span>${i===0?prefix:''}${esc(part)}</span>`).join('');
}

function original(m,state) {
  const {view:v,excerpt,notes,citation,bookName,locator,name,type,facts}=m;
  const spell=m.category==='spells';
  const title=excerpt ? (spell?'法术描述':excerpt.label) : '规则原文';
  const reference=[bookName || citation,type,name].filter(Boolean);
  const factsMarkup=facts.map(([key,value,glyph])=>`<div><dt>${icon(glyph || 'scroll',16)}${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('');
  const related=[
    (m.shape || v.range || v.target) && command('range',m.shape==='扩散范围'?'范围与扩散':'目标与范围'),
    (m.save || v.check) && command('check',m.save?m.save+'豁免':'检定规则'),
    !m.target && !v.check && command('steps',v.mode==='manual'?'裁定说明':'应用效果'),
  ].filter(Boolean).join('');
  const supplemental=notes.length ? `<section class="rb-supplement"><h4>${m.card || !m.record?'卡片说明':'规则包说明'}</h4>
    ${notes.map(s=>`<div class="rb-prose">${paragraphs(s)}</div>`).join('')}</section>` : '';
  return `<div class="rb-origin">
    <div class="rb-paper-title"><span aria-hidden="true">✦</span><h3>${esc(title)}</h3><i></i>
      ${tool('smaller','减小字号','minus')}<span class="rb-sample">Aa</span>${tool('larger','增大字号','plus')}</div>
    <div class="rc-face">
      <article class="rb-scroll" tabindex="0" aria-label="规则正文">
        ${excerpt?`<div class="rb-prose" data-rb-text>${paragraphs(excerpt.text,spell)}</div>${excerpt.partial?notice('此处为节选，完整内容请查阅原书。'):''}`:
          notice(state.loading?'正在读取规则书…':'此条目尚未收录规则书原文。')}
        ${supplemental}
        ${!excerpt && !notes.length && v.instructions?`<h4>使用说明</h4><div class="rb-prose">${paragraphs(v.instructions)}</div>`:''}
      </article>
      <aside class="rb-aside" tabindex="0"><h3>${spell?'施法资料':'规则资料'}</h3><dl>${factsMarkup}</dl></aside>
    </div>
    <div class="rb-reference">${icon('library',15)}<div title="${esc(locator || citation)}">${m.record?.source==='local'?'<strong>本机规则书 · </strong>':''}${reference.map(esc).join('<i>／</i>')}${locator?`<small>${esc(locator)}</small>`:''}</div>
       ${state.locatable && state.canFloat?command('locate','在合集库定位','arrow-out'):''}</div>
    <aside class="rb-related"><h4>相关规则</h4><div>${related}</div></aside>
  </div>`;
}

function effects(m,state) {
  const chart=effectChart(m,state.id+'-ink');
  const friend=m.target?.includeAllies && !m.spell?.enemiesOnly && (m.spell?.damages || m.damage.length);
  const panel=chart || `<div class="rb-summary"><h3>${esc(m.type)}资料</h3>
    <dl>${m.facts.map(([title,value])=>`<div><dt>${esc(title)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></div>`;
  return `<div class="rb-effects">
    ${panel}
    <section class="rb-sequence"><h3>${m.view.mode==='manual'?'裁定说明':'结算顺序'}</h3>
      <ol>${m.steps.map(([title,body],i)=>`<li><span>${i+1}</span><div><b>${esc(title)}</b>${body ? `<p>${esc(body)}</p>`:''}</div></li>`).join('')}</ol>
      ${friend?notice('范围内的友方也可能受到伤害。',true):''}
    </section></div>`;
}

function application(m) {
  const {actor,view:v,spell,metrics,ledger}=m;
  if (!actor) return `<div class="rb-empty">${icon('contact',42)}<h3>尚未选择角色</h3>
    <p>在合集库选择角色或棋子，或从角色卡打开这条规则，即可查看应用结果。</p>
    ${command('steps','查看规则效果','scan-eye','rb-outline')}</div>`;
  const chooser=spell?.sources.length>1?`<label class="rb-choice">施法来源<select aria-label="施法来源" data-rb-source>
    <option value="" disabled ${!spell.sourceId?'selected':''}>请选择施法职业</option>${spell.sources.map(s=>
      `<option value="${esc(s.id)}"${s.id===spell.sourceId?' selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`:'';
  const warning=v.blocked || m.info.available;
  return `<section class="rb-apply"><div class="rb-subtitle"><h3>${esc(actor.name)}的${spell?'施法':'应用'}预览</h3>
    ${chooser}${pill('按当前角色计算','rb-calc','calculator')}</div>
    ${warning?notice(v.available,v.blocked):''}
    ${metrics.length?`<div class="rb-metrics">${metrics.map(({icon:glyph,label,value,hint})=>`<div class="${glyph==='flame'?'rb-offense':''}">
      <span>${icon(glyph,19)}${esc(label)}</span><b>${esc(value)}</b><small>${esc(hint)}</small></div>`).join('')}</div>`:''}
    <dl class="rb-ledger">${ledger.map(({icon:glyph,label,value,hint})=>`<div>
      <dt>${icon(glyph,18)}${esc(label)}</dt><dd>${esc(value)}</dd><dd>${esc(hint)}</dd></div>`).join('')}</dl>
    ${!ledger.length && spell && !spell.sourceId && !chooser?`<p class="rb-muted">当前角色没有匹配的施法来源。请先核对职业和法术列表。</p>`:''}
  </section>`;
}

function settings(m,state) {
  const groups=m.settings;
  const current=groups.find(g=>g.id===state.module) || groups.find(g=>g.id==='damage') || groups[0];
  const type=m.record?.source==='builtin'?'内置卡':m.record?.source==='local'?'本机规则书':m.card?'规则卡':'规则资料';
  return `<div class="rb-settings"><aside><h3>配置模块</h3><nav aria-label="配置模块">${groups.map(({id,label,glyph})=>
    command('module',label,glyph,'',`data-rb-module="${id}" aria-pressed="${current.id===id}"`)).join('')}</nav></aside>
    <section tabindex="0"><div class="rb-subtitle"><h3>${esc(current.label)}</h3>${pill(type+' · 只读','', 'lock')}</div>
      <dl class="rb-fields">${current.fields.map(([key,value])=>`<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
      ${notice(state.copyable?'可以另存为规则卡副本。原始规则和角色现有配置会保留。':'此处仅展示规则配置，不会变更来源或角色。')}
    </section></div>`;
}

export function readerPage(model,state) {
  return ({origin:original,effect:effects,actor:application,settings})[state.tab](model,state);
}

export function readerFooter(m,state) {
  const {actor,spell}=m;
  const identity=actor?.system?.identity;
  const sub=[identity?.className,identity?.level?identity.level+' 级':''].filter(Boolean).join(' · ');
  const who=`<div class="rb-owner"><span>${portrait(actor)}</span><div><b>${esc(actor?.name || '未选择角色')}</b>
    ${sub?`<small>${esc(sub)}</small>`:''}</div></div>`;
  const label=m.view.blocked?'查看条件':spell?.prepared?'已准备':spell?.known?'已登记':state.pinId || m.instance?'已持有':'';
  const actions=[];
  if (state.tab==='settings') {
    actions.push(command('back','返回','','rb-outline'));
    if (state.copyable) {
      if (state.editable) actions.push(command('edit','编辑副本','pencil','rb-outline'));
      actions.push(command('copy','保存为副本','copy-plus','rb-main','title="下载独立的规则卡 JSON 文件"'));
    }
  } else {
    if (state.canOpen) actions.push(command('sheet',spell?'查看法术书':'查看角色卡','book-open','rb-outline'));
    if (state.pinId) actions.push(command('pin',state.pinned?'移出快捷栏':'放入快捷栏','bottom', 'rb-main'));
    else if (state.grant) actions.push(command('grant','添加至角色','book-plus','rb-main'));
    else if (!state.canOpen) actions.push(command('close','关闭','','rb-outline'));
  }
  return `${who}${label?command('actor',label,m.view.blocked?'info':'check-check','rb-state'):''}<div class="rb-actions">${actions.join('')}</div>`;
}
