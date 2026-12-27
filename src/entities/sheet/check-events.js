import { preferences, toggleFavorite } from '../../ui/compendium/preferences.js';
import { skillFavorite } from './check-table.js';
import { nativeSkillRecord } from '../../ui/compendium/directory.js';

export function createCheckController({api, derive, update, status}) {
  const views = new Map(), writes = new Map();
  // A fast second change can otherwise be submitted with the world revision
  // from before the first change. Never retry a conflicting edit silently.
  function enqueue(actorId,save) {
    const run=(writes.get(actorId) || Promise.resolve()).then(save);
    const settled=run.catch(()=>{}).finally(()=>{
      if (writes.get(actorId)===settled) writes.delete(actorId);
    });
    writes.set(actorId,settled);
    return run;
  }
  const config = () => !api.ruleset.ui?.layout && api.ruleset.catalogue?.compendium?.checks;
  const rows = actor => config().rows(actor,derive(actor));
  function view(record) {
    if (!views.has(record.key)) views.set(record.key,{});
    return views.get(record.key);
  }
  function reset(record) {
    views.delete(record.key);
    update(record,true);
  }
  function click(event,record,actor) {
    if (!config()) return false;
    const button=event.target.closest('.jc-table button');
    const row=event.target.closest('.jc-table .sheet-skill-row');
    if (!button && (!row || event.target.closest('label,input,select,textarea'))) return false;
    const state=view(record);
    const data=button?.dataset || {};
    let top=false;
    if (data.checkStar != null) {
      const item=rows(actor).find(r=>r.id===data.checkStar);
      if (item) toggleFavorite(api,skillFavorite(api.ruleset,actor,item));
      return true;
    }
    if (data.checkReset != null) { reset(record);return true; }
    if (data.checkFilter != null) {
      state.filter=data.checkFilter;
      state.expanded=false;
      top=true;
    } else if (data.checkSort != null) {
      state.order=state.order==='name'?'reverse':'name';
      top=true;
    } else if (data.checkExpand != null || data.checkCollapse != null) {
      state.expanded=!state.expanded;
    } else if (data.checkSelect != null || !button && row) {
      const selected=row.classList.contains('is-current');
      state.selected=row.dataset.skillId;
      state.expanded=Boolean(button) && (!selected || !state.expanded);
    } else return false;
    update(record,top);
    return true;
  }
  function change(target,record) {
    if (!target.matches('[data-check-order],[data-check-rollable]')) return false;
    if (target.matches('[data-check-order]')) view(record).order=target.value;
    else view(record).rollable=target.checked;
    target.closest('details').open=false;
    update(record,true);
    return true;
  }
  function edit(actor,token,control) {
    const {skillId,skillForm,sheetSkillField:field}=control.dataset;
    const row=rows(actor).find(item=>item.id===skillId);
    if (!row || (row.formId && (row.formId!==skillForm || token?.actorLink===false))) return;
    const value=control.type==='checkbox' ? control.checked : control.type==='number' ?
      control.valueAsNumber : control.value;
    const operation=config().change(actor,row,field,value);
    if (!operation) return;
    const label={classSkill:'基础本职',ranks:'等级',misc:'杂项',level:'等级',bonus:'附加',specialties:'专业'}[field];
    const text=typeof value==='boolean'?(value?'是':'否'):value;
    return { operation, summaryLine:`修改「${row.name}」${label}为${text}`, source:'entities:skill.field' };
  }
  // Compare with the live canonical form and effects, not a pending edit
  // preview or an old button retained across a network update.
  function liveRoll(actor,spec) {
    const row=rows(actor).find(s=>s.id===spec.skillId);
    const current=spec.useId ? row?.uses?.find(use=>use.id===spec.useId)?.roll : row?.roll;
    if (!current || current.expression!==spec.expression || current.formId!==spec.formId || current.label!==spec.label) {
      status('技能不可用或检定值已变化，请核对当前形态及待审批修改');
      return null;
    }
    return current;
  }
  function detail(actor,id,derived) {
    if (!config()) return;
    const item=config().rows(actor,derived || derive(actor)).find(r=>r.id===id);
    if (!item) return;
    const record=nativeSkillRecord(api.ruleset,item.standardId);
    return { item:item.stored ? actor.system.skills?.find(s=>s.id===id) || item : record?.item || item, record };
  }
  return {
    enabled:config, click, change, edit, liveRoll, detail, enqueue, busy:actorId=>writes.has(actorId),
    clear:key=>views.delete(key),
    props:record=>config()?{ view:view(record), favorites:preferences(api).prefs.favorites }: {},
  };
}
