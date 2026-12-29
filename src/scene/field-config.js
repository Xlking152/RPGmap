import { attackAreaToPolygon, pointInPolygon, polygonBounds } from '../engine/geometry.js';
import { merge } from '../engine/damage-space.js';
import { LIGHT_PRESET_SPECS } from '../vision/lighting-model.js';
import { fieldKinds, isWall, fieldTimings } from './field-space.js';

const fail=message=>{throw Object.assign(Error(message),{code:'invalid_field'})};
export const check=(ok,message)=>{if(!ok)fail(message)};
export function number(n,lo,hi,int=false){
  check(Number.isFinite(n)&&n>=lo&&n<=hi&&(!int||Number.isInteger(n)),'请检查持续区域的数值和单位。');
  return n;
}
const flag=(v,fallback=false)=>{check(v===undefined||typeof v==='boolean','开关状态无效。');return v??fallback};
export const pick=(v,choices)=>{check(choices.includes(v),'持续区域选项无效。');return v};
const label=(s,max=48)=>{
  check(typeof s==='string'&&s.trim()&&s.length<=max&&!/[\x00-\x1f]/.test(s),'请输入有效的名称或来源。');
  return s.trim();
};

// Join true-width segment strips and their round joints. A closed contour
// leaves the interior empty. A free polyline never joins its two ends.
export function stroke(points,radius) {
  const pieces=[];
  for(let i=1;i<points.length;i++){
    const [x,y]=points[i-1],[u,v]=points[i],dx=u-x,dy=v-y,d=Math.hypot(dx,dy);
    check(d>1e-7,'墙线中有重复的相邻点。');
    const a=dy*radius/d,b=-dx*radius/d;
    pieces.push([[x+a,y+b],[u+a,v+b],[u-a,v-b],[x-a,y-b],[x+a,y+b]]);
    if(i<points.length-1||points[0][0]===u&&points[0][1]===v)
      pieces.push(attackAreaToPolygon({shape:'circle',origin:{x:u,y:v},radius},{segments:12}));
  }
  return merge(pieces);
}

// Pick guaranteed interior positions, even for rings with holes. Anchors do
// not slide into a different room when a wall is damaged or partially repaired.
function anchors(region,scale,bright) {
  const {minX,minY,maxX,maxY}=polygonBounds(region);
  const vertical=maxY-minY>maxX-minX;
  const span=vertical?maxY-minY:maxX-minX;
  const n=Math.min(3,Math.max(1,Math.ceil(span*scale/Math.max(6,bright*2))));
  const candidates=[];
  for(const [outer] of region){
    for(let i=1;i<outer.length;i++){
      const [x,y]=outer[i-1],[a,b]=outer[i],dx=x-a,dy=y-b;
      if(!dx&&!dy)continue;
      for(const k of [0.1,-0.1,0.001,-0.001]){
        const p=[(x+a)/2+k*dy,(y+b)/2-k*dx];
        if(pointInPolygon(p,region,false)){candidates.push(p);break}
      }
    }
  }
  const result=[];
  for(let i=0;i<n;i++){
    const x=vertical?(minX+maxX)/2:minX+span*(i+.5)/n;
    const y=vertical?minY+span*(i+.5)/n:(minY+maxY)/2;
    const dist=p=>Math.hypot(x-p[0],y-p[1]);
    const p=pointInPolygon([x,y],region,false)?[x,y]:candidates.reduce((a,b)=>!a||dist(b)<dist(a)?b:a,null);
    if(p&&!result.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])*scale<.5))result.push(p);
  }
  check(result.length,'请为狭小选区明确指定灯位。');
  return result;
}

export function fieldLight(v,old,region,scale,redraw) {
  const preset=pick(v.preset??'weak',['weak','normal','strong','custom']);
  const spec=LIGHT_PRESET_SPECS[preset];
  const bright=number(spec?.brightRadiusMeters??v.bright,0,300);
  const dim=number(spec?.dimRadiusMeters??v.dim,Math.max(.1,bright),600);
  const color=v.color??'#ff9a43';
  check(typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color),'灯光颜色无效。');
  const points=v.point?[[number(v.point[0],0,1e7),number(v.point[1],0,1e7)]]:
    !redraw&&(!old?.light?.pinned||!region)&&old?.light?.points||anchors(region,scale,bright);
  if(v.point&&(redraw||!old?.light?.pinned||points[0].some((v,i)=>v!==old.light.points[0][i])))
    check(pointInPolygon(points[0],region),'灯位必须在有效区域内。');
  return {preset,bright,dim,height:number(v.height??1,0,99),color,lit:flag(v.lit,true),points,...(v.point&&{pinned:true})};
}

