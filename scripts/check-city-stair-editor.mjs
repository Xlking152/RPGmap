// Drive the isolated local editor. The only project and map outputs are browser downloads.
import assert from 'node:assert/strict';
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {drawFixture} from '../src/map-editor/fixture-art.js';
import {validateProject} from '../src/map-editor/project.js';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {waitFor, withLocalGM} from './p8-chrome.mjs';

const stairs=p=>p.objects.filter(o=>o.kind==='stair');
const art=({texture,alternate})=>({texture,alternate});
const version='1.0.1';

async function currentArt(resources) {
  const rows=JSON.parse(await readFile(join(resources,'server/editor-materials.json'),'utf8'));
  const image=id=>rows.find(row=>row.id===id).asset.id;
  const pair=id=>({texture:image(id),alternate:image(id+'-down')});
  return {rose:pair('kit-stair-rose'),stone:pair('kit-stair-stone')};
}

async function screenshot(b,path) {
  const {data}=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  await writeFile(path,Buffer.from(data,'base64'),{flag:'wx'});
}

export async function openProject(b,file,project) {
  await b.button('地图编辑');
  let chooser;
  const off=b.on((event,p)=>{if(event==='Page.fileChooserOpened')chooser=p});
  await b.send('Page.setInterceptFileChooserDialog',{enabled:true});
  try {
    await b.button('打开工程');
    await waitFor(()=>chooser,'project chooser',5000);
    assert.equal(chooser.mode,'selectSingle');
    await b.send('DOM.setFileInputFiles',{backendNodeId:chooser.backendNodeId,files:[file]});
  } finally {
    off();
    await b.send('Page.setInterceptFileChooserDialog',{enabled:false});
  }
  await waitFor(()=>b.invoke((_,name,v)=>
    document.querySelector('.map-editor input[aria-label="地图名称"]')?.value===name &&
    document.querySelector('.map-editor input[aria-label="地图版本"]')?.value===v,
  project.name,project.version),'opened '+project.name+' '+project.version);
}

export async function selectStair(b,id) {
  await b.invoke((_,id)=>{
    const select=document.querySelector('.map-editor select[aria-label="选择地图对象"]');
    select.value=id;
    if(select.value!==id)throw Error('Missing stair '+id);
    select.dispatchEvent(new Event('change',{bubbles:true}));
  },id);
}

// Upper landing images have no data-id. Pair them by their unique map transforms.
async function checkDrawing(b,items,slot='texture') {
  const selectors={};
  for(const o of items){
    drawFixture(o,null,(_,attrs)=>{
      selectors[o.id]=slot==='texture'?'data-id="'+o.id+'"':'transform="'+attrs.transform+'"';
    },slot==='alternate',id=>id);
  }
  const shown=await b.invoke(async(_,selectors)=>{
    const hashes=new Map(),result={};
    for(const [id,selector] of Object.entries(selectors)) {
      const images=document.querySelectorAll('svg.map-drawing image['+selector+']');
      if(images.length!==1)throw Error(id+': found '+images.length+' images');
      const href=images[0].getAttribute('href');
      if(!hashes.has(href)){
        const bytes=await (await fetch(href)).arrayBuffer();
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        hashes.set(href,'img-'+Array.from(new Uint8Array(hash),c=>c.toString(16).padStart(2,'0')).join(''));
      }
      result[id]=hashes.get(href);
    }
    return result;
  },selectors);
  for(const o of items)assert.equal(shown[o.id],o[slot],o.id+' '+slot);
  return shown;
}

async function detailView(b,id,target=125) {
  for(let i=0;i<18;i++){
    const [x,y,height]=await b.invoke((_,id)=>{
      const r=document.querySelector('svg.map-drawing image[data-id="'+CSS.escape(id)+'"]').getBoundingClientRect();
      return [r.left+r.width/2,r.top+r.height/2,r.height];
    },id);
    if(height>=target)return;
    await b.mouse('mouseWheel',x,y,{deltaX:0,deltaY:-100});
  }
}

export async function download(b,button,extension,path) {
  await b.button(button);
  const name=await waitFor(async()=>(await readdir(b.downloads)).find(n=>n.endsWith(extension)),button);
  const bytes=await readFile(join(b.downloads,name));
  await writeFile(path,bytes,{flag:'wx'});
  return bytes;
}

function checkProject(p,original,objectId,stone) {
  validateProject(p);
  const expected=original.objects.map(o=>o.id===objectId?{...o,...stone}:o);
  assert.deepEqual(stairs(p),stairs({objects:expected}));
  assert.ok(isDeepStrictEqual(p,{...original,version,objects:expected,images:p.images}),
    'Unexpected project, blueprint, instance or object changes');
  const images=new Map(p.images.map(i=>[i.id,i]));
  for(const img of original.images)assert.ok(isDeepStrictEqual(images.get(img.id),img),'Changed source image '+img.id);
  assert.equal(images.size,new Set([...original.images.map(i=>i.id),...Object.values(stone)]).size);
}

