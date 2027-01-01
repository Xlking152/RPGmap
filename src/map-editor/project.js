import { fieldRules } from '../scene/field-config.js';
import { guidedDoor } from '../interaction/opening-motion.js';
import { checkPolygon } from '../map-package/polygon-validation.js';
import { contours, hasHoles, verifyRings, withContours } from './regions.js';
import { STREET, gridPoint, levelOf, storeys } from './storeys.js';

// Authoring coordinates are in metres. Screen zoom and grid visibility are view state.
export const PROJECT_BYTES = 32 * 1024 * 1024;
export const imageTypes = ['image/png','image/jpeg','image/webp','image/svg+xml'];
export const terrainTypes = Object.freeze({
  grass: { label: '草地', fill: '#a6ba88' },
  road: { label: '土路', fill: '#d2b68b' },
  mud: { label: '泥地 · 困难地形', fill: '#997954', difficult:true },
  paving: { label: '石板路', fill: '#b5b8b4' },
  brick: { label: '青砖地面', fill: '#8c9b9f' },
  planks: { label: '木地板', fill: '#c29162' },
  rubble: { label: '碎石 · 困难地形', fill: '#a59a90', difficult:true },
  hill: { label: '山丘 · 高 1.5 米', fill: '#91a66a' },
  depression: { label: '洼地', fill: '#998a6d' },
  pond: { label: '池塘', fill: '#6a9fae' },
  difficult: { label: '仅困难地形', fill: '#ab7d51', difficult:true },
  ruinZone: { label: '仅废墟分区', fill:'#956650' },
  tree: { label:'树木 · 树干阻挡', fill:'#497445', category:'tree' },
  surface: { label:'自定义地表', fill:'#b8a282' },
  prop: { label:'陈设 · 可穿过', fill:'#9c7952', category:'prop' },
  table: { label:'桌椅 · 可穿过', fill:'#a96e42', category:'prop' },
  bridge: { label:'桥面', fill:'#9c8262', category:'bridge' },
  platform: { label:'平台', fill:'#b1a795', category:'building' },
  slab: { label:'楼板 · 建筑范围', fill:'#cbb695', category:'building' },
  roof: { label:'屋顶 · 独立层', fill:'#86645a', category:'building' },
  field: { label:'仅附加效果 · 区域与墙', fill:'#d56841' },
  trigger: { label:'触发区 · 公开提示', fill:'#a082c4' },
});
export const wallTypes = Object.freeze({
  stone: { label: '石墙', fill: '#687278' },
  wood: { label: '木墙', fill: '#916141' },
  brick: { label:'砖墙', fill:'#a86d5f' },
  metal: { label:'金属墙', fill:'#717d91' },
  cliff: { label:'岩壁', fill:'#716b60' },
});
export const isOpening = kind => kind === 'door' || kind === 'window';
export const newId = kind => kind + '-' + globalThis.crypto.randomUUID();
export const round = x => Math.round(x * 1e6) / 1e6;
export const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const sizeOf = grid => grid.extentMeters ? [...grid.extentMeters] : [grid.cols * grid.meters, grid.rows * grid.meters].map(round);
export const snap = (xy, step) => xy.map(n => round(step ? Math.round(n / step) * step : n));
export function snapGrid(xy, step, grid, delta = false) {
  if (!step || !grid.angle && !grid.origin) return snap(xy,step);
  return gridPoint(snap(gridPoint(xy,grid,true,delta),step),grid,false,delta).map(round);
}
export function rectangle(a, b) {
  return [a, [b[0], a[1]], b, [a[0], b[1]]];
}

export function newProject() {
  return {
    format: 'rpgmap-project', schemaVersion: 1, id: newId('editor'),
    name: '未命名地图', version: '1.0.0', grid: { cols: 24, rows: 16, meters: 1.5 },
    objects: [],
  };
}

function axis(wall) {
  const [x, y] = wall.start;
  const length = distance(wall.start, wall.end);
  return { length, dx: (wall.end[0] - x) / length, dy: (wall.end[1] - y) / length };
}

export function alongWall(wall, offset) {
  const { dx, dy } = axis(wall);
  return [round(wall.start[0] + dx * offset), round(wall.start[1] + dy * offset)];
}

