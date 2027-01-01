import {bindMovementId, movementKind} from '../../src/movement/operation-id.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildMapArchive } from '../../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../../maps/minimal/package.js';
import { pf1eRuleset } from '../../src/rulesets/pf1e/index.js';
import { createDefaultActor } from '../../src/actor/model.js';

function exchange(ws, data, predicate) {
  return new Promise((accept,reject) => {
    const end = () => { clearTimeout(timer); ws.removeEventListener('message', read); };
    const timer = setTimeout(() => { end(); reject(new Error('Timeout: ' + data.type)); },12000);
    const read = event => {
      const msg = JSON.parse(String(event.data));
      if (msg.type !== 'error' && !predicate(msg)) return;
      end();
      if (msg.type === 'error') reject(new Error(JSON.stringify(msg)));
      else accept(msg);
    };
    ws.addEventListener('message', read);
    ws.send(JSON.stringify(data));
  });
}

// Every launch uses an ephemeral loopback port. Keep only the data directory
// between processes, never the state object or a saved client-side snapshot.
export async function withCardWorlds(run, {resources, seed} = {}) {
  const root = await mkdtemp(join(tmpdir(),'rpgmap-card-worlds-'));
  const secret = randomUUID(), gmSecret = randomUUID();
  const script = resources ? resolve(resources,'server/server.mjs') : resolve('deployment/local-server/server.mjs');
  const client = resources ? resolve(resources,'app') : resolve('dist');
  const sockets = new Set();
  let child, exited, origin, health;
  async function stop() {
    for (const ws of sockets) ws.close();
    sockets.clear();
    if (!child || child.exitCode !== null || child.signalCode) return;
    const timer = setTimeout(()=>child.kill(),7000);
    try {
      if (child.connected) child.send('rpgmap.shutdown');
      await exited;
    } finally { clearTimeout(timer); }
  }
  async function request(url,body) {
    const res = await fetch(origin+url, { headers:{Origin:origin,'x-rpgmap-manager':secret},
      ...(body && {method:'POST',body:body instanceof Uint8Array ? body : JSON.stringify(body)}) });
    if (!res.ok) throw new Error(url + ' ' + res.status + ' ' + await res.text());
    return res.json();
  }
  async function boot() {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('RPGMAP_')));
    child = spawn(process.execPath,[script],{windowsHide:true,stdio:['ignore','pipe','pipe','ipc'],env:{
      ...clean, NODE_ENV:'test', HOST:'127.0.0.1', PORT:'0', RPGMAP_MANAGER_SECRET:secret, RPGMAP_GM_SECRET:gmSecret,
      RPGMAP_DATA_DIR:root, RPGMAP_COMPENDIUMS_DIR:join(root,'compendiums'), RPGMAP_TEST_ALLOW_MISSING_ORIGIN:'1',
      RPGMAP_STATIC_DIR:client, RPGMAP_PUBLIC_DIR:client,
    }});
    exited = once(child,'exit');
    let output = '';
    child.stderr.on('data',chunk=>{ output += chunk; });
    origin = await new Promise((accept,reject)=>{
      const timer = setTimeout(()=>reject(new Error('Server startup timeout '+output)),15000);
      child.stdout.on('data',chunk=>{
        output += chunk;
        const result = output.match(/Local\s+: (http:\/\/127\.0\.0\.1:\d+)/);
        if (result) { clearTimeout(timer); accept(result[1]); }
      });
      exited.then(()=>{clearTimeout(timer);reject(new Error(output));},reject);
    });
    health = await request('/api/health');
  }
  async function connect(claimCode) {
    const ws = new WebSocket(origin.replace('http:','ws:')+'/ws');
    sockets.add(ws);
    await once(ws,'open');
    const {operationSchema,statusSchema,accessSchema} = health;
    const welcome = await exchange(ws, {type:'hello',capabilities:{occlusion:1},operationSchema,statusSchema,accessSchema,
      ...(claimCode ? {requestedRole:'player',name:'剑客',claimCode} : {requestedRole:'gm',name:'主持人',gmSecret})},
      m=>m.type==='welcome');
    const snapshot = ()=>exchange(ws,{type:'world.snapshot.request'},m=>m.type==='world.snapshot' && m.reason==='request');
    const world = async ()=>(await snapshot()).state.preferences.worldV2;
    const submit = async (type, body) => {
      const nonce = randomUUID();
      const operationId = type === 'world.operation' && movementKind(body.operations) === 'ordinary'
        ? bindMovementId(body.baseRevision, nonce) : nonce;
      return exchange(ws,{type,operationId,...body},m=>m.operationId===operationId && [type+'.ack',type+'.denied'].includes(m.type));
    };
    const apply = async (...operations) => {
      const ack = await submit('world.operation',{operations,baseRevision:(await snapshot()).revision});
      assert.equal(ack.type,'world.operation.ack',JSON.stringify(ack).slice(0,600));
    };
    const claimCodeFor = async actorId => (await exchange(ws,{type:'access.user.create',name:'剑客',ownership:{[actorId]:'owner'},
      defaultActorId:actorId},m=>m.type==='access.claim')).claimCode;
    return {world,apply,submit,snapshot,claimCodeFor,token:welcome.contentToken,
      revoke:userId=>exchange(ws,{type:'access.user.update',userId,defaultActorId:'',ownership:{}},
        m=>m.type==='access.snapshot' && m.users?.some(u=>u.id===userId && !Object.keys(u.ownership || {}).length)),
      vision:tokenId=>exchange(ws,{type:'vision.source.set',tokenId},m=>m.type==='vision.source.ack'),
      edit:(actorId,operations)=>submit('actor.edit.request',{actorId,patch:{operations}}),
      decide:(requestId,decision='approve')=>submit('actor.edit.review',{requestId,decision}),
      invite:async actorId=>connect(await claimCodeFor(actorId))};
  }
  async function activate(worldId) {
    if (worldId) await request('/api/manage/worlds/activate',{worldId});
    await stop();
    await boot();
    const gm = await connect();
    if (worldId) assert.equal((await gm.world()).id,worldId);
    return {gm,origin,gmSecret};
  }
  try {
    if (seed) return await run({ ...await seed(root), activate, request });
    await boot();
    const {id,version} = await request('/api/manage/maps',buildMapArchive({data:createMinimalReferencePackage()}));
    const create = async name => (await request('/api/manage/worlds',{name,
      ruleset:{id:pf1eRuleset.id,version:pf1eRuleset.version},mapPackage:{id,version}})).id;
    const a = await create('演武堂'), b = await create('习武场');
    assert.ok(a && b && a!==b);
    return await run({a,b,activate,request,temporaryRoot:root});
  } finally {
    await stop();
    await rm(root,{recursive:true,force:true,maxRetries:6,retryDelay:150});
  }
}

export function cardCharacters(sceneId) {
  const hero = createDefaultActor({id:'hero',ruleset:pf1eRuleset,type:'pc',name:'习武者'});
  const dummy = createDefaultActor({id:'dummy',ruleset:pf1eRuleset,type:'monster',name:'木人'});
  // UI-created custom resources receive different identities in each world.
  hero.system.runtime.customResources = [{id:'res-training',name:'气',max:6,current:6}];
  const token = (actor,x)=>({type:'token.create',payload:{sceneId,token:{id:'tok-'+actor.id,name:actor.name,
    actorId:actor.id,actorLink:actor.type==='pc',x,y:3,diameterMeters:1,placement:'map',hidden:false}}});
  return [{type:'actor.upsert',payload:{actor:hero}},{type:'actor.upsert',payload:{actor:dummy}},
    token(hero,3),token(dummy,4),
    {type:'token.access.patch',payload:{sceneId,tokenId:'tok-dummy',patch:{visibility:{mode:'gm',userIds:[]}}}},
    {type:'world.settings.patch',payload:{patch:{combatResolutionMode:'auto'}}}];
}
