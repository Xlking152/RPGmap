// Use the selected GM's design review in the disposable P8 campaign.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {waitFor} from './p8-chrome.mjs';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};

const sceneState=b=>b.invoke(a=>{
  const s=a.world.getActiveScene();
  return {worldId:a.world.get().id,sceneId:s.id,events:s.sceneEvents,fields:s.fields,
    lights:s.lights,tokens:s.tokens,features:s.featureStates,portals:a.mapPackage.portals};
});

export async function syncCityStair(b,{projectFile,objectId='loft-3-1-stairs',undo}) {
  const instance=city.instances.find(item=>item.objectId===objectId);
  assert.ok(instance,'Unknown city staircase');
  const before=await sceneState(b);
  const {worldId,sceneId}=before;
  const request=body=>b.invoke(async(a,input)=>{
    const response=await a.multiplayer.fetchManagement('/api/manage/worlds/design',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    return response.json();
  },{worldId,sceneId,...body});
  const list=await request({kind:'list'});
  assert.equal(list.current.id,city.mapId);
  assert.ok(city.packages.some(p=>p.version===list.base.version && p.fingerprint===list.base.fingerprint));
  const query={kind:'preview',scope:'stairs',current:list.current};
  if (undo!==undefined) {
    assert.ok(list.history.some(h=>h.id===undo),'Unknown design receipt');
    query.undo=undo;
  } else {
    query.project=JSON.parse(await readFile(projectFile,'utf8'));
  }
  const preview=await request(query);
  assert.deepEqual(preview.groups.map(g=>[g.id,g.ids,g.building,g.kind,g.included,g.problems]),
    [[objectId,[objectId],instance.buildingId,'stair',true,[]]]);
  assert.deepEqual([preview.count,preview.objects,preview.buildings,preview.blocked,preview.skipped],[1,1,1,0,0]);
  // Reject a moved or reconnected flight before authorising a visual change.
  const [group]=preview.groups;
  assert.deepEqual(group.next,group.old);
  assert.deepEqual(group.nextFloors,group.oldFloors);
  assert.deepEqual(preview.current,list.current);
  assert.equal(preview.undo,undo);
  assert.ok(preview.confirm);
  const receipt=await request({...query,confirm:preview.confirm});
  const {id:entryId,number,after,backupId,revision}=receipt;
  assert.equal(entryId,preview.confirm);
  assert.ok(backupId);
  assert.deepEqual([number,receipt.objects,receipt.buildings,revision],[list.number+1,1,1,preview.revision+1]);
  assert.equal(after.id,city.mapId);
  assert.match(after.version,/^design-[0-9a-f]{32}$/);
  assert.notEqual(after.version,list.current.version);
  await waitFor(()=>b.invoke((a,v)=>a?.mapPackage?.version===v,after.version),'city design handoff');
  await b.restartHost();
  const saved=await request({kind:'list'});
  assert.deepEqual(saved.current,after);
  assert.equal(saved.number,number);
  assert.deepEqual(saved.history.slice(1),list.history);
  const latest=saved.history[0];
  assert.deepEqual([latest.id,latest.number,latest.objects,latest.undo],[entryId,number,1,undo]);
  assert.equal(await b.invoke(a=>a.mapPackage.version),after.version);
  assert.deepEqual(await sceneState(b),before);
  assert.deepEqual(b.issues,[]);
  return {entryId,number,after,backupId,revision,objectId,events:before.events.length,...(undo && {undo})};
}
