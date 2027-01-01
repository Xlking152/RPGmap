import { mapArt, materialImages } from '../render/map-art.js';
import { listRoofAutoHideZones } from '../engine/floors.js';
import { polygonBounds } from '../engine/geometry.js';
import { cut, merge } from '../engine/damage-space.js';
import { activeFields, isWall, contactArea } from '../scene/field-space.js';

const tones={
  fire:['#863f20','#f5ae54'],fireWall:['#bb4818','#ffcf79'],
  waterWall:['#1c686f','#afebea'],stoneWall:['#7b756b','#42372b'],
  oil:['#292335','#c5b5d2'],ice:['#a1c9e0','#f2ffff'],
  difficult:['#88613a','#d6b276'],rubble:['#84725c','#cbb494']
};
const dynamic=k=>['fire','fireWall','waterWall'].includes(k);
const overlap=(a,b)=>a.minX<b.maxX&&b.minX<a.maxX&&a.minY<b.maxY&&b.minY<a.maxY;
const framesPerLoop=24;
export const fieldPitch = 4.5;

// A tiny light map is read once per visible, animated material. Hot sparks
// start on actual flames, and water glints form along the bright foam.
function highlights(doc,image,water){
  const tile=doc.createElement('canvas');
  tile.width=tile.height=32;
  const c=tile.getContext('2d',{willReadFrequently:true});
  c.drawImage(image,0,0,32,32);
  const rgba=c.getImageData(0,0,32,32).data, lights=[];
  for(let i=0;i<1024;i++){
    const l=water?rgba[i*4+2]:rgba[i*4];
    if(l>(water?134:185))lights.push([i%32*8+4,(i>>5)*8+4,l/255]);
  }
  return lights;
}

function liveTile(doc,image,lights,water,frame) {
  const tile=doc.createElement('canvas');
  tile.width=tile.height=256;
  const c=tile.getContext('2d');
  c.drawImage(image,0,0,256,256);
  c.globalCompositeOperation='lighter';
  const time=frame/framesPerLoop;
  let seed=91;
  const rand=()=>(seed=seed*48271%2147483647)/2147483647;
  const glow=c.createRadialGradient(0,0,0,0,0,1);
  glow.addColorStop(0,water?'#cff9ff':'#ff9729');
  glow.addColorStop(1,'transparent');
  for(let i=0;i<80&&lights.length;i++){
    const [x,y,value]=lights[Math.floor(rand()*lights.length)];
    const t=(time*(1+i%3)+rand())%1;
    const drift=Math.sin((t+rand())*2*Math.PI);
    const a=x+(water?16*t:drift*6),b=y-(water?8*t:(14+18*rand())*t*t);
    const size=rand()*12+6;
    const intensity=value*Math.sin(t*Math.PI);
    // Wrap across tile edges so a particle never pops at the repeat seam.
    for(const dx of [0, a<size?256:-256])for(const dy of [0,b<size*2?256:-256]){
      const u=a+dx,v=b+dy;
      if(u<-size||u>256+size||v<-size*2||v>256+size*2)continue;
      c.save();c.translate(u,v);c.rotate(water?-.46:drift*.4);
      c.scale(size*(water?1:.7),size*(water?.23:1.6));
      c.globalAlpha=intensity*(water?.36:.48);c.fillStyle=glow;c.fillRect(-1,-1,2,2);
      c.restore();
      c.globalAlpha=intensity*.87;c.fillStyle=water?'#dcffff':'#ffdd9b';
      c.fillRect(u,v,water?3:1.45,water?1:2.1);
    }
  }
  return tile;
}

