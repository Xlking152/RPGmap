// Input-to-DOM and compositor evidence for the map editor. Default runs
// headless for correctness. Only --visible may produce presentation results.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalGM, waitFor } from './p8-chrome.mjs';
import { withTrace, distribution, motionReport } from './p8-frames.mjs';
import { device } from './p8-cases.mjs';
import { precisePacer } from './p8-drawing-clock.mjs';
import { newProject, rectangle, validateProject } from '../src/map-editor/project.js';
import { planProject } from '../src/map-editor/architecture.js';

const resources=process.argv[2], headless=!process.argv.includes('--visible');
const precise=process.argv.includes('--precise');
if(!resources) throw Error('node scripts/p8-drawing.mjs <desktop-stage/resources> [--visible] [--seconds=2] [--repeat=8] [--rate=90] [--precise]');
function option(key,defaultValue,max) {
  const prefix='--'+key+'=';
  const value=Number(process.argv.find(v=>v.startsWith(prefix))?.slice(prefix.length)??defaultValue);
  assert.ok(Number.isInteger(value)&&value>=1&&value<=max,key);
  return value;
}
const seconds=option('seconds',2,60),repeat=option('repeat',8,60),rate=option('rate',90,240);
const reportDir=join(import.meta.dirname,'..','output','p8-compat-myb','drawing-'+Date.now());
await mkdir(reportDir,{recursive:true});
console.log(JSON.stringify({stage:'start',reportDir,resources,headless,seconds,repeat,rate,precise}));

// Asymmetric linked pair based on the P3 test inn. A turn changes all four
// exterior walls, the flight of stairs and the upper storey of just one inn.
function project(){
  const p={...newProject(),name:'城门客栈',grid:{cols:36,rows:20,meters:1.5},objects:[
    {id:'hall',kind:'ground',terrain:'slab',points:rectangle([3,3],[15,15])},
    ...[['north',[3,3],[15,3]],['east',[15,3],[15,15]],['south',[3,15],[15,15]],['west',[3,3],[3,15]]]
      .map(([id,start,end])=>({id,kind:'wall',start,end,material:'brick',thickness:.25})),
    {id:'door',kind:'door',wallId:'south',offset:5.25,width:1.65,open:false},
    {id:'win',kind:'window',wallId:'south',offset:9.75,width:1.5,open:true},
    {id:'stairs',kind:'stair',start:[7,6],end:[7,9],width:2.5,rise:'straight'},
    {id:'lamp',kind:'light',at:[12,12],bright:3,dim:6,preset:'campfire',lit:true,color:'#ffad45'},
    {id:'table',kind:'ground',terrain:'table',points:rectangle([11,6],[13,7])},
    {id:'entry',kind:'spawn',at:[8.25,18.75],radius:4},
  ]};
  for(const command of [{action:'generate',first:2,last:2},{action:'copy',count:1,step:[18,0],turn:0}])
    Object.assign(p,planProject(p,{source:'hall',linked:true,...command}).patch);
  validateProject(p);
  return p;
}

