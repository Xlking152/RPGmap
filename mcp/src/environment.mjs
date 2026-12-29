import { previewEnvironment } from '../../src/scene/environment-change.js';
import { modes } from '../../src/scene/environment.js';
import { previewKey, requirePreview } from './rules-tools.mjs';

const strings = { type:'array', items:{type:'string'} };
const flag = {type:'boolean'}, number = {type:'number'};
const polygon = {type:'array', minItems:3, maxItems:256,
  items:{type:'array',items:number,minItems:2,maxItems:2}};

export const environmentSchema = {
  type:'object', required:['floorId','origin','mode'], additionalProperties:false,
  description:'外层 shape 取 environment。只改当前场景环境，不能混用伤害、法术或角色参数。距离用米，坐标用地图单位。',
  properties:{
    floorId:{type:'string'}, origin:{type:'object', required:['x','y'], properties:{x:number,y:number}},
    mode:{type:'string',enum:Object.keys(modes)},
    scope:{type:'string',enum:['current','one','building','up','down','custom']},
    floors:strings, layers:{type:'integer',minimum:1}, featureId:{type:'string'},
    shape:{type:'string',enum:['circle','rectangle','sector','polygon']},
    distance:number, width:number, angle:number, heading:number, depth:number,
    points:polygon, subtract:{type:'array',maxItems:16,items:polygon}, exclude:strings, categories:strings, materials:strings,
    bridge:{type:'string',enum:['include','protect','only']},
    baseline:{type:'string',enum:['original','opening']}, slabs:flag, roof:flag, collapse:flag, entire:flag, ground:flag,
    residue:{type:'string',enum:['','fire','bludgeoning','force','acid','cold','lightning']},
  },
};

// Reuse the existing GM range tools and commit receipt. Never produce an attack
// template or silently reinterpret a malformed environment request as an attack.
export async function environmentRequest({args,write,snapshot,scene,map,origin,commit}) {
  if (args.shape!=='environment' || !args.environment || !map ||
    Object.keys(args).some(k=>!['shape','environment','sceneId',...(write?['previewId']:[])].includes(k)) ||
    Object.keys(args.environment).some(k=>!Object.hasOwn(environmentSchema.properties,k))) {
    throw Error('请单独指定 shape=environment 和环境参数，不能附带角色攻击。');
  }
  const environment={...args.environment,version:4};
  const previewId=previewKey(snapshot,['environment',scene.id,environment]);
  const resolutionId='env-'+previewId;
  if(write)requirePreview(args,previewId);
  const plan=previewEnvironment(scene,map,environment,resolutionId,snapshot.state?.preferences?.worldV2);
  const {floorIds,changed,skipped,lights,depths,landings,conflicts,warnings,picked,areaMeters}=plan;
  const result={sceneId:scene.id,previewId,revision:snapshot.revision,areaMeters,floorIds,changed,skipped,picked,
    lights,depths,landings,conflicts,warnings,hitTargets:[],canApply:!!plan.event&&!conflicts.length};
  if(!write)return {...result,status:'preview'};
  if(!result.canApply)throw Error(conflicts[0]?.message || '没有可修改的环境。');
  origin.expectedRevision=snapshot.revision;
  const payload={sceneId:scene.id,environment,resolutionId,guard:plan.guard};
  const receipt=await commit({operations:[{type:'scene.area.resolve',payload}],sourceLabel:'MCP · 环境编辑'});
  return {...result,status:'committed',resolutionId,operationId:receipt.operationId,revision:receipt.revision};
}