export function exposedFields(fields,derived,view,zones){
  const {activeFloorId,roofMode,hiddenZoneIds,peekPolygons}=view;
  const list=activeFields(fields.filter(f=>f.floorId===activeFloorId),derived).flatMap(f=>{
    if(!f.heatLeft&&!f.heatRight)return [f];
    const hot=contactArea(f);
    return [{...hot,region:cut(hot.region,f.region),kind:'fire',opacity:.28},f];
  });
  // Ground and hot zones stay under walls, even when cast more recently.
  list.sort((a,b)=>Number(isWall(a.kind))-Number(isWall(b.kind)));
  if(!list.length||roofMode==='reveal-interior')return list;
  for(const z of zones){
    if(roofMode!=='show-roof'&&hiddenZoneIds?.has(z.id))continue;
    const bounds=polygonBounds(z.polygon);
    const hits=list.filter(f=>overlap(bounds,f.bounds));
    if(!hits.length)continue;
    const apertures=roofMode==='show-roof'?[]:[...peekPolygons||[],...derived.roofBreaches||[]]
      .filter(p=>!p.floorId||p.floorId===z.floorId).map(p=>p.polygon).filter(Boolean);
    const closed=cut(z.polygon,merge(apertures));
    for(const f of hits)f.region=cut(f.region,closed);
  }
  return list.filter(f=>f.region.length);
}

