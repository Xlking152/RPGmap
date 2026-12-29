// Authoring only. A plan is an immutable candidate. Applying the entire patch
// once gives add/remove/rebind/renumber a single undo record.
import { validateProject, newId, round, translate, distance, isOpening } from './project.js';
import { levelOf, levels, floorName, gridPoint } from './storeys.js';
import { objectLabel } from './objects.js';
import { contours, withContours } from './regions.js';
import { polygonBounds, pointInPolygon, intersectionArea, boundsOverlap } from '../engine/geometry.js';

const fail = message => { throw new Error(message); };
const integer = (n,min,max) => Number.isInteger(n) && n>=min && n<=max;
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const slab = o => o?.terrain === 'slab';
const key = o => o.wallId || o.fixtureId;
const differences = (a,b) => !b ? ['删除'] :
  [...new Set([...Object.keys(a),...Object.keys(b)])].filter(k => !equal(a[k],b[k]));
const find = (p,id) => p.objects.find(o => o.id === id);

function rotate(item, center, turn) {
  if (!turn || isOpening(item.kind)) return item;
  if (item.look === 'slice' || item.look === 'trace') fail('请先将原图切片换为可旋转的素材。');
  const [cx,cy] = center;
  function point([x,y]) {
    for (let i=0;i<turn;i++) [x,y] = [cx+cy-y,cy+x-cx];
    return [round(x),round(y)];
  }
  const o = item.texture && (item.kind==='ground' || item.kind==='wall') ? { ...item, tileAngle:((item.tileAngle || 0)+turn*90)%360,
    ...(item.tileOrigin ? {tileOrigin:point(item.tileOrigin)} : {}) } : item;
  if (o.at) return { ...o, at:point(o.at) };
  if (o.start) return { ...o, start:point(o.start), end:point(o.end) };
  return withContours(o,contours(o).map(poly => poly.map(ring => ring.map(point))));
}

function pivot(points) {
  const b = polygonBounds(points);
  return [(b.minX+b.maxX)/2,(b.minY+b.maxY)/2];
}

function contains(s,o) {
  if (key(o)) return false;
  if (slab(o) || o.terrain === 'roof') return pointInPolygon(pivot(o.points),s.points)
    || intersectionArea(o.points,s.points) > .001;
  const points = o.at ? [o.at] : o.points || [o.start,o.end];
  return points.every(p => pointInPolygon(p,s.points));
}

// Membership is captured on first use. Unassigned furniture or partitions
// added later inside the footprint are picked up on the next preview.
function members(p,s,kind,extra) {
  const group = s.buildingId || s.id;
  const ids = new Set([s.id]);
  for (const o of p.objects) {
    if (o.kind === 'spawn' || o.terrain === 'trigger' || o.terrain === 'ruinZone') continue;
    if (kind === 'floor' && (levelOf(o) !== levelOf(s) || o.terrain === 'roof')) continue;
    if (o.buildingId && o.buildingId !== group) continue;
    if (o.buildingId === group || extra?.has(o.id) || contains(s,o)) ids.add(o.id);
  }
  for (const o of p.objects) if (ids.has(key(o))) ids.add(o.id);
  const list = [];
  p.objects = p.objects.map(o => {
    if (!ids.has(o.id)) return o;
    const marked = o.buildingId === group ? o : {...o,buildingId:group};
    list.push(marked);
    return marked;
  });
  return list;
}

function overlaps(p,item,ignore) {
  const b = polygonBounds(item.points);
  return p.objects.find(o => slab(o) && !ignore?.has(o.id) && levelOf(o) === levelOf(item)
    && boundsOverlap(b,polygonBounds(o.points)) && intersectionArea(item.points,o.points)>1e-5);
}

export function oppositeFlight(o) {
  const side = (o.width + (o.returnGap ?? .3))/distance(o.start,o.end);
  return translate({...o,start:o.end,end:o.start},
    [(o.end[1]-o.start[1])*side,(o.start[0]-o.end[0])*side]);
}

