import { randomUUID } from 'node:crypto';
import { createDefaultActor } from '../../src/actor/model.js';
import { previewActorLevelUp, applyActorLevelUp } from '../../src/progression/level-up-engine.js';
import { loadCareerCatalog,careerContext } from '../../src/progression/career-catalog.js';

const keys=['str','dex','con','int','wis','cha'];
export const buildProperties = {
  createCharacter:{
    type:'object',additionalProperties:false,
    description:'新建一级玩家卡时传入此对象并省略 actorId。先预览属性、职业选项与数值，获得确认后再提交。',
    required:['name','raceId','budget','scores'],
    properties:{
      name:{type:'string',maxLength:80},
      raceId:{type:'string',enum:['human','dwarf','elf','gnome','half-elf','halfling','half-orc']},
      budget:{type:'integer',enum:[10,15,20,25]},
      scores:{type:'object',required:keys,additionalProperties:false,
        properties:Object.fromEntries(keys.map(key=>[key,{type:'integer',minimum:7,maximum:18}]))},
      racialAbility:{type:'string',enum:keys,description:'人类、半精灵与半兽人获得种族加值的属性'},
      disposition:{type:'string',enum:['friendly','neutral','hostile']},
    },
  },
  confirmCreation:{type:'boolean',description:'仅确认过建卡预览后提交新建操作时为 true。'},
};

export async function buildNewPlayer({name,args,ruleset,store,commit,fail}) {
  const builder=ruleset.progression?.characterBuilder;
  if (!builder) throw fail('当前规则集未提供一级建卡向导','creation_not_supported');
  if (args.actorId!==undefined || (args.action && args.action!=='advance')) {
    throw fail('建卡不可指定已有角色或退级','invalid_creation');
  }
  const input=args.createCharacter;
  if (!input || typeof input!=='object' || Array.isArray(input)) throw fail('建卡资料无效','invalid_creation');
  const disposition=input.disposition??'friendly';
  if (!['friendly','neutral','hostile'].includes(disposition)) throw fail('角色阵营无效','invalid_creation');
  const seed=createDefaultActor({id:'actor-'+randomUUID(),ruleset,type:'pc',disposition});
  const draft=builder.prepare(seed,input);
  if (!draft.ok) throw fail(draft.errors.join('，'),'invalid_creation');
  const {actor}=draft;
  const catalog=await loadCareerCatalog(await store.listPacks(ruleset.id),async id=>(await store.getPack(ruleset.id,id))?.pack);
  const career=catalog.classes.find(c=>c.id===args.classId || c.name===args.classId);
  if (!builder.isStartingClass(career)) throw fail('请选择可以从一级开始的玩家职业','invalid_starting_class');
  const plan={classId:career.id,enforceChoices:true,hpMode:'max',favoredBonus:args.favoredBonus||'hp'};
  for (const key of ['archetypeIds','chosenFeatures','chosenFeats']) {
    if (args[key]===undefined) continue;
    if (!Array.isArray(args[key]) || !args[key].every(s=>typeof s==='string' && s.trim() && s.length<=160)) {
      throw fail('职业选项无效 '+key,'invalid_creation');
    }
    plan[key]=args[key];
  }
  if (args.archetypeId && !plan.archetypeIds) plan.archetypeIds=[args.archetypeId];
  const ranks=args.skillAllocations||{};
  if (!ranks || typeof ranks!=='object' || Array.isArray(ranks) ||
      Object.keys(ranks).some(k=>!actor.system.skills.some(s=>s.id===k || s.name===k))) {
    throw fail('技能不在当前角色的技能表中','invalid_creation');
  }
  plan.skillAllocations=ranks;
  const context=careerContext(actor,plan,catalog);
  const preview=previewActorLevelUp(actor,plan,ruleset,context);
  const character={name:actor.name,race:draft.race.name,budget:draft.budget,spent:draft.spent,
    attributes:draft.attributes,modifiers:draft.modifiers,warnings:draft.warnings};
  if (name==='preview_level_up') return {tool:name,character,preview,actorName:actor.name,status:'preview'};
  if (args.confirmCreation!==true) throw fail('请先核对一级建卡预览并确认创建','creation_not_confirmed');
  if (!preview.ok) throw fail(preview.errors.join('，'),'invalid_creation');
  const result=applyActorLevelUp(actor,plan,ruleset,context);
  if (!result.ok) throw fail(result.errors.join('，'),'invalid_creation');
  const saved=await commit({
    operations:[{type:'actor.upsert',payload:{actor:result.actor}}],
    sourceLabel:'MCP:apply_level_up',
  });
  return {tool:name,character,preview,actorId:actor.id,actorName:actor.name,status:'committed',
    operationId:saved.operationId,revision:saved.revision??null,audit:result.audit};
}
