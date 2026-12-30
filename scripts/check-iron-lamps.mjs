// Verify the old iron fixtures or temple votives in local GM sessions. No
// operations or browser profiles are written to the source campaigns.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join,relative,dirname} from 'node:path';
import {parseArgs} from 'node:util';
import {withLocalGM,waitFor} from './p8-chrome.mjs';
import {waitImages} from './p8-cases.mjs';
import {panel,state,toggle} from './inn-lamp-controls.mjs';
import {inspectMapArchive,mapFileHash} from '../src/packages/map-archive.js';
import {pf1eRuleset} from '../src/rulesets/pf1e/index.js';
import {standingCheck} from '../src/interaction/standing.js';
import {deriveSceneState} from '../src/engine/state.js';
import {editorMaterials} from '../deployment/local-server/map-materials.mjs';
import iron from '../素材库/锻铁烛台.json' with {type:'json'};
import votives from '../素材库/青焰供灯.json' with {type:'json'};

const str={type:'string'};
const {values:{baseline,resources,out,seeds,votive}}=parseArgs({
  options:{baseline:str,resources:str,out:str,seeds:str,votive:{type:'boolean'}},
});
const sheet=votive?votives:iron;
assert.ok(baseline&&resources&&out,
  'node scripts/check-iron-lamps.mjs --baseline V440_RESOURCES --resources CURRENT_RESOURCES --out NEW_DIR [--seeds P8_SEED_DIR] [--votive]');
await mkdir(out,{recursive:true});
assert.deepEqual(await readdir(out),[],'Choose an empty directory');
const gm={width:1720,height:1040,headless:true};
const write=(file,data)=>writeFile(join(out,file),data,{flag:'wx'});
const digest=x=>mapFileHash(Buffer.from(JSON.stringify(x)));
const openPanel=b=>panel(b,{interior:false});
const boards=votive?[
  {key:'temple',file:'UndergroundTemple-1.0.0',other:5,eye:{
    v1:[19.25,18.5],v2:[19.25,23.5],v3:[31,15],v4:[31,27],v5:[37.25,18],
    v6:[37.25,24],v7:[50.75,18],v8:[50.75,24],v9:[20.25,10.25],v10:[30.75,8.75],
    v11:[44.75,32.75],v12:[11.75,9],v13:[8.5,26.25],
  }},
]:[
  {key:'dungeon',file:'CaveEntranceDungeon-1.0.1',other:0,
    eye:{mouth:[22.5,21],nw:[16.5,18.5],ne:[27.6,18.5],west:[9,11],secret:[35.8,20.8]}},
  {key:'temple',file:'UndergroundTemple-1.0.0',other:13,
    eye:{h1:[9.6,14.85],h2:[35.1,7.8],h3:[51.1,9.6],h4:[22.1,31.1],h5:[51.1,37.1]}},
];
const off=new Set(votive?['v1','v4','v7','v10','v13']:['mouth','nw','h1','h4']);
const mode=(s,row)=>s.lights.find(l=>l.id===row.lightId).state;
const states=(s,rows)=>Object.fromEntries(rows.map(row=>[row.name,mode(s,row)]));
const others=(s,rows)=>s.lights.filter(l=>!rows.some(r=>r.lightId===l.id));

async function receipt(root) {
  const list=[];
  for(const item of await readdir(root,{withFileTypes:true,recursive:true})){
    if(item.isDirectory())continue;
    assert.ok(item.isFile(),'Only regular files are allowed in P8 samples');
    const path=join(item.parentPath,item.name);
    list.push([relative(root,path).replaceAll('\\','/'),mapFileHash(await readFile(path))]);
  }
  return {files:list.length,sha256:digest(list.sort())};
}

