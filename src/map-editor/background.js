import { newId, sizeOf, distance, round } from './project.js';
import { frameCorners, fitImage, onMap, calibrateImage, frameOnMap } from './calibration.js';
import { feetToMeters } from '../measurement/units.js';

// Thin rectangular SVG wall artwork can supply one wall's centreline and
// thickness. A courtyard or arbitrary four-sided path remains a closed shape.
export function wallFromRectangle(points) {
  if (points.length !== 4) return;
  const [a,b,c,d] = points;
  const mid = (a,b) => a.map((v,i) => round((v+b[i])/2));
  const w = distance(a,b), h = distance(b,c), thickness = round(Math.min(w,h));
  if (thickness < .05 || thickness > 3 || Math.max(w,h) < thickness*2 ||
    distance(mid(a,c),mid(b,d)) > .00001 || Math.abs(distance(a,c)-distance(b,d)) > .00001) return;
  return { points:w < h ? [mid(a,b),mid(c,d)] : [mid(b,c),mid(d,a)], thickness, closed:false };
}

export function backgroundPanel(ui) {
  const { field,fields,action,selectBox,number,note,pair,check,images,edit,project,status,refresh,redraw } = ui;
  const node = fields();
  const hidden = new Set();
  let active, marks = [], calibrating = false, index = '', length = 1, units = 'meters', axis = 'keep', origin = 'first', contain = true;
  const current = () => {
    const layers = (project().backgrounds || []).filter(b => (b.floorId || 'L4-1')===ui.studio.floor);
    return layers.find(a => a.id === active) || layers.at(-1);
  };
  const candidates = () => images.candidates(current()?.assetId);
  const reset = () => { marks = []; calibrating = false; index = ''; };
  const update = (layer,grid = project().grid) => edit(h => h.apply({
    backgrounds:h.project.backgrounds.map(o => o.id === layer.id ? layer : o),grid,
  }));
  function load() {
    ui.addFile((asset,items,p) => {
      const layer = {id:newId('base'),assetId:asset.id,scope:'outside',locked:true,...fitImage(asset,sizeOf(p.grid))};
      if (ui.studio.floor!=='L4-1') layer.floorId=ui.studio.floor;
      reset(); active = layer.id;
      return { images:items,backgrounds:[...p.backgrounds || [],layer] };
    },'已保留底图四角。解锁后可标定比例或拖动底图。');
  }
  function apply() {
    if (marks.length !== 2) return status('请依次点取两处已知距离的标记。',true);
    const layer = current(), {grid,images} = project();
    try {
      const meters = units === 'grid' ? length*grid.meters : units === 'ft' ? feetToMeters(length) : length;
      const next = calibrateImage(layer,...marks,meters,axis,origin === 'zero' ? [0,0] : marks[0]);
      const result = contain ? frameOnMap(next,images.find(o => o.id === layer.assetId),grid) : {layer:next,grid};
      const shifted = distance([result.layer.x,result.layer.y],[next.x,next.y]) > .00001;
      if (shifted && !confirm('保留四角需要平移这张底图。现有墙、门和网格位置保持不动。继续吗？')) return;
      if (update(result.layer,result.grid)) {
        reset(); refresh(); ui.fit();
        status('已标定，每个原图单位 ' + round(next.unit) + ' 米。确认对齐后请锁定底图。');
      }
    } catch (error) { status(error.message,true); }
  }
  function render() {
    const p = project(), layer = current();
    node.replaceChildren(action('导入底图',load,null,{primary:!layer}));
    if (!layer) {
      node.append(note('支持 PNG、JPEG、WebP、静态 SVG。按原比例放入画布，图片随工程保存。'));
      return;
    }
    active = layer.id;
    const asset = p.images.find(a => a.id === layer.assetId);
    const clipped = frameCorners(layer,asset).some(p => p.some((n,i) => n < -1e-6 || n > sizeOf(project().grid)[i]+1e-6));
    const names = Object.fromEntries(p.backgrounds.filter(b => (b.floorId || 'L4-1')===ui.studio.floor)
      .map((o,i) => [o.id,(i+1)+' · '+p.images.find(a => a.id === o.assetId).label]));
    node.append(field('当前底图',selectBox('当前底图',names,layer.id,id => { reset(); active = id; refresh(); })),
      note(asset.width+' × '+asset.height+'　'+round(layer.unit)+' 米 / '+(asset.type === 'image/svg+xml' ? '图元单位' : '像素')
        +(clipped ? ' · 四角超出画布，导出会裁切。' : ' · 四角完整')),
      pair(action(layer.locked ? '解锁底图' : '锁定底图',() => { reset(); update({...layer,locked:!layer.locked}); }),
        action(hidden.has(active) ? '显示底图' : '隐藏底图',() => {
          if (hidden.has(active)) hidden.delete(active); else hidden.add(active);
          reset(); refresh(); status('仅影响编辑视图，导出时会保留底图。');
        })));
    if (!layer.locked) {
      const patch = key => value => update({...layer,[key]:value});
      if (!calibrating) {
        node.append(pair(action('两点标定',() => {
          hidden.delete(active); calibrating = true; index = ''; refresh();
          status('点击图上的两个已知点，例如网格相距 5 格的两个交点。');
        }),action('适合全图',() => update({...layer,...fitImage(asset,sizeOf(p.grid),layer.angle)}))),
        field('资源分区',selectBox('资源分区',{outside:'室外',inside:'室内'},layer.scope,patch('scope'))),
        pair(...['x','y'].map(k => field('原点 '+k.toUpperCase()+'（米）',number('底图'+k,round(layer[k]),-10000,10000,'any',patch(k))))),
        pair(field('米 / 图元',number('底图比例',layer.unit,.000001,1280,'any',patch('unit'))),
          field('角度（°）',number('底图角度',layer.angle,-360,360,'any',patch('angle')))));
      } else {
        node.append(note('已取 '+marks.length+' / 2 点。'+(marks.length === 2 ? '当前相距 '+round(distance(...marks))+' 米。再点击重新选点。' : '请在画布上取点。')),
          pair(field('实际距离',number('标定距离',length,.001,2000,'any',v => { length=v; })),
            field('单位',selectBox('标定单位',{meters:'米',grid:'格',ft:'英尺'},units,v => { units=v; }))),
          field('两点方向',selectBox('两点方向',{keep:'保持角度',horizontal:'对齐水平线',vertical:'对齐垂直线'},axis,v => { axis=v; })),
          field('基准点',selectBox('标定基准点',{first:'第一点保持原位',zero:'第一点移至地图原点'},origin,v => { origin=v; })),
          check('保留四角，必要时扩图',contain,v => { contain=v; }),
          pair(action('应用标定',apply,null,{primary:true,disabled:marks.length!==2}),action('取消',() => { reset(); refresh(); })));
        return;
      }
      node.append(action('移除底图',() => {
        if (p.objects.some(o => o.backdrop === layer.id)) return status('仍有标注引用这张底图，请先改用其他底图或新素材。',true);
        if (edit(h => h.apply({backgrounds:p.backgrounds.filter(o => o!==layer)}))) { reset(); refresh(); }
      }));
    } else node.append(note('锁定仅保护底图。可以切换到墙、地块或轮廓继续描图。'));
    const list = candidates();
    if (!list.length) return;
    node.append(field('SVG 候选轮廓',selectBox('SVG 候选轮廓',Object.fromEntries([['','选择图元…'],...list.map((c,i) => [i,(i+1)+' · '+c.label])]),index,
      value => { index=value; hidden.delete(active); render(); redraw(); })));
    if (!list[index]) return;
    const c = list[index], points = c.points.map(p => onMap(layer,p).map(round));
    const wall = c.closed && wallFromRectangle(points);
    node.append(action('采用候选轮廓',() => ui.sketch({points,closed:c.closed})));
    if (wall) node.append(action('提取墙中线 · '+wall.thickness+' m',() => ui.sketch(wall)));
    node.append(note('请先对照画面。采用后可改用途，确认生成时才写入工程。'));
  }
  return {
    node,render,reset,
    clear() { reset(); active = null; hidden.clear(); },
    state:() => ({layer:current(),marks,calibrating,candidate:index === '' ? null : candidates()[index],hidden}),
    onPlane:update,
    onMark(p) { marks = marks.length < 2 ? [...marks,p] : [p]; render(); redraw(); },
  };
}
