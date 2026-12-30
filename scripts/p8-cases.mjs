import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import { cpus } from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';

export async function inputMap(resources,fixtures,kind,historical) {
  if(kind==='historic'){
    assert.ok(historical,'--historical requires the original Lanzhou-1.2.0.rpgmap');
    return {mapFile:historical,meta:{kind,fingerprint:'82096099e2cdff3c1104b65cb3ccbc980eeacf1bef71431778d4f084deb18e43'}};
  }
  const builtIn={lanzhou:'Lanzhou-1.3.0.rpgmap',inn:existsSync(path.join(resources,'bundled-maps','FrontierTavernInn-1.2.0.rpgmap'))?'FrontierTavernInn-1.2.0.rpgmap':'FrontierTavernInn-1.1.0.rpgmap'}[kind];
  if(builtIn)return {mapFile:path.join(resources,'bundled-maps',builtIn),meta:{kind}};
  if(!['small','city10','city20','city50','city100','mixed','towers'].includes(kind))throw Error('Unknown fixture');
  const base=path.join(fixtures,kind);
  const meta=JSON.parse(await readFile(path.join(base,'meta.json'),'utf8'));
  assert.equal(meta.kind,kind);
  return {meta,mapFile:path.join(base,'map.rpgmap')};
}

export async function device(b){
  return {chrome:b.version,cpu:cpus()[0].model,logicalCores:cpus().length,headless:b.headless,...await b.invoke(async()=>{
    // VSync cadence can change between windows even on one computer.
    // Keep its idle callback sample separate from actual presentations.
    const idle=await new Promise(resolve=>{
      const t=[];
      let frame;
      const timeout=setTimeout(()=>{cancelAnimationFrame(frame);resolve(null);},2500);
      const tick=now=>{
        t.push(now);
        if(t.length<33){frame=requestAnimationFrame(tick);return;}
        clearTimeout(timeout);
        const intervals=t.slice(1).map((v,i)=>v-t[i]).sort((a,b)=>a-b);
        resolve({medianMs:(intervals[15]+intervals[16])/2,meanHz:32000/(now-t[0]),intervals});
      };
      frame=requestAnimationFrame(tick);
    });
    const canvas=document.createElement('canvas'),gl=canvas.getContext('webgl');
    const debug=gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer=debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,screen:[screen.width,screen.height],windowOrigin:[screenX,screenY],renderer,idle,
      reduceMotion:matchMedia('(prefers-reduced-motion: reduce)').matches};
  })};
}

export async function readStats(b) {
  const {usedSize,embedderHeapUsedSize,backingStorageSize}=await b.send('Runtime.getHeapUsage');
  const {nodes,documents,jsEventListeners}=await b.send('Memory.getDOMCounters');
  return {usedSize,embedderHeapUsedSize,backingStorageSize,nodes,documents,jsEventListeners,...await b.invoke(a=>{
    const view=a.map.getCenter(),s=a.world.getActiveScene();
    const {rooms,fields,...scene}=a.getSceneRenderDiagnostics();
    const {activeUrls,warmUrls,...details}=rooms||{};
    return {center:[view.lng,a.mapPackage.height-view.lat],zoom:a.map.getZoom(),size:a.map.getSize(),
      floor:a.floors.getActiveFloorId(),roof:a.floors.getRoofMode(),observer:a.vision.getSource()??null,
      lighting:s.settings.ambientMode||s.settings.lighting||'normal',lights:s.lights?.length||0,tokens:s.tokens.length,
      changes:s.sceneEvents?.length||0,areas:s.fields?.length||0,details,fields,scene,
      liveNodes:document.getElementsByTagName('*').length,svgImages:document.querySelectorAll('#map svg image[href]').length};
  })};
}

export async function placeActors(b,points,{id='p8',floorId}={}) {
  const actor=pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id});
  actor.type='npc';
  const n=await b.invoke(async (a,actor,points,floorId)=>{
    const sceneId=a.world.getActiveScene().id;
    const units=points.map(([x,y],i)=>({type:'token.upsert',payload:{sceneId,token:{
      id:actor.id+'-'+i,actorId:actor.id,actorLink:false,x,y,placement:'map',
      floorId:floorId||a.floors.getActiveFloorId(),diameterMeters:1,elevationMeters:0,
      vision:{enabled:true,rangeOverrideMeters:null,overrideUserIds:[]}}}}));
    await a.world.performOperations([{type:'actor.upsert',payload:{actor}}]);
    while(units.length)await a.world.performOperations(units.splice(0,32));
    return a.tokens.list().length;
  },actor,points,floorId);
  assert.equal(n,points.length);
}

export async function editScene(b,environment,id) {
  const key=await b.invoke(a=>({sceneId:a.world.getActiveScene().id,worldId:a.world.get().id}));
  const resolutionId='env-p8-'+id;
  const t=performance.now();
  const plan=await b.api('worlds/environment-preview',{...key,environment,resolutionId});
  const previewMs=performance.now()-t;
  assert.deepEqual(plan.conflicts,[]);
  assert.ok(plan.event);
  const result=await b.invoke(async (a,payload)=>{
    const start=performance.now();
    await a.world.performOperations([{type:payload.environment.mode==='field'?'scene.field':'scene.area.resolve',payload}]);
    return {start,confirmed:performance.now()};
  },{sceneId:key.sceneId,environment,resolutionId,guard:plan.guard});
  return {...result,previewMs,confirmationMs:result.confirmed-result.start};
}

export function breach(meta,index) {
  const h=meta.houses[index],[x,y]=h.breachPolygon[0];
  return {version:4,mode:'breach',shape:'polygon',origin:{x,y},points:h.breachPolygon,scope:'one',featureId:h.wallId,floorId:meta.floorId};
}

export async function setPortal(b,featureId,open) {
  return b.invoke(async(a,featureId,open)=>{
    const sceneId=a.world.getActiveScene().id,start=performance.now();
    await a.world.performOperations([{type:'scene.featureState.patch',payload:{sceneId,featureId,patch:{open}}}]);
    const confirmed=performance.now(),state=a.world.getActiveScene().featureStates?.[featureId];
    if(!!state?.open!==open)throw Error('Door state mismatch');
    return {start,confirmed,confirmationMs:confirmed-start};
  },featureId,open);
}

export async function waitImages(b){
  await b.invoke(async()=>{await Promise.all([...document.querySelectorAll('#map svg image[href]')]
    .filter(el=>el.href.baseVal.length).map(el=>el.decode()));});
  await delay(220);
}
