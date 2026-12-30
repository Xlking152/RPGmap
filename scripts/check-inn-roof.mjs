// Compare unmodified published inns in an isolated Chrome GM session.
// Only the browser evidence and report leave withLocalGM's temporary roots.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {withLocalGM} from './p8-chrome.mjs';
import {setPortal,waitImages} from './p8-cases.mjs';
import {buildMapArchive,inspectMapArchive,mapFileHash,rewriteMapArchiveResources} from '../src/packages/map-archive.js';
import sheet from '../素材库/楼梯外观.json' with {type:'json'};

const str={type:'string'};
const {values:{baseline,resources,out}}=parseArgs({options:{baseline:str,resources:str,out:str}});
assert.ok(baseline && resources && out,
  'node scripts/check-inn-roof.mjs --baseline V440_RESOURCES --resources CURRENT_RESOURCES --out NEW_DIR');
await mkdir(out,{recursive:true});
assert.deepEqual(await readdir(out),[],'Use a new empty directory for roof evidence');
const gm={width:1512,height:1000,headless:true};
const camera={center:[18,12.75],zoom:5,width:960,height:608};
const doors=['nc','ne','nw','se'].map(key=>'tavern-2f-room-'+key+'-door');
const exterior=['tavern-back-door','tavern-main-door'];
const opened=[doors[0],exterior[1]];
const zone='tavern-main-roof';
const official=join(baseline,'bundled-maps','FrontierTavernInn-1.1.0.rpgmap');
const fileFor=version=>version==='1.1.0'?official:'resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap';
const save=(name,data)=>writeFile(join(out,name),data,{flag:'wx'});
const digest=value=>mapFileHash(Buffer.from(JSON.stringify(value)));

async function state(b) {
  const snapshot=await b.invoke(a=>{
    const s=a.world.getActiveScene();
    return {world:a.world.get().id,scene:s.id,ref:s.mapPackage,lights:s.lights,doors:s.featureStates,
      events:s.sceneEvents,tokens:s.tokens,fields:s.fields};
  });
  assert.equal(snapshot.lights.length,11);
  for (const id of opened) assert.equal(snapshot.doors[id].open,true,id);
  return snapshot;
}

async function served(b,original=false) {
  return b.invoke(async (a,original)=>{
    const {id,version}=a.mapPackage;
    const r=await fetch('/api/packages/maps/'+id+'/'+version+(original?'?mapArt=original':''),{cache:'no-store'});
    if(!r.ok) throw Error('Map response '+r.status);
    return r.json();
  },original);
}

// Exercise the visible floor and roof buttons. Account for both GM centre
// controls and any duplicate door marks from the portal layer.
async function frame(b,prefix,view,{chimney,covered,open=opened}) {
  const upper=view!=='exterior', roof=view!=='inside';
  const floor=upper?'L4-2':'L4-1';
  if (await b.invoke(a=>a.floors.getActiveFloorId())!==floor)
    await b.hit('.rpgmap-floor-controls button[data-floor-id="'+floor+'"]');
  await b.button(roof?'强制屋顶':'透视室内');
  await b.mouse('mouseMoved',25,42);
  await b.view(camera.center,camera.zoom);
  await waitImages(b);
  const row=await b.invoke((a,{center:[x,y],width,height})=>{
    const host=a.map.getContainer(), bounds=host.getBoundingClientRect();
    const center=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    const clip={x:Math.round(bounds.x+center.x-width/2),y:Math.round(bounds.y+center.y-height/2),width,height,scale:1};
    const visible=el=>el.getBoundingClientRect().width>0 &&
      el.checkVisibility({opacityProperty:true,visibilityProperty:true});
    const controls=[...host.querySelectorAll('[data-feature-control-id],[data-door-id]')].filter(visible)
      .map(e=>({id:e.dataset.featureControlId || e.dataset.doorId,state:e.dataset.controlState || e.dataset.openingState}));
    const roof=host.querySelector('#layer-floor-L4-roof');
    const chimney=roof.querySelectorAll('[data-interior-decor="tavern-roof-chimney"]');
    const box=roof.querySelector('image').getBoundingClientRect();
    return {floor:a.floors.getActiveFloorId(),mode:a.floors.getRoofMode(),zoom:a.map.getZoom(),controls,clip,
      roof:visible(roof),chimneys:chimney.length,visibleChimneys:[...chimney].filter(visible).length,
      fits:box.width>0 && box.x>=clip.x && box.y>=clip.y &&
        box.right<=clip.x+width && box.bottom<=clip.y+height};
  },camera);
  const name=prefix+'-'+view+'.png';
  const {data}=await b.send('Page.captureScreenshot',{format:'png',clip:row.clip,captureBeyondViewport:false});
  const png=Buffer.from(data,'base64');
  await save(name,png);
  assert.equal(row.floor,floor,name);
  assert.equal(row.mode,roof?'show-roof':'reveal-interior',name);
  assert.equal(row.zoom,camera.zoom);
  assert.equal(row.roof,roof,name);
  if (roof) assert.ok(row.fits,'Full roof outside frame '+name);
  assert.equal(row.chimneys,+chimney,name);
  assert.equal(row.visibleChimneys,+(chimney && roof),name);
  const expected=upper ? (roof && covered ? [] : doors) : exterior;
  assert.deepEqual(row.controls.map(d=>d.id).sort(),expected,name);
  for (const c of row.controls) assert.equal(c.state,open.includes(c.id)?'open':'closed',name+' '+c.id);
  return {name,sha256:mapFileHash(png),...row};
}

