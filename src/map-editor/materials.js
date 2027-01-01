import { prefabs, matchPrefab } from './prefabs.js';
import { materialKey, resolveAppearance, reviseMaterial } from './material-versions.js';
import { usedImages } from './assets.js';
import { textureLayout, textureMode } from './layout.js';

const titles = { surface:'地图地表', texture:'表面贴图', underlay:'物件底材', ruin:'废墟', crater:'深坑' };
export const themes = { 'classic-fantasy':'奇幻', 'neutral-nature':'自然', 'song-east':'宋式' };
const materials = { wood:'木材',stone:'石材',ground:'地面',water:'水域',cliff:'岩石',brick:'砖石',metal:'金属' };
const fallback = { surface:'米色地面', texture:'类别配色', underlay:'地图地表', ruin:'地图废墟', crater:'通用坑纹' };
const size = a => Math.floor(a.data.length*.75);
const amount = n => n < 1024*1024 ? Math.ceil(n/1024)+' KiB' : (n/1048576).toFixed(2)+' MiB';

export async function fillMissingMaterials(project,store) {
  const rows=await store.library();
  const entries=new Map(rows.map(e=>[e.id,e]));
  const choices=prefabs(rows);
  const defaults=Object.assign(Object.create(null),...rows.map(r=>r.fills));
  const objectsById=new Map(project.objects.map(o=>[o.id,o]));
  const loaded = new Map((project.images || []).map(a => [a.id,a]));
  const missing = new Set(), objects = [];
  let changed = 0;
  for (const item of project.objects) {
    const key = item.material === 'brick' ? 'brickWall' : item.material || item.terrain || item.preset || item.kind;
    const pick=matchPrefab(choices,project.theme,item.liquid==='lava' ? 'lava' : key);
    const files=pick?.files || defaults[key];
    if (!files || item.locked || item.fixtureId || objectsById.get(item.wallId)?.locked) { objects.push(item); continue; }
    if (files.alternate && (item.texture || item.backdrop || Object.values(files).some(id=>!entries.has(id)))) {
      if (!item.texture && !item.backdrop) for (const id of Object.values(files)) if (!entries.has(id)) missing.add(id);
      objects.push(item); continue;
    }
    const next = {};
    for (const [field,id] of Object.entries(files)) {
      if (item[field] || (field==='ruin' ? project.finishes?.ruin : item.backdrop)) continue;
      const entry = entries.get(id);
      if (!entry) { missing.add(id); continue; }
      if (!loaded.has(entry.imageId)) loaded.set(entry.imageId,await store.material(entry));
      next[field] = entry.imageId;
    }
    if (Object.keys(next).length) { objects.push({...item,...next}); changed++; }
    else objects.push(item);
  }
  return { changed, missing:[...missing], patch:{objects,images:[...loaded.values()]} };
}

