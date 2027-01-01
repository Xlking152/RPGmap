// CDP pointer events through a disposable single-GM map. No fabricated motion
// commits: a mouse release must reach the authoritative path operation.
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalGM, waitFor } from './p8-chrome.mjs';
import { withTrace, distribution, presentedAfter } from './p8-frames.mjs';
import { inputMap, placeActors, setPortal, readStats, device, waitImages } from './p8-cases.mjs';
import { projectArchiveParts } from '../src/map-editor/export.js';
import { buildMapArchive } from '../src/packages/map-archive.js';

const {values:opts}=parseArgs({options:{
  resources:{type:'string'},fixtures:{type:'string'},output:{type:'string'},
  'measure-selection':{type:'boolean'},
  'check-drag-styles':{type:'boolean'},
  headless:{type:'boolean'},kind:{type:'string',default:'city20'},moves:{type:'string',default:'20'}
}});
const {resources,fixtures,output,headless=false,kind}=opts;
const moves=Number(opts.moves);
assert.ok(resources&&fixtures&&output&&moves%2===0&&moves>=2&&moves<=60);
const {meta}=await inputMap(resources,fixtures,kind);
assert.ok(meta.houses?.length);
const dir=path.join(fixtures,kind),doorId=meta.houses[0].doorId;
const base=JSON.parse(await readFile(path.join(dir,'project.rpgmap-project.json'),'utf8'));
// One fixed geometry, same calibrated grid and token start. Positions ending
// in .5 are shared by the legacy metre grid and every second 1.5m grid point.
base.grid.origin=[.25,.25];
const parts=await projectArchiveParts(base);
await mkdir(output,{recursive:true});
const save=(file,value)=>writeFile(path.join(output,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'});

async function prepare(b,grid){
  await b.view([13,14.5],5);
  await b.invoke(a=>a.floors.setRoofMode('reveal-interior'));
  await placeActors(b,[[8.5,17.5]],{floorId:meta.floorId});
  await waitImages(b);
  const deviceState=await device(b);
  await b.invoke((a,grid)=>{
    if((a.mapPackage.gridSnap==='cell')!==grid || a.map.getZoom()!==5 || a.getTool()!=='pan')throw Error('Unexpected drag scenario');
    const pane=a.map.getPane('movementPreviewPane'),root=a.map.getContainer(),rect=root.getBoundingClientRect();
    const toMap=(x,y)=>a.map.latLngToLayerPoint({lat:a.mapPackage.height-y,lng:x});
    const snap=x=>grid?Math.round((x-1)/1.5)*1.5+1:Math.round(x-.5)+.5;
    const run=window.p8Input={samples:[],tag:'setup'};
    document.addEventListener('pointermove',e=>{
      if(!e.buttons)return;
      const cursor=a.map.containerPointToLatLng([e.clientX-rect.left,e.clientY-rect.top]);
      const x=snap(cursor.lng),y=snap(a.mapPackage.height-cursor.lat);
      const p=toMap(x,y);
      run.samples.push({type:'move',tag:run.tag,input:e.timeStamp,heard:performance.now(),x,y,px:p.x,py:p.y});
    },true);
    document.addEventListener('pointerup',e=>{
      run.samples.push({type:'up',tag:run.tag,input:e.timeStamp,heard:performance.now()});
    },true);
    new MutationObserver(()=>{
      const ring=pane.querySelector('path:not(.movement-theoretical):not(.token-route-preview):not(.token-route-waypoint)');
      if(!ring)return;
      const d=ring.getAttribute('d');
      const match=/^M(-?[\d.]+)[, ](-?[\d.]+)a/.exec(d);
      if(!match)throw Error('Missing destination ring '+d);
      const blocked=!!pane.querySelector('.token-route-blocked');
      run.samples.push({type:'draw',tag:run.tag,at:performance.now(),px:Number(match[1])+9,py:Number(match[2]),blocked});
    }).observe(pane,{childList:true,subtree:true});
    a.on('movement:committed',event=>{
      const at=performance.now(),token=a.tokens.get('p8-0');
      const first=event.detail?.results?.find(r=>r.action==='token.movePath')?.motion?.[0];
      run.samples.push({type:'commit',tag:run.tag,at,x:token.x,y:token.y,cost:first?.costMeters});
    });
    a.on('token:visual-move-end',e=>{
      if(e.detail?.id==='p8-0')run.samples.push({type:'land',at:performance.now(),tag:run.tag});
    });
  },grid);
  const begin=await readStats(b);
  const coords=([x,y])=>b.invoke((a,x,y)=>{
    const p=a.map.latLngToContainerPoint({lat:a.mapPackage.height-y,lng:x}),r=a.map.getContainer().getBoundingClientRect();
    return [p.x+r.left,p.y+r.top];
  },x,y);
  let down;
  const advance=async ([x,y])=>b.mouse('mouseMoved',x,y,{button:'left',buttons:1});
  const press=async (tag,source)=>{
    down=await coords(source);
    await b.invoke((a,tag)=>{window.p8Input.tag=tag;},tag);
    await b.mouse('mouseMoved',...down);
    await b.mouse('mousePressed',...down,{button:'left',buttons:1,clickCount:1});
    if(await b.invoke(a=>a.movementUi.getState().phase)!=='planning')throw Error('Pointer down missed token: '+tag);
  };
  const release=async (tag,at,expected)=>{
    await b.mouse('mouseReleased',...at,{button:'left',buttons:0,clickCount:1});
    await waitFor(()=>b.invoke((a,expected)=>{
      const t=a.tokens.get('p8-0'),p=a.renderer.getVisualTokenPoint('p8-0');
      return t.x===expected[0]&&t.y===expected[1]&&p?.x===t.x&&p?.y===t.y&&
        a.movementUi.getState().phase==='idle'&&!a.renderer.isTokenMoving('p8-0');
    },expected),'final token position '+tag,4500);
  };
  return {deviceState,begin,coords,advance,press,release};
}
async function probe(b,grid,label) {
  const {deviceState,begin,coords,advance,press,release}=await prepare(b,grid);
  const outside=[8.5,17.5],inside=[8.5,11.5],east=[14.5,17.5];
  const tag=name=>b.invoke((a,name)=>{window.p8Input.tag=name;},name);
  const debug=async()=>b.invoke(a=>({samples:window.p8Input.samples,position:a.tokens.get('p8-0')?.x,
    source:a.vision.getSource(),phase:a.movementUi.getState().phase,preview:a.map.getPane('movementPreviewPane').innerHTML.slice(-900),
    status:document.querySelector('.rpgmap-path-total-label')?.textContent,issues:[]}));
  const move=async(id,from,to)=>{
    const start=await coords(from),end=await coords(to);
    await press(id,from);
    for(let i=1;i<=6;i++){
      await advance(start.map((p,k)=>p+(end[k]-p)*i/6));
      await delay(12);
    }
    await delay(24);
    await release(id,end,to);
  };
  const cancelled=async()=>{
    await b.invoke(a=>a.movementUi.cancel());
    await b.mouse('mouseReleased',...await coords(outside),{button:'left',buttons:0,clickCount:1});
  };
  // Computed styles and hit tests can force layout. Keep these outside the timed trace.
  const checkStyles=async dragging=>{
    const styles=await b.invoke(a=>{
      const root=a.map.getContainer(),base=a.map.getPane('basePane').querySelector('svg.leaflet-image-layer');
      const token=root.querySelector('[data-token-id="p8-0"]'),r=token.getBoundingClientRect();
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-token-id]');
      const read=el=>{const s=getComputedStyle(el);return [s.cursor,s.touchAction,s.pointerEvents];};
      return {panning:a.map.dragging.enabled(),dragging:root.classList.contains('fvtt-token-dragging'),
        base:read(base),token:read(token),hit:hit?.dataset.tokenId};
    });
    assert.deepEqual(styles,{panning:!dragging,dragging,base:['auto','none','none'],token:['pointer','none','auto'],hit:'p8-0'});
  };
  const door=[];
  try{
    const selected=()=>b.invoke(a=>a.getSelectedFeatureId?.()??null);
    const initial=await selected();
    await move('warm-east',outside,east);
    await move('warm-west',east,outside);
    assert.equal(await selected(),initial,'Drag also inspected the street');
    // The screenshot is deliberately outside the timed trace.
    if(opts['check-drag-styles'])await checkStyles(false);
    await press('label',outside);
    await advance(await coords(east));
    await waitFor(()=>b.evaluate('!!document.querySelector(".rpgmap-path-total-label")'),'route distance');
    if(opts['check-drag-styles'])await checkStyles(true);
    await b.screen(path.join(output,label+'-route.png'));
    await cancelled();
    if(opts['check-drag-styles'])await checkStyles(false);
    await b.invoke(()=>{window.p8Input.samples=[];});
    await b.screen(path.join(output,label+'-street.png'));
    const packets=[];
    const stop=b.on((method,params)=>{
      if(method!=='Network.webSocketFrameSent'&&method!=='Network.webSocketFrameReceived')return;
      let body;
      try{body=JSON.parse(params.response.payloadData);}catch{return;}
      if(!body.operationId)return;
      packets.push({at:params.timestamp*1000,sent:method==='Network.webSocketFrameSent',id:body.operationId,
        type:body.type,bytes:Buffer.byteLength(params.response.payloadData)});
    });
    const {trace}=await withTrace(b,async()=>{
      await press('micro',outside);
      const [x,y]=await coords(east);
      for(let i=0;i<36;i++){
        await advance([x+(i%7)-3,y+(i%3)-1]);
        await delay(12);
      }
      await tag('sweep');
      for(let i=0;i<34;i++){
        await advance([x+9*(i%2?1:-1)*((i%6)+1),y]);
        await delay(12);
      }
      await delay(60);
      await cancelled();
      for(let i=0;i<moves;i++)await move('walk-'+i,i%2?east:outside,i%2?outside:east);
      door.push(await setPortal(b,doorId,true));
      await delay(160);
      await move('in',outside,inside);
      await move('out',inside,outside);
      await press('door',outside);
      const dest=await coords(inside);
      await advance(dest);
      await delay(100);
      if(await b.evaluate('!!document.querySelector(".token-route-blocked")'))throw Error('Open door blocked');
      await tag('closing');
      door.push(await setPortal(b,doorId,false));
      await waitFor(()=>b.evaluate('!!document.querySelector(".token-route-blocked")'),'door closed during drag',1500);
      await b.mouse('mouseReleased',...dest,{button:'left',buttons:0,clickCount:1});
      await delay(220);
      const stopped=await b.invoke(a=>{
        const t=a.tokens.get('p8-0');return [t.x,t.y];
      });
      assert.deepEqual(stopped,outside);
    });
    stop();
    for(const p of packets)p.at-=trace.clockOriginMs;
    await b.screen(path.join(output,label+'-stopped.png'));
    await b.invoke(a=>a.movementUi.cancel());
    const samples=await b.evaluate('window.p8Input.samples');
    await save(label+'-raw.json',{trace,samples,packets,door});
    const by=type=>samples.filter(s=>s.type===type);
    const commits=by('commit'),feedback=[],delivery=[],landings=[],confirmations=[],lost=[];
    let pending,drawn,coalesced=0,changed=0,unchanged=0,merged=0;
    const matches=(a,b)=>a && a.tag===b.tag && a.px===b.px && a.py===b.py;
    const draws=by('draw');
    const prepareTimes=[],rtts=[],applyTimes=[];
    for(const sample of samples){
      if(sample.type==='move'){
        if(matches(pending,sample))continue;
        if(pending)coalesced++;
        if(matches(drawn,sample)){unchanged++;pending=null;continue;}
        pending=sample;
      }else if(sample.type==='draw'){
        drawn=sample;
        if(!matches(pending,sample))continue;
        const frame=trace.frames.find(f=>f.commit>=sample.at);
        const next=draws[draws.indexOf(sample)+1];
        if(!frame)lost.push(sample.tag);
        else if(next && next.at<frame.commit && !matches(sample,next))merged++;
        else {feedback.push(frame.end-pending.input);delivery.push(frame.end-pending.heard);}
        pending=null;
        changed++;
      }else if(sample.type==='up')pending=drawn=null;
    }
    for(const m of commits){
      const up=by('up').find(u=>u.tag===m.tag);
      assert.ok(up);
      confirmations.push(m.at-up.input);
      const land=by('land').find(l=>l.tag===m.tag);
      assert.ok(land,'Missing animation completion '+m.tag);
      const sent=packets.find(p=>p.sent&&p.at>=up.input-1&&p.at<=m.at+1&&p.type==='document.batch');
      const ack=sent&&packets.find(p=>p.id===sent.id&&!p.sent&&p.type==='document.batch.ack');
      if(ack){
        prepareTimes.push(sent.at-up.input);
        rtts.push(ack.at-sent.at);
        applyTimes.push(m.at-ack.at);
      }
      const visible=presentedAfter(trace,Math.max(land.at,m.at));
      if(visible!==null)landings.push(visible-m.at);
    }
    const micro=samples.filter(s=>s.tag==='micro');
    const {frames,...capture}=trace;
    const landing=await b.invoke(async a=>{
      const sceneId=a.world.getActiveScene().id, tokenId='p8-0';
      const probe=async x=>{
        const {x:from,y}=a.tokens.get(tokenId);
        let code='accepted';
        try{
          await a.world.performOperations([{type:'token.movePath',payload:{sceneId,tokenId,tokenIds:[tokenId],
            expectedOrigins:{[tokenId]:{x:from,y}},waypoints:[{x,y}],method:'drag'}}]);
        }catch(e){code=e.code||e.message;}
        return {from,x,code,finalX:a.tokens.get(tokenId).x};
      };
      const offCenter=await probe(8.75);
      return {offCenter,...(offCenter.code==='accepted'?{back:await probe(8.5)}:{})};
    });
    assert.equal(await selected(),initial,'Door or drag also selected terrain');
    if(opts['measure-selection']){
      // The rejected off-grid probe can trigger a corrective snapshot, which
      // clears selection. Measure only after the revision has settled.
      let revision=await b.invoke(a=>a.getStateRevision());
      await waitFor(async()=>{
        await delay(350);
        const next=await b.invoke(a=>a.getStateRevision());
        const stable=next===revision;
        revision=next;
        return stable;
      },'post-probe snapshot',6000);
      const key=await b.invoke(a=>({sceneId:a.world.getActiveScene().id,worldId:a.world.get().id}));
      const {wallId,breachPolygon}=meta.houses[0];
      const [x,y]=breachPolygon[0];
      const selectionMs=await b.invoke(async(a,id)=>{
        const start=performance.now();
        if(!a.selectFeature(id,{switchTab:true}))throw Error('Wall not found');
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(a.getSelectedFeatureId()!==id)throw Error('Selection failed');
        return performance.now()-start;
      },wallId);
      const start=performance.now();
      const plan=await b.api('worlds/environment-preview',{...key,resolutionId:'env-probe',
        environment:{version:4,mode:'breach',shape:'circle',origin:{x,y},distance:6,floorId:meta.floorId}});
      assert.ok(plan.event);
      await save(label+'-metrics.json',{selectionMs,previewMs:performance.now()-start,
        frameMs:distribution(frames.slice(1).map((f,i)=>f.end-frames[i].end)),
        walkFrameMs:distribution(frames.slice(1).flatMap((f,i)=>
          frames[i].end>=samples.find(p=>p.tag==='walk-0').input &&
          f.end<=samples.find(p=>p.tag==='walk-'+(moves-1)&&p.type==='land').at?[f.end-frames[i].end]:[])),
        heap:await readStats(b)});
    }
    const summary={kind,label,map:b.map,deviceState,begin,after:await readStats(b),issues:b.issues,capture,landing,
      micro:{events:micro.filter(s=>s.type==='move').length,redraws:micro.filter(s=>s.type==='draw').length},
      changes:changed,unchanged,coalesced,merged,lost,redraws:by('draw').length,motions:commits.map(({tag,x,y,cost})=>({tag,x,y,cost})),
      feedbackMs:distribution(feedback),fromHandlerMs:distribution(delivery),confirmedMs:distribution(confirmations),
      toSendMs:distribution(prepareTimes),ackMs:distribution(rtts),afterAckMs:distribution(applyTimes),
      confirmedToScreenMs:distribution(landings),visualArrivals:by('land').length,
      doorConfirmMs:door.map(d=>d.confirmationMs)};
    await save(label+'.json',summary);
    assert.deepEqual(landing.offCenter,{from:8.5,x:8.75,code:grid?'movement_grid_misaligned':'accepted',finalX:grid?8.5:8.75});
    if(!grid)assert.deepEqual(landing.back,{from:8.75,x:8.5,code:'accepted',finalX:8.5});
    assert.equal(commits.length,moves+2);
    assert.ok(!commits.some(e=>e.tag==='closing'));
    assert.ok(changed>=moves && feedback.length>=moves);
    assert.equal(landings.length,commits.length);
    assert.equal(summary.visualArrivals,commits.length);
    assert.ok(summary.micro.events>8&&summary.micro.redraws>=1);
    assert.deepEqual(b.issues,[]);
    console.log(label,JSON.stringify({micro:summary.micro,changes:changed,coalesced,feedback:summary.feedbackMs.p95,
      confirmed:summary.confirmedMs.p95,screen:summary.confirmedToScreenMs.p95,reliable:capture.reliable}));
    return summary;
  }catch(error){
    await save(label+'-failure.json',{...await debug(),issues:b.issues,error:String(error)});
    await b.screen(path.join(output,label+'-failure.png'));
    throw error;
  }
}

let first;
for(const grid of [true,false]){
  const label=grid?'cell':'legacy';
  const mapFile=path.join(output,label+'.rpgmap');
  const data={...parts.data,id:'p8-input-'+label,gridSnap:grid?'cell':undefined};
  await writeFile(mapFile,buildMapArchive({...parts,data}),{flag:'wx'});
  const summary=await withLocalGM({resources,mapFile,headless},b=>probe(b,grid,label));
  if(first)assert.deepEqual(summary.motions,first.motions);
  first=summary;
}