// Project only onto the host. Horizontal walls use column centres, vertical walls
// row centres. Diagonals use their longer axis. The grid itself never moves.
export function doorOffset(wall, point, grid, align = true) {
  const { dx, dy } = axis(wall);
  const offset = (point[0] - wall.start[0]) * dx + (point[1] - wall.start[1]) * dy;
  if (!align) return round(offset);
  const start = gridPoint(wall.start,grid,true), axes = gridPoint([dx,dy],grid,true,true);
  const i = Math.abs(axes[0]) + 1e-9 >= Math.abs(axes[1]) ? 0 : 1;
  const cell = Math.floor(round((start[i] + axes[i] * offset) / grid.meters));
  return round(((cell + 0.5) * grid.meters - start[i]) / axes[i]);
}

export function nearestWall(objects, xy, maxDistance) {
  let nearest;
  for (const wall of objects) {
    if (wall.kind !== 'wall') continue;
    const offset = doorOffset(wall, xy, null, false);
    const d = distance(xy, alongWall(wall, Math.max(0, Math.min(offset, distance(wall.start, wall.end)))));
    if (d <= maxDistance) { nearest = wall; maxDistance = d; }
  }
  return nearest;
}

export function outline(object, wall, grid) {
  if (object.kind === 'ground') return object.points;
  if (object.at) return [object.at];
  const aperture = isOpening(object.kind);
  const host = aperture ? wall : object;
  const { dx, dy, length } = axis(host);
  const half = (host.thickness ?? host.width) / 2 + (aperture ? 0.04 : 0);
  const a = aperture ? object.offset - object.width / 2 : 0;
  const b = aperture ? object.offset + object.width / 2 : length;
  const limits = sizeOf(grid);
  const corner = (t, sign) => [host.start[0] + t * dx - sign * half * dy,
    host.start[1] + t * dy + sign * half * dx].map((v, i) => round(Math.min(limits[i], Math.max(0, v))));
  return [corner(a, 1), corner(b, 1), corner(b, -1), corner(a, -1)];
}

export function translate(object, delta) {
  const shift = p => p.map((x, i) => round(x + delta[i]));
  if (!delta.some(n => n)) return object;
  if (object.look === 'slice') object = { ...object, offsetXY:shift(object.offsetXY || [0,0]) };
  if (object.start) return { ...object, start: shift(object.start), end: shift(object.end) };
  if (object.at) return { ...object, at:shift(object.at) };
  if (object.kind === 'ground') return withContours(object,contours(object).map(poly => poly.map(ring => ring.map(shift))));
  throw new Error('门窗只能沿墙移动。');
}

function requireValue(value, message) {
  if (!value) throw new Error(message);
}

function fields(value, allowed, label) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), label + '格式无效。');
  for (const key of Object.keys(value)) requireValue(allowed.includes(key), label + '含暂不支持的字段 ' + key);
}
const validNumber = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const validId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(id);
const objectFields = {
  ground: ['id', 'kind', 'points', 'terrain','holes','islands','elevation','waterLevel','difficult','trunk','note','feather','effect','liquid'],
  wall: ['id', 'kind', 'start', 'end', 'material', 'thickness','height'],
  door: ['id', 'kind', 'wallId', 'offset', 'width', 'open','leaf','bolted','ruin','lift','slide'],
  window: ['id', 'kind', 'wallId', 'offset', 'width', 'open'],
  spawn: ['id','kind','at','radius'],
  stair: ['id','kind','start','end','width','rise','returnGap','disabled'],
  light: ['id','kind','at','bright','dim','color','lit','preset','fixtureId','mountHeight','size'],
};
const artFields = ['look','backdrop','offsetXY','texture','textureMode','tileSize','tileAngle','tileOrigin','ruin','underlay'];
const labelOK = value => typeof value === 'string' && value.trim() && value.length <= 96 && !/[\x00-\x1f\x7f]/.test(value);
const pair = p => Array.isArray(p) && p.length === 2 && p.every(n => validNumber(n,-10000,10000));
const imageBudget = { base64:28*1024*1024, pixels:40*1024*1024 };
const pixelCount = image => Math.ceil(image.width)*Math.ceil(image.height);

