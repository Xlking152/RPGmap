import { HUD_BAR_LIMIT } from '../../actor/hud-layout.js';
import { openDeckEditor, esc, icon, button } from './dialog.js';
import { resourceMeters } from './meters.js';

const css=`
.bd-editor .bd-bars {
  display:grid; gap:5px; margin:12px 0;
  .bd-bar { display:grid; grid-template-columns:32px minmax(0,1fr) 52px 50px 61px; align-items:center; gap:8px; padding:8px; background:#f5f8f6; border-radius:7px }
  .bd-bar:first-child { background:none; color:#58716d; font-size:13px; text-align:center; padding-block:0 }
  .bd-bar:first-child span { text-align:left; grid-column:1/3 }
  .bd-bar b { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .bd-bar>div small { color:#476862; font-size:12px }
  input[type=color] { background:white; padding:2px; width:31px; height:29px; cursor:pointer }
  input[type=checkbox] { padding:0; width:17px; height:17px; margin:auto; cursor:pointer; accent-color:#10786f }
  .bd-bar button { color:#0f7169 }
  .bd-bar>svg { justify-self:center; color:#859793 }
  .bd-bar:has(:checked) { background:#ecf5f0 }
}
.bd-editor .bd-new-bar {
  display:grid; grid-template-columns:minmax(90px,1fr) 80px 80px 39px; gap:10px;
  label { color:#556c6a; font-size:13px }
  input { margin-top:4px; width:100%; font-size:14px }
  input[type=color] { padding:3px; height:39px; cursor:pointer }
}
@media(max-width:460px) {
 .bd-editor .bd-bars .bd-bar { grid-template-columns:28px minmax(0,1fr) 39px 39px 56px; gap:3px; padding-inline:3px; font-size:12px }
 .bd-editor .bd-new-bar { grid-template-columns:1fr 1fr }
}`;

