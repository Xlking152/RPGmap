import {prefabs,preparePrefab,replacePrefabArt} from './prefabs.js';

export function openPrefabs(ui,themes,activate,target) {
  const {el,note,pair,action,selectBox,fields,images,project,status}=ui;
  const p=project();
  if(ui.busy() || ui.read().blocked) return status('请先完成当前操作并解锁编辑层。',true);
  let entries=[],rows,selected,page=0,loading=false;
  const search=el('input',{type:'search','aria-label':'检索预制件',placeholder:'搜索名称、用途或编号',oninput:reset});
  const theme=selectBox('筛选主题',{'':'全部主题',...themes},target ? '' : p.theme||'',reset);
  const category=selectBox('预制分类',{'':'所有分类'},'',reset);
  const grid=el('div',{className:'map-kits'}),info=note('正在读取本机目录…'),position=note('');
  const back=action('上一页',()=>{page--;render()});
  const more=action('下一页',()=>{page++;render()});
  const place=action(target?'只替换外观':'开始放置',async()=>{
    if(!selected || loading) return;
    loading=true;
    place.disabled=true;
    const pick=selected;
    try {
      if (pick.preview) await images.material(pick.entry);
      const ready=await preparePrefab(rows,images,pick);
      if(!dialog.open || selected!==pick) return;
      if(p!==project()) throw Error('工程已更改，请重新选择。');
      if(target) {
        const previous=entries.find(e=>Object.entries(e.files).every(([key,id])=>
          target[key]===rows.find(row=>row.id===id)?.imageId));
        if(!ui.edit(h=>h.apply(replacePrefabArt(p,target,ready,previous)))) {
          info.textContent='更换失败，请检查图片容量与编辑层。'; return;
        }
      } else activate({...ready,preview:pick.entry.imageId});
      dialog.close();
    } catch(e) {info.textContent=e.message}
    finally {loading=false;place.disabled=!selected;if(!dialog.open)ui.trim()}
  },null,{primary:true,disabled:true});
  const dialog=el('dialog',{className:'map-palette map-prefabs','aria-label':'预制素材库'},[
    el('h3',{text:'预制素材库'}),fields(pair(pair(theme,category),search),grid,
      el('div',{className:'map-segment'},[back,position,more]),info,pair(action('取消',()=>dialog.close()),place)),
  ]);
  function reset(){page=0;render()}
  function render(){
    const q=search.value.toLowerCase().trim();
    const list=entries.filter(r=>(!category.value || r.group===category.value)
      && (!theme.value || !r.theme || r.theme===theme.value)
      && (r.name+r.id+r.info+r.group).toLowerCase().includes(q));
    back.disabled=!page;more.disabled=(page+1)*8>=list.length;
    position.textContent=list.length ? (page+1)+' / '+Math.ceil(list.length/8)+'　共 '+list.length+' 项' : '没有匹配项';
    selected=null;place.disabled=true;
    info.textContent=target ? '保留位置、尺寸和规则，只更换成套贴图。' : '请选择物件，双击可直接放置。';
    ui.trim();
    grid.replaceChildren(...list.slice(page*8,page*8+8).map(r=>{
      const img=el('img',{alt:''});
      const tile=el('button',{type:'button','data-kit':r.id,'aria-pressed':'false',title:r.name+' · '+r.info,
        onclick:()=>{
          selected=r;
          for(const c of grid.children)c.setAttribute('aria-pressed',String(c===tile));
          place.disabled=loading;
          info.textContent=target ? r.name+' · 保留原有参数和状态' : [r.name,r.stamp?r.stamp.join(' × ')+' 米':r.group,r.info].join(' · ');
        },ondblclick:()=>place.click()},[img,el('span',{text:r.name})]);
      images.material(r.entry).then(a=>{
        if(tile.isConnected)img.src=images.url(a.id);
        else if(!dialog.open)ui.trim();
      }).catch(e=>{tile.title=e.message;tile.disabled=true});
      return tile;
    }));
  }
  dialog.onclose=()=>{dialog.remove();ui.trim()};
  dialog.onkeydown=dialog.oncancel=e=>e.stopPropagation();
  ui.dialog().append(dialog);
  dialog.showModal();
  images.library().then(list=>{
    if(!dialog.open)return;
    rows=list;
    entries=prefabs(rows).filter(r=>!target || r.item.kind===target.kind).map(r=>({...r,entry:rows.find(e=>e.id===(r.preview||r.files.texture))}));
    for(const group of new Set(entries.map(r=>r.group)))category.append(ui.option(group,group));
    render();
  }).catch(e=>{info.textContent=e.message});
}
