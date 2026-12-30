// Real GM controls, private Chrome profiles and synthetic worlds only. Load
// the saved v4.4.0 world from a copy, never a player's installation.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,relative} from 'node:path';
import {parseArgs} from 'node:util';
import {withLocalGM,waitFor} from './p8-chrome.mjs';
import {waitImages} from './p8-cases.mjs';
import {state,panel,toggle} from './inn-lamp-controls.mjs';
import {pf1eRuleset} from '../src/rulesets/pf1e/index.js';
import {editorMaterials} from '../deployment/local-server/map-materials.mjs';
import {inspectMapArchive,mapFileHash} from '../src/packages/map-archive.js';
import inn from '../素材库/楼梯外观.json' with {type:'json'};
import lamps from '../素材库/酒馆灯具.json' with {type:'json'};

const str={type:'string'};
const {values:{baseline,resources,out,seeds}}=parseArgs({options:{baseline:str,resources:str,out:str,seeds:str}});
assert.ok(baseline && resources && out,
  'node scripts/check-inn-lamps.mjs --baseline V440_RESOURCES --resources CURRENT_RESOURCES --out NEW_DIR [--seeds P8_SEED_DIR]');
assert.equal(lamps.mapId,inn.mapId);
await mkdir(out,{recursive:true});
assert.deepEqual(await readdir(out),[],'Choose an empty directory');
const gm={width:1720,height:1040,headless:true};
const save=(file,bytes)=>writeFile(join(out,file),bytes,{flag:'wx'});
const digest=value=>mapFileHash(Buffer.from(JSON.stringify(value)));
const imageIds={};
// Only the original view is pinned to the archive. A later library release
// can replace either frame without touching these two old campaign fixtures.
async function materialDigest(id,pixels) {
  const image=await editorMaterials(id);
  assert.deepEqual([image.width,image.height],pixels);
  const sha256=mapFileHash(Buffer.from(image.data,'base64'));
  assert.equal('img-'+sha256,image.id);
  return sha256;
}
for (const [key,pair] of Object.entries(lamps.pairs)) {
  const lit=await materialDigest(key,pair.pixels);
  const extinguished=await materialDigest(pair.offId,pair.pixels);
  assert.notEqual(lit,extinguished);
  imageIds[key]={original:pair.sha256??null,lit,extinguished};
}

// Centres and observer positions are test viewpoints, in metres. All
// bindings, actual light positions and the footprint come from the sheet.
const items=[
  ['hearth',[19.6,8.4],[19.6,12.2]],
  ['201',[9.22,7.8],[11.6,11.3]],
  ['202',[17.22,7.8],[15.7,11.3]],
  ['203',[25.27,7.8],[22.75,11.3]],
  ['204',[26.12,17.05],[22.64,15.35]],
  ['t1',null,[13.8,17.45],'tavern-1f-t1-light'],
  ['t2',null,[14.7,11.2],'tavern-1f-t2-light'],
  ['t5',null,[20.3,17.7],'tavern-1f-t5-light'],
  ['bar',null,[20.3,10.8],'tavern-1f-bar-light'],
  ['west',null,[20.6,13.25],'tavern-2f-hall-light-w'],
  ['east',null,[18.1,13.25],'tavern-2f-hall-light-e'],
].map(([name,center,eye,id])=>{
  const lightId=id||(name==='hearth'?'tavern-1f-hearth-light':'tavern-2f-r'+name+'-candle');
  const row=lamps.lights.find(r=>r.lightId===lightId);
  assert.ok(row,lightId);
  const glow=lamps.pairs[row.assetId].source==='candle-glow';
  assert.equal(glow,!!id);
  const [x,y,w,h]=row.rectMeters;
  return {...row,name,center:center??[x+w/2,y+h/2-(name==='t2'?0.65:0)],eye,glow};
});
assert.equal(lamps.lights.length,11);
assert.equal(new Set(items.map(r=>r.objectId)).size,11);
const initiallyOff=new Set(['hearth','201','203','t2','west']);
const mode=(s,row)=>s.lights.find(l=>l.id===row.lightId).state;
const states=s=>Object.fromEntries(items.map(row=>[row.name,mode(s,row)]));

async function point(b,{floorId,center}) {
  if(await b.invoke(a=>a.floors.getActiveFloorId())!==floorId)
    await b.hit('.rpgmap-floor-controls button[data-floor-id="'+floorId+'"]');
  await b.view(center,5);
  await waitImages(b);
}

