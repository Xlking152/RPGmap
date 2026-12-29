import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createMinimalReferencePackage } from '../maps/minimal/package.js';
import { buildMapArchive } from '../src/packages/map-archive.js';
import { createDefaultActor } from '../src/actor/model.js';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { active, operation, pin, startHost, switchHost } from '../scripts/p8-compat-host.mjs';

const tokenId='grid-pawn';
const start={x:185.25,y:545.25};
const xy=({x,y})=>({x,y});
const cell={gridMode:'tactical',gridSizeMeters:2,gridOrigin:[.25,.25],gridSnap:'cell'};

// A fresh managed service runs both the actual HTTP MCP adapter and the
// authoritative operation commit. The separate GM connection observes the
// committed World; no test result is inferred from the tool summary alone.
async function setup(t,grid={},diameterMeters=1){
  const parent=await realpath(tmpdir());
  const root=await mkdtemp(join(parent,'rpgmap-p8-mcp-grid-'));
  let host;
  t.after(async()=>{
    await host?.stop();
    if (dirname(await realpath(root))===parent) await rm(root,{recursive:true,force:true,maxRetries:4});
  });
  host=await startHost(root);
  const map=await host.manage('maps',buildMapArchive({data:{...createMinimalReferencePackage(),...grid}}));
  const created=await host.manage('worlds',{name:'P8 MCP grid',mapPackage:pin(map),ruleset:pin(pf1eRuleset)});
  host=await switchHost(host,root,created.id);
  const gm=await host.connect();
  const sceneId=active(await gm.snapshot()).id;
  const actor=createDefaultActor({id:'scout',type:'pc',name:'Scout',ruleset:pf1eRuleset});
  await gm.apply(operation('actor.upsert',{actor}),operation('token.upsert',{sceneId,token:{
    id:tokenId,actorId:actor.id,actorLink:true,placement:'map',diameterMeters,...start
  }}));
  const snapshot=async()=>{
    const state=await gm.snapshot();
    return {revision:state.revision,token:active(state).tokens.find(token=>token.id===tokenId)};
  };
  return {snapshot,sceneId,connect:async login=>host.connect(login||{claimCode:await gm.claim(actor.id)}),
    state:args=>host.tool('get_map_state',args),preview:args=>host.tool('preview_move_path',{tokenId,...args}),
    move:args=>host.tool('move_token',{tokenId,...args}),
    batch:args=>host.tool('execute_operations',{calls:args.map(arg=>({tool:'move_token',arguments:{tokenId,...arg}}))})};
}

test('P8 MCP: single-floor cell maps reject off-grid ordinary movement in preview, direct calls and batches',async t=>{
  const {snapshot,preview,move,batch}=await setup(t,cell);
  const before=await snapshot();
  assert.deepEqual(xy(before.token),start);
  const good={x:187.25,y:545.25},bad={x:189,y:545};
  for(const args of [bad,{waypoints:[good,bad]}]){
    const plan=await preview(args);
    assert.equal(plan.reachable,false);
    assert.equal(plan.valid,false);
    assert.equal(plan.blockedCode,'movement_grid_misaligned');
    assert.deepEqual(xy(plan.destination),bad);
    const denied=await move(args);
    assert.equal(denied.status,'error');
    assert.equal(denied.code,plan.blockedCode);
  }
  const denied=await batch([good,bad]);
  assert.equal(denied.status,'error');
  assert.equal(denied.code,'movement_grid_misaligned');
  assert.match(denied.message,/第 2 步/);
  assert.deepEqual(await snapshot(),before);
  assert.equal((await preview(good)).reachable,true);
  assert.equal((await move(good)).status,'committed');
  const after=await snapshot();
  assert.deepEqual(xy(after.token),good);
  assert.equal(after.revision,before.revision+1);
});

test('P8 a controlled player cannot bypass the grid with a direct move or a forged path. Rejoin keeps the real landing',async t=>{
  const {snapshot,sceneId,connect}=await setup(t,cell);
  const player=await connect(),before=await snapshot();
  const id={sceneId,tokenId};
  const aligned={x:187.25,y:545.25},offGrid={x:187.125,y:545.75};
  const path=waypoints=>operation('token.movePath',{...id,tokenIds:[tokenId],method:'drag',
    expectedOrigins:{[tokenId]:start},waypoints});
  const direct={...id,placement:'map',...offGrid};
  for(const documents of [false,true]){
    for(const op of [operation('token.move',direct),path([aligned,offGrid])]){
      const denied=await player.submit([op],{documents,denied:true});
      assert.equal(denied.code,'movement_grid_misaligned');
    }
  }
  assert.equal((await player.deny(operation('token.reposition',direct))).code,'token_reposition_gm_only');
  assert.deepEqual(await snapshot(),before);
  await player.submit([path([aligned])],{documents:true});
  assert.deepEqual(xy((await snapshot()).token),aligned);
  await player.close();
  const rejoined=await connect(player.login);
  assert.deepEqual(xy(active(await rejoined.snapshot()).tokens.find(t=>t.id===tokenId)),aligned);
});

