// A real World, real GM and hosted recovery points. The same short walk and
// view changes are repeated as permanent terrain events accumulate.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir,readFile,writeFile,readdir,stat,appendFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { withLocalGM,waitFor } from './p8-chrome.mjs';
import { distribution,withTrace,presentedAfter } from './p8-frames.mjs';
import { inputMap,device,placeActors,readStats,editScene,waitImages } from './p8-cases.mjs';

const {values:o}=parseArgs({options:{
  output:{type:'string'},resources:{type:'string'},fixtures:{type:'string'},
  historical:{type:'string'},kinds:{type:'string'},headless:{type:'boolean'},
  steps:{type:'string',default:'10,50,100'},modes:{type:'string',default:'static,dynamic'}
}});
const {output,resources,fixtures,headless=false}=o;
const steps=o.steps.split(',').map(Number);
assert.ok(output&&fixtures&&resources&&steps.length&&steps.every((x,i)=>Number.isInteger(x)&&x>0&&x<=100&&(!i||steps[i-1]<x)));
await mkdir(output,{recursive:true});
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});

function pit(site,i){
  // First follow one lane. The next passes deepen just the initial pits
  // without changing the path or covering the test actor.
  const {x,y,scale,floorId}=site;
  const cx=x+(i%20-10)*1.5/scale,cy=y-2.8/scale;
  const origin={x:cx,y:cy};
  const r=(i<20 ? .54 : .42)/scale;
  return {version:4,mode:i<20?'pit':'deepen',scope:'current',shape:'polygon',
    depth:i<20?1.5:.25,origin,floorId,points:[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[cx+a*r,cy+b*r])};
}
async function snapshot(b) {
  const {worldId,sceneId,events,lights,fields,tokens}=await b.invoke(a=>{
    const s=a.world.getActiveScene();
    return {worldId:a.world.get().id,sceneId:s.id,events:s.sceneEvents||[],lights:s.lights||[],
      fields:s.fields||[],tokens:s.tokens.map(t=>[t.id,t.x,t.y,t.floorId])};
  });
  return {worldId,sceneId,events:hash(events),lights:hash(lights),fields:hash(fields),tokens,
    changes:events.length,fire:fields.length};
}
async function backup(b,expected){
  const {worldId,sceneId}=expected;
  assert.ok(/^[a-z0-9_-]+$/i.test(worldId));
  const t=performance.now();
  const receipt=await b.api('worlds/backup',{worldId});
  const ms=performance.now()-t;
  assert.ok(/^[a-z0-9-]+$/i.test(receipt.id));
  const data=await readFile(path.join(b.root,'data','backups',receipt.id+'.json'));
  const {checksum,record}=JSON.parse(data);
  assert.equal(hash(record),checksum);
  assert.equal(checksum,receipt.checksum);
  const world=record.snapshot.state.preferences.worldV2;
  const scene=world.scenes.find(s=>s.id===sceneId);
  assert.equal(hash(scene.sceneEvents||[]),expected.events);
  assert.equal(hash(scene.fields||[]),expected.fields);
  assert.equal(hash(scene.lights||[]),expected.lights);
  const dir=path.join(b.root,'data','worlds',worldId),files={};
  for(const f of await readdir(dir,{withFileTypes:true}))if(f.isFile())files[f.name]=(await stat(path.join(dir,f.name))).size;
  return {ms,bytes:data.length,worldBytes:Buffer.byteLength(JSON.stringify(world)),revision:record.snapshot.revision,files};
}

