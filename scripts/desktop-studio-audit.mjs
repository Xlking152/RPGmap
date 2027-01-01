// Expected content is pinned independently of the registry and packaging code.
// Six M7 scenes and the reviewed city and inn material revisions.
import assert from 'node:assert/strict';
import {inspectCityRoads} from './city-road-materials.mjs';
import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {inspectMapArchive,mapArchiveAssetUrl} from '../src/packages/map-archive.js';

export const targets = [
  ["m7-layout-capital","0.4.1","北宋兰州城","4d03471c5d59035079a9de912e506017ca1d3a2393fd5739eb5d6646527be946"],
  ["frontier-tavern-inn","1.3.1","边境酒馆旅店","1fbcb573a583d0dbca04f4b9c20c7690496400dd0f05a5254c8b026f33019cd6"],
  ["forest-ambush-bridge","1.2.0","林间溪桥伏击战","598c329b61f9cc323de03a7bb772925fb9921171d3279b06a09bfc2c3d1c36b4"],
  ["ancient-ruins-camp","1.2.0","荒野古遗迹营地","49066325704a2b4fa6535b837f0b7b6f446b24b431c2244c2eee08c006ce46f7"],
  ["cave-entrance-dungeon","1.2.0","石砌地牢墓穴","8702fb6730ad223922346df0093100c7b10f541e330fa25e6670b74f4afe8a9e"],
  ["harbor-warehouse","1.2.0","港口仓库","1ad0c8ea5da9b0e43a9eb0e6baac03c7a75ad776e9bc167783a1167533a3d2f9"],
  ["mountain-pass-fort","1.2.0","山隘哨堡","753484874178a1fc0b12a5785a8bcb8e7395ced63c0fbed8535e5fe7fbcd96e7"],
  ["underground-temple","1.2.0","地下神殿","2a57721dfd7c6215fc4650f7d7d48bacfd0cbbd0a3a22f73881d077c9e95c308"]
];
const digest = bytes=>createHash('sha256').update(bytes).digest('hex');
const call = (client,fn,...args)=>client.evaluate('('+fn+')(document.querySelector("#app")?.rpgMapApp,...'+JSON.stringify(args)+')');

export function verifySelection(selection) {
  assert.deepEqual(selection.slice().sort(),targets.map(([id,version])=>id+'@'+version).sort());
}

export async function verifyContent(client,dir,[id,version,,fingerprint]) {
  const bytes=await readFile(join(dir,id+'-'+version+'.rpgmap'));
  const {manifest, fingerprint:actual}=inspectMapArchive(bytes);
  assert.equal(actual,fingerprint,id);
  const assets=manifest.files.filter(f=>f.path.startsWith('assets/')).map(f=>[mapArchiveAssetUrl({id,version},f.path),f.sha256]);
  const result=await call(client,async (a,assets)=>{
    const scene=a.world.getActiveScene();
    const rendered=new Set([...document.querySelectorAll('.leaflet-pane image')].map(n=>n.href.baseVal).filter(p=>p.startsWith('/api/packages/maps/')));
    const loaded=new Set(performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname));
    const sample=[...rendered].filter(p=>loaded.has(p));
    const failures=[...rendered].filter(p=>!assets.some(([url])=>p===url));
    let cursor=0;
    async function check() {
      while(cursor<assets.length) {
        const [url,expected]=assets[cursor++];
        // A fresh fetch alone could hide stale bytes served to the scene.
        for (const cache of sample.includes(url) ? ['force-cache','no-store'] : ['no-store']) {
          const response=await fetch(url,{cache});
          const data=await response.arrayBuffer();
          const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
          if(!response.ok||sha!==expected)failures.push(cache+' '+url);
        }
      }
    }
    await Promise.all(Array.from({length:5},check));
    return {id:scene.mapPackage.id,version:scene.mapPackage.version,scene:scene.id,rendered:rendered.size,loaded:sample.length,cacheCompared:sample.length,assets:assets.length,failures};
  },assets);
  assert.equal(result.id,id);
  assert.equal(result.version,version);
  assert.deepEqual(result.failures,[]);
  assert.ok(result.assets&&result.loaded>0,id+' needs rendered images fetched from the installed map');
  return {...result,fingerprint,sha256:digest(bytes)};
}

