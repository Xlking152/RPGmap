// One synthetic GM copy per pass. The old world and the official map package
// are read-only inputs, never profiles or data directories for the running host.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,relative} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {inspectMapArchive,mapFileHash} from '../src/packages/map-archive.js';
import {editorMaterials} from '../deployment/local-server/map-materials.mjs';
import {withLocalGM,waitFor} from './p8-chrome.mjs';
import {placeActors,waitImages} from './p8-cases.mjs';
import {state} from './inn-lamp-controls.mjs';
import sheet from '../素材库/密室石门.json' with {type:'json'};

const str={type:'string'};
const {values:{resources,out,seed='output/v441-p2-iron-1230/probe-seed-1244/seed-dungeon',compare,original}}=
  parseArgs({options:{resources:str,out:str,seed:str,compare:str,original:{type:'boolean'}}});
assert.ok(resources&&out&&(!original||compare),
  'node scripts/check-dungeon-door.mjs --resources RESOURCES --out NEW_DIR [--seed OLD_P8_DUNGEON] [--compare V440_REPORT.json [--original]]');
const {mapId,version,objectId:id,pointMeters:center,floorId}=sheet;
const control='[data-feature-control-id="'+id+'"]';
const eyes=[[24.6,17],[36.6,17]];
const environment='button[data-main-tool="environment"]';
const mode='[data-panel="environment"] select[name="mode"]';
const neighbors=[sheet.hostFeatureId,'dungeon-pillar-2','dungeon-secret-desk','dungeon-secret-bookshelf',
  'dungeon-secret-chest','dungeon-candelabra-ne','dungeon-candelabra-secret'];
const legacy=!compare||!!original;
const expected=compare&&JSON.parse(await readFile(compare,'utf8'));
if(expected)assert.equal(expected.view,'v440');
const digest=value=>mapFileHash(Buffer.from(JSON.stringify(value)));
const write=(file,data)=>writeFile(join(out,file),data,{flag:'wx'});

async function receipt(root) {
  const files=[];
  for(const item of await readdir(root,{recursive:true,withFileTypes:true})){
    if(item.isDirectory())continue;
    assert.ok(item.isFile(),'Unexpected link in synthetic P8 sample');
    const path=join(item.parentPath,item.name);
    files.push([relative(root,path).replaceAll('\\','/'),mapFileHash(await readFile(path))]);
  }
  return {files:files.length,sha256:digest(files.sort())};
}
const fixture=await receipt(seed);
assert.deepEqual(fixture,{files:44,sha256:'3e943a29c8c8adfd65fc55580c33e2477f9587652992eff2faa2832bb2fbdc66'});
const source=join('packages','maps',mapId,version,'package.rpgmap');
const bytes=await readFile(join(seed,source)),archive=inspectMapArchive(bytes);
const archiveSha256=mapFileHash(bytes);
assert.equal(archiveSha256,'2f7bd09fd36ff1fbd43ef4659b1c74ad2333d382d1a8e85b7d338553a90cfc93');
if(expected){
  assert.equal(expected.archiveSha256,archiveSha256);
  assert.deepEqual(expected.fixture,fixture);
}
assert.deepEqual([archive.data.id,archive.data.version,archive.fingerprint],[mapId,version,sheet.fingerprint]);
for(const {archivePath,sha256} of [sheet.original.closed,sheet.original.open])
  assert.equal(mapFileHash(archive.files.get(archivePath)),sha256);
const textures={};
if(!legacy)for(const [key,assetId] of Object.entries(sheet.states)){
  const image=await editorMaterials(assetId);
  assert.deepEqual([image.width,image.height],sheet.pixels[key]);
  textures[key]=mapFileHash(Buffer.from(image.data,'base64'));
  assert.equal(image.id,'img-'+textures[key]);
}
await mkdir(out,{recursive:true});
assert.deepEqual(await readdir(out),[],'Choose a new output directory');