// Keep only the synthetic world's index, snapshot and matching WAL, plus
// files from the verified archive. Exclude backups, credentials and profiles.
async function saveSeed(b,world,map,bytes,folder) {
  assert.match(world,/^world-[0-9a-f-]{36}$/);
  const dir=join(out,folder);
  const base='packages/maps/'+map.data.id+'/'+map.data.version+'/';
  const entries=new Map([[base+'package.rpgmap',bytes]]);
  for(const [path,data] of map.files)entries.set(base+path,data);
  for(const path of ['config/catalog.json','worlds/'+world+'/world.json','worlds/'+world+'/world.operations.ndjson']) {
    const raw=await readFile(join(b.root,'data',path));
    const lines=path.endsWith('.ndjson')?raw.toString().trim().split(/\r?\n/).filter(Boolean):[raw.toString()];
    const [record]=lines.map(line=>JSON.parse(line,(key,v)=>{
      if(/secret|password|passphrase|credential|cookie|authorization|(?:gm|manager|auth|access|refresh|session|reconnect)token|(?:api|private)key/i.test(key))
        throw Error('Unexpected authentication data in synthetic fixture');
      return v;
    }));
    if(path==='config/catalog.json'){
      assert.equal(record.activeWorldId,world);
      assert.deepEqual(record.worlds.map(w=>[w.id,w.name]),[[world,'P8 本机回归']]);
    }else if(path.endsWith('world.json'))assert.equal(record.worldId,world);
    entries.set(path,raw);
  }
  await mkdir(dir);
  for(const [path,data] of entries) {
    const dest=join(dir,path);
    await mkdir(dirname(dest),{recursive:true});
    await writeFile(dest,data,{flag:'wx'});
  }
  const result=await receipt(dir);
  assert.equal(result.files,entries.size);
  return {folder,...result};
}

async function board(config) {
  const {key,file,eye,other}=config;
  const path=join(baseline,'bundled-maps',file+'.rpgmap');
  const bytes=await readFile(path),map=inspectMapArchive(bytes);
  const {data,fingerprint}=map,{id:mapId,version}=data;
  const spec=sheet.packages.find(p=>p.mapId===mapId&&p.version===version);
  assert.equal(spec.fingerprint,fingerprint);
  assert.equal(mapFileHash(map.files.get(sheet.archivePath)),sheet.sha256);
  const rows=spec.lights.map(row=>{
    const name=row.objectId.replace(/^dungeon-candelabra-/,'').replace(/^holder-/,'h').replace(/^votive-/,'v');
    assert.ok(eye[name],row.objectId);
    const fixture=data.features.find(f=>f.id===row.objectId);
    assert.equal(fixture.assetId,sheet.assetId);
    assert.equal(fixture.capabilities.navigation.blocks,spec.rawBlocksMovement);
    assert.deepEqual(fixture.center,row.pointMeters);
    return {...row,name,eye:eye[name],key,rawLayer:fixture.layer,rawNavigation:fixture.capabilities.navigation,
      blocksMovement:spec.blocksMovement};
  });
  assert.equal(rows.length,votive?13:5);
  assert.equal(new Set(rows.map(r=>r.name)).size,rows.length);
  assert.equal(new Set(rows.map(r=>r.lightId)).size,rows.length);
  return {key,path,bytes,map,mapId,version,fingerprint,archiveSha256:mapFileHash(bytes),rows,other};
}

// Read the map *after* each running host/client's normal adaptation. Apply
// standingCheck to that exact snapshot, never infer passability from a sprite.
async function navigation(b,rows) {
  const {map,scene}=await b.invoke(a=>{
    const {svg,createSvg,manifest,...map}=a.mapPackage;
    return {map,scene:a.world.getActiveScene()};
  });
  const valid=standingCheck(map,scene,deriveSceneState(scene.sceneEvents||[]),'L4-1',1);
  return Object.fromEntries(rows.map(row=>{
    const f=map.features.find(f=>f.id===row.objectId);
    const point=([x,y])=>({x,y,floorId:row.floorId,elevationMeters:0});
    const atFixture=valid(point(row.pointMeters)),atEye=valid(point(row.eye));
    assert.ok(atEye,row.objectId+' needs a walkable observer position');
    assert.equal(f.capabilities.navigation.blocks,row.blocksMovement);
    assert.equal(atFixture,true,row.objectId+' standing');
    return [row.name,{layer:f.layer,navigation:f.capabilities.navigation,atFixture,atEye}];
  }));
}