// Look up the most specific owner only on failure. A street section and
// its individual house can both map the same door, even with equal names.
function objectLocation(project,id) {
  const owners=project.instances?.filter(i=>Object.values(i.mapping).includes(id));
  const owner=owners?.find(i=>i.parentId) || owners?.[0];
  return (owner?'实例 '+owner.id+' · ':'')+id+' · ';
}

function checkAssets(project) {
  const { images = [], backgrounds = [], finishes = {} } = project;
  const ids = new Set(), layers = new Set();
  requireValue(Array.isArray(images) && images.length <= 64, '同一工程最多保存 64 张图片。');
  let size = 0, pixels = 0;
  for (const a of images) {
    fields(a,['id','type','width','height','label','data'],'工程图片');
    requireValue(typeof a.id === 'string' && /^img-[0-9a-f]{64}$/.test(a.id) && !ids.has(a.id)
      && imageTypes.includes(a.type) && labelOK(a.label) && typeof a.data === 'string' && a.data.length
      && a.data.length <= Math.ceil(10*1024*1024/3)*4 && [a.width,a.height].every(n => validNumber(n,0.001,8192)), '图片格式无效或重复。');
    ids.add(a.id); size += a.data.length; pixels += pixelCount(a);
  }
  requireValue(size <= imageBudget.base64 && pixels <= imageBudget.pixels, '图片合计超过 21 MiB 或 40 兆像素，请清除未使用的图片或缩小底图。');
  const check = (id,objectId) => {
    if (ids.has(id)) return;
    const location=objectId ? objectLocation(project,objectId) : '';
    const ref=typeof id==='string' && /^img-[0-9a-f]{64}$/.test(id) ? ' '+id.slice(0,16) : '';
    throw new Error(location+'工程缺少对应图片，请重新关联素材'+ref);
  };
  requireValue(Array.isArray(backgrounds) && backgrounds.length <= 12, '底图最多 12 张。');
  for (const layer of backgrounds) {
    fields(layer,['id','assetId','x','y','angle','unit','locked','scope','floorId'],'底图');
    requireValue(validId(layer.id) && !layers.has(layer.id) && pair([layer.x,layer.y])
      && validNumber(layer.angle,-360,360) && validNumber(layer.unit,0.000001,1280)
      && typeof layer.locked === 'boolean' && ['outside','inside'].includes(layer.scope), '底图编号、位置或标定无效。');
    check(layer.assetId); layers.add(layer.id);
  }
  fields(finishes,['crater','ruin','surface'],'默认材质');
  for (const id of Object.values(finishes)) check(id);
  const versions=project.materialVersions===undefined ? [] : project.materialVersions;
  requireValue(Array.isArray(versions) && versions.length<=2048,'材质版本表无效。');
  const seen=new Set();
  for (const v of versions) {
    fields(v,['key','sourceId','revision','imageId','normalId'],'材质版本');
    requireValue(typeof v.key==='string' && /^(map|ground|wall|door|window|stair|light)\.[a-zA-Z]{1,32}\.(texture|underlay|alternate|leaf|ruin|surface|crater)$/.test(v.key)
      && Number.isSafeInteger(v.revision) && v.revision>0 && !seen.has(v.key+'/'+v.sourceId),'材质键重复或版本无效。');
    check(v.sourceId); check(v.imageId);
    if (v.normalId!==undefined) check(v.normalId);
    seen.add(v.key+'/'+v.sourceId);
  }
  return { check, layers };
}

const allowedKeys = kind => [...objectFields[kind], 'label','locked','floorId','buildingId',
  ...(['ground','wall'].includes(kind) ? artFields : kind==='spawn' ? [] : ['texture','alternate'])];

function checkStoreys(p) {
  const floors = storeys(p), ids = new Set(), numbers = new Set();
  requireValue((p.floors === undefined || Array.isArray(p.floors)) && floors.length <= 64, '楼层应为列表，最多 64 层。');
  for (const f of floors) {
    fields(f,['id','n','name','height'],'楼层');
    requireValue((f.n === 1 ? f.id === STREET : validId(f.id)) && !ids.has(f.id)
      && Number.isInteger(f.n) && validNumber(f.n,-63,64) && !numbers.has(f.n)
      && (f.name === undefined || labelOK(f.name)) && validNumber(f.height,0.5,50), '楼层编号、层名或层高无效。');
    ids.add(f.id);
    numbers.add(f.n);
  }
  requireValue(ids.has(STREET),'缺少地表层。');
  for (const b of p.backgrounds || []) requireValue(ids.has(levelOf(b)), '底图所在楼层不存在。');
  return ids;
}