// Decode both href types. The six old glow markers had no image at all.
// Resolve shared definitions per asset and frame, even across floors.
async function inspect(b,floor,scene,linked,eye=false,detached=null) {
  const local=items.filter(r=>r.floorId===floor);
  const view=await b.invoke(async(a,rows)=>{
    const map=a.map.getContainer();
    const visible=n=>!!n && n.getBoundingClientRect().width>0 &&
      n.checkVisibility({opacityProperty:true,visibilityProperty:true});
    const lamps=[];
    for (const row of rows) {
      const g=map.querySelector('[data-interior-decor="'+row.objectId+'"]');
      if(!g)throw Error('Missing decor '+row.objectId);
      const slot=g.querySelector('[data-lamp-for]'), images=[];
      for(const group of slot?slot.children:row.glow?[]:[g]) {
        const [at,extra]=group.querySelectorAll('image,use');
        if(!at||extra)throw Error('Expected one image for '+row.objectId);
        const image=at.localName==='use'?document.getElementById(at.getAttribute('href').slice(1)):at;
        const href=image.href.baseVal;
        const response=await fetch(href);
        if(!response.ok)throw Error('Lamp image unavailable');
        const bytes=await response.arrayBuffer(),bitmap=await createImageBitmap(new Blob([bytes]));
        const sha256=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)).toHex();
        const rect=['x','y','width','height'].map(k=>Number(at.getAttribute(k)??image.getAttribute(k)));
        images.push({visible:visible(at),sha256,pixels:[bitmap.width,bitmap.height],rect,filter:at.getAttribute('filter'),
          reference:at.localName==='use'?image.id:null});
        bitmap.close();
      }
      const glow=g.querySelector('circle[fill*="std-candle-glow"]');
      lamps.push({images,key:slot?.dataset.lampFor,at:slot?.dataset.lampAt,
        count:g.querySelectorAll('image,use').length,marks:g.querySelectorAll('circle').length,
        glow:visible(glow),point:glow?[glow.cx.baseVal.value,glow.cy.baseVal.value].map(x=>+x.toFixed(3)):null,
        halo:visible(g.querySelector('circle[fill*="hearth-glow"]'))});
    }
    return {lamps,floor:a.floors.getActiveFloorId(),eye:a.vision.getSource()||null,
      spill:[...map.querySelectorAll('[data-scene-light-spill]')].map(e=>e.dataset.sceneLightSpill).sort(),
      campfire:map.querySelectorAll('[data-decor-id="decor-hearth-fire"]').length};
  },local);
  assert.equal(view.floor,floor);
  assert.equal(view.eye,eye?'lamp-probe':null);
  if(eye)assert.deepEqual(view.spill,scene.lights.filter(l=>l.floorId===floor && l.state==='lit').map(l=>l.id).sort());
  if(floor==='L4-1')assert.equal(view.campfire,linked?0:1);
  for(const [i,{images,key,at,halo,count,marks,glow,point}] of view.lamps.entries()) {
    const row=local[i],on=!linked || mode(scene,row)==='lit' && row.lightId!==detached;
    assert.equal(key,linked?row.lightId:undefined);
    if (linked)assert.equal(at,[floor,...row.pointMeters].join(','));
    assert.equal(count,images.length,row.objectId);
    assert.deepEqual(images.map(x=>x.visible),linked?[on,!on]:row.glow?[]:[true],row.lightId);
    assert.equal(halo,on && row.name==='hearth','hearth glow');
    if(row.glow) {
      assert.equal(marks,linked?1:2,row.objectId);
      assert.equal(glow,on,row.objectId+' original halo');
      assert.deepEqual(point,row.pointMeters);
    }
    for(const [j,image] of images.entries()){
      const frame=linked ? (j?'extinguished':'lit') : 'original';
      assert.equal(image.sha256,imageIds[row.assetId][frame],row.lightId+' '+frame);
      assert.deepEqual(image.pixels,lamps.pairs[row.assetId].pixels);
      assert.deepEqual(image.rect,row.rectMeters);
      if(row.glow) {
        assert.ok(image.reference,row.objectId+' shared artwork');
        assert.equal(image.filter,'url(#inn-'+row.assetId+'-contact)');
      }
    }
  }
  if(linked)for(const asset of new Set(local.map(r=>r.assetId))){
    const matching=view.lamps.filter((_,i)=>local[i].assetId===asset);
    if(matching.length<2)continue;
    const refs=matching.map(l=>l.images[1].reference);
    assert.ok(refs[0] && new Set(refs).size===1);
  }
  return view.spill;
}