async function viewData(b,original=false) {
  return b.invoke(async(a,original)=>{
    const {id,version}=a.mapPackage;
    const url='/api/packages/maps/'+id+'/'+version+(original?'?mapArt=original':'');
    const response=await fetch(url,{cache:'no-store'});
    if(!response.ok)throw Error('Map response '+response.status);
    const {svg,...data}=await response.json();
    const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toHex();
    const art=new DOMParser().parseFromString(svg,'image/svg+xml');
    const votives=[...art.querySelectorAll('[data-feature-id^="votive-"]')];
    return {sha:await hash(svg),data,links:art.querySelectorAll('[data-lamp-for]').length,
      votiveCount:votives.length,votiveSvg:await hash(votives.map(n=>n.outerHTML).join(''))};
  },original);
}

async function point(b,row) {
  await b.view(row.pointMeters,5);
  await b.mouse('mouseMoved',30,44);
  await waitImages(b);
}
async function shot(b,row,label) {
  const clip=await b.invoke((a,[x,y])=>{
    if(a.map.getZoom()!==5||a.mapPackage.metersPerUnit!==1)throw Error('Unexpected map scale');
    const p=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    const r=a.map.getContainer().getBoundingClientRect();
    return {x:Math.round(r.x+p.x-76),y:Math.round(r.y+p.y-52),width:152,height:104,scale:4};
  },row.pointMeters);
  const {data}=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip});
  const file=row.key+'-'+row.name+'-'+label+'.png';
  await write(file,Buffer.from(data,'base64'));
  return {file,data,clip};
}

async function originalShots(b,ctx,saved,label) {
  const images={};
  for(const row of ctx.rows){
    await point(b,row);
    await inspect(b,ctx,saved,false);
    const {file,data}=await shot(b,row,label);
    images[row.name]={file,sha256:mapFileHash(Buffer.from(data,'base64'))};
  }
  assert.deepEqual(await state(b),saved);
  assert.deepEqual(b.issues,[]);
  return images;
}

async function prepare(ctx) {
  const {key,path,bytes,map,rows,other,fingerprint}=ctx;
  const folder='seed-'+key,source=seeds&&join(seeds,folder);
  const input=source?await receipt(source):null;
  const start=source?{sampleData:source}:{mapFile:path};
  const old=await withLocalGM({...gm,resources:baseline,...start},async b=>{
    await openPanel(b);
    const raw=await viewData(b),expected=await state(b);
    assert.equal(raw.data.fingerprint,fingerprint);
    assert.equal(raw.links,0);
    assert.equal(raw.votiveCount,key==='temple'?13:0);
    assert.equal(expected.lights.length,rows.length+other);
    const nonTargets=others(expected,rows);
    assert.equal(nonTargets.length,other);
    assert.ok(nonTargets.every(l=>l.fixtureAssetId===(votive?iron:votives).assetId));
    if (votive && source) {
      assert.ok(rows.every(r=>mode(expected,r)==='lit'));
      assert.deepEqual(nonTargets.filter(l=>l.state==='extinguished').map(l=>l.attachedFeatureId).sort(),
        ['holder-1','holder-4']);
    }
    for(const row of rows){
      const l=expected.lights.find(l=>l.id===row.lightId);
      assert.deepEqual([l.attachedFeatureId,l.floorId,l.x,l.y],[row.objectId,row.floorId,...row.pointMeters]);
      const next=off.has(row.name)?'extinguished':'lit';
      if(l.state===next)continue;
      await point(b,row);
      await toggle(b,row);
      l.state=next;
    }
    const saved=await state(b);
    assert.deepEqual(saved,expected);
    await b.restartHost();
    await openPanel(b);
    assert.deepEqual(await state(b),saved);
    const standing=await navigation(b,rows);
    const fixture=await saveSeed(b,saved.world,map,bytes,folder);
    const before=await originalShots(b,ctx,saved,'before');
    console.log(key,'v4.4.0 restarted',states(saved,rows),fixture.files,'files');
    return {saved,raw,standing,before,fixture:{...fixture,input}};
  });
  if(source)assert.deepEqual(await receipt(source),input);
  assert.equal(mapFileHash(await readFile(path)),ctx.archiveSha256);
  return old;
}