// This function executes in the isolated page. Only trusted input counts.
// A preview is accepted only if the SVG endpoint matches the pointer, a
// turn changes the linked wall, or the expected floor/pawn really appears.
function instrument(){
  const q=s=>document.querySelector(s);
  const canvas='svg.map-drawing';
  let task,pending;
  const wall=id=>q(canvas+' polyline[data-id="'+id+'"]')?.getAttribute('points');
  const check=()=>{
    if(!pending)return;
    const {kind,arg}=task;
    let ok=false;
    if(kind==='open')ok=!!q('dialog.map-editor[open] '+canvas+'[viewBox]');
    if(kind==='brush'||kind==='vertex'){
      const polygon=q(canvas+' polygon[stroke-dasharray="6 3"]');
      const vertex=q(canvas+' circle[data-draft="0"]');
      if(!polygon || kind==='vertex'&&!vertex)return;
      const p=kind==='brush'?polygon.points.getItem(polygon.points.numberOfItems-1):
        {x:vertex.cx.baseVal.value,y:vertex.cy.baseVal.value};
      const at=new DOMPoint(p.x,p.y).matrixTransform(task.transform);
      const fingerprint=p.x+','+p.y;
      ok=Math.hypot(at.x-pending.x,at.y-pending.y)<1.5&&fingerprint!==task.last;
      if(ok)task.last=fingerprint;
    }
    if(kind==='level'){
      ok=q('.map-editor .rpgmap-floor-btn.active')?.textContent===arg.label&&
        !!q(canvas+' [data-id="'+arg.id+'"]')&&!q(canvas+' [data-id="'+arg.hidden+'"]');
    }
    if(kind==='turn')ok=!!wall(arg)&&wall(arg)!==task.previous&&q('.map-editor footer').textContent.includes('预览中');
    if(kind==='apply')ok=!!wall(arg)&&wall(arg)===task.previous&&q('.map-editor footer').textContent.includes('已应用');
    const pawn=q(canvas+' circle[data-pawn="probe-0"]');
    if(kind==='trial')ok=!!pawn;
    if(kind==='walk')ok=!!pawn&&Math.hypot(pawn.cx.baseVal.value-arg[0],pawn.cy.baseVal.value-arg[1])<.05;
    if(kind==='stop')ok=!pawn&&q('.map-editor footer').textContent.includes('已退出试跑');
    if(!ok)return;
    pending.feedback=performance.now();
    pending=null;
  };
  const observer=new MutationObserver(check);
  observer.observe(document.body,{childList:true,attributes:true,subtree:true,characterData:true});
  const input=e=>{
    if(!task||!e.isTrusted||e.type!==task.event)return;
    if(e.type==='pointermove'&&(!(e.buttons&1)||!e.altKey)){
      task.extraPointerMoves++;
      return;
    }
    pending={time:e.timeStamp,dispatch:performance.now(),x:e.clientX,y:e.clientY};
    task.samples.push(pending);
  };
  for(const type of ['pointermove','click','pointerdown'])document.addEventListener(type,input,true);
  window.__p8Drawing={
    start(kind,arg){
      const drag=kind==='brush'||kind==='vertex';
      task={kind,arg,extraPointerMoves:0,event:drag?'pointermove':kind==='walk'?'pointerdown':'click',samples:[],
        previous:kind==='turn'||kind==='apply'?wall(arg):null,
        transform:drag?q(canvas).getScreenCTM():null,start:performance.now()};
      if((kind==='turn'||kind==='apply')&&!task.previous)throw Error('Missing linked wall '+arg);
    },
    interrupted(){return !!task?.extraPointerMoves},
    ready(){return task?.samples.length&&!pending},
    finish(){
      const {kind,start,samples,extraPointerMoves}=task;
      task=pending=null;
      return {kind,start,end:performance.now(),samples,extraPointerMoves};
    }
  };
}

async function loadProject(b,path,name){
  let chooser;
  await b.send('DOM.enable');
  const off=b.on((method,p)=>{if(method==='Page.fileChooserOpened')chooser=p});
  await b.send('Page.setInterceptFileChooserDialog',{enabled:true});
  try {
    await b.button('打开工程');
    await waitFor(()=>chooser,'project picker',4000);
    assert.equal(chooser.mode,'selectSingle');
    await b.send('DOM.setFileInputFiles',{backendNodeId:chooser.backendNodeId,files:[path]});
  }finally{
    off();await b.send('Page.setInterceptFileChooserDialog',{enabled:false});
  }
  await waitFor(()=>b.invoke((_,name)=>document.querySelector('.map-editor input[aria-label="地图名称"]')?.value===name,name),
    'open '+name,8000);
}
const pick=(b,title,value)=>b.invoke((_,title,value)=>{
  const el=document.querySelector('.map-editor select[aria-label="'+title+'"]');
  if(!el||![...el.options].some(i=>i.value===value))throw Error('Unknown choice '+title+' '+value);
  el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));
},title,value);
const locationOf=(b,x,y)=>b.invoke((_,x,y)=>{
  const p=new DOMPoint(x,y).matrixTransform(document.querySelector('svg.map-drawing').getScreenCTM());
  return [p.x,p.y];
},x,y);
const buttonLabel=(b,kind,arg)=>b.invoke((_,kind,arg,headless)=>{
  const trace=window.__p8Trace;
  if(!headless&&(document.hidden||!document.hasFocus()||trace?.visible===false||trace?.focused===false))
    throw Error('Editor lost visibility or focus before '+kind);
  window.__p8Drawing.start(kind,arg);
},kind,arg,headless);