async function frames(b,version,label) {
  const result={},options={chimney:label!=='current',covered:label!=='before'};
  for (const view of ['roof','inside','exterior']) result[view]=await frame(b,version+'-'+label,view,options);
  assert.deepEqual(b.issues,[]);
  return result;
}

// Distinct Chrome processes can quantise the same shadow a few levels apart.
// Compare the original pixels without resizing, blurring or realigning them.
async function difference(b,left,right) {
  const frames=await Promise.all([left,right].map(f=>readFile(join(out,f.name),'base64')));
  return b.invoke(async (_,frames,{width,height})=>{
    const ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    const [a,b]=await Promise.all(frames.map(async raw=>{
      const image=await createImageBitmap(new Blob([Uint8Array.fromBase64(raw)],{type:'image/png'}));
      if (image.width!==width || image.height!==height) throw Error('Wrong roof image size');
      ctx.drawImage(image,0,0);
      image.close();
      return ctx.getImageData(0,0,width,height).data;
    }));
    let max=0,total=0,changed=0,strong=0,x0=width,y0=height,x1=0,y1=0;
    for(let i=0;i<a.length;i+=4) {
      let delta=0;
      for (let c=i;c<i+3;c++) {
        const d=Math.abs(a[c]-b[c]);
        total+=d;
        delta=Math.max(delta,d);
      }
      if(!delta) continue;
      changed++;
      max=Math.max(max,delta);
      if(delta<=8) continue;
      strong++;
      const x=i/4%width,y=Math.floor(i/4/width);
      x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
    }
    return {changed,max,mean:total/(3*width*height),strong,strongBox:strong?[x0,y0,x1,y1]:null};
  },frames,camera);
}