const imageIds={original:sheet.sha256};
// Decode actual image bytes, including SVG references to shared definitions.
// Read both images for every target and check the switches of both sets.
async function inspect(b,{rows},scene,linked,eye=false) {
  const view=await b.invoke(async(a,rows)=>{
    const map=a.map.getContainer(),lamps=[];
    const seen=new Map();
    async function read(image){
      const href=image.href.baseVal;
      if(!seen.has(href)){
        const response=await fetch(href);
        if(!response.ok)throw Error('Cannot fetch lamp fixture');
        const bytes=await response.arrayBuffer(),bitmap=await createImageBitmap(new Blob([bytes]));
        seen.set(href,{sha256:new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)).toHex(),
          pixels:[bitmap.width,bitmap.height]});
        bitmap.close();
      }
      return seen.get(href);
    }
    for(const row of rows){
      const feature=map.querySelector('[data-feature-id="'+row.objectId+'"]');
      if(!feature)throw Error('Missing feature '+row.objectId);
      const slot=feature.querySelector('[data-lamp-for]'),images=[];
      for(const group of slot?slot.children:[feature]){
        const [at,extra]=group.querySelectorAll('image,use');
        if(!at||extra)throw Error('Unexpected images for '+row.objectId);
        const image=at.localName==='use'?document.getElementById(at.getAttribute('href').slice(1)):at;
        const rect=['x','y','width','height'].map(k=>Number(at.getAttribute(k)??image.getAttribute(k)));
        const visible=at.getBoundingClientRect().width>0&&at.checkVisibility({opacityProperty:true,visibilityProperty:true});
        const filter=at.closest('[filter]')?.getAttribute('filter');
        const shade=filter&&document.getElementById(filter.slice(5,-1))?.querySelector('feDropShadow');
        const shadow=shade&&['dx','dy','stdDeviation','flood-color','flood-opacity'].map(k=>shade.getAttribute(k));
        images.push({...await read(image),rect,visible,shadow});
      }
      lamps.push({images,light:slot?.dataset.lampFor,at:slot?.dataset.lampAt,fixture:slot?.dataset.lampFixture,
        count:feature.querySelectorAll('image,use').length});
    }
    const faces=[...map.querySelectorAll('[data-lamp-for]')].map(n=>[
      n.dataset.lampFor,[...n.children].map(c=>c.getAttribute('display')!=='none')]);
    return {lamps,faces,eye:a.vision.getSource()||null,
      spill:[...map.querySelectorAll('[data-scene-light-spill]')].map(g=>g.dataset.sceneLightSpill).sort()};
  },rows);
  assert.equal(view.eye,eye?'iron-probe':null);
  const faces=scene.lights.map(l=>[l.id,[l.state==='lit',l.state==='extinguished']]);
  assert.deepEqual(view.faces.sort(),linked?faces.sort():[]);
  if(eye)assert.deepEqual(view.spill,scene.lights.filter(l=>l.state==='lit').map(l=>l.id).sort());
  for(const [i,{images,light,at,count,fixture}] of view.lamps.entries()){
    const row=rows[i],on=mode(scene,row)==='lit';
    assert.equal(light,linked?row.lightId:undefined);
    assert.equal(at,linked?[row.floorId,...row.pointMeters].join(','):undefined);
    assert.equal(fixture,linked?[row.objectId,sheet.assetId].join(','):undefined);
    assert.equal(count,linked?2:1);
    assert.deepEqual(images.map(im=>im.visible),linked?[on,!on]:[true],row.objectId);
    for(const [index,image] of images.entries()){
      const frame=linked?(index?'extinguished':'lit'):'original';
      assert.equal(image.sha256,imageIds[frame],row.objectId+' '+frame);
      assert.deepEqual(image.rect,row.rectMeters);
      assert.deepEqual(image.pixels,sheet.pixels);
      if(linked || sheet.shadow.archiveFilter){
        const {direction:[x,y],offsetY,blur,color,opacity}=sheet.shadow;
        assert.deepEqual(image.shadow,[x*offsetY/y,offsetY,blur,color,opacity].map(String));
      }
    }
  }
}