function expected(p,s,link,list) {
  const ids = new Map(link.entries.map(e => [e.source,e.base.id]));
  for (const o of list) if (!ids.has(o.id)) ids.set(o.id,newId(o.kind));
  const floor = link.kind === 'floor';
  const repeat = floor && (p.floors.find(f => f.id === link.floorId).n -
    p.floors.find(f => f.id === levelOf(s)).n)%2;
  return list.map(o => {
    const base = { ...o,id:ids.get(o.id),buildingId:floor ? s.buildingId || s.id : link.id };
    if (floor) base.floorId = link.floorId;
    delete base.locked;
    if (o.wallId) base.wallId = ids.get(o.wallId);
    if (o.fixtureId) base.fixtureId = ids.get(o.fixtureId);
    if (repeat && o.kind === 'stair' && o.rise === 'return') {
      Object.assign(base,oppositeFlight(base));
    }
    if (o.look === 'trace') base.look = 'slice';
    const copy = rotate(base,link.center,link.turn);
    return { source:o.id,base:o.wallId ? copy : translate(copy,link.delta) };
  });
}

// Compare against the last *transformed* master, field by field. A missing
// instance is a tombstone. Snapshot values are never executed or exported.
function merge(p,link,next,req,report) {
  const previous = new Map(link.entries.map(e => [e.source,e.base]));
  const current = new Map(p.objects.map(o => [o.id,o]));
  const updates = new Map(), retained = [], removed = new Set(), records = [];
  for (const e of next) {
    const before = previous.get(e.source), base = e.base, item = current.get(base.id);
    previous.delete(e.source);
    let value = base;
    if (before) {
      const diff = differences(before,item);
      const reset = req.action === 'reset' && req.objectId === before.id;
      if (diff.length && (!reset || item?.locked)) {
        report.changes.push({ linkId:link.id, name:link.name, id:base.id, floorId:levelOf(base),
          label:base.label || objectLabel(base), fields:diff });
        if (!item) { records.push(e); continue; }
        value = {...base};
        for (const k of diff) {
          if (Object.hasOwn(item,k)) value[k] = item[k];
          else delete value[k];
        }
        if (item.locked) value = item;
      }
    }
    if (!equal(item,value)) report.changed++;
    updates.set(value.id,value);
    records.push(e);
  }
  for (const base of previous.values()) {
    const item = current.get(base.id);
    if (!item) continue;
    if (differences(base,item).length || p.objects.some(o => key(o) === base.id &&
        (!link.entries.some(e => e.base.id === o.id) || differences(link.entries.find(e => e.base.id === o.id).base,o).length))) {
      retained.push(item.id);
    } else removed.add(item.id);
  }
  // Deleting an inherited wall suppresses later additions bound to that wall.
  for (const [id,value] of updates) {
    const host = key(value);
    if (host && !updates.has(host) && (!current.has(host) || removed.has(host))) {
      if (req.action === 'reset' && id === req.objectId) fail('请先恢复门窗或灯光的宿主。');
      updates.delete(id);
      removed.add(id);
    }
  }
  if (retained.length) report.notes.push(link.name+' 保留 '+retained.length+' 个已单改的旧物件。');
  report.changed += removed.size;
  const fresh = [...updates.values()].filter(o => !current.has(o.id));
  p.objects = p.objects.filter(o => !removed.has(o.id)).map(o => updates.get(o.id) || o).concat(fresh);
  link.entries = records;
}

function addCopy(p,s,req,list,link,report) {
  const entries = expected(p,s,link,list);
  if (p.objects.length + entries.length > 2000) fail('生成后将超过 2,000 个对象，请缩小批量范围。');
  for (const {base} of entries) if (slab(base)) {
    const hit = overlaps(p,base);
    if (hit) fail(link.name+' 与已有楼板 '+(hit.label || hit.id)+' 重叠，请调整位置或间距。');
  }
  link.entries = entries;
  if (req.linked !== false) p.links.push(link);
  p.objects.push(...entries.map(e => e.base));
  report.changed += entries.length;
  report.added.push({ name:link.name, id:link.id,
    slabId:entries.find(e => e.source === s.id).base.id, count:entries.length });
}

function linkFor(s,kind,name) {
  return { id:newId('link'), kind, source:s.id, name, center:pivot(s.points), turn:0, delta:[0,0], entries:[] };
}
function newFloor(n,height) {
  return { id:newId('floor'),n,height };
}