function checkLinks(links = [],floors) {
  const seen = new Set(), owners = new Map();
  requireValue(Array.isArray(links) && links.length <= 500,'建筑关联数量超限。');
  for (const link of links) {
    fields(link,['id','name','kind','source','floorId','center','delta','turn','entries'],'关联');
    requireValue(validId(link.id) && !seen.has(link.id) && validId(link.source)
      && labelOK(link.name) && (link.kind === 'building' || link.kind === 'floor' && floors.has(link.floorId))
      && pair(link.delta) && pair(link.center) && [0,1,2,3].includes(link.turn)
      && Array.isArray(link.entries) && link.entries.length <= 2000, '楼层或建筑关联无效。');
    seen.add(link.id);
    const refs = new Set();
    for (const entry of link.entries) {
      fields(entry,['source','base'],'关联记录');
      const { base,source } = entry;
      requireValue(validId(source) && !refs.has(source) && validId(base?.id) && !owners.has(base.id)
        && typeof base.kind === 'string' && Object.hasOwn(objectFields,base.kind),'关联对象无效或重复。');
      fields(base,allowedKeys(base.kind),'母版记录');
      owners.set(base.id,source);
      refs.add(source);
    }
  }
  const done = new Set();
  for (const id of owners.keys()) {
    const path = new Set();
    for (let i=id; owners.has(i) && !done.has(i); i=owners.get(i)) {
      requireValue(!path.has(i),'禁止建筑或楼层循环引用。');
      path.add(i);
    }
    for (const i of path) done.add(i);
  }
}

