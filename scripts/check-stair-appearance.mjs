// Read official inputs only. All worlds, editor materials and browsers here
// belong to new temporary sessions, never to an installed game.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalGM, waitFor } from './p8-chrome.mjs';
import { editScene, placeActors, setPortal, waitImages } from './p8-cases.mjs';
import { alternateLibrary, dragStair } from './stair-library-fixture.mjs';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import sheet from '../素材库/楼梯外观.json' with { type: 'json' };

const str = { type: 'string' };
const { values: { baseline, resources, out } } = parseArgs({options:{baseline:str,resources:str,out:str}});
assert.ok(baseline && resources && out,
  'node scripts/check-stair-appearance.mjs --baseline V440_RESOURCES --resources CURRENT_RESOURCES --out NEW_DIR');
await mkdir(out);
const sha = value => createHash('sha256').update(value).digest('hex');
const gm = { headless:true, width:1400, height:900 };
const { portal:p, slots } = sheet;
const catalog = JSON.parse(await readFile(path.join(resources,'server/editor-materials.json'),'utf8'));
const official = path.join(baseline,'bundled-maps','FrontierTavernInn-1.1.0.rpgmap');

async function snapshot(b) {
  const data = await b.invoke(a=>{
    const s = a.world.getActiveScene();
    return {world:a.world.get().id,scene:s.id,ref:s.mapPackage,
      tokens:s.tokens,lights:s.lights,doors:s.featureStates,events:s.sceneEvents,fields:s.fields};
  });
  assert.equal(data.doors['tavern-main-door'].open,true);
  assert.equal(data.tokens.length,1);
  assert.equal(data.events.length,1);
  return sha(JSON.stringify(data));
}

async function capture(b,version,prefix,library) {
  const result = {};
  for (const [slot,face] of Object.entries(slots)) {
    const {floorId, objectId, sourceId, assetId} = face;
    await b.invoke((a,floor)=>{
      a.floors.setActiveFloor(floor,true);
      a.floors.setRoofMode('reveal-interior');
    },floorId);
    await b.view([p.x,(p.y+p.targetY)/2],5);
    await waitImages(b);
    const view = await b.invoke((a,id,x,y)=>{
      const g=document.querySelector('#map [data-interior-decor="'+id+'"]');
      const xy=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
      const r=a.map.getContainer().getBoundingClientRect();
      return {floor:a.floors.getActiveFloorId(),x:Math.round(r.x+xy.x),y:Math.round(r.y+xy.y),
        id:g.dataset.assetId,link:g.querySelector('image').href.baseVal,visible:g.getBoundingClientRect().width>0};
    },objectId,p.x,(p.y+p.targetY)/2);
    assert.equal(view.floor,floorId);
    assert.equal(view.visible,prefix!=='broken');
    if (library) {
      const img=library.find(r=>r.id===assetId).asset;
      assert.equal(view.id,assetId);
      assert.ok(view.link==='data:image/webp;base64,'+img.data);
      result[slot]=img.id;
    } else {
      assert.ok(view.link.endsWith('/files/'+sheet.assets[sourceId].archivePath));
      result[slot]=sourceId;
    }
    const {data}=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,
      clip:{x:view.x-110,y:view.y-85,width:220,height:170,scale:4}});
    await writeFile(path.join(out,version+'-'+prefix+'-'+slot+'.png'),Buffer.from(data,'base64'),{flag:'wx'});
  }
  return result;
}

async function walk(b,version) {
  await b.invoke(async(a,p)=>{
    a.setTool('pan');
    await a.tokens.reposition('p8-0',{x:p.x,y:p.y,floorId:p.floorId,elevationMeters:0});
    await a.vision.setSource('p8-0');
    a.floors.returnToActor();
  },p);
  await delay(500);
  const route=[];
  for (const endpoint of [[10.5,13.5,'L4-2',3],[12.5,13.5,'L4-2',3],[10.5,13.5,'L4-2',3],[10.5,11.5,'L4-1',0]]) {
    route.push(await dragStair(b,...endpoint));
    if(route.length===1) await b.screen(path.join(out,version+'-walk.png'));
  }
  await b.invoke(async a=>{
    await a.tokens.reposition('p8-0',{x:15,y:17,floorId:'L4-1',elevationMeters:0});
    await a.vision.setSource(null);
  });
  const shape={version:4,scope:'one',floorId:p.floorId,origin:{x:p.x,y:12.2},featureId:'stair:'+p.id};
  async function verify(removed) {
    await waitFor(()=>b.invoke((a,hidden)=>{
      const faces=[...document.querySelectorAll('#map [data-landing-for]')];
      return faces.length===2 && faces.every(g=>(g.getAttribute('display')==='none')===hidden);
    },removed),'both faces after damage');
  }
  await editScene(b,{...shape,mode:'remove'},'break');
  await verify(true);
  await b.restartHost();
  await verify(true);
  await capture(b,version,'broken',catalog);
  await editScene(b,{...shape,mode:'repair',entire:true},'repair');
  await verify(false);
  for(const action of ['repair','break']) {
    await b.invoke(async(a,action)=>{
      const payload={sceneId:a.world.getActiveScene().id,resolutionId:'env-p8-'+action};
      await a.world.performOperations([{type:'scene.area.undo',payload}]);
    },action);
    await verify(action==='repair');
  }
  return route;
}

