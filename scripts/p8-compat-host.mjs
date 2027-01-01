// Isolated host for the P8 compatibility checks. Both generations use their
// own Node process with loopback-only random ports and fresh secrets.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindMovementId, movementKind } from '../src/movement/operation-id.js';
import { worldOperationsToDocumentWrites } from '../src/documents/protocol.js';

export const checkout=fileURLToPath(new URL('../',import.meta.url));
export const worldOf=s=>s.state.preferences.worldV2;
export const active=s=>worldOf(s).scenes.find(v=>v.id===worldOf(s).activeSceneId);
export const pin=({id,version})=>({id,version});
export const operation=(type,payload)=>({type,payload});

export async function startHost(root,{source=checkout,readOnly=false}={}){
  const manager=randomUUID(), gmSecret=randomUUID(), mcp=randomUUID();
  const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^RPGMAP_/i.test(k)));
  const child=spawn(process.execPath,[join(source,'deployment/local-server/server.mjs')],{
    cwd:source,windowsHide:true,stdio:['ignore','pipe','pipe','ipc'],
    env:{...clean,PORT:'0',HOST:'127.0.0.1',NODE_ENV:'test',RPGMAP_DATA_DIR:resolve(root),
      RPGMAP_DISCOVERY_DIR:join(root,'discovery'),RPGMAP_COMPENDIUMS_DIR:join(root,'compendiums'),
      RPGMAP_MANAGER_SECRET:manager,RPGMAP_GM_SECRET:gmSecret,RPGMAP_MCP_SECRET:mcp,
      RPGMAP_MCP_READONLY:readOnly?'1':'0',RPGMAP_MCP_ALLOW_LOOPBACK:'0',
      RPGMAP_TEST_ALLOW_MISSING_ORIGIN:'1',RPGMAP_PUBLIC_DIR:join(root,'web'),RPGMAP_STATIC_DIR:join(root,'web')},
  });
  const exited=once(child,'exit');
  const sockets=new Set();
  let host='',stderr='',health;
  child.stderr.on('data',b=>{stderr=(stderr+b).slice(-900)});
  async function stop(){
    for(const ws of sockets)ws.close();
    sockets.clear();
    if(child.exitCode!==null||child.signalCode)return;
    const timer=setTimeout(()=>child.kill(),8000);
    try{
      if(child.connected)child.send('rpgmap.shutdown');
      const [code]=await exited;
      assert.equal(code,0,'local host did not exit gracefully');
    }finally{clearTimeout(timer)}
  }
  async function request(url,body,{token,zip=false,method=body===undefined?'GET':'POST',error}={}){
    const response=await fetch(host+url,{method,signal:AbortSignal.timeout(30000),
      headers:{Origin:host,...(token?{Authorization:'Bearer '+token}:{'X-RPGmap-Manager':manager}),
        'Content-Type':zip?'application/zip':body instanceof Uint8Array?'application/octet-stream':'application/json'},
      body:body instanceof Uint8Array?body:JSON.stringify(body)});
    const data=await response.json();
    if(error){
      assert.ok(response.status>=400&&response.status<500,url+' '+response.status);
      assert.equal(data.error,error,url);
      return data;
    }
    if(!response.ok)assert.fail(url+' '+response.status+' '+JSON.stringify(data).slice(0,270));
    return data;
  }
  const manage=(route,body,options)=>request('/api/manage/'+route,body,options);
  async function tool(name,args={}){
    const response=await fetch(host+'/mcp',{method:'POST',signal:AbortSignal.timeout(20000),
      headers:{'Content-Type':'application/json','X-RPGmap-Mcp-Secret':mcp},
      body:JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method:'tools/call',params:{name,arguments:args}})});
    const reply=await response.json();
    assert.ok(response.ok&&!reply.error,reply.error?.message);
    return JSON.parse(reply.result.content[0].text);
  }
  async function connect(login){
    const ws=new WebSocket(host.replace('http:','ws:')+'/ws');
    sockets.add(ws);
    await once(ws,'open',{signal:AbortSignal.timeout(15000)});
    const captures=[];
    let identity;
    ws.addEventListener('message',e=>{
      const msg=JSON.parse(e.data);
      if(msg.type==='identity.bound')identity={userId:msg.userId,authToken:msg.authToken};
      if(['document.batch.committed','world.operation.committed','world.snapshot'].includes(msg.type)){
        captures.push({type:msg.type,bytes:Buffer.byteLength(e.data),operationId:msg.operationId,
          changeBytes:Buffer.byteLength(JSON.stringify(msg.changes||[])),
          revision:msg.revision,scene:msg.state?.preferences?.worldV2?.activeSceneId});
      }
    });
    async function send(frame,accept){
      const stream=on(ws,'message',{signal:AbortSignal.timeout(20000)});
      ws.send(JSON.stringify(frame));
      for await(const [event] of stream){
        const msg=JSON.parse(event.data);
        if(msg.type==='error')assert.fail(msg.code+' '+msg.message);
        if(accept(msg))return msg;
      }
    }
    const {operationSchema,statusSchema,accessSchema}=health;
    const welcome=await send({type:'hello',capabilities:{occlusion:1},operationSchema,statusSchema,accessSchema,
      ...(login?{requestedRole:'player',name:'斥候',...login}:{requestedRole:'gm',name:'主持人',gmSecret})},m=>m.type==='welcome');
    if(login)assert.equal(welcome.identity.status,'active');
    const snapshot=()=>send({type:'world.snapshot.request'},m=>m.type==='world.snapshot'&&m.reason==='request');
    async function submit(operations,{denied=false,baseRevision,operationId,documents=false,disconnectAfterSend=false}={}){
      const snap=(baseRevision===undefined||documents)?await snapshot():null;
      if(operationId===undefined) operationId=movementKind(operations)==='ordinary'
        ? bindMovementId(baseRevision??snap.revision,randomUUID()):randomUUID();
      const type=documents?'document.batch':'world.operation';
      const body=documents?{operationSchema,writes:worldOperationsToDocumentWrites(operations,
        {operationId,sceneId:worldOf(snap).activeSceneId,worldId:worldOf(snap).id})}:{operations};
      if(disconnectAfterSend){
        ws.send(JSON.stringify({type,...body,operationId,baseRevision:baseRevision??snap.revision}));
        await close();
        return {operationId,ackConsumed:false};
      }
      const start=performance.now();
      const msg=await send({type,...body,operationId,baseRevision:baseRevision??snap.revision},
        m=>m.operationId===operationId&&[type+'.ack',type+'.denied'].includes(m.type));
      assert.equal(msg.type,type+'.'+(denied?'denied':'ack'),JSON.stringify(msg).slice(0,260));
      return {...msg,localAckMs:performance.now()-start};
    }
    const claim=async id=>(await send({type:'access.user.create',name:'斥候',defaultActorId:id,ownership:{[id]:'owner'}},
      m=>m.type==='access.claim')).claimCode;
    async function close(){
      if(ws.readyState!==WebSocket.OPEN)return;
      const closed=once(ws,'close',{signal:AbortSignal.timeout(10000)});
      ws.close();
      await closed;
      sockets.delete(ws);
    }
    return {capabilities:welcome.capabilities,updateRights:(userId,ownership,defaultActorId='red')=>send({type:'access.user.update',userId,defaultActorId,ownership},m=>m.type==='access.snapshot'),
      snapshot,submit,claim,captures,close,token:welcome.contentToken,login:identity||login,
      apply:(...ops)=>submit(ops),deny:(...ops)=>submit(ops,{denied:true})};
  }
  try{
    host=await new Promise((accept,reject)=>{
      let log='';
      const timer=setTimeout(()=>reject(Error('isolated host timed out')),30000);
      child.stdout.on('data',b=>{
        log=(log+b).slice(-3200);
        const origin=/Local\s+: (http:\/\/127\.0\.0\.1:\d+)/.exec(log)?.[1];
        if(origin){clearTimeout(timer);accept(origin)}
      });
      exited.then(()=>{clearTimeout(timer);reject(Error('isolated host quit '+stderr))},reject);
    });
    health=await request('/api/health');
    return {manage,request,tool,connect,stop,health,exited};
  }catch(e){await stop();throw e}
}

// World switches are process boundaries in the managed local host.
export async function switchHost(host,root,id,options={}){
  await host.manage('worlds/activate',{worldId:id});
  await host.stop();
  return startHost(root,options);
}