// Compare pixels in the fixture and, separately, on the surrounding floor.
// CDP clips at zoom 5 cover 32 CSS pixels per metre, captured at 4x.
async function difference(b,row,lit,unlit,dark) {
  assert.deepEqual(lit.clip,unlit.clip);
  const stats=await b.invoke(async(_,{rectMeters:[x,y,w,h],pointMeters:[cx,cy]},shots)=>{
    const width=608,height=416;
    const ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    const [a,b]=await Promise.all(shots.map(async raw=>{
      const image=await createImageBitmap(new Blob([Uint8Array.fromBase64(raw)],{type:'image/png'}));
      if(image.width!==width||image.height!==height)throw Error('Unexpected capture size');
      ctx.drawImage(image,0,0);
      image.close();
      return ctx.getImageData(0,0,width,height).data;
    }));
    let changed=0,brighter=0,outside=0,count=0,rise=0;
    for(let i=0;i<a.length;i+=4){
      const px=cx+(i/4%width-width/2)/128,py=cy+(Math.floor(i/4/width)-height/2)/128;
      const edge=Math.max(x-px,px-x-w,y-py,py-y-h);
      const r=a[i]-b[i],g=a[i+1]-b[i+1],blue=a[i+2]-b[i+2],delta=(3*r+6*g+blue)/10;
      if(edge<=0){
        if(Math.max(Math.abs(r),Math.abs(g),Math.abs(blue))>10)changed++;
        if(delta>10)brighter++;
      }else if(edge>0.16&&edge<0.75){
        count++;rise+=delta;
        if(delta>8)outside++;
      }
    }
    return {changed,brighter,outside,meanRise:+(rise/count).toFixed(3)};
  },row,[lit.data,unlit.data]);
  const note=lit.file+' '+JSON.stringify(stats);
  assert.ok(stats.changed>100&&stats.brighter>100,note);
  if(dark)assert.ok(stats.outside>500&&stats.meanRise>1,note);
  return {lit:lit.file,off:unlit.file,...stats};
}

async function observer(b,row) {
  await b.invoke(async(a,{eye:[x,y],floorId})=>{
    await a.vision.setSource(null);
    const sceneId=a.world.getActiveScene().id;
    const token={id:'iron-probe',actorId:'iron-eye',actorLink:false,x,y,floorId,placement:'map',
      showName:false,diameterMeters:1,elevationMeters:0,
      vision:{enabled:true,rangeOverrideMeters:null,overrideUserIds:[]}};
    await a.world.performOperations([{type:'token.upsert',payload:{sceneId,token}}]);
    await a.vision.setSource(token.id);
    a.floors.returnToActor();
  },row);
  const t=(await state(b)).tokens.find(t=>t.id==='iron-probe');
  assert.deepEqual([t.floorId,t.x,t.y,t.elevationMeters,t.diameterMeters],[row.floorId,...row.eye,0,1]);
}

async function actor(b) {
  const actor=pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1',{id:'iron-eye'});
  await b.invoke(a=>a.setTool('pan'));
  await b.invoke(async(a,actor)=>{await a.world.performOperations([{type:'actor.upsert',payload:{actor}}]);},actor);
}

async function lighting(b,mode) {
  const marker='[data-vision-lighting="'+mode+'"]';
  const active=()=>b.invoke((_,q)=>document.querySelector(q)?.ariaPressed==='true',marker);
  if(!await active())await b.hit(marker);
  await waitFor(active,mode+' lighting');
  await waitImages(b);
}

async function exercise(b,ctx,kind) {
  const result={},dark=kind==='dark',normal=kind==='normal';
  if(dark)await actor(b);
  for(const row of ctx.rows){
    if(dark)await observer(b,row);
    await point(b,row);
    const before=await state(b),shots={};
    const first=mode(before,row)==='lit'?'lit':'off',next=first==='lit'?'off':'lit';
    const capture=label=>shot(b,row,normal?label:kind+'-'+label);
    await inspect(b,ctx,before,true,dark);
    shots[first]=await capture(first);
    const trace=dark?[]:null;
    const control=normal&&row===ctx.rows[0]?join(out,ctx.key+'-control.png'):null;
    const after=await toggle(b,row,control,trace);
    await inspect(b,ctx,after,true,dark);
    shots[next]=await capture(next);
    const stats=await difference(b,row,shots.lit,shots.off,dark);
    // Retain the whole inverse set for the GM restart. The two additional
    // views restore each individual switch before moving to the next one.
    if(!normal){
      const restored=await toggle(b,row,null,trace);
      assert.deepEqual(restored,before);
      await inspect(b,ctx,restored,true,dark);
    }
    if(trace)stats.artworkAndSpill=trace;
    console.log(row.objectId,kind,stats.changed,stats.outside,stats.meanRise);
    result[row.name]=stats;
  }
  return result;
}

