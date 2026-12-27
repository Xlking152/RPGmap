import { renderUiIcon } from '../icons.js';

export const icon=(name,size=17)=>renderUiIcon(name,{size});
export const esc=v=>String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const button=(attrs,title,glyph,label='')=>`<button type="button" ${attrs} title="${esc(title)}" aria-label="${esc(title)}">${glyph?icon(glyph):''}${esc(label)}</button>`;

export { styles as deckDialogStyles };
const styles=`
dialog.bd-editor {
  --line:var(--play-line);--muted:var(--play-muted);--ink:var(--play-ink);--teal:var(--play-green);
  box-sizing:border-box; border:none; padding:0; border-radius:16px; background:white; color:var(--ink);
  font:14px/1.5 var(--play-font); width:min(635px,96vw); max-width:none;
  max-height:min(91dvh,860px); box-shadow:var(--play-shadow); overscroll-behavior:contain;
  &[open] { display:flex; flex-direction:column }
  &::backdrop { background:var(--play-shade); backdrop-filter:var(--play-blur) }
  & :is(input,select,button,textarea) { font:inherit; color:inherit; min-width:0; max-width:100%; box-shadow:none;
    padding:8px 11px; background:white; border:1px solid var(--line); border-radius:7px; box-sizing:border-box }
  & :is(input,select,textarea):focus { outline:2px solid #83bfb4; outline-offset:1px }
  & button { cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; line-height:1.3; transition:background .15s; }
  & button:hover:not(:disabled) { border-color:#8abbb6; background:#eef8f6; color:#116860 }
  & button:disabled { opacity:.47; cursor:default }
  & .bd-plain { border:1px solid transparent; background:none; color:var(--muted); padding:6px }
  & .bd-accept { background:#10786f; color:white; font-weight:600; border-color:transparent; padding-inline:18px }
  & .bd-danger { color:#b3554c }
  & :is(header,footer) { display:flex; align-items:center; gap:11px; background:var(--play-paper); padding:15px 22px; flex:none }
  & header { border-bottom:1px solid #e6ebe8; font-size:13px; color:var(--muted) }
  & header>svg { color:var(--teal) }
  & header strong { font-size:19px; line-height:26px; color:var(--ink); flex-shrink:0 }
  & header span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  & .bd-grow { flex:1 }
  & footer { border-top:1px solid #e6ebe8 }
  & .bd-note { color:var(--muted); font-size:13px; margin:0 }
  & .bd-error:not(:empty) { padding:8px 22px; color:#9d4937; background:#fff3ed; overflow-wrap:anywhere }
  & .bd-main { padding:22px 26px; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; min-height:0 }
  & .bd-panel { background:#f4f8f6; border:1px solid #dfe8e3; border-radius:9px; padding:15px }
  & .bd-heading { display:flex; align-items:center; gap:8px; margin:16px 0 10px }
  & .bd-heading>strong { font-size:15px }
  & .bd-compact { display:flex; gap:5px; align-items:center }
  & .bd-compact button { padding:4px; flex:none }
  & svg { flex:none }
  & [hidden] { display:none!important }
  @media(max-width:540px) {
    & :is(header,footer) { padding:10px; gap:5px }
    & .bd-main { padding:12px }
    & .bd-panel { padding:10px }
    & .bd-accept { padding-inline:10px }
  }
}`;

export function openDeckEditor(doc,{title,glyph,ruleTitle,subtitle,ok,extra='',css='',onSubmit,onClose,nested=false,cancelLabel='取消'}) {
  if (!nested && doc.querySelector('dialog.bd-editor[open]')) return null;
  const dialog=doc.createElement('dialog');
  dialog.className='bd-editor';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML=`<style>${styles}\n${css}</style>
    <header>${icon(glyph,20)}<strong>${esc(title)}</strong>${ruleTitle?`<span class="bd-rule">${esc(ruleTitle)}</span>`:''}<span>${esc(subtitle)}</span><i class="bd-grow"></i>
      ${button('data-bd-cancel class="bd-plain"','关闭 (Esc)','x')}</header>
    <div class="bd-main"></div><div class="bd-error" role="alert"></div>
    <footer>${extra}<i class="bd-grow"></i>${button('data-bd-cancel',cancelLabel,'',cancelLabel)}
      ${button('class="bd-accept" data-bd-save',ok,'check',ok)}</footer>`;
  const area=dialog.querySelector('.bd-main');
  const error=message=>{dialog.querySelector('.bd-error').textContent=message || ''};
  const close=()=>{if(dialog.open) dialog.close();dialog.remove()};
  let pending=false;
  const submit=async remove=>{
    if (pending || !dialog.open) return;
    pending=true; dialog.inert=true; error('');
    try {
      if (await onSubmit(remove)) close();
      else if (!dialog.querySelector('.bd-error').textContent) error('更新未生效，请检查角色、权限或配置是否已更改');
    } catch (err) { error(err.message || '保存失败'); }
    finally { pending=false; dialog.inert=false; }
  };
  dialog.addEventListener('click',event=>{
    if (event.target.closest('[data-bd-cancel]') && !pending) close();
    if (event.target.closest('[data-bd-save]')) void submit(false);
  });
  dialog.addEventListener('cancel',event=>{ if(pending) event.preventDefault(); });
  dialog.addEventListener('close',()=>{dialog.remove();onClose?.();},{once:true});
  doc.body.append(dialog);
  dialog.showModal();
  return {dialog,area,error,close,submit};
}
