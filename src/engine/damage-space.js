// The ledger belongs to one stable feature, never to the blast polygon. Coordinates
// inside a part are metre offsets, while its centre is a fraction of its host axes.
import { featureToPolygon, normalizePolygonGeometry as multi, polygonArea, polygonBounds,
  polygonDifference, polygonIntersection, polygonUnion } from './geometry.js';

const EPS = 1e-7;
const round = n => Math.round(n * 1e9) / 1e9 + 0; // canonicalise -0 for JSON round trips
const xy = p => Array.isArray(p) ? p : [p.x,p.y];
const sub = ([x,y],[u,v]) => [x-u,y-v];
const dot = ([x,y],[u,v]) => x*u+y*v;
const sum = ([x,y],[u,v]) => [x+u,y+v];
const mul = ([x,y],s) => [x*s+0,y*s+0];
const transform = (shape,fn) => multi(shape).map(poly => poly.map(r => r.map(p => fn(p).map(round))));
export const box = (x,y,X,Y) => [[x,y],[X,y],[X,Y],[x,Y],[x,y]];
export const join = (a,b) => !a?.length ? multi(b) : !b?.length ? multi(a) : polygonUnion(a,b);
export const cut = (a,b) => a?.length && b?.length ? polygonDifference(a,b) : multi(a || []);
export const clip = (a,b) => a?.length && b?.length ? polygonIntersection(a,b) : [];
export const merge = rings => rings.reduce(join,[]);
export const substantial = p => !!p?.length && polygonArea(p)>EPS;
const centre = ({minX,minY,maxX,maxY}) => [(minX+maxX)/2,(minY+maxY)/2];

// Existing floor apertures, navigation and SVG masks consume simple rings. Split
// through an interior hole, never fill it or send an inner ring as a second hit.
export function simpleRings(shape) {
  const result = [], queue = multi(shape);
  let steps = 0;
  while (queue.length) {
    const poly = queue.pop();
    if (!substantial(poly)) continue;
    if (++steps>8192) throw Error('轮廓过于复杂，请分区处理。');
    if (poly.length===1 && poly[0].length<=513) { result.push(poly[0]); continue; }
    const {minX,minY,maxX,maxY} = polygonBounds(poly);
    const [x,y] = centre(polygonBounds(poly[1] || poly[0]));
    const vertical = maxX-minX >= maxY-minY;
    const sides = vertical ? [box(minX-1,minY-1,x,maxY+1),box(x,minY-1,maxX+1,maxY+1)]
      : [box(minX-1,minY-1,maxX+1,y),box(minX-1,y,maxX+1,maxY+1)];
    for (const side of sides) queue.push(...clip(poly,side));
  }
  return result;
}

// A supplied directed axis is authoritative for walls with remapped endpoints.
// Otherwise use the first longest edge. Winding changes alone do not mirror damage.
export function damageFrame(feature, metersPerUnit=1, {axis,mirror=false}={}) {
  const shape=featureToPolygon(feature), ring=multi(shape)[0]?.[0];
  if (!Number.isFinite(metersPerUnit) || !(metersPerUnit>0) || !ring?.length) throw Error('损伤定位需要有效轮廓和比例。');
  let v=axis ? sub(xy(axis[1]),xy(axis[0])) : [0,0];
  let edge;
  if (!axis) for(let i=1;i<ring.length;i++) {
    const d=sub(ring[i],ring[i-1]);
    if (Math.hypot(...d)>Math.hypot(...v)+EPS) { v=d; edge=i-1; }
  }
  const length=Math.hypot(...v);
  if (!Number.isFinite(length) || !(length>EPS)) throw Error('长度为零，无法定位损伤。');
  const u=mul(v,1/length), n=mul([-u[1],u[0]],mirror?-1:1);
  const b=polygonBounds(transform(shape,p=>[dot(p,u),dot(p,n)]));
  const origin=sum(mul(u,b.minX),mul(n,b.minY));
  const w=round((b.maxX-b.minX)*metersPerUnit),h=round((b.maxY-b.minY)*metersPerUnit);
  if (!(w>EPS && h>EPS)) throw Error('构件没有可用的宽度或厚度。');
  return {origin,u,n,w,h,scale:metersPerUnit,...(edge !== undefined ? {edge} : {})};
}

export function localGeometry(frame,shape) {
  return transform(shape,p=>{
    const v=mul(sub(p,frame.origin),frame.scale);
    return [dot(v,frame.u),dot(v,frame.n)];
  });
}
export function worldGeometry(frame,shape) {
  return transform(shape,([x,y])=>sum(frame.origin,mul(sum(mul(frame.u,x),mul(frame.n,y)),1/frame.scale)));
}
const anchored = (frame,p) => [frame.w*p.u,frame.h*p.v];
const shift = (shape,x,y=0) => transform(shape,([a,b])=>[a+x,b+y]);
function storePiece(frame,geometry,parent) {
  const at = parent ? anchored(frame,parent) : centre(polygonBounds(geometry));
  const {minY,maxY}=polygonBounds(geometry);
  return {u:parent?.u ?? at[0]/frame.w,v:parent?.v ?? at[1]/frame.h,
    ...(parent?.key ? {key:parent.key} : {}),
    ...(minY<=EPS && maxY>=frame.h-EPS ? {through:frame.h} : {}),
    shape:shift(geometry,-at[0],-at[1])};
}
function unpack(frame,p) {
  const [cx,cy]=anchored(frame,p);
  const sy=p.through ? frame.h/p.through : 1;
  return transform(p.shape,([x,y])=>[cx+x,cy+y*sy]);
}

