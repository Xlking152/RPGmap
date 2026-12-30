// Only a copy of the P8 GM fixture is writable. Apply a single authored
// design revision, THEN change the shared catalogue once for every client.
import assert from 'node:assert/strict';
import {sha,fileHash,images,state,readFloor} from './city-gm-fixture.mjs';
import {cp,mkdir,mkdtemp,readdir,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {withLocalGM} from './p8-chrome.mjs';
import {waitImages} from './p8-cases.mjs';
import {alternateLibrary} from './stair-library-fixture.mjs';
import {editCityStair,verifyCityEditor} from './check-city-stair-editor.mjs';
import {syncCityStair} from './check-city-stair-sync.mjs';
import {walkCityStairs} from './check-city-stair-walk.mjs';
import {buildProjectArchive} from '../src/map-editor/export.js';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};

const str={type:'string'};
const {values:{resources,sample,project,out}}=parseArgs({options:{resources:str,sample:str,project:str,out:str}});
assert.ok(resources&&sample&&project&&out,
  'node scripts/check-city-stairs.mjs --resources RESOURCES --sample P8_GM_COPY --project CITY100_PROJECT --out NEW_DIR');
const seed=await realpath(sample);
const catalog=JSON.parse(await readFile(path.join(seed,'config/catalog.json'),'utf8'));
assert.deepEqual(catalog.worlds.map(w=>w.name),['P8 本机回归']);
const stock=path.join(seed,'packages/maps',city.mapId,city.packages[0].version,'package.rpgmap');
const archives=inspectMapArchive(await readFile(stock));
assert.equal(archives.fingerprint,city.packages[0].fingerprint);
const gm={resources,headless:true,width:1520,height:1000};
const file=key=>path.resolve(out,key);
const ids=city.instances.map(r=>r.objectId);
const [manual,peer]=city.instances;
const save=(name,data)=>writeFile(file(name+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const slots=Object.keys(city.slots);
const inputs=Object.values(city.slots).map(slot=>slot.sourceId);
async function inventory() {
  const entries=await readdir(seed,{recursive:true,withFileTypes:true});
  const files=entries.filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name)).sort();
  const library=JSON.parse(await readFile('素材库/资源索引.json','utf8')).resources;
  const materials=library.filter(e=>inputs.includes(e.id)).map(e=>e.file);
  return {campaign:await Promise.all(files.map(fileHash)),project:await fileHash(project),
    package:await fileHash(stock),catalogue:await fileHash(path.join(resources,'server/editor-materials.json')),
    sources:await Promise.all(['素材库/资源索引.json',...materials].map(fileHash))};
}

async function capture(b,stage,slot,{start:[x,y],end,lot,objectId}) {
  const mid=(y+end[1])/2;
  await b.view([x,mid],5);
  await waitImages(b);
  const [cx,cy]=await b.invoke((a,x,y)=>{
    const at=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    const r=a.map.getContainer().getBoundingClientRect();
    return [Math.round(r.x+at.x), Math.round(r.y+at.y)];
  },x,mid);
  const clip={x:cx-117,y:cy-129,width:234,height:258,scale:3};
  // Preserve lossless frames for every pixel comparison. Additional
  // street views are visual evidence, stored as compact Chrome WebPs.
  const reference=lot===manual.lot || lot===peer.lot;
  const format=reference?'png':'webp';
  const {data}=await b.send('Page.captureScreenshot',{format,captureBeyondViewport:false,clip,
    ...(!reference && {quality:91})});
  const name=stage+'-'+lot+'-'+slot+'.'+format;
  const bytes=Buffer.from(data,'base64');
  await writeFile(file(name),bytes,{flag:'wx'});
  if (!reference) return {name,sha256:sha(bytes)};
  // Hash the entire rendered flight. Dithering at the far edge of a street
  // outside this rectangle can differ between independent Chrome processes.
  const {box,pixels}=await b.invoke(async(_,data,clip,id,upper)=>{
    const selector='#map ['+(upper?'data-landing-for':'data-feature-id')+'="'+id+'"] :is(image,use)';
    const rect=document.querySelector(selector).getBoundingClientRect();
    const x=Math.floor((rect.left-clip.x)*clip.scale), y=Math.floor((rect.top-clip.y)*clip.scale);
    const w=Math.ceil((rect.right-clip.x)*clip.scale)-x, h=Math.ceil((rect.bottom-clip.y)*clip.scale)-y;
    const png=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));
    if (x<0||y<0||x+w>png.width||y+h>png.height||w<160||h<420) throw Error('Frame misses '+id);
    const ctx=new OffscreenCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    png.close();
    const hash=await crypto.subtle.digest('SHA-256',ctx.getImageData(x,y,w,h).data);
    return {box:[x,y,w,h],pixels:Array.from(new Uint8Array(hash),c=>c.toString(16).padStart(2,'0')).join('')};
  },data,clip,objectId,slot==='alternate');
  return {name,sha256:sha(bytes),box,pixels};
}

