import { normalizePf1eSystem, abilityModifier } from './actor.js';
import { careerSkill } from './careers.js';

const abilities = { str:'力量', dex:'敏捷', con:'体质', int:'智力', wis:'感知', cha:'魅力' };
const races = [
  { id:'human',name:'人类',flexible:true,bonusFeat:true,skilled:true },
  { id:'dwarf',name:'矮人',adjustments:{con:2,wis:2,cha:-2},speed:20,darkvisionFeet:60 },
  { id:'elf',name:'精灵',adjustments:{dex:2,int:2,con:-2},lowLightVision:true },
  { id:'gnome',name:'侏儒',adjustments:{con:2,cha:2,str:-2},small:true,speed:20,lowLightVision:true },
  { id:'half-elf',name:'半精灵',flexible:true,lowLightVision:true },
  { id:'halfling',name:'半身人',adjustments:{dex:2,cha:2,str:-2},small:true,speed:20 },
  { id:'half-orc',name:'半兽人',flexible:true,darkvisionFeet:60 },
];
const costs = {7:-4,8:-2,9:-1,10:0,11:1,12:2,13:3,14:5,15:7,16:10,17:13,18:17};
const arrays = {
  10:[14,13,12,10,10,10],15:[15,14,13,12,10,8],20:[16,14,13,12,10,10],25:[17,14,14,12,10,10],
};
const presets = [
  {name:'近战',order:['str','con','dex','wis','int','cha']},
  {name:'灵巧',order:['dex','con','str','int','wis','cha']},
  {name:'智力施法',order:['int','dex','con','wis','cha','str']},
  {name:'感知施法',order:['wis','con','str','dex','cha','int']},
  {name:'魅力施法',order:['cha','dex','con','wis','int','str']},
];
const knowledge = '奥秘 地城 工程 地理 历史 地方 自然 贵族 位面 宗教'.split(' ');
const skills = [
  ...'acrobatics appraise bluff climb craft diplomacy disableDevice disguise escapeArtist fly handleAnimal heal intimidate linguistics perception perform profession ride senseMotive sleightOfHand spellcraft stealth survival swim useMagicDevice'.split(' ').map(careerSkill),
  ...knowledge.map(s=>careerSkill('知识（'+s+'）')),
];
function defaults(name='新角色',budget=15,preset=0) {
  const template = presets[preset]||presets[0];
  return {
    name, raceId:'human', racialAbility:template.order[0], budget,
    scores:Object.fromEntries(template.order.map((key,i)=>[key,(arrays[budget]||arrays[15])[i]])),
  };
}

// A draft starts at zero HP and zero class levels. The ordinary level-up
// operation grants the first hit die exactly once, after racial adjustments.
function prepare(seed,settings={}) {
  const errors=[], warnings=[];
  const name = typeof settings.name==='string'?settings.name.trim():'';
  if (!name || name.length>80) errors.push('请填写 1 到 80 字的角色名');
  if (seed?.type!=='pc' || seed?.system?.identity?.level || seed?.system?.classes?.length) errors.push('一级建卡仅适用于全新的玩家角色');
  const budget = settings.budget;
  if (!Number.isInteger(budget) || !Object.hasOwn(arrays,budget)) errors.push('请选择可用的战役购点额度');
  const race = races.find(r=>r.id===settings.raceId);
  if (!race) errors.push('请选择种族');
  const bonus = race?.flexible ? {[settings.racialAbility]:2} : race?.adjustments||{};
  if (race?.flexible && !Object.hasOwn(abilities,settings.racialAbility)) errors.push('请选择获得种族加值的属性');
  const attributes={}, modifiers={}, scores={};
  let spent=0;
  for (const [key,label] of Object.entries(abilities)) {
    const score=settings.scores?.[key], valid=Number.isInteger(score)&&Object.hasOwn(costs,score);
    if (!valid) errors.push(label+' 的购点值必须是 7 到 18 的整数');
    scores[key]=valid?score:10;
    spent+=costs[scores[key]];
    attributes[key]=scores[key]+(bonus[key]||0);
    modifiers[key]=abilityModifier(attributes[key]);
  }
  if (spent>budget) errors.push('超出购点额度 '+(spent-budget)+' 点');
  if (spent<budget) warnings.push('尚余 '+(budget-spent)+' 点购点额度');
  const info = {ok:!errors.length,errors,warnings,name,race,budget,spent,scores,bonus,attributes,modifiers};
  if (!info.ok) return info;
  const details = {
    raceId:race.id,budget,spent,scores,
    ...(race.flexible?{racialAbility:settings.racialAbility}:{}),
  };
  const system = normalizePf1eSystem({
    identity:{level:0,race:race.name,size:race.small?'small':'medium',className:'',creation:details},
    health:{max:0},runtime:{health:{current:0}},attributes,skills,
    combat:{speedFeet:race.speed||30},
    senses:{lowLightVision:!!race.lowLightVision,darkvisionFeet:race.darkvisionFeet||0},
    tokenAppearance:seed.system?.tokenAppearance,
    progression:{xp:0,track:'medium',levelHistory:[]},
  });
  warnings.push('种族的属性、体型、速度与视觉已计入，其他种族特性由主持人核定。');
  return {...info,actor:{...seed,name,system}};
}
export const PF1E_CHARACTER_BUILDER = Object.freeze({
  abilities,races,costs,presets,budgets:Object.keys(arrays).map(Number),defaults,prepare,
  isStartingClass:c=>c?.support!=='reference' && ['core','base','hybrid','unchained','occult','other'].includes(c?.kind),
});
