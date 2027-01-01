import './editor.css';
import { PanelsTopLeft, BrickWall, Check, DoorOpen, Download, FolderOpen, Maximize2, Minus, MousePointer2, Plus,
  Redo2, Save, Trash2, Undo2, X, PaintBucket, ImagePlus, MapPin, PenTool, Footprints, Lightbulb, Building2, Play } from 'lucide';
import { isOpening, editHistory, newProject, newId, PROJECT_BYTES, sizeOf, terrainTypes, wallTypes } from './project.js';
import { checkStroke, brushPoints, handBrush, openBrush, paintPath, wallSegments } from './brush.js';
import { editorCanvas } from './canvas.js';
import { backgroundPanel } from './background.js';
import { imageStore, projectSlot } from './assets.js';
import { materialControls, themes } from './materials.js';
import { openPrefabs } from './prefab-picker.js';
import { prefabPatch, prefabs, matchPrefab, preparePrefab } from './prefabs.js';
import { selectionActions } from './properties.js';
import { editorStudio } from './studio.js';
import { blueprintPanel } from './blueprint-ui.js';
import { STREET,ROOF,viewOf } from './storeys.js';
import { objectLabel, centerOf, transformObjects } from './objects.js';
import { combineContours, contours, withContours } from './regions.js';
import { convertMetersForDisplay, readStoredDistanceUnit } from '../measurement/units.js';

