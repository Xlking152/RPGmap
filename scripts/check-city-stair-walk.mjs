// Invoked inside withLocalGM's copy of the edited, 100-event P8 campaign.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {waitFor} from './p8-chrome.mjs';
import {editScene,waitImages} from './p8-cases.mjs';
import {dragStair} from './stair-library-fixture.mjs';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};

const [custom,linked]=[14,24].map(lot=>city.instances.find(i=>i.lot===lot));
const {texture:low,alternate:high}=city.slots;
const center=({start,end})=>start.map((n,i)=>(n+end[i])/2);
const pairCenter=center({start:center(custom),end:center(linked)});
// Leave room below the two houses for the GM action bar.
const pairView=[pairCenter[0],pairCenter[1]+5];

async function capture(b,out,house,stage) {
  const [x,y]=await b.invoke((a,[x,y])=>{
    const p=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    const r=a.map.getContainer().getBoundingClientRect();
    return [Math.round(r.x+p.x),Math.round(r.y+p.y)];
  },house?center(house):pairCenter);
  const h=house?150:270;
  const clip={x:x-138,y:y-h,width:276,height:h*2,scale:2};
  const {data}=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip});
  await writeFile(join(out,'walk-'+(house?.lot??'pair')+'-'+stage+'.png'),Buffer.from(data,'base64'),{flag:'wx'});
}

// Check each face on its own floor. The lower flight is a destructible
// feature, while the upper landing has a separate display switch.
async function faces(b,out,stage,broken) {
  const result={};
  for (const [slot,{floorId,assetId}] of Object.entries(city.slots)) {
    await b.invoke((a,f)=>{
      a.floors.setActiveFloor(f,true);
      a.floors.setRoofMode('reveal-interior');
    },floorId);
    // Both rooms have to mount after a floor switch. An unloaded room
    // must never count as evidence that a stair has been destroyed.
    await b.view(pairView,4);
    const [local,flight]=await waitFor(()=>b.invoke((a,ids,attr,f)=>{
      if (a.floors.getActiveFloorId()!==f) return;
      const faces=ids.map(id=>{
        const group=document.querySelector('#map ['+attr+'="'+id+'"]');
        const face=group?.querySelector('image,use');
        if (!face?.href.baseVal) return;
        const r=face.getBoundingClientRect();
        const removed=group.classList.contains('scene-destroyed') || group.getAttribute('display')==='none';
        if (!removed && (!r.width || !r.height)) return;
        return {show:r.width>0 && r.height>0,removed,asset:face.dataset.assetId,
          source:face.href.baseVal.split('/').at(-1)};
      });
      if (faces.every(Boolean)) return faces;
    },[custom.objectId,linked.objectId],slot==='texture'?'data-feature-id':'data-landing-for',floorId),
    stage+' mounted '+slot,10000);
    await waitImages(b);
    assert.deepEqual([local.show,local.removed],[true,false],stage+' custom '+slot);
    assert.match(local.source,/^img-[0-9a-f]{64}\.webp$/);
    assert.notEqual(local.source,'img-'+city.assets[assetId].sha256+'.webp');
    assert.deepEqual([flight.show,flight.removed],[!broken,broken],stage+' linked '+slot);
    assert.equal(flight.asset,assetId);
    result[slot]=[local.source,flight.source];
    if (out) await capture(b,out,null,stage+'-'+slot);
  }
  return result;
}

async function moveTo(b,position,observe) {
  await b.invoke(async(a,p,observe)=>{
    a.setTool('pan');
    await a.tokens.reposition('p8-0',p);
    await a.vision.setSource(observe?'p8-0':null);
    a.floors.returnToActor();
  },position,observe);
}

async function cross(b,house,destination) {
  const [x,y]=house.start;
  await moveTo(b,{x,y,floorId:low.floorId,elevationMeters:low.elevationMeters},true);
  await b.view(center(house),5);
  await waitImages(b);
  return dragStair(b,...house.end,destination.floorId,destination.elevationMeters);
}

async function walk(b,out,house,label='') {
  const up=await cross(b,house,high);
  await capture(b,out,house,label+'up');
  const down=await dragStair(b,...house.start,low.floorId,low.elevationMeters);
  await capture(b,out,house,label+'down');
  return {lot:house.lot,up,down};
}

export async function walkCityStairs(b,{out}) {
  await mkdir(out,{recursive:true});
  const state=()=>b.invoke(a=>{
    const {x,y,floorId,elevationMeters}=a.tokens.get('p8-0');
    const s=a.world.getActiveScene();
    return {position:{x,y,floorId,elevationMeters},scene:s.id,events:s.sceneEvents,map:s.mapPackage};
  });
  const before=await state();
  assert.equal(before.map.id,city.mapId);
  assert.equal(before.events.length,100);
  const art=await faces(b,null,'intact',false);
  const routes=[await walk(b,out,custom),await walk(b,out,linked)];
  await moveTo(b,before.position,false);

  const [x,y]=center(linked);
  const target={version:4,scope:'one',floorId:low.floorId,origin:{x,y},featureId:linked.objectId};
  const stages=[];
  const check=async(stage,hidden,save=false)=>{
    assert.deepEqual(await faces(b,save?out:null,stage,hidden),art);
    stages.push({stage,customVisible:true,linkedVisible:!hidden});
  };
  await editScene(b,{...target,mode:'remove'},'city-24-remove');
  await check('broken',true,true);
  await b.restartHost();
  await check('reopened',true);
  const brokenCrossing=await cross(b,linked,low);
  await capture(b,out,linked,'broken-across');
  await moveTo(b,before.position,false);
  await editScene(b,{...target,mode:'repair',entire:true},'city-24-repair');
  await check('repaired',false,true);
  for (const action of ['repair','remove']) {
    await b.invoke(async(a,id)=>{
      const payload={sceneId:a.world.getActiveScene().id,resolutionId:'env-p8-city-24-'+id};
      await a.world.performOperations([{type:'scene.area.undo',payload}]);
    },action);
    await check('undo-'+action,action==='repair');
  }
  routes.push(await walk(b,out,linked,'restored-'));
  await moveTo(b,before.position,false);
  await waitFor(()=>b.invoke((a,n)=>a.world.getActiveScene().sceneEvents.length===n,before.events.length),
    'campaign restored',5000);
  assert.deepEqual(await state(),before);
  assert.deepEqual(b.issues,[]);
  return {events:before.events.length,routes,brokenCrossing,stages};
}