function listen(b){
  const messages=[];
  const stop=b.on((method,data)=>{
    if(!['Network.webSocketFrameSent','Network.webSocketFrameReceived'].includes(method))return;
    const text=data.response.payloadData;
    let type;
    try{type=JSON.parse(text).type;}catch{return;}
    if(typeof type==='string'&&/^(document\.batch|world\.(operation|patch|snapshot))/.test(type)){
      messages.push({type,bytes:Buffer.byteLength(text)});
    }
  });
  return {stop,drain:()=>messages.splice(0)};
}
async function position(b,site,motion){
  await b.view([site.x,site.y],5);
  await b.invoke((a,floor,motion)=>{
    a.floors.setActiveFloor(floor,true);
    a.floors.setRoofMode('reveal-interior');
    const opt=document.querySelector('input[name="fieldMotion"]');
    if(opt.checked!==motion)opt.click();
  },site.floorId,motion);
  await waitImages(b);
}
async function interact(b,site){
  return b.invoke(async(a,s)=>{
    const clock=()=>performance.now();
    const tokenId='p8-0',updates=[];
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()));
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const run=(name,fn)=>async()=>{
      const begin=clock();
      await fn();
      const complete=clock();
      await frame();await frame();
      updates.push({name,begin,complete,afterFrames:clock()});
    };
    for(const zoom of [4,5])await run('zoom-'+zoom,()=>{
      a.map.setZoom(zoom,{animate:false});
      if(a.map.getZoom()!==zoom)throw Error('Zoom did not change');
    })();
    if(s.other)for(const floor of [s.other,s.floorId])await run('floor-'+floor,()=>{
      a.floors.setActiveFloor(floor,true);
      if(a.floors.getActiveFloorId()!==floor)throw Error('Floor did not change');
    })();
    for(const x of [s.x+3/s.scale,s.x]){
      const to={x,y:s.y};
      await run('preview-path',()=>{
        const check=a.movementFast.inspectTokenPath(tokenId,[to]);
        if(!check.valid)throw Error('Repeated route blocked '+check.code+' '+check.reason);
      })();
      await run('move',async()=>{
        const move=await a.movementFast.moveTokenPath([tokenId],tokenId,[to]);
        const t=a.tokens.get(tokenId);
        if(!move.valid||t.x!==to.x||t.y!==to.y||Math.abs(move.costMeters-3)>.001)throw Error('Wrong result '+JSON.stringify(move));
      })();
      const start=clock();
      while(a.renderer.isTokenMoving(tokenId)&&clock()-start<2500)await wait(20);
      const point=a.renderer.getVisualTokenPoint(tokenId);
      if(point?.x!==to.x||point?.y!==to.y)throw Error('Animation did not reach saved token');
    }
    return updates;
  },site);
}
async function run(b,kind,mode,dir,meta){
  const motion=mode==='dynamic',lan=kind==='lanzhou';
  const [x,y]=lan?[18,19.3]:kind==='historic'?[2900,2500]:meta.spawn;
  if(meta.fingerprint)assert.equal(b.map.fingerprint,meta.fingerprint);
  if(lan)assert.equal(await b.invoke(a=>a.mapPackage.id),'lanzhou-demo-overview');
  const site={x,y,...await b.invoke(a=>{
    const floorId=a.floors.getActiveFloorId(),list=a.floors.list().filter(f=>f.kind!=='roof'&&!f.isRoof);
    return {scale:a.mapPackage.metersPerUnit||1,floorId,other:list.find(f=>f.id!==floorId)?.id||null};
  })};
  const report={kind,mode,site,hardware:await device(b),map:b.map,loadMs:b.loadMs,stages:[]};
  const packets=listen(b);
  const log=x=>appendFile(path.join(dir,'steps.ndjson'),JSON.stringify(x)+'\n');
  try{
    await position(b,site,motion);
    await placeActors(b,[[x,y]],{floorId:site.floorId});
    const flame={version:5,mode:'field',origin:{x:x+7.5/site.scale,y},floorId:site.floorId,
      shape:'circle',distance:1.2,config:{kind:'fire'}};
    report.field=await editScene(b,flame,'lasting');
    let saved=await snapshot(b);
    assert.equal(saved.changes,0);assert.equal(saved.fire,1);
    report.initial=await backup(b,saved);
    await waitFor(()=>b.invoke((a,value)=>a.getSceneRenderDiagnostics().fields?.playing===value,motion),'field presentation');
    const record=await readStats(b);
    assert.equal(record.fields.playing,motion);
    await save(path.join(dir,'start.json'),{...report,record});
    let i=0;
    for(const count of steps){
      const edits=[];
      packets.drain();
      while(i<count){
        const res=await editScene(b,pit(site,i),'pit-'+i);
        const event={i:i+1,...res,packets:packets.drain()};
        await log(event);
        edits.push(event);
        i++;
      }
      saved=await snapshot(b);
      assert.equal(saved.changes,count);
      const before=await readStats(b);
      const extra={...pit(site,0),origin:{x:x-2/site.scale,y:y+2.5/site.scale},
        shape:'circle',distance:.6};
      delete extra.points;
      const id='extra-'+count;
      const probe=await editScene(b,extra,id);
      const undoMs=await b.invoke(async(a,id)=>{
        const sceneId=a.world.getActiveScene().id,t=performance.now();
        await a.world.performOperations([{type:'scene.area.undo',payload:{sceneId,resolutionId:'env-p8-'+id}}]);
        return performance.now()-t;
      },id);
      assert.deepEqual(await snapshot(b),saved,'Undo changed unrelated campaign state');
      await wait(160);
      const {value:actions,trace}=await withTrace(b,()=>interact(b,site));
      for(const a of actions){
        const presented=presentedAfter(trace,a.complete);
        a.screenMs=presented===null?null:presented-a.begin;
        a.completeMs=a.complete-a.begin;
      }
      assert.deepEqual(await snapshot(b),saved,'Round trip changed terrain or final actor position');
      const after=await readStats(b);
      assert.equal(after.fields.playing,motion);
      if(motion)assert.ok(after.fields.frames>before.fields.frames || before.fields.visible===0);
      const storage=await backup(b,saved);
      await b.screen(path.join(dir,count+'-before.png'));
      const restarted=await b.restartHost();
      await position(b,site,motion);
      const reopened=await snapshot(b);
      assert.deepEqual(reopened,saved,'Mismatch after restarting campaign');
      const loaded=await readStats(b);
      assert.equal(loaded.changes,count);
      assert.equal(loaded.areas,1);
      await b.screen(path.join(dir,count+'-after.png'));
      const {frames,...quality}=trace;
      const batch=r=>distribution(edits.map(r));
      const bytes=pattern=>batch(e=>e.packets.filter(p=>pattern.test(p.type)).reduce((s,p)=>s+p.bytes,0));
      const stage={count,batch:edits.length,previewMs:batch(e=>e.previewMs),confirmMs:batch(e=>e.confirmationMs),
        operationBytes:bytes(/^(document\.batch|world\.operation)$/),patchBytes:bytes(/\.committed$/),
        before,probe,undoMs,quality,actions,after,storage,restarted,loaded,identity:reopened};
      await save(path.join(dir,count+'-frames.json'),frames);
      await save(path.join(dir,count+'.json'),stage);
      report.stages.push(stage);
      console.log(kind,mode,count,JSON.stringify({preview:stage.previewMs.p95,confirm:stage.confirmMs.p95,
        undoMs,worldBytes:storage.worldBytes,patch:stage.patchBytes.p95,loadMs:restarted.loadMs,reliable:quality.reliable}));
      if(!headless&&(!quality.visible||!quality.focused))throw Error('Local measurement lost foreground visibility');
    }
    assert.deepEqual(b.issues,[]);
    await save(path.join(dir,'report.json'),{...report,issues:b.issues});
  }catch(error){
    const diagnostic=await readStats(b).catch(()=>null);
    await b.screen(path.join(dir,'failure.png')).catch(()=>{});
    await save(path.join(dir,'failure.json'),{error:String(error),stack:error.stack,diagnostic,issues:b.issues});
    throw error;
  }finally{packets.stop();}
}
const defaults=o.historical?'small,lanzhou,historic,city100':'small,lanzhou,city100';
for(const kind of (o.kinds||defaults).split(',')){
  assert.ok(['small','lanzhou','historic','city100','mixed'].includes(kind));
  const {meta,mapFile}=await inputMap(resources,fixtures,kind,o.historical);
  for(const mode of o.modes.split(',')){
    assert.ok(['static','dynamic'].includes(mode));
    const dir=path.join(output,kind+'-'+mode);
    await mkdir(dir);
    await withLocalGM({resources,mapFile,headless},b=>run(b,kind,mode,dir,meta));
  }
}
