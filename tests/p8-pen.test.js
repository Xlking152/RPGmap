import assert from 'node:assert/strict';
import test from 'node:test';
import { editorCanvas } from '../src/map-editor/canvas.js';

// Real editor gesture handlers and brush geometry. The SVG surface uses one
// screen pixel per map unit. No browser focus or OS cursor is needed.
function board(t,shape='pen') {
  const listeners=new Map(),captured=new Set(),strokes=[],positions=[],warnings=[];
  function element(_ns,tag) {
    const children=[],attrs=new Map();
    return {tag,children,style:{},dataset:{},
      append(...nodes){children.push(...nodes);},
      replaceChildren(...nodes){children.splice(0,children.length,...nodes);},
      setAttribute(key,value){attrs.set(key,String(value));},
      getAttribute(key){return attrs.get(key);},
      getScreenCTM(){return {a:1,inverse(){return this;}};},
      addEventListener(type,fn){
        if(!listeners.has(type))listeners.set(type,[]);
        listeners.get(type).push(fn);
      },
      setPointerCapture(id){captured.add(id);},
      hasPointerCapture(id){return captured.has(id);},
      releasePointerCapture(id){captured.delete(id);},
      focus(){},
    };
  }
  for(const [key,value] of Object.entries({document:{createElementNS:element},DOMPoint:class {
    constructor(x,y){this.x=x;this.y=y;}
    matrixTransform(){return this;}
  }})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key]);
  }
  const state={stage:'edit',shape,tool:'outline',step:0,tolerance:.1,width:2,
    project:{grid:{cols:1000,rows:600,meters:1},objects:[]}};
  const canvas=editorCanvas({read:()=>state,rail:{},onPath(){},onZoom(){},status:text=>warnings.push(text),
    onPosition:p=>positions.push(p),onStroke:s=>{strokes.push(s);return true;}});
  canvas.render();
  const send=(type,x,y,props={})=>{
    const e={type,target:canvas.node,clientX:x,clientY:y,pointerId:11,isPrimary:true,
      button:type==='pointermove'?-1:0,buttons:type==='pointerdown'?1:0,...props};
    if(type==='lostpointercapture')captured.delete(e.pointerId);
    for(const handler of listeners.get(type)||[])handler(e);
    if(type==='pointerup'||type==='pointercancel')captured.delete(e.pointerId);
  };
  function preview(){
    const path=canvas.node.children.at(-1).children.find(el=>el.tag==='polygon'||el.tag==='polyline');
    return path?.getAttribute('points').split(' ').map(p=>p.split(',').map(Number));
  }
  return {canvas,send,strokes,warnings,positions,preview,captured};
}

test('P8 a pen stroke ignores a stray cursor 600 pixels away and keeps the final real tip',t=>{
  const {send,strokes,positions,warnings}=board(t);
  send('pointerdown',100,120);
  send('pointermove',110,120,{buttons:1});
  send('pointermove',710,120);
  send('pointermove',715,115,{buttons:2});
  send('pointermove',120,126,{buttons:1});
  send('pointerup',120.01,126);
  send('lostpointercapture',120.01,126);
  assert.deepEqual(warnings,[]);
  assert.equal(strokes.length,1);
  assert.deepEqual(strokes[0].raw,[[100,120],[110,120],[120,126],[120.01,126]]);
  assert.deepEqual(strokes[0].points.at(-1),[120.01,126]);
  assert.ok(positions.every(([x])=>x<130));
});

test('P8 another primary pointer cannot draw, finish, cancel or steal a held brush',t=>{
  const {send,strokes,canvas}=board(t,'freehand');
  send('pointerdown',30,30);
  send('pointermove',90,30,{buttons:1});
  for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']){
    send(type,800,500,{pointerId:44,pointerType:'mouse',buttons:type==='pointermove'?1:0});
    assert.ok(canvas.hasDraft(),type);
    assert.equal(strokes.length,0,type);
  }
  send('pointermove',90,90,{buttons:1});
  send('pointerup',30,90);
  assert.equal(strokes[0].closed,true);
  assert.deepEqual(strokes[0].points,[[30,30],[90,30],[90,90],[30,90]]);
});

test('P8 capture loss or explicit cancellation abandons only the active stroke and allows immediate reuse',t=>{
  const {canvas,send,strokes,preview,captured}=board(t,'path');
  for(const reason of ['pointercancel','lostpointercapture','escape']){
    send('pointerdown',50,50);
    send('pointermove',90,50,{buttons:1});
    assert.ok(canvas.hasDraft());
    if(reason==='escape')canvas.clear();
    else send(reason,90,50);
    assert.equal(canvas.hasDraft(),false);
    assert.equal(captured.size,0);
    assert.equal(preview(),undefined);
    send('pointerup',95,55);
    assert.equal(strokes.length,0);
  }
  send('pointerdown',50,50);
  send('pointermove',650,50,{buttons:1});
  send('pointerup',700,60);
  assert.deepEqual(strokes[0].raw,[[50,50],[650,50],[700,60]]);
});

test('P8 pan respects the initiating mouse button and includes the release position',t=>{
  const {send,canvas,strokes}=board(t);
  canvas.zoom(2);
  const camera=()=>canvas.camera().center;
  assert.deepEqual(camera(),[500,300]);
  send('pointerdown',100,100,{button:1,buttons:4});
  send('pointermove',400,200,{buttons:1});
  assert.deepEqual(camera(),[500,300]);
  send('pointermove',120,110,{buttons:4});
  assert.deepEqual(camera(),[480,290]);
  send('pointerup',130,120,{button:1});
  assert.deepEqual(camera(),[470,280]);
  send('pointerdown',130,120,{shiftKey:true});
  send('pointermove',140,120,{buttons:1});
  assert.deepEqual(camera(),[460,280]);
  send('pointerup',150,120);
  assert.deepEqual(camera(),[450,280]);
  assert.equal(strokes.length,0);
});

test('P8 polygon hover, keyboard back and finish survive unrelated cancellation and a lost pan',t=>{
  const {canvas,send,preview,strokes}=board(t,'polygon');
  function tap(x,y){send('pointerdown',x,y);send('pointerup',x,y);}
  tap(40,40);
  tap(120,40);
  send('pointercancel',800,200,{pointerId:32});
  send('pointermove',120,90);
  assert.deepEqual(preview(),[[40,40],[120,40],[120,90]]);
  send('pointerdown',120,100,{button:1,buttons:4});
  send('lostpointercapture',120,100);
  tap(140,50);
  canvas.back();
  tap(120,90);
  canvas.finish();
  assert.deepEqual(strokes[0].points,[[40,40],[120,40],[120,90]]);
});

test('P8 normal capture release preserves a pending second click on rectangles',t=>{
  const {send,strokes,preview}=board(t,'rectangle');
  send('pointerdown',10,20);
  send('pointerup',10,20);
  send('lostpointercapture',10,20);
  send('pointermove',50,40);
  assert.deepEqual(preview(),[[10,20],[50,20],[50,40],[10,40]]);
  send('pointerdown',50,40);
  assert.deepEqual(strokes[0].points,[[10,20],[50,20],[50,40],[10,40]]);
});