export function openBarEditor(doc,{actor,derived,battle,save,onClose}) {
  const before=actor.system?.hudBars || [];
  const rows=resourceMeters(actor,derived,battle);
  const available=new Set(rows.map(r=>r.id));
  // Listing an unused spell level must not create a saved override.
  const basic=({id,color,sheet,hud})=>({id,color,sheet,hud});
  const first=rows[0]?.id==='hp'?1:0;
  const originalColors=new Map(rows.map(r=>[r.id,r.color]));
  const newId='energy-'+(globalThis.crypto?.randomUUID?.() || Date.now().toString(36));
  const editor=openDeckEditor(doc,{css,title:'资源条联动',glyph:'sliders',subtitle:actor.name,ok:'保存设置',onClose,
    async onSubmit() {
      const entries=rows.filter(r=>r.sheet || r.hud || !r.id.startsWith('slot:') ||
        before.some(entry=>entry.id===r.id) || r.color!==originalColors.get(r.id)).map(basic);
      const ops=[];
      const form=editor.area.querySelector('[data-new-energy]');
      if (!form.hidden) {
        const name=form.querySelector('[name=name]').value.trim();
        const max=form.querySelector('[name=max]').valueAsNumber;
        const current=form.querySelector('[name=current]').valueAsNumber;
        const color=form.querySelector('[name=color]').value;
        if (!name || rows.some(r=>r.name===name)) throw Error('请输入不重复的能量池名称');
        if (!Number.isSafeInteger(max) || max<1 || max>999999 || !Number.isSafeInteger(current) || current<0 || current>max)
          throw Error('请填写整数，上限为 1 至 999999，当前值应在 0 和上限之间');
        ops.push({type:'resource.add-custom',resourceId:newId,name,current,max,color,showInHud:true,effect:'energy'});
        entries.push({id:'resource:'+newId,color,sheet:true,hud:true});
      }
      // Leave a different form's pools in their original positions. Otherwise
      // just recoloring a shared pool would reorder the previous form.
      before.forEach((entry,index)=>{
        if (!available.has(entry.id)) entries.splice(Math.max(first,index),0,entry);
      });
      if (entries.length>HUD_BAR_LIMIT) throw Error('资源条过多，请减少关联的法术位');
      ops.push({type:'hud.bars',entries,before});
      return save(ops);
    }
  });
  if (!editor) return null;
  const {area}=editor;
  area.innerHTML=`<p class="bd-note">生命值固定在首行，剩余 50% 及以下变橙，10% 及以下变红。恢复后自动还原所选颜色。其他资源可换色、排序或隐藏。</p>
    <div class="bd-bars"></div>
    <div class="bd-heading">${button('data-add-energy aria-expanded="false"','新建能量池','plus','新建能量池')}
      <span class="bd-note">已有资源可直接勾选，无需重复创建。</span></div>
    <div hidden data-new-energy>
      <div class="bd-new-bar bd-panel">
        <label>名称<input name="name" placeholder="如 灵力" maxlength="32"></label>
        <label>当前<input name="current" type="number" min="0" value="5"></label>
        <label>上限<input name="max" type="number" min="1" max="999999" value="5"></label>
        <label>颜色<input name="color" type="color" value="#f1ae57"></label>
      </div>
      <p class="bd-note">保存后创建角色资源，并同时显示在角色卡和战斗栏。</p>
    </div>`;
  const list=area.querySelector('.bd-bars');
  function render() {
    list.innerHTML=`<div class="bd-bar"><span>关联资源</span><b>角色卡</b><b>HUD</b><b>顺序</b></div>`+
      rows.map((r,i)=>{
        const locked=r.id==='hp';
        const toggle=(key,label)=>`<input type="checkbox" aria-label="${esc(r.name)} · ${label}" data-flag="${key}" ${r[key]?'checked':''} ${locked?'disabled':''}>`;
        return `<div class="bd-bar" data-row="${i}" data-bar-id="${esc(r.id)}">
          <input type="color" value="${r.color}" aria-label="${esc(r.name)} · 颜色">
          <div><b title="${esc(r.name)}">${esc(r.name)}</b><small>${r.current} / ${r.max}</small></div>
          ${toggle('sheet','角色卡')}${toggle('hud','战斗栏')}
          ${locked?icon('lock'):`<div class="bd-compact">
            ${button(`data-shift="-1" ${i<=first?'disabled':''}`,'上移 '+r.name,'chevron-up')}
            ${button(`data-shift="1" ${i===rows.length-1?'disabled':''}`,'下移 '+r.name,'chevron-down')}</div>`}</div>`;
      }).join('');
  }
  render();
  list.addEventListener('input',e=>{
    const row=rows[e.target.closest('[data-row]')?.dataset.row];
    if (!row) return;
    if (e.target.type==='color') row.color=e.target.value;
    else if (e.target.dataset.flag) row[e.target.dataset.flag]=e.target.checked;
  });
  list.addEventListener('click',e=>{
    const action=e.target.closest('[data-shift]');
    if (!action || action.disabled) return;
    const i=Number(action.closest('[data-row]').dataset.row),j=i+Number(action.dataset.shift);
    if (i<first || j<first || !rows[j]) return;
    [rows[i],rows[j]]=[rows[j],rows[i]];
    render();
    list.querySelector(`[data-row="${j}"] [data-shift="${action.dataset.shift}"]`)?.focus();
  });
  const add=area.querySelector('[data-add-energy]');
  const form=area.querySelector('[data-new-energy]');
  add.onclick=()=>{
    form.hidden=!form.hidden;
    add.setAttribute('aria-expanded',String(!form.hidden));
    add.innerHTML=form.hidden?icon('plus')+'新建能量池':icon('minus')+'取消新建';
    if (!form.hidden) {
      form.querySelector('[name=name]').focus();
      form.scrollIntoView({block:'nearest'});
    }
  };
  return editor;
}
