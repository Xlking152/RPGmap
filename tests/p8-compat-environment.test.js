import test from 'node:test';
import assert from 'node:assert/strict';
import { assertWorldState, createCanonicalWorldValidator } from '../deployment/local-server/world-schema.mjs';
import { INFINITE_HORROR_STATUS_DEFINITIONS } from '../src/rulesets/infinite-horror/statuses.js';
import { migrateTestStateToWorldV3 } from './helpers/world-v3.js';

const world=s=>s.preferences.worldV2;
const scene=s=>world(s).scenes[0];
const entity=s=>s.preferences.entitySystem;
function fixture() {
  const actor={id:'scout',name:'斥候',type:'pc',partyId:null,system:{},effects:[]};
  const token={id:'watcher',actorId:actor.id,actorLink:false,actorDelta:{name:'独立哨兵'},
    placement:'map',x:0,y:7,featureId:null,diameterMeters:1,rotation:0,elevationMeters:0,
    hidden:false,locked:false,showName:true,effects:[]};
  return migrateTestStateToWorldV3({preferences:{worldV2:{
    schemaVersion:2,id:'city',name:'城镇',ruleset:{id:'infinite-horror',version:'1.1.0'},activeSceneId:'street',
    actors:[actor],statusDefinitions:structuredClone(INFINITE_HORROR_STATUS_DEFINITIONS),
    scenes:[{id:'street',mapPackage:{id:'village',version:'1'},tokens:[token],markers:[],attackAreas:[],sceneEvents:[]}],
  }}});
}

for(const compactMetadata of [true,false]){
  test('P8: only accepted, unchanged Actor, Token and status collections survive an environment clone, compact='+compactMetadata,()=>{
    const validate=createCanonicalWorldValidator({compactMetadata});
    const old=validate(fixture());
    const next=structuredClone(old);
    scene(next).featureStates={gate:{open:true}};
    const candidate=validate.environment(old,next);
    assert.equal(JSON.stringify(candidate),JSON.stringify(next));
    assert.equal(validate.serializedBytes(candidate),Buffer.byteLength(JSON.stringify(candidate)));
    assert.equal(world(candidate).actors,world(old).actors);
    assert.equal(world(candidate).statusDefinitions,world(old).statusDefinitions);
    assert.equal(scene(candidate).tokens,scene(old).tokens);
    assert.equal(entity(candidate),entity(old));
    assert.equal(validate.isImmutableData(candidate),true);
    assert.throws(()=>{scene(candidate).tokens[0].x=999},TypeError);
    scene(next).tokens[0].x=13;
    assert.equal(scene(candidate).tokens[0].x,0);
    const untrusted=fixture(),copy=structuredClone(untrusted);
    assert.notEqual(world(validate.environment(untrusted,copy)).actors,world(untrusted).actors);
    // The ordinary path still validates and returns the provided input itself.
    const plain=structuredClone(old);
    assert.equal(validate(plain,old),plain);
  });

  test('P8: environmental falls and Actor changes survive, invalid fields and global references still fail, compact='+compactMetadata,()=>{
    const validate=createCanonicalWorldValidator({compactMetadata});
    const old=validate(fixture());
    for(const change of [
      s=>{scene(s).tokens[0].x=3;entity(s).tokens[0].x=3},
      s=>{scene(s).tokens[0].x=-0},
      s=>{world(s).actors[0].name='受伤的斥候'},
      s=>{scene(s).tokens[0].actorDelta.name='落入坑底的哨兵'},
      s=>{const token=scene(s).tokens[0];delete token.y;token.y=7},
      s=>{world(s).statusDefinitions=world(s).statusDefinitions.slice(0,-1)},
    ]){
      const incoming=structuredClone(old);
      change(incoming);
      const expected=assertWorldState(structuredClone(incoming));
      const actual=validate.environment(old,incoming);
      assert.deepEqual(actual,expected);
      assert.equal(JSON.stringify(actual),JSON.stringify(expected));
    }
    for(const invalid of [
      s=>{world(s).actors[0].id='missing'},
      s=>{scene(s).tokens[0].x=Infinity},
      s=>{scene(s).tokens[0].diameterMeters=0},
      s=>{world(s).actors[0].type='invalid'},
      s=>{scene(s).tokens[0].actorDelta.effects=[{id:'unknown',definitionId:'never-defined',stacks:1,enabled:true}]},
      s=>{scene(s).attackAreas=[{id:'area',anchor:{type:'token',tokenId:'missing'}}]},
      s=>{world(s).statusDefinitions=[];scene(s).tokens[0].actorDelta.effects=[{id:'missing',definitionId:'status-rooted',stacks:1,enabled:true}]},
      s=>{Object.defineProperty(world(s).actors[0],'name',{enumerable:true,get(){return 'a'.repeat(9_000_000)}})},
    ]){
      const incoming=structuredClone(old);
      invalid(incoming);
      let oracle;
      try{assertWorldState(incoming)}catch(error){oracle=error}
      assert.ok(oracle,'the full validator should reject '+invalid);
      assert.throws(()=>validate.environment(old,incoming),{code:oracle.code});
      assert.equal(validate.isImmutableData(incoming),false);
    }
    assert.equal(scene(old).tokens[0].actorDelta.name,'独立哨兵');
  });
}