// Only the data envelope is needed while drawing. The host also validates
// local geometry, bindings and image contents on import and before export.
function checkCatalog({blueprints=[],instances=[]},checkImage) {
  requireValue(Array.isArray(blueprints) && blueprints.length<=512 && Array.isArray(instances)
    && instances.length<=2000,'工程蓝图或实例数量超限。');
  const records = new Map(), placed = new Map();
  const key = (id,version) => id+'@'+version;
  const validVersion = n => Number.isSafeInteger(n) && n>0;
  const validTable = (table,valid) => table && typeof table==='object' && !Array.isArray(table)
    && Object.keys(table).length<=4000 && Object.entries(table).every(([k,v])=>validId(k) && valid(v));
  for (const b of blueprints) {
    fields(b,['id','name','version','objects','children','meters','origin','bounds','width','height',
      'tags','floors','connectors','entrance','finishes','theme','region','backgrounds','dependencies','sampleKey'],'蓝图');
    const k=key(b?.id,b?.version);
    requireValue(validId(b?.id) && validVersion(b.version) && !records.has(k) && labelOK(b.name)
      && pair(b.origin) && validNumber(b.meters,.5,5) && Array.isArray(b.objects) && b.objects.length>0
      && b.objects.length<=2000 && Array.isArray(b.children) && b.children.length<=2000
      && Array.isArray(b.dependencies) && b.dependencies.length<=64 && Array.isArray(b.floors)
      && Array.isArray(b.tags) && b.tags.length<=64 && b.tags.every(labelOK)
      && Array.isArray(b.connectors) && b.connectors.length<=1024 && b.connectors.every(c=>pair(c?.at) && labelOK(c.kind)),
    '蓝图记录无效或重复 · '+k);
    for (const c of b.connectors) fields(c,['kind','at','width','elevation','slope','floorId','direction','name'],'连接点');
    for (const id of b.dependencies) {
      try {checkImage(id);} catch (error) {
        const owner=instances.find(i=>validId(i?.id) && i.blueprintId===b.id && i.version===b.version);
        throw new Error('蓝图 '+k+' · '+(owner?'实例 '+owner.id+' · ':'')+error.message);
      }
    }
    records.set(k,b);
  }
  function checkInstance(i) {
    fields(i,['id','name','blueprintId','version','linked','pinned','anchor','turn','angle','mirror','scale',
      'mapping','buildingMap','buildingIds','floorMap','pins','parentId','slot','batchId','seed','deleted','replacements',
      'targetFloorId','sourceFloorId','returnFlipped','linksPaused','ungrouped','joints'],'蓝图实例');
    requireValue(validId(i?.id) && labelOK(i.name) && validId(i.blueprintId) && validVersion(i.version)
      && records.has(key(i.blueprintId,i.version)) && pair(i.anchor) && [0,1,2,3].includes(i.turn)
      && validNumber(i.angle,-360,360) && validNumber(i.scale,.01,100) && typeof i.mirror==='boolean'
      && typeof i.linked==='boolean' && typeof i.pinned==='boolean' && validTable(i.mapping,validId)
      && new Set(Object.values(i.mapping)).size===Object.keys(i.mapping).length
      && validTable(i.buildingMap,validId) && Array.isArray(i.buildingIds) && i.buildingIds.every(validId)
      && validTable(i.pins,v=>Array.isArray(v) && v.every(labelOK))
      && (i.deleted===undefined || Array.isArray(i.deleted) && i.deleted.every(validId))
      && (i.ungrouped===undefined || Array.isArray(i.ungrouped) && i.ungrouped.every(validId))
      && (i.joints===undefined || Array.isArray(i.joints) && i.joints.every(j=>Array.isArray(j) && j.length===2 && j.every(validId)))
      && (i.replacements===undefined || Array.isArray(i.replacements) && i.replacements.every(r=>validId(r?.lot)))
      && i.floorMap && Object.entries(i.floorMap).every(([k,v])=>(k===STREET||validId(k)) && (v===STREET||validId(v))),
    '缺少蓝图版本或实例无效 · '+i?.id);
  }
  const graph=new Map();
  function visit(b,path) {
    requireValue(!path.includes(b.id) && path.length<12,'禁止蓝图循环引用或嵌套过深 · '+b.id);
    if (graph.has(b)) return graph.get(b);
    const ids=new Set([b.id]);
    let depth=1;
    const children=new Set();
    for (const i of b.children) {
      checkInstance(i);
      requireValue(!children.has(i.id),'蓝图内实例编号重复 · '+i.id);
      children.add(i.id);
      const child=visit(records.get(key(i.blueprintId,i.version)),[...path,b.id]);
      requireValue(!child.ids.has(b.id) && child.depth<12,'禁止蓝图循环引用或嵌套过深 · '+b.id);
      for (const id of child.ids) ids.add(id);
      depth=Math.max(depth,child.depth+1);
    }
    graph.set(b,{ids,depth});
    return graph.get(b);
  }
  for (const b of blueprints) visit(b,[]);
  for (const i of instances) {
    checkInstance(i);
    requireValue(!placed.has(i.id),'重复的蓝图实例 · '+i.id);
    placed.set(i.id,i);
  }
  for (const i of instances) {
    const path = new Set();
    for (let p=i;p?.parentId;p=placed.get(p.parentId)) {
      requireValue(!path.has(p.id) && path.size<12 && placed.has(p.parentId),'蓝图实例父级丢失或循环 · '+i.id);
      path.add(p.id);
    }
  }
}