async function run(version, fingerprint, dir, update) {
  const sampleData=path.join(dir,'saved-'+version);
  const mapFile=version==='1.1.0' ? official
    : 'resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap';
  const before=sha(await readFile(mapFile));
  const state=await withLocalGM({...gm,resources:baseline,mapFile},async b=>{
    assert.equal(b.map.fingerprint,fingerprint);
    await placeActors(b,[[15,17]],{floorId:p.floorId});
    await setPortal(b,'tavern-main-door',true);
    await editScene(b,{version:4,scope:'one',floorId:p.floorId,origin:{x:p.x,y:12.2},
      featureId:'stair:'+p.id,mode:'minor'},'worn');
    await b.restartHost();
    await cp(path.join(b.root,'data'),sampleData,{recursive:true});
    const digest=await snapshot(b);
    await capture(b,version,'before');
    assert.deepEqual(b.issues,[]);
    return digest;
  });
  const record={version,fingerprint,archiveSha256:before,state};
  await withLocalGM({...gm,resources,sampleData},async b=>{
    record.chrome=b.version;
    assert.equal(await snapshot(b),state);
    record.oak=await capture(b,version,'oak',catalog);
    const url='/api/packages/maps/'+sheet.mapId+'/'+version;
    const read=async path=>b.invoke(async(a,path)=>{
      const {svg,...data}=await (await fetch(path)).json();
      return data;
    },path);
    const current=await read(url);
    assert.equal(current.fingerprint,fingerprint);
    assert.deepEqual(current,await read(url+'?mapArt=original'));
    await b.enter({mapArt:'original'});
    assert.equal(await snapshot(b),state);
    record.original=await capture(b,version,'original');
    for (const face of Object.keys(slots)) {
      const pixels = async label => sha(await readFile(path.join(out,version+'-'+label+'-'+face+'.png')));
      assert.equal(await pixels('original'),await pixels('before'));
    }
    record.originalFramesMatch=true;
    await b.enter();
    assert.equal(await snapshot(b),state);
    record.route=await walk(b,version);
    record.removalRestartRepairUndo=true;
    assert.deepEqual(b.issues,[]);
  });
  await withLocalGM({...gm,resources:update.target,sampleData},async b=>{
    assert.equal(await snapshot(b),state);
    record.revision=await capture(b,version,'revision',update.changed);
    for (const slot of Object.keys(slots)) assert.notEqual(record.oak[slot],record.revision[slot]);
    assert.deepEqual(b.issues,[]);
  });
  assert.equal(sha(await readFile(mapFile)),before);
  console.log(version,'OK',record.route);
  return record;
}

// One custom upper image must prevent a partial upgrade of the lower face.
async function customCopy(dir) {
  const {data,svg,files,fingerprint}=inspectMapArchive(await readFile(official));
  const assets = new Map([...files].filter(([file])=>file.startsWith('assets/')));
  const custom = catalog.find(row=>row.id==='kit-stair-stone-down').asset;
  assets.set(sheet.assets[slots.alternate.sourceId].archivePath,Buffer.from(custom.data,'base64'));
  const mapFile=path.join(dir,'custom.rpgmap');
  await writeFile(mapFile,buildMapArchive({data,svg,assets,metadata:{author:'RPGmap'}}));
  await withLocalGM({...gm,resources,mapFile},async b=>{
    assert.notEqual(b.map.fingerprint,fingerprint);
    await capture(b,data.version,'custom');
    assert.deepEqual(b.issues,[]);
  });
}

const tmp=await realpath(tmpdir());
const dir=await mkdtemp(path.join(tmp,'rpgmap-stairs-'));
try {
  const update=await alternateLibrary(dir,resources,sheet,'kit-stair-rose');
  const results=[];
  for (const entry of sheet.packages) results.push(await run(entry.version,entry.fingerprint,dir,update));
  await customCopy(dir);
  await writeFile(path.join(out,'report.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
} finally {
  assert.ok(path.dirname(dir)===tmp && path.basename(dir).startsWith('rpgmap-stairs-') &&
    path.relative(dir,await realpath(dir))==='');
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
