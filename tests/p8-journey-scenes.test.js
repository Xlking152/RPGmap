import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { newProject, rectangle } from '../src/map-editor/project.js';
import { streetProject } from '../scripts/map-blueprints-sample.mjs';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset as ruleset } from '../src/rulesets/pf1e/index.js';
import { deriveSceneState } from '../src/engine/state.js';
import { supportAt } from '../src/engine/support.js';
import { terrainElevationAt } from '../src/elevation/model.js';
import { deriveVisionOccluders, inspectLineOfSight } from '../src/spatial/kernel.js';
import { resolveEffectiveSceneLights } from '../src/vision/lighting-model.js';
import { createNavigationGrid, inspectDirectNavigationPath } from '../src/engine/navigation.js';
import { active, operation as op, pin, startHost, switchHost, worldOf } from '../scripts/p8-compat-host.mjs';
const floorId='L4-1';

async function open(t,project){
  const parent=await realpath(tmpdir());
  const root=await mkdtemp(join(parent,'p8-journey-scenes-'));
  let host;
  t.after(async()=>{
    await host?.stop();
    if(dirname(await realpath(root))===parent) await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  host=await startHost(root);
  const install=async project=>host.manage('maps',await buildProjectArchive(project));
  const base=await install(project);
  const {id:worldId}=await host.manage('worlds',{name:'Three scenes',mapPackage:pin(base),ruleset:pin(ruleset)});
  host=await switchHost(host,root,worldId);
  let gm=await host.connect();
  const snapshot=()=>gm.snapshot();
  const submit=(operations,options={})=>gm.submit(operations,{documents:true,...options});
  const key=async()=>({worldId,sceneId:active(await snapshot()).id});
  async function prepare(environment){
    const {sceneId}=await key();
    const resolutionId='env-'+randomUUID();
    const preview=await host.manage('worlds/environment-preview',{worldId,sceneId,environment,resolutionId},{token:gm.token});
    const command=op('scene.area.resolve',{sceneId,resolutionId,environment,guard:preview.guard});
    return {resolutionId,preview,command};
  }
  async function edit(environment){
    const planned=await prepare(environment);
    assert.deepEqual(planned.preview.conflicts,[]);
    assert.ok(planned.preview.event);
    await submit([planned.command]);
    return planned;
  }
  return {
    base,install,snapshot,submit,key,prepare,edit,
    map:ref=>host.request('/api/packages/maps/'+ref.id+'/'+ref.version),
    preview:args=>host.tool('preview_move_path',args),
    apply:(...operations)=>gm.apply(...operations),
    manage:(path,data,options)=>host.manage(path,data,options),
    connect:async (actorId,login)=>host.connect(login||{claimCode:await gm.claim(actorId)}),
    design:async data=>host.manage('worlds/design',{...await key(),...data},{token:gm.token}),
    async dropGM(){await gm.close();return gm.token},
    async rejoinGM(){gm=await host.connect()},
    async restart(){
      await host.stop();
      host=await startHost(root);
      gm=await host.connect();
      assert.equal(worldOf(await snapshot()).id,worldId);
    },
  };
}

function workshop(){
  const wall=(id,y,material)=>({id,kind:'wall',material,start:[4,y],end:[23,y],thickness:.35});
  const lamp=(id,x)=>({id,kind:'light',at:[x,7.25],fixtureId:'timber',preset:'lamp',
    lit:true,bright:2,dim:5,color:'#ffd782'});
  return {...newProject(),name:'Two walls',grid:{cols:30,rows:18,meters:1},objects:[
    wall('stone',4.5,'stone'),wall('timber',7.5,'wood'),
    {id:'gate',kind:'door',wallId:'stone',offset:4.5,width:1.5,open:false},
    lamp('cut-lamp',13.5),lamp('safe-lamp',21.5),
    {id:'entry',kind:'spawn',at:[11.5,13.5],radius:2},
  ]};
}
const patch=(mode,a,b,extra={})=>({version:4,mode,origin:{x:(a[0]+b[0])/2,y:(a[1]+b[1])/2},
  floorId,shape:'polygon',points:rectangle(a,b),...extra});

test('P8 A08: overlapping stone, timber and door damage, occupied pit, two-metre repair and undo survive host reload',async t=>{
  const h=await open(t,workshop());
  const map=await h.map(h.base);
  const {sceneId}=await h.key();
  const mage=ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5',{id:'wizard'});
  const scout=createDefaultActor({id:'scout',type:'pc',name:'Scout',ruleset});
  const place=(actorId,x,y)=>op('token.upsert',{sceneId,token:{
    id:'pawn-'+actorId,actorId,actorLink:true,placement:'map',floorId,x,y,elevationMeters:0,diameterMeters:1,
  }});
  await h.apply(op('actor.upsert',{actor:mage}),op('actor.upsert',{actor:scout}),
    place(mage.id,11.5,9.5),place(scout.id,11.5,3.5));
  const before=await h.snapshot();
  const original=worldOf(before).actors;
  const wizard=original.find(a=>a.id===mage.id);
  assert.ok(wizard.system.runtime.health.current>0);
  assert.ok(Object.keys(wizard.system.runtime.spellSlots).length);
  // Compare both sides of the repair, the original door, the parallel
  // wooden wall and a piece of intact stone. Sight and body use distinct
  // geometry; the center path also traverses the actual MCP host validator.
  async function check({left=false,right=false,center=false,depth=0}={}){
    const snap=await h.snapshot();
    assert.deepEqual(worldOf(snap).actors,original);
    const s=active(snap);
    const d=deriveSceneState(s.sceneEvents);
    const grid=createNavigationGrid(map,d,null,{appState:{preferences:s},moverContext:{
      floorId,elevationMeters:0,movementMode:'walk',
    }});
    const occluders=deriveVisionOccluders(map,s,d,{floorId});
    for(const [x,y,free] of [
      [8.5,4.5,left],[9.4,4.5,left],[11.5,4.5,center],[13.5,4.5,right],
      [11.5,7.5,left],[18.5,4.5,false],
    ]){
      const from={x,y:y-1,elevationMeters:0},to={x,y:y+1,elevationMeters:0};
      const path=inspectDirectNavigationPath(grid,from,to,{diameterMeters:1});
      const sight=inspectLineOfSight({from:{...from,elevationMeters:1.5},to:{...to,elevationMeters:1.5},
        occluders,metersPerUnit:map.metersPerUnit});
      assert.deepEqual([path.valid,sight.clear],[free,free],JSON.stringify({x,y,left,right,center,depth}));
    }
    const crossing=await h.preview({tokenId:'pawn-scout',x:11.5,y:5.5});
    assert.equal(crossing.reachable,center,JSON.stringify(crossing));
    assert.equal(d.destroyedObjectIds.includes('gate'),left);
    const lamps=resolveEffectiveSceneLights(s,s.sceneEvents);
    assert.equal(lamps.find(l=>l.id==='light-cut-lamp').state,right?'destroyed':'lit');
    assert.equal(lamps.find(l=>l.id==='light-safe-lamp').state,'lit');
    const pit=s.tokens.find(t=>t.id==='pawn-wizard');
    assert.deepEqual([pit.x,pit.y,pit.floorId,pit.elevationMeters],[11.5,9.5,floorId,depth]);
    const support=supportAt(pit,map,d,floorId);
    assert.deepEqual([support.floorId,support.elevationMeters],[floorId,depth]);
    assert.deepEqual([9.5,11.5,13.5].map(x=>terrainElevationAt({x,y:9.5},map,d)),[0,depth,0]);
    return s;
  }
  await check();
  const first=await h.edit(patch('obliterate',[7,4],[12,10]));
  const materials=first.preview.changed.filter(v=>['stone','timber'].includes(v.id)).map(v=>v.material);
  assert.deepEqual(materials.sort(),['stone','wood']);
  await check({left:true,center:true});
  const second=await h.edit(patch('obliterate',[10,4],[15,10]));
  const breached={left:true,right:true,center:true};
  await check(breached);
  const deep=await h.edit(patch('deepen',[10,8],[12,10],{depth:2.4}));
  assert.equal(deep.preview.landings[0].tokenId,'pawn-wizard');
  const opened={...breached,depth:-2.4};
  const broken=await check(opened);
  // Refusal must be visible before commit; sending the rejected command
  // anyway must not cover the wizard or partially repair anything else.
  const blocked=await h.prepare(patch('repair',[10,8],[12,10],{scope:'custom',floors:[],ground:true}));
  assert.ok(blocked.preview.conflicts.some(c=>c.tokenId==='pawn-wizard'&&/埋入/.test(c.message)));
  const refusal=await h.submit([blocked.command],{denied:true});
  assert.match(refusal.message,/埋入/);
  assert.deepEqual(await check(opened),broken);
  const fix=await h.edit(patch('repair',[10,4],[12,5],{scope:'one',featureId:'stone'}));
  assert.deepEqual(fix.preview.changed.map(item=>item.id),['stone']);
  assert.equal(fix.preview.changed[0].area,.7); // 2 m along a 0.35 m wall.
  const repaired={...opened,center:false};
  const saved=await check(repaired);
  await h.restart();
  assert.deepEqual((await check(repaired)).sceneEvents,saved.sceneEvents);
  const undo=({resolutionId})=>h.apply(op('scene.area.undo',{sceneId,resolutionId}));
  await undo(fix);
  await check(opened);
  await h.restart();
  await check(opened);
  await undo(deep);
  await check(breached);
  await undo(second);
  await check({left:true,center:true});
  await undo(first);
  await check();
});

test('P8 A12/A37: three distinct openings, a copied preset and a live map correction survive reconnect without leaking edits',async t=>{
  const baseProject=streetProject();
  const revised=structuredClone(baseProject);
  revised.version='1.1.0';
  const stairs=revised.objects.find(o=>o.id==='stairs');
  stairs.start[0]--;
  stairs.end[0]--;
  const h=await open(t,baseProject);
  const {sceneId:source}=await h.key();
  async function preset(payload){
    await h.apply(op('scene.environment.preset',{...payload,sceneId:active(await h.snapshot()).id}));
  }
  async function save(id){
    const data={kind:'save',id:'preset-'+id,name:'Opening '+id};
    const {guard}=await h.manage('worlds/environment-preview',{...await h.key(),preset:data});
    await preset({...data,guard});
    await preset({kind:'create',presetId:data.id,revision:1,name:'Scene '+id,newSceneId:id});
  }
  const select=sceneId=>h.apply(op('scene.activate',{sceneId}));
  const gate=(sceneId,open)=>op('scene.featureState.patch',{sceneId,featureId:'gate',patch:{open}});
  const south=patch('breach',[10,12.4],[12,13.2],{scope:'one',featureId:'hall-south'});
  const north=patch('breach',[5,2.9],[7,3.5],{scope:'one',featureId:'hall-north'});
  await save('calm');
  await h.apply(gate(source,true));
  await save('busy');
  await h.edit(south);
  await save('ruin');
  const initial=worldOf(await h.snapshot());
  const byId=(world,id)=>world.scenes.find(scene=>scene.id===id);
  const marker=scene=>[!!scene.featureStates.gate?.open,
    [...new Set(deriveSceneState(scene.sceneEvents).clipHits.map(hit=>hit.featureId))]];
  assert.deepEqual(['calm','busy','ruin'].map(id=>marker(byId(initial,id))),[
    [false,[]],[true,[]],[true,['hall-south']],
  ]);
  await preset({kind:'copy',presetId:'preset-busy',revision:1,id:'preset-copy',name:'Private copy'});
  const withCopy=worldOf(await h.snapshot());
  const presets=withCopy.environmentPresets;
  assert.equal(presets.length,4);
  assert.deepEqual(presets.at(-1).data,presets.find(v=>v.id==='preset-busy').data);
  await select('busy');
  await h.apply(gate('busy',false));
  await h.edit(north);
  const person=createDefaultActor({id:'keeper',type:'pc',name:'Keeper',ruleset});
  await h.apply(op('actor.upsert',{actor:person}));
  let player=await h.connect(person.id);
  const login=player.login;
  const checkPrivate=async(sceneId,ref)=>{
    const view=await player.snapshot();
    assert.equal(active(view).id,sceneId);
    assert.deepEqual(pin(active(view).mapPackage),pin(ref));
    assert.doesNotMatch(JSON.stringify(view),/mapDesign|openingEnvironment|Private copy|environmentPresets|backupId/);
  };
  await checkPrivate('busy',h.base);
  const pre=await h.snapshot();
  const changed=active(pre);
  assert.deepEqual(marker(changed),[false,['hall-north']]);

  // GM and Player are separate authenticated sessions. No host API can
  // downgrade an existing GM in place. Close the previewing session while
  // the player stays connected and exercise the actual permission boundary.
  const pending=await h.prepare(south);
  const {resolutionId,environment}=pending.command.payload;
  const query={...await h.key(),resolutionId,environment};
  const former=await h.dropGM();
  for(const token of [former,player.token]){
    await h.manage('worlds/environment-preview',query,{token,error:'manager_required'});
  }
  for(const documents of [false,true]){
    const denial=await player.submit([pending.command],{documents,denied:true});
    assert.equal(denial.code,'scene_area_resolve_gm_only');
  }
  await h.rejoinGM();
  assert.deepEqual(active(await h.snapshot()),changed);

  // Install the new source after the three sessions have diverged. The
  // design-sync endpoint materializes a private edition only for "busy".
  const replacement=await h.install(revised);
  const list=await h.design({kind:'list'});
  const next=list.sources.find(s=>s.id===replacement.id&&s.version===replacement.version);
  assert.ok(next);
  assert.deepEqual(pin(list.current),pin(h.base));
  const input={kind:'preview',scope:'stairs',current:list.current,source:next};
  const proposal=await h.design(input);
  assert.equal(proposal.count,1);
  assert.equal(proposal.blocked,0);
  assert.ok(proposal.confirm);
  const receipt=await h.design({...input,confirm:proposal.confirm});
  assert.ok(receipt.backupId);
  assert.notEqual(receipt.after.fingerprint,list.current.fingerprint);
  const x=async ref=>(await h.map(ref)).portals.find(p=>p.stairFeatureId==='stairs').x;
  assert.equal(await x(h.base),10.5);
  assert.equal(await x(receipt.after),9.5);
  const revisedWorld=worldOf(await h.snapshot());
  const edited=byId(revisedWorld,'busy');
  assert.deepEqual(pin(edited.mapPackage),pin(receipt.after));
  assert.equal(edited.openingEnvironment.map.fingerprint,receipt.after.fingerprint);
  assert.deepEqual(edited.mapDesign.opening,changed.openingEnvironment);
  assert.deepEqual(marker(edited),marker(changed));
  assert.deepEqual(edited.sceneEvents.map(e=>e.id),changed.sceneEvents.map(e=>e.id));
  await checkPrivate('busy',receipt.after);
  const stale=await h.submit([pending.command],{denied:true});
  assert.match(stale.message,/重新预览/);
  const isolated=async()=>{
    const current=worldOf(await h.snapshot());
    for(const id of [source,'calm','ruin'])assert.deepEqual(byId(current,id),byId(initial,id));
    assert.deepEqual(current.environmentPresets,presets);
    assert.deepEqual(byId(current,'busy'),edited);
  };
  await isolated();
  for(const sceneId of ['ruin','calm','busy']){
    await select(sceneId);
    await checkPrivate(sceneId,sceneId==='busy'?receipt.after:h.base);
    await isolated();
  }
  await player.close();
  player=await h.connect(person.id,login);
  await checkPrivate('busy',receipt.after);
  await isolated();
  await player.close();
  await h.restart();
  player=await h.connect(person.id,login);
  await checkPrivate('busy',receipt.after);
  await isolated();
  assert.equal(await x(active(await h.snapshot()).mapPackage),9.5);
  // The copied pre-revision opening must still build the old map even if
  // created from inside the campaign scene that adopted the correction.
  await preset({kind:'create',presetId:'preset-copy',revision:1,name:'Guest',newSceneId:'guest'});
  await select('guest');
  const guest=active(await h.snapshot());
  assert.deepEqual(pin(guest.mapPackage),pin(h.base));
  assert.deepEqual(marker(guest),[true,[]]);
  assert.equal(await x(guest.mapPackage),10.5);
  await checkPrivate('guest',h.base);
  await isolated();
  await player.close();
});