async function inspect(b,label,stock,{local,revision=false,shots=[],compare}={}) {
  const result={frames:{},faces:{},followed:0,retained:0};
  for (const slot of slots) {
    const shown=await readFloor(b,slot);
    for(const id of ids) {
      const saved=local && id===manual.objectId;
      const {hash,linked,box}=shown[id];
      assert.equal(hash,(saved?local:stock)[slot],label+' '+id+' '+slot);
      assert.equal(linked,revision&&!saved,label+' '+id+' '+slot);
      if (compare) assert.deepEqual(box,compare.faces[id][slot].box,label+' placement '+id);
      (result.faces[id]??={})[slot]=shown[id];
    }
    for(const item of shots) (result.frames[item.lot]??={})[slot]=await capture(b,label,slot,item);
  }
  for (const pair of Object.values(result.faces)) {
    assert.equal(pair.texture.linked,pair.alternate.linked);
    if (pair.texture.linked) result.followed++; else result.retained++;
  }
  assert.deepEqual(b.issues,[]);
  console.log(label, 'linked',result.followed,'embedded',result.retained);
  return result;
}

// An intentionally mixed upper surface keeps both authored faces of this
// one flight. The lower image is shared with all seventeen followers.
async function oneFace(dir,resources,edited,rose,oak) {
  const p=JSON.parse(await readFile(edited.projectFile,'utf8'));
  const flight=p.objects.find(o=>o.id===manual.objectId);
  flight.texture=rose.texture;
  const mapFile=path.join(dir,'one-face.rpgmap');
  await writeFile(mapFile,await buildProjectArchive(p),{flag:'wx'});
  return withLocalGM({...gm,resources,mapFile},async b=>{
    const local={texture:rose.texture,alternate:edited.stone.alternate};
    const current=await inspect(b,'single-face',oak,{local,revision:true,shots:[manual]});
    await b.enter({mapArt:'original'});
    const original=await inspect(b,'single-face-base',rose,{local,shots:[manual]});
    for (const slot of slots)
      assert.equal(current.frames[manual.lot][slot].pixels,original.frames[manual.lot][slot].pixels);
    return {...current,originalFrames:original.frames};
  });
}