export async function exercise(client,id) {
  if(id==='m7-layout-capital'){
    const route=await call(client,async a=>{
      const sceneId=a.world.getActiveScene().id;
      const tokenId='studio-token',actorId='studio-actor';
      const point=()=>{const t=a.tokens.list().find(t=>t.id===tokenId);return [a.world.getActiveScene().id,t.x,t.y]};
      const outside=point();
      const destination={x:3399.75,y:2403.75};
      const blocked=!a.movementFast.inspectTokenMove(tokenId,destination).valid;
      const combat={id:'studio-fight',state:'active',round:1,turnIndex:0,
        combatants:[{id:'studio-turn',tokenId,actorId,initiative:18,order:0}]};
      await a.world.performOperations([{type:'scene.door.use',payload:{sceneId,featureId:'residence-17-gate',action:'open'}},
        {type:'combat.replace',payload:{combatSystem:{schemaVersion:1,combat}}}]);
      const movement=await a.movementFast.moveTokenTo(tokenId,destination);
      return {blocked,outside,inside:point(),combat:a.combat.getCombat()?.state,reason:movement?.reason};
    });
    assert.ok(route.blocked,JSON.stringify(route));
    assert.deepEqual(route.outside.slice(1),[3399.75,2409.75]);
    assert.equal(route.combat,'active');
    assert.deepEqual(route.inside,[route.outside[0],3399.75,2403.75],JSON.stringify(route));
    return route;
  }
  if(id==='frontier-tavern-inn'){
    await call(client,a=>a.world.performOperations([{type:'light.update',payload:{
      sceneId:a.world.getActiveScene().id,lightIds:['tavern-1f-hearth-light'],patch:{state:'extinguished'}
    }}]).then(()=>true));
  }
}

export async function detail(client,id,after) {
  const samples=id==='m7-layout-capital'?['80d7aac377','bazaar-freight']:id==='frontier-tavern-inn'?[after?'ccb54f42b1':'l4_tavern_hearth_stone.webp']:[];
  const frames=[];
  for(const sample of samples) {
    const visible=await call(client,async(a,key)=>{
      a.floors.setRoofMode('reveal-interior');
      const find=()=>[...document.querySelectorAll('.leaflet-pane image')].find(i=>i.href.baseVal.includes(key));
      const [x,y]=key==='80d7aac377'?[3080,2061]:key==='bazaar-freight'?[3151,1904]:[19.6,8];
      a.map.setView([a.mapPackage.height-y,x],5,{animate:false});
      await new Promise(ok=>setTimeout(ok,550));
      const node=find();
      if(!node) throw Error('Missing '+key);
      const box=node.getBBox();
      const screen=new DOMPoint(box.x+box.width/2,box.y+box.height/2).matrixTransform(node.getScreenCTM());
      const rect=a.map.getContainer().getBoundingClientRect();
      const center=a.map.containerPointToLatLng([screen.x-rect.x,screen.y-rect.y]);
      a.map.setView(center,5,{animate:false});
      await new Promise(ok=>setTimeout(ok,450));
      const image=find(),b=image?.getBoundingClientRect();
      if(!image||!b?.width||!b.height)return false;
      for(let p=image;p&&p!==document.body;p=p.parentElement){
        const style=getComputedStyle(p);
        if(style.visibility==='hidden'||style.display==='none'||Number(style.opacity)===0)return false;
      }
      const decoded=new Image();
      decoded.src=image.href.baseVal;
      await decoded.decode();
      return b.right>rect.left&&b.left<rect.right&&b.bottom>rect.top&&b.top<rect.bottom;
    },sample);
    assert.ok(visible,'Expected visible '+sample);
    const {data}=await client.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    frames.push({sample,png:digest(Buffer.from(data,'base64'))});
  }
  return frames;
}

async function enter(client,worldId,eventually) {
  await client.evaluate('window.rpgmapDesktop.launchWorld('+JSON.stringify(worldId)+')').catch(error=>{
    if(!/context|disconnected|navigated|closed/i.test(error.message))throw error;
  });
  await eventually(()=>call(client,(a,id)=>Boolean(document.querySelector('.leaflet-pane svg')&&
    a?.multiplayer?.getStatus()?.connected&&a.world.get().id===id),worldId));
}