test('P8 MCP: calibrated rotation and even-size footprints use grid intersections instead of single-cell centers',async t=>{
  const grid={...cell,gridOrigin:[start.x,start.y],gridRotationDeg:30,gridSizeMeters:3};
  const {snapshot,state,preview,move}=await setup(t,grid,5);
  for(const compact of [false,true]){
    const summary=await state({compact});
    const calibration=compact?summary:summary.scene;
    assert.equal(calibration.metersPerUnit,1);
    for(const [field,value] of Object.entries(grid)) assert.deepEqual(calibration[field],value);
    assert.equal(summary.tokens.find(t=>t.tokenId===tokenId).diameterMeters,5);
  }
  const audience=await state({view:'public'});
  assert.ok(Array.isArray(audience.tokens));
  assert.doesNotMatch(JSON.stringify(audience),/"gridSnap"|"gridOrigin"|"gridSizeMeters"|"diameterMeters"/);
  const before=await snapshot();
  assert.equal(before.token.diameterMeters,5);
  // A 5 m pawn occupies two rows and columns. In the rotated 3 m grid these
  // targets are respectively a wrong axis, a single-cell center and a vertex.
  const unrotated={x:start.x+3,y:start.y};
  const single={x:185.799038,y:547.299038};
  const intersection={x:187.848076,y:546.75};
  for(const point of [unrotated,single]){
    assert.equal((await preview(point)).blockedCode,'movement_grid_misaligned');
    assert.equal((await move(point)).code,'movement_grid_misaligned');
  }
  assert.deepEqual(await snapshot(),before);
  const plan=await preview(intersection);
  assert.equal(plan.reachable,true,JSON.stringify(plan));
  assert.equal(plan.distanceMeters,3);
  assert.equal((await move(intersection)).status,'committed');
  assert.deepEqual(xy((await snapshot()).token),intersection);
});

test('P8 MCP: preserve user bends, inspect each segment, and distinguish the direct route from the detour',async t=>{
  const {snapshot,preview,move}=await setup(t,cell);
  const before=await snapshot();
  // Both endpoints are clear, but demo-wall spans x=180..820, y=560..590.
  const across={x:start.x,y:605.25};
  const a={x:165.125,y:start.y},b={x:165.125,y:across.y};
  const direct=await preview(across);
  assert.equal(direct.reachable,false);
  assert.equal(direct.blockedCode,'path_blocked');
  const waypoints=[a,b,across];
  const plan=await preview({waypoints});
  assert.equal(plan.reachable,true,JSON.stringify(plan));
  assert.deepEqual(plan.path.map(xy),[start,...waypoints]);
  assert.equal(plan.distanceMeters,100.25);
  assert.equal(plan.costMeters,100.25);
  const blocked={waypoints:[{x:205.25,y:start.y},{x:205.25,y:605.25},start]};
  const blockedPlan=await preview(blocked);
  assert.equal(blockedPlan.reachable,false);
  assert.equal(blockedPlan.segmentIndex,1);
  assert.equal(blockedPlan.blockedCode,'path_blocked');
  assert.equal((await move(blocked)).code,'path_blocked');
  assert.deepEqual(await snapshot(),before);
  const result=await move({waypoints});
  assert.equal(result.status,'committed',JSON.stringify(result));
  assert.equal(result.waypointsCount,3);
  assert.deepEqual(xy((await snapshot()).token),across);
});

test('P8 MCP: explicit GM teleport preserves a free destination across a wall; subsequent walking obeys the grid',async t=>{
  const {snapshot,preview,move}=await setup(t,cell);
  const target={x:185.125,y:605.75,movementMode:'teleport'};
  assert.equal((await preview(target)).reachable,true);
  const result=await move(target);
  assert.equal(result.status,'committed');
  assert.equal(result.reposition,true);
  assert.deepEqual(xy((await snapshot()).token),xy(target));
  assert.equal((await move({x:183,y:605.75})).code,'movement_grid_misaligned');
  assert.equal((await move({x:183.25,y:605.25})).status,'committed');
  assert.deepEqual(xy((await snapshot()).token),{x:183.25,y:605.25});
});

test('P8 MCP: legacy reference map keeps fractional free movement and physical collision',async t=>{
  const {snapshot,state,preview,move}=await setup(t);
  for(const compact of [false,true]){
    const summary=await state({compact});
    assert.equal('gridSnap' in (compact?summary:summary.scene),false);
    assert.equal('diameterMeters' in summary.tokens.find(t=>t.tokenId===tokenId),false);
  }
  const destination={x:187.125,y:545.75};
  assert.equal((await preview(destination)).reachable,true);
  assert.equal((await move(destination)).status,'committed');
  const after=await snapshot();
  assert.deepEqual(xy(after.token),destination);
  const blocked={x:destination.x,y:605.75};
  assert.equal((await preview(blocked)).blockedCode,'path_blocked');
  assert.equal((await move(blocked)).code,'path_blocked');
  assert.deepEqual(await snapshot(),after);
});
