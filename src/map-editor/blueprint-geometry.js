// Host-side transforms. All anchors, distances and local coordinates are in
// metres. Pixel density and viewport scale never enter the placement matrix.
import { createHash } from 'node:crypto';
import { polygonBounds, pointInPolygon } from '../engine/geometry.js';
import { round, rectangle, distance, alongWall } from './project.js';
import { contours, withContours } from './regions.js';
import { oppositeFlight } from './architecture.js';

export const requireInput=(ok,message)=>{if (!ok) throw new Error(message);};
export const pair=a=>Array.isArray(a) && a.length===2 && a.every(n=>Number.isFinite(n) && Math.abs(n)<=10000);
export const own=(record,id)=>Object.hasOwn(record,id)?record[id]:undefined;
export const unique=list=>[...new Set(list)];
export const byId=list=>new Map(list.map(o=>[o.id,o]));
export const idOK=id=>typeof id==='string' && /^[a-z][a-z0-9-]{0,79}$/.test(id);
export const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function deriveId(...parts) {
  const id=parts.join('-');
  return idOK(id) && id.length<=64 ? id : 'bp-'+fingerprint(parts).slice(0,32);
}

const degrees=t=>t.turn*90+t.angle;
const normalized=n=>round((n%360+360)%360)%360;
const orientation=n=>({turn:Math.floor(normalized(n)/90),angle:round(normalized(n)%90)});
// Quarter-turns can round a coordinate to -0. Persist the same zero that
// survives JSON serialization so an unchanged mirror stays on its version.
const coordinate=value=>{
  const n=round(value);
  return n===0?0:n;
};
export function transform({anchor=[0,0],turn=0,angle=0,mirror=false,scale=1}={}) {
  requireInput(pair(anchor) && [0,1,2,3].includes(turn) && typeof mirror==='boolean'
    && Number.isFinite(angle) && Math.abs(angle)<=360 && Number.isFinite(scale) && scale>=.01 && scale<=100,
  '请检查蓝图锚点、旋转角、镜像和缩放。');
  return {anchor,turn,angle,mirror,scale};
}

export function point(t,xy) {
  const radians=degrees(t)*Math.PI/180, c=Math.cos(radians), s=Math.sin(radians);
  const x=(t.mirror?-1:1)*xy[0], y=xy[1];
  return [coordinate(t.anchor[0]+t.scale*(x*c-y*s)),coordinate(t.anchor[1]+t.scale*(x*s+y*c))];
}

export function inverse(t) {
  const result={...transform(),...orientation(t.mirror?degrees(t):-degrees(t)),mirror:t.mirror,scale:1/t.scale};
  result.anchor=point(result,t.anchor.map(n=>-n));
  return result;
}

export function compose(t,u) {
  return {anchor:point(t,u.anchor),scale:t.scale*u.scale,mirror:t.mirror!==u.mirror,
    ...orientation(degrees(t)+(t.mirror?-1:1)*degrees(u))};
}

export function objectAt(item,t) {
  const p=a=>point(t,a);
  let o={...item};
  if (item.look==='slice' || item.look==='trace') {
    requireInput(!t.mirror && !degrees(t) && t.scale===1,'原图切片只能平移，请先换成可独立旋转的贴图。');
    o.look='slice';
    o.offsetXY=p(item.offsetXY || [0,0]);
  }
  if (o.points) o=withContours(o,contours(o).map(poly=>poly.map(r=>r.map(p))));
  if (o.at) o.at=p(o.at);
  if (o.start) {o.start=p(o.start);o.end=p(o.end);}
  if (o.tileOrigin) o.tileOrigin=p(o.tileOrigin);
  if (o.tileAngle!==undefined || o.texture && (o.points || o.kind==='wall') && (degrees(t)||t.mirror))
    o.tileAngle=normalized(degrees(t)+(t.mirror?180-(o.tileAngle || 0):o.tileAngle || 0));
  if (o.effect?.light?.point) o.effect={...o.effect,light:{...o.effect.light,point:p(o.effect.light.point)}};
  if (t.mirror && o.effect?.kind==='fireWall') {
    const {heatLeft,heatRight,...config}=o.effect;
    if (heatLeft!==undefined) config.heatRight=heatLeft;
    if (heatRight!==undefined) config.heatLeft=heatRight;
    o.effect=config;
  }
  if (t.scale!==1) {
    for (const key of ['offset','width','thickness','trunk','size','returnGap','tileSize']) {
      if (o[key]!==undefined) o[key]=round(o[key]*t.scale);
    }
  }
  return o;
}