// Full-resolution Chrome readback of the lamp and, separately, the floor
// around it. Dynamic light must reach pixels outside the fixture itself.
async function shot(b,row,prefix,label) {
  // The P8 goblin stands just south of t2. Its permanent nameplate covers
  // the flame. Hide only the name via the GM token setting while shooting
  // this table and verify restoration before the next operation.
  const hide=row.name==='t2'&&await b.invoke(a=>a.tokens.get('p8-0')?.showName===true);
  if(!hide)return capture(b,row,prefix,label);
  const before=await state(b);
  const show=async value=>{
    await b.invoke(async(a,showName)=>{await a.tokens.update('p8-0',{showName})},value);
    await waitImages(b);
  };
  try {
    await show(false);
    return await capture(b,row,prefix,label);
  } finally {
    await show(true);
    assert.deepEqual(await state(b),before);
  }
}

async function capture(b,row,prefix,label) {
  const clip=await b.invoke((a,[x,y])=>{
    const at=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    const r=a.map.getContainer().getBoundingClientRect();
    return {x:Math.round(at.x+r.x-76),y:Math.round(at.y+r.y-52),width:152,height:104,scale:4};
  },row.center);
  const {data}=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip});
  const file=prefix+'-'+row.name+'-'+label+'.png';
  await save(file,Buffer.from(data,'base64'));
  return {file,data,clip};
}

async function difference(b,row,lit,off,eye) {
  assert.deepEqual(lit.clip,off.clip);
  const stats=await b.invoke(async (app,{rectMeters:[x,y,w,h],center:[cx,cy],glow,objectId,pointMeters:[lx,ly]},raw,eye)=>{
    const width=608,height=416,scale=128;
    const context=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    const [a,b]=await Promise.all(raw.map(async image=>{
      const bitmap=await createImageBitmap(new Blob([Uint8Array.fromBase64(image)],{type:'image/png'}));
      if(bitmap.width!==width || bitmap.height!==height)throw Error('Invalid close-up');
      context.drawImage(bitmap,0,0); bitmap.close();
      return context.getImageData(0,0,width,height).data;
    }));
    // Outside the original painted halo, a difference in the dark view
    // cannot come from the switched artwork itself.
    const radius=glow&&eye ? Number(app.map.getContainer()
      .querySelector('[data-interior-decor="'+objectId+'"] circle[fill*="std-candle-glow"]').getAttribute('r')):0;
    let changed=0,brighter=0,outside=0,rise=0,count=0,far=0,farRise=0,farCount=0;
    for(let i=0;i<a.length;i+=4) {
      const px=(i/4%width-width/2)/scale+cx,py=(Math.floor(i/4/width)-height/2)/scale+cy;
      const d=Math.max(x-px,px-x-w,y-py,py-y-h);
      const r=a[i]-b[i],g=a[i+1]-b[i+1],blue=a[i+2]-b[i+2],luma=(r*3+g*6+blue)/10;
      if(d<=0) {
        if(Math.max(Math.abs(r),Math.abs(g),Math.abs(blue))>10) changed++;
        if(luma>10)brighter++;
      } else if(d>0.16 && d<0.75) {
        count++;rise+=luma;
        if(luma>8)outside++;
      }
      if(radius && d>0.16 && (px-lx)**2+(py-ly)**2>(radius+0.1)**2) {
        farCount++;farRise+=luma;
        if(luma>8)far++;
      }
    }
    const beyondGlow=radius?{radius,brighter:far,pixels:farCount,meanRise:+(farRise/farCount).toFixed(3)}:undefined;
    return {changed,brighter,outside,meanRise:+(rise/count).toFixed(3),beyondGlow};
  },row,[lit.data,off.data],eye);
  assert.ok(stats.changed>100 && stats.brighter>100,lit.file+' '+JSON.stringify(stats));
  if (eye || row.name==='hearth') assert.ok(stats.outside>500 && stats.meanRise>1,lit.file+' '+JSON.stringify(stats));
  if (eye && row.glow) assert.ok(stats.beyondGlow?.brighter>500 && stats.beyondGlow.meanRise>1,lit.file+' '+JSON.stringify(stats));
  return {lit:lit.file,off:off.file,...stats};
}