async function run(config){
  const ctx=await board(config);
  const {key,mapId,version,fingerprint,archiveSha256,rows,other}=ctx;
  const {raw,saved,standing,fixture,before}=await prepare(ctx);
  const session={...gm,resources,sampleData:join(out,fixture.folder)};
  const checks=await withLocalGM(session,async b=>{
    await openPanel(b);
    assert.deepEqual(await state(b),saved);
    const current=await viewData(b),original=await viewData(b,true);
    assert.deepEqual(current.data,original.data);
    assert.deepEqual(current.data,raw.data);
    assert.deepEqual([current.links,original.links,original.sha],[saved.lights.length,0,raw.sha]);
    assert.deepEqual([current.votiveCount,original.votiveSvg],[raw.votiveCount,raw.votiveSvg]);
    if(key==='temple')assert.notEqual(current.votiveSvg,raw.votiveSvg);
    const loaded=await navigation(b,rows);
    assert.deepEqual(loaded,standing);
    const normal=await exercise(b,ctx,'normal');
    const inverse=await state(b);
    for(const row of rows)assert.notEqual(mode(inverse,row),mode(saved,row));
    assert.deepEqual(others(inverse,rows),others(saved,rows));
    await b.restartHost();
    await openPanel(b);
    assert.deepEqual(await state(b),inverse);
    await inspect(b,ctx,inverse,true);
    for(const row of rows){
      await point(b,row);
      const after=await toggle(b,row);
      await inspect(b,ctx,after,true);
    }
    const restored=await state(b);
    assert.deepEqual(restored,saved);
    await b.enter({mapArt:'original'});
    await openPanel(b);
    const fallback=await originalShots(b,ctx,saved,'original');
    console.log(key,rows.length,'physical switches, restart, restore and original view OK');
    return {key,mapId,version,chrome:b.version,fingerprint,archiveSha256,lights:saved.lights.length,
      otherLights:other,otherLightsSha256:digest(others(saved,rows)),votiveSvg:raw.votiveSvg,
      initial:states(saved,rows),restarted:states(inverse,rows),initialSha256:digest(saved),restored:digest(restored),
      historySha256:digest([saved.events,saved.history]),lightsSha256:digest(saved.lights),originalSvg:raw.sha,
      currentSvg:current.sha,fixture,before,fallback,control:key+'-control.png',standing:{baseline:standing,current:loaded},
      items:Object.fromEntries(rows.map(({key,name,...row})=>[name,row])),normal};
  });

  // An independent copy keeps the original mixed save and ambient mode
  // untouched. GM light controls still drive every single change.
  const extra=await withLocalGM(session,async b=>{
    assert.deepEqual(await state(b),saved);
    await openPanel(b);
    await lighting(b,'normal');
    const bright=await exercise(b,ctx,'bright');
    assert.deepEqual(await state(b),saved);
    await lighting(b,'dark');
    const dark=await exercise(b,ctx,'dark');
    assert.deepEqual((await state(b)).lights,saved.lights);
    assert.deepEqual(b.issues,[]);
    return {bright,dark};
  });
  assert.deepEqual(await receipt(session.sampleData),{files:fixture.files,sha256:fixture.sha256});
  assert.equal(mapFileHash(await readFile(ctx.path)),archiveSha256);
  console.log(key,'bright GM and actual dark human view OK');
  return {...checks,...extra};
}

for(const [frame,id] of [['lit',sheet.assetId],['extinguished',sheet.offId]]){
  const image=await editorMaterials(id);
  assert.deepEqual([image.width,image.height],sheet.pixels);
  imageIds[frame]=mapFileHash(Buffer.from(image.data,'base64'));
  assert.equal(image.id,'img-'+imageIds[frame]);
}
assert.notEqual(imageIds.lit,imageIds.extinguished);
const maps=[];
for(const config of boards)maps.push(await run(config));
await write('report.json',JSON.stringify({imageIds,maps},null,2)+'\n');
console.log('OK',maps.length,'original campaigns');
