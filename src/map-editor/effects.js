import { fieldForm } from '../scene/field-editor.js';
import { fieldRules, fieldLight, number, stroke, check, checkFields } from '../scene/field-config.js';
import { isWall } from '../scene/field-space.js';
import { box, clip, merge, simpleRings, substantial } from '../engine/damage-space.js';
import { stableHash } from '../status/stable-hash.js';
import { simpleRegions, hasHoles } from './regions.js';
import { MAX_SCENE_LIGHTS } from '../vision/lighting-model.js';

export function effectControls({el,check,action,note},item,save){
  const node=(tag,cls,text)=>el(tag,{className:cls==='field'?'setup-field':cls==='environment-fields'?'map-fields':cls||'',text:text??''});
  const disclosure=title=>el('details',{},[node('summary','',title)]);
  const option=(value,text)=>el('option',{value,text});
  const form=fieldForm({node,option,disclosure,check:(title,on)=>check(title,on,()=>true)});
  if(item.effect)form.reset(item.effect);
  const apply=action('应用区域设置',()=>{
    const config=form.config();
    if(config)save(config);
  });
  return [note('只附加效果。墙沿外轮廓生成，设置随地图公开。修改后点击应用。'),form.root,apply];
}

export function openingEffect(item,source,floor){
  const config=item.effect||{kind:'fire',source:'地图',duration:'permanent'};
  const rules=fieldRules({...config,name:config.name||item.label?.slice(0,48)},config.kind);
  check(!rules.untilTokenId,'编辑地图时不能预先指定战役棋子。');
  const wall=isWall(config.kind);
  const id='env-map-'+stableHash(item.id);
  let shape,axis,thickness;
  if(wall){
    check(!hasHoles(item),'沿边铺墙请使用单一外轮廓，内圈可另画一道墙。');
    thickness=number(config.thickness??.4,.05,20);
    axis=[...item.points,item.points[0]];
    shape=clip(stroke(axis,thickness/2),box(0,0,source.gridCols*source.gridSizeMeters,source.gridRows*source.gridSizeMeters));
  }else shape=merge(simpleRegions(item));
  const slab=floor.floorSlab;
  if(slab)shape=clip(shape,merge(slab.regions||[slab.polygon]));
  check(substantial(shape),'区域没有落在该层楼板上。');
  const rings=simpleRings(shape);
  const field={...rules,id,surface:id,revision:1,rings,floorId:floor.id,base:floor.baseElevationMeters,
    ...(wall&&{axis,thickness,scale:1}),...(rules.rounds&&{remaining:rules.rounds})};
  if(config.light)field.light=fieldLight(config.light,null,shape,1,true);
  return field;
}

export function includeEffects(data,fields){
  if(!fields?.length)return;
  checkFields(fields,true);
  check(fields.reduce((sum,f)=>sum+(f.light?.points.length||0),data.lights?.length||0)<=MAX_SCENE_LIGHTS,'附带灯具超过地图光源上限。');
  data.openingFields=fields;
}