async function exercise(b,row,version,eye=false) {
  await point(b,row);
  const before=await state(b),shots={};
  const id=mode(before,row)==='lit'?'lit':'off',next=id==='lit'?'off':'lit';
  const prefix=eye?'dark-':'';
  await inspect(b,row.floorId,before,true,eye);
  shots[id]=await shot(b,row,version,prefix+id);
  const transitions=eye?[]:null;
  const after=await toggle(b,row,!eye && row.name==='201'?join(out,version+'-control.png'):null,transitions);
  await inspect(b,row.floorId,after,true,eye);
  shots[next]=await shot(b,row,version,prefix+next);
  const stats=await difference(b,row,shots.lit,shots.off,eye);
  if(eye) {
    const restored=await toggle(b,row,null,transitions);
    assert.deepEqual(restored,before);
    await inspect(b,row.floorId,restored,true,true);
    stats.artworkAndSpill=transitions;
  }
  return stats;
}

// Move a lit physical source one square away after the restart, keeping
// all eleven power states unchanged. The original fixture must go dark.
async function relocation(b,version,initial,name) {
  const row=items.find(o=>o.name===name), {lightId,pointMeters:[x,y]}=row;
  assert.equal(mode(initial,row),'lit');
  await point(b,row);
  await inspect(b,row.floorId,initial,true);
  async function move(to,label) {
    await b.invoke(async(a,position)=>{
      const sceneId=a.world.getActiveScene().id;
      await a.world.performOperations([{type:'light.move',payload:{sceneId,...position}}]);
    },{lightId,x:to,y});
    await waitImages(b);
    const expected=structuredClone(initial);
    expected.lights.find(l=>l.id===lightId).x=to;
    assert.deepEqual(await state(b),expected);
    await inspect(b,row.floorId,expected,true,false,to===x?null:lightId);
    return shot(b,row,version,label);
  }
  const away=await move(x+1.5,'away'),back=await move(x,'returned');
  return {lightId,state:'lit',origin:[x,y],away:[x+1.5,y],...await difference(b,row,back,away,false)};
}

// A free GM has no eye or dynamic visibility mask. Use an ordinary human
// without darkvision for an independent check after the save/restore test.
async function darkness(b,version) {
  await b.hit('[data-vision-lighting="dark"]');
  await waitFor(()=>b.evaluate('document.querySelector(\'[data-vision-lighting="dark"]\')?.ariaPressed==="true"'),'dark scene');
  const actor=pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1',{id:'lamp-eye'});
  await b.invoke(a=>a.setTool('pan'));
  await b.invoke(async(a,actor)=>{await a.world.performOperations([{type:'actor.upsert',payload:{actor}}]);},actor);
  const result={};
  for(const row of items){
    await b.invoke(async(a,{eye:[x,y],floorId})=>{
      await a.vision.setSource(null);
      const sceneId=a.world.getActiveScene().id;
      const token={id:'lamp-probe',actorId:'lamp-eye',actorLink:false,x,y,floorId,placement:'map',
        diameterMeters:1,elevationMeters:floorId==='L4-1'?0:3,
        vision:{enabled:true,rangeOverrideMeters:null,overrideUserIds:[]}};
      await a.world.performOperations([{type:'token.upsert',payload:{sceneId,token}}]);
      a.floors.setActiveFloor(floorId,true);
      await a.vision.setSource(token.id);
      a.floors.returnToActor();
    },row);
    result[row.name]=await exercise(b,row,version,true);
  }
  return result;
}