async function run(dir,before) {
  const saved=path.join(dir,'saved');
  const r={manual:manual.objectId,peer:peer.objectId};
  const edited=await editCityStair({resources,projectFile:project,out,objectId:manual.objectId});
  const {projectFile,mapFile,...editor}=edited;
  r.editor={...editor,project:await fileHash(projectFile),archive:await fileHash(mapFile)};
  const {rose,stone}=edited;
  const shots=[manual,peer];
  await withLocalGM({...gm,sampleData:seed},async b=>{
    r.chrome=b.version;
    r.original=await state(b);
    assert.equal(r.original.revision,103);
    assert.equal(r.original.archive,before.package);
    r.before=await inspect(b,'before',rose,{shots});
    r.change=await syncCityStair(b,{projectFile,objectId:manual.objectId});
    r.authored=await state(b);
    assert.deepEqual(r.authored.hashes,r.original.hashes);
    r.manualOnly=await inspect(b,'manual',rose,{local:stone,shots,compare:r.before});
    assert.deepEqual(await state(b),r.authored);
    await cp(path.join(b.root,'data'),saved,{recursive:true,errorOnExist:true,force:false});
  });
  // One revision, generated AFTER saving the GM's hand edit. The original
  // world and its edited branch consume exactly the same new catalogue.
  const {target,changed}=await alternateLibrary(dir,resources,city,'kit-stair-oak');
  const oak=images(changed,city.recipeId);
  assert.deepEqual(oak,images(changed,'kit-stair-oak'));
  for(const key of slots) assert.equal(new Set([rose[key],oak[key],stone[key]]).size,3);
  r.library={recipe:city.recipeId,rose,stone,oak,sha256:await fileHash(path.join(target,'server/editor-materials.json'))};
  const current={...gm,resources:target};
  await withLocalGM({...current,sampleData:seed},async b=>{
    assert.deepEqual(await state(b),r.original);
    r.control=await inspect(b,'control',oak,{revision:true,shots:[manual],compare:r.before});
  });
  await withLocalGM({...current,sampleData:saved},async b=>{
    r.reopened=await state(b);
    assert.deepEqual(r.reopened,r.authored);
    r.after=await inspect(b,'updated',oak,{revision:true,local:stone,shots:city.instances,compare:r.before});
    for (const slot of slots) {
      const prior=r.manualOnly.frames;
      assert.equal(prior[manual.lot][slot].pixels,r.after.frames[manual.lot][slot].pixels,'hand edit changed');
      assert.notEqual(prior[peer.lot][slot].pixels,r.after.frames[peer.lot][slot].pixels,'library did not reach room');
    }
    await b.enter({mapArt:'original'});
    assert.deepEqual(await state(b),r.authored);
    r.originalView=await inspect(b,'original-view',rose,{local:stone,shots,compare:r.before});
    for(const lot of shots.map(r=>r.lot)) for (const slot of slots)
      assert.equal(r.originalView.frames[lot][slot].pixels,r.manualOnly.frames[lot][slot].pixels);
    await b.restartHost();
    assert.deepEqual(await state(b),r.authored);
    const restarted=await inspect(b,'restarted',oak,{revision:true,local:stone});
    assert.deepEqual(restarted.faces,r.after.faces);
    r.restart=true;
    r.undo=await syncCityStair(b,{objectId:manual.objectId,undo:r.change.entryId});
    assert.deepEqual((await state(b)).hashes,r.original.hashes);
    r.undone=await inspect(b,'undone',oak,{revision:true,shots:[manual],compare:r.before});
    for(const slot of slots)
      assert.equal(r.undone.frames[manual.lot][slot].pixels,r.control.frames[manual.lot][slot].pixels);
  });
  r.singleFace=await oneFace(dir,target,edited,rose,oak);
  await withLocalGM({...current,mapFile},async b=>{
    assert.equal(b.map.fingerprint,edited.fingerprint);
    r.exported=await inspect(b,'exported',oak,{revision:true,local:stone});
    assert.deepEqual(r.exported.faces,r.after.faces);
  });
  for(const [prefix,p,manualId,expected] of [['source',project,undefined,r.control],['edited',projectFile,manual.objectId,r.after]]) {
    const {projectFile:copy,lower,upper,...check}=await verifyCityEditor({resources:target,projectFile:p,out,prefix,manualId});
    assert.equal(await fileHash(copy),await fileHash(p));
    for(const id of ids) assert.deepEqual([lower[id],upper[id]],slots.map(slot=>expected.faces[id][slot].hash));
    r[prefix+'Preview']={...check,byteIdentical:true,matchedFaces:2*ids.length};
  }
  // Destructive gameplay experiments run on an independent fresh copy.
  r.walk=await withLocalGM({...current,sampleData:saved},b=>walkCityStairs(b,{out}));
  assert.equal(await fileHash(projectFile),r.editor.project);
  assert.equal(await fileHash(mapFile),r.editor.archive);
  return r;
}

const parent=await realpath(path.dirname(path.resolve(out)));
const relative=path.relative(seed,path.join(parent,path.basename(path.resolve(out))));
assert.ok(relative.startsWith('..'+path.sep)||path.isAbsolute(relative),'Keep evidence outside sample');
await mkdir(out);
const before=await inventory();
const tmp=await realpath(tmpdir());
const dir=await mkdtemp(path.join(tmp,'rpgmap-city-stairs-'));
let result;
try {
  result=await run(dir,before);
} finally {
  assert.ok(path.dirname(dir)===tmp && path.basename(dir).startsWith('rpgmap-city-stairs-') &&
    path.relative(dir,await realpath(dir))==='');
  await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  assert.deepEqual(await inventory(),before,'Source data changed');
}
await save('report',{...result,verifiedInputs:before});
console.log('OK',result.chrome,'source files unchanged',before.campaign.length);