async function measure(b,steps,kind,label,arg){
  await buttonLabel(b,kind,arg);
  if(kind==='walk')await b.click(...await locationOf(b,...arg));
  else await b.button(label);
  await waitFor(()=>b.evaluate('window.__p8Drawing.ready()'),kind+' feedback',5000);
  const observed=await b.evaluate('window.__p8Drawing.finish()');
  assert.equal(observed.samples.length,1);
  steps.push(observed);
  await delay(90);
}
async function stroke(b,steps,kind,warming=false){
  const count=warming?36:seconds*rate;
  const box=await b.invoke((_,kind)=>{
    const svg=document.querySelector('svg.map-drawing'),vertex=svg.querySelector('circle[data-draft="0"]');
    const p=kind==='brush'?new DOMPoint(18,12):new DOMPoint(vertex.cx.baseVal.value,vertex.cy.baseVal.value);
    const matrix=svg.getScreenCTM(),c=p.matrixTransform(matrix);
    return {x:c.x,y:c.y,unit:matrix.a};
  },kind);
  const point=i=>{
    const t=i/count*2*Math.PI, wave=1+.046*Math.sin(12*t);
    const [x,y]=kind==='brush'?[11*wave*Math.cos(t),8*wave*Math.sin(t)]:
      [.32*Math.cos(t*(warming?1:seconds*2)),.125*Math.sin(t*(warming?1:seconds*2))];
    if(kind==='vertex'&&i===0)return [box.x,box.y];
    return [box.x+x*box.unit,box.y+y*box.unit];
  };
  await b.mouse('mouseMoved',...point(0));
  await b.mouse('mousePressed',...point(0),{button:'left',buttons:1,clickCount:1,modifiers:1});
  const clock=precise?await precisePacer(rate,count):null;
  const pending=[],sentAt=[];
  let interrupted=false,observed;
  try{
    await buttonLabel(b,kind);
    const started=performance.now();
    clock?.start(started);
    for(let i=1;i<=count;i++){
      if(!headless&&i%Math.min(36,rate)===0&&!(await b.evaluate("document.hasFocus()&&!document.hidden&&window.__p8Trace?.visible!==false&&window.__p8Trace?.focused!==false&&!window.__p8Drawing.interrupted()"))){
        interrupted=true;
        break;
      }
      if(clock)await clock.read(i);
      else {
        const wait=started+i*1000/rate-performance.now();
        if(wait>1)await delay(wait);
      }
      sentAt.push(performance.now()-started);
      pending.push(b.mouse('mouseMoved',...point(i),{button:'left',buttons:1,modifiers:1}));
      // Preserve wire order without coupling every input to the preceding
      // presentation. Bound any backlog to three dispatched events.
      if(pending.length>=3)await pending.shift();
    }
    await Promise.all(pending);
    observed=await b.evaluate('window.__p8Drawing.finish()');
  }finally{await clock?.dispose()}
  observed.requested=sentAt.length;
  observed.sentAt=sentAt;
  steps.push(observed);
  if(!headless&&observed.extraPointerMoves)throw Error('Unexpected pointer movement during '+kind);
  if(interrupted)throw Error('Editor hidden or focus lost during '+kind);
  await delay(70);
  await b.mouse('mouseReleased',...point(count),{button:'left',buttons:0,clickCount:1,modifiers:1});
  assert.ok(observed.samples.some(e=>e.feedback),'no valid '+kind+' visual changes');
  await waitFor(()=>b.evaluate("document.querySelectorAll('circle[data-draft]').length>3"),'closed outline',4000);
  const closed=await b.invoke((_,expected)=>{
    const p=document.querySelector('svg.map-drawing circle[data-draft="0"]');
    const actual=new DOMPoint(p.cx.baseVal.value,p.cy.baseVal.value).matrixTransform(p.getScreenCTM());
    return {points:document.querySelectorAll('svg.map-drawing circle[data-draft]').length,
      endpointError:Math.hypot(actual.x-expected[0],actual.y-expected[1])};
  },point(kind==='brush'?0:count));
  observed.closed=closed;
  assert.ok(closed.endpointError<1.5,'Draft changed final endpoint by '+closed.endpointError+' px');
  if(!warming)await b.screen(join(reportDir,kind+'.png'));
}

