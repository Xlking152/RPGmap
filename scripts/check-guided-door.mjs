// One synthetic GM copy per pass. The old world and the official map package
// are read-only inputs, never profiles or data directories for the running host.
import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,relative} from 'node:path';
import {parseArgs} from 'node:util';
import {inspectMapArchive,mapFileHash} from '../src/packages/map-archive.js';
import {editorMaterials} from '../deployment/local-server/map-materials.mjs';
import {withLocalGM,waitFor} from './p8-chrome.mjs';
import {pf1eRuleset} from '../src/rulesets/pf1e/index.js';
import {supportAt} from '../src/engine/support.js';
import {standingCheck} from '../src/interaction/standing.js';
import {deriveSceneState} from '../src/engine/state.js';
import {waitImages} from './p8-cases.mjs';
import {state} from './inn-lamp-controls.mjs';

export async function checkGuidedDoor(config) {
  const {sheet,seedDir,neighbors,observers,standby}=config;
  const slide=!!sheet.slide;
  const str={type:'string'};
  const {values:{resources,out,seed=seedDir,compare,original}}=
    parseArgs({options:{resources:str,out:str,seed:str,compare:str,original:{type:'boolean'}}});
  assert.ok(resources&&out&&(!original||compare),
    'node scripts/check-{fort-gate,temple-veil}.mjs --resources RESOURCES --out NEW_DIR [--seed OLD_P8_COPY] [--compare V440_REPORT.json [--original]]');
  const {mapId,version,objectId:id,pointMeters:center,floorId}=sheet;
  const control='[data-feature-control-id="'+id+'"]';
  const environment='button[data-main-tool="environment"]';
  const mode='[data-panel="environment"] select[name="mode"]';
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
  assert.deepEqual(fixture,config.receipt);
  const source=join('packages','maps',mapId,version,'package.rpgmap');
  const bytes=await readFile(join(seed,source)),archive=inspectMapArchive(bytes);
  const archiveSha256=mapFileHash(bytes);
  assert.equal(archiveSha256,config.archive);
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
    const [x,y,w,h]=sheet.rectMeters;
    const hole=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
    for(const k of ['navigation','vision'])assert.equal(door.capabilities[k].blockingHeightMeters,3);
    assert.deepEqual(door.geometry.points,hole);
    assert.deepEqual(door.capabilities.navigation.blockingPolygon,null);
    assert.deepEqual(door.capabilities.vision.polygon,hole);
    assert.deepEqual(result.attributed,legacy?[]:[id]);
    assert.equal(result.linkedLights,legacy?0:config.linkedLights);
    if(legacy)assert.equal(result.svgSha256,config.svg);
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
        const clip=el.closest('svg');
        const box=el.getBBox();
        parts.push({key:el.dataset.joinery,y:Number(el.getAttribute('y')),height:Number(el.getAttribute('height')),
          ...(node.dataset.doorLift||node.dataset.doorSlide?{box:[box.x,box.y,box.width,box.height]}:{}),
          clip:clip?.getAttribute('overflow'),ruin:root===ruin,visible:!!(rect.width&&rect.height)&&
          el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),transform:el.getAttribute('transform'),
          ...(data?{sha256:await hash(data[1])}:{path:new URL(src,location.href).pathname})});
      }
      const rubble=ruin?.querySelector('image:not([data-joinery])')?.getAttribute('href');
      const source=node.querySelector('image:not([data-joinery])');
      return {slide:node.dataset.doorSlide||null,source:source?.getAttribute('href')||null,state:a.interaction.stateForFeature(id),lift:node.dataset.doorLift||null,opening:node.dataset.openingState,
        rubble:rubble?new URL(rubble,location.href).pathname:null,ruin:!!ruin,
        skin:node.dataset.openingSkin||null,featureState:node.dataset.featureState,
        control:{hidden:button.hidden,label:button.getAttribute('aria-label'),state:button.dataset.controlState},
        neighbors:neighbors.map(key=>[key,a.interaction.stateForFeature(key)]),declared,parts};
    },id,control,neighbors);
    const broken=status==='broken',open=status==='open';
    assert.deepEqual([art.state.open,art.state.destroyed,art.opening,art.featureState,art.control.hidden],
      [open,broken,status,broken?'destroyed':'intact',broken]);
    if(!broken)assert.equal(art.control.state,status);
    assert.equal(art.lift,legacy||slide?null:'1');
    assert.equal(art.slide,legacy||!slide?null:'1');
    if(slide&&legacy&&!broken)assert.ok(art.source.endsWith('/'+sheet.original[status].archivePath));
    assert.equal(art.skin,broken?null:legacy?slide?null:'oak':'package');
    assert.deepEqual(art.declared,textures);
    const visible=art.parts.filter(p=>p.visible&&p.key!=='step');
    assert.equal(art.ruin,broken&&!cut);
    if(broken&&legacy&&!cut)assert.ok(art.rubble.endsWith('/l3_rubble_irregular_stone.webp'));
    else assert.equal(art.rubble,null);
    const intact=legacy?slide?[]:open?['leaf','leaf','sill']:['door']:['gate','guides'];
    assert.deepEqual(visible.map(p=>p.key).sort(),broken?legacy||cut?[]:['broken']:intact);
    for(const part of visible){
      assert.equal(part.ruin,broken);
      if(legacy)assert.ok(part.path.includes('/oak-'+part.key+'-'));
      else assert.equal(part.sha256,textures[({gate:'closed',guides:'open'})[part.key]||part.key]);
    }
    if(!legacy&&!broken){
      const gate=visible.find(part=>part.key==='gate');
      const guides=visible.find(part=>part.key==='guides');
      assert.equal(gate.clip,'hidden');
      assert.deepEqual(guides.box,[0,0,4.5,1.5]);
      assert.deepEqual(gate.box,[slide&&open?4.5:.375,!slide&&open?-1.5:0,3.75,1.5]);
      // Element.checkVisibility() does not account for the SVG viewport.
      gate.clippedOut=slide?gate.box[0]>=guides.box[2]:gate.box[1]+gate.box[3]<=0;
      assert.equal(gate.clippedOut,open);
      gate.visible=!gate.clippedOut;
    }
    for(const [name,s] of art.neighbors)assert.ok(s&&!s.damaged&&!s.destroyed,name);
    return art;
  }

  // Probe eleven parallel paths across the door, jambs and neighboring walls.
  // A drag keeps its initial height. It never asks the token to fly.
  async function movement(b,pass) {
    const rows=await b.invoke((a,[cx,cy],slide)=>[-3,-2.5,-2,-1.5,-.75,0,.75,1.5,2,2.5,3].map(d=>{
      const coordinate=(slide?cx:cy)+d;
      const point=s=>slide?{x:coordinate,y:cy+s*1.5}:{x:cx+s*1.5,y:coordinate};
      const inspect=s=>{
        const p=a.movementFast.inspectTokenPath('walker',[point(s)],{from:{...point(-s),elevationMeters:slide?0:3}});
        return p.valid?'ok':p.code;
      };
      return [coordinate,inspect(1),inspect(-1)];
    }),center,slide);
    for(const [axis,forward,reverse] of rows){
      const code=pass&&Math.abs(axis-center[slide?0:1])<=1.5?'ok':'path_blocked';
      assert.deepEqual([forward,reverse],[code,code],'Walk at '+axis);
    }
    return rows;
  }

  async function support(b) {
    const {map,scene}=await b.invoke(a=>{
      const {svg,createSvg,manifest,...map}=a.mapPackage;
      return {map,scene:a.world.getActiveScene()};
    });
    const derived=deriveSceneState(scene.sceneEvents);
    const canStand=standingCheck(map,scene,derived,floorId,1);
    return Object.values({...observers,standby}).map(([x,y,z])=>{
      const point={x,y,floorId,elevationMeters:z};
      assert.equal(supportAt(point,map,derived,floorId).elevationMeters,z);
      assert.equal(canStand(point),true);
      return [x,point.y,z];
    });
  }

  async function place(b,[x,y,z,dark]) {
    await b.invoke(async(a,x,y,elevationMeters,floorId,actorId)=>{
      const sceneId=a.world.getActiveScene().id;
      const token={id:actorId==='scout'?'scout':'walker',actorId,actorLink:false,x,y,floorId,placement:'map',
        showName:false,diameterMeters:1,elevationMeters,
        vision:{enabled:true,rangeOverrideMeters:null,overrideUserIds:[]}};
      await a.world.performOperations([{type:'token.upsert',payload:{sceneId,token}}]);
    },x,y,z,floorId,dark?'scout':'observer');
    const observer=dark?'scout':'walker';
    await waitFor(()=>b.invoke((a,x,y,id)=>{
      const p=a.renderer?.getVisualTokenPoint?.(id),t=a.tokens.get(id);
      return t?.x===x&&t.y===y&&(!p||p.x===x&&p.y===y);
    },x,y,observer),'observer settled',4000);
    return observer;
  }

  async function sight(b,label,pass) {
    const samples={},images={};
    for(const [side,point] of Object.entries(observers)){
      const [x,y,z,dark=false]=point;
      const token=await place(b,point);
      await b.invoke((a,id)=>a.vision.setSource(id),token);
      await waitFor(()=>b.invoke((a,x,y,z,dark)=>{
        const f=a.vision.getFeedbackState();
        return f?.rendered&&f.source.tokenId===(dark?'scout':'walker')&&f.source.x===x&&f.source.y===y&&
          f.source.elevationMeters===z&&f.source.senses.darkvision===dark;
      },x,y,z,dark),'completed vision at '+side,6500);
      await waitImages(b);
      const rays=await b.invoke((a,slide)=>{
        const c=document.querySelector('.rpgmap-vision-fog-perception'),ctx=c.getContext('2d');
        const ratio=c.width/a.map.getSize().x;
        const alpha=(x,y=15.75)=>{
          const p=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
          return ctx.getImageData(Math.floor(p.x*ratio),Math.floor(p.y*ratio),1,1).data[3];
        };
        const f=a.vision.getFeedbackState().source;
        const target=slide?{x:26.25,y:f.y>12.75?11.25:14.25}:{x:f.x>40?36.75:41.25,y:15.75};
        const path=a.movementFast.inspectTokenPath(f.tokenId,[target]);
        const sample=slide?{
          north:alpha(f.x,11.25),south:alpha(f.x,14.25),steps:alpha(f.x,9),across:alpha(target.x,target.y),
          walls:[21.75,30.75].map(x=>alpha(x,f.y>12.75?11.625:13.875))
        }:{bridge:alpha(36.75),ledge:alpha(38.25),fort:alpha(41.25)};
        return {eye:[f.x,f.y,f.elevationMeters],lighting:f.lighting,darkvision:f.senses.darkvision,
          ...sample,walk:path.valid?'ok':path.code};
      },slide);
      assert.deepEqual(rays.eye,[x,y,z]);
      assert.deepEqual([rays.lighting,rays.darkvision],[slide?'dark':'normal',dark]);
      // A level path from the sunken steps cannot end on a higher tile.
      assert.equal(rays.walk,z<0?'invalid_destination':pass?'ok':'path_blocked');
      if(slide){
        // In the dark temple use both a human and a goblin. Explored tiles can
        // retain faint memory behind the screen, never actual darkvision.
        assert.ok(pass?rays.across<220:rays.across>=240,side+' '+JSON.stringify(rays));
        assert.ok(rays.walls.every(v=>v>=240),side+' '+JSON.stringify(rays));
      }else{
        // Only the low bridge observer is below the closed gate.
        if(side==='bridge'&&!pass)assert.ok(rays.fort>=240,JSON.stringify(rays));
        else assert.equal(rays.fort,0);
        assert.equal(rays.bridge,0);
        if(side!=='bridge')assert.equal(rays.ledge,0);
      }
      samples[side]=rays;
      images[side]=await frame(b,label+'-from-'+side,...(slide?[320,320]:[384,240]),2);
      await b.invoke(a=>a.vision.setSource(null));
      await waitFor(()=>b.invoke(a=>!a.vision.getSource()),'restore GM view');
      if(slide)await place(b,dark?[standby[0]+2,standby[1],0,true]:standby);
    }
    await place(b,standby);
    return {samples,images};
  }

  async function frame(b,name,width=224,height=224,scale=4) {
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

  // Quantify visible art inside the actual opening, excluding
  // the adjacent beacons. For original mode compare the entire camera.
  async function comparePixels(b,label,detail,prior=null) {
    const previous=prior||expected.steps[label].detail;
    if(!prior)assert.equal(previous.file,detail.file);
    assert.deepEqual(previous.clip,detail.clip);
    const bytes=await readFile(join(prior?out:dirname(compare),previous.file));
    assert.equal(mapFileHash(bytes),previous.sha256);
    const now=await readFile(join(out,detail.file));
    const result=await b.invoke(async(_,images,slide)=>{
      const [before,after]=await Promise.all(images.map(async data=>{
        const image=await createImageBitmap(new Blob([Uint8Array.fromBase64(data)],{type:'image/png'}));
        if(image.width!==896||image.height!==896)throw Error('Wrong door framing');
        const ctx=new OffscreenCanvas(896,896).getContext('2d');
        ctx.drawImage(image,0,0);
        image.close();
        return ctx.getImageData(0,0,896,896).data;
      }));
      let changed=0,peak=0,door=0,aboveOne=0,aboveEight=0,sum=0;
      for(let i=0;i<before.length;i+=4){
        let delta=0;
        for(let c=i;c<i+4;c++)delta=Math.max(delta,Math.abs(before[c]-after[c]));
        if(!delta)continue;
        peak=Math.max(peak,delta);
        changed++;
        sum+=delta;
        if(delta>1)aboveOne++;
        if(delta>8)aboveEight++;
        const x=(i/4)%896,y=Math.floor(i/3584);
        const [w,h]=slide?[x,y]:[y,x];
        if(w>=160&&w<736&&h>=352&&h<544&&delta>8)door++;
      }
      return {changed,peak,door,aboveOne,aboveEight,mean:sum/(896*896)};
    },[bytes.toString('base64'),now.toString('base64')],slide);
    // On this host the legacy rubble alone produced a peak of 9 on one
    // pixel and a mean of 0.128 on reload. Check all pixels and also
    // require exact SVG, texture IDs, geometry and authority results.
    if(original||prior)assert.ok(result.peak<=12&&result.aboveEight<=8&&result.mean<=.35,
      label+' repeat pixels '+JSON.stringify(result));
    else if(label==='removed')assert.equal(result.door,0,'Whole removal should leave no door art');
    else assert.ok(result.door>500,label+' active door art is not visible '+JSON.stringify(result));
    return result;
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
    // A real click off centre avoids hitting the map's central toggle.
    await clickMap(b,...config.inspect);
    await waitFor(()=>b.invoke((a,id)=>a.getSelectedFeatureId()===id,id),'inspect door',4500);
    if(action==='damage')await b.hit('[data-feature-technical] summary');
    await waitImages(b);
    if(action==='damage')await b.screen(join(out,'damage-menu.png'));
    await b.hit('[data-interaction-action="'+action+'"]');
    if(action==='restore'){
      const target=await waitFor(()=>b.invoke(a=>{
        const p=a.environmentEditor.getPreview();
        return p?.event.type==='restore'&&p.changed.map(f=>[f.id,f.area]);
      }),'repair preview');
      assert.deepEqual(target,[[id,6.75]]);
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
    assert.deepEqual(preview.changed.map(f=>[f.id,f.whole,f.area]),[[id,true,6.75]]);
    assert.deepEqual(preview.precision.items.map(f=>[f.id,f.whole]),[[id,true]]);
    await waitImages(b);
    await b.screen(join(out,'remove-preview.png'));
    await b.button('确认修改');
    await waitFor(()=>b.invoke(a=>a.world.getActiveScene().sceneEvents.length===1&&!a.environmentEditor.getPreview()),'confirm damage');
    await exitTool(b);
    return preview;
  }

  async function toggle(b,open) {
    if(!legacy)await b.invoke((_,id,slide)=>{
      const node=document.querySelector('#map [data-feature-id="'+id+'"]');
      const grille=node.querySelector('[data-joinery="gate"]'),frame=node.querySelector('[data-joinery="guides"]');
      const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      const trace=window.gateTrace={reduced,positions:[],stable:true};
      function sample(){
        const {x,y,width,height}=grille.getBBox(),fixed=frame.getBBox();
        trace.stable &&= grille.isConnected && frame.isConnected && (slide?y===0:x===.375) && width===3.75 && height===1.5 &&
          fixed.x===0 && fixed.y===0 && fixed.width===4.5 && fixed.height===1.5;
        const pos=slide?x:y;
        if(trace.positions.at(-1)!==pos)trace.positions.push(pos);
        trace.next=requestAnimationFrame(sample);
      }
      sample();
    },id,slide);
    await b.hit(control);
    await b.mouse('mouseMoved',35,44);
    await waitFor(()=>b.invoke((a,id,open)=>a.world.getActiveScene().featureStates[id]?.open===open,id,open),
      open?'click to open':'click to close',4500);
    if(legacy)return;
    const [closed,opened]=slide?[.375,4.5]:[0,-1.5];
    const to=open?opened:closed;
    await waitFor(()=>b.invoke((_,to)=>window.gateTrace.positions.at(-1)===to,to),'gate motion',4500);
    const trace=await b.invoke(()=>{
      const trace=window.gateTrace;
      cancelAnimationFrame(trace.next);
      delete window.gateTrace;
      return {stable:trace.stable,reduced:trace.reduced,positions:trace.positions};
    });
    assert.ok(trace.stable,'The frame and dimensions must stay fixed during travel');
    assert.equal(trace.positions[0],open?closed:opened);
    assert.equal(trace.positions.length===2,trace.reduced);
    for(let i=1;i<trace.positions.length;i++)
      assert.ok((trace.positions[i]-trace.positions[i-1])*(to-trace.positions[0])>0);
    return trace;
  }

  async function run(b) {
    if(original)await b.enter({mapArt:'original'});
    const map=await metadata(b);
    const initial=await state(b);
    assert.deepEqual(initial.ref,{id:mapId,version});
    assert.deepEqual([initial.tokens,initial.events,initial.doors],[[],[],config.initial]);
    const lights=Object.fromEntries(initial.lights.map(l=>[l.id,l.state]));
    assert.deepEqual(lights,Object.fromEntries(config.lights));
    const standing=await support(b);
    const actor=pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-human-fighter-1',{id:'observer'});
    const actors=[actor];
    if(slide)actors.push(pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'scout'}));
    await b.invoke(async(a,actors)=>{await a.world.performOperations(actors.map(actor=>({type:'actor.upsert',payload:{actor}})));},actors);
    const triggers=()=>b.invoke(a=>a.world.getActiveScene().triggers||[]);
    const initialTriggers=await triggers();
    await place(b,standby);
    if(slide)await place(b,[standby[0]+2,standby[1],0,true]);
    await b.view(center,5);
    const placed=await state(b),steps={};
    const check=async(label,status)=>{
      const broken=status==='broken',open=status==='open';
      await b.mouse('mouseMoved',35,44);
      await waitImages(b);
      const s=await state(b);
      for(const key of ['world','scene','ref','lights','fields','history'])assert.deepEqual(s[key],initial[key],key);
      assert.deepEqual(s.tokens,placed.tokens);
      assert.deepEqual(s.doors,label==='closed'?config.initial:{[id]:{open}});
      assert.deepEqual(await triggers(),initialTriggers);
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
        assert.deepEqual(repair.anchors.map(f=>[f.id,f.work.areaMeters2]),[[id,6.75]]);
        assert.deepEqual(repair.lightIds,[]);
      }
      const art=await artwork(b,status,cut);
      if(label!=='closed')assert.deepEqual(art.neighbors,steps.closed.art.neighbors);
      const paths=await movement(b,open||broken);
      await b.screen(join(out,label+'-gm.png'));
      // The real environment tool hides the centered button. No DOM edits or
      // replacement screenshots, and no preview is created by framing the door.
      await enterTool(b);
      const detail=await frame(b,label+'-detail');
      const pixels=expected?await comparePixels(b,label,detail):null;
      await exitTool(b);
      const {samples,images}=await sight(b,label,open||broken);
      const rules={doors:s.doors,lightsSha256:digest(s.lights),...(slide&&{triggersSha256:digest(initialTriggers)}),
        state:art.state,control:art.control,neighbors:art.neighbors,paths,samples};
      if(expected)assert.deepEqual(rules,expected.steps[label].rules,label+' vs v4.4.0');
      assert.deepEqual(await state(b),s);
      const events=s.events.map(({type,objectIds,precision})=>({type,targets:precision||objectIds}));
      if(expected)assert.deepEqual(events,expected.steps[label].events);
      steps[label]={rules,events,art,detail,pixels,images};
      console.log(label,status,'alpha',slide?Object.values(samples).map(s=>s.across):[samples.bridge.fort,samples.ledge.fort,samples.fort.bridge]);
    };
    await check('closed','closed');
    const up=await toggle(b,true);
    await check('open','open');
    const down=await toggle(b,false);
    await check('reclosed','closed');
    // An environment cut intentionally removes the object without rubble.
    // Undo it before the distinct object-damage and repair operations.
    const beforeCut=await state(b),preview=await remove(b);
    await check('removed','broken');
    await enterTool(b);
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
      map,fixture,archiveSha256,textures,lights,standing,preview,steps,motion:slide?{open:up,close:down}:{up,down},issues:b.issues};
  }

  const result=await withLocalGM({resources,sampleData:seed,headless:true,width:1720,height:1040},run);
  assert.deepEqual(await receipt(seed),fixture);
  await write('report.json',JSON.stringify(result,null,2)+'\n');
  console.log(result.view,'OK. Input P8 fixture unchanged.');
}
