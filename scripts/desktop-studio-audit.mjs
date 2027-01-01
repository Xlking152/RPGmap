// Expected content is pinned independently of the registry and packaging code.
// Seven M7 content fingerprints and the reviewed continuous-city entrance.
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {inspectMapArchive,mapArchiveAssetUrl} from '../src/packages/map-archive.js';

export const targets = [
  ["m7-layout-capital","0.4.0","北宋兰州城","54bad00f7b73c919f6bbc770d039cf5f059ac62f0f2b6cbbfac2f25d31a25487"],
  ["frontier-tavern-inn","1.3.0","边境酒馆旅店","fee7654a636b5b5ebb56263fd8ec5f3a24dd44667d078caf334a692f924e1655"],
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
        const response=await fetch(url,{cache:'no-store'});
        const data=await response.arrayBuffer();
        const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
        if(!response.ok||sha!==expected)failures.push(url);
      }
    }
    await Promise.all(Array.from({length:5},check));
    return {id:scene.mapPackage.id,version:scene.mapPackage.version,scene:scene.id,rendered:rendered.size,loaded:sample.length,assets:assets.length,failures};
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