export async function auditStudio({client,launch,closeDesktop,catalogue,eventually,clickSetupButton,
    establishMapToken,bundledMapsDir,original,findings}) {
  const {pf1eRuleset}=await import('../src/rulesets/pf1e/index.js');
  assert.deepEqual((await readdir(bundledMapsDir)).filter(f=>f.endsWith('.rpgmap')).sort(),
    targets.map(([id,v])=>id+'-'+v+'.rpgmap').sort());
  const restart=async()=>{await closeDesktop();await launch()};
  const rows=[];
  for(const target of targets) {
    const [id,version]=target;
    const name='验收 '+id;
    await eventually(()=>client().evaluate('!!document.querySelector(".setup-content .setup-button")'));
    await clickSetupButton('新建世界');
    await eventually(()=>client().evaluate('!!document.querySelector(".setup-create-world")'));
    const choices=await call(client(),(_,name,key)=>{
      const form=document.querySelector('.setup-create-world');
      form.querySelector('input[aria-label="World 名称"]').value=name;
      const [rule,map]=form.querySelectorAll('select');
      const set=(select,reference)=>{
        const items=Array.from(select.options).filter(o=>o.value!=='');
        select.value=items.find(o=>o.dataset.reference===reference)?.value||'';
        if(!select.value)throw Error('Missing creation option '+reference);
        return items.map(o=>o.dataset.reference);
      };
      set(rule,'pf1e@1.0.0');
      return set(map,key);
    },name,id+'@'+version);
    verifySelection(choices);
    await clickSetupButton('创建世界');
    const created=await eventually(async()=>(await catalogue()).worlds.find(w=>w.name===name));
    const worldId=created.id||created.worldId;
    assert.ok(worldId);
    await enter(client(),worldId,eventually);
    const point=await establishMapToken('studio-actor','studio-token','地图验收',pf1eRuleset);
    const row=await verifyContent(client(),bundledMapsDir,target);
    row.before=await detail(client(),id,false);
    if (id==='m7-layout-capital') {
      row.roads=await client().evaluate('('+inspectCityRoads+')(document.querySelector("#app").rpgMapApp.map.getPane("basePane").querySelector("svg"))');
      assert.ok(row.roads.ok,JSON.stringify(row.roads));
      assert.ok(row.roads.images.every(i=>i.path.startsWith('/api/packages/maps/'+id+'/'+version+'/files/assets/')));
    }
    if (id==='m7-layout-capital'||id==='frontier-tavern-inn') row.furnishing=await verifyFurnishing(client(),id);
    row.edges=await verifyEdges(client(),id);
    row.route=await exercise(client(),id);
    await restart();
    assert.equal((await catalogue()).activeWorldId,worldId);
    await enter(client(),worldId,eventually);
    const reopened=await call(client(),a=>{
      const scene=a.world.getActiveScene(),t=a.tokens.list().find(t=>t.id==='studio-token');
      return [scene.id,scene.mapPackage.id,scene.mapPackage.version,t?.actorId,t?.x,t?.y];
    });
    assert.deepEqual(reopened,[row.scene,id,version,'studio-actor',...(row.route?.inside.slice(1)||[point.x,point.y])]);
    row.after=await detail(client(),id,true);
    row.restarted=true;
    rows.push(row);
    console.log('Installed world verified',JSON.stringify(row));
    await restart();
  }
  // Put the prior campaign (including the original approved player) back in focus.
  await enter(client(),original,eventually);
  await restart();
  assert.equal((await catalogue()).activeWorldId,original);
  findings.push({test:'installed studio worlds, actual content, movement and restart',passed:true,studio:rows});
}

