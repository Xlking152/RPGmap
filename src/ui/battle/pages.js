import { HUD_GROUP_LIMIT } from '../../actor/hud-layout.js';
import { shortcutDisplay, spellDisplay } from './model.js';

export const pageSize = width => width>=940?8:width>=815?7:width>=670?6:width>=475?5:width>=316?4:3;
export const initialView = () => ({tab:'attack',page:0,filter:'',query:'',search:false,sourceId:'',settings:false});

function spellFilters(rows,model,state) {
  const sources=model.sources.map(s=>({id:s.id,name:s.name}));
  if (sources.length && rows.some(r=>r.choices.some(c=>c.sourceId==='other'))) sources.push({id:'other',name:'未登记'});
  const sourceId=sources.find(s=>s.id===state.sourceId)?.id || sources.find(s=>rows.some(r=>r.choices.some(c=>c.sourceId===s.id)))?.id || sources[0]?.id || '';
  const selected=model.sources.find(s=>s.id===sourceId);
  const levels=new Set((selected?.spellSlots || []).filter(s=>s.max>0).map(s=>s.level));
  const subset=rows.filter(r=>r.choices.some(c=>c.sourceId===sourceId));
  const levelOf=r=>r.choices.find(c=>c.sourceId===sourceId)?.level;
  subset.forEach(r=>{if(levelOf(r)!=null)levels.add(levelOf(r))});
  const filters=[...levels].sort((a,b)=>a-b).map(level=>{
    const slot=(selected || model.casting)?.spellSlots?.find?.(s=>s.level===level);
    const remaining=level>0 && slot?.max>0 ? `${slot.current}/${slot.max}`:'';
    return {id:String(level),label:`${level} 环`,remaining};
  });
  if (filters.length) filters.unshift({id:'',label:'全部'});
  const filter=filters.find(f=>f.id===state.filter)?.id || '';
  return {sources,sourceId,filters,filter,rows:subset.filter(r=>!filter || String(levelOf(r))===filter)};
}

const basic = label=>({id:label,label});
function macroRows(model) {
  return model.macros.flatMap((macro,i)=>macro?[{ref:'macro:'+i,name:macro.label,kind:'macro',
    item:macro,index:i,type:'快捷宏',category:'actions',icon:macro.icon,artId:macro.id}]:[]);
}
function categoryFilters(rows,model,state) {
  const {tab}=state;
  const filters=[{id:'',label:'全部'}];
  const types=tab==='attack'?['近战','远程']:tab==='passive'?['专长','背景','职业特性','特质']:
    tab==='special'?['招式','技能','消耗品','装备','属性','豁免','形态']:[];
  for (const type of types) if (rows.some(r=>r.type===type)) filters.push(basic(type));
  if (tab==='special') {
    if (model.pinned.length) filters.push(basic('置顶'));
    if (rows.some(r=>r.favorite)) filters.push(basic('收藏'));
    if (model.macros.some(Boolean)) filters.push(basic('快捷宏'));
  }
  const filter=filters.find(f=>f.id===state.filter)?.id || '';
  if (filter==='置顶') rows=model.pinned;
  else if (filter==='收藏') rows=rows.filter(r=>r.favorite);
  else if (filter==='快捷宏') rows=macroRows(model);
  else if (filter) rows=rows.filter(r=>r.type===filter);
  return {rows,filter,filters:filters.length<2?[]:filters};
}

export function battlePage(api,model,state,size) {
  const menu=model.menus && (model.menus.find(m=>m.id===state.tab) || model.menus[0]);
  const index=!menu && state.tab.startsWith('group:') ? Number(state.tab.slice(6)) : -1;
  const group=model.slots[index];
  const tab=menu?menu.id:index<0 || group?.type==='group'?state.tab:'attack';
  const regular=model.rows.filter(r=>r.tab===tab);
  const contents=menu?{rows:menu.macros?macroRows(model):menu.rows,filters:[],filter:''}:tab.startsWith('group:')?{
    rows:group.refs.map(ref=>model.byRef.get(ref) || {ref,name:'不可用',type:'缺少引用',blocked:'当前角色或形态没有此项，可在分组编辑中移除',glyph:'lock'}),
    filters:[],filter:'',index,group,
  }:tab==='spells' ? spellFilters(regular,model,state) : categoryFilters(regular,model,{...state,tab});
  const q=state.query.trim().toLowerCase();
  const subset=q?contents.rows.filter(r=>[r.name,r.type,r.original,r.item?.englishName].some(s=>s?.toLowerCase().includes(q))):contents.rows;
  const total=subset.length;
  const canAdd=contents.group && !q && total<HUD_GROUP_LIMIT;
  const pages=Math.max(1,Math.ceil(total/size));
  const page=Math.min(pages-1,Math.max(state.page,0));
  const visible=subset.slice(page*size,(page+1)*size).map(row=>{
    return !menu && tab==='spells' ? spellDisplay(api,model,row,contents.sourceId) : shortcutDisplay(api,model,row);
  });
  return {...contents,tab,page,pages,visible,total,canAdd:canAdd && visible.length<size && page===pages-1,size};
}