function checkArchive(bytes,p) {
  const {manifest,data,files,svg,fingerprint}=inspectMapArchive(bytes);
  const {layout,owners}=manifest.composition;
  assert.equal(manifest.id,p.id);
  assert.equal(manifest.version,version);
  assert.deepEqual(stairs(layout),stairs(p));
  assert.equal(data.portals.length,18);
  for(const o of stairs(p)) {
    const inst=p.instances.find(i=>i.mapping.stairs===o.id);
    assert.equal(owners[o.id].id,inst.id);
    const portal=data.portals.find(v=>v.stairFeatureId===o.id);
    assert.deepEqual([portal.floorId,portal.targetFloorId],p.floors.map(f=>f.id));
    assert.deepEqual([portal.x,portal.y,portal.targetX,portal.targetY,portal.widthMeters,portal.bidirectional],
      [...o.start,...o.end,o.width,true]);
    for(const [key,prefix] of [['texture','data-feature-id'],['alternate','data-landing-for']]){
      const file='assets/'+o[key]+'.webp';
      const pos=svg.indexOf(prefix+'="'+o.id+'"');
      assert.ok(pos>=0 && svg.slice(pos,svg.indexOf('</g>',pos)).includes('href="'+file+'"'),o.id+' '+key);
      assert.ok(files.has(file),file);
    }
  }
  return fingerprint;
}

export async function editCityStair({resources,projectFile,out,objectId='loft-3-1-stairs'}) {
  const original=JSON.parse(await readFile(projectFile,'utf8'));
  const {stone,rose}=await currentArt(resources);
  const old=stairs(original),changed=old.map(o=>o.id===objectId?{...o,...stone}:o);
  assert.equal(original.id,'editor-p8-city100');
  assert.ok(old.some(o=>o.id===objectId),objectId);
  assert.equal(old.length,18);
  assert.equal(original.version,'1.0.0');
  for(const o of old)assert.deepEqual(art(o),rose);
  assert.deepEqual(art(original.blueprints.find(v=>v.id==='east-loft').objects.find(o=>o.id==='stairs')),rose);
  assert.notEqual(rose.texture,stone.texture);
  assert.notEqual(rose.alternate,stone.alternate);
  const edited=resolve(out,'city100-edited.rpgmap-project.json'),mapFile=resolve(out,'city100-edited.rpgmap');
  return withLocalGM({resources,headless:true},async b=>{
    await b.send('DOM.enable');
    await b.button('地图');
    await openProject(b,resolve(projectFile),original);
    await b.invoke((_,v)=>{
      const input=document.querySelector('.map-editor input[aria-label="地图版本"]');
      input.value=v;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    },version);
    await selectStair(b,objectId);
    await checkDrawing(b,old);
    await detailView(b,objectId);
    await screenshot(b,resolve(out,'editor-before.png'));
    await b.button('更换成套外观');
    await b.hit('dialog.map-prefabs[open] [data-kit="kit-stair-stone"]');
    await b.button('只替换外观');
    await waitFor(()=>b.evaluate('!document.querySelector("dialog.map-prefabs[open]")'),'apply stone set');
    await checkDrawing(b,changed);
    await b.button('撤销 (Ctrl+Z)');
    await checkDrawing(b,old);
    await b.button('重做 (Ctrl+Y)');
    await checkDrawing(b,changed);
    await screenshot(b,resolve(out,'editor-after.png'));
    const p=JSON.parse(await download(b,'保存工程','.rpgmap-project.json',edited));
    checkProject(p,original,objectId,stone);
    await waitFor(()=>b.evaluate('document.querySelector(".map-editor").textContent.includes("已保留最近保存的工程")'),'save');
    await b.button('关闭地图编辑');
    await openProject(b,edited,p);
    await selectStair(b,objectId);
    await checkDrawing(b,changed);
    const fingerprint=checkArchive(await download(b,'导出游玩包','.rpgmap',mapFile),p);
    assert.deepEqual(b.issues,[]);
    return {projectFile:edited,mapFile,chrome:b.version,objectId,version,fingerprint,rose,stone,
      changed:1,unchanged:17,undoRedo:true,reopened:true};
  });
}

export async function verifyCityEditor({resources,projectFile,out,prefix,manualId}) {
  assert.match(prefix,/^[\w.-]+$/);
  const original=JSON.parse(await readFile(projectFile,'utf8'));
  const {rose,stone}=await currentArt(resources);
  const items=stairs(original);
  assert.equal(original.id,'editor-p8-city100');
  assert.equal(items.length,18);
  if(manualId)assert.deepEqual(art(items.find(o=>o.id===manualId)),stone);
  const expected=items.map(o=>({...o,...(o.id===manualId?stone:rose)}));
  const saved=resolve(out,prefix+'-resaved.rpgmap-project.json');
  return withLocalGM({resources,headless:true},async b=>{
    await b.send('DOM.enable');
    await b.button('地图');
    await openProject(b,resolve(projectFile),original);
    const focus=manualId || items[0].id;
    await selectStair(b,focus);
    await detailView(b,focus,72);
    const lower=await checkDrawing(b,expected);
    await screenshot(b,resolve(out,prefix+'-1F.png'));
    await b.button('2F');
    const upper=await checkDrawing(b,expected,'alternate');
    await screenshot(b,resolve(out,prefix+'-2F.png'));
    const p=JSON.parse(await download(b,'保存工程','.rpgmap-project.json',saved));
    assert.ok(isDeepStrictEqual(p,original),'Saving wrote display changes into the project');
    assert.deepEqual(b.issues,[]);
    return {chrome:b.version,projectFile:saved,lower,upper,manualId,rose,stone,
      following:items.length-Number(!!manualId),protected:Number(!!manualId),unchanged:true};
  });
}
