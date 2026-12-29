import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveWindowTraversal} from '../src/interaction/window-authority.js';
import {readFile} from 'node:fs/promises';
import {prepareMapPackage} from '../src/map-package/contract.js';
import {inspectLineOfSight} from '../src/spatial/kernel.js';
import {createMovementAuthority} from '../src/movement/authority.js';
import {sceneVisionContext} from '../src/vision/context.js';
import {createDamagePreview,commitDamageEvent,commitRestoreEvent} from '../src/engine/state.js';

test('P8 A22 legacy Lanzhou south shutter and two independent wall cuts preserve local sight and body clearance',async()=>{
  const root=new URL('../maps/lanzhou-region/district-hub/',import.meta.url);
  const data=JSON.parse(await readFile(new URL('map.json',root),'utf8'));
  const map=prepareMapPackage({...data,svg:await readFile(new URL('map.svg',root),'utf8')});
  const floorId='L4-1',windowId='market-east-win-south',wall='market-east-house-south-wall-e';
  const probe=(from,to,scene)=>{
    const token={id:'observer',actorId:'pc',floorId,placement:'map',x:from[0],y:from[1],diameterMeters:1,elevationMeters:0};
    const room={id:'east',tokens:[token],lighting:{ambientMode:'bright'},...scene};
    const world={activeSceneId:room.id,scenes:[room],actors:[]};
    const {occluders}=sceneVisionContext(map,room,null,{floorId});
    const sight=inspectLineOfSight({from:{...token,elevationMeters:1.5},to:{x:to[0],y:to[1],elevationMeters:1.5},
      occluders,metersPerUnit:map.metersPerUnit});
    const path=createMovementAuthority(()=>map)({state:{preferences:{worldV2:world}},world,scene:room,token,
      origin:token,waypoints:[{x:to[0],y:to[1],elevationMeters:0}],capabilities:{canMove:true}});
    return [sight.clear,path.valid];
  };
  for(const shuttered of [true,false,true]){
    const scene={sceneEvents:[],featureStates:{[windowId]:{shuttered}}};
    const at=[23.7,15.7];
    assert.deepEqual(probe(at,[23.7,12.5],scene),[!shuttered,false]);
    assert.deepEqual(probe(at,[31,12.5],scene),[false,false]);
    const token={id:'observer',floorId,placement:'map',x:at[0],y:at[1],diameterMeters:1,elevationMeters:0};
    const jump=resolveWindowTraversal({mapPackage:map,source:{role:'player'},scene,token,feature:map.features.find(f=>f.id===windowId)});
    assert.equal(jump.code,shuttered?'window_shuttered':'ok');
  }
  const intact={sceneEvents:[],featureStates:{}};
  for(const radius of [.6,1.2]){
    const area={id:'east-cut',origin:{x:30.5,y:14.55},shape:'circle',radius,sourceFloorId:floorId,destructionEnabled:true};
    const preview=createDamagePreview(area,map.features,null,{floors:map.floors});
    assert.deepEqual(preview.clipHits.map(h=>h.featureId),[wall]);
    const broken=commitDamageEvent(intact,preview);
    const repaired=commitRestoreEvent(broken,[wall]);
    for(const state of [intact,broken,repaired]){
      const open=state===broken;
      assert.deepEqual(probe([30.5,15.7],[30.5,12.5],state),[open,open&&radius>1]);
      assert.deepEqual(probe([32.6,15.7],[32.6,12.5],state),[false,false]);
    }
  }
});