export function projected(obj,instance) {
  const reversed=instance.returnFlipped && obj.kind==='stair' && obj.rise==='return';
  const o=objectAt(reversed?oppositeFlight(obj):obj,instance);
  if (instance.targetFloorId && !o.floorId) o.floorId=instance.sourceFloorId;
  if (instance.ungrouped?.includes(obj.id)) delete o.buildingId;
  for (const key of ['id','wallId','fixtureId','floorId','buildingId']) if (o[key]) {
    const table=key==='buildingId'?instance.buildingMap:key==='floorId'?instance.floorMap:instance.mapping;
    const id=own(table,o[key]);
    requireInput(id,instance.name+' 缺少 '+o[key]+' 的对象或楼层对应关系。');
    o[key]=id;
  }
  return o;
}

export const footprint=b=>rectangle(b.bounds.slice(0,2),b.bounds.slice(2));
export function limits(objects,points=[]) {
  const all=[...points];
  for (const o of objects) {
    if (o.points) all.push(...contours(o).flat(2));
    if (o.at) all.push(o.at);
    if (o.start) all.push(o.start,o.end);
  }
  requireInput(all.length && all.every(pair),'蓝图轮廓缺失或坐标无效。');
  const {minX,minY,maxX,maxY}=polygonBounds(all);
  return {width:round(maxX-minX),height:round(maxY-minY),bounds:[minX,minY,maxX,maxY]};
}

// Segment/contour intersections give sorted intervals along the *host's*
// axis. Concave cuts may produce more than one wall with its own openings.
export function intervals(wall,ring) {
  const length=distance(wall.start,wall.end), [x,y]=wall.start;
  const dx=(wall.end[0]-x)/length, dy=(wall.end[1]-y)/length, cuts=[0,length];
  for (let i=0;i<ring.length;i++) {
    const [u,v]=ring[i], [a,b]=ring[(i+1)%ring.length], ex=a-u,ey=b-v;
    const det=dx*ey-dy*ex;
    if (Math.abs(det)<1e-9) continue;
    const t=((u-x)*ey-(v-y)*ex)/det, s=((u-x)*dy-(v-y)*dx)/det;
    if (t>0 && t<length && s>=-1e-8 && s<=1+1e-8) cuts.push(t);
  }
  cuts.sort((a,b)=>a-b);
  const result=[];
  for (let i=1;i<cuts.length;i++) {
    const a=cuts[i-1],b=cuts[i];
    if (b-a<1e-6 || !pointInPolygon(alongWall(wall,(a+b)/2),ring)) continue;
    if (result.length && Math.abs(result.at(-1)[1]-a)<1e-6) result.at(-1)[1]=b;
    else result.push([a,b]);
  }
  return result;
}

const countOK=n=>Number.isInteger(n) && n>=1 && n<=500;
export function layout(bp,req,meters,report) {
  const scale=req.scaleMode==='cells'?meters/bp.meters:1;
  requireInput(['meters','cells'].includes(req.scaleMode ?? 'meters'),'请选择保留实际尺寸或原格数。');
  const base=transform({...req,scale});
  if (scale!==1) report.notes.push(bp.name+' 按格数缩放到 '+round(bp.width*scale)+' × '+round(bp.height*scale)+' 米，规则照明范围不变。');
  const {path,step=[0,0],count=path?500:1,columns=count}=req;
  requireInput(countOK(count) && countOK(columns) && pair(step),'请检查放置数量、列数和间距。');
  if (!path) {
    requireInput(pair(req.anchor),'请选择蓝图放置锚点。');
    return Array.from({length:count},(_,i)=>({...base,anchor:[
      round(base.anchor[0]+(i%columns)*step[0]),round(base.anchor[1]+Math.floor(i/columns)*step[1])]}));
  }
  requireInput(Array.isArray(path) && path.length>=2 && path.length<=256 && path.every(pair),'折线路径无效。');
  const result=[], spacing=req.spacing ?? bp.width*scale;
  requireInput(Number.isFinite(spacing) && spacing>=.05 && spacing<=10000,'沿线间距至少 0.05 米。');
  for (let i=1;i<path.length && result.length<count;i++) {
    const [x,y]=path[i-1],length=distance(path[i-1],path[i]);
    if (length<1e-6) continue;
    const tx=(path[i][0]-x)/length,ty=(path[i][1]-y)/length;
    const axis={...base,anchor:[0,0]};
    const offsets=footprint(bp).map(a=>point(axis,a)[0]);
    const min=Math.min(...offsets), width=Math.max(...offsets)-min;
    const along={...axis,...orientation(Math.atan2(ty,tx)*180/Math.PI+degrees(base))};
    let consumed=0;
    for (let t=0;t+width<=length+1e-6 && result.length<count;t+=spacing) {
      result.push({...along,anchor:[round(x+(t-min)*tx),round(y+(t-min)*ty)],pathIndex:i});
      consumed=t+width;
    }
    if (length-consumed>.001) report.notes.push('折线第 '+i+' 段末保留 '+round(length-consumed)+' 米空位，可使用转角蓝图。');
  }
  return result;
}