export function materialControls(ui) {
  const { images, project, action, el, fields, pair, field, note, edit, number, selectBox, status, option } = ui;
  let picker;
  let matching = false;
  async function match() {
    if (matching) return;
    matching = true;
    const p = project();
    status('正在匹配地表、物件及废墟…');
    try {
      const {patch,changed,missing} = await fillMissingMaterials(p,images);
      if (!ui.dialog().open) return;
      if (p !== project()) throw new Error('工程已变化，请重新匹配。');
      if (!changed || edit(h => h.apply(patch))) {
        status('已为 '+changed+' 个对象补齐材质。'+(missing.length ? '以下缺项沿用默认外观 · '+missing.join('、') : '保留已有贴图、底图标注及锁定对象。'));
      }
    } catch (error) { status(error.message,true); }
    finally { matching = false; ui.trim(); }
  }
  function library(key,apply) {
    if (picker?.open) return;
    const p = project(), label = titles[key];
    const list = el('select',{ 'aria-label':'可用素材',size:7 });
    const info = note('正在读取本机素材索引…');
    const image = el('img',{alt:'所选素材预览',hidden:''});
    const search = el('input',{type:'search','aria-label':'检索素材',placeholder:'搜索材质、用途、题材或可平铺性'});
    let entries = [], current, chosen;
    const filter = selectBox('素材分类',{all:'所有素材',mine:'本工程',L0:'深坑',L1:'废墟',L2:'地表与水',L4:'墙与物件'},
      key === 'crater' ? 'L0' : key === 'ruin' ? 'L1' : 'all',show);
    const use = action('使用素材',() => {
      if (chosen && project() === p) {
        ui.install(chosen,apply);
        picker.close();
      } else status('工程已变化，请重新选择。',true);
    },null,{primary:true,disabled:true});
    const dialog = picker = el('dialog',{className:'map-palette','aria-label':'选择'+label},[
      el('h3',{text:'选择'+label}),fields(pair(filter,search),list,el('div',{className:'map-swatch'},[image,info]),
        pair(action('导入本地图片',() => { dialog.close(); ui.addFile(apply); }),
          action('取消',() => dialog.close())),use),
    ]);
    ui.dialog().append(dialog);
    dialog.addEventListener('keydown',e => e.stopPropagation());
    dialog.addEventListener('cancel',e => e.stopPropagation());
    dialog.onclose = () => { dialog.remove(); ui.trim(); };
    async function pick() {
      const entry = current?.[list.value];
      image.hidden = true; chosen = null; use.disabled = true;
      if (!entry) { info.textContent = '没有匹配的素材。可换用本地图片或类别配色。'; return; }
      info.textContent = '正在校验素材…';
      try {
        const asset = entry.asset || await images.material(entry);
        if (!dialog.open || entry !== current[list.value]) { if (!dialog.open) ui.trim(); return; }
        image.src = images.url(asset.id); image.hidden = false;
        chosen = asset;
        info.textContent = entry.title+' · '+asset.width+' × '+asset.height+' · '+amount(size(asset));
        use.disabled = false;
      } catch (error) { if (entry === current[list.value]) info.textContent = error.message; }
    }
    function show() {
      const words = search.value.toLowerCase().split(/\s+/);
      current = entries.filter(e => (filter.value === 'all' || filter.value === e.layer)
        && words.every(w => (e.title+' '+e.id).toLowerCase().includes(w)));
      list.replaceChildren(...current.map((e,i) => option(i,e.title)));
      list.selectedIndex = current.length ? 0 : -1;
      pick();
    }
    dialog.showModal();
    list.onchange = pick; list.ondblclick = () => { if (chosen) use.click(); };
    search.oninput = show;
    entries = (p.images || []).map(asset => ({asset,id:asset.id,layer:'mine',title:'本工程 · '+asset.label}));
    images.library(true).then(records => {
      for (const entry of records) if (!entry.companion) entries.push({ ...entry,title:[entry.layer,entry.purpose,
        themes[entry.theme] || entry.theme,materials[entry.material] || entry.material,entry.seamlessTile ? '可平铺' : '单幅'].join(' · ') });
      if (dialog.open) show();
    }).catch(error => { show(); info.textContent = error.message; });
  }
  function slot(key,item) {
    const p = project(), value = (item || p.finishes)?.[key];
    const resolved=resolveAppearance(p);
    const visible=(item ? resolved.objects.find(o=>o.id===item.id) : resolved.finishes)?.[key];
    const asset = p.images?.find(a => a.id === visible);
    const desc = titles[key], name = !item && key === 'ruin' ? '通用废墟' : fallback[key];
    const apply = (image,items) => {
      const next = { ...item || p.finishes };
      if (image) next[key] = image.id; else delete next[key];
      const patch = item ? { objects:p.objects.map(o => o.id === item.id ? next : o) } : { finishes:next };
      return { ...patch,images:items };
    };
    const choose = action(desc+' · '+(asset ? asset.label : name),() => library(key,apply));
    choose.setAttribute('aria-label','选择'+desc);
    if (asset) choose.prepend(el('img',{src:images.url(visible),alt:''}));
    const bar = el('div',{className:'map-material'},[choose]);
    if (asset) bar.append(action('×',() => edit(h => h.apply(apply(null,p.images))),null,{title:'恢复默认'+desc}));
    if (!asset) return bar;
    const role=materialKey(item,key);
    const version=p.materialVersions?.find(v=>v.key===role && v.sourceId===value);
    const update=(image,items,current)=>{
      if (p!==current) throw Error('工程已变化，请重新选择。');
      return {images:items,materialVersions:reviseMaterial(p,item,key,image.id)};
    };
    const controls=[action('更新同源'+desc,()=>library(key,update))];
    if (version) controls.push(action('还原同源'+desc,()=>edit(h=>h.apply({materialVersions:reviseMaterial(p,item,key,value)}))));
    return fields(bar,note(role+' · '+value.slice(4,12)+' · '+(version ? 'v'+version.revision+(visible===value?'（单独保留）':'') : '原图')),
      ...controls);
  }
  function object(item,patch) {
    const nodes = [];
    if (['trigger','field'].includes(item.terrain)) return nodes;
    if (item.terrain !== 'ruinZone') {
      const modes = {paint:'叠加新素材',trace:'只赋属性',slice:'使用原画切片'};
      const layers = project().backgrounds || [];
      if (layers.length) {
        nodes.push(field('外观',selectBox('所选外观',modes,item.look || 'paint',look => {
          const next = {...item,look};
          if (look === 'paint') delete next.backdrop;
          else next.backdrop ??= ui.layer().id;
          delete next.offsetXY;
          edit(h => h.replace(next));
        })));
      }
      if (item.look === 'trace' || item.look === 'slice') {
        if (layers.length > 1) nodes.push(field('取图',selectBox('取图底图',Object.fromEntries(layers.map((l,i) =>
          [l.id,(i+1)+' · '+project().images.find(a => a.id === l.assetId).label])),item.backdrop,patch('backdrop'))));
        nodes.push(slot('underlay',item));
        if (!item.underlay) nodes.push(note('缺少专属底材，原画被移走后使用地图地表。'));
      } else {
        nodes.push(slot('texture',item));
        const mode = textureMode(item);
        if (item.texture) {
          const options = item.kind === 'wall' ? {strip:'沿墙排列',tile:'地图平铺'} : {tile:'地图平铺',contain:'完整单幅',cover:'覆盖区域'};
          nodes.push(field('贴图方式',selectBox('贴图方式',options,mode,patch('textureMode'))));
          if (mode === 'strip') {
            const layout = textureLayout(item,project().images.find(a => a.id === item.texture),project().grid.meters);
            nodes.push(field('每段宽（米）',number('每段宽',layout.width,.05,1280,'any',patch('tileSize'))));
          } else if (mode!=='tile') {
            nodes.push(action('贴图旋转 90°',() => patch('tileAngle')(((item.tileAngle || 0)+90)%360)));
          }
        }
        if (item.texture && mode === 'tile') {
          nodes.push(pair(field('纹宽（米）',number('纹理宽度',item.tileSize ?? project().grid.meters*4,.05,1280,'any',patch('tileSize'))),
            field('旋转（°）',number('纹理旋转',item.tileAngle || 0,-360,360,'any',patch('tileAngle')))),
            pair(...['X','Y'].map((k,i) => field('纹理原点 '+k,number('纹理原点'+k,item.tileOrigin?.[i] || 0,-10000,10000,'any',v => {
              const xy = [...item.tileOrigin || [0,0]]; xy[i]=v; return patch('tileOrigin')(xy);
            })))));
        }
      }
    }
    nodes.push(slot('ruin',item));
    return nodes;
  }
  function defaults() {
    const p = project(), used = usedImages(p);
    const list = (p.images || []).map(a => el('li',{text:(used.includes(a) ? '' : '未用 · ')+a.label+' · '+amount(size(a))}));
    const unused = list.length-used.length;
    const result = [...(p.sourceDigest ? [] : [ui.check('自动柔化地表与水岸',p.softEdges,v=>edit(h=>h.apply({softEdges:v})))]),
      note('同源更新仅预览在本工程。相应用途和原图一致的对象跟随，单户改图、固定与锁定项保留。保存工程后可继续还原。'),
      field('工程主题',selectBox('工程主题',{'':'通用',...themes},p.theme||'',theme=>edit(h=>h.apply({theme:theme||undefined})))),slot('surface'),slot('ruin'),slot('crater'),action('补齐未指定材质',match),
      note('按主题补齐空位，保留手选图片。切换主题不会重绘已有物件。'),
      note('引用 '+used.length+' 张图片 · '+amount(used.reduce((s,a) => s+size(a),0))+'。游玩包仅带所需资源。')];
    if (list.length) result.push(el('ul',{className:'map-resources'},list));
    if (unused) result.push(action('移除未用图片 · '+unused,() => edit(h => h.apply({images:used}))));
    return result;
  }
  return { object,defaults };
}