const recentKey = 'rpgmap:editor:saved-v1';
const shapes = { rectangle:'矩形', square:'正方形', circle:'圆形', ellipse:'椭圆', sector:'扇形', polygon:'多边形', freehand:'手绘闭合' };
const lines = { line:'直线', polyline:'折线', pen:'手绘开线' };
const instructions = {
  select:'拖动移动，Ctrl 多选，Shift 拖动画布。Alt 暂停吸附。',
  background:'底图默认锁定。解锁后可标定、平移与旋转，锁定后仍可在图上描画。',
  spawn:'单击设置出生点。选择后可以移动和调整半径。',
  building:'先选楼板，再生成楼层或复制建筑。可以预览后整批应用。',
  blueprint:'框选区域保存蓝图，或从蓝图库放置。预览后整批确认。',
  stair:'从楼梯入口拖向上层出口。两端应留出平台。',
  light:'点击放置光源。选中灯具可将它绑定到同层物件。',
  circle:'从圆心拖至圆周，确定半径。',
  sector:'从圆心拖向扇形中线，确定方向和半径。',
  square:'从角点拖至对角，长边决定正方形边长。',
  pen:'按住绘制开放线，松开收笔。可调整简化距离。',
  path:'沿路径拖动画笔，笔宽决定覆盖区域。松开生成一整块地形。',
  window: '点击墙面放窗，按门窗定位选项吸附。按住 Alt 精调。',
  door: '点击墙面放门，按门窗定位选项吸附。按住 Alt 精调。',
  polygon: '逐点单击，点击起点或按 Enter 闭合。Backspace 回退上一点。',
  polyline: '沿墙逐点单击，按 Enter 收笔。Backspace 回退上一点。',
  freehand: '按住鼠标勾画轮廓，松开自动闭合。',
  line: '拖动或依次单击墙的两个端点。按住 Alt 暂停吸附。',
  rectangle: '拖动或依次单击两个对角，确定矩形范围。',
  ellipse: '拖动或依次单击两个对角，确定椭圆范围。',
};

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = name.replace(/[\\/:*?"<>|]/g, '_');
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function openMapEditor({ container, fetchImpl, element: el, button, field, onClose }) {
  const defaultsFor = item => {
    const floorId=studio.floor;
    if (floorId===ROOF && item.terrain!=='roof') throw new Error('屋顶层仅可编辑屋顶。');
    const buildingId=blueprints.lot;
    return {...(floorId===STREET || floorId===ROOF ? {} : {floorId}),
      ...(buildingId && item.kind!=='spawn' ? {buildingId} : {})};
  };
  const fresh=()=>({...newProject(),softEdges:true});
  let history = editHistory(fresh(),defaultsFor), tool = 'select', selected = null, ids = new Set(), exporting = false;
  let stage = 'edit', damageAt, damageRadius = 1.5, sketch, target, operation = 'subtract';
  let timer, loading = false, lastPoint = null, kit, automatic, draft;
  const images = imageStore(fetchImpl);
  const brushes = { ground: 'rectangle', wall: 'line', outline:'polygon',stair:'line' };
  const action = (label, run, symbol, options = {}) => button(label, run, { local: true, ...(symbol ? { symbol: () => symbol } : {}), ...options });
  const iconButton = (title, symbol, run) => action('', run, symbol, { title });
  const group = (className, children = []) => el('div', { className }, children);
  const option = (value, text) => el('option', { value, text });
  const selectBox = (label, items, value, update) => {
    const control = el('select', { 'aria-label': label, onchange: e => { if (update(e.target.value) === false) control.value = value; } },
      Object.entries(items).map(([key, value]) => option(key, value.label || value)));
    control.value = value;
    return control;
  };
  const number = (label, value, min, max, step, update) => {
    const control = el('input', { 'aria-label': label, type: 'number', value, min, max, step });
    control.addEventListener('change', () => {
      if (!control.value || !control.checkValidity()) {
        status(label + '超出有效范围，请输入 ' + min + ' 至 ' + max + '。', true);
        control.value = control.defaultValue;
      } else if (update(Number(control.value)) !== false) control.defaultValue = control.value;
      else control.value = control.defaultValue;
    });
    return control;
  };
  const message = el('p', { className: 'map-editor-status', role: 'status', 'aria-live': 'polite' });
  function status(text, error = false) {
    message.textContent = text;
    message.dataset.error = String(error);
  }
  const fields = (...items) => group('map-fields',items);
  const pair = (...items) => group('map-pair',items);
  const note = text => el('p',{className:'map-note',text});
  const check = (text,value,update) => {
    const input = el('input',{type:'checkbox','aria-label':text,onchange:() => {
      if (update(input.checked) === false) input.checked = !input.checked;
    }});
    input.checked = !!value;
    return el('label',{className:'map-grid-toggle'},[input,el('span',{text})]);
  };
  const project = () => history.project;
  const prompt = () => status(stage !== 'edit' ? '仅作外观预览，点击画布移动破坏中心。按 Esc 回到编辑。'
    : tool==='stamp' ? '单击画布放置，Esc 结束。' : sketch ? '轮廓已保留。可沿边造墙，也可更换地形重复填充。'
    : instructions[tool] || instructions[brushes[tool]]);
  const ui = {
    download,checkout,exitCheckout,clear:()=>canvas.clear(),
    el,field,fields,group,option,pair,note,check,action,number,selectBox,project,read,edit,status,refresh,images,choose,selectTool,
    changeSkin:item=>openPrefabs(ui,themes,null,item),
    add(h,...items) {
      const preset=kit || automatic;
      if (!preset) return h.add(...items);
      h.apply(prefabPatch(h.project,preset,items.map(o=>({...defaultsFor(o),...o}))));
    },
    dialog:() => dialog, addFile,install,trim:() => {
      const keep=history.imageIds();
      for(const a of draft?.history.project.images || []) keep.add(a.id);
      for(const a of studio.preview?.project?.images || []) keep.add(a.id);
      if(kit) keep.add(kit.preview);
      for(const a of (kit || automatic)?.images||[]) keep.add(a.id);
      images.prune(keep);
    }, layer:() => background.state().layer,
    busy:() => hasDraft() || background.state().calibrating || loading || exporting,
    deselect:(id=null) => {canvas.clear();background.reset();sketch=target=null;setSelection(id);},
    slab:() => {terrain.value='slab';choose('ground');},
    top:() => {sidebar.scrollTop=0;},focus:p => canvas.focus(p),camera:arg => canvas.camera(arg),
    fit:() => canvas.zoom(0), redraw:() => canvas.render(),
    sketch(data) {
      if (data.thickness) thickness.value = String(data.thickness);
      if (tool === 'background') look.value = 'trace';
      choose('outline',null,data);
    },
    combine(item) {
      choose('outline',item.id);
      target = item.id;
      refresh();
      status('绘制第二个闭合轮廓，然后选择相加、扣除或交集。');
    },
  };
  const studio = ui.studio = editorStudio(ui,fetchImpl);
  const blueprints=blueprintPanel(ui,fetchImpl);
  const background = backgroundPanel(ui), materials = materialControls(ui);
  const {properties:objectProperties,transform} = selectionActions(ui,materials);
  function read() {
    const state=studio.state(),p = state.project, bp=tool==='blueprint' && !state.trial && stage==='edit' ? blueprints : null;
    const shape=bp ? bp.shape : brushes[tool];
    return {
      bp,lot:blueprints.lot,
      ...state, selected, ids, tool, shape, stamp:kit?.recipe.stamp, stampArt:kit?.art.texture, stage:state.stage || stage, images, ...background.state(),
      sketch:tool === 'outline' ? sketch : null, damageAt:damageAt || sizeOf(p.grid).map(x => x/2), damageRadius,
      gridVisible:grid.checked, step:p.grid.meters/(Number(division.value) || Infinity),
      pixel:division.value === 'pixel', magnet:magnetInput.checked, terrain:terrain.value,
      material:material.value, thickness:Number(thickness.value), height:customHeight ? Number(height.value) : undefined,
      angle:Number(angle.value), tolerance:Number(smooth.value), width:Number(pathWidth.value),
      openingWidth:Number(tool === 'window' ? windowWidth.value : doorWidth.value), align:alignment.value,
    };
  }
  const label = el('span', { className: 'map-current' });
  const coordinates = el('span', { className: 'map-coordinate' });
  const scale = el('span', { className: 'map-scale' });
  const zoomText = el('span');
  const undo = iconButton('撤销 (Ctrl+Z)', Undo2, () => travel('undo'));
  const redo = iconButton('重做 (Ctrl+Y)', Redo2, () => travel('redo'));
  const remove = iconButton('删除所选对象 (Delete)', Trash2, removeSelected);
  const back = action('退一点', () => canvas.back());
  const finish = action('完成轮廓', () => canvas.finish(), Check, { primary: true });
  const shapeActions = group('map-segment', [back, finish]);
  shapeActions.hidden = true;
  const canvas = editorCanvas({ read, edit, status, rail:studio.rail,add:ui.add,onLot:blueprints.local,
    onTrial:studio.attempt,onLight:point => studio.place('light',point,kit?.recipe.item),
    onStamp:at=>edit(h=>{ui.add(h,{kind:'ground',at});return h.project.objects.at(-1).id;}),
    onMark:background.onMark, onPlane:background.onPlane,
    onDamage(p) { damageAt = p; canvas.render(); },
    onDraft:reviseDraft,
    onStroke(stroke) {
      if (tool==='blueprint') return blueprints.stroke(stroke.points);
      if (tool==='stair') return studio.place('stair',stroke.points,kit?.recipe.item);
      if (tool !== 'outline') return applyStroke(stroke,tool);
      sketch = {...stroke, pending:true};
      refresh(); prompt(); return true;
    },
    select(id,toggle) {
      if (!toggle) setSelection(id);
      else {
        const next = new Set(ids);
        if (next.has(id)) next.delete(id); else next.add(id);
        setSelection(next);
      }
      refresh(); prompt();
    },
    onZoom(z) { zoomText.textContent = Math.round(z * 100) + '%'; },
    onPosition(p) { lastPoint = p; showPosition(); },
    onPath(n) {
      shapeActions.hidden = !n;
      const shape=tool==='blueprint' ? blueprints.shape : brushes[tool];
      finish.disabled = n < (openBrush(shape) || ['square','circle','sector','rectangle','ellipse'].includes(shape) ? 2 : 3);
    },
  });

  function setSelection(result) {
    ids = result instanceof Set ? result : new Set(result ? [result] : []);
    selected = [...ids].at(-1) || null;
  }
  function reviseDraft(points,closed = sketch.closed) {
    try {
      checkStroke(points,project().grid,closed);
      const past = [...sketch.past || [],{points:sketch.points,closed:sketch.closed}].slice(-40);
      sketch = {...sketch,points,closed,past,pending:true};
      refresh(); prompt(); return true;
    } catch (error) { canvas.render(); status(error.message,true); return false; }
  }
  function backDraft() {
    const last = sketch.past.pop();
    sketch = {...sketch,...last};
    refresh(); prompt();
  }
  function edit(change) {
    try {
      if (studio.trial || studio.state().blocked) throw new Error('正在试跑、预览或锁层，请先返回可编辑层。');
      const before = project();
      const local=blueprints.lot;
      const target=local?editHistory(before,defaultsFor):history;
      const result = change(target);
      if(local && target.project!==before) {
        const all=new Map(target.project.objects.map(o=>[o.id,o]));
        const old=new Map(before.objects.map(o=>[o.id,o]));
        const outside=id=>id && all.get(id)?.buildingId!==local;
        if(before.objects.some(o=>o.buildingId!==local && all.get(o.id)!==o)
          || target.project.objects.some(o=>o.buildingId===local && old.get(o.id)!==o
            && (outside(o.wallId) || outside(o.fixtureId)))) throw Error('请退出单改后再编辑其他楼栋或跨栋绑定。');
        history.apply({...target.project,objects:target.project.objects.map(o=>old.has(o.id)?o:{...o,buildingId:local})});
      }
      if (typeof result === 'string' || result instanceof Set) setSelection(result);
      if (before !== project()) {
        const item=project().objects.find(o => o.id===selected);
        if (item && viewOf(item)===ROOF) studio.showRoof();
        ui.trim();
        scheduleRecovery();
      }
      refresh();
      prompt();
      return true;
    } catch (error) {
      status(error.message,true);
      return false;
    }
  }
  function applyStroke(stroke,kind) {
    const { material, thickness, height, terrain, shape, width, layer } = read();
    const ok = edit(h => {
      checkStroke(stroke.points,project().grid,stroke.closed,shape === 'path');
      const contoursOfStroke = stroke.source ? contours({ ...stroke.source,points:stroke.points }) : [[stroke.points]];
      const finish = layer && look.value !== 'paint' ? {look:look.value,backdrop:layer.id} : {};
      if (kind === 'wall') {
        const items = contoursOfStroke.flat().flatMap(points => wallSegments(points,material,thickness,stroke.closed));
        ui.add(h,...items.map(w => ({ ...w,...(height ? {height} : {}),...finish })));
        return items.at(-1).id;
      }
      if (kind === 'combine') {
        const area = project().objects.find(o => o.id === target);
        if (!area || area.locked) throw new Error('原地块不存在或已锁定。');
        h.replace(combineContours(area,operation,stroke.points));
        return area.id;
      }
      if (!stroke.closed && shape !== 'path') throw new Error('请先闭合轮廓。');
      const item = { id:newId('ground'),kind:'ground',terrain,...(['trigger','field','ruinZone'].includes(terrain) ? {} : finish) };
      ui.add(h,shape === 'path' && kind === 'ground' && tool === 'ground'
        ? {...item,...paintPath(stroke.points,width)} : withContours(item,contoursOfStroke));
      return item.id;
    });
    if (ok && tool === 'outline') {
      sketch.pending = false;
      sketch.past = [];
      if (kind === 'combine') choose('select',target);
      else { refresh(); status(kind === 'wall' ? '已沿边造墙，仍可使用同一轮廓填充。' : '已填充独立地块，仍可沿边造墙。'); }
    }
    return ok;
  }
  function travel(method) {
    if (studio.preview || studio.trial || studio.state().blocked) return;
    if (method === 'undo' && sketch?.past?.length) return backDraft();
    canvas.clear(); background.reset(); sketch = null; target = null;
    history[method](); scheduleRecovery();
    refresh(); prompt();
  }
  function removeSelected() {
    if (!selected || stage !== 'edit') return;
    const linked = project().objects.filter(o => ids.has(o.wallId) && !ids.has(o.id)).length;
    if (linked && !confirm('所选墙上有 '+linked+' 扇门窗，将一并移除。继续删除？')) return;
    canvas.clear();
    edit(h => { h.apply(transformObjects(h.project,ids,'delete')); return ''; });
  }
  const toolButtons = new Map();
  function choose(key,id = null,outline = null,prepared) {
    if (studio.trial) return;
    if (studio.preview) studio.cancelPlan();
    studio.change();
    canvas.clear(); background.reset(); stage = 'edit';
    kit=prepared;
    automatic=null;
    ui.trim();
    tool = key; sketch = outline; target = null;
    setSelection(id);
    refresh(); prompt(); canvas.node.focus({preventScroll:true});
    sidebar.scrollTop = 0;
  }
  // Fetch only the requested tool's states. Keep ordinary brush settings
  // adjustable, and ignore a late reply if the user changes tools or maps.
  async function selectTool(key) {
    if(key==='blueprint') return blueprints.enter(sketch?.closed && sketch.points,ids);
    choose(key);
    if (tool!==key || !['light','stair','door','window'].includes(key)) return;
    const p=project(), role=key==='light' ? studio.lamp.preset : key;
    try {
      const rows=await images.library(), match=matchPrefab(prefabs(rows),p.theme,role);
      if(!match) return;
      const ready=await preparePrefab(rows,images,match);
      if(dialog.open && project()===p && tool===key && !kit && (key!=='light' || role===studio.lamp.preset)) automatic=ready;
    } catch(e) { if(dialog.open && tool===key) status(e.message,true); }
    finally { ui.trim(); }
  }
  function pickKit(){
    openPrefabs(ui,themes,ready=>{
      const {item,stamp}=ready.recipe;
      look.value='paint';
      if (item.terrain) terrain.value=item.terrain;
      if (item.material) {
        material.value=item.material;
        thickness.value=item.thickness;
        customHeight=false;
      }
      // Legacy single-cell openings adapt to the grid. Wide gates have a
      // measured clear span, shared with the offline recipe.
      if(isOpening(item.kind)) (item.kind==='door'?doorWidth:windowWidth).value=
        item.width>1.5 ? item.width : project().grid.meters;
      choose(stamp?'stamp':item.kind,null,null,ready);
    });
  }
  for (const [key,name,symbol] of [
    ['select','选择',MousePointer2], ['outline','轮廓',PenTool], ['ground','地块',PaintBucket],
    ['wall','墙',BrickWall], ['door','门',DoorOpen], ['window','窗',PanelsTopLeft],
    ['spawn','出生点',MapPin], ['background','底图',ImagePlus],
    ['stair','楼梯',Footprints], ['light','灯光',Lightbulb], ['building','建筑',Building2],
    ['blueprint','蓝图'],
  ]) {
    const btn = action(name,() => selectTool(key),symbol);
    btn.dataset.mapTool = key;
    toolButtons.set(key,btn);
  }
  const name = el('input', { type: 'text', maxlength: 64, 'aria-label': '地图名称', autocomplete: 'off' });
  const version = el('input', { type: 'text', maxlength: 17, 'aria-label': '地图版本', autocomplete: 'off' });
  for (const [key, control] of [['name', name], ['version', version]]) {
    control.addEventListener('change', () => {
      if (!edit(h => h.apply({ [key]: control.value.trim() }))) control.value = history.project[key];
    });
  }
  const changeGrid = key => value => {
    canvas.clear();
    const old = project().grid.meters;
    const ok = edit(h => h.apply({ grid: { ...h.project.grid, [key]: value } }));
    if (ok && key === 'meters') for (const input of [windowWidth,doorWidth]) {
      if (Number(input.value) === old) input.defaultValue = input.value = String(value);
    }
    if (ok) canvas.zoom(0);
    return ok;
  };
  const cols = number('列数', 24, 4, 256, 1, changeGrid('cols'));
  const rows = number('行数', 16, 4, 256, 1, changeGrid('rows'));
  const meters = number('每格米数', 1.5, 0.5, 5, 0.001, changeGrid('meters'));
  const dimensions=['宽','高'].map((label,i)=>number('地图'+label+'（米）',i?24:36,1,10000,.001,value=>{
    const extent=sizeOf(project().grid);
    extent[i]=value;
    return changeGrid('extentMeters')(extent);
  }));
  const legacySize=action('按行列计算宽高',()=>changeGrid('extentMeters')(undefined));
  const unit = selectBox('标尺单位',{m:'米',ft:'英尺'},readStoredDistanceUnit() || 'm',() => showRuler());
  const display = (n,digits=3) => Number(convertMetersForDisplay(n,unit.value).toFixed(digits));
  function showPosition() {
    if (!lastPoint) { coordinates.textContent = ''; return; }
    const [x,y] = lastPoint.map(n => display(n,division.value === 'pixel' ? 6 : 3));
    coordinates.textContent = 'X '+x+'   Y '+y+' '+unit.value;
  }
  function showRuler() {
    const { grid } = project();
    scale.textContent = sizeOf(grid).map(n => display(n)).join(' × ')+' '+unit.value+'  ·  每格 '+display(grid.meters)+' '+unit.value;
    showPosition();
  }
  const division = selectBox('吸附',{1:'整格',2:'半格',4:'四分之一格',8:'八分之一格',pixel:'原图像素',off:'自由'},'1',v => {
    if (v === 'pixel' && !background.state().layer) { division.value='off'; status('请先导入底图。当前为自由描画。'); }
    canvas.render();
  });
  const grid = el('input',{type:'checkbox',checked:'',onchange:() => canvas.render()});
  const gridToggle = el('label',{className:'map-grid-toggle'},[grid,el('span',{text:'网格'})]);
  const magnet = check('吸附邻近墙端和墙边',false,() => canvas.render());
  const magnetInput = magnet.querySelector('input');
  const shape = selectBox('轮廓',{},'',next => {
    canvas.clear(); sketch = null; brushes[tool] = next; refresh(); prompt();
  });
  const terrain = selectBox('地形',terrainTypes,'grass',() => {
    if (terrain.value === 'trigger' && !sketch) {
      canvas.clear(); brushes[tool] = 'rectangle'; refresh();
    }
    prompt();
  });
  const material = selectBox('墙体材质',wallTypes,'stone',prompt);
  const look = selectBox('绘制外观',{paint:'叠加新素材',trace:'只赋属性',slice:'使用原画切片'},'paint',prompt);
  const angle = number('扇形角度',60,1,359,1,() => canvas.render());
  const smooth = number('简化距离',.08,.001,5,'any',tolerance => sketch?.raw
    ? reviseDraft(brushPoints(brushes[tool],sketch.raw,project().grid,{tolerance})) : canvas.render());
  const pathWidth = number('笔宽',1,.05,10,'any',() => canvas.render());
  let customHeight=false;
  const height = number('墙高（米）',3,.1,250,'any',() => {customHeight=true;prompt();});
  const thickness = number('墙厚（米）', 0.3, 0.05, 3, 0.01, prompt);
  const windowWidth = number('窗宽（米）', 1.5, 0.3, 10, 0.01, prompt);
  const doorWidth = number('门宽（米）', 1.5, 0.3, 10, 0.01, prompt);
  const alignment = selectBox('门窗定位',{auto:'新墙对格心，描图按原位',grid:'沿墙对齐格心',exact:'沿墙按原位'},'auto',prompt);
  const brushTitle = el('h3'), controls = fields(), layerCount = el('h3');
  const objectList = el('select',{'aria-label':'选择地图对象',onchange:e => choose('select',e.target.value || null)});
  const properties = fields(), defaults = fields();
  const settings = el('details',{className:'map-settings',open:''},[
    el('summary',{text:'地图设置'}),
    fields(field('地图名称',name),field('版本',version),
      pair(field('宽（米）',dimensions[0]),field('高（米）',dimensions[1])),legacySize,
      group('map-dimensions',[field('列',cols),field('行',rows),field('米 / 格',meters)]),field('标尺单位',unit),magnet),
  ]);
  const previewMode = selectBox('外观预览',{edit:'编辑',original:'原貌',ruin:'局部破坏',crater:'深坑',repair:'修复后'},'edit',value => {
    if (canvas.hasDraft()) { status('请先收笔或取消当前笔迹。',true); return false; }
    const item = project().objects.find(o => o.id === selected);
    if (stage === 'edit') damageAt = item && !isOpening(item.kind) ? centerOf(item) : null;
    stage = value;
    refresh(); prompt();
  });
  const previewRadius = field('预览半径（米）',number('预览半径',1.5,.1,100,'any',v => { damageRadius = v; canvas.render(); }));
  const brushSection = el('section',{},[brushTitle,controls]);
  const objectSection = el('section',{},[layerCount,objectList,properties]);
  const inventory = el('details',{className:'map-settings'},[el('summary',{text:'默认材质与图片'}),defaults]);
  const sidebar = el('aside',{className:'map-editor-side'},[
    brushSection,objectSection,settings,inventory,
  ]);
  function renderBrush() {
    const key = brushes[tool], p = project();
    brushTitle.textContent = {select:'选择与移动',outline:'绘制轮廓',ground:'填充地块',wall:'沿边造墙',
      door:'贴墙放门',window:'贴墙放窗',spawn:'放置出生点',background:'底图与标定',
      stair:'绘制楼梯',light:'布置光源',building:studio.preview ? '核对更改' : '建筑与楼层'}[tool];
    if(tool==='blueprint') {
      brushTitle.textContent=studio.preview ? '核对蓝图' : '建筑与街区蓝图';
      controls.replaceChildren(...blueprints.panel());
      return;
    }
    if (kit) brushTitle.textContent=kit.recipe.name;
    if (tool==='stamp' || kit && (tool==='light'||tool==='stair')) {
      controls.replaceChildren(note(kit.recipe.info),note(instructions[tool]||'单击画布连续放置。选中后可旋转和调整。'));
      return;
    }
    if (tool==='building') { controls.replaceChildren(...studio.building()); return; }
    if (tool==='stair' || tool==='light') { controls.replaceChildren(...studio.toolFields(tool)); return; }
    if (tool === 'background') { background.render(); controls.replaceChildren(background.node); return; }
    if (tool === 'select' || tool === 'spawn') {
      controls.replaceChildren(note(tool === 'select' ? '选中后拖动。Ctrl 多选，Shift 拖动画布。' : '点击画布设置位置，出生范围仅在编辑时显示。'));
      return;
    }
    if (isOpening(tool)) {
      const win = tool === 'window';
      controls.replaceChildren(field(win ? '窗宽（米）' : '门宽（米）',win ? windowWidth : doorWidth),
        field('门窗定位',alignment),
        note(win ? '窗板默认关闭。打开可透视，窗台仍需翻越。' : '贴墙放置。描图按原画定位，对齐不会移动网格。'));
      return;
    }
    const choices = tool === 'ground' ? {...shapes,path:'路径画笔'} : {...lines,...shapes};
    shape.replaceChildren(...Object.entries(choices).map(([k,v]) => option(k,v)));
    shape.value = key;
    controls.replaceChildren();
    if (!sketch) {
      controls.append(field('轮廓',shape));
      if (key === 'sector') controls.append(field('扇形角度（°）',angle));
      if (handBrush(key)) controls.append(field('简化距离（米）',smooth));
      if (key === 'path') controls.append(field('笔宽（米）',pathWidth));
    } else {
      controls.append(note(sketch.points.length+' 个顶点 · '+(sketch.closed ? '闭合轮廓' : '开放线')));
      if (sketch.raw) controls.append(field('按原笔迹简化（米）',smooth));
      controls.append(note('拖动点或边，双击边插点，右键删点。'),
        pair(action('撤回改点',backDraft,null,{disabled:!sketch.past?.length}),
          action('重画',() => { sketch=null; canvas.clear(); refresh(); prompt(); })));
      if (!sketch.closed) controls.append(action('闭合轮廓',() => {
        reviseDraft(sketch.points,true);
      },null,{disabled:sketch.points.length < 3}));
    }
    if (target) {
      controls.append(field('组合方式',selectBox('组合方式',{add:'相加',subtract:'扣除',intersect:'取交集'},operation,v => { operation=v; })),
        action('应用选区',() => applyStroke(sketch,'combine'),Check,{primary:true,disabled:!sketch?.closed}));
    } else {
      if (!kit && p.backgrounds?.length) controls.append(field('绘制外观',look));
      if (tool !== 'wall') {
        controls.append(kit ? note(kit.recipe.info) : field('地形',terrain));
        if (sketch) controls.append(action('填充内部',() => applyStroke(sketch,'ground'),PaintBucket,{primary:true,disabled:!sketch.closed}));
      }
      if (tool !== 'ground') {
        if (!customHeight) height.value=studio.height;
        controls.append(kit ? note(kit.recipe.info) : field('材质',material),pair(field('墙厚（米）',thickness),field('墙高（米）',height)),
          action('墙高跟随本层',() => {customHeight=false;refresh();}));
        if (sketch) controls.append(action('沿边造墙',() => applyStroke(sketch,'wall'),BrickWall));
      }
    }
    if (sketch) controls.append(action('结束轮廓',() => choose('select',selected)));
    else if (tool === 'outline') controls.append(note(target ? '画出需要增加、扣除或保留的区域。' : '画好后选择用途。同一轮廓可以反复填充和围墙。'));
    else if (terrain.value === 'trigger' && tool === 'ground') controls.append(note('画一个正矩形，文字会随地图公开。'));
  }
  function refresh() {
    const p = studio.update();
    const trial=!!studio.trial, reviewing=!!studio.preview;
    toolbar.hidden=trial || reviewing;
    header.querySelector('.map-file-actions').hidden=trial || reviewing || !!draft;
    draftActions.hidden=!draft || trial || reviewing;
    inventory.hidden=trial || reviewing || !!blueprints.lot;
    floorLock.replaceChildren(...trial || reviewing ? [] : [...blueprints.scope(),...studio.lock()]);
    gridSettings.replaceChildren(...studio.gridFields());
    const available=blueprints.lot ? p.objects.filter(o=>o.buildingId===blueprints.lot) : p.objects;
    const present = new Set(available.map(o => o.id));
    setSelection(new Set([...ids].filter(id => present.has(id))));
    const item = p.objects.find(o => o.id === selected);
    if (target && !present.has(target)) target = null;
    if (!p.backgrounds?.length && division.value === 'pixel') division.value = 'off';
    name.value = p.name; version.value = p.version;
    const [width,height]=sizeOf(p.grid);
    cols.disabled=rows.disabled=!!p.grid.extentMeters || !!p.sourceDigest;
    meters.disabled=dimensions[0].disabled=dimensions[1].disabled=!!p.sourceDigest;
    legacySize.hidden=!p.grid.extentMeters;
    for (const [input, value] of [[dimensions[0],width],[dimensions[1],height],[cols,p.grid.cols],[rows,p.grid.rows],[meters,p.grid.meters]]) {
      input.defaultValue = input.value = String(value);
    }
    label.textContent = (draft ? '蓝图局部 · ' : '')+p.name+(history.dirty ? ' · 未保存' : '');
    showRuler();
    undo.disabled = !history.canUndo && !sketch?.past?.length; redo.disabled = !history.canRedo;
    remove.disabled = !item || item.locked || stage !== 'edit';
    for (const [key,node] of toolButtons) node.setAttribute('aria-pressed',String(tool === key && stage === 'edit'));
    toolButtons.get('blueprint').hidden=!!draft;
    for(const key of ['spawn','building','background']) toolButtons.get(key).hidden=!!blueprints.lot;
    layerCount.textContent = '对象 · '+available.length+(ids.size > 1 ? '　已选 '+ids.size : '');
    objectList.replaceChildren(option('','未选择'),...available.map((o,i) => option(o.id,(i+1)+'　'+objectLabel(o))));
    objectList.value = selected || '';
    previewMode.value = stage;
    previewRadius.hidden = stage !== 'crater' && stage !== 'ruin';
    objectSection.hidden = ['background','building','blueprint'].includes(tool) || stage !== 'edit' || trial;
    settings.hidden = stage !== 'edit' || trial || reviewing || !!draft || !!blueprints.lot;
    if (trial) {
      brushTitle.textContent = '临时试跑';
      controls.replaceChildren(...studio.trialPanel());
    }
    else if (stage === 'edit') {
      renderBrush();
      if (kit) {
        const thumb=el('img',{alt:'',src:images.url(kit.preview)});
        controls.prepend(group('map-material',[thumb,action('更换预制件',pickKit),action('结束',()=>choose('select',selected))]));
      }
    }
    else {
      brushTitle.textContent = '外观预览';
      controls.replaceChildren(note('不写入破坏记录。点击画布移动破坏范围，按 Esc 返回编辑。'),previewRadius,
        action('返回编辑',() => { stage='edit'; refresh(); prompt(); }));
    }
    properties.replaceChildren(...item && !objectSection.hidden && !sketch ? objectProperties(item) : []);
    defaults.replaceChildren(...materials.defaults());
    canvas.render();
  }
  function install(asset,apply) {
    const items = [...project().images || []];
    if (!items.some(a => a.id === asset.id)) items.push(asset);
    return edit(h => h.apply(apply(asset,items,h.project)));
  }
  function addFile(apply,message = '素材已添加到工程。') {
    const input = el('input',{type:'file',accept:'image/png,image/jpeg,image/webp,image/svg+xml,.svg'});
    input.onchange = async () => {
      const file = input.files?.[0], p = project();
      if (!file || loading) return;
      loading = true;
      status('正在本机校验并解码图片…');
      try {
        const asset = await images.read(file);
        if (!dialog.open) return;
        if (project() !== p) throw new Error('工程已变化，请重新选择图片。');
        if (install(asset,apply)) status(message);
      } catch (error) { status('导入失败。'+error.message,true); }
      finally { loading = false; ui.trim(); }
    };
    input.click();
  }
  const hasDraft = () => canvas.hasDraft() || sketch?.pending;
  function discardOK() {
    return (!history.dirty && !hasDraft()) || confirm('离开后会丢弃未保存的修改和正在绘制的轮廓。继续吗？');
  }
  function scheduleRecovery() {
    if(draft) return;
    clearTimeout(timer);
    if (!history.dirty) return;
    const current = project();
    timer = setTimeout(async () => {
      try { await projectSlot('recovery',current); }
      catch { if (current === project()) status('自动恢复副本写入失败，请手动保存工程。',true); }
    },1300);
  }
  async function replaceProject(content,recovery = false) {
    if (loading) return status('正在处理图片，请稍后再试。',true);
    loading = true;
    const previous = project();
    try {
      const next = editHistory(content,defaultsFor);
      if (!discardOK()) return;
      if (content.images?.length) status('正在核对图片指纹与尺寸…');
      await images.restore(content);
      if (!dialog.open) return;
      if (previous !== project()) throw new Error('等待期间工程已更改，请重新打开。');
      clearTimeout(timer);
      history = next;
      blueprints.reset();
      studio.reset();
      if (recovery) history.markRecovered();
      background.clear(); look.value = 'paint'; division.value = '1'; alignment.value = 'auto'; damageAt = null; lastPoint = null;
      windowWidth.defaultValue = windowWidth.value = String(content.grid.meters);
      doorWidth.defaultValue = doorWidth.value = String(content.grid.meters);
      choose('select'); canvas.zoom(0);
      if (content.sourceDigest) status('旧图工程 · 可平移装饰、换图和设置门窗灯初态。改动后请提高版本号，保存工程并导出游玩包。');
      else if (recovery) status('已恢复本机草稿。请核对后保存工程。');
    } catch (error) { status('打开失败。'+error.message,true); }
    finally { loading = false; ui.trim(); }
  }
  function openFile() {
    const input = el('input',{type:'file',accept:'.json,application/json'});
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        if (file.size > PROJECT_BYTES) throw new Error('工程不能超过 32 MiB。');
        const data = JSON.parse(await file.text());
        if (dialog.open) await replaceProject(data);
      } catch (error) { status('打开失败。'+error.message,true); }
    };
    input.click();
  }
  async function openLast(slot) {
    try {
      let saved = await projectSlot(slot).catch(() => null);
      if (!saved && slot === 'saved') saved = JSON.parse(localStorage.getItem(recentKey) || 'null');
      if (!saved) throw new Error('此浏览器还没有对应副本，请打开本地工程文件。');
      await replaceProject(saved,slot === 'recovery');
    } catch (error) { status(error.message,true); }
  }
  function checkout(p,publish) {
    const next=editHistory(p,defaultsFor);
    draft={history,camera:ui.camera(),floor:studio.floor,publish};
    history=next;
    studio.reset();
    choose('select'); ui.fit();
  }
  function exitCheckout() {
    history=draft.history;
    studio.reset(); studio.showFloor(draft.floor); ui.camera(draft.camera);
    draft=null;
    choose('blueprint');
  }
  async function save(sync=false) {
    if (hasDraft()) return status('请先完成当前轮廓或按 Esc 取消。',true);
    const current = project();
    if(draft) return draft.publish(current,sync);
    try {
      const file = new Blob([JSON.stringify(current)],{type:'application/json'});
      if (file.size > PROJECT_BYTES) throw new Error('工程不能超过 32 MiB。');
      download(file,current.name+'.rpgmap-project.json');
      try {
        await projectSlot('saved',current);
        if (!dialog.open || current !== project()) return;
        history.markSaved();
        clearTimeout(timer);
        refresh();
        status('已保留最近保存的工程，并请求下载工程文件。');
      } catch { status('浏览器无法保留副本，请确认工程文件已经下载。',true); }
    } catch (error) { status(error.message,true); }
  }
  async function exportMap() {
    if (exporting) return;
    if (hasDraft()) return status('请先完成当前轮廓或按 Esc 取消。', true);
    const project = history.project;
    exporting = true;
    exportButton.disabled = true;
    status('正在校验地形、装配地图和复读归档…');
    try {
      const response = await fetchImpl('/api/manage/maps/export-project', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(project) });
      if (!response.ok) throw new Error((await response.json()).message || '请检查管理权限和工程大小。');
      const archive = await response.blob();
      if (!dialog.open || project !== history.project) return status('工程已变化，请重新导出。', true);
      download(archive, project.name + '-' + project.version + '.rpgmap');
      status(response.headers?.get?.('X-Map-Art')==='original'
        ? '已导出。结构或规则有变化，使用包内原图，请复核外观。'
        : '已请求下载游玩包。请在地图库导入，同图内容更新时需提高版本号。');
    } catch (error) { status('导出失败。' + error.message, true); }
    finally { exporting = false; exportButton.disabled = false; }
  }
  function close() {
    if (studio.trial) return studio.stop();
    if (studio.preview) return studio.cancelPlan();
    if(draft) { if(discardOK()) exitCheckout(); return; }
    if (discardOK()) dialog.close();
  }
  const exportButton = action('导出游玩包', exportMap, Download, { primary: true });
  const draftActions=group('map-segment',[action('取消编辑',close),action('保存蓝图新版',()=>save()),
    action('保存并更新关联建筑',()=>save(true),Check,{primary:true})]);
  const header = el('header', { className: 'map-editor-head' }, [
    el('h2', { text: '地图编辑', id: 'map-editor-title' }), label,
    group('map-segment map-file-actions', [
      action('新建', () => replaceProject(fresh()), Plus), action('打开工程', openFile, FolderOpen),
      action('最近保存', () => openLast('saved')), action('保存工程', save, Save), exportButton,
    ]), draftActions,iconButton('关闭地图编辑', X, close),
  ]);
  const toolbar = group('map-editor-tools', [
    group('map-segment', [action('预制库',pickKit,FolderOpen),...toolButtons.values()]), shapeActions,
    action('试跑',() => studio.run(),Play),
    group('map-segment', [undo, redo, remove]),
    group('map-segment map-grid-tools', [previewMode, gridToggle, el('label', { className: 'map-grid-toggle' }, ['吸附', division])]),
  ]);
  const zoomControls = group('map-zoom', [
    iconButton('缩小', Minus, () => canvas.zoom(1 / 1.3)), zoomText,
    iconButton('放大', Plus, () => canvas.zoom(1.3)), iconButton('适合画布', Maximize2, () => canvas.zoom(0)),
  ]);
  const floorLock=fields(),gridSettings=fields();
  brushSection.insertBefore(floorLock,controls);
  settings.append(gridSettings,fields(action('恢复自动草稿',() => openLast('recovery'))));
  const workspace = group('map-editor-workspace', [
    group('map-editor-stage', [canvas.node,studio.rail]), sidebar,
  ]);
  const resize = new ResizeObserver(canvas.render);
  resize.observe(workspace.firstElementChild);
  const dialog = el('dialog', { className: 'map-editor', 'aria-labelledby': 'map-editor-title' }, [
    header, toolbar, workspace, el('footer', {}, [zoomControls, message, coordinates, scale]),
  ]);
  function leave(event) {
    if (history.dirty || draft?.history.dirty || hasDraft()) { event.preventDefault(); event.returnValue = true; }
  }
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (studio.trial) return studio.stop();
    if (studio.preview) return studio.cancelPlan();
    if (stage !== 'edit') { stage='edit'; refresh(); prompt(); }
    else if (canvas.clear()) { refresh(); prompt(); }
    else if (tool==='blueprint') choose('select');
    else if (kit || sketch || target || background.state().calibrating) choose('select',selected);
    else close();
  });
  dialog.addEventListener('close', () => {
    resize.disconnect();
    window.removeEventListener('beforeunload', leave);
    clearTimeout(timer); images.close(); dialog.remove(); onClose();
  }, { once: true });
  dialog.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;
    if (studio.trial || studio.preview) { if (modifier && key==='s') event.preventDefault(); return; }
    if (modifier && key === 's') { event.preventDefault(); document.activeElement?.blur(); save(); return; }
    if (tool==='blueprint' && (key==='delete' || modifier && key==='d')) {event.preventDefault();return;}
    if (event.target.closest('input,select,textarea')) return;
    if (modifier && (key === 'z' || key === 'y')) {
      event.preventDefault(); travel(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    } else if (modifier && key === 'd' && selected && !hasDraft() && stage === 'edit') {
      event.preventDefault(); transform('copy');
    } else if (key === 'delete' && !hasDraft()) removeSelected();
    else if (!shapeActions.hidden && key === 'backspace') { event.preventDefault(); canvas.back(); }
    else if (!shapeActions.hidden && key === 'enter' && event.target === canvas.node && !finish.disabled) {
      event.preventDefault(); canvas.finish();
    }
  });
  window.addEventListener('beforeunload', leave);
  container.append(dialog);
  dialog.showModal();
  choose('select');
  return dialog;
}