async function metadata(b) {
  const result=await b.invoke(async(a,id,neighbors)=>{
    const {id:mapId,version,fingerprint}=a.mapPackage;
    const response=await fetch('/api/packages/maps/'+mapId+'/'+version+location.search,{cache:'no-store'});
    if(!response.ok)throw Error('Map response '+response.status);
    const {svg,...data}=await response.json();
    const hash=async text=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toHex();
    const root=new DOMParser().parseFromString(svg,'image/svg+xml');
    return {mapId,version,fingerprint,original:new URLSearchParams(location.search).get('mapArt')==='original',
      svgSha256:await hash(svg),dataSha256:await hash(JSON.stringify(data)),
      door:data.features.find(f=>f.id===id),neighbors:data.features.filter(f=>neighbors.includes(f.id)).map(f=>f.id),
      attributed:[...root.querySelectorAll('[data-door-closed]')].map(el=>el.dataset.featureId),
      linkedLights:root.querySelectorAll('[data-lamp-for]').length};
  },id,neighbors);
  assert.deepEqual([result.mapId,result.version,result.fingerprint,result.original],[mapId,version,sheet.fingerprint,!!original]);
  assert.deepEqual(result.neighbors.toSorted(),neighbors.toSorted());
  const {door}=result;
  assert.deepEqual(door.center,center);
  assert.deepEqual(door.destructible,{enabled:true,maxHp:40,material:'wood'});
  assert.equal(door.interaction.hostFeatureId,sheet.hostFeatureId);
  const hole=[[30,15.5],[31.2,15.5],[31.2,18.5],[30,18.5]];
  assert.deepEqual(door.capabilities.navigation.blockingPolygon,hole);
  assert.deepEqual(door.capabilities.vision.polygon,hole);
  assert.deepEqual(result.attributed,legacy?[]:[id]);
  assert.equal(result.linkedLights,legacy?0:5);
  if(legacy)assert.equal(result.svgSha256,'9306727ac91f87afc7488d0e65d2df8665dd87478058878fd41b610109f55967');
  if(expected)assert.equal(result.dataSha256,expected.map.dataSha256,'Map data outside the SVG changed');
  return result;
}

async function artwork(b,status,cut) {
  const art=await b.invoke(async(a,id,control,neighbors)=>{
    const node=document.querySelector('#map [data-feature-id="'+id+'"]');
    const ruin=document.querySelector('#map [data-ruin-for="'+id+'"]');
    const button=document.querySelector(control);
    const hash=async data=>new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.fromBase64(data))).toHex();
    const declared={};
    for(const key of ['closed','open','leaf','broken']){
      const value=node.getAttribute('data-door-'+key);
      if(value!==null)declared[key]=await hash(value);
    }
    const parts=[];
    for(const root of [node,ruin].filter(Boolean))for(const el of root.querySelectorAll('[data-joinery]')){
      const src=el.getAttribute('href');
      const data=src.match(/^data:image\/webp;base64,(.+)$/);
      const rect=el.getBoundingClientRect();
      parts.push({key:el.dataset.joinery,ruin:root===ruin,visible:!!(rect.width&&rect.height)&&
        el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),transform:el.getAttribute('transform'),
        ...(data?{sha256:await hash(data[1])}:{path:new URL(src,location.href).pathname})});
    }
    const rubble=ruin?.querySelector('image:not([data-joinery])')?.getAttribute('href');
    return {state:a.interaction.stateForFeature(id),opening:node.dataset.openingState,
      rubble:rubble?new URL(rubble,location.href).pathname:null,ruin:!!ruin,
      skin:node.dataset.openingSkin||null,featureState:node.dataset.featureState,
      control:{hidden:button.hidden,label:button.getAttribute('aria-label'),state:button.dataset.controlState},
      neighbors:neighbors.map(key=>[key,a.interaction.stateForFeature(key)]),declared,parts};
  },id,control,neighbors);
  const broken=status==='broken',open=status==='open';
  assert.deepEqual([art.state.open,art.state.destroyed,art.opening,art.featureState,art.control.hidden],
    [open,broken,status,broken?'destroyed':'intact',broken]);
  if(!broken)assert.equal(art.control.state,status);
  assert.equal(art.skin,broken?null:legacy?'oak':'package');
  assert.deepEqual(art.declared,textures);
  const visible=art.parts.filter(p=>p.visible&&p.key!=='step');
  assert.equal(art.ruin,broken&&!cut);
  if(broken&&legacy&&!cut)assert.ok(art.rubble.endsWith('/l3_rubble_irregular_stone.webp'));
  else assert.equal(art.rubble,null);
  assert.deepEqual(visible.map(p=>p.key),broken?legacy||cut?[]:['broken']:open?['sill','leaf','leaf']:['door']);
  for(const part of visible){
    assert.equal(part.ruin,broken);
    if(legacy)assert.ok(part.path.includes('/oak-'+part.key+'-'));
    else assert.equal(part.sha256,textures[({door:'closed',sill:'open'})[part.key]||part.key]);
  }
  if(open)assert.notEqual(visible[1].transform,visible[2].transform);
  for(const [name,s] of art.neighbors)assert.ok(s&&!s.damaged&&!s.destroyed,name);
  return art;
}