export function validateProject(project) {
  fields(project, ['format', 'schemaVersion', 'id', 'name', 'version', 'grid', 'objects','images','backgrounds','finishes','floors','links','theme','blueprints','instances','sourceDigest','materialVersions','softEdges'], '工程');
  requireValue(project.sourceDigest===undefined || (typeof project.sourceDigest==='string' && /^[a-f0-9]{64}$/.test(project.sourceDigest)), '原图指纹无效。');
  requireValue(project.theme===undefined || ['classic-fantasy','neutral-nature','song-east'].includes(project.theme),'工程主题无效。');
  requireValue(project.format === 'rpgmap-project' && project.schemaVersion === 1, '请选择受支持的地图工程文件。');
  requireValue(validId(project.id) && project.id.startsWith('editor-'), '工程编号无效。');
  requireValue(typeof project.name === 'string' && project.name.trim() && project.name.length <= 64
    && !/[\x00-\x1f\x7f]/.test(project.name), '请输入 1 至 64 个字符的地图名称。');
  requireValue(typeof project.version === 'string' && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(project.version), '请输入三段版本号，例如 1.0.0。');
  const { grid, objects } = project;
  const { check, layers } = checkAssets(project);
  const floors = checkStoreys(project);
  checkLinks(project.links,floors);
  if (project.blueprints!==undefined || project.instances!==undefined) checkCatalog(project,check);
  fields(grid, ['cols', 'rows', 'meters','origin','angle','extentMeters'], '网格');
  requireValue(project.softEdges===undefined || typeof project.softEdges==='boolean','地表过渡开关无效。');
  requireValue(grid.extentMeters===undefined || pair(grid.extentMeters) &&
    grid.extentMeters.every(n=>n>=1 && n===Math.round(n*1000)/1000), '逻辑宽高须为 1 至 10000 米，最多三位小数。');
  requireValue((grid.origin === undefined || pair(grid.origin)) && (grid.angle === undefined || validNumber(grid.angle,-360,360)), '网格原点或角度无效。');
  requireValue([grid.cols, grid.rows].every(n => Number.isInteger(n) && validNumber(n, 4, 256))
    && validNumber(grid.meters, 0.5, 5) && Math.abs(grid.meters * 1000 - Math.round(grid.meters * 1000)) < 1e-8,
  '行列数须为 4 至 256 的整数，每格 0.5 至 5 米，最多三位小数。');
  requireValue(Array.isArray(objects) && objects.length <= 2000, '工程最多支持 2,000 个对象。');
  const byId = new Map(), apertures = new Map();
  const [width, height] = sizeOf(grid);
  const point = p => Array.isArray(p) && p.length === 2 && validNumber(p[0], 0, width) && validNumber(p[1], 0, height);
  let vertices = 0;
  for (const item of objects) {
    requireValue(validId(item?.id) && !byId.has(item.id), '对象编号无效或重复 ' + item?.id);
    requireValue(typeof item.kind === 'string' && Object.hasOwn(objectFields, item.kind), item.id + ' 的对象类型无效。');
    const keys=allowedKeys(item.kind);
    if(project.sourceDigest&&item.kind==='ground'&&item.terrain==='prop'&&item.openingState!==undefined){
      requireValue(['door-open','door-closed','window-open','window-closed'].includes(item.openingState),'原图门窗状态无效。');
      keys.push('openingState');
    }
    fields(item,keys,item.id);
    requireValue((item.floorId === undefined || floors.has(item.floorId))
      && (item.buildingId === undefined || validId(item.buildingId)),item.id+' 的楼层或楼栋无效。');
    if (item.bolted!==undefined) requireValue(typeof item.bolted==='boolean' && !(item.open && item.bolted),'上锁的门必须关闭。');
    if (item.liquid!==undefined) requireValue(item.terrain==='pond' && ['water','lava'].includes(item.liquid),'流体类型无效。');
    if (item.label !== undefined) requireValue(labelOK(item.label), '对象名称须为 1 至 96 个字符。');
    if (item.locked !== undefined) requireValue(typeof item.locked === 'boolean', '对象锁定状态无效。');
    byId.set(item.id, item);
  }
  for (const item of objects) {
    const label = item.id + ' · ';
    if (item.look !== undefined) requireValue(['paint','trace','slice'].includes(item.look),label+'显示方式无效。');
    if (item.textureMode !== undefined) requireValue((item.kind === 'wall' ? ['tile','strip'] : ['tile','cover','contain'])
      .includes(item.textureMode),label+'贴图方式无效。');
    if (item.backdrop !== undefined || item.look === 'slice' || item.look === 'trace') {
      requireValue(layers.has(item.backdrop),label+'请先选择要标注的底图。');
    }
    for (const key of ['texture','ruin','underlay','alternate','leaf']) if (item[key] !== undefined) check(item[key],item.id);
    if (isOpening(item.kind) || ['light','stair'].includes(item.kind)) {
      requireValue(!!item.texture===!!item.alternate && (item.kind!=='door' ||
        (item.lift === undefined && item.slide === undefined ? !!item.texture===!!item.leaf && (!item.ruin || item.texture)
          : guidedDoor(item) && !item.leaf && item.texture && item.ruin)),
        label+'请同时提供物件的完整状态贴图。');
    }
    for (const key of ['tileOrigin','offsetXY']) if (item[key] !== undefined) requireValue(pair(item[key]),label+'贴图定位无效。');
    for (const [key,min,max] of [['tileSize',0.05,1280],['tileAngle',-360,360],['height',0.1,250],
      ['waterLevel',-200,200],['elevation',-200,200],['trunk',0.05,20],['radius',0.15,100]]) {
      if (item[key] !== undefined) requireValue(validNumber(item[key],min,max), label+'参数超出范围。');
    }
    if (item.kind === 'spawn') {
      requireValue(point(item.at), label+'出生点超出地图。');
      continue;
    }
    if (item.kind === 'light') {
      requireValue(point(item.at) && (item.size===undefined || validNumber(item.size,.1,6)) && validNumber(item.bright,0,500) && validNumber(item.dim,Math.max(.01,item.bright),500)
        && (item.mountHeight===undefined || validNumber(item.mountHeight,0,50))
        && typeof item.lit === 'boolean' && typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color)
        && ['lamp','campfire','flame'].includes(item.preset),label+'灯光位置、颜色或强光与微光范围无效。');
      if (item.fixtureId !== undefined) {
        const host = byId.get(item.fixtureId);
        requireValue(['ground','wall'].includes(host?.kind) && levelOf(host) === levelOf(item)
          && !['trigger','ruinZone','roof'].includes(host.terrain),label+'灯光需要绑定同层实体。');
      }
      continue;
    }
    if (item.kind === 'stair') {
      requireValue(point(item.start) && point(item.end) && distance(item.start,item.end) >= .5
        && validNumber(item.width,.3,20) && (item.returnGap === undefined || validNumber(item.returnGap,0,20))
        && (item.rise === undefined || ['straight','return'].includes(item.rise))
        && (item.disabled===undefined || typeof item.disabled==='boolean'),label+'楼梯起终点、净宽或平台无效。');
    } else if (item.kind === 'wall') {
      requireValue(point(item.start) && point(item.end), label + '墙端点超出地图。');
      requireValue(distance(item.start, item.end) >= 0.1, label + '墙长至少 0.1 米。');
      requireValue(typeof item.material === 'string' && Object.hasOwn(wallTypes, item.material)
        && validNumber(item.thickness, 0.05, 3), label + '墙材质或厚度无效。');
    } else if (item.kind === 'ground') {
      requireValue(Array.isArray(item.points) && item.points.length <= 512 && item.points.every(point),
        label + '地块顶点超出地图或数量超过 512 个。');
      requireValue(typeof item.terrain === 'string' && Object.hasOwn(terrainTypes, item.terrain), label + '地形无效。');
      for (const key of ['feather','difficult']) if (item[key] !== undefined) requireValue(typeof item[key] === 'boolean',label+'地块属性无效。');
      if(item.effect!==undefined){
        requireValue(item.terrain==='field'&&item.effect&&typeof item.effect==='object'&&!Array.isArray(item.effect),label+'效果配置无效。');
        const rules=fieldRules(item.effect,item.effect.kind);
        requireValue(!rules.untilTokenId,label+'不能在制图时绑定战役棋子。');
      }
      if (item.note !== undefined) requireValue(labelOK(item.note),label+'公开提示无效。');
      if (item.terrain === 'hill' && item.elevation !== undefined) requireValue(item.elevation > 0,label+'山丘高度应大于零。');
      if (item.terrain === 'depression' && item.elevation !== undefined) requireValue(item.elevation < 0,label+'洼地标高应小于零。');
      if (item.terrain === 'pond' && item.elevation !== undefined) requireValue(item.elevation < (item.waterLevel ?? 0),label+'池底必须低于水面。');
      if (item.terrain === 'trigger') {
        const p = item.points;
        requireValue(p.length === 4 && !hasHoles(item) && p.every(([x,y],i) =>
          x === p[(i+1)%4][0] || y === p[(i+1)%4][1]),label+'公开提示区域只支持与网格平行的矩形。');
      }
      if (item.holes !== undefined) requireValue(Array.isArray(item.holes) && item.holes.length < 32,label+'扣除区格式无效。');
      if (item.islands !== undefined) requireValue(Array.isArray(item.islands) && item.islands.length < 64,label+'分区格式无效。');
      if (hasHoles(item)) {
        requireValue(!terrainTypes[item.terrain].category, label+'单个物件须由一条完整轮廓组成。');
        const parts = contours(item);
        requireValue(parts.length <= 64 && parts.every(p => Array.isArray(p) && p.length && p.length <= 32)
          && parts.flat().length <= 96, label+'选区过于复杂，请分区绘制。');
        for (const ring of parts.flat().slice(1)) {
          requireValue(Array.isArray(ring) && ring.length <= 512 && ring.every(point),label+'分区顶点超限或越界。');
          vertices += ring.length;
          const problems = [];
          checkPolygon(ring,label,width,height,problems);
          if (problems.length) throw new Error(problems[0].message);
        }
      }
    } else {
      const host = byId.get(item.wallId);
      requireValue(host?.kind === 'wall' && levelOf(host) === levelOf(item), label + '找不到门窗所在的墙。');
      if(typeof item.open!=='boolean' || !validNumber(item.width,.3,10))
        throw new Error(objectLocation(project,item.id)+'门窗宽度或开关状态无效。');
      const start = item.offset - item.width / 2, end = item.offset + item.width / 2;
      if(!(Number.isFinite(item.offset) && start>=-1e-6 && end<=distance(host.start,host.end)+1e-6))
        throw new Error(objectLocation(project,item.id)+'门窗超出墙端，请移到墙内或减小宽度。');
      const slots = apertures.get(item.wallId) || [];
      slots.push([start, end, item.id]);
      apertures.set(item.wallId, slots);
    }
    const points = outline(item, byId.get(item.wallId), grid);
    vertices += points.length;
    requireValue(vertices <= 16384, '工程轮廓过多，请减少顶点。');
    const errors = [];
    checkPolygon(points, label, width, height, errors);
    if (errors.length) throw new Error(errors[0].message);
    if (hasHoles(item)) verifyRings(contours(item));
  }
  for (const slots of apertures.values()) {
    slots.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < slots.length; i++) {
      requireValue(slots[i][0] >= slots[i - 1][1] - 1e-6, slots[i][2] + ' 与已有门窗重叠。');
    }
  }
  return project;
}

