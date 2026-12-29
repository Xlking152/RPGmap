import { isOpening, newId, round, translate, terrainTypes, wallTypes, alongWall, distance } from './project.js';
import { contours, withContours } from './regions.js';
import { polygonBounds } from '../engine/geometry.js';

export function objectLabel(item) {
  const type = item.kind === 'ground' ? terrainTypes[item.terrain].label
    : item.kind === 'wall' ? wallTypes[item.material].label
    : item.kind === 'stair' ? (item.disabled ? '楼梯 · 封闭' : '楼梯')
    : item.kind === 'light' ? (item.lit ? '灯光 · 亮' : '灯光 · 灭')
    : item.kind === 'spawn' ? '出生点' : (item.kind === 'door' ? '门' : '窗') + (item.open ? ' · 开' : ' · 关');
  return (item.locked ? '锁 · ' : '') + (item.label ? item.label + ' · ' : '') + type;
}

export function centerOf(item) {
  if (item.at) return item.at;
  const points = item.points || [item.start,item.end];
  return [0,1].map(i => round(points.reduce((sum,p) => sum+p[i],0)/points.length));
}

export function changeTerrain(item,terrain) {
  const next = { ...item, terrain };
  for (const key of ['waterLevel','elevation','note','difficult','trunk','effect','liquid']) delete next[key];
  if (['trigger','field','ruinZone'].includes(terrain)) {
    for (const key of ['backdrop','look','offsetXY','texture','textureMode','underlay','tileOrigin','tileSize','tileAngle']) delete next[key];
    if (terrain === 'trigger') delete next.ruin;
  }
  return next;
}

export function assertEditable(project, ids) {
  if (project.objects.some(o => (ids.has(o.id) || ids.has(o.wallId) || ids.has(o.fixtureId)) && o.locked
      || (o.locked && project.objects.some(child => ids.has(child.id) && child.wallId === o.id)))) {
    throw new Error('所选对象、门窗或宿主墙已锁定，请先解锁。');
  }
}

// Doors and windows use their host's coordinate system; they must neither
// translate a second time nor be duplicated with the old host ID.
export function transformObjects(project, ids, action, delta = [0,0]) {
  const { objects } = project;
  const selection = objects.filter(o => ids.has(o.id) || ids.has(o.wallId) || ids.has(o.fixtureId));
  ids = new Set(selection.map(o => o.id));
  const roots = selection.filter(o => !isOpening(o.kind));
  if (action !== 'copy') assertEditable(project,ids);
  if (action === 'delete') return { objects:objects.filter(o => !ids.has(o.id) && !ids.has(o.wallId)) };
  if (selection.some(o => o.wallId && !ids.has(o.wallId))) throw new Error('请连同门窗所在的墙一起选择。');
  if (action === 'copy') {
    const names = new Map(selection.map(o => [o.id,newId(o.kind)]));
    const copies = selection.map(o => {
      const copy = { ...o, id:names.get(o.id), locked:false };
      delete copy.buildingId;
      if (o.fixtureId) copy.fixtureId = names.get(o.fixtureId);
      if (o.wallId) return { ...copy, wallId:names.get(o.wallId) };
      // A duplicate of a traced asset must keep sampling its original pixels.
      if (o.look === 'trace') copy.look = 'slice';
      return translate(copy,delta);
    });
    return { objects:[...objects,...copies], ids:new Set(copies.map(o => o.id)) };
  }
  const bounds = polygonBounds(roots.map(o => o.at || (o.points ? contours(o) : [o.start,o.end])));
  const [cx,cy] = [(bounds.minX+bounds.maxX)/2,(bounds.minY+bounds.maxY)/2];
  const turn = ([x,y]) => [round(cx+cy-y),round(cy+x-cx)];
  function transform(item) {
    if (!ids.has(item.id) || isOpening(item.kind)) return item;
    if (action === 'move') return translate(item,delta);
    if (action === 'x' || action === 'y') {
      const [x,y] = centerOf(item);
      return translate(item,action === 'x' ? [cx-x,0] : [0,cy-y]);
    }
    if (action !== 'rotate') throw new Error('没有可用的对象操作。');
    if (item.look === 'slice') throw new Error('原画切片仅支持平移。请先改为叠加新素材，或旋转整张底图。');
    if (item.at) return { ...item, at:turn(item.at) };
    if (item.start) return { ...item, start:turn(item.start), end:turn(item.end) };
    const rotated=item.texture && item.textureMode!=='tile' ? {...item,tileAngle:((item.tileAngle || 0)+90)%360} : item;
    return withContours(rotated,contours(item).map(p => p.map(ring => ring.map(turn))));
  }
  return { objects:objects.map(transform) };
}

export function splitWall(project, wall, offset) {
  assertEditable(project,new Set([wall.id]));
  const mid = alongWall(wall,offset);
  const second = { ...wall, id:newId('wall'), start:mid };
  const objects = project.objects.flatMap(o => {
    if (o === wall) return [{ ...o,end:mid },second];
    if (o.wallId !== wall.id || o.offset < offset) return [o];
    return [{ ...o,wallId:second.id,offset:round(o.offset-offset) }];
  });
  return { objects };
}

export function joinWalls(project, ids) {
  const walls = project.objects.filter(o => ids.has(o.id) && o.kind === 'wall');
  if (walls.length !== 2) throw new Error('按 Ctrl 选中两段相接的直墙。');
  const [a,b] = walls;
  assertEditable(project,ids);
  const length = distance(a.start,a.end);
  if (distance(a.end,b.start) > .00001 || Math.abs(length+distance(b.start,b.end)-distance(a.start,b.end)) > .00001) {
    throw new Error('只合并首尾相接、方向相同的共线墙段。');
  }
  const format = ({ id,start,end,label,...rest }) => JSON.stringify(rest);
  if (format(a) !== format(b)) throw new Error('墙体材质、尺寸或外观不同，请先统一。');
  return { objects:project.objects.filter(o => o.id !== b.id).map(o => {
    if (o.id === a.id) return { ...o, end:b.end };
    if (o.fixtureId === b.id) return { ...o, fixtureId:a.id };
    if (o.wallId !== b.id) return o;
    return { ...o,wallId:a.id,offset:round(length+o.offset) };
  }) };
}
