import { bindSettledInput } from '../../ui/ability-draft.js';

export function browseCareer(state,options={}) {
  Object.assign(state,{ page:0, scope:'all', inspect:'', query:'', conditions:false, ...options });
}
export function selectCareer(state,cls,bound,creation) {
  if (!cls || cls.support==='reference') return;
  if (state.classId!==cls.id) {
    Object.assign(state,{
      classId:cls.id, archetypeIds:[...bound(cls.id)], favoredBonus:'', castingSourceIds:[],
      prerequisitesConfirmed:false, skillAllocations:{}, abilityBump:'', chosenFeats:[], chosenFeatures:[],
      hpRoll:null, hpMode:creation?'max':state.hpMode==='roll'?'average':state.hpMode,
    });
  }
  browseCareer(state,{group:cls.kind || 'core', variants:false, inspect:cls.id});
}

export function bindCareerIndex(backdrop,state,context,bound,creation,render) {
  const branch=group=>browseCareer(state,{group,variants:false});
  const classes=context.classes;
  const changeClass=(id,show)=>{
    const cls=classes.find(c=>c.id===id);
    selectCareer(state,cls,bound,creation);
    if (show) state.variants=true;
    else {
      const list=classes.filter(c=>(c.kind || 'core')===state.group);
      state.page=Math.max(0,Math.floor(list.indexOf(cls)/8));
    }
  };
  const click=(selector,handle)=>backdrop.querySelectorAll(`[data-lu-${selector}]`).forEach(btn=>{
    btn.addEventListener('click',()=>{
      handle(btn.getAttribute('data-lu-'+selector));
      render();
    });
  });
  click('branch',id=>branch(id==='base'?(classes.some(c=>c.kind==='core')?'core':classes[0]?.kind || 'core'):id));
  click('continue',id=>changeClass(id,true));
  click('class',id=>changeClass(id,false));
  click('classes',()=>changeClass(state.classId,false));
  click('variants',()=>browseCareer(state,{variants:true,inspect:state.archetypeIds[0] || ''}));
  click('scope',scope=>browseCareer(state,{scope,query:state.query}));
  click('inspect',id=>{state.inspect=id;state.conditions=false;});
  click('conditions',()=>{ state.conditions=!state.conditions; });
  click('reset',()=>browseCareer(state));
  click('page',n=>{state.page+=Number(n);state.inspect='';state.conditions=false;});
  backdrop.querySelector('[data-lu-group]')?.addEventListener('change',e=>{branch(e.target.value);render();});
  bindSettledInput(backdrop.querySelector('[data-lu-query]'),e=>{
    const caret=e.target.selectionStart;
    browseCareer(state,{scope:state.scope,query:e.target.value});
    render();
    const input=backdrop.querySelector('[data-lu-query]');
    input?.focus({preventScroll:true});
    input?.setSelectionRange(caret,caret);
  });
  const toggle=id=>{
    if (bound(state.classId).includes(id)) return;
    const control=[...backdrop.querySelectorAll('[data-lu-archetype]')].find(el=>el.value===id);
    if (!control || control.disabled) return;
    state.archetypeIds=state.archetypeIds.includes(id)?state.archetypeIds.filter(v=>v!==id):[...state.archetypeIds,id];
    state.chosenFeatures=[];
    state.inspect=id;
    state.conditions=false;
    if (state.scope==='chosen') state.page=0;
  };
  click('toggle',toggle);
  backdrop.querySelectorAll('[data-lu-archetype]').forEach(el=>el.addEventListener('change',()=>{toggle(el.value);render();}));
  backdrop.querySelector('[data-lu-confirm]')?.addEventListener('change',e=>{ state.prerequisitesConfirmed=e.target.checked;render(); });
  backdrop.querySelectorAll('[data-lu-source]').forEach(el=>el.addEventListener('change',()=>{
    state.castingSourceIds[Number(el.dataset.luSource)]=el.value;
    render();
  }));
}
