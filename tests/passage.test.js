import test from 'node:test';
import assert from 'node:assert/strict';
import { documentWritesToWorldOperations, worldOperationsToDocumentWrites } from '../src/documents/protocol.js';
import { applyWorldOperations, projectWorldOperationState } from '../src/world/operations.js';
import { infiniteHorrorRuleset as ruleset } from '../src/rulesets/infinite-horror/index.js';
import { listScenePortals } from '../src/engine/portals.js';
import { deriveSceneState } from '../src/engine/state.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { floorPassage } from '../src/movement/floor-passage.js';
import { resolvePitMove } from '../src/movement/pit.js';
import { resolveWindowTraversal } from '../src/interaction/window-authority.js';

const box=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const empty=deriveSceneState([]);
function setup(kind) {
  const link={id:'passage',kind:'floor',floorId:'L4-1',targetFloorId:'L4-2',x:6.75,y:6.75,
    targetX:kind==='stair'?11.25:6.75,targetY:6.75,widthMeters:1.5,bidirectional:true,[kind]:true};
  const map={id:'fixture',width:24,height:24,metersPerUnit:1,features:[],portals:[link],
    gridMode:'tactical',gridSizeMeters:1.5,gridSnap:'cell',
    floors:[{id:'L4-1',floorIndex:0,baseElevationMeters:0,zRange:[0,3]},
      {id:'L4-2',floorIndex:1,baseElevationMeters:3,zRange:[3,6],floorSlab:{polygon:box(1,1,22,22)}}]};
  const t={id:'pc',actorId:'hero',actorLink:true,placement:'map',x:5.25,y:6.75,diameterMeters:1,
    floorId:'L4-1',elevationMeters:0};
  const scene={id:'s',tokens:[t],sceneEvents:[],featureStates:{},settings:{movementBudgetMetersPerTurn:30}};
  const worldV2={schemaVersion:4,id:'world',activeSceneId:'s',statusDefinitions:[],
    actors:[{id:'hero',name:'Hero',type:'pc',system:{},effects:[]}],scenes:[scene]};
  const state=projectWorldOperationState({preferences:{worldV2}});
  function commit(state,result,change={}) {
    const {x,y,elevationMeters}=result.landing;
    const payload={sceneId:'s',tokenId:'pc',placement:'map',movementMode:'walk',passageId:link.id,
      verticalAction:result.action,x,y,elevationMeters,...change};
    const writes=worldOperationsToDocumentWrites([{type:'token.move',payload}],{worldId:'world',sceneId:'s'});
    return applyWorldOperations(state,documentWritesToWorldOperations(writes),{ruleset,source:{role:'player',userId:'p'},
      mapForScene:()=>map,validateTokenMovePath:createMovementAuthority(()=>map)}).state;
  }
  return {map,scene,t,link,state,commit};
}

for (const kind of ['stair','chimney']) test(kind+' uses only a reachable, supported, free neighbour in both directions',()=>{
  const {map,link,state,commit}=setup(kind);
  const up=kind==='stair'?'stairs-up':'chimney-in',down=kind==='stair'?'stairs-down':'chimney-out';
  const scene=state.preferences.worldV2.scenes[0],t=scene.tokens[0];
  const plan=()=>floorPassage(t,map,scene,empty,link);
  assert.equal(listScenePortals({mapPackage:map,scene}).length,0);
  assert.equal(floorPassage({...t,x:3.75},map,scene,empty,link),undefined);
  const first=plan();
  assert.equal(first.action,up);
  assert.ok(first.landing,first.reason);
  assert.equal(Math.hypot(first.landing.x-link.targetX,first.landing.y-link.targetY),1.5);
  assert.deepEqual(first,plan());
  const before=structuredClone(state);
  for (const change of [{verticalAction:down},{x:20},{passageId:'other'}])
    assert.throws(()=>commit(state,first,change),{code:'invalid_passage_destination'});
  assert.deepEqual(state,before);
  const moved=commit(state,first),above=moved.preferences.worldV2.scenes[0];
  assert.equal(above.tokens[0].floorId,link.targetFloorId);
  assert.equal(above.tokens[0].elevationMeters,3);
  assert.ok(above.tokens[0].movement.spentMeters>0);
  const back=floorPassage(above.tokens[0],map,above,empty,link);
  assert.equal(back.action,down);
  const returned=commit(moved,back).preferences.worldV2.scenes[0].tokens[0];
  assert.equal(returned.floorId,link.floorId);
  assert.equal(returned.elevationMeters,0);
  // Outside combat there is no turn key. Each trip is priced independently.
  assert.equal(returned.movement.turnKey,null);
  assert.equal(returned.movement.spentMeters,kind==='stair'?7.5:6);
  assert.equal(above.tokens[0].movement.spentMeters,returned.movement.spentMeters);
  const limited=structuredClone(state);
  limited.preferences.worldV2.scenes[0].settings={explorationMode:'limited',movementBudgetMetersPerTurn:1};
  const untouched=structuredClone(limited);
  assert.throws(()=>commit(limited,first),{code:'movement_budget_exceeded'});
  assert.deepEqual(limited,untouched);
  assert.match(floorPassage({...t,diameterMeters:5},map,scene,empty,link).reason,/净宽/);
  assert.ok(!floorPassage(t,map,scene,empty,{...link,locked:true}).landing);
  assert.ok(!floorPassage(t,map,scene,{...empty,destroyedObjectIds:[link.id]},link).landing);
  const occupied=new Set();
  for (let i=0;i<8;i++) {
    const p=plan().landing;
    assert.ok(p);
    occupied.add([p.x,p.y].join(','));
    scene.tokens.push({...t,...p,id:'block-'+i,hidden:true});
  }
  assert.equal(occupied.size,8);
  const blocked=structuredClone(state);
  assert.match(plan().reason,/没有可用/);
  assert.throws(()=>commit(state,first),{code:'invalid_passage_destination'});
  assert.deepEqual(state,blocked);
});

test('pit and window respect the same occupancy, direction, range and body constraints',()=>{
  const {t,scene,map}=setup('stair');
  map.terrainElevationZones=[{elevationMeters:-3,polygon:box(6,3,6,9)}];
  const jump=resolvePitMove(t,map,empty,null,scene);
  assert.deepEqual(jump,{x:6.75,y:6.75,elevationMeters:-3,verticalAction:'pit-jump'});
  assert.equal(resolvePitMove({...t,...jump},map,empty,null,scene).verticalAction,'pit-climb');
  assert.equal(resolvePitMove({...t,diameterMeters:10},map,empty,null,scene),null);
  delete map.terrainElevationZones;
  const win={id:'glass',category:'window',kind:'window',floorId:t.floorId,
    geometry:{type:'polygon',points:box(5.9,6,.2,1.5)},interaction:{kind:'window',initialState:{shuttered:false}}};
  map.features=[win];
  const vault=(token=t)=>resolveWindowTraversal({scene,mapPackage:map,feature:win,token,source:{role:'gm'}});
  const first=vault();
  assert.equal(first.code,'ok');
  assert.equal(first.to.x,6.75);
  assert.equal(vault({...t,x:2.25}).code,'window_out_of_range');
  assert.equal(vault({...t,diameterMeters:5}).code,'window_too_narrow');
  scene.tokens.push({...t,...first.to,id:'busy'});
  assert.notDeepEqual(vault().to,first.to);
  for(const y of [5.25,8.25]) scene.tokens.push({...t,x:6.75,y,id:'busy-'+y});
  assert.equal(vault().code,'window_landing_blocked');
});
