// A separate real-input control for the frame-by-frame scripted camera.
// Keep the pointer held, reverse direction at the edge of a fixed lane and
// count only changes of the map pane. Browser event coalescing is expected.
import assert from 'node:assert/strict';
import { setImmediate as yieldThread, setTimeout as delay } from 'node:timers/promises';
import { distribution } from './p8-frames.mjs';

export async function dragStreet(b,cam,duration,rate) {
  const src=await b.invoke(a=>{
    const root=a.map.getContainer(),pane=root.querySelector('.leaflet-map-pane');
    const rect=root.getBoundingClientRect();
    if(a.getTool()!=='pan'||!a.map.dragging.enabled())throw Error('Map drag unavailable');
    // Find an empty patch of map at the start, clear of HUD controls.
    let x,y;
    for(let j=0;j<12;j++){
      const px=Math.round(rect.x+rect.width*.79),py=Math.round(rect.y+rect.height*(.63-.026*j));
      const el=document.elementFromPoint(px,py);
      if(root.contains(el)&&!el.closest('button,input,a,.leaflet-control,.leaflet-interactive,.leaflet-marker-icon,[data-token-id]')){
        x=px;y=py;break;
      }
    }
    if(!x)throw Error('No clear drag start');
    const drag=window.__p8Pan={x,y,t:[],input:[],tasks:[],updates:[],positions:[],dragged:0};
    let last=pane.style.transform;
    drag.observer=new MutationObserver(()=>{
      if(last===pane.style.transform)return;
      last=pane.style.transform;
      drag.updates.push(performance.now());
      drag.positions.push(a.map.getCenter().lng);
    });
    drag.observer.observe(pane,{attributes:true,attributeFilter:['style']});
    drag.taskObserver=new PerformanceObserver(list=>{
      for(const entry of list.getEntries())drag.tasks.push([entry.startTime,entry.duration]);
    });
    drag.taskObserver.observe({entryTypes:['longtask']});
    const tick=t=>{drag.t.push(t);drag.frame=requestAnimationFrame(tick);};
    drag.drag=()=>drag.dragged++;
    a.map.on('drag',drag.drag);
    drag.move=e=>{if(e.buttons===1)drag.input.push([e.timeStamp,performance.now(),e.clientX]);};
    document.addEventListener('pointermove',drag.move,true);
    drag.frame=requestAnimationFrame(tick);
    return {x,y,maxWidth:Math.floor(rect.width*.51),initialCenter:a.map.getCenter().lng,zoom:a.map.getZoom()};
  });
  const width=Math.min(cam.width,src.maxWidth),inFlight=new Set(),sent=[];
  const {x,y}=src;
  await b.mouse('mouseMoved',x,y);
  const space=type=>b.send('Input.dispatchKeyEvent',{type,key:' ',code:'Space',windowsVirtualKeyCode:32});
  await space('rawKeyDown');
  await b.mouse('mousePressed',x,y,{button:'left',buttons:1,clickCount:1});
  let error,dropped=0,peak=0,lastX=x;
  const start=await b.evaluate('performance.now()+1000');
  const epoch=performance.now(),total=duration+1200;
  let i=0,nextCheck=500;
  try{
    while(!error){
      const at=performance.now()-epoch;
      if(at>=total)break;
      // Cooperate with I/O while waiting. Windows timer ticks alone can
      // delay two successive points by 15.6ms on a high-refresh display.
      if(at<i*1000/rate){await yieldThread();continue;}
      const next=Math.floor(at*rate/1000);
      dropped+=next-i;
      i=next+1;
      if(inFlight.size>=12){dropped++;continue;}
      if(at>=nextCheck){
        if(!b.headless&&!(await b.evaluate('!document.hidden && window.__p8Trace.focused')))throw Error('Local measurement lost foreground visibility');
        nextCheck+=500;
      }
      const tx=x-Math.round(width*Math.abs(((at*.48/width)+1)%2-1));
      lastX=tx;
      const event=b.mouse('mouseMoved',tx,y,{button:'left',buttons:1})
        .catch(e=>{error=e;}).finally(()=>inFlight.delete(event));
      sent.push(at);
      inFlight.add(event);
      peak=Math.max(peak,inFlight.size);
    }
    if(error)throw error;
    await Promise.all(inFlight);
    if(error)throw error;
  }finally{
    await b.mouse('mouseReleased',lastX,y,{button:'left',buttons:0,clickCount:1});
    await space('keyUp');
  }
  await delay(200);
  const result=await b.invoke((a,src)=>{
    const d=window.__p8Pan;
    document.removeEventListener('pointermove',d.move,true);
    a.map.off('drag',d.drag);
    cancelAnimationFrame(d.frame);
    d.observer.disconnect();d.taskObserver.disconnect();
    delete window.__p8Pan;
    return {t:d.t,tasks:d.tasks,updates:d.updates,positions:d.positions,input:d.input,
      dragged:d.dragged,initialCenter:src.initialCenter,finalCenter:a.map.getCenter().lng};
  },src);
  const moved=Math.max(...result.positions)-Math.min(...result.positions);
  assert.ok(result.dragged>10&&moved*2**src.zoom>Math.min(width*.7,360),'Pointer did not move the camera '+JSON.stringify({src,moved,dropped,peak,frames:result.t.length,sent:sent.length,width,lastX,rate,dragged:result.dragged,updates:result.updates.length,input:result.input.length,final:result.finalCenter,first:result.positions.slice(0,3)}));
  const gaps=values=>distribution(values.slice(1).map((v,i)=>v-values[i]));
  const pointer={rate,peak,dropped,dispatches:sent.length,received:result.input.length,drags:result.dragged,
    sentIntervalMs:gaps(sent),receivedIntervalMs:gaps(result.input.map(t=>t[0])),moved};
  return {...result,start,end:start+duration,pointer,sent,calls:[]};
}
