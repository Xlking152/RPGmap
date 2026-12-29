// Run independently of browser and multiplayer checks. Measure one local
// GM's WebSocket document command only, keeping HTTP preview time separate.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { active, operation as op, pin, startHost, switchHost } from './p8-compat-host.mjs';
import { inputMap, breach } from './p8-cases.mjs';
import { distribution } from './p8-frames.mjs';

const fixtures=process.argv[2];
if(!fixtures)throw Error('node scripts/p8-compat-latency.mjs <fixtures>');
const {meta,mapFile}=await inputMap('',fixtures,'city100');
const rows=[];
const tmp=await realpath(tmpdir());
for(let round=1;round<=3;round++){
  const root=await mkdtemp(join(tmp,'rpgmap-p8-local-command-'));
  let host;
  try{
    host=await startHost(root);
    const map=await host.manage('maps',await readFile(mapFile));
    const {id:worldId}=await host.manage('worlds',{name:'百栋单人',ruleset:pin(pf1eRuleset),mapPackage:pin(map)});
    host=await switchHost(host,root,worldId);
    const gm=await host.connect(),sceneId=active(await gm.snapshot()).id;
    const submit=operations=>gm.submit(operations,{documents:true});
    const actor=pf1eRuleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior',{id:'p8'});
    actor.type='npc';
    const units=Array.from({length:50},(_,i)=>op('token.upsert',{sceneId,token:{
      id:actor.id+'-'+i,actorId:actor.id,actorLink:false,placement:'map',floorId:meta.floorId,
      x:46.5+(i%25)*1.5,y:19.3+Math.floor(i/25)*1.5,diameterMeters:1,elevationMeters:0,
      vision:{enabled:true,rangeOverrideMeters:null,overrideUserIds:[]},
    }}));
    await submit([op('actor.upsert',{actor})]);
    while(units.length)await submit(units.splice(0,32));
    assert.equal(active(await gm.snapshot()).tokens.length,50);
    for(const kind of ['door','breach','fire']){
      for(let i=0;i<(kind==='door'?12:9);i++){
        let command,previewMs=null;
        if(kind==='door')command=op('scene.featureState.patch',{sceneId,featureId:meta.houses[3].doorId,patch:{open:i%2===0}});
        else {
          const resolutionId='env-p8-'+kind+'-'+i;
          const environment=kind==='fire'?{version:5,mode:'field',origin:{x:63+i*2,y:16.3},
            floorId:meta.floorId,shape:'circle',distance:1.2,config:{kind:'fire'}}:breach(meta,i+3);
          const start=performance.now();
          const plan=await host.manage('worlds/environment-preview',{worldId,sceneId,environment,resolutionId});
          previewMs=performance.now()-start;
          assert.deepEqual(plan.conflicts,[]);
          assert.ok(plan.event);
          command=op(kind==='fire'?'scene.field':'scene.area.resolve',{sceneId,environment,resolutionId,guard:plan.guard});
        }
        const result=await submit([command]);
        rows.push({kind,round,index:i,previewMs,localAckMs:result.localAckMs,revision:result.revision});
      }
    }
    const final=active(await gm.snapshot());
    assert.equal(final.sceneEvents.length,9);
    assert.equal(final.fields.length,9);
    assert.equal(final.tokens.length,50);
  }finally{
    await host?.stop();
    if(dirname(await realpath(root))===tmp)await rm(root,{recursive:true,force:true,maxRetries:5});
  }
}
const summary=Object.fromEntries([...new Set(rows.map(row=>row.kind))].map(kind=>[
  kind,distribution(rows.filter(row=>row.kind===kind).map(row=>row.localAckMs))]));
console.log(JSON.stringify({summary,rows},null,2));