export function createFieldLayer(map,mapPackage) {
  const doc=map.getContainer().ownerDocument,win=doc.defaultView;
  const media=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const zones=listRoofAutoHideZones(mapPackage);
  const tiles=new Map(),sources=new Map();
  const art=materialImages(doc,request);
  const canvas=doc.createElement('canvas');
  canvas.className='scene-fields leaflet-zoom-hide';
  canvas.setAttribute('aria-hidden','true');
  Object.assign(canvas.style,{position:'absolute',zIndex:'202',pointerEvents:'none'});
  const c=canvas.getContext('2d',{willReadFrequently:true});
  // Feather in an isolated patch, never punch through a field underneath.
  // One reusable buffer is bounded by the largest visible footprint.
  const patch=doc.createElement('canvas');
  const brush=patch.getContext('2d');
  let data=[],viewKey='',model,fields,job,timer,mask,guard=false,zooming=false;
  let items=[],frames=0,playing=false,frame=0;
  let painted=null,cropX=0,cropY=0;
  function stop(){
    win.clearTimeout(timer);playing=false;
  }
  function hide(){
    stop();items=[];painted=null;canvas.remove();
  }
  function tick(){
    const prefs=doc.documentElement.dataset;
    const moving=prefs.fieldMotion==='true'&&prefs.reduceMotion!=='true'&&!media?.matches;
    c.clearRect(0,0,canvas.width,canvas.height);
    playing=false;
    for(const {path,f,pitch,x,y,left,top,w,h,rim} of items) {
      const k=f.kind,image=art.get(k),animate=!!image&&moving&&dynamic(k);
      playing||=animate;
      let fill=tones[k][0];
      if(image){
        const water=k==='waterWall',key=(k==='fireWall'?'fire':k)+(animate?frame:'');
        if(!tiles.has(key)){
          if(animate&&!sources.has(image))sources.set(image,highlights(doc,image,water));
          const tile=animate?liveTile(doc,image,sources.get(image),water,frame):image;
          tiles.set(key,{paint:brush.createPattern(tile,'repeat'),width:tile.width});
        }
        const pattern=tiles.get(key);
        fill=pattern.paint;
        fill.setTransform(new win.DOMMatrix().translate(x,y).scale(pitch/pattern.width));
      }
      const width=Math.max(1,Math.min(6,pitch/30))*(isWall(k)?.56:1);
      brush.clearRect(0,0,w,h);
      brush.save();
      brush.translate(-left,-top);
      // Sight ends at the near face. Paint a narrow textured rim on the
      // viewer's side before the final mask, never unmask the scene behind it.
      if(rim){
        brush.lineJoin='round';
        brush.lineWidth=2*rim;
        brush.strokeStyle=tones[k][0];brush.stroke(path);
        brush.strokeStyle=fill;brush.stroke(path);
        brush.lineWidth=1.3*rim;
        brush.globalAlpha=.48;brush.strokeStyle=k==='stoneWall'?'#edd9b8':tones[k][1];brush.stroke(path);
        brush.globalAlpha=1;
      }
      brush.clip(path,'evenodd');
      brush.fillStyle=fill;brush.fill(path,'evenodd');
      brush.lineJoin='round';
      if(k==='stoneWall'){
        // A raised, bevelled cap remains legible on the same stone paving.
        // Clip both sides to the surviving masonry, including broken ends.
        brush.globalAlpha=.34;brush.fillStyle='#e6d7bc';brush.fill(path,'evenodd');
        brush.globalAlpha=.8;brush.strokeStyle='#231c15';
        brush.lineWidth=width*2;brush.stroke(path);
        brush.translate(width*.65,width*.9);
        brush.globalAlpha=.62;brush.strokeStyle='#ffebc4';
        brush.lineWidth=width*.78;brush.stroke(path);
      }else{
        brush.strokeStyle=dynamic(k)?tones[k][1]:'#24150e';
        brush.globalAlpha=.23;brush.lineWidth=width*3;brush.stroke(path);
        brush.globalCompositeOperation='destination-out';
        for(const fraction of [2,1,.5]){
          brush.globalAlpha=.28;brush.lineWidth=width*fraction;brush.stroke(path);
        }
      }
      brush.restore();
      c.globalAlpha=f.opacity;
      c.drawImage(patch,0,0,w,h,left-cropX,top-cropY,w,h);
      c.globalAlpha=1;
    }
    if(guard){
      c.globalCompositeOperation='destination-in';
      c.drawImage(mask,0,0);c.globalCompositeOperation='source-over';
    }
    frames++;
    if(playing){
      frame=(frame+1)%framesPerLoop;
      timer=win.setTimeout(tick,80);
    }
  }
  // Cull against the actual aperture before making any tile. One visible
  // static patch must not keep a hidden flame animating. Read only the
  // clipped bounds at layout time, never from the animation loop.
  function visible(path,left,top,w,h,rim){
    c.clearRect(left,top,w,h);
    c.save();
    if(rim){
      c.beginPath();c.rect(left,top,w,h);c.clip();
      c.fill(path,'evenodd');
      c.lineWidth=2*rim;c.lineJoin='round';c.stroke(path);
      c.globalCompositeOperation='destination-in';
    }else c.clip(path,'evenodd');
    c.drawImage(mask,left,top,w,h,left,top,w,h);
    c.restore();
    for(let row=0;row<h;row+=64){
      const rgba=c.getImageData(left,top+row,w,Math.min(64,h-row)).data;
      for(let i=3;i<rgba.length;i+=4)if(rgba[i])return true;
    }
    return false;
  }
  function layout(){
    job=0;stop();items=[];
    if(!data.length||doc.hidden||zooming||guard&&!mask)return hide();
    const scale=map.getZoomScale(map.getZoom(),0),origin=map.latLngToLayerPoint({lat:mapPackage.height,lng:0});
    const offset=map.containerPointToLayerPoint([0,0]),size=map.getSize();
    const x=origin.x-offset.x,y=origin.y-offset.y;
    if(guard){
      if(canvas.width!==size.x)canvas.width=size.x;
      if(canvas.height!==size.y)canvas.height=size.y;
    }
    const box={minX:-x/scale,minY:-y/scale,maxX:(size.x-x)/scale,maxY:(size.y-y)/scale};
    const pitch=Math.max(36,Math.min(512,fieldPitch*scale/(mapPackage.metersPerUnit||1)));
    for(const f of data){
      if(!overlap(f.bounds,box))continue;
      const path=new Path2D();
      for(const ring of f.region.flat()){
        ring.forEach(([a,b],i)=>path[i?'lineTo':'moveTo'](a*scale+x,b*scale+y));path.closePath();
      }
      const rim=guard&&isWall(f.kind)&&f.blocksVision?Math.min(7,.16*scale/(mapPackage.metersPerUnit||1)):0;
      const left=Math.max(0,Math.floor(x+f.bounds.minX*scale-rim));
      const top=Math.max(0,Math.floor(y+f.bounds.minY*scale-rim));
      const w=Math.min(size.x,Math.ceil(x+f.bounds.maxX*scale+rim))-left;
      const h=Math.min(size.y,Math.ceil(y+f.bounds.maxY*scale+rim))-top;
      if(w>0&&h>0&&(!guard||visible(path,left,top,w,h,rim)))items.push({path,f,pitch,x,y,left,top,w,h,rim});
    }
    if(!items.length)return hide();
    const w=items.reduce((a,i)=>Math.max(a,i.w),0),h=items.reduce((a,i)=>Math.max(a,i.h),0);
    if(patch.width!==w)patch.width=w;
    if(patch.height!==h)patch.height=h;
    cropX=cropY=0;
    if(!guard){
      // Paint the same world-anchored pixels into the union of the visible
      // patches. The observer mask always keeps its full viewport coordinates.
      let right=0,bottom=0;
      cropX=size.x;cropY=size.y;
      for(const i of items){
        cropX=Math.min(cropX,i.left);cropY=Math.min(cropY,i.top);
        right=Math.max(right,i.left+i.w);bottom=Math.max(bottom,i.top+i.h);
      }
      if(canvas.width!==right-cropX)canvas.width=right-cropX;
      if(canvas.height!==bottom-cropY)canvas.height=bottom-cropY;
      if(items.length===data.length && cropX>0 && cropY>0 && right<size.x && bottom<size.y)
        painted={origin,scale,left:offset.x+cropX,top:offset.y+cropY,right:offset.x+right,bottom:offset.y+bottom};
    }
    canvas.style.left=offset.x+cropX+'px';canvas.style.top=offset.y+cropY+'px';
    if(!canvas.parentNode)map.getPane('basePane').append(canvas);
    tick();
  }
  function request(){
    painted=null;stop();
    if(!data.length||doc.hidden)return hide();
    if(!job)job=win.requestAnimationFrame(layout);
  }
  function pan(){
    if(guard){mask=null;hide();return}
    // Leaflet has already translated the pane. While *all* fields remain
    // wholly on screen, only the original animation clock needs to repaint.
    if(painted){
      const o=map.latLngToLayerPoint({lat:mapPackage.height,lng:0});
      const dp=map.containerPointToLayerPoint([0,0]),size=map.getSize();
      if(o.x===painted.origin.x && o.y===painted.origin.y &&
          painted.scale===map.getZoomScale(map.getZoom(),0) &&
          dp.x<=painted.left && dp.y<=painted.top &&
          dp.x+size.x>=painted.right && dp.y+size.y>=painted.bottom) return;
    }
    request();
  }
  function zoomStart(){zooming=true;hide()}
  function zoomEnd(){zooming=false;request()}
  function update(next,derived,view,restricted){
    const key=JSON.stringify([view.activeFloorId,view.roofMode,[...view.hiddenZoneIds||[]],view.peekPolygons]);
    if(fields===next&&model===derived&&key===viewKey&&guard===restricted)return;
    if(guard!==restricted||view.activeFloorId!==data[0]?.floorId)mask=null;
    fields=next;model=derived;viewKey=key;guard=restricted;
    data=exposedFields(next||[],derived,view,zones);
    request();
  }
  function visibility(draw){
    if(!guard||!data.length)return;
    mask??=doc.createElement('canvas');
    const size=map.getSize();
    mask.width=size.x;mask.height=size.y;
    draw(mask.getContext('2d'));
    request();
  }
  function reset(){fields=model=mask=null;data=[];tiles.clear();sources.clear();art.clear();patch.width=patch.height=0;hide()}
  map.on('move resize',pan);map.on('zoomstart',zoomStart);map.on('zoomend',zoomEnd);
  media?.addEventListener?.('change',request);
  doc.addEventListener('rpgmap:display-change',request);doc.addEventListener('visibilitychange',request);
  function dispose(){
    reset();win.cancelAnimationFrame(job);
    map.off('move resize',pan);map.off('zoomstart',zoomStart);map.off('zoomend',zoomEnd);
    media?.removeEventListener?.('change',request);
    doc.removeEventListener('rpgmap:display-change',request);doc.removeEventListener('visibilitychange',request);
  }
  return {update,visibility,reset,dispose,diagnostics:()=>({visible:items.length,playing,frames,tiles:tiles.size})};
}
