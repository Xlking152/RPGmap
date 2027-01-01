// Same camera trajectory at different room policies and map densities.
// The scripted Leaflet pan is separate from real pointer latency tests.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { withLocalGM } from './p8-chrome.mjs';
import { dragStreet } from './p8-pointer.mjs';
import { withTrace, motionReport, cadence, distribution } from './p8-frames.mjs';
import { inputMap, placeActors, device, readStats, editScene, breach, waitImages } from './p8-cases.mjs';

const {values:opts}=parseArgs({options:{
  resources:{type:'string'},fixtures:{type:'string'},output:{type:'string'},
  historical:{type:'string'},pointer:{type:'boolean'},rate:{type:'string',default:'165'},
  headless:{type:'boolean'},cases:{type:'string'},seconds:{type:'string',default:'60'},rounds:{type:'string',default:'3'}
}});
const {resources,fixtures,output,headless=false}=opts;
const seconds=Number(opts.seconds), rounds=Number(opts.rounds),rate=Number(opts.rate);
assert.ok(Number.isInteger(rate)&&rate>=30&&rate<=360);
assert.ok(resources&&fixtures&&output,'--resources DIR --fixtures DIR --output DIR [--cases NAME,NAME] [--headless]');
assert.ok(Number.isInteger(seconds)&&seconds>=2&&seconds<=60&&Number.isInteger(rounds)&&rounds>=1&&rounds<=8);
const matrix=[
  {kind:'small'}, {kind:'inn'}, {kind:'lanzhou'}, {kind:'towers'},
  ...(opts.historical?[{kind:'historic'}]:[]),
  ...['city10','city20'].flatMap(kind=>['full','visible','prefetch'].map(mode=>({kind,mode}))),
  ...['mixed','city50','city100'].flatMap(kind=>[
    {kind},{kind,view:'roofs'},{kind,view:'far'},{kind,view:'night'},
    {kind,view:'static'},{kind,view:'dynamic'}
  ])
].map(({kind,mode='visible',view='street'})=>({kind,mode,view,name:[kind,view,mode].join('-')}));
const names=opts.cases?.split(',')??matrix.map(c=>c.name);
const selected=names.map(n=>{const c=matrix.find(c=>c.name===n);assert.ok(c,'Unknown case '+n);return c;});
const save=(file,data)=>writeFile(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
await mkdir(output,{recursive:true});

function camera(kind,view,map) {
  if(kind==='historic')return {origin:[2880,2500],zoom:3,width:1580};
  const y=map.height/2;
  if(kind==='lanzhou')return {origin:[3385,2409.75],zoom:5,width:960};
  if(['small','inn','towers'].includes(kind))return {
    origin:[map.width*.3,y],zoom:5,width:Math.round(Math.min(960,map.width*.4*32))};
  if(view==='far')return {origin:[map.width/2-50,y],zoom:2,width:400};
  if(view==='static'||view==='dynamic')return {origin:[62,15.6],zoom:5,width:480};
  return {origin:[32,15.6],zoom:5,width:3712};
}

async function load(b,c,meta,cam) {
  const stress=['dynamic','static'].includes(c.view);
  const info={changes:[],fields:[]};
  await b.view(cam.origin,cam.zoom);
  if(meta.houses?.length){
    await b.invoke((a,roof)=>a.floors.setRoofMode(roof),c.view==='roofs'?'auto':'reveal-interior');
    const night=c.view==='night'||stress;
    const pts=stress?Array.from({length:50},(_,i)=>[51+(i%25)*1.5,19.3+Math.floor(i/25)*1.5]):[meta.spawn];
    await placeActors(b,pts,{floorId:meta.floorId});
    if(night)await b.invoke(async a=>{
      const sceneId=a.world.getActiveScene().id;
      await a.world.performOperations([{type:'scene.settings.patch',payload:{
        sceneId,patch:{ambientMode:'dark',lineOfSightEnabled:true}}}]);
    });
    if(stress) {
      for(let i=0;i<10;i++)info.changes.push(await editScene(b,breach(meta,i),'wall-'+i));
      for(let i=0;i<4;i++){
        const origin={x:51+i*12,y:16.3};
        info.fields.push(await editScene(b,{version:5,mode:'field',origin,floorId:meta.floorId,
          shape:'circle',distance:1.25,config:{kind:'fire'}},'fire-'+i));
      }
      if(c.view==='dynamic')await b.invoke(()=>{
        const opt=document.querySelector('input[name="fieldMotion"]');
        if(!opt.checked)opt.click();
      });
    }
  }
  await b.view(cam.origin,cam.zoom);
  await waitImages(b);
  const st=await readStats(b);
  if(meta.houses?.length){
    assert.equal(st.details.mode,c.mode);
    assert.ok(st.tokens===(stress?50:1));
    if(c.view==='night'||stress)assert.equal(st.lighting,'dark');
  }
  if(stress){
    assert.equal(st.changes,10);
    assert.equal(st.areas,4);
    assert.ok(st.fields.visible>0);
    assert.equal(st.fields.playing,c.view==='dynamic');
  }
  return info;
}

async function measure(b,c,cam,dir,round) {
  await b.view(cam.origin,cam.zoom);
  await delay(350);
  const before=await readStats(b);
  const prefix=path.join(dir,'round-'+round);
  if(round===1)await b.screen(prefix+'-start.png');
  const {value:data,trace}=await withTrace(b,()=>opts.pointer?dragStreet(b,cam,seconds*1000,rate):b.invoke(async (a,cam,duration)=>{
    const pane=document.querySelector('#map .leaflet-map-pane');
    if(!pane||a.getTool()!=='pan')throw Error('Not on the playing map');
    const t=[],updates=[],calls=[],tasks=[];
    const observer=new PerformanceObserver(list=>{for(const entry of list.getEntries())tasks.push([entry.startTime,entry.duration]);});
    observer.observe({entryTypes:['longtask']});
    let first,start,end,lastX=0,style=pane.style.transform;
    const initialCenter=a.map.getCenter().lng;
    await new Promise((resolve,reject)=>{
      const onHidden=()=>{if(document.hidden)reject(Error('Local measurement lost foreground visibility'));};
      document.addEventListener('visibilitychange',onHidden,{once:true});
      function tick(now){
        try {
          if(document.hidden||!window.__p8Trace.visible)throw Error('Local measurement lost foreground visibility');
          if(first===undefined){first=now;start=first+1000;end=start+duration;}
          const progress=(now-first)*.48/cam.width;
          const x=Math.round(cam.width*Math.abs((progress+1)%2-1));
          const b=performance.now();
          if(lastX!==x)a.map.panBy([x-lastX,0],{animate:false});
          const transform=pane.style.transform;
          const changed=performance.now();
          if(style!==transform)updates.push(changed);
          if(now>=start&&now<end)calls.push(changed-b);
          style=transform;
          lastX=x;
          t.push(now);
          if(now>=end+100){document.removeEventListener('visibilitychange',onHidden);resolve();}
          else requestAnimationFrame(tick);
        } catch(error){reject(error);}
      }
      requestAnimationFrame(tick);
    });
    observer.disconnect();
    return {t,updates,calls,tasks,start,end,initialCenter,finalCenter:a.map.getCenter().lng,lastX};
  },cam,seconds*1000));
  await delay(240);
  const after=await readStats(b);
  if(round===1)await b.screen(prefix+'-end.png');
  const {updates,start,end,t,tasks,calls,initialCenter,finalCenter,lastX}=data;
  if(!opts.pointer)assert.ok(updates.length>1&&Math.abs((finalCenter-initialCenter)*2**before.zoom-lastX)<1,'Viewport did not track pan');
  if(c.view==='dynamic')assert.ok(after.fields.frames>before.fields.frames&&after.fields.playing,'Effects stopped');
  const {frames,...quality}=trace;
  const counts=motionReport(trace,updates,start,end);
  const report={round,quality,...counts,before,after,pointer:data.pointer,callbacks:cadence(t,start,end),panCallMs:distribution(calls),
    longTasks:distribution(tasks.filter(([at,len])=>at+len>=start&&at<end).map(x=>x[1])),
    complete:!headless&&trace.reliable&&seconds===60&&rounds>=3};
  await writeFile(prefix+'.json.gz',gzipSync(JSON.stringify({trace,data})),{flag:'wx'});
  await save(prefix+'.json',report);
  const {fps,slowestSecond,intervals}=report.effective;
  console.log(c.name,round,JSON.stringify({fps,p95:intervals.p95,p99:intervals.p99,max:intervals.max,
    slowestSecond,pass:report.pass,reliable:quality.reliable,peakBuffer:quality.peakBuffer,pan95:report.panCallMs.p95}));
  return report;
}

const results=[];
for(const c of selected){
  const dir=path.join(output,c.name);
  await mkdir(dir);
  const {mapFile,meta}=await inputMap(resources,fixtures,c.kind,opts.historical);
  try{
    await withLocalGM({resources,mapFile,mode:c.mode,headless},async b=>{
      if(meta.fingerprint)assert.equal(b.map.fingerprint,meta.fingerprint);
      const hardware=await device(b);
      const size=await b.invoke(a=>({width:a.mapPackage.width,height:a.mapPackage.height,id:a.mapPackage.id}));
      if(meta.id)assert.equal(size.id,meta.id);
      if(c.kind==='historic')assert.equal(size.id,'northern-song-lanzhou-1104');
      const cam=camera(c.kind,c.view,size);
      const setup=await load(b,c,meta,cam);
      const summary={...c,input:opts.pointer?'pointer':'panBy',map:b.map,hardware,seconds,rounds,cam,size,loadMs:b.loadMs,setup,measurements:[]};
      await save(path.join(dir,'config.json'),summary);
      for(let i=1;i<=rounds;i++){
        const result=await measure(b,c,cam,dir,i);
        summary.measurements.push(result);
        if(!headless&&(!result.quality.focused||!result.quality.visible))throw Error('Local measurement lost foreground visibility');
      }
      summary.issues=b.issues;
      summary.passed=!b.issues.length&&summary.measurements.every(r=>r.complete&&r.pass);
      await save(path.join(dir,'report.json'),summary);
      results.push({name:c.name,passed:summary.passed,issues:b.issues.length});
      if(b.issues.length)process.exitCode=1;
    });
  } catch(error){
    process.exitCode=1;
    console.error(c.name,error);
    const failure={name:c.name,error:String(error)};
    await save(path.join(dir,'failure.json'),failure);
    results.push(failure);
    if(!headless)break;
  }
}
await save(path.join(output,'matrix.json'),results);
