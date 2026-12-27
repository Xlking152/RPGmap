import { HUD_SLOT_COUNT, normalizeHudSlot, hudSkillIndex } from '../../actor/hud-layout.js';
import { inspectActionResourceCost } from '../../actions/resolution.js';
import { actionBudget } from '../../combat/action-budget.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { buildRadarAxes } from '../../entities/sheet/radar-chart.js';
import { skillFavorite } from '../../entities/sheet/check-table.js';
import { allowsActionUi } from '../../actions/ui/io.js';
import { cardLabels } from '../cards/controls.js';
import { resourceMeters } from './meters.js';
import { trialCondition } from './conditions.js';

export const tabs=[['attack','普攻','swords'],['passive','被动','shield'],['spells','法术','wand'],['special','特殊','sparkles']];
const categories={feat:'专长',trait:'背景',background:'背景',classFeature:'职业特性'};
const list=x=>Array.isArray(x)?x:[];
const value=(row,level)=>list(row?.spellSlots).find(slot=>slot.level===level);
const shortName=name=>String(name).replace(/[（(]\d+\s*环[）)]$/,'');

// Project costs without capturing a numeric cost in a shortcut. The cast
// dialog and the server still resolve the selected weapon/source at use time.
export function actionCounter(item,actor,derived,ruleset,worldSettings) {
  if (!item.ammo && item.cost?.type==='resource') {
    // Use the same live projection as the meters, including token effects.
    // Re-deriving the actor separately for each ability is both slow and stale.
    const pool=list(derived.resources).find(row=>row.id===item.cost.resourceId);
    if (!pool || !Number.isFinite(pool.current)) return {};
    const count=pool.current,insufficient=count<(item.cost.amount || 1);
    return {count,insufficient,resource:(pool.name || pool.id)+' '+count+(insufficient?' 不足':'')};
  }
  if (!item.ammo && item.cost?.type!=='ammo') return {};
  const cost=inspectActionResourceCost(item,actor,{ruleset,worldSettings});
  if (!cost) return {};
  const count=cost.infinite?'∞':cost.current;
  const resource=[cost.label,count,cost.sufficient?'':'不足'].filter(x=>x!=='' && x!=null).join(' ');
  return {count,resource,insufficient:!cost.sufficient};
}

function projectSlot(slot,resolve) {
  if (!slot) return null;
  if (slot.type==='check') return {...slot,then:resolve(slot.then),otherwise:resolve(slot.otherwise)};
  return {...slot,refs:[...new Set(slot.refs.map(resolve))]};
}

// Edits compare against the exact saved document. Keep prior spellings for
// unchanged references so an older client can still read a renamed group.
export function shortcutEdit(model,index,slot) {
  const before=model.savedSlots[index];
  if (before && slot) {
    if (before.type==='check' && slot.type==='check') {
      slot={...slot};
      for (const key of ['then','otherwise']) if (slot[key]===model.resolve(before[key])) slot[key]=before[key];
    } else if (before.refs && slot.refs) {
      const retained=new Map();
      for (const ref of before.refs) {
        const id=model.resolve(ref);
        if (!retained.has(id)) retained.set(id,[]);
        retained.get(id).push(ref);
      }
      slot={...slot,refs:slot.refs.flatMap(ref=>slot.type==='single'?retained.get(ref)?.[0] || ref:retained.get(ref) || ref)};
    }
  }
  return {type:'hud.slot',index,slot,before};
}

function spellChoices(item,sources,ruleset) {
  const level=item.cost?.spellLevel ?? item.spellLevel;
  if (!sources.length) return [{sourceId:'',level:Number.isInteger(level) ? level : null}];
  const options=ruleset.presentation?.castingOptions?.(sources,item.id)?.options || [];
  return options.length?options.map(o=>({sourceId:o.id,level:o.level})):[{sourceId:'other',level:null}];
}

// A spell may appear on two class lists at different levels. Choose the
// source before projecting counts and keep this selection through targeting.
export function spellDisplay(api,model,row,sourceId) {
  const choice=row.choices?.find(option=>option.sourceId===sourceId) || row.choices?.[0];
  if (!choice) return row;
  const {level}=choice;
  const source=model.sources.find(s=>s.id===choice.sourceId);
  const slot=value(source,level);
  let info;
  if (source || model.casting?.migrationRequired) {
    const details=api.actions?.quickSpell?.(row.item,model.casting);
    info=details?.choices?.find(c=>c.known && c.sourceId===source?.id);
  }
  const unlisted=choice.sourceId==='other';
  let count,resource;
  if (source && info?.damage) {
    const prepared=source.type==='prepared' && !source.legacy && level>0;
    count=!info.available ? 0 : !level ? '∞' : prepared ? info.prepared : slot?.current;
    if (info.available) resource=prepared?`已准备 ${count} 次`:level?`剩余 ${count} 次`:'戏法 · 不限次数';
    else {
      resource=info.needsPreparation?'未准备':'法术位已用尽';
      if (info.slotOptions?.some(s=>s.available)) resource+=' · 可选其他环位';
    }
  } else if (source) {
    count=slot?.current;
    resource=slot?`法术位 ${slot.current} / ${slot.max}`:'';
  } else if (level!=null && !model.sources.length) {
    const old=value(model.casting,level);
    count=old?.current;
    resource=old?`法术位 ${old.current} / ${old.max}`:'';
  }
  return {...row,level,count,info,source,resource,castingSourceId:source?.id,
    blocked:row.blocked || (unlisted && api.actions?.quickSpell?.(row.item)?'请先在角色卡登记施法来源':'')};
}