async function movement(b,pass) {
  // The client uses the movement authority with the actual GM world, door
  // state and precision event. Probe both sides, wall and near-jamb routes.
  const rows=await b.invoke(a=>[14.5,15.25,15.75,16.25,17,17.75,18.25,18.75,19.5].map(y=>{
    function inspect(i,x,to) {
      const result=a.movementFast.inspectTokenPath('eye-'+i,[{x:to,y,elevationMeters:0}],{from:{x,y,elevationMeters:0}});
      return result.valid?'ok':result.code;
    }
    return [y,inspect(0,28.8,32.4),inspect(1,32.4,28.8)];
  }));
  for(const [y,east,west] of rows){
    const code=pass&&Math.abs(y-17)<=.75?'ok':'path_blocked';
    assert.deepEqual([east,west],[code,code],'Movement at y='+y);
  }
  return rows;
}

async function frame(b,name,width=192,height=192,scale=4) {
  const clip=await b.invoke((a,[x,y],width,height,scale)=>{
    if(a.map.getZoom()!==5||a.mapPackage.metersPerUnit!==1)throw Error('Unexpected scale');
    const r=a.map.getContainer().getBoundingClientRect(),p=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    return {x:Math.round(r.x+p.x-width/2),y:Math.round(r.y+p.y-height/2),width,height,scale};
  },center,width,height,scale);
  const {data}=await b.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip});
  const bytes=Buffer.from(data,'base64'),file=name+'.png';
  await write(file,bytes);
  return {file,sha256:mapFileHash(bytes),clip};
}

// Quantify visible art inside the actual 1 m x 3 m doorway, excluding
// the nearby candelabra. For original mode compare the entire camera.
async function comparePixels(b,label,detail,prior=null) {
  const previous=prior||expected.steps[label].detail;
  if(!prior)assert.equal(previous.file,detail.file);
  assert.deepEqual(previous.clip,detail.clip);
  const bytes=await readFile(join(prior?out:dirname(compare),previous.file));
  assert.equal(mapFileHash(bytes),previous.sha256);
  const now=await readFile(join(out,detail.file));
  const result=await b.invoke(async(_,images)=>{
    const [before,after]=await Promise.all(images.map(async data=>{
      const image=await createImageBitmap(new Blob([Uint8Array.fromBase64(data)],{type:'image/png'}));
      if(image.width!==800||image.height!==800)throw Error('Wrong door framing');
      const ctx=new OffscreenCanvas(800,800).getContext('2d');
      ctx.drawImage(image,0,0);
      image.close();
      return ctx.getImageData(0,0,800,800).data;
    }));
    let changed=0,peak=0,door=0,aboveOne=0;
    for(let i=0;i<before.length;i+=4){
      let delta=0;
      for(let c=i;c<i+4;c++)delta=Math.max(delta,Math.abs(before[c]-after[c]));
      if(!delta)continue;
      peak=Math.max(peak,delta);
      changed++;
      if(delta>1)aboveOne++;
      const x=(i/4)%800,y=Math.floor(i/3200);
      if(x>=320&&x<480&&y>=160&&y<640&&delta>8)door++;
    }
    return {changed,peak,door,aboveOne};
  },[bytes.toString('base64'),now.toString('base64')]);
  // Two independent v4.4.0 Chrome sessions can differ by 1–3 channel
  // values across the floor. The full SVG and game rules must still match.
  if(original||prior)assert.ok(result.peak<=3&&result.aboveOne<=2500,label+' repeat pixels '+JSON.stringify(result));
  else if(label==='removed')assert.equal(result.door,0,'Whole removal should leave no door art');
  else assert.ok(result.door>500,label+' active door art is not visible '+JSON.stringify(result));
  return result;
}

