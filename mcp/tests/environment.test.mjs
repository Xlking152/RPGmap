import test from 'node:test';
import assert from 'node:assert/strict';
import { createMcpRuntime } from '../index.mjs';

test('P4 GM environment tools share scene geometry, require a current preview and never create attack templates', async () => {
  const { applyWorldOperations, projectWorldOperationState } = await import('../../src/world/operations.js');
  const { infiniteHorrorRuleset: ruleset } = await import('../../src/rulesets/infinite-horror/index.js');
  const { deriveSceneState } = await import('../../src/engine/state.js');
  const map = {id:'mist',version:'1',width:40,height:40,metersPerUnit:1,features:[],
    floors:[{id:'L4-1',baseElevationMeters:0},{id:'L4-2',baseElevationMeters:3}]};
  const world = {worldId:'env',revision:5,state:projectWorldOperationState({preferences:{worldV2:{
    schemaVersion:4,id:'env',name:'env',ruleset:{id:ruleset.id,version:ruleset.version},activeSceneId:'s',
    actors:[],scenes:[{id:'s',tokens:[],sceneEvents:[],attackAreas:[],mapPackage:{id:map.id,version:map.version}}]}}})};
  const commits=[];
  const connect=readOnly=>createMcpRuntime({readOnly,getWorld:()=>world,getMapForScene:()=>map,
    commitOperations:async ({sceneOrigin,operations})=>{
      assert.equal(sceneOrigin.activeSceneId,'s');
      if(operations[0].type!=='scene.area.undo')assert.equal(sceneOrigin.expectedRevision,world.revision);
      const changed=applyWorldOperations(world.state,operations,{mapPackage:map,ruleset,source:{role:'gm'}});
      commits.push(operations);
      world.state=changed.state;
      return {revision:++world.revision,results:changed.results};
    }});
  const gm=connect(false),reader=connect(true);
  const read=async(client,name,args)=>JSON.parse((await client.callTool(name,args)).content[0].text);
  const args={shape:'environment',sceneId:'s',environment:{mode:'breach',floorId:'L4-2',
    origin:{x:12,y:10},shape:'polygon',points:[[10,8],[14,8],[14,12],[10,12]],slabs:true}};
  const p=await read(reader,'query_area_targets',args);
  assert.equal(p.status,'preview');
  assert.equal(p.canApply,true);
  assert.equal(p.areaMeters,16);
  assert.deepEqual(p.hitTargets,[]);
  const tool='cast_area_attack',request={...args,previewId:p.previewId};
  await assert.rejects(reader.callTool(tool,request),/只读/);
  await assert.rejects(gm.callTool(tool,args),/预览/);
  await assert.rejects(gm.callTool(tool,{...request,damageAmount:3}),/角色攻击/);
  await assert.rejects(gm.callTool(tool,{...request,environment:{...args.environment,slabs:false}}),/预览/);
  await assert.rejects(gm.callTool('execute_operations',{calls:[{tool,arguments:request}]}),/环境编辑/);
  world.revision++;
  await assert.rejects(gm.callTool(tool,request),/预览/);
  assert.equal(commits.length,0);
  const fresh=await read(gm,'query_area_targets',args);
  const result=await read(gm,tool,{...args,previewId:fresh.previewId});
  assert.equal(result.status,'committed');
  assert.ok(result.operationId);
  assert.deepEqual(commits[0].map(op=>op.type),['scene.area.resolve']);
  const scene=()=>world.state.preferences.worldV2.scenes[0];
  assert.equal(scene().attackAreas.length,0);
  assert.equal(deriveSceneState(scene().sceneEvents).floorSlabHits.length,1);
  await assert.rejects(gm.callTool(tool,{...args,previewId:fresh.previewId}),/预览/);
  await read(gm,'clear_area_attacks',{undoResolutionId:result.resolutionId});
  assert.equal(scene().sceneEvents.length,0);
});