async function archiveView(b,original) {
  return b.invoke(async(a,original,rows)=>{
    const {id,version}=a.mapPackage;
    const response=await fetch('/api/packages/maps/'+id+'/'+version+(original?'?mapArt=original':''),{cache:'no-store'});
    if(!response.ok) throw Error('Map response '+response.status);
    const {svg,...data}=await response.json();
    const sha=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(svg))).toHex();
    const art=new DOMParser().parseFromString(svg,'image/svg+xml');
    const decor=id=>art.querySelector('[data-interior-decor="'+id+'"]');
    const t3=decor('tavern-1f-t3-candle');
    if(!t3 || t3.querySelector('[data-lamp-for]') || t3.querySelectorAll('circle').length!==2)
      throw Error('The north-west decoration must not act as a twelfth light');
    const markers=rows.map(r=>{
      const g=decor(r.objectId);
      return {halo:g.querySelector('circle[fill*="std-candle-glow"]').outerHTML,
        frames:[...g.querySelectorAll('use')].map(use=>use.getAttribute('href'))};
    });
    return {sha,data,campfire:svg.includes('decor-hearth-fire'),links:svg.split('data-lamp-for=').length-1,
      t3:t3.outerHTML,markers};
  },original,items.filter(r=>r.glow));
}

function verifyGlowArt(current,raw) {
  assert.equal(current.t3,raw.t3);
  const refs=new Map();
  for(const [i,row] of items.filter(r=>r.glow).entries()){
    const {halo,frames}=current.markers[i];
    assert.equal(halo,raw.markers[i].halo,row.objectId+' unmodified glow');
    assert.deepEqual(raw.markers[i].frames,[]);
    assert.equal(frames.length,2);
    assert.notEqual(frames[0],frames[1]);
    if(refs.has(row.assetId))assert.deepEqual(frames,refs.get(row.assetId));
    refs.set(row.assetId,frames);
  }
  assert.equal(new Set([...refs.values()].flat()).size,4);
}

async function originalViews(b,saved,version,label) {
  for(const row of items){
    await point(b,row);
    await inspect(b,row.floorId,saved,false);
    await shot(b,row,version,label);
  }
  assert.deepEqual(await state(b),saved);
  assert.deepEqual(b.issues,[]);
}

// Only synthetic P8 worlds belong here. Copy the persisted snapshot and WAL
// together. Never retain a Chrome profile, discovery data, backups or any
// other server configuration. The map files come from the verified archive.
async function receipt(root) {
  const files=[];
  for(const item of await readdir(root,{withFileTypes:true,recursive:true})){
    if(item.isDirectory())continue;
    assert.ok(item.isFile(),'Expected regular files only');
    const file=join(item.parentPath,item.name);
    files.push([relative(root,file).replaceAll('\\','/'),mapFileHash(await readFile(file))]);
  }
  return {files:files.length,sha256:digest(files.sort())};
}

async function preserveSeed(old,saved,map,bytes,dir) {
  const id=saved.world;
  assert.match(id,/^world-[0-9a-f-]{36}$/);
  const data=join(old.root,'data'),entries=new Map();
  for(const path of ['config/catalog.json','worlds/'+id+'/world.json','worlds/'+id+'/world.operations.ndjson']){
    const raw=await readFile(join(data,path));
    const records=raw.toString('utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line,(key,value)=>{
      if(/secret|password|passphrase|credential|cookie|authorization|(?:gm|manager|auth|access|refresh|session|reconnect)token|(?:api|private)key/i.test(key))
        throw Error('Unexpected authentication field in synthetic fixture');
      return value;
    }));
    if(path==='config/catalog.json'){
      const [catalog]=records;
      assert.equal(catalog.activeWorldId,id);
      assert.deepEqual(catalog.worlds.map(w=>[w.id,w.name]),[[id,'P8 本机回归']]);
    }else if(path.endsWith('world.json'))assert.equal(records[0].worldId,id);
    entries.set(path,raw);
  }
  const base='packages/maps/'+map.data.id+'/'+map.data.version+'/';
  entries.set(base+'package.rpgmap',bytes);
  for(const [path,raw] of map.files)entries.set(base+path,raw);
  await mkdir(dir);
  for(const [path,raw] of entries){
    const file=join(dir,path);
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,raw,{flag:'wx'});
  }
  const result=await receipt(dir);
  assert.equal(result.files,entries.size);
  return result;
}