async function sight(b,index,pass,label) {
  // Both P8 goblin observers have darkvision. Sample the actual completed
  // perception frame, not explored terrain or a synthetic geometric mask.
  const eye='eye-'+index;
  await b.invoke((a,eye)=>a.vision.setSource(eye),eye);
  await waitFor(()=>b.invoke((a,eye)=>{
    const f=a.vision.getFeedbackState();
    return f?.rendered&&f.source.tokenId===eye&&a.vision.getSource()===eye;
  },eye),'vision feedback for '+eye,6500);
  await waitImages(b);
  const result=await b.invoke((a,i,[farX])=>{
    const canvas=document.querySelector('.rpgmap-vision-fog-perception'),ctx=canvas.getContext('2d');
    const ratio=canvas.width/a.map.getSize().x;
    const alpha=(x,y)=>{
      const p=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
      return ctx.getImageData(Math.floor(p.x*ratio),Math.floor(p.y*ratio),1,1).data[3];
    };
    const source=a.vision.getFeedbackState().source;
    const x=i?28.7:32.5;
    return {eye:[source.x,source.y],lighting:source.lighting,darkvision:source.senses.darkvision,
      own:alpha(i?32.5:28.7,17),through:alpha(x,17),far:alpha(farX,17),
      walls:[alpha(x,14.5),alpha(x,19.5)]};
  },index,eyes[1-index]);
  assert.deepEqual(result.eye,eyes[index]);
  assert.equal(result.lighting,'dark');
  assert.ok(result.darkvision&&result.own<=12);
  assert.deepEqual(result.walls,[255,255]);
  for(const alpha of [result.through,result.far])assert.ok(pass?alpha<=12:alpha===255,JSON.stringify(result));
  const image=await frame(b,label+'-from-'+(index?'east':'west'),544,288,2);
  await b.invoke(a=>a.vision.setSource(null));
  await waitFor(()=>b.invoke(a=>!a.vision.getSource()),'restore GM vision');
  // Own-side alpha is a calibration point. Save it with the capture and
  // compare the unobstructed / blocked rays themselves as exact values.
  const {own,...rays}=result;
  return {result:rays,image:{...image,ownAlpha:own}};
}

async function enterTool(b) {
  await b.hit(environment);
  await waitFor(()=>b.invoke((_,mode,control)=>{
    const select=document.querySelector(mode),button=document.querySelector(control);
    return !!select?.getClientRects().length&&(button.hidden||getComputedStyle(button).visibility==='hidden');
  },mode,control),'GM environment tool',4500);
  await b.mouse('mouseMoved',35,44);
  await waitImages(b);
}
async function exitTool(b) {
  await b.button('退出');
  await waitFor(()=>b.invoke((_,mode)=>!document.querySelector(mode)?.getClientRects().length,mode),'leave environment',4500);
  await waitImages(b);
}

async function clickMap(b,x,y) {
  const point=await b.invoke((a,x,y)=>{
    const r=a.map.getContainer().getBoundingClientRect(),p=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    return [r.x+p.x,r.y+p.y];
  },x,y);
  await b.click(...point);
}

async function inspectDoor(b,action) {
  // A real click on the upper half avoids hitting the map's central toggle.
  await clickMap(b,30.6,16.2);
  await waitFor(()=>b.invoke((a,id)=>a.getSelectedFeatureId()===id,id),'inspect door',4500);
  if(action==='damage')await b.hit('[data-feature-technical] summary');
  await waitImages(b);
  await b.screen(join(out,action+'-menu.png'));
  await b.hit('[data-interaction-action="'+action+'"]');
  if(action==='restore'){
    const target=await waitFor(()=>b.invoke(a=>{
      const p=a.environmentEditor.getPreview();
      return p?.event.type==='restore'&&p.changed.map(f=>[f.id,f.area]);
    }),'repair preview');
    assert.deepEqual(target,[[id,3]]);
    await waitImages(b);
    await b.screen(join(out,'restore-preview.png'));
    await b.button('确认修复');
    await waitFor(()=>b.invoke(a=>a.world.getActiveScene().sceneEvents.length===2&&!a.environmentEditor.getPreview()),'confirm repair');
    await exitTool(b);
  }else await waitFor(()=>b.invoke(a=>a.world.getActiveScene().sceneEvents.length===1),'whole door damage');
  // Check the immediate live result first. Re-enter with the same GM to
  // clear selection highlights and the repair preview's automatic zoom.
  await waitImages(b);
  const live=await artwork(b,action==='damage'?'broken':'closed',false);
  await b.screen(join(out,action+'-immediate.png'));
  const saved=await state(b);
  await b.enter(original?{mapArt:'original'}:{});
  await b.view(center,5);
  assert.deepEqual(await state(b),saved);
  return live;
}