export function createDamageLedger() {return {parts:[],seams:[]};}

// Project from the stored originals each time. A temporary shift or trim during a
// resize must never become a new anchor, cost, hit, or repair.
function project(frame,ledger,host) {
  const seams=ledger.seams.map(s=>({...s,geometry:unpack(frame,s)}));
  const conflicts=[];
  for(const seam of seams) if(substantial(cut(seam.geometry,host))) conflicts.push('补墙超出构件范围');
  const parts=ledger.parts.map(p=>{
    const raw=unpack(frame,p),b=polygonBounds(raw);
    let lo=-Infinity,hi=Infinity;
    for(const s of seams) {
      if(s.partial)continue;
      const edge=polygonBounds(s.geometry);
      if (edge.minY>=b.maxY-EPS || edge.maxY<=b.minY+EPS) continue;
      if(s.left.includes(p.key)) hi=Math.min(hi,edge.minX-b.maxX);
      if(s.right.includes(p.key)) lo=Math.max(lo,edge.maxX-b.minX);
    }
    if(lo>hi+EPS) conflicts.push('两处修补间的空间不足');
    const offset=Math.max(lo,Math.min(hi,0));
    let geometry=clip(shift(raw,offset),host);
    // A partial patch has no separating force on the rest of the opening.
    // Reserve only the actual patch and only against the pre-existing hits.
    for(const s of seams)if(s.partial&&(s.left.includes(p.key)||s.right.includes(p.key))){
      geometry=cut(geometry,s.geometry);
    }
    return {...p,offset,geometry};
  });
  return {parts,seams,conflicts};
}

function reverseLedger(ledger) {
  // Reversing the directed segment also reverses its normal.
  const flip=p=>({...p,u:1-p.u,v:1-p.v,shape:transform(p.shape,([x,y])=>[-x,-y])});
  return {parts:ledger.parts.map(flip),seams:ledger.seams.map(s=>({...flip(s),left:s.right,right:s.left}))};
}

export function locateDamage(frame,ledger,outline,{reverse=false,obstacles=[]}={}) {
  const host=localGeometry(frame,outline);
  if (reverse) ledger=reverseLedger(ledger);
  const {parts,seams,conflicts}=project(frame,ledger,host);
  for(const s of seams) for(const block of obstacles) {
    if(substantial(clip(s.geometry,localGeometry(frame,block)))) conflicts.push('补墙与门窗或占位冲突');
  }
  const geometry=worldGeometry(frame,merge(parts.map(p=>p.geometry)));
  return {geometry,regions:simpleRings(geometry),conflicts:[...new Set(conflicts)]};
}

export function addDamage(frame,ledger,outline,hit,key) {
  const host=localGeometry(frame,outline);
  const region=clip(host,localGeometry(frame,hit));
  if(!substantial(region)) return ledger;
  const parts=region.map(poly=>({...storePiece(frame,poly),key}));
  const seams=ledger.seams.flatMap(s=>{
    const block=unpack(frame,s);
    if(!substantial(clip(block,region)))return [s];
    return cut(block,region).map(p=>({...storePiece(frame,p,s),left:s.left,right:s.right,
      ...(s.partial?{partial:true}:{})}));
  });
  return {parts:[...ledger.parts,...parts],seams};
}