export function fieldRules(v,kind){
  check(typeof kind==='string'&&Object.hasOwn(fieldKinds,kind),'持续区域类型无效。');
  const wall=isWall(kind),stone=kind==='stoneWall',fire=kind==='fire'||kind==='fireWall';
  const consequence=pick(v.consequence??'none',['none','damage','slip','gm']);
  const when=v.when??['enter'];
  check(Array.isArray(when)&&when.length<=7&&when.every(k=>typeof k==='string'&&Object.hasOwn(fieldTimings,k)),'触发时点无效。');
  check(consequence==='none'||when.length,'请选择至少一个触发时点。');
  const duration=pick(v.duration??'manual',['permanent','manual','rounds','start','end','source','concentration']);
  const rounds=duration==='rounds'?number(v.rounds,1,999,true):null;
  const source=label(v.source??'GM',96);
  return {kind,name:label(v.name??fieldKinds[kind]),height:number(v.height??(wall?3:fire?1.5:.1),.01,120),
    opacity:number(v.opacity??(kind==='waterWall'?.55:.85),.1,1),source,
    ...(kind==='fireWall'&&{heatLeft:number(v.heatLeft??0,0,100),heatRight:number(v.heatRight??0,0,100)}),
    blocksMovement:wall&&flag(v.blocksMovement,stone),blocksVision:wall&&flag(v.blocksVision,stone),
    breakable:flag(v.breakable,true),difficult:flag(v.difficult,kind==='difficult'||kind==='rubble'),
    clearRubble:kind==='rubble'&&flag(v.clearRubble),consequence,
    when:consequence==='none'?[]:[...new Set(when)],frequency:pick(v.frequency??'move',['event','move','round','once']),
    ...(consequence==='damage'&&{amount:number(v.amount,1,1000000,true),
      damageType:pick(v.damageType??'final',['final','fire','cold','acid','electricity','physical'])}),
    ...(consequence==='slip'&&{dc:number(v.dc,1,100,true),save:label(v.save??'反射',32),stop:flag(v.stop,true)}),
    duration,...(rounds&&{rounds}),...(['start','end'].includes(duration)&&{untilTokenId:label(v.untilTokenId,160)})};
}

// Opening fields are detached copies of authored geometry, never running
// timers, past rolls, or actor bindings pulled out of an ongoing encounter.
export function checkFields(fields,opening=false) {
  if(fields===undefined)return;
  check(Array.isArray(fields)&&fields.length<=128,'持续区域数量超限。');
  const ids=new Set(),surfaces=new Set();
  const path=(p,min,n)=>Array.isArray(p)&&p.length>=min&&p.length<=n&&p.every(q=>Array.isArray(q)&&q.length===2&&q.every(v=>Number.isFinite(v)&&Math.abs(v)<1e8));
  for(const f of fields){
    check(f&&typeof f==='object'&&typeof f.id==='string'&&/^env-[a-z0-9-]{1,72}$/i.test(f.id)&&
      typeof f.surface==='string'&&/^env-[a-z0-9-]{1,72}$/i.test(f.surface)&&!ids.has(f.id)&&!surfaces.has(f.surface),'持续区域编号无效或重复。');
    ids.add(f.id);surfaces.add(f.surface);
    label(f.floorId,160);
    number(f.base,-100000,100000);number(f.revision,1,1e9,true);
    check(Array.isArray(f.when)&&Array.isArray(f.rings)&&f.rings.length&&f.rings.length<=96&&
      f.rings.every(r=>path(r,3,2048))&&f.rings.flat().length<=2048,'持续区域轮廓无效。');
    // A running spell and its clock are host data. Opening templates may
    // never supply a timer-only pit, a cast binding or a damage formula.
    if(f.spell){
      check(!opening&&typeof f.spell==='object'&&['fireWall','stoneWall','oil','pit','waterWall','difficult','fire'].includes(f.kind),'法术区域来源无效。');
      label(f.spell.sourceId,200);
      if(f.kind==='pit')check(f.spell.pitEventId==='cut-'+f.id,'临时坑来源无效。');
      if(f.kind==='fireWall'){
        number(f.spell.nearMeters,0,100);number(f.spell.rounds,1,999,true);
        for(const k of ['through','near','far'])label(f.spell.formulas?.[k],80);
      }
    }
    const clock=!opening&&f.kind==='pit';
    if(clock)check(!f.when.length&&!f.light&&!f.difficult&&!f.blocksVision&&!f.blocksMovement,'临时坑不能附带区域效果。');
    const v=fieldRules({untilTokenId:'private',...f},clock?'difficult':f.kind);
    if(opening){
      check(!v.untilTokenId&&v.source===f.source,'地图中的持续区域不能绑定战役角色。');
      check(f.revision===1&&f.surface===f.id&&f.remaining===v.rounds&&
        Object.keys(v).every(k=>JSON.stringify(v[k])===JSON.stringify(f[k])),'地图只能保存完整的开场效果。');
      const keys=new Set([...Object.keys(v),'id','surface','revision','rings','floorId','base','remaining','light',
        ...(isWall(f.kind)?['axis','thickness','scale']:[])]);
      check(Object.keys(f).every(k=>keys.has(k)),'开场效果含有非制图数据。');
    }
    if(v.rounds)number(f.remaining,1,v.rounds,true);
    if(isWall(f.kind)){
      check(path(f.axis,2,512),'墙线无效。');number(f.thickness,.05,20);
      number(f.scale??1,1e-8,1e6);
    }
    if(f.light){
      check(path(f.light.points,1,3),'区域灯位无效。');
      const spec=fieldLight(f.light,f,null,1,false);
      if(opening)check(!f.light.point&&(!f.light.pinned||f.light.points.length===1)&&
        Object.keys(spec).every(k=>spec[k]===f.light[k])&&
        Object.keys(f.light).every(k=>k==='pinned'||Object.hasOwn(spec,k))&&
        f.light.points.every(p=>f.rings.some(r=>pointInPolygon(p,r))),'开场灯位或参数无效。');
      number(f.light.bright,0,300);number(f.light.dim,Math.max(.1,f.light.bright),600);
    }
  }
}
export function openingFields(map) {
  const list=map?.openingFields;
  checkFields(list,true);
  if(!list?.length)return {};
  return {fields:structuredClone(list)};
}

export function resetFields(scene,map) {
  delete scene.fields;
  delete scene.fieldTasks;
  delete scene.fieldClock;
  if(scene.fieldJournal){
    scene.fieldJournal.undo=[];
    scene.fieldJournal.seq++;
  }
  Object.assign(scene,openingFields(map));
}
