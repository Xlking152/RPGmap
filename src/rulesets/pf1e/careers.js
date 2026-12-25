// Helpers shared by the UI, the server operation and the MCP preview. Inputs
// are plain rule data. An archived class or variant remains readable, but may
// not silently fall through to a default hit die or grant advances.
const strings = list => Array.isArray(list) ? list.filter(s=>typeof s==='string' && s.trim()).map(s=>s.trim()) : [];
const array = value => Array.isArray(value) ? value : [];
const skillLabels = {
  acrobatics:'特技',appraise:'估价',bluff:'唬骗',climb:'攀爬',craft:'工艺',diplomacy:'交涉',
  disableDevice:'解除装置',disguise:'易容',escapeArtist:'脱逃',fly:'飞行',handleAnimal:'驯养动物',
  heal:'医疗',intimidate:'威吓',linguistics:'语言学',perception:'察觉',perform:'表演',profession:'专业',
  ride:'骑术',senseMotive:'察言观色',sleightOfHand:'巧手',spellcraft:'法术辨识',stealth:'隐匿',
  survival:'生存',swim:'游泳',useMagicDevice:'使用魔法装置',
};
const skillAttributes = {
  str:['攀爬','游泳'], dex:['特技','解除装置','脱逃','飞行','骑术','巧手','隐匿'],
  wis:['医疗','察觉','专业','察言观色','生存'], cha:['唬骗','交涉','易容','驯养动物','威吓','表演','使用魔法装置'],
};
export function careerSkill(skillId) {
  const name = Object.hasOwn(skillLabels,skillId)?skillLabels[skillId]:skillId;
  const ability = Object.keys(skillAttributes).find(k=>skillAttributes[k].includes(name?.split?.(/[（(]/)[0])) || 'int';
  return { id:skillId,name,ability };
}
export function skillKey(s) {
  return (careerSkill(s).name||'').replaceAll('(','（').replaceAll(')','）').replace('手艺','工艺')
    .replace('辨识法术','法术辨识').replace('奥术','奥秘').replace('逃脱','脱逃')
    .replace('体操','特技').replace('杂技','特技').replace('潜行','隐匿').replace('欺骗','唬骗')
    .replace('知识（神秘）','知识（奥秘）').replace('知识（地城）','知识（地下城）')
    .replace(/知识（(?:本地|当地)）/,'知识（地方）').replace('工艺（炼金）','工艺（炼金术）');
}
const knowledge = '奥秘 地下城 工程 地理 历史 地方 自然 贵族 位面 宗教'.split(' ').map(area => `知识（${area}）`);
const fields = ['Arcana','Dungeons','Engineering','Geography','History','Local','Nature','Nobility','Planes','Religion'];
export const standardSkills = Object.freeze({...skillLabels,...Object.fromEntries(fields.map((area,i)=>['knowledge'+area,knowledge[i]]))});
const standard = Object.values(standardSkills);
export function selectableSkills(system) {
  const all = [...(system?.skills || [])];
  const existing = new Set(all.map(s => skillKey(s.name)));
  for (const name of standard) if (!existing.has(name)) all.push(careerSkill(name));
  return all;
}

// Show a granted bonus even on a sheet which has never invested in the skill.
// Zero-rank rows disappear with the last source. Training them makes them real.
export function grantedSkills(system, active, named) {
  const additions = new Set();
  const add = name => name === '知识' ? knowledge.forEach(k => additions.add(k)) : additions.add(name);
  for (const { rule, entry } of active) {
    const spec = rule.skill;
    if (rule.select === 'skill' && entry.choice && standard.includes(entry.choice)) add(entry.choice);
    if (spec?.choice && rule.options.includes(entry.choice)) add(entry.choice);
    if (spec?.choice !== 'one') spec?.matches?.forEach(add);
    spec?.trained?.forEach(add);
    rule.skills?.forEach(add);
    if (spec?.values) Object.keys(spec.values).forEach(add);
  }
  if (named) for (const item of named.values()) add(item.name);
  if (!additions.size) return system.skills;
  const result = [...system.skills];
  const existing = new Set(system.skills.map(s => skillKey(s.name)));
  const known = new Set(system.classes.flatMap(c => c.classSkills || []).map(skillKey));
  for (const name of additions) {
    const key = skillKey(name);
    if (existing.has(key)) continue;
    existing.add(key);
    const id = 'granted-' + key;
    if (system.skills.some(s => s.id === id)) continue;
    result.push({ ...careerSkill(key), id, ranks: 0, misc: 0, classSkill: known.has(key), granted: true });
  }
  return result;
}
export function findSkill(skills,key) {
  return skills.find(s=>s.id===key || skillKey(s.name)===skillKey(key) || skillKey(s.id)===skillKey(key));
}
export function promoteClassSkills(sys,classSkills) {
  const changed = [];
  const keys = new Set(classSkills.map(skillKey));
  for (const skill of sys.skills) {
    if (!skill.classSkill && (keys.has(skillKey(skill.name)) || keys.has(skillKey(skill.id)))) {
      changed.push(skill.id);
      skill.classSkill=true;
    }
  }
  return changed;
}

export function legacyClass(system,context,selected) {
  if (system.classes.length || !system.identity.level || !system.identity.className) return null;
  const label = system.identity.className;
  const match = [selected,...array(context.classes)].find(c=>c?.name===label || c?.id===label);
  if (!match || match.kind==='mythic' || match.support==='reference') return null;
  const row = match.levelTable?.[system.identity.level-1];
  return { id:match.id, classPackId:match.id, name:match.name, level:system.identity.level,
    hitDie:match.hitDie, babBonus:row?.bab??system.combat.bab, fortBonus:row?.fort??system.saves.baseFort,
    refBonus:row?.ref??system.saves.baseRef,willBonus:row?.will??system.saves.baseWill, modifiers:[], notes:'' };
}

export function resolveArchetypes(def,existing,plan,catalog,errors,warnings) {
  const before = strings(existing?.archetypeIds);
  if (existing?.archetypeId && !before.includes(existing.archetypeId)) before.push(existing.archetypeId);
  const refs = plan.archetypeIds!==undefined ? strings(plan.archetypeIds)
    : plan.archetypeId || plan.archetypeDef?.id ? [plan.archetypeId||plan.archetypeDef.id] : before;
  const records = [], occupied = new Map();
  for (const ref of refs) {
    const a = [plan.archetypeDef,...array(catalog)].find(a=>a && (a.id===ref || a.name===ref));
    if (!a) { errors.push('未找到变体定义 '+ref);continue; }
    if (records.some(item=>item.id===a.id)) { errors.push('重复选择变体 '+a.name);continue; }
    if (a.baseClassId && a.baseClassId!==def.id) errors.push(a.name+' 与职业 '+def.name+' 不匹配');
    if (a.support==='reference') errors.push(a.name+' 仅可查阅，缺少 '+strings(a.missing).join('、'));
    if (a.missing?.length) warnings.push(a.name+' 需要主持人确认 '+strings(a.missing).join('、'));
    const changes = [...array(a.replaces),...array(a.alters)];
    if (!before.includes(a.id) && existing?.level && [...changes,...array(a.grants)].some(f=>(f.level||1)<=existing.level)) {
      errors.push(a.name+' 会改动已获得的职业等级，请先退回受影响的等级');
    }
    for (const change of changes) {
      const key = typeof change==='string'?change:change.id||change.featureId||change.name;
      if (!key) continue;
      const prev = occupied.get(key);
      if (prev && prev.id!==a.id && !errors.some(s=>s.startsWith(prev.name+' 与 '+a.name))) {
        errors.push(prev.name+' 与 '+a.name+' 冲突，均会改动 '+(change.name||key));
      }
      occupied.set(key,a);
    }
    records.push(a);
  }
  if (before.some(id=>!records.some(a=>a.id===id))) errors.push('已有变体不能在升级中移除或更换');
  return {
    ids:records.map(a=>a.id),name:records.map(a=>a.name).join(' / '),
    replaces:records.flatMap(a=>array(a.replaces)), grants:records.flatMap(a=>array(a.grants)),
    alters:records.flatMap(a=>array(a.alters)),
  };
}

export function checkCareer(def,sys,level,plan,errors,warnings) {
  if (def.support==='reference') errors.push(def.name+' 仅可查阅，缺少 '+strings(def.missing).join('、'));
  if (level>Number(def.maxLevel||20)) errors.push(def.name+' 最高 '+def.maxLevel+' 级');
  if (def.levelTable && !def.levelTable[level-1]) errors.push('缺少该级的职业成长表');
  const base = def.id.replace(/^unchained-/,'');
  const incompatible = { ninja:'rogue', rogue:'ninja', cavalier:'samurai', samurai:'cavalier', antipaladin:'paladin', paladin:'antipaladin' };
  for (const cls of sys.classes) {
    const id = cls.classPackId||cls.id;
    if (id!==def.id && [base,incompatible[base]].includes(id.replace(/^unchained-/,''))) {
      errors.push('同一职业的替代版本不可兼职，已拥有 '+cls.name);
    }
  }
  const req = def.prerequisites;
  if (level!==1 || !req) return;
  if (req.bab && sys.combat.bab<req.bab) errors.push('基础攻击加值需要达到 +'+req.bab);
  for (const skill of array(req.skills)) {
    if ((findSkill(sys.skills,skill.name)?.ranks||0)<skill.ranks) errors.push(skill.name+' 至少需要 '+skill.ranks+' 点技能等级');
  }
  for (const feat of strings(req.feats)) {
    if (!sys.features.some(f=>f.enabled && (f.name===feat || f.id===feat))) errors.push('缺少先决专长 '+feat);
  }
  if (req.minimumSpellLevel) {
    const sources = array(sys.spellcasting.sources);
    const eligible = sources.length ? sources.filter(s=>req.spellTradition==='any' || !req.spellTradition || s.tradition===req.spellTradition) : [sys.spellcasting];
    if (!eligible.some(s=>Object.entries(s.spellSlots||{}).some(([k,v])=>Number(v?.level??k)>=req.minimumSpellLevel && Number(v?.max??v)>0))) {
      errors.push('需要可施放 '+req.minimumSpellLevel+' 环法术的职业');
    }
  }
  if (req.manual?.length) {
    const message = '请主持人核实 '+strings(req.manual).join('、');
    warnings.push(message);
    if (plan.prerequisitesConfirmed!==true) errors.push(message);
  }
}

export function resolveAdvancement(def,level,sys,plan,errors) {
  const rule = def.spellcasting;
  const active = rule?.advanceWhen?.[level-1]===true;
  const traditions = active ? rule.traditions || ['any'] : [];
  const sources = array(sys.spellcasting.sources);
  const selected = plan.castingSourceIds ? strings(plan.castingSourceIds) : strings([plan.castingSourceId]);
  if (!active && selected.length) errors.push('本级没有可分配的施法提升');
  if (active && (selected.length!==traditions.length || new Set(selected).size!==selected.length)) {
    errors.push('请选择 '+traditions.length+' 个不同的受益施法职业');
  }
  const choices = traditions.map((tradition,i)=>{
    const eligible = sources.filter(s=>(tradition==='any' || s.tradition===tradition) &&
      (!rule.requiredType || s.type===rule.requiredType) && (!rule.requiredClassId || rule.requiredClassId===s.classId) &&
      (!rule.allowedClassIds || rule.allowedClassIds.includes(s.classId)));
    if (selected[i] && !eligible.some(s=>s.id===selected[i])) errors.push('受益施法职业不符合本级条件');
    return { tradition, options:eligible.map(s=>({id:s.id,name:s.name})) };
  });
  return {choices,selected};
}

export function checkChoices(groups,chosen,strict,errors,allowExtra) {
  const used = new Set();
  for (const group of groups) {
    const matches = chosen.filter(id=>group.options.some(o=>o.id===id || o.name===id));
    const resolved = matches.map(id=>group.options.find(o=>o.id===id || o.name===id).id);
    for (const key of resolved) {
      if (used.has(key)) errors.push('职业选项不可重复 '+key);
      used.add(key);
    }
    group.selected = resolved;
    if (strict && !group.optional && matches.length<group.chooseCount) {
      errors.push(group.name+' 尚未选择 '+(group.chooseCount-matches.length)+' 项');
    }
    if (matches.length>group.chooseCount) errors.push(group.name+' 最多可选 '+group.chooseCount+' 项');
  }
  if (!allowExtra && chosen.some(id=>!groups.some(g=>g.options.some(o=>o.id===id||o.name===id)))) errors.push('存在本级不可用的职业选项');
}

// Base daily pools only. Archetype-specific formula changes are not inferred
// from prose. Keep already spent uses when the capacity increases.
const pools = {
  barbarian:['狂暴轮数','狂暴',1,'con',2,2],bard:['吟游表演轮数','吟游表演',1,'cha',2,2],
  cleric:['引导能量','引导能量',1,'cha',0,3], paladin:['圣疗','圣疗',2,'cha',0.5,0],
  antipaladin:['堕落之触','堕落之触',2,'cha',0.5,0], monk:['气池','气运丹田',4,'wis',0.5,0],
  'unchained-monk':['气池','气池',3,'wis',0.5,0], ninja:['气池','气池',2,'cha',0.5,0],
  alchemist:['炼金炸弹','炼金炸弹',1,'int',1,0],magus:['奥能力池','奥能力池',1,'int',0.5,0],
  gunslinger:['勇毅','勇毅',1,'wis',0,0], swashbuckler:['派头','派头',1,'cha',0,0],
  investigator:['灵感','灵感',1,'int',0.5,0], arcanist:['奥能源泉','奥能源泉',1,null,1,3],
  bloodrager:['血怒轮数','血怒',1,'con',2,2], warpriest:['热诚','热诚',2,'wis',0.5,0],
  skald:['战怒之歌轮数','战怒之歌',1,'cha',2,1], occultist:['心智点','心智点',1,'int',1,0],
};
export function careerPool(def,level,archetypes,attributes) {
  const p = pools[def.id] || pools[def.id.replace(/^unchained-/,'')];
  if (!p || level<p[2]) return null;
  const label = p[1];
  const feature = def.classFeatures?.find(f=>f.level===p[2] && (f.ruleKey||f.name).startsWith(label));
  if (!feature || archetypes.replaces.some(f=>(f.id||f)===feature.id)) return null;
  return poolForCareer(def.id, level, attributes, p);
}
export function careerPoolForGranted(system, id) {
  const level = system.classes.find(c => (c.classPackId || c.id) === id)?.level;
  const p = pools[id] || pools[id?.replace(/^unchained-/, '')];
  return p && level >= p[2] ? poolForCareer(id, level, system.attributes, p) : null;
}
function poolForCareer(id, level, attributes, [name,,,ability,rate,base]) {
  const mod = ability ? Math.floor((attributes[ability]-10)/2) : 0;
  const min = ['gunslinger','swashbuckler','investigator'].includes(id)?1:0;
  const max = Math.max(min,Math.max(id==='magus'?1:0,Math.floor(level*rate))+base+mod);
  return {id:'career-'+id,name,max, ...(id==='arcanist'?{initial:3+Math.floor(level/2)}:{})};
}
export function grantPool(sys,pool) {
  if (!pool) return null;
  const {name,max,initial=max} = pool;
  const id = pool.id === 'career-cleric' && sys.resources.some(r => r.id === 'channel-energy') ? 'channel-energy' : pool.id;
  const previous = sys.resources.find(r=>r.id===id);
  const runtime = sys.runtime.resources[id];
  const delta = previous ? max-previous.max : initial;
  const current = Math.max(0,Math.min(max + (runtime?.featCapacity || 0),(runtime?.current??previous?.current??0)+delta));
  const audit = { id, previous:previous?structuredClone(previous):null, runtime:runtime?structuredClone(runtime):null };
  if (previous) Object.assign(previous,{max,current});
  else sys.resources.push({id,name,max,current});
  sys.runtime.resources[id]={ ...runtime, current,maxOverride:runtime?.maxOverride??null };
  return audit;
}
export function restorePool(sys,audit) {
  if (!audit) return;
  const {id,previous,runtime}=audit;
  const i = sys.resources.findIndex(r=>r.id===id);
  if (i!==-1) sys.resources.splice(i,1,...(previous?[previous]:[]));
  if (runtime) sys.runtime.resources[id]=runtime;
  else delete sys.runtime.resources[id];
}