// Decide ownership on the union seen at construction time. If the repair
// creates two separate mouths, shared strips belong to their surviving side
// exactly once, not independently to every overlapping original.
export function mendDamage(frame,ledger,outline,repair) {
  const host=localGeometry(frame,outline),patch=localGeometry(frame,repair);
  const {parts}=project(frame,ledger,host);
  const joined=merge(parts.map(p=>p.geometry)),fixed=clip(joined,patch);
  if(!substantial(fixed)) return {ledger,area:0};
  const seams=ledger.seams.slice();
  const affected=new Set(), replacements=new Map();
  function retain(p,geometry){
    replacements.set(p,join(replacements.get(p),shift(geometry,-p.offset)));
  }
  const shared=parts.filter(p=>substantial(clip(p.geometry,fixed)));
  for(const old of joined) {
    const material=clip(old,fixed);
    if(!substantial(material))continue;
    const sources=shared.filter(p=>substantial(clip(p.geometry,material)));
    if(sources.length<2)continue;
    let remain=cut(old,material);
    const partial=remain.length<2;
    if(partial){
      // Splitting just the repaired band gives the surviving left/right lips
      // one owner each. The unpatched portion above or below stays open.
      const {minY,maxY}=polygonBounds(material);
      const band=box(-1,minY,frame.w+1,maxY);
      remain=clip(remain,band);
      if(remain.length<2)continue;
      for(const p of sources)retain(p,cut(p.geometry,band));
    }
    const split=[];
    for(const poly of remain) {
      const candidates=sources.map(p=>({p,overlap:clip(poly,p.geometry)}))
        .filter(q=>substantial(q.overlap)).sort((a,b)=>polygonArea(b.overlap)-polygonArea(a.overlap));
      let unclaimed=multi(poly);
      for(const {p} of candidates) {
        const geometry=clip(p.geometry,unclaimed);
        if(!substantial(geometry))continue;
        split.push({p,geometry});
        unclaimed=cut(unclaimed,geometry);
      }
    }
    for(const p of sources)affected.add(p);
    for(const {p,geometry} of split)retain(p,geometry);
    for(const block of material) {
      const b=polygonBounds(block);
      const side=left=>[...new Set(split.filter(q=>{
        const edge=polygonBounds(q.geometry);
        return left ? edge.maxX<=b.minX+EPS : edge.minX>=b.maxX-EPS;
      }).map(q=>q.p.key))];
      const left=side(true),right=side(false);
      if(left.length && right.length && !left.some(k=>right.includes(k))) {
        seams.push({...storePiece(frame,block),left,right,...(partial?{partial:true}:{})});
      }
    }
  }
  const output=parts.flatMap((p,i)=>{
    if(!shared.includes(p))return [ledger.parts[i]];
    // A repair can only assign material visible on this revision. Rejoin the
    // clipped ends to their original mouths before storing them, so a later
    // extension does not lose material or move fragments separately.
    const original=unpack(frame,p);
    const left=affected.has(p)
      ?join(cut(original,shift(host,-p.offset)),replacements.get(p)||[])
      :cut(original,shift(clip(p.geometry,fixed),-p.offset));
    return left.map(poly=>storePiece(frame,poly,p));
  });
  const keys=new Set(output.map(p=>p.key));
  return {ledger:{parts:output,seams:seams.filter(s=>s.left.some(k=>keys.has(k))&&s.right.some(k=>keys.has(k)))},
    area:polygonArea(fixed)};
}

// Use only for an explicit crop, split or join of corresponding sections.
// An extension is never a scale operation. New matter starts intact.
export function cropDamage(from,ledger,to,retainedOutline) {
  const projectPart=p=>clip(worldGeometry(from,unpack(from,p)),retainedOutline)
    .map(poly=>storePiece(to,localGeometry(to,poly),{...p,...relativeAnchor(p)}));
  function relativeAnchor(p) {
    const [a,b]=anchored(from,p);
    const v=mul(sub(sum(from.origin,mul(sum(mul(from.u,a),mul(from.n,b)),1/from.scale)),to.origin),to.scale);
    return {u:dot(v,to.u)/to.w,v:dot(v,to.n)/to.h};
  }
  return {parts:ledger.parts.flatMap(projectPart),seams:ledger.seams.flatMap(s=>projectPart(s)
    .map(p=>({...p,left:s.left,right:s.right,...(s.partial?{partial:true}:{})})))};
}

// Project the effective damage for one identified object. This is a pure design
// preview, never a write or a rerun of the attack. Keep the original directed
// edge even when shortening a wall below its thickness changes its longest edge.
export function reframeDamage(item,anchor,outline,metersPerUnit=1,options={}) {
  const {axis,reverse=false,mirror=false,retained,obstacles=[]}=options;
  const next=featureToPolygon(outline);
  if(item.id!==anchor?.id || !anchor.frame || !anchor.ledger)
    return {conflicts:['缺少可核对的损伤定位记录']};
  const {frame,ledger}=anchor, edge=frame.edge;
  const ring=multi(next)[0]?.[0];
  const directed=axis || (ring?.[edge+1] ? [ring[edge],ring[edge+1]] : null);
  const target=damageFrame(next,metersPerUnit,{axis:directed,mirror});
  if(edge!==undefined&&!axis)target.edge=edge;
  const adapt=source=>retained ? cropDamage(frame,source,target,retained)
    : reverse ? reverseLedger(source) : source;
  const moved=adapt(ledger);
  const projection=locateDamage(target,moved,next,{obstacles});
  // A non-current snapshot may describe a divider already destroyed later.
  // Keep its projected state for linear undo, with the unresolved constraint.
  if(projection.conflicts.length&&!options.historical)return {conflicts:projection.conflicts};
  const whole=item.whole&&!retained;
  const rings=whole ? simpleRings(next) : projection.regions;
  const marks=(item.marks||[]).flatMap(m=>{
    const piece=storePiece(frame,localGeometry(frame,m.polygon));
    const paint=adapt({parts:[piece],seams:[]});
    return locateDamage(target,paint,next).regions.map(polygon=>({grade:m.grade,polygon}));
  });
  // Explicit whole removal stays whole on the new outline. Complete local
  // coverage from several openings must remain a set of local openings.
  const nextLedger=whole ? addDamage(target,createDamageLedger(),next,next,moved.parts[0]?.key || item.id) : moved;
  return {conflicts:projection.conflicts,item:{...item,rings,whole:!!whole,marks},
    anchor:{...anchor,frame:target,ledger:nextLedger}};
}