async function exercise(b,phase){
  const steps=[],fixture=project();
  const path=join(b.root,'pair.rpgmap-project.json');
  await writeFile(path,JSON.stringify(fixture),{flag:'wx'});
  await b.button('地图');
  await b.invoke(instrument);
  await phase('open',steps,()=>measure(b,steps,'open','地图编辑'));
  await b.button('轮廓');
  await pick(b,'轮廓','freehand');
  await stroke(b,[],'brush',true);
  await stroke(b,[],'vertex',true);
  await b.button('轮廓');
  await pick(b,'轮廓','freehand');
  await phase('brush',steps,()=>stroke(b,steps,'brush'));
  const first=()=>b.evaluate("document.querySelector('circle[data-draft]').getAttribute('cx')");
  const previous=await first();
  await phase('vertex',steps,()=>stroke(b,steps,'vertex'));
  assert.notEqual(await first(),previous);
  for(const type of ['rawKeyDown','keyUp'])await b.send('Input.dispatchKeyEvent',
    {type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await loadProject(b,path,fixture.name);
  const link=fixture.links.find(l=>l.kind==='building');
  const wall=link.entries.find(v=>v.source==='north').base.id;
  const upper=fixture.links.find(l=>l.kind==='floor').entries.find(v=>v.source==='north').base.id;
  const floors=await b.invoke(()=>[...document.querySelectorAll('.map-editor .rpgmap-floor-btn')].map(e=>e.textContent));
  const lowerLabel=floors.at(-1),upperLabel=floors.at(-2);
  await phase('level',steps,async()=>{
    for(let i=0;i<repeat;i++){
      await measure(b,steps,'level',upperLabel,{label:upperLabel,id:upper,hidden:'north'});
      await measure(b,steps,'level',lowerLabel,{label:lowerLabel,id:'north',hidden:upper});
    }
  });
  await b.button('建筑');
  await pick(b,'建筑操作','sync');
  await pick(b,'更新范围',link.id);
  await phase('turn',steps,async()=>{
    for(let i=0;i<repeat;i++){
      await measure(b,steps,'turn','整栋旋转 90°',wall);
      await measure(b,steps,'apply','确认应用',wall);
      if(!i)await b.screen(join(reportDir,'turn.png'));
    }
  });
  await b.button('保存工程');
  const saved=await waitFor(async()=>(await readdir(b.downloads)).find(name=>name.endsWith('.rpgmap-project.json')),'saved project');
  const file=join(b.downloads,saved),bytes=await readFile(file);
  const after=JSON.parse(bytes);
  validateProject(after);
  let expected=fixture;
  for(let i=0;i<repeat;i++)expected={...expected,...planProject(expected,{action:'turn',linkId:link.id}).patch};
  const reference=JSON.parse(JSON.stringify(expected));
  assert.deepEqual(after.objects,reference.objects);
  assert.deepEqual(after.links,reference.links);
  await b.button('关闭地图编辑');
  await b.button('地图编辑');
  await loadProject(b,file,after.name);
  const reopenedDir=join(b.root,'reopened');
  await mkdir(reopenedDir);
  await b.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:reopenedDir});
  await b.button('保存工程');
  const again=await waitFor(async()=>(await readdir(reopenedDir)).find(name=>name.endsWith('.rpgmap-project.json')),'reopen project');
  const reopened=JSON.parse(await readFile(join(reopenedDir,again)));
  assert.deepEqual(reopened,after);
  await phase('trial',steps,async()=>{
    for(let i=0;i<repeat;i++){
      await measure(b,steps,'trial','试跑');
      await measure(b,steps,'walk',null,[11.25,21.75]);
      if(!i)await b.screen(join(reportDir,'trial.png'));
      await measure(b,steps,'stop','退出试跑');
    }
  });
  assert.deepEqual(b.issues,[]);
  return {steps,project:{objects:after.objects.length,floors:after.floors.length,projectBytes:bytes.length,reopened:true}};
}

