// Host only. Merge a precise set of published objects into the design the
// current scene actually uses. Never import unrelated edits from the source.
import { isDeepStrictEqual as equal } from 'node:util';
import { levelOf, storeys, viewOf, views } from './storeys.js';
import { flights } from './flights.js';
import { outline } from './project.js';
import { usedImages } from './composition.js';
import { pointInPolygon } from '../engine/geometry.js';

const classes = {stair:'楼梯',wall:'墙体',door:'门',window:'窗',ground:'地物',light:'灯光',spawn:'出生点'};
const structural = o => ['wall','window','door','stair'].includes(o.kind) ||
  ['roof','slab','platform','bridge'].includes(o.terrain);
const index = source => new Map(source.project.objects.map(o=>[o.id,o]));
const identity = o => o?.buildingId || '';
const sameRoom = (x,y) => !identity(x) || !identity(y) || identity(x) === identity(y);
const itemShape = (o,byId,grid) => outline(o,byId.get(o.wallId),grid);
export const compareVersion = (a,b) => {
  const right=b.split('.').map(Number);
  for (const [i,n] of a.split('.').entries()) if (+n!==right[i]) return +n-right[i];
  return 0;
};

// Two symmetric editions can have exactly the same outline. Distinguish a
// known change in the instance's direction from renumbering a wall's ends.
// Simply linking a previously independent object must never move old damage.
function orientation(current,target,id) {
  const a=current.owners.get(id),b=target.owners.get(id);
  if(!a||!b)return;
  const angle=o=>(o.turn||0)*90+(o.angle||0);
  const mirror=!!a.mirror!==!!b.mirror;
  if(mirror||(angle(b)-angle(a))%360) return {mirror};
}

// Keep the row number independent of paint order, which can change when a
// house is replaced. Number *all* buildings, including unchanged neighbours.
function addresses(current,target) {
  const buildings=new Map();
  for (const layer of [current,target]) {
    const known=new Set(buildings.keys());
    for (const o of layer.project.objects) {
      const key=identity(o);
      if (!key || known.has(key))continue;
      const lot=buildings.get(key)||{x:Infinity,y:Infinity};
      for (const point of o.points||[o.start,o.end,o.at]) if (Array.isArray(point)) {
        lot.x=Math.min(lot.x,point[0]);lot.y=Math.min(lot.y,point[1]);
      }
      buildings.set(key,lot);
    }
  }
  return new Map([...buildings].sort(([,a],[,b])=>a.y-b.y || a.x-b.x).map(([id],i)=>[id,i+1]));
}