// Inspect the live Leaflet layers, including an unfinished pointer drag.
// "Outside" is computed independently from the map's world extent and the camera.
export async function verifyEdges(client,id) {
  const run=async (fn,...args)=>call(client,fn,...args);
  const audit=await run(async a=>{
    const m=a.map,{width:w,height:h,id}=a.mapPackage;
    const svg=m.getPane('basePane').querySelector('svg'),grid=m.getPane('gridPane');
    const frame=()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())));
    const view=async (x,y,z)=>{
      m.setView([h-y,x],z,{animate:false});
      await frame();
    };
    const check=(label,away)=>{
      const b=m.getBounds(),v=svg.getAttribute('viewBox').split(/[ ,]+/).map(Number);
      const [x,y,width,height]=v,r=svg.getBoundingClientRect(),style=getComputedStyle(svg);
      const rooms=a.getSceneRenderDiagnostics().rooms;
      const paths=grid.querySelectorAll('path').length;
      const outside=b.getWest()>=w||b.getEast()<=0||b.getSouth()>=h||b.getNorth()<=0;
      const state={id,label,away,outside,v,box:[r.width,r.height],display:style.display,paths,
        rooms:[rooms?.mounted||0,rooms?.active||0,rooms?.warmed||0]};
      const epsilon=1e-6;
      const clipped=x>=-epsilon&&y>=-epsilon&&x+width<=w+epsilon&&y+height<=h+epsilon
        &&x<=Math.max(0,b.getWest())+epsilon&&y<=Math.max(0,h-b.getNorth())+epsilon
        &&x+width>=Math.min(w,b.getEast())-epsilon&&y+height>=Math.min(h,h-b.getSouth())-epsilon;
      if(away!==outside || (away ? (style.display!=='none'||r.width||r.height||paths||state.rooms.some(Boolean))
         : (!paths||!r.width||!r.height||style.overflow!=='hidden'||!clipped||
            Math.abs(width*2**m.getZoom()-r.width)>1.1||Math.abs(height*2**m.getZoom()-r.height)>1.1)))
        throw Error('Map boundary '+JSON.stringify(state));
      return state;
    };
    const scene=()=>JSON.stringify([a.world.getActiveScene(),a.tokens.list().map(t=>[t.id,t.x,t.y,t.floorId])]);
    const start=m.getCenter(),z=m.getZoom(),initial=scene();
    const anchor=id==='m7-layout-capital'?[3172,2825]:[w/2,h/2];
    // A pan keeps nearby room details for 150 ms (room-details.js).
    // Compare stationary anchors after that grace period. Outside, grid,
    // drag and return checks still run immediately after their frames.
    const stationary=async label=>{
      await view(...anchor,5);
      check(label+' immediate',false);
      await new Promise(ok=>setTimeout(ok,180));
      const state=check(label,false);
      const details=[...svg.querySelectorAll('[data-detail="mounted"]')].map(node=>
        [node.getAttribute('data-feature-id'),node.getAttribute('data-room-zone'),node.id].join('/')).sort();
      return {...state,details};
    };
    const before=await stationary('start');
    if(id==='m7-layout-capital'&&!before.rooms[0])throw Error('Expected mounted rooms');
    const rows=[];
    for (const i of [-1,0,1]) for (const j of [-1,0,1]) {
      if (!i&&!j) continue;
      const size=m.getSize(),x=(1+i)*w/2,y=(1+j)*h/2;
      await view(x+i*(size.x/2+48)/32,y+j*(size.y/2+48)/32,5);
      check('outside '+[i,j],true);
      await view(x,y,5);
      const back=check('return '+[i,j],false);
      rows.push([i,j,...back.v,back.paths]);
    }
    await view(-m.getSize().x*5,h/2,-3);
    check('overview outside',true);
    const after=await stationary('restored');
    if(scene()!==initial||before.rooms.join()!==after.rooms.join()||JSON.stringify(before.details)!==JSON.stringify(after.details))throw Error('Re-entry changed state '+JSON.stringify({before,after}));
    return {rows,rooms:after.rooms,start,z};
  });
  if(id==='m7-layout-capital'||id==='frontier-tavern-inn'){
    const [x,y]=await run(async a=>{
      const m=a.map,b=m.getContainer().getBoundingClientRect();
      m.setView([a.mapPackage.height/2,(56-b.width/2)/32],5,{animate:false});
      await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())));
      if(!m.getPane('gridPane').querySelector('path'))throw Error('No grid before drag');
      const x=Math.floor(b.left+b.width/2),y=Math.floor(b.top+b.height/2);
      if(!m.dragging.enabled()||!m.getContainer().contains(document.elementFromPoint(x,y)))throw Error('Drag blocked '+a.getTool()+' '+document.elementFromPoint(x,y)?.outerHTML.slice(0,100));
      return [x,y];
    });
    const mouse=(type,offset,buttons)=>client.call('Input.dispatchMouseEvent',
      {type,x:x+offset,y,button:'left',buttons,clickCount:type==='mouseMoved'?0:1});
    await mouse('mouseMoved',0,0);
    const space=type=>client.call('Input.dispatchKeyEvent',{type,code:'Space',key:' ',windowsVirtualKeyCode:32});
    await space('keyDown');
    try{
      await mouse('mousePressed',0,1);
      await mouse('mouseMoved',12,1);
      await mouse('mouseMoved',140,1);
      audit.drag=await run(async a=>{
        await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))));
        const m=a.map;
        return {east:m.getBounds().getEast(),grid:m.getPane('gridPane').querySelectorAll('path').length,
          display:getComputedStyle(m.getPane('basePane').querySelector('svg')).display};
      });
      assert.ok(audit.drag.east<0&&!audit.drag.grid&&audit.drag.display==='none',JSON.stringify(audit.drag));
    }finally{await mouse('mouseReleased',140,0);await space('keyUp')}
  }
  await run((a,c,z)=>{a.map.stop();a.map.setView(c,z,{animate:false});return true},audit.start,audit.z);
  return audit;
}

