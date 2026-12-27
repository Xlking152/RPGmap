import { HUD_MACRO_LIMIT } from '../../actor/hud-layout.js';
import { parseDiceExpression } from '../../dice/parser.js';
import { esc, button, openDeckEditor } from './dialog.js';

export function normalizeHudMacro(raw,index=0) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return null;
  const type=['roll','chat','resource'].includes(raw.type)?raw.type:'roll';
  const label=String(raw.label || raw.name || '').trim();
  const payload=String(raw.payload ?? raw.expression ?? raw.formula ?? raw.text ?? '').trim();
  if (!label && !payload && type!=='resource') return null;
  return {type,payload,id:String(raw.id || 'macro-'+(index+1)),
    label:label || (type==='roll'?'掷骰':type==='chat'?'喊话':'资源'),
    icon:String(raw.icon || '').trim() || 'sem:spell.arcane',tone:String(raw.tone || '').trim() || 'arcane',
    resourceId:String(raw.resourceId || '').trim(),note:String(raw.note || '').trim(),
    delta:Number.isFinite(Number(raw.delta))?Math.round(Number(raw.delta)):-1};
}

// Read locally stored shortcuts only in the exact original world, scene,
// package, actor and token. A rejected world write must never change them.
export function actorMacros(ctx,win) {
  const clean=list=>list.slice(0,HUD_MACRO_LIMIT).map(normalizeHudMacro);
  const stored=ctx.actor.system.hudMacros;
  if (Array.isArray(stored)) return clean(stored);
  try {
    const key='rpgmap.hudMacros.v1:'+JSON.stringify([ctx.scope,ctx.actor.id,ctx.tokenId]);
    const local=JSON.parse(win?.localStorage?.getItem(key) || 'null');
    if (Array.isArray(local)) return clean(local);
  } catch {}
  return [];
}

function diceInput(macro) {
  const value=macro.payload || '1d20';
  const match=/^([0-9dDkK+\-*/()\s]+)(.*)$/.exec(value);
  const expression=parseDiceExpression(match?.[1].trim() || value).normalized;
  return {expression,label:match?.[2].trim() || macro.label};
}

export async function runMacro(api,ctx,macro,apply) {
  const name=ctx.token.name || ctx.actor.name || '角色';
  if (macro.type==='roll') {
    if (!api.dice?.roll) throw Error('当前无法掷骰');
    const {expression,label}=diceInput(macro);
    return api.dice.roll({expression,label:name+' · '+label,mode:'raw',actorId:ctx.actor.id,
      tokenId:ctx.tokenId,target:null,explodeOnTen:false,extraSuccessOnTen:false});
  }
  if (macro.type==='resource') {
    if (!ctx.actor.system.runtime?.customResources?.some(r=>r.id===macro.resourceId)) throw Error('当前角色没有这项资源');
    const ok=await apply(ctx,{type:'resource.customDelta',resourceId:macro.resourceId,amount:macro.delta});
    if (!ok || !macro.note) return;
  }
  const text=name+'：'+(macro.type==='resource'?macro.note:macro.payload || macro.label);
  const send=api.chat?.message || api.chat?.say;
  if (send) await send.call(api.chat,text);
  api.setStatus?.(text);
}

const icons=[['sem:spell.arcane','奥术'],['sem:combat.melee.slash','近战'],['sem:spell.fire.ball','火焰'],
  ['sem:spell.holy.heal','治疗'],['sem:status.shield','防御'],['sem:status.speed','迅捷'],['sem:item.potion.heal','药剂'],
  ['sem:item.scroll.*','卷轴'],['sem:class.feat.*','专长'],['sem:status.buff.*','增益']];
const tones=[['arcane','奥术'],['fire','烈焰'],['holy','神圣'],['frost','冰霜'],['lightning','雷电'],
  ['martial','武技'],['nature','自然'],['item','物品']];
function options(items,current) {
  if (current && !items.some(([id])=>id===current)) items=[[current,'原设置 · '+current],...items];
  return items.map(([id,label])=>`<option value="${esc(id)}" ${id===current?'selected':''}>${esc(label)}</option>`).join('');
}

export function editMacro(doc,{index,macros,actor,save,onClose}) {
  const prior=macros[index];
  const entry=prior || {type:'roll',label:'',payload:'1d20',delta:-1};
  const resources=(actor.system.runtime?.customResources || []).map(r=>[r.id,r.name || r.id]);
  const editor=openDeckEditor(doc,{title:'编辑快捷宏',glyph:'dices',subtitle:'位置 '+(index+1),ok:'保存',onClose,
    extra:prior?button('data-clear-macro class="bd-plain bd-danger"','移除快捷宏','trash-2','移除'):'',
    css:`.bd-editor .bd-macro {display:grid;gap:14px}
      .bd-editor .bd-macro label {display:grid;gap:8px;align-items:center;grid-template-columns:6em minmax(0,1fr)}
      .bd-editor .bd-macro [data-cost] {display:grid;gap:14px}`,
    onSubmit(remove) {
      const next=[...macros];
      const updated=remove?null:normalizeHudMacro({...Object.fromEntries(new FormData(form)),id:entry.id},index);
      if (!remove && !updated) throw Error('请填写快捷宏');
      if (updated?.type==='roll') diceInput(updated);
      if (updated?.type==='resource' && !resources.some(([id])=>id===updated.resourceId)) throw Error('请选择角色已有的资源');
      next[index]=updated;
      return save(Array.from(next,m=>m ?? null));
    }});
  if (!editor) return null;
  const {area,dialog}=editor;
  area.innerHTML=`<form class="bd-macro">
    <label>名称<input name="label" value="${esc(entry.label)}" maxlength="2048"></label>
    <label>类型<select name="type">${options([['roll','掷骰'],['chat','喊话'],['resource','资源增减']],entry.type)}</select></label>
    <label data-input><span></span><input name="payload" value="${esc(entry.payload)}" maxlength="2048"></label>
    <div data-cost>
      <label>目标资源<select name="resourceId">${options(resources,entry.resourceId)}</select></label>
      <label>增减值<input type="number" name="delta" step="1" value="${entry.delta}"></label>
      <label>附带提示<input name="note" value="${esc(entry.note)}" maxlength="2048"></label>
    </div>
    <label>图标<select name="icon">${options(icons,entry.icon)}</select></label>
    <label>色调<select name="tone">${options(tones,entry.tone)}</select></label>
    <button hidden type="submit">保存</button></form>`;
  const form=area.querySelector('form');
  const type=form.elements.namedItem('type');
  const refresh=()=>{
    area.querySelector('[data-input]').hidden=type.value==='resource';
    area.querySelector('[data-input] span').textContent=type.value==='roll'?'公式与标签':'喊话内容';
    area.querySelector('[data-cost]').hidden=type.value!=='resource';
  };
  type.onchange=refresh;
  form.onsubmit=e=>{e.preventDefault();void editor.submit(false)};
  dialog.querySelector('[data-clear-macro]')?.addEventListener('click',()=>void editor.submit(true));
  refresh();
  return editor;
}