// A shortcut has no source selector. Use its sole legal source, or let
// the casting dialog resolve multi-class choices at the time of use.
export function shortcutDisplay(api,model,row) {
  return row?.choices?.length===1 ? spellDisplay(api,model,row) : row;
}

function passive(item,labels) {
  const label=labels?.get('feature:'+item.id);
  const conditional=item.ruleCard?.when && item.ruleCard.when!=='always';
  const automated=item.modifiers?.length && !conditional;
  const active=item.enabled!==false;
  const state=!active?'未启用':conditional?'按条件':automated?'已启用':'查看规则';
  return {ref:'feature:'+item.id,item,kind:'feature',tab:'passive',type:categories[item.category] || '特质',
    name:label?.name || item.name,icon:label?.icon || item.icon,detail:'feature:'+item.id,
    state,tone:!active?'off':automated?'on':'if',artId:item.ruleId || item.id,category:'features'};
}

export function battleModel({actor,derived,tokenId},api,{groups,primary,macros=[],favorites=[],status={},includeBudget=true}) {
  const ruleset=api.ruleset, sys=actor.system || {};
  const library=ruleset.catalogue.compendium;
  const config=library.checks;
  const battle=library.battle || {};
  const casting=battle.unranked ? null : derived.spellcasting;
  const sources=list(casting?.sources);
  const meters=resourceMeters(actor,derived,battle);
  const skills=config.rows(actor,derived,ruleset);
  const {reference,resolve:skillRef}=hudSkillIndex(skills,config);
  const savedSlots=Array.from({length:HUD_SLOT_COUNT},(_,i)=>normalizeHudSlot(sys.hudSlots?.[i]));
  const settings=readRuntimeState(api).preferences?.worldV2?.settings;
  const labels=ruleset.actor?.cardLibrary ? cardLabels(sys) : null;
  const rows=[],byRef=new Map();
  const add=row=>{
    if (!row.name || byRef.has(row.ref)) return;
    byRef.set(row.ref,row); rows.push(row);
  };
  function action(item,tab,type,isPrimary=false) {
    const label=labels?.get(item.id);
    const name=isPrimary?'普通攻击':(label?.name || item.name);
    const spell=tab==='spells';
    const weapon=isPrimary && item._weaponItemId && list(sys.inventory).find(w=>w.id===item._weaponItemId);
    const key=weapon?.id || item.id;
    const artId=library.canonicalId?.(key) || key;
    add({item,tab,type,ref:isPrimary?'primary':'action:'+item.id,kind:'action',artId,detail:item.id,
      name:spell && !label?shortName(name):name,original:item.name,icon:weapon?.icon || label?.icon || item.icon,
      category:weapon?'items':spell && !battle.unranked?'spells':'actions',
      blocked:!allowsActionUi(ruleset,item)?'当前规则不支持此动作':'',
      ...(spell ? {choices:battle.unranked ? [{sourceId:'',level:null}] : spellChoices(item,sources,ruleset)}
        : actionCounter(item,actor,derived,ruleset,settings))});
  }
  if (primary) action(primary,'attack',String(primary.check?.attackType).startsWith('ranged')?'远程':'近战',true);
  for (const item of list(groups.melee)) action(item,'attack','近战');
  for (const item of list(groups.ranged)) action(item,'attack','远程');
  for (const item of list(groups.spells)) action(item,'spells',battle.spellLabel || '法术');
  for (const item of list(groups.features)) if (!item.hudPassive && !item.hudRoll) action(item,'special','招式');
  for (const item of list(sys.features)) if (item?.id) add(passive(item,labels));
  const usable=new Map(list(groups.items).map(r=>[r.hudUse,r]));
  for (const item of list(sys.inventory)) {
    if (!item?.id) continue;
    const use=usable.get(item.id);
    const count=use?.unlimited?'∞':use?.charges?.max>0?use.charges.current:use?.quantity;
    add({ref:'item:'+item.id,kind:'item',item:use || item,tab:'special',type:use?'消耗品':'装备',name:item.name,
      icon:item.icon,category:'items',artId:item.id,count,blocked:count===0?'已耗尽':'',detail:'item:'+item.id});
  }
  const stars=new Set(favorites);
  for (const s of skills) {
    const label=labels?.get('skill:'+s.id);
    add({ref:reference(s),kind:'check',tab:'special',type:'技能',name:label?.name || s.name,item:s,
      icon:label?.icon || s.icon,category:'skills',artId:s.standardId || s.id,detail:'skill:'+s.id,
      roll:s.roll,blocked:!s.roll?s.note || s.state || '当前不可检定':'',state:s.state,
      favorite:stars.size>0 && stars.has(skillFavorite(ruleset,actor,s))});
  }
  const axes=buildRadarAxes(actor,derived,{ruleset}).axes;
  for (const a of axes) if (a.roll) add({ref:'ability:'+a.key,kind:'check',tab:'special',type:'属性',name:a.label,roll:a.roll,category:'abilities',artId:a.key});
  for (const s of list(derived.checks?.saves)) {
    const roll=config.saveRoll?.(s);
    if (roll) add({ref:'save:'+s.id,kind:'check',tab:'special',type:'豁免',name:s.name,roll,category:'saves',artId:s.id});
  }
  const forms=list(derived.variants).map(f=>({id:f.id,name:f.name,active:f.id===derived.currentVariantId}));
  if (forms.length>1) for (const f of forms) {
    add({ref:'form:'+f.id,kind:'form',tab:'special',type:'形态',name:f.name,item:f,
      glyph:'repeat',blocked:f.active?'当前形态':''});
  }
  const definitions=[...list(status.definitions),...list(battle.derivedStatuses)];
  const states=new Map(definitions.map(s=>[s.id,{id:s.id,name:s.label || s.name,active:status.resolved===false?null:false}]));
  for (const s of list(status.statuses)) {
    const id=s.definitionId || s.id;
    if (s.enabled===false || !id) continue;
    const label=s.label || s.name || id;
    // A manual effect can share the same short label as a derived condition.
    const name=s.derived && list(status.definitions).some(d=>(d.label || d.name)===label)
      ? states.get(id)?.name || label : label;
    states.set(id,{id,name,active:true});
  }
  for (const s of list(derived.badStatuses)) {
    if (s.id && s.name && s.current!=null) states.set(s.id,{id:s.id,name:s.name,active:s.current>0});
  }
  const options={resource:meters,form:forms,status:[...states.values()],
    check:rows.filter(r=>r.roll && !r.blocked).map(r=>({id:r.ref,name:r.name,type:r.type}))};
  const budget=includeBudget && tokenId?actionBudget(readRuntimeState(api),tokenId,{ruleset,mapPackage:api.mapPackage}):null;
  // Only resolve a known package alias against an existing row of the
  // same kind. A missing item or spell can never become a free action.
  const resolve=ref=>{
    if (typeof ref!=='string' || byRef.has(ref)) return ref;
    const [kind]=ref.split(':',1);
    if ((kind==='action' || kind==='item') && library.canonicalId) {
      const alias=kind+':'+library.canonicalId(ref.slice(kind.length+1));
      if (byRef.has(alias)) return alias;
    }
    return skillRef(ref);
  };
  const slots=savedSlots.map(slot=>projectSlot(slot,resolve));
  const model={rows,byRef,meters,options,slots,savedSlots,resolve,sources,casting,macros,budget,unranked:battle.unranked,
    title:library.title,spellLabel:battle.spellLabel || '法术',spellTab:battle.spellTab,spellHint:battle.spellHint};
  slots.forEach((slot,i)=>{
    if (slot?.type!=='check') return;
    const trial=trialCondition(slot,model);
    add({ref:'script:'+i,kind:'script',type:'判定脚本',name:slot.label,trial,blocked:trial.error,glyph:'calculator'});
  });
  const pins=list(sys.hudPins);
  const details=new Map(rows.filter(r=>r.detail && r.ref!=='primary').map(r=>[r.detail,r]));
  model.pinned=[];
  for (const id of pins) {
    const row=details.get(id) || byRef.get(resolve(id)) || byRef.get(resolve('action:'+id));
    if (!row || row.ref==='primary' || !row.detail) continue;
    if (!row.pinIds) {row.pinIds=[];model.pinned.push(row)}
    row.pinIds.push(id);
  }
  return model;
}

export function referenceForLibraryRow(model,row,ruleset) {
  if (!row?.id || !row.category) return null;
  const canonical=id=>ruleset.catalogue.compendium.canonicalId?.(id) || id;
  const rows=model.rows.filter(r=>r.ref!=='primary' && r.category===row.category &&
    (r.kind!=='check' || r.item?.stored || r.item?.invested));
  const id=canonical(row.id);
  return rows.find(r=>r.item?.id===row.id) || rows.find(r=>canonical(r.artId)===id) || null;
}

export function insertReference(refs,ref,before) {
  if (ref===before) return refs;
  const next=refs.filter(r=>r!==ref);
  const at=next.indexOf(before);
  next.splice(at<0?next.length:at,0,ref);
  return next;
}
