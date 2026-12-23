import { grantPool, restorePool } from './careers.js';

export function previewMythic(sys,path,plan) {
  const errors = [];
  const previous = sys.mythic || {};
  const rank = Number(previous.rank||0)+1;
  const row = path.ranks?.[rank-1];
  if (path.support==='reference' || path.kind!=='mythic') errors.push('该道途仅可查阅');
  if (previous.pathId && path.id!==previous.pathId) errors.push('请先退回已有神话道途');
  if (rank>10 || row?.rank!==rank) errors.push('神话阶层已满或成长表不完整');
  const abilityBump = plan.abilityBump || null;
  if (abilityBump && (!row?.abilityPoints || !Object.hasOwn(sys.attributes,abilityBump))) errors.push('当前阶层不允许此属性加点');
  const chosenFeats = Array.isArray(plan.chosenFeats)?plan.chosenFeats.filter(f=>typeof f==='string' && f.trim()):[];
  if (chosenFeats.length>(row?.featSlots||0)) errors.push('神话专长数量超过本阶上限');
  const options = (path.choices||[]).filter(c=>c.minTier<=rank && !sys.features.some(f=>f.id===c.id));
  const chosenFeatures = Array.isArray(plan.chosenFeatures)?plan.chosenFeatures:[];
  const selected = options.find(c=>c.id===chosenFeatures[0]);
  if (chosenFeatures.length>1 || chosenFeatures.length && !selected) errors.push('神话道途能力不符合本阶条件');
  if (plan.enforceChoices && !selected) errors.push('请先选择道途能力');
  if (plan.enforceChoices && row?.abilityPoints && !abilityBump) errors.push('请选择提高 2 点的属性');
  const totalLevel=sys.identity.level, hpGain=path.hpPerRank||0;
  const autoFeatures=(row?.features||[]).map((name,i)=>({id:path.id+'-'+rank+'-'+i,name}));
  return {
    ok:!errors.length, errors, warnings:['神话专长、道途能力的适用条件和具体效果由主持人确认'],
    mythic:true, classId:path.id,className:path.name,prevClassLevel:rank-1,nextClassLevel:rank,
    before:{totalLevel,hpMax:sys.health.max,rank:rank-1},after:{totalLevel,hpMax:sys.health.max+hpGain,rank},
    hpGain,autoFeatures,selected,abilityBump,abilityBumpAllowed:!!row?.abilityPoints,abilityPoints:row?.abilityPoints||0,
    generalFeatSlots:row?.featSlots||0,chosenFeats,chosenFeatures,requiredFeatureChoices:1,
    choices:[{id:path.id,name:'道途能力',chooseCount:1,options}],power:row?.power,surgeDie:row?.surgeDie,
  };
}

export function applyMythic(actor,sys,preview) {
  const addedFeatureIds = [];
  const grants = [...preview.autoFeatures,...(preview.selected?[preview.selected]:[]),
    ...preview.chosenFeats.map(name=>({id:'mythic-feat-'+name,name,category:'feat'}))];
  for (const f of grants) {
    if (sys.features.some(other=>other.id===f.id)) continue;
    sys.features.push({id:f.id,name:f.name,category:f.category||'classFeature',enabled:true,modifiers:[],description:'神话道途 · '+preview.className});
    addedFeatureIds.push(f.id);
  }
  const rank = preview.after.rank;
  const pool = grantPool(sys,{id:'mythic-power',name:'神话之力',max:preview.power});
  const audit = {rank,pathId:preview.classId,pathName:preview.className,addedFeatureIds,hpGain:preview.hpGain,
    abilityBump:preview.abilityBump,abilityPoints:preview.abilityPoints,pool,surgeDie:preview.surgeDie,
    chosenFeats:preview.chosenFeats,chosenFeatures:preview.chosenFeatures,timestamp:new Date().toISOString()};
  sys.mythic={ pathId:preview.classId,name:preview.className,rank,surgeDie:preview.surgeDie,
    history:[...(sys.mythic?.history||[]),audit] };
  sys.health.max+=preview.hpGain;
  sys.runtime.health.current+=preview.hpGain;
  if (preview.abilityBump) sys.attributes[preview.abilityBump]+=preview.abilityPoints;
  return { ok:true, changed:true, actor:{...actor,system:sys},audit,preview };
}

export function revertMythic(actor,sys) {
  const previous = sys.mythic;
  const audit = previous?.history?.at(-1);
  if (!audit || audit.rank!==previous.rank || audit.pathId!==previous.pathId) {
    return {ok:false,changed:false,blocked:'no_mythic_history',errors:['没有可退回的神话阶层记录']};
  }
  const history = previous.history.slice(0,-1);
  if (history.length) sys.mythic={...previous,rank:previous.rank-1,surgeDie:history.at(-1).surgeDie,history};
  else delete sys.mythic;
  sys.health.max=Math.max(0,sys.health.max-audit.hpGain);
  sys.runtime.health.current=Math.min(sys.health.max,Math.max(0,sys.runtime.health.current-audit.hpGain));
  if (audit.abilityBump) sys.attributes[audit.abilityBump]-=audit.abilityPoints;
  sys.features=sys.features.filter(f=>!audit.addedFeatureIds.includes(f.id));
  restorePool(sys,audit.pool);
  return {ok:true,changed:true,actor:{...actor,system:sys},reverted:audit};
}
