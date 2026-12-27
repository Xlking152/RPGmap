import { escapeHtml as esc } from './html.js';

const signed = n=>n>0?'+'+n:String(n);

// The wizard replaces its body on each change. Keep the input node in place
// while an IME is composing Chinese text.
export function bindSettledInput(field, update) {
  if (!field) return;
  field.addEventListener('input', event => {
    if (!event.isComposing) update(event);
  });
  field.addEventListener('compositionend', update);
}

export function renderDraftReview(config,draft,art) {
  const stats=Object.keys(config.abilities).map(k=>config.abilities[k]+' '+draft.attributes[k]+' ('+signed(draft.modifiers[k])+')');
  return '<div class="rpg-lu-choice-box"><strong>'+(art?.(draft.race,'races',30)||'')+esc(draft.name)+' · '+esc(draft.race.name)+'</strong><div>'+
    esc(stats.join(' · '))+'</div><small>购点 '+draft.spent+' / '+draft.budget+' · 速度 '+Number(draft.race.speed||30)+' 尺</small></div>';
}

export function renderAbilityDraft(config,settings,draft,art) {
  const labels = Object.entries(config.abilities);
  const field=(name,label,options,current)=>'<label>'+esc(label)+'<select class="rpg-lu-search" data-build="'+name+'">'+
    options.map(([value,text])=>'<option value="'+esc(String(value))+'" '+(current===value?'selected':'')+'>'+esc(String(text))+'</option>').join('')+
    '</select></label>';
  const cost=(k)=>config.costs[settings.scores[k]];
  const left=draft.budget-draft.spent;
  return '<div class="rpg-builder-fields">'+
    '<label>角色名称<input type="text" autocomplete="off" class="rpg-lu-search" data-build="name" maxlength="80" value="'+esc(settings.name)+'"></label>'+
    '<div class="ci-race">'+(draft.race && art ? art(draft.race,'races',38):'')+
      field('raceId','种族',config.races.map(r=>[r.id,r.name]),settings.raceId)+'</div>'+
    (draft.race?.flexible?field('racialAbility','种族加值 +2',labels,settings.racialAbility):'')+
    field('budget','战役购点',config.budgets.map(n=>[n,n+' 点']),settings.budget)+'</div>'+
    '<div class="rpg-lu-row"><span>快速分配</span>'+config.presets.map((p,n)=>'<button type="button" class="rpg-lu-btn" data-build-preset="'+n+'">'+esc(p.name)+'</button>').join('')+'</div>'+
    '<div class="rpg-builder-budget"><strong>属性购点</strong><span aria-live="polite">已用 '+draft.spent+' / '+draft.budget+' · 剩余 '+left+'</span></div>'+
    '<div class="rpg-builder-stats">'+labels.map(([key,label])=>{
      const score=settings.scores[key];
      const change=(d)=>'<button type="button" class="rpg-lu-btn" data-build-stat="'+key+'" data-delta="'+d+'" aria-label="'+
        esc((d===1?'提高':'降低')+label)+'" '+(!Object.hasOwn(config.costs,score+d)?'disabled':'')+'>'+(d===1?'+':'−')+'</button>';
      return '<div class="rpg-lu-choice-box"><div class="rpg-builder-budget"><strong>'+esc(label)+'</strong><small>花费 '+cost(key)+' 点</small></div>'+
        '<div class="rpg-builder-budget"><span class="rpg-lu-row">'+change(-1)+'<b>'+score+'</b>'+change(1)+'</span>'+
        '<span class="rpg-builder-value">'+draft.attributes[key]+' ('+signed(draft.modifiers[key])+')</span></div>'+
        '<small>种族调整 '+signed(draft.bonus[key]||0)+' · 最终值及修正</small></div>';
    }).join('')+'</div>'+
    '<div class="rpg-lu-errors" role="alert" '+(draft.errors.length?'':'hidden')+'>'+draft.errors.map(esc).join('<br>')+'</div>'+
    '<small>'+draft.warnings.map(esc).join(' ')+'</small>';
}

export function bindAbilityDraft(root,config,settings,refresh) {
  root.querySelectorAll('[data-build]').forEach(field=>{
    const key=field.dataset.build;
    const update=()=>{
      settings[key]=key==='budget'?Number(field.value):field.value;
      const range=key==='name'?[field.selectionStart,field.selectionEnd]:null;
      refresh();
      const next=root.querySelector('[data-build="'+key+'"]');
      next?.focus();
      if (range) next?.setSelectionRange(...range);
    };
    if (key==='name') bindSettledInput(field,update);
    else field.addEventListener('change',update);
  });
  root.querySelectorAll('[data-build-preset]').forEach(btn=>btn.addEventListener('click',()=>{
    const choice=config.defaults(settings.name,settings.budget,Number(btn.dataset.buildPreset));
    settings.scores=choice.scores;
    settings.racialAbility=choice.racialAbility;
    refresh();
  }));
  root.querySelectorAll('[data-build-stat]').forEach(btn=>btn.addEventListener('click',()=>{
    const {buildStat,delta}=btn.dataset;
    const next=settings.scores[buildStat]+Number(delta);
    if (Object.hasOwn(config.costs,next)) settings.scores[buildStat]=next;
    refresh();
    root.querySelector('[data-build-stat="'+buildStat+'"][data-delta="'+delta+'"]')?.focus();
  }));
}