function cover(p,s) {
  const group = s.buildingId || s.id;
  const tops = p.objects.filter(o => slab(o) && o.buildingId === group);
  const highest = levels(p).reverse().find(f => tops.some(o => levelOf(o) === f.id));
  if (!highest || highest.n<1) return;
  const existing = p.objects.find(o => o.terrain === 'roof' && (o.buildingId === group ||
    !o.buildingId && contains(s,o)));
  if (existing) {
    p.objects = p.objects.map(o => o !== existing ? o : {...o,buildingId:group,floorId:highest.id});
    return;
  }
  p.objects.push({id:newId('roof'), kind:'ground',terrain:'roof',points:tops.find(o => levelOf(o)===highest.id).points,
    buildingId:group,floorId:highest.id});
}

function generate(p,s,req,report) {
  const from = p.floors.find(f => f.id === levelOf(s));
  const {first,last} = req;
  if (!integer(first,-63,64) || !integer(last,first,64) || first<=from.n && last>=from.n)
    fail('请选择不含来源层的连续目标楼层。');
  const list = members(p,s,'floor',new Set(req.ids));
  for (let n=first; n<=last; n++) {
    let f = p.floors.find(l => l.n === n);
    if (f && overlaps(p,{...s,floorId:f.id})) {
      report.skipped.push(f.name || floorName(n));
      continue;
    }
    if (!f) p.floors.push(f = newFloor(n,req.height ?? from.height));
    addCopy(p,s,req,list,{ ...linkFor(s,'floor',f.name || floorName(n)), floorId:f.id },report);
  }
  if (req.roof !== false && last>1) cover(p,s);
}

function duplicate(p,s,req,report) {
  const {count=1,columns=count,step=[0,0],turn=0} = req;
  if (!integer(count,1,100) || !integer(columns,1,100) || !integer(turn,0,3)
    || !Array.isArray(step) || step.length!==2 || !step.every(Number.isFinite)) fail('请输入有效的户数、列数、方向与间距。');
  const list = members(p,s,'building',new Set(req.ids));
  const index = p.links.filter(l => l.kind === 'building').length;
  const gap = polygonBounds(s.points);
  report.notes.push('横向净距约 '+round(Math.abs(step[0])-(turn%2 ? gap.maxY-gap.minY : gap.maxX-gap.minX))+' 米，按楼板外框估算。');
  for (let i=0;i<count;i++) {
    const link = linkFor(s,'building',(req.name || '第')+(index+i+1)+' 栋');
    const delta = step[0] ? [(1+i%columns)*step[0],Math.floor(i/columns)*step[1]] : [0,(i+1)*step[1]];
    link.delta = (req.gridAxes ? gridPoint(delta,p.grid,false,true) : delta).map(round);
    link.turn = turn;
    addCopy(p,s,req,list,link,report);
  }
}

// Renumbering flips the hand of existing switchbacks. Rebase the inherited
// geometry only. Editing a storey must not silently sync unrelated fields.
function realign(p,previous,report) {
  const ranks = new Map(p.floors.map(f => [f.id,f.n]));
  const byId = new Map(p.objects.map(o => [o.id,o]));
  const flipped = new Set();
  for (const link of p.links) {
    const from = levelOf(byId.get(link.source));
    const moved = id => !!((previous.get(id)-ranks.get(id))%2);
    link.entries = link.entries.map(e => {
      const {base,source} = e;
      if (base.kind!=='stair' || base.rise!=='return') return e;
      const reverse = link.kind==='floor' && moved(from)!==moved(link.floorId);
      if (reverse===flipped.has(source)) return e;
      const next = oppositeFlight(base);
      const item = byId.get(base.id);
      const hand = differences(base,item).some(k => ['start','end','rise','width','returnGap'].includes(k));
      if (item && !hand && !item.locked) {
        byId.set(item.id,{...item,start:next.start,end:next.end});
        report.changed++;
        flipped.add(item.id);
      } else if (item) report.notes.push(link.name+' 保留手改梯段，请核对平台。');
      return {source,base:next};
    });
  }
  p.objects = p.objects.map(o => byId.get(o.id));
}