// Edits replace objects. Snapshots share unchanged objects and never include
// active tools, pointer positions, runtime damage or view transforms.
export function editHistory(initial = newProject(), defaults = () => ({})) {
  let current = validateProject(initial), saved = current;
  const past = [], future = [];
  // Geometry edits share image records. Limit distinct images across changes
  // to two project budgets, keeping at least the complete previous snapshot.
  function trimImages() {
    const seen = new Set();
    let size = 0, pixels = 0;
    for (let i=past.length; i>=0; i--) {
      const project = i === past.length ? current : past[i];
      for (const a of project.images || []) {
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        size += a.data.length;
        pixels += pixelCount(a);
      }
      if (size > 2*imageBudget.base64 || pixels > 2*imageBudget.pixels) {
        past.splice(0,i+1);
        break;
      }
    }
  }
  return {
    get project() { return current; },
    get dirty() { return saved !== current; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    markSaved() { saved = current; },
    markRecovered() { saved = null; },
    imageIds() {
      const keep = new Set();
      for (const project of [current,...past,...future]) for (const image of project.images || []) keep.add(image.id);
      return keep;
    },
    apply(change) {
      const next = validateProject({ ...current, ...change });
      if (next.images === current.images && JSON.stringify({ ...next,images:null }) === JSON.stringify({ ...current,images:null })) return;
      past.push(current);
      if (past.length > 80) past.shift();
      future.length = 0;
      const imagesChanged = current.images !== next.images;
      current = next;
      if (imagesChanged) trimImages();
      if (saved !== current && !past.includes(saved)) saved = null;
    },
    undo() { if (past.length) { future.push(current); current = past.pop(); } },
    redo() { if (future.length) { past.push(current); current = future.pop(); } },
    remove(id) { this.apply({ objects: current.objects.filter(item => item.id !== id && item.wallId !== id && item.fixtureId !== id) }); },
    replace(item) { this.apply({ objects: current.objects.map(o => o.id === item.id ? item : o) }); },
    add(...items) { this.apply({ objects: [...current.objects, ...items.map(o => ({...defaults(o),...o}))] }); },
  };
}