function summarize(trace,steps) {
  const summary={};
  const timeline=steps.flatMap(s=>s.samples).filter(v=>Number.isFinite(v.feedback));
  const next=new Map(timeline.map((v,i)=>[v,timeline[i+1]?.feedback??Infinity]));
  for(const kind of new Set(steps.map(step=>step.kind))){
    const group=steps.filter(s=>s.kind===kind);
    const samples=group.flatMap(s=>s.samples);
    const confirmed=samples.filter(v=>Number.isFinite(v.feedback));
    const frames=[];
    let cursor=0;
    for(const input of confirmed){
      while(cursor<trace.frames.length&&trace.frames[cursor].commit<input.feedback)cursor++;
      const frame=trace.frames[cursor];
      if(frame&&frame.commit<next.get(input))frames.push(frame.end-input.time);
    }
    const motion=['brush','vertex'].includes(kind)?motionReport(trace,confirmed.map(v=>v.feedback),group[0].start,group[0].end):undefined;
    const sentAt=group[0].sentAt;
    const sendIntervals=sentAt&&distribution(sentAt.slice(1).map((t,i)=>t-sentAt[i]));
    summary[kind]={sent:group.reduce((n,g)=>n+(g.requested??1),0),received:samples.length,sendIntervals,
      unmatched:samples.length-confirmed.length,withoutSeparateFrame:confirmed.length-frames.length,
      inputToDispatch:distribution(samples.map(v=>v.dispatch-v.time)),
      inputToDOM:distribution(confirmed.map(v=>v.feedback-v.time)),
      inputToPresentation:trace.reliable?distribution(frames):null,
      ...(trace.reliable?{}:{diagnosticPipeline:distribution(frames)}),motion};
  }
  return summary;
}
await withLocalGM({resources,headless,width:1920,height:1080},async b=>{
  const system={...await device(b),pacer:precise?'worker':'timer'};
  try{
    if(!headless){
      const timings=await b.invoke(async()=>{
        const times=[];
        for(let i=0;i<=60;i++){
          if(document.hidden||!document.hasFocus())throw Error('Editor not in foreground during refresh probe');
          times.push(await new Promise((resolve,reject)=>{
            const guard=setTimeout(()=>reject(Error('Refresh probe interrupted')),1500);
            requestAnimationFrame(t=>{clearTimeout(guard);resolve(t)});
          }));
        }
        return times.slice(1).map((t,i)=>t-times[i]);
      });
      system.rafIntervals=distribution(timings);
      console.log(JSON.stringify({stage:'refresh-probe',screen:system.screen,intervals:system.rafIntervals}));
    }
    const summary={},status={};
    const phase=async(name,steps,action)=>{
      const start=steps.length;
      console.log(JSON.stringify({stage:name+'-start',time:new Date().toISOString()}));
      if(!headless)await waitFor(()=>b.evaluate("document.hasFocus()&&!document.hidden"),'visible editor before '+name,2000);
      let failure;
      const {trace}=await withTrace(b,async()=>{
        try { await action(); }
        catch(error) { failure=error; }
      });
      const subset=steps.slice(start);
      const metrics=summarize(trace,subset);
      const {frames,...flags}=trace;
      Object.assign(summary,metrics);
      if(!headless&&(!trace.focused||!trace.visible))failure??=Error('Editor lost visibility or focus during '+name);
      if(failure)flags.failed=failure.message;
      status[name]=flags;
      await writeFile(join(reportDir,name+'.json'),JSON.stringify({system,resources,seconds,repeat,rate,steps:subset,trace,summary:metrics,failed:flags.failed}));
      console.log(JSON.stringify({stage:name,reportDir,flags}));
      if(failure)throw failure;
    };
    const value=await exercise(b,phase);
    await writeFile(join(reportDir,'record.json'),JSON.stringify({system,repeat,seconds,rate,resources,...value,status,summary},null,2));
    console.log(JSON.stringify({reportDir,system,project:value.project,status}));
    for(const [kind,row] of Object.entries(summary))console.log(JSON.stringify({kind,...row}));
  }catch(error){
    const visible=await b.evaluate("!document.hidden").catch(()=>false);
    if(visible)await b.screen(join(reportDir,'failed.png')).catch(()=>{});
    await writeFile(join(reportDir,'interrupted.json'),JSON.stringify({visible,system,resources,seconds,repeat,rate,error:error.stack,issues:b.issues}));
    console.error(reportDir,await b.evaluate("document.querySelector('.map-editor footer')?.innerText").catch(()=>''),b.issues);
    throw error;
  }
});