async function remove(b) {
  await enterTool(b);
  const distance=await b.invoke((_,mode)=>{
    const select=document.querySelector(mode);
    select.scrollIntoView({block:'nearest'});
    select.focus();
    const index=[...select.options].findIndex(option=>option.value==='remove');
    if(index===-1)throw Error('Missing whole-object removal tool');
    return index-select.selectedIndex;
  },mode);
  const key=distance>0?'ArrowDown':'ArrowUp';
  for(let n=0;n<Math.abs(distance);n++)for(const type of ['keyDown','keyUp'])
    await b.send('Input.dispatchKeyEvent',{type,key,code:key,windowsVirtualKeyCode:distance>0?40:38});
  await waitFor(()=>b.invoke((_,mode)=>document.querySelector(mode).value==='remove',mode),'select whole-object removal');
  await clickMap(b,...center);
  const preview=await waitFor(()=>b.invoke(a=>{
    const p=a.environmentEditor.getPreview();
    return p?.picked?{picked:p.picked,changed:p.changed,precision:p.event.precision}:null;
  }),'door damage preview',4500);
  assert.equal(preview.picked,id);
  assert.deepEqual(preview.changed.map(f=>[f.id,f.whole,f.area]),[[id,true,3]]);
  assert.deepEqual(preview.precision.items.map(f=>[f.id,f.whole]),[[id,true]]);
  await waitImages(b);
  await b.screen(join(out,'remove-preview.png'));
  await b.button('确认修改');
  await waitFor(()=>b.invoke(a=>a.world.getActiveScene().sceneEvents.length===1&&!a.environmentEditor.getPreview()),'confirm damage');
  await exitTool(b);
  return preview;
}

async function toggle(b,open) {
  await b.hit(control);
  await b.mouse('mouseMoved',35,44);
  await waitFor(()=>b.invoke((a,id,open)=>a.world.getActiveScene().featureStates[id]?.open===open,id,open),
    open?'click to open':'click to close',4500);
}