function insertStorey(p,floor,added,req,report) {
  const buildings = p.links.filter(l => l.kind==='building');
  const parents = new Map(buildings.flatMap(l => l.entries.map(e => [e.base.id,e.source])));
  const sources = p.objects.filter(o => slab(o) && levelOf(o)===floor.id);
  const roots = new Set(sources.map(s => s.id)), seen = new Set();
  for (const s of sources) {
    const group = s.buildingId || s.id;
    if (seen.has(group) || roots.has(parents.get(s.id))) continue;
    seen.add(group);
    const list = members(p,s,'floor');
    addCopy(p,s,req,list,{ ...linkFor(s,'floor',floorName(added.n)), floorId:added.id },report);
  }
  // A linked house inherits the new floor from the inserted master floor.
  // Giving it its own second floor link would duplicate it on the next sync.
  for (const link of buildings) {
    const s = find(p,link.source);
    if (!slab(s)) continue;
    const list = p.objects.filter(o => levelOf(o)===added.id && o.buildingId===(s.buildingId || s.id));
    if (!list.length) continue;
    const entries = expected(p,s,link,list);
    for (const {base} of entries) if (slab(base) && overlaps(p,base)) fail(link.name+' 新层与已有楼板重叠。');
    link.entries = [...link.entries,...entries];
    p.objects.push(...entries.map(e => e.base));
    report.changed += entries.length;
  }
  if (added.n>1) for (const s of sources) {
    if (p.objects.some(o => o.terrain==='roof' && o.buildingId===(s.buildingId || s.id))) cover(p,s);
  }
}

function rearrange(p,req,report) {
  const floor = p.floors.find(f => f.id === req.floorId);
  const previous = new Map(p.floors.map(f => [f.id,f.n]));
  if (!floor) fail('请先选择楼层。');
  if (req.action === 'rename') {
    if (req.name) floor.name = req.name;
    else delete floor.name;
    floor.height = req.height;
    report.changed++;
    for (const l of p.links) if (l.floorId===floor.id) l.name=floor.name || floorName(floor.n);
    return;
  }
  const n = floor.n;
  if (req.action === 'delete') {
    if (n === 1) fail('地表层不能删除。');
    const same = o => levelOf(o) === floor.id;
    const doomed = new Set(p.objects.filter(o => same(o) && o.terrain !== 'roof').map(o => o.id));
    if (p.objects.some(o => doomed.has(o.id) && o.locked) || p.backgrounds?.some(same))
      fail('本层有锁定对象或底图，请先解锁或移除底图。');
    const roofs = p.objects.filter(o => o.terrain === 'roof' && same(o));
    p.objects = p.objects.filter(o => !doomed.has(o.id));
    p.floors = p.floors.filter(f => f !== floor);
    for (const roof of roofs) {
      const top = levels(p).reverse().find(f => f.n >= 1 && p.objects.some(o => slab(o) &&
        levelOf(o)===f.id && o.buildingId===roof.buildingId));
      p.objects = top ? p.objects.map(o => o===roof ? {...roof,floorId:top.id} : o) : p.objects.filter(o => o!==roof);
    }
    p.links = p.links.filter(l => l.floorId !== floor.id && !doomed.has(l.source));
    for (const l of p.links) l.entries = l.entries.filter(e => !doomed.has(e.source) && !doomed.has(e.base.id));
    for (const f of p.floors) {
      if (n>1 && f.n>n) f.n--;
      if (n<1 && f.n<n) f.n++;
    }
    report.changed += doomed.size;
    realign(p,previous,report);
  } else {
    const below = req.below;
    const at = below ? n : n+1;
    for (const f of p.floors) {
      if (at>1 && f.n>=at) f.n++;
      if (at<=1 && f.n<at) f.n--;
    }
    const added = newFloor(at>1 ? at : at-1,req.height ?? floor.height);
    realign(p,previous,report);
    p.floors.push(added);
    insertStorey(p,floor,added,req,report);
  }
  const roofs = new Map(p.objects.filter(o => o.terrain==='roof').map(o => [o.id,o]));
  for (const link of p.links) if (link.kind==='building') link.entries = link.entries.map(e =>
    roofs.has(e.base.id) ? {...e,base:{...e.base,floorId:levelOf(roofs.get(e.base.id))}} : e);
  for (const l of p.links) if (l.kind==='floor') {
    const f = p.floors.find(f => f.id===l.floorId);
    l.name = f.name || floorName(f.n);
  }
}

