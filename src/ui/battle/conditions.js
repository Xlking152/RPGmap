import { normalizeHudSlot, HUD_CONDITION_LIMIT } from '../../actor/hud-layout.js';

// Both editors round-trip the same small declarative grammar. Parsed labels
// are resolved to IDs before storage. No arbitrary code or dice input.
const fields={status:'状态',form:'形态',resource:'资源'};
const comparisons={
  '>=':(a,b)=>a>=b, '<=':(a,b)=>a<=b, '>':(a,b)=>a>b,
  '<':(a,b)=>a<b, '==':(a,b)=>a===b, '!=':(a,b)=>a!==b,
};
function lookup(model,field,id) {
  if (field==='check' && model.resolve) id=model.resolve(id);
  return model.options[field]?.find(x=>x.id===id);
}
function uniqueLabel(list,row) {
  return list.filter(item=>item.name===row.name).length>1?`${row.name} [${row.id}]`:row.name;
}
export function formatCondition(slot,model) {
  function quote(field,id) {
    const row=lookup(model,field,id);
    return JSON.stringify(row?uniqueLabel(model.options[field],row):id);
  }
  const tests=slot.conditions.map(c=>{
    const arg=`${fields[c.field]}(${quote(c.field,c.id)})`;
    return c.field==='resource'?`${arg} ${c.op} ${c.value}`:(c.op==='not'?'!':'')+arg;
  });
  return `${tests.join(slot.match==='all'?' && ':' || ')}\n  ? 检定(${quote('check',slot.then)})\n  : 检定(${quote('check',slot.otherwise)})`;
}

export function parseCondition(text,model,label='试算') {
  let rest=String(text).trim();
  if (rest.length>2000) throw Error('表达式过长');
  function take(pattern,error) {
    const m=rest.match(pattern);
    if (!m) {
      if (error) throw Error(error);
      return '';
    }
    rest=rest.slice(m[0].length).trimStart();
    return m[0];
  }
  function arg(field) {
    take(/^\(/,'请用括号和英文双引号包住名称');
    const raw=take(/^"(?:[^"\\]|\\.)*"/,'请用英文双引号包住名称');
    take(/^\)/,'缺少右括号');
    let name;
    try { name=JSON.parse(raw); } catch { throw Error('引号内的名称格式有误'); }
    const list=model.options[field] || [];
    const matches=list.filter(row=>row.name===name || `${row.name} [${row.id}]`===name);
    if (matches.length!==1) throw Error('找不到唯一的'+(fields[field] || '检定')+'「'+name+'」，请用条件编辑选择');
    return matches[0].id;
  }
  const conditions=[];
  let connector='';
  for (;;) {
    if (conditions.length>=HUD_CONDITION_LIMIT) throw Error(`最多 ${HUD_CONDITION_LIMIT} 个条件`);
    const inverse=take(/^!/);
    const kind=take(/^(状态|资源|形态)/,'条件仅支持状态、资源或形态');
    const field=Object.keys(fields).find(k=>fields[k]===kind);
    const id=arg(field);
    if (field==='resource') {
      if (inverse) throw Error('资源请直接使用比较符');
      const op=take(/^(>=|<=|>|<|==|!=)/,'资源后需要比较符和数值');
      const value=Number(take(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/,'需要资源数值'));
      conditions.push({field,id,op,value});
    } else conditions.push({field,id,op:inverse?'not':'is'});
    const next=take(/^(&&|\|\|)/);
    if (!next) break;
    if (connector && connector!==next) throw Error('一组条件请选择全部满足或任意满足');
    connector=next;
  }
  take(/^\?/,'条件后需要 ? 检定("名称") : 检定("名称")');
  take(/^检定/,'满足条件时只能进行检定');
  const then=arg('check');
  take(/^:/,'缺少否则分支');
  take(/^检定/,'否则分支只能进行检定');
  const otherwise=arg('check');
  if (rest) throw Error('检定后有多余的内容');
  const result=normalizeHudSlot({type:'check',label,conditions,match:connector==='||'?'any':'all',then,otherwise});
  if (!result) throw Error('请检查名称、资源数值和条件');
  return result;
}

export function trialCondition(input,model) {
  const slot=normalizeHudSlot(input);
  if (slot?.type!=='check') return {error:'请完整填写条件与检定'};
  const results=[];
  for (const c of slot.conditions) {
    const row=lookup(model,c.field,c.id);
    if (!row) return {error:'当前角色或形态缺少指定的'+fields[c.field]};
    if (c.field==='status' && row.active==null) return {error:'当前状态尚未读取，请稍后再试'};
    if (c.field==='resource' && !Number.isFinite(row.current)) return {error:row.name+' 数值不可用'};
    const yes=c.field==='resource'?comparisons[c.op](row.current,c.value):Boolean(row.active)===(c.op==='is');
    results.push({yes,text:c.field==='resource'?`${row.name} ${row.current}`:
      c.field==='form'?`当前${row.active?'为':'非'}${row.name}`:`当前${row.active?'处于':'未处于'}${row.name}`});
  }
  const matched=slot.match==='all'?results.every(r=>r.yes):results.some(r=>r.yes);
  const ref=matched?slot.then:slot.otherwise;
  const target=model.byRef.get(model.resolve?.(ref) || ref);
  if (!target?.roll?.expression || target.blocked) return {error:target?.blocked || '当前角色或形态无法进行这项检定'};
  const message=results.length===1?results[0].text:`已满足 ${results.filter(r=>r.yes).length} / ${results.length} 项条件`;
  return {target,matched,message:`${message}，将进行${target.name}检定`,expression:target.roll.expression};
}