async function run({version,fingerprint}) {
  const mapFile=fileFor(version),archiveSha256=mapFileHash(await readFile(mapFile));
  const record=await withLocalGM({...gm,resources:baseline,mapFile},async old=>{
    assert.equal(old.map.fingerprint,fingerprint);
    for(const id of opened) await setPortal(old,id,true);
    await old.restartHost();
    const saved=await state(old);
    const {svg,...data}=await served(old);
    assert.equal(data.fingerprint,fingerprint);
    assert.equal(data.lights.length,11);
    assert.deepEqual(data.features.filter(f=>f.category==='door').map(f=>f.id).sort(),[...doors,...exterior]);
    const before=await frames(old,version,'before');
    const expected={...data,features:data.features.map(f=>doors.includes(f.id)?{...f,interiorZoneId:zone}:f)};
    return withLocalGM({...gm,resources,sampleData:join(old.root,'data')},async b=>{
      assert.deepEqual(await state(b),saved);
      const {svg:currentSvg,...currentData}=await served(b);
      const {svg:originalSvg,...originalData}=await served(b,true);
      assert.ok(isDeepStrictEqual(currentData,expected),'Only the four covered doors may gain an interior zone');
      assert.deepEqual(originalData,currentData);
      assert.ok(originalSvg===svg,'Original drawing must be intact');
      assert.ok(!currentSvg.includes('tavern-roof-chimney'));
      const current=await frames(b,version,'current');
      await b.enter({mapArt:'original'});
      const original=await frames(b,version,'original');
      for(const group of [before,current,original])
        for(const row of Object.values(group)) assert.deepEqual(row.clip,before.roof.clip);
      const differences={
        chimney:await difference(b,current.roof,original.roof),
        markers:await difference(b,before.roof,original.roof),
      };
      assert.ok(differences.chimney.strong && differences.markers.strong);
      for (const view of ['inside','exterior']) {
        const diff=differences[view]=await difference(b,before[view],original[view]);
        assert.ok(!diff.strong && diff.mean<=0.1,'Original image mismatch '+view+' '+JSON.stringify(diff));
      }
      assert.ok((await served(b)).svg===currentSvg,'Original view changed the default drawing');
      assert.deepEqual(await state(b),saved);
      return {chrome:b.version,version,fingerprint,archiveSha256,stateSha256:digest(saved),
        doors:[...doors,...exterior],lights:saved.lights.length,opened,zone,differences,before,current,original};
    });
  });
  assert.equal(mapFileHash(await readFile(mapFile)),archiveSha256);
  console.log(version,'OK',record.before.roof.controls.length,'->',record.current.roof.controls.length,
    'roof marks,',record.current.inside.controls.length,'inside,',record.current.exterior.controls.length,'outside');
  return record;
}

// A different ID with the same picture and an author-painted chimney with
// the same ID/version must both retain their original pictures and door data.
async function controls() {
  const raw=await readFile(official);
  const {manifest,data,files,svg,fingerprint}=inspectMapArchive(raw);
  const assets=new Map([...files].filter(([file])=>file.startsWith('assets/')));
  const custom=svg.replace(/(data-interior-decor="tavern-roof-chimney"[^>]*><rect [^>]*fill=")#[0-9a-f]{6}/,'$1#16766f');
  assert.ok(custom!==svg);
  const results=[];
  await withLocalGM({...gm,resources},async host=>{
    for (const [label,id,draw] of [['other','unlisted-inn',svg],['custom',data.id,custom]]) {
      const mapFile=join(host.root,label+'.rpgmap');
      const bytes=buildMapArchive({data:{...data,id},svg:draw,assets,metadata:manifest});
      await writeFile(mapFile,bytes,{flag:'wx'});
      await withLocalGM({...gm,resources,mapFile},async b=>{
        assert.notEqual(b.map.fingerprint,fingerprint);
        const source=inspectMapArchive(bytes);
        assert.equal(b.map.fingerprint,source.fingerprint);
        const current=await served(b),original=await served(b,true);
        assert.ok(isDeepStrictEqual(current,original),'Unregistered artwork changed');
        assert.ok(current.svg===rewriteMapArchiveResources(source,b.map).svg,'Source SVG changed');
        assert.ok(current.features.filter(f=>doors.includes(f.id)).every(f=>!f.interiorZoneId));
        if (label==='custom') assert.ok(current.svg.includes('fill="#16766f"'));
        const roof=await frame(b,label,'roof',{chimney:true,covered:false,open:[]});
        assert.deepEqual(b.issues,[]);
        results.push({label,id,fingerprint:b.map.fingerprint,roof});
      });
    }
  });
  assert.equal(mapFileHash(await readFile(official)),mapFileHash(raw));
  return results;
}

const versions=[];
for (const item of sheet.packages) versions.push(await run(item));
const excluded=await controls();
await save('report.json',JSON.stringify({camera,versions,excluded},null,2)+'\n');
console.log('OK',versions.length,'official and',excluded.length,'unlisted or edited maps');