function synchronise(p,req,report) {
  const targets = p.links.filter(l => !req.linkId || l.id===req.linkId);
  if (!targets.length) fail('没有匹配的关联。');
  if (req.action==='unlink') {
    if (!req.linkId) fail('请选择要独立的那一户或楼层。');
    p.links = p.links.filter(l => l.id!==req.linkId);
    report.notes.push(targets[0].name+' 将保留当前内容，停止跟随更新。');
    return;
  }
  // A newly inserted standard floor may be recorded after the buildings
  // copying it. Apply parents before children in the same preview.
  const byId = new Map(p.objects.map(o => [o.id,o]));
  const owner = new Map(targets.flatMap(l => l.entries.map(e => [e.base.id,l])));
  const ordered = new Set(), visiting = new Set();
  const visit = link => {
    if (!link || ordered.has(link)) return;
    if (visiting.has(link)) fail('建筑关联存在循环。');
    visiting.add(link);
    visit(owner.get(link.source));
    if (link.kind==='building') {
      const s = byId.get(link.source);
      if (s) for (const other of targets) {
        const src = byId.get(other.source);
        if (other.kind==='floor' && src && (src.buildingId || src.id)===(s.buildingId || s.id)) visit(other);
      }
    }
    visiting.delete(link);
    ordered.add(link);
  };
  targets.forEach(visit);
  for (const link of ordered) {
    const s = find(p,link.source);
    if (!slab(s)) {
      report.notes.push(link.name+' 的母版楼板已移除，保留原样。');
      continue;
    }
    const list = members(p,s,link.kind);
    if (req.action === 'turn') {
      if (!req.linkId || link.kind!=='building') fail('请选择一栋关联建筑。');
      const target = find(p,link.entries.find(e=>e.source===s.id)?.base.id);
      if (slab(target)) members(p,target,'building');
      const ids = new Set(link.entries.map(e => e.base.id));
      const center = link.center.map((v,i) => v+link.delta[i]);
      const apply = o => rotate(o,center,1);
      link.turn = (link.turn+1)%4;
      link.entries = link.entries.map(e => ({...e,base:apply(e.base)}));
      p.objects = p.objects.map(o => {
        if (!ids.has(o.id) && o.buildingId!==link.id) return o;
        if (o.locked) fail('楼栋含锁定物件，请先解锁。');
        report.changed++;
        return apply(o);
      });
    } else {
      merge(p,link,expected(p,s,link,list),req,report);
    }
    for (const o of p.objects) if (slab(o) && link.entries.some(e => e.base.id===o.id) &&
        overlaps(p,o,new Set([o.id]))) fail(link.name+' 的占地与同层楼板冲突。');
  }
}

export function planProject(input,req) {
  validateProject(input);
  const p = { ...input, objects:[...input.objects], floors:levels(input).map(({id,name,height,n}) =>
    ({ id,n,height,...(name ? {name} : {}) })), links:(input.links || []).map(l => ({...l})) };
  const report = { notes:[],added:[],skipped:[],changes:[],changed:0 };
  const {action} = req;
  if (['generate','copy','roof'].includes(action)) {
    const s = find(p,req.source);
    if (!slab(s)) fail('先在来源层画出或选中一块楼板，明确建筑范围。');
    if (action==='generate') generate(p,s,req,report);
    if (action==='copy') duplicate(p,s,req,report);
    if (action==='roof') { members(p,s,'floor'); cover(p,s); }
  } else if (['insert','delete','rename'].includes(action)) rearrange(p,req,report);
  else if (['sync','reset','unlink','turn'].includes(action)) synchronise(p,req,report);
  else fail('未知的建筑操作。');
  validateProject(p);
  const {objects,floors,links} = p;
  return { patch:{objects,floors,links}, report };
}
