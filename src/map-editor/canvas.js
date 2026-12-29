import { isOpening, distance, doorOffset, nearestWall, newId, outline, round, sizeOf, terrainTypes } from './project.js';
import { footprint } from './prefabs.js';
import { alignOpening } from './openings.js';
import { pointInPolygon } from '../engine/geometry.js';
import { brushPoints, boundedBrush, checkStroke, handBrush, openBrush, moveHandle, snapEdge, snapPoint } from './brush.js';
import { transformObjects, assertEditable } from './objects.js';
import { svg, trace, dot, boundary, sceneArt } from './illustration.js';
import { contours, withContours } from './regions.js';

const handleOf = node => {
  if (!node.dataset.handle) return null;
  const [part,ring,index] = node.dataset.handle.split('/').map(Number);
  return { part, ring, index, edge:Boolean(node.dataset.edge) };
};

const frame=1.055;

// Leave centered, height-limited maps alone if the floor strip already
// fits in their side margin. Otherwise, use the largest safe SVG viewport.
// Its native screen CTM then stays authoritative for picks and wheel zoom.
export function drawingWidth(w,h,width,height,right) {
  return Math.min(width,Math.max(right,2*right-height*w/h/frame));
}

export function editorCanvas({ read, rail, select, edit, status, onZoom, onPosition, onPath, onStroke, onDraft, onMark, onPlane, onDamage, onTrial, onLight, onStamp, onLot, add }) {
  const node = svg('svg', { class:'map-drawing', role:'application', 'aria-label':'制图画布', tabindex:'0' });
  const preview = svg('g', { 'pointer-events':'none' });
  let path = [], gesture, hover = null, failed = false, exceeded = false;
  let zoom = 1, center = null;
  const scale = () => Math.abs(node.getScreenCTM()?.a || 1);
  function input(event, state, useSnap = true, ignore) {
    const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(node.getScreenCTM().inverse());
    const raw = [round(p.x),round(p.y)];
    const size = sizeOf(state.project.grid);
    const point = useSnap && !event.altKey
      ? (state.magnet && !state.pixel && snapEdge(raw,state.project.objects,8/scale(),ignore)) || snapPoint(raw,state)
      : raw;
    return point.map((v,i) => Math.max(0,Math.min(v,size[i])));
  }
  function position(factor = 1, pivot = null) {
    const [w,h] = sizeOf(read().project.grid), old = zoom;
    zoom = Math.min(1024,Math.max(1,zoom*factor));
    if (!center || zoom === 1) center = [w/2,h/2];
    if (pivot && zoom !== 1) center = center.map((n,i) => pivot[i]+(n-pivot[i])*old/zoom);
    const span = [w,h].map(n => n*frame/zoom);
    const start = center.map((n,i) => Math.max(-span[i]*.08,Math.min(n-span[i]/2,[w,h][i]-span[i]*.92)));
    center = start.map((n,i) => n+span[i]/2);
    node.setAttribute('viewBox',[...start,...span].join(' '));
    onZoom(zoom);
  }
  function render() {
    const state = read();
    node.dataset.tool = state.tool;
    const stage=rail.parentElement;
    node.style.width=stage && rail.offsetWidth ?
      drawingWidth(...sizeOf(state.project.grid),stage.clientWidth,stage.clientHeight,rail.offsetLeft-8)+'px' : '';
    position();
    node.replaceChildren(...sceneArt(state,scale()),preview);
    drawPreview();
  }
  function clear() {
    const hadDraft = Boolean(gesture || path.length);
    const pointer = gesture?.pointerId;
    path = []; gesture = null; hover = null; failed = false; exceeded = false;
    if (pointer != null && node.hasPointerCapture(pointer)) node.releasePointerCapture(pointer);
    preview.replaceChildren(); onPath(0);
    return hadDraft;
  }

  function drawPreview() {
    const { project, tool, shape, terrain, sketch, width, angle, stage, stamp, stampArt, images } = read();
    const { grid } = project;
    const attrs = { stroke:failed ? '#b62a17' : '#00787e','stroke-width':2, fill:'#07888a35','stroke-dasharray':'6 3' };
    preview.replaceChildren();
    if (stage !== 'edit') return;
    if(hover?.outlines) {
      for(const points of hover.outlines) preview.append(trace('polygon',points,attrs));
    } else if (hover?.objects) {
      if(stamp && stampArt) {
        const [x,y]=hover.objects[0].points[0];
        preview.append(svg('image',{href:images.url(stampArt),x,y,width:stamp[0],height:stamp[1],opacity:.75}));
      }
      for (const p of hover.landings || []) preview.append(dot(p,.5,attrs));
      const hosts = new Map(hover.objects.map(o => [o.id,o]));
      for (const o of hover.objects) {
        if (o.at) preview.append(dot(o.at,8/scale(),attrs));
        else preview.append(boundary(o,outline(o,hosts.get(o.wallId) || hover.host,grid),attrs));
      }
    } else if (path.length || sketch) {
      const stored = !path.length;
      const points = stored ? hover?.draft || sketch.points : hover?.point && !failed ? [...path,hover.point] : path;
      const loop = stored ? sketch.closed : !openBrush(shape);
      const contour = !stored && boundedBrush(shape) ? brushPoints(shape,points,grid,{angle}) : points;
      const fill = tool === 'ground' && loop ? terrainTypes[terrain].fill : 'none';
      if (!stored && shape === 'path') preview.append(svg('polyline',{points:points.join(' '),stroke:'#087e8555',
        'stroke-width':width,'stroke-linecap':'butt','stroke-linejoin':'round',fill:'none'}));
      preview.append(trace(loop ? 'polygon' : 'polyline',contour,{...attrs,fill,'fill-opacity':.5}));
      const markers = !stored && handBrush(shape) ? path.slice(0,1) : stored ? contour : path;
      if (stored) {
        for (const [i,p] of contour.entries()) {
          if (!loop && i === contour.length-1) break;
          preview.append(trace('polyline',[p,contour[(i+1)%contour.length]],{'data-draft':i,'data-edge':'1',
            'pointer-events':'stroke',stroke:'transparent','stroke-width':10,cursor:'move'}));
        }
      }
      for (const [i,p] of markers.entries()) preview.append(dot(p,4/scale(),{fill:attrs.stroke,stroke:'white','stroke-width':1.4,
        ...(stored ? {'pointer-events':'all','data-draft':i,cursor:'crosshair'} : {})}));
    }
  }

  function finish() {
    const state = read(), { project, shape } = state;
    try {
      if (exceeded) throw new Error('原笔迹超过 8,192 个采样点，未生成截断图形。按 Esc 后请分段描绘。');
      const points = brushPoints(shape,path,project.grid,state);
      const closed = !openBrush(shape);
      checkStroke(points,project.grid,closed,shape === 'path');
      if (!onStroke({ points,closed,...(handBrush(shape) ? {raw:path} : {}) })) failed = true;
      else { clear(); drawPreview(); return; }
    } catch (error) { status(error.message,true); failed = true; }
    hover = null;
    onPath(path.length);
    drawPreview();
  }

  function updateOpening(event, state, old) {
    const { project, step, tool, openingWidth } = state;
    const point = input(event,state,false);
    const host = old ? project.objects.find(o => o.id === old.wallId) : nearestWall(project.objects,point,.65*project.grid.meters);
    if (!host) return null;
    const center = state.align === 'grid' || (state.align === 'auto' && step && !host.backdrop);
    const place = state.pixel && !center && !event.altKey ? snapPoint(point,state) : point;
    const aperture = old || { id:'preview', kind:tool, wallId:host.id, width:openingWidth, open:false };
    const result = center && !event.altKey ? alignOpening(project,host,aperture,place) : {};
    if (result.reason) status(result.reason,true);
    const offset = result.offset ?? doorOffset(host,place,null,false);
    return { objects:[{ ...aperture,offset }], host, ...result };
  }

  node.addEventListener('pointerdown',event => {
    if (gesture || !event.isPrimary || event.button > 1) return;
    node.focus({preventScroll:true});
    const state = read(), { project, tool, shape } = state;
    const raw = input(event,state,false), point = input(event,state,!handBrush(shape));
    if (event.button === 1 || event.shiftKey) {
      gesture = { kind:'pan', center, x:event.clientX, y:event.clientY, scale:scale() };
    } else if (state.trial) {
      onTrial(raw,event.target,event.altKey); return;
    } else if (state.blocked) {
      status('当前仅可浏览。请解除锁定或结束预览。',true); return;
    } else if (state.stage !== 'edit') {
      onDamage(raw); return;
    } else if (state.bp && !shape) {
      state.bp.click(point,event.target.dataset.id,event.detail);return;
    } else if (state.sketch) {
      const { draft,edge } = event.target.dataset;
      if (draft === undefined) return status('请拖动轮廓的点或边。另画轮廓请点“重画”。');
      gesture = { kind:'draft',start:raw,index:Number(draft),edge, x:event.clientX,y:event.clientY };
    } else if (tool === 'background') {
      if (state.calibrating) { onMark(raw); return; }
      if (!state.layer || state.layer.locked) return status('请先导入底图并解锁，才能拖动或标定。');
      gesture = { kind:'plane', start:raw, layer:state.layer };
    } else if (tool==='stamp') {
      hover=null; onStamp(point); return;
    } else if (tool==='light') {
      onLight(point); return;
    } else if (tool==='building') {
      const hit=project.objects.find(o => o.id===event.target.dataset.id);
      const slab=hit?.terrain==='slab' ? hit : project.objects.find(o => o.terrain==='slab' &&
        (hit?.buildingId && hit.buildingId===o.buildingId || pointInPolygon(raw,o.points)));
      if (slab) select(slab.id);
      return;
    } else if (tool === 'select') {
      const item = project.objects.find(o => o.id === event.target.dataset.id);
      if(state.lot && item && state.lot!==item.buildingId) return status('正在单改一栋。请先退出单改再选择邻栋。');
      const handle = handleOf(event.target);
      if (event.ctrlKey || event.metaKey) { if (item) select(item.id,true); return; }
      if (!item || !state.ids.has(item.id)) select(item?.id || null);
      if (!item) return;
      const ids = read().ids;
      if (item.locked) { status('对象已锁定。'); return; }
      gesture = { kind:'move', item, ids, start:raw, handle, x:event.clientX, y:event.clientY };
    } else if (tool === 'spawn') {
      edit(h => { const id = newId('spawn'); h.add({ id, kind:'spawn', at:point }); return id; });
      return;
    } else if (isOpening(tool)) {
      const next = updateOpening(event,state);
      if (!next) return status('请点在一段墙上，门窗会自动贴墙。',true);
      if (next.reason) return status(next.reason,true);
      if (next.host.locked) return status('请先解锁这段墙。',true);
      const aperture = { ...next.objects[0],id:newId(tool) };
      edit(h => { add(h,aperture); return aperture.id; });
      hover = null;
      drawPreview();
      return;
    } else if (shape === 'polygon' || shape === 'polyline') {
      if (shape === 'polygon' && path.length >= 3 && distance(path[0],point) <= 8/scale()) { finish(); return; }
      if (!path.length || distance(point,path.at(-1)) > .00001) path.push(point);
      failed = false; hover = null;
      onPath(path.length); drawPreview(); return;
    } else {
      if (path.length && !failed && !handBrush(shape)) { path.push(point); finish(); return; }
      clear();
      path = [point]; gesture = { kind:'draw', point };
      drawPreview();
    }
    gesture.pointerId = event.pointerId;
    gesture.button = event.button;
    node.setPointerCapture(event.pointerId);
  });

  function track(event) {
    const state = read(), { tool,shape,project } = state;
    const raw = input(event,state,false);
    const point = input(event,state,!handBrush(shape),gesture?.item?.id);
    onPosition(tool === 'background' ? raw : point);
    if (gesture?.kind === 'pan') {
      const delta = [(event.clientX-gesture.x)/gesture.scale,(event.clientY-gesture.y)/gesture.scale];
      center = gesture.center.map((v,i) => v-delta[i]);
      position(); return;
    }
    if (gesture?.kind === 'plane') {
      const { layer, start } = gesture;
      gesture.next = { ...layer,x:round(layer.x+raw[0]-start[0]),y:round(layer.y+raw[1]-start[1]) };
      node.querySelector('[data-plane="'+layer.id+'"]')?.setAttribute('transform','translate('+(raw[0]-start[0])+' '+(raw[1]-start[1])+')');
      return;
    }
    if (gesture?.kind === 'draft') {
      const { x,y,index,edge,start } = gesture;
      if (Math.hypot(event.clientX-x,event.clientY-y) < 2) return;
      const draft = state.sketch.points.slice();
      if (edge) {
        const shift = raw.map((v,i) => v-start[i]);
        const delta = event.altKey ? shift : snapPoint(shift,state,true);
        for (const i of [index,(index+1)%draft.length]) draft[i] = draft[i].map((v,k) => round(v+delta[k]));
      } else draft[index] = input(event,state,true);
      hover = { draft };
    } else if (gesture?.kind === 'move') {
      const { item,start,handle,ids,x,y } = gesture;
      if (Math.hypot(event.clientX-x,event.clientY-y) < 2) { hover = null; drawPreview(); return; }
      const shift = raw.map((n,i) => n-start[i]);
      const delta = event.altKey ? shift.map(round) : snapPoint(shift,state,true);
      if (handle) {
        hover = { objects:[moveHandle(item,handle,handle.edge ? delta : point)] };
      } else if (isOpening(item.kind) && ids.size === 1) hover = updateOpening(event,state,item);
      else if (delta.some(n => n !== 0)) {
        try {
          const { objects } = transformObjects(state.whole || project,ids,'move',delta);
          hover = { objects:objects.filter(o => ids.has(o.id) || ids.has(o.wallId)), all:objects };
        } catch (error) { status(error.message,true); hover = null; }
      } else hover = null;
    } else if(state.bp && !state.blocked && !shape) {
      hover={outlines:state.bp.hover(point)};
    } else if(tool==='stamp' && state.stage==='edit') {
      hover={objects:[{kind:'ground',points:footprint(point,state.stamp)}]};
    } else if (isOpening(tool) && state.stage === 'edit') hover = updateOpening(event,state);
    else if (path.length && !failed) {
      if (handBrush(shape) && gesture && distance(path.at(-1),raw) >= Math.min(.025,state.tolerance/3)) {
        if (path.length >= 8192) exceeded = true;
        else path.push(raw);
      }
      hover = {point};
    } else return;
    drawPreview();
  }
  const owns = event => gesture && gesture.pointerId === event.pointerId;
  node.addEventListener('pointermove',event => {
    // Hover is still useful for click-built contours. A captured drag must
    // come from its original pointer with the initiating button still held.
    if (gesture && (!owns(event) || !(event.buttons & (gesture.button === 1 ? 4 : 1)))) return;
    track(event);
  });
  node.addEventListener('pointerleave',()=>{if(!gesture && read().stamp) { hover=null; drawPreview(); }});
  node.addEventListener('pointerup',event => {
    if (!owns(event) || event.button !== gesture.button) return;
    // An actual release carries the final point even though buttons is zero.
    track(event);
    const done = gesture;
    gesture = null;
    if (done.kind === 'draft' && hover?.draft) {
      const {draft} = hover;
      hover = null; onDraft(draft);
    } else if (done.kind === 'move' && hover?.objects) {
      const next = hover;
      hover = null;
      if (next.reason) { drawPreview(); return status(next.reason,true); }
      edit(h => {
        assertEditable(h.project,done.ids);
        if (next.all) h.apply({objects:next.all});
        else h.replace(next.objects[0]);
      });
      drawPreview();
    } else if (done.kind === 'plane') {
      if (done.next && !onPlane(done.next)) render();
    } else if (done.kind === 'draw') {
      if (handBrush(read().shape)) {
        const tail = input(event,read(),false);
        if (distance(path.at(-1),tail) > .00001) path.push(tail);
        finish(); return;
      }
      if (distance(done.point,hover.point) >= .00001) { path.push(hover.point); finish(); }
      else onPath(path.length);
    }
  });
  node.addEventListener('dblclick',event => {
    const state = read();
    if(state.bp && !state.blocked && !state.shape) {
      state.bp.click(input(event,state),event.target.dataset.id,2);return;
    }
    if (state.sketch && event.target.dataset.edge && event.target.dataset.draft !== undefined) {
      const points = state.sketch.points.slice();
      points.splice(Number(event.target.dataset.draft)+1,0,input(event,state,true));
      onDraft(points); return;
    }
    if (['polyline','polygon'].includes(state.shape) && path.length >= (state.shape === 'polyline' ? 2 : 3)) {
      finish(); return;
    }
    const handle = handleOf(event.target);
    if(state.tool==='select' && !state.trial && !state.lot && !handle && state.selected && state.stage==='edit') {
      onLot?.(state.selected);return;
    }
    if (handle?.edge && state.tool === 'select') edit(h => {
      const item = h.project.objects.find(o => o.id === state.selected);
      const paths = contours(item).map(p => p.map(r => [...r]));
      paths[handle.part][handle.ring].splice(handle.index+1,0,input(event,state,true));
      h.replace(withContours(item,paths));
    });
  });
  node.addEventListener('contextmenu',event => {
    const handle = handleOf(event.target), state = read();
    if (state.sketch && !event.target.dataset.edge && event.target.dataset.draft !== undefined) {
      event.preventDefault();
      onDraft(state.sketch.points.filter((_,i) => i !== Number(event.target.dataset.draft)));
      return;
    }
    if (state.tool !== 'select' || !handle || handle.edge) return;
    event.preventDefault();
    const item = state.project.objects.find(o => o.id === state.selected);
    if (item?.kind === 'ground') edit(h => h.replace(moveHandle(item,handle,null,true)));
  });
  node.addEventListener('pointerleave',() => { if (!gesture) { hover = null; drawPreview(); } });
  function cancel(event) {
    if (!owns(event)) return;
    if (gesture.kind === 'draw') clear();
    else { gesture = null; hover = null; }
    render();
  }
  node.addEventListener('pointercancel',cancel);
  node.addEventListener('lostpointercapture',event => { if (event.target === node) cancel(event); });
  node.addEventListener('wheel',event => {
    event.preventDefault();
    if (gesture) return;
    position(event.deltaY < 0 ? 1.2 : 1/1.2,input(event,read(),false));
    render();
  },{passive:false});
  return { node, render, clear, finish, hasDraft:() => Boolean(path.length || gesture),
    camera(view) { if (view) {center=view.center;zoom=view.zoom;} else return {center,zoom}; },
    focus(p) { center=p; zoom=Math.max(2,zoom); render(); },
    back() { path.pop(); failed = false; hover = null; onPath(path.length); drawPreview(); },
    zoom(factor) { if (!factor) { center = null; zoom = 1; } position(factor || 1); render(); },
  };
}