async function run(b) {
  if(original)await b.enter({mapArt:'original'});
  const map=await metadata(b);
  const initial=await state(b);
  assert.deepEqual(initial.ref,{id:mapId,version});
  assert.deepEqual([initial.tokens,initial.events,initial.doors],[[],[],{}]);
  const lights=Object.fromEntries(initial.lights.map(l=>[l.id,l.state]));
  assert.deepEqual(lights,{'dungeon-torch-mouth':'extinguished','dungeon-torch-hall-nw':'extinguished',
    'dungeon-torch-hall-ne':'lit','dungeon-torch-west-wing':'lit','dungeon-torch-secret':'lit'});
  await placeActors(b,eyes,{id:'eye',floorId});
  await b.view(center,5);
  const placed=await state(b),steps={};
  const check=async(label,status)=>{
    const broken=status==='broken',open=status==='open';
    await b.mouse('mouseMoved',35,44);
    await waitImages(b);
    const s=await state(b);
    for(const key of ['world','scene','ref','lights','fields','history'])assert.deepEqual(s[key],initial[key],key);
    assert.deepEqual(s.tokens,placed.tokens);
    assert.deepEqual(s.doors,label==='closed'?{}:{[id]:{open}});
    const cut=label==='removed',repaired=label==='restored';
    assert.equal(s.events.length,repaired?2:broken?1:0);
    const [event,repair]=s.events;
    if(cut){
      assert.equal(event.type,'damage');
      assert.deepEqual(event.precision.items.map(f=>[f.id,f.whole]),[[id,true]]);
      assert.deepEqual(event.destroyedLightIds,[]);
    }else if(event){
      assert.deepEqual([event.type,event.objectIds,event.clipHits],['damage',[id],[]]);
    }
    if(repair){
      assert.equal(repair.type,'restore');
      assert.deepEqual(repair.precision.items.map(f=>f.id),[id]);
      assert.deepEqual(repair.anchors.map(f=>[f.id,f.work.areaMeters2]),[[id,3]]);
      assert.deepEqual(repair.lightIds,[]);
    }
    const art=await artwork(b,status,cut);
    if(label!=='closed')assert.deepEqual(art.neighbors,steps.closed.art.neighbors);
    const paths=await movement(b,open||broken);
    await b.screen(join(out,label+'-gm.png'));
    // The real environment tool hides the centered button. No DOM edits or
    // replacement screenshots, and no preview is created by framing the door.
    await enterTool(b);
    const closeup=await frame(b,label);
    const detail=await frame(b,label+'-detail',160,160,5);
    const pixels=expected?await comparePixels(b,label,detail):null;
    await exitTool(b);
    const west=await sight(b,0,open||broken,label),east=await sight(b,1,open||broken,label);
    const rules={doors:s.doors,lightsSha256:digest(s.lights),
      state:art.state,control:art.control,neighbors:art.neighbors,paths,west:west.result,east:east.result};
    if(expected)assert.deepEqual(rules,expected.steps[label].rules,label+' vs v4.4.0');
    assert.deepEqual(await state(b),s);
    const events=s.events.map(({type,objectIds,precision})=>({type,targets:precision||objectIds}));
    if(expected)assert.deepEqual(events,expected.steps[label].events);
    steps[label]={rules,events,art,closeup,detail,pixels,fromWest:west.image,fromEast:east.image};
    console.log(label,status,'through door W/E',west.result.through,east.result.through,closeup.sha256);
  };
  await check('closed','closed');
  await toggle(b,true);
  await check('open','open');
  await toggle(b,false);
  await check('reclosed','closed');
  // An environment cut intentionally removes the object without rubble.
  // Undo it before the distinct object-damage and repair operations.
  const beforeCut=await state(b),preview=await remove(b);
  await check('removed','broken');
  await enterTool(b);
  await b.screen(join(out,'undo-menu.png'));
  await b.button('撤销上次环境修改');
  await waitFor(()=>b.invoke(a=>!a.world.getActiveScene().sceneEvents.length),'undo removal');
  await exitTool(b);
  assert.deepEqual(await state(b),beforeCut);
  const destroyed=await inspectDoor(b,'damage');
  await check('broken','broken');
  assert.deepEqual(destroyed,steps.broken.art);
  const beforeRestart=await state(b);
  await b.restartHost();
  if(original)await b.enter({mapArt:'original'});
  await b.view(center,5);
  assert.deepEqual(await state(b),beforeRestart);
  assert.deepEqual(await metadata(b),map);
  await check('restarted','broken');
  const repaired=await inspectDoor(b,'restore');
  await check('restored','closed');
  assert.deepEqual(repaired,steps.restored.art);
  assert.deepEqual(steps.broken.rules,steps.restarted.rules);
  assert.deepEqual(steps.reclosed.rules,steps.restored.rules);
  for(const [previous,next] of [['closed','reclosed'],['broken','restarted'],['closed','restored']])
    steps[next].repeat=await comparePixels(b,next,steps[next].detail,steps[previous].detail);
  assert.equal(mapFileHash(await readFile(join(b.root,'data',source))),archiveSha256);
  assert.deepEqual(b.issues,[]);
  return {chrome:b.version,headless:b.headless,view:original?'original':compare?'current':'v440',
    map,fixture,archiveSha256,textures,lights,preview,steps,issues:b.issues};
}

const result=await withLocalGM({resources,sampleData:seed,headless:true,width:1720,height:1040},run);
assert.deepEqual(await receipt(seed),fixture);
await write('report.json',JSON.stringify(result,null,2)+'\n');
console.log(result.view,'OK. Input P8 fixture unchanged.');