export function designDiff(current, target, {scope='stairs', reverse, expected}={}) {
  const base=current.project, next=target.project;
  if (base.id!==next.id || !equal(base.grid,next.grid) || !equal(storeys(base),storeys(next)))
    throw Error('地图编号、网格或楼层基准不同。请在匹配的工程副本上修正。');
  if (!['stairs','structure','all'].includes(scope)) throw Error('请选择修正范围。');
  const before=index(current), after=index(target), expectedById=expected&&index(expected);
  const ordered=reverse ? reverse.ids : [...new Set([...before.keys(),...after.keys()])];
  const changed=new Set(ordered.filter(id=>!equal(before.get(id),after.get(id)) ||
    (before.has(id) && orientation(current,target,id))));
  const adj=new Map([...changed].map(id=>[id,new Set()]));
  const attachments=new Map();
  function join(a,b) {
    if (!changed.has(a)||a===b) return;
    if (!changed.has(b)) {
      if (!attachments.has(a)) attachments.set(a,new Set());
      attachments.get(a).add(b);
      return;
    }
    adj.get(a).add(b);
    adj.get(b).add(a);
  }
  // A wall and its relocated openings, or a flight and the actual landings it
  // touches, are indivisible. A changed shop or unrelated wall stays separate.
  const stores=[base,next].map((project,i)=>{
    const byId=i?after:before;
    const {up}=flights(project);
    const slabs=project.objects.filter(o=>['slab','platform'].includes(o.terrain));
    for (const o of project.objects) {
      for (const parent of [o.wallId,o.fixtureId]) if (parent) {join(o.id,parent);join(parent,o.id)}
      if (o.kind!=='stair') continue;
      for (const slab of slabs) {
        const at=levelOf(slab)===levelOf(o)?o.start:levelOf(slab)===up.get(o.id)?.id?o.end:null;
        if (at && sameRoom(o,slab) && pointInPolygon(at,slab.points)) {
          join(o.id,slab.id);
          join(slab.id,o.id);
        }
      }
    }
    return {byId,up};
  });
  const adopted=current.versions||new Map();
  const order=addresses(current,target);
  const labels=new Map([...views(base),...views(next)].map(f=>[f.id,f.label]));
  const floorsOf=(o,level)=>o.kind==='stair' ? [levelOf(o),level.up.get(o.id)?.id].filter(Boolean) : [viewOf(o)];
  const groups=[],seen=new Set(), skipped=[];
  for (const key of changed) {
    if (seen.has(key)) continue;
    const stack=[key], ids=[], related=new Set();
    while (stack.length) {
      const id=stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);ids.push(id);
      for (const k of adj.get(id)) stack.push(k);
      for (const k of attachments.get(id)||[]) related.add(k);
    }
    ids.sort();
    const objects=ids.map(k=>before.get(k)||after.get(k));
    const stair=objects.find(o=>o.kind==='stair'), wall=objects.find(o=>o.kind==='wall');
    if (!reverse && (scope==='stairs'&&!stair || scope==='structure'&&!objects.some(structural))) {
      skipped.push(...ids);continue;
    }
    const main=stair||wall||objects[0], id=main.id;
    const owner=current.owners.get(id)||target.owners.get(id);
    const building=identity(main)||owner?.id||'';
    const position=order.get(building);
    const name=(position&&order.size>1?'第 '+position+' 栋 · ':'')+(owner?.title||owner?.name||building||'独立地物');
    const actions=[...new Set(objects.map(o=>!before.has(o.id)?'新增':!after.has(o.id)?'移除':'修改'))];
    const group={id,ids,related:[...related],building,name,kind:main.kind,level:viewOf(main),
      label:actions.join('、')+(main.label||classes[main.kind])+(ids.length>1?'等 '+ids.length+' 项':''),
      old:[],next:[],oldFloors:[],nextFloors:[],problems:[]};
    for (const k of ids) {
      const a=before.get(k), b=after.get(k);
      if (a) {group.old.push(itemShape(a,before,base.grid));group.oldFloors.push(floorsOf(a,stores[0]))}
      if (b) {group.next.push(itemShape(b,after,next.grid));group.nextFloors.push(floorsOf(b,stores[1]))}
      // A later edition may deliberately return a fixture to its previous
      // shape. Undo must match the adoption record as well as the geometry.
      const version=adopted.get(k);
      if (reverse && (!equal(a,expectedById.get(k)) || version!==expected.versions?.get(k) ||
          !equal(current.owners.get(k),expected.owners.get(k))))
        group.problems.push('此处已有之后的修正，请先核对后续版本。');
      if (!reverse && version && compareVersion(version,next.version)>=0)
        group.problems.push('该物件已使用相同或更高版本。请提高版本，回退请单独撤回对应修正。');
      if (a && b && (a.kind!==b.kind || levelOf(a)!==levelOf(b) || identity(a)!==identity(b)))
        group.problems.push('物件身份、楼栋或楼层已更改，请在副本中重新关联。');
      if (a?.kind==='stair'||b?.kind==='stair') {
        if (!a || !b || stores[0].up.get(k)?.id!==stores[1].up.get(k)?.id || !stores[1].up.has(k))
          group.problems.push('梯段拆分、改接或失去支撑，请确认两端与楼板关联。');
      }
      if (a?.terrain==='field'||b?.terrain==='field')
        group.problems.push('开场效果请通过环境预设调整，避免重置正在持续的法术。');
      if (a?.backdrop!==b?.backdrop || (b?.backdrop&&!equal(base.backgrounds,next.backgrounds)))
        group.problems.push('底图或标定有变化，请先在副本重新对齐。');
    }
    const touched=new Set([...group.oldFloors.flat(),...group.nextFloors.flat()]);
    const at=[...labels].filter(([level])=>touched.has(level)).map(([,label])=>label);
    if(at.length&&labels.size>1)group.label=at.map(x=>String(x)).join(' – ')+' · '+group.label;
    group.problems=[...new Set(group.problems)];
    groups.push(group);
  }
  groups.sort((a,b)=>(order.get(a.building)??Infinity)-(order.get(b.building)??Infinity));
  return {groups,skipped};
}

export function mergeDesign(current, target, groups, {reverse}={}) {
  const ids=new Set(groups.flatMap(g=>g.ids)), updates=index(target);
  const owners=new Map(current.owners), transforms=Object.create(null);
  // Track the latest approved publication per object, including removals.
  // Undo recovers the preceding version exactly, even in derived scenes.
  const versions=new Map(current.versions);
  for (const id of ids) {
    const owner=target.owners.get(id);
    const version=reverse ? target.versions?.get(id) : target.project.version;
    if(version)versions.set(id,version);else versions.delete(id);
    const transform=orientation(current,target,id);
    if (transform) transforms[id]=transform;
    if (owner) owners.set(id,owner);
    else owners.delete(id);
  }
  const objects=current.project.objects.map(o=>ids.has(o.id)?updates.get(o.id):o).filter(Boolean);
  // Preserve paint order on all untouched layers. Place a new object beside
  // the next surviving neighbour in the source, including on selective undo.
  const live=new Set(objects.map(o=>o.id));
  let anchor=null;
  for (const o of [...updates.values()].reverse()) {
    if (live.has(o.id)) anchor=o.id;
    else if (ids.has(o.id)) {
      objects.splice(anchor?objects.findIndex(e=>e.id===anchor):objects.length,0,o);
      anchor=o.id;
    }
  }
  const project={...current.project,objects};
  project.images=usedImages(project,[...current.project.images,...target.project.images]);
  return {project,owners,transforms,versions};
}