// Check live, projected details, including actual UI state changes. Do not
// count a decoded file or a hidden alternate as the visible fixture.
export async function verifyFurnishing(client,id) {
  const result=await call(client,async(a,city)=>{
    const pause=()=>new Promise(ok=>setTimeout(ok,450));
    const root=()=>a.map.getPane('basePane').querySelector('svg');
    const visible=el=>{
      if (!el) return false;
      const box=el.getBoundingClientRect(),r=a.map.getContainer().getBoundingClientRect();
      if (!box.width||!box.height||box.right<=r.left||box.left>=r.right||box.bottom<=r.top||box.top>=r.bottom) return false;
      for(let n=el;n&&n!==document.body;n=n.parentElement){
        const s=getComputedStyle(n);
        if(s.display==='none'||s.visibility==='hidden'||!Number(s.opacity))return false;
      }
      return true;
    };
    a.floors.setRoofMode('reveal-interior');
    if(!city) {
      const benches=[];
      for(const [n,y] of [[1,15.3],[3,9]]) {
        a.map.setView([a.mapPackage.height-y,10],6,{animate:false});
        await pause();
        for (const side of ['n','s']) {
          const key='tavern-1f-t'+n+'-bench-'+side;
          const img=root().querySelector('[data-interior-decor="'+key+'"] image');
          if(!visible(img)||!img.href.baseVal.endsWith('l4_05e_tavern_table_set.webp')||
              !root().querySelector('#bench-'+n+'-'+side)) throw Error('Missing bench '+key);
          benches.push(key);
        }
      }
      return {benches};
    }
    const switches=[];
    for(const key of ['residence-17-light-lantern','residence-17-light-coals','market-shop-03-market-shop-03-lamp-0',
      'light-granary-01-granary-01-lamp-1','light-tea-house-brazier-light']){
      const {x,y}=a.mapPackage.lights.find(l=>l.id===key);
      a.map.setView([a.mapPackage.height-y,x],6,{animate:false});
      await pause();
      const sample=()=>{
        const host=root().querySelector('[data-lamp-for="'+key+'"]');
        const images=[...host?.querySelectorAll('image')||[]].filter(visible);
        if (images.length!==1) throw Error('Expected one pictured fixture '+key+' got '+images.length);
        return images[0].href.baseVal.split('/').pop().slice(0,16);
      };
      const lit=sample();
      for(const state of ['extinguished','lit']) {
        await a.world.performOperations([{type:'light.update',payload:{sceneId:a.world.getActiveScene().id,lightIds:[key],patch:{state}}}]);
        await pause();
        const image=sample();
        if((image===lit)!==(state==='lit')) throw Error('Fixture state mismatch '+key);
        if(state==='extinguished') switches.push({key,lit,off:image});
      }
    }
    return {switches};
  },id==='m7-layout-capital');
  const {data}=await client.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  return {...result,png:digest(Buffer.from(data,'base64'))};
}
