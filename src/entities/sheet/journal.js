import { encodeEntityData, escapeEntityHtml as esc } from '../sheet-renderer.js';
import { resourceMeters, meterMarkup } from '../../ui/battle/meters.js';
import { renderUiIcon } from '../../ui/icons.js';
import { renderAbilityRadarSvg } from './radar-chart.js';

const icon=(name,size=17)=>renderUiIcon(name,{size});
const signed=n=>Number(n)>0?'+'+n:String(n);
const button=(attrs,title,glyph,label='')=>`<button type="button" ${attrs} aria-label="${esc(title)}" title="${esc(title)}">${icon(glyph)}${label?`<span>${esc(label)}</span>`:''}</button>`;
function savingThrows(derived,config) {
  const saves=(derived.checks?.saves || []).slice(0,3);
  if (!saves.length) return '';
  return `<section class="jr-bottom"><h3>豁免检定</h3><div class="jr-saves">${saves.map(s=>{
    const n=s.totalBonus;
    const roll=config.saveRoll?.(s);
    return `<button type="button" ${roll?`data-sheet-roll="${encodeEntityData(roll)}"`:'disabled'} title="${esc(roll?.label || s.name)}">
      ${esc(s.name)} <b>${esc(signed(n))}</b></button>`;
  }).join('')}</div></section>`;
}
function stat(label,glyph,value,roll) {
  const tag=roll?'button':'div';
  return `<${tag}${roll?` type="button" data-sheet-roll="${encodeEntityData(roll)}" title="${esc(roll.label+' · '+roll.expression)}"`:''}>
    <span>${icon(glyph,14)}${esc(label)}</span><b>${esc(value ?? '—')}</b></${tag}>`;
}

export function journalHeader({actor,token,derived,ruleset,editable,canToggle,sheetContext,pills,avatar,
  progression,canUpgrade,healthSummary,permission,tokenSettings,utilities,variants,sheetDescription,displayName,
  statusStripHtml,unit,formatSpeedText,canRoll}) {
  const library=ruleset.catalogue.compendium;
  const config=library.checks;
  const pool=config.kind==='pool';
  const { combat={}, form }=derived;
  const bars=resourceMeters(actor,derived,library.battle).filter(r=>r.sheet);
  const fields=pool ? [form?.name,form?.identity?.geneLock || actor.system?.identity?.geneLock,form?.identity?.bloodline]
    : pills.filter(p=>p!==derived.sizeLabel);
  const subtitle=fields.filter(Boolean).join('  ·  ');
  const showAxes=!pool || derived.attributes?.length>=3;
  const canCycle=canRoll && pool && sheetDescription.variants?.length>1;
  const changeForm=canCycle?button('data-sheet-action="cycle-form" class="jr-major"','切换到下一个形态','repeat','切换形态'):'';
  const upgrade=canUpgrade?button('data-sheet-level-up class="jr-major"','打开升级与兼职向导','up-level','升级'):'';
  const editTitle=editable?'返回游玩':'编辑角色';
  const init=config.initiativeRoll?.(combat);
  const statistics=pool && !init && combat.defense==null && combat.speed==null && combat.speedFeet==null ?
    stat('资源池','sparkles',(derived.resources || []).length)+
    stat('已习得','graduate',(derived.checks?.skills || []).filter(s=>s.level>0).length)+stat('形态','repeat',derived.variants?.length || 0)
    : stat('防御','shield',derived.defense?.ac ?? combat.defense)+
      stat('先攻','bolt',init ? (pool?combat.initiative:signed(combat.initiative)) : null,init)+
      stat('速度','footprints',combat.speedFeet!=null ? formatSpeedText(combat.speedFeet,unit) : combat.speed);
  const hidden=!canRoll?'aria-disabled="true" inert':'';
  return `<header class="entity-sheet-header jr-header">
    <div class="jr-top">
      ${icon('contact',21)}<h2>角色卡</h2><span class="jr-rule">${esc(library.title)}</span>
      ${sheetContext.requiresApproval?'<span class="jr-perm">修改需审批</span>':!canToggle?'<span class="jr-perm">只读</span>':''}
      <span class="jr-space"></span>
      ${button('data-journal-profile','属性与检定','user','属性')}
      ${upgrade}${changeForm}
      ${canRoll?button('data-journal-bars','配置生命值与资源条联动','sliders','资源条'):''}
      ${canToggle?button(`data-sheet-mode-toggle aria-pressed="${editable}"`,editTitle,editable?'check':'pencil',editTitle):''}
      <details class="jr-menu"><summary aria-label="更多角色操作" title="更多角色操作">${icon('more')}</summary>
        <div class="jr-pop"><div>${permission}${tokenSettings}</div>
          ${healthSummary}${progression}<div class="sheet-hero-btn-group">${utilities}</div>
        </div>
      </details>
      <i></i>
      ${button('data-journal-pin aria-pressed="'+Boolean(sheetContext.pinned)+'"','固定窗口位置','pin')}
      ${button('data-journal-size','在全幅与靠右小窗之间切换','panels')}
      ${button('class="entity-sheet-close" data-sheet-action="close"','关闭角色卡','x')}
    </div>
    <aside class="jr-side">
      <div class="jr-banner">
        <div class="jr-person">${avatar}<div>${editable?`<input type="text" aria-label="角色名称" maxlength="80" value="${esc(displayName)}" data-actor-name>`:
          `<strong title="${esc(displayName)}">${esc(displayName)}</strong>`}
          <div title="${esc(subtitle)}">${esc(subtitle)}</div></div>
          ${button('data-journal-close-profile','收起属性','x')}</div>
        ${bars[0]?.id==='hp'?meterMarkup(bars[0],esc,'jr-meter'):''}
        ${bars.some(r=>r.id!=='hp')?`<div class="jr-meters">${bars.filter(r=>r.id!=='hp').map(r=>meterMarkup(r,esc,'jr-meter')).join('')}</div>`:''}
        <div class="jr-triad">${statistics}</div>
      </div>
      ${statusStripHtml}
      <div class="jr-vitals">
        <div class="jr-label"><h3>属性检定</h3><span>${icon('dices',15)}${canRoll && showAxes?'点击属性掷骰':!canRoll?'只读预览':'未录入属性'}</span></div>
        <div class="jr-axes" ${hidden}>${showAxes?renderAbilityRadarSvg(actor,derived,{ruleset,journal:true}):'<p>当前形态缺少完整属性。<br>导入角色卡后在这里查看。</p>'}</div>
        ${pool?`<section class="jr-bottom"><h3>当前形态</h3>${variants || `<b>${esc(form?.name || '无形态')}</b>`}</section>`:
          `<div ${hidden}>${savingThrows(derived,config)}</div>`}
      </div>
    </aside>
  </header>`;
}

export function journalGeometry(win,index=0,compact=false) {
  const vw=win.innerWidth, vh=win.innerHeight;
  const width=Math.min(compact?740:1360, vw-(vw<740?12:vw<1400?40:94));
  const height=Math.min(854, vh-(vh<750?20:vh<900?42:92));
  const left=compact?vw-width-12:Math.min((vw-width)/2+index*20,vw-width-6);
  const top=Math.min((vh-height)/2+(vh>920?21:0)+index*10,vh-height-6);
  return {left:Math.max(6,left),top:Math.max(6,top),width,height};
}
