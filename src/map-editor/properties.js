import { isOpening, terrainTypes, wallTypes, distance, validateProject } from './project.js';
import { changeTerrain, transformObjects, splitWall, joinWalls, assertEditable } from './objects.js';
import { contours } from './regions.js';
import { wallSegments } from './brush.js';

import { effectControls } from './effects.js';

export function selectionActions(ui,materials) {
  const { edit,read,field,el,note,pair,number,selectBox,check,action,fields,status } = ui;
  function transform(operation) {
    const { ids,whole:project } = read(), step = project.grid.meters;
    let zero = false;
    const ok = edit(h => {
      if (operation === 'join') {
        h.apply(joinWalls(project,ids));
        return project.objects.find(o => ids.has(o.id) && o.kind === 'wall').id;
      }
      if (operation !== 'copy') {
        const {objects} = transformObjects(project,ids,operation);
        h.apply({objects});
        return;
      }
      for (const delta of [[step,step],[-step,-step],[0,0]]) {
        const result = transformObjects(project,ids,'copy',delta);
        try { validateProject({...project,objects:result.objects}); }
        catch (error) { if (delta[0]) continue; throw error; }
        h.apply({objects:result.objects});
        zero = !delta[0];
        return result.ids;
      }
    });
    if (ok && zero) status('已原位复制。请拖动所选副本与原件分开。');
  }
  function properties(item) {
    if (!item) return [];
    const { whole:project,ids,material,thickness,height } = read();
    const multi = ids.size > 1;
    const change = fields();
    const patch = key => value => edit(h => {
      const next = { ...item,[key]:value };
      if (value === undefined) delete next[key];
      if (key==='bolted' && value) next.open=false;
      if (key==='open' && value) delete next.bolted;
      if (key==='feather' && project.softEdges===undefined) {
        h.apply({softEdges:false,objects:project.objects.map(o=>o.id===item.id ? next : o)});
      } else h.replace(next);
    });
    const group = pair(action('复制所选',() => transform('copy')),action('旋转 90°',() => transform('rotate')));
    if (multi) {
      const items = [note('已选 '+ids.size+' 个对象。拖动一起移动，按 Ctrl 单击增减选择。'),group,
        pair(action('居中对齐 X',() => transform('x')),action('居中对齐 Y',() => transform('y')))];
      if (project.objects.filter(o => ids.has(o.id) && o.kind === 'wall').length === 2) items.push(action('合并共线墙',() => transform('join')));
      items.push(pair(...[true,false].map(locked => action(locked ? '全部锁定' : '全部解锁',() => edit(h =>
        h.apply({objects:project.objects.map(o => ids.has(o.id) ? {...o,locked} : o)}))))));
      return items;
    }
    const lock = check('锁定对象',item.locked,v => patch('locked')(v));
    if(project.sourceDigest && item.locked && (item.openingState||item.kind==='light')){
      const control=item.kind==='light'
        ? check('初始点亮',item.lit,patch('lit'))
        : check(item.openingState.startsWith('door-')?'初始开门':'初始开窗板',item.openingState.endsWith('-open'),
          value=>patch('openingState')(item.openingState.split('-')[0]+(value?'-open':'-closed')));
      return [control,note('沿用原图位置和判定。初始状态仅用于新开场景。')];
    }
    if (item.locked) return [lock,note('已锁定，解锁后可修改。')];
    try { assertEditable(project,ids); }
    catch (error) { return [note(error.message)]; }
    const label = el('input',{type:'text','aria-label':'对象名称',maxlength:96,placeholder:'自动命名',value:item.label || '',
      onchange:e => patch('label')(e.target.value.trim() || undefined)});
    const nodes = [field('对象名称',label)];
    if (isOpening(item.kind) || ['light','stair'].includes(item.kind))
      nodes.push(action('更换成套外观',()=>ui.changeSkin(item)));
    const num = (title,key,value,min,max) => field(title,number(title,value,min,max,'any',patch(key)));
    if (isOpening(item.kind)) {
      const title = item.kind === 'door' ? '门' : '窗';
      nodes.push(
        field(title+'宽（米）',number('所选'+title+'宽',item.width,.3,10,.01,patch('width'))),
        field('距墙起点（米）',number('距墙起点',item.offset,0,2000,'any',patch('offset'))),
        field('初始状态',selectBox(title+'的初始状态',{closed:'关闭',open:'打开'},item.open ? 'open':'closed',v => patch('open')(v === 'open'))),
        ...(item.kind==='door' ? [check('初始上锁',item.bolted,patch('bolted'))] : []),
        ui.studio.align(item),action('选择宿主墙',() => ui.choose('select',item.wallId)),lock);
      return nodes;
    }
    if (item.kind === 'spawn') return [...nodes,num('出生半径（米）','radius',item.radius ?? project.grid.meters*2,.15,100),group,lock];
    if (['stair','light'].includes(item.kind)) return [...nodes,...ui.studio.toolFields(item.kind,item,patch),group,lock];
    if (item.kind === 'ground') {
      const t = item.terrain;
      if (t==='slab') nodes.push(action('以此楼板生成建筑',() => ui.studio.selectSource(item.id)));
      nodes.push(field('地形',selectBox('所选地形',terrainTypes,t,value => edit(h => h.replace(changeTerrain(item,value))))));
      if (t === 'hill' || t === 'depression') nodes.push(num('地面标高（米）','elevation',item.elevation ?? (t === 'hill' ? 1.5 : -1.5),
        t === 'hill' ? .01 : -200,t === 'hill' ? 200 : -.01));
      if (t === 'pond') {
        nodes.push(field('流体',selectBox('流体',{water:'水',lava:'熔岩'},item.liquid||'water',patch('liquid'))),num('水位（米）','waterLevel',item.waterLevel ?? 0,-200,200),
          check('自定义池底',item.elevation !== undefined,v => patch('elevation')(v ? (item.waterLevel ?? 0)-1.5 : undefined)));
        if (item.elevation !== undefined) nodes.push(num('池底标高（米）','elevation',item.elevation,-200,200));
      }
      if (t === 'tree') nodes.push(num('树干直径（米）','trunk',item.trunk ?? .6,.05,20));
      if (t === 'trigger') nodes.push(field('公开提示',el('input',{type:'text','aria-label':'公开提示',maxlength:96,value:item.note || '',
        onchange:e => patch('note')(e.target.value.trim() || undefined)})),note('随地图公开。主持人可在场景触发器中采用，不会自动执行。'));
      else if(t==='field')nodes.push(...effectControls(ui,item,patch('effect')));
      else if (t !== 'ruinZone') {
        if (t !== 'difficult') nodes.push(check('困难地形',item.difficult ?? terrainTypes[t].difficult,patch('difficult')));
        if (!terrainTypes[t].category && t!=='difficult' && !item.backdrop) {
          nodes.push(check('柔化地块边缘',project.softEdges!==undefined && (item.feather ?? (!['hill','depression'].includes(t) && project.softEdges)),patch('feather')));
        }
      }
      nodes.push(pair(action('沿边造墙',() => edit(h => {
        const sections = contours(item).flat().flatMap(points => wallSegments(points,material,thickness));
        h.add(...sections.map(s => height ? {...s,height} : s));
        return sections[0].id;
      })),action('复用轮廓',() => ui.sketch({points:item.points,closed:true,source:item}))));
      if (!terrainTypes[t].category && t !== 'trigger') {
        nodes.push(action('增减选区',() => ui.combine(item)),
          pair(...[1,-1].map(dir => action(dir > 0 ? '上移一层' : '下移一层',() => edit(h => {
            const list = project.objects.slice(), pos = list.indexOf(item);
            let i = pos+dir;
            while (list[i] && (list[i].kind !== 'ground' || (list[i].floorId || 'L4-1')!==(item.floorId || 'L4-1') || list[i].terrain === 'trigger' ||
              (t === 'pond') !== (list[i].terrain === 'pond') || terrainTypes[list[i].terrain].category)) i+=dir;
            if (!list[i]) throw new Error(dir > 0 ? '已在同层最上方。' : '已在同层最下方。');
            [list[i],list[pos]] = [item,list[i]];
            h.apply({objects:list});
          })))));
      }
      change.append(note('拖圆点改顶点，拖边平移整条边。双击边插点，右键圆点删除。'));
    } else {
      nodes.push(field('墙体材质',selectBox('所选材质',wallTypes,item.material,patch('material'))),
        pair(field('墙厚（米）',number('所选墙厚',item.thickness,.05,3,.01,patch('thickness'))),
          num('墙高（米）','height',item.height ?? ui.studio.height,.1,250)));
      if (item.height!==undefined) nodes.push(action('墙高跟随本层',() => patch('height')(undefined)));
      const len = distance(item.start,item.end);
      if (len >= .2) {
        const offset = number('拆墙位置',Number((len/2).toFixed(5)),.1,len-.1,'any',() => {});
        change.append(pair(field('距起点（米）',offset),action('拆成两段',() => edit(h => h.apply(splitWall(project,item,offset.valueAsNumber))))));
      }
    }
    nodes.push(...materials.object(item,patch),group,lock,change);
    return nodes;
  }
  return {properties,transform};
}