async function run({version,fingerprint}) {
  const mapFile=version==='1.1.0'?join(baseline,'bundled-maps','FrontierTavernInn-1.1.0.rpgmap')
    :'resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap';
  const bytes=await readFile(mapFile),archiveSha256=mapFileHash(bytes);
  const map=inspectMapArchive(bytes);
  assert.equal(map.fingerprint,fingerprint);
  for(const pair of Object.values(lamps.pairs)) {
    if(pair.source==='candle-glow')continue;
    assert.equal(mapFileHash(map.files.get(pair.archivePath)),pair.sha256);
  }
  const folder='seed-'+version,sampleData=join(out,folder);
  const source=seeds && join(seeds,folder);
  const input=source?await receipt(source):null;
  const start=source?{sampleData:source}:{mapFile};
  const record=await withLocalGM({...gm,resources:baseline,...start},async old=>{
    await panel(old);
    const initial=await state(old),raw=await archiveView(old,false);
    assert.equal(raw.data.fingerprint,fingerprint);
    assert.equal(raw.links,0);
    assert.equal(raw.campfire,true);
    assert.equal(initial.lights.length,11);
    for(const row of items) {
      const l=initial.lights.find(l=>l.id===row.lightId);
      assert.deepEqual([l.floorId,l.x,l.y],[row.floorId,...row.pointMeters]);
      assert.ok(l.state==='lit'||l.state==='extinguished');
      const target=initiallyOff.has(row.name)?'extinguished':'lit';
      if(l.state===target)continue;
      await point(old,row);
      await toggle(old,row);
      l.state=target;
    }
    const saved=await state(old);
    assert.deepEqual(saved,initial);
    await old.restartHost();
    await panel(old);
    assert.deepEqual(await state(old),saved);
    const snapshot=await preserveSeed(old,saved,map,bytes,sampleData);
    await originalViews(old,saved,version,'before');
    console.log(version,'v4.4.0 mixed save ready');
    const session={...gm,resources,sampleData};
    const checks=await withLocalGM(session,async b=>{
      assert.deepEqual(await state(b),saved);
      const current=await archiveView(b,false),original=await archiveView(b,true);
      assert.deepEqual(current.data,original.data);
      assert.deepEqual([current.data.fingerprint,current.data.lights],[fingerprint,raw.data.lights]);
      assert.deepEqual([current.links,current.campfire,original.links,original.sha],[11,false,0,raw.sha]);
      verifyGlowArt(current,raw);
      await panel(b);
      const normal={};
      for(const row of items) normal[row.name]=await exercise(b,row,version);
      const inverse=await state(b);
      await b.restartHost();
      await panel(b);
      assert.deepEqual(await state(b),inverse);
      console.log(version,'eleven individual bindings and host restart OK');
      const moved=await relocation(b,version,inverse,'201');
      const movedTable=await relocation(b,version,inverse,'t2');
      const movedHall=await relocation(b,version,inverse,'west');
      for(const row of items) {
        await point(b,row);
        await inspect(b,row.floorId,await state(b),true);
        const back=await toggle(b,row);
        await inspect(b,row.floorId,back,true);
      }
      const restored=await state(b);
      assert.deepEqual(restored,saved);
      await b.enter({mapArt:'original'});
      await panel(b);
      await originalViews(b,saved,version,'original');
      return {version,chrome:b.version,fingerprint,archiveSha256,lights:saved.lights.length,
        initial:states(saved),restarted:states(inverse),initialSha256:digest(saved),restored:digest(restored),
        historySha256:digest([saved.events,saved.history]),lightsSha256:digest(saved.lights),
        originalSvg:raw.sha,control:version+'-control.png',moved,movedTable,movedHall,normal};
    });
    // Inject the sight probe into a separate copy, preserving the completed
    // GM round trip and the original mixed-light fixture.
    const dark=await withLocalGM(session,async b=>{
      assert.deepEqual(await state(b),saved);
      await panel(b);
      const result=await darkness(b,version);
      assert.deepEqual(b.issues,[]);
      return result;
    });
    assert.deepEqual(await state(old),saved);
    assert.deepEqual(await receipt(sampleData),snapshot);
    return {...checks,dark,fixture:{folder,...snapshot,input,tokenCount:saved.tokens.length,
      eventCount:saved.events.length,openFrontDoor:saved.doors?.['tavern-main-door']?.open===true}};
  });
  if(source)assert.deepEqual(await receipt(source),input);
  assert.equal(mapFileHash(await readFile(mapFile)),archiveSha256);
  console.log(version,'OK: dynamic spill and saved state');
  return record;
}

const versions=[];
for(const entry of inn.packages) versions.push(await run(entry));
await save('report.json',JSON.stringify({imageIds,versions},null,2)+'\n');
console.log('OK',versions.length,'versions');
